// Volta à prova dentro do prazo da aplicação (fase 4, C3 ajuste 1; G1-S7a com a parte da
// volta do G1-S5, decisões D8 e D12 do G1; contrato C4: UXA-04, ACS-03).
//
// O aluno sem a acomodação que sai da aba, da janela ou da tela cheia tem a prova pausada, e
// a saída vai ao servidor (tab_blur ou fullscreen_exit no log-activity), que responde
// { locked, returnSeconds, accommodation }. returnSeconds é quanto AINDA falta para voltar
// sem o professor (null quando só ele libera: prazo 0 na aplicação, passou do limite de
// voltas da tentativa, saída pelo botão Sair). Esta tela:
// - mostra na pausa quanto falta ("Volte à prova em até 45 s") e o botão "Voltar à prova",
//   que pede a tela cheia pelo gesto do aluno e manda 'exam_return';
// - manda 'exam_return' sozinha quando a página volta a ficar visível, com foco e em tela
//   cheia (ou num aparelho sem tela cheia), sem o aluno tocar em nada;
// - a volta só sai depois que o registro da saída voltou do servidor (encadeado), para não
//   chegar antes dela. Quem decide é o servidor (mesma sessão, dentro do prazo, limite de
//   voltas; utils/examFocusRules.js), que grava 'focus_return' para o Monitor. Destravada,
//   a sincronização devolve as questões (onUnlocked);
// - passado o prazo, ou quando o servidor diz que só o professor libera, a pausa diz isso e
//   a tela para de tentar.
// Pausa que chega pela sincronização (a página foi recarregada com a prova travada): sem a
// resposta da saída, o botão aparece só se o motivo gravado é uma saída da aba, da janela ou
// da tela cheia e a aplicação tem prazo; o servidor continua decidindo.
// Fica para a tela nova da prova (AG20): Esc com keyboard.lock ou viaEscape, wake lock e
// as teclas de ampliação fora de "suspeito".
import { useCallback, useEffect, useRef, useState } from 'react'
import { fullscreenElement } from './examUtils'
import { normalizeFocusRule } from './examRuleNotices'

// Textos da saída que a tela da prova manda no log-activity (o servidor grava o texto como
// motivo da trava). A pausa que chega pela sincronização usa a lista para saber se a trava
// pode voltar sem o professor.
export const FOCUS_EXIT_DETAILS = Object.freeze({
  blur: 'Janela perdeu o foco',
  hidden: 'Aba oculta',
  fullscreen: 'Saiu do modo tela cheia da prova',
})
export const FOCUS_RETURN_DETAILS = 'Voltou à tela da prova'
const SESSION_REPLACED = 'session_replaced'
// Situações em que a tela ainda tenta voltar (sozinha ou pelo botão).
export const RETURNABLE_STATUSES = Object.freeze(['pending', 'returnable', 'unknown'])
const IDLE = Object.freeze({ status: 'idle', deadlineAt: null, busy: false })

export function returnableLockReason(reason) {
  return Object.values(FOCUS_EXIT_DETAILS).includes(String(reason || ''))
}

// Situação da volta pela resposta do log-activity (da saída ou da volta). now: hora local em
// que a resposta chegou (o prazo é contado daqui, sem depender do relógio do servidor).
// - 'unlocked': a tentativa não está travada (destravou ou nem travou);
// - 'returnable': travada, com deadlineAt para voltar sem o professor;
// - 'teacher': travada, só o professor libera;
// - 'unknown': sem resposta (rede, servidor de antes): o botão tenta e o servidor decide.
export function focusReturnStatus(response, now = Date.now()) {
  if (!response || typeof response !== 'object' || typeof response.locked !== 'boolean') return { kind: 'unknown', deadlineAt: null }
  if (response.locked === false) return { kind: 'unlocked', deadlineAt: null }
  const seconds = Number(response.returnSeconds)
  if (Number.isFinite(seconds) && seconds > 0) return { kind: 'returnable', deadlineAt: now + seconds * 1000 }
  return { kind: 'teacher', deadlineAt: null }
}

// A volta pode sair agora? Página visível, com foco e em tela cheia (ou aparelho sem ela).
export function canSendFocusReturn({ doc = typeof document === 'undefined' ? null : document, noFullscreen = false } = {}) {
  if (!doc) return false
  if (doc.visibilityState && doc.visibilityState !== 'visible') return false
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return false
  return noFullscreen || !!fullscreenElement(doc)
}

// Segundos que faltam até o prazo (arredondado para cima, nunca negativo; null sem prazo).
export function secondsUntil(deadlineAt, now = Date.now()) {
  if (!Number.isFinite(deadlineAt)) return null
  return Math.max(0, Math.ceil((deadlineAt - now) / 1000))
}

// Situação que a pausa mostra: a guardada pela tela, completada pelo que a sincronização
// diz (motivo da trava) e pelo relógio (prazo vencido vira 'expired').
export function effectiveFocusReturnStatus({ phase, lockReason, rule, state, secondsLeft }) {
  if (phase !== 'paused') return 'idle'
  if (lockReason === SESSION_REPLACED) return 'teacher'
  const status = state?.status || 'idle'
  if (status === 'idle') {
    const { returnSeconds, maxAutoReturns } = normalizeFocusRule(rule)
    return returnableLockReason(lockReason) && returnSeconds > 0 && maxAutoReturns > 0 ? 'unknown' : 'teacher'
  }
  if (status === 'returnable' && secondsLeft === 0) return 'expired'
  return status
}

