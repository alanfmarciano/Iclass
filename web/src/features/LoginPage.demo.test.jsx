import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, D0b: a tela de login da demonstração (TEST_MODE, GET /api/test-mode → enabled)
// diz com clareza que é a demonstração, antes dos botões de acesso rápido. Sem o modo
// demonstração, nada aparece. Arquivo próprio (o LoginPage.test.jsx é da trilha B até a J1).
const mocks = vi.hoisted(() => ({ testMode: { enabled: true }, get: vi.fn(), post: vi.fn() }))

vi.mock('../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../context/AuthProvider', () => ({
  useAuth: () => ({ loginAdmin: vi.fn(), loginAdminSetup: vi.fn(), loginLocalQuick: vi.fn(), loginStudent: vi.fn() }),
}))
vi.mock('../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }) }))
vi.mock('../context/BrandingProvider', () => ({ useBranding: () => ({ branding: {} }) }))
vi.mock('../components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }))

import LoginPage from './LoginPage'
import { DEMO_MODE_TEXT, DEMO_MODE_TITLE, DemoModeNotice } from '../components/ui/DemoModeNotice'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.testMode = { enabled: true }
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/connection') return { secure: false, thisComputer: true, adminAccess: 'ok', adminAccessMode: 'rede-sem-https', insecureAdmin: false }
    if (path === '/api/test-mode') return mocks.testMode
    return []
  })
})

afterEach(() => {
  cleanup()
  sessionStorage.clear()
})

describe('[UC-DEMO-004] aviso do modo demonstração na tela de login', () => {
  it('com o servidor em TEST_MODE, o aviso aparece antes do acesso rápido, com o nome e o texto inteiros', async () => {
    render(<MemoryRouter><LoginPage /></MemoryRouter>)
    const notice = await screen.findByRole('note', { name: DEMO_MODE_TITLE })
    expect(notice).toHaveAttribute('data-testid', 'demo-mode-notice')
    expect(notice).toHaveTextContent(`${DEMO_MODE_TITLE}.`)
    expect(notice).toHaveTextContent(DEMO_MODE_TEXT)
    expect(notice).toHaveTextContent(/dados de verdade/)
    expect(notice).toHaveTextContent(/não use em aula/)
    // Antes dos botões de acesso rápido (o primeiro contato de quem abre a demonstração).
    const quick = screen.getByRole('button', { name: 'Administrador' })
    expect(notice.compareDocumentPosition(quick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // O ícone é decorativo.
    expect(notice.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('fora do modo demonstração (ou sem resposta do servidor), nenhum aviso', async () => {
    mocks.testMode = { enabled: false }
    const { unmount } = render(<MemoryRouter><LoginPage /></MemoryRouter>)
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/test-mode', { auth: false }))
    expect(screen.queryByTestId('demo-mode-notice')).toBeNull()
    unmount()

    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/test-mode') throw new Error('rede')
      return []
    })
    render(<MemoryRouter><LoginPage /></MemoryRouter>)
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/test-mode', { auth: false }))
    expect(screen.queryByTestId('demo-mode-notice')).toBeNull()
  })

  it('o aviso sozinho: nota com nome, texto em pt-BR e classe extra de quem usa', () => {
    render(<DemoModeNotice className="mb-4" />)
    const notice = screen.getByRole('note', { name: 'Modo demonstração' })
    expect(notice.className).toContain('mb-4')
    expect(within(notice).getByText('Modo demonstração.')).toBeInTheDocument()
    expect(notice).toHaveTextContent('as senhas são “teste”')
  })
})
