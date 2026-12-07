import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AlunosPage from './AlunosPage'
import { api } from '../../lib/api'

// Alunos da turma (/alunos) por papel (B1, contrato C2 do P4): criar, alterar e redefinir a
// senha pedem students.edit; o histórico de provas vem de Resultados (page.results).
const mocks = vi.hoisted(() => ({ auth: {}, paths: [], students: null, post: null, allClasses: null }))
const STUDENTS = [{ name: 'Ana Souza', email: 'ana@x.local', status: 'Ativo', classes: [{ name: '1DES', courseId: 'C1' }] }]
const CLASSES = [{ name: '1DES', courseId: 'C1' }]
const ALL_CLASSES = [...CLASSES, { name: '2DES', courseId: 'C1' }, { name: '2DES', courseId: 'C2' }]

vi.mock('../../lib/api', () => ({ api: { get: vi.fn(async () => ({})), post: (...args) => (mocks.post ? mocks.post(...args) : undefined) }, downloadFile: vi.fn() }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'C1', courseName: 'Curso', className: '1DES' }) }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => {
    mocks.paths.push(path)
    const ok = (data) => ({ data, loading: false, error: null, refetch: vi.fn() })
    if (String(path).startsWith('/api/admin/students?')) return ok(mocks.students || STUDENTS)
    if (String(path).startsWith('/api/admin/classes?')) return ok(CLASSES)
    if (path === '/api/admin/classes') return ok(mocks.allClasses || ALL_CLASSES)
    if (path === '/api/courses') return ok([{ id: 'C1', name: 'Curso' }, { id: 'C2', name: 'Outro curso' }])
    return ok(path ? [] : null)
  },
}))
afterEach(() => { mocks.auth = {}; mocks.paths = []; mocks.students = null; mocks.post = null; mocks.allClasses = null; cleanup() })

const COORDENACAO = { accountRole: 'coordenacao', readOnly: true, effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.results', 'page.forum', 'page.assignments', 'reports.view'] }
const MONITOR = { accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'page.monitor'] }

async function openMenu() {
  render(<MemoryRouter><AlunosPage /></MemoryRouter>)
  // Fase 4, B7: o botão de ações tem o nome da linha (sem getRowLabel na tela, a posição).
  await userEvent.click(screen.getByRole('button', { name: 'Ações da linha 1' }))
  return within(screen.getByRole('dialog'))
}

describe('[UC-PAPEIS-001] Alunos da turma: ações de cadastro só com students.edit', () => {
  it('o professor cria, edita e redefine a senha', async () => {
    mocks.auth = { accountRole: 'professor' }
    const menu = await openMenu()
    expect(screen.getByRole('button', { name: 'Novo aluno' })).toBeInTheDocument()
    expect(menu.getByRole('button', { name: 'Editar' })).toBeInTheDocument()
    expect(menu.getByRole('button', { name: 'Redefinir senha' })).toBeInTheDocument()
    expect(menu.getByRole('button', { name: 'Histórico' })).toBeInTheDocument()
  })

  it('a Coordenação (só consulta) não vê Novo aluno, Editar nem Redefinir senha', async () => {
    mocks.auth = COORDENACAO
    const menu = await openMenu()
    expect(screen.queryByRole('button', { name: 'Novo aluno' })).toBeNull()
    expect(menu.queryByRole('button', { name: 'Editar' })).toBeNull()
    expect(menu.queryByRole('button', { name: 'Redefinir senha' })).toBeNull()
    expect(menu.getByRole('button', { name: 'Histórico' })).toBeInTheDocument()
  })

  it('o Professor auxiliar também não, e sem o Histórico de provas (nem a consulta a Resultados)', async () => {
    mocks.auth = MONITOR
    const menu = await openMenu()
    expect(screen.queryByRole('button', { name: 'Novo aluno' })).toBeNull()
    expect(menu.queryByRole('button', { name: 'Editar' })).toBeNull()
    expect(menu.queryByRole('button', { name: 'Redefinir senha' })).toBeNull()
    expect(menu.queryByRole('button', { name: 'Histórico' })).toBeNull()
    expect(mocks.paths.some((path) => String(path).startsWith('/api/admin/submissions'))).toBe(false)
  })
})

