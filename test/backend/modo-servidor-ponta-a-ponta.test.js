// O servidor de verdade no modo servidor (trilha N, N1b): backend/server.js num processo
// filho (fixtures/server-sem-host-child.js, como "node backend/server.js") atrás de um
// proxy https de teste no papel do Caddy (fixtures/proxyHttpsTeste.js), e o modo local
// subindo como antes.
//
// Antes do N1b o server.js não ligava o modo servidor: com ICLASS_MODO=servidor ele subia
// em 0.0.0.0 com a CA local, o https na mesma porta e o nome na rede; não recusava a
// configuração errada (nem o TEST_MODE com as senhas conhecidas); e o createApp não
// confiava no proxy (o login do professor pelo https do Caddy dava 403, e os registros
// guardavam 127.0.0.1 no lugar do IP do visitante). Na revisão do N1b: o vigia de rede de
// 30 s (que no modo servidor criaria a CA local) é conferido pelos timers da partida, sem
// esperar os 30 s; e o filho que não sai na recusa é morto no fim (não fica órfão).
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const proc = require('./fixtures/server-process.js');
const { startTestProxy } = require('./fixtures/proxyHttpsTeste.js');

const REPO = path.resolve(__dirname, '..', '..');
const CHILD = path.join(__dirname, 'fixtures', 'server-sem-host-child.js');
const PUBLIC = 'https://iclass.escola.test';
const ADMIN = { email: 'adm@servidor-ponta.local', password: 'Caderno-Azul-2026' };
const ANA = { email: 'ana@servidor-ponta.local', password: 'Caderno-Verde-2026' };
const SERVER_ENV = Object.freeze({
    ICLASS_MODO: 'servidor',
    ICLASS_URL_PUBLICA: PUBLIC,
    ICLASS_HOST: '',
    // O modo servidor recusa o TEST_MODE: o filho roda como o servidor de verdade.
    TEST_MODE: '',
    // ICLASS_MDNS=1 ligaria o nome na rede no modo local; o modo servidor desliga mesmo assim.
    ICLASS_MDNS: '1',
    ICLASS_MDNS_PORT: '0',
});
const temps = [];

function tempDir(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    temps.push(dir);
    return dir;
}

function dataEnv(dataDir) {
    const env = { ...process.env, ICLASS_DATA_DIR: dataDir, ICLASS_CONTENT_DIR: path.join(dataDir, 'content'), ICLASS_ARCHIVE_DIR: path.join(dataDir, 'archives'), TEST_MODE: '1' };
    delete env.NODE_TEST_CONTEXT;
    return env;
}

// Banco com um administrador e uma aluna (processo próprio: o database.js abre a pasta de
// dados no require).
function seedDatabase(dataDir) {
    const code = `
        const db = require(${JSON.stringify(path.join(REPO, 'backend', 'database.js'))});
        (async () => {
            await db.init();
            db.memory.admins = [{ email: ${JSON.stringify(ADMIN.email)}, name: 'Administração', role: 'admin', password: db.hashPassword(${JSON.stringify(ADMIN.password)}) }];
            db.memory.students = [{ name: 'Ana Souza', email: ${JSON.stringify(ANA.email)}, status: 'Ativo', password: db.hashPassword(${JSON.stringify(ANA.password)}), classes: [] }];
            await db.save();
            await db.close();
        })().catch(err => { console.error(err); process.exit(1); });
    `;
    const result = spawnSync(process.execPath, ['-e', code], { env: dataEnv(dataDir), encoding: 'utf8', cwd: REPO });
    assert.equal(result.status, 0, result.stderr || result.stdout);
}

// Registros de entrada gravados no banco (lidos com o servidor já desligado).
function readLoginLogs(dataDir) {
    const code = `
        const db = require(${JSON.stringify(path.join(REPO, 'backend', 'database.js'))});
        (async () => {
            await db.init();
            process.stdout.write('@@' + JSON.stringify(db.memory.loginLogs || []));
            await db.close();
        })().catch(err => { console.error(err); process.exit(1); });
    `;
    const result = spawnSync(process.execPath, ['-e', code], { env: dataEnv(dataDir), encoding: 'utf8', cwd: REPO });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout.slice(result.stdout.indexOf('@@') + 2));
}

