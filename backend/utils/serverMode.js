// ---------------------------------------------------------------------------
// Modo servidor (trilha N, N1a): o IClass num servidor alugado (Linux), atrás de um
// proxy com HTTPS (Caddy nas portas 80 e 443, repassando para 127.0.0.1:3000), para a
// sala de aula e para as aulas online. A instalação no computador da escola (modo local)
// continua como sempre: sem ICLASS_MODO (ou com ICLASS_MODO=local) nada aqui muda nada.
//
// Tudo do modo servidor mora neste arquivo; os outros só chamam (networkPolicy.js agora;
// server.js, setupMode.js, systemHealth.js e o resto depois da J0). As funções que leem
// o ambiente recebem `env` (padrão process.env), para os testes.
//
// Variáveis (o servidor lê de /etc/iclass/iclass.env, escrito pelo instalador):
// - ICLASS_MODO: ausente, vazio ou 'local' = modo local; 'servidor' = modo servidor
//   (maiúsculas e espaços em volta não contam). Qualquer outro valor: o boot recusa, e
//   até lá o processo se comporta como servidor (o mais fechado).
// - ICLASS_URL_PUBLICA (obrigatória no servidor): o endereço que os alunos abrem, só a
//   origem https ('https://iclass.escola.com.br'; porta explícita vale, a 0 não), sem
//   caminho, consulta, '#' nem usuário, com o nome de um site de verdade (N1b: nada de
//   localhost, IP do próprio servidor, '*', caractere fora de letras, números, '.' e '-',
//   rótulo vazio, ponto no fim nem nome sem ponto; revisão do N1b: nem nome ou IP só de
//   dentro de uma rede, como .local, .localdomain, 10.x, 192.168.x e 169.254.x, nem a
//   porta 80, que é a do http). Vira publicUrl (sem barra no fim) e publicHost. A
//   mensagem da recusa nunca repete usuário, senha, consulta nem '#'.
// - ICLASS_HOST: onde o IClass escuta. No servidor, só 127.0.0.1 (padrão) ou ::1: sem
//   TLS próprio, escutar em outro endereço deixaria o IClass aberto para a internet sem a
//   conexão segura. No modo local, o de sempre ('0.0.0.0'), ou o valor dado.
// - TEST_MODE=1 (contas de teste com senha conhecida) junto com o modo servidor: o boot
//   recusa.
//
// Atrás do proxy:
// - todo pedido chega do loopback (o Caddy). Por isso o modo servidor não tem "este
//   computador" (networkPolicy.js) e confia nos cabeçalhos X-Forwarded-* só quando quem
//   conecta é o loopback: app.set('trust proxy', 'loopback') (applyToApp). Assim
//   req.secure vem do X-Forwarded-Proto do Caddy, e req.ip é o IP do visitante (o
//   getClientIp de utils/security.js usa req.ip, então os limites por IP veem o visitante,
//   não o proxy). X-Forwarded-For forjado pelo visitante fica à esquerda e não conta.
// - o Caddy mantém as conexões abertas; o Node não pode fechá-las antes dele
//   (keepAliveTimeout acima do tempo de conexão parada do Caddy, headersTimeout acima do
//   keepAlive) e um envio grande de material por conexão lenta pode levar até 1 hora
//   (requestTimeout). configureHttpServer aplica esses tempos.
// - sem CA local (o certificado é do Let's Encrypt, pelo Caddy) e sem o nome na rede
//   (mDNS, iclass.local): os alunos entram pelo endereço público.
// ---------------------------------------------------------------------------

const net = require('net');

const MODO_LOCAL = 'local';
const MODO_SERVIDOR = 'servidor';
const DEFAULT_LOCAL_HOST = '0.0.0.0';
const DEFAULT_SERVER_HOST = '127.0.0.1';
const LOOPBACK_HOSTS = Object.freeze(['127.0.0.1', '::1']);
const TRUST_PROXY = 'loopback';