// Ajuste 2 do B1: Liberações (estrutura do curso, page.editor, e liberação, page.materials)
// aparecia para o auxiliar, a Secretaria e a Coordenação e dava 403 com uma mensagem
// enganosa; o formulário de observação aparecia para a Coordenação, que só consulta.
const SECRETARIA = { accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students', 'students.edit', 'students.import', 'enrollments.approve', 'students.certificates', 'reports.view'] }

describe('[UC-PAPEIS-001] Alunos da turma: Liberações e observações só para quem pode usar', () => {
  it('o professor tem Liberações; o auxiliar, a Secretaria e a Coordenação não', async () => {
    mocks.auth = { accountRole: 'professor' }
    let menu = await openMenu()
    expect(menu.getByRole('button', { name: 'Liberações' })).toBeInTheDocument()
    for (const auth of [MONITOR, SECRETARIA, COORDENACAO]) {
      cleanup()
      mocks.auth = auth
      menu = await openMenu()
      expect(menu.getByRole('button', { name: 'Observações' })).toBeInTheDocument()
      expect(menu.queryByRole('button', { name: 'Liberações' })).toBeNull()
    }
  })

  it('a Coordenação lê as observações sem o formulário de registrar; o auxiliar registra', async () => {
    mocks.auth = COORDENACAO
    let menu = await openMenu()
    await userEvent.click(menu.getByRole('button', { name: 'Observações' }))
    expect(await screen.findByText('Sua conta consulta as observações, sem registrar.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar' })).toBeNull()
    cleanup()
    mocks.auth = MONITOR
    menu = await openMenu()
    await userEvent.click(menu.getByRole('button', { name: 'Observações' }))
    expect(await screen.findByRole('button', { name: 'Registrar' })).toBeInTheDocument()
    expect(screen.queryByText('Sua conta consulta as observações, sem registrar.')).toBeNull()
  })
})

