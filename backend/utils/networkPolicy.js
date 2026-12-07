// ---------------------------------------------------------------------------
// Acesso ao painel do professor conforme o aparelho (H6b e H6c, SEG-03).
//
// settings.network.adminAccess (utils/settings.js) decide quem abre o painel:
// - 'rede-sem-https' (padrão, e também o banco antigo sem o campo): qualquer aparelho
//   da rede, como antes. Em outro aparelho, por http, a tela do professor mostra um
//   aviso fixo de que a senha passa pela rede sem proteção (connectionInfo.insecureAdmin),
//   com o link "Usar conexão segura" para o guia /certificado;
// - 'local': só o computador onde o IClass está ligado. De outro aparelho, todo pedido
//   de professor recebe 403 { adminAccess: 'local-only' };
// - 'rede': outros aparelhos só pela conexão segura (https na mesma porta, H6c). Por
//   http, de outro aparelho: a página do painel (e o login do instrutor) é redirecionada
//   para o endereço https (302), e a API responde 403 { adminAccess: 'https-required',
//   httpsUrl } com um texto que aponta para o guia /certificado. Sem a conexão segura
//   funcionando (o certificado não pôde ser gravado), não há para onde mandar: o painel
//   fica só neste computador, com o motivo no texto.
//
// settings.network.studentsHttps (padrão false): ligado, e com a conexão segura
// funcionando para os outros aparelhos, o aluno que abre uma página por http em outro
// aparelho vai para o https (302), e o login, o cadastro e o "esqueci a senha" por http
// recebem a mesma resposta de estado do contrato 9: 403 { error, adminAccess:
// 'https-required', httpsUrl } (a lista fechada não tem uma resposta só do aluno; a tela
// do aluno lê adminAccess 'https-required' como "vá para o endereço seguro"). O resto da
// API do aluno continua em http: uma
// página aberta antes da troca não quebra no meio do uso. O guia /certificado e o
// arquivo /iclass-ca.crt nunca são redirecionados (é por eles que o aparelho passa a
// confiar no https). Nenhuma resposta manda Strict-Transport-Security: os alunos (e o
// computador do IClass, em http://localhost) continuam usando http no mesmo endereço.
//
// Endereço seguro (httpsUrl): só um endereço que está no certificado do servidor. O
// certificado leva 'localhost', 127.0.0.1 e os IPs de rede local desta máquina; numa rede
// da escola em faixa pública (ou 100.64/10) o IP fica de fora, e o https por ele não
// valida em aparelho nenhum. Nesse caso a conexão segura vale só neste computador
// (https://localhost), 'rede' e studentsHttps são recusados em Sistema → Rede com o
// motivo, e nenhum aparelho é mandado para um https que não abriria.
//
// "Este computador": o endereço de quem conecta (socket, nunca cabeçalho) é de loopback
// (127.0.0.0/8, ::1) ou um dos endereços atuais dos adaptadores desta máquina (o
// professor que abre pelo IP da rede no próprio computador). Com TEST_MODE=1, os IPs
// de ICLASS_TEST_REMOTE_IPS (separados por vírgula) contam como outro aparelho, para
// conferir a regra numa máquina só.
//
// "Pedido de professor": caminho em /api/admin, o POST /api/session/admin-login, pedido
// com o cabeçalho x-admin-session, ou com um token de sessão de professor em ?access=
// (link de arquivo de apostila; repetido, conta cada valor) ou em x-session-token (a
// entrega de arquivos aceita os dois), ou (trilha N, N4a) o arquivo de /uploads ou
// /imagens pedido com o cookie de professor (iclass_arq_prof, utils/fileAccessToken.js)
// que abre e cuja sessão passa no mesmo checkAdminSessionToken: a mesma credencial que a
// entrega do arquivo usaria (com ?vista=previa, ela usa só o cookie da prévia, e o pedido
// não é de professor, como o ?access= da prévia hoje). Aluno e páginas públicas nunca
// passam por aqui. O Sair do professor (POST /api/session/logout) também não: só apaga a
// própria sessão.
//
// O middleware fica no createApp depois do persistenceContext e antes de /assets, dos
// arquivos e de qualquer rota (contrato da ordem do createApp, passo 9).
//
// Modo servidor (trilha N, N1a; utils/serverMode.js): o IClass num servidor alugado, atrás
// de um proxy com https (Caddy) que conecta pelo loopback. Tudo abaixo vale só com
// isServerMode(); no modo local nada muda.
// - "Este computador" não existe: atrás do proxy todo pedido chega do loopback, e tratar o
//   loopback como o professor no próprio computador daria o painel a qualquer visitante.
// - Conexão segura = req.secure (X-Forwarded-Proto do proxy de loopback, com o trust proxy
//   do serverMode.applyToApp). O endereço seguro é sempre o público (ICLASS_URL_PUBLICA),
//   nunca o do cabeçalho Host, e os alunos também entram só por ele (sem mDNS).
// - O painel segue sempre a regra 'rede' (só pela conexão segura), seja qual for
//   settings.network.adminAccess: 'local' trancaria todos para fora, e 'rede-sem-https'
//   deixaria a senha passar em http.
// - Pedido sem cifra (o proxy mandou X-Forwarded-Proto: http, ou alguém no próprio
//   servidor sem o proxy e sem o cabeçalho): todo GET/HEAD fora de /api, /assets, /uploads
//   e /imagens vai para o endereço público (302, com o mesmo caminho; N1b: também
//   '/foo.bar', '/data.js', a apostila '.md' e caminho estranho, como '/api/../index.html',
//   tudo o que cairia no index.html ou noutro arquivo do app), e a entrada do aluno e todo
//   pedido de professor recebem o 403 do contrato 9 com httpsUrl = endereço público. O
//   resto segue: o /api/health (monitoramento) responde.
// - O trust proxy do loopback confia em todo processo do próprio servidor: quem já entrou
//   no servidor (SSH) pode mandar X-Forwarded-Proto e X-Forwarded-For direto na porta do
//   IClass. É o limite do desenho (o Caddy fala com o IClass pelo loopback).
// - As trocas de regra dos testes (createApp({ network })) não valem no modo servidor:
//   as regras vêm só do serverMode.js.
// ---------------------------------------------------------------------------
const os = require('os');
const settingsUtil = require('./settings.js');
const { checkAdminSessionToken } = require('./authSessions.js');
const secureConnection = require('./secureConnection.js');
const { networkAddresses, secureAddressStatus } = require('./networkAddresses.js');
const serverMode = require('./serverMode.js');
const { fileAccessCredentials } = require('./fileAccessToken.js');

