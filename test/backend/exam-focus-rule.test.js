// Regra de foco da prova (fase 4, AG16: contrato C4 do G1, decisões D8, D9 e D10; lacunas
// UXA-04, ACS-03 e ACS-X2).
//
// - sair da aba, da janela ou da tela cheia trava a tentativa como antes; a MESMA sessão
//   que manda 'exam_return' dentro do prazo da aplicação (focusReturnSeconds; ausente vale
//   60 s) destrava sozinha, e o servidor grava 'focus_return' ("voltou em N s");
// - fora do prazo, de outra sessão, com prazo 0, pela 4ª saída na tentativa
//   (MAX_AUTO_RETURNS = 3), pelo botão Sair ou com a trava do outro aparelho: só o
//   professor libera;
// - aluno com student.accessibility.programaApoio: a saída da aba, da janela e da tela
//   cheia só fica registrada (sem trava); sair pelo botão continua travando;
// - saída da tela cheia pela tecla Esc (viaEscape) só fica registrada;
// - log-activity responde { success, locked, returnSeconds, accommodation }.
// Sem pausas fixas (regra do A23): o tempo passa recuando as marcas gravadas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-focus-rule-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const authSessions = require('../../backend/utils/authSessions.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const focusRules = require('../../backend/utils/examFocusRules.js');

let app;
const adminToken = 'admin-token-focus-rule';
const studentClass = '3DES';
const courseId = 'curso-foco';
const examKey = 'Avaliacao_Foco';
const PASSWORD = 'Senha-da-prova-2026';
const ALICE = 'alice@foco.local';
const BRUNO = 'bruno@foco.local';
const CARLA = 'carla@foco.local';

const admin = req => req.set('x-admin-session', adminToken);
const tokens = {};
const asStudent = (req, email) => req.set('x-session-token', tokens[email]);

