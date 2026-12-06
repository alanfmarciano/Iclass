// Fase 4, AG9c (decisão do Alan de 01/12/2026): a apostila web do material importado abre
// isolada. GET /api/pagina-web/acesso dá um token curto (HMAC, ligado à pessoa e à unidade)
// e GET /pagina-web/<token>/<caminho> entrega os arquivos de dentro do ZIP da unidade, com
// a CSP 'sandbox allow-scripts' e o caminho preso à raiz da página
// (routes/paginasWeb.js e utils/paginaWeb.js).
//
// [UC-MATERIAL-101] acesso: sem login, aluno de outra turma, unidade bloqueada, unidade
//   sem página web, equipe fora do escopo e a prévia da turma.
// [UC-MATERIAL-102] token: adulterado, vencido, de outra unidade, sessão encerrada, aluno
//   desativado, unidade escondida depois, manutenção e política de rede da equipe.
// [UC-MATERIAL-103] arquivos: CSP com sandbox sem allow-same-origin, connect-src 'none',
//   tipo real, nosniff, '..', barra invertida, NUL, letra de unidade e link simbólico; a
//   guarda como primeiro programa (começo reescrito, charset sem estado no cabeçalho) e a
//   marcação estática de quadro e de <link rel="prerender"> desligada (rodada 3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-pagina-web-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const paginaWeb = require('../../backend/utils/paginaWeb.js');
const paginaWebHtml = require('../../backend/utils/paginaWebHtml.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso-web';
const OTHER_COURSE = 'curso-outro';
const CLASS = '1WEB';
const OTHER_CLASS = '2WEB';
const ANA = 'ana@web.local';
const CAIO = 'caio@web.local';
const ZIP_A = 'pagina-a.pagina-web.zip';
const ZIP_B = 'pagina-b.zip';
const ZIP_C = 'pagina-c.pagina-web.zip';
const tokens = { prof: 'prof-token-web', profOutro: 'prof-outro-token-web', ana: 'ana-token-web', caio: 'caio-token-web' };
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
let app;

// ------------------------------------------------------------------ ZIP de teste

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

// entries: [{ name, data, deflate?, symlink? }]. ZIP feito à mão para gravar nomes que
// um gravador de verdade recusaria ('../x', 'a\\b', link simbólico).
function makeZip(entries) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8');
        const raw = Buffer.from(entry.data);
        const data = entry.deflate ? zlib.deflateRawSync(raw) : raw;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(entry.deflate ? 8 : 0, 8);
        local.writeUInt32LE(crc32(raw), 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        locals.push(local, name, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(entry.symlink ? 0x0314 : 20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x0800, 8);
        central.writeUInt16LE(entry.deflate ? 8 : 0, 10);
        central.writeUInt32LE(crc32(raw), 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(entry.symlink ? ((0o120777 << 16) >>> 0) : 0, 38);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);
        offset += 30 + name.length + data.length;
    }
    const centralBytes = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, centralBytes, end]);
}

const INDEX_HTML = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Página A</title><link rel="stylesheet" href="estilo.css"></head><body><h1>Página A</h1><img src="imagens/a.png" alt=""><script src="app.js"></script></body></html>';

