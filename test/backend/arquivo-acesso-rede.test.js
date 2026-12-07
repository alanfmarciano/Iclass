// Política de rede e o cookie de professor dos arquivos (trilha N, N4a). Com os links de
// arquivo sem a sessão na URL (utils/fileAccessToken.js), o arquivo de /uploads ou /imagens
// chega com o cookie iclass_arq_prof em vez do ?access=<sessão do professor>. Antes, a
// política de rede (utils/networkPolicy.js, isInstructorRequest) só reconhecia o pedido de
// professor pelo cabeçalho, pelo ?access= e pelo x-session-token: o mesmo arquivo pedido
// com o cookie passaria por fora da regra do painel ('local', 'rede' e a conexão segura do
// modo servidor) quando o N4b ligar a leitura do cookie no server.js.
//
// [UC-ARQUIVO-004] o cookie de professor que abre e cuja sessão passa no mesmo
//   checkAdminSessionToken conta como pedido de professor (só em /uploads e /imagens, e não
//   com ?vista=previa); o do aluno, o da prévia, o vencido, o de outro processo, o da
//   sessão encerrada e dois de professor com sessões diferentes (plantado) não contam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const request = require('supertest');

const PUBLIC = 'https://iclass.escola.com.br';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-arquivo-acesso-rede-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
delete process.env.TEST_MODE;
delete process.env.ICLASS_MODO;
delete process.env.ICLASS_URL_PUBLICA;
delete process.env.ICLASS_HOST;

const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const serverMode = require('../../backend/utils/serverMode.js');
const { createApp } = require('../../backend/server.js');
const { createAdminSession, createStudentSession, revokeAdminSession } = require('../../backend/utils/authSessions.js');
const { LOCAL_ONLY_MESSAGE, SERVER_HTTPS_REQUIRED_MESSAGE, isInstructorRequest } = require('../../backend/utils/networkPolicy.js');
const { FILE_ACCESS_TTL_MS, sealFileAccess } = require('../../backend/utils/fileAccessToken.js');

const ADMIN = 'adm@arquivo-rede.local';
const ANA = 'ana@arquivo-rede.local';
let remoteApp;

function seed(network) {
    db.memory.config = { ...(db.memory.config || {}), settings: network === undefined ? {} : { network } };
    db.memory.admins = [{ email: ADMIN, name: 'Admin', role: 'admin', password: db.hashPassword('Senha-adm-2026') }];
    db.memory.students = [{ name: 'Ana', email: ANA, status: 'Ativo', password: db.hashPassword('Senha-ana-2026'), classes: [] }];
    db.memory.sessions = {};
    db.memory.adminSessions = {};
    db.memory.classes = [];
    db.memory.courses = [];
    db.memory.loginLogs = [];
    db.memory.auditLogs = [];
}

function fakeReq({ method = 'GET', url = '/', headers = {}, query = {} } = {}) {
    return { method, path: url.split('?')[0], originalUrl: url, url, headers, query, socket: { remoteAddress: '192.168.0.20', encrypted: false } };
}

function cookieOf(name, value) {
    return { cookie: `outro=1; ${name}=${value}` };
}

async function withServerMode(fn) {
    process.env.ICLASS_MODO = 'servidor';
    process.env.ICLASS_URL_PUBLICA = PUBLIC;
    serverMode.resetForTests();
    try {
        return await fn();
    } finally {
        delete process.env.ICLASS_MODO;
        delete process.env.ICLASS_URL_PUBLICA;
        serverMode.resetForTests();
    }
}