function seed() {
    rateLimit.resetForTests();
    db.memory.admins = [{ email: 'admin@foco.local', name: 'Admin', role: 'admin', password: db.hashPassword('senha-administrativa') }];
    db.memory.adminSessions = { [adminToken]: { email: 'admin@foco.local', createdAt: Date.now(), lastSeen: Date.now() } };
    const student = (name, email, accessibility) => ({
        name, email, status: 'Ativo', password: db.hashPassword(PASSWORD), classes: [{ name: studentClass, courseId }],
        ...(accessibility === undefined ? {} : { accessibility }),
    });
    db.memory.students = [
        student('Alice Souza', ALICE),
        // Bruno usa lupa e leitor de tela fora do navegador (acomodação do cadastro).
        student('Bruno Lima', BRUNO, { leitorTela: true, programaApoio: true }),
        // Carla tem outras marcas de acessibilidade, sem o programa de apoio: regra normal.
        student('Carla Dias', CARLA, { fonteAmpliada: true, leitorTela: true }),
    ];
    db.memory.sessions = {};
    [ALICE, BRUNO, CARLA].forEach(email => {
        tokens[email] = authSessions.createStudentSession(db.memory, email, { ip: '127.0.0.1', userAgent: 'Navegador de teste' });
    });
    db.memory.courses = [{ id: courseId, structure: [{ name: 'Módulo', units: [{ avaliacaoKey: examKey }] }] }];
    db.memory.classes = [{ name: studentClass, courseId, releasedItems: {}, onlineExamConfigs: {}, examHistory: {} }];
    db.memory.evaluations = {
        [examKey]: {
            key: examKey,
            title: 'Prova da regra de foco',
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

// Aplicação em andamento. focusReturnSeconds vai direto na aplicação gravada (inclusive os
// valores que a preparação recusaria, para conferir a leitura tolerante); undefined =
// aplicação sem o campo, como as de antes do C3. A escolha pela preparação está nos casos
// UC-FOCO-013 a 015.
async function running({ focusReturnSeconds } = {}) {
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
    const stored = db.memory.examApplications.find(item => item.id === started.body.application.id);
    if (focusReturnSeconds !== undefined) stored.focusReturnSeconds = focusReturnSeconds;
    else delete stored.focusReturnSeconds;
    return stored;
}

function sync(email, applicationId) {
    return asStudent(request(app).get('/api/student/sync'), email).query({ email, studentClass, courseId, examKey, applicationId });
}

async function begin(email, applicationId) {
    await sync(email, applicationId).expect(200);
    const started = await asStudent(request(app).post(`/api/student/exam-applications/${applicationId}/start-attempt`), email).send({});
    assert.equal(started.status, 200, JSON.stringify(started.body));
    return started.body;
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

// O tempo passa sem pausa fixa: a saída (e os registros, para a deduplicação de 1 s) ficam
// `ms` mais antigos.
function age(email, application, ms) {
    const state = openState(email, application.id);
    if (state?.focusExit) state.focusExit.at -= ms;
    if (Number(state?.focusLockedAt) > 0) state.focusLockedAt -= ms;
    db.memory.proctoringLogs.forEach(log => {
        if (log.studentEmail === email) log.timestamp = Number(log.timestamp || 0) - ms;
    });
}

function unlockByTeacher(email, application) {
    return admin(request(app).post('/api/admin/unlock-student-focus'))
        .send({ studentEmail: email, studentClass, courseId, examKey, applicationId: application.id }).expect(200);
}

test('[UC-FOCO-002] saiu da aba e voltou em 10 s (aplicação sem o campo vale 60 s): destrava sozinha e o registro diz em quanto tempo', async () => {
    const application = await running();
    await begin(ALICE, application.id);

    const out = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.deepEqual(out.body, { success: true, locked: true, returnSeconds: 60, accommodation: false });
    const locked = openState(ALICE, application.id);
    assert.equal(locked.focusLocked, true, 'a saída continua travando');
    assert.equal(locked.focusLockReason, 'Aba oculta');
    assert.equal(locked.focusExits, 1);
    assert.equal(locked.focusExit.windowMs, 60 * 1000);
    assert.equal(locked.focusExit.kind, 'tab_blur');
    assert.equal(locked.focusExit.session, focusRules.sessionFingerprint(tokens[ALICE]), 'a sessão guardada é a impressão, nunca o token');
    assert.equal(locked.focusExit.exit, 1, 'o marcador é da 1ª saída');
    const lockedSync = await sync(ALICE, application.id).expect(200);
    assert.equal(lockedSync.body.state.focusLocked, true);
    assert.equal(lockedSync.body.state.focusExit, undefined, 'o marcador (com a impressão da sessão) não vai para o navegador, como o pageExit');
    assert.equal(lockedSync.body.state.focusExits, 1);

    // A janela perde o foco e a aba fica oculta juntas: a mesma saída, contada uma vez.
    const same = await activity(ALICE, application, 'fullscreen_exit', 'Saiu do modo tela cheia da prova').expect(200);
    assert.equal(same.body.locked, true);
    assert.equal(openState(ALICE, application.id).focusExits, 1);

    age(ALICE, application, 10 * 1000);
    const back = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.deepEqual(back.body, { success: true, locked: false, returnSeconds: null, accommodation: false });
    const state = openState(ALICE, application.id);
    assert.equal(state.focusLocked, false);
    assert.equal(state.focusUnlockedBy, null, 'ninguém da equipe destravou');
    assert.equal(state.focusExit, undefined);
    const [returned] = logsOf('focus_return');
    assert.ok(returned, "a volta vira o registro 'focus_return' do servidor");
    assert.match(returned.details, /^Saiu da tela da prova e voltou em 10 s/);
    assert.equal(returned.attemptId, state.attemptId);
    assert.equal(logsOf('exam_return').length, 0, 'sem registro duplicado da volta');
    const fresh = await sync(ALICE, application.id).expect(200);
    assert.equal(fresh.body.state.focusLocked, false);

    // Uma saída logo depois da volta é outra saída (não cai na deduplicação de 1 s).
    const again = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(again.body.locked, true);
    assert.equal(openState(ALICE, application.id).focusExits, 2);
    // Volta e sai de novo no mesmo segundo: a segunda saída trava (antes, o registro igual
    // de menos de 1 s deixava a prova destravada).
    assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, false);
    const quick = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(quick.body.locked, true);
    assert.equal(quick.body.deduplicated, undefined);
    assert.equal(openState(ALICE, application.id).focusExits, 3);
    // Repetido de verdade (a mesma saída, ainda travada): deduplicado, com a situação atual.
    const repeated = await activity(ALICE, application, 'tab_blur', 'Janela perdeu o foco').expect(200);
    assert.deepEqual(repeated.body, { success: true, deduplicated: true, locked: true, returnSeconds: 60, accommodation: false });
    assert.equal(openState(ALICE, application.id).focusExits, 3);

    // O aluno não forja a volta: 'focus_return' só o servidor grava.
    const forged = await activity(ALICE, application, 'focus_return', 'voltou em 1 s');
    assert.equal(forged.status, 400);
});

test('[UC-FOCO-003] fora do prazo, de outra sessão ou depois da liberação do professor a volta não destrava; o tempo fora do ar não conta', async () => {
    const application = await running({ focusReturnSeconds: 30 });
    await begin(ALICE, application.id);

    const out = await activity(ALICE, application, 'tab_blur', 'Janela perdeu o foco').expect(200);
    assert.equal(out.body.returnSeconds, 30, 'o prazo da aplicação');
    assert.equal(openState(ALICE, application.id).focusExit.windowMs, 30 * 1000);
    age(ALICE, application, 31 * 1000);
    const late = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(late.body.locked, true);
    assert.equal(late.body.returnSeconds, null, 'passou do prazo: só o professor libera');
    assert.equal(openState(ALICE, application.id).focusExit, undefined);
    assert.equal(logsOf('focus_return').length, 0);
    assert.equal(logsOf('exam_return').length, 1, 'a volta fica no registro como antes');
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusLocked, true);
    await unlockByTeacher(ALICE, application);

    // Regra pura: outra sessão não destrava; a saída que o professor já liberou não vale.
    const now = 1_000_000;
    const state = {
        focusLocked: true, focusLockedAt: now - 5000, focusExits: 1,
        focusExit: { at: now - 5000, session: focusRules.sessionFingerprint('sessao-a'), kind: 'tab_blur', windowMs: 60000, exit: 1 },
    };
    assert.deepEqual(focusRules.focusReturnDecision(state, { sessionToken: 'sessao-b', now }), { unlock: false, seconds: null, expired: false });
    assert.deepEqual(focusRules.focusReturnDecision(state, { sessionToken: 'sessao-a', now }), { unlock: true, seconds: 5, expired: false });
    assert.equal(focusRules.focusReturnDecision({ ...state, focusUnlockedAt: now - 1000 }, { sessionToken: 'sessao-a', now }).unlock, false);
    assert.equal(focusRules.focusReturnDecision({ ...state, focusLocked: false }, { sessionToken: 'sessao-a', now }).unlock, false);
    // Marcador de uma saída anterior (outra saída travou depois, por outro caminho) ou sem
    // o número da saída: não destrava nem anuncia prazo.
    for (const stale of [{ ...state, focusExits: 2 }, { ...state, focusExit: { ...state.focusExit, exit: undefined } }]) {
        assert.deepEqual(focusRules.focusReturnDecision(stale, { sessionToken: 'sessao-a', now }), { unlock: false, seconds: null, expired: false });
        assert.equal(focusRules.focusReturnSecondsLeft(stale, { now }), null);
    }
    assert.equal(focusRules.focusReturnSecondsLeft(state, { now }), 55);
    // 90 s depois, com 40 s do servidor fora do ar no meio: contam 50 s.
    const outage = { ...state, focusExit: { ...state.focusExit, at: now - 90000 } };
    assert.equal(focusRules.focusReturnDecision(outage, { sessionToken: 'sessao-a', now }).expired, true);
    assert.deepEqual(
        focusRules.focusReturnDecision(outage, { sessionToken: 'sessao-a', now, outages: [{ from: now - 80000, to: now - 40000 }] }),
        { unlock: true, seconds: 50, expired: false },
    );

    // Pela rota: a volta de outra sessão (outro aparelho com a mesma conta) não destrava.
    await activity(ALICE, application, 'tab_blur', 'Janela perdeu o foco').expect(200);
    openState(ALICE, application.id).focusExit.session = focusRules.sessionFingerprint('outra-sessao');
    const other = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(other.body.locked, true);
    assert.equal(logsOf('focus_return').length, 0);
});

test('[UC-FOCO-004] limite de 3 voltas sozinhas por tentativa: a 4ª saída (inclusive a da página) trava até o professor', async () => {
    assert.equal(focusRules.MAX_AUTO_RETURNS, 3);
    const application = await running();
    await begin(ALICE, application.id);
    for (let exit = 1; exit <= 3; exit++) {
        const out = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
        assert.equal(out.body.returnSeconds, 60, `saída ${exit}: volta sozinha`);
        age(ALICE, application, 2000);
        assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, false);
        age(ALICE, application, 2000);
    }
    assert.equal(logsOf('focus_return').length, 3);
    const fourth = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.deepEqual(fourth.body, { success: true, locked: true, returnSeconds: null, accommodation: false });
    const state = openState(ALICE, application.id);
    assert.equal(state.focusExits, 4);
    assert.equal(state.focusExit, undefined, 'sem marcador de volta');
    age(ALICE, application, 2000);
    assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, true);
    assert.equal(logsOf('focus_return').length, 3);
    await unlockByTeacher(ALICE, application);

    // A saída da página também conta e respeita o limite: recarregar não destrava mais.
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'exam_left', 'Página da prova foi fechada ou recarregada', { pageExit: true }).expect(200);
    const reloaded = openState(ALICE, application.id);
    assert.equal(reloaded.focusExits, 5);
    assert.equal(reloaded.pageExit, undefined);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusLocked, true);
    assert.equal(logsOf('page_return').length, 0);

    // Estado antigo, sem a contagem: vale 0 (a primeira saída volta sozinha).
    const legacy = { focusLocked: false };
    assert.ok(focusRules.markFocusExit(legacy, { sessionToken: 't', kind: 'tab_blur', now: 1000, rule: focusRules.focusRuleFor(null, null) }));
    assert.equal(legacy.focusExits, 1);
});

