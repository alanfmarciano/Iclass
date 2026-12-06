// Divisão do admin.js por domínio (fase 4, F1b; ENG-11, decisões D10 e D12 do G5): o
// comportamento pelas rotas, depois de as rotas irem para os roteadores do domínio.
//
// - readJSON/writeJSON trocados por substituição exata (D12): a leitura é a coleção de
//   db.memory e a gravação troca a coleção e chama db.save() completo, como antes.
// - A ficha do aluno (GET /api/admin/student/academic, agora em adminStudents.js) conta só
//   unidades concluídas: a chave companheira '<chave>#itens' do progresso (itens vistos da
//   apostila web, AG9c) não é unidade (decisão do coordenador de 06/12 para a F1b).
// - O painel continua montando os 12 roteadores: uma rota de cada domínio responde pelo
//   createApp() de verdade, com o mesmo formato de antes.
// A ordem das rotas é do rotas-ordem.test.js; os arquivos de cada rota, do
// admin-rbac-catalog.test.js ('rotas extraídas').
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-admin-divisao-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_div';
const ADMIN_TOKEN = 'tok-divisao-admin';
const ANA = 'ana@divisao.local';

let app;

function seed() {
    const now = Date.now();
    db.memory.admins = [{ email: 'admin@divisao.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') }];
    db.memory.adminSessions = { [ADMIN_TOKEN]: { email: 'admin@divisao.local', createdAt: now, lastSeen: now } };
    db.memory.schools = [{ id: 'escola_div', name: 'Escola Divisão' }];
    db.memory.courses = [{ id: COURSE, name: 'Curso Divisão', schoolId: 'escola_div', structure: [
        { id: 'm1', name: 'Módulo 1', units: [{ key: 'u1', name: 'Unidade 1' }, { key: 'u2', name: 'Unidade 2' }, { key: 'web1', name: 'Apostila web' }] },
    ] }];
    db.memory.classes = [
        { name: '1DIV', courseId: COURSE, period: 'Manhã', releasedItems: {} },
        { name: '2DIV', courseId: COURSE, period: 'Tarde', releasedItems: {} },
    ];
    db.memory.students = [
        { name: 'Ana', email: ANA, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: '1DIV', courseId: COURSE }] },
    ];
    db.memory.submissions = [];
    db.memory.progress = {
        [ANA]: {
            u1: true,
            // Companheira da unidade (AG9c): itens vistos; não é unidade concluída.
            'u1#itens': ['sec-1', 'sec-2'],
            u2: true,
            u3: false,
            'web1#itens': { 'sec-intro': true },
        },
    };
    db.memory.auditLogs = [];
}

const admin = (method, url) => request(app)[method](url).set('x-admin-session', ADMIN_TOKEN);

test.before(async () => {
    app = createApp();
    seed();
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-DIVISAO-006] ficha do aluno: a chave companheira <chave>#itens do progresso não conta como unidade concluída', async () => {
    const res = await admin('get', `/api/admin/student/academic?email=${encodeURIComponent(ANA)}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.progress, { completedCount: 2, completedUnits: ['u1', 'u2'] });
});

test('[UC-DIVISAO-005] turmas: a leitura vem de db.memory e a exclusão troca a coleção e grava o banco inteiro (como o writeJSON)', async () => {
    const list = await admin('get', '/api/admin/classes');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.map(cls => cls.name).sort(), ['1DIV', '2DIV']);

    const saves = [];
    const originalSave = db.save;
    db.save = function (...args) {
        saves.push(args);
        return originalSave.apply(this, args);
    };
    try {
        const before = db.memory.classes;
        const res = await admin('post', '/api/admin/class/delete').send({ name: '2DIV', courseId: COURSE });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.deepEqual(res.body, { success: true });
        assert.notEqual(db.memory.classes, before, 'a coleção foi trocada pela lista filtrada');
        assert.deepEqual(db.memory.classes.map(cls => cls.name), ['1DIV']);
        // Gravação completa (sem { only }), como o writeJSON fazia.
        assert.deepEqual(saves, [[]]);
    } finally {
        db.save = originalSave;
    }
    await db.flush();
    const audit = db.memory.auditLogs.find(entry => entry.action === 'class_deleted');
    assert.ok(audit, 'a exclusão continua na auditoria');
    const again = await admin('get', '/api/admin/classes');
    assert.deepEqual(again.body.map(cls => cls.name), ['1DIV']);
});

test('[UC-DIVISAO-005] notas: a lista lê db.memory.submissions e o publicar grava o banco inteiro', async () => {
    db.memory.submissions = [{
        id: 'sub_div_1',
        examKey: 'Prova_1',
        score: 8,
        correctCount: 4,
        totalCount: 5,
        gradePublished: false,
        timestamp: new Date().toISOString(),
        student: { name: 'Ana', email: ANA, courseId: COURSE, studentClass: '1DIV' },
    }];
    const list = await admin('get', `/api/admin/submissions?courseId=${COURSE}&studentClass=1DIV`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const rows = Array.isArray(list.body) ? list.body : list.body.submissions;
    assert.deepEqual(rows.map(row => row.id), ['sub_div_1']);

    const saves = [];
    const originalSave = db.save;
    db.save = function (...args) {
        saves.push(args);
        return originalSave.apply(this, args);
    };
    try {
        const res = await admin('post', '/api/admin/submissions/publish').send({ ids: ['sub_div_1'], published: true });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.success, true);
        assert.equal(db.memory.submissions[0].gradePublished, true);
        assert.ok(saves.some(args => args.length === 0), `gravação completa entre ${JSON.stringify(saves)}`);
    } finally {
        db.save = originalSave;
    }
    await db.flush();
});

test('[UC-DIVISAO-004] uma rota de cada roteador do domínio responde pelo createApp()', async () => {
    const checks = [
        ['get', '/api/admin/enrollment-requests'],
        ['get', '/api/admin/students'],
        ['get', `/api/admin/submissions?courseId=${COURSE}&studentClass=1DIV`],
        ['get', `/api/admin/attendance/roster?courseId=${COURSE}&studentClass=1DIV&date=2026-11-10`],
        ['get', '/api/admin/announcements'],
        ['get', '/api/admin/classes'],
        ['get', '/api/admin/schools'],
        ['get', `/api/admin/courses/${COURSE}/structure`],
        ['get', '/api/admin/library'],
        ['get', '/api/admin/message-history'],
        ['get', '/api/admin/notifications'],
    ];
    for (const [method, url] of checks) {
        const res = await admin(method, url);
        assert.equal(res.status, 200, `${method.toUpperCase()} ${url}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
        assert.match(String(res.headers['content-type']), /application\/json/, url);
    }
    // Certificados pela tela antiga (createAdminLegacyCertificatesRouter): a mesma recusa de antes.
    const legacy = await admin('post', '/api/admin/student/certificates/issue').send({ email: '' });
    assert.equal(legacy.status, 400);
    assert.deepEqual(legacy.body, { error: 'Aluno e curso são obrigatórios.' });
    // Tipo errado continua 400 pelo esquema de entrada (o mesmo do admin.js).
    const wrongType = await admin('post', '/api/admin/student/certificates/revoke').send({ id: { x: 1 } });
    assert.equal(wrongType.status, 400);
});
