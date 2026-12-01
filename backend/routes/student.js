const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../database.js');
const {
    DB_STUDENTS_FILE,
    DB_SUBMISSIONS_FILE,
    DB_CLASSES_FILE,
    DB_ADMINS_FILE,
    readJSON,
    writeJSON,
    normalizeIp,
    validateStudentSession,
    validateAnySession,
    sanitizeSubmissionForStudent,
    sanitizeOnlineExamConfigsForStudent,
    studentExamConfigSummary,
    studentExamConfigsSummary,
    studentBelongsToClass,
    sanitizeBroadcastMessageForStudent,
    canStudentViewAnswerKey,
    getStudentReleasedItems,
    getReleasedItemsForClass,
    findClassByNameAndCourse,
    initializeExamState,
    accessibilityExtraMinutes,
    getCourseForClass,
    getCourseItemKeys,
    validateAdmin,
    validateAdminPermission,
    adminCanAccessClass,
    adminCanAccessItem,
    sendInternalError
} = require('../middlewares.js');
const { isFullAdmin, accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { extractStudentFields, validateStudentFields, DEFAULT_STATUS, studentClassEntries, primaryStudentClassName, isMergedStudent, mergeTargetOf } = require('../utils/students.js');
const { recordLoginLog } = require('../utils/security.js');
const legalAcceptance = require('../utils/legalAcceptance.js');
const studentFeeds = require('../utils/studentFeeds.js');
// Provedor do sino "Nota alterada" (gabarito corrigido depois da prova, P3-S6): registra-se
// ao carregar, para o sino abaixo juntar os itens dele.
require('../utils/gradeChangeNotices.js');
const attendanceUtil = require('../utils/attendance.js');
const { assertClassOpen, classOfSubmission, lessonsForDate, isClassClosed, CLASS_CLOSED_ATTEMPT_MESSAGE } = require('../utils/academicCalendar.js');
const examReviewRequests = require('../utils/examReviewRequests.js');
const { studentCalendarEvents, upcomingNonSchoolDayEvents } = require('../utils/calendarFeed.js');
const examSchedule = require('../utils/examSchedule.js');
const settingsUtil = require('../utils/settings.js');
const { CONTENT_DIR } = require('../runtimePaths.js');
const { parseEvaluationMarkdown } = require('../utils/parser.js');
const { logError } = require('../utils/errorLog.js');
const { normalizeExamToken } = require('../utils/examToken.js');
const { effectiveStructure } = require('../utils/classContent.js');
const {
    ACTIVE_APPLICATION_STATUSES,
    applicationFinalidade,
    applicationParticipant,
    effectiveMaxAttempts,
    examStateKey,
    extraAttemptsFor,
    findExamApplication,
    findOpenAttemptState,
    listExamApplications,
    studentStartDeadlinePassed,
} = require('../utils/examApplications.js');
const { notParticipantResponse, startDeadlineResponse, studentStartDeadlineInfo } = require('../utils/examParticipants.js');
const {
    countStudentExamAttempts,
    filterStudentExamAttempts,
    normalizeMaxAttempts,
} = require('../utils/examAttempts.js');
const { consolidateSubmissions, enrichSubmissionsWithAttemptResult, integrityDecision, isAwaitingCorrection, normalizeScore, roundGrade } = require('../utils/submissionAttempts.js');
const { examTitle, recordGradeAudit, scopeSubmissionsToContext, manualAssessmentTitle, manualItemOfClass, structureModuleId } = require('../utils/gradebook.js');
const { buildStudentGradesSummary } = require('../utils/studentReport.js');
const { createStudentSession, hasSessionCredential, revokeStudentSession, pruneExpiredSessions, studentSessionByEmail } = require('../utils/authSessions.js');
const { applicationSessionPolicy, lockedAttemptMessage, noteAttemptIp, noteSessionEnded, recordSessionReplaced, requestUserAgent } = require('../utils/examSessionIntegrity.js');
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
const { isInheritedKey } = require('../utils/ownEntry.js');
const { KEY_PATTERN, body, bool, dict, either, int, list, num, shape, str } = require('../utils/inputSchema.js');
const { annotationsForScreen, applyAnnotationWrite, applyNoteWrite, noteForScreen, studentMap } = require('../utils/studentNotes.js');
const serverLifecycle = require('../utils/serverLifecycle.js');
const {
    createSubmissionFromAttempt,
    questionsForAttempt,
} = require('../utils/examGrading.js');
const {
    AUTO_SUBMIT_EARLY_TOLERANCE_MS,
    NO_DEADLINE_AUTO_SUBMIT_MESSAGE,
    NO_DEADLINE_CODE,
    SERVER_DEADLINE_SOURCE,
    attemptOverdueMs,
    attemptStateForReopen,
    canReplaceServerFinalization,
    computeAttemptDeadline,
    countAnswers,
    extendedByServerOutage,
    finalizeAttemptState,
    lateSubmitDecision,
    markLateSubmission,
    replaceServerFinalization,
} = require('../utils/examDeadline.js');
const { ensureLocalCopyKey, localCopyKeyFor, stateWithoutSecrets } = require('../utils/examLocalCopy.js');
const { POSITION_LABELS, answerIdScope, decodeAttemptAnswers, stateForStudent } = require('../utils/examAnswerIds.js');
const { hasEssayAwaitingTeacher, isAnswered } = require('../utils/examScoring.js');
const { PAGE_RETURN_EVENT, pageExitReturnDecision, pageReturnDetails } = require('../utils/examFocusRules.js');
const { attemptQuestionsAvailable, questionsForStudentAttempt } = require('../utils/attemptQuestions.js');
const { visibleLibraryEntries } = require('../utils/studentLibrary.js');
const { recordAudit } = require('../utils/audit.js');
const { previewToken } = require('../utils/previewAccess.js');
const { keystrokeModeOf } = require('../utils/keystrokePolicy.js');
const { assignmentGradeEntries } = require('../utils/assignments.js');
// Grupos da turma (P5-S5): aviso e evento com destino 'grupo' e a liberação por grupo no
// painel (contrato "classGroups": grupos só por utils/classGroups.js).
const groupRules = require('../utils/classGroups.js');
const {
    attemptContextForStudent,
    collectiveTimeOverForNewAttempt,
    settleStudentAttempt,
} = require('../utils/studentAttemptContext.js');

// Entrada das rotas do aluno e das públicas (fase 2, H9b: ENG-03). O schema confere tipo
// e tamanho (utils/inputSchema.js) e responde 400 { success:false, error, field }; a
// presença de cada campo continua com a rota, com as mensagens de antes. Nas rotas com
// sessão o schema vem depois de validateStudentSession: quem não entrou recebe o 401,
// não um 400. Escrito a partir do que as telas mandam (web/src): identificadores que a
// tela pode mandar vazios ou null (prova sem aplicação, aluno sem curso) aceitam null.
const emailField = (label = 'e-mail') => str({ max: 254, nullable: true, label });
const passwordField = (label = 'senha') => str({ max: 200, trim: false, nullable: true, label });
const courseField = () => str({ max: 100, nullable: true, label: 'curso' });
const classField = () => str({ max: 200, nullable: true, label: 'turma' });
const idField = (label) => str({ max: 100, nullable: true, label });
const unitKeyField = (label = 'unidade') => str({ max: 200, pattern: KEY_PATTERN, nullable: true, label });
// Versão da configuração da prova: a data ISO de cfg.updatedAt (ou um número, em
// registro antigo), sempre comparada como veio.
const examConfigVersionField = () => either([str({ max: 64 }), num()], { nullable: true, label: 'versão da prova' });
// Texto do fórum (dúvida e resposta): de 1 a 5.000 caracteres depois de aparar
// (defaults_without_alan, pergunta 1 do H9). Vazio continua com a mensagem da rota.
const FORUM_TEXT_MAX = 5000;

const STUDENT_SCHEMAS = {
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
    announcementRead: body({ email: emailField(), id: idField('aviso') }),
    startAttempt: body({}),
    reportQuestion: body({
        applicationId: idField('aplicação'),
        attemptId: idField('tentativa'),
        reason: str({ max: 60, nullable: true, label: 'motivo' }),
        text: str({ max: 300, nullable: true, label: 'detalhe' }),
        questionNumber: int({ min: 1, max: 100000, coerce: true, nullable: true, label: 'questão' }),
    }),
    // Pedido de revisão da nota (fase 3, P3-S5 / A19): a questão (ou null, a prova toda) e
    // o texto; o mínimo de letras é conferido na rota, com a mensagem dela.
    reviewRequest: body({
        questionNumber: int({ min: 1, max: 100000, coerce: true, nullable: true, emptyAsNull: true, label: 'questão' }),
        texto: str({ max: 1000, nullable: true, label: 'pedido' }),
    }),
    submit: body({
        email: emailField(),
        studentClass: classField(),
        courseId: courseField(),
        examKey: str({ max: 200, nullable: true, label: 'prova' }),
        applicationId: idField('aplicação'),
        attemptId: idField('tentativa'),
        // Respostas: objeto simples (a decodificação das alternativas já limita o resto).
        answers: shape({}, { nullable: true, label: 'respostas' }),
        examConfigVersion: examConfigVersionField(),
        auto: bool({ nullable: true, label: 'envio automático' }),
        // Corpo de telas antigas: o aluno e a turma dentro de `student`.
        student: shape({
            email: emailField(),
            studentClass: classField(),
            courseId: courseField(),
            currentCourseId: courseField(),
        }, { nullable: true, label: 'aluno' }),
    }),
    mySubmissions: body({ email: emailField(), courseId: courseField(), studentClass: classField() }),
    notificationsSeen: body({
        email: emailField(),
        courseId: courseField(),
        studentClass: classField(),
        ids: list(str({ max: 200, label: 'itens' }), { max: 500, nullable: true, label: 'itens' }),
    }),
    // { [chaveDaUnidade]: true/false } (registros antigos podem ter listas).
    progress: body({
        email: emailField(),
        completedUnits: dict(
            either([bool(), list(either([str({ max: 200, trim: false }), num()]), { max: 2000 })]),
            { maxKeys: 2000, keyMax: 200, nullable: true, label: 'progresso' },
        ),
    }),
    trackAccess: body({
        email: emailField(),
        key: unitKeyField(),
        moduleKey: str({ max: 200, nullable: true, label: 'módulo' }),
        courseId: courseField(),
    }),
    // A nota tem até 50.000 caracteres (utils/studentNotes.js, que deixa a nota antiga
    // maior só diminuir); o corpo inteiro do aluno já para em 512 KB.
    notesSave: body({ email: emailField(), moduleKey: unitKeyField(), note: str({ trim: false, nullable: true, label: 'nota' }) }),
    notesGet: body({ email: emailField(), moduleKey: unitKeyField() }),
    annotation: body({
        email: emailField(),
        key: unitKeyField(),
        paragraphId: str({ max: 40, pattern: /^[A-Za-z0-9_-]{1,40}$/, nullable: true, label: 'parágrafo' }),
        note: str({ trim: false, nullable: true, label: 'anotação' }),
        // Trecho destacado: guardado com até 1.000 caracteres (cortado pela rota).
        highlightedText: str({ trim: false, nullable: true, label: 'trecho destacado' }),
    }),
};

// Fórum: o aluno e o instrutor (painel) usam as mesmas rotas; a sessão de cada um é
// conferida antes (router.use('/api/forum')).
const forumContext = () => ({ courseId: courseField(), studentClass: classField(), email: emailField() });
const forumTextField = () => str({ max: FORUM_TEXT_MAX, nullable: true, label: 'texto' });
const FORUM_SCHEMAS = {
    comment: body({ ...forumContext(), key: unitKeyField('tópico'), text: forumTextField() }),
    reply: body({ ...forumContext(), commentId: idField('dúvida'), text: forumTextField() }),
    commentEdit: body({ ...forumContext(), commentId: idField('dúvida'), text: forumTextField() }),
    commentDelete: body({ ...forumContext(), commentId: idField('dúvida') }),
    replyEdit: body({ ...forumContext(), commentId: idField('dúvida'), replyId: idField('resposta'), text: forumTextField() }),
    replyDelete: body({ ...forumContext(), commentId: idField('dúvida'), replyId: idField('resposta') }),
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

function applicationForClass(cls, examKey, applicationId) {
    const configApplicationId = cls?.onlineExamConfigs?.[examKey]?.applicationId;
    const application = findExamApplication(db.memory.examApplications, applicationId || configApplicationId);
    if (!application) return null;
    if (application.examKey !== examKey) return null;
    if (application.studentClass !== cls.name) return null;
    if (application.courseId && cls.courseId && application.courseId !== cls.courseId) return null;
    return application;
}

// A mesma sessão voltou à página da prova logo depois de recarregar ou sair dela: a
// tentativa travada por essa saída destrava sozinha e o Monitor registra em quanto
// tempo ela voltou (regra única em utils/examFocusRules.js). Devolve se mudou algo.
function applyPageReturn(state, { sessionToken, application, cls, examKey }) {
    if (!state || state.focusLocked !== true || !state.pageExit) return false;
    const now = Date.now();
    const decision = pageExitReturnDecision(state, { sessionToken, now, outages: application?.outages });
    if (decision.expired) {
        // Passou do prazo: vale a regra de saída de sempre (o professor libera).
        delete state.pageExit;
        return true;
    }
    if (!decision.unlock) return false;
    state.focusLocked = false;
    state.focusUnlockedAt = now;
    state.focusUnlockedBy = null;
    delete state.pageExit;
    if (!Array.isArray(db.memory.proctoringLogs)) db.memory.proctoringLogs = [];
    db.memory.proctoringLogs.push({
        id: crypto.randomUUID ? crypto.randomUUID() : `${now}_${Math.random().toString(36).slice(2, 11)}`,
        studentEmail: state.studentEmail,
        studentClass: cls?.name || state.studentClass || '',
        courseId: cls?.courseId || state.courseId || null,
        examKey,
        applicationId: application?.id || null,
        attemptId: state.attemptId || null,
        timestamp: now,
        eventType: PAGE_RETURN_EVENT,
        details: pageReturnDetails(decision.seconds),
    });
    return true;
}

// Resultado de uma tentativa que o navegador conhece (inclusive a guardada antes de
// recarregar a página): diz se ela já virou entrega e de que forma.
function attemptOutcomeFor(application, studentEmail, attemptId) {
    if (!application || !attemptId) return null;
    const submission = (db.memory.submissions || []).find(item => item
        && item.attemptId === attemptId
        && item.applicationId === application.id
        && String(item.student?.email || '').toLowerCase() === studentEmail);
    if (!submission) return null;
    return {
        attemptId,
        submissionId: submission.id,
        source: submission.submissionSource || 'student',
        finalizedByServer: submission.submissionSource === SERVER_DEADLINE_SOURCE,
        submittedAt: submission.timestamp || null,
        answeredCount: Number.isFinite(Number(submission.answeredCount))
            ? Number(submission.answeredCount)
            : (submission.gradedAnswers || []).filter(isAnswered).length,
        lateBySeconds: Number(submission.lateBySeconds || 0),
        // Dissertativa escrita esperando o professor (P-B6): a tela diz que ela será corrigida.
        awaitingCorrection: hasEssayAwaitingTeacher(submission.gradedAnswers),
    };
}

// ----------------------------------------------------
// ROTAS DE REDE E PRESENÇA
// ----------------------------------------------------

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

router.post('/api/student/logout', express.text({ type: 'text/plain' }), parseLeaveBody, validateStudentSession, STUDENT_SCHEMAS.leave, endStudentSession);
router.post('/api/student/leave', express.text({ type: 'text/plain' }), parseLeaveBody, validateStudentSession, STUDENT_SCHEMAS.leave, endStudentSession);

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

// ----------------------------------------------------
// ROTAS DE API DO ALUNO
// ----------------------------------------------------

// Retorna a lista de turmas liberadas para cadastro de aluno
router.get('/api/classes', (req, res) => {
    const classes = readJSON(DB_CLASSES_FILE);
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

    const classes = readJSON(DB_CLASSES_FILE);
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

function studentApplicationLabel(application, cls) {
    const evaluation = db.memory.evaluations?.[application.examKey];
    if (evaluation?.title || evaluation?.name) return evaluation.title || evaluation.name;

    const course = getCourseForClass(cls);
    const structure = effectiveStructure(course?.id, cls?.name)?.structure || course?.structure || db.memory.courseStructure || [];
    for (const module of structure) {
        const unit = (module?.units || []).find(item => item?.avaliacaoKey === application.examKey);
        if (unit?.name || unit?.title) return unit.name || unit.title;
    }
    // Avaliação manual da turma (B6): o título dela, primeiro na turma do aluno.
    const manual = manualAssessmentTitle(cls ? [cls] : [], application.examKey)
        || manualAssessmentTitle(db.memory.classes || [], application.examKey);
    if (manual) return manual;
    return String(application.examKey || 'Prova').replace(/_/g, ' ');
}

// Campos da aplicação que o aluno pode ver. Lista branca: versionSnapshots (com o
// gabarito), versões sorteadas, ajustes e contestações de outros alunos ficam no servidor.
const STUDENT_APPLICATION_FIELDS = [
    'id',
    'examKey',
    'courseId',
    'studentClass',
    'status',
    'timerMode',
    'durationMinutes',
    'timerEnabled',
    'waitingRoomDuration',
    'startsAt',
    'endsAt',
    'maxAttempts',
    'questionCount',
    'tokenEnabled',
    'globalTimeAdjustment',
    'keystrokeMode',
    'createdAt',
    'startedAt',
    'finishedAt',
    'updatedAt',
];

// O aluno tem tentativa (aberta ou entregue) nesta aplicação? Quem tem continua vendo a
// aplicação mesmo fora da lista de participantes (nunca some uma prova que ele fez).
function hasOwnAttemptIn(application, studentEmail, cls) {
    if (findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail })) return true;
    return countStudentExamAttempts(db.memory.submissions, {
        studentEmail,
        examKey: application.examKey,
        courseId: application.courseId || cls?.courseId,
        applicationId: application.id,
    }) > 0;
}

// Aplicação que o aluno pode ver: está na lista dela (applicationParticipant; sem lista,
// a turma inteira) ou já tem tentativa nela (P3-S7, D15).
function applicationVisibleToStudent(application, studentEmail, cls) {
    return applicationParticipant(application, studentEmail) || hasOwnAttemptIn(application, studentEmail, cls);
}

function applicationForStudent(application, cls, studentEmail) {
    const config = studentExamConfigSummary(cls.onlineExamConfigs?.[application.examKey]);
    // O limite dele: o da aplicação mais as tentativas extras que o professor deu (D16).
    const maxAttempts = effectiveMaxAttempts(application, studentEmail, config?.maxAttempts);
    const attemptsUsed = countStudentExamAttempts(db.memory.submissions, {
        studentEmail,
        examKey: application.examKey,
        courseId: application.courseId || cls.courseId,
        applicationId: application.id,
    });
    const openAttempt = findOpenAttemptState(db.memory.studentExamState, {
        applicationId: application.id,
        studentEmail,
    });
    const safeApplication = {};
    STUDENT_APPLICATION_FIELDS.forEach(field => {
        if (application[field] !== undefined) safeApplication[field] = application[field];
    });
    safeApplication.keystrokeMode = keystrokeModeOf(application);
    const course = getCourseForClass(cls);
    return {
        ...safeApplication,
        examTitle: studentApplicationLabel(application, cls),
        courseName: course?.name || course?.title || application.courseId || '',
        config,
        attemptsUsed,
        maxAttempts,
        attemptsExhausted: maxAttempts !== null && attemptsUsed >= maxAttempts && !openAttempt,
        // Para quem (P3-S7): a finalidade e, só do próprio aluno, o prazo para começar.
        finalidade: applicationFinalidade(application),
        ...studentStartDeadlineInfo(application, studentEmail, { openAttemptStarted: !!openAttempt?.state?.startedAt }),
    };
}

router.get('/api/student/exam-applications', validateStudentSession, (req, res) => {
    const requestedClass = String(req.query.studentClass || '').trim();
    const requestedCourseId = String(req.query.courseId || '').trim();
    const classes = db.memory.classes || [];
    const enrolledClasses = classes.filter(cls => studentBelongsToClass(req.studentAccount, cls));
    let scopedClasses = enrolledClasses;

    if (requestedClass) {
        const cls = findClassByNameAndCourse(classes, requestedClass, requestedCourseId);
        if (!cls || !studentBelongsToClass(req.studentAccount, cls)) {
            return res.status(403).json({ error: 'Turma não autorizada para este estudante.' });
        }
        scopedClasses = [cls];
    } else if (requestedCourseId) {
        scopedClasses = enrolledClasses.filter(cls => !cls.courseId || cls.courseId === requestedCourseId);
    }

    const seen = new Set();
    const applications = scopedClasses
        .flatMap(cls => listExamApplications(db.memory.examApplications, {
            studentClass: cls.name,
            courseId: cls.courseId,
            statuses: ['waiting', 'running', 'paused'],
        }).map(application => ({ application, cls })))
        .filter(({ application, cls }) => {
            if (seen.has(application.id)) return false;
            seen.add(application.id);
            // Segunda chamada e lista escolhida: só quem está nela vê a aplicação.
            return applicationVisibleToStudent(application, req.studentEmail, cls);
        })
        .sort((a, b) => String(b.application.createdAt || '').localeCompare(String(a.application.createdAt || '')))
        .map(({ application, cls }) => applicationForStudent(application, cls, req.studentEmail));
    // Provas agendadas (P3-S12, D25): preparadas que abrem sozinhas, numa lista à parte
    // ("Abre em 20/11 às 08:00 e fecha às 09:30"), sem questões, configuração nem token.
    // A tela antiga, que só lê applications, continua sem vê-las.
    const scheduledSeen = new Set();
    const agendadas = scopedClasses
        .flatMap(cls => examSchedule.studentScheduledApplications(db.memory, { cls, email: req.studentEmail }))
        .filter(item => !scheduledSeen.has(item.id) && scheduledSeen.add(item.id))
        .sort((a, b) => a.abreEm - b.abreEm)
        .map(({ criadoEm, ...item }) => item);

    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ success: true, applications, agendadas });
});

