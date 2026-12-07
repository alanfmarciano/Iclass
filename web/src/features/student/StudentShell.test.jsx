import { lazy } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 2, H2-A (DES-06): as telas do portal do aluno chegam sob demanda, com o
// "Carregando..." dentro do portal, e o arquivo da prova é buscado 2 s depois de o
// portal abrir, uma vez só: quando o professor libera a prova, a turma não baixa o mesmo
// arquivo no mesmo instante.
const loads = vi.hoisted(() => ({ examRunner: 0, examShell: 0 }))
vi.mock('./exam/ExamRunner', () => { loads.examRunner += 1; return { default: () => null } })
vi.mock('./StudentExamShell', () => { loads.examShell += 1; return { StudentExamShell: () => null } })
const apiPost = vi.hoisted(() => vi.fn())
const apiGet = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: { get: apiGet, post: apiPost }, hasActiveSession: () => true }))
const branding = vi.hoisted(() => ({ interfacePreset: 'classic' }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ branding: {}, interfacePreset: branding.interfacePreset }) }))
// logout e setActiveClass estáveis entre os desenhos, para os testes da guarda de saída
// contarem as chamadas; classes muda quando o teste precisa do "Trocar curso/turma".
const authMock = vi.hoisted(() => ({ logout: null, setActiveClass: null, classes: null }))
vi.mock('../../context/AuthProvider', () => ({
  useAuth: () => ({
    logout: authMock.logout,
    setActiveClass: authMock.setActiveClass,
    auth: {
      role: 'student',
      email: 'ana@escola.local',
      activeClass: { name: '1DES', courseId: 'curso' },
      student: { name: 'Ana', classes: authMock.classes, courses: [{ id: 'curso', name: 'Curso' }] },
    },
  }),
}))
vi.mock('./StudentCourseGate', () => ({ StudentCourseGate: ({ children }) => children }))
vi.mock('./StudentExamAvailability', () => ({ StudentExamAvailability: () => null }))
const heartbeat = vi.hoisted(() => ({ options: null }))
vi.mock('./useStudentHeartbeat', () => ({ useStudentHeartbeat: (options) => { heartbeat.options = options } }))
const bell = vi.hoisted(() => ({ props: null }))
vi.mock('../../components/ui/NotificationBell', () => ({ NotificationBell: (props) => { bell.props = props; return null } }))
vi.mock('../../components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }))

import { EXAM_PREFETCH_DELAY_MS, StudentShell } from './StudentShell'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import { UnsavedChangesDialog } from '../../components/ui/UnsavedChangesDialog'
import { resetClientErrorReportsForTests } from '../../lib/clientErrors'
import { resetPrivacyGateCache } from './StudentPrivacyGate'
import { resetMessageCountForTests } from '../../lib/messageCounter'
import { setBrandName } from '../../lib/pageTitle'
import userEvent from '@testing-library/user-event'

function renderPortal(child = <p>Início do aluno</p>) {
  return render(
    <MemoryRouter initialEntries={['/aluno']}>
      <Routes>
        <Route path="/aluno" element={<StudentShell />}>
          <Route index element={child} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authMock.logout = vi.fn()
  authMock.setActiveClass = vi.fn()
  authMock.classes = [{ name: '1DES', courseId: 'curso' }]
  apiPost.mockReset()
  apiPost.mockResolvedValue({})
  apiGet.mockReset()
  apiGet.mockResolvedValue({})
  heartbeat.options = null
  bell.props = null
  resetMessageCountForTests()
  branding.interfacePreset = 'classic'
  resetClientErrorReportsForTests()
  window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('[UC-DESEMPENHO-001] portal do aluno com telas sob demanda', () => {
  it('enquanto o arquivo da tela chega, mostra "Carregando..." dentro do portal, com o menu à vista', async () => {
    let resolveModule
    const pending = new Promise((resolve) => { resolveModule = resolve })
    const TelaSobDemanda = lazy(() => pending)
    renderPortal(<TelaSobDemanda />)
    expect(screen.getByRole('status')).toHaveTextContent('Carregando...')
    expect(screen.getByRole('link', { name: /Provas/ })).toBeInTheDocument()
    await act(async () => { resolveModule({ default: () => <p>Módulos da turma</p> }) })
    expect(await screen.findByText('Módulos da turma')).toBeInTheDocument()
  })

  it('busca o arquivo da prova 2 s depois de abrir o portal, uma vez só', async () => {
    vi.useFakeTimers()
    const first = renderPortal()
    expect(EXAM_PREFETCH_DELAY_MS).toBe(2000)
    await act(async () => { vi.advanceTimersByTime(EXAM_PREFETCH_DELAY_MS - 100) })
    expect(loads.examRunner).toBe(0)
    await act(async () => { vi.advanceTimersByTime(100) })
    await vi.waitFor(() => {
      expect(loads.examRunner).toBe(1)
      expect(loads.examShell).toBe(1)
    })
    first.unmount()

    // Portal aberto de novo (trocar de turma, voltar da prova): não busca outra vez.
    renderPortal()
    await act(async () => { vi.advanceTimersByTime(EXAM_PREFETCH_DELAY_MS * 2) })
    expect(loads.examRunner).toBe(1)
    expect(loads.examShell).toBe(1)
  })
})

// Fase 2, H9c (ENG-05): um erro de renderização numa página do aluno troca só a página
// pela tela de erro, com o menu do portal à vista, e o aviso vai ao servidor
// (POST /api/client-error) uma vez. Antes, o portal inteiro virava a tela de erro.
function TelaQuebrada() {
  throw new Error("Cannot read properties of undefined (reading 'titulo'); veja http://192.168.0.10:3000/aluno")
}

describe('[UC-ERRO-002] portal do aluno · erro de tela dentro do layout', () => {
  for (const preset of ['classic', 'lumen']) {
    it(`no visual ${preset}, mostra a tela de erro só na página, com o menu à vista, e avisa o servidor uma vez`, async () => {
      branding.interfacePreset = preset
      // O App usa o BrowserRouter: o caminho do aviso é o da barra de endereço.
      window.history.replaceState(null, '', '/aluno')
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        renderPortal(<TelaQuebrada />)
        expect(screen.getByRole('heading', { name: 'Algo deu errado nesta tela' })).toBeVisible()
        expect(screen.getByText('Recarregue a página ou escolha outra opção no menu.')).toBeVisible()
        expect(screen.getAllByRole('link', { name: /Provas/ }).length).toBeGreaterThan(0)
        const reports = apiPost.mock.calls.filter(([path]) => path === '/api/client-error')
        expect(reports).toHaveLength(1)
        expect(reports[0][1]).toEqual(expect.objectContaining({ area: 'aluno', path: '/aluno' }))
        expect(reports[0][1].message).toMatch(/reading 'titulo'/)
        expect(reports[0][1].message).not.toMatch(/192\.168/)
        expect(reports[0][2]).toEqual({ background: true, timeoutMs: 10000 })

        // O mesmo erro outra vez (ex.: voltou à página) não manda outro aviso.
        cleanup()
        renderPortal(<TelaQuebrada />)
        expect(screen.getByRole('heading', { name: 'Algo deu errado nesta tela' })).toBeVisible()
        expect(apiPost.mock.calls.filter(([path]) => path === '/api/client-error')).toHaveLength(1)
      } finally {
        consoleError.mockRestore()
        window.history.replaceState(null, '', '/')
      }
    })
  }
})

// Revisão da J3: o legalVersion só vinha pelo sino, que o aluno sem turma não tem. O ping
// do portal (useStudentHeartbeat) traz a mesma versão, e o StudentShell a passa ao portão.
describe('[UC-LGPD-007] portal do aluno · versão dos documentos pelo ping', () => {
  it('versão diferente vinda do ping faz o portão de primeiro acesso consultar de novo', async () => {
    resetPrivacyGateCache()
    renderPortal()
    await act(async () => {})
    const statusCalls = () => apiGet.mock.calls.filter(([path]) => String(path).startsWith('/api/student/privacy/status')).length
    expect(statusCalls()).toBe(1)
    expect(typeof heartbeat.options?.onPresence).toBe('function')
    await act(async () => { heartbeat.options.onPresence({ success: true, legalVersion: '|' }) })
    expect(statusCalls()).toBe(1)
    await act(async () => { heartbeat.options.onPresence({ success: true, legalVersion: 'termos_v2|privacidade_v1' }) })
    expect(statusCalls()).toBe(2)
  })
})

// Fase 3, C9 (P1-g; FUN-01): o menu do aluno tem "Atividades" entre Provas e Caderno, e o
// título do topo continua "Atividades" dentro de uma atividade (/aluno/atividades/<id>).
describe('portal do aluno · Atividades no menu', () => {
  it('"Atividades" leva a /aluno/atividades, depois de Provas e antes de Caderno', () => {
    renderPortal()
    const nav = screen.getAllByRole('link').map((link) => link.textContent.trim())
    const provas = nav.indexOf('Provas')
    expect(nav[provas + 1]).toBe('Atividades')
    expect(nav[provas + 2]).toBe('Caderno')
    expect(screen.getByRole('link', { name: 'Atividades' })).toHaveAttribute('href', '/aluno/atividades')
  })

  it('o título do topo é "Atividades" também na página de uma atividade', () => {
    render(
      <MemoryRouter initialEntries={['/aluno/atividades/asg_1']}>
        <Routes>
          <Route path="/aluno" element={<StudentShell />}>
            <Route path="atividades/:id" element={<p>Uma atividade</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('Uma atividade')).toBeInTheDocument()
    expect(screen.getByText('Atividades', { selector: 'strong' })).toBeInTheDocument()
  })

  it('no celular o menu fecha ao escolher um destino e a página nova fica por cima', () => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }))
    const { container } = render(
      <MemoryRouter initialEntries={['/aluno']}>
        <Routes>
          <Route path="/aluno" element={<StudentShell />}>
            <Route index element={<p>Início do aluno</p>} />
            <Route path="atividades" element={<p>Lista de atividades</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const aside = container.querySelector('aside')
    expect(aside).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(aside).not.toHaveAttribute('aria-hidden')
    fireEvent.click(screen.getByRole('link', { name: 'Atividades' }))
    expect(screen.getByText('Lista de atividades')).toBeInTheDocument()
    expect(aside).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
  })
})

// Fase 3, C14 (P5-S7b; FUN-14): "Mensagens" no menu do aluno, depois de Dúvidas, com o
// número de conversas com mensagem nova lido do sino (sem consulta própria).
describe('[UC-MENSAGEM-006] portal do aluno · Mensagens no menu', () => {
  const mensagensLink = () => screen.getAllByRole('link').find((item) => item.getAttribute('href') === '/aluno/mensagens')
  const bellData = { items: [
    { id: 'mensagem:c1', type: 'mensagem', unread: true },
    { id: 'mensagem:c2', type: 'mensagem', unread: false },
    { id: 'aviso:a1', type: 'aviso', unread: true },
  ] }

  it('no visual clássico, o item vem depois de Dúvidas e mostra o número que o sino trouxe', async () => {
    renderPortal()
    expect(mensagensLink()).toHaveTextContent('Mensagens')
    expect(mensagensLink()).not.toHaveTextContent('conversa')
    expect(typeof bell.props?.onData).toBe('function')
    await act(async () => { bell.props.onData(bellData) })
    expect(mensagensLink()).toHaveTextContent('2 conversas com mensagem nova')
    await act(async () => { bell.props.onData({ items: [] }) })
    expect(mensagensLink()).not.toHaveTextContent('conversa')
    const hrefs = screen.getAllByRole('link').map((item) => item.getAttribute('href'))
    expect(hrefs.indexOf('/aluno/mensagens')).toBe(hrefs.indexOf('/aluno/duvidas') + 1)
  })

  it('no visual Lumen, o item fica no menu completo e o botão que o abre avisa que há novidade', async () => {
    branding.interfacePreset = 'lumen'
    renderPortal()
    expect(screen.getByRole('button', { name: 'Abrir todos os módulos' })).toBeInTheDocument()
    await act(async () => { bell.props.onData(bellData) })
    expect(screen.getByRole('button', { name: 'Mais (há novidades no menu)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir todos os módulos (há novidades no menu)' }))
    expect(mensagensLink()).toHaveTextContent('2 conversas com mensagem nova')
  })
})

// Fase 3, C16 (P5-S2; CRIT-07): a lupa do cabeçalho leva à Busca, nos dois visuais, e o
// topo diz "Busca" na tela dela.
describe('[UC-BUSCA-003] portal do aluno · lupa da Busca no cabeçalho', () => {
  for (const preset of ['classic', 'lumen']) {
    it(`no visual ${preset}, a lupa abre /aluno/busca`, () => {
      branding.interfacePreset = preset
      render(
        <MemoryRouter initialEntries={['/aluno']}>
          <Routes>
            <Route path="/aluno" element={<StudentShell />}>
              <Route index element={<p>Início do aluno</p>} />
              <Route path="busca" element={<p>Tela da busca</p>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      const lupa = screen.getByRole('link', { name: 'Buscar' })
      expect(lupa).toHaveAttribute('href', '/aluno/busca')
      fireEvent.click(lupa)
      expect(screen.getByText('Tela da busca')).toBeInTheDocument()
      expect(screen.getAllByText('Busca').length).toBeGreaterThan(0)
    })
  }
})

// F0 da fase 4 (contrato M-GUARDA, AG4; UXA-18): o "Sair" e o "Trocar curso/turma" do portal
// passam pela guarda única de texto não salvo (afterUnsavedChangesCheck). Antes o "Trocar"
// limpava a turma na hora: o Caderno saía da tela com a anotação pendente e o texto ficava
// só com o keepalive da saída, que se perde com a Wi-Fi caída. O "Sair" já passava (AG4),
// mas nenhum teste do portal conferia.
describe('[UC-CADERNO-003] portal do aluno · Sair e Trocar curso/turma esperam a anotação pendente', () => {
  function CadernoPendente({ onSave }) {
    const guard = useUnsavedChangesGuard({ when: true, onSave, saveFirst: typeof onSave === 'function' })
    return (
      <>
        <p>Caderno com anotação pendente</p>
        <UnsavedChangesDialog {...guard} title="Você tem anotações não salvas" />
      </>
    )
  }

  function renderComPendencia(onSave) {
    return render(
      <MemoryRouter initialEntries={['/aluno/caderno']}>
        <Routes>
          <Route path="/aluno" element={<StudentShell />}>
            <Route index element={<p>Início do aluno</p>} />
            <Route path="caderno" element={<CadernoPendente onSave={onSave} />} />
          </Route>
          <Route path="/login" element={<p>Tela de login</p>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('Sair pergunta antes de encerrar: "Continuar aqui" fica com a sessão; "Sair sem salvar" encerra uma vez e vai ao login', async () => {
    renderComPendencia()
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }))
    let dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    expect(authMock.logout).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(authMock.logout).not.toHaveBeenCalled()
    expect(screen.getByText('Caderno com anotação pendente')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sair' }))
    dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem salvar' }))
    expect(await screen.findByText('Tela de login')).toBeInTheDocument()
    expect(authMock.logout).toHaveBeenCalledTimes(1)
  })

  it('Sair com a gravação dando certo encerra sem perguntar, depois de gravar', async () => {
    let finish
    const onSave = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    renderComPendencia(onSave)
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(authMock.logout).not.toHaveBeenCalled()
    await act(async () => { finish(true) })
    expect(await screen.findByText('Tela de login')).toBeInTheDocument()
    expect(authMock.logout).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  for (const preset of ['classic', 'lumen']) {
    it(`no visual ${preset}, "Trocar curso/turma" não limpa a turma antes de a anotação ser gravada ou descartada`, async () => {
      branding.interfacePreset = preset
      authMock.classes = [{ name: '1DES', courseId: 'curso' }, { name: '2DES', courseId: 'curso' }]
      renderComPendencia()
      const trocar = preset === 'classic'
        ? screen.getByRole('button', { name: 'Trocar curso/turma' })
        : screen.getByTitle('Trocar curso ou turma')
      fireEvent.click(trocar)
      let dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
      expect(authMock.setActiveClass).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(authMock.setActiveClass).not.toHaveBeenCalled()
      expect(screen.getByText('Caderno com anotação pendente')).toBeInTheDocument()

      fireEvent.click(trocar)
      dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem salvar' }))
      expect(await screen.findByText('Início do aluno')).toBeInTheDocument()
      expect(authMock.setActiveClass).toHaveBeenCalledTimes(1)
      expect(authMock.setActiveClass).toHaveBeenCalledWith(null)
      expect(authMock.logout).not.toHaveBeenCalled()
    })
  }

  it('sem nada pendente, "Trocar curso/turma" limpa a turma na hora', () => {
    authMock.classes = [{ name: '1DES', courseId: 'curso' }, { name: '2DES', courseId: 'curso' }]
    renderPortal()
    fireEvent.click(screen.getByRole('button', { name: 'Trocar curso/turma' }))
    expect(authMock.setActiveClass).toHaveBeenCalledWith(null)
  })
})

// Fase 4, B1 (G2-S5; ACS-X1, ACS-18, ACS-11): a casca do aluno acompanha a largura, o menu do
// celular tem estado, foco e Esc, e as páginas ganham título na aba e foco no título.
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

function renderComPaginas(path = '/aluno') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/aluno" element={<StudentShell />}>
          <Route index element={<h1>Início do aluno</h1>} />
          <Route path="provas" element={<><h1>Provas</h1><button type="button">Abrir prova</button></>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('[UC-CASCA-011] portal do aluno · menu que acompanha a largura (ACS-X1)', () => {
  it('aberto a 700 px e alargado: o menu lateral perde o inert e o aria-hidden, e o link funciona', () => {
    const tela = fakeViewport(false)
    renderComPaginas()
    const menu = document.getElementById('menu-principal')
    expect(menu).toHaveAttribute('aria-label', 'Menu principal')
    expect(menu).toHaveAttribute('inert')
    expect(menu).toHaveAttribute('aria-hidden', 'true')
    tela.set(true)
    expect(menu).not.toHaveAttribute('inert')
    expect(menu).not.toHaveAttribute('aria-hidden')
    fireEvent.click(within(menu).getByRole('link', { name: 'Provas' }))
    expect(screen.getByRole('button', { name: 'Abrir prova' })).toBeInTheDocument()
  })

  it('gaveta aberta e janela alargada: some o fundo escuro; estreitar de novo não reabre a gaveta', () => {
    const tela = fakeViewport(false)
    renderComPaginas()
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('button', { name: 'Fechar menu' })).toBeInTheDocument()
    tela.set(true)
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
    tela.set(false)
    expect(screen.queryByRole('button', { name: 'Fechar menu' })).toBeNull()
    expect(document.getElementById('menu-principal')).toHaveAttribute('inert')
  })
})

describe('[UC-CASCA-012] portal do aluno · botão Menu com estado, foco no menu e Esc (ACS-18)', () => {
  it('aria-expanded e aria-controls; foco no primeiro link; Tab preso na gaveta; Esc fecha e devolve o foco', async () => {
    fakeViewport(false)
    authMock.classes = [{ name: '1DES', courseId: 'curso' }, { name: '2DES', courseId: 'curso' }]
    const user = userEvent.setup()
    renderComPaginas()
    const botao = screen.getByRole('button', { name: 'Menu' })
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveAttribute('aria-controls', 'menu-principal')
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    // O primeiro link (Início), não o "Trocar curso/turma" que vem antes dele.
    expect(screen.getByRole('link', { name: 'Início' })).toHaveFocus()
    // O resto da tela fica inerte com a gaveta aberta.
    expect(screen.getByRole('main', { hidden: true }).parentElement).toHaveAttribute('inert')
    // Shift+Tab a partir do primeiro link vai para o "Trocar curso/turma"; mais um, dá a volta.
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Trocar curso/turma' })).toHaveFocus()
    await user.tab({ shift: true })
    const menu = screen.getByRole('complementary', { name: 'Menu principal' })
    expect(menu).toContainElement(document.activeElement)
    await user.keyboard('{Escape}')
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveFocus()
    expect(screen.getByRole('main').parentElement).not.toHaveAttribute('inert')
  })
})

describe('[UC-CASCA-012] portal do aluno · "Sair" pela gaveta com anotação não salva', () => {
  it('no celular, o diálogo da guarda que abre por cima da gaveta fica com o teclado (Tab e Esc não voltam ao menu)', async () => {
    fakeViewport(false)
    const user = userEvent.setup()
    function CadernoPendente() {
      const guard = useUnsavedChangesGuard({ when: true })
      return <UnsavedChangesDialog {...guard} title="Você tem anotações não salvas" />
    }
    render(
      <MemoryRouter initialEntries={['/aluno/caderno']}>
        <Routes>
          <Route path="/aluno" element={<StudentShell />}>
            <Route path="caderno" element={<CadernoPendente />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('button', { name: 'Sair' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    await waitFor(() => expect(dialog).toContainElement(document.activeElement))
    await user.tab()
    expect(dialog).toContainElement(document.activeElement)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(authMock.logout).not.toHaveBeenCalled()
  })
})

describe('[UC-CASCA-013] portal do aluno · título da aba, "Ir para o conteúdo" e foco no título (ACS-11)', () => {
  afterEach(() => setBrandName(''))

  for (const preset of ['classic', 'lumen']) {
    it(`no visual ${preset}, a aba diz "Provas · Escola", o link de pular leva ao <main id="conteudo"> e trocar de página leva o foco ao h1`, async () => {
      branding.interfacePreset = preset
      fakeViewport(true)
      setBrandName('Escola Aurora')
      const user = userEvent.setup()
      renderComPaginas()
      expect(document.title).toBe('Início · Escola Aurora')
      await user.tab()
      expect(screen.getByRole('link', { name: 'Ir para o conteúdo' })).toHaveFocus()
      await user.keyboard('{Enter}')
      expect(screen.getByRole('main')).toHaveAttribute('id', 'conteudo')
      expect(screen.getByRole('main')).toHaveFocus()

      const links = screen.getAllByRole('link', { name: 'Provas' })
      await user.click(links[0])
      expect(document.title).toBe('Provas · Escola Aurora')
      expect(screen.getByRole('heading', { level: 1, name: 'Provas' })).toHaveFocus()
    })
  }
})
