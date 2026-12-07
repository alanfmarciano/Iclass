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
//   com sessão inválida, nada sem cabeçalho, Secure, no-store na hora do envio (mesmo com
//   a rota trocando o Cache-Control), entrega que só conta quando a resposta termina de
//   sair (pedido cancelado não conta), cabeçalho lixo que não faz reentregar a todos,
//   conferência que devolve Promise recusada, erro que não derruba o pedido, e a entrega
//   por http que não vale para o https (modo local, as duas no mesmo navegador).
// [UC-ARQUIVO-003] credenciais: só em /uploads e /imagens, ordem de uso, vista=previa,
//   presa à sessão viva (Sair, revogação, troca de senha), duas contas no mesmo navegador
//   (o pedido do aluno apaga o cookie de professor esquecido, também com um cabeçalho de
//   outro tipo inválido, e o do professor apaga o de aluno), no máximo 4 tokens abertos por
//   nome, cookie plantado com Path mais longo (duas sessões do mesmo tipo: nenhuma vale), o
//   limite das abas de professor e aluno abertas ao mesmo tempo, e a API, as páginas e a
//   apostila web nunca recebem a credencial.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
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
    fileAccessClearCookie,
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
// Arquivo que só o administrador baixa (como o backup em /uploads).
const ONLY_ADMIN_FILE = 'backup-so-admin.zip';
// Os dois Set-Cookie que apagam o cookie de cada tipo (modo local, pedido sem cifra).
const CLEAR = {
    professor: fileAccessClearCookie('professor'),
    aluno: fileAccessClearCookie('aluno'),
    previa: fileAccessClearCookie('previa'),
};

// ------------------------------------------------------------------ navegador de teste

// O pedido "cifrado" do navegador de teste (o supertest só fala http).
const CIFRADO_NO_TESTE = 'x-teste-cifrado';
const cifradoNoTeste = req => req.headers[CIFRADO_NO_TESTE] === '1';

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
            // Nem troca ou apaga (Max-Age=0) um cookie Secure de mesmo nome cujo caminho
            // cobre o do novo (RFC 6265bis, 5.7: "deixe os cookies Secure em paz").
            if (!seguro && [...this.cookies.values()].some(old => old.secure && old.name === cookie.name
                && old.expiresAt > this.clock.agora && pathMatches(cookie.path, old.path))) continue;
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

    // seguro: o pedido vai pela conexão cifrada (o app de teste com isSecure: cifradoNoTeste
    // vê isso pelo cabeçalho CIFRADO_NO_TESTE; o supertest fala http).
    async pedir(app, caminho, { headers = {}, seguro = false } = {}) {
        let req = request(app).get(caminho);
        const cookie = this.cabecalho(caminho, { seguro });
        if (cookie) req = req.set('Cookie', cookie);
        if (seguro) req = req.set(CIFRADO_NO_TESTE, '1');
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

// Como o sendControlledFile: vale a primeira credencial com a sessão viva, e o arquivo só
// do administrador (o backup) recusa as outras.
function deliverFile(req, res) {
    const credenciais = fileAccessCredentials(req, { agora: clock.agora });
    for (const item of credenciais) {
        const check = CHECKS[item.tipo](item.credencial, clock.agora);
        if (!check.ok) continue;
        if (req.params.filename === ONLY_ADMIN_FILE && item.tipo !== 'professor') {
            return res.status(403).json({ error: 'Arquivo disponível só para o administrador.' });
        }
        return res.json({ tipo: item.tipo, email: check.email || check.student.email });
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

// Os Set-Cookie de um tipo (entregar ou apagar), na ordem em que vieram.
function linesOf(res, tipo) {
    return setCookies(res).filter(line => line.startsWith(`${FILE_ACCESS_COOKIES[tipo]}=`));
}

// Só os que entregam o cookie do tipo (sem os Max-Age=0).
function delivered(res, tipo) {
    return linesOf(res, tipo).filter(line => !line.includes('; Max-Age=0;'));
}

function cookieNames(res) {
    return setCookies(res).map(line => line.split('=')[0]);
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
    const lines = delivered(res, 'professor');
    assert.equal(lines.length, 2, setCookies(res).join('\n'));
    const prof = cookieValue(lines, 'iclass_arq_prof', '/uploads');
    assert.equal(cookieValue(lines, 'iclass_arq_prof', '/imagens'), prof, 'o mesmo valor nos dois caminhos');
    assert.match(lines[0], /^iclass_arq_prof=fa1\.[A-Za-z0-9_-]+; Path=\/uploads; Max-Age=1800; HttpOnly; SameSite=Strict$/);
    assert.match(lines[1], /^iclass_arq_prof=fa1\.[A-Za-z0-9_-]+; Path=\/imagens; Max-Age=1800; HttpOnly; SameSite=Strict$/);
    // O pedido do professor (sem a sessão de aluno) também apaga o cookie de aluno deste navegador.
    assert.deepEqual(setCookies(res), [...lines, ...CLEAR.aluno]);
    assert.equal(res.headers['cache-control'], 'private, no-store', 'resposta com o cookie: nenhum cache guarda');
    const opened = openFileAccess(prof, { agora: clock.agora, tipo: 'professor', caminho: '/uploads/a.png' });
    assert.equal(opened.credencial, adminToken);
    assert.equal(opened.expiraEm, clock.agora + FILE_ACCESS_TTL_MS);

    const alunoRes = await request(app).get('/api/student/painel').set('x-session-token', anaToken);
    const aluno = delivered(alunoRes, 'aluno');
    // O pedido do aluno (sem a do professor e sem a da prévia) apaga os cookies de professor e da prévia.
    assert.deepEqual(setCookies(alunoRes), [...CLEAR.professor, ...aluno, ...CLEAR.previa]);
    assert.equal(aluno.length, 2);
    assert.equal(openFileAccess(cookieValue(aluno, 'iclass_arq_aluno', '/uploads'), { tipo: 'aluno', agora: clock.agora }).credencial, anaToken);

    // Os dois cabeçalhos juntos, num middleware novo: um cookie de cada tipo, nada apagado.
    const both = setCookies(await request(realApp()).get('/api/ping').set('x-admin-session', adminToken).set('x-session-token', anaToken));
    assert.deepEqual(both.map(line => line.split('=')[0]), ['iclass_arq_prof', 'iclass_arq_prof', 'iclass_arq_aluno', 'iclass_arq_aluno']);
    assert.ok(both.every(line => !line.includes('Max-Age=0')));
    // Só os três nomes do contrato, em qualquer resposta.
    for (const line of [...setCookies(res), ...setCookies(alunoRes), ...both]) assert.ok(Object.values(FILE_ACCESS_COOKIES).includes(line.split('=')[0]), line);
});

test('[UC-ARQUIVO-002] renova só quando falta menos da metade do prazo; com folga, nenhum Set-Cookie do tipo', async () => {
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const app = realApp();
    const nav = new Navegador(clock);
    const start = clock.agora;
    const first = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.equal(delivered(first, 'professor').length, 2);
    const firstValue = nav.valor('iclass_arq_prof', '/uploads');

    clock.agora = start + 60 * 1000;
    const fresh = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.deepEqual(setCookies(fresh), CLEAR.aluno, 'a memória das entregas diz que o cookie desta sessão ainda tem folga (só sai o de aluno)');
    assert.equal(fresh.body.cookie, '', 'a API não recebe cookie nenhum do IClass');
    // A apostila .md que a tela busca com o cabeçalho também não renova com folga (antes,
    // sem a marca de /api, entregava de novo a cada busca).
    for (const caminho of ['/conteudo/curso/sa1.md', '/', '/data.js']) {
        const res = await nav.pedir(app, caminho, { headers: { 'x-admin-session': adminToken } });
        assert.deepEqual(linesOf(res, 'professor'), [], caminho);
    }

    clock.agora = start + HALF;
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } }), 'professor'), [], 'exatamente metade: ainda não');
    assert.deepEqual(linesOf(await nav.pedir(app, '/conteudo/curso/sa1.md', { headers: { 'x-admin-session': adminToken } }), 'professor'), []);

    clock.agora = start + HALF + 1;
    const renewed = await nav.pedir(app, '/conteudo/curso/sa1.md', { headers: { 'x-admin-session': adminToken } });
    assert.equal(delivered(renewed, 'professor').length, 2, 'menos da metade: renova (em qualquer pedido com o cabeçalho)');
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } }), 'professor'), [], 'renovado: o pedido seguinte não entrega de novo');
    const renewedValue = nav.valor('iclass_arq_prof', '/uploads');
    assert.notEqual(renewedValue, firstValue);
    assert.equal(openFileAccess(renewedValue, { agora: clock.agora, tipo: 'professor' }).expiraEm, clock.agora + FILE_ACCESS_TTL_MS);

    // Download de /uploads com o cabeçalho (fetch da tela): o próprio cookie diz a folga.
    clock.agora += 60 * 1000;
    const download = await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': adminToken } });
    assert.equal(download.status, 200);
    assert.deepEqual(linesOf(download, 'professor'), []);
    clock.agora += HALF;
    assert.equal(delivered(await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': adminToken } }), 'professor').length, 2);
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } }), 'professor'), [], 'a entrega do download entra na memória');

    // A prévia sozinha não apaga nada dos outros: com folga, nenhum Set-Cookie e o
    // Cache-Control da rota fica como está.
    const { deps } = stubDeps({ previa: ['token-previa'] });
    const preview = buildApp(deps);
    assert.equal(delivered(await request(preview).get('/api/ping').set('x-preview-session', 'token-previa'), 'previa').length, 2);
    const quiet = await request(preview).get('/api/ping').set('x-preview-session', 'token-previa');
    assert.deepEqual(setCookies(quiet), []);
    assert.equal(quiet.headers['cache-control'], undefined);
});

