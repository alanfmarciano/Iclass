// Endereço da sala (H6a, OPS-10). Antes: os IPs eram lidos uma vez só, ao subir
// (detectIP em middlewares.js), o GET /api/admin/network-info devolvia [{ name, address }]
// sem esquema nem porta (quem digitava só o IP no celular caía na porta 80), adaptador de
// máquina virtual aparecia como "recomendado" e não havia QR nem rota para o professor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-network-addresses-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const networkAddresses = require('../../backend/utils/networkAddresses.js');
const { resolveAdminApiPermission } = require('../../backend/utils/adminPermissions.js');

const SALA = {
    'Wi-Fi': [
        { family: 'IPv6', address: 'fe80::1', internal: false },
        { family: 'IPv4', address: '192.168.0.10', internal: false },
    ],
    'vEthernet (WSL)': [{ family: 'IPv4', address: '172.20.0.1', internal: false }],
    'VirtualBox Host-Only Network': [{ family: 'IPv4', address: '192.168.56.1', internal: false }],
    'Ethernet 3': [{ family: 'IPv4', address: '169.254.3.4', internal: false }],
    'Loopback Pseudo-Interface 1': [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
};

let interfaces = SALA;
const provider = () => interfaces;

const ADMIN = { email: 'adm@endereco.local' };
const PROF = { email: 'prof@endereco.local' };
let app;
const tokens = {};

function seed() {
    db.memory.config = { ...(db.memory.config || {}), settings: {} };
    db.memory.admins = [
        { email: ADMIN.email, name: 'Admin', role: 'admin', password: db.hashPassword('senha-adm-123') },
        { email: PROF.email, name: 'Prof', role: 'professor', password: db.hashPassword('senha-prof-123'), assignedClasses: [] },
    ];
    db.memory.adminSessions = {};
    tokens.admin = createAdminSession(db.memory, ADMIN.email);
    tokens.prof = createAdminSession(db.memory, PROF.email);
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => {
    interfaces = SALA;
    networkAddresses.setInterfaceProvider(provider);
    seed();
});
test.after(async () => {
    networkAddresses.setInterfaceProvider(null);
    await new Promise(resolve => setTimeout(resolve, 500));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-REDE-002] classifica os adaptadores e recomenda o Wi-Fi, com esquema e porta', () => {
    const snapshot = networkAddresses.networkAddresses({ port: 3000 });
    assert.deepEqual(snapshot.recommended, { name: 'Wi-Fi', address: '192.168.0.10', kind: 'rede', url: 'http://192.168.0.10:3000' });
    const byName = Object.fromEntries(snapshot.addresses.map(item => [item.name, item]));
    assert.equal(byName['vEthernet (WSL)'].kind, 'virtual');
    assert.equal(byName['VirtualBox Host-Only Network'].kind, 'virtual');
    assert.equal(byName['Ethernet 3'].kind, 'link-local');
    assert.equal(byName['Ethernet 3'].url, 'http://169.254.3.4:3000');
    // IPv6 e loopback ficam de fora; só um recomendado.
    assert.equal(snapshot.addresses.length, 4);
    assert.equal(snapshot.addresses.filter(item => item.recommended).length, 1);
    assert.equal(networkAddresses.networkAddresses({ port: 3000, scheme: 'https' }).recommended.url, 'https://192.168.0.10:3000');
});

