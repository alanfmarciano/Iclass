// Importar notas de uma avaliação por planilha (fase 3, C21 / P4-S15: FUN-08; D27 do
// desenho P4). Antes não havia importação de notas: POST /api/admin/submissions/import
// dava 404 e a prova em papel de uma turma de 40 alunos pedia 40 "Lançar nota".
// [UC-IMPORT-004] casamento por matrícula e por e-mail; nota '7,5' vira 75; nota 11 é erro;
//   aluno fora da turma é erro; grade_create por nota e grade_imported no fim; avaliação
//   manual 'man_*' (type 'manual') e prova da estrutura (type 'impressa'); escala 0 a 100;
//   XLSX igual ao CSV; a lista da turma para baixar volta pela própria importação; quem já
//   tem nota fica como está (ou entra como nova tentativa, com a opção); publicar.
// [UC-IMPORT-005] importação segura e com escopo: sha256 ou conferência diferentes dão 409
//   e não gravam nada; nota lançada por outro caminho entre os dois passos também; matrícula
//   de outra pessoa (nome diferente) é erro; turma encerrada 409 class_closed; falha da
//   gravação desfaz tudo; professor só na turma dele, coordenação 403 read_only_account,
//   professor auxiliar 403.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-grade-import-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const academicCalendar = require('../../backend/utils/academicCalendar.js');
const { buildXlsx, parseTabularFile } = require('../../backend/utils/tabularFile.js');
const rules = require('../../backend/utils/gradeImport.js');
const { createApp } = require('../../backend/server.js');

let app;
const TOKENS = { admin: 'tok-admin-notas', professor: 'tok-prof-notas', outro: 'tok-outro-notas', coordenacao: 'tok-coord-notas', monitor: 'tok-mon-notas' };
const COURSE = 'TEC';
const MANUAL = 'man_seminario_1';
const as = (who, req) => req.set('x-admin-session', TOKENS[who]);
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const subsOf = (email, examKey) => db.memory.submissions.filter(item => item.student.email === email && item.examKey === examKey);

function seed() {
    const now = Date.now();
    db.memory.admins = [
        { email: 'admin@notas.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@notas.local', name: 'Professora', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'outro@notas.local', name: 'Outro Professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1B' }] },
        { email: 'coord@notas.local', name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: ['escola_a'] },
        { email: 'mon@notas.local', name: 'Auxiliar', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
    ];
    db.memory.adminSessions = Object.fromEntries(Object.entries(TOKENS).map(([who, token]) => [token, {
        email: { admin: 'admin@notas.local', professor: 'prof@notas.local', outro: 'outro@notas.local', coordenacao: 'coord@notas.local', monitor: 'mon@notas.local' }[who],
        createdAt: now, lastSeen: now,
    }]));
    db.memory.schools = [{ id: 'escola_a', name: 'Escola A' }];
    db.memory.courses = [{
        id: COURSE, name: 'Técnico em Informática', schoolId: 'escola_a',
        structure: [{ id: 'm1', name: 'Módulo 1', units: [{ key: 'u1', name: 'Prova 1', avaliacaoKey: 'Prova_1' }] }],
    }];
    db.memory.evaluations = { Prova_1: { title: 'Prova 1', questions: [1, 2, 3, 4].map(number => ({
        originalNumber: number, text: `Questão ${number}`, correctAnswer: 'A',
        alternatives: ['A', 'B'].map(letter => ({ letter, text: `Alternativa ${letter}` })),
    })) } };
    db.memory.classes = [
        { name: '1A', courseId: COURSE, period: 'Manhã', avaliacao: { itens: {}, manuais: [
            { id: MANUAL, titulo: 'Seminário de redes', tipo: 'seminario' },
            { id: 'man_arquivada_1', titulo: 'Trabalho antigo', tipo: 'trabalho', arquivadoEm: now },
        ] } },
        { name: '1B', courseId: COURSE, period: 'Tarde' },
    ];
    db.memory.students = [
        { id: 'alu_00000000000000b1', name: 'Ana Souza', email: 'ana@notas.local', matricula: 'M-1', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000b2', name: 'Bruno Lima', email: 'bruno@notas.local', matricula: 'M-2', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000b3', name: 'Caio Outra Turma', email: 'caio@notas.local', matricula: 'M-3', status: 'Ativo', classes: [{ name: '1B', courseId: COURSE }], studentClass: '1B' },
        { id: 'alu_00000000000000b4', name: 'Dora Sem Email', email: 'alu_00000000000000b4@sem-email.invalid', semEmail: true, matricula: 'M-4', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000b5', name: 'Elisa Prado', nomeSocial: 'Eli', email: 'elisa@notas.local', matricula: 'M-5', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
    ];
    db.memory.submissions = [];
    db.memory.examApplications = [];
    db.memory.auditLogs = [];
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => seed());
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

