// Partida do modo servidor (trilha N, N1b): backend/utils/serverStart.js (extraído do
// startServer do server.js), o trust proxy ligado pelo próprio createApp, as rotas de
// configuração sem confiar no loopback e os ajustes da revisão do N1a (endereço público
// só de site de verdade, mensagem da recusa sem consulta nem '#', e por http todo GET/HEAD
// fora da API e dos arquivos indo para o endereço público).
//
// Antes: o server.js não ligava o modo servidor (sempre escutava em 0.0.0.0 com a CA
// local, o mDNS e o vigia de rede; nem recusava a configuração errada); o createApp não
// confiava no proxy (atrás do Caddy, todo pedido era http e do 127.0.0.1); o acesso
// rápido local e o primeiro acesso aceitavam qualquer pedido do loopback (no servidor,
// qualquer visitante); 'https://localhost', 'https://*.escola.com.br' e a porta 0 viravam
// endereço público; a recusa repetia o '?token=...' do endereço no registro do sistema; e
// '/foo.bar', '/data.js' ou a apostila '.md' saíam por http. Na revisão do N1b: o
// '/api/../index.html' (e '/uploads/../index.html') ainda dava o index.html por http, o
// endereço público aceitava nome ou IP só de dentro de uma rede (iclass.local, 10.x,
// localhost.localdomain) e a porta 80, e no Windows o rodapé da recusa só falava do
// /etc/iclass/iclass.env do servidor.
//
// O servidor de verdade num processo filho, atrás de um proxy https, fica em
// modo-servidor-ponta-a-ponta.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const request = require('supertest');

const PUBLIC = 'https://iclass.escola.com.br';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-modo-servidor-partida-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
delete process.env.TEST_MODE;
delete process.env.ICLASS_TEST_REMOTE_IPS;

const ENV_NAMES = ['ICLASS_MODO', 'ICLASS_URL_PUBLICA', 'ICLASS_HOST', 'TEST_MODE', 'ICLASS_MDNS', 'ICLASS_MDNS_PORT', 'ICLASS_TEST_MDNS_SINK', 'ICLASS_RESTARTED'];
const SERVER_ENV = Object.freeze({ ICLASS_MODO: 'servidor', ICLASS_URL_PUBLICA: PUBLIC });

const serverMode = require('../../backend/utils/serverMode.js');
const startup = require('../../backend/utils/serverStart.js');
const secureConnection = require('../../backend/utils/secureConnection.js');
const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const { createApp } = require('../../backend/server.js');
const { createSetupModeRouter, isSetupComputer, isSetupLoopback } = require('../../backend/routes/setupMode.js');

const SETUP_TOKEN = 'token-do-modo-setup-local';

function setEnv(values) {
    ENV_NAMES.forEach(name => {
        if (values[name] === undefined) delete process.env[name];
        else process.env[name] = values[name];
    });
    serverMode.resetForTests();
}

function seedFreshInstall() {
    db.memory.admins = [{ name: 'Administrador Geral', email: 'admin@local', role: 'admin', password: db.hashPassword('temporaria-123'), mustChangePassword: true }];
    db.memory.students = [];
    db.memory.courses = [];
    db.memory.classes = [];
    db.memory.adminSessions = {};
    db.memory.sessions = {};
    db.memory.auditLogs = [];
    db.memory.loginLogs = [];
    db.memory.config = { releasedItems: {}, settings: { setup: { origem: 'instalacao-nova' } } };
}

