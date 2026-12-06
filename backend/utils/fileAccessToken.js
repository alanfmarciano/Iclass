// ---------------------------------------------------------------------------
// Links de arquivo sem a sessão na URL (trilha N, N4a; desvio aceito pelo coordenador em
// 06/12/2026, "cookie no lugar do token por arquivo").
//
// Hoje as imagens e os arquivos de /uploads e /imagens levam ?access=<token da sessão> na
// URL. Na internet (modo servidor), a URL vai para o histórico, o registro do proxy, o
// print e o link copiado: quem tiver o link entra com a sessão. Aqui mora o que troca isso
// por um cookie (nada aqui está ligado ainda: o N4b, depois da J0, liga o middleware no
// createApp, a leitura das credenciais no sendControlledFile do server.js e muda o
// withFileAccess da tela):
//
// - TOKEN SELADO ('fa1.<base64url>'): a credencial crua (sessão de professor, sessão de
//   aluno ou token da prévia) vai cifrada com AES-256-GCM e uma chave aleatória que nasce a
//   cada início do processo (como o TOKEN_SECRET do utils/paginaWeb.js: reiniciar o IClass
//   invalida os tokens, e o próximo pedido da API com a sessão entrega outro). Dentro vão
//   também o tipo (professor, aluno, prévia), o escopo ('*' = arquivos de /uploads e
//   /imagens; ou um caminho de arquivo, ou uma pasta terminada em '/') e o prazo (30 min
//   por padrão). Abrir (openFileAccess) devolve a credencial crua, e quem serve o arquivo
//   aplica as MESMAS conferências de hoje (checkAdminSessionToken,
//   checkStudentSessionToken, checkPreviewToken: prazo, sessão encerrada, conta ativa):
//   o cookie nunca vale mais que a sessão viva. Depois do Sair, da revogação ou da troca de
//   senha, o cookie não abre mais nada, mesmo dentro dos 30 min. Token adulterado,
//   vencido, de outro processo, de outro escopo ou de outro tipo: null, sem exceção.
//
// - COOKIES, um por tipo, cada um em DOIS caminhos (exigência do coordenador): iclass_arq_prof
//   (sessão de professor, x-admin-session), iclass_arq_aluno (x-session-token) e
//   iclass_arq_previa (x-preview-session), sempre HttpOnly e SameSite=Strict, com
//   Path=/uploads e Path=/imagens (mesmo valor selado; nunca Path=/), Max-Age do prazo e
//   Secure sempre no modo servidor (no modo local, só quando o pedido chegou cifrado).
//   Assim a API, as páginas e a apostila web nunca recebem a credencial.
//
// - MARCA (desvio registrado no N4a): com o Path só de arquivo, o pedido da API não traz o
//   cookie, e o middleware não teria como saber se o cookie do navegador ainda vale nem de
//   que sessão ele é. Por isso cada tipo ganha também uma marca SEM SEGREDO, em Path=/api
//   (iclass_arq_marca_prof, iclass_arq_marca_aluno, iclass_arq_marca_previa), gravada
//   sempre junto com os dois cookies do tipo: 'm1.<prazo>.<HMAC da credencial>', com outra
//   chave aleatória do processo. A marca não abre arquivo nenhum (openFileAccess e
//   fileAccessCredentials a ignoram) e não revela a credencial; só diz "o cookie deste
//   navegador é desta sessão e vale até tal hora". Sem a marca (ou com ela de outro
//   processo), o cookie é entregue de novo: errar para o lado de entregar.
//
// - O MIDDLEWARE (createFileAccessCookieMiddleware, com as conferências injetadas para os
//   testes): pedido com o cabeçalho de sessão válido recebe o cookie do tipo quando o
//   navegador não tem um desta sessão (ou ele é de outra sessão: dois alunos em seguida no
//   computador da sala ficam com o da última) ou quando falta menos da metade do prazo.
//   Pedido com o cabeçalho de sessão inválida: o cookie e a marca do tipo são apagados
//   (Max-Age=0). Pedido sem cabeçalho de sessão: nada.
//
// - AS CREDENCIAIS (fileAccessCredentials): só num caminho de /uploads ou /imagens, os
//   cookies abertos na ordem de uso. Sem marcador, a ordem de hoje: professor, aluno e, por
//   último, a prévia (como o ?access= de hoje). Com vista=previa (a tela da prévia como
//   aluno acrescenta só isso, sem segredo), SÓ a da prévia: o professor vê o que o aluno
//   veria, e nunca cai na sessão do painel. Cada tipo tem o seu cookie: o do aluno guarda a
//   sessão do aluno, e ela nunca passa na conferência do professor.
//
// A apostila web isolada (AG9c, routes/paginasWeb.js) NUNCA recebe a credencial: o iframe
// dela tem sandbox sem allow-same-origin (origem opaca), e o pedido de uma origem opaca é
// de outro site para o navegador, que não manda cookie SameSite=Strict; e o caminho
// /pagina-web/... não está em Path nenhum dos cookies. Os dois juntos valem também se a
// página for aberta fora do iframe (a CSP dela tem 'sandbox'). A conferência com o
// navegador de verdade fica no N4b.
//
// CommonJS, sem pacote novo (só o crypto do Node), compatível com o Node 20.19.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const serverMode = require('./serverMode.js');

