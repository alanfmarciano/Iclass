import { describe, expect, it } from 'vitest'
import { DEFAULT_FOCUS_RULE, focusExitNotice, focusExitNoticeParts, focusExitPauses, normalizeFocusRule, returnWindowText, secondsLeftText, sessionPolicyNotice } from './examRuleNotices'

// Regras da aplicação que a tela da prova lê no sync (C3): a regra de foco normalizada
// (contrato C4 do G1, padrão do servidor quando falta) e os textos das instruções.
describe('[UC-FOCO-019] examRuleNotices: regra de foco e textos das instruções', () => {
  it('normaliza a regra do servidor e cai no padrão (60 s, 3 voltas, sem acomodação) quando falta ou vem estranha', () => {
    expect(normalizeFocusRule({ returnSeconds: 30, maxAutoReturns: 3, accommodation: true })).toEqual({ returnSeconds: 30, maxAutoReturns: 3, accommodation: true })
    expect(normalizeFocusRule({ returnSeconds: 0, maxAutoReturns: 0, accommodation: false })).toEqual({ returnSeconds: 0, maxAutoReturns: 0, accommodation: false })
    expect(normalizeFocusRule({ returnSeconds: 120 })).toEqual({ returnSeconds: 120, maxAutoReturns: 3, accommodation: false })
    for (const raw of [undefined, null, 'x', 42, {}, { returnSeconds: 45 }, { returnSeconds: -1 }, { returnSeconds: 'abc' }]) {
      expect(normalizeFocusRule(raw)).toEqual({ ...DEFAULT_FOCUS_RULE })
    }
    expect(normalizeFocusRule({ returnSeconds: '30', maxAutoReturns: 2.5, accommodation: 'true' })).toEqual({ returnSeconds: 30, maxAutoReturns: 3, accommodation: false })
  })

  it('a saída pausa a prova, menos com a acomodação', () => {
    expect(focusExitPauses(undefined)).toBe(true)
    expect(focusExitPauses({ returnSeconds: 0, accommodation: false })).toBe(true)
    expect(focusExitPauses({ returnSeconds: 60, accommodation: true })).toBe(false)
  })

  it('texto das instruções: sem acomodação diz o prazo da aplicação; com prazo 0, só o professor libera; com acomodação, só registra', () => {
    // Servidor sem o campo vale o padrão do servidor (60 s), como a aplicação antiga (C3 ajuste 1).
    expect(focusExitNotice(undefined)).toBe('A prova roda em tela cheia. Se você sair da tela cheia, da aba ou da janela, a prova pausa e o professor é avisado. Volte em até 60 segundos e a prova continua sem esperar o professor (até 3 vezes nesta tentativa); depois do prazo, só ele libera. Vale também para a tela do celular que apaga: desbloqueie e volte dentro do prazo.')
    expect(focusExitNotice({ returnSeconds: 120 })).toContain('Volte em até 2 minutos e a prova continua sem esperar o professor (até 3 vezes nesta tentativa)')
    expect(focusExitNotice({ returnSeconds: 30, maxAutoReturns: 1 }, { noFullscreen: true })).toBe('Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado. Se você sair da aba ou da janela, a prova pausa e o professor é avisado. Volte em até 30 segundos e a prova continua sem esperar o professor (até 1 vez nesta tentativa); depois do prazo, só ele libera. Vale também para a tela do celular que apaga: desbloqueie e volte dentro do prazo.')
    expect(focusExitNotice({ returnSeconds: 0 })).toBe('A prova roda em tela cheia. Sair da tela cheia, da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.')
    expect(focusExitNotice({ returnSeconds: 60, maxAutoReturns: 0 }, { noFullscreen: true })).toBe('Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado. Sair da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.')
    expect(focusExitNotice({ accommodation: true })).toBe('A prova roda em tela cheia. Como você usa programa de apoio, sair da tela cheia, da aba ou da janela fica registrado para o professor, mas não pausa a prova. Fora da tela cheia, as questões ficam ocultas até você voltar a ela.')
    expect(focusExitNotice({ accommodation: true }, { noFullscreen: true })).toBe('Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado. Como você usa programa de apoio, sair da aba ou da janela fica registrado para o professor, mas não pausa a prova.')
    for (const text of [focusExitNotice({ accommodation: true }), focusExitNotice({ returnSeconds: 0 }), focusExitNotice({ returnSeconds: 120 })]) {
      expect(text).not.toMatch(/Wi-Fi|rede da escola/)
    }
  })

  it('"tela cheia" do começo vem marcada para o negrito das instruções', () => {
    for (const noFullscreen of [false, true]) {
      const parts = focusExitNoticeParts({ returnSeconds: 60 }, { noFullscreen })
      expect(parts.filter((part) => part.strong)).toEqual([{ text: 'tela cheia', strong: true }])
      expect(parts.map((part) => part.text).join('')).toBe(focusExitNotice({ returnSeconds: 60 }, { noFullscreen }))
    }
  })

  it('prazo em texto corrido e quanto falta na pausa', () => {
    expect(returnWindowText(30)).toBe('30 segundos')
    expect(returnWindowText(60)).toBe('60 segundos')
    expect(returnWindowText(120)).toBe('2 minutos')
    expect(returnWindowText(45)).toBe('45 segundos')
    // Plural pelo lib/plural.js (C3 ajuste 2; antes '1 segundos').
    expect(returnWindowText(1)).toBe('1 segundo')
    expect(returnWindowText(240)).toBe('4 minutos')
    expect(returnWindowText(undefined)).toBe('0 segundos')
    expect(secondsLeftText(45)).toBe('45 s')
    expect(secondsLeftText(60)).toBe('1 min')
    expect(secondsLeftText(90)).toBe('1 min 30 s')
    expect(secondsLeftText(120)).toBe('2 min')
    expect(secondsLeftText(-3)).toBe('0 s')
    expect(secondsLeftText(undefined)).toBe('0 s')
  })

  it('o texto do outro aparelho continua o mesmo depois de sair do ExamRunner', () => {
    expect(sessionPolicyNotice('avisar')).toContain('Se a sua conta entrar em outro aparelho, o professor é avisado.')
    expect(sessionPolicyNotice(undefined)).toContain('a prova é pausada até a liberação do professor')
    expect(sessionPolicyNotice('travar')).toContain('Trocar de rede (do Wi-Fi para os dados do celular, por exemplo) só fica registrado e não pausa a prova.')
  })
})
