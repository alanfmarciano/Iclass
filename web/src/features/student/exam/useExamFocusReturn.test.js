import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOCUS_EXIT_DETAILS,
  FOCUS_RETURN_DETAILS,
  NO_FOCUS_LOCK,
  canSendFocusReturn,
  effectiveFocusReturnStatus,
  focusLockFromSync,
  focusReturnStatus,
  pageAwayDetails,
  predictedExitStatus,
  returnableLockReason,
  secondsUntil,
  syncedReturnStatus,
  useExamFocusReturn,
} from './useExamFocusReturn'

// Página do aluno: visível, com foco e em tela cheia (ou não), controlada pelo teste.
function setPage({ visible = true, focused = true, fullscreen = true } = {}) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
  if (vi.isMockFunction(document.hasFocus)) document.hasFocus.mockReturnValue(focused)
  else vi.spyOn(document, 'hasFocus').mockReturnValue(focused)
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => (fullscreen ? document.body : null) })
}

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

function renderFocusReturn(props = {}) {
  const logActivity = props.logActivity || vi.fn(async () => ({ success: true, locked: false, returnSeconds: null, accommodation: false }))
  const enterFullscreen = props.enterFullscreen || vi.fn(async () => true)
  const onUnlocked = props.onUnlocked || vi.fn()
  const view = renderHook((current) => useExamFocusReturn(current), {
    initialProps: { phase: 'active', lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 60, maxAutoReturns: 3, accommodation: false }, noFullscreen: false, logActivity, enterFullscreen, onUnlocked, ...props },
  })
  return { ...view, logActivity, enterFullscreen, onUnlocked }
}

const returns = (logActivity) => logActivity.mock.calls.filter(([eventType]) => eventType === 'exam_return')

beforeEach(() => {
  setPage({ visible: false, focused: false, fullscreen: false })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete document.visibilityState
  delete document.fullscreenElement
})

