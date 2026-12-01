// Primeiros passos, assistente de primeiro uso e curso de exemplo (fase 3, A21 / P6-S7:
// UXI-04, OPS-09; D17 e D18 do desenho do P6).
// [UC-PRIMEIROUSO-004] GET /api/admin/setup/checklist: oito itens calculados do dado
//   (escola, curso, turma, alunos, material, backup, termos, endereço), só para o
//   administrador pleno e só na instalação nova (o banco 'migrada' nunca vê o cartão nem o
//   assistente); o assistente fica pendente depois do primeiro acesso até ser concluído ou
//   pulado. POST /api/admin/setup/wizard conclui, pula, oculta e mostra de novo, com a
//   auditoria na mesma gravação e sem repetir; a turma criada pelo assistente já nasce
//   sem autocadastro.
// [UC-PRIMEIROUSO-006] curso de exemplo: scripts/release/montar-exemplo.js monta o pacote
//   só com as 30 apostilas e avaliações canônicas (sem as cópias _JOYA e _COPIA nem a
//   Apostila_TEST_1); POST /api/admin/setup/example-course importa pelo pacote de curso
//   (curso_exemplo, depois curso_exemplo_2), sem turma e sem nada liberado, com
//   example_course_loaded; sem o pacote na instalação (P-F3 sem "sim"), 404.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const AdmZip = require('adm-zip');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-setup-checklist-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';
delete process.env.ICLASS_EXEMPLO_CURSO;

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const setupChecklist = require('../../backend/utils/setupChecklist.js');
const { montarExemplo } = require('../../scripts/release/montar-exemplo.js');

const REPO_CONTENT = path.join(__dirname, '..', '..', 'content');
const EXAMPLE_FILE = path.join(tempRoot, 'pacote-exemplo', 'curso-exemplo.iclass-curso.zip');
const ADMIN = 'diretora@escola.com.br';
const PROF = 'prof@escola.com.br';
let app;
let adminToken;
let profToken;

const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const asAdmin = req => req.set('x-admin-session', adminToken);
const asProf = req => req.set('x-admin-session', profToken);