function csv(rows) {
    const cell = value => (/[;"\r\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
    return Buffer.from('﻿' + rows.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n', 'utf8');
}

function postImport(who, buffer, fields = {}, fileName = 'notas.csv') {
    let req = as(who, request(app).post('/api/admin/submissions/import'));
    Object.entries(fields).forEach(([key, value]) => { req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value)); });
    return buffer ? req.attach('arquivo', buffer, fileName) : req;
}

const BASE = { courseId: COURSE, studentClass: '1A', examKey: MANUAL };
const simulate = (who, buffer, fields = {}, fileName) => postImport(who, buffer, { modo: 'simular', ...BASE, ...fields }, fileName);
// Como a tela: simula com as mesmas escolhas e confirma com o sha256 e a conferência.
async function confirm(who, buffer, fields = {}, fileName) {
    const choices = { ...BASE, ...fields };
    const sim = await postImport(who, buffer, { ...choices, modo: 'simular' }, fileName);
    const conferencia = sim.body && sim.body.conferencia;
    return postImport(who, buffer, { ...choices, modo: 'confirmar', sha256: sha(buffer), ...(conferencia ? { conferencia } : {}) }, fileName);
}

test('[UC-IMPORT-004] regras da nota: 7,5 vira 75, 11 é erro na escala 0 a 10, vazio fica de fora, 0 a 100 aceita 75 e 75%', () => {
    assert.deepEqual(rules.parseGradeCell('7,5'), { score: 75, rounded: false });
    assert.deepEqual(rules.parseGradeCell(' 7.5 '), { score: 75, rounded: false });
    assert.deepEqual(rules.parseGradeCell('10'), { score: 100, rounded: false });
    assert.deepEqual(rules.parseGradeCell('0'), { score: 0, rounded: false });
    assert.deepEqual(rules.parseGradeCell('7,25'), { score: 73, rounded: true });
    assert.deepEqual(rules.parseGradeCell('7,50'), { score: 75, rounded: false });
    assert.match(rules.parseGradeCell('11').error, /passa de 10.*0 a 100/);
    assert.match(rules.parseGradeCell('75').error, /passa de 10/);
    assert.match(rules.parseGradeCell('sete').error, /Nota inválida/);
    assert.match(rules.parseGradeCell('-1').error, /Nota inválida/);
    assert.deepEqual(rules.parseGradeCell(''), { empty: true });
    assert.deepEqual(rules.parseGradeCell(' - '), { empty: true });
    assert.deepEqual(rules.parseGradeCell('75', '0-100'), { score: 75, rounded: false });
    assert.deepEqual(rules.parseGradeCell('75%', '0-100'), { score: 75, rounded: false });
    assert.deepEqual(rules.parseGradeCell('87,5', '0-100'), { score: 88, rounded: true });
    assert.match(rules.parseGradeCell('101', '0-100').error, /passa de 100/);
    assert.equal(rules.gradeText(75), '7,5');
});

test('[UC-IMPORT-004] simular casa por matrícula e por e-mail, sem gravar; confirmar lança uma nota por linha com grade_create e grade_imported', async () => {
    const buffer = csv([
        ['Aluno', 'RA', 'Email', 'Nota'],
        ['Ana Souza', 'M-1', '', '7,5'],
        ['', '', 'bruno@notas.local', '9'],
        ['Dora', 'M-4', '', '6,0'],
        ['Caio Outra Turma', 'M-3', '', '8'],
        ['Fulano', 'M-999', '', '5'],
        ['Eli', 'M-5', '', '11'],
        ['Ninguém', '', '', '3'],
    ]);
    const sim = await simulate('professor', buffer);
    assert.equal(sim.status, 200, sim.body.error);
    assert.deepEqual(sim.body.mapeamento, { 0: 'name', 1: 'matricula', 2: 'email', 3: 'nota' });
    assert.deepEqual(sim.body.avaliacao, { examKey: MANUAL, titulo: 'Seminário de redes', manual: true, tipoRotulo: sim.body.avaliacao.tipoRotulo });
    assert.ok(sim.body.avaliacao.tipoRotulo);
    const byLine = Object.fromEntries(sim.body.linhas.map(row => [row.n, row]));
    assert.equal(byLine[2].acao, 'lancar');
    assert.equal(byLine[2].nota, 75);
    assert.deepEqual(byLine[2].cadastro, { nome: 'Ana Souza' });
    assert.equal(byLine[3].acao, 'lancar');
    assert.equal(byLine[3].nota, 90);
    assert.equal(byLine[4].acao, 'lancar', 'aluna sem e-mail achada pela matrícula');
    assert.equal(byLine[5].acao, 'erro');
    assert.match(byLine[5].mensagens.join(' '), /não está matriculado na turma 1A/);
    assert.equal(byLine[5].cadastro, undefined, 'aluno de outra turma não tem o nome revelado');
    assert.match(byLine[6].mensagens.join(' '), /Nenhum aluno cadastrado com a matrícula M-999/);
    assert.match(byLine[7].mensagens.join(' '), /passa de 10/);
    assert.match(byLine[8].mensagens.join(' '), /Falta a matrícula ou o e-mail/);
    assert.deepEqual(sim.body.resumo, { total: 7, lancar: 3, ignorar: 0, erro: 4 });
    assert.equal(db.memory.submissions.length, 0, 'simular não grava');
    assert.equal(audits('grade_imported').length, 0);

    const done = await confirm('professor', buffer);
    assert.equal(done.status, 200, done.body.error);
    assert.deepEqual([done.body.lancadas, done.body.ignoradas, done.body.erros, done.body.publicadas], [3, 0, 4, 0]);
    const ana = subsOf('ana@notas.local', MANUAL);
    assert.equal(ana.length, 1);
    assert.equal(ana[0].score, 75);
    assert.equal(ana[0].type, 'manual');
    assert.equal(ana[0].entryMode, 'quick');
    assert.equal(ana[0].gradePublished, false);
    assert.equal(ana[0].attemptNumber, 1);
    assert.equal(ana[0].resultStatus, 'considered');
    assert.equal(ana[0].launchedBy, 'prof@notas.local');
    assert.equal(ana[0].importSha256, sha(buffer));
    assert.deepEqual(ana[0].student, { name: 'Ana Souza', email: 'ana@notas.local', studentClass: '1A', courseId: COURSE });
    assert.equal(subsOf('alu_00000000000000b4@sem-email.invalid', MANUAL)[0].score, 60);
    assert.equal(subsOf('caio@notas.local', MANUAL).length, 0);
    const creates = audits('grade_create');
    assert.equal(creates.length, 3, 'uma grade_create por nota');
    assert.match(creates[0].newValue, /importada por planilha/);
    assert.equal(creates[0].category, 'grade');
    const summary = audits('grade_imported');
    assert.equal(summary.length, 1);
    assert.equal(summary[0].category, 'grade');
    assert.equal(summary[0].examKey, MANUAL);
    assert.equal(summary[0].studentClass, '1A');
    assert.equal(summary[0].courseId, COURSE);
    assert.deepEqual(
        { notas: summary[0].details.notas, ignoradas: summary[0].details.ignoradas, erros: summary[0].details.erros, publicadas: summary[0].details.publicadas, sha256: summary[0].details.sha256 },
        { notas: 3, ignoradas: 0, erros: 4, publicadas: 0, sha256: sha(buffer) });
    assert.ok(!JSON.stringify(summary[0]).includes('Ana'), 'o resumo não leva nomes');

    // A nota importada aparece em Resultados como a lançada à mão (título da avaliação).
    const list = await as('professor', request(app).get(`/api/admin/submissions?courseId=${COURSE}&studentClass=1A`));
    assert.equal(list.status, 200);
    assert.equal(list.body.find(item => item.student.email === 'ana@notas.local').examTitle, 'Seminário de redes');
});

test('[UC-IMPORT-004] prova da estrutura: entra como impressa; escala 0 a 100; publicar já publica com grade_publish', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '80'], ['M-2', '45%']]);
    const done = await confirm('professor', buffer, { examKey: 'Prova_1', escala: '0-100', publicar: 'sim' });
    assert.equal(done.status, 200, done.body.error);
    assert.equal(done.body.publicadas, 2);
    const ana = subsOf('ana@notas.local', 'Prova_1')[0];
    assert.equal(ana.type, 'impressa');
    assert.equal(ana.score, 80);
    assert.equal(ana.correctCount, null);
    assert.equal(ana.totalCount, null);
    assert.equal(ana.gradePublished, true);
    assert.equal(ana.gradePublishedBy, 'prof@notas.local');
    assert.ok(Number(ana.gradePublishedAt) > 0);
    assert.equal(subsOf('bruno@notas.local', 'Prova_1')[0].score, 45);
    assert.equal(audits('grade_publish').length, 2);

    // A aluna vê a nota publicada (o lançamento entra na lista dela).
    const report = await as('professor', request(app).get(`/api/admin/student/report?email=ana@notas.local&courseId=${COURSE}&studentClass=1A`));
    assert.equal(report.status, 200);
    assert.ok(JSON.stringify(report.body).includes('Prova_1') || JSON.stringify(report.body).includes('Prova 1'));
});

