// Licença de uso e avisos de terceiros (fase 3, A21b / P6-S10: OPS-21, CRIT-12; D21 do
// desenho do P6). Antes desta subetapa o IClass não pedia o aceite da licença em lugar
// nenhum, settings.install não tinha licenciadoPara nem a licença, e os textos só
// existiam como arquivos do pacote (nenhuma rota os mostrava).
// [UC-LICENCA-001] GET /iclass-licencas.txt (público, sem login) traz a licença do IClass
//   (com a versão) e os avisos de terceiros: o arquivo do pacote quando existe; na pasta do
//   git, o gerador do npm run licencas; sem os dois, o texto diz como gerar.
// [UC-LICENCA-002] a instalação nova aceita a licença no primeiro acesso
//   (settings.install.licenca e eula_accepted na mesma gravação; sem o aceite, 400); quem
//   entrou pela senha temporária aceita no assistente antes de concluir; o nome da
//   instituição do assistente vira o "Licenciado para" (ou, com o assistente já concluído,
//   o nome que a instituição já tem, no aceite); a licença e o licenciadoPara
//   ficam desta instalação ao restaurar o backup de outro computador e voltam depois que a
//   versão 281029f apaga a seção; o banco que já estava em uso não é perguntado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-licenca-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';
delete process.env.ICLASS_TEST_REMOTE_IPS;

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const license = require('../../backend/utils/license.js');
const setupChecklist = require('../../backend/utils/setupChecklist.js');
const { BOOT_NORMALIZATIONS } = require('../../backend/migrations/index.js');
const { createPublicRouter } = require('../../backend/routes/public.js');

const ROOT = path.join(__dirname, '..', '..');
const ADMIN = 'maria@escola.com.br';
const INSTALL_ID = '11111111-2222-4333-8444-555555555555';
const NEW = { nome: 'Maria Diretora', email: 'Maria@Escola.com.br', senha: 'Sala-de-aula-2026', aceitarLicenca: true };
const NORMALIZATION = BOOT_NORMALIZATIONS.find(row => row.id === '2026-11-p6-instalacao-sempre');
let app;

const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);

function baseMemory() {
    db.memory.courses = [];
    db.memory.classes = [];
    db.memory.students = [];
    db.memory.library = [];
    db.memory.legalDocuments = [];
    db.memory.adminSessions = {};
    db.memory.sessions = {};
    db.memory.auditLogs = [];
    db.memory.loginLogs = [];
    db.memory.schools = [{ id: 'escola_default', name: 'Minha instituição', info: {}, branding: {} }];
    db.memory.branding = { id: 'default', primaryColor: '#2563eb' };
    db.memory.schemaMeta = { aplicadas: [], atualizacoes: [], instalacao: { id: INSTALL_ID, criadaEm: 900, licenciadoPara: null, licenca: null } };
}

// Instalação nova antes do primeiro acesso: só a admin@local do bootstrap, sem uso.
function seedBeforeFirstAccess() {
    baseMemory();
    db.memory.admins = [{ name: 'Administrador Geral', email: 'admin@local', role: 'admin', password: db.hashPassword('temporaria-123'), mustChangePassword: true }];
    db.memory.config = { releasedItems: {}, settings: { setup: { origem: 'instalacao-nova' }, install: { id: INSTALL_ID, criadaEm: 900 } } };
}

// Instalação nova cujo administrador entrou pelo caminho antigo (senha temporária da
// admin@local e troca obrigatória): administradorEm marcado, licença ainda não aceita.
function seedOldPathAdmin() {
    baseMemory();
    db.memory.admins = [{ name: 'Maria Diretora', email: ADMIN, role: 'admin', password: db.hashPassword('Sala-de-aula-2026') }];
    db.memory.config = { releasedItems: {}, settings: { setup: { origem: 'instalacao-nova', administradorEm: 1000 }, install: { id: INSTALL_ID, criadaEm: 900 } } };
    return createAdminSession(db.memory, ADMIN);
}

