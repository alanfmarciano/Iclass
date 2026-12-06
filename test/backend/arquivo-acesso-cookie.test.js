// Cookies de acesso a arquivo (trilha N, N4a): o middleware que entrega, renova e apaga o
// cookie, e as credenciais que a entrega de /uploads e /imagens vai ler dele (o N4b liga
// isto no server.js depois da J0). Antes, o arquivo só abria com ?access=<sessão crua> na
// URL (ou com o cabeçalho), e a sessão ia parar no histórico, no registro do proxy e no
// link copiado.
//
// Tudo num express mínimo com o supertest. Um "navegador" pequeno (Navegador, abaixo)
// guarda os Set-Cookie com a regra de caminho do navegador (RFC 6265, 5.1.4), Max-Age e
// Secure, e manda em cada pedido só os cookies que um navegador mandaria. A rota de
// arquivo de teste faz o que o N4b fará: abre as credenciais dos cookies na ordem de uso e
// aplica a conferência de hoje do tipo (checkAdminSessionToken, checkStudentSessionToken,
// checkPreviewToken), com as sessões de verdade do authSessions.js.
//
// [UC-ARQUIVO-002] middleware: entrega com sessão válida, renova com menos da metade do
//   prazo ou sessão trocada (pela memória das entregas, sem cookie nenhum na API), apaga
//   com sessão inválida, nada sem cabeçalho, Secure, no-store na resposta com o cookie,
//   erro que não derruba o pedido.
// [UC-ARQUIVO-003] credenciais: só em /uploads e /imagens, ordem de uso, vista=previa,
//   presa à sessão viva (Sair, revogação, troca de senha), duas contas no mesmo navegador,
//   e a API, as páginas e a apostila web nunca recebem a credencial.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const express = require('express');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-arquivo-acesso-cookie-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
delete process.env.ICLASS_MODO;
delete process.env.ICLASS_URL_PUBLICA;

const db = require('../../backend/database.js');
const serverMode = require('../../backend/utils/serverMode.js');
const {
    checkAdminSessionToken,
    checkStudentSessionToken,
    createAdminSession,
    createPreviewSession,
    createStudentSession,
    endPreviewSession,
    revokeAdminSession,
    revokeAdminSessions,
    revokeStudentSession,
} = require('../../backend/utils/authSessions.js');
const { checkPreviewToken } = require('../../backend/middlewares.js');
const { accountStamp } = require('../../backend/utils/previewAccess.js');
const {
    FILE_ACCESS_COOKIES,
    FILE_ACCESS_TTL_MS,
    createFileAccessCookieMiddleware,
    fileAccessCredentials,
    openFileAccess,
    sealFileAccess,
} = require('../../backend/utils/fileAccessToken.js');

const ADMIN = 'admin@arquivo.local';
const PROF2 = 'prof2@arquivo.local';
const ANA = 'ana@arquivo.local';
const BIA = 'bia@arquivo.local';
const COURSE = 'curso-arquivo';
const CLASS = '1DES';
const HALF = FILE_ACCESS_TTL_MS / 2;

// ------------------------------------------------------------------ navegador de teste