test('[UC-FOCO-005] prazo 0 trava até o professor; prazo da aplicação lido com tolerância; saída pelo botão e trava do outro aparelho nunca voltam sozinhas', async () => {
    assert.deepEqual(focusRules.FOCUS_RETURN_OPTIONS, [0, 30, 60, 120]);
    assert.equal(focusRules.DEFAULT_FOCUS_RETURN_SECONDS, 60);
    const ruleOf = value => focusRules.focusRuleFor({ focusReturnSeconds: value }, null).returnSeconds;
    assert.deepEqual([0, 30, 60, 120, '120', 45, null, '', true, -1].map(ruleOf), [0, 30, 60, 120, 120, 60, 60, 60, 60, 60]);
    assert.deepEqual(focusRules.focusRuleFor(null, null), { returnSeconds: 60, maxAutoReturns: 3, accommodation: false });
    assert.equal(focusRules.focusRuleFor({}, { accessibility: null }).accommodation, false, 'aluno antigo sem acessibilidade');
    assert.equal(focusRules.focusRuleFor({}, { accessibility: { programaApoio: 'sim' } }).accommodation, false, 'só o booleano vale');

    const strict = await running({ focusReturnSeconds: 0 });
    await begin(ALICE, strict.id);
    const out = await activity(ALICE, strict, 'tab_blur', 'Aba oculta').expect(200);
    assert.deepEqual(out.body, { success: true, locked: true, returnSeconds: null, accommodation: false });
    assert.equal(openState(ALICE, strict.id).focusExit, undefined);
    age(ALICE, strict, 1000);
    assert.equal((await activity(ALICE, strict, 'exam_return', 'Voltou à prova').expect(200)).body.locked, true);
    await unlockByTeacher(ALICE, strict);

    // Saída pelo botão Sair: trava e a volta não destrava (nem a de uma saída anterior).
    const button = await activity(ALICE, strict, 'exam_left', 'Aluno saiu usando o botão da prova').expect(200);
    assert.equal(button.body.returnSeconds, null);
    assert.equal(openState(ALICE, strict.id).focusExit, undefined);
    const pure = { focusLocked: true, focusExit: { at: 1, session: 'x', kind: 'tab_blur', windowMs: 60000 } };
    assert.equal(focusRules.markFocusExit(pure, { sessionToken: 't', kind: 'exam_left', now: 2, rule: focusRules.focusRuleFor(null, null) }), null);
    assert.equal(pure.focusExit, undefined, 'o botão Sair com a prova já travada apaga a volta sozinha');

    // Trava pelo outro aparelho: a volta nunca destrava.
    const otherDevice = {
        focusLocked: true, focusLockReason: focusRules.SESSION_REPLACED_LOCK_REASON, focusLockedAt: 1000, focusExits: 1,
        focusExit: { at: 1000, session: focusRules.sessionFingerprint('t'), kind: 'tab_blur', windowMs: 60000, exit: 1 },
    };
    assert.equal(focusRules.focusReturnDecision(otherDevice, { sessionToken: 't', now: 2000 }).unlock, false);
    assert.equal(focusRules.markFocusExit({ ...otherDevice, focusExit: undefined }, { sessionToken: 't', kind: 'tab_blur', now: 2000 }), null);
});

