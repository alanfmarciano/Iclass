// Boletins da turma em lote e opções dos filtros da tela Relatórios (fase 3, B14 / P4-S10;
// FUN-12, D7 do P4, contratos C3 e C6). GET /api/admin/reports/report-cards devolve, para
// cada aluno, exatamente o boletim de GET /api/admin/student/report (a mesma conta de
// buildStudentReport), com os filtros e o escopo dos relatórios e report_printed na
// auditoria; GET /api/admin/reports/filter-options dá à tela os cursos, turmas, disciplinas,
// grupos, alunos e o período letivo no escopo da conta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-report-cards-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const reports = require('../../backend/utils/reports.js');
const { REPORT_CARDS_MAX } = require('../../backend/utils/reportCards.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_bol';
const OTHER_COURSE = 'curso_bol_outro';
const SCHOOL = 'escola_bol';
const OTHER_SCHOOL = 'escola_bol_outra';
const TOKENS = {
    admin: 'tok-bol-admin',
    professor: 'tok-bol-professor',
    monitor: 'tok-bol-monitor',
    secretaria: 'tok-bol-secretaria',
    secretariaOutra: 'tok-bol-secretaria-outra',
    coordenacao: 'tok-bol-coord',
};
const PLACEHOLDER = 'aluno-alu_00000000000000ab@sem-email.invalid';
const base = `courseId=${COURSE}&studentClass=1A`;
let app;

const as = (who, url) => request(app).get(url).set('x-admin-session', TOKENS[who]);

function attendance(email, date, aulas) {
    return {
        id: `att_${email}_${date}`,
        studentEmail: email,
        studentClass: '1A',
        courseId: COURSE,
        date,
        origin: 'chamada',
        aulas: aulas.map(([disciplinaId, status], index) => ({ ordem: index + 1, disciplinaId, status, inicio: '', hora: '' })),
    };
}

function submission(id, email, name, examKey, score, published = true) {
    return {
        id, examKey, score, maxScore: 100, gradePublished: published, timestamp: '2026-03-10T10:00:00.000Z',
        student: { email, name, studentClass: '1A', courseId: COURSE }, studentClass: '1A', courseId: COURSE,
    };
}

function seed() {
    db.memory.admins = [
        { email: 'admin@bol.local', name: 'Admin Geral', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@bol.local', name: 'Prof Ana', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'monitor@bol.local', name: 'Monitor', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'sec@bol.local', name: 'Secretaria', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
        { email: 'sec2@bol.local', name: 'Secretaria Outra', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: [OTHER_SCHOOL] },
        { email: 'coord@bol.local', name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: [SCHOOL] },
    ];
    const now = Date.now();
    db.memory.adminSessions = Object.fromEntries(Object.entries(TOKENS).map(([who, token]) => {
        const email = { admin: 'admin@bol.local', professor: 'prof@bol.local', monitor: 'monitor@bol.local', secretaria: 'sec@bol.local', secretariaOutra: 'sec2@bol.local', coordenacao: 'coord@bol.local' }[who];
        return [token, { email, createdAt: now, lastSeen: now }];
    }));
    db.memory.schools = [
        { id: SCHOOL, name: 'Escola dos Boletins', info: { tradeName: 'Escola dos Boletins', cityState: 'Recife/PE' }, branding: {} },
        { id: OTHER_SCHOOL, name: 'Outra Escola', info: {}, branding: {} },
    ];
    db.memory.courses = [
        {
            id: COURSE,
            name: 'Informática',
            schoolId: SCHOOL,
            disciplinas: [{ id: 'RED', nome: 'Redes', cor: '' }, { id: 'prg', nome: 'Programação', cor: '' }],
            structure: [
                { id: 'm1', name: 'Módulo 1', units: [
                    { key: 'u1', name: 'Introdução', apostilaKey: 'Apostila_U1', avaliacaoKey: 'Avaliacao_U1' },
                ] },
            ],
        },
        { id: OTHER_COURSE, name: 'Outro curso', schoolId: OTHER_SCHOOL, disciplinas: [], structure: [] },
        { id: 'curso_excluido', name: 'Excluído', schoolId: SCHOOL, deleted: true, structure: [] },
    ];
    db.memory.academicTerms = [
        { id: 'per_1_aaaaaa', schemaVersion: 1, nome: '2026', inicio: '2026-02-02', fim: '2026-12-11', schoolId: null, situacao: 'aberto',
            etapas: [{ ordem: 1, nome: '1º bimestre', inicio: '2026-02-02', fim: '2026-04-17' }, { ordem: 2, nome: '2º bimestre', inicio: '2026-04-20', fim: '2026-07-03' }] },
    ];
    db.memory.classes = [
        { name: '1A', courseId: COURSE, period: 'Manhã', periodoLetivoId: 'per_1_aaaaaa' },
        { name: '1B', courseId: COURSE, period: 'Tarde' },
        { name: '1A', courseId: OTHER_COURSE, period: 'Noite' },
        { name: 'X', courseId: 'curso_excluido' },
    ];
    db.memory.students = [
        { id: 'alu_000000000000000b', name: 'Bruno Lima', email: 'bruno@bol.local', matricula: 'M-002', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] },
        { id: 'alu_000000000000000a', name: 'Ana Souza', nomeSocial: '', email: 'ana@bol.local', matricula: 'M-001', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] },
        { id: 'alu_000000000000000c', name: 'Carla Dias', email: 'carla@bol.local', matricula: 'M-003', status: 'Inativo', classes: [{ name: '1A', courseId: COURSE }] },
        { id: 'alu_000000000000000d', name: 'Davi Reis', email: 'davi@bol.local', matricula: 'M-004', status: 'Ativo', classes: [{ name: '1B', courseId: COURSE }] },
        { id: 'alu_00000000000000ab', name: 'Sem Email Silva', email: PLACEHOLDER, matricula: 'M-005', status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] },
        { id: 'alu_000000000000000f', name: 'Eva Outra', email: 'eva@bol.local', matricula: 'M-007', status: 'Ativo', classes: [{ name: '1A', courseId: OTHER_COURSE }] },
    ];
    db.memory.progress = { 'ana@bol.local': { Apostila_U1: ['p1'] } };
    db.memory.attendance = [
        attendance('ana@bol.local', '2026-03-02', [['RED', 'presente'], ['PRG', 'falta']]),
        attendance('bruno@bol.local', '2026-03-02', [['RED', 'falta'], ['PRG', 'presente']]),
    ];
    db.memory.evaluations = { Avaliacao_U1: { title: 'Prova de Introdução', questions: [] } };
    db.memory.submissions = [
        submission('s1', 'ana@bol.local', 'Ana Souza', 'Avaliacao_U1', 75),
        submission('s2', 'bruno@bol.local', 'Bruno Lima', 'Avaliacao_U1', 40),
        submission('s3', PLACEHOLDER, 'Sem Email Silva', 'Avaliacao_U1', 100, false),
    ];
    db.memory.examApplications = [];
    db.memory.classGroups = [
        { id: 'grp_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Equipe Azul', conjunto: 'Grupos', tipo: 'fixo', membros: [{ email: 'ana@bol.local' }, { email: 'carla@bol.local' }], criadoEm: now, atualizadoEm: now },
        { id: 'grp_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Equipe Vazia', conjunto: 'Grupos', tipo: 'fixo', membros: [{ email: 'carla@bol.local' }], criadoEm: now, atualizadoEm: now },
        { id: 'grp_3_cccccc', schemaVersion: 1, courseId: COURSE, studentClass: '1A', nome: 'Arquivado', conjunto: 'Grupos', tipo: 'fixo', membros: [], arquivadoEm: now, criadoEm: now, atualizadoEm: now },
    ];
    db.memory.auditLogs = [];
    db.memory.sessions = {};
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

