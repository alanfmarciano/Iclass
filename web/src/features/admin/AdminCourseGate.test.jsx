import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminCourseGate, INSTITUTION_PATHS } from './AdminCourseGate'
import { getAdminNavGroups } from '../../components/layout/Sidebar'
import { setBrandName } from '../../lib/pageTitle'
import { NETWORK_MESSAGE } from '../../lib/api'
import { resetConnectionForTests } from '../../lib/connection'

const mocks = vi.hoisted(() => ({
  setActiveWorkspace: vi.fn(),
  clearActiveWorkspace: vi.fn(),
  navigate: vi.fn(),
  setPref: vi.fn(),
  refetchCursos: vi.fn(),
  pathname: '/',
  // Turma guardada na conta (auth.activeWorkspace) e a lista de cursos ainda carregando.
  workspace: null,
  carregando: false,
  // Como a carga da lista de cursos terminou (B3): null = a lista chegou; 'rede' = sem
  // conexão (o erro do lib/api.js, status 0); 'servidor' = o servidor respondeu com erro;
  // 'naoLista' = o servidor respondeu, mas não com uma lista.
  falha: null,
  // A lista que chega (null = a padrão: curso DES com as turmas 1DES e 2DES).
  cursos: null,
  // true: o useApi de verdade, com o lib/api.js de verdade e o fetch do teste.
  apiReal: false,
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, useLocation: () => ({ pathname: mocks.pathname }), useNavigate: () => mocks.navigate }
})

vi.mock('../../hooks/useApi', async () => {
  const actual = await vi.importActual('../../hooks/useApi')
  const cursosPadrao = [{
    id: 'DES',
    name: 'Curso Técnico em TI',
    schoolId: 'school-1',
    description: 'Desenvolvimento de sistemas',
    classes: [
      { name: '1DES', period: 'Manhã', studentCount: 16 },
      { name: '2DES', period: 'Noite', studentCount: 12 },
    ],
  }]
  function cursosFalsos() {
    if (mocks.carregando) return { data: null, loading: true, error: null, refetch: mocks.refetchCursos }
    if (mocks.falha === 'rede') return { data: null, loading: false, error: Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true }), refetch: mocks.refetchCursos }
    if (mocks.falha === 'servidor') return { data: null, loading: false, error: Object.assign(new Error('Não foi possível gravar agora. Tente de novo em instantes.'), { status: 503, retryable: true }), refetch: mocks.refetchCursos }
    if (mocks.falha === 'naoLista') return { data: { error: 'resposta inesperada' }, loading: false, error: null, refetch: mocks.refetchCursos }
    return { data: mocks.cursos || cursosPadrao, loading: false, error: null, refetch: mocks.refetchCursos }
  }
  return {
    useApi: (path, ...rest) => {
      if (mocks.apiReal) return actual.useApi(path, ...rest)
      return path.includes('course-summaries')
        ? cursosFalsos()
        : { data: [{ id: 'school-1', name: 'Escola Técnica' }], loading: false, error: null, refetch: vi.fn() }
    },
  }
})

vi.mock('../../context/AuthProvider', () => ({
  useAuth: () => ({
    auth: { role: 'admin', accountRole: 'admin', activeWorkspace: mocks.workspace },
    setActiveWorkspace: mocks.setActiveWorkspace,
    clearActiveWorkspace: mocks.clearActiveWorkspace,
  }),
}))

vi.mock('../../context/PreferencesProvider', () => ({
  usePreferences: () => ({ pref: () => [], setPref: mocks.setPref }),
}))

