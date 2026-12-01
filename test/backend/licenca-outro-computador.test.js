// Licença de uso da instalação nova levada a outro computador (fase 3, A21b / P6-S10,
// ajuste 1: OPS-21, CRIT-12). O launcher leva o IClass para outro computador pelo restaurar
// da backup-cli (D11 do P6): a pasta nova sobe uma vez (instalação nova, sem primeiro
// acesso) e recebe o backup da antiga. A identidade e a licença são do computador (gancho
// protectedConfig), e o andamento do assistente vem do backup (setupState.mergeRestoredSetup).
// Antes deste ajuste a instalação ficava com o assistente concluído e a licença "Ainda não
// aceita" para sempre: o painel só levava ao /bem-vindo com o assistente pendente, o Sobre
// mandava aceitar "no assistente de primeiro uso", que não se abria por tela nenhuma, e o
// "Licenciado para" nunca mais era preenchido.
// [UC-LICENCA-002] com o servidor de verdade (TEST_MODE=0) e a backup-cli: o checklist dá
// licencaPendente (o painel leva ao aceite), o Sobre dá licencaPendente ao administrador e
// o aceite grava a licença deste computador e o "Licenciado para" com o nome da instituição.
// Ajuste 2: o computador que passou pelo /primeiro-acesso (licença aceita, sem nome) antes
// de restaurar recebe o nome da instituição do backup como "Licenciado para".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const proc = require('./fixtures/server-process.js');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-licenca-outro-pc-test-'));
const bootChild = path.join(__dirname, 'fixtures', 'setup-boot-child.js');
const serverChild = path.join(__dirname, 'fixtures', 'server-main-child.js');
const cli = path.join(__dirname, '..', '..', 'backend', 'scripts', 'backup-cli.js');
const ADMIN = { nome: 'Ana Diretora', email: 'ana@escola.edu.br', senha: 'girassol-azul-2026' };