function withoutGeneratedAt(report) {
    const { generatedAt, ...rest } = report;
    assert.equal(typeof generatedAt, 'number');
    return rest;
}

test('[UC-RELATORIO-004] boletins da turma: um por aluno, em ordem alfabética, cada um igual ao boletim de GET /api/admin/student/report', async () => {
    for (const who of ['admin', 'professor']) {
        const res = await as(who, `/api/admin/reports/report-cards?${base}`);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.id, 'report-cards');
        assert.equal(res.body.titulo, 'Boletins da turma');
        // Só os ativos (Carla, Inativo, fica de fora), em ordem alfabética; turma de mesmo
        // nome de outro curso (Eva) e outra turma (Davi) fora.
        assert.deepEqual(res.body.boletins.map(item => item.student.name), ['Ana Souza', 'Bruno Lima', 'Sem Email Silva'], who);
        assert.equal(res.body.total, 3);
        for (const boletim of res.body.boletins) {
            const email = boletim.student.name === 'Sem Email Silva' ? PLACEHOLDER : `${boletim.student.name.split(' ')[0].toLowerCase()}@bol.local`;
            const single = await as(who, `/api/admin/student/report?email=${encodeURIComponent(email)}&${base}`);
            assert.equal(single.status, 200, JSON.stringify(single.body));
            assert.deepEqual(withoutGeneratedAt(boletim), withoutGeneratedAt(single.body), `${who}: ${boletim.student.name}`);
        }
        const ana = res.body.boletins[0];
        assert.equal(ana.overallAverage, 7.5);
        assert.equal(ana.issuedBy, who === 'admin' ? 'Admin Geral' : 'Prof Ana');
        assert.equal(ana.className, '1A');
        // A nota não publicada não entra no boletim; o e-mail interno sai como "sem e-mail".
        const semEmail = res.body.boletins[2];
        assert.equal(semEmail.student.email, 'sem e-mail');
        assert.equal(semEmail.overallAverage, null);
        assert.doesNotMatch(JSON.stringify(res.body), /sem-email\.invalid/);
        assert.equal(res.body.identidade.schoolName !== undefined, true);
        assert.ok(res.body.fuso);
        assert.deepEqual(res.body.filtrosAplicados.map(item => item.id), ['curso', 'turma', 'situacao']);
    }
});