// Pedido direto ao IClass (sem o proxy), com o agente que mantém a conexão aberta.
function direct(port, { method = 'GET', path: pathName = '/', headers = {}, body } = {}) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const agent = new http.Agent({ keepAlive: true });
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1', port, method, path: pathName, agent,
            headers: { ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}), ...headers },
        }, res => {
            let text = '';
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => {
                agent.destroy();
                let json = null;
                try { json = JSON.parse(text); } catch (e) { json = null; }
                resolve({ status: res.statusCode, headers: res.headers, body: json, text });
            });
        });
        req.on('error', err => { agent.destroy(); reject(err); });
        if (payload) req.write(payload);
        req.end();
    });
}

// Aperto de mão TLS na porta do IClass: { ok: true } ou { ok: false, code }.
function tlsHandshake(port, ca) {
    return new Promise(resolve => {
        const socket = tls.connect({ host: '127.0.0.1', port, ca, rejectUnauthorized: !!ca, servername: 'localhost' });
        const timer = setTimeout(() => { socket.destroy(); resolve({ ok: false, code: 'TIMEOUT' }); }, 5000);
        socket.once('secureConnect', () => { clearTimeout(timer); socket.end(); resolve({ ok: true }); });
        socket.once('error', err => { clearTimeout(timer); resolve({ ok: false, code: err.code || err.message }); });
    });
}

// Conexão TCP no endereço dado: true se abriu.
function tcpOpens(host, port) {
    return new Promise(resolve => {
        const socket = net.connect({ host, port });
        const timer = setTimeout(() => { socket.destroy(); resolve(false); }, 3000);
        socket.once('connect', () => { clearTimeout(timer); socket.destroy(); resolve(true); });
        socket.once('error', () => { clearTimeout(timer); resolve(false); });
    });
}

// Um IPv4 desta máquina que não é o loopback (para conferir em que endereço o IClass
// escuta); null quando a máquina não tem rede.
function externalIpv4() {
    for (const list of Object.values(os.networkInterfaces())) {
        for (const item of list || []) {
            if (item && item.family === 'IPv4' && !item.internal) return item.address;
        }
    }
    return null;
}

// Os timers que o servidor registrou ao terminar a partida (linha "@@timers [...]" do
// fixtures/server-sem-host-child.js).
async function startedTimers(server) {
    await proc.waitFor(() => /@@timers \[.*\]/.test(server.output()), { what: 'timers registrados na partida' });
    return JSON.parse(/@@timers (\[.*\])/.exec(server.output())[1]);
}

// Espera o filho sair por até `ms`: { code, signal }, ou { code: null, signal: 'sem-sair' }.
// Não sair (o código de antes, que não recusava) reprova logo, e o finally mata o filho.
function exitWithin(server, ms) {
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(() => resolve({ code: null, signal: 'sem-sair' }), ms); });
    return Promise.race([server.exited, late]).finally(() => clearTimeout(timer));
}

test.after(() => {
    proc.killAll();
    temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));
});

test('[UC-SERVIDOR-005] servidor de verdade: configuração errada do modo servidor não abre a porta, sai com 2 e diz o que corrigir', { timeout: 90000 }, async () => {
    const cases = [
        [{ ICLASS_URL_PUBLICA: '' }, /Falta o endereço público do IClass/],
        [{ ICLASS_URL_PUBLICA: 'https://localhost/?token=segredo-da-consulta#segredo-do-fragmento' }, /ICLASS_URL_PUBLICA="https:\/\/localhost\/\?\.\.\."/],
        [{ ICLASS_URL_PUBLICA: 'https://*.escola.test' }, /não tem um nome de site válido/],
        [{ ICLASS_HOST: '0.0.0.0' }, /ICLASS_HOST="0\.0\.0\.0" deixaria o IClass aberto para a internet/],
        [{ TEST_MODE: '1' }, /TEST_MODE=1 \(demonstração e testes, com contas de senha conhecida\) não pode ser usado no modo servidor/],
        [{ ICLASS_MODO: 'nuvem' }, /ICLASS_MODO="nuvem" não é um modo do IClass/],
    ];
    for (const [extra, pattern] of cases) {
        const dataDir = tempDir('iclass-servidor-recusa-');
        const port = await proc.freePort();
        const server = proc.launch(CHILD, { dataDir, port, env: { ...SERVER_ENV, ...extra } });
        try {
            const exit = await exitWithin(server, 20000);
            const output = server.output();
            assert.equal(exit.code, 2, `${JSON.stringify(extra)}: ${output}`);
            assert.match(output, /⛔ O IClass não foi ligado: a configuração tem um problema\./, JSON.stringify(extra));
            assert.match(output, pattern, JSON.stringify(extra));
            assert.match(output, /sudo systemctl restart iclass/);
            assert.doesNotMatch(output, /segredo|porta \d+ já respondendo|Servidor IClass V3 iniciado/, JSON.stringify(extra));
            assert.equal(await tcpOpens('127.0.0.1', port), false, `${JSON.stringify(extra)}: a porta não abriu`);
            assert.equal(fs.existsSync(path.join(dataDir, 'tls')), false, 'sem CA local');
            assert.equal(fs.existsSync(path.join(dataDir, 'runtime', 'control.token')), false, 'sem token da rota de controle');
        } finally {
            if (server.child.exitCode === null && server.child.signalCode === null) server.child.kill('SIGKILL');
            await server.exited;
        }
    }
});