test.before(async () => {
    setEnv({});
    await db.init();
});
test.beforeEach(() => { setEnv(SERVER_ENV); seedFreshInstall(); });
test.after(async () => {
    setEnv({});
    secureConnection.resetForTests();
    await db.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

// ---- Endereço público só de site de verdade (ajuste da revisão do N1a) ------------------

test('[UC-SERVIDOR-005] ICLASS_URL_PUBLICA só com o nome de um site de verdade: localhost, IP do próprio servidor, "*", caractere estranho, rótulo vazio, ponto no fim, nome sem ponto e porta 0 são recusados', () => {
    const refused = [
        ['https://localhost', /aponta para o próprio servidor \(localhost, 127\.x ou 0\.0\.0\.0\), e os alunos não chegam por ele/],
        ['https://LOCALHOST:8443', /aponta para o próprio servidor/],
        ['https://iclass.localhost', /aponta para o próprio servidor/],
        ['https://127.0.0.1', /aponta para o próprio servidor/],
        ['https://127.8.9.10', /aponta para o próprio servidor/],
        ['https://2130706433', /aponta para o próprio servidor/],
        ['https://0x7f.1', /aponta para o próprio servidor/],
        ['https://0.0.0.0', /aponta para o próprio servidor/],
        ['https://0', /aponta para o próprio servidor/],
        ['https://[::1]', /aponta para o próprio servidor/],
        ['https://*.escola.com.br', /não tem um nome de site válido\. Use o nome completo do site, só com letras, números, pontos e hífens/],
        ['https://iclass_escola.com.br', /não tem um nome de site válido/],
        ['https://iclass$.escola.com.br', /não tem um nome de site válido/],
        ['https://iclass..escola.com.br', /não tem um nome de site válido/],
        ['https://.escola.com.br', /não tem um nome de site válido/],
        ['https://iclass.escola.com.br.', /não tem um nome de site válido/],
        ['https://iclass', /não tem um nome de site válido/],
        ['https://-iclass.escola.com.br', /não tem um nome de site válido/],
        ['https://iclass-.escola.com.br', /não tem um nome de site válido/],
        [`https://${'a'.repeat(64)}.escola.com.br`, /não tem um nome de site válido/],
        ['https://[2001:db8::1]', /não tem um nome de site válido/],
        ['https://iclass.escola.com.br:0', /tem a porta 0, que não existe\. Tire a porta \(o https usa a 443\) ou escreva a porta certa/],
        ['https://iclass.escola.com.br:0/', /tem a porta 0/],
        // Revisão do N1b: o localdomain do próprio servidor, nomes e IPs só de dentro de uma
        // rede (ninguém chega pela internet nem há certificado do Let's Encrypt) e a porta 80.
        ['https://localhost.localdomain', /aponta para o próprio servidor/],
        ['https://iclass.local', /é um endereço só de dentro de uma rede \(nome terminado em \.local, \.localdomain, \.lan, \.internal ou \.home\.arpa, ou IP de rede interna.*\), e os alunos de casa não chegam por ele\. Use o endereço do site na internet/],
        ['https://iclass.localdomain', /só de dentro de uma rede/],
        ['https://sala3.escola.lan', /só de dentro de uma rede/],
        ['https://iclass.internal', /só de dentro de uma rede/],
        ['https://iclass.home.arpa', /só de dentro de uma rede/],
        ['https://10.0.0.5', /só de dentro de uma rede/],
        ['https://172.16.0.1', /só de dentro de uma rede/],
        ['https://172.31.255.254', /só de dentro de uma rede/],
        ['https://192.168.0.10', /só de dentro de uma rede/],
        ['https://169.254.1.1', /só de dentro de uma rede/],
        ['https://100.64.0.1', /só de dentro de uma rede/],
        ['https://224.0.0.251', /só de dentro de uma rede/],
        ['https://255.255.255.255', /só de dentro de uma rede/],
        ['https://iclass.escola.com.br:80', /tem a porta 80, que é a do http \(o https usa a 443\)/],
        ['https://iclass.escola.com.br:080', /tem a porta 80/],
    ];
    for (const [address, pattern] of refused) {
        const config = serverMode.serverConfig({ ...SERVER_ENV, ICLASS_URL_PUBLICA: address });
        assert.equal(config.publicUrl, null, address);
        assert.equal(config.publicHost, null, address);
        assert.equal(config.problemas.length, 1, address);
        assert.match(config.problemas[0], pattern, address);
        assert.match(config.problemas[0], /^ICLASS_URL_PUBLICA="/, `${address}: o valor aparece para quem corrige`);
        const refusal = serverMode.bootRefusal({ ...SERVER_ENV, ICLASS_URL_PUBLICA: address });
        assert.match(refusal, /^O IClass não foi ligado: a configuração tem um problema\.\n- ICLASS_URL_PUBLICA/, address);
        assert.match(refusal, /sudo systemctl restart iclass$/, address);
    }
    // Nomes de verdade continuam valendo (acento vira xn--; IP público e porta escolhida).
    const accepted = [
        ['https://iclass.escola.com.br', PUBLIC, 'iclass.escola.com.br'],
        ['https://ICLASS.Escola.COM.br:8443', 'https://iclass.escola.com.br:8443', 'iclass.escola.com.br:8443'],
        ['https://sala-3.iclass.escola.com.br', 'https://sala-3.iclass.escola.com.br', 'sala-3.iclass.escola.com.br'],
        ['https://escolá.com.br', 'https://xn--escol-1qa.com.br', 'xn--escol-1qa.com.br'],
        ['https://203.0.113.5', 'https://203.0.113.5', '203.0.113.5'],
        ['https://iclass.escola.com.br:65535', 'https://iclass.escola.com.br:65535', 'iclass.escola.com.br:65535'],
        ['https://iclass.escola.com.br:8080', 'https://iclass.escola.com.br:8080', 'iclass.escola.com.br:8080'],
        ['https://local.escola.com.br', 'https://local.escola.com.br', 'local.escola.com.br'],
        ['https://iclass.localizacao.com.br', 'https://iclass.localizacao.com.br', 'iclass.localizacao.com.br'],
        ['https://172.15.0.1', 'https://172.15.0.1', '172.15.0.1'],
        ['https://172.32.0.1', 'https://172.32.0.1', '172.32.0.1'],
        ['https://100.63.0.1', 'https://100.63.0.1', '100.63.0.1'],
        ['https://iclass.escola.test', 'https://iclass.escola.test', 'iclass.escola.test'],
    ];
    for (const [address, publicUrl, publicHost] of accepted) {
        const config = serverMode.serverConfig({ ...SERVER_ENV, ICLASS_URL_PUBLICA: address });
        assert.deepEqual([...config.problemas], [], address);
        assert.equal(config.publicUrl, publicUrl, address);
        assert.equal(config.publicHost, publicHost, address);
    }
});

test('[UC-SERVIDOR-005] a mensagem da recusa não repete a consulta nem o "#" do endereço (podem levar um código de acesso)', () => {
    const cases = [
        ['https://iclass.escola.com.br/?token=segredo-da-consulta#inicio', 'ICLASS_URL_PUBLICA="https://iclass.escola.com.br/?..."'],
        ['https://iclass.escola.com.br#segredo-do-fragmento', 'ICLASS_URL_PUBLICA="https://iclass.escola.com.br#..."'],
        ['https://iclass.escola.com.br/sala?acesso=segredo-da-consulta', 'ICLASS_URL_PUBLICA="https://iclass.escola.com.br/sala?..."'],
        ['https://iclass.escola.com.br?', 'ICLASS_URL_PUBLICA="https://iclass.escola.com.br?..."'],
        ['iclass.escola.com.br/?chave=segredo-da-consulta', 'ICLASS_URL_PUBLICA="iclass.escola.com.br/?..."'],
        ['http://iclass.escola.com.br/#segredo-do-fragmento', 'ICLASS_URL_PUBLICA="http://iclass.escola.com.br/#..."'],
        ['https://localhost/?token=segredo-da-consulta', 'ICLASS_URL_PUBLICA="https://localhost/?..."'],
    ];
    for (const [address, echo] of cases) {
        const refusal = serverMode.bootRefusal({ ...SERVER_ENV, ICLASS_URL_PUBLICA: address });
        assert.equal(typeof refusal, 'string', address);
        assert.ok(refusal.includes(echo), `${address}: ${refusal}`);
        assert.doesNotMatch(refusal, /segredo|inicio|token=|acesso=|chave=/, address);
    }
    // Usuário e senha continuam fora da mensagem, também junto com a consulta.
    const withUser = serverMode.bootRefusal({ ...SERVER_ENV, ICLASS_URL_PUBLICA: 'https://alan:senha-secreta@iclass.escola.com.br/?x=1' });
    assert.doesNotMatch(withUser, /alan|senha-secreta|x=1/);
});

test('[UC-SERVIDOR-005] no Windows (computador da escola), o rodapé da recusa diz onde ficam as variáveis ali; no servidor, o de sempre', () => {
    const windows = serverMode.bootRefusal({ ICLASS_MODO: 'servidro' }, { platform: 'win32' });
    assert.match(windows, /^O IClass não foi ligado: a configuração tem um problema\.\n- ICLASS_MODO="servidro" não é um modo do IClass\./);
    assert.match(windows, /No computador da escola \(Windows\), as variáveis ficam em "Editar as variáveis de ambiente do sistema" \(procure "variáveis de ambiente" no menu Iniciar\): apague ICLASS_MODO ou use ICLASS_MODO=local\./);
    // O caminho do servidor alugado continua, depois (quem roda o modo servidor no Windows
    // por engano também sabe onde fica no Linux).
    assert.ok(windows.indexOf('Windows') < windows.indexOf('/etc/iclass/iclass.env'));
    for (const platform of ['linux', 'darwin']) {
        const linux = serverMode.bootRefusal({ ICLASS_MODO: 'servidro' }, { platform });
        assert.doesNotMatch(linux, /Windows|variáveis de ambiente/, platform);
        assert.match(linux, /\nCorrija e ligue o IClass de novo\. No servidor alugado, a configuração fica no arquivo \/etc\/iclass\/iclass\.env; depois de corrigir, rode: sudo systemctl restart iclass$/, platform);
    }
    assert.equal(serverMode.bootRefusal({}, { platform: 'win32' }), null, 'modo local não é recusado');
});

// ---- utils/serverStart.js -----------------------------------------------------------------

test('[UC-SERVIDOR-006] refuseBadServerMode: a configuração errada do modo servidor sai com 2 (configuração) e a mensagem em português; bem configurado ou modo local, segue', () => {
    const run = env => {
        const logged = [];
        const exits = [];
        const refused = startup.refuseBadServerMode({ env, log: text => logged.push(text), exit: code => exits.push(code) });
        return { refused, logged, exits };
    };
    for (const env of [
        { ...SERVER_ENV, ICLASS_URL_PUBLICA: undefined },
        { ...SERVER_ENV, ICLASS_URL_PUBLICA: 'https://localhost' },
        { ...SERVER_ENV, ICLASS_HOST: '0.0.0.0' },
        { ...SERVER_ENV, TEST_MODE: '1' },
        { ICLASS_MODO: 'nuvem' },
    ]) {
        const result = run(env);
        assert.equal(result.refused, true, JSON.stringify(env));
        assert.deepEqual(result.exits, [2], JSON.stringify(env));
        assert.equal(result.logged.length, 1);
        assert.match(result.logged[0], /^⛔ O IClass não foi ligado: a configuração tem um problema\.\n- /);
        assert.match(result.logged[0], /\/etc\/iclass\/iclass\.env/);
    }
    for (const env of [SERVER_ENV, {}, { ICLASS_MODO: 'local', TEST_MODE: '1' }]) {
        const result = run(env);
        assert.deepEqual(result, { refused: false, logged: [], exits: [] }, JSON.stringify(env));
    }
});

test('[UC-SERVIDOR-006] listenHost: no modo servidor sempre o loopback da configuração (nem quem chama abre para fora); no local, o pedido, o ICLASS_HOST ou 0.0.0.0 como antes', () => {
    assert.equal(startup.listenHost(), '127.0.0.1');
    assert.equal(startup.listenHost('0.0.0.0'), '127.0.0.1', 'o pedido de quem chama não abre o IClass para fora');
    assert.equal(startup.listenHost('192.168.0.10'), '127.0.0.1');
    setEnv({ ...SERVER_ENV, ICLASS_HOST: '::1' });
    assert.equal(startup.listenHost(), '::1');
    assert.equal(startup.listenHost('0.0.0.0'), '::1');

    setEnv({});
    assert.equal(startup.listenHost(), '0.0.0.0', 'modo local: o mesmo de antes');
    assert.equal(startup.listenHost('127.0.0.1'), '127.0.0.1', 'os testes continuam escolhendo');
    setEnv({ ICLASS_HOST: '192.168.0.10' });
    assert.equal(startup.listenHost(), '192.168.0.10');
});

test('[UC-SERVIDOR-006] createListener: no modo servidor, http simples com os tempos do proxy e sem criar a CA local; no local, a porta dupla com a CA, como antes', async () => {
    const tlsDir = path.join(runtimePaths.DATA_DIR, 'tls');
    fs.rmSync(tlsDir, { recursive: true, force: true });
    secureConnection.resetForTests();
    const handler = (req, res) => res.end(req.socket.encrypted ? 'https' : 'http');

    const warnings = [];
    const server = startup.createListener(handler, { port: 0, log: text => warnings.push(text) });
    assert.equal(server.tls, null);
    assert.ok(server.server instanceof http.Server, 'http.Server simples');
    assert.equal(typeof server.server.updateTls, 'undefined', 'sem a porta dupla do H6c');
    assert.deepEqual(
        { keepAliveTimeout: server.server.keepAliveTimeout, headersTimeout: server.server.headersTimeout, requestTimeout: server.server.requestTimeout },
        { keepAliveTimeout: 130000, headersTimeout: 135000, requestTimeout: 3600000 },
    );
    assert.equal(fs.existsSync(tlsDir), false, 'a pasta tls (CA local) não é criada no modo servidor');
    assert.equal(secureConnection.isAvailable(), false);
    assert.deepEqual(warnings, [], 'nem o aviso de "conexão segura indisponível"');
    await startup.listenWithRetry(server.server, 0, startup.listenHost());
    try {
        assert.equal(server.server.address().address, '127.0.0.1');
        const body = await new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port: server.server.address().port, path: '/', agent: false }, res => {
                let text = '';
                res.on('data', chunk => { text += chunk; });
                res.on('end', () => resolve({ text, keepAlive: res.headers['keep-alive'] }));
            }).on('error', reject);
        });
        assert.equal(body.text, 'http');
    } finally {
        server.server.closeAllConnections();
        await new Promise(resolve => server.server.close(resolve));
    }

    setEnv({});
    const local = startup.createListener(handler, { port: 0, log: text => warnings.push(text) });
    try {
        assert.ok(local.tls && local.tls.cert, 'modo local: a CA e o certificado do servidor, como antes');
        assert.equal(typeof local.server.updateTls, 'function', 'porta dupla http e https');
        assert.equal(local.server.tlsEnabled(), true);
        assert.equal(fs.existsSync(path.join(tlsDir, 'ca.crt.pem')), true, 'a CA local em DATA_DIR/tls');
        assert.notEqual(local.server.httpServer.keepAliveTimeout, 130000, 'o modo local não ganha os tempos do proxy');
    } finally {
        secureConnection.resetForTests();
    }
});

