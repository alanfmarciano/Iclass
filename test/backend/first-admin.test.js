// Primeiro acesso de uma instalação nova (fase 3, A20 / P6-S6: OPS-09, UXI-04, SEG-21; D16
// do desenho do P6). Enquanto ninguém criou o administrador de verdade, a única conta é a
// admin@local do bootstrap (troca obrigatória e senha temporária no bootstrap-admin.txt) e
// ela nunca foi usada, quem está no próprio computador do IClass cria o administrador em
// /primeiro-acesso, sem a senha do arquivo:
// - GET /api/setup/state: { primeiroAcesso, esteComputador }, só booleanos;
// - POST /api/setup/first-admin: a admin@local recebe nome, e-mail e senha (política do
//   instrutor), a troca obrigatória sai, settings.setup.administradorEm é marcado, o
//   arquivo é apagado e a resposta traz a sessão (igual ao admin-login). 403 de outro
//   aparelho ou de outra origem, 409 já configurado, 400 com o campo.
// O caminho antigo (admin@local + senha do arquivo + troca) continua e também apaga o
// arquivo. A configuração inicial é protegida (POST genérico e restauração).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-first-admin-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';
delete process.env.ICLASS_TEST_REMOTE_IPS;

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const setupState = require('../../backend/utils/setupState.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');

const TEMP_PASSWORD = 'temporaria-123';
const NEW = { nome: 'Maria Diretora', email: 'Maria@Escola.com.br', senha: 'Sala-de-aula-2026', aceitarLicenca: true };
const bootstrapFile = path.join(tempRoot, 'bootstrap-admin.txt');
let app;

function seedFreshInstall() {
    db.memory.admins = [{ name: 'Administrador Geral', email: 'admin@local', role: 'admin', password: db.hashPassword(TEMP_PASSWORD), mustChangePassword: true }];
    db.memory.courses = [];
    db.memory.classes = [];
    db.memory.students = [];
    db.memory.adminSessions = {};
    db.memory.sessions = {};
    db.memory.auditLogs = [];
    db.memory.loginLogs = [];
    db.memory.config = { releasedItems: {}, settings: { setup: { origem: 'instalacao-nova' } } };
    fs.writeFileSync(bootstrapFile, `Usuário: admin@local\nSenha temporária: ${TEMP_PASSWORD}\nTroque a senha no primeiro acesso.\n`);
}

const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);

test.before(async () => { await db.init(); app = createApp(); });
test.beforeEach(() => { seedFreshInstall(); });
test.afterEach(() => { delete process.env.ICLASS_TEST_REMOTE_IPS; });
test.after(async () => {
    await db.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-PRIMEIROUSO-002] GET /api/setup/state: primeiro acesso pendente só neste computador e só com booleanos', async () => {
    const pending = await request(app).get('/api/setup/state').expect(200);
    assert.deepEqual(pending.body, { primeiroAcesso: true, esteComputador: true });

    // Outro aparelho (ICLASS_TEST_REMOTE_IPS com TEST_MODE): nada pendente para ele.
    process.env.ICLASS_TEST_REMOTE_IPS = '127.0.0.1,::1';
    const remote = await request(app).get('/api/setup/state').expect(200);
    assert.deepEqual(remote.body, { primeiroAcesso: false, esteComputador: false });
    delete process.env.ICLASS_TEST_REMOTE_IPS;

    // Já configurado: setup.administradorEm existe.
    db.memory.config.settings.setup.administradorEm = Date.now();
    const done = await request(app).get('/api/setup/state').expect(200);
    assert.deepEqual(done.body, { primeiroAcesso: false, esteComputador: true });
});

