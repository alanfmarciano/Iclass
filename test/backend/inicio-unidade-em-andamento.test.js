// Unidade em andamento do Início do aluno (fase 4, A3; UXA-11, G3-S2 do desenho).
//
// "Continuar aprendendo" e "Continue de onde parou" abrem o leitor na unidade que o painel
// manda (GET /api/student/dashboard, continueItem). Antes era a última unidade aberta sem
// conferir a liberação: o aluno abria uma unidade, o professor bloqueava de novo, e o botão
// principal da Início levava ao aviso "A unidade do link não está liberada para a sua
// turma". E a última aberta já concluída também não é "em andamento".
//
// [UC-LEITOR-201] pela HTTP:
// - a última aberta, liberada e não concluída, é a unidade em andamento (motivo 'ultima');
// - bloqueada de novo pelo professor (POST /api/admin/release-item, na turma ou só para o
//   aluno), a unidade sai do painel e entra a próxima liberada e não concluída; liberada de
//   novo, ela volta; a unidade do painel é sempre uma que o leitor abre (/api/status);
// - a última aberta já concluída dá lugar à próxima pendente depois dela (pulando as
//   concluídas e as bloqueadas, dando a volta no fim do curso);
// - sem nenhuma aberta, a primeira liberada e pendente; tudo concluído, a última aberta
//   (ou a primeira liberada, para revisar); nada liberado, null (a Início abre a lista).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-inicio-andamento-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso-andamento';
const CLASS = '1AND';
const ADMIN_TOKEN = 'admin-token-andamento';
const ANA = { id: 'alu_and_ana', name: 'Ana Lima', email: 'ana@andamento.local', matricula: 'MAT-301' };
const ANA_TOKEN = 'ana-token-andamento';
const CTX = `courseId=${COURSE}&studentClass=${CLASS}`;
// Ordem do curso: M1 (U1, U2, U3) e M2 (U4, U5).
const UNITS = ['Apostila_U1', 'Apostila_U2', 'Apostila_U3', 'Apostila_U4', 'Apostila_U5'];
let app;
let clock = 1_000;

function seed() {
    const now = Date.now();
    db.memory.admins = [{ email: 'admin@andamento.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') }];
    db.memory.adminSessions = { [ADMIN_TOKEN]: { email: 'admin@andamento.local', createdAt: now, lastSeen: now } };
    db.memory.courses = [{ id: COURSE, name: 'Curso em andamento', structure: [
        { id: 'M1', name: 'Módulo 1', units: [
            { id: '1', name: 'Unidade 1', apostilaKey: 'Apostila_U1' },
            { id: '2', name: 'Unidade 2', apostilaKey: 'Apostila_U2' },
            { id: '3', name: 'Unidade 3', apostilaKey: 'Apostila_U3' },
        ] },
        { id: 'M2', name: 'Módulo 2', units: [
            { id: '4', name: 'Unidade 4', apostilaKey: 'Apostila_U4' },
            { id: '5', name: 'Unidade 5', apostilaKey: 'Apostila_U5' },
        ] },
    ] }];
    db.memory.classes = [{ name: CLASS, courseId: COURSE, releasedItems: Object.fromEntries(UNITS.map(key => [key, true])) }];
    db.memory.students = [{
        ...ANA, status: 'Ativo', password: db.hashPassword('Senha-forte-123'),
        classes: [{ name: CLASS, courseId: COURSE }], studentClass: CLASS,
    }];
    db.memory.sessions = { [ANA.email]: { token: ANA_TOKEN, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' } };
    db.memory.progress = {};
    db.memory.submissions = [];
    db.memory.attendance = [];
    db.memory.announcements = [];
    db.memory.moduleAccess = [];
    db.memory.auditLogs = [];
}

// Estado de cada caso: liberação da turma, unidades concluídas e unidades abertas (a última
// da lista é a mais recente).
function setState({ released = {}, done = [], opened = [] } = {}) {
    const cls = db.memory.classes[0];
    cls.releasedItems = Object.fromEntries(UNITS.map(key => [key, released[key] !== false]));
    delete cls.studentReleasedItems;
    db.memory.progress = { [ANA.email]: Object.fromEntries(done.map(key => [key, true])) };
    db.memory.moduleAccess = opened.map(key => ({
        id: `acc_${clock}`, studentEmail: ANA.email, key, moduleKey: '', courseId: COURSE, timestamp: (clock += 1000),
    }));
}

const asAdmin = req => req.set('x-admin-session', ADMIN_TOKEN);
const asAna = req => req.set('x-session-token', ANA_TOKEN);

async function continueItem() {
    const res = await asAna(request(app).get(`/api/student/dashboard?${CTX}`)).expect(200);
    return res.body.continueItem;
}

async function releasedForReader() {
    const res = await asAna(request(app).get(`/api/status?${CTX}&email=${encodeURIComponent(ANA.email)}`)).expect(200);
    return res.body.releasedItems;
}

async function releaseItem(itemKey, released, extra = {}) {
    const res = await asAdmin(request(app).post('/api/admin/release-item'))
        .send({ studentClass: CLASS, courseId: COURSE, itemKey, released, ...extra });
    assert.equal(res.status, 200, res.text);
}

test.before(async () => {
    await db.init();
    app = createApp();
    seed();
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-LEITOR-201] a última unidade aberta, liberada e não concluída, é a unidade em andamento', async () => {
    setState({ done: ['Apostila_U1'] });
    await asAna(request(app).post('/api/student/track-access'))
        .send({ email: ANA.email, key: 'Apostila_U4', moduleKey: 'M2', courseId: COURSE }).expect(200);
    assert.deepEqual(await continueItem(), { key: 'Apostila_U4', title: 'Unidade 4', moduleName: 'Módulo 2', motivo: 'ultima' });
});

