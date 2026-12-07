import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Sidebar, getAdminNavGroups } from './Sidebar'
import { INSTITUTION_GROUP_STORAGE_KEY } from './adminNav'
import { ADMIN_PERMISSIONS, ADMIN_PATH_PERMISSIONS } from '../../lib/adminPermissions'
import { INSTITUTION_PATHS } from '../../features/admin/AdminCourseGate'
import baseline from '../../../../test/backend/fixtures/professor-permissoes-281029f.json'

// Menu do professor (fase 3, B0a; FUN-13): o que o professor via no menu na 281029f
// continua aparecendo. A mesma referência é conferida no servidor por
// test/backend/professor-permissions-snapshot.test.js (o servidor dá cada permissão
// que estes caminhos pedem), para a tela poder montar o menu pela lista do servidor.
const menuPaths = (auth) => getAdminNavGroups(auth).flatMap((group) => group.items.map((item) => item.to))

describe('[UC-PAPEIS-004] menu do professor de hoje', () => {
  const professor = { accountRole: 'professor', additionalPermissions: [] }

  it('no ambiente da instituição, mostra pelo menos o menu da 281029f', () => {
    const paths = menuPaths({ ...professor, activeWorkspace: null })
    baseline.menu.instituicao.forEach((path) => expect(paths).toContain(path))
  })

  it('dentro de uma turma, mostra pelo menos o menu da 281029f (Avisos, Calendário e Fórum com page.forum)', () => {
    const paths = menuPaths({ ...professor, activeWorkspace: { courseId: 'curso', className: '1A' } })
    baseline.menu.curso.forEach((path) => expect(paths).toContain(path))
  })

  it('as constantes da tela usam os valores do servidor (sem "page.fórum")', () => {
    const values = Object.values(ADMIN_PERMISSIONS)
    expect(values).not.toContain('page.fórum')
    expect(values).toContain('page.forum')
    ;['/avisos', '/calendario', '/forum'].forEach((path) => expect(ADMIN_PATH_PERMISSIONS[path]).toBe('page.forum'))
  })

  it('com a lista do servidor (effectivePermissions do whoami) o menu do professor não perde nada', () => {
    // Sessão como o whoami devolve agora: a tela ainda calcula pela própria lista, e
    // o campo novo não muda o menu.
    const auth = { ...professor, effectivePermissions: baseline.tela, scopeKind: 'turmas', readOnly: false, roleLabel: 'Professor' }
    baseline.menu.instituicao.forEach((path) => expect(menuPaths({ ...auth, activeWorkspace: null })).toContain(path))
    baseline.menu.curso.forEach((path) => expect(menuPaths({ ...auth, activeWorkspace: { courseId: 'curso', className: '1A' } })).toContain(path))
  })
})

