// Pacote de curso para dentro de um curso que já existe (fase 4, A2 / G3-L2, L4U; contrato
// C-G3-8: POST /api/admin/course-packages/(preview|import) com destino { courseId }).
// [UC-PACOTE-007] a pasta de material de fora (o pacote que ucPackagePlan.js monta da
//   test/fixtures/l4u/uc-exemplo) e o pacote de outro IClass entram num curso que já existe:
//   módulos no fim (id que colide ganha '_2'), disciplina nova ou juntada à de mesmo código e
//   nome (mesmo código com outro nome ganha código novo), chaves que colidem renomeadas,
//   Biblioteca do módulo remapeada, apostilas, avaliações e gabaritos novos bloqueados em cada
//   turma do curso; nada do que o curso, as turmas e os arquivos já tinham muda; prévia e
//   importação com course.manage, curso no escopo da conta e destino conferido pelo inputSchema;
//   auditoria com o destino e a origem 'material-externo'; tudo ou nada (gravação que falha,
//   pacote alterado, disciplina que passaria de 60 módulos, curso que passaria de 100
//   disciplinas, curso excluído).
//   O id de módulo que o curso já usou fora da estrutura (unidade extra de turma, avaliação
//   manual, cópia do encerramento, tarefa) não é reaproveitado.
// [UC-PACOTE-009] a Biblioteca que o pacote traz para um curso que já existe espera a
//   liberação: o PDF e os anexos do módulo novo só aparecem (lista, download, material de
//   apoio da tarefa que o aluno abre) quando uma apostila do módulo, na versão que a turma vê,
//   é liberada para a turma; o item que a equipe muda de lugar deixa de esperar; a equipe
//   escolhe o material na tarefa antes da liberação; o que já existia não muda.
// [UC-PACOTE-008] nenhuma importação de pacote (curso novo, para dentro de um curso, a mesma
//   unidade de novo) escreve por cima de uma apostila ou de uma avaliação que já existe: o
//   arquivo daqui fica igual, nenhuma versão vai para data/backups (não há o que guardar) e o
//   arquivo que aparece com o mesmo nome no meio da importação recusa com 409.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const request = require('supertest');
const AdmZip = require('adm-zip');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-pacote-no-curso-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const coursePackage = require('../../backend/utils/coursePackage.js');
const target = require('../../backend/utils/coursePackageTarget.js');
const { getStudentReleasedItems } = require('../../backend/middlewares.js');
const { effectiveStructure } = require('../../backend/utils/classContent.js');
const gradebook = require('../../backend/utils/gradebook.js');
const { visibleLibraryEntries } = require('../../backend/utils/studentLibrary.js');
const { waitsForRelease } = require('../../backend/utils/libraryRelease.js');
const { createApp } = require('../../backend/server.js');

const IMPORTACAO = path.join(__dirname, '..', '..', 'web', 'src', 'features', 'admin', 'importacao');
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'l4u', 'uc-exemplo');
const NOW = Date.UTC(2027, 0, 10);
const TAG = NOW.toString(36);

let app;
let ucPlan;
const adminToken = 'admin-token-pacote-no-curso';
const professorToken = 'professor-token-pacote-no-curso';
const coordToken = 'coord-token-pacote-no-curso';
const PROF = 'prof@no-curso.local';
const STUDENT = 'bia@no-curso.local';

const asAdmin = req => req.set('x-admin-session', adminToken);
const asProfessor = req => req.set('x-admin-session', professorToken);
const asCoord = req => req.set('x-admin-session', coordToken);
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const json = value => JSON.stringify(value);

const PDF = Buffer.from('%PDF-1.4\n% apoio do curso\n');
const APOSTILA_TEC = '# Introdução à web\n\nTexto que o professor já escreveu.\n';
const AVALIACAO_TEC = '# Avaliação de web\n\n1. O que é HTML?\n';

function seedMemory(memory) {
    memory.admins = [
        { email: 'admin@no-curso.local', name: 'Admin', role: 'admin', password: db.hashPassword('senha-administrativa') },
        { email: PROF, name: 'Professora', role: 'professor', password: db.hashPassword('senha-administrativa'), assignedSchoolIds: ['escola_a'], additionalPermissions: ['course.manage'] },
        { email: 'coord@no-curso.local', name: 'Coord', role: 'coordenacao', password: db.hashPassword('senha-administrativa'), assignedSchoolIds: ['escola_a'] },
    ];
    memory.adminSessions = {
        [adminToken]: { email: 'admin@no-curso.local', createdAt: Date.now(), lastSeen: Date.now() },
        [professorToken]: { email: PROF, createdAt: Date.now(), lastSeen: Date.now() },
        [coordToken]: { email: 'coord@no-curso.local', createdAt: Date.now(), lastSeen: Date.now() },
    };
    memory.schools = [{ id: 'escola_a', name: 'Escola A' }, { id: 'escola_b', name: 'Escola B' }];
    memory.courses = [
        {
            id: 'TEC', name: 'Técnico em Informática', description: 'Curso que já existe.', schoolId: 'escola_a', status: 'active', deleted: false, deletedAt: null,
            structure: [{ id: 'MOD1', name: 'Fundamentos', units: [{ id: '1', name: 'Introdução', apostilaKey: 'Apostila_TEC_1', avaliacaoKey: 'Avaliacao_TEC_1', files: [{ id: 'f1', name: 'apoio.pdf', path: '/uploads/apoio-tec.pdf', type: 'pdf' }] }] }],
            disciplinas: [{ id: 'WEB', nome: 'Web', cor: '#336699', cargaHoraria: 60, modulos: ['MOD1'] }],
            branding: { primaryColor: '#123456' },
            permitirImpressao: false,
        },
        {
            id: 'OUTRO', name: 'Outro curso', description: '', schoolId: 'escola_b', status: 'active', deleted: false, deletedAt: null,
            structure: [{ id: 'MOD1', name: 'Módulo do outro', units: [{ id: '1', name: 'Unidade do outro', apostilaKey: 'Apostila_OUTRO_1' }] }],
            disciplinas: [{ id: 'WEB', nome: 'Web design', cor: '' }],
        },
        { id: 'VELHO', name: 'Curso excluído', schoolId: 'escola_a', status: 'deleted', deleted: true, deletedAt: '2026-11-01T10:00:00.000Z', structure: [] },
    ];
    memory.classes = [
        { name: '1TEC', courseId: 'TEC', period: 'Noite', registrationEnabled: true, releasedItems: { Apostila_TEC_1: true, Avaliacao_TEC_1: false, Gabarito_Avaliacao_TEC_1: true }, onlineExamConfigs: {}, contentOverrides: { materials: {}, evaluations: {}, unitNames: {}, extraUnits: [], structure: null } },
        // Turma com estrutura própria e sem releasedItems (dado antigo).
        { name: '2TEC', courseId: 'TEC', period: 'Manhã', registrationEnabled: true, onlineExamConfigs: {}, contentOverrides: { materials: {}, evaluations: {}, unitNames: {}, extraUnits: [], structure: [{ id: 'MOD1', name: 'Fundamentos', units: [{ id: '1', name: 'Introdução', apostilaKey: 'Apostila_TEC_1' }] }] } },
        { name: '1OUT', courseId: 'OUTRO', period: 'Tarde', registrationEnabled: true, releasedItems: { Apostila_OUTRO_1: true }, onlineExamConfigs: {} },
    ];
    memory.evaluations = {
        Avaliacao_TEC_1: { key: 'Avaliacao_TEC_1', title: 'Avaliação de web', theme: '', rubric: '', questions: [{ number: 1, type: 'multiple_choice', points: 1, text: 'O que é HTML?', correctAnswer: 'A', alternatives: [{ letter: 'A', text: 'Linguagem de marcação', isCorrect: true }, { letter: 'B', text: 'Banco de dados', isCorrect: false }] }] },
    };
    memory.library = [
        { id: 'lib_tec_1', kind: 'file', courseId: 'TEC', studentClass: '', moduleId: 'MOD1', name: 'Apoio', originalName: 'apoio.pdf', filename: 'apoio-tec.pdf', url: '/uploads/apoio-tec.pdf', type: 'pdf', ext: '.pdf', size: PDF.length, description: '', tags: [], author: PROF, createdAt: 1, updatedAt: 1 },
    ];
    memory.questionBank = [];
    memory.students = [{ name: 'Bia', email: STUDENT, status: 'Ativo', classes: [{ name: '1TEC', courseId: 'TEC' }] }];
    memory.submissions = [];
    memory.examApplications = [];
    memory.auditLogs = [];
}

function writeFiles() {
    fs.rmSync(runtimePaths.CONTENT_DIR, { recursive: true, force: true });
    fs.rmSync(runtimePaths.UPLOADS_DIR, { recursive: true, force: true });
    fs.rmSync(runtimePaths.BACKUPS_DIR, { recursive: true, force: true });
    fs.mkdirSync(runtimePaths.CONTENT_DIR, { recursive: true });
    fs.mkdirSync(runtimePaths.UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(runtimePaths.CONTENT_DIR, 'Apostila_TEC_1.md'), APOSTILA_TEC);
    fs.writeFileSync(path.join(runtimePaths.CONTENT_DIR, 'Avaliacao_TEC_1.md'), AVALIACAO_TEC);
    fs.writeFileSync(path.join(runtimePaths.CONTENT_DIR, 'Apostila_OUTRO_1.md'), '# Do outro curso\n');
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, 'apoio-tec.pdf'), PDF);
}