function pathMatches(requestPath, cookiePath) {
    if (requestPath === cookiePath) return true;
    return requestPath.startsWith(cookiePath) && (cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/');
}

class Navegador {
    constructor(clock) {
        this.clock = clock;
        this.cookies = new Map();
    }

    receber(res, { seguro = false } = {}) {
        const lines = res.headers['set-cookie'] || [];
        for (const line of lines) {
            const [pair, ...attributes] = line.split(';').map(part => part.trim());
            const eq = pair.indexOf('=');
            const cookie = { name: pair.slice(0, eq), value: pair.slice(eq + 1), path: '/', secure: false, maxAge: null };
            for (const attribute of attributes) {
                const [key, value] = attribute.split('=');
                if (/^path$/i.test(key)) cookie.path = value;
                else if (/^max-age$/i.test(key)) cookie.maxAge = Number(value);
                else if (/^secure$/i.test(key)) cookie.secure = true;
            }
            // Pedido sem cifra não grava cookie Secure (regra do navegador).
            if (cookie.secure && !seguro) continue;
            const key = `${cookie.name}|${cookie.path}`;
            if (cookie.maxAge !== null && cookie.maxAge <= 0) {
                this.cookies.delete(key);
                continue;
            }
            this.cookies.set(key, { ...cookie, expiresAt: cookie.maxAge === null ? Infinity : this.clock.agora + cookie.maxAge * 1000 });
        }
    }

    cabecalho(caminho, { seguro = false } = {}) {
        const pathOnly = caminho.split('?')[0];
        return [...this.cookies.values()]
            .filter(cookie => cookie.expiresAt > this.clock.agora && (!cookie.secure || seguro) && pathMatches(pathOnly, cookie.path))
            .sort((a, b) => b.path.length - a.path.length)
            .map(cookie => `${cookie.name}=${cookie.value}`)
            .join('; ');
    }

    valor(name, cookiePath) {
        const cookie = this.cookies.get(`${name}|${cookiePath}`);
        return cookie && cookie.expiresAt > this.clock.agora ? cookie.value : undefined;
    }

    async pedir(app, caminho, { headers = {}, seguro = false } = {}) {
        let req = request(app).get(caminho);
        const cookie = this.cabecalho(caminho, { seguro });
        if (cookie) req = req.set('Cookie', cookie);
        for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
        const res = await req;
        this.receber(res, { seguro });
        return res;
    }
}

// ------------------------------------------------------------------ apps

const clock = { agora: Date.now() };

// O que a entrega do arquivo vai fazer no N4b: a primeira credencial dos cookies que passa
// na conferência de hoje do tipo.
const CHECKS = {
    professor: (raw, now) => checkAdminSessionToken(raw, now),
    aluno: (raw, now) => checkStudentSessionToken(raw, now),
    previa: (raw, now) => checkPreviewToken(raw, now),
};

function deliverFile(req, res) {
    const credenciais = fileAccessCredentials(req, { agora: clock.agora });
    for (const item of credenciais) {
        const check = CHECKS[item.tipo](item.credencial, clock.agora);
        if (check.ok) return res.json({ tipo: item.tipo, email: check.email || check.student.email });
    }
    return res.status(401).json({ error: 'Autenticação necessária para acessar este arquivo.' });
}

function echo(req, res) {
    res.json({ cookie: req.headers.cookie || '' });
}

function buildApp(deps) {
    const app = express();
    app.use(createFileAccessCookieMiddleware({ relogio: () => clock.agora, ...deps }));
    app.get('/api/ping', echo);
    app.get('/api/student/painel', echo);
    app.get('/pagina-web/*rest', echo);
    app.get('/uploads/:filename', deliverFile);
    app.get('/imagens/*rest', deliverFile);
    app.get('/', echo);
    app.get('/uploadsx/:filename', echo);
    // A apostila em Markdown que a tela busca com o cabeçalho (ModulosPage, EditorPage).
    app.get('/conteudo/*rest', echo);
    return app;
}

const realApp = () => buildApp({ checkAdminSessionToken, checkStudentSessionToken, checkPreviewToken });

// Conferências de mentira (para contar chamadas e forçar respostas).
function stubDeps(valid = {}) {
    const calls = { professor: 0, aluno: 0, previa: 0 };
    const make = tipo => raw => {
        calls[tipo] += 1;
        return { ok: (valid[tipo] || []).includes(raw) };
    };
    return {
        calls,
        deps: { checkAdminSessionToken: make('professor'), checkStudentSessionToken: make('aluno'), checkPreviewToken: make('previa') },
    };
}

function setCookies(res) {
    return res.headers['set-cookie'] || [];
}

function cookieValue(lines, name, cookiePath) {
    const line = lines.find(item => item.startsWith(`${name}=`) && item.includes(`; Path=${cookiePath};`));
    return line ? line.slice(name.length + 1, line.indexOf(';')) : undefined;
}

// ------------------------------------------------------------------ dados

function seed() {
    const now = clock.agora;
    db.memory.config = { ...(db.memory.config || {}), settings: {} };
    db.memory.admins = [
        { email: ADMIN, name: 'Admin', role: 'admin', password: db.hashPassword('Senha-adm-2026') },
        { email: PROF2, name: 'Outro', role: 'admin', password: db.hashPassword('Senha-prof2-2026') },
    ];
    db.memory.students = [
        { name: 'Ana', email: ANA, status: 'Ativo', password: db.hashPassword('Senha-ana-2026'), classes: [{ name: CLASS, courseId: COURSE }] },
        { name: 'Bia', email: BIA, status: 'Ativo', password: db.hashPassword('Senha-bia-2026'), classes: [{ name: CLASS, courseId: COURSE }] },
    ];
    db.memory.courses = [{ id: COURSE, name: 'Desenvolvimento', structure: [] }];
    db.memory.classes = [{ name: CLASS, courseId: COURSE, releasedItems: {} }];
    db.memory.sessions = {};
    db.memory.adminSessions = {};
    delete db.memory.previewSessions;
    return now;
}

test.before(async () => {
    serverMode.resetForTests();
    await db.init();
});
test.beforeEach(() => {
    clock.agora = Date.now();
    serverMode.resetForTests();
    seed();
});
test.after(async () => {
    serverMode.resetForTests();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

// ------------------------------------------------------------------ middleware

test('[UC-ARQUIVO-002] sem cabeçalho de sessão, o middleware não faz nada (nem confere, nem grava, nem apaga)', async () => {
    const { deps, calls } = stubDeps();
    const app = buildApp(deps);
    const token = sealFileAccess('sessao-qualquer', { tipo: 'professor', agora: clock.agora });
    for (const caminho of ['/api/ping', '/uploads/a.png', '/imagens/x/y.png', '/', '/conteudo/curso/sa1.md']) {
        const res = await request(app).get(caminho).set('Cookie', `iclass_arq_prof=${token}; iclass_arq_aluno=lixo; outro=1`);
        assert.deepEqual(setCookies(res), [], caminho);
        assert.equal(res.headers['cache-control'], undefined, `${caminho}: sem cookie, o Cache-Control fica como está`);
    }
    const empty = await request(app).get('/api/ping').set('x-admin-session', '');
    assert.deepEqual(setCookies(empty), [], 'cabeçalho vazio é o mesmo que sem cabeçalho');
    assert.deepEqual(calls, { professor: 0, aluno: 0, previa: 0 });
});

test('[UC-ARQUIVO-002] pedido da API com a sessão válida recebe o cookie do tipo: só os dois caminhos de arquivo, nenhum outro cookie', async () => {
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    const app = realApp();
    const res = await request(app).get('/api/ping').set('x-admin-session', adminToken);
    const lines = setCookies(res);
    assert.equal(lines.length, 2, lines.join('\n'));
    const prof = cookieValue(lines, 'iclass_arq_prof', '/uploads');
    assert.equal(cookieValue(lines, 'iclass_arq_prof', '/imagens'), prof, 'o mesmo valor nos dois caminhos');
    assert.match(lines[0], /^iclass_arq_prof=fa1\.[A-Za-z0-9_-]+; Path=\/uploads; Max-Age=1800; HttpOnly; SameSite=Strict$/);
    assert.match(lines[1], /^iclass_arq_prof=fa1\.[A-Za-z0-9_-]+; Path=\/imagens; Max-Age=1800; HttpOnly; SameSite=Strict$/);
    assert.equal(res.headers['cache-control'], 'private, no-store', 'resposta com o cookie: nenhum cache guarda');
    const opened = openFileAccess(prof, { agora: clock.agora, tipo: 'professor', caminho: '/uploads/a.png' });
    assert.equal(opened.credencial, adminToken);
    assert.equal(opened.expiraEm, clock.agora + FILE_ACCESS_TTL_MS);

    const aluno = setCookies(await request(app).get('/api/student/painel').set('x-session-token', anaToken));
    assert.deepEqual(aluno.map(line => line.split('=')[0]), ['iclass_arq_aluno', 'iclass_arq_aluno']);
    assert.equal(openFileAccess(cookieValue(aluno, 'iclass_arq_aluno', '/uploads'), { tipo: 'aluno', agora: clock.agora }).credencial, anaToken);

    // Os dois cabeçalhos juntos, num middleware novo: um cookie de cada tipo.
    const both = setCookies(await request(realApp()).get('/api/ping').set('x-admin-session', adminToken).set('x-session-token', anaToken));
    assert.deepEqual(both.map(line => line.split('=')[0]), ['iclass_arq_prof', 'iclass_arq_prof', 'iclass_arq_aluno', 'iclass_arq_aluno']);
    // Só os três nomes do contrato, em qualquer resposta.
    for (const line of [...lines, ...aluno, ...both]) assert.ok(Object.values(FILE_ACCESS_COOKIES).includes(line.split('=')[0]), line);
});

test('[UC-ARQUIVO-002] renova só quando falta menos da metade do prazo; com folga, nenhum Set-Cookie', async () => {
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const app = realApp();
    const nav = new Navegador(clock);
    const start = clock.agora;
    const first = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.equal(setCookies(first).length, 2);
    const firstValue = nav.valor('iclass_arq_prof', '/uploads');

    clock.agora = start + 60 * 1000;
    const fresh = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.deepEqual(setCookies(fresh), [], 'a memória das entregas diz que o cookie desta sessão ainda tem folga');
    assert.equal(fresh.body.cookie, '', 'a API não recebe cookie nenhum do IClass');
    assert.equal(fresh.headers['cache-control'], undefined, 'sem Set-Cookie, o Cache-Control fica como está');
    // A apostila .md que a tela busca com o cabeçalho também não renova com folga (antes,
    // sem a marca de /api, entregava de novo a cada busca).
    for (const caminho of ['/conteudo/curso/sa1.md', '/', '/data.js']) {
        const res = await nav.pedir(app, caminho, { headers: { 'x-admin-session': adminToken } });
        assert.deepEqual(setCookies(res), [], caminho);
    }

    clock.agora = start + HALF;
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } })), [], 'exatamente metade: ainda não');
    assert.deepEqual(setCookies(await nav.pedir(app, '/conteudo/curso/sa1.md', { headers: { 'x-admin-session': adminToken } })), []);

    clock.agora = start + HALF + 1;
    const renewed = await nav.pedir(app, '/conteudo/curso/sa1.md', { headers: { 'x-admin-session': adminToken } });
    assert.equal(setCookies(renewed).length, 2, 'menos da metade: renova (em qualquer pedido com o cabeçalho)');
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } })), [], 'renovado: o pedido seguinte não entrega de novo');
    const renewedValue = nav.valor('iclass_arq_prof', '/uploads');
    assert.notEqual(renewedValue, firstValue);
    assert.equal(openFileAccess(renewedValue, { agora: clock.agora, tipo: 'professor' }).expiraEm, clock.agora + FILE_ACCESS_TTL_MS);

    // Download de /uploads com o cabeçalho (fetch da tela): o próprio cookie diz a folga.
    clock.agora += 60 * 1000;
    const download = await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': adminToken } });
    assert.equal(download.status, 200);
    assert.deepEqual(setCookies(download), []);
    clock.agora += HALF;
    assert.equal(setCookies(await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': adminToken } })).length, 2);
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } })), [], 'a entrega do download entra na memória');
});