const TOKEN_PREFIX = 'fa1.';
const MARK_PREFIX = 'm1';
// Validade padrão do token e do cookie; o prazo dado nunca passa de 24 h.
const FILE_ACCESS_TTL_MS = 30 * 60 * 1000;
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
const FILE_ACCESS_SCOPE_ALL = '*';
const FILE_ACCESS_PATHS = Object.freeze(['/uploads', '/imagens']);
const MARK_PATH = '/api';

// Tipos de credencial, na ordem de uso sem marcador: cookie, marca e o cabeçalho da sessão
// que o pedido da API traz (o da prévia é o PREVIEW_HEADER de utils/previewAccess.js).
const FILE_ACCESS_TYPES = Object.freeze(['professor', 'aluno', 'previa']);
const FILE_ACCESS_COOKIES = Object.freeze({
    professor: 'iclass_arq_prof',
    aluno: 'iclass_arq_aluno',
    previa: 'iclass_arq_previa',
});
const FILE_ACCESS_MARK_COOKIES = Object.freeze({
    professor: 'iclass_arq_marca_prof',
    aluno: 'iclass_arq_marca_aluno',
    previa: 'iclass_arq_marca_previa',
});
const FILE_ACCESS_HEADERS = Object.freeze({
    professor: 'x-admin-session',
    aluno: 'x-session-token',
    previa: 'x-preview-session',
});
// Nome da conferência que o middleware recebe para cada tipo (as funções de hoje).
const CHECK_NAMES = Object.freeze({
    professor: 'checkAdminSessionToken',
    aluno: 'checkStudentSessionToken',
    previa: 'checkPreviewToken',
});
const PREVIEW_VIEW = 'previa';

// Limites: a credencial de hoje tem 43 caracteres (32 bytes em base64url); o resto é folga
// para formatos antigos. Nada maior é aberto, cifrado ou lido.
const MAX_CREDENTIAL_LENGTH = 512;
const MAX_SCOPE_LENGTH = 512;
const MAX_TOKEN_LENGTH = 2048;
const MAX_PATH_LENGTH = 4096;
// Cabeçalho Cookie: o Node já corta os cabeçalhos em 16 KB (padrão); aqui, por garantia,
// lê-se no máximo 32 KB e 500 pares. Outros programas no mesmo endereço (o cookie não
// separa portas) também mandam os seus cookies.
const MAX_COOKIE_HEADER = 32 * 1024;
const MAX_COOKIE_PAIRS = 500;
const MAX_COOKIE_VALUE = 4096;

const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD = Buffer.from('iclass-arquivo|fa1', 'utf8');
// Chaves do processo: nascem a cada início (reiniciar invalida tokens e marcas).
const SEAL_KEY = crypto.randomBytes(32);
const MARK_KEY = crypto.randomBytes(32);