function freshInstall() {
    writeFiles();
    seedMemory(db.memory);
}

function listTree(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? listTree(full).map(rel => `${entry.name}/${rel}`) : [entry.name];
    }).sort();
}

// sha256 de cada arquivo de uma pasta: { 'caminho': sha }.
function hashTree(dir) {
    return Object.fromEntries(listTree(dir).map(rel => [rel, sha(fs.readFileSync(path.join(dir, ...rel.split('/'))))]));
}

function memorySnapshot() {
    return json([db.memory.courses, db.memory.classes, db.memory.evaluations, db.memory.library, db.memory.questionBank]);
}

// A pasta de exemplo como { 'uc-exemplo/caminho': bytes }, com o CRLF de um checkout do
// Windows voltando para LF nos arquivos de texto (como em pacote-uc-navegador.test.js).
function fixtureMap() {
    const map = {};
    (function walk(dir) {
        for (const name of fs.readdirSync(dir).sort()) {
            const full = path.join(dir, name);
            if (fs.statSync(full).isDirectory()) { walk(full); continue; }
            let data = fs.readFileSync(full);
            if (!data.subarray(0, 8000).includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
            map[`uc-exemplo/${path.relative(FIXTURE, full).split(path.sep).join('/')}`] = new Uint8Array(data);
        }
    })(FIXTURE);
    return map;
}

async function buildFixturePackage(options = {}) {
    const built = await ucPlan.buildUnitPackage(ucPlan.sourceFromMap(fixtureMap(), { name: 'uc-exemplo.zip' }), { now: NOW, ...options });
    return { ...built, buffer: Buffer.from(await built.blob.arrayBuffer()) };
}

async function postPackage(url, buffer, fields = {}, as = asAdmin) {
    let req = as(request(app).post(url));
    Object.entries(fields).forEach(([key, value]) => { req = req.field(key, value); });
    return req.attach('arquivo', buffer, 'uc-exemplo.iclass-curso.zip');
}

const dirs = () => ({ contentDir: runtimePaths.CONTENT_DIR, uploadsDir: runtimePaths.UPLOADS_DIR, archiveDir: runtimePaths.ARCHIVE_DIR });
const course = id => db.memory.courses.find(item => item.id === id);
const klass = name => db.memory.classes.find(item => item.name === name);

let fixturePackage;
test.before(async () => {
    await db.init();
    app = createApp();
    ucPlan = await import(pathToFileURL(path.join(IMPORTACAO, 'ucPackagePlan.js')).href);
    fixturePackage = await buildFixturePackage();
    freshInstall();
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const APOSTILAS = [`Apostila_LOGP_SA1_1_${TAG}`, `Apostila_LOGP_SA2_1_${TAG}`, `Apostila_LOGP_SA2_2_${TAG}`];

test('[UC-PACOTE-007] prévia com destino: diz os módulos, a disciplina e as turmas do curso que já existe, sem gravar nada', async () => {
    freshInstall();
    const before = memorySnapshot();
    const files = hashTree(runtimePaths.CONTENT_DIR);
    const res = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    assert.equal(res.status, 200, json(res.body));
    assert.equal(res.body.sha256, sha(fixturePackage.buffer));
    assert.deepEqual(res.body.origem, { tipo: 'material-externo', perfil: 'unidade-curricular' });
    assert.equal(res.body.sugestao, null, 'nenhum curso novo: sem sugestão de código');
    assert.deepEqual(res.body.turmasModelo, []);
    assert.equal(res.body.conflitos.cursoExiste, false);
    assert.equal(res.body.conflitos.chavesRenomeadas, 0);
    assert.deepEqual(res.body.destino, {
        courseId: 'TEC',
        nome: 'Técnico em Informática',
        modulos: [
            { id: 'LOGP_SA1', nome: 'SA1 · Algoritmos', unidades: 1 },
            { id: 'LOGP_SA2', nome: 'SA2 · Variáveis e tipos', unidades: 2 },
        ],
        disciplinas: [{ id: 'LOGP', nome: 'Introdução à Lógica de Programação', acao: 'nova', modulos: ['LOGP_SA1', 'LOGP_SA2'] }],
        turmasBloqueadas: ['1TEC', '2TEC'],
        turmasComEstruturaPropria: ['2TEC'],
        bibliotecaEsperaLiberacao: 4,
    });
    assert.deepEqual(res.body.avisos, [
        'A turma 2TEC tem estrutura própria (montada só para ela) e não vai mostrar os módulos novos.',
        '4 itens da Biblioteca do pacote ficam escondidos dos alunos até uma apostila do módulo deles ser liberada para a turma inteira (em Materiais).',
    ]);
    assert.equal(res.body.contagens.turmasModelo, 0);
    assert.equal(memorySnapshot(), before, 'a prévia não grava');
    assert.deepEqual(hashTree(runtimePaths.CONTENT_DIR), files);
    assert.equal(audits('course_package_imported').length, 0);
    // A prévia sem destino continua a de antes (curso novo, com o código sugerido).
    const plain = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer);
    assert.equal(plain.status, 200, json(plain.body));
    assert.equal(plain.body.sugestao.newId, 'LOGP');
    assert.equal(plain.body.destino, undefined);
});

test('[UC-PACOTE-007] importar a pasta de material de fora num curso que já existe: módulos no fim, disciplina, Biblioteca do módulo e apostilas bloqueadas; nada do que existe muda', async () => {
    freshInstall();
    const tecBefore = JSON.parse(json(course('TEC')));
    const otherBefore = json([course('OUTRO'), klass('1OUT')]);
    const evaluationsBefore = json(db.memory.evaluations);
    const libraryBefore = json(db.memory.library);
    const releasedBefore = json(klass('1TEC').releasedItems);
    const contentBefore = hashTree(runtimePaths.CONTENT_DIR);
    const uploadsBefore = hashTree(runtimePaths.UPLOADS_DIR);
    const coursesCount = db.memory.courses.length;
    const classesCount = db.memory.classes.length;

    const preview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    const res = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' });
    assert.equal(res.status, 200, json(res.body));
    assert.deepEqual(res.body.course, { id: 'TEC', name: 'Técnico em Informática' });
    assert.deepEqual(res.body.destino.modulos.map(module => module.id), ['LOGP_SA1', 'LOGP_SA2']);
    assert.equal(res.body.contagens.turmasModelo, 0);
    assert.equal(db.memory.courses.length, coursesCount, 'nenhum curso novo');
    assert.equal(db.memory.classes.length, classesCount, 'nenhuma turma nova');

    // O curso: o que tinha fica igual e os módulos novos vão para o fim.
    const tec = course('TEC');
    ['id', 'name', 'description', 'schoolId', 'status', 'branding', 'permitirImpressao'].forEach(field => assert.deepEqual(tec[field], tecBefore[field], field));
    assert.equal(tec.structure.length, 3);
    assert.deepEqual(tec.structure[0], tecBefore.structure[0], 'o módulo que já existia não muda');
    assert.deepEqual(tec.structure.slice(1).map(module => [module.id, module.name, module.units.map(unit => unit.apostilaKey)]), [
        ['LOGP_SA1', 'SA1 · Algoritmos', [APOSTILAS[0]]],
        ['LOGP_SA2', 'SA2 · Variáveis e tipos', [APOSTILAS[1], APOSTILAS[2]]],
    ]);
    // A página web da unidade fica citada em unit.files com o arquivo gravado.
    tec.structure[2].units.forEach(unit => unit.files.forEach(file => assert.ok(fs.existsSync(path.join(runtimePaths.UPLOADS_DIR, path.basename(file.path))), file.path)));
    // Disciplina: a que existia igual, a da unidade no fim, com os módulos novos.
    assert.deepEqual(tec.disciplinas[0], tecBefore.disciplinas[0]);
    assert.deepEqual(tec.disciplinas.slice(1), [{ id: 'LOGP', nome: 'Introdução à Lógica de Programação', cor: '', cargaHoraria: 40, professor: 'Professora Exemplo', modulos: ['LOGP_SA1', 'LOGP_SA2'] }]);

    // Biblioteca: o item que existia igual; os novos no curso TEC, no módulo novo, com o que
    // é da equipe escondido.
    assert.equal(json(db.memory.library[0]), json(JSON.parse(libraryBefore)[0]));
    const added = db.memory.library.slice(1);
    assert.equal(added.length, 6);
    added.forEach(entry => {
        assert.equal(entry.courseId, 'TEC');
        assert.equal(entry.studentClass, '');
        assert.ok(['LOGP_SA1', 'LOGP_SA2', ''].includes(entry.moduleId), entry.moduleId);
        assert.ok(fs.existsSync(path.join(runtimePaths.UPLOADS_DIR, entry.filename)), entry.filename);
    });
    assert.deepEqual(added.filter(entry => entry.moduleId === 'LOGP_SA1').map(entry => entry.originalName).sort(), ['apostila.pdf', 'apostila_professor.md', 'lista-exercicios.pdf', 'notas.csv']);
    assert.deepEqual(added.filter(entry => entry.hidden === true).map(entry => entry.originalName).sort(), ['apostila_professor.md', 'plano-de-ensino.md']);
    assert.ok(!added.some(entry => entry.moduleId === 'MOD1'), 'nada cai no módulo que já existia');

    // Liberação: as apostilas novas bloqueadas nas duas turmas; o resto como estava.
    const released = klass('1TEC').releasedItems;
    assert.deepEqual(Object.fromEntries(Object.entries(released).filter(([key]) => !APOSTILAS.includes(key))), JSON.parse(releasedBefore));
    APOSTILAS.forEach(key => {
        assert.equal(released[key], false, key);
        assert.equal(klass('2TEC').releasedItems[key], false, `2TEC ${key}`);
    });
    const forStudent = getStudentReleasedItems(klass('1TEC'), STUDENT);
    APOSTILAS.forEach(key => assert.equal(forStudent[key], false, `o aluno não vê ${key} antes de o professor liberar`));
    assert.equal(forStudent.Apostila_TEC_1, true, 'a apostila que já era liberada continua');
    assert.deepEqual(klass('2TEC').contentOverrides.structure, tecBefore.structure.slice(0, 1).map(module => ({ ...module, units: [{ id: '1', name: 'Introdução', apostilaKey: 'Apostila_TEC_1' }] })), 'a estrutura própria da 2TEC não muda');

    // Os arquivos e as avaliações daqui não mudam; o outro curso também não.
    Object.entries(contentBefore).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, ...rel.split('/')))), hash, rel));
    Object.entries(uploadsBefore).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.UPLOADS_DIR, rel))), hash, rel));
    APOSTILAS.forEach(key => assert.ok(fs.existsSync(path.join(runtimePaths.CONTENT_DIR, `${key}.md`)), key));
    assert.equal(json(db.memory.evaluations), evaluationsBefore);
    assert.equal(json([course('OUTRO'), klass('1OUT')]), otherBefore);

    // Auditoria: o destino e a origem, na mesma gravação.
    const logged = audits('course_package_imported');
    assert.equal(logged.length, 1);
    assert.equal(logged[0].courseId, 'TEC');
    assert.equal(logged[0].category, 'academic');
    assert.equal(logged[0].details.destino, 'curso-existente');
    assert.equal(logged[0].details.origem, 'material-externo');
    assert.equal(logged[0].details.perfil, 'unidade-curricular');
    assert.equal(logged[0].details.origemCodigo, 'LOGP');
    assert.equal(logged[0].details.sha256, preview.body.sha256);
    assert.deepEqual(logged[0].details.modulos.map(module => module.id), ['LOGP_SA1', 'LOGP_SA2']);
    assert.deepEqual(logged[0].details.disciplinas.map(item => [item.id, item.acao]), [['LOGP', 'nova']]);
    assert.deepEqual(logged[0].details.turmasBloqueadas, ['1TEC', '2TEC']);
    assert.equal(logged[0].details.bibliotecaEsperaLiberacao, 4);
    assert.equal(logged[0].details.schoolId, undefined);
    assert.deepEqual(fs.readdirSync(path.join(runtimePaths.DATA_DIR, '.pacotes-curso', 'envios')), [], 'o envio não fica guardado');
});