test('[UC-ARQUIVO-002] renova quando a sessão mudou; a memória das entregas é de cada middleware (reiniciar entrega de novo) e tem limite', async () => {
    const { deps } = stubDeps({ aluno: ['sessao-ana', 'sessao-bia', 'sessao-caio'] });
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    const aluno = headers => ({ headers: { 'x-session-token': headers } });
    assert.equal(delivered(await nav.pedir(app, '/api/student/painel', aluno('sessao-ana')), 'aluno').length, 2);
    const ana = nav.valor('iclass_arq_aluno', '/uploads');
    const changed = await nav.pedir(app, '/api/student/painel', aluno('sessao-bia'));
    assert.equal(delivered(changed, 'aluno').length, 2, 'outra sessão do mesmo tipo: troca o cookie');
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/imagens'), { agora: clock.agora }).credencial, 'sessao-bia');
    assert.notEqual(nav.valor('iclass_arq_aluno', '/uploads'), ana);
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/student/painel', aluno('sessao-bia')), 'aluno'), [], 'a mesma sessão com folga: nada');

    // IClass reiniciado (middleware novo, memória e chave novas): o primeiro pedido entrega.
    const restarted = buildApp(deps);
    assert.equal(delivered(await nav.pedir(restarted, '/api/student/painel', aluno('sessao-bia')), 'aluno').length, 2);
    assert.deepEqual(linesOf(await nav.pedir(restarted, '/api/student/painel', aluno('sessao-bia')), 'aluno'), []);

    // Memória cheia: sai a entrega mais antiga, e a sessão dela recebe de novo (errar para o
    // lado de entregar); as outras continuam lembradas.
    const small = buildApp({ ...deps, maxEntregas: 2 });
    const ask = sessao => request(small).get('/api/student/painel').set('x-session-token', sessao);
    for (const sessao of ['sessao-ana', 'sessao-bia']) assert.equal(delivered(await ask(sessao), 'aluno').length, 2, sessao);
    assert.equal(delivered(await ask('sessao-caio'), 'aluno').length, 2);
    assert.deepEqual(linesOf(await ask('sessao-bia'), 'aluno'), [], 'a Bia continua lembrada');
    assert.deepEqual(linesOf(await ask('sessao-caio'), 'aluno'), []);
    assert.equal(delivered(await ask('sessao-ana'), 'aluno').length, 2, 'a Ana, a mais antiga, saiu da memória');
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
    const prof = { headers: { 'x-admin-session': 'sessao-prof' } };
    await nav.pedir(app, '/api/ping', prof);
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
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/ping', prof), 'professor'), []);
    // No download com o cabeçalho, o próprio cookie mostra que não é o desta sessão: entrega.
    const download = await nav.pedir(app, '/uploads/a.pdf', prof);
    assert.equal(delivered(download, 'professor').length, 2);
    assert.equal(openFileAccess(nav.valor('iclass_arq_prof', '/uploads'), { agora: clock.agora }).credencial, 'sessao-prof');
    // Cookie apagado à mão: volta na renovação da metade do prazo.
    nav.cookies.clear();
    clock.agora = start + HALF + 1;
    assert.equal(delivered(await nav.pedir(app, '/api/ping', prof), 'professor').length, 2);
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
    // Rota que troca o Set-Cookie inteiro depois do middleware: as linhas dele não saem.
    app.get('/troca', (req, res) => {
        res.setHeader('Set-Cookie', 'outro=1; Path=/x');
        res.end('ok');
    });
    app.get('/troca-no-writehead', (req, res) => {
        res.writeHead(200, { 'Set-Cookie': 'outro=1; Path=/x' });
        res.end('ok');
    });
    app.use((req, res) => res.status(200).end('ok'));
    const sent = await request(app).get('/enviada').set('x-admin-session', 'sessao-prof');
    assert.equal(sent.status, 200);
    const broken = await request(app).get('/falha').set('x-admin-session', 'sessao-prof');
    assert.equal(broken.status, 200);
    assert.deepEqual(errors, ['append quebrado']);
    for (const caminho of ['/troca', '/troca-no-writehead']) {
        const swapped = await request(app).get(caminho).set('x-admin-session', 'sessao-prof');
        assert.deepEqual(setCookies(swapped), ['outro=1; Path=/x'], caminho);
    }
    assert.equal(delivered(await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof'), 'professor').length, 2, 'nenhuma das quatro entrou na memória');
    assert.deepEqual(linesOf(await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof'), 'professor'), []);
});

// Servidor de verdade (porta livre do loopback), para cancelar o pedido no meio.
async function withServer(app, fn) {
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        return await fn(server.address().port);
    } finally {
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
    }
}

test('[UC-ARQUIVO-002] a entrega só conta quando a resposta termina de sair: pedido cancelado antes (usePolling que desiste, F5, rede que cai) não marca nada', async () => {
    const { deps } = stubDeps({ aluno: ['sessao-ana'], professor: ['sessao-prof'] });
    const app = express();
    app.use(createFileAccessCookieMiddleware({ ...deps, relogio: () => clock.agora }));
    let route = null;
    // Rota lenta: só responde quando o teste solta.
    app.get('/api/lento', (req, res) => {
        res.once('close', () => route.closed());
        route.started();
        route.release.then(() => {
            if (!res.writableEnded) res.json({ ok: true });
            route.answered();
        });
    });
    app.get('/api/ping', (req, res) => res.json({ ok: true }));
    const deferred = () => {
        let resolve;
        const promise = new Promise(done => { resolve = done; });
        return { promise, resolve };
    };
    await withServer(app, async port => {
        for (const [header, sessao, tipo] of [['x-session-token', 'sessao-ana', 'aluno'], ['x-admin-session', 'sessao-prof', 'professor']]) {
            const started = deferred();
            const closed = deferred();
            const answered = deferred();
            const release = deferred();
            route = { started: started.resolve, closed: closed.resolve, answered: answered.resolve, release: release.promise };
            // O navegador desiste do pedido (a conexão cai) antes de os cabeçalhos chegarem.
            const client = http.get({ host: '127.0.0.1', port, path: '/api/lento', headers: { [header]: sessao } });
            client.on('error', () => {});
            await started.promise;
            client.destroy();
            await closed.promise;
            release.resolve();
            await answered.promise;
            const next = await request(`http://127.0.0.1:${port}`).get('/api/ping').set(header, sessao);
            assert.equal(delivered(next, tipo).length, 2, `${tipo}: o pedido seguinte entrega de novo (o cancelado não contou)`);
            const after = await request(`http://127.0.0.1:${port}`).get('/api/ping').set(header, sessao);
            assert.deepEqual(linesOf(after, tipo), [], `${tipo}: a resposta que terminou de sair conta`);
        }
    });
});

test('[UC-ARQUIVO-002] resposta com o cookie sai com no-store na hora do envio, mesmo que a rota troque o Cache-Control depois; quem já pôs no-store fica como está', async () => {
    const { deps } = stubDeps({ aluno: ['sessao-ana'], professor: ['sessao-prof'], previa: ['token-previa'] });
    // Um app novo (memória vazia: o primeiro pedido de cada sessão sempre entrega).
    const noStoreApp = () => {
        const app = express();
        app.use((req, res, next) => {
            if (req.path === '/antes') res.set('Cache-Control', 'public, max-age=600');
            next();
        });
        app.use(createFileAccessCookieMiddleware({ ...deps, relogio: () => clock.agora }));
        // Rotas depois do middleware que põem o próprio Cache-Control.
        app.get('/antes', (req, res) => res.json({ ok: true }));
        app.get('/publico', (req, res) => {
            res.set('Cache-Control', 'public, max-age=600');
            res.json({ ok: true });
        });
        app.get('/arquivo', (req, res) => {
            res.setHeader('Cache-Control', 'public, immutable');
            res.type('text/plain').send('conteúdo');
        });
        app.get('/writehead', (req, res) => {
            res.writeHead(200, 'OK', { 'Content-Type': 'text/plain', 'cache-control': 'public, max-age=60', 'X-Outro': '1' });
            res.end('ok');
        });
        app.get('/writehead-lista', (req, res) => {
            res.writeHead(200, ['Cache-Control', 'public, max-age=60', 'X-Outro', '2']);
            res.end('ok');
        });
        app.get('/ja', (req, res) => {
            res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
            res.json({ ok: true });
        });
        app.get('/ja-no-writehead', (req, res) => {
            res.writeHead(200, { 'Cache-Control': 'no-store, max-age=0' });
            res.end('ok');
        });
        return app;
    };
    const sessions = [['x-session-token', 'sessao-ana'], ['x-admin-session', 'sessao-prof'], ['x-preview-session', 'token-previa']];
    for (const caminho of ['/antes', '/publico', '/arquivo', '/writehead', '/writehead-lista']) {
        for (const [header, value] of sessions) {
            const res = await request(noStoreApp()).get(caminho).set(header, value);
            assert.ok(setCookies(res).length >= 2, `${caminho} ${header}`);
            assert.equal(res.headers['cache-control'], 'private, no-store', `${caminho} ${header}: o cache público sai quando a resposta leva o cookie`);
        }
    }
    const kept = await request(noStoreApp()).get('/writehead').set('x-session-token', 'sessao-ana');
    assert.equal(kept.headers['x-outro'], '1', 'o resto dos cabeçalhos do writeHead fica');
    assert.equal(kept.headers['content-type'], 'text/plain');
    assert.equal(kept.text, 'ok');
    assert.equal((await request(noStoreApp()).get('/writehead-lista').set('x-session-token', 'sessao-ana')).headers['x-outro'], '2');
    const already = await request(noStoreApp()).get('/ja').set('x-admin-session', 'sessao-prof');
    assert.ok(setCookies(already).length >= 2);
    assert.equal(already.headers['cache-control'], 'no-store, no-cache, must-revalidate, private');
    const alreadyHead = await request(noStoreApp()).get('/ja-no-writehead').set('x-session-token', 'sessao-ana');
    assert.ok(setCookies(alreadyHead).length >= 2);
    assert.equal(alreadyHead.headers['cache-control'], 'no-store, max-age=0');
    // Apagar (sessão inválida) também.
    const app = noStoreApp();
    const cleared = await request(app).get('/publico').set('x-admin-session', 'sessao-invalida');
    assert.deepEqual(setCookies(cleared), CLEAR.professor);
    assert.equal(cleared.headers['cache-control'], 'private, no-store', 'apagar também');
    // Sem Set-Cookie nenhum (a prévia com folga, ou sem cabeçalho): o Cache-Control da rota fica.
    assert.equal(setCookies(await request(app).get('/publico').set('x-preview-session', 'token-previa')).length, 2);
    const quiet = await request(app).get('/publico').set('x-preview-session', 'token-previa');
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
    assert.deepEqual(setCookies(res), CLEAR.aluno);
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined, 'o navegador apagou o do aluno');
    assert.ok(nav.valor('iclass_arq_prof', '/uploads'), 'o do professor continua');

    // Valor comprido demais nem passa pela conferência: apaga direto.
    const before = calls.aluno;
    const long = await request(app).get('/api/ping').set('x-session-token', 'x'.repeat(600));
    assert.deepEqual(setCookies(long), CLEAR.aluno);
    assert.equal(calls.aluno, before);
    // Sessão de verdade encerrada (Sair): o próximo pedido com ela apaga.
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const real = realApp();
    const realNav = new Navegador(clock);
    await realNav.pedir(real, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.ok(realNav.valor('iclass_arq_prof', '/imagens'));
    revokeAdminSession(db.memory, adminToken, { reason: 'logout', now: clock.agora });
    const after = await realNav.pedir(real, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.deepEqual(setCookies(after), CLEAR.professor, 'sessão inválida: só apaga o do tipo (não mexe no de aluno)');
    assert.equal(realNav.valor('iclass_arq_prof', '/imagens'), undefined);
});

test('[UC-ARQUIVO-002] sessão encerrada que este servidor entregou (aba esquecida de outra conta do mesmo tipo) faz a conta em uso receber o cookie de novo; cabeçalho lixo não faz reentregar a ninguém', async () => {
    const valid = { professor: ['sessao-prof'], aluno: ['sessao-ana', 'sessao-bia', 'sessao-caio'] };
    const { deps } = stubDeps(valid);
    const app = buildApp(deps);
    const nav = new Navegador(clock);
    const profNav = new Navegador(clock);
    const aluno = sessao => ({ headers: { 'x-session-token': sessao } });
    await profNav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } });
    // A Ana usou este navegador; depois a Bia entrou em outra aba, sem a Ana sair.
    await nav.pedir(app, '/api/student/painel', aluno('sessao-ana'));
    await nav.pedir(app, '/api/student/painel', aluno('sessao-bia'));
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/uploads'), { agora: clock.agora }).credencial, 'sessao-bia');
    // Outro computador da sala, com o Caio.
    const caio = new Navegador(clock);
    await caio.pedir(app, '/api/student/painel', aluno('sessao-caio'));

    // Cabeçalho lixo (de quem for, quantas vezes for): ninguém recebe o cookie de novo.
    for (let index = 0; index < 5; index += 1) {
        const junk = await request(app).get('/api/student/painel').set('x-session-token', `lixo-${index}`);
        assert.deepEqual(setCookies(junk), CLEAR.aluno, 'o lixo só apaga o cookie do próprio navegador');
        assert.deepEqual(linesOf(await nav.pedir(app, '/api/student/painel', aluno('sessao-bia')), 'aluno'), [], 'a Bia continua lembrada');
        assert.deepEqual(linesOf(await caio.pedir(app, '/api/student/painel', aluno('sessao-caio')), 'aluno'), [], 'o Caio continua lembrado');
    }

    // A sessão da Ana acaba (prazo, Sair em outro aparelho). A aba esquecida dela faz um
    // pedido no mesmo navegador: o Max-Age=0 apaga o cookie do aluno, que era o da Bia.
    valid.aluno.splice(valid.aluno.indexOf('sessao-ana'), 1);
    const stale = await nav.pedir(app, '/api/student/painel', aluno('sessao-ana'));
    assert.deepEqual(setCookies(stale), CLEAR.aluno);
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined);
    // O próximo pedido da Bia recebe de novo (sem esperar a metade do prazo).
    const again = await nav.pedir(app, '/api/student/painel', aluno('sessao-bia'));
    assert.equal(delivered(again, 'aluno').length, 2);
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/imagens'), { agora: clock.agora }).credencial, 'sessao-bia');
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/student/painel', aluno('sessao-bia')), 'aluno'), []);
    // Uma vez só: a sessão da Ana saiu da memória, e repetir o pedido dela não faz o Caio
    // (nem a Bia) receber de novo.
    assert.equal(delivered(await caio.pedir(app, '/api/student/painel', aluno('sessao-caio')), 'aluno').length, 2, 'o Caio recebe uma vez');
    for (let index = 0; index < 3; index += 1) {
        await request(app).get('/api/student/painel').set('x-session-token', 'sessao-ana');
        assert.deepEqual(linesOf(await caio.pedir(app, '/api/student/painel', aluno('sessao-caio')), 'aluno'), []);
    }
    // O do professor (outro tipo) continua lembrado.
    assert.deepEqual(linesOf(await profNav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } }), 'professor'), []);
    assert.ok(profNav.valor('iclass_arq_prof', '/uploads'));
});

