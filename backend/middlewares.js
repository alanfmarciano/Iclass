const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./database.js');
const {
    isProfessorAccount,
    canAccessAdminPermission,
    resolveAdminApiPermission,
    resolveAdminApiExtraPermission,
    trimAdminPath,
    canonicalAdminPath,
} = require('./utils/adminPermissions.js');
const { isFullAdmin, accountScopeKind, readOnlyRefusal, outOfScopeMessage } = require('./utils/adminRoles.js');
const { SERVER_INSTANCE_ID } = require('./utils/sessionConfig.js');
const { effectiveStructure } = require('./utils/classContent.js');
const { DATA_DIR } = require('./runtimePaths.js');
const { computeAttemptDeadline } = require('./utils/examDeadline.js');
const { listExamApplications } = require('./utils/examApplications.js');
const { keystrokeModeOf } = require('./utils/keystrokePolicy.js');
const { examFamilyIndex } = require('./utils/examFamily.js');
const { ensureAttemptDraw, isPerStudentDraw } = require('./utils/examDraw.js');
const { answerIdScope, studentAlternatives, submissionWithSeenLetters } = require('./utils/examAnswerIds.js');
const { integrityDecision, isAwaitingCorrection } = require('./utils/submissionAttempts.js');
const { reviewRequestsForStudent } = require('./utils/examReviewRequests.js');
const { answerKeyText } = require('./utils/examScoring.js');
const { recordBackupAudit, isBackupRestoreRequest } = require('./utils/backupAudit.js');
const { installProfessorResponseRedaction } = require('./utils/studentPrivacy.js');
const { logError } = require('./utils/errorLog.js');
const { DB_WRITE_ERROR_MESSAGE } = require('./utils/dbWriter.js');
const { bindToRequestContext, noteRequestWriteFailure } = require('./utils/persistenceContext.js');
const {
    PREVIEW_READ_ONLY,
    isPreviewReadRequest,
    previewToken,
    resolvePreviewSession,
    sendPreviewEnded,
} = require('./utils/previewAccess.js');
const { findGroup, groupReleasedItemsFor } = require('./utils/classGroups.js');
const { findConversation } = require('./utils/conversations.js');
const {
    findStudentSession,
    studentSessionByEmail,
    sessionMatchesToken,
    hasSessionCredential,
    revokeStudentSession,
    checkAdminSessionToken,
    createAdminSession,
    revokeAdminSession,
    touchSession,
    isUserActivityRequest,
    sessionAbsoluteTtlMs,
    sessionPredatesRevocation,
    revokedSessionReason,
} = require('./utils/authSessions.js');
const {
    STUDENT_PASSWORD_CHANGE_PATHS,
    adminPasswordChangeState,
    isStudentExamSessionPath,
    passwordChangeRequiredBody,
    studentHasOpenAttempt,
    studentPasswordChangeState,
} = require('./utils/passwordChange.js');

