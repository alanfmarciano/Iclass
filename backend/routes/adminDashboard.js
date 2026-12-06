// ---------------------------------------------------------------------------
// Painel inicial: visão dos alunos, agora, fila, notificações e tendências. Saiu do
// admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) sem mudar
// comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os middlewares e
// as respostas são os de antes (test/backend/rotas-ordem.test.js confere a pilha).
// Montado em admin.js por createAdminDashboardRouter().
//
// GET    /api/admin/dashboard/students-overview
// GET    /api/admin/dashboard/now
// GET    /api/admin/dashboard/queue
// GET    /api/admin/notifications
// POST   /api/admin/notifications/seen
// GET    /api/admin/dashboard/trends
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { logError } = require('../utils/errorLog.js');
const {
    validateAdmin,
    findClassByNameAndCourse,
    adminCanAccessClass,
    filterStudentsForAdmin,
} = require('../middlewares.js');
const { canAccessAdminPermission, canReadStudentGrades } = require('../utils/adminPermissions.js');
const { isFullAdmin, isReadOnlyAccount } = require('../utils/adminRoles.js');
const loginGuard = require('../utils/loginGuard.js');
const settingsUtil = require('../utils/settings.js');
const { studentOverview, buildOverviewIndex } = require('../utils/studentAnalytics.js');
const { computeNow, computeQueue, computeTrends } = require('../utils/dashboardAggregates.js');
const attendanceUtil = require('../utils/attendance.js');
const { effectiveStructure } = require('../utils/classContent.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { isCourseDeleted } = require('../utils/contentAccess.js');
const { canApproveEnrollments, enrollmentRows } = require('../utils/enrollmentRequests.js');

// ---------------------------------------------------------------------------
// Dashboard v3 — três endpoints especializados, não um agregado: /now muda em
// segundos (poll de ~30s), /queue em minutos e /trends em dias. Um payload só
// obrigaria a recarregar tudo a cada poll. Escopo de professor aplicado a todos.
// ---------------------------------------------------------------------------
function _dashboardScope(req, matchedAdmin) {
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const cls = studentClass
        ? (findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
            || (db.memory.classes || []).find(c => c.name === studentClass) || null)
        : null;
    const course = (db.memory.courses || []).find(c => String(c.id) === courseId) || null;
    const scn = (st) => (Array.isArray(st.classes) && st.classes.length ? st.classes : (st.studentClass ? [st.studentClass] : [])).map(c => typeof c === 'string' ? c : (c && c.name)).filter(Boolean);
    let students = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
    if (courseId) {
        const clsNames = new Set((db.memory.classes || []).filter(c => c.courseId === courseId).map(c => c.name));
        students = students.filter(st => scn(st).some(nm => clsNames.has(nm)));
    }
    if (studentClass) students = students.filter(st => studentBelongsToClass(st, studentClass, courseId));
    return { courseId, studentClass, cls, course, students };
}

// "Compactar o banco" no "Precisa de você" (H1-c; decisões da fase 2, §3): só para
// administrador (compactar é só dele) e quando o espaço livre dentro do arquivo passa de
// 25% (db.storageStatus().compactSuggested). Vale para a escola toda, não para a turma.
// O espaço livre é renovado aqui quando tem mais de 1 min (db.freshStorageStatus, limite
// de frequência): antes a fila usava o valor guardado, e o item só aparecia depois de
// alguém abrir o cartão Armazenamento (sobra do H1-c na J2).
async function _storageQueueBlock(matchedAdmin) {
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    const status = await db.freshStorageStatus();
    if (!status.compactSuggested) return null;
    return { freeBytes: status.freeBytes, allocatedBytes: status.allocatedBytes };
}

// Bloco do backup na fila (H4b, OPS-03): só para administrador com "Executar
// manutenção" (o professor não vê alertas de backup; baixar e restaurar são do
// administrador). Desligado em TEST_MODE, onde o backup automático também não roda
// (demonstração e testes usam dados descartáveis).
function _backupQueueBlock(matchedAdmin, now = Date.now()) {
    if (process.env.TEST_MODE === '1') return null;
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    try {
        return require('../utils/backup.js').backupAlerts({ now });
    } catch (error) {
        logError('fila: situação do backup', error);
        return null;
    }
}

// Bloco das entregas de tarefa na fila (C11 / P1-i, D3 e D17 do P1): trabalhos dos alunos
// sem cópia fora deste computador, falha da cópia deles no destino externo e pouco espaço
// no disco para receber envios. Só para administrador e fora do TEST_MODE, como o do
// backup. backupAlerts: o bloco do backup (a falha da cópia externa já fala do destino;
// a do espelho não repete o mesmo aviso).
async function _assignmentStorageQueueBlock(matchedAdmin, backupAlerts) {
    if (process.env.TEST_MODE === '1') return null;
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    try {
        const backupFailingExternal = !!(backupAlerts && backupAlerts.falha && backupAlerts.falha.alvo === 'externo');
        return await require('../utils/assignmentMirror.js').queueAlerts(db.memory, { backupFailingExternal });
    } catch (error) {
        logError('fila: arquivos das entregas', error);
        return null;
    }
}

// Bloco de segurança da fila (H5b; SEG-06, decisão 6 do Alan), já no escopo de quem vê:
// - alunos da lista (os do escopo) que pediram nova senha ou estão com o login em espera
//   por senhas erradas (utils/loginGuard.js, só na memória);
// - só para administrador (adminOnly): contas de instrutor em espera e os alertas de
//   muitas senhas erradas vindas do mesmo IP nas últimas 24 h (loginLogs, status 'alert').
const IP_ALERT_QUEUE_MS = 24 * 60 * 60 * 1000;

function _securityQueueBlock(matchedAdmin, students, { adminOnly = true, now = Date.now() } = {}) {
    const list = Array.isArray(students) ? students : [];
    // waiting*: as da lista que ainda esperam agora (retryAt no futuro). O item da fila
    // fala em espera só para elas, como o selo (sobra do H5b, J2).
    const waitingNow = (kind, email) => {
        const protection = loginGuard.protectionFor(loginGuard.accountKey(kind, email), now);
        return !!(protection && Number(protection.retryAt) > now);
    };
    const delayedEmails = list.filter(student => student && student.email && loginGuard.protectionFor(loginGuard.accountKey('student', student.email), now)).map(student => String(student.email).toLowerCase());
    const block = {
        recoveryEmails: list.filter(student => student && student.email && student.recoveryRequested === true).map(student => String(student.email).toLowerCase()),
        delayedEmails,
        waitingEmails: delayedEmails.filter(email => waitingNow('student', email)),
    };
    if (!adminOnly || !isFullAdmin(matchedAdmin)) return block;
    const instructorEmails = new Set((db.memory.admins || []).filter(item => item && item.email).map(item => String(item.email).toLowerCase()));
    block.delayedAccounts = loginGuard.protectedEmails('admin', now).filter(email => instructorEmails.has(email));
    block.waitingAccounts = block.delayedAccounts.filter(email => waitingNow('admin', email));
    const seen = new Set();
    block.ipAlerts = (Array.isArray(db.memory.loginLogs) ? db.memory.loginLogs : [])
        .filter(entry => entry && entry.status === 'alert' && entry.ip && now - (Number(entry.lastAt || entry.timestamp) || 0) <= IP_ALERT_QUEUE_MS)
        .sort((a, b) => (Number(b.lastAt || b.timestamp) || 0) - (Number(a.lastAt || a.timestamp) || 0))
        .filter(entry => (seen.has(entry.ip) ? false : (seen.add(entry.ip), true)))
        .map(entry => ({ ip: entry.ip, count: Number(entry.count) || 0, at: Number(entry.lastAt || entry.timestamp) || null }));
    return block;
}

// Pulso: frequência, média e engajamento em janelas móveis de 30 dias com série.
// Sino do instrutor: reaproveita a fila "Precisa de você". Um item conta como
// novo até ser visto com o mesmo contador (id:count guardado nas preferências).
// Sino do instrutor (UXI-X2). Cada pendência é de um curso + turma: dentro de uma
// turma vêm só as dela; fora (modo instituição) vem uma linha por turma do escopo, com
// curso e turma para o painel abrir o workspace certo antes de navegar. "Lido" é
// guardado por curso + turma + item + contagem e é somado ao que já estava lido.
const NOTIFICATION_SEEN_LIMIT = 400;

function _notificationScopes(req, matchedAdmin) {
    const scope = _dashboardScope(req, matchedAdmin);
    if (scope.cls) return [scope];
    const courses = db.memory.courses || [];
    const allowedStudents = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
    return (db.memory.classes || [])
        .filter(cls => cls && cls.name && (!scope.courseId || String(cls.courseId) === scope.courseId))
        .filter(cls => adminCanAccessClass(matchedAdmin, cls.name, cls.courseId))
        .map(cls => {
            const course = courses.find(item => String(item.id) === String(cls.courseId)) || null;
            if (!course || isCourseDeleted(course)) return null;
            return {
                courseId: String(cls.courseId || ''), studentClass: cls.name, cls, course,
                students: allowedStudents.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)),
            };
        })
        .filter(Boolean);
}