function writeFiles() {
    fs.mkdirSync(process.env.ICLASS_CONTENT_DIR, { recursive: true });
    fs.mkdirSync(runtimePaths.UPLOADS_DIR, { recursive: true });
    for (const key of ['Ap_web', 'Ap_texto', 'Ap_web_b', 'Ap_web_c', 'Ap_outro']) fs.writeFileSync(path.join(process.env.ICLASS_CONTENT_DIR, `${key}.md`), `# ${key}\n`);
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, ZIP_A), makeZip([
        { name: 'SA1/apostila.html', data: INDEX_HTML, deflate: true },
        { name: 'SA1/estilo.css', data: 'h1 { color: #123456; }' },
        { name: 'SA1/app.js', data: 'document.title += " (ok)";', deflate: true },
        { name: 'SA1/imagens/a.png', data: PNG },
        { name: 'SA1/sub/pagina2.html', data: '<p>Página 2 é do ZIP.</p>' },
        { name: 'SA1/programa.exe', data: 'MZ' },
        { name: 'SA1/atalho.html', data: '/etc/passwd', symlink: true },
        { name: '../fora.html', data: '<p>fora</p>' },
        { name: 'SA1\\invertida.html', data: '<p>invertida</p>' },
        { name: 'SA1/latin.html', data: Buffer.from('<p>Ol\xe1</p>', 'latin1') },
        // Guarda do WebRTC (rodada 2 do AG9c): começo com comentário, UTF-16 com BOM, XHTML e
        // arquivos que não são HTML mas podem trazer <script> se a página navegar até eles.
        { name: 'SA1/comentario.html', data: '<!-- feito pelo gerador -->\n<!DOCTYPE html>\n<html><head><meta charset="ISO-8859-1"><script>window.x = 1;</script></head><body></body></html>' },
        { name: 'SA1/utf16.html', data: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<!doctype html><p>Olá</p>', 'utf16le')]) },
        { name: 'SA1/pagina.xhtml', data: '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>X</title></head><body/></html>' },
        { name: 'SA1/sem-raiz.xhtml', data: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
        { name: 'SA1/figura.svg', data: '<svg xmlns="http://www.w3.org/2000/svg"><script>new RTCPeerConnection()</script></svg>' },
        { name: 'SA1/dados.xml', data: '<html xmlns="http://www.w3.org/1999/xhtml"><script>new RTCPeerConnection()</script></html>' },
        // Rodada 3: comentário que o navegador fecha cedo, prólogo em ISO-2022-JP e marcação
        // estática de quadro e de <link rel="prerender">.
        { name: 'SA1/fecha-cedo.html', data: '<!doctype html><!--><script>window.R=window.RTCPeerConnection</script><!-- fim --><p>cedo</p>' },
        { name: 'SA1/fecha-bang.html', data: '<!doctype html><!-- x --!><script>window.R=1</script>--><p>bang</p>' },
        { name: 'SA1/jis.html', data: Buffer.from('<!--\x1b$B-->\x1b(B--><script>window.R=1</script><meta charset="iso-2022-jp"><p>jis</p>', 'latin1') },
        { name: 'SA1/estatico.html', data: '<!doctype html><link rel="stylesheet" href="estilo.css"><link rel="next prerender" href="http://exemplo.invalid/x"><iframe srcdoc="<p>oi</p>"></iframe><p>estático</p>' },
        // Rodada 4: documento XML que o quadro abre como página manda o <link rel="prerender">
        // estático sem programa nenhum (também com prefixo, 'h:link').
        { name: 'SA1/refresh.html', data: '<!doctype html><meta http-equiv="refresh" content="0; url=prerender.svg"><p>vai</p>' },
        { name: 'SA1/prerender.xhtml', data: '<?xml version="1.0"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="prerender" href="http://exemplo.invalid/x"/></head><body><p>x</p></body></html>' },
        { name: 'SA1/prerender.svg', data: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:h="http://www.w3.org/1999/xhtml"><h:link rel="prerender" href="http://exemplo.invalid/x"/></svg>', deflate: true },
        { name: 'SA1/prerender.xml', data: '<r xmlns:h="http://www.w3.org/1999/xhtml"><h:link rel="prerender" href="http://exemplo.invalid/x"/></r>' },
    ]));
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, ZIP_B), makeZip([
        { name: 'index.html', data: '<p>Página B</p><section data-iclass-secao="b-intro"></section><div data-iclass-atividade=\'b:1\'></div><p data-iclass-secao="com espaço"></p>' },
        { name: 'so-da-b.html', data: '<p data-iclass-secao="b-fim">Só da B</p>' },
    ]));
    // ZIP enviado à mão com duas apostilas em pastas diferentes: os ids que valem são só os
    // da pasta da entrada (a SA1, a mais rasa por nome).
    fs.writeFileSync(path.join(runtimePaths.UPLOADS_DIR, ZIP_C), makeZip([
        { name: 'SA1/apostila.html', data: '<section data-iclass-secao="c-sa1"></section>' },
        { name: 'SA1/extra/parte.html', data: '<section data-iclass-atividade="c-sa1-ex"></section>' },
        { name: 'SA2/apostila.html', data: '<section data-iclass-secao="c-sa2"></section>' },
    ]));
}

function seed() {
    const now = Date.now();
    db.memory.config = db.memory.config || {};
    db.memory.config.settings = {};
    db.memory.admins = [
        { email: 'prof@web.local', name: 'Professora', role: 'professor', password: db.hashPassword('Senha-Antiga-2026'),
            assignedClasses: [{ courseId: COURSE, className: CLASS }] },
        { email: 'prof-outro@web.local', name: 'Outro', role: 'professor', password: db.hashPassword('Senha-Antiga-2026'),
            assignedClasses: [{ courseId: OTHER_COURSE, className: 'X' }] },
    ];
    db.memory.adminSessions = {
        [tokens.prof]: { email: 'prof@web.local', createdAt: now, lastSeen: now },
        [tokens.profOutro]: { email: 'prof-outro@web.local', createdAt: now, lastSeen: now },
    };
    db.memory.schools = [{ id: 'escola_a', name: 'Escola A', info: {}, branding: {} }];
    const webFile = (filename, extra = {}) => ({ id: `pw_${filename}`, name: 'Página web', path: `/uploads/${filename}`, type: 'pagina-web', ...extra });
    db.memory.courses = [
        { id: COURSE, name: 'Web', schoolId: 'escola_a', structure: [{ id: 'm1', name: 'Módulo 1', units: [
            { id: '1', name: 'Apostila web', apostilaKey: 'Ap_web', files: [webFile(ZIP_A, { entrada: 'SA1/apostila.html', secoes: ['intro', 'mal formado!', 'fim'], atividades: ['ex1'] })] },
            { id: '2', name: 'Só texto', apostilaKey: 'Ap_texto', files: [] },
            // Enviada pelo professor nos "Arquivos da unidade": vale o nome .pagina-web.zip.
            { id: '3', name: 'Outra página', apostilaKey: 'Ap_web_b', files: [{ id: 'f1', name: 'b.pagina-web.zip', path: `/uploads/${ZIP_B}`, type: 'other' }] },
            { id: '4', name: 'Duas pastas', apostilaKey: 'Ap_web_c', files: [{ id: 'f2', name: ZIP_C, path: `/uploads/${ZIP_C}`, type: 'other' }] },
        ] }] },
        { id: OTHER_COURSE, name: 'Outro', schoolId: 'escola_a', structure: [{ id: 'm1', name: 'M', units: [
            { id: '1', name: 'Outra', apostilaKey: 'Ap_outro', files: [webFile(ZIP_B)] },
        ] }] },
    ];
    db.memory.classes = [
        { name: CLASS, courseId: COURSE, releasedItems: {} },
        { name: OTHER_CLASS, courseId: COURSE, releasedItems: { Ap_web: false } },
        { name: 'X', courseId: OTHER_COURSE, releasedItems: {} },
    ];
    db.memory.students = [
        { id: 'alu_ana', name: 'Ana', email: ANA, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: CLASS, courseId: COURSE }], studentClass: CLASS },
        { id: 'alu_caio', name: 'Caio', email: CAIO, status: 'Ativo', password: db.hashPassword('123'), classes: [{ name: OTHER_CLASS, courseId: COURSE }], studentClass: OTHER_CLASS },
    ];
    db.memory.sessions = {
        [ANA]: { token: tokens.ana, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' },
        [CAIO]: { token: tokens.caio, createdAt: now, lastSeen: now, ip: '::ffff:127.0.0.1' },
    };
    db.memory.progress = {};
    db.memory.library = [];
    db.memory.auditLogs = [];
    delete db.memory.previewSessions;
}

