// Tarefas do modo de demonstração (fase 3, C23 / P1-k; FUN-01). [UC-TAREFAS-010]
// POST /api/test/seed troca os dois eventos de entrega do calendário ('seed_cal_4' e
// 'seed_cal_7') por tarefas publicadas de verdade na turma 1DES, com entregas de exemplo
// em situações diferentes e arquivos de verdade (um PDF e uma foto PNG pequenos) em
// data/entregas, gravados como os do envio pelo portal. A tela do aluno, a correção, o
// quadro de notas, o calendário e o relatório "Entregas pendentes" abrem com conteúdo. O
// seed roda a cada acesso rápido: cria só o que falta e não desfaz o que a tela mudou.
// Antes do C23 não havia tarefa no seed (a lista do aluno, a correção e o relatório
// abriam vazios) e as duas entregas eram eventos soltos do calendário.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-tarefas-seed-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const assignments = require('../../backend/utils/assignments.js');
const assignmentFiles = require('../../backend/utils/assignmentFiles.js');
const { createAdminSession, createStudentSession } = require('../../backend/utils/authSessions.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_legacy_01';
const CLASS = '1DES';
const Q = `courseId=${COURSE}&studentClass=${CLASS}`;
const TITLES = {
    projeto: 'Entrega do projeto integrador — etapa 1',
    redes: 'Entrega da atividade de redes',
    cabos: 'Questionário de cabeamento estruturado',
};
let app;

test.before(async () => {
    await db.init();
    app = createApp();
});
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const seedTasks = () => (db.memory.assignments || []).filter(task => /_5eed0\d$/.test(task.id));
const taskBy = title => seedTasks().find(task => task.title === title);
const subsOf = task => (db.memory.assignmentSubmissions || []).filter(sub => sub.assignmentId === task.id);
const binaryParser = (res, callback) => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
};

test('[UC-TAREFAS-010] o seed troca as entregas do calendário por três tarefas publicadas na 1DES, com entregas de exemplo e arquivos de verdade', async () => {
    const seeded = await request(app).post('/api/test/seed');
    assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
    assert.equal(seeded.body.demo.assignments, 3);
    assert.equal(seeded.body.demo.calendarEvents, 5);
    const events = (db.memory.announcements || []).filter(item => String(item.id).startsWith('seed_cal_'));
    assert.equal(events.length, 5);
    assert.equal(events.some(item => item.eventType === 'entrega'), false, 'as entregas saíram dos eventos soltos');

    const tasks = seedTasks();
    assert.deepEqual(tasks.map(task => task.title).sort(), Object.values(TITLES).sort());
    tasks.forEach(task => {
        assert.ok(assignments.isAssignmentId(task.id), task.id);
        assert.equal(task.status, 'publicada');
        assert.equal(task.courseId, COURSE);
        assert.equal(task.studentClass, CLASS);
        assert.ok(Number.isFinite(task.dueAt) && Number.isFinite(task.publishedAt));
        // A linha gravada é a forma normalizada (como a criada pela tela).
        assert.deepEqual(assignments.normalizeAssignment(task), task);
    });
    const subs = tasks.flatMap(subsOf);
    assert.equal(subs.length, 7);
    subs.forEach(sub => {
        assert.ok(assignments.isSubmissionId(sub.id), sub.id);
        assert.ok(/^alu_[0-9a-f]{16}$/.test(sub.studentId), 'studentId ao lado do e-mail');
    });
    // Situações para o professor: para corrigir (com PDF e foto), corrigida sem devolver,
    // devolvida, refazer e entregue em mãos.
    const status = title => subsOf(taskBy(title)).map(sub => `${sub.studentEmail}:${assignments.instructorStatus(sub)}`).sort();
    assert.deepEqual(status(TITLES.projeto), ['bruno.souza@teste.local:para_corrigir', 'carla.mendes@teste.local:para_corrigir', 'diego.oliveira@teste.local:corrigida']);
    assert.deepEqual(status(TITLES.cabos), ['aluno@teste.local:devolvida', 'bruno.souza@teste.local:para_corrigir', 'elisa.ferreira@teste.local:refazer', 'felipe.santos@teste.local:para_corrigir']);
    assert.deepEqual(status(TITLES.redes), []);

    // Os arquivos estão em data/entregas, com o tamanho e o sha256 do registro e o
    // conteúdo que confere com a extensão (a mesma conferência do envio pelo portal).
    const files = subs.flatMap(sub => sub.versions.flatMap(version => version.files));
    assert.equal(files.length, 5);
    for (const file of files) {
        assert.ok(assignmentFiles.isFileId(file.id), file.id);
        const abs = assignmentFiles.absFromStoredRel(file.storedRel);
        assert.ok(abs.startsWith(path.join(tempRoot, 'entregas')), file.storedRel);
        const inspected = await assignmentFiles.inspectFile(abs);
        assert.equal(inspected.size, file.size, file.originalName);
        assert.equal(inspected.sha256, file.sha256, file.originalName);
        assert.equal(assignmentFiles.contentMatchesExtension(inspected.head, file.ext, file.category), true, file.originalName);
        assert.equal(file.mime, file.ext === '.pdf' ? 'application/pdf' : 'image/png');
    }
    assert.deepEqual([...new Set(files.map(file => file.ext))].sort(), ['.pdf', '.png']);

    // O professor abre a foto e o PDF da entrega do Bruno pela rota da correção.
    const prof = createAdminSession(db.memory, 'professor@teste.local');
    const projeto = taskBy(TITLES.projeto);
    const bruno = subsOf(projeto).find(sub => sub.studentEmail === 'bruno.souza@teste.local');
    for (const file of bruno.versions[0].files) {
        const res = await request(app).get(`/api/admin/assignments/${projeto.id}/files/${file.id}?inline=1`).set('x-admin-session', prof).buffer(true).parse(binaryParser);
        assert.equal(res.status, 200, file.originalName);
        assert.equal(crypto.createHash('sha256').update(res.body).digest('hex'), file.sha256);
    }
    // A lista da tarefa conta como a tela: 12 alunos, 2 para corrigir, 1 corrigida.
    const detail = await request(app).get(`/api/admin/assignments/${projeto.id}`).set('x-admin-session', prof);
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.body.assignment.counts, { alunos: 12, enviadas: 3, paraCorrigir: 2, atrasadas: 0, naoEntregues: 9, devolvidas: 0, corrigidas: 1, refazer: 0 });
});