const LOCAL_ONLY_MESSAGE = 'O painel do professor só abre no computador onde o IClass está ligado. O administrador pode liberar outros aparelhos em Sistema → Rede.';
// 'rede' com a conexão segura funcionando: o texto aponta para o endereço seguro e para o
// guia do certificado (cada aparelho instala uma vez).
const HTTPS_REQUIRED_MESSAGE = 'O painel do professor em outro aparelho só abre pela conexão segura (https). Abra o endereço seguro. Se o navegador avisar que a conexão não é particular, instale antes o certificado do IClass neste aparelho: o passo a passo está na página /certificado.';
// 'rede' sem a conexão segura (o certificado não pôde ser gravado neste computador).
const HTTPS_UNAVAILABLE_MESSAGE = 'O painel do professor em outro aparelho só abre pela conexão segura (https), e ela não está funcionando neste IClass agora. Use o painel no computador onde o IClass está ligado; o motivo aparece em Sistema → Rede.';
const STUDENT_HTTPS_MESSAGE = 'Abra o endereço seguro para entrar.';
// Modo servidor: o certificado é público (o navegador já confia), sem o guia /certificado.
const SERVER_HTTPS_REQUIRED_MESSAGE = 'O painel do professor só abre pela conexão segura (https). Abra o endereço seguro do IClass.';
// Modo servidor sem o endereço público (o boot recusa antes; aqui só por garantia).
const SERVER_HTTPS_UNAVAILABLE_MESSAGE = 'O painel do professor só abre pela conexão segura (https), e o endereço público deste IClass não está configurado. Avise quem cuida do servidor (ICLASS_URL_PUBLICA).';
const SERVER_NO_PUBLIC_URL_REASON = 'O endereço público deste IClass (ICLASS_URL_PUBLICA) não está configurado.';
const ADDRESS_CACHE_MS = 2000;

let addressCache = { at: 0, addresses: new Set() };

function normalizeAddress(value) {
    let ip = String(value || '').trim().toLowerCase();
    if (!ip) return '';
    const zone = ip.indexOf('%');
    if (zone !== -1) ip = ip.slice(0, zone);
    if (ip.startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7);
    return ip;
}