// Horário em que a aplicação agendada fecha sozinha, para a prova do aluno (P3-S12):
// { scheduleCloseAt, scheduleCloseLabel } ou nada (sem agenda, "Não encerrar sozinha",
// encerrada).
function scheduleCloseInfo(application, now) {
    if (!application) return {};
    const closeAt = examSchedule.effectiveCloseAt(application, now);
    if (!closeAt) return {};
    return { scheduleCloseAt: closeAt, scheduleCloseLabel: examSchedule.formatWhen(closeAt) };
}

// Sincronização unificada durante a prova: estado, mensagens pop-up, configuração da
// prova e itens liberados em UMA única requisição (reduz a carga de polling na rede
// local quando há muitos alunos simultâneos).
// Gravação parcial nas rotas quentes do aluno (H1-c, DES-01): db.save({ only }) com as
// coleções que a rota muda. Toda lista leva 'authSessions': a validação da sessão
// (validateStudentSession) registra o IP novo do aparelho (celular que troca de Wi-Fi) e
// completa a sessão de formato antigo, e isso vai para a tabela auth_sessions.
// Gravação parcial do sync: o estado da tentativa (sorteio,
// volta à página, chave da cópia local), o log da volta à página e a aplicação (a
// tentativa nova consome o "+N min" guardado para o aluno). A entrega de uma tentativa
// vencida (settleStudentAttempt) continua com a gravação completa.
const SYNC_SAVE_COLLECTIONS = ['studentExamState', 'proctoringLogs', 'examApplications', 'authSessions'];

router.get('/api/student/sync', validateStudentSession, (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    try {
        const email = req.studentEmail;
        const preview = req.preview === true;
        const studentClass = req.query.studentClass;
        const courseId = req.query.courseId;
        const examKey = (req.query.examKey || '').trim();
        const knownAttemptId = String(req.query.attemptId || '').trim();
        if (!email || !studentClass) {
            return res.status(400).json({ error: 'email e studentClass são obrigatórios.' });
        }

        const classes = db.memory.classes || [];
        const cls = findClassByNameAndCourse(classes, studentClass, courseId);
        if (!cls) {
            return res.json({
                success: true,
                onlineExamConfigs: {},
                releasedItems: {},
                state: null,
                messages: [],
                examConfigVersion: null,
                attemptsUsed: 0,
                maxAttempts: null
            });
        }

        // Só aluno com matrícula aprovada na turma sincroniza (e cria tentativa) nela.
        if (!studentBelongsToClass(req.studentAccount, cls)) {
            return res.status(403).json({ error: 'Turma não autorizada para este estudante.' });
        }

        // Só a configuração (metadados) da prova pedida; nada das outras provas da turma.
        const studentConfigs = examKey ? studentExamConfigsSummary(cls.onlineExamConfigs, examKey) : {};
        // Máscara do gabarito da prova aberta para o aluno (G2: gabarito na reaplicação).
        const releasedItems = getStudentReleasedItems(cls, email);

        let state = null;
        let messages = [];
        let examConfigVersion = null;
        let attemptsUsed = 0;
        let maxAttempts = null;
        let application = null;
        let attemptId = null;
        let tokenAccepted = false;
        let questionReports = [];
        let finishOutcome = null;
        let attemptOutcome = null;
        let timeOver = false;
        let startDeadlinePassedAt = null;
        // A tentativa do aluno já começou (e está aberta): o prazo para começar não vale mais.
        let openAttemptStarted = false;
        let localCopyKey = null;
        let questions = null;
        let questionsVersion = null;

        if (examKey) {
            const onlineCfg = cls.onlineExamConfigs && cls.onlineExamConfigs[examKey];
            application = applicationForClass(cls, examKey, req.query.applicationId);
            if (req.query.applicationId && !application) {
                return res.status(404).json({ error: 'Aplicação de prova não encontrada para esta turma.' });
            }
            // Link antigo (aba aberta, link salvo) de uma aplicação já encerrada enquanto outra
            // aplicação da mesma prova está em andamento: a configuração da turma é a da nova.
            // A tela recebe a situação da aplicação que abriu; antes mostrava as instruções da
            // nova com um "Iniciar prova" que só devolvia "já foi encerrada".
            if (application && studentConfigs[examKey] && ['finished', 'cancelled'].includes(application.status)
                && onlineCfg?.applicationId !== application.id) {
                studentConfigs[examKey] = { ...studentConfigs[examKey], applicationId: application.id, status: application.status, onlineActive: false };
            }
            // Outro aparelho no meio da prova (P3-S13): as instruções dizem se a prova trava
            // ou só avisa o professor (aplicação antiga: o padrão).
            if (application && studentConfigs[examKey]) studentConfigs[examKey].sessionPolicy = applicationSessionPolicy(application);
            // Tentativa vencida vira entrega (com as respostas salvas) antes de qualquer
            // outra decisão: assim ela conta como usada e nunca é recriada vazia. Na
            // pré-visualização (req.preview) o sync só lê: nada de entrega, tentativa,
            // sorteio de versão, volta à página nem chave da cópia local.
            if (!preview) settleStudentAttempt(application, email);
            // Aplicação só para alguns alunos (segunda chamada, lista escolhida): quem não
            // está na lista nem tem tentativa nela não sincroniza (nada é criado).
            if (application && !applicationVisibleToStudent(application, email, cls)) {
                return res.status(403).json(notParticipantResponse(application));
            }
            maxAttempts = application
                ? effectiveMaxAttempts(application, email, onlineCfg?.maxAttempts)
                : normalizeMaxAttempts(onlineCfg?.maxAttempts);
            attemptsUsed = countStudentExamAttempts(db.memory.submissions, {
                studentEmail: email,
                examKey,
                courseId: cls.courseId || courseId,
                applicationId: application?.id,
            });
            const attemptsExhausted = maxAttempts !== null && attemptsUsed >= maxAttempts;
            // Cronômetro coletivo esgotado para quem ainda não começou (sem tentativa ou
            // parado nas instruções): não há o que iniciar, e a tela diz isso na hora.
            const openAttempt = application
                ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
                : null;
            timeOver = !!application && !openAttempt?.state?.startedAt && collectiveTimeOverForNewAttempt(application, email, Date.now(), openAttempt?.state || null);
            // Prazo do aluno para começar (exceção por aluno, D16): passou e a tentativa não
            // começou, então não há o que iniciar (a já começada continua).
            openAttemptStarted = !!openAttempt?.state?.startedAt;
            startDeadlinePassedAt = application && !openAttemptStarted
                ? studentStartDeadlinePassed(application, email)
                : null;
            const context = application
                ? attemptContextForStudent({
                    application,
                    studentEmail: email,
                    examKey,
                    studentClass: cls.name,
                    courseId: cls.courseId,
                    create: !preview && !attemptsExhausted && !timeOver && !startDeadlinePassedAt && ['waiting', 'running', 'paused'].includes(application.status),
                })
                : attemptContextForStudent({ studentEmail: email, examKey });
            const stateKey = context.key || examStateKey({ studentEmail: email, examKey });
            const rawState = context.state || {
                studentEmail: email,
                examKey,
                answers: {},
                timerRemaining: null,
                assignedVersion: 'A',
                individualTimeAdjustment: 0
            };
            // Sorteia a versão da prova (uma vez) quando ela está ativa e tem múltiplas versões.
            // Com aplicação, só uma tentativa de verdade é gravada (nunca um estado avulso).
            if (!preview && onlineCfg && !attemptsExhausted && (!application || context.state) && initializeExamState(rawState, onlineCfg)) {
                rawState.studentEmail = email;
                rawState.examKey = examKey;
                rawState.studentClass = cls.name;
                rawState.courseId = cls.courseId || null;
                if (application) rawState.applicationId = application.id;
                db.memory.studentExamState[stateKey] = rawState;
                db.save({ only: SYNC_SAVE_COLLECTIONS });
            }
            if (!preview && application && context.state && applyPageReturn(rawState, { sessionToken: req.studentSessionToken, application, cls, examKey })) db.save({ only: SYNC_SAVE_COLLECTIONS });
            // Troca de IP com a tentativa aberta (P3-S13, D28): registrada no Monitor uma vez
            // por IP novo, sem travar (utils/examSessionIntegrity.js).
            if (!preview && application && context.state && noteAttemptIp(db.memory, {
                state: rawState, application, clientIp: req.clientIp, sessionIpChange: req.sessionIpChange, userAgent: requestUserAgent(req), sessionUserAgent: req.studentSession && req.studentSession.userAgent,
            })) db.save({ only: SYNC_SAVE_COLLECTIONS });
            // Chave da cópia local cifrada (AVA-11): tentativas iniciadas antes desta
            // versão ganham a chave aqui. Ela só sai no campo próprio, para o dono.
            if (!preview && application && context.state && ensureLocalCopyKey(rawState)) db.save({ only: SYNC_SAVE_COLLECTIONS });
            localCopyKey = application && context.state ? localCopyKeyFor(rawState) : null;

            // Não expõe a flag interna de validação de token nem a chave dentro do estado.
            // As respostas vão com os identificadores opacos das alternativas (AVA-05).
            state = stateForStudent(stateWithoutSecrets(rawState), answerIdScope({ application, onlineConfig: onlineCfg, examKey }));
            attemptId = rawState.attemptId || null;
            tokenAccepted = rawState.tokenValidated === true;

            // Questões só da tentativa iniciada (aplicação em andamento, token validado)
            // e só quando o cliente ainda não tem esta versão delas.
            if (attemptQuestionsAvailable({ application, onlineConfig: onlineCfg, state: rawState })) {
                const delivered = questionsForStudentAttempt({
                    application,
                    onlineConfig: onlineCfg,
                    state: rawState,
                    evaluation: db.memory.evaluations?.[examKey],
                });
                questionsVersion = delivered.questionsVersion;
                if (String(req.query.questionsVersion || '') !== questionsVersion) questions = delivered.questions;
            }

            messages = (db.memory.broadcastMessages || []).filter(m =>
                !m.adminDeleted &&
                m.studentClass &&
                m.studentClass.toLowerCase() === String(studentClass).trim().toLowerCase() &&
                (!m.courseId || String(m.courseId) === String(courseId || '')) &&
                (!m.examKey || String(m.examKey) === String(examKey || '')) &&
                (!application || !m.applicationId || m.applicationId === application.id) &&
                (m.targetEmail === null || (m.targetEmail && m.targetEmail.toLowerCase() === email)) &&
                !(m.acknowledgedBy || []).includes(email) &&
                !(m.deletedFor || []).includes(email) &&
                m.status !== 'read'
            ).map(m => sanitizeBroadcastMessageForStudent(m, email));

            const cfg = cls.onlineExamConfigs && cls.onlineExamConfigs[examKey];
            examConfigVersion = cfg ? (cfg.updatedAt || null) : null;
            questionReports = application
                ? (application.questionReports || [])
                    .filter(report => String(report.studentEmail || '').toLowerCase() === email)
                    .map(report => ({
                        id: report.id,
                        questionNumber: report.questionNumber,
                        reason: report.reason,
                        status: report.status,
                        createdAt: report.createdAt,
                        resolvedAt: report.resolvedAt || null,
                    }))
                : [];
            attemptOutcome = attemptOutcomeFor(application, email, knownAttemptId);
            if (application?.status === 'finished') {
                const ownDeliveries = (db.memory.submissions || [])
                    .filter(submission => submission?.applicationId === application.id
                        && String(submission.student?.email || '').toLowerCase() === email
                        && submission.resultStatus !== 'invalidated')
                    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
                const savedByInstructor = ownDeliveries.some(submission => submission.submissionSource === 'instructor_finish');
                // A decisão do encerramento e as de sobras resolvidas depois (histórico):
                // quem teve a tentativa desconsiderada continua vendo o aviso.
                const discardResolutions = [application.finishResolution, ...(Array.isArray(application.previousFinishResolutions) ? application.previousFinishResolutions : [])]
                    .filter(resolution => resolution && resolution.policy === 'discard');
                const policyDiscard = discardResolutions.length > 0;
                // Encerramentos gravados a partir desta versão listam as tentativas em andamento
                // que foram desconsideradas; os antigos não, e aí só vale a tentativa que este
                // navegador conhecia e que não virou entrega.
                const discardedList = discardResolutions.every(resolution => Array.isArray(resolution.discardedAttempts))
                    ? discardResolutions.flatMap(resolution => resolution.discardedAttempts)
                    : null;
                const knownAttemptDiscarded = policyDiscard && !!knownAttemptId && !attemptOutcome
                    && (!discardedList || discardedList.some(item => item?.attemptId === knownAttemptId));
                const studentDiscarded = discardedList
                    ? policyDiscard && discardedList.some(item => String(item?.studentEmail || '').toLowerCase() === email)
                    : knownAttemptDiscarded;
                if (savedByInstructor) {
                    finishOutcome = 'submitted';
                } else if (ownDeliveries.length && !knownAttemptDiscarded) {
                    // O aluno tem entrega que conta (enviou, ou foi entregue no fim do tempo),
                    // mesmo que o professor tenha desconsiderado quem ainda estava fazendo.
                    finishOutcome = 'delivered';
                    if (!attemptOutcome) attemptOutcome = attemptOutcomeFor(application, email, ownDeliveries[0].attemptId);
                } else {
                    // Quem nunca abriu a prova (ou só leu as instruções) não teve nada
                    // desconsiderado: vê apenas que a aplicação foi encerrada.
                    finishOutcome = studentDiscarded ? 'discarded' : null;
                }
            }
        }

        res.json({
            success: true,
            onlineExamConfigs: studentConfigs,
            releasedItems,
            state,
            questions,
            questionsVersion,
            messages,
            examConfigVersion,
            attemptsUsed,
            maxAttempts,
            applicationId: application?.id || null,
            attemptId,
            tokenAccepted,
            questionReports,
            finishOutcome,
            // Encerrada pela agenda no horário marcado (P3-S12): a tela final não diz que
            // foi o professor.
            ...(finishOutcome && application?.finishResolution?.reason === 'agendamento' ? { finishedBySchedule: true } : {}),
            attemptOutcome,
            timeOver,
            // Fechamento automático da aplicação agendada (P3-S12): o cronômetro do aluno
            // conta a duração dele, mas a prova é recolhida neste horário, então a tela
            // mostra "Fecha às 09:30" (com o "+N min" e as pausas já contados).
            ...scheduleCloseInfo(application, Date.now()),
            // Prazo do aluno para começar já passou (exceção por aluno): a tela mostra o aviso.
            startDeadlinePassed: !!startDeadlinePassedAt,
            startDeadlineMessage: startDeadlinePassedAt ? startDeadlineResponse(startDeadlinePassedAt).error : null,
            // Prazo do aluno para começar (exceção com prazo), para as instruções da prova.
            // Com a tentativa já começada, nulo: ele continua a prova depois do prazo.
            ...(application ? studentStartDeadlineInfo(application, email, { openAttemptStarted }) : { startDeadlineAt: null, startDeadlineLabel: null }),
            localCopyKey,
            // Prazo de guarda do monitoramento da prova (settings.retention, H8b), para as
            // instruções: 0 = sem prazo automático (até a escola apagar).
            proctoringRetentionDays: examKey ? settingsUtil.retentionSettings().proctoringDays : 0,
            examTitle: examKey ? studentApplicationLabel({ examKey }, cls) : null,
            accessibilityExtraMinutes: examKey && cls.onlineExamConfigs?.[examKey]?.timerEnabled !== false
                ? accessibilityExtraMinutes(email, cls.onlineExamConfigs?.[examKey]?.durationMinutes)
                : 0
        });
    } catch (err) {
        return sendInternalError(err, req, res);
    }
});