test('[UC-SERVIDOR-007] servidor de verdade atrás de um proxy https: professor e aluno entram pelo https, o http é recusado e os registros guardam o IP do visitante', { timeout: 120000 }, async () => {
    const dataDir = tempDir('iclass-servidor-proxy-');
    seedDatabase(dataDir);
    const port = await proc.freePort();
    const server = proc.launch(CHILD, { dataDir, port, env: SERVER_ENV });
    const proxy = await startTestProxy({ targetPort: port, tlsDir: tempDir('iclass-servidor-proxy-tls-') });
    try {
        await proc.waitForHealth(server.base, { exited: server.exited });

        // Professor pela conexão segura do proxy (o X-Forwarded-For forjado pelo visitante
        // é jogado fora pelo proxy, como o Caddy faz).
        const login = await proxy.request('https', { method: 'POST', path: '/api/session/admin-login', headers: { 'x-forwarded-for': '6.6.6.6' }, body: ADMIN });
        assert.equal(login.status, 200, login.text);
        const adminToken = login.body.sessionToken;
        assert.ok(adminToken);
        const whoami = await proxy.request('https', { path: '/api/admin/whoami', headers: { 'x-admin-session': adminToken } });
        assert.equal(whoami.status, 200, whoami.text);
        const connection = await proxy.request('https', { path: '/api/connection', headers: { 'x-admin-session': adminToken } });
        assert.deepEqual(connection.body, {
            secure: true, thisComputer: false, adminAccess: 'ok', adminAccessMode: 'rede',
            insecureAdmin: false, tlsAvailable: true, studentsHttps: true, httpsUrl: PUBLIC,
        });
        // Nome na rede desligado pelo modo servidor (mesmo com ICLASS_MDNS=1).
        const network = await proxy.request('https', { path: '/api/admin/network-settings', headers: { 'x-admin-session': adminToken } });
        assert.equal(network.status, 200, network.text);
        assert.equal(network.body.hostname.estado, 'desligado');
        assert.equal(network.body.hostname.desligadoPor, 'modo-servidor');
        assert.equal(network.body.hostname.nameUrl, null);

        // Aluna pela conexão segura; outra entrada com o proxy que acrescenta o IP no fim do
        // X-Forwarded-For (o valor forjado à esquerda não conta).
        const student = await proxy.request('https', { method: 'POST', path: '/api/student/login', body: ANA });
        assert.equal(student.status, 200, student.text);
        assert.ok(student.body.sessionToken);
        proxy.configure({ append: true, visitorIp: '198.51.100.23' });
        const again = await proxy.request('https', { method: 'POST', path: '/api/student/login', headers: { 'x-forwarded-for': '6.6.6.6' }, body: ANA });
        assert.equal(again.status, 200, again.text);
        proxy.configure({ append: false, visitorIp: '203.0.113.77' });
        const page = await proxy.request('https', { path: '/sistema' });
        assert.notEqual(page.status, 302, 'pela conexão segura a página abre');

        // O proxy repassando http (o Caddy mal configurado): professor, entrada do aluno e
        // página recusados ou mandados para o endereço público.
        const plainLogin = await proxy.request('http', { method: 'POST', path: '/api/session/admin-login', body: ADMIN });
        assert.equal(plainLogin.status, 403);
        assert.equal(plainLogin.body.adminAccess, 'https-required');
        assert.equal(plainLogin.body.httpsUrl, PUBLIC);
        const plainWhoami = await proxy.request('http', { path: '/api/admin/whoami', headers: { 'x-admin-session': adminToken } });
        assert.equal(plainWhoami.status, 403, 'a sessão aberta pelo https não serve por http');
        const plainStudent = await proxy.request('http', { method: 'POST', path: '/api/student/login', body: ANA });
        assert.equal(plainStudent.status, 403);
        assert.equal(plainStudent.body.httpsUrl, PUBLIC);
        for (const target of ['/sistema', '/foo.bar', '/aluno?x=1']) {
            const res = await proxy.request('http', { path: target });
            assert.equal(res.status, 302, target);
            assert.equal(res.headers.location, `${PUBLIC}${target}`, target);
        }

        // Direto no IClass, sem o proxy (alguém no próprio servidor): o mesmo.
        const directLogin = await direct(port, { method: 'POST', path: '/api/session/admin-login', body: ADMIN });
        assert.equal(directLogin.status, 403);
        assert.equal(directLogin.body.httpsUrl, PUBLIC);
        const health = await direct(port, { path: '/api/health' });
        assert.equal(health.status, 200, 'o monitoramento responde por http');
        assert.equal(health.headers['keep-alive'], 'timeout=130', 'tempos do servidor HTTP acima dos do proxy (configureHttpServer)');

        // Só http, só no loopback, sem a CA local.
        assert.equal((await tlsHandshake(port, null)).ok, false, 'a porta do IClass não fala TLS no modo servidor');
        assert.equal(fs.existsSync(path.join(dataDir, 'tls')), false, 'a pasta tls (CA local) não foi criada');
        const lan = externalIpv4();
        if (lan) assert.equal(await tcpOpens(lan, port), false, `não escuta em ${lan}`);
        assert.equal(await tcpOpens('127.0.0.1', port), true);
        assert.doesNotMatch(server.output(), /Nome na rede: .*\(ativo\)/);
        // Sem o vigia de rede de 30 s: no modo servidor ele criaria a CA local em DATA_DIR/tls
        // na primeira volta (o teste não espera os 30 s; confere o timer do servidor).
        const timers = await startedTimers(server);
        assert.ok(timers.length > 0, JSON.stringify(timers));
        assert.equal(timers.includes('network-watch'), false, `sem o vigia de rede no modo servidor: ${JSON.stringify(timers)}`);

        server.child.kill('SIGTERM');
        const exit = await server.exited;
        assert.equal(exit.code, 0, server.output());

        const logs = readLoginLogs(dataDir);
        const adminLog = logs.filter(entry => entry.email === ADMIN.email && entry.status === 'success');
        const studentLog = logs.filter(entry => entry.email === ANA.email && entry.status === 'success');
        assert.deepEqual(adminLog.map(entry => entry.ip), ['203.0.113.77'], JSON.stringify(logs));
        assert.deepEqual(studentLog.map(entry => entry.ip), ['203.0.113.77', '198.51.100.23'], JSON.stringify(logs));
        assert.ok(logs.every(entry => entry.ip !== '127.0.0.1' && entry.ip !== '6.6.6.6'), JSON.stringify(logs));
    } finally {
        if (server.child.exitCode === null) server.child.kill('SIGKILL');
        await server.exited;
        await proxy.close();
    }
});

