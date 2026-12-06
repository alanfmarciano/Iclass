// Modo servidor (trilha N, N1a): backend/utils/serverMode.js, a configuração do IClass num
// servidor alugado atrás de um proxy com https. Antes não havia modo servidor: o IClass
// sempre escutava em 0.0.0.0, tratava o loopback como "este computador" e não confiava em
// proxy nenhum; atrás do Caddy, qualquer visitante da internet seria o professor no
// próprio computador. Aqui: as variáveis (válidas e inválidas), a recusa do boot, o cache
// do processo, o trust proxy, os tempos do servidor HTTP e o endereço público.
// Os pedidos de verdade pela política de rede ficam em modo-servidor-rede.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const serverMode = require('../../backend/utils/serverMode.js');
const { createDualServer } = require('../../backend/utils/dualListener.js');
const { ensureTlsMaterial } = require('../../backend/utils/tlsCertificates.js');

const PUBLIC = 'https://iclass.escola.com.br';
const SERVER_ENV = Object.freeze({ ICLASS_MODO: 'servidor', ICLASS_URL_PUBLICA: PUBLIC });
const ENV_NAMES = ['ICLASS_MODO', 'ICLASS_URL_PUBLICA', 'ICLASS_HOST', 'TEST_MODE'];
const savedEnv = Object.fromEntries(ENV_NAMES.map(name => [name, process.env[name]]));

function setProcessEnv(values) {
    ENV_NAMES.forEach(name => {
        if (values[name] === undefined) delete process.env[name];
        else process.env[name] = values[name];
    });
    serverMode.resetForTests();
}

test.afterEach(() => setProcessEnv(savedEnv));

test('[UC-SERVIDOR-001] modo local (sem ICLASS_MODO, vazio ou "local"): tudo como antes, sem proxy, sem tempos novos, com mDNS e CA local', () => {
    const expected = {
        modo: 'local', servidor: false, publicUrl: null, publicHost: null, listenHost: '0.0.0.0',
        trustProxy: false, timeouts: null, mdns: true, caLocal: true, problemas: [],
    };
    for (const env of [{}, { ICLASS_MODO: '' }, { ICLASS_MODO: 'local' }, { ICLASS_MODO: '  LOCAL ' }, { ICLASS_MODO: '   ' }]) {
        const config = serverMode.serverConfig(env);
        assert.deepEqual({ ...config, problemas: [...config.problemas] }, expected, JSON.stringify(env));
        assert.equal(Object.isFrozen(config), true);
        assert.equal(Object.isFrozen(config.problemas), true);
        assert.equal(serverMode.bootRefusal(env), null, JSON.stringify(env));
    }
    // No modo local, ICLASS_HOST vale como está; as variáveis do servidor não mudam nada e
    // TEST_MODE (a demonstração) continua permitido.
    const local = serverMode.serverConfig({ ICLASS_HOST: '192.168.0.10', ICLASS_URL_PUBLICA: 'http://qualquer', TEST_MODE: '1' });
    assert.equal(local.listenHost, '192.168.0.10');
    assert.equal(local.publicUrl, null);
    assert.deepEqual([...local.problemas], []);
    assert.equal(serverMode.bootRefusal({ TEST_MODE: '1', ICLASS_HOST: '0.0.0.0' }), null);
});