const asAna = (url) => request(app).get(url).set('x-session-token', tokens.ana);
const accessUrl = (unit, extra = `courseId=${COURSE}&studentClass=${CLASS}`) => `/api/pagina-web/acesso?unidade=${unit}&${extra}`;

async function pageUrlFor(unit = 'Ap_web', call = asAna) {
    const response = await call(accessUrl(unit));
    assert.equal(response.status, 200, response.text);
    return response.body.url;
}

function tokenOf(url) {
    return url.split('/')[2];
}

test.before(async () => {
    await db.init();
    writeFiles();
    app = createApp();
});
test.beforeEach(() => { seed(); paginaWeb._clearGrants(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-MATERIAL-101] o aluno da turma recebe o endereço isolado com o token, sem a sessão, e os ids declarados que valem', async () => {
    const response = await asAna(accessUrl('Ap_web'));
    assert.equal(response.status, 200, response.text);
    assert.match(response.body.url, /^\/pagina-web\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}\/SA1\/apostila\.html$/);
    assert.ok(!response.text.includes(tokens.ana), 'a resposta não leva a sessão');
    assert.ok(!response.body.url.includes('ana'), 'a URL não leva o e-mail');
    assert.deepEqual(response.body.secoes, ['intro', 'fim']);
    assert.deepEqual(response.body.atividades, ['ex1']);
    assert.ok(response.body.expiraEm > Date.now() && response.body.expiraEm <= Date.now() + paginaWeb.TOKEN_TTL_MS + 1000);
    assert.equal(response.headers['cache-control'], 'no-store');
});

test('[UC-MATERIAL-101] sem login, aluno de outra turma, unidade bloqueada, outro curso e unidade sem página web', async () => {
    assert.equal((await request(app).get(accessUrl('Ap_web'))).status, 401);
    // Caio é da 2WEB, onde Ap_web está bloqueada; e não é da 1WEB.
    const caio = (url) => request(app).get(url).set('x-session-token', tokens.caio);
    assert.equal((await caio(accessUrl('Ap_web'))).status, 403);
    assert.equal((await caio(accessUrl('Ap_web', `courseId=${COURSE}&studentClass=${OTHER_CLASS}`))).status, 403);
    // Ana não é do outro curso.
    assert.equal((await asAna(accessUrl('Ap_outro', `courseId=${OTHER_COURSE}&studentClass=X`))).status, 403);
    // Unidade liberada, mas só texto.
    const semPagina = await asAna(accessUrl('Ap_texto'));
    assert.equal(semPagina.status, 404);
    assert.equal(semPagina.body.code, 'sem_pagina_web');
    // Chave fora do formato: 400 do inputSchema.
    assert.equal((await asAna('/api/pagina-web/acesso?unidade=../x&courseId=curso-web')).status, 400);
    // Unidade enviada pelo professor com o nome .pagina-web.zip: vale, com a entrada padrão.
    const enviada = await asAna(accessUrl('Ap_web_b'));
    assert.equal(enviada.status, 200);
    assert.match(enviada.body.url, /\/$/);
    // Sem ids gravados na unidade (enviada fora da importação): os que o HTML do ZIP declara.
    assert.deepEqual([...enviada.body.secoes].sort(), ['b-fim', 'b-intro']);
    assert.deepEqual(enviada.body.atividades, ['b:1']);
    const redirect = await request(app).get(enviada.body.url);
    assert.equal(redirect.status, 302);
    assert.match(redirect.headers.location, /\/index\.html$/);
    assert.match((await request(app).get(redirect.headers.location)).text, /Página B/);
});

test('[UC-MATERIAL-103] a página e os arquivos saem com a CSP isolada, o tipo real e nosniff', async () => {
    const url = await pageUrlFor();
    const page = await request(app).get(url);
    assert.equal(page.status, 200);
    // O charset do <meta> vai para o cabeçalho (a guarda do WebRTC entra antes do <meta>).
    assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
    assert.match(page.text, /<h1>Página A<\/h1>/);
    const csp = page.headers['content-security-policy'];
    const directives = csp.split(';').map(item => item.trim());
    assert.equal(directives[0], 'sandbox allow-scripts');
    for (const flag of ['allow-same-origin', 'allow-top-navigation', 'allow-forms', 'allow-popups', 'allow-modals']) assert.ok(!csp.includes(flag), `sem ${flag}`);
    for (const wanted of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-ancestors 'self'", "base-uri 'none'", "object-src 'none'"]) {
        assert.ok(directives.includes(wanted), `falta ${wanted} em ${csp}`);
    }
    // As fontes são só a pasta da própria página.
    const scriptSrc = directives.find(item => item.startsWith('script-src '));
    assert.match(scriptSrc, new RegExp(`^script-src http://127\\.0\\.0\\.1:\\d+/pagina-web/${tokenOf(url).replace(/[.]/g, '\\.')}/ `));
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    assert.match(page.headers['cache-control'], /no-store/);
    assert.equal(page.headers['set-cookie'], undefined);
    // Um segmento de token qualquer (com ';') não entra na política: a recusa sai com 'self'.
    const injected = await request(app).get('/pagina-web/a;script-src-elem%20*;/x.html');
    assert.ok([403, 404].includes(injected.status));
    assert.ok(!injected.headers['content-security-policy'].includes('script-src-elem'), injected.headers['content-security-policy']);
    assert.match(injected.headers['content-security-policy'], /^sandbox allow-scripts; default-src 'none'; script-src 'self' /);

    const base = url.replace(/apostila\.html$/, '');
    const css = await request(app).get(`${base}estilo.css`);
    assert.equal(css.status, 200);
    assert.equal(css.headers['content-type'], 'text/css; charset=utf-8');
    assert.equal(css.headers['access-control-allow-origin'], '*');
    const js = await request(app).get(`${base}app.js`);
    assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal(js.text, 'document.title += " (ok)";');
    const png = await request(app).get(`${base}imagens/a.png`).buffer(true);
    assert.equal(png.status, 200);
    assert.equal(png.headers['content-type'], 'image/png');
    assert.deepEqual(Buffer.from(png.body), PNG);
    // Página feita no Windows: a grafia sem diferença de maiúsculas acha o arquivo.
    assert.equal((await request(app).get(`${base}Imagens/A.PNG`)).status, 200);
    assert.equal((await request(app).get(`${base}sub/pagina2.html`)).status, 200);
    // HTML sempre com charset no cabeçalho (rodada 3): sem declaração e sem ser UTF-8, o
    // windows-1252; o navegador não adivinha.
    assert.equal((await request(app).get(`${base}latin.html`)).headers['content-type'], 'text/html; charset=windows-1252');
    // HEAD só com os cabeçalhos.
    const head = await request(app).head(`${base}estilo.css`);
    assert.equal(head.status, 200);
    // O que não é HTML sai com a política sem programa (rodada 2 do AG9c).
    assert.match(head.headers['content-security-policy'], /^sandbox; default-src 'none'; script-src 'none';/);
});