test('[UC-IMPORT-004] avaliação conferida como no lançamento manual: arquivada, de outra turma, inexistente ou fora do curso dão 400', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '7']]);
    const archived = await simulate('professor', buffer, { examKey: 'man_arquivada_1' });
    assert.equal(archived.status, 400);
    assert.match(archived.body.error, /arquivada/);
    const otherClass = await simulate('outro', buffer, { studentClass: '1B', examKey: MANUAL });
    assert.equal(otherClass.status, 400);
    assert.match(otherClass.body.error, /não encontrada nesta turma/);
    const missing = await simulate('professor', buffer, { examKey: 'Prova_X' });
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /não encontrada ou sem questões/);
    db.memory.evaluations.Prova_Solta = db.memory.evaluations.Prova_1;
    const outside = await simulate('professor', buffer, { examKey: 'Prova_Solta' });
    assert.equal(outside.status, 400);
    assert.match(outside.body.error, /não faz parte do curso da turma\./);
    // O lançamento manual continua com a frase de sempre.
    const single = await as('professor', request(app).post('/api/admin/submissions/create')).send({ studentEmail: 'ana@notas.local', courseId: COURSE, studentClass: '1A', examKey: 'Prova_Solta', grade: 7 });
    assert.equal(single.status, 400);
    assert.equal(single.body.error, 'Esta prova não faz parte do curso da turma do aluno.');
    const singleArchived = await as('professor', request(app).post('/api/admin/submissions/create')).send({ studentEmail: 'ana@notas.local', courseId: COURSE, studentClass: '1A', examKey: 'man_arquivada_1', grade: 7 });
    assert.match(singleArchived.body.error, /arquivada/);
    assert.equal(db.memory.submissions.length, 0);
});

test('[UC-IMPORT-004] quem já tem nota fica como está; com "nova tentativa", entra como tentativa seguinte', async () => {
    const first = await as('professor', request(app).post('/api/admin/submissions/create')).send({ studentEmail: 'ana@notas.local', courseId: COURSE, studentClass: '1A', examKey: MANUAL, grade: '6' });
    assert.equal(first.status, 200, first.body.error);
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '8'], ['M-2', '7']]);
    const sim = await simulate('professor', buffer);
    const ana = sim.body.linhas.find(row => row.n === 2);
    assert.equal(ana.acao, 'ignorar');
    assert.equal(ana.notaAnterior, 60);
    assert.match(ana.mensagens.join(' '), /Já tem nota 6,0 \(ainda não publicada\) nesta avaliação: fica como está/);
    const done = await confirm('professor', buffer);
    assert.equal(done.status, 200, done.body.error);
    assert.deepEqual([done.body.lancadas, done.body.ignoradas], [1, 1]);
    assert.deepEqual(subsOf('ana@notas.local', MANUAL).map(item => item.score), [60]);

    const again = await confirm('professor', buffer, { novaTentativa: 'sim' });
    assert.equal(again.status, 200, again.body.error);
    const anaRows = subsOf('ana@notas.local', MANUAL);
    assert.deepEqual(anaRows.map(item => [item.score, item.attemptNumber]), [[60, 1], [80, 2]]);
    assert.deepEqual(subsOf('bruno@notas.local', MANUAL).map(item => item.attemptNumber), [1, 2]);
    const row = again.body.linhas.find(item => item.n === 2);
    assert.match(row.mensagens.join(' '), /entra como tentativa 2 \(regra da avaliação: Melhor nota\)/);
});

