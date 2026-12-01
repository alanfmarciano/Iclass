import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResultadosPage, { correctionPath, structureFromGradebook, studentResultsPath } from './ResultadosPage'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  downloadFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  refetch: vi.fn(),
  applications: [],
  deletedItems: [],
  auth: undefined,
  // Quadro e plano da turma (useApi); null = como antes (sem quadro carregado).
  gradebook: null,
  plan: null,
  // Fila da correção (GET /api/admin/corrections, A9); null = vazia.
  corrections: null,
  // Mesmos objetos a cada render, como o useApi de verdade: a tela da prova corrigida
  // (rota com :submissionId) recarrega a revisão quando a entrega muda de referência.
  stable: {
    students: [{ name: 'Ana', email: 'ana@x.local', classes: [{ name: '1DES', courseId: 'DES' }] }],
    classes: [{ name: '1DES', courseId: 'DES' }],
    submissions: [{ id: 'old', student: { name: 'Ana', email: 'ana@x.local', courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', examKey: 'Avaliacao_P2', score: 150, scoreInvalid: true, consolidatedScore: null, gradePublished: true, timestamp: '2026-03-01T10:00:00Z' }],
  },
}))

vi.mock('../../lib/api', () => ({
  api: { get: mocks.get, post: mocks.post },
  downloadFile: mocks.downloadFile,
}))

vi.mock('../../hooks/useAdminWorkspace', () => ({
  useAdminWorkspace: () => ({ courseId: 'DES', courseName: 'Desenvolvimento', className: '1DES' }),
}))

vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))

vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))

vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    if (!path) return { data: null, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/students')) return { data: mocks.stable.students, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/classes')) return { data: mocks.stable.classes, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/exam-applications/') && path.endsWith('/audit')) {
      return {
        data: {
          application: { id: 'app_1', examTitle: 'Prova 2', studentClass: '1DES', createdAt: '2026-03-01T10:00:00Z' },
          entries: [
            { id: 'a1', at: Date.parse('2026-03-01T10:00:00Z'), kind: 'application', title: 'Aplicação criada', detail: '', actor: 'prof@x.local' },
            { id: 'a2', at: Date.parse('2026-03-01T11:00:00Z'), kind: 'exam', title: 'Questão 3 anulada (ponto para todos)', detail: 'motivo: enunciado ambíguo · 1 entrega recorrigida', actor: 'prof@x.local' },
            { id: 'a3', at: Date.parse('2026-03-01T11:00:01Z'), kind: 'grade', title: 'Nota · Ana', detail: 'Prova 2: 5,0 → Prova 2: 7,5', actor: 'prof@x.local' },
          ],
        },
        loading: false, error: null, refetch: vi.fn(),
      }
    }
    if (path.startsWith('/api/admin/exam-applications')) return { data: { applications: mocks.applications }, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/gradebook')) return { data: mocks.gradebook, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/corrections')) return { data: mocks.corrections, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/grading/plan')) return { data: mocks.plan, loading: false, error: null, refetch: vi.fn() }
    if (path.startsWith('/api/admin/submissions/deleted')) return { data: { items: mocks.deletedItems }, loading: false, error: null, refetch: mocks.refetch }
    if (path.startsWith('/api/admin/submissions')) {
      return { data: mocks.stable.submissions, loading: false, error: null, refetch: mocks.refetch }
    }
    return { data: null, loading: false, error: null, refetch: vi.fn() }
  },
}))

const questions = Array.from({ length: 10 }, (_, index) => ({ originalNumber: index + 1, text: `Q${index + 1}`, alternatives: [{ letter: 'A', text: 'a' }, { letter: 'B', text: 'b' }] }))

beforeEach(() => {
  mocks.get.mockImplementation(async (path) => {
    if (path.includes('/structure')) return { structure: [{ id: 'm1', name: 'Módulo 1', units: [{ name: 'Prova 2', avaliacaoKey: 'Avaliacao_P2' }] }] }
    if (path.startsWith('/api/admin/evaluation/')) return { evaluation: { questions } }
    if (path.startsWith('/api/admin/exam-history')) return { history: [] }
    return {}
  })
  mocks.post.mockResolvedValue({ success: true, message: 'Nota 7,0 lançada para Ana.' })
  mocks.downloadFile.mockResolvedValue('planilha.csv')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.applications = []
  mocks.deletedItems = []
  mocks.auth = undefined
  mocks.gradebook = null
  mocks.plan = null
  mocks.corrections = null
})

function renderPage() {
  return render(<MemoryRouter initialEntries={['/resultados']}><ResultadosPage /></MemoryRouter>)
}

// Quadro sem critérios como GET /api/admin/gradebook devolve, com o resumo da turma (B9):
// a tela mostra a média do aluno, a média geral e a aprovação daqui, sem conta própria.
// alunos: [[email, nome, média (0 a 100) ou null]]; resumo: os números do servidor.
function quadroSemCriterios(alunos, resumo = {}) {
  return {
    criterio: { mediaMinima: 6, mencoes: null, regraAntiga: true }, etapas: [], mencoes: null, avisos: [], columns: [],
    rows: alunos.map(([email, name, averageScore]) => ({ email, name, cells: {}, average: averageScore == null ? null : Math.round(averageScore) / 10, averageScore, gradedCount: averageScore == null ? 0 : 1, pendingCount: 0 })),
    resumo: { media: null, mediaScore: null, comNota: 0, acimaDaMinima: 0, aprovacao: null, aprovacaoPor: 'media', porProva: {}, porAplicacao: {}, alunos: {}, ...resumo },
  }
}

async function openManual(user) {
  await user.click(screen.getByRole('button', { name: 'Lançar nota' }))
  const dialog = await screen.findByRole('dialog')
  await user.selectOptions(within(dialog).getByLabelText('Aluno'), 'ana@x.local')
  await waitFor(() => expect(within(dialog).getByRole('option', { name: /Prova 2/ })).toBeInTheDocument())
  await user.selectOptions(within(dialog).getByLabelText('Prova'), 'Avaliacao_P2')
  await waitFor(() => expect(within(dialog).getByLabelText('Total de questões')).toHaveAttribute('placeholder', '10'))
  return dialog
}