test('[UC-ARQUIVO-002] renova quando a sessão mudou; a memória das entregas é de cada middleware (reiniciar entrega de novo) e tem limite', async () => {
    const { deps } = stubDeps({ aluno: ['sessao-ana', 'sessao-bia', 'sessao-caio'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    assert.equal(setCookies(await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-ana' } })).length, 2);
    const ana = nav.valor('iclass_arq_aluno', '/uploads');
    const changed = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } });
    assert.equal(setCookies(changed).length, 2, 'outra sessão do mesmo tipo: troca o cookie');
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/imagens'), { agora: clock.agora }).credencial, 'sessao-bia');
    assert.notEqual(nav.valor('iclass_arq_aluno', '/uploads'), ana);
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } })), [], 'a mesma sessão com folga: nada');

    // IClass reiniciado (middleware novo, memória e chave novas): o primeiro pedido entrega.
    const restarted = buildApp(deps);
    assert.equal(setCookies(await nav.pedir(restarted, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } })).length, 2);
    assert.deepEqual(setCookies(await nav.pedir(restarted, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } })), []);

    // Memória cheia: sai a entrega mais antiga, e a sessão dela recebe de novo (errar para o
    // lado de entregar); as outras continuam lembradas.
    const small = buildApp({ ...deps, maxEntregas: 2 });
    for (const sessao of ['sessao-ana', 'sessao-bia']) {
        assert.equal(setCookies(await request(small).get('/api/student/painel').set('x-session-token', sessao)).length, 2, sessao);
    }
    assert.equal(setCookies(await request(small).get('/api/student/painel').set('x-session-token', 'sessao-caio')).length, 2);
    assert.deepEqual(setCookies(await request(small).get('/api/student/painel').set('x-session-token', 'sessao-bia')), [], 'a Bia continua lembrada');
    assert.deepEqual(setCookies(await request(small).get('/api/student/painel').set('x-session-token', 'sessao-caio')), []);
    assert.equal(setCookies(await request(small).get('/api/student/painel').set('x-session-token', 'sessao-ana')).length, 2, 'a Ana, a mais antiga, saiu da memória');
    const all = { checkAdminSessionToken() {}, checkStudentSessionToken() {}, checkPreviewToken() {} };
    for (const maxEntregas of [0, -1, 1.5, 1000001, '10']) {
        assert.throws(() => createFileAccessCookieMiddleware({ ...all, maxEntregas }), TypeError, String(maxEntregas));
    }
});

