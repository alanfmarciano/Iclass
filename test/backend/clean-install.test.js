// Instalação limpa e banco que já estava em uso (fase 3, A20 / P6-S6: OPS-09, UXI-04,
// OPS-21, SEG-21; D15 e D16 do P6).
// - Fora do TEST_MODE, o banco vazio nasce só com a admin@local (troca obrigatória e a
//   senha temporária no bootstrap-admin.txt), a escola "Minha instituição" e o config
//   vazio: sem o curso legado, sem as turmas 1DES/2DES (autocadastro aberto) e sem a
//   identidade gravada pelo seed. Antes, a instalação nova já vinha com tudo isso.
// - O primeiro acesso pelo servidor de verdade (processo próprio, TEST_MODE=0): cria o
//   administrador, apaga o arquivo e continua valendo depois de reiniciar.
// - Com TEST_MODE=1 o seed de demonstração continua igual (os testes de ponta a ponta
//   dependem dele).
// - O banco da versão 281029f (cópia de fixtures/banco-281029f.db): o setup vira
//   'migrada' (o assistente do A21 nunca aparece para quem já usa o IClass), o arquivo da
//   senha inicial que sobrou sai quando a admin@local já trocou a senha, e a seção apagada
//   pela 281029f volta no boot seguinte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sqlite3 = require('sqlite3');
const proc = require('./fixtures/server-process.js');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-clean-install-test-'));
const fixtureDb = path.join(__dirname, 'fixtures', 'banco-281029f.db');
const bootChild = path.join(__dirname, 'fixtures', 'setup-boot-child.js');
const serverChild = path.join(__dirname, 'fixtures', 'server-main-child.js');