test('[UC-PACOTE-007] [UC-PACOTE-008] a mesma unidade importada de novo: chaves e módulos com nome novo, módulos juntados à disciplina e nada escrito por cima', async () => {
    freshInstall();
    const first = await coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'TEC' }, now: NOW });
    const afterFirst = hashTree(runtimePaths.CONTENT_DIR);
    const uploadsAfterFirst = hashTree(runtimePaths.UPLOADS_DIR);
    const firstLibrary = json(db.memory.library);
    const firstStructure = json(course('TEC').structure);

    const preview = await coursePackage.previewCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'TEC' } });
    assert.equal(preview.conflitos.chavesRenomeadas, 3);
    assert.deepEqual(preview.destino.modulos.map(module => [module.id, module.de]), [['LOGP_SA1_2', 'LOGP_SA1'], ['LOGP_SA2_2', 'LOGP_SA2']]);
    assert.deepEqual(preview.destino.disciplinas, [{ id: 'LOGP', nome: 'Introdução à Lógica de Programação', acao: 'juntada', modulos: ['LOGP_SA1_2', 'LOGP_SA2_2'] }]);
    assert.ok(preview.avisos.includes('A disciplina Introdução à Lógica de Programação (LOGP) já existe neste curso: os 2 módulos novos entram nela.'), json(preview.avisos));

    const second = await coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'TEC' }, expectedSha256: preview.sha256, now: NOW });
    assert.deepEqual(second.renomeadas, APOSTILAS.map(key => ({ de: key, para: `${key}_TEC` })));
    const tec = course('TEC');
    assert.equal(json(tec.structure.slice(0, 3)), firstStructure, 'os módulos da primeira importação não mudam');
    assert.deepEqual(tec.structure.slice(3).map(module => [module.id, module.units.map(unit => unit.apostilaKey)]), [
        ['LOGP_SA1_2', [`${APOSTILAS[0]}_TEC`]],
        ['LOGP_SA2_2', [`${APOSTILAS[1]}_TEC`, `${APOSTILAS[2]}_TEC`]],
    ]);
    assert.deepEqual(tec.disciplinas.map(item => [item.id, item.modulos]), [['WEB', ['MOD1']], ['LOGP', ['LOGP_SA1', 'LOGP_SA2', 'LOGP_SA1_2', 'LOGP_SA2_2']]]);
    assert.equal(tec.disciplinas[1].cargaHoraria, 40);
    // A Biblioteca da primeira importação fica; a nova vai para os módulos novos.
    assert.equal(json(db.memory.library.slice(0, 7)), firstLibrary);
    assert.deepEqual([...new Set(db.memory.library.slice(7).map(entry => entry.moduleId))].sort(), ['', 'LOGP_SA1_2', 'LOGP_SA2_2']);
    // Nada por cima: cada arquivo que já estava fica igual, os anexos iguais são
    // reaproveitados e nenhuma versão anterior foi para data/backups (não há o que guardar).
    Object.entries(afterFirst).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, ...rel.split('/')))), hash, rel));
    Object.entries(uploadsAfterFirst).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.UPLOADS_DIR, rel))), hash, rel));
    assert.equal(second.arquivosReaproveitados, 10);
    assert.deepEqual(second.arquivosRenomeados, []);
    assert.deepEqual(listTree(runtimePaths.BACKUPS_DIR), []);
    APOSTILAS.forEach(key => {
        assert.equal(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, `${key}_TEC.md`), 'utf8'), fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, `${key}.md`), 'utf8'));
        assert.equal(klass('1TEC').releasedItems[`${key}_TEC`], false);
    });
    assert.equal(first.course, second.course, 'o mesmo curso');
});

