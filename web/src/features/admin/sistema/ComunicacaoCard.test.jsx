// Cartão "Comunicação com o responsável" (fase 3, B19 / P5-S8, P-C1).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { COMUNICACAO_LABEL, ComunicacaoCard } from './ComunicacaoCard'

const mocks = vi.hoisted(() => ({
  data: null,
  refetch: vi.fn(),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('../../../hooks/useApi', () => ({ useApi: () => ({ data: mocks.data, error: null, loading: false, refetch: mocks.refetch }) }))
vi.mock('../../../lib/api', () => ({ api: { post: mocks.post } }))
vi.mock('../../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.data = null
})

describe('[UC-RESPONSAVEL-001] ComunicacaoCard', () => {
  it('ligado por padrão (configuração antiga sem o bloco); desligar manda só o bloco comunicacao', async () => {
    mocks.data = { timezone: 'America/Sao_Paulo' }
    mocks.post.mockResolvedValue({ success: true, settings: { comunicacao: { linksExternos: false } } })
    render(<ComunicacaoCard />)
    const toggle = screen.getByRole('switch')
    expect(screen.getByText(COMUNICACAO_LABEL)).toBeInTheDocument()
    expect(screen.getByText(/O botão abre o aplicativo do aparelho de quem clica\. O IClass não usa a internet/)).toBeInTheDocument()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await act(async () => { fireEvent.click(toggle) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/settings', { comunicacao: { linksExternos: false } })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(mocks.toast.success).toHaveBeenCalled()
  })

  it('erro ao salvar volta o botão como estava', async () => {
    mocks.data = { comunicacao: { linksExternos: false } }
    mocks.post.mockRejectedValue(new Error('Sem conexão'))
    render(<ComunicacaoCard />)
    const toggle = screen.getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await act(async () => { fireEvent.click(toggle) })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(mocks.toast.error).toHaveBeenCalledWith('Sem conexão')
  })
})