function isLoopbackAddress(ip) {
    return ip === '::1' || /^127\./.test(ip);
}

// Endereços atuais dos adaptadores desta máquina, relidos no máximo a cada 2 s (o
// Wi-Fi pode trocar de IP com o IClass ligado).
function localAddresses(now = Date.now()) {
    if (now - addressCache.at < ADDRESS_CACHE_MS) return addressCache.addresses;
    const addresses = new Set();
    try {
        Object.values(os.networkInterfaces() || {}).forEach(list => {
            (list || []).forEach(item => {
                const ip = normalizeAddress(item && item.address);
                if (ip) addresses.add(ip);
            });
        });
    } catch (error) { /* sem a lista, só o loopback conta como este computador */ }
    addressCache = { at: now, addresses };
    return addresses;
}

function testRemoteAddresses() {
    if (process.env.TEST_MODE !== '1') return null;
    const list = String(process.env.ICLASS_TEST_REMOTE_IPS || '').split(',').map(normalizeAddress).filter(Boolean);
    return list.length ? new Set(list) : null;
}

function isThisComputerRequest(req) {
    // Modo servidor: atrás do proxy, o loopback é qualquer visitante.
    if (serverMode.isServerMode()) return false;
    const ip = normalizeAddress(req && req.socket && req.socket.remoteAddress);
    if (!ip) return false;
    const remote = testRemoteAddresses();
    if (remote && remote.has(ip)) return false;
    if (isLoopbackAddress(ip)) return true;
    return localAddresses().has(ip);
}

function isSecureRequest(req) {
    if (serverMode.isServerMode()) return serverMode.isSecureRequest(req);
    return !!(req && req.socket && req.socket.encrypted);
}

// Há conexão segura (https) neste IClass? Sim quando o certificado foi lido ou criado na
// pasta de dados (utils/secureConnection.js, preparado pelo startServer).
// Modo servidor: sempre (o https é do proxy, com o certificado público).
function httpsAvailable() {
    if (serverMode.isServerMode()) return true;
    return secureConnection.isAvailable();
}

function hostHeaderName(req) {
    const raw = String((req && req.headers && req.headers.host) || '').trim().toLowerCase();
    if (!raw) return '';
    if (raw.startsWith('[')) return raw.slice(1, raw.indexOf(']') === -1 ? raw.length : raw.indexOf(']'));
    return raw.split(':')[0];
}

// Porta do endereço seguro: a do listener (http e https na mesma porta), nunca a do Host.
function listenerPort(req) {
    const port = req && req.socket && Number(req.socket.localPort);
    return Number.isInteger(port) && port > 0 ? port : (Number(process.env.PORT) || 3000);
}

// Conexão segura para os outros aparelhos da rede: funciona E o certificado do servidor
// tem o IP recomendado. { usable, address, reason }; reason em português quando não dá
// (sem o certificado, o motivo de indisponível).
function networkHttpsStatus() {
    // Modo servidor: o endereço público serve a todo aparelho.
    if (serverMode.isServerMode()) {
        const { publicHost } = serverMode.current();
        return publicHost
            ? { usable: true, address: publicHost, reason: null }
            : { usable: false, address: null, reason: SERVER_NO_PUBLIC_URL_REASON };
    }
    if (!httpsAvailable()) {
        return { usable: false, address: null, reason: secureConnection.unavailableText() };
    }
    const { recommended } = networkAddresses({ port: 0 });
    return secureAddressStatus(recommended, secureConnection.serverIps());
}

// O nome na rede que este IClass anuncia agora ('iclass.local'), ou '' (mDNS desligado,
// sondando, em conflito ou indisponível).
function localNameInUse() {
    const { service } = require('./mdnsResponder.js');
    const current = service.status();
    return current.estado === 'ativo' && current.emUso ? `${current.emUso}.local` : '';
}

function isIpv4Text(value) {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value);
}

