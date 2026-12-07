import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOCUS_EXIT_DETAILS,
  FOCUS_RETURN_DETAILS,
  canSendFocusReturn,
  effectiveFocusReturnStatus,
  focusReturnStatus,
  returnableLockReason,
  secondsUntil,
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
    initialProps: { phase: 'active', lockReason: '', focusRule: { returnSeconds: 60, maxAutoReturns: 3, accommodation: false }, noFullscreen: false, logActivity, enterFullscreen, onUnlocked, ...props },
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

  it('pausa que vem da sincronização: o botão aparece só para a saída da aba, da janela ou da tela cheia com prazo na aplicação', () => {
    const rule = { returnSeconds: 60, maxAutoReturns: 3 }
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.blur)).toBe(true)
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.hidden)).toBe(true)
    expect(returnableLockReason(FOCUS_EXIT_DETAILS.fullscreen)).toBe(true)
    expect(returnableLockReason('Aluno saiu usando o botão da prova')).toBe(false)
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: FOCUS_EXIT_DETAILS.hidden, rule, state: { status: 'idle' } })).toBe('unknown')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: FOCUS_EXIT_DETAILS.hidden, rule: { returnSeconds: 0 }, state: { status: 'idle' } })).toBe('teacher')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: 'Página da prova foi fechada ou recarregada', rule, state: { status: 'idle' } })).toBe('teacher')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: 'session_replaced', rule, state: { status: 'returnable' }, secondsLeft: 30 })).toBe('teacher')
    expect(effectiveFocusReturnStatus({ phase: 'paused', lockReason: '', rule, state: { status: 'returnable' }, secondsLeft: 0 })).toBe('expired')
    expect(effectiveFocusReturnStatus({ phase: 'active', lockReason: '', rule, state: { status: 'returnable' }, secondsLeft: 30 })).toBe('idle')
    expect(secondsUntil(61000, 1000)).toBe(60)
    expect(secondsUntil(61000, 60500)).toBe(1)
    expect(secondsUntil(61000, 99000)).toBe(0)
    expect(secondsUntil(null, 1000)).toBe(null)
  })

  it('a saída com prazo conta o tempo na tela e, passado o prazo, diz que só o professor libera', async () => {
    vi.useFakeTimers()
    const view = renderFocusReturn()
    act(() => { view.result.current.noteExit(Promise.resolve({ success: true, locked: true, returnSeconds: 30 })) })
    view.rerender({ phase: 'paused', lockReason: '', focusRule: { returnSeconds: 30, maxAutoReturns: 3 }, noFullscreen: false, logActivity: view.logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked })
    expect(view.result.current.status).toBe('pending')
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
    const props = { phase: 'paused', lockReason: '', focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked }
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
    const props = { phase: 'paused', lockReason: '', focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity, enterFullscreen, onUnlocked: view.onUnlocked }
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
    view.rerender({ phase: 'paused', lockReason: '', focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: true, logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked })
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
    const base = { lockReason: '', focusRule: { returnSeconds: 60, maxAutoReturns: 3 }, noFullscreen: false, logActivity: view.logActivity, enterFullscreen: view.enterFullscreen, onUnlocked: view.onUnlocked }
    view.rerender({ ...base, phase: 'paused' })
    view.rerender({ ...base, phase: 'active' })
    await act(async () => { exit.resolve({ success: true, locked: true, returnSeconds: 60 }) })
    expect(view.result.current.status).toBe('idle')
  })
})
