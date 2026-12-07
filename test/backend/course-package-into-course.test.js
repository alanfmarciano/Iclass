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
//   pacote alterado, disciplina que passaria de 60 módulos, curso excluído).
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
    });
    assert.deepEqual(res.body.avisos, ['A turma 2TEC tem estrutura própria (montada só para ela) e não vai mostrar os módulos novos.']);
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
        'O curso Outro curso continua com o que já tem: identidade visual, impressão da apostila do pacote não entram.',
        'As turmas modelo do pacote (1TEC, 2TEC) não são criadas ao importar para um curso que já existe.',
        'Já existe outra disciplina com o código WEB neste curso: a do pacote (Web) entra como WEB2.',
    ]);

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

test('[UC-PACOTE-007] tudo ou nada: gravação que falha, pacote alterado, disciplina cheia e curso excluído não mudam nada', async () => {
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
    const changed = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: 'a'.repeat(64), 'destino[courseId]': 'TEC' }, asProfessor);
    assert.equal(changed.status, 409, json(changed.body));
    assert.equal(changed.body.code, 'import_changed');
    const noSha = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { 'destino[courseId]': 'TEC' });
    assert.equal(noSha.status, 400, json(noSha.body));
    assert.equal(noSha.body.field, 'sha256');
    assert.equal(db.memory.auditLogs.length, auditsBefore, 'a prévia e as recusas não gravam na auditoria');
    assert.equal(memorySnapshot(), memoryBefore);

    // A professora com course.manage importa para o curso da escola dela.
    const done = await postPackage('/api/admin/course-packages/import', fixturePackage.buffer, { sha256: preview.body.sha256, 'destino[courseId]': 'TEC' }, asProfessor);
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