// Preparação pela rota, com a regra escolhida (C3): applicationOptions.focusReturnSeconds
// ausente quando `options` não traz o campo.
async function prepareWith(options = {}, { start = false } = {}) {
    const history = await admin(request(app).post('/api/admin/exam-history/add')).send({
        studentClass, courseId, examKey, type: 'online', questionNumbers: [1, 2], printSnapshot: SNAPSHOT,
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    }).expect(200);
    const response = await admin(request(app).post('/api/admin/exam-applications')).send({
        studentClass, courseId, examKey, historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1, ...options },
    });
    if (response.status !== 201 || !start) return response;
    await admin(request(app).post(`/api/admin/exam-applications/${response.body.application.id}/control`)).send({ action: 'start' }).expect(200);
    return response;
}

const focusAudits = applicationId => db.memory.auditLogs.filter(entry => entry.type === 'exam_application_focus_rule_set' && entry.applicationId === applicationId);

test('[UC-FOCO-013] a regra escolhida na preparação e na reaplicação fica gravada na aplicação, com quem escolheu no registro', async () => {
    const { describeMonitorActionAudit, focusRuleText } = require('../../backend/utils/examApplicationAuditText.js');
    const chosen = await prepareWith({ focusReturnSeconds: 30 });
    assert.equal(chosen.status, 201, JSON.stringify(chosen.body));
    assert.equal(chosen.body.application.focusReturnSeconds, 30, 'a resposta da preparação traz a regra');
    const stored = db.memory.examApplications.find(item => item.id === chosen.body.application.id);
    assert.equal(stored.focusReturnSeconds, 30);
    const [audit] = focusAudits(stored.id);
    assert.ok(audit, 'a preparação grava o registro da regra');
    assert.equal(audit.actor, 'admin@foco.local');
    assert.deepEqual(audit.details, { focusReturnSeconds: 30 });
    const trail = await admin(request(app).get(`/api/admin/exam-applications/${stored.id}/audit`)).expect(200);
    const row = trail.body.entries.find(entry => entry.id === audit.id);
    assert.equal(row.title, 'Regra da saída da tela da prova');
    assert.match(row.detail, /voltar em até 30 s, ela continua sozinha \(até 3 vezes por tentativa\)/);

    // Reaplicação (outra preparação da mesma prova): cada aplicação guarda a sua regra; a
    // preparada antes, ainda não iniciada, é substituída e continua com a dela.
    const strict = await prepareWith({ focusReturnSeconds: 0 });
    assert.equal(strict.status, 201, JSON.stringify(strict.body));
    assert.equal(strict.body.application.focusReturnSeconds, 0);
    assert.equal(stored.focusReturnSeconds, 30, 'a aplicação substituída não muda');
    // O registro da substituída diz isso em palavras (antes: "Evento da prova" com o
    // identificador cru 'exam_application_replaced').
    const replacedTrail = await admin(request(app).get(`/api/admin/exam-applications/${stored.id}/audit`)).expect(200);
    const replacedRow = replacedTrail.body.entries.find(entry => entry.title === 'Preparação substituída por uma nova');
    assert.ok(replacedRow, JSON.stringify(replacedTrail.body.entries.map(entry => entry.title)));
    assert.equal(replacedTrail.body.entries.some(entry => /exam_application_replaced/.test(`${entry.title} ${entry.detail}`)), false);
    assert.deepEqual(focusAudits(strict.body.application.id).map(entry => entry.details), [{ focusReturnSeconds: 0 }]);
    const longer = await prepareWith({ focusReturnSeconds: 120 });
    assert.equal(longer.body.application.focusReturnSeconds, 120);

    // Pedido sem o campo (tela de antes desta versão em cache) ou com null: o padrão, 60 s.
    const legacy = await prepareWith({});
    assert.equal(legacy.status, 201);
    assert.equal(legacy.body.application.focusReturnSeconds, 60);
    assert.deepEqual(focusAudits(legacy.body.application.id).map(entry => entry.details), [{ focusReturnSeconds: 60 }]);
    assert.equal((await prepareWith({ focusReturnSeconds: null })).body.application.focusReturnSeconds, 60);

    // Os textos do registro em palavras (aplicação antiga, sem o campo, vale 60 s).
    assert.equal(focusRuleText(0), 'se o aluno sair da tela da prova, ela trava até o professor liberar');
    assert.match(focusRuleText(60), /voltar em até 60 s, ela continua sozinha/);
    assert.match(focusRuleText(120), /voltar em até 2 min/);
    assert.match(focusRuleText(undefined), /voltar em até 60 s/);
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_application_focus_rule_set', details: {} }, new Map()),
        { title: 'Regra da saída da tela da prova', detail: focusRuleText(60) });
});