describe('menu Tarefas (fase 3, C7 / P1-e)', () => {
  const inCourse = { activeWorkspace: { courseId: 'curso', className: '1A' } }
  const avaliacoes = (auth) => getAdminNavGroups(auth).find((group) => group.label === 'Avaliações')?.items.map((item) => item.to) || []

  it('aparece em Avaliações para o professor (page.assignments do padrão) e para a Coordenação', () => {
    expect(avaliacoes({ accountRole: 'professor', additionalPermissions: [], ...inCourse })).toContain('/tarefas')
    expect(avaliacoes({ accountRole: 'coordenacao', effectivePermissions: ['page.dashboard', 'page.results', 'page.assignments'], readOnly: true, ...inCourse })).toContain('/tarefas')
  })

  it('não aparece para quem não tem page.assignments (Professor auxiliar, Secretaria) nem fora da turma', () => {
    expect(menuPaths({ accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.monitor', 'page.students'], ...inCourse })).not.toContain('/tarefas')
    expect(menuPaths({ accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.students'], ...inCourse })).not.toContain('/tarefas')
    expect(menuPaths({ accountRole: 'professor', additionalPermissions: [], activeWorkspace: null })).not.toContain('/tarefas')
  })
})

describe('[UC-MENSAGEM-006] menu Mensagens (fase 3, C14 / P5-S7b)', () => {
  const inCourse = { activeWorkspace: { courseId: 'curso', className: '1A' } }
  const item = (auth, count) => getAdminNavGroups(auth, 0, count).flatMap((group) => group.items).find((entry) => entry.to === '/mensagens')

  it('aparece na turma para o professor (page.messages do padrão) e para o administrador, com o número de conversas com mensagem nova', () => {
    expect(item({ accountRole: 'professor', additionalPermissions: [], ...inCourse }, 3)).toMatchObject({ text: 'Mensagens', badge: 3 })
    expect(item({ accountRole: 'admin', ...inCourse }, 0)).toMatchObject({ text: 'Mensagens', badge: 0 })
    expect(ADMIN_PATH_PERMISSIONS['/mensagens']).toBe('page.messages')
  })

  it('não aparece para Professor auxiliar, Secretaria e Coordenação (sem page.messages), com ou sem turma', () => {
    expect(item({ accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.monitor', 'page.students'], ...inCourse }, 1)).toBeUndefined()
    expect(item({ accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.students'], ...inCourse }, 1)).toBeUndefined()
    expect(item({ accountRole: 'coordenacao', effectivePermissions: ['page.dashboard', 'page.results'], readOnly: true, ...inCourse }, 1)).toBeUndefined()
    expect(item({ accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.students'], activeWorkspace: null }, 1)).toBeUndefined()
  })

  it('aparece também sem turma escolhida (modo instituição), com o número somado das turmas, e a tela abre sem o seletor de curso', () => {
    expect(item({ accountRole: 'professor', additionalPermissions: [], activeWorkspace: null }, 2)).toMatchObject({ text: 'Mensagens', badge: 2 })
    expect(item({ accountRole: 'admin', activeWorkspace: null }, 0)).toMatchObject({ text: 'Mensagens' })
    expect(INSTITUTION_PATHS).toContain('/mensagens')
  })
})

describe('[UC-RELATORIO-001] menu Relatórios (fase 3, B14 / P4-S10)', () => {
  it('aparece em Gestão, dentro da turma e no ambiente da instituição, para quem tem reports.view', () => {
    const professor = { accountRole: 'professor', additionalPermissions: [] }
    expect(menuPaths({ ...professor, activeWorkspace: { courseId: 'curso', className: '1A' } })).toContain('/relatorios')
    expect(menuPaths({ ...professor, activeWorkspace: null })).toContain('/relatorios')
    expect(menuPaths({ accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.students', 'reports.view'], activeWorkspace: null })).toContain('/relatorios')
    expect(ADMIN_PATH_PERMISSIONS['/relatorios']).toBe('reports.view')
    expect(INSTITUTION_PATHS).toContain('/relatorios')
  })

  it('não aparece para o Professor auxiliar (sem reports.view)', () => {
    expect(menuPaths({ accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.monitor', 'page.students'], activeWorkspace: { courseId: 'curso', className: '1A' } })).not.toContain('/relatorios')
  })
})

// Menu lateral de verdade (fase 4, B2 = G4-S1; UXI-13, D3 do G4): dentro da turma, o grupo
// "Instituição" aparece recolhível, com o estado guardado no navegador.
const sessao = vi.hoisted(() => ({ auth: null }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: sessao.auth }) }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ branding: { displayName: 'Escola Aurora' } }) }))
vi.mock('../../hooks/useApi', () => ({ useApi: () => ({ data: null, loading: false, error: null, refetch: () => {} }) }))

const NA_TURMA = { activeWorkspace: { courseId: 'TDS', courseName: 'Técnico em TI', className: '1A' } }

function renderMenu(auth, path = '/') {
  sessao.auth = auth
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<Sidebar open onNavigate={() => {}} />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('[UC-NAV-003] menu lateral · grupo Instituição recolhível dentro da turma', () => {
  beforeEach(() => { window.localStorage.clear() })
  afterEach(() => { cleanup(); sessao.auth = null; vi.restoreAllMocks() })

  it('começa fechado; o botão diz o estado e abre os links (Escolas, Contas de acesso, Sistema)', async () => {
    const user = userEvent.setup()
    renderMenu({ accountRole: 'admin', ...NA_TURMA })
    const botao = screen.getByRole('button', { name: 'Instituição' })
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    const lista = document.getElementById(botao.getAttribute('aria-controls'))
    expect(lista).not.toBeNull()
    expect(lista).not.toBeVisible()
    expect(screen.queryByRole('link', { name: 'Contas de acesso' })).toBeNull()
    // As telas da turma continuam à vista, com os nomes novos.
    expect(screen.getByRole('link', { name: 'Alunos da turma' })).toHaveAttribute('href', '/alunos')
    expect(screen.getByRole('link', { name: 'Materiais e liberação' })).toBeInTheDocument()
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    const links = within(lista).getAllByRole('link').map((link) => link.textContent)
    expect(links).toEqual(['Cursos e turmas', 'Diretório de alunos', 'Cadastros encerrados', 'Escolas', 'Identidade visual', 'Contas de acesso', 'Sistema', 'Auditoria', 'Privacidade (LGPD)'])
    expect(window.localStorage.getItem(INSTITUTION_GROUP_STORAGE_KEY)).toBe('1')
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(window.localStorage.getItem(INSTITUTION_GROUP_STORAGE_KEY)).toBe('0')
  })

  it('pelo teclado: Enter no botão abre e o Tab segue para os links do grupo', async () => {
    const user = userEvent.setup()
    renderMenu({ accountRole: 'admin', ...NA_TURMA })
    const botao = screen.getByRole('button', { name: 'Instituição' })
    botao.focus()
    await user.keyboard('{Enter}')
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    await user.tab()
    expect(screen.getByRole('link', { name: 'Cursos e turmas' })).toHaveFocus()
  })

  it('lembra o grupo aberto e abre sozinho quando a tela aberta é dele (aria-current no item)', () => {
    window.localStorage.setItem(INSTITUTION_GROUP_STORAGE_KEY, '1')
    renderMenu({ accountRole: 'admin', ...NA_TURMA })
    expect(screen.getByRole('button', { name: 'Instituição' })).toHaveAttribute('aria-expanded', 'true')
    cleanup()
    window.localStorage.clear()
    renderMenu({ accountRole: 'admin', ...NA_TURMA }, '/escolas/esc_1')
    expect(screen.getByRole('button', { name: 'Instituição' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Escolas' })).toHaveAttribute('aria-current', 'page')
  })

  it('sem armazenamento no navegador (modo privado), o grupo funciona do mesmo jeito', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado') })
    const user = userEvent.setup()
    renderMenu({ accountRole: 'admin', ...NA_TURMA })
    const botao = screen.getByRole('button', { name: 'Instituição' })
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Sistema' })).toBeVisible()
  })

  it('no ambiente da instituição o menu não recolhe nada e o portão se chama "Escolher curso e turma"', () => {
    renderMenu({ accountRole: 'admin', activeWorkspace: null })
    expect(screen.queryByRole('button', { name: 'Instituição' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Escolher curso e turma' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: 'Contas de acesso' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Diretório de alunos' })).toHaveAttribute('href', '/diretorio')
  })
})
