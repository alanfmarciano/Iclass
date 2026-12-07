// Demonstração com nota coerente com os acertos (fase 4, D1 = G5-S6; ENG-X2, contrato K9 do G5).
// Antes, o seed do TEST_MODE (o "Modo demonstração" do launcher e o e2e) escrevia a nota e
// os acertos de cada entrega separados (score = 60 + ...; correctCount = round(score / 25)):
// 46 das 72 entregas mostravam, na ficha de Resultados, "Acertos 2/4" com nota 60 ou "3/4"
// com 84. Agora toda entrega de prova do seed (seed_sub_ das seis provas encerradas e
// seed_exsub_ da prova dos seis tipos) nasce pelo seedSubmission
// (backend/utils/seedSubmission.js), que monta as respostas e deixa o corretor do servidor
// dar a nota:
// - [UC-DEMO-007] depois de POST /api/test/seed, toda entrega seed_ tem a nota, os acertos e
//   os pontos iguais aos do corretor sobre as próprias respostas, e nas provas só de
//   questões objetivas de 1 ponto a nota é 100 × acertos / total; a lista de Resultados
//   (GET /api/admin/submissions) mostra o mesmo; o seed de novo dá as mesmas notas;
// - [UC-DEMO-008] o seedSubmission sozinho: o número de acertos pedido sai em todos os seis
//   tipos de questão, a resposta errada nunca vai para o professor, as certas giram pela
//   posição, a aplicação vale pelo snapshot dela e a nota nunca vem pronta de fora.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-seed-notas-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const { createSubmissionFromAttempt, gradeAttempt } = require('../../backend/utils/examGrading.js');
const { answersFromGradedAnswers, questionPoints, questionType } = require('../../backend/utils/examScoring.js');
const { normalizeEvaluationQuestions } = require('../../backend/utils/questionModel.js');
const demo = require('../../backend/utils/demoExamSeed.js');
const { GRADE_FIELDS, seedAnswers, seedSubmission } = require('../../backend/utils/seedSubmission.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_legacy_01';
const CLASS = '1DES';
let app;

test.before(async () => {
    await db.init();
    app = createApp();
});
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const seed = async (body = {}) => {
    const response = await request(app).post('/api/test/seed').send(body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
};
const seedRows = () => (db.memory.submissions || []).filter(row => String(row && row.id || '').startsWith('seed_'));

// O corretor do servidor sobre as respostas que a entrega guardou (a mesma conta da
// recorreção): a aplicação dela (snapshot), ou a avaliação quando não tem aplicação.
function regrade(row) {
    const application = (db.memory.examApplications || []).find(item => item && item.id === row.applicationId) || null;
    return gradeAttempt({
        application,
        state: { assignedVersion: row.assignedVersion || 'A', assignedQuestionNumbers: row.gradedAnswers.map(answer => Number(answer.questionNumber)) },
        evaluation: db.memory.evaluations[row.examKey],
        answers: answersFromGradedAnswers(row.gradedAnswers),
    });
}

// Prova só de questões objetivas de 1 ponto (as seis provas encerradas da demonstração).
const objectiveOnePoint = evaluation => (evaluation.questions || [])
    .every(question => ['multiple_choice', 'true_false'].includes(questionType(question)) && questionPoints(question) === 1);

test('[UC-DEMO-007] toda entrega seed_ tem a nota do corretor sobre as próprias respostas, e a lista de Resultados mostra o mesmo', async () => {
    const body = await seed();
    const rows = seedRows();
    // 12 alunos x 6 provas encerradas + as 8 da regular dos seis tipos.
    assert.equal(rows.length, 72 + 8, rows.map(row => row.id).join(', '));
    assert.equal(body.demo.submissions, 72);

    // Nas provas só de questões objetivas de 1 ponto, nota = 100 × acertos / total (antes,
    // 46 das 72 entregas fora disso, como 2/4 com nota 60).
    const objective = rows.filter(row => objectiveOnePoint(db.memory.evaluations[row.examKey]));
    assert.equal(objective.length, 72);
    assert.deepEqual(objective
        .filter(row => Math.abs((100 * row.correctCount) / row.totalCount - row.score) > 1)
        .map(row => `${row.id}: ${row.correctCount}/${row.totalCount} com nota ${row.score}`), []);

    const counts = new Map();
    rows.forEach(row => {
        const label = `${row.id} (${row.examKey}, ${row.student.email})`;
        assert.ok(Array.isArray(row.gradedAnswers) && row.gradedAnswers.length, `${label}: respostas guardadas`);
        const grade = regrade(row);
        assert.equal(row.score, grade.score, `${label}: nota`);
        assert.equal(row.correctCount, grade.correctCount, `${label}: acertos`);
        assert.equal(row.totalCount, grade.totalCount, `${label}: total`);
        assert.equal(row.pointsEarned, grade.pointsEarned, `${label}: pontos`);
        assert.equal(row.pointsPossible, grade.pointsPossible, `${label}: pontos possíveis`);
        assert.deepEqual(row.gradedAnswers.map(answer => [answer.isCorrect, answer.pointsEarned, answer.pending]),
            grade.gradedAnswers.map(answer => [answer.isCorrect, answer.pointsEarned, answer.pending]), `${label}: questão por questão`);
        assert.ok(row.gradedAnswers.every(answer => typeof answer.type === 'string' && Number.isFinite(answer.pointsPossible)), `${label}: linhas do corretor`);
        // A correção do professor só quando há questão esperando por ele (a dissertativa).
        assert.equal(!!row.correcao, grade.pendingCount > 0, `${label}: correção pendente`);
        if (objective.includes(row)) counts.set(row.correctCount, (counts.get(row.correctCount) || 0) + 1);
    });
    // Os acertos continuam variados (2, 3 e 4 de 4), como antes, para as telas não abrirem iguais.
    assert.deepEqual([...counts.keys()].sort(), [2, 3, 4]);
    // As notas publicadas e as que esperam a publicação continuam.
    const regular = rows.filter(row => row.id.startsWith('seed_sub_'));
    assert.ok(regular.some(row => row.gradePublished === true) && regular.some(row => row.gradePublished === false));
    assert.ok(regular.every(row => row.type === 'online' && row.examConfigVersion === 1 && row.student.studentClass === CLASS));
    // As seis tipos: as 8 entregas aguardando correção, como no A24.
    const typed = rows.filter(row => row.id.startsWith(demo.IDS.submissionPrefix));
    assert.equal(typed.length, 8);
    assert.ok(typed.every(row => row.applicationId === demo.IDS.regular && row.correcao && row.correcao.situacao === 'pendente'));

    // A lista de Resultados (a ficha da prova lê dela "Acertos x/y" e a nota).
    const admin = createAdminSession(db.memory, 'admin@teste.local');
    const listed = await request(app).get(`/api/admin/submissions?courseId=${COURSE}&studentClass=${CLASS}`).set('x-admin-session', admin);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const byId = new Map(listed.body.map(row => [row.id, row]));
    rows.forEach(row => {
        const shown = byId.get(row.id);
        assert.ok(shown, `${row.id} na lista`);
        assert.deepEqual([shown.score, shown.correctCount, shown.totalCount], [row.score, row.correctCount, row.totalCount], row.id);
    });
    // Ex.: a entrega com 3 de 4 mostra 75.
    const three = regular.find(row => row.correctCount === 3);
    assert.equal(byId.get(three.id).score, 75);
});

test('[UC-DEMO-007] seed de novo (e o acesso rápido, que só completa) mantém as mesmas notas, sem duplicar', async () => {
    await seed();
    const first = seedRows().map(row => [row.id, row.score, row.correctCount, row.totalCount]).sort();
    await seed();
    assert.deepEqual(seedRows().map(row => [row.id, row.score, row.correctCount, row.totalCount]).sort(), first);
    await seed({ completar: true });
    assert.deepEqual(seedRows().map(row => [row.id, row.score, row.correctCount, row.totalCount]).sort(), first);
});

test('[UC-DEMO-007] avaliação de demonstração mudada pela tela: a entrega do seed segue a avaliação de agora', async () => {
    await seed();
    // O professor troca o gabarito da questão 1 de uma das provas encerradas.
    const evaluation = db.memory.evaluations.Avaliacao_FUTEC_1;
    evaluation.questions[0] = { ...evaluation.questions[0], correctAnswer: 'C', alternatives: evaluation.questions[0].alternatives.map(item => ({ ...item, isCorrect: item.letter === 'C' })) };
    await seed();
    const rows = seedRows().filter(row => row.examKey === 'Avaliacao_FUTEC_1');
    assert.equal(rows.length, 12);
    rows.forEach(row => {
        const grade = regrade(row);
        assert.equal(row.score, grade.score, row.id);
        assert.equal(row.score, 25 * row.correctCount, row.id);
    });
    assert.ok(rows.some(row => row.gradedAnswers[0].isCorrect && row.gradedAnswers[0].studentChoice === 'C'), 'a certa é a letra nova');
});

// ------------------------------------------------------------ o seedSubmission sozinho
const typesEvaluation = () => ({ key: demo.TYPES_EXAM, questions: normalizeEvaluationQuestions(demo.typesEvaluationQuestions()) });
const ALUNO = { name: 'Aluna Teste', email: 'Aluna.Teste@Escola.local', studentClass: CLASS, courseId: COURSE };

test('[UC-DEMO-008] seedSubmission: os acertos pedidos saem pelo corretor nos seis tipos, sem nada esperando o professor', () => {
    const evaluation = typesEvaluation();
    // Uma correta, várias corretas, V/F, numérica e resposta curta têm acerto automático; a
    // dissertativa não.
    for (let acertos = 0; acertos <= 5; acertos += 1) {
        const row = seedSubmission(evaluation, ALUNO, acertos, { id: `seed_teste_${acertos}`, now: Date.UTC(2026, 10, 2, 13) });
        assert.equal(row.id, `seed_teste_${acertos}`);
        assert.equal(row.examKey, demo.TYPES_EXAM);
        assert.equal(row.student.email, 'aluna.teste@escola.local');
        assert.equal(row.correctCount, acertos, `${acertos} acertos`);
        assert.equal(row.totalCount, 6);
        assert.equal(row.pointsPossible, 9);
        assert.equal(row.score, Math.round((row.pointsEarned / row.pointsPossible) * 100));
        assert.ok(row.gradedAnswers.every(answer => answer.pending === false), 'a errada vale zero sem ir para o professor');
        assert.equal(row.correcao, undefined);
        assert.equal(row.timestamp, '2026-11-02T13:00:00.000Z');
        // Cada questão vale tudo ou nada (sem meio ponto nas várias corretas).
        row.gradedAnswers.forEach(answer => assert.ok(answer.pointsEarned === 0 || answer.pointsEarned === answer.pointsPossible));
        // A mesma conta da entrega do aluno com as mesmas respostas.
        const same = createSubmissionFromAttempt({
            state: { studentEmail: ALUNO.email, examKey: demo.TYPES_EXAM, assignedVersion: 'A' },
            evaluation, student: ALUNO, answers: answersFromGradedAnswers(row.gradedAnswers),
        });
        assert.deepEqual([same.score, same.correctCount, same.pointsEarned], [row.score, row.correctCount, row.pointsEarned]);
    }
    // Pedir mais do que a prova tem fica no máximo dela.
    assert.equal(seedSubmission(evaluation, ALUNO, 9).correctCount, 5);
    assert.equal(seedSubmission(evaluation, ALUNO, -2).correctCount, 0);
    assert.throws(() => seedSubmission(evaluation, ALUNO, 2.5), /inteiro/);
    assert.throws(() => seedSubmission(evaluation, ALUNO, '3'), /inteiro/);
});

test('[UC-DEMO-008] seedSubmission: as certas giram pela posição e a aplicação vale pelo snapshot dela', () => {
    const questions = [1, 2, 3, 4].map(number => ({
        originalNumber: number, text: `Questão ${number}`, correctAnswer: 'ABCD'[number - 1],
        alternatives: ['A', 'B', 'C', 'D'].map(letter => ({ letter, text: `Alternativa ${letter}`, isCorrect: letter === 'ABCD'[number - 1] })),
    }));
    const right = (answers, list = questions) => list.filter(question => answers[question.originalNumber] === question.correctAnswer).map(question => question.originalNumber);
    assert.deepEqual(right(seedAnswers(questions, 2).answers), [1, 2]);
    assert.deepEqual(right(seedAnswers(questions, 2, { inicio: 3 }).answers), [1, 4]);
    assert.deepEqual(right(seedAnswers(questions, 3, { inicio: 6 }).answers), [1, 3, 4]);
    assert.equal(Object.keys(seedAnswers(questions, 0).answers).length, 4, 'a errada é uma letra, não branco');

    // Aplicação com a questão 2 trocada no snapshot (gabarito D): vale o snapshot.
    const snapshot = questions.map(question => (question.originalNumber === 2
        ? { ...question, correctAnswer: 'D', alternatives: question.alternatives.map(item => ({ ...item, isCorrect: item.letter === 'D' })) }
        : question));
    const application = { id: 'app_teste', examKey: 'Prova_Teste', studentClass: CLASS, courseId: COURSE, versionSnapshots: [{ version: 'A', questions: snapshot }] };
    const row = seedSubmission({ evaluation: { key: 'Prova_Teste', questions }, application }, ALUNO, 4, { id: 'seed_app', attemptId: 'seed_tentativa' });
    assert.equal(row.applicationId, 'app_teste');
    assert.equal(row.attemptId, 'seed_tentativa');
    assert.equal(row.correctCount, 4);
    assert.equal(row.gradedAnswers.find(answer => answer.questionNumber === 2).studentChoice, 'D');
    assert.ok(row.examSnapshot && row.examSnapshot.questions.length === 4);
});

test('[UC-DEMO-008] seedSubmission: respostas prontas pelo corretor e a nota nunca vem de fora', () => {
    const evaluation = typesEvaluation();
    const respostas = { 1: 'A', 2: ['A', 'B'], 3: 'A', 4: { numero: '80' }, 5: { texto: 'tela' }, 6: { texto: 'Lê o CLP.' } };
    const row = seedSubmission(evaluation, ALUNO, { respostas }, { id: 'seed_prontas', campos: { gradePublished: true, type: 'online' } });
    const same = createSubmissionFromAttempt({ state: { studentEmail: ALUNO.email, examKey: demo.TYPES_EXAM }, evaluation, student: ALUNO, answers: respostas });
    assert.deepEqual([row.score, row.correctCount, row.pointsEarned, row.pointsPossible], [same.score, same.correctCount, same.pointsEarned, same.pointsPossible]);
    assert.equal(row.correcao.situacao, 'pendente', 'a dissertativa escrita e a resposta curta que não bateu vão para o professor');
    assert.equal(row.answeredCount, 6);
    assert.equal(row.gradePublished, true);
    assert.equal(row.type, 'online');

    ['score', 'correctCount', 'totalCount', 'pointsEarned', 'gradedAnswers', 'correcao'].forEach(field => {
        assert.ok(GRADE_FIELDS.includes(field));
        assert.throws(() => seedSubmission(evaluation, ALUNO, 3, { campos: { [field]: 100 } }), /a nota sai do corretor/);
    });
    assert.equal(seedSubmission({ key: 'Vazia', questions: [] }, ALUNO, 2), null, 'prova sem questão não dá entrega');
    assert.throws(() => seedSubmission(evaluation, { name: 'Sem e-mail' }, 2), /e-mail/);
});
