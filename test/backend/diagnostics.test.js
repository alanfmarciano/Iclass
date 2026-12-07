// Pacote de diagnóstico e resumo para o suporte (fase 4, D3 = G6-S3; OPS-11, OPS-22, ENG-19;
// contrato C-G6-2):
// - GET /api/admin/system/diagnostics: ZIP com resumo.json, resumo.txt (UTF-8 com BOM) e os
//   fins do crash.log, do crash.log.1, do servidor.log e dos pedidos de hoje e de ontem, só
//   para o administrador pleno, 1 por minuto por conta (429 com Retry-After), auditoria
//   diagnostics_exported; nada de senha, hash, token, segredo nem e-mail ou IP sem máscara;
// - GET /api/admin/system/diagnostics/summary: o texto para colar no WhatsApp e o resumo, sem
//   auditoria;
// - utils/diagnostics.js e utils/diagnosticsMask.js: máscaras (lineares, também a pasta do
//   aluno), lista permitida das configurações, rotas mais lentas do dia e o resumo com o
//   servidor desligado (o launcher, D6) sem carregar o banco;
// - ajuste 1 do D3: HEAD do ZIP (405, sem gastar a vez nem gravar auditoria), a conta com
//   system.manage que não é o administrador (403 da rota), a pasta do aluno nos registros e o
//   pacote com linhas enormes sem travar o servidor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const request = require('supertest');
const AdmZip = require('adm-zip');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-diagnostico-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createAdminSession, createStudentSession, hashSessionToken } = require('../../backend/utils/authSessions.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const requestLog = require('../../backend/utils/requestLog.js');
const diagnostics = require('../../backend/utils/diagnostics.js');
const { version: APP_VERSION } = require('../../package.json');

const ADMIN = 'adm@diagnostico.local';
const ADMIN2 = 'adm2@diagnostico.local';
const PROF = 'prof@diagnostico.local';
const PROF_SYSTEM = 'prof.sistema@diagnostico.local';
const SECRETARIA = 'secretaria@diagnostico.local';
const STUDENT = 'aluna.segredo@escola.local';
const STUDENT_IP = '192.168.0.57';
const STUDENT_IPV6 = 'fe80::1a2b:3c4d:5e6f:7081';
const MAINTENANCE_SECRET = 'TEXTO-LIVRE-DA-MANUTENCAO';
// A pasta do aluno em data/alunos (storage.js: '<matrícula> - <nome>') e um atestado dentro.
const FOLDER_MATRICULA = '2024009911';
const FOLDER_NAME = 'Natália Souza Pereira';
const STUDENT_FOLDER = `${FOLDER_MATRICULA} - ${FOLDER_NAME}`;
const ATESTADO = 'Atestado CID J11 Natalia.pdf';
const ENTRIES = ['resumo.json', 'resumo.txt', 'crash-log.txt', 'crash-log-anterior.txt', 'servidor-log.txt', 'pedidos-hoje.txt', 'pedidos-ontem.txt'];
const EMAIL = /[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+/g;

let app;
let tokens;
let studentTokenHash;

const logsDir = () => path.join(tempRoot, 'logs');
const todayLog = (now = new Date()) => path.join(logsDir(), requestLog.fileNameFor(requestLog.dayKey(now)));

function zipBody(req) {
    return req.buffer(true).parse((res, callback) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
}

function unzip(buffer) {
    const zip = new AdmZip(buffer);
    const out = {};
    zip.getEntries().forEach(entry => { out[entry.entryName] = entry.getData(); });
    return out;
}

function tsvLine({ at = new Date(), id = 'abcd1234', method = 'GET', pathName = '/api/student/sync', status = 200, ms = 12, ip = STUDENT_IP, role = 'aluno', email = STUDENT }) {
    return [requestLog.localIso(at), id, method, pathName, String(status), String(ms), ip, role, email].join('\t') + '\n';
}

function seedAccounts() {
    db.memory.admins = [
        { email: ADMIN, name: 'Admin', role: 'admin', password: db.hashPassword('senha-adm') },
        { email: ADMIN2, name: 'Admin 2', role: 'admin', password: db.hashPassword('senha-adm') },
        { email: PROF, name: 'Prof', role: 'professor', password: db.hashPassword('senha-prof'), assignedClasses: [], additionalPermissions: ['page.system'] },
        // Professor com system.manage concedido: passa o guarda, e a rota confere o administrador.
        { email: PROF_SYSTEM, name: 'Prof Sistema', role: 'professor', password: db.hashPassword('senha-prof'), assignedClasses: [], additionalPermissions: ['page.system', 'system.manage'] },
        { email: SECRETARIA, name: 'Secretaria', role: 'secretaria', password: db.hashPassword('senha-sec'), assignedSchoolIds: [] },
    ];
    db.memory.adminSessions = {};
    db.memory.sessions = {};
    tokens = {
        admin: createAdminSession(db.memory, ADMIN),
        admin2: createAdminSession(db.memory, ADMIN2),
        prof: createAdminSession(db.memory, PROF),
        profSystem: createAdminSession(db.memory, PROF_SYSTEM),
        secretaria: createAdminSession(db.memory, SECRETARIA),
    };
    if (!(db.memory.students || []).some(student => student.email === STUDENT)) {
        db.memory.students = [...(db.memory.students || []), { email: STUDENT, name: 'Aluna Segredo da Silva', studentClass: 'T1', password: db.hashPassword('senha-aluna') }];
    }
    studentTokenHash = hashSessionToken(createStudentSession(db.memory, STUDENT, { ip: STUDENT_IP }));
    // Configurações fora da lista permitida: o texto da manutenção e quem revisou a retenção.
    db.memory.config.settings = {
        ...(db.memory.config.settings || {}),
        maintenance: { enabled: false, message: MAINTENANCE_SECRET },
        retention: { ...((db.memory.config.settings || {}).retention || {}), reviewedBy: STUDENT },
    };
}

// Registros com o que nunca pode sair sem máscara: e-mail, IP (v4 e v6), hash de senha e o
// hash de um token.
function seedLogs() {
    fs.mkdirSync(logsDir(), { recursive: true });
    const secret = db.memory.config.examAnswerSecret;
    fs.writeFileSync(path.join(tempRoot, 'crash.log'), `\n[2026-12-07T10:00:00.000Z] route-error a1b2c3d4 POST /api/student/x (aluno ${STUDENT})\n`
        + `Error: falha ao gravar ${STUDENT} vindo de ${STUDENT_IP} e ${STUDENT_IPV6}\n    at ${studentTokenHash}\n    hash scrypt$abc$def\n    segredo ${secret}\n`);
    fs.writeFileSync(path.join(tempRoot, 'crash.log.1'), `\n[2026-12-06T10:00:00.000Z] uncaught\nError: antes ${STUDENT}\n`);
    fs.writeFileSync(path.join(logsDir(), 'servidor.log'), `2026-12-07 10:00:00 Servidor ligado. Aluno ${STUDENT} entrou de ${STUDENT_IP}\n`);
    const now = new Date();
    fs.writeFileSync(todayLog(now), `# cabeçalho\n${tsvLine({})}${tsvLine({ ip: STUDENT_IPV6, pathName: '/api/public/certificates/ABCD-1234-XYZ' })}`);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    fs.writeFileSync(todayLog(yesterday), tsvLine({ at: yesterday }));
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(async () => {
    seedAccounts();
    rateLimit.resetForTests();
    // O registro de pedidos deste processo grava no mesmo arquivo do dia: esvazia a fila antes
    // de reescrever os arquivos.
    await requestLog.flush();
    seedLogs();
});
test.after(async () => {
    await db.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-SUPORTE-102] o administrador baixa o ZIP com o resumo e os fins dos registros', async () => {
    const res = await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
    assert.match(res.headers['content-type'], /^application\/zip/);
    assert.equal(res.headers['cache-control'], 'no-store');
    const install = db.memory.config.settings.install;
    const code = install.id.split('-')[0].toUpperCase();
    assert.match(res.headers['content-disposition'], new RegExp(`^attachment; filename="diagnostico-iclass-${code}-\\d{8}-\\d{4}\\.zip"$`));
    const files = unzip(res.body);
    assert.deepEqual(Object.keys(files).sort(), ENTRIES.slice().sort());
    // resumo.txt com BOM (Bloco de Notas) e linhas com CRLF.
    assert.deepEqual([...files['resumo.txt'].subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const text = files['resumo.txt'].toString('utf8');
    assert.match(text, /\r\n/);
    assert.match(text, new RegExp(`Instalação: ${code}`));
    assert.match(text, new RegExp(`Versão: ${APP_VERSION.replace(/\./g, '\\.')}`));
    assert.match(text, /Último backup: /);
    assert.match(text, /Rotas mais lentas hoje/);
    assert.match(text, /Arquivos neste pacote:/);
    const resumo = JSON.parse(files['resumo.json'].toString('utf8'));
    assert.equal(resumo.tipo, 'iclass-diagnostico');
    assert.equal(resumo.servidorLigado, true);
    assert.equal(resumo.instalacao.codigo, code);
    assert.equal(resumo.instalacao.id, install.id);
    assert.equal(resumo.versao.app, APP_VERSION);
    assert.equal(resumo.versao.node, process.version);
    assert.equal(resumo.servidor.ligado, true);
    assert.ok(resumo.banco && resumo.banco.gravacao, 'bloco do banco');
    assert.ok(resumo.backup, 'bloco do backup');
    assert.equal(typeof resumo.provas.emAndamento, 'number');
    // Contagens só em número, e a coleção dos alunos está lá (genérico, storageStatus().rows).
    assert.ok(Object.keys(resumo.contagens).includes('students'));
    Object.entries(resumo.contagens).forEach(([name, count]) => assert.equal(typeof count, 'number', name));
    // Configurações só da lista permitida.
    Object.keys(resumo.configuracoes).forEach(key => assert.ok(diagnostics.DIAGNOSTIC_SETTINGS_ALLOWLIST.includes(key), key));
    assert.equal(resumo.configuracoes['session.idleMinutes'], 60);
    // A lista dos arquivos diz o que existe e o tamanho de cada um.
    assert.deepEqual(resumo.arquivos.map(item => item.nome), ENTRIES.slice(2));
    assert.ok(resumo.arquivos.every(item => item.existe), JSON.stringify(resumo.arquivos));
    assert.match(files['crash-log.txt'].toString('utf8'), /^# IClass: crash\.log \(falhas do servidor\), inteiro\./);
});

test('[UC-SUPORTE-102] nada de senha, hash, token, segredo, texto livre, e-mail ou IP sem máscara no ZIP', async () => {
    const res = await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
    const files = unzip(res.body);
    const secret = db.memory.config.examAnswerSecret;
    assert.ok(typeof secret === 'string' && secret.length >= 32, 'o banco tem o segredo das alternativas');
    const adminHash = db.memory.admins[0].password;
    for (const [name, data] of Object.entries(files)) {
        const content = data.toString('utf8');
        for (const forbidden of ['scrypt$', adminHash, studentTokenHash, secret, STUDENT_IP, STUDENT_IPV6, '1a2b:3c4d', MAINTENANCE_SECRET, 'ABCD-1234-XYZ', 'Aluna Segredo']) {
            assert.equal(content.includes(forbidden), false, `${name} tem ${forbidden}`);
        }
        assert.deepEqual(content.match(EMAIL) || [], [], `${name} tem e-mail sem máscara`);
    }
    const pedidos = files['pedidos-hoje.txt'].toString('utf8');
    assert.match(pedidos, /\t192\.168\.0\.x\t/);
    assert.match(pedidos, /\tfe80:0:0:0::x\t/);
    assert.match(pedidos, /\t\[e-mail\]\n/);
    assert.match(pedidos, /\/api\/public\/certificates\/\[código\]/);
    assert.match(files['crash-log.txt'].toString('utf8'), /\[hash\]/);
});

test('[UC-SUPORTE-102] a pasta do aluno (matrícula, nome e o atestado) não sai no ZIP nem no resumo, com o servidor ligado ou desligado', async () => {
    // Erro de arquivo na pasta do aluno (EEXIST aqui; no Windows, EPERM ou EBUSY do antivírus):
    // o caminho vai para o crash.log (a "Última falha" é este bloco), para o servidor.log e
    // para a falha do backup.
    const posixFolder = path.join(tempRoot, 'alunos', STUDENT_FOLDER);
    const windowsFile = `C:\\IClass\\dados\\alunos\\${STUDENT_FOLDER}\\atestados\\2026-12-07_${ATESTADO}`;
    const now = new Date();
    fs.writeFileSync(path.join(tempRoot, 'crash.log'), `\n[${now.toISOString()}] route-error a1b2c3d4 POST /api/admin/attendance/justification-upload (admin [e-mail])\n`
        + `Error: EEXIST: file already exists, mkdir '${posixFolder}'\n    at Object.mkdirSync (node:fs:1372:26)\n`);
    fs.writeFileSync(path.join(tempRoot, 'crash.log.1'), `\n[2026-12-06T10:00:00.000Z] route-error b2c3d4e5 POST /api/admin/attendance/justification-upload (admin [e-mail])\n`
        + `Error: EPERM: operation not permitted, rename 'C:\\IClass\\dados\\.recebendo\\x1' -> '${windowsFile}'\n`);
    fs.writeFileSync(path.join(logsDir(), 'servidor.log'), `🛑 erro interno a1b2c3d4 POST /api/admin/attendance/justification-upload: EEXIST: file already exists, mkdir '${posixFolder}'\n`
        + `movido para ${path.join(tempRoot, 'lixeira', `k9x2__${ATESTADO}`)}\n`);
    const stateFile = path.join(tempRoot, 'backups', 'estado.json');
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ ultimaFalha: { em: now.toISOString(), etapa: 'copiar', alvo: 'local', mensagem: `EBUSY: resource busy or locked, open '${windowsFile}'`, origem: 'automatico' } }));
    const forbidden = [FOLDER_NAME, 'Natália', 'Souza Pereira', FOLDER_MATRICULA, 'Atestado CID', 'J11'];
    const assertClean = (name, content) => forbidden.forEach(word => assert.equal(content.includes(word), false, `${name} tem ${word}`));
    try {
        const summary = await request(app).get('/api/admin/system/diagnostics/summary').set('x-admin-session', tokens.admin).expect(200);
        assertClean('texto do resumo', summary.body.texto);
        assertClean('resumo', JSON.stringify(summary.body.resumo));
        assert.match(summary.body.texto, /Última falha registrada: .*mkdir '.*alunos\/\[pasta do aluno\]'/);
        assert.match(summary.body.texto, /Falha do backup: .*alunos\\\[pasta do aluno\]'/);
        const res = await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
        const files = unzip(res.body);
        Object.entries(files).forEach(([name, data]) => assertClean(name, data.toString('utf8')));
        assert.match(files['crash-log.txt'].toString('utf8'), /mkdir '.*\/alunos\/\[pasta do aluno\]'/);
        assert.match(files['crash-log-anterior.txt'].toString('utf8'), /-> 'C:\\IClass\\dados\\alunos\\\[pasta do aluno\]'/);
        assert.match(files['servidor-log.txt'].toString('utf8'), /lixeira\/\[item da lixeira\]/);
        const resumo = JSON.parse(files['resumo.json'].toString('utf8'));
        assert.match(resumo.servidor.ultimaFalha.summary, /alunos\/\[pasta do aluno\]/);
        assert.match(files['resumo.txt'].toString('utf8'), /as pastas dos alunos como \[pasta do aluno\]/);
        // Servidor desligado (o launcher, D6): a mesma máscara.
        const pacote = await diagnostics.buildPackage({ live: null, dataDir: tempRoot });
        pacote.entradas.forEach(entry => assertClean(`${entry.name} (desligado)`, entry.content));
        assert.match(pacote.resumo.servidor.ultimaFalha.summary, /alunos\/\[pasta do aluno\]/);
    } finally {
        fs.rmSync(stateFile, { force: true });
    }
});

test('[UC-SUPORTE-102] professor, secretaria e quem não entrou não baixam nem leem o resumo', async () => {
    const before = (db.memory.auditLogs || []).filter(entry => entry.action === 'diagnostics_exported').length;
    for (const token of [tokens.prof, tokens.secretaria]) {
        await request(app).get('/api/admin/system/diagnostics').set('x-admin-session', token).expect(403);
        await request(app).get('/api/admin/system/diagnostics/summary').set('x-admin-session', token).expect(403);
    }
    await request(app).get('/api/admin/system/diagnostics').expect(401);
    await request(app).get('/api/admin/system/diagnostics/summary').expect(401);
    assert.equal((db.memory.auditLogs || []).filter(entry => entry.action === 'diagnostics_exported').length, before);
});

test('[UC-SUPORTE-102] professor com system.manage concedido passa o guarda, mas a rota só atende o administrador pleno', async () => {
    const before = (db.memory.auditLogs || []).length;
    for (const url of ['/api/admin/system/diagnostics', '/api/admin/system/diagnostics/summary']) {
        const res = await request(app).get(url).set('x-admin-session', tokens.profSystem).expect(403);
        assert.equal(res.body.error, 'Só o administrador pode gerar o diagnóstico para o suporte.', url);
        assert.equal(res.headers['content-disposition'], undefined, url);
    }
    // Nem auditoria nem a vez do minuto gasta.
    assert.equal(db.memory.auditLogs.length, before);
    await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
});

test('[UC-SUPORTE-102] um ZIP por minuto por conta (429 com Retry-After), com auditoria diagnostics_exported', async () => {
    const before = (db.memory.auditLogs || []).filter(entry => entry.action === 'diagnostics_exported').length;
    const first = await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
    const second = await request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin).expect(429);
    assert.equal(second.body.code, 'diagnostics_rate_limited');
    assert.ok(Number(second.headers['retry-after']) >= 1 && Number(second.headers['retry-after']) <= 60, second.headers['retry-after']);
    assert.match(second.body.error, /Tente de novo em \d+ segundos?\./);
    // Outra conta de administrador tem a vez dela.
    await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin2)).expect(200);
    const entries = db.memory.auditLogs.filter(entry => entry.action === 'diagnostics_exported');
    assert.equal(entries.length, before + 2);
    const entry = entries[before];
    assert.equal(entry.category, 'system');
    assert.equal(entry.actor, ADMIN);
    assert.equal(entry.details.bytes, first.body.length);
    assert.deepEqual(entry.details.arquivos, ENTRIES);
    // A auditoria foi para o banco.
    await db.flush();
    const stored = await db.readStoredData();
    assert.ok(stored.memory.auditLogs.some(item => item.id === entry.id), 'auditoria gravada');
});

test('[UC-SUPORTE-102] HEAD do ZIP: 405 sem montar o pacote, sem gastar a vez do minuto e sem auditoria', async () => {
    const before = (db.memory.auditLogs || []).filter(entry => entry.action === 'diagnostics_exported').length;
    const head = await request(app).head('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin).expect(405);
    assert.equal(head.headers.allow, 'GET');
    assert.equal(head.headers['content-disposition'], undefined);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'diagnostics_exported').length, before, 'HEAD não é um download');
    // O download de verdade logo depois sai (a vez continua lá) e é o único na auditoria.
    await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'diagnostics_exported').length, before + 1);
    // Quem não é o administrador continua recebendo 403 no HEAD (o guarda e a rota).
    await request(app).head('/api/admin/system/diagnostics').set('x-admin-session', tokens.profSystem).expect(403);
});