test('[UC-ARQUIVO-002] limite conhecido: cookie perdido sem a sessão mudar (apagado, ou outro IClass no mesmo endereço) volta no download com o cabeçalho ou na renovação', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    const start = clock.agora;
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } });
    // Outro IClass no mesmo endereço, em outra porta (o cookie não separa portas), grava o
    // seu: outro processo, outra chave.
    const child = spawnSync(process.execPath, ['-e', [
        `const f = require(${JSON.stringify(path.join(__dirname, '..', '..', 'backend', 'utils', 'fileAccessToken.js'))});`,
        `process.stdout.write(f.fileAccessSetCookie('professor', f.sealFileAccess('sessao-outro-iclass', { tipo: 'professor', agora: ${clock.agora} })).join('\\n'));`,
    ].join('\n')], { encoding: 'utf8', timeout: 30000, env: { ...process.env, ICLASS_MODO: '' } });
    assert.equal(child.status, 0, child.stderr);
    nav.receber({ headers: { 'set-cookie': child.stdout.split('\n') } });
    assert.equal(nav.cabecalho('/uploads/a.png').split('; ').length, 1, 'o navegador guarda só um cookie por nome e caminho');
    assert.equal((await nav.pedir(app, '/uploads/a.png')).status, 401, 'o cookie de outro processo não abre aqui');
    // O pedido da API não mostra o cookie: a memória ainda diz que este navegador tem o daqui.
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } })), []);
    // No download com o cabeçalho, o próprio cookie mostra que não é o desta sessão: entrega.
    const download = await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': 'sessao-prof' } });
    assert.equal(setCookies(download).length, 2);
    assert.equal(openFileAccess(nav.valor('iclass_arq_prof', '/uploads'), { agora: clock.agora }).credencial, 'sessao-prof');
    // Cookie apagado à mão: volta na renovação da metade do prazo.
    nav.cookies.clear();
    clock.agora = start + HALF + 1;
    assert.equal(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } })).length, 2);
    assert.ok(nav.valor('iclass_arq_prof', '/imagens'));
});

