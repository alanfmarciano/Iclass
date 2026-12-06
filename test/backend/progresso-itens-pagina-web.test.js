// Fase 4, junção F0c (integradora): a chave companheira '<chave>#itens' que a ponte de
// progresso da página web grava (AG9c, web/src/features/student/leitor/paginaWebProgresso.js)
// guarda as seções vistas e as atividades feitas de uma unidade ainda em estudo. Ela não é
// unidade e nunca pode contar como "unidade concluída" para o professor nem para o aluno.
//
// [UC-MATERIAL-106] pela HTTP, sem depender do arquivo onde cada rota mora (a F1b divide o
// admin.js; este teste é o que segura a correção quando a fundação for juntada na J0):
// - o aluno grava pelo POST /api/student/progress de sempre (o mesmo que o leitor usa);
// - a ficha do aluno no painel (GET /api/admin/student/academic) contava a companheira em
//   completedCount e a listava em completedUnits;
// - a prévia da mesclagem de cadastros (POST /api/admin/students/merge/preview) contava a
//   companheira em "N unidades concluídas";
// - e os contadores que já filtravam ou só contam as chaves das unidades (Início do aluno,
//   boletim, painel do aluno, relatório "Progresso da turma") continuam certos;
// - a mesclagem junta as listas, e a unidade concluída conta uma vez só.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-progresso-itens-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso-itens';
const CLASS = '1ITE';
const ADMIN_TOKEN = 'admin-token-itens';
const FICA = { id: 'alu_itens_fica', name: 'Ana Lima', email: 'ana@itens.local', matricula: 'MAT-77' };
const SAI = { id: 'alu_itens_sai', name: 'Ana Lima (repetido)', email: 'ana.dup@itens.local', matricula: 'MAT-77' };
const TOKENS = { [FICA.email]: 'ana-token-itens', [SAI.email]: 'dup-token-itens' };
const CTX = `courseId=${COURSE}&studentClass=${CLASS}`;
let app;

