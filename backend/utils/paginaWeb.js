// Página web isolada (fase 4, AG9c; decisão do Alan de 01/12/2026: a apostila web do
// material importado abre "como ela é, isolada", dentro do IClass, numa área protegida sem
// internet e sem acesso aos dados do IClass).
//
// O que mora aqui (sem Express e sem banco; quem decide o acesso é routes/paginasWeb.js):
// - a unidade do tipo "página web": um item de unit.files com type 'pagina-web' (o que a
//   importação grava) ou com o nome terminado em '.pagina-web.zip' (o professor que envia
//   o ZIP pelos "Arquivos da unidade"), apontando para '/uploads/<arquivo>.zip'. O ZIP guarda
//   a pasta da página (HTML, CSS, JS, imagens, fontes); a entrada é unit.files[].entrada ou,
//   sem ela, o index.html da raiz do ZIP (ou o .html mais raso). Os ids de seção e atividade
//   que a página declarou (data-iclass-secao e data-iclass-atividade, docs/GUIA_MATERIAL_WEB.md)
//   ficam em unit.files[].secoes e .atividades: só eles valem na ponte de progresso;
// - o TOKEN DE CAPACIDADE: a sessão do IClass vai num cabeçalho, que o iframe não manda.
//   A casca (já logada) pede um token curto (TOKEN_TTL_MS) e a página é servida em
//   /pagina-web/<token>/<caminho>, para os caminhos relativos funcionarem. O token é
//   base64url({ v, i, x }) + '.' + HMAC-SHA256 com um segredo que nasce a cada início do
//   servidor (reiniciar invalida os tokens; a casca pede outro). 'i' aponta para a
//   concessão guardada só na memória (quem, qual unidade, curso e turma e a sessão que pediu),
//   que a rota confere de novo a cada arquivo; nada de e-mail nem sessão na URL;
// - a leitura do ZIP pelo zipInspect.js (só o diretório central e a entrada pedida, sem
//   extrair nada no disco), com o caminho preso à raiz da página: '..', '.', segmento vazio,
//   barra invertida, NUL, caractere de controle, letra de unidade ('C:') e entrada gravada
//   como link simbólico são recusados;
// - os cabeçalhos da resposta: CSP com 'sandbox allow-scripts' (vale também se a URL for
//   aberta fora do iframe: origem opaca, sem cookie nem localStorage do IClass), tudo só da
//   própria página, connect-src 'none' (nada de fetch, XHR, WebSocket ou beacon),
//   frame-src e worker-src 'none', form-action 'none', frame-ancestors 'self' e base-uri
//   'none'; nosniff e o tipo real. A NAVEGAÇÃO do próprio quadro (location.href = ...) não
//   é desta política: quem a limita é o frame-src da página que contém o quadro. Por isso a
//   casca (PaginaWebFrame.jsx) põe o iframe da página dentro de um quadro do próprio IClass
//   cuja política só deixa abrir /pagina-web/<token>/ (o frame-src geral do leitor deixa o
//   YouTube e o Vimeo da Biblioteca, que a página usaria para mandar dados para fora);
// - a guarda: todo .html, .htm e .xhtml servido leva na frente um <script>
//   (paginaWebGuarda.js) que fecha o que a CSP não fecha no Chromium (WebRTC,
//   <link rel="prerender">, quadro srcdoc), com o começo do arquivo, a codificação e a
//   marcação estática tratados no servidor (paginaWebHtml.js); o resto (SVG, XML, CSS,
//   JS...) sai com a política sem programa;
// - documento XML (rodada 4): o NoState Prefetch do Chromium não precisa de programa; um
//   <link rel="prerender"> estático (ou 'h:link' com prefixo, ou vindo de entidade) num SVG
//   ou XML que o quadro abre como documento já manda um pedido para fora. Em vez de ler XML
//   no servidor, o .xhtml sai como HTML (com a guarda e a marcação estática tratada) e o
//   .svg e o .xml saem com 'Content-Disposition: attachment': como recurso (<img>, fundo
//   do CSS) o navegador ignora o cabeçalho; como documento (navegação, meta refresh, link
//   clicado, janela de cima) vira download, que o sandbox sem allow-downloads recusa. Não
//   depende do Sec-Fetch-Dest, que o navegador só manda em endereço seguro (HTTPS ou
//   localhost), e o IClass roda em HTTP na rede da escola.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zipInspect = require('./zipInspect.js');
const paginaWebHtml = require('./paginaWebHtml.js');
const { GUARD_SCRIPT } = require('./paginaWebGuarda.js');

