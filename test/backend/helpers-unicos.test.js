// Helpers do servidor com uma definição só (fase 4, F1c; ENG-11 e ENG-12, decisão D12 do
// G5). Antes da divisão havia cópias com o mesmo nome em vários arquivos, algumas com
// regras diferentes: studentClassNames (middlewares.js, utils/studentAnalytics.js e o
// admin.js), studentBelongsToClass (middlewares.js e o admin.js), applicationForClass
// (proctoring.js e student.js; a do aluno quebrava sem turma), getClientIp
// (utils/security.js e utils/audit.js; normalizeIp no middlewares.js, montada à mão no
// student.js e no public.js) e rejectInvalidBranding (common.js e o admin.js).
// Este teste:
// 1) acha toda definição de cada helper no backend e exige uma só, no arquivo dono;
// 2) reprova a fachada readJSON/writeJSON (e os nomes de arquivo dela) em qualquer arquivo
//    do backend: a leitura é db.memory.<coleção> e a gravação, db.save() completo;
// 3) reprova require sem uso em server.js, middlewares.js, proctoring.js,
//    adminExamConfig.js e common.js (os do student.js e dos roteadores do aluno ficam no
//    admin-rbac-catalog.test.js);
// 4) confere as regras de cada helper como eram antes da divisão;
// 5) reprova a leitura das turmas do aluno (`classes`/`studentClass`) copiada à mão fora de
//    utils/classMembership.js, que pega cópia com outro nome (rodada de ajuste da F1c).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Pastas de dados temporárias antes de qualquer require do servidor (o database.js abre o
// banco ao ser carregado): o teste nunca abre o data/database.db do repositório.
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-helpers-unicos-'));
const ENV_BEFORE = ['ICLASS_DATA_DIR', 'ICLASS_CONTENT_DIR', 'ICLASS_ARCHIVE_DIR'].map(name => [name, process.env[name]]);
process.env.ICLASS_DATA_DIR = TEMP_ROOT;
process.env.ICLASS_CONTENT_DIR = path.join(TEMP_ROOT, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(TEMP_ROOT, 'archives');
const DATABASE_MODULE = require.resolve('../../backend/database.js');

const { unusedRequires } = require('../support/requiresSemUso.js');

test.after(async () => {
    ENV_BEFORE.forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
    const database = require.cache[DATABASE_MODULE];
    if (database) await database.exports.close();
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

const ROOT = path.join(__dirname, '..', '..');
const BACKEND = path.join(ROOT, 'backend');

// Onde cada helper mora (caminho relativo a backend/).
const HOMES = {
    studentClassNames: 'utils/classMembership.js',
    studentBelongsToClass: 'utils/classMembership.js',
    studentInClassRoster: 'utils/classMembership.js',
    studentInClass: 'utils/classMembership.js',
    studentClassEntries: 'utils/classMembership.js',
    studentInClassForExamMaintenance: 'utils/classMembership.js',
    classEntryName: 'utils/classMembership.js',
    classEntryCourseId: 'utils/classMembership.js',
    applicationForClass: 'utils/examApplications.js',
    getClientIp: 'utils/security.js',
    normalizeIp: 'utils/security.js',
    rejectInvalidBranding: 'routes/common.js',
    inferLegacyForumContext: 'utils/forumContext.js',
    studentApplicationLabel: 'utils/studentExamView.js',
    hasOwnAttemptIn: 'utils/studentExamView.js',
    applicationVisibleToStudent: 'utils/studentExamView.js',
};

function backendFiles(dir = BACKEND) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        if (entry.name === 'node_modules') return [];
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return backendFiles(full);
        return entry.name.endsWith('.js') ? [full] : [];
    });
}

const withoutLineComments = source => source.replace(/^\s*\/\/.*$/gm, '');

// Definições de `name` num código: function nome(, const/let/var nome = (...) =>,
// = function, = async e o método de objeto `nome(...) {` no começo da linha.
function definitionsOf(name, code) {
    const escaped = name.replace(/\$/g, '\\$');
    const patterns = [
        new RegExp(`(?:^|[^\\w$.])(?:async\\s+)?function\\s*\\*?\\s*${escaped}\\s*\\(`, 'gm'),
        new RegExp(`(?:^|[^\\w$.])(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?(?:function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`, 'gm'),
        new RegExp(`^[ \\t]*(?:async\\s+)?${escaped}\\s*\\([^)]*\\)\\s*\\{`, 'gm'),
    ];
    return patterns.reduce((count, pattern) => count + [...code.matchAll(pattern)].length, 0);
}

