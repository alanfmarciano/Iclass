import { lazy } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, NavLink, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppShell, breadcrumbFor, pageTitleFor } from './AppShell'
import { AdminBreadcrumb, crumbVisibilityClass } from './Topbar'
import { SIDEBAR_FIXED_QUERY } from './Sidebar'
import { PageHeader } from '../ui/PageHeader'
import { setBrandName } from '../../lib/pageTitle'

// Visual da escola: o padrão por omissão; o teste da paleta no Lumen (B5) troca para 'lumen'.
const marca = vi.hoisted(() => ({ interfacePreset: 'classic' }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ interfacePreset: marca.interfacePreset, branding: { displayName: 'Escola Modelo' } }) }))
const reported = vi.hoisted(() => ({ calls: [] }))
vi.mock('../../lib/clientErrors', () => ({ reportClientError: (...args) => { reported.calls.push(args) } }))
vi.mock('../../features/admin/AdminCourseGate', () => ({ AdminCourseGate: ({ children }) => children }))
// A conta da casca (fase 4, B2): a trilha e o título da aba dependem da turma escolhida e do
// que a conta pode abrir. Por padrão, administrador dentro de uma turma.
// logout: o "Sair" do topo e do menu da conta (B4).
const sessao = vi.hoisted(() => ({ auth: null, logout: null }))
const ADMIN_NA_TURMA = { role: 'admin', accountRole: 'admin', activeWorkspace: { courseId: 'TDS', courseName: 'Técnico em TI', className: '1A' } }
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: sessao.auth || ADMIN_NA_TURMA, logout: sessao.logout || (() => {}), clearActiveWorkspace: () => {} }) }))
// O menu lateral de verdade (classes de largura, B4) pede os pedidos de matrícula da turma.
vi.mock('../../hooks/useApi', () => ({ useApi: () => ({ data: null, loading: false, error: null, refetch: () => {} }) }))
// O topo de mentira tem o botão Menu e a trilha de verdade (AdminBreadcrumb do Topbar.jsx).
vi.mock('./Topbar', async () => {
  const actual = await vi.importActual('./Topbar')
  return {
    ...actual,
    // paletteButtonProps (B5): a lupa da paleta "Ir para uma tela".
    Topbar: ({ onMenu, menuButtonProps, breadcrumb, paletteButtonProps }) => (
      <>
        <button type="button" onClick={onMenu} {...menuButtonProps}>Abrir menu</button>
        {paletteButtonProps && <button type="button" {...paletteButtonProps}><span aria-hidden="true">lupa</span></button>}
        <actual.AdminBreadcrumb items={breadcrumb} />
      </>
    ),
  }
})
// O topo de verdade (teste da largura da trilha, B2 ajuste 1) sem o sino, que consulta o
// servidor, e sem o botão de tema, que pede o ThemeProvider.
vi.mock('../ui/NotificationBell', () => ({ NotificationBell: () => <button type="button">Notificações</button> }))
vi.mock('../ui/ThemeToggle', () => ({ ThemeToggle: () => <button type="button">Tema</button> }))
// Menu lateral de mentira com a mesma regra do de verdade (Sidebar.jsx): fechado, fica inerte
// e escondido do leitor de tela; o id e o painel do foco preso vêm da casca. A largura do menu
// fixo (SIDEBAR_FIXED_QUERY) é a de verdade.
vi.mock('./Sidebar', async () => {
  const actual = await vi.importActual('./Sidebar')
  return {
    ...actual,
    Sidebar: ({ open, onNavigate, panelRef }) => (
      <aside data-testid="sidebar" id="menu-principal" ref={panelRef} data-open={open ? 'true' : 'false'} aria-hidden={!open ? 'true' : undefined} inert={!open ? '' : undefined}>
        <NavLink to="/sistema" onClick={onNavigate}>Sistema</NavLink>
        <NavLink to="/" onClick={onNavigate}>Dashboard</NavLink>
      </aside>
    ),
  }
})

function setViewport(desktop) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: desktop, media: query, addEventListener() {}, removeEventListener() {} }))
}