test('[UC-ARQUIVO-002] Secure: no modo local só no pedido cifrado; no modo servidor sempre', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'] });
    const plain = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof'));
    assert.ok(plain.length === 4 && plain.every(line => !line.includes('Secure')), 'modo local por http: sem Secure');
    const forcedSecure = setCookies(await request(buildApp({ ...deps, isSecure: () => true })).get('/api/ping').set('x-admin-session', 'sessao-prof'));
    assert.ok(forcedSecure.length === 4 && forcedSecure.every(line => line.endsWith('; Secure')), 'pedido cifrado: Secure (também no que apaga o de aluno)');
    const proxyHeader = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof').set('x-forwarded-proto', 'https'));
    assert.ok(proxyHeader.every(line => !line.includes('Secure')), 'no modo local, o cabeçalho do proxy não conta');

    process.env.ICLASS_MODO = 'servidor';
    process.env.ICLASS_URL_PUBLICA = 'https://iclass.escola.com.br';
    serverMode.resetForTests();
    try {
        const server = await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'sessao-prof');
        assert.equal(delivered(server, 'professor').length, 2);
        assert.ok(setCookies(server).every(line => line.endsWith('; Secure')), 'modo servidor: sempre Secure');
        const cleared = setCookies(await request(buildApp(deps)).get('/api/ping').set('x-admin-session', 'outra'));
        assert.equal(cleared.length, 2);
        assert.ok(cleared.every(line => line.includes('Max-Age=0') && line.endsWith('; Secure')), 'apagar também com Secure');
    } finally {
        delete process.env.ICLASS_MODO;
        delete process.env.ICLASS_URL_PUBLICA;
        serverMode.resetForTests();
    }
});