function definitionSites(files) {
    const sites = Object.fromEntries(Object.keys(HOMES).map(name => [name, []]));
    files.forEach(file => {
        const code = withoutLineComments(fs.readFileSync(file, 'utf8'));
        Object.keys(HOMES).forEach(name => {
            const count = definitionsOf(name, code);
            for (let i = 0; i < count; i += 1) sites[name].push(path.relative(BACKEND, file).split(path.sep).join('/'));
        });
    });
    return sites;
}

test('[UC-DIVISAO-010] cada helper das turmas, da aplicação, do IP e da identidade visual tem uma definição só, no arquivo dono', () => {
    const sites = definitionSites(backendFiles());
    Object.entries(HOMES).forEach(([name, home]) => {
        assert.deepEqual(sites[name], [home], `${name}: definido em ${sites[name].join(', ') || 'nenhum lugar'}`);
        const mod = require(path.join(BACKEND, home));
        assert.equal(typeof mod[name], 'function', `${home} exporta ${name}`);
    });
    // Quem reexporta, reexporta a mesma função (não uma cópia).
    const middlewares = require('../../backend/middlewares.js');
    const membership = require('../../backend/utils/classMembership.js');
    assert.equal(middlewares.studentBelongsToClass, membership.studentBelongsToClass);
    const students = require('../../backend/utils/students.js');
    ['studentInClass', 'studentClassEntries', 'classEntryName', 'classEntryCourseId']
        .forEach(name => assert.equal(students[name], membership[name], `utils/students.js reexporta o ${name} de classMembership.js`));
    const security = require('../../backend/utils/security.js');
    assert.equal(require('../../backend/utils/audit.js').getClientIp, security.getClientIp);
    assert.equal(middlewares.normalizeIp, security.normalizeIp, 'middlewares.js reexporta o normalizeIp de utils/security.js');
    // A conferência acha a cópia (não ficou cega).
    const sample = fs.mkdtempSync(path.join(TEMP_ROOT, 'copias-'));
    fs.writeFileSync(path.join(sample, 'a.js'), 'function getClientIp(req) { return req.ip; }\nconst studentClassNames = (s) => [];\n');
    fs.writeFileSync(path.join(sample, 'b.js'), 'const x = { rejectInvalidBranding(res, body) { return false; } };\nconst applicationForClass = function () {};\n// function studentBelongsToClass(a) {}\nobj.getClientIp(req);\n');
    const sampleSites = definitionSites([path.join(sample, 'a.js'), path.join(sample, 'b.js')]);
    assert.equal(sampleSites.getClientIp.length, 1);
    assert.equal(sampleSites.studentClassNames.length, 1);
    assert.equal(sampleSites.applicationForClass.length, 1);
    assert.equal(sampleSites.studentBelongsToClass.length, 0, 'comentário não conta');
});

