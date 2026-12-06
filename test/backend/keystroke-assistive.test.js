// Teclas de acessibilidade na prova não são atalho suspeito (fase 4, AG16: lacuna ACS-03,
// decisão D11 do G1).
//
// O zoom do navegador (Ctrl e '=', '+', '-', '_', '0'; Cmd no Mac), a lupa do Windows
// (Win e '+', '=', '-') e as teclas modificadoras sozinhas (Control, Alt, Shift, AltGraph)
// chegavam do navegador com o código antigo da prova como kind 'shortcut' e suspicious
// true, e o Monitor mostrava o selo vermelho de "comandos suspeitos". O servidor reaplica
// a lista (isAssistiveKey): no modo 'tudo' elas ficam como tecla comum, sem suspeita; no
// modo 'eventos' (o padrão) nem são gravadas. O resto continua como estava: Ctrl+C, a tecla
// Windows sozinha e Alt+Tab continuam suspeitos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-keystroke-assistive-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const policy = require('../../backend/utils/keystrokePolicy.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const authSessions = require('../../backend/utils/authSessions.js');

let app;
const adminToken = 'admin-token-teclas-acessiveis';
const adminEmail = 'admin@teclas-acessiveis.local';
const studentClass = 'Turma Lupa';
const courseId = 'curso-lupa';
const examKey = 'Avaliacao_Lupa';
const STUDENT = 'rui@teclas-acessiveis.local';
let token;

// Lote como o código antigo da prova mandava: tudo com modificador era 'shortcut' suspeito.
const ASSISTIVE = [
    { seq: 1, key: '=', code: 'Equal', mods: 'Ctrl', kind: 'shortcut', suspicious: true },
    { seq: 2, key: '-', code: 'Minus', mods: 'Ctrl', kind: 'shortcut', suspicious: true },
    { seq: 3, key: '0', code: 'Digit0', mods: 'Ctrl', kind: 'shortcut', suspicious: true },
    { seq: 4, key: '+', code: 'Equal', mods: 'Ctrl+Shift', kind: 'shortcut', suspicious: true },
    { seq: 5, key: 'Control', code: 'ControlLeft', mods: 'Ctrl', kind: 'shortcut', suspicious: true },
    { seq: 6, key: 'Alt', code: 'AltLeft', mods: 'Alt', kind: 'shortcut', suspicious: true },
    { seq: 7, key: '+', code: 'NumpadAdd', mods: 'Meta', kind: 'shortcut', suspicious: true },
    { seq: 8, key: '-', code: 'Minus', mods: 'Meta', kind: 'shortcut', suspicious: true },
    { seq: 9, key: 'AltGraph', code: 'AltRight', mods: 'AltGr', kind: 'key', suspicious: true },
];
const SUSPICIOUS = [
    { seq: 10, key: 'c', code: 'KeyC', mods: 'Ctrl', kind: 'shortcut', suspicious: true },
    { seq: 11, key: 'Meta', code: 'MetaLeft', mods: 'Meta', kind: 'shortcut', suspicious: true },
    { seq: 12, key: 'Tab', code: 'Tab', mods: 'Alt', kind: 'shortcut', suspicious: true },
];

function admin(method, url) {
    return request(app)[method](url).set('x-admin-session', adminToken);
}