// Instalação nova logo depois do primeiro acesso: só o administrador de verdade, a escola
// padrão, nada configurado, e a licença de uso aceita no primeiro acesso (A21b; sem ela, o
// assistente pede o aceite antes de concluir: licenca.test.js).
function seedFreshInstall({ origem = 'instalacao-nova', setup = {} } = {}) {
    db.memory.admins = [
        { name: 'Maria Diretora', email: ADMIN, role: 'admin', password: db.hashPassword('Sala-de-aula-2026') },
        { name: 'Paulo Professor', email: PROF, role: 'professor', password: db.hashPassword('Sala-de-aula-2026'), additionalPermissions: ['course.manage'] },
    ];
    db.memory.adminSessions = {};
    adminToken = createAdminSession(db.memory, ADMIN);
    profToken = createAdminSession(db.memory, PROF);
    db.memory.schools = [{ id: 'escola_default', name: 'Minha instituição', info: {}, branding: {} }];
    db.memory.branding = { id: 'default', primaryColor: '#2563eb' };
    db.memory.courses = [];
    db.memory.classes = [];
    db.memory.students = [];
    db.memory.library = [];
    db.memory.legalDocuments = [];
    db.memory.evaluations = {};
    db.memory.questionBank = [];
    db.memory.auditLogs = [];
    db.memory.config = {
        releasedItems: {},
        settings: {
            setup: { origem, administradorEm: 1000, ...setup },
            install: { id: '11111111-2222-4333-8444-555555555555', criadaEm: 900, licenca: { versao: '1', aceitaEm: 1000, aceitaPor: ADMIN } },
        },
    };
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => {
    delete process.env.ICLASS_EXEMPLO_CURSO;
    seedFreshInstall();
});
test.after(async () => {
    delete process.env.ICLASS_EXEMPLO_CURSO;
    await db.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-PRIMEIROUSO-004] checklist puro: instalação nova sem nada, cada item feito pelo próprio dado', () => {
    const memory = { schools: [{ id: 'e', name: 'Minha instituição' }], branding: {}, courses: [], classes: [], students: [], library: [], legalDocuments: [], config: { settings: { setup: { origem: 'instalacao-nova', administradorEm: 1 } } } };
    const vazio = setupChecklist.setupChecklist(memory, { fullAdmin: true, network: { recommended: null } });
    assert.deepEqual(vazio.itens.map(item => item.id), [...setupChecklist.CHECKLIST_ITEM_IDS]);
    assert.equal(vazio.feitos, 0);
    assert.equal(vazio.total, 8);
    assert.equal(vazio.mostrar, true);
    assert.equal(vazio.assistentePendente, true);
    assert.ok(vazio.itens.every(item => item.titulo && item.texto && item.link.startsWith('/')), 'todo item diz o que fazer e onde');

    memory.branding = { displayName: 'Escola Técnica Estadual' };
    memory.courses = [{ id: 'TI', name: 'Informática', structure: [] }, { id: 'VELHO', deleted: true }];
    memory.classes = [{ name: '1A', courseId: 'TI', releasedItems: { Apostila_1: true } }];
    memory.students = [{ email: 'ana@aluno.com', name: 'Ana' }];
    memory.legalDocuments = [
        { id: 'termos_v1', kind: 'termos', status: 'publicado', version: 1, markdown: '# Termos' },
        { id: 'privacidade_v1', kind: 'privacidade', status: 'publicado', version: 1, markdown: '# Política' },
    ];
    memory.config.settings.backup = { destino: 'E:\\Backups' };
    const cheio = setupChecklist.setupChecklist(memory, { fullAdmin: true, network: { recommended: { kind: 'rede', url: 'http://192.168.0.10:3000' } } });
    assert.deepEqual(cheio.itens.filter(item => !item.feito).map(item => item.id), []);
    assert.equal(cheio.concluido, true);
    assert.equal(cheio.mostrar, false, 'tudo feito: o cartão some');

    // Cada condição sozinha: nome de fábrica, curso excluído, turma de curso excluído,
    // aluno anonimizado, só a Política publicada e endereço só virtual não contam.
    const parcial = {
        ...memory,
        branding: { displayName: 'IClass' },
        schools: [{ id: 'e', name: 'Minha Instituição' }],
        courses: [{ id: 'VELHO', deleted: true }],
        classes: [{ name: '1A', courseId: 'VELHO', releasedItems: { Apostila_1: true } }],
        students: [{ email: 'anon@x', status: 'Anonimizado', anonymizedAt: 5 }],
        library: [{ id: 'l', courseId: 'VELHO' }],
        legalDocuments: [{ id: 'privacidade_v1', kind: 'privacidade', status: 'publicado', version: 1, markdown: '#' }],
        config: { settings: { setup: memory.config.settings.setup, backup: { destino: '  ' } } },
    };
    const parcialResult = setupChecklist.setupChecklist(parcial, { fullAdmin: true, network: { recommended: { kind: 'virtual' } } });
    assert.deepEqual(parcialResult.itens.filter(item => item.feito).map(item => item.id), []);

    // O nome da escola basta para o item da instituição.
    assert.equal(setupChecklist.institutionNamed({ branding: {}, schools: [{ name: 'ETEC Centro' }] }), true);
});