describe('Resultados · lançamento manual de nota', () => {
  it('[UC-NOTAS-001] rotula a nota de 0 a 10 e, só com acertos, envia os acertos para o servidor calcular', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openManual(user)
    expect(within(dialog).getByLabelText('Nota (0 a 10)')).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Nota (%)')).not.toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Acertos'), '7')
    expect(within(dialog).getByText(/Nota que será gravada: 7,0 \(calculada pelos acertos\)/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    const [path, body] = mocks.post.mock.calls[0]
    expect(path).toBe('/api/admin/submissions/create')
    expect(body).toEqual({ studentEmail: 'ana@x.local', examKey: 'Avaliacao_P2', courseId: 'DES', studentClass: '1DES', type: 'impressa', correctCount: 7 })
    expect(body).not.toHaveProperty('score')
  })

  it('[UC-CONFIRMACAO-001] cartão-resposta com questões em branco pergunta no diálogo da tela, sem o confirm do navegador', async () => {
    const native = vi.spyOn(window, 'confirm').mockImplementation(() => { throw new Error('window.confirm') })
    try {
      const user = userEvent.setup()
      renderPage()
      const dialog = await openManual(user)
      await user.click(within(dialog).getByRole('button', { name: 'Cartão-resposta' }))
      await user.click(within(dialog).getAllByRole('button', { name: 'A' })[0])
      await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
      let ask = await screen.findByRole('dialog', { name: 'Lançar com 9 questões em branco?' })
      expect(ask).toHaveTextContent('As questões sem resposta marcada contam como erradas.')
      await user.click(within(ask).getByRole('button', { name: 'Voltar ao cartão' }))
      expect(mocks.post).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
      ask = await screen.findByRole('dialog', { name: 'Lançar com 9 questões em branco?' })
      await user.click(within(ask).getByRole('button', { name: 'Lançar assim' }))
      await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
      const [path, body] = mocks.post.mock.calls[0]
      expect(path).toBe('/api/admin/submissions/create')
      expect(body).toMatchObject({ studentEmail: 'ana@x.local', examKey: 'Avaliacao_P2', mode: 'card', answers: { 1: 'A' } })
      expect(body.questionNumbers).toHaveLength(10)
      expect(native).not.toHaveBeenCalled()
    } finally {
      native.mockRestore()
    }
  })

  it('[UC-NOTAS-001] bloqueia nota fora de 0 a 10 e acertos acima do total, e aceita vírgula', async () => {
    const user = userEvent.setup()
    renderPage()
    const dialog = await openManual(user)
    const grade = within(dialog).getByLabelText('Nota (0 a 10)')
    await user.type(grade, '150')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    expect(await within(dialog).findByText(/Use um número de 0 a 10/)).toBeInTheDocument()
    await user.clear(grade)
    await user.type(within(dialog).getByLabelText('Acertos'), '12')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    expect(await within(dialog).findByText(/A prova tem 10 questões/)).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.clear(within(dialog).getByLabelText('Acertos'))
    await user.type(grade, '8,5')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    expect(mocks.post.mock.calls[0][1]).toMatchObject({ grade: 8.5 })
  })
})

