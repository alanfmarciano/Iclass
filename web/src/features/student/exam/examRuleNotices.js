// Regras da aplicação que a tela da prova lê no sync (onlineExamConfigs[examKey], montado
// por backend/utils/studentExamRules.js) e os textos das instruções que dependem delas.
// Separado do ExamRunner.jsx (R8: o arquivo está no teto) no C3.

// O que as instruções dizem do aparelho e da rede (P3-S13, D28): o IP e o aparelho de cada
// entrada na conta ficam registrados; entrar em outro aparelho trava a prova ('travar', o
// padrão) ou só avisa o professor ('avisar'); trocar de rede nunca trava.
export function sessionPolicyNotice(policy) {
  const base = 'O endereço de rede (IP) e o aparelho de cada entrada na sua conta durante a prova ficam registrados para o professor.'
  const other = policy === 'avisar'
    ? 'Se a sua conta entrar em outro aparelho, o professor é avisado.'
    : 'Se a sua conta entrar em outro aparelho (ou se você sair da conta e entrar de novo), a prova é pausada até a liberação do professor.'
  return `${base} ${other} Trocar de rede (do Wi-Fi para os dados do celular, por exemplo) só fica registrado e não pausa a prova.`
}

// Regra de foco (C3, contrato C4 do G1; backend/utils/examFocusRules.js focusRuleFor):
// returnSeconds é o prazo da aplicação (0, 30, 60 ou 120 s), maxAutoReturns o limite de
// voltas sozinhas por tentativa e accommodation diz se o aluno usa programa de apoio (a
// saída da aba, da janela ou da tela cheia só fica registrada, sem pausar). Servidor sem
// o campo (versão anterior) ou valor estranho: vale o padrão do servidor.
export const FOCUS_RETURN_SECONDS = [0, 30, 60, 120]
export const DEFAULT_FOCUS_RULE = Object.freeze({ returnSeconds: 60, maxAutoReturns: 3, accommodation: false })

export function normalizeFocusRule(raw) {
  const rule = raw && typeof raw === 'object' ? raw : {}
  const seconds = Number(rule.returnSeconds)
  const maxAutoReturns = Number(rule.maxAutoReturns)
  return {
    returnSeconds: FOCUS_RETURN_SECONDS.includes(seconds) ? seconds : DEFAULT_FOCUS_RULE.returnSeconds,
    maxAutoReturns: Number.isInteger(maxAutoReturns) && maxAutoReturns >= 0 ? maxAutoReturns : DEFAULT_FOCUS_RULE.maxAutoReturns,
    accommodation: rule.accommodation === true,
  }
}

// A saída da tela pausa a prova nesta tela? Com a acomodação, não: fica só registrada.
export function focusExitPauses(rule) {
  return normalizeFocusRule(rule).accommodation !== true
}

// O item das instruções sobre sair da tela da prova. noFullscreen: o aparelho não tem
// tela cheia (iPhone), a prova abre sem ela.
export function focusExitNotice(rule, { noFullscreen = false } = {}) {
  const { accommodation } = normalizeFocusRule(rule)
  const lead = noFullscreen
    ? 'Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado.'
    : 'A prova roda em tela cheia.'
  if (accommodation) {
    return noFullscreen
      ? `${lead} Como você usa programa de apoio, sair da aba ou da janela fica registrado para o professor, mas não pausa a prova.`
      : `${lead} Como você usa programa de apoio, sair da tela cheia, da aba ou da janela fica registrado para o professor, mas não pausa a prova. Fora da tela cheia, as questões ficam ocultas até você voltar a ela.`
  }
  return noFullscreen
    ? `${lead} Sair da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.`
    : `${lead} Sair da tela cheia, da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.`
}