test('[UC-TAREFAS-010] com o seed: a Alice vê duas a fazer e uma devolvida (também no calendário e no quadro de notas); o relatório "Entregas pendentes" bate com as tarefas', async () => {
    await request(app).post('/api/test/seed');
    const alice = createStudentSession(db.memory, 'aluno@teste.local');
    const list = await request(app).get(`/api/student/assignments?${Q}`).set('x-session-token', alice);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const byTitle = Object.fromEntries(list.body.assignments.map(item => [item.title, item]));
    assert.equal(byTitle[TITLES.projeto].situacao, 'a_fazer');
    assert.equal(byTitle[TITLES.redes].situacao, 'a_fazer');
    assert.equal(byTitle[TITLES.cabos].situacao, 'devolvida');
    assert.equal(byTitle[TITLES.cabos].nota.notaFinal, 90, 'nota 9,0 (de 0 a 100 no servidor)');
    const calendar = await request(app).get(`/api/student/calendar-events?${Q}`).set('x-session-token', alice);
    assert.equal(calendar.status, 200);
    const deliveries = calendar.body.filter(event => event.eventType === 'entrega').map(event => event.title);
    assert.ok(deliveries.includes(TITLES.projeto) && deliveries.includes(TITLES.redes), JSON.stringify(deliveries));

    const prof = createAdminSession(db.memory, 'professor@teste.local');
    const gradebook = await request(app).get(`/api/admin/gradebook?${Q}`).set('x-admin-session', prof);
    assert.equal(gradebook.status, 200);
    const column = gradebook.body.columns.find(item => item.label === `Tarefa: ${TITLES.cabos}`);
    assert.ok(column, 'coluna da tarefa devolvida no quadro');
    assert.equal(gradebook.body.rows.find(row => row.email === 'aluno@teste.local').cells[column.id].grade, 9);

    // Relatório: a turma toda deve a de redes (12) e 9 o projeto; no questionário, 8 sem
    // envio fora do prazo e a Elisa no refazer. 4 entregas esperam correção.
    const report = await request(app).get(`/api/admin/reports/entregas-pendentes?${Q}`).set('x-admin-session', prof);
    assert.equal(report.status, 200, JSON.stringify(report.body));
    const rel = report.body.relatorio;
    assert.deepEqual(rel.resumo, { tarefas: 3, pendentes: 30, alunosComPendencia: 12, foraDoPrazo: 8, paraCorrigir: 4 });
    assert.equal(rel.total, 30);
    let fromCounts = 0;
    for (const task of seedTasks()) {
        const counts = (await request(app).get(`/api/admin/assignments/${task.id}`).set('x-admin-session', prof)).body.assignment.counts;
        fromCounts += counts.naoEntregues + counts.refazer;
    }
    assert.equal(rel.resumo.pendentes, fromCounts);
    const elisa = rel.linhas.find(row => row.aluno === 'Elisa Ferreira' && row.tarefa === TITLES.cabos);
    assert.equal(elisa.situacao, 'Refazer');
    assert.equal(elisa.prazoIndividual, true);
    assert.equal(rel.avisos.at(-1), '4 entregas esperam correção (veja em Tarefas).');
});