const TOKEN_TTL_MS = 20 * 60 * 1000;
const MAX_GRANTS = 5000;
// Concessões vivas de uma pessoa (cada "Recarregar" e cada unidade aberta pede uma): passou
// disto, sai a mais antiga DELA. Assim um aluno que pede tokens sem parar não enche a memória
// nem derruba a página aberta dos colegas.
const MAX_GRANTS_PER_PERSON = 40;
const TOKEN_SECRET = crypto.randomBytes(32);
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,300}\.[A-Za-z0-9_-]{43}$/;
// Ids de seção e de atividade que a página declara e manda na ponte de progresso.
const ITEM_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,100}$/;
const MAX_DECLARED_ITEMS = 200;
const UPLOAD_ZIP_PATH = /^\/uploads\/([A-Za-z0-9][A-Za-z0-9._-]{0,199}\.zip)$/i;
const PAGE_ZIP_NAME = /\.pagina-web\.zip$/i;
const MAX_PATH_LENGTH = 512;
// Um arquivo da página passa disto? Não sai (a importação já limita o pacote).
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;
// Texto (HTML, CSS, JS...) é lido inteiro para decidir o charset; maior que isto, não sai.
const MAX_TEXT_BYTES = 16 * 1024 * 1024;

// Tipo de cada extensão servida. O que não está aqui não sai (programa, documento do
// Office, Python...): a página só recebe o que um navegador usa para mostrá-la.
const CONTENT_TYPES = Object.freeze({
    // O .xhtml sai como HTML: o leitor de XML do navegador não passa pela guarda nem pela
    // marcação estática tratada (rodada 4).
    '.html': 'text/html', '.htm': 'text/html', '.xhtml': 'text/html',
    '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
    '.json': 'application/json', '.map': 'application/json', '.txt': 'text/plain', '.csv': 'text/csv',
    '.xml': 'application/xml', '.vtt': 'text/vtt', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
    '.pdf': 'application/pdf', '.wasm': 'application/wasm',
});
// Só o .html, o .htm e o .xhtml (lido como HTML) rodam programa, com a guarda.
const HTML_EXTENSIONS = new Set(['.html', '.htm', '.xhtml']);
// Documento que o navegador leria com o leitor de XML se o quadro o abrisse: sai sempre como
// anexo (ver o começo do arquivo). Como imagem ou recurso continua valendo.
const ATTACHMENT_EXTENSIONS = new Set(['.svg', '.xml']);
const TEXT_TYPES = new Set(['.html', '.htm', '.xhtml', '.css', '.js', '.mjs', '.json', '.map', '.txt', '.csv', '.xml', '.vtt', '.svg']);

// ------------------------------------------------------------------ unidade

function cleanItemIds(value) {
    if (!Array.isArray(value)) return [];
    const out = [];
    for (const item of value) {
        if (typeof item !== 'string' || !ITEM_ID_PATTERN.test(item) || out.includes(item)) continue;
        out.push(item);
        if (out.length >= MAX_DECLARED_ITEMS) break;
    }
    return out;
}

// Caminho relativo seguro dentro do ZIP ('SA1/apostila.html'); null quando não é.
function safeRelativePath(value) {
    if (typeof value !== 'string' || !value || value.length > MAX_PATH_LENGTH) return null;
    const segments = value.split('/');
    if (!segments.every(isSafeSegment)) return null;
    return segments.join('/').normalize('NFC');
}

function isSafeSegment(segment) {
    if (!segment || segment === '.' || segment === '..') return false;
    // Barra invertida, NUL e caractere de controle; ':' pega 'C:' e 'arquivo:fluxo' do NTFS.
    return !/[\\\u0000-\u001f\u007f:]/.test(segment);
}