test('[UC-PRIMEIROUSO-002] POST /api/setup/first-admin cria o administrador, apaga a senha inicial e devolve a sessão', async () => {
    const res = await request(app).post('/api/setup/first-admin').send(NEW).expect(200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.email, 'maria@escola.com.br');
    assert.equal(res.body.name, 'Maria Diretora');
    assert.equal(res.body.role, 'admin');
    assert.equal(res.body.mustChangePassword, false);
    assert.equal(res.body.redirect, '/bem-vindo', 'o primeiro acesso segue para o assistente (A21)');
    assert.ok(Array.isArray(res.body.effectivePermissions) && res.body.effectivePermissions.length > 0, 'mesmos campos do admin-login');
    assert.match(res.body.sessionToken, /\S{20,}/);

    // A própria conta admin@local virou a da Maria: uma conta só, sem troca obrigatória.
    assert.equal(db.memory.admins.length, 1);
    const account = db.memory.admins[0];
    assert.equal(account.email, 'maria@escola.com.br');
    assert.equal(account.name, 'Maria Diretora');
    assert.equal(account.mustChangePassword, false);
    assert.equal(db.verifyPassword(account.password, NEW.senha), true);
    assert.equal(db.verifyPassword(account.password, TEMP_PASSWORD), false);
    const setup = db.memory.config.settings.setup;
    assert.equal(setup.origem, 'instalacao-nova');
    assert.ok(Number.isFinite(setup.administradorEm) && setup.administradorEm > 0);
    assert.equal(setup.assistenteConcluidoEm, undefined, 'o assistente (A21) ainda vai aparecer');

    // O arquivo saiu do disco e a auditoria diz quem criou e que a senha inicial foi apagada.
    assert.equal(fs.existsSync(bootstrapFile), false);
    const created = audits('setup_admin_created');
    assert.equal(created.length, 1);
    assert.equal(created[0].actor, 'maria@escola.com.br');
    assert.equal(created[0].category, 'account');
    assert.deepEqual(created[0].details, { origem: 'primeiro-acesso' });
    const removed = audits('bootstrap_credential_removed');
    assert.equal(removed.length, 1);
    assert.equal(removed[0].category, 'security');
    assert.deepEqual(removed[0].details, { quando: 'primeiro-acesso' });

    // A sessão devolvida vale no painel; a senha temporária não entra mais.
    const who = await request(app).get('/api/admin/whoami').set('x-admin-session', res.body.sessionToken).expect(200);
    assert.equal(who.body.email, 'maria@escola.com.br');
    await request(app).post('/api/session/admin-login').send({ email: 'maria@escola.com.br', password: NEW.senha }).expect(200);
    const old = await request(app).post('/api/session/admin-login').send({ email: 'admin@local', password: TEMP_PASSWORD });
    assert.notEqual(old.status, 200);

    // Gravado no banco (a memória não é a única cópia).
    await db.flush();
    const state = await request(app).get('/api/setup/state').expect(200);
    assert.deepEqual(state.body, { primeiroAcesso: false, esteComputador: true });

    // Segunda vez: 409, nada muda.
    const again = await request(app).post('/api/setup/first-admin').send({ ...NEW, email: 'outro@escola.com.br' }).expect(409);
    assert.equal(again.body.code, 'setup_done');
    assert.equal(again.body.error, 'O IClass já está configurado. Entre com a sua conta.');
    assert.equal(db.memory.admins.length, 1);
    assert.equal(db.memory.admins[0].email, 'maria@escola.com.br');
});