function _pendingEnrollmentsForClass(cls) {
    let count = 0;
    let at = 0;
    (db.memory.students || []).forEach(student => (student.enrollmentRequests || []).forEach(request => {
        if (request.status !== 'pending' || request.requestedClassName !== cls.name || String(request.courseId || '') !== String(cls.courseId || '')) return;
        count++;
        at = Math.max(at, Number(request.createdAt) || 0);
    }));
    return { count, at };
}

function _notificationSeenKey(courseId, studentClass, item) {
    return `${courseId}::${studentClass}::${item.id}:${item.count || 0}`;
}

function createAdminDashboardRouter() {
    const router = express.Router();

    // Visão geral de alunos para o Dashboard: frequência, faltas, média e risco. Escopo do professor aplicado.
    router.get('/api/admin/dashboard/students-overview', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = (req.query.courseId || '').trim();
            const studentClass = (req.query.studentClass || '').trim();
            const scn = (st) => (Array.isArray(st.classes) && st.classes.length ? st.classes : (st.studentClass ? [st.studentClass] : [])).map(c => typeof c === 'string' ? c : (c && c.name)).filter(Boolean);
            let list = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
            if (courseId) {
                const clsNames = new Set((db.memory.classes || []).filter(c => c.courseId === courseId).map(c => c.name));
                list = list.filter(st => scn(st).some(nm => clsNames.has(nm)));
            }
            if (studentClass) list = list.filter(st => studentBelongsToClass(st, studentClass, courseId));
            // Índice montado uma vez por requisição: a tela de Alunos chama esta rota sem
            // filtro de curso, então sem ele o custo seria alunos × (presenças + submissões).
            const index = buildOverviewIndex(db.memory);
            // Sem média para quem não lê nota (Professor auxiliar, canReadStudentGrades).
            const withGrades = canReadStudentGrades(matchedAdmin);
            const overview = list.map(st => ({
                // id estável (C1 / P4-S3): o Dashboard abre a ficha por /alunos/<id>.
                id: st.id || null,
                email: st.email,
                name: (st.nomeSocial && st.nomeSocial.trim()) || st.name || st.email,
                className: studentClass || scn(st)[0] || '',
                ...studentOverview(db.memory, st, {
                    courseId,
                    studentClass,
                    index,
                    withGrades,
                    // Média final da turma pela conta única (B6), com a estrutura da turma.
                    structureFor: (cid, className) => (cid ? effectiveStructure(cid, className)?.structure : null),
                    hoje: settingsUtil.today(),
                }),
            }));
            res.json(overview);
        });
    });

    // Faixa "Agora": aula corrente da grade, aplicação de prova ativa e presença online.
    router.get('/api/admin/dashboard/now', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const scope = _dashboardScope(req, matchedAdmin);
            const tz = settingsUtil.getSettings().timezone;
            res.json(computeNow({
                memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
                today: settingsUtil.today(), nowMin: attendanceUtil.hhmmToMin(settingsUtil.nowHHMM(tz)), now: Date.now(),
            }));
        });
    });

    // Fila "Precisa de você": pendências com destino clicável. Respeita o snooze de
    // 24h persistido em preferences (dashboard.snoozed) e esconde matrículas de professor.
    router.get('/api/admin/dashboard/queue', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const scope = _dashboardScope(req, matchedAdmin);
            const now = Date.now();
            // Matrículas a aprovar: só quem aprova (o administrador e, com enrollments.approve,
            // a Secretaria); o professor não vê (antes o teste era page.accounts). Fora o
            // administrador, a contagem é a da tela Matrículas: só pedidos de curso do escopo.
            const canSeeMatriculas = canApproveEnrollments(matchedAdmin);
            const pendingEnrollments = canSeeMatriculas && !isFullAdmin(matchedAdmin)
                ? enrollmentRows(scope.courseId, scope.studentClass, matchedAdmin).filter(item => item.status === 'pending').length
                : undefined;
            const backupBlock = _backupQueueBlock(matchedAdmin, now);
            let items = computeQueue({
                memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
                today: settingsUtil.today(), now, canSeeMatriculas, pendingEnrollments, viewer: matchedAdmin,
            }, {
                storage: await _storageQueueBlock(matchedAdmin), security: _securityQueueBlock(matchedAdmin, scope.students, { now }), backup: backupBlock,
                entregas: await _assignmentStorageQueueBlock(matchedAdmin, backupBlock),
                // Pendências dos provedores da fase 3: só as que a permissão de quem vê alcança.
                // O item que pede uma ação (somenteQuemAltera) fica fora da conta só de consulta.
                canAccess: (permissao, item) => canAccessAdminPermission(matchedAdmin, permissao)
                    && !(item && item.somenteQuemAltera && isReadOnlyAccount(matchedAdmin)),
            });
            const account = (db.memory.admins || []).find(a => a.email && matchedAdmin
                && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
            const snoozed = (account && account.preferences && account.preferences['dashboard.snoozed']) || {};
            // Como no sino: só o que a conta consegue abrir (B1). "Alunos sem nenhuma
            // avaliação" leva a Resultados (page.results) e "Dúvidas sem resposta" ao Fórum
            // (page.forum); o Professor auxiliar e a Secretaria não abrem essas telas. Para o
            // administrador e o professor nada muda (eles têm todas).
            items = items.filter(item => canAccessAdminPermission(matchedAdmin, item.permissao));
            items = items.filter(item => {
                // Item que não se adia (backup falhou ou atrasado, H4b): fica até resolver.
                if (item.adiavel === false) return true;
                const ts = Number(snoozed[item.id]);
                return !(Number.isFinite(ts) && now - ts < 86400000);
            });
            res.json(items);
        });
    });

    router.get('/api/admin/notifications', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const scopes = _notificationScopes(req, matchedAdmin);
            const multiClass = !String(req.query.studentClass || '').trim();
            const canSeeMatriculas = canApproveEnrollments(matchedAdmin);
            const account = (db.memory.admins || []).find(a => a.email && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
            const seen = new Set((account && account.preferences && account.preferences['notifications.seen']) || []);
            const today = settingsUtil.today();
            const now = Date.now();
            const items = [];
            scopes.forEach(scope => {
                const courseId = String(scope.courseId || (scope.cls && scope.cls.courseId) || '');
                const studentClass = String(scope.studentClass || (scope.cls && scope.cls.name) || '');
                // Matrículas pendentes são contadas pela turma pedida (o aluno pendente ainda
                // não está em `students` da turma).
                // No sino, só o que é da turma (os alertas da escola ficam na fila do painel).
                const queue = computeQueue({
                    memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
                    today, now, canSeeMatriculas: false, viewer: matchedAdmin,
                }, { security: _securityQueueBlock(matchedAdmin, scope.students, { adminOnly: false, now }) });
                if (canSeeMatriculas && scope.cls) {
                    const pending = _pendingEnrollmentsForClass(scope.cls);
                    if (pending.count) {
                        queue.push({
                            id: 'matriculas', tipo: 'matriculas', titulo: 'Solicitações de matrícula pendentes',
                            detalhe: 'aguardando aprovação · Matrículas', count: pending.count, tone: 'early',
                            href: '/matriculas', permissao: 'page.students', at: pending.at || null,
                        });
                    }
                }
                queue.filter(item => canAccessAdminPermission(matchedAdmin, item.permissao)
                    && !(item.somenteQuemAltera && isReadOnlyAccount(matchedAdmin))).forEach(item => {
                    const key = _notificationSeenKey(courseId, studentClass, item);
                    const courseName = (scope.course && scope.course.name) || courseId;
                    items.push({
                        id: `${item.id}@${courseId}::${studentClass}`,
                        type: item.tipo,
                        title: item.titulo,
                        text: item.detalhe || item.descricao || '',
                        // Modo instituição: curso e turma em linha própria, sem tomar o lugar da descrição.
                        context: multiClass ? [courseName, studentClass].filter(Boolean).join(' · ') : '',
                        count: item.count || 0,
                        tone: item.tone,
                        href: item.href,
                        at: Number(item.at) || null,
                        courseId, courseName, studentClass,
                        schoolId: (scope.course && scope.course.schoolId) || '',
                        period: (scope.cls && scope.cls.period) || '',
                        key,
                        unread: !seen.has(key),
                    });
                });
            });
            const limited = items.slice(0, 40);
            res.set('Cache-Control', 'no-store');
            // mensagensNovas: conversas com mensagem nova de aluno somadas em todas as turmas,
            // antes do corte de 40 itens (no modo instituição, com muitas turmas, o item
            // 'mensagens' de uma turma podia sair da lista e o menu mostrar menos; revisão do C14).
            const mensagensNovas = items.filter(item => item.type === 'mensagens')
                .reduce((sum, item) => sum + Math.max(0, Math.trunc(Number(item.count) || 0)), 0);
            res.json({ success: true, items: limited, unread: limited.filter(item => item.unread).length, mensagensNovas });
        });
    });

    router.post('/api/admin/notifications/seen', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const account = (db.memory.admins || []).find(a => a.email && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
            if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });
            // Só chaves no formato curso::turma::item:contagem; as antigas (item:contagem,
            // sem turma) marcavam como lida a pendência de outra turma e são descartadas.
            const keys = Array.isArray(req.body.keys)
                ? req.body.keys.map(String).filter(key => key.split('::').length === 3 && key.length <= 300).slice(0, 100)
                : [];
            const previous = ((account.preferences && account.preferences['notifications.seen']) || [])
                .map(String).filter(key => key.split('::').length === 3 && !keys.includes(key));
            account.preferences = { ...(account.preferences || {}), 'notifications.seen': [...previous, ...keys].slice(-NOTIFICATION_SEEN_LIMIT) };
            await db.save();
            res.json({ success: true });
        });
    });

    router.get('/api/admin/dashboard/trends', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const scope = _dashboardScope(req, matchedAdmin);
            // Sem a média das provas para quem não lê nota (Professor auxiliar).
            res.json(computeTrends({ memory: db.memory, students: scope.students, course: scope.course, cls: scope.cls, now: Date.now(), withGrades: canReadStudentGrades(matchedAdmin) }));
        });
    });

    return router;
}

module.exports = { createAdminDashboardRouter };