function renderShell() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<p>Página inicial</p>} />
          <Route path="/sistema" element={<button type="button">Limpar estado de prova</button>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('AppShell · menu lateral no celular', () => {
  afterEach(cleanup)

  it('[UC-MANUT-001] a 390 px o menu fecha ao tocar em Sistema e a página fica acessível', async () => {
    setViewport(false)
    const user = userEvent.setup()
    renderShell()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'false')
    await user.click(screen.getByRole('button', { name: 'Abrir menu' }))
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'true')
    await user.click(screen.getByRole('link', { name: 'Sistema' }))
    expect(screen.getByRole('button', { name: 'Limpar estado de prova' })).toBeVisible()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'false')
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).not.toBeInTheDocument()
  })

  it('no computador o menu lateral continua aberto ao navegar', async () => {
    setViewport(true)
    const user = userEvent.setup()
    renderShell()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'true')
    await user.click(screen.getByRole('link', { name: 'Sistema' }))
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'true')
  })
})

describe('[UC-DESEMPENHO-001] AppShell · tela sob demanda', () => {
  afterEach(cleanup)

  it('enquanto o arquivo da tela chega, mostra "Carregando..." dentro do painel, com o menu à vista', async () => {
    setViewport(true)
    let resolveModule
    const pending = new Promise((resolve) => { resolveModule = resolve })
    const TelaSobDemanda = lazy(() => pending)
    render(
      <MemoryRouter initialEntries={['/monitor']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/monitor" element={<TelaSobDemanda />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Carregando...')
    expect(screen.getByTestId('sidebar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir menu' })).toBeInTheDocument()
    await act(async () => { resolveModule({ default: () => <p>Monitor da turma</p> }) })
    expect(await screen.findByText('Monitor da turma')).toBeInTheDocument()
    expect(screen.queryByText('Carregando...')).not.toBeInTheDocument()
  })
})

// Fase 2, H9c (ENG-05): um erro de renderização numa página do professor troca só a
// página pela tela de erro, com o menu à vista, e vai para o registro do servidor.
// Antes, subia até a tela de erro da raiz: o menu sumia e a única saída era recarregar.
function TelaQuebrada() {
  throw new Error("Cannot read properties of undefined (reading 'nome')")
}

describe('[UC-ERRO-002] AppShell · erro de tela dentro do layout', () => {
  afterEach(() => { cleanup(); reported.calls.length = 0 })

  it('mostra a tela de erro só na página, com o menu à vista, e trocar de página pelo menu volta ao normal', async () => {
    setViewport(true)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const user = userEvent.setup()
      render(
        <MemoryRouter initialEntries={['/sistema']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<p>Página inicial</p>} />
              <Route path="/sistema" element={<TelaQuebrada />} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      expect(screen.getByRole('heading', { name: 'Algo deu errado nesta tela' })).toBeVisible()
      expect(screen.getByText('Recarregue a página ou escolha outra opção no menu. O que já foi salvo continua guardado.')).toBeVisible()
      expect(screen.getByTestId('sidebar')).toBeInTheDocument()
      expect(reported.calls).toHaveLength(1)
      expect(reported.calls[0][0]).toBe('admin')
      expect(reported.calls[0][1].message).toMatch(/reading 'nome'/)

      await user.click(screen.getByRole('link', { name: 'Dashboard' }))
      expect(screen.getByText('Página inicial')).toBeVisible()
      expect(screen.queryByText('Algo deu errado nesta tela')).not.toBeInTheDocument()
    } finally {
      consoleError.mockRestore()
    }
  })
})

// Fase 3, C7 (P1-e): a trilha do topo das telas de Tarefas é "Avaliações > Tarefas", como
// Provas, Monitor e Resultados; o formulário (nova e editar) fica debaixo da lista. Fase 4,
// B2: a trilha vem do adminNav.js, com a tela-mãe como link e a tela aberta por último.
const textos = (crumbs) => crumbs.map((crumb) => crumb.text)
describe('AppShell · trilha do topo', () => {
  it('Tarefas, Nova tarefa e Editar tarefa ficam debaixo de Avaliações > Tarefas', () => {
    expect(textos(breadcrumbFor('/tarefas'))).toEqual(['Avaliações', 'Tarefas'])
    expect(textos(breadcrumbFor('/tarefas/nova'))).toEqual(['Avaliações', 'Tarefas', 'Nova tarefa'])
    expect(textos(breadcrumbFor('/tarefas/asg_1_aaaaaa/editar'))).toEqual(['Avaliações', 'Tarefas', 'Editar tarefa'])
    expect(breadcrumbFor('/tarefas/nova')[1]).toEqual({ text: 'Tarefas', to: '/tarefas' })
  })

  it('o resto continua; endereço que não é tela fica sem trilha (nunca "IClass")', () => {
    expect(textos(breadcrumbFor('/provas'))).toEqual(['Avaliações', 'Provas'])
    expect(textos(breadcrumbFor('/resultados/aluno/abc'))).toEqual(['Avaliações', 'Resultados', 'Resultados do aluno'])
    expect(breadcrumbFor('/tarefasx')).toEqual([])
    expect(breadcrumbFor('/qualquer')).toEqual([])
  })
})

describe('[UC-NAV-005] AppShell · trilha com links e aria-current (UXI-13)', () => {
  afterEach(() => { cleanup(); sessao.auth = null })

  function renderEm(path, auth = null) {
    sessao.auth = auth
    setViewport(true)
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<p>Página inicial</p>} />
            <Route path="/alunos" element={<p>Lista da turma</p>} />
            <Route path="/alunos/:id" element={<p>Ficha</p>} />
            <Route path="/admins/:email" element={<p>Conta</p>} />
            <Route path="/provas" element={<p>Provas da turma</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  it('na ficha do aluno: Gestão (texto) > Alunos da turma (link) > Ficha do aluno (atual, sem link)', async () => {
    const user = userEvent.setup()
    renderEm('/alunos/al_1')
    const trilha = screen.getByRole('navigation', { name: 'Trilha' })
    const itens = within(trilha).getAllByRole('listitem')
    expect(itens.map((item) => item.textContent)).toEqual(['Gestão', 'Alunos da turma', 'Ficha do aluno'])
    expect(within(itens[0]).queryByRole('link')).toBeNull()
    expect(within(trilha).getAllByRole('link')).toHaveLength(1)
    const mae = within(trilha).getByRole('link', { name: 'Alunos da turma' })
    expect(mae).toHaveAttribute('href', '/alunos')
    const atual = within(itens[2]).getByText('Ficha do aluno')
    expect(atual).toHaveAttribute('aria-current', 'page')
    expect(within(itens[2]).queryByRole('link')).toBeNull()
    // O link leva à tela-mãe, e a trilha passa a ter só o grupo e a tela aberta.
    await user.click(mae)
    expect(screen.getByText('Lista da turma')).toBeInTheDocument()
    const nova = screen.getByRole('navigation', { name: 'Trilha' })
    expect(within(nova).queryAllByRole('link')).toHaveLength(0)
    expect(within(nova).getByText('Alunos da turma')).toHaveAttribute('aria-current', 'page')
  })

  it('tela-mãe que a conta não abre fica como texto (Contas de acesso para o professor)', () => {
    renderEm('/admins/novo', { role: 'admin', accountRole: 'professor', additionalPermissions: [], activeWorkspace: ADMIN_NA_TURMA.activeWorkspace })
    const trilha = screen.getByRole('navigation', { name: 'Trilha' })
    expect(within(trilha).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Instituição', 'Contas de acesso', 'Nova conta'])
    expect(within(trilha).queryAllByRole('link')).toHaveLength(0)
    cleanup()
    renderEm('/admins/novo')
    expect(within(screen.getByRole('navigation', { name: 'Trilha' })).getByRole('link', { name: 'Contas de acesso' })).toHaveAttribute('href', '/admins')
  })

  it('sem turma escolhida, a tela da turma mostra a trilha e o título da aba do portão', () => {
    setBrandName('Escola Aurora')
    try {
      renderEm('/provas', { role: 'admin', accountRole: 'admin', activeWorkspace: null })
      const trilha = screen.getByRole('navigation', { name: 'Trilha' })
      expect(within(trilha).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Gestão acadêmica', 'Escolher curso e turma'])
      expect(document.title).toBe('Escolher curso e turma · Escola Aurora')
    } finally {
      setBrandName('')
    }
  })

  it('a trilha usa lista e esconde as setas do leitor de tela; sem itens, não desenha nada', () => {
    const { container } = render(<MemoryRouter><AdminBreadcrumb items={[{ text: 'Avaliações' }, { text: 'Provas', to: '/provas', current: true }]} /></MemoryRouter>)
    expect(container.querySelector('nav[aria-label="Trilha"] > ol')).not.toBeNull()
    container.querySelectorAll('svg').forEach((svg) => expect(svg).toHaveAttribute('aria-hidden', 'true'))
    cleanup()
    const vazio = render(<MemoryRouter><AdminBreadcrumb items={[]} /></MemoryRouter>)
    expect(vazio.container).toBeEmptyDOMElement()
  })
})

// Fase 4, B2 ajuste 1 (D4 do G4, UXI-13): entre 640 e 1279 px a trilha nova, de três itens,
// ficava cortada até não dar para ler ("I > C. > Assistente…" a 768 px, "Insti… > Contas d…
// > Nova c…" a 1024), sem title. As classes do Tailwind decidem a largura em que cada parte
// aparece; a medida no navegador fica em test/e2e/casca-acessivel.spec.js.
describe('[UC-NAV-007] trilha legível: escondida abaixo de 1024 px e, até 1279, só a tela-mãe e a tela aberta', () => {
  afterEach(() => { cleanup(); sessao.auth = null })

  const classesDosItens = (trilha) => within(trilha).getAllByRole('listitem').map((item) => item.className.split(/\s+/))

  it('cada item aparece conforme a distância até a tela aberta; o nome inteiro fica no title', () => {
    expect([0, 1, 2, 3, 4].map(crumbVisibilityClass)).toEqual(['flex', 'flex', 'hidden xl:flex', 'hidden 2xl:flex', 'hidden 2xl:flex'])
    render(<MemoryRouter><AdminBreadcrumb items={breadcrumbFor('/resultados/aluno/alu_1/prova/sub_1')} /></MemoryRouter>)
    const trilha = screen.getByRole('navigation', { name: 'Trilha' })
    const itens = within(trilha).getAllByRole('listitem')
    expect(itens.map((item) => item.textContent)).toEqual(['Avaliações', 'Resultados', 'Resultados do aluno', 'Prova corrigida'])
    const classes = classesDosItens(trilha)
    expect(classes[0]).toEqual(expect.arrayContaining(['hidden', '2xl:flex']))
    expect(classes[1]).toEqual(expect.arrayContaining(['hidden', 'xl:flex']))
    for (const lista of classes.slice(2)) {
      expect(lista).toContain('flex')
      expect(lista).not.toContain('hidden')
    }
    // O texto de cada item (grupo, link e tela aberta) leva o nome inteiro no title.
    for (const item of itens) {
      const texto = item.querySelector('a, span')
      expect(texto).toHaveAttribute('title', item.textContent)
    }
    expect(within(trilha).getByRole('link', { name: 'Resultados do aluno' })).toHaveAttribute('href', '/resultados/aluno/alu_1')
  })

  it('tela do menu (dois itens): o grupo e a tela ficam à vista; página filha: o grupo só a partir de 1280 px', () => {
    render(<MemoryRouter><AdminBreadcrumb items={breadcrumbFor('/avisos')} /></MemoryRouter>)
    expect(classesDosItens(screen.getByRole('navigation', { name: 'Trilha' })).map((lista) => lista.includes('hidden'))).toEqual([false, false])
    cleanup()
    render(<MemoryRouter><AdminBreadcrumb items={breadcrumbFor('/admins/novo')} /></MemoryRouter>)
    const trilha = screen.getByRole('navigation', { name: 'Trilha' })
    expect(within(trilha).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Instituição', 'Contas de acesso', 'Nova conta'])
    expect(classesDosItens(trilha).map((lista) => lista.includes('hidden'))).toEqual([true, false, false])
  })

  it('no topo: a trilha só a partir de 1024 px (lg), o selo do papel só a partir de 1280 (xl) e os botões de ícone sem encolher', async () => {
    sessao.auth = ADMIN_NA_TURMA
    const { Topbar: TopbarDeVerdade } = await vi.importActual('./Topbar')
    render(<MemoryRouter><TopbarDeVerdade onMenu={() => {}} breadcrumb={breadcrumbFor('/admins/novo')} /></MemoryRouter>)
    const trilha = screen.getByRole('navigation', { name: 'Trilha' })
    const classesDaTrilha = trilha.className.split(/\s+/)
    expect(classesDaTrilha).toEqual(expect.arrayContaining(['hidden', 'lg:flex']))
    expect(classesDaTrilha).not.toContain('sm:flex')
    const selo = screen.getByText('Administrador')
    expect(selo.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'xl:inline-flex']))
    expect(selo.className).not.toMatch(/(^|\s)lg:inline-flex/)
    expect(screen.getByRole('button', { name: 'Sair' }).className.split(/\s+/)).toContain('shrink-0')
    expect(screen.getByRole('button', { name: 'Tema' }).parentElement.className.split(/\s+/)).toContain('shrink-0')
    // O botão da turma fica um pouco mais estreito entre 1024 e 1279 px.
    expect(screen.getByText('Técnico em TI · 1A').className.split(/\s+/)).toEqual(expect.arrayContaining(['lg:max-w-[10rem]', 'xl:max-w-[11.25rem]']))
  })
})

// matchMedia de mentira que muda de valor e avisa quem ouve (janela que alarga ou estreita).
function fakeViewport(desktop) {
  const listeners = new Set()
  let matches = desktop
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    media: query,
    get matches() { return matches },
    addEventListener: (type, cb) => { if (type === 'change') listeners.add(cb) },
    removeEventListener: (type, cb) => { if (type === 'change') listeners.delete(cb) },
  }))
  return {
    set(value) {
      matches = value
      act(() => { listeners.forEach((cb) => cb({ matches: value })) })
    },
  }
}

