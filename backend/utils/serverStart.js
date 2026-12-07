// ---------------------------------------------------------------------------
// Partida do servidor: abrir a porta conforme o modo (trilha N, N1b).
//
// Extraído de dentro do startServer do server.js (escuta, TLS e nome na rede), para o
// modo servidor (utils/serverMode.js) entrar sem o server.js crescer. O startServer
// continua dono da ordem do boot, e o que fica fora dele no server.js (listenWithRetry,
// startNameService, o vigia de rede) não muda; daqui ele só chama:
// - refuseBadServerMode(): modo servidor mal configurado (serverMode.bootRefusal: modo
//   desconhecido, ICLASS_URL_PUBLICA faltando ou inválida, ICLASS_HOST fora do loopback,
//   TEST_MODE=1) não abre a porta. A mensagem vai para o console (no servidor, o registro
//   do systemd) e o processo sai com 2, o código de configuração: o supervisor não tenta
//   de novo e a unidade iclass.service também não (RestartPreventExitStatus=2).
// - listenHost(pedido): onde escutar. No modo local, o pedido (os testes passam
//   '127.0.0.1'), senão ICLASS_HOST, senão 0.0.0.0, como sempre. No modo servidor, sempre o
//   loopback da configuração (127.0.0.1 ou ::1), mesmo que quem chama peça outro: sem TLS
//   próprio, o IClass nunca fica aberto para a internet; quem atende é o Caddy.
// - createListener(handler, { port, onTls }): no modo local, a porta dupla http e https
//   (H6c, utils/dualListener.js) com a CA do IClass em DATA_DIR/tls (falhou: só http, com o
//   motivo no console); onTls recebe o material (o startServer avisa a CA refeita). No modo
//   servidor, um http.Server simples: o https é do Caddy (com o certificado público), então
//   nem a CA local nem a pasta tls são criadas. Nos dois, os tempos do
//   serverMode.configureHttpServer (no local ele não muda nada). Devolve o servidor.
// - startNameService(localStart): o nome na rede (A21c). No modo local, o startNameService
//   do server.js (localStart), com as regras de sempre. No modo servidor o responder mDNS
//   nem abre a porta UDP, mesmo com ICLASS_MDNS=1: o serviço fica 'desligado' com o motivo
//   'modo-servidor' (serverMode.mdnsDisabledReason), que Sistema → Rede mostra; os alunos
//   entram pelo endereço público.
// - watchesLocalNetwork(): o vigia de rede de 30 s (IP novo, certificado refeito, mDNS)
//   só existe no modo local; no servidor ele criaria a CA local a cada volta.
// ---------------------------------------------------------------------------
const http = require('http');
const mdns = require('./mdnsResponder.js');
const secureConnection = require('./secureConnection.js');
const serverLifecycle = require('./serverLifecycle.js');
const serverMode = require('./serverMode.js');
const { createDualServer } = require('./dualListener.js');
const { networkAddresses } = require('./networkAddresses.js');

// true quando recusou (depois de chamar exit, que no processo de verdade não volta).
// log e exit trocáveis nos testes.
function refuseBadServerMode({ env = process.env, log = console.error, exit = process.exit } = {}) {
    const message = serverMode.bootRefusal(env);
    if (!message) return false;
    log(`⛔ ${message}`);
    exit(serverLifecycle.EXIT_CODES.CONFIG);
    return true;
}

function listenHost(requested) {
    const config = serverMode.current();
    if (config.servidor) return config.listenHost;
    return requested || config.listenHost;
}

function createListener(handler, { port, onTls = () => {}, log = console.warn } = {}) {
    if (serverMode.localCaDisabled()) {
        const server = http.createServer(handler);
        serverMode.configureHttpServer(server);
        return server;
    }
    // Conexão segura (H6c): a CA e o certificado do servidor (DATA_DIR/tls) antes de abrir
    // a porta, para o https valer desde o "iniciando". Falhou? Sobe só em http, com o
    // motivo no console e em Sistema → Rede: o servidor nunca deixa de subir por causa do
    // https. keepLocalNames: o nome na rede da execução anterior (A21c) fica no certificado
    // até o mDNS dizer qual nome está em uso, sem refazer o certificado a cada boot.
    const tls = secureConnection.prepare({ addresses: networkAddresses({ port: Number(port) }).addresses, keepLocalNames: true });
    if (!tls) log(`⚠️ ${secureConnection.unavailableText()} O IClass segue só em http.`);
    onTls(tls);
    // http e https na mesma porta, com o mesmo handler trocável (utils/dualListener.js).
    const server = createDualServer(handler, { tls });
    serverMode.configureHttpServer(server);
    return server;
}

// service e network trocáveis nos testes. O nome configurado em Sistema → Rede continua no
// estado (o 'configurado' da tela), só o anúncio não liga.
function startNameService(localStart, { service = mdns.service, network = () => require('./settings.js').networkSettings() } = {}) {
    const reason = serverMode.mdnsDisabledReason();
    if (!reason) return localStart();
    const current = network();
    return service.start({ hostname: current.hostname, enabled: current.mdns, disabledBy: reason });
}

function watchesLocalNetwork() {
    return !serverMode.isServerMode();
}

module.exports = {
    createListener,
    listenHost,
    refuseBadServerMode,
    startNameService,
    watchesLocalNetwork,
};