// Cadastro de Aluno
router.post('/api/student/register', STUDENT_SCHEMAS.register, async (req, res) => {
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

    const classes = readJSON(DB_CLASSES_FILE);
    const matchedClass = classes.find(c => c.name === studentClass && c.courseId === courseId && c.registrationEnabled && !isClassClosed(c));
    if (!matchedClass) {
        return res.status(400).json({ success: false, error: 'A turma selecionada não existe ou não está liberada para cadastro.', field: 'studentClass' });
    }

    const period = matchedClass.period || 'Tarde';
    const students = readJSON(DB_STUDENTS_FILE);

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
    const currentStudents = readJSON(DB_STUDENTS_FILE);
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
    writeJSON(DB_STUDENTS_FILE, currentStudents);

    res.json({ success: true, enrollmentRequest });
});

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

router.post('/api/student/enrollments/request', validateStudentSession, STUDENT_SCHEMAS.enrollmentRequest, async (req, res) => {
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

router.post('/api/student/enrollments/cancel', validateStudentSession, STUDENT_SCHEMAS.enrollmentCancel, async (req, res) => {
    const request = (req.studentAccount.enrollmentRequests || []).find(item => item.id === req.body.id);
    if (!request) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'Somente solicitações pendentes podem ser canceladas.' });
    request.status = 'cancelled';
    request.updatedAt = Date.now();
    req.studentAccount.updatedAt = Date.now();
    await db.save();
    res.json({ success: true });
});

// ===================== BIBLIOTECA DO ALUNO =====================
// O aluno é o da sessão (req.studentAccount): na pré-visualização, o aluno virtual da turma
// (contrato C4 do P5), que não está em db.memory.students.
router.get('/api/student/library', validateStudentSession, (req, res) => {
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    if (!student) return res.json([]);
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    // resolve nomes de módulo (matéria) por curso para agrupar
    const moduleName = {};
    (effectiveStructure(courseId, studentClass)?.structure || []).forEach(m => { moduleName[courseId + '::' + m.id] = m.name || m.id; });
    // Mesma regra do download do arquivo (sendControlledFile em server.js).
    const list = visibleLibraryEntries(db.memory.library, courseId, studentClass);
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    // O link do arquivo leva a sessão do pedido (a da prévia, na pré-visualização): o
    // download (server.js sendControlledFile) confere a mesma regra da lista.
    const access = encodeURIComponent(String((req.preview ? previewToken(req) : req.get('x-session-token')) || ''));
    res.json(list.map(e => ({
        id: e.id, name: e.name, url: e.kind === 'link' ? e.url : `${e.url}${e.url.includes('?') ? '&' : '?'}access=${access}`, type: e.type, kind: e.kind,
        description: e.description, tags: e.tags || [],
        courseId: e.courseId,
        moduleId: e.moduleId || '',
        materia: e.moduleId ? (moduleName[e.courseId + '::' + e.moduleId] || e.moduleId) : 'Geral',
    })));
});


// ===================== AVISOS DO ALUNO =====================
// Aviso (não evento de calendário) dirigido ao aluno no contexto curso + turma. Mesma
// regra da lista de avisos, do sino e da marcação de leitura.
function announcementVisibleInContext(a, email, courseId, studentClass) {
    if (!a || a.kind === 'calendar') return false;
    if (a.target === 'todos') return true;
    // Aviso para um grupo (P5-S5): só os membros atuais de um grupo ativo da turma.
    if (a.target === 'grupo') return groupRules.groupTargetReaches(db.memory, a, { courseId, studentClass, email });
    if (a.target === 'turma') return String(a.targetValue || '') === studentClass && (!a.courseId || String(a.courseId) === courseId);
    if (a.target === 'curso') return String(a.targetValue || '') === courseId;
    if (a.target === 'aluno') return String(a.targetValue || '').toLowerCase() === email
        && (!a.courseId || String(a.courseId) === courseId)
        && (!a.studentClass || String(a.studentClass) === studentClass);
    return false;
}

// O aviso chega ao aluno por alguma turma em que ele tem matrícula aprovada? Sem isso,
// qualquer conta (inclusive autocadastro pendente) marcava como lido aviso de outra turma.
function studentCanSeeAnnouncement(student, email, a) {
    return (db.memory.classes || []).some(cls => cls && studentBelongsToClass(student, cls)
        && announcementVisibleInContext(a, email, String(cls.courseId || ''), String(cls.name || '')));
}

function markAnnouncementRead(a, email) {
    if (!Array.isArray(a.readBy)) a.readBy = [];
    if (a.readBy.includes(email)) return false;
    a.readBy.push(email);
    return true;
}

router.get('/api/student/announcements', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    if (!student) return res.json([]);
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    const today = settingsUtil.today(); // fuso configurado, como no restante do sistema
    let list = (db.memory.announcements || []).filter(a => {
        if (a.expiresAt && a.expiresAt < today) return false;
        return announcementVisibleInContext(a, email, courseId, studentClass);
    });
    list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
    res.json(list.map(a => {
        // Aviso de um grupo (P5-S5): o nome do grupo vai junto, para o selo em Avisos.
        const grupo = a.target === 'grupo' ? groupRules.groupLabel(db.memory, a.targetValue) : null;
        return { id: a.id, title: a.title, message: a.message, priority: a.priority, pinned: a.pinned, createdAt: a.createdAt, authorName: a.authorName, read: (a.readBy || []).includes(email), ...(grupo ? { grupo: grupo.nome } : {}) };
    }));
});

router.post('/api/student/announcements/read', validateStudentSession, STUDENT_SCHEMAS.announcementRead, (req, res) => {
    const email = req.studentEmail;
    const id = String(req.body.id || '');
    const ann = (db.memory.announcements || []).find(a => a.id === id);
    if (!ann || !studentCanSeeAnnouncement(req.studentAccount, email, ann)) return res.status(404).json({ error: 'Aviso não encontrado.' });
    if (markAnnouncementRead(ann, email)) db.save({ only: ['announcements', 'authSessions'] });
    res.json({ success: true });
});

router.get('/api/student/calendar-events', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const requestedCourse = String(req.query.courseId || '').trim();
    const requestedClass = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    if (!student) return res.json([]);
    const cls = findClassByNameAndCourse(db.memory.classes || [], requestedClass, requestedCourse);
    if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    // Eventos do curso e da turma e, depois, os dos provedores da fase 3 (tarefas, dias
    // não letivos, provas agendadas), na mesma ordem (utils/calendarFeed.js).
    res.json(studentCalendarEvents(db.memory, {
        student, email, cls, courseId: requestedCourse, studentClass: requestedClass,
    }));
});