test('[UC-REDE-002] ordem do recomendado: privado com nome de Wi-Fi/Ethernet, privado, qualquer da rede, virtual, link-local', () => {
    const cases = [
        // "Conexão Local* 2" (hotspot/Wi-Fi Direct do Windows) não passa à frente da Ethernet.
        [{ 'Conexão Local* 2': [{ family: 'IPv4', address: '10.1.2.3' }], Ethernet: [{ family: 'IPv4', address: '10.1.2.4' }] }, '10.1.2.4'],
        [{ 'Rede da escola': [{ family: 'IPv4', address: '100.70.0.2' }], 'Adaptador 2': [{ family: 'IPv4', address: '172.16.5.5' }] }, '172.16.5.5'],
        [{ 'Rede da escola': [{ family: 'IPv4', address: '100.70.0.2' }], 'VMware Network Adapter VMnet8': [{ family: 'IPv4', address: '192.168.80.1' }] }, '100.70.0.2'],
        [{ 'Tailscale': [{ family: 'IPv4', address: '100.101.1.1' }], 'Wi-Fi': [{ family: 'IPv4', address: '169.254.9.9' }] }, '100.101.1.1'],
        [{ 'Wi-Fi': [{ family: 'IPv4', address: '169.254.9.9' }] }, '169.254.9.9'],
        // Node 18.0 a 18.3 devolvia family como número.
        [{ wlan0: [{ family: 4, address: '192.168.1.20' }] }, '192.168.1.20'],
    ];
    cases.forEach(([list, expected]) => {
        networkAddresses.setInterfaceProvider(() => list);
        assert.equal(networkAddresses.networkAddresses({ port: 3000 }).recommended.address, expected, JSON.stringify(list));
    });
    networkAddresses.setInterfaceProvider(() => ({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }));
    const offline = networkAddresses.networkAddresses({ port: 3000 });
    assert.equal(offline.recommended, null);
    assert.deepEqual(offline.addresses, []);
});

// Decisões §12 (sobra do H6a): no notebook do professor com Windows, a VPN da
// secretaria, o vEthernet do WSL/Hyper-V e o adaptador TAP aparecem como "Ethernet N" ou
// com o nome do cliente de VPN; o físico com 192.168.x é o do roteador da sala.
test('[UC-REDE-002] Windows: físico antes de VPN/TAP/vEthernet/WSL/Hyper-V, e 192.168.x antes dos outros privados', () => {
    const cases = [
        // Wi-Fi 10.x (rede da secretaria) e Ethernet 192.168.x (roteador da sala): o 192.168.
        [{ 'Wi-Fi': [{ family: 'IPv4', address: '10.20.0.15' }], Ethernet: [{ family: 'IPv4', address: '192.168.1.30' }] }, '192.168.1.30'],
        // Cliente de VPN (Forti, AnyConnect, GlobalProtect, NordLynx) com IP privado não ganha do Wi-Fi.
        [{ 'FortiClient SSLVPN': [{ family: 'IPv4', address: '10.212.134.200' }], 'Wi-Fi': [{ family: 'IPv4', address: '172.16.0.20' }] }, '172.16.0.20'],
        [{ 'Cisco AnyConnect Secure Mobility Client': [{ family: 'IPv4', address: '192.168.200.5' }], 'Wi-Fi 2': [{ family: 'IPv4', address: '10.0.0.8' }] }, '10.0.0.8'],
        [{ 'PANGP Virtual Ethernet Adapter': [{ family: 'IPv4', address: '192.168.77.2' }], Ethernet: [{ family: 'IPv4', address: '10.1.1.1' }] }, '10.1.1.1'],
        [{ 'NordLynx': [{ family: 'IPv4', address: '10.5.0.2' }], 'Wi-Fi': [{ family: 'IPv4', address: '192.168.0.12' }] }, '192.168.0.12'],
        // TAP do OpenVPN, Hyper-V e WSL depois de qualquer físico.
        [{ 'OpenVPN TAP-Windows6': [{ family: 'IPv4', address: '192.168.10.2' }], 'vEthernet (Default Switch)': [{ family: 'IPv4', address: '192.168.112.1' }], 'vEthernet (WSL)': [{ family: 'IPv4', address: '172.28.0.1' }], 'Ethernet 2': [{ family: 'IPv4', address: '172.31.9.9' }] }, '172.31.9.9'],
        // Só virtuais: o 192.168 deles primeiro.
        [{ 'vEthernet (WSL)': [{ family: 'IPv4', address: '172.28.0.1' }], 'vEthernet (Default Switch)': [{ family: 'IPv4', address: '192.168.112.1' }] }, '192.168.112.1'],
        // Dois físicos 192.168: vale a ordem do sistema.
        [{ 'Wi-Fi': [{ family: 'IPv4', address: '192.168.0.10' }], Ethernet: [{ family: 'IPv4', address: '192.168.2.10' }] }, '192.168.0.10'],
    ];
    cases.forEach(([list, expected]) => {
        networkAddresses.setInterfaceProvider(() => list);
        assert.equal(networkAddresses.networkAddresses({ port: 3000 }).recommended.address, expected, JSON.stringify(list));
    });
    assert.equal(networkAddresses.classifyAdapter('FortiClient SSLVPN', '10.212.134.200'), 'virtual');
    assert.equal(networkAddresses.classifyAdapter('PANGP Virtual Ethernet Adapter', '192.168.77.2'), 'virtual');
    assert.equal(networkAddresses.classifyAdapter('Ethernet 2', '172.31.9.9'), 'rede');
});

