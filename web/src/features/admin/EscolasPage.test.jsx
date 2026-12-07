import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, B8 (G2-S6b; ACS-21, contrato C-PRIMITIVOS): a lista de Escolas passa o nome da
// escola ao DataTable (getRowLabel). O botão de ações de cada linha diz de quem é ("Ações de
// Escola Alfa") e o botão de abrir pelo teclado também ("Abrir Escola Alfa"); antes eram
// "Ações da linha 1", "Ações da linha 2"... O servidor aceita duas escolas com o mesmo nome:
// aí o nome leva junto a cidade/UF ou a ordem do cadastro, e os botões não repetem o nome.
const mocks = vi.hoisted(() => ({ schools: [], courses: [] }))

vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    if (path === '/api/admin/schools') return { data: mocks.schools, loading: false, error: null, refetch: vi.fn() }
    if (path === '/api/courses') return { data: mocks.courses, loading: false, error: null, refetch: vi.fn() }
    return { data: null, loading: false, error: null, refetch: vi.fn() }
  },
}))

import EscolasPage, { schoolRowLabeler } from './EscolasPage'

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

  it('escolas com o mesmo nome: os botões não repetem o nome (cidade/UF ou ordem do cadastro)', async () => {
    const user = userEvent.setup()
    mocks.schools = [
      { id: 'escola_default', name: 'IClass', info: {} },
      { id: 'escola_2', name: 'iclass ', info: {} },
      { id: 'escola_3', name: 'Escola Técnica', info: { cityState: 'Campinas/SP' } },
      { id: 'escola_4', name: 'Escola Tecnica', info: { cityState: 'Sorocaba/SP' } },
      { id: 'escola_5', name: 'Escola Alfa', info: { cityState: 'Campinas/SP' } },
    ]
    renderPage()
    const actions = screen.getAllByRole('button', { name: /^Ações d/ }).map((button) => button.getAttribute('aria-label'))
    expect(actions).toEqual([
      'Ações de IClass (1 de 2)',
      'Ações de iclass (2 de 2)',
      'Ações de Escola Técnica (Campinas/SP)',
      'Ações de Escola Tecnica (Sorocaba/SP)',
      'Ações de Escola Alfa',
    ])
    const opens = screen.getAllByRole('button', { name: /^Abrir / }).map((button) => button.textContent)
    expect(new Set(opens).size).toBe(opens.length)
    expect(opens).toContain('Abrir IClass (1 de 2)')
    // Ordenada por outra coluna, cada escola continua com o seu nome (e abre a escola certa).
    await user.click(screen.getByRole('button', { name: 'Cidade/UF' }))
    await user.click(screen.getByRole('button', { name: 'Ações de iclass (2 de 2)' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/escolas/escola_2')
  })

  it('schoolRowLabeler: nome sem espaços nas pontas; sem nome (ou nome que não é texto), vazio', () => {
    const label = schoolRowLabeler([{ id: 'a', name: ' Escola Alfa ' }])
    expect(label({ id: 'a', name: ' Escola Alfa ' })).toBe('Escola Alfa')
    expect(label({ name: '' })).toBe('')
    expect(label({ name: 42 })).toBe('')
    expect(label({})).toBe('')
    expect(label(null)).toBe('')
    expect(schoolRowLabeler(null)({ id: 'b', name: 'Escola Beta' })).toBe('Escola Beta')
  })

  it('schoolRowLabeler: nome repetido (sem acento nem maiúscula) leva a cidade/UF que separa, senão a ordem', () => {
    const schools = [
      { id: 'a', name: 'Escola Central', info: { cityState: 'Campinas/SP' } },
      { id: 'b', name: 'escola central', info: { cityState: ' campinas/sp ' } },
      { id: 'c', name: 'ESCOLA CENTRAL', info: { cityState: 'Jundiaí/SP' } },
      { id: 'd', name: 'Escola Única', info: { cityState: 'Campinas/SP' } },
      { id: 'e', name: '', info: {} },
      { id: 'f', name: '', info: {} },
    ]
    const label = schoolRowLabeler(schools)
    // Mesma cidade nas duas primeiras: a cidade não separa, vale a ordem do cadastro.
    expect(label(schools[0])).toBe('Escola Central (1 de 3)')
    expect(label(schools[1])).toBe('escola central (2 de 3)')
    expect(label(schools[2])).toBe('ESCOLA CENTRAL (Jundiaí/SP)')
    expect(label(schools[3])).toBe('Escola Única')
    // Sem nome: vazio (o DataTable usa a posição da linha), mesmo repetido.
    expect(label(schools[4])).toBe('')
    expect(label(schools[5])).toBe('')
    // A escola é achada pelo id, não pelo objeto.
    expect(label({ ...schools[1] })).toBe('escola central (2 de 3)')
  })
})