test('[UC-ARQUIVO-002] modo local com http e https no mesmo navegador: a entrega por http não vale para o https, e o arquivo pedido por https nunca abre com a conta anterior', async () => {
    // A Ana entra pela conexão segura e recebe o cookie Secure. A Bia, no mesmo navegador e
    // sem a Ana sair, usa o http: o navegador não deixa a resposta http trocar o cookie
    // Secure da Ana (o Set-Cookie dela é ignorado). Depois a mesma sessão da Bia faz um
    // pedido cifrado: antes, a memória achava que já tinha entregado, e o arquivo pedido por
    // https abria com a credencial da Ana.
    const app = buildApp({ checkAdminSessionToken, checkStudentSessionToken, checkPreviewToken, isSecure: cifradoNoTeste });
    const nav = new Navegador(clock);
    const ana = createStudentSession(db.memory, ANA, { now: clock.agora });
    const viaHttps = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': ana }, seguro: true });
    assert.ok(delivered(viaHttps, 'aluno').every(line => line.endsWith('; Secure')) && delivered(viaHttps, 'aluno').length === 2);
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf', { seguro: true })).body, { tipo: 'aluno', email: ANA });

    const bia = createStudentSession(db.memory, BIA, { now: clock.agora });
    const viaHttp = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia } });
    assert.equal(delivered(viaHttp, 'aluno').length, 2, 'o servidor entrega, sem Secure');
    assert.equal(openFileAccess(nav.valor('iclass_arq_aluno', '/uploads'), { agora: clock.agora }).credencial, ana,
        'o navegador ignorou o Set-Cookie http: o cookie Secure da Ana ficou');
    // Limite conhecido (só no modo local): por http o cookie Secure não vai, e a imagem da
    // Bia não abre até ele vencer ou até ela usar o https. Nunca abre como a Ana.
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401);

    // O primeiro pedido cifrado da sessão da Bia entrega de novo, com Secure, e troca o da Ana.
    const biaHttps = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia }, seguro: true });
    assert.equal(delivered(biaHttps, 'aluno').length, 2, 'a entrega por http não conta para o https');
    assert.ok(delivered(biaHttps, 'aluno').every(line => line.endsWith('; Secure')));
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf', { seguro: true })).body, { tipo: 'aluno', email: BIA }, 'por https, só a Bia');
    assert.deepEqual((await nav.pedir(app, '/imagens/fecop/x.png', { seguro: true })).body, { tipo: 'aluno', email: BIA });
    // Cada lado lembra a sua entrega: com folga, nada de novo por https nem por http.
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia }, seguro: true }), 'aluno'), []);
    assert.deepEqual(linesOf(await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia } }), 'aluno'), []);
    // Agora o cookie Secure é o da Bia, e o http dela também abre? Não: Secure não vai por
    // http; o arquivo por http continua sem cookie (o modo servidor é sempre https).
    assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401);

    // A sessão encerrada sai das duas memórias: depois do Sair, o pedido com ela apaga, e a
    // mesma sessão nunca mais conta como entregue (nem por http, nem por https).
    revokeStudentSession(db.memory, BIA, { reason: 'logout', now: clock.agora });
    const ended = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia }, seguro: true });
    assert.deepEqual(linesOf(ended, 'aluno'), fileAccessClearCookie('aluno', { secure: true }));
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined);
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
    // O tipo com defeito fica sem Set-Cookie (nem entrega, nem apaga); o aluno segue.
    assert.deepEqual(cookieNames(res), ['iclass_arq_aluno', 'iclass_arq_aluno']);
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

