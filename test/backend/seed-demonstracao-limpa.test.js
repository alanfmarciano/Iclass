// Seed da demonstração com as provas limpas e as datas da escola (fase 4, D1; pendências
// da J0 e da fase 3 para a trilha D).
// - [UC-DEMO-009] o e2e exam-flow.spec.js deixava a "Prova E2E fluxo editada" em andamento
//   e o POST /api/test/seed não fechava aplicação que ele não criou: o spec seguinte (e a
//   demonstração seguinte) começava com uma prova aberta para os alunos e "Há uma aplicação
//   em andamento" ao preparar a mesma prova. Agora o seed completo encerra toda aplicação
//   em sala de espera, em andamento ou pausada, como o professor faz no Monitor com
//   "Salvar e entregar respostas" (a resposta de quem estava fazendo vira entrega; o
//   encerramento fica na Auditoria, pelo 'sistema'), e a prova ativa da demonstração volta preparada, sem as
//   entregas da demonstração anterior (como a IRCOM_2 e a agendada). O acesso rápido do
//   login ({ completar: true }) não encerra nada.
// - [UC-DEMO-010] a chamada da demonstração é gravada ao meio-dia da escola (fuso de
//   Sistema), e não ao meio-dia do relógio do servidor: com o servidor num fuso adiantado
//   (aqui, UTC+14), o registro de cada dia caía no dia anterior da escola.
process.env.TZ = 'Pacific/Kiritimati';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-seed-limpa-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const schoolTime = require('../../backend/utils/schoolTime.js');
const { ACTIVE_APPLICATION_STATUSES } = require('../../backend/utils/examApplications.js');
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

