import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Outlet, Route, RouterProvider, Routes, createMemoryRouter, useBlocker, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  COUNT_ANNOUNCE_DELAY_MS,
  CommandPalette,
  PALETTE_KEYSHORTCUTS,
  filterDestinations,
  isPaletteShortcut,
  optionLabel,
  paletteDestinations,
  resultsMessage,
  useCommandPalette,
  wantsLocalShortcut,
} from './CommandPalette'
import { adminNavGroups } from './adminNav'
import { Modal } from '../ui/Modal'
import { NotificationBell } from '../ui/NotificationBell'
import { AccountMenu } from './AccountMenu'
import { ANNOUNCE_DELAY_MS } from '../../lib/announce'

// Paleta Ctrl+K do painel (fase 4, B5 = G4-S3; UXI-13, decisão D6 e contrato C15 do G4). Antes
// não havia atalho nenhum: o professor achava a tela só pelo menu de dois níveis.

const NA_TURMA = { courseId: 'TDS', courseName: 'Técnico em TI', className: '1A' }
const ADMIN = { role: 'admin', accountRole: 'admin', activeWorkspace: NA_TURMA }
const PROFESSOR = { role: 'admin', accountRole: 'professor', additionalPermissions: [], activeWorkspace: NA_TURMA }

// Uma casca mínima: o atalho e a caixa da paleta, a lupa, a tela aberta e campos da página.
// withMenus: os menus suspensos do topo de verdade (menu da conta e sino, sem consultar o
// servidor: endpoint vazio).
function Casca({ groups, withModal = false, withMenus = false }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const palette = useCommandPalette({ pathname })
  return (
    <>
      <p data-testid="tela">{pathname}</p>
      <button type="button" onClick={() => navigate('/avisos')}>Voltar para Avisos</button>
      <input aria-label="Busca da página" />
      <input aria-label="Campo com atalho próprio" data-ctrl-k="local" />
      <div data-ctrl-k="local"><textarea aria-label="Texto do editor" /></div>
      <button type="button" {...palette.triggerProps}><span aria-hidden="true">lupa</span></button>
      {withMenus && (
        <>
          <NotificationBell endpoint={null} />
          <AccountMenu name="Ana Administradora" email="ana@escola.local" detail="Administrador" onLogout={() => {}} />
        </>
      )}
      <Modal open={withModal} onClose={() => {}} title="Janela da página"><button type="button">Dentro da janela</button></Modal>
      <CommandPalette open={palette.open} onClose={palette.closePalette} groups={groups} />
    </>
  )
}

function renderPalette({ auth = ADMIN, path = '/chamada', withModal = false, withMenus = false } = {}) {
  const user = userEvent.setup()
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<Casca groups={adminNavGroups(auth)} withModal={withModal} withMenus={withMenus} />} />
      </Routes>
    </MemoryRouter>,
  )
  return { user, ...view }
}

const dialog = () => screen.queryByRole('dialog', { name: 'Ir para uma tela' })
const campo = () => screen.getByRole('combobox', { name: 'Nome da tela' })
const opcoes = () => within(screen.getByRole('listbox', { name: 'Telas' })).getAllByRole('option')
const nomes = () => opcoes().map((el) => el.getAttribute('aria-label'))
const ativa = () => document.getElementById(campo().getAttribute('aria-activedescendant'))
const anuncio = () => document.querySelector('[data-anunciador="polite"]')?.textContent || ''