const TOKEN_PATTERN = /^fa1\.[A-Za-z0-9_-]+$/;
const MARK_PATTERN = /^m1\.([0-9a-z]{1,12})\.([A-Za-z0-9_-]{22})$/;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_VALUE_PATTERN = /^[A-Za-z0-9._~-]*$/;
const FILE_PATH_PATTERN = /^\/(?:uploads|imagens)\/./i;
// Segmento '.' ou '..' (também em %2e): o escopo nunca sai da pasta.
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i;
// Espaço, '?', '#', barra invertida e caractere de controle não entram no escopo.
const SCOPE_FORBIDDEN = /[\s?#\\\u0000-\u001f\u007f]/;

function isKnownType(tipo) {
    return typeof tipo === 'string' && FILE_ACCESS_TYPES.includes(tipo);
}

function isPlausibleCredential(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_CREDENTIAL_LENGTH;
}

// Escopo válido: '*' ou um caminho de /uploads ou /imagens (um arquivo, ou uma pasta
// terminada em '/'), sem '..', '?', '#', espaço nem barra invertida.
function isValidScope(escopo) {
    if (escopo === FILE_ACCESS_SCOPE_ALL) return true;
    if (typeof escopo !== 'string' || escopo.length > MAX_SCOPE_LENGTH) return false;
    return FILE_PATH_PATTERN.test(escopo) && !SCOPE_FORBIDDEN.test(escopo) && !DOT_SEGMENT.test(escopo);
}

// Caminho do pedido sem a consulta, ou null quando não é texto ou é comprido demais.
function cleanPath(caminho) {
    if (typeof caminho !== 'string' || !caminho || caminho.length > MAX_PATH_LENGTH) return null;
    const cut = caminho.search(/[?#]/);
    return cut === -1 ? caminho : caminho.slice(0, cut);
}

// O caminho é de um arquivo de /uploads ou /imagens? (sem diferença de maiúsculas, como as
// rotas do Express; nunca com '.' ou '..' no meio)
function isFileAccessPath(caminho) {
    const pathName = cleanPath(caminho);
    return !!pathName && FILE_PATH_PATTERN.test(pathName) && !DOT_SEGMENT.test(pathName);
}

// O caminho cabe no escopo? '*' = qualquer arquivo de /uploads ou /imagens; pasta
// ('/imagens/fecop/') = o que está dentro dela; senão, o mesmo caminho.
function pathFitsScope(escopo, caminho) {
    if (!isFileAccessPath(caminho)) return false;
    if (escopo === FILE_ACCESS_SCOPE_ALL) return true;
    const pathName = cleanPath(caminho);
    if (escopo.endsWith('/')) return pathName.startsWith(escopo) && pathName.length > escopo.length;
    return pathName === escopo;
}

function nowOr(value) {
    return value === undefined ? Date.now() : value;
}

// ------------------------------------------------------------------ token selado

// Sela a credencial: 'fa1.<base64url(iv | cifrado | etiqueta)>'. options: escopo ('*' por
// padrão), agora (ms), prazoMs (30 min por padrão; até 24 h) e tipo ('professor', 'aluno'
// ou 'previa'; opcional, e quem abre pode exigir). Entrada inválida é erro de quem chama:
// TypeError (o middleware só sela credencial que passou na conferência).
function sealFileAccess(credencial, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const { escopo = FILE_ACCESS_SCOPE_ALL, prazoMs = FILE_ACCESS_TTL_MS, tipo = null } = opts;
    const agora = nowOr(opts.agora);
    if (!isPlausibleCredential(credencial)) throw new TypeError('Credencial inválida para o link de arquivo.');
    if (!isValidScope(escopo)) throw new TypeError('Escopo inválido para o link de arquivo.');
    if (tipo !== null && !isKnownType(tipo)) throw new TypeError('Tipo de credencial desconhecido para o link de arquivo.');
    if (!Number.isSafeInteger(agora) || agora < 0) throw new TypeError('Hora inválida para o link de arquivo.');
    if (!Number.isSafeInteger(prazoMs) || prazoMs <= 0 || prazoMs > MAX_TTL_MS) throw new TypeError('Prazo inválido para o link de arquivo.');
    const plain = Buffer.from(JSON.stringify({ v: 1, t: tipo, s: escopo, i: agora, x: agora + prazoMs, c: credencial }), 'utf8');
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
    cipher.setAAD(AAD);
    const sealed = Buffer.concat([cipher.update(plain), cipher.final()]);
    return TOKEN_PREFIX + Buffer.concat([iv, sealed, cipher.getAuthTag()]).toString('base64url');
}

// Conteúdo do token, ou null (qualquer defeito: formato, etiqueta, JSON, campos).
function unsealToken(token) {
    if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.test(token)) return null;
    const body = token.slice(TOKEN_PREFIX.length);
    const raw = Buffer.from(body, 'base64url');
    // Só a escrita canônica: os bits que sobram no último caractere não mudam o conteúdo,
    // mas o token escrito de outro jeito também é recusado.
    if (raw.length < IV_BYTES + TAG_BYTES + 1 || raw.toString('base64url') !== body) return null;
    let data;
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, raw.subarray(0, IV_BYTES));
        decipher.setAAD(AAD);
        decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
        const plain = Buffer.concat([decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)), decipher.final()]);
        data = JSON.parse(plain.toString('utf8'));
    } catch (error) {
        return null; // adulterado, de outro processo ou estragado
    }
    if (!data || typeof data !== 'object' || data.v !== 1) return null;
    if (!isPlausibleCredential(data.c) || !isValidScope(data.s)) return null;
    if (data.t !== null && !isKnownType(data.t)) return null;
    if (!Number.isSafeInteger(data.i) || !Number.isSafeInteger(data.x) || data.x <= data.i || data.x - data.i > MAX_TTL_MS) return null;
    return data;
}