test('[UC-ARQUIVO-002] Set-Cookie que não chegou à resposta não entra na memória: o próximo pedido entrega de novo', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'] });
    const errors = [];
    const app = express();
    app.use((req, res, next) => {
        // Uma resposta que já saiu (headersSent) e uma em que o append falha.
        if (req.path === '/enviada') Object.defineProperty(res, 'headersSent', { value: true });
        if (req.path === '/falha') res.append = () => { throw new Error('append quebrado'); };
        next();
    });
    app.use(createFileAccessCookieMiddleware({ ...deps, relogio: () => clock.agora, onError: error => errors.push(error.message) }));
    app.use((req, res) => res.status(200).end('ok'));
    const sent = await request(app).get('/enviada').set('x-admin-session', 'sessao-prof');
    assert.equal(sent.status, 200);
    const broken = await request(app).get('/falha').set('x-admin-session', 'sessao-prof');
    assert.equal(broken.status, 200);
    assert.deepEqual(errors, ['append quebrado']);
    assert.equal(setCookies(await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof')).length, 2, 'nenhuma das duas entrou na memória');
    assert.deepEqual(setCookies(await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof')), []);
});

test('[UC-ARQUIVO-002] resposta com o cookie sai com no-store (nenhum cache guarda); quem já pôs no-store fica como está; sem cookie, nada muda', async () => {
    const { deps } = stubDeps({ aluno: ['sessao-ana'], professor: ['sessao-prof'] });
    const app = express();
    app.use((req, res, next) => {
        if (req.path === '/publico') res.set('Cache-Control', 'public, max-age=600');
        if (req.path === '/api/ja') res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        next();
    });
    app.use(createFileAccessCookieMiddleware({ ...deps, relogio: () => clock.agora }));
    app.use((req, res) => res.json({ ok: true }));
    const cached = await request(app).get('/publico').set('x-session-token', 'sessao-ana');
    assert.equal(setCookies(cached).length, 2);
    assert.equal(cached.headers['cache-control'], 'private, no-store', 'o cache público sai quando a resposta leva o cookie');
    const already = await request(app).get('/api/ja').set('x-admin-session', 'sessao-prof');
    assert.equal(setCookies(already).length, 2);
    assert.equal(already.headers['cache-control'], 'no-store, no-cache, must-revalidate, private');
    const cleared = await request(app).get('/publico').set('x-admin-session', 'sessao-invalida');
    assert.ok(setCookies(cleared).every(line => line.includes('Max-Age=0')));
    assert.equal(cleared.headers['cache-control'], 'private, no-store', 'apagar também');
    // Com folga (nenhum Set-Cookie) e sem cabeçalho: o Cache-Control da rota fica.
    const quiet = await request(app).get('/publico').set('x-session-token', 'sessao-ana');
    assert.deepEqual(setCookies(quiet), []);
    assert.equal(quiet.headers['cache-control'], 'public, max-age=600');
    assert.equal((await request(app).get('/publico')).headers['cache-control'], 'public, max-age=600');
});

test('[UC-ARQUIVO-002] cabeçalho com sessão inválida apaga o cookie daquele tipo (Max-Age=0) e não mexe nos outros', async () => {
    const { deps, calls } = stubDeps({ professor: ['sessao-prof'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } });
    nav.receber({ headers: { 'set-cookie': [`iclass_arq_aluno=${sealFileAccess('sessao-velha', { tipo: 'aluno', agora: clock.agora })}; Path=/uploads; Max-Age=1800`] } });

    const res = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof', 'x-session-token': 'sessao-vencida' } });
    assert.deepEqual(setCookies(res), [
        'iclass_arq_aluno=; Path=/uploads; Max-Age=0; HttpOnly; SameSite=Strict',
        'iclass_arq_aluno=; Path=/imagens; Max-Age=0; HttpOnly; SameSite=Strict',
    ]);
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined, 'o navegador apagou o do aluno');
    assert.ok(nav.valor('iclass_arq_prof', '/uploads'), 'o do professor continua');

    // Valor comprido demais nem passa pela conferência: apaga direto.
    const before = calls.aluno;
    const long = await request(app).get('/api/ping').set('x-session-token', 'x'.repeat(600));
    assert.equal(setCookies(long).length, 2);
    assert.ok(setCookies(long).every(line => line.includes('Max-Age=0')));
    assert.equal(calls.aluno, before);
    // Sessão de verdade encerrada (Sair): o próximo pedido com ela apaga.
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const real = realApp();
    const realNav = new Navegador(clock);
    await realNav.pedir(real, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.ok(realNav.valor('iclass_arq_prof', '/imagens'));
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now: clock.agora });
    const after = await realNav.pedir(real, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.ok(setCookies(after).every(line => line.includes('Max-Age=0')));
    assert.equal(realNav.valor('iclass_arq_prof', '/imagens'), undefined);
});

test('[UC-ARQUIVO-002] apagar o cookie de um tipo esquece as entregas do tipo: a outra conta do mesmo tipo no mesmo navegador recebe o cookie de novo', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'], aluno: ['sessao-bia'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof', 'x-session-token': 'sessao-bia' } });
    assert.ok(nav.valor('iclass_arq_aluno', '/uploads'));
    // A aba esquecida da Ana (sessão que já não vale) faz um pedido no mesmo navegador: o
    // Max-Age=0 apaga o cookie do aluno, que era o da Bia.
    const stale = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-ana-encerrada' } });
    assert.ok(setCookies(stale).every(line => line.startsWith('iclass_arq_aluno=;')));
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined);
    // O próximo pedido da Bia recebe de novo (sem esperar a metade do prazo).
    const again = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } });
    assert.equal(setCookies(again).length, 2);
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/imagens'), { agora: clock.agora }).credencial, 'sessao-bia');
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-bia' } })), []);
    // O do professor, que não foi apagado, continua lembrado.
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } })), []);
    assert.ok(nav.valor('iclass_arq_prof', '/uploads'));
});

test('[UC-ARQUIVO-002] Secure: no modo local só no pedido cifrado; no modo servidor sempre', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'] });
    const plain = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof'));
    assert.ok(plain.every(line => !line.includes('Secure')), 'modo local por http: sem Secure');
    const forcedSecure = setCookies(await request(buildApp({ ...deps, isSecure: () => true })).get('/api/ping').set('x-admin-session', 'sessao-prof'));
    assert.ok(forcedSecure.every(line => line.endsWith('; Secure')), 'pedido cifrado: Secure');
    const proxyHeader = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof').set('x-forwarded-proto', 'https'));
    assert.ok(proxyHeader.every(line => !line.includes('Secure')), 'no modo local, o cabeçalho do proxy não conta');

    process.env.ICLASS_MODO = 'servidor';
    process.env.ICLASS_URL_PUBLICA = 'https://iclass.escola.com.br';
    serverMode.resetForTests();
    try {
        const server = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof'));
        assert.equal(server.length, 2);
        assert.ok(server.every(line => line.endsWith('; Secure')), 'modo servidor: sempre Secure');
        const cleared = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'outra'));
        assert.ok(cleared.every(line => line.includes('Max-Age=0') && line.endsWith('; Secure')), 'apagar também com Secure');
    } finally {
        delete process.env.ICLASS_MODO;
        delete process.env.ICLASS_URL_PUBLICA;
        serverMode.resetForTests();
    }
});