function seed() {
    const now = Date.now();
    db.memory.admins = [{ email: 'admin@itens.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') }];
    db.memory.adminSessions = { [ADMIN_TOKEN]: { email: 'admin@itens.local', createdAt: now, lastSeen: now } };
    db.memory.courses = [{ id: COURSE, name: 'Curso dos itens', structure: [{ id: 'm1', name: 'Módulo 1', units: [
        { id: '1', name: 'Apostila em texto', apostilaKey: 'Ap_texto', files: [] },
        { id: '2', name: 'Apostila web', apostilaKey: 'Ap_web', files: [{ id: 'pw', name: 'Página web', path: '/uploads/ap.pagina-web.zip', type: 'pagina-web', entrada: 'index.html', secoes: ['intro', 'fim'], atividades: ['ex1'] }] },
    ] }] }];
    db.memory.classes = [{ name: CLASS, courseId: COURSE, releasedItems: {} }];
    db.memory.students = [FICA, SAI].map(student => ({
        ...student, status: 'Ativo', password: db.hashPassword('Senha-forte-123'),
        classes: [{ name: CLASS, courseId: COURSE }], studentClass: CLASS,
    }));
    db.memory.sessions = Object.fromEntries(Object.entries(TOKENS)
        .map(([email, token]) => [email, { token, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' }]));
    db.memory.progress = {};
    db.memory.submissions = [];
    db.memory.attendance = [];
    db.memory.certificates = [];
    db.memory.moduleAccess = [];
    db.memory.auditLogs = [];
}

const asAdmin = req => req.set('x-admin-session', ADMIN_TOKEN);
const adminGet = url => asAdmin(request(app).get(url));
const studentGet = (email, url) => request(app).get(url).set('x-session-token', TOKENS[email]);
const saveProgress = (email, completedUnits) => request(app).post('/api/student/progress')
    .set('x-session-token', TOKENS[email]).send({ email, completedUnits });

test.before(async () => {
    await db.init();
    app = createApp();
    seed();
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-MATERIAL-106] seções vistas de uma página web em estudo não contam como unidade concluída em nenhum contador', async () => {
    await saveProgress(FICA.email, { Ap_texto: true, 'Ap_web#itens': ['secao:intro', 'atividade:ex1'] }).expect(200);

    // Ficha do aluno no painel (Alunos > janela do aluno: "Unidades concluídas").
    const academic = await adminGet(`/api/admin/student/academic?email=${encodeURIComponent(FICA.email)}`).expect(200);
    assert.equal(academic.body.progress.completedCount, 1);
    assert.deepEqual(academic.body.progress.completedUnits, ['Ap_texto']);

    // Início do aluno ("1 de 2 tópicos concluídos").
    const inicio = await studentGet(FICA.email, `/api/student/dashboard?${CTX}`).expect(200);
    assert.deepEqual([inicio.body.completedCount, inicio.body.totalUnits, inicio.body.progress], [1, 2, 50]);
    assert.deepEqual(inicio.body.modules.map(mod => [mod.done, mod.total]), [[1, 2]]);

    // Boletim (impresso e na ficha).
    const boletim = await adminGet(`/api/admin/student/report?email=${encodeURIComponent(FICA.email)}&${CTX}`).expect(200);
    assert.deepEqual(boletim.body.progress, { completedUnits: 1, totalUnits: 2 });

    // Painel do aluno (anel "Progresso" da ficha).
    const painel = await adminGet(`/api/admin/student/dashboard?email=${encodeURIComponent(FICA.email)}&${CTX}`).expect(200);
    assert.equal(painel.body.kpis.progresso, 50);

    // Relatório "Progresso da turma".
    const relatorio = await adminGet(`/api/admin/reports/progresso-turma?${CTX}`).expect(200);
    const linha = relatorio.body.relatorio.linhas.find(row => row.aluno === FICA.name);
    assert.deepEqual([linha.concluidas, linha.unidades, linha.progresso], [1, 2, 50]);

    // O aluno continua recebendo a lista (o leitor mostra "1 de 2 seções").
    const proprio = await studentGet(FICA.email, `/api/student/progress?email=${encodeURIComponent(FICA.email)}`).expect(200);
    assert.deepEqual(proprio.body.completedUnits['Ap_web#itens'], ['secao:intro', 'atividade:ex1']);
});

test('[UC-MATERIAL-106] mesclar cadastros: a prévia não conta a lista como unidade, a mesclagem junta as listas e a unidade concluída conta uma vez', async () => {
    await saveProgress(SAI.email, { Ap_texto: true, 'Ap_web#itens': ['secao:fim'] }).expect(200);

    const preview = await asAdmin(request(app).post('/api/admin/students/merge/preview'))
        .send({ keepId: FICA.id, mergeId: SAI.id }).expect(200);
    assert.equal(preview.body.contagens.progresso, 1, 'só Ap_texto passa como unidade concluída');

    const merged = await asAdmin(request(app).post('/api/admin/students/merge'))
        .send({ keepId: FICA.id, mergeId: SAI.id, confirm: 'MESCLAR', reason: 'Cadastro feito duas vezes pela secretaria' });
    assert.equal(merged.status, 200, merged.text);
    assert.deepEqual([...db.memory.progress[FICA.email]['Ap_web#itens']].sort(), ['atividade:ex1', 'secao:fim', 'secao:intro']);
    const academic = await adminGet(`/api/admin/student/academic?email=${encodeURIComponent(FICA.email)}`).expect(200);
    assert.equal(academic.body.progress.completedCount, 1);

    // A mesclagem encerra as sessões dos dois cadastros: a Ana entra de novo.
    const now = Date.now();
    db.memory.sessions[FICA.email] = { token: TOKENS[FICA.email], createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' };
    // A página avisa 'apostila concluída': a unidade fica true e a lista sai (concludeUnit).
    const atual = { ...db.memory.progress[FICA.email], Ap_web: true };
    delete atual['Ap_web#itens'];
    await saveProgress(FICA.email, atual).expect(200);
    const depois = await adminGet(`/api/admin/student/academic?email=${encodeURIComponent(FICA.email)}`).expect(200);
    assert.equal(depois.body.progress.completedCount, 2);
    assert.deepEqual([...depois.body.progress.completedUnits].sort(), ['Ap_texto', 'Ap_web']);
    const inicio = await studentGet(FICA.email, `/api/student/dashboard?${CTX}`).expect(200);
    assert.deepEqual([inicio.body.completedCount, inicio.body.totalUnits, inicio.body.progress], [2, 2, 100]);
});

test('[UC-MATERIAL-106] registro que ainda tem a unidade concluída junto com a lista (mesclagem antiga, outra aba) conta a unidade uma vez', async () => {
    db.memory.progress[FICA.email] = { Ap_texto: true, Ap_web: true, 'Ap_web#itens': ['secao:intro'] };
    const academic = await adminGet(`/api/admin/student/academic?email=${encodeURIComponent(FICA.email)}`).expect(200);
    assert.equal(academic.body.progress.completedCount, 2);
    const relatorio = await adminGet(`/api/admin/reports/progresso-turma?${CTX}`).expect(200);
    const linha = relatorio.body.relatorio.linhas.find(row => row.aluno === FICA.name);
    assert.deepEqual([linha.concluidas, linha.unidades], [2, 2]);
});
