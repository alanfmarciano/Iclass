// Provas de demonstração do modo de teste (fase 3, A24 / P3-S14: fechamento das provas;
// conferências ao vivo do P3: "subir com TEST_MODE e o seed do testmode, que ganha uma
// avaliação de demonstração com os 6 tipos, imagem, tabela e código").
// POST /api/test/seed põe na turma 1DES (utils/demoExamSeed.js):
// - [UC-PROVA-004] a Avaliacao_IRCOM_2 com os seis tipos, imagem (data/uploads), tabela,
//   bloco de código, explicação em todas e a configuração salva montada no servidor;
// - [UC-CORRECAO-001] a aplicação regular dela, encerrada, com 8 entregas aguardando
//   correção (a dissertativa e a resposta curta que não bateu), na fila de Corrigir;
// - [UC-PROVA-006] a segunda chamada preparada só para os 4 sem entrega na regular (a
//   Alice entre eles): iniciada no Monitor, a Alice faz a prova dos seis tipos e vê a
//   imagem; quem fez a regular não entra;
// - [UC-PROVA-008] a Avaliacao_FECOP_4 agendada para o próximo dia útil, 08:00 às 09:30
//   no fuso da escola: a Alice vê "Abre em ..." e a varredura abre na hora.
// Um seed de novo não duplica nada e volta a demonstração ao começo (as entregas da
// regular, a segunda chamada já iniciada ou encerrada, o gabarito liberado e, [UC-PROVA-005],
// o gabarito corrigido ou a questão anulada na regular); a avaliação que o professor editou
// pela tela fica como ele deixou.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-demo-provas-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const schoolTime = require('../../backend/utils/schoolTime.js');
const examSchedule = require('../../backend/utils/examSchedule.js');
const demo = require('../../backend/utils/demoExamSeed.js');
const { createAdminSession, createStudentSession } = require('../../backend/utils/authSessions.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_legacy_01';
const CLASS = '1DES';
const ALICE = 'aluno@teste.local';
const BRUNO = 'bruno.souza@teste.local';
let app;

test.before(async () => {
    await db.init();
    app = createApp();
});
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const seed = async () => {
    const response = await request(app).post('/api/test/seed');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
};
const application = id => (db.memory.examApplications || []).find(item => item && item.id === id);
const demoApplications = () => (db.memory.examApplications || []).filter(item => item && item.seedDemo === demo.DEMO_MARK);
const demoSubmissions = () => (db.memory.submissions || []).filter(item => String(item.id || '').startsWith(demo.IDS.submissionPrefix));
const cls = () => db.memory.classes.find(item => item.name === CLASS && item.courseId === COURSE);

test('[UC-PROVA-004] o seed traz a prova dos seis tipos com imagem, tabela, código e explicação, montada no servidor', async () => {
    const body = await seed();
    assert.equal(body.demo.exams.exam, demo.TYPES_EXAM);
    const evaluation = db.memory.evaluations[demo.TYPES_EXAM];
    assert.deepEqual(evaluation.questions.map(question => question.type),
        ['multiple_choice', 'multiple_answer', 'true_false', 'numeric', 'short_answer', 'essay']);
    const first = evaluation.questions[0].text;
    assert.match(first, new RegExp(`!\\[[^\\]]+\\]\\(/uploads/${demo.DEMO_IMAGE.replace(/\./g, '\\.')}\\)`), 'imagem no enunciado');
    assert.match(first, /\| --- \| --- \| --- \|/, 'tabela no enunciado');
    assert.match(evaluation.questions[5].text, /```\nmodbus:/, 'bloco de código na dissertativa');
    assert.ok(evaluation.questions.every(question => question.explanation), 'explicação em todas');
    assert.equal(evaluation.questions[5].rubric.length, 3);
    assert.equal(evaluation.questions[3].numeric.unit, 'Hz');
    assert.equal(evaluation.questions[4].review, 'professor');
    // Pontos diferentes por questão (2 na de várias corretas, 3 na dissertativa).
    assert.deepEqual(evaluation.questions.map(question => question.points), [1, 2, 1, 1, 1, 3]);

    const png = fs.readFileSync(path.join(runtimePaths.UPLOADS_DIR, demo.DEMO_IMAGE));
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG de verdade');
    assert.equal(png.readUInt32BE(16), 640);

    // Configuração salva como a do exam-history/add: montada e conferida no servidor.
    const entry = cls().examHistory[demo.TYPES_EXAM].find(item => item.id === demo.IDS.typesHistory);
    assert.ok(entry && entry.montadaNoServidor && entry.gabaritoConferidoEm);
    assert.deepEqual(entry.versionSnapshots[0].questions.map(question => question.type), evaluation.questions.map(question => question.type));

    // O professor abre a imagem; sem sessão, não.
    const prof = createAdminSession(db.memory, 'professor@teste.local');
    assert.equal((await request(app).get(`/uploads/${demo.DEMO_IMAGE}`).query({ access: prof })).status, 200);
    assert.equal((await request(app).get(`/uploads/${demo.DEMO_IMAGE}`)).status, 401);
});

test('[UC-CORRECAO-001] a regular encerrada deixa 8 entregas aguardando correção na fila de Corrigir, sem nota publicada', async () => {
    await seed();
    const regular = application(demo.IDS.regular);
    assert.equal(regular.status, 'finished');
    assert.equal(regular.finalidade, 'regular');
    const rows = demoSubmissions();
    assert.equal(rows.length, 8);
    rows.forEach(row => {
        assert.equal(row.applicationId, demo.IDS.regular);
        assert.equal(row.correcao && row.correcao.situacao, 'pendente', `${row.student.email} aguardando correção`);
        assert.equal(row.gradePublished, false);
        assert.equal(row.pointsPossible, 9);
        const essay = row.gradedAnswers.find(answer => answer.type === 'essay');
        assert.equal(essay.pending, true);
        assert.ok(essay.studentResponse, 'texto da dissertativa guardado');
    });
    assert.ok(!rows.some(row => row.student.email === ALICE), 'a Alice não fez a regular');

    const prof = createAdminSession(db.memory, 'professor@teste.local');
    const queue = await request(app)
        .get(`/api/admin/corrections?courseId=${COURSE}&studentClass=${CLASS}&applicationId=${demo.IDS.regular}`)
        .set('x-admin-session', prof);
    assert.equal(queue.status, 200, JSON.stringify(queue.body));
    assert.equal(queue.body.total, 8);
});

test('[UC-PROVA-006] a segunda chamada é só de quem não entregou na regular; a Alice faz a prova dos seis tipos e vê a imagem', async () => {
    await seed();
    const secondCall = application(demo.IDS.secondCall);
    assert.equal(secondCall.status, 'prepared');
    assert.equal(secondCall.finalidade, 'segunda_chamada');
    assert.deepEqual([...secondCall.participants].sort(),
        [ALICE, 'joao.martins@teste.local', 'karen.alves@teste.local', 'lucas.ribeiro@teste.local']);
    assert.equal(cls().onlineExamConfigs[demo.TYPES_EXAM].status, 'prepared');

    const admin = createAdminSession(db.memory, 'admin@teste.local');
    const started = await request(app)
        .post(`/api/admin/exam-applications/${secondCall.id}/control`)
        .set('x-admin-session', admin)
        .send({ action: 'start' });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const alice = createStudentSession(db.memory, ALICE);
    const imageFor = token => request(app).get(`/uploads/${demo.DEMO_IMAGE}`).query({ access: token });
    assert.equal((await imageFor(alice)).status, 403, 'antes de começar, a imagem não sai');
    const attempt = await request(app)
        .post(`/api/student/exam-applications/${secondCall.id}/start-attempt`)
        .set('x-session-token', alice)
        .send({});
    assert.equal(attempt.status, 200, JSON.stringify(attempt.body));
    assert.equal(attempt.body.questions.length, 6);
    const raw = JSON.stringify(attempt.body.questions);
    ['explanation', 'acceptedAnswers', 'rubric', 'expectedAnswer', 'correctAnswers'].forEach(field => {
        assert.ok(!raw.includes(`"${field}"`), `${field} não vai ao aluno`);
    });
    assert.equal((await imageFor(alice)).status, 200, 'com a tentativa aberta, a imagem sai');

    // O Bruno entregou na regular: fora da segunda chamada.
    const bruno = createStudentSession(db.memory, BRUNO);
    const refused = await request(app)
        .post(`/api/student/exam-applications/${secondCall.id}/start-attempt`)
        .set('x-session-token', bruno)
        .send({});
    assert.equal(refused.status, 403);
    assert.equal((await imageFor(bruno)).status, 403);
});

test('[UC-PROVA-008] a FECOP_4 fica agendada para o próximo dia útil (08:00 às 09:30 da escola), aparece ao aluno e abre sozinha na hora', async () => {
    await seed();
    const scheduled = application(demo.IDS.scheduled);
    assert.equal(scheduled.examKey, demo.SCHEDULED_EXAM);
    assert.equal(scheduled.status, 'prepared');
    const now = Date.now();
    const agenda = examSchedule.applicationAgenda(scheduled);
    assert.ok(agenda.abreEm > now, 'abre no futuro');
    assert.equal(agenda.fechaEm - agenda.abreEm, 90 * 60 * 1000);
    const opens = schoolTime.localParts(agenda.abreEm);
    assert.equal(opens.time, '08:00');
    const weekday = new Date(`${opens.date}T12:00:00Z`).getUTCDay();
    assert.ok(weekday >= 1 && weekday <= 5, 'dia útil');
    assert.notEqual(opens.date, schoolTime.schoolDateOf(now), 'nunca hoje');

    const alice = createStudentSession(db.memory, ALICE);
    const list = await request(app)
        .get(`/api/student/exam-applications?studentClass=${CLASS}&courseId=${COURSE}`)
        .set('x-session-token', alice);
    assert.equal(list.status, 200);
    assert.ok(!list.body.applications.some(item => item.id === scheduled.id), 'não está aberta');
    const item = list.body.agendadas.find(entry => entry.id === scheduled.id);
    assert.ok(item, 'na lista de agendadas');
    assert.ok(!JSON.stringify(item).includes('questions'), 'sem questões');

    // Na hora, a varredura abre (o mesmo timer do servidor).
    examSchedule.sweepSchedules(db.memory, { now: agenda.abreEm + 1000 });
    assert.equal(application(demo.IDS.scheduled).status, 'running');
});

test('[UC-PROVA-008] seed de novo: nada duplica, as entregas voltam ao estado inicial, a agendada vencida ganha horário novo e a prova editada pela tela fica', async () => {
    await seed();
    const before = demoApplications().map(item => item.id).sort();
    // O professor corrige uma entrega do seed; a agendada passou do horário sem abrir.
    const graded = demoSubmissions()[0];
    graded.correcao.situacao = 'concluida';
    const scheduled = application(demo.IDS.scheduled);
    scheduled.status = 'prepared';
    scheduled.agenda.abreEm = Date.now() - 3 * 60 * 60 * 1000;
    scheduled.agenda.fechaEm = Date.now() - 2 * 60 * 60 * 1000;
    scheduled.agenda.perdida = true;

    await seed();
    assert.deepEqual(demoApplications().map(item => item.id).sort(), before, 'as mesmas aplicações, sem cópia');
    assert.equal(demoSubmissions().length, 8);
    assert.ok(demoSubmissions().every(row => row.correcao.situacao === 'pendente'), 'entregas do seed refeitas');
    assert.equal(cls().examHistory[demo.TYPES_EXAM].filter(item => item.id === demo.IDS.typesHistory).length, 1);
    const renewed = examSchedule.applicationAgenda(application(demo.IDS.scheduled));
    assert.ok(renewed.abreEm > Date.now() && renewed.perdida !== true, 'agenda nova no futuro');

    // A prova editada pela tela (o PUT soma revision) não é trocada pela do seed.
    const prof = createAdminSession(db.memory, 'admin@teste.local');
    const questions = demo.typesEvaluationQuestions().slice(0, 2);
    const saved = await request(app)
        .put(`/api/admin/evaluation/${demo.TYPES_EXAM}`)
        .set('x-admin-session', prof)
        .send({ title: 'Minha prova de redes', theme: 'Redes', rubric: '', questions });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await seed();
    assert.equal(db.memory.evaluations[demo.TYPES_EXAM].title, 'Minha prova de redes');
    assert.equal(db.memory.evaluations[demo.TYPES_EXAM].questions.length, 2);
});

// Ajuste 1 do A24: o seed de novo volta a segunda chamada ao começo, esteja ela em
// andamento ou encerrada. Antes, a entrega real da Alice e o estado da tentativa dela
// ficavam ligados ao mesmo id e ela levava "Limite de tentativas atingido".
for (const ending of ['em andamento', 'encerrada']) {
    test(`[UC-PROVA-006] seed de novo com a segunda chamada ${ending}: a Alice volta à lista e começa a prova de novo`, async () => {
        // O teste anterior editou a prova pela tela; sem ela, o seed põe a de demonstração.
        delete db.memory.evaluations[demo.TYPES_EXAM];
        await seed();
        const admin = createAdminSession(db.memory, 'admin@teste.local');
        const control = action => request(app)
            .post(`/api/admin/exam-applications/${demo.IDS.secondCall}/control`)
            .set('x-admin-session', admin)
            .send({ action, inProgressPolicy: 'discard' });
        assert.equal((await control('start')).status, 200);
        const alice = createStudentSession(db.memory, ALICE);
        const attempt = await request(app)
            .post(`/api/student/exam-applications/${demo.IDS.secondCall}/start-attempt`)
            .set('x-session-token', alice)
            .send({});
        assert.equal(attempt.status, 200, JSON.stringify(attempt.body));
        const submitted = await request(app)
            .post('/api/student/submit')
            .set('x-session-token', alice)
            .send({
                applicationId: demo.IDS.secondCall, attemptId: attempt.body.attemptId,
                examConfigVersion: attempt.body.examConfigVersion, examKey: demo.TYPES_EXAM,
                answers: { 1: 'A' }, studentClass: CLASS, courseId: COURSE,
            });
        assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
        assert.ok(db.memory.submissions.some(item => item.applicationId === demo.IDS.secondCall), 'entrega real da Alice');
        if (ending === 'encerrada') assert.equal((await control('finish')).status, 200);
        // O professor libera o gabarito depois de encerrar (a demonstração da revisão).
        cls().releasedItems[`Gabarito_${demo.TYPES_EXAM}`] = true;

        const body = await seed();
        const secondCall = application(demo.IDS.secondCall);
        assert.equal(secondCall.status, 'prepared');
        assert.ok(secondCall.participants.includes(ALICE), 'a Alice volta à lista de quem faltou');
        assert.deepEqual([...body.demo.exams.secondCall].sort(), [...secondCall.participants].sort());
        assert.equal(db.memory.submissions.filter(item => item.applicationId === demo.IDS.secondCall).length, 0, 'sem entrega da segunda chamada');
        assert.equal(demoSubmissions().length, 8);
        assert.ok(!Object.values(db.memory.studentExamState || {}).some(state => state && state.applicationId === demo.IDS.secondCall), 'sem tentativa guardada');
        assert.equal(cls().releasedItems[`Gabarito_${demo.TYPES_EXAM}`], false, 'gabarito bloqueado de novo');
        assert.notEqual(cls().activeExamKey, demo.TYPES_EXAM);

        assert.equal((await control('start')).status, 200);
        const again = await request(app)
            .post(`/api/student/exam-applications/${demo.IDS.secondCall}/start-attempt`)
            .set('x-session-token', createStudentSession(db.memory, ALICE))
            .send({});
        assert.equal(again.status, 200, JSON.stringify(again.body));
        assert.equal(again.body.questions.length, 6);
        assert.equal((await control('finish')).status, 200);
    });
}

// Ajuste 2 do A24: "Corrigir gabarito" na regular grava a letra nova na regular, na
// configuração salva (eh_seed_ircom2) e na segunda chamada preparada; anular grava na
// regular. Antes, o seed de novo reaproveitava a regular encerrada e a configuração salva,
// e a demonstração ficava com o gabarito errado (na regular, na montagem e em toda
// segunda chamada refeita) até apagar a pasta de dados.
test('[UC-PROVA-005] seed de novo depois de Corrigir gabarito e anular na regular: o gabarito, as notas e a segunda chamada voltam ao começo', async () => {
    delete db.memory.evaluations[demo.TYPES_EXAM];
    await seed();
    const gradesOf = () => demoSubmissions()
        .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .map(row => [row.score, row.correctCount, row.totalCount]);
    const clean = gradesOf();
    const answerOf = (snapshots, number) => {
        const question = (snapshots || [])[0].questions.find(item => Number(item.originalNumber) === number);
        return question.correctAnswer;
    };
    const entry = () => cls().examHistory[demo.TYPES_EXAM].find(item => item.id === demo.IDS.typesHistory);
    assert.equal(answerOf(entry().versionSnapshots, 1), 'A');

    const admin = createAdminSession(db.memory, 'admin@teste.local');
    const corrected = await request(app)
        .post(`/api/admin/exam-applications/${demo.IDS.regular}/answer-key-correction`)
        .set('x-admin-session', admin)
        .send({ questionNumber: 1, correctAnswer: 'B', motivo: 'Demonstração do Corrigir gabarito' });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    const annulled = await request(app)
        .post('/api/admin/annul-question')
        .set('x-admin-session', admin)
        .send({ applicationId: demo.IDS.regular, questionNumber: 3, mode: 'remover_do_total', reason: 'Demonstração' });
    assert.equal(annulled.status, 200, JSON.stringify(annulled.body));
    // A correção chegou à configuração salva e à segunda chamada preparada (é o que o
    // seed de novo precisa desfazer).
    assert.equal(answerOf(entry().versionSnapshots, 1), 'B');
    assert.equal(answerOf(application(demo.IDS.secondCall).versionSnapshots, 1), 'B');
    assert.notDeepEqual(gradesOf(), clean);

    await seed();
    const regular = application(demo.IDS.regular);
    assert.equal(regular.status, 'finished');
    assert.deepEqual(regular.annulledQuestions || [], [], 'sem anulação');
    assert.deepEqual(regular.answerKeyCorrections || [], [], 'sem correção de gabarito');
    assert.equal(answerOf(regular.versionSnapshots, 1), 'A');
    assert.equal(cls().examHistory[demo.TYPES_EXAM].filter(item => item.id === demo.IDS.typesHistory).length, 1);
    assert.equal(answerOf(entry().versionSnapshots, 1), 'A', 'configuração salva montada de novo');
    assert.equal(answerOf(application(demo.IDS.secondCall).versionSnapshots, 1), 'A', 'segunda chamada com o gabarito do seed');
    assert.deepEqual(gradesOf(), clean, 'as 8 entregas com as notas do seed limpo');
    assert.ok(demoSubmissions().every(row => row.totalCount === 6), 'as seis questões contam');
});

// J4 (pendência da A24): a agendada é refeita com o mesmo id depois de acontecer. Antes, a
// entrega e a tentativa da Alice ficavam ligadas a esse id: na agendada nova ela levava
// "Limite de tentativas atingido" e a entrega velha aparecia como se fosse da nova.
test('[UC-PROVA-008] seed de novo depois da agendada acontecer: a entrega velha sai e a Alice começa a agendada nova', async () => {
    delete db.memory.evaluations[demo.TYPES_EXAM];
    await seed();
    const id = demo.IDS.scheduled;
    const admin = createAdminSession(db.memory, 'admin@teste.local');
    const control = action => request(app)
        .post(`/api/admin/exam-applications/${id}/control`)
        .set('x-admin-session', admin)
        .send({ action, inProgressPolicy: 'discard' });
    // A varredura abre na hora; para o relógio de verdade, a agenda sai e a prova segue aberta.
    examSchedule.sweepSchedules(db.memory, { now: examSchedule.applicationAgenda(application(id)).abreEm + 1000 });
    assert.equal(application(id).status, 'running');
    delete application(id).agenda;
    const attempt = await request(app)
        .post(`/api/student/exam-applications/${id}/start-attempt`)
        .set('x-session-token', createStudentSession(db.memory, ALICE))
        .send({});
    assert.equal(attempt.status, 200, JSON.stringify(attempt.body));
    const submitted = await request(app)
        .post('/api/student/submit')
        .set('x-session-token', createStudentSession(db.memory, ALICE))
        .send({
            applicationId: id, attemptId: attempt.body.attemptId,
            examConfigVersion: attempt.body.examConfigVersion, examKey: demo.SCHEDULED_EXAM,
            answers: { 1: 'A' }, studentClass: CLASS, courseId: COURSE,
        });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
    assert.equal((await control('finish')).status, 200);
    cls().releasedItems[`Gabarito_${demo.SCHEDULED_EXAM}`] = true;

    await seed();
    const renewed = application(id);
    assert.equal(renewed.status, 'prepared');
    assert.ok(examSchedule.applicationAgenda(renewed).abreEm > Date.now(), 'horário novo');
    assert.equal(db.memory.submissions.filter(item => item.applicationId === id).length, 0, 'sem a entrega da agendada anterior');
    assert.ok(!Object.values(db.memory.studentExamState || {}).some(state => state && state.applicationId === id), 'sem tentativa guardada');
    assert.equal(cls().releasedItems[`Gabarito_${demo.SCHEDULED_EXAM}`], false, 'gabarito bloqueado de novo');

    delete renewed.agenda;
    assert.equal((await control('start')).status, 200);
    const again = await request(app)
        .post(`/api/student/exam-applications/${id}/start-attempt`)
        .set('x-session-token', createStudentSession(db.memory, ALICE))
        .send({});
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.attemptNumber, 1);
    assert.equal((await control('finish')).status, 200);
});

// J4 (leve da A24): os botões de acesso rápido do login chamam o seed a cada clique, com
// { completar: true }. O clique não desfaz a segunda chamada em andamento, a tentativa da
// Alice, a correção e a publicação do professor nem o gabarito corrigido na regular.
test('[UC-PROVA-005] seed com completar (acesso rápido): a segunda chamada em andamento, a tentativa da Alice e as correções ficam', async () => {
    delete db.memory.evaluations[demo.TYPES_EXAM];
    await seed();
    const admin = createAdminSession(db.memory, 'admin@teste.local');
    const corrected = await request(app)
        .post(`/api/admin/exam-applications/${demo.IDS.regular}/answer-key-correction`)
        .set('x-admin-session', admin)
        .send({ questionNumber: 1, correctAnswer: 'B', motivo: 'Demonstração do Corrigir gabarito' });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    const graded = demoSubmissions()[0];
    graded.correcao.situacao = 'concluida';
    graded.gradePublished = true;
    const started = await request(app)
        .post(`/api/admin/exam-applications/${demo.IDS.secondCall}/control`)
        .set('x-admin-session', admin)
        .send({ action: 'start' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const attempt = await request(app)
        .post(`/api/student/exam-applications/${demo.IDS.secondCall}/start-attempt`)
        .set('x-session-token', createStudentSession(db.memory, ALICE))
        .send({});
    assert.equal(attempt.status, 200, JSON.stringify(attempt.body));
    const activeKey = cls().activeExamKey;
    const scheduledBefore = JSON.stringify(application(demo.IDS.scheduled));
    const submissionsBefore = db.memory.submissions.length;

    const quick = await request(app).post('/api/test/seed').send({ completar: true });
    assert.equal(quick.status, 200, JSON.stringify(quick.body));
    assert.equal(quick.body.professor.email, 'professor@teste.local', 'as contas de teste seguem na resposta');
    assert.equal(application(demo.IDS.secondCall).status, 'running', 'segunda chamada continua em andamento');
    assert.ok(Object.values(db.memory.studentExamState || {}).some(state => state && state.applicationId === demo.IDS.secondCall
        && state.attemptId === attempt.body.attemptId), 'a tentativa da Alice continua');
    assert.equal(cls().activeExamKey, activeKey, 'a prova ativa da turma não muda');
    const regular = application(demo.IDS.regular);
    assert.equal((regular.answerKeyCorrections || []).length, 1, 'o gabarito corrigido fica');
    const kept = db.memory.submissions.find(item => item.id === graded.id);
    assert.equal(kept.correcao.situacao, 'concluida', 'a correção do professor fica');
    assert.equal(kept.gradePublished, true);
    assert.equal(db.memory.submissions.length, submissionsBefore, 'nada duplica');
    assert.equal(JSON.stringify(application(demo.IDS.scheduled)), scheduledBefore, 'a agendada fica');

    // A Alice continua a mesma tentativa depois do clique.
    const resumed = await request(app)
        .post(`/api/student/exam-applications/${demo.IDS.secondCall}/start-attempt`)
        .set('x-session-token', createStudentSession(db.memory, ALICE))
        .send({});
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    assert.equal(resumed.body.attemptId, attempt.body.attemptId);

    // O que falta volta: sem a segunda chamada (apagada), o seed com completar a monta de novo.
    db.memory.examApplications = db.memory.examApplications.filter(item => item.id !== demo.IDS.secondCall);
    assert.equal((await request(app).post('/api/test/seed').send({ completar: true })).status, 200);
    assert.equal(application(demo.IDS.secondCall).status, 'prepared');

    // O seed normal (sem completar) continua voltando tudo ao começo.
    await seed();
    assert.equal(application(demo.IDS.secondCall).status, 'prepared');
    assert.deepEqual(application(demo.IDS.regular).answerKeyCorrections || [], []);
});

// J4 (pendência da B22): o seed montava os dias da chamada com o relógio do processo (UTC);
// entre 21h e 24h de Brasília o "hoje" do processo já era amanhã e a chamada de hoje
// aparecia lançada (e2e attendance-flow UC-PRESENCA-005). Agora os dias são os da escola.
// Com um fuso de cada lado de UTC, em qualquer hora um dos dois tem data diferente da de UTC.
test('[UC-PRESENCA-005] o seed monta a chamada dos dias úteis anteriores a hoje no fuso da escola, nunca a de hoje', async () => {
    db.memory.config = db.memory.config || {};
    const before = db.memory.config.settings;
    try {
        for (const timezone of ['Pacific/Kiritimati', 'Etc/GMT+12']) {
            db.memory.config.settings = { ...(before || {}), timezone };
            await seed();
            const today = schoolTime.schoolDateOf(Date.now(), timezone);
            const dates = [...new Set(db.memory.attendance
                .filter(item => String(item.id || '').startsWith('seed_att_'))
                .map(item => item.date))].sort();
            assert.equal(dates.length, 16, timezone);
            assert.ok(dates.every(date => date < today), `${timezone}: só dias antes de hoje (${today}), veio ${dates[dates.length - 1]}`);
            assert.ok(dates.every(date => ![0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay())), `${timezone}: só dias úteis`);
            // O último dia útil antes de hoje, na data da escola, está no seed.
            let last = new Date(`${today}T12:00:00Z`);
            do last = new Date(last.getTime() - 24 * 60 * 60 * 1000); while ([0, 6].includes(last.getUTCDay()));
            assert.equal(dates[dates.length - 1], last.toISOString().slice(0, 10), timezone);
        }
    } finally {
        db.memory.config.settings = before;
        await seed();
    }
});