// Endereço seguro para quem pergunta: 'https://<host>:<porta>', sempre com um host que
// está no certificado do servidor:
// 1. o do cabeçalho Host, quando é 'localhost', um IPv4 desta máquina que está no
//    certificado ou o nome na rede em uso ('iclass.local', A21c) que está no certificado
//    (um Host forjado como 'evil.com' não vira link);
// 2. o IP recomendado para os alunos, quando está no certificado;
// 3. neste computador, https://localhost.
// null quando não há conexão segura, ou quando ela não serve a este aparelho (IP
// recomendado fora do certificado): melhor nenhum link que um https que nunca abre.
// options.thisComputer(): a mesma decisão de "este computador" que a política usa
// (createApp({ network }) troca nos testes); sem ela, a regra real.
// Modo servidor: sempre o endereço público (serverMode.publicUrl()), nunca o do Host.
function httpsUrlFor(req, options = {}) {
    if (serverMode.isServerMode()) return serverMode.publicUrl();
    if (!httpsAvailable()) return null;
    const port = listenerPort(req);
    const host = hostHeaderName(req);
    if (host === 'localhost') return `https://localhost:${port}`;
    if (isIpv4Text(host) && secureConnection.coversIp(host) && (host.startsWith('127.') || localAddresses().has(host))) {
        return `https://${host}:${port}`;
    }
    if (host.endsWith('.local') && host === localNameInUse() && secureConnection.coversName(host)) {
        return `https://${host}:${port}`;
    }
    const network = networkHttpsStatus();
    if (network.usable) return `https://${network.address}:${port}`;
    const thisComputer = typeof options.thisComputer === 'function' ? options.thisComputer() : isThisComputerRequest(req);
    if (thisComputer) return `https://localhost:${port}`;
    return null;
}

// Os alunos entram pela conexão segura? settings.network.studentsHttps ligado E a conexão
// segura funcionando para os outros aparelhos (com o IP recomendado no certificado): sem
// isso, mandar a turma para o https deixaria todos sem entrar. Enquanto for false, o
// endereço da sala e o QR (H6a, utils/networkAddresses.js) usam http://IP:porta.
// Modo servidor: sempre (o endereço público é https).
function studentsHttpsEnabled() {
    if (serverMode.isServerMode()) return true;
    return settingsUtil.networkSettings().studentsHttps === true && networkHttpsStatus().usable;
}

// Endereço pelo nome na rede para os alunos (A21c / P6-S8): '<esquema>://<nome>.local:<porta>'
// só com o mDNS ativo (null nos outros estados), com o mesmo esquema do endereço da sala:
// https quando os alunos entram pela conexão segura e o certificado do servidor já tem o
// nome; senão http. Uma fonte só para a tela (room-address, network-info), o console, o
// launcher (control/status) e o certificado (roomAddress).
// Modo servidor: null (sem mDNS; os alunos entram pelo endereço público).
function studentNameUrl(port) {
    if (serverMode.isServerMode()) return null;
    const mdns = require('./mdnsResponder.js');
    const current = mdns.service.status();
    const fqdn = current.estado === 'ativo' && current.emUso ? `${current.emUso}.local` : null;
    const scheme = fqdn && studentsHttpsEnabled() && secureConnection.coversName(fqdn) ? 'https' : 'http';
    return mdns.nameUrlFor(current, port, scheme);
}

// Páginas do painel do professor (as rotas do instrutor no App.jsx, fora a '/', que
// também é a entrada dos alunos pelo QR). Um teste confere esta lista com
// ADMIN_PATH_PERMISSIONS de web/src/lib/adminPermissions.js.
const ADMIN_PANEL_PAGES = Object.freeze([
    '/endereco', '/provas', '/monitor', '/tarefas', '/resultados', '/materiais', '/editor', '/biblioteca',
    '/turmas', '/alunos', '/matriculas', '/chamada', '/diretorio', '/admins', '/avisos',
    '/calendario', '/forum', '/escolas', '/identidade', '/sistema', '/auditoria', '/lgpd',
    '/encerrados', '/minha-conta', '/mensagens', '/relatorios',
]);
// Nunca redirecionados para o https: é por eles que o aparelho passa a confiar no https.
const CERTIFICATE_PATHS = Object.freeze(['/certificado', '/iclass-ca.crt']);

function lowerPath(req) {
    return String((req && req.path) || '').toLowerCase().replace(/\/+$/, '') || '/';
}

function isReadMethod(req) {
    return req && (req.method === 'GET' || req.method === 'HEAD');
}

function isCertificatePath(pathName) {
    return CERTIFICATE_PATHS.some(item => pathName === item || pathName.startsWith(`${item}/`));
}

// GET/HEAD fora de /api, dos arquivos do app e dos arquivos enviados, sem extensão (ou
// .html).
function looksLikePage(req) {
    if (!isReadMethod(req)) return false;
    const pathName = lowerPath(req);
    if (pathName === '/api' || pathName.startsWith('/api/')) return false;
    if (/^\/(assets|uploads|imagens)(\/|$)/.test(pathName)) return false;
    const last = pathName.split('/').pop();
    return !last.includes('.') || last.endsWith('.html');
}

