import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MonitorPage, { classifyKeystroke, drawSentence } from './MonitorPage'
import { keystrokeLiveEmptyText, keystrokeLiveTitle } from '../../lib/keystrokeModes'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  // Lista da turma consultada a cada 5 s (useApi); sem valor, a mesma da carga inicial.
  liveApplications: null,
  // Conta da sessão: vazia vale administrador (como uma sessão antiga sem papel).
  auth: {},
}))

const classes = [{ name: '1DES', courseId: 'C1', onlineExamConfigs: {} }]
const applications = [
  // A lista do servidor vem da mais nova para a mais antiga.
  { id: 'app-nova', examKey: 'Avaliacao_Nova', studentClass: '1DES', courseId: 'C1', status: 'prepared', createdAt: '2026-10-18T11:00:00Z' },
  { id: 'app-antiga', examKey: 'Avaliacao_Antiga', studentClass: '1DES', courseId: 'C1', status: 'running', createdAt: '2026-10-18T10:00:00Z' },
]

vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'C1', courseName: 'Curso', className: '1DES' }) }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    if (String(path).startsWith('/api/admin/classes')) return { data: classes, refetch: vi.fn(), loading: false }
    if (String(path).startsWith('/api/admin/exam-applications')) return { data: { applications: mocks.liveApplications || applications }, refetch: vi.fn(), loading: false }
    return { data: null, refetch: vi.fn(), loading: false }
  },
}))

// Linha enxuta do Monitor (C2; D10 do G4): tempo e mensagem do aluno ficam no menu
// "Mais ações de <aluno>" (antes, botões "Tempo" e "Msg" na linha).
async function openRowMenuItem(student, name) {
  fireEvent.click(await screen.findByRole('button', { name: `Mais ações de ${student}` }))
  fireEvent.click(screen.getByRole('menuitem', { name }))
}

describe('MonitorPage · link para uma aplicação', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return { applications }
      }
      if (url.startsWith('/api/admin/monitor-status/')) return { monitorList: [] }
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(cleanup)

  it('[UC-APLICACAO-001] "Abrir Monitor" de uma prova mais antiga abre essa aplicação, não a preparada mais nova', async () => {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/exam-applications\?/)))
    await waitFor(() => expect(screen.getAllByText('Avaliacao_Antiga').length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 100))
    const monitorCalls = mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/admin/monitor-status/'))
    expect(monitorCalls.at(-1)).toMatch(/Avaliacao_Antiga.*applicationId=app-antiga/)
    expect(monitorCalls.some((url) => url.includes('app-nova'))).toBe(false)
  })
})

describe('MonitorPage · tentativa atual com mais de uma tentativa', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) {
        return [
          // Entregou a tentativa 1 e está fazendo a 2: linha da tentativa 2, não "Finalizou".
          { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 2, maxAttempts: 2, deliveredAttempts: 1, attemptInProgress: true, progress: '2/4', logs: [] },
          { email: 'bruno@x.local', name: 'Bruno', status: 'finished', attemptNumber: 1, maxAttempts: 2, deliveredAttempts: 1, attemptInProgress: false, progress: '4/4', logs: [] },
        ]
      }
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(cleanup)

  it('[UC-APLICACAO-001] mostra "Tentativa N de M" e conta como entregue só quem não está em outra tentativa', async () => {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByText('Tentativa 2 de 2')).toBeTruthy())
    expect(screen.getByText('Tentativa 1 de 2')).toBeTruthy()
    const delivered = screen.getByText('Entregaram').closest('div').parentElement
    expect(delivered.textContent).toContain('1')
    expect(delivered.textContent).not.toContain('2')
  })
})