// Tempos do servidor HTTP no modo servidor (ms). O Caddy segura a conexão parada por até
// 2 min: o keepAlive do Node fica acima disso, e o headersTimeout acima do keepAlive.
const SERVER_TIMEOUTS = Object.freeze({
    keepAliveTimeout: 130000,
    headersTimeout: 135000,
    requestTimeout: 3600000,
});

// Motivo do nome na rede desligado, no mesmo formato do 'modo-teste' do mdnsResponder.js
// (o startServer passa como disabledBy depois da J0), e o texto para a tela e o console.
const MDNS_DISABLED_REASON = 'modo-servidor';
const MDNS_DISABLED_TEXT = 'Desligado no modo servidor: os alunos entram pelo endereço público do IClass.';

const REFUSAL_TITLE = 'O IClass não foi ligado: a configuração tem um problema.';
const REFUSAL_FOOTER = 'Corrija e ligue o IClass de novo. No servidor alugado, a configuração fica no arquivo /etc/iclass/iclass.env; depois de corrigir, rode: sudo systemctl restart iclass';
// No Windows (o computador da escola, onde a recusa só vem de um ICLASS_MODO errado), o
// rodapé diz primeiro onde a variável fica ali; o do servidor alugado continua no fim.
const REFUSAL_FOOTER_WINDOWS = 'Corrija e ligue o IClass de novo. No computador da escola (Windows), as variáveis ficam em "Editar as variáveis de ambiente do sistema" (procure "variáveis de ambiente" no menu Iniciar): apague ICLASS_MODO ou use ICLASS_MODO=local. No servidor alugado, a configuração fica no arquivo /etc/iclass/iclass.env; depois de corrigir, rode: sudo systemctl restart iclass';

function envText(env, name) {
    const value = env && typeof env === 'object' ? env[name] : undefined;
    return typeof value === 'string' ? value.trim() : '';
}

// Valor da variável para a mensagem: sem caracteres de controle e cortado (o texto vai
// para o console e para o registro do sistema).
function shown(value) {
    const clean = String(value).replace(/[\u0000-\u001f\u007f]/g, '');
    return clean.length > 80 ? `${clean.slice(0, 77)}...` : clean;
}

