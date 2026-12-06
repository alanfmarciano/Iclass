// Agregações sem varrer listas inteiras (fase 4: DES-16 do G5, decisão D13).
//
// AG21 (parte do log-activity): antes o POST /api/student/log-activity lia
// db.memory.proctoringLogs inteiro duas vezes a cada evento (repetido em menos de 1 s e
// "uma vez por tentativa"): com 50 mil registros, cerca de 100 mil leituras por saída de
// tela, na rota mais quente da prova. Agora a consulta usa o índice derivado
// backend/utils/proctoringIndex.js: a primeira chamada monta o índice e as seguintes
// leem só os registros novos. As leituras são contadas por um Proxy em volta da lista.
// As decisões continuam as de antes (mesmos casos do exam-focus-rule e do
// exam-monitor-attempts) e o índice se refaz quando a lista é trocada (restauração) ou
// encolhe (retenção), ou quando um registro muda no lugar (troca de e-mail).
//
// O D11 (trilha D) acrescenta aqui os casos das tendências do painel (dashboardAggregates).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-desempenho-agregacoes-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const authSessions = require('../../backend/utils/authSessions.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const { createProctoringIndex } = require('../../backend/utils/proctoringIndex.js');

let app;
const adminToken = 'admin-token-desempenho';
const studentClass = '3DES';
const courseId = 'curso-desempenho';
const examKey = 'Avaliacao_Desempenho';
const PASSWORD = 'Senha-da-prova-2026';
const ALICE = 'alice@desempenho.local';

const admin = req => req.set('x-admin-session', adminToken);
let aliceToken = '';
const asAlice = req => req.set('x-session-token', aliceToken);

function seed() {
    rateLimit.resetForTests();
    db.memory.admins = [{ email: 'admin@desempenho.local', name: 'Admin', role: 'admin', password: db.hashPassword('senha-administrativa') }];
    db.memory.adminSessions = { [adminToken]: { email: 'admin@desempenho.local', createdAt: Date.now(), lastSeen: Date.now() } };
    db.memory.students = [{ name: 'Alice Souza', email: ALICE, status: 'Ativo', password: db.hashPassword(PASSWORD), classes: [{ name: studentClass, courseId }] }];
    db.memory.sessions = {};
    aliceToken = authSessions.createStudentSession(db.memory, ALICE, { ip: '127.0.0.1', userAgent: 'Navegador de teste' });
    db.memory.courses = [{ id: courseId, structure: [{ name: 'Módulo', units: [{ avaliacaoKey: examKey }] }] }];
    db.memory.classes = [{ name: studentClass, courseId, releasedItems: {}, onlineExamConfigs: {}, examHistory: {} }];
    db.memory.evaluations = {
        [examKey]: {
            key: examKey,
            title: 'Prova de desempenho',
            questions: [1, 2].map(number => ({
                number,
                text: `Questão ${number}`,
                correctAnswer: 'A',
                alternatives: [{ letter: 'A', text: 'Certa', isCorrect: true }, { letter: 'B', text: 'Errada', isCorrect: false }],
            })),
        },
    };
    db.memory.submissions = [];
    db.memory.examApplications = [];
    db.memory.studentExamState = {};
    db.memory.proctoringLogs = [];
    db.memory.broadcastMessages = [];
    db.memory.auditLogs = [];
    db.memory.loginLogs = [];
    db.memory.attendance = [];
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => seed());
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const SNAPSHOT = [{
    version: 'A',
    questions: [1, 2].map(number => ({ originalNumber: number, text: `Questão ${number}`, alternatives: [{ letter: 'A', text: 'Certa' }, { letter: 'B', text: 'Errada' }] })),
}];