// Caminho com um segmento '.' ou '..' (cru, como %2e ou com '\' ou %2f no lugar da barra):
// o express.static (send) desfaz o caminho e entregaria um arquivo do app
// ('/api/../index.html', '/uploads/..%2findex.html' viram o index.html).
function hasDotSegment(pathName) {
    let decoded = pathName;
    try { decoded = decodeURIComponent(pathName); } catch (error) { decoded = pathName; }
    return [pathName, decoded].some(text => text.split(/[\\/]/).some(segment => segment === '.' || segment === '..'));
}

// Modo servidor por http (N1b): GET/HEAD que não é da API nem dos arquivos (/assets,
// /uploads, /imagens), seja qual for o nome (com ponto, sem extensão, barras a mais), e
// todo caminho com '.' ou '..' (mesmo começando com /api ou /uploads): vai para o
// endereço público. A isenção olha o caminho como chegou, com as maiúsculas: o fallback
// do SPA (server.js) compara assim, e '/API/x', '/Uploads' ou '/IMAGENS' cairiam no
// index.html; com maiúsculas, vão para o https também.
function isServerModeRedirect(req) {
    if (!isReadMethod(req)) return false;
    const pathName = String(req.path || '');
    if (hasDotSegment(pathName)) return true;
    return !/^\/(api|assets|uploads|imagens)(\/|$)/.test(pathName);
}

// Abertura de página (a barra de endereço), fora o guia do certificado. Um pedaço do app
// (/assets) ou uma imagem pedidos por uma página já aberta em http seguem em http.
function isPageNavigation(req) {
    return looksLikePage(req) && !isCertificatePath(lowerPath(req));
}

// Página do painel: uma das rotas do instrutor ou o login do instrutor (/login?mode=admin).
function isAdminPanelPage(req) {
    if (!isPageNavigation(req)) return false;
    const pathName = lowerPath(req);
    if (pathName === '/login') {
        const mode = req.query && req.query.mode;
        return (Array.isArray(mode) ? mode[mode.length - 1] : mode) === 'admin';
    }
    return ADMIN_PANEL_PAGES.some(page => pathName === page || pathName.startsWith(`${page}/`));
}

const STUDENT_ENTRY_ROUTES = Object.freeze(['/api/student/login', '/api/student/register', '/api/student/recover']);

function isStudentEntryPost(req) {
    return req && req.method === 'POST' && STUDENT_ENTRY_ROUTES.includes(lowerPath(req));
}

function redirectToHttps(req, res, httpsUrl) {
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, `${httpsUrl}${req.originalUrl || req.url || '/'}`);
}

// Tokens que a entrega de arquivos (server.js, sendControlledFile) aceitaria como sessão
// de professor fora do x-admin-session: x-session-token e cada ?access= do pedido.
function otherSessionTokens(req) {
    const tokens = [];
    const sessionHeader = req.headers && req.headers['x-session-token'];
    if (typeof sessionHeader === 'string' && sessionHeader) tokens.push(sessionHeader);
    const access = req.query && req.query.access;
    (Array.isArray(access) ? access : [access]).forEach(value => {
        if (typeof value === 'string' && value) tokens.push(value);
    });
    return tokens;
}

// Sair (POST /api/session/logout) passa sempre: só encerra a própria sessão, e o
// aparelho recusado consegue apagar o token que ainda guardava.
function isInstructorRequest(req) {
    const pathName = String(req.path || '').toLowerCase();
    if (req.method === 'POST' && (pathName === '/api/session/logout' || pathName === '/api/session/logout/')) return false;
    if (pathName === '/api/admin' || pathName.startsWith('/api/admin/')) return true;
    if (pathName === '/api/session/admin-login' || pathName === '/api/session/admin-login/') return true;
    const header = req.headers && req.headers['x-admin-session'];
    if ((typeof header === 'string' && header) || (Array.isArray(header) && header.length)) return true;
    if (otherSessionTokens(req).some(token => checkAdminSessionToken(token).ok)) return true;
    return hasInstructorFileCookie(req);
}