// Login do aluno
router.post('/api/student/login', STUDENT_SCHEMAS.login, async (req, res) => {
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
router.post('/api/student/recover', STUDENT_SCHEMAS.recover, (req, res) => {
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

    const students = readJSON(DB_STUDENTS_FILE);
    // E-mail ou matrícula, como no login (C1 / P4-S3): matrícula repetida não marca ninguém.
    const normalizedEmail = studentIdentity.resolveStudentLogin(db.memory, String(email)).login.toLowerCase();
    const found = students.find(s => s.email && s.email.toLowerCase() === normalizedEmail);
    // E-mail de um cadastro mesclado em outro (C22): o pedido vai para o cadastro que
    // ficou, o único que entra (o mesclado não tem senha).
    const student = found && isMergedStudent(found) ? mergeTargetOf(students, found) : found;

    // Resposta igual com ou sem cadastro: não revela quais e-mails ou matrículas existem.
    if (student) {
        student.recoveryRequested = true;
        writeJSON(DB_STUDENTS_FILE, students);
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
router.post('/api/student/change-password', validateStudentSession, STUDENT_SCHEMAS.changePassword, async (req, res) => {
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


router.post('/api/student/exam-applications/:applicationId/start-attempt', validateStudentSession, STUDENT_SCHEMAS.startAttempt, async (req, res) => {
    const application = findExamApplication(db.memory.examApplications, req.params.applicationId);
    if (!application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
    const cls = findClassByNameAndCourse(db.memory.classes || [], application.studentClass, application.courseId);
    if (!cls || !studentBelongsToClass(req.studentAccount, cls)) {
        return res.status(403).json({ error: 'Aplicação não autorizada para este estudante.' });
    }
    // Turma encerrada (B10): a prova não aceita tentativa (o encerramento recusa turma com
    // prova aberta; isto cobre a aba antiga e o banco que chegou assim).
    if (!assertClassOpen(cls, { res, message: CLASS_CLOSED_ATTEMPT_MESSAGE })) return;
    const config = cls.onlineExamConfigs?.[application.examKey];
    const now = Date.now();
    // Uma tentativa vencida nunca ganha prazo novo: vira entrega com as respostas salvas.
    const finalizedNow = settleStudentAttempt(application, req.studentEmail, 0);
    if (finalizedNow.length) {
        await db.save();
        return res.status(409).json({
            error: 'O tempo da sua tentativa terminou. Ela foi entregue automaticamente com as respostas salvas.',
            attemptFinalized: true,
            attemptOutcome: attemptOutcomeFor(application, req.studentEmail, finalizedNow[0].attemptId),
        });
    }
    const mayStart = application.status === 'running'
        || (application.status === 'waiting' && Number(application.startsAt || 0) <= now);
    // Pausada: a prova já começou, só está parada (a tela do aluno mostra a pausa).
    if (application.status === 'paused') {
        return res.status(409).json({ error: 'A prova está pausada pelo professor.', paused: true });
    }
    // Encerrada ou cancelada: a prova já foi aplicada (link salvo, aba antiga). Antes a
    // mensagem dizia que ela "ainda não foi iniciada"; a encerrada pela agenda fala do
    // horário marcado, e não do professor (A18).
    if (['finished', 'cancelled'].includes(application.status)) {
        return res.status(409).json(examSchedule.closedResponse(application, { now }));
    }
    if (!mayStart || !config?.onlineActive) {
        // Agendada (P3-S12) ou na sala de espera: a mensagem fala do horário marcado, e não
        // do professor (que não precisa iniciar); a agenda perdida pede o professor (A18).
        return res.status(409).json(examSchedule.notStartedResponse(application, { now }));
    }

    const previousAttempts = filterStudentExamAttempts(db.memory.submissions, {
        studentEmail: req.studentEmail,
        examKey: application.examKey,
        courseId: application.courseId,
        applicationId: application.id,
    });
    const openBefore = findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: req.studentEmail });
    // Segunda chamada e lista escolhida (P3-S7): só quem está na lista começa. A tentativa
    // já aberta continua sempre.
    if (!openBefore && !applicationParticipant(application, req.studentEmail)) {
        return res.status(403).json(notParticipantResponse(application));
    }
    // Prazo do aluno para começar (exceção por aluno, D16): vale para a tentativa que
    // ainda não começou.
    const startDeadlinePassedAt = openBefore?.state?.startedAt ? null : studentStartDeadlinePassed(application, req.studentEmail, now);
    if (startDeadlinePassedAt) return res.status(409).json(startDeadlineResponse(startDeadlinePassedAt));
    // O limite dele: o da aplicação mais as tentativas extras (D16).
    const maxAttempts = effectiveMaxAttempts(application, req.studentEmail);
    if (maxAttempts !== null && previousAttempts.length >= maxAttempts) {
        return res.status(403).json({
            error: 'Limite de tentativas atingido.',
            attemptsExhausted: true,
            attemptsUsed: previousAttempts.length,
            maxAttempts,
        });
    }

    const attemptScope = {
        application,
        studentEmail: req.studentEmail,
        examKey: application.examKey,
        studentClass: cls.name,
        courseId: cls.courseId,
    };
    let context = attemptContextForStudent(attemptScope);
    if (!context.state) {
        // Sem tentativa aberta, a nova só é criada quando pode começar de fato: antes
        // ela era gravada e só depois vinham as recusas (token, tempo coletivo acabado),
        // e o estado parado nas instruções contava em "Ainda não iniciaram".
        if (application.tokenEnabled === true) {
            return res.status(403).json({ error: 'Valide o token antes de iniciar a tentativa.', tokenRequired: true });
        }
        if (collectiveTimeOverForNewAttempt(application, req.studentEmail, now)) {
            return res.status(409).json({ error: 'O tempo desta aplicação já terminou.', timeOver: true });
        }
        context = attemptContextForStudent({ ...attemptScope, create: true });
    }
    const state = context.state;
    if (application.tokenEnabled === true && state.tokenValidated !== true) {
        return res.status(403).json({ error: 'Valide o token antes de iniciar a tentativa.', tokenRequired: true });
    }
    if (!state.startedAt) {
        const startedAt = application.timerMode === 'per_attempt'
            ? now
            : Math.min(now, Number(application.startsAt || now));
        const extraMinutes = accessibilityExtraMinutes(req.studentEmail, application.durationMinutes);
        const deadlineAt = computeAttemptDeadline({
            application,
            state: { ...state, startedAt, accessibilityExtraMinutes: extraMinutes },
            now,
        });
        // Cronômetro coletivo já esgotado: a tentativa nasceria vencida (e vazia).
        if (deadlineAt !== null && deadlineAt <= now) {
            return res.status(409).json({ error: 'O tempo desta aplicação já terminou.', timeOver: true });
        }
        state.startedAt = startedAt;
        state.status = 'active';
        state.accessibilityExtraMinutes = extraMinutes;
        state.deadlineAt = deadlineAt;
        // A tentativa começa nesta versão: o aluno vê a letra da posição (AVA-05). Vale
        // também para o estado criado antes da atualização (instruções abertas ou
        // tentativa antiga vinculada), que ainda não tinha a marca.
        state.alternativeLabels = POSITION_LABELS;
    }
    initializeExamState(state, config);
    ensureLocalCopyKey(state);
    db.memory.studentExamState[context.key] = state;
    // Rota quente (H1-c, DES-01): a tentativa e a aplicação (o "+N min" guardado para o
    // aluno passa para a tentativa nova).
    await db.save({ only: ['studentExamState', 'examApplications', 'authSessions'] });
    // A tentativa acabou de começar: as questões da versão do aluno já vão na resposta,
    // com os identificadores opacos das alternativas (AVA-05).
    const delivered = attemptQuestionsAvailable({ application, onlineConfig: config, state })
        ? questionsForStudentAttempt({ application, onlineConfig: config, state, evaluation: db.memory.evaluations?.[application.examKey] })
        : null;
    res.json({
        success: true,
        applicationId: application.id,
        attemptId: state.attemptId,
        attemptNumber: state.attemptNumber,
        // Respostas com os identificadores opacos das alternativas (AVA-05).
        state: stateForStudent(stateWithoutSecrets(state), answerIdScope({ application })),
        localCopyKey: localCopyKeyFor(state),
        examConfigVersion: state.examConfigVersion,
        questions: delivered ? delivered.questions : null,
        questionsVersion: delivered ? delivered.questionsVersion : null,
    });
});

// Envio de prova pelo aluno (com correção blindada no servidor)
const QUESTION_REPORT_REASONS = new Set([
    'sem_resposta_correta',
    'duas_corretas',
    'enunciado_confuso',
    'erro_digitacao',
    'outro',
]);

router.post('/api/student/report-question', validateStudentSession, STUDENT_SCHEMAS.reportQuestion, async (req, res) => {
    const applicationId = String(req.body?.applicationId || '').trim();
    const attemptId = String(req.body?.attemptId || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const text = String(req.body?.text || '').trim();
    const number = Number(req.body?.questionNumber);
    if (!applicationId || !attemptId || !Number.isFinite(number) || !QUESTION_REPORT_REASONS.has(reason)) {
        return res.status(400).json({ error: 'Dados da contestação inválidos.' });
    }
    if (text.length > 300) return res.status(400).json({ error: 'O detalhe deve ter no máximo 300 caracteres.' });

    const application = findExamApplication(db.memory.examApplications, applicationId);
    if (!application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
    if (!['waiting', 'running', 'paused'].includes(application.status)) {
        return res.status(409).json({ error: 'Esta aplicação já foi encerrada.' });
    }
    const cls = findClassByNameAndCourse(db.memory.classes || [], application.studentClass, application.courseId);
    if (!cls || !studentBelongsToClass(req.studentAccount, cls)) {
        return res.status(403).json({ error: 'Aplicação não autorizada para este estudante.' });
    }
    const context = attemptContextForStudent({ application, studentEmail: req.studentEmail, examKey: application.examKey });
    const state = context.state;
    if (!state?.startedAt || state.attemptId !== attemptId) {
        return res.status(409).json({ error: 'A contestação não corresponde à tentativa ativa.' });
    }
    const resolved = questionsForAttempt({
        application,
        onlineConfig: cls.onlineExamConfigs?.[application.examKey],
        state,
        evaluation: db.memory.evaluations?.[application.examKey],
    });
    if (!resolved.assignedNumbers.includes(number)) {
        return res.status(400).json({ error: 'Esta questão não pertence à tentativa do aluno.' });
    }

    if (!Array.isArray(application.questionReports)) application.questionReports = [];
    const duplicate = application.questionReports.find(report =>
        String(report.studentEmail || '').toLowerCase() === req.studentEmail
        && Number(report.questionNumber) === number);
    if (duplicate) {
        return res.status(409).json({ error: 'Você já reportou esta questão.', alreadyReported: true, report: duplicate });
    }
    const oneMinuteAgo = Date.now() - 60000;
    const recentCount = application.questionReports.filter(report =>
        String(report.studentEmail || '').toLowerCase() === req.studentEmail
        && new Date(report.createdAt || 0).getTime() >= oneMinuteAgo).length;
    if (recentCount >= 5) return res.status(429).json({ error: 'Aguarde um minuto antes de enviar novas contestações.' });

    const now = new Date().toISOString();
    const report = {
        id: `qreport_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        applicationId: application.id,
        attemptId: state.attemptId,
        examKey: application.examKey,
        studentClass: application.studentClass,
        courseId: application.courseId || null,
        questionNumber: number,
        questionPosition: resolved.assignedNumbers.indexOf(number) + 1,
        assignedVersion: resolved.assignedVersion,
        studentEmail: req.studentEmail,
        studentName: req.studentAccount?.name || req.studentEmail,
        reason,
        text,
        status: 'open',
        createdAt: now,
        resolvedBy: null,
        resolvedAt: null,
        resolutionAction: null,
    };
    application.questionReports.push(report);
    application.updatedAt = now;
    if (!Array.isArray(db.memory.auditLogs)) db.memory.auditLogs = [];
    db.memory.auditLogs.push({
        id: `audit_exam_report_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        type: 'exam_question_reported',
        actor: req.studentEmail,
        applicationId: application.id,
        examKey: application.examKey,
        studentClass: application.studentClass,
        courseId: application.courseId || null,
        details: { reportId: report.id, questionNumber: number, reason },
        timestamp: now,
    });
    await db.save({ only: ['examApplications', 'auditLogs', 'authSessions'] });
    res.status(201).json({ success: true, report });
});

// Pedido de revisão da nota (fase 3, P3-S5 / A19: AVA-07; D13 do desenho do P3): depois
// de a nota ser publicada, até 7 dias, um pedido aberto por vez em cada entrega, ligado
// ou não a uma questão. Só o dono da entrega pede (403 para a entrega de outro aluno);
// 409 com a nota não publicada, fora do prazo ou com um pedido aberto. O professor responde
// na tela Corrigir (adminCorrections.js). A auditoria guarda a questão, não o texto.
router.post('/api/student/submissions/:id/review-request', validateStudentSession, STUDENT_SCHEMAS.reviewRequest, async (req, res) => {
    const submissions = db.memory.submissions || [];
    const submission = submissions.find(item => item && String(item.id) === String(req.params.id));
    if (!submission) return res.status(404).json({ success: false, error: 'Entrega não encontrada.' });
    const owner = String(submission.student?.email || '').trim().toLowerCase();
    if (!owner || owner !== req.studentEmail) {
        return res.status(403).json({ success: false, error: 'Esta entrega não é sua.' });
    }
    // Turma encerrada não recebe pedido de revisão (B10; contrato C5), com o texto para o
    // aluno (o padrão do assertClassOpen manda reabrir a turma, coisa do professor).
    if (!assertClassOpen(classOfSubmission(db.memory, submission), { res, message: examReviewRequests.REFUSALS.class_closed })) return;
    // Um aberto por prova (P-B2) e só a tentativa que conta: as outras tentativas do aluno
    // na mesma prova e a conta das tentativas (examReviewRequests.reviewContext).
    const context = examReviewRequests.reviewContext(submissions, submission);
    const added = examReviewRequests.addReviewRequest(submission, {
        questionNumber: req.body.questionNumber,
        texto: req.body.texto,
        now: Date.now(),
        ...context,
    });
    if (!added.ok) return res.status(added.status).json(added.body);
    const title = examTitle(submission.examKey, { evaluations: db.memory.evaluations || {}, classes: db.memory.classes || [] });
    recordGradeAudit(db.memory, {
        req,
        actor: req.studentEmail,
        submission,
        action: 'grade_review_requested',
        field: added.request.questionNumber ? `Questão ${added.request.questionNumber}` : 'Prova toda',
        oldValue: title,
        newValue: 'pedido de revisão aberto',
        details: { requestId: added.request.id, questionNumber: added.request.questionNumber },
    });
    // submissions só cresce (append): a entrega antiga mudada vai pela gravação completa.
    await db.save();
    res.status(201).json({
        success: true,
        pedido: examReviewRequests.reviewRequestsForStudent({ pedidosRevisao: [added.request] })[0],
        revisao: examReviewRequests.reviewEligibility(submission, { ...examReviewRequests.reviewContext(submissions, submission), classClosed: isClassClosed(classOfSubmission(db.memory, submission)) }),
    });
});

router.post('/api/student/submit', validateStudentSession, STUDENT_SCHEMAS.submit, async (req, res) => {
    const { student = {}, studentClass: bodyStudentClass, courseId: bodyCourseId, examKey, applicationId, attemptId, answers: rawAnswers, questionNumbers, examConfigVersion, auto } = req.body;
    if (!examKey || !rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
        return res.status(400).json({ error: 'Dados inválidos ou incompletos.' });
    }
    const studentEmail = req.studentEmail;
    const registeredStudent = req.studentAccount;

    // Verifica se a prova enviada está de fato liberada para a turma do estudante
    const studentClass = bodyStudentClass || student.studentClass;
    const studentCourseId = bodyCourseId || student.courseId || student.currentCourseId || null;
    if (!studentClass) {
        return res.status(400).json({ error: 'Turma do estudante não informada.' });
    }

    const classes = readJSON(DB_CLASSES_FILE);
    const cls = findClassByNameAndCourse(classes, studentClass, studentCourseId);
    if (!cls) {
        return res.status(403).json({ error: 'Turma do estudante não encontrada.' });
    }
    if (!studentBelongsToClass(registeredStudent, cls)) {
        return res.status(403).json({ error: 'Estudante não pertence à turma informada.' });
    }
    
    const application = applicationForClass(cls, examKey, applicationId);
    if (applicationId && !application) {
        return res.status(404).json({ error: 'Aplicação de prova não encontrada para esta turma.' });
    }
    const onlineConfig = (cls.onlineExamConfigs && cls.onlineExamConfigs[examKey]) || {};
    const nowTs = Date.now();

    // Envio idempotente: a mesma tentativa nunca gera duas entregas. Vem antes das
    // checagens de aplicação ativa para que o reenvio automático (rede instável)
    // receba a confirmação mesmo depois que o professor encerrou a aplicação.
    const previousAttempts = filterStudentExamAttempts(db.memory.submissions, {
        studentEmail,
        examKey,
        courseId: cls.courseId || studentCourseId,
        applicationId: application?.id,
    });
    const previousSameAttempt = attemptId
        ? previousAttempts.find(item => item.attemptId === attemptId)
        : null;
    if (previousSameAttempt) {
        // Respostas do navegador (identificadores opacos) com a letra original (AVA-05).
        const answers = decodeAttemptAnswers(rawAnswers, {
            application,
            onlineConfig,
            examKey,
            evaluation: db.memory.evaluations?.[examKey],
            state: {
                assignedVersion: previousSameAttempt.assignedVersion || 'A',
                assignedQuestionNumbers: (previousSameAttempt.gradedAnswers || []).map(item => Number(item?.questionNumber)).filter(Number.isFinite),
                alternativeLabels: previousSameAttempt.alternativeLabels,
            },
        });
        // O servidor já tinha entregue no fim do tempo com as respostas salvas; o envio
        // automático do navegador (respostas congeladas no zero) ainda vale dentro da
        // janela de tolerância e fica marcado com o atraso.
        // Turma encerrada (B10): a entrega do servidor fica como está (o envio atrasado não
        // troca nota numa turma encerrada) e o aluno recebe a confirmação de sempre.
        if (application && !isClassClosed(cls) && canReplaceServerFinalization(previousSameAttempt, { auto: auto === true, answers, now: nowTs })) {
            replaceServerFinalization(previousSameAttempt, {
                application,
                onlineConfig,
                evaluation: db.memory.evaluations?.[examKey],
                answers,
                now: nowTs,
            });
            await db.save();
            return res.json({
                success: true,
                replacedServerFinalization: true,
                submissionId: previousSameAttempt.id,
                applicationId: application.id,
                attemptId: previousSameAttempt.attemptId,
                gradePublished: false,
                answeredCount: previousSameAttempt.answeredCount,
                lateBySeconds: Number(previousSameAttempt.lateBySeconds || 0),
                awaitingCorrection: hasEssayAwaitingTeacher(previousSameAttempt.gradedAnswers),
                message: 'Prova enviada após o fim do tempo. O atraso fica registrado para o professor.',
                examConfigVersion: previousSameAttempt.examConfigVersion || null,
            });
        }
        return res.json({
            success: true,
            duplicate: true,
            submissionId: previousSameAttempt.id,
            gradePublished: previousSameAttempt.gradePublished === true,
            finalizedByServer: previousSameAttempt.submissionSource === SERVER_DEADLINE_SOURCE,
            answeredCount: Number.isFinite(Number(previousSameAttempt.answeredCount))
                ? Number(previousSameAttempt.answeredCount)
                : (previousSameAttempt.gradedAnswers || []).filter(isAnswered).length,
            awaitingCorrection: hasEssayAwaitingTeacher(previousSameAttempt.gradedAnswers),
            message: 'Esta tentativa já havia sido enviada.',
            examConfigVersion: previousSameAttempt.examConfigVersion || null,
        });
    }

    if (application && onlineConfig.applicationId !== application.id) {
        return res.status(409).json({ error: 'Esta aplicação não é mais a aplicação ativa da prova.' });
    }
    // A prova aceita envio quando está liberada e em andamento: status 'running', ou
    // 'waiting' cuja sala de espera já terminou (o horário de início já passou). Com a
    // aplicação pausada só passa o envio de quem já estava sem tempo antes da pausa.
    const examStatus = onlineConfig.status || 'not_applied';
    const emAndamento = examStatus === 'running'
        || (examStatus === 'waiting' && onlineConfig.startTime && nowTs >= onlineConfig.startTime);
    const applicationPaused = examStatus === 'paused';
    if (onlineConfig.onlineActive !== true || (!emAndamento && !applicationPaused)) {
        return res.status(403).json({ error: 'Esta prova online ainda não está em andamento para a sua turma.' });
    }
    // Com as tentativas extras do aluno nesta aplicação (exceção por aluno, D16).
    const baseMaxAttempts = normalizeMaxAttempts(onlineConfig.maxAttempts);
    const maxAttempts = baseMaxAttempts === null ? null : baseMaxAttempts + (application ? extraAttemptsFor(application, studentEmail) : 0);
    if (maxAttempts !== null && previousAttempts.length >= maxAttempts) {
        return res.status(403).json({
            error: 'Limite de tentativas atingido.',
            attemptsExhausted: true,
            attemptsUsed: previousAttempts.length,
            maxAttempts,
        });
    }

    // Trava real do token de acesso: se a prova exige token, só aceita o envio caso
    // o aluno tenha validado o token no servidor (impossível burlar pelo navegador).
    const attemptContext = application
        ? attemptContextForStudent({ application, studentEmail, examKey, studentClass: cls.name, courseId: cls.courseId })
        : attemptContextForStudent({ studentEmail, examKey });
    const stateKey = attemptContext.key;
    const lockedState = attemptContext.state;
    if (!lockedState || !lockedState.startedAt) {
        return res.status(409).json({ error: 'A prova ainda não foi iniciada no servidor.' });
    }
    if (attemptId && lockedState.attemptId && lockedState.attemptId !== attemptId) {
        return res.status(409).json({ error: 'A tentativa enviada não corresponde à tentativa ativa.' });
    }
    const timing = application
        ? attemptOverdueMs(lockedState, application, nowTs)
        : {
            deadlineAt: Number(lockedState.deadlineAt) || null,
            overdueMs: lockedState.deadlineAt ? nowTs - Number(lockedState.deadlineAt) : null,
        };
    // Prova sem prazo ("Cronômetro ativo" desligado, sem duração ou sem início): não
    // existe fim do tempo, então não existe envio automático por tempo. As telas até a
    // 1615783 liam o tempo restante null como zero e mandavam auto: true assim que o
    // aluno abria a prova (ou clicava em Iniciar, ou era liberado do foco), e a tentativa
    // era fechada como "enviada no fim do tempo". Aqui a tentativa e as respostas ficam
    // como estão (nada é gravado) e a tela volta para as questões. O envio do aluno
    // (auto ausente ou false) segue normal.
    const withoutDeadline = timing.deadlineAt == null || (!application && onlineConfig.timerEnabled === false);
    if (auto === true && withoutDeadline) {
        return res.status(409).json({
            error: NO_DEADLINE_AUTO_SUBMIT_MESSAGE,
            code: NO_DEADLINE_CODE,
            noDeadline: true,
        });
    }
    const pastDeadline = timing.overdueMs !== null && timing.overdueMs >= 0;
    if (applicationPaused && !pastDeadline) {
        return res.status(403).json({ error: 'A aplicação está pausada pelo professor. Aguarde a retomada para enviar.', applicationPaused: true });
    }
    // Fim do tempo com a prova bloqueada por perda de foco: vale o que estava salvo
    // antes do bloqueio (as questões ficaram ocultas), nunca as respostas deste envio.
    if (lockedState.focusLocked === true && pastDeadline) {
        const finalized = application
            ? finalizeAttemptState(db.memory, { key: stateKey, state: lockedState, application, now: nowTs, deadlineAt: timing.deadlineAt })
            : null;
        if (finalized) await db.save();
        return res.status(408).json({
            error: finalized
                ? lockedAttemptMessage(lockedState, 'deadline')
                : 'O prazo da prova terminou.',
            deadlineExceeded: true,
            focusLocked: true,
            finalizedByServer: !!finalized,
            submissionId: finalized?.id || null,
            answeredCount: finalized ? finalized.answeredCount : null,
            awaitingCorrection: finalized ? hasEssayAwaitingTeacher(finalized.gradedAnswers) : false,
        });
    }
    const lateDecision = lateSubmitDecision({ overdueMs: timing.overdueMs, auto: auto === true });
    if (!lateDecision.accept) {
        // Fora da tolerância vale a finalização do servidor com as últimas respostas salvas.
        const finalized = application
            ? finalizeAttemptState(db.memory, { key: stateKey, state: lockedState, application, now: nowTs, deadlineAt: timing.deadlineAt })
            : null;
        if (finalized && auto !== true) finalized.lateManualSubmitRefused = true;
        if (finalized) await db.save();
        return res.status(408).json({
            error: finalized
                ? 'O prazo da prova terminou. As respostas salvas no servidor foram entregues automaticamente.'
                : 'O prazo da prova terminou.',
            deadlineExceeded: true,
            finalizedByServer: !!finalized,
            submissionId: finalized?.id || null,
            answeredCount: finalized ? finalized.answeredCount : null,
            awaitingCorrection: finalized ? hasEssayAwaitingTeacher(finalized.gradedAnswers) : false,
        });
    }

    const requiredExamToken = normalizeExamToken(onlineConfig.accessToken);
    if (onlineConfig.accessToken && !requiredExamToken) {
        return res.status(409).json({ error: 'O token configurado para esta prova é inválido. Solicite ao professor que prepare a aplicação novamente.' });
    }
    if (requiredExamToken && lockedState.tokenValidated !== true) {
        return res.status(403).json({
            error: 'Token de acesso não validado. Solicite o token ao professor e valide-o antes de enviar a prova.',
            tokenRequired: true
        });
    }

    if (lockedState.focusLocked === true) {
        return res.status(423).json({
            error: lockedAttemptMessage(lockedState, 'submit'),
            focusLocked: true,
            focusLockReason: lockedState.focusLockReason || '',
        });
    }

    // Envio automático com o prazo ainda bem à frente: a tela não viu o tempo extra
    // (o professor deu mais tempo ou reabriu a tentativa no "+N min" da turma, ou o
    // servidor devolveu o tempo em que ficou fora do ar). A prova continua; o navegador
    // volta para as questões com o tempo novo. reason 'server_outage': o prazo só está
    // à frente pelo tempo devolvido da queda (H3b), e a tela diz isso ao aluno.
    if (auto === true && timing.overdueMs !== null && timing.overdueMs < -AUTO_SUBMIT_EARLY_TOLERANCE_MS) {
        const serverOutage = !!application && extendedByServerOutage(lockedState, application, nowTs);
        return res.status(409).json({
            error: serverOutage
                ? 'O servidor ficou fora do ar e o tempo foi devolvido. A prova continua.'
                : 'O professor deu mais tempo. A prova continua.',
            deadlineExtended: true,
            timerRemaining: Math.max(0, Math.ceil(-timing.overdueMs / 1000)),
            ...(serverOutage ? { reason: 'server_outage' } : {}),
        });
    }

    // Tenta obter questoes estruturadas do banco de dados primeiro
    let questions;
    let evaluation = db.memory.evaluations[examKey];
    if (evaluation) {
        questions = evaluation.questions;
    } else {
        // Fallback: a prova antiga só em .md (content/<prova>.md), sem entrada em
        // evaluations. Antes o leitor do .md não estava importado aqui: o caminho sempre
        // dava ReferenceError, engolido pelo catch, e o aluno recebia 500 "Falha ao
        // processar avaliação no servidor.". A avaliação lida do .md também vale para a
        // correção (gabarito das questões que a versão aplicada não trouxer).
        const filePath = path.join(CONTENT_DIR, `${examKey}.md`);
        try {
            const mdContent = await fs.promises.readFile(filePath, 'utf8');
            const parsedObj = parseEvaluationMarkdown(mdContent, examKey);
            questions = parsedObj ? parsedObj.questions : [];
            if (parsedObj && Array.isArray(parsedObj.questions) && parsedObj.questions.length) evaluation = parsedObj;
        } catch (err) {
            // Sem o arquivo: segue para o erro de prova sem questões, abaixo. Outra falha
            // (arquivo ilegível) fica no crash.log.
            if (!err || err.code !== 'ENOENT') logError('[PROVA] Não foi possível ler a prova em .md', err, { req, details: { examKey } });
        }
    }
    
    if (!questions || questions.length === 0) {
        // Prova sem questões no banco nem no .md: o código do erro leva o professor ao
        // registro no crash.log (qual prova faltou).
        return sendInternalError(new Error(`Avaliação sem questões no servidor: ${examKey}`), req, res, 'Falha ao processar avaliação no servidor.');
    }

    questions = questions.map((question, index) => ({
        ...question,
        originalNumber: Number(question.originalNumber || question.number || index + 1)
    }));

    const currentExamConfigVersion = application?.contentVersion || onlineConfig.updatedAt || null;
    if (currentExamConfigVersion && examConfigVersion !== currentExamConfigVersion) {
        return res.status(409).json({
            error: 'O professor atualizou esta prova. A versão anterior deixa de valer; carregue a prova novamente para responder a versão nova.',
            examUpdated: true,
            currentExamConfigVersion
        });
    }

    const resolvedQuestions = questionsForAttempt({ application, onlineConfig, state: lockedState, evaluation });
    const serverQuestionNumbers = resolvedQuestions.assignedNumbers;

    if (serverQuestionNumbers.length === 0) {
        return res.status(400).json({ error: 'Esta prova não possui questões disponíveis para correção.' });
    }

    if (Array.isArray(questionNumbers)) {
        const clientQuestionNumbers = [...new Set(questionNumbers.map(Number).filter(Number.isFinite))];
        const sameSet = clientQuestionNumbers.length === serverQuestionNumbers.length
            && clientQuestionNumbers.every(qn => serverQuestionNumbers.includes(qn));
        if (!sameSet) {
            return res.status(409).json({ error: 'O conjunto de questões enviado diverge da prova atribuída pelo servidor.' });
        }
    }

    // Correção das respostas no servidor respeitando a configuração aplicada. O navegador
    // manda o identificador opaco de cada alternativa; aqui ele vira a letra original.
    const answers = decodeAttemptAnswers(rawAnswers, { application, onlineConfig, state: lockedState, evaluation, examKey });
    const submissionObj = createSubmissionFromAttempt({
        application,
        onlineConfig,
        state: lockedState,
        evaluation,
        student: registeredStudent,
        answers,
        previousAttempts,
        source: auto === true ? 'timer_auto_submit' : 'student',
    });
    submissionObj.answeredCount = countAnswers(answers);
    markLateSubmission(submissionObj, { deadlineAt: timing.deadlineAt, lateMs: lateDecision.lateMs });
    // Guarda a tentativa na entrega para ela poder voltar à prova: a do fim do tempo pelo
    // "+N min" da turma, e qualquer uma pelo "Reabrir" do professor no Monitor (P3-S8,
    // AVA-14: enviada por engano). Nunca vai para o aluno.
    if (application && ACTIVE_APPLICATION_STATUSES.has(application.status)) {
        const reopenable = attemptStateForReopen(lockedState);
        if (reopenable) submissionObj.reopenableState = reopenable;
    }
    
    // A entrega nova entra na lista (submissions é só acréscimo) e a tentativa sai dos
    // estados. Rota quente (H1-c, DES-01): uma gravação parcial só, em vez do writeJSON
    // (gravação completa) seguido de outra; os caminhos raros acima (entrega pelo
    // servidor fora do prazo, troca da entrega automática) continuam completos.
    db.memory.submissions.push(submissionObj);

    lockedState.status = 'submitted';
    lockedState.submittedAt = submissionObj.timestamp;
    if (stateKey && db.memory.studentExamState[stateKey]) {
        delete db.memory.studentExamState[stateKey];
    }
    await db.save({ only: ['submissions', 'studentExamState', 'auditLogs', 'examApplications', 'authSessions'] });

    res.json({
        success: true,
        gradePublished: false,
        submissionId: submissionObj.id,
        applicationId: application?.id || null,
        attemptId: submissionObj.attemptId,
        answeredCount: submissionObj.answeredCount,
        lateBySeconds: Number(submissionObj.lateBySeconds || 0),
        // Prova com dissertativa escrita (P3-S2, P-B6): "Sua prova foi entregue. As
        // dissertativas serão corrigidas." A nota só sai depois da correção e da publicação.
        awaitingCorrection: hasEssayAwaitingTeacher(submissionObj.gradedAnswers),
        message: hasEssayAwaitingTeacher(submissionObj.gradedAnswers)
            ? 'Sua prova foi entregue. As dissertativas serão corrigidas.'
            : 'Prova enviada. A nota será exibida após a publicação do professor.',
        examConfigVersion: currentExamConfigVersion
    });
});

// Obter histórico de submissões de um aluno
router.post('/api/student/my-submissions', validateStudentSession, STUDENT_SCHEMAS.mySubmissions, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.body.courseId || '').trim();
    const studentClass = String(req.body.studentClass || '').trim();
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });

    const submissions = readJSON(DB_SUBMISSIONS_FILE);
    const normalizedEmail = email.trim().toLowerCase();
    
    // Todas as entregas do aluno, fora do recorte da turma: o pedido de revisão é um aberto
    // por prova (reviewContext procura as outras tentativas da mesma prova).
    const allOwnSubmissions = submissions.filter(s => s.student && s.student.email && s.student.email.toLowerCase() === normalizedEmail);
    // Mesmo recorte do painel do aluno e do boletim: registro antigo sem curso entra
    // no curso da matrícula do aluno naquela turma (antes ficava fora desta lista e a
    // "Média das consideradas" divergia da média do painel).
    const ownSubmissions = scopeSubmissionsToContext(
        allOwnSubmissions,
        { courseId, studentClass, students: db.memory.students || [], classes: db.memory.classes || [] },
    );
    const publishedResultById = new Map(
        enrichSubmissionsWithAttemptResult(ownSubmissions.filter(item => item.gradePublished === true))
            .map(item => [String(item.id), item])
    );
    // Nota de avaliação manual arquivada (classes[].avaliacao.manuais com arquivadoEm, B6 /
    // P2-S3) fica guardada e aparece na lista, mas sai da média, como no Início, no boletim
    // e no resumo de notas (conta única do gradebook.js): sem nota consolidada e fora do
    // resultado, com assessmentArchived para a tela dizer "Fora da média".
    const isArchivedManual = examKey => !!(manualItemOfClass(cls, examKey) || {}).arquivadoEm;
    const mySubmissions = ownSubmissions
        .map(s => {
            const archivedAssessment = isArchivedManual(s.examKey);
            const published = publishedResultById.get(String(s.id));
            return {
                ...s,
                resultStatus: s.resultStatus === 'archived' ? 'archived' : 'considered',
                aggregationPolicy: published?.aggregationPolicy || s.aggregationPolicy || 'highest',
                consolidatedScore: archivedAssessment ? null : (published?.consolidatedScore ?? null),
                countsTowardResult: !archivedAssessment && published?.countsTowardResult === true,
                ...(archivedAssessment ? { assessmentArchived: true } : {}),
            };
        })
        .map(s => {
            const canViewAnswerKey = canStudentViewAnswerKey(s, normalizedEmail);
            const sanitized = {
                ...sanitizeSubmissionForStudent(s, canViewAnswerKey),
                answerKeyReleased: canViewAnswerKey,
                // Pedido de revisão (P3-S5 / A19): se o aluno pode pedir agora, até quando e,
                // quando não pode, o motivo (a tela mostra o botão ou o aviso).
                revisao: examReviewRequests.reviewEligibility(s, { ...examReviewRequests.reviewContext(allOwnSubmissions, s), classClosed: isClassClosed(classOfSubmission(db.memory, s)) }),
                // Nome legível da prova (o aluno via a chave técnica "Avaliacao_FUTEC_1").
                examTitle: studentApplicationLabel({ examKey: s.examKey }, cls)
            };
            // Fallback para a visualizacao completa da prova: quando o gabarito esta
            // liberado mas a submissao nao guardou o examSnapshot (submissoes antigas),
            // reconstroi examQuestions a partir da avaliacao de origem, limitando as
            // questoes que o aluno efetivamente respondeu (gradedAnswers).
            if (canViewAnswerKey && (!Array.isArray(sanitized.examQuestions) || sanitized.examQuestions.length === 0)) {
                const evaluation = db.memory.evaluations?.[s.examKey];
                const evalQuestions = Array.isArray(evaluation?.questions) ? evaluation.questions : [];
                if (evalQuestions.length && Array.isArray(s.gradedAnswers)) {
                    const byNumber = new Map(evalQuestions.map(q => [Number(q.originalNumber ?? q.number), q]));
                    const rebuilt = s.gradedAnswers
                        .map(a => {
                            const q = byNumber.get(Number(a.questionNumber));
                            if (!q) return null;
                            return {
                                number: Number(a.questionNumber),
                                text: typeof q.text === 'string' ? q.text : '',
                                alternatives: Array.isArray(q.alternatives)
                                    ? q.alternatives.map(alt => ({
                                        letter: String(alt?.letter || '').toUpperCase(),
                                        text: typeof alt?.text === 'string' ? alt.text : ''
                                    }))
                                    : []
                            };
                        })
                        .filter(Boolean);
                    if (rebuilt.length) sanitized.examQuestions = rebuilt;
                }
            }
            return sanitized;
        });

    res.json({ success: true, submissions: mySubmissions });
});

// Obter progresso do aluno (GET)
router.get('/api/student/progress', validateStudentSession, (req, res) => {
    const email = req.query.email;
    if (!email) return res.status(400).json({ error: 'Email não informado.' });
    
    const completedUnits = db.memory.progress[email.toLowerCase()] || {};
    res.json({ success: true, completedUnits });
});

// Sino do aluno: avisos não lidos, dúvidas respondidas, notas publicadas e prova
// liberada na turma ativa. "Visto" é um carimbo de tempo gravado no cadastro.
// Último "Marcar como lidas" do aluno no sino desta turma/curso. Contas gravadas antes
// desta versão só têm o carimbo único (notificationsSeenAt), que continua valendo.
function notificationContextKey(cls) {
    return `${String(cls?.courseId || '')}::${String(cls?.name || '')}`;
}

function notificationsSeenAtFor(student, cls) {
    const byContext = student?.notificationsSeenAtByContext;
    const contextual = byContext && typeof byContext === 'object' ? Number(byContext[notificationContextKey(cls)] || 0) : 0;
    return Math.max(contextual, Number(student?.notificationsSeenAt || 0));
}

router.get('/api/student/notifications', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || '').trim();
    const className = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    const cls = findClassByNameAndCourse(db.memory.classes || [], className, courseId);
    if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    const seenAt = notificationsSeenAtFor(student, cls);
    const today = settingsUtil.today();
    const items = [];

    (db.memory.announcements || [])
        .filter(item => announcementVisibleInContext(item, email, courseId, className) && (!item.expiresAt || item.expiresAt >= today))
        .forEach(item => items.push({
            id: `aviso:${item.id}`, type: 'aviso', title: item.title || 'Aviso', text: String(item.message || '').slice(0, 140),
            at: Number(item.createdAt || 0), href: '/aluno/avisos', unread: !(item.readBy || []).includes(email),
        }));

    (db.memory.forum || [])
        .filter(c => c && !c.deleted && String(c.studentEmail || '').toLowerCase() === email)
        .forEach(c => {
            const context = inferLegacyForumContext(c);
            if (!context || context.courseId !== courseId || context.studentClass !== className) return;
            (c.replies || []).filter(r => !r.deleted && r.authorRole === 'Instrutor').forEach(r => {
                const at = Date.parse(r.timestamp) || 0;
                items.push({ id: `duvida:${r.id || at}`, type: 'duvida', title: 'Sua dúvida foi respondida', text: String(c.text || '').slice(0, 140), at, href: '/aluno/duvidas', unread: at > seenAt });
            });
        });

    // Só nota que o aluno de fato vê (Notas e boletim descartam nota vazia ou fora de 0 a 10),
    // com o mesmo recorte de contexto da tela Notas (my-submissions): registro antigo sem
    // curso ou turma entra só no contexto da matrícula do aluno. Antes ele aparecia no sino
    // de todas as turmas do aluno, e o clique levava a uma tela Notas sem aquela nota.
    // Fase 3 (P3-S4a): a nota que o aluno não vê também não avisa: a anulada com
    // 'desconsiderar' (não tem nota) e a que voltou a aguardar a correção do professor
    // (sanitizeSubmissionForStudent mostra as duas sem nota).
    scopeSubmissionsToContext(
        (db.memory.submissions || []).filter(s => s && s.gradePublished === true && normalizeScore(s.score) !== null
            && integrityDecision(s) !== 'desconsiderar' && (integrityDecision(s) === 'zero' || !isAwaitingCorrection(s))
            && String(s.student?.email || '').toLowerCase() === email),
        { courseId, studentClass: className, students: db.memory.students || [], classes: db.memory.classes || [] },
    )
        .forEach(s => {
            const at = Number(s.gradePublishedAt || Date.parse(s.timestamp) || 0);
            items.push({ id: `nota:${s.id}`, type: 'nota', title: 'Nota publicada', text: studentApplicationLabel({ examKey: s.examKey }, cls), at, href: '/aluno/provas', unread: at > seenAt });
        });

    listExamApplications(db.memory.examApplications, { studentClass: cls.name, courseId: cls.courseId, statuses: ['waiting', 'running', 'paused'] })
        // Segunda chamada e lista escolhida: o sino só toca para quem está na lista.
        .filter(application => applicationVisibleToStudent(application, email, cls))
        .forEach(application => {
            const at = Date.parse(application.startedAt || application.updatedAt || application.createdAt) || 0;
            items.push({
                id: `prova:${application.id}`, type: 'prova', title: application.status === 'waiting' ? 'Sala de espera aberta' : 'Prova disponível',
                text: studentApplicationLabel(application, cls), at, unread: at > seenAt,
                href: `/aluno/prova/${encodeURIComponent(application.examKey)}?applicationId=${encodeURIComponent(application.id)}`,
            });
        });

    // Itens dos provedores da fase 3 (tarefas, mensagens, revisão de nota...), depois
    // dos de hoje; a ordem e o limite de 30 valem para todos (utils/studentFeeds.js).
    studentFeeds.collectStudentNotifications({
        memory: db.memory, student, email, cls, courseId, studentClass: className, seenAt, today, now: Date.now(),
    }).forEach(item => items.push(item));

    items.sort((a, b) => b.at - a.at);
    const limited = items.slice(0, 30);
    res.set('Cache-Control', 'no-store');
    // legalVersion: os documentos publicados agora ("<termos>|<política>"); o portão de
    // primeiro acesso do portal compara com o que guardou (decisões §12, sobra do H8a-2).
    // mensagensNovas: conversas com mensagem nova do professor, contadas ANTES do corte de
    // 30 itens (o número do menu Mensagens não pode baixar porque avisos e notas mais novos
    // empurraram a conversa antiga para fora da lista do sino; revisão do C14).
    res.json({
        success: true, items: limited, unread: limited.filter(item => item.unread).length,
        mensagensNovas: items.filter(item => item && item.type === 'mensagem').length,
        legalVersion: legalAcceptance.publishedLegalVersion(db.memory),
    });
});

// "Marcar como lidas" (UXA-X3): carimbo para dúvidas, notas e provas e leitura dos
// avisos listados no sino (readBy), senão o próximo polling trazia o contador de volta.
// O carimbo é da turma/curso do sino (aluno em duas turmas não perde os itens novos da
// outra); sem turma informada (navegador antigo), vale para todas, como antes.
router.post('/api/student/notifications/seen', validateStudentSession, STUDENT_SCHEMAS.notificationsSeen, async (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || req.body?.courseId || '').trim();
    const className = String(req.query.studentClass || req.body?.studentClass || '').trim();
    const cls = className ? findClassByNameAndCourse(db.memory.classes || [], className, courseId) : null;
    if (className && (!cls || !studentBelongsToClass(req.studentAccount, cls))) {
        return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    }
    if (cls) {
        const byContext = req.studentAccount.notificationsSeenAtByContext && typeof req.studentAccount.notificationsSeenAtByContext === 'object'
            ? req.studentAccount.notificationsSeenAtByContext
            : {};
        byContext[notificationContextKey(cls)] = Date.now();
        req.studentAccount.notificationsSeenAtByContext = byContext;
    } else {
        req.studentAccount.notificationsSeenAt = Date.now();
    }
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.slice(0, 100).map(String) : [];
    const announcementIds = new Set(ids.filter(id => id.startsWith('aviso:')).map(id => id.slice('aviso:'.length)));
    let marked = 0;
    (db.memory.announcements || []).forEach(a => {
        if (!a || !announcementIds.has(String(a.id))) return;
        if (!studentCanSeeAnnouncement(req.studentAccount, email, a)) return;
        if (markAnnouncementRead(a, email)) marked++;
    });
    await db.save();
    res.json({ success: true, announcementsMarked: marked });
});