describe('[UC-BUSCA-004] paleta Ctrl+K: combobox com os destinos do menu (UXI-13)', () => {
  afterEach(cleanup)

  it('Ctrl+K abre a caixa com o foco no combobox e as telas do menu na ordem do menu; a primeira já vem ativa', async () => {
    const { user } = renderPalette()
    expect(dialog()).not.toBeInTheDocument()
    await user.click(screen.getByRole('textbox', { name: 'Busca da página' }))
    await user.keyboard('{Control>}k{/Control}')
    expect(dialog()).toBeInTheDocument()
    expect(dialog()).toHaveAttribute('aria-modal', 'true')
    expect(campo()).toHaveFocus()
    expect(campo()).toHaveAttribute('aria-expanded', 'true')
    expect(campo()).toHaveAttribute('aria-autocomplete', 'list')
    expect(campo()).toHaveAttribute('aria-controls', screen.getByRole('listbox').id)
    expect(campo()).toHaveAccessibleDescription('Digite parte do nome da tela. As setas escolhem, Enter abre e Esc fecha.')
    // Os mesmos destinos do menu da conta (adminNav), com o grupo no nome lido.
    const esperado = adminNavGroups(ADMIN).flatMap((group) => group.items.map((item) => (group.label === item.text ? item.text : `${item.text}, ${group.label}`)))
    expect(nomes()).toEqual(esperado)
    expect(nomes()).toContain('Contas de acesso, Instituição')
    expect(nomes()[0]).toBe('Dashboard, Visão geral')
    expect(ativa()).toBe(opcoes()[0])
    expect(opcoes()[0]).toHaveAttribute('aria-selected', 'true')
    expect(opcoes().filter((el) => el.getAttribute('aria-selected') === 'true')).toHaveLength(1)
  })

  it('Cmd+K (Mac) também abre, e Ctrl+K de novo fecha e devolve o foco', async () => {
    const { user } = renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    await user.click(busca)
    await user.keyboard('{Meta>}k{/Meta}')
    expect(campo()).toHaveFocus()
    await user.keyboard('{Control>}k{/Control}')
    expect(dialog()).not.toBeInTheDocument()
    expect(busca).toHaveFocus()
    // Com Caps Lock (K maiúsculo) vale igual.
    await user.keyboard('{Control>}K{/Control}')
    expect(dialog()).toBeInTheDocument()
  })

  it('a lupa abre a paleta e diz o atalho; Esc fecha e devolve o foco à lupa', async () => {
    const { user } = renderPalette()
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    expect(lupa).toHaveAttribute('aria-haspopup', 'dialog')
    expect(lupa).toHaveAttribute('aria-keyshortcuts', PALETTE_KEYSHORTCUTS)
    expect(lupa.getAttribute('title')).toMatch(/^Ir para uma tela \((Ctrl\+K|⌘K)\)$/)
    await user.click(lupa)
    expect(campo()).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(dialog()).not.toBeInTheDocument()
    expect(lupa).toHaveFocus()
    expect(screen.getByTestId('tela')).toHaveTextContent('/chamada')
  })

  it('digitar filtra pelo textSearch: sem acento e com as palavras no nome ou no grupo', async () => {
    const { user } = renderPalette()
    await user.keyboard('{Control>}k{/Control}')
    await user.type(campo(), 'forum')
    expect(nomes()).toEqual(['Fórum e dúvidas, Gestão'])
    await user.clear(campo())
    await user.type(campo(), 'DÚVIDAS')
    expect(nomes()).toEqual(['Fórum e dúvidas, Gestão'])
    await user.clear(campo())
    // "alunos" está em duas telas; com o grupo, sobra a da turma.
    await user.type(campo(), 'alunos')
    expect(nomes()).toEqual(['Alunos da turma, Gestão', 'Diretório de alunos, Instituição'])
    await user.type(campo(), ' gestao')
    expect(nomes()).toEqual(['Alunos da turma, Gestão'])
  })

  it('o melhor resultado vem primeiro: o nome que começa com o termo, depois a palavra que começa, depois o resto', async () => {
    const { user } = renderPalette()
    await user.keyboard('{Control>}k{/Control}')
    // Na ordem do menu, Editor de conteúdo (Conteúdo) vinha antes de Diretório (Instituição).
    await user.type(campo(), 'di')
    expect(nomes()).toEqual(['Diretório de alunos, Instituição', 'Editor de conteúdo, Conteúdo', 'Auditoria, Instituição'])
    expect(ativa()).toHaveAttribute('aria-label', 'Diretório de alunos, Instituição')
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('tela')).toHaveTextContent('/diretorio')
  })

  it('as setas mudam a opção ativa (aria-activedescendant e aria-selected) e dão a volta; Enter abre a tela e fecha a caixa', async () => {
    const { user } = renderPalette({ path: '/' })
    await user.keyboard('{Control>}k{/Control}')
    await user.type(campo(), 'mat')
    expect(nomes()).toEqual(['Matrículas, Visão geral', 'Materiais e liberação, Conteúdo', 'Biblioteca de materiais, Conteúdo'])
    await user.keyboard('{ArrowDown}')
    expect(ativa()).toHaveAttribute('aria-label', 'Materiais e liberação, Conteúdo')
    expect(ativa()).toHaveAttribute('aria-selected', 'true')
    expect(opcoes()[0]).toHaveAttribute('aria-selected', 'false')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(ativa()).toHaveAttribute('aria-label', 'Matrículas, Visão geral')
    await user.keyboard('{ArrowUp}')
    expect(ativa()).toHaveAttribute('aria-label', 'Biblioteca de materiais, Conteúdo')
    expect(campo()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByTestId('tela')).toHaveTextContent('/biblioteca')
  })

  it('escrever de novo volta a ativa para o primeiro resultado', async () => {
    const { user } = renderPalette()
    await user.keyboard('{Control>}k{/Control}')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(ativa()).toBe(opcoes()[2])
    await user.type(campo(), 'c')
    expect(ativa()).toBe(opcoes()[0])
  })

  it('o clique numa opção abre a tela; a tela que já está aberta só fecha e devolve o foco', async () => {
    const { user } = renderPalette()
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    await user.click(lupa)
    await user.type(campo(), 'chamada')
    await user.click(screen.getByRole('option', { name: 'Chamada, Gestão' }))
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByTestId('tela')).toHaveTextContent('/chamada')
    expect(lupa).toHaveFocus()
    await user.click(lupa)
    await user.type(campo(), 'avisos')
    await user.click(screen.getByRole('option', { name: 'Avisos, Gestão' }))
    expect(screen.getByTestId('tela')).toHaveTextContent('/avisos')
    // Trocou de tela: o foco não volta para a lupa (vai para o título da tela nova, useRouteFocus).
    expect(lupa).not.toHaveFocus()
  })

  // As esperas do anúncio passam no relógio falso (regra do A23: teste sem pausa de verdade),
  // com fireEvent no lugar do userEvent. avancar(ms): o tempo anda e o React aplica o que mudou.
  const avancar = (ms) => act(() => { vi.advanceTimersByTime(ms) })

  it('sem resultado: a lista some, aria-expanded fica false e a contagem é lida quando para de digitar', () => {
    vi.useFakeTimers()
    try {
      renderPalette()
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true })
      // Digitando "chamada" letra a letra (100 ms entre elas), nada é lido.
      let texto = ''
      for (const letra of 'chamada') {
        texto += letra
        fireEvent.change(campo(), { target: { value: texto } })
        avancar(100)
      }
      expect(anuncio()).toBe('')
      avancar(COUNT_ANNOUNCE_DELAY_MS - 100 - 1)
      expect(anuncio()).toBe('')
      // Parou de digitar: a contagem vem (pelo anunciador único).
      avancar(1 + ANNOUNCE_DELAY_MS)
      expect(anuncio()).toBe('1 tela encontrada')
      fireEvent.change(campo(), { target: { value: 'chamadaxyz' } })
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(campo()).toHaveAttribute('aria-expanded', 'false')
      expect(campo()).not.toHaveAttribute('aria-controls')
      expect(campo()).not.toHaveAttribute('aria-activedescendant')
      expect(screen.getByText('Nenhuma tela com esse nome. Confira a palavra ou procure no menu.')).toBeInTheDocument()
      avancar(COUNT_ANNOUNCE_DELAY_MS + ANNOUNCE_DELAY_MS)
      expect(anuncio()).toBe('Nenhuma tela encontrada')
      // Enter sem resultado não faz nada.
      fireEvent.keyDown(campo(), { key: 'Enter', code: 'Enter' })
      expect(dialog()).toBeInTheDocument()
      fireEvent.change(campo(), { target: { value: '' } })
      avancar(COUNT_ANNOUNCE_DELAY_MS + ANNOUNCE_DELAY_MS)
      expect(anuncio()).toBe(`${opcoes().length} telas encontradas`)
    } finally {
      vi.useRealTimers()
    }
  })

  it('abrir não anuncia nada além da caixa (a contagem só depois de digitar)', () => {
    vi.useFakeTimers()
    try {
      renderPalette()
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true })
      expect(dialog()).toBeInTheDocument()
      // Passado o tempo da contagem e o do anunciador, nada foi lido.
      avancar(COUNT_ANNOUNCE_DELAY_MS + ANNOUNCE_DELAY_MS + 50)
      expect(anuncio()).toBe('')
      // O mesmo relógio lê a contagem logo que se digita (o silêncio acima não é por falta de tempo).
      fireEvent.change(campo(), { target: { value: 'chamada' } })
      avancar(COUNT_ANNOUNCE_DELAY_MS + ANNOUNCE_DELAY_MS)
      expect(anuncio()).toBe('1 tela encontrada')
    } finally {
      vi.useRealTimers()
    }
  })

  it('Tab e Shift+Tab ficam dentro da caixa (campo e Fechar); o Fechar fecha e devolve o foco', async () => {
    const { user } = renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    await user.click(busca)
    await user.keyboard('{Control>}k{/Control}')
    const fechar = within(dialog()).getByRole('button', { name: 'Fechar' })
    await user.tab()
    expect(fechar).toHaveFocus()
    await user.tab()
    expect(campo()).toHaveFocus()
    await user.tab({ shift: true })
    expect(fechar).toHaveFocus()
    // Esc também vale com o foco no Fechar.
    await user.keyboard('{Escape}')
    expect(dialog()).not.toBeInTheDocument()
    expect(busca).toHaveFocus()
  })

  it('o fundo escurecido fecha e devolve o foco', async () => {
    const { user } = renderPalette()
    const lupa = screen.getByRole('button', { name: 'Ir para uma tela' })
    await user.click(lupa)
    fireEvent.click(dialog().previousElementSibling)
    expect(dialog()).not.toBeInTheDocument()
    expect(lupa).toHaveFocus()
  })

  it('abrir de novo começa sem termo e com a primeira tela ativa', async () => {
    const { user } = renderPalette()
    await user.keyboard('{Control>}k{/Control}')
    await user.type(campo(), 'sist')
    await user.keyboard('{Escape}')
    await user.keyboard('{Control>}k{/Control}')
    expect(campo()).toHaveValue('')
    expect(ativa()).toBe(opcoes()[0])
  })

  it('trocar de tela com a caixa aberta (voltar do navegador) fecha a paleta sem mexer no foco', async () => {
    const { user } = renderPalette()
    const voltar = screen.getByRole('button', { name: 'Voltar para Avisos' })
    await user.keyboard('{Control>}k{/Control}')
    // A navegação que não passa pela paleta (o botão está atrás do fundo, o clique é do teste).
    fireEvent.click(voltar)
    expect(screen.getByTestId('tela')).toHaveTextContent('/avisos')
    expect(dialog()).not.toBeInTheDocument()
    expect(campo).toThrow()
  })

  it('navegação segurada pela guarda de mudanças não salvas: a caixa fica por baixo do diálogo e "Continuar aqui" volta ao campo da paleta', async () => {
    // Uma tela com texto não salvo, que segura a saída como a Correção (useBlocker).
    function TelaComRascunho() {
      const blocker = useBlocker(true)
      return (
        <>
          <h1>Corrigir provas</h1>
          <Modal open={blocker.state === 'blocked'} onClose={() => blocker.reset()} title="Sair sem salvar?">
            <button type="button" onClick={() => blocker.reset()}>Continuar aqui</button>
            <button type="button" onClick={() => blocker.proceed()}>Sair sem salvar</button>
          </Modal>
        </>
      )
    }
    function CascaDeDados() {
      const { pathname } = useLocation()
      const palette = useCommandPalette({ pathname })
      return (
        <>
          <p data-testid="tela">{pathname}</p>
          <button type="button" {...palette.triggerProps}><span aria-hidden="true">lupa</span></button>
          <Outlet />
          <CommandPalette open={palette.open} onClose={palette.closePalette} groups={adminNavGroups(ADMIN)} />
        </>
      )
    }
    const router = createMemoryRouter([{ element: <CascaDeDados />, children: [
      { path: '/resultados/correcao', element: <TelaComRascunho /> },
      { path: '/avisos', element: <h1>Avisos</h1> },
    ] }], { initialEntries: ['/resultados/correcao'] })
    const user = userEvent.setup()
    render(<RouterProvider router={router} />)
    await user.click(screen.getByRole('button', { name: 'Ir para uma tela' }))
    await user.type(campo(), 'avisos')
    await user.keyboard('{Enter}')
    // A guarda segurou: a tela não trocou, o diálogo dela aparece e a paleta continua aberta.
    const guarda = await screen.findByRole('dialog', { name: 'Sair sem salvar?' })
    expect(screen.getByTestId('tela')).toHaveTextContent('/resultados/correcao')
    expect(dialog()).toBeInTheDocument()
    await user.click(within(guarda).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(campo()).toHaveFocus())
    expect(campo()).toHaveValue('avisos')
    // Agora sai de verdade: a tela troca e a paleta fecha com ela.
    await user.keyboard('{Enter}')
    await user.click(within(await screen.findByRole('dialog', { name: 'Sair sem salvar?' })).getByRole('button', { name: 'Sair sem salvar' }))
    await waitFor(() => expect(screen.getByTestId('tela')).toHaveTextContent('/avisos'))
    expect(dialog()).not.toBeInTheDocument()
  })

  it('o professor só vê as telas que pode abrir (as mesmas do menu dele)', async () => {
    const { user } = renderPalette({ auth: PROFESSOR })
    await user.keyboard('{Control>}k{/Control}')
    const lista = nomes()
    expect(lista).toContain('Chamada, Gestão')
    expect(lista).toContain('Diretório de alunos, Instituição')
    expect(lista.some((nome) => nome.startsWith('Contas de acesso'))).toBe(false)
    expect(lista.some((nome) => nome.startsWith('Sistema'))).toBe(false)
    await user.type(campo(), 'contas')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('sem turma escolhida: os destinos da instituição, começando por Escolher curso e turma', async () => {
    const { user } = renderPalette({ auth: { ...ADMIN, activeWorkspace: null }, path: '/' })
    await user.keyboard('{Control>}k{/Control}')
    expect(nomes()[0]).toBe('Escolher curso e turma, Gestão acadêmica')
    expect(nomes()).not.toContain('Chamada, Gestão')
  })
})