describe('MonitorPage · servidor fora do ar durante a prova (H3b, CONF-03)', () => {
  const startsAt = Date.parse('2026-10-18T10:00:00Z')
  const withOutage = (outage) => applications.map((item) => (item.id !== 'app-antiga' ? item : {
    ...item,
    startsAt,
    durationMinutes: 60,
    timerEnabled: true,
    pauses: outage.compensated ? [{ pausedAt: outage.from, resumedAt: outage.to, reason: 'server_outage' }] : [],
    outages: [outage],
  }))

  beforeEach(() => {
    vi.clearAllMocks()
    // A carga inicial ainda não tem a queda: ela só aparece na lista consultada a cada 5 s.
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return { monitorList: [] }
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(() => {
    mocks.liveApplications = null
    cleanup()
  })

  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )

  it('[UC-TENTATIVA-001] queda curta: avisa que o tempo parado foi devolvido a todos', async () => {
    mocks.liveApplications = withOutage({ from: startsAt + 600000, to: startsAt + 636000, durationMs: 36000, reason: 'crash', compensated: true })
    renderMonitor()
    const notice = await screen.findByText('Servidor fora do ar durante a prova.')
    const text = notice.closest('[role="status"]').textContent
    expect(text).toMatch(/O servidor ficou fora do ar das .+ às .+ \(36 s, queda do servidor\)\. O tempo parado foi devolvido a todos\./)
    expect(text).not.toContain('não foi devolvido')
  })

  it('[UC-TENTATIVA-001] queda acima de 15 min: avisa que o tempo não foi devolvido e o professor decide', async () => {
    mocks.liveApplications = withOutage({ from: startsAt + 600000, to: startsAt + 600000 + 22 * 60000, durationMs: 22 * 60000, reason: 'restart', compensated: false })
    renderMonitor()
    const notice = await screen.findByText('Servidor fora do ar durante a prova.')
    const text = notice.closest('[role="status"]').textContent
    expect(text).toMatch(/O servidor ficou fora do ar por 22 min \(das .+ às .+, reinício\)\./)
    expect(text).toContain('O tempo não foi devolvido automaticamente (mais de 15 min); se precisar, dê mais tempo à turma.')
  })

  it('[UC-TENTATIVA-001] várias quedas: um aviso para cada uma, e a antiga sem devolução não some atrás das curtas', async () => {
    const longOutage = { from: startsAt + 60000, to: startsAt + 60000 + 20 * 60000, durationMs: 20 * 60000, reason: 'crash', compensated: false }
    const short = [1, 2, 3, 4].map((index) => ({ from: startsAt + (20 + index * 5) * 60000, to: startsAt + (20 + index * 5) * 60000 + 4000, durationMs: 4000, reason: 'restart', compensated: true }))
    mocks.liveApplications = withOutage(longOutage).map((item) => (item.id !== 'app-antiga' ? item : {
      ...item,
      pauses: short.map((outage) => ({ pausedAt: outage.from, resumedAt: outage.to, reason: 'server_outage' })),
      outages: [longOutage, ...short],
    }))
    renderMonitor()
    const notice = (await screen.findByText('Servidor fora do ar durante a prova.')).closest('[role="status"]')
    const visible = [...notice.querySelectorAll(':scope > div > ul > li')].map((item) => item.textContent)
    expect(visible).toHaveLength(4)
    expect(visible.slice(0, 3).every((text) => text.includes('(4 s, reinício). O tempo parado foi devolvido a todos.'))).toBe(true)
    expect(visible[3]).toMatch(/^O servidor ficou fora do ar por 20 min \(das .+, queda do servidor\)\. O tempo não foi devolvido automaticamente/)
    expect(within(notice).getByText('Ver a outra queda')).toBeInTheDocument()
    expect(notice.querySelectorAll('details li')).toHaveLength(1)
  })

  it('[UC-TENTATIVA-001] sem queda registrada, nenhum aviso', async () => {
    renderMonitor()
    await waitFor(() => expect(screen.getAllByText('Avaliacao_Antiga').length).toBeGreaterThan(0))
    expect(screen.queryByText('Servidor fora do ar durante a prova.')).not.toBeInTheDocument()
  })
})

describe('MonitorPage · consultas leves (H2-D, DES-04)', () => {
  // A aplicação do teste não traz keystrokeMode: vale 'eventos' (H8b), e o botão se chama
  // "Ver atalhos ao vivo". O cursor da digitação ao vivo é o mesmo em qualquer modo.
  const LIVE_TITLE = /^Ver (digitação|atalhos) ao vivo$/
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 3, logs: [], logCount: 0 }
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  const urls = (prefix) => mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith(prefix))
  const tick = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: false })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('[UC-DESEMPENHO-002] com monitor-status pendente, o relógio de 3 s não dispara outra consulta; a próxima sai depois da resposta', async () => {
    let release
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return Promise.resolve({ applications })
      if (url.startsWith('/api/admin/monitor-status/')) return new Promise((resolve) => { release = () => resolve([row]) })
      if (url.startsWith('/api/admin/question-reports/')) return Promise.resolve({ groups: [], totalOpen: 0 })
      return Promise.resolve({})
    })
    renderMonitor()
    await tick(50)
    expect(urls('/api/admin/monitor-status/')).toHaveLength(1)
    await tick(10000)
    expect(urls('/api/admin/monitor-status/'), 'nenhuma consulta nova enquanto a anterior não respondeu').toHaveLength(1)
    await act(async () => { release() })
    await tick(10)
    expect(screen.getByText('Elisa')).toBeTruthy()
    await tick(3100)
    expect(urls('/api/admin/monitor-status/')).toHaveLength(2)
    // A consulta periódica sai em segundo plano (não conta como uso da sessão) e com prazo.
    const options = mocks.get.mock.calls.find(([url]) => url.startsWith('/api/admin/monitor-status/'))[1]
    expect(options).toMatchObject({ background: true, timeoutMs: 10000 })
    // A lista de aplicações do Monitor é pedida na versão resumida.
    expect(urls('/api/admin/exam-applications?').every((url) => url.includes('view=summary'))).toBe(true)
  })

  it('[UC-DESEMPENHO-002] digitação ao vivo: a segunda busca manda after=<cursor> e acrescenta os eventos; logs vêm da resposta', async () => {
    const pages = [
      { events: [{ seq: 1, kind: 'char', key: 'a', serverTs: Date.now() }, { seq: 2, kind: 'char', key: 'b', serverTs: Date.now() }], total: 2, cursor: 41, hasMore: false, logs: [{ eventType: 'tab_blur', timestamp: Date.now() }] },
      // O aluno recarregou a página: o seq do navegador recomeçou em 1, o cursor do servidor não.
      { events: [{ seq: 1, kind: 'char', key: 'c', serverTs: Date.now() }], total: 3, cursor: 57, hasMore: false, logs: [{ eventType: 'tab_blur', timestamp: Date.now() }, { eventType: 'exam_left', timestamp: Date.now() }] },
    ]
    // Sem tecla nova, o cursor fica onde estava; os logs vêm sempre (os do aluno na aplicação).
    pages.push({ ...pages[1], events: [] })
    let page = 0
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return Promise.resolve({ applications })
      if (url.startsWith('/api/admin/monitor-status/')) return Promise.resolve([row])
      if (url.startsWith('/api/admin/question-reports/')) return Promise.resolve({ groups: [], totalOpen: 0 })
      if (url.startsWith('/api/admin/exam-keystrokes/')) return Promise.resolve(pages[Math.min(page++, pages.length - 1)])
      return Promise.resolve({})
    })
    renderMonitor()
    await tick(50)
    fireEvent.click(screen.getByTitle(LIVE_TITLE))
    await tick(50)
    const first = urls('/api/admin/exam-keystrokes/')
    expect(first).toHaveLength(1)
    expect(first[0]).not.toContain('after=')
    expect(first[0]).toContain('applicationId=app-antiga')
    await tick(2100)
    const second = urls('/api/admin/exam-keystrokes/')
    expect(second).toHaveLength(2)
    expect(second[1]).toContain('after=41')
    await tick(2100)
    expect(urls('/api/admin/exam-keystrokes/')[2]).toContain('after=57')
    // Os três eventos ficam na tela, na ordem de chegada (o "c" depois da recarga).
    fireEvent.click(screen.getByText('Fluxo completo'))
    expect(screen.getByText('abc')).toBeTruthy()
    // Saídas de foco contadas pelos logs da resposta da digitação (2), não da linha (0).
    const focusStat = screen.getAllByText('Saídas de foco')[0].parentElement
    expect(focusStat.textContent).toContain('2')
  })

  it('[UC-DESEMPENHO-002] hasMore busca de novo na hora; trocar de aluno recomeça sem cursor', async () => {
    const other = { ...row, email: 'bruno@x.local', name: 'Bruno' }
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return Promise.resolve({ applications })
      if (url.startsWith('/api/admin/monitor-status/')) return Promise.resolve([row, other])
      if (url.startsWith('/api/admin/question-reports/')) return Promise.resolve({ groups: [], totalOpen: 0 })
      if (url.startsWith('/api/admin/exam-keystrokes/')) {
        if (url.includes('after=10')) return Promise.resolve({ events: [{ seq: 3, kind: 'char', key: 'z' }], cursor: 11, hasMore: true, logs: [] })
        if (url.includes('after=11')) return Promise.resolve({ events: [{ seq: 4, kind: 'char', key: 'y' }], cursor: 12, hasMore: false, logs: [] })
        if (url.includes('after=')) return Promise.resolve({ events: [], cursor: 12, hasMore: false, logs: [] })
        return Promise.resolve({ events: [{ seq: 1, kind: 'char', key: 'x' }], cursor: 10, hasMore: false, logs: [] })
      }
      return Promise.resolve({})
    })
    renderMonitor()
    await tick(50)
    fireEvent.click(screen.getAllByTitle(LIVE_TITLE)[0])
    await tick(50)
    await tick(2050)
    const calls = urls('/api/admin/exam-keystrokes/')
    expect(calls.slice(0, 3).map((url) => (url.match(/after=(\d+)/) || [])[1] || null)).toEqual([null, '10', '11'])
    // Fecha e abre a digitação de outro aluno: começa de novo, sem cursor.
    fireEvent.click(screen.getByLabelText('Fechar'))
    await tick(10)
    fireEvent.click(screen.getAllByTitle(LIVE_TITLE)[1])
    await tick(50)
    const bruno = urls('/api/admin/exam-keystrokes/').filter((url) => url.includes('bruno'))
    expect(bruno).toHaveLength(1)
    expect(bruno[0]).not.toContain('after=')
  })

  it('[UC-DESEMPENHO-004] "Liberar nota para o aluno" pede só as entregas da aplicação', async () => {
    const finished = applications.map((item) => (item.id === 'app-antiga' ? { ...item, status: 'finished' } : item))
    mocks.liveApplications = finished
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return Promise.resolve({ applications: finished })
      if (url.startsWith('/api/admin/monitor-status/')) return Promise.resolve([row])
      if (url.startsWith('/api/admin/question-reports/')) return Promise.resolve({ groups: [], totalOpen: 0 })
      if (url.startsWith('/api/admin/submissions?')) return Promise.resolve([{ id: 's1', applicationId: 'app-antiga', gradePublished: false }])
      return Promise.resolve({})
    })
    mocks.post.mockResolvedValue({ updated: 1 })
    const confirm = vi.spyOn(window, 'confirm').mockImplementation(() => { throw new Error('caixa do navegador') })
    try {
      renderMonitor()
      await tick(50)
      fireEvent.click(screen.getByText('Liberar nota para o aluno'))
      // Fase 3, C0a: o diálogo da tela pergunta antes (o confirm do navegador parava o polling).
      // P3-S8 (D20): o diálogo já abre contando as notas, então as entregas desta
      // aplicação são pedidas ao abrir (antes, só ao confirmar) e nada é publicado antes do clique.
      const dialog = screen.getByRole('dialog', { name: 'Liberar as notas desta aplicação?' })
      await tick(50)
      expect(urls('/api/admin/submissions?')).toHaveLength(1)
      expect(urls('/api/admin/submissions?')[0]).toContain('applicationId=app-antiga')
      expect(dialog).toHaveTextContent('1 nota será liberada e o aluno passará a vê-la no portal.')
      expect(mocks.post).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Liberar notas' }))
      await tick(50)
      expect(urls('/api/admin/submissions?')).toHaveLength(1)
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/submissions/publish', { ids: ['s1'], published: true })
      expect(screen.queryByRole('dialog', { name: 'Liberar as notas desta aplicação?' })).toBeNull()
      expect(confirm).not.toHaveBeenCalled()
    } finally {
      confirm.mockRestore()
      mocks.liveApplications = null
    }
  })
})