test('[UC-ARQUIVO-002] conferência que devolve Promise: função async é recusada ao criar; a que devolver Promise vira erro claro, sem apagar o cookie', async () => {
    const all = { checkAdminSessionToken() {}, checkStudentSessionToken() {}, checkPreviewToken() {} };
    for (const name of Object.keys(all)) {
        assert.throws(() => createFileAccessCookieMiddleware({ ...all, [name]: async () => ({ ok: true }) }),
            error => error instanceof TypeError && error.message.includes(name) && /async/.test(error.message), name);
        assert.throws(() => createFileAccessCookieMiddleware({ ...all, [name]: function* gerador() { yield { ok: true }; } }), TypeError, name);
    }
    // Função comum que devolve Promise (resolvida ou rejeitada): o tipo fica sem Set-Cookie
    // (nem entrega, nem apaga), o erro diz o que houve e os outros tipos seguem.
    const errors = [];
    const rejections = [];
    const onRejection = reason => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
        const app = buildApp({
            checkAdminSessionToken: () => Promise.resolve({ ok: true }),
            checkStudentSessionToken: () => Promise.reject(new Error('banco fora')),
            checkPreviewToken: raw => ({ ok: raw === 'token-previa' }),
            onError: error => errors.push(error.message),
        });
        const res = await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof').set('x-session-token', 'sessao-ana').set('x-preview-session', 'token-previa');
        assert.equal(res.status, 200);
        assert.deepEqual(cookieNames(res), ['iclass_arq_previa', 'iclass_arq_previa']);
        assert.ok(setCookies(res).every(line => !line.includes('Max-Age=0')), 'nada apagado em silêncio');
        assert.equal(errors.length, 2);
        assert.match(errors[0], /checkAdminSessionToken devolveu uma Promise/);
        assert.match(errors[1], /checkStudentSessionToken devolveu uma Promise/);
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(rejections, [], 'a Promise rejeitada não sobra sem tratamento');
    } finally {
        process.off('unhandledRejection', onRejection);
    }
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
    // Outro nome, o token vencido, o de outro escopo e o lixo não contam; vale o que abre.
    const expired = sealFileAccess('cred-velha', { tipo: 'professor', agora: now - FILE_ACCESS_TTL_MS });
    const otherScope = sealFileAccess('cred-outra', { tipo: 'professor', agora: now, escopo: '/uploads/b.png' });
    const mixedCookie = `iclass_arq_prof=lixo; iclass_arq_prof=${expired}; iclass_arq_prof=${otherScope}; iclass_arq_prof_x=${prof}; iclass_arq_prof=${prof}`;
    const mixed = { originalUrl: '/uploads/a.png', headers: { cookie: mixedCookie }, query: {} };
    assert.deepEqual(tipos(fileAccessCredentials(mixed, { agora: now })), ['professor:cred-prof']);
    // Dois tokens da mesma sessão (ou o mesmo repetido) continuam valendo; dois que abrem com
    // sessões diferentes do mesmo tipo são cookie plantado: aquele tipo não vale nada (antes,
    // valia o primeiro que abria).
    const sameSession = sealFileAccess('cred-prof', { tipo: 'professor', agora: now });
    const twice = { originalUrl: '/uploads/a.png', headers: { cookie: `${mixedCookie}; iclass_arq_prof=${sameSession}` }, query: {} };
    assert.deepEqual(tipos(fileAccessCredentials(twice, { agora: now })), ['professor:cred-prof']);
    const otherSession = sealFileAccess('cred-depois', { tipo: 'professor', agora: now });
    const planted = { originalUrl: '/uploads/a.png', headers: { cookie: `${mixedCookie}; iclass_arq_prof=${otherSession}; iclass_arq_aluno=${aluno}` }, query: {} };
    assert.deepEqual(tipos(fileAccessCredentials(planted, { agora: now })), ['aluno:cred-aluno'], 'só o tipo com a credencial plantada fica de fora');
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

test('[UC-ARQUIVO-003] navegador compartilhado: o professor esquece de sair e o aluno entra; desde o primeiro pedido do aluno, o arquivo só do professor não abre mais', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    assert.deepEqual((await nav.pedir(app, `/uploads/${ONLY_ADMIN_FILE}`)).body, { tipo: 'professor', email: ADMIN }, 'o professor baixa o backup');

    // O professor não sai; a Ana entra no mesmo navegador. A sessão do professor continua
    // viva no servidor, mas o primeiro pedido da Ana tira o cookie dele deste navegador.
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    const first = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    assert.deepEqual(setCookies(first), [...CLEAR.professor, ...delivered(first, 'aluno'), ...CLEAR.previa]);
    assert.equal(checkAdminSessionToken(adminToken).ok, true, 'a sessão do professor segue viva');
    assert.equal(nav.valor('iclass_arq_prof', '/uploads'), undefined);
    assert.equal(nav.valor('iclass_arq_prof', '/imagens'), undefined);
    const backup = await nav.pedir(app, `/uploads/${ONLY_ADMIN_FILE}`);
    assert.equal(backup.status, 403, 'o arquivo só do administrador não abre para a Ana');
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: ANA }, 'os arquivos abrem com a credencial dela');
    // Os pedidos seguintes da Ana continuam tirando o cookie de professor (que outra aba do
    // painel aberta ao lado pode ter trazido de volta).
    const later = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    assert.deepEqual(setCookies(later), [...CLEAR.professor, ...CLEAR.previa]);

    // Ao contrário: o professor entra no navegador em que a Ana estava. O primeiro pedido
    // dele tira o cookie de aluno.
    const back = await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': createAdminSession(db.memory, ADMIN, { now: clock.agora }) } });
    assert.deepEqual(setCookies(back), [...delivered(back, 'professor'), ...CLEAR.aluno]);
    assert.equal(nav.valor('iclass_arq_aluno', '/uploads'), undefined);
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'professor', email: ADMIN });

    // A prévia como aluno (só o cabeçalho da prévia) não tira o do professor: a aba do
    // painel continua aberta ao lado. O cookie da prévia sai no pedido do aluno.
    const account = db.memory.admins.find(item => item.email === ADMIN);
    const panel = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const { token: previewToken } = createPreviewSession(db.memory, {
        adminToken: panel, courseId: COURSE, studentClass: CLASS, accountStamp: accountStamp(account), now: clock.agora,
    });
    const sala = new Navegador(clock);
    await sala.pedir(app, '/api/ping', { headers: { 'x-admin-session': panel } });
    const preview = await sala.pedir(app, '/api/student/painel', { headers: { 'x-preview-session': previewToken } });
    assert.deepEqual(cookieNames(preview), ['iclass_arq_previa', 'iclass_arq_previa']);
    assert.ok(sala.valor('iclass_arq_prof', '/uploads'), 'o do professor continua');
    assert.equal((await sala.pedir(app, '/imagens/fecop/figura.png?vista=previa')).body.tipo, 'previa');
    const bia = createStudentSession(db.memory, BIA, { now: clock.agora });
    await sala.pedir(app, '/api/student/painel', { headers: { 'x-session-token': bia } });
    assert.equal(sala.valor('iclass_arq_previa', '/uploads'), undefined, 'o aluno que entra tira também o cookie da prévia');
    assert.equal(sala.valor('iclass_arq_prof', '/uploads'), undefined);
    assert.equal((await sala.pedir(app, '/imagens/fecop/figura.png?vista=previa')).status, 401, 'nada da prévia do professor para a Bia');
    assert.deepEqual((await sala.pedir(app, '/imagens/fecop/figura.png')).body, { tipo: 'aluno', email: BIA });

    // No download com o cabeçalho, o cookie que sai deste navegador também sai da memória:
    // se a aba do painel continuar aberta, o próximo pedido dela entrega de novo.
    const tabs = new Navegador(clock);
    const prof2 = createAdminSession(db.memory, PROF2, { now: clock.agora });
    await tabs.pedir(app, '/api/ping', { headers: { 'x-admin-session': prof2 } });
    const anaTab = createStudentSession(db.memory, ANA, { now: clock.agora });
    const download = await tabs.pedir(app, '/uploads/a.pdf', { headers: { 'x-session-token': anaTab } });
    assert.deepEqual(linesOf(download, 'professor'), CLEAR.professor);
    const panelTab = await tabs.pedir(app, '/api/ping', { headers: { 'x-admin-session': prof2 } });
    assert.equal(delivered(panelTab, 'professor').length, 2, 'a aba do painel recebe de novo');
});