// Ajuste 1: "já tem nota" seguia só o arquivamento. A tentativa anulada fora da conta
// (integridade 'desconsiderar' ou resultStatus 'invalidated') fazia a linha ser ignorada com
// "Já tem nota 0,0", e o professor que importava a nota da prova refeita no papel não
// conseguia lançá-la sem "nova tentativa".
test('[UC-IMPORT-004] já tem nota segue a regra da nota: anulada fora da conta não conta; anulada com zero e aguardando correção ficam, com a mensagem certa', () => {
    const cls = { name: '1A', courseId: COURSE };
    const student = { id: 'alu_1', name: 'Ana Souza', email: 'ana@notas.local', matricula: 'M-1', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] };
    const run = (previous, extra = {}) => rules.analyzeGradeImport({
        linhas: [{ numero: 2, valores: ['M-1', '8'] }],
        mapping: { 0: 'matricula', 1: 'nota' },
        students: [student],
        cls,
        previousAttempts: () => previous,
        ...extra,
    }).linhas[0];
    const sub = (fields) => ({ id: `s${Math.random()}`, score: 0, attemptNumber: 1, timestamp: 1, ...fields });

    // Ajuste 2: resultStatus 'invalidated' não tira a entrega da conta na regra da nota
    // (calculateAttemptResult, contrato C1 do P3): o quadro mostra a nota dela, e a
    // importação também diz que já tem nota.
    const invalidated = run([sub({ score: 90, resultStatus: 'invalidated', gradePublished: true })]);
    assert.equal(invalidated.acao, 'ignorar');
    assert.equal(invalidated.notaAnterior, 90);
    assert.match(invalidated.mensagens[0], /^Já tem nota 9,0 nesta avaliação: fica como está\./);

    // Ajuste 2: entrega com nota inválida (vazia ou fora de 0 a 100) não é nota pela regra
    // (o quadro não mostra nada): não segura a linha.
    const invalidScore = run([sub({ score: '' })]);
    assert.equal(invalidScore.acao, 'lancar');
    assert.equal(invalidScore.tentativa, 2);
    assert.equal(invalidScore.notaAnterior, undefined);
    assert.match(invalidScore.mensagens.join(' '), /não têm nota que conte \(arquivadas, anuladas fora da conta ou sem nota válida\): entra como tentativa 2/);
    assert.doesNotMatch(invalidScore.mensagens.join(' '), /Já tem/);

    const discarded = run([sub({ score: 90, integrity: { decisao: 'desconsiderar', motivo: 'cola' } })]);
    assert.equal(discarded.acao, 'lancar');
    assert.equal(discarded.notaAnterior, undefined);

    const archived = run([sub({ score: 90, resultStatus: 'archived' })]);
    assert.equal(archived.acao, 'lancar');

    // Desfeita a anulação, a entrega volta a contar com a nota dela.
    const undone = run([sub({ score: 90, gradePublished: true, integrity: { decisao: 'desconsiderar', desfeitaEm: 5 } })]);
    assert.equal(undone.acao, 'ignorar');
    assert.equal(undone.notaAnterior, 90);
    assert.match(undone.mensagens[0], /^Já tem nota 9,0 nesta avaliação: fica como está\./);

    const zeroed = run([sub({ score: 90, integrity: { decisao: 'zero', motivo: 'cola' } })]);
    assert.equal(zeroed.acao, 'ignorar');
    assert.equal(zeroed.notaAnterior, 0);
    assert.match(zeroed.mensagens[0], /Já tem nota 0,0 \(tentativa anulada por integridade, conta zero\) nesta avaliação: fica como está\. Para lançar esta nota também, marque "Lançar como nova tentativa"\./);

    const waiting = run([sub({ score: 40, correcao: { situacao: 'pendente' } })]);
    assert.equal(waiting.acao, 'ignorar');
    assert.equal(waiting.notaAnterior, null);
    assert.match(waiting.mensagens[0], /Já tem entrega aguardando correção \(ainda sem nota\) nesta avaliação: fica como está/);
    assert.doesNotMatch(waiting.mensagens.join(' '), /nota 4,0/);

    // Com "nova tentativa" as duas entram como tentativa seguinte, com o que já existe dito.
    const zeroedNew = run([sub({ score: 90, integrity: { decisao: 'zero' } })], { novaTentativa: true });
    assert.equal(zeroedNew.acao, 'lancar');
    assert.match(zeroedNew.mensagens.join(' '), /Já tem nota 0,0 \(tentativa anulada por integridade, conta zero\): entra como tentativa 2/);
    const waitingNew = run([sub({ score: 40, correcao: { situacao: 'pendente' } })], { novaTentativa: true });
    assert.equal(waitingNew.acao, 'lancar');
    assert.match(waitingNew.mensagens.join(' '), /aguardando correção \(ainda sem nota\): entra como tentativa 2/);

    // Regra Média: o que já existe é a nota da regra, não a da última tentativa.
    const average = run([
        sub({ score: 60, attemptNumber: 1, aggregationPolicy: 'average', gradePublished: true }),
        sub({ score: 80, attemptNumber: 2, aggregationPolicy: 'average', gradePublished: true, timestamp: 2 }),
    ]);
    assert.equal(average.notaAnterior, 70);
    assert.match(average.mensagens[0], /Já tem nota 7,0 nesta avaliação/);
});