test('[UC-PACOTE-007] pacote de outro IClass num curso de outra escola: avaliação e gabarito bloqueados, módulo e disciplina com id novo, o que é do curso fica de fora', async () => {
    freshInstall();
    const built = await coursePackage.exportCoursePackage(db.memory, 'TEC', dirs());
    const outroBefore = JSON.parse(json(course('OUTRO')));
    const contentBefore = hashTree(runtimePaths.CONTENT_DIR);

    const preview = await postPackage('/api/admin/course-packages/preview', built.buffer, { 'destino[courseId]': 'OUTRO' });
    assert.equal(preview.status, 200, json(preview.body));
    assert.deepEqual(preview.body.origem, { tipo: 'pacote-iclass' });
    assert.deepEqual(preview.body.destino.modulos, [{ id: 'MOD1_2', de: 'MOD1', nome: 'Fundamentos', unidades: 1 }]);
    assert.deepEqual(preview.body.destino.disciplinas, [{ id: 'WEB2', de: 'WEB', nome: 'Web', acao: 'renomeada', modulos: ['MOD1_2'] }]);
    assert.deepEqual(preview.body.avisos, [
        'O curso Outro curso continua com o que já tem: identidade visual e impressão da apostila do pacote não entram.',
        'As turmas modelo do pacote (1TEC e 2TEC) não são criadas ao importar para um curso que já existe.',
        '1 item da Biblioteca do pacote fica escondido dos alunos até uma apostila do módulo dele ser liberada para a turma inteira (em Materiais).',
        'Já existe outra disciplina com o código WEB neste curso: a do pacote (Web) entra como WEB2.',
    ]);
    // Turmas modelo não entram: a contagem da prévia diz 0, como a da importação.
    assert.deepEqual(preview.body.turmasModelo, []);
    assert.equal(preview.body.contagens.turmasModelo, 0);

    const res = await postPackage('/api/admin/course-packages/import', built.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'OUTRO' });
    assert.equal(res.status, 200, json(res.body));
    const outro = course('OUTRO');
    assert.deepEqual(outro.structure[0], outroBefore.structure[0]);
    assert.deepEqual(outro.structure[1].units.map(unit => [unit.apostilaKey, unit.avaliacaoKey, unit.files[0].path]), [['Apostila_TEC_1_OUTRO', 'Avaliacao_TEC_1_OUTRO', '/uploads/apoio-tec.pdf']]);
    assert.equal(outro.structure[1].id, 'MOD1_2');
    ['name', 'description', 'schoolId'].forEach(field => assert.deepEqual(outro[field], outroBefore[field], field));
    assert.equal(outro.branding, undefined, 'a identidade visual do pacote não entra');
    assert.equal(outro.permitirImpressao, undefined);
    assert.deepEqual(outro.disciplinas, [{ id: 'WEB', nome: 'Web design', cor: '' }, { id: 'WEB2', nome: 'Web', cor: '#336699', cargaHoraria: 60, modulos: ['MOD1_2'] }]);
    // A avaliação entra com chave nova e o gabarito; prova e gabarito bloqueados na turma.
    assert.equal(db.memory.evaluations.Avaliacao_TEC_1_OUTRO.questions[0].correctAnswer, 'A');
    assert.deepEqual(klass('1OUT').releasedItems, { Apostila_OUTRO_1: true, Apostila_TEC_1_OUTRO: false, Avaliacao_TEC_1_OUTRO: false, Gabarito_Avaliacao_TEC_1_OUTRO: false });
    // A Biblioteca do módulo vai para o módulo com o id novo, no curso de destino.
    const libraryEntry = db.memory.library.find(entry => entry.courseId === 'OUTRO');
    assert.equal(libraryEntry.moduleId, 'MOD1_2');
    assert.equal(libraryEntry.filename, 'apoio-tec.pdf', 'o mesmo arquivo é reaproveitado');
    assert.equal(db.memory.classes.filter(cls => cls.courseId === 'OUTRO').length, 1, 'turma modelo não é criada');
    // O curso de origem e os arquivos daqui não mudam.
    Object.entries(contentBefore).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, ...rel.split('/')))), hash, rel));
    assert.equal(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, 'Apostila_TEC_1_OUTRO.md'), 'utf8'), APOSTILA_TEC);
    const logged = audits('course_package_imported').at(-1);
    assert.equal(logged.courseId, 'OUTRO');
    assert.equal(logged.details.origem, 'pacote-iclass');
    assert.equal(logged.details.perfil, undefined);
    assert.deepEqual(logged.details.disciplinas.map(item => [item.id, item.acao, item.de]), [['WEB2', 'renomeada', 'WEB']]);

    // Como curso novo, a auditoria diz o destino 'curso-novo' e a origem.
    const again = await postPackage('/api/admin/course-packages/preview', built.buffer);
    const asNew = await postPackage('/api/admin/course-packages/import', built.buffer, { sha256: again.body.sha256, newId: 'TEC2', newName: 'Técnico (cópia)' });
    assert.equal(asNew.status, 200, json(asNew.body));
    const newLogged = audits('course_package_imported').at(-1);
    assert.equal(newLogged.courseId, 'TEC2');
    assert.equal(newLogged.details.destino, 'curso-novo');
    assert.equal(newLogged.details.origem, 'pacote-iclass');
    assert.equal(newLogged.details.schoolId, 'escola_a');
});

test('[UC-PACOTE-007] tudo ou nada: gravação que falha, pacote alterado, disciplina cheia, curso com 100 disciplinas e curso excluído não mudam nada', async () => {
    freshInstall();
    const before = memorySnapshot();
    const contentBefore = listTree(runtimePaths.CONTENT_DIR);
    const uploadsBefore = listTree(runtimePaths.UPLOADS_DIR);
    const auditsBefore = db.memory.auditLogs.length;
    const nothingChanged = message => {
        assert.equal(memorySnapshot(), before, message);
        assert.deepEqual(listTree(runtimePaths.CONTENT_DIR), contentBefore, `${message}: content/`);
        assert.deepEqual(listTree(runtimePaths.UPLOADS_DIR), uploadsBefore, `${message}: uploads/`);
        assert.equal(db.memory.auditLogs.length, auditsBefore, `${message}: auditoria`);
    };

    // 1) A gravação do banco falha: os módulos, a disciplina, o bloqueio nas turmas, a
    // Biblioteca, os arquivos novos e a entrada da auditoria saem; 503 de "tente de novo".
    const preview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    const originalSave = db.save;
    let failedOnly = null;
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('courses')) {
            failedOnly = options.only;
            const error = new Error('Não foi possível gravar os dados agora.');
            error.code = 'ICLASS_DB_WRITE';
            return Promise.reject(error);
        }
        return originalSave.call(this, options);
    };
    let res;
    try {
        res = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' });
    } finally {
        db.save = originalSave;
    }
    assert.equal(res.status, 503, json(res.body));
    assert.equal(res.body.retryable, true);
    assert.ok(failedOnly.includes('classes') && failedOnly.includes('auditLogs'), 'as turmas e a auditoria vão na mesma gravação');
    nothingChanged('gravação que falha');

    // 2) Pacote alterado (um arquivo que não confere com o manifesto): 400 e nada gravado.
    const zip = new AdmZip(fixturePackage.buffer);
    const manifest = JSON.parse(zip.readAsText('manifest.json'));
    const victim = manifest.arquivos.find(item => item.tipo === 'conteudo');
    zip.updateFile(victim.caminho, Buffer.from('# outro texto, do mesmo tamanho? não\n'));
    const tampered = await postPackage('/api/admin/course-packages/import', zip.toBuffer(), { sha256: 'c'.repeat(64), 'destino[courseId]': 'TEC' });
    assert.equal(tampered.status, 400, json(tampered.body));
    assert.equal(tampered.body.code, 'invalid_package');
    nothingChanged('pacote alterado');

    // 3) A disciplina de mesmo código e nome passaria de 60 módulos: recusa antes de gravar.
    const fullDiscipline = { id: 'LOGP', nome: 'Introdução à lógica de programação', cor: '', modulos: Array.from({ length: 59 }, (item, index) => `ANTIGO_${index + 1}`) };
    course('TEC').disciplinas.push(fullDiscipline);
    const fullBefore = memorySnapshot();
    await assert.rejects(
        coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'TEC' } }),
        error => error instanceof coursePackage.CoursePackageError && error.code === 'target_too_many_modules' && /mais de 60 módulos/.test(error.message),
    );
    assert.equal(memorySnapshot(), fullBefore);
    assert.deepEqual(listTree(runtimePaths.CONTENT_DIR), contentBefore, 'nenhum arquivo e nenhuma pasta temporária');
    assert.deepEqual(listTree(runtimePaths.UPLOADS_DIR), uploadsBefore);
    course('TEC').disciplinas.pop();

    // 3b) O curso já tem 100 disciplinas (o limite da tela Disciplinas, que manda a lista
    // inteira de volta): a disciplina do pacote não entra e nada é gravado.
    const ninetyNine = Array.from({ length: 99 }, (item, index) => ({ id: `D${index + 1}`, nome: `Disciplina ${index + 1}`, cor: '' }));
    course('TEC').disciplinas.push(...ninetyNine);
    const hundredBefore = memorySnapshot();
    const tooMany = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' });
    assert.equal(tooMany.status, 400, json(tooMany.body));
    assert.equal(tooMany.body.code, 'target_too_many_disciplinas');
    assert.equal(tooMany.body.error, 'O curso ficaria com 101 disciplinas, e o limite é 100. Junte ou tire disciplinas em Disciplinas, ou importe para outro curso.');
    assert.equal(memorySnapshot(), hundredBefore);
    assert.deepEqual(listTree(runtimePaths.CONTENT_DIR), contentBefore, '100 disciplinas: content/');
    assert.deepEqual(listTree(runtimePaths.UPLOADS_DIR), uploadsBefore);
    // A mesma disciplina importada de novo (juntada, sem disciplina nova) ainda cabe.
    course('TEC').disciplinas.splice(-1, 1, { id: 'LOGP', nome: 'Introdução à Lógica de Programação', cor: '', modulos: [] });
    const joinedPlan = target.planIntoCourse(db.memory, course('TEC'), { structure: [], disciplinas: [{ id: 'LOGP', nome: 'Introdução à Lógica de Programação', cor: '', modulos: [] }], turmasModelo: [] }, { materialKeys: new Map(), evaluationKeys: new Map() });
    assert.equal(joinedPlan.problem, undefined);
    assert.equal(course('TEC').disciplinas.length, 100);
    course('TEC').disciplinas.splice(1);

    // 4) Curso de destino excluído (ou que não existe): 404 na prévia, na importação e na função.
    for (const courseId of ['VELHO', 'NAO_EXISTE']) {
        const refusedPreview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': courseId });
        assert.equal(refusedPreview.status, 404, json(refusedPreview.body));
        assert.equal(refusedPreview.body.code, 'target_not_found');
        assert.equal(refusedPreview.body.field, 'destino.courseId');
        const refusedImport = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': courseId });
        assert.equal(refusedImport.status, 404, json(refusedImport.body));
    }
    await assert.rejects(
        coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'VELHO' } }),
        error => error instanceof coursePackage.CoursePackageError && error.status === 404 && error.code === 'target_not_found',
    );
    nothingChanged('curso excluído');
});

