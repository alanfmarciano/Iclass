import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useExamErrorToasts } from './useExamErrorToasts'

// Fase 4, C1 (contrato C8 do G1): o erro da prova não some sozinho, então o erro de uma ação
// que depois deu certo sai da tela quando ela dá certo.
function fakeToast() {
  let seq = 0
  return { error: vi.fn(() => ++seq), dismiss: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }
}

describe('[UC-TOAST-004] erros da prova que deixam de valer', () => {
  it('o erro do envio sai quando a prova é entregue; um erro novo da mesma ação troca o de antes', () => {
    const toast = fakeToast()
    const { result } = renderHook(() => useExamErrorToasts(toast))
    expect(result.current.show('submit', 'Não foi possível enviar a prova agora.')).toBe(1)
    expect(toast.error).toHaveBeenLastCalledWith('Não foi possível enviar a prova agora.')
    // Segunda falha do envio: o erro de antes sai e entra o novo.
    result.current.show('submit', 'Falha ao enviar a prova')
    expect(toast.dismiss).toHaveBeenCalledWith(1)
    // Erro de outra ação fica até a ação dele dar certo.
    result.current.show('token', 'Token incorreto')
    result.current.clear('submit')
    expect(toast.dismiss).toHaveBeenLastCalledWith(2)
    expect(toast.dismiss).not.toHaveBeenCalledWith(3)
    // Limpar de novo, ou uma ação sem erro, não fecha nada.
    toast.dismiss.mockClear()
    result.current.clear('submit')
    result.current.clear('start')
    expect(toast.dismiss).not.toHaveBeenCalled()
    result.current.clear('token')
    expect(toast.dismiss).toHaveBeenCalledWith(3)
  })

  it('o objeto é o mesmo entre as renderizações e aguenta um toast sem dismiss', () => {
    const toast = { error: vi.fn(() => undefined) }
    const { result, rerender } = renderHook(() => useExamErrorToasts(toast))
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    expect(() => { first.show('submit', 'Erro'); first.clear('submit') }).not.toThrow()
    expect(toast.error).toHaveBeenCalledWith('Erro')
  })
})