test('[UC-REDE-002] os adaptadores são relidos depois de 2 s (o IP do boot não fica congelado)', () => {
    const t0 = 1_000_000;
    networkAddresses.networkAddresses({ port: 3000, now: t0 });
    interfaces = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.0.77', internal: false }] };
    assert.equal(networkAddresses.networkAddresses({ port: 3000, now: t0 + 1000 }).recommended.address, '192.168.0.10', 'dentro do cache');
    assert.equal(networkAddresses.networkAddresses({ port: 3000, now: t0 + 2001 }).recommended.address, '192.168.0.77', 'depois do cache');
});

test('[UC-REDE-002] GET /api/admin/network-info: objeto com o recomendado e a url de cada adaptador', async () => {
    const res = await request(app).get('/api/admin/network-info').set('x-admin-session', tokens.admin).expect(200);
    assert.equal(Array.isArray(res.body), false);
    assert.equal(res.body.port, 3000);
    assert.equal(res.body.recommended.url, 'http://192.168.0.10:3000');
    assert.equal(res.body.addresses.length, 4);
    res.body.addresses.forEach(item => assert.match(item.url, /^http:\/\/[\d.]+:3000$/));
    // Sem o certificado preparado (supertest, sem startServer): conexão segura indisponível (H6c).
    assert.equal(res.body.https.available, false);
    assert.equal(res.body.https.studentsHttps, false);
    assert.equal(res.body.https.url, null);
    // Nome na rede (A21c): antes reservado (null); agora o estado do mDNS, desligado sem o
    // startServer.
    // Ajuste 1: os campos do room-address também no nível de cima, e conflictWith no objeto.
    assert.deepEqual(res.body.hostname, { configurado: 'iclass', emUso: null, estado: 'desligado', conflitoCom: null, conflictWith: null, mdns: true, desligadoPor: 'nao-iniciado', nameUrl: null });
    assert.equal(res.body.nameUrl, null);
    assert.equal(res.body.hostnameInUse, null);
    assert.equal(res.body.mdnsState, 'desligado');
    assert.equal(res.body.conflictWith, null);
    assert.equal(res.body.adminAccess, 'rede-sem-https');
    await request(app).get('/api/admin/network-info').expect(401);
});

test('[UC-REDE-002] GET /api/admin/room-address: o professor recebe o endereço e o QR dele', async () => {
    const res = await request(app).get('/api/admin/room-address').set('x-admin-session', tokens.prof).expect(200);
    assert.equal(res.body.studentUrl, 'http://192.168.0.10:3000');
    assert.equal(res.body.studentsHttps, false);
    assert.equal(res.body.nameUrl, null);
    assert.equal(res.body.mdnsState, 'desligado');
    assert.deepEqual(res.body.adapter, { name: 'Wi-Fi', address: '192.168.0.10', kind: 'rede' });
    const { encodeQr } = require('../../backend/utils/qrCode.js');
    assert.deepEqual(res.body.qr.rows, encodeQr('http://192.168.0.10:3000').rows, 'o QR codifica studentUrl');
    assert.equal(res.body.qr.size, res.body.qr.rows.length);
    await request(app).get('/api/admin/room-address').expect(401);
});