router.get('/api/student/dashboard', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || '').trim();
    const className = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });

    const classes = readJSON(DB_CLASSES_FILE);
    const cls = findClassByNameAndCourse(classes, className, courseId);
    if (!cls || !studentBelongsToClass(student, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    const course = (db.memory.courses || []).find(item => item.id === courseId) || null;
    const structure = effectiveStructure(courseId, className)?.structure || [];
    const completed = db.memory.progress[email] || {};
    const released = cls ? getStudentReleasedItems(cls, email) : {};
    // Mesmo recorte curso/turma do boletim e de Resultados: registro antigo sem curso
    // conta só no curso da matrícula do aluno naquela turma.
    const submissions = scopeSubmissionsToContext(
        readJSON(DB_SUBMISSIONS_FILE).filter(item => item.student?.email && item.student.email.toLowerCase() === email),
        { courseId, studentClass: className, students: db.memory.students || [], classes: db.memory.classes || [] },
    );

    // Notas pela conta única do boletim (contrato C1 do P2; B6): a média geral, a média de
    // cada módulo (com a avaliação manual ligada ao módulo) e a situação saem do resumo de
    // notas do aluno (só o publicado), o mesmo de GET /api/student/grades-summary. Nota de
    // avaliação manual arquivada fica guardada e sai da média, como no boletim.
    const gradesCls = (db.memory.classes || []).find(item => item.name === cls.name && String(item.courseId || '') === String(cls.courseId || '')) || cls;
    const gradesSummary = buildStudentGradesSummary(db.memory, { email, course, cls: gradesCls, hoje: settingsUtil.today() });
    // Critérios ligados pela mesma conta do resumo (turma encerrada: os copiados no
    // encerramento, B10), não pelo curso de agora.
    const withCriteria = !!course && gradesSummary.regraAntiga === false;
    const isArchivedManual = examKey => !!(manualItemOfClass(gradesCls, examKey) || {}).arquivadoEm;

    const modules = structure.map((module, moduleIndex) => {
        const units = module.units || module.items || [];
        const unitKeys = units.map(unit => unit.apostilaKey || unit.key).filter(Boolean);
        const moduleId = structureModuleId(module, moduleIndex);
        const examKeys = new Set([
            ...units.map(unit => unit.avaliacaoKey).filter(Boolean),
            ...gradesSummary.itens.filter(item => item.origem !== 'prova' && item.moduloId === moduleId).map(item => item.id),
        ]);
        const moduleSubmissions = submissions.filter(item => examKeys.has(item.examKey));
        // As médias do resumo seguem a ordem da estrutura (o módulo "Outras avaliações" vem
        // depois dos da estrutura).
        const summaryModule = gradesSummary.modulos[moduleIndex];
        const note = summaryModule && summaryModule.id === moduleId ? summaryModule.media : null;
        const done = unitKeys.filter(key => completed[key]).length;
        return {
            id: module.id || module.key || `module_${moduleIndex}`,
            name: module.name || module.title || `Módulo ${moduleIndex + 1}`,
            done,
            total: unitKeys.length,
            progress: unitKeys.length ? Math.round((done / unitKeys.length) * 100) : 0,
            note,
            noteStatus: note != null ? 'published' : moduleSubmissions.length ? 'review' : 'none',
        };
    });

    const publishedSubmissions = consolidateSubmissions(submissions.filter(item => item.gradePublished === true && Number.isFinite(Number(item.score)) && !isArchivedManual(item.examKey)))
        .filter(item => item.score != null);
    const totalUnits = structure.flatMap(module => module.units || module.items || []).map(unit => unit.apostilaKey || unit.key).filter(Boolean);
    const completedCount = totalUnits.filter(key => completed[key]).length;
    const availableUnits = totalUnits.filter(key => released[key] === true);
    const pendingCount = availableUnits.filter(key => !completed[key]).length;
    // Frequência geral pela mesma conta do boletim e da página Frequência (B18 / P4-S13): as
    // presenças da turma do curso (classAttendanceByEmail: registro de outro curso não
    // entra), dedup por data (chamada > manual > login) e frequência por aula. null quando
    // não há aulas lançadas. O cartão do Início mostra o mesmo número da página.
    const frequency = gradesSummary.frequencia;

    const unitInfo = new Map();
    structure.forEach(module => (module.units || module.items || []).forEach(unit => {
        const key = unit.apostilaKey || unit.key;
        if (key) unitInfo.set(key, { key, title: unit.name || unit.title || key, moduleName: module.name || module.title || module.id || '' });
    }));
    const lastAccess = (db.memory.moduleAccess || [])
        .filter(item => item.studentEmail === email && (!courseId || !item.courseId || item.courseId === courseId))
        .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))[0];
    const continueItem = lastAccess && unitInfo.get(lastAccess.key) ? unitInfo.get(lastAccess.key) : (availableUnits.map(key => unitInfo.get(key)).find(Boolean) || null);

    const classNames = new Set([className].filter(Boolean));
    const courseIds = new Set([courseId].filter(Boolean));
    const visibleTarget = item => item.target === 'todos'
        || (item.target === 'curso' && courseIds.has(item.targetValue))
        || (item.target === 'turma' && classNames.has(item.targetValue) && (!item.courseId || courseIds.has(item.courseId)))
        || (item.target === 'aluno' && String(item.targetValue || '').toLowerCase() === email
            && (!item.courseId || String(item.courseId) === courseId)
            && (!item.studentClass || String(item.studentClass) === className))
        // Aviso ou evento para um grupo (P5-S5): só os membros atuais.
        || (item.target === 'grupo' && groupRules.groupTargetReaches(db.memory, item, { courseId, studentClass: className, email }));
    const today = settingsUtil.today();
    const announcements = (db.memory.announcements || [])
        .filter(item => item.kind !== 'calendar' && visibleTarget(item) && (!item.expiresAt || item.expiresAt >= today))
        .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
        .slice(0, 3)
        .map(item => ({ id: item.id, title: item.title, message: item.message, createdAt: item.createdAt, priority: item.priority }));
    // Próximos compromissos: os eventos do calendário e, desde o B7 (P2-S6, FUN-15), os dias
    // não letivos da turma que ainda não acabaram (o recesso em andamento também), como
    // "Sem aula", com o mesmo id do calendário do aluno (nao-letivo:<id>).
    const calendar = (db.memory.announcements || [])
        .filter(item => item.kind === 'calendar' && visibleTarget(item) && item.eventDate >= today)
        .map(item => ({ id: item.id, title: item.title, eventDate: item.eventDate, startTime: item.startTime || '', eventType: item.eventType || 'outro' }))
        .concat(upcomingNonSchoolDayEvents(db.memory, gradesCls, today))
        .sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
        .slice(0, 4);

    res.json({
        courseName: course?.name || courseId,
        modules,
        progress: totalUnits.length ? Math.round((completedCount / totalUnits.length) * 100) : 0,
        completedCount,
        totalUnits: totalUnits.length,
        // Mesmo arredondamento do boletim, do quadro e das planilhas (roundGrade).
        // Com critérios, a média final; sem eles, a média de sempre (a do boletim).
        overallNote: gradesSummary.mediaFinal,
        ...(withCriteria ? { situacao: gradesSummary.situacao, situacaoRotulo: gradesSummary.situacaoRotulo, mencao: gradesSummary.mencao } : {}),
        frequency,
        pendingCount,
        continueItem,
        announcements,
        calendar,
        // Cada item é um grupo consolidado (prova/aplicação): id, prova e data vêm da tentativa mais recente.
        performance: publishedSubmissions
            .map(group => {
                const latest = [...group.attempts].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0] || {};
                // Avaliação manual (B6): leva o título, para o gráfico não mostrar o id.
                const manualTitle = manualAssessmentTitle([gradesCls], latest.examKey);
                return { id: latest.id, examKey: latest.examKey, ...(manualTitle ? { title: manualTitle } : {}), timestamp: latest.timestamp, note: roundGrade(group.score) };
            })
            // A nota devolvida das tarefas (C18 / P1-j), na hora da devolução: a mesma de
            // assignmentGradeEntries (só a devolvida, já com o desconto de atraso). A tarefa com
            // "Conta na média" desmarcado vai marcada (foraDaMedia), como em Minhas notas.
            .concat(assignmentGradeEntries(db.memory, { courseId: String(gradesCls.courseId || courseId || ''), studentClass: gradesCls.name, students: [email], published: true })
                .map(entry => ({ id: entry.columnId, examKey: entry.assignmentId, title: `Tarefa: ${entry.title}`, timestamp: entry.returnedAt, note: roundGrade(entry.score), ...(entry.countsInAverage === false ? { foraDaMedia: true } : {}) })))
            .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0))
            .slice(-5)
            .map(({ timestamp, ...item }) => item),
    });
});

