import { act, cleanup, render, renderHook, screen, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTOSAVE_DELAY_MS, AUTOSAVE_RETRY_MS, KEEPALIVE_MAX_BYTES, autosaveRequestOptions, isTransientSaveError, useAutosave } from './useAutosave'
import { AUTOSAVE_TIMEOUT_MS } from '../lib/requestTimeouts'
import { SaveStatus, formatSavedTime, saveStatusText } from '../components/ui/SaveStatus'

// Fase 4, AG4 (UXA-18; contrato C-G3-3 e M-GUARDA): o Caderno e a nota da unidade só
// gravavam pelo botão, e trocar de menu, de unidade ou fechar a aba perdia o texto.
// Relógio falso (regra do A23 da fase 3): nenhuma espera de verdade.

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setup(initial = {}) {
  const save = initial.save || vi.fn(() => Promise.resolve({ success: true }))
  const props = { value: '', saveKey: 'A', enabled: true, ...initial, save }
  const hook = renderHook((p) => useAutosave(p), { initialProps: props })
  const update = (next) => { Object.assign(props, next); hook.rerender({ ...props }) }
  return { ...hook, save, update }
}

async function flushPromises() {
  await act(async () => {})
}

function networkError() {
  const error = new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.')
  error.status = 0
  error.network = true
  return error
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T17:32:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('[UC-CADERNO-003] useAutosave: salva sozinho na pausa da digitação', () => {
  it('estados: salvo, alterado, salvando e salvo com a hora; grava 1,5 s depois da última tecla', async () => {
    const pending = deferred()
    const save = vi.fn(() => pending.promise)
    const { result, update } = setup({ save })
    expect(result.current.status).toBe('salvo')
    expect(result.current.pendente).toBe(false)

    update({ value: 'O' })
    expect(result.current.status).toBe('alterado')
    expect(result.current.pendente).toBe(true)
    act(() => { vi.advanceTimersByTime(1000) })
    update({ value: 'Ola' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1) })
    expect(save).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('Ola', 'A', { keepalive: false })
    expect(result.current.status).toBe('salvando')

    await act(async () => { pending.resolve({ success: true }) })
    expect(result.current.status).toBe('salvo')
    expect(result.current.pendente).toBe(false)
    expect(result.current.savedAt).toBe(Date.parse('2026-11-30T17:32:02.500Z'))
  })

  it('a chave é a da digitação: texto da unidade A gravado em A mesmo depois de a tela trocar para B; o texto lido de B não é gravado', async () => {
    const { save, update, result } = setup({ value: 'nota de A', saveKey: 'A' })
    update({ value: 'nota de A, com mais' })
    act(() => { vi.advanceTimersByTime(500) })
    // A tela trocou para B: enquanto lê, enabled fica false; depois chega o texto de B.
    update({ saveKey: 'B', enabled: false, value: '' })
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith('nota de A, com mais', 'A', { keepalive: false })
    update({ value: 'nota guardada de B', enabled: true })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3) })
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('salvo')

    update({ value: 'nota guardada de B!' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS) })
    expect(save).toHaveBeenLastCalledWith('nota guardada de B!', 'B', { keepalive: false })
  })

  it('o texto que chega junto com o enabled (a leitura terminou) não conta como alteração', () => {
    const { save, update, result } = setup({ value: '', enabled: false })
    update({ value: 'nota antiga do servidor', enabled: true })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2) })
    expect(save).not.toHaveBeenCalled()
    expect(result.current.status).toBe('salvo')
  })

  it('na pré-visualização (enabled false) nada é gravado: nem na pausa, nem com flush, nem ao esconder a aba ou sair', async () => {
    const { save, update, result, unmount } = setup({ enabled: false })
    update({ value: 'texto do aluno virtual' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2) })
    await act(async () => { await result.current.flush() })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try { act(() => { document.dispatchEvent(new Event('visibilitychange')) }) }
    finally { delete document.visibilityState }
    unmount()
    expect(save).not.toHaveBeenCalled()
  })

  it('falha de conexão: erro, o texto fica pendente, tenta de novo sozinho em 10 s e o "Tentar de novo" grava na hora', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockResolvedValue({ success: true })
    const { result, update } = setup({ save })
    update({ value: 'texto importante' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS) })
    await flushPromises()
    expect(result.current.status).toBe('erro')
    expect(result.current.pendente).toBe(true)
    expect(result.current.error.network).toBe(true)

    act(() => { vi.advanceTimersByTime(AUTOSAVE_RETRY_MS) })
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('erro')

    await act(async () => { await result.current.retry() })
    expect(save).toHaveBeenCalledTimes(3)
    expect(save).toHaveBeenLastCalledWith('texto importante', 'A', { keepalive: false })
    expect(result.current.status).toBe('salvo')
    expect(result.current.error).toBeNull()
  })

  it('recusa do servidor (400, teto) não é tentada de novo sozinha', async () => {
    const refused = Object.assign(new Error('A nota passou do limite.'), { status: 400 })
    const save = vi.fn().mockRejectedValue(refused)
    const { result, update } = setup({ save })
    update({ value: 'x' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS) })
    await flushPromises()
    expect(result.current.status).toBe('erro')
    act(() => { vi.advanceTimersByTime(AUTOSAVE_RETRY_MS * 3) })
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(1)
    expect(isTransientSaveError(refused)).toBe(false)
    expect(isTransientSaveError(networkError())).toBe(true)
    expect(isTransientSaveError({ status: 503, retryable: true })).toBe(true)
  })

  it('digitar durante a gravação grava de novo o texto mais novo depois da pausa; voltar ao texto gravado durante a gravação regrava o da tela', async () => {
    const first = deferred()
    const save = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue({ success: true })
    const { result, update } = setup({ value: 'base', save })
    update({ value: 'base 1' })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS) })
    expect(save).toHaveBeenCalledWith('base 1', 'A', { keepalive: false })
    // Volta ao texto de antes enquanto "base 1" está no ar.
    update({ value: 'base' })
    await act(async () => { first.resolve({ success: true }) })
    expect(result.current.pendente).toBe(true)
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS) })
    await flushPromises()
    expect(save).toHaveBeenLastCalledWith('base', 'A', { keepalive: false })
    expect(result.current.status).toBe('salvo')
  })

  it('flush grava já, sem esperar a pausa, e devolve true; com a gravação no ar, espera ela e grava o resto', async () => {
    const { result, update, save } = setup()
    update({ value: 'agora' })
    let ok
    await act(async () => { ok = await result.current.flush() })
    expect(ok).toBe(true)
    expect(save).toHaveBeenCalledWith('agora', 'A', { keepalive: false })
    expect(result.current.status).toBe('salvo')
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2) })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('aba escondida grava com keepalive na hora; sair da tela com texto pendente também', async () => {
    const { result, update, save, unmount } = setup()
    update({ value: 'antes de trocar de aplicativo' })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try { act(() => { document.dispatchEvent(new Event('visibilitychange')) }) }
    finally { delete document.visibilityState }
    expect(save).toHaveBeenCalledWith('antes de trocar de aplicativo', 'A', { keepalive: true })
    await flushPromises()
    expect(result.current.status).toBe('salvo')

    update({ value: 'e mais uma linha' })
    unmount()
    expect(save).toHaveBeenLastCalledWith('e mais uma linha', 'A', { keepalive: true })
    expect(save).toHaveBeenCalledTimes(2)
  })

  // Revisão 2 do AG4: "Sair sem salvar" (a guarda chama discard) ainda mandava o texto com
  // keepalive quando a tela saía.
  it('discard ("Sair sem salvar"): o pendente não vai na pausa, nem com keepalive ao sair; texto digitado depois vai', async () => {
    const { result, update, save, unmount } = setup()
    update({ value: 'não quero guardar' })
    act(() => { result.current.discard() })
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2) })
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(save).not.toHaveBeenCalled()

    const second = setup()
    second.update({ value: 'descartado' })
    act(() => { second.result.current.discard() })
    second.update({ value: 'descartado e depois mudei de ideia' })
    second.unmount()
    expect(second.save).toHaveBeenCalledTimes(1)
    expect(second.save).toHaveBeenCalledWith('descartado e depois mudei de ideia', 'A', { keepalive: true })

    unmount()
    expect(save).not.toHaveBeenCalled()
  })

  it('pagehide (fechar ou recarregar a aba) grava com keepalive; sem pendência, nada', () => {
    const { update, save } = setup()
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(save).not.toHaveBeenCalled()
    update({ value: 'fechando a aba' })
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(save).toHaveBeenCalledWith('fechando a aba', 'A', { keepalive: true })
  })

  it('autosaveRequestOptions: keepalive só quando cabe (64 KB do navegador); senão o prazo de 15 s', () => {
    expect(autosaveRequestOptions({ note: 'curta' }, { keepalive: true })).toEqual({ keepalive: true })
    expect(autosaveRequestOptions({ note: 'curta' }, { keepalive: false })).toEqual({ timeoutMs: AUTOSAVE_TIMEOUT_MS })
    expect(autosaveRequestOptions({ note: 'curta' })).toEqual({ timeoutMs: AUTOSAVE_TIMEOUT_MS })
    // 50.000 caracteres com acento passam de 60 KB em UTF-8.
    expect(autosaveRequestOptions({ note: 'ç'.repeat(KEEPALIVE_MAX_BYTES / 2) }, { keepalive: true })).toEqual({ timeoutMs: AUTOSAVE_TIMEOUT_MS })
  })
})