test.before(async () => { await db.init(); app = createApp(); });
test.afterEach(() => { delete process.env.ICLASS_TEST_REMOTE_IPS; license.resetCacheForTests(); });
test.after(async () => {
    await db.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-LICENCA-001] GET /iclass-licencas.txt: licença do IClass e avisos de terceiros, sem login', async () => {
    const res = await request(app).get('/iclass-licencas.txt').expect(200);
    assert.match(res.headers['content-type'], /^text\/plain; charset=utf-8/);
    assert.equal(res.headers['cache-control'], 'no-cache');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    const text = res.text;
    assert.match(text, /^LICENÇAS DO ICLASS/);
    assert.match(text, /LICENÇA DE USO DO IClass\nVersão desta licença: 1/);
    assert.match(text, /MODELO: revisar com um advogado/);
    // Na pasta do git, os avisos saem do mesmo gerador do pacote (npm run licencas).
    assert.match(text, /AVISOS DE TERCEIROS DO ICLASS/);
    ['express ', 'sqlite3 ', 'react ', 'dompurify '].forEach(name => assert.ok(text.includes(`\n${name}`), `avisos com ${name.trim()}`));
    assert.ok(text.indexOf('LICENÇA DE USO DO IClass') < text.indexOf('AVISOS DE TERCEIROS'), 'a licença do IClass vem antes');

    // Outro aparelho, com o painel só neste computador: continua aberto (não é do painel).
    process.env.ICLASS_TEST_REMOTE_IPS = '127.0.0.1,::1';
    const previous = structuredClone(db.memory.config.settings.network || null);
    db.memory.config.settings.network = { adminAccess: 'local', studentsHttps: false };
    try {
        const remote = await request(app).get('/iclass-licencas.txt').expect(200);
        assert.match(remote.text, /LICENÇA DE USO DO IClass/);
    } finally {
        if (previous) db.memory.config.settings.network = previous;
        else delete db.memory.config.settings.network;
    }
});

test('[UC-LICENCA-001] textos: o arquivo do pacote vale; sem ele e sem o gerador, o aviso de como gerar; versão da licença', () => {
    const pkg = fs.mkdtempSync(path.join(tempRoot, 'pacote-'));
    fs.writeFileSync(path.join(pkg, 'LICENSE.txt'), '﻿LICENÇA\r\nVersão desta licença: 7 (teste)\r\n\r\nTexto.\r\n');
    fs.writeFileSync(path.join(pkg, 'THIRD_PARTY_NOTICES.txt'), 'AVISOS DO PACOTE\nexpress 5\n');
    const info = license.licenseInfo({ root: pkg });
    assert.equal(info.versao, '7');
    assert.equal(info.texto.includes('\r'), false, 'fim de linha LF');
    assert.match(info.sha256, /^[0-9a-f]{64}$/);
    const packaged = license.licensesText({ root: pkg });
    assert.match(packaged, /Versão desta licença: 7/);
    assert.match(packaged, /AVISOS DO PACOTE\nexpress 5/);
    assert.equal(license.thirdPartyNotices({ root: pkg }).origem, 'arquivo');

    // Pasta sem os avisos e sem scripts/release: diz como gerar, sem quebrar.
    fs.rmSync(path.join(pkg, 'THIRD_PARTY_NOTICES.txt'));
    const missing = license.thirdPartyNotices({ root: pkg });
    assert.equal(missing.disponivel, false);
    assert.equal(missing.texto, license.NOTICES_MISSING_TEXT);
    assert.match(license.licensesText({ root: pkg }), /npm run licencas/);
    // O gerador que falha também não derruba a página.
    assert.equal(license.thirdPartyNotices({ root: pkg, generate: () => { throw new Error('sem node_modules'); } }).disponivel, false);

    // Sem LICENSE.txt: a página diz que falta; versão sem a linha: código do conteúdo.
    fs.rmSync(path.join(pkg, 'LICENSE.txt'));
    assert.equal(license.licenseInfo({ root: pkg }).disponivel, false);
    assert.match(license.licensesText({ root: pkg }), /O arquivo LICENSE.txt não está nesta pasta/);
    assert.match(license.licenseVersion('Licença sem versão'), /^texto-[0-9a-f]{8}$/);

    // A licença do repositório: a versão 1 e a cláusula do aceite.
    const repo = license.licenseInfo({ root: ROOT });
    assert.equal(repo.versao, '1');
    assert.match(repo.texto, /Quem cria a conta do administrador numa instalação nova aceita esta licença/);

    // A rota usa o texto de utils/license.js (o pacote monta o mesmo pela pasta dele).
    const router = createPublicRouter({ licensesText: () => 'X' });
    assert.ok(router.stack.some(layer => layer.route && layer.route.path === '/iclass-licencas.txt'));
});