describe('[UC-BUSCA-005] Ctrl+K global, menos no campo que marca data-ctrl-k="local" (contrato C15)', () => {
  afterEach(cleanup)

  const ctrlK = (target, extra = {}) => fireEvent.keyDown(target, { key: 'k', code: 'KeyK', ctrlKey: true, ...extra })

  it('num campo comum da página o atalho é da paleta (e o navegador não recebe a tecla)', () => {
    renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    busca.focus()
    expect(ctrlK(busca)).toBe(false)
    expect(dialog()).toBeInTheDocument()
  })

  it('campo com data-ctrl-k="local" (nele ou num contêiner acima) fica com a tecla: a paleta não abre e não impede o padrão', () => {
    renderPalette()
    for (const nome of ['Campo com atalho próprio', 'Texto do editor']) {
      const campoLocal = screen.getByRole('textbox', { name: nome })
      campoLocal.focus()
      expect(ctrlK(campoLocal)).toBe(true)
      expect(ctrlK(campoLocal, { ctrlKey: false, metaKey: true })).toBe(true)
      expect(dialog()).not.toBeInTheDocument()
    }
  })

  it('a tecla que a tela já tratou (preventDefault) fica com ela', () => {
    renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    const trata = (event) => event.preventDefault()
    busca.addEventListener('keydown', trata)
    ctrlK(busca)
    busca.removeEventListener('keydown', trata)
    expect(dialog()).not.toBeInTheDocument()
  })

  it('com Alt (AltGr do Windows) ou Shift não é o atalho; sem Ctrl nem Cmd também não', () => {
    renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    expect(ctrlK(busca, { altKey: true })).toBe(true)
    expect(ctrlK(busca, { shiftKey: true, key: 'K' })).toBe(true)
    expect(ctrlK(busca, { ctrlKey: false })).toBe(true)
    expect(ctrlK(busca, { key: 'j' })).toBe(true)
    expect(dialog()).not.toBeInTheDocument()
  })

  it('com outra janela aberta por cima, o atalho não abre a paleta', () => {
    renderPalette({ withModal: true })
    const dentro = screen.getByRole('button', { name: 'Dentro da janela' })
    ctrlK(dentro)
    expect(dialog()).not.toBeInTheDocument()
  })

  // B5, ajuste 1: com o menu da conta aberto, o Ctrl+K abria a paleta por cima, o Esc da
  // paleta não chegava ao menu, e ele ficava aberto atrás dela (e na tela nova, depois de
  // escolher uma: o topo não desmonta). O mesmo com a lista do sino.
  it('com o menu da conta ou a lista do sino aberta, o Ctrl+K fecha o menu e abre a paleta; o Esc devolve o foco ao botão do menu, que continua fechado', async () => {
    const { user } = renderPalette({ withMenus: true })
    const avatar = screen.getByRole('button', { name: 'Menu da conta: Ana Administradora' })
    await user.click(avatar)
    expect(screen.getByRole('menu', { name: 'Sua conta' })).toBeInTheDocument()
    await user.keyboard('{Control>}k{/Control}')
    expect(dialog()).toBeInTheDocument()
    expect(campo()).toHaveFocus()
    expect(screen.queryByRole('menu', { name: 'Sua conta' })).not.toBeInTheDocument()
    expect(avatar).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{Escape}')
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: 'Sua conta' })).not.toBeInTheDocument()
    expect(avatar).toHaveFocus()

    // Foco num item do menu: ele some com o menu, e o foco volta ao avatar ao fechar a paleta.
    await user.click(avatar)
    screen.getByRole('menuitem', { name: 'Minha conta' }).focus()
    await user.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('menu', { name: 'Sua conta' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(avatar).toHaveFocus()

    // A lista do sino: fecha ao abrir a paleta e não volta na tela escolhida.
    const sino = screen.getByRole('button', { name: 'Notificações' })
    await user.click(sino)
    expect(screen.getByRole('dialog', { name: 'Notificações' })).toBeInTheDocument()
    await user.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog', { name: 'Notificações' })).not.toBeInTheDocument()
    expect(sino).toHaveAttribute('aria-expanded', 'false')
    await user.type(campo(), 'avisos')
    await user.keyboard('{Enter}')
    expect(screen.getByTestId('tela')).toHaveTextContent('/avisos')
    expect(screen.queryByRole('dialog', { name: 'Notificações' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: 'Sua conta' })).not.toBeInTheDocument()
  })

  it('a lupa também fecha o menu suspenso que estiver aberto (pelo clique fora) e abre a paleta', async () => {
    const { user } = renderPalette({ withMenus: true })
    const avatar = screen.getByRole('button', { name: 'Menu da conta: Ana Administradora' })
    await user.click(avatar)
    await user.click(screen.getByRole('button', { name: 'Ir para uma tela' }))
    expect(dialog()).toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: 'Sua conta' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Ir para uma tela' })).toHaveFocus()
  })

  it('tecla segurada (repeat) não abre e fecha sem parar', () => {
    renderPalette()
    const busca = screen.getByRole('textbox', { name: 'Busca da página' })
    ctrlK(busca)
    expect(dialog()).toBeInTheDocument()
    expect(ctrlK(campo(), { repeat: true })).toBe(false)
    expect(dialog()).toBeInTheDocument()
  })

  it('funções do atalho', () => {
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true })).toBe(true)
    expect(isPaletteShortcut({ key: 'K', metaKey: true })).toBe(true)
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true, altKey: true })).toBe(false)
    expect(isPaletteShortcut({ key: 'k', ctrlKey: true, shiftKey: true })).toBe(false)
    expect(isPaletteShortcut({ key: 'k' })).toBe(false)
    expect(isPaletteShortcut(null)).toBe(false)
    const fora = document.createElement('div')
    fora.innerHTML = '<section data-ctrl-k="local"><span><input></span></section><input data-ctrl-k="global">'
    expect(wantsLocalShortcut(fora.querySelector('section input'))).toBe(true)
    expect(wantsLocalShortcut(fora.querySelector('[data-ctrl-k="global"]'))).toBe(false)
    expect(wantsLocalShortcut(window)).toBe(false)
    expect(wantsLocalShortcut(null)).toBe(false)
  })
})