test('[UC-PRIMEIROUSO-004] checklist puro: banco que já estava em uso, oculto e quem não é administrador', () => {
    const base = { courses: [], classes: [], students: [], config: { settings: { setup: { origem: 'migrada', administradorEm: 1, assistenteConcluidoEm: 1 } } } };
    const migrada = setupChecklist.setupChecklist(base, { fullAdmin: true });
    assert.equal(migrada.mostrar, false, 'o banco do Alan nunca vê o cartão');
    assert.equal(migrada.assistentePendente, false);

    const semSetup = setupChecklist.setupChecklist({ courses: [] }, { fullAdmin: true });
    assert.equal(semSetup.mostrar, false, 'sem a marca da instalação nova, nada aparece');
    assert.equal(semSetup.assistentePendente, false);

    const oculto = setupChecklist.setupChecklist({ config: { settings: { setup: { origem: 'instalacao-nova', administradorEm: 1, assistenteConcluidoEm: 2, primeirosPassosOcultosEm: 3 } } } }, { fullAdmin: true });
    assert.equal(oculto.oculto, true);
    assert.equal(oculto.mostrar, false);
    assert.equal(oculto.assistentePendente, false);

    const antesDoPrimeiroAcesso = setupChecklist.setupChecklist({ config: { settings: { setup: { origem: 'instalacao-nova' } } } }, { fullAdmin: true });
    assert.equal(antesDoPrimeiroAcesso.assistentePendente, false, 'o assistente vem depois do primeiro acesso');

    // Quem não é administrador pleno (A21 ajuste 1, contrato da rota no desenho): só os
    // itens que não são de sistema e das telas que a conta abre; sem ocultar, sem
    // assistente e sem curso de exemplo; o "Ocultar" do administrador vale para todos.
    const professorPermissions = new Set(['page.dashboard', 'page.classes', 'page.students', 'page.materials']);
    const nova = { config: { settings: { setup: { origem: 'instalacao-nova', administradorEm: 1 } } } };
    const professor = setupChecklist.setupChecklist(nova, { fullAdmin: false, canAccess: permission => professorPermissions.has(permission), exampleAvailable: true });
    assert.deepEqual(professor.itens.map(item => item.id), ['curso', 'turma', 'alunos', 'material', 'endereco']);
    assert.ok(professor.itens.every(item => !('permissao' in item) && !('sistema' in item)), 'a regra de permissão não vai na resposta');
    assert.equal(professor.mostrar, true);
    assert.equal(professor.podeOcultar, false);
    assert.equal(professor.assistentePendente, false);
    assert.equal(professor.cursoExemplo.disponivel, false);
    // O item da instituição é de quem grava o nome (branding.manage, como POST /api/branding);
    // schools.scope sozinho (professor, Secretaria) não salva o nome, então não vê o item (V3).
    const secretaria = setupChecklist.setupChecklist(nova, { fullAdmin: false, canAccess: permission => ['page.dashboard', 'page.students', 'schools.scope'].includes(permission) });
    assert.deepEqual(secretaria.itens.map(item => item.id), ['alunos', 'endereco']);
    const identidade = setupChecklist.setupChecklist(nova, { fullAdmin: false, canAccess: permission => ['page.dashboard', 'page.students', 'branding.manage'].includes(permission) });
    assert.deepEqual(identidade.itens.map(item => item.id), ['escola', 'alunos', 'endereco']);
    const semPermissao = setupChecklist.setupChecklist(nova, { fullAdmin: false });
    assert.deepEqual(semPermissao.itens, []);
    assert.equal(semPermissao.mostrar, false, 'sem item, sem cartão');
    const ocultoPeloAdmin = setupChecklist.setupChecklist({ config: { settings: { setup: { ...nova.config.settings.setup, primeirosPassosOcultosEm: 3 } } } }, { fullAdmin: false, canAccess: permission => professorPermissions.has(permission) });
    assert.equal(ocultoPeloAdmin.mostrar, false);
    const migradaProfessor = setupChecklist.setupChecklist(base, { fullAdmin: false, canAccess: permission => professorPermissions.has(permission) });
    assert.equal(migradaProfessor.mostrar, false, 'o banco em uso não mostra o cartão a ninguém');
    const admin = setupChecklist.setupChecklist(nova, { fullAdmin: true });
    assert.equal(admin.podeOcultar, true);
    assert.equal(admin.itens.length, 8);
});