test.after(() => {
    proc.killAll();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

let counter = 0;
function newDataDir(name, { copyFixture = false } = {}) {
    counter += 1;
    const root = path.join(tempRoot, `${name}-${counter}`);
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.join(root, 'content'), { recursive: true });
    if (copyFixture) fs.copyFileSync(fixtureDb, path.join(dataDir, 'database.db'));
    return { root, dataDir, dbFile: path.join(dataDir, 'database.db'), bootstrapFile: path.join(dataDir, 'bootstrap-admin.txt') };
}

function envFor(dataDir, testMode) {
    const env = {
        ...process.env,
        ICLASS_DATA_DIR: dataDir,
        ICLASS_CONTENT_DIR: path.join(path.dirname(dataDir), 'content'),
        ICLASS_ARCHIVE_DIR: path.join(path.dirname(dataDir), 'arquivados'),
        TEST_MODE: testMode,
        PORT: '1',
        // Sem anunciar iclass.local na rede de quem roda os testes (mDNS, A21c).
        ICLASS_MDNS: '0',
    };
    ['NODE_TEST_CONTEXT', 'ICLASS_VERIFY_SAVES', 'ICLASS_ATUALIZAR_SEM_BACKUP', 'ICLASS_TEST_MIGRATIONS', 'ICLASS_TEST_FREE_BYTES',
        'ICLASS_BOOTSTRAP_ADMIN_PASSWORD', 'ICLASS_ADMIN_SETUP_MODE', 'ICLASS_ADMIN_SETUP_TOKEN', 'ICLASS_TEST_REMOTE_IPS'].forEach(key => delete env[key]);
    return env;
}

function bootOnce(dataDir, testMode = '0') {
    const result = spawnSync(process.execPath, [bootChild], { env: envFor(dataDir, testMode), encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
    const marker = String(result.stdout || '').lastIndexOf('@@');
    assert.notEqual(marker, -1, `${result.stdout}\n${result.stderr}`);
    const parsed = JSON.parse(result.stdout.slice(marker + 2));
    assert.equal(result.status, 0, parsed.message);
    return parsed;
}

async function withDb(file, fn) {
    const connection = await new Promise((resolve, reject) => {
        const handle = new sqlite3.Database(file, sqlite3.OPEN_READWRITE, err => (err ? reject(err) : resolve(handle)));
    });
    const all = (sql, params = []) => new Promise((resolve, reject) => connection.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));
    const run = (sql, params = []) => new Promise((resolve, reject) => connection.run(sql, params, err => (err ? reject(err) : resolve())));
    try {
        return await fn({ all, run });
    } finally {
        await new Promise(resolve => connection.close(() => resolve()));
    }
}

function temporaryPassword(file) {
    const match = fs.readFileSync(file, 'utf8').match(/^Senha temporária:\s*(.+)$/m);
    return match && match[1].trim();
}

test('[UC-PRIMEIROUSO-001] instalação limpa: só a admin@local, a escola padrão e o config vazio; sem curso, turma nem marca de demonstração', () => {
    const dir = newDataDir('limpa');
    const first = bootOnce(dir.dataDir);
    assert.deepEqual(first.admins, [{ email: 'admin@local', role: 'admin', mustChangePassword: true }]);
    assert.deepEqual(first.courses, [], 'sem o curso legado');
    assert.deepEqual(first.classes, [], 'sem as turmas 1DES/2DES de autocadastro aberto');
    assert.deepEqual(first.schools, ['Minha instituição']);
    // D15: sem a identidade de demonstração (nome 'IClass' e o vermelho #ef4444); só a cor
    // neutra, e o nome segue o padrão de fábrica do white-label.
    assert.deepEqual(first.branding, { id: 'default', primaryColor: '#2563eb' }, 'sem a identidade de demonstração nem a cor vermelha');
    assert.equal(first.effectiveBranding.primaryColor, '#2563eb');
    assert.equal(first.effectiveBranding.displayName, 'IClass');
    assert.deepEqual(first.releasedItems, {});
    assert.equal(first.hasAdminPasswordInConfig, false, 'o config não guarda a senha antiga');
    assert.equal(first.bootstrapFile, true, 'a senha temporária continua no arquivo até o primeiro acesso');
    assert.ok(temporaryPassword(dir.bootstrapFile));
    assert.deepEqual(first.setup, { origem: 'instalacao-nova' });
    assert.deepEqual(first.firstAccess, { pending: true, reason: null });
    assert.deepEqual(first.bootstrapRemoved, []);

    // O segundo boot não recria nada nem troca a senha temporária.
    const password = temporaryPassword(dir.bootstrapFile);
    const second = bootOnce(dir.dataDir);
    assert.deepEqual(second.courses, []);
    assert.deepEqual(second.classes, []);
    assert.deepEqual(second.setup, { origem: 'instalacao-nova' });
    assert.deepEqual(second.branding, first.branding, 'a cor gravada no primeiro boot fica');
    assert.equal(second.firstAccess.pending, true);
    assert.equal(temporaryPassword(dir.bootstrapFile), password);
});

test('[UC-PRIMEIROUSO-001] com TEST_MODE=1 o seed de demonstração continua (curso legado, 1DES e 2DES)', () => {
    const dir = newDataDir('demo');
    const seeded = bootOnce(dir.dataDir, '1');
    assert.ok(seeded.courses.includes('curso_legacy_01'));
    assert.deepEqual(seeded.classes.slice().sort(), ['1DES', '2DES']);
    assert.equal(seeded.branding.institutionName, 'IClass', 'a marca de demonstração continua');
    assert.equal(seeded.branding.primaryColor, '#ef4444');
    assert.equal(seeded.setup.origem, 'migrada', 'com curso, o banco conta como em uso (o assistente não aparece no modo demonstração)');
});

test('[UC-PRIMEIROUSO-002] primeiro acesso no servidor de verdade (TEST_MODE=0): cria o administrador, apaga a senha inicial e vale depois de reiniciar', async () => {
    const dir = newDataDir('servidor');
    const port = await proc.freePort();
    const env = { TEST_MODE: '0', ICLASS_CONTENT_DIR: path.join(dir.root, 'content'), ICLASS_ARCHIVE_DIR: path.join(dir.root, 'arquivados') };
    let server = proc.launch(serverChild, { dataDir: dir.dataDir, port, env });
    await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
    assert.equal(fs.existsSync(dir.bootstrapFile), true);

    const state = await proc.call(server.base, '/api/setup/state');
    assert.equal(state.status, 200);
    assert.deepEqual(state.body, { primeiroAcesso: true, esteComputador: true });

    const created = await proc.call(server.base, '/api/setup/first-admin', {
        method: 'POST',
        headers: { Origin: server.base },
        body: { nome: 'Maria Diretora', email: 'Maria@Escola.com.br', senha: 'girassol-azul-2026', aceitarLicenca: true },
    });
    assert.equal(created.status, 200, created.text);
    assert.equal(created.body.email, 'maria@escola.com.br');
    assert.equal(fs.existsSync(dir.bootstrapFile), false, 'o arquivo da senha inicial saiu do disco');
    const who = await proc.call(server.base, '/api/admin/whoami', { headers: { 'x-admin-session': created.body.sessionToken } });
    assert.equal(who.status, 200);

    server.child.kill('SIGTERM');
    await server.exited;

    // Depois de reiniciar: o primeiro acesso não volta, a conta entra, o arquivo não volta.
    server = proc.launch(serverChild, { dataDir: dir.dataDir, port, env });
    await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
    const after = await proc.call(server.base, '/api/setup/state');
    assert.deepEqual(after.body, { primeiroAcesso: false, esteComputador: true });
    const again = await proc.call(server.base, '/api/setup/first-admin', {
        method: 'POST', headers: { Origin: server.base }, body: { nome: 'Outra Pessoa', email: 'outra@escola.com.br', senha: 'girassol-azul-2026', aceitarLicenca: true },
    });
    assert.equal(again.status, 409);
    const login = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: 'maria@escola.com.br', password: 'girassol-azul-2026' } });
    assert.equal(login.status, 200, login.text);
    assert.equal(fs.existsSync(dir.bootstrapFile), false);
    server.child.kill('SIGTERM');
    await server.exited;

    const booted = bootOnce(dir.dataDir);
    assert.equal(booted.setup.origem, 'instalacao-nova');
    assert.ok(booted.setup.administradorEm > 0);
    assert.equal(booted.setup.assistenteConcluidoEm, undefined, 'o assistente do A21 ainda aparece na instalação nova');
    assert.deepEqual(booted.firstAccess, { pending: false, reason: 'configurado' });
});