function renderShellComTitulos(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<PageHeader title="Dashboard" />} />
          <Route path="/sistema" element={<><PageHeader title="Sistema" /><button type="button">Limpar estado de prova</button></>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

// Fase 4, B1 (G2-S5; ACS-X1, ACS-18, ACS-11, ACS-08): casca do visual padrão acessível.
describe('[UC-CASCA-007] AppShell · menu que acompanha a largura (ACS-X1)', () => {
  afterEach(cleanup)

  it('aberto a 700 px e alargado: o menu lateral fica usável (sem inert nem aria-hidden), sem recarregar', () => {
    const tela = fakeViewport(false)
    renderShell()
    const menu = screen.getByTestId('sidebar')
    expect(menu).toHaveAttribute('inert')
    expect(menu).toHaveAttribute('aria-hidden', 'true')
    tela.set(true)
    expect(menu).toHaveAttribute('data-open', 'true')
    expect(menu).not.toHaveAttribute('inert')
    expect(menu).not.toHaveAttribute('aria-hidden')
    // E o clique num link do menu funciona.
    fireEvent.click(screen.getByRole('link', { name: 'Sistema' }))
    expect(screen.getByRole('button', { name: 'Limpar estado de prova' })).toBeInTheDocument()
  })

  it('gaveta aberta no celular e janela alargada: a gaveta some (sem fundo escuro) e o menu fica fixo; estreitar de novo não reabre', async () => {
    const tela = fakeViewport(false)
    const user = userEvent.setup()
    renderShell()
    await user.click(screen.getByRole('button', { name: 'Abrir menu' }))
    expect(screen.getByRole('button', { name: 'Fechar menu' })).toBeInTheDocument()
    tela.set(true)
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
    expect(screen.getByTestId('sidebar')).not.toHaveAttribute('inert')
    tela.set(false)
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('inert')
  })
})

describe('[UC-CASCA-008] AppShell · botão Menu com estado, foco no menu e Esc (ACS-18)', () => {
  afterEach(cleanup)

  it('aria-expanded e aria-controls; abrir leva o foco ao primeiro link; Esc fecha e devolve o foco ao botão', async () => {
    fakeViewport(false)
    const user = userEvent.setup()
    renderShell()
    const botao = screen.getByRole('button', { name: 'Abrir menu' })
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveAttribute('aria-controls', 'menu-principal')
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Sistema' })).toHaveFocus()
    // Com a gaveta aberta, o resto da tela fica inerte (o leitor de tela fica no menu).
    expect(screen.getByRole('main', { hidden: true }).parentElement).toHaveAttribute('inert')
    await user.tab()
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Sistema' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveFocus()
    expect(screen.getByRole('main').parentElement).not.toHaveAttribute('inert')
  })
})

describe('[UC-CASCA-009] AppShell · "Ir para o conteúdo", título da aba e foco no título (ACS-11)', () => {
  afterEach(() => { cleanup(); setBrandName('') })

  it('o primeiro Tab é "Ir para o conteúdo", que leva o foco ao <main id="conteudo">', async () => {
    fakeViewport(true)
    const user = userEvent.setup()
    renderShellComTitulos()
    await user.tab()
    const pular = screen.getByRole('link', { name: 'Ir para o conteúdo' })
    expect(pular).toHaveFocus()
    expect(pular).toHaveAttribute('href', '#conteudo')
    await user.keyboard('{Enter}')
    const main = screen.getByRole('main')
    expect(main).toHaveAttribute('id', 'conteudo')
    expect(main).toHaveFocus()
  })

  it('o título da aba é o da tela com o nome da escola, e o foco vai para o h1 da tela nova', async () => {
    fakeViewport(true)
    setBrandName('Escola Aurora')
    const user = userEvent.setup()
    renderShellComTitulos()
    expect(document.title).toBe('Dashboard · Escola Aurora')
    // Abrir a casca não mexe no foco (o Tab começa pelo link de pular).
    expect(document.body).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Sistema' }))
    expect(document.title).toBe('Sistema · Escola Aurora')
    expect(screen.getByRole('heading', { level: 1, name: 'Sistema' })).toHaveFocus()
  })

  it('a tela sem PageHeader fica com o nome dela no menu; endereço sem trilha, só a escola', () => {
    expect(pageTitleFor('/alunos')).toBe('Alunos da turma')
    expect(pageTitleFor('/tarefas/nova')).toBe('Nova tarefa')
    expect(pageTitleFor('/qualquer')).toBe('')
    fakeViewport(true)
    setBrandName('Escola Aurora')
    renderShell()
    expect(document.title).toBe('Dashboard · Escola Aurora')
  })
})

// ACS-08: com 'both', o transform do fim da animação de entrada ficava valendo e prendia os
// position: fixed da página (fundo de diálogo, aviso no rodapé) à coluna do conteúdo.
describe('[UC-CASCA-010] animação de entrada sem transform depois do fim (ACS-08)', () => {
  const css = (arquivo) => readFileSync(join(__dirname, arquivo), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

  it('.app-enter e .stagger-grid usam fill-mode backwards (index.css e lumen.css), nunca both ou forwards', () => {
    const index = css('../../index.css')
    const lumen = css('../../styles/lumen.css')
    const regras = [
      [index, /\.app-enter\s*\{([^}]*)\}/g],
      [index, /\.stagger-grid\s*>\s*\*\s*\{([^}]*)\}/g],
      [lumen, /\.app-enter\s*\{([^}]*)\}/g],
    ]
    for (const [arquivo, regra] of regras) {
      const blocos = [...arquivo.matchAll(regra)].map((m) => m[1])
      expect(blocos.length).toBeGreaterThan(0)
      for (const corpo of blocos) {
        expect(corpo).toMatch(/animation:[^;]*\bbackwards\b/)
        expect(corpo).not.toMatch(/\b(?:both|forwards)\b/)
      }
    }
  })
})

