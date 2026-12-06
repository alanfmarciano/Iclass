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
//   Assim a API, as páginas e a apostila web nunca recebem cookie nenhum do IClass: são só
//   esses três nomes, e nenhum outro cookie.
//
// - O MIDDLEWARE (createFileAccessCookieMiddleware, com as conferências injetadas para os
//   testes): pedido com o cabeçalho de sessão válido recebe o cookie do tipo quando a
//   sessão mudou (dois alunos em seguida no computador da sala: o primeiro pedido da
//   segunda troca o cookie) ou quando falta menos da metade do prazo; com folga, nenhum
//   Set-Cookie. Pedido com o cabeçalho de sessão inválida: o cookie do tipo é apagado
//   (Max-Age=0). Pedido sem cabeçalho de sessão: nada (nem conferência, nem Set-Cookie).
//   Resposta que leva Set-Cookie sai com Cache-Control no-store (nenhum cache guarda o
//   cookie de um para servir a outro).
//
// - MEMÓRIA DAS ENTREGAS: com o Path só de arquivo, o pedido da API não traz o cookie, e o
//   servidor não vê o que o navegador guarda. Por isso o middleware lembra, por sessão
//   (HMAC da credencial com outra chave aleatória do processo, nunca a credencial), até
//   quando vale o último cookie que entregou; é por ela que sabe se falta menos da metade
//   do prazo e se a sessão mudou (sessão que ele ainda não entregou = sessão nova). No
//   download de /uploads ou /imagens com o cabeçalho, o próprio cookie do pedido vale
//   mais que a memória. Ao apagar o cookie de um tipo (sessão inválida), o servidor não
//   sabe de que sessão era o cookie daquele navegador: esquece todas as entregas do tipo,
//   e a próxima sessão válida dele recebe de novo (errar para o lado de entregar). A
//   memória tem limite (a entrega mais antiga sai primeiro) e some ao reiniciar, junto
//   com a chave. Limite conhecido: se o navegador perder o cookie sem a sessão mudar
//   (apagado à mão, ou outro IClass no mesmo endereço com outra porta gravou o seu, já
//   que o cookie não separa portas), ele volta na renovação da metade do prazo (até
//   15 min) ou no próximo download com o cabeçalho.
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
// Validade padrão do token e do cookie; o prazo dado nunca passa de 24 h.
const FILE_ACCESS_TTL_MS = 30 * 60 * 1000;
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
const FILE_ACCESS_SCOPE_ALL = '*';
const FILE_ACCESS_PATHS = Object.freeze(['/uploads', '/imagens']);
// Sessões lembradas pelo middleware (uma escola tem centenas; cada uma ocupa poucas
// centenas de bytes: 10000 dão uns 2 MB).
const MAX_DELIVERIES = 10000;