test('[UC-PRIMEIROUSO-004] GET /api/admin/setup/checklist: o administrador recebe os oito itens; o professor, os que não são de sistema', async () => {
    const admin = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(admin.headers['cache-control'], 'no-store');
    assert.equal(admin.body.success, true);
    assert.equal(admin.body.itens.length, 8);
    assert.equal(admin.body.mostrar, true);
    assert.equal(admin.body.assistentePendente, true);
    assert.deepEqual(admin.body.cursoExemplo, { disponivel: false });
    assert.equal(admin.body.itens.find(item => item.id === 'curso').feito, false);

    assert.equal(admin.body.podeOcultar, true);

    const prof = await asProf(request(app).get('/api/admin/setup/checklist')).expect(200);
    const profIds = prof.body.itens.map(item => item.id);
    assert.equal(profIds.includes('backup'), false, 'backup é item de sistema');
    assert.equal(profIds.includes('termos'), false, 'Termos é item de sistema');
    assert.ok(['curso', 'turma', 'alunos', 'endereco'].every(id => profIds.includes(id)), profIds.join(','));
    // O professor não grava o nome da instituição (POST /api/branding dá 403): o item não é dele.
    assert.equal(profIds.includes('escola'), false, profIds.join(','));
    await asProf(request(app).post('/api/branding')).send({ displayName: 'Escola do Professor' }).expect(403);
    assert.equal(prof.body.mostrar, true);
    assert.equal(prof.body.podeOcultar, false);
    assert.equal(prof.body.assistentePendente, false);
    assert.deepEqual(prof.body.cursoExemplo, { disponivel: false });

    await request(app).get('/api/admin/setup/checklist').expect(401);
});

test('[UC-PRIMEIROUSO-004] POST /api/admin/setup/wizard: concluir grava uma vez, com os passos feitos na auditoria', async () => {
    const res = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'concluir', passosFeitos: ['sala', 'instituicao', 'curso'] }).expect(200);
    assert.equal(res.body.alterado, true);
    assert.ok(res.body.setup.assistenteConcluidoEm > 0);
    assert.equal(res.body.setup.assistentePulado, false);
    const stored = db.memory.config.settings.setup;
    assert.equal(stored.origem, 'instalacao-nova', 'o resto da seção fica');
    assert.equal(stored.administradorEm, 1000);
    const [entry] = audits('setup_completed');
    assert.equal(entry.category, 'system');
    assert.deepEqual(entry.details, { passosFeitos: ['instituicao', 'curso', 'sala'], pulado: false });

    // De novo (outra aba, dois cliques): nada muda e a auditoria não repete.
    const again = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'pular' }).expect(200);
    assert.equal(again.body.alterado, false);
    assert.equal(again.body.setup.assistenteConcluidoEm, stored.assistenteConcluidoEm);
    assert.equal(audits('setup_completed').length, 1);

    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.assistentePendente, false);
    assert.equal(check.body.mostrar, true, 'o cartão continua até os itens ficarem prontos');

    // Gravado no banco (a seção protegida sobrevive a recarregar).
    await db.flush();
    const saved = (await db.readStoredData()).memory;
    assert.ok(saved.config.settings.setup.assistenteConcluidoEm > 0);
});

test('[UC-PRIMEIROUSO-004] POST /api/admin/setup/wizard: pular, ocultar e mostrar de novo', async () => {
    const pulou = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'pular', passosFeitos: [] }).expect(200);
    assert.equal(pulou.body.setup.assistentePulado, true);
    assert.deepEqual(audits('setup_completed')[0].details, { passosFeitos: [], pulado: true });

    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'ocultar-primeiros-passos' }).expect(200);
    assert.ok(db.memory.config.settings.setup.primeirosPassosOcultosEm > 0);
    assert.equal(audits('setup_checklist_dismissed').length, 1);
    const hidden = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(hidden.body.oculto, true);
    assert.equal(hidden.body.mostrar, false);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'ocultar-primeiros-passos' }).expect(200);
    assert.equal(audits('setup_checklist_dismissed').length, 1, 'ocultar de novo não audita');

    const shown = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'mostrar-primeiros-passos' }).expect(200);
    assert.equal(shown.body.alterado, true);
    assert.equal('primeirosPassosOcultosEm' in db.memory.config.settings.setup, false);
    assert.equal(audits('setup_checklist_restored').length, 1);
    const visible = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(visible.body.mostrar, true);
});

