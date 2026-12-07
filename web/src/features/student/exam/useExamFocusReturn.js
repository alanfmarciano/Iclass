// Volta à prova dentro do prazo da aplicação (fase 4, C3 ajustes 1 e 2; G1-S7a com a parte
// da volta do G1-S5, decisões D8 e D12 do G1; contrato C4: UXA-04, ACS-03).
//
// O aluno sem a acomodação que sai da aba, da janela ou da tela cheia tem a prova pausada, e
// a saída vai ao servidor (tab_blur ou fullscreen_exit no log-activity), que responde
// { locked, returnSeconds, accommodation }. returnSeconds é quanto AINDA falta para voltar
// sem o professor (null quando só ele libera: prazo 0 na aplicação, passou do limite de
// voltas da tentativa, saída pelo botão Sair). Esta tela:
// - já na saída mostra o que a regra da aplicação (focusRule do sync) e as saídas contadas
//   na tentativa (focusExits do sync, mais as desta página) preveem: o prazo inteiro, ou
//   "Aguarde a liberação do professor" com prazo 0 ou na saída além do limite (C3 ajuste 2;
//   antes, até a resposta chegar, a pausa prometia a volta até com "Trava até eu liberar").
//   A resposta do servidor decide e corrige;
// - mostra na pausa quanto falta ("Volte à prova em até 45 s") e o botão "Voltar à prova",
//   que pede a tela cheia pelo gesto do aluno e manda 'exam_return';
// - manda 'exam_return' sozinha quando a página volta a ficar visível, com foco e em tela
//   cheia (ou num aparelho sem tela cheia), sem o aluno tocar em nada;
// - a volta só sai depois que o registro da saída voltou do servidor (encadeado), para não
//   chegar antes dela. Quem decide é o servidor (mesma sessão, dentro do prazo, limite de
//   voltas; utils/examFocusRules.js), que grava 'focus_return' para o Monitor. Destravada,
//   a sincronização devolve as questões (onUnlocked);
// - se o aluno saiu de novo antes de a resposta da volta chegar (página oculta ou sem foco
//   quando ela chega), a prova não volta: a saída nova vai ao servidor e a pausa continua
//   (C3 ajuste 2; antes a prova ficava ativa com a aba oculta, sem registro);
// - passado o prazo, ou quando o servidor diz que só o professor libera, a pausa diz isso e
//   a tela para de tentar.
// Pausa que chega pela sincronização (a página foi recarregada com a prova travada): vale o
// que o servidor manda no estado da tentativa (focusReturnSecondsLeft: quanto falta, ou
// null quando só o professor libera; C3 ajuste 2). Servidor sem o campo: o botão aparece só
// se o motivo gravado é uma saída da aba, da janela ou da tela cheia e a aplicação tem
// prazo, e o texto não promete nada (o servidor confere).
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
export const RETURNABLE_STATUSES = Object.freeze(['returnable', 'unknown'])
const IDLE = Object.freeze({ status: 'idle', deadlineAt: null, busy: false })

// O que a sincronização diz da trava (r.state): motivo, quanto falta para voltar sem o
// professor (número; null = só ele libera; undefined = servidor sem o campo), as saídas já
// contadas na tentativa e a hora local em que a resposta chegou (o prazo conta daqui).
export const NO_FOCUS_LOCK = Object.freeze({ reason: '', secondsLeft: undefined, exits: 0, at: 0 })

export function focusLockFromSync(st, now = Date.now()) {
  const state = st && typeof st === 'object' ? st : {}
  const locked = state.focusLocked === true
  const exits = Number(state.focusExits)
  const left = state.focusReturnSecondsLeft
  return {
    reason: locked ? String(state.focusLockReason || '') : '',
    secondsLeft: !locked || left === undefined ? undefined : (Number(left) > 0 ? Number(left) : null),
    exits: Number.isInteger(exits) && exits > 0 ? exits : 0,
    at: now,
  }
}