// Rodadas 2 e 3 do AG9c: o WebRTC (RTCPeerConnection), o <link rel="prerender"> e o quadro
// srcdoc passam por fora da CSP no Chromium. Todo .html e .htm sai com a guarda
// (paginaWebGuarda.js) como primeiro programa: o começo do arquivo é reescrito (só o
// <!doctype> fica antes dela) e o charset vai sempre no cabeçalho. XHTML, SVG, XML e o resto
// saem sem programa nenhum. A prova no navegador está no e2e pagina-web.spec.js.
const GUARD_TAG = `<script>${paginaWeb.GUARD_SCRIPT}</script>`;

test('[UC-MATERIAL-103] guarda: todo HTML (e o XHTML, lido como HTML) leva o <script> da guarda antes de qualquer programa; SVG e XML saem sem programa e como anexo', async () => {
    const url = await pageUrlFor();
    const base = url.replace(/apostila\.html$/, '');
    assert.match(paginaWeb.GUARD_SCRIPT, /RTCPeerConnection/);
    assert.match(paginaWeb.GUARD_SCRIPT, /prerender|relPermitidos/);
    // Rodada 4: o texto que vai para o leitor de XML (prefixo 'h:link', entidade da DTD) tem
    // regra própria, e as listas de argumentos não passam por Array.prototype.
    assert.match(paginaWeb.GUARD_SCRIPT, /xmlContext/);
    assert.match(paginaWeb.GUARD_SCRIPT, /<!ENTITY/);
    assert.ok(!/\bout\[j\]\s*=/.test(paginaWeb.GUARD_SCRIPT), 'sem out[j] = ...');
    // Só ASCII (vale em qualquer codificação) e nada que feche o <script> da guarda antes.
    assert.ok(!/[^\n\x20-\x7e]/.test(paginaWeb.GUARD_SCRIPT), 'guarda só em ASCII');
    assert.ok(!/<!--|<script|<\/script/i.test(paginaWeb.GUARD_SCRIPT), 'sem <!--, <script nem </script');

    const page = await request(app).get(url);
    // Depois do <!doctype> (modo padrão), antes do <html>, do <meta> e de todo <script> da página.
    assert.ok(page.text.startsWith(`<!doctype html>${GUARD_TAG}<html lang="pt-BR">`), page.text.slice(0, 120));
    assert.equal(page.headers['content-length'], String(Buffer.byteLength(page.text)));
    assert.equal(page.headers['x-dns-prefetch-control'], 'off');
    assert.match(page.headers['content-security-policy'], /^sandbox allow-scripts;/);

    // O comentário antes do <!doctype> sai (o navegador nunca o vê); o charset do <meta> vai
    // para o cabeçalho pelo nome canônico (ISO-8859-1 é o windows-1252 para o navegador).
    const comentario = await request(app).get(`${base}comentario.html`);
    assert.ok(comentario.text.startsWith(`<!DOCTYPE html>${GUARD_TAG}<html>`), comentario.text.slice(0, 120));
    assert.ok(comentario.text.indexOf(GUARD_TAG) < comentario.text.indexOf('window.x'));
    assert.equal(comentario.headers['content-type'], 'text/html; charset=windows-1252');

    // UTF-16 com BOM: a guarda entra nos mesmos bytes (UTF-16LE).
    const utf16 = await request(app).get(`${base}utf16.html`).buffer(true).parse((res, done) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
    });
    assert.equal(utf16.status, 200);
    assert.deepEqual(utf16.body.subarray(0, 2), Buffer.from([0xff, 0xfe]));
    assert.equal(utf16.body.subarray(2).toString('utf16le'), `<!doctype html>${GUARD_TAG}<p>Olá</p>`);
    assert.equal(utf16.headers['content-type'], 'text/html; charset=utf-16le');

    // SVG, XML e o resto que não é HTML saem sem programa nenhum (rodada 3).
    for (const name of ['figura.svg', 'dados.xml', 'app.js', 'estilo.css', 'imagens/a.png']) {
        const response = await request(app).get(`${base}${name}`).buffer(true);
        assert.equal(response.status, 200, name);
        const csp = response.headers['content-security-policy'];
        assert.match(csp, /^sandbox; default-src 'none'; script-src 'none';/, `${name}: ${csp}`);
        for (const wanted of ["connect-src 'none'", "frame-ancestors 'self'", "base-uri 'none'"]) assert.ok(csp.includes(wanted), `${name}: falta ${wanted}`);
        assert.equal(response.headers['x-dns-prefetch-control'], 'off');
        // Rodada 4: só o SVG e o XML saem como anexo (aberto como página, vira download que o
        // sandbox recusa); estilo, programa e imagem comum não.
        assert.equal(response.headers['content-disposition'], /\.(svg|xml)$/.test(name) ? 'attachment' : undefined, name);
    }
    // O arquivo que não é HTML não muda.
    assert.equal((await request(app).get(`${base}figura.svg`).buffer(true)).body.toString(), '<svg xmlns="http://www.w3.org/2000/svg"><script>new RTCPeerConnection()</script></svg>');
    // Rodada 4: o XHTML sai como HTML, com a guarda (o <?xml ...?> do começo sai).
    for (const name of ['pagina.xhtml', 'sem-raiz.xhtml']) {
        const response = await request(app).get(`${base}${name}`);
        assert.equal(response.status, 200, name);
        assert.equal(response.headers['content-type'], 'text/html; charset=utf-8', name);
        assert.match(response.headers['content-security-policy'], /^sandbox allow-scripts;/, name);
        assert.equal(response.headers['content-disposition'], undefined, name);
        assert.ok(response.text.startsWith(GUARD_TAG), `${name}: ${response.text.slice(0, 80)}`);
    }
    assert.equal((await request(app).get(`${base}pagina.xhtml`)).text, `${GUARD_TAG}<html xmlns="http://www.w3.org/1999/xhtml"><head><title>X</title></head><body/></html>`);
});