describe('paleta · funções puras dos destinos', () => {
  it('paletteDestinations: itens dos grupos na ordem, sem repetir caminho, sem o grupo com o nome da tela', () => {
    const groups = [
      { label: 'Visão geral', items: [{ to: '/', text: 'Dashboard' }, { to: '/provas', text: 'Provas' }] },
      { label: 'Ajuda', items: [{ to: '/ajuda', text: 'Ajuda' }, { to: '/provas', text: 'Provas' }, null, { text: 'sem caminho' }] },
    ]
    expect(paletteDestinations(groups).map(optionLabel)).toEqual(['Dashboard, Visão geral', 'Provas, Visão geral', 'Ajuda'])
    expect(paletteDestinations(null)).toEqual([])
    expect(paletteDestinations([{ label: 'x' }])).toEqual([])
  })

  it('filterDestinations: termo vazio devolve tudo; palavras em campos diferentes; empate na ordem do menu', () => {
    const list = paletteDestinations(adminNavGroups(ADMIN))
    expect(filterDestinations(list, '')).toBe(list)
    expect(filterDestinations(list, '   ')).toBe(list)
    expect(filterDestinations(list, 'lgpd').map((item) => item.text)).toEqual(['Privacidade (LGPD)'])
    expect(filterDestinations(list, 'instituicao contas').map((item) => item.text)).toEqual(['Contas de acesso'])
    expect(filterDestinations(list, 'turma').map((item) => item.text)).toEqual(['Alunos da turma', 'Cursos e turmas'])
    expect(filterDestinations(null, 'x')).toEqual([])
  })

  it('resultsMessage usa o plural', () => {
    expect(resultsMessage(0)).toBe('Nenhuma tela encontrada')
    expect(resultsMessage(1)).toBe('1 tela encontrada')
    expect(resultsMessage(12)).toBe('12 telas encontradas')
  })
})
