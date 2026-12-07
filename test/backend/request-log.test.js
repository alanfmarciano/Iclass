// Registro de pedidos em arquivo (fase 4, D2 = G6-S2; ENG-19, OPS-11 e CONF-13; contrato
// C-G6-1): backend/utils/requestLog.js grava DATA_DIR/logs/pedidos-AAAA-MM-DD.log, uma linha
// TSV por pedido, sem query, corpo, cabeçalho nem token; gravação em lote assíncrona;
// arquivo do dia com teto; 14 dias; desliga por 5 min depois de 3 falhas seguidas. O gancho
// é o assignRequestId, primeiro middleware do createApp e do app de boot.
// Sem pausa fixa: o relógio e o cronômetro dos registros criados aqui são de mentira, e a
// gravação é esperada pelo flush().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('node:child_process');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-request-log-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const root = path.resolve(__dirname, '..', '..');
const db = require('../../backend/database.js');
const { createApp, createBootApp } = require('../../backend/server.js');
const middlewares = require('../../backend/middlewares.js');
const requestLog = require('../../backend/utils/requestLog.js');
const { DEMO_ACCOUNTS } = require('../../backend/utils/demoAccounts.js');

const logsDir = path.join(tempRoot, 'logs');
let app;

test.before(async () => {
    await db.init();
    app = createApp();
    const seeded = await request(app).post('/api/test/seed');
    assert.equal(seeded.status, 200);
});

