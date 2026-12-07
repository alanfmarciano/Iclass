import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { LumenShell } from './LumenShell'
import { getAdminNavGroups } from './Sidebar'

vi.mock('../ui/ThemeToggle', () => ({ ThemeToggle: () => null }))

// Fase 3, C14 (P5-S7b; FUN-14), revisão da rodada 2: no modo instituição o professor tem só
// 4 itens no menu, e "Mensagens" fica na barra de cima e na de baixo do Lumen. Essas barras
// não desenhavam o número, e o ponto do "Mais" só soma os itens escondidos: o professor não
// via que tinha mensagem nova sem abrir o menu completo.
function renderShell(auth, newMessages, pathname = '/') {
  const groups = getAdminNavGroups(auth, 0, newMessages)
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <LumenShell navGroups={groups} pathname={pathname} onLogout={() => {}}><p>conteúdo</p></LumenShell>
    </MemoryRouter>,
  )
}

const professorSemTurma = { accountRole: 'professor', additionalPermissions: [], activeWorkspace: null }

describe('[UC-MENSAGEM-006] visual Lumen · número de Mensagens nas barras', () => {
  afterEach(() => cleanup())

  it('professor sem turma: Mensagens está nas barras de cima e de baixo com o número', () => {
    renderShell(professorSemTurma, 1)
    const top = screen.getByRole('navigation', { name: 'Navegação principal' })
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    for (const nav of [top, bottom]) {
      const link = within(nav).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
      expect(link).toBeTruthy()
      expect(link).toHaveTextContent('1, 1 conversa com mensagem nova')
    }
    // Nada escondido no menu completo: o "Mais" fica sem o ponto.
    expect(screen.getByRole('button', { name: 'Abrir todos os módulos' })).toBeInTheDocument()
  })

  it('sem mensagem nova, as barras mostram só o nome; com mais de 99, "99+"', () => {
    renderShell(professorSemTurma, 0)
    const top = screen.getByRole('navigation', { name: 'Navegação principal' })
    const link = within(top).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
    expect(link).toHaveTextContent(/^Mensagens$/)
    cleanup()
    renderShell(professorSemTurma, 120)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const many = within(bottom).getAllByRole('link').find((item) => item.getAttribute('href') === '/mensagens')
    expect(many).toHaveTextContent('99+')
    expect(many).toHaveTextContent('120 conversas com mensagem nova')
  })

  it('administrador: Mensagens fica no menu completo e o "Mais" ganha o ponto, como antes', () => {
    renderShell({ accountRole: 'admin', activeWorkspace: null }, 2)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    expect(within(bottom).getAllByRole('link').some((item) => item.getAttribute('href') === '/mensagens')).toBe(false)
    expect(screen.getByRole('button', { name: 'Mais (há novidades no menu)' })).toBeInTheDocument()
  })
})

