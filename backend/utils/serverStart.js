// ---------------------------------------------------------------------------
// Partida do servidor: abrir a porta conforme o modo (trilha N, N1b).
//
// Extraído de dentro do startServer do server.js (escuta, TLS e nome na rede), para o
// modo servidor (utils/serverMode.js) entrar sem o server.js crescer. O startServer
// continua dono da ordem do boot; daqui ele só chama:
// - refuseBadServerMode(): modo servidor mal configurado (serverMode.bootRefusal: modo
//   desconhecido, ICLASS_URL_PUBLICA faltando ou inválida, ICLASS_HOST fora do loopback,
//   TEST_MODE=1) não abre a porta. A mensagem vai para o console (no servidor, o registro
//   do systemd) e o processo sai com 2, o código de configuração: o supervisor não tenta
//   de novo e a unidade iclass.service também não (RestartPreventExitStatus=2).
// - listenHost(pedido): onde escutar. No modo local, o pedido (os testes passam
//   '127.0.0.1'), senão ICLASS_HOST, senão 0.0.0.0, como sempre. No modo servidor, sempre o
//   loopback da configuração (127.0.0.1 ou ::1), mesmo que quem chama peça outro: sem TLS
//   próprio, o IClass nunca fica aberto para a internet; quem atende é o Caddy.
// - createListener(handler, { port }): no modo local, a porta dupla http e https (H6c,
//   utils/dualListener.js) com a CA do IClass em DATA_DIR/tls (falhou: só http, com o
//   motivo no console). No modo servidor, um http.Server simples: o https é do Caddy (com
//   o certificado público), então nem a CA local nem a pasta tls são criadas. Nos dois, os
//   tempos do serverMode.configureHttpServer (no local ele não muda nada).
// - listenWithRetry(server, port, host): abre a porta; logo depois de um reinício
//   (supervisor ou o Reiniciar sem supervisor), tenta mais 5 vezes, 1 s entre elas, com a
//   porta ocupada pelo processo anterior.
// - nameServiceOptions(env): o que o mdns.service.start recebe do ambiente (disabledBy,
//   porta e o destino de teste). No modo servidor o nome na rede (iclass.local) fica
//   desligado com o motivo 'modo-servidor' (serverMode.mdnsDisabledReason), mesmo com
//   ICLASS_MDNS=1: os alunos entram pelo endereço público.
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

// Tentativas a mais do listen com a porta ocupada, quando este processo nasceu de um
// reinício: o processo anterior pode levar um instante para liberar a porta.
const RELAUNCH_LISTEN_RETRIES = 5;
const RELAUNCH_LISTEN_RETRY_MS = 1000;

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

// { server, tls }: tls é o material da CA e do certificado do servidor (null no modo
// servidor ou quando a pasta de dados não deixou gravar).
function createListener(handler, { port, log = console.warn } = {}) {
    if (serverMode.localCaDisabled()) {
        const server = http.createServer(handler);
        serverMode.configureHttpServer(server);
        return { server, tls: null };
    }
    // Conexão segura (H6c): a CA e o certificado do servidor (DATA_DIR/tls) antes de abrir
    // a porta, para o https valer desde o "iniciando". Falhou? Sobe só em http, com o
    // motivo no console e em Sistema → Rede: o servidor nunca deixa de subir por causa do
    // https. keepLocalNames: o nome na rede da execução anterior (A21c) fica no certificado
    // até o mDNS dizer qual nome está em uso, sem refazer o certificado a cada boot.
    const tls = secureConnection.prepare({ addresses: networkAddresses({ port: Number(port) }).addresses, keepLocalNames: true });
    if (!tls) log(`⚠️ ${secureConnection.unavailableText()} O IClass segue só em http.`);
    // http e https na mesma porta, com o mesmo handler trocável (utils/dualListener.js).
    const server = createDualServer(handler, { tls });
    serverMode.configureHttpServer(server);
    return { server, tls };
}

function listenOnce(server, port, host) {
    return new Promise((resolve, reject) => {
        const onError = err => {
            server.off('listening', onListening);
            reject(err);
        };
        const onListening = () => {
            server.off('error', onError);
            resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
    });
}

async function listenWithRetry(server, port, host, { retryMs = RELAUNCH_LISTEN_RETRY_MS } = {}) {
    const retries = serverLifecycle.supervisorInfo().relaunched ? RELAUNCH_LISTEN_RETRIES : 0;
    for (let attempt = 0; ; attempt += 1) {
        try {
            await listenOnce(server, port, host);
            return;
        } catch (err) {
            if (!err || err.code !== 'EADDRINUSE' || attempt >= retries) throw err;
            await new Promise(resolve => setTimeout(resolve, retryMs));
        }
    }
}

// Nome na rede (A21c): TEST_MODE, ICLASS_MDNS=0 e o `node --test` desligam e ICLASS_MDNS=1
// liga (regras em mdns.disabledByEnvironment); o modo servidor desliga antes de tudo. A
// porta UDP é a 5353 (ICLASS_MDNS_PORT troca, para testes e conferência ao vivo). Só com
// TEST_MODE=1: ICLASS_TEST_MDNS_SINK=host:porta manda os pacotes do anúncio para esse
// endereço em vez do grupo multicast (sem entrar no grupo), para o teste do servidor de
// verdade ouvir a sondagem, o anúncio e a despedida sem depender da rede.
function nameServiceOptions(env = process.env) {
    const raw = env.ICLASS_MDNS_PORT;
    const value = Number(raw);
    const port = raw !== undefined && raw !== '' && Number.isInteger(value) && value >= 0 && value <= 65535 ? value : mdns.MDNS_PORT;
    const sink = env.TEST_MODE === '1' ? /^([0-9.]+):(\d+)$/.exec(String(env.ICLASS_TEST_MDNS_SINK || '')) : null;
    return {
        disabledBy: serverMode.mdnsDisabledReason() || mdns.disabledByEnvironment(env),
        port,
        ...(sink ? { joinMulticast: false, multicastAddress: sink[1], multicastPort: Number(sink[2]) } : {}),
    };
}

function watchesLocalNetwork() {
    return !serverMode.isServerMode();
}

module.exports = {
    RELAUNCH_LISTEN_RETRIES,
    createListener,
    listenHost,
    listenOnce,
    listenWithRetry,
    nameServiceOptions,
    refuseBadServerMode,
    watchesLocalNetwork,
};