test('[UC-FOCO-014] valor fora da lista (0, 30, 60 ou 120 s) é recusado com o campo, sem preparar nada; a rota antiga de liberar também confere', async () => {
    const before = db.memory.examApplications.length;
    for (const value of [45, -1, 600, '60', true, 'sessenta', 60.5]) {
        const refused = await prepareWith({ focusReturnSeconds: value });
        assert.equal(refused.status, 400, `${JSON.stringify(value)}: ${JSON.stringify(refused.body)}`);
        assert.equal(refused.body.field, 'applicationOptions.focusReturnSeconds');
        assert.match(refused.body.error, /se o aluno sair da tela da prova/);
    }
    assert.equal(db.memory.examApplications.length, before, 'nenhuma aplicação preparada');
    assert.equal(db.memory.auditLogs.filter(entry => entry.type === 'exam_application_focus_rule_set').length, 0);

    // Liberar pela rota antiga (com a configuração salva) prepara e inicia: mesma regra.
    const history = await admin(request(app).post('/api/admin/exam-history/add')).send({
        studentClass, courseId, examKey, type: 'online', questionNumbers: [1, 2], printSnapshot: SNAPSHOT,
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    }).expect(200);
    const release = options => admin(request(app).post('/api/admin/release-item')).send({
        studentClass, courseId, itemKey: examKey, released: true, historyId: history.body.entry.id, applicationOptions: options,
    });
    const refused = await release({ focusReturnSeconds: 45 });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.equal(refused.body.field, 'applicationOptions.focusReturnSeconds');
    assert.equal(db.memory.examApplications.length, before);
    const released = await release({ focusReturnSeconds: 120 });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    const started = db.memory.examApplications.find(item => item.status === 'running');
    assert.equal(started.focusReturnSeconds, 120);
    assert.deepEqual(focusAudits(started.id).map(entry => entry.details), [{ focusReturnSeconds: 120 }]);
});