test('[UC-SERVIDOR-008] modo local sobe como antes: http e https na mesma porta com a CA local, em todos os endereços, com o nome na rede e os tempos de sempre', { timeout: 90000 }, async () => {
    const dataDir = tempDir('iclass-local-partida-');
    const interfacesFile = path.join(dataDir, 'interfaces.json');
    fs.writeFileSync(interfacesFile, JSON.stringify({
        'Wi-Fi': [{ address: '192.168.0.10', netmask: '255.255.255.0', family: 'IPv4', mac: '00:11:22:33:44:55', internal: false, cidr: '192.168.0.10/24' }],
    }));
    // Os pacotes do nome na rede vão para este socket (ICLASS_TEST_MDNS_SINK), sem multicast.
    const sink = dgram.createSocket('udp4');
    let packets = 0;
    sink.on('message', () => { packets += 1; });
    await new Promise(resolve => sink.bind(0, '127.0.0.1', resolve));
    const port = await proc.freePort();
    const server = proc.launch(CHILD, {
        dataDir,
        port,
        env: { ICLASS_MDNS: '1', ICLASS_MDNS_PORT: '0', ICLASS_TEST_INTERFACES_FILE: interfacesFile, ICLASS_TEST_MDNS_SINK: `127.0.0.1:${sink.address().port}` },
    });
    try {
        await proc.waitForHealth(server.base, { exited: server.exited });
        await proc.waitFor(() => /Nome na rede: .*iclass\.local:\d+.*\(ativo\)/.test(server.output()), { what: 'linha do nome na rede no banner' });
        assert.ok(packets > 0, 'o nome na rede foi anunciado');

        const caPem = fs.readFileSync(path.join(dataDir, 'tls', 'ca.crt.pem'), 'utf8');
        assert.deepEqual(await tlsHandshake(port, caPem), { ok: true }, 'https na mesma porta, com a CA local');
        const secure = await new Promise((resolve, reject) => {
            https.get({ host: '127.0.0.1', port, path: '/api/health', ca: caPem, agent: false }, res => {
                res.resume();
                res.on('end', () => resolve(res.statusCode));
            }).on('error', reject);
        });
        assert.equal(secure, 200);
        const plain = await direct(port, { path: '/api/health' });
        assert.equal(plain.status, 200);
        assert.equal(plain.headers['keep-alive'], 'timeout=5', 'o modo local continua com os tempos padrão do Node');
        const connection = await direct(port, { path: '/api/connection', headers: { 'x-forwarded-proto': 'https' } });
        assert.equal(connection.body.thisComputer, true, 'no modo local o loopback continua sendo este computador');
        assert.equal(connection.body.secure, false, 'e o X-Forwarded-Proto não vale');
        const page = await direct(port, { path: '/foo.bar' });
        assert.notEqual(page.status, 302);
        const lan = externalIpv4();
        if (lan) assert.equal(await tcpOpens(lan, port), true, `escuta também em ${lan} (0.0.0.0, como antes)`);
        assert.ok((await startedTimers(server)).includes('network-watch'), 'o vigia de rede de 30 s continua no modo local');

        server.child.kill('SIGTERM');
        const exit = await server.exited;
        assert.equal(exit.code, 0, server.output());
    } finally {
        if (server.child.exitCode === null) server.child.kill('SIGKILL');
        await server.exited;
        await new Promise(resolve => sink.close(resolve));
    }
});