const PUBLIC_URL_EXAMPLE = 'https://iclass.escola.com.br';
// Um rótulo do nome do site: letras, números e hífen no meio, até 63 caracteres.
const SITE_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Finais de nome que só existem dentro de uma rede (o mDNS do iclass.local, o localdomain
// do próprio servidor, a rede de casa ou da empresa) ou que nunca existem (.invalid):
// ninguém chega por eles pela internet, e o Let's Encrypt não dá certificado para eles.
const INTERNAL_NAME_SUFFIXES = Object.freeze(['local', 'localdomain', 'lan', 'internal', 'intranet', 'corp', 'home.arpa', 'invalid']);

// IPv4 que não é endereço de site na internet: rede interna (10.x, 172.16.x a 172.31.x,
// 192.168.x), a faixa das operadoras (100.64.x a 100.127.x), link local (169.254.x), a dos
// protocolos (192.0.0.x), a de medição (198.18.x e 198.19.x), multicast, reservado e o
// 255.255.255.255. (127.x e 0.x são do próprio servidor.)
function internalIpv4(host) {
    if (net.isIP(host) !== 4) return false;
    const [a, b, c] = host.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
        || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 192 && b === 0 && c === 0)
        || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

// O endereço para a mensagem da recusa: nada quando tem '@' (usuário e senha), e cortado
// no primeiro '?' ou '#', também escritos como %3F e %23 (a consulta e o fragmento podem
// levar um código de acesso; fica só a marca '?...', '#...' ou '%3F...' de onde estava o
// excesso).
function shownPublicUrl(raw) {
    if (raw.includes('@')) return '';
    const cut = /[?#]|%3f|%23/i.exec(raw);
    return `="${shown(cut ? `${raw.slice(0, cut.index + cut[0].length)}...` : raw)}"`;
}

// O nome do site é de verdade? 'local' (o próprio servidor: localhost,
// localhost.localdomain, 127.x, 0.x, ::1), 'interno' (só de dentro de uma rede: .local,
// .localdomain, .lan, .internal, .intranet, .corp, .home.arpa, o .invalid, IP de rede
// interna, link local, multicast ou reservado), 'nome' (caractere fora de [a-z0-9.-],
// '*', rótulo vazio, ponto no começo ou no fim, nome sem ponto, hífen na ponta do
// rótulo, comprido demais) ou null. O URL do Node já deixou o nome em minúsculas, os
// acentos em xn-- e o IP escrito de outro jeito (2130706433, 0x7f.1) na forma com pontos.
function publicHostProblem(hostname) {
    const host = String(hostname || '');
    const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    if (bare === 'localhost' || bare.endsWith('.localhost') || bare === 'localhost.localdomain' || bare === '::1' || bare === '::') return 'local';
    if (net.isIP(bare) === 4 && /^(127|0)\./.test(bare)) return 'local';
    if (internalIpv4(bare) || INTERNAL_NAME_SUFFIXES.some(suffix => host.endsWith(`.${suffix}`))) return 'interno';
    if (!/^[a-z0-9.-]+$/.test(host) || host.length > 253) return 'nome';
    const labels = host.split('.');
    return labels.length >= 2 && labels.every(label => SITE_LABEL.test(label)) ? null : 'nome';
}

function unknownModeProblem(raw) {
    return `ICLASS_MODO="${shown(raw)}" não é um modo do IClass. No servidor alugado use ICLASS_MODO=servidor; no computador da escola apague a linha (ou use ICLASS_MODO=local).`;
}

// { publicUrl, publicHost, problema }: a origem https, sem barra no fim (a porta 443 sai,
// outra porta fica), e o host com a porta quando ela não é a 443.
function parsePublicUrl(raw) {
    if (!raw) {
        return { publicUrl: null, publicHost: null, problema: `Falta o endereço público do IClass. Ponha ICLASS_URL_PUBLICA com o endereço que os alunos vão abrir, por exemplo ICLASS_URL_PUBLICA=${PUBLIC_URL_EXAMPLE}` };
    }
    // Usuário, senha, consulta e '#' nunca são repetidos na mensagem (ela vai para o
    // registro do sistema).
    const echo = shownPublicUrl(raw);
    let url;
    try {
        url = new URL(raw);
    } catch (error) {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} não é um endereço válido. Use só o começo do endereço, como ${PUBLIC_URL_EXAMPLE}` };
    }
    if (url.protocol !== 'https:') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} precisa começar com https:// (no modo servidor o IClass só funciona pela conexão segura). Exemplo: ${PUBLIC_URL_EXAMPLE}` };
    }
    if (url.username || url.password) {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA não pode ter usuário nem senha. Use só o endereço, como ${PUBLIC_URL_EXAMPLE}` };
    }
    // O URL do Node apaga '?' e '#' vazios; o texto cru também é conferido.
    const extra = url.pathname !== '/' || url.search || url.hash || /[?#]/.test(raw);
    if (extra || !url.hostname) {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} tem mais que o endereço do site (caminho, "?" ou "#"). Use só o começo, como ${PUBLIC_URL_EXAMPLE}` };
    }
    if (url.port === '0') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} tem a porta 0, que não existe. Tire a porta (o https usa a 443) ou escreva a porta certa, como https://iclass.escola.com.br:8443` };
    }
    // A 80 é a do http (o Caddy só a usa para mandar ao https): https nela não abre.
    if (url.port === '80') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} tem a porta 80, que é a do http (o https usa a 443). Tire a porta ou escreva a porta certa, como https://iclass.escola.com.br:8443` };
    }
    const hostProblem = publicHostProblem(url.hostname);
    if (hostProblem === 'local') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} aponta para o próprio servidor (localhost, 127.x ou 0.0.0.0), e os alunos não chegam por ele. Use o endereço do site que os alunos vão abrir, como ${PUBLIC_URL_EXAMPLE}` };
    }
    if (hostProblem === 'interno') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} é um endereço só de dentro de uma rede ou que não existe na internet (nome terminado em .local, .localdomain, .lan, .internal, .intranet, .corp, .home.arpa ou .invalid; IP de rede interna, como 10.x, 172.16.x a 172.31.x, 192.168.x, 100.64.x a 100.127.x e 169.254.x; ou IP reservado, como 192.0.0.x, 198.18.x e os de 224.x em diante), e os alunos de casa não chegam por ele. Use o endereço do site na internet, como ${PUBLIC_URL_EXAMPLE}` };
    }
    if (hostProblem === 'nome') {
        return { publicUrl: null, publicHost: null, problema: `ICLASS_URL_PUBLICA${echo} não tem um nome de site válido. Use o nome completo do site, só com letras, números, pontos e hífens (sem "*", sem espaço, sem ponto no começo ou no fim e sem ".."), como ${PUBLIC_URL_EXAMPLE}` };
    }
    return { publicUrl: url.origin, publicHost: url.host, problema: null };
}