test('[UC-FOCO-015] o sync manda a regra desta aplicação para este aluno (focusRule), a mesma que a saída da tela segue', async () => {
    const { studentExamRules } = require('../../backend/utils/studentExamRules.js');
    const prepared = await prepareWith({ focusReturnSeconds: 30, sessionPolicy: 'avisar' }, { start: true });
    const application = db.memory.examApplications.find(item => item.id === prepared.body.application.id);

    const alice = await sync(ALICE, application.id).expect(200);
    const config = alice.body.onlineExamConfigs[examKey];
    assert.deepEqual(config.focusRule, { returnSeconds: 30, maxAutoReturns: 3, accommodation: false }, 'a regra chega antes da primeira saída');
    assert.equal(config.sessionPolicy, 'avisar', 'a regra do outro aparelho continua indo');
    // Acomodação do cadastro: só para quem tem o programa de apoio (outra marca não vale).
    assert.equal((await sync(BRUNO, application.id).expect(200)).body.onlineExamConfigs[examKey].focusRule.accommodation, true);
    assert.equal((await sync(CARLA, application.id).expect(200)).body.onlineExamConfigs[examKey].focusRule.accommodation, false);

    // A saída da tela segue a mesma regra que o sync anunciou.
    await begin(ALICE, application.id);
    const out = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(out.body.returnSeconds, config.focusRule.returnSeconds);
    assert.equal(openState(ALICE, application.id).focusExit.windowMs, 30 * 1000);
    await begin(BRUNO, application.id);
    const accommodated = await activity(BRUNO, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(accommodated.body.locked, false);
    assert.equal(accommodated.body.accommodation, true);

    // Aplicação antiga (sem o campo, de backup ou de antes desta versão): 60 s.
    delete application.focusReturnSeconds;
    assert.equal((await sync(CARLA, application.id).expect(200)).body.onlineExamConfigs[examKey].focusRule.returnSeconds, 60);
    // Prova sem aplicação: a regra padrão, sem a do outro aparelho (como antes).
    assert.deepEqual(studentExamRules(null, null), { focusRule: { returnSeconds: 60, maxAutoReturns: 3, accommodation: false } });
    assert.deepEqual(studentExamRules({ focusReturnSeconds: 0 }, { accessibility: { programaApoio: true } }), {
        focusRule: { returnSeconds: 0, maxAutoReturns: 3, accommodation: true },
        sessionPolicy: 'travar',
    });
});

test('[UC-FOCO-006] acomodação (programa de apoio): sair da aba, da janela ou da tela cheia só fica registrado; sair pelo botão continua travando', async () => {
    const application = await running();
    await begin(BRUNO, application.id);
    await begin(CARLA, application.id);

    const blur = await activity(BRUNO, application, 'tab_blur', 'Janela perdeu o foco').expect(200);
    assert.deepEqual(blur.body, { success: true, locked: false, returnSeconds: null, accommodation: true });
    const fullscreen = await activity(BRUNO, application, 'fullscreen_exit', 'Saiu do modo tela cheia da prova').expect(200);
    assert.equal(fullscreen.body.locked, false);
    const state = openState(BRUNO, application.id);
    assert.equal(state.focusLocked, false);
    assert.equal(state.focusExits, undefined, 'não conta como saída que travou');
    const [blurLog] = logsOf('tab_blur', BRUNO);
    assert.equal(blurLog.accommodation, true);
    assert.equal(blurLog.details, 'Janela perdeu o foco (acomodação de acessibilidade: não pausa)');
    assert.match(logsOf('fullscreen_exit', BRUNO)[0].details, /acomodação de acessibilidade/);
    const synced = await sync(BRUNO, application.id).expect(200);
    assert.equal(synced.body.state.focusLocked, false);
    assert.equal(synced.body.questions.length, 2, 'as questões continuam na tela');

    // Texto longo do navegador: o sufixo da acomodação cabe no limite do registro.
    age(BRUNO, application, 2000);
    await activity(BRUNO, application, 'tab_blur', 'x'.repeat(1990)).expect(200);
    const longLog = logsOf('tab_blur', BRUNO).at(-1);
    assert.ok(longLog.details.length <= 500);
    assert.ok(longLog.details.endsWith('(acomodação de acessibilidade: não pausa)'));

    // Sair pelo botão da prova trava como para todos.
    const left = await activity(BRUNO, application, 'exam_left', 'Aluno saiu usando o botão da prova').expect(200);
    assert.deepEqual(left.body, { success: true, locked: true, returnSeconds: null, accommodation: true });
    assert.equal(openState(BRUNO, application.id).focusLocked, true);

    // Outras marcas de acessibilidade (fonte ampliada, leitor de tela) não mudam a regra.
    const carla = await activity(CARLA, application, 'tab_blur', 'Janela perdeu o foco').expect(200);
    assert.deepEqual(carla.body, { success: true, locked: true, returnSeconds: 60, accommodation: false });
    assert.equal(logsOf('tab_blur', CARLA)[0].accommodation, undefined);
});

test('[UC-FOCO-007] saída da tela cheia pela tecla Esc só fica registrada; a troca de aba seguinte trava; a trava do outro aparelho não muda', async () => {
    const application = await running();
    await begin(ALICE, application.id);

    const esc = await activity(ALICE, application, 'fullscreen_exit', 'Saiu do modo tela cheia da prova', { viaEscape: true }).expect(200);
    assert.deepEqual(esc.body, { success: true, locked: false, returnSeconds: null, accommodation: false });
    const [log] = logsOf('fullscreen_exit');
    assert.equal(log.details, 'Saiu da tela cheia pela tecla Esc');
    assert.equal(log.viaEscape, true);
    assert.equal(openState(ALICE, application.id).focusLocked, false);
    assert.equal(openState(ALICE, application.id).focusExits, undefined);

    // viaEscape só vale para a tela cheia: a troca de aba trava como sempre.
    const blur = await activity(ALICE, application, 'tab_blur', 'Aba oculta', { viaEscape: true }).expect(200);
    assert.equal(blur.body.locked, true);
    assert.equal(logsOf('tab_blur')[0].viaEscape, undefined);
    // Campo que não é booleano: 400 do schema.
    const wrong = await activity(ALICE, application, 'fullscreen_exit', 'x', { viaEscape: 'sim' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.field, 'viaEscape');
    await unlockByTeacher(ALICE, application);

    // Login em outro aparelho trava pela política da aplicação: a volta não destrava.
    const relogin = await request(app).post('/api/student/login').set('User-Agent', 'Outro navegador').send({ email: ALICE, password: PASSWORD });
    assert.equal(relogin.status, 200, JSON.stringify(relogin.body));
    tokens[ALICE] = relogin.body.sessionToken;
    const state = openState(ALICE, application.id);
    assert.equal(state.focusLockReason, 'session_replaced');
    age(ALICE, application, 2000);
    const back = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(back.body.locked, true);
    assert.equal(back.body.returnSeconds, null);
    assert.equal(openState(ALICE, application.id).focusLockReason, 'session_replaced');
    assert.equal(logsOf('focus_return').length, 0);
});

test('[UC-FOCO-009] o marcador de volta de uma saída anterior não destrava a saída seguinte (liberação do professor ou volta pela recarga, depois recarga e exam_return)', async () => {
    const application = await running();
    await begin(ALICE, application.id);
    // Duas saídas com volta sozinha.
    for (let exit = 1; exit <= 2; exit++) {
        await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
        age(ALICE, application, 2000);
        assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, false);
        age(ALICE, application, 2000);
    }
    // 3ª saída: ainda volta sozinha, mas o professor libera antes (dentro dos 60 s).
    const third = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(third.body.returnSeconds, 60);
    age(ALICE, application, 2000);
    await unlockByTeacher(ALICE, application);
    age(ALICE, application, 2000);
    // 4ª saída pela recarga da página: passou do limite, só o professor libera.
    const fourth = await activity(ALICE, application, 'exam_left', 'Página da prova foi fechada ou recarregada', { pageExit: true }).expect(200);
    assert.deepEqual(fourth.body, { success: true, locked: true, returnSeconds: null, accommodation: false }, 'sem prazo de volta para a 4ª saída');
    const state = openState(ALICE, application.id);
    assert.equal(state.focusExits, 4);
    assert.equal(state.focusExit, undefined, 'o marcador da 3ª saída foi apagado');
    assert.equal(state.pageExit, undefined);
    age(ALICE, application, 2000);
    const back = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(back.body.locked, true, 'a 4ª saída não destrava sozinha');
    assert.equal(back.body.returnSeconds, null);
    assert.equal(logsOf('focus_return').length, 2);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusLocked, true);
    assert.equal(logsOf('page_return').length, 0);

    // Mesmo sem o apagamento (estado gravado com o marcador velho): o número da saída no
    // marcador não é o da trava atual, então a volta não destrava.
    openState(ALICE, application.id).focusExit = { at: Date.now() - 2000, session: focusRules.sessionFingerprint(tokens[ALICE]), kind: 'tab_blur', windowMs: 60000, exit: 3 };
    const stale = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(stale.body.locked, true);
    assert.equal(stale.body.returnSeconds, null);
    assert.equal(logsOf('focus_return').length, 2);
});