test('[UC-LICENCA-001] na pasta do git, o gerador dos avisos que falha roda uma vez por processo (a rota é pública)', async () => {
    // Antes, só o sucesso ficava guardado: com uma dependência sem o texto da licença, cada
    // GET /iclass-licencas.txt varria node_modules de novo, sem login.
    const generator = require(path.join(ROOT, 'scripts', 'release', 'licencas.js'));
    const original = generator.noticesFor;
    let calls = 0;
    generator.noticesFor = () => { calls += 1; throw new Error('dependência sem o texto da licença'); };
    license.resetCacheForTests();
    try {
        for (let i = 0; i < 3; i += 1) {
            const res = await request(app).get('/iclass-licencas.txt').expect(200);
            assert.match(res.text, /npm run licencas/);
        }
        assert.equal(calls, 1, 'o gerador rodou uma vez só');
        // Um gerador passado de fora (testes, outra pasta) não usa nem grava o guardado.
        assert.equal(license.thirdPartyNotices({ generate: () => 'AVISOS X\n' }).texto, 'AVISOS X\n');
        assert.equal(calls, 1);
    } finally {
        generator.noticesFor = original;
        license.resetCacheForTests();
    }
});

test('[UC-LICENCA-001] os package.json declaram a licença (OPS-21: antes não havia o campo)', () => {
    [path.join(ROOT, 'package.json'), path.join(ROOT, 'web', 'package.json')].forEach(file => {
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).license, 'SEE LICENSE IN LICENSE.txt', file);
    });
});

test('[UC-LICENCA-002] primeiro acesso: sem o aceite, 400 e nada muda; com o aceite, licença e eula_accepted na mesma gravação', async () => {
    seedBeforeFirstAccess();
    const before = JSON.stringify({ admins: db.memory.admins, config: db.memory.config, schemaMeta: db.memory.schemaMeta });
    for (const aceitarLicenca of [undefined, false]) {
        const body = { ...NEW };
        if (aceitarLicenca === undefined) delete body.aceitarLicenca;
        else body.aceitarLicenca = aceitarLicenca;
        const refused = await request(app).post('/api/setup/first-admin').send(body).expect(400);
        assert.equal(refused.body.field, 'aceitarLicenca');
        assert.equal(refused.body.code, 'license_not_accepted');
        assert.equal(refused.body.error, 'Para continuar, leia e aceite a licença de uso do IClass.');
    }
    const wrongType = await request(app).post('/api/setup/first-admin').send({ ...NEW, aceitarLicenca: 'sim' }).expect(400);
    assert.equal(wrongType.body.field, 'aceitarLicenca');
    assert.equal(JSON.stringify({ admins: db.memory.admins, config: db.memory.config, schemaMeta: db.memory.schemaMeta }), before, 'nenhuma recusa grava');
    assert.equal(audits('eula_accepted').length, 0);

    const t0 = Date.now();
    const res = await request(app).post('/api/setup/first-admin').send(NEW).expect(200);
    assert.equal(res.body.email, ADMIN);
    const install = db.memory.config.settings.install;
    assert.equal(install.id, INSTALL_ID, 'a identidade fica');
    assert.equal(install.licenca.versao, '1');
    assert.ok(install.licenca.aceitaEm >= t0);
    assert.equal(install.licenca.aceitaPor, ADMIN);
    assert.equal(install.licenca.sha256, license.licenseInfo().sha256);
    assert.deepEqual(db.memory.schemaMeta.instalacao.licenca, install.licenca, 'a cópia de schemaMeta acompanha');
    const [entry] = audits('eula_accepted');
    assert.equal(entry.category, 'system');
    assert.deepEqual(entry.details, { versao: '1', origem: 'primeiro-acesso' });
    assert.equal(audits('setup_admin_created').length, 1);

    // Gravado no banco: a licença e a cópia.
    await db.flush();
    const saved = (await db.readStoredData()).memory;
    assert.equal(saved.config.settings.install.licenca.aceitaPor, ADMIN);
    assert.equal(saved.schemaMeta.instalacao.licenca.aceitaPor, ADMIN);

    // O assistente não pede de novo.
    const token = res.body.sessionToken;
    const check = await request(app).get('/api/admin/setup/checklist').set('x-admin-session', token).expect(200);
    assert.equal(check.body.licencaPendente, false);
    assert.equal(check.body.assistentePendente, true);
});

