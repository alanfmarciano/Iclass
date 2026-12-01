import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AlunoGlobalEditPage from './AlunoGlobalEditPage'
import { MERGE_BACKUP_NOTICE } from './MesclarAlunosDialog'

// Mesclar cadastros (C22 / P4-S4): o "Mesclar com..." da ficha do Diretório, só do
// administrador; a busca do outro cadastro, a prévia lado a lado com "Trocar", os
// bloqueios e a confirmação com MESCLAR e o motivo.
const mocks = vi.hoisted(() => ({
  get: vi.fn(async () => []),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  role: 'admin',
  refetch: vi.fn(async () => true),
}))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: { accountRole: mocks.role } }) }))
vi.mock('./AlunosPage', () => ({ StudentFormTabs: () => null }))
vi.mock('./StudentAuditPanel', () => ({ StudentAuditPanel: () => null }))

const ANA = { id: 'alu_00000000000000a1', name: 'Ana Souza Lima', email: 'ana@x.local', matricula: 'MAT-500', status: 'Ativo', classes: [{ name: '1DES', courseId: 'DES' }] }
const DUP = { id: 'alu_00000000000000a2', name: 'Ana Souza Lima', email: 'ana.dup@x.local', matricula: 'MAT-500', status: 'Ativo', classes: [{ name: '2DES', courseId: 'DES' }] }
const BRUNO = { id: 'alu_00000000000000b1', name: 'Bruno Alves', email: 'bruno@x.local', status: 'Ativo', classes: [] }
const MERGED = { id: 'alu_00000000000000a3', name: 'Ana (antigo)', email: 'ana.antiga@x.local', status: 'Inativo', classes: [], mergedInto: ANA.id, mergedAt: Date.parse('2026-11-20T12:00:00Z') }
const ANON = { id: 'alu_00000000000000c9', name: 'Aluno anonimizado 1A2B3C', email: 'anonimizado-1a2b3c4d5e6f@anonimizado.invalid', status: 'Anonimizado', classes: [] }
const apiData = vi.hoisted(() => ({ students: null, empty: { data: [], loading: false, error: null, refetch: () => {} } }))
vi.mock('../../hooks/useApi', () => ({
  useApi: (path) => (path === '/api/admin/students' ? apiData.students : apiData.empty),
}))

function summary(student, turmas) {
  return { id: student.id, nome: student.name, nomeSocial: '', email: student.email, semEmail: false, matricula: student.matricula || '', situacao: student.status, turmas: turmas.map((nome) => ({ nome, curso: 'Desenvolvimento', courseId: 'DES' })), criadoEm: null, ultimoAcesso: null }
}
function plan({ keepId, mergeId }, extra = {}) {
  const fica = keepId === ANA.id ? ANA : DUP
  const sai = mergeId === DUP.id ? DUP : ANA
  return {
    success: true,
    fica: summary(fica, fica === ANA ? ['1DES'] : ['2DES']),
    sai: summary(sai, sai === ANA ? ['1DES'] : ['2DES']),
    contagens: { notas: 2, presencas: 5, progresso: 0, caderno: 1, anotacoes: 0, forum: 0, certificados: 1, matriculas: 1 },
    outros: [{ chave: 'assignmentSubmissions', rotulo: 'Trabalhos entregues', quantidade: 2 }],
    turmasNovas: [{ nome: '2DES', curso: 'Desenvolvimento' }],
    notasQueMudam: [{ prova: 'Prova bimestral', turma: '1DES', curso: 'Desenvolvimento', antes: 6, doOutro: 9, depois: 9, turmaEncerrada: false }],
    conflitos: [{ tipo: 'presenca_no_mesmo_dia', mensagem: 'Em 1 dia os dois têm presença na mesma turma.', bloqueia: false }],
    bloqueado: false,
    ...extra,
  }
}

beforeEach(() => {
  mocks.role = 'admin'
  mocks.post.mockReset()
  mocks.toast.success.mockClear()
  mocks.toast.error.mockClear()
  mocks.refetch.mockClear()
  apiData.students = { data: [ANA, DUP, BRUNO, MERGED, ANON], loading: false, error: null, refetch: mocks.refetch }
})
afterEach(cleanup)

function Where() {
  const location = useLocation()
  return <p data-testid="where">{location.pathname}</p>
}
function renderFicha(id) {
  return render(
    <MemoryRouter initialEntries={[`/diretorio/${id}`]}>
      <Routes><Route path="/diretorio/:id" element={<><AlunoGlobalEditPage /><Where /></>} /></Routes>
    </MemoryRouter>,
  )
}

async function openAndChooseDuplicate() {
  await userEvent.click(await screen.findByRole('button', { name: 'Mesclar com...' }))
  const dialog = await screen.findByRole('dialog')
  // Busca vazia: sugere o cadastro com o mesmo nome e a mesma matrícula; não o anonimizado
  // nem o já mesclado.
  expect(within(dialog).getByText(/Cadastros parecidos/)).toBeTruthy()
  expect(within(dialog).queryByText('Ana (antigo)')).toBeNull()
  await userEvent.click(within(dialog).getByRole('button', { name: `Escolher ${DUP.name}` }))
  return dialog
}