test('[UC-PRIMEIROUSO-003] banco da 281029f: setup migrada, o arquivo da senha inicial sai só quando a senha já foi trocada, e a seção apagada volta', async () => {
    const dir = newDataDir('banco-281029f', { copyFixture: true });
    // A versão 281029f deixava o arquivo no disco para sempre.
    fs.writeFileSync(dir.bootstrapFile, 'Senha temporária: senha-antiga-123\n');

    const first = bootOnce(dir.dataDir);
    assert.equal(first.setup.origem, 'migrada');
    assert.ok(first.setup.administradorEm > 0);
    assert.ok(first.setup.assistenteConcluidoEm > 0, 'o assistente do A21 nunca aparece para quem já usa o IClass');
    assert.deepEqual(first.firstAccess, { pending: false, reason: 'configurado' });
    assert.ok(first.courses.length > 0, 'nada do banco some');
    // A marca gravada pelo seed antigo fica como está (a cor neutra é só do banco vazio).
    const storedBranding = await withDb(dir.dbFile, async ({ all }) => JSON.parse((await all("SELECT value FROM branding WHERE key = 'default'"))[0].value));
    assert.equal(storedBranding.primaryColor, '#ef4444');
    assert.deepEqual(first.branding, storedBranding);
    // A admin@local deste banco ainda tem a troca obrigatória: a senha do arquivo ainda vale.
    assert.equal(first.bootstrapFile, true);
    assert.deepEqual(first.bootstrapRemoved, []);

    // A admin@local trocou a senha (na 281029f, por exemplo): o boot apaga o arquivo e audita.
    await withDb(dir.dbFile, async ({ all, run }) => {
        const row = (await all("SELECT value FROM admins WHERE key = 'admin@local'"))[0];
        const account = JSON.parse(row.value);
        account.mustChangePassword = false;
        await run("UPDATE admins SET value = ? WHERE key = 'admin@local'", [JSON.stringify(account)]);
    });
    const second = bootOnce(dir.dataDir);
    assert.equal(second.bootstrapFile, false);
    assert.equal(second.bootstrapRemoved.length, 1);
    assert.equal(second.bootstrapRemoved[0].category, 'security');
    assert.deepEqual(second.bootstrapRemoved[0].details, { quando: 'migracao' });
    assert.deepEqual(second.setup, first.setup, 'a marca do primeiro boot fica');

    // A 281029f salvou Configurações (a seção sumiu) e recriou o arquivo: tudo volta.
    await withDb(dir.dbFile, async ({ all, run }) => {
        const config = JSON.parse((await all("SELECT value FROM config WHERE key = 'app_config'"))[0].value);
        delete config.settings.setup;
        await run("UPDATE config SET value = ? WHERE key = 'app_config'", [JSON.stringify(config)]);
    });
    fs.writeFileSync(dir.bootstrapFile, 'Senha temporária: senha-antiga-123\n');
    const third = bootOnce(dir.dataDir);
    assert.equal(third.setup.origem, 'migrada');
    assert.ok(third.setup.administradorEm > 0 && third.setup.assistenteConcluidoEm > 0);
    assert.deepEqual(third.firstAccess, { pending: false, reason: 'configurado' });
    assert.equal(third.bootstrapFile, false);
    assert.equal(third.bootstrapRemoved.length, 2);
});