// O item de unit.files que faz da unidade uma página web, ou null.
function paginaWebOfUnit(unit) {
    const files = unit && Array.isArray(unit.files) ? unit.files : [];
    for (const file of files) {
        if (!file || typeof file !== 'object' || typeof file.path !== 'string') continue;
        const match = UPLOAD_ZIP_PATH.exec(file.path);
        if (!match) continue;
        const marked = file.type === 'pagina-web' || PAGE_ZIP_NAME.test(String(file.name || '')) || PAGE_ZIP_NAME.test(match[1]);
        if (!marked) continue;
        return {
            filename: match[1],
            entrada: safeRelativePath(file.entrada) || '',
            secoes: cleanItemIds(file.secoes),
            atividades: cleanItemIds(file.atividades),
        };
    }
    return null;
}

// A unidade da estrutura com a apostila 'key' (chave exata, como o data.js usa).
function findUnit(structure, key) {
    const wanted = String(key || '');
    if (!wanted) return null;
    for (const module of Array.isArray(structure) ? structure : []) {
        for (const unit of (module && (module.units || module.items)) || []) {
            if (unit && unit.apostilaKey === wanted) return unit;
        }
    }
    return null;
}

// ------------------------------------------------------------------ token

function signature(payload) {
    return crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
}

const grants = new Map();

const personOf = grant => `${grant.role}:${grant.email}`;

function pruneGrants(now, person) {
    const own = [];
    for (const [id, grant] of grants) {
        if (grant.exp <= now) grants.delete(id);
        else if (personOf(grant) === person) own.push(id);
    }
    // A ordem do Map é a de criação: as primeiras são as mais antigas.
    while (own.length >= MAX_GRANTS_PER_PERSON) grants.delete(own.shift());
    while (grants.size >= MAX_GRANTS) grants.delete(grants.keys().next().value);
}

// grant: { role: 'aluno'|'previa'|'equipe', email, sessionToken, unitKey, courseId,
// className }. Devolve { token, expiresAt }.
function issueToken(grant, now = Date.now()) {
    pruneGrants(now, personOf(grant));
    const id = crypto.randomBytes(18).toString('base64url');
    const exp = now + TOKEN_TTL_MS;
    const expSeconds = Math.floor(exp / 1000);
    grants.set(id, { ...grant, exp: expSeconds * 1000 });
    const payload = Buffer.from(JSON.stringify({ v: 1, i: id, x: expSeconds }), 'utf8').toString('base64url');
    return { token: `${payload}.${signature(payload)}`, expiresAt: expSeconds * 1000 };
}

// A concessão de um token válido (assinatura, prazo e concessão na memória), ou null.
function readToken(token, now = Date.now()) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
    const [payload, sig] = token.split('.');
    const expected = Buffer.from(signature(payload), 'utf8');
    const given = Buffer.from(sig, 'utf8');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    let data;
    try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (error) { return null; }
    if (!data || data.v !== 1 || typeof data.i !== 'string' || !Number.isSafeInteger(data.x)) return null;
    if (data.x * 1000 <= now) return null;
    const grant = grants.get(data.i);
    if (!grant || grant.exp !== data.x * 1000 || grant.exp <= now) return null;
    return grant;
}

// Só para os testes: o token passa a valer como vencido / a memória das concessões zera.
function _expireAllTokens() {
    for (const grant of grants.values()) grant.exp = 0;
}
function _clearGrants() {
    grants.clear();
}

// ------------------------------------------------------------------ caminho pedido

// Segmentos do caminho pedido depois de /pagina-web/<token>/, a partir do caminho cru
// (req.path, ainda com %XX): cada segmento é decodificado e conferido sozinho, então
// '%2F', '%5C', '%00' e '%2E%2E' também são recusados. '' = a entrada da página.
// Devolve o caminho relativo ou null (recusado).
function requestedPath(rawPath, token) {
    const prefix = `/pagina-web/${token}`;
    if (typeof rawPath !== 'string' || !rawPath.startsWith(prefix)) return null;
    const rest = rawPath.slice(prefix.length);
    if (rest === '' || rest === '/') return '';
    if (!rest.startsWith('/') || rest.length > MAX_PATH_LENGTH * 3) return null;
    const out = [];
    for (const raw of rest.slice(1).split('/')) {
        let segment;
        try { segment = decodeURIComponent(raw); } catch (error) { return null; }
        if (!isSafeSegment(segment) || segment.includes('/')) return null;
        out.push(segment);
    }
    const joined = out.join('/').normalize('NFC');
    return joined.length > MAX_PATH_LENGTH ? null : joined;
}