// Fase 3, C0a (contrato C12 do P3): mensagem, tempo, versão e liberar notas no
// ConfirmDialog, sem prompt nem confirm do navegador. Cancelar não envia nada (com o
// prompt, Cancelar no tempo virava um ajuste de 0 minutos).
describe('[UC-CONFIRMACAO-001] MonitorPage · diálogos das ações por aluno', () => {
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'B' }
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  const posts = (path) => mocks.post.mock.calls.filter(([url]) => url === path)
  let nativeSpies = []

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/message-history?')) return { messages: [] }
      return {}
    })
    mocks.post.mockResolvedValue({ success: true })
    nativeSpies = ['prompt', 'confirm', 'alert'].map((name) => vi.spyOn(window, name).mockImplementation(() => { throw new Error(`window.${name}`) }))
  })
  afterEach(() => {
    for (const spy of nativeSpies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
    cleanup()
  })

  it('Tempo: Cancelar não ajusta; zero e fora do limite não confirmam; -5 vai como -5', async () => {
    renderMonitor()
    await openRowMenuItem('Elisa', 'Ajustar tempo')
    let dialog = screen.getByRole('dialog', { name: 'Ajustar o tempo do aluno' })
    expect(dialog).toHaveTextContent('Elisa')
    const field = within(dialog).getByLabelText('Minutos')
    expect(field).toHaveValue(5)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog', { name: 'Ajustar o tempo do aluno' })).toBeNull()
    expect(posts('/api/admin/adjust-student-time')).toHaveLength(0)

    await openRowMenuItem('Elisa', 'Ajustar tempo')
    dialog = screen.getByRole('dialog', { name: 'Ajustar o tempo do aluno' })
    const confirm = within(dialog).getByRole('button', { name: 'Ajustar tempo' })
    for (const value of ['0', '', '121', '-31', '2.5']) {
      fireEvent.change(within(dialog).getByLabelText('Minutos'), { target: { value } })
      expect(confirm).toBeDisabled()
    }
    fireEvent.change(within(dialog).getByLabelText('Minutos'), { target: { value: '-5' } })
    expect(confirm).not.toBeDisabled()
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(posts('/api/admin/adjust-student-time')).toHaveLength(1))
    expect(posts('/api/admin/adjust-student-time')[0][1]).toMatchObject({ targetEmail: 'elisa@x.local', adjustmentMinutes: -5, applicationId: 'app-antiga' })
    expect(screen.queryByRole('dialog', { name: 'Ajustar o tempo do aluno' })).toBeNull()
  })

  it('Enviar mensagem: só envia com texto, aparado; erro do servidor fica no diálogo com o texto', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Sem conexão com o servidor.'))
    renderMonitor()
    await openRowMenuItem('Elisa', 'Enviar mensagem')
    const dialog = screen.getByRole('dialog', { name: 'Mensagem para o aluno' })
    const field = within(dialog).getByLabelText('Mensagem')
    expect(field).toHaveAttribute('maxLength', '500')
    const send = within(dialog).getByRole('button', { name: 'Enviar' })
    expect(send).toBeDisabled()
    fireEvent.change(field, { target: { value: '  Faltam 10 minutos  ' } })
    await act(async () => { fireEvent.click(send) })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Sem conexão com o servidor.')
    expect(field).toHaveValue('  Faltam 10 minutos  ')
    await act(async () => { fireEvent.click(send) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mensagem para o aluno' })).toBeNull())
    const sent = posts('/api/admin/send-broadcast-message')
    expect(sent).toHaveLength(2)
    expect(sent[1][1]).toMatchObject({ targetEmail: 'elisa@x.local', messageText: 'Faltam 10 minutos', applicationId: 'app-antiga' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Aviso enviado')
  })

  it('Aviso à turma: o diálogo diz que vai para todos e envia sem aluno', async () => {
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Aviso à turma' }))
    const dialog = screen.getByRole('dialog', { name: 'Aviso para a turma' })
    fireEvent.change(within(dialog).getByLabelText('Mensagem'), { target: { value: 'Confira se respondeu todas' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar' })) })
    await waitFor(() => expect(posts('/api/admin/send-broadcast-message')).toHaveLength(1))
    expect(posts('/api/admin/send-broadcast-message')[0][1]).toMatchObject({ targetEmail: null, messageText: 'Confira se respondeu todas' })
  })

  it('Versão: começa na versão atual, vai em maiúscula e Cancelar não envia', async () => {
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Versão da prova de Elisa: B' }))
    let dialog = screen.getByRole('dialog', { name: 'Versão da prova do aluno' })
    expect(within(dialog).getByLabelText('Versão')).toHaveValue('B')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(posts('/api/admin/assign-student-version')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Versão da prova de Elisa: B' }))
    dialog = screen.getByRole('dialog', { name: 'Versão da prova do aluno' })
    fireEvent.change(within(dialog).getByLabelText('Versão'), { target: { value: '   ' } })
    expect(within(dialog).getByRole('button', { name: 'Atribuir versão' })).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Versão'), { target: { value: ' c ' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Atribuir versão' })) })
    await waitFor(() => expect(posts('/api/admin/assign-student-version')).toHaveLength(1))
    expect(posts('/api/admin/assign-student-version')[0][1]).toMatchObject({ studentEmail: 'elisa@x.local', version: 'C', applicationId: 'app-antiga' })
  })
})

