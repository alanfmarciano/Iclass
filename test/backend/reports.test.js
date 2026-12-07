// Motor de relatórios no servidor (fase 3, B13 / P4-S9; FUN-12 e FUN-06, D6 a D8 do P4).
// GET /api/admin/reports (catálogo) e GET /api/admin/reports/:id (tela, CSV, XLSX e
// impressão), com filtros validados, escopo da conta, limites, auditoria report_* e a
// auditoria content_released / content_hidden do interruptor de Materiais.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const AdmZip = require('adm-zip');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-reports-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const reports = require('../../backend/utils/reports.js');
const { FIRST_WAVE_IDS } = require('../../backend/utils/reportDefinitions.js');
const { parseTabularFile, XLSX_CONTENT_TYPE } = require('../../backend/utils/tabularFile.js');
const { ACTION_LABELS, inferAuditCategory } = require('../../backend/utils/audit.js');
const { computeTrends } = require('../../backend/utils/dashboardAggregates.js');
const { getReleasedItemsForClass } = require('../../backend/middlewares.js');
const settingsUtil = require('../../backend/utils/settings.js');
const { createApp } = require('../../backend/server.js');

// Data N dias depois de hoje (N negativo: antes) no relógio da escola. O seed de
// demonstração e o "só a data inicial" contam a partir de hoje: com datas fixas de 2026 os
// casos venciam (o seed saía do período em 23/01/2027 e o período passava de 400 dias em
// 14/02/2027).
function diasDeHoje(dias) {
    const [ano, mes, dia] = settingsUtil.today().split('-').map(Number);
    return new Date(Date.UTC(ano, mes - 1, dia + dias)).toISOString().slice(0, 10);
}

const COURSE = 'curso_rel';
const OTHER_COURSE = 'curso_outro';
const SCHOOL = 'escola_rel';
const OTHER_SCHOOL = 'escola_outra';
const TOKENS = {
    admin: 'tok-rel-admin',
    professor: 'tok-rel-professor',
    monitor: 'tok-rel-monitor',
    secretaria: 'tok-rel-secretaria',
    secretariaOutra: 'tok-rel-secretaria-outra',
    coordenacao: 'tok-rel-coord',
};
const PLACEHOLDER = 'aluno-alu_00000000000000ab@sem-email.invalid';
let app;

const as = (who, url) => request(app).get(url).set('x-admin-session', TOKENS[who]);
const binaryParser = (res, callback) => {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
};
const base = `courseId=${COURSE}&studentClass=1A`;

function day(offset) {
    return new Date(Date.now() - offset * 86400000).getTime();
}

function attendance(email, date, aulas, extra = {}) {
    return {
        id: `att_${email}_${date}_${Math.random().toString(16).slice(2, 8)}`,
        studentEmail: email,
        studentClass: extra.studentClass || '1A',
        courseId: extra.courseId || COURSE,
        date,
        origin: 'chamada',
        aulas: aulas.map(([disciplinaId, status], index) => ({ ordem: index + 1, disciplinaId, status, inicio: '', hora: '' })),
        ...(extra.justificativa ? { justificativa: extra.justificativa } : {}),
    };
}

function seed() {
    db.memory.admins = [
        { email: 'admin@rel.local', name: 'Admin Geral', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@rel.local', name: 'Prof Ana', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'monitor@rel.local', name: 'Monitor', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'sec@rel.local', name: 'Secretaria', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
        { email: 'sec2@rel.local', name: 'Secretaria Outra', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: [OTHER_SCHOOL] },
        { email: 'coord@rel.local', name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
    ];
    const now = Date.now();
    db.memory.adminSessions = {
        [TOKENS.admin]: { email: 'admin@rel.local', createdAt: now, lastSeen: now },
        [TOKENS.professor]: { email: 'prof@rel.local', createdAt: now, lastSeen: now },
        [TOKENS.monitor]: { email: 'monitor@rel.local', createdAt: now, lastSeen: now },
        [TOKENS.secretaria]: { email: 'sec@rel.local', createdAt: now, lastSeen: now },
        [TOKENS.secretariaOutra]: { email: 'sec2@rel.local', createdAt: now, lastSeen: now },
        [TOKENS.coordenacao]: { email: 'coord@rel.local', createdAt: now, lastSeen: now },
    };
    db.memory.schools = [
        { id: SCHOOL, name: 'Escola dos Relatórios', info: { cidade: 'Recife' }, branding: {} },
        { id: OTHER_SCHOOL, name: 'Outra Escola', info: {}, branding: {} },
    ];
    db.memory.courses = [
        {
            id: COURSE,
            name: 'Informática',
            schoolId: SCHOOL,
            disciplinas: [{ id: 'RED', nome: 'Redes', cor: '' }, { id: 'PRG', nome: 'Programação', cor: '' }],
            structure: [
                { id: 'm1', name: 'Módulo 1', units: [
                    { key: 'u1', name: 'Introdução', apostilaKey: 'Apostila_U1', avaliacaoKey: 'Avaliacao_U1' },
                    { key: 'u2', name: 'Cabos', apostilaKey: 'Apostila_U2' },
                ] },
                { id: 'm2', name: 'Módulo 2', units: [
                    { key: 'u3', name: 'Lógica', apostilaKey: 'Apostila_U3', avaliacaoKey: 'Avaliacao_U3' },
                ] },
            ],
        },
        { id: OTHER_COURSE, name: 'Outro curso', schoolId: OTHER_SCHOOL, disciplinas: [{ id: 'RED', nome: 'Redes', cor: '' }], structure: [] },
    ];
    db.memory.classes = [
        { name: '1A', courseId: COURSE, period: 'Manhã', releasedItems: { Apostila_U1: true, Gabarito_Avaliacao_U1: true } },
        { name: '1B', courseId: COURSE, period: 'Tarde' },
        // Turma com o mesmo nome em outro curso: nada dela entra nos relatórios de COURSE.
        { name: '1A', courseId: OTHER_COURSE, period: 'Noite' },
    ];
    db.memory.students = [
        { id: 'alu_000000000000000a', name: 'Ana Souza', email: 'ana@rel.local', matricula: 'M-001', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], lastLoginAt: day(1) },
        { id: 'alu_000000000000000b', name: 'Bruno Lima', email: 'bruno@rel.local', matricula: 'M-002', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] },
        { id: 'alu_000000000000000c', name: 'Carla Dias', email: 'carla@rel.local', matricula: 'M-003', status: 'Inativo', classes: [{ name: '1A', courseId: COURSE }], lastLoginAt: day(40) },
        { id: 'alu_000000000000000d', name: 'Davi Reis', email: 'davi@rel.local', matricula: 'M-004', status: 'Ativo', classes: [{ name: '1B', courseId: COURSE }], lastLoginAt: day(20) },
        { id: 'alu_00000000000000ab', name: 'Sem Email Silva', email: PLACEHOLDER, matricula: 'M-005', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], lastLoginAt: day(9) },
        { id: 'alu_000000000000000e', name: '=HYPERLINK("http://x")', email: 'hack@rel.local', matricula: 'M-006', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }], lastLoginAt: day(0) },
        { id: 'alu_000000000000000f', name: 'Eva Outra', email: 'eva@rel.local', matricula: 'M-007', status: 'Ativo', classes: [{ name: '1A', courseId: OTHER_COURSE }] },
    ];
    db.memory.progress = { 'ana@rel.local': { Apostila_U1: ['p1'], Apostila_U2: true }, 'bruno@rel.local': { Apostila_U3: [] } };
    db.memory.attendance = [
        attendance('ana@rel.local', '2026-03-02', [['RED', 'presente'], ['RED', 'presente'], ['PRG', 'falta']]),
        attendance('ana@rel.local', '2026-03-03', [['RED', 'falta'], ['PRG', 'presente']]),
        attendance('ana@rel.local', '2026-04-06', [['RED', 'presente'], ['', 'presente']]),
        attendance('ana@rel.local', '2026-04-07', [['PRG', 'justificada']], { justificativa: { tipo: 'atestado', abonado: true } }),
        attendance('bruno@rel.local', '2026-03-02', [['RED', 'falta'], ['RED', 'falta'], ['PRG', 'presente']]),
        attendance('bruno@rel.local', '2026-03-03', [['RED', 'falta'], ['PRG', 'presente']]),
        // Mesmo nome de turma, outro curso: não conta para a Ana de COURSE.
        attendance('ana@rel.local', '2026-03-04', [['RED', 'falta'], ['RED', 'falta']], { courseId: OTHER_COURSE }),
        attendance('davi@rel.local', '2026-03-02', [['RED', 'presente']], { studentClass: '1B' }),
    ];
    db.memory.submissions = [];
    db.memory.evaluations = {};
    db.memory.examApplications = [];
    db.memory.classGroups = [];
    db.memory.auditLogs = [];
    db.memory.sessions = {};
    db.memory.moduleAccess = [];
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-RELATORIO-001] catálogo: os relatórios da primeira leva para quem tem reports.view, com filtros e formatos; o Professor auxiliar fica de fora', async () => {
    const res = await as('admin', '/api/admin/reports');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // Os boletins da turma (B14) vêm no fim do catálogo, só para imprimir. 'Entregas
    // pendentes' (C23, utils/assignmentReports.js) e 'Responsáveis a avisar' (B20,
    // utils/guardianNotice.js) entram pelo próprio módulo, depois da primeira leva.
    assert.deepEqual(res.body.relatorios.map(item => item.id), [...FIRST_WAVE_IDS, 'entregas-pendentes', 'responsaveis-a-avisar', 'report-cards']);
    const freq = res.body.relatorios.find(item => item.id === 'frequencia-turma');
    assert.equal(freq.titulo, 'Frequência por disciplina e período');
    assert.deepEqual(freq.obrigatorios, ['curso']);
    assert.ok(freq.filtros.includes('periodo') && freq.filtros.includes('disciplina') && freq.filtros.includes('grupo'));
    assert.deepEqual(freq.formatos, ['tela', 'csv', 'xlsx', 'imprimir']);
    assert.deepEqual(res.body.relatorios.find(item => item.id === 'notas-turma').obrigatorios, ['curso', 'turma']);
    assert.equal(res.body.limites.exportMax, 5000);

    // 'Entregas pendentes' pede também page.assignments: a Secretaria, que não vê Tarefas,
    // não recebe.
    for (const who of ['professor', 'secretaria', 'coordenacao']) {
        const list = await as(who, '/api/admin/reports');
        assert.equal(list.status, 200, who);
        const esperado = who === 'secretaria'
            ? [...FIRST_WAVE_IDS, 'responsaveis-a-avisar', 'report-cards']
            : [...FIRST_WAVE_IDS, 'entregas-pendentes', 'responsaveis-a-avisar', 'report-cards'];
        assert.deepEqual(list.body.relatorios.map(item => item.id), esperado, who);
    }
    // "Registros administrativos" (D7 do P4) é um atalho da tela para a Auditoria, só do
    // administrador (B14, RelatoriosPage.jsx): não é relatório do motor, nunca vem no
    // catálogo (nem para o administrador) e o id é reservado no registro.
    for (const who of ['admin', 'professor', 'secretaria', 'coordenacao']) {
        const list = (await as(who, '/api/admin/reports')).body.relatorios.map(item => item.id);
        assert.equal(list.includes('registros-administrativos'), false, who);
    }
    assert.equal((await as('professor', '/api/admin/reports/registros-administrativos')).status, 404);
    // Professor auxiliar: sem reports.view (o papel não lê nota).
    assert.equal((await as('monitor', '/api/admin/reports')).status, 403);
    assert.equal((await as('monitor', `/api/admin/reports/lista-alunos?${base}`)).status, 403);
});