test('[UC-FOCO-010] depois da volta pela recarga, a saída seguinte pela página não herda o marcador da troca de aba', async () => {
    const application = await running();
    await begin(ALICE, application.id);
    // Troca de aba e a página descarrega junto (mesma saída): a volta pela recarga destrava.
    await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    await activity(ALICE, application, 'exam_left', 'Página da prova foi fechada ou recarregada', { pageExit: true }).expect(200);
    assert.equal(openState(ALICE, application.id).focusExits, 1);
    age(ALICE, application, 3000);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusLocked, false);
    assert.equal(logsOf('page_return').length, 1);
    age(ALICE, application, 2000);
    // Nova saída pela página: tem a volta própria (pageExit), não a da troca de aba.
    await activity(ALICE, application, 'exam_left', 'Página da prova foi fechada ou recarregada', { pageExit: true }).expect(200);
    const state = openState(ALICE, application.id);
    assert.equal(state.focusExits, 2);
    assert.equal(state.focusExit, undefined);
    assert.ok(state.pageExit, 'a volta pela recarga continua valendo para a saída da página');
});

test('[UC-FOCO-011] dois avisos de volta seguidos (foco e aba visível): uma volta só no registro', async () => {
    const application = await running();
    await begin(ALICE, application.id);
    await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    age(ALICE, application, 5000);
    assert.equal((await activity(ALICE, application, 'exam_return', 'Janela recuperou o foco').expect(200)).body.locked, false);
    const second = await activity(ALICE, application, 'exam_return', 'Aba visível de novo').expect(200);
    assert.deepEqual(second.body, { success: true, deduplicated: true, locked: false, returnSeconds: null, accommodation: false });
    assert.deepEqual(db.memory.proctoringLogs.filter(log => log.studentEmail === ALICE).map(log => log.eventType), ['tab_blur', 'focus_return']);

    // Saída e volta coladas à volta anterior: a volta nova destrava (não é repetição da de
    // antes da trava).
    const again = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(again.body.locked, true);
    const back = await activity(ALICE, application, 'exam_return', 'Janela recuperou o foco').expect(200);
    assert.equal(back.body.locked, false);
    assert.equal(back.body.deduplicated, undefined);
    assert.equal(logsOf('focus_return').length, 2);
    // Volta que não destrava (outra sessão) seguida da volta da sessão certa no mesmo
    // segundo: a segunda destrava.
    await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    const realSession = openState(ALICE, application.id).focusExit.session;
    openState(ALICE, application.id).focusExit.session = focusRules.sessionFingerprint('outra-sessao');
    assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, true);
    openState(ALICE, application.id).focusExit.session = realSession;
    const right = await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200);
    assert.equal(right.body.locked, false);
    assert.equal(logsOf('focus_return').length, 3);
});