test('[UC-RELATORIO-004] situação, grupo e escopo: todos com os encerrados, só o grupo, professor e Secretaria só no escopo, Coordenação imprime, Professor auxiliar não', async () => {
    const todos = await as('admin', `/api/admin/reports/report-cards?${base}&situacao=todos`);
    assert.deepEqual(todos.body.boletins.map(item => item.student.name), ['Ana Souza', 'Bruno Lima', 'Carla Dias', 'Sem Email Silva']);
    const grupo = await as('admin', `/api/admin/reports/report-cards?${base}&groupId=grp_1_aaaaaa`);
    assert.equal(grupo.status, 200);
    assert.deepEqual(grupo.body.boletins.map(item => item.student.name), ['Ana Souza']);
    assert.ok(grupo.body.filtrosAplicados.some(item => item.id === 'grupo' && item.valor === 'Equipe Azul'));

    assert.equal((await as('secretaria', `/api/admin/reports/report-cards?${base}`)).status, 200);
    assert.equal((await as('coordenacao', `/api/admin/reports/report-cards?${base}`)).status, 200);
    assert.equal((await as('secretariaOutra', `/api/admin/reports/report-cards?${base}`)).status, 403);
    assert.equal((await as('professor', `/api/admin/reports/report-cards?courseId=${COURSE}&studentClass=1B`)).status, 403);
    assert.equal((await as('monitor', `/api/admin/reports/report-cards?${base}`)).status, 403);

    const semCurso = await as('admin', '/api/admin/reports/report-cards?studentClass=1A');
    assert.equal(semCurso.status, 400);
    assert.equal(semCurso.body.error, 'Escolha o curso.');
    assert.equal(semCurso.body.field, 'courseId');
    const semTurma = await as('admin', `/api/admin/reports/report-cards?courseId=${COURSE}`);
    assert.equal(semTurma.status, 400);
    assert.equal(semTurma.body.error, 'Escolha a turma.');
    assert.equal((await as('admin', `/api/admin/reports/report-cards?courseId=${COURSE}&studentClass=9Z`)).status, 404);
    const outroGrupo = await as('admin', `/api/admin/reports/report-cards?courseId=${COURSE}&studentClass=1B&groupId=grp_1_aaaaaa`);
    assert.equal(outroGrupo.status, 400);
    assert.equal(outroGrupo.body.code, 'group_other_class');
    const situacaoRuim = await as('admin', `/api/admin/reports/report-cards?${base}&situacao=qualquer`);
    assert.equal(situacaoRuim.status, 400);
});