test('[UC-SERVIDOR-011] servidor de verdade atrás do proxy: 5 senhas erradas de um visitante não trancam a conta para quem entra de outro endereço', { timeout: 120000 }, async () => {
    const dataDir = tempDir('iclass-servidor-espera-');
    seedDatabase(dataDir);
    const port = await proc.freePort();
    const server = proc.launch(CHILD, { dataDir, port, env: SERVER_ENV });
    const proxy = await startTestProxy({ targetPort: port, tlsDir: tempDir('iclass-servidor-espera-tls-') });
    const attacker = '198.51.100.66';
    const home = '203.0.113.200';
    try {
        await proc.waitForHealth(server.base, { exited: server.exited });
        for (const [pathName, account] of [['/api/session/admin-login', ADMIN], ['/api/student/login', ANA]]) {
            const wrong = { email: account.email, password: 'senha-errada-123' };
            proxy.configure({ visitorIp: attacker });
            for (let n = 1; n <= 5; n += 1) {
                const res = await proxy.request('https', { method: 'POST', path: pathName, body: wrong });
                assert.equal(res.status, 401, `${pathName} falha ${n}: ${res.text}`);
            }
            const delayed = await proxy.request('https', { method: 'POST', path: pathName, body: account });
            assert.equal(delayed.status, 429, `${pathName}: do endereço que errou, a conta espera`);
            assert.equal(delayed.body.loginDelayed, true);
            // Antes do ajuste: 429 também de casa, com a senha certa.
            proxy.configure({ visitorIp: home });
            const fromHome = await proxy.request('https', { method: 'POST', path: pathName, body: account });
            assert.equal(fromHome.status, 200, `${pathName}: ${fromHome.text}`);
            assert.ok(fromHome.body.sessionToken);
        }
        proxy.configure({ visitorIp: '203.0.113.77' });

        server.child.kill('SIGTERM');
        const exit = await server.exited;
        assert.equal(exit.code, 0, server.output());
        const logs = readLoginLogs(dataDir);
        for (const account of [ADMIN, ANA]) {
            const mine = logs.filter(entry => entry.email === account.email);
            assert.ok(mine.some(entry => entry.status === 'throttled' && entry.ip === attacker), JSON.stringify(mine));
            assert.deepEqual(mine.filter(entry => entry.status === 'success').map(entry => entry.ip), [home], JSON.stringify(mine));
            assert.ok(mine.every(entry => entry.ip === attacker || entry.ip === home), JSON.stringify(mine));
        }
    } finally {
        if (server.child.exitCode === null) server.child.kill('SIGKILL');
        await server.exited;
        await proxy.close();
    }
});
