// Encerrar e reabrir a turma (fase 3, B10 / P2-S9; FUN-05): GET /api/admin/class/close-summary,
// POST /api/admin/class/close e /reopen (permissão classes.manage, escopo, ENCERRAR digitado,
// recusa com prova aberta, agendada ou aguardando correção, cópia dos critérios, auditoria e
// gravação parcial), a conta congelada da turma encerrada (os critérios do curso mudam e a
// média dela não), a turma encerrada fora da presença do login, da cobrança de chamada e da
// agenda de prova, e a recusa de matrícula nova. Cada teste falha no código de antes (não
// havia as rotas e assertClassOpen não tinha efeito).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-class-closure-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const academicCalendar = require('../../backend/utils/academicCalendar.js');
const examSchedule = require('../../backend/utils/examSchedule.js');
const dashboardAggregates = require('../../backend/utils/dashboardAggregates.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'TI';
const tokens = { admin: 'tok-close-admin', prof: 'tok-close-prof', sec: 'tok-close-sec', coord: 'tok-close-coord' };
let app;
const as = (who, method, url) => request(app)[method](url).set('x-admin-session', tokens[who]);
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const cls1 = () => db.memory.classes.find(item => item.name === '1DES');

const CRITERIA = {
    courseId: COURSE,
    ativo: true,
    mediaMinima: 6,
    frequenciaMinima: 0,
    etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1 }],
    recuperacao: { etapa: 'nenhuma', final: 'nenhuma' },
    mencoes: [],
    unidadeSituacao: 'turma',
};

let subSeq = 0;
function sub(email, examKey, score, extra = {}) {
    subSeq += 1;
    return {
        id: `sub_close_${subSeq}`,
        student: { name: email.split('@')[0], email, studentClass: '1DES', courseId: COURSE },
        examKey,
        score,
        type: 'impressa',
        entryMode: 'quick',
        attemptNumber: 1,
        resultStatus: 'considered',
        aggregationPolicy: 'highest',
        gradePublished: true,
        timestamp: '2026-03-10T12:00:00.000Z',
        ...extra,
    };
}

function seed() {
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo' } };
    db.memory.courses = [{
        id: COURSE,
        name: 'Informática',
        structure: [{ id: 'M1', name: 'Redes', units: [{ key: 'u1', name: 'Prova 1', avaliacaoKey: 'Av_P1' }] }],
        disciplinas: [],
        avaliacao: { ...CRITERIA },
    }];
    db.memory.classes = [
        { name: '1DES', courseId: COURSE, period: 'Manhã', avaliacao: { schemaVersion: 1, itens: { Av_P1: { etapa: 1, peso: 1 } }, manuais: [] } },
        { name: '2DES', courseId: COURSE, period: 'Noite' },
    ];
    db.memory.evaluations = { Av_P1: { title: 'Prova 1', questions: [] } };
    db.memory.examApplications = [];
    db.memory.attendance = [];
    db.memory.academicTerms = [];
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    db.memory.auditLogs = [];
    db.memory.admins = [
        { email: 'admin@close.local', name: 'Admin', role: 'admin', password: db.hashPassword('senha-admin-ok') },
        { email: 'prof@close.local', name: 'Prof', role: 'professor', password: db.hashPassword('senha-prof-ok'), assignedClasses: [{ courseId: COURSE, className: '1DES' }] },
        { email: 'sec@close.local', name: 'Secretaria', role: 'professor', password: db.hashPassword('senha-sec-ok'), additionalPermissions: ['classes.manage'], assignedClasses: [{ courseId: COURSE, className: '2DES' }] },
    ];
    const now = Date.now();
    db.memory.adminSessions = Object.fromEntries(Object.entries({ admin: 'admin', prof: 'prof', sec: 'sec' })
        .map(([who, user]) => [tokens[who], { email: `${user}@close.local`, createdAt: now, lastSeen: now }]));
    db.memory.students = [
        { name: 'Ana', email: 'ana@close.local', status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: '1DES', courseId: COURSE }], studentClass: '1DES' },
        { name: 'Bia', email: 'bia@close.local', status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: '1DES', courseId: COURSE }], studentClass: '1DES' },
    ];
    // Ana 7,0 (aprovada) e Bia 5,0 (reprovada por nota) com mínima 6.
    db.memory.submissions = [sub('ana@close.local', 'Av_P1', 70), sub('bia@close.local', 'Av_P1', 50)];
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