test('[UC-PACOTE-007] permissão, escopo e inputSchema: course.manage, curso de destino da conta, coordenação só consulta, destino só { courseId }', async () => {
    freshInstall();
    const preview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' }, asProfessor);
    assert.equal(preview.status, 200, json(preview.body));
    const auditsBefore = db.memory.auditLogs.length;
    const memoryBefore = memorySnapshot();

    // Curso de outra escola: 403, na prévia e na importação.
    const outsidePreview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'OUTRO' }, asProfessor);
    assert.equal(outsidePreview.status, 403, json(outsidePreview.body));
    assert.equal(outsidePreview.body.field, 'destino.courseId');
    const outsideImport = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'OUTRO' }, asProfessor);
    assert.equal(outsideImport.status, 403, json(outsideImport.body));
    // Coordenação: só consulta.
    const coord = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' }, asCoord);
    assert.equal(coord.status, 403);
    assert.equal(coord.body.code, 'read_only_account');
    // Destino em formato errado, vazio, junto com código de curso novo, e arquivo de outra prévia.
    const asText = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { destino: 'TEC' });
    assert.equal(asText.status, 400, json(asText.body));
    assert.equal(asText.body.field, 'destino');
    const empty = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': '  ' });
    assert.equal(empty.status, 400, json(empty.body));
    assert.equal(empty.body.field, 'destino.courseId');
    const tooLong = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'X'.repeat(201) });
    assert.equal(tooLong.status, 400, json(tooLong.body));
    const ambiguous = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC', newId: 'LOGP', newName: 'Lógica' });
    assert.equal(ambiguous.status, 400, json(ambiguous.body));
    assert.equal(ambiguous.body.code, 'target_ambiguous');
    assert.equal(ambiguous.body.field, 'newId');
    // Dentro do destino, só courseId; junto com o destino, nada do que é de curso novo (a escola
    // e as turmas modelo também: antes passavam e eram ignorados sem aviso).
    for (const url of ['/api/admin/course-packages/preview', '/api/admin/course-packages/import']) {
        const extra = await postPackage(url, fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC', 'destino[outro]': 'x' });
        assert.equal(extra.status, 400, `${url}: ${json(extra.body)}`);
        assert.equal(extra.body.field, 'destino.outro');
        // Texto para quem usa a tela, sem o nome técnico do campo.
        assert.equal(extra.body.error, 'Para escolher o curso de destino, mande só o código do curso, sem outro dado junto.');
    }
    for (const [field, value] of [['schoolId', 'escola_zzz'], ['incluirTurmasModelo', 'sim'], ['newName', 'Lógica']]) {
        const mixed = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC', [field]: value });
        assert.equal(mixed.status, 400, `${field}: ${json(mixed.body)}`);
        assert.equal(mixed.body.code, 'target_ambiguous', field);
        assert.equal(mixed.body.field, field);
    }
    const changed = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: 'a'.repeat(64), 'destino[courseId]': 'TEC' }, asProfessor);
    assert.equal(changed.status, 409, json(changed.body));
    assert.equal(changed.body.code, 'import_changed');
    const noSha = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    assert.equal(noSha.status, 400, json(noSha.body));
    assert.equal(noSha.body.field, 'sha256');
    assert.equal(db.memory.auditLogs.length, auditsBefore, 'a prévia e as recusas não gravam na auditoria');
    assert.equal(memorySnapshot(), memoryBefore);

    // A professora com course.manage importa para o curso da escola dela.
    // 'nao' nas turmas modelo combina com o destino e passa.
    const done = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC', incluirTurmasModelo: 'nao' }, asProfessor);
    assert.equal(done.status, 200, json(done.body));
    assert.equal(audits('course_package_imported').at(-1).actor, PROF);
    // Sem course.manage, nem a prévia.
    db.memory.admins.find(account => account.email === PROF).additionalPermissions = [];
    const noPermission = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' }, asProfessor);
    assert.equal(noPermission.status, 403);
});

test('[UC-PACOTE-008] importar como curso novo na mesma instalação não escreve por cima de nada; o arquivo que aparece no meio recusa com 409', async () => {
    freshInstall();
    const built = await coursePackage.exportCoursePackage(db.memory, 'TEC', dirs());
    const contentBefore = hashTree(runtimePaths.CONTENT_DIR);
    const result = await coursePackage.importCoursePackage(built.buffer, { memory: db.memory, ...dirs(), newId: 'TEC2', newName: 'Técnico 2' });
    assert.deepEqual(result.renomeadas.map(item => item.para).sort(), ['Apostila_TEC_1_TEC2', 'Avaliacao_TEC_1_TEC2']);
    Object.entries(contentBefore).forEach(([rel, hash]) => assert.equal(sha(fs.readFileSync(path.join(runtimePaths.CONTENT_DIR, ...rel.split('/')))), hash, rel));
    assert.equal(db.memory.evaluations.Avaliacao_TEC_1.key, 'Avaliacao_TEC_1', 'a avaliação daqui não é trocada');
    assert.deepEqual(listTree(runtimePaths.BACKUPS_DIR), [], 'nada foi sobrescrito: nenhuma versão a guardar');

    // Outro programa (ou outra importação) grava um .md com o nome planejado entre o plano e o
    // link: a importação recusa, o arquivo do outro fica e nada desta importação sobra.
    for (const destino of [null, { courseId: 'TEC' }]) {
        freshInstall();
        const before = memorySnapshot();
        const originalLink = fs.linkSync;
        let raced = null;
        fs.linkSync = function racingLink(source, dest) {
            if (!raced && String(dest).endsWith('.md')) {
                raced = dest;
                fs.writeFileSync(dest, 'TEXTO DE OUTRO PROGRAMA');
            }
            return originalLink.call(this, source, dest);
        };
        const options = destino ? { destino } : { newId: 'TEC3', newName: 'Técnico 3' };
        try {
            await assert.rejects(
                coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), ...options }),
                error => error instanceof coursePackage.CoursePackageError && error.status === 409 && error.code === 'import_conflict',
            );
        } finally {
            fs.linkSync = originalLink;
        }
        assert.ok(raced, 'o link do .md foi tentado');
        assert.equal(fs.readFileSync(raced, 'utf8'), 'TEXTO DE OUTRO PROGRAMA', 'o arquivo que apareceu não é trocado');
        assert.equal(memorySnapshot(), before);
        assert.deepEqual(listTree(runtimePaths.CONTENT_DIR).filter(rel => !rel.startsWith('Apostila_TEC_1') && !rel.startsWith('Avaliacao_TEC_1') && !rel.startsWith('Apostila_OUTRO_1')), [path.basename(raced)], 'só o arquivo do outro programa');
        assert.deepEqual(listTree(runtimePaths.UPLOADS_DIR), ['apoio-tec.pdf']);
        fs.rmSync(raced, { force: true });
    }
});

// coursePackageTarget.js direto: o código novo da disciplina, o dado antigo com módulo em
// duas disciplinas e o undo que devolve tudo como estava (só o que a importação pôs).
test('[UC-PACOTE-007] coursePackageTarget: código novo da disciplina, dado antigo aceito e undo exato', () => {
    const data = {
        structure: [{ id: 'SA1', name: 'SA1', units: [{ id: '1', apostilaKey: 'Apostila_X_1' }] }, { name: 'Sem id', units: [] }],
        disciplinas: [{ id: 'RCOMP1', nome: 'Redes', cor: '', modulos: ['SA1', 'NAO_VEIO'] }, { id: 'ABCDEFGHIJKLMNOP', nome: 'Longa', cor: '' }],
        turmasModelo: [],
    };
    const memory = {
        courses: [{ id: 'C', name: 'Curso', structure: [{ id: 'sa1', name: 'Antigo', units: [] }], disciplinas: [
            { id: 'RCOMP1', nome: 'Outra', cor: '', modulos: ['sa1'] },
            { id: 'ABCDEFGHIJKLMNOP', nome: 'Outra longa', cor: '' },
            // Dado antigo: o mesmo módulo em duas disciplinas não impede a importação.
            { id: 'VELHA', nome: 'Velha', cor: '', modulos: ['sa1', 'MODULO_2'] },
        ] }],
        // T2: dado antigo sem releasedItems e com estrutura própria que usa o id 'MODULO'.
        classes: [{ name: 'T1', courseId: 'C', releasedItems: { Apostila_X_1: true } }, { name: 'T2', courseId: 'C', contentOverrides: { structure: [{ id: 'MODULO', name: 'Só da T2', units: [] }] } }],
        library: [{ courseId: 'C', moduleId: 'SA1_2' }],
    };
    const before = json(memory);
    const resolved = target.resolveTargetCourse(memory, { courseId: 'C' });
    assert.equal(resolved.keySuffix, 'C');
    const remapped = { materialKeys: new Map([['Apostila_X_1', 'Apostila_X_1']]), evaluationKeys: new Map() };
    const plan = target.planIntoCourse(memory, resolved.course, data, remapped);
    assert.equal(plan.problem, undefined);
    assert.deepEqual(plan.moduleIds, ['SA1_3', 'MODULO_3'], "'sa1' (sem diferença de maiúsculas), 'SA1_2' (na Biblioteca), 'MODULO' (na estrutura própria da T2) e 'MODULO_2' (numa disciplina) já são usados");
    assert.deepEqual(plan.disciplinas.report.map(item => [item.id, item.acao, item.modulos]), [['RCOMP1_2', 'renomeada', ['SA1_3']], ['ABCDEFGHIJKLMNO2', 'renomeada', []]]);
    const applied = target.applyIntoCourse(memory, plan, data.structure);
    assert.deepEqual(memory.courses[0].structure.map(module => module.id), ['sa1', 'SA1_3', 'MODULO_3']);
    assert.equal(memory.classes[0].releasedItems.Apostila_X_1, false, 'a entrada antiga com a mesma chave fica bloqueada');
    assert.deepEqual(memory.classes[1].releasedItems, { Apostila_X_1: false });
    applied.undo();
    assert.equal(json(memory), before, 'o undo devolve o curso, as disciplinas e as turmas como estavam');

    // Undo depois de outra rota ter trocado a lista de disciplinas: tira só o que entrou.
    const again = target.applyIntoCourse(memory, target.planIntoCourse(memory, memory.courses[0], data, remapped), data.structure);
    memory.courses[0].disciplinas = memory.courses[0].disciplinas.concat([{ id: 'NOVA', nome: 'Feita por outra tela', cor: '' }]);
    memory.classes[0].releasedItems.Apostila_X_1 = true; // o professor liberou nesse meio-tempo
    again.undo();
    assert.deepEqual(memory.courses[0].disciplinas.map(item => item.id), ['RCOMP1', 'ABCDEFGHIJKLMNOP', 'VELHA', 'NOVA']);
    assert.equal(memory.classes[0].releasedItems.Apostila_X_1, true, 'o que outra rota mudou fica');
    assert.equal(memory.classes[1].releasedItems, undefined);

    assert.equal(target.resolveTargetCourse(memory, {}).problem.code, 'target_missing');
    assert.equal(target.resolveTargetCourse(memory, { courseId: 'X' }).problem.status, 404);
});

