// Processo filho dos testes da partida do servidor (trilha N, N1b): o servidor de verdade
// como "node backend/server.js", com o startServer sem host (o host de escuta vem do modo:
// 0.0.0.0 no local, o loopback no modo servidor). A única diferença é a conferência do
// build: o node --test não depende de web/dist, então ela é dada como em dia antes de
// carregar o servidor (como em server-main-child.js).
//
// Quando o startServer termina, a linha "@@timers [...]" diz os timers que o servidor
// registrou (serverLifecycle.registeredTimers): o teste confere que o vigia de rede de 30 s
// ('network-watch', que criaria a CA local) só existe no modo local, sem esperar 30 s.
const buildIntegrity = require('../../../backend/utils/buildIntegrity.js');
const serverLifecycle = require('../../../backend/utils/serverLifecycle.js');

buildIntegrity.verifyBuild = () => ({});

const { startServer } = require('../../../backend/server.js');

startServer({ port: Number(process.env.PORT || 0) }).then(server => {
    if (server) console.log(`@@timers ${JSON.stringify(serverLifecycle.registeredTimers())}`);
}).catch(err => {
    console.error(err);
    process.exit(1);
});