// A leitura "turmas do aluno" (`classes`, ou `studentClass` no cadastro antigo) escrita à
// mão, fora de utils/classMembership.js. A revisão da F1c achou cópias de studentClassNames e
// de studentInClassRoster com outro nome (`scn` no adminDashboard.js, `studentInClass` no
// adminGrading.js e no adminSystem.js, `classMember` no studentReport.js), que a procura por
// nome não pegava. Toda pergunta "em que turmas o aluno está" ou "o aluno está nesta turma"
// usa as funções de classMembership.js; os lugares abaixo leem a lista para outra coisa
// (gravar, montar resposta, outra regra) e ficam como estão, no máximo com esta contagem.
const CLASS_LIST_READ = /\.classes(?:\.length)?\s*(?:\?\s*(?:[^:?;]|\?\.){0,60}?\??\.classes\s*:|\|\|)\s*\(\s*(?:[^()?;]|\?\.){0,60}?\??\.studentClass\s*\?\s*\[/g;
const CLASS_LIST_READ_ALLOWED = {
    'utils/classMembership.js': { max: 5, motivo: 'a casa das regras' },
    'database.js': { max: 1, motivo: 'migração do boot (versão escolhida no Monitor em 5b69148), antes de qualquer utilitário' },
    'middlewares.js': { max: 2, motivo: 'escopo do professor por turma (adminCanAccessStudent) e matrícula na turma da aplicação (studentEnrolledInApplicationClass)' },
    'utils/passwordChange.js': { max: 1, motivo: 'matrícula na turma da aplicação (a mesma pergunta do middlewares.js; unificar fica para a trilha dona)' },
    'routes/adminAttendance.js': { max: 1, motivo: 'regra da chamada: entrada sem curso vale para qualquer curso, sem o curso do cadastro como reserva; trocar pela da lista da turma muda quem aparece na chamada' },
    'utils/gradebook.js': { max: 1, motivo: 'matrículas { name, courseId } do quadro de notas, com currentCourseId como reserva' },
    'utils/studentReport.js': { max: 1, motivo: 'matrículas { name, courseId } do boletim' },
    'routes/adminSubmissions.js': { max: 1, motivo: 'matrícula que recebe a entrega manual' },
    'routes/adminStudents.js': { max: 1, motivo: 'turmas gravadas antes da edição (auditoria)' },
    'routes/adminStudentImport.js': { max: 1, motivo: 'turmas gravadas antes da importação' },
    'utils/studentMerge.js': { max: 2, motivo: 'junção de dois cadastros: lê as listas gravadas' },
    'routes/setupMode.js': { max: 1, motivo: 'monta turma, curso e período do acesso rápido' },
    'routes/studentSession.js': { max: 2, motivo: 'monta a matrícula do aluno na resposta (Minha conta e login)' },
};

function classListReads(code) {
    return [...withoutLineComments(code).matchAll(CLASS_LIST_READ)].length;
}

test('[UC-DIVISAO-010] as regras de turma do aluno não são copiadas com outro nome fora de classMembership.js', () => {
    const offenders = [];
    backendFiles().forEach(file => {
        const relative = path.relative(BACKEND, file).split(path.sep).join('/');
        const count = classListReads(fs.readFileSync(file, 'utf8'));
        const allowed = CLASS_LIST_READ_ALLOWED[relative];
        if (count > (allowed ? allowed.max : 0)) offenders.push(`${relative}: ${count} leitura(s) de classes/studentClass à mão`);
    });
    assert.deepEqual(offenders, [], 'use studentClassNames, studentInClassRoster ou studentInClass de utils/classMembership.js');
    // As cópias que a revisão achou não voltam.
    const source = file => fs.readFileSync(path.join(BACKEND, file), 'utf8');
    assert.doesNotMatch(source('routes/adminDashboard.js'), /\bscn\b/);
    assert.doesNotMatch(source('routes/adminGrading.js'), /function\s+studentInClass\b/);
    assert.doesNotMatch(source('routes/adminSystem.js'), /function\s+studentInClass\b/);
    // "Limpar estado de prova" e "Resetar sala" usam a regra deles (a de antes da divisão),
    // não a lista da turma do studentInClass (rodada de ajuste 2 da F1c).
    assert.match(source('routes/adminSystem.js'), /\bstudentInClassForExamMaintenance\(student, cls\)/);
    assert.doesNotMatch(source('routes/adminSystem.js'), /\bstudentInClass\(/);
    assert.doesNotMatch(source('utils/studentReport.js'), /function\s+classMember\b/);
    // A procura acha as formas que já apareceram (não ficou cega).
    [
        'const scn = (st) => (Array.isArray(st.classes) && st.classes.length ? st.classes : (st.studentClass ? [st.studentClass] : [])).map(c => c);',
        'const raw = student && Array.isArray(student.classes) && student.classes.length ? student.classes : (student && student.studentClass ? [student.studentClass] : []);',
        'const m = Array.isArray(student?.classes) && student.classes.length\n        ? student.classes\n        : (student?.studentClass ? [student.studentClass] : []);',
        'const m = studentRecord.classes || (studentRecord.studentClass ? [studentRecord.studentClass] : []);',
    ].forEach(sample => assert.equal(classListReads(sample), 1, sample));
    assert.equal(classListReads('// const x = s.classes.length ? s.classes : (s.studentClass ? [s.studentClass] : []);'), 0, 'comentário não conta');
});

test('[UC-DIVISAO-010] a fachada readJSON/writeJSON saiu do backend (D12)', () => {
    const offenders = [];
    backendFiles().forEach(file => {
        const relative = path.relative(BACKEND, file).split(path.sep).join('/');
        const code = withoutLineComments(fs.readFileSync(file, 'utf8'));
        if (/\b(readJSON|writeJSON)\b/.test(code)) offenders.push(`${relative}: readJSON/writeJSON`);
        // Os nomes dos arquivos JSON de antes do SQLite ficam só no database.js, que ainda
        // converte uma instalação muito antiga no boot.
        if (relative !== 'database.js' && /\b(DB_(STUDENTS|CLASSES|SUBMISSIONS|ADMINS)_FILE|CONFIG_FILE)\b/.test(code)) offenders.push(`${relative}: nome de arquivo da fachada`);
    });
    assert.deepEqual(offenders, []);
    const middlewares = require('../../backend/middlewares.js');
    ['readJSON', 'writeJSON', 'DB_STUDENTS_FILE', 'DB_SUBMISSIONS_FILE', 'DB_CLASSES_FILE', 'DB_ADMINS_FILE', 'CONFIG_FILE']
        .forEach(name => assert.equal(middlewares[name], undefined, `middlewares.js ainda exporta ${name}`));
});

test('[UC-DIVISAO-010] sem require que não usa em server.js, middlewares.js, proctoring.js, adminExamConfig.js e common.js (ENG-12)', () => {
    const files = ['server.js', 'middlewares.js', 'routes/proctoring.js', 'routes/adminExamConfig.js', 'routes/common.js'];
    files.forEach(file => {
        assert.deepEqual(unusedRequires(fs.readFileSync(path.join(BACKEND, file), 'utf8')), [], `${file} tem require que não usa`);
    });
    // Os que o ENG-12 apontou não voltam.
    assert.doesNotMatch(fs.readFileSync(path.join(BACKEND, 'server.js'), 'utf8'), /\bparseEvaluationMarkdown\b/);
    assert.doesNotMatch(fs.readFileSync(path.join(BACKEND, 'routes', 'adminExamConfig.js'), 'utf8'), /\bkeystrokeModeOf\b/);
    assert.doesNotMatch(fs.readFileSync(path.join(BACKEND, 'routes', 'student.js'), 'utf8'), /\bDB_ADMINS_FILE\b/);
});

test('[UC-DIVISAO-011] turmas do aluno: matrícula aprovada no portal e lista da turma no painel, cada uma com a regra de antes', () => {
    const { studentClassNames, studentBelongsToClass, studentInClassRoster } = require('../../backend/utils/classMembership.js');
    const cls = { name: '1DES', courseId: 'DES' };
    // Portal do aluno: só a matrícula aprovada em `classes`.
    const pending = { email: 'novo@x.local', classes: [], studentClass: '1DES', courseId: 'DES' };
    assert.equal(studentBelongsToClass(pending, cls), false, 'autocadastro pendente não vê a turma');
    assert.equal(studentBelongsToClass({ studentClass: '1DES' }, cls), true, 'cadastro antigo só com studentClass');
    assert.equal(studentBelongsToClass({ classes: ['1DES'] }, { name: '1DES', courseId: 'OUTRO' }), true, 'entrada em texto vale para a turma de qualquer curso');
    assert.equal(studentBelongsToClass({ classes: [{ name: '1DES', courseId: 'OUTRO' }] }, cls), false, 'outro curso');
    assert.equal(studentBelongsToClass({ classes: [{ name: '1DES' }] }, cls), true, 'entrada sem curso');
    assert.equal(studentBelongsToClass({ classes: [null, 7] }, cls), false);
    assert.equal(studentBelongsToClass(null, cls), false);
    assert.equal(studentBelongsToClass({ classes: ['1DES'] }, null), false);
    // Painel: aceita o cadastro antigo e usa o curso do cadastro na entrada sem curso.
    assert.equal(studentInClassRoster(pending, '1DES', 'DES'), true);
    assert.equal(studentInClassRoster(pending, '1DES', 'OUTRO'), false, 'curso do cadastro como reserva');
    assert.equal(studentInClassRoster({ classes: [{ className: ' 1DES ', courseId: 'DES' }] }, '1DES', 'DES'), true);
    assert.equal(studentInClassRoster({ classes: [{ name: '1DES', courseId: 'DES' }] }, '1DES', ''), true, 'sem curso no pedido vale qualquer curso');
    assert.equal(studentInClassRoster(null, '1DES', 'DES'), false);
    // Lista da turma sem diferenciar maiúsculas (veio de utils/students.js; tarefas, diário,
    // responsáveis, Monitor e a limpeza de prova do adminSystem.js).
    const { studentInClass, studentClassEntries } = require('../../backend/utils/classMembership.js');
    assert.equal(studentInClass({ classes: [{ name: '1des', courseId: 'DES' }] }, ' 1DES ', 'DES'), true);
    assert.equal(studentInClass({ classes: [{ name: '1DES', courseId: 'OUTRO' }] }, '1DES', 'DES'), false, 'outro curso');
    assert.equal(studentInClass({ classes: ['1DES'], courseId: 'OUTRO' }, '1DES', 'DES'), false, 'texto usa o curso do cadastro');
    assert.equal(studentInClass({ classes: ['1DES'] }, '1DES', 'DES'), true, 'texto sem curso no cadastro vale para qualquer curso');
    assert.equal(studentInClass({ classes: [{ name: '1DES' }], courseId: 'OUTRO' }, '1DES', 'DES'), false, 'objeto sem curso usa o curso do cadastro');
    assert.equal(studentInClass({ studentClass: '1DES' }, '1DES', ''), true, 'cadastro antigo');
    assert.equal(studentInClass({ classes: ['1DES'] }, '', 'DES'), false, 'sem turma no pedido');
    assert.equal(studentInClass(null, '1DES', 'DES'), false);
    assert.deepEqual(studentClassEntries({ classes: [' A ', { className: 'B', courseId: 'X' }, 7, null], courseId: 'C' }),
        [{ name: 'A', courseId: 'C' }, { name: 'B', courseId: 'X' }, { name: '7', courseId: 'C' }]);
    // Nomes das turmas: aluno nulo e `classes` que não é lista não derrubam.
    assert.deepEqual(studentClassNames(null), []);
    assert.deepEqual(studentClassNames({ classes: 'estragado', studentClass: '1DES' }), ['1DES']);
    assert.deepEqual(studentClassNames({ classes: ['1DES', { name: '2DES' }, { courseId: 'x' }, null] }), ['1DES', '2DES']);
});

// A regra do adminSystem.js de 8dfe877 (antes da rodada de ajuste 1), copiada aqui como
// referência: "Limpar estado de prova" e "Resetar sala" não podem mudar quem conta como
// aluno da turma.
function examMaintenanceRuleBefore(student, cls) {
    const sameClassName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    const memberships = Array.isArray(student?.classes) && student.classes.length
        ? student.classes
        : (student?.studentClass ? [student.studentClass] : []);
    return memberships.some(item => {
        const name = typeof item === 'string' ? item : (item && (item.name || item.className));
        const courseId = item && typeof item === 'object' ? item.courseId : (student.courseId || null);
        return !!name && sameClassName(name, cls.name) && (!courseId || !cls.courseId || String(courseId) === String(cls.courseId));
    });
}

test('[UC-DIVISAO-011] Limpar estado de prova e Resetar sala: o aluno da turma pela regra de antes da divisão', () => {
    const { studentInClassForExamMaintenance, studentInClass } = require('../../backend/utils/classMembership.js');
    const cls = { name: '1DES', courseId: 'DES' };
    // O caso que a rodada de ajuste 1 mudou: turma gravada como objeto sem curso e outro
    // curso no cadastro. Antes contava (a entrada sem curso vale para qualquer curso).
    const legacy = { email: 'legado@x.local', classes: [{ name: '1DES' }], courseId: 'OUTRO' };
    assert.equal(studentInClassForExamMaintenance(legacy, cls), true);
    assert.equal(studentInClass(legacy, cls.name, cls.courseId), false, 'a lista da turma do painel é outra regra');
    const samples = [
        legacy,
        { classes: [{ name: ' 1des ', courseId: 'DES' }] },
        { classes: [{ className: '1DES', courseId: 'OUTRO' }] },
        { classes: ['1DES'], courseId: 'OUTRO' },
        { classes: ['1DES'], courseId: 'DES' },
        { classes: ['1DES'] },
        { classes: [], studentClass: '1DES', courseId: 'DES' },
        { studentClass: '1des', courseId: 'OUTRO' },
        { classes: [7, null, { courseId: 'DES' }] },
        { classes: [{ name: '2DES', courseId: 'DES' }] },
        { classes: [{ name: '1DES', courseId: 5 }] },
        {},
    ];
    const classes = [cls, { name: '1DES' }, { name: '1des', courseId: 'OUTRO' }, { name: '1DES', courseId: 5 }];
    samples.forEach(student => classes.forEach(turma => {
        assert.equal(studentInClassForExamMaintenance(student, turma), examMaintenanceRuleBefore(student, turma),
            `${JSON.stringify(student)} em ${JSON.stringify(turma)}`);
    }));
});

test('[UC-DIVISAO-011] applicationForClass: a aplicação da prova na turma, e null sem turma (a cópia do aluno quebrava)', () => {
    const { applicationForClass } = require('../../backend/utils/examApplications.js');
    const applications = [
        { id: 'app_1', examKey: 'P1', studentClass: '1DES', courseId: 'DES' },
        { id: 'app_2', examKey: 'P1', studentClass: '2DES', courseId: 'DES' },
        { id: 'app_3', examKey: 'P1', studentClass: '1DES', courseId: 'OUTRO' },
    ];
    const cls = { name: '1DES', courseId: 'DES', onlineExamConfigs: { P1: { applicationId: 'app_1' } } };
    assert.equal(applicationForClass(applications, cls, 'P1', 'app_1').id, 'app_1');
    assert.equal(applicationForClass(applications, cls, 'P1').id, 'app_1', 'sem id, a da configuração da turma');
    assert.equal(applicationForClass(applications, cls, 'P1', 'app_2'), null, 'outra turma');
    assert.equal(applicationForClass(applications, cls, 'P1', 'app_3'), null, 'outro curso');
    assert.equal(applicationForClass(applications, cls, 'P2', 'app_1'), null, 'outra prova');
    assert.equal(applicationForClass(applications, cls, 'P1', 'nao_existe'), null);
    assert.equal(applicationForClass(applications, null, 'P1', 'app_1'), null, 'sem turma: null, sem erro');
    assert.equal(applicationForClass(undefined, cls, 'P1', 'app_1'), null);
});

test('[UC-DIVISAO-011] getClientIp e rejectInvalidBranding: as regras de antes, de um lugar só', () => {
    const { getClientIp } = require('../../backend/utils/security.js');
    assert.equal(getClientIp({ ip: '::ffff:10.0.0.5' }), '10.0.0.5');
    assert.equal(getClientIp({ ip: '::1' }), '127.0.0.1');
    assert.equal(getClientIp({ socket: { remoteAddress: '192.168.0.9' } }), '192.168.0.9');
    assert.equal(getClientIp(null), '');
    assert.equal(getClientIp({}), '', 'sem req.ip nem socket: vazio, sem erro');
    const { normalizeIp } = require('../../backend/utils/security.js');
    assert.equal(normalizeIp('::ffff:10.0.0.5'), '10.0.0.5');
    assert.equal(normalizeIp('::1'), '127.0.0.1');
    assert.equal(normalizeIp('fe80::1'), 'fe80::1');
    assert.equal(normalizeIp(undefined), '');
    // Ninguém monta o IP do pedido à mão (era assim no login, no cadastro, na recuperação
    // de senha e na sessão do aluno e na validação do certificado).
    const handMade = /normalizeIp\(\s*req\.ip\b/;
    const offenders = backendFiles().filter(file => handMade.test(withoutLineComments(fs.readFileSync(file, 'utf8'))))
        .map(file => path.relative(BACKEND, file).split(path.sep).join('/'));
    assert.deepEqual(offenders, [], 'use getClientIp(req) de utils/security.js');
    assert.equal(handMade.test("const ip = normalizeIp(req.ip || req.socket.remoteAddress);"), true, 'a procura acha a forma de antes');

    // D12 do G5 e conflito K18: só em common.js, exportado junto do roteador.
    const common = require('../../backend/routes/common.js');
    assert.equal(typeof common, 'function', 'o common.js continua exportando o roteador');
    assert.ok(Array.isArray(common.stack) && common.stack.length > 0, 'o roteador continua com as rotas');
    const { rejectInvalidBranding } = common;
    assert.equal(require('../../backend/utils/branding.js').rejectInvalidBranding, undefined, 'utils/branding.js não tem outra');
    const sent = [];
    const res = { status(code) { sent.push(code); return this; }, json(body) { sent.push(body); return this; } };
    assert.equal(rejectInvalidBranding(res, { primaryColor: '#123456' }), false);
    assert.deepEqual(sent, [], 'válida: não responde');
    assert.equal(rejectInvalidBranding(res, { interfacePreset: 'nao-existe' }), true);
    assert.equal(sent[0], 400);
    assert.equal(sent[1].code, 'INVALID_INTERFACE_PRESET');
    assert.equal(sent[1].field, 'interfacePreset');
    assert.equal(typeof sent[1].error, 'string');
    // A identidade da escola (adminSchools.js) usa a do common.js.
    const schools = fs.readFileSync(path.join(BACKEND, 'routes', 'adminSchools.js'), 'utf8');
    assert.match(schools, /\{\s*rejectInvalidBranding\s*\}\s*=\s*require\('\.\/common\.js'\)/, 'adminSchools.js não usa a do common.js');
});

test('[UC-DIVISAO-011] inferLegacyForumContext: a turma da dúvida antiga, gravada só quando pedido', () => {
    const db = require('../../backend/database.js');
    const { inferLegacyForumContext } = require('../../backend/utils/forumContext.js');
    const before = { students: db.memory.students, classes: db.memory.classes, courses: db.memory.courses };
    try {
        db.memory.courses = [{ id: 'DES', name: 'Desenvolvimento', structure: [{ id: 'm1', units: [{ apostilaKey: 'Apostila_1' }] }] }];
        db.memory.classes = [{ name: '1DES', courseId: 'DES' }, { name: '2DES', courseId: 'DES' }];
        db.memory.students = [
            { email: 'ana@x.local', classes: [{ name: '1DES', courseId: 'DES' }] },
            { email: 'bia@x.local', classes: [{ name: '1DES', courseId: 'DES' }, { name: '2DES', courseId: 'DES' }] },
        ];
        const legacy = { id: 'c1', key: 'Apostila_1', studentEmail: 'ANA@x.local' };
        assert.deepEqual(inferLegacyForumContext(legacy, { persist: false }), { courseId: 'DES', studentClass: '1DES' });
        assert.equal(legacy.studentClass, undefined, 'persist: false não grava');
        assert.deepEqual(inferLegacyForumContext(legacy), { courseId: 'DES', studentClass: '1DES' });
        assert.equal(legacy.studentClass, '1DES', 'a turma inferida fica gravada na dúvida');
        // Duas turmas possíveis: sem turma única, null.
        assert.equal(inferLegacyForumContext({ id: 'c2', key: 'geral', studentEmail: 'bia@x.local' }), null);
        // Dúvida nova: a turma gravada, sem consultar o aluno.
        assert.deepEqual(inferLegacyForumContext({ courseId: 'X', studentClass: 'Y' }), { courseId: 'X', studentClass: 'Y' });
        assert.equal(inferLegacyForumContext({ id: 'c3', key: 'geral', studentEmail: 'ninguem@x.local' }), null);
    } finally {
        Object.assign(db.memory, before);
    }
    const dbPath = path.resolve(db.dbPath);
    assert.ok(dbPath.startsWith(`${path.resolve(TEMP_ROOT)}${path.sep}`), `banco aberto fora da pasta temporária: ${dbPath}`);
});
