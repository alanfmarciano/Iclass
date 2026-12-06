// Processo filho da varredura de acessibilidade (test/e2e/acessibilidade-telas.spec.js): o
// servidor de demonstração de verdade (o mesmo filho dos testes de servidor e do
// primeiro-uso.spec.js, test/backend/fixtures/server-main-child.js), com o relógio deslocado
// para um instante fixo. Assim a semente (que grava tudo em relação a "hoje"), o Dashboard
// (aula em curso, alunos em risco pelo último acesso e pela frequência), a Chamada e os prazos
// são sempre os mesmos, em qualquer dia e hora em que a varredura rode, e a dívida conta os
// nós sem depender do relógio.
//   ICLASS_RELOGIO_DESLOCAMENTO_MS  quanto somar ao relógio do sistema (o spec calcula a partir
//                                   do instante fixo e desloca o relógio do navegador igual).
// O tempo continua andando (só o ponto de partida muda): temporizadores, sessões e o
// cronômetro da prova funcionam como sempre.
const deslocamento = Number(process.env.ICLASS_RELOGIO_DESLOCAMENTO_MS) || 0;

if (deslocamento) {
    const DataReal = Date;
    const agora = () => DataReal.now() + deslocamento;
    // Proxy em vez de subclasse: Date() chamado sem new continua devolvendo o texto da data,
    // e instanceof Date, Date.UTC e Date.parse ficam como estão.
    global.Date = new Proxy(DataReal, {
        construct(alvo, argumentos, novoAlvo) {
            return Reflect.construct(alvo, argumentos.length ? argumentos : [agora()], novoAlvo);
        },
        apply() {
            return new DataReal(agora()).toString();
        },
        get(alvo, propriedade, recebedor) {
            if (propriedade === 'now') return agora;
            return Reflect.get(alvo, propriedade, recebedor);
        },
    });
}

require('../../backend/fixtures/server-main-child.js');
