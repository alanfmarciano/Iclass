// Evento de antifraude da prova com eventId (fase 4, AG21: ENG-19 do G6, decisão D11 e
// contrato C-G6-5).
//
// O navegador manda cada evento do log-activity com um eventId (web/src/lib/
// examEventOutbox.js) e tenta de novo quando a resposta não chega. Antes, se o primeiro
// pedido chegava e só a resposta se perdia, a nova tentativa virava outro registro: a
// saída aparecia duas vezes no Monitor e, depois de o aluno voltar, travava a prova de
// novo e gastava mais uma das voltas sozinhas. Agora:
// - o mesmo eventId na mesma tentativa do aluno é respondido com a situação atual
//   ({ success, deduplicated: true, locked, returnSeconds, accommodation }), sem gravar;
// - eventIds diferentes gravam dois registros; sem eventId tudo funciona como antes
//   (inclusive a deduplicação de 1 s);
// - a memória é por aluno e tentativa (200 ids, 2 h), e o pedido recusado não conta;
// - eventId fora do formato (texto até 64, letras sem acento, dígitos e '-') recebe 400.
// Sem pausas fixas (regra do A23): o tempo passa recuando as marcas gravadas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-log-activity-dedupe-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const authSessions = require('../../backend/utils/authSessions.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const { RECENT_EVENT_IDS_PER_SCOPE, RECENT_EVENT_IDS_TTL_MS, createRecentEventIds } = require('../../backend/utils/proctoringIndex.js');

let app;
const adminToken = 'admin-token-log-activity-dedupe';
const studentClass = '3DES';
const courseId = 'curso-dedupe';
const examKey = 'Avaliacao_Dedupe';
const PASSWORD = 'Senha-da-prova-2026';
const ALICE = 'alice@dedupe.local';
const BRUNO = 'bruno@dedupe.local';

const admin = req => req.set('x-admin-session', adminToken);
const tokens = {};
const asStudent = (req, email) => req.set('x-session-token', tokens[email]);
// Cada teste usa eventIds próprios: a memória do servidor dura o processo inteiro.
let serial = 0;
const newEventId = () => `evento-${process.pid}-${++serial}-${Math.random().toString(36).slice(2, 10)}`;