test('[UC-SUPORTE-102] falha ao gravar a auditoria: nada de ZIP, erro em JSON e a vez volta', async () => {
    const before = (db.memory.auditLogs || []).filter(entry => entry.action === 'diagnostics_exported').length;
    const originalSave = db.save;
    db.save = async () => { throw Object.assign(new Error('disco cheio'), { code: 'SQLITE_FULL' }); };
    let res;
    try {
        res = await request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin);
    } finally {
        db.save = originalSave;
    }
    assert.ok(res.status >= 500, String(res.status));
    assert.match(res.headers['content-type'], /json/);
    assert.equal(res.headers['content-disposition'], undefined);
    assert.equal(db.memory.auditLogs.filter(entry => entry.action === 'diagnostics_exported').length, before, 'a trilha não diz que o pacote saiu');
    // Sem o ZIP entregue, a conta pode tentar de novo logo.
    await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
});

test('[UC-SUPORTE-102] o resumo para colar no WhatsApp: Instalação, Versão e Último backup, sem auditoria', async () => {
    const before = (db.memory.auditLogs || []).length;
    const res = await request(app).get('/api/admin/system/diagnostics/summary').set('x-admin-session', tokens.admin).expect(200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.success, true);
    assert.match(res.body.texto, /^IClass: resumo para o suporte\r\n/);
    for (const label of ['Instalação: ', 'Versão: ', 'Último backup: ', 'Servidor: funcionando', 'Banco: ', 'Provas em andamento: ']) {
        assert.ok(res.body.texto.includes(label), label);
    }
    // O texto curto não traz as rotas nem a lista dos arquivos (essas vão no ZIP).
    assert.equal(res.body.texto.includes('Rotas mais lentas'), false);
    assert.equal(res.body.resumo.instalacao.id, db.memory.config.settings.install.id);
    assert.deepEqual(res.body.texto.match(EMAIL) || [], []);
    // Pode repetir (só leitura) e não grava auditoria.
    await request(app).get('/api/admin/system/diagnostics/summary').set('x-admin-session', tokens.admin).expect(200);
    assert.equal(db.memory.auditLogs.length, before);
});