describe('[UC-CADERNO-003] SaveStatus: o aluno e o leitor de tela sabem se o texto já está no servidor', () => {
  it('textos de cada estado, com a hora no fuso pedido', () => {
    const at = Date.parse('2026-11-30T17:32:00Z')
    expect(formatSavedTime(at, 'America/Sao_Paulo')).toBe('14:32')
    expect(formatSavedTime(at, 'Fuso/Inexistente')).toMatch(/^\d{2}:\d{2}$/)
    expect(saveStatusText({ status: 'salvo', savedAt: at, timeZone: 'America/Sao_Paulo' })).toBe('Salvo às 14:32.')
    expect(saveStatusText({ status: 'salvo', savedAt: null })).toBe('Salvo sozinho enquanto você escreve.')
    expect(saveStatusText({ status: 'alterado' })).toBe('Salvando…')
    expect(saveStatusText({ status: 'salvando' })).toBe('Salvando…')
    expect(saveStatusText({ status: 'erro', error: networkError() })).toMatch(/^Não foi possível salvar: sem conexão com o servidor\. O texto continua aqui/)
    expect(saveStatusText({ status: 'erro', error: Object.assign(new Error('Sessão expirada'), { status: 401 }) })).toBe('Não foi possível salvar. Sessão expirada. O texto continua aqui.')
  })

  it('role=status com o texto; "Tentar de novo" só no erro, fora da região viva', () => {
    const onRetry = vi.fn()
    const { rerender } = render(<SaveStatus status="salvo" savedAt={Date.parse('2026-11-30T17:32:00Z')} timeZone="America/Sao_Paulo" onRetry={onRetry} />)
    expect(screen.getByRole('status')).toHaveTextContent('Salvo às 14:32.')
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<SaveStatus status="erro" error={networkError()} onRetry={onRetry} />)
    const status = screen.getByRole('status')
    const button = screen.getByRole('button', { name: 'Tentar de novo' })
    expect(status).not.toContainElement(button)
    fireEvent.click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