function seed() {
    rateLimit.resetForTests();
    db.memory.admins = [{ email: 'admin@dedupe.local', name: 'Admin', role: 'admin', password: db.hashPassword('senha-administrativa') }];
    db.memory.adminSessions = { [adminToken]: { email: 'admin@dedupe.local', createdAt: Date.now(), lastSeen: Date.now() } };
    const student = (name, email) => ({ name, email, status: 'Ativo', password: db.hashPassword(PASSWORD), classes: [{ name: studentClass, courseId }] });
    db.memory.students = [student('Alice Souza', ALICE), student('Bruno Lima', BRUNO)];
    db.memory.sessions = {};
    [ALICE, BRUNO].forEach(email => {
        tokens[email] = authSessions.createStudentSession(db.memory, email, { ip: '127.0.0.1', userAgent: 'Navegador de teste' });
    });
    db.memory.courses = [{ id: courseId, structure: [{ name: 'Módulo', units: [{ avaliacaoKey: examKey }] }] }];
    db.memory.classes = [{ name: studentClass, courseId, releasedItems: {}, onlineExamConfigs: {}, examHistory: {} }];
    db.memory.evaluations = {
        [examKey]: {
            key: examKey,
            title: 'Prova da fila de eventos',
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

async function running() {
    const history = await admin(request(app).post('/api/admin/exam-history/add')).send({
        studentClass, courseId, examKey, type: 'online', questionNumbers: [1, 2], printSnapshot: SNAPSHOT,
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    }).expect(200);
    const prepared = await admin(request(app).post('/api/admin/exam-applications')).send({
        studentClass, courseId, examKey, historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1 },
    });
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    const started = await admin(request(app).post(`/api/admin/exam-applications/${prepared.body.application.id}/control`)).send({ action: 'start' }).expect(200);
    return db.memory.examApplications.find(item => item.id === started.body.application.id);
}

async function begin(email, applicationId) {
    await asStudent(request(app).get('/api/student/sync'), email).query({ email, studentClass, courseId, examKey, applicationId }).expect(200);
    const started = await asStudent(request(app).post(`/api/student/exam-applications/${applicationId}/start-attempt`), email).send({});
    assert.equal(started.status, 200, JSON.stringify(started.body));
}

function openState(email, applicationId) {
    return Object.values(db.memory.studentExamState).find(state => state.applicationId === applicationId && state.studentEmail === email && state.status !== 'submitted');
}

function logsOf(type, email = ALICE) {
    return db.memory.proctoringLogs.filter(log => log.eventType === type && log.studentEmail === email);
}

function activity(email, application, eventType, details, extra = {}) {
    const state = openState(email, application.id);
    return asStudent(request(app).post('/api/student/log-activity'), email).send({
        email, studentClass, courseId, examKey, applicationId: application.id, attemptId: state?.attemptId || null,
        eventType, details, ...extra,
    });
}

// O tempo passa sem pausa fixa: a saída e os registros ficam `ms` mais antigos.
function age(email, application, ms) {
    const state = openState(email, application.id);
    if (state?.focusExit) state.focusExit.at -= ms;
    if (Number(state?.focusLockedAt) > 0) state.focusLockedAt -= ms;
    db.memory.proctoringLogs.forEach(log => {
        if (log.studentEmail === email) log.timestamp = Number(log.timestamp || 0) - ms;
    });
}

test('[UC-DESEMPENHO-007] o mesmo eventId na mesma tentativa grava um registro só e responde a situação atual; eventIds diferentes gravam dois; sem eventId funciona como antes', async () => {
    const application = await running();
    await begin(ALICE, application.id);

    // A saída chegou, a resposta se perdeu e a fila tentou de novo 2 s depois.
    const exitId = newEventId();
    const first = await activity(ALICE, application, 'tab_blur', 'Aba oculta', { eventId: exitId }).expect(200);
    assert.deepEqual(first.body, { success: true, locked: true, returnSeconds: 60, accommodation: false });
    age(ALICE, application, 2000);
    const retried = await activity(ALICE, application, 'tab_blur', 'Aba oculta', { eventId: exitId }).expect(200);
    // A situação atual: travada, com o que falta do prazo de volta.
    assert.deepEqual(retried.body, { success: true, deduplicated: true, locked: true, returnSeconds: 58, accommodation: false });
    assert.equal(logsOf('tab_blur').length, 1, 'uma saída só no Monitor');
    assert.equal(openState(ALICE, application.id).focusExits, 1, 'contada uma vez no limite de voltas');

    // A volta destrava; a nova tentativa atrasada da mesma saída não trava de novo (antes
    // virava "outra saída": prova travada e mais uma volta gasta).
    const returnId = newEventId();
    const back = await activity(ALICE, application, 'exam_return', 'Voltou à prova', { eventId: returnId }).expect(200);
    assert.equal(back.body.locked, false);
    age(ALICE, application, 2000);
    const late = await activity(ALICE, application, 'tab_blur', 'Aba oculta', { eventId: exitId }).expect(200);
    assert.deepEqual(late.body, { success: true, deduplicated: true, locked: false, returnSeconds: null, accommodation: false });
    const lateReturn = await activity(ALICE, application, 'exam_return', 'Voltou à prova', { eventId: returnId }).expect(200);
    assert.equal(lateReturn.body.deduplicated, true);
    const state = openState(ALICE, application.id);
    assert.equal(state.focusLocked, false);
    assert.equal(state.focusExits, 1);
    assert.equal(logsOf('tab_blur').length, 1);
    assert.equal(logsOf('focus_return').length, 1);

    // Outra saída de verdade (eventId novo) grava e trava.
    const again = await activity(ALICE, application, 'tab_blur', 'Janela perdeu o foco', { eventId: newEventId() }).expect(200);
    assert.equal(again.body.locked, true);
    assert.equal(again.body.deduplicated, undefined);
    assert.equal(logsOf('tab_blur').length, 2);
    assert.equal(openState(ALICE, application.id).focusExits, 2);

    // Sem eventId (navegador de antes da fila): como antes, inclusive a deduplicação de 1 s.
    logsOf('tab_blur').at(-1).timestamp = Date.now(); // chega "na hora", em qualquer máquina
    const legacy = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(legacy.body.deduplicated, true, 'a mesma saída em menos de 1 s');
    assert.equal(logsOf('tab_blur').length, 2);
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'exam_render_error', 'Erro técnico na tela da prova: x').expect(200);
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'exam_render_error', 'Erro técnico na tela da prova: x').expect(200);
    assert.equal(logsOf('exam_render_error').length, 2, 'sem eventId, dois eventos separados por mais de 1 s gravam dois');
    // Texto vazio vale como sem eventId.
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'exam_render_error', 'Erro técnico na tela da prova: y', { eventId: '' }).expect(200);
    assert.equal(logsOf('exam_render_error').length, 3);
});