// Tipos de credencial, na ordem de uso sem marcador: cookie e o cabeçalho da sessão que o
// pedido da API traz (o da prévia é o PREVIEW_HEADER de utils/previewAccess.js).
const FILE_ACCESS_TYPES = Object.freeze(['professor', 'aluno', 'previa']);
const FILE_ACCESS_COOKIES = Object.freeze({
    professor: 'iclass_arq_prof',
    aluno: 'iclass_arq_aluno',
    previa: 'iclass_arq_previa',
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
// Chaves do processo: nascem a cada início (reiniciar invalida os tokens e a memória das
// entregas).
const SEAL_KEY = crypto.randomBytes(32);
const MEMORY_KEY = crypto.randomBytes(32);

const TOKEN_PATTERN = /^fa1\.[A-Za-z0-9_-]+$/;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_VALUE_PATTERN = /^[A-Za-z0-9._~-]*$/;
const FILE_PATH_PATTERN = /^\/(?:uploads|imagens)\/./i;
// Segmento '.' ou '..' (também em %2e): o escopo nunca sai da pasta.
const DOT_SEGMENT = /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i;
// Barra invertida, caractere de controle e, codificados, barra (%2f), barra invertida
// (%5c) e caractere de controle (%00-%1f, %7f): o '..' entre eles não seria visto como
// segmento, e um escopo de pasta sairia dela. A entrega de hoje também recusa esses nomes
// (safeImageSegments e o basename de /uploads), então nenhum arquivo de verdade fica de fora.
const PATH_FORBIDDEN = /[\\\u0000-\u001f\u007f]|%(?:2f|5c|[01][0-9a-f]|7f)/i;
// No escopo, também espaço, '?' e '#'.
const SCOPE_FORBIDDEN = /[\s?#]/;

function isKnownType(tipo) {
    return typeof tipo === 'string' && FILE_ACCESS_TYPES.includes(tipo);
}

function isPlausibleCredential(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_CREDENTIAL_LENGTH;
}

// Escopo válido: '*' ou um caminho de /uploads ou /imagens (um arquivo, ou uma pasta
// terminada em '/'), sem '..', '?', '#', espaço, barra invertida, barra codificada nem
// caractere de controle.
function isValidScope(escopo) {
    if (escopo === FILE_ACCESS_SCOPE_ALL) return true;
    if (typeof escopo !== 'string' || escopo.length > MAX_SCOPE_LENGTH) return false;
    return FILE_PATH_PATTERN.test(escopo) && !SCOPE_FORBIDDEN.test(escopo) && !PATH_FORBIDDEN.test(escopo)
        && !DOT_SEGMENT.test(escopo);
}

// Caminho do pedido sem a consulta, ou null quando não é texto ou é comprido demais.
function cleanPath(caminho) {
    if (typeof caminho !== 'string' || !caminho || caminho.length > MAX_PATH_LENGTH) return null;
    const cut = caminho.search(/[?#]/);
    return cut === -1 ? caminho : caminho.slice(0, cut);
}

// O caminho é de um arquivo de /uploads ou /imagens? (sem diferença de maiúsculas, como as
// rotas do Express; nunca com '.' ou '..' no meio, barra invertida, barra codificada ou
// caractere de controle)
function isFileAccessPath(caminho) {
    const pathName = cleanPath(caminho);
    return !!pathName && FILE_PATH_PATTERN.test(pathName) && !PATH_FORBIDDEN.test(pathName)
        && !DOT_SEGMENT.test(pathName);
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

// ------------------------------------------------------------------ memória das entregas

// O que o middleware já entregou, por sessão: chave = HMAC do tipo e da credencial (a
// credencial nunca é guardada aqui), valor = { tipo, expiraEm, geracao }. "Esquecer um
// tipo" troca a geração dele: as entregas de antes deixam de contar de uma vez. Cheia, sai
// primeiro o que venceu ou é de geração velha e, se não bastar, as entregas mais antigas,
// um décimo do limite de uma vez (para a varredura não se repetir a cada entrega); a
// próxima entrega dessas sessões só manda o cookie de novo.
function createDeliveryMemory(limit) {
    const entries = new Map();
    const generation = Object.create(null);
    for (const tipo of FILE_ACCESS_TYPES) generation[tipo] = 0;
    const keyOf = (tipo, credencial) => crypto.createHmac('sha256', MEMORY_KEY)
        .update(`${tipo}|${credencial}`, 'utf8')
        .digest('base64url');
    const keep = limit - Math.max(1, Math.floor(limit / 10));
    const prune = agora => {
        for (const [key, entry] of entries) {
            if (entry.expiraEm <= agora || entry.geracao !== generation[entry.tipo]) entries.delete(key);
        }
        if (entries.size < limit) return;
        for (const key of entries.keys()) {
            if (entries.size <= keep) break;
            entries.delete(key);
        }
    };
    return {
        // Até quando vale o último cookie entregue a esta sessão, ou null.
        expiry(tipo, credencial) {
            const entry = entries.get(keyOf(tipo, credencial));
            return entry && entry.geracao === generation[tipo] ? entry.expiraEm : null;
        },
        remember(tipo, credencial, expiraEm, agora) {
            const key = keyOf(tipo, credencial);
            entries.delete(key); // volta para o fim da fila
            if (entries.size >= limit) prune(agora);
            entries.set(key, { tipo, expiraEm, geracao: generation[tipo] });
        },
        forgetType(tipo) {
            generation[tipo] += 1;
        },
    };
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

// Os dois Set-Cookie que apagam o cookie do tipo (Max-Age=0).
function fileAccessClearCookie(tipo, options = {}) {
    const secure = !!(options && options.secure);
    if (!isKnownType(tipo)) throw new TypeError('Tipo de credencial desconhecido para o cookie de arquivo.');
    return FILE_ACCESS_PATHS.map(pathName => cookieLine(FILE_ACCESS_COOKIES[tipo], '', { pathName, maxAgeSeconds: 0, secure }));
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

// Até quando vale o cookie desta sessão que o navegador tem, ou null. No download de
// /uploads ou /imagens com o cabeçalho, o navegador manda o cookie: ele vale mais que a
// memória (e a acerta). Fora dos arquivos (a API, a apostila .md), o pedido não traz cookie
// nenhum do IClass, e vale a memória das entregas.
function deliveredExpiry(req, tipo, credencial, settings, state) {
    const caminho = requestPath(req);
    if (!isFileAccessPath(caminho)) return settings.memory.expiry(tipo, credencial);
    const cookies = parseCookies(cookieHeader(req), { nomes: [FILE_ACCESS_COOKIES[tipo]] });
    for (const value of cookies[FILE_ACCESS_COOKIES[tipo]] || []) {
        const opened = openFileAccess(value, { agora: state.agora, tipo, caminho });
        if (opened && opened.credencial === credencial) {
            state.pending.push([tipo, credencial, opened.expiraEm]);
            return opened.expiraEm;
        }
    }
    return null;
}

// Set-Cookie de um tipo para este pedido: nenhum (sem cabeçalho de sessão, ou o navegador
// já tem o cookie desta sessão com folga), os dois que entregam o cookie ou os dois que o
// apagam. A entrega só entra na memória depois que o Set-Cookie foi posto na resposta.
function cookieLinesForType(req, tipo, settings, state) {
    const raw = sessionHeader(req, FILE_ACCESS_HEADERS[tipo]);
    if (raw === null) return [];
    if (state.secure === null) state.secure = !!settings.isSecure(req);
    const { agora, secure } = state;
    const check = isPlausibleCredential(raw) ? settings.checks[tipo](raw, agora) : null;
    if (!check || check.ok !== true) {
        // O Max-Age=0 tira do navegador o cookie do tipo, seja de que sessão for (outra aba
        // com outra conta do mesmo tipo): esquece as entregas do tipo, e a próxima sessão
        // válida dele recebe o cookie de novo.
        settings.memory.forgetType(tipo);
        return fileAccessClearCookie(tipo, { secure });
    }
    const expiraEm = deliveredExpiry(req, tipo, raw, settings, state);
    if (expiraEm !== null && expiraEm - agora >= settings.prazoMs / 2) return [];
    const token = sealFileAccess(raw, { escopo: FILE_ACCESS_SCOPE_ALL, tipo, agora, prazoMs: settings.prazoMs });
    state.pending.push([tipo, raw, agora + settings.prazoMs]);
    return fileAccessSetCookie(tipo, token, { secure, maxAgeSeconds: Math.floor(settings.prazoMs / 1000) });
}

// Resposta com o cookie: nenhum cache (um proxy ou CDN na frente do modo servidor) guarda
// para servir a outra pessoa. Quem já pôs no-store fica como está.
function ensureNoStore(res) {
    const current = res.getHeader('Cache-Control');
    const text = Array.isArray(current) ? current.join(', ') : (current === undefined ? '' : String(current));
    if (!/(?:^|[\s,])no-store(?:$|[\s,;])/i.test(text)) res.setHeader('Cache-Control', 'private, no-store');
}

// Põe as linhas na resposta; true quando pôs.
function appendSetCookie(res, lines) {
    if (!lines.length || !res || res.headersSent) return false;
    if (typeof res.append === 'function') {
        res.append('Set-Cookie', lines);
    } else {
        const current = res.getHeader('Set-Cookie');
        const previous = current === undefined ? [] : (Array.isArray(current) ? current : [String(current)]);
        res.setHeader('Set-Cookie', [...previous, ...lines]);
    }
    ensureNoStore(res);
    return true;
}

// deps: as conferências de hoje (checkAdminSessionToken, checkStudentSessionToken e
// checkPreviewToken, com a assinatura (token, agora) => { ok }), obrigatórias; e, só para
// os testes ou para quem liga: isSecure(req) (padrão: fileAccessCookieSecure), relogio()
// (padrão: Date.now), prazoMs (padrão: 30 min; de 1 s a 24 h), maxEntregas (sessões
// lembradas; padrão 10000) e onError(error, req) (um erro aqui nunca derruba o pedido: o
// cookie é só para os arquivos). Cada middleware tem a sua memória das entregas.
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
    const maxEntregas = source.maxEntregas === undefined ? MAX_DELIVERIES : source.maxEntregas;
    if (!Number.isSafeInteger(maxEntregas) || maxEntregas < 1 || maxEntregas > 1000000) throw new TypeError('Limite inválido para a memória do cookie de arquivo.');
    const settings = {
        checks,
        prazoMs,
        memory: createDeliveryMemory(maxEntregas),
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
                if (!state) state = { agora: Math.floor(Number(settings.relogio())), secure: null, pending: [] };
                lines.push(...cookieLinesForType(req, tipo, settings, state));
            } catch (error) {
                report(error, req); // um tipo com defeito não tira o cookie dos outros
            }
        }
        try {
            // Sem as linhas na resposta, nada entra na memória: o próximo pedido entrega.
            if (appendSetCookie(res, lines) || !lines.length) {
                for (const [tipo, credencial, expiraEm] of (state ? state.pending : [])) {
                    settings.memory.remember(tipo, credencial, expiraEm, state.agora);
                }
            }
        } catch (error) {
            report(error, req);
        }
        return next();
    };
}

module.exports = {
    FILE_ACCESS_COOKIES,
    FILE_ACCESS_HEADERS,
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
