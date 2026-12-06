// ---------------------------------------------------------------------------
// Prova ao vivo no painel: controle da aplicação, tempo a mais, versão, foco, mensagens
// para a turma e Monitor. Saiu do admin.js na divisão por domínio (fase 4, F1b; ENG-11,
// decisão D10 do G5) sem mudar comportamento: as rotas, a ordem entre as que atendem o
// mesmo pedido, os middlewares e as respostas são os de antes
// (test/backend/rotas-ordem.test.js confere a pilha). Montado em admin.js por
// createAdminLiveExamRouter().
//
// POST   /api/admin/server-exam-control
// POST   /api/admin/adjust-student-time
// POST   /api/admin/assign-student-version
// POST   /api/admin/unlock-student-focus
// POST   /api/admin/send-broadcast-message
// GET    /api/admin/message-history
// POST   /api/admin/message-history/delete
// GET    /api/admin/monitor-status/:class/:examKey
// GET    /api/admin/monitor-review/:class/:examKey
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    validateAdmin,
    findClassByNameAndCourse,
    adminCanAccessClass,
    adminCanAccessStudent,
    accessibilityExtraMinutes,
    sendRouteError,
} = require('../middlewares.js');
const { gradeAttempt, correctAnswerFor } = require('../utils/examGrading.js');
const { isPerStudentDraw } = require('../utils/examDraw.js');
const { alternativeLabelsMode, seenAlternativeLetter, seenLetterFor } = require('../utils/examAnswerIds.js');
const { isAnswered } = require('../utils/examScoring.js');
const { canReadStudentGrades } = require('../utils/adminPermissions.js');
const { canReadExamVersions, onlineExamConfigWithoutAnswerKeys } = require('../utils/examAnswerKeyView.js');
const { accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { studentInClass } = require('../utils/students.js');
const { sessionEventsSummary, sharedIpSummary } = require('../utils/examSessionIntegrity.js');
const { integrityDecision } = require('../utils/submissionAttempts.js');
const { isStudentSessionOnline } = require('../utils/studentSessions.js');
const { studentSessionByEmail } = require('../utils/authSessions.js');
const {
    ACTIVE_APPLICATION_STATUSES,
    applicationParticipant,
    applicationToOnlineConfig,
    effectiveMaxAttempts,
    examStateKey,
    findExamApplication,
    findOpenAttemptState,
    openAttemptFromEntries,
    transitionExamApplication,
} = require('../utils/examApplications.js');
const { collectMonitorActivity, monitorKeystrokeEmail } = require('../utils/monitorActivity.js');
const { attemptOverdueMs, deliveredWithoutAttemptsLeft, dropReopenSnapshots, reopenDeadlineDeliveries, settleExpiredAttempts } = require('../utils/examDeadline.js');
const { normalizeMaxAttempts } = require('../utils/examAttempts.js');
const { controlActionCloses, planControlAction, resolveInProgressAttempts } = require('../utils/examFinish.js');
const { withoutSealedToken } = require('../utils/examToken.js');
const { activeStudent } = require('../utils/examParticipants.js');
const { assertClassOpen, CLASS_CLOSED_EXAM_MESSAGE } = require('../utils/academicCalendar.js');
const studentIdentity = require('../utils/studentIdentity.js');
const { body, str } = require('../utils/inputSchema.js');
const { alternativeIsCorrect, reviewAnswerFields } = require('./adminSubmissions.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes.
const adminEmailField = (label = 'e-mail') => str({ max: 254, nullable: true, label });
const adminIdField = (label) => str({ max: 100, nullable: true, label });
const adminTextField = (max, label) => str({ max, nullable: true, label });

const ADMIN_SCHEMAS = {
    // Ajuste de tempo do Monitor: o motivo é opcional (diálogo do tempo, D20 do P3).
    adjustStudentTime: body({ reason: str({ max: 300, nullable: true, label: 'motivo' }) }),
    examStudent: body({
        studentEmail: adminEmailField('e-mail do aluno'),
        studentClass: adminTextField(200, 'turma'),
        courseId: adminIdField('curso'),
        examKey: adminTextField(200, 'prova'),
        applicationId: adminIdField('aplicação'),
        version: adminTextField(10, 'versão'),
    }),
};

const DEFAULT_ONLINE_DURATION_MINUTES = 60;

const DEFAULT_WAITING_ROOM_MINUTES = 10;

// ----------------------------------------------------
// ENDPOINTS DE CONTROLE E MONITORAMENTO DE PROVAS ONLINE
// ----------------------------------------------------

// 1. Inicia, pausa, retoma ou encerra um exame de uma turma
// Resposta do controle da prova para quem só acompanha (page.monitor sem page.exams, como
// o Professor auxiliar): a aplicação e a configuração sem as versões (gabarito). B1.
function _examControlView(matchedAdmin, payload) {
    if (canReadExamVersions(matchedAdmin)) return payload;
    const stripApplication = value => {
        if (!value || typeof value !== 'object') return value;
        const { versionSnapshots, questionReports, ...rest } = value;
        return rest;
    };
    return {
        ...payload,
        ...('application' in payload ? { application: stripApplication(payload.application) } : {}),
        ...('config' in payload ? { config: onlineExamConfigWithoutAnswerKeys(payload.config) } : {}),
    };
}

// Retorno do "+N min" da turma: entregas do fim do tempo reabertas com o tempo extra
// (e quantas delas voltaram bloqueadas por perda de foco) e quem já tinha entregue e
// ficou sem ele (fim do tempo fora da janela ou nota publicada, e quem enviou por conta
// própria depois que o tempo dele tinha acabado).
// deliveredAtDeadlineTooShort: das entregas do fim do tempo que ficaram, quantas porque
// o tempo extra não cobre o tempo que já passou desde o fim; nextAttemptStarted: quem
// já tinha começado a tentativa seguinte (per_attempt com 2+ tentativas).
function classExtraTimeResult(reopened, deliveredAtDeadline = 0) {
    if (!reopened) return { success: true, reopenedAtDeadline: 0, reopenedLocked: 0, deliveredAtDeadline, deliveredAtDeadlineTooShort: 0, deliveredByStudent: 0, nextAttemptStarted: 0 };
    return {
        success: true,
        reopenedAtDeadline: reopened.reopened.length,
        reopenedLocked: reopened.reopenedLocked,
        deliveredAtDeadline: reopened.deadlineKept,
        deliveredAtDeadlineTooShort: reopened.extraTooShort,
        deliveredByStudent: reopened.manualKept,
        nextAttemptStarted: reopened.nextAttemptStarted,
    };
}

// Ajuste de tempo de um aluno no registro do monitoramento (P3-S8, D20), com o motivo
// opcional do diálogo. Sem tentativa aberta (attemptId null), o ajuste vale para a
// próxima tentativa dele e o texto diz isso.
function pushTimeAdjustedLog(application, email, attemptId, adjustmentMinutes, reason, { nextAttempt = false } = {}) {
    if (!Array.isArray(db.memory.proctoringLogs)) db.memory.proctoringLogs = [];
    db.memory.proctoringLogs.push({
        id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 9),
        studentEmail: email,
        studentClass: application.studentClass,
        courseId: application.courseId || null,
        examKey: application.examKey,
        applicationId: application.id,
        attemptId,
        timestamp: Date.now(),
        eventType: 'time_adjusted',
        details: `${adjustmentMinutes > 0 ? '+' : ''}${adjustmentMinutes} min pelo professor${nextAttempt ? ' (vale quando o aluno começar a prova)' : ''}${reason ? `: ${reason}` : ''}`,
    });
}

// Mensagem da turma (ou de um aluno dela) que a conta pode ver ou apagar (SEG-11): o
// professor só as das turmas dele; mensagem sem curso vale pela turma, quando o nome
// dela é único (adminCanAccessClass); com nome repetido em dois cursos, fica escondida.
function adminCanAccessMessage(account, message) {
    if (accountScopeKind(account) === 'tudo') return true;
    return !!message && adminCanAccessClass(account, message.studentClass, message.courseId);
}

// Alunos cuja tentativa em andamento foi desconsiderada no encerramento da aplicação:
// os listados na decisão (encerramentos desta versão) e as tentativas que versões
// antigas deixaram e o servidor registrou como desconsideradas (discardedAtFinish).
function discardedAttemptEmails(application) {
    const emails = new Set();
    [application.finishResolution, ...(Array.isArray(application.previousFinishResolutions) ? application.previousFinishResolutions : [])]
        .filter(resolution => resolution && resolution.policy === 'discard' && Array.isArray(resolution.discardedAttempts))
        .forEach(resolution => resolution.discardedAttempts.forEach(item => {
            if (item?.studentEmail) emails.add(String(item.studentEmail).trim().toLowerCase());
        }));
    Object.values(db.memory.studentExamState || {}).forEach(state => {
        if (state && state.applicationId === application.id && state.discardedAtFinish === true) {
            emails.add(String(state.studentEmail || '').trim().toLowerCase());
        }
    });
    return emails;
}

// 5. Retorna o status de monitoramento em tempo real de todos os estudantes
//    Cada linha leva só os MONITOR_ROW_LOG_LIMIT últimos eventos de foco (`logs`) e o total
//    (`logCount`): a resposta é consultada a cada 3 s e antes levava o histórico inteiro de
//    cada aluno (DES-04, DES-13).
const MONITOR_ROW_LOG_LIMIT = 10;

function createAdminLiveExamRouter() {
    const router = express.Router();

    router.post('/api/admin/server-exam-control', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { studentClass, courseId, examKey, applicationId } = req.body;
            const actionAliases = { start: 'running', pause: 'paused', resume: 'running', finish: 'finished', stop: 'finished' };
            const action = actionAliases[req.body.action] || req.body.action;
            if (!studentClass || !examKey || !action) {
                return res.status(400).json({ error: 'Parâmetros studentClass, examKey e action são obrigatórios.' });
            }

            const classes = db.memory.classes;
            const cls = findClassByNameAndCourse(classes, studentClass, courseId);
            if (!cls) {
                return res.status(404).json({ error: 'Turma não encontrada.' });
            }

            if (!cls.onlineExamConfigs) {
                cls.onlineExamConfigs = {};
            }

            if (!cls.onlineExamConfigs[examKey]) {
                cls.onlineExamConfigs[examKey] = {
                    status: 'not_applied',
                    startTime: null,
                    durationMinutes: DEFAULT_ONLINE_DURATION_MINUTES,
                    globalTimeAdjustment: 0,
                    waitingRoomDuration: DEFAULT_WAITING_ROOM_MINUTES * 60,
                    onlineActive: false
                };
            }

            const currentConfig = cls.onlineExamConfigs[examKey];
            const application = findExamApplication(db.memory.examApplications, applicationId || currentConfig.applicationId);
            if (applicationId && !application) {
                return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
            }
            // Turma encerrada (B10), como na rota control do Monitor: encerrar e cancelar passam;
            // abrir, retomar e pausar, não.
            const closesExam = application ? controlActionCloses(application, action) : (action === 'finished' || action === 'cancelled');
            if (!closesExam && !assertClassOpen(cls, { res, message: CLASS_CLOSED_EXAM_MESSAGE })) return;
            if (application) {
                // Encerrar ou cancelar uma aplicação em andamento pelo controle antigo segue a
                // mesma regra do Monitor: sem decisão sobre as respostas, nada é encerrado (AVA-04).
                // A transição é conferida antes; repetir o encerramento não muda nada.
                let plan;
                try {
                    plan = planControlAction(db.memory, application, action);
                } catch (error) {
                    return sendRouteError(error, req, res);
                }
                if (plan.unchanged) {
                    if (plan.droppedLeftovers) db.save();
                    return res.json(_examControlView(matchedAdmin, { success: true, unchanged: true, application: withoutSealedToken(application), config: currentConfig }));
                }
                if (plan.resolve) {
                    try {
                        resolveInProgressAttempts(db.memory, {
                            application,
                            onlineConfig: currentConfig,
                            policy: req.body.inProgressPolicy,
                            actor: req.adminAccount?.email || 'Administrador',
                        });
                    } catch (error) {
                        if (!error.requiresInProgressPolicy) throw error;
                        return res.status(409).json({ error: error.message, requiresInProgressPolicy: true, summary: error.summary });
                    }
                }
                try {
                    transitionExamApplication(application, action, {
                        actor: req.adminAccount?.email || 'Administrador',
                        waitingRoomDuration: req.body.waitingRoomDuration,
                        adjustmentSeconds: req.body.adjustmentSeconds,
                    });
                } catch (error) {
                    return sendRouteError(error, req, res);
                }
                cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, currentConfig);
                const active = ACTIVE_APPLICATION_STATUSES.has(application.status);
                if (!cls.releasedItems) cls.releasedItems = {};
                cls.releasedItems[examKey] = active;
                cls.activeExamKey = active ? examKey : (cls.activeExamKey === examKey ? null : cls.activeExamKey);
                cls.activeApplicationId = active ? application.id : (cls.activeApplicationId === application.id ? null : cls.activeApplicationId);
                // Encerrada, a aplicação não reabre mais entrega: as cópias das tentativas saem
                // (a gravação aqui já é completa).
                if (!active) dropReopenSnapshots(db.memory, application.id);
                db.save();
                return res.json(_examControlView(matchedAdmin, { success: true, application: withoutSealedToken(application), config: cls.onlineExamConfigs[examKey] }));
            }
            const actionStartsExam = action === 'running' || action === 'waiting';
            const hasPreparedSnapshot = currentConfig.activeHistoryId
                && Array.isArray(currentConfig.versionSnapshots)
                && currentConfig.versionSnapshots.length > 0;
            if (actionStartsExam && !hasPreparedSnapshot) {
                return res.status(400).json({
                    error: 'Prepare a prova online a partir do histórico antes de iniciar pelo Monitor.'
                });
            }
            const previousStatus = currentConfig.status;
            const now = Date.now();
            if (action === 'adjust_waiting' && previousStatus !== 'waiting') {
                return res.status(409).json({ error: 'A prova não está em sala de espera.' });
            }
            currentConfig.status = action === 'adjust_waiting' ? 'waiting' : action;
            // NÃO altera updatedAt em ações de controle. updatedAt é a "versão de CONTEÚDO"
            // da prova; mudá-la ao pausar/iniciar/encerrar faz o aluno ver "O professor
            // atualizou a prova" e recarregar à toa (e pode até bloquear o envio). O status
            // já é propagado pelo próprio campo .status no polling do aluno.

            if (action === 'adjust_waiting') {
                const adjustmentSeconds = Number(req.body.adjustmentSeconds);
                if (!Number.isFinite(adjustmentSeconds)) {
                    return res.status(400).json({ error: 'Ajuste de tempo inválido.' });
                }
                const currentStart = Number(currentConfig.startTime) || now;
                currentConfig.startTime = Math.max(now, currentStart + (adjustmentSeconds * 1000));
                const waitingStartedAt = Number(currentConfig.waitingRoomStartTimestamp) || now;
                currentConfig.waitingRoomStartTimestamp = waitingStartedAt;
                currentConfig.waitingRoomDuration = Math.max(0, Math.ceil((currentConfig.startTime - waitingStartedAt) / 1000));
            } else if (action === 'running') {
                currentConfig.onlineActive = true;
                if (!currentConfig.startTime || previousStatus === 'waiting' || currentConfig.startTime > now) {
                    currentConfig.startTime = now;
                }
                currentConfig.waitingRoomStartTimestamp = null;
                cls.activeExamKey = examKey;
            } else if (action === 'waiting') {
                currentConfig.onlineActive = true;
                cls.activeExamKey = examKey;
                const waitSeconds = Number(req.body.waitingRoomDuration);
                currentConfig.waitingRoomDuration = Number.isFinite(waitSeconds) && waitSeconds >= 0
                    ? waitSeconds
                    : (Number.isFinite(Number(currentConfig.waitingRoomDuration))
                        ? Number(currentConfig.waitingRoomDuration)
                        : DEFAULT_WAITING_ROOM_MINUTES * 60);
                currentConfig.waitingRoomStartTimestamp = now;
                currentConfig.startTime = currentConfig.waitingRoomStartTimestamp + (currentConfig.waitingRoomDuration * 1000);
            } else if (action === 'paused') {
                currentConfig.onlineActive = true;
                cls.activeExamKey = examKey;
            } else if (action === 'finished') {
                currentConfig.onlineActive = false;
                cls.activeExamKey = null;
                currentConfig.waitingRoomStartTimestamp = null;
            } else if (action === 'not_applied' || action === 'prepared') {
                currentConfig.onlineActive = false;
                currentConfig.startTime = null;
                currentConfig.waitingRoomStartTimestamp = null;
                if (cls.activeExamKey === examKey) {
                    cls.activeExamKey = null;
                }
            }

            db.save();
            res.json(_examControlView(matchedAdmin, { success: true, config: currentConfig }));
        });
    });

    // 2. Adiciona ou subtrai minutos de um aluno específico ou de toda a turma
    router.post('/api/admin/adjust-student-time', ADMIN_SCHEMAS.adjustStudentTime, (req, res) => {
        validateAdmin(req, res, (config, currentAdmin) => {
            const { studentClass, courseId, examKey, applicationId, targetEmail, adjustmentMinutes } = req.body;
            const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
            if (!studentClass || !examKey || typeof adjustmentMinutes !== 'number') {
                return res.status(400).json({ error: 'Campos obrigatórios ausentes ou inválidos.' });
            }

            const scopedClass = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
            const application = findExamApplication(db.memory.examApplications, applicationId || scopedClass?.onlineExamConfigs?.[examKey]?.applicationId);
            if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
            // Turma encerrada (B10): o tempo a mais devolve entrega à prova (mexe em nota).
            if (!assertClassOpen(scopedClass, { res, message: CLASS_CLOSED_EXAM_MESSAGE })) return;
            // Tempo extra para um aluno nunca reabre tentativa vencida: ela é entregue (respostas
            // salvas) antes do ajuste. No ajuste da TURMA, quem foi entregue automaticamente no
            // fim do tempo há até 2 min volta para a prova com o tempo extra (reopenDeadlineDeliveries);
            // o professor fica sabendo quantos voltaram e quantos ficaram sem o extra.
            let deliveredAtDeadline = 0;
            let reopened = null;
            if (application) {
                const settled = settleExpiredAttempts(db.memory, {
                    applicationId: application.id,
                    studentEmail: targetEmail ? targetEmail.trim().toLowerCase() : null,
                    graceMs: 0,
                });
                if (targetEmail && settled.finalized.length) {
                    db.save();
                    return res.status(409).json({
                        error: 'O tempo deste aluno já tinha terminado. A tentativa foi entregue automaticamente com as respostas salvas.',
                        attemptFinalized: true,
                    });
                }
                deliveredAtDeadline = settled.finalized.length;
            }

            if (targetEmail) {
                const email = targetEmail.trim().toLowerCase();
                // Aluno que já entregou todas as tentativas: o ajuste não teria efeito nenhum.
                if (application && deliveredWithoutAttemptsLeft(db.memory, application, email)) {
                    return res.status(409).json({
                        error: 'Este aluno já entregou a prova. O tempo extra não tem efeito.',
                        alreadyDelivered: true,
                    });
                }
                const openAttempt = application
                    ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
                    : null;
                const key = openAttempt?.key || examStateKey({ studentEmail: email, examKey: examKey.trim() });
                if (application && !openAttempt) {
                    // Ainda sem tentativa aberta: o ajuste fica na aplicação e entra na
                    // tentativa quando ela for criada (sem estado avulso fora da aplicação).
                    // Com tentativa aberta, ele vale só para ela: antes ia também para a
                    // aplicação e a tentativa seguinte (2+ tentativas) já nascia com o extra.
                    if (!application.studentAdjustments) application.studentAdjustments = {};
                    application.studentAdjustments[email] = Number(application.studentAdjustments[email] || 0) + adjustmentMinutes;
                    // O motivo não se perde: o registro diz que o ajuste vale quando ele começar
                    // (A4, ajuste 1).
                    pushTimeAdjustedLog(application, email, null, adjustmentMinutes, reason, { nextAttempt: true });
                    db.save();
                    return res.json({ success: true, appliesToNextAttempt: true });
                }
                if (!db.memory.studentExamState[key]) {
                    db.memory.studentExamState[key] = {
                        studentEmail: email,
                        examKey: examKey.trim(),
                        answers: {},
                        timerRemaining: null,
                        assignedVersion: 'A',
                        individualTimeAdjustment: 0
                    };
                }
                db.memory.studentExamState[key].individualTimeAdjustment += adjustmentMinutes;
                if (db.memory.studentExamState[key].timerRemaining !== null) {
                    db.memory.studentExamState[key].timerRemaining += (adjustmentMinutes * 60);
                }
                // O ajuste de um aluno com a prova aberta fica no registro do monitoramento
                // (P3-S8, D20: o diálogo do tempo tem motivo opcional).
                if (application && openAttempt) {
                    pushTimeAdjustedLog(application, email, openAttempt.state.attemptId || null, adjustmentMinutes, reason);
                }
            } else {
                const classes = db.memory.classes;
                const cls = findClassByNameAndCourse(classes, studentClass, courseId);
                if (!cls) {
                    return res.status(404).json({ error: 'Turma não encontrada.' });
                }
                if (!cls.onlineExamConfigs) cls.onlineExamConfigs = {};
                if (!cls.onlineExamConfigs[examKey]) {
                    cls.onlineExamConfigs[examKey] = {
                        status: 'not_applied',
                        startTime: null,
                        durationMinutes: DEFAULT_ONLINE_DURATION_MINUTES,
                        globalTimeAdjustment: 0,
                        waitingRoomDuration: DEFAULT_WAITING_ROOM_MINUTES * 60
                    };
                }
                cls.onlineExamConfigs[examKey].globalTimeAdjustment += adjustmentMinutes;
                if (application) {
                    application.globalTimeAdjustment = Number(application.globalTimeAdjustment || 0) + adjustmentMinutes;
                    cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, cls.onlineExamConfigs[examKey]);
                    if (adjustmentMinutes > 0) {
                        reopened = reopenDeadlineDeliveries(db.memory, application, { actor: req.adminAccount?.email || 'Administrador', extraMinutes: adjustmentMinutes });
                    }
                }
            }

            db.save();
            res.json(targetEmail ? { success: true } : classExtraTimeResult(reopened, deliveredAtDeadline));
        });
    });

    // 3. Atribui uma versão específica de prova (A, B, C...) a um aluno em tempo real
    router.post('/api/admin/assign-student-version', ADMIN_SCHEMAS.examStudent, (req, res) => {
        validateAdmin(req, res, () => {
            const { studentEmail, examKey, applicationId, version } = req.body;
            if (!studentEmail || !examKey || !version) {
                return res.status(400).json({ error: 'E-mail, exame e versão são obrigatórios.' });
            }

            const email = studentEmail.trim().toLowerCase();
            const application = findExamApplication(db.memory.examApplications, applicationId);
            if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
            const openAttempt = application
                ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
                : null;
            const key = openAttempt?.key || examStateKey({ studentEmail: email, examKey: examKey.trim() });
            if (application) {
                if (!application.studentVersions) application.studentVersions = {};
                application.studentVersions[email] = version.trim().toUpperCase();
                // Aluno que ainda não entrou: a tentativa nasce com esta versão
                // (createAttemptState lê studentVersions). Antes era gravado aqui um estado
                // avulso sem aplicação, que o sync adotava como tentativa antiga e zerava,
                // sorteando outra versão: a escolha do professor se perdia.
                if (!openAttempt) {
                    db.save();
                    return res.json({ success: true });
                }
                // Tentativa já aberta: a ordem das questões passa a ser a da versão nova
                // (recalculada no próximo sync), não a da versão sorteada antes. No sorteio por
                // aluno (P3-S11, D24) as questões sorteadas ficam: a versão nova só muda a ordem
                // das alternativas.
                if (!openAttempt.state.drawSeed) openAttempt.state.assignedQuestionNumbers = null;
            }
            if (!db.memory.studentExamState[key]) {
                db.memory.studentExamState[key] = {
                    studentEmail: email,
                    examKey: examKey.trim(),
                    answers: {},
                    timerRemaining: null,
                    assignedVersion: 'A',
                    individualTimeAdjustment: 0
                };
            }
            db.memory.studentExamState[key].assignedVersion = version.trim();
            db.memory.studentExamState[key].versionAssigned = true; // trava: o sorteio automático não sobrescreve a escolha manual
            db.save();
            res.json({ success: true });
        });
    });

    // 3.1. Desbloqueia a tela de um aluno travada por perda de foco
    router.post('/api/admin/unlock-student-focus', ADMIN_SCHEMAS.examStudent, (req, res) => {
        validateAdmin(req, res, (config, currentAdmin) => {
            const { studentEmail, studentClass, courseId, examKey, applicationId } = req.body;
            if (!studentEmail || !examKey) {
                return res.status(400).json({ error: 'E-mail do aluno e prova são obrigatórios.' });
            }

            const email = studentEmail.trim().toLowerCase();
            const normalizedExamKey = examKey.trim();
            const scopedClass = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
            const application = findExamApplication(db.memory.examApplications, applicationId || scopedClass?.onlineExamConfigs?.[normalizedExamKey]?.applicationId);
            if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
            const openAttempt = application
                ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
                : null;
            // Com aplicação, só a tentativa aberta do aluno é destravada. Sem tentativa (o
            // aluno já entregou, ou ainda não entrou) não há o que destravar: antes era
            // gravado um estado avulso, que o sync adotava como tentativa nova.
            const key = application
                ? openAttempt?.key || null
                : examStateKey({ studentEmail: email, examKey: normalizedExamKey });
            if (!key || !db.memory.studentExamState[key]) {
                return res.json({ success: true, unchanged: true, state: null });
            }

            db.memory.studentExamState[key].focusLocked = false;
            db.memory.studentExamState[key].focusUnlockedAt = Date.now();
            db.memory.studentExamState[key].focusUnlockedBy = currentAdmin ? currentAdmin.email : null;
            delete db.memory.studentExamState[key].pageExit;

            db.memory.proctoringLogs.push({
                id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 9),
                studentEmail: email,
                studentClass: studentClass ? studentClass.trim() : '',
                courseId: courseId || null,
                examKey: normalizedExamKey,
                applicationId: application?.id || null,
                attemptId: db.memory.studentExamState[key].attemptId || null,
                timestamp: Date.now(),
                eventType: 'focus_unlocked',
                details: `Tela desbloqueada pelo instrutor${currentAdmin && currentAdmin.email ? ` (${currentAdmin.email})` : ''}`
            });

            // Rota quente do Monitor (H1-c, DES-01): o estado destravado e o log novo.
            db.save({ only: ['studentExamState', 'proctoringLogs'] });
            const { localCopyKey, ...unlockedState } = db.memory.studentExamState[key];
            res.json({ success: true, state: unlockedState });
        });
    });

    // 4. Envia mensagem pop-up para a turma ou aluno individual
    router.post('/api/admin/send-broadcast-message', (req, res) => {
        validateAdmin(req, res, () => {
            const { studentClass, courseId, examKey, applicationId, targetEmail, messageText } = req.body;
            if (!studentClass || !messageText) {
                return res.status(400).json({ error: 'Turma e texto da mensagem são obrigatórios.' });
            }

            const message = {
                id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 5),
                studentClass: studentClass.trim(),
                courseId: courseId || null,
                examKey: examKey || null,
                applicationId: applicationId || null,
                targetEmail: targetEmail ? targetEmail.trim().toLowerCase() : null,
                messageText: messageText.trim(),
                timestamp: Date.now(),
                createdAt: new Date().toISOString(),
                senderEmail: (req.adminAccount && req.adminAccount.email) || null,
                acknowledgedBy: [],
                deletedFor: [],
                adminDeleted: false,
                status: 'pending'
            };
            db.memory.broadcastMessages.push(message);

            // Rota quente do Monitor (H1-c, DES-01): só a mensagem nova.
            db.save({ only: ['broadcastMessages'] });
            res.json({ success: true, message });
        });
    });

    router.get('/api/admin/message-history', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const studentClass = (req.query.studentClass || '').trim();
            const courseId = (req.query.courseId || '').trim();
            const examKey = (req.query.examKey || '').trim();
            const applicationId = (req.query.applicationId || '').trim();
            const targetEmail = (req.query.targetEmail || '').trim().toLowerCase();
            // Sem turma no pedido, o professor recebia as mensagens de todas as turmas,
            // inclusive as privadas para um aluno de outra turma.
            const messages = (db.memory.broadcastMessages || [])
                .filter(m => !m.adminDeleted)
                .filter(m => adminCanAccessMessage(matchedAdmin, m))
                .filter(m => !studentClass || String(m.studentClass || '').toLowerCase() === studentClass.toLowerCase())
                .filter(m => !courseId || !m.courseId || String(m.courseId) === courseId)
                .filter(m => !examKey || !m.examKey || String(m.examKey) === examKey)
                .filter(m => !applicationId || m.applicationId === applicationId)
                .filter(m => !targetEmail || !m.targetEmail || String(m.targetEmail).toLowerCase() === targetEmail)
                .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
                // Nome de quem recebeu a mensagem individual (C1 / P4-S3): o histórico do
                // Monitor mostra o aluno pelo nome, e o aluno sem e-mail aparece como 'sem
                // e-mail', nunca pelo endereço interno.
                .map(m => {
                    if (!m.targetEmail) return m;
                    const target = studentIdentity.findStudentByEmail(db.memory, m.targetEmail);
                    const targetName = target ? ((target.nomeSocial && String(target.nomeSocial).trim()) || target.name || '') : '';
                    return { ...m, targetName };
                });
            res.json({ success: true, messages });
        });
    });

    // Apagar do histórico do Monitor: uma mensagem (messageId) ou as de uma turma
    // (studentClass, com curso, prova e aplicação opcionais). Sem nenhum dos dois, o corpo
    // vazio apagava as mensagens de todas as turmas (SEG-11); agora é recusado para todos,
    // inclusive o administrador. O professor nunca apaga mensagem fora das turmas dele.
    router.post('/api/admin/message-history/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const body = req.body || {};
            const text = value => (typeof value === 'string' ? value.trim() : '');
            const messageId = text(body.messageId);
            const studentClass = text(body.studentClass);
            const courseId = text(body.courseId);
            const examKey = text(body.examKey);
            const applicationId = text(body.applicationId);
            if (!messageId && !studentClass) {
                return res.status(400).json({ success: false, error: 'Informe a mensagem ou a turma.', field: 'studentClass' });
            }
            if (messageId) {
                const target = (db.memory.broadcastMessages || []).find(m => m && m.id === messageId);
                if (target && !adminCanAccessMessage(matchedAdmin, target)) {
                    return res.status(403).json({ success: false, error: 'Você não tem acesso a esta mensagem.' });
                }
            }
            let count = 0;
            (db.memory.broadcastMessages || []).forEach(m => {
                if (!m) return;
                const match = messageId
                    ? m.id === messageId
                    : String(m.studentClass || '').toLowerCase() === studentClass.toLowerCase()
                        && (!courseId || !m.courseId || String(m.courseId) === courseId)
                        && (!examKey || !m.examKey || String(m.examKey) === examKey)
                        && (!applicationId || m.applicationId === applicationId)
                        && adminCanAccessMessage(matchedAdmin, m);
                if (match && !m.adminDeleted) {
                    m.adminDeleted = true;
                    m.adminDeletedAt = new Date().toISOString();
                    count++;
                }
            });
            db.save();
            res.json({ success: true, deleted: count });
        });
    });

    router.get('/api/admin/monitor-status/:class/:examKey', (req, res) => {
        validateAdmin(req, res, () => {
            const studentClass = req.params.class.trim();
            const examKey = req.params.examKey.trim();
            const courseId = req.query.courseId;
            const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
                || (db.memory.classes || []).find(c => c.name && c.name.toLowerCase() === studentClass.toLowerCase());
            const currentConfig = (cls && cls.onlineExamConfigs && cls.onlineExamConfigs[examKey]) || {};
            const application = findExamApplication(db.memory.examApplications, req.query.applicationId || currentConfig.applicationId);
            if (req.query.applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
            // Mesma varredura do servidor: tentativa vencida há mais que o atraso normal vira entrega.
            if (application && settleExpiredAttempts(db.memory, { applicationId: application.id }).changed) db.save();
            const monitorNow = Date.now();
            // "Tempo esgotado: entrega automática em instantes" só existe com a aplicação em
            // andamento. Encerrada, quem teve a tentativa desconsiderada aparece assim, de
            // forma estável (inclusive as sobras de versões antigas).
            const applicationActive = !application || ACTIVE_APPLICATION_STATUSES.has(application.status);
            const discardedEmails = applicationActive ? new Set() : discardedAttemptEmails(application);

            // Um único aluno com a turma gravada em formato inesperado não pode derrubar o
            // Monitor de todas as turmas (DES-03): a leitura passa pelo helper normalizado.
            const monitorCourseId = String((cls && cls.courseId) || courseId || '').trim();
            const classStudents = (db.memory.students || []).filter(s => s && s.email && studentInClass(s, studentClass, monitorCourseId));

            const monitorMaxAttempts = normalizeMaxAttempts(application?.maxAttempts ?? currentConfig.maxAttempts);
            const perAttemptTimer = (application?.timerMode || currentConfig.timerMode) === 'per_attempt';

            // Entregas, logs de foco, tentativas e teclas lidos uma vez só e agrupados por
            // e-mail (DES-04), DEPOIS da varredura dos prazos acima. Antes cada aluno percorria
            // o histórico inteiro da escola.
            const activity = collectMonitorActivity(db.memory, { application, examKey, keystrokes: db.keystrokes });

            // Segunda chamada e lista escolhida (P3-S7): só quem está na lista aparece (quem
            // não está não é "ausente"); quem já tem tentativa ou entrega nela aparece sempre.
            const students = application && Array.isArray(application.participants)
                ? classStudents.filter(s => {
                    const email = s.email.toLowerCase();
                    return applicationParticipant(application, email)
                        || (activity.attemptsByEmail.get(email) || []).length > 0
                        || (activity.deliveriesByEmail.get(email) || []).length > 0;
                })
                : classStudents;

            const sharedIpEntries = [];
            const monitorList = students.map(s => {
                const email = s.email.toLowerCase();
                const openAttempt = application
                    ? openAttemptFromEntries(activity.attemptsByEmail.get(email))
                    : null;
                // Com aplicação, a linha lê só as tentativas dela: o estado avulso da interface
                // antiga (sem aplicação) vale apenas quando a prova não tem aplicação.
                const stateKey = openAttempt?.key || (application ? null : examStateKey({ studentEmail: email, examKey }));
                const state = openAttempt?.state || (stateKey ? db.memory.studentExamState[stateKey] : null) || {
                    answers: {},
                    timerRemaining: null,
                    // Versão escolhida no Monitor para quem ainda não entrou (a tentativa nasce com ela).
                    assignedVersion: application?.studentVersions?.[email] || 'A',
                    individualTimeAdjustment: 0
                };

                const session = studentSessionByEmail(db.memory, email);
                const isOnline = isStudentSessionOnline(session);

                // Entregas do aluno nesta aplicação; a mais recente é a que o professor vê
                // quando ele não está fazendo outra tentativa.
                const deliveries = activity.deliveriesByEmail.get(email) || [];
                const latestDelivery = deliveries[0];
                // Tentativa ATUAL (maxAttempts > 1): quem entregou a tentativa 1 e já começou a
                // 2 aparece com a 2 (situação, progresso, tempo e trava), não como "Finalizou".
                const attemptInProgress = !!(openAttempt && Number(openAttempt.state.startedAt) > 0);
                // Começou uma tentativa nesta aplicação (a atual ou uma já entregue): é o que o
                // cartão "Iniciaram" conta (quem só está com o portal aberto não entra).
                const attemptStarted = attemptInProgress || deliveries.length > 0
                    || (!application && Number(state.startedAt) > 0);
                const submission = attemptInProgress ? null : latestDelivery;
                const timing = application && state.startedAt && !submission
                    ? attemptOverdueMs(state, application, monitorNow)
                    : null;
                const deliveredAttempts = deliveries.filter(sub => sub.resultStatus !== 'invalidated').length;
                const attemptNumber = submission
                    ? (Number(submission.attemptNumber) || deliveredAttempts || 1)
                    : (Number(state.attemptNumber) || (openAttempt ? deliveredAttempts + 1 : null));

                const studentLogs = activity.logsByEmail.get(email) || [];
                // "Saiu da aba" e o histórico curto do foco são da tentativa atual quando o
                // aluno está em outra tentativa (os eventos das anteriores ficam na lista completa).
                const currentAttemptLogs = attemptInProgress && state.attemptId
                    ? studentLogs.filter(l => !l.attemptId || l.attemptId === state.attemptId)
                    : studentLogs;

                // Teclas pelos contadores do histórico de digitação (db.keystrokes.statsEntries),
                // sem percorrer as teclas: aluno e prova e, com aplicação, só as dela.
                const keystrokeStats = activity.keystrokesByEmail.get(monitorKeystrokeEmail(email));
                const keystrokeCount = keystrokeStats ? keystrokeStats.count : 0;
                const suspiciousCount = keystrokeStats ? keystrokeStats.suspicious : 0;
                const lastKeystrokeAt = keystrokeCount ? keystrokeStats.lastAt : null;

                let status = 'absent';
                if (submission) {
                    status = 'finished';
                } else if (discardedEmails.has(email)) {
                    status = 'discarded';
                } else if (applicationActive && timing && timing.overdueMs !== null && timing.overdueMs >= 0) {
                    // Prazo esgotado: a entrega automática chega em instantes (navegador ou servidor).
                    status = 'time_over';
                } else if (state.focusLocked === true) {
                    status = 'focus_locked';
                } else if (isOnline) {
                    const sortedLogs = [...currentAttemptLogs].sort((a, b) => b.timestamp - a.timestamp);
                    const lastLog = sortedLogs[0];
                    if (lastLog && ['tab_blur', 'exam_left'].includes(lastLog.eventType)) {
                        status = 'blur';
                    } else {
                        status = 'online';
                    }
                }
                let progress = '0/0';
                const evaluation = db.memory.evaluations[examKey];
                if (evaluation && evaluation.questions) {
                    const snapshotCount = Array.isArray(currentConfig.versionSnapshots) && currentConfig.versionSnapshots[0] && Array.isArray(currentConfig.versionSnapshots[0].questions)
                        ? currentConfig.versionSnapshots[0].questions.length
                        : 0;
                    // Sorteio por aluno (P3-S11): o total é o da tentativa dele.
                    const drawnCount = state.drawSeed && Array.isArray(state.assignedQuestionNumbers) ? state.assignedQuestionNumbers.length : 0;
                    const totalQuestions = drawnCount || Number(currentConfig.questionCount) || snapshotCount || evaluation.questions.length;
                    // Entregue: quantas questões o aluno de fato respondeu (a entrega do fim do
                    // tempo pode ter menos respostas que questões).
                    const answeredQuestions = submission
                        ? (Number.isFinite(Number(submission.answeredCount)) && submission.answeredCount !== null
                            ? Number(submission.answeredCount)
                            : (Array.isArray(submission.gradedAnswers)
                                ? submission.gradedAnswers.filter(isAnswered).length
                                : 0))
                        : Object.keys(state.answers || {}).length;
                    const questionsInAttempt = submission ? (Number(submission.totalCount) || totalQuestions) : totalQuestions;
                    progress = `${answeredQuestions}/${questionsInAttempt}`;
                }

                let timerRemaining = state.timerRemaining;
                if (timing && timing.deadlineAt !== null) {
                    // Prazo efetivo: durante a pausa da aplicação o tempo fica congelado.
                    timerRemaining = Math.max(0, Math.ceil((timing.deadlineAt - monitorNow) / 1000));
                } else if (status !== 'finished' && Number(state.deadlineAt) > 0) {
                    timerRemaining = Math.max(0, Math.ceil((Number(state.deadlineAt) - Date.now()) / 1000));
                } else if (
                    timerRemaining === null
                    && status !== 'finished'
                    && currentConfig.onlineActive === true
                    && currentConfig.startTime
                    && Number(currentConfig.durationMinutes) > 0
                ) {
                    if (application) {
                        // Cronômetro coletivo de quem ainda não começou: o tempo que a tentativa
                        // dele recebe ao começar agora (a mesma conta do servidor, com o "+N min"
                        // que espera por ele e o tempo de acessibilidade), congelado durante a
                        // pausa. Antes contava desde o início sem as pausas: com a aplicação
                        // pausada, só esse aluno aparecia com o tempo correndo.
                        const { deadlineAt } = attemptOverdueMs({
                            // Na sala de espera, a duração inteira (o início ainda não chegou).
                            startedAt: Math.min(Number(application.startsAt) || Number(currentConfig.startTime), monitorNow),
                            individualTimeAdjustment: openAttempt
                                ? Number(state.individualTimeAdjustment || 0)
                                : Number(application.studentAdjustments?.[email] || 0),
                            accessibilityExtraMinutes: accessibilityExtraMinutes(email, application.durationMinutes),
                        }, application, monitorNow);
                        timerRemaining = deadlineAt == null ? null : Math.max(0, Math.ceil((deadlineAt - monitorNow) / 1000));
                    } else {
                        const elapsedSeconds = Math.max(0, Math.floor((Date.now() - Number(currentConfig.startTime)) / 1000));
                        const totalSeconds = (Number(currentConfig.durationMinutes) * 60)
                            + (Number(currentConfig.globalTimeAdjustment || 0) * 60)
                            + (Number(state.individualTimeAdjustment || 0) * 60);
                        timerRemaining = Math.max(0, totalSeconds - elapsedSeconds);
                    }
                }
                // Cronômetro por aluno: quem ainda não começou não tem tempo correndo. Antes
                // aparecia o tempo contado desde a abertura da aplicação, que entrava em "Menor
                // tempo restante" e chegava a 0:00 com alunos que ainda teriam o tempo inteiro.
                if (perAttemptTimer && status !== 'finished' && !(Number(state.startedAt) > 0)) timerRemaining = null;

                // Outro login e troca de IP na tentativa (P3-S13, D28): os selos da linha.
                const sessionEvents = sessionEventsSummary(currentAttemptLogs);
                // Quem entra na conta do IP repetido (D29): começou a prova e está nela agora.
                if (session && session.ip && attemptStarted && (attemptInProgress || isOnline)) {
                    sharedIpEntries.push({ email: s.email, name: s.name || '', ip: session.ip });
                }

                return {
                    email: s.email,
                    name: s.name,
                    ip: session ? session.ip : '',
                    // "Entrou de outro aparelho às 10:42" e "Mudou de IP" (registros da tentativa).
                    sessionReplacedAt: sessionEvents.sessionReplacedAt,
                    sessionReplacedCount: sessionEvents.sessionReplacedCount,
                    ipChangedAt: sessionEvents.ipChangedAt,
                    ipChangeCount: sessionEvents.ipChangeCount,
                    // IP e navegador de antes e de agora do mais recente de cada um (selo da linha).
                    lastSessionReplaced: sessionEvents.lastSessionReplaced,
                    lastIpChange: sessionEvents.lastIpChange,
                    status,
                    // Tentativa que a linha mostra ("tentativa N de M") e o limite do aluno (o da
                    // aplicação mais as tentativas extras dele, D16).
                    attemptNumber,
                    maxAttempts: application ? effectiveMaxAttempts(application, email, currentConfig.maxAttempts) : monitorMaxAttempts,
                    // Cadastro desligado (ou bloqueado): o Monitor não oferece tentativa extra.
                    activeStudent: activeStudent(s),
                    deliveredAttempts,
                    attemptInProgress,
                    attemptStarted,
                    assignedVersion: (submission && submission.assignedVersion) || state.assignedVersion,
                    timerRemaining,
                    progress,
                    focusLocked: state.focusLocked === true,
                    focusLockedAt: state.focusLockedAt || null,
                    focusLockReason: state.focusLockReason || '',
                    applicationId: application?.id || null,
                    attemptId: (submission ? submission.attemptId : state.attemptId) || state.attemptId || null,
                    submissionSource: submission?.submissionSource || null,
                    // Entregue pelo fechamento da agenda (P3-S12), não pelo professor.
                    finishedBySchedule: submission?.finishedBySchedule === true,
                    lateBySeconds: Number(submission?.lateBySeconds || 0),
                    focusLockedAtDeadline: submission?.focusLockedAtDeadline === true,
                    // Motivo da trava no fim do tempo ('session_replaced': outro aparelho, P3-S13).
                    focusLockedAtDeadlineReason: submission?.focusLockedAtDeadline === true ? String(submission.focusLockReason || '') : '',
                    recoveredAfterFinish: submission?.recoveredAfterFinish === true,
                    // Reaberta pelo "+N min" da turma depois da entrega do fim do tempo (tentativa
                    // em andamento ou a entrega que veio dela) e entrega do fim do tempo que voltou
                    // porque o tempo extra foi desconsiderado no encerramento.
                    reopenedAt: submission
                        ? (submission.reopenedAt || null)
                        : (Number(state.reopenedAt) > 0 ? new Date(Number(state.reopenedAt)).toISOString() : null),
                    restoredAfterDiscard: !!submission?.restoredAfterDiscard,
                    // Ações por aluno do Monitor (P3-S8): a reabertura foi do professor (e não do
                    // "+N min" da turma), e a entrega mostrada pode voltar para a prova (a rota
                    // attempt-action confere de novo, inclusive o tempo que faltava).
                    reopenedByInstructor: submission
                        ? (Array.isArray(submission.reopenedFrom) && submission.reopenedFrom.length > 0 && submission.reopenedFrom[submission.reopenedFrom.length - 1]?.byInstructor === true)
                        : state.reopenedByInstructor === true,
                    canReopen: !!(application && applicationActive && submission
                        && submission.gradePublished !== true
                        && !integrityDecision(submission)
                        && !['archived', 'invalidated'].includes(submission.resultStatus)
                        && submission.reopenableState && submission.reopenableState.startedAt),
                    // Anulação por integridade (P3-S4a): a decisão da entrega mostrada ('zero',
                    // 'desconsiderar' ou null) e o que o menu do aluno oferece (anular a prova em
                    // andamento ou a última entrega; desfazer quando alguma entrega está anulada).
                    integrity: submission ? integrityDecision(submission) : null,
                    canInvalidate: !!(application && application.status !== 'cancelled'
                        && (attemptInProgress || (latestDelivery && !integrityDecision(latestDelivery)))),
                    canUndoInvalidation: !!(application && deliveries.some(delivery => integrityDecision(delivery))),
                    // Aparelho sem tela cheia (iPhone): a prova abriu sem exigi-la (UXA-02).
                    fullscreenUnsupported: currentAttemptLogs.some(log => log.eventType === 'fullscreen_unsupported'),
                    // Só os últimos eventos de foco (a linha mostra os 2 últimos); o histórico
                    // completo vem com a digitação ao vivo (exam-keystrokes, `logs`). logCount
                    // diz quantos há. O status 'blur' e o fullscreenUnsupported acima já foram
                    // calculados sobre a lista completa.
                    logs: studentLogs.slice(-MONITOR_ROW_LOG_LIMIT),
                    logCount: studentLogs.length,
                    keystrokeCount,
                    suspiciousCount,
                    lastKeystrokeAt
                };
            });

            // IP repetido (D29): "mesmo IP de Fulano" só com 2 ou 3 alunos no mesmo IP e pelo
            // menos 5 IPs diferentes; com quase todos num IP só (NAT, proxy), nada é destacado e
            // cada linha leva networkSharedIp para o Monitor avisar uma vez.
            const sharedIp = sharedIpSummary(sharedIpEntries);
            monitorList.forEach(row => {
                row.sameIpAs = sharedIp.sameIpAs.get(String(row.email || '').toLowerCase()) || [];
                row.networkSharedIp = sharedIp.networkSharedIp;
            });

            res.json(monitorList);
        });
    });

    // 5b. Retorna a prova corrente de UM aluno com respostas + gabarito (correção ao vivo).
    // Funciona tanto para prova em andamento (state.answers) quanto finalizada (submission.gradedAnswers).
    router.get('/api/admin/monitor-review/:class/:examKey', (req, res) => {
        validateAdmin(req, res, () => {
            const studentClass = req.params.class.trim();
            const examKey = req.params.examKey.trim();
            const courseId = req.query.courseId;
            const studentEmail = String(req.query.studentEmail || '').trim().toLowerCase();
            // A revisão mostra as respostas do aluno com o gabarito e o acerto de cada questão:
            // é nota. Quem acompanha a prova sem ler nota (Professor auxiliar, page.monitor sem
            // page.results nem reports.view) recebe 403 grades_hidden; a lista do Monitor
            // (monitor-status) continua com ele.
            if (!canReadStudentGrades(req.adminAccount)) {
                return res.status(403).json({ code: 'grades_hidden', error: 'Sua conta acompanha a prova, mas não vê as respostas corrigidas, o gabarito nem a nota do aluno.' });
            }
            if (!studentEmail) return res.status(400).json({ error: 'studentEmail é obrigatório.' });

            const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
                || (db.memory.classes || []).find(c => c.name && c.name.toLowerCase() === studentClass.toLowerCase());
            const currentConfig = (cls && cls.onlineExamConfigs && cls.onlineExamConfigs[examKey]) || {};
            const application = findExamApplication(db.memory.examApplications, req.query.applicationId || currentConfig.applicationId);
            if (req.query.applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });

            const student = db.memory.students.find(s => s.email && s.email.toLowerCase() === studentEmail);
            if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
            // Escopo do professor: além da turma da URL, o aluno pedido precisa estar nas turmas dele.
            if (!adminCanAccessStudent(req.adminAccount, student) || (cls && !adminCanAccessClass(req.adminAccount, cls.name, cls.courseId))) {
                return res.status(403).json({ error: outOfScopeMessage(req.adminAccount, 'O aluno solicitado') });
            }

            const openAttempt = application
                ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail })
                : null;
            const stateKey = openAttempt?.key || (application ? null : examStateKey({ studentEmail, examKey }));
            const state = openAttempt?.state || (stateKey ? db.memory.studentExamState[stateKey] : null) || { answers: {}, assignedVersion: 'A' };

            // Mesma tentativa da linha do Monitor: a que está em andamento (tentativa 2 depois
            // de entregar a 1) ou, sem ela, a entrega mais recente nesta aplicação.
            const submission = openAttempt && Number(openAttempt.state.startedAt) > 0
                ? null
                : db.memory.submissions.filter(sub =>
                    (sub.studentEmail ? sub.studentEmail.toLowerCase() : ((sub.student && sub.student.email) ? sub.student.email.toLowerCase() : '')) === studentEmail &&
                    sub.examKey && sub.examKey.toLowerCase() === examKey.toLowerCase() &&
                    (application ? sub.applicationId === application.id : true)
                ).sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0];

            const assignedVersion = String((submission && submission.assignedVersion) || state.assignedVersion || 'A').toUpperCase();

            // Prova em andamento: usa o MESMO motor da nota final (questões atribuídas,
            // anulações e substituições), para que "certa/errada" aqui bata com a correção.
            const liveGrade = !submission
                ? gradeAttempt({ application, onlineConfig: currentConfig, state, evaluation: db.memory.evaluations?.[examKey], answers: state.answers || {} })
                : null;

            // Resolve o snapshot da versão do aluno (questões + alternativas).
            const versionSnapshots = Array.isArray(currentConfig.versionSnapshots) ? currentConfig.versionSnapshots : [];
            let snapshot = null;
            if (submission && submission.examSnapshot && Array.isArray(submission.examSnapshot.questions)) {
                snapshot = submission.examSnapshot;
            } else if (liveGrade && liveGrade.examSnapshot && Array.isArray(liveGrade.examSnapshot.questions) && liveGrade.examSnapshot.questions.length) {
                snapshot = liveGrade.examSnapshot;
            } else {
                snapshot = versionSnapshots.find(s => String(s.version || 'A').toUpperCase() === assignedVersion) || versionSnapshots[0] || null;
            }
            let questions = snapshot && Array.isArray(snapshot.questions) ? snapshot.questions : [];
            // Sorteio por aluno (P3-S11): quem ainda não abriu a prova não sorteou; a revisão não
            // mostra o pool inteiro como se fosse a prova dele.
            const drawPending = !submission && isPerStudentDraw(application) && !state.drawSeed;
            if (drawPending) questions = [];

            // Fallback: prova finalizada sem snapshot — sintetiza a partir das respostas corrigidas.
            if (questions.length === 0 && submission && Array.isArray(submission.gradedAnswers)) {
                questions = submission.gradedAnswers.map(a => ({
                    originalNumber: a.questionNumber, number: a.questionNumber,
                    text: `Questão ${a.questionNumber}`, alternatives: []
                }));
            }

            const gradedByNumber = new Map(
                (submission ? (submission.gradedAnswers || []) : (liveGrade ? liveGrade.gradedAnswers : []))
                    .map(a => [Number(a.questionNumber), a])
            );
            const answers = state.answers || {};
            // Tentativa (ou entrega) que diz quais letras o aluno viu na tela (AVA-05). Quem
            // ainda não abriu a prova vai vê-la com as letras da posição.
            const labelsRecord = submission || (state.attemptId || state.startedAt
                ? { ...state, alternativeLabels: state.alternativeLabels || 'original' }
                : { alternativeLabels: application ? 'position' : 'original' });

            const reviewQuestions = questions.map((question, index) => {
                const questionNumber = Number(question.originalNumber || question.number || index + 1);
                let studentChoice = null;
                let correctAnswer = null;
                let isCorrect = false;

                const graded = gradedByNumber.get(questionNumber);
                if (graded) {
                    studentChoice = graded.studentChoice ? String(graded.studentChoice).toUpperCase() : null;
                    correctAnswer = graded.correctAnswer ? String(graded.correctAnswer).toUpperCase() : null;
                    isCorrect = graded.isCorrect === true;
                } else if (submission) {
                    // Gabarito pela mesma regra da correção (examGrading.correctAnswerFor).
                    correctAnswer = correctAnswerFor(question) || null;
                } else {
                    const rawChoice = answers[question.number] != null ? answers[question.number]
                        : (answers[questionNumber] != null ? answers[questionNumber] : null);
                    studentChoice = typeof rawChoice === 'string' && rawChoice ? rawChoice.toUpperCase() : null;
                    correctAnswer = correctAnswerFor(question) || null;
                    isCorrect = !!studentChoice && studentChoice === correctAnswer;
                }

                const rawAlternatives = Array.isArray(question.alternatives)
                    ? question.alternatives
                    : Object.entries(question.alternatives || {}).map(([letter, text]) => ({ letter, text }));

                return {
                    position: index + 1,
                    questionNumber,
                    text: question.questionText || question.text || `Questão ${questionNumber}`,
                    studentChoice,
                    correctAnswer,
                    // Letras como o aluno viu (AVA-05); studentChoice/correctAnswer são as originais.
                    studentChoiceSeen: seenLetterFor(labelsRecord, { alternatives: rawAlternatives }, studentChoice),
                    correctAnswerSeen: seenLetterFor(labelsRecord, { alternatives: rawAlternatives }, correctAnswer),
                    isCorrect,
                    annulled: !!(graded && graded.annulled),
                    annulmentMode: (graded && graded.annulmentMode) || null,
                    // Tipos da fase 3 (P3-S1): várias corretas e resposta digitada contam como respondidas.
                    answered: graded ? isAnswered(graded) : !!studentChoice,
                    ...reviewAnswerFields(labelsRecord, question, graded || (studentChoice ? { studentChoice } : null), rawAlternatives),
                    alternatives: rawAlternatives.map((alternative, alternativeIndex) => {
                        const canonicalLetter = String(alternative.letter || String.fromCharCode(65 + alternativeIndex)).toUpperCase();
                        return {
                            // letter: a que o aluno viu na tela; canonicalLetter: a original (gabarito).
                            letter: seenAlternativeLetter(labelsRecord, alternative, alternativeIndex),
                            canonicalLetter,
                            text: alternative.text ?? alternative.label ?? String(alternative),
                            selectedByStudent: canonicalLetter === studentChoice
                                || !!(graded && Array.isArray(graded.studentChoices) && graded.studentChoices.map(letter => String(letter).toUpperCase()).includes(canonicalLetter)),
                            correct: alternativeIsCorrect(canonicalLetter, correctAnswer, graded, alternative),
                        };
                    }),
                };
            });

            const answeredCount = reviewQuestions.filter(q => q.answered).length;
            const correctCount = reviewQuestions.filter(q => q.isCorrect).length;
            // Sorteio por aluno (P3-S11): as questões da tentativa dele.
            const totalCount = drawPending
                ? (Number(application.sorteio.total) || 0)
                : ((state.drawSeed ? reviewQuestions.length : 0) || Number(currentConfig.questionCount) || reviewQuestions.length);
            // Quem já iniciou a tentativa (startedAt) está "em andamento" mesmo sem resposta.
            const status = submission ? 'finished' : ((answeredCount > 0 || state.startedAt) ? 'in_progress' : 'not_started');

            res.json({
                success: true,
                studentName: student.name,
                studentEmail: student.email,
                assignedVersion,
                alternativeLabels: alternativeLabelsMode(labelsRecord),
                examCode: (submission && submission.examSnapshot && submission.examSnapshot.examCode) || (snapshot && snapshot.examCode) || null,
                status,
                answeredCount,
                correctCount,
                totalCount,
                hasSnapshot: !!(snapshot && Array.isArray(snapshot.questions) && snapshot.questions.length > 0),
                ...(drawPending ? { drawPending: true } : {}),
                questions: reviewQuestions,
            });
        });
    });

    return router;
}

module.exports = { createAdminLiveExamRouter };