test('[UC-PRIMEIROUSO-004] POST /api/admin/setup/wizard: só o administrador, ação e passos conferidos', async () => {
    const prof = await asProf(request(app).post('/api/admin/setup/wizard')).send({ acao: 'concluir' }).expect(403);
    assert.match(prof.body.error, /permissão|administrador/);
    const semAcao = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({}).expect(400);
    assert.equal(semAcao.body.field, 'acao');
    const acaoErrada = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'apagar-tudo' }).expect(400);
    assert.equal(acaoErrada.body.field, 'acao');
    const passoErrado = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'concluir', passosFeitos: ['curso', 'outro'] }).expect(400);
    assert.match(passoErrado.body.field, /^passosFeitos/);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'concluir', passosFeitos: ['curso', 'curso', 'sala', 'sala', 'pessoas'] }).expect(400);
    assert.equal(db.memory.config.settings.setup.assistenteConcluidoEm, undefined, 'nada recusado foi gravado');
    assert.equal(audits('setup_completed').length, 0);

    // A seção setup continua fora do POST genérico de Configurações (protegida, A20).
    await asAdmin(request(app).post('/api/admin/settings')).send({ setup: { assistenteConcluidoEm: 5 } });
    assert.equal(db.memory.config.settings.setup.assistenteConcluidoEm, undefined);
});

test('[UC-PRIMEIROUSO-004] a turma criada pelo assistente nasce sem autocadastro; sem o campo, como sempre', async () => {
    await asAdmin(request(app).post('/api/admin/courses')).send({ id: 'INFO', name: 'Técnico em Informática', schoolId: 'escola_default' }).expect(200);
    await asAdmin(request(app).post('/api/admin/class/create')).send({ name: '1a', period: 'Manhã', courseId: 'INFO', registrationEnabled: false }).expect(200);
    await asAdmin(request(app).post('/api/admin/class/create')).send({ name: '2a', period: 'Tarde', courseId: 'INFO' }).expect(200);
    const fechada = db.memory.classes.find(cls => cls.name === '1A');
    const aberta = db.memory.classes.find(cls => cls.name === '2A');
    assert.equal(fechada.registrationEnabled, false);
    assert.equal(aberta.registrationEnabled, true);
    const errado = await asAdmin(request(app).post('/api/admin/class/create')).send({ name: '3a', period: 'Noite', courseId: 'INFO', registrationEnabled: 'nao' }).expect(400);
    assert.equal(errado.body.field, 'registrationEnabled');
    assert.equal(db.memory.classes.some(cls => cls.name === '3A'), false);
    // Lista pública de cursos com turma aberta: a turma fechada não abre o curso sozinha.
    const checklist = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(checklist.body.itens.find(item => item.id === 'curso').feito, true);
    assert.equal(checklist.body.itens.find(item => item.id === 'turma').feito, true);
});