describe('AdminCourseGate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.pathname = '/'
    mocks.workspace = null
    mocks.carregando = false
    mocks.falha = null
    mocks.cursos = null
    mocks.apiReal = false
    sessionStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    resetConnectionForTests()
  })

  it('gera exatamente um card navegável para cada turma do curso', () => {
    render(<AdminCourseGate><div>Dashboard</div></AdminCourseGate>)

    expect(screen.getAllByRole('button', { name: /Entrar em Curso Técnico em TI, turma/ })).toHaveLength(2)
    expect(screen.getByText('1DES')).toBeVisible()
    expect(screen.getByText('2DES')).toBeVisible()
  })

  it('entra no contexto correto por mouse ou teclado', async () => {
    const user = userEvent.setup()
    render(<AdminCourseGate><div>Dashboard</div></AdminCourseGate>)

    await user.click(screen.getByRole('button', { name: 'Entrar em Curso Técnico em TI, turma 1DES' }))
    expect(mocks.setActiveWorkspace).toHaveBeenLastCalledWith(expect.objectContaining({ courseId: 'DES', className: '1DES', period: 'Manhã' }))

    const secondCard = screen.getByRole('button', { name: 'Entrar em Curso Técnico em TI, turma 2DES' })
    secondCard.focus()
    await user.keyboard('{Enter}')
    expect(mocks.setActiveWorkspace).toHaveBeenLastCalledWith(expect.objectContaining({ courseId: 'DES', className: '2DES', period: 'Noite' }))
  })

  // Regressão do H8a-1: o item "Privacidade (LGPD)" do ambiente da instituição abria o
  // seletor de curso, porque /lgpd faltava em INSTITUTION_PATHS.
  it('abre sem curso escolhido toda tela do menu do ambiente da instituição', () => {
    const navPaths = getAdminNavGroups({ accountRole: 'admin', activeWorkspace: null })
      .flatMap(group => group.items.map(item => item.to))
      .filter(path => path !== '/')
    expect(navPaths).toEqual(expect.arrayContaining(['/auditoria', '/lgpd', '/encerrados']))
    navPaths.forEach(path => expect(INSTITUTION_PATHS).toContain(path))
  })

  it('[UC-LGPD-004] mostra a página Privacidade (LGPD) do administrador sem curso escolhido', () => {
    mocks.pathname = '/lgpd'
    render(<AdminCourseGate><h1>Privacidade (LGPD)</h1></AdminCourseGate>)
    expect(screen.getByRole('heading', { level: 1, name: 'Privacidade (LGPD)' })).toBeVisible()
    expect(screen.queryByText('Escolher curso e turma')).not.toBeInTheDocument()
  })

  // Fase 4, B2 (G4-S1; UXI-13): o menu dizia "Acesso Cursos" e a página "Selecione o curso e
  // a turma". Agora o h1 e a aba têm o nome do item do menu da instituição.
  it('[UC-NAV-006] o portão se chama "Escolher curso e turma" no h1 e na aba, também numa tela da turma', () => {
    setBrandName('Escola Aurora')
    try {
      render(<AdminCourseGate><div>Dashboard</div></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
      expect(document.title).toBe('Escolher curso e turma · Escola Aurora')
      cleanup()
      mocks.pathname = '/provas'
      render(<AdminCourseGate><div>Provas</div></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
      expect(screen.queryByText('Provas')).not.toBeInTheDocument()
      cleanup()
      // Tela da instituição: a página aparece e o portão não põe o título dele na aba.
      mocks.pathname = '/escolas'
      render(<AdminCourseGate><h1>Escolas</h1></AdminCourseGate>)
      expect(document.title).toBe('Escola Aurora')
    } finally {
      setBrandName('')
    }
  })

  // B2, ajuste 2: o portão monta de novo a cada troca de tela (key do AppShell) e, enquanto a
  // lista de cursos carrega, ainda não sabe se a turma guardada vale. A aba mostrava
  // "Escolher curso e turma · Escola" por um instante antes do nome de cada tela da turma
  // (Provas, Chamada, Avisos...), e o portão aparecia com o h1 dele, que recebia o foco antes
  // do h1 da tela. Agora, com a turma guardada, fica "Carregando..." até a lista chegar, e o
  // portão só põe o título dele com a lista na mão.
  it('[UC-NAV-006] com a turma guardada, a troca de tela não passa pelo portão (aba, h1 e foco) enquanto a lista de cursos carrega', () => {
    setBrandName('Escola Aurora')
    try {
      mocks.pathname = '/provas'
      mocks.workspace = { courseId: 'DES', courseName: 'Curso Técnico em TI', schoolId: 'school-1', className: '1DES', period: 'Manhã' }
      mocks.carregando = true
      const { rerender } = render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(document.title).toBe('Escola Aurora')
      expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent('Carregando...')
      // A lista chega com a turma: a tela aparece e a aba continua sem o portão (a casca e a
      // tela põem o nome delas).
      mocks.carregando = false
      rerender(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Provas' })).toBeVisible()
      expect(document.title).toBe('Escola Aurora')
      expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
      cleanup()
      // A turma guardada não está na lista que chegou: aí sim, o portão e o título dele.
      mocks.workspace = { courseId: 'DES', className: '9ZZZ' }
      mocks.carregando = true
      const segunda = render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(document.title).toBe('Escola Aurora')
      expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
      mocks.carregando = false
      segunda.rerender(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
      expect(document.title).toBe('Escolher curso e turma · Escola Aurora')
      expect(mocks.clearActiveWorkspace).toHaveBeenCalledWith(false, { force: true })
      cleanup()
      // Sem turma guardada o destino é o portão: ele aparece já, com a lista carregando por
      // dentro (a aba é a da casca, que sem turma já diz "Escolher curso e turma").
      mocks.workspace = null
      mocks.carregando = true
      render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
      expect(screen.queryByRole('heading', { name: 'Provas' })).not.toBeInTheDocument()
    } finally {
      setBrandName('')
    }
  })

  // Fase 4, B3 (G4-S4; UXI-08, D20 do G4): com a rede caída ou o servidor reiniciando, a
  // troca de tela terminava sem a lista de cursos (o portão monta de novo a cada tela, então
  // a lista começa vazia) e o portão tomava a falha por "a turma sumiu": apagava a turma
  // escolhida, que não voltava nem depois de recarregar, e o menu passava para o da
  // instituição. Agora a turma só sai quando a lista chegou e a turma não está nela.
  describe('[UC-NAV-004] turma escolhida que sobrevive à queda de rede', () => {
    const turma = { courseId: 'DES', courseName: 'Curso Técnico em TI', schoolId: 'school-1', className: '1DES', period: 'Manhã' }

    it('com a lista carregando e depois sem conexão, a turma fica e a tela pedida aparece no lugar do portão', () => {
      setBrandName('Escola Aurora')
      try {
        mocks.pathname = '/provas'
        mocks.workspace = turma
        mocks.carregando = true
        const { rerender } = render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
        expect(screen.getByRole('status')).toHaveTextContent('Carregando...')
        expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
        // A carga termina sem lista (sem conexão): a tela pedida, sem o portão nem o título dele.
        mocks.carregando = false
        mocks.falha = 'rede'
        rerender(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
        expect(screen.getByRole('heading', { level: 1, name: 'Provas' })).toBeVisible()
        expect(screen.queryByRole('heading', { name: 'Escolher curso e turma' })).not.toBeInTheDocument()
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(document.title).toBe('Escola Aurora')
        expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
        expect(mocks.setActiveWorkspace).not.toHaveBeenCalled()
      } finally {
        setBrandName('')
      }
    })

    it('erro do servidor ou resposta que não é lista também não apagam a turma', () => {
      for (const falha of ['servidor', 'naoLista']) {
        mocks.pathname = '/chamada'
        mocks.workspace = turma
        mocks.falha = falha
        render(<AdminCourseGate><h1>Chamada</h1></AdminCourseGate>)
        expect(screen.getByRole('heading', { level: 1, name: 'Chamada' })).toBeVisible()
        expect(screen.queryByRole('heading', { name: 'Escolher curso e turma' })).not.toBeInTheDocument()
        expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
        cleanup()
      }
    })

    it('com a rede de volta, a lista que chega com a turma mantém a turma e acerta o nome guardado', () => {
      mocks.pathname = '/provas'
      mocks.workspace = { ...turma, courseName: 'Nome antigo do curso' }
      render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Provas' })).toBeVisible()
      expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
      expect(mocks.setActiveWorkspace).toHaveBeenCalledWith(turma)
    })

    it('a lista que chegou sem a turma (turma removida, curso apagado ou nenhum curso) tira a turma e mostra o portão', () => {
      const semTurma = [
        [{ id: 'DES', name: 'Curso Técnico em TI', schoolId: 'school-1', classes: [{ name: '2DES', period: 'Noite' }] }],
        [{ id: 'DES', name: 'Curso Técnico em TI', schoolId: 'school-1', status: 'deleted', classes: [{ name: '1DES', period: 'Manhã' }] }],
        [],
      ]
      for (const cursos of semTurma) {
        mocks.pathname = '/provas'
        mocks.workspace = turma
        mocks.cursos = cursos
        render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
        expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
        expect(screen.queryByRole('heading', { name: 'Provas' })).not.toBeInTheDocument()
        expect(mocks.clearActiveWorkspace).toHaveBeenCalledTimes(1)
        expect(mocks.clearActiveWorkspace).toHaveBeenCalledWith(false, { force: true })
        cleanup()
        mocks.clearActiveWorkspace.mockClear()
      }
    })

    it('sem turma guardada e sem conexão, o portão mostra o erro e o "Tentar novamente"', async () => {
      const user = userEvent.setup()
      mocks.falha = 'rede'
      render(<AdminCourseGate><div>Dashboard</div></AdminCourseGate>)
      expect(screen.getByRole('heading', { level: 1, name: 'Escolher curso e turma' })).toBeVisible()
      expect(screen.getByText('Não foi possível carregar')).toBeVisible()
      expect(screen.getByText(NETWORK_MESSAGE)).toBeVisible()
      await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
      expect(mocks.refetchCursos).toHaveBeenCalledTimes(1)
      expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
    })

    it('com o useApi e o cliente da API de verdade: a rede caída não apaga a turma, e a volta da rede a mantém', async () => {
      mocks.apiReal = true
      mocks.pathname = '/provas'
      mocks.workspace = turma
      // Rede caída: o fetch do navegador falha (o lib/api.js troca pela mensagem em português).
      const semRede = vi.fn(async () => { throw new TypeError('Failed to fetch') })
      vi.stubGlobal('fetch', semRede)
      render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(await screen.findByRole('heading', { level: 1, name: 'Provas' })).toBeVisible()
      expect(semRede).toHaveBeenCalledWith('/api/admin/course-summaries', expect.anything())
      expect(screen.queryByRole('heading', { name: 'Escolher curso e turma' })).not.toBeInTheDocument()
      expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
      cleanup()
      // A rede volta e a pessoa recarrega (ou troca de tela): o portão confere com a lista.
      const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      vi.stubGlobal('fetch', vi.fn(async (path) => json(String(path).includes('course-summaries')
        ? [{ id: 'DES', name: 'Curso Técnico em TI', schoolId: 'school-1', classes: [{ name: '1DES', period: 'Manhã' }] }]
        : [{ id: 'school-1', name: 'Escola Técnica' }])))
      render(<AdminCourseGate><h1>Provas</h1></AdminCourseGate>)
      expect(screen.getByRole('status')).toHaveTextContent('Carregando...')
      expect(await screen.findByRole('heading', { level: 1, name: 'Provas' })).toBeVisible()
      expect(mocks.clearActiveWorkspace).not.toHaveBeenCalled()
    })
  })
})