// Caminhos dos arquivos de banco de dados locais
const DB_STUDENTS_FILE = path.join(DATA_DIR, 'db_students.json');
const DB_SUBMISSIONS_FILE = path.join(DATA_DIR, 'db_submissions.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const DB_CLASSES_FILE = path.join(DATA_DIR, 'db_classes.json');
const DB_ADMINS_FILE = path.join(DATA_DIR, 'db_admins.json');

// Os endereços da rede local saíram daqui (o detectIP lia os adaptadores uma vez só, ao
// subir): agora são relidos a cada pedido em utils/networkAddresses.js (H6a, OPS-10).

function normalizeIp(ip) {
    if (!ip) return '';
    if (ip.startsWith('::ffff:')) {
        return ip.substring(7);
    }
    if (ip === '::1') {
        return '127.0.0.1';
    }
    return ip;
}

// Respostas de sessão derrubada (contrato das respostas de estado: 401
// { sessionRevoked: true, reason }). reason: 'expired' (sem sessão para o token, inclusive
// a que não voltou depois de um reinício, ou fora do prazo absoluto), 'replaced' (a conta
// entrou em outro aparelho), 'account_missing' (conta apagada), 'account_inactive' (aluno
// bloqueado ou inativo, com 403) e 'missing' (pedido sem token nenhum).
function sendSessionRevoked(res, status, error, reason) {
    return res.status(status).json({ error, sessionRevoked: true, reason });
}

// Sessão que um 401/403 acabou de tirar da memória (vencida, conta apagada ou bloqueada):
// sai também da tabela auth_sessions (H3a-2) antes da resposta; sem isso ela voltava no
// boot seguinte e, com a conta desbloqueada ou recriada com o mesmo e-mail, o token antigo
// entrava de novo. Falha de gravação não troca o 401 por 503: o motor regrava sozinho, e a
// retomada do boot descarta a sessão de conta apagada ou bloqueada (restoreSessions).
function persistSessionRevocation(removed) {
    if (removed) db.save().catch(() => {});
}

// Sessão encerrada há pouco por uma ação (H5b; contrato das respostas de estado: 401
// { sessionRevoked: true, reason }): o pedido seguinte do token antigo diz o motivo, em vez
// do "sessão expirada" genérico. utils/authSessions.js guarda o motivo (revokedSessionReason).
const REVOKED_SESSION_MESSAGES = Object.freeze({
    logout: 'Esta sessão foi encerrada pelo botão Sair. Faça login novamente.',
    password_reset: 'A senha desta conta foi redefinida pelo professor. Entre de novo com a senha nova.',
    password_changed: 'A senha desta conta foi trocada em outro aparelho. Entre de novo com a senha nova.',
    replaced: 'Sessão encerrada porque a conta foi acessada em outro dispositivo. Faça login novamente.',
    // "Sair dos outros aparelhos" em Minha conta do instrutor (UXI-07).
    ended_elsewhere: 'Esta sessão foi encerrada pela própria conta em outro aparelho ("Sair dos outros aparelhos"). Faça login novamente.',
});
// Sessão do painel (instrutor): a senha é redefinida pelo administrador, não pelo
// professor (UXI-07, POST /api/admin/accounts/reset-password).
const REVOKED_INSTRUCTOR_SESSION_MESSAGES = Object.freeze({
    password_reset: 'A senha desta conta foi redefinida pelo administrador. Entre de novo com a senha nova.',
});

function revokedSessionBody(token, { instructor = false } = {}) {
    const reason = typeof token === 'string' && token ? revokedSessionReason(token) : null;
    if (!reason || !REVOKED_SESSION_MESSAGES[reason]) return null;
    const error = (instructor && REVOKED_INSTRUCTOR_SESSION_MESSAGES[reason]) || REVOKED_SESSION_MESSAGES[reason];
    return { error, sessionRevoked: true, reason };
}

// Pré-visualização como aluno (P5-S6a): a prévia deste pedido, conferida sem efeito
// colateral (utils/previewAccess.js), ou { ok: false, reason }.
function checkPreviewToken(raw, now = Date.now()) {
    return resolvePreviewSession(db.memory, raw, { now, canAccessClass: adminCanAccessClass });
}

// Pedido do portal com x-preview-session: monta o aluno virtual da turma (D19 do P5) sem
// tocar em nada (sem presença, touchSession, IP ou troca de senha). Fora da lista branca,
// 403 preview_read_only, também quando o router não passou pelo previewSessionGuard.
function validatePreviewSession(req, res, next, token) {
    if (!isPreviewReadRequest(req)) return res.status(403).json({ ...PREVIEW_READ_ONLY });
    const preview = checkPreviewToken(token);
    if (!preview.ok) return sendPreviewEnded(res, preview.reason);
    const student = preview.student;
    const claimed = [
        req.body && req.body.email,
        req.body && req.body.student && req.body.student.email,
        req.query && req.query.email,
    ].filter(Boolean).map(value => String(value).trim().toLowerCase());
    if (claimed.some(value => value !== student.email)) {
        return res.status(403).json({ error: 'A identidade informada não corresponde à sessão autenticada.' });
    }
    req.preview = true;
    req.previewSession = {
        id: preview.session.id,
        courseId: preview.cls.courseId,
        studentClass: preview.cls.name,
        groupId: preview.session.groupId || null,
        adminEmail: preview.session.adminEmail,
    };
    req.auth = { role: 'student', email: student.email, student, preview: true };
    req.studentEmail = student.email;
    req.studentAccount = student;
    req.studentSession = null;
    req.studentPasswordChange = { required: false };
    req.studentSessionToken = null;
    return next();
}

function validateStudentSession(req, res, next) {
    // Pré-visualização: o cabeçalho x-preview-session vale mais que o token de aluno.
    const previewHeader = previewToken(req);
    if (previewHeader) return validatePreviewSession(req, res, next, previewHeader);

    const claimedEmails = [
        req.body && req.body.email,
        req.body && req.body.student && req.body.student.email,
        req.query && req.query.email,
    ].filter(Boolean).map(value => String(value).trim().toLowerCase());
    const distinctClaims = [...new Set(claimedEmails)];
    if (distinctClaims.length > 1) {
        return res.status(403).json({ error: 'A identidade informada não corresponde à sessão autenticada.' });
    }

    // O token vem do cabeçalho (ou do corpo, no beacon de saída). Na URL (?sessionToken=)
    // não vale mais (H5b, SEG-16): o endereço vai para o histórico e para os registros.
    const providedToken = req.headers['x-session-token']
        || (req.body && req.body.sessionToken);
    let normalizedEmail = distinctClaims[0] || '';
    // A sessão é procurada pelo hash do token (utils/authSessions.js); o token cru só
    // existe no navegador.
    const tokenMatch = typeof providedToken === 'string' ? findStudentSession(db.memory, providedToken) : null;
    // Token de uma sessão que acabou por uma ação (Sair, "Redefinir senha"): o 401 diz o
    // motivo, também quando o aluno já entrou de novo em outro aparelho.
    const revokedBody = !tokenMatch ? revokedSessionBody(providedToken) : null;
    if (revokedBody) return res.status(401).json(revokedBody);
    if (normalizedEmail && tokenMatch && tokenMatch.email !== normalizedEmail) {
        return res.status(403).json({ error: 'A identidade informada não corresponde à sessão autenticada.' });
    }
    if (!normalizedEmail && tokenMatch) {
        normalizedEmail = tokenMatch.email;
    }
    if (!normalizedEmail) {
        // Token que o servidor não conhece (sessão vencida ou que não voltou depois de um
        // reinício) numa rota sem e-mail na query nem no corpo (GET /api/student/enrollments):
        // é sessão encerrada, não pedido malformado. Antes respondia 400 "E-mail do estudante
        // é obrigatório." e o portal não levava o aluno ao login. O token substituído por um
        // login novo já saiu acima, com 'replaced' (revokedSessionBody).
        if (typeof providedToken === 'string' && providedToken) {
            return sendSessionRevoked(res, 401, 'Sessão expirada ou não autenticada. Por favor, faça login novamente.', 'expired');
        }
        return res.status(400).json({ error: 'E-mail do estudante é obrigatório.' });
    }
    // Só a sessão gravada com esse e-mail (chave própria): '__proto__' ou 'constructor'
    // devolviam o valor herdado de Object.prototype.
    const session = studentSessionByEmail(db.memory, normalizedEmail);
    
    if (!session) {
        return sendSessionRevoked(res, 401, 'Sessão expirada ou não autenticada. Por favor, faça login novamente.', 'expired');
    }
    
    if (!hasSessionCredential(session)) {
        // Só presença (semente do TEST_MODE), que não é gravada em auth_sessions.
        revokeStudentSession(db.memory, normalizedEmail);
        return sendSessionRevoked(res, 401, 'Sessão expirada. Faça login novamente.', 'expired');
    }

    const clientIp = normalizeIp(req.ip || req.socket.remoteAddress);
    const sessionIp = normalizeIp(session.ip);
    
    // Sessão única: exige que a requisição apresente o token da sessão gravada. Um novo
    // login gera token novo e invalida o dispositivo antigo.
    if (typeof providedToken !== 'string' || !sessionMatchesToken(session, providedToken)) {
        return sendSessionRevoked(res, 401, 'Sessão encerrada porque a conta foi acessada em outro dispositivo. Faça login novamente.', 'replaced');
    }

    // O token (aleatório, um por login) já prova a identidade. Um IP diferente é registrado,
    // mas não derruba a sessão: celular que troca de Wi-Fi para 4G ou recebe outro
    // IP do roteador perdia a prova no meio.
    // Com uma tentativa aberta, quem registra a troca no Monitor (ip_changed) são as rotas
    // da prova (sync, autosave-progress, log-activity), que já gravam proctoringLogs: aqui
    // só fica a anotação do pedido (req.sessionIpChange, utils/examSessionIntegrity.js).
    let sessionIpChange = null;
    if (sessionIp && sessionIp !== clientIp) {
        console.warn(`[SESSÃO] IP mudou para ${normalizedEmail}: ${sessionIp} -> ${clientIp}`);
        session.ip = clientIp;
        sessionIpChange = { ipAntes: sessionIp, ipDepois: clientIp };
    }

    const nowTs = Date.now();
    if (!session.createdAt) session.createdAt = nowTs;
    // Cap ABSOLUTO no servidor (backstop). A ociosidade e enforced no cliente.
    if (nowTs - session.createdAt > sessionAbsoluteTtlMs()) {
        persistSessionRevocation(revokeStudentSession(db.memory, normalizedEmail));
        return sendSessionRevoked(res, 401, 'Sessão expirada (limite máximo atingido). Faça login novamente.', 'expired');
    }
    const student = (db.memory.students || []).find(item => item && item.email && item.email.toLowerCase() === normalizedEmail);
    if (!student) {
        persistSessionRevocation(revokeStudentSession(db.memory, normalizedEmail));
        return sendSessionRevoked(res, 401, 'Conta não encontrada. Faça login novamente.', 'account_missing');
    }
    const status = String(student.status || '').trim().toLowerCase();
    if (!['ativo', 'active'].includes(status)) {
        persistSessionRevocation(revokeStudentSession(db.memory, normalizedEmail));
        return sendSessionRevoked(res, 403, 'Esta conta está bloqueada ou inativa.', 'account_inactive');
    }
    // Senha redefinida pelo professor depois deste login (H5b, SEG-10): a sessão de antes
    // do "Redefinir senha" acaba. Quem tem uma tentativa aberta agora termina a prova com
    // ela, e só com ela (decisão do coordenador, J2): até a tentativa fechar, o token
    // antigo vale só nas rotas da prova (STUDENT_EXAM_SESSION_PATHS); as outras respondem
    // 401 password_reset sem encerrar a sessão. Antes ele abria o portal inteiro até a
    // entrega. Depois da entrega, do encerramento da aplicação ou, na prova com cronômetro,
    // do prazo com a folga (decisões §10), a sessão acaba no primeiro pedido.
    // A prova da turma que o aluno ainda não abriu não segura a sessão antiga.
    const routePath = `${req.baseUrl || ''}${req.path || ''}`;
    if (sessionPredatesRevocation(student, session)) {
        const attemptOpen = studentHasOpenAttempt(db.memory, normalizedEmail, nowTs);
        if (!attemptOpen) persistSessionRevocation(revokeStudentSession(db.memory, normalizedEmail, { reason: 'password_reset', now: nowTs }));
        if (!attemptOpen || !isStudentExamSessionPath(routePath)) {
            return res.status(401).json({
                error: 'A senha desta conta foi redefinida pelo professor. Entre de novo com a senha nova.',
                sessionRevoked: true,
                reason: 'password_reset',
            });
        }
    }
    touchSession(session, nowTs, { active: isUserActivityRequest(req) });

    // Troca obrigatória de senha (H5a, utils/passwordChange.js): senha criada ou
    // redefinida pelo professor, ou senha fraca no login. Só a presença, a própria troca,
    // a saída e o registro de erro da tela continuam; a prova em andamento nunca recebe
    // o 403.
    const passwordChange = studentPasswordChangeState(db.memory, student, session);
    if (passwordChange.required && !STUDENT_PASSWORD_CHANGE_PATHS.has(routePath)) {
        return res.status(403).json(passwordChangeRequiredBody(passwordChange.reason));
    }

    req.auth = { role: 'student', email: normalizedEmail, student };
    req.studentEmail = normalizedEmail;
    req.studentAccount = student;
    req.studentSession = session;
    req.studentPasswordChange = passwordChange;
    // Sessão do aparelho (o mesmo token do login): a regra de foco da saída da página
    // confere que quem volta à prova é a mesma sessão (utils/examFocusRules.js).
    req.studentSessionToken = providedToken;
    // IP deste pedido e a troca vista agora (P3-S13: outro login e troca de IP na prova).
    req.clientIp = clientIp;
    req.sessionIpChange = sessionIpChange;

    // Devolve o que o próximo passo devolver: a promessa de um callback assíncrono
    // chega a quem chamou (validateAnySession, Express 5), e o erro não fica solto.
    return next();
}

// Identifica quem faz a requisição por token: instrutor (x-admin-session) ou aluno
// (x-session-token). Usado nas rotas que servem conteúdo de prova a qualquer perfil
// autenticado; sem token válido a rota responde 401. O token de instrutor vale só com
// sessão gravada (utils/authSessions.js: '__proto__' não é sessão), dentro do prazo
// absoluto e de conta que ainda existe; antes, o token vencido ou de conta apagada
// continuava entrando aqui. O aluno segue para a validação completa (validateStudentSession).
function resolveRequester(req) {
    // Pré-visualização (P5-S6a): com x-preview-session o pedido é do aluno virtual da
    // prévia, mesmo com outro token junto; validateStudentSession monta o aluno.
    const preview = previewToken(req);
    if (preview) {
        const check = checkPreviewToken(preview);
        return check.ok ? { role: 'student', email: check.student.email, preview: true } : null;
    }
    const adminToken = String(req.get('x-admin-session') || '');
    const admin = adminToken ? checkAdminSessionToken(adminToken) : null;
    if (admin && admin.ok) {
        return { role: 'admin', email: admin.email };
    }
    const studentToken = String(req.get('x-session-token') || '');
    if (studentToken) {
        const match = findStudentSession(db.memory, studentToken);
        if (match) return { role: 'student', email: match.email };
    }
    return null;
}

// Instrutor segue direto. Aluno passa pela validação completa de sessão (token único,
// prazo absoluto, conta ativa), que também preenche req.studentAccount para as rotas
// conferirem a matrícula na turma antes de devolver qualquer dado de prova.
function validateAnySession(req, res, next) {
    const requester = resolveRequester(req);
    if (!requester && previewToken(req)) {
        if (!isPreviewReadRequest(req)) return res.status(403).json({ ...PREVIEW_READ_ONLY });
        return sendPreviewEnded(res, checkPreviewToken(previewToken(req)).reason);
    }
    if (!requester) {
        // Sessão encerrada há pouco por uma ação (Sair, "Redefinir senha", troca de senha):
        // o 401 diz o motivo (H5b). Com token (de aluno ou de instrutor) que o servidor não
        // conhece mais: sessão vencida, como nas outras validações; sem token nenhum:
        // 'missing'. O ?sessionToken= da URL não vale mais (H5b, SEG-16).
        const revokedBody = revokedSessionBody(String(req.get('x-session-token') || ''))
            || revokedSessionBody(String(req.get('x-admin-session') || ''), { instructor: true });
        if (revokedBody) return res.status(401).json(revokedBody);
        const presented = [req.get('x-admin-session'), req.get('x-session-token')]
            .some(value => typeof value === 'string' && value !== '');
        return sendSessionRevoked(res, 401, 'Autenticação necessária.', presented ? 'expired' : 'missing');
    }
    if (requester.role !== 'student') {
        req.requester = requester;
        return next();
    }
    return validateStudentSession(req, res, () => {
        req.requester = req.preview
            ? { role: 'student', email: req.studentEmail, preview: true }
            : { role: 'student', email: req.studentEmail };
        return next();
    });
}

// Matrícula aprovada: a turma precisa estar em `classes` do aluno. O autocadastro
// nasce com `classes` vazio e só ganha a turma quando o instrutor aprova a matrícula.
function studentBelongsToClass(studentRecord, cls) {
    if (!studentRecord || !cls || !cls.name) return false;

    const memberships = studentRecord.classes || (studentRecord.studentClass ? [studentRecord.studentClass] : []);
    return memberships.some(item => {
        if (typeof item === 'string') {
            return item === cls.name;
        }

        if (!item || typeof item !== 'object') {
            return false;
        }

        const sameClass = item.name === cls.name;
        const sameCourse = !cls.courseId || !item.courseId || item.courseId === cls.courseId;
        return sameClass && sameCourse;
    });
}

// Mensagem do professor (broadcastMessages) que o aluno pode ver: a turma da mensagem
// precisa ser uma em que ele tem matrícula aprovada e, se a mensagem for individual, ela
// precisa ser para ele. Sem isso, uma conta autocadastrada pendente lia as mensagens de
// prova de todas as turmas.
function studentCanSeeBroadcastMessage(studentRecord, studentEmail, message, classes = db.memory.classes) {
    if (!studentRecord || !message || message.adminDeleted || !message.studentClass) return false;
    const email = String(studentEmail || studentRecord.email || '').trim().toLowerCase();
    if (message.targetEmail && String(message.targetEmail).trim().toLowerCase() !== email) return false;
    const className = String(message.studentClass).trim().toLowerCase();
    return (classes || []).some(cls =>
        cls && cls.name &&
        String(cls.name).trim().toLowerCase() === className &&
        (!message.courseId || !cls.courseId || String(message.courseId) === String(cls.courseId)) &&
        studentBelongsToClass(studentRecord, cls)
    );
}

// O que o aluno recebe de uma mensagem: o texto e o contexto da prova. Quem já confirmou
// a leitura (e-mails de colegas) e quem excluiu do histórico ficam só com o instrutor.
function sanitizeBroadcastMessageForStudent(message, studentEmail) {
    const email = String(studentEmail || '').trim().toLowerCase();
    return {
        id: message.id,
        studentClass: message.studentClass || null,
        courseId: message.courseId || null,
        examKey: message.examKey || null,
        applicationId: message.applicationId || null,
        targetEmail: message.targetEmail ? email : null,
        messageText: message.messageText || '',
        timestamp: message.timestamp || null,
        createdAt: message.createdAt || null,
        status: message.status || 'pending',
        acknowledged: (message.acknowledgedBy || []).includes(email),
    };
}

// Campos da configuração de prova online que o aluno pode receber: só metadados
// (estado, horários, duração). Enunciados e alternativas (versionSnapshots) nunca vão
// por aqui; as questões da tentativa saem apenas por questionsForStudentAttempt.
const STUDENT_EXAM_CONFIG_FIELDS = [
    'applicationId',
    'questionCount',
    'durationMinutes',
    'timerEnabled',
    'timerMode',
    'waitingRoomDuration',
    'onlineActive',
    'status',
    'startTime',
    'waitingRoomStartTimestamp',
    'globalTimeAdjustment',
    'maxAttempts',
    'shuffleQuestions',
    'shuffleAnswers',
    // Registro do teclado da aplicação (H8b): a prova filtra e as instruções dizem o que
    // é registrado. Sem o campo (aplicação de antes desta versão) vale 'eventos'.
    'keystrokeMode',
    'preparedAt',
    'updatedAt',
];

function studentExamConfigSummary(cfg) {
    if (!cfg || typeof cfg !== 'object') return null;
    const summary = {};
    STUDENT_EXAM_CONFIG_FIELDS.forEach(field => {
        if (cfg[field] !== undefined) summary[field] = cfg[field];
    });
    summary.keystrokeMode = keystrokeModeOf(cfg);
    summary.requiresToken = !!cfg.accessToken || !!cfg.accessTokenHash || cfg.tokenEnabled === true;
    summary.annulledQuestions = (Array.isArray(cfg.annulledQuestions) ? cfg.annulledQuestions : [])
        .map(item => ({ questionNumber: Number(item && item.questionNumber), mode: item && item.mode ? String(item.mode) : null }))
        .filter(item => Number.isFinite(item.questionNumber));
    return summary;
}

// Resumo das configurações da turma para o aluno; com examKey, só a da prova pedida.
function studentExamConfigsSummary(onlineExamConfigs, examKey) {
    const result = {};
    if (!onlineExamConfigs || typeof onlineExamConfigs !== 'object') return result;
    const keys = examKey ? [examKey] : Object.keys(onlineExamConfigs);
    keys.forEach(key => {
        const summary = studentExamConfigSummary(onlineExamConfigs[key]);
        if (summary) result[key] = summary;
    });
    return result;
}

// Remove dados sensíveis (token de acesso e gabarito embutido nos snapshots de versão)
// das configurações de prova online antes de enviá-las ao navegador do aluno. As
// alternativas vão só com identificador opaco e texto, na ordem da versão: a letra
// original (a do gabarito) não sai do servidor (AVA-05, utils/examAnswerIds.js).
function sanitizeOnlineExamConfigsForStudent(onlineExamConfigs) {
    const result = {};
    if (!onlineExamConfigs || typeof onlineExamConfigs !== 'object') return result;

    for (const examKey in onlineExamConfigs) {
        const cfg = onlineExamConfigs[examKey] || {};
        const { accessToken, accessTokenHash, ...safe } = cfg;
        safe.requiresToken = !!accessToken || !!accessTokenHash || cfg.tokenEnabled === true;

        if (Array.isArray(safe.versionSnapshots)) {
            const scope = answerIdScope({ onlineConfig: cfg, examKey });
            safe.versionSnapshots = safe.versionSnapshots.map(snapshot => {
                const cleanSnapshot = { ...snapshot };
                delete cleanSnapshot.answerKey;
                if (Array.isArray(cleanSnapshot.questions)) {
                    cleanSnapshot.questions = cleanSnapshot.questions.map((question, index) => {
                        const cleanQuestion = { ...question };
                        delete cleanQuestion.correctAnswer;
                        if (cleanQuestion.alternatives && typeof cleanQuestion.alternatives === 'object') {
                            cleanQuestion.alternatives = studentAlternatives(question, scope, index);
                        }
                        return cleanQuestion;
                    });
                }
                return cleanSnapshot;
            });
        }

        result[examKey] = safe;
    }

    return result;
}

function validateRequestedAdminContext(req, res, account) {
    if (accountScopeKind(account) === 'tudo') return true;
    const body = req.body || {};
    const query = req.query || {};
    let courseId = String(body.courseId || query.courseId || '').trim();
    let className = String(body.studentClass || query.studentClass || body.className || query.className || '').trim();
    const applicationId = String(body.applicationId || query.applicationId || '').trim();
    if (applicationId) {
        const application = (db.memory.examApplications || []).find(item => String(item.id) === applicationId);
        if (application) {
            courseId = courseId || String(application.courseId || '').trim();
            className = className || String(application.studentClass || '').trim();
        }
    }
    if (courseId && !adminCanAccessCourse(account, courseId)) {
        res.status(403).json({ error: 'Curso não autorizado para esta conta.' });
        return false;
    }
    if (className && !adminCanAccessClass(account, className, courseId)) {
        res.status(403).json({ error: 'Turma não autorizada para esta conta.' });
        return false;
    }
    return true;
}

// Guarda dos callbacks (ENG-04): executa fn(...args) e leva qualquer exceção, síncrona
// ou da promessa devolvida, ao errorHandler (500 com o código do erro). Sem ela, o
// callback assíncrono de validateAdmin ou do multer que lançava deixava o pedido sem
// resposta e virava unhandledRejection. Devolve o resultado de fn (a promessa já
// tratada), para quem chama poder esperar.
function runGuarded(req, res, fn, args = []) {
    const fail = err => errorHandler(err, req, res, () => {});
    let result;
    try {
        result = fn(...args);
    } catch (err) {
        fail(err);
        return undefined;
    }
    if (result && typeof result.then === 'function') return result.then(undefined, fail);
    return result;
}

// Versão para callbacks passados a terceiros (multer): guarded(req, res, async (err) => ...).
// O callback continua no contexto do pedido (utils/persistenceContext.js): as gravações
// feitas nele também são esperadas antes da resposta.
function guarded(req, res, fn) {
    return bindToRequestContext((...args) => runGuarded(req, res, fn, args));
}

// Para os catch das rotas (e todo 500 de rota): registra no crash.log e responde o 500
// com o texto do contrato, igual em todas as rotas: "Ocorreu um erro interno no
// servidor. Código do erro: a1b2c3d4.". `context` (opcional, em português) diz o que a
// rota tentava fazer ("Falha ao gravar arquivo no disco.") e vai só para o crash.log,
// como a linha "contexto: ..." depois do stack. A resposta nunca leva error.message.
function sendInternalError(err, req, res, context) {
    return respondWithError(err, req, res, { context });
}

// Falha prevista e tratada antes de uma ação destrutiva (por exemplo, o backup de
// segurança que não pôde ser salvo antes de "Limpar estado de prova" ou "Resetar sala"):
// não é "erro interno". Responde 503 com a mensagem própria da rota, que já diz que nada
// mudou ("...; nada foi apagado."), mais o código do pedido, e registra a causa no
// crash.log com esse código, como o 500. O 500 genérico fica só para o inesperado.
function sendHandledFailure(err, req, res, message) {
    const request = req || {};
    const requestId = request.id ? String(request.id) : '';
    const text = String(message || '').trim() || INTERNAL_ERROR_MESSAGE;
    logError('falha tratada', err, { req: request, details: { contexto: text } });
    if (res.headersSent) return finishStartedResponse(res);
    clearDownloadHeaders(res);
    return res.status(503).json({
        success: false,
        error: requestId ? `${text} Código do erro: ${requestId}.` : text,
        ...(requestId ? { requestId } : {}),
    });
}

// Recusas previstas que chegam sem status: caminho ou identificador inválido
// (utils/safePath.js), com a mensagem em português.
const CLIENT_ERROR_CODES = new Set(['INVALID_PATH', 'PATH_OUTSIDE_BASE', 'INVALID_ID']);

// Recusa prevista: erro com status 4xx e mensagem em português, como "Turma não
// encontrada." (classContent) ou "Arquivo de backup inválido." (utils/backup.js), ou um
// dos códigos de CLIENT_ERROR_CODES. Devolve o status da resposta, ou 0 se não for recusa.
function routeRefusalStatus(err) {
    if (!err || !err.message) return 0;
    const status = Number(err.status);
    if (status >= 400 && status < 500) return status;
    return CLIENT_ERROR_CODES.has(err.code) ? 400 : 0;
}

// Para os catch que recebem tanto a recusa prevista quanto a falha inesperada (por
// exemplo, o try em volta de forkMaterial, de transitionExamApplication ou da
// restauração de backup). A recusa responde com o status e a mensagem dela; o resto
// (disco cheio, pasta no lugar do .md, JSON cortado, TypeError) vira o 500 com o código
// do erro e o registro no crash.log. Antes, `res.status(error.status || 400)
// .json({ error: error.message })` devolvia "EISDIR: illegal operation on a directory"
// num 400, sem código e sem registro (ENG-04).
function sendRouteError(err, req, res, context) {
    const status = routeRefusalStatus(err);
    if (status) return res.status(status).json({ error: err.message });
    return sendInternalError(err, req, res, context);
}

// Texto que a resposta de sendRouteError leva para este erro, para quem também precisa
// registrá-lo (o histórico de backup guarda o mesmo texto que a tela mostrou, com o
// código do erro, e não a mensagem técnica em inglês).
function publicErrorMessage(err, req) {
    if (err && err.code === 'ICLASS_DB_WRITE') return DB_WRITE_ERROR_MESSAGE;
    if (routeRefusalStatus(err)) return String(err.message);
    return internalErrorMessage(req);
}

// Código do pedido (primeiro middleware do createApp): vai no cabeçalho X-Request-Id de
// toda resposta e na mensagem do erro interno ("Código do erro: a1b2c3d4"), para achar
// o registro no crash.log.
function assignRequestId(req, res, next) {
    req.id = crypto.randomBytes(4).toString('hex');
    res.set('X-Request-Id', req.id);
    next();
}

// Sessão de instrutor do pedido (cabeçalho x-admin-session), sem efeito colateral:
// { token, session } quando o token tem sessão gravada, dentro do prazo absoluto e de
// conta que existe; null em qualquer outro caso. Usada pelo limite do corpo JSON e pelo
// errorHandler (413 de sessão vencida).
function resolveAdminSession(req, now = Date.now()) {
    const token = req && req.headers ? req.headers['x-admin-session'] : null;
    if (typeof token !== 'string' || !token) return null;
    const check = checkAdminSessionToken(token, now);
    return check.ok ? { token, session: check.session } : null;
}

// Recusa 403 do painel antes da rota. Restauração de backup recusada aqui (pelo guarda
// ou pela conta só de consulta) também é evento de segurança: fica no histórico de
// backup, como as recusas da própria rota.
function refuseAdminRequest(req, res, account, body) {
    if (!isBackupRestoreRequest(req)) return res.status(403).json(body);
    try {
        recordBackupAudit(req, account, 'backup_restore_failed', {
            error: `Tentativa de restauração recusada: ${String(body.error || '').slice(0, 200)}`,
        });
    } catch (_) { /* o registro não pode impedir a recusa */ }
    return Promise.resolve()
        .then(() => db.save())
        .catch(() => {})
        .then(() => res.status(403).json(body));
}

function validateAdmin(req, res, callback) {
    // 1) Preferir sessao de instrutor via TOKEN (nao expoe a senha no cliente).
    // A sessão é procurada pelo hash do token (utils/authSessions.js); '__proto__' não é
    // sessão. Chave gravada com valor que não é sessão, ou fora do prazo, é removida e
    // conta como sessão expirada.
    const adminSessionToken = req.headers['x-admin-session'];
    const now = Date.now();
    const check = typeof adminSessionToken === 'string' && adminSessionToken
        ? checkAdminSessionToken(adminSessionToken, now)
        : { ok: false, reason: 'missing' };
    if (check.reason !== 'missing') {
        if (!check.ok) {
            // Sessão encerrada há pouco por uma ação (troca de senha em outro aparelho,
            // Sair): o 401 diz o motivo.
            const revokedBody = REVOKED_SESSION_MESSAGES[check.reason] ? revokedSessionBody(adminSessionToken, { instructor: true }) : null;
            if (revokedBody) return res.status(401).json(revokedBody);
            persistSessionRevocation(revokeAdminSession(db.memory, adminSessionToken));
            if (check.reason === 'account_missing') {
                return sendSessionRevoked(res, 401, 'Conta não encontrada. Faça login novamente.', 'account_missing');
            }
            return sendSessionRevoked(res, 401, 'Sessão expirada. Faça login novamente.', 'expired');
        }
        const tokenAdmin = check.account;
        touchSession(check.session, now, { active: isUserActivityRequest(req) });
        req.adminSessionToken = adminSessionToken;
        const cfg = readJSON(CONFIG_FILE);
        req.adminAccount = tokenAdmin;
        req.adminConfig = cfg;
        // Conta só de consulta (Coordenação, D17 do P4): nenhum POST, PUT ou DELETE, em
        // /api/admin ou fora dele (fórum, logout), salvo o autoatendimento da própria conta.
        // A tentativa de restaurar backup recusada aqui continua no histórico de segurança.
        const readOnly = readOnlyRefusal(req, tokenAdmin);
        if (readOnly) return refuseAdminRequest(req, res, tokenAdmin, readOnly);
        if (!validateRequestedAdminContext(req, res, tokenAdmin)) return;
        installProfessorResponseRedaction(res, tokenAdmin);
        return runGuarded(req, res, callback, [cfg, tokenAdmin]);
    }

    // 2) Sem sessão, sem acesso. A senha só passa uma vez, no POST
    // /api/session/admin-login (routes/adminAccounts.js), que devolve o token. O antigo
    // 'Authorization: email:senha' e o `password` no corpo não autenticam mais (SEG-03):
    // a senha deixava de passar pela rede a cada pedido, e o corpo de "criar conta" com a
    // sessão vencida deixava de valer como tentativa de login contra o administrador.
    if (typeof adminSessionToken === 'string' && adminSessionToken) {
        // Token de sessão que o servidor não conhece mais: saiu na limpeza do prazo
        // absoluto (pruneExpiredSessions), não voltou depois de um reinício longo
        // (restoreSessions) ou foi encerrado. Mesmo 401 da sessão vencida, com
        // sessionRevoked e reason (contrato das respostas de estado), em vez do "Acesso
        // não autorizado." de quem nunca entrou.
        return sendSessionRevoked(res, 401, 'Sessão expirada. Faça login novamente.', 'expired');
    }
    return res.status(401).json({ error: 'Acesso não autorizado.' });
}

// Sessão nova de instrutor (utils/authSessions.js): devolve o token cru, que só vai na
// resposta; a memória guarda o hash. origin 'setup' no acesso rápido local.
// A sessão vai para a tabela auth_sessions (H3a-2) na gravação completa pedida aqui:
// dentro de um pedido, a resposta com o token só sai depois do COMMIT
// (utils/persistenceContext.js), e um reinício logo depois não derruba o professor.
function issueAdminSession(email, { origin } = {}) {
    const token = createAdminSession(db.memory, email, { now: Date.now(), origin });
    db.save();
    return token;
}

function validateAdminPermission(req, res, permission, callback) {
    // O callback roda dentro da guarda de validateAdmin (a promessa dele é devolvida).
    return validateAdmin(req, res, (config, matchedAdmin) => {
        if (!canAccessAdminPermission(matchedAdmin, permission)) {
            return res.status(403).json({ error: 'Sua conta não possui permissão para esta operação.' });
        }
        return callback(config, matchedAdmin);
    });
}

// Escopo (D18 do P4): as turmas e os cursos atribuídos só valem para papel de escopo
// 'turmas' (professor, professor auxiliar); as escolas atribuídas valem para 'turmas' e
// 'escolas' (secretaria, coordenação). O administrador ('tudo') não precisa de nenhum.
function adminAssignedClasses(account) {
    if (accountScopeKind(account) !== 'turmas' || !Array.isArray(account.assignedClasses)) return [];
    return account.assignedClasses
        .filter(value => value && typeof value === 'object')
        .map(value => ({ courseId: String(value.courseId || '').trim(), className: String(value.className || value.name || '').trim() }))
        .filter(value => value.courseId && value.className);
}

function normalizedAssignmentIds(account, field) {
    const scope = accountScopeKind(account);
    if (scope === 'tudo' || !Array.isArray(account && account[field])) return [];
    if (field !== 'assignedSchoolIds' && scope !== 'turmas') return [];
    return [...new Set(account[field].map(value => String(value || '').trim()).filter(Boolean))];
}

function adminAssignedCourseIds(account) {
    return normalizedAssignmentIds(account, 'assignedCourseIds');
}

function adminAssignedSchoolIds(account) {
    return normalizedAssignmentIds(account, 'assignedSchoolIds');
}

function adminAssignedClassNames(account) {
    return new Set(adminAssignedClasses(account).map(value => value.className));
}

function studentClassNames(student) {
    const values = student && Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student && student.studentClass ? [student.studentClass] : []);
    return values.map(item => typeof item === 'string' ? item : item && item.name).filter(Boolean);
}