// Fase 3, P3-S8 (AVA-14, UXI-05; D18 e D20 do P3): ações por aluno no menu "Mais ações"
// (recolher, reabrir e tentativa extra) e os diálogos próprios do Monitor.
describe('[UC-TENTATIVA-004] MonitorPage · ações por aluno e diálogos próprios', () => {
  const base = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'B' }
  let row = base
  let list = applications
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  const posts = (path) => mocks.post.mock.calls.filter(([url]) => url === path)
  const actionUrl = '/api/admin/exam-applications/app-antiga/attempt-action'
  let nativeSpies = []

  beforeEach(() => {
    vi.clearAllMocks()
    row = base
    list = applications
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: list }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/message-history?')) return { messages: [] }
      return {}
    })
    mocks.post.mockResolvedValue({ success: true })
    nativeSpies = ['prompt', 'confirm', 'alert'].map((name) => vi.spyOn(window, name).mockImplementation(() => { throw new Error(`window.${name}`) }))
  })
  afterEach(() => {
    for (const spy of nativeSpies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
    mocks.liveApplications = null
    cleanup()
  })

  async function openMenuItem(name) {
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    fireEvent.click(screen.getByRole('menuitem', { name }))
  }

  it('Recolher prova: Cancelar não envia; confirmar manda recolher com o motivo opcional', async () => {
    mocks.post.mockResolvedValue({ success: true, submission: { answeredCount: 3 } })
    renderMonitor()
    await openMenuItem('Recolher prova')
    let dialog = screen.getByRole('dialog', { name: 'Recolher a prova de Elisa?' })
    expect(dialog).toHaveTextContent('respostas que o servidor já salvou (1/4 respondidas)')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(posts(actionUrl)).toHaveLength(0)

    await openMenuItem('Recolher prova')
    dialog = screen.getByRole('dialog', { name: 'Recolher a prova de Elisa?' })
    fireEvent.change(within(dialog).getByLabelText('Motivo (opcional)'), { target: { value: 'Saiu da sala' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Recolher prova' })) })
    await waitFor(() => expect(posts(actionUrl)).toHaveLength(1))
    expect(posts(actionUrl)[0][1]).toEqual({ action: 'recolher', studentEmail: 'elisa@x.local', motivo: 'Saiu da sala' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Prova de Elisa recolhida com 3 respostas salvas.')
    expect(screen.queryByRole('dialog', { name: 'Recolher a prova de Elisa?' })).toBeNull()
  })

  it('Recolher tentativa já vencida: o aviso do servidor fecha o diálogo', async () => {
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('O tempo deste aluno já tinha terminado.'), { status: 409, data: { attemptFinalized: true } }))
    renderMonitor()
    await openMenuItem('Recolher prova')
    const dialog = screen.getByRole('dialog', { name: 'Recolher a prova de Elisa?' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Recolher prova' })) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Recolher a prova de Elisa?' })).toBeNull())
    expect(mocks.toast.info).toHaveBeenCalledWith('O tempo deste aluno já tinha terminado.')
  })

  it('Reabrir prova: só aparece quando a entrega pode voltar, pede o motivo e o erro fica no diálogo', async () => {
    row = { ...base, status: 'finished', attemptInProgress: false, canReopen: true }
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('A nota desta entrega já foi publicada.'), { status: 409, data: { code: 'grade_published' } }))
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.queryByRole('menuitem', { name: 'Recolher prova' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reabrir prova' }))
    const dialog = screen.getByRole('dialog', { name: 'Reabrir a prova de Elisa?' })
    expect(dialog).toHaveTextContent('o tempo que faltava')
    const confirm = within(dialog).getByRole('button', { name: 'Reabrir prova' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'Queda de energia' } })
    await act(async () => { fireEvent.click(confirm) })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('A nota desta entrega já foi publicada.')
    mocks.post.mockResolvedValueOnce({ success: true, state: { remainingMinutes: 12 } })
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reabrir a prova de Elisa?' })).toBeNull())
    expect(posts(actionUrl).at(-1)[1]).toEqual({ action: 'reabrir', studentEmail: 'elisa@x.local', motivo: 'Queda de energia' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Prova de Elisa reaberta com 12 min para terminar.')
  })

  it('Tentativa extra: número de 1 a 5 e motivo opcional; sem limite de tentativas o item não aparece', async () => {
    row = { ...base, status: 'finished', attemptInProgress: false }
    mocks.post.mockResolvedValue({ success: true, extraAttempts: 2, maxAttempts: 3 })
    renderMonitor()
    await openMenuItem('Dar tentativa extra')
    const dialog = screen.getByRole('dialog', { name: 'Dar tentativa extra a Elisa?' })
    const field = within(dialog).getByLabelText('Tentativas a mais')
    expect(field).toHaveValue(1)
    const confirm = within(dialog).getByRole('button', { name: 'Dar tentativa extra' })
    for (const value of ['0', '6', '', '1.5']) {
      fireEvent.change(field, { target: { value } })
      expect(confirm).toBeDisabled()
    }
    fireEvent.change(field, { target: { value: '2' } })
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(posts(actionUrl)).toHaveLength(1))
    expect(posts(actionUrl)[0][1]).toEqual({ action: 'tentativa_extra', studentEmail: 'elisa@x.local', extraAttempts: 2 })
    expect(mocks.toast.success).toHaveBeenCalledWith('Elisa pode fazer 3 tentativas nesta aplicação.')
    cleanup()

    row = { ...base, status: 'finished', attemptInProgress: false, maxAttempts: null }
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.getByRole('menuitem', { name: 'Enviar mensagem' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Dar tentativa extra' })).toBeNull()
    cleanup()

    // A4, ajuste 1: aluno desligado (Transferido) não recebe a oferta de tentativa extra.
    row = { ...base, status: 'finished', attemptInProgress: false, activeStudent: false }
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.getByRole('menuitem', { name: 'Ajustar tempo' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Dar tentativa extra' })).toBeNull()
  })

  it('aplicação encerrada não mostra o menu; a linha reaberta pelo professor diz isso', async () => {
    row = { ...base, reopenedAt: '2026-11-20T10:00:00.000Z', reopenedByInstructor: true }
    renderMonitor()
    expect(await screen.findByText('Reaberta pelo professor')).toBeVisible()
    cleanup()
    list = applications.map((item) => (item.id === 'app-antiga' ? { ...item, status: 'finished' } : item))
    mocks.liveApplications = list
    renderMonitor()
    await screen.findByRole('button', { name: 'Ver respostas de Elisa' })
    expect(screen.queryByRole('button', { name: 'Mais ações de Elisa' })).toBeNull()
  })

  // P3-S4a (A9): anular por cola e desfazer, com motivo obrigatório e a escolha da nota.
  it('Anular tentativa: motivo obrigatório, "Não conta" vai como desconsiderar e o aviso diz o que aconteceu', async () => {
    row = { ...base, attemptInProgress: true, canInvalidate: true }
    mocks.post.mockResolvedValue({ success: true, submission: { integrity: 'desconsiderar', recolhida: true } })
    renderMonitor()
    await openMenuItem('Anular tentativa')
    const dialog = screen.getByRole('dialog', { name: 'Anular a tentativa de Elisa?' })
    expect(dialog).toHaveTextContent('ela é recolhida agora')
    expect(within(dialog).getByRole('radio', { name: /Fica zero \(recomendado\)/ })).toBeChecked()
    const confirm = within(dialog).getByRole('button', { name: 'Anular tentativa' })
    expect(confirm).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('radio', { name: /Não conta/ }))
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'Consultou o celular' } })
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(posts(actionUrl)).toHaveLength(1))
    expect(posts(actionUrl)[0][1]).toEqual({ action: 'anular', studentEmail: 'elisa@x.local', motivo: 'Consultou o celular', decisao: 'desconsiderar' })
    expect(mocks.toast.success).toHaveBeenCalledWith('A prova foi recolhida e a tentativa de Elisa foi anulada: não conta na nota.')
  })

  it('aplicação encerrada: só anular e desfazer, a linha mostra a anulação e desfazer pede o motivo', async () => {
    row = { ...base, status: 'finished', attemptInProgress: false, canInvalidate: false, canUndoInvalidation: true, integrity: 'zero' }
    list = applications.map((item) => (item.id === 'app-antiga' ? { ...item, status: 'finished' } : item))
    mocks.liveApplications = list
    renderMonitor()
    expect(await screen.findByText('Tentativa anulada: nota zero')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.queryByRole('menuitem', { name: 'Dar tentativa extra' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Anular tentativa' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desfazer anulação' }))
    const dialog = screen.getByRole('dialog', { name: 'Desfazer a anulação da tentativa de Elisa?' })
    const confirm = within(dialog).getByRole('button', { name: 'Desfazer anulação' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: 'Anulei o aluno errado' } })
    await act(async () => { fireEvent.click(confirm) })
    await waitFor(() => expect(posts(actionUrl)).toHaveLength(1))
    expect(posts(actionUrl)[0][1]).toEqual({ action: 'desfazer_anulacao', studentEmail: 'elisa@x.local', motivo: 'Anulei o aluno errado' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Anulação desfeita: a tentativa de Elisa volta a contar como antes.')
  })

  it('o professor auxiliar (sem Resultados) não recebe anular nem desfazer', async () => {
    mocks.auth = { accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.monitor'] }
    row = { ...base, attemptInProgress: true, canInvalidate: true, canUndoInvalidation: true }
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.getByRole('menuitem', { name: 'Recolher prova' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Anular tentativa' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Desfazer anulação' })).toBeNull()
    mocks.auth = {}
  })

  it('Mensagem: modelos prontos, várias linhas e o destinatário', async () => {
    renderMonitor()
    await openRowMenuItem('Elisa', 'Enviar mensagem')
    const dialog = screen.getByRole('dialog', { name: 'Mensagem para o aluno' })
    expect(dialog).toHaveTextContent('Para: Elisa (elisa@x.local)')
    for (const template of ['Faltam 10 minutos', 'Confira se respondeu todas', 'Levante a mão se precisar de ajuda']) {
      expect(within(dialog).getByRole('button', { name: template })).toBeVisible()
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Levante a mão se precisar de ajuda' }))
    const field = within(dialog).getByLabelText('Mensagem')
    expect(field).toHaveValue('Levante a mão se precisar de ajuda')
    fireEvent.change(field, { target: { value: 'Linha 1\nLinha 2' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar' })) })
    await waitFor(() => expect(posts('/api/admin/send-broadcast-message')).toHaveLength(1))
    expect(posts('/api/admin/send-broadcast-message')[0][1]).toMatchObject({ targetEmail: 'elisa@x.local', messageText: 'Linha 1\nLinha 2' })
    cleanup()
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Aviso à turma' }))
    expect(screen.getByRole('dialog', { name: 'Aviso para a turma' })).toHaveTextContent('Para: todos os alunos desta aplicação (1)')
  })

  it('Aviso para a turma conta só os alunos ativos (desligado e anonimizado ficam fora da contagem)', async () => {
    const fallback = mocks.get.getMockImplementation()
    const finished = { ...base, status: 'finished', attemptInProgress: false, deliveredAttempts: 1 }
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/monitor-status/')
      ? [
          row,
          { ...finished, email: 'lucas@x.local', name: 'Lucas Transferido', activeStudent: false },
          { ...finished, email: 'anon_1@anonimizado.invalid', name: 'Aluno anonimizado', activeStudent: false },
          { ...base, email: 'bia@x.local', name: 'Bia', activeStudent: true },
        ]
      : fallback(url)))
    renderMonitor()
    await screen.findAllByText('Lucas Transferido')
    fireEvent.click(await screen.findByRole('button', { name: 'Aviso à turma' }))
    expect(screen.getByRole('dialog', { name: 'Aviso para a turma' })).toHaveTextContent('Para: todos os alunos desta aplicação (2)')
  })

  it('Tempo: atalhos −5, +5 e +10 trocam o valor e o motivo opcional vai junto', async () => {
    renderMonitor()
    await openRowMenuItem('Elisa', 'Ajustar tempo')
    const dialog = screen.getByRole('dialog', { name: 'Ajustar o tempo do aluno' })
    fireEvent.click(within(dialog).getByRole('button', { name: '+10 min' }))
    expect(within(dialog).getByLabelText('Minutos')).toHaveValue(10)
    expect(within(dialog).getByRole('button', { name: '+10 min' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(dialog).getByRole('button', { name: '\u22125 min' }))
    expect(within(dialog).getByLabelText('Minutos')).toHaveValue(-5)
    fireEvent.click(within(dialog).getByRole('button', { name: '+5 min' }))
    fireEvent.change(within(dialog).getByLabelText('Motivo (opcional)'), { target: { value: 'Laudo' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Ajustar tempo' })) })
    await waitFor(() => expect(posts('/api/admin/adjust-student-time')).toHaveLength(1))
    expect(posts('/api/admin/adjust-student-time')[0][1]).toMatchObject({ targetEmail: 'elisa@x.local', adjustmentMinutes: 5, reason: 'Laudo' })
  })

  it('Versão: só as versões que a aplicação tem', async () => {
    list = applications.map((item) => (item.id === 'app-antiga' ? { ...item, versionLabels: ['A', 'B', 'C'] } : item))
    mocks.liveApplications = list
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Versão da prova de Elisa: B' }))
    const dialog = screen.getByRole('dialog', { name: 'Versão da prova do aluno' })
    const select = within(dialog).getByLabelText('Versão')
    expect(select.tagName).toBe('SELECT')
    expect([...select.options].map((option) => option.value)).toEqual(['A', 'B', 'C'])
    expect(select).toHaveValue('B')
    fireEvent.change(select, { target: { value: 'C' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Atribuir versão' })) })
    await waitFor(() => expect(posts('/api/admin/assign-student-version')).toHaveLength(1))
    expect(posts('/api/admin/assign-student-version')[0][1]).toMatchObject({ version: 'C' })
  })

  it('Liberar notas: conta as notas e deixa de fora as que aguardam correção', async () => {
    list = applications.map((item) => (item.id === 'app-antiga' ? { ...item, status: 'finished' } : item))
    mocks.liveApplications = list
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: list }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/submissions?')) {
        return [
          { id: 's1', applicationId: 'app-antiga', gradePublished: false, awaitingCorrection: false },
          { id: 's2', applicationId: 'app-antiga', gradePublished: false, correcao: { situacao: 'pendente' }, awaitingCorrection: true },
          { id: 's3', applicationId: 'app-antiga', gradePublished: false, correcao: { situacao: 'concluida' }, awaitingCorrection: false },
          { id: 's4', applicationId: 'app-antiga', gradePublished: true },
          // A9, ajuste 2: quem espera vem de awaitingCorrection (regra do servidor), não de
          // correcao. Sem correcao, com questão para revisar: espera. Anulada com zero e
          // correção pendente: não espera (vale a anulação) e vai na lista.
          { id: 's5', applicationId: 'app-antiga', gradePublished: false, awaitingCorrection: true },
          { id: 's6', applicationId: 'app-antiga', gradePublished: false, correcao: { situacao: 'pendente' }, integrityDecision: 'zero', awaitingCorrection: false },
        ]
      }
      return {}
    })
    mocks.post.mockResolvedValue({ updated: 2, skippedPendingCorrection: 1 })
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Liberar nota para o aluno' }))
    const dialog = screen.getByRole('dialog', { name: 'Liberar as notas desta aplicação?' })
    await waitFor(() => expect(dialog).toHaveTextContent('3 notas serão liberadas'))
    expect(dialog).toHaveTextContent('2 entregas aguardando correção ficam de fora.')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Liberar notas' })) })
    await waitFor(() => expect(posts('/api/admin/submissions/publish')).toHaveLength(1))
    expect(posts('/api/admin/submissions/publish')[0][1]).toEqual({ ids: ['s1', 's3', 's6'], published: true })
    // O servidor pulou uma que passou a aguardar correção depois da contagem: o aviso diz.
    expect(mocks.toast.success).toHaveBeenCalledWith('2 notas liberadas para os alunos. 1 entrega aguarda correção e ficou de fora.')
  })
})

describe('[UC-LGPD-009] MonitorPage · coluna do teclado conforme a aplicação', () => {
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', logs: [], keystrokeCount: 3, suspiciousCount: 3 }
  function renderWith(keystrokeMode, extra = {}) {
    const list = applications.map((item) => (item.id === 'app-antiga' ? { ...item, ...(keystrokeMode ? { keystrokeMode } : {}), ...extra } : item))
    mocks.liveApplications = list
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: list }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
  }
  beforeEach(() => { vi.clearAllMocks() })
  afterEach(() => { cleanup(); mocks.liveApplications = null })

  it('aplicação sem o campo (padrão) mostra "Atalhos"', async () => {
    renderWith(undefined)
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    expect(screen.getByRole('columnheader', { name: 'Atalhos' })).toBeTruthy()
    expect(screen.getByTitle('Ver atalhos ao vivo')).toBeTruthy()
  })

  it('aplicação de antes desta versão (keystrokeModeLegacy): "Teclado", porque guardou toda a digitação', async () => {
    renderWith('eventos', { keystrokeModeLegacy: true })
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    expect(screen.getByRole('columnheader', { name: 'Teclado' })).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'Atalhos' })).toBeNull()
    expect(screen.queryByTitle('Ver atalhos ao vivo')).toBeNull()
    expect(screen.getByTitle(/^Ver teclado ao vivo \(aplicação de antes desta versão/)).toBeTruthy()
    expect(screen.queryByText('Desligado')).toBeNull()
  })

  it('"tudo" mostra "Digitação"; "nada" mostra "Teclado" com "Desligado", sem a janela ao vivo', async () => {
    renderWith('tudo')
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    expect(screen.getByRole('columnheader', { name: 'Digitação' })).toBeTruthy()
    expect(screen.getByTitle('Ver digitação ao vivo')).toBeTruthy()
    cleanup()
    renderWith('nada')
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    expect(screen.getByRole('columnheader', { name: 'Teclado' })).toBeTruthy()
    expect(screen.getByText('Desligado')).toBeTruthy()
    expect(screen.queryByTitle(/ao vivo/)).toBeNull()
  })

  it('janela ao vivo: título e texto sem eventos seguem o modo (decisões §12, sobra do H8b)', async () => {
    renderWith(undefined)
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    fireEvent.click(screen.getByTitle('Ver atalhos ao vivo'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Atalhos ao vivo — Elisa' })).toBeTruthy())
    fireEvent.click(screen.getByText('Fluxo completo'))
    await waitFor(() => expect(screen.getByText('Nenhum atalho registrado ainda.')).toBeTruthy())
    cleanup()
    renderWith('tudo')
    await waitFor(() => expect(screen.getByText('Elisa')).toBeTruthy())
    fireEvent.click(screen.getByTitle('Ver digitação ao vivo'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Digitação ao vivo — Elisa' })).toBeTruthy())
    fireEvent.click(screen.getByText('Fluxo completo'))
    await waitFor(() => expect(screen.getByText('Nenhuma digitação registrada ainda.')).toBeTruthy())
    // 'nada' não abre a janela pelo Monitor; o texto, se aberta, é o do modo.
    expect(keystrokeLiveTitle('nada', false, 'Elisa')).toBe('Teclado — Elisa')
    expect(keystrokeLiveEmptyText('nada')).toBe('Registro de teclado desligado nesta prova.')
    expect(keystrokeLiveTitle('eventos', true, 'Elisa')).toBe('Digitação ao vivo — Elisa')
  })
})

// Rodada de ajuste do A5: colar pelo menu da resposta escrita chega como evento 'paste'
// (kind 'clipboard'); no Monitor ele é "Colou conteúdo", e não "Cópia bloqueada".
describe('[UC-LGPD-009] Monitor: colar pelo menu da resposta escrita', () => {
  it('evento paste vira "Colou conteúdo" e conta como colagem; copiar e recortar continuam bloqueados', () => {
    expect(classifyKeystroke({ kind: 'clipboard', key: 'paste' })).toMatchObject({ reason: 'colar', label: 'Colou conteúdo' })
    expect(classifyKeystroke({ kind: 'clipboard', key: 'copy' })).toMatchObject({ reason: 'clipboard', label: 'Cópia bloqueada' })
    expect(classifyKeystroke({ kind: 'clipboard', key: 'cut' })).toMatchObject({ reason: 'clipboard', label: 'Recorte bloqueado' })
  })
})

describe('[UC-PAPEIS-001] MonitorPage · professor auxiliar sem as respostas corrigidas', () => {
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'B' }
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(() => { mocks.auth = {}; cleanup() })

  it('o professor vê "Ver respostas"; o professor auxiliar acompanha a prova (tempo, mensagem) sem esse botão', async () => {
    mocks.auth = { accountRole: 'professor' }
    renderMonitor()
    expect(await screen.findByRole('button', { name: 'Ver respostas de Elisa' })).toBeInTheDocument()
    cleanup()
    mocks.auth = { accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.monitor'] }
    renderMonitor()
    fireEvent.click(await screen.findByRole('button', { name: 'Mais ações de Elisa' }))
    expect(screen.getByRole('menuitem', { name: 'Ajustar tempo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ver respostas de Elisa' })).toBeNull()
  })
})

describe('[UC-PAPEIS-001] MonitorPage · professor auxiliar acompanha a prova sem os botões de nota', () => {
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'B' }
  const group = { questionNumber: 3, questionPosition: 3, count: 1, reasons: { gabarito: 1 }, question: { questionText: 'Enunciado da 3' }, reports: [{ studentName: 'Elisa', studentEmail: 'elisa@x.local' }] }
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [group], totalOpen: 1 }
      return {}
    })
  })
  afterEach(() => { mocks.auth = {}; cleanup() })

  it('o professor tem Analytics, Corrigir e Anular; o auxiliar pausa, finaliza e descarta contestação, sem esses', async () => {
    mocks.auth = { accountRole: 'professor' }
    renderMonitor()
    expect(await screen.findByRole('button', { name: 'Corrigir' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }))
    expect(screen.getByRole('menuitem', { name: 'Analytics' })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Anular...' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anular e substituir...' })).toBeInTheDocument()
    cleanup()
    mocks.auth = { accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.monitor'] }
    renderMonitor()
    expect(await screen.findByRole('button', { name: 'Descartar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Finalizar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pausar' })).toBeInTheDocument()
    for (const name of ['Corrigir', 'Anular...', 'Anular e substituir...']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }))
    expect(screen.getByRole('menuitem', { name: 'Histórico msgs' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Analytics' })).toBeNull()
  })
})

// Ajuste 2 do B1: "Ver questão" das contestações marcava "— gabarito" na alternativa
// certa para qualquer conta do Monitor. O auxiliar vê o enunciado e as alternativas sem a
// marca (o servidor já manda a questão sem a correta; a tela não marca nem se vier).
describe('[UC-PAPEIS-001] MonitorPage · Ver questão sem o gabarito para o professor auxiliar', () => {
  const row = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'A' }
  const group = {
    questionNumber: 3, questionPosition: 3, count: 1, reasons: { gabarito: 1 },
    question: { questionText: 'Enunciado da 3', correctAnswer: 'B', alternatives: [{ letter: 'A', text: 'Três' }, { letter: 'B', text: 'Quatro', isCorrect: true }] },
    reports: [{ id: 'r1', studentName: 'Elisa', studentEmail: 'elisa@x.local', reason: 'gabarito' }],
  }
  const renderMonitor = () => render(
    <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [group], totalOpen: 1 }
      return {}
    })
  })
  afterEach(() => { mocks.auth = {}; cleanup() })

  it('o professor vê a marca do gabarito; o auxiliar vê as alternativas sem ela', async () => {
    mocks.auth = { accountRole: 'professor' }
    renderMonitor()
    fireEvent.click(await screen.findByRole("button", { name: "Ver questão" }))
    let dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/— gabarito/)).toBeInTheDocument()
    expect(dialog.queryByText('O gabarito não aparece para o seu papel.')).toBeNull()
    cleanup()
    mocks.auth = { accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.monitor'] }
    renderMonitor()
    fireEvent.click(await screen.findByRole("button", { name: "Ver questão" }))
    dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/Quatro/)).toBeInTheDocument()
    expect(dialog.queryByText(/— gabarito/)).toBeNull()
    expect(dialog.getByText('O gabarito não aparece para o seu papel.')).toBeInTheDocument()
  })
})