test('[UC-ARQUIVO-002] erro numa conferência não derruba o pedido nem tira o cookie dos outros tipos; dependência faltando é recusada ao criar', async () => {
    const errors = [];
    const app = buildApp({
        checkAdminSessionToken: () => { throw new Error('falha de teste'); },
        checkStudentSessionToken: raw => ({ ok: raw === 'sessao-ana' }),
        checkPreviewToken: () => ({ ok: false }),
        onError: (error, req) => { errors.push([error.message, req.path]); throw new Error('o registro também falha'); },
    });
    const res = await request(app).get('/api/ping').set('x-admin-session', 'qualquer').set('x-session-token', 'sessao-ana');
    assert.equal(res.status, 200);
    assert.deepEqual(setCookies(res).map(line => line.split('=')[0]), ['iclass_arq_aluno', 'iclass_arq_aluno']);
    assert.deepEqual(errors, [['falha de teste', '/api/ping']]);
    // Sem onError, o erro some em silêncio (o pedido segue).
    const quiet = buildApp({ checkAdminSessionToken: () => { throw new Error('x'); }, checkStudentSessionToken: () => ({}), checkPreviewToken: () => null });
    assert.equal((await request(quiet).get('/api/ping').set('x-admin-session', 'a').set('x-preview-session', 'b')).status, 200);

    assert.throws(() => createFileAccessCookieMiddleware(), /checkAdminSessionToken/);
    assert.throws(() => createFileAccessCookieMiddleware({ checkAdminSessionToken() {}, checkStudentSessionToken() {} }), /checkPreviewToken/);
    const all = { checkAdminSessionToken() {}, checkStudentSessionToken() {}, checkPreviewToken() {} };
    for (const prazoMs of [0, 999, 1.5, 25 * 3600000, '1800000']) {
        assert.throws(() => createFileAccessCookieMiddleware({ ...all, prazoMs }), TypeError, String(prazoMs));
    }
    assert.equal(typeof createFileAccessCookieMiddleware({ ...all, prazoMs: 60000 }), 'function');
});