// Ajuste 2: "já tem nota" e a mensagem da nova tentativa juntavam a entrega de uma
// aplicação da prova no sistema com as do lançamento manual. O quadro (attemptGroupKey)
// põe cada aplicação numa coluna e o lançamento manual noutra: a conferência prometia
// "entra como tentativa 2 (regra: Melhor nota)" e o quadro mantinha as duas notas.
test('[UC-IMPORT-004] prova aplicada no sistema: segura a linha, e com "nova tentativa" a mensagem diz que a importada entra numa coluna à parte', () => {
    const cls = { name: '1A', courseId: COURSE };
    const student = { id: 'alu_1', name: 'Ana Souza', email: 'ana@notas.local', matricula: 'M-1', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] };
    const run = (previous, extra = {}) => rules.analyzeGradeImport({
        linhas: [{ numero: 2, valores: ['M-1', '7,5'] }],
        mapping: { 0: 'matricula', 1: 'nota' },
        students: [student],
        cls,
        previousAttempts: () => previous,
        ...extra,
    }).linhas[0];
    const sub = (fields) => ({ id: `s${Math.random()}`, score: 80, attemptNumber: 1, gradePublished: true, timestamp: 1, student: { email: 'ana@notas.local', studentClass: '1A', courseId: COURSE }, ...fields });
    const online = fields => sub({ applicationId: 'app_1', type: 'online', ...fields });

    // Sem a opção: a nota da aplicação segura a linha, dita como da prova no sistema.
    const held = run([online({ integrity: { decisao: 'zero', motivo: 'cola' } })]);
    assert.equal(held.acao, 'ignorar');
    assert.equal(held.notaAnterior, 0);
    assert.match(held.mensagens[0], /^Já tem nota 0,0 \(tentativa anulada por integridade, conta zero\) na prova aplicada no sistema nesta avaliação: fica como está\./);

    // Com a opção: tentativa 1 do lançamento manual, sem prometer a regra das tentativas.
    const fresh = run([online({ integrity: { decisao: 'zero', motivo: 'cola' } })], { novaTentativa: true });
    assert.equal(fresh.acao, 'lancar');
    assert.equal(fresh.tentativa, 1);
    assert.deepEqual(fresh.anteriores, []);
    const text = fresh.mensagens.join(' ');
    assert.doesNotMatch(text, /entra como tentativa|regra da avaliação/);
    assert.match(text, /Já tem nota 0,0 \(tentativa anulada por integridade, conta zero\) na prova aplicada no sistema: essa nota fica na coluna da aplicação no quadro e esta entra numa coluna à parte \(lançamento manual\); uma não substitui a outra\. Se a nota da aplicação não deve contar, anule aquela entrega com "Desconsiderar" antes de importar\./);

    // Aplicação e lançamento manual: a regra e o número da tentativa são os do grupo manual.
    const manualPrev = sub({ score: 60, type: 'impressa', attemptNumber: 1 });
    const both = run([online({ attemptNumber: 3 }), manualPrev], { novaTentativa: true });
    assert.equal(both.tentativa, 2);
    assert.equal(both.notaAnterior, 60);
    assert.deepEqual(both.anteriores, [manualPrev]);
    assert.match(both.mensagens.join(' '), /Já tem nota 6,0 no lançamento manual: entra como tentativa 2 \(regra da avaliação: Melhor nota\)\. Já tem nota 8,0 na prova aplicada no sistema: essa nota fica na coluna da aplicação/);
    const bothHeld = run([online({}), manualPrev]);
    assert.match(bothHeld.mensagens[0], /^Já tem nota 6,0 e nota 8,0 na prova aplicada no sistema nesta avaliação: fica como está\./);

    // Aplicação anulada com "desconsiderar": não segura, e a mensagem diz onde a nota entra.
    const discarded = run([online({ integrity: { decisao: 'desconsiderar', motivo: 'cola' } })]);
    assert.equal(discarded.acao, 'lancar');
    assert.equal(discarded.tentativa, 1);
    assert.match(discarded.mensagens.join(' '), /A entrega da prova aplicada no sistema não tem nota que conte .*: esta entra na coluna do lançamento manual\./);

    // Entrega da mesma avaliação em outra turma está no quadro dela: aqui não conta.
    const otherClass = run([sub({ student: { email: 'ana@notas.local', studentClass: '1B', courseId: COURSE } })]);
    assert.equal(otherClass.acao, 'lancar');
    assert.equal(otherClass.tentativa, 1);
    assert.doesNotMatch(otherClass.mensagens.join(' '), /Já tem|anteriores/);

    // Registro antigo sem curso e sem turma: completado (aqui pela turma escolhida; na rota,
    // pelo cadastro, como no quadro) e conta como do lançamento manual.
    const legacy = run([{ id: 'old', score: 50, attemptNumber: 1, gradePublished: true, student: { email: 'ana@notas.local' } }]);
    assert.equal(legacy.acao, 'ignorar');
    assert.equal(legacy.notaAnterior, 50);
});