describe('[UC-IDENT-003] MonitorPage · aluno sem e-mail', () => {
  const row = { email: 'aluno-alu_00000000000000f2@sem-email.invalid', name: 'Bruno Sem Email', status: 'online', attemptNumber: 1, maxAttempts: 1, deliveredAttempts: 0, attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [], logCount: 0, assignedVersion: 'A' }
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/message-history?')) return { messages: [] }
      return {}
    })
    mocks.post.mockResolvedValue({ success: true })
  })
  afterEach(cleanup)

  it('a linha do aluno mostra "sem e-mail", nunca o endereço interno', async () => {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Bruno Sem Email')).toBeInTheDocument()
    expect(screen.getAllByText('sem e-mail').length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toMatch(/sem-email\.invalid/)
  })

  // Junção J1 (A4 + C1): o "Para:" da mensagem e o menu "Mais ações" mostravam o endereço
  // interno do aluno sem e-mail.
  it('mensagem e Mais ações do aluno sem e-mail não mostram o endereço interno', async () => {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    await openRowMenuItem('Bruno Sem Email', 'Enviar mensagem')
    const dialog = screen.getByRole('dialog', { name: 'Mensagem para o aluno' })
    expect(dialog.textContent).toContain('Para: Bruno Sem Email (sem e-mail)')
    expect(document.body.textContent).not.toMatch(/sem-email\.invalid/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(screen.getByRole('button', { name: 'Mais ações de Bruno Sem Email' })).toBeInTheDocument()
  })

  it('o histórico de mensagens mostra o aluno sem e-mail pelo nome e "sem e-mail", nunca o endereço interno', async () => {
    const messages = [
      { id: 'm1', messageText: 'Para o Bruno', targetEmail: row.email, targetName: 'Bruno Sem Email', createdAt: '2026-11-18T10:00:00.000Z' },
      // Aluno que não está na lista do Monitor e sem nome no histórico: só 'sem e-mail'.
      { id: 'm2', messageText: 'Para outro', targetEmail: 'aluno-alu_00000000000000f3@sem-email.invalid', createdAt: '2026-11-18T10:01:00.000Z' },
      { id: 'm3', messageText: 'Para a Ana', targetEmail: 'ana@teste.local', targetName: 'Ana', createdAt: '2026-11-18T10:02:00.000Z' },
      { id: 'm4', messageText: 'Para todos', targetEmail: null, createdAt: '2026-11-18T10:03:00.000Z' },
    ]
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [row]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/message-history?')) return { messages }
      return {}
    })
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Bruno Sem Email')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Histórico msgs' }))
    const dialog = await screen.findByRole('dialog', { name: /Histórico de mensagens/ })
    await within(dialog).findByText('Para o Bruno')
    expect(dialog.textContent).toContain('Aluno: Bruno Sem Email (sem e-mail)')
    expect(dialog.textContent).toContain('Aluno: sem e-mail')
    expect(dialog.textContent).toContain('Aluno: Ana (ana@teste.local)')
    expect(dialog.textContent).toContain('Turma toda')
    expect(document.body.textContent).not.toMatch(/sem-email\.invalid/)
  })
})

