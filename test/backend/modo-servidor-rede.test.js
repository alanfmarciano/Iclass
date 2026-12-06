// Política de rede no modo servidor (trilha N, N1a): o app real (createApp) com o trust
// proxy do serverMode.applyToApp, como fica atrás do Caddy (que conecta pelo loopback e
// manda X-Forwarded-Proto/For). Antes, sem modo servidor, todo pedido vindo do proxy era
// "este computador": qualquer visitante da internet abria o painel do professor por http,
// e o endereço seguro saía do cabeçalho Host.
//
// O supertest conecta pelo loopback de verdade (é o caso do proxy). "De fora do loopback"
// troca o endereço de quem conecta no próprio socket (fromPeer), antes do app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const request = require('supertest');

const PUBLIC = 'https://iclass.escola.com.br';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-modo-servidor-rede-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
// O modo servidor recusa o TEST_MODE: o teste roda como o servidor de verdade.
delete process.env.TEST_MODE;
delete process.env.ICLASS_HOST;
process.env.ICLASS_MODO = 'servidor';
process.env.ICLASS_URL_PUBLICA = PUBLIC;

const serverMode = require('../../backend/utils/serverMode.js');
const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const { createApp } = require('../../backend/server.js');
const settingsUtil = require('../../backend/utils/settings.js');
const { getClientIp } = require('../../backend/utils/security.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const {
    ADMIN_PANEL_PAGES,
    SERVER_HTTPS_REQUIRED_MESSAGE,
    STUDENT_HTTPS_MESSAGE,
    adminAccessDecision,
    connectionInfo,
    httpsAvailable,
    httpsUrlFor,
    isThisComputerRequest,
    networkHttpsStatus,
    studentNameUrl,
    studentsHttpsEnabled,
} = require('../../backend/utils/networkPolicy.js');

const ADMIN = { email: 'adm@servidor.local', password: 'Senha-adm-2026' };
const ANA = { email: 'ana@servidor.local', password: 'Senha-ana-2026' };
const SECURE = { 'x-forwarded-proto': 'https' };
let app;

function seed(network) {
    db.memory.config = { ...(db.memory.config || {}), settings: network === undefined ? {} : { network } };
    db.memory.admins = [{ email: ADMIN.email, name: 'Admin', role: 'admin', password: db.hashPassword(ADMIN.password) }];
    db.memory.students = [{ name: 'Ana', email: ANA.email, status: 'Ativo', password: db.hashPassword(ANA.password), classes: [] }];
    db.memory.sessions = {};
    db.memory.adminSessions = {};
    db.memory.classes = [];
    db.memory.courses = [];
    db.memory.loginLogs = [];
    db.memory.auditLogs = [];
}

// Quem conecta é `address` (um aparelho que não é o proxy de loopback).
function fromPeer(target, address) {
    return (req, res) => {
        Object.defineProperty(req.socket, 'remoteAddress', { value: address, configurable: true });
        return target(req, res);
    };
}

function withEnv(values, fn) {
    const names = ['ICLASS_MODO', 'ICLASS_URL_PUBLICA'];
    const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    names.forEach(name => {
        if (values[name] === undefined) delete process.env[name];
        else process.env[name] = values[name];
    });
    serverMode.resetForTests();
    return Promise.resolve().then(fn).finally(() => {
        names.forEach(name => {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        });
        serverMode.resetForTests();
    });
}

test.before(async () => {
    serverMode.resetForTests();
    assert.equal(serverMode.bootRefusal(), null, 'o ambiente do teste é um modo servidor válido');
    assert.equal(serverMode.isServerMode(), true);
    await db.init();
    app = createApp();
    assert.equal(serverMode.applyToApp(app), true);
    fs.mkdirSync(runtimePaths.UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, 'material-servidor.pdf'), '%PDF-1.4 teste');
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-SERVIDOR-003] atrás do proxy: X-Forwarded-Proto https do loopback vale como conexão segura; o mesmo cabeçalho de fora do loopback não vale', async () => {
    const plain = await request(app).get('/api/connection').expect(200);
    assert.equal(plain.body.secure, false, 'sem o cabeçalho do proxy, é http');
    const viaProxy = await request(app).get('/api/connection').set(SECURE).expect(200);
    assert.equal(viaProxy.body.secure, true);
    const viaProxyV6 = await request(fromPeer(app, '::1')).get('/api/connection').set(SECURE).expect(200);
    assert.equal(viaProxyV6.body.secure, true, '::1 também é o loopback');
    const proxyHttp = await request(app).get('/api/connection').set('x-forwarded-proto', 'http').expect(200);
    assert.equal(proxyHttp.body.secure, false, 'o proxy avisou que o visitante veio por http');

    for (const outsider of ['203.0.113.9', '192.168.0.10', '::ffff:198.51.100.4']) {
        const forged = await request(fromPeer(app, outsider)).get('/api/connection').set(SECURE).expect(200);
        assert.equal(forged.body.secure, false, outsider);
        const login = await request(fromPeer(app, outsider)).post('/api/session/admin-login').set(SECURE).send(ADMIN);
        assert.equal(login.status, 403, outsider);
        assert.equal(login.body.adminAccess, 'https-required', outsider);
        const page = await request(fromPeer(app, outsider)).get('/sistema').set(SECURE);
        assert.equal(page.status, 302, outsider);
        assert.equal(page.headers.location, `${PUBLIC}/sistema`);
    }
});