test('[UC-IMPORT-004] pela rota: prova aplicada no sistema anulada com zero e "nova tentativa": o quadro mostra a coluna da aplicação e a do lançamento manual, como a conferência diz', async () => {
    db.memory.examApplications = [{ id: 'app_1', examKey: 'Prova_1', courseId: COURSE, studentClass: '1A', status: 'finished', createdAt: Date.now() - 100000, startedAt: Date.now() - 90000, finishedAt: Date.now() - 80000 }];
    db.memory.submissions.push({
        id: 'sub_online', applicationId: 'app_1', type: 'online', student: { name: 'Bruno Lima', email: 'bruno@notas.local', studentClass: '1A', courseId: COURSE },
        examKey: 'Prova_1', score: 80, attemptNumber: 1, resultStatus: 'considered', aggregationPolicy: 'latest', gradePublished: true,
        timestamp: new Date(Date.now() - 85000).toISOString(), integrity: { decisao: 'zero', motivo: 'Cola', por: 'prof@notas.local', em: Date.now() - 30000 },
    });
    const buffer = csv([['Matrícula', 'Nota'], ['M-2', '7,5']]);
    const fields = { examKey: 'Prova_1', novaTentativa: 'sim' };
    const sim = await simulate('professor', buffer, fields);
    assert.equal(sim.status, 200, sim.body.error);
    const row = sim.body.linhas[0];
    assert.deepEqual([row.acao, row.tentativa, row.notaAnterior], ['lancar', 1, 0]);
    assert.equal(row.anteriores, undefined);
    assert.match(row.mensagens.join(' '), /na prova aplicada no sistema: essa nota fica na coluna da aplicação no quadro e esta entra numa coluna à parte \(lançamento manual\)/);
    assert.doesNotMatch(row.mensagens.join(' '), /entra como tentativa/);

    const done = await confirm('professor', buffer, fields);
    assert.equal(done.status, 200, done.body.error);
    const launched = subsOf('bruno@notas.local', 'Prova_1').find(item => item.id !== 'sub_online');
    // A regra do grupo manual (Melhor nota, padrão), não a 'latest' da aplicação.
    assert.deepEqual([launched.attemptNumber, launched.aggregationPolicy, launched.applicationId], [1, 'highest', undefined]);
    const board = await as('professor', request(app).get(`/api/admin/gradebook?courseId=${COURSE}&studentClass=1A`));
    assert.equal(board.status, 200);
    const columns = board.body.columns.filter(column => /^Prova_1::/.test(column.id)).map(column => column.id);
    assert.deepEqual(columns.sort(), ['Prova_1::application:app_1', 'Prova_1::legacy']);
});

test('[UC-IMPORT-004] pela rota: entrega anulada com "desconsiderar" não impede a nota da prova refeita, que entra como tentativa 2', async () => {
    db.memory.submissions.push({
        id: 'sub_anulada', student: { name: 'Ana Souza', email: 'ana@notas.local', studentClass: '1A', courseId: COURSE },
        examKey: MANUAL, score: 0, attemptNumber: 1, type: 'manual', timestamp: new Date(Date.now() - 60000).toISOString(),
        integrity: { decisao: 'desconsiderar', motivo: 'Cola', por: 'prof@notas.local', em: Date.now() - 30000 },
    });
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '7']]);
    const sim = await simulate('professor', buffer);
    assert.equal(sim.status, 200, sim.body.error);
    assert.equal(sim.body.linhas[0].acao, 'lancar');
    assert.equal(sim.body.linhas[0].tentativa, 2);
    const done = await confirm('professor', buffer);
    assert.equal(done.status, 200, done.body.error);
    assert.deepEqual(subsOf('ana@notas.local', MANUAL).map(item => [item.score, item.attemptNumber]), [[0, 1], [70, 2]]);
});