// Atualizar progresso do aluno (POST)
// completedUnits: { [chaveDaUnidade]: true/false } (registros antigos podem ter listas).
router.post('/api/student/progress', validateStudentSession, STUDENT_SCHEMAS.progress, (req, res) => {
    const { completedUnits } = req.body || {};
    const email = req.studentEmail;
    if (!email || !completedUnits) return res.status(400).json({ error: 'Dados incompletos.' });
    const entries = typeof completedUnits === 'object' && !Array.isArray(completedUnits) ? Object.entries(completedUnits) : null;
    if (!entries || entries.length > 2000 || entries.some(([key, value]) => !key || key.length > 200
        || !(typeof value === 'boolean' || (Array.isArray(value) && value.every(item => typeof item === 'string' || typeof item === 'number'))))) {
        return res.status(400).json({ error: 'Progresso em formato inválido.' });
    }

    db.memory.progress[email.toLowerCase()] = completedUnits;
    db.save({ only: ['progress', 'authSessions'] });
    res.json({ success: true });
});

// Registra acesso a um módulo/apostila (Fase 4 — histórico de módulos acessados)
router.post('/api/student/track-access', validateStudentSession, STUDENT_SCHEMAS.trackAccess, (req, res) => {
    const { email, key, moduleKey, courseId } = req.body;
    if (!email || !key) return res.status(400).json({ error: 'Dados incompletos.' });
    if (!Array.isArray(db.memory.moduleAccess)) db.memory.moduleAccess = [];
    db.memory.moduleAccess.push({
        id: 'acc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        studentEmail: String(email).trim().toLowerCase(),
        key: String(key),
        moduleKey: moduleKey || '',
        courseId: courseId || '',
        timestamp: Date.now(),
    });
    if (db.memory.moduleAccess.length > 10000) db.memory.moduleAccess.splice(0, db.memory.moduleAccess.length - 10000);
    // Só acréscimo (e a poda das mais antigas, que a gravação parcial apaga).
    db.save({ only: ['moduleAccess', 'authSessions'] });
    res.json({ success: true });
});