// Rodada 4 do AG9c: o <link rel="prerender"> estático num documento XML (XHTML, SVG, XML)
// que o quadro abre como página (meta refresh, link, location.href) pedia o endereço de fora
// sem programa nenhum. O XHTML sai como HTML (marcação estática tratada); o SVG e o XML como
// anexo. A prova com o ouvinte TCP está no e2e pagina-web.spec.js.
test('[UC-MATERIAL-103] documento XML aberto como página: XHTML vira HTML com o <link rel="prerender"> desligado; SVG e XML saem como anexo, também no HEAD', async () => {
    const url = await pageUrlFor();
    const base = url.replace(/apostila\.html$/, '');
    const xhtml = await request(app).get(`${base}prerender.xhtml`);
    assert.equal(xhtml.status, 200);
    assert.equal(xhtml.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(xhtml.text, `${GUARD_TAG}<html xmlns="http://www.w3.org/1999/xhtml"><head><x-link rel="prerender" href="http://exemplo.invalid/x"/></head><body><p>x</p></body></html>`);
    for (const [name, type] of [['prerender.svg', 'image/svg+xml; charset=utf-8'], ['prerender.xml', 'application/xml; charset=utf-8']]) {
        for (const method of ['get', 'head']) {
            const response = await request(app)[method](`${base}${name}`).buffer(true);
            assert.equal(response.status, 200, `${method} ${name}`);
            assert.equal(response.headers['content-disposition'], 'attachment', `${method} ${name}`);
            assert.equal(response.headers['content-type'], type, `${method} ${name}`);
            assert.match(response.headers['content-security-policy'], /^sandbox; default-src 'none'; script-src 'none';/);
        }
    }
    // A página que leva o quadro ao SVG continua uma página comum (com a guarda).
    const refresh = await request(app).get(`${base}refresh.html`);
    assert.ok(refresh.text.startsWith(`<!doctype html>${GUARD_TAG}<meta http-equiv="refresh"`), refresh.text.slice(0, 120));
});

test('[UC-MATERIAL-103] HTML que não deu para preparar não sai cru: 404', async () => {
    const url = await pageUrlFor();
    const original = paginaWebHtml.prepareHtml;
    paginaWebHtml.prepareHtml = () => null;
    try {
        const response = await request(app).get(url);
        assert.equal(response.status, 404);
        assert.ok(!response.text.includes('Página A'), response.text);
        assert.equal((await request(app).get(url.replace(/apostila\.html$/, 'pagina.xhtml'))).status, 404);
    } finally {
        paginaWebHtml.prepareHtml = original;
    }
    assert.equal((await request(app).get(url)).status, 200);
});

test("[UC-MATERIAL-103] guarda: comentário que o navegador fecha cedo ('<!-->', '--!>') e prólogo em ISO-2022-JP não põem programa da página antes dela", async () => {
    const url = await pageUrlFor();
    const base = url.replace(/apostila\.html$/, '');
    // '<!-->' fecha o comentário no navegador; aqui o começo inteiro sai e só o <!doctype> fica.
    const cedo = await request(app).get(`${base}fecha-cedo.html`);
    assert.equal(cedo.text, `<!doctype html>${GUARD_TAG}<p>cedo</p>`);
    const bang = await request(app).get(`${base}fecha-bang.html`);
    assert.equal(bang.text, `<!doctype html>${GUARD_TAG}<p>bang</p>`);
    // ISO-2022-JP (com estado) vira UTF-8 no servidor: o ESC$B não transforma a guarda em texto.
    const jis = await request(app).get(`${base}jis.html`).buffer(true);
    assert.equal(jis.headers['content-type'], 'text/html; charset=utf-8');
    assert.ok(jis.text.startsWith(GUARD_TAG), jis.text.slice(0, 80));
    assert.ok(!jis.text.includes('\x1b'), 'sem ESC na saída');
    assert.ok(jis.text.indexOf(GUARD_TAG) < jis.text.indexOf('window.R'));
});

test('[UC-MATERIAL-103] marcação estática: <iframe> e <link> com rel fora da lista (prerender, next...) não chegam ao navegador; a folha de estilo fica', async () => {
    const url = await pageUrlFor();
    const base = url.replace(/apostila\.html$/, '');
    const page = await request(app).get(`${base}estatico.html`);
    assert.equal(page.text, `<!doctype html>${GUARD_TAG}<link rel="stylesheet" href="estilo.css"><x-link rel="next prerender" href="http://exemplo.invalid/x"><x-iframe srcdoc="<p>oi</p>"></x-iframe><p>estático</p>`);
});

test('[UC-MATERIAL-103] prepareHtml: começo reescrito, codificação do cabeçalho e marcação estática', () => {
    const html = (text, encoding = 'latin1') => paginaWebHtml.prepareHtml(Buffer.from(text, encoding));
    const text = (out) => out.buffer.toString('latin1').replace(GUARD_TAG, '[G]');
    // Começo: só o <!doctype> fica; espaço, comentário, <?...?> e <!...> saem.
    assert.equal(text(html('<p>oi</p>')), '[G]<p>oi</p>');
    assert.equal(text(html(' \n<!-- a --><?xml version="1.0"?><!DOCTYPE html>\n<!-- b --><html>')), '<!DOCTYPE html>[G]<html>');
    assert.equal(text(html('<!doctype html><!--->x<script>A()</script>')), '<!doctype html>[G]');
    assert.equal(text(html('<!--><script>A()</script>--><p>')), '[G]<p>');
    // <!doctype> fora do ASCII vira o padrão.
    assert.equal(text(html('<!DOCTYPE html \xe9><p>')), '<!DOCTYPE html>[G]<p>');
    // UTF-8 com BOM: o BOM fica na frente.
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const withBom = paginaWebHtml.prepareHtml(Buffer.concat([bom, Buffer.from('  <!DOCTYPE html><p>é</p>')]));
    assert.deepEqual(withBom.buffer.subarray(0, 3), bom);
    assert.equal(withBom.buffer.subarray(3).toString('utf8'), `<!DOCTYPE html>${GUARD_TAG}<p>é</p>`);
    assert.equal(withBom.charset, 'utf-8');
    // UTF-16BE com BOM.
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('<!doctype html><p>', 'utf16le').swap16()]);
    const outBe = paginaWebHtml.prepareHtml(be);
    assert.equal(Buffer.from(outBe.buffer.subarray(2)).swap16().toString('utf16le'), `<!doctype html>${GUARD_TAG}<p>`);
    assert.equal(outBe.charset, 'utf-16be');
    // Charset: só os sem estado passam para o cabeçalho; desconhecido vale como não declarado.
    assert.equal(html('<meta charset="Shift_JIS"><p>').charset, 'shift_jis');
    assert.equal(html('<meta charset=latin1><p>').charset, 'windows-1252');
    assert.equal(html('<meta charset=utf-16><p>').charset, 'utf-8');
    assert.equal(html('<meta charset=x-desconhecido><p>ol\xe1').charset, 'windows-1252');
    assert.equal(html('<meta charset=x-desconhecido><p>olá', 'utf8').charset, 'utf-8');
    // A lista usa os nomes canônicos (os que o Node conhece; o que ele não conhece, como o
    // iso-8859-16, vale como não declarado e o cabeçalho leva UTF-8 ou windows-1252).
    for (const name of paginaWebHtml.CODIFICACOES_SEM_ESTADO) {
        let canonical = null;
        try { canonical = new TextDecoder(name).encoding; } catch (error) { canonical = name; }
        assert.equal(canonical, name);
    }
    const jis = html('<meta charset="ISO-2022-JP"><p>\x1b$B$"\x1b(B</p>');
    assert.equal(jis.charset, 'utf-8');
    assert.equal(jis.buffer.toString('utf8'), `${GUARD_TAG}<meta charset="ISO-2022-JP"><p>あ</p>`);
    // Marcação estática.
    const n = paginaWebHtml.neutralizeStaticMarkup;
    assert.equal(n('<link rel=stylesheet href=a.css><LINK REL="icon" href="i.png" /><link href="b.css" rel=\'stylesheet\'>'), '<link rel=stylesheet href=a.css><LINK REL="icon" href="i.png" /><link href="b.css" rel=\'stylesheet\'>');
    assert.equal(n('<link rel=prerender href=x><link rel="pre&#114;ender" href=x><link/rel=prerender><link rel=stylesheet rel=next><link rel=preconnect href=//x><link rel=dns-prefetch href=//x>'),
        '<x-link rel=prerender href=x><x-link rel="pre&#114;ender" href=x><x-link/rel=prerender><x-link rel=stylesheet rel=next><x-link rel=preconnect href=//x><x-link rel=dns-prefetch href=//x>');
    // A forma fora da estrita também sai (valor com '>' ou '<').
    assert.equal(n('<link title="a>b" rel=prerender href=x>'), '<x-link title="a>b" rel=prerender href=x>');
    assert.equal(n('<IFRAME src=x></iframe><frameset><frame src=y><fencedframe></fencedframe>'), '<x-IFRAME src=x></x-iframe><x-frameset><x-frame src=y><x-fencedframe></x-fencedframe>');
    // Outra tag que só começa com 'link' não muda.
    assert.equal(n('<linkado>'), '<linkado>');
});