test.before(async () => {
    await db.init();
    app = createApp();
    db.memory.admins = [{ email: adminEmail, name: 'Admin', role: 'admin', password: db.hashPassword('senha-administrativa') }];
    db.memory.adminSessions = { [adminToken]: { email: adminEmail, createdAt: Date.now(), lastSeen: Date.now() } };
    db.memory.students = [{ name: 'Rui', email: STUDENT, status: 'Ativo', classes: [{ name: studentClass, courseId }] }];
    db.memory.sessions = {};
    token = authSessions.createStudentSession(db.memory, STUDENT, { ip: '127.0.0.1', userAgent: 'Navegador de teste' });
    db.memory.courses = [{ id: courseId, structure: [{ name: 'Módulo', units: [{ avaliacaoKey: examKey }] }] }];
    db.memory.classes = [{ name: studentClass, courseId, releasedItems: {}, onlineExamConfigs: {}, examHistory: {} }];
    db.memory.evaluations = {
        [examKey]: {
            key: examKey,
            title: 'Prova da lupa',
            questions: [1, 2].map(number => ({
                number,
                text: `Questão ${number}`,
                correctAnswer: 'A',
                alternatives: ['A', 'B'].map(letter => ({ letter, text: `Alternativa ${letter}`, isCorrect: letter === 'A' })),
            })),
        },
    };
    db.memory.submissions = [];
    db.memory.examApplications = [];
    db.memory.studentExamState = {};
    db.memory.proctoringLogs = [];
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

async function prepareAndStart(keystrokeMode) {
    const history = await admin('post', '/api/admin/exam-history/add').send({
        studentClass, courseId, examKey, type: 'online', questionNumbers: [1, 2],
        printSnapshot: [{
            version: 'A',
            questions: [1, 2].map(number => ({
                originalNumber: number,
                text: `Questão ${number}`,
                alternatives: ['A', 'B'].map(letter => ({ letter, text: `Alternativa ${letter}` })),
            })),
        }],
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    }).expect(200);
    const created = await admin('post', '/api/admin/exam-applications').send({
        studentClass, courseId, examKey, historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, durationMinutes: 30, keystrokeMode },
    }).expect(201);
    await admin('post', `/api/admin/exam-applications/${created.body.application.id}/control`).send({ action: 'start' }).expect(200);
    return created.body.application;
}

async function finish(application) {
    await admin('post', `/api/admin/exam-applications/${application.id}/control`).send({ action: 'finish', inProgressPolicy: 'discard' }).expect(200);
}

function sendKeys(application, events) {
    return request(app).post('/api/student/log-keystrokes').set('x-session-token', token)
        .send({ email: STUDENT, studentClass, courseId, examKey, applicationId: application.id, events });
}

async function stored(application) {
    const page = await db.keystrokes.query({ email: STUDENT, examKey, applicationId: application.id, limit: 100 });
    return page.events;
}

test('[UC-FOCO-008] isAssistiveKey: zoom, lupa do Windows e modificador sozinho; o resto continua atalho', () => {
    for (const event of ASSISTIVE) assert.equal(policy.isAssistiveKey(event), true, JSON.stringify(event));
    assert.equal(policy.isAssistiveKey({ key: '_', mods: 'Ctrl+Shift' }), true);
    assert.equal(policy.isAssistiveKey({ key: '=', mods: 'Meta' }), true, 'Cmd e = no Mac, Win e = no Windows');
    assert.equal(policy.isAssistiveKey({ key: 'Shift', mods: 'Shift' }), true);
    for (const event of SUSPICIOUS) assert.equal(policy.isAssistiveKey(event), false, JSON.stringify(event));
    // Ctrl com Alt não é zoom; Ctrl e Meta juntos também não; tecla sem modificador é digitação.
    assert.equal(policy.isAssistiveKey({ key: '0', mods: 'Ctrl+Alt' }), false);
    assert.equal(policy.isAssistiveKey({ key: '+', mods: 'Ctrl+Meta' }), false);
    assert.equal(policy.isAssistiveKey({ key: '0', mods: '' }), false);
    assert.equal(policy.isAssistiveKey({ key: 'Control', mods: 'Ctrl+Meta' }), false, 'com a tecla Windows é atalho do sistema');
    assert.equal(policy.isAssistiveKey(null), false);
    assert.equal(policy.isAssistiveKey({ key: 7 }), false);
    // O modo 'eventos' não guarda nenhuma delas (a lupa com Win antes entrava como 'shortcut').
    assert.deepEqual(policy.filterKeystrokeEvents('eventos', [...ASSISTIVE, ...SUSPICIOUS]).map(event => event.seq), [10, 11, 12]);
    const all = policy.filterKeystrokeEvents('tudo', [...ASSISTIVE, ...SUSPICIOUS]);
    assert.deepEqual(all.filter(event => event.suspicious).map(event => event.seq), [10, 11, 12]);
    assert.ok(all.filter(event => event.seq <= 9).every(event => event.kind === 'key'));
});

test("[UC-FOCO-008] modo 'tudo': o lote do código antigo grava zoom e lupa como tecla comum, sem suspeita; o Monitor não acusa", async () => {
    const application = await prepareAndStart('tudo');
    const response = await sendKeys(application, [...ASSISTIVE, ...SUSPICIOUS]).expect(200);
    assert.equal(response.body.inserted, ASSISTIVE.length + SUSPICIOUS.length);
    const events = await stored(application);
    const bySeq = new Map(events.map(event => [event.seq, event]));
    for (const { seq } of ASSISTIVE) {
        assert.equal(bySeq.get(seq).suspicious, false, `seq ${seq} sem suspeita`);
        assert.equal(bySeq.get(seq).kind, 'key', `seq ${seq} como tecla comum`);
    }
    assert.equal(bySeq.get(10).suspicious, true, 'Ctrl+C continua suspeito');
    assert.equal(bySeq.get(10).kind, 'shortcut');
    assert.equal(bySeq.get(11).suspicious, true, 'a tecla Windows sozinha continua suspeita');
    assert.equal(bySeq.get(12).suspicious, true, 'Alt+Tab continua suspeito');

    const monitor = await admin('get', `/api/admin/monitor-status/${encodeURIComponent(studentClass)}/${encodeURIComponent(examKey)}`)
        .query({ courseId, applicationId: application.id }).expect(200);
    const row = monitor.body.find(item => item.email === STUDENT);
    assert.ok(row, 'o aluno aparece no Monitor');
    assert.equal(row.suspiciousCount, SUSPICIOUS.length, 'o selo conta só os três atalhos de verdade');
    await finish(application);
});

test("[UC-FOCO-008] modo 'eventos' (padrão): zoom e lupa nem são gravados; Ctrl+C continua", async () => {
    const application = await prepareAndStart('eventos');
    const onlyAssistive = await sendKeys(application, ASSISTIVE).expect(200);
    assert.equal(onlyAssistive.body.inserted, 0);
    const mixed = await sendKeys(application, [ASSISTIVE[0], ASSISTIVE[6], SUSPICIOUS[0]]).expect(200);
    assert.equal(mixed.body.inserted, 1);
    const events = await stored(application);
    assert.deepEqual(events.map(event => event.seq), [10]);
    assert.equal(events[0].suspicious, true);
    await finish(application);
});