test.after(() => {
    proc.killAll();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

function newInstall(name) {
    const root = path.join(tempRoot, name);
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.join(root, 'content'), { recursive: true });
    return { root, dataDir };
}

function folders(dir) {
    return { ICLASS_CONTENT_DIR: path.join(dir.root, 'content'), ICLASS_ARCHIVE_DIR: path.join(dir.root, 'arquivados') };
}

function cliEnv(dir, port) {
    // ICLASS_MDNS=0: sem anunciar iclass.local na rede de quem roda os testes (mDNS, A21c).
    const env = { ...process.env, ICLASS_DATA_DIR: dir.dataDir, ...folders(dir), TEST_MODE: '0', PORT: String(port), ICLASS_MDNS: '0' };
    ['NODE_TEST_CONTEXT', 'ICLASS_VERIFY_SAVES', 'ICLASS_ATUALIZAR_SEM_BACKUP', 'ICLASS_TEST_MIGRATIONS', 'ICLASS_TEST_FREE_BYTES',
        'ICLASS_BOOTSTRAP_ADMIN_PASSWORD', 'ICLASS_ADMIN_SETUP_MODE', 'ICLASS_ADMIN_SETUP_TOKEN', 'ICLASS_TEST_REMOTE_IPS'].forEach(key => delete env[key]);
    return env;
}

function runCli(dir, port, args) {
    const result = spawnSync(process.execPath, [cli, ...args], { env: cliEnv(dir, port), encoding: 'utf8', input: '', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    return result;
}

async function startServer(dir, port) {
    const server = proc.launch(serverChild, { dataDir: dir.dataDir, port, env: { TEST_MODE: '0', ...folders(dir) } });
    await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
    return server;
}

async function stopServer(server) {
    server.child.kill('SIGTERM');
    await server.exited;
}

test('[UC-LICENCA-002] instalação nova restaurada noutro computador pela backup-cli: o aceite é pedido de novo e o nome da instituição vira o "Licenciado para"', { timeout: 300000 }, async () => {
    // Computador A: primeiro acesso com o aceite, o nome da instituição e o assistente concluído.
    const a = newInstall('computador-a');
    const portA = await proc.freePort();
    let server = await startServer(a, portA);
    const created = await proc.call(server.base, '/api/setup/first-admin', {
        method: 'POST', headers: { Origin: server.base }, body: { ...ADMIN, aceitarLicenca: true },
    });
    assert.equal(created.status, 200, created.text);
    const asA = { 'x-admin-session': created.body.sessionToken, Origin: server.base };
    const branding = await proc.call(server.base, '/api/branding', { method: 'POST', headers: asA, body: { displayName: 'Escola Técnica Alfa' } });
    assert.equal(branding.status, 200, branding.text);
    const done = await proc.call(server.base, '/api/admin/setup/wizard', { method: 'POST', headers: asA, body: { acao: 'concluir', passosFeitos: ['instituicao'] } });
    assert.equal(done.status, 200, done.text);
    const aboutA = await proc.call(server.base, '/api/admin/system/about', { headers: asA });
    assert.equal(aboutA.body.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(aboutA.body.instalacao.licencaPendente, false);
    const installA = aboutA.body.instalacao.id;
    await stopServer(server);

    const saida = path.join(tempRoot, 'backups-a');
    fs.mkdirSync(saida, { recursive: true });
    runCli(a, portA, ['criar', '--dados', '--destino', saida]);
    const [zip] = fs.readdirSync(saida).filter(name => name.endsWith('.zip'));
    assert.ok(zip, 'a backup-cli gravou o ZIP');

    // Computador B: a pasta sobe uma vez (instalação nova) e recebe o backup pelo launcher.
    const b = newInstall('computador-b');
    const portB = await proc.freePort();
    const boot = spawnSync(process.execPath, [bootChild], { env: cliEnv(b, portB), encoding: 'utf8', timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
    assert.equal(boot.status, 0, `${boot.stdout}\n${boot.stderr}`);
    runCli(b, portB, ['restaurar', path.join(saida, zip), '--sim']);

    server = await startServer(b, portB);
    const login = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: ADMIN.email, password: ADMIN.senha } });
    assert.equal(login.status, 200, login.text);
    const asB = { 'x-admin-session': login.body.sessionToken, Origin: server.base };

    // A licença é deste computador: não veio com o backup. O assistente veio concluído.
    const check = await proc.call(server.base, '/api/admin/setup/checklist', { headers: asB });
    assert.equal(check.status, 200, check.text);
    assert.equal(check.body.origem, 'instalacao-nova');
    assert.equal(check.body.assistentePendente, false);
    assert.equal(check.body.licencaPendente, true, 'o painel leva o administrador ao aceite (antes não havia caminho)');
    const aboutBefore = await proc.call(server.base, '/api/admin/system/about', { headers: asB });
    assert.notEqual(aboutBefore.body.instalacao.id, installA, 'a identidade é deste computador');
    assert.equal(aboutBefore.body.instalacao.licenca, null);
    assert.equal(aboutBefore.body.instalacao.licenciadoPara, null);
    assert.equal(aboutBefore.body.instalacao.licencaPendente, true, 'o Sobre mostra "Aceitar a licença" ao administrador');

    // Concluir de novo não muda nada (o assistente já está concluído) e não grava o nome.
    const again = await proc.call(server.base, '/api/admin/setup/wizard', { method: 'POST', headers: asB, body: { acao: 'concluir' } });
    assert.equal(again.status, 200, again.text);
    assert.equal(again.body.alterado, false);

    const accepted = await proc.call(server.base, '/api/admin/setup/wizard', { method: 'POST', headers: asB, body: { acao: 'aceitar-licenca', aceitarLicenca: true } });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.body.alterado, true);
    assert.ok(accepted.body.setup.assistenteConcluidoEm > 0, 'a tela volta ao painel depois do aceite');

    const checkAfter = await proc.call(server.base, '/api/admin/setup/checklist', { headers: asB });
    assert.equal(checkAfter.body.licencaPendente, false);
    const aboutAfter = await proc.call(server.base, '/api/admin/system/about', { headers: asB });
    assert.equal(aboutAfter.body.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(aboutAfter.body.instalacao.licencaPendente, false);
    assert.equal(aboutAfter.body.instalacao.licenca.versao, '1');
    assert.equal(aboutAfter.body.instalacao.licenca.aceitaPor, ADMIN.email);
    await stopServer(server);

    // Vale depois de reiniciar (gravado em settings.install e na cópia em schemaMeta).
    server = await startServer(b, portB);
    const relogin = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: ADMIN.email, password: ADMIN.senha } });
    const aboutRestart = await proc.call(server.base, '/api/admin/system/about', { headers: { 'x-admin-session': relogin.body.sessionToken } });
    assert.equal(aboutRestart.body.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    assert.equal(aboutRestart.body.instalacao.licenca.versao, '1');
    await stopServer(server);

    // Computador C (ajuste 2): o caminho normal do launcher. Ele abre o /primeiro-acesso
    // depois de instalar; o administrador cria a conta com o aceite (sem o nome da
    // instituição ainda) e só depois restaura o backup do computador A. Antes o "Licenciado
    // para" ficava "Não informado" para sempre: a licença já aceita e o assistente concluído
    // (do backup) não deixavam nada mais gravar o nome.
    const c = newInstall('computador-c');
    const portC = await proc.freePort();
    server = await startServer(c, portC);
    const first = await proc.call(server.base, '/api/setup/first-admin', {
        method: 'POST', headers: { Origin: server.base }, body: { nome: 'Bia Secretária', email: 'bia@escola.edu.br', senha: 'girassol-verde-2026', aceitarLicenca: true },
    });
    assert.equal(first.status, 200, first.text);
    const aboutC0 = await proc.call(server.base, '/api/admin/system/about', { headers: { 'x-admin-session': first.body.sessionToken } });
    assert.equal(aboutC0.body.instalacao.licenciadoPara, null);
    const installC = aboutC0.body.instalacao.id;
    await stopServer(server);
    runCli(c, portC, ['restaurar', path.join(saida, zip), '--sim']);

    server = await startServer(c, portC);
    const loginC = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: ADMIN.email, password: ADMIN.senha } });
    assert.equal(loginC.status, 200, loginC.text);
    const asC = { 'x-admin-session': loginC.body.sessionToken, Origin: server.base };
    const checkC = await proc.call(server.base, '/api/admin/setup/checklist', { headers: asC });
    assert.equal(checkC.body.licencaPendente, false, 'a licença deste computador já foi aceita no primeiro acesso');
    assert.equal(checkC.body.assistentePendente, false);
    const aboutC = await proc.call(server.base, '/api/admin/system/about', { headers: asC });
    assert.equal(aboutC.body.instalacao.id, installC, 'a identidade é deste computador');
    assert.equal(aboutC.body.instalacao.licenca.aceitaPor, 'bia@escola.edu.br');
    assert.equal(aboutC.body.instalacao.licenciadoPara, 'Escola Técnica Alfa', 'o nome que veio com o backup vira o "Licenciado para"');
    await stopServer(server);

    // Vale depois de reiniciar (a cópia em schemaMeta foi junto na restauração).
    server = await startServer(c, portC);
    const reloginC = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: ADMIN.email, password: ADMIN.senha } });
    const aboutCRestart = await proc.call(server.base, '/api/admin/system/about', { headers: { 'x-admin-session': reloginC.body.sessionToken } });
    assert.equal(aboutCRestart.body.instalacao.licenciadoPara, 'Escola Técnica Alfa');
    await stopServer(server);
});