test('[UC-SERVIDOR-006] nameServiceOptions: no modo servidor o nome na rede fica desligado com o motivo "modo-servidor", mesmo com ICLASS_MDNS=1; no local, as regras de antes', () => {
    setEnv({ ...SERVER_ENV, ICLASS_MDNS: '1', ICLASS_MDNS_PORT: '0' });
    assert.deepEqual(startup.nameServiceOptions(), { disabledBy: 'modo-servidor', port: 0 });
    assert.equal(startup.watchesLocalNetwork(), false, 'sem o vigia de rede (que criaria a CA local)');

    setEnv({});
    assert.equal(startup.watchesLocalNetwork(), true);
    assert.deepEqual(startup.nameServiceOptions({}), { disabledBy: null, port: 5353 });
    assert.deepEqual(startup.nameServiceOptions({ ICLASS_MDNS: '0' }), { disabledBy: 'modo-teste', port: 5353 });
    assert.deepEqual(startup.nameServiceOptions({ TEST_MODE: '1' }), { disabledBy: 'modo-teste', port: 5353 });
    assert.deepEqual(startup.nameServiceOptions({ ICLASS_MDNS: '1', ICLASS_MDNS_PORT: '15353' }), { disabledBy: null, port: 15353 });
    assert.deepEqual(startup.nameServiceOptions({ ICLASS_MDNS_PORT: '99999' }), { disabledBy: null, port: 5353 });
    assert.deepEqual(startup.nameServiceOptions({ ICLASS_MDNS: '1', TEST_MODE: '1', ICLASS_TEST_MDNS_SINK: '127.0.0.1:4567' }), {
        disabledBy: null, port: 5353, joinMulticast: false, multicastAddress: '127.0.0.1', multicastPort: 4567,
    });
    assert.deepEqual(startup.nameServiceOptions({ ICLASS_MDNS: '1', ICLASS_TEST_MDNS_SINK: '127.0.0.1:4567' }), { disabledBy: null, port: 5353 }, 'o destino de teste só com TEST_MODE');
});

