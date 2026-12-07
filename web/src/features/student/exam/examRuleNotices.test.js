import { describe, expect, it } from 'vitest'
import { DEFAULT_FOCUS_RULE, focusExitNotice, focusExitPauses, normalizeFocusRule, sessionPolicyNotice } from './examRuleNotices'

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

  it('texto das instruções para os quatro casos (tela cheia ou não, com ou sem acomodação)', () => {
    expect(focusExitNotice(undefined)).toBe('A prova roda em tela cheia. Sair da tela cheia, da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.')
    expect(focusExitNotice({ returnSeconds: 30 }, { noFullscreen: true })).toBe('Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado. Sair da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.')
    expect(focusExitNotice({ accommodation: true })).toBe('A prova roda em tela cheia. Como você usa programa de apoio, sair da tela cheia, da aba ou da janela fica registrado para o professor, mas não pausa a prova. Fora da tela cheia, as questões ficam ocultas até você voltar a ela.')
    expect(focusExitNotice({ accommodation: true }, { noFullscreen: true })).toBe('Este aparelho não permite tela cheia: a prova abre sem ela e o professor é avisado. Como você usa programa de apoio, sair da aba ou da janela fica registrado para o professor, mas não pausa a prova.')
  })

  it('o texto do outro aparelho continua o mesmo depois de sair do ExamRunner', () => {
    expect(sessionPolicyNotice('avisar')).toContain('Se a sua conta entrar em outro aparelho, o professor é avisado.')
    expect(sessionPolicyNotice(undefined)).toContain('a prova é pausada até a liberação do professor')
    expect(sessionPolicyNotice('travar')).toContain('Trocar de rede (do Wi-Fi para os dados do celular, por exemplo) só fica registrado e não pausa a prova.')
  })
})