test('[UC-LEITOR-201] a unidade aberta e bloqueada de novo pelo professor sai do painel; liberada de novo, volta', async () => {
    setState({ done: ['Apostila_U1'], opened: ['Apostila_U2', 'Apostila_U4'] });
    assert.equal((await continueItem()).key, 'Apostila_U4');

    // O professor bloqueia de novo a unidade que a Ana abriu por último (Materiais > turma).
    await releaseItem('Apostila_U4', false);
    const item = await continueItem();
    assert.notEqual(item.key, 'Apostila_U4', 'a unidade bloqueada levava ao aviso "não está liberada"');
    // A próxima liberada e não concluída depois dela na ordem do curso.
    assert.deepEqual(item, { key: 'Apostila_U5', title: 'Unidade 5', moduleName: 'Módulo 2', motivo: 'proxima' });
    // O leitor abre a unidade do painel (a mesma liberação do /api/status).
    const released = await releasedForReader();
    assert.equal(released.Apostila_U4, false);
    assert.equal(released[item.key], true);

    // Liberada de novo, a unidade em andamento volta a ser ela.
    await releaseItem('Apostila_U4', true);
    assert.deepEqual(await continueItem(), { key: 'Apostila_U4', title: 'Unidade 4', moduleName: 'Módulo 2', motivo: 'ultima' });
});

test('[UC-LEITOR-201] bloqueada só para o aluno (exceção individual) também sai do painel', async () => {
    setState({ opened: ['Apostila_U3'] });
    assert.equal((await continueItem()).key, 'Apostila_U3');
    await releaseItem('Apostila_U3', false, { studentEmail: ANA.email });
    const item = await continueItem();
    assert.deepEqual([item.key, item.motivo], ['Apostila_U4', 'proxima']);
    assert.equal((await releasedForReader())[item.key], true);
    await releaseItem('Apostila_U3', true, { studentEmail: ANA.email });
    assert.equal((await continueItem()).key, 'Apostila_U3');
});

test('[UC-LEITOR-201] a última aberta já concluída dá lugar à próxima pendente depois dela, pulando concluídas e bloqueadas e dando a volta', async () => {
    // A semente da demonstração: a última aberta é a última concluída.
    setState({ done: ['Apostila_U1', 'Apostila_U2'], opened: ['Apostila_U1', 'Apostila_U2'] });
    assert.deepEqual(await continueItem(), { key: 'Apostila_U3', title: 'Unidade 3', moduleName: 'Módulo 1', motivo: 'proxima' });

    // U3 concluída e U4 bloqueada: depois de U2 vem U5 (outro módulo).
    setState({ released: { Apostila_U4: false }, done: ['Apostila_U2', 'Apostila_U3'], opened: ['Apostila_U2'] });
    assert.equal((await continueItem()).key, 'Apostila_U5');

    // Aberta a última do curso (concluída): dá a volta e acha U1, que ficou para trás.
    setState({ done: ['Apostila_U2', 'Apostila_U3', 'Apostila_U4', 'Apostila_U5'], opened: ['Apostila_U5'] });
    assert.deepEqual([(await continueItem()).key, (await continueItem()).motivo], ['Apostila_U1', 'proxima']);
});

test('[UC-LEITOR-201] sem unidade aberta, a primeira liberada e pendente; tudo concluído, a última aberta ou a primeira liberada; nada liberado, null', async () => {
    // Nunca abriu nenhuma: a primeira liberada e não concluída (U1 está bloqueada, U2 concluída).
    setState({ released: { Apostila_U1: false }, done: ['Apostila_U2'] });
    assert.deepEqual(await continueItem(), { key: 'Apostila_U3', title: 'Unidade 3', moduleName: 'Módulo 1', motivo: 'proxima' });

    // Acesso de uma unidade que saiu do curso vale como nenhum.
    setState({ opened: ['Apostila_REMOVIDA'] });
    assert.deepEqual([(await continueItem()).key, (await continueItem()).motivo], ['Apostila_U1', 'proxima']);

    // Tudo concluído: a última aberta, para revisar.
    setState({ done: UNITS, opened: ['Apostila_U2', 'Apostila_U4'] });
    assert.deepEqual(await continueItem(), { key: 'Apostila_U4', title: 'Unidade 4', moduleName: 'Módulo 2', motivo: 'ultima' });

    // Tudo concluído e a última aberta bloqueada: a primeira liberada.
    setState({ released: { Apostila_U1: false, Apostila_U4: false }, done: UNITS, opened: ['Apostila_U4'] });
    assert.deepEqual(await continueItem(), { key: 'Apostila_U2', title: 'Unidade 2', moduleName: 'Módulo 1', motivo: 'revisar' });

    // Nenhuma liberada: sem unidade (a Início abre a lista de módulos).
    setState({ released: Object.fromEntries(UNITS.map(key => [key, false])), opened: ['Apostila_U3'] });
    assert.equal(await continueItem(), null);
});