test('[UC-SERVIDOR-001] modo servidor válido: endereço público sem barra no fim, escuta só no loopback, trust proxy, tempos acima dos do proxy, sem mDNS nem CA local', () => {
    const config = serverMode.serverConfig(SERVER_ENV);
    assert.deepEqual({ ...config, timeouts: { ...config.timeouts }, problemas: [...config.problemas] }, {
        modo: 'servidor',
        servidor: true,
        publicUrl: PUBLIC,
        publicHost: 'iclass.escola.com.br',
        listenHost: '127.0.0.1',
        trustProxy: 'loopback',
        timeouts: { keepAliveTimeout: 130000, headersTimeout: 135000, requestTimeout: 3600000 },
        mdns: false,
        caLocal: false,
        problemas: [],
    });
    assert.equal(Object.isFrozen(config), true);
    assert.equal(Object.isFrozen(config.timeouts), true);
    // O Node não fecha a conexão parada antes do proxy, e os cabeçalhos esperam mais que ela.
    assert.ok(config.timeouts.headersTimeout > config.timeouts.keepAliveTimeout);
    assert.ok(config.timeouts.requestTimeout > config.timeouts.headersTimeout);
    assert.equal(serverMode.bootRefusal(SERVER_ENV), null);

    // Formas aceitas do endereço público e do host de escuta.
    const cases = [
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br/' }, PUBLIC, 'iclass.escola.com.br'],
        [{ ICLASS_URL_PUBLICA: '  HTTPS://ICLASS.Escola.com.br  ' }, PUBLIC, 'iclass.escola.com.br'],
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br:443' }, PUBLIC, 'iclass.escola.com.br'],
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br:8443/' }, 'https://iclass.escola.com.br:8443', 'iclass.escola.com.br:8443'],
        [{ ICLASS_MODO: ' Servidor ' }, PUBLIC, 'iclass.escola.com.br'],
    ];
    for (const [extra, publicUrl, publicHost] of cases) {
        const item = serverMode.serverConfig({ ...SERVER_ENV, ...extra });
        assert.equal(item.publicUrl, publicUrl, JSON.stringify(extra));
        assert.equal(item.publicHost, publicHost, JSON.stringify(extra));
        assert.equal(item.servidor, true);
        assert.deepEqual([...item.problemas], [], JSON.stringify(extra));
    }
    for (const [host, listenHost] of [['127.0.0.1', '127.0.0.1'], ['::1', '::1'], ['[::1]', '::1'], ['', '127.0.0.1']]) {
        const item = serverMode.serverConfig({ ...SERVER_ENV, ICLASS_HOST: host });
        assert.equal(item.listenHost, listenHost, host);
        assert.deepEqual([...item.problemas], [], host);
    }
    // TEST_MODE diferente de '1' não é o modo de teste do IClass.
    assert.equal(serverMode.bootRefusal({ ...SERVER_ENV, TEST_MODE: '0' }), null);
});