// Fase 3, C12 (P5-S4, CRIT-11): atalho para os grupos da turma ativa, também para a
// Coordenação (a tela de grupos é só de consulta para ela).
describe('[UC-GRUPO-001] Alunos da turma: atalho Grupos', () => {
  it('o botão Grupos abre /turmas/<curso>/<turma>/grupos', async () => {
    const { Routes, Route, useLocation } = await import('react-router-dom')
    function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
    mocks.auth = COORDENACAO
    render(<MemoryRouter initialEntries={['/alunos']}><Routes><Route path="/alunos" element={<AlunosPage />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: 'Grupos' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/turmas/C1/1DES/grupos')
  })
})

// Fase 3, C20 (P4-S6, UXI-18): seleção em lote na lista da turma e o botão Importar planilha.
const TURMA = ['Ana Souza', 'Bruno Lima', 'Carla Dias', 'Davi Reis'].map((name, i) => ({
  name, email: `${name.split(' ')[0].toLowerCase()}@x.local`, matricula: `M${i + 1}`, status: 'Ativo', classes: [{ name: '1DES', courseId: 'C1' }],
}))

describe('[UC-IMPORT-001] Alunos da turma: seleção em lote e importar planilha', () => {
  it('seleciona 3 alunos e matricula os 3 em outra turma (com o curso da turma)', async () => {
    mocks.auth = { accountRole: 'professor' }
    mocks.students = TURMA
    const posts = []
    mocks.post = async (path, body) => { posts.push([path, body]); return { success: true, updated: 3, skipped: [] } }
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    for (const name of ['Ana Souza', 'Bruno Lima', 'Davi Reis']) await userEvent.click(screen.getByRole('checkbox', { name: `Selecionar ${name}` }))
    const bar = within(screen.getByRole('region', { name: 'Ações em lote' }))
    expect(bar.getByText('3 alunos selecionados')).toBeInTheDocument()
    await userEvent.click(bar.getByRole('button', { name: 'Matricular em outra turma' }))
    const dialog = within(screen.getByRole('dialog'))
    // A turma aberta não aparece como destino; o mesmo nome em outro curso aparece com o curso.
    const options = dialog.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Selecione…', '2DES · Curso', '2DES · Outro curso'])
    await userEvent.selectOptions(dialog.getByLabelText('Turma de destino'), 'C2::2DES')
    await userEvent.click(dialog.getByRole('button', { name: 'Aplicar' }))
    expect(posts).toEqual([['/api/admin/student/bulk-enroll', { emails: ['ana@x.local', 'bruno@x.local', 'davi@x.local'], courseId: 'C2', className: '2DES' }]])
    expect(await screen.findByText('3 alunos atualizados.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Ações em lote' })).toBeNull()
  })

  it('Selecionar todos e Mudar situação mandam todos da lista ao bulk-status; o que o servidor pula aparece', async () => {
    mocks.auth = { accountRole: 'professor' }
    mocks.students = TURMA
    const posts = []
    mocks.post = async (path, body) => { posts.push([path, body]); return { success: true, updated: 3, skipped: [{ email: 'ana@x.local', reason: 'Já está nesta situação.' }] } }
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mudar situação' }))
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Nova situação'), 'Inativo')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aplicar' }))
    expect(posts).toEqual([['/api/admin/student/bulk-status', { emails: TURMA.map((s) => s.email), status: 'Inativo' }]])
    expect(await screen.findByText('ana@x.local: Já está nesta situação.')).toBeInTheDocument()
  })

  it('sem outra turma na conta, o diálogo diz isso', async () => {
    mocks.auth = { accountRole: 'professor' }
    mocks.students = TURMA
    mocks.allClasses = CLASSES
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Ana Souza' }))
    await userEvent.click(screen.getByRole('button', { name: 'Matricular em outra turma' }))
    expect(within(screen.getByRole('dialog')).getByText('Não há outra turma disponível para a sua conta.')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aplicar' })).toBeDisabled()
  })

  it('Exportar baixa um CSV só com os selecionados', async () => {
    mocks.auth = { accountRole: 'professor' }
    mocks.students = TURMA
    const blobs = []
    const createObjectURL = vi.fn((blob) => { blobs.push(blob); return 'blob:x' })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = vi.fn()
    try {
      render(<MemoryRouter><AlunosPage /></MemoryRouter>)
      await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Carla Dias' }))
      await userEvent.click(screen.getByRole('button', { name: 'Exportar' }))
      // Blob do jsdom sem .text(): lê os bytes pelo FileReader (o BOM fica nos 3 primeiros).
      const bytes = new Uint8Array(await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(blobs[0]) }))
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
      const text = new TextDecoder().decode(bytes.slice(3))
      expect(text.split('\r\n')).toEqual(['"Nome";"Nome social";"E-mail";"Matrícula";"Turmas";"Situação"', '"Carla Dias";"";"carla@x.local";"M3";"1DES";"Ativo"'])
    } finally {
      URL.createObjectURL = original.create
      URL.revokeObjectURL = original.revoke
      click.mockRestore()
    }
  })

  it('Importar planilha e as ações de cadastro seguem as permissões; Exportar vale para quem só consulta', async () => {
    mocks.students = TURMA
    mocks.auth = SECRETARIA
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Importar planilha' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Selecionar todos' })).toBeInTheDocument()
    for (const auth of [COORDENACAO, MONITOR]) {
      cleanup()
      mocks.auth = auth
      render(<MemoryRouter><AlunosPage /></MemoryRouter>)
      expect(screen.queryByRole('button', { name: 'Importar planilha' })).toBeNull()
      // A Coordenação (só consulta) seleciona para exportar a lista; matricular e mudar a
      // situação pedem students.edit.
      await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Ana Souza' }))
      const bar = within(screen.getByRole('region', { name: 'Ações em lote' }))
      expect(bar.getByRole('button', { name: 'Exportar' })).toBeInTheDocument()
      expect(bar.queryByRole('button', { name: 'Matricular em outra turma' })).toBeNull()
      expect(bar.queryByRole('button', { name: 'Mudar situação' })).toBeNull()
    }
  })

  it('a barra de ações vem depois da lista e fica presa ao rodapé; a caixa de seleção tem 44 px de toque', async () => {
    mocks.auth = { accountRole: 'professor' }
    mocks.students = TURMA
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    const box = screen.getByRole('checkbox', { name: 'Selecionar Ana Souza' })
    // O rótulo em volta da caixa é a área de toque (w-11 h-11 = 44 px).
    expect(box.closest('label').className).toMatch(/\bw-11\b/)
    expect(box.closest('label').className).toMatch(/\bh-11\b/)
    await userEvent.click(box)
    const bar = screen.getByRole('region', { name: 'Ações em lote' })
    // lote-barra (index.css) é sticky no rodapé: precisa vir depois da tabela para grudar
    // embaixo enquanto a lista rola.
    expect(bar.className).toMatch(/\blote-barra\b/)
    expect(screen.getByRole('table').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('Importar planilha abre o assistente com o curso e a turma abertos', async () => {
    mocks.auth = { accountRole: 'professor' }
    render(<MemoryRouter><AlunosPage /></MemoryRouter>)
    await userEvent.click(screen.getByRole('button', { name: 'Importar planilha' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Importar alunos por planilha' }))
    expect(dialog.getByText(/Passo 1 de 4 · Arquivo · Curso · Turma 1DES/)).toBeInTheDocument()
    expect(dialog.queryByLabelText('Curso')).toBeNull()
  })
})

// Fase 4, B10 (G2-S1b; ACS-10, contrato C-PRIMITIVOS "Switch sempre com nome"): na Liberação
// individual cada interruptor diz o que libera. Antes o leitor de tela lia só "interruptor".
describe('[UC-PRIMITIVO-015] Alunos da turma: Liberação individual com nome em cada interruptor', () => {
  afterEach(() => api.get.mockImplementation(async () => ({})))

  it('o interruptor de cada apostila e prova tem o nome do item e o estado em aria-checked', async () => {
    mocks.auth = { accountRole: 'professor' }
    api.get.mockImplementation(async (path) => {
      if (String(path).includes('/structure')) return { structure: [{ name: 'Módulo 1', units: [{ name: 'Unidade 1', apostilaKey: 'Apostila_U1', avaliacaoKey: 'Avaliacao_U1' }] }] }
      if (String(path).startsWith('/api/status?')) return { releasedItems: { Apostila_U1: true } }
      return {}
    })
    const menu = await openMenu()
    await userEvent.click(menu.getByRole('button', { name: 'Liberações' }))
    const apostila = await screen.findByRole('switch', { name: 'Liberar para o aluno: Apostila de Módulo 1 - Unidade 1' })
    expect(apostila).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: 'Liberar para o aluno: Prova de Módulo 1 - Unidade 1' })).toHaveAttribute('aria-checked', 'false')
  })
})