// Fase 4, F2b (ACS-09), revisão: com o rótulo da barra de baixo no piso de 0,75rem (antes 8 px),
// em 5 colunas "Dashboard" e "Matrículas" não cabem inteiros num celular de 320 px (nem a 360 px
// com a fonte em 125%): quebravam no meio da palavra. Quando a barra fica estreita (@container
// lumen-barra em lumen.css, em rem), um atalho sai dela e continua no menu completo; o "Mais"
// passa a avisar o número dele. Sai o 4º, ou o 3º quando o 4º é a página aberta (rodada 2: o
// aluno em /aluno/provas ficava sem nenhum item marcado na barra). O jsdom não aplica o CSS:
// aqui vale a marcação que o CSS usa; a medida real (5 itens a 360 px, nenhuma palavra quebrada
// de 320 a 414 px, com a fonte em 100% e 125%) fica no test/e2e/fonte-rem.spec.js.
describe('[UC-CONTRASTE-013] visual Lumen · barra de baixo estreita', () => {
  afterEach(() => cleanup())

  const adminNaTurma = { accountRole: 'admin', activeWorkspace: { courseId: 'c1', className: '1DES' } }

  it('só o 4º atalho é opcional (sai da barra estreita); a barra de cima não muda', () => {
    renderShell(adminNaTurma, 0)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const links = within(bottom).getAllByRole('link')
    expect(links).toHaveLength(4)
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, false, true])
    expect(within(screen.getByRole('navigation', { name: 'Navegação principal' })).getAllByRole('link')
      .some((link) => link.classList.contains('lumen-bottom-optional'))).toBe(false)
    // Sem número em lugar nenhum: o "Mais" não ganha ponto nem aviso.
    const mais = within(bottom).getByRole('button', { name: 'Mais' })
    expect(mais.querySelector('.lumen-more-dot')).toBeNull()
  })

  it('4º atalho com número (Mensagens do professor): o "Mais" ganha o ponto e o aviso só da barra estreita', () => {
    renderShell(professorSemTurma, 3)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const quarto = within(bottom).getAllByRole('link')[3]
    expect(quarto).toHaveAttribute('href', '/mensagens')
    expect(quarto).toHaveClass('lumen-bottom-optional')
    const mais = within(bottom).getByRole('button', { name: /^Mais/ })
    expect(mais.querySelector('i.lumen-more-dot.lumen-narrow-only')).not.toBeNull()
    expect(mais.querySelector('.sr-only.lumen-narrow-only')).toHaveTextContent('(há novidades no menu)')
    // Fora da barra estreita o CSS esconde os dois; o ponto de sempre não aparece.
    expect(mais.querySelectorAll('.lumen-more-dot:not(.lumen-narrow-only)')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Abrir todos os módulos' })).toBeInTheDocument()
  })

  it('número num item que só está no menu completo: ponto e aviso de sempre, sem repetir o da barra estreita', () => {
    renderShell({ accountRole: 'admin', activeWorkspace: null }, 2)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const mais = within(bottom).getByRole('button', { name: 'Mais (há novidades no menu)' })
    expect(mais.querySelectorAll('.lumen-more-dot')).toHaveLength(1)
    expect(mais.querySelector('.lumen-narrow-only')).toBeNull()
  })

  it('4º atalho aberto: quem sai da barra estreita é o 3º, e o 4º continua marcado (rodada 2)', () => {
    renderShell(adminNaTurma, 0)
    const quarto = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')[3]
    const rota = quarto.getAttribute('href')
    cleanup()
    renderShell(adminNaTurma, 0, rota)
    const links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, true, false])
    expect(links[3]).toHaveAttribute('href', rota)
    expect(links[3]).toHaveClass('is-active')
  })

  it('aluno em /aluno/provas: Provas fica na barra e marcado; Biblioteca é a que sai quando estreita', () => {
    const navAluno = [{ label: 'Aluno', items: [
      { to: '/aluno', icon: () => null, text: 'Início', end: true },
      { to: '/aluno/modulos', icon: () => null, text: 'Módulos' },
      { to: '/aluno/biblioteca', icon: () => null, text: 'Biblioteca' },
      { to: '/aluno/provas', icon: () => null, text: 'Provas' },
      { to: '/aluno/atividades', icon: () => null, text: 'Atividades' },
    ] }]
    const renderAluno = (pathname) => render(
      <MemoryRouter initialEntries={[pathname]}>
        <LumenShell navGroups={navAluno} pathname={pathname} onLogout={() => {}}><p>conteúdo</p></LumenShell>
      </MemoryRouter>,
    )
    renderAluno('/aluno/provas/abc')
    let links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Início', 'Módulos', 'Biblioteca', 'Provas'])
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, true, false])
    expect(links[3]).toHaveClass('is-active')
    cleanup()
    // Em qualquer outra tela, o opcional volta a ser o 4º.
    renderAluno('/aluno/biblioteca')
    links = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getAllByRole('link')
    expect(links.map((link) => link.classList.contains('lumen-bottom-optional'))).toEqual([false, false, false, true])
    expect(links[2]).toHaveClass('is-active')
  })
})

// Fase 4, B1 (G2-S5; ACS-18 e ACS-11): o menu completo do Lumen usa o mesmo useShellMenu das
// outras cascas (foco no primeiro link, Tab preso, Esc devolve o foco a quem abriu, o do topo
// ou o "Mais"), e o conteúdo fica em <main id="conteudo">, alvo do "Ir para o conteúdo",
// com o foco no título depois de trocar de página.
const NAV = [{ label: 'Aluno', items: [
  { to: '/aluno', icon: () => null, text: 'Início', end: true },
  { to: '/aluno/modulos', icon: () => null, text: 'Módulos' },
  { to: '/aluno/biblioteca', icon: () => null, text: 'Biblioteca' },
  { to: '/aluno/provas', icon: () => null, text: 'Provas' },
  { to: '/aluno/atividades', icon: () => null, text: 'Atividades' },
] }]

function CascaLumen() {
  const { pathname } = useLocation()
  return <LumenShell navGroups={NAV} pathname={pathname} onLogout={() => {}}><Outlet /></LumenShell>
}