test.before(async () => {
    serverMode.resetForTests();
    await db.init();
    remoteApp = createApp({ isThisComputer: () => false });
    fs.mkdirSync(runtimePaths.UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, 'material-arquivo.pdf'), '%PDF-1.4 teste');
});
test.beforeEach(() => {
    serverMode.resetForTests();
    seed();
});
test.after(async () => {
    serverMode.resetForTests();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-ARQUIVO-004] isInstructorRequest conta o cookie de professor válido nos arquivos; o do aluno, o da prévia, o vencido, o de outro processo e o encerrado não', () => {
    const now = Date.now();
    const adminToken = createAdminSession(db.memory, ADMIN, { now });
    const anaToken = createStudentSession(db.memory, ANA, { now });
    const prof = sealFileAccess(adminToken, { tipo: 'professor', agora: now });

    const yes = [
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/imagens/fecop/cap1/figura.png', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/UPLOADS/material-arquivo.pdf?preview=1', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ method: 'HEAD', url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', prof) }),
    ];
    yes.forEach((req, index) => assert.equal(isInstructorRequest(req), true, `caso ${index}: ${req.originalUrl}`));

    // Token de outro processo (o IClass reiniciado) com a mesma sessão.
    const child = spawnSync(process.execPath, ['-e', [
        `const f = require(${JSON.stringify(path.join(__dirname, '..', '..', 'backend', 'utils', 'fileAccessToken.js'))});`,
        `process.stdout.write(f.sealFileAccess(${JSON.stringify(adminToken)}, { tipo: 'professor', agora: ${now} }));`,
    ].join('\n')], { encoding: 'utf8', timeout: 30000, env: { ...process.env, ICLASS_MODO: '' } });
    assert.equal(child.status, 0, child.stderr);
    const otherProcess = child.stdout;

    const no = [
        // Fora de /uploads e /imagens, o cookie não conta (o navegador nem o manda para lá).
        fakeReq({ url: '/api/student/sync', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/pagina-web/t/index.html', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/login', headers: cookieOf('iclass_arq_prof', prof) }),
        // Com ?vista=previa, a entrega usa só o cookie da prévia (como o ?access= da prévia hoje).
        fakeReq({ url: '/imagens/a.png?vista=previa', headers: cookieOf('iclass_arq_prof', prof), query: { vista: 'previa' } }),
        // Cookie de aluno (mesmo com a sessão do aluno) e o do aluno trocado de nome.
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_aluno', sealFileAccess(anaToken, { tipo: 'aluno', agora: now })) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', sealFileAccess(anaToken, { tipo: 'aluno', agora: now })) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', sealFileAccess(anaToken, { tipo: 'professor', agora: now })) }),
        // Prévia com a sessão do professor dentro: o tipo é 'previa', não conta.
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_previa', sealFileAccess(adminToken, { tipo: 'previa', agora: now })) }),
        // Vencido, de outro processo, adulterado, outro nome e lixo.
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', sealFileAccess(adminToken, { tipo: 'professor', agora: now - FILE_ACCESS_TTL_MS })) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', otherProcess) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof', `${prof.slice(0, -2)}AA`) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: cookieOf('iclass_arq_prof_copia', prof) }),
        // Barra invertida, barra codificada ou caractere de controle no caminho: a entrega
        // também não usa o cookie ali (a mesma fileAccessCredentials), então não conta.
        fakeReq({ url: '/imagens/fecop/..%5c..%5cuploads%5cbackup.zip', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/imagens/fecop/a%2f..%2f..%2fx.png', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/uploads/a%00.pdf', headers: cookieOf('iclass_arq_prof', prof) }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: { cookie: 'iclass_arq_prof=__proto__; iclass_arq_prof=' } }),
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: { cookie: `${'x=1; '.repeat(5000)}iclass_arq_prof=${prof}` } }),
        // Cookie plantado: dois cookies de professor que abrem com sessões diferentes (o
        // navegador de verdade manda um), como a entrega, não contam nenhum.
        fakeReq({ url: '/uploads/material-arquivo.pdf', headers: { cookie: `iclass_arq_prof=${sealFileAccess(createAdminSession(db.memory, ADMIN, { now }), { tipo: 'professor', agora: now })}; iclass_arq_prof=${prof}` } }),
        // Sair do professor passa sempre (mesmo com o cookie).
        fakeReq({ method: 'POST', url: '/api/session/logout', headers: cookieOf('iclass_arq_prof', prof) }),
    ];
    no.forEach((req, index) => assert.equal(isInstructorRequest(req), false, `caso ${index}: ${req.originalUrl}`));

    // Sessão encerrada (Sair): o mesmo cookie deixa de contar.
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now });
    assert.equal(isInstructorRequest(yes[0]), false);
});