// phase e lockReason: os da tela da prova; focusRule: cfg.focusRule do sync; logActivity
// (eventType, details): manda ao log-activity e devolve a promessa; enterFullscreen: pede a
// tela cheia e diz se ficou; onUnlocked: a tentativa destravou (a tela sincroniza).
// Devolve { status, secondsLeft, busy, fullscreenFailed, noteExit(promessa), returnNow() }.
export function useExamFocusReturn({ phase, lockReason, focusRule, noFullscreen, logActivity, enterFullscreen, onUnlocked }) {
  const [state, setState] = useState(IDLE)
  const [fullscreenFailed, setFullscreenFailed] = useState(false)
  const [, setTick] = useState(0)
  const seqRef = useRef(0) // muda a cada saída e a cada fim da pausa: resposta velha não vale
  const exitRef = useRef(null) // promessa do registro da última saída
  const inFlightRef = useRef(null) // volta a caminho
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const propsRef = useRef(null)
  propsRef.current = { noFullscreen, logActivity, enterFullscreen, onUnlocked }

  // Fora da pausa (destravou, professor liberou, entrega): a próxima saída começa do zero.
  useEffect(() => {
    if (phase === 'paused') return
    seqRef.current += 1
    exitRef.current = null
    setState((current) => (current === IDLE ? current : IDLE))
    setFullscreenFailed(false)
  }, [phase])

  // Saída registrada (chamar antes de pausar a tela, com a promessa do log-activity).
  const noteExit = useCallback((promise) => {
    const seq = ++seqRef.current
    const tracked = Promise.resolve(promise).catch(() => null)
    exitRef.current = tracked
    setState({ status: 'pending', deadlineAt: null, busy: false })
    tracked.then((response) => {
      if (seq !== seqRef.current) return
      const next = focusReturnStatus(response)
      setState({ status: next.kind, deadlineAt: next.deadlineAt, busy: false })
      if (next.kind === 'unlocked') propsRef.current.onUnlocked?.()
    })
  }, [])

  // Manda 'exam_return' (uma por vez), depois do registro da saída.
  const sendReturn = useCallback(() => {
    if (inFlightRef.current) return inFlightRef.current
    const run = (async () => {
      // Espera o registro da última saída (outra saída no meio da espera: espera também).
      for (let exit = null; exitRef.current && exit !== exitRef.current;) {
        exit = exitRef.current
        await exit
      }
      const seq = seqRef.current
      if (phaseRef.current !== 'paused' || !canSendFocusReturn({ noFullscreen: propsRef.current.noFullscreen })) return
      setState((current) => ({ ...current, busy: true }))
      const response = await Promise.resolve(propsRef.current.logActivity?.('exam_return', FOCUS_RETURN_DETAILS)).catch(() => null)
      if (seq !== seqRef.current) return
      const next = focusReturnStatus(response)
      if (next.kind === 'unknown') {
        setState((current) => ({ ...current, status: current.status === 'pending' || current.status === 'idle' ? 'unknown' : current.status, busy: false }))
        return
      }
      setState({ status: next.kind, deadlineAt: next.deadlineAt, busy: false })
      if (next.kind === 'unlocked') propsRef.current.onUnlocked?.()
    })()
    inFlightRef.current = run.finally(() => { inFlightRef.current = null })
    return inFlightRef.current
  }, [])

  // "Voltar à prova": tela cheia pelo gesto do aluno (antes de qualquer espera) e a volta.
  const returnNow = useCallback(async () => {
    setFullscreenFailed(false)
    const { noFullscreen: withoutFullscreen, enterFullscreen: enter } = propsRef.current
    if (!withoutFullscreen && !fullscreenElement()) {
      const ok = await enter?.()
      if (!ok) {
        setFullscreenFailed(true)
        return
      }
    }
    await sendReturn()
  }, [sendReturn])

  const secondsLeft = state.status === 'returnable' ? secondsUntil(state.deadlineAt) : null
  const status = effectiveFocusReturnStatus({ phase, lockReason, rule: focusRule, state, secondsLeft })

  // Contagem do prazo na tela (uma vez por segundo, só com prazo correndo).
  useEffect(() => {
    if (status !== 'returnable') return undefined
    const id = setInterval(() => setTick((value) => value + 1), 1000)
    return () => clearInterval(id)
  }, [status])

  // Volta sozinha: a página voltou a ficar visível, com foco e em tela cheia.
  useEffect(() => {
    if (!RETURNABLE_STATUSES.includes(status)) return undefined
    const tryReturn = () => {
      if (canSendFocusReturn({ noFullscreen: propsRef.current.noFullscreen })) sendReturn()
    }
    tryReturn()
    window.addEventListener('focus', tryReturn)
    document.addEventListener('visibilitychange', tryReturn)
    document.addEventListener('fullscreenchange', tryReturn)
    document.addEventListener('webkitfullscreenchange', tryReturn)
    return () => {
      window.removeEventListener('focus', tryReturn)
      document.removeEventListener('visibilitychange', tryReturn)
      document.removeEventListener('fullscreenchange', tryReturn)
      document.removeEventListener('webkitfullscreenchange', tryReturn)
    }
  }, [status, sendReturn])

  return { status, secondsLeft, busy: state.busy, fullscreenFailed, noteExit, returnNow }
}