test('[UC-SUPORTE-102] as 10 rotas mais lentas do dia, agrupadas por rota, pelo p95', async () => {
    const lines = [];
    for (let i = 0; i < 40; i += 1) lines.push(tsvLine({ pathName: `/api/admin/monitor-status/T1/prova-${i % 3}`, ms: 100 + i }));
    for (let i = 0; i < 20; i += 1) lines.push(tsvLine({ method: 'POST', pathName: `/api/admin/assignments/tarefa_${1733 + i}/grade`, ms: i === 19 ? 5000 : 300 }));
    for (let i = 0; i < 30; i += 1) lines.push(tsvLine({ pathName: `/uploads/1733550000000-${i}.png`, ms: 2 }));
    for (let i = 0; i < 12; i += 1) lines.push(tsvLine({ pathName: `/api/rota-${String.fromCharCode(97 + i)}`, ms: 1 }));
    lines.push('# aviso: linha do próprio registro\n', 'linha quebrada sem colunas\n');
    fs.writeFileSync(todayLog(), lines.join(''));
    const rows = await diagnostics.slowestRoutes(todayLog());
    assert.equal(rows.length, 10);
    assert.deepEqual(rows[0], { metodo: 'POST', rota: '/api/admin/assignments/:id/grade', pedidos: 20, mediaMs: 535, p95Ms: 300, maxMs: 5000 });
    // As provas (prova-0, prova-1, prova-2) somam numa rota só.
    assert.deepEqual(rows[1], { metodo: 'GET', rota: '/api/admin/monitor-status/T1/:id', pedidos: 40, mediaMs: 120, p95Ms: 137, maxMs: 139 });
    assert.ok(rows.some(row => row.rota === '/uploads/:arquivo' && row.pedidos === 30));
    // O arquivo que não existe dá lista vazia.
    assert.deepEqual(await diagnostics.slowestRoutes(path.join(tempRoot, 'nao-existe.log')), []);
    // No ZIP, no resumo.json e no resumo.txt.
    const res = await zipBody(request(app).get('/api/admin/system/diagnostics').set('x-admin-session', tokens.admin)).expect(200);
    const files = unzip(res.body);
    const resumo = JSON.parse(files['resumo.json'].toString('utf8'));
    assert.equal(resumo.rotasMaisLentas[0].rota, '/api/admin/assignments/:id/grade');
    assert.match(files['resumo.txt'].toString('utf8'), /- POST \/api\/admin\/assignments\/:id\/grade: 20 pedidos, p95 300 ms, média 535 ms, máximo 5000 ms/);
});

