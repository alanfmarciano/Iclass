// ---------------------------------------------------------------------------
// Alunos no painel: senha, liberar login, lista, ficha, cadastro, edição, matrícula e
// situação em lote, histórico, observações, presença, histórico acadêmico, boletim e
// painel do aluno. Saiu do admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão
// D10 do G5) sem mudar comportamento: as rotas, a ordem entre as que atendem o mesmo
// pedido, os middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js
// confere a pilha). Montado em admin.js por createAdminStudentsRouter().
//
// POST   /api/admin/reset-password
// POST   /api/admin/student/unlock-login
// POST   /api/admin/delete-student
// GET    /api/admin/students
// GET    /api/admin/students/by-id/:id
// POST   /api/admin/student/create
// POST   /api/admin/student/update
// POST   /api/admin/student/bulk-enroll
// POST   /api/admin/student/bulk-status
// GET    /api/admin/student/audit
// GET    /api/admin/student/login-logs
// GET    /api/admin/student/observations
// POST   /api/admin/student/observations/create
// POST   /api/admin/student/observations/update
// POST   /api/admin/student/observations/delete
// GET    /api/admin/student/attendance
// GET    /api/admin/student/academic
// GET    /api/admin/student/report
// GET    /api/admin/student/dashboard
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    validateAdmin,
    findClassByNameAndCourse,
    adminCanAccessClass,
    filterStudentsForAdmin,
    adminCanAccessStudent,
    validateAdminPermission,
} = require('../middlewares.js');
const { canReadStudentGrades, hasAdminCapability } = require('../utils/adminPermissions.js');
const { isFullAdmin } = require('../utils/adminRoles.js');
const {
    DEFAULT_STATUS,
    STUDENT_STATUSES,
    extractStudentFields,
    validateStudentFields,
    diffStudentForAudit,
    recordStudentAudit,
    OBSERVATION_CATEGORIES,
    OBSERVATION_VISIBILITY,
    classEntryName,
    studentInClass,
    normalizeClassEntriesForStorage,
    isAnonymizedStudent,
    isMergedStudent,
    applyStudentStatus,
    cleanStatusReason,
    STATUS_REASON_MAX,
    NO_EMAIL_MATRICULA_REQUIRED,
    NO_EMAIL_MATRICULA_REPEATED,
} = require('../utils/students.js');
const { recordAudit, normalizeAuditEntry, auditEntryWithoutSecrets } = require('../utils/audit.js');
const { generateTemporaryPassword, passwordPolicyRefusal, validateNewPassword } = require('../utils/passwordPolicy.js');
const { passwordChangeRuleActive, requirePasswordChange, studentHasExamInProgress, studentHasOpenAttempt } = require('../utils/passwordChange.js');
const { effectiveScore, integrityDecision, isAwaitingCorrection, normalizeScore } = require('../utils/submissionAttempts.js');
const { isManualItemId, manualAssessmentTitleForSubmission, gradeCriterionFor } = require('../utils/gradebook.js');
const { buildStudentReport } = require('../utils/studentReport.js');
const { isStudentSessionOnline, sessionLastSeen } = require('../utils/studentSessions.js');
const { revokeStudentSession, studentSessionByEmail } = require('../utils/authSessions.js');
const loginGuard = require('../utils/loginGuard.js');
const { redactSensitiveStudentData } = require('../utils/studentPrivacy.js');
const settingsUtil = require('../utils/settings.js');
const { computeStudentDashboard } = require('../utils/studentAnalytics.js');
const { assertClassOpen, submissionTerm, isClassClosed } = require('../utils/academicCalendar.js');
const CLOSED_CLASS_ENROLL_REFUSAL = require('../utils/academicCalendar.js').CLASS_CLOSED_ENROLL_MESSAGE;
const { schoolDateOf } = require('../utils/schoolTime.js');
const { renameStudentData } = require('../utils/studentDataHandlers.js');
const studentIdentity = require('../utils/studentIdentity.js');
const attendanceUtil = require('../utils/attendance.js');
const { certificateRecordWithoutInternalText } = require('../utils/certificates.js');
const { body, str } = require('../utils/inputSchema.js');
const { effectiveStructure } = require('../utils/classContent.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { enrollmentChange, enrollmentStatusChange, withEnrollmentChange } = require('./adminEnrollment.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes.
const adminEmailField = (label = 'e-mail') => str({ max: 254, nullable: true, label });
const adminIdField = (label) => str({ max: 100, nullable: true, label });
const adminTextField = (max, label) => str({ max, nullable: true, label });

const ADMIN_SCHEMAS = {
    resetPassword: body({ email: adminEmailField(), newPassword: str({ max: 200, trim: false, nullable: true, label: 'nova senha' }) }),
    observationCreate: body({
        email: adminEmailField(),
        category: adminTextField(100, 'categoria'),
        visibility: adminTextField(100, 'visibilidade'),
        text: adminTextField(5000, 'observação'),
    }),
    // A edição tem o mesmo teto da criação (sem ele, o texto de 5.000 do create passava
    // por aqui sem limite).
    observationUpdate: body({
        id: adminIdField('observação'),
        category: adminTextField(100, 'categoria'),
        visibility: adminTextField(100, 'visibilidade'),
        text: adminTextField(5000, 'observação'),
    }),
};

// Recusas do cadastro anonimizado (H7c).
const ANONYMIZED_EDIT_REFUSAL = 'Este cadastro foi anonimizado e não pode ser alterado.';

// Cadastro mesclado em outro (C22 / P4-S4): o duplicado que saiu da mesclagem não volta a
// ser editado, ter senha, ser matriculado nem reativado; tudo dele foi para o que ficou.
const MERGED_EDIT_REFUSAL = 'Este cadastro foi mesclado em outro e não pode ser alterado. Abra o cadastro que ficou.';

const MERGED_SKIP_REASON = 'Cadastro mesclado em outro.';

const ANONYMIZED_STATUS_REFUSAL = 'A situação Anonimizado só é aplicada em Cadastros encerrados.';

// Texto da resposta do "Redefinir senha" e da criação (a tela mostra o mesmo).
function resetPasswordMessage(changeRequired, deferred) {
    if (!changeRequired) return 'Senha redefinida.';
    if (deferred) return 'Senha redefinida. O aluno está fazendo uma prova agora: ele vai escolher uma senha nova no primeiro acesso depois da prova.';
    return 'Senha redefinida. No próximo acesso o aluno vai escolher uma senha nova.';
}

// Ficha do aluno como a lista do painel mostra (GET /api/admin/students e
// /api/admin/students/by-id/:id): sem senha, com presença, atraso de login e o aviso de
// matrícula repetida (C1 / P4-S3: o login por matrícula fica indisponível para esses
// cadastros; o Diretório avisa). repeated: studentIdentity.duplicateMatriculas, uma vez
// por pedido.
function adminStudentListEntry(s, matchedAdmin, { now = Date.now(), repeated = new Set() } = {}) {
    // Só a presença (lastSeen): a sessão é { tokenHash, createdAt, lastSeen,
    // lastActivityAt, ip } (utils/authSessions.js, sem o token cru), ou só
    // { lastSeen } na semente do TEST_MODE. Também valem os formatos legados
    // { token, lastSeen } e timestamp puro. Lida pelo authSessions (chave própria,
    // e-mail em minúsculas).
    const session = s.email ? studentSessionByEmail(db.memory, s.email) : null;
    const lastSeen = sessionLastSeen(session);
    const isOnline = isStudentSessionOnline(session, now);
    const { password, sessionsInvalidBefore, ...safeStudent } = s;
    const enriched = { ...redactSensitiveStudentData(safeStudent, matchedAdmin), isOnline, lastSeenAt: lastSeen || null };
    // Atraso de login por senhas erradas (H5b): o selo e o "Liberar login" em Alunos.
    const loginProtection = s.email ? loginGuard.protectionFor(loginGuard.accountKey('student', s.email), now) : null;
    if (loginProtection) enriched.loginProtection = loginProtection;
    const matricula = studentIdentity.normalizeMatricula(s.matricula);
    if (matricula && repeated.has(matricula) && !isAnonymizedStudent(s) && !isMergedStudent(s)) enriched.matriculaRepetida = true;
    return enriched;
}

// Propaga a troca de e-mail do aluno para todas as coleções indexadas por e-mail.
function renameStudentEmailEverywhere(oldEmail, newEmail) {
    const same = value => String(value || '').toLowerCase() === oldEmail;
    const memory = db.memory;
    ['progress', 'notes', 'annotations'].forEach(collection => {
        const map = memory[collection];
        if (map && Object.prototype.hasOwnProperty.call(map, oldEmail)) {
            map[newEmail] = map[oldEmail];
            delete map[oldEmail];
        }
    });
    revokeStudentSession(memory, oldEmail);
    // Histórico de digitação (tabela própria): renomeado no mesmo ciclo da gravação.
    db.keystrokes.renameEmail(oldEmail, newEmail);
    ['attendance', 'moduleAccess', 'pedagogicalObservations', 'certificates', 'proctoringLogs', 'forum', 'auditLogs']
        .forEach(collection => (memory[collection] || []).forEach(item => { if (item && same(item.studentEmail)) item.studentEmail = newEmail; }));
    // Notas na lixeira: a cópia guardada na auditoria acompanha o novo e-mail, senão a
    // nota excluída aparece como "aluno fora do cadastro" e não pode ser restaurada.
    (memory.auditLogs || []).forEach(item => {
        const copy = item && item.details && item.details.deletedSubmission;
        if (copy && copy.student && same(copy.student.email)) copy.student.email = newEmail;
    });
    (memory.broadcastMessages || []).forEach(message => {
        if (!message) return;
        if (same(message.targetEmail)) message.targetEmail = newEmail;
        ['acknowledgedBy', 'deletedFor'].forEach(field => {
            if (Array.isArray(message[field])) message[field] = message[field].map(value => same(value) ? newEmail : value);
        });
    });
    (memory.announcements || []).forEach(item => {
        if (!item) return;
        if (item.target === 'aluno' && same(item.targetValue)) item.targetValue = newEmail;
        if (Array.isArray(item.readBy)) item.readBy = item.readBy.map(value => same(value) ? newEmail : value);
    });
    (memory.classes || []).forEach(cls => {
        if (cls && cls.studentReleasedItems && cls.studentReleasedItems[oldEmail]) {
            cls.studentReleasedItems[newEmail] = cls.studentReleasedItems[oldEmail];
            delete cls.studentReleasedItems[oldEmail];
        }
    });
    const examState = memory.studentExamState || {};
    Object.keys(examState).forEach(key => {
        const state = examState[key];
        if (!state || !same(state.studentEmail)) return;
        state.studentEmail = newEmail;
        const renamedKey = key.includes('::') ? key.replace(`::${oldEmail}::`, `::${newEmail}::`) : key.replace(`${oldEmail}_`, `${newEmail}_`);
        if (renamedKey !== key) { examState[renamedKey] = state; delete examState[key]; }
    });
    (memory.examApplications || []).forEach(application => {
        ['studentAdjustments', 'studentVersions'].forEach(field => {
            const map = application && application[field];
            if (map && Object.prototype.hasOwnProperty.call(map, oldEmail)) { map[newEmail] = map[oldEmail]; delete map[oldEmail]; }
        });
    });
    // Coleções novas da fase 3 (entregas, grupos, conversas...): cada uma pelo handler
    // dela, depois dos blocos de cima (utils/studentDataHandlers.js).
    renameStudentData(memory, oldEmail, newEmail);
}

// ---- Ações em lote (tela de Alunos) ----
// A lista de e-mails vem do cliente, então o escopo do professor é reaplicado aqui:
// nunca confiar na seleção recebida. Alunos fora do escopo viram 'skipped', não erro.
function resolveBulkTargets(emails, matchedAdmin) {
    const wanted = [...new Set((Array.isArray(emails) ? emails : [])
        .map(e => String(e || '').trim().toLowerCase())
        .filter(Boolean))];
    const students = db.memory.students;
    const allowed = new Set(filterStudentsForAdmin(students, matchedAdmin)
        .map(s => (s.email || '').toLowerCase()));
    const targets = [];
    const skipped = [];
    wanted.forEach(email => {
        const index = students.findIndex(s => s.email && s.email.toLowerCase() === email);
        if (index === -1) skipped.push({ email, reason: 'Aluno não encontrado.' });
        else if (!allowed.has(email)) skipped.push({ email, reason: 'Fora do seu escopo.' });
        else targets.push(index);
    });
    return { targets, skipped };
}

// ---- Observações pedagógicas controladas (Fase 3) ----
// SEG-04: "Restrita (coordenação)" e a categoria "Acessibilidade pedagógica" (dado de
// saúde) só aparecem para o administrador e para quem escreveu. Editar e excluir:
// administrador ou o próprio autor. O escopo de turma do professor vem do RBAC.
const RESTRICTED_OBSERVATION_VISIBILITY = 'Restrita (coordenação)';

const SENSITIVE_OBSERVATION_CATEGORIES = new Set(['Acessibilidade pedagógica']);

function isRestrictedObservation(obs) {
    return !!obs && (obs.visibility === RESTRICTED_OBSERVATION_VISIBILITY || SENSITIVE_OBSERVATION_CATEGORIES.has(obs.category));
}

function isObservationAuthor(account, obs) {
    const email = String((account && account.email) || '').trim().toLowerCase();
    return !!email && String((obs && obs.author) || '').trim().toLowerCase() === email;
}

function canSeeObservation(account, obs) {
    return isFullAdmin(account) || !isRestrictedObservation(obs) || isObservationAuthor(account, obs);
}

function canChangeObservation(account, obs) {
    return isFullAdmin(account) || isObservationAuthor(account, obs);
}

function createAdminStudentsRouter() {
    const router = express.Router();

    // Redefinir senha do aluno (H5a; UXA-13, SEG-06).
    // - newPassword vazio ou ausente: o servidor gera uma senha temporária (xxxxx-xxxxx) e a
    //   devolve só nesta resposta (temporaryPassword), para o professor entregar ao aluno;
    // - newPassword digitado: passa pela política de senha (a senha "a" era aceita);
    // - nos dois casos o aluno troca a senha no próximo acesso (mustChangePassword, decisão
    //   P3 do Alan), o pedido de "Esqueci a senha" é atendido e o reset fica na auditoria
    //   (student_password_reset, nunca com a senha). Antes não ficava registro nenhum;
    // - a resposta diz o que vale de fato: com TEST_MODE a troca não é pedida
    //   (mustChangePassword false) e, com o aluno em prova agora, ela fica para o primeiro
    //   acesso depois da prova (passwordChangeDeferred), em vez de prometer a troca já.
    // O escopo continua o de sempre: page.students e aluno visível ao professor (guarda).
    router.post('/api/admin/reset-password', ADMIN_SCHEMAS.resetPassword, (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
            const typed = typeof req.body.newPassword === 'string' ? req.body.newPassword.trim() : '';
            if (!email) return res.status(400).json({ success: false, error: 'Informe o e-mail do aluno.', field: 'email' });
            if (req.body.newPassword !== undefined && req.body.newPassword !== null && typeof req.body.newPassword !== 'string') {
                return res.status(400).json({ success: false, error: 'Nova senha inválida.', field: 'newPassword' });
            }
            const findStudent = () => (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
            const target = findStudent();
            if (!target) return res.status(404).json({ error: 'Estudante não encontrado.' });
            // Cadastro anonimizado (H7c) não volta a ter acesso.
            if (isAnonymizedStudent(target)) return res.status(409).json({ success: false, code: 'student_anonymized', error: ANONYMIZED_EDIT_REFUSAL });
            if (isMergedStudent(target)) return res.status(409).json({ success: false, code: 'student_merged', error: MERGED_EDIT_REFUSAL });

            const mode = typed ? 'typed' : 'generated';
            let temporaryPassword = null;
            if (typed) {
                const policy = validateNewPassword(typed, {
                    kind: 'student', email: target.email, name: target.name, nomeSocial: target.nomeSocial, matricula: target.matricula,
                });
                if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'newPassword'));
            } else {
                temporaryPassword = generateTemporaryPassword();
            }

            // Hash com o scrypt assíncrono (DES-07); a busca e a gravação acontecem depois da
            // espera, sem nada mudar no meio.
            const passwordHash = await db.hashPasswordAsync(typed || temporaryPassword);
            const student = findStudent();
            if (!student) return res.status(404).json({ error: 'Estudante não encontrado.' });

            const now = Date.now();
            student.password = passwordHash;
            student.recoveryRequested = false; // Limpa a solicitação de redefinição
            student.passwordChangedAt = new Date(now).toISOString();
            requirePasswordChange(student, 'reset');
            student.updatedAt = now;
            // Quem estava logado com a senha antiga sai (H5b, SEG-10): antes o aparelho onde o
            // aluno estava (ou quem tinha a senha antiga) continuava entrando até 8 h. Com uma
            // tentativa aberta agora, a sessão termina a prova e acaba no primeiro pedido
            // depois dela (sessionsInvalidBefore, conferido em validateStudentSession). Só a
            // tentativa aberta conta: a prova da turma que o aluno ainda não abriu não segura a
            // sessão antiga (ele entra de novo com a senha nova, e a troca dela fica para
            // depois da prova pela regra do H5a). O atraso de login por senhas erradas também
            // é liberado: o aluno entra na hora com a senha nova.
            student.sessionsInvalidBefore = now;
            const attemptOpen = studentHasOpenAttempt(db.memory, student.email, now);
            const inExamNow = studentHasExamInProgress(db.memory, student.email, student, now);
            // O aparelho de antes recebe 401 { reason: 'password_reset' } no pedido seguinte
            // (e não o "sessão expirada" genérico).
            const sessionEnded = !attemptOpen && revokeStudentSession(db.memory, student.email, { reason: 'password_reset', now });
            loginGuard.clear(loginGuard.accountKey('student', student.email));
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'student_password_reset',
                category: 'security',
                studentEmail: student.email,
                details: { mode, mustChangePassword: true },
            }, { timestamp: now });
            await db.save();

            // Com TEST_MODE (demonstração) a troca não é pedida, e com o aluno em prova ela
            // fica para depois: a resposta diz o que vale.
            const changeRequired = passwordChangeRuleActive();
            const deferred = changeRequired && inExamNow;
            res.json({
                success: true,
                message: resetPasswordMessage(changeRequired, deferred),
                mustChangePassword: changeRequired,
                passwordChangeDeferred: deferred,
                sessionEnded,
                ...(temporaryPassword ? { temporaryPassword } : {}),
            });
        });
    });

    // Liberar login do aluno (H5b; SEG-06, decisão 6 do Alan): depois de muitas senhas
    // erradas a conta espera antes de tentar de novo (utils/loginGuard.js); o professor libera
    // na hora, sem mexer na senha. Mesmo escopo do "Redefinir senha": page.students e aluno
    // visível ao professor (validateProfessorRequestScope pelo e-mail do corpo). Fica na
    // auditoria (student_login_unlocked).
    router.post('/api/admin/student/unlock-login', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
            if (!email) return res.status(400).json({ success: false, error: 'Informe o e-mail do aluno.', field: 'email' });
            const student = (db.memory.students || []).find(item => item && item.email && item.email.toLowerCase() === email);
            if (!student) return res.status(404).json({ error: 'Estudante não encontrado.' });
            const key = loginGuard.accountKey('student', email);
            // Só a conta que chegou ao atraso (5 senhas erradas ou mais) é liberada e vai para a
            // auditoria. Com 1 a 4 falhas não há bloqueio: a resposta diz isso e nada muda
            // (antes, o contador era apagado e a auditoria ganhava um desbloqueio vazio; sobra do
            // H5b, J2).
            const before = loginGuard.protectionFor(key);
            const released = before ? loginGuard.clear(key) : false;
            if (released) {
                recordAudit(db.memory, {
                    req,
                    actor: matchedAdmin,
                    action: 'student_login_unlocked',
                    category: 'account',
                    studentEmail: student.email,
                    details: { failures: before.failures, retryAt: before.retryAt },
                });
                await db.save();
            }
            res.json({
                success: true,
                unlocked: released,
                message: released ? 'Login liberado. O aluno já pode entrar.' : 'Este aluno não estava com o login em espera.',
            });
        });
    });

    // Excluir aluno direto saiu (H7c; FUN-03, decisão 4 do Alan): o aluno é desligado
    // primeiro (bulk-status, "Desligar aluno") e o cadastro encerrado é anonimizado ou
    // apagado de vez caso a caso em Cadastros encerrados (routes/adminStudentRecords.js,
    // utils/studentLifecycle.js). A rota antiga responde 410 e não remove nada, para nenhuma
    // tela ou script esquecido apagar o histórico escolar.
    router.post('/api/admin/delete-student', (req, res) => {
        validateAdmin(req, res, () => {
            res.status(410).json({
                success: false,
                code: 'student_delete_replaced',
                error: 'A exclusão direta foi substituída. Desligue o aluno e use Cadastros encerrados.',
            });
        });
    });

    // Obter alunos cadastrados e online
    router.get('/api/admin/students', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const students = db.memory.students;
            const now = Date.now();
            const repeated = studentIdentity.duplicateMatriculas(db.memory);
            const enrichedStudents = students.map(s => adminStudentListEntry(s, matchedAdmin, { now, repeated }));
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            res.json(filterStudentsForAdmin(enrichedStudents, matchedAdmin).filter(student => (
                (!courseId && !studentClass) || studentBelongsToClass(student, studentClass, courseId)
            )));
        });
    });

    // Ficha de um aluno pelo id estável (C1 / P4-S3): a tela abre /alunos/:id e
    // /diretorio/:id sem o e-mail no endereço. Mesmo formato de um item de GET
    // /api/admin/students; escopo do professor pelas turmas do aluno.
    router.get('/api/admin/students/by-id/:id', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const student = studentIdentity.findStudentById(db.memory, String(req.params.id || ''));
            if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
            if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
            res.json(adminStudentListEntry(student, matchedAdmin, { repeated: studentIdentity.duplicateMatriculas(db.memory) }));
        });
    });

    // Criação manual de aluno pelo instrutor
    router.post('/api/admin/student/create', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const { studentPassword, studentClass, classes } = req.body;
            // Suporte retroativo ou novo array. Turmas em objeto viram { name, courseId, period }
            // e `studentClass` guarda só o nome (DES-03).
            let studentClasses = normalizeClassEntriesForStorage(Array.isArray(classes) ? classes : (studentClass ? [studentClass] : []));

            const fields = extractStudentFields(req.body);
            // Aluno sem e-mail (C1 / P4-S3, D23): o e-mail fica em branco, a matrícula é
            // obrigatória e o cadastro ganha o endereço interno aluno-<id>@sem-email.invalid.
            const semEmail = req.body.semEmail === true;
            if (semEmail) delete fields.email;

            if (!fields.name || (!semEmail && !fields.email) || studentClasses.length === 0) {
                const field = !fields.name ? 'name' : (!semEmail && !fields.email ? 'email' : 'classes');
                return res.status(400).json({ success: false, error: semEmail ? 'Dados incompletos. Informe nome e ao menos uma turma.' : 'Dados incompletos. Informe nome, e-mail e ao menos uma turma.', field });
            }
            if (semEmail && !fields.matricula) {
                return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
            }
            // Senha inicial (H5a; UXA-13, SEG-06): em branco, o servidor gera uma temporária e a
            // devolve só nesta resposta; digitada, passa pela política. A caixa "Pedir troca no
            // primeiro acesso" (requirePasswordChange) vem marcada; sem o campo (tela antiga),
            // vale marcada.
            if (studentPassword !== undefined && studentPassword !== null && typeof studentPassword !== 'string') {
                return res.status(400).json({ success: false, error: 'Senha inicial inválida.', field: 'studentPassword' });
            }
            const typedPassword = typeof studentPassword === 'string' ? studentPassword.trim() : '';
            if (typedPassword) {
                const policy = validateNewPassword(typedPassword, {
                    kind: 'student', email: fields.email || '', name: fields.name, nomeSocial: fields.nomeSocial, matricula: fields.matricula,
                });
                if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'studentPassword'));
            }
            const temporaryPassword = typedPassword ? null : generateTemporaryPassword();
            const askPasswordChange = req.body.requirePasswordChange !== false;
            // Hash com o scrypt assíncrono (DES-07) antes da conferência de e-mail repetido e da
            // gravação, que rodam depois da espera, de uma vez.
            const passwordHash = await db.hashPasswordAsync(typedPassword || temporaryPassword);

            const allClasses = db.memory.classes;
            const requestedCourseId = String(req.body.courseId || '').trim();

            // Valida se as turmas existem (no curso informado, quando houver: o nome pode repetir entre cursos)
            for (let c of studentClasses) {
                const className = typeof c === 'string' ? c : (c && (c.name || c.className));
                const classCourse = (c && typeof c === 'object' && c.courseId) || requestedCourseId;
                const matchedClass = allClasses.find(cls => cls.name === className && (!classCourse || String(cls.courseId) === String(classCourse)));
                if (!matchedClass) {
                    return res.status(400).json({ success: false, error: `A turma ${className} não está pré-cadastrada no sistema.`, field: 'classes' });
                }
                // Turma encerrada (B10) não recebe matrícula nova.
                if (!assertClassOpen(matchedClass, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
            }

            const students = db.memory.students;

            // Validações de campos (e-mail válido/único, matrícula única, telefones, status)
            const validation = validateStudentFields(fields, students, null);
            if (!validation.ok) {
                return res.status(400).json({ success: false, error: validation.error, field: validation.field });
            }

            const newStudent = {
                name: fields.name,
                nomeSocial: fields.nomeSocial || '',
                email: fields.email || '',
                matricula: fields.matricula || '',
                phone: fields.phone || '',
                guardianPhone: fields.guardianPhone || '',
                // Opcional pelo professor (H8a-2); o portão do primeiro acesso pede a quem não tem.
                birthDate: fields.birthDate || '',
                unidade: fields.unidade || '',
                status: fields.status || DEFAULT_STATUS, // Padrão: Ativo
                guardian: fields.guardian || null,
                // Dados de acessibilidade/saúde: só o administrador grava (SEG-04).
                accessibility: isFullAdmin(matchedAdmin) ? (fields.accessibility || null) : null,
                password: passwordHash,
                classes: enrollmentChange(null, studentClasses).classes,
                studentClass: classEntryName(studentClasses[0]), // Compatibilidade com submissões legadas (sempre o nome)
                period: fields.period || 'Tarde',
                loginTime: null,
                recoveryRequested: false,
                passwordChangedAt: new Date().toISOString(),
                createdAt: Date.now(),
                updatedAt: Date.now()
            };
            if (askPasswordChange) requirePasswordChange(newStudent, 'created');
            // Id estável desde o cadastro (C1 / P4-S3): as coleções novas gravam studentId.
            studentIdentity.assignStudentId(db.memory, newStudent);
            if (semEmail) {
                newStudent.email = studentIdentity.placeholderEmail(newStudent.id);
                newStudent.semEmail = true;
            }
            students.push(newStudent);

            recordStudentAudit(db.memory, {
                actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                studentEmail: newStudent.email,
                action: 'create',
                changes: [{ field: 'Cadastro', oldValue: '', newValue: 'Aluno criado' }],
                req
            });

            await db.save();
            // O que vale no primeiro acesso: a caixa desmarcada ou TEST_MODE (demonstração)
            // não pedem a troca; a tela escolhe o texto do aviso por aqui.
            // Aluno novo numa turma com prova agora: a troca fica para o primeiro acesso depois
            // dela (passwordChangeDeferred), como no "Redefinir senha".
            const mustChange = askPasswordChange && passwordChangeRuleActive();
            res.json({
                success: true,
                id: newStudent.id,
                mustChangePassword: mustChange,
                passwordChangeDeferred: mustChange && studentHasExamInProgress(db.memory, newStudent.email, newStudent),
                ...(temporaryPassword ? { temporaryPassword } : {}),
            });
        });
    });

    // Atualização de cadastro de aluno pelo instrutor
    router.post('/api/admin/student/update', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const { originalEmail, password, studentClass, classes } = req.body;
            // A senha nunca muda por aqui (H5a, SEG-06): antes esta rota gravava a senha
            // digitada sem a política e até um hash vindo do navegador (isHashed). Trocar a
            // senha é pelo "Redefinir senha" (reset-password), com auditoria e troca no
            // próximo acesso. Campo vazio (telas antigas mandavam password: '') é ignorado.
            if (password !== undefined && password !== null && password !== '') {
                return res.status(400).json({ success: false, error: 'Para trocar a senha, use Redefinir senha.', field: 'password' });
            }

            let studentClasses = normalizeClassEntriesForStorage(Array.isArray(classes) ? classes : (studentClass ? [studentClass] : []));
            const fields = extractStudentFields(req.body);
            // Aluno sem e-mail (C1 / P4-S3, D23): semEmail true troca o e-mail pelo endereço
            // interno (a matrícula passa a ser obrigatória); false com um e-mail de verdade é a
            // troca de e-mail de sempre. Sem o campo (tela antiga), o cadastro sem e-mail
            // continua assim enquanto o e-mail enviado for o interno dele.
            const semEmailChoice = req.body.semEmail === true ? true : (req.body.semEmail === false ? false : undefined);
            // O cadastro continua achado pelo e-mail de antes (originalEmail; no aluno sem
            // e-mail, o endereço interno): é por ele que o guarda confere o escopo do professor.
            const students = db.memory.students;
            const originalEmailNorm = String(originalEmail || '').trim().toLowerCase();

            if (semEmailChoice === true) delete fields.email;
            if (!originalEmailNorm || !fields.name || (semEmailChoice !== true && !fields.email) || studentClasses.length === 0) {
                return res.status(400).json({ error: semEmailChoice === true ? 'Dados incompletos. Informe nome e ao menos uma turma.' : 'Dados incompletos. Informe nome, e-mail e ao menos uma turma.' });
            }

            const studentIndex = students.findIndex(s => s.email && s.email.toLowerCase() === originalEmailNorm);

            if (studentIndex === -1) {
                return res.status(404).json({ error: 'Estudante não encontrado.' });
            }
            // Cadastro anonimizado (H7c) não é editado: os dados pessoais não voltam por aqui.
            if (isAnonymizedStudent(students[studentIndex])) {
                return res.status(409).json({ success: false, code: 'student_anonymized', error: ANONYMIZED_EDIT_REFUSAL });
            }
            if (isMergedStudent(students[studentIndex])) {
                return res.status(409).json({ success: false, code: 'student_merged', error: MERGED_EDIT_REFUSAL });
            }
            const current = students[studentIndex];
            const currentPlaceholder = studentIdentity.hasPlaceholderEmail(current);
            if (semEmailChoice === true) {
                if (!(fields.matricula !== undefined ? fields.matricula : current.matricula)) {
                    return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
                }
                if (!current.id) studentIdentity.assignStudentId(db.memory, current);
                fields.email = currentPlaceholder ? String(current.email).trim().toLowerCase() : studentIdentity.placeholderEmail(current.id);
            }
            const keepsPlaceholder = studentIdentity.isPlaceholderEmail(fields.email) && fields.email === String(current.email || '').trim().toLowerCase();
            if (keepsPlaceholder && fields.matricula !== undefined && !fields.matricula) {
                return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
            }
            // 'Anonimizado' não se aplica por edição: só em Cadastros encerrados.
            if (fields.status !== undefined && isAnonymizedStudent({ status: fields.status })) {
                return res.status(400).json({ success: false, error: ANONYMIZED_STATUS_REFUSAL, field: 'status' });
            }
            if (req.body.statusReason !== undefined && req.body.statusReason !== null && typeof req.body.statusReason !== 'string') {
                return res.status(400).json({ success: false, error: 'O motivo da mudança de situação deve ser um texto.', field: 'statusReason' });
            }

            // Validações (e-mail válido/único, matrícula única, telefones, status) ignorando o próprio.
            const validation = validateStudentFields({ ...fields, classes: studentClasses }, students, originalEmailNorm, { allowPlaceholder: keepsPlaceholder || semEmailChoice === true });
            if (!validation.ok) {
                return res.status(400).json({ success: false, error: validation.error, field: validation.field });
            }
            // Virar 'sem e-mail' com a matrícula repetida de dados antigos (que a validação deixa
            // passar quando não muda) deixaria o aluno sem nenhuma forma de entrar: o login por
            // matrícula não vale para matrícula repetida. Recusa e pede outra matrícula.
            if (semEmailChoice === true && !currentPlaceholder) {
                const wanted = studentIdentity.normalizeMatricula(fields.matricula !== undefined ? fields.matricula : current.matricula);
                const sharing = (studentIdentity.matriculaIndex(db.memory).get(wanted) || []).filter(other => other !== current);
                if (sharing.length > 0) {
                    return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REPEATED, field: 'matricula' });
                }
            }

            const before = students[studentIndex];
            const newEmailNormalized = fields.email;
            // Datas da matrícula (B10): turma que entra ganha 'desde'; turma encerrada não recebe
            // matrícula nova (sair dela pode: a matrícula vai para o histórico).
            const membership = enrollmentChange(before, studentClasses);
            const closedAdded = membership.added.map(entry => findClassByNameAndCourse(db.memory.classes || [], entry.name, entry.courseId)).find(cls => cls && isClassClosed(cls));
            if (closedAdded && !assertClassOpen(closedAdded, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
            // Dados de acessibilidade/saúde: o professor recebe a observação ocultada e não
            // altera esse bloco; o que está gravado continua como está (SEG-04).
            if (!isFullAdmin(matchedAdmin)) delete fields.accessibility;

            // Auditoria: calcula o que mudou ANTES de aplicar.
            const changes = diffStudentForAudit(before, { ...fields, classes: studentClasses });
            // Mudança de situação guarda quando, quem e por quê (H7c).
            const withStatus = applyStudentStatus(before, fields.status || before.status || DEFAULT_STATUS, matchedAdmin, req.body.statusReason);

            students[studentIndex] = {
                ...withStatus,
                name: fields.name,
                nomeSocial: fields.nomeSocial !== undefined ? fields.nomeSocial : (before.nomeSocial || ''),
                email: newEmailNormalized,
                matricula: fields.matricula !== undefined ? fields.matricula : (before.matricula || ''),
                phone: fields.phone !== undefined ? fields.phone : (before.phone || ''),
                guardianPhone: fields.guardianPhone !== undefined ? fields.guardianPhone : (before.guardianPhone || ''),
                birthDate: fields.birthDate !== undefined ? fields.birthDate : (before.birthDate || ''),
                unidade: fields.unidade !== undefined ? fields.unidade : (before.unidade || ''),
                status: fields.status || before.status || DEFAULT_STATUS,
                guardian: fields.guardian !== undefined ? fields.guardian : (before.guardian || null),
                accessibility: fields.accessibility !== undefined ? fields.accessibility : (before.accessibility || null),
                password: before.password,
                classes: studentClasses,
                studentClass: classEntryName(studentClasses[0]), // Compatibilidade (sempre o nome)
                period: fields.period || before.period,
                updatedAt: Date.now()
            };
            // Datas da matrícula e histórico (B10): turma que entrou ganha 'desde', a que saiu vai
            // para o histórico; desligar guarda as matrículas, reativar começa outras.
            students[studentIndex] = enrollmentStatusChange(before, withEnrollmentChange(students[studentIndex], membership));
            if (studentIdentity.isPlaceholderEmail(newEmailNormalized)) students[studentIndex].semEmail = true;
            else delete students[studentIndex].semEmail;

            if (changes.length) {
                recordStudentAudit(db.memory, {
                    actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                    studentEmail: newEmailNormalized,
                    action: 'update',
                    changes,
                    req,
                    reason: withStatus !== before ? withStatus.statusReason : undefined,
                });
            }

            db.save();

            // Cascata nas submissões de notas antigas
            const submissions = db.memory.submissions;
            let submissionsUpdated = false;
            submissions.forEach(sub => {
                if (sub.student && sub.student.email && sub.student.email.toLowerCase() === originalEmailNorm) {
                    sub.student.email = newEmailNormalized;
                    sub.student.name = fields.name;
                    sub.student.studentClass = classEntryName(studentClasses[0]); // Manter primeira turma na submissão antiga
                    if (fields.period) sub.student.period = fields.period;
                    submissionsUpdated = true;
                }
            });
            if (submissionsUpdated) {
                db.save();
            }
            // As demais coleções (progresso, caderno, presença, acessos, observações...) são
            // indexadas pelo e-mail; sem esta cascata o aluno "perdia" tudo ao trocar o login.
            if (newEmailNormalized !== originalEmailNorm) {
                renameStudentEmailEverywhere(originalEmailNorm, newEmailNormalized);
                db.save();
            }

            res.json({ success: true });
        });
    });

    // Matricula vários alunos de uma vez numa turma (adiciona, não substitui as demais).
    router.post('/api/admin/student/bulk-enroll', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { emails, className } = req.body;
            const name = String(className || '').trim();
            const requestedCourseId = String(req.body.courseId || '').trim();
            if (!name) return res.status(400).json({ error: 'Informe a turma.' });

            // O nome da turma pode repetir entre cursos: com o curso informado, a busca é exata.
            const sameName = (db.memory.classes || []).filter(c => c.name === name && (!requestedCourseId || String(c.courseId) === requestedCourseId));
            if (!sameName.length) return res.status(404).json({ error: 'Turma não encontrada.' });
            if (sameName.length > 1) return res.status(400).json({ error: 'Há mais de uma turma com esse nome. Informe o curso.' });
            const cls = sameName[0];
            if (!adminCanAccessClass(matchedAdmin, cls.name, cls.courseId)) {
                return res.status(403).json({ error: 'Turma fora do seu escopo.' });
            }
            // Turma encerrada (B10) não recebe matrícula nova.
            if (!assertClassOpen(cls, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;

            const { targets, skipped } = resolveBulkTargets(emails, matchedAdmin);
            if (!targets.length && !skipped.length) {
                return res.status(400).json({ error: 'Selecione ao menos um aluno.' });
            }

            const students = db.memory.students;
            let updated = 0;
            targets.forEach(index => {
                const before = students[index];
                const current = Array.isArray(before.classes) && before.classes.length
                    ? before.classes
                    : (before.studentClass ? [before.studentClass] : []);
                if (isAnonymizedStudent(before)) {
                    skipped.push({ email: before.email, reason: 'Cadastro anonimizado.' });
                    return;
                }
                if (isMergedStudent(before)) {
                    skipped.push({ email: before.email, reason: MERGED_SKIP_REASON });
                    return;
                }
                if (studentInClass(before, cls.name, cls.courseId)) {
                    skipped.push({ email: before.email, reason: 'Já matriculado nesta turma.' });
                    return;
                }
                // Mesmo formato da aprovação de matrícula; `studentClass` continua sendo o nome
                // da turma principal (antes copiava o objeto e derrubava o Monitor — DES-03).
                const nextClasses = [...normalizeClassEntriesForStorage(current), { name: cls.name, courseId: cls.courseId, period: cls.period || '' }];
                const changes = diffStudentForAudit(before, { classes: nextClasses });
                const primaryName = classEntryName(before.studentClass) || classEntryName(nextClasses[0]);
                students[index] = withEnrollmentChange({
                    ...before,
                    studentClass: primaryName, // Compatibilidade (sempre o nome)
                    period: before.period || (primaryName === cls.name ? cls.period || '' : ''),
                    updatedAt: Date.now(),
                }, enrollmentChange(before, nextClasses));
                if (changes.length) {
                    recordStudentAudit(db.memory, {
                        actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                        studentEmail: before.email,
                        action: 'bulk_enroll',
                        changes,
                        req,
                    });
                }
                updated++;
            });

            if (updated) db.save();
            res.json({ success: true, updated, skipped });
        });
    });

    // Altera a situação (Ativo, Inativo, ...) de vários alunos de uma vez. É também o
    // "Desligar aluno" e o "Reativar" de Cadastros encerrados (H7c): grava quando, quem e o
    // motivo (opcional, até 500 caracteres) no cadastro e na auditoria. Cadastro anonimizado
    // fica de fora ('Cadastro anonimizado'), e 'Anonimizado' não é situação que se aplique aqui.
    router.post('/api/admin/student/bulk-status', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { emails, status } = req.body;
            const nextStatus = typeof status === 'string' ? status.trim() : '';
            if (isAnonymizedStudent({ status: nextStatus })) {
                return res.status(400).json({ success: false, error: ANONYMIZED_STATUS_REFUSAL, field: 'status' });
            }
            if (!STUDENT_STATUSES.includes(nextStatus)) {
                return res.status(400).json({ success: false, error: `Situação inválida. Use uma de: ${STUDENT_STATUSES.join(', ')}.`, field: 'status' });
            }
            const rawReason = req.body.reason;
            if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') {
                return res.status(400).json({ success: false, error: 'O motivo deve ser um texto.', field: 'reason' });
            }
            if (typeof rawReason === 'string' && rawReason.trim().length > STATUS_REASON_MAX) {
                return res.status(400).json({ success: false, error: `O motivo pode ter no máximo ${STATUS_REASON_MAX} caracteres.`, field: 'reason' });
            }
            const reason = cleanStatusReason(rawReason);

            const { targets, skipped } = resolveBulkTargets(emails, matchedAdmin);
            if (!targets.length && !skipped.length) {
                return res.status(400).json({ error: 'Selecione ao menos um aluno.' });
            }

            const students = db.memory.students;
            let updated = 0;
            const now = Date.now();
            targets.forEach(index => {
                const before = students[index];
                if (isAnonymizedStudent(before)) {
                    skipped.push({ email: before.email, reason: 'Cadastro anonimizado.' });
                    return;
                }
                if (isMergedStudent(before)) {
                    skipped.push({ email: before.email, reason: MERGED_SKIP_REASON });
                    return;
                }
                if ((before.status || DEFAULT_STATUS) === nextStatus) {
                    skipped.push({ email: before.email, reason: 'Já está nesta situação.' });
                    return;
                }
                const changes = diffStudentForAudit(before, { status: nextStatus });
                // Desligar guarda as matrículas no histórico; reativar começa outras (B10).
                students[index] = enrollmentStatusChange(before, applyStudentStatus(before, nextStatus, matchedAdmin, reason, { now }));
                if (changes.length) {
                    recordStudentAudit(db.memory, {
                        actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                        studentEmail: before.email,
                        action: 'bulk_status',
                        changes,
                        req,
                        reason,
                    });
                }
                updated++;
            });

            if (updated) db.save();
            res.json({ success: true, updated, skipped });
        });
    });

    // Histórico de auditoria de um aluno (aba Auditoria da ficha) — somente admin
    // (audit.view, decisão P5: o professor recebe 403 e a aba some para ele). As entradas
    // saem lidas por normalizeAuditEntry, como na tela Auditoria, com o rótulo da ação
    // (label): as antigas que guardavam o aluno só em details também aparecem, a hora em
    // texto ordena certo, e a que não é campo do cadastro, como o "Redefinir senha" (H5a),
    // aparece na ficha pelo rótulo. Como lá, os valores passam de novo pela limpeza de
    // segredos (entrada antiga vinda de backup). O endereço interno do aluno sem e-mail
    // (aluno-<id>@sem-email.invalid) sai como 'sem e-mail' em tudo, como em /api/admin/audit
    // (C1 / P4-S3): o próprio aluno aparece como autor do envio de tarefa, por exemplo. O
    // filtro continua pelo e-mail guardado, que a tela manda na consulta.
    router.get('/api/admin/student/audit', (req, res) => {
        validateAdminPermission(req, res, 'audit.view', () => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const logs = (Array.isArray(db.memory.auditLogs) ? db.memory.auditLogs : [])
                .map(normalizeAuditEntry)
                .filter(entry => entry && entry.studentEmail === email)
                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
                .map(auditEntryWithoutSecrets)
                .map(entry => studentIdentity.maskPlaceholderEmailsDeep(entry));
            res.json(logs);
        });
    });

    // Logs de login de um aluno (segurança) — somente admin.
    router.get('/api/admin/student/login-logs', (req, res) => {
        validateAdmin(req, res, () => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const logs = (db.memory.loginLogs || [])
                .filter(l => l.email === email)
                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
                .slice(0, 100)
                // Mesma máscara do endereço interno (C1): a tela não mostra o e-mail do registro,
                // mas a resposta também não o leva.
                .map(entry => studentIdentity.maskPlaceholderEmailsDeep(entry));
            res.json(logs);
        });
    });

    router.get('/api/admin/student/observations', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const list = (db.memory.pedagogicalObservations || [])
                .filter(o => o.studentEmail === email && canSeeObservation(matchedAdmin, o))
                .map(o => ({ ...o, restricted: isRestrictedObservation(o), canEdit: canChangeObservation(matchedAdmin, o) }))
                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            res.json(list);
        });
    });

    router.post('/api/admin/student/observations/create', ADMIN_SCHEMAS.observationCreate, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = (req.body.email || '').trim().toLowerCase();
            const category = (req.body.category || '').trim();
            const text = (req.body.text || '').trim();
            const visibility = (req.body.visibility || '').trim();
            if (!email || !text) return res.status(400).json({ error: 'Aluno e texto da observação são obrigatórios.' });
            if (category && !OBSERVATION_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Categoria inválida.' });
            if (visibility && !OBSERVATION_VISIBILITY.includes(visibility)) return res.status(400).json({ error: 'Visibilidade inválida.' });
            if (!Array.isArray(db.memory.pedagogicalObservations)) db.memory.pedagogicalObservations = [];
            const finalCategory = category || 'Observação geral';
            const obs = {
                id: 'obs_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                studentEmail: email,
                author: (matchedAdmin && matchedAdmin.email) || 'admin',
                category: finalCategory,
                // Dado de saúde nasce restrito à coordenação.
                visibility: SENSITIVE_OBSERVATION_CATEGORIES.has(finalCategory) ? RESTRICTED_OBSERVATION_VISIBILITY : (visibility || 'Equipe pedagógica'),
                text,
                timestamp: Date.now(),
                updatedAt: Date.now(),
            };
            db.memory.pedagogicalObservations.push(obs);
            recordStudentAudit(db.memory, { actor: obs.author, studentEmail: email, action: 'observation_create', changes: [{ field: 'Observação pedagógica', oldValue: '', newValue: obs.category }], req });
            db.save();
            res.json({ success: true, observation: obs });
        });
    });

    router.post('/api/admin/student/observations/update', ADMIN_SCHEMAS.observationUpdate, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id } = req.body;
            const list = db.memory.pedagogicalObservations || [];
            const obs = list.find(o => o.id === id);
            if (!obs || !canSeeObservation(matchedAdmin, obs)) return res.status(404).json({ error: 'Observação não encontrada.' });
            if (!canChangeObservation(matchedAdmin, obs)) return res.status(403).json({ error: 'Só o autor ou o administrador pode editar esta observação.' });
            if (req.body.category !== undefined) {
                const category = String(req.body.category).trim();
                if (category && !OBSERVATION_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Categoria inválida.' });
                obs.category = category || obs.category;
            }
            if (req.body.visibility !== undefined) {
                const visibility = String(req.body.visibility).trim();
                if (visibility && !OBSERVATION_VISIBILITY.includes(visibility)) return res.status(400).json({ error: 'Visibilidade inválida.' });
                obs.visibility = visibility || obs.visibility;
            }
            if (SENSITIVE_OBSERVATION_CATEGORIES.has(obs.category)) obs.visibility = RESTRICTED_OBSERVATION_VISIBILITY;
            if (req.body.text !== undefined) obs.text = String(req.body.text).trim();
            obs.updatedAt = Date.now();
            recordStudentAudit(db.memory, { actor: (matchedAdmin && matchedAdmin.email) || 'admin', studentEmail: obs.studentEmail, action: 'observation_update', changes: [{ field: 'Observação pedagógica', oldValue: '', newValue: 'editada' }], req });
            db.save();
            res.json({ success: true, observation: obs });
        });
    });

    router.post('/api/admin/student/observations/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id } = req.body;
            const list = db.memory.pedagogicalObservations || [];
            const obs = list.find(o => o.id === id);
            if (!obs || !canSeeObservation(matchedAdmin, obs)) return res.status(404).json({ error: 'Observação não encontrada.' });
            if (!canChangeObservation(matchedAdmin, obs)) return res.status(403).json({ error: 'Só o autor ou o administrador pode excluir esta observação.' });
            db.memory.pedagogicalObservations = list.filter(o => o.id !== id);
            recordStudentAudit(db.memory, { actor: (matchedAdmin && matchedAdmin.email) || 'admin', studentEmail: obs.studentEmail, action: 'observation_delete', changes: [{ field: 'Observação pedagógica', oldValue: obs.category, newValue: 'excluída' }], req });
            db.save();
            res.json({ success: true });
        });
    });

    // Presença de um mês específico (para o calendário navegável). Somente admin.
    router.get('/api/admin/student/attendance', (req, res) => {
        validateAdmin(req, res, () => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null; // YYYY-MM
            let list = (db.memory.attendance || []).filter(a => a.studentEmail === email);
            if (month) list = list.filter(a => (a.date || '').slice(0, 7) === month);
            // Dia com a presença automática do login em dia não letivo, que não conta na
            // frequência (naoLetivoId): 'nao_letivo', a não ser que outro registro do dia valha.
            // O registro arquivado na mesclagem de cadastros (C22) não marca o dia: o do
            // cadastro que ficou é o que vale.
            const days = {};
            list.forEach(a => {
                if (!a.date || attendanceUtil.isArchivedAttendanceRecord(a)) return;
                if (attendanceUtil.isIgnoredNonSchoolRecord(a)) {
                    if (!days[a.date]) days[a.date] = 'nao_letivo';
                    return;
                }
                days[a.date] = a.origin || 'login';
            });
            res.json({ month, days });
        });
    });

    // Histórico acadêmico consolidado (Fase 4) — provas/notas + progresso. Somente admin.
    // Conta que não lê nota (Professor auxiliar, canReadStudentGrades): a lista de provas vem
    // vazia, com gradesHidden: true; o resto da ficha (presença, progresso) fica igual.
    router.get('/api/admin/student/academic', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const withGrades = canReadStudentGrades(matchedAdmin);
            const submissions = !withGrades ? [] : (db.memory.submissions || [])
                .filter(s => s.student && s.student.email && s.student.email.toLowerCase() === email)
                // Nota inválida de registro antigo (vazia ou fora de 0 a 10) vai como null + aviso.
                // Fase 3 (P3-S4a): a nota de cada tentativa é a que ela leva para a conta
                // (effectiveScore): a anulada com 'zero' vem com 0, a anulada com
                // 'desconsiderar' e a que aguarda a correção vêm sem nota (a gravada seria só a
                // parcial das objetivas), com integrity e awaitingCorrection para a tela dizer.
                .map(s => {
                    const integrity = integrityDecision(s);
                    const awaitingCorrection = integrity === null && isAwaitingCorrection(s);
                    return {
                        id: s.id,
                        examKey: s.examKey,
                        score: effectiveScore(s),
                        scoreInvalid: integrity === null && !awaitingCorrection && normalizeScore(s.score) === null,
                        integrity,
                        awaitingCorrection,
                        correctCount: s.correctCount,
                        totalCount: s.totalCount,
                        assignedVersion: s.assignedVersion,
                        gradePublished: s.gradePublished === true,
                        timestamp: s.timestamp,
                        // Avaliação manual da turma (man_*, B6): o título, para a ficha não mostrar o id.
                        ...(isManualItemId(s.examKey) ? { manual: true, examTitle: manualAssessmentTitleForSubmission(db.memory.classes || [], s) || 'Avaliação da turma' } : {}),
                        // Período letivo da turma da entrega, quando a data dela cai dentro dele (B8 /
                        // P2-S8): o filtro da ficha passa a ser por período; sem período, null e a
                        // tela usa o semestre do calendário, como antes.
                        periodoLetivo: submissionTerm(db.memory, s, schoolDateOf(s.timestamp)),
                        // Critério do curso da entrega (C1 do P2, B9): a cor da nota na ficha de
                        // Alunos segue a média mínima do curso dela (sem critérios, 6,0).
                        criterio: gradeCriterionFor(db.memory, { courseId: String(s.student.courseId || s.courseId || ''), studentClass: String(s.student.studentClass || s.studentClass || '') }),
                    };
                })
                .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
            const progressMap = (db.memory.progress && db.memory.progress[email]) || {};
            // Só as unidades: a chave companheira '<chave>#itens' (itens vistos da apostila
            // web, AG9c) não é unidade concluída (decisão do coordenador de 06/12, F1b).
            const completedUnits = Object.keys(progressMap).filter(k => progressMap[k] && !k.includes('#'));
            // Sem o registro arquivado na mesclagem de cadastros (C22), que não conta.
            const attendance = (db.memory.attendance || []).filter(a => a.studentEmail === email && !attendanceUtil.isArchivedAttendanceRecord(a)).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            // Certificados (B16): sem students.certificates (professor, Coordenação, Professor
            // auxiliar), o registro vem sem a justificativa, o motivo do cancelamento e o hash
            // do modelo (certificateRecordWithoutInternalText); a lista em si continua visível.
            const canManageCertificates = hasAdminCapability(matchedAdmin, 'students.certificates');
            const certificates = (db.memory.certificates || []).filter(c => c.studentEmail === email).sort((a, b) => (b.issuedAt || 0) - (a.issuedAt || 0))
                .map(c => (canManageCertificates ? c : certificateRecordWithoutInternalText(c)));
            const moduleAccess = (db.memory.moduleAccess || []).filter(m => m.studentEmail === email).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 50);
            res.json({
                ...(withGrades ? {} : { gradesHidden: true }),
                submissions,
                progress: { completedCount: completedUnits.length, completedUnits },
                attendance: { count: attendance.length, recent: attendance.slice(0, 30) },
                certificates,
                moduleAccess
            });
        });
    });

    // Boletim consolidado do aluno (provas por módulo + frequência por disciplina), pronto
    // para o frontend imprimir/salvar em PDF. Só notas publicadas entram na média. A conta
    // mora em utils/studentReport.js (buildStudentReport, B6 / P2-S3), lida também pelo
    // boletim em lote, pelo aviso ao responsável e pelo autoatendimento do aluno; aqui ficam
    // o escopo da conta e quem lê nota (canReadStudentGrades: o Professor auxiliar recebe o
    // boletim sem as provas, gradesHidden: true).
    router.get('/api/admin/student/report', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = String(req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const student = (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
            if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
            if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
            const built = buildStudentReport(db.memory, {
                student,
                courseId: String(req.query.courseId || '').trim(),
                studentClass: String(req.query.studentClass || '').trim(),
                withGrades: canReadStudentGrades(matchedAdmin),
                issuedBy: (matchedAdmin && (matchedAdmin.name || matchedAdmin.email)) || 'Instrutor',
            });
            if (!built.ok) return res.status(built.status).json({ error: built.error });
            res.json(built.report);
        });
    });

    // Painel do aluno — Etapa 1: indicadores consolidados. Somente admin (escopo aplicado pelo guard).
    router.get('/api/admin/student/dashboard', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = (req.query.email || '').trim().toLowerCase();
            if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            // Curso/turma ativos da ficha: a média é a dessa matrícula, consolidada como em
            // Resultados e no boletim (inclui notas ainda não publicadas: visão do professor).
            res.json(computeStudentDashboard(db.memory, email, {
                courseId: String(req.query.courseId || '').trim(),
                studentClass: String(req.query.studentClass || '').trim(),
                // Módulos da estrutura da turma (com as variantes dela), como no boletim.
                structureFor: (courseId, className) => (courseId ? effectiveStructure(courseId, className)?.structure : null),
                // Sem nota para quem não lê nota (Professor auxiliar): gradesHidden: true.
                withGrades: canReadStudentGrades(matchedAdmin),
                // Fim do período letivo da turma, para a situação da conta única (B6).
                hoje: settingsUtil.today(),
            }));
        });
    });

    return router;
}

module.exports = { createAdminStudentsRouter };