test('[UC-SERVIDOR-006] listenWithRetry: porta ocupada falha na hora; logo depois de um reinício, tenta de novo até a porta liberar', async () => {
    const holder = net.createServer();
    await new Promise(resolve => holder.listen(0, '127.0.0.1', resolve));
    const port = holder.address().port;
    const first = http.createServer();
    await assert.rejects(startup.listenWithRetry(first, port, '127.0.0.1'), { code: 'EADDRINUSE' });

    setEnv({ ...SERVER_ENV, ICLASS_RESTARTED: '1' });
    const second = http.createServer();
    let attempts = 0;
    const realListen = second.listen.bind(second);
    second.listen = (...args) => {
        attempts += 1;
        // Na segunda tentativa o processo anterior já soltou a porta.
        if (attempts === 2) holder.close(() => realListen(...args));
        else realListen(...args);
        return second;
    };
    try {
        await startup.listenWithRetry(second, port, '127.0.0.1', { retryMs: 10 });
        assert.equal(attempts, 2);
        assert.equal(second.address().port, port);
    } finally {
        await new Promise(resolve => second.close(resolve));
    }
});

// ---- server.js: o createApp liga o trust proxy (ponto (a) da trilha N) -------------------

test('[UC-SERVIDOR-006] createApp liga sozinho o trust proxy do loopback no modo servidor (sem o applyToApp do teste); no local, nada', async () => {
    const app = createApp();
    assert.equal(app.get('trust proxy'), 'loopback');
    const res = await request(app).get('/api/connection').set('x-forwarded-proto', 'https').expect(200);
    assert.equal(res.body.secure, true, 'X-Forwarded-Proto do proxy de loopback vale');
    assert.equal(res.body.httpsUrl, PUBLIC);

    setEnv({});
    const local = createApp();
    assert.equal(local.get('trust proxy'), false);
    const plain = await request(local).get('/api/connection').set('x-forwarded-proto', 'https').expect(200);
    assert.equal(plain.body.secure, false);
});