// Endereço de um caminho relativo da página: cada segmento codificado.
function pageUrl(token, relative) {
    return `/pagina-web/${token}/${String(relative || '').split('/').map(encodeURIComponent).join('/')}`;
}

// ------------------------------------------------------------------ ZIP

// Índice do ZIP por arquivo, refeito quando o arquivo muda (mtime e tamanho).
const zipCache = new Map();
const ZIP_CACHE_MAX = 16;

function isUsableEntry(entry) {
    if (!entry || entry.isDirectory || entry.encrypted || (entry.method !== 0 && entry.method !== 8)) return false;
    if (zipInspect.isSymlinkEntry(entry)) return false;
    if (typeof entry.rawName !== 'string' || entry.rawName.includes('\\') || entry.rawName.startsWith('/')) return false;
    return safeRelativePath(entry.name) !== null && Number.isFinite(entry.size) && entry.size <= MAX_ENTRY_BYTES;
}

// { stat, directory, byName (caminho exato), byLower (sem diferença de maiúsculas, só
// quando um só arquivo casa), defaultEntry } ou null (não é arquivo comum, ou não é ZIP).
async function zipIndex(filePath) {
    let stat;
    try { stat = await fs.promises.lstat(filePath); } catch (error) { return null; }
    if (!stat.isFile()) return null; // link simbólico ou pasta: recusado
    const key = `${stat.mtimeMs}:${stat.size}`;
    const cached = zipCache.get(filePath);
    if (cached && cached.key === key) return cached;
    let handle;
    let directory;
    try {
        handle = await fs.promises.open(filePath, 'r');
        directory = await zipInspect.readZipDirectory(zipInspect.fileSource(filePath, handle, stat.size));
    } catch (error) {
        directory = null;
    } finally {
        if (handle) await handle.close().catch(() => {});
    }
    if (!directory) return null;
    const byName = new Map();
    const byLower = new Map();
    for (const entry of directory.entries) {
        if (!isUsableEntry(entry)) continue;
        const name = safeRelativePath(entry.name);
        if (byName.has(name)) continue;
        byName.set(name, entry);
        const lower = name.toLowerCase();
        byLower.set(lower, byLower.has(lower) ? null : entry);
    }
    // A entrada padrão: o .html mais raso; empate pelo nome, por código de caractere (é só
    // para a escolha ser sempre a mesma, não uma ordem para mostrar).
    const htmlNames = [...byName.keys()].filter(name => /\.html?$/i.test(name))
        .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0));
    const index = htmlNames.find(name => /^index\.html?$/i.test(name));
    const result = { key, stat, directory, byName, byLower, defaultEntry: index || htmlNames[0] || '' };
    zipCache.set(filePath, result);
    while (zipCache.size > ZIP_CACHE_MAX) zipCache.delete(zipCache.keys().next().value);
    return result;
}