// matchMedia de mentira pela largura da janela (fase 4, B4): '(min-width: Npx)' vale quando a
// janela tem N px ou mais; set(largura) alarga ou estreita a janela e avisa quem ouve.
function fakeWidth(initial) {
  let width = initial
  const lists = new Map()
  const matchesFor = (query) => {
    const min = /min-width:\s*(\d+)px/.exec(String(query))
    return min ? width >= Number(min[1]) : false
  }
  window.matchMedia = vi.fn().mockImplementation((query) => {
    if (!lists.has(query)) {
      const listeners = new Set()
      lists.set(query, {
        listeners,
        list: {
          media: query,
          get matches() { return matchesFor(query) },
          addEventListener: (type, cb) => { if (type === 'change') listeners.add(cb) },
          removeEventListener: (type, cb) => { if (type === 'change') listeners.delete(cb) },
        },
      })
    }
    return lists.get(query).list
  })
  return {
    queries: () => [...lists.keys()],
    set(next) {
      width = next
      act(() => { lists.forEach(({ listeners }, query) => listeners.forEach((cb) => cb({ matches: matchesFor(query) }))) })
    },
  }
}

const classesDe = (el) => String(el.className).split(/\s+/)

// Fase 4, B4 (G4-S2; UXI-06, decisão D7 do G4): o menu lateral do painel ficava fixo a partir
// de 768 px e tomava 272 px: num tablet sobravam 496 px para a página, e as telas largas rolavam
// de lado. Agora ele fica fixo só a partir de 1024 px; abaixo disso é a gaveta do botão Menu.
// A medida no navegador fica em test/e2e/painel-layout.spec.js.
describe('[UC-LAYOUT-002] AppShell · menu lateral fixo só a partir de 1024 px (UXI-06)', () => {
  afterEach(cleanup)

  it('a 768 e a 1000 px o menu é a gaveta fechada (inerte), que o botão Menu abre; a 1024 px ele fica fixo', async () => {
    for (const largura of [768, 1000]) {
      fakeWidth(largura)
      const user = userEvent.setup()
      renderShell()
      const menu = screen.getByTestId('sidebar')
      expect(menu, `${largura} px`).toHaveAttribute('data-open', 'false')
      expect(menu).toHaveAttribute('inert')
      expect(menu).toHaveAttribute('aria-hidden', 'true')
      await user.click(screen.getByRole('button', { name: 'Abrir menu' }))
      expect(menu).toHaveAttribute('data-open', 'true')
      expect(menu).not.toHaveAttribute('inert')
      // O fundo escurecido da gaveta vale até 1023 px (some com o menu fixo).
      const fundo = screen.getByRole('button', { name: 'Fechar menu' })
      expect(classesDe(fundo)).toContain('lg:hidden')
      expect(classesDe(fundo)).not.toContain('md:hidden')
      cleanup()
    }
    fakeWidth(1024)
    renderShell()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-open', 'true')
    expect(screen.getByTestId('sidebar')).not.toHaveAttribute('inert')
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
  })

  it('a casca pergunta pela largura do menu fixo e acompanha a janela: alargar fixa o menu, estreitar volta à gaveta', () => {
    expect(SIDEBAR_FIXED_QUERY).toBe('(min-width: 1024px)')
    const tela = fakeWidth(900)
    renderShell()
    expect(tela.queries()).toContain(SIDEBAR_FIXED_QUERY)
    expect(tela.queries()).not.toContain('(min-width: 768px)')
    const menu = screen.getByTestId('sidebar')
    expect(menu).toHaveAttribute('inert')
    tela.set(1280)
    expect(menu).toHaveAttribute('data-open', 'true')
    expect(menu).not.toHaveAttribute('inert')
    expect(menu).not.toHaveAttribute('aria-hidden')
    tela.set(800)
    expect(menu).toHaveAttribute('data-open', 'false')
    expect(menu).toHaveAttribute('inert')
  })
})