test('[UC-RELATORIO-001] permissão própria do relatório: o que pede audit.view só aparece e só roda para o administrador', async () => {
    if (!reports.findReport('teste-so-auditoria')) {
        reports.registerReport({
            id: 'teste-so-auditoria',
            titulo: 'Só com auditoria',
            permissao: 'audit.view',
            filtros: { curso: 'opcional' },
            build: () => ({ colunas: [{ id: 'a', rotulo: 'A', tipo: 'texto' }], linhas: [{ a: 'x' }] }),
        });
    }
    const adminList = (await as('admin', '/api/admin/reports')).body.relatorios.map(item => item.id);
    assert.ok(adminList.includes('teste-so-auditoria'));
    const profList = (await as('professor', '/api/admin/reports')).body.relatorios.map(item => item.id);
    assert.equal(profList.includes('teste-so-auditoria'), false);
    const denied = await as('professor', '/api/admin/reports/teste-so-auditoria');
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 'report_forbidden');
    assert.equal((await as('admin', '/api/admin/reports/teste-so-auditoria')).status, 200);
    // Registro: id inválido, repetido, reservado e filtro desconhecido são recusados.
    assert.throws(() => reports.registerReport({ id: 'Com Espaço', titulo: 'x', build() {} }), /id inválido/);
    assert.throws(() => reports.registerReport({ id: 'lista-alunos', titulo: 'x', build() {} }), /já existe/);
    assert.throws(() => reports.registerReport({ id: 'report-cards', titulo: 'x', build() {} }), /reservado/);
    assert.throws(() => reports.registerReport({ id: 'novo-x', titulo: 'x', filtros: { escola: 'opcional' }, build() {} }), /filtro desconhecido/);
});