// ==========================================
// NOTAS (MEU CADERNO)
// ==========================================
// Tetos (H9b, ENG-03; utils/studentNotes.js): até 50.000 caracteres por nota, 300
// unidades e 1.000.000 de caracteres no total por aluno. Nota antiga acima do limite só
// pode diminuir; nota salva vazia apaga a chave (notes/get continua devolvendo '').
router.post('/api/student/notes/save', validateStudentSession, STUDENT_SCHEMAS.notesSave, (req, res) => {
    const { moduleKey, note } = req.body;
    const email = req.studentEmail;
    if (!moduleKey) return res.status(400).json({ error: 'Dados insuficientes' });
    if (!db.memory.notes || typeof db.memory.notes !== 'object') db.memory.notes = {};
    // Caderno guardado em outro formato (texto ou lista no lugar do mapa): o servidor
    // converte (o conteúdo vira a nota "anotacoes-anteriores", sem perder nada) e grava
    // normalmente (decisões §12, sobra do H9b; antes era 409 legacy_format).
    const { map: notes, legacy } = studentMap(db.memory.notes, email);
    const existed = Object.prototype.hasOwnProperty.call(db.memory.notes, email);
    const hadKey = Object.prototype.hasOwnProperty.call(notes, moduleKey);
    const result = applyNoteWrite(notes, moduleKey, note);
    if (!result.ok) return res.status(400).json({ success: false, error: result.error, field: result.field });
    // Apagar o que não existe num caderno antigo não grava a conversão.
    if (legacy && result.deleted && !hadKey) return res.json({ success: true });
    if (Object.keys(notes).length) db.memory.notes[email] = notes;
    else if (existed) delete db.memory.notes[email];
    db.save({ only: ['notes', 'authSessions'] });
    res.json({ success: true });
});

router.post('/api/student/notes/get', validateStudentSession, STUDENT_SCHEMAS.notesGet, (req, res) => {
    const { moduleKey } = req.body;
    const email = req.studentEmail;
    if (!moduleKey) return res.status(400).json({ error: 'Dados insuficientes' });
    
    // Só a chave própria: 'constructor' devolvia a função herdada de Object.
    const notesMap = studentMap(db.memory.notes, email).map || {};
    const note = Object.prototype.hasOwnProperty.call(notesMap, moduleKey) ? notesMap[moduleKey] : '';
    // Sempre texto (H9b): nota antiga gravada como objeto ou número não vira "[object Object]".
    res.json({ success: true, note: noteForScreen(note) });
});

// ==========================================
// ANOTAÇÕES E DESTAQUES POR PARÁGRAFO
// ==========================================
// Tetos (H9b, ENG-03; utils/studentNotes.js): nota do parágrafo com até 5.000
// caracteres, trecho destacado guardado com até 1.000, até 500 parágrafos por unidade e
// 300 unidades por aluno. Apagar (note e highlightedText null) sempre passa.
router.post('/api/student/annotation', validateStudentSession, STUDENT_SCHEMAS.annotation, (req, res) => {
    const { key, paragraphId, highlightedText, note } = req.body;
    const email = req.studentEmail;
    if (!key || !paragraphId) {
        return res.status(400).json({ error: 'Dados insuficientes' });
    }
    // Unidade ou parágrafo com nome herdado ('__proto__', 'constructor'...): a gravação
    // abaixo caía em Object.prototype (ou em Object) e valia para o servidor todo.
    if (isInheritedKey(key) || isInheritedKey(paragraphId)) {
        return res.status(400).json({ error: 'Unidade ou parágrafo inválido.' });
    }
    
    const lowerEmail = email.toLowerCase();
    if (!db.memory.annotations || typeof db.memory.annotations !== 'object') db.memory.annotations = {};
    // Anotações guardadas em outro formato (texto ou lista no lugar do mapa, do aluno ou da
    // unidade): o servidor converte sem perder nada e grava normalmente (decisões §12,
    // sobra do H9b; antes era 409 legacy_format). Recusa ou apagar o que não existe não
    // grava a conversão.
    const { map: annotations, legacy } = studentMap(db.memory.annotations, lowerEmail, { kind: 'annotations' });
    const existed = Object.prototype.hasOwnProperty.call(db.memory.annotations, lowerEmail);
    const before = legacy ? null : JSON.stringify(annotations);
    const result = applyAnnotationWrite(annotations, key, paragraphId, { note, highlightedText });
    if (!result.ok) return res.status(400).json({ success: false, error: result.error, field: result.field });
    if (legacy && result.deleted) return res.json({ success: true });
    if (!legacy && result.deleted && before === JSON.stringify(annotations)) return res.json({ success: true });
    if (Object.keys(annotations).length) db.memory.annotations[lowerEmail] = annotations;
    else if (existed) delete db.memory.annotations[lowerEmail];
    
    db.save({ only: ['annotations', 'authSessions'] });
    res.json({ success: true });
});

router.get('/api/student/annotations', validateStudentSession, (req, res) => {
    const { key } = req.query;
    const email = req.studentEmail;
    if (!key) {
        return res.status(400).json({ error: 'Dados insuficientes' });
    }
    
    const lowerEmail = email.toLowerCase();
    // Só chaves próprias (como em notes/get): '__proto__' ou 'constructor' na query
    // devolviam o que vem de Object.prototype.
    // Mapa do aluno ou unidade num formato antigo: convertidos na leitura, sem regravar;
    // note e highlightedText sempre texto (decisões §12, sobra do H9b).
    const own = (map, name) => !!map && typeof map === 'object' && Object.prototype.hasOwnProperty.call(map, name);
    const studentAnns = studentMap(db.memory.annotations, lowerEmail, { kind: 'annotations' }).map;
    const unit = typeof key === 'string' && own(studentAnns, key) ? studentAnns[key] : null;
    res.json({ success: true, annotations: annotationsForScreen(unit) });
});

// ==========================================
// FÓRUM / DÚVIDAS INTEGRADO
// ==========================================
// Quando a chamada vem do painel administrativo (x-admin-session), aplica também o RBAC
// e o escopo de conteúdo da conta. Chamadas do portal do aluno mantêm o fluxo atual. O
// 'Authorization: email:senha' não identifica instrutor (SEG-03).
router.use('/api/forum', (req, res, next) => {
    const hasAdminCredentials = !!req.headers['x-admin-session'];
    // Pré-visualização: o cabeçalho da prévia vale mais que a sessão do painel.
    if (!hasAdminCredentials || previewToken(req)) return validateStudentSession(req, res, next);
    return validateAdminPermission(req, res, 'page.forum', (config, matchedAdmin) => {
        let key = (req.body && req.body.key) || (req.query && req.query.key);
        if (!key && req.body && req.body.commentId) {
            const comment = (db.memory.forum || []).find(item => item.id === req.body.commentId);
            key = comment && comment.key;
        }
        if (key && !adminCanAccessItem(matchedAdmin, key)) {
            return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O tópico solicitado') });
        }
        req.auth = { role: 'admin', email: matchedAdmin.email, admin: matchedAdmin };
        next();
    });
});

// Dúvida antiga sem turma: a turma inferida pelo aluno fica gravada na dúvida (quem chama
// grava). persist: false (pré-visualização) só calcula, sem mudar a dúvida.
function inferLegacyForumContext(comment, { persist = true } = {}) {
    if (comment?.courseId || comment?.studentClass) return comment ? { courseId: String(comment.courseId || ''), studentClass: String(comment.studentClass || '') } : null;
    const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(comment?.studentEmail || '').toLowerCase());
    if (!student) return null;
    const matches = (db.memory.classes || []).filter(cls => studentBelongsToClass(student, cls))
        .filter(cls => comment.key === 'geral' || getCourseItemKeys(cls).has(comment.key));
    if (matches.length !== 1) return null;
    if (!persist) return { courseId: String(matches[0].courseId || ''), studentClass: String(matches[0].name || '') };
    comment.courseId = String(matches[0].courseId || '');
    comment.studentClass = String(matches[0].name || '');
    return { courseId: comment.courseId, studentClass: comment.studentClass };
}

function forumContextAllowed(req, comment) {
    const context = inferLegacyForumContext(comment);
    if (!context) return false;
    const requestedCourseId = String(req.body?.courseId || req.query?.courseId || '').trim();
    const requestedClass = String(req.body?.studentClass || req.query?.studentClass || '').trim();
    if (requestedCourseId && requestedCourseId !== context.courseId) return false;
    if (requestedClass && requestedClass !== context.studentClass) return false;
    if (req.auth.role === 'admin') return adminCanAccessClass(req.auth.admin, context.studentClass, context.courseId);
    const cls = findClassByNameAndCourse(db.memory.classes || [], context.studentClass, context.courseId);
    return !!cls && studentBelongsToClass(req.studentAccount, cls);
}

function adminForumContextAllowed(req, matchedAdmin, comment) {
    const context = inferLegacyForumContext(comment);
    if (!context) return false;
    const requestedCourseId = String(req.body?.courseId || '').trim();
    const requestedClass = String(req.body?.studentClass || '').trim();
    if (requestedCourseId && requestedCourseId !== context.courseId) return false;
    if (requestedClass && requestedClass !== context.studentClass) return false;
    return adminCanAccessClass(matchedAdmin, context.studentClass, context.courseId);
}

// Dúvida que o professor pode ver no painel (SEG-11): a turma da dúvida (gravada, ou
// inferida pelo aluno nas antigas) precisa estar no escopo dele. Dúvida antiga sem
// turma que se possa inferir fica escondida do professor; o administrador vê todas.
// Devolve também se a inferência gravou a turma numa dúvida antiga (quem chama grava).
function forumCommentVisibleToAdmin(account, comment) {
    if (accountScopeKind(account) === 'tudo') return { visible: true, migrated: false };
    const wasLegacy = !!comment && !comment.courseId && !comment.studentClass;
    const context = comment ? inferLegacyForumContext(comment) : null;
    return {
        visible: !!context && adminCanAccessClass(account, context.studentClass, context.courseId),
        migrated: wasLegacy && !!context,
    };
}