function adminCanAccessClass(account, className, courseId) {
    if (accountScopeKind(account) === 'tudo') return true;
    const normalizedName = String(className || '').trim();
    let normalizedCourse = String(courseId || '').trim();
    if (!normalizedCourse) {
        const matches = (db.memory.classes || []).filter(cls => cls.name === normalizedName);
        if (matches.length !== 1) return false;
        normalizedCourse = String(matches[0].courseId || '').trim();
    }
    if (adminAssignedClasses(account).some(value => value.className === normalizedName && value.courseId === normalizedCourse)) return true;
    if (adminAssignedCourseIds(account).includes(normalizedCourse)) return true;
    const course = (db.memory.courses || []).find(item => String(item.id) === normalizedCourse);
    return !!(course && course.schoolId && adminAssignedSchoolIds(account).includes(String(course.schoolId)));
}

function adminAllowedCourseIds(account) {
    if (accountScopeKind(account) === 'tudo') return new Set((db.memory.courses || []).map(course => course.id));
    const schoolIds = new Set(adminAssignedSchoolIds(account));
    const ids = new Set([
        ...adminAssignedCourseIds(account),
        ...adminAssignedClasses(account).map(value => value.courseId),
    ]);
    (db.memory.courses || []).forEach(course => {
        if (course && course.schoolId && schoolIds.has(String(course.schoolId))) ids.add(String(course.id));
    });
    return ids;
}