test('[UC-CURSO-003] resumo do encerramento: situações com os critérios de agora e nada segurando', async () => {
    const res = await as('admin', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.alunos, 2);
    assert.deepEqual(res.body.situacoes.map(item => [item.situacao, item.total]), [['reprovado_nota', 1], ['aprovado', 1]]);
    assert.equal(res.body.situacoes.find(item => item.situacao === 'aprovado').rotulo, 'Aprovado');
    assert.deepEqual(res.body.pendencias, []);
    assert.equal(res.body.podeEncerrar, true);
    assert.equal(res.body.encerramento, null);
    assert.equal(res.body.turma.courseName, 'Informática');
    // Turma que não existe e turma fora do escopo.
    assert.equal((await as('admin', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=9X`)).status, 404);
    assert.equal((await as('sec', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`)).status, 403);
    // Sem "Gerenciar turmas" (o professor da turma) não lê nem encerra.
    assert.equal((await as('prof', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`)).status, 403);
    assert.equal((await as('prof', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 403);
    assert.equal(cls1().encerramento, undefined);
});

test('[UC-CURSO-003] encerrar pede ENCERRAR digitado, copia os critérios, audita e grava só turmas e auditoria', async () => {
    const noWord = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES' });
    assert.equal(noWord.status, 400);
    assert.equal(noWord.body.field, 'confirm');
    assert.equal(cls1().encerramento, undefined);

    const saves = [];
    const originalSave = db.save;
    db.save = options => { saves.push(options); return originalSave.call(db, options); };
    let res;
    try {
        // A palavra em minúsculas não vale (o desenho pede ENCERRAR digitado).
        const lower = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'encerrar', reason: 'fim do semestre' });
        assert.equal(lower.status, 400, JSON.stringify(lower.body));
        assert.equal(lower.body.field, 'confirm');
        assert.match(lower.body.error, /maiúsculas/);
        res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: ' ENCERRAR ', reason: 'fim do semestre' });
    } finally {
        db.save = originalSave;
    }
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.encerramento.encerrada, true);
    assert.equal(res.body.encerramento.por, 'admin@close.local');
    assert.equal(res.body.encerramento.motivo, 'fim do semestre');
    assert.equal('criterios' in res.body.encerramento, false, 'a resposta não leva a cópia dos critérios');
    assert.deepEqual(saves, [{ only: ['classes', 'auditLogs'] }]);
    const record = cls1().encerramento;
    assert.equal(record.schemaVersion, 1);
    assert.equal(record.situacao, 'encerrada');
    assert.deepEqual(record.criterios.curso, CRITERIA);
    assert.deepEqual(record.criterios.turma, { schemaVersion: 1, itens: { Av_P1: { etapa: 1, peso: 1 } }, manuais: [] });
    assert.deepEqual(record.historico.map(item => item.acao), ['encerrada']);
    const [audit] = audits('class_closed');
    assert.ok(audit, 'encerramento auditado');
    assert.equal(audit.reason, 'fim do semestre');
    assert.equal(audit.details.alunos, 2);
    assert.deepEqual(audit.details.situacoes, { reprovado_nota: 1, aprovado: 1 });
    // Ajuste 2 do B10: o details leva o período letivo da turma (desenho P2, auditoria).
    assert.ok('periodoLetivoId' in audit.details, JSON.stringify(audit.details));
    assert.equal(audit.details.periodoLetivoId, cls1().periodoLetivoId || null);

    // Encerrar de novo não muda nada.
    const again = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(again.body.semMudanca, true);
    assert.equal(audits('class_closed').length, 1);

    // A lista de turmas e o quadro mostram o encerramento, sem a cópia.
    const list = await as('admin', 'get', `/api/admin/classes?courseId=${COURSE}`);
    const row = list.body.find(item => item.name === '1DES');
    assert.equal(row.encerrada, true);
    assert.equal(row.encerramento.situacao, 'encerrada');
    assert.equal('criterios' in row.encerramento, false);
    assert.equal(list.body.find(item => item.name === '2DES').encerramento, null);
    const quadro = await as('admin', 'get', `/api/admin/gradebook?courseId=${COURSE}&studentClass=1DES`);
    assert.equal(quadro.body.encerramento.encerrada, true);
});

test('[UC-CURSO-003] critérios mudados depois do encerramento não mudam a média nem a situação da turma encerrada', async () => {
    assert.equal((await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 200);
    // O curso sobe a média mínima para 8: Ana (7,0) passaria a reprovada.
    db.memory.courses[0].avaliacao = { ...CRITERIA, mediaMinima: 8 };
    const closed = await as('admin', 'get', `/api/admin/gradebook?courseId=${COURSE}&studentClass=1DES`);
    const ana = closed.body.rows.find(row => row.email === 'ana@close.local');
    assert.equal(ana.situacao, 'aprovado', JSON.stringify(ana));
    assert.equal(closed.body.criterio.mediaMinima, 6, 'o quadro pinta pela mínima congelada');
    // A outra turma do curso (aberta) usa a regra nova.
    db.memory.students.push({ name: 'Caio', email: 'caio@close.local', status: 'Ativo', classes: [{ name: '2DES', courseId: COURSE }], studentClass: '2DES' });
    db.memory.submissions.push({ ...sub('caio@close.local', 'Av_P1', 70), student: { name: 'caio', email: 'caio@close.local', studentClass: '2DES', courseId: COURSE } });
    const open = await as('admin', 'get', `/api/admin/gradebook?courseId=${COURSE}&studentClass=2DES`);
    assert.equal(open.body.rows.find(row => row.email === 'caio@close.local').situacao, 'reprovado_nota');
    // Reaberta, a turma volta a usar os critérios de agora.
    assert.equal((await as('admin', 'post', '/api/admin/class/reopen').send({ courseId: COURSE, name: '1DES', reason: 'revisão de nota' })).status, 200);
    const reopened = await as('admin', 'get', `/api/admin/gradebook?courseId=${COURSE}&studentClass=1DES`);
    assert.equal(reopened.body.rows.find(row => row.email === 'ana@close.local').situacao, 'reprovado_nota');
    assert.deepEqual(cls1().encerramento.historico.map(item => item.acao), ['encerrada', 'reaberta']);
    assert.equal(cls1().encerramento.motivoReabertura, 'revisão de nota');
});

test('[UC-CURSO-003] encerrar recusa com prova aberta, prova agendada e entrega aguardando correção', async () => {
    const base = { examKey: 'Av_P1', studentClass: '1DES', courseId: COURSE, createdAt: '2026-03-01T10:00:00.000Z' };
    db.memory.examApplications = [{ ...base, id: 'app_open', status: 'running' }];
    let res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'exam_in_progress');
    assert.match(res.body.error, /"Prova 1" está aberta no Monitor/);

    // Ajuste 2 do B10: prova aberta pelo controle antigo, sem aplicação (onlineExamConfigs de
    // banco de antes das aplicações), também segura: student/submit aceitaria entrega nela.
    db.memory.examApplications = [];
    cls1().onlineExamConfigs = { Av_P1: { onlineActive: true } };
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'exam_in_progress');
    cls1().onlineExamConfigs = { Av_P1: { onlineActive: true, status: 'paused', applicationId: 'app_sumiu' } };
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.body.code, 'exam_in_progress');
    // Configuração antiga parada, ou de uma aplicação que existe (o status da aplicação vale), não segura.
    cls1().onlineExamConfigs = { Av_P1: { onlineActive: false, status: 'finished' }, Av_P2: { onlineActive: true, status: 'running', applicationId: 'app_fim' } };
    db.memory.examApplications = [{ ...base, id: 'app_fim', status: 'finished' }];
    const legacy = await as('admin', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`);
    assert.deepEqual(legacy.body.pendencias, [], JSON.stringify(legacy.body.pendencias));
    delete cls1().onlineExamConfigs;

    const abreEm = Date.now() + 86400000;
    db.memory.examApplications = [{ ...base, id: 'app_sched', status: 'prepared', agenda: { abreEm, fechaEm: abreEm + 3600000 } }];
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'schedule_pending');
    // Agenda perdida (o computador estava desligado) não segura.
    db.memory.examApplications[0].agenda.perdida = true;

    db.memory.submissions.push(sub('ana@close.local', 'Av_P1', 0, { correcao: { situacao: 'pendente', versao: 0 } }));
    const summary = await as('admin', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`);
    assert.deepEqual(summary.body.pendencias.map(item => item.code), ['correction_pending']);
    assert.equal(summary.body.podeEncerrar, false);
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'correction_pending');
    assert.equal(cls1().encerramento, undefined);
    assert.equal(audits('class_closed').length, 0);
});

test('[UC-CURSO-003] turma encerrada: não prepara nem agenda prova, a agenda vencida vira perdida e a matrícula nova é recusada', async () => {
    cls1().encerramento = { schemaVersion: 1, situacao: 'encerrada', em: Date.now(), por: 'admin@close.local', criterios: {} };
    const prepare = await as('admin', 'post', '/api/admin/exam-applications').send({ studentClass: '1DES', courseId: COURSE, examKey: 'Av_P1', historyId: 'h1' });
    assert.equal(prepare.status, 409, JSON.stringify(prepare.body));
    assert.equal(prepare.body.code, 'class_closed');
    assert.match(prepare.body.error, /não aplica mais prova/);

    // Banco que chegou com a prova agendada numa turma encerrada: a varredura não abre.
    const abreEm = Date.now() - 1000;
    db.memory.examApplications = [{ id: 'app_due', examKey: 'Av_P1', studentClass: '1DES', courseId: COURSE, status: 'prepared', agenda: { abreEm, fechaEm: abreEm + 3600000 } }];
    const sweep = examSchedule.sweepSchedules(db.memory, { now: Date.now() });
    assert.equal(sweep.opened.length, 0);
    assert.equal(sweep.missed.length, 1);
    assert.equal(db.memory.examApplications[0].status, 'prepared');
    assert.equal(db.memory.examApplications[0].agenda.perdida, true);

    // Matrícula nova em turma encerrada: em lote, pela ficha e no cadastro.
    db.memory.students.push({ name: 'Duda', email: 'duda@close.local', status: 'Ativo', classes: [{ name: '2DES', courseId: COURSE }], studentClass: '2DES' });
    const bulk = await as('admin', 'post', '/api/admin/student/bulk-enroll').send({ emails: ['duda@close.local'], className: '1DES', courseId: COURSE });
    assert.equal(bulk.status, 409, JSON.stringify(bulk.body));
    assert.equal(bulk.body.code, 'class_closed');
    assert.match(bulk.body.error, /não recebe matrícula nova/);
    const update = await as('admin', 'post', '/api/admin/student/update').send({
        originalEmail: 'duda@close.local', name: 'Duda', email: 'duda@close.local', status: 'Ativo',
        classes: [{ name: '2DES', courseId: COURSE }, { name: '1DES', courseId: COURSE }],
    });
    assert.equal(update.status, 409, JSON.stringify(update.body));
    const create = await as('admin', 'post', '/api/admin/student/create').send({ name: 'Eva', email: 'eva@close.local', courseId: COURSE, classes: [{ name: '1DES', courseId: COURSE }] });
    assert.equal(create.status, 409, JSON.stringify(create.body));
    assert.equal(db.memory.students.find(item => item.email === 'duda@close.local').classes.length, 1);
    assert.equal(db.memory.students.some(item => item.email === 'eva@close.local'), false);
    // Sair da turma encerrada pode (a matrícula vai para o histórico).
    const leave = await as('admin', 'post', '/api/admin/student/update').send({
        originalEmail: 'ana@close.local', name: 'Ana', email: 'ana@close.local', status: 'Ativo', classes: [{ name: '2DES', courseId: COURSE }],
    });
    assert.equal(leave.status, 200, JSON.stringify(leave.body));
    const ana = db.memory.students.find(item => item.email === 'ana@close.local');
    assert.equal(ana.historicoMatriculas[0].motivo, 'turma_encerrada');
});

test('[UC-CURSO-003] turma encerrada não ganha presença do login nem cobrança de chamada no painel', async () => {
    const settingsUtil = require('../../backend/utils/settings.js');
    const attendanceUtil = require('../../backend/utils/attendance.js');
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo', attendance: { autoOnLogin: true, windowStart: '', windowEnd: '' } } };
    const today = settingsUtil.today();
    const now = attendanceUtil.hhmmToMin(settingsUtil.nowHHMM(settingsUtil.getSettings().timezone));
    const start = Math.max(0, now - 5);
    const hhmm = `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`;
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    cls1().attendanceConfig = { toleranciaMin: 10, grade: { [String(weekday)]: [{ ordem: 1, inicio: hhmm }] } };
    cls1().encerramento = { schemaVersion: 1, situacao: 'encerrada', em: Date.now(), por: 'admin@close.local', criterios: {} };

    const queue = cls => dashboardAggregates.computeQueue({ memory: db.memory, cls, course: db.memory.courses[0], students: db.memory.students, today, now: Date.now(), canSeeMatriculas: false, pendingEnrollments: [] });
    assert.equal(queue(cls1()).some(item => item.id === 'chamada_pendente'), false, 'turma encerrada: o painel não cobra a chamada');

    const login = await request(app).post('/api/student/login').send({ email: 'ana@close.local', password: '123' });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    await request(app).get('/api/ping?email=ana@close.local').set('x-session-token', login.body.sessionToken).expect(200);
    assert.deepEqual(db.memory.attendance, [], 'login na turma encerrada não cria presença');

    // Reaberta, o mesmo acesso cria a presença e o painel volta a cobrar.
    cls1().encerramento = { ...cls1().encerramento, situacao: 'reaberta', reabertaEm: Date.now() };
    assert.equal(queue(cls1()).some(item => item.id === 'chamada_pendente'), true);
    await request(app).get('/api/ping?email=ana@close.local').set('x-session-token', login.body.sessionToken).expect(200);
    assert.equal(db.memory.attendance.length, 1);
    assert.equal(db.memory.attendance[0].origin, 'login');
});

// Rodada de ajuste 1 do B10: as brechas da turma encerrada (cada teste falhava no código de
// antes da rodada).
const STUDENT_TOKEN = email => require('../../backend/utils/authSessions.js').createStudentSession(db.memory, email);

test('[UC-CURSO-003] turma encerrada não é excluída (nem recriada para soltar as notas); reaberta, sim', async () => {
    assert.equal((await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 200);
    const del = await as('admin', 'post', '/api/admin/class/delete').send({ courseId: COURSE, name: '1DES' });
    assert.equal(del.status, 409, JSON.stringify(del.body));
    assert.equal(del.body.code, 'class_closed');
    assert.match(del.body.error, /não pode ser excluída/);
    assert.ok(cls1(), 'a turma continua');
    assert.equal(audits('class_deleted').length, 0);
    // A nota da turma encerrada continua travada (classOfSubmission acha a turma).
    const publish = await as('admin', 'post', '/api/admin/submissions/publish').send({ ids: [db.memory.submissions[0].id], published: false });
    assert.equal(publish.status, 409, JSON.stringify(publish.body));
    // Recriar com o mesmo nome continua recusado (a turma existe).
    assert.equal((await as('admin', 'post', '/api/admin/class/create').send({ name: '1DES', courseId: COURSE, period: 'Manhã' })).status, 400);

    assert.equal((await as('admin', 'post', '/api/admin/class/reopen').send({ courseId: COURSE, name: '1DES', reason: 'turma criada errada' })).status, 200);
    assert.equal((await as('admin', 'post', '/api/admin/class/delete').send({ courseId: COURSE, name: '1DES' })).status, 200);
    assert.equal(cls1(), undefined);
});

test('[UC-CURSO-003] turma encerrada: grade, tolerância, limiar e período letivo ficam; turno e o mesmo formulário passam', async () => {
    cls1().attendanceConfig = { toleranciaMin: 10, limiarRiscoPct: 75, grade: { 1: [{ ordem: 1, inicio: '08:00', disciplinaId: '' }] } };
    db.memory.academicTerms = [{ id: 'per_1', nome: '2026 · 1º semestre', inicio: '2026-02-01', fim: '2026-07-15', schoolId: null, etapas: [], situacao: 'aberto' }];
    assert.equal((await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 200);
    const before = JSON.stringify(cls1().attendanceConfig);
    const grade = await as('admin', 'post', '/api/admin/class/update').send({ name: '1DES', courseId: COURSE, attendanceConfig: { toleranciaMin: 10, limiarRiscoPct: 75, grade: { 1: [{ ordem: 1, inicio: '08:00' }, { ordem: 2, inicio: '09:00' }] } } });
    assert.equal(grade.status, 409, JSON.stringify(grade.body));
    assert.equal(grade.body.code, 'class_closed');
    assert.match(grade.body.error, /grade da semana/);
    const tolerance = await as('admin', 'post', '/api/admin/class/update').send({ name: '1DES', courseId: COURSE, attendanceConfig: { toleranciaMin: 30, limiarRiscoPct: 75, grade: { 1: [{ ordem: 1, inicio: '08:00' }] } } });
    assert.equal(tolerance.status, 409);
    const term = await as('admin', 'post', '/api/admin/class/update').send({ name: '1DES', courseId: COURSE, periodoLetivoId: 'per_1' });
    assert.equal(term.status, 409, JSON.stringify(term.body));
    assert.equal(JSON.stringify(cls1().attendanceConfig), before);
    assert.equal(cls1().periodoLetivoId, undefined);
    // O formulário inteiro de volta, sem mudar a grade, só o turno: passa.
    const same = await as('admin', 'post', '/api/admin/class/update').send({ name: '1DES', courseId: COURSE, period: 'Tarde', periodoLetivoId: null, attendanceConfig: { toleranciaMin: 10, limiarRiscoPct: 75, grade: { 1: [{ ordem: 1, inicio: '08:00', disciplinaId: '' }] } } });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(cls1().period, 'Tarde');
});

test('[UC-CURSO-003] turma encerrada some do autocadastro e do pedido de matrícula', async () => {
    cls1().registrationEnabled = true;
    db.memory.classes.find(item => item.name === '2DES').registrationEnabled = true;
    assert.equal((await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 200);
    const list = await request(app).get('/api/classes');
    assert.deepEqual(list.body.map(item => item.name), ['2DES']);
    const register = await request(app).post('/api/student/register').send({ name: 'Gil Souza', email: 'gil@close.local', password: 'Senha-boa-123', studentClass: '1DES', courseId: COURSE });
    assert.equal(register.status, 400, JSON.stringify(register.body));
    assert.equal(register.body.field, 'studentClass');
    assert.equal(db.memory.students.some(item => item.email === 'gil@close.local'), false);
    db.memory.students.push({ name: 'Hel', email: 'hel@close.local', status: 'Ativo', password: db.hashPassword('123'), classes: [] });
    const ask = await request(app).post('/api/student/enrollments/request').set('x-session-token', STUDENT_TOKEN('hel@close.local')).send({ courseId: COURSE, studentClass: '1DES' });
    assert.equal(ask.status, 400, JSON.stringify(ask.body));
    // Com só a turma encerrada aberta para cadastro, o curso some da lista pública.
    db.memory.classes.find(item => item.name === '2DES').registrationEnabled = false;
    assert.deepEqual((await request(app).get('/api/courses')).body, []);
});

test('[UC-CURSO-003] turma encerrada: Início do aluno, frequência mínima e etapas do plano seguem os critérios congelados', async () => {
    db.memory.courses[0].avaliacao = { ...CRITERIA, frequenciaMinima: 75 };
    db.memory.academicTerms = [{ id: 'per_1', nome: '2026 · 1º semestre', inicio: '2026-02-02', fim: '2026-02-27', schoolId: null, etapas: [], situacao: 'aberto' }];
    cls1().periodoLetivoId = 'per_1';
    cls1().attendanceConfig = { toleranciaMin: 10, limiarRiscoPct: 75, grade: { 1: [{ ordem: 1, inicio: '08:00', disciplinaId: '' }] } };
    assert.equal((await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' })).status, 200);
    // Depois do encerramento, o curso desliga os critérios e muda as etapas.
    db.memory.courses[0].avaliacao = { ...CRITERIA, ativo: false, frequenciaMinima: 50, etapas: [{ ordem: 1, nome: 'Único', peso: 1 }] };

    const token = STUDENT_TOKEN('ana@close.local');
    const dash = await request(app).get(`/api/student/dashboard?courseId=${COURSE}&studentClass=1DES`).set('x-session-token', token);
    assert.equal(dash.status, 200, JSON.stringify(dash.body));
    assert.equal(dash.body.situacao, 'aprovado', 'o Início do aluno mantém a situação da turma encerrada');
    const summary = await request(app).get(`/api/student/grades-summary?courseId=${COURSE}&studentClass=1DES`).set('x-session-token', token);
    assert.equal(summary.body.situacao, 'aprovado');
    assert.equal(summary.body.frequenciaMinima, 75, 'frequência mínima congelada');
    assert.equal(summary.body.aulasPrevistas, 4);
    assert.equal(summary.body.faltasPermitidasRestantes, 1);
    const report = await as('admin', 'get', `/api/admin/student/report?email=ana@close.local&courseId=${COURSE}&studentClass=1DES`);
    assert.equal(report.status, 200, JSON.stringify(report.body));
    const boletim = report.body.report || report.body;
    assert.equal(boletim.attendance.frequenciaMinima, 75);
    const plan = await as('admin', 'get', `/api/admin/grading/plan?courseId=${COURSE}&studentClass=1DES`);
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    assert.equal(plan.body.ativo, true);
    assert.deepEqual(plan.body.etapas.map(etapa => etapa.nome), ['1º bimestre'], 'as etapas do plano são as copiadas no encerramento');
    assert.equal(plan.body.podeAlterar, false);

    // Reaberta, tudo volta à regra de agora.
    assert.equal((await as('admin', 'post', '/api/admin/class/reopen').send({ courseId: COURSE, name: '1DES', reason: 'revisão' })).status, 200);
    const dashOpen = await request(app).get(`/api/student/dashboard?courseId=${COURSE}&studentClass=1DES`).set('x-session-token', token);
    assert.equal(dashOpen.body.situacao, undefined);
    const planOpen = await as('admin', 'get', `/api/admin/grading/plan?courseId=${COURSE}&studentClass=1DES`);
    assert.deepEqual(planOpen.body.etapas.map(etapa => etapa.nome), ['Único']);
});

// Conferência J3 (V2-2, V2-3 e V2-7): pedido de revisão aberto, nota de prova não publicada
// e correção de tarefa salva e não devolvida seguram o encerramento, com o texto do que
// fazer (depois de encerrar, responder, publicar e devolver dão 409 e o aluno fica sem a
// resposta ou a nota). O aluno anonimizado não segura: a entrega dele não tem mais nada
// legível. No código de antes o resumo vinha sem pendência e o encerramento passava.
test('[UC-CURSO-003] encerrar espera pedido de revisão aberto, nota não publicada e tarefa corrigida não devolvida (o anonimizado não segura)', async () => {
    const assignments = require('../../backend/utils/assignments.js');
    const HOUR = 3600000;
    const summaryOf = async () => (await as('admin', 'get', `/api/admin/class/close-summary?courseId=${COURSE}&name=1DES`)).body;
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    db.memory.students.push({ name: 'Aluno anonimizado X1', email: 'anonimizado-x1@anonimizado.invalid', status: 'Anonimizado', anonymizedAt: '2026-03-20T00:00:00.000Z', classes: [{ name: '1DES', courseId: COURSE }] });

    // 1) Pedido de revisão aberto na nota publicada da Ana.
    db.memory.submissions[0].pedidosRevisao = [{ id: 'rev_1', questionNumber: null, texto: 'Revise a nota, por favor.', criadoEm: Date.now() - HOUR, situacao: 'aberto', resposta: '' }];
    let summary = await summaryOf();
    assert.deepEqual(summary.pendencias.map(item => item.code), ['review_pending']);
    assert.match(summary.pendencias[0].texto, /1 pedido de revisão de nota espera resposta em Resultados > Corrigir provas\. Responda antes de encerrar/);
    assert.equal(summary.podeEncerrar, false);
    let res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'review_pending');
    db.memory.submissions[0].pedidosRevisao[0].situacao = 'respondido';

    // 2) Nota de prova pronta e não publicada (a da Bia). A desconsiderada, a inválida e a
    // do aluno anonimizado não contam.
    db.memory.submissions[1].gradePublished = false;
    db.memory.submissions.push(sub('ana@close.local', 'Av_P1', 40, { gradePublished: false, resultStatus: 'archived', attemptNumber: 2 }));
    db.memory.submissions.push(sub('ana@close.local', 'Av_P1', null, { gradePublished: false, attemptNumber: 3 }));
    db.memory.submissions.push(sub('anonimizado-x1@anonimizado.invalid', 'Av_P1', 80, { gradePublished: false }));
    db.memory.submissions.push(sub('anonimizado-x1@anonimizado.invalid', 'Av_P1', 0, { attemptNumber: 2, correcao: { situacao: 'pendente', versao: 0 } }));
    summary = await summaryOf();
    assert.deepEqual(summary.pendencias.map(item => item.code), ['grades_unpublished'], JSON.stringify(summary.pendencias));
    assert.match(summary.pendencias[0].texto, /^1 nota de prova não foi publicada para os alunos\. Publique em Resultados/);
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'grades_unpublished');
    db.memory.submissions[1].gradePublished = true;

    // 3) Tarefa: correção salva e não devolvida (Bia) segura; a entrega sem correção do
    // anonimizado não segura (nem a corrigida dele).
    const task = assignments.newAssignmentRecord({ courseId: COURSE, studentClass: '1DES', title: 'Relatório', response: { files: false, text: true, link: false }, dueAt: Date.now() - 24 * HOUR, closeAt: null, status: 'publicada' }, { actor: 'prof@close.local', now: Date.now() - 72 * HOUR });
    db.memory.assignments.push(task);
    const delivered = (email, grade) => {
        const student = db.memory.students.find(item => item.email === email);
        const row = assignments.newSubmissionRecord(task, student, { now: Date.now() - 48 * HOUR });
        row.versions = [{ n: 1, requestAt: Date.now() - 30 * HOUR, receivedAt: Date.now() - 30 * HOUR, late: false, lateMs: 0, text: 'Resposta', link: '', files: [], ip: '10.0.0.2', device: 'Celular' }];
        if (grade !== undefined) {
            row.grade = { score: grade, penaltyPct: 0, finalScore: grade, comment: '', versionGraded: 1, gradedBy: 'prof@close.local', gradedAt: Date.now() - 2 * HOUR, penaltyWaived: false };
            row.status = 'corrigida';
        }
        db.memory.assignmentSubmissions.push(row);
        return row;
    };
    const bia = delivered('bia@close.local', 80);
    delivered('anonimizado-x1@anonimizado.invalid');
    summary = await summaryOf();
    assert.deepEqual(summary.pendencias.map(item => item.code), ['assignment_not_returned'], JSON.stringify(summary.pendencias));
    assert.match(summary.pendencias[0].texto, /^1 correção de tarefa foi salva e não foi devolvida ao aluno\. Devolva em Tarefas antes de encerrar/);
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'assignment_not_returned');

    // Devolvida, nada segura: a turma encerra.
    bia.status = 'devolvida';
    bia.returnedAt = Date.now();
    bia.returnedBy = 'prof@close.local';
    summary = await summaryOf();
    assert.deepEqual(summary.pendencias, []);
    assert.equal(summary.podeEncerrar, true);
    res = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
});

// V2-2 e V2-5: com a turma encerrada (encerramento de antes desta regra), a fila "Precisa de
// você" não manda responder pedido de revisão (a resposta daria 409) e o aluno não vê
// "Pedir revisão": vê o motivo, e o envio recusa com o texto para o aluno (não o do
// professor, "reabra a turma em Turmas").
test('[UC-CURSO-003] turma encerrada: a fila não manda responder revisão e o aluno não vê "Pedir revisão"', async () => {
    const { reviewQueueItems } = require('../../backend/routes/adminCorrections.js');
    const ana = db.memory.submissions[0];
    ana.gradePublishedAt = Date.now() - 3600000;
    ana.pedidosRevisao = [{ id: 'rev_9', questionNumber: null, texto: 'Revise a nota, por favor.', criadoEm: Date.now() - 1000, situacao: 'aberto', resposta: '' }];
    assert.equal(reviewQueueItems({ cls: cls1(), memory: db.memory }).length, 1, 'turma aberta: a fila mostra o pedido');
    ana.pedidosRevisao = [];
    const closed = await as('admin', 'post', '/api/admin/class/close').send({ courseId: COURSE, name: '1DES', confirm: 'ENCERRAR' });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    ana.pedidosRevisao = [{ id: 'rev_9', questionNumber: null, texto: 'Revise a nota, por favor.', criadoEm: Date.now() - 1000, situacao: 'aberto', resposta: '' }];
    assert.deepEqual(reviewQueueItems({ cls: cls1(), memory: db.memory }), []);
    ana.pedidosRevisao = [];

    const token = STUDENT_TOKEN('ana@close.local');
    const mine = await request(app).post('/api/student/my-submissions').set('x-session-token', token).send({ courseId: COURSE, studentClass: '1DES' });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    const list = Array.isArray(mine.body) ? mine.body : (mine.body.submissions || []);
    const row = list.find(item => item.id === ana.id);
    assert.ok(row, JSON.stringify(mine.body).slice(0, 400));
    assert.equal(row.revisao.podePedir, false);
    assert.equal(row.revisao.motivo, 'class_closed');
    assert.match(row.revisao.mensagem, /turma foi encerrada: não dá mais para pedir revisão/);
    const ask = await request(app).post(`/api/student/submissions/${ana.id}/review-request`).set('x-session-token', token).send({ texto: 'A questão 1 estava certa.' });
    assert.equal(ask.status, 409, JSON.stringify(ask.body));
    assert.equal(ask.body.code, 'class_closed');
    assert.doesNotMatch(ask.body.error, /reabra a turma/);
    assert.match(ask.body.error, /fale com o professor/);
});