// Abre o token: { credencial, tipo, escopo, emitidoEm, expiraEm }, ou null quando ele está
// adulterado, vencido (agora >= expiraEm), é de outro processo, de outro tipo (options.tipo)
// ou de outro escopo: com options.caminho, o caminho pedido precisa caber no escopo do
// token; sem caminho, o escopo do token precisa ser options.escopo ('*' por padrão). Nunca
// lança exceção.
function openFileAccess(token, options = {}) {
    try {
        const opts = options && typeof options === 'object' ? options : {};
        const agora = nowOr(opts.agora);
        if (!Number.isFinite(agora)) return null;
        const data = unsealToken(token);
        if (!data || agora >= data.x) return null;
        if (opts.tipo !== undefined && data.t !== opts.tipo) return null;
        if (opts.caminho !== undefined) {
            if (!pathFitsScope(data.s, opts.caminho)) return null;
        } else if (data.s !== (opts.escopo === undefined ? FILE_ACCESS_SCOPE_ALL : opts.escopo)) {
            return null;
        }
        return { credencial: data.c, tipo: data.t, escopo: data.s, emitidoEm: data.i, expiraEm: data.x };
    } catch (error) {
        return null;
    }
}

// ------------------------------------------------------------------ marca (sem segredo)

function markMac(tipo, expiraEm, credencial) {
    return crypto.createHmac('sha256', MARK_KEY)
        .update(`${MARK_PREFIX}|${tipo}|${expiraEm}|${credencial}`, 'utf8')
        .digest()
        .subarray(0, 16)
        .toString('base64url');
}

function makeMark(tipo, expiraEm, credencial) {
    return `${MARK_PREFIX}.${expiraEm.toString(36)}.${markMac(tipo, expiraEm, credencial)}`;
}

// Prazo (ms) que a marca diz para esta credencial, ou null (marca estragada, de outro
// processo ou de outra sessão).
function readMark(value, tipo, credencial) {
    if (typeof value !== 'string') return null;
    const match = MARK_PATTERN.exec(value);
    if (!match) return null;
    const expiraEm = parseInt(match[1], 36);
    if (!Number.isSafeInteger(expiraEm)) return null;
    const given = Buffer.from(match[2], 'utf8');
    const expected = Buffer.from(markMac(tipo, expiraEm, credencial), 'utf8');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    return expiraEm;
}

// ------------------------------------------------------------------ cabeçalho Cookie