test('[UC-PRIMEIROUSO-002] first-admin e state só valem com Host e Origin de laço de verdade (DNS rebinding)', async () => {
    const setupMode = require('../../backend/routes/setupMode.js');
    for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '[::1]', '::1']) {
        assert.equal(setupMode.isLoopbackHostname(host), true, host);
    }
    for (const host of ['127.0.0.1.attacker.example', '127.0.0.1.nip.io', 'localhost.evil.com', 'localhost.', '127.example', '10.0.0.5', '192.168.0.10', '[::2]', '', 'iclass.local']) {
        assert.equal(setupMode.isLoopbackHostname(host), false, host);
    }

    const snapshot = () => JSON.stringify({ admins: db.memory.admins, setup: db.memory.config.settings.setup });
    const before = snapshot();
    // Um nome de DNS que aponta para 127.0.0.1 (o pedido chega pelo loopback): o navegador
    // manda esse nome no Host e no Origin. Nada muda.
    const rebinding = [
        { Host: '127.0.0.1.attacker.example:5111', Origin: 'http://127.0.0.1.attacker.example:5111' },
        { Host: '127.0.0.1.nip.io:5111', Origin: 'http://127.0.0.1.nip.io:5111' },
        { Host: '127.0.0.1.nip.io:5111' },
        { Host: 'localhost.evil.com:5111', Origin: 'http://localhost:5111' },
        { Host: 'localhost:5111', Origin: 'http://127.0.0.1.nip.io:5111' },
        { Host: 'localhost:5111', Origin: 'null' },
    ];
    for (const headers of rebinding) {
        const res = await request(app).post('/api/setup/first-admin').set(headers).send(NEW).expect(403);
        assert.equal(res.body.code, 'setup_other_origin', JSON.stringify(headers));
    }
    const state = await request(app).get('/api/setup/state').set('Host', '127.0.0.1.attacker.example:5111').expect(200);
    assert.deepEqual(state.body, { primeiroAcesso: false, esteComputador: false });
    assert.equal(snapshot(), before);
    assert.equal(fs.existsSync(bootstrapFile), true);

    // localhost, 127.x e [::1] continuam (com ou sem Origin).
    const okState = await request(app).get('/api/setup/state').set('Host', '[::1]:5111').expect(200);
    assert.deepEqual(okState.body, { primeiroAcesso: true, esteComputador: true });
    await request(app).post('/api/setup/first-admin').set({ Host: '[::1]:5111', Origin: 'http://[::1]:5111' }).send({ ...NEW, nome: '' }).expect(400);
    await request(app).post('/api/setup/first-admin').set({ Host: '127.0.0.2:5111' }).send({ ...NEW, nome: '' }).expect(400);
    const created = await request(app).post('/api/setup/first-admin').set({ Host: 'LOCALHOST:5111', Origin: 'http://localhost:5111' }).send(NEW).expect(200);
    assert.equal(created.body.email, 'maria@escola.com.br');
});