// O curso já teve módulos com os ids que o pacote traz: eles saíram da estrutura, mas a
// unidade extra da turma, a avaliação manual e a tarefa continuam apontando para eles. Com o
// mesmo id, a unidade extra (já liberada) aparecia dentro do módulo novo e a avaliação manual
// passava a contar na disciplina nova.
test('[UC-PACOTE-007] id de módulo que o curso já usou fora da estrutura não é reaproveitado: unidade extra, avaliação manual e tarefa continuam fora dos módulos novos', async () => {
    freshInstall();
    fs.writeFileSync(path.join(runtimePaths.CONTENT_DIR, 'Apostila_EXTRA_1.md'), '# Só da turma\n');
    const tec1 = klass('1TEC');
    tec1.releasedItems.Apostila_EXTRA_1 = true;
    tec1.contentOverrides.extraUnits = [{ id: 'extra_1', moduleId: 'LOGP_SA1', unit: { id: 'x1', name: 'Unidade só da turma', apostilaKey: 'Apostila_EXTRA_1' }, createdAt: 1 }];
    tec1.avaliacao = { itens: {}, manuais: [{ id: 'man_antiga_1', titulo: 'Seminário antigo', tipo: 'seminario', moduloId: 'LOGP_SA2' }] };
    db.memory.assignments = [{ id: 'asg_antiga_1', schemaVersion: 1, courseId: 'TEC', studentClass: '1TEC', moduleId: 'LOGP_SA2', unitKey: '', title: 'Tarefa antiga' }];
    const structureBefore = json(effectiveStructure('TEC', '1TEC').structure);
    const manualBefore = gradebook.classGradingContext(db.memory, { course: course('TEC'), cls: tec1, structure: effectiveStructure('TEC', '1TEC').structure }).itens.find(item => item.id === 'man_antiga_1');
    assert.equal(manualBefore.moduloId, null, 'antes: a avaliação manual não tem módulo (o módulo saiu)');

    const result = await coursePackage.importCoursePackage(fixturePackage.buffer, { memory: db.memory, ...dirs(), destino: { courseId: 'TEC' }, now: NOW });
    try {
        assert.deepEqual(result.destino.modulos.map(module => [module.id, module.de]), [['LOGP_SA1_2', 'LOGP_SA1'], ['LOGP_SA2_2', 'LOGP_SA2']]);
        assert.deepEqual(result.destino.disciplinas[0].modulos, ['LOGP_SA1_2', 'LOGP_SA2_2']);
        const after = effectiveStructure('TEC', '1TEC').structure;
        assert.equal(json(after.slice(0, 1)), json(JSON.parse(structureBefore)), 'o módulo que já existia continua igual');
        assert.ok(!after.some(module => (module.units || []).some(unit => unit.apostilaKey === 'Apostila_EXTRA_1')), 'a unidade extra não aparece dentro de um módulo novo');
        const context = gradebook.classGradingContext(db.memory, { course: course('TEC'), cls: tec1, structure: after });
        const manual = context.itens.find(item => item.id === 'man_antiga_1');
        assert.equal(manual.moduloId, null, 'a avaliação manual continua sem módulo');
        assert.equal(manual.disciplinaId, null, 'e fora da disciplina nova');
        assert.equal(db.memory.assignments[0].moduleId, 'LOGP_SA2', 'a tarefa não muda');
    } finally {
        result.undo();
        db.memory.assignments = [];
    }
});

// coursePackageTarget.js direto: cada lugar em que o curso guarda um id de módulo e os avisos
// no singular e no plural (backend/utils/plural.js; lista com 'e' antes do último).
test('[UC-PACOTE-007] coursePackageTarget: ids usados fora da estrutura, avisos no singular e no plural e a Biblioteca que espera a liberação', () => {
    const remapped = { materialKeys: new Map(), evaluationKeys: new Map() };
    const data = {
        structure: ['EXTRA', 'MANUAL', 'FECHADO', 'DISC_FECHADA', 'TAREFA', 'SEM_ID', 'LIVRE'].map(id => ({ id, name: id, units: [] })),
        disciplinas: [],
        turmasModelo: [],
        biblioteca: [],
        branding: { primaryColor: '#000000' },
    };
    const memory = {
        // Módulo antigo sem id: conhecido pelo key (como no gradebook).
        courses: [{ id: 'C', name: 'Curso', structure: [{ key: 'sem_id', name: 'Antigo sem id', units: [] }] }],
        classes: [
            { name: 'T1', courseId: 'C', contentOverrides: { extraUnits: [{ id: 'extra_1', moduleId: 'EXTRA', unit: { name: 'Só da T1' } }] }, avaliacao: { manuais: [{ id: 'man_1', titulo: 'Seminário', moduloId: 'manual' }] } },
            { name: 'T2', courseId: 'C', encerramento: { em: 1, criterios: { turma: { manuais: [{ id: 'man_2', moduloId: 'FECHADO' }] }, disciplinas: [{ id: 'D', nome: 'D', modulos: ['DISC_FECHADA'] }] } } },
            // Turma de outro curso com o mesmo id: não conta.
            { name: 'T3', courseId: 'OUTRO', contentOverrides: { extraUnits: [{ moduleId: 'LIVRE' }] } },
        ],
        assignments: [{ id: 'asg_1', courseId: 'C', studentClass: 'T1', moduleId: 'TAREFA' }, { id: 'asg_2', courseId: 'OUTRO', moduleId: 'LIVRE' }],
        library: [],
    };
    const plan = target.planIntoCourse(memory, memory.courses[0], data, remapped);
    assert.deepEqual(plan.moduleIds, ['EXTRA_2', 'MANUAL_2', 'FECHADO_2', 'DISC_FECHADA_2', 'TAREFA_2', 'SEM_ID_2', 'LIVRE']);
    assert.deepEqual(plan.avisos, ['O curso Curso continua com o que já tem: identidade visual do pacote não entra.']);
    assert.equal(plan.waiting, 0, 'módulo sem apostila: nada espera');

    // Plural: três turmas com estrutura própria, a disciplina juntada com um módulo só e a
    // Biblioteca que espera (do módulo e sem módulo; o item da equipe não conta).
    const withApostila = {
        structure: [{ id: 'SA', name: 'SA', units: [{ id: '1', apostilaKey: 'Apostila_SA_1' }] }],
        disciplinas: [{ id: 'X', nome: 'Xis', cor: '', modulos: ['SA'] }],
        turmasModelo: [],
        biblioteca: [{ kind: 'file', moduleId: 'SA', filename: 'a.pdf' }, { kind: 'file', moduleId: '', filename: 'b.pdf' }, { kind: 'file', moduleId: 'SA', filename: 'c.md', hidden: true }],
    };
    const threeOwn = {
        courses: [{ id: 'C', name: 'Curso', structure: [], disciplinas: [{ id: 'X', nome: 'Xis', cor: '', modulos: [] }] }],
        classes: ['A', 'B', 'C'].map(name => ({ name, courseId: 'C', contentOverrides: { structure: [] } })),
        library: [],
    };
    const plural = target.planIntoCourse(threeOwn, threeOwn.courses[0], withApostila, { materialKeys: new Map([['Apostila_SA_1', 'Apostila_SA_1']]), evaluationKeys: new Map() });
    assert.deepEqual(plural.avisos, [
        'As turmas A, B e C têm estrutura própria (montada só para elas) e não vão mostrar os módulos novos.',
        '2 itens da Biblioteca do pacote ficam escondidos dos alunos até uma apostila do módulo deles ser liberada para a turma inteira (em Materiais); o que não tem módulo espera uma apostila de qualquer módulo novo.',
        'A disciplina Xis (X) já existe neste curso: o módulo novo entra nela.',
    ]);
    assert.deepEqual(plural.placeLibrary('SA', { kind: 'file' }), { moduleId: 'SA', liberarComModulos: ['SA'] });
    // '' na lista: o item entrou sem módulo e espera ali qualquer módulo novo.
    assert.deepEqual(plural.placeLibrary('', { kind: 'file' }), { moduleId: '', liberarComModulos: ['', 'SA'] }, 'o item sem módulo espera qualquer módulo novo');
    assert.deepEqual(plural.placeLibrary('NAO_VEIO', { kind: 'file' }), { moduleId: '', liberarComModulos: ['', 'SA'] });
    assert.deepEqual(plural.placeLibrary('SA', { kind: 'file', hidden: true }), { moduleId: 'SA' }, 'o item da equipe já é escondido');
    // Pacote sem módulo: o item sem módulo não tem o que esperar.
    const noModules = target.planIntoCourse(threeOwn, threeOwn.courses[0], { structure: [], disciplinas: [], turmasModelo: [], biblioteca: [] }, { materialKeys: new Map(), evaluationKeys: new Map() });
    assert.deepEqual(noModules.placeLibrary('', { kind: 'file' }), { moduleId: '' });

    // Turma modelo: uma só no singular, duas no plural (C11, backend/utils/plural.js).
    const oneTemplate = target.planIntoCourse(threeOwn, threeOwn.courses[0], { structure: [], disciplinas: [], turmasModelo: [{ name: '1RED' }], biblioteca: [] }, { materialKeys: new Map(), evaluationKeys: new Map() });
    assert.equal(oneTemplate.avisos[0], 'A turma modelo do pacote (1RED) não é criada ao importar para um curso que já existe.');
    const twoTemplates = target.planIntoCourse(threeOwn, threeOwn.courses[0], { structure: [], disciplinas: [], turmasModelo: [{ name: '1RED' }, { name: '2RED' }], biblioteca: [] }, { materialKeys: new Map(), evaluationKeys: new Map() });
    assert.equal(twoTemplates.avisos[0], 'As turmas modelo do pacote (1RED e 2RED) não são criadas ao importar para um curso que já existe.');
    assert.equal(target.intoCourseSummary(plural, withApostila.structure).bibliotecaEsperaLiberacao, 2);
});