test('[UC-ARQUIVO-002] prazo dado ao middleware vale para o token, o Max-Age e a regra da metade', async () => {
    const { deps } = stubDeps({ previa: ['token-previa'] });
    const app = buildApp({ ...deps, prazoMs: 10 * 60 * 1000 });
    const nav = new Navegador(clock);
    const start = clock.agora;
    const lines = setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-preview-session': 'token-previa' } }));
    assert.ok(lines.every(line => line.includes('Max-Age=600')), lines.join('\n'));
    assert.equal(openFileAccess(nav.valor('iclass_arq_previa', '/uploads'), { agora: start, tipo: 'previa' }).expiraEm, start + 600000);
    clock.agora = start + 300000;
    assert.deepEqual(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-preview-session': 'token-previa' } })), []);
    clock.agora = start + 300001;
    assert.equal(setCookies(await nav.pedir(app, '/api/ping', { headers: { 'x-preview-session': 'token-previa' } })).length, 2);
});

// ------------------------------------------------------------------ credenciais

test('[UC-ARQUIVO-003] credenciais só em /uploads e /imagens, na ordem professor, aluno e prévia; com vista=previa, só a da prévia', () => {
    const now = clock.agora;
    const prof = sealFileAccess('cred-prof', { tipo: 'professor', agora: now });
    const aluno = sealFileAccess('cred-aluno', { tipo: 'aluno', agora: now });
    const previa = sealFileAccess('cred-previa', { tipo: 'previa', agora: now });
    const cookie = `iclass_arq_previa=${previa}; iclass_arq_aluno=${aluno}; outro=1; iclass_arq_prof=${prof}`;
    const req = (url, query = {}) => ({ originalUrl: url, headers: { cookie }, query });
    const tipos = list => list.map(item => `${item.tipo}:${item.credencial}`);

    assert.deepEqual(tipos(fileAccessCredentials(req('/uploads/a.png'), { agora: now })), ['professor:cred-prof', 'aluno:cred-aluno', 'previa:cred-previa']);
    assert.deepEqual(fileAccessCredentials(req('/uploads/a.png'), { agora: now })[0].expiraEm, now + FILE_ACCESS_TTL_MS);
    assert.deepEqual(tipos(fileAccessCredentials(req('/imagens/fecop/a.png'), { agora: now, vista: 'previa' })), ['previa:cred-previa']);
    assert.deepEqual(tipos(fileAccessCredentials(req('/imagens/a.png?vista=previa', { vista: 'previa' }), { agora: now })), ['previa:cred-previa'], 'vista do ?vista= do pedido');
    assert.deepEqual(tipos(fileAccessCredentials(req('/imagens/a.png', { vista: ['aluno', 'previa'] }), { agora: now })), ['previa:cred-previa'], 'repetido: vale o último');
    assert.equal(fileAccessCredentials(req('/imagens/a.png', { vista: 'outra' }), { agora: now }).length, 3, 'marcador desconhecido: ordem de sempre');
    // vista=previa sem o cookie da prévia: nada (nunca cai na sessão do painel).
    const noPreview = { originalUrl: '/uploads/a.png?vista=previa', headers: { cookie: `iclass_arq_prof=${prof}` }, query: { vista: 'previa' } };
    assert.deepEqual(fileAccessCredentials(noPreview, { agora: now }), []);
    // Fora dos arquivos, nada (mesmo com os cookies no pedido).
    for (const url of ['/api/admin/students', '/', '/pagina-web/t/index.html', '/uploadsx/a.png', '/uploads/../api/x']) {
        assert.deepEqual(fileAccessCredentials(req(url), { agora: now }), [], url);
    }
    // Cookie de um tipo com o nome de outro (o do aluno posto no nome do professor) não abre.
    const swapped = { originalUrl: '/uploads/a.png', headers: { cookie: `iclass_arq_prof=${aluno}` }, query: {} };
    assert.deepEqual(fileAccessCredentials(swapped, { agora: now }), []);
    // Outro nome, o token vencido, o de outro escopo e o lixo não contam; o primeiro que abre vale.
    const expired = sealFileAccess('cred-velha', { tipo: 'professor', agora: now - FILE_ACCESS_TTL_MS });
    const otherScope = sealFileAccess('cred-outra', { tipo: 'professor', agora: now, escopo: '/uploads/b.png' });
    const mixed = { originalUrl: '/uploads/a.png', headers: { cookie: `iclass_arq_prof=lixo; iclass_arq_prof=${expired}; iclass_arq_prof=${otherScope}; iclass_arq_prof_x=${prof}; iclass_arq_prof=${prof}; iclass_arq_prof=${sealFileAccess('cred-depois', { tipo: 'professor', agora: now })}` }, query: {} };
    assert.deepEqual(tipos(fileAccessCredentials(mixed, { agora: now })), ['professor:cred-prof']);
    // Entradas estranhas: [] sem exceção.
    for (const value of [undefined, null, {}, { headers: {} }, { headers: { cookie: 42 } }, { originalUrl: 42, headers: { cookie } }]) {
        assert.deepEqual(fileAccessCredentials(value, { agora: now }), []);
    }
    // Pedido do Express montado em outro lugar: vale o caminho original (req.originalUrl).
    assert.equal(fileAccessCredentials({ originalUrl: '/uploads/a.png', url: '/a.png', path: '/a.png', headers: { cookie }, query: {} }, { agora: now }).length, 3);
});

test('[UC-ARQUIVO-003] presa à sessão viva: depois do Sair, da revogação, da troca de senha ou da conta desativada, o cookie guardado não abre mais nada', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'professor', email: ADMIN }, 'o <img> sem cabeçalho abre pelo cookie');
    assert.equal((await nav.pedir(app, '/imagens/fecop/cap1/x.png')).status, 200);
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now: clock.agora });
    assert.ok(nav.valor('iclass_arq_prof', '/uploads'), 'o navegador ainda guarda o cookie');
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401, 'depois do Sair, não abre');

    // "Sair dos outros aparelhos" / troca de senha do professor (revokeAdminSessions).
    const second = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': second } });
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 200);
    revokeAdminSessions(db.memory, ADMIN, { reason: 'password_changed', now: clock.agora });
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401);

    // Conta de professor apagada.
    const third = createAdminSession(db.memory, PROF2, { now: clock.agora });
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': third } });
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).body.email, PROF2);
    db.memory.admins = db.memory.admins.filter(item => item.email !== PROF2);
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401);

    // Aluno: Sair, conta desativada e senha redefinida pelo professor.
    const student = new Navegador(clock);
    let anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    await student.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    assert.deepEqual((await student.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: ANA });
    revokeStudentSession(db.memory, ANA, { reason: 'logout', now: clock.agora });
    assert.equal((await student.pedir(app, '/uploads/a.pdf')).status, 401);

    anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    await student.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    assert.equal((await student.pedir(app, '/uploads/a.pdf')).status, 200);
    db.memory.students.find(item => item.email === ANA).status = 'Inativo';
    assert.equal((await student.pedir(app, '/uploads/a.pdf')).status, 401);
    db.memory.students.find(item => item.email === ANA).status = 'Ativo';
    assert.equal((await student.pedir(app, '/uploads/a.pdf')).status, 200);
    db.memory.students.find(item => item.email === ANA).sessionsInvalidBefore = clock.agora + 1;
    assert.equal((await student.pedir(app, '/uploads/a.pdf')).status, 401, 'senha redefinida pelo professor');

    // Prazo do cookie: depois dos 30 min sem pedido da API, o navegador já não manda nada.
    const late = new Navegador(clock);
    const bia = createStudentSession(db.memory, BIA, { now: clock.agora });
    await late.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia } });
    clock.agora += FILE_ACCESS_TTL_MS;
    assert.equal(late.cabecalho('/uploads/a.pdf'), '');
    assert.equal((await late.pedir(app, '/uploads/a.pdf')).status, 401);
});

