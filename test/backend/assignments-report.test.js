// Relatório "Entregas pendentes" (fase 3, C23 / P1-k; FUN-01 e FUN-12, contrato C4 do P1).
// Entra no motor do B13 (utils/reports.js) pelo utils/assignmentReports.js: uma linha por
// aluno e tarefa publicada e já aberta em que ele ainda deve a entrega (sem versão nem
// entrega em mãos, mesmo com a nota zero do professor, ou com o pedido para refazer sem a
// versão nova). Nada é recalculado: as linhas e o resumo saem das contagens da tela da
// tarefa (assignmentStatusSummary), o prazo é o efetivo do aluno (prorrogação, refazer) e
// a situação é a da lista do aluno (com a turma encerrada). Cada caso falha no código de
// antes (o relatório não existia: 404 e fora do catálogo).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-assignments-report-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const assignments = require('../../backend/utils/assignments.js');
const schoolTime = require('../../backend/utils/schoolTime.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createStudentSession } = require('../../backend/utils/authSessions.js');

const COURSE = 'curso_tar';
const SCHOOL = 'escola_tar';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const TOKENS = {
    admin: 'tok-pend-admin',
    prof: 'tok-pend-prof',
    prof2: 'tok-pend-prof2',
    monitor: 'tok-pend-monitor',
    sec: 'tok-pend-sec',
    coord: 'tok-pend-coord',
};
const EMAIL = {
    ana: 'ana@pend.local',
    bruno: 'bruno@pend.local',
    hugo: 'hugo@pend.local',
    igor: 'igor@pend.local',
    lia: 'lia@pend.local',
    carla: 'carla@pend.local',
    davi: 'davi@pend.local',
    julia: 'julia@pend.local',
};
const REPORT = '/api/admin/reports/entregas-pendentes';
let app;
let now;
let ids;

const as = (who, url) => request(app).get(url).set('x-admin-session', TOKENS[who]);
const report = (who, query = '') => as(who, `${REPORT}?courseId=${COURSE}${query ? `&${query}` : ''}`);
const asStudent = (email, url) => request(app).get(url).set('x-session-token', createStudentSession(db.memory, email));

function student(id, name, email, className, extra = {}) {
    return { id, name, email, matricula: `M-${id.slice(-3)}`, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: className, courseId: COURSE }], studentClass: className, ...extra };
}

function task(fields) {
    const record = assignments.newAssignmentRecord({ courseId: COURSE, studentClass: '1A', response: { files: false, text: true, link: false }, closeAt: null, status: 'publicada', ...fields }, { actor: 'prof@pend.local', now: now - 20 * DAY });
    db.memory.assignments.push(record);
    return record;
}

function subOf(taskRecord, email) {
    const found = db.memory.students.find(item => item.email === email);
    const sub = assignments.newSubmissionRecord(taskRecord, found, { now: now - 15 * DAY });
    db.memory.assignmentSubmissions.push(sub);
    return sub;
}

function version(n, at, dueAt) {
    const lateMs = dueAt !== null && at > dueAt ? at - dueAt : 0;
    return { n, requestAt: at, receivedAt: at, late: lateMs > 0, lateMs, text: 'Resposta', link: '', files: [], ip: '10.0.0.2', device: 'Celular' };
}

// Entrega corrigida e devolvida (não espera nada de ninguém).
function returned(taskRecord, email) {
    const sub = subOf(taskRecord, email);
    sub.versions = [version(1, now - 12 * DAY, taskRecord.dueAt)];
    sub.grade = { score: 80, penaltyPct: 0, finalScore: 80, comment: '', versionGraded: 1, gradedBy: 'prof@pend.local', gradedAt: now - 11 * DAY, penaltyWaived: false };
    sub.status = 'devolvida';
    sub.returnedAt = now - 11 * DAY;
    sub.returnedBy = 'prof@pend.local';
    return sub;
}