function adminCanAccessCourse(account, courseId) {
    if (accountScopeKind(account) === 'tudo') return true;
    return adminAllowedCourseIds(account).has(String(courseId || '').trim());
}

function adminCanAccessStudent(account, student) {
    if (accountScopeKind(account) === 'tudo') return true;
    const entries = student && Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student && student.studentClass ? [student.studentClass] : []);
    return entries.some(entry => {
        if (entry && typeof entry === 'object') return adminCanAccessClass(account, entry.name || entry.className, entry.courseId);
        return adminCanAccessClass(account, entry, student.courseId || student.currentCourseId);
    });
}

function adminAllowedSchoolIds(account) {
    if (accountScopeKind(account) === 'tudo') return new Set((db.memory.schools || []).map(s => s.id));
    const courseIds = adminAllowedCourseIds(account);
    const ids = new Set(adminAssignedSchoolIds(account));
    (db.memory.courses || []).forEach(c => { if (courseIds.has(String(c.id)) && c.schoolId) ids.add(String(c.schoolId)); });
    return ids;
}

function adminCanAccessSchool(account, schoolId) {
    if (accountScopeKind(account) === 'tudo') return true;
    return adminAllowedSchoolIds(account).has(String(schoolId || '').trim());
}

function filterSchoolsForAdmin(schools, account) {
    return accountScopeKind(account) !== 'tudo' ? (schools || []).filter(s => adminCanAccessSchool(account, s.id)) : (schools || []);
}

function courseContainsItem(course, itemKey) {
    const normalized = String(itemKey || '').replace(/^Gabarito_/, '');
    const contains = structure => (structure || []).some(mod => (mod.units || mod.items || []).some(unit =>
        unit.apostilaKey === normalized || unit.avaliacaoKey === normalized));
    if (contains(course && course.structure)) return true;
    return (db.memory.classes || []).some(cls => String(cls.courseId) === String(course?.id)
        && contains(effectiveStructure(course.id, cls.name)?.structure));
}

function adminCanAccessItem(account, itemKey) {
    if (accountScopeKind(account) === 'tudo' || !itemKey) return true;
    const matchingCourses = (db.memory.courses || []).filter(course => courseContainsItem(course, itemKey));
    if (matchingCourses.length === 0) return true;
    return matchingCourses.some(course => adminCanAccessCourse(account, course.id));
}

function filterClassesForAdmin(classes, account) {
    return accountScopeKind(account) !== 'tudo' ? (classes || []).filter(cls => adminCanAccessClass(account, cls.name, cls.courseId)) : (classes || []);
}

function filterStudentsForAdmin(students, account) {
    return accountScopeKind(account) !== 'tudo' ? (students || []).filter(student => adminCanAccessStudent(account, student)) : (students || []);
}

function filterSubmissionsForAdmin(submissions, account) {
    if (accountScopeKind(account) === 'tudo') return submissions || [];
    return (submissions || []).filter(submission => {
        const className = submission && submission.student && submission.student.studentClass;
        const courseId = submission && submission.student && submission.student.courseId;
        if (className && adminCanAccessClass(account, className, courseId)) return true;
        const email = submission && submission.student && submission.student.email;
        const student = email && (db.memory.students || []).find(item => item.email && item.email.toLowerCase() === String(email).toLowerCase());
        return student ? adminCanAccessStudent(account, student) : false;
    });
}

