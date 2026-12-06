// ---------------------------------------------------------------------------
// Sessão e conta do aluno: presença do ping, sair, turmas abertas para cadastro, estado da
// turma, cadastro, Minha conta, pedidos de matrícula, login, recuperação e troca de senha.
// Saiu do student.js na divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5) sem
// mudar comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os
// middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js confere a
// pilha). Montado em student.js por createStudentSessionRouter().
//
// GET    /api/ping
// POST   /api/student/logout, /api/student/leave
// GET    /api/classes
// GET    /api/status
// POST   /api/student/register
// GET    /api/student/account
// GET    /api/student/enrollments
// POST   /api/student/enrollments/request, /api/student/enrollments/cancel
// POST   /api/student/login, /api/student/recover, /api/student/change-password
//
// A limpeza das sessões vencidas (timer 'session-prune') é registrada ao carregar este
// arquivo, como era ao carregar o student.js.
// ---------------------------------------------------------------------------
const express = require('express');
const crypto = require('crypto');
const db = require('../database.js');
const {
    normalizeIp,
    validateStudentSession,
    validateAnySession,
    sanitizeOnlineExamConfigsForStudent,
    studentExamConfigsSummary,
    getStudentReleasedItems,
    getReleasedItemsForClass,
    findClassByNameAndCourse,
} = require('../middlewares.js');
const {
    extractStudentFields,
    validateStudentFields,
    DEFAULT_STATUS,
    studentClassEntries,
    primaryStudentClassName,
    isMergedStudent,
    mergeTargetOf,
} = require('../utils/students.js');
const { recordLoginLog } = require('../utils/security.js');
const legalAcceptance = require('../utils/legalAcceptance.js');
const attendanceUtil = require('../utils/attendance.js');
const { lessonsForDate, isClassClosed } = require('../utils/academicCalendar.js');
const examSchedule = require('../utils/examSchedule.js');
const settingsUtil = require('../utils/settings.js');
const {
    createStudentSession,
    hasSessionCredential,
    revokeStudentSession,
    pruneExpiredSessions,
    studentSessionByEmail,
} = require('../utils/authSessions.js');
const {
    noteSessionEnded,
    recordSessionReplaced,
    requestUserAgent,
} = require('../utils/examSessionIntegrity.js');
const { attemptPasswordLogin } = require('../utils/passwordLogin.js');
const { studentPhones, studentSessionProfile } = require('../utils/studentProfile.js');
const studentIdentity = require('../utils/studentIdentity.js');
const { passwordPolicyRefusal, validateNewPassword } = require('../utils/passwordPolicy.js');
const {
    passwordChangeRuleActive,
    passwordChanged,
    requirePasswordChange,
    studentHasExamInProgress,
    studentPasswordChangeState,
} = require('../utils/passwordChange.js');
const { body, bool, either, shape, str } = require('../utils/inputSchema.js');
const serverLifecycle = require('../utils/serverLifecycle.js');
const { recordAudit } = require('../utils/audit.js');
const groupRules = require('../utils/classGroups.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { emailField, passwordField, courseField, classField, idField } = require('../utils/studentFields.js');

// Entrada das rotas (fase 2, H9b: ENG-03): tipo e tamanho de cada campo
// (utils/inputSchema.js), com os campos comuns do aluno de utils/studentFields.js; a
// presença de cada campo continua com a rota, com as mensagens de antes. Nas rotas com
// sessão o schema vem depois de validateStudentSession: quem não entrou recebe o 401.
const SESSION_SCHEMAS = {
    // Login: tipo errado continua com a mensagem de antes ('E-mail e senha são obrigatórios.').
    login: body({
        email: str({ max: 254, nullable: true, label: 'e-mail', typeMessage: 'E-mail e senha são obrigatórios.' }),
        password: str({ max: 200, trim: false, nullable: true, label: 'senha', typeMessage: 'E-mail e senha são obrigatórios.' }),
    }),
    register: body({
        name: str({ max: 120, nullable: true, label: 'nome' }),
        nomeSocial: str({ max: 120, nullable: true, label: 'nome social' }),
        email: emailField(),
        password: passwordField(),
        phone: str({ max: 40, nullable: true, label: 'telefone' }),
        guardianPhone: str({ max: 40, nullable: true, label: 'telefone do responsável' }),
        matricula: str({ max: 200, nullable: true, label: 'matrícula' }),
        unidade: str({ max: 200, nullable: true, label: 'unidade' }),
        status: str({ max: 200, nullable: true, label: 'situação' }),
        period: str({ max: 200, nullable: true, label: 'período' }),
        courseId: courseField(),
        studentClass: classField(),
        acceptedTerms: either([bool(), str({ max: 20 })], { nullable: true, label: 'aceite dos Termos' }),
        guardian: shape({
            name: str({ max: 120, nullable: true, label: 'nome do responsável' }),
            phone: str({ max: 40, nullable: true, label: 'telefone do responsável' }),
            email: emailField('e-mail do responsável'),
            parentesco: str({ max: 200, nullable: true, label: 'parentesco' }),
            observacao: str({ max: 200, nullable: true, label: 'observação do responsável' }),
        }, { nullable: true, label: 'responsável' }),
        accessibility: shape({
            observacao: str({ max: 200, nullable: true, label: 'observação de acessibilidade' }),
        }, { nullable: true, label: 'acessibilidade' }),
    }),
    recover: body({ email: emailField() }),
    leave: body({ email: emailField(), sessionToken: str({ max: 200, trim: false, nullable: true, label: 'sessão' }) }),
    changePassword: body({ currentPassword: passwordField('senha atual'), newPassword: passwordField('nova senha') }),
    enrollmentRequest: body({ email: emailField(), courseId: courseField(), studentClass: classField() }),
    enrollmentCancel: body({ email: emailField(), id: idField('solicitação') }),
};

// Marca a presença automática do dia (origem "login", exibida como "Automática"),
// no máx. 1x/dia por turma, respeitando a config (liga/desliga + janela + fuso).
// Usada tanto no POST de login quanto no heartbeat (/api/ping): assim, alunos cuja
// sessão foi retomada pelo navegador (sem novo POST de login) também são marcados
// presentes ao voltarem no dia seguinte.
// FUN-X2 / CRIT-02: só vale dentro da janela das aulas do dia da turma (do início da
// primeira aula menos a tolerância até o fim da última) e, se configurada, também da
// janela do Sistema. Fora disso o acesso não cria registro nem falta (quem entra às
// 18h para estudar não ganha falta nas aulas da manhã). Guarda IP, navegador e hora
// do acesso para o professor conferir na Chamada. Retorna true se criou o registro.
function ensureDailyLoginAttendance(rawEmail, { req = null, source = 'login' } = {}) {
    try {
        const normalizedEmail = String(rawEmail || '').trim().toLowerCase();
        if (!normalizedEmail) return false;
        const _stPres = settingsUtil.getSettings();
        if (!_stPres.attendance.autoOnLogin || !settingsUtil.withinAttendanceWindow(_stPres)) return false;
        const student = (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === normalizedEmail);
        if (!student) return false;
        const status = String(student.status || '').trim().toLowerCase();
        if (!['ativo', 'active'].includes(status)) return false;
        if (!Array.isArray(db.memory.attendance)) db.memory.attendance = [];
        const _today = settingsUtil.today();
        const horaAcesso = settingsUtil.nowHHMM(_stPres.timezone);
        // Turma da matrícula aprovada que tem aula agora (a turma principal primeiro).
        const primary = primaryStudentClassName(student).toLowerCase();
        const candidates = studentClassEntries(student)
            .sort((a, b) => (b.name.toLowerCase() === primary) - (a.name.toLowerCase() === primary))
            .map(entry => findClassByNameAndCourse(db.memory.classes || [], entry.name, entry.courseId)
                || (db.memory.classes || []).find(c => String(c.name || '').toLowerCase() === entry.name.toLowerCase()
                    && (!entry.courseId || !c.courseId || String(c.courseId) === entry.courseId)))
            // Turma encerrada (B10) não tem mais aula: o acesso não cria presença nela.
            .filter(cls => cls && studentBelongsToClass(student, cls) && !isClassClosed(cls));
        // As aulas de hoje pelo calendário (FUN-15): em dia não letivo e fora do período
        // letivo da turma não há aula, e o acesso não cria presença nem falta.
        const classObj = candidates.find(cls => {
            const cfg = attendanceUtil.effectiveAttendanceConfig(cls);
            return attendanceUtil.withinClassDayWindow(lessonsForDate(db.memory, cls, _today), cfg.toleranciaMin, horaAcesso);
        });
        if (!classObj) return false;
        const _cls = classObj.name;
        const _courseId = String(classObj.courseId || '');
        // Já existe algum lançamento hoje para essa turma? (chamada do professor tem prioridade)
        const _hasToday = db.memory.attendance.some(a => a.studentEmail === normalizedEmail && a.date === _today
            && (!a.studentClass || a.studentClass === _cls)
            && (!a.courseId || !_courseId || String(a.courseId) === _courseId));
        if (_hasToday) return false;
        // Marca por aula conforme a hora do acesso + tolerância da turma.
        const cfg = attendanceUtil.effectiveAttendanceConfig(classObj);
        const gradeAulas = lessonsForDate(db.memory, classObj, _today);
        const aulas = attendanceUtil.deriveAulasFromArrival(gradeAulas, horaAcesso, cfg.toleranciaMin);
        db.memory.attendance.push({
            id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            studentEmail: normalizedEmail,
            studentClass: _cls,
            courseId: _courseId,
            date: _today,
            origin: 'login',
            source: source === 'heartbeat' ? 'heartbeat' : 'login',
            horaAcesso,
            ip: req ? normalizeIp(req.ip || (req.socket && req.socket.remoteAddress)) : '',
            userAgent: req ? String(req.get('user-agent') || '').slice(0, 300) : '',
            aulas,
            justificativa: null,
            markedBy: null,
            timestamp: Date.now(),
        });
        return true;
    } catch (e) { return false; }
}

// Saída do aluno. Só encerra a PRÓPRIA sessão: sem autenticação qualquer pessoa na
// rede derrubava a sessão de um aluno pelo e-mail, inclusive durante a prova.
// - POST /api/student/logout: o "Sair" do portal (H5b, SEG-10). Antes o "Sair" só
//   apagava o navegador e o token seguia valendo no servidor por até 8 h (computador de
//   laboratório compartilhado);
// - POST /api/student/leave: o mesmo, com o corpo em texto (beacon de saída antigo).
function parseLeaveBody(req, res, next) {
    if (typeof req.body === 'string') {
        let parsed = null;
        try { parsed = req.body.trim().startsWith('{') ? JSON.parse(req.body) : null; } catch (jsonErr) {}
        req.body = parsed && typeof parsed === 'object' ? parsed : { email: req.body.trim() };
    }
    next();
}

async function endStudentSession(req, res) {
    // O motivo fica guardado: o pedido seguinte do token antigo (outra aba) recebe 401
    // com reason 'logout'. A sessão sai também da tabela auth_sessions (H3a-2): sem a
    // gravação ela voltaria depois de um reinício do servidor.
    // Com a prova em andamento, a tentativa guarda o aparelho que saiu: o login seguinte
    // conta como outro aparelho (P3-S13, D28). Sem isso, "Sair" numa segunda aba e entrar
    // em outro aparelho contornava a trava e o registro do outro login.
    noteSessionEnded(db.memory, { email: req.studentEmail, session: req.studentSession, reason: 'logout' });
    revokeStudentSession(db.memory, req.studentEmail, { reason: 'logout' });
    await db.save();
    res.json({ success: true });
}

function enrollmentPayload(student) {
    const allClasses = db.memory.classes || [];
    const allCourses = db.memory.courses || [];
    const rawClasses = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    const classes = rawClasses.map(item => {
        if (item && typeof item === 'object') return { name: item.name || '', courseId: item.courseId || '', period: item.period || '' };
        const cls = allClasses.find(candidate => candidate.name === item);
        return { name: String(item || ''), courseId: cls?.courseId || '', period: cls?.period || student.period || '' };
    }).filter(item => item.name);
    const courses = [...new Set(classes.map(item => item.courseId).filter(Boolean))].map(courseId => {
        const course = allCourses.find(item => item.id === courseId);
        const membership = classes.find(item => item.courseId === courseId);
        return { id: courseId, name: course?.name || courseId, description: course?.description || '', className: membership?.name || '' };
    });
    const requests = (student.enrollmentRequests || []).map(request => {
        const course = allCourses.find(item => item.id === request.courseId);
        return { ...request, courseName: course?.name || request.courseId };
    }).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    return { classes, courses, requests };
}

// Remove apenas sessões que atingiram o prazo absoluto. O heartbeat controla
// a presença exibida no monitor, mas uma aba em segundo plano pode ter seus
// timers suspensos pelo navegador e não pode perder a autenticação por isso.
// Tarefa de fundo: gravação { detached: true } (a falha vai para o crash.log pelo
// motor de gravação, que regrava sozinho).
// Registrada no ciclo de vida do servidor (H3c): o desligamento ordenado a para antes do
// db.close, e uma volta no meio do desligamento não grava num banco já fechado.
serverLifecycle.registerTimer('session-prune', setInterval(() => {
    const absoluteHours = Number(settingsUtil.getSettings().session.absoluteHours) || 8;
    const removed = pruneExpiredSessions(db.memory, { absoluteTtlMs: absoluteHours * 3600000 });
    if (removed) db.save({ detached: true }).catch(() => {});
}, 15 * 60 * 1000));

function createStudentSessionRouter() {
    const router = express.Router();

    // Ping do Aluno para manter a sessão online. validateStudentSession já conferiu a
    // sessão (token e e-mail) e atualizou a presença (lastSeen), que serve só para o
    // contador "online". O ramo antigo que criava aqui uma sessão sem token saiu: ele
    // nunca era alcançado depois da validação e gravaria sessão que não é do login.
    router.get('/api/ping', validateStudentSession, (req, res) => {
        if (req.query.email) {
            // Presença automática também no heartbeat: cobre alunos com sessão já ativa
            // (retomada do navegador), que não passam de novo pelo POST /api/student/login.
            // Rota quente (H1-c, DES-01): só a presença nova, sem segurar a resposta do
            // heartbeat (detached); a falha fica com a regravação de fundo do motor.
            if (ensureDailyLoginAttendance(req.studentEmail, { req, source: 'heartbeat' })) {
                db.save({ only: ['attendance', 'authSessions'], detached: true }).catch(() => {});
            }
        }
        // A tela do portal acompanha a troca obrigatória de senha por aqui (H5a): pedida pelo
        // professor com o aluno já logado, ou já feita em outro aparelho.
        const passwordChange = req.studentPasswordChange || {};
        res.json({
            success: true,
            passwordChangeRequired: passwordChange.required === true,
            ...(passwordChange.required ? { passwordChangeReason: passwordChange.reason } : {}),
            // Versão publicada dos documentos, a mesma do sino (notifications): o aluno sem
            // turma (autocadastro pendente) não tem sino, e o portão de primeiro acesso dele
            // só via os Termos novos quando a guarda de 10 min vencia.
            legalVersion: legalAcceptance.publishedLegalVersion(db.memory),
        });
    });

    router.post('/api/student/logout', express.text({ type: 'text/plain' }), parseLeaveBody, validateStudentSession, SESSION_SCHEMAS.leave, endStudentSession);

    router.post('/api/student/leave', express.text({ type: 'text/plain' }), parseLeaveBody, validateStudentSession, SESSION_SCHEMAS.leave, endStudentSession);

    // Retorna a lista de turmas liberadas para cadastro de aluno
    router.get('/api/classes', (req, res) => {
        const classes = db.memory.classes;
        const courses = db.memory.courses || [];
        const isCourseDeleted = (course) => course && (course.deleted === true || course.status === 'deleted' || course.status === 'inactive' || !!course.deletedAt);
        // Turma encerrada (B10) não recebe matrícula nova: some da lista do cadastro.
        const activeClasses = classes.filter(c => c.registrationEnabled && !isClassClosed(c)).map(c => {
            const course = courses.find(course => course.id === c.courseId);
            if (!course || isCourseDeleted(course)) return null;
            return {
                name: c.name,
                courseId: c.courseId,
                courseName: course ? course.name : 'Curso Desconhecido'
            };
        }).filter(Boolean);
        res.json(activeClasses);
    });

    // Retorna o status da prova ativa e itens liberados (específicos por turma).
    // Exige sessão (aluno ou instrutor). O aluno precisa ter matrícula aprovada na turma
    // e recebe só metadados das provas (estado, horários); enunciados e alternativas
    // nunca vão por aqui. Os itens liberados dele (e a máscara do gabarito) são os da conta
    // da SESSÃO, nunca os do e-mail da URL. O instrutor continua recebendo a configuração
    // completa (sem gabarito) e vê o que está gravado, sem a máscara do aluno, para
    // conseguir bloquear pela tela um gabarito liberado (o e-mail da URL escolhe o aluno das
    // liberações individuais, em Alunos).
    router.get('/api/status', validateAnySession, (req, res) => {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        const studentClass = req.query.studentClass;
        const courseId = req.query.courseId;
        const isAdmin = req.requester?.role === 'admin';
        const studentEmail = isAdmin
            ? String(req.query.studentEmail || req.query.email || '')
            : String(req.requester?.email || '');
        if (!studentClass) {
            return res.json({ 
                activeExamKey: null,
                activeExamQuestionCount: 0,
                releasedItems: {}
            });
        }

        const classes = db.memory.classes;
        const cls = findClassByNameAndCourse(classes, studentClass, courseId);
        if (!cls) {
            return res.json({ 
                activeExamKey: null,
                activeExamQuestionCount: 0,
                releasedItems: {}
            });
        }

        if (req.requester.role === 'student') {
            if (!studentBelongsToClass(req.studentAccount, cls)) {
                return res.status(403).json({ error: 'Turma não autorizada para este estudante.' });
            }
            return res.json({
                examConfigs: cls.examConfigs || {},
                onlineExamConfigs: studentExamConfigsSummary(cls.onlineExamConfigs),
                releasedItems: getStudentReleasedItems(cls, req.studentEmail),
                releaseMeta: cls.releaseMeta || {}
            });
        }

        res.json({
            examConfigs: cls.examConfigs || {},
            onlineExamConfigs: sanitizeOnlineExamConfigsForStudent(cls.onlineExamConfigs),
            releasedItems: isAdmin ? getReleasedItemsForClass(cls, studentEmail) : getStudentReleasedItems(cls, studentEmail),
            releaseMeta: cls.releaseMeta || {},
            // Liberações agendadas da turma (P3-S12, D27), só para o painel (Materiais).
            ...(isAdmin ? { releaseSchedule: examSchedule.releaseScheduleView(cls, { memory: db.memory }) } : {}),
            // Liberação por grupo (P5-S5): por item, os grupos ativos com ele liberado, e os
            // grupos ativos da turma para o seletor "Liberar para um grupo" (só o painel).
            ...(isAdmin ? {
                groupReleases: groupRules.groupReleasesView(db.memory, cls),
                grupos: groupRules.groupOptionsForClass(db.memory, cls).map(({ membros, ...group }) => group),
            } : {}),
        });
    });

    // Cadastro de Aluno
    router.post('/api/student/register', SESSION_SCHEMAS.register, async (req, res) => {
        // 60 cadastros a cada 10 min por IP (H5b, DES-X2): a turma toda se cadastrando na
        // primeira aula, atrás do mesmo roteador, cabe; antes eram 10 por minuto.
        const { rateLimit } = require('../utils/rateLimit.js');
        const _rl = rateLimit(`student-register:${normalizeIp(req.ip || req.socket.remoteAddress)}`, { max: 60, windowMs: 10 * 60 * 1000 });
        if (!_rl.allowed) {
            return res.status(429).json({ error: 'Muitos cadastros seguidos. Aguarde um instante e tente novamente.' });
        }
        const { password, studentClass, courseId } = req.body;
        const fields = extractStudentFields(req.body);

        // Formato dos 400 combinado entre os grupos: { success: false, error, field } (o campo
        // que falta primeiro, na ordem da tela).
        const missingField = [['name', fields.name], ['email', fields.email], ['password', password], ['courseId', courseId], ['studentClass', studentClass]]
            .find(([, value]) => !value);
        if (missingField) {
            return res.status(400).json({ success: false, error: 'Dados incompletos.', field: missingField[0] });
        }
        // Política de senha (H5a, SEG-06): a senha "1" era aceita. O autocadastro nunca pede
        // a troca no primeiro acesso: quem escolheu a senha foi o próprio aluno.
        const policy = validateNewPassword(password, {
            kind: 'student', email: fields.email, name: fields.name, nomeSocial: fields.nomeSocial,
        });
        if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy));

        const classes = db.memory.classes;
        const matchedClass = classes.find(c => c.name === studentClass && c.courseId === courseId && c.registrationEnabled && !isClassClosed(c));
        if (!matchedClass) {
            return res.status(400).json({ success: false, error: 'A turma selecionada não existe ou não está liberada para cadastro.', field: 'studentClass' });
        }

        const period = matchedClass.period || 'Tarde';
        const students = db.memory.students;

        // Autocadastro: apenas campos que o aluno pode informar sem prejuízo ao admin.
        // Matrícula, unidade e status NÃO são autodeclarados — ficam sob controle do admin
        // (status sempre nasce "Ativo").
        const selfFields = {
            name: fields.name,
            nomeSocial: fields.nomeSocial,
            email: fields.email,
            phone: fields.phone,
            guardian: fields.guardian,
        };
        const validation = validateStudentFields(selfFields, students, null);
        if (!validation.ok) {
            return res.status(400).json({ success: false, error: validation.error, field: validation.field });
        }

        if (!req.body.acceptedTerms) {
            return res.status(400).json({ success: false, error: 'É necessário aceitar os Termos de Uso e a Política de Privacidade.', field: 'acceptedTerms' });
        }
        // Primeiro acesso (H8a-2; SEG-08, SEG-09): data de nascimento obrigatória; menor de 18
        // anos informa o responsável (nome e telefone ou e-mail); o aceite vale para os
        // documentos atuais. A tela manda os ids dos documentos que mostrou: se a escola
        // publicou outra versão no meio, 409 para o aluno ler a nova. Sem os ids (tela antiga
        // ainda no navegador), vale o documento atual.
        let registration;
        try {
            registration = legalAcceptance.checkRegistration(db.memory, req.body, { courseId });
        } catch (error) {
            if (!(error instanceof legalAcceptance.PrivacyAcceptError)) throw error;
            return res.status(error.status).json(legalAcceptance.privacyErrorBody(error));
        }

        // Hash com o scrypt assíncrono (DES-07). Durante a espera outro cadastro pode ter
        // entrado com o mesmo e-mail: a conferência de e-mail repetido roda de novo depois.
        const passwordHash = await db.hashPasswordAsync(String(password).trim());
        const currentStudents = db.memory.students;
        const recheck = validateStudentFields(selfFields, currentStudents, null);
        if (!recheck.ok) {
            return res.status(400).json({ success: false, error: recheck.error, field: recheck.field });
        }

        const enrollmentRequest = {
            id: `enrollment_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
            courseId,
            requestedClassName: studentClass,
            requestedPeriod: period,
            status: 'pending',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            reviewedAt: null,
            reviewedBy: null,
            rejectionReason: '',
        };
        const studentObj = {
            name: fields.name,
            nomeSocial: fields.nomeSocial || '',
            email: fields.email,
            phone: fields.phone || '',
            guardianPhone: (registration.guardian && registration.guardian.phone) || (fields.guardian && fields.guardian.phone) || '',
            guardian: registration.guardian
                ? { ...(fields.guardian || {}), ...registration.guardian, observacao: (fields.guardian && fields.guardian.observacao) || '' }
                : (fields.guardian || null),
            birthDate: registration.birthDate,
            matricula: '',
            unidade: '',
            status: DEFAULT_STATUS,
            password: passwordHash,
            classes: [],
            studentClass: '',
            period: '',
            enrollmentRequests: [enrollmentRequest],
            loginTime: null,
            recoveryRequested: false,
            passwordChangedAt: new Date().toISOString(),
            // Aceite do documento exato (H8a-2): { documentId, version, schoolId, at, ip,
            // device }. Antes do H8a-2 gravava só { version: '1.0' }.
            termsAcceptance: legalAcceptance.buildDocumentAcceptance(registration.terms, registration.school, req),
            privacyAcceptance: legalAcceptance.buildDocumentAcceptance(registration.privacy, registration.school, req),
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        // Id estável do aluno (C1 / P4-S3) desde o cadastro: as coleções novas gravam studentId.
        studentIdentity.assignStudentId(db.memory, studentObj);
        currentStudents.push(studentObj);
        recordAudit(db.memory, {
            req,
            // Sem sessão no cadastro: o papel vem da conta passada (o aluno, como no portão).
            actor: { email: studentObj.email, role: 'aluno' },
            action: 'privacy_accept',
            category: 'privacy',
            studentEmail: studentObj.email,
            courseId,
            details: legalAcceptance.acceptAuditDetails([registration.terms, registration.privacy], {
                source: 'cadastro',
                schoolId: registration.school ? registration.school.id : null,
                isMinor: registration.isMinor,
                guardianInformed: !!registration.guardian,
            }),
        });
        db.memory.students = currentStudents;
        db.save();

        res.json({ success: true, enrollmentRequest });
    });

    // Dados da conta para Minha conta (H5b; SEG-16): a matrícula não vai no perfil do login
    // (utils/studentProfile.js), que fica guardado no navegador; a tela a lê aqui, na hora.
    // Desde o B18 (P4-S13, FUN-17), também os telefones do aluno e do responsável e se ele pode
    // mudá-los (POST /api/student/profile, routes/studentAcademic.js). Na prévia, o aluno
    // virtual vem sem telefone e sem poder mudar.
    router.get('/api/student/account', validateStudentSession, (req, res) => {
        const student = req.studentAccount || {};
        const phones = req.preview ? { phone: '', guardianPhone: '', podeAlterarTelefone: false } : studentPhones(req.studentAccount || null);
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, matricula: typeof student.matricula === 'string' ? student.matricula : (student.matricula == null ? '' : String(student.matricula)), ...phones });
    });

    router.get('/api/student/enrollments', validateStudentSession, (req, res) => {
        res.json(enrollmentPayload(req.studentAccount));
    });

    router.post('/api/student/enrollments/request', validateStudentSession, SESSION_SCHEMAS.enrollmentRequest, async (req, res) => {
        const courseId = String(req.body.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const matchedClass = (db.memory.classes || []).find(item => item.courseId === courseId && item.name === studentClass && item.registrationEnabled && !isClassClosed(item));
        if (!matchedClass) return res.status(400).json({ error: 'A turma não está disponível para matrícula.' });
        const student = req.studentAccount;
        const memberships = Array.isArray(student.classes) ? student.classes : [];
        if (memberships.some(item => item && typeof item === 'object' && item.courseId === courseId)) {
            return res.status(409).json({ error: 'Você já está matriculado neste curso.' });
        }
        if (!Array.isArray(student.enrollmentRequests)) student.enrollmentRequests = [];
        if (student.enrollmentRequests.some(item => item.courseId === courseId && item.status === 'pending')) {
            return res.status(409).json({ error: 'Já existe uma solicitação pendente para este curso.' });
        }
        const request = {
            id: `enrollment_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
            courseId,
            requestedClassName: studentClass,
            requestedPeriod: matchedClass.period || '',
            status: 'pending',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            reviewedAt: null,
            reviewedBy: null,
            rejectionReason: '',
        };
        student.enrollmentRequests.push(request);
        student.updatedAt = Date.now();
        await db.save();
        res.json({ success: true, request });
    });

    router.post('/api/student/enrollments/cancel', validateStudentSession, SESSION_SCHEMAS.enrollmentCancel, async (req, res) => {
        const request = (req.studentAccount.enrollmentRequests || []).find(item => item.id === req.body.id);
        if (!request) return res.status(404).json({ error: 'Solicitação não encontrada.' });
        if (request.status !== 'pending') return res.status(409).json({ error: 'Somente solicitações pendentes podem ser canceladas.' });
        request.status = 'cancelled';
        request.updatedAt = Date.now();
        req.studentAccount.updatedAt = Date.now();
        await db.save();
        res.json({ success: true });
    });

    // Login do aluno
    router.post('/api/student/login', SESSION_SCHEMAS.login, async (req, res) => {
        // Senha conferida com o scrypt assíncrono (utils/passwordLogin.js, DES-07): a turma
        // entrando junto não para o servidor. O hash antigo é regravado em scrypt$ lá.
        // A senha errada não espera o banco (H5b): a falha fica em loginLogs na memória e a
        // gravação é agrupada (no máximo uma a cada 60 s, utils/security.js). Antes cada
        // senha errada fazia um db.save() inteiro.
        // 'E-mail ou matrícula' (C1 / P4-S3, D22): texto sem '@' é a matrícula, trocada aqui
        // pelo e-mail da conta. Matrícula de ninguém ou repetida segue como veio e dá o mesmo
        // erro (e o mesmo tempo) da senha errada; o atraso progressivo conta a conta achada.
        const resolved = typeof req.body.email === 'string' ? studentIdentity.resolveStudentLogin(db.memory, req.body.email) : null;
        const login = await attemptPasswordLogin({ kind: 'student', email: resolved ? resolved.login : req.body.email, password: req.body.password, req });
        if (!login.ok) return res.status(login.status).json(login.body);
        const student = login.account;
        const normalizedEmail = login.email;

        const status = String(student.status || '').trim().toLowerCase();
        if (!['ativo', 'active'].includes(status)) {
            recordLoginLog(db.memory, { email: normalizedEmail, role: 'student', status: 'blocked', reason: `Status: ${student.status || 'não informado'}`, req });
            await db.save({ only: ['loginLogs'] });
            return res.status(403).json({ error: 'Esta conta está bloqueada ou inativa. Procure o instrutor.' });
        }

        // Senha fraca pela política de hoje (H5a, decisão P3 do Alan): a troca passa a ser
        // pedida, menos durante uma prova em andamento (fica para o login seguinte) e com
        // TEST_MODE (contas demo). Quem já tinha a troca pedida e está em prova segue sem
        // ela nesta sessão (utils/passwordChange.js).
        const inExam = passwordChangeRuleActive() && studentHasExamInProgress(db.memory, normalizedEmail, student);
        if (passwordChangeRuleActive() && login.weakPassword && student.mustChangePassword !== true && !inExam) {
            requirePasswordChange(student, 'weak');
        }

        student.loginTime = new Date().toISOString();
        student.lastLoginAt = Date.now();
        student.lastLoginIp = normalizeIp(req.ip || req.socket.remoteAddress);
        recordLoginLog(db.memory, { email: normalizedEmail, role: 'student', status: 'success', req });
        // Presença automática por login: respeita config (liga/desliga, janela, fuso). Máx. 1/dia.
        // (mesma lógica reaproveitada no heartbeat /api/ping para sessões já ativas)
        ensureDailyLoginAttendance(normalizedEmail, { req, source: 'login' });
        // Sessão única: gera um token novo a cada login. Logins anteriores (em outros
        // dispositivos) deixam de valer porque o token guardado neles passa a divergir.
        // O servidor guarda só o hash do token (utils/authSessions.js).
        // Outro login no meio da prova (P3-S13, D28): a sessão que este login substitui (IP e
        // navegador) vai para o registro da prova e, pela política da aplicação, a tentativa
        // em andamento trava até o professor liberar (utils/examSessionIntegrity.js). Sem
        // sessão de verdade antes (Sair, reinício longo) não há o que registrar.
        const loginIp = normalizeIp(req.ip || req.socket.remoteAddress);
        const loginUserAgent = requestUserAgent(req);
        const replacedSession = studentSessionByEmail(db.memory, normalizedEmail);
        const previousDevice = hasSessionCredential(replacedSession)
            ? { ip: normalizeIp(replacedSession.ip), userAgent: replacedSession.userAgent || '' }
            : null;
        const loginNow = Date.now();
        const sessionToken = createStudentSession(db.memory, normalizedEmail, {
            ip: loginIp,
            now: loginNow,
            userAgent: loginUserAgent,
        });
        recordSessionReplaced(db.memory, {
            email: normalizedEmail,
            previous: previousDevice,
            current: { ip: loginIp, userAgent: loginUserAgent },
            now: loginNow,
        });
        const passwordChange = studentPasswordChangeState(db.memory, student, studentSessionByEmail(db.memory, normalizedEmail));
        // Rota quente no começo da aula (H1-c, DES-01): a conta (hora do login, hash novo,
        // troca obrigatória), o registro do login, a presença automática e a sessão gravada
        // (contrato: rota anotada que cria sessão leva 'authSessions'; a que audita leva
        // 'auditLogs').
        // Com uma prova em andamento, o registro do outro login e a trava da tentativa
        // (proctoringLogs, studentExamState) vão na mesma gravação.
        await db.save({ only: ['students', 'loginLogs', 'attendance', 'authSessions', 'auditLogs', 'proctoringLogs', 'studentExamState'] });

        // Retorna dados do estudante sem expor o campo de senha
        const { password: _, ...safeStudent } = student;
        // A tela segue o que vale para esta sessão (em prova, a troca fica para depois).
        safeStudent.mustChangePassword = passwordChange.required === true;
        if (passwordChange.required) safeStudent.passwordChangeReason = passwordChange.reason;
        else delete safeStudent.passwordChangeReason;
        
        const allClasses = db.memory.classes;
        const allCourses = db.memory.courses;
        const isCourseDeleted = (course) => course && (course.deleted === true || course.status === 'deleted' || course.status === 'inactive' || !!course.deletedAt);
        
        // Normalize classes array to always be objects
        const resolvedClasses = [];
        const studentCourses = [];
        
        const rawClasses = student.classes || (student.studentClass ? [student.studentClass] : []);
        
        rawClasses.forEach(c => {
            let className = '';
            let courseId = null;
            let period = student.period || null;
            
            if (typeof c === 'string') {
                className = c;
                // Lookup in allClasses to find courseId and period
                const cls = allClasses.find(clsObj => clsObj.name === c);
                if (cls) {
                    courseId = cls.courseId;
                    if (cls.period) period = cls.period;
                }
            } else if (c && typeof c === 'object') {
                className = c.name || '';
                courseId = c.courseId || null;
                period = c.period || student.period || null;
            }
            
            const courseObj = courseId ? allCourses.find(co => co.id === courseId) : null;
            if (courseObj && isCourseDeleted(courseObj)) {
                return;
            }

            if (className) {
                resolvedClasses.push({
                    name: className,
                    courseId: courseId,
                    period: period
                });
                
                if (courseId) {
                    if (courseObj && !studentCourses.some(sc => sc.id === courseObj.id)) {
                        studentCourses.push({
                            id: courseObj.id,
                            name: courseObj.name,
                            description: courseObj.description,
                            className: className
                        });
                    }
                }
            }
        });
        
        safeStudent.classes = resolvedClasses;
        safeStudent.courses = studentCourses;
        safeStudent.enrollmentRequests = enrollmentPayload(student).requests;
        
        if (resolvedClasses.length > 0) {
            safeStudent.studentClass = resolvedClasses[0].name;
        } else {
            safeStudent.studentClass = '';
        }

        res.json({
            success: true,
            // Só o que o portal usa (H5b): responsável, telefones e acessibilidade ficam no
            // servidor (utils/studentProfile.js).
            student: studentSessionProfile(safeStudent),
            sessionToken,
            mustChangePassword: passwordChange.required === true,
            ...(passwordChange.required ? { passwordChangeReason: passwordChange.reason } : {}),
        });
    });

    // Solicitação de recuperação de senha pelo aluno
    router.post('/api/student/recover', SESSION_SCHEMAS.recover, (req, res) => {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ error: 'Informe o e-mail ou a matrícula.' });
        }

        // 30 pedidos a cada 10 min por IP (H5b, DES-X2).
        const { rateLimit } = require('../utils/rateLimit.js');
        const _rl = rateLimit(`student-recover:${normalizeIp(req.ip || req.socket.remoteAddress)}`, { max: 30, windowMs: 10 * 60 * 1000 });
        if (!_rl.allowed) {
            return res.status(429).json({ error: 'Muitas solicitações seguidas. Aguarde um instante e tente novamente.' });
        }

        const students = db.memory.students;
        // E-mail ou matrícula, como no login (C1 / P4-S3): matrícula repetida não marca ninguém.
        const normalizedEmail = studentIdentity.resolveStudentLogin(db.memory, String(email)).login.toLowerCase();
        const found = students.find(s => s.email && s.email.toLowerCase() === normalizedEmail);
        // E-mail de um cadastro mesclado em outro (C22): o pedido vai para o cadastro que
        // ficou, o único que entra (o mesclado não tem senha).
        const student = found && isMergedStudent(found) ? mergeTargetOf(students, found) : found;

        // Resposta igual com ou sem cadastro: não revela quais e-mails ou matrículas existem.
        if (student) {
            student.recoveryRequested = true;
            db.memory.students = students;
            db.save();
        }

        res.json({ success: true, message: 'Se houver um cadastro com este e-mail ou matrícula, o instrutor receberá a solicitação.' });
    });


    // Troca de senha pelo próprio aluno (H5a; UXA-13, SEG-10): na tela Minha conta e na
    // troca obrigatória (senha criada ou redefinida pelo professor, ou senha fraca). Antes o
    // aluno não tinha como sair de uma senha que o professor conhecia.
    // - Sempre pede a senha atual (na troca obrigatória, a temporária que o professor
    //   entregou), conferida pelo attemptPasswordLogin, o único caminho que confere senha:
    //   scrypt assíncrono, o teto por IP do login e o erro em loginLogs. Assim quem só tem a
    //   sessão aberta (um aparelho de antes do "Redefinir senha") não escolhe a senha nova.
    // - A senha nova passa pela política (utils/passwordPolicy.js) e não pode ser a atual: a
    //   temporária, que o professor conhece, não vira a senha definitiva.
    // - A sessão atual continua (o aluno tem uma sessão só).
    router.post('/api/student/change-password', validateStudentSession, SESSION_SCHEMAS.changePassword, async (req, res) => {
        const student = req.studentAccount;
        const { currentPassword, newPassword } = req.body;
        if (typeof currentPassword !== 'string' || !currentPassword.trim()) {
            return res.status(400).json({ success: false, error: 'Informe a senha atual.', field: 'currentPassword' });
        }
        if (typeof newPassword !== 'string' || !newPassword.trim()) {
            return res.status(400).json({ success: false, error: 'Informe a nova senha.', field: 'newPassword' });
        }
        const policy = validateNewPassword(newPassword, {
            kind: 'student', email: student.email, name: student.name, nomeSocial: student.nomeSocial, matricula: student.matricula,
        });
        if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'newPassword'));
        if (newPassword.trim() === currentPassword.trim()) {
            return res.status(400).json({ success: false, error: 'A nova senha precisa ser diferente da atual.', passwordPolicy: true, field: 'newPassword' });
        }
        const changedMeanwhile = () => res.status(409).json({ error: 'A senha desta conta acabou de ser alterada. Entre de novo e tente outra vez.' });
        const check = await attemptPasswordLogin({ kind: 'student', email: req.studentEmail, password: currentPassword, req, purpose: 'change_password' });
        if (!check.ok && check.status === 429) return res.status(429).json(check.body);
        if (!check.ok && check.passwordChanged) return changedMeanwhile();
        if (!check.ok) {
            // A tentativa errada fica em loginLogs e conta no atraso da conta (loginGuard),
            // com a gravação agrupada (attemptPasswordLogin).
            return res.status(400).json({ success: false, error: 'Senha atual incorreta.', field: 'currentPassword' });
        }
        if (check.account !== student || student.password !== check.password) return changedMeanwhile();
        const storedBefore = check.password;
        const passwordHash = await db.hashPasswordAsync(newPassword.trim());
        // Outra troca (o professor redefiniu, outra aba) terminou durante a espera: não
        // sobrescreve a senha que ela gravou.
        if (student.password !== storedBefore || !(db.memory.students || []).includes(student)) return changedMeanwhile();
        student.password = passwordHash;
        passwordChanged(student);
        student.recoveryRequested = false;
        student.updatedAt = Date.now();
        await db.save();
        res.json({ success: true, message: 'Senha alterada.' });
    });

    return router;
}

module.exports = { createStudentSessionRouter };