test('[UC-FOCO-012] 4ª saída pela troca de aba com a recarga colada (mesma rajada): continua travada até o professor', async () => {
    const application = await running();
    await begin(ALICE, application.id);
    for (let exit = 1; exit <= 3; exit++) {
        await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
        age(ALICE, application, 2000);
        assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à prova').expect(200)).body.locked, false);
        age(ALICE, application, 2000);
    }
    // A aba fica oculta e a página descarrega junto (menos de 1 s): uma saída só, a 4ª.
    const fourth = await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    assert.equal(fourth.body.returnSeconds, null);
    const left = await activity(ALICE, application, 'exam_left', 'Página da prova foi fechada ou recarregada', { pageExit: true }).expect(200);
    assert.deepEqual(left.body, { success: true, locked: true, returnSeconds: null, accommodation: false });
    const state = openState(ALICE, application.id);
    assert.equal(state.focusExits, 4, 'a recarga colada não conta outra saída');
    assert.equal(state.pageExit, undefined, 'passou do limite: sem volta pela recarga');
    age(ALICE, application, 3000);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusLocked, true, 'a recarga não destrava a 4ª saída');
    assert.equal(logsOf('page_return').length, 0);

    // A mesma rajada dentro do limite (3ª saída) continua voltando pela recarga.
    const within = { focusLocked: true, focusLockedAt: 10_000, focusExits: 3 };
    assert.equal(focusRules.markPageExit(within, { sessionToken: 't', now: 10_500, rule: focusRules.focusRuleFor(null, null) }), true);
    assert.ok(within.pageExit);
    const beyond = { focusLocked: true, focusLockedAt: 10_000, focusExits: 4 };
    assert.equal(focusRules.markPageExit(beyond, { sessionToken: 't', now: 10_500, rule: focusRules.focusRuleFor(null, null) }), false);
    assert.equal(beyond.pageExit, undefined);
});

// Pausa que chega pela sincronização (fase 4, C3 ajuste 2): a página recarregada, ou aberta
// numa trava de antes desta versão, recebe no estado da tentativa quanto falta para voltar
// sem o professor (focusReturnSecondsLeft), o mesmo prazo que a volta ('exam_return') aceita;
// null quando só o professor libera. Antes a tela prometia a volta e mostrava o botão, e o
// servidor recusava.
test('[UC-FOCO-023] o sync diz quanto falta para voltar sem o professor, e null quando a volta seria recusada', async () => {
    const { focusReturnSecondsLeftFor } = require('../../backend/utils/studentExamRules.js');
    const application = await running({ focusReturnSeconds: 30 });
    await begin(ALICE, application.id);
    const free = (await sync(ALICE, application.id).expect(200)).body.state;
    assert.equal(free.focusLocked, false);
    assert.equal('focusReturnSecondsLeft' in free, false, 'sem trava, o campo não vai');

    await activity(ALICE, application, 'tab_blur', 'Aba oculta').expect(200);
    let state = (await sync(ALICE, application.id).expect(200)).body.state;
    assert.equal(state.focusLocked, true);
    assert.equal(state.focusReturnSecondsLeft, 30);
    assert.equal(state.focusExits, 1, 'a tela conta as saídas da tentativa');
    assert.equal(state.focusExit, undefined, 'o marcador (com a impressão da sessão) não sai');
    age(ALICE, application, 12_000);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusReturnSecondsLeft, 18);
    // Outra sessão (a mesma conta entrou de novo com "Só avisar"): a volta dela seria recusada.
    const raw = openState(ALICE, application.id);
    assert.equal(focusReturnSecondsLeftFor(raw, { sessionToken: tokens[ALICE], application }), 18);
    assert.equal(focusReturnSecondsLeftFor(raw, { sessionToken: 'outra-sessao', application }), null);
    assert.equal(focusReturnSecondsLeftFor(raw, { sessionToken: null, application }), null);
    // Passou do prazo: null, e a volta é mesmo recusada.
    age(ALICE, application, 19_000);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusReturnSecondsLeft, null);
    assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à tela da prova').expect(200)).body.locked, true);
    await unlockByTeacher(ALICE, application);

    // Saída pelo botão Sair: só o professor libera.
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'exam_left', 'Aluno saiu usando o botão da prova').expect(200);
    state = (await sync(ALICE, application.id).expect(200)).body.state;
    assert.equal(state.focusLocked, true);
    assert.equal(state.focusReturnSecondsLeft, null);
    await unlockByTeacher(ALICE, application);

    // Trava de antes desta versão (banco antigo: motivo da aba, sem o marcador de volta).
    const legacy = openState(ALICE, application.id);
    Object.assign(legacy, { focusLocked: true, focusLockedAt: Date.now() - 5000, focusLockReason: 'Aba oculta', focusUnlockedAt: null });
    delete legacy.focusExit;
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusReturnSecondsLeft, null);
    assert.equal((await activity(ALICE, application, 'exam_return', 'Voltou à tela da prova').expect(200)).body.locked, true);
    await unlockByTeacher(ALICE, application);

    // Prazo 0 ("Trava até eu liberar"): null desde a saída.
    application.focusReturnSeconds = 0;
    age(ALICE, application, 2000);
    await activity(ALICE, application, 'fullscreen_exit', 'Saiu do modo tela cheia da prova').expect(200);
    assert.equal((await sync(ALICE, application.id).expect(200)).body.state.focusReturnSecondsLeft, null);
});