const seed = async (body = {}) => {
    const response = await request(app).post('/api/test/seed').send(body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
};
const cls = () => db.memory.classes.find(item => item.name === CLASS && item.courseId === COURSE);
const application = id => (db.memory.examApplications || []).find(item => item && item.id === id);
const openApplications = () => (db.memory.examApplications || []).filter(item => item && ACTIVE_APPLICATION_STATUSES.has(item.status));
const futecSeedApplications = () => (db.memory.examApplications || []).filter(item => item && item.seedDemo === true && item.examKey === 'Avaliacao_FUTEC_5');

let EXAM = '';

// Prova criada pela tela, preparada e iniciada, como o exam-flow faz.
async function prepareAndStart(admin) {
    const history = await request(app).post('/api/admin/exam-history/add').set('x-admin-session', admin).send({
        studentClass: CLASS, courseId: COURSE, examKey: EXAM, type: 'online', label: 'Fluxo',
        questionNumbers: [1, 2],
        printSnapshot: [{
            version: 'A',
            questions: db.memory.evaluations[EXAM].questions.map((question, index) => ({
                originalNumber: question.originalNumber, examNumber: index + 1, text: question.text, questionText: question.text,
                correctAnswer: question.correctAnswer,
                alternatives: question.alternatives.map((alternative, position) => ({ ...alternative, displayLetter: 'ABCD'[position] })),
            })),
        }],
        shuffleAnswers: false, durationMinutes: 15, waitingRoomMinutes: 0, maxAttempts: 2,
    });
    assert.equal(history.status, 200, JSON.stringify(history.body));
    const created = await request(app).post('/api/admin/exam-applications').set('x-admin-session', admin).send({
        studentClass: CLASS, courseId: COURSE, examKey: EXAM, historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', durationMinutes: 15, maxAttempts: 2, waitingRoomDuration: 0, tokenEnabled: false },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const id = created.body.application.id;
    const started = await request(app).post(`/api/admin/exam-applications/${id}/control`).set('x-admin-session', admin).send({ action: 'start' });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    return id;
}

test('[UC-DEMO-009] seed completo encerra a prova que o e2e deixou em andamento, salvando as respostas, e a demonstração volta preparada', async () => {
    await seed();
    const admin = createAdminSession(db.memory, 'admin@teste.local');
    // "Nova prova" da tela (escopo da turma, num módulo do curso).
    const saved = await request(app).post('/api/admin/evaluation').set('x-admin-session', admin).send({
        courseId: COURSE, studentClass: CLASS, moduleId: 'FUTEC', scope: 'class',
        title: 'Prova E2E fluxo editada', theme: 'Fluxo completo', rubric: '',
        questions: [
            { type: 'multiple_choice', points: 1, text: 'Qual opção representa o fluxo correto?', correctAnswer: 'A',
                alternatives: [{ text: 'Preparar, iniciar e responder' }, { text: 'Finalizar antes de iniciar' }, { text: 'Responder sem aplicação' }, { text: 'Misturar aplicações' }] },
            { type: 'multiple_choice', points: 1, text: 'O que acontece quando o aluno sai da prova?', correctAnswer: 'A',
                alternatives: [{ text: 'As respostas permanecem salvas' }, { text: 'A aplicação é apagada' }, { text: 'A turma é removida' }, { text: 'A tentativa troca de aluno' }] },
        ],
    });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    EXAM = saved.body.evaluation.key;
    const leaked = await prepareAndStart(admin);

    // A Alice começa e marca uma resposta (fica salva no servidor, sem enviar).
    const alice = createStudentSession(db.memory, ALICE);
    const attempt = await request(app).post(`/api/student/exam-applications/${leaked}/start-attempt`).set('x-session-token', alice).send({});
    assert.equal(attempt.status, 200, JSON.stringify(attempt.body));
    const first = attempt.body.questions[0];
    const autosave = await request(app).post('/api/student/autosave-progress').set('x-session-token', alice).send({
        examKey: EXAM, applicationId: leaked, attemptId: attempt.body.attemptId, studentClass: CLASS, courseId: COURSE,
        answers: { [first.originalNumber]: first.alternatives[0].id },
    });
    assert.equal(autosave.status, 200, JSON.stringify(autosave.body));

    // A prova ativa da demonstração também foi iniciada (no Monitor, numa demonstração).
    const [futec] = futecSeedApplications();
    assert.equal(futec.status, 'prepared');
    const startedFutec = await request(app).post(`/api/admin/exam-applications/${futec.id}/control`).set('x-admin-session', admin).send({ action: 'start' });
    assert.equal(startedFutec.status, 200, JSON.stringify(startedFutec.body));
    assert.equal(openApplications().length, 2);
    // O Bruno começa a prova da demonstração e marca uma resposta.
    const bruno = createStudentSession(db.memory, BRUNO);
    const brunoAttempt = await request(app).post(`/api/student/exam-applications/${futec.id}/start-attempt`).set('x-session-token', bruno).send({});
    assert.equal(brunoAttempt.status, 200, JSON.stringify(brunoAttempt.body));
    const brunoFirst = brunoAttempt.body.questions[0];
    const brunoSave = await request(app).post('/api/student/autosave-progress').set('x-session-token', bruno).send({
        examKey: 'Avaliacao_FUTEC_5', applicationId: futec.id, attemptId: brunoAttempt.body.attemptId, studentClass: CLASS, courseId: COURSE,
        answers: { [brunoFirst.originalNumber]: brunoFirst.alternatives[0].id },
    });
    assert.equal(brunoSave.status, 200, JSON.stringify(brunoSave.body));
    // Com a aplicação aberta, preparar de novo a mesma prova é recusado (o que travava o e2e).
    const blocked = await request(app).post('/api/admin/exam-applications').set('x-admin-session', admin).send({
        studentClass: CLASS, courseId: COURSE, examKey: EXAM, historyId: application(leaked).historyId,
        applicationOptions: { timerMode: 'per_attempt', durationMinutes: 15, maxAttempts: 1, waitingRoomDuration: 0, tokenEnabled: false },
    });
    assert.equal(blocked.status, 409);

    // O acesso rápido do login (completar) não encerra nada.
    await seed({ completar: true });
    assert.deepEqual(openApplications().map(item => item.id).sort(), [leaked, futec.id].sort());

    await seed();
    assert.deepEqual(openApplications(), [], 'nenhuma aplicação fica aberta');
    const closed = application(leaked);
    assert.equal(closed.status, 'finished');
    assert.equal(closed.finishResolution.policy, 'submit');
    assert.equal(closed.finishResolution.reason, 'demonstracao');
    assert.equal(closed.finishResolution.by, 'sistema');
    // A resposta da Alice virou entrega (nada se perde), pelo corretor.
    const delivered = db.memory.submissions.filter(item => item.applicationId === leaked);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].student.email, ALICE);
    assert.equal(delivered[0].correctCount, 1);
    assert.equal(delivered[0].score, 50);
    assert.ok(!Object.values(db.memory.studentExamState || {}).some(state => state && state.applicationId === leaked), 'sem tentativa aberta');
    const audit = db.memory.auditLogs.filter(entry => entry.type === 'exam_application_finished' && entry.applicationId === leaked);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor, 'sistema');
    assert.equal(audit[0].details.reason, 'demonstracao');

    // A turma: a prova do e2e não está mais ativa nem liberada; a da demonstração volta preparada.
    assert.notEqual(cls().activeExamKey, EXAM);
    assert.equal(cls().releasedItems[EXAM], false);
    assert.notEqual(cls().activeApplicationId, leaked);
    const futecNow = futecSeedApplications();
    assert.equal(futecNow.length, 1);
    assert.equal(futecNow[0].status, 'prepared');
    // A da demonstração foi encerrada (Auditoria) e montada de novo sem o que a anterior deixou:
    // nenhuma entrega, tentativa ou registro aponta para a aplicação que saiu.
    assert.notEqual(futecNow[0].id, futec.id);
    assert.equal(db.memory.auditLogs.filter(entry => entry.type === 'exam_application_finished' && entry.applicationId === futec.id).length, 1);
    assert.equal(db.memory.submissions.filter(item => item.applicationId === futec.id).length, 0, 'sem entrega solta da demonstração anterior');
    assert.ok(!Object.values(db.memory.studentExamState || {}).some(state => state && state.applicationId === futec.id));
    assert.ok(!(db.memory.proctoringLogs || []).some(item => item && item.applicationId === futec.id));
    assert.equal(cls().onlineExamConfigs.Avaliacao_FUTEC_5.status, 'prepared');
    assert.equal(cls().onlineExamConfigs.Avaliacao_FUTEC_5.applicationId, futecNow[0].id);

    // A Alice não vê prova aberta, e a mesma prova pode ser preparada de novo.
    const list = await request(app).get(`/api/student/exam-applications?studentClass=${CLASS}&courseId=${COURSE}`)
        .set('x-session-token', createStudentSession(db.memory, ALICE));
    assert.equal(list.status, 200);
    assert.ok(!list.body.applications.some(item => ACTIVE_APPLICATION_STATUSES.has(item.status)), JSON.stringify(list.body.applications.map(item => [item.examKey, item.status])));
    const again = await prepareAndStart(createAdminSession(db.memory, 'admin@teste.local'));
    assert.notEqual(again, leaked);
    await seed();
    assert.deepEqual(openApplications(), []);
});

test('[UC-DEMO-010] a chamada da demonstração fica no meio-dia da escola, mesmo com o servidor em outro fuso', async () => {
    assert.equal(new Date(Date.UTC(2026, 0, 1, 0)).getHours(), 14, 'o processo roda em UTC+14');
    await seed();
    const rows = (db.memory.attendance || []).filter(row => String(row.id || '').startsWith('seed_att_'));
    assert.equal(rows.length, 12 * 16);
    rows.forEach(row => {
        assert.equal(schoolTime.schoolDateOf(row.timestamp), row.date, `${row.id}: o registro é do dia ${row.date} da escola`);
        assert.equal(schoolTime.localParts(row.timestamp).time, '12:00', row.id);
    });
    // E o último dia de aula gravado é antes de hoje na escola (sem chamada de hoje nem de amanhã).
    const today = schoolTime.schoolDateOf(Date.now());
    assert.ok(rows.every(row => row.date < today), today);
});