test('[UC-LICENCA-002] caminho antigo (senha temporária): o assistente pede o aceite antes de concluir; o nome da instituição vira o "Licenciado para"', async () => {
    const token = seedOldPathAdmin();
    const asAdmin = req => req.set('x-admin-session', token);
    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.licencaPendente, true);
    assert.equal(check.body.assistentePendente, true);

    for (const acao of ['concluir', 'pular']) {
        const blocked = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao }).expect(409);
        assert.equal(blocked.body.code, 'license_pending');
    }
    const noAccept = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca' }).expect(400);
    assert.equal(noAccept.body.field, 'aceitarLicenca');
    assert.equal(db.memory.config.settings.install.licenca, undefined);

    const accepted = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca', aceitarLicenca: true }).expect(200);
    assert.equal(accepted.body.alterado, true);
    assert.equal(db.memory.config.settings.install.licenca.aceitaPor, ADMIN);
    assert.deepEqual(audits('eula_accepted')[0].details, { versao: '1', origem: 'assistente' });
    const again = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca', aceitarLicenca: true }).expect(200);
    assert.equal(again.body.alterado, false, 'aceitar de novo não muda nem audita');
    assert.equal(audits('eula_accepted').length, 1);

    // Passo 1 do assistente: a marca e a escola com o nome da instituição.
    db.memory.branding.displayName = '  Escola   Técnica Centro ';
    db.memory.schools[0].name = 'Escola Técnica Centro';
    const done = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'concluir', passosFeitos: ['instituicao'] }).expect(200);
    assert.equal(done.body.alterado, true);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Centro');
    assert.equal(db.memory.schemaMeta.instalacao.licenciadoPara, 'Escola Técnica Centro');
    assert.deepEqual(audits('setup_completed')[0].details, { passosFeitos: ['instituicao'], pulado: false, licenciadoPara: 'Escola Técnica Centro' });
    await db.flush();
    assert.equal((await db.readStoredData()).memory.schemaMeta.instalacao.licenciadoPara, 'Escola Técnica Centro');

    // Sobre o IClass mostra os dois.
    const about = await asAdmin(request(app).get('/api/admin/system/about')).expect(200);
    assert.equal(about.body.instalacao.licenciadoPara, 'Escola Técnica Centro');
    assert.equal(about.body.instalacao.licencaAceita, true);
    assert.equal(about.body.instalacao.licencaPedida, true);
    assert.equal(about.body.instalacao.licenca.versao, '1');
    assert.equal(about.body.instalacao.licenca.aceitaPor, ADMIN);

    // Renomear a marca depois não troca a licença.
    db.memory.branding.displayName = 'Outro Nome';
    assert.equal(license.setLicensedToIfMissing(db.memory, 'Outro Nome'), null);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Centro');
});