describe('Resultados · aluno sem e-mail', () => {
  it('[UC-IDENT-003] a lista de alunos e o lançamento de nota mostram "sem e-mail", nunca o endereço interno', async () => {
    const internal = 'aluno-alu_00000000000000c1@sem-email.invalid'
    const { students, submissions } = mocks.stable
    mocks.stable.students = [...students, { id: 'alu_00000000000000c1', name: 'Caio', email: internal, semEmail: true, classes: [{ name: '1DES', courseId: 'DES' }] }]
    mocks.stable.submissions = [...submissions, { id: 'caio1', student: { name: 'Caio', email: internal, courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', examKey: 'Avaliacao_P2', score: 70, consolidatedScore: 70, gradePublished: true, timestamp: '2026-03-02T10:00:00Z' }]
    try {
      const user = userEvent.setup()
      const { container } = renderPage()
      await waitFor(() => expect(screen.getAllByText('Caio').length).toBeGreaterThan(0))
      expect(screen.getAllByText('sem e-mail').length).toBeGreaterThan(0)
      expect(container.textContent).not.toContain('sem-email.invalid')
      await user.click(screen.getByRole('button', { name: 'Lançar nota' }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByRole('option', { name: 'Caio - sem e-mail' })).toBeInTheDocument()
      expect(document.body.textContent).not.toContain('sem-email.invalid')
    } finally {
      mocks.stable.students = students
      mocks.stable.submissions = submissions
    }
  })
})

describe('Resultados · exportação', () => {
  it('[UC-NOTAS-002] exporta a planilha da turma com download autenticado (não window.open)', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Exportar planilha (CSV)' }))
    await waitFor(() => expect(mocks.downloadFile).toHaveBeenCalledOnce())
    expect(mocks.downloadFile.mock.calls[0][0]).toBe('/api/admin/gradebook?courseId=DES&studentClass=1DES&format=csv')
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('[UC-NOTAS-001] nota inválida antiga nunca aparece como 15,0', async () => {
    renderPage()
    expect(screen.queryByText('15,0')).not.toBeInTheDocument()
    expect(screen.queryByText('15.0')).not.toBeInTheDocument()
  })
})

describe('Resultados · total da turma no lançamento rápido', () => {
  it('[UC-NOTAS-001] usa o total configurado na turma (não o tamanho do banco) na prévia, no placeholder e na validação', async () => {
    mocks.get.mockImplementation(async (path) => {
      if (path.includes('/structure')) return { structure: [{ id: 'm1', name: 'Módulo 1', units: [{ name: 'Prova 2', avaliacaoKey: 'Avaliacao_P2' }] }] }
      if (path.startsWith('/api/admin/evaluation/')) return { evaluation: { questions } }
      if (path.startsWith('/api/admin/exam-history')) return { history: [] }
      if (path.startsWith('/api/admin/submissions/manual-context')) return { questionCount: 10, defaultTotal: 4, configuredCount: 4, excludedCount: 0 }
      return {}
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Lançar nota' }))
    const dialog = await screen.findByRole('dialog')
    await user.selectOptions(within(dialog).getByLabelText('Aluno'), 'ana@x.local')
    await waitFor(() => expect(within(dialog).getByRole('option', { name: /Prova 2/ })).toBeInTheDocument())
    await user.selectOptions(within(dialog).getByLabelText('Prova'), 'Avaliacao_P2')
    await waitFor(() => expect(within(dialog).getByLabelText('Total de questões')).toHaveAttribute('placeholder', '4'))
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/submissions/manual-context?studentClass=1DES&courseId=DES&examKey=Avaliacao_P2')
    expect(within(dialog).getByText(/Nesta turma a prova usa 4 de 10 questões/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Acertos'), '2')
    expect(within(dialog).getByText(/Nota que será gravada: 5,0 \(calculada pelos acertos\)/)).toBeInTheDocument()
    await user.clear(within(dialog).getByLabelText('Acertos'))
    await user.type(within(dialog).getByLabelText('Acertos'), '6')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    expect(await within(dialog).findByText(/Nesta turma a prova tem 4 questões/)).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
  })
})

describe('Resultados · lixeira e registro da aplicação', () => {
  it('[UC-NOTAS-004] lista as notas excluídas da turma e restaura pelo id da exclusão', async () => {
    mocks.deletedItems = [{ auditId: 'audit_1', submissionId: 'sub_1', studentName: 'Ana', studentEmail: 'ana@x.local', examTitle: 'Prova 2', attemptNumber: 1, grade: '7,0', gradePublished: true, deletedAt: Date.parse('2026-03-02T10:00:00Z'), deletedBy: 'prof@x.local', canRestore: true }]
    mocks.post.mockResolvedValue({ success: true, message: 'Nota de Ana restaurada (publicada).' })
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Notas excluídas' }))
    const dialog = await screen.findByRole('dialog', { name: 'Notas excluídas' })
    expect(within(dialog).getByText(/Prova 2 · tentativa 1 · nota 7,0 · publicada/)).toBeInTheDocument()
    expect(within(dialog).getByText(/por prof@x.local/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Restaurar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/submissions/restore', { auditId: 'audit_1' }))
    expect(mocks.toast.success).toHaveBeenCalledWith('Nota de Ana restaurada (publicada).')
  })

  it('[UC-NOTAS-004] mostra o registro da aplicação escolhida no filtro', async () => {
    mocks.applications = [{ id: 'app_1', examKey: 'Avaliacao_P2', studentClass: '1DES', courseId: 'DES', createdAt: '2026-03-01T10:00:00Z' }]
    const user = userEvent.setup()
    renderPage()
    const button = screen.getByRole('button', { name: 'Registro da aplicação' })
    expect(button).toBeDisabled()
    await user.selectOptions(screen.getByDisplayValue('Todas as aplicações'), 'app_1')
    await user.click(screen.getByRole('button', { name: 'Registro da aplicação' }))
    const dialog = await screen.findByRole('dialog', { name: 'Registro da aplicação' })
    expect(within(dialog).getByText('Questão 3 anulada (ponto para todos)')).toBeInTheDocument()
    expect(within(dialog).getByText(/motivo: enunciado ambíguo/)).toBeInTheDocument()
    expect(within(dialog).getByText('Nota · Ana')).toBeInTheDocument()
  })
})

describe('Resultados · motivo ao mudar nota publicada', () => {
  it('[UC-AUDITORIA-004] ocultar nota publicada pede o motivo antes de mandar e envia o motivo junto', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Ocultar notas' }))
    const dialog = await screen.findByRole('dialog', { name: 'Ocultar 1 nota(s) para os alunos?' })
    expect(within(dialog).getByLabelText('Motivo (obrigatório: a nota já foi publicada)')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Ocultar' }))
    expect(await within(dialog).findByText('Informe o motivo: esta nota já foi publicada para o aluno.')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText(/^Motivo/), 'ok')
    await user.click(within(dialog).getByRole('button', { name: 'Ocultar' }))
    expect(await within(dialog).findByText('O motivo precisa ter pelo menos 3 letras.')).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
    await user.type(within(dialog).getByLabelText(/^Motivo/), ' revisão da correção')
    await user.click(within(dialog).getByRole('button', { name: 'Ocultar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/submissions/publish', { ids: ['old'], published: false, reason: 'ok revisão da correção' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.toast.success).toHaveBeenCalledWith('Notas ocultadas')
  })

  it('[UC-NOTAS-004] publicar avisa quando o servidor deixa de fora entrega que aguarda correção', async () => {
    const saved = mocks.stable.submissions
    mocks.stable.submissions = [{ ...saved[0], id: 'pend', score: 70, scoreInvalid: false, gradePublished: false }]
    mocks.post.mockResolvedValueOnce({ success: true, updated: 0, published: true, skippedInvalid: 0, skippedPendingCorrection: 1 })
    try {
      const user = userEvent.setup()
      renderPage()
      await user.click(screen.getByRole('button', { name: 'Publicar notas' }))
      const dialog = await screen.findByRole('dialog', { name: 'Publicar 1 nota(s) para os alunos?' })
      await user.click(within(dialog).getByRole('button', { name: 'Publicar' }))
      await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/submissions/publish', { ids: ['pend'], published: true }))
      await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('1 entrega aguarda correção e não foi publicada. Conclua a correção e publique de novo.'))
    } finally {
      mocks.stable.submissions = saved
    }
  })

  it('[UC-AUDITORIA-004] excluir: recusa que não é do motivo aparece no diálogo, que fica aberto para tentar de novo', async () => {
    const notFound = Object.assign(new Error('Tentativa não encontrada.'), { status: 404, data: { error: 'Tentativa não encontrada.' } })
    mocks.post.mockRejectedValueOnce(notFound).mockResolvedValueOnce({ success: true, removed: 1 })
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local/prova/old']}>
        <Routes>
          <Route path="/resultados/aluno/:studentId/prova/:submissionId" element={<ResultadosPage />} />
          <Route path="/resultados/aluno/:studentId" element={<p>Notas da Ana</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await user.click(await screen.findByRole('button', { name: 'Excluir registro' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir esta entrega?' })
    await user.type(within(dialog).getByLabelText(/^Motivo/), 'Lançada em duplicidade')
    await user.click(within(dialog).getByRole('button', { name: 'Excluir registro' }))
    // Antes: só um toast, com o diálogo aberto por trás sem dizer nada.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Tentativa não encontrada.')
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/submissions/delete', expect.objectContaining({ id: 'old', reason: 'Lançada em duplicidade' }))
    await user.click(within(dialog).getByRole('button', { name: 'Excluir registro' }))
    expect(await screen.findByText('Notas da Ana')).toBeInTheDocument()
    expect(mocks.toast.success).toHaveBeenCalledWith('Entrega excluída. Ela pode ser restaurada em "Notas excluídas".')
  })
})

describe('Resultados · regra de nota única', () => {
  const entrega = (id, email, name, score, consolidatedScore, extra = {}) => ({
    id, student: { name, email, courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', studentClass: '1DES',
    examKey: 'Avaliacao_P2', applicationId: `app_${email}`, score, consolidatedScore, countsTowardResult: true,
    gradePublished: true, timestamp: '2026-03-01T10:00:00Z', ...extra,
  })

  it('[UC-TENTATIVA-003] Distribuição de notas: 49,6 (5,0) e 89,6 (9,0) caem na faixa da nota como aparece', async () => {
    const original = mocks.stable.submissions
    const matchMedia = window.matchMedia
    window.matchMedia = (query) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    mocks.stable.submissions = [
      entrega('a1', 'ana@x.local', 'Ana', 49.6, 49.6),
      entrega('b1', 'bia@x.local', 'Bia', 89.6, 89.6),
      entrega('d1', 'davi@x.local', 'Davi', 35, 35),
    ]
    mocks.gradebook = quadroSemCriterios([['ana@x.local', 'Ana', 49.6], ['bia@x.local', 'Bia', 89.6], ['davi@x.local', 'Davi', 35]], { mediaScore: 58.07, media: 5.8, comNota: 3, acimaDaMinima: 1, aprovacao: 33 })
    try {
      renderPage()
      const dist = screen.getByText('Distribuição de notas').closest('div').parentElement
      const barra = (label) => within(dist).getByText(label).parentElement.firstChild.textContent
      // Antes: 49,6 entrava em "0-4" (vermelho) e 89,6 em "7-8".
      await waitFor(() => expect(barra('9–10')).toBe('1'))
      expect(barra('4–5,9')).toBe('1')
      expect(barra('0–3,9')).toBe('1')
      expect(barra('7–8,9')).toBe('0')
      const ana = screen.getByText('Ana').closest('tr')
      expect(within(ana).getByText('5,0').className).toMatch(/text-warning/)
    } finally {
      mocks.stable.submissions = original
      window.matchMedia = matchMedia
    }
  })


  it('[UC-TENTATIVA-003] usa só a nota consolidada do servidor e a média mínima de 6,0 na nota como aparece', async () => {
    const original = mocks.stable.submissions
    const matchMedia = window.matchMedia
    // Sem animação dos números (prefers-reduced-motion).
    window.matchMedia = (query) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    mocks.stable.submissions = [
      // 59,6 aparece como 6,0: conta como aprovado (antes, 59,6 < 60 não contava).
      entrega('a1', 'ana@x.local', 'Ana', 59.6, 59.6),
      entrega('b1', 'bia@x.local', 'Bia', 40, 40),
      // Sem consolidatedScore (o servidor sempre manda): o navegador não recalcula a
      // regra das tentativas; antes a "maior nota" local dava 9,0 a Caio.
      entrega('c1', 'caio@x.local', 'Caio', 90, undefined, { countsTowardResult: undefined }),
      entrega('c2', 'caio@x.local', 'Caio', 70, undefined, { countsTowardResult: undefined }),
    ]
    // O servidor: Ana 6,0 (59,6) e Bia 4,0; Caio sem nota válida. Média geral 5,0 (média das
    // médias) e aprovação 50% (alunos com média a partir de 6,0).
    mocks.gradebook = quadroSemCriterios([['ana@x.local', 'Ana', 59.6], ['bia@x.local', 'Bia', 40], ['caio@x.local', 'Caio', null]], { mediaScore: 49.8, media: 5, comNota: 2, acimaDaMinima: 1, aprovacao: 50 })
    try {
      renderPage()
      const aprovacao = screen.getByText('Aprovação').closest('div').parentElement
      await waitFor(() => expect(within(aprovacao).getByText('50%')).toBeInTheDocument())
      expect(within(aprovacao).getByText('Alunos com média a partir de 6,0')).toBeInTheDocument()
      const media = screen.getByText('Média geral').closest('div').parentElement
      expect(within(media).getByText('5,0')).toBeInTheDocument()
      const ana = screen.getByText('Ana').closest('tr')
      expect(within(ana).getByText('6,0').className).toMatch(/text-success/)
      const bia = screen.getByText('Bia').closest('tr')
      expect(within(bia).getByText('4,0').className).toMatch(/text-warning/)
      const caio = screen.getByText('Caio').closest('tr')
      expect(within(caio).getByText('-')).toBeInTheDocument()
      // "Distribuição de notas" pelas faixas de gradeBand: 59,6 (6,0) em "6–6,9" e 40 em
      // "4–5,9", como as cores da lista (antes as barras eram 0-4/5-6/7-8/9-10 sobre a nota crua).
      const dist = screen.getByText('Distribuição de notas').closest('div').parentElement
      const barra = (label) => within(dist).getByText(label).parentElement.firstChild.textContent
      expect(['0–3,9', '4–5,9', '6–6,9', '7–8,9', '9–10'].map(barra)).toEqual(['0', '1', '1', '0', '0'])
    } finally {
      mocks.stable.submissions = original
      window.matchMedia = matchMedia
    }
  })
})

describe('Resultados · Coordenação (só consulta)', () => {
  const coordenacao = {
    role: 'admin', accountRole: 'coordenacao', readOnly: true,
    effectivePermissions: ['page.dashboard', 'page.results', 'page.classes', 'page.students', 'page.forum', 'page.assignments', 'reports.view'],
  }

  it('[UC-PAPEIS-004] não mostra lançar, publicar, ocultar, excluir nem a regra, e não pede estrutura nem aplicações (403)', async () => {
    mocks.auth = coordenacao
    mocks.get.mockImplementation(async (path) => {
      if (path.startsWith('/api/admin/gradebook')) return { columns: [{ examKey: 'Avaliacao_P2', label: 'Prova 2', moduleName: 'Módulo 1' }], rows: [] }
      return {}
    })
    renderPage()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/admin/gradebook?courseId=DES&studentClass=1DES'))
    for (const name of ['Lançar nota', 'Importar notas', 'Publicar notas', 'Ocultar notas', 'Notas excluídas']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'Exportar planilha (CSV)' })).toBeInTheDocument()
    const gets = mocks.get.mock.calls.map(([path]) => path)
    // Antes: GET /courses/:id/structure (pede o editor) e /exam-applications (Provas ou Monitor) davam 403 ao abrir.
    expect(gets.some((path) => path.includes('/structure'))).toBe(false)
    expect(gets.some((path) => path.includes('/exam-applications'))).toBe(false)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('[UC-PAPEIS-004] na página do aluno, o nome da prova é o da estrutura e a dica não fala em ajustar', async () => {
    mocks.auth = coordenacao
    mocks.stable.submissions[0].scoreInvalid = false
    mocks.stable.submissions[0].score = 80
    mocks.stable.submissions[0].consolidatedScore = 80
    mocks.get.mockImplementation(async (path) => {
      if (path.startsWith('/api/admin/gradebook')) return { columns: [{ examKey: 'Avaliacao_P2', label: 'Avaliação — Prova 2 completa', moduleName: 'Módulo 1', unitName: 'Prova 2' }], rows: [] }
      return {}
    })
    try {
      render(
        <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local']}>
          <Routes>
            <Route path="/resultados/aluno/:studentId" element={<ResultadosPage />} />
          </Routes>
        </MemoryRouter>,
      )
      await userEvent.click(await screen.findByRole('button', { name: 'Expandir tudo' }))
      expect(await screen.findByText(/Cada prova em uma linha\. Clique para ver a composição\.$/)).toBeInTheDocument()
      expect(screen.queryByText(/e ajustar/)).not.toBeInTheDocument()
      expect(screen.getAllByText('Prova 2').length).toBeGreaterThan(0)
      expect(screen.queryByText(/Avaliação — Prova 2 completa/)).not.toBeInTheDocument()
    } finally {
      Object.assign(mocks.stable.submissions[0], { scoreInvalid: true, score: 150, consolidatedScore: null })
    }
  })

  it('[UC-PAPEIS-004] na prova do aluno, só ver e exportar: sem publicar, excluir, usar esta nota nem desconsiderar', async () => {
    mocks.auth = coordenacao
    render(
      <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local/prova/old']}>
        <Routes>
          <Route path="/resultados/aluno/:studentId/prova/:submissionId" element={<ResultadosPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('button', { name: 'Exportar CSV da turma' })).toBeInTheDocument()
    for (const name of ['Excluir registro', 'Ocultar do aluno', 'Publicar para o aluno', 'Usar esta nota', 'Desconsiderar', 'Reconsiderar']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('combobox', { name: /Regra de cálculo/ })).not.toBeInTheDocument()
  })

  it('[UC-PAPEIS-004] o administrador continua vendo os botões de escrita', async () => {
    mocks.auth = { role: 'admin', accountRole: 'admin', readOnly: false }
    renderPage()
    expect(screen.getByRole('button', { name: 'Lançar nota' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Publicar notas' })).toBeInTheDocument()
    await waitFor(() => expect(mocks.get.mock.calls.some(([path]) => path.includes('/structure'))).toBe(true))
  })

  it('[UC-PAPEIS-004] monta módulo e nome das provas pelo quadro de notas, sem "Outras avaliações"', () => {
    expect(structureFromGradebook({
      columns: [
        { examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1' },
        { examKey: 'P2', label: 'Prova 2 (1ª aplicação)', moduleName: 'Módulo 1' },
        { examKey: 'P2', label: 'Prova 2 (2ª aplicação)', moduleName: 'Módulo 1' },
        { examKey: 'P3', label: 'Prova 3', moduleName: 'Módulo 2' },
        { examKey: 'X', label: 'Avulsa', moduleName: 'Outras avaliações' },
      ],
    })).toEqual([
      { id: 'Módulo 1', name: 'Módulo 1', units: [{ avaliacaoKey: 'P1', name: 'Prova 1' }, { avaliacaoKey: 'P2', name: 'Prova 2' }] },
      { id: 'Módulo 2', name: 'Módulo 2', units: [{ avaliacaoKey: 'P3', name: 'Prova 3' }] },
    ])
    expect(structureFromGradebook(null)).toEqual([])
    // Com o nome da estrutura (unitName), a Coordenação vê o mesmo nome que o professor, e
    // não o título da avaliação que rotula a coluna do quadro.
    expect(structureFromGradebook({
      columns: [
        { examKey: 'W', label: 'Avaliação — Instalação de Windows', moduleName: 'Módulo 1', unitName: 'Instalação de Windows Server + KMS' },
        { examKey: 'R', label: 'Redes (1ª aplicação)', moduleName: 'Módulo 1', unitName: 'Redes locais' },
        { examKey: 'R', label: 'Redes (2ª aplicação)', moduleName: 'Módulo 1', unitName: 'Redes locais' },
        { examKey: 'S', label: 'Sem nome na estrutura', moduleName: 'Módulo 1', unitName: '' },
      ],
    })).toEqual([
      { id: 'Módulo 1', name: 'Módulo 1', units: [
        { avaliacaoKey: 'W', name: 'Instalação de Windows Server + KMS' },
        { avaliacaoKey: 'R', name: 'Redes locais' },
        { avaliacaoKey: 'S', name: 'Sem nome na estrutura' },
      ] },
    ])
  })
})

describe('Resultados · avaliação manual da turma', () => {
  it('[UC-NOTAS-006] o filtro e a página do aluno mostram o título da avaliação manual, nunca o id man_*', async () => {
    // Antes o filtro "Todas as provas" e o detalhe do aluno mostravam "man_1795400571237_2ae278".
    const manual = { id: 'm1', student: { name: 'Ana', email: 'ana@x.local', courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', examKey: 'man_1795400571237_2ae278', examTitle: 'Seminário de redes', score: 95, consolidatedScore: 95, gradePublished: true, timestamp: '2026-03-02T10:00:00Z' }
    mocks.stable.submissions.push(manual)
    try {
      render(
        <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local']}>
          <Routes>
            <Route path="/resultados" element={<ResultadosPage />} />
            <Route path="/resultados/aluno/:studentId" element={<ResultadosPage />} />
          </Routes>
        </MemoryRouter>,
      )
      await userEvent.click(await screen.findByRole('button', { name: 'Expandir tudo' }))
      expect((await screen.findAllByText('Seminário de redes')).length).toBeGreaterThan(0)
      expect(document.body.textContent).not.toMatch(/man_1795/)
      cleanup()
      renderPage()
      expect(await screen.findByRole('option', { name: 'Seminário de redes' })).toHaveValue('man_1795400571237_2ae278')
      expect(screen.queryByRole('option', { name: /man_1795/ })).not.toBeInTheDocument()
    } finally {
      mocks.stable.submissions.pop()
    }
  })

  it('[UC-NOTAS-006] nota de avaliação manual arquivada fica na página do aluno, marcada, e sai da média geral', async () => {
    const base = mocks.stable.submissions[0]
    Object.assign(base, { scoreInvalid: false, score: 60, consolidatedScore: 60 })
    mocks.stable.submissions.push({ id: 'm1', student: { name: 'Ana', email: 'ana@x.local', courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', examKey: 'man_1795400571237_2ae278', examTitle: 'Seminário de redes', assessmentArchived: true, score: 100, consolidatedScore: 100, gradePublished: true, timestamp: '2026-03-02T10:00:00Z' })
    // O quadro do servidor já deixa a nota arquivada fora da média da Ana (6,0).
    mocks.gradebook = quadroSemCriterios([['ana@x.local', 'Ana', 60]], { mediaScore: 60, media: 6, comNota: 1, acimaDaMinima: 1, aprovacao: 100, alunos: { 'ana@x.local': { porProva: { Avaliacao_P2: { score: 60, grade: 6 } }, porAplicacao: {}, porModulo: { m1: { score: 60, grade: 6 } } } } })
    try {
      render(
        <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local']}>
          <Routes><Route path="/resultados/aluno/:studentId" element={<ResultadosPage />} /></Routes>
        </MemoryRouter>,
      )
      const media = (await screen.findByText('Média geral')).parentElement
      // Antes: (6,0 + 10,0) / 2 = 8,0, contando o seminário arquivado.
      expect(within(media).getByText('6,0')).toBeInTheDocument()
      await userEvent.click(await screen.findByRole('button', { name: 'Expandir tudo' }))
      expect((await screen.findAllByText('Seminário de redes (arquivada, fora da média)')).length).toBeGreaterThan(0)
    } finally {
      mocks.stable.submissions.pop()
      Object.assign(base, { scoreInvalid: true, score: 150, consolidatedScore: null })
    }
  })
})

describe('Resultados · endereço do aluno pelo id', () => {
  function LocationProbe() {
    const location = useLocation()
    return <output data-testid="location">{location.pathname}</output>
  }
  function renderAt(path) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/resultados" element={<><ResultadosPage /><LocationProbe /></>} />
          <Route path="/resultados/aluno/:studentId" element={<><ResultadosPage /><LocationProbe /></>} />
          <Route path="/resultados/aluno/:studentId/prova/:submissionId" element={<><ResultadosPage /><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>,
    )
  }
  const internal = 'aluno-alu_00000000000000c1@sem-email.invalid'
  function withIds(fn) {
    return async () => {
      const { students, submissions } = mocks.stable
      mocks.stable.students = [
        { ...students[0], id: 'alu_00000000000000a1' },
        { id: 'alu_00000000000000c1', name: 'Caio', email: internal, semEmail: true, classes: [{ name: '1DES', courseId: 'DES' }] },
      ]
      mocks.stable.submissions = [...submissions, { id: 'caio1', student: { name: 'Caio', email: internal, courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', examKey: 'Avaliacao_P2', score: 70, consolidatedScore: 70, gradePublished: true, timestamp: '2026-03-02T10:00:00Z' }]
      try { await fn() } finally {
        mocks.stable.students = students
        mocks.stable.submissions = submissions
      }
    }
  }

  it('[UC-IDENT-003] studentResultsPath usa o id; sem id, o e-mail', () => {
    expect(studentResultsPath({ id: 'alu_00000000000000c1', email: internal })).toBe('/resultados/aluno/alu_00000000000000c1')
    expect(studentResultsPath({ email: 'ana@x.local' })).toBe('/resultados/aluno/ana%40x.local')
  })

  it('[UC-IDENT-003] abrir o aluno vai para /resultados/aluno/<id>; o endereço interno do aluno sem e-mail nunca vai para a barra', withIds(async () => {
    const user = userEvent.setup()
    renderAt('/resultados')
    const caio = (await screen.findAllByText('Caio')).find((node) => node.closest('tr'))
    await user.click(caio.closest('button'))
    // Antes: /resultados/aluno/aluno-alu_00000000000000c1%40sem-email.invalid
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/resultados/aluno/alu_00000000000000c1'))
    expect(screen.getByTestId('location').textContent).not.toContain('sem-email')
    expect(document.body.textContent).not.toContain('sem-email.invalid')
  }))

  it('[UC-IDENT-003] endereço pelo id abre os resultados do aluno', withIds(async () => {
    renderAt('/resultados/aluno/alu_00000000000000a1')
    expect(await screen.findByRole('button', { name: 'Boletim (PDF)' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ana' })).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/resultados/aluno/alu_00000000000000a1')
  }))

  it('[UC-IDENT-003] endereço antigo com e-mail troca pelo id, mantendo a prova aberta', withIds(async () => {
    renderAt('/resultados/aluno/ana%40x.local/prova/old')
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/resultados/aluno/alu_00000000000000a1/prova/old'))
    expect(await screen.findByRole('button', { name: 'Exportar CSV da turma' })).toBeInTheDocument()
  }))
})

describe('Resultados · critérios do curso (B9)', () => {
  const entrega = (id, email, name, score, extra = {}) => ({
    id, student: { name, email, courseId: 'DES', studentClass: '1DES' }, courseId: 'DES', studentClass: '1DES',
    examKey: 'Avaliacao_P2', applicationId: `app_${email}`, score, consolidatedScore: score, countsTowardResult: true,
    gradePublished: true, timestamp: '2026-03-01T10:00:00Z', ...extra,
  })
  const linha = (email, name, averageScore, situacao, situacaoRotulo) => ({
    email, name, cells: {}, average: averageScore / 10, averageScore, gradedCount: 1, pendingCount: 0,
    etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1, media: averageScore / 10, final: averageScore / 10, semNota: false }, { ordem: 2, nome: '2º bimestre', peso: 2, media: null, final: null, semNota: true }],
    mediaFinal: averageScore / 10, situacao, situacaoRotulo, mencao: null, frequencia: 90, avisos: [],
  })

  it('[UC-NOTAS-008] média mínima do curso (5,0), média do aluno e aprovação pela situação vêm do quadro do servidor', async () => {
    const original = mocks.stable.submissions
    const matchMedia = window.matchMedia
    window.matchMedia = (query) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    mocks.stable.submissions = [entrega('a1', 'ana@x.local', 'Ana', 55), entrega('b1', 'bia@x.local', 'Bia', 45)]
    mocks.gradebook = {
      criterio: { mediaMinima: 5, mencoes: null, regraAntiga: false },
      etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1 }, { ordem: 2, nome: '2º bimestre', peso: 2 }],
      columns: [], avisos: [], mencoes: null,
      rows: [linha('ana@x.local', 'Ana', 52, 'aprovado', 'Aprovado'), linha('bia@x.local', 'Bia', 45, 'em_recuperacao', 'Em recuperação')],
      resumo: { media: 4.9, mediaScore: 48.5, comNota: 2, acimaDaMinima: 1, aprovacaoPor: 'situacao', situacoesFechadas: 2, aprovados: 1, aprovacao: 50, porProva: {}, porAplicacao: {}, alunos: {} },
    }
    try {
      renderPage()
      // Antes: média mínima fixa 6,0 — Ana (5,5) aparecia abaixo da média.
      const ana = screen.getByText('Ana').closest('tr')
      expect(within(ana).getByText('5,2').className).toMatch(/text-success/)
      const bia = screen.getByText('Bia').closest('tr')
      expect(within(bia).getByText('4,5').className).toMatch(/text-(warning|danger)/)
      const aprovacao = screen.getByText('Aprovação').closest('div').parentElement
      await waitFor(() => expect(within(aprovacao).getByText('50%')).toBeInTheDocument())
      expect(within(aprovacao).getByText('Pela situação no curso')).toBeInTheDocument()
    } finally {
      mocks.stable.submissions = original
      window.matchMedia = matchMedia
    }
  })

  it('[UC-NOTAS-008] com todos "Cursando", a aprovação fica "—" (ninguém com a situação fechada), não 0%', async () => {
    const original = mocks.stable.submissions
    mocks.stable.submissions = [entrega('a1', 'ana@x.local', 'Ana', 85)]
    mocks.gradebook = {
      criterio: { mediaMinima: 6, mencoes: null, regraAntiga: false },
      etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1 }, { ordem: 2, nome: '2º bimestre', peso: 1 }],
      columns: [], avisos: [], mencoes: null,
      rows: [linha('ana@x.local', 'Ana', 85, 'cursando', 'Cursando')],
      resumo: { media: 8.5, mediaScore: 85, comNota: 1, acimaDaMinima: 1, aprovacaoPor: 'situacao', situacoesFechadas: 0, aprovados: 0, aprovacao: null, porProva: {}, porAplicacao: {}, alunos: {} },
    }
    try {
      renderPage()
      const aprovacao = screen.getByText('Aprovação').closest('div').parentElement
      expect(within(aprovacao).getByText('—')).toBeInTheDocument()
      expect(within(aprovacao).getByText('Ninguém com a situação fechada ainda')).toBeInTheDocument()
      expect(within(aprovacao).queryByText('0%')).not.toBeInTheDocument()
    } finally {
      mocks.stable.submissions = original
    }
  })

  it('[UC-NOTAS-008] "Média geral" é a do servidor, a mesma do quadro (médias finais por etapa), não a média das notas da lista', async () => {
    // Antes: a média simples das notas consolidadas da lista (aqui (100 + 40) / 2 = 7,0),
    // diferente da média final ponderada do quadro.
    const original = mocks.stable.submissions
    const matchMedia = window.matchMedia
    window.matchMedia = (query) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    mocks.stable.submissions = [entrega('a1', 'ana@x.local', 'Ana', 100), entrega('a2', 'ana@x.local', 'Ana', 40, { examKey: 'Avaliacao_P3', applicationId: 'app_p3' })]
    mocks.gradebook = {
      criterio: { mediaMinima: 6, mencoes: null, regraAntiga: false },
      etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1 }, { ordem: 2, nome: '2º bimestre', peso: 2 }],
      columns: [], avisos: [], mencoes: null,
      rows: [linha('ana@x.local', 'Ana', 60, 'aprovado', 'Aprovado')],
      resumo: { media: 6, mediaScore: 60, comNota: 1, acimaDaMinima: 1, aprovacaoPor: 'situacao', situacoesFechadas: 1, aprovados: 1, aprovacao: 100, porProva: { Avaliacao_P3: { media: 4, mediaScore: 40, comNota: 1, acimaDaMinima: 0, aprovacao: 0 } }, porAplicacao: {}, alunos: { 'ana@x.local': { porProva: { Avaliacao_P3: { score: 40, grade: 4 } }, porAplicacao: {}, porModulo: {} } } },
    }
    try {
      renderPage()
      const media = screen.getByText('Média geral').closest('div').parentElement
      await waitFor(() => expect(within(media).getByText('6,0')).toBeInTheDocument())
      expect(within(media).queryByText('7,0')).not.toBeInTheDocument()
      // Filtro de prova: a média e a aprovação da turma nela, e a nota do aluno nela, do servidor.
      await userEvent.selectOptions(screen.getByLabelText('Filtrar por prova'), 'Avaliacao_P3')
      await waitFor(() => expect(within(media).getByText('4,0')).toBeInTheDocument())
      const aprovacao = screen.getByText('Aprovação').closest('div').parentElement
      expect(within(aprovacao).getByText('0%')).toBeInTheDocument()
      expect(within(aprovacao).getByText('Alunos com nota a partir de 6,0')).toBeInTheDocument()
      const ana = screen.getByText('Ana').closest('tr')
      expect(within(ana).getByText('4,0')).toBeInTheDocument()
    } finally {
      mocks.stable.submissions = original
      window.matchMedia = matchMedia
    }
  })

  it('[UC-NOTAS-008] sem o quadro do servidor, a média fica "-" (o navegador não calcula)', async () => {
    const original = mocks.stable.submissions
    mocks.stable.submissions = [entrega('a1', 'ana@x.local', 'Ana', 80)]
    mocks.gradebook = null
    try {
      renderPage()
      const media = screen.getByText('Média geral').closest('div').parentElement
      expect(within(media).getByText('-')).toBeInTheDocument()
      const ana = screen.getByText('Ana').closest('tr')
      expect(within(ana).queryByText('8,0')).not.toBeInTheDocument()
    } finally {
      mocks.stable.submissions = original
    }
  })

  it('[UC-NOTAS-008] lançamento rápido de avaliação da turma: tipo no seletor, só a nota, sem acertos nem cartão', async () => {
    const user = userEvent.setup()
    mocks.plan = {
      ativo: true, etapas: [{ ordem: 1, nome: 'Etapa única', peso: 1 }], itens: [], modulos: [], tipos: [], avisos: [], podeAlterar: true,
      manuais: [
        { id: 'man_1', titulo: 'Seminário de redes', tipo: 'seminario', tipoRotulo: 'Seminário', arquivado: false },
        { id: 'man_2', titulo: 'Trabalho antigo', tipo: 'trabalho', tipoRotulo: 'Trabalho', arquivado: true },
      ],
    }
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Lançar nota' }))
    const dialog = await screen.findByRole('dialog')
    await user.selectOptions(within(dialog).getByLabelText('Aluno'), 'ana@x.local')
    const select = within(dialog).getByLabelText('Prova ou avaliação')
    expect(within(select).getByRole('option', { name: 'Seminário - Seminário de redes' })).toBeInTheDocument()
    expect(within(select).queryByRole('option', { name: /Trabalho antigo/ })).not.toBeInTheDocument()
    await user.selectOptions(select, 'man_1')
    expect(within(dialog).queryByLabelText('Acertos')).not.toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Total de questões')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cartão-resposta' })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    expect(await within(dialog).findByText('Informe a nota de 0 a 10 (ex.: 8,5).')).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Nota (0 a 10)'), '8,5')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar nota' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/submissions/create', { studentEmail: 'ana@x.local', examKey: 'man_1', courseId: 'DES', studentClass: '1DES', grade: 8.5 }))
    // Avaliação da turma não pede questões, histórico nem totais da prova.
    const gets = mocks.get.mock.calls.map(([path]) => path)
    expect(gets.some((path) => path.includes('examKey=man_1') || path.includes('/evaluation/man_1'))).toBe(false)
  })

  it('[UC-IMPORT-004] "Importar notas" abre o assistente com as provas do curso e as avaliações da turma; pelo lançamento manual, já com a avaliação escolhida', async () => {
    const user = userEvent.setup()
    mocks.plan = {
      ativo: true, etapas: [], modulos: [], tipos: [], avisos: [], itens: [], podeAlterar: true,
      manuais: [{ id: 'man_1', titulo: 'Seminário de redes', tipo: 'seminario', tipoRotulo: 'Seminário', arquivado: false }],
    }
    renderPage()
    await waitFor(() => expect(mocks.get.mock.calls.some(([path]) => path.includes('/structure'))).toBe(true))
    await user.click(screen.getByRole('button', { name: 'Importar notas' }))
    let dialog = await screen.findByRole('dialog', { name: 'Importar notas por planilha' })
    expect(within(dialog).getByText(/Desenvolvimento · Turma 1DES/)).toBeInTheDocument()
    const select = within(dialog).getByLabelText('Avaliação')
    expect(within(select).getByRole('option', { name: 'Módulo 1 - Prova 2' })).toBeInTheDocument()
    expect(within(select).getByRole('option', { name: 'Seminário - Seminário de redes' })).toBeInTheDocument()
    expect(select).toHaveValue('')
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    await user.click(screen.getByRole('button', { name: 'Lançar nota' }))
    const manual = await screen.findByRole('dialog', { name: 'Lançamento manual' })
    await user.selectOptions(within(manual).getByLabelText('Prova ou avaliação'), 'man_1')
    await user.click(within(manual).getByRole('button', { name: 'Importar notas' }))
    dialog = await screen.findByRole('dialog', { name: 'Importar notas por planilha' })
    expect(within(dialog).getByLabelText('Avaliação')).toHaveValue('man_1')
    expect(screen.queryByRole('dialog', { name: 'Lançamento manual' })).not.toBeInTheDocument()
  })

  it('[UC-NOTAS-008] a aba "Plano de avaliação" mostra o plano da turma', async () => {
    const user = userEvent.setup()
    mocks.plan = {
      ativo: true, etapas: [{ ordem: 1, nome: 'Etapa única', peso: 1 }], manuais: [], modulos: [], tipos: [], avisos: [], podeAlterar: true,
      itens: [{ id: 'Avaliacao_P2', titulo: 'Prova 2', origem: 'prova', etapa: 1, peso: 1, recuperacaoDe: null, fora: false, notasLancadas: 1, notasPublicadas: 1 }],
    }
    renderPage()
    await user.click(screen.getByRole('tab', { name: 'Plano de avaliação' }))
    const panel = screen.getByRole('region', { name: 'Plano de avaliação da turma' })
    expect(within(panel).getByRole('listitem', { name: 'Prova 2' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Salvar plano' })).toBeDisabled()
  })
})

// A18 (P3-S4b): o caminho até a tela Corrigir. A fila vem de GET /api/admin/corrections e a
// entrega que espera o professor vem com awaitingCorrection (enrichSubmissionsWithAttemptResult).
describe('Resultados · correção do professor (A18)', () => {
  function Where() {
    const location = useLocation()
    return <output data-testid="where">{location.pathname}{location.search}</output>
  }

  it('[UC-CORRECAO-001] aviso com "Corrigir provas (N)" leva para a tela Corrigir', async () => {
    mocks.corrections = { pendentes: [{ submissionId: 's1' }, { submissionId: 's2' }], total: 2 }
    render(
      <MemoryRouter initialEntries={['/resultados']}>
        <Routes>
          <Route path="/resultados" element={<ResultadosPage />} />
          <Route path="/resultados/correcao" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByText('2 entregas aguardam a sua correção.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Corrigir provas (2)' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/resultados/correcao')
  })

  it('[UC-PAPEIS-004] para a Coordenação, o aviso fala da correção do professor (ela não corrige)', async () => {
    mocks.auth = {
      role: 'admin', accountRole: 'coordenacao', readOnly: true,
      effectivePermissions: ['page.dashboard', 'page.results', 'page.classes', 'page.students', 'page.forum', 'page.assignments', 'reports.view'],
    }
    mocks.corrections = { pendentes: [{ submissionId: 's1' }], total: 1 }
    renderPage()
    expect(await screen.findByText('1 entrega aguarda a correção do professor.')).toBeInTheDocument()
    expect(screen.queryByText(/a sua correção/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ver correções (1)' })).toBeInTheDocument()
  })

  it('[UC-CORRECAO-001] correctionPath leva a entrega, a prova e a aplicação do filtro', () => {
    expect(correctionPath({})).toBe('/resultados/correcao')
    expect(correctionPath({ examKey: 'P1', applicationId: 'app-1' })).toBe('/resultados/correcao?examKey=P1&applicationId=app-1')
    expect(correctionPath({ id: 's1', examKey: 'P1' })).toBe('/resultados/correcao?submissionId=s1&examKey=P1')
  })

  it('[UC-CORRECAO-001] sem nada para corrigir, nenhum aviso', () => {
    mocks.corrections = { pendentes: [], total: 0 }
    renderPage()
    expect(screen.queryByText(/aguardam? a sua correção/)).not.toBeInTheDocument()
  })

  it('[UC-CORRECAO-001] a prova que espera o professor diz "Aguardando correção" (não a nota parcial) e abre a correção dela', async () => {
    const original = { ...mocks.stable.submissions[0] }
    Object.assign(mocks.stable.submissions[0], { id: 'esp', score: 40, scoreInvalid: false, awaitingCorrection: true, aguardandoCorrecao: true, gradePublished: false })
    mocks.get.mockImplementation(async (path) => (path.includes('/review') ? { questions: [], history: [] } : {}))
    try {
      render(
        <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local/prova/esp']}>
          <Routes>
            <Route path="/resultados/aluno/:studentId/prova/:submissionId" element={<ResultadosPage />} />
            <Route path="/resultados/correcao" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      )
      const nota = (await screen.findByText('Nota')).parentElement
      expect(within(nota).getByText('Aguardando correção')).toBeInTheDocument()
      expect(within(nota).queryByText('4,0')).not.toBeInTheDocument()
      expect(screen.queryByText(/nota vazia ou fora da escala/)).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Corrigir esta prova' }))
      expect(screen.getByTestId('where')).toHaveTextContent('/resultados/correcao?submissionId=esp&examKey=Avaliacao_P2')
    } finally {
      for (const key of Object.keys(mocks.stable.submissions[0])) delete mocks.stable.submissions[0][key]
      Object.assign(mocks.stable.submissions[0], original)
    }
  })

  it('[UC-PAPEIS-004] na prova que espera o professor, a Coordenação lê "a correção do professor", não "a sua correção"', async () => {
    mocks.auth = {
      role: 'admin', accountRole: 'coordenacao', readOnly: true,
      effectivePermissions: ['page.dashboard', 'page.results', 'page.classes', 'page.students', 'page.forum', 'page.assignments', 'reports.view'],
    }
    const original = { ...mocks.stable.submissions[0] }
    Object.assign(mocks.stable.submissions[0], { id: 'esp', score: 40, scoreInvalid: false, awaitingCorrection: true, aguardandoCorrecao: true, gradePublished: false })
    mocks.get.mockImplementation(async (path) => (path.includes('/review') ? { questions: [], history: [] } : {}))
    try {
      render(
        <MemoryRouter initialEntries={['/resultados/aluno/ana%40x.local/prova/esp']}>
          <Routes>
            <Route path="/resultados/aluno/:studentId/prova/:submissionId" element={<ResultadosPage />} />
          </Routes>
        </MemoryRouter>,
      )
      expect(await screen.findByText(/Esta entrega tem questões que esperam a correção do professor\./)).toBeInTheDocument()
      expect(screen.queryByText(/a sua correção/)).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Ver a correção' })).toBeInTheDocument()
    } finally {
      for (const key of Object.keys(mocks.stable.submissions[0])) delete mocks.stable.submissions[0][key]
      Object.assign(mocks.stable.submissions[0], original)
    }
  })
})