// Ids que as páginas HTML do ZIP declaram para a ponte de progresso (data-iclass-secao e
// data-iclass-atividade, a mesma leitura da importação, unitPaginasWeb.js), guardados junto
// do índice (refeitos quando o arquivo muda). Só as páginas da pasta da entrada (entrada
// gravada ou, sem ela, a padrão) e das subpastas dela: uma página de outra pasta do ZIP não
// declara ids desta unidade. Lê no máximo DECLARED_SCAN_FILES páginas de até
// DECLARED_SCAN_BYTES cada. { secoes, atividades } (listas vazias sem nada declarado).
const DECLARED_SCAN_FILES = 50;
const DECLARED_SCAN_BYTES = 4 * 1024 * 1024;
const DECLARED_ATTRIBUTE = /\bdata-iclass-(secao|atividade)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/gi;
async function declaredItemsOfZip(filePath, entrada = '') {
    const empty = { secoes: [], atividades: [] };
    const index = await zipIndex(filePath);
    if (!index) return empty;
    const start = (entrada && findEntry(index, entrada) ? safeRelativePath(findEntry(index, entrada).name) : '') || index.defaultEntry;
    if (!start) return empty;
    const folder = start.includes('/') ? start.slice(0, start.lastIndexOf('/') + 1) : '';
    if (!index.declared) index.declared = new Map();
    if (index.declared.has(folder)) return index.declared.get(folder);
    const secoes = [];
    const atividades = [];
    const pages = [...index.byName.entries()].filter(([name, entry]) => /\.html?$/i.test(name) && name.startsWith(folder) && entry.size <= DECLARED_SCAN_BYTES)
        .sort(([a], [b]) => (a === start ? -1 : b === start ? 1 : 0)).slice(0, DECLARED_SCAN_FILES);
    let handle;
    try {
        handle = await fs.promises.open(filePath, 'r');
        const source = zipInspect.fileSource(filePath, handle, index.stat.size);
        for (const [, entry] of pages) {
            const buffer = await zipInspect.readZipEntryBuffer(source, index.directory, entry, entry.size);
            if (!buffer) continue;
            for (const match of buffer.toString('utf8').matchAll(DECLARED_ATTRIBUTE)) {
                const id = String(match[2] ?? match[3] ?? match[4] ?? '').trim();
                const list = match[1].toLowerCase() === 'secao' ? secoes : atividades;
                if (ITEM_ID_PATTERN.test(id) && !list.includes(id) && list.length < MAX_DECLARED_ITEMS) list.push(id);
            }
        }
    } catch (error) {
        return empty;
    } finally {
        if (handle) await handle.close().catch(() => {});
    }
    index.declared.set(folder, { secoes, atividades });
    return index.declared.get(folder);
}

// Entrada pedida: o caminho exato ou, se não houver, o único com a mesma grafia sem
// diferença de maiúsculas (página feita no Windows, que não diferencia).
function findEntry(index, relative) {
    if (!index || !relative) return null;
    return index.byName.get(relative) || index.byLower.get(relative.toLowerCase()) || null;
}

function contentTypeOf(name) {
    return CONTENT_TYPES[path.extname(String(name || '')).toLowerCase()] || null;
}

// Charset do texto que não é .html nem .htm (o HTML tem o dele em paginaWebHtml.js): o BOM
// ou o @charset do CSS valem; sem declaração, UTF-8 quando os bytes são UTF-8 válidos.
function textContentType(type, ext, buffer) {
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return `${type}; charset=utf-8`;
    const head = buffer.subarray(0, 2048).toString('latin1');
    if (ext === '.css' && /^@charset\s/i.test(head)) return type;
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return `${type}; charset=utf-8`;
    } catch (error) {
        return type;
    }
}

// Lê a entrada inteira (texto) ou abre o fluxo (o resto). Devolve { type, buffer, scripts,
// attachment } ou { type, stream, close, scripts, attachment }, ou null (não deu para ler).
// scripts: true só no HTML que recebeu a guarda (paginaWebHtml.prepareHtml); o resto sai com
// a política sem programa. HTML que não deu para preparar não sai (nunca cru). attachment:
// true no SVG e no XML (ATTACHMENT_EXTENSIONS).
async function openPageFile(filePath, index, entry) {
    const ext = path.extname(entry.name).toLowerCase();
    const type = contentTypeOf(entry.name);
    if (!type) return null;
    const handle = await fs.promises.open(filePath, 'r');
    const close = () => handle.close().catch(() => {});
    try {
        const source = zipInspect.fileSource(filePath, handle, index.stat.size);
        if (TEXT_TYPES.has(ext)) {
            if (entry.size > MAX_TEXT_BYTES) { await close(); return null; }
            const buffer = await zipInspect.readZipEntryBuffer(source, index.directory, entry, entry.size);
            await close();
            if (!buffer) return null;
            if (HTML_EXTENSIONS.has(ext)) {
                const prepared = paginaWebHtml.prepareHtml(buffer);
                return prepared ? { type: `${type}; charset=${prepared.charset}`, buffer: prepared.buffer, scripts: true, attachment: false } : null;
            }
            return { type: textContentType(type, ext, buffer), buffer, scripts: false, attachment: ATTACHMENT_EXTENSIONS.has(ext) };
        }
        const stream = await zipInspect.openEntryStream(source, index.directory, entry);
        if (!stream) { await close(); return null; }
        return { type, stream, close, size: entry.size, scripts: false, attachment: ATTACHMENT_EXTENSIONS.has(ext) };
    } catch (error) {
        await close();
        return null;
    }
}