test('[UC-RELATORIO-004] aluno anonimizado não ganha boletim nem com "Todos (com os encerrados)"; o aviso conta quantos ficaram de fora', async () => {
    db.memory.students.push({
        id: 'alu_00000000000000an', name: 'Aluno anonimizado B7B198', email: 'anonimizado-b7b198e05c69@anonimizado.invalid',
        matricula: '', status: 'Anonimizado', anonymizedAt: Date.now(), classes: [{ name: '1A', courseId: COURSE }],
    });
    const todos = await as('admin', `/api/admin/reports/report-cards?${base}&situacao=todos`);
    assert.equal(todos.status, 200, JSON.stringify(todos.body));
    assert.deepEqual(todos.body.boletins.map(item => item.student.name), ['Ana Souza', 'Bruno Lima', 'Carla Dias', 'Sem Email Silva']);
    assert.equal(todos.body.total, 4);
    assert.doesNotMatch(JSON.stringify(todos.body.boletins), /anonimizado/i);
    assert.ok(todos.body.avisos.includes('1 cadastro anonimizado ficou de fora (não há boletim de aluno anonimizado).'), JSON.stringify(todos.body.avisos));
    // A auditoria conta só os boletins que saíram.
    const printed = db.memory.auditLogs.filter(entry => entry.action === 'report_printed').at(-1);
    assert.ok(printed);
    assert.doesNotMatch(JSON.stringify(printed), /anonimizado-b7b198/);
    // Só os ativos (padrão): o anonimizado já ficava de fora, sem aviso.
    const ativos = await as('admin', `/api/admin/reports/report-cards?${base}`);
    assert.deepEqual(ativos.body.boletins.map(item => item.student.name), ['Ana Souza', 'Bruno Lima', 'Sem Email Silva']);
    assert.ok(!ativos.body.avisos.some(aviso => /anonimizado/.test(aviso)));
});

const ANON_EMAIL = 'anonimizado-b7b198e05c69@anonimizado.invalid';
function pushAnonymized(classes = [{ name: '1A', courseId: COURSE }]) {
    db.memory.students.push({
        id: 'alu_00000000000000an', name: 'Aluno anonimizado B7B198', email: ANON_EMAIL,
        matricula: '', status: 'Anonimizado', anonymizedAt: Date.now(), classes,
    });
}

function binaryParser(res, callback) {
    const chunks = [];
    res.on('data', chunk => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
}

test('[UC-RELATORIO-004] turma ou grupo só com anonimizados ("Todos"): nenhum boletim, e o "Nenhum aluno..." vem antes do aviso dos anonimizados', async () => {
    // Turma 1B só com o anonimizado (Davi sai dela).
    db.memory.students = db.memory.students.filter(student => student.email !== 'davi@bol.local');
    pushAnonymized([{ name: '1B', courseId: COURSE }]);
    const turma = await as('admin', `/api/admin/reports/report-cards?courseId=${COURSE}&studentClass=1B&situacao=todos`);
    assert.equal(turma.status, 200, JSON.stringify(turma.body));
    assert.deepEqual(turma.body.boletins, []);
    assert.deepEqual(turma.body.avisos, [
        'Nenhum aluno nesta turma com os filtros escolhidos.',
        '1 cadastro anonimizado ficou de fora (não há boletim de aluno anonimizado).',
    ]);
    // Grupo da 1A só com o anonimizado.
    db.memory.students.at(-1).classes = [{ name: '1A', courseId: COURSE }];
    db.memory.classGroups[1].membros = [{ email: ANON_EMAIL }];
    const grupo = await as('admin', `/api/admin/reports/report-cards?${base}&groupId=grp_2_bbbbbb&situacao=todos`);
    assert.equal(grupo.status, 200, JSON.stringify(grupo.body));
    assert.deepEqual(grupo.body.boletins, []);
    assert.equal(grupo.body.avisos[0], 'Nenhum aluno neste grupo.');
    // Nada saiu: nada na auditoria.
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'report_printed').length, 0);
});