function safeDecode(value) {
    try { return decodeURIComponent(value); } catch { return value; }
}

function findScopedStudentEmail(pathName, req) {
    const body = req.body || {};
    const query = req.query || {};
    if (body.studentEmail || body.targetEmail) return body.studentEmail || body.targetEmail;
    if (body.student && body.student.email) return body.student.email;
    if (/^\/student\/observations\/(update|delete)$/.test(pathName) && body.id) {
        const observation = (db.memory.pedagogicalObservations || []).find(item => item.id === body.id);
        return observation && observation.studentEmail;
    }
    if (pathName === '/student/certificates/revoke' && body.id) {
        const certificate = (db.memory.certificates || []).find(item => item.id === body.id);
        return certificate && certificate.studentEmail;
    }
    if (/^\/(student(?:\/.*)?|reset-password|delete-student|submissions(?:\/.*)?)$/.test(pathName)) {
        return body.originalEmail || body.email || query.email;
    }
    // Aviso ao responsável e registro do contato (fase 3, B19): o aluno da query ou do
    // corpo (email). O lote (emails) confere aluno por aluno na rota.
    if (/^\/(guardian-notices\/student|guardian-contacts)$/.test(pathName)) {
        return body.email || query.email;
    }
    if (/^\/(monitor-review|exam-keystrokes)\//.test(pathName)) {
        return query.studentEmail || query.email;
    }
    return null;
}

function validateProfessorRequestScope(req, account) {
    if (accountScopeKind(account) === 'tudo') return null;
    const body = req.body || {};
    const query = req.query || {};
    // pathName compara (minúsculas, sem barra no fim, como o Express casa a rota); os ids
    // do caminho saem de rawPath, que guarda a caixa. Assim '/Courses/<id>/Structure', que
    // o guarda reconhece e a rota roda, não escapa da conferência do curso.
    const rawPath = trimAdminPath(req.path);
    const pathName = canonicalAdminPath(req.path);

    const classNames = [body.studentClass, body.className, body.targetClass, query.studentClass, query.className]
        .filter(Boolean)
        .map(value => String(value).trim());
    if (body.student && body.student.studentClass) classNames.push(String(body.student.studentClass).trim());
    if (Array.isArray(body.classes)) {
        body.classes.forEach(item => classNames.push(String(typeof item === 'string' ? item : item && item.name || '').trim()));
    }
    if (/^\/class\/(toggle-registration|delete)$/.test(pathName) && body.name) {
        classNames.push(String(body.name).trim());
    }
    const pathClass = rawPath.match(/^\/(?:monitor-status|monitor-review|export-grades|exam-analytics|proctoring-logs|exam-keystrokes)\/([^/]+)/i);
    if (pathClass) classNames.push(safeDecode(pathClass[1]));
    const applicationPath = rawPath.match(/^\/exam-applications\/([^/]+)/i);
    if (applicationPath) {
        const application = (db.memory.examApplications || []).find(item => item.id === safeDecode(applicationPath[1]));
        if (application && !adminCanAccessClass(account, application.studentClass, application.courseId)) {
            return outOfScopeMessage(account, 'A aplicação solicitada');
        }
    }
    // Grupo de alunos pelo caminho (fase 3, P5-S4): a turma do registro do grupo, como a
    // da aplicação acima. Grupo que não existe segue para a rota (404).
    const groupPath = rawPath.match(/^\/class-groups\/([^/]+)\/[^/]+$/i);
    if (groupPath) {
        const group = findGroup(db.memory, safeDecode(groupPath[1]));
        if (group && !adminCanAccessClass(account, group.studentClass, group.courseId)) {
            return outOfScopeMessage(account, 'O grupo solicitado');
        }
    }
    // Conversa com aluno pelo caminho (fase 3, P5-S7a): a turma do registro da conversa,
    // para o participante. Quem não participa segue para a rota, que responde 404 (sigilo:
    // outro professor não sabe se a conversa existe).
    const conversationPath = rawPath.match(/^\/conversations\/([^/]+)\/[^/]+$/i);
    if (conversationPath) {
        const conversation = findConversation(db.memory, safeDecode(conversationPath[1]));
        const instructorEmail = conversation && conversation.instrutor ? String(conversation.instrutor.email || '').trim().toLowerCase() : '';
        if (conversation && instructorEmail && instructorEmail === String(account.email || '').trim().toLowerCase()
            && !adminCanAccessClass(account, conversation.studentClass, conversation.courseId)) {
            return outOfScopeMessage(account, 'A conversa solicitada');
        }
    }
    const requestedCourseId = body.courseId || query.courseId || null;
    const forbiddenClass = classNames.filter(Boolean).find(className => !adminCanAccessClass(account, className, requestedCourseId));
    let keepsExistingStudentClasses = false;
    if (forbiddenClass && pathName === '/student/update' && body.originalEmail) {
        const normalizedEmail = String(body.originalEmail).trim().toLowerCase();
        const existingStudent = (db.memory.students || []).find(item => item.email && item.email.toLowerCase() === normalizedEmail);
        const requestedClasses = (Array.isArray(body.classes) ? body.classes : (body.studentClass ? [body.studentClass] : []))
            .map(item => String(typeof item === 'string' ? item : item && (item.name || item.className) || '').trim())
            .filter(Boolean)
            .sort();
        const currentClasses = existingStudent ? studentClassNames(existingStudent).map(value => String(value).trim()).filter(Boolean).sort() : [];
        keepsExistingStudentClasses = !!existingStudent
            && adminCanAccessStudent(account, existingStudent)
            && requestedClasses.length === currentClasses.length
            && requestedClasses.every((value, index) => value === currentClasses[index]);
    }
    if (forbiddenClass && !keepsExistingStudentClasses) {
        return accountScopeKind(account) === 'escolas'
            ? outOfScopeMessage(account, 'A turma solicitada')
            : 'A turma solicitada não está atribuída a esta conta.';
    }

    const courseIds = [body.courseId, query.courseId].filter(Boolean).map(value => String(value).trim());
    // Curso pelo caminho: estrutura, alterar e excluir (/courses/:id), duplicar (a
    // origem do /clone também precisa estar no escopo; SEG-12) e exportar o pacote do
    // curso (/package, P4-S14).
    const pathCourse = rawPath.match(/^\/courses\/([^/]+)(?:\/(?:structure|clone|package))?$/i);
    if (pathCourse) courseIds.push(safeDecode(pathCourse[1]));
    const forbiddenCourse = courseIds.filter(Boolean).find(courseId => !adminCanAccessCourse(account, courseId));
    if (forbiddenCourse) return outOfScopeMessage(account, 'O curso solicitado');

    const itemKeys = [body.itemKey, body.examKey, body.sourceExamKey, query.examKey].filter(Boolean);
    // Item do banco que veio de uma prova: alterar, arquivar e excluir só dentro do escopo
    // da prova de origem (fase 3, P3-S9a; antes só a exclusão conferia, e o update mudava
    // item que o GET nem mostrava ao professor). Item null na lista (dado antigo) não conta.
    if (/^\/question-bank\/(?:delete|update|archive)$/.test(pathName) && typeof body.key === 'string' && body.key) {
        const question = (Array.isArray(db.memory.questionBank) ? db.memory.questionBank : []).find(item => item && item.key === body.key);
        if (question && typeof question.sourceExamKey === 'string' && question.sourceExamKey) itemKeys.push(question.sourceExamKey);
    }
    const itemPath = rawPath.match(/^\/(?:material|evaluation)\/([^/]+)/i);
    if (itemPath) itemKeys.push(safeDecode(itemPath[1]));
    const forbiddenItem = itemKeys.find(itemKey => !adminCanAccessItem(account, itemKey));
    if (forbiddenItem) return outOfScopeMessage(account, 'O conteúdo solicitado');

    const scopedEmail = findScopedStudentEmail(pathName, req);
    if (scopedEmail) {
        const normalizedEmail = String(scopedEmail).trim().toLowerCase();
        const student = (db.memory.students || []).find(item => item.email && item.email.toLowerCase() === normalizedEmail);
        if (student && !adminCanAccessStudent(account, student)) {
            return outOfScopeMessage(account, 'O aluno solicitado');
        }
    }

    if (pathName === '/schools/update' && body.id && !adminCanAccessSchool(account, body.id)) {
        return 'A escola solicitada não está no seu escopo.';
    }

    return null;
}

function adminRbacGuard(req, res, next) {
    return validateAdmin(req, res, (config, matchedAdmin) => {
        // Decide sobre o caminho como o Express casa a rota (caixa e barra final).
        const permission = resolveAdminApiPermission(req.method, req.path);
        const refuse = body => refuseAdminRequest(req, res, matchedAdmin, body);
        // Troca de senha pedida (H5a; com TEST_MODE, só a senha temporária do launcher).
        const passwordChange = adminPasswordChangeState(matchedAdmin);
        if (passwordChange.required && !['/whoami', '/change-password'].includes(canonicalAdminPath(req.path))) {
            return refuse(passwordChangeRequiredBody(passwordChange.reason));
        }
        // Rota sem regra no catálogo: só o administrador pleno passa (o teste de catálogo
        // exige regra para toda rota de /api/admin).
        if (permission === undefined && !isFullAdmin(matchedAdmin)) {
            return refuse({ error: isProfessorAccount(matchedAdmin)
                ? 'Esta operação administrativa não está liberada para professores.'
                : 'Esta operação administrativa é só do administrador.' });
        }
        if (!canAccessAdminPermission(matchedAdmin, permission)) {
            return refuse({ error: 'Sua conta não possui permissão para esta operação.' });
        }
        // Ação do corpo que pede mais que a regra (anular no attempt-action pede page.results).
        const extraPermission = resolveAdminApiExtraPermission(req.method, req.path, req.body);
        if (extraPermission && !canAccessAdminPermission(matchedAdmin, extraPermission)) {
            return refuse({ error: 'Sua conta não possui permissão para esta operação.' });
        }
        const scopeError = validateProfessorRequestScope(req, matchedAdmin);
        if (scopeError) return refuse({ error: scopeError });
        next();
    });
}

// Função para ler dados JSON de forma segura via Memory DB
function readJSON(file) {
    if (file.includes('db_students.json')) return db.memory.students;
    if (file.includes('db_classes.json')) return db.memory.classes;
    if (file.includes('db_submissions.json')) return db.memory.submissions;
    if (file.includes('config.json')) return db.memory.config;
    if (file.includes('db_admins.json')) return db.memory.admins;
    return [];
}

// Função para escrever dados JSON via Memory DB. Devolve a gravação (db.save()): quem
// precisa do COMMIT espera; dentro de um pedido a resposta já espera por ela (CONF-04).
function writeJSON(file, data) {
    if (file.includes('db_students.json')) db.memory.students = data;
    else if (file.includes('db_classes.json')) db.memory.classes = data;
    else if (file.includes('db_submissions.json')) db.memory.submissions = data;
    else if (file.includes('config.json')) db.memory.config = data;
    else if (file.includes('db_admins.json')) db.memory.admins = data;
    return db.save();
}