// Fase 4, B4 (G4-S2; UXI-06, decisão D8 do G4): a 768 px o topo rolava de lado e empurrava o
// "Sair" para fora da tela. As classes do Tailwind decidem a largura em que cada peça aparece.
describe('[UC-LAYOUT-003] topo compacto e menu lateral de verdade com as classes de 1024 px (UXI-06)', () => {
  afterEach(() => { cleanup(); sessao.auth = null; sessao.logout = null })

  it('menu lateral: fixo na lateral (lg:static) só a partir de 1024 px; abaixo, fora da tela enquanto fechado', async () => {
    const { Sidebar: SidebarDeVerdade } = await vi.importActual('./Sidebar')
    render(<MemoryRouter><SidebarDeVerdade open={false} onNavigate={() => {}} /></MemoryRouter>)
    const menu = document.getElementById('menu-principal')
    expect(classesDe(menu)).toEqual(expect.arrayContaining(['fixed', 'lg:static', 'lg:translate-x-0', '-translate-x-full']))
    expect(classesDe(menu)).not.toContain('md:static')
    expect(classesDe(menu)).not.toContain('md:translate-x-0')
    expect(menu).toHaveAttribute('inert')
  })

  it('topo: botão Menu até 1023 px; "Sair" de ícone só a partir de 1024 px e, abaixo, pelo menu da conta; botão da turma com o nome inteiro no title', async () => {
    const logout = vi.fn()
    sessao.auth = ADMIN_NA_TURMA
    sessao.logout = logout
    const { Topbar: TopbarDeVerdade } = await vi.importActual('./Topbar')
    const user = userEvent.setup()
    render(<MemoryRouter><TopbarDeVerdade onMenu={() => {}} breadcrumb={breadcrumbFor('/')} /></MemoryRouter>)
    const menu = screen.getByRole('button', { name: 'Menu' })
    expect(classesDe(menu)).toEqual(expect.arrayContaining(['lg:hidden', 'shrink-0']))
    expect(classesDe(menu)).not.toContain('md:hidden')
    const sair = screen.getByRole('button', { name: 'Sair' })
    expect(classesDe(sair)).toEqual(expect.arrayContaining(['hidden', 'lg:grid', 'shrink-0']))
    expect(classesDe(sair)).not.toContain('grid')
    // O "Sair" de ícone também sai da sessão (a partir de 1024 px).
    await user.click(sair)
    expect(logout).toHaveBeenCalledTimes(1)
    // Abaixo de 1024 px, o "Sair" fica no menu da conta (avatar), que aparece em toda largura.
    const conta = screen.getByRole('button', { name: /^Menu da conta/ })
    expect(classesDe(conta)).not.toContain('hidden')
    await user.click(conta)
    await user.click(screen.getByRole('menuitem', { name: 'Sair' }))
    expect(logout).toHaveBeenCalledTimes(2)
    // O nome do curso e da turma fica numa linha (com "...") e inteiro no title.
    const turma = screen.getByTitle('Trocar curso ou turma: Técnico em TI · 1A')
    expect(turma).toHaveTextContent('Técnico em TI · 1A')
    expect(classesDe(screen.getByText('Técnico em TI · 1A'))).toContain('truncate')
  })
})

