import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, D0b: a tela de login da demonstração (TEST_MODE, GET /api/test-mode → enabled)
// diz com clareza que é a demonstração, no alto da tela, antes dos botões de acesso rápido.
// Sem o modo demonstração, e em qualquer outra tela, nada aparece. O aviso é montado no
// main.jsx (o LoginPage.jsx é da trilha B até a J1).
const mocks = vi.hoisted(() => ({ testMode: { enabled: true }, get: vi.fn() }))

vi.mock('../../lib/api', () => ({ api: { get: mocks.get } }))

import { DEMO_NOTICE_PATHS, DemoLoginNotice } from './DemoLoginNotice'
import { DEMO_MODE_TEXT, DEMO_MODE_TITLE, DemoModeNotice } from '../ui/DemoModeNotice'

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DemoLoginNotice />
      <main><button type="button">Administrador</button></main>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.testMode = { enabled: true }
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/test-mode') return mocks.testMode
    return null
  })
})

afterEach(() => {
  cleanup()
})

describe('[UC-DEMO-004] aviso do modo demonstração na tela de login', () => {
  it('com o servidor em TEST_MODE, o aviso aparece no alto do login, antes do acesso rápido, como região com nome e o texto inteiro', async () => {
    renderAt('/login')
    const notice = await screen.findByRole('region', { name: DEMO_MODE_TITLE })
    expect(mocks.get).toHaveBeenCalledWith('/api/test-mode', { auth: false })
    expect(notice).toHaveAttribute('data-testid', 'demo-mode-notice')
    expect(notice).toHaveTextContent(`${DEMO_MODE_TITLE}.`)
    expect(notice).toHaveTextContent(DEMO_MODE_TEXT)
    expect(notice).toHaveTextContent(/dados de verdade/)
    expect(notice).toHaveTextContent(/não use em aula/)
    // Antes dos botões de acesso rápido (o primeiro contato de quem abre a demonstração) e
    // fora do <main> da tela (região própria).
    const quick = screen.getByRole('button', { name: 'Administrador' })
    expect(notice.compareDocumentPosition(quick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(notice.closest('main')).toBeNull()
    // O ícone é decorativo.
    expect(notice.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('fora do modo demonstração (ou sem resposta do servidor), nenhum aviso', async () => {
    mocks.testMode = { enabled: false }
    const { unmount } = renderAt('/login')
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/test-mode', { auth: false }))
    expect(screen.queryByTestId('demo-mode-notice')).toBeNull()
    unmount()

    mocks.get.mockImplementation(async () => { throw new Error('rede') })
    renderAt('/login')
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId('demo-mode-notice')).toBeNull()
  })

  it('em outra tela (o painel, o portal do aluno, a prova), nem pergunta ao servidor', () => {
    expect(DEMO_NOTICE_PATHS).toEqual(['/login'])
    for (const path of ['/', '/aluno', '/aluno/prova/Avaliacao', '/sistema']) {
      const { unmount } = renderAt(path)
      expect(screen.queryByTestId('demo-mode-notice')).toBeNull()
      unmount()
    }
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('o aviso sozinho: região com nome, texto em pt-BR e classe extra de quem usa', () => {
    render(<DemoModeNotice className="mb-4" />)
    const notice = screen.getByRole('region', { name: 'Modo demonstração' })
    expect(notice.className).toContain('mb-4')
    expect(within(notice).getByText('Modo demonstração.')).toBeInTheDocument()
    expect(notice).toHaveTextContent('as senhas são “teste”')
  })

  it('o app monta o aviso em todas as rotas (main.jsx), e o LoginPage.jsx não o repete', () => {
    // O vitest não carrega o main.jsx (ele monta o app no documento): lê o arquivo.
    const main = readFileSync(join(__dirname, '../../main.jsx'), 'utf8')
    expect(main).toMatch(/import \{ DemoLoginNotice \} from '\.\/components\/layout\/DemoLoginNotice'/)
    expect(main).toMatch(/<ServerConnectionBanner \/>[\s\S]*<DemoLoginNotice \/>[\s\S]*<App \/>/)
    const login = readFileSync(join(__dirname, '../../features/LoginPage.jsx'), 'utf8')
    expect(login).not.toMatch(/DemoModeNotice|DemoLoginNotice/)
  })
})