function seed() {
    now = Date.now();
    db.memory.admins = [
        { email: 'admin@pend.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@pend.local', name: 'Prof', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }, { courseId: COURSE, className: '1C' }] },
        { email: 'prof2@pend.local', name: 'Prof Dois', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1B' }] },
        { email: 'monitor@pend.local', name: 'Monitor', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'sec@pend.local', name: 'Secretaria', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
        { email: 'coord@pend.local', name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
    ];
    db.memory.adminSessions = Object.fromEntries(Object.entries(TOKENS).map(([who, token]) => [token, { email: `${who}@pend.local`, createdAt: now, lastSeen: now }]));
    db.memory.schools = [{ id: SCHOOL, name: 'Escola das Tarefas', info: {}, branding: {} }];
    db.memory.courses = [{ id: COURSE, name: 'Informática', schoolId: SCHOOL, disciplinas: [], structure: [{ id: 'm1', name: 'Módulo 1', units: [] }] }];
    db.memory.classes = [
        { name: '1A', courseId: COURSE, period: 'Manhã' },
        { name: '1B', courseId: COURSE, period: 'Tarde' },
        { name: '1C', courseId: COURSE, period: 'Noite', encerramento: { schemaVersion: 1, situacao: 'encerrada', em: now - DAY, por: 'admin@pend.local', criterios: {} } },
    ];
    db.memory.students = [
        student('alu_000000000000a001', 'Ana Souza', EMAIL.ana, '1A'),
        student('alu_000000000000a002', 'Bruno Lima', EMAIL.bruno, '1A'),
        student('alu_000000000000a003', 'Hugo Alves', EMAIL.hugo, '1A'),
        student('alu_000000000000a004', 'Igor Melo', EMAIL.igor, '1A'),
        student('alu_000000000000a005', 'Lia Costa', EMAIL.lia, '1A'),
        student('alu_000000000000a006', 'Carla Dias', EMAIL.carla, '1A', { status: 'Inativo' }),
        student('alu_000000000000b001', 'Davi Reis', EMAIL.davi, '1B'),
        student('alu_000000000000c001', 'Júlia Prado', EMAIL.julia, '1C'),
    ];
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    db.memory.classGroups = [];
    db.memory.submissions = [];
    db.memory.attendance = [];
    db.memory.auditLogs = [];
    db.memory.studentSessions = {};

    // 1A, prazo de 50 h atrás (3 dias iniciados de atraso), aceita atrasada.
    const pesquisa = task({ title: 'Pesquisa de redes', dueAt: now - 50 * HOUR });
    // Bruno mandou com atraso e espera correção (não é pendência dele; vai para o aviso).
    subOf(pesquisa, EMAIL.bruno).versions = [version(1, now - 2 * HOUR, pesquisa.dueAt)];
    db.memory.assignmentSubmissions.at(-1).status = 'enviada';
    // Hugo ganhou prorrogação até daqui a 2 dias e ainda não mandou.
    subOf(pesquisa, EMAIL.hugo).extension = { dueAt: now + 48 * HOUR, closeAt: null, by: 'prof@pend.local', at: now - 3 * DAY, reason: 'Atestado' };
    // Igor não entregou e o professor deu a nota zero explícita (D10).
    Object.assign(subOf(pesquisa, EMAIL.igor), {
        status: 'devolvida',
        grade: { score: 0, penaltyPct: 0, finalScore: 0, comment: 'Não entregou.', versionGraded: 0, gradedBy: 'prof@pend.local', gradedAt: now - HOUR, penaltyWaived: false },
        returnedAt: now - HOUR,
        returnedBy: 'prof@pend.local',
    });
    // Lia mandou no prazo e o professor pediu para refazer até amanhã.
    Object.assign(subOf(pesquisa, EMAIL.lia), {
        status: 'refazer',
        versions: [version(1, now - 60 * HOUR, pesquisa.dueAt)],
        grade: { score: 40, penaltyPct: 0, finalScore: 40, comment: 'Refaça a parte 2.', versionGraded: 1, gradedBy: 'prof@pend.local', gradedAt: now - 5 * HOUR, penaltyWaived: false },
        extension: { dueAt: now + DAY, closeAt: null, by: 'prof@pend.local', at: now - 5 * HOUR, reason: 'Refazer a parte 2.' },
    });

    // 1A, encerrada há 5 dias (prazo há 9 dias e 22 h: 10 dias iniciados): só a Ana não
    // mandou. (Os prazos fogem da hora cheia: o pedido chega uns milissegundos depois.)
    const cabos = task({ title: 'Questionário de cabos', dueAt: now - 10 * DAY + 2 * HOUR, closeAt: now - 5 * DAY });
    [EMAIL.bruno, EMAIL.hugo, EMAIL.igor, EMAIL.lia].forEach(email => returned(cabos, email));
    // 1A, no prazo (daqui a 7 dias): só o Bruno não mandou.
    const projeto = task({ title: 'Projeto final', dueAt: now + 7 * DAY });
    [EMAIL.ana, EMAIL.hugo, EMAIL.igor, EMAIL.lia].forEach(email => returned(projeto, email));
    // Fora do relatório: ainda não abriu (com aviso), rascunho e arquivada (sem aviso).
    task({ title: 'Abre depois', opensAt: now + 2 * DAY, dueAt: now + 9 * DAY });
    task({ title: 'Rascunho', status: 'rascunho', dueAt: now - DAY });
    task({ title: 'Arquivada', status: 'arquivada', dueAt: now - DAY });
    // 1B (do prof2): prazo de ontem.
    task({ title: 'Atividade da 1B', studentClass: '1B', dueAt: now - 20 * HOUR });
    // 1C encerrada: a tarefa ainda no prazo, sem envio.
    task({ title: 'Trabalho de banco', studentClass: '1C', dueAt: now + 3 * DAY });

    ids = Object.fromEntries(db.memory.assignments.map(item => [item.title, item.id]));
}

test.before(async () => { await db.init(); app = createApp(); });
test.beforeEach(() => seed());
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const local = ms => {
    const parts = schoolTime.localParts(ms);
    return `${parts.date}T${parts.time}`;
};
const brief = rel => rel.linhas.map(row => `${row.turma}|${row.tarefa}|${row.aluno}|${row.situacao}|${row.diasAtraso}|${row.prazoIndividual ? 'individual' : 'turma'}`);

test('[UC-TAREFAS-009] catálogo: "Entregas pendentes" para quem vê Tarefas e relatórios (administrador, professor, Coordenação); a Secretaria e o Professor auxiliar ficam de fora', async () => {
    for (const who of ['admin', 'prof', 'coord']) {
        const catalog = await as(who, '/api/admin/reports');
        assert.equal(catalog.status, 200, who);
        const entry = catalog.body.relatorios.find(item => item.id === 'entregas-pendentes');
        assert.ok(entry, `${who} vê o relatório`);
        assert.equal(entry.titulo, 'Entregas pendentes');
        assert.deepEqual(entry.filtros, ['curso', 'turma', 'grupo', 'aluno']);
        assert.deepEqual(entry.obrigatorios, ['curso']);
    }
    // A Secretaria tem reports.view mas não vê Tarefas (page.assignments).
    const secCatalog = await as('sec', '/api/admin/reports');
    assert.equal(secCatalog.status, 200);
    assert.equal(secCatalog.body.relatorios.some(item => item.id === 'entregas-pendentes'), false);
    const sec = await report('sec', 'studentClass=1A');
    assert.equal(sec.status, 403);
    assert.equal(sec.body.code, 'report_forbidden');
    // O Professor auxiliar não tem reports.view (nem Tarefas): a guarda do painel o barra
    // antes do motor, com o 403 genérico de permissão, sem o código do relatório.
    const monitor = await report('monitor', 'studentClass=1A');
    assert.equal(monitor.status, 403);
    assert.deepEqual(monitor.body, { error: 'Sua conta não possui permissão para esta operação.' });
    // A Coordenação lê.
    assert.equal((await report('coord', 'studentClass=1A')).status, 200);
});

test('[UC-TAREFAS-009] linhas: atrasada, no prazo individual, nota zero sem entrega, refazer, encerrada sem envio e turma encerrada; tarefa por tarefa, com o prazo do aluno e os dias de atraso como o desconto conta', async () => {
    const res = await report('prof');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rel = res.body.relatorio;
    assert.deepEqual(rel.colunas.map(column => column.id), ['turma', 'aluno', 'matricula', 'tarefa', 'situacao', 'prazo', 'diasAtraso', 'prazoIndividual']);
    assert.equal(rel.colunas.find(column => column.id === 'prazo').tipo, 'dataHora');
    // No celular, o cartão de cada linha mostra primeiro a tarefa, a situação, o prazo e os
    // dias de atraso (o título é o aluno).
    assert.deepEqual(rel.colunas.filter(column => column.cartao).sort((a, b) => a.cartao - b.cartao).map(column => column.id), ['tarefa', 'situacao', 'prazo', 'diasAtraso']);
    assert.deepEqual(brief(rel), [
        '1A|Questionário de cabos|Ana Souza|Encerrada sem envio|10|turma',
        '1A|Pesquisa de redes|Ana Souza|Atrasada|3|turma',
        '1A|Pesquisa de redes|Hugo Alves|A fazer (no prazo)|0|individual',
        '1A|Pesquisa de redes|Igor Melo|Não entregou (nota zero)|3|turma',
        '1A|Pesquisa de redes|Lia Costa|Refazer|0|individual',
        '1A|Projeto final|Bruno Lima|A fazer (no prazo)|0|turma',
        '1C|Trabalho de banco|Júlia Prado|Turma encerrada|0|turma',
    ]);
    const tasks = Object.fromEntries(db.memory.assignments.map(item => [item.title, item]));
    const row = (tarefa, aluno) => rel.linhas.find(item => item.tarefa === tarefa && item.aluno === aluno);
    assert.equal(row('Pesquisa de redes', 'Ana Souza').prazo, local(tasks['Pesquisa de redes'].dueAt));
    assert.equal(row('Pesquisa de redes', 'Ana Souza').matricula, 'M-001');
    // Prazo individual: o da prorrogação (Hugo) e o do refazer (Lia).
    assert.equal(row('Pesquisa de redes', 'Hugo Alves').prazo, local(now + 48 * HOUR));
    assert.equal(row('Pesquisa de redes', 'Lia Costa').prazo, local(now + DAY));
    assert.match(row('Projeto final', 'Bruno Lima').prazo, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    // A mesma situação e o mesmo prazo que o aluno vê na lista dele (/aluno/atividades).
    const anaList = await asStudent(EMAIL.ana, `/api/student/assignments?courseId=${COURSE}&studentClass=1A`);
    assert.equal(anaList.status, 200, JSON.stringify(anaList.body));
    const anaRow = anaList.body.assignments.find(item => item.title === 'Pesquisa de redes');
    assert.equal(anaRow.situacaoTexto, 'Atrasada');
    assert.equal(row('Pesquisa de redes', 'Ana Souza').prazo, local(anaRow.dueAt));
    assert.equal(anaList.body.assignments.find(item => item.title === 'Questionário de cabos').situacaoTexto, 'Encerrada sem envio');
    const hugoRow = (await asStudent(EMAIL.hugo, `/api/student/assignments?courseId=${COURSE}&studentClass=1A`)).body.assignments.find(item => item.title === 'Pesquisa de redes');
    assert.equal(hugoRow.situacao, 'a_fazer');
    assert.equal(row('Pesquisa de redes', 'Hugo Alves').prazo, local(hugoRow.dueAt));
    const liaRow = (await asStudent(EMAIL.lia, `/api/student/assignments?courseId=${COURSE}&studentClass=1A`)).body.assignments.find(item => item.title === 'Pesquisa de redes');
    assert.equal(liaRow.situacao, 'refazer');
    assert.equal(row('Pesquisa de redes', 'Lia Costa').prazo, local(liaRow.dueAt));
    const juliaList = await asStudent(EMAIL.julia, `/api/student/assignments?courseId=${COURSE}&studentClass=1C`);
    assert.equal(juliaList.body.assignments.find(item => item.title === 'Trabalho de banco').situacaoTexto, 'Turma encerrada');

    // Resumo: 4 tarefas abertas (3 da 1A e 1 da 1C), 7 pendências de 6 alunos, 3 fora do
    // prazo e a entrega do Bruno esperando correção (no aviso, com a tarefa que ainda não abriu).
    assert.deepEqual(rel.resumo, { tarefas: 4, pendentes: 7, alunosComPendencia: 6, foraDoPrazo: 3, paraCorrigir: 1 });
    assert.deepEqual(rel.avisos, [
        '1 tarefa publicada ainda não abriu para os alunos e ficou de fora.',
        '1 entrega espera correção (veja em Tarefas).',
    ]);
    assert.equal(rel.total, 7);
});

test('[UC-TAREFAS-009] as pendências batem com as contagens da tela da tarefa (não entregues + refazer), tarefa por tarefa; versão nova depois do pedido sai da lista e vai para a correção', async () => {
    const rel = (await report('prof', 'studentClass=1A')).body.relatorio;
    let total = 0;
    for (const title of ['Pesquisa de redes', 'Questionário de cabos', 'Projeto final']) {
        const detail = await as('prof', `/api/admin/assignments/${ids[title]}`);
        assert.equal(detail.status, 200, JSON.stringify(detail.body));
        const { counts } = detail.body.assignment;
        const rows = rel.linhas.filter(item => item.tarefa === title).length;
        assert.equal(rows, counts.naoEntregues + counts.refazer, title);
        total += rows;
    }
    assert.equal(rel.resumo.pendentes, total);
    assert.equal(rel.resumo.paraCorrigir, 1);

    // A Lia manda a versão nova: sai das pendências e entra na correção, nos dois lugares.
    const lia = db.memory.assignmentSubmissions.find(item => item.assignmentId === ids['Pesquisa de redes'] && item.studentEmail === EMAIL.lia);
    lia.versions.push(version(2, Date.now(), lia.extension.dueAt));
    lia.status = 'enviada';
    const after = (await report('prof', 'studentClass=1A')).body.relatorio;
    assert.equal(after.linhas.some(item => item.aluno === 'Lia Costa'), false);
    const counts = (await as('prof', `/api/admin/assignments/${ids['Pesquisa de redes']}`)).body.assignment.counts;
    assert.equal(after.linhas.filter(item => item.tarefa === 'Pesquisa de redes').length, counts.naoEntregues + counts.refazer);
    assert.equal(after.resumo.paraCorrigir, 2);
    assert.match(after.avisos.at(-1), /^2 entregas esperam correção/);
});

test('[UC-TAREFAS-009] filtros e escopo: aluno, grupo e turma; professor só nas turmas dele; cadastro encerrado fora; sem tarefa aberta, o aviso', async () => {
    // Um aluno: só as linhas dele, e o resumo só com ele.
    const ana = (await report('prof', 'studentClass=1A&studentId=alu_000000000000a001')).body.relatorio;
    assert.deepEqual(ana.linhas.map(row => row.tarefa), ['Questionário de cabos', 'Pesquisa de redes']);
    assert.deepEqual(ana.resumo, { tarefas: 3, pendentes: 2, alunosComPendencia: 1, foraDoPrazo: 2, paraCorrigir: 0 });
    // Um grupo da turma.
    db.memory.classGroups = [{
        id: 'grp_1_abcdef', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Laboratório A', conjunto: 'Laboratório', tipo: 'subturma',
        membros: [EMAIL.hugo, EMAIL.lia].map(email => ({ email, studentId: null, adicionadoEm: 1, adicionadoPor: 'prof@pend.local' })),
        criadoEm: 1, criadoPor: 'prof@pend.local', atualizadoEm: 1, atualizadoPor: 'prof@pend.local', arquivadoEm: null,
    }];
    const group = (await report('prof', 'studentClass=1A&groupId=grp_1_abcdef')).body.relatorio;
    assert.deepEqual(group.linhas.map(row => row.aluno), ['Hugo Alves', 'Lia Costa']);
    assert.equal(group.resumo.pendentes, 2);
    // O professor da 1B não tira o da 1A; sem turma, só as dele.
    assert.equal((await report('prof2', 'studentClass=1A')).status, 403);
    assert.deepEqual(brief((await report('prof2')).body.relatorio), ['1B|Atividade da 1B|Davi Reis|Atrasada|1|turma']);
    // O administrador vê todas as turmas do curso.
    assert.deepEqual([...new Set((await report('admin')).body.relatorio.linhas.map(row => row.turma))], ['1A', '1B', '1C']);
    // Cadastro encerrado com linha de entrega (prorrogação sem envio): fica fora do relatório,
    // contada no aviso (a tela da tarefa ainda a conta em "Sem envio").
    subOf(db.memory.assignments.find(item => item.id === ids['Pesquisa de redes']), EMAIL.carla).extension = { dueAt: now + DAY, closeAt: null, by: 'prof@pend.local', at: now - DAY, reason: 'x' };
    const closed = (await report('prof', 'studentClass=1A')).body.relatorio;
    assert.equal(closed.linhas.some(row => row.aluno === 'Carla Dias'), false);
    assert.equal(closed.resumo.pendentes, closed.linhas.length);
    assert.ok(closed.avisos.includes('1 pendência de aluno que não está mais ativo na turma (mudou de turma ou teve o cadastro encerrado) ficou de fora; ela continua na lista da tarefa, em Tarefas.'), JSON.stringify(closed.avisos));
    // Turma sem tarefa publicada e aberta.
    db.memory.assignments = db.memory.assignments.filter(item => item.studentClass !== '1A' || item.status !== 'publicada' || item.title === 'Abre depois');
    const empty = (await report('prof', 'studentClass=1A')).body.relatorio;
    assert.deepEqual(empty.linhas, []);
    assert.deepEqual(empty.avisos, [
        '1 tarefa publicada ainda não abriu para os alunos e ficou de fora.',
        'Nenhuma tarefa publicada e aberta nas turmas escolhidas.',
    ]);
    // Todas entregues: o aviso diz que não há pendência.
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    const done = task({ title: 'Tudo entregue', dueAt: now + DAY });
    [EMAIL.ana, EMAIL.bruno, EMAIL.hugo, EMAIL.igor, EMAIL.lia].forEach(email => returned(done, email));
    const none = (await report('prof', 'studentClass=1A')).body.relatorio;
    assert.deepEqual(none.linhas, []);
    assert.deepEqual(none.avisos, ['Nenhuma entrega pendente: os alunos entregaram todas as tarefas abertas.']);
    assert.deepEqual(none.resumo, { tarefas: 1, pendentes: 0, alunosComPendencia: 0, foraDoPrazo: 0, paraCorrigir: 0 });
});

// Rodada de ajuste 1 do C23: a situação é a que o aluno vê também com a nota zero só salva
// (o aluno ainda vê "Atrasada" e pode enviar) e com a turma encerrada depois do fim do
// envio (o aluno vê "Encerrada sem envio", não "Turma encerrada"). No código de antes, o
// relatório dizia "Não entregou (nota zero)" e "Turma encerrada" nesses dois casos.
test('[UC-TAREFAS-009] situação igual à do aluno: zero salvo e não devolvido, zero devolvido e turma encerrada depois do fim do envio', async () => {
    const pesquisa = ids['Pesquisa de redes'];
    // A Ana não entregou; o professor salva o zero sem devolver, pela rota.
    const saved = await request(app).post(`/api/admin/assignments/${pesquisa}/grade`).set('x-admin-session', TOKENS.prof)
        .send({ studentEmail: EMAIL.ana, action: 'salvar', grade: '0', comment: 'Sem entrega.' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const anaSees = async () => (await asStudent(EMAIL.ana, `/api/student/assignments?courseId=${COURSE}&studentClass=1A`)).body.assignments.find(item => item.id === pesquisa);
    let mine = await anaSees();
    assert.equal(mine.situacaoTexto, 'Atrasada');
    assert.equal(mine.aceitaEnvio, true);
    let row = (await report('prof', 'studentClass=1A')).body.relatorio.linhas.find(item => item.tarefa === 'Pesquisa de redes' && item.aluno === 'Ana Souza');
    assert.equal(row.situacao, 'Atrasada · nota zero ainda não devolvida');
    assert.equal(row.diasAtraso, 3);
    // Devolvido: o aluno vê "Devolvida" com o zero e o relatório diz que ele não entregou.
    const back = await request(app).post(`/api/admin/assignments/${pesquisa}/grade`).set('x-admin-session', TOKENS.prof)
        .send({ studentEmail: EMAIL.ana, action: 'devolver' });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    mine = await anaSees();
    assert.equal(mine.situacao, 'devolvida');
    row = (await report('prof', 'studentClass=1A')).body.relatorio.linhas.find(item => item.tarefa === 'Pesquisa de redes' && item.aluno === 'Ana Souza');
    assert.equal(row.situacao, 'Não entregou (nota zero)');

    // 1C encerrada: a tarefa que já tinha fechado o envio continua "Encerrada sem envio"
    // para o aluno e no relatório; a que ainda estava no prazo vira "Turma encerrada".
    task({ title: 'Seminário', studentClass: '1C', dueAt: now - 4 * DAY + 2 * HOUR, closeAt: now - 2 * DAY });
    const julia = (await asStudent(EMAIL.julia, `/api/student/assignments?courseId=${COURSE}&studentClass=1C`)).body.assignments;
    assert.equal(julia.find(item => item.title === 'Seminário').situacaoTexto, 'Encerrada sem envio');
    assert.equal(julia.find(item => item.title === 'Trabalho de banco').situacaoTexto, 'Turma encerrada');
    const closed = (await report('prof', 'studentClass=1C')).body.relatorio;
    assert.deepEqual(brief(closed), [
        '1C|Seminário|Júlia Prado|Encerrada sem envio|4|turma',
        '1C|Trabalho de banco|Júlia Prado|Turma encerrada|0|turma',
    ]);
});

// Rodada de ajuste 1 do C23: a tela da tarefa conta também quem tem registro na tarefa e
// não está mais ativo na turma (cadastro encerrado, mudou de turma). O relatório não os
// lista, mas o aviso conta essas pendências: linhas + aviso = "Sem envio" + "Refazer" da
// tela, e "Esperando correção" = "Para corrigir" da tela. No código de antes, nada avisava e
// a entrega para corrigir do aluno que mudou de turma não entrava na conta.
test('[UC-TAREFAS-009] quem não está mais ativo na turma: fora das linhas, no aviso; a soma bate com a tela da tarefa', async () => {
    const pesquisa = db.memory.assignments.find(item => item.id === ids['Pesquisa de redes']);
    const projeto = db.memory.assignments.find(item => item.id === ids['Projeto final']);
    // Carla (Inativo): só a prorrogação, sem envio.
    subOf(pesquisa, EMAIL.carla).extension = { dueAt: now + DAY, closeAt: null, by: 'prof@pend.local', at: now - DAY, reason: 'Atestado' };
    // Bruno pediu para refazer a pesquisa e depois mudou para a 1B; no projeto, mandou e
    // espera correção.
    const bruno = db.memory.assignmentSubmissions.find(item => item.assignmentId === pesquisa.id && item.studentEmail === EMAIL.bruno);
    Object.assign(bruno, {
        status: 'refazer',
        grade: { score: 30, penaltyPct: 0, finalScore: 30, comment: 'Refaça.', versionGraded: 1, gradedBy: 'prof@pend.local', gradedAt: now - HOUR, penaltyWaived: false },
        extension: { dueAt: now + 2 * DAY, closeAt: null, by: 'prof@pend.local', at: now - HOUR, reason: 'Pedido para refazer' },
    });
    subOf(projeto, EMAIL.bruno).versions = [version(1, now - HOUR, projeto.dueAt)];
    db.memory.assignmentSubmissions.at(-1).status = 'enviada';
    const brunoRecord = db.memory.students.find(item => item.email === EMAIL.bruno);
    brunoRecord.classes = [{ name: '1B', courseId: COURSE }];
    brunoRecord.studentClass = '1B';

    const rel = (await report('prof', 'studentClass=1A')).body.relatorio;
    assert.equal(rel.linhas.some(row => row.aluno === 'Carla Dias' || row.aluno === 'Bruno Lima'), false);
    let fora = 0;
    let paraCorrigir = 0;
    for (const title of ['Pesquisa de redes', 'Questionário de cabos', 'Projeto final']) {
        const { counts } = (await as('prof', `/api/admin/assignments/${ids[title]}`)).body.assignment;
        const rows = rel.linhas.filter(item => item.tarefa === title).length;
        fora += counts.naoEntregues + counts.refazer - rows;
        paraCorrigir += counts.paraCorrigir;
    }
    // Carla (sem envio) e Bruno (refazer) na pesquisa.
    assert.equal(fora, 2);
    assert.equal(rel.resumo.pendentes, rel.linhas.length);
    assert.ok(rel.avisos.includes('2 pendências de alunos que não estão mais ativos na turma (mudaram de turma ou tiveram o cadastro encerrado) ficaram de fora; elas continuam na lista da tarefa, em Tarefas.'), JSON.stringify(rel.avisos));
    // O projeto do Bruno espera correção na tela da tarefa e no resumo.
    assert.equal(paraCorrigir, 1);
    assert.equal(rel.resumo.paraCorrigir, paraCorrigir);
    assert.ok(rel.avisos.includes('1 entrega espera correção (veja em Tarefas).'));

    // Filtrado por um aluno ativo: só ele, sem o aviso dos outros.
    const ana = (await report('prof', 'studentClass=1A&studentId=alu_000000000000a001')).body.relatorio;
    assert.equal(ana.avisos.some(item => /não está mais ativo|não estão mais ativos/.test(item)), false);
    assert.equal(ana.resumo.paraCorrigir, 0);

    // Filtrado pela Carla, que não está mais ativa e deve a pesquisa (J4, leve do C23): não
    // vira linha, mas o aviso conta a pendência, sem "Nenhuma entrega pendente".
    const carla = (await report('admin', 'studentClass=1A&studentId=alu_000000000000a006'));
    assert.equal(carla.status, 200, JSON.stringify(carla.body));
    const carlaRel = carla.body.relatorio;
    assert.equal(carlaRel.linhas.length, 0);
    assert.ok(carlaRel.avisos.includes('1 pendência de aluno que não está mais ativo na turma (mudou de turma ou teve o cadastro encerrado) ficou de fora; ela continua na lista da tarefa, em Tarefas.'), JSON.stringify(carlaRel.avisos));
    assert.equal(carlaRel.avisos.some(item => /Nenhuma entrega pendente/.test(item)), false, JSON.stringify(carlaRel.avisos));
});

test('[UC-TAREFAS-009] baixar: CSV com o cabeçalho da tela e "Sim/Não" no prazo individual; report_exported sem nome nem e-mail', async () => {
    const csv = await report('prof', 'studentClass=1A&format=csv');
    assert.equal(csv.status, 200);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0], 'Turma;Aluno;Matrícula;Tarefa;Situação;Prazo do aluno;Dias de atraso;Prazo individual');
    assert.equal(lines.length, 7);
    assert.match(lines[1], /^1A;Ana Souza;M-001;Questionário de cabos;Encerrada sem envio;\d{2}\/\d{2}\/\d{4} \d{2}:\d{2};10;Não$/);
    assert.match(lines[3], /^1A;Hugo Alves;M-003;Pesquisa de redes;A fazer \(no prazo\);[^;]+;0;Sim$/);
    const exported = db.memory.auditLogs.filter(entry => entry.action === 'report_exported').at(-1);
    assert.equal(exported.actor, 'prof@pend.local');
    assert.equal(exported.details.reportId, 'entregas-pendentes');
    assert.equal(exported.details.titulo, 'Entregas pendentes');
    assert.equal(exported.details.linhas, 6);
    assert.doesNotMatch(JSON.stringify(exported.details), /Ana|@pend\.local|Pesquisa/);
});

test('[UC-TAREFAS-009] o relatório está no catálogo qualquer que seja o primeiro módulo carregado, uma vez só', () => {
    const { spawnSync } = require('node:child_process');
    const utils = path.join(__dirname, '..', '..', 'backend', 'utils');
    for (const first of ['reports.js', 'reportDefinitions.js', 'assignments.js', 'assignmentReports.js', 'guardianNotice.js', 'studentReport.js']) {
        const script = `require(${JSON.stringify(path.join(utils, first))});
const reports = require(${JSON.stringify(path.join(utils, 'reports.js'))});
const report = reports.findReport('entregas-pendentes');
process.stdout.write(JSON.stringify({ ok: !!report && typeof report.build === 'function' && report.permissao === 'page.assignments', ids: reports.listReports({ role: 'admin', accountRole: 'admin' }).map(item => item.id) }));`;
        const out = spawnSync(process.execPath, ['-e', script], { env: process.env, encoding: 'utf8', timeout: 30000 });
        assert.equal(out.status, 0, `${first}: ${out.stderr}`);
        const result = JSON.parse(out.stdout);
        assert.equal(result.ok, true, first);
        assert.equal(result.ids.filter(id => id === 'entregas-pendentes').length, 1, first);
        assert.equal(result.ids.filter(id => id === 'responsaveis-a-avisar').length, 1, first);
        // No servidor quem carrega assignmentReports.js é o reportDefinitions.js: "Entregas
        // pendentes" vem antes de "Responsáveis a avisar". Só carregado antes de tudo (o que
        // o servidor não faz) ele entra por último.
        if (first !== 'assignmentReports.js') assert.equal(result.ids.at(-1), 'responsaveis-a-avisar', first);
    }
});
