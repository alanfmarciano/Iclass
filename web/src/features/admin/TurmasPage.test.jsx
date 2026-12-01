import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TurmasPage, { courseCertificateChange, courseCertificateForm, courseCertificatePayload } from './TurmasPage'

// Criar, alterar, excluir e restaurar curso vão pelas rotas novas do painel
// (/api/admin/courses, SEG-12): as antigas (/api/courses) respondem 410.
const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  get: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  apiData: {},
  auth: { role: 'admin', accountRole: 'admin' },
}))

vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post, put: mocks.put, delete: mocks.del } }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => ({ data: (path && mocks.apiData[path]) || null, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))

function renderPage() {
  return render(<MemoryRouter><TurmasPage /></MemoryRouter>)
}

describe('TurmasPage · cursos', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = { role: 'admin', accountRole: 'admin' }
    mocks.apiData = {
      '/api/admin/course-summaries?includeDeleted=1': [
        { id: 'DES', name: 'Técnico em TI', description: 'Desenvolvimento', schoolId: 'escola-a', status: 'active', stats: { classCount: 1, studentCount: 3 } },
      ],
      '/api/admin/classes': [{ name: '1DES', courseId: 'DES', period: 'Manhã' }],
      '/api/admin/schools': [{ id: 'escola-a', name: 'Escola A' }, { id: 'escola-b', name: 'Escola B' }],
      '/api/admin/accounts': [],
      '/api/admin/archived-courses': [],
    }
    mocks.post.mockResolvedValue({ success: true, course: { id: 'NOVO' } })
    mocks.put.mockResolvedValue({ success: true })
    mocks.del.mockResolvedValue({ success: true })
  })
  afterEach(cleanup)

  it('[UC-AJUDA-002] o "?" ao lado de "Cursos e turmas" leva ao tema Turmas da Ajuda', async () => {
    renderPage()
    const link = await screen.findByRole('link', { name: 'Ajuda sobre esta tela' })
    expect(link).toHaveAttribute('href', '/ajuda#turmas')
  })

  it('[UC-CURSO-001] "Novo curso" cria pelo painel (/api/admin/courses), sem mandar a estrutura', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Novo curso' }))
    const dialog = screen.getByRole('dialog', { name: 'Novo curso' })
    await user.type(within(dialog).getByLabelText('Código do curso'), 'novo')
    await user.type(within(dialog).getByLabelText('Nome'), 'Curso novo')
    await user.selectOptions(within(dialog).getByLabelText('Escola'), 'escola-b')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/courses', { id: 'NOVO', name: 'Curso novo', description: '', schoolId: 'escola-b', permitirImpressao: true }))
    expect(mocks.post.mock.calls.some(([path]) => path === '/api/courses')).toBe(false)
  })

  // Fase 3, C17 / P5-S3 (D25 do P5): o curso sem o campo (de antes desta versão) abre com
  // a impressão ligada; desligar manda permitirImpressao false no PUT.
  it('[UC-CONTEUDO-002] "Editar" mostra "Alunos podem imprimir..." ligado no curso antigo e desligar manda false', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    const dialog = screen.getByRole('dialog', { name: 'Editar curso' })
    const toggle = within(dialog).getByRole('switch', { name: /Alunos podem imprimir/ })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(dialog).toHaveTextContent('Alunos podem imprimir ou salvar a apostila em PDF')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/api/admin/courses/DES', expect.objectContaining({ permitirImpressao: false })))
  })

  it('[UC-CURSO-001] "Editar" e "Excluir" usam PUT e DELETE em /api/admin/courses/:id', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    const dialog = screen.getByRole('dialog', { name: 'Editar curso' })
    const name = within(dialog).getByLabelText('Nome')
    await user.clear(name)
    await user.type(name, 'Técnico em Informática')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/api/admin/courses/DES', { name: 'Técnico em Informática', description: 'Desenvolvimento', schoolId: 'escola-a', permitirImpressao: true }))

    await user.click(screen.getByRole('button', { name: 'Excluir' }))
    const confirm = screen.getByRole('dialog', { name: 'Excluir curso?' })
    // O curso excluído pode ser restaurado: o diálogo não diz mais que não tem volta (C0a).
    expect(confirm).toHaveTextContent('O curso ficará desativado e poderá ser restaurado.')
    expect(confirm).not.toHaveTextContent('não pode ser desfeita')
    await user.click(within(confirm).getByRole('button', { name: 'Excluir' }))
    await waitFor(() => expect(mocks.del).toHaveBeenCalledWith('/api/admin/courses/DES', { timeoutMs: 0 }))
  })

  it('[UC-CURSO-001] "Restaurar" um curso excluído usa PUT em /api/admin/courses/:id', async () => {
    mocks.apiData['/api/admin/course-summaries?includeDeleted=1'] = [
      { id: 'OLD', name: 'Curso antigo', schoolId: 'escola-a', status: 'deleted', deleted: true, deletedAt: '2026-01-01T00:00:00Z' },
    ]
    const user = userEvent.setup()
    renderPage()
    await user.selectOptions(screen.getByLabelText('Filtrar por status'), 'deleted')
    await user.click(await screen.findByRole('button', { name: 'Restaurar' }))
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/api/admin/courses/OLD', { status: 'active', deleted: false, deletedAt: null }))
  })

  it('conta que não é administrador vê o total de professores da turma que o servidor manda (não "0 professor(es)")', async () => {
    const user = userEvent.setup()
    mocks.auth = { role: 'admin', accountRole: 'secretaria', effectivePermissions: ['page.classes'] }
    mocks.apiData['/api/admin/classes'] = [
      { name: '1DES', courseId: 'DES', period: 'Manhã', professorCount: 2 },
      { name: '2DES', courseId: 'DES', period: 'Tarde', professorCount: 0 },
    ]
    delete mocks.apiData['/api/admin/accounts']
    renderPage()
    await user.click(screen.getByRole('button', { name: /Técnico em TI/ }))
    expect(screen.getByText('2 professor(es)')).toBeInTheDocument()
    expect(screen.getByText('0 professor(es)')).toBeInTheDocument()
    expect(screen.getAllByText('Sem professor')).toHaveLength(1)
  })

  // Fase 3, B10 (P2-S9, FUN-05): quem gerencia turmas encerra a aberta e reabre a encerrada;
  // a encerrada mostra a marca e a data; o professor não tem os botões.
  it('[UC-CURSO-003] turma aberta tem "Encerrar turma" (abre o resumo do servidor); a encerrada mostra a marca e "Reabrir turma"', async () => {
    const user = userEvent.setup()
    mocks.apiData['/api/admin/classes'] = [
      { name: '1DES', courseId: 'DES', period: 'Manhã', encerrada: false, encerramento: null },
      { name: '2DES', courseId: 'DES', period: 'Tarde', encerrada: true, encerramento: { encerrada: true, situacao: 'encerrada', em: Date.UTC(2026, 6, 10, 15), por: 'admin@teste.local' } },
    ]
    mocks.get.mockResolvedValue({ turma: { courseId: 'DES', name: '1DES' }, alunos: 0, situacoes: [], pendencias: [], avisos: [], podeEncerrar: true })
    renderPage()
    expect(screen.getAllByText('Encerrada')).toHaveLength(1)
    expect(screen.getByText(/Encerrada em 10\/07\/2026 por admin@teste.local/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Encerrar turma 2DES' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Reabrir turma 2DES' })).toBeInTheDocument()
    // A encerrada não tem "Excluir" (o servidor recusa com 409: reabra antes).
    expect(screen.getByRole('button', { name: 'Excluir turma 1DES' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Excluir turma 2DES' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Encerrar turma 1DES' }))
    expect(await screen.findByRole('dialog', { name: 'Encerrar a turma 1DES?' })).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/class/close-summary?courseId=DES&name=1DES')
  })

  it('[UC-CURSO-003] o professor não encerra nem reabre turma', () => {
    mocks.auth = { role: 'professor', accountRole: 'professor' }
    mocks.apiData['/api/admin/classes'] = [{ name: '1DES', courseId: 'DES', period: 'Manhã', encerrada: true, encerramento: { encerrada: true, em: Date.now() } }]
    renderPage()
    expect(screen.getByText('Encerrada')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Encerrar turma|Reabrir turma/ })).toBeNull()
  })

  // Fase 3, C12 (P5-S4, CRIT-11): "Grupos" na turma para quem tem a tela Alunos, também o
  // professor (que não vê as ações de administração da turma).
  it('[UC-GRUPO-001] o professor vê "Grupos" na turma e abre a tela da turma', async () => {
    const { Routes, Route, useLocation } = await import('react-router-dom')
    function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
    mocks.auth = { role: 'professor', accountRole: 'professor' }
    render(<MemoryRouter initialEntries={['/turmas']}><Routes><Route path="/turmas" element={<TurmasPage />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>)
    expect(screen.queryByRole('button', { name: /Editar turma 1DES/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Grupos da turma 1DES' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/turmas/DES/1DES/grupos')
  })

  // Fase 3, C15 (P5-S6b, CRIT-08): "Ver como aluno" na turma para quem tem o conteúdo das
  // turmas; a Coordenação (só consulta) e quem não vê conteúdo não têm o botão.
  it('[UC-PREVIA-004] "Ver como aluno" na turma abre o diálogo da pré-visualização', async () => {
    mocks.auth = { role: 'admin', accountRole: 'professor', effectivePermissions: ['page.classes', 'page.materials', 'page.students'] }
    mocks.get.mockResolvedValue({ success: true, grupos: [] })
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: 'Ver como aluno da turma 1DES' }))
    expect(screen.getByRole('dialog', { name: 'Ver o portal como um aluno de 1DES' })).toHaveTextContent('Nada do que você fizer na pré-visualização é gravado. A prova não começa.')
    cleanup()
    mocks.auth = { role: 'admin', accountRole: 'coordenacao', readOnly: true, effectivePermissions: ['page.classes', 'page.materials', 'page.students'] }
    renderPage()
    expect(screen.queryByRole('button', { name: /Ver como aluno/ })).toBeNull()
    cleanup()
    mocks.auth = { role: 'admin', accountRole: 'secretaria', effectivePermissions: ['page.classes', 'page.students'] }
    renderPage()
    expect(screen.queryByRole('button', { name: /Ver como aluno/ })).toBeNull()
  })
})