// Restaurar (A21 ajuste 1): o backup traz o andamento da configuração inicial junto com os
// dados; a marca do primeiro acesso desta instalação fica.
const legacyBackup = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'backup-versao-anterior.json'), 'utf8')).backup;
async function restoreJson(snapshot) {
    const res = await asAdmin(request(app).post('/api/admin/backup/restore'))
        .field('confirm', 'RESTAURAR')
        .field('acceptLegacy', '1')
        .attach('file', Buffer.from(JSON.stringify(snapshot)), 'backup.json');
    // Restaurar encerra as sessões: entra de novo com as contas de agora.
    adminToken = createAdminSession(db.memory, ADMIN);
    profToken = createAdminSession(db.memory, PROF);
    return res;
}
function ownBackup(setup, extra = {}) {
    return {
        type: 'iclass-backup-data',
        version: '3.0',
        exportedAt: new Date().toISOString(),
        data: {
            courses: [], classes: [], students: [], schools: structuredClone(db.memory.schools), branding: structuredClone(db.memory.branding),
            config: { releasedItems: {}, settings: { setup } },
            schemaMeta: structuredClone(db.memory.schemaMeta),
            ...extra,
        },
    };
}

test('[UC-PRIMEIROUSO-004] backup de um IClass em uso restaurado numa instalação nova depois do primeiro acesso: sem assistente e sem cartão', async () => {
    const before = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(before.body.assistentePendente, true);
    const restored = await restoreJson(legacyBackup);
    assert.equal(restored.status, 200, restored.body && restored.body.error);
    const setup = db.memory.config.settings.setup;
    assert.equal(setup.administradorEm, 1000, 'a marca do primeiro acesso é a desta instalação');
    assert.equal(setup.origem, 'migrada', 'os dados vieram de um IClass em uso');
    assert.ok(setup.assistenteConcluidoEm > 0);
    const after = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(after.body.assistentePendente, false, 'o administrador não é levado ao /bem-vindo');
    assert.equal(after.body.mostrar, false, 'nem vê o cartão');
    const prof = await asProf(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(prof.body.mostrar, false);
    // Gravado: reiniciar não traz o assistente de volta.
    await db.flush();
    const saved = (await db.readStoredData()).memory;
    assert.equal(saved.config.settings.setup.origem, 'migrada');
    assert.ok(saved.config.settings.setup.assistenteConcluidoEm > 0);
});

test('[UC-PRIMEIROUSO-004] backup da instalação nova: no meio do assistente nada muda; concluído e oculto vêm junto', async () => {
    const meio = await restoreJson(ownBackup({ origem: 'instalacao-nova', administradorEm: 500 }));
    assert.equal(meio.status, 200, meio.body && meio.body.error);
    assert.deepEqual(db.memory.config.settings.setup, { origem: 'instalacao-nova', administradorEm: 1000 });
    const pendente = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(pendente.body.assistentePendente, true, 'o assistente continua de onde estava');

    const pronto = await restoreJson(ownBackup({ origem: 'instalacao-nova', administradorEm: 500, assistenteConcluidoEm: 600, assistentePulado: true, primeirosPassosOcultosEm: 700 }));
    assert.equal(pronto.status, 200, pronto.body && pronto.body.error);
    assert.deepEqual(db.memory.config.settings.setup, { origem: 'instalacao-nova', administradorEm: 1000, assistenteConcluidoEm: 600, assistentePulado: true, primeirosPassosOcultosEm: 700 });
    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.assistentePendente, false);
    assert.equal(check.body.mostrar, false);

    // Só avança: voltar o backup do meio do assistente não reabre nada.
    assert.equal((await restoreJson(ownBackup({ origem: 'instalacao-nova', administradorEm: 500 }))).status, 200);
    assert.equal(db.memory.config.settings.setup.assistenteConcluidoEm, 600);
    assert.equal(db.memory.config.settings.setup.primeirosPassosOcultosEm, 700);
});