// Arquivo pedido com o cookie de professor válido (trilha N, N4a): fileAccessCredentials só
// abre cookie em /uploads e /imagens, na ordem de uso (com ?vista=previa, só a prévia).
function hasInstructorFileCookie(req) {
    return fileAccessCredentials(req).some(item => item.tipo === 'professor' && checkAdminSessionToken(item.credencial).ok);
}

// Decisão para um pedido de professor. Pura, para os testes (fora o modo do processo, que
// não muda com o IClass ligado). As duas recusas têm o formato combinado entre os grupos
// (contrato 9): { error, adminAccess, httpsUrl }, com httpsUrl null quando não há conexão
// segura.
// No modo servidor vale sempre a regra 'rede' sem "este computador": mode e thisComputer
// não contam (também para quem chama de fora, como o routes/paginasWeb.js).
function adminAccessDecision({ mode, thisComputer, secure, httpsUrl = null }) {
    if (serverMode.isServerMode()) {
        if (secure) return { allowed: true, insecure: false };
        return { allowed: false, body: { error: httpsUrl ? SERVER_HTTPS_REQUIRED_MESSAGE : SERVER_HTTPS_UNAVAILABLE_MESSAGE, adminAccess: 'https-required', httpsUrl } };
    }
    if (thisComputer) return { allowed: true, insecure: false };
    if (mode === 'local') {
        return { allowed: false, body: { error: LOCAL_ONLY_MESSAGE, adminAccess: 'local-only', httpsUrl } };
    }
    if (mode === 'rede') {
        if (secure) return { allowed: true, insecure: false };
        return { allowed: false, body: { error: httpsUrl ? HTTPS_REQUIRED_MESSAGE : HTTPS_UNAVAILABLE_MESSAGE, adminAccess: 'https-required', httpsUrl } };
    }
    return { allowed: true, insecure: !secure };
}

// Como o pedido é visto (este computador? conexão cifrada? endereço seguro?). O
// middleware guarda isto em req.networkAccess para as rotas (GET /api/connection,
// network-settings) enxergarem o mesmo que a política; fora dele, calcula na hora.
// options (createApp({ network }), só nos testes) troca cada regra: isThisComputer(req),
// isSecure(req) e httpsUrl(req).
function networkDetectors(options = {}) {
    // Modo servidor: só as regras do serverMode.js (as trocas dos testes não valem).
    if (serverMode.isServerMode()) {
        return { isThisComputer: isThisComputerRequest, isSecure: isSecureRequest, httpsUrl: httpsUrlFor };
    }
    return {
        isThisComputer: typeof options.isThisComputer === 'function' ? options.isThisComputer : isThisComputerRequest,
        isSecure: typeof options.isSecure === 'function' ? options.isSecure : isSecureRequest,
        httpsUrl: typeof options.httpsUrl === 'function' ? options.httpsUrl : httpsUrlFor,
    };
}

function createNetworkAccess(req, options) {
    const detectors = networkDetectors(options);
    let memo;
    let urlMemo;
    const thisComputer = () => {
        if (memo === undefined) memo = !!detectors.isThisComputer(req);
        return memo;
    };
    return {
        thisComputer,
        secure: !!detectors.isSecure(req),
        // Calculado só quando alguém pergunta (a maior parte dos pedidos não precisa).
        get httpsUrl() {
            if (urlMemo === undefined) urlMemo = detectors.httpsUrl(req, { thisComputer }) || null;
            return urlMemo;
        },
    };
}

function networkAccessFor(req, options) {
    if (req && req.networkAccess && typeof req.networkAccess.thisComputer === 'function') return req.networkAccess;
    return createNetworkAccess(req, options);
}

// A regra do painel em vigor: no modo servidor, sempre 'rede'; no local, a gravada em
// Sistema → Rede.
function effectiveAdminAccessMode() {
    if (serverMode.isServerMode()) return 'rede';
    return settingsUtil.networkSettings().adminAccess;
}

// Como esta conexão é tratada, para a tela de login e o aviso do painel
// (GET /api/connection). Não revela segredo: só o que vale para quem pergunta.
function connectionInfo(req, options = {}) {
    const mode = effectiveAdminAccessMode();
    const access = networkAccessFor(req, options);
    const thisComputer = access.thisComputer();
    const { secure, httpsUrl } = access;
    const decision = adminAccessDecision({ mode, thisComputer, secure, httpsUrl });
    return {
        secure,
        thisComputer,
        adminAccess: decision.allowed ? 'ok' : decision.body.adminAccess,
        adminAccessMode: mode,
        insecureAdmin: decision.allowed && decision.insecure,
        tlsAvailable: httpsAvailable(),
        studentsHttps: studentsHttpsEnabled(),
        httpsUrl,
    };
}