test('[UC-ARQUIVO-003] duas contas no mesmo navegador: professor antes do aluno, o do aluno nunca abre como professor, e dois alunos em seguida ficam com o da última sessão', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'professor', email: ADMIN }, 'sem marcador: professor primeiro');
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now: clock.agora });
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: ANA }, 'professor saiu: vale a do aluno');

    // A sessão do aluno nunca passa na conferência do professor, nem com o cookie trocado de nome.
    const aluno = nav.valor('iclass_arq_aluno', '/uploads');
    assert.equal(checkAdminSessionToken(anaToken).ok, false);
    const swapped = await request(app).get('/uploads/a.pdf').set('Cookie', `iclass_arq_prof=${aluno}`);
    assert.equal(swapped.status, 401);

    // Dois alunos em seguida no computador da sala: a Ana sai e a Bia entra.
    const sala = new Navegador(clock);
    const ana2 = createStudentSession(db.memory, ANA, { now: clock.agora });
    await sala.pedir(app, '/api/student/painel', { headers: { 'x-session-token': ana2 } });
    const anaCookie = sala.valor('iclass_arq_aluno', '/uploads');
    assert.equal((await sala.pedir(app, '/uploads/a.pdf')).body.email, ANA);
    revokeStudentSession(db.memory, ANA, { reason: 'logout', now: clock.agora });
    const bia = createStudentSession(db.memory, BIA, { now: clock.agora });
    const swap = await sala.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia } });
    assert.equal(setCookies(swap).length, 2, 'o cookie é trocado no primeiro pedido da Bia');
    assert.notEqual(sala.valor('iclass_arq_aluno', '/uploads'), anaCookie);
    assert.deepEqual((await sala.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: BIA });
    // O cookie da Ana (copiado antes) não abre mais nada.
    assert.equal((await request(app).get('/uploads/a.pdf').set('Cookie', `iclass_arq_aluno=${anaCookie}`)).status, 401);

    // Sem a Ana sair, em outro computador: a Bia entra (cada entrada é uma sessão nova), o
    // pedido seguinte dela troca o cookie, e o navegador só manda o da Bia.
    const semSair = new Navegador(clock);
    const ana3 = createStudentSession(db.memory, ANA, { now: clock.agora });
    await semSair.pedir(app, '/api/student/painel', { headers: { 'x-session-token': ana3 } });
    const bia3 = createStudentSession(db.memory, BIA, { now: clock.agora });
    const troca = await semSair.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia3 } });
    assert.equal(setCookies(troca).length, 2);
    assert.equal(semSair.cabecalho('/uploads/a.pdf').split('; ').length, 1);
    assert.deepEqual((await semSair.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: BIA });
    assert.equal(checkStudentSessionToken(ana3).ok, true, 'a sessão da Ana segue viva no servidor');
    assert.equal((await request(app).get('/uploads/a.pdf').set('Cookie', semSair.cabecalho('/uploads/a.pdf'))).body.email, BIA, 'e nada da Ana vaza para a Bia');
});

test('[UC-ARQUIVO-003] prévia como aluno: com vista=previa só o cookie da prévia (o aluno virtual da turma); prévia encerrada não cai na sessão do painel', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const account = db.memory.admins.find(item => item.email === ADMIN);
    const { token: previewToken } = createPreviewSession(db.memory, {
        adminToken, courseId: COURSE, studentClass: CLASS, accountStamp: accountStamp(account), now: clock.agora,
    });
    assert.equal(checkPreviewToken(previewToken, clock.agora).ok, true, 'a prévia de teste vale');
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    const portal = await nav.pedir(app, '/api/student/painel', { headers: { 'x-preview-session': previewToken } });
    assert.deepEqual(setCookies(portal).map(line => line.split('=')[0]), ['iclass_arq_previa', 'iclass_arq_previa']);

    const asStudent = await nav.pedir(app, '/imagens/fecop/figura.png?vista=previa');
    assert.equal(asStudent.body.tipo, 'previa');
    assert.match(asStudent.body.email, /@previa\.invalid$/);
    assert.deepEqual((await nav.pedir(app, '/imagens/fecop/figura.png')).body, { tipo: 'professor', email: ADMIN }, 'sem marcador: o painel');

    endPreviewSession(db.memory, previewToken);
    assert.equal((await nav.pedir(app, '/imagens/fecop/figura.png?vista=previa')).status, 401, 'prévia encerrada: nada, sem cair no professor');
    const ended = await nav.pedir(app, '/api/student/painel', { headers: { 'x-preview-session': previewToken } });
    assert.ok(setCookies(ended).every(line => line.startsWith('iclass_arq_') && line.includes('Max-Age=0')));
    assert.equal(nav.valor('iclass_arq_previa', '/uploads'), undefined);
    assert.ok(nav.valor('iclass_arq_prof', '/uploads'), 'o do professor continua');
});

test('[UC-ARQUIVO-003] a API, as páginas e a apostila web não recebem cookie nenhum do IClass; só /uploads e /imagens, com os três nomes', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'], aluno: ['sessao-ana'], previa: ['token-previa'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof', 'x-session-token': 'sessao-ana', 'x-preview-session': 'token-previa' } });
    const credentialNames = Object.values(FILE_ACCESS_COOKIES);
    const namesSent = header => header.split('; ').filter(Boolean).map(pair => pair.split('=')[0]);

    for (const caminho of ['/api/student/painel', '/api/ping', '/conteudo/curso/sa1.md', '/pagina-web/tok123/index.html',
        '/pagina-web/tok123/uploads/a.png', '/', '/uploadsx/a.png']) {
        const res = await nav.pedir(app, caminho);
        assert.equal(res.body.cookie, '', `${caminho} não recebe cookie nenhum do IClass`);
    }
    for (const caminho of ['/uploads/a.png', '/imagens/fecop/cap1/x.png']) {
        const header = nav.cabecalho(caminho);
        assert.deepEqual(namesSent(header).sort(), [...credentialNames].sort(), caminho);
    }
    // No navegador: só os três nomes, cada um em Path=/uploads e Path=/imagens (nunca Path=/).
    assert.deepEqual([...nav.cookies.values()].map(cookie => `${cookie.name}|${cookie.path}`).sort(),
        credentialNames.flatMap(name => [`${name}|/imagens`, `${name}|/uploads`]).sort());
});