// Fase 3, B17 (P4-S12, FUN-07): o curso guarda a configuração do certificado (carga
// horária, requisitos) e a turma tem "Certificados" para quem tem students.certificates.
describe('TurmasPage · certificados', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = { role: 'admin', accountRole: 'admin' }
    mocks.apiData = {
      '/api/admin/course-summaries?includeDeleted=1': [
        { id: 'DES', name: 'Técnico em TI', description: 'Desenvolvimento', schoolId: 'escola-a', status: 'active', stats: { classCount: 1, studentCount: 3 } },
      ],
      '/api/admin/classes': [{ name: '1DES', courseId: 'DES', period: 'Manhã' }],
      '/api/admin/schools': [{ id: 'escola-a', name: 'Escola A' }],
      '/api/admin/accounts': [],
    }
  })
  afterEach(() => cleanup())

  it('[UC-CERT-008] helpers da configuração: curso antigo vale o padrão e só manda o que mudou', () => {
    expect(courseCertificateForm({})).toEqual({ habilitado: true, cargaHoraria: '', exigirAprovacao: true, exigirFrequencia: true })
    expect(courseCertificateForm({ certificado: { habilitado: false, cargaHoraria: 800, exigirAprovacao: false, exigirFrequencia: true } })).toEqual({ habilitado: false, cargaHoraria: '800', exigirAprovacao: false, exigirFrequencia: true })
    expect(courseCertificatePayload({ habilitado: true, cargaHoraria: ' 1200 ', exigirAprovacao: true, exigirFrequencia: false })).toEqual({ habilitado: true, cargaHoraria: 1200, exigirAprovacao: true, exigirFrequencia: false })
    const initial = courseCertificateForm({})
    expect(courseCertificateChange({ certificado: initial, certificadoInicial: { ...initial } })).toEqual({})
    expect(courseCertificateChange({ certificado: { ...initial, cargaHoraria: '' }, certificadoInicial: initial })).toEqual({})
    expect(courseCertificateChange({ certificado: { ...initial, cargaHoraria: '400' }, certificadoInicial: initial })).toEqual({ certificado: { habilitado: true, cargaHoraria: 400, exigirAprovacao: true, exigirFrequencia: true } })
  })

  it('[UC-CERT-008] "Editar" curso manda a carga horária e os requisitos do certificado', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Editar' }))
    const dialog = screen.getByRole('dialog', { name: 'Editar curso' })
    await user.type(within(dialog).getByLabelText('Carga horária do certificado (horas)'), '800')
    await user.click(within(dialog).getByRole('switch', { name: 'Exigir a frequência mínima' }))
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.put).toHaveBeenCalledWith('/api/admin/courses/DES', expect.objectContaining({
      certificado: { habilitado: true, cargaHoraria: 800, exigirAprovacao: true, exigirFrequencia: false },
    })))
  })

  it('[UC-CERT-008] "Certificados" na turma para o administrador e a Secretaria; o professor não tem', async () => {
    mocks.apiData['/api/admin/certificates?courseId=DES&studentClass=1DES'] = {
      turma: { courseId: 'DES', nome: '1DES', curso: 'Técnico em TI' }, configuracao: { habilitado: true }, padroes: {}, alunos: [], limites: {},
    }
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Certificados da turma 1DES' }))
    const dialog = screen.getByRole('dialog', { name: 'Certificados da turma 1DES' })
    expect(within(dialog).getByText('Nenhum aluno matriculado nesta turma.')).toBeInTheDocument()
    cleanup()
    mocks.auth = { role: 'admin', accountRole: 'secretaria', effectivePermissions: ['page.classes', 'page.students', 'students.certificates'] }
    renderPage()
    expect(screen.getByRole('button', { name: 'Certificados da turma 1DES' })).toBeInTheDocument()
    cleanup()
    mocks.auth = { role: 'professor', accountRole: 'professor' }
    renderPage()
    expect(screen.queryByRole('button', { name: /Certificados da turma/ })).toBeNull()
  })
})