router.get('/api/forum', (req, res) => {
    const { key } = req.query;
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    if (!key) return res.status(400).json({ error: 'Falta a chave do material' });
    // O aluno lê só as dúvidas da turma em que está (SEG-11): sem curso e turma, a lista
    // trazia nomes e dúvidas de todas as turmas, até para conta sem turma nenhuma.
    if (req.auth.role === 'student') {
        if (!courseId || !studentClass) return res.status(400).json({ success: false, error: 'Informe o curso e a turma.', field: courseId ? 'studentClass' : 'courseId' });
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ success: false, error: 'Contexto de turma não autorizado.' });
    }

    let migrated = false;
    const persist = req.preview !== true;
    const comments = db.memory.forum.filter(c => c.key === key && !c.deleted).filter(c => {
        if (req.auth.role === 'admin') {
            const scope = forumCommentVisibleToAdmin(req.auth.admin, c);
            if (scope.migrated) migrated = true;
            if (!scope.visible) return false;
        }
        if (!courseId && !studentClass) return true;
        const wasLegacy = !c.courseId && !c.studentClass;
        const context = inferLegacyForumContext(c, { persist });
        if (wasLegacy && context && persist) migrated = true;
        return !!context && context.courseId === courseId && context.studentClass === studentClass;
    }).map(c => {
        const own = req.auth.role === 'admin' || String(c.studentEmail || '').toLowerCase() === req.auth.email;
        return {
            ...c,
            studentEmail: own ? c.studentEmail : undefined,
            isOwner: own,
            replies: (c.replies || []).filter(r => !r.deleted).map(r => ({
                ...r,
                authorEmail: req.auth.role === 'admin' || String(r.authorEmail || '').toLowerCase() === req.auth.email ? r.authorEmail : undefined,
            })),
        };
    });
    if (migrated) db.save();
    res.json({ success: true, comments });
});

// Todas as dúvidas do aluno na turma ativa (gerais e por unidade), com o nome da
// unidade e a lista de tópicos para abrir uma dúvida nova. A tela "Dúvidas" só
// mostrava o tópico "geral", então as perguntas feitas dentro das apostilas sumiam.
router.get('/api/student/my-forum', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });

    const unitTitle = { geral: 'Dúvida geral' };
    const topics = [{ key: 'geral', title: 'Dúvida geral', module: '' }];
    (effectiveStructure(courseId, studentClass)?.structure || []).forEach(module => {
        (module.units || module.items || []).forEach(unit => {
            if (!unit.apostilaKey) return;
            unitTitle[unit.apostilaKey] = unit.name || unit.title || unit.apostilaKey;
            topics.push({ key: unit.apostilaKey, title: unitTitle[unit.apostilaKey], module: module.name || module.title || module.id || '' });
        });
    });

    const comments = (db.memory.forum || [])
        .filter(c => c && !c.deleted && String(c.studentEmail || '').toLowerCase() === email)
        .filter(c => {
            const context = inferLegacyForumContext(c);
            return !!context && context.courseId === courseId && context.studentClass === studentClass;
        })
        .map(c => ({
            id: c.id,
            key: c.key,
            unitTitle: unitTitle[c.key] || String(c.key || '').replace(/_/g, ' '),
            text: c.text,
            timestamp: c.timestamp,
            status: c.status || ((c.replies || []).some(r => !r.deleted && r.authorRole === 'Instrutor') ? 'respondida' : 'aberta'),
            isFaq: c.isFaq === true,
            replies: (c.replies || []).filter(r => !r.deleted).map(r => ({ id: r.id, authorName: r.authorName, authorRole: r.authorRole, text: r.text, timestamp: r.timestamp })),
        }))
        .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    res.json({ success: true, comments, topics });
});

function adminActor(a) { return { name: (a && (a.name || a.email)) || 'Instrutor', email: (a && a.email) || db.defaultAdminEmail(), role: 'Instrutor' }; }
function logForumEvent(comment, type, actor, detail) {
    if (!Array.isArray(comment.events)) comment.events = [];
    comment.events.push({
        type,
        by: (actor && actor.email) || 'sistema',
        byName: (actor && actor.name) || (actor && actor.email) || 'Sistema',
        role: (actor && actor.role) || null,
        at: new Date().toISOString(),
        detail: detail || null,
    });
    if (comment.events.length > 100) comment.events = comment.events.slice(-100);
}

router.post('/api/forum/comment', FORUM_SCHEMAS.comment, (req, res) => {
    const { key, text } = req.body;
    const courseId = String(req.body.courseId || '').trim();
    const studentClass = String(req.body.studentClass || '').trim();
    if (req.auth.role !== 'student') return res.status(403).json({ error: 'Apenas alunos podem criar dúvidas por esta rota.' });
    if (!key || !text || text.trim() === '') {
        return res.status(400).json({ error: 'Campos obrigatórios não preenchidos' });
    }
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    const belongs = cls && studentBelongsToClass(req.studentAccount, cls);
    if (!belongs) return res.status(403).json({ error: 'A turma informada não pertence ao aluno autenticado.' });
    if (key !== 'geral' && !getCourseItemKeys(cls).has(key)) return res.status(403).json({ error: 'O tópico não pertence à turma ativa.' });
    
    const newComment = {
        id: 'comment_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        key,
        studentName: req.studentAccount.nomeSocial || req.studentAccount.name || req.studentEmail,
        studentEmail: req.studentEmail,
        courseId,
        studentClass,
        text: text.trim(),
        timestamp: new Date().toISOString(),
        replies: []
    };
    
    db.memory.forum.push(newComment);
    db.save();
    res.json({ success: true, comment: newComment });
});

router.post('/api/forum/reply', FORUM_SCHEMAS.reply, (req, res) => {
    const { commentId, text } = req.body;
    if (!commentId || !text || text.trim() === '') {
        return res.status(400).json({ error: 'Campos obrigatórios não preenchidos' });
    }
    
    const comment = db.memory.forum.find(c => c.id === commentId);
    if (!comment) {
        return res.status(404).json({ error: 'Comentário original não encontrado' });
    }
    if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });
    
    const isAdminActor = req.auth.role === 'admin';
    const authorRole = isAdminActor ? 'Instrutor' : 'Aluno';
    const resolvedEmail = req.auth.email;
    const authorName = isAdminActor
        ? (req.auth.admin.name || req.auth.email)
        : (req.studentAccount.nomeSocial || req.studentAccount.name || req.auth.email);
    
    const newReply = {
        id: 'reply_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
        authorName,
        authorRole,
        authorEmail: resolvedEmail,
        text: text.trim(),
        timestamp: new Date().toISOString()
    };
    
    comment.replies.push(newReply);
    logForumEvent(comment, 'reply', { name: authorName, email: resolvedEmail, role: authorRole });
    if (authorRole === 'Instrutor' && comment.status !== 'resolvida') comment.status = 'respondida';
    db.save();
    res.json({ success: true, reply: newReply });
});

router.post('/api/forum/comment/edit', FORUM_SCHEMAS.commentEdit, (req, res) => {
    const { commentId, text } = req.body;
    if (!commentId || !text || text.trim() === '') {
        return res.status(400).json({ error: 'Dados incompletos.' });
    }

    const isAdmin = req.auth.role === 'admin';

    const comment = db.memory.forum.find(c => c.id === commentId);
    if (!comment) {
        return res.status(404).json({ error: 'Comentário não encontrado.' });
    }
    if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

    if (!isAdmin && String(comment.studentEmail || '').toLowerCase() !== req.auth.email) {
        return res.status(403).json({ error: 'Não autorizado a editar este comentário.' });
    }

    comment.text = text.trim();
    logForumEvent(comment, 'edit_comment', isAdmin ? adminActor(req.auth.admin) : { name: comment.studentName, email: comment.studentEmail, role: 'Aluno' });
    db.save();
    res.json({ success: true, comment });
});

router.post('/api/forum/comment/delete', FORUM_SCHEMAS.commentDelete, (req, res) => {
    const { commentId } = req.body;
    if (!commentId) {
        return res.status(400).json({ error: 'Falta o ID do comentário.' });
    }

    const isAdmin = req.auth.role === 'admin';

    const commentIndex = db.memory.forum.findIndex(c => c.id === commentId);
    if (commentIndex === -1) {
        return res.status(404).json({ error: 'Comentário não encontrado.' });
    }

    const comment = db.memory.forum[commentIndex];
    if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

    if (!isAdmin && String(comment.studentEmail || '').toLowerCase() !== req.auth.email) {
        return res.status(403).json({ error: 'Não autorizado a excluir este comentário.' });
    }

    comment.deleted = true;
    comment.deletedAt = new Date().toISOString();
    comment.deletedBy = req.auth.email;
    logForumEvent(comment, 'delete_comment', isAdmin ? adminActor(req.auth.admin) : { name: comment.studentName, email: comment.studentEmail, role: 'Aluno' });
    db.save();
    res.json({ success: true });
});

router.post('/api/forum/reply/edit', FORUM_SCHEMAS.replyEdit, (req, res) => {
    const { commentId, replyId, text } = req.body;
    if (!commentId || !replyId || !text || text.trim() === '') {
        return res.status(400).json({ error: 'Dados incompletos.' });
    }

    const isAdmin = req.auth.role === 'admin';

    const comment = db.memory.forum.find(c => c.id === commentId);
    if (!comment) {
        return res.status(404).json({ error: 'Comentário não encontrado.' });
    }
    if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

    const reply = comment.replies.find(r => r.id === replyId);
    if (!reply) {
        return res.status(404).json({ error: 'Resposta não encontrada.' });
    }

    const isCreator = reply.authorEmail && reply.authorEmail.toLowerCase() === req.auth.email;
    if (!isAdmin && !isCreator) {
        return res.status(403).json({ error: 'Não autorizado a editar esta resposta.' });
    }

    reply.text = text.trim();
    logForumEvent(comment, 'edit_reply', isAdmin ? adminActor(req.auth.admin) : { name: reply.authorName, email: reply.authorEmail, role: reply.authorRole });
    db.save();
    res.json({ success: true, reply });
});

router.post('/api/forum/reply/delete', FORUM_SCHEMAS.replyDelete, (req, res) => {
    const { commentId, replyId } = req.body;
    if (!commentId || !replyId) {
        return res.status(400).json({ error: 'Dados incompletos.' });
    }

    const isAdmin = req.auth.role === 'admin';

    const comment = db.memory.forum.find(c => c.id === commentId);
    if (!comment) {
        return res.status(404).json({ error: 'Comentário não encontrado.' });
    }
    if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

    const replyIndex = comment.replies.findIndex(r => r.id === replyId);
    if (replyIndex === -1) {
        return res.status(404).json({ error: 'Resposta não encontrada.' });
    }

    const reply = comment.replies[replyIndex];
    const isCreator = reply.authorEmail && reply.authorEmail.toLowerCase() === req.auth.email;

    if (!isAdmin && !isCreator) {
        return res.status(403).json({ error: 'Não autorizado a excluir esta resposta.' });
    }

    logForumEvent(comment, 'delete_reply', isAdmin ? adminActor(req.auth.admin) : { name: reply.authorName, email: reply.authorEmail, role: reply.authorRole }, reply.text ? reply.text.slice(0, 80) : null);
    reply.deleted = true;
    reply.deletedAt = new Date().toISOString();
    reply.deletedBy = req.auth.email;
    db.save();
    res.json({ success: true });
});

// ----------------------------------------------------
// PAINEL DO INSTRUTOR — visão completa do fórum
// (Reconstruído: endpoint perdido no truncamento do arquivo. O frontend
//  espera { success, comments } com TODAS as dúvidas/respostas.)
// ----------------------------------------------------
router.post('/api/admin/forum/all', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.body?.courseId || '').trim();
        const studentClass = String(req.body?.studentClass || '').trim();
        const cls = studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
        if (studentClass && !cls) return res.status(404).json({ error: 'Turma não encontrada.' });
        let migrated = false;
        // Professor: só as dúvidas das turmas dele, uma a uma (SEG-11). Antes o filtro era
        // pelo curso do tópico, e sem turma no pedido vinham as dúvidas (com e-mail) de
        // todas as turmas; o tópico 'geral' não pertence a curso nenhum e passava sempre.
        let comments = accountScopeKind(matchedAdmin) !== 'tudo'
            ? (db.memory.forum || []).filter(comment => {
                if (!comment || !adminCanAccessItem(matchedAdmin, comment.key)) return false;
                const scope = forumCommentVisibleToAdmin(matchedAdmin, comment);
                if (scope.migrated) migrated = true;
                return scope.visible;
            })
            : (db.memory.forum || []);
        if (courseId || studentClass) {
            const allowedKeys = cls ? getCourseItemKeys(cls) : new Set();
            allowedKeys.add('geral');
            comments = comments.filter(comment => {
                const wasLegacy = !comment.courseId && !comment.studentClass;
                const context = inferLegacyForumContext(comment);
                if (wasLegacy && context) migrated = true;
                return !!context && context.courseId === courseId && context.studentClass === studentClass && allowedKeys.has(comment.key);
            });
        }
        if (migrated) db.save();
        res.json({ success: true, comments });
    });
});

router.post('/api/admin/forum/resolve', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { commentId, resolved } = req.body;
        const comment = (db.memory.forum || []).find(c => c.id === commentId);
        if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
        if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
        if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
        if (resolved) {
            comment.status = 'resolvida';
            comment.resolvedBy = matchedAdmin.email;
            comment.resolvedAt = new Date().toISOString();
            logForumEvent(comment, 'resolved', adminActor(matchedAdmin));
        } else {
            comment.status = (comment.replies && comment.replies.some(r => r.authorRole === 'Instrutor')) ? 'respondida' : 'aberta';
            comment.resolvedBy = null;
            comment.resolvedAt = null;
            logForumEvent(comment, 'reopened', adminActor(matchedAdmin));
        }
        db.save();
        res.json({ success: true, comment });
    });
});

router.post('/api/admin/forum/faq', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { commentId, faq } = req.body;
        const comment = (db.memory.forum || []).find(c => c.id === commentId);
        if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
        if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
        if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
        comment.isFaq = !!faq;
        comment.faqBy = faq ? matchedAdmin.email : null;
        comment.faqAt = faq ? new Date().toISOString() : null;
        logForumEvent(comment, faq ? 'faq_added' : 'faq_removed', adminActor(matchedAdmin));
        db.save();
        res.json({ success: true, comment });
    });
});

router.post('/api/admin/forum/restore', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { commentId, replyId } = req.body;
        const comment = (db.memory.forum || []).find(c => c.id === commentId);
        if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
        if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
        if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
        if (replyId) {
            const reply = (comment.replies || []).find(r => r.id === replyId);
            if (!reply) return res.status(404).json({ error: 'Resposta não encontrada.' });
            reply.deleted = false; reply.deletedAt = null; reply.deletedBy = null;
            logForumEvent(comment, 'restore_reply', adminActor(matchedAdmin));
        } else {
            comment.deleted = false; comment.deletedAt = null; comment.deletedBy = null;
            logForumEvent(comment, 'restore_comment', adminActor(matchedAdmin));
        }
        db.save();
        res.json({ success: true });
    });
});

router.post('/api/admin/forum/purge', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!isFullAdmin(matchedAdmin)) return res.status(403).json({ error: 'Apenas administradores podem apagar definitivamente.' });
        const { commentId, replyId } = req.body;
        const idx = (db.memory.forum || []).findIndex(c => c.id === commentId);
        if (idx === -1) return res.status(404).json({ error: 'Dúvida não encontrada.' });
        if (!adminForumContextAllowed(req, matchedAdmin, db.memory.forum[idx])) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
        const comment = db.memory.forum[idx];
        const context = inferLegacyForumContext(comment) || {};
        let purged = null;
        if (replyId) {
            const rIdx = (comment.replies || []).findIndex(r => r.id === replyId);
            if (rIdx !== -1) {
                comment.replies.splice(rIdx, 1);
                purged = { scope: 'resposta', commentId: comment.id, replyId, removedReplies: 1 };
            }
        } else {
            db.memory.forum.splice(idx, 1);
            purged = { scope: 'dúvida', commentId: comment.id, removedReplies: Array.isArray(comment.replies) ? comment.replies.length : 0 };
        }
        // Apagar de vez fica na auditoria (SEG-07): o escopo e a contagem, sem o texto.
        if (purged) {
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'forum_purged',
                category: 'system',
                courseId: context.courseId || undefined,
                studentClass: context.studentClass || undefined,
                details: purged,
            });
        }
        db.save();
        res.json({ success: true });
    });
});

module.exports = router;