// Volta à prova dentro do prazo da aplicação (C3 ajuste 1; D8 e D12 do G1, contrato C4):
// a tela segue a resposta do log-activity e manda 'exam_return' depois da saída.
describe('[UC-FOCO-020] useExamFocusReturn: prazo para voltar e volta sem o professor', () => {
  it('lê a resposta do log-activity: destravada, prazo correndo, só o professor ou sem resposta', () => {
    expect(focusReturnStatus({ success: true, locked: true, returnSeconds: 60 }, 1000)).toEqual({ kind: 'returnable', deadlineAt: 61000 })
    expect(focusReturnStatus({ success: true, locked: true, returnSeconds: null }, 1000)).toEqual({ kind: 'teacher', deadlineAt: null })
    expect(focusReturnStatus({ success: true, locked: true, returnSeconds: 0 }, 1000)).toEqual({ kind: 'teacher', deadlineAt: null })
    expect(focusReturnStatus({ success: true, locked: false, returnSeconds: null }, 1000)).toEqual({ kind: 'unlocked', deadlineAt: null })
    for (const response of [null, undefined, { success: true }, { locked: 'true' }, 'ok']) {
      expect(focusReturnStatus(response, 1000)).toEqual({ kind: 'unknown', deadlineAt: null })
    }
  })

  it('a volta só sai com a página visível, com foco e em tela cheia (ou sem tela cheia no aparelho)', () => {
    const doc = (visibilityState, focused, fullscreen) => ({ visibilityState, hasFocus: () => focused, fullscreenElement: fullscreen ? {} : null })
    expect(canSendFocusReturn({ doc: doc('visible', true, true) })).toBe(true)
    expect(canSendFocusReturn({ doc: doc('hidden', true, true) })).toBe(false)
    expect(canSendFocusReturn({ doc: doc('visible', false, true) })).toBe(false)
    expect(canSendFocusReturn({ doc: doc('visible', true, false) })).toBe(false)
    expect(canSendFocusReturn({ doc: doc('visible', true, false), noFullscreen: true })).toBe(true)
    expect(canSendFocusReturn({ doc: null })).toBe(false)
  })

  it('pausa que vem da sincronização: vale quanto falta pelo servidor; sem o campo, o botão só para a saída da aba, da janela ou da tela cheia com prazo', () => {
    const rule = { returnSeconds: 60, maxAutoReturns: 3 }
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.blur)).toBe(true)
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.hidden)).toBe(true)
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.fullscreen)).toBe(true)
    expect(returnableLockReason('Aluno saiu usando o botão da prova')).toBe(false)
    // Servidor com o campo (C3 ajuste 2): o número dele, ou só o professor.
    const at = 1000
    expect(syncedReturnStatus({ reason: FOCUS_EXIT_DETAILS.hidden, secondsLeft: 40, at }, rule)).toEqual({ kind: 'returnable', deadlineAt: 41000 })
    expect(syncedReturnStatus({ reason: FOCUS_EXIT_DETAILS.hidden, secondsLeft: null, at }, rule)).toEqual({ kind: 'teacher', deadlineAt: null })
    // Servidor sem o campo: o botão tenta e o servidor confere.
    expect(syncedReturnStatus({ reason: FOCUS_EXIT_DETAILS.hidden, secondsLeft: undefined, at }, rule).kind).toBe('unknown')
    expect(syncedReturnStatus({ reason: FOCUS_EXIT_DETAILS.hidden, secondsLeft: undefined, at }, { returnSeconds: 0 }).kind).toBe('teacher')
    expect(syncedReturnStatus({ reason: 'Página da prova foi fechada ou recarregada', secondsLeft: undefined, at }, rule).kind).toBe('teacher')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: 'session_replaced', status: 'returnable', secondsLeft: 30 })).toBe('teacher')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: '', status: 'returnable', secondsLeft: 0 })).toBe('expired')
    expect(effectiveFocusReturnStatus({ phase: 'active', lockReason: '', status: 'returnable', secondsLeft: 30 })).toBe('idle')
    expect(secondsUntil(61000, 1000)).toBe(60)
    expect(secondsUntil(61000, 60500)).toBe(1)
    expect(secondsUntil(61000, 99000)).toBe(0)
    expect(secondsUntil(null, 1000)).toBe(null)
  })

  it('a saída com prazo conta o tempo na tela e, passado o prazo, diz que só o professor libera', async () => {
    vi.useFakeTimers()
    const view = renderFocusReturn()
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 30 })) })
    view.rerender({ phase: 'paused', lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 30, maxAutoReturns: 3 }, noFullscreen: false, logActivity: view.logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked })
    // Já na saída, a previsão pela regra da aplicação (ajuste 2); a resposta confirma.
    expect(view.result.current.status).toBe('returnable')
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.status).toBe('returnable')
    expect(view.result.current.secondsLeft).toBe(30)
    await act(async () => { vi.advanceTimersByTime(10000) })
    expect(view.result.current.secondsLeft).toBe(20)
    await act(async () => { vi.advanceTimersByTime(21000) })
    expect(view.result.current.status).toBe('expired')
    // Fora do prazo, voltar à página não manda a volta: só o professor libera.
    setPage({ visible: true, focused: true, fullscreen: true })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(returns(view.logActivity)).toHaveLength(0)
  })

  it('volta sozinha quando a página fica visível, com foco e em tela cheia, só depois do registro da saída', async () => {
    const exit = deferred()
    const logActivity = vi.fn(async () => ({ success: true, locked: false, returnSeconds: null, accommodation: false }))
    const view = renderFocusReturn({ logActivity })
    const props = { phase: 'paused', lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked }
    act(() => { view.result.current.noteExit(exit.promise) })
    view.rerender(props)
    // Ainda fora da página: nada sai.
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(returns(logActivity)).toHaveLength(0)
    // Voltou à página antes de a resposta da saída chegar: a volta espera por ela.
    setPage({ visible: true, focused: true, fullscreen: true })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await act(async () => { await Promise.resolve() })
    expect(returns(logActivity)).toHaveLength(0)
    await act(async () => { exit.resolve({ success: true, locked: true, returnSeconds: 60 }) })
    await waitFor(() => expect(view.onUnlocked).toHaveBeenCalledTimes(1))
    expect(returns(logActivity)).toHaveLength(1)
    expect(returns(logActivity)[0]).toEqual(['exam_return', FOCUS_RETURN_DETAILS])
    expect(view.result.current.status).toBe('unlocked')
  })

  it('"Voltar à prova" pede a tela cheia pelo gesto e manda a volta; sem tela cheia, avisa e não manda', async () => {
    setPage({ visible: true, focused: true, fullscreen: false })
    const enterFullscreen = vi.fn(async () => false)
    const logActivity = vi.fn(async () => ({ success: true, locked: false, returnSeconds: null }))
    const view = renderFocusReturn({ enterFullscreen, logActivity })
    const props = { phase: 'paused', lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity, enterFullscreen, onUnlocked: view.onUnlocked }
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 60 })) })
    view.rerender(props)
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.status).toBe('returnable')
    // Fora da tela cheia a volta sozinha não sai.
    expect(returns(logActivity)).toHaveLength(0)
    await act(async () => { await view.result.current.returnNow() })
    expect(enterFullscreen).toHaveBeenCalledTimes(1)
    expect(view.result.current.fullscreenFailed).toBe(true)
    expect(returns(logActivity)).toHaveLength(0)

    enterFullscreen.mockImplementation(async () => { setPage({ visible: true, focused: true, fullscreen: true }); return true })
    await act(async () => { await view.result.current.returnNow() })
    expect(view.result.current.fullscreenFailed).toBe(false)
    expect(returns(logActivity)).toHaveLength(1)
    expect(view.onUnlocked).toHaveBeenCalledTimes(1)
  })

  it('o servidor diz que só o professor libera: a tela para de tentar', async () => {
    const logActivity = vi.fn(async () => ({ success: true, locked: true, returnSeconds: null }))
    const view = renderFocusReturn({ logActivity })
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 60 })) })
    view.rerender({ phase: 'paused', lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: true, logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked })
    setPage({ visible: true, focused: true, fullscreen: false })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(view.result.current.status).toBe('teacher'))
    expect(returns(logActivity)).toHaveLength(1)
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(returns(logActivity)).toHaveLength(1)
    expect(view.onUnlocked).not.toHaveBeenCalled()
  })

  it('a resposta de uma saída antiga não vale depois que a pausa acabou', async () => {
    const exit = deferred()
    const view = renderFocusReturn()
    act(() => { view.result.current.noteExit(exit.promise) })
    const base = { lock: NO_FOCUS_LOCK, focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity: view.logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked }
    view.rerender({ ...base, phase: 'paused' })
    view.rerender({ ...base, phase: 'active' })
    await act(async () => { exit.resolve({ success: true, locked: true, returnSeconds: 60 }) })
    expect(view.result.current.status).toBe('idle')
  })
})