describe('[UC-IDENT-004] Mesclar cadastros na ficha do Diretório', () => {
  it('só o administrador vê "Mesclar com..."; a ficha do cadastro mesclado é só leitura, com o caminho para o que ficou', async () => {
    mocks.role = 'professor'
    renderFicha(ANA.id)
    await screen.findByText('ana@x.local')
    expect(screen.queryByRole('button', { name: 'Mesclar com...' })).toBeNull()
    cleanup()

    mocks.role = 'admin'
    renderFicha(MERGED.id)
    const banner = await screen.findByTestId('ficha-mesclada')
    expect(banner.textContent).toMatch(/Este cadastro foi mesclado em Ana Souza Lima em 20\/11\/2026/)
    expect(within(banner).getByRole('link', { name: 'Ana Souza Lima' }).getAttribute('href')).toBe(`/diretorio/${ANA.id}`)
    expect(screen.queryByRole('button', { name: 'Mesclar com...' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Redefinir senha' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Desligar aluno' })).toBeNull()
  })

  it('prévia lado a lado, Trocar e confirmar com MESCLAR e o motivo; depois abre o cadastro que ficou', async () => {
    mocks.post.mockImplementation(async (path, body) => {
      if (path === '/api/admin/students/merge/preview') return plan(body)
      if (path === '/api/admin/students/merge') return { success: true, message: 'Cadastros mesclados.', keepId: body.keepId }
      throw new Error(`rota inesperada ${path}`)
    })
    renderFicha(ANA.id)
    const dialog = await openAndChooseDuplicate()
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/students/merge/preview', { keepId: ANA.id, mergeId: DUP.id }))
    expect((await within(dialog).findByTestId('mesclar-fica')).textContent).toContain('ana@x.local')
    expect(within(dialog).getByTestId('mesclar-sai').textContent).toContain('ana.dup@x.local')
    expect(within(dialog).getByTestId('mesclar-contagens').textContent).toBe('2 notas de prova · 5 presenças · 1 texto do caderno · 1 certificado · 1 matrícula · Trabalhos entregues: 2')
    expect(within(dialog).getByTestId('mesclar-notas').textContent).toContain('Prova bimestral (1DES): 6,0 → 9,0')
    expect(within(dialog).getByTestId('mesclar-avisos').textContent).toContain('Em 1 dia os dois têm presença na mesma turma.')
    expect(within(dialog).getByText(MERGE_BACKUP_NOTICE)).toBeTruthy()

    // Trocar: o cadastro aberto passa a ser o que sai.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Trocar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/students/merge/preview', { keepId: DUP.id, mergeId: ANA.id }))
    expect((await within(dialog).findByTestId('mesclar-fica')).textContent).toContain('ana.dup@x.local')

    const mesclar = within(dialog).getByRole('button', { name: 'Mesclar' })
    expect(mesclar.disabled).toBe(true)
    await userEvent.type(within(dialog).getByLabelText('Motivo'), 'Cadastrada duas vezes')
    expect(mesclar.disabled).toBe(true)
    await userEvent.type(within(dialog).getByLabelText('Digite MESCLAR para confirmar'), 'mesclar')
    expect(mesclar.disabled).toBe(false)
    await userEvent.click(mesclar)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/students/merge', { keepId: DUP.id, mergeId: ANA.id, confirm: 'mesclar', reason: 'Cadastrada duas vezes' }))
    expect(mocks.toast.success).toHaveBeenCalledWith('Cadastros mesclados.')
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/diretorio/${DUP.id}`))
    expect(mocks.refetch).toHaveBeenCalled()
  })

  it('bloqueio na prévia: a mensagem aparece e não há como confirmar', async () => {
    mocks.post.mockImplementation(async (path, body) => plan(body, {
      conflitos: [{ tipo: 'duas_tentativas_abertas', mensagem: 'Os dois cadastros têm uma tentativa aberta na prova "Prova final".', bloqueia: true }],
      bloqueado: true,
    }))
    renderFicha(ANA.id)
    const dialog = await openAndChooseDuplicate()
    const blocking = await within(dialog).findByTestId('mesclar-bloqueio')
    expect(blocking.textContent).toContain('Não dá para mesclar agora')
    expect(blocking.textContent).toContain('Prova final')
    expect(within(dialog).queryByLabelText('Motivo')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Mesclar' }).disabled).toBe(true)
  })

  it('busca pelo nome, e-mail ou matrícula; o cadastro anonimizado e o já mesclado não aparecem', async () => {
    renderFicha(ANA.id)
    await userEvent.click(await screen.findByRole('button', { name: 'Mesclar com...' }))
    const dialog = await screen.findByRole('dialog')
    const search = within(dialog).getByLabelText('Buscar o outro cadastro')
    await userEvent.type(search, 'bruno@')
    expect(within(dialog).getByRole('button', { name: 'Escolher Bruno Alves' })).toBeTruthy()
    await userEvent.clear(search)
    await userEvent.type(search, 'anonimizado')
    expect(within(dialog).getByText('Nenhum cadastro encontrado.')).toBeTruthy()
    await userEvent.clear(search)
    await userEvent.type(search, 'antiga')
    expect(within(dialog).getByText('Nenhum cadastro encontrado.')).toBeTruthy()
    expect(mocks.post).not.toHaveBeenCalled()
  })
})