test('[UC-ARQUIVO-003] navegador compartilhado: cabeçalho de outro tipo com sessão inválida conta como ausente e não segura o cookie de professor no navegador do aluno', async () => {
    const { deps } = stubDeps({ professor: ['sessao-prof'], aluno: ['sessao-ana'], previa: ['token-previa'] });
    const app = buildApp(deps);
    // Aluno com o cabeçalho da prévia lixo: saem os cookies de professor e da prévia (antes,
    // o de professor ficava).
    const nav = new Navegador(clock);
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': 'sessao-prof' } });
    await nav.pedir(app, '/api/student/painel', { headers: { 'x-preview-session': 'token-previa' } });
    assert.ok(nav.valor('iclass_arq_prof', '/uploads') && nav.valor('iclass_arq_previa', '/uploads'));
    const junkPreview = await nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-ana', 'x-preview-session': 'lixo' } });
    assert.deepEqual(setCookies(junkPreview), [...CLEAR.professor, ...delivered(junkPreview, 'aluno'), ...CLEAR.previa]);
    assert.equal(nav.valor('iclass_arq_prof', '/uploads'), undefined);
    assert.equal(nav.valor('iclass_arq_prof', '/imagens'), undefined);
    assert.equal(nav.valor('iclass_arq_previa', '/uploads'), undefined);
    // Aluno com a sessão do professor vencida: sai o de professor (sessão inválida) e também o da prévia.
    const other = new Navegador(clock);
    await other.pedir(app, '/api/student/painel', { headers: { 'x-preview-session': 'token-previa' } });
    const staleProf = await other.pedir(app, '/api/student/painel', { headers: { 'x-session-token': 'sessao-ana', 'x-admin-session': 'sessao-vencida' } });
    assert.deepEqual(setCookies(staleProf), [...CLEAR.professor, ...delivered(staleProf, 'aluno'), ...CLEAR.previa]);
    assert.equal(other.valor('iclass_arq_previa', '/uploads'), undefined);
    // Professor com a sessão de aluno lixo: sai o de aluno (como sem o cabeçalho).
    const prof = await request(app).get('/api/ping').set('x-admin-session', 'sessao-prof').set('x-session-token', 'lixo');
    assert.deepEqual(linesOf(prof, 'aluno'), CLEAR.aluno);
    // Conferência com erro não é "ausente" (não se sabe): o de professor fica.
    const broken = buildApp({ ...deps, checkAdminSessionToken: () => { throw new Error('falha de teste'); } });
    const unknown = await request(broken).get('/api/student/painel').set('x-session-token', 'sessao-ana').set('x-admin-session', 'qualquer');
    assert.deepEqual(linesOf(unknown, 'professor'), []);
    assert.deepEqual(linesOf(unknown, 'previa'), []);
});

