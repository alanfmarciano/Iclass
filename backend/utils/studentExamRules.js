// Regras da aplicação que a prova do aluno lê antes de começar (o sync manda em
// onlineExamConfigs[examKey]): as instruções dizem o que acontece, e a tela da prova age
// de acordo desde a primeira saída, sem esperar a resposta do servidor.
// - focusRule (fase 4, C3; contrato C4 do G1): { returnSeconds, maxAutoReturns,
//   accommodation }, a mesma regra que o servidor aplica no log-activity
//   (utils/examFocusRules.js, focusRuleFor). Vai também na prova sem aplicação (o padrão).
// - sessionPolicy (P3-S13, D28): outro aparelho no meio da prova trava ('travar', o
//   padrão) ou só avisa o professor ('avisar'). Só com aplicação, como antes.
// E o estado da tentativa como vai para o aluno (studentAttemptState, sync e início).
const { currentFocusExit, focusReturnSecondsLeft, focusRuleFor, sessionFingerprint } = require('./examFocusRules.js');
const { applicationSessionPolicy } = require('./examSessionIntegrity.js');
const { stateWithoutSecrets } = require('./examLocalCopy.js');
const { answerIdScope, stateForStudent } = require('./examAnswerIds.js');

function studentExamRules(application, student) {
    return {
        focusRule: focusRuleFor(application || null, student || null),
        ...(application ? { sessionPolicy: applicationSessionPolicy(application) } : {}),
    };
}

// Quanto falta para esta sessão voltar à prova sem o professor (segundos), ou null quando só
// ele libera: prazo vencido, prazo 0, passou do limite de voltas, saída pelo botão, trava
// do outro aparelho, trava de antes desta versão (sem o marcador) ou outra sessão (a volta
// dela seria recusada: focusReturnDecision confere a mesma sessão).
function focusReturnSecondsLeftFor(state, { sessionToken = null, application = null, now = Date.now() } = {}) {
    const exit = currentFocusExit(state);
    if (!exit || !exit.session || exit.session !== sessionFingerprint(sessionToken)) return null;
    return focusReturnSecondsLeft(state, { now, outages: application?.outages });
}

// Estado da tentativa como vai para o aluno: sem os segredos (chave da cópia local,
// marcadores de volta com a impressão da sessão), com as respostas nos identificadores
// opacos (AVA-05) e, com a tentativa travada, focusReturnSecondsLeft (C3 ajuste 2): a pausa
// que chega pela sincronização (página recarregada, trava de antes da atualização) mostra o
// prazo que o servidor aceita, sem prometer a volta que ele vai recusar.
function studentAttemptState(rawState, { application = null, onlineConfig = null, examKey = '', sessionToken = null, now = Date.now() } = {}) {
    const state = stateForStudent(stateWithoutSecrets(rawState), answerIdScope({ application, onlineConfig, examKey }));
    if (state && typeof state === 'object' && state.focusLocked === true) {
        state.focusReturnSecondsLeft = focusReturnSecondsLeftFor(rawState, { sessionToken, application, now });
    }
    return state;
}

module.exports = { focusReturnSecondsLeftFor, studentAttemptState, studentExamRules };
