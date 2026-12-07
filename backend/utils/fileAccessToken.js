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
//   Set-Cookie daquele tipo. Pedido com o cabeçalho de sessão inválida: o cookie do tipo é
//   apagado (Max-Age=0). Pedido sem cabeçalho de sessão: nada (nem conferência, nem
//   Set-Cookie). As conferências precisam responder na hora: função async é recusada ao
//   criar o middleware, e a que devolver Promise vira erro (onError), sem apagar nada.
//
// - NAVEGADOR COMPARTILHADO (computador da sala): um cookie por tipo, e sem marcador o do
//   professor vale antes do do aluno. Para nada de uma conta passar para a outra, o pedido
//   com a sessão de aluno válida, sem a do professor e sem a da prévia, apaga na mesma
//   resposta os cookies de professor e da prévia (o professor esqueceu de sair e o aluno
//   entrou: a partir do primeiro pedido do aluno, só a credencial dele vai nos arquivos,
//   enquanto a aba do painel esquecida não fizer pedidos; ver o limite das abas abaixo); o
//   pedido com a sessão de professor válida, sem a de aluno, apaga o de aluno. O da prévia
//   não apaga o do professor (a aba do painel continua aberta ao lado). Cabeçalho de outro
//   tipo com sessão inválida (lixo, vencida) conta como ausente nessas regras. O N4b também
//   apaga os outros tipos no login e no Sair.
//
// - NO-STORE: a resposta que leva Set-Cookie (entregar ou apagar) sai com Cache-Control
//   private, no-store (nenhum cache guarda o cookie de um para servir a outro). A regra é
//   aplicada na hora em que os cabeçalhos saem (res.writeHead), então vale também quando a
//   rota troca o Cache-Control depois do middleware.
//
// - MEMÓRIA DAS ENTREGAS: com o Path só de arquivo, o pedido da API não traz o cookie, e o
//   servidor não vê o que o navegador guarda. Por isso o middleware lembra, por sessão
//   (HMAC da credencial com outra chave aleatória do processo, nunca a credencial), até
//   quando vale o último cookie que entregou; é por ela que sabe se falta menos da metade
//   do prazo e se a sessão mudou (sessão que ele ainda não entregou = sessão nova). A
//   entrega com Secure (pedido cifrado) e a sem ele (http, só no modo local) são lembradas
//   em separado: o navegador não deixa a resposta http trocar nem apagar um cookie Secure
//   de mesmo nome, então a entrega por http não vale para o https. A entrega só entra na
//   memória quando a resposta com o Set-Cookie termina de sair ('finish'): pedido
//   cancelado antes (o usePolling que desiste, F5, troca de tela, rede do celular caindo)
//   não conta, e o próximo pedido entrega de novo. No download de /uploads ou /imagens com
//   o cabeçalho, o próprio cookie do pedido vale mais que a memória (e a acerta). Ao apagar
//   o cookie de um tipo, o servidor esquece a sessão daquele pedido e as sessões dos
//   cookies que o pedido mostra (só nos arquivos). Se a sessão inválida do pedido era uma
//   que ele entregou, o Max-Age=0 pode ter tirado o cookie da conta que está em uso naquele
//   navegador (a aba esquecida de outra conta do mesmo tipo cuja sessão acabou), e o
//   servidor não sabe qual navegador é: esquece as entregas do tipo, uma vez só por sessão
//   (ela sai da memória), e cada sessão válida do tipo recebe o cookie de novo no próximo
//   pedido. Isso vale para o fim de qualquer sessão entregue (Sair em outro aparelho,
//   prazo, senha redefinida) quando a aba dela ainda faz um pedido: custa só dois
//   Set-Cookie a mais por pessoa do tipo, sem efeito na segurança. Cabeçalho de sessão lixo
//   (que ele nunca entregou) não esquece nada além dele. A memória tem limite (a entrega
//   mais antiga sai primeiro) e some ao reiniciar, junto com a chave. Limites conhecidos:
//   (1) se o navegador perder o cookie sem o servidor ver (apagado à mão, outro IClass no
//   mesmo endereço em outra porta, a rede que caiu depois de a resposta sair, ou o cookie
//   apagado por outra conta aberta ao mesmo tempo em outra aba), ele volta no próximo
//   download com o cabeçalho ou na renovação da metade do prazo (até 15 min). O cookie é
//   do navegador, não da aba. Com professor e aluno abertos ao mesmo tempo em abas do mesmo
//   navegador, o pedido de cada aba apaga o cookie do outro tipo e a memória não sabe disso:
//   depois do segundo pedido de qualquer das duas, NENHUMA tem cookie, e as imagens das
//   duas param até a renovação (em pingue-pongue); quando um cookie volta, as imagens das
//   duas abas abrem com ele (a do aluno com o professor entrado naquele navegador, na ordem
//   de hoje). O N4b faz a tela pedir um arquivo com o cabeçalho quando uma imagem falhar (e
//   a aba antiga ver que outra conta entrou e sair). (2) Só no modo local,
//   com o http e o https misturados no mesmo navegador: a conta que entra por http depois
//   de outra que usou o https (sem Sair) não consegue trocar o cookie Secure da outra
//   (regra do navegador), e as imagens dela por http ficam sem abrir até esse cookie
//   vencer (até 30 min) ou até ela usar o https. Nada de uma conta abre como a outra: o
//   cookie Secure não vai no pedido http, e no primeiro pedido cifrado ela recebe o seu.
//
// - AS CREDENCIAIS (fileAccessCredentials): só num caminho de /uploads ou /imagens, os
//   cookies abertos na ordem de uso. Sem marcador, a ordem de hoje: professor, aluno e, por
//   último, a prévia (como o ?access= de hoje). Com vista=previa (a tela da prévia como
//   aluno acrescenta só isso, sem segredo), SÓ a da prévia: o professor vê o que o aluno
//   veria, e nunca cai na sessão do painel. Cada tipo tem o seu cookie: o do aluno guarda a
//   sessão do aluno, e ela nunca passa na conferência do professor. Por nome, só os 4
//   primeiros valores com cara de token são abertos (o navegador manda um): centenas de
//   tokens falsos no cabeçalho não fazem cada pedido de arquivo decifrar todos.
//   COOKIE PLANTADO: quem grava cookie no navegador da vítima sem ser o IClass (um
//   subdomínio irmão com Domain=escola.com.br, ou quem estava no meio de uma conexão http)
//   pode pôr o token VÁLIDO da própria conta com um Path mais longo (/uploads/c.png), que o
//   navegador manda antes do legítimo. Por isso, com mais de uma credencial diferente do
//   mesmo tipo (ou mais valores com cara de token que o limite), aquele tipo não vale
//   nada: o arquivo da vítima não abre, em vez de abrir com a conta plantada. Nada da
//   vítima vaza (a credencial plantada é a do próprio atacante). Limite conhecido: o token
//   plantado de OUTRO tipo (o de professor do próprio atacante no navegador de um aluno)
//   vale antes do do aluno, como no navegador compartilhado; o atacante só empresta o que
//   ele mesmo já abre. O prefixo __Secure- não fecha isso (o subdomínio irmão por https
//   grava __Secure-... com Domain=escola.com.br); só o __Host- fecharia, e ele exige
//   Path=/, que a exigência do coordenador (Path só de arquivo) não deixa usar.
//
// A apostila web isolada (AG9c, routes/paginasWeb.js) NUNCA recebe a credencial: o iframe
// dela tem sandbox sem allow-same-origin (origem opaca), e o pedido de uma origem opaca é
// de outro site para o navegador, que não manda cookie SameSite=Strict; e o caminho
// /pagina-web/... não está em Path nenhum dos cookies. Os dois juntos valem também se a
// página for aberta fora do iframe (a CSP dela tem 'sandbox'). A conferência com o
// navegador de verdade fica no N4b.
//
// Pelo mesmo SameSite=Strict, o link de /uploads ou /imagens clicado em OUTRO site (Gmail
// na web, WhatsApp Web, Google Classroom) chega sem o cookie, mesmo com a pessoa entrada;
// o endereço digitado na barra e o link dentro do IClass levam. Limite para o N4b: a
// navegação sem credencial (Sec-Fetch-Mode: navigate) deve receber uma página simples com
// um botão "Abrir o arquivo" (o clique já é do próprio site e leva o cookie), não o 401 em
// JSON.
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
// Tokens abertos por nome de cookie num pedido (o navegador manda um; ver openedCookies).
const MAX_OPENS_PER_NAME = 4;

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