function getAnswerKeyReleaseKey(examKey) {
    return `Gabarito_${examKey}`;
}

function normalizeIdentifier(value) {
    return String(value || '').trim();
}

function findClassByNameAndCourse(classes, studentClass, courseId) {
    const className = normalizeIdentifier(studentClass);
    const normalizedCourseId = normalizeIdentifier(courseId);
    if (!className) return null;

    if (normalizedCourseId) {
        const scopedClass = classes.find(c => c.name === className && c.courseId === normalizedCourseId);
        if (scopedClass) return scopedClass;
        return null;
    }

    return classes.find(c => c.name === className) || null;
}

function getCourseForClass(cls) {
    if (!cls || !cls.courseId || !db.memory.courses) return null;
    return db.memory.courses.find(c => c.id === cls.courseId) || null;
}

function getCourseItemKeys(cls) {
    const keys = new Set();
    const course = getCourseForClass(cls);
    const structure = effectiveStructure(course?.id, cls?.name)?.structure || (course && course.structure ? course.structure : (db.memory.courseStructure || []));

    structure.forEach(mod => {
        (mod.units || []).forEach(unit => {
            if (unit.apostilaKey) keys.add(unit.apostilaKey);
            if (unit.avaliacaoKey) {
                keys.add(unit.avaliacaoKey);
                keys.add(getAnswerKeyReleaseKey(unit.avaliacaoKey));
            }
        });
    });

    return keys;
}

function isCourseItemKey(cls, itemKey) {
    if (!itemKey) return false;
    return getCourseItemKeys(cls).has(itemKey);
}

function isCourseExamKey(cls, examKey) {
    if (!examKey) return false;
    const course = getCourseForClass(cls);
    const structure = effectiveStructure(course?.id, cls?.name)?.structure || (course && course.structure ? course.structure : (db.memory.courseStructure || []));
    return structure.some(mod => (mod.units || []).some(unit => unit.avaliacaoKey === examKey));
}

// Sanitização de Questão para Aluno
function sanitizeQuestionForStudent(question) {
    const { correctAnswer, ...safeQuestion } = question || {};
    safeQuestion.alternatives = Array.isArray(question && question.alternatives)
        ? question.alternatives.map(alt => {
            const { isCorrect, ...safeAlt } = alt || {};
            return safeAlt;
        })
        : [];
    return safeQuestion;
}

// Sanitização de Avaliação para Aluno
function sanitizeEvaluationForStudent(evaluation) {
    if (!evaluation || typeof evaluation !== 'object') {
        return evaluation;
    }

    return {
        ...evaluation,
        questions: Array.isArray(evaluation.questions)
            ? evaluation.questions.map(sanitizeQuestionForStudent)
            : []
    };
}

// Sanitização de Submissão para Aluno
// Campos da questão que vão para a revisão do aluno com o gabarito liberado (D12 do P3).
// Tipos de questão com resposta digitada (fase 3, P3-S1).
const TYPED_ANSWER_TYPES = new Set(['numeric', 'short_answer', 'essay']);

function studentReviewQuestionFields(question) {
    const out = {};
    if (!question || typeof question !== 'object') return out;
    if (typeof question.type === 'string' && question.type) out.type = question.type;
    const points = Number(question.points);
    if (Number.isFinite(points) && points > 0) out.points = points;
    if (typeof question.explanation === 'string' && question.explanation.trim()) out.explanation = question.explanation;
    if (Array.isArray(question.rubric) && question.rubric.length) {
        out.rubric = question.rubric
            .filter(item => item && typeof item === 'object')
            .map(item => ({ id: String(item.id || ''), nome: String(item.nome || ''), pontos: Number(item.pontos) || 0 }));
    }
    if (question.numeric && typeof question.numeric === 'object' && typeof question.numeric.unit === 'string' && question.numeric.unit) {
        out.unit = question.numeric.unit;
    }
    // O valor certo da numérica e as respostas aceitas da resposta curta, como texto
    // ("3,5 (± 0,1) ms", "rede ou network"): com o gabarito liberado o aluno vê o que
    // valia, como vê a letra certa nas de escolha (A18, ajuste 2; antes ficava "-"). A
    // resposta esperada da dissertativa continua só do professor.
    if (question.type === 'numeric' || question.type === 'short_answer') {
        const key = answerKeyText(question, question.type);
        if (key) out.answerKeyText = key;
    }
    return out;
}

function sanitizeSubmissionForStudent(rawSubmission, canViewAnswerKey) {
    // Letras como o aluno viu na tela (posição na versão dele), não as originais (AVA-05).
    const submission = submissionWithSeenLetters(rawSubmission);
    // Nota inválida de registro antigo (vazia ou fora de 0 a 100) nunca chega ao
    // aluno: para ele a entrega fica como não publicada (em revisão).
    const rawScore = submission && submission.score;
    const scoreValue = typeof rawScore === 'number' ? rawScore : Number(rawScore);
    const scoreValid = rawScore !== null && rawScore !== undefined && rawScore !== '' && Number.isFinite(scoreValue) && scoreValue >= 0 && scoreValue <= 100;
    // Fase 3 (P3-S4a): a entrega que espera a correção do professor nunca mostra nota ao
    // aluno, nem a parcial das objetivas (P-B6): ele vê "Aguardando correção". A anulada
    // por integridade mostra a decisão com a nota publicada ('zero' vale 0;
    // 'desconsiderar' não tem nota).
    const decision = integrityDecision(submission);
    const awaiting = decision === null && isAwaitingCorrection(submission);
    const gradePublished = submission && submission.gradePublished === true && scoreValid && !awaiting && decision !== 'desconsiderar';
    // scoreHistory (notas anteriores de cada recorreção) é do professor: revelava a
    // nota antes da publicação. correcao e integrity (rascunho e motivos do professor)
    // saem e voltam só com o que o aluno pode ver, mais abaixo.
    const { examSnapshot, scoreHistory, correcao, integrity, pedidosRevisao, ...submissionWithoutSnapshot } = submission || {};
    const safeGrade = { ...submissionWithoutSnapshot, gradePublished };
    // Pedidos de revisão da nota (P3-S5 / A19): os do aluno, com a resposta do professor,
    // sem a conta de quem respondeu.
    if (Array.isArray(pedidosRevisao) && pedidosRevisao.length) {
        safeGrade.pedidosRevisao = reviewRequestsForStudent(submission);
    }
    if (awaiting) safeGrade.aguardandoCorrecao = true;
    // A anulação é decisão sobre a nota: o aluno fica sabendo com a nota publicada.
    if (decision && submission.gradePublished === true) safeGrade.anulada = decision;
    if (gradePublished && decision === 'zero') {
        safeGrade.score = 0;
        if (safeGrade.pointsEarned !== undefined) safeGrade.pointsEarned = 0;
        // Os acertos da tentativa anulada não valem: "1/2 acertos" ao lado da nota 0
        // desmentiria a decisão. A correção de cada questão (certa ou errada, com o
        // gabarito liberado) continua, sem os pontos.
        delete safeGrade.correctCount;
        delete safeGrade.totalCount;
        delete safeGrade.consolidatedScore;
    }
    // Comentário geral da correção concluída: com a nota publicada (D12).
    const finishedCorrection = !awaiting && correcao && typeof correcao === 'object' && !Array.isArray(correcao) ? correcao : null;
    if (gradePublished && finishedCorrection && typeof finishedCorrection.comentarioGeral === 'string' && finishedCorrection.comentarioGeral.trim()) {
        safeGrade.comentarioGeral = finishedCorrection.comentarioGeral;
    }
    // Registro da entrega do servidor que o envio atrasado substituiu: é auditoria do
    // professor e guarda a nota daquela versão, então nunca vai para o aluno.
    delete safeGrade.serverFinalization;
    // Estado interno da tentativa guardado para o "+N min" da turma poder reabri-la, e o
    // histórico da reabertura (traz a nota da entrega substituída): só do professor.
    delete safeGrade.reopenableState;
    delete safeGrade.reopenedFrom;
    delete safeGrade.restoredAfterDiscard;
    // Quem recolheu a prova no Monitor (P3-S8): registro do professor.
    delete safeGrade.collectedBy;
    if (!gradePublished) {
        delete safeGrade.score;
        delete safeGrade.correctCount;
        delete safeGrade.totalCount;
        // Pontos da entrega (fase 3, P3-S1): são a nota também.
        delete safeGrade.pointsEarned;
        delete safeGrade.pointsPossible;
        delete safeGrade.consolidatedScore;
        safeGrade.countsTowardResult = false;
    }
    if (canViewAnswerKey) {
        // Gabarito liberado: expõe o conteúdo das questões (enunciado + alternativas)
        // a partir do examSnapshot para permitir a visualização completa da prova.
        // O snapshot em si não é devolvido; apenas os campos necessários e seguros.
        // Com o gabarito vêm também a explicação, o tipo, os pontos e os critérios da
        // rubrica de cada questão (D12 do P3), e o gabarito da numérica e da resposta curta
        // como texto (answerKeyText); a resposta esperada da dissertativa continua só do
        // professor.
        const snapshotQuestions = Array.isArray(examSnapshot?.questions) ? examSnapshot.questions : [];
        if (snapshotQuestions.length) {
            safeGrade.examQuestions = snapshotQuestions.map(question => ({
                number: Number(question?.originalNumber ?? question?.number),
                text: typeof question?.text === 'string' ? question.text : '',
                alternatives: Array.isArray(question?.alternatives)
                    ? question.alternatives.map(alt => ({
                        letter: String(alt?.letter || '').toUpperCase(),
                        text: typeof alt?.text === 'string' ? alt.text : ''
                    }))
                    : [],
                ...studentReviewQuestionFields(question),
            }));
        }
        // Pontos, comentário e rubrica da correção do professor, por questão: só da
        // correção concluída (o rascunho não vai) e com a nota publicada (os pontos são a
        // nota). Esperando correção, nenhum ponto vai: a parte objetiva seria a nota parcial.
        const allItems = correcao && typeof correcao === 'object' && correcao.itens && typeof correcao.itens === 'object' && !Array.isArray(correcao.itens)
            ? correcao.itens
            : {};
        const items = finishedCorrection && gradePublished ? allItems : {};
        if (Array.isArray(safeGrade.gradedAnswers)) {
            safeGrade.gradedAnswers = safeGrade.gradedAnswers.map(answer => {
                if (!answer || typeof answer !== 'object') return answer;
                const copy = { ...answer };
                // Anulada com 'zero': os pontos de cada questão não valem (a nota é 0).
                if (decision === 'zero') delete copy.pointsEarned;
                if (!gradePublished) {
                    // Os pontos de cada questão são a nota: só com ela publicada. A
                    // questão que o professor corrigiu (ou que espera por ele) também não
                    // diz se ficou certa antes disso.
                    delete copy.pointsEarned;
                    delete copy.pending;
                    const manual = allItems[answer.questionNumber] || allItems[String(answer.questionNumber)];
                    if (awaiting || copy.type === 'essay' || (manual && typeof manual === 'object')) delete copy.isCorrect;
                }
                const item = items[answer.questionNumber] || items[String(answer.questionNumber)];
                if (item && typeof item === 'object') {
                    if (typeof item.comentario === 'string' && item.comentario.trim()) copy.comentario = item.comentario;
                    if (item.rubrica && typeof item.rubrica === 'object' && !Array.isArray(item.rubrica)) copy.rubrica = { ...item.rubrica };
                }
                return copy;
            });
        }
        return safeGrade;
    }

    // Sem gabarito, a unidade da numérica (o aluno já a via na prova) acompanha a resposta
    // dele: "3,5 ms", e não só "3,5" (A18). O tipo vai só nas questões digitadas, para a
    // tela mostrar a resposta escrita; as de letra continuam só com a letra.
    const unitByNumber = new Map();
    (Array.isArray(examSnapshot?.questions) ? examSnapshot.questions : []).forEach(question => {
        const unit = question?.numeric && typeof question.numeric.unit === 'string' ? question.numeric.unit.trim() : '';
        if (unit) unitByNumber.set(Number(question?.originalNumber ?? question?.number), unit);
    });
    return {
        ...safeGrade,
        gradedAnswers: Array.isArray(submission.gradedAnswers)
            ? submission.gradedAnswers.map(ans => ({
                questionNumber: ans.questionNumber,
                ...(TYPED_ANSWER_TYPES.has(ans.type) ? { type: ans.type } : {}),
                ...(ans.type === 'numeric' && unitByNumber.has(Number(ans.questionNumber)) ? { unit: unitByNumber.get(Number(ans.questionNumber)) } : {}),
                studentChoice: ans.studentChoice || null,
                // Tipos da fase 3 (P3-S1): a resposta do próprio aluno (várias corretas e
                // digitada), sem gabarito nem pontos.
                ...(Array.isArray(ans.studentChoices) && ans.studentChoices.length ? { studentChoices: ans.studentChoices } : {}),
                ...(ans.studentResponse != null && ans.studentResponse !== '' ? { studentResponse: String(ans.studentResponse) } : {}),
            }))
            : []
    };
}