// Outro login e troca de IP durante a prova (fase 3, P3-S13: AVA-17; D28 e D29).
describe('[UC-TENTATIVA-005] MonitorPage · outro aparelho, troca de IP e IP repetido', () => {
  let rowsForTest = []
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = {}
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return rowsForTest
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(cleanup)

  function renderMonitor() {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
  }

  it('linha travada pelo outro login: "Bloqueado", o motivo em português, o selo com a hora e "Mudou de IP"; IP repetido com o nome do colega', async () => {
    const at = new Date(2026, 10, 22, 10, 42).getTime()
    rowsForTest = [
      { email: 'alice@x.local', name: 'Alice', ip: '10.0.0.9', status: 'focus_locked', focusLocked: true, focusLockReason: 'session_replaced', attemptInProgress: true, progress: '1/4', logs: [], sessionReplacedCount: 1, sessionReplacedAt: at, ipChangeCount: 1, ipChangedAt: at, sameIpAs: [{ email: 'bruno@x.local', name: 'Bruno' }], networkSharedIp: false },
      { email: 'bruno@x.local', name: 'Bruno', ip: '10.0.0.9', status: 'online', attemptInProgress: true, progress: '2/4', logs: [], sessionReplacedCount: 0, ipChangeCount: 0, sameIpAs: [{ email: 'alice@x.local', name: 'Alice' }], networkSharedIp: false },
    ]
    renderMonitor()
    expect(await screen.findByText('Entrou de outro aparelho às 10:42')).toBeTruthy()
    const alice = screen.getByText('Entrou de outro aparelho às 10:42').closest('tr')
    expect(within(alice).getByText('Bloqueado')).toBeTruthy()
    expect(within(alice).getByText('Entrou de outro aparelho')).toBeTruthy()
    expect(within(alice).queryByText('session_replaced')).toBeNull()
    expect(within(alice).getByText('Mudou de IP')).toBeTruthy()
    expect(within(alice).getByText('Mesmo IP de Bruno')).toBeTruthy()
    const bruno = screen.getByText('Mesmo IP de Alice').closest('tr')
    expect(within(bruno).queryByText(/Entrou de outro aparelho/)).toBeNull()
    expect(screen.queryByText(/Muitos alunos aparecem com o mesmo endereço de rede/)).toBeNull()
  })

  it('rede com NAT: nenhum "Mesmo IP de" e o aviso de que a rede mostra o mesmo endereço para todos', async () => {
    rowsForTest = ['ana', 'beto', 'caio', 'duda'].map((name) => ({ email: `${name}@x.local`, name, ip: '192.168.0.1', status: 'online', attemptInProgress: true, progress: '0/4', logs: [], sameIpAs: [], networkSharedIp: true }))
    renderMonitor()
    expect(await screen.findByText(/Muitos alunos aparecem com o mesmo endereço de rede/)).toBeTruthy()
    expect(screen.queryByText(/Mesmo IP de/)).toBeNull()
  })

  it('painel do aluno: o outro login mostra o IP e o navegador e conta em "Entradas em outro aparelho", fora de "Saídas de foco" e de "Comandos suspeitos"', async () => {
    const at = Date.now() - 5000
    const replacedLog = { id: 'log-1', eventType: 'session_replaced', timestamp: at, sessionChange: { ipAntes: '10.0.0.5', ipDepois: '10.0.0.9', navegadorAntes: 'Celular da Alice', navegadorDepois: 'Computador do laboratório', travou: true } }
    const ipLog = { id: 'log-2', eventType: 'ip_changed', timestamp: at + 1000, sessionChange: { ipAntes: '10.0.0.9', ipDepois: '10.0.0.10', navegadorAntes: 'Computador do laboratório', navegadorDepois: 'Computador do laboratório', travou: false } }
    rowsForTest = [{ email: 'alice@x.local', name: 'Alice', ip: '10.0.0.10', status: 'focus_locked', focusLocked: true, focusLockReason: 'session_replaced', attemptInProgress: true, progress: '1/4', keystrokeCount: 0, logs: [replacedLog, ipLog], sessionReplacedCount: 1, sessionReplacedAt: at, lastSessionReplaced: replacedLog.sessionChange, ipChangeCount: 1, ipChangedAt: at + 1000, lastIpChange: ipLog.sessionChange, sameIpAs: [], networkSharedIp: false }]
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return rowsForTest
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      if (url.startsWith('/api/admin/exam-keystrokes/')) return { events: [], total: 0, cursor: null, hasMore: false, logs: [replacedLog, ipLog] }
      return {}
    })
    renderMonitor()
    const badge = await screen.findByText(/Entrou de outro aparelho às/)
    expect(badge.closest('[title]').getAttribute('title')).toContain('IP: 10.0.0.5 → 10.0.0.9 · Navegador: Celular da Alice → Computador do laboratório')
    fireEvent.click(screen.getByTitle(/^Ver (digitação|atalhos) ao vivo$/))
    const details = await screen.findAllByTestId('session-change-detail')
    expect(details.map((node) => node.textContent)).toEqual([
      'IP: 10.0.0.5 → 10.0.0.9 · Navegador: Celular da Alice → Computador do laboratório',
      'IP: 10.0.0.9 → 10.0.0.10 · Navegador: Computador do laboratório',
    ])
    expect(screen.getByText('Entradas em outro aparelho')).toBeTruthy()
    const focusStat = screen.getAllByText('Saídas de foco')[0].parentElement
    expect(focusStat.textContent).toContain('0')
    const suspicious = screen.getByText('Comandos suspeitos').parentElement
    expect(suspicious.textContent).toContain('0')
  })

  it('Monitor de antes desta versão (linhas sem os campos novos): nada muda', async () => {
    rowsForTest = [{ email: 'ana@x.local', name: 'Ana', ip: '10.0.0.2', status: 'online', attemptInProgress: true, progress: '0/4', logs: [] }]
    renderMonitor()
    expect(await screen.findByText('10.0.0.2')).toBeTruthy()
    expect(screen.queryByText(/Mesmo IP de|Entrou de outro aparelho|Mudou de IP|Muitos alunos aparecem com o mesmo endereço/)).toBeNull()
  })
})