test('[UC-RELATORIO-004] o e-mail interno do anonimizado não vai ao papel nem às planilhas: "Imprimir quadro", Notas da turma, lista de alunos e quadro em CSV/XLSX ficam com a célula vazia', async () => {
    pushAnonymized();
    db.memory.submissions.push(submission('s_anon', ANON_EMAIL, 'Aluno anonimizado B7B198', 'Avaliacao_U1', 60));
    const leaks = body => /anonimizado\.invalid|anonimizado-b7b198/i.test(typeof body === 'string' ? body : JSON.stringify(body));

    // "Imprimir quadro" e Notas da turma > Imprimir / PDF (a mesma rota com imprimir=1).
    const quadro = await as('admin', `/api/admin/reports/notas-turma?${base}&imprimir=1`);
    assert.equal(quadro.status, 200, JSON.stringify(quadro.body));
    assert.ok(!leaks(quadro.body), JSON.stringify(quadro.body.relatorio.linhas));
    const linhaAnon = quadro.body.relatorio.linhas.find(linha => linha.aluno === 'Aluno anonimizado B7B198');
    assert.ok(linhaAnon, 'o anonimizado continua no quadro, com as notas que teve');
    assert.equal(linhaAnon.email, '');
    // O aluno sem e-mail continua 'sem e-mail' e o e-mail real continua.
    assert.equal(quadro.body.relatorio.linhas.find(linha => linha.aluno === 'Sem Email Silva').email, 'sem e-mail');
    assert.equal(quadro.body.relatorio.linhas.find(linha => linha.aluno === 'Ana Souza').email, 'ana@bol.local');

    const quadroCsv = await as('admin', `/api/admin/reports/notas-turma?${base}&format=csv`);
    assert.equal(quadroCsv.status, 200);
    assert.match(quadroCsv.text, /Aluno anonimizado B7B198/);
    assert.ok(!leaks(quadroCsv.text));

    const lista = await as('admin', `/api/admin/reports/lista-alunos?${base}&situacao=todos&imprimir=1`);
    assert.equal(lista.status, 200);
    const anonLista = lista.body.relatorio.linhas.find(linha => linha.aluno === 'Aluno anonimizado B7B198');
    assert.ok(anonLista);
    assert.equal(anonLista.email, '');
    assert.ok(!leaks(lista.body));

    // Quadro de notas (Resultados): CSV e "Baixar Excel".
    const gradebookCsv = await as('admin', `/api/admin/gradebook?${base}&format=csv`);
    assert.equal(gradebookCsv.status, 200);
    assert.match(gradebookCsv.text, /Aluno anonimizado B7B198/);
    assert.ok(!leaks(gradebookCsv.text));
    const xlsx = await as('admin', `/api/admin/gradebook?${base}&format=xlsx`).buffer(true).parse(binaryParser);
    assert.equal(xlsx.status, 200);
    const { parseTabularFile } = require('../../backend/utils/tabularFile.js');
    const planilha = parseTabularFile(xlsx.body, { nomeArquivo: 'quadro.xlsx' });
    const anonXlsx = planilha.linhas.find(linha => linha.valores[0] === 'Aluno anonimizado B7B198');
    assert.ok(anonXlsx);
    assert.equal(anonXlsx.valores[1], '');
    assert.ok(!planilha.linhas.some(linha => leaks(linha.valores.join(';'))));

    // A tela (JSON do quadro) continua com o e-mail do pseudônimo: é a chave do registro
    // que a tela manda nas rotas.
    const tela = await as('admin', `/api/admin/gradebook?${base}`);
    assert.ok(tela.body.rows.some(row => row.email === ANON_EMAIL));
});