test('[UC-RELATORIO-001] cartão do celular: a coluna pode trazer cartao (1 a 99), que vai à tela; valor inválido some e a tabela, o CSV e o XLSX não mudam', async () => {
    if (!reports.findReport('teste-cartao')) {
        reports.registerReport({
            id: 'teste-cartao',
            titulo: 'Ordem do cartão',
            filtros: { curso: 'opcional' },
            build: () => ({
                colunas: [
                    { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
                    { id: 'a', rotulo: 'A', tipo: 'texto' },
                    { id: 'b', rotulo: 'B', tipo: 'numero', cartao: 2 },
                    { id: 'c', rotulo: 'C', tipo: 'numero', cartao: 1 },
                    { id: 'd', rotulo: 'D', tipo: 'texto', cartao: 0 },
                    { id: 'e', rotulo: 'E', tipo: 'texto', cartao: '1' },
                    { id: 'f', rotulo: 'F', tipo: 'texto', cartao: 2.5 },
                    { id: 'g', rotulo: 'G', tipo: 'texto', cartao: 100 },
                ],
                linhas: [{ aluno: 'Ana', a: 'x', b: 1, c: 2, d: 'd', e: 'e', f: 'f', g: 'g' }],
            }),
        });
    }
    const res = await as('admin', '/api/admin/reports/teste-cartao');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.relatorio.colunas, [
        { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
        { id: 'a', rotulo: 'A', tipo: 'texto' },
        { id: 'b', rotulo: 'B', tipo: 'numero', cartao: 2 },
        { id: 'c', rotulo: 'C', tipo: 'numero', cartao: 1 },
        { id: 'd', rotulo: 'D', tipo: 'texto' },
        { id: 'e', rotulo: 'E', tipo: 'texto' },
        { id: 'f', rotulo: 'F', tipo: 'texto' },
        { id: 'g', rotulo: 'G', tipo: 'texto' },
    ]);
    // A ordem das colunas na planilha continua a do relatório.
    const csv = await as('admin', '/api/admin/reports/teste-cartao?format=csv');
    assert.equal(csv.status, 200);
    assert.equal(csv.text.replace(/^\uFEFF/, '').split(/\r?\n/)[0], 'Aluno;A;B;C;D;E;F;G');
    // Os relatórios da primeira leva não declaram cartao: a tela deles fica igual.
    for (const id of FIRST_WAVE_IDS) {
        const one = await as('admin', `/api/admin/reports/${id}?${base}`);
        if (one.status !== 200) continue;
        assert.ok(one.body.relatorio.colunas.every(column => !('cartao' in column)), id);
    }
});

test('[UC-RELATORIO-001] filtros validados em português: curso obrigatório, turma de outro curso, período ao contrário, mais de 400 dias, data que não existe, dias, página e formato', async () => {
    const cases = [
        ['/api/admin/reports/lista-alunos', 400, 'courseId', /Escolha o curso/],
        [`/api/admin/reports/notas-turma?courseId=${COURSE}`, 400, 'studentClass', /Escolha a turma/],
        [`/api/admin/reports/lista-alunos?courseId=${COURSE}&studentClass=9Z`, 404, 'studentClass', /Turma não encontrada/],
        ['/api/admin/reports/lista-alunos?courseId=nao_existe', 404, 'courseId', /Curso não encontrado/],
        [`/api/admin/reports/frequencia-turma?${base}&from=2026-05-01&to=2026-04-01`, 400, 'to', /antes da data inicial/],
        [`/api/admin/reports/frequencia-turma?${base}&from=2025-01-01&to=2026-03-01`, 400, 'to', /no máximo 400 dias/],
        [`/api/admin/reports/frequencia-turma?${base}&from=2026-02-30`, 400, 'from', /Data inicial inválida/],
        [`/api/admin/reports/frequencia-turma?${base}&from=01/03/2026`, 400, 'from', /data inicial/],
        [`/api/admin/reports/sem-acesso?${base}&dias=0`, 400, 'dias', /entre 1 e 365/],
        [`/api/admin/reports/sem-acesso?${base}&dias=abc`, 400, 'dias', /formato inválido/],
        [`/api/admin/reports/lista-alunos?${base}&limit=501`, 400, 'limit', /entre 1 e 500/],
        [`/api/admin/reports/lista-alunos?${base}&format=pdf`, 400, 'format', /valor não permitido/],
        [`/api/admin/reports/frequencia-turma?${base}&disciplinaId=XYZ`, 404, 'disciplinaId', /Disciplina não encontrada/],
        [`/api/admin/reports/lista-alunos?${base}&groupId=grp_nao_existe`, 404, 'groupId', /Grupo não encontrado/],
        [`/api/admin/reports/frequencia-turma?${base}&studentId=alu_ffffffffffffffff`, 404, 'studentId', /Aluno não encontrado/],
    ];
    for (const [url, status, field, message] of cases) {
        const res = await as('admin', url);
        assert.equal(res.status, status, `${url}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.success, false, url);
        assert.equal(res.body.field, field, url);
        assert.match(res.body.error, message, url);
    }
    const unknown = await as('admin', `/api/admin/reports/nao-existe?${base}`);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.code, 'report_not_found');
    // Período exatamente de 400 dias passa; sem datas, o mês de hoje.
    const limit = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2025-03-01&to=2026-04-04`);
    assert.equal(limit.status, 200, JSON.stringify(limit.body));
    const hoje = settingsUtil.today();
    const month = await as('admin', `/api/admin/reports/frequencia-turma?${base}`);
    assert.equal(month.body.relatorio.filtros.from, `${hoje.slice(0, 7)}-01`);
    assert.ok(month.body.relatorio.filtros.to.startsWith(hoje.slice(0, 7)));
    // Só a data inicial: até hoje; se ela é depois de hoje, até o fim do mês dela.
    const onlyFrom = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=${diasDeHoje(-30)}`);
    assert.equal(onlyFrom.status, 200, JSON.stringify(onlyFrom.body));
    assert.equal(onlyFrom.body.relatorio.filtros.to, hoje);
    const [ano, mes] = hoje.split('-').map(Number);
    const futura = new Date(Date.UTC(ano, mes + 1, 10)).toISOString().slice(0, 10);
    const fimDoMes = new Date(Date.UTC(ano, mes + 2, 0)).toISOString().slice(0, 10);
    const onlyFutureFrom = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=${futura}`);
    assert.equal(onlyFutureFrom.status, 200, JSON.stringify(onlyFutureFrom.body));
    assert.deepEqual([onlyFutureFrom.body.relatorio.filtros.from, onlyFutureFrom.body.relatorio.filtros.to], [futura, fimDoMes]);
});

test('[UC-RELATORIO-001] escopo: o professor só tira relatório das turmas dele; a Secretaria só das escolas dela; a Coordenação lê e baixa', async () => {
    const other = await as('professor', `/api/admin/reports/lista-alunos?courseId=${COURSE}&studentClass=1B`);
    assert.equal(other.status, 403);
    // Sem turma: só as turmas do curso que a conta vê.
    const own = await as('professor', `/api/admin/reports/lista-alunos?courseId=${COURSE}`);
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.deepEqual([...new Set(own.body.relatorio.linhas.map(row => row.turma))], ['1A']);
    const all = await as('admin', `/api/admin/reports/lista-alunos?courseId=${COURSE}`);
    assert.deepEqual([...new Set(all.body.relatorio.linhas.map(row => row.turma))], ['1A', '1B']);
    assert.equal(all.body.relatorio.linhas.some(row => row.aluno === 'Eva Outra'), false, 'turma homônima de outro curso fica fora');

    const davi = await as('professor', `/api/admin/reports/frequencia-turma?courseId=${COURSE}&studentId=alu_000000000000000d&from=2026-03-01&to=2026-03-31`);
    assert.equal(davi.status, 403, 'aluno de outra turma');
    assert.equal((await as('secretaria', `/api/admin/reports/lista-alunos?${base}`)).status, 200);
    assert.equal((await as('secretariaOutra', `/api/admin/reports/lista-alunos?${base}`)).status, 403);
    assert.equal((await as('secretariaOutra', `/api/admin/reports/lista-alunos?courseId=${OTHER_COURSE}`)).status, 200);
    const coordCsv = await as('coordenacao', `/api/admin/reports/lista-alunos?${base}&format=csv`);
    assert.equal(coordCsv.status, 200);
    assert.match(coordCsv.headers['content-type'], /text\/csv/);
});

test('[UC-RELATORIO-001] lista de alunos com assinatura, situação e grupo; tela paginada; CSV e XLSX com o cabeçalho da tela', async () => {
    const res = await as('admin', `/api/admin/reports/lista-alunos?${base}`);
    assert.equal(res.status, 200);
    const relatorio = res.body.relatorio;
    assert.deepEqual(relatorio.colunas.map(column => column.rotulo), ['Turma', 'Aluno', 'Matrícula', 'E-mail', 'Situação', 'Assinatura']);
    assert.deepEqual(relatorio.linhas.map(row => row.aluno), ['=HYPERLINK("http://x")', 'Ana Souza', 'Bruno Lima', 'Sem Email Silva']);
    assert.equal(relatorio.linhas.find(row => row.aluno === 'Sem Email Silva').email, 'sem e-mail');
    assert.ok(relatorio.avisos.some(text => /1 aluno com cadastro encerrado ficou de fora/.test(text)));
    assert.deepEqual(relatorio.filtrosAplicados.map(item => item.rotulo), ['Curso', 'Turma', 'Situação']);
    assert.equal(relatorio.resumo.alunos, 4);

    const todos = await as('admin', `/api/admin/reports/lista-alunos?${base}&situacao=todos`);
    assert.ok(todos.body.relatorio.linhas.some(row => row.aluno === 'Carla Dias' && row.situacao === 'Inativo'));

    const page = await as('admin', `/api/admin/reports/lista-alunos?${base}&offset=1&limit=2`);
    assert.equal(page.body.relatorio.total, 4);
    assert.deepEqual(page.body.relatorio.linhas.map(row => row.aluno), ['Ana Souza', 'Bruno Lima']);
    assert.equal(page.body.relatorio.offset, 1);
    assert.equal(page.body.relatorio.limit, 2);

    // Grupo da turma: só os membros matriculados e ativos (groupMemberEmails); a turma vem
    // do grupo; grupo de outra turma, 400.
    db.memory.classGroups = [
        { id: 'grp_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Equipe Azul', conjunto: 'Grupos', tipo: 'fixo', membros: [{ email: 'ana@rel.local' }, { email: 'carla@rel.local' }], criadoEm: Date.now(), atualizadoEm: Date.now() },
        { id: 'grp_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: '1B', nome: 'Tarde', conjunto: 'Grupos', tipo: 'fixo', membros: [{ email: 'davi@rel.local' }], criadoEm: Date.now(), atualizadoEm: Date.now() },
    ];
    const group = await as('admin', `/api/admin/reports/lista-alunos?courseId=${COURSE}&groupId=grp_1_aaaaaa`);
    assert.equal(group.status, 200, JSON.stringify(group.body));
    assert.deepEqual(group.body.relatorio.linhas.map(row => row.aluno), ['Ana Souza']);
    assert.equal(group.body.relatorio.filtros.studentClass, '1A');
    const wrong = await as('admin', `/api/admin/reports/lista-alunos?${base}&groupId=grp_2_bbbbbb`);
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.field, 'groupId');
    assert.equal((await as('professor', `/api/admin/reports/lista-alunos?courseId=${COURSE}&groupId=grp_2_bbbbbb`)).status, 403);

    const csv = await as('admin', `/api/admin/reports/lista-alunos?${base}&format=csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-disposition'], /attachment; filename="relatorio_lista-alunos_Informatica_1A_\d{4}-\d{2}-\d{2}\.csv"/);
    const fromCsv = parseTabularFile(Buffer.from(csv.text, 'utf8'), { nomeArquivo: 'lista.csv' });
    assert.deepEqual(fromCsv.cabecalho, relatorio.colunas.map(column => column.rotulo));
    const xlsx = await as('admin', `/api/admin/reports/lista-alunos?${base}&format=xlsx`).buffer(true).parse(binaryParser);
    assert.equal(xlsx.status, 200);
    assert.equal(xlsx.headers['content-type'], XLSX_CONTENT_TYPE);
    const fromXlsx = parseTabularFile(xlsx.body, { nomeArquivo: 'lista.xlsx' });
    assert.equal(fromXlsx.planilha, 'Lista de alunos da turma');
    assert.deepEqual(fromXlsx.cabecalho, fromCsv.cabecalho);
    const unquote = value => (/^'[=+\-@]/.test(value) ? value.slice(1) : value);
    assert.deepEqual(fromXlsx.linhas.map(linha => linha.valores), fromCsv.linhas.map(linha => linha.valores.map(unquote)));
});

test('[UC-RELATORIO-002] frequência por disciplina e período bate com o boletim do aluno (mesmo motor) e respeita período, disciplina, curso e abono', async () => {
    const all = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2026-01-01&to=2026-12-31`);
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const anaRows = all.body.relatorio.linhas.filter(row => row.aluno === 'Ana Souza');
    const boletim = (await as('admin', `/api/admin/student/report?email=ana@rel.local&courseId=${COURSE}&studentClass=1A`)).body;
    const fromReport = Object.fromEntries(anaRows.map(row => [row.disciplina, [row.aulas, row.presencas, row.faltas, row.frequencia]]));
    const fromBoletim = Object.fromEntries(boletim.attendance.disciplines.map(item => [item.name, [item.total, item.presentes, item.faltas, item.frequencia]]));
    assert.deepEqual(fromReport, fromBoletim);
    // A justificada abonada fica fora; a de outro curso também.
    assert.deepEqual(fromReport['Programação'], [2, 1, 1, 50]);
    assert.deepEqual(fromReport['Redes'], [4, 3, 1, 75]);
    assert.deepEqual(fromReport['Sem disciplina'], [1, 1, 0, 100]);
    assert.ok(all.body.relatorio.avisos.some(text => /1 aula lançada sem disciplina/.test(text)));
    // O aviso do abono só aparece quando alguma aula abonada ficou de fora.
    // Conta aluno por aula, e o texto diz isso (não são aulas da turma).
    assert.ok(all.body.relatorio.avisos.includes('1 falta justificada e abonada (somando os alunos, uma por aula) não conta: a aula abonada fica fora das aulas e das faltas do aluno, como no boletim.'), JSON.stringify(all.body.relatorio.avisos));
    assert.ok(all.body.relatorio.avisos.some(text => /não têm aula lançada|não tem aula lançada/.test(text)), 'o aluno sem e-mail e o do nome estranho não têm aula');

    const march = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2026-03-01&to=2026-03-31&disciplinaId=red`);
    assert.deepEqual(march.body.relatorio.linhas.map(row => [row.aluno, row.disciplina, row.aulas, row.faltas, row.frequencia]), [
        ['Ana Souza', 'Redes', 3, 1, 67],
        ['Bruno Lima', 'Redes', 3, 3, 0],
    ]);
    assert.ok(!march.body.relatorio.avisos.some(text => /abonada/.test(text)), 'em março não há abono: sem o aviso');
    const aprilRed = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2026-04-01&to=2026-04-30&disciplinaId=RED`);
    assert.ok(!aprilRed.body.relatorio.avisos.some(text => /abonada/.test(text)), 'o abono de abril é de Programação: com Redes no filtro, sem o aviso');
    assert.deepEqual(march.body.relatorio.filtrosAplicados.find(item => item.id === 'periodo').valor, '01/03/2026 a 31/03/2026');
    // Aluno pelo id; CSV com o mesmo cabeçalho e vírgula.
    const csv = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2026-03-01&to=2026-03-31&studentId=alu_000000000000000a&format=csv`);
    assert.equal(csv.status, 200);
    assert.deepEqual(csv.text.replace(/^﻿/, '').trim().split('\r\n'), [
        'Turma;Aluno;Matrícula;Disciplina;Aulas;Presenças;Faltas;Frequência (%)',
        '1A;Ana Souza;M-001;Programação;2;1;1;50',
        '1A;Ana Souza;M-001;Redes;3;2;1;67',
    ]);
});

test('[UC-RELATORIO-002] abaixo da frequência: mínimo dos critérios do curso quando existem; senão o limiar de risco da turma; geral ou por disciplina', async () => {
    const period = '&from=2026-03-01&to=2026-04-30';
    const semCriterios = await as('admin', `/api/admin/reports/abaixo-frequencia?${base}${period}`);
    assert.equal(semCriterios.status, 200, JSON.stringify(semCriterios.body));
    // Ana: geral 5/7 = 71% (< 75); Bruno: 2/5 = 40%.
    assert.deepEqual(semCriterios.body.relatorio.linhas.map(row => [row.aluno, row.frequencia, row.limite, row.disciplinasAbaixo]), [
        ['Bruno Lima', 40, 75, 'Redes: 0%'],
        ['Ana Souza', 71, 75, 'Programação: 50%'],
    ]);
    assert.ok(semCriterios.body.relatorio.avisos.some(text => /limiar de risco da turma/.test(text)));

    db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE).attendanceConfig = { limiarRiscoPct: 60 };
    const limiar = await as('admin', `/api/admin/reports/abaixo-frequencia?${base}${period}`);
    assert.deepEqual(limiar.body.relatorio.linhas.map(row => [row.aluno, row.limite, row.disciplinasAbaixo]), [
        ['Bruno Lima', 60, 'Redes: 0%'],
        ['Ana Souza', 60, 'Programação: 50%'],
    ], 'Ana entra pela disciplina, não pela geral');

    db.memory.courses.find(course => course.id === COURSE).avaliacao = { ativo: true, mediaMinima: 6, frequenciaMinima: 40 };
    const criterios = await as('admin', `/api/admin/reports/abaixo-frequencia?${base}${period}`);
    // Mínimo de 40%: Bruno entra por Redes (0%), não pela geral (40%); Ana fica fora.
    assert.deepEqual(criterios.body.relatorio.linhas.map(row => [row.aluno, row.frequencia, row.limite, row.disciplinasAbaixo]), [['Bruno Lima', 40, 40, 'Redes: 0%']]);
    assert.ok(criterios.body.relatorio.avisos.some(text => /frequência mínima dos critérios do curso/.test(text)));
    assert.equal(criterios.body.relatorio.resumo.limite, 40);

    const red = await as('admin', `/api/admin/reports/abaixo-frequencia?${base}${period}&disciplinaId=RED`);
    assert.deepEqual(red.body.relatorio.linhas.map(row => [row.aluno, row.frequencia]), [['Bruno Lima', 0]]);
    assert.equal(red.body.relatorio.colunas.some(column => column.id === 'disciplinasAbaixo'), false);
});

test('[UC-RELATORIO-001] notas da turma: o mesmo quadro (e o mesmo CSV) de GET /api/admin/gradebook (FUN-06)', async () => {
    const submission = (id, email, name, examKey, score, published = true) => ({
        id, examKey, score, maxScore: 100, gradePublished: published, timestamp: '2026-03-10T10:00:00.000Z',
        student: { email, name, studentClass: '1A', courseId: COURSE }, studentClass: '1A', courseId: COURSE,
    });
    db.memory.evaluations = { Avaliacao_U1: { title: 'Prova de Introdução', questions: [] }, Avaliacao_U3: { title: 'Prova de Lógica', questions: [] } };
    db.memory.submissions = [
        submission('s1', 'ana@rel.local', 'Ana Souza', 'Avaliacao_U1', 75),
        submission('s2', 'ana@rel.local', 'Ana Souza', 'Avaliacao_U3', 90, false),
        submission('s3', 'bruno@rel.local', 'Bruno Lima', 'Avaliacao_U1', 40),
        submission('s4', PLACEHOLDER, 'Sem Email Silva', 'Avaliacao_U1', 100),
    ];
    const report = await as('admin', `/api/admin/reports/notas-turma?${base}&format=csv`);
    const gradebook = await as('admin', `/api/admin/gradebook?${base}&format=csv`);
    assert.equal(report.status, 200);
    assert.equal(gradebook.status, 200);
    assert.equal(report.text, gradebook.text, 'mesmo cabeçalho e mesmas linhas do CSV do quadro');
    assert.doesNotMatch(report.text, /sem-email\.invalid/);

    const json = await as('admin', `/api/admin/reports/notas-turma?${base}`);
    const ana = json.body.relatorio.linhas.find(row => row.aluno === 'Ana Souza');
    const colunas = json.body.relatorio.colunas;
    const notaIntro = colunas.find(column => column.rotulo === 'Prova de Introdução');
    assert.equal(notaIntro.tipo, 'nota');
    assert.equal(ana[notaIntro.id], 7.5);
    assert.ok(json.body.relatorio.avisos.some(text => /1 nota ainda não foi publicada/.test(text)));
    // Como o Quadro de notas, o cadastro encerrado (Carla, Inativo) continua, e o aviso conta.
    assert.ok(json.body.relatorio.linhas.some(row => row.aluno === 'Carla Dias'));
    assert.ok(json.body.relatorio.avisos.includes('1 aluno com cadastro encerrado continua no quadro, com as notas que teve, como no Quadro de notas.'), JSON.stringify(json.body.relatorio.avisos));
    // Filtro por aluno e escopo do professor (o mesmo do quadro).
    const one = await as('professor', `/api/admin/reports/notas-turma?${base}&studentEmail=bruno@rel.local`);
    assert.equal(one.status, 200);
    assert.deepEqual(one.body.relatorio.linhas.map(row => row.aluno), ['Bruno Lima']);
    assert.ok(!one.body.relatorio.avisos.some(text => /cadastro encerrado/.test(text)), 'só o Bruno: sem o aviso');
    assert.equal((await as('professor', `/api/admin/reports/notas-turma?courseId=${COURSE}&studentClass=1B`)).status, 403);
});

test('[UC-RELATORIO-001] progresso da turma e sem acesso há N dias (quem nunca entrou primeiro; desligado fora)', async () => {
    const progress = await as('admin', `/api/admin/reports/progresso-turma?${base}`);
    assert.equal(progress.status, 200);
    const ana = progress.body.relatorio.linhas.find(row => row.aluno === 'Ana Souza');
    assert.deepEqual([ana.concluidas, ana.unidades, ana.progresso], [2, 3, 67]);
    assert.match(ana.ultimoAcesso, /^\d{4}-\d{2}-\d{2}$/);
    const bruno = progress.body.relatorio.linhas.find(row => row.aluno === 'Bruno Lima');
    assert.deepEqual([bruno.concluidas, bruno.progresso, bruno.ultimoAcesso], [0, 0, null]);

    const semAcesso = await as('admin', `/api/admin/reports/sem-acesso?${base}`);
    assert.equal(semAcesso.status, 200);
    assert.deepEqual(semAcesso.body.relatorio.linhas.map(row => [row.aluno, row.dias, row.observacao, row.email]), [
        ['Bruno Lima', null, 'Nunca entrou', 'bruno@rel.local'],
        ['Sem Email Silva', 9, '', 'sem e-mail'],
    ]);
    assert.equal(semAcesso.body.relatorio.resumo.dias, 7);
    const ten = await as('admin', `/api/admin/reports/sem-acesso?${base}&dias=10`);
    assert.deepEqual(ten.body.relatorio.linhas.map(row => row.aluno), ['Bruno Lima']);
    const course = await as('admin', `/api/admin/reports/sem-acesso?courseId=${COURSE}&dias=15`);
    assert.deepEqual(course.body.relatorio.linhas.map(row => [row.turma, row.aluno]), [['1A', 'Bruno Lima'], ['1B', 'Davi Reis']]);
    // CSV: data em DD/MM/AAAA e o "Nunca entrou".
    const csv = await as('admin', `/api/admin/reports/sem-acesso?${base}&format=csv`);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0], 'Turma;Aluno;Matrícula;E-mail;Último acesso;Dias sem acesso;Observação');
    assert.equal(lines[1], '1A;Bruno Lima;M-002;bruno@rel.local;;;Nunca entrou');
    assert.match(lines[2], /^1A;Sem Email Silva;M-005;sem e-mail;\d{2}\/\d{2}\/\d{4};9;$/);
});

test('[UC-RELATORIO-001] último acesso igual ao do Dashboard: apostila aberta e presença da sessão contam, não só o login', async () => {
    // Sem Email Silva fez login há 9 dias, mas abriu a apostila há 2 (sessão persistida da
    // fase 2: usa o portal sem fazer login de novo). Davi (1B) fez login há 20 dias e está
    // com o portal aberto agora (presença da sessão). Antes os dois saíam como "sem acesso".
    db.memory.moduleAccess = [
        { id: 'acc_1', studentEmail: PLACEHOLDER, moduleKey: 'Apostila_U1', timestamp: day(2) },
        { id: 'acc_old', studentEmail: PLACEHOLDER, moduleKey: 'Apostila_U1', timestamp: day(30) },
        // Outro aluno: não conta para ninguém da turma.
        { id: 'acc_eva', studentEmail: 'eva@rel.local', moduleKey: 'Apostila_U1', timestamp: day(0) },
    ];
    db.memory.sessions = { 'davi@rel.local': { lastSeen: Date.now() } };
    const semAcesso = await as('admin', `/api/admin/reports/sem-acesso?${base}`);
    assert.equal(semAcesso.status, 200);
    assert.deepEqual(semAcesso.body.relatorio.linhas.map(row => row.aluno), ['Bruno Lima']);
    const course = await as('admin', `/api/admin/reports/sem-acesso?courseId=${COURSE}&dias=15`);
    assert.deepEqual(course.body.relatorio.linhas.map(row => [row.turma, row.aluno]), [['1A', 'Bruno Lima']]);
    // Com 1 dia, a apostila de 2 dias atrás é o último acesso dela (não o login de 9).
    const one = await as('admin', `/api/admin/reports/sem-acesso?${base}&dias=1`);
    const semEmail = one.body.relatorio.linhas.find(row => row.aluno === 'Sem Email Silva');
    assert.equal(semEmail.dias, 2);
    const progress = await as('admin', `/api/admin/reports/progresso-turma?${base}`);
    assert.equal(progress.body.relatorio.linhas.find(row => row.aluno === 'Sem Email Silva').ultimoAcesso, semEmail.ultimoAcesso);
    const daviProgress = await as('admin', `/api/admin/reports/progresso-turma?courseId=${COURSE}&studentClass=1B`);
    assert.equal(daviProgress.body.relatorio.linhas[0].ultimoAcesso, settingsUtil.todayInTz());

    // O Dashboard (computeTrends) conta do mesmo jeito: só o Bruno está sem acesso há +14 dias.
    const ativos = db.memory.students.filter(student => student.status === 'Ativo'
        && student.classes.some(item => item.courseId === COURSE));
    const course1 = db.memory.courses.find(item => item.id === COURSE);
    const trends = computeTrends({ memory: db.memory, students: ativos, course: course1, now: Date.now() });
    assert.equal(trends.engajamento.semAcessoMais14d, course.body.relatorio.linhas.length);
});

test('[UC-RELATORIO-001] presença depois de religar: a sessão nasce de um login e dura no máximo a Sessão máxima, então o último acesso volta ao login dela (horas, nunca dias), igual no Dashboard', async () => {
    const { checkStudentSessionToken, createStudentSession, persistedSessionRows, restoreSessions, sessionAbsoluteTtlMs } = require('../../backend/utils/authSessions.js');
    const now = Date.now();
    const davi = db.memory.students.find(student => student.email === 'davi@rel.local');
    const trendsFor = () => computeTrends({
        memory: db.memory,
        students: db.memory.students.filter(student => student.classes.some(item => item.courseId === COURSE && item.name === '1B')),
        course: db.memory.courses.find(item => item.id === COURSE),
        now: Date.now(),
    });
    const report = async () => (await as('admin', `/api/admin/reports/sem-acesso?courseId=${COURSE}&studentClass=1B&dias=14`)).body.relatorio.linhas;

    // O cenário da revisão (login há 20 dias e presença de ontem) não existe: a sessão desse
    // login venceu na Sessão máxima (8 h no padrão, até 24 h), o pedido seguinte é recusado
    // (sem renovar a presença) e a retomada depois de religar a descarta.
    assert.ok(sessionAbsoluteTtlMs() <= 24 * 3600000);
    const stale = { students: db.memory.students, admins: [], sessions: {}, adminSessions: {} };
    const staleToken = createStudentSession(stale, 'davi@rel.local', { now: davi.lastLoginAt });
    assert.equal(checkStudentSessionToken(staleToken, now, { memory: stale }).reason, 'expired');
    const staleRestored = { students: db.memory.students, admins: [], sessions: {}, adminSessions: {} };
    assert.equal(restoreSessions(staleRestored, persistedSessionRows(stale), { now, downtimeMs: 60000 }).students, 0);

    // Sessão de verdade: login há 3 horas (grava lastLoginAt) e o portal em uso agora.
    davi.lastLoginAt = now - 3 * 3600000;
    const live = { students: db.memory.students, admins: [], sessions: {}, adminSessions: {} };
    createStudentSession(live, 'davi@rel.local', { now: davi.lastLoginAt });
    live.sessions['davi@rel.local'].lastSeen = now;
    db.memory.sessions = live.sessions;
    assert.deepEqual(await report(), []);
    assert.equal(trendsFor().engajamento.semAcessoMais14d, 0);
    const before = (await as('admin', `/api/admin/reports/progresso-turma?courseId=${COURSE}&studentClass=1B`)).body.relatorio.linhas[0].ultimoAcesso;

    // Religar: a sessão volta com lastSeen null e vale o login dela, que fica no máximo a
    // Sessão máxima antes do uso real: o aluno continua fora de "sem acesso", e relatório e
    // Dashboard continuam iguais.
    const restored = { students: db.memory.students, admins: [], sessions: {}, adminSessions: {} };
    assert.equal(restoreSessions(restored, persistedSessionRows(live), { now, downtimeMs: 60000 }).students, 1);
    assert.equal(restored.sessions['davi@rel.local'].lastSeen, null);
    db.memory.sessions = restored.sessions;
    assert.deepEqual(await report(), []);
    assert.equal(trendsFor().engajamento.semAcessoMais14d, 0);
    const after = (await as('admin', `/api/admin/reports/progresso-turma?courseId=${COURSE}&studentClass=1B`)).body.relatorio.linhas[0].ultimoAcesso;
    const dayMs = value => Date.parse(`${value}T00:00:00Z`);
    assert.ok(dayMs(before) - dayMs(after) <= 86400000, `${before} -> ${after}: no máximo um dia de calendário`);
});

test('[UC-RELATORIO-001] "sem acesso" igual no Dashboard e no relatório com todos os alunos da turma: desligado e anonimizado não contam em nenhum dos dois', async () => {
    // Carla (Inativo, último login há 40 dias) e um anonimizado estão na 1A. Antes o Dashboard
    // os contava como "sem acesso há +14 dias" e o relatório não.
    db.memory.students.push({ id: 'alu_0000000000000a0n', name: 'Aluno 0001', email: 'anon@rel.local', status: 'Anonimizado', anonymizedAt: '2026-01-01T00:00:00Z', classes: [{ name: '1A', courseId: COURSE }] });
    const all = db.memory.students.filter(student => student.classes.some(item => item.courseId === COURSE && item.name === '1A'));
    const trends = computeTrends({ memory: db.memory, students: all, course: db.memory.courses.find(item => item.id === COURSE), now: Date.now() });
    const res = await as('admin', `/api/admin/reports/sem-acesso?${base}&dias=14`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.relatorio.linhas.map(row => row.aluno), ['Bruno Lima']);
    assert.equal(trends.engajamento.semAcessoMais14d, res.body.relatorio.linhas.length);
    assert.equal(trends.engajamento.total, all.length);
});

test('[UC-RELATORIO-003] gabarito travado ao preparar uma nova aplicação da prova: content_hidden com o motivo e "Escondido" no relatório', async () => {
    const postAs = (url, body) => request(app).post(url).set('x-admin-session', TOKENS.admin).send(body);
    const turma = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE);
    turma.onlineExamConfigs = {};
    turma.examHistory = {};
    db.memory.evaluations = {
        Avaliacao_U3: {
            key: 'Avaliacao_U3',
            title: 'Prova de lógica',
            questions: ['A', 'B'].map((correct, index) => ({
                number: index + 1,
                text: `Questão ${index + 1}`,
                correctAnswer: correct,
                alternatives: ['A', 'B', 'C'].map(letter => ({ letter, text: `Alternativa ${letter}`, isCorrect: letter === correct })),
            })),
        },
    };
    // O professor libera o gabarito para a turma e, antes, para o Bruno.
    assert.equal((await postAs('/api/admin/release-item', { courseId: COURSE, studentClass: '1A', itemKey: 'Gabarito_Avaliacao_U3', released: true, studentEmail: 'bruno@rel.local' })).status, 200);
    assert.equal((await postAs('/api/admin/release-item', { courseId: COURSE, studentClass: '1A', itemKey: 'Gabarito_Avaliacao_U3', released: true })).status, 200);
    const history = await postAs('/api/admin/exam-history/add', {
        studentClass: '1A', courseId: COURSE, examKey: 'Avaliacao_U3', type: 'online', questionNumbers: [1, 2],
        printSnapshot: [{ version: 'A', questions: [1, 2].map(number => ({ originalNumber: number, text: `Questão ${number}`, alternatives: ['A', 'B', 'C'].map(letter => ({ letter, text: `Alternativa ${letter}` })) })) }],
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    });
    assert.equal(history.status, 200, JSON.stringify(history.body));
    const prepared = await postAs('/api/admin/exam-applications', {
        studentClass: '1A', courseId: COURSE, examKey: 'Avaliacao_U3', historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1 },
    });
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    assert.equal(prepared.body.answerKeyLocked, true);
    assert.equal(turma.releasedItems.Gabarito_Avaliacao_U3, false);
    assert.equal(turma.studentReleasedItems['bruno@rel.local'].Gabarito_Avaliacao_U3, false);
    const hidden = db.memory.auditLogs.filter(entry => entry.action === 'content_hidden');
    assert.deepEqual(hidden.map(entry => [entry.studentEmail || '', entry.field, entry.details.motivo, entry.actor]), [
        ['', 'Gabarito_Avaliacao_U3', 'nova_aplicacao', 'admin@rel.local'],
        ['bruno@rel.local', 'Gabarito_Avaliacao_U3', 'nova_aplicacao', 'admin@rel.local'],
    ]);

    const res = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const logica = res.body.relatorio.linhas.filter(row => row.item === 'Lógica' && row.tipo === 'Gabarito');
    // Do mais novo para o mais antigo (no mesmo instante, a ordem da auditoria): a trava
    // vem antes da liberação, então o último evento não fica "Liberado" com o gabarito
    // bloqueado.
    assert.deepEqual(logica.map(row => [row.acao, row.para]), [
        ['Escondido (nova aplicação da prova)', 'Bruno Lima'],
        ['Escondido (nova aplicação da prova)', 'Turma'],
        ['Liberado', 'Turma'],
        ['Liberado', 'Bruno Lima'],
    ]);

    // Preparar de novo com o gabarito já bloqueado não grava outra entrada.
    const again = await postAs('/api/admin/exam-applications', {
        studentClass: '1A', courseId: COURSE, examKey: 'Avaliacao_U3', historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1 },
    });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.equal(again.body.answerKeyLocked, false);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'content_hidden').length, 2);
});

// J3 (parte 2): a liberação por grupo (C19) com o relatório e a trava do gabarito (B13).
// Liberar para um grupo aparece "Para: Grupo <nome>" (antes saía "Turma") e não esconde o
// estado da turma; preparar uma nova aplicação tira a liberação do grupo e grava
// content_hidden com o grupo e o motivo (antes o último evento do grupo ficava "Liberado").
test('[UC-RELATORIO-003] gabarito liberado para um grupo: "Para" é o grupo, e a trava da nova aplicação grava "Escondido" para ele', async () => {
    const postAs = (url, body) => request(app).post(url).set('x-admin-session', TOKENS.admin).send(body);
    const turma = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE);
    turma.onlineExamConfigs = {};
    turma.examHistory = {};
    delete turma.groupReleasedItems;
    if (turma.releasedItems) turma.releasedItems.Gabarito_Avaliacao_U3 = false;
    if (turma.studentReleasedItems) Object.values(turma.studentReleasedItems).forEach(items => { if (items) delete items.Gabarito_Avaliacao_U3; });
    (db.memory.examApplications || []).forEach(app => { if (app.courseId === COURSE && app.studentClass === '1A') app.status = 'finished'; });
    db.memory.auditLogs = (db.memory.auditLogs || []).filter(entry => !['content_released', 'content_hidden'].includes(entry.action));
    db.memory.classGroups = [{
        id: 'grp_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Laboratório A', conjunto: 'Laboratório', tipo: 'manual',
        membros: [{ email: 'bruno@rel.local', studentId: null, adicionadoEm: 1, adicionadoPor: 'admin@rel.local' }], criadoEm: 1, atualizadoEm: 1,
    }];
    db.memory.evaluations = {
        Avaliacao_U3: {
            key: 'Avaliacao_U3',
            title: 'Prova de lógica',
            questions: ['A', 'B'].map((correct, index) => ({
                number: index + 1,
                text: `Questão ${index + 1}`,
                correctAnswer: correct,
                alternatives: ['A', 'B', 'C'].map(letter => ({ letter, text: `Alternativa ${letter}`, isCorrect: letter === correct })),
            })),
        },
    };
    const released = await postAs('/api/admin/release-item', { courseId: COURSE, studentClass: '1A', itemKey: 'Gabarito_Avaliacao_U3', released: true, groupId: 'grp_1_aaaaaa' });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    assert.equal(turma.groupReleasedItems.grp_1_aaaaaa.Gabarito_Avaliacao_U3, true);

    let res = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    let logica = res.body.relatorio.linhas.filter(row => row.item === 'Lógica' && row.tipo === 'Gabarito');
    assert.deepEqual(logica.map(row => [row.acao, row.para]), [['Liberado', 'Grupo Laboratório A']]);

    const history = await postAs('/api/admin/exam-history/add', {
        studentClass: '1A', courseId: COURSE, examKey: 'Avaliacao_U3', type: 'online', questionNumbers: [1, 2],
        printSnapshot: [{ version: 'A', questions: [1, 2].map(number => ({ originalNumber: number, text: `Questão ${number}`, alternatives: ['A', 'B', 'C'].map(letter => ({ letter, text: `Alternativa ${letter}` })) })) }],
        durationMinutes: 30, waitingRoomMinutes: 0, maxAttempts: 1,
    });
    assert.equal(history.status, 200, JSON.stringify(history.body));
    const prepared = await postAs('/api/admin/exam-applications', {
        studentClass: '1A', courseId: COURSE, examKey: 'Avaliacao_U3', historyId: history.body.entry.id,
        applicationOptions: { timerMode: 'per_attempt', waitingRoomMinutes: 0, maxAttempts: 1 },
    });
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    assert.equal(prepared.body.answerKeyLocked, true);
    assert.equal((turma.groupReleasedItems || {}).grp_1_aaaaaa, undefined);
    const hidden = db.memory.auditLogs.filter(entry => entry.action === 'content_hidden');
    assert.deepEqual(hidden.map(entry => [entry.studentEmail || '', entry.field, entry.details.motivo, entry.details.groupId, entry.details.para]), [
        ['', 'Gabarito_Avaliacao_U3', 'nova_aplicacao', 'grp_1_aaaaaa', 'grupo'],
    ]);
    assert.equal(hidden[0].category, 'content');

    res = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    logica = res.body.relatorio.linhas.filter(row => row.item === 'Lógica' && row.tipo === 'Gabarito');
    assert.deepEqual(logica.map(row => [row.acao, row.para]), [
        ['Escondido (nova aplicação da prova)', 'Grupo Laboratório A'],
        ['Liberado', 'Grupo Laboratório A'],
    ]);
    db.memory.classGroups = [];
});

test('[UC-RELATORIO-003] liberar e esconder material grava content_released / content_hidden só quando o estado muda, e o relatório mostra o histórico e o que veio de antes', async () => {
    const post = body => request(app).post('/api/admin/release-item').set('x-admin-session', TOKENS.admin).send({ courseId: COURSE, studentClass: '1A', ...body });
    const contentEntries = () => db.memory.auditLogs.filter(entry => ['content_released', 'content_hidden'].includes(entry.action));

    // Apostila liberada por padrão (sem registro): liberar não muda nada; esconder, muda.
    assert.equal((await post({ itemKey: 'Apostila_U2', released: true })).status, 200);
    assert.equal(contentEntries().length, 0);
    assert.equal((await post({ itemKey: 'Apostila_U2', released: false })).status, 200);
    assert.equal((await post({ itemKey: 'Apostila_U2', released: false })).status, 200);
    let entries = contentEntries();
    assert.equal(entries.length, 1, 'esconder duas vezes grava uma entrada');
    assert.equal(entries[0].action, 'content_hidden');
    assert.equal(entries[0].category, 'content');
    assert.equal(entries[0].courseId, COURSE);
    assert.equal(entries[0].studentClass, '1A');
    assert.equal(entries[0].actor, 'admin@rel.local');
    assert.deepEqual([entries[0].field, entries[0].oldValue, entries[0].newValue], ['Apostila_U2', 'Liberado', 'Bloqueado']);
    assert.deepEqual(entries[0].details, { itemKey: 'Apostila_U2', titulo: 'Cabos', tipo: 'Apostila', para: 'turma' });

    // Gabarito para um aluno só: content_released com o aluno.
    assert.equal((await post({ itemKey: 'Gabarito_Avaliacao_U3', released: true, studentEmail: 'Bruno@rel.local' })).status, 200);
    entries = contentEntries();
    assert.equal(entries.length, 2);
    assert.equal(entries[1].action, 'content_released');
    assert.equal(entries[1].studentEmail, 'bruno@rel.local');
    assert.equal(entries[1].details.para, 'aluno');
    assert.equal(entries[1].details.tipo, 'Gabarito');
    assert.ok(ACTION_LABELS.content_released && ACTION_LABELS.content_hidden);
    assert.equal(inferAuditCategory('content_hidden'), 'content');

    // A liberação pelo agendamento (content_release_auto) entra também.
    db.memory.auditLogs.push({ id: 'audit_content_auto', action: 'content_release_auto', category: 'content', actor: 'sistema', timestamp: Date.now(), courseId: COURSE, studentClass: '1A', field: 'Apostila_U3', details: { itemKey: 'Apostila_U3' } });
    // Evento antigo, fora do período pedido.
    db.memory.auditLogs.push({ id: 'audit_content_old', action: 'content_hidden', category: 'content', actor: 'prof@rel.local', timestamp: Date.parse('2025-06-01T12:00:00Z'), courseId: COURSE, studentClass: '1A', field: 'Apostila_U3', details: { itemKey: 'Apostila_U3' } });
    // De outra turma: não entra.
    db.memory.auditLogs.push({ id: 'audit_content_1b', action: 'content_hidden', category: 'content', actor: 'admin@rel.local', timestamp: Date.now(), courseId: COURSE, studentClass: '1B', field: 'Apostila_U1', details: { itemKey: 'Apostila_U1' } });

    const res = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = res.body.relatorio.linhas;
    const dated = rows.filter(row => row.quando);
    assert.deepEqual(dated.map(row => [row.item, row.tipo, row.acao, row.para, row.por]).sort(), [
        ['Cabos', 'Apostila', 'Escondido', 'Turma', 'Admin Geral'],
        ['Lógica', 'Apostila', 'Liberado pelo agendamento', 'Turma', 'Agendamento'],
        ['Lógica', 'Gabarito', 'Liberado', 'Bruno Lima', 'Admin Geral'],
    ]);
    assert.ok(dated.every(row => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(row.quando)));
    // Sem data: o gabarito da Introdução foi liberado antes do histórico; a apostila dela
    // também; a Lógica tem histórico (antigo), então não aparece como "antes".
    const undated = rows.filter(row => !row.quando).map(row => [row.item, row.tipo, row.acao]);
    assert.deepEqual(undated, [
        ['Introdução', 'Apostila', 'Liberado antes do histórico'],
        ['Introdução', 'Gabarito', 'Liberado antes do histórico'],
    ]);
    assert.ok(res.body.relatorio.avisos.some(text => /antes desta atualização/.test(text)));
    assert.equal(res.body.relatorio.resumo.eventos, 3);

    // Linha de antes do histórico fica só com o estado de hoje (D8 do P4), mesmo quando a
    // turma guardou a última mudança do interruptor (releaseMeta, do 281029f, que era
    // regravado a cada clique): nem data, nem autor, nem vazamento para fora do período.
    const turma1A = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE);
    turma1A.releaseMeta = {
        Apostila_U1: { by: 'Prof Ana', at: '2026-02-10T13:05:00.000Z', released: true },
        Gabarito_Avaliacao_U1: { by: 'admin@rel.local', at: '2026-02-11T13:05:00.000Z', released: true },
    };
    for (const query of ['', '&from=2026-01-01&to=2026-01-31']) {
        const withMeta = await as('admin', `/api/admin/reports/liberacoes?${base}${query}`);
        assert.deepEqual(withMeta.body.relatorio.linhas.filter(row => row.acao === 'Liberado antes do histórico').map(row => [row.item, row.tipo, row.quando, row.por]), [
            ['Introdução', 'Apostila', null, ''],
            ['Introdução', 'Gabarito', null, ''],
        ]);
        assert.ok(!withMeta.body.relatorio.avisos.some(text => /quem fez/.test(text)), JSON.stringify(withMeta.body.relatorio.avisos));
    }
    delete turma1A.releaseMeta;

    // Período antigo: só o evento de 2025 (e o estado de hoje sem data).
    const old = await as('admin', `/api/admin/reports/liberacoes?${base}&from=2025-05-01&to=2025-06-30`);
    assert.deepEqual(old.body.relatorio.linhas.filter(row => row.quando).map(row => [row.item, row.acao, row.por]), [['Lógica', 'Escondido', 'Prof Ana']]);
    // Apostila sem registro nenhum: liberada por padrão.
    const turma = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE);
    turma.releasedItems = {};
    turma.studentReleasedItems = {};
    db.memory.auditLogs = [];
    const fresh = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    assert.deepEqual(fresh.body.relatorio.linhas.map(row => [row.item, row.tipo, row.acao]), [
        ['Introdução', 'Apostila', 'Liberado (padrão do curso)'],
        ['Cabos', 'Apostila', 'Liberado (padrão do curso)'],
        ['Lógica', 'Apostila', 'Liberado (padrão do curso)'],
    ]);
    // CSV com data e hora em DD/MM/AAAA HH:MM.
    assert.equal((await post({ itemKey: 'Gabarito_Avaliacao_U1', released: true })).status, 200);
    const csv = await as('admin', `/api/admin/reports/liberacoes?${base}&format=csv`);
    assert.match(csv.text, /\r\n\d{2}\/\d{2}\/\d{4} \d{2}:\d{2};Introdução;Gabarito;Liberado;Turma;Admin Geral\r\n/);
});

test('[UC-RELATORIO-003] turma criada depois desta atualização (Nova turma, Duplicar curso, pacote) não tem "antes do histórico": o que ela recebeu ao nascer aparece com o nome certo', async () => {
    const postAs = (url, body) => request(app).post(url).set('x-admin-session', TOKENS.admin).send(body);
    // Nova turma: as apostilas nascem liberadas (releasedItems true), sem auditoria.
    const created = await postAs('/api/admin/class/create', { name: '3c', period: 'Noite', courseId: COURSE });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const turma3C = db.memory.classes.find(cls => cls.name === '3C' && cls.courseId === COURSE);
    assert.equal(turma3C.releaseBaseline.origem, 'turma_nova');
    assert.deepEqual(turma3C.releasedItems, { Apostila_U1: true, Apostila_U2: true, Avaliacao_U1: false, Gabarito_Avaliacao_U1: false, Apostila_U3: true, Avaliacao_U3: false, Gabarito_Avaliacao_U3: false });
    const res = await as('admin', `/api/admin/reports/liberacoes?courseId=${COURSE}&studentClass=3C`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.relatorio.linhas.map(row => [row.item, row.tipo, row.acao, row.quando, row.por]), [
        ['Introdução', 'Apostila', 'Liberado ao criar a turma (padrão do curso)', null, ''],
        ['Cabos', 'Apostila', 'Liberado ao criar a turma (padrão do curso)', null, ''],
        ['Lógica', 'Apostila', 'Liberado ao criar a turma (padrão do curso)', null, ''],
    ]);
    const avisos = res.body.relatorio.avisos;
    assert.ok(!avisos.some(text => /antes desta atualização/.test(text)), JSON.stringify(avisos));
    assert.ok(avisos.some(text => /^A turma foi criada em \d{2}\/\d{2}\/\d{4}: /.test(text)), JSON.stringify(avisos));
    assert.ok(!res.body.relatorio.linhas.some(row => row.acao === 'Liberado antes do histórico'));

    // Esconder e liberar de novo vira histórico; o resto continua como veio da criação.
    assert.equal((await postAs('/api/admin/release-item', { courseId: COURSE, studentClass: '3C', itemKey: 'Apostila_U2', released: false })).status, 200);
    assert.equal((await postAs('/api/admin/release-item', { courseId: COURSE, studentClass: '3C', itemKey: 'Gabarito_Avaliacao_U3', released: true })).status, 200);
    const later = await as('admin', `/api/admin/reports/liberacoes?courseId=${COURSE}&studentClass=3C`);
    assert.deepEqual(later.body.relatorio.linhas.map(row => [row.item, row.tipo, row.acao, row.quando === null]).sort(), [
        ['Cabos', 'Apostila', 'Escondido', false],
        ['Introdução', 'Apostila', 'Liberado ao criar a turma (padrão do curso)', true],
        ['Lógica', 'Apostila', 'Liberado ao criar a turma (padrão do curso)', true],
        ['Lógica', 'Gabarito', 'Liberado', false],
    ]);

    // Duplicar curso: a cópia traz as liberações da apostila da turma de origem (1A, de antes
    // desta atualização), mas na turma nova elas não são "antes do histórico". O gabarito
    // nasce bloqueado (a prova do curso novo não foi aplicada) e a liberação da Ana na 1A
    // não vem (a cópia nasce sem alunos): matriculada na cópia, ela não vê o gabarito.
    const origin1A = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE);
    origin1A.studentReleasedItems = { 'ana@rel.local': { Gabarito_Avaliacao_U3: true, Apostila_U2: true } };
    const cloned = await postAs(`/api/admin/courses/${COURSE}/clone`, { newId: 'INFO2', newName: 'Informática 2' });
    assert.equal(cloned.status, 200, JSON.stringify(cloned.body));
    const copy1A = db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === 'INFO2');
    assert.equal(copy1A.releaseBaseline.origem, 'copia');
    assert.equal(db.memory.classes.find(cls => cls.name === '1A' && cls.courseId === COURSE).releaseBaseline, undefined, 'a origem continua sem a marca');
    const copyReport = await as('admin', '/api/admin/reports/liberacoes?courseId=INFO2&studentClass=1A');
    assert.equal(copyReport.status, 200, JSON.stringify(copyReport.body));
    assert.deepEqual(copyReport.body.relatorio.linhas.map(row => [row.tipo, row.acao, row.para]), [
        ['Apostila', 'Liberado na turma de origem (curso duplicado)', 'Turma'],
        ['Apostila', 'Liberado (padrão do curso)', 'Turma'],
        ['Apostila', 'Liberado (padrão do curso)', 'Turma'],
    ]);
    assert.equal(origin1A.releasedItems.Gabarito_Avaliacao_U1, true, 'a origem continua com o gabarito liberado');
    assert.equal(copy1A.releasedItems.Gabarito_Avaliacao_U1_INFO2, false);
    assert.deepEqual(copy1A.studentReleasedItems, {});
    const anaNaCopia = getReleasedItemsForClass(copy1A, 'ana@rel.local');
    assert.equal(anaNaCopia.Gabarito_Avaliacao_U1_INFO2, false);
    assert.equal(anaNaCopia.Gabarito_Avaliacao_U3_INFO2, false);
    delete origin1A.studentReleasedItems;
    assert.ok(copyReport.body.relatorio.avisos.some(text => /^A turma nasceu em \d{2}\/\d{2}\/\d{4} ao duplicar o curso/.test(text)), JSON.stringify(copyReport.body.relatorio.avisos));
    assert.ok(!copyReport.body.relatorio.avisos.some(text => /antes desta atualização/.test(text)));

    // A turma de antes desta atualização (sem a marca) continua igual.
    const old = await as('admin', `/api/admin/reports/liberacoes?${base}`);
    assert.deepEqual(old.body.relatorio.linhas.map(row => row.acao), ['Liberado antes do histórico', 'Liberado antes do histórico', 'Liberado (padrão do curso)', 'Liberado (padrão do curso)']);
    // Marca estragada conta como turma antiga (nada quebra).
    turma3C.releaseBaseline = { at: 'ontem', origem: 'turma_nova' };
    const broken = await as('admin', `/api/admin/reports/liberacoes?courseId=${COURSE}&studentClass=3C`);
    assert.equal(broken.status, 200);
    assert.ok(broken.body.relatorio.linhas.some(row => row.acao === 'Liberado antes do histórico'));
});

test('[UC-RELATORIO-005] baixar e imprimir ficam na auditoria (sem as linhas, sem e-mail nos detalhes); a tela não grava; fórmula neutralizada e sem e-mail interno', async () => {
    const before = db.memory.auditLogs.length;
    assert.equal((await as('admin', `/api/admin/reports/lista-alunos?${base}`)).status, 200);
    assert.equal(db.memory.auditLogs.length, before, 'a tela não grava nada');

    const csv = await as('professor', `/api/admin/reports/frequencia-turma?${base}&from=2026-03-01&to=2026-03-31&studentId=alu_000000000000000a&format=csv`);
    assert.equal(csv.status, 200);
    const exported = db.memory.auditLogs.filter(entry => entry.action === 'report_exported');
    assert.equal(exported.length, 1);
    assert.equal(exported[0].category, 'document');
    assert.equal(exported[0].actor, 'prof@rel.local');
    assert.equal(exported[0].courseId, COURSE);
    assert.equal(exported[0].studentClass, '1A');
    assert.equal(exported[0].studentEmail, 'ana@rel.local');
    assert.deepEqual(exported[0].details, {
        reportId: 'frequencia-turma',
        titulo: 'Frequência por disciplina e período',
        format: 'csv',
        filtros: { courseId: COURSE, studentClass: '1A', studentId: 'alu_000000000000000a', from: '2026-03-01', to: '2026-03-31', situacao: 'ativos' },
        linhas: 2,
    });
    assert.doesNotMatch(JSON.stringify(exported[0].details), /Ana|ana@|Redes/);
    assert.equal(ACTION_LABELS.report_exported, 'Relatório exportado');

    const printed = await as('coordenacao', `/api/admin/reports/lista-alunos?${base}&imprimir=1&limit=1`);
    assert.equal(printed.status, 200);
    assert.equal(printed.body.relatorio.linhas.length, 4, 'a impressão leva todas as linhas');
    assert.equal(printed.body.identidade.schoolName !== undefined, true);
    assert.ok(printed.body.fuso);
    const printEntry = db.memory.auditLogs.filter(entry => entry.action === 'report_printed').pop();
    assert.equal(printEntry.actor, 'coord@rel.local');
    assert.deepEqual(printEntry.details, { reportId: 'lista-alunos', titulo: 'Lista de alunos da turma', filtros: { courseId: COURSE, studentClass: '1A', situacao: 'ativos' }, linhas: 4 });

    const xlsx = await as('admin', `/api/admin/reports/lista-alunos?${base}&format=xlsx`).buffer(true).parse(binaryParser);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'report_exported').pop().details.format, 'xlsx');
    assert.doesNotMatch(xlsx.body.toString('latin1'), /sem-email\.invalid/);
    // XLSX sem fórmula (docs/SEGURANCA.md, "Relatórios e documentos"): o nome que começa
    // com "=" fica texto (inlineStr), e os números saem como valores numéricos, não texto.
    const listSheet = new AdmZip(xlsx.body).readAsText('xl/worksheets/sheet1.xml');
    assert.doesNotMatch(listSheet, /<f[ >]/, 'nenhuma célula com fórmula');
    assert.match(listSheet, /t="inlineStr"[^>]*><is><t xml:space="preserve">=HYPERLINK\(&quot;http:\/\/x&quot;\)<\/t>/);
    const freqXlsx = await as('admin', `/api/admin/reports/frequencia-turma?${base}&from=2026-03-01&to=2026-03-31&format=xlsx`).buffer(true).parse(binaryParser);
    assert.equal(freqXlsx.status, 200);
    const freqSheet = new AdmZip(freqXlsx.body).readAsText('xl/worksheets/sheet1.xml');
    assert.doesNotMatch(freqSheet, /<f[ >]/);
    assert.match(freqSheet, /<c r="[A-Z]+2"(?: s="\d+")?><v>\d+(?:\.\d+)?<\/v><\/c>/, 'aulas, faltas e frequência como número');
    const list = await as('admin', `/api/admin/reports/lista-alunos?${base}&format=csv`);
    assert.match(list.text, /;'=HYPERLINK\(""http:\/\/x""\)";|\r\n1A;"'=HYPERLINK\(""http:\/\/x""\)";/);
    assert.doesNotMatch(list.text, /sem-email\.invalid/);
    assert.match(list.text, /Sem Email Silva;M-005;sem e-mail;Ativo;/);

    // Mais de 5.000 linhas: 400 para baixar e imprimir; a tela pagina.
    if (!reports.findReport('teste-muitas-linhas')) {
        reports.registerReport({
            id: 'teste-muitas-linhas',
            titulo: 'Muitas linhas',
            filtros: { curso: 'obrigatorio' },
            build: () => ({ colunas: [{ id: 'n', rotulo: 'N', tipo: 'numero' }], linhas: Array.from({ length: 5001 }, (_, index) => ({ n: index })) }),
        });
    }
    const big = await as('admin', `/api/admin/reports/teste-muitas-linhas?courseId=${COURSE}&format=csv`);
    assert.equal(big.status, 400);
    assert.equal(big.body.code, 'too_many_rows');
    assert.match(big.body.error, /5\.001 linhas.*5\.000.*Filtre por período ou turma/);
    assert.equal((await as('admin', `/api/admin/reports/teste-muitas-linhas?courseId=${COURSE}&imprimir=1`)).status, 400);
    const screen = await as('admin', `/api/admin/reports/teste-muitas-linhas?courseId=${COURSE}`);
    assert.equal(screen.status, 200);
    assert.equal(screen.body.relatorio.total, 5001);
    assert.equal(screen.body.relatorio.linhas.length, 100);
});

test('[UC-RELATORIO-005] falha ao gravar a auditoria: 503 que pode tentar de novo, a entrada sai da memória e o arquivo não é entregue', async () => {
    const originalSave = db.save;
    const attempts = [];
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('auditLogs')) {
            attempts.push(options.only);
            const error = new Error('Não foi possível gravar os dados agora.');
            error.code = 'ICLASS_DB_WRITE';
            return Promise.reject(error);
        }
        return originalSave.call(this, options);
    };
    const before = db.memory.auditLogs.length;
    const responses = [];
    try {
        responses.push(['csv', await as('admin', `/api/admin/reports/lista-alunos?${base}&format=csv`)]);
        responses.push(['xlsx', await as('admin', `/api/admin/reports/lista-alunos?${base}&format=xlsx`).buffer(true).parse(binaryParser)]);
        responses.push(['imprimir', await as('professor', `/api/admin/reports/lista-alunos?${base}&imprimir=1`)]);
    } finally {
        db.save = originalSave;
    }
    assert.equal(attempts.length, 3, 'cada pedido tentou gravar a auditoria');
    responses.forEach(([format, raw]) => {
        // O pedido do XLSX lê a resposta como bytes: a recusa é JSON mesmo assim.
        const res = Buffer.isBuffer(raw.body) ? { ...raw, headers: raw.headers, status: raw.status, body: JSON.parse(raw.body.toString('utf8')) } : raw;
        assert.equal(res.status, 503, `${format}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.retryable, true, format);
        assert.equal(res.body.success, false, format);
        assert.ok(res.body.error, format);
        assert.match(res.headers['content-type'], /application\/json/, `${format}: o arquivo não sai`);
        assert.equal(res.headers['content-disposition'], undefined, format);
        assert.equal(res.body.relatorio, undefined, `${format}: as linhas não saem`);
    });
    assert.equal(db.memory.auditLogs.length, before, 'as entradas saíram da memória');

    // Sem a falha, o mesmo pedido entrega o arquivo e grava a entrada.
    const retry = await as('admin', `/api/admin/reports/lista-alunos?${base}&format=csv`);
    assert.equal(retry.status, 200);
    assert.match(retry.headers['content-disposition'], /attachment/);
    assert.equal(db.memory.auditLogs.length, before + 1);
    assert.equal(db.memory.auditLogs[db.memory.auditLogs.length - 1].action, 'report_exported');
});