test('[UC-SERVIDOR-002] recusa no boot: cada variável errada dá uma mensagem em português que diz o que fazer', () => {
    const refusal = extra => serverMode.bootRefusal({ ...SERVER_ENV, ...extra });
    const cases = [
        [{ ICLASS_MODO: 'nuvem' }, /ICLASS_MODO="nuvem" não é um modo do IClass\. No servidor alugado use ICLASS_MODO=servidor/],
        [{ ICLASS_MODO: 'server' }, /ICLASS_MODO="server" não é um modo do IClass/],
        [{ ICLASS_URL_PUBLICA: undefined }, /Falta o endereço público do IClass\. Ponha ICLASS_URL_PUBLICA com o endereço que os alunos vão abrir, por exemplo ICLASS_URL_PUBLICA=https:\/\/iclass\.escola\.com\.br/],
        [{ ICLASS_URL_PUBLICA: '   ' }, /Falta o endereço público do IClass/],
        [{ ICLASS_URL_PUBLICA: 'iclass.escola.com.br' }, /ICLASS_URL_PUBLICA="iclass\.escola\.com\.br" não é um endereço válido\. Use só o começo do endereço/],
        [{ ICLASS_URL_PUBLICA: 'http://iclass.escola.com.br' }, /ICLASS_URL_PUBLICA="http:\/\/iclass\.escola\.com\.br" precisa começar com https:\/\//],
        [{ ICLASS_URL_PUBLICA: 'ftp://iclass.escola.com.br' }, /precisa começar com https:\/\//],
        [{ ICLASS_URL_PUBLICA: 'https://escola.com.br/iclass' }, /tem mais que o endereço do site \(caminho, "\?" ou "#"\)/],
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br/?a=1' }, /tem mais que o endereço do site/],
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br?' }, /tem mais que o endereço do site/],
        [{ ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br#inicio' }, /tem mais que o endereço do site/],
        [{ ICLASS_URL_PUBLICA: 'https://alan:segredo123@iclass.escola.com.br' }, /ICLASS_URL_PUBLICA não pode ter usuário nem senha/],
        [{ ICLASS_HOST: '0.0.0.0' }, /ICLASS_HOST="0\.0\.0\.0" deixaria o IClass aberto para a internet sem a conexão segura\. No modo servidor use ICLASS_HOST=127\.0\.0\.1/],
        [{ ICLASS_HOST: '::' }, /ICLASS_HOST="::" deixaria o IClass aberto/],
        [{ ICLASS_HOST: '203.0.113.10' }, /ICLASS_HOST="203\.0\.113\.10" deixaria/],
        [{ ICLASS_HOST: 'localhost' }, /ICLASS_HOST="localhost" deixaria/],
        [{ TEST_MODE: '1' }, /TEST_MODE=1 \(demonstração e testes, com contas de senha conhecida\) não pode ser usado no modo servidor\. Apague a linha TEST_MODE/],
    ];
    for (const [extra, pattern] of cases) {
        const message = refusal(extra);
        assert.equal(typeof message, 'string', JSON.stringify(extra));
        assert.match(message, /^O IClass não foi ligado: a configuração tem um problema\.\n- /, JSON.stringify(extra));
        assert.match(message, pattern, JSON.stringify(extra));
        assert.match(message, /\/etc\/iclass\/iclass\.env/);
        assert.match(message, /sudo systemctl restart iclass$/);
        // Cada problema também fica na configuração, que continua no mais fechado.
        const config = serverMode.serverConfig({ ...SERVER_ENV, ...extra });
        assert.equal(config.servidor, true, JSON.stringify(extra));
        assert.equal(config.trustProxy, 'loopback');
        assert.equal(config.problemas.length, 1, JSON.stringify(extra));
        assert.ok(['127.0.0.1', '::1'].includes(config.listenHost), 'nunca escuta fora do loopback');
    }
    // A senha do endereço nunca vai para a mensagem (ela acaba no registro do sistema).
    assert.doesNotMatch(refusal({ ICLASS_URL_PUBLICA: 'https://alan:segredo123@iclass.escola.com.br' }), /segredo123|alan:/);
    assert.doesNotMatch(refusal({ ICLASS_URL_PUBLICA: 'https://alan:se gredo@iclass' }), /gredo/);
    // Endereço inválido não vira endereço público.
    assert.equal(serverMode.serverConfig({ ...SERVER_ENV, ICLASS_URL_PUBLICA: 'http://iclass.escola.com.br' }).publicUrl, null);

    // Vários problemas juntos: todos listados, um por linha.
    const many = refusal({ ICLASS_URL_PUBLICA: undefined, ICLASS_HOST: '0.0.0.0', TEST_MODE: '1' });
    assert.equal(many.split('\n').filter(line => line.startsWith('- ')).length, 3);
    // Modo desconhecido (no computador da escola, um erro de digitação): só esse problema,
    // sem pedir endereço público.
    const typo = serverMode.bootRefusal({ ICLASS_MODO: 'locla' });
    assert.equal(typo.split('\n').filter(line => line.startsWith('- ')).length, 1);
    assert.doesNotMatch(typo, /ICLASS_URL_PUBLICA/);
    // Valor com caracteres de controle ou comprido demais sai limpo e cortado.
    const odd = serverMode.bootRefusal({ ICLASS_MODO: `x\u001b[31m${'y'.repeat(200)}` });
    assert.doesNotMatch(odd, /\u001b/);
    assert.ok(odd.length < 600);
});

test('[UC-SERVIDOR-001] current() lê o ambiente do processo uma vez; resetForTests() relê; isServerMode() segue o modo', () => {
    setProcessEnv({});
    assert.equal(serverMode.isServerMode(), false);
    const first = serverMode.current();
    assert.equal(serverMode.current(), first, 'mesmo objeto: calculado uma vez');
    process.env.ICLASS_MODO = 'servidor';
    process.env.ICLASS_URL_PUBLICA = PUBLIC;
    assert.equal(serverMode.isServerMode(), false, 'sem resetForTests, o cache vale');
    serverMode.resetForTests();
    assert.equal(serverMode.isServerMode(), true);
    assert.equal(serverMode.current().publicUrl, PUBLIC);
    assert.equal(serverMode.bootRefusal(), null, 'bootRefusal() sem argumento lê o process.env');
    process.env.TEST_MODE = '1';
    assert.match(serverMode.bootRefusal(), /TEST_MODE=1/);
});

test('[UC-SERVIDOR-001] endereço público, nome na rede e CA local conforme o modo', () => {
    setProcessEnv({});
    assert.equal(serverMode.publicUrl(), null);
    assert.equal(serverMode.publicUrlFor('/aluno'), null, 'no local, quem chama mantém o endereço de rede');
    assert.equal(serverMode.mdnsDisabledReason(), null);
    assert.equal(serverMode.localCaDisabled(), false);

    setProcessEnv(SERVER_ENV);
    assert.equal(serverMode.publicUrl(), PUBLIC);
    assert.equal(serverMode.publicUrlFor('/aluno/provas?x=1'), `${PUBLIC}/aluno/provas?x=1`);
    assert.equal(serverMode.publicUrlFor('certificado/validar'), `${PUBLIC}/certificado/validar`);
    assert.equal(serverMode.publicUrlFor(), `${PUBLIC}/`);
    assert.equal(serverMode.publicUrlFor(''), `${PUBLIC}/`);
    assert.equal(serverMode.publicUrlFor(null), `${PUBLIC}/`);
    // O caminho nunca leva a outro site.
    for (const caminho of ['evil.com', '//evil.com/x', '\\\\evil.com', '@evil.com', 'https://evil.com/x', '/\\evil.com']) {
        const url = serverMode.publicUrlFor(caminho);
        assert.equal(new URL(url).origin, PUBLIC, caminho);
    }
    assert.equal(serverMode.mdnsDisabledReason(), 'modo-servidor');
    assert.equal(serverMode.MDNS_DISABLED_REASON, 'modo-servidor');
    assert.match(serverMode.MDNS_DISABLED_TEXT, /modo servidor/);
    assert.equal(serverMode.localCaDisabled(), true);

    // Porta explícita fica no endereço.
    setProcessEnv({ ...SERVER_ENV, ICLASS_URL_PUBLICA: 'https://iclass.escola.com.br:8443' });
    assert.equal(serverMode.publicUrlFor('/x'), 'https://iclass.escola.com.br:8443/x');
});

test('[UC-SERVIDOR-003] applyToApp: trust proxy só do loopback no modo servidor; no local, nada', () => {
    setProcessEnv({});
    const localApp = express();
    assert.equal(serverMode.applyToApp(localApp), false);
    assert.equal(localApp.get('trust proxy'), false);
    assert.equal(localApp.get('trust proxy fn')('127.0.0.1', 0), false);

    setProcessEnv(SERVER_ENV);
    const app = express();
    assert.equal(serverMode.applyToApp(app), true);
    assert.equal(app.get('trust proxy'), 'loopback');
    const trust = app.get('trust proxy fn');
    for (const ip of ['127.0.0.1', '127.0.0.53', '::1', '::ffff:127.0.0.1']) assert.equal(trust(ip, 0), true, ip);
    for (const ip of ['203.0.113.5', '192.168.0.10', '10.0.0.1', '::ffff:192.168.0.10', '2001:db8::1']) assert.equal(trust(ip, 0), false, ip);
    assert.equal(serverMode.applyToApp(null), false);
    assert.equal(serverMode.applyToApp({}), false);
});

test('[UC-SERVIDOR-003] isSecureRequest: no local, só a conexão TLS do próprio IClass; no servidor, req.secure (o cabeçalho do proxy de loopback)', () => {
    setProcessEnv({});
    assert.equal(serverMode.isSecureRequest({ socket: { encrypted: true } }), true);
    assert.equal(serverMode.isSecureRequest({ socket: {}, secure: true, headers: { 'x-forwarded-proto': 'https' } }), false, 'o local não lê cabeçalho de proxy');
    assert.equal(serverMode.isSecureRequest(null), false);

    setProcessEnv(SERVER_ENV);
    assert.equal(serverMode.isSecureRequest({ socket: {}, secure: true }), true);
    assert.equal(serverMode.isSecureRequest({ socket: {}, secure: false }), false);
    assert.equal(serverMode.isSecureRequest({ socket: { encrypted: true } }), false, 'sem o req.secure do Express, não conta');
    assert.equal(serverMode.isSecureRequest({ get secure() { throw new Error('sem app'); } }), false);
    assert.equal(serverMode.isSecureRequest(undefined), false);
});

test('[UC-SERVIDOR-003] configureHttpServer: tempos do servidor HTTP no modo servidor (também no de porta dupla); no local, os de sempre', async () => {
    setProcessEnv({});
    const plain = http.createServer();
    const defaults = { keepAliveTimeout: plain.keepAliveTimeout, headersTimeout: plain.headersTimeout, requestTimeout: plain.requestTimeout };
    assert.equal(serverMode.configureHttpServer(plain), false);
    assert.deepEqual({ keepAliveTimeout: plain.keepAliveTimeout, headersTimeout: plain.headersTimeout, requestTimeout: plain.requestTimeout }, defaults);

    setProcessEnv(SERVER_ENV);
    const expected = { keepAliveTimeout: 130000, headersTimeout: 135000, requestTimeout: 3600000 };
    const server = http.createServer();
    assert.equal(serverMode.configureHttpServer(server), true);
    assert.deepEqual({ keepAliveTimeout: server.keepAliveTimeout, headersTimeout: server.headersTimeout, requestTimeout: server.requestTimeout }, expected);
    assert.equal(serverMode.configureHttpServer(null), false);

    // Servidor de porta dupla (utils/dualListener.js): os tempos vão para os de dentro.
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-modo-servidor-tls-'));
    try {
        const material = ensureTlsMaterial({ dir: path.join(tempRoot, 'tls'), addresses: [] });
        const dual = createDualServer((req, res) => res.end('ok'), { tls: material });
        assert.equal(serverMode.configureHttpServer(dual), true);
        for (const inner of [dual.httpServer, dual.httpsServer()]) {
            assert.deepEqual({ keepAliveTimeout: inner.keepAliveTimeout, headersTimeout: inner.headersTimeout, requestTimeout: inner.requestTimeout }, expected);
        }
        const httpOnly = createDualServer((req, res) => res.end('ok'), { tls: null });
        assert.equal(serverMode.configureHttpServer(httpOnly), true);
        assert.equal(httpOnly.httpServer.keepAliveTimeout, 130000);
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
});

test('[UC-SERVIDOR-003] configureHttpServer: a conexão parada continua aberta depois dos 5 s do padrão do Node (o proxy reaproveita a conexão)', async () => {
    setProcessEnv(SERVER_ENV);
    const server = http.createServer((req, res) => res.end('ok'));
    serverMode.configureHttpServer(server);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
        const get = () => new Promise((resolve, reject) => {
            const req = http.get({ host: '127.0.0.1', port: server.address().port, path: '/', agent }, res => {
                res.resume();
                res.on('end', () => resolve({ socket: req.socket, keepAlive: res.headers['keep-alive'] }));
            });
            req.on('error', reject);
        });
        const first = await get();
        assert.match(String(first.keepAlive), /timeout=130/);
        let closedByServer = false;
        first.socket.once('close', () => { closedByServer = true; });
        // pausa necessária: o que se confere é a conexão parada sobreviver ao prazo de 5 s do Node
        await new Promise(resolve => setTimeout(resolve, 5600));
        assert.equal(closedByServer, false, 'com o padrão (5 s), o Node já teria fechado');
        const second = await get();
        assert.equal(second.socket, first.socket, 'o segundo pedido usou a mesma conexão');
    } finally {
        agent.destroy();
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
});