test('sheetStudentEmail: anonimizado vazio, sem e-mail vira "sem e-mail", o resto como publicStudentEmail; o domínio é o mesmo do anonimizar', () => {
    const identity = require('../../backend/utils/studentIdentity.js');
    const { ANONYMIZED_EMAIL_DOMAIN } = require('../../backend/utils/studentLifecycle.js');
    assert.equal(identity.sheetStudentEmail(`anonimizado-abc123@${ANONYMIZED_EMAIL_DOMAIN}`), '');
    assert.equal(identity.sheetStudentEmail(` Anonimizado-ABC123@${ANONYMIZED_EMAIL_DOMAIN.toUpperCase()} `), '');
    assert.equal(identity.sheetStudentEmail({ email: 'antigo@x.local', status: 'Anonimizado' }), '');
    assert.equal(identity.sheetStudentEmail(PLACEHOLDER), 'sem e-mail');
    assert.equal(identity.sheetStudentEmail({ email: 'Ana@Bol.Local' }), 'ana@bol.local');
    assert.equal(identity.sheetStudentEmail(''), '');
    assert.equal(identity.sheetStudentEmail(null), '');
    assert.equal(identity.isAnonymizedEmail('anonimizado@exemplo.com'), false);
});

test('[UC-RELATORIO-004] imprimir os boletins fica na auditoria como report_printed, sem notas nem nomes; turma sem aluno não grava', async () => {
    const res = await as('professor', `/api/admin/reports/report-cards?${base}&groupId=grp_1_aaaaaa`);
    assert.equal(res.status, 200);
    const entries = db.memory.auditLogs.filter(entry => entry.action === 'report_printed');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].category, 'document');
    assert.equal(entries[0].actor, 'prof@bol.local');
    assert.equal(entries[0].courseId, COURSE);
    assert.equal(entries[0].studentClass, '1A');
    assert.deepEqual(entries[0].details, {
        reportId: 'report-cards',
        titulo: 'Boletins da turma',
        filtros: { courseId: COURSE, groupId: 'grp_1_aaaaaa', studentClass: '1A', situacao: 'ativos' },
        linhas: 1,
    });
    assert.doesNotMatch(JSON.stringify(entries[0]), /Ana|ana@|7[.,]5/);

    // Grupo só com quem está encerrado: nada para imprimir, nada na auditoria.
    const vazio = await as('admin', `/api/admin/reports/report-cards?${base}&groupId=grp_2_bbbbbb`);
    assert.equal(vazio.status, 200);
    assert.deepEqual(vazio.body.boletins, []);
    assert.deepEqual(vazio.body.avisos, ['Nenhum aluno neste grupo.']);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'report_printed').length, 1);
});

test('[UC-RELATORIO-004] falha ao gravar a auditoria: 503 e nenhum boletim sai', async () => {
    const originalSave = db.save;
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('auditLogs')) {
            return Promise.reject(Object.assign(new Error('disco cheio'), { code: 'SQLITE_FULL' }));
        }
        return originalSave.apply(this, arguments);
    };
    try {
        const res = await as('admin', `/api/admin/reports/report-cards?${base}`);
        assert.ok(res.status >= 500, String(res.status));
        assert.equal(res.body.boletins, undefined);
        assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'report_printed').length, 0);
    } finally {
        db.save = originalSave;
    }
});

test(`[UC-RELATORIO-004] mais de ${REPORT_CARDS_MAX} boletins de uma vez: 400 too_many_rows pedindo para filtrar por grupo`, async () => {
    for (let index = 0; index <= REPORT_CARDS_MAX; index += 1) {
        db.memory.students.push({ id: `alu_${String(index).padStart(16, '9')}`, name: `Aluno ${index}`, email: `a${index}@bol.local`, status: 'Ativo', classes: [{ name: '1A', courseId: COURSE }] });
    }
    const res = await as('admin', `/api/admin/reports/report-cards?${base}`);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'too_many_rows');
    assert.match(res.body.error, /204 alunos.*200.*Filtre por grupo/);
    assert.equal(db.memory.auditLogs.length, 0);
});

test('[UC-RELATORIO-004] catálogo: "Boletins da turma" no fim, só para imprimir, com curso e turma obrigatórios', async () => {
    const res = await as('coordenacao', '/api/admin/reports');
    assert.equal(res.status, 200);
    const last = res.body.relatorios[res.body.relatorios.length - 1];
    assert.deepEqual(last, {
        id: 'report-cards',
        titulo: 'Boletins da turma',
        descricao: last.descricao,
        filtros: ['curso', 'turma', 'grupo', 'situacao'],
        obrigatorios: ['curso', 'turma'],
        formatos: ['imprimir'],
        tipo: 'boletins',
    });
    assert.ok(last.descricao.length > 10);
    // Os dois caminhos novos são reservados no registro.
    assert.throws(() => reports.registerReport({ id: 'filter-options', titulo: 'x', build() {} }), /reservado/);
    assert.throws(() => reports.registerReport({ id: 'report-cards', titulo: 'x', build() {} }), /reservado/);
    // O atalho "Registros administrativos" da tela (Auditoria com os filtros) também.
    assert.throws(() => reports.registerReport({ id: 'registros-administrativos', titulo: 'x', build() {} }), /reservado/);
});

