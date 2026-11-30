// Sistema → Rede: onde o painel do professor abre (H6b, SEG-03) e se os alunos entram pela
// conexão segura (studentsHttps, H6c). Só o administrador troca settings.network, pela rota
// própria, com registro na auditoria. O POST genérico de configurações não mexe no bloco
// (PROTECTED_SETTINGS_SECTIONS), e a opção 'rede' (só pela conexão segura) é recusada
// enquanto a conexão segura não funcionar (aqui, sem o prepare do startServer).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-network-settings-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const settingsUtil = require('../../backend/utils/settings.js');
const { createAdminSession } = require('../../backend/utils/authSessions.js');
const backupUtil = require('../../backend/utils/backup.js');

const ADMIN = { email: 'adm@rede-config.local' };
const PROF = { email: 'prof@rede-config.local' };
let app;
let adminToken;
let profToken;

function seed(settings = {}) {
    db.memory.config = { ...(db.memory.config || {}), settings };
    db.memory.admins = [
        { email: ADMIN.email, name: 'Admin', role: 'admin', password: db.hashPassword('senha-adm') },
        // Professor com "Executar manutenção": passa no RBAC, mas a rota recusa.
        { email: PROF.email, name: 'Prof', role: 'professor', password: db.hashPassword('senha-prof'), assignedClasses: [], additionalPermissions: ['system.manage'] },
    ];
    db.memory.students = [];
    db.memory.sessions = {};
    db.memory.adminSessions = {};
    db.memory.auditLogs = [];
    adminToken = createAdminSession(db.memory, ADMIN.email);
    profToken = createAdminSession(db.memory, PROF.email);
}

const asAdmin = req => req.set('x-admin-session', adminToken);
const asProf = req => req.set('x-admin-session', profToken);
const networkAudits = () => (db.memory.auditLogs || []).filter(entry => entry.action === 'network_settings_changed');

test.before(async () => { await db.init(); app = createApp(); });
test.beforeEach(() => { seed(); });
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 1000));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-REDE-001] GET network-settings: padrão do banco antigo, modos e se a conexão segura existe', async () => {
    const res = await asAdmin(request(app).get('/api/admin/network-settings')).expect(200);
    assert.deepEqual(res.body, {
        adminAccess: 'rede-sem-https',
        studentsHttps: false,
        // Nome na rede (fase 3, A21c): banco antigo vale 'iclass' com o mDNS ligado; sem o
        // startServer (aqui), o responder não está ligado.
        // conflictWith repete conflitoCom com o nome do room-address (ajuste 1 da A21c).
        hostname: { configurado: 'iclass', emUso: null, estado: 'desligado', conflitoCom: null, conflictWith: null, desligadoPor: 'nao-iniciado', nameUrl: null },
        mdns: true,
        modes: ['rede-sem-https', 'local', 'rede'],
        httpsAvailable: false,
        httpsReady: false,
        httpsError: 'Conexão segura indisponível.',
        httpsUrl: null,
        thisComputer: true,
        secure: false,
    });
    // O professor com "Executar manutenção" vê a regra (o cartão mostra qual vale).
    await asProf(request(app).get('/api/admin/network-settings')).expect(200);
    await request(app).get('/api/admin/network-settings').expect(401);
});

test('[UC-REDE-001] administrador troca para "Só o computador do IClass" e a troca fica na auditoria', async () => {
    seed({ timezone: 'America/Sao_Paulo', network: { adminAccess: 'rede-sem-https', futuro: 'mantido' } });
    const res = await asAdmin(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'local' }).expect(200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.network.adminAccess, 'local');
    assert.deepEqual(db.memory.config.settings.network, { adminAccess: 'local', futuro: 'mantido' }, 'campo que esta versão não conhece fica');
    assert.equal(db.memory.config.settings.timezone, 'America/Sao_Paulo');
    const audits = networkAudits();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].category, 'system');
    assert.equal(JSON.stringify(audits[0]).includes(ADMIN.email), true, 'quem trocou fica registrado');
    assert.equal(JSON.stringify(audits[0]).includes('rede-sem-https'), true);
    assert.equal(JSON.stringify(audits[0]).includes('local'), true);
    // Mesmo valor de novo: nada muda, nada novo na auditoria.
    const again = await asAdmin(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'local' }).expect(200);
    assert.equal(again.body.unchanged, true);
    assert.equal(networkAudits().length, 1);
    // E volta para "Todos os aparelhos da rede".
    await asAdmin(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'rede-sem-https' }).expect(200);
    assert.equal(settingsUtil.networkSettings().adminAccess, 'rede-sem-https');
    assert.equal(networkAudits().length, 2);
});