test('[UC-ARQUIVO-003] limite conhecido: professor e aluno abertos ao mesmo tempo em abas do mesmo navegador ficam os dois sem cookie (até o N4b), em pingue-pongue', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    const painel = () => nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken } });
    const portal = () => nav.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    const jar = () => [...nav.cookies.keys()].sort();

    await painel();
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'professor', email: ADMIN });
    // O cookie é do navegador, não da aba: as imagens das duas abas abrem como a Ana.
    await portal();
    assert.deepEqual((await nav.pedir(app, '/uploads/a.pdf')).body, { tipo: 'aluno', email: ANA }, 'a aba do aluno pediu por último');
    // A aba do professor pede de novo: apaga o do aluno e não entrega o próprio (a memória
    // acha que o navegador ainda o tem). Daí em diante, nenhuma das duas tem cookie.
    for (const pedido of [painel, portal, painel]) {
        await pedido();
        assert.deepEqual(jar(), [], 'nenhum cookie de arquivo no navegador');
        assert.equal((await nav.pedir(app, '/uploads/a.pdf')).status, 401, 'sem cookie, as imagens das duas abas não abrem');
    }
    // O download com o cabeçalho (o que a tela do N4b faz quando uma imagem falha) entrega de
    // novo, e as imagens das duas abas abrem com o cookie do professor até o próximo pedido
    // da aba do aluno.
    const download = await nav.pedir(app, '/uploads/a.pdf', { headers: { 'x-admin-session': adminToken } });
    assert.equal(delivered(download, 'professor').length, 2);
    assert.deepEqual((await nav.pedir(app, '/uploads/b.pdf')).body, { tipo: 'professor', email: ADMIN });
});