test('[UC-REDE-002] o QR acompanha a troca de rede, e sem rede nenhuma a rota diz isso', async () => {
    interfaces = { 'Wi-Fi': [{ family: 'IPv4', address: '10.0.0.42', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    const changed = await request(app).get('/api/admin/room-address').set('x-admin-session', tokens.prof).expect(200);
    assert.equal(changed.body.studentUrl, 'http://10.0.0.42:3000');
    interfaces = {};
    networkAddresses.setInterfaceProvider(provider);
    const offline = await request(app).get('/api/admin/room-address').set('x-admin-session', tokens.prof).expect(200);
    assert.equal(offline.body.studentUrl, null);
    assert.equal(offline.body.qr, null);
});

test('[UC-REDE-002] RBAC: room-address para quem vê o Dashboard ou o Monitor; network-info segue com page.system', async () => {
    assert.deepEqual(resolveAdminApiPermission('GET', '/room-address'), ['page.dashboard', 'page.monitor']);
    assert.equal(resolveAdminApiPermission('GET', '/network-info'), 'page.system');
    // Professor sem page.system (padrão) não lê network-info.
    await request(app).get('/api/admin/network-info').set('x-admin-session', tokens.prof).expect(403);
});

test('[UC-REDE-002] serverUrl de /api/admin/config usa o mesmo endereço recomendado (antes podia ser o do VirtualBox)', async () => {
    interfaces = {
        'VirtualBox Host-Only Network': [{ family: 'IPv4', address: '192.168.56.1', internal: false }],
        'vEthernet (Default Switch)': [{ family: 'IPv4', address: '172.30.0.1', internal: false }],
        'Wi-Fi': [{ family: 'IPv4', address: '192.168.0.10', internal: false }],
    };
    networkAddresses.setInterfaceProvider(provider);
    const res = await request(app).post('/api/admin/config').set('x-admin-session', tokens.admin).send({}).expect(200);
    assert.equal(res.body.serverUrl, 'http://192.168.0.10:3000');
});

test('[UC-REDE-002] linhas do console: endereço para os alunos, virtuais marcados, painel conforme a regra e firewall', () => {
    const lines = networkAddresses.consoleLines({ port: 3000, adminAccess: 'local' });
    assert.match(lines[0], /^Para os alunos: http:\/\/192\.168\.0\.10:3000 /);
    assert.ok(lines.some(line => /172\.20\.0\.1:3000.*virtual, não use/.test(line)));
    assert.ok(lines.some(line => /169\.254\.3\.4:3000.*não use/.test(line)));
    assert.ok(lines.includes('Painel do professor: só neste computador (http://localhost:3000).'));
    assert.ok(lines.some(line => /porta TCP 3000/.test(line)));
    assert.ok(networkAddresses.consoleLines({ port: 3000 }).some(line => /também nos outros aparelhos da rede, sem conexão segura/.test(line)));
    networkAddresses.setInterfaceProvider(() => ({}));
    assert.match(networkAddresses.consoleLines({ port: 3000 })[0], /não está ligado a nenhuma rede/);
});

test('[UC-REDE-005] endereço seguro só com IP que está no certificado: faixa não privada, virtual e sem rede explicam por quê', () => {
    const ips = ['127.0.0.1', '192.168.0.10'];
    assert.deepEqual(networkAddresses.secureAddressStatus({ name: 'Wi-Fi', address: '192.168.0.10', kind: 'rede' }, ips), { usable: true, address: '192.168.0.10', reason: null });
    // Rede da escola em faixa pública (aqui, 192.0.2.2) ou 100.64/10: o certificado não tem o
    // IP, e antes a tela dizia "funcionando" com https://192.0.2.2, que nunca validava.
    const outside = networkAddresses.secureAddressStatus({ name: 'eth0', address: '192.0.2.2', kind: 'rede' }, ['127.0.0.1']);
    assert.equal(outside.usable, false);
    assert.equal(outside.address, null);
    assert.match(outside.reason, /192\.0\.2\.2.*não é de uma faixa de rede local/);
    assert.match(networkAddresses.secureAddressStatus({ name: 'x', address: '100.64.1.2', kind: 'rede' }, ['127.0.0.1']).reason, /não é de uma faixa de rede local/);
    assert.match(networkAddresses.secureAddressStatus({ name: 'VirtualBox', address: '192.168.56.1', kind: 'virtual' }, ips).reason, /adaptador virtual/);
    assert.match(networkAddresses.secureAddressStatus({ name: 'Wi-Fi', address: '192.168.1.77', kind: 'rede' }, ips).reason, /ainda não inclui o endereço 192\.168\.1\.77/);
    assert.match(networkAddresses.secureAddressStatus(null, ips).reason, /não está ligado a nenhuma rede/);
});

test('[UC-REDE-005] com https para os alunos, só os endereços do certificado ganham https (o virtual fica em http)', () => {
    const snapshot = networkAddresses.networkAddresses({ port: 3000, scheme: 'https', httpsIps: ['127.0.0.1', '192.168.0.10'] });
    assert.equal(snapshot.recommended.url, 'https://192.168.0.10:3000');
    const byAddress = Object.fromEntries(snapshot.addresses.map(item => [item.address, item.url]));
    assert.equal(byAddress['192.168.0.10'], 'https://192.168.0.10:3000');
    assert.equal(byAddress['172.20.0.1'], 'http://172.20.0.1:3000', 'adaptador virtual não está no certificado');
    assert.equal(byAddress['169.254.3.4'], 'http://169.254.3.4:3000');
    // Sem httpsIps (chamadas antigas), vale o esquema para todos.
    assert.equal(networkAddresses.networkAddresses({ port: 3000, scheme: 'https' }).addresses.every(item => item.url.startsWith('https://')), true);
});

test('[UC-REDE-005] console: endereço seguro só com o IP no certificado; fora dele, "só neste computador" com o motivo', () => {
    const ok = networkAddresses.consoleLines({ port: 3000, secure: { available: true, studentsHttps: false, ips: ['127.0.0.1', '192.168.0.10'] } });
    assert.ok(ok.some(line => /^Endereço seguro: https:\/\/192\.168\.0\.10:3000 /.test(line)), ok.join('\n'));
    interfaces = { eth0: [{ family: 'IPv4', address: '192.0.2.2', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    const outside = networkAddresses.consoleLines({ port: 3000, secure: { available: true, studentsHttps: false, ips: ['127.0.0.1'] } });
    assert.equal(outside.some(line => /Endereço seguro: https:\/\/192\.0\.2\.2/.test(line)), false, outside.join('\n'));
    assert.ok(outside.some(line => /^⚠️ Conexão segura só neste computador \(https:\/\/localhost:3000\): O endereço desta rede \(192\.0\.2\.2\)/.test(line)), outside.join('\n'));
});

test('[UC-REDE-002] vigia da rede: avisa no console quando o endereço muda, uma vez por mudança', () => {
    const logs = [];
    const changes = [];
    const watcher = networkAddresses.createAddressWatcher({ port: 3000, log: line => logs.push(line), onChange: (now, before) => changes.push([now.recommended && now.recommended.address, before.recommended && before.recommended.address]) });
    assert.equal(watcher.check(), false);
    interfaces = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.50', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true);
    assert.equal(watcher.check(), false);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /Endereço da rede mudou: http:\/\/192\.168\.1\.50:3000 \(antes: http:\/\/192\.168\.0\.10:3000\)/);
    assert.deepEqual(changes, [['192.168.1.50', '192.168.0.10']]);
    interfaces = {};
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true);
    assert.match(logs[1], /mudou: sem rede \(antes: http:\/\/192\.168\.1\.50:3000\)/);
});

// Decisões §12 (sobra do H6a): a VPN ou o WSL que liga e desliga muda o conjunto de IPs
// sem mudar o endereço dos alunos. Antes, o console dizia "Endereço da rede mudou" com o
// mesmo endereço antes e depois. O gancho (certificado do H6c) continua sendo chamado.
test('[UC-REDE-002] vigia da rede: IP de VPN ou WSL que aparece e some não avisa no console, mas refaz o certificado', () => {
    const logs = [];
    const changes = [];
    const watcher = networkAddresses.createAddressWatcher({ port: 3000, log: line => logs.push(line), onChange: now => changes.push(now.addresses.map(item => item.address).sort().join(',')) });
    assert.equal(watcher.check(), false);
    interfaces = { ...SALA, 'FortiClient SSLVPN': [{ family: 'IPv4', address: '10.212.134.200', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true, 'o conjunto de IPs mudou');
    assert.equal(changes.length, 1);
    assert.ok(changes[0].includes('10.212.134.200'));
    assert.deepEqual(logs, [], 'o endereço dos alunos continua o mesmo: sem aviso');
    interfaces = SALA;
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true);
    assert.equal(changes.length, 2);
    assert.deepEqual(logs, []);
    interfaces = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.50', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /Endereço da rede mudou: http:\/\/192\.168\.1\.50:3000 \(antes: http:\/\/192\.168\.0\.10:3000\)/);
});

test('[UC-REDE-005] vigia da rede: ligar o https dos alunos troca o esquema sem contar como rede nova', () => {
    const logs = [];
    const changes = [];
    let scheme = 'http';
    const watcher = networkAddresses.createAddressWatcher({ port: 3000, scheme: () => scheme, log: line => logs.push(line), onChange: now => changes.push(now.recommended && now.recommended.url) });
    assert.equal(watcher.check(), false);
    scheme = 'https';
    // Antes, a troca de esquema aparecia como "Endereço da rede mudou" e refazia o certificado.
    assert.equal(watcher.check(), false, 'a rede não mudou');
    assert.deepEqual(changes, []);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /^🔄 Endereço para os alunos agora é https:\/\/192\.168\.0\.10:3000 \(antes: http:\/\/192\.168\.0\.10:3000\)\.$/);
    assert.equal(watcher.current().recommended.url, 'https://192.168.0.10:3000');
    assert.equal(watcher.check(), false);
    assert.equal(logs.length, 1, 'uma vez por troca');
    interfaces = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.50', internal: false }] };
    networkAddresses.setInterfaceProvider(provider);
    assert.equal(watcher.check(), true);
    assert.deepEqual(changes, ['https://192.168.1.50:3000']);
});

test('[UC-REDE-002] com TEST_MODE, ICLASS_TEST_INTERFACES_FILE simula os adaptadores; fora dele é ignorado', () => {
    const file = path.join(tempRoot, 'interfaces.json');
    fs.writeFileSync(file, JSON.stringify({ 'Wi-Fi': [{ family: 'IPv4', address: '192.168.9.9', internal: false }] }));
    networkAddresses.setInterfaceProvider(null);
    process.env.ICLASS_TEST_INTERFACES_FILE = file;
    try {
        assert.equal(networkAddresses.networkAddresses({ port: 3000, now: 5_000_000 }).recommended.address, '192.168.9.9');
        process.env.TEST_MODE = '0';
        const real = networkAddresses.networkAddresses({ port: 3000, now: 6_000_000 });
        assert.notEqual(real.recommended && real.recommended.address, '192.168.9.9');
    } finally {
        process.env.TEST_MODE = '1';
        delete process.env.ICLASS_TEST_INTERFACES_FILE;
    }
});

test('[UC-REDE-002] o detectIP congelado saiu do middlewares.js e ninguém usa localIpAddresses', () => {
    const backendDir = path.join(__dirname, '..', '..', 'backend');
    const offenders = [];
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full); return; }
        if (!entry.name.endsWith('.js')) return;
        const source = fs.readFileSync(full, 'utf8');
        if (/localIpAddresses|function detectIP/.test(source)) offenders.push(path.relative(backendDir, full));
    });
    walk(backendDir);
    assert.deepEqual(offenders, []);
});

