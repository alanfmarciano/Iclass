// Regras da aplicação que a prova do aluno lê antes de começar (o sync manda em
// onlineExamConfigs[examKey]): as instruções dizem o que acontece, e a tela da prova age
// de acordo desde a primeira saída, sem esperar a resposta do servidor.
// - focusRule (fase 4, C3; contrato C4 do G1): { returnSeconds, maxAutoReturns,
//   accommodation }, a mesma regra que o servidor aplica no log-activity
//   (utils/examFocusRules.js, focusRuleFor). Vai também na prova sem aplicação (o padrão).
// - sessionPolicy (P3-S13, D28): outro aparelho no meio da prova trava ('travar', o
//   padrão) ou só avisa o professor ('avisar'). Só com aplicação, como antes.
const { focusRuleFor } = require('./examFocusRules.js');
const { applicationSessionPolicy } = require('./examSessionIntegrity.js');

function studentExamRules(application, student) {
    return {
        focusRule: focusRuleFor(application || null, student || null),
        ...(application ? { sessionPolicy: applicationSessionPolicy(application) } : {}),
    };
}

module.exports = { studentExamRules };