// { listenHost, problema } no modo servidor: só loopback.
function parseServerHost(raw) {
    if (!raw) return { listenHost: DEFAULT_SERVER_HOST, problema: null };
    let host = raw.toLowerCase();
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (LOOPBACK_HOSTS.includes(host)) return { listenHost: host, problema: null };
    return {
        listenHost: DEFAULT_SERVER_HOST,
        problema: `ICLASS_HOST="${shown(raw)}" deixaria o IClass aberto para a internet sem a conexão segura. No modo servidor use ICLASS_HOST=127.0.0.1 (ou apague a linha): quem atende a internet, com https, é o Caddy.`,
    };
}

function deepFreeze(config) {
    Object.freeze(config.problemas);
    if (config.timeouts) Object.freeze(config.timeouts);
    return Object.freeze(config);
}

// Configuração do modo a partir do ambiente. Objeto congelado:
// { modo: 'local'|'servidor', servidor, publicUrl, publicHost, listenHost, trustProxy,
//   timeouts, mdns, caLocal, problemas } — problemas em português, vazio quando está tudo
// certo (é o que o boot recusa, em bootRefusal).
function serverConfig(env = process.env) {
    const rawMode = envText(env, 'ICLASS_MODO');
    const mode = rawMode.toLowerCase();
    if (mode === '' || mode === MODO_LOCAL) {
        return deepFreeze({
            modo: MODO_LOCAL,
            servidor: false,
            publicUrl: null,
            publicHost: null,
            listenHost: envText(env, 'ICLASS_HOST') || DEFAULT_LOCAL_HOST,
            trustProxy: false,
            timeouts: null,
            mdns: true,
            caLocal: true,
            problemas: [],
        });
    }
    const address = parsePublicUrl(envText(env, 'ICLASS_URL_PUBLICA'));
    const listen = parseServerHost(envText(env, 'ICLASS_HOST'));
    let problemas = [address.problema, listen.problema].filter(Boolean);
    if (env && env.TEST_MODE === '1') {
        problemas.push('TEST_MODE=1 (demonstração e testes, com contas de senha conhecida) não pode ser usado no modo servidor. Apague a linha TEST_MODE da configuração.');
    }
    // Modo desconhecido: só esse problema na mensagem (no computador da escola, um erro de
    // digitação não deve pedir endereço público), e o resto fica no mais fechado.
    if (mode !== MODO_SERVIDOR) problemas = [unknownModeProblem(rawMode)];
    return deepFreeze({
        modo: MODO_SERVIDOR,
        servidor: true,
        publicUrl: address.publicUrl,
        publicHost: address.publicHost,
        listenHost: listen.listenHost,
        trustProxy: TRUST_PROXY,
        timeouts: { ...SERVER_TIMEOUTS },
        mdns: false,
        caLocal: false,
        problemas,
    });
}

// A configuração do processo, calculada uma vez (o ambiente não muda com o IClass ligado).
let cached = null;

function current() {
    if (!cached) cached = serverConfig(process.env);
    return cached;
}