test('[UC-LICENCA-002] assistente já concluído sem a licença (instalação restaurada noutro computador): o painel pede o aceite e o nome vira o "Licenciado para"', async () => {
    const token = seedOldPathAdmin();
    // Como o restaurar da backup-cli deixa: o assistente concluído veio do backup; a licença
    // e o "Licenciado para" eram do outro computador e não vieram.
    db.memory.config.settings.setup.assistenteConcluidoEm = 2000;
    db.memory.branding.displayName = 'Escola Técnica Alfa';
    const asAdmin = req => req.set('x-admin-session', token);
    const check = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(check.body.assistentePendente, false);
    assert.equal(check.body.licencaPendente, true);
    const about = await asAdmin(request(app).get('/api/admin/system/about')).expect(200);
    assert.equal(about.body.instalacao.licencaPendente, true);

    const accepted = await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca', aceitarLicenca: true }).expect(200);
    assert.equal(accepted.body.alterado, true);
    assert.equal(accepted.body.setup.assistenteConcluidoEm, 2000);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(db.memory.schemaMeta.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    assert.deepEqual(audits('eula_accepted')[0].details, { versao: '1', origem: 'assistente', licenciadoPara: 'Escola Técnica Alfa' });
    await db.flush();
    assert.equal((await db.readStoredData()).memory.config.settings.install.licenciadoPara, 'Escola Técnica Alfa');
    const after = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(after.body.licencaPendente, false);
    const aboutAfter = await asAdmin(request(app).get('/api/admin/system/about')).expect(200);
    assert.equal(aboutAfter.body.instalacao.licencaPendente, false);

    // Com o assistente ainda por fazer, o aceite não grava o nome (o passo 1 ainda pode
    // trocá-lo; quem grava é o concluir).
    seedOldPathAdmin();
    db.memory.branding.displayName = 'Escola Técnica Alfa';
    assert.deepEqual(setupChecklist.applyWizardAction(db.memory, 'aceitar-licenca', { email: ADMIN }).details, { versao: '1', origem: 'assistente' });
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);

    // Com o nome de fábrica, o aceite não inventa um "Licenciado para".
    seedOldPathAdmin();
    db.memory.config.settings.setup.assistenteConcluidoEm = 2000;
    const plain = setupChecklist.applyWizardAction(db.memory, 'aceitar-licenca', { email: ADMIN });
    assert.equal(plain.changed, true);
    assert.deepEqual(plain.details, { versao: '1', origem: 'assistente' });
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
});