test.after(async () => {
    await requestLog.flush();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

// Todas as linhas de pedido de todos os pedidos-*.log da pasta (um teste que cruza a
// meia-noite tem dois arquivos).
function serverLogText() {
    if (!fs.existsSync(logsDir)) return '';
    return fs.readdirSync(logsDir).filter(name => /^pedidos-\d{4}-\d{2}-\d{2}\.log$/.test(name)).sort()
        .map(name => fs.readFileSync(path.join(logsDir, name), 'utf8')).join('');
}

function linesById(text) {
    const byId = new Map();
    text.split('\n').map(line => requestLog.parseLine(line)).filter(Boolean).forEach(entry => byId.set(entry.pedido, entry));
    return byId;
}

function tempDir(label) {
    return fs.mkdtempSync(path.join(tempRoot, `${label}-`));
}

// Relógio e cronômetro de mentira para um registro criado no teste.
function fakeClock(start) {
    const clock = { ms: start.getTime(), ns: 0n };
    clock.now = () => new Date(clock.ms);
    clock.hrtime = () => clock.ns;
    return clock;
}

let fakeId = 0;
// Um pedido "de mentira" pelo gancho: observe, o tempo passa, e a resposta termina ('finish'
// e 'close') ou a conexão cai ('close' sem 'finish').
function exchange(log, clock, { method = 'GET', url = '/api/x', status = 200, ms = 3, aborted = false, actor = null } = {}) {
    fakeId += 1;
    const req = { method, originalUrl: url, url, id: `f${String(fakeId).padStart(7, '0')}`, ip: '::ffff:192.168.0.20', socket: {} };
    if (actor) Object.assign(req, actor);
    const res = new EventEmitter();
    res.statusCode = status;
    res.writableFinished = !aborted;
    log.observe(req, res);
    if (clock) clock.ns += BigInt(Math.round(ms * 1e6));
    if (!aborted) res.emit('finish');
    res.emit('close');
    return req.id;
}

function readDay(dir, day) {
    const file = path.join(dir, `pedidos-${day}.log`);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

test('[UC-SUPORTE-101] uma linha por pedido em logs/pedidos-<dia>.log: código do pedido, situação, ms, IP, papel e conta, sem query, corpo, cabeçalho nem token', async () => {
    const anonymous = await request(app).get('/api/status?token=SEGREDO-NA-QUERY&access=OUTRO-SEGREDO');
    assert.equal(anonymous.status, 401);
    const wrong = await request(app).post('/api/session/admin-login')
        .send({ email: DEMO_ACCOUNTS.professor.email, password: 'SENHA-ERRADA-NO-CORPO' });
    assert.equal(wrong.status, 401);
    const adminLogin = await request(app).post('/api/session/admin-login')
        .send({ email: DEMO_ACCOUNTS.admin.email, password: DEMO_ACCOUNTS.admin.password });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.body.sessionToken;
    assert.ok(adminToken);
    const whoami = await request(app).get('/api/admin/whoami').set('x-admin-session', adminToken);
    assert.equal(whoami.status, 200);
    const studentLogin = await request(app).post('/api/student/login')
        .send({ email: DEMO_ACCOUNTS.student.email, password: DEMO_ACCOUNTS.student.password });
    assert.equal(studentLogin.status, 200);
    const studentToken = studentLogin.body.sessionToken;
    assert.ok(studentToken);
    const account = await request(app).get(`/api/student/account?email=${encodeURIComponent(DEMO_ACCOUNTS.student.email)}`)
        .set('x-session-token', studentToken);
    assert.equal(account.status, 200);

    // Antes do flush a linha pode ainda estar na fila (lote de 1 s): o flush grava.
    await requestLog.flush();
    const text = serverLogText();
    const files = fs.readdirSync(logsDir);
    assert.ok(files.includes(`pedidos-${requestLog.dayKey(new Date())}.log`) || files.length === 2, `arquivo do dia: ${files.join(', ')}`);
    assert.match(text, /^# IClass: registro de pedidos de \d{4}-\d{2}-\d{2}\. Colunas separadas por tabulação: quando, pedido, método, caminho, situação, ms, IP, papel, conta\.\n/);
    text.split('\n').filter(line => line && !line.startsWith('#'))
        .forEach(line => assert.equal(line.split('\t').length, 9, `linha com 9 colunas: ${line}`));

    const byId = linesById(text);
    const expect = (res, fields) => {
        const id = res.headers['x-request-id'];
        assert.match(id, /^[0-9a-f]{8}$/);
        const entry = byId.get(id);
        assert.ok(entry, `linha do pedido ${id}`);
        assert.equal(entry.situacao, res.status);
        assert.equal(entry.ip, '127.0.0.1');
        assert.ok(Number.isInteger(entry.ms) && entry.ms >= 0);
        assert.match(entry.quando, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
        assert.ok(!Number.isNaN(Date.parse(entry.quando)));
        Object.entries(fields).forEach(([key, value]) => assert.equal(entry[key], value, `${key} do pedido ${id}`));
    };
    expect(anonymous, { metodo: 'GET', caminho: '/api/status', papel: '', conta: '' });
    expect(wrong, { metodo: 'POST', caminho: '/api/session/admin-login', papel: '', conta: '' });
    expect(adminLogin, { metodo: 'POST', caminho: '/api/session/admin-login' });
    expect(whoami, { metodo: 'GET', caminho: '/api/admin/whoami', papel: 'admin', conta: DEMO_ACCOUNTS.admin.email });
    expect(studentLogin, { metodo: 'POST', caminho: '/api/student/login' });
    expect(account, { metodo: 'GET', caminho: '/api/student/account', papel: 'aluno', conta: DEMO_ACCOUNTS.student.email });

    for (const secret of ['SEGREDO-NA-QUERY', 'OUTRO-SEGREDO', 'token=', 'SENHA-ERRADA-NO-CORPO', adminToken, studentToken, 'x-admin-session', 'x-session-token', '?']) {
        assert.equal(text.includes(secret), false, `o registro não pode ter "${secret}"`);
    }
});

test('[UC-SUPORTE-101] entram /api, /uploads e /imagens; GET /api/health, /api/ping, /assets, a página web isolada (token no caminho) e a interface ficam de fora', async () => {
    const outside = [
        await request(app).get('/api/health'),
        await request(app).get('/api/ping?email=aluno%40teste.local'),
        await request(app).get('/assets/nada-aqui.js'),
        await request(app).get('/pagina-web/TOKEN-NO-CAMINHO/index.html'),
        await request(app).get('/data.js'),
    ];
    const inside = [
        await request(app).get('/uploads/nada-aqui.png'),
        await request(app).get('/imagens/nada-aqui.png'),
        await request(app).get('/API/STATUS'),
        await request(app).post('/api/health'),
    ];
    await requestLog.flush();
    const text = serverLogText();
    const byId = linesById(text);
    outside.forEach(res => assert.equal(byId.has(res.headers['x-request-id']), false, `fora do registro: ${res.req.path}`));
    inside.forEach(res => assert.equal(byId.get(res.headers['x-request-id']).situacao, res.status, `no registro: ${res.req.path}`));
    assert.equal(text.includes('TOKEN-NO-CAMINHO'), false);
    assert.equal(byId.get(inside[2].headers['x-request-id']).caminho, '/API/STATUS');

    assert.equal(requestLog.shouldRecord('HEAD', '/api/health/'), false);
    assert.equal(requestLog.shouldRecord('POST', '/api/ping'), false);
    assert.equal(requestLog.shouldRecord('GET', '/api'), true);
    assert.equal(requestLog.shouldRecord('GET', '/apiX'), false);
    assert.equal(requestLog.shouldRecord('GET', '/uploads'), false);
    assert.equal(requestLog.shouldRecord('GET', '/'), false);
});

test('[UC-SUPORTE-101] o gancho é o assignRequestId, primeiro middleware do createApp e do app de boot (que também registra o 503 de "iniciando")', async () => {
    assert.equal(createApp().router.stack[0].handle, middlewares.assignRequestId);
    const boot = createBootApp();
    assert.equal(boot.router.stack[0].handle, middlewares.assignRequestId);
    const source = fs.readFileSync(path.join(root, 'backend', 'middlewares.js'), 'utf8');
    const body = /function assignRequestId\(req, res, next\) \{([\s\S]*?)\n\}/.exec(source);
    assert.ok(body, 'assignRequestId no middlewares.js');
    assert.match(body[1], /requestLog\.observe\(req, res\);/);
    assert.ok(body[1].indexOf('requestLog.observe') < body[1].indexOf('next()'), 'observe antes do next()');

    const starting = await request(boot).get('/api/student/sync?email=a%40b.c');
    assert.equal(starting.status, 503);
    await requestLog.flush();
    const entry = linesById(serverLogText()).get(starting.headers['x-request-id']);
    assert.ok(entry, 'pedido do boot registrado');
    assert.equal(entry.caminho, '/api/student/sync');
    assert.equal(entry.situacao, 503);
});

test('[UC-SUPORTE-101] gravação em lote: a linha espera o lote (1 s ou 64 KB) sem gravar no pedido; com o lote cheio, a gravação sai na hora', async () => {
    const dir = tempDir('lote');
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const log = requestLog.createRequestLog({ dir, now: clock.now, hrtime: clock.hrtime, exitHook: false });
    exchange(log, clock, { url: '/api/student/sync?email=x' });
    assert.equal(log.status().pendentes, 1, 'na fila, esperando o lote');
    assert.equal(readDay(dir, '2026-03-10'), '', 'nada gravado durante o pedido');
    await log.flush();
    assert.equal(log.status().pendentes, 0);
    const lines = readDay(dir, '2026-03-10').split('\n').filter(Boolean);
    assert.equal(lines.length, 2, 'cabeçalho e a linha');
    assert.match(lines[1], /^2026-03-10T09:30:00\.000[+-]\d{2}:\d{2}\tf\d{7}\tGET\t\/api\/student\/sync\t200\t3\t192\.168\.0\.20\t-\t-$/);

    const eager = requestLog.createRequestLog({ dir: tempDir('lote-cheio'), now: clock.now, hrtime: clock.hrtime, exitHook: false, batchBytes: 1 });
    exchange(eager, clock);
    assert.equal(eager.status().pendentes, 0, 'o lote cheio já saiu da fila');
    await eager.flush();
});

test('[UC-SUPORTE-101] apaga só os pedidos-*.log com mais de 14 dias, ao ligar (primeiro pedido) e na virada do dia', async () => {
    const dir = tempDir('retencao');
    const keep = ['pedidos-2026-02-24.log', 'pedidos-2026-02-25.log', 'pedidos-2026-03-09.log', 'nao-pedidos.txt', 'pedidos-hoje.txt',
        'servidor.log', 'pedidos-2026-01-01.txt', 'crash.log'];
    ['pedidos-2026-02-23.log', 'pedidos-2025-12-31.log', ...keep].forEach(name => fs.writeFileSync(path.join(dir, name), 'x\n'));
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const log = requestLog.createRequestLog({ dir, now: clock.now, hrtime: clock.hrtime, exitHook: false });
    exchange(log, clock);
    await log.flush();
    let names = fs.readdirSync(dir).sort();
    assert.deepEqual(names, [...keep, 'pedidos-2026-03-10.log'].sort(), 'o de 15 dias e o de 2025 saem; o de 14 dias fica');

    clock.ms = new Date(2026, 2, 11, 0, 0, 5).getTime();
    exchange(log, clock);
    await log.flush();
    names = fs.readdirSync(dir).sort();
    assert.equal(names.includes('pedidos-2026-02-24.log'), false, 'na virada do dia, o que passou de 14 dias sai');
    assert.ok(names.includes('pedidos-2026-02-25.log'));
    assert.ok(names.includes('pedidos-2026-03-11.log'), 'arquivo novo do dia');
    assert.match(readDay(dir, '2026-03-11'), /^# IClass: registro de pedidos de 2026-03-11\./);
});

test('[UC-SUPORTE-101] teto do dia: passado o teto, só erro, abortado ou pedido lento, com um aviso; no teto final, o dia para', async () => {
    const dir = tempDir('teto');
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const options = { dir, now: clock.now, hrtime: clock.hrtime, exitHook: false, capBytes: 1024, stopBytes: 2048 };
    const log = requestLog.createRequestLog(options);
    for (let index = 0; index < 20; index += 1) exchange(log, clock, { url: `/api/student/sync/${index}` });
    const kept = [
        exchange(log, clock, { url: '/api/x/nao-achou', status: 404 }),
        exchange(log, clock, { url: '/api/x/caiu', aborted: true }),
        exchange(log, clock, { url: '/api/x/lento', ms: 1500 }),
    ];
    const droppedFast = exchange(log, clock, { url: '/api/x/rapido' });
    await log.flush();
    let text = readDay(dir, '2026-03-10');
    const entries = linesById(text);
    assert.equal((text.match(/aviso: o registro de hoje passou de 1 KB/g) || []).length, 1, 'um aviso do teto');
    assert.match(text, /só entram os pedidos com erro \(situação 400 ou mais, ou abortado\) ou mais lentos que 1000 ms/);
    kept.forEach(id => assert.ok(entries.has(id), `depois do teto, ${id} entra`));
    assert.equal(entries.get(kept[1]).situacao, 'abortado');
    assert.equal(entries.get(kept[2]).ms, 1500);
    assert.equal(entries.has(droppedFast), false, 'pedido rápido e certo fica de fora');
    const fastBeforeCap = [...entries.values()].filter(entry => entry.caminho.startsWith('/api/student/sync/')).length;
    assert.ok(fastBeforeCap > 3 && fastBeforeCap < 20, `os primeiros entram até o teto (${fastBeforeCap})`);

    // Ligado de novo no mesmo dia: o arquivo já passou do teto, sem aviso repetido.
    const again = requestLog.createRequestLog(options);
    const afterRestart = exchange(again, clock, { url: '/api/x/depois', ms: 2 });
    const errorAfterRestart = exchange(again, clock, { url: '/api/x/erro', status: 500 });
    await again.flush();
    text = readDay(dir, '2026-03-10');
    assert.equal((text.match(/passou de 1 KB/g) || []).length, 1);
    assert.equal(linesById(text).has(afterRestart), false);
    assert.ok(linesById(text).has(errorAfterRestart));

    for (let index = 0; index < 40; index += 1) exchange(again, clock, { url: `/api/x/erro/${index}`, status: 500 });
    await again.flush();
    text = readDay(dir, '2026-03-10');
    assert.equal((text.match(/chegou a 2 KB e parou até a virada do dia/g) || []).length, 1);
    const size = Buffer.byteLength(text);
    assert.ok(size <= 2048 + 200, `o dia parou perto do teto final (${size} bytes)`);
    exchange(again, clock, { url: '/api/x/erro/depois-do-fim', status: 500 });
    await again.flush();
    assert.equal(readDay(dir, '2026-03-10'), text, 'depois do teto final nada entra');
});

test('[UC-SUPORTE-101] falha de gravação não lança: tenta de novo no lote seguinte; 3 falhas seguidas desligam por 5 min, com um registro só no crash.log e um aviso quando volta', async () => {
    const dir = tempDir('falha');
    let failing = true;
    let attempts = 0;
    const fakeFs = {
        ...fs,
        promises: {
            ...fs.promises,
            appendFile: async (...args) => {
                attempts += 1;
                if (failing) throw Object.assign(new Error('EBUSY: resource busy or locked, open pedidos.log'), { code: 'EBUSY' });
                return fs.promises.appendFile(...args);
            },
        },
    };
    const crashFile = path.join(tempRoot, 'crash.log');
    const crashBlocks = () => (fs.existsSync(crashFile) ? fs.readFileSync(crashFile, 'utf8') : '').split('\n')
        .filter(line => /^\[[^\]]+\] registro de pedidos: gravação/.test(line));
    const before = crashBlocks().length;
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    // O lote de 1 s não roda sozinho no meio do teste: cada tentativa é um flush().
    const log = requestLog.createRequestLog({ dir, fs: fakeFs, now: clock.now, hrtime: clock.hrtime, exitHook: false, flushIntervalMs: 3600000 });

    // Duas falhas e depois certo: a linha vai uma vez só, sem crash.log.
    const retried = exchange(log, clock);
    await log.flush();
    assert.equal(log.status().falhasSeguidas, 1);
    assert.equal(log.status().pendentes, 1, 'a linha volta para a fila');
    await log.flush();
    assert.equal(log.status().falhasSeguidas, 2);
    failing = false;
    await log.flush();
    assert.equal(log.status().falhasSeguidas, 0);
    assert.equal(linesById(readDay(dir, '2026-03-10')).has(retried), true);
    assert.equal(readDay(dir, '2026-03-10').split(retried).length, 2, 'uma linha só');
    assert.equal(crashBlocks().length, before);

    // Três falhas seguidas: desliga por 5 min, um bloco no crash.log.
    failing = true;
    exchange(log, clock);
    for (let round = 0; round < 3; round += 1) await log.flush();
    let status = log.status();
    assert.equal(status.ligado, false);
    assert.match(status.desligadoAte, /^2026-03-10T09:35:00\.000/);
    assert.equal(status.pendentes, 0);
    assert.equal(status.semRegistro, 1);
    assert.equal(crashBlocks().length, before + 1, 'um registro no crash.log');
    assert.match(fs.readFileSync(crashFile, 'utf8'), /registro de pedidos: gravação[\s\S]*EBUSY[\s\S]*falhas: 3/);

    // Desligado: o pedido não entra na fila nem tenta gravar.
    const attemptsWhileOff = attempts;
    exchange(log, clock);
    exchange(log, clock, { status: 500 });
    await log.flush();
    assert.equal(attempts, attemptsWhileOff);
    assert.equal(log.status().semRegistro, 3);
    assert.equal(crashBlocks().length, before + 1);

    // Passados os 5 min, volta, com o aviso dos pedidos sem registro.
    failing = false;
    clock.ms += 5 * 60 * 1000;
    const back = exchange(log, clock);
    await log.flush();
    status = log.status();
    assert.equal(status.ligado, true);
    assert.equal(status.semRegistro, 0);
    const text = readDay(dir, '2026-03-10');
    assert.match(text, /# 2026-03-10T09:35:00\.000[+-]\d{2}:\d{2} aviso: o registro ficou desligado das 09:30 às 09:35 depois de 3 falhas seguidas de gravação \(EBUSY\); 3 pedidos ficaram sem registro\.\n/);
    assert.ok(linesById(text).has(back));
    assert.equal(crashBlocks().length, before + 1);
});

test('[UC-SUPORTE-101] depois de uma falha, a nova tentativa espera o lote seguinte mesmo com a fila cheia (arquivo preso por um instante não soma 3 falhas de uma vez)', async () => {
    let attempts = 0;
    const fakeFs = {
        ...fs,
        promises: {
            ...fs.promises,
            appendFile: async () => {
                attempts += 1;
                throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
            },
        },
    };
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const log = requestLog.createRequestLog({
        dir: tempDir('nova-tentativa'), fs: fakeFs, now: clock.now, hrtime: clock.hrtime, exitHook: false, batchBytes: 1, flushIntervalMs: 3600000,
    });
    exchange(log, clock);
    await log.flush();
    assert.equal(attempts, 1, 'o lote cheio saiu na hora e falhou');
    exchange(log, clock);
    exchange(log, clock);
    assert.equal(attempts, 1, 'com a falha, a fila cheia espera o lote seguinte');
    assert.equal(log.status().pendentes, 3);
    assert.equal(log.status().ligado, true);
});

test('[UC-SUPORTE-101] fila com teto: o pedido além do teto fica sem registro e o número vai num aviso', async () => {
    const dir = tempDir('fila');
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const log = requestLog.createRequestLog({ dir, now: clock.now, hrtime: clock.hrtime, exitHook: false, maxPendingBytes: 200 });
    const ids = Array.from({ length: 5 }, () => exchange(log, clock));
    assert.equal(log.status().pendentes, 2);
    assert.equal(log.status().semRegistro, 3);
    await log.flush();
    const text = readDay(dir, '2026-03-10');
    assert.match(text, /aviso: 3 pedidos ficaram sem registro \(gravação atrasada\)\.\n/);
    const entries = linesById(text);
    assert.deepEqual(ids.map(id => entries.has(id)), [true, true, false, false, false]);
    exchange(log, clock);
    exchange(log, clock);
    exchange(log, clock);
    await log.flush();
    assert.match(readDay(dir, '2026-03-10'), /aviso: 1 pedido ficou sem registro \(gravação atrasada\)\.\n/);
});

test('[UC-SUPORTE-101] na saída do processo, o que está na fila vai para o arquivo; sem a pasta de dados, nada é recriado', () => {
    const script = [
        "const { EventEmitter } = require('events');",
        'const { createRequestLog } = require(process.argv[1]);',
        'const log = createRequestLog({ dir: process.argv[2], flushIntervalMs: 600000 });',
        "const req = { method: 'POST', originalUrl: '/api/student/submit?x=1', id: 'saida001', ip: '10.0.0.5' };",
        'const res = new EventEmitter(); res.statusCode = 200; res.writableFinished = true;',
        "log.observe(req, res); res.emit('finish');",
        'process.exit(0);',
    ].join('\n');
    const modulePath = path.join(root, 'backend', 'utils', 'requestLog.js');
    const env = { ...process.env, ICLASS_DATA_DIR: tempRoot };
    const dataDir = tempDir('saida');
    const dir = path.join(dataDir, 'logs');
    const run = spawnSync(process.execPath, ['-e', script, modulePath, dir], { env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const files = fs.readdirSync(dir);
    assert.equal(files.length, 1);
    const text = fs.readFileSync(path.join(dir, files[0]), 'utf8');
    const entry = linesById(text).get('saida001');
    assert.ok(entry, text);
    assert.equal(entry.caminho, '/api/student/submit');
    assert.equal(entry.ip, '10.0.0.5');

    const gone = path.join(tempRoot, 'pasta-que-nao-existe', 'logs');
    const missing = spawnSync(process.execPath, ['-e', script, modulePath, gone], { env, encoding: 'utf8' });
    assert.equal(missing.status, 0, missing.stderr);
    assert.equal(fs.existsSync(path.dirname(gone)), false, 'o registro não recria a pasta de dados');
});

test('[UC-SUPORTE-101] linha sempre com 9 colunas: tabulação e quebra de linha viram espaço, caminho longo é cortado e a linha volta pelo parseLine', async () => {
    const dir = tempDir('campos');
    const clock = fakeClock(new Date(2026, 2, 10, 9, 30));
    const log = requestLog.createRequestLog({ dir, now: clock.now, hrtime: clock.hrtime, exitHook: false });
    const odd = exchange(log, clock, {
        url: '/api/a\tb\nc\r\n[d]',
        actor: { adminAccount: { role: 'prof\tessor', email: 'p\n@x.local' } },
    });
    const long = exchange(log, clock, { url: `/api/${'x'.repeat(2000)}?q=1` });
    await log.flush();
    const text = readDay(dir, '2026-03-10');
    text.split('\n').filter(line => line && !line.startsWith('#'))
        .forEach(line => assert.equal(line.split('\t').length, 9, line));
    const entries = linesById(text);
    assert.equal(entries.get(odd).caminho, '/api/a b c [d]');
    assert.equal(entries.get(odd).papel, 'prof essor');
    assert.equal(entries.get(odd).conta, 'p @x.local');
    assert.equal(entries.get(long).caminho.length, 512);
    assert.ok(entries.get(long).caminho.endsWith('…'));
    assert.equal(requestLog.parseLine('# aviso'), null);
    assert.equal(requestLog.parseLine(''), null);
    assert.equal(requestLog.parseLine('a\tb'), null);
    assert.deepEqual(Object.keys(entries.get(odd)), requestLog.COLUMNS.slice());
});