test('[UC-REDE-001] "Outros aparelhos só com conexão segura" é recusado sem a conexão segura funcionando, em português claro', async () => {
    const res = await asAdmin(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'rede' });
    assert.equal(res.status, 409);
    assert.equal(res.body.success, false);
    assert.equal(res.body.field, 'adminAccess');
    assert.match(res.body.error, /precisa da conexão segura \(https\) funcionando para os outros aparelhos da rede\. Conexão segura indisponível\./);
    assert.equal(settingsUtil.networkSettings().adminAccess, 'rede-sem-https');
    assert.equal(networkAudits().length, 0);
});

test('[UC-REDE-001] valor inválido é recusado sem gravar', async () => {
    // Pedido vazio: a frase cita os quatro campos, sem apontar só o adminAccess (junção J3).
    const empty = await asAdmin(request(app).post('/api/admin/network-settings')).send({});
    assert.equal(empty.status, 400);
    assert.deepEqual(empty.body, { success: false, error: 'Diga o que mudar na rede: onde o painel do professor abre, a conexão segura dos alunos, o nome na rede ou se o nome fica ligado.' });
    for (const body of [{ adminAccess: 'todos' }, { adminAccess: 1 }, { adminAccess: null }, { adminAccess: ['local'] }, { adminAccess: { local: true } }]) {
        const res = await asAdmin(request(app).post('/api/admin/network-settings')).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.deepEqual(res.body, { success: false, error: 'Escolha onde o painel do professor pode abrir.', field: 'adminAccess' });
    }
    assert.equal(db.memory.config.settings.network, undefined);
    assert.equal(networkAudits().length, 0);
});

test('[UC-REDE-001] professor não troca a regra, nem com "Executar manutenção"', async () => {
    const res = await asProf(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'local' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'Só o administrador pode mudar as configurações de rede.');
    assert.equal(db.memory.config.settings.network, undefined);
    assert.equal(networkAudits().length, 0);
});

test('[UC-REDE-001] o POST genérico de configurações não mexe nos blocos protegidos (rede, backup, retenção)', async () => {
    // 'install' (fase 3, A1): a identidade da instalação também é protegida (contrato C5).
    // 'setup' (A20): a configuração inicial desta instalação também (contrato C5).
    assert.deepEqual([...settingsUtil.PROTECTED_SETTINGS_SECTIONS], ['backup', 'network', 'retention', 'install', 'setup']);
    const install = { id: '0f1e2d3c-4b5a-4968-8776-655443322110', criadaEm: 1763424000000 };
    const setup = { origem: 'instalacao-nova', administradorEm: 1763424000000 };
    seed({ network: { adminAccess: 'local' }, backup: { keep: 7 }, retention: { days: 30 }, install, setup });
    const res = await asAdmin(request(app).post('/api/admin/settings')).send({
        timezone: 'America/Manaus',
        network: { adminAccess: 'rede-sem-https' },
        backup: { keep: 1 },
        retention: { days: 1 },
        install: { id: 'outra', criadaEm: 1 },
        setup: { origem: 'migrada' },
    }).expect(200);
    assert.deepEqual(db.memory.config.settings.install, install, 'o POST genérico não apaga nem troca a identidade da instalação');
    assert.deepEqual(db.memory.config.settings.setup, setup, 'o POST genérico não apaga nem troca a configuração inicial');
    assert.equal(res.body.success, true);
    assert.equal(db.memory.config.settings.timezone, 'America/Manaus');
    assert.deepEqual(db.memory.config.settings.network, { adminAccess: 'local' });
    assert.deepEqual(db.memory.config.settings.backup, { keep: 7 });
    assert.deepEqual(db.memory.config.settings.retention, { days: 30 });
    // Sem bloco gravado, o POST genérico também não cria um.
    seed({});
    await asAdmin(request(app).post('/api/admin/settings')).send({ network: { adminAccess: 'local' } }).expect(200);
    assert.equal(db.memory.config.settings.network, undefined);
    assert.equal(settingsUtil.getSettings().network.adminAccess, 'rede-sem-https');
});