async function runningWithAttempt() {
    const history = await admin(request(app).post('/api/admin/exam-history/add')).send({
        studentClass, courseId, examKey, type: 'online', questionNumbers: [1, 2], printSnapshot: SNAPSHOT,
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    }).expect(200);
    const prepared = await admin(request(app).post('/api/admin/exam-applications')).send({
        studentClass, courseId, examKey, historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1 },
    });
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    const applicationId = prepared.body.application.id;
    await admin(request(app).post(`/api/admin/exam-applications/${applicationId}/control`)).send({ action: 'start' }).expect(200);
    await asAlice(request(app).get('/api/student/sync')).query({ email: ALICE, studentClass, courseId, examKey, applicationId }).expect(200);
    await asAlice(request(app).post(`/api/student/exam-applications/${applicationId}/start-attempt`)).send({}).expect(200);
    const state = Object.values(db.memory.studentExamState).find(item => item.applicationId === applicationId && item.studentEmail === ALICE);
    return { applicationId, attemptId: state.attemptId };
}

// Um ano de registros de foco de outras turmas e aplicações, mais alguns da Alice em outra
// aplicação e em outra tentativa (que não podem contar como repetidos desta).
function yearOfLogs(count, { applicationId, attemptId }) {
    const now = Date.now();
    const types = ['tab_blur', 'exam_return', 'focus_return', 'fullscreen_exit', 'exam_left', 'fullscreen_unsupported'];
    const logs = [];
    for (let index = 0; index < count; index++) {
        logs.push({
            id: `antigo-${index}`,
            studentEmail: `aluno${index % 400}@desempenho.local`,
            studentClass: '2DES',
            courseId,
            examKey: `Avaliacao_${index % 30}`,
            applicationId: `aplicacao-${index % 90}`,
            attemptId: `tentativa-${index % 1200}`,
            timestamp: now - 365 * 24 * 3600 * 1000 + index * 600,
            eventType: types[index % types.length],
            details: 'Registro antigo',
        });
    }
    logs.push({ id: 'alice-outra-aplicacao', studentEmail: ALICE, examKey, applicationId: 'aplicacao-anterior', attemptId: 'tentativa-anterior', timestamp: now - 100, eventType: 'exam_render_error', details: 'x' });
    logs.push({ id: 'alice-outra-tentativa', studentEmail: ALICE, examKey, applicationId, attemptId: `${attemptId}-anterior`, timestamp: now - 60000, eventType: 'fullscreen_unsupported', details: 'x' });
    return logs;
}

// Lista com contador: só as leituras por posição (logs[i]) contam, e só enquanto a rota
// decide. Ficam de fora a gravação em disco (dbWriter, chamada no fim da rota) e a foto
// da memória do verificador de gravações dos testes (ICLASS_VERIFY_SAVES, no começo de
// cada pedido), que não rodam assim no IClass da escola.
function countedList(items) {
    const counter = { on: false, reads: 0 };
    const proxy = new Proxy(items, {
        get(target, prop, receiver) {
            if (counter.on && typeof prop === 'string' && /^\d+$/.test(prop)) counter.reads += 1;
            return Reflect.get(target, prop, receiver);
        },
    });
    return { proxy, counter };
}

async function measured(counter, send) {
    await db.flush();
    const realSave = db.save;
    const realSnapshot = db.captureSaveSnapshot;
    db.save = (...args) => { counter.on = false; return realSave(...args); };
    db.captureSaveSnapshot = (...args) => {
        const on = counter.on;
        counter.on = false;
        try { return realSnapshot(...args); } finally { counter.on = on; }
    };
    counter.reads = 0;
    counter.on = true;
    try {
        const response = await send();
        return { response, reads: counter.reads };
    } finally {
        counter.on = false;
        db.save = realSave;
        db.captureSaveSnapshot = realSnapshot;
        await db.flush();
    }
}

// O pedido seguinte chega "na hora" (a deduplicação de 1 s não depende da velocidade da
// máquina que roda o teste): o último registro da Alice destes tipos fica com o horário
// de agora. Lê só o fim da lista, fora da contagem.
function justNow(list, types) {
    for (let index = list.length - 1; index >= Math.max(0, list.length - 20); index--) {
        const log = list[index];
        if (log && log.studentEmail === ALICE && types.includes(log.eventType)) {
            log.timestamp = Date.now();
            return;
        }
    }
}

function logActivity({ applicationId, attemptId }, eventType, details, extra = {}) {
    return asAlice(request(app).post('/api/student/log-activity')).send({
        email: ALICE, studentClass, courseId, examKey, applicationId, attemptId, eventType, details, ...extra,
    });
}