test('[UC-LICENCA-002] assistente com o nome de fábrica (passo 1 pulado): sem "Licenciado para"; o banco em uso não é perguntado', async () => {
    const token = seedOldPathAdmin();
    db.memory.config.settings.install.licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN };
    await request(app).post('/api/admin/setup/wizard').set('x-admin-session', token).send({ acao: 'pular' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    assert.deepEqual(audits('setup_completed')[0].details, { passosFeitos: [], pulado: true });

    // Banco que já estava em uso (origem 'migrada', como o do Alan): nunca pedido.
    const migrada = { config: { settings: { setup: { origem: 'migrada', administradorEm: 1, assistenteConcluidoEm: 1 } } } };
    assert.equal(license.licenseAcceptanceRequired(migrada), false);
    assert.equal(setupChecklist.setupChecklist(migrada, { fullAdmin: true }).licencaPendente, false);
    assert.equal(license.licenseAcceptanceRequired({ config: { settings: { setup: { origem: 'instalacao-nova' } } } }), true);
    // Só o administrador pleno vê o aceite pendente.
    const nova = { config: { settings: { setup: { origem: 'instalacao-nova', administradorEm: 1 } } } };
    assert.equal(setupChecklist.setupChecklist(nova, { fullAdmin: false }).licencaPendente, false);
    assert.equal(setupChecklist.setupChecklist(nova, { fullAdmin: true }).licencaPendente, true);
    assert.equal(license.cleanLicensedTo(' a '), null);
    assert.equal(license.cleanLicensedTo('x'.repeat(200)).length, license.LICENSED_TO_MAX);
});

// A21b ajuste 2: o assistente pulado sem nome, com o nome dado depois pelos Primeiros
// passos (Identidade ou Escolas). Antes, o item "escola" ficava feito e o "Licenciado
// para" ficava "Não informado" para sempre (só concluir, pular e aceitar gravavam).
test('[UC-LICENCA-002] assistente pulado sem nome: o nome dado depois em Identidade ou numa escola vira o "Licenciado para", uma vez', async () => {
    let token = seedOldPathAdmin();
    let asAdmin = req => req.set('x-admin-session', token);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca', aceitarLicenca: true }).expect(200);
    // Antes de concluir ou pular, o nome salvo em Identidade (o passo 1) não grava: quem
    // grava é o concluir.
    await asAdmin(request(app).post('/api/branding')).send({ displayName: 'Nome Provisório' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    await asAdmin(request(app).post('/api/branding')).send({ displayName: 'Minha instituição' }).expect(200);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'pular' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    const before = await asAdmin(request(app).get('/api/admin/setup/checklist')).expect(200);
    assert.equal(before.body.itens.find(item => item.id === 'escola').feito, false);

    await asAdmin(request(app).post('/api/branding')).send({ displayName: 'Colégio Beta' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Colégio Beta');
    assert.equal(db.memory.schemaMeta.instalacao.licenciadoPara, 'Colégio Beta');
    assert.equal(audits('license_holder_set').length, 1);
    assert.equal(audits('license_holder_set')[0].category, 'system');
    assert.equal(audits('license_holder_set')[0].actor, ADMIN);
    assert.deepEqual(audits('license_holder_set')[0].details, { licenciadoPara: 'Colégio Beta', origem: 'identidade' });
    await db.flush();
    const stored = (await db.readStoredData()).memory;
    assert.equal(stored.config.settings.install.licenciadoPara, 'Colégio Beta');
    assert.equal(stored.schemaMeta.instalacao.licenciadoPara, 'Colégio Beta', 'a cópia vai junto (senão o boot seguinte a apagava)');
    const about = await asAdmin(request(app).get('/api/admin/system/about')).expect(200);
    assert.equal(about.body.instalacao.licenciadoPara, 'Colégio Beta');

    // Renomear depois não troca a licença nem audita de novo.
    await asAdmin(request(app).post('/api/branding')).send({ displayName: 'Colégio Beta Novo' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Colégio Beta');
    assert.equal(audits('license_holder_set').length, 1);

    // O nome dado numa escola (Escolas: editar) vale do mesmo jeito.
    token = seedOldPathAdmin();
    asAdmin = req => req.set('x-admin-session', token);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'aceitar-licenca', aceitarLicenca: true }).expect(200);
    await asAdmin(request(app).post('/api/admin/setup/wizard')).send({ acao: 'pular' }).expect(200);
    await asAdmin(request(app).post('/api/admin/schools/update')).send({ id: 'escola_default', name: 'Escola Gama' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Gama');
    assert.deepEqual(audits('license_holder_set')[0].details, { licenciadoPara: 'Escola Gama', origem: 'escola' });

    // Sem a licença aceita (assistente concluído pelo backup), salvar o nome não grava: o
    // aceite é que grava.
    token = seedOldPathAdmin();
    db.memory.config.settings.setup.assistenteConcluidoEm = 2000;
    await request(app).post('/api/branding').set('x-admin-session', token).send({ displayName: 'Colégio Beta' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    assert.equal(audits('license_holder_set').length, 0);

    // O banco que já estava em uso (origem 'migrada', como o do Alan) nunca é tocado.
    token = seedOldPathAdmin();
    db.memory.config.settings.setup = { origem: 'migrada', administradorEm: 1, assistenteConcluidoEm: 1 };
    db.memory.config.settings.install.licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN };
    await request(app).post('/api/branding').set('x-admin-session', token).send({ displayName: 'Escola do Alan' }).expect(200);
    await request(app).post('/api/admin/schools/create').set('x-admin-session', token).send({ name: 'Escola Nova' }).expect(200);
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    assert.equal(audits('license_holder_set').length, 0);
    assert.equal(setupChecklist.fillLicensedToFromInstitution(db.memory), null);
});

// A21b ajuste 2: o launcher abre o /primeiro-acesso depois de instalar; o administrador
// cria a conta com o aceite (sem nome ainda) e depois restaura o backup do computador
// antigo, que traz o assistente concluído e o nome da instituição. Antes o "Licenciado
// para" ficava "Não informado" para sempre (a licença já estava aceita e o assistente
// concluído: nada mais gravava).
test('[UC-LICENCA-002] instalação que já aceitou a licença recebe o backup do outro computador: o nome do backup vira o "Licenciado para"', async () => {
    const token = seedOldPathAdmin();
    const install = db.memory.config.settings.install;
    install.licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN };
    license.mirrorLicenseFields(db.memory);
    const backupFrom = ({ setup, name }) => ({
        type: 'iclass-backup-data',
        version: '3.0',
        exportedAt: new Date().toISOString(),
        data: {
            courses: [], classes: [], students: [],
            schools: [{ id: 'escola_default', name: 'Minha instituição', info: {}, branding: {} }],
            branding: { id: 'default', displayName: name, primaryColor: '#2563eb' },
            admins: structuredClone(db.memory.admins),
            config: { releasedItems: {}, settings: { setup, install: { id: 'outro', criadaEm: 1, licenciadoPara: name, licenca: { versao: '1', aceitaEm: 1, aceitaPor: 'outro@x.com' } } } },
            schemaMeta: structuredClone(db.memory.schemaMeta),
        },
    });
    const restore = (session, backup) => request(app).post('/api/admin/backup/restore').set('x-admin-session', session)
        .field('confirm', 'RESTAURAR').field('acceptLegacy', '1')
        .attach('file', Buffer.from(JSON.stringify(backup)), 'backup.json');
    const res = await restore(token, backupFrom({ setup: { origem: 'instalacao-nova', administradorEm: 1, assistenteConcluidoEm: 3000 }, name: 'Escola Técnica Alfa' }));
    assert.equal(res.status, 200, res.text);
    assert.equal(db.memory.config.settings.install.id, INSTALL_ID, 'a identidade é desta instalação');
    assert.deepEqual(db.memory.config.settings.install.licenca, { versao: '1', aceitaEm: 5, aceitaPor: ADMIN }, 'a licença é a deste computador');
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(db.memory.schemaMeta.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    const filled = audits('license_holder_set');
    assert.equal(filled.length, 1);
    assert.equal(filled[0].actor, 'sistema');
    assert.deepEqual(filled[0].details, { licenciadoPara: 'Escola Técnica Alfa', origem: 'restauracao' });
    await db.flush();
    const stored = (await db.readStoredData()).memory;
    assert.equal(stored.config.settings.install.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(stored.schemaMeta.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    // A normalização do boot seguinte não apaga (a cópia foi junto).
    assert.equal(NORMALIZATION.run(stored, { origem: 'boot', now: Date.now() }), false);

    // Restaurar outro backup depois não troca o "Licenciado para".
    const session = createAdminSession(db.memory, ADMIN);
    const again = await restore(session, backupFrom({ setup: { origem: 'instalacao-nova', administradorEm: 1, assistenteConcluidoEm: 3000 }, name: 'Outra Escola' }));
    assert.equal(again.status, 200, again.text);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Alfa');

    // Backup de um IClass em uso (origem 'migrada'): a instalação vira 'migrada' e o
    // "Licenciado para" não é preenchido com o nome de lá.
    const other = seedOldPathAdmin();
    db.memory.config.settings.install.licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN };
    license.mirrorLicenseFields(db.memory);
    const migrated = await restore(other, backupFrom({ setup: { origem: 'migrada', administradorEm: 1, assistenteConcluidoEm: 1 }, name: 'Escola do Alan' }));
    assert.equal(migrated.status, 200, migrated.text);
    assert.equal(db.memory.config.settings.setup.origem, 'migrada');
    assert.equal(db.memory.config.settings.install.licenciadoPara, undefined);
    assert.equal(audits('license_holder_set').length, 0);
});

test('[UC-LICENCA-002] a licença é desta instalação: restaurar o backup de outro computador não a troca', async () => {
    const token = seedOldPathAdmin();
    const install = db.memory.config.settings.install;
    install.licenciadoPara = 'Escola Técnica Centro';
    install.licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN };
    license.mirrorLicenseFields(db.memory);
    const backup = {
        type: 'iclass-backup-data',
        version: '3.0',
        exportedAt: new Date().toISOString(),
        data: {
            courses: [], classes: [], students: [], schools: structuredClone(db.memory.schools), branding: structuredClone(db.memory.branding),
            admins: structuredClone(db.memory.admins),
            config: { releasedItems: {}, settings: { setup: { origem: 'instalacao-nova', administradorEm: 1 }, install: { id: 'outro', criadaEm: 1, licenciadoPara: 'Outra escola', licenca: { versao: '0', aceitaEm: 1, aceitaPor: 'outro@x.com' } } } },
            schemaMeta: structuredClone(db.memory.schemaMeta),
        },
    };
    const res = await request(app).post('/api/admin/backup/restore').set('x-admin-session', token)
        .field('confirm', 'RESTAURAR').field('acceptLegacy', '1')
        .attach('file', Buffer.from(JSON.stringify(backup)), 'backup.json');
    assert.equal(res.status, 200, res.text);
    assert.equal(db.memory.config.settings.install.id, INSTALL_ID);
    assert.equal(db.memory.config.settings.install.licenciadoPara, 'Escola Técnica Centro');
    assert.deepEqual(db.memory.config.settings.install.licenca, { versao: '1', aceitaEm: 5, aceitaPor: ADMIN });
});

test('[UC-LICENCA-002] a versão 281029f apaga a seção ou traz a de outro backup: a normalização de todo boot põe a licença de volta', () => {
    const ctx = { origem: 'boot', now: 1763424000000 };
    const licenca = { versao: '1', aceitaEm: 5, aceitaPor: ADMIN, sha256: 'a'.repeat(64) };
    const memory = { config: { settings: { install: { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola Técnica Centro', licenca } } }, schemaMeta: { aplicadas: [], atualizacoes: [] } };
    assert.equal(NORMALIZATION.run(memory, ctx), true);
    assert.deepEqual(memory.schemaMeta.instalacao, { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola Técnica Centro', licenca });
    assert.equal(NORMALIZATION.run(memory, ctx), false, 'idempotente');

    // Salvar Configurações na 281029f apaga a seção inteira.
    delete memory.config.settings.install;
    assert.equal(NORMALIZATION.run(memory, ctx), true);
    assert.deepEqual(memory.config.settings.install, { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola Técnica Centro', licenca });

    // Restaurar pela tela da 281029f o backup de outra escola: tudo volta a ser daqui.
    memory.config.settings.install = { id: 'outro', criadaEm: 1, licenciadoPara: 'Outra escola', licenca: { versao: '0', aceitaEm: 1 } };
    assert.equal(NORMALIZATION.run(memory, ctx), true);
    assert.deepEqual(memory.config.settings.install, { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola Técnica Centro', licenca });

    // Cópia de antes do A21b (só id e criadaEm): adota o que a seção tem.
    const older = { config: { settings: { install: { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola X' } } }, schemaMeta: { aplicadas: [], atualizacoes: [], instalacao: { id: INSTALL_ID, criadaEm: 900 } } };
    assert.equal(NORMALIZATION.run(older, ctx), true);
    assert.deepEqual(older.schemaMeta.instalacao, { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola X', licenca: null });
    assert.deepEqual(older.config.settings.install, { id: INSTALL_ID, criadaEm: 900, licenciadoPara: 'Escola X' });
});