// Aplicações que ocupam a prova na turma: enquanto uma delas existir, o gabarito
// daquela prova não sai para nenhum aluno (G2: gabarito na reaplicação). Vale para a
// família da prova (a do curso e as variantes "só desta turma", utils/examFamily.js):
// a variante editada tem as mesmas respostas da prova de origem.
const ANSWER_KEY_BLOCKING_STATUSES = ['prepared', 'waiting', 'running', 'paused'];

function examFamilyOf(examKey, familyOf) {
    return (familyOf || examFamilyIndex(db.memory))(examKey);
}

function examHasOpenApplication(cls, examKey, familyOf) {
    const family = examFamilyOf(examKey, familyOf);
    return listExamApplications(db.memory.examApplications, {
        studentClass: cls.name,
        courseId: cls.courseId,
        statuses: ANSWER_KEY_BLOCKING_STATUSES,
    }).some(application => family.has(String(application.examKey || '')));
}

// Matrícula do aluno na turma da aplicação (classes como texto ou { name, courseId }).
function studentEnrolledInApplicationClass(student, application) {
    const memberships = student && Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student && student.studentClass ? [student.studentClass] : []);
    const className = String(application.studentClass || '').trim();
    const courseId = String(application.courseId || '').trim();
    return memberships.some(item => {
        if (typeof item === 'string') return item.trim() === className;
        if (!item || typeof item !== 'object') return false;
        const itemCourseId = String(item.courseId || '').trim();
        return String(item.name || item.className || '').trim() === className
            && (!itemCourseId || !courseId || itemCourseId === courseId);
    });
}

// A prova está aberta para o aluno em alguma turma dele: aplicação preparada ou em
// andamento numa turma em que ele está matriculado (aluno em duas turmas do curso,
// dependência) ou tentativa dele ainda não entregue numa aplicação aberta. Enquanto
// isso, o gabarito dessa prova não sai para ele por nenhuma turma.
function studentHasOpenExamApplication(studentEmail, examKey, familyOf) {
    const email = String(studentEmail || '').trim().toLowerCase();
    if (!email || !examKey) return false;
    const family = examFamilyOf(examKey, familyOf);
    const openApplications = listExamApplications(db.memory.examApplications, { statuses: ANSWER_KEY_BLOCKING_STATUSES })
        .filter(application => family.has(String(application.examKey || '')));
    if (!openApplications.length) return false;
    const student = (db.memory.students || []).find(item => item && item.email && String(item.email).trim().toLowerCase() === email);
    if (student && openApplications.some(application => studentEnrolledInApplicationClass(student, application))) return true;
    const openIds = new Set(openApplications.map(application => application.id));
    return Object.values(db.memory.studentExamState || {}).some(state => state
        && openIds.has(state.applicationId)
        && String(state.studentEmail || '').trim().toLowerCase() === email
        && !['submitted', 'invalidated'].includes(state.status));
}

function answerKeyBlockedForStudent(cls, examKey, studentEmail, familyOf = examFamilyIndex(db.memory)) {
    return examHasOpenApplication(cls, examKey, familyOf) || studentHasOpenExamApplication(studentEmail, examKey, familyOf);
}

// Verifica se o aluno pode visualizar o gabarito: só da tentativa com nota publicada,
// com o gabarito liberado e sem nova aplicação da mesma prova preparada ou rodando
// na turma da entrega ou em outra turma do aluno.
function canStudentViewAnswerKey(submission, studentEmail) {
    if (!submission || !submission.examKey) return false;
    if (submission.gradePublished !== true) return false;

    const normalizedEmail = (studentEmail || (submission.student && submission.student.email) || '').trim().toLowerCase();
    const submittedClass = (submission.student && submission.student.studentClass) || submission.studentClass;
    const submittedCourseId = (submission.student && submission.student.courseId) || submission.courseId;
    const classes = readJSON(DB_CLASSES_FILE);
    const cls = findClassByNameAndCourse(classes, submittedClass, submittedCourseId);

    if (!cls) return false;
    if (answerKeyBlockedForStudent(cls, submission.examKey, normalizedEmail)) return false;

    const releasedItems = getReleasedItemsForClass(cls, normalizedEmail);
    return releasedItems[getAnswerKeyReleaseKey(submission.examKey)] === true;
}

// Itens liberados como o aluno os vê: o gabarito de uma prova que está aberta para
// ele (nesta turma ou em outra dele) aparece bloqueado até a aplicação ser encerrada.
function getStudentReleasedItems(cls, studentEmail) {
    const released = getReleasedItemsForClass(cls, studentEmail);
    const familyOf = examFamilyIndex(db.memory);
    Object.keys(released).forEach(key => {
        if (!key.startsWith('Gabarito_') || released[key] !== true) return;
        if (answerKeyBlockedForStudent(cls, key.slice('Gabarito_'.length), studentEmail, familyOf)) released[key] = false;
    });
    return released;
}

function getReleasedItemsForClass(cls, studentEmail) {
    const released = { ...(cls.releasedItems || {}) };
    const courseStructure = effectiveStructure(cls?.courseId, cls?.name)?.structure || db.memory.courseStructure || [];
    courseStructure.forEach(mod => {
        (mod.units || mod.items || []).forEach(u => {
            if (u.apostilaKey && released[u.apostilaKey] === undefined) {
                released[u.apostilaKey] = true;
            }
            if (u.avaliacaoKey && released[u.avaliacaoKey] === undefined) {
                released[u.avaliacaoKey] = false;
            }
            if (u.avaliacaoKey && released[getAnswerKeyReleaseKey(u.avaliacaoKey)] === undefined) {
                released[getAnswerKeyReleaseKey(u.avaliacaoKey)] = false;
            }
        });
    });

    const normalizedEmail = (studentEmail || '').trim().toLowerCase();
    // Fusão (P5-S5, D18): turma -> grupos do aluno (liberado em qualquer grupo vence) ->
    // exceção individual. Sem grupos (ou sem groupReleasedItems), o mesmo de antes.
    if (normalizedEmail && cls.groupReleasedItems) {
        const examKeys = new Set();
        courseStructure.forEach(mod => (mod.units || mod.items || []).forEach(u => { if (u.avaliacaoKey) examKeys.add(u.avaliacaoKey); }));
        Object.entries(groupReleasedItemsFor(db.memory, cls, normalizedEmail)).forEach(([key, value]) => {
            // A prova online não se libera por grupo (D18): só o "Para quem" da aplicação.
            if (!examKeys.has(key)) released[key] = value;
        });
    }
    if (normalizedEmail && cls.studentReleasedItems && cls.studentReleasedItems[normalizedEmail]) {
        Object.assign(released, cls.studentReleasedItems[normalizedEmail]);
    }

    return released;
}

// Falha de gravação no banco (DbWriteError, code 'ICLASS_DB_WRITE'): o cliente mantém a
// sessão e tenta de novo (contrato de gravação da fase 2). O texto (DB_WRITE_ERROR_MESSAGE)
// vem de utils/dbWriter.js.
const INTERNAL_ERROR_MESSAGE = 'Ocorreu um erro interno no servidor.';

// Texto do erro interno (contrato da fase 2), com o código do pedido quando há um.
function internalErrorMessage(req) {
    const requestId = req && req.id ? String(req.id) : '';
    return requestId ? `${INTERNAL_ERROR_MESSAGE} Código do erro: ${requestId}.` : INTERNAL_ERROR_MESSAGE;
}

// Resposta já começou (stream, sendFile): não há como mandar outro corpo; só fecha.
function finishStartedResponse(res) {
    if (res && !res.writableEnded && typeof res.end === 'function') {
        try { res.end(); } catch (e) { /* conexão já caiu */ }
    }
}

// Erro depois que a rota já preparou um download (tipo do arquivo e Content-Disposition,
// como no ZIP do backup completo): a resposta de erro sai como JSON comum, e não como um
// "arquivo .zip" com o JSON dentro.
function clearDownloadHeaders(res) {
    if (!res || typeof res.removeHeader !== 'function') return;
    try {
        res.removeHeader('Content-Disposition');
        res.removeHeader('Content-Type');
    } catch (e) { /* cabeçalhos já enviados */ }
}

// Middleware centralizado de tratamento de erros. Também é chamado direto pela guarda
// dos callbacks (runGuarded) e pelos catch das rotas (sendInternalError).
function errorHandler(err, req, res, next) {
    return respondWithError(err, req, res, {});
}