// Caminho e consulta do pedido para o redirecionamento ao endereço público. O pedido em
// forma absoluta ('GET http://outro/x') fica só com o caminho; o resultado sempre começa
// com '/' depois da origem pública (serverMode.publicUrlFor).
function requestTarget(req) {
    const raw = String((req && (req.originalUrl || req.url)) || '/');
    if (raw.startsWith('/')) return raw;
    try {
        const url = new URL(raw);
        return `${url.pathname}${url.search}`;
    } catch (error) {
        return '/';
    }
}

// Modo servidor: pedido sem cifra vai para o endereço público (página) ou recebe o 403 do
// contrato 9 (entrada do aluno e pedido de professor). Pedido cifrado de professor entra,
// seja qual for settings.network.adminAccess. O guia /certificado não é exceção aqui (o
// certificado do servidor é público).
function serverModePolicy(req, res, next, access) {
    if (!access.secure) {
        const publicUrl = access.httpsUrl;
        if (publicUrl && isServerModeRedirect(req)) {
            res.set('Cache-Control', 'no-store');
            return res.redirect(302, serverMode.publicUrlFor(requestTarget(req)));
        }
        if (isStudentEntryPost(req)) {
            return res.status(403).json({ error: STUDENT_HTTPS_MESSAGE, adminAccess: 'https-required', httpsUrl: publicUrl || null });
        }
    }
    if (!isInstructorRequest(req)) return next();
    const decision = adminAccessDecision({ mode: 'rede', thisComputer: false, secure: access.secure, httpsUrl: access.httpsUrl });
    if (decision.allowed) return next();
    return res.status(403).json(decision.body);
}

// createApp(options): options.network = { isThisComputer, isSecure, httpsUrl } troca as
// regras nos testes (supertest sempre conecta pelo loopback e sem cifra);
// options.isThisComputer sozinho continua valendo.
function createNetworkPolicy(options = {}) {
    return function networkPolicy(req, res, next) {
        const access = createNetworkAccess(req, options);
        req.networkAccess = access;
        if (serverMode.isServerMode()) return serverModePolicy(req, res, next, access);
        // Conexão sem cifra de outro aparelho, com endereço seguro para onde mandar.
        const plainRemote = !access.secure && !access.thisComputer() && !!access.httpsUrl;
        if (plainRemote) {
            const network = settingsUtil.networkSettings();
            if (network.adminAccess === 'rede' && isAdminPanelPage(req)) return redirectToHttps(req, res, access.httpsUrl);
            // Só calculado para página ou entrada do aluno (relê os adaptadores, com cache).
            const studentRoute = isPageNavigation(req) || isStudentEntryPost(req);
            if (studentRoute && network.studentsHttps === true && studentsHttpsEnabled()) {
                if (isPageNavigation(req)) return redirectToHttps(req, res, access.httpsUrl);
                // Resposta de estado do contrato 9 (a mesma do painel): vá para o https.
                return res.status(403).json({ error: STUDENT_HTTPS_MESSAGE, adminAccess: 'https-required', httpsUrl: access.httpsUrl });
            }
        }
        if (!isInstructorRequest(req)) return next();
        const decision = adminAccessDecision({
            mode: settingsUtil.networkSettings().adminAccess,
            thisComputer: access.thisComputer(),
            secure: access.secure,
            httpsUrl: access.httpsUrl,
        });
        if (decision.allowed) return next();
        return res.status(403).json(decision.body);
    };
}

module.exports = {
    ADMIN_PANEL_PAGES,
    LOCAL_ONLY_MESSAGE,
    HTTPS_REQUIRED_MESSAGE,
    HTTPS_UNAVAILABLE_MESSAGE,
    SERVER_HTTPS_REQUIRED_MESSAGE,
    SERVER_HTTPS_UNAVAILABLE_MESSAGE,
    STUDENT_HTTPS_MESSAGE,
    adminAccessDecision,
    httpsUrlFor,
    isAdminPanelPage,
    isPageNavigation,
    connectionInfo,
    createNetworkPolicy,
    httpsAvailable,
    isInstructorRequest,
    networkHttpsStatus,
    isThisComputerRequest,
    normalizeAddress,
    studentNameUrl,
    studentsHttpsEnabled,
};