test('[UC-SERVIDOR-003] IP do visitante: o X-Forwarded-For do proxy de loopback vale (o forjado à esquerda não); de fora do loopback, o do socket', async () => {
    // O registro de login (getClientIp, utils/security.js) guarda o IP do visitante, não o do proxy.
    const login = await request(app).post('/api/session/admin-login')
        .set(SECURE).set('x-forwarded-for', '6.6.6.6, 203.0.113.7').send(ADMIN).expect(200);
    assert.ok(login.body.sessionToken);
    const entry = db.memory.loginLogs[db.memory.loginLogs.length - 1];
    assert.equal(entry.email, ADMIN.email);
    assert.equal(entry.ip, '203.0.113.7');

    // Express de teste com o applyToApp: o mesmo para qualquer rota.
    const probe = express();
    assert.equal(serverMode.applyToApp(probe), true);
    probe.get('/quem', (req, res) => res.json({ ip: getClientIp(req), secure: serverMode.isSecureRequest(req) }));
    const viaProxy = await request(probe).get('/quem').set(SECURE).set('x-forwarded-for', '6.6.6.6, 203.0.113.7').expect(200);
    assert.deepEqual(viaProxy.body, { ip: '203.0.113.7', secure: true });
    const outsider = await request(fromPeer(probe, '198.51.100.4')).get('/quem').set(SECURE).set('x-forwarded-for', '203.0.113.7').expect(200);
    assert.deepEqual(outsider.body, { ip: '198.51.100.4', secure: false });
    const noHeader = await request(probe).get('/quem').expect(200);
    assert.deepEqual(noHeader.body, { ip: '127.0.0.1', secure: false });
});

test('[UC-SERVIDOR-004] o pedido do loopback não é "este computador": por http o professor é recusado; pela conexão segura entra', async () => {
    assert.equal(isThisComputerRequest({ socket: { remoteAddress: '127.0.0.1' } }), false);
    assert.equal(isThisComputerRequest({ socket: { remoteAddress: '::1' } }), false);
    const connection = await request(app).get('/api/connection').expect(200);
    assert.deepEqual(connection.body, {
        secure: false, thisComputer: false, adminAccess: 'https-required', adminAccessMode: 'rede',
        insecureAdmin: false, tlsAvailable: true, studentsHttps: true, httpsUrl: PUBLIC,
    });
    const secure = await request(app).get('/api/connection').set(SECURE).expect(200);
    assert.deepEqual(secure.body, {
        secure: true, thisComputer: false, adminAccess: 'ok', adminAccessMode: 'rede',
        insecureAdmin: false, tlsAvailable: true, studentsHttps: true, httpsUrl: PUBLIC,
    });

    // Professor por http (do próprio servidor, sem o proxy, ou o proxy dizendo http): 403
    // do contrato 9 com o endereço público.
    for (const headers of [{}, { 'x-forwarded-proto': 'http' }]) {
        const login = await request(app).post('/api/session/admin-login').set(headers).send(ADMIN);
        assert.equal(login.status, 403, JSON.stringify(headers));
        assert.deepEqual(login.body, { error: SERVER_HTTPS_REQUIRED_MESSAGE, adminAccess: 'https-required', httpsUrl: PUBLIC });
        assert.doesNotMatch(login.body.error, /certificado/, 'no servidor o certificado é público: sem o guia /certificado');
    }
    const viaHttps = await request(app).post('/api/session/admin-login').set(SECURE).send(ADMIN).expect(200);
    const token = viaHttps.body.sessionToken;
    await request(app).get('/api/admin/whoami').set(SECURE).set('x-admin-session', token).expect(200);
    await request(app).get('/uploads/material-servidor.pdf').set(SECURE).query({ access: token }).expect(200);
    // A sessão aberta pelo https não serve por http.
    const blocked = [
        request(app).get('/api/admin/whoami').set('x-admin-session', token),
        request(app).get('/api/admin/classes').set('x-admin-session', token),
        request(app).get('/uploads/material-servidor.pdf').query({ access: token }),
        request(app).get('/uploads/material-servidor.pdf').set('x-session-token', token),
        request(app).post('/api/admin/network-settings').set('x-admin-session', token).send({ adminAccess: 'local' }),
    ];
    for (const [i, pending] of blocked.entries()) {
        const res = await pending;
        assert.equal(res.status, 403, `pedido ${i}`);
        assert.deepEqual(res.body, { error: SERVER_HTTPS_REQUIRED_MESSAGE, adminAccess: 'https-required', httpsUrl: PUBLIC }, `pedido ${i}`);
    }
    // Mesmo um teste que troca a regra de "este computador" não abre o painel no modo servidor.
    const forcedLocal = createApp({ isThisComputer: () => true, network: { isThisComputer: () => true, isSecure: () => true, httpsUrl: () => 'https://evil.com' } });
    serverMode.applyToApp(forcedLocal);
    const forced = await request(forcedLocal).post('/api/session/admin-login').send(ADMIN);
    assert.equal(forced.status, 403);
    assert.equal(forced.body.httpsUrl, PUBLIC);
});

