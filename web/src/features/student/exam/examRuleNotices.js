// Regras da aplicação que a tela da prova lê no sync (onlineExamConfigs[examKey], montado
// por backend/utils/studentExamRules.js) e os textos das instruções que dependem delas.
// Separado do ExamRunner.jsx (R8: o arquivo está no teto) no C3.
import { plural } from '../../../lib/plural'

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

// Prazo da volta em texto corrido, com o plural de lib/plural.js (contrato C11 do G4; antes
// saía '1 segundos' na fala da pausa): '1 segundo', '30 segundos', '60 segundos', '2 minutos'.
export function returnWindowText(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0))
  if (value >= 120 && value % 60 === 0) return plural(value / 60, 'minuto', 'minutos')
  return plural(value, 'segundo', 'segundos')
}

// Quanto falta para voltar, na pausa: '45 s', '1 min 30 s', '2 min'.
export function secondsLeftText(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0))
  if (value < 60) return `${value} s`
  const minutes = Math.floor(value / 60)
  const rest = value % 60
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`
}

// O item das instruções sobre sair da tela da prova, em partes (a 'tela cheia' do começo
// vai em negrito na tela; focusExitNotice junta o texto). noFullscreen: o aparelho não tem
// tela cheia (iPhone), a prova abre sem ela. Sem a acomodação, o texto diz o prazo da
// aplicação para voltar sem o professor (C3 ajuste 1); com prazo 0, só o professor libera.
export function focusExitNoticeParts(rule, { noFullscreen = false } = {}) {
  const { returnSeconds, maxAutoReturns, accommodation } = normalizeFocusRule(rule)
  const lead = noFullscreen
    ? [{ text: 'Este aparelho não permite ' }, { text: 'tela cheia', strong: true }, { text: ': a prova abre sem ela e o professor é avisado.' }]
    : [{ text: 'A prova roda em ' }, { text: 'tela cheia', strong: true }, { text: '.' }]
  const where = noFullscreen ? 'da aba ou da janela' : 'da tela cheia, da aba ou da janela'
  let rest
  if (accommodation) {
    rest = noFullscreen
      ? ` Como você usa programa de apoio, sair ${where} fica registrado para o professor, mas não pausa a prova.`
      : ` Como você usa programa de apoio, sair ${where} fica registrado para o professor, mas não pausa a prova. Fora da tela cheia, as questões ficam ocultas até você voltar a ela.`
  } else if (returnSeconds > 0 && maxAutoReturns > 0) {
    rest = ` Se você sair ${where}, a prova pausa e o professor é avisado. Volte em até ${returnWindowText(returnSeconds)} e a prova continua sem esperar o professor (até ${plural(maxAutoReturns, 'vez', 'vezes')} nesta tentativa); depois do prazo, só ele libera. Vale também para a tela do celular que apaga: desbloqueie e volte dentro do prazo.`
  } else {
    rest = ` Sair ${where} é registrado e bloqueia a prova até a liberação do professor.`
  }
  return [...lead, { text: rest }]
}

export function focusExitNotice(rule, options) {
  return focusExitNoticeParts(rule, options).map((part) => part.text).join('')
}