// A Biblioteca que o pacote trouxe para o curso que já existe espera a liberação da apostila
// do módulo: sem isso, o aluno baixava o PDF de uma apostila ainda bloqueada.
test('[UC-PACOTE-009] Biblioteca dos módulos novos só aparece para a turma depois da liberação da apostila do módulo', async () => {
    freshInstall();
    const studentToken = 'aluna-token-pacote-no-curso';
    db.memory.sessions = { [STUDENT]: { token: studentToken, lastSeen: Date.now(), createdAt: Date.now(), ip: '127.0.0.1' } };
    const asStudent = req => req.set('x-session-token', studentToken);
    const studentLibrary = async () => {
        const res = await asStudent(request(app).get('/api/student/library?courseId=TEC&studentClass=1TEC'));
        assert.equal(res.status, 200, json(res.body));
        return res.body.map(entry => entry.name).sort();
    };
    const download = filename => asStudent(request(app).get(`/uploads/${encodeURIComponent(filename)}?access=${studentToken}`));
    assert.deepEqual(await studentLibrary(), ['Apoio']);

    const preview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    const res = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' });
    assert.equal(res.status, 200, json(res.body));
    const added = db.memory.library.slice(1);
    const forStudents = added.filter(entry => entry.hidden !== true);
    assert.equal(forStudents.length, 4);
    forStudents.forEach(entry => assert.deepEqual(entry.liberarComModulos, [entry.moduleId], entry.originalName));
    added.filter(entry => entry.hidden === true).forEach(entry => assert.equal(entry.liberarComModulos, undefined, entry.originalName));
    const sa1 = forStudents.filter(entry => entry.moduleId === 'LOGP_SA1');
    const sa2 = forStudents.filter(entry => entry.moduleId === 'LOGP_SA2');
    assert.deepEqual(sa1.map(entry => entry.originalName).sort(), ['apostila.pdf', 'lista-exercicios.pdf', 'notas.csv']);

    // Logo depois da importação: a lista, o download e o material de apoio de tarefa não têm
    // nada dos módulos novos (o item que já existia continua).
    assert.deepEqual(await studentLibrary(), ['Apoio']);
    for (const entry of forStudents) assert.equal((await download(entry.filename)).status, 403, entry.originalName);
    assert.equal((await download('apoio-tec.pdf')).status, 200);
    assert.deepEqual(visibleLibraryEntries(db.memory.library, 'TEC', '1TEC').map(entry => entry.id), ['lib_tec_1']);
    // A equipe continua vendo tudo na Biblioteca do painel.
    const panel = await asAdmin(request(app).get('/api/admin/library?courseId=TEC&studentClass=1TEC'));
    assert.equal(panel.status, 200);
    forStudents.forEach(entry => assert.ok(panel.body.some(item => item.id === entry.id), entry.originalName));

    // Liberar para um aluno só não basta: vale a liberação da turma inteira.
    const forOne = await asAdmin(request(app).post('/api/admin/release-item')).send({ studentClass: '1TEC', courseId: 'TEC', itemKey: APOSTILAS[0], released: true, studentEmail: STUDENT });
    assert.equal(forOne.status, 200, json(forOne.body));
    assert.deepEqual(await studentLibrary(), ['Apoio']);

    // O professor libera a apostila da SA1 para a turma: o material da SA1 aparece e baixa;
    // o da SA2 continua esperando.
    const release = await asAdmin(request(app).post('/api/admin/release-item')).send({ studentClass: '1TEC', courseId: 'TEC', itemKey: APOSTILAS[0], released: true });
    assert.equal(release.status, 200, json(release.body));
    assert.deepEqual(await studentLibrary(), ['Apoio', ...sa1.map(entry => entry.name)].sort());
    for (const entry of sa1) assert.equal((await download(entry.filename)).status, 200, entry.originalName);
    for (const entry of sa2) assert.equal((await download(entry.filename)).status, 403, entry.originalName);
    // Bloquear de novo esconde de novo.
    await asAdmin(request(app).post('/api/admin/release-item')).send({ studentClass: '1TEC', courseId: 'TEC', itemKey: APOSTILAS[0], released: false }).expect(200);
    assert.deepEqual(await studentLibrary(), ['Apoio']);

    // Turma criada depois da importação: a apostila sem registro conta como liberada, e o
    // material aparece com ela.
    db.memory.classes.push({ name: '3TEC', courseId: 'TEC', period: 'Tarde', onlineExamConfigs: {} });
    assert.equal(visibleLibraryEntries(db.memory.library, 'TEC', '3TEC').length, 1 + forStudents.length);
    // Módulo que saiu do curso não segura o item (não há o que liberar).
    const tec = course('TEC');
    const removed = tec.structure.splice(2, 1);
    assert.ok(visibleLibraryEntries(db.memory.library, 'TEC', '1TEC').some(entry => entry.moduleId === 'LOGP_SA2'));
    tec.structure.push(...removed);
    // Item sem liberarComModulos e turma que não existe.
    assert.equal(waitsForRelease({ id: 'x', courseId: 'TEC' }, { courseId: 'TEC', studentClass: '1TEC', memory: db.memory }), false);
    assert.equal(waitsForRelease(sa1[0], { courseId: 'TEC', studentClass: 'NAO_EXISTE', memory: db.memory }), true);
    // O item que entrou sem módulo ('' na lista) espera qualquer um dos módulos da lista; o
    // que foi para o curso sem módulo depois (sem '' na lista) não espera nada.
    const loose = { id: 'solto', courseId: 'TEC', moduleId: '', liberarComModulos: ['', 'LOGP_SA1', 'LOGP_SA2'] };
    assert.equal(waitsForRelease(loose, { courseId: 'TEC', studentClass: '1TEC', memory: db.memory }), true);
    assert.equal(waitsForRelease({ ...loose, liberarComModulos: ['LOGP_SA1', 'LOGP_SA2'] }, { courseId: 'TEC', studentClass: '1TEC', memory: db.memory }), false);
    klass('1TEC').releasedItems[APOSTILAS[2]] = true;
    assert.equal(waitsForRelease(loose, { courseId: 'TEC', studentClass: '1TEC', memory: db.memory }), false);

    // Como curso novo, nada espera (as turmas modelo nascem com a liberação do pacote).
    const built = await coursePackage.exportCoursePackage(db.memory, 'TEC', dirs());
    const asNew = await coursePackage.importCoursePackage(built.buffer, { memory: db.memory, ...dirs(), newId: 'TEC9', newName: 'Técnico 9' });
    const newEntries = db.memory.library.filter(entry => entry.courseId === 'TEC9');
    assert.ok(newEntries.length > 0);
    newEntries.forEach(entry => assert.equal(entry.liberarComModulos, undefined));
    asNew.undo();
});