test('[UC-SUPORTE-102] registro grande vai só o fim, começando numa linha inteira; o que não existe vira aviso', async () => {
    const block = `\n[2026-12-07T10:00:00.000Z] erro-${'x'.repeat(200)}\nError: linha\n`;
    fs.writeFileSync(path.join(tempRoot, 'crash.log'), block.repeat(2000));
    fs.rmSync(path.join(tempRoot, 'crash.log.1'), { force: true });
    // servidor.log que não dá para ler (uma pasta no lugar): diz isso, sem derrubar o pacote.
    fs.rmSync(path.join(logsDir(), 'servidor.log'), { force: true });
    fs.mkdirSync(path.join(logsDir(), 'servidor.log'));
    const pacote = await diagnostics.buildPackage({ live: null, now: new Date(), dataDir: tempRoot });
    const crash = pacote.entradas.find(entry => entry.name === 'crash-log.txt').content;
    assert.match(crash, /^# IClass: fim de crash\.log \(falhas do servidor\) \(os últimos \d+ KB de \d+ KB\)\./);
    const body = crash.slice(crash.indexOf('\n') + 1);
    assert.ok(Buffer.byteLength(body) <= 256 * 1024, String(Buffer.byteLength(body)));
    assert.ok(body.startsWith('[2026-12-07T10:00:00.000Z]') || body.startsWith('Error: linha') || body.startsWith('\n'), body.slice(0, 40));
    const previous = pacote.entradas.find(entry => entry.name === 'crash-log-anterior.txt').content;
    assert.match(previous, /o arquivo não existe nesta pasta de dados/);
    const item = pacote.arquivos.find(entry => entry.nome === 'crash-log.txt');
    assert.equal(item.cortado, true);
    assert.equal(item.existe, true);
    assert.match(pacote.entradas.find(entry => entry.name === 'resumo.txt').content, /- crash-log-anterior\.txt: crash\.log\.1 \(falhas mais antigas\) \(não existe nesta pasta de dados\)\./);
    assert.match(pacote.entradas.find(entry => entry.name === 'servidor-log.txt').content, /^# IClass: logs\/servidor\.log \(saída do servidor com o supervisor\): o arquivo não pôde ser lido \(EISDIR\)\./);
    assert.equal(pacote.arquivos.find(entry => entry.nome === 'servidor-log.txt').erro, 'EISDIR');
    fs.rmSync(path.join(logsDir(), 'servidor.log'), { recursive: true, force: true });
});

test('[UC-SUPORTE-102] registros com linhas enormes sem espaço: o pacote sai sem travar o servidor e a linha vai cortada', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-diagnostico-linhas-'));
    try {
        // Uma linha de 32 KB de um token só (o teto do detalhe do errorLog), como um base64, com
        // e-mail e IP no fim; a mensagem do erro, a primeira linha, é curta.
        const token = 'QUJD'.repeat(8192);
        const block = `\n[2026-12-07T10:00:00.000Z] uncaught\nError: falhou ${STUDENT} ${STUDENT_IP}\n    ${token}\n`;
        fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'crash.log'), block.repeat(6));
        fs.writeFileSync(path.join(dataDir, 'crash.log.1'), block.repeat(6));
        fs.writeFileSync(path.join(dataDir, 'logs', 'servidor.log'), `POST /api/${token}${token.slice(0, 8000)} 400\n`.repeat(5));
        // A máscara de um texto de 256 KB sem espaço nem separador é linear (era quadrática:
        // uns 35 s; agora, milissegundos).
        const started = process.hrtime.bigint();
        diagnostics.maskText('a'.repeat(256 * 1024));
        diagnostics.maskText(`${'x%40'.repeat(64 * 1024)}`);
        assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1000, 'máscara linear');
        const histogram = monitorEventLoopDelay({ resolution: 10 });
        histogram.enable();
        const pacote = await diagnostics.buildPackage({ live: null, dataDir });
        histogram.disable();
        const maxBlockMs = histogram.max / 1e6;
        assert.ok(maxBlockMs < 1000, `o servidor ficou parado ${Math.round(maxBlockMs)} ms de uma vez`);
        const crash = pacote.entradas.find(entry => entry.name === 'crash-log.txt').content;
        assert.match(crash.split('\n')[0], /6 linhas com mais de 4\.000 caracteres foram cortadas\.$/);
        assert.match(crash, /\[… linha cortada: mais 28\.\d{3} caracteres\]/);
        assert.ok(crash.split('\n').every(line => line.length <= 4100), 'nenhuma linha longa inteira');
        assert.equal(crash.includes(STUDENT), false);
        assert.equal(pacote.arquivos.find(entry => entry.nome === 'crash-log.txt').linhasCortadas, 6);
        assert.equal(pacote.arquivos.find(entry => entry.nome === 'servidor-log.txt').linhasCortadas, 5);
        // Arquivo sem linha longa: nada no cabeçalho.
        assert.doesNotMatch(pacote.entradas.find(entry => entry.name === 'pedidos-hoje.txt').content, /cortad/);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

test('[UC-SUPORTE-102] máscaras: e-mail, IPv4 e IPv6 só com o começo, segredos trocados; hora e versão ficam', () => {
    const cases = [
        ['aluno 192.168.0.57 e 10.0.0.1.', 'aluno 192.168.0.x e 10.0.0.x.'],
        ['de fe80::1a2b:3c4d:5e6f:7081 e 2001:db8:0:0:1:2:3:4', 'de fe80:0:0:0::x e 2001:db8:0:0::x'],
        ['local ::1 e ::ffff:192.168.0.9', 'local ::1 e ::ffff:192.168.0.x'],
        ['x@escola.com.br falhou', '[e-mail] falhou'],
        ['GET /api/aluno/x.y%40escola.com.br/foto 200', 'GET /api/aluno/[e-mail]/foto 200'],
        ['senha scrypt$AbC$dEf', 'senha [hash]'],
        [`token ${'a1'.repeat(32)} fim`, 'token [hex] fim'],
        ['/uploads/x.png?access=abc.def&y=1', '/uploads/x.png?access=[removido]&y=1'],
        ['GET /api/public/certificates/AB12-CD34 200', 'GET /api/public/certificates/[código] 200'],
        ['/pagina-web/tok3n/index.html', '/pagina-web/[token]/index.html'],
        ['2026-12-07 10:31:02 Node v20.19.0 3.1.0 Chrome/120.0.6099.109 aa:bb:cc', '2026-12-07 10:31:02 Node v20.19.0 3.1.0 Chrome/120.0.6099.109 aa:bb:cc'],
        ['erro std::bad_alloc em 10:31', 'erro std::bad_alloc em 10:31'],
        // Ajuste 1: IPv6 logo depois de ':', e-mail com %2B antes do %40, entre <> e no fim da frase.
        ['IP:fe80::1a2b:3c4d:5e6f:7081 e ip=2804:14c:5b80:8000:1234:5678:9abc:def0', 'IP:fe80:0:0:0::x e ip=2804:14c:5b80:8000::x'],
        ['conta joao%2Bx%40escola.com', 'conta [e-mail]'],
        ['MAIL<a@b.co> e mailto:aluna@escola.com.', 'MAIL<[e-mail]> e mailto:[e-mail].'],
        ['at Object.<anonymous> (/x/y.js:12:34) node:internal/fs/utils:347:5', 'at Object.<anonymous> (/x/y.js:12:34) node:internal/fs/utils:347:5'],
        // A pasta do aluno (com ' no nome, com \\ do Windows e escapada em JSON) e a lixeira; o índice da lixeira fica.
        [`mkdir '/d/alunos/${STUDENT_FOLDER}'`, "mkdir '/d/alunos/[pasta do aluno]'"],
        ["mkdir '/d/alunos/2026-TI-002 - Joana D'Ávila/atestados' falhou", "mkdir '/d/alunos/[pasta do aluno]' falhou"],
        [`rename 'C:\\d\\alunos\\${STUDENT_FOLDER}\\atestados\\${ATESTADO}' -> 'C:\\d\\lixeira\\abc__${ATESTADO}'`, "rename 'C:\\d\\alunos\\[pasta do aluno]' -> 'C:\\d\\lixeira\\[item da lixeira]'"],
        [`{"alvo":"C:\\\\d\\\\alunos\\\\${STUDENT_FOLDER}"}`, '{"alvo":"C:\\\\d\\\\alunos\\\\[pasta do aluno]"}'],
        ['lendo /d/lixeira/_index.json: Unexpected token', 'lendo /d/lixeira/_index.json: Unexpected token'],
    ];
    cases.forEach(([input, expected]) => assert.equal(diagnostics.maskText(input), expected, input));
});

test('[UC-SUPORTE-102] configurações só pela lista permitida; o resto (e o que não é valor simples) fica de fora', () => {
    const picked = diagnostics.allowedSettings({
        timezone: 'America/Manaus',
        session: { idleMinutes: 30, absoluteHours: 8, segredo: 'x' },
        upload: { maxSizeMb: 50, allowedTypes: ['pdf', 'image'] },
        maintenance: { enabled: true, message: MAINTENANCE_SECRET },
        network: { hostname: { nao: 'objeto' }, mdns: false },
        backup: { destino: 'D:\\Backups', guardarExterno: 10 },
        retention: { reviewedBy: STUDENT, proctoringDays: 0 },
        novaSecao: { qualquer: 1 },
    });
    assert.deepEqual(picked, {
        timezone: 'America/Manaus',
        'session.idleMinutes': 30,
        'session.absoluteHours': 8,
        'upload.maxSizeMb': 50,
        'upload.allowedTypes': ['pdf', 'image'],
        'maintenance.enabled': true,
        'network.mdns': false,
        'backup.guardarExterno': 10,
        'retention.proctoringDays': 0,
    });
    assert.ok(Object.isFrozen(diagnostics.DIAGNOSTIC_SETTINGS_ALLOWLIST));
    assert.equal(diagnostics.DIAGNOSTIC_SETTINGS_ALLOWLIST.some(key => /secret|senha|password|token|hash|destino|message|reviewedBy/i.test(key)), false);
});

test('[UC-SUPORTE-102] com o servidor desligado (launcher), o resumo sai dos arquivos sem abrir o banco', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-diagnostico-desligado-'));
    try {
        fs.mkdirSync(path.join(dataDir, 'runtime'), { recursive: true });
        fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'runtime', 'servidor.json'), JSON.stringify({ formato: 1, pid: 4242, porta: 3080, versao: '3.1.0', iniciadoEm: '2026-12-07T09:00:00.000Z' }));
        fs.writeFileSync(path.join(dataDir, 'runtime', 'control.token'), 'token-secreto-do-controle');
        fs.writeFileSync(path.join(dataDir, 'backups', 'estado.json'), JSON.stringify({ local: { ultimoSucesso: '2026-12-07T06:00:00.000Z', origem: 'automatico' }, ultimaFalha: null }));
        fs.writeFileSync(path.join(dataDir, 'crash.log'), `\n[2026-12-07T08:00:00.000Z] uncaught\nError: falhou com ${STUDENT}\n`);
        const script = `
            const fs = require('fs');
            const diagnostics = require(${JSON.stringify(path.resolve(__dirname, '..', '..', 'backend', 'utils', 'diagnostics.js'))});
            diagnostics.buildPackage({ live: null, dataDir: process.env.ICLASS_DATA_DIR }).then(async pacote => {
                await diagnostics.writeZip(fs.createWriteStream(process.env.ICLASS_ZIP_OUT), pacote);
                const loaded = Object.keys(require.cache).filter(file => /backend[\\\\/](database|utils[\\\\/](settings|backup))\\.js$/.test(file));
                process.stdout.write(JSON.stringify({ resumo: pacote.resumo, texto: pacote.entradas.find(e => e.name === 'resumo.txt').content, todas: pacote.entradas.map(e => e.content).join('\\n'), loaded }));
            });`;
        const zipOut = path.join(dataDir, 'pacote.zip');
        const child = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, ICLASS_DATA_DIR: dataDir, ICLASS_ZIP_OUT: zipOut, TEST_MODE: '' }, encoding: 'utf8' });
        assert.equal(child.status, 0, child.stderr);
        const out = JSON.parse(child.stdout);
        assert.deepEqual(out.loaded, [], 'nem o banco, nem settings, nem backup');
        assert.equal(fs.existsSync(path.join(dataDir, 'database.db')), false, 'o banco não foi criado');
        assert.equal(out.resumo.servidorLigado, false);
        assert.equal(out.resumo.servidor.situacao, 'desligado');
        assert.deepEqual(out.resumo.servidor.ultimoRegistro, { pid: 4242, porta: 3080, versao: '3.1.0', iniciadoEm: '2026-12-07T09:00:00.000Z' });
        assert.equal(out.resumo.backup.local.ultimoSucesso, '2026-12-07T06:00:00.000Z');
        assert.match(out.texto, /Servidor: desligado \(última vez ligado em \d{2}\/\d{2}\/2026 \d{2}:\d{2}, porta 3080\)\./);
        assert.match(out.texto, /Último backup: \d{2}\/\d{2}\/2026 \d{2}:\d{2} \(automático\)/);
        assert.equal(out.todas.includes('token-secreto-do-controle'), false);
        assert.equal(out.todas.includes(STUDENT), false);
        // writeZip num arquivo (o caminho do launcher): o ZIP fechado abre com as mesmas entradas.
        const names = new AdmZip(zipOut).getEntries().map(item => item.entryName);
        assert.deepEqual(names, ['resumo.json', 'resumo.txt', 'crash-log.txt', 'crash-log-anterior.txt', 'servidor-log.txt', 'pedidos-hoje.txt', 'pedidos-ontem.txt']);
    } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});