// Ajuste 1: a lista para preencher trazia quem saiu da turma (Transferido, Inativo) e a
// importação lançava a nota dele com um aviso só.
test('[UC-IMPORT-004] quem saiu da turma (Inativo, Transferido, Evadido) fica fora da lista e da importação; Concluído continua', async () => {
    db.memory.students.push(
        { id: 'alu_00000000000000c1', name: 'Lucas Transferido', email: 'lucas@notas.local', matricula: 'M-6', status: 'Transferido', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000c2', name: 'Igor Inativo', email: 'igor@notas.local', matricula: 'M-7', status: 'Inativo', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000c3', name: 'Eva Evadida', email: 'eva@notas.local', matricula: 'M-8', status: 'evadido', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
        { id: 'alu_00000000000000c4', name: 'Carla Concluída', email: 'carla@notas.local', matricula: 'M-9', status: 'Concluído', classes: [{ name: '1A', courseId: COURSE }], studentClass: '1A' },
    );
    const template = await as('professor', request(app).get(`/api/admin/submissions/import/template?format=csv&courseId=${COURSE}&studentClass=1A`)).buffer(true);
    assert.equal(template.status, 200);
    const names = parseTabularFile(Buffer.from(template.text, 'utf8'), { nomeArquivo: 'notas.csv' }).linhas.map(linha => linha.valores[0]);
    assert.deepEqual(names, ['Ana Souza', 'Bruno Lima', 'Carla Concluída', 'Dora Sem Email', 'Eli']);

    const buffer = csv([['Matrícula', 'Nota'], ['M-6', '4'], ['M-7', '5'], ['M-8', '6'], ['M-9', '7'], ['M-1', '8']]);
    const sim = await simulate('professor', buffer);
    assert.equal(sim.status, 200, sim.body.error);
    assert.deepEqual(sim.body.linhas.map(row => row.acao), ['ignorar', 'ignorar', 'ignorar', 'lancar', 'lancar']);
    assert.match(sim.body.linhas[0].mensagens.join(' '), /Situação no cadastro: Transferido\. Quem saiu da turma fica de fora da importação; se precisar, lance a nota pelo "Lançar nota"\./);
    assert.match(sim.body.linhas[3].mensagens.join(' '), /Situação no cadastro: Concluído\./);
    const done = await confirm('professor', buffer);
    assert.equal(done.status, 200, done.body.error);
    assert.deepEqual([done.body.lancadas, done.body.ignoradas], [2, 3]);
    assert.equal(subsOf('lucas@notas.local', MANUAL).length, 0);
    assert.equal(subsOf('carla@notas.local', MANUAL).length, 1);
});

// Ajuste 1: os parâmetros da lista para preencher passam pelo inputSchema.
test('[UC-IMPORT-005] lista para preencher: formato, curso e turma conferidos pelo inputSchema', async () => {
    // Pelo administrador: o professor sem curso e turma válidos já para no escopo (403).
    const get = query => as('admin', request(app).get(`/api/admin/submissions/import/template?${query}`));
    const badFormat = await get(`format=pdf&courseId=${COURSE}&studentClass=1A`);
    assert.equal(badFormat.status, 400);
    assert.equal(badFormat.body.field, 'format');
    const noCourse = await get('format=csv&studentClass=1A');
    assert.equal(noCourse.status, 400);
    assert.equal(noCourse.body.field, 'courseId');
    const longClass = await get(`courseId=${COURSE}&studentClass=${'x'.repeat(101)}`);
    assert.equal(longClass.status, 400);
    assert.equal(longClass.body.field, 'studentClass');
    const upper = await get(`format=XLSX&courseId=${COURSE}&studentClass=1A`);
    assert.equal(upper.status, 200);
    assert.match(upper.headers['content-disposition'], /notas-1A\.xlsx/);
    const unknownClass = await get(`courseId=${COURSE}&studentClass=9Z`);
    assert.equal(unknownClass.status, 404);
    assert.equal(unknownClass.body.field, 'studentClass');
});

test('[UC-IMPORT-004] XLSX igual ao CSV; a lista da turma para baixar volta pela importação', async () => {
    const template = await as('professor', request(app).get(`/api/admin/submissions/import/template?format=csv&courseId=${COURSE}&studentClass=1A`)).buffer(true);
    assert.equal(template.status, 200);
    assert.match(template.headers['content-disposition'], /notas-1A\.csv/);
    const parsed = parseTabularFile(Buffer.from(template.text, 'utf8'), { nomeArquivo: 'notas.csv' });
    assert.deepEqual(parsed.cabecalho, ['Nome', 'Matrícula', 'E-mail', 'Nota']);
    assert.deepEqual(parsed.linhas.map(linha => linha.valores), [
        ['Ana Souza', 'M-1', 'ana@notas.local', ''],
        ['Bruno Lima', 'M-2', 'bruno@notas.local', ''],
        ['Dora Sem Email', 'M-4', '', ''],
        ['Eli', 'M-5', 'elisa@notas.local', ''],
    ], 'só a turma, em ordem de nome, sem o e-mail interno e com o nome social');
    // Sem notas preenchidas: tudo fica de fora.
    const empty = await simulate('professor', Buffer.from(template.text, 'utf8'));
    assert.deepEqual(empty.body.resumo, { total: 4, lancar: 0, ignorar: 4, erro: 0 });
    const nothing = await confirm('professor', Buffer.from(template.text, 'utf8'));
    assert.equal(nothing.status, 400);
    assert.equal(nothing.body.code, 'nothing_to_import');

    const xlsxTemplate = await as('professor', request(app).get(`/api/admin/submissions/import/template?format=xlsx&courseId=${COURSE}&studentClass=1A`))
        .buffer(true).parse((res, cb) => { const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(xlsxTemplate.status, 200);
    assert.deepEqual(parseTabularFile(xlsxTemplate.body, { nomeArquivo: 'notas.xlsx' }).cabecalho, ['Nome', 'Matrícula', 'E-mail', 'Nota']);

    const filled = parsed.linhas.map((linha, index) => [...linha.valores.slice(0, 3), ['7,5', '8', '', '10'][index]]);
    const xlsx = buildXlsx(filled.map(row => [row[0], row[1], row[2], row[3] === '' ? '' : Number(row[3].replace(',', '.'))]), { cabecalho: ['Nome', 'Matrícula', 'E-mail', 'Nota'], formatos: ['texto', 'texto', 'texto', 'nota'] });
    const fromCsv = await simulate('professor', csv([['Nome', 'Matrícula', 'E-mail', 'Nota'], ...filled]));
    const fromXlsx = await simulate('professor', xlsx, {}, 'notas.xlsx');
    assert.equal(fromXlsx.status, 200, fromXlsx.body.error);
    assert.deepEqual(fromXlsx.body.linhas.map(row => [row.acao, row.nota]), fromCsv.body.linhas.map(row => [row.acao, row.nota]));
    assert.deepEqual(fromXlsx.body.resumo, { total: 4, lancar: 3, ignorar: 1, erro: 0 });

    // Professor de outra turma não baixa a lista desta.
    assert.equal((await as('outro', request(app).get(`/api/admin/submissions/import/template?courseId=${COURSE}&studentClass=1A`))).status, 403);
});

test('[UC-IMPORT-005] matrícula de outra pessoa (nome diferente na planilha) é erro; aluno repetido no arquivo é erro na segunda linha', async () => {
    const buffer = csv([
        ['Nome', 'Matrícula', 'E-mail', 'Nota'],
        ['Bruno Lima', 'M-1', '', '7'],
        ['Ana Paula de Souza', 'M-1', '', '7'],
        ['Ana Souza', '', 'ana@notas.local', '8'],
        ['Bruno Lima', 'M-1', 'bruno@notas.local', '9'],
        ['Bruno', 'M-5', '', '6'],
        ['Elisa', 'M-5', '', '6'],
    ]);
    const sim = await simulate('professor', buffer);
    const byLine = Object.fromEntries(sim.body.linhas.map(row => [row.n, row]));
    assert.equal(byLine[2].acao, 'erro');
    assert.match(byLine[2].mensagens.join(' '), /A matrícula M-1 é de Ana Souza nesta turma, e a planilha diz Bruno Lima/);
    assert.equal(byLine[3].acao, 'lancar', 'nome parecido (mesmo primeiro nome, duas palavras em comum) confirma');
    assert.equal(byLine[4].acao, 'erro');
    assert.match(byLine[4].mensagens.join(' '), /já está na linha 3/);
    assert.match(byLine[5].mensagens.join(' '), /O e-mail é de um aluno cadastrado e a matrícula é de outro/);
    // Só o primeiro nome: o de outro aluno não confirma; o do cadastro confirma.
    assert.equal(byLine[6].acao, 'erro');
    assert.match(byLine[6].mensagens.join(' '), /é de Eli nesta turma, e a planilha diz Bruno/);
    assert.equal(byLine[7].acao, 'lancar');
});

test('[UC-IMPORT-005] arquivo, escolhas ou notas diferentes do conferido dão 409 e não gravam; sem a conferência, 400', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '7'], ['M-2', '8']]);
    const sim = await simulate('professor', buffer);
    const other = csv([['Matrícula', 'Nota'], ['M-1', '10'], ['M-2', '8']]);
    const changedFile = await postImport('professor', other, { ...BASE, modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(changedFile.status, 409);
    assert.equal(changedFile.body.code, 'import_changed');
    const changedScale = await postImport('professor', buffer, { ...BASE, escala: '0-100', modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(changedScale.status, 409);
    const changedPublish = await postImport('professor', buffer, { ...BASE, publicar: 'sim', modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(changedPublish.status, 409);
    const noConference = await postImport('professor', buffer, { ...BASE, modo: 'confirmar', sha256: sim.body.sha256 });
    assert.equal(noConference.status, 400);
    // Nota lançada à mão entre os dois passos: a linha deixaria de lançar.
    await as('professor', request(app).post('/api/admin/submissions/create')).send({ studentEmail: 'ana@notas.local', courseId: COURSE, studentClass: '1A', examKey: MANUAL, grade: '5' });
    const raced = await postImport('professor', buffer, { ...BASE, modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(raced.status, 409);
    assert.match(raced.body.error, /mudaram desde a conferência/);
    assert.equal(db.memory.submissions.length, 1, 'só a nota lançada à mão');
    assert.equal(audits('grade_imported').length, 0);
});

test('[UC-IMPORT-005] turma encerrada: a simulação avisa e a confirmação dá 409 class_closed sem gravar', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '7']]);
    const original = academicCalendar.isClassClosed;
    try {
        const sim = await simulate('professor', buffer);
        academicCalendar.isClassClosed = cls => !!cls && cls.name === '1A' && cls.courseId === COURSE;
        const simClosed = await simulate('professor', buffer);
        assert.equal(simClosed.body.turmaEncerrada, true);
        const refused = await postImport('professor', buffer, { ...BASE, modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, 'class_closed');
        assert.equal(db.memory.submissions.length, 0);
    } finally {
        academicCalendar.isClassClosed = original;
    }
});

test('[UC-IMPORT-005] falha da gravação: as notas e a auditoria voltam como estavam e a resposta é 503', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-1', '7'], ['M-2', '8']]);
    const sim = await simulate('professor', buffer);
    const originalSave = db.save;
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('submissions')) {
            const error = new Error('Não foi possível gravar os dados agora.');
            error.code = 'ICLASS_DB_WRITE';
            return Promise.reject(error);
        }
        return originalSave.call(this, options);
    };
    try {
        const failed = await postImport('professor', buffer, { ...BASE, modo: 'confirmar', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
        assert.equal(failed.status, 503, JSON.stringify(failed.body));
        assert.equal(failed.body.retryable, true);
    } finally {
        db.save = originalSave;
    }
    assert.equal(db.memory.submissions.length, 0);
    assert.equal(audits('grade_create').length, 0);
    assert.equal(audits('grade_imported').length, 0);
});

test('[UC-IMPORT-005] escopo: professor só na turma dele; coordenação 403 read_only_account; professor auxiliar 403; administrador em qualquer turma', async () => {
    const buffer = csv([['Matrícula', 'Nota'], ['M-3', '7']]);
    const outside = await simulate('professor', buffer, { studentClass: '1B', examKey: 'Prova_1' });
    assert.equal(outside.status, 403);
    const coord = await simulate('coordenacao', buffer, { studentClass: '1B', examKey: 'Prova_1' });
    assert.equal(coord.status, 403);
    assert.equal(coord.body.code, 'read_only_account');
    const monitor = await simulate('monitor', buffer, { examKey: 'Prova_1' });
    assert.equal(monitor.status, 403);
    assert.equal((await as('monitor', request(app).get(`/api/admin/submissions/import/template?courseId=${COURSE}&studentClass=1A`))).status, 403);
    const own = await confirm('outro', buffer, { studentClass: '1B', examKey: 'Prova_1' });
    assert.equal(own.status, 200, own.body.error);
    assert.equal(subsOf('caio@notas.local', 'Prova_1')[0].score, 70);
    const adminDone = await confirm('admin', csv([['Matrícula', 'Nota'], ['M-2', '5']]), { examKey: 'Prova_1' });
    assert.equal(adminDone.status, 200, adminDone.body.error);
});

test('[UC-IMPORT-005] arquivo: sem planilha 400, PDF 400 unsupported_format, sem a coluna da nota não importa', async () => {
    const noFile = await postImport('professor', null, { modo: 'simular', ...BASE });
    assert.equal(noFile.status, 400);
    assert.equal(noFile.body.code, 'file_missing');
    const pdf = await simulate('professor', Buffer.from('%PDF-1.4 teste'), {}, 'notas.pdf');
    assert.equal(pdf.status, 400);
    assert.equal(pdf.body.code, 'unsupported_format');
    const noGrade = await simulate('professor', csv([['Matrícula', 'Observação'], ['M-1', 'faltou']]));
    assert.equal(noGrade.status, 200);
    assert.deepEqual(noGrade.body.problemasMapeamento, ['Escolha a coluna da Nota.']);
    // A tela escolhe a coluna: "Observação" vira a nota e "faltou" é nota inválida.
    const mapped = await simulate('professor', csv([['Matrícula', 'Resultado final'], ['M-1', '8,5']]), { mapeamento: { 0: 'matricula', 1: 'nota' } });
    assert.equal(mapped.body.linhas[0].acao, 'lancar');
    const badMap = await simulate('professor', csv([['Matrícula', 'Nota'], ['M-1', '8']]), { mapeamento: { 0: 'nota', 1: 'nota' } });
    assert.equal(badMap.status, 400);
    assert.equal(badMap.body.code, 'mapping_invalid');
});