// ------------------------------------------------------------------ cabeçalhos

// Base das fontes da CSP: a pasta da página (/pagina-web/<token>/) no endereço pedido;
// sem um Host reconhecível, 'self'.
function sourceBase(req, token) {
    const host = String((req && typeof req.get === 'function' && req.get('host')) || '');
    // Só um token no formato entra na CSP: o caminho cru pode ter ';' e espaço codificado,
    // e um segmento qualquer escrito na política acrescentaria diretivas a ela.
    if (!token || !TOKEN_PATTERN.test(token)) return "'self'";
    if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/.test(host)) return "'self'";
    const protocol = req.secure || req.protocol === 'https' ? 'https' : 'http';
    return `${protocol}://${host}/pagina-web/${token}/`;
}

// options.scripts === false: a política do que não é HTML com guarda (SVG, XML, texto...):
// sem programa nenhum se a página navegar o próprio quadro até o arquivo. Como recurso da
// página (<img>, <script src>, CSS) a política do arquivo não conta, só a da página.
function contentSecurityPolicy(base, options = {}) {
    const scripts = options.scripts !== false;
    return [
        // Sem allow-same-origin, allow-top-navigation, allow-forms, allow-popups nem allow-modals.
        scripts ? 'sandbox allow-scripts' : 'sandbox',
        "default-src 'none'",
        scripts ? `script-src ${base} 'unsafe-inline' 'unsafe-eval'` : "script-src 'none'",
        `style-src ${base} 'unsafe-inline'`,
        `img-src ${base} data: blob:`,
        `font-src ${base} data:`,
        `media-src ${base} data: blob:`,
        // Quadro dentro da página e Worker não abrem na área protegida (o quadro não passa no
        // frame-ancestors 'self', porque a página de cima dele tem origem opaca; o Worker
        // precisa da mesma origem): a política diz isso logo, em vez de um quadro em branco.
        "frame-src 'none'",
        "worker-src 'none'",
        "connect-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
        "base-uri 'none'",
        "object-src 'none'",
        "manifest-src 'none'",
    ].join('; ');
}

// Só recursos que o Chromium conhece (um nome desconhecido, como 'bluetooth', vira erro no
// console a cada página).
const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), display-capture=(), clipboard-read=(), publickey-credentials-get=()';

// Cabeçalhos de toda resposta da rota (também do 403 e do 404): troca a CSP geral do
// securityHeaders() pela da página, que é mais fechada. options.scripts: como em
// contentSecurityPolicy (a rota chama de novo com scripts: false para o que não é HTML).
function setPageHeaders(req, res, token, options = {}) {
    res.setHeader('Content-Security-Policy', contentSecurityPolicy(sourceBase(req, token), options));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Sem consulta de nome antecipada (<link rel="dns-prefetch">, links da página): o nome
    // pedido ao DNS levaria dados para fora.
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
}

module.exports = {
    ATTACHMENT_EXTENSIONS,
    CONTENT_TYPES,
    GUARD_SCRIPT,
    ITEM_ID_PATTERN,
    MAX_DECLARED_ITEMS,
    MAX_GRANTS_PER_PERSON,
    PERMISSIONS_POLICY,
    TOKEN_TTL_MS,
    _clearGrants,
    _expireAllTokens,
    cleanItemIds,
    contentSecurityPolicy,
    contentTypeOf,
    declaredItemsOfZip,
    findEntry,
    findUnit,
    issueToken,
    openPageFile,
    pageUrl,
    paginaWebOfUnit,
    readToken,
    requestedPath,
    safeRelativePath,
    setPageHeaders,
    zipIndex,
};
