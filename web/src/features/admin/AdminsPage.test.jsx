import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, B8 (G2-S6b; ACS-21, contrato C-PRIMITIVOS): Contas de acesso passa o nome da pessoa
// ao DataTable (getRowLabel). "Ações de Ana Souza" no lugar de "Ações da linha 1"; conta sem
// nome usa o e-mail; nome repetido leva o e-mail junto, para os botões não terem o mesmo nome.
const mocks = vi.hoisted(() => ({ accounts: [] }))

vi.mock('../../lib/api', () => ({ api: { post: vi.fn(), get: vi.fn(async () => ({})) } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: { accountRole: 'admin' } }) }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    if (path === '/api/admin/accounts') return { data: mocks.accounts, loading: false, error: null, refetch: vi.fn() }
    if (path === '/api/admin/roles') return { data: { roles: [] }, loading: false, error: null, refetch: vi.fn() }
    return { data: [], loading: false, error: null, refetch: vi.fn() }
  },
}))

import AdminsPage, { accountRowLabeler } from './AdminsPage'

function Where() {
  const location = useLocation()
  return <p data-testid="where">{decodeURIComponent(location.pathname)}</p>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/admins']}>
      <Routes>
        <Route path="/admins" element={<AdminsPage />} />
        <Route path="/admins/:email" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  mocks.accounts = [
    { email: 'ana@escola.local', name: 'Ana Souza', role: 'admin', assignedClasses: [] },
    { email: 'prof1@escola.local', name: 'Prof', role: 'professor', assignedClasses: [] },
    { email: 'prof2@escola.local', name: 'PRÓF ', role: 'professor', assignedClasses: [] },
    { email: 'sem-nome@escola.local', name: '', role: 'professor', assignedClasses: [] },
  ]
})
afterEach(() => { cleanup() })

describe('[UC-PRIMITIVO-012] Escolas e Contas de acesso: cada linha diz de quem são os botões', () => {
  it('Contas de acesso: "Ações de <nome>", o e-mail no nome repetido e na conta sem nome', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByRole('button', { name: 'Ações de Ana Souza' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ações de Prof (prof1@escola.local)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ações de PRÓF (prof2@escola.local)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ações de sem-nome@escola.local' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Ações da linha/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Abrir Ana Souza' })).toBeInTheDocument()
    // Os nomes dos botões de ações não se repetem.
    const names = screen.getAllByRole('button', { name: /^Ações de / }).map((button) => button.getAttribute('aria-label'))
    expect(new Set(names).size).toBe(names.length)
    await user.click(screen.getByRole('button', { name: 'Ações de Ana Souza' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/admins/ana@escola.local')
  })

  it('accountRowLabeler: nome, e-mail sem nome, e-mail junto só no nome repetido (sem acento nem maiúscula)', () => {
    const label = accountRowLabeler([
      { email: 'a@x', name: 'Ana' },
      { email: 'b@x', name: 'José Lima' },
      { email: 'c@x', name: 'jose lima' },
      { email: 'd@x', name: '   ' },
    ])
    expect(label({ email: 'a@x', name: 'Ana' })).toBe('Ana')
    expect(label({ email: 'b@x', name: 'José Lima' })).toBe('José Lima (b@x)')
    expect(label({ email: 'c@x', name: 'jose lima' })).toBe('jose lima (c@x)')
    expect(label({ email: 'd@x', name: '   ' })).toBe('d@x')
    // Sem nome nem e-mail: vazio (o DataTable usa a posição da linha).
    expect(label({})).toBe('')
    expect(accountRowLabeler(null)({ email: 'e@x', name: 'Eva' })).toBe('Eva')
  })
})