test('[UC-SERVIDOR-004] página por http vai para o endereço público (302, mesmo caminho e consulta); pela conexão segura, abre', async () => {
    const pages = ['/', '/login', '/login?mode=admin', '/aluno', '/aluno/prova/x?y=1', '/certificado', '/index.html', ...ADMIN_PANEL_PAGES, '/alunos/ana'];
    for (const page of pages) {
        for (const headers of [{}, { 'x-forwarded-proto': 'http' }]) {
            const res = await request(app).get(page).set(headers);
            assert.equal(res.status, 302, `${page} ${JSON.stringify(headers)}`);
            assert.equal(res.headers.location, `${PUBLIC}${page}`, page);
            assert.equal(res.headers['cache-control'], 'no-store');
            assert.equal(res.headers['strict-transport-security'], undefined);
        }
    }
    const head = await request(app).head('/sistema');
    assert.equal(head.status, 302);
    assert.equal(head.headers.location, `${PUBLIC}/sistema`);
    // Pela conexão segura, a página abre (o index.html do app), sem redirecionar.
    for (const page of ['/', '/sistema', '/login?mode=admin', '/aluno']) {
        const res = await request(app).get(page).set(SECURE);
        assert.notEqual(res.status, 302, page);
        assert.equal(res.headers.location, undefined, page);
    }
    // Pedaços do app e a API pública não são páginas: seguem (o navegador já está no https).
    for (const pathName of ['/assets/nao-existe.js', '/api/session/status', '/api/connection']) {
        assert.notEqual((await request(app).get(pathName)).status, 302, pathName);
    }
});