function renderLumen(path = '/aluno') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/aluno" element={<CascaLumen />}>
          <Route index element={<h1>Início do aluno</h1>} />
          <Route path="atividades" element={<h1>Atividades do aluno</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('[UC-CASCA-014] visual Lumen · menu completo, "Ir para o conteúdo" e foco no título', () => {
  afterEach(() => cleanup())

  it('abrir pelo botão do topo: foco no primeiro link do painel; Tab preso; Esc devolve o foco ao botão do topo', async () => {
    const user = userEvent.setup()
    renderLumen()
    const topo = screen.getByRole('button', { name: 'Abrir todos os módulos' })
    expect(topo).toHaveAttribute('aria-expanded', 'false')
    expect(topo).toHaveAttribute('aria-controls', 'lumen-navigation-panel')
    await user.click(topo)
    const painel = screen.getByRole('dialog', { name: 'Todos os módulos' })
    expect(within(painel).getByRole('link', { name: 'Início' })).toHaveFocus()
    // Shift+Tab: o X de fechar; mais um: dá a volta até o fim do painel.
    await user.tab({ shift: true })
    expect(within(painel).getByRole('button', { name: 'Fechar menu' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(painel).toContainElement(document.activeElement)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(topo).toHaveFocus()
  })

  it('abrir pelo "Mais" da barra de baixo: o X fecha e devolve o foco ao "Mais"', async () => {
    const user = userEvent.setup()
    renderLumen()
    const mais = within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getByRole('button', { name: 'Mais' })
    await user.click(mais)
    expect(mais).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Fechar menu' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mais).toHaveFocus()
  })

  it('"Ir para o conteúdo" leva ao <main id="conteudo">; escolher uma página no menu fecha e leva o foco ao h1 dela', async () => {
    const user = userEvent.setup()
    renderLumen()
    const pular = screen.getByRole('link', { name: 'Ir para o conteúdo' })
    expect(pular).toHaveAttribute('href', '#conteudo')
    await user.click(pular)
    expect(screen.getByRole('main')).toHaveAttribute('id', 'conteudo')
    expect(screen.getByRole('main')).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Abrir todos os módulos' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Todos os módulos' })).getByRole('link', { name: 'Atividades' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Atividades do aluno' })).toHaveFocus()
  })
})

// Fase 4, B2 (UXI-13): o item do portão passou a se chamar "Escolher curso e turma", o nome
// do h1. Na barra de baixo do celular, numa coluna de 320 px, o nome pedia três linhas e
// ficava cortado (o test/e2e/fonte-rem.spec.js mede): ali vai o shortText "Escolher turma".
// A barra de cima e o menu completo continuam com o nome do menu.
describe('[UC-NAV-001] visual Lumen · rótulo curto só na barra de baixo', () => {
  afterEach(() => cleanup())

  it('administrador sem turma: "Escolher turma" embaixo, "Escolher curso e turma" em cima e no menu completo', async () => {
    const user = userEvent.setup()
    renderShell({ accountRole: 'admin', activeWorkspace: null }, 0)
    const bottom = screen.getByRole('navigation', { name: 'Navegação móvel' })
    const top = screen.getByRole('navigation', { name: 'Navegação principal' })
    expect(within(bottom).getAllByRole('link')[0]).toHaveTextContent(/^Escolher turma$/)
    expect(within(bottom).getAllByRole('link')[0]).toHaveAttribute('href', '/')
    expect(within(top).getAllByRole('link')[0]).toHaveTextContent(/^Escolher curso e turma$/)
    await user.click(screen.getByRole('button', { name: 'Abrir todos os módulos' }))
    expect(within(screen.getByRole('dialog', { name: 'Todos os módulos' })).getByRole('link', { name: 'Escolher curso e turma' })).toHaveAttribute('href', '/')
  })
})

// Fase 4, B5 (G4-S3; UXI-13): a lupa da paleta "Ir para uma tela" no topo do Lumen do painel,
// também no celular (onde não há Ctrl+K). O portal do aluno não a recebe (tem a Busca dele).
describe('[UC-BUSCA-006] visual Lumen · lupa da paleta no topo', () => {
  afterEach(() => cleanup())

  it('com paletteButtonProps a lupa aparece entre as ações do topo, com nome e atalho; sem, não aparece', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    const groups = getAdminNavGroups({ accountRole: 'admin', activeWorkspace: null })
    const props = { onClick, 'aria-label': 'Ir para uma tela', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Control+K Meta+K', title: 'Ir para uma tela (Ctrl+K)' }
    const { unmount } = render(
      <MemoryRouter initialEntries={['/']}>
        <LumenShell navGroups={groups} pathname="/" onLogout={() => {}} paletteButtonProps={props}><p>conteúdo</p></LumenShell>
      </MemoryRouter>,
    )
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    expect(lupa).toHaveClass('lumen-icon-button')
    expect(lupa).toHaveAttribute('aria-keyshortcuts', 'Control+K Meta+K')
    expect(lupa.closest('.lumen-top-actions')).not.toBeNull()
    await user.click(lupa)
    expect(onClick).toHaveBeenCalledTimes(1)
    unmount()
    renderShell(professorSemTurma, 0)
    expect(screen.queryByRole('button', { name: 'Ir para uma tela' })).not.toBeInTheDocument()
  })
})

// Pendência da J0 (fase 4, B5): numa tela que fica só no menu completo (Chamada, dentro da
// turma), nenhum item da barra de baixo aparecia como atual; o "Mais" só era marcado com o
// menu aberto.
describe('[UC-CASCA-021] visual Lumen · "Mais" marcado quando a tela aberta está no menu completo', () => {
  afterEach(() => cleanup())

  const naTurma = { accountRole: 'admin', activeWorkspace: { courseId: 'TDS', className: '1A' } }
  const mais = () => within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getByRole('button', { name: /^Mais/ })

  it('em /chamada o "Mais" fica com a marca de atual (sem aria-current no botão); numa tela da barra, não', () => {
    renderShell(naTurma, 0, '/chamada')
    expect(mais()).toHaveClass('is-active')
    expect(mais()).not.toHaveAttribute('aria-current')
    const barra = screen.getByRole('navigation', { name: 'Navegação móvel' })
    expect(within(barra).queryByRole('link', { current: 'page' })).not.toBeInTheDocument()
    cleanup()
    renderShell(naTurma, 0, '/')
    expect(mais()).not.toHaveClass('is-active')
    expect(within(screen.getByRole('navigation', { name: 'Navegação móvel' })).getByRole('link', { current: 'page' })).toHaveTextContent('Dashboard')
  })

  it('página filha de uma tela do menu completo (ficha do aluno) também marca o "Mais"; tela fora do menu, não', () => {
    renderShell(naTurma, 0, '/alunos/abc')
    expect(mais()).toHaveClass('is-active')
    cleanup()
    renderShell(naTurma, 0, '/minha-conta')
    expect(mais()).not.toHaveClass('is-active')
  })

  // O portal do aluno usa a mesma casca (StudentShell no visual Lumen): a marca vale ali também
  // (B5, ajuste 1: a mudança chegou ao aluno sem teste nem aviso). Os itens abaixo seguem o
  // menu do StudentShell.jsx (os 4 primeiros vão para a barra de baixo).
  it('portal do aluno: em Atividades, Caderno ou Dúvidas (fora dos 4 atalhos) o "Mais" fica marcado, sem aria-current; em Provas e na Busca, não', () => {
    const Icone = () => null
    const menuDoAluno = [{ label: 'Sua jornada', items: [
      { to: '/aluno', icon: Icone, text: 'Início', end: true },
      { to: '/aluno/modulos', icon: Icone, text: 'Módulos' },
      { to: '/aluno/biblioteca', icon: Icone, text: 'Biblioteca' },
      { to: '/aluno/provas', icon: Icone, text: 'Provas' },
      { to: '/aluno/atividades', icon: Icone, text: 'Atividades' },
      { to: '/aluno/caderno', icon: Icone, text: 'Caderno' },
      { to: '/aluno/duvidas', icon: Icone, text: 'Dúvidas' },
      { to: '/aluno/avisos', icon: Icone, text: 'Avisos' },
    ] }]
    const busca = { to: '/aluno/busca', label: 'Buscar', text: 'Busca', icon: Icone }
    const renderAluno = (pathname) => render(
      <MemoryRouter initialEntries={[pathname]}>
        <LumenShell navGroups={menuDoAluno} pathname={pathname} conceptLabel="Portal do Aluno" searchAction={busca} onLogout={() => {}}><p>conteúdo</p></LumenShell>
      </MemoryRouter>,
    )
    const barra = () => screen.getByRole('navigation', { name: 'Navegação móvel' })
    for (const tela of ['/aluno/atividades', '/aluno/caderno', '/aluno/duvidas']) {
      renderAluno(tela)
      expect(mais()).toHaveClass('is-active')
      expect(mais()).not.toHaveAttribute('aria-current')
      expect(within(barra()).queryByRole('link', { current: 'page' })).not.toBeInTheDocument()
      cleanup()
    }
    renderAluno('/aluno/provas')
    expect(mais()).not.toHaveClass('is-active')
    expect(within(barra()).getByRole('link', { current: 'page' })).toHaveTextContent('Provas')
    cleanup()
    // A Busca fica fora do menu (lupa do topo): nada na barra de baixo aparece como atual.
    renderAluno('/aluno/busca')
    expect(mais()).not.toHaveClass('is-active')
    expect(within(barra()).queryByRole('link', { current: 'page' })).not.toBeInTheDocument()
  })
})