// Tem a forma de um token (prefixo, alfabeto e tamanho)? Só a conferência barata, sem
// decifrar.
function looksLikeToken(token) {
    return typeof token === 'string' && token.length <= MAX_TOKEN_LENGTH && TOKEN_PATTERN.test(token);
}

// Conteúdo do token, ou null (qualquer defeito: formato, etiqueta, JSON, campos).
function unsealToken(token) {
    if (!looksLikeToken(token)) return null;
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

// O que o middleware já entregou, por sessão: chave = HMAC do tipo, de "cifrado ou não" e
// da credencial (a credencial nunca é guardada aqui), valor = { tipo, expiraEm, geracao }.
// O "cifrado ou não" separa a entrega com Secure da entrega sem ele: no modo local, com o
// http e o https no mesmo navegador, o navegador não deixa a resposta http trocar nem apagar
// um cookie Secure de mesmo nome (o de outra conta que usou o https). A entrega por http não
// pode então valer como entrega para o https: o primeiro pedido cifrado da sessão entrega de
// novo, com Secure, e troca o cookie da outra conta (antes, a memória achava que já tinha
// entregado, e o arquivo pedido por https abria com a credencial da outra conta). "Esquecer
// um tipo" troca a geração dele: as entregas de antes deixam de contar de uma vez. Cheia,
// sai primeiro o que venceu ou é de geração velha e, se não bastar, as entregas mais
// antigas, um décimo do limite de uma vez (para a varredura não se repetir a cada entrega);
// a próxima entrega dessas sessões só manda o cookie de novo.
function createDeliveryMemory(limit) {
    const entries = new Map();
    const generation = Object.create(null);
    for (const tipo of FILE_ACCESS_TYPES) generation[tipo] = 0;
    const keyOf = (tipo, credencial, secure) => crypto.createHmac('sha256', MEMORY_KEY)
        .update(`${tipo}|${secure ? 'cifrado' : 'aberto'}|${credencial}`, 'utf8')
        .digest('base64url');
    const current = (tipo, key) => {
        const entry = entries.get(key);
        return entry && entry.geracao === generation[tipo] ? entry : null;
    };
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
        // Até quando vale o último cookie entregue a esta sessão (pela conexão cifrada ou
        // não, conforme secure), ou null.
        expiry(tipo, credencial, secure) {
            const entry = current(tipo, keyOf(tipo, credencial, secure));
            return entry ? entry.expiraEm : null;
        },
        // Geração do tipo agora: a entrega guarda a do momento em que decidiu mandar o cookie.
        generation(tipo) {
            return generation[tipo];
        },
        // geracao: a do momento da decisão. Se o tipo foi esquecido enquanto a resposta saía
        // (um pedido com sessão encerrada no meio apagou o cookie do tipo), a entrega não
        // conta, e o próximo pedido entrega de novo.
        remember(tipo, credencial, secure, expiraEm, agora, geracao = generation[tipo]) {
            if (geracao !== generation[tipo]) return;
            const key = keyOf(tipo, credencial, secure);
            entries.delete(key); // volta para o fim da fila
            if (entries.size >= limit) prune(agora);
            entries.set(key, { tipo, expiraEm, geracao: generation[tipo] });
        },
        // Esquece esta sessão (as entregas com e sem Secure). true quando ela estava na
        // memória (este servidor entregou o cookie dela, vencido ou não, antes ou depois de o
        // tipo ser esquecido), false para uma sessão que ele nunca entregou.
        forget(tipo, credencial) {
            const secureOne = entries.delete(keyOf(tipo, credencial, true));
            const plainOne = entries.delete(keyOf(tipo, credencial, false));
            return secureOne || plainOne;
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

// Os cookies do tipo que abrem (openFileAccess com options), na ordem em que vieram. Só os
// MAX_OPENS_PER_NAME primeiros valores com cara de token são abertos: o navegador manda um
// por nome (o cookie de caminho mais longo primeiro), e um cabeçalho com centenas de tokens
// falsos com o mesmo nome faria cada pedido de arquivo decifrar todos (a política de rede
// e a entrega abrem os cookies em todo pedido de /uploads e /imagens). O lixo que nem tem
// cara de token sai antes, sem decifrar e sem contar.
function openedCookies(cookies, tipo, options) {
    const out = [];
    let tries = 0;
    for (const value of cookies[FILE_ACCESS_COOKIES[tipo]] || []) {
        if (!looksLikeToken(value)) continue;
        tries += 1;
        if (tries > MAX_OPENS_PER_NAME) break;
        const opened = openFileAccess(value, options);
        if (opened) out.push(opened);
    }
    return out;
}

// Quantos valores com cara de token vieram com o nome do tipo (conta só até um a mais que o
// limite de abertura).
function tokenLikeCount(cookies, tipo) {
    let count = 0;
    for (const value of cookies[FILE_ACCESS_COOKIES[tipo]] || []) {
        if (!looksLikeToken(value)) continue;
        count += 1;
        if (count > MAX_OPENS_PER_NAME) break;
    }
    return count;
}

// O cookie do tipo que abre para este caminho (ou escopo), ou null. O IClass grava um
// cookie por tipo em cada Path, sem Domain, e o navegador de verdade manda um só por nome
// num caminho de arquivo. Mais de um valor que abre com credenciais DIFERENTES, ou mais
// valores com cara de token que o limite de abertura, é cookie plantado: por um subdomínio
// irmão (Domain=escola.com.br) ou por quem estava no meio de uma conexão http, com um Path
// mais longo (/uploads/c.png) para ir na frente do legítimo. Nesse caso nenhuma credencial
// daquele tipo vale: o arquivo da vítima não abre (401), em vez de abrir com a credencial
// plantada (antes, valia o primeiro que abria, o plantado). O mesmo token repetido, ou dois
// tokens da mesma sessão, continuam valendo.
function soleOpened(cookies, tipo, agora, scopeOptions) {
    if (tokenLikeCount(cookies, tipo) > MAX_OPENS_PER_NAME) return null;
    const opened = openedCookies(cookies, tipo, { agora, tipo, ...scopeOptions });
    if (!opened.length) return null;
    const [first] = opened;
    return opened.every(item => item.credencial === first.credencial) ? first : null;
}

// As credenciais dos cookies deste pedido, abertas e na ordem de uso:
// [{ tipo, credencial, expiraEm }]. Só num caminho de /uploads ou /imagens (fora deles,
// []). options.vista (padrão: o ?vista= do pedido): 'previa' = só a da prévia; sem
// marcador, professor, aluno e, por último, a prévia. No máximo uma por tipo, e nenhuma do
// tipo com cookie plantado (soleOpened). Quem serve o arquivo ainda confere
// cada credencial com a conferência do tipo (a sessão precisa estar viva) e o acesso ao
// arquivo, como hoje: usa a PRIMEIRA que passa na conferência do tipo e para nela (sem ela
// ter acesso ao arquivo, 403), sem pular para a de outra conta, como o sendControlledFile
// faz hoje com o cabeçalho e o ?access=. Nunca lança exceção.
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
            const opened = soleOpened(cookies, tipo, agora, { caminho });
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
// memória e a acerta já (o navegador mostrou que o tem). Fora dos arquivos (a API, a
// apostila .md), o pedido não traz cookie nenhum do IClass, e vale a memória das entregas.
function deliveredExpiry(req, tipo, credencial, settings, state) {
    const caminho = requestPath(req);
    const secure = secureFor(req, settings, state);
    if (!isFileAccessPath(caminho)) return settings.memory.expiry(tipo, credencial, secure);
    const cookies = parseCookies(cookieHeader(req), { nomes: [FILE_ACCESS_COOKIES[tipo]] });
    for (const opened of openedCookies(cookies, tipo, { agora: state.agora, tipo, caminho })) {
        if (opened.credencial === credencial) {
            settings.memory.remember(tipo, credencial, secure, opened.expiraEm, state.agora);
            return opened.expiraEm;
        }
    }
    return null;
}

// As sessões dos cookies do tipo que o pedido mostra (só em /uploads e /imagens, onde o
// navegador manda o cookie) saem da memória: o Max-Age=0 vai tirá-los do navegador.
function forgetShownCookies(req, tipo, settings, state) {
    const caminho = requestPath(req);
    if (!isFileAccessPath(caminho)) return;
    const cookies = parseCookies(cookieHeader(req), { nomes: [FILE_ACCESS_COOKIES[tipo]] });
    for (const opened of openedCookies(cookies, tipo, { agora: state.agora, tipo, caminho })) {
        settings.memory.forget(tipo, opened.credencial);
    }
}

function secureFor(req, settings, state) {
    if (state.secure === null) state.secure = !!settings.isSecure(req);
    return state.secure;
}

// Os dois Set-Cookie que apagam o cookie do tipo neste navegador (e a memória acertada).
function clearLinesFor(req, tipo, settings, state) {
    forgetShownCookies(req, tipo, settings, state);
    return fileAccessClearCookie(tipo, { secure: secureFor(req, settings, state) });
}

function isThenable(value) {
    return !!value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
}

// A conferência de hoje do tipo, que precisa responder na hora ({ ok }). Uma Promise não é
// tratada como sessão inválida (o cookie seria apagado a cada pedido, em silêncio): é erro
// de quem montou o middleware, e vai para o onError.
function runCheck(settings, tipo, raw, agora) {
    const result = settings.checks[tipo](raw, agora);
    if (isThenable(result)) {
        try { result.then(undefined, () => {}); } catch (ignored) { /* só para não sobrar rejeição sem tratamento */ }
        throw new TypeError(`${CHECK_NAMES[tipo]} devolveu uma Promise: a conferência do cookie de arquivo precisa responder na hora (função síncrona).`);
    }
    return result;
}

// Situação de um tipo neste pedido ('sem' cabeçalho, sessão 'valida' ou 'invalida') e os
// Set-Cookie dele: nenhum (sem cabeçalho, ou o navegador já tem o cookie desta sessão
// com folga), os dois que entregam o cookie ou os dois que o apagam. A entrega vai para
// state.pending e só entra na memória quando a resposta termina de sair.
function evaluateType(req, tipo, settings, state) {
    const raw = sessionHeader(req, FILE_ACCESS_HEADERS[tipo]);
    if (raw === null) return { status: 'sem', lines: [] };
    const { agora } = state;
    const plausible = isPlausibleCredential(raw);
    const check = plausible ? runCheck(settings, tipo, raw, agora) : null;
    if (!check || check.ok !== true) {
        // A sessão do pedido sai da memória. Se era uma que este servidor entregou (a aba
        // esquecida de outra conta do mesmo tipo, no mesmo navegador, cuja sessão acabou),
        // o Max-Age=0 pode tirar o cookie da conta em uso: esquece as entregas do tipo, e a
        // próxima sessão válida recebe de novo. Como a sessão sai da memória, isso acontece
        // uma vez só por sessão; cabeçalho lixo (nunca entregue) não esquece mais nada.
        if (plausible && settings.memory.forget(tipo, raw)) settings.memory.forgetType(tipo);
        return { status: 'invalida', lines: clearLinesFor(req, tipo, settings, state) };
    }
    const expiraEm = deliveredExpiry(req, tipo, raw, settings, state);
    if (expiraEm !== null && expiraEm - agora >= settings.prazoMs / 2) return { status: 'valida', lines: [] };
    const token = sealFileAccess(raw, { escopo: FILE_ACCESS_SCOPE_ALL, tipo, agora, prazoMs: settings.prazoMs });
    const lines = fileAccessSetCookie(tipo, token, { secure: secureFor(req, settings, state), maxAgeSeconds: Math.floor(settings.prazoMs / 1000) });
    state.pending.push({ tipo, credencial: raw, secure: secureFor(req, settings, state), expiraEm: agora + settings.prazoMs, geracao: settings.memory.generation(tipo) });
    return { status: 'valida', lines };
}

// Navegador compartilhado: o pedido mostra qual conta usa este navegador agora. Aluno
// (sessão de aluno válida, sem a do professor e sem a da prévia): saem os cookies de
// professor e da prévia (o professor esqueceu de sair e o aluno entrou). Professor (sessão
// de professor válida, sem a de aluno): sai o de aluno. O pedido da prévia não tira o do
// professor (a aba do painel continua aberta ao lado). Cabeçalho com sessão inválida (lixo,
// vencida, encerrada) conta como ausente: ele não prova que aquela conta usa o navegador, e
// não pode segurar o cookie de professor no navegador do aluno. Só a conferência com erro
// ('erro') segura, porque aí não se sabe.
function typesToClear(situation) {
    const out = [];
    const absent = status => status === 'sem' || status === 'invalida';
    if (situation.aluno === 'valida' && absent(situation.professor) && absent(situation.previa)) out.push('professor', 'previa');
    if (situation.professor === 'valida' && absent(situation.aluno)) out.push('aluno');
    return out;
}

function hasNoStore(value) {
    const text = Array.isArray(value) ? value.join(', ') : (value === undefined || value === null ? '' : String(value));
    return /(?:^|[\s,])no-store(?:$|[\s,;])/i.test(text);
}

// Resposta com o cookie: nenhum cache (um proxy ou CDN na frente do modo servidor) guarda
// para servir a outra pessoa. Quem já pôs no-store fica como está.
function ensureNoStore(res) {
    if (!hasNoStore(res.getHeader('Cache-Control'))) res.setHeader('Cache-Control', 'private, no-store');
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

// As nossas linhas continuam no Set-Cookie da resposta? (a rota pode ter trocado o cabeçalho)
function hasLines(res, lines) {
    const current = res.getHeader('Set-Cookie');
    const list = current === undefined ? [] : (Array.isArray(current) ? current.map(String) : [String(current)]);
    return lines.every(line => list.includes(line));
}

// Cabeçalhos passados ao próprio res.writeHead(status[, motivo][, cabeçalhos]), como objeto
// ou lista plana [nome, valor, ...]: o Node os aplica por cima dos da resposta.
function writeHeadHeadersIndex(args) {
    if (typeof args[1] === 'string') return 2;
    return args[2] !== undefined && args[2] !== null ? 2 : 1;
}

function writeHeadHeaders(args, index) {
    const given = args[index];
    if (!given || typeof given !== 'object') return null;
    if (Array.isArray(given) && given.length % 2 !== 0) return null; // o Node recusa
    return given;
}

function headerNames(headers) {
    if (Array.isArray(headers)) return headers.filter((item, index) => index % 2 === 0).map(name => String(name).toLowerCase());
    return Object.keys(headers).map(name => name.toLowerCase());
}

function headerValue(headers, wanted) {
    if (Array.isArray(headers)) {
        const values = [];
        for (let index = 0; index < headers.length; index += 2) {
            if (String(headers[index]).toLowerCase() === wanted) values.push(headers[index + 1]);
        }
        return values.length ? values : undefined;
    }
    const key = Object.keys(headers).find(name => name.toLowerCase() === wanted);
    return key === undefined ? undefined : headers[key];
}

function withoutHeader(headers, wanted) {
    if (Array.isArray(headers)) {
        const out = [];
        for (let index = 0; index < headers.length; index += 2) {
            if (String(headers[index]).toLowerCase() !== wanted) out.push(headers[index], headers[index + 1]);
        }
        return out;
    }
    const out = {};
    for (const key of Object.keys(headers)) if (key.toLowerCase() !== wanted) out[key] = headers[key];
    return out;
}

// Logo antes de os cabeçalhos saírem (res.writeHead, também o implícito do primeiro write
// ou end): confere se o Set-Cookie do cookie de arquivo continua na resposta e, se
// continua, garante o no-store, mesmo que a rota tenha trocado o Cache-Control depois do
// middleware ou passe outro ao próprio writeHead. outcome.sent diz se os cabeçalhos
// saíram com as nossas linhas; outcome.guarded, se deu para conferir.
function guardHeaders(res, lines, report) {
    const outcome = { guarded: false, sent: false };
    const original = res.writeHead;
    if (typeof original !== 'function') return outcome;
    outcome.guarded = true;
    let done = false;
    res.writeHead = function writeHeadWithFileAccessCookie(...args) {
        if (done) return original.apply(this, args);
        done = true;
        try {
            const index = writeHeadHeadersIndex(args);
            const given = writeHeadHeaders(args, index);
            const names = given ? headerNames(given) : [];
            // Set-Cookie passado ao writeHead troca o da resposta: as nossas linhas não saem.
            outcome.sent = !names.includes('set-cookie') && hasLines(this, lines);
            if (outcome.sent) {
                const givenCache = names.includes('cache-control') ? headerValue(given, 'cache-control') : undefined;
                if (!hasNoStore(givenCache === undefined ? this.getHeader('Cache-Control') : givenCache)) {
                    this.setHeader('Cache-Control', 'private, no-store');
                    if (givenCache !== undefined) args[index] = withoutHeader(given, 'cache-control');
                }
            }
        } catch (error) {
            report(error);
        }
        return original.apply(this, args);
    };
    return outcome;
}

// As entregas deste pedido entram na memória só quando a resposta com o Set-Cookie termina
// de sair ('finish'). Pedido cancelado antes (o cliente fechou a conexão) só tem 'close':
// nada entra, e o próximo pedido entrega de novo.
function rememberWhenSent(res, outcome, settings, state, report) {
    if (!state.pending.length || typeof res.once !== 'function') return;
    res.once('finish', () => {
        if (outcome.guarded && !outcome.sent) return;
        try {
            for (const item of state.pending) {
                settings.memory.remember(item.tipo, item.credencial, item.secure, item.expiraEm, state.agora, item.geracao);
            }
        } catch (error) {
            report(error);
        }
    });
}

// Função async ou geradora não responde { ok } na hora.
function isAsyncLike(fn) {
    const tag = Object.prototype.toString.call(fn);
    return tag === '[object AsyncFunction]' || tag === '[object AsyncGeneratorFunction]' || tag === '[object GeneratorFunction]';
}

// deps: as conferências de hoje (checkAdminSessionToken, checkStudentSessionToken e
// checkPreviewToken, síncronas, com a assinatura (token, agora) => { ok }), obrigatórias;
// e, só para os testes ou para quem liga: isSecure(req) (padrão: fileAccessCookieSecure),
// relogio() (padrão: Date.now), prazoMs (padrão: 30 min; de 1 s a 24 h), maxEntregas
// (sessões lembradas; padrão 10000) e onError(error, req) (um erro aqui nunca derruba o
// pedido: o cookie é só para os arquivos). Cada middleware tem a sua memória das entregas.
function createFileAccessCookieMiddleware(deps = {}) {
    const source = deps && typeof deps === 'object' ? deps : {};
    const checks = {};
    for (const tipo of FILE_ACCESS_TYPES) {
        const fn = source[CHECK_NAMES[tipo]];
        if (typeof fn !== 'function') throw new TypeError(`createFileAccessCookieMiddleware precisa de ${CHECK_NAMES[tipo]}.`);
        if (isAsyncLike(fn)) {
            throw new TypeError(`createFileAccessCookieMiddleware: ${CHECK_NAMES[tipo]} precisa responder { ok } na hora (função comum); função async ou geradora não serve.`);
        }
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
    const handle = (req, res) => {
        let state;
        try {
            state = { agora: Math.floor(Number(settings.relogio())), secure: null, pending: [] };
        } catch (error) {
            report(error, req);
            return;
        }
        const situation = Object.create(null);
        const linesByType = Object.create(null);
        for (const tipo of FILE_ACCESS_TYPES) {
            try {
                const result = evaluateType(req, tipo, settings, state);
                situation[tipo] = result.status;
                linesByType[tipo] = result.lines;
            } catch (error) {
                situation[tipo] = 'erro'; // um tipo com defeito não tira o cookie dos outros
                linesByType[tipo] = [];
                report(error, req);
            }
        }
        for (const tipo of typesToClear(situation)) {
            try {
                linesByType[tipo] = clearLinesFor(req, tipo, settings, state);
            } catch (error) {
                report(error, req);
            }
        }
        try {
            const lines = FILE_ACCESS_TYPES.flatMap(tipo => linesByType[tipo]);
            // Sem as linhas na resposta, nada entra na memória: o próximo pedido entrega.
            if (!appendSetCookie(res, lines)) return;
            const outcome = guardHeaders(res, lines, error => report(error, req));
            rememberWhenSent(res, outcome, settings, state, error => report(error, req));
        } catch (error) {
            report(error, req);
        }
    };
    return function fileAccessCookies(req, res, next) {
        handle(req, res);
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