test('[UC-PRIMEIROUSO-004] mergeRestoredSetup: só avança e a marca do primeiro acesso fica a desta instalação', () => {
    const { mergeRestoredSetup } = require('../../backend/utils/setupState.js');
    const aqui = { origem: 'instalacao-nova', administradorEm: 10 };
    assert.deepEqual(mergeRestoredSetup(aqui, null, 99), aqui);
    assert.deepEqual(mergeRestoredSetup(aqui, { origem: 'migrada', administradorEm: 1 }, 99), { origem: 'migrada', administradorEm: 10, assistenteConcluidoEm: 99 });
    assert.deepEqual(mergeRestoredSetup(aqui, { origem: 'migrada', administradorEm: 1, assistenteConcluidoEm: 2 }, 99), { origem: 'migrada', administradorEm: 10, assistenteConcluidoEm: 2 });
    assert.deepEqual(mergeRestoredSetup({ ...aqui, assistenteConcluidoEm: 20 }, { origem: 'instalacao-nova', administradorEm: 1 }, 99), { ...aqui, assistenteConcluidoEm: 20 });
    assert.deepEqual(mergeRestoredSetup({ origem: 'migrada', administradorEm: 10, assistenteConcluidoEm: 20 }, { origem: 'instalacao-nova' }, 99), { origem: 'migrada', administradorEm: 10, assistenteConcluidoEm: 20 });
    assert.deepEqual(mergeRestoredSetup(aqui, 'estranho', 99), aqui);
    assert.notEqual(mergeRestoredSetup(aqui, null, 99), aqui, 'não altera o objeto de agora');
});

test('[UC-PRIMEIROUSO-006] montar-exemplo: só as 30 apostilas e avaliações canônicas, as imagens citadas e nada de pessoa', async () => {
    const result = await montarExemplo({ conteudo: REPO_CONTENT, saida: EXAMPLE_FILE });
    assert.equal(result.arquivo, EXAMPLE_FILE);
    assert.equal(result.contagens.modulos, 3);
    assert.equal(result.contagens.unidades, 15);
    assert.equal(result.contagens.apostilas, 15);
    assert.equal(result.contagens.avaliacoes, 15);
    assert.equal(result.contagens.turmasModelo, 0);
    assert.equal(result.contagens.biblioteca, 0);
    assert.ok(result.contagens.questoesNasAvaliacoes > 0);
    const zip = new AdmZip(EXAMPLE_FILE);
    const names = zip.getEntries().map(entry => entry.entryName);
    const conteudo = names.filter(name => name.startsWith('conteudo/'));
    assert.equal(conteudo.length, 30);
    assert.deepEqual(names.filter(name => /JOYA|COPIA|TEST_1/i.test(name)), []);
    assert.deepEqual(names.filter(name => name.startsWith('midia/uploads/')), [], 'nenhum arquivo de /uploads desta máquina');
    const manifest = JSON.parse(zip.readAsText('manifest.json'));
    assert.equal(manifest.curso.name, 'Curso Técnico em TI (exemplo)');
    assert.deepEqual(manifest.foraDoPacote, []);
    assert.deepEqual(manifest.turmasModelo, []);
    assert.equal(/@/.test(JSON.stringify(manifest.curso)), false, 'sem e-mail no curso');

    // Conteúdo faltando: recusa (exemplo incompleto não vai para as escolas).
    const incompleto = path.join(tempRoot, 'conteudo-incompleto');
    fs.mkdirSync(incompleto, { recursive: true });
    fs.copyFileSync(path.join(REPO_CONTENT, 'Avaliacao_FUTEC_1.md'), path.join(incompleto, 'Avaliacao_FUTEC_1.md'));
    await assert.rejects(montarExemplo({ conteudo: incompleto, saida: path.join(tempRoot, 'x.zip') }), /falta Avaliacao_FUTEC_2\.md/);
    assert.equal(fs.existsSync(path.join(tempRoot, 'x.zip')), false);
});

test('[UC-PRIMEIROUSO-006] POST /api/admin/setup/example-course: sem o pacote na instalação, 404 e o botão não aparece', async () => {
    process.env.ICLASS_EXEMPLO_CURSO = path.join(tempRoot, 'nao-existe.zip');
    const res = await asAdmin(request(app).post('/api/admin/setup/example-course')).send({}).expect(404);
    assert.equal(res.body.code, 'example_course_unavailable');
    assert.equal(res.body.error, 'O curso de exemplo não está disponível nesta instalação.');
    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.cursoExemplo.disponivel, false);
    assert.equal(db.memory.courses.length, 0);
    // Sem a variável, o arquivo padrão (exemplos/ na pasta do programa) também não existe
    // no repositório: a P-F3 ainda não teve "sim".
    delete process.env.ICLASS_EXEMPLO_CURSO;
    assert.equal(setupChecklist.exampleCourseAvailable(), false);
});

