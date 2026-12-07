// ---------------------------------------------------------------------------
// Prova do aluno: aplicações abertas, sincronização durante a prova, começar tentativa,
// reportar questão, pedido de revisão da nota, envio e histórico das entregas. Saiu do
// student.js na divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5) sem mudar
// comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os middlewares e
// as respostas são os de antes (test/backend/rotas-ordem.test.js confere a pilha). Montado
// em student.js por createStudentExamRouter().
//
// GET    /api/student/exam-applications
// GET    /api/student/sync
// POST   /api/student/exam-applications/:applicationId/start-attempt
// POST   /api/student/report-question
// POST   /api/student/submissions/:id/review-request
// POST   /api/student/submit
// POST   /api/student/my-submissions
//
// Os registros da prova (foco, teclas, rascunho, token) continuam em routes/proctoring.js.
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../database.js');
const {
    validateStudentSession,
    sanitizeSubmissionForStudent,
    studentExamConfigSummary,
    studentExamConfigsSummary,
    sanitizeBroadcastMessageForStudent,
    canStudentViewAnswerKey,
    getStudentReleasedItems,
    findClassByNameAndCourse,
    initializeExamState,
    accessibilityExtraMinutes,
    getCourseForClass,
    sendInternalError,
} = require('../middlewares.js');
const {
    assertClassOpen,
    classOfSubmission,
    isClassClosed,
    CLASS_CLOSED_ATTEMPT_MESSAGE,
} = require('../utils/academicCalendar.js');
const examReviewRequests = require('../utils/examReviewRequests.js');
const examSchedule = require('../utils/examSchedule.js');
const settingsUtil = require('../utils/settings.js');
const { CONTENT_DIR } = require('../runtimePaths.js');
const { parseEvaluationMarkdown } = require('../utils/parser.js');
const { logError } = require('../utils/errorLog.js');
const { normalizeExamToken } = require('../utils/examToken.js');
const {
    ACTIVE_APPLICATION_STATUSES,
    applicationFinalidade,
    applicationParticipant,
    effectiveMaxAttempts,
    examStateKey,
    extraAttemptsFor,
    applicationForClass,
    findExamApplication,
    findOpenAttemptState,
    listExamApplications,
    studentStartDeadlinePassed,
} = require('../utils/examApplications.js');
const {
    notParticipantResponse,
    startDeadlineResponse,
    studentStartDeadlineInfo,
} = require('../utils/examParticipants.js');
const {
    countStudentExamAttempts,
    filterStudentExamAttempts,
    normalizeMaxAttempts,
} = require('../utils/examAttempts.js');
const { enrichSubmissionsWithAttemptResult } = require('../utils/submissionAttempts.js');
const {
    examTitle,
    recordGradeAudit,
    scopeSubmissionsToContext,
    manualItemOfClass,
} = require('../utils/gradebook.js');
const {
    lockedAttemptMessage,
    noteAttemptIp,
    requestUserAgent,
} = require('../utils/examSessionIntegrity.js');
const { studentAttemptState, studentExamRules } = require('../utils/studentExamRules.js');
const { body, bool, int, shape, str } = require('../utils/inputSchema.js');
const { createSubmissionFromAttempt, questionsForAttempt } = require('../utils/examGrading.js');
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
const { ensureLocalCopyKey, localCopyKeyFor } = require('../utils/examLocalCopy.js');
const { POSITION_LABELS, decodeAttemptAnswers } = require('../utils/examAnswerIds.js');
const { hasEssayAwaitingTeacher, isAnswered } = require('../utils/examScoring.js');
const {
    PAGE_RETURN_EVENT,
    pageExitReturnDecision,
    pageReturnDetails,
} = require('../utils/examFocusRules.js');
const { attemptQuestionsAvailable, questionsForStudentAttempt } = require('../utils/attemptQuestions.js');
const { keystrokeModeOf } = require('../utils/keystrokePolicy.js');
const {
    attemptContextForStudent,
    collectiveTimeOverForNewAttempt,
    settleStudentAttempt,
} = require('../utils/studentAttemptContext.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { applicationVisibleToStudent, studentApplicationLabel } = require('../utils/studentExamView.js');
const { emailField, courseField, classField, idField, examConfigVersionField } = require('../utils/studentFields.js');

// Entrada das rotas (fase 2, H9b: ENG-03): tipo e tamanho de cada campo
// (utils/inputSchema.js), com os campos comuns do aluno de utils/studentFields.js; a
// presença de cada campo continua com a rota, com as mensagens de antes. Nas rotas com
// sessão o schema vem depois de validateStudentSession: quem não entrou recebe o 401.
const EXAM_SCHEMAS = {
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
};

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

// Envio de prova pelo aluno (com correção blindada no servidor)
const QUESTION_REPORT_REASONS = new Set([
    'sem_resposta_correta',
    'duas_corretas',
    'enunciado_confuso',
    'erro_digitacao',
    'outro',
]);

function createStudentExamRouter() {
    const router = express.Router();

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
                application = applicationForClass(db.memory.examApplications, cls, examKey, req.query.applicationId);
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
                // Regras da aplicação para as instruções e a pausa (utils/studentExamRules.js): outro
                // aparelho (P3-S13) e a saída da tela da prova (C3, focusRule; aplicação antiga: o padrão).
                if (studentConfigs[examKey]) Object.assign(studentConfigs[examKey], studentExamRules(application, req.studentAccount));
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
                // As respostas vão com os identificadores opacos das alternativas (AVA-05) e, com
                // a prova travada, quanto falta para voltar sem o professor (C3 ajuste 2).
                state = studentAttemptState(rawState, { application, onlineConfig: onlineCfg, examKey, sessionToken: req.studentSessionToken });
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

    router.post('/api/student/exam-applications/:applicationId/start-attempt', validateStudentSession, EXAM_SCHEMAS.startAttempt, async (req, res) => {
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
            state: studentAttemptState(state, { application, sessionToken: req.studentSessionToken }),
            localCopyKey: localCopyKeyFor(state),
            examConfigVersion: state.examConfigVersion,
            questions: delivered ? delivered.questions : null,
            questionsVersion: delivered ? delivered.questionsVersion : null,
        });
    });

    router.post('/api/student/report-question', validateStudentSession, EXAM_SCHEMAS.reportQuestion, async (req, res) => {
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
    router.post('/api/student/submissions/:id/review-request', validateStudentSession, EXAM_SCHEMAS.reviewRequest, async (req, res) => {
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

    router.post('/api/student/submit', validateStudentSession, EXAM_SCHEMAS.submit, async (req, res) => {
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

        const classes = db.memory.classes;
        const cls = findClassByNameAndCourse(classes, studentClass, studentCourseId);
        if (!cls) {
            return res.status(403).json({ error: 'Turma do estudante não encontrada.' });
        }
        if (!studentBelongsToClass(registeredStudent, cls)) {
            return res.status(403).json({ error: 'Estudante não pertence à turma informada.' });
        }
        
        const application = applicationForClass(db.memory.examApplications, cls, examKey, applicationId);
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
        // estados. Rota quente (H1-c, DES-01): uma gravação parcial só, em vez de uma gravação
        // completa seguida de outra; os caminhos raros acima (entrega pelo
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
    router.post('/api/student/my-submissions', validateStudentSession, EXAM_SCHEMAS.mySubmissions, (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.body.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });

        const submissions = db.memory.submissions;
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

    return router;
}

module.exports = { createStudentExamRouter };