// Fase 4, B5 (G4-S3; UXI-13, decisão D6 e contrato C15 do G4): antes não havia Ctrl+K no painel.
// A casca liga o atalho e a lupa do topo nos dois visuais; os destinos são os do menu da conta.
describe('[UC-BUSCA-006] AppShell · paleta Ctrl+K e lupa do topo nos dois visuais', () => {
  afterEach(() => { cleanup(); sessao.auth = null; marca.interfacePreset = 'classic' })

  function renderComPaleta(path = '/') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<p>Página inicial</p>} />
            <Route path="/sistema" element={<h1>Sistema</h1>} />
            <Route path="/chamada" element={<h1>Chamada</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  it('visual padrão: Ctrl+K abre "Ir para uma tela" com o menu da conta; Enter leva à tela e o foco vai para o título dela', async () => {
    setViewport(true)
    const user = userEvent.setup()
    renderComPaleta('/')
    await user.keyboard('{Control>}k{/Control}')
    const caixa = screen.getByRole('dialog', { name: 'Ir para uma tela' })
    const campo = within(caixa).getByRole('combobox', { name: 'Nome da tela' })
    expect(campo).toHaveFocus()
    const nomes = within(caixa).getAllByRole('option').map((el) => el.getAttribute('aria-label'))
    expect(nomes).toContain('Contas de acesso, Instituição')
    expect(nomes).toContain('Chamada, Gestão')
    await user.type(campo, 'chamada')
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog', { name: 'Ir para uma tela' })).not.toBeInTheDocument()
    const titulo = await screen.findByRole('heading', { level: 1, name: 'Chamada' })
    await waitFor(() => expect(titulo).toHaveFocus())
  })

  it('visual padrão: a lupa do topo abre a paleta e o Esc devolve o foco a ela; o professor não vê Contas de acesso', async () => {
    setViewport(false)
    sessao.auth = { role: 'admin', accountRole: 'professor', additionalPermissions: [], activeWorkspace: ADMIN_NA_TURMA.activeWorkspace }
    const user = userEvent.setup()
    renderComPaleta('/')
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    expect(lupa).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K')
    await user.click(lupa)
    const caixa = screen.getByRole('dialog', { name: 'Ir para uma tela' })
    const nomes = within(caixa).getAllByRole('option').map((el) => el.getAttribute('aria-label'))
    expect(nomes.some((nome) => nome.startsWith('Contas de acesso'))).toBe(false)
    expect(nomes).toContain('Chamada, Gestão')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(lupa).toHaveFocus()
  })

  it('o topo de verdade desenha a lupa só quando a casca passa paletteButtonProps, em toda largura', async () => {
    sessao.auth = ADMIN_NA_TURMA
    const { Topbar: TopbarDeVerdade } = await vi.importActual('./Topbar')
    const onClick = vi.fn()
    const { unmount } = render(<MemoryRouter><TopbarDeVerdade onMenu={() => {}} breadcrumb={breadcrumbFor('/')} paletteButtonProps={{ onClick, 'aria-label': 'Ir para uma tela', 'aria-keyshortcuts': 'Control+K Meta+K', title: 'Ir para uma tela (Ctrl+K)' }} /></MemoryRouter>)
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    expect(lupa).toHaveAttribute('type', 'button')
    expect(classesDe(lupa)).toEqual(expect.arrayContaining(['grid', 'shrink-0']))
    expect(classesDe(lupa)).not.toContain('hidden')
    fireEvent.click(lupa)
    expect(onClick).toHaveBeenCalledTimes(1)
    unmount()
    render(<MemoryRouter><TopbarDeVerdade onMenu={() => {}} breadcrumb={breadcrumbFor('/')} /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: 'Ir para uma tela' })).not.toBeInTheDocument()
  })

  it('visual Lumen: a lupa fica no topo do Lumen e o Ctrl+K abre a mesma paleta', async () => {
    marca.interfacePreset = 'lumen'
    setViewport(true)
    const user = userEvent.setup()
    renderComPaleta('/')
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    expect(lupa).toHaveClass('lumen-icon-button')
    await user.click(lupa)
    expect(screen.getByRole('dialog', { name: 'Ir para uma tela' })).toBeInTheDocument()
    await user.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog', { name: 'Ir para uma tela' })).not.toBeInTheDocument()
    expect(lupa).toHaveFocus()
    await user.keyboard('{Control>}k{/Control}')
    await user.type(screen.getByRole('combobox', { name: 'Nome da tela' }), 'sistema')
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { level: 1, name: 'Sistema' })).toBeInTheDocument()
  })
})