// Leitura própria do cabeçalho Cookie: { nome: [valores, na ordem em que vieram] }, objeto
// sem protótipo. Par sem '=', nome fora do formato e valor comprido demais são ignorados;
// aspas em volta do valor saem; o valor não é decodificado (os nossos são base64url).
// options.nomes: só esses nomes. Nunca lança exceção.
function parseCookies(header, options = {}) {
    const out = Object.create(null);
    let text = Array.isArray(header) ? header.filter(item => typeof item === 'string').join('; ') : header;
    if (typeof text !== 'string' || !text) return out;
    if (text.length > MAX_COOKIE_HEADER) text = text.slice(0, MAX_COOKIE_HEADER);
    const wanted = options && Array.isArray(options.nomes) ? new Set(options.nomes) : null;
    const parts = text.split(';');
    const limit = Math.min(parts.length, MAX_COOKIE_PAIRS);
    for (let index = 0; index < limit; index += 1) {
        const part = parts[index];
        const eq = part.indexOf('=');
        if (eq <= 0) continue;
        const name = part.slice(0, eq).trim();
        if (!name || !COOKIE_NAME_PATTERN.test(name) || (wanted && !wanted.has(name))) continue;
        let value = part.slice(eq + 1).trim();
        if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        if (value.length > MAX_COOKIE_VALUE) continue;
        if (!out[name]) out[name] = [];
        out[name].push(value);
    }
    return out;
}

// ------------------------------------------------------------------ Set-Cookie