// Fase 3, P3-S11 (D24): a aplicação com sorteio por aluno diz no Monitor quantas questões
// cada aluno recebe e de quais grupos.
describe('[UC-PROVA-007] MonitorPage · sorteio por aluno', () => {
  const drawApplications = applications.map((item) => (item.id !== 'app-antiga' ? item : {
    ...item,
    sorteioView: { modo: 'por_aluno', total: 3, grupos: [{ quantidade: 2, disponiveis: 4, descricao: 'questões fáceis' }, { quantidade: 1, disponiveis: 2, descricao: 'questões difíceis' }] },
  }))
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.liveApplications = drawApplications
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: drawApplications }
      if (url.startsWith('/api/admin/monitor-status/')) return { monitorList: [] }
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(() => {
    mocks.liveApplications = null
    cleanup()
  })

  it('mostra o total por aluno e os grupos', async () => {
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByTestId('monitor-draw')).toHaveTextContent('Sorteio por aluno: cada aluno recebe 3 questões da montagem (2 de 4 questões fáceis; 1 de 2 questões difíceis).')
  })

  it('um grupo sem filtro é a montagem inteira: a frase não repete a conta', () => {
    expect(drawSentence({ modo: 'por_aluno', total: 3, grupos: [{ filtro: {}, quantidade: 3, disponiveis: 4, descricao: 'questões' }] }))
      .toBe('cada aluno recebe 3 de 4 questões da montagem.')
    expect(drawSentence({ modo: 'por_aluno', total: 1, grupos: [{ filtro: {}, quantidade: 1, disponiveis: 1, descricao: 'questões' }] }))
      .toBe('cada aluno recebe 1 de 1 questão da montagem.')
    expect(drawSentence({ modo: 'por_aluno', total: 2, grupos: [{ filtro: { dificuldade: 'facil' }, quantidade: 2, disponiveis: 4, descricao: 'questões fáceis' }] }))
      .toBe('cada aluno recebe 2 questões da montagem (2 de 4 questões fáceis).')
  })
})

// Fase 4, C1 (ACS-12, D6 do G1): o relógio do Monitor muda a cada segundo e saiu da região
// viva; o leitor de tela do professor ouve a trava nova de um aluno, uma vez por consulta.
describe('[UC-VIVO-002] MonitorPage · relógio fora de região viva e anúncio de travas novas', () => {
  const startsAt = Date.parse('2026-10-18T10:00:00Z')
  const runningApplications = applications.map((item) => (item.id !== 'app-antiga' ? item : { ...item, startsAt, durationMinutes: 60, timerEnabled: true }))
  const ana = { email: 'ana@x.local', name: 'Ana Souza', status: 'focus_locked', focusLocked: true, focusLockedAt: startsAt + 60000, focusLockReason: 'tab_blur', attemptInProgress: true, progress: '1/4', logs: [] }
  const bruno = { email: 'bruno@x.local', name: 'Bruno Lima', status: 'online', attemptInProgress: true, progress: '2/4', logs: [] }
  const brunoLocked = { ...bruno, status: 'focus_locked', focusLocked: true, focusLockedAt: startsAt + 120000, focusLockReason: 'fullscreen_exit' }
  let monitorRows = []
  const tick = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
  const polite = () => document.querySelector('[data-anunciador="polite"]')

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = {}
    mocks.liveApplications = runningApplications
    vi.useFakeTimers({ shouldAdvanceTime: false })
    vi.setSystemTime(startsAt + 5 * 60000)
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: runningApplications }
      if (url.startsWith('/api/admin/monitor-status/')) return monitorRows
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
  })
  afterEach(() => {
    mocks.liveApplications = null
    cleanup()
    vi.useRealTimers()
  })

  it('o relógio que muda a cada segundo não está dentro de aria-live; a trava antiga não é lida, a nova é lida uma vez', async () => {
    monitorRows = [ana, bruno]
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Antiga&applicationId=app-antiga']}>
        <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
      </MemoryRouter>,
    )
    await tick(100)
    expect(screen.getByText('Ana Souza')).toBeTruthy()
    const clock = screen.getByText('Tempo restante').parentElement
    expect(clock.closest('[aria-live], [role="status"], [role="alert"], [role="timer"]')).toBeNull()
    expect(clock.querySelector('[aria-live]')).toBeNull()
    const before = within(clock).getByText(/^\d+:\d{2}$/).textContent
    await tick(1000)
    expect(within(clock).getByText(/^\d+:\d{2}$/).textContent).not.toBe(before)
    // Abrir o Monitor com a Ana já travada não lê a trava antiga.
    expect(polite()?.textContent || '').toBe('')

    // Bruno trava entre duas consultas: um anúncio só, com o motivo em português.
    monitorRows = [ana, brunoLocked]
    await tick(3100)
    expect(polite().textContent).toBe('Prova bloqueada: Bruno Lima. Saiu da tela cheia.')
    // As consultas seguintes com as mesmas travas não repetem o anúncio.
    await tick(3100)
    await tick(3100)
    expect(polite().textContent).toBe('Prova bloqueada: Bruno Lima. Saiu da tela cheia.')
    expect(mocks.get.mock.calls.filter(([url]) => url.startsWith('/api/admin/monitor-status/')).length).toBeGreaterThanOrEqual(4)
  })
})