test('[UC-REDE-001] a regra gravada sobrevive ao reinício (vai para o banco)', async () => {
    await asAdmin(request(app).post('/api/admin/network-settings')).send({ adminAccess: 'local' }).expect(200);
    // Outro processo sobe o banco gravado (como o servidor ao ligar).
    const script = `const db = require(${JSON.stringify(require.resolve('../../backend/database.js'))});
const settingsUtil = require(${JSON.stringify(require.resolve('../../backend/utils/settings.js'))});
db.init().then(async () => { process.stdout.write('@@' + JSON.stringify(settingsUtil.networkSettings())); await db.close(); });`;
    const output = require('node:child_process').execFileSync(process.execPath, ['-e', script], { env: process.env, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(output.slice(output.indexOf('@@') + 2)), { adminAccess: 'local', studentsHttps: false, hostname: 'iclass', mdns: true });
});

// Restaurar um backup não afrouxa o acesso do painel (decisões do coordenador §7, J2):
// a regra que vale agora fica, seja qual for a do backup. Antes, um backup de antes do
// H6b (sem o bloco) abria o painel para a rede sem HTTPS em silêncio.
test('[UC-REDE-001] restaurar backup mantém o settings.network de agora', async () => {
    const backupWith = network => {
        const snapshot = backupUtil.buildDataSnapshot();
        const settings = { ...((snapshot.data.config && snapshot.data.config.settings) || {}), timezone: 'America/Recife' };
        if (network === undefined) delete settings.network; else settings.network = network;
        snapshot.data.config = { ...(snapshot.data.config || {}), settings };
        return Buffer.from(JSON.stringify(snapshot));
    };
    const restore = file => asAdmin(request(app).post('/api/admin/backup/restore'))
        .field('confirm', 'RESTAURAR')
        .attach('file', file, 'backup-rede.json');
    const cases = [
        ['backup com "Todos os aparelhos da rede" e agora "Só o computador"', { network: { adminAccess: 'local' } }, { adminAccess: 'rede-sem-https' }, 'local'],
        ['backup de antes do H6b, sem o bloco, e agora "Só o computador"', { network: { adminAccess: 'local' } }, undefined, 'local'],
        ['backup com valor desconhecido e agora "Só o computador"', { network: { adminAccess: 'local' } }, { adminAccess: 'so-hoje' }, 'local'],
        ['backup com "Só o computador" e agora "Todos os aparelhos"', { network: { adminAccess: 'rede-sem-https' } }, { adminAccess: 'local' }, 'rede-sem-https'],
        ['backup com "Outros aparelhos só com conexão segura" e agora "Só o computador"', { network: { adminAccess: 'local' } }, { adminAccess: 'rede' }, 'local'],
        // Banco de antes do H6b (sem o bloco): continua sem ele (padrão), mesmo que o backup traga um.
        ['agora sem o bloco e backup com "Só o computador"', {}, { adminAccess: 'local' }, 'rede-sem-https'],
    ];
    for (const [label, current, fromBackup, expected] of cases) {
        seed(current);
        const file = backupWith(fromBackup);
        const res = await restore(file);
        assert.equal(res.status, 200, `${label}: ${res.status} ${res.body && res.body.error}`);
        assert.equal(settingsUtil.networkSettings().adminAccess, expected, label);
        assert.equal(settingsUtil.getSettings().network.adminAccess, expected, `${label} (getSettings)`);
        assert.equal(db.memory.config.settings.timezone, 'America/Recife', `${label}: o resto das configurações vem do backup`);
        assert.equal(res.body.networkKept, true, `${label}: a tela diz que a rede foi mantida`);
        // A restauração não grava auditoria de troca de rede (não é a rota própria).
        assert.equal(networkAudits().length, 0, label);
    }
    // É um gancho de db.afterRestore (uma declaração só com sessões, senhas antigas e,
    // desde o H4a, a configuração protegida) e a regra mantida vai para o banco: o próximo
    // boot lê a mesma.
    assert.deepEqual(db.afterRestore.map(hook => hook.name), ['schemaMigrations', 'authSessions', 'legacyPasswordHashes', 'networkSettings', 'protectedConfig']);
    seed({ network: { adminAccess: 'local' } });
    await db.save();
    assert.equal((await restore(backupWith(undefined))).status, 200);
    const script = `const db = require(${JSON.stringify(require.resolve('../../backend/database.js'))});
const settingsUtil = require(${JSON.stringify(require.resolve('../../backend/utils/settings.js'))});
db.init().then(async () => { process.stdout.write('@@' + JSON.stringify(settingsUtil.networkSettings())); await db.close(); });`;
    const output = require('node:child_process').execFileSync(process.execPath, ['-e', script], { env: process.env, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(output.slice(output.indexOf('@@') + 2)), { adminAccess: 'local', studentsHttps: false, hostname: 'iclass', mdns: true });
});

// ---- Nome na rede (fase 3, A21c / P6-S8, D19): settings.network.hostname e mdns ----------
const dgram = require('node:dgram');
const mdns = require('../../backend/utils/mdnsResponder.js');
const { roomAddress } = require('../../backend/routes/adminSystem.js');

// takenBy: IP de um "outro computador" que responde por iclass.local durante a sondagem.
async function nameService({ takenBy = null } = {}) {
    const sink = dgram.createSocket('udp4');
    if (takenBy) {
        sink.on('message', (buf, rinfo) => {
            let packet;
            try { packet = mdns.parsePacket(buf); } catch (e) { return; }
            if (packet.response || !packet.questions.some(q => q.name.toLowerCase() === 'iclass.local')) return;
            sink.send(mdns.buildPacket({ flags: 0x8400, answers: [{ name: 'iclass.local', type: mdns.TYPE_A, ttl: 120, address: takenBy }] }), rinfo.port, '127.0.0.1');
        });
    }
    await new Promise(resolve => sink.bind(0, '127.0.0.1', resolve));
    await mdns.service.start({
        hostname: settingsUtil.networkSettings().hostname,
        enabled: settingsUtil.networkSettings().mdns,
        port: 0,
        interfaces: () => [{ address: '192.168.0.10', netmask: '255.255.255.0' }],
        joinMulticast: false,
        multicastAddress: '127.0.0.1',
        multicastPort: sink.address().port,
        probeIntervalMs: 10,
        announceIntervalMs: 10,
    });
    return async () => {
        await mdns.service.stop();
        mdns.service.resetForTests();
        await new Promise(resolve => sink.close(resolve));
    };
}

test('[UC-REDE-006] banco antigo sem o nome: iclass e mDNS ligado; endereço da sala sem o nome enquanto o responder não está ativo', async () => {
    seed({ network: { adminAccess: 'local' } });
    assert.deepEqual(settingsUtil.networkSettings(), { adminAccess: 'local', studentsHttps: false, hostname: 'iclass', mdns: true });
    // Nome gravado fora do formato (à mão no banco) vale o padrão; só false desliga.
    seed({ network: { hostname: 'Sala 3', mdns: 'nao' } });
    assert.deepEqual(settingsUtil.networkSettings(), { adminAccess: 'rede-sem-https', studentsHttps: false, hostname: 'iclass', mdns: true });
    const room = await asAdmin(request(app).get('/api/admin/room-address')).expect(200);
    assert.equal(room.body.nameUrl, null);
    assert.equal(room.body.hostnameInUse, null);
    assert.equal(room.body.mdnsState, 'desligado');
    assert.equal(room.body.conflictWith, null);
    const info = await asAdmin(request(app).get('/api/admin/network-info')).expect(200);
    assert.equal(info.body.hostname.configurado, 'iclass');
    assert.equal(info.body.hostname.estado, 'desligado');
    assert.equal(info.body.hostname.nameUrl, null);
});

test('[UC-REDE-006] nome fora do formato é recusado sem gravar nem auditar', async () => {
    const cases = [
        [{ hostname: 'Sala 3' }, 'hostname', /Use só letras minúsculas sem acento, números e hífen, como sala3/],
        [{ hostname: 'sala_3' }, 'hostname', /Use só letras minúsculas/],
        [{ hostname: 'salão' }, 'hostname', /Use só letras minúsculas/],
        [{ hostname: '-sala' }, 'hostname', /Use só letras minúsculas/],
        [{ hostname: '' }, 'hostname', /Use só letras minúsculas/],
        [{ hostname: 'a'.repeat(33) }, 'hostname', /até 32 caracteres/],
        [{ hostname: 'localhost' }, 'hostname', /"localhost" é reservado/],
        [{ hostname: 'LocalHost.local' }, 'hostname', /"localhost" é reservado/],
        [{ hostname: 3 }, 'hostname', /nome na rede/],
        [{ hostname: 'x'.repeat(81) }, 'hostname', /nome na rede/],
        [{ mdns: 'sim' }, 'mdns', /anunciar o nome na rede/],
        [{ mdns: null }, 'mdns', /anunciar o nome na rede/],
    ];
    for (const [body, field, pattern] of cases) {
        const res = await asAdmin(request(app).post('/api/admin/network-settings')).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.equal(res.body.field, field, JSON.stringify(body));
        assert.match(res.body.error, pattern, JSON.stringify(body));
    }
    assert.equal(db.memory.config.settings.network, undefined);
    assert.equal(networkAudits().length, 0);
    // O professor não troca o nome, nem com "Executar manutenção".
    const prof = await asProf(request(app).post('/api/admin/network-settings')).send({ hostname: 'sala3' });
    assert.equal(prof.status, 403);
    assert.equal(db.memory.config.settings.network, undefined);
});

test('[UC-REDE-006] administrador troca o nome: grava, audita antes e depois, reinicia o responder e o endereço da sala mostra o nome só quando ativo', async () => {
    seed({ network: { adminAccess: 'local', futuro: 'mantido' } });
    const stop = await nameService();
    try {
        const first = await asAdmin(request(app).get('/api/admin/room-address')).expect(200);
        assert.equal(first.body.mdnsState, 'ativo');
        assert.equal(first.body.hostnameInUse, 'iclass');
        assert.equal(first.body.nameUrl, `http://iclass.local:${first.body.port}`);
        // O QR continua com o IP (contrato C8 do P6): o nome é só o "ou digite".
        assert.equal(first.body.qr === null || !/\.local/.test(first.body.studentUrl || ''), true);

        const res = await asAdmin(request(app).post('/api/admin/network-settings')).send({ hostname: ' Sala3.local ' }).expect(200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.network.hostname.configurado, 'sala3');
        assert.equal(res.body.network.hostname.estado, 'ativo', 'a resposta espera a sondagem');
        assert.equal(res.body.network.hostname.emUso, 'sala3');
        assert.equal(res.body.network.mdns, true);
        assert.deepEqual(db.memory.config.settings.network, { adminAccess: 'local', futuro: 'mantido', hostname: 'sala3' });
        const audits = networkAudits();
        assert.equal(audits.length, 1);
        assert.equal(audits[0].field, 'hostname');
        assert.deepEqual(audits[0].before, { hostname: 'iclass' });
        assert.deepEqual(audits[0].after, { hostname: 'sala3' });
        assert.equal(mdns.service.status().emUso, 'sala3', 'responder reiniciado com o nome novo');

        const room = await asAdmin(request(app).get('/api/admin/room-address')).expect(200);
        assert.equal(room.body.nameUrl, `http://sala3.local:${room.body.port}`);
        assert.equal(room.body.hostnameInUse, 'sala3');
        const info = await asAdmin(request(app).get('/api/admin/network-info')).expect(200);
        assert.equal(info.body.hostname.emUso, 'sala3');
        assert.equal(info.body.hostname.nameUrl, `http://sala3.local:${info.body.port}`);
        // network-info traz os mesmos campos do room-address no nível de cima (contrato da
        // rota no P6; antes só o objeto hostname, com as chaves em português).
        assert.equal(info.body.nameUrl, `http://sala3.local:${info.body.port}`);
        assert.equal(info.body.hostnameInUse, 'sala3');
        assert.equal(info.body.mdnsState, 'ativo');
        assert.equal(info.body.conflictWith, null);
        assert.equal(info.body.hostname.conflictWith, null);
        // roomAddress() fora do router (o certificado, B16/B17, contrato C8 do P6): o
        // mesmo nome e estado do room-address, com o QR continuando no IP.
        const direct = roomAddress({}, { port: 4321 });
        assert.equal(direct.nameUrl, 'http://sala3.local:4321');
        assert.equal(direct.hostnameInUse, 'sala3');
        assert.equal(direct.mdnsState, 'ativo');
        assert.equal(direct.conflictWith, null);
        assert.equal(direct.port, 4321);
        assert.ok(!/\.local/.test(direct.studentUrl || ''), 'studentUrl (o QR) continua com o IP');

        // Mesmo nome de novo: nada muda.
        const again = await asAdmin(request(app).post('/api/admin/network-settings')).send({ hostname: 'sala3' }).expect(200);
        assert.equal(again.body.unchanged, true);
        assert.equal(networkAudits().length, 1);

        // Desligar o anúncio: o endereço da sala deixa de mostrar o nome.
        const off = await asAdmin(request(app).post('/api/admin/network-settings')).send({ mdns: false }).expect(200);
        assert.equal(off.body.network.mdns, false);
        assert.equal(off.body.network.hostname.estado, 'desligado');
        assert.equal(off.body.network.hostname.desligadoPor, 'configuracao');
        assert.equal(db.memory.config.settings.network.mdns, false);
        assert.equal(networkAudits()[1].field, 'mdns');
        const roomOff = await asAdmin(request(app).get('/api/admin/room-address')).expect(200);
        assert.equal(roomOff.body.nameUrl, null);
        assert.equal(roomOff.body.mdnsState, 'desligado');
        const infoOff = await asAdmin(request(app).get('/api/admin/network-info')).expect(200);
        assert.equal(infoOff.body.nameUrl, null);
        assert.equal(infoOff.body.hostnameInUse, null);
        assert.equal(infoOff.body.mdnsState, 'desligado');
        const directOff = roomAddress({}, { port: 4321 });
        assert.equal(directOff.nameUrl, null);
        assert.equal(directOff.mdnsState, 'desligado');

        // Ligar de novo volta ao nome gravado.
        const on = await asAdmin(request(app).post('/api/admin/network-settings')).send({ mdns: true }).expect(200);
        assert.equal(on.body.network.hostname.emUso, 'sala3');
    } finally {
        await stop();
    }
});

test('[UC-REDE-006] nome em uso por outro computador: room-address, network-info e roomAddress() trazem o nome usado e com quem conflitou', async () => {
    seed({ network: { adminAccess: 'local' } });
    const stop = await nameService({ takenBy: '192.168.0.99' });
    try {
        const expected = { nome: 'iclass', ip: '192.168.0.99' };
        const room = await asAdmin(request(app).get('/api/admin/room-address')).expect(200);
        assert.equal(room.body.mdnsState, 'ativo');
        assert.equal(room.body.hostnameInUse, 'iclass-2');
        assert.equal(room.body.nameUrl, `http://iclass-2.local:${room.body.port}`);
        assert.deepEqual(room.body.conflictWith, expected);
        const info = await asAdmin(request(app).get('/api/admin/network-info')).expect(200);
        assert.equal(info.body.hostnameInUse, 'iclass-2');
        assert.deepEqual(info.body.conflictWith, expected);
        assert.deepEqual(info.body.hostname.conflictWith, expected);
        assert.deepEqual(info.body.hostname.conflitoCom, expected);
        const settings = await asAdmin(request(app).get('/api/admin/network-settings')).expect(200);
        assert.deepEqual(settings.body.hostname.conflictWith, expected);
        const direct = roomAddress({}, { port: 4321 });
        assert.equal(direct.nameUrl, 'http://iclass-2.local:4321');
        assert.deepEqual(direct.conflictWith, expected);
    } finally {
        await stop();
    }
});

test('[UC-REDE-006] restaurar backup mantém o nome na rede de agora', async () => {
    seed({ network: { adminAccess: 'rede-sem-https', hostname: 'sala3', mdns: false } });
    const snapshot = backupUtil.buildDataSnapshot();
    snapshot.data.config = { ...(snapshot.data.config || {}), settings: { ...((snapshot.data.config && snapshot.data.config.settings) || {}), network: { hostname: 'outra-escola', mdns: true } } };
    const res = await asAdmin(request(app).post('/api/admin/backup/restore'))
        .field('confirm', 'RESTAURAR')
        .attach('file', Buffer.from(JSON.stringify(snapshot)), 'backup-nome.json');
    assert.equal(res.status, 200, res.body && res.body.error);
    assert.equal(settingsUtil.networkSettings().hostname, 'sala3');
    assert.equal(settingsUtil.networkSettings().mdns, false);
});