test('[UC-DESEMPENHO-007] a memória do eventId é por aluno e tentativa; o pedido recusado não conta; o formato é conferido', async () => {
    const application = await running();
    await begin(ALICE, application.id);
    await begin(BRUNO, application.id);

    // O mesmo eventId de outro aluno (outra tentativa) é outro evento.
    const shared = newEventId();
    await activity(ALICE, application, 'exam_render_error', 'Erro técnico na tela da prova: a', { eventId: shared }).expect(200);
    const other = await activity(BRUNO, application, 'exam_render_error', 'Erro técnico na tela da prova: b', { eventId: shared }).expect(200);
    assert.equal(other.body.deduplicated, undefined);
    assert.equal(logsOf('exam_render_error', ALICE).length, 1);
    assert.equal(logsOf('exam_render_error', BRUNO).length, 1);

    // Recusado (aplicação que não existe): nada gravado e o eventId continua livre.
    const refusedId = newEventId();
    const missing = await asStudent(request(app).post('/api/student/log-activity'), ALICE).send({
        email: ALICE, studentClass, courseId, examKey, applicationId: 'aplicacao-que-nao-existe', attemptId: null,
        eventType: 'exam_left', details: 'Saiu', eventId: refusedId,
    });
    assert.equal(missing.status, 404);
    const accepted = await activity(ALICE, application, 'exam_left', 'Aluno saiu usando o botão da prova', { eventId: refusedId }).expect(200);
    assert.equal(accepted.body.deduplicated, undefined);
    assert.equal(logsOf('exam_left').length, 1);

    // Sem tentativa aberta (o evento chegou depois da entrega): a memória fica por aluno e
    // aplicação, e o repetido também não grava.
    const before = db.memory.proctoringLogs.length;
    delete db.memory.studentExamState[Object.keys(db.memory.studentExamState).find(key => db.memory.studentExamState[key].studentEmail === BRUNO)];
    const lateId = newEventId();
    const noAttempt = { email: BRUNO, studentClass, courseId, examKey, applicationId: application.id, attemptId: null, eventType: 'exam_update_reload', details: 'Recarregou', eventId: lateId };
    await asStudent(request(app).post('/api/student/log-activity'), BRUNO).send(noAttempt).expect(200);
    db.memory.proctoringLogs.forEach(log => { log.timestamp -= 5000; });
    const repeated = await asStudent(request(app).post('/api/student/log-activity'), BRUNO).send(noAttempt).expect(200);
    assert.equal(repeated.body.deduplicated, true);
    assert.equal(db.memory.proctoringLogs.length, before + 1);

    // Formato: texto curto com letras sem acento, dígitos e '-' (o crypto.randomUUID e a
    // reserva da fila). Fora disso, 400 com o campo e nada gravado.
    const count = db.memory.proctoringLogs.length;
    for (const eventId of ['com espaço', 'ação', 'a'.repeat(65), 42, { id: 'x' }, '../x']) {
        const bad = await activity(ALICE, application, 'tab_blur', 'Aba oculta', { eventId });
        assert.equal(bad.status, 400, `eventId ${JSON.stringify(eventId)}`);
        assert.equal(bad.body.field, 'eventId');
    }
    assert.equal(db.memory.proctoringLogs.length, count);
    await activity(ALICE, application, 'tab_blur', 'Aba oculta', { eventId: 'a'.repeat(64) }).expect(200);
    await activity(ALICE, application, 'exam_render_error', 'x', { eventId: null }).expect(200);
});

test('[UC-DESEMPENHO-007] memória dos eventId: 200 por tentativa, 2 h cada, e os vencidos saem', () => {
    assert.equal(RECENT_EVENT_IDS_PER_SCOPE, 200);
    assert.equal(RECENT_EVENT_IDS_TTL_MS, 2 * 60 * 60 * 1000);
    const memory = createRecentEventIds();
    const t0 = 1_000_000;
    for (let index = 0; index < 201; index++) memory.remember('aluno|tentativa-1', `id-${index}`, t0 + index);
    assert.equal(memory.seen('aluno|tentativa-1', 'id-0', t0 + 300), false, 'o mais antigo sai depois do 200º');
    assert.equal(memory.seen('aluno|tentativa-1', 'id-1', t0 + 300), true);
    assert.equal(memory.seen('aluno|tentativa-1', 'id-200', t0 + 300), true);
    assert.equal(memory.seen('aluno|tentativa-2', 'id-1', t0 + 300), false, 'outra tentativa');
    assert.equal(memory.size(), 200);

    // Lembrado de novo vai para o fim: não é o próximo a sair.
    memory.remember('aluno|tentativa-1', 'id-1', t0 + 400);
    memory.remember('aluno|tentativa-1', 'id-novo', t0 + 401);
    assert.equal(memory.seen('aluno|tentativa-1', 'id-1', t0 + 500), true);
    assert.equal(memory.seen('aluno|tentativa-1', 'id-2', t0 + 500), false);

    // Depois de 2 h não vale mais, e a limpeza tira os vencidos de todas as tentativas.
    const later = t0 + RECENT_EVENT_IDS_TTL_MS + 1000;
    assert.equal(memory.seen('aluno|tentativa-1', 'id-novo', later), false);
    memory.remember('aluno|tentativa-3', 'id-x', later);
    assert.equal(memory.size(), 1);
    assert.equal(memory.seen('aluno|tentativa-3', 'id-x', later + 1), true);
    assert.equal(memory.seen(null, 'id-x', later + 1), false);
    assert.equal(memory.seen('aluno|tentativa-3', null, later + 1), false);
});