test("[UC-MATERIAL-103] caminho preso à raiz da página: '..', barra invertida, NUL, letra de unidade, link simbólico e programa", async () => {
    const url = await pageUrlFor();
    const token = tokenOf(url);
    const raw = (suffix) => request(app).get(`/pagina-web/${token}/${suffix}`);
    for (const suffix of ['..%2Ffora.html', '%2E%2E/fora.html', 'SA1/%2e%2e/%2e%2e/fora.html', 'SA1%5Cinvertida.html', 'SA1/invertida.html', 'SA1/apostila.html%00', 'C:/SA1/apostila.html', 'SA1//apostila.html', 'SA1%2Fapostila.html', 'SA1/atalho.html', 'SA1/programa.exe', 'SA1/nao-existe.html', '%E0%A4%A']) {
        const response = await raw(suffix);
        // '%2E%2E' o próprio cliente HTTP já junta como '..' (regra do WHATWG URL): o pedido
        // chega como outro token e sai 403. O resto chega aqui e sai 404. Nunca o arquivo.
        assert.ok([403, 404].includes(response.status), `${suffix}: ${response.status}`);
        assert.equal(response.text, 'Página indisponível.');
        assert.match(response.headers['content-security-policy'], /^sandbox allow-scripts;/, `${suffix}: CSP também na recusa`);
    }
    // Só leitura: outro método sai 405, com a CSP da página.
    const post = await request(app).post(url).send({ a: 1 });
    assert.equal(post.status, 405);
    assert.match(post.headers['content-security-policy'], /^sandbox allow-scripts;/);
    // O arquivo de outra unidade não sai pelo token desta.
    assert.equal((await raw('so-da-b.html')).status, 404);
    assert.equal((await raw('index.html')).status, 404);
});

