import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, B8 (G2-S6b; ACS-21, contrato C-PRIMITIVOS): a lista de Escolas passa o nome da
// escola ao DataTable (getRowLabel). O botão de ações de cada linha diz de quem é ("Ações de
// Escola Alfa") e o botão de abrir pelo teclado também ("Abrir Escola Alfa"); antes eram
// "Ações da linha 1", "Ações da linha 2"...
const mocks = vi.hoisted(() => ({ schools: [], courses: [] }))

vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    if (path === '/api/admin/schools') return { data: mocks.schools, loading: false, error: null, refetch: vi.fn() }
    if (path === '/api/courses') return { data: mocks.courses, loading: false, error: null, refetch: vi.fn() }
    return { data: null, loading: false, error: null, refetch: vi.fn() }
  },
}))

import EscolasPage, { schoolRowLabel } from './EscolasPage'

function Where() {
  const location = useLocation()
  return <p data-testid="where">{location.pathname}</p>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/escolas']}>
      <Routes>
        <Route path="/escolas" element={<EscolasPage />} />
        <Route path="/escolas/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  mocks.schools = [
    { id: 'escola_a', name: 'Escola Alfa', info: { cityState: 'Campinas/SP' } },
    { id: 'escola_b', name: '  Escola Beta ', info: {} },
    { id: 'escola_c', name: '', info: {} },
  ]
  mocks.courses = [{ id: 'DES', schoolId: 'escola_a' }]
})
afterEach(() => { cleanup() })

describe('[UC-PRIMITIVO-012] Escolas e Contas de acesso: cada linha diz de quem são os botões', () => {
  it('Escolas: "Ações de <escola>" e "Abrir <escola>"; escola sem nome fica com a posição', async () => {
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByRole('button', { name: 'Ações de Escola Alfa' })).toBeInTheDocument()
    // O nome vem sem os espaços das pontas.
    expect(screen.getByRole('button', { name: 'Ações de Escola Beta' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ações da linha 3' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ações da linha 1' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Abrir Escola Alfa' })).toBeInTheDocument()
    // O botão de ações abre a escola daquela linha.
    await user.click(screen.getByRole('button', { name: 'Ações de Escola Beta' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/escolas/escola_b')
  })

  it('schoolRowLabel: nome sem espaços nas pontas; sem nome (ou nome que não é texto), vazio', () => {
    expect(schoolRowLabel({ name: ' Escola Alfa ' })).toBe('Escola Alfa')
    expect(schoolRowLabel({ name: '' })).toBe('')
    expect(schoolRowLabel({ name: 42 })).toBe('')
    expect(schoolRowLabel({})).toBe('')
    expect(schoolRowLabel(null)).toBe('')
  })
})