test('[UC-RELATORIO-001] cada relatório da primeira leva roda com o seed de demonstração, na tela, em CSV e em XLSX, com o mesmo cabeçalho', async () => {
    const seeded = await request(app).post('/api/test/seed');
    assert.equal(seeded.status, 200);
    const login = (await request(app).post('/api/session/admin-login').send({ email: seeded.body.admin.email, password: seeded.body.admin.password })).body;
    const token = login.token || login.sessionToken;
    assert.ok(token, 'login do administrador do seed');
    const { courseId, className } = seeded.body.exam;
    const query = `courseId=${courseId}&studentClass=${encodeURIComponent(className)}&from=${diasDeHoje(-90)}&to=${diasDeHoje(90)}`;
    // 'Responsáveis a avisar' (B20, registrado por utils/guardianNotice.js) e 'Entregas
    // pendentes' (C23, utils/assignmentReports.js, com as tarefas do seed) rodam igual.
    for (const id of [...FIRST_WAVE_IDS, 'responsaveis-a-avisar', 'entregas-pendentes']) {
        const screen = await request(app).get(`/api/admin/reports/${id}?${query}`).set('x-admin-session', token);
        assert.equal(screen.status, 200, `${id}: ${JSON.stringify(screen.body)}`);
        const header = screen.body.relatorio.colunas.map(column => column.rotulo);
        assert.ok(header.length > 0, id);
        const csv = await request(app).get(`/api/admin/reports/${id}?${query}&format=csv`).set('x-admin-session', token);
        assert.equal(csv.status, 200, id);
        assert.deepEqual(parseTabularFile(Buffer.from(csv.text, 'utf8'), { nomeArquivo: `${id}.csv` }).cabecalho, header, id);
        const xlsx = await request(app).get(`/api/admin/reports/${id}?${query}&format=xlsx`).set('x-admin-session', token).buffer(true).parse(binaryParser);
        assert.equal(xlsx.status, 200, id);
        assert.deepEqual(parseTabularFile(xlsx.body, { nomeArquivo: `${id}.xlsx` }).cabecalho, header, id);
    }
    // O seed tem chamada lançada e notas: os relatórios principais não vêm vazios.
    for (const id of ['lista-alunos', 'frequencia-turma', 'notas-turma', 'progresso-turma', 'entregas-pendentes']) {
        const res = await request(app).get(`/api/admin/reports/${id}?${query}`).set('x-admin-session', token);
        assert.ok(res.body.relatorio.total > 0, `${id} vazio com o seed`);
    }
});
