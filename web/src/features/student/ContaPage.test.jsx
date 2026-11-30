import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Fase 2, H5b ajuste 2 (SEG-16): a matrícula não fica guardada no navegador com a sessão;
// Minha conta a lê do servidor na hora (GET /api/student/account).
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), email: 'ana@escola.local', preview: null, win: { closed: false, close: () => {} }, printCertificates: vi.fn(() => true), printBoletimAluno: vi.fn(() => true) }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../lib/printDocument', async (original) => ({ ...(await original()), openPrintWindow: () => mocks.win }))
vi.mock('../../lib/certificatePrint', () => ({ printCertificates: mocks.printCertificates }))
vi.mock('./boletimAlunoPrint', () => ({ printBoletimAluno: mocks.printBoletimAluno }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ branding: { displayName: 'Escola Técnica Azul', schoolName: 'Escola Técnica Azul' } }) }))
vi.mock('../../hooks/usePolling', () => ({ usePolling: () => ({ runNow: () => {} }) }))
vi.mock('../../context/AuthProvider', () => ({
  useAuth: () => ({ auth: { role: 'student', email: mocks.email, preview: mocks.preview, student: { email: mocks.email, name: 'Ana Souza', classes: [{ name: '1DES', courseId: 'DES' }], courses: [{ id: 'DES', name: 'Desenvolvimento' }] } } }),
}))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))

import ContaPage from './ContaPage'

afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.email = 'ana@escola.local'; mocks.preview = null })

describe('[UC-AUTH-003] Minha conta', () => {
  it('mostra a matrícula que vem do servidor, sem depender do perfil guardado', async () => {
    mocks.get.mockResolvedValue({ success: true, matricula: '2026-07' })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    expect(await screen.findByText('2026-07')).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/student/account', undefined)
    expect(screen.getByText('Ana Souza')).toBeInTheDocument()
    expect(screen.getByText('1DES (Desenvolvimento)')).toBeInTheDocument()
    // O "?" leva à ajuda do aluno (junção J3, leve do B18).
    expect(screen.getByRole('link', { name: 'Ajuda sobre esta tela' })).toHaveAttribute('href', '/ajuda/aluno#minha-conta')
  })

  it('sem matrícula (ou com o servidor fora), a linha não aparece e a página abre assim mesmo', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('Sem conexão'), { status: 0, network: true }))
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    await waitFor(() => expect(mocks.get).toHaveBeenCalled())
    expect(screen.queryByText('Matrícula')).toBeNull()
    expect(screen.getByText('Ana Souza')).toBeInTheDocument()
  })
})

// P4-S3 (fase 3): o aluno sem e-mail vê "sem e-mail", nunca o endereço interno.
describe('[UC-IDENT-003] Minha conta do aluno sem e-mail', () => {
  it('mostra "sem e-mail" no lugar do endereço interno', async () => {
    mocks.email = 'aluno-alu_00000000000000f2@sem-email.invalid'
    mocks.get.mockResolvedValue({ success: true, matricula: 'R7' })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    expect(await screen.findByText('R7')).toBeInTheDocument()
    expect(screen.getByText('sem e-mail')).toBeInTheDocument()
    expect(screen.queryByText(/sem-email\.invalid/)).toBeNull()
  })
})

// Autoatendimento (fase 3, B18 / P4-S13; FUN-17): telefone editável, certificados e
// "Imprimir meu boletim". Antes a página era só leitura ("fale com o professor").
function serverWith(routes) {
  mocks.get.mockImplementation((url) => {
    const key = Object.keys(routes).find((prefix) => String(url).startsWith(prefix))
    if (!key) return Promise.reject(new Error(`sem rota ${url}`))
    const value = routes[key]
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(typeof value === 'function' ? value(url) : value)
  })
}

const ACCOUNT = { success: true, matricula: 'R7', phone: '(81) 98888-0000', guardianPhone: '', podeAlterarTelefone: true }
const CERTS = { success: true, certificados: [
  { id: 'cert_1', codigo: 'IC-AAAA-BBBB-CCCC', situacao: 'Emitido', curso: 'Desenvolvimento', turma: '1DES', cargaHoraria: 1200, emitidoEm: '2026-11-20', formatoAntigo: false, temDocumento: true },
  { id: 'cert_2', codigo: 'IC-DDDD-EEEE-FFFF', situacao: 'Cancelado', curso: 'Redes', turma: null, cargaHoraria: null, emitidoEm: '2026-06-01', formatoAntigo: false, temDocumento: false, motivoCancelamento: 'Cancelado pela escola.' },
  { id: 'cert_old', codigo: 'CERT-123', situacao: 'Emitido', curso: 'Antigo', turma: null, cargaHoraria: null, emitidoEm: '2025-01-10', formatoAntigo: true, temDocumento: false },
] }