export function returnableLockReason(reason) {
  return Object.values(FOCUS_EXIT_DETAILS).includes(String(reason || ''))
}

// Situação da volta pela resposta do log-activity (da saída ou da volta). now: hora local em
// que a resposta chegou (o prazo é contado daqui, sem depender do relógio do servidor).
// - 'unlocked': a tentativa não está travada (destravou ou nem travou);
// - 'returnable': travada, com deadlineAt para voltar sem o professor;
// - 'teacher': travada, só o professor libera;
// - 'unknown': sem resposta (rede, servidor de antes): a tela fica com o que já sabia.
export function focusReturnStatus(response, now = Date.now()) {
  if (!response || typeof response !== 'object' || typeof response.locked !== 'boolean') return { kind: 'unknown', deadlineAt: null }
  if (response.locked === false) return { kind: 'unlocked', deadlineAt: null }
  const seconds = Number(response.returnSeconds)
  if (Number.isFinite(seconds) && seconds > 0) return { kind: 'returnable', deadlineAt: now + seconds * 1000 }
  return { kind: 'teacher', deadlineAt: null }
}

// Situação prevista na saída, antes da resposta do servidor (C3 ajuste 2): exitNumber é a
// saída desta tentativa contando esta. Com prazo na aplicação e dentro do limite de voltas,
// o prazo inteiro; senão, só o professor libera.
export function predictedExitStatus(rule, exitNumber, now = Date.now()) {
  const { returnSeconds, maxAutoReturns } = normalizeFocusRule(rule)
  if (returnSeconds > 0 && exitNumber <= maxAutoReturns) return { kind: 'returnable', deadlineAt: now + returnSeconds * 1000 }
  return { kind: 'teacher', deadlineAt: null }
}

// Situação da pausa que chegou pela sincronização (nenhuma saída anotada nesta página).
export function syncedReturnStatus(lock, rule) {
  const { reason = '', secondsLeft, at = Date.now() } = lock || {}
  if (secondsLeft === undefined) {
    const { returnSeconds, maxAutoReturns } = normalizeFocusRule(rule)
    return { kind: returnableLockReason(reason) && returnSeconds > 0 && maxAutoReturns > 0 ? 'unknown' : 'teacher', deadlineAt: null }
  }
  if (secondsLeft > 0) return { kind: 'returnable', deadlineAt: at + secondsLeft * 1000 }
  return { kind: 'teacher', deadlineAt: null }
}

// A volta pode sair agora? Página visível, com foco e em tela cheia (ou aparelho sem ela).
export function canSendFocusReturn({ doc = typeof document === 'undefined' ? null : document, noFullscreen = false } = {}) {
  if (!doc) return false
  if (doc.visibilityState && doc.visibilityState !== 'visible') return false
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return false
  return noFullscreen || !!fullscreenElement(doc)
}

// O aluno está fora da página da prova (aba oculta ou janela sem foco)? Devolve o texto da
// saída para o log-activity, ou null se ele está nela (a tela cheia é outra conversa: fora
// dela as questões ficam ocultas e a tela pede para voltar).
export function pageAwayDetails(doc = typeof document === 'undefined' ? null : document) {
  if (!doc) return null
  if (doc.visibilityState === 'hidden') return FOCUS_EXIT_DETAILS.hidden
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return FOCUS_EXIT_DETAILS.blur
  return null
}

// Segundos que faltam até o prazo (arredondado para cima, nunca negativo; null sem prazo).
export function secondsUntil(deadlineAt, now = Date.now()) {
  if (!Number.isFinite(deadlineAt)) return null
  return Math.max(0, Math.ceil((deadlineAt - now) / 1000))
}

// Situação que a pausa mostra: a guardada pela tela (ou a da sincronização, sem saída
// anotada), o outro aparelho (só o professor) e o relógio (prazo vencido vira 'expired').
export function effectiveFocusReturnStatus({ phase, lockReason, status, secondsLeft }) {
  if (phase !== 'paused') return 'idle'
  if (lockReason === SESSION_REPLACED) return 'teacher'
  if (status === 'returnable' && secondsLeft === 0) return 'expired'
  return status || 'idle'
}