// Fase 4, C2 (G4-S9; D10 e D11 do G4: UXI-19): a barra do Monitor segue o estado da
// aplicação (controlsFor) e o controle vai sempre pela aplicação; a rota antiga
// server-exam-control (turma inteira, sem aplicação) não é mais chamada.
describe('[UC-MONITOR-003] MonitorPage · barra por estado e controle só pela aplicação', () => {
  const elisa = { email: 'elisa@x.local', name: 'Elisa', status: 'online', attemptInProgress: false, progress: '0/4', keystrokeCount: 0, logs: [], assignedVersion: 'A' }
  const renderMonitor = (query) => render(
    <MemoryRouter initialEntries={[`/monitor?courseId=C1&className=1DES&${query}`]}>
      <Routes><Route path="/monitor" element={<MonitorPage />} /></Routes>
    </MemoryRouter>,
  )
  const controlCalls = () => mocks.post.mock.calls.filter(([url]) => /\/control$|server-exam-control/.test(url))
  const monitorStatusCalls = () => mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/admin/monitor-status/'))
  // A aplicação aberta no quadro "Aplicação monitorada" (a faixa "Provas em andamento agora"
  // lista as outras).
  const monitoredApplication = () => screen.getByText('Aplicação monitorada').parentElement.querySelector('p')

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = {}
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [elisa]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
    mocks.post.mockImplementation(async (url, body) => {
      if (!url.endsWith('/control')) return { success: true }
      const id = url.split('/')[4]
      const status = body.action === 'cancel' ? 'cancelled' : 'paused'
      // A lista consultada a cada 5 s passa a trazer o status novo, como o servidor.
      mocks.liveApplications = applications.map((item) => (item.id === id ? { ...item, status } : item))
      return { success: true, application: mocks.liveApplications.find((item) => item.id === id) }
    })
  })
  afterEach(() => { mocks.liveApplications = null; cleanup() })

  it('preparada: Iniciar, sem Pausar nem Finalizar; Cancelar aplicação confirma e vai pela rota da aplicação', async () => {
    renderMonitor('examKey=Avaliacao_Nova&applicationId=app-nova')
    const bar = await screen.findByTestId('monitor-action-bar')
    await waitFor(() => expect(bar).toHaveAttribute('data-estado', 'preparada'))
    expect(within(bar).getByRole('button', { name: 'Iniciar prova e avisar alunos' })).toBeInTheDocument()
    expect(within(bar).queryByRole('button', { name: 'Pausar' })).toBeNull()
    expect(within(bar).queryByRole('button', { name: 'Finalizar' })).toBeNull()
    fireEvent.click(within(bar).getByRole('button', { name: 'Mais ações' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancelar aplicação' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancelar esta aplicação?' })
    expect(controlCalls()).toHaveLength(0)
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar aplicação' })) })
    await waitFor(() => expect(controlCalls()).toHaveLength(1))
    expect(controlCalls()[0]).toEqual(['/api/admin/exam-applications/app-nova/control', { action: 'cancel' }])
    expect(mocks.toast.success).toHaveBeenCalled()
    // A cancelada fica na tela (ajuste 1 do C2): antes o Monitor pulava sozinho para outra
    // aplicação da turma (na demonstração, outra preparada com o mesmo "Iniciar prova e
    // avisar alunos") e a URL seguia com a cancelada.
    await waitFor(() => expect(screen.getByTestId('monitor-action-bar')).toHaveAttribute('data-estado', 'cancelada'))
    expect(screen.getByRole('heading', { name: 'Aplicação cancelada' })).toBeInTheDocument()
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    const after = screen.getByTestId('monitor-action-bar')
    expect(after).toHaveAttribute('data-estado', 'cancelada')
    expect(within(after).queryByRole('button', { name: /Iniciar|Pausar|Retomar|Finalizar/ })).toBeNull()
    expect(monitoredApplication()).toHaveTextContent('Avaliacao_Nova')
    expect(monitorStatusCalls().every((url) => url.includes('app-nova'))).toBe(true)
  })

  it('link para uma aplicação cancelada: mostra a cancelada, sem controles, e não abre outra da turma', async () => {
    mocks.liveApplications = applications.map((item) => (item.id === 'app-nova' ? { ...item, status: 'cancelled' } : item))
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?')) return { applications: mocks.liveApplications }
      if (url.startsWith('/api/admin/monitor-status/')) return [elisa]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
    renderMonitor('examKey=Avaliacao_Nova&applicationId=app-nova')
    const bar = await screen.findByTestId('monitor-action-bar')
    await waitFor(() => expect(bar).toHaveAttribute('data-estado', 'cancelada'))
    expect(screen.getByRole('heading', { name: 'Aplicação cancelada' })).toBeInTheDocument()
    expect(monitoredApplication()).toHaveTextContent('Avaliacao_Nova')
    expect(monitorStatusCalls().length).toBeGreaterThan(0)
    expect(monitorStatusCalls().every((url) => url.includes('app-nova'))).toBe(true)
  })

  it('trocar de aplicação leva a escolha para a URL (recarregar volta a ela, não à do link antigo)', async () => {
    let location = null
    function Where() {
      location = useLocation()
      return null
    }
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/exam-applications?courseId=')) return { applications }
      if (url.startsWith('/api/admin/exam-applications?')) return { applications }
      if (url.startsWith('/api/admin/monitor-status/')) return [elisa]
      if (url.startsWith('/api/admin/question-reports/')) return { groups: [], totalOpen: 0 }
      return {}
    })
    render(
      <MemoryRouter initialEntries={['/monitor?courseId=C1&className=1DES&examKey=Avaliacao_Nova&applicationId=app-nova']}>
        <Routes><Route path="/monitor" element={<><MonitorPage /><Where /></>} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByTestId('monitor-action-bar')).toHaveAttribute('data-estado', 'preparada'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Trocar aplicação' })) })
    const chooser = await screen.findByText('Turma 1DES', { selector: 'h3' })
    const option = within(chooser.closest('section')).getByRole('button', { name: /Avaliacao_Antiga/ })
    await act(async () => { fireEvent.click(option) })
    await waitFor(() => expect(screen.getByTestId('monitor-action-bar')).toHaveAttribute('data-estado', 'ativa'))
    const params = new URLSearchParams(location.search)
    expect(params.get('applicationId')).toBe('app-antiga')
    expect(params.get('examKey')).toBe('Avaliacao_Antiga')
    expect(params.get('className')).toBe('1DES')
  })

  it('em andamento: Pausar vai pela aplicação, nunca pela rota antiga da turma', async () => {
    renderMonitor('examKey=Avaliacao_Antiga&applicationId=app-antiga')
    const bar = await screen.findByTestId('monitor-action-bar')
    await waitFor(() => expect(bar).toHaveAttribute('data-estado', 'ativa'))
    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: 'Pausar' })) })
    await waitFor(() => expect(controlCalls()).toHaveLength(1))
    expect(controlCalls()[0][0]).toBe('/api/admin/exam-applications/app-antiga/control')
    expect(mocks.post.mock.calls.some(([url]) => url.includes('server-exam-control'))).toBe(false)
  })
})