test('[UC-PRIMEIROUSO-006] POST /api/admin/setup/example-course: importa sem turma e sem nada liberado, com auditoria', async () => {
    if (!fs.existsSync(EXAMPLE_FILE)) await montarExemplo({ conteudo: REPO_CONTENT, saida: EXAMPLE_FILE });
    process.env.ICLASS_EXEMPLO_CURSO = EXAMPLE_FILE;
    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.cursoExemplo.disponivel, true);

    const prof = await asProf(request(app).post('/api/admin/setup/example-course')).send({}).expect(403);
    assert.match(prof.body.error, /administrador/);
    const escola = await asAdmin(request(app).post('/api/admin/setup/example-course')).send({ schoolId: 'nao-existe' }).expect(400);
    assert.equal(escola.body.field, 'schoolId');

    const first = await asAdmin(request(app).post('/api/admin/setup/example-course')).send({}).expect(200);
    assert.equal(first.body.courseId, 'curso_exemplo');
    assert.equal(first.body.nome, 'Curso Técnico em TI (exemplo)');
    assert.equal(first.body.contagens.avaliacoes, 15);
    const course = db.memory.courses.find(item => item.id === 'curso_exemplo');
    assert.equal(course.schoolId, 'escola_default');
    assert.equal(course.structure.length, 3);
    assert.equal(db.memory.classes.length, 0, 'sem turmas');
    assert.equal(Object.keys(db.memory.evaluations).length, 15);
    assert.ok(fs.existsSync(path.join(process.env.ICLASS_CONTENT_DIR, 'Apostila_FUTEC_1.md')));
    const [entry] = audits('example_course_loaded');
    assert.equal(entry.category, 'academic');
    assert.equal(entry.courseId, 'curso_exemplo');
    assert.equal(entry.details.contagens.apostilas, 15);

    // Checklist: o curso conta; turma e material, não (nada liberado).
    const after = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    const feito = id => after.body.itens.find(item => item.id === id).feito;
    assert.equal(feito('curso'), true);
    assert.equal(feito('turma'), false);
    assert.equal(feito('material'), false);

    // De novo: outro código, chaves renomeadas pela regra do pacote (nada por cima).
    const second = await asAdmin(request(app).post('/api/admin/setup/example-course')).send({}).expect(200);
    assert.equal(second.body.courseId, 'curso_exemplo_2');
    assert.equal(audits('example_course_loaded').length, 2);
    assert.equal(Object.keys(db.memory.evaluations).length, 30);

    // Gravado no banco, junto com a auditoria.
    await db.flush();
    const saved = (await db.readStoredData()).memory;
    assert.ok(saved.courses.some(item => item.id === 'curso_exemplo_2'));
    assert.ok(saved.auditLogs.some(item => item.action === 'example_course_loaded' && item.courseId === 'curso_exemplo_2'));
});

test('[UC-PRIMEIROUSO-006] curso de exemplo danificado: 503 com mensagem em português e nada gravado', async () => {
    const broken = path.join(tempRoot, 'quebrado.iclass-curso.zip');
    fs.writeFileSync(broken, 'isto não é um zip');
    process.env.ICLASS_EXEMPLO_CURSO = broken;
    const res = await asAdmin(request(app).post('/api/admin/setup/example-course')).send({}).expect(503);
    assert.match(res.body.error, /danificado; nada foi gravado/);
    assert.match(res.body.error, /Código do erro: [0-9a-f]{8}/);
    assert.equal(db.memory.courses.length, 0);
    assert.equal(audits('example_course_loaded').length, 0);
});