test('[UC-ARQUIVO-003] muitos tokens falsos com o mesmo nome no cabeçalho: só os 4 primeiros com cara de token são abertos por nome (o navegador manda um)', async () => {
    const crypto = require('node:crypto');
    const agora = clock.agora;
    const valid = sealFileAccess('sessao-prof', { tipo: 'professor', agora });
    const fakes = (count, name = 'iclass_arq_prof') => Array.from({ length: count }, () => `${name}=fa1.${crypto.randomBytes(60).toString('base64url')}`).join('; ');
    const req = (header, url = '/uploads/a.png') => ({ originalUrl: url, headers: { cookie: header }, query: {} });
    const creds = header => fileAccessCredentials(req(header), { agora }).map(item => `${item.tipo}:${item.credencial}`);
    assert.deepEqual(creds(`${fakes(3)}; iclass_arq_prof=${valid}`), ['professor:sessao-prof'], 'o quarto valor ainda é aberto');
    assert.deepEqual(creds(`${fakes(4)}; iclass_arq_prof=${valid}`), [], 'o quinto não é mais aberto');
    // Lixo sem cara de token não conta (nem é decifrado).
    const junk = Array.from({ length: 50 }, (_, index) => `iclass_arq_prof=lixo-${index}`).join('; ');
    assert.deepEqual(creds(`${junk}; iclass_arq_prof=${valid}`), ['professor:sessao-prof']);
    // O limite é por nome: os falsos do professor não tiram o do aluno.
    const ana = sealFileAccess('sessao-ana', { tipo: 'aluno', agora });
    assert.deepEqual(creds(`${fakes(100)}; iclass_arq_aluno=${ana}`), ['aluno:sessao-ana']);

    // Quantas vezes se decifra: com 120 tokens falsos em cada nome, fileAccessCredentials abre
    // no máximo 4 por nome (antes, todos os 360).
    const original = crypto.createDecipheriv;
    let decifrados = 0;
    crypto.createDecipheriv = function contar(...args) {
        decifrados += 1;
        return original.apply(this, args);
    };
    try {
        const header = [fakes(120), fakes(120, 'iclass_arq_aluno'), fakes(120, 'iclass_arq_previa')].join('; ');
        assert.deepEqual(fileAccessCredentials(req(header), { agora }), []);
        assert.ok(decifrados <= 12, `fileAccessCredentials decifrou ${decifrados}`);
        // Num pedido de verdade (o Node corta o cabeçalho em 16 KB: 40 por nome, uns 11 KB),
        // download com o cabeçalho: o middleware abre no máximo 4 do professor (a folga do
        // cookie) e 4 do aluno (o que ele apaga), e a rota de teste, 4 por nome. Antes, 200.
        decifrados = 0;
        const smaller = [fakes(40), fakes(40, 'iclass_arq_aluno'), fakes(40, 'iclass_arq_previa')].join('; ');
        const { deps } = stubDeps({ professor: ['sessao-prof'] });
        const res = await request(buildApp(deps)).get('/uploads/a.png').set('x-admin-session', 'sessao-prof').set('Cookie', smaller);
        assert.equal(res.status, 401, 'nenhum falso abre');
        assert.equal(delivered(res, 'professor').length, 2, 'nenhum falso é o desta sessão: entrega');
        assert.ok(decifrados <= 20, `a rota de teste e o middleware decifraram ${decifrados}`);
    } finally {
        crypto.createDecipheriv = original;
    }
});

test('[UC-ARQUIVO-003] cookie plantado com Path mais longo (subdomínio irmão ou http no meio): o arquivo da vítima não abre com a conta plantada', async () => {
    const crypto = require('node:crypto');
    const app = realApp();
    // A Bia usa o navegador dela; a Ana (a "atacante", com a própria conta) pega o token
    // válido do cookie dela e o planta no navegador da Bia com Path=/uploads/c.png, que o
    // navegador manda antes do Path=/uploads legítimo (como um subdomínio irmão com
    // Domain=escola.com.br, ou quem estava no meio de uma conexão http, conseguiria).
    const vitima = new Navegador(clock);
    const biaToken = createStudentSession(db.memory, BIA, { now: clock.agora });
    await vitima.pedir(app, '/api/student/painel', { headers: { 'x-session-token': biaToken } });
    assert.deepEqual((await vitima.pedir(app, '/uploads/c.png')).body, { tipo: 'aluno', email: BIA });

    const atacante = new Navegador(clock);
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    await atacante.pedir(app, '/api/student/painel', { headers: { 'x-session-token': anaToken } });
    const plantado = atacante.valor('iclass_arq_aluno', '/uploads');
    assert.ok(plantado);
    vitima.cookies.set('iclass_arq_aluno|/uploads/c.png', {
        name: 'iclass_arq_aluno', value: plantado, path: '/uploads/c.png', secure: false, maxAge: 1800, expiresAt: clock.agora + FILE_ACCESS_TTL_MS,
    });
    assert.equal(vitima.cabecalho('/uploads/c.png').split('; ')[0], `iclass_arq_aluno=${plantado}`, 'o plantado vai na frente');

    // Antes, valia o primeiro que abria: o arquivo da Bia abria como a Ana. Agora, com duas
    // credenciais diferentes do mesmo tipo, nenhuma vale (só negação).
    const res = await vitima.pedir(app, '/uploads/c.png');
    assert.equal(res.status, 401);
    assert.notEqual(res.body.email, ANA);
    // Os outros arquivos (fora do Path plantado) continuam abrindo como a Bia.
    assert.deepEqual((await vitima.pedir(app, '/uploads/outro.png')).body, { tipo: 'aluno', email: BIA });
    assert.deepEqual((await vitima.pedir(app, '/imagens/fecop/x.png')).body, { tipo: 'aluno', email: BIA });

    // Com vários caminhos plantados (/imagens fundo: /imagens, /imagens/, /imagens/a, ...),
    // os falsos com cara de token gastariam o limite de 4 aberturas e o plantado válido seria
    // o único aberto: mais valores com cara de token que o limite também não valem nada.
    const fake = () => `fa1.${crypto.randomBytes(60).toString('base64url')}`;
    const legit = vitima.valor('iclass_arq_aluno', '/imagens');
    const header = [fake(), fake(), fake(), plantado, legit].map(value => `iclass_arq_aluno=${value}`).join('; ');
    const deep = await request(app).get('/imagens/a/b/c/d.png').set('Cookie', header);
    assert.equal(deep.status, 401, 'antes: abria como a Ana');
    const req = { originalUrl: '/imagens/a/b/c/d.png', headers: { cookie: header }, query: {} };
    assert.deepEqual(fileAccessCredentials(req, { agora: clock.agora }), []);
});

test('[UC-ARQUIVO-003] duas contas no mesmo navegador: sem marcador o professor vale antes do aluno, o do aluno nunca abre como professor, e dois alunos em seguida ficam com o da última sessão', async () => {
    const app = realApp();
    const nav = new Navegador(clock);
    const adminToken = createAdminSession(db.memory, ADMIN, { now: clock.agora });
    const anaToken = createStudentSession(db.memory, ANA, { now: clock.agora });
    // Os dois cabeçalhos no mesmo pedido (nenhum apaga o outro): um cookie de cada tipo.
    await nav.pedir(app, '/api/ping', { headers: { 'x-admin-session': adminToken, 'x-session-token': anaToken } });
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
    assert.equal(delivered(swap, 'aluno').length, 2, 'o cookie é trocado no primeiro pedido da Bia');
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
    assert.equal(delivered(troca, 'aluno').length, 2);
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