// Só nos testes: relê o ambiente na próxima chamada.
function resetForTests() {
    cached = null;
}

function isServerMode() {
    return current().servidor === true;
}

// null, ou a mensagem que o boot mostra antes de sair (quem chama imprime e sai com código
// diferente de zero): modo desconhecido, endereço público faltando ou inválido, host que
// não é loopback, TEST_MODE=1 no modo servidor. platform (padrão process.platform) só
// escolhe o rodapé: no Windows, onde ficam as variáveis ali.
function bootRefusal(env = process.env, { platform = process.platform } = {}) {
    const { problemas } = serverConfig(env);
    if (!problemas.length) return null;
    const footer = platform === 'win32' ? REFUSAL_FOOTER_WINDOWS : REFUSAL_FOOTER;
    return [REFUSAL_TITLE, ...problemas.map(problema => `- ${problema}`), footer].join('\n');
}

// No modo servidor, confia nos cabeçalhos X-Forwarded-* só do loopback (o Caddy). No modo
// local, nada (sem proxy, ninguém pode mandar esses cabeçalhos por outro aparelho).
function applyToApp(app) {
    const config = current();
    if (!config.servidor || !app || typeof app.set !== 'function') return false;
    app.set('trust proxy', config.trustProxy);
    return true;
}

// Tempos do servidor HTTP no modo servidor; no local, nada. Aceita o http.Server ou o
// servidor de porta dupla de utils/dualListener.js (os tempos valem nos servidores de
// dentro, que atendem os pedidos).
function configureHttpServer(server) {
    const config = current();
    if (!config.servidor || !config.timeouts || !server) return false;
    const targets = [];
    if (server.httpServer) targets.push(server.httpServer);
    if (typeof server.httpsServer === 'function') {
        const secure = server.httpsServer();
        if (secure) targets.push(secure);
    }
    if (!targets.length) targets.push(server);
    targets.forEach(target => {
        target.keepAliveTimeout = config.timeouts.keepAliveTimeout;
        target.headersTimeout = config.timeouts.headersTimeout;
        target.requestTimeout = config.timeouts.requestTimeout;
    });
    return true;
}

// O pedido chegou cifrado? No modo servidor, req.secure do Express (com o trust proxy do
// applyToApp, vem do X-Forwarded-Proto do proxy de loopback; sem ele, ou de fora do
// loopback, é false). No modo local, a conexão TLS do próprio IClass, como sempre.
function isSecureRequest(req) {
    if (!req) return false;
    if (isServerMode()) {
        try { return req.secure === true; } catch (error) { return false; }
    }
    return !!(req.socket && req.socket.encrypted);
}

// Endereço público ('https://iclass.escola.com.br', sem barra no fim) no modo servidor;
// null no local (quem chama mantém o endereço de rede de hoje).
function publicUrl() {
    return current().publicUrl || null;
}

// 'https://host/caminho' no modo servidor; null no local. O caminho sempre fica depois da
// origem ('evil.com' vira '/evil.com'): o resultado nunca leva a outro site.
function publicUrlFor(caminho = '/') {
    const base = publicUrl();
    if (!base) return null;
    const pathText = caminho === undefined || caminho === null ? '/' : String(caminho);
    return `${base}${pathText.startsWith('/') ? pathText : `/${pathText}`}`;
}

// 'modo-servidor' (o nome na rede fica desligado) ou null.
function mdnsDisabledReason() {
    return current().mdns ? null : MDNS_DISABLED_REASON;
}

// true no modo servidor: sem a CA própria do IClass nem o https na porta dele.
function localCaDisabled() {
    return current().caLocal === false;
}

module.exports = {
    LOOPBACK_HOSTS,
    MDNS_DISABLED_REASON,
    MDNS_DISABLED_TEXT,
    SERVER_TIMEOUTS,
    applyToApp,
    bootRefusal,
    configureHttpServer,
    current,
    isSecureRequest,
    isServerMode,
    localCaDisabled,
    mdnsDisabledReason,
    publicUrl,
    publicUrlFor,
    resetForTests,
    serverConfig,
};