test('[UC-DESEMPENHO-006] log-activity com 50 mil registros de foco: depois da primeira chamada, cada evento lê menos de 200 registros, com as mesmas decisões de antes', async () => {
    const attempt = await runningWithAttempt();
    const { proxy, counter } = countedList(yearOfLogs(50000, attempt));
    db.memory.proctoringLogs = proxy;
    // O ano de registros já está no disco (a primeira gravação deles não entra na conta do
    // tempo entre os eventos, que decide a deduplicação de 1 s).
    await db.save({ only: ['proctoringLogs'] });
    await db.flush();

    // Primeira chamada: monta o índice (lê a lista uma vez).
    const first = await measured(counter, () => logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a'));
    assert.equal(first.response.status, 200, JSON.stringify(first.response.body));
    assert.equal(first.response.body.deduplicated, undefined, 'o erro de outra aplicação não conta');
    assert.ok(first.reads <= 50100, `primeira chamada: ${first.reads} leituras`);

    // O mesmo evento em menos de 1 s: repetido (antes: uma ou duas varreduras da lista inteira).
    justNow(proxy, ['exam_render_error']);
    const second = await measured(counter, () => logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a'));
    assert.equal(second.response.body.deduplicated, true);
    assert.ok(second.reads < 200, `segunda chamada: ${second.reads} leituras (antes: a lista inteira, uma ou duas vezes)`);

    // "Dispositivo sem tela cheia" uma vez por tentativa: a de outra tentativa não conta;
    // a segunda desta é repetida, mesmo depois de 1 s.
    const unsupported = await measured(counter, () => logActivity(attempt, 'fullscreen_unsupported', 'Dispositivo sem tela cheia: a prova seguiu sem ela'));
    assert.equal(unsupported.response.body.deduplicated, undefined);
    assert.ok(unsupported.reads < 200, `tela cheia: ${unsupported.reads} leituras`);
    proxy.forEach(log => { if (log.studentEmail === ALICE) log.timestamp -= 5000; });
    const unsupportedAgain = await measured(counter, () => logActivity(attempt, 'fullscreen_unsupported', 'Dispositivo sem tela cheia: a prova seguiu sem ela'));
    assert.equal(unsupportedAgain.response.body.deduplicated, true);
    assert.ok(unsupportedAgain.reads < 200, `tela cheia de novo: ${unsupportedAgain.reads} leituras`);

    // Saída, repetida em menos de 1 s (a janela e a aba juntas): uma só; e a volta.
    const exit = await measured(counter, () => logActivity(attempt, 'tab_blur', 'Janela perdeu o foco'));
    assert.equal(exit.response.body.locked, true);
    justNow(proxy, ['tab_blur']);
    const sameExit = await measured(counter, () => logActivity(attempt, 'tab_blur', 'Aba oculta'));
    assert.equal(sameExit.response.body.deduplicated, true);
    assert.ok(sameExit.reads < 200, `saída repetida: ${sameExit.reads} leituras`);
    const back = await measured(counter, () => logActivity(attempt, 'exam_return', 'Voltou à prova'));
    assert.equal(back.response.body.locked, false);
    // A volta repetida (foco e aba avisam juntos) cai na mesma volta, gravada como focus_return.
    justNow(proxy, ['focus_return']);
    const sameBack = await measured(counter, () => logActivity(attempt, 'exam_return', 'Voltou à prova'));
    assert.equal(sameBack.response.body.deduplicated, true);
    assert.ok(sameBack.reads < 200, `volta repetida: ${sameBack.reads} leituras`);
    // Saída logo depois da volta: outra saída (a deduplicação de 1 s não passa da liberação).
    const nextExit = await measured(counter, () => logActivity(attempt, 'tab_blur', 'Aba oculta'));
    assert.equal(nextExit.response.body.deduplicated, undefined);
    assert.equal(nextExit.response.body.locked, true);

    const own = proxy.filter(log => log.studentEmail === ALICE && log.applicationId === attempt.applicationId);
    assert.deepEqual(own.map(log => log.eventType),
        ['fullscreen_unsupported', 'exam_render_error', 'fullscreen_unsupported', 'tab_blur', 'focus_return', 'tab_blur']);
});

test('[UC-DESEMPENHO-006] o índice se refaz quando a lista é trocada (restauração) ou encolhe (retenção)', async () => {
    const attempt = await runningWithAttempt();
    const first = await logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a').expect(200);
    assert.equal(first.body.deduplicated, undefined);
    assert.equal((await logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a').expect(200)).body.deduplicated, true);

    // Restauração de um backup de antes do evento: lista nova, sem ele. O mesmo evento
    // agora é o primeiro (o índice da lista antiga não vale).
    db.memory.proctoringLogs = db.memory.proctoringLogs.filter(log => log.eventType !== 'exam_render_error');
    assert.equal((await logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a').expect(200)).body.deduplicated, undefined);
    assert.equal((await logActivity(attempt, 'fullscreen_unsupported', 'Dispositivo sem tela cheia: a prova seguiu sem ela').expect(200)).body.deduplicated, undefined);
    assert.equal((await logActivity(attempt, 'fullscreen_unsupported', 'Dispositivo sem tela cheia: a prova seguiu sem ela').expect(200)).body.deduplicated, true);

    // A retenção (ou a exclusão do aluno) tira registros da mesma lista: encolheu, refaz.
    const logs = db.memory.proctoringLogs;
    for (let index = logs.length - 1; index >= 0; index--) {
        if (logs[index].eventType === 'fullscreen_unsupported' || logs[index].eventType === 'exam_render_error') logs.splice(index, 1);
    }
    assert.equal((await logActivity(attempt, 'fullscreen_unsupported', 'Dispositivo sem tela cheia: a prova seguiu sem ela').expect(200)).body.deduplicated, undefined);
    assert.equal((await logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a').expect(200)).body.deduplicated, undefined);

    // Tirou um do meio e outro entrou no fim (mesmo tamanho): o último mudou, refaz.
    const removed = logs.findIndex(log => log.eventType === 'exam_render_error');
    logs.splice(removed, 1);
    logs.push({ id: 'outro', studentEmail: 'outro@desempenho.local', examKey, applicationId: attempt.applicationId, attemptId: 'x', timestamp: Date.now(), eventType: 'tab_blur', details: 'x' });
    assert.equal((await logActivity(attempt, 'exam_render_error', 'Erro técnico na tela da prova: a').expect(200)).body.deduplicated, undefined);
});

// Varredura de antes (a regra da rota até a fase 3), para comparar com o índice.
function naiveLatest(logs, { email, types, applicationId, examKey: key }) {
    let best = null;
    for (const log of logs) {
        if (!log || log.studentEmail !== email || !types.has(log.eventType)) continue;
        if (applicationId != null ? log.applicationId !== applicationId : log.examKey !== key) continue;
        const ts = Number(log.timestamp || 0);
        if (!Number.isNaN(ts) && (best === null || ts > best)) best = ts;
    }
    return best;
}

function naiveAttempt(logs, { email, types, applicationId, examKey: key, attemptId }) {
    return logs.some(log => log && log.studentEmail === email && types.has(log.eventType)
        && (applicationId != null ? log.applicationId === applicationId : log.examKey === key)
        && (attemptId ? log.attemptId === attemptId : !log.attemptId));
}

test('[UC-DESEMPENHO-006] índice derivado dá o mesmo resultado da varredura, com acréscimos, troca, encolhimento e mudança no lugar', () => {
    let seedValue = 7;
    const random = () => { seedValue = (seedValue * 1103515245 + 12345) % 2147483648; return seedValue / 2147483648; };
    const pick = list => list[Math.floor(random() * list.length)];
    const emails = ['a@x', 'b@x', 'c@x'];
    const types = ['tab_blur', 'exam_return', 'focus_return', 'fullscreen_unsupported'];
    const apps = ['app-1', 'app-2', null];
    const exams = ['P1', 'P2'];
    const attempts = ['t1', 't2', null, ''];
    let serial = 0;
    const makeLog = () => ({
        id: `l${serial++}`,
        studentEmail: pick(emails),
        eventType: pick(types),
        applicationId: pick(apps),
        examKey: pick(exams),
        attemptId: pick(attempts),
        timestamp: random() < 0.05 ? 'ruim' : Math.floor(random() * 100000),
    });
    const index = createProctoringIndex({ attemptEvents: ['fullscreen_unsupported'] });
    let logs = Array.from({ length: 300 }, makeLog);
    const check = label => {
        for (const email of emails) {
            for (const typeList of [['tab_blur'], ['exam_return', 'focus_return'], ['fullscreen_unsupported']]) {
                for (const applicationId of ['app-1', 'app-2', null]) {
                    for (const key of exams) {
                        const scope = { email, types: new Set(typeList), applicationId, examKey: key };
                        assert.equal(index.latestTimestamp(logs, scope), naiveLatest(logs, scope), `${label}: ${JSON.stringify({ ...scope, types: typeList })}`);
                        if (typeList[0] !== 'fullscreen_unsupported') continue;
                        for (const attemptId of ['t1', 't2', null]) {
                            assert.equal(index.hasAttemptEvent(logs, { ...scope, attemptId }), naiveAttempt(logs, { ...scope, attemptId }), `${label}: tentativa ${attemptId}`);
                        }
                    }
                }
            }
        }
    };
    check('montado');
    for (let round = 0; round < 20; round++) {
        const action = round % 5;
        if (action === 0) for (let i = 0; i < 15; i++) logs.push(makeLog());
        else if (action === 1) logs = logs.filter(() => random() > 0.2); // lista nova (restauração, retenção)
        else if (action === 2) logs.splice(Math.floor(random() * logs.length), 3); // encolheu no lugar
        else if (action === 3) logs.forEach(log => { if (log.studentEmail === 'a@x' && random() < 0.5) log.studentEmail = 'b@x'; }); // troca de e-mail no lugar
        else { logs.splice(Math.floor(random() * logs.length), 1); logs.push(makeLog()); } // mesmo tamanho, último novo
        check(`rodada ${round}`);
    }
    // Lista vazia e fora do formato.
    assert.equal(index.latestTimestamp([], { email: 'a@x', types: ['tab_blur'], applicationId: null, examKey: 'P1' }), null);
    assert.equal(index.latestTimestamp(null, { email: 'a@x', types: ['tab_blur'], applicationId: null, examKey: 'P1' }), null);
    assert.equal(index.hasAttemptEvent(undefined, { email: 'a@x', types: ['fullscreen_unsupported'], applicationId: null, examKey: 'P1', attemptId: 't1' }), false);
});

test('[UC-DESEMPENHO-006] acréscimos não refazem o índice: só os registros novos são lidos', () => {
    const index = createProctoringIndex({ attemptEvents: ['fullscreen_unsupported'] });
    const items = Array.from({ length: 10000 }, (_, i) => ({ studentEmail: `a${i % 50}@x`, eventType: 'tab_blur', applicationId: 'app', examKey: 'P', attemptId: `t${i % 50}`, timestamp: i }));
    const { proxy, counter } = countedList(items);
    const scope = { email: 'a7@x', types: ['tab_blur'], applicationId: 'app', examKey: 'P' };
    counter.on = true;
    assert.equal(index.latestTimestamp(proxy, scope), 9957);
    assert.equal(index.buildCount(), 1);
    assert.ok(counter.reads <= 10001, `montagem: ${counter.reads}`);
    for (let round = 0; round < 50; round++) {
        proxy.push({ studentEmail: 'a7@x', eventType: 'tab_blur', applicationId: 'app', examKey: 'P', attemptId: 't7', timestamp: 20000 + round });
        counter.reads = 0;
        assert.equal(index.latestTimestamp(proxy, scope), 20000 + round);
        assert.ok(counter.reads <= 3, `rodada ${round}: ${counter.reads} leituras`);
    }
    assert.equal(index.buildCount(), 1, 'nenhuma remontagem só com acréscimos');
    counter.on = false;
});