// Nome na rede (fase 3, A21c): a linha do console conforme o estado do mDNS, e o lembrete
// do firewall passa a citar a UDP 5353 quando o nome está ligado. Os adaptadores levam a
// máscara (o responder escolhe o IP da sub-rede de quem perguntou).
test('[UC-REDE-006] console: linha do nome na rede por estado e UDP 5353 no lembrete do firewall', () => {
    networkAddresses.setInterfaceProvider(() => ({ 'Wi-Fi': [{ family: 'IPv4', address: '192.168.0.10', netmask: '255.255.254.0', internal: false }], eth9: [{ family: 'IPv4', address: '10.0.0.5', internal: false }] }));
    const adapters = networkAddresses.currentAdapters();
    assert.equal(adapters[0].netmask, '255.255.254.0');
    assert.equal(adapters[1].netmask, '255.255.255.0', 'sem máscara: /24');
    const off = networkAddresses.consoleLines({ port: 3000 });
    assert.equal(off.some(line => /Nome na rede/.test(line)), false);
    assert.ok(off.some(line => /porta TCP 3000 no Firewall do Windows\.$/.test(line)));
    const desligado = networkAddresses.consoleLines({ port: 3000, name: { estado: 'desligado', configurado: 'iclass' } });
    assert.equal(desligado.some(line => /Nome na rede|5353/.test(line)), false);

    const ativo = networkAddresses.consoleLines({ port: 3000, name: { estado: 'ativo', configurado: 'iclass', emUso: 'iclass', url: 'http://iclass.local:3000' } });
    assert.ok(ativo.some(line => /^Nome na rede: http:\/\/iclass\.local:3000 {2}\(ativo\)\. Nem todo celular reconhece o nome; o QR code com o IP funciona sempre\.$/.test(line)), ativo.join('\n'));
    assert.ok(ativo.some(line => /porta TCP 3000 no Firewall do Windows \(e a UDP 5353, do nome na rede\)/.test(line)));
    const outro = networkAddresses.consoleLines({ port: 3000, name: { estado: 'ativo', configurado: 'iclass', emUso: 'iclass-2', url: 'http://iclass-2.local:3000', conflitoCom: { nome: 'iclass', ip: '192.168.0.20' } } });
    assert.ok(outro.some(line => /iclass-2\.local:3000.*O nome iclass\.local está em uso por outro computador \(192\.168\.0\.20\)/.test(line)), outro.join('\n'));
    assert.ok(networkAddresses.consoleLines({ port: 3000, name: { estado: 'sondando', configurado: 'sala3' } }).some(line => /conferindo se sala3\.local está livre/.test(line)));
    assert.ok(networkAddresses.consoleLines({ port: 3000, name: { estado: 'conflito', configurado: 'iclass' } }).some(line => /^⚠️ Nome na rede: iclass\.local e as variações até iclass-9/.test(line)));
    const indisponivel = networkAddresses.consoleLines({ port: 3000, name: { estado: 'indisponivel', configurado: 'iclass' } });
    assert.ok(indisponivel.some(line => /^⚠️ Nome na rede indisponível neste computador \(a porta UDP 5353/.test(line)));
});