// Período letivo da turma e disciplinas pela tela (B8 / P2-S8, FUN-05). Antes, o
// formulário da turma não tinha o seletor (o servidor já aceitava periodoLetivoId desde o
// B5), a turma não mostrava o período e "Período" era o rótulo do turno.
describe('TurmasPage · período letivo da turma', () => {
  const TERMS = {
    periodos: [
      { id: 'per_1', nome: '2027 · 1º semestre', inicio: '2027-02-01', fim: '2027-07-09', schoolId: null, situacao: 'aberto', etapas: [], turmas: [], totalTurmas: 0, podeAlterar: true },
      { id: 'per_b', nome: 'Período da Escola B', inicio: '2027-02-01', fim: '2027-07-09', schoolId: 'escola-b', situacao: 'aberto', etapas: [], turmas: [], totalTurmas: 0, podeAlterar: true },
      { id: 'per_0', nome: '2026 · 2º semestre', inicio: '2026-08-03', fim: '2026-12-18', schoolId: null, situacao: 'encerrado', etapas: [], turmas: [], totalTurmas: 1, podeAlterar: true },
    ],
    escolas: [],
    podeCriar: true,
  }
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.auth = { role: 'admin', accountRole: 'admin' }
    mocks.apiData = {
      '/api/admin/course-summaries?includeDeleted=1': [
        { id: 'DES', name: 'Técnico em TI', schoolId: 'escola-a', status: 'active', stats: { classCount: 2, studentCount: 3 }, structure: [{ id: 'M1', name: 'Redes' }],
          disciplinas: [{ id: 'REDES', nome: 'Redes', cor: '', cargaHoraria: 80, professor: 'Prof. Carlos', modulos: ['M1'] }] },
      ],
      '/api/admin/classes': [
        { name: '1DES', courseId: 'DES', period: 'Manhã', periodoLetivoId: 'per_0' },
        { name: '2DES', courseId: 'DES', period: 'Noite' },
      ],
      '/api/admin/schools': [{ id: 'escola-a', name: 'Escola A' }, { id: 'escola-b', name: 'Escola B' }],
      '/api/admin/accounts': [],
      '/api/admin/archived-courses': [],
      '/api/admin/academic/terms': TERMS,
    }
    mocks.post.mockResolvedValue({ success: true })
  })
  afterEach(cleanup)

  it('[UC-CURSO-002] cada turma mostra o período letivo dela ou "Sem período letivo"; a seção lista os períodos', () => {
    renderPage()
    expect(screen.getByText('2026 · 2º semestre · encerrado')).toBeVisible()
    // Há período aberto que serve ao curso: o selo é um aviso.
    expect(screen.getByText('Sem período letivo')).toHaveClass('text-warning')
    expect(screen.getByRole('list', { name: 'Períodos letivos' })).toHaveTextContent('2027 · 1º semestre')
    expect(screen.getByRole('button', { name: 'Novo período letivo' })).toBeVisible()
  })

  it('[UC-CURSO-002] o formulário da turma liga ao período (Turno é o Manhã/Tarde/Noite) e só manda o período quando ele muda', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Editar turma 2DES' }))
    let dialog = screen.getByRole('dialog', { name: 'Editar turma' })
    expect(within(dialog).getByLabelText('Turno')).toHaveValue('Noite')
    const select = within(dialog).getByLabelText('Período letivo')
    // Só o aberto da instituição: o da Escola B não vale para este curso e o encerrado não recebe turma.
    expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual(['Sem período letivo', '2027 · 1º semestre (01/02/2027 a 09/07/2027)'])
    await user.selectOptions(select, 'per_1')
    expect(within(dialog).getByText(/Aulas de 01\/02\/2027 a 09\/07\/2027/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/update', expect.objectContaining({ name: '2DES', courseId: 'DES', period: 'Noite', periodoLetivoId: 'per_1' })))

    // Sem mexer no período: o pedido não leva o campo (o servidor deixa como está).
    mocks.post.mockClear()
    await user.click(screen.getByRole('button', { name: 'Editar turma 1DES' }))
    dialog = screen.getByRole('dialog', { name: 'Editar turma' })
    expect(within(dialog).getByLabelText('Período letivo')).toHaveValue('per_0')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/update', expect.anything()))
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty('periodoLetivoId')

    // Tirar do período: null.
    mocks.post.mockClear()
    await user.click(screen.getByRole('button', { name: 'Editar turma 1DES' }))
    dialog = screen.getByRole('dialog', { name: 'Editar turma' })
    await user.selectOptions(within(dialog).getByLabelText('Período letivo'), '')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/update', expect.objectContaining({ name: '1DES', periodoLetivoId: null })))
  })

  it('[UC-CURSO-002] sem a lista de períodos (falhou), o seletor fica travado e o pedido não tira a turma do período', async () => {
    const user = userEvent.setup()
    delete mocks.apiData['/api/admin/academic/terms']
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Editar turma 1DES' }))
    const dialog = screen.getByRole('dialog', { name: 'Editar turma' })
    expect(within(dialog).getByLabelText('Período letivo')).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/update', expect.anything()))
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty('periodoLetivoId')
  })

  it('[UC-CURSO-002] "Nova turma" já pode nascer no período', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Nova turma' }))
    const dialog = screen.getByRole('dialog', { name: 'Nova turma' })
    await user.type(within(dialog).getByLabelText('Nome da turma'), '3DES')
    await user.selectOptions(within(dialog).getByLabelText('Período letivo'), 'per_1')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/create', expect.objectContaining({ name: '3DES', period: 'Manhã', courseId: 'DES', periodoLetivoId: 'per_1' })))
  })

  it('[UC-CURSO-002] Disciplinas manda carga horária, professor e módulos de volta', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('button', { name: 'Disciplinas' }))
    const dialog = screen.getByRole('dialog', { name: 'Disciplinas do curso' })
    const carga = within(dialog).getByLabelText('Carga horária de Redes (horas)')
    expect(carga).toHaveValue('80')
    await user.clear(carga)
    await user.type(carga, '100')
    await user.click(within(dialog).getByRole('button', { name: 'Salvar disciplinas' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/course/disciplinas', {
      courseId: 'DES',
      disciplinas: [{ id: 'REDES', nome: 'Redes', cor: '', cargaHoraria: 100, professor: 'Prof. Carlos', modulos: ['M1'] }],
    }))
  })
})