function respondWithError(err, req, res, { context } = {}) {
    const request = req || {};
    const requestId = request.id || '';
    const headersSent = !!(res && res.headersSent);
    if (!headersSent) clearDownloadHeaders(res);

    if (err && err.code === 'ICLASS_DB_WRITE') {
        // Aqui só a linha no console: quem registra a falha de gravação no crash.log é o
        // motor de gravação (H1-a, por logError, no máximo uma linha por minuto), para uma
        // trava longa do banco não virar um bloco por pedido.
        console.error(`⚠️ [GRAVAÇÃO] ${request.method || ''} ${String(request.originalUrl || request.url || '').split('?')[0]}: ${err.message || err}`);
        // Resposta já adiada pelo persistenceContext (a rota respondeu antes de esperar a
        // gravação que agora falhou): ela também sai como 503.
        noteRequestWriteFailure(err);
        if (headersSent) return finishStartedResponse(res);
        return res.status(503).json({ success: false, error: DB_WRITE_ERROR_MESSAGE, retryable: true, ...(requestId ? { requestId } : {}) });
    }

    let status = Number(err && (err.status || err.statusCode)) || 500;
    if (status < 400 || status > 599) status = 500;

    // Corpo grande demais com a sessão de instrutor vencida (ou de antes de um reinício):
    // o limite aplicado foi o de quem não tem sessão (512 KB). O que resolve é entrar de
    // novo, não encolher a apostila (ENG-03).
    if (err && err.type === 'entity.too.large' && request.headers && request.headers['x-admin-session'] && !resolveAdminSession(request)) {
        if (headersSent) return finishStartedResponse(res);
        return res.status(401).json({ success: false, error: 'Sessão expirada. Faça login novamente.', sessionRevoked: true, reason: 'expired' });
    }

    if (status >= 500) {
        // Erro interno: registra o stack no crash.log com o código do pedido (e o contexto
        // dado pela rota) e responde só o texto padrão com o código, que o professor
        // repassa ao suporte (ENG-04). Nunca expõe a mensagem do código (ex.: "email.trim
        // is not a function").
        const contextText = typeof context === 'string' ? context.trim() : '';
        logError('erro interno', err, { req: request, details: contextText ? { contexto: contextText } : undefined });
        if (headersSent) return finishStartedResponse(res);
        return res.status(status).json({
            success: false,
            error: internalErrorMessage(request),
            ...(requestId ? { requestId } : {}),
        });
    }

    // Erro do pedido (4xx): JSON malformado e corpo grande ganham mensagem em português
    // (CONF-14); os demais mantêm a mensagem própria.
    console.error(`⚠️ [${status}] ${request.method || ''} ${String(request.originalUrl || request.url || '').split('?')[0]}: ${(err && (err.type || err.message)) || err}`);
    if (headersSent) return finishStartedResponse(res);
    let message = INTERNAL_ERROR_MESSAGE;
    if (err && err.type === 'entity.parse.failed') message = 'Dados enviados em formato inválido (JSON).';
    else if (err && err.type === 'entity.too.large') message = 'Os dados enviados são grandes demais.';
    // Outras recusas do leitor de corpo (charset ou codificação desconhecidos) vinham em inglês.
    else if (err && typeof err.type === 'string') message = 'Dados enviados em formato inválido.';
    // Parâmetro do caminho com % inválido: o roteador respondia "Failed to decode param".
    else if (err instanceof URIError) message = 'O endereço pedido tem caracteres inválidos.';
    else if (err && err.message) message = err.message;
    return res.status(status).json({
        success: false,
        error: message
    });
}

// Sorteia uma versão de prova aleatória para o aluno na PRIMEIRA vez. É display-only:
// a correção é feita por originalNumber, então a versão NÃO afeta a nota. Marca
// versionAssigned para manter a versão estável (não troca a cada poll nem no reload).
function assignRandomExamVersion(state, onlineConfig) {
    if (!state || state.versionAssigned) return false;
    const snaps = Array.isArray(onlineConfig && onlineConfig.versionSnapshots) ? onlineConfig.versionSnapshots : [];
    if (snaps.length > 1) {
        const pick = snaps[Math.floor(Math.random() * snaps.length)];
        if (pick && pick.version) state.assignedVersion = String(pick.version).toUpperCase();
    }
    state.versionAssigned = true;
    return true;
}

// Tempo adicional de acessibilidade (cadastro do aluno: 25/50/100% da duração).
// Calculado sobre a duração base da prova, arredondado para cima em minutos.
function accessibilityExtraMinutes(studentEmail, durationMinutes) {
    const email = String(studentEmail || '').trim().toLowerCase();
    const duration = Number(durationMinutes || 0);
    if (!email || duration <= 0) return 0;
    const student = (db.memory.students || []).find(item => item && String(item.email || '').toLowerCase() === email);
    const access = student && student.accessibility;
    if (!access || access.tempoAdicional !== true) return 0;
    const percent = Number(access.tempoAdicionalPercent);
    if (!Number.isFinite(percent) || percent <= 0) return 0;
    return Math.ceil(duration * Math.min(percent, 200) / 100);
}

function initializeExamState(state, onlineConfig) {
    if (!state || !onlineConfig) return false;
    // Tentativa de uma aplicação nunca é reiniciada com a configuração de outra (por
    // exemplo, a de uma nova preparação da mesma prova): isso zerava as respostas.
    if (state.applicationId && onlineConfig.applicationId && state.applicationId !== onlineConfig.applicationId) return false;
    let changed = false;
    const configVersion = onlineConfig.updatedAt || onlineConfig.preparedAt || onlineConfig.activeHistoryId || null;
    if (configVersion && state.examConfigVersion !== configVersion) {
        state.answers = {};
        state.timerRemaining = null;
        state.startedAt = null;
        state.deadlineAt = null;
        state.assignedVersion = 'A';
        state.versionAssigned = false;
        state.assignedQuestionNumbers = null;
        state.drawSeed = null;
        state.drawGroups = null;
        state.individualTimeAdjustment = 0;
        state.tokenValidated = false;
        state.focusLocked = false;
        state.focusLockedAt = null;
        state.focusLockReason = null;
        state.focusLockEventId = null;
        state.focusUnlockedAt = null;
        state.examConfigVersion = configVersion;
        if (state.applicationId) state.status = 'instructions';
        changed = true;
    }
    changed = assignRandomExamVersion(state, onlineConfig) || changed;
    const snapshots = Array.isArray(onlineConfig.versionSnapshots) ? onlineConfig.versionSnapshots : [];
    const assigned = String(state.assignedVersion || 'A').toUpperCase();
    const snapshot = snapshots.find(item => String(item && item.version || 'A').toUpperCase() === assigned)
        || snapshots[0];

    // Sorteio por aluno (P3-S11, D24): as questões desta tentativa saem do pool da aplicação
    // pela semente guardada nela (utils/examDraw.js); a mesma semente dá o mesmo sorteio.
    const drawApplication = state.applicationId
        ? (db.memory.examApplications || []).find(item => item && item.id === state.applicationId) || null
        : null;
    if (drawApplication && isPerStudentDraw(drawApplication) && ensureAttemptDraw(state, drawApplication, snapshot)) {
        changed = true;
    }

    if (!Array.isArray(state.assignedQuestionNumbers) && snapshot && Array.isArray(snapshot.questions)) {
        state.assignedQuestionNumbers = snapshot.questions
            .map((question, index) => Number(question.originalNumber || question.number || index + 1))
            .filter(Number.isFinite);
        changed = true;
    }

    // Aplicações identificadas só iniciam depois que o aluno confirma a tela de
    // instruções em start-attempt. Estados legados mantêm o comportamento anterior.
    if (state.applicationId && !state.startedAt) return changed;

    const configuredStart = Number(onlineConfig.startTime);
    if (onlineConfig.onlineActive === true && configuredStart > 0 && Date.now() >= configuredStart) {
        if (!state.startedAt) {
            state.startedAt = configuredStart;
            // Tentativa começada nesta versão: o aluno vê a letra da posição (AVA-05,
            // utils/examAnswerIds.js), como nas tentativas das aplicações.
            state.alternativeLabels = 'position';
            changed = true;
        }
        // "Cronômetro ativo" desligado: a prova não tem prazo, mesmo com duração configurada.
        if (onlineConfig.timerEnabled === false) {
            if (state.deadlineAt !== null || state.timerRemaining !== null) {
                state.deadlineAt = null;
                state.timerRemaining = null;
                changed = true;
            }
            return changed;
        }
        const duration = Number(onlineConfig.durationMinutes || 0);
        if (duration > 0) {
            const extra = accessibilityExtraMinutes(state.studentEmail, duration);
            if (state.accessibilityExtraMinutes !== extra) {
                state.accessibilityExtraMinutes = extra;
                changed = true;
            }
            // Mesma conta do servidor inteiro (inclui as pausas da aplicação). O fim do
            // tempo NÃO muda o status aqui: quem finaliza a tentativa vencida é
            // utils/examDeadline.js, sem nunca recriá-la.
            const application = state.applicationId
                ? (db.memory.examApplications || []).find(item => item && item.id === state.applicationId) || null
                : null;
            const now = Date.now();
            const deadlineAt = computeAttemptDeadline({ application, onlineConfig, state, now });
            if (state.deadlineAt !== deadlineAt) {
                state.deadlineAt = deadlineAt;
                changed = true;
            }
            state.timerRemaining = deadlineAt == null ? null : Math.max(0, Math.ceil((deadlineAt - now) / 1000));
        }
    }
    return changed;
}

module.exports = {
    DB_STUDENTS_FILE,
    DB_SUBMISSIONS_FILE,
    CONFIG_FILE,
    DB_CLASSES_FILE,
    DB_ADMINS_FILE,
    normalizeIp,
    checkPreviewToken,
    validateStudentSession,
    resolveRequester,
    validateAnySession,
    validateAdmin,
    issueAdminSession,
    SERVER_INSTANCE_ID,
    validateAdminPermission,
    adminRbacGuard,
    isProfessorAccount,
    isFullAdmin,
    accountScopeKind,
    adminAssignedCourseIds,
    adminAssignedSchoolIds,
    adminAssignedClassNames,
    adminAllowedCourseIds,
    adminCanAccessClass,
    adminCanAccessCourse,
    adminCanAccessStudent,
    adminCanAccessItem,
    filterClassesForAdmin,
    filterStudentsForAdmin,
    filterSubmissionsForAdmin,
    adminAllowedSchoolIds,
    adminCanAccessSchool,
    filterSchoolsForAdmin,
    readJSON,
    writeJSON,
    sanitizeQuestionForStudent,
    sanitizeEvaluationForStudent,
    sanitizeSubmissionForStudent,
    sanitizeOnlineExamConfigsForStudent,
    studentExamConfigSummary,
    studentExamConfigsSummary,
    studentBelongsToClass,
    studentCanSeeBroadcastMessage,
    sanitizeBroadcastMessageForStudent,
    canStudentViewAnswerKey,
    getStudentReleasedItems,
    getReleasedItemsForClass,
    normalizeIdentifier,
    findClassByNameAndCourse,
    assignRandomExamVersion,
    accessibilityExtraMinutes,
    initializeExamState,
    getCourseForClass,
    getCourseItemKeys,
    isCourseItemKey,
    isCourseExamKey,
    errorHandler,
    runGuarded,
    guarded,
    sendInternalError,
    sendHandledFailure,
    sendRouteError,
    publicErrorMessage,
    resolveAdminSession,
    assignRequestId,
};