test('[UC-PRIMEIROUSO-002] first-admin: o limite de 4 KB vale também para o corpo enviado em pedaços (sem Content-Length)', async () => {
    const http = require('node:http');
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const { port } = server.address();
    const send = (pathname, payload) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        // Vários write() sem Content-Length: o Node manda Transfer-Encoding: chunked.
        for (let i = 0; i < payload.length; i += 1024) req.write(payload.slice(i, i + 1024));
        req.end();
    });
    try {
        const before = JSON.stringify(db.memory.admins);
        const payload = JSON.stringify({ ...NEW, pad: 'x'.repeat(200000) });
        for (const pathname of ['/api/setup/first-admin', '/API/Setup/First-Admin/', '/api/setup/first-admin/']) {
            const res = await send(pathname, payload);
            assert.equal(res.status, 413, `${pathname}: ${res.text}`);
            assert.match(JSON.parse(res.text).error, /grandes demais/);
        }
        assert.equal(JSON.stringify(db.memory.admins), before, 'nada criado');
        assert.equal(setupState.isFirstAccessPending(db.memory), true);

        // O mesmo formulário, pequeno e em pedaços, passa.
        const ok = await send('/api/setup/first-admin', JSON.stringify(NEW));
        assert.equal(ok.status, 200, ok.text);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('[UC-PRIMEIROUSO-002] first-admin recusa outro aparelho, outra origem e dados ruins (sem mudar nada)', async () => {
    const snapshot = () => JSON.stringify({ admins: db.memory.admins, setup: db.memory.config.settings.setup });
    const before = snapshot();

    process.env.ICLASS_TEST_REMOTE_IPS = '127.0.0.1,::1';
    const remote = await request(app).post('/api/setup/first-admin').send(NEW).expect(403);
    assert.equal(remote.body.code, 'setup_other_device');
    assert.match(remote.body.error, /^O primeiro acesso só funciona no computador onde o IClass foi instalado\. Abra o IClass nele, pelo endereço http:\/\/localhost:\d+\.$/);
    delete process.env.ICLASS_TEST_REMOTE_IPS;

    const site = await request(app).post('/api/setup/first-admin').set('Origin', 'https://site-qualquer.example').send(NEW).expect(403);
    assert.equal(site.body.code, 'setup_other_origin');
    await request(app).post('/api/setup/first-admin').set('Origin', 'http://localhost:3000').send({ ...NEW, nome: '' }).expect(400);

    const cases = [
        [{ ...NEW, nome: '' }, 'nome', 'Informe o seu nome.'],
        [{ ...NEW, nome: 'Al' }, 'nome', 'O nome precisa ter pelo menos 3 letras.'],
        [{ ...NEW, nome: 'x'.repeat(81) }, 'nome', 'O campo "seu nome" aceita no máximo 80 caracteres.'],
        [{ ...NEW, nome: 42 }, 'nome', 'O campo "seu nome" está em formato inválido.'],
        [{ ...NEW, email: '' }, 'email', 'Informe o seu e-mail.'],
        [{ ...NEW, email: 'maria' }, 'email', 'Informe um e-mail válido, como nome@escola.com.br.'],
        [{ ...NEW, email: 'admin@local' }, 'email', 'Informe um e-mail válido, como nome@escola.com.br.'],
        [{ ...NEW, email: 'maria@sem-email.invalid' }, 'email', 'Informe um e-mail válido, como nome@escola.com.br.'],
        [{ ...NEW, senha: '' }, 'senha', 'Escolha uma senha.'],
        [{ ...NEW, senha: 'curta' }, 'senha', 'A senha precisa ter pelo menos 10 caracteres.'],
        [{ ...NEW, senha: '1234567890' }, 'senha', 'Essa senha é muito comum. Escolha outra.'],
        [{ ...NEW, senha: 'maria@escola.com.br' }, 'senha', 'A senha não pode ser igual ao seu e-mail, nome ou matrícula.'],
    ];
    for (const [body, field, error] of cases) {
        const res = await request(app).post('/api/setup/first-admin').send(body).expect(400);
        assert.equal(res.body.field, field, JSON.stringify(body));
        assert.equal(res.body.error, error, JSON.stringify(body));
    }
    const big = await request(app).post('/api/setup/first-admin').send({ ...NEW, extra: 'x'.repeat(5000) }).expect(413);
    assert.equal(big.body.error, 'Os dados enviados são grandes demais.');

    assert.equal(snapshot(), before, 'nenhuma recusa mexe na conta nem no setup');
    assert.equal(fs.existsSync(bootstrapFile), true);
    assert.equal(audits('setup_admin_created').length, 0);
});

test('[UC-PRIMEIROUSO-002] dois cliques ao mesmo tempo criam uma conta só', async () => {
    const [first, second] = await Promise.all([
        request(app).post('/api/setup/first-admin').send(NEW),
        request(app).post('/api/setup/first-admin').send({ ...NEW, email: 'outra@escola.com.br' }),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    assert.equal(db.memory.admins.length, 1);
    assert.equal(audits('setup_admin_created').length, 1);
});

test('[UC-PRIMEIROUSO-002] o primeiro acesso não vale quando a admin@local já foi usada, trocou a senha ou há outras contas', async () => {
    const refused = async (code) => {
        const state = await request(app).get('/api/setup/state').expect(200);
        assert.equal(state.body.primeiroAcesso, false);
        const res = await request(app).post('/api/setup/first-admin').send(NEW).expect(409);
        assert.equal(res.body.code, code);
        assert.equal(db.memory.admins.some(account => account.email === 'maria@escola.com.br'), false);
    };

    // Aberta com a senha temporária (caminho antigo): termina a troca na tela de entrada.
    createAdminSession(db.memory, 'admin@local');
    await refused('bootstrap_in_use');
    const used = await request(app).post('/api/setup/first-admin').send(NEW);
    assert.equal(used.body.error, 'A conta admin@local já foi aberta com a senha temporária. Entre com ela na tela de entrada e escolha a senha nova.');

    // Registro na auditoria (ex.: senha redefinida pelo launcher).
    seedFreshInstall();
    db.memory.auditLogs.push({ id: 'audit_x', action: 'admin_password_reset_local', actor: 'launcher-local', targetEmail: 'admin@local', timestamp: Date.now() });
    await refused('bootstrap_in_use');

    // A senha temporária já foi trocada.
    seedFreshInstall();
    db.memory.admins[0].mustChangePassword = false;
    await refused('setup_done');

    // Outra conta do painel (o banco do Alan).
    seedFreshInstall();
    db.memory.admins.push({ name: 'Alan', email: 'alan@escola.com.br', role: 'admin', password: db.hashPassword('outra-senha-boa') });
    await refused('setup_done');

    // A admin@local não existe.
    seedFreshInstall();
    db.memory.admins = [{ name: 'Alan', email: 'alan@escola.com.br', role: 'admin', password: db.hashPassword('outra-senha-boa') }];
    await refused('setup_done');
});

test('[UC-PRIMEIROUSO-003] o caminho antigo continua: a admin@local troca a senha temporária, o arquivo sai e o administrador fica criado', async () => {
    const login = await request(app).post('/api/session/admin-login').send({ email: 'admin@local', password: TEMP_PASSWORD }).expect(200);
    assert.equal(login.body.mustChangePassword, true);
    await request(app).post('/api/admin/change-password').set('x-admin-session', login.body.sessionToken)
        .send({ newPassword: 'Nova-senha-forte-1' }).expect(200);
    assert.equal(fs.existsSync(bootstrapFile), false);
    const removed = audits('bootstrap_credential_removed');
    assert.equal(removed.length, 1);
    assert.deepEqual(removed[0].details, { quando: 'troca-de-senha' });
    assert.equal(removed[0].actor, 'admin@local');
    // setup.administradorEm marcado: o primeiro acesso não vale mais, e a conferência de
    // todo boot não troca a instalação nova por 'migrada' (o assistente do A21 aparece).
    const setup = db.memory.config.settings.setup;
    assert.equal(setup.origem, 'instalacao-nova');
    assert.ok(setup.administradorEm > 0);
    assert.equal(setupState.markSetupOfExistingData(db.memory, { now: 1 }), false);
    const state = await request(app).get('/api/setup/state').expect(200);
    assert.equal(state.body.primeiroAcesso, false);

    // Trocar a senha de novo (sem arquivo) não registra nada.
    await request(app).post('/api/admin/change-password').set('x-admin-session', login.body.sessionToken)
        .send({ currentPassword: 'Nova-senha-forte-1', newPassword: 'Outra-senha-forte-2' }).expect(200);
    assert.equal(audits('bootstrap_credential_removed').length, 1);
});

test('[UC-PRIMEIROUSO-003] outra conta trocando a senha não apaga o arquivo da admin@local', async () => {
    db.memory.admins.push({ name: 'Alan', email: 'alan@escola.com.br', role: 'admin', password: db.hashPassword('outra-senha-boa'), mustChangePassword: true });
    const login = await request(app).post('/api/session/admin-login').send({ email: 'alan@escola.com.br', password: 'outra-senha-boa' }).expect(200);
    await request(app).post('/api/admin/change-password').set('x-admin-session', login.body.sessionToken)
        .send({ newPassword: 'Nova-senha-forte-1' }).expect(200);
    assert.equal(fs.existsSync(bootstrapFile), true);
    assert.equal(audits('bootstrap_credential_removed').length, 0);
});

test('[UC-PRIMEIROUSO-003] a configuração inicial é protegida: o POST genérico e a restauração ficam com a de agora', async () => {
    db.memory.config.settings.setup = { origem: 'instalacao-nova', administradorEm: 1763424000000 };
    const before = structuredClone(db.memory.config.settings.setup);
    const protectedBefore = db.currentProtectedConfig();
    assert.deepEqual(protectedBefore.setup, before);

    // Restauração de um backup de outro computador (setup 'migrada' de lá): a marca do
    // primeiro acesso fica a desta instalação; o andamento do assistente vem com os dados
    // (A21 ajuste 1: o administrador do backup não cai no /bem-vindo).
    db.memory.config.settings.setup = { origem: 'migrada', administradorEm: 5, assistenteConcluidoEm: 5 };
    await db.runAfterRestore(db.memory, { keepProtectedConfig: true, previousProtectedConfig: protectedBefore, exact: true });
    assert.deepEqual(db.memory.config.settings.setup, { ...before, origem: 'migrada', assistenteConcluidoEm: 5 });
    // Backup de uma instalação nova ainda sem nada: fica exatamente a de agora.
    db.memory.config.settings.setup = { origem: 'instalacao-nova', administradorEm: 5 };
    await db.runAfterRestore(db.memory, { keepProtectedConfig: true, previousProtectedConfig: protectedBefore, exact: true });
    assert.deepEqual(db.memory.config.settings.setup, before);

    // Instalação nova antes do primeiro acesso recebendo um backup de uma escola em uso:
    // o primeiro acesso deixa de valer e o setup vira 'migrada'.
    db.memory.config.settings.setup = { origem: 'instalacao-nova' };
    const fresh = db.currentProtectedConfig();
    db.memory.courses = [{ id: 'curso_a', name: 'Curso A' }];
    db.memory.admins.push({ name: 'Alan', email: 'alan@escola.com.br', role: 'admin', password: db.hashPassword('outra-senha-boa') });
    await db.runAfterRestore(db.memory, { keepProtectedConfig: true, previousProtectedConfig: fresh, exact: true });
    const setup = db.memory.config.settings.setup;
    assert.equal(setup.origem, 'instalacao-nova');
    assert.ok(setup.administradorEm > 0 && setup.assistenteConcluidoEm > 0);
});

test('[UC-PRIMEIROUSO-003] markSetupOfExistingData: banco em uso vira migrada, instalação nova só ganha a origem, idempotente', () => {
    const memory = { admins: [{ email: 'admin@local', mustChangePassword: true }], courses: [], config: {} };
    assert.equal(setupState.markSetupOfExistingData(memory, { now: 10 }), true);
    assert.deepEqual(memory.config.settings.setup, { origem: 'instalacao-nova' });
    assert.equal(setupState.markSetupOfExistingData(memory, { now: 11 }), false, 'nada configurado: não muda mais');
    assert.equal(setupState.isFirstAccessPending(memory), true);

    // Banco do Alan: cursos e outras contas.
    const alan = { admins: [{ email: 'admin@local', mustChangePassword: true }, { email: 'alan@escola.com.br' }], courses: [{ id: 'c' }], config: { settings: {} } };
    assert.equal(setupState.markSetupOfExistingData(alan, { now: 20 }), true);
    assert.deepEqual(alan.config.settings.setup, { origem: 'migrada', administradorEm: 20, assistenteConcluidoEm: 20 });
    assert.equal(setupState.markSetupOfExistingData(alan, { now: 30 }), false);
    assert.equal(setupState.isFirstAccessPending(alan), false);

    // Só a admin@local, mas com a senha já trocada; curso apagado não conta.
    const changed = { admins: [{ email: 'ADMIN@local', mustChangePassword: false }], courses: [{ id: 'x', deleted: true }] };
    assert.equal(setupState.hasConfiguredData(changed), true);
    assert.equal(setupState.hasConfiguredData({ admins: [{ email: 'admin@local', mustChangePassword: true }], courses: [{ id: 'x', status: 'deleted' }] }), false);

    // A versão 281029f apagou a seção, ou só sobrou a origem: volta a ser marcada.
    const wiped = { admins: [{ email: 'alan@escola.com.br' }], courses: [], config: { settings: { setup: { origem: 'instalacao-nova' } } } };
    assert.equal(setupState.markSetupOfExistingData(wiped, { now: 40 }), true);
    assert.deepEqual(wiped.config.settings.setup, { origem: 'instalacao-nova', administradorEm: 40, assistenteConcluidoEm: 40 });

    // O que já estava gravado fica (assistente concluído antes).
    const kept = { admins: [{ email: 'alan@escola.com.br' }], config: { settings: { setup: { assistenteConcluidoEm: 7, primeirosPassosOcultosEm: 8 } } } };
    setupState.markSetupOfExistingData(kept, { now: 50 });
    assert.deepEqual(kept.config.settings.setup, { assistenteConcluidoEm: 7, primeirosPassosOcultosEm: 8, origem: 'migrada', administradorEm: 50 });
});