test('[UC-RELATORIO-001] opções dos filtros da tela: cursos e turmas do escopo, disciplinas, grupos ativos, alunos pelo id e o período letivo com as etapas', async () => {
    const admin = await as('admin', '/api/admin/reports/filter-options');
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.body.cursos, [{ id: COURSE, nome: 'Informática' }, { id: OTHER_COURSE, nome: 'Outro curso' }]);
    assert.deepEqual(admin.body.turmas, []);
    assert.match(admin.body.hoje, /^\d{4}-\d{2}-\d{2}$/);

    const prof = await as('professor', '/api/admin/reports/filter-options');
    assert.deepEqual(prof.body.cursos, [{ id: COURSE, nome: 'Informática' }]);
    const profCourse = await as('professor', `/api/admin/reports/filter-options?courseId=${COURSE}`);
    assert.equal(profCourse.status, 200);
    assert.deepEqual(profCourse.body.turmas, [{ nome: '1A', periodo: 'Manhã', encerrada: false }]);
    assert.deepEqual(profCourse.body.disciplinas, [{ id: 'RED', nome: 'Redes' }, { id: 'PRG', nome: 'Programação' }]);

    const sec = await as('secretaria', `/api/admin/reports/filter-options?courseId=${COURSE}`);
    assert.deepEqual(sec.body.turmas.map(item => item.nome), ['1A', '1B']);
    assert.equal((await as('secretariaOutra', `/api/admin/reports/filter-options?courseId=${COURSE}`)).status, 403);
    assert.equal((await as('professor', `/api/admin/reports/filter-options?courseId=${COURSE}&studentClass=1B`)).status, 403);
    assert.equal((await as('admin', '/api/admin/reports/filter-options?courseId=nao_existe')).status, 404);
    assert.equal((await as('admin', '/api/admin/reports/filter-options?courseId=curso_excluido')).status, 404);
    assert.equal((await as('admin', `/api/admin/reports/filter-options?courseId=${COURSE}&studentClass=9Z`)).status, 404);
    assert.equal((await as('monitor', '/api/admin/reports/filter-options')).status, 403);

    const turma = await as('coordenacao', `/api/admin/reports/filter-options?${base}`);
    assert.equal(turma.status, 200);
    assert.deepEqual(turma.body.grupos, [{ id: 'grp_1_aaaaaa', nome: 'Equipe Azul' }, { id: 'grp_2_bbbbbb', nome: 'Equipe Vazia' }]);
    assert.deepEqual(turma.body.alunos, [
        { id: 'alu_000000000000000a', nome: 'Ana Souza', encerrado: false },
        { id: 'alu_000000000000000b', nome: 'Bruno Lima', encerrado: false },
        { id: 'alu_000000000000000c', nome: 'Carla Dias', encerrado: true },
        { id: 'alu_00000000000000ab', nome: 'Sem Email Silva', encerrado: false },
    ]);
    assert.doesNotMatch(JSON.stringify(turma.body), /@/, 'sem e-mail de aluno nas opções');
    assert.equal(turma.body.periodoLetivo.nome, '2026');
    assert.deepEqual(turma.body.periodoLetivo.etapas.map(item => [item.nome, item.inicio, item.fim]), [
        ['1º bimestre', '2026-02-02', '2026-04-17'],
        ['2º bimestre', '2026-04-20', '2026-07-03'],
    ]);
    // Turma sem período letivo: null; nada é gravado.
    const semPeriodo = await as('admin', `/api/admin/reports/filter-options?courseId=${COURSE}&studentClass=1B`);
    assert.equal(semPeriodo.body.periodoLetivo, null);
    assert.equal(db.memory.auditLogs.length, 0);
});