test('[UC-ARQUIVO-004] modo local, "só o computador do IClass": arquivo pedido de outro aparelho com o cookie de professor recebe o 403 local-only', async () => {
    seed({ adminAccess: 'local' });
    const now = Date.now();
    const adminToken = createAdminSession(db.memory, ADMIN, { now });
    const anaToken = createStudentSession(db.memory, ANA, { now });
    const prof = sealFileAccess(adminToken, { tipo: 'professor', agora: now });
    const blocked = await request(remoteApp).get('/uploads/material-arquivo.pdf').set('Cookie', `iclass_arq_prof=${prof}`);
    assert.equal(blocked.status, 403);
    assert.deepEqual(blocked.body, { error: LOCAL_ONLY_MESSAGE, adminAccess: 'local-only', httpsUrl: null });
    // O do aluno passa pela política (a entrega decide; o cookie só é lido no N4b).
    const student = await request(remoteApp).get('/uploads/material-arquivo.pdf').set('Cookie', `iclass_arq_aluno=${sealFileAccess(anaToken, { tipo: 'aluno', agora: now })}`);
    assert.notEqual(student.body.adminAccess, 'local-only');
    // Com a sessão encerrada, o cookie não é mais de professor.
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now });
    const after = await request(remoteApp).get('/uploads/material-arquivo.pdf').set('Cookie', `iclass_arq_prof=${prof}`);
    assert.notEqual(after.body.adminAccess, 'local-only');
    // Regra padrão (rede sem https): o professor com cookie passa, como com o ?access= de hoje.
    seed();
    const open = createAdminSession(db.memory, ADMIN, { now });
    const passes = await request(remoteApp).get('/uploads/material-arquivo.pdf').set('Cookie', `iclass_arq_prof=${sealFileAccess(open, { tipo: 'professor', agora: now })}`);
    assert.notEqual(passes.status, 403);
});

test('[UC-ARQUIVO-004] modo servidor: arquivo com o cookie de professor por http recebe o 403 https-required com o endereço público; pela conexão segura passa', async () => {
    await withServerMode(async () => {
        const app = createApp();
        assert.equal(serverMode.applyToApp(app), true);
        const now = Date.now();
        const adminToken = createAdminSession(db.memory, ADMIN, { now });
        const prof = sealFileAccess(adminToken, { tipo: 'professor', agora: now });
        const plain = await request(app).get('/uploads/material-arquivo.pdf').set('Cookie', `iclass_arq_prof=${prof}`);
        assert.equal(plain.status, 403);
        assert.deepEqual(plain.body, { error: SERVER_HTTPS_REQUIRED_MESSAGE, adminAccess: 'https-required', httpsUrl: PUBLIC });
        const viaProxyHttp = await request(app).get('/imagens/fecop/figura.png').set('x-forwarded-proto', 'http').set('Cookie', `iclass_arq_prof=${prof}`);
        assert.equal(viaProxyHttp.status, 403);
        assert.equal(viaProxyHttp.body.adminAccess, 'https-required');
        const secure = await request(app).get('/uploads/material-arquivo.pdf').set('x-forwarded-proto', 'https').set('Cookie', `iclass_arq_prof=${prof}`);
        assert.notEqual(secure.body.adminAccess, 'https-required', 'pela conexão segura, a política deixa passar');
        // Sem cookie de professor, o arquivo por http segue para a entrega (que decide).
        const anonymous = await request(app).get('/uploads/material-arquivo.pdf');
        assert.notEqual(anonymous.body.adminAccess, 'https-required');
    });
});