// phase: a da tela da prova; lock: focusLockFromSync do último sync; focusRule: cfg.focusRule
// do sync; logActivity (eventType, details): manda ao log-activity e devolve a promessa;
// enterFullscreen: pede a tela cheia e diz se ficou; onUnlocked: a tentativa destravou (a
// tela sincroniza). Devolve { status, secondsLeft, busy, fullscreenFailed, noteExit(promessa),
// returnNow() }.
export function useExamFocusReturn({ phase, lock = NO_FOCUS_LOCK, focusRule, noFullscreen, logActivity, enterFullscreen, onUnlocked }) {
  const [state, setState] = useState(IDLE)
  const [fullscreenFailed, setFullscreenFailed] = useState(false)
  const [, setTick] = useState(0)
  const seqRef = useRef(0) // muda a cada saída e a cada fim da pausa: resposta velha não vale
  const exitRef = useRef(null) // promessa do registro da última saída
  const inFlightRef = useRef(null) // volta a caminho
  const exitsRef = useRef(0) // saídas da tentativa: as do último sync mais as desta página
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const propsRef = useRef(null)
  propsRef.current = { noFullscreen, logActivity, enterFullscreen, onUnlocked, focusRule }

  // O servidor é quem conta: cada sync traz a contagem da tentativa.
  useEffect(() => { exitsRef.current = Number(lock.exits) || 0 }, [lock.at, lock.exits])

  // Fora da pausa (destravou, professor liberou, entrega): a próxima saída começa do zero.
  useEffect(() => {
    if (phase === 'paused') return
    seqRef.current += 1
    exitRef.current = null
    setState((current) => (current === IDLE ? current : IDLE))
    setFullscreenFailed(false)
  }, [phase])

  // Saída registrada (chamar antes de pausar a tela, com a promessa do log-activity): a
  // pausa já mostra a previsão; a resposta do servidor decide.
  const noteExit = useCallback((promise) => {
    const seq = ++seqRef.current
    exitsRef.current += 1
    const predicted = predictedExitStatus(propsRef.current.focusRule, exitsRef.current)
    const tracked = Promise.resolve(promise).catch(() => null)
    exitRef.current = tracked
    setState({ status: predicted.kind, deadlineAt: predicted.deadlineAt, busy: false })
    tracked.then((response) => {
      if (seq !== seqRef.current) return
      const next = focusReturnStatus(response)
      if (next.kind === 'unknown') return // sem resposta: fica a previsão (o servidor decide na volta)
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
        setState((current) => ({ ...current, busy: false }))
        return
      }
      // Saiu de novo antes de a resposta chegar: a prova não volta com a página oculta ou sem
      // foco. A saída nova vai ao servidor (que acabou de destravar) e a pausa continua.
      const away = next.kind === 'unlocked' ? pageAwayDetails() : null
      if (away) {
        noteExit(propsRef.current.logActivity?.('tab_blur', away))
        return
      }
      setState({ status: next.kind, deadlineAt: next.deadlineAt, busy: false })
      if (next.kind === 'unlocked') propsRef.current.onUnlocked?.()
    })()
    inFlightRef.current = run.finally(() => { inFlightRef.current = null })
    return inFlightRef.current
  }, [noteExit])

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

  // Sem saída anotada nesta página, a pausa veio da sincronização: vale o que ela diz.
  const synced = state.status === 'idle' ? syncedReturnStatus(lock, focusRule) : null
  const current = synced ? { status: synced.kind, deadlineAt: synced.deadlineAt } : state
  const secondsLeft = current.status === 'returnable' ? secondsUntil(current.deadlineAt) : null
  const status = effectiveFocusReturnStatus({ phase, lockReason: lock.reason, status: current.status, secondsLeft })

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