describe('[UC-CONTA-004] Minha conta do aluno: telefone, certificados e boletim', () => {
  it('muda só o telefone que mudou e mostra o valor salvo', async () => {
    serverWith({ '/api/student/account': ACCOUNT, '/api/student/certificates': { success: true, certificados: [] } })
    mocks.post.mockResolvedValue({ success: true, saved: true, phone: '(81) 98888-0000', guardianPhone: '(81) 97777-1111', podeAlterarTelefone: true })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    const own = await screen.findByLabelText('Seu telefone')
    await waitFor(() => expect(own).toHaveValue('(81) 98888-0000'))
    const save = screen.getByRole('button', { name: 'Salvar telefones' })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Telefone do responsável'), { target: { value: ' (81) 97777-1111 ' } })
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/profile', { guardianPhone: '(81) 97777-1111' }))
    await waitFor(() => expect(screen.getByLabelText('Telefone do responsável')).toHaveValue('(81) 97777-1111'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Salvar telefones' })).toBeDisabled())
  })

  it('mostra no campo o erro do servidor; com o cadastro encerrado e na prévia, não deixa mudar', async () => {
    serverWith({ '/api/student/account': ACCOUNT, '/api/student/certificates': { success: true, certificados: [] } })
    mocks.post.mockRejectedValue(Object.assign(new Error('Telefone em formato inválido.'), { status: 400, data: { field: 'phone' } }))
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    const own = await screen.findByLabelText('Seu telefone')
    await waitFor(() => expect(own).toHaveValue('(81) 98888-0000'))
    fireEvent.change(own, { target: { value: '123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar telefones' }))
    expect(await screen.findByText('Telefone em formato inválido.')).toBeInTheDocument()
    cleanup()

    serverWith({ '/api/student/account': { ...ACCOUNT, podeAlterarTelefone: false }, '/api/student/certificates': { success: true, certificados: [] } })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    expect(await screen.findByText(/Seu cadastro está encerrado/)).toBeInTheDocument()
    expect(screen.getByLabelText('Seu telefone')).toBeDisabled()
    cleanup()

    mocks.preview = { courseId: 'DES', studentClass: '1DES' }
    serverWith({ '/api/student/account': { ...ACCOUNT, phone: '', podeAlterarTelefone: false }, '/api/student/certificates': { success: true, certificados: [] } })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    await waitFor(() => expect(screen.getByLabelText('Seu telefone')).toBeDisabled())
    expect(screen.queryByText(/Seu cadastro está encerrado/)).toBeNull()
  })

  it('lista os certificados e imprime o documento do próprio aluno', async () => {
    const documento = { certificado: { nome: 'Ana Souza', codigo: 'IC-AAAA-BBBB-CCCC' }, modelo: { orientacao: 'paisagem' } }
    serverWith({ '/api/student/account': ACCOUNT, '/api/student/certificates/cert_1/document': documento, '/api/student/certificates': CERTS })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    const card = (await screen.findByText('IC-AAAA-BBBB-CCCC')).closest('li')
    expect(within(card).getByText('Desenvolvimento · turma 1DES')).toBeInTheDocument()
    expect(within(card).getByText('Emitido em 20/11/2026 · 1200 horas')).toBeInTheDocument()
    const cancelled = screen.getByText('IC-DDDD-EEEE-FFFF').closest('li')
    expect(within(cancelled).getByText('Cancelado pela escola.')).toBeInTheDocument()
    expect(within(cancelled).queryByRole('button', { name: 'Imprimir' })).toBeNull()
    const old = screen.getByText('CERT-123').closest('li')
    expect(within(old).getByText(/Peça a 2ª via à secretaria/)).toBeInTheDocument()
    expect(within(old).queryByRole('button', { name: 'Imprimir' })).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Imprimir' }))
    await waitFor(() => expect(mocks.printCertificates).toHaveBeenCalledWith([documento], mocks.win, { displayName: 'Escola Técnica Azul' }))
    expect(mocks.get).toHaveBeenCalledWith('/api/student/certificates/cert_1/document')
  })

  it('"Imprimir meu boletim" junta o resumo de notas e a frequência da turma aberta', async () => {
    const resumo = { studentClass: '1DES', mediaFinal: 7 }
    const frequencia = { frequencia: 90, porDisciplina: [] }
    serverWith({ '/api/student/account': ACCOUNT, '/api/student/certificates': { success: true, certificados: [] }, '/api/student/grades-summary': resumo, '/api/student/attendance': frequencia })
    render(<MemoryRouter><ContaPage /></MemoryRouter>)
    await screen.findByText('R7')
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir meu boletim' }))
    await waitFor(() => expect(mocks.printBoletimAluno).toHaveBeenCalled())
    const [dados, win] = mocks.printBoletimAluno.mock.calls[0]
    expect(win).toBe(mocks.win)
    expect(dados.resumo).toEqual(resumo)
    expect(dados.frequencia).toEqual(frequencia)
    expect(dados.aluno).toEqual({ nome: 'Ana Souza', matricula: 'R7', email: 'ana@escola.local' })
    expect(dados.curso).toBe('Desenvolvimento')
    expect(dados.identidade.displayName).toBe('Escola Técnica Azul')
    expect(mocks.get).toHaveBeenCalledWith('/api/student/grades-summary?courseId=DES&studentClass=1DES')
    expect(mocks.get).toHaveBeenCalledWith('/api/student/attendance?courseId=DES&studentClass=1DES')
  })
})