function cookieLine(name, value, { pathName, maxAgeSeconds, secure }) {
    return `${name}=${value}; Path=${pathName}; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

function assertCookieInput(tipo, value, maxAgeSeconds) {
    if (!isKnownType(tipo)) throw new TypeError('Tipo de credencial desconhecido para o cookie de arquivo.');
    if (typeof value !== 'string' || value.length > MAX_COOKIE_VALUE || !COOKIE_VALUE_PATTERN.test(value)) {
        throw new TypeError('Valor inválido para o cookie de arquivo.');
    }
    if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 0) throw new TypeError('Max-Age inválido para o cookie de arquivo.');
}

// Os dois Set-Cookie do tipo com o token selado (Path=/uploads e Path=/imagens).
// options: secure (boolean) e maxAgeSeconds (padrão: o prazo padrão, 1800).
function fileAccessSetCookie(tipo, token, options = {}) {
    const { secure = false, maxAgeSeconds = Math.floor(FILE_ACCESS_TTL_MS / 1000) } = options || {};
    assertCookieInput(tipo, token, maxAgeSeconds);
    return FILE_ACCESS_PATHS.map(pathName => cookieLine(FILE_ACCESS_COOKIES[tipo], token, { pathName, maxAgeSeconds, secure: !!secure }));
}

function markSetCookie(tipo, mark, { secure, maxAgeSeconds }) {
    assertCookieInput(tipo, mark, maxAgeSeconds);
    return cookieLine(FILE_ACCESS_MARK_COOKIES[tipo], mark, { pathName: MARK_PATH, maxAgeSeconds, secure: !!secure });
}

// Os Set-Cookie que apagam o tipo (Max-Age=0): os dois cookies e a marca.
function fileAccessClearCookie(tipo, options = {}) {
    const secure = !!(options && options.secure);
    if (!isKnownType(tipo)) throw new TypeError('Tipo de credencial desconhecido para o cookie de arquivo.');
    return [
        ...FILE_ACCESS_PATHS.map(pathName => cookieLine(FILE_ACCESS_COOKIES[tipo], '', { pathName, maxAgeSeconds: 0, secure })),
        cookieLine(FILE_ACCESS_MARK_COOKIES[tipo], '', { pathName: MARK_PATH, maxAgeSeconds: 0, secure }),
    ];
}

// Secure: sempre no modo servidor (o navegador fala com o proxy por https); no modo local,
// só quando o pedido chegou cifrado (o https da porta do IClass).
function fileAccessCookieSecure(req) {
    return serverMode.isServerMode() || serverMode.isSecureRequest(req);
}

// ------------------------------------------------------------------ pedido

function requestPath(req) {
    if (!req) return '';
    const raw = typeof req.originalUrl === 'string' && req.originalUrl ? req.originalUrl
        : (typeof req.url === 'string' && req.url ? req.url : req.path);
    return typeof raw === 'string' ? raw : '';
}

function cookieHeader(req) {
    return req && req.headers ? req.headers.cookie : undefined;
}

// Valor do cabeçalho de sessão: null sem ele (ou vazio); senão o texto (repetido vira uma
// lista, que nunca é uma sessão válida).
function sessionHeader(req, name) {
    const value = req && req.headers ? req.headers[name] : undefined;
    if (value === undefined || value === null || value === '') return null;
    return Array.isArray(value) ? value.join(', ') : String(value);
}

function queryVista(req) {
    const value = req && req.query ? req.query.vista : undefined;
    return Array.isArray(value) ? value[value.length - 1] : value;
}

// O primeiro cookie do tipo que abre para este caminho (ou escopo), ou null. O navegador
// manda primeiro o de caminho mais longo: a escolha aqui é a mesma de quem serve o arquivo.
function firstOpened(cookies, tipo, agora, scopeOptions) {
    for (const value of cookies[FILE_ACCESS_COOKIES[tipo]] || []) {
        const opened = openFileAccess(value, { agora, tipo, ...scopeOptions });
        if (opened) return opened;
    }
    return null;
}

// As credenciais dos cookies deste pedido, abertas e na ordem de uso:
// [{ tipo, credencial, expiraEm }]. Só num caminho de /uploads ou /imagens (fora deles,
// []). options.vista (padrão: o ?vista= do pedido): 'previa' = só a da prévia; sem
// marcador, professor, aluno e, por último, a prévia. Quem serve o arquivo ainda confere
// cada credencial com a conferência do tipo (a sessão precisa estar viva) e o acesso ao
// arquivo, como hoje. Nunca lança exceção.
function fileAccessCredentials(req, options = {}) {
    try {
        const opts = options && typeof options === 'object' ? options : {};
        const header = cookieHeader(req);
        if (!header) return [];
        const caminho = requestPath(req);
        if (!isFileAccessPath(caminho)) return [];
        const agora = nowOr(opts.agora);
        const vista = opts.vista !== undefined ? opts.vista : queryVista(req);
        const order = vista === PREVIEW_VIEW ? [PREVIEW_VIEW] : FILE_ACCESS_TYPES;
        const cookies = parseCookies(header, { nomes: order.map(tipo => FILE_ACCESS_COOKIES[tipo]) });
        const out = [];
        for (const tipo of order) {
            const opened = firstOpened(cookies, tipo, agora, { caminho });
            if (opened) out.push({ tipo, credencial: opened.credencial, expiraEm: opened.expiraEm });
        }
        return out;
    } catch (error) {
        return [];
    }
}

// ------------------------------------------------------------------ middleware

const ALL_COOKIE_NAMES = Object.freeze([...Object.values(FILE_ACCESS_COOKIES), ...Object.values(FILE_ACCESS_MARK_COOKIES)]);

// O navegador já tem o cookie do tipo desta credencial com pelo menos metade do prazo? O
// estado sai do próprio cookie quando o pedido o traz (download de /uploads com o
// cabeçalho) e, senão, da marca (pedido da API).
function browserCookieIsFresh(cookies, tipo, credencial, agora, prazoMs, caminho) {
    let expiraEm = null;
    if (isFileAccessPath(caminho) && (cookies[FILE_ACCESS_COOKIES[tipo]] || []).length) {
        const opened = firstOpened(cookies, tipo, agora, { caminho });
        expiraEm = opened && opened.credencial === credencial ? opened.expiraEm : null;
    } else {
        for (const value of cookies[FILE_ACCESS_MARK_COOKIES[tipo]] || []) {
            expiraEm = readMark(value, tipo, credencial);
            if (expiraEm !== null) break;
        }
    }
    return expiraEm !== null && expiraEm - agora >= prazoMs / 2;
}

function appendSetCookie(res, lines) {
    if (!lines.length || !res || res.headersSent) return;
    if (typeof res.append === 'function') {
        res.append('Set-Cookie', lines);
        return;
    }
    const current = res.getHeader('Set-Cookie');
    const previous = current === undefined ? [] : (Array.isArray(current) ? current : [String(current)]);
    res.setHeader('Set-Cookie', [...previous, ...lines]);
}

// Set-Cookie de um tipo para este pedido: nenhum (sem cabeçalho de sessão, ou o navegador
// já tem o cookie desta sessão com folga), os que entregam o cookie ou os que o apagam.
function cookieLinesForType(req, tipo, settings, state) {
    const raw = sessionHeader(req, FILE_ACCESS_HEADERS[tipo]);
    if (raw === null) return [];
    if (state.secure === null) state.secure = !!settings.isSecure(req);
    const { agora, secure } = state;
    const check = isPlausibleCredential(raw) ? settings.checks[tipo](raw, agora) : null;
    if (!check || check.ok !== true) return fileAccessClearCookie(tipo, { secure });
    if (!state.cookies) state.cookies = parseCookies(cookieHeader(req), { nomes: ALL_COOKIE_NAMES });
    if (browserCookieIsFresh(state.cookies, tipo, raw, agora, settings.prazoMs, requestPath(req))) return [];
    const token = sealFileAccess(raw, { escopo: FILE_ACCESS_SCOPE_ALL, tipo, agora, prazoMs: settings.prazoMs });
    const maxAgeSeconds = Math.floor(settings.prazoMs / 1000);
    return [
        ...fileAccessSetCookie(tipo, token, { secure, maxAgeSeconds }),
        markSetCookie(tipo, makeMark(tipo, agora + settings.prazoMs, raw), { secure, maxAgeSeconds }),
    ];
}

// deps: as conferências de hoje (checkAdminSessionToken, checkStudentSessionToken e
// checkPreviewToken, com a assinatura (token, agora) => { ok }), obrigatórias; e, só para
// os testes ou para quem liga: isSecure(req) (padrão: fileAccessCookieSecure), relogio()
// (padrão: Date.now), prazoMs (padrão: 30 min; de 1 s a 24 h) e onError(error, req) (um erro
// aqui nunca derruba o pedido: o cookie é só para os arquivos).
function createFileAccessCookieMiddleware(deps = {}) {
    const source = deps && typeof deps === 'object' ? deps : {};
    const checks = {};
    for (const tipo of FILE_ACCESS_TYPES) {
        const fn = source[CHECK_NAMES[tipo]];
        if (typeof fn !== 'function') throw new TypeError(`createFileAccessCookieMiddleware precisa de ${CHECK_NAMES[tipo]}.`);
        checks[tipo] = fn;
    }
    const prazoMs = source.prazoMs === undefined ? FILE_ACCESS_TTL_MS : source.prazoMs;
    if (!Number.isSafeInteger(prazoMs) || prazoMs < 1000 || prazoMs > MAX_TTL_MS) throw new TypeError('Prazo inválido para o cookie de arquivo.');
    const settings = {
        checks,
        prazoMs,
        isSecure: typeof source.isSecure === 'function' ? source.isSecure : fileAccessCookieSecure,
        relogio: typeof source.relogio === 'function' ? source.relogio : Date.now,
    };
    const onError = typeof source.onError === 'function' ? source.onError : null;
    const report = (error, req) => {
        if (!onError) return;
        try { onError(error, req); } catch (ignored) { /* o registro do erro também não derruba o pedido */ }
    };
    return function fileAccessCookies(req, res, next) {
        const lines = [];
        let state = null;
        for (const tipo of FILE_ACCESS_TYPES) {
            try {
                if (!state) state = { agora: Math.floor(Number(settings.relogio())), secure: null, cookies: null };
                lines.push(...cookieLinesForType(req, tipo, settings, state));
            } catch (error) {
                report(error, req); // um tipo com defeito não tira o cookie dos outros
            }
        }
        try {
            appendSetCookie(res, lines);
        } catch (error) {
            report(error, req);
        }
        return next();
    };
}

module.exports = {
    FILE_ACCESS_COOKIES,
    FILE_ACCESS_HEADERS,
    FILE_ACCESS_MARK_COOKIES,
    FILE_ACCESS_PATHS,
    FILE_ACCESS_SCOPE_ALL,
    FILE_ACCESS_TTL_MS,
    FILE_ACCESS_TYPES,
    createFileAccessCookieMiddleware,
    fileAccessClearCookie,
    fileAccessCookieSecure,
    fileAccessCredentials,
    fileAccessSetCookie,
    isFileAccessPath,
    openFileAccess,
    parseCookies,
    sealFileAccess,
};