test('[UC-MATERIAL-102] token: sem token, adulterado, trocado, vencido e de outra unidade', async () => {
    const url = await pageUrlFor();
    const token = tokenOf(url);
    const [payload, sig] = token.split('.');
    const get = (value) => request(app).get(`/pagina-web/${value}/SA1/apostila.html`);
    assert.equal((await get('sem-token')).status, 403);
    // Um caractere a mais, a menos ou trocado na assinatura ou nos dados.
    const flip = (text, at) => text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
    assert.equal((await get(`${flip(payload, 3)}.${sig}`)).status, 403);
    assert.equal((await get(`${payload}.${flip(sig, 10)}`)).status, 403);
    // Dados forjados (outro id e prazo) com a assinatura do token verdadeiro.
    const forged = Buffer.from(JSON.stringify({ v: 1, i: 'outra-concessao', x: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    assert.equal((await get(`${forged}.${sig}`)).status, 403);
    // O token da página B não abre a página A, e o da A não abre arquivo da B.
    const urlB = await pageUrlFor('Ap_web_b');
    const tokenB = tokenOf(urlB);
    assert.equal((await request(app).get(`/pagina-web/${tokenB}/SA1/apostila.html`)).status, 404);
    assert.equal((await get(`${payload}.${tokenB.split('.')[1]}`)).status, 403);
    // Vencido.
    assert.equal((await get(token)).status, 200);
    paginaWeb._expireAllTokens();
    const expired = await get(token);
    assert.equal(expired.status, 403);
    assert.equal(expired.text, 'Página indisponível.');
    // Reinício do servidor: a memória das concessões zera e o token não vale mais.
    const again = await pageUrlFor();
    paginaWeb._clearGrants();
    assert.equal((await request(app).get(again)).status, 403);
});

test('[UC-MATERIAL-102] a cada arquivo o acesso é conferido de novo: sessão encerrada, aluno desativado, unidade escondida, página tirada e manutenção', async () => {
    const check = async (change) => {
        seed();
        const url = await pageUrlFor();
        assert.equal((await request(app).get(url)).status, 200);
        change();
        return (await request(app).get(url)).status;
    };
    assert.equal(await check(() => { delete db.memory.sessions[ANA]; }), 403, 'Sair');
    assert.equal(await check(() => { db.memory.students[0].status = 'Inativo'; }), 403, 'aluno desativado');
    assert.equal(await check(() => { db.memory.students[0].classes = []; }), 403, 'fora da turma');
    assert.equal(await check(() => { db.memory.classes[0].releasedItems = { Ap_web: false }; }), 403, 'unidade bloqueada depois');
    assert.equal(await check(() => { db.memory.classes[0].studentReleasedItems = { [ANA]: { Ap_web: false } }; }), 403, 'bloqueada só para a Ana');
    assert.equal(await check(() => { db.memory.courses[0].structure[0].units[0].files = []; }), 403, 'página tirada da unidade');
    assert.equal(await check(() => { db.memory.courses[0].deleted = true; }), 403, 'curso excluído');
    assert.equal(await check(() => { db.memory.config.settings = { maintenance: { enabled: true } }; }), 403, 'manutenção');
    // A página de outra pessoa: o token da Ana continua só da Ana (o Caio não ganha nada
    // com ele, e a Ana não abre o que é do Caio).
    seed();
    const caio = await request(app).get(accessUrl('Ap_web', `courseId=${COURSE}&studentClass=${OTHER_CLASS}`)).set('x-session-token', tokens.caio);
    assert.equal(caio.status, 403);
});

test('[UC-MATERIAL-101] equipe: professor da turma abre; de outro curso não; a política de rede do painel vale para os arquivos', async () => {
    const asProf = (url, token = tokens.prof) => request(app).get(url).set('x-admin-session', token);
    const url = await pageUrlFor('Ap_web', asProf);
    assert.equal((await request(app).get(url)).status, 200);
    assert.equal((await asProf(accessUrl('Ap_web'), tokens.profOutro)).status, 403);
    // Professor que saiu: a página para de abrir.
    delete db.memory.adminSessions[tokens.prof];
    assert.equal((await request(app).get(url)).status, 403);
    // Painel só neste computador: o arquivo pedido de outro aparelho é recusado.
    seed();
    const local = await pageUrlFor('Ap_web', asProf);
    db.memory.config.settings = { network: { adminAccess: 'local' } };
    const remote = createApp({ network: { isThisComputer: () => false } });
    assert.equal((await request(remote).get(local)).status, 403);
    assert.equal((await request(app).get(local)).status, 200);
});

test('[UC-MATERIAL-101] pré-visualização como aluno: a prévia da turma abre a página; encerrada, os arquivos param', async () => {
    const opened = await request(app).post('/api/admin/preview-sessions').set('x-admin-session', tokens.prof).send({ courseId: COURSE, studentClass: CLASS });
    assert.equal(opened.status, 200, opened.text);
    const preview = opened.body.previewToken;
    const access = await request(app).get(accessUrl('Ap_web')).set('x-preview-session', preview);
    assert.equal(access.status, 200, access.text);
    assert.equal((await request(app).get(access.body.url)).status, 200);
    // Em manutenção a prévia (do instrutor) continua abrindo, como o portal (server.js).
    db.memory.config.settings = { maintenance: { enabled: true } };
    assert.equal((await request(app).get(access.body.url)).status, 200, 'prévia em manutenção');
    assert.equal((await request(app).get(accessUrl('Ap_web')).set('x-preview-session', preview)).status, 200);
    db.memory.config.settings = {};
    // Outra turma no endereço: a prévia vale só para a dela.
    assert.equal((await request(app).get(accessUrl('Ap_web', `courseId=${COURSE}&studentClass=${OTHER_CLASS}`)).set('x-preview-session', preview)).status, 403);
    delete db.memory.previewSessions;
    assert.equal((await request(app).get(access.body.url)).status, 403);
});

test('[UC-MATERIAL-102] utilitários: ids declarados, caminho pedido e unidade', () => {
    assert.deepEqual(paginaWeb.cleanItemIds(['a', 'a', 'b c', 'x'.repeat(101), 'ok:1.2-3_', 7]), ['a', 'ok:1.2-3_']);
    assert.equal(paginaWeb.requestedPath('/pagina-web/t.k/a/b%20c.png', 't.k'), 'a/b c.png');
    assert.equal(paginaWeb.requestedPath('/pagina-web/t.k', 't.k'), '');
    assert.equal(paginaWeb.requestedPath('/pagina-web/t.k/a/../b', 't.k'), null);
    assert.equal(paginaWeb.requestedPath('/pagina-web/outro/a', 't.k'), null);
    assert.equal(paginaWeb.paginaWebOfUnit({ files: [{ path: '/uploads/x.zip', type: 'other', name: 'x.zip' }] }), null);
    assert.equal(paginaWeb.paginaWebOfUnit({ files: [{ path: '/uploads/../x.zip', type: 'pagina-web' }] }), null);
    assert.deepEqual(paginaWeb.paginaWebOfUnit({ files: [{ path: '/uploads/x.zip', type: 'pagina-web', entrada: '../a.html' }] }), { filename: 'x.zip', entrada: '', secoes: [], atividades: [] });
});

// Revisão do AG9c.
test('[UC-MATERIAL-101] ZIP sem ids gravados: valem só os ids da pasta da entrada, não os de outra pasta do ZIP', async () => {
    const response = await asAna(accessUrl('Ap_web_c'));
    assert.equal(response.status, 200, response.text);
    assert.match(response.body.url, /\/$/);
    assert.deepEqual(response.body.secoes, ['c-sa1']);
    assert.deepEqual(response.body.atividades, ['c-sa1-ex']);
    const redirect = await request(app).get(response.body.url);
    assert.match(redirect.headers.location, /\/SA1\/apostila\.html$/);
});

test('[UC-MATERIAL-103] quadro e Worker fechados na política; Permissions-Policy só com recursos conhecidos', async () => {
    const page = await request(app).get(await pageUrlFor());
    const directives = page.headers['content-security-policy'].split(';').map(item => item.trim());
    assert.ok(directives.includes("frame-src 'none'"), directives.join(' | '));
    assert.ok(directives.includes("worker-src 'none'"), directives.join(' | '));
    assert.ok(!page.headers['permissions-policy'].includes('bluetooth'), page.headers['permissions-policy']);
    assert.match(page.headers['permissions-policy'], /camera=\(\), microphone=\(\), geolocation=\(\)/);
});

test('[UC-MATERIAL-102] uma pessoa que pede tokens sem parar só perde os dela; os dos colegas continuam valendo', async () => {
    const colega = paginaWeb.issueToken({ role: 'aluno', email: CAIO, sessionToken: tokens.caio, unitKey: 'Ap_web', courseId: COURSE, className: OTHER_CLASS });
    const primeiros = [];
    for (let i = 0; i < paginaWeb.MAX_GRANTS_PER_PERSON + 20; i += 1) {
        primeiros.push(paginaWeb.issueToken({ role: 'aluno', email: ANA, sessionToken: tokens.ana, unitKey: 'Ap_web', courseId: COURSE, className: CLASS }).token);
    }
    assert.ok(paginaWeb.readToken(colega.token), 'o token do colega continua');
    assert.equal(paginaWeb.readToken(primeiros[0]), null, 'o mais antigo da própria pessoa sai');
    assert.ok(paginaWeb.readToken(primeiros[primeiros.length - 1]), 'o mais novo vale');
    const vivos = primeiros.filter(token => paginaWeb.readToken(token)).length;
    assert.equal(vivos, paginaWeb.MAX_GRANTS_PER_PERSON);
    // Pela rota também: a página aberta mais recente continua abrindo.
    const url = await pageUrlFor();
    assert.equal((await request(app).get(url)).status, 200);
});