test('[UC-SERVIDOR-004] Host forjado não vira link: o endereço seguro e o redirecionamento usam só o endereço público', async () => {
    const forged = { host: 'evil.com:4443', 'x-forwarded-host': 'evil.com' };
    const login = await request(app).post('/api/session/admin-login').set(forged).send(ADMIN);
    assert.equal(login.status, 403);
    assert.equal(login.body.httpsUrl, PUBLIC);
    const page = await request(app).get('/sistema').set(forged);
    assert.equal(page.headers.location, `${PUBLIC}/sistema`);
    const connection = await request(app).get('/api/connection').set(forged).set(SECURE).expect(200);
    assert.equal(connection.body.httpsUrl, PUBLIC);
    assert.equal(httpsUrlFor({ headers: { host: 'evil.com' }, socket: { localPort: 3000 } }), PUBLIC);

    // Pedido com caminho estranho ou em forma absoluta: o destino continua no endereço público.
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const raw = target => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.address().port, path: target, method: 'GET', agent: false, headers: { host: 'evil.com' } }, res => {
            res.resume();
            res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
        });
        req.on('error', reject);
        req.end();
    });
    try {
        const absolute = await raw('http://evil.com/sistema?x=1');
        assert.equal(absolute.status, 302);
        assert.equal(absolute.location, `${PUBLIC}/sistema?x=1`);
        for (const target of ['//evil.com/sistema', '/\\evil.com/x', '/%2F%2Fevil', '/..//evil/x']) {
            const res = await raw(target);
            assert.equal(res.status, 302, target);
            assert.equal(new URL(res.location).origin, PUBLIC, target);
        }
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('[UC-SERVIDOR-004] adminAccess "local" (ou "rede-sem-https") gravado no banco não tranca nem afrouxa o painel no modo servidor', async () => {
    for (const adminAccess of ['local', 'rede-sem-https', 'rede']) {
        seed({ adminAccess, studentsHttps: false });
        assert.equal(settingsUtil.networkSettings().adminAccess, adminAccess);
        const login = await request(app).post('/api/session/admin-login').set(SECURE).send(ADMIN);
        assert.equal(login.status, 200, `${adminAccess}: ${JSON.stringify(login.body)}`);
        await request(app).get('/api/admin/whoami').set(SECURE).set('x-admin-session', login.body.sessionToken).expect(200);
        const plain = await request(app).post('/api/session/admin-login').send(ADMIN);
        assert.equal(plain.status, 403, adminAccess);
        assert.equal(plain.body.adminAccess, 'https-required', `${adminAccess}: nunca 'local-only'`);
        const connection = await request(app).get('/api/connection').expect(200);
        assert.equal(connection.body.insecureAdmin, false, `${adminAccess}: nunca a senha em http`);
        assert.equal(connection.body.adminAccessMode, 'rede', adminAccess);
        // Sessão aberta antes (o administrador trocou a regra para 'local' no painel).
        const opened = createAdminSession(db.memory, ADMIN.email);
        await request(app).get('/api/admin/whoami').set(SECURE).set('x-admin-session', opened).expect(200);
        // Alunos: studentsHttps gravado false não conta; a entrada é só pela conexão segura.
        for (const entry of ['/api/student/login', '/api/student/register', '/api/student/recover']) {
            const res = await request(app).post(entry).send({ email: ANA.email, password: ANA.password });
            assert.equal(res.status, 403, `${adminAccess} ${entry}`);
            assert.deepEqual(res.body, { error: STUDENT_HTTPS_MESSAGE, adminAccess: 'https-required', httpsUrl: PUBLIC });
        }
        await request(app).post('/api/student/login').set(SECURE).send(ANA).expect(200);
    }
});

test('[UC-SERVIDOR-004] /api/health responde por http e pela conexão segura (monitoramento do servidor)', async () => {
    for (const headers of [{}, { 'x-forwarded-proto': 'http' }, SECURE]) {
        const res = await request(app).get('/api/health').set(headers);
        assert.ok([200, 503].includes(res.status), `${JSON.stringify(headers)}: ${res.status}`);
        assert.equal(typeof res.body.status, 'string');
        assert.ok(res.body.instanceId, 'resposta da rota de saúde, não da política');
        assert.equal(res.headers.location, undefined);
    }
});

test('[UC-SERVIDOR-004] funções da política no modo servidor: https do proxy, endereço público, sem mDNS, regra "rede" para quem chama de fora', () => {
    seed({ adminAccess: 'local', studentsHttps: false });
    assert.equal(httpsAvailable(), true);
    assert.deepEqual(networkHttpsStatus(), { usable: true, address: 'iclass.escola.com.br', reason: null });
    assert.equal(studentsHttpsEnabled(), true);
    assert.equal(studentNameUrl(3000), null);
    // routes/paginasWeb.js chama adminAccessDecision com o modo gravado e o "este computador".
    assert.deepEqual(adminAccessDecision({ mode: 'local', thisComputer: true, secure: false, httpsUrl: PUBLIC }), {
        allowed: false, body: { error: SERVER_HTTPS_REQUIRED_MESSAGE, adminAccess: 'https-required', httpsUrl: PUBLIC },
    });
    assert.deepEqual(adminAccessDecision({ mode: 'rede-sem-https', thisComputer: false, secure: false, httpsUrl: PUBLIC }).allowed, false);
    assert.deepEqual(adminAccessDecision({ mode: 'local', thisComputer: false, secure: true, httpsUrl: PUBLIC }), { allowed: true, insecure: false });
    const info = connectionInfo({ headers: { host: 'evil.com' }, socket: { remoteAddress: '127.0.0.1' }, secure: true });
    assert.equal(info.thisComputer, false);
    assert.equal(info.secure, true);
    assert.equal(info.adminAccess, 'ok');
    assert.equal(info.httpsUrl, PUBLIC);
});

test('[UC-SERVIDOR-004] modo local continua igual: o loopback é este computador e o X-Forwarded-Proto não conta', async () => {
    await withEnv({}, async () => {
        assert.equal(serverMode.isServerMode(), false);
        const local = createApp();
        assert.equal(serverMode.applyToApp(local), false);
        assert.equal(isThisComputerRequest({ socket: { remoteAddress: '127.0.0.1' } }), true);
        const connection = await request(local).get('/api/connection').set(SECURE).expect(200);
        assert.equal(connection.body.thisComputer, true);
        assert.equal(connection.body.secure, false, 'sem proxy, o cabeçalho de quem conecta não vale');
        assert.equal(connection.body.adminAccessMode, 'rede-sem-https');
        assert.equal(connection.body.httpsUrl, null);
        await request(local).post('/api/session/admin-login').send(ADMIN).expect(200);
        assert.notEqual((await request(local).get('/sistema')).status, 302);
        assert.equal(httpsAvailable(), false);
        assert.equal(studentsHttpsEnabled(), false);
    });
    assert.equal(serverMode.isServerMode(), true);
});