// C3 ajuste 2: a pausa não promete o que o servidor vai recusar, e a prova não volta com o
// aluno fora da página.
describe('[UC-FOCO-024] useExamFocusReturn: previsão na saída, pausa pela sincronização e saída no meio da volta', () => {
  const RULE = { returnSeconds: 60, maxAutoReturns: 3, accommodation: false }
  const paused = (view, extra = {}) => ({ phase: 'paused', lock: NO_FOCUS_LOCK, focusRule: RULE, noFullscreen: false, logActivity: view.logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked, ...extra })

  it('lê a trava do sync, prevê a saída e sabe quando o aluno está fora da página', () => {
    expect(focusLockFromSync({ focusLocked: true, focusLockReason: 'Aba oculta', focusReturnSecondsLeft: 42, focusExits: 2 }, 5)).toEqual({ reason: 'Aba oculta', secondsLeft: 42, exits: 2, at: 5 })
    expect(focusLockFromSync({ focusLocked: true, focusLockReason: 'Aba oculta', focusReturnSecondsLeft: null, focusExits: 4 }, 5)).toEqual({ reason: 'Aba oculta', secondsLeft: null, exits: 4, at: 5 })
    // Servidor sem o campo: undefined (a tela não sabe quanto falta).
    expect(focusLockFromSync({ focusLocked: true, focusLockReason: 'Aba oculta' }, 5).secondsLeft).toBeUndefined()
    expect(focusLockFromSync({ focusLocked: false, focusExits: 1 }, 5)).toEqual({ reason: '', secondsLeft: undefined, exits: 1, at: 5 })
    expect(focusLockFromSync(null, 5)).toEqual({ reason: '', secondsLeft: undefined, exits: 0, at: 5 })

    expect(predictedExitStatus(RULE, 1, 1000)).toEqual({ kind: 'returnable', deadlineAt: 61000 })
    expect(predictedExitStatus(RULE, 3, 1000).kind).toBe('returnable')
    expect(predictedExitStatus(RULE, 4, 1000)).toEqual({ kind: 'teacher', deadlineAt: null })
    expect(predictedExitStatus({ ...RULE, returnSeconds: 0 }, 1, 1000)).toEqual({ kind: 'teacher', deadlineAt: null })
    expect(predictedExitStatus({ ...RULE, maxAutoReturns: 0 }, 1, 1000).kind).toBe('teacher')

    const doc = (visibilityState, focused) => ({ visibilityState, hasFocus: () => focused })
    expect(pageAwayDetails(doc('visible', true))).toBe(null)
    expect(pageAwayDetails(doc('hidden', false))).toBe(FOCUS_EXIT_DETAILS.hidden)
    expect(pageAwayDetails(doc('visible', false))).toBe(FOCUS_EXIT_DETAILS.blur)
    expect(pageAwayDetails(null)).toBe(null)
  })

  it('"Trava até eu liberar" (prazo 0): a pausa já diz que só o professor libera, antes da resposta, e não manda a volta', async () => {
    const exit = deferred()
    const lockedRule = { ...RULE, returnSeconds: 0 }
    const view = renderFocusReturn({ focusRule: lockedRule })
    act(() => { view.result.current.noteExit(exit.promise) })
    view.rerender(paused(view, { focusRule: lockedRule }))
    expect(view.result.current.status).toBe('teacher')
    setPage({ visible: true, focused: true, fullscreen: true })
    act(() => { window.dispatchEvent(new Event('focus')) })
    await act(async () => { exit.resolve({ success: true, locked: true, returnSeconds: null }) })
    expect(view.result.current.status).toBe('teacher')
    expect(returns(view.logActivity)).toHaveLength(0)
  })

  it('a saída além do limite de voltas já mostra "só o professor": conta as saídas do sync e as desta página', async () => {
    const logActivity = vi.fn(async (eventType) => (eventType === 'exam_return' ? { success: true, locked: false, returnSeconds: null } : { success: true, locked: true, returnSeconds: 60 }))
    const view = renderFocusReturn({ logActivity, lock: { ...NO_FOCUS_LOCK, exits: 2, at: 1 } })
    // 3ª saída da tentativa: ainda volta sozinha.
    act(() => { view.result.current.noteExit(new Promise(() => {})) })
    view.rerender(paused(view, { logActivity, lock: { ...NO_FOCUS_LOCK, exits: 2, at: 1 } }))
    expect(view.result.current.status).toBe('returnable')
    view.rerender({ ...paused(view, { logActivity, lock: { ...NO_FOCUS_LOCK, exits: 2, at: 1 } }), phase: 'active' })
    // 4ª: a pausa não promete a volta enquanto a resposta não chega.
    act(() => { view.result.current.noteExit(new Promise(() => {})) })
    view.rerender(paused(view, { logActivity, lock: { ...NO_FOCUS_LOCK, exits: 2, at: 1 } }))
    expect(view.result.current.status).toBe('teacher')
    // O sync seguinte traz a contagem do servidor (que manda).
    view.rerender({ ...paused(view, { logActivity, lock: { ...NO_FOCUS_LOCK, exits: 0, at: 2 } }), phase: 'active' })
    act(() => { view.result.current.noteExit(new Promise(() => {})) })
    view.rerender(paused(view, { logActivity, lock: { ...NO_FOCUS_LOCK, exits: 0, at: 2 } }))
    expect(view.result.current.status).toBe('returnable')
  })

  it('pausa pela sincronização: o prazo que o servidor manda, ou só o professor (sem botão nem volta)', async () => {
    vi.useFakeTimers()
    const view = renderFocusReturn()
    view.rerender(paused(view, { lock: { reason: 'Aba oculta', secondsLeft: 40, exits: 1, at: Date.now() } }))
    expect(view.result.current.status).toBe('returnable')
    expect(view.result.current.secondsLeft).toBe(40)
    await act(async () => { vi.advanceTimersByTime(15000) })
    expect(view.result.current.secondsLeft).toBe(25)
    await act(async () => { vi.advanceTimersByTime(26000) })
    expect(view.result.current.status).toBe('expired')
    // Prazo vencido no servidor (recarga depois do prazo) ou trava de antes da atualização.
    view.rerender(paused(view, { lock: { reason: 'Aba oculta', secondsLeft: null, exits: 1, at: Date.now() } }))
    expect(view.result.current.status).toBe('teacher')
    setPage({ visible: true, focused: true, fullscreen: true })
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(returns(view.logActivity)).toHaveLength(0)
  })

  it('saiu de novo antes de a resposta da volta chegar: a prova não volta, a saída nova vai ao servidor e a pausa continua', async () => {
    const back = deferred()
    const logActivity = vi.fn((eventType) => {
      if (eventType === 'exam_return') return returns(logActivity).length === 1 ? back.promise : Promise.resolve({ success: true, locked: false, returnSeconds: null })
      return Promise.resolve({ success: true, locked: true, returnSeconds: 60 })
    })
    const view = renderFocusReturn({ logActivity })
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 60 })) })
    view.rerender(paused(view, { logActivity }))
    await act(async () => { await Promise.resolve() })
    // Voltou: a volta sai...
    setPage({ visible: true, focused: true, fullscreen: true })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(returns(logActivity)).toHaveLength(1))
    // ...e saiu de novo (aba oculta) antes de a resposta chegar.
    setPage({ visible: false, focused: false, fullscreen: true })
    await act(async () => { back.resolve({ success: true, locked: false, returnSeconds: null }) })
    await waitFor(() => expect(logActivity.mock.calls.filter(([eventType]) => eventType === 'tab_blur')).toEqual([['tab_blur', FOCUS_EXIT_DETAILS.hidden]]))
    expect(view.onUnlocked).not.toHaveBeenCalled()
    expect(view.result.current.status).toBe('returnable')
    // Sem foco na janela (visível): 'Janela perdeu o foco'. Volta de verdade: destrava.
    setPage({ visible: true, focused: true, fullscreen: true })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(view.onUnlocked).toHaveBeenCalledTimes(1))
    expect(returns(logActivity)).toHaveLength(2)
    const order = logActivity.mock.calls.map(([eventType]) => eventType)
    expect(order).toEqual(['exam_return', 'tab_blur', 'exam_return'])
  })

  it('janela sem foco quando a volta destrava: a saída nova diz "Janela perdeu o foco"', async () => {
    const back = deferred()
    const logActivity = vi.fn((eventType) => (eventType === 'exam_return' ? back.promise : Promise.resolve({ success: true, locked: true, returnSeconds: 30 })))
    const view = renderFocusReturn({ logActivity })
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 60 })) })
    view.rerender(paused(view, { logActivity }))
    setPage({ visible: true, focused: true, fullscreen: true })
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(returns(logActivity)).toHaveLength(1))
    setPage({ visible: true, focused: false, fullscreen: true })
    await act(async () => { back.resolve({ success: true, locked: false, returnSeconds: null }) })
    await waitFor(() => expect(logActivity).toHaveBeenCalledWith('tab_blur', FOCUS_EXIT_DETAILS.blur))
    expect(view.onUnlocked).not.toHaveBeenCalled()
    await waitFor(() => expect(view.result.current.secondsLeft).toBe(30))
  })
})