// Rodada 2 do revisor: a versão "só desta turma" da apostila (S5), o item que a equipe muda de
// lugar (S6), a tarefa preparada antes da liberação (S7) e a turma com estrutura própria.
test('[UC-PACOTE-009] Biblioteca que espera: a versão só da turma conta, o item mudado de lugar pela equipe não espera, a tarefa leva o material e a turma com estrutura própria sem o módulo continua esperando', async () => {
    freshInstall();
    const studentToken = 'aluna-token-pacote-no-curso-2';
    db.memory.sessions = { [STUDENT]: { token: studentToken, lastSeen: Date.now(), createdAt: Date.now(), ip: '127.0.0.1' } };
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    const asStudent = req => req.set('x-session-token', studentToken);
    const studentLibrary = async () => {
        const res = await asStudent(request(app).get('/api/student/library?courseId=TEC&studentClass=1TEC'));
        assert.equal(res.status, 200, json(res.body));
        return res.body.map(entry => entry.id).sort();
    };
    const download = filename => asStudent(request(app).get(`/uploads/${encodeURIComponent(filename)}?access=${studentToken}`));
    const release = (itemKey, released) => asAdmin(request(app).post('/api/admin/release-item')).send({ studentClass: '1TEC', courseId: 'TEC', itemKey, released }).expect(200);
    const preview = await postPackage('/api/admin/course-packages/preview', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    const imported = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' });
    assert.equal(imported.status, 200, json(imported.body));
    const fromPackage = db.memory.library.filter(entry => entry.courseId === 'TEC' && entry.id !== 'lib_tec_1' && entry.hidden !== true);
    const sa1 = fromPackage.filter(entry => entry.moduleId === 'LOGP_SA1');
    const [sa2Pdf] = fromPackage.filter(entry => entry.moduleId === 'LOGP_SA2');
    assert.equal(sa1.length, 3);
    assert.ok(sa2Pdf);
    assert.deepEqual(await studentLibrary(), ['lib_tec_1']);

    // S7: a equipe prepara a tarefa da SA2 antes de liberar a apostila. O formulário oferece o
    // material que espera e a tarefa grava com ele; o aluno vê a tarefa sem o material até a
    // apostila do módulo ser liberada para a turma.
    const options = await asAdmin(request(app).get('/api/admin/assignments/form-options?courseId=TEC&studentClass=1TEC'));
    assert.equal(options.status, 200, json(options.body));
    fromPackage.forEach(entry => assert.ok(options.body.library.some(item => item.id === entry.id), `formulário: ${entry.originalName}`));
    assert.ok(!options.body.library.some(item => db.memory.library.find(entry => entry.id === item.id).hidden === true), 'a versão do professor continua fora');
    const created = await asAdmin(request(app).post('/api/admin/assignments')).send({
        courseId: 'TEC', studentClass: '1TEC', title: 'Tarefa da SA2', instructions: 'Leia o PDF da SA2.', moduleId: 'LOGP_SA2',
        libraryIds: [sa2Pdf.id], response: { files: false, text: true, link: false }, dueDate: '2099-12-04', dueTime: '23:00', publish: true,
    });
    assert.equal(created.status, 201, json(created.body));
    const taskId = created.body.assignment.id;
    const studentTask = async () => {
        const res = await asStudent(request(app).get(`/api/student/assignments/${taskId}?courseId=TEC&studentClass=1TEC`));
        assert.equal(res.status, 200, json(res.body));
        return res.body.assignment.materiais.map(item => item.id);
    };
    assert.deepEqual(await studentTask(), [], 'antes da liberação o aluno não recebe o material de apoio');
    // Copiar a tarefa para outra turma do curso mantém o material que espera.
    db.memory.classes.push({ name: '3TEC', courseId: 'TEC', period: 'Tarde', releasedItems: Object.fromEntries(APOSTILAS.map(key => [key, false])), onlineExamConfigs: {} });
    const copied = await asAdmin(request(app).post(`/api/admin/assignments/${taskId}/copy`)).send({ courseId: 'TEC', studentClass: '3TEC' });
    assert.equal(copied.status, 201, json(copied.body));
    assert.deepEqual(db.memory.assignments.find(task => task.id === copied.body.assignment.id).libraryIds, [sa2Pdf.id]);
    db.memory.classes = db.memory.classes.filter(cls => cls.name !== '3TEC');
    await release(APOSTILAS[1], true);
    assert.deepEqual(await studentTask(), [sa2Pdf.id], 'liberada a apostila da SA2, o material aparece na tarefa');
    await release(APOSTILAS[1], false);
    assert.deepEqual(await studentTask(), []);

    // S6: a equipe leva o PDF da SA2 para o módulo antigo (já liberado) e um item da SA1 para o
    // curso sem módulo: os dois deixam de esperar. O item da SA1 editado só para a turma (cópia
    // da turma, no mesmo módulo) continua esperando.
    const moved = await asAdmin(request(app).post('/api/admin/library/update')).send({ id: sa2Pdf.id, courseId: 'TEC', moduleId: 'MOD1', scope: 'course' });
    assert.equal(moved.status, 200, json(moved.body));
    const toCourse = await asAdmin(request(app).post('/api/admin/library/update')).send({ id: sa1[0].id, courseId: 'TEC', moduleId: '', scope: 'course' });
    assert.equal(toCourse.status, 200, json(toCourse.body));
    const classCopy = await asAdmin(request(app).post('/api/admin/library/update')).send({ id: sa1[1].id, courseId: 'TEC', studentClass: '1TEC', name: 'Lista da turma', moduleId: 'LOGP_SA1', scope: 'class' });
    assert.equal(classCopy.status, 200, json(classCopy.body));
    const copyId = classCopy.body.entry.id;
    assert.notEqual(copyId, sa1[1].id);
    assert.deepEqual(await studentLibrary(), ['lib_tec_1', sa1[0].id, sa2Pdf.id].sort());
    assert.equal((await download(sa2Pdf.filename)).status, 200);
    assert.equal((await download(sa1[2].filename)).status, 403);

    // S5: a apostila da SA1 editada só para a turma ganha a variante, que é a chave que a
    // turma vê e que a tela Materiais libera. Bloqueada, nada muda; liberada, o material da SA1
    // aparece (a chave da apostila do curso continua bloqueada).
    const put = await asAdmin(request(app).put(`/api/admin/material/${APOSTILAS[0]}`)).send({ markdownText: '# SA1 da turma\n', courseId: 'TEC', studentClass: '1TEC', scope: 'class' });
    assert.equal(put.status, 200, json(put.body));
    const variant = effectiveStructure('TEC', '1TEC').structure.find(module => module.id === 'LOGP_SA1').units[0].apostilaKey;
    assert.notEqual(variant, APOSTILAS[0], 'a turma vê a variante');
    assert.equal(klass('1TEC').releasedItems[variant], false, 'a variante nasce bloqueada como a apostila');
    assert.deepEqual(await studentLibrary(), ['lib_tec_1', sa1[0].id, sa2Pdf.id].sort());
    await release(variant, true);
    assert.equal(getStudentReleasedItems(klass('1TEC'), STUDENT)[variant], true);
    assert.equal(klass('1TEC').releasedItems[APOSTILAS[0]], false);
    assert.deepEqual(await studentLibrary(), ['lib_tec_1', sa1[0].id, copyId, sa1[2].id, sa2Pdf.id].sort());
    assert.equal((await download(sa1[2].filename)).status, 200);
    // Liberar a apostila do curso (e não a variante) não conta para esta turma: os alunos dela
    // veem a variante, que voltou a ficar bloqueada.
    await release(variant, false);
    klass('1TEC').releasedItems[APOSTILAS[0]] = true;
    assert.deepEqual(await studentLibrary(), ['lib_tec_1', sa1[0].id, sa2Pdf.id].sort());
    klass('1TEC').releasedItems[APOSTILAS[0]] = false;

    // Turma com estrutura própria (2TEC, só com o MOD1): os alunos dela não veem os módulos
    // novos, então o material continua esperando mesmo com a apostila liberada; com o módulo
    // na estrutura dela e a apostila liberada, aparece.
    const tec2 = klass('2TEC');
    const waitingFor2 = () => visibleLibraryEntries(db.memory.library, 'TEC', '2TEC').filter(entry => entry.moduleId === 'LOGP_SA1').map(entry => entry.id).sort();
    assert.deepEqual(waitingFor2(), []);
    tec2.releasedItems[APOSTILAS[0]] = true;
    assert.deepEqual(waitingFor2(), [], 'o módulo não está na estrutura da 2TEC');
    tec2.contentOverrides.structure.push(JSON.parse(json(course('TEC').structure.find(module => module.id === 'LOGP_SA1'))));
    assert.deepEqual(waitingFor2(), [sa1[1].id, sa1[2].id].sort());
    tec2.releasedItems[APOSTILAS[0]] = false;
    assert.deepEqual(waitingFor2(), []);

    // A equipe vê tudo: { equipe: true } não espera nada (a versão do professor continua fora,
    // como sempre na lista da turma).
    const forStaff = visibleLibraryEntries(db.memory.library, 'TEC', '1TEC', { equipe: true }).map(entry => entry.id);
    [sa1[0].id, copyId, sa1[2].id, sa2Pdf.id].forEach(id => assert.ok(forStaff.includes(id), id));
    db.memory.assignments = [];
});