test('[UC-TAREFAS-010] seed de novo (cada acesso rápido): nada duplica e o que a tela mudou continua (correção e arquivamento); o que sumiu volta', async () => {
    await request(app).post('/api/test/seed');
    const prof = createAdminSession(db.memory, 'professor@teste.local');
    const projeto = taskBy(TITLES.projeto);
    const redes = taskBy(TITLES.redes);
    // O professor devolve a entrega do Bruno e arquiva a de redes pela tela.
    const graded = await request(app).post(`/api/admin/assignments/${projeto.id}/grade`).set('x-admin-session', prof)
        .send({ studentEmail: 'bruno.souza@teste.local', action: 'devolver', grade: '7,5', comment: 'Bom começo.', waivePenalty: false, version: 1 });
    assert.equal(graded.status, 200, JSON.stringify(graded.body));
    const archived = await request(app).post(`/api/admin/assignments/${redes.id}/archive`).set('x-admin-session', prof).send({});
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    const brunoFile = subsOf(projeto).find(sub => sub.studentEmail === 'bruno.souza@teste.local').versions[0].files[0];
    const abs = assignmentFiles.absFromStoredRel(brunoFile.storedRel);
    const before = fs.statSync(abs).mtimeMs;
    const counts = { tasks: db.memory.assignments.length, subs: db.memory.assignmentSubmissions.length };

    const again = await request(app).post('/api/test/seed');
    assert.equal(again.status, 200);
    assert.equal(db.memory.assignments.length, counts.tasks);
    assert.equal(db.memory.assignmentSubmissions.length, counts.subs);
    assert.equal(seedTasks().length, 3);
    const bruno = subsOf(taskBy(TITLES.projeto)).find(sub => sub.studentEmail === 'bruno.souza@teste.local');
    assert.equal(bruno.status, 'devolvida');
    assert.equal(bruno.grade.score, 75);
    assert.equal(taskBy(TITLES.redes).status, 'arquivada');
    assert.equal(fs.statSync(abs).mtimeMs, before, 'o arquivo não é escrito de novo');
    assert.equal(new Set(db.memory.assignmentSubmissions.map(sub => `${sub.assignmentId}:${sub.studentEmail}`)).size, db.memory.assignmentSubmissions.length);

    // Tarefa do seed que sumiu do banco (excluída de fora da tela, com as entregas) volta
    // com as entregas de exemplo no próximo seed, como os grupos e as conversas do seed.
    const cabosId = taskBy(TITLES.cabos).id;
    db.memory.assignments = db.memory.assignments.filter(task => task.id !== cabosId);
    db.memory.assignmentSubmissions = db.memory.assignmentSubmissions.filter(sub => sub.assignmentId !== cabosId);
    await request(app).post('/api/test/seed');
    assert.ok(taskBy(TITLES.cabos), 'a tarefa volta');
    assert.equal(subsOf(taskBy(TITLES.cabos)).length, 4);
    assert.equal(db.memory.assignments.length, counts.tasks);
    assert.equal(db.memory.assignmentSubmissions.length, counts.subs);
});