// ---- Por http, todo GET/HEAD fora da API e dos arquivos vai para o endereço público -------

test('[UC-SERVIDOR-010] modo servidor por http: GET/HEAD com ponto no nome, apostila .md, data.js e caminho estranho vão para o endereço público; API e arquivos não', async () => {
    const app = createApp();
    const redirected = [
        '/foo.bar', '/favicon.ico', '/data.js', '/Apostila_1.md', '/iclass-ca.crt', '/iclass-licencas.txt', '/robots.txt',
        '/.env', '/a/b.c/d', '/pagina-web/abc/index.html', '/x%2fy.json', '/APIS', '/apix/y', '/assetsx/y.js',
        '/uploadsx', '/imagens.png', '/sistema/', '/aluno?x=1',
    ];
    // Caminho estranho mandado como está (o supertest normalizaria o '%2e%2e'): o destino
    // continua no endereço público.
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        for (const target of ['/%2e%2e/x', '/..%2f..%2fdata.js', '//evil.com/x.js', '/\\evil.com/a.b', '/x/../y.txt']) {
            const res = await new Promise((resolve, reject) => {
                http.request({ host: '127.0.0.1', port: server.address().port, path: target, method: 'GET', agent: false }, response => {
                    response.resume();
                    response.on('end', () => resolve({ status: response.statusCode, location: response.headers.location }));
                }).on('error', reject).end();
            });
            assert.equal(res.status, 302, target);
            assert.equal(new URL(res.location).origin, PUBLIC, target);
        }
        // Revisão do N1b: '..' ou '.' depois de /api, /uploads, /imagens ou /assets (cru, %2e,
        // %2f, '\' ou %5c) não escapa do redirecionamento. Antes, o express.static desfazia o
        // caminho e '/api/../index.html' e '/uploads/../index.html' davam o index.html por http.
        const dotted = [
            '/api/../index.html', '/api/..%2findex.html', '/API/%2E%2E/index.html', '/api/.%2e/index.html', '/api/./../index.html',
            '/api/x/../../index.html', '/api//../index.html', '/api/..\\index.html', '/api/..%5cindex.html', '/api/health/../../index.html',
            '/uploads/../index.html', '/uploads/..%2findex.html', '/imagens/../index.html', '/assets/../index.html', '/api/./health', '/api/..',
        ];
        for (const target of dotted) {
            for (const method of ['GET', 'HEAD']) {
                const res = await new Promise((resolve, reject) => {
                    http.request({ host: '127.0.0.1', port: server.address().port, path: target, method, agent: false }, response => {
                        let text = '';
                        response.on('data', chunk => { text += chunk; });
                        response.on('end', () => resolve({ status: response.statusCode, location: response.headers.location, text }));
                    }).on('error', reject).end();
                });
                assert.equal(res.status, 302, `${method} ${target}`);
                assert.equal(new URL(res.location).origin, PUBLIC, `${method} ${target}`);
                assert.doesNotMatch(res.text, /<html/i, `${method} ${target}: nada do app por http`);
            }
        }
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
    for (const target of redirected) {
        for (const headers of [{}, { 'x-forwarded-proto': 'http' }]) {
            const res = await request(app).get(target).set(headers);
            assert.equal(res.status, 302, `${target} ${JSON.stringify(headers)}`);
            assert.equal(res.headers.location, `${PUBLIC}${target}`, target);
            assert.equal(res.headers['cache-control'], 'no-store', target);
        }
        const head = await request(app).head(target);
        assert.equal(head.status, 302, `HEAD ${target}`);
        assert.equal(head.headers.location, `${PUBLIC}${target}`);
    }
    const kept = ['/api/health', '/api/connection', '/API/connection', '/api/nao-existe.txt', '/assets/nao-existe.js', '/uploads/nao-existe.pdf', '/imagens/a/nao-existe.png', '/api'];
    for (const target of kept) {
        const res = await request(app).get(target);
        assert.notEqual(res.status, 302, target);
        assert.equal(res.headers.location, undefined, target);
    }
    // Pela conexão segura nada disso é redirecionado.
    for (const target of ['/foo.bar', '/data.js', '/sistema']) {
        const res = await request(app).get(target).set('x-forwarded-proto', 'https');
        assert.notEqual(res.status, 302, target);
    }
    // Outros métodos não viram redirecionamento (a API recusa do jeito dela).
    const post = await request(app).post('/foo.bar').send({});
    assert.notEqual(post.status, 302);

    setEnv({});
    const local = createApp();
    for (const target of ['/foo.bar', '/data.js', '/Apostila_1.md']) {
        assert.notEqual((await request(local).get(target)).status, 302, `modo local: ${target} como antes`);
    }
});

// ---- Rotas de configuração sem confiar no loopback ---------------------------------------

test('[UC-SERVIDOR-009] modo servidor: o loopback não é "este computador" no primeiro acesso nem no acesso rápido local', async () => {
    const fromLoopback = { socket: { remoteAddress: '127.0.0.1' } };
    assert.equal(isSetupComputer(fromLoopback), false);
    assert.equal(isSetupComputer({ socket: { remoteAddress: '::1' } }), false);
    assert.equal(isSetupLoopback('127.0.0.1'), false);
    assert.equal(isSetupLoopback('::ffff:127.0.0.1'), false);

    const app = createApp();
    const state = await request(app).get('/api/setup/state').set('x-forwarded-proto', 'https').set('host', 'localhost:3000').expect(200);
    assert.deepEqual(state.body, { primeiroAcesso: false, esteComputador: false });
    const first = await request(app).post('/api/setup/first-admin').set('x-forwarded-proto', 'https').set('host', 'localhost:3000')
        .send({ nome: 'Visitante', email: 'visitante@exemplo.com.br', senha: 'Sala-de-aula-2026', aceitarLicenca: true });
    assert.equal(first.status, 403);
    assert.equal(first.body.code, 'setup_other_device');
    assert.equal(db.memory.admins[0].email, 'admin@local', 'nada foi criado');

    // Modo setup local ligado com o token certo (o que a opção [5] do launcher faz no Windows):
    // atrás do proxy, o pedido do loopback não ganha sessão nenhuma.
    const quick = express();
    quick.use(express.json());
    quick.use(createSetupModeRouter({ enabled: true, setupToken: SETUP_TOKEN }));
    for (const route of ['/api/setup/quick-session', '/api/setup/admin-session']) {
        const res = await request(quick).post(route).send({ token: SETUP_TOKEN, profile: 'admin' });
        assert.equal(res.status, 403, route);
        assert.deepEqual(res.body, { error: 'Acesso permitido somente neste computador.' }, route);
    }
    assert.deepEqual(db.memory.adminSessions, {}, 'nenhuma sessão aberta');

    // Modo local: o loopback continua sendo este computador.
    setEnv({});
    assert.equal(isSetupComputer(fromLoopback), true);
    assert.equal(isSetupLoopback('127.0.0.1'), true);
    const localState = await request(createApp()).get('/api/setup/state').set('host', 'localhost:3000').expect(200);
    assert.deepEqual(localState.body, { primeiroAcesso: true, esteComputador: true });
    const localQuick = express();
    localQuick.use(express.json());
    localQuick.use(createSetupModeRouter({ enabled: true, setupToken: SETUP_TOKEN }));
    const admin = await request(localQuick).post('/api/setup/admin-session').send({ token: SETUP_TOKEN });
    assert.equal(admin.status, 200, JSON.stringify(admin.body));
    assert.ok(admin.body.sessionToken);
});
