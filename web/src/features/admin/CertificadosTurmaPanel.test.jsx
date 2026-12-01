import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 3, B17 (P4-S12, FUN-07): certificados da turma (emitir um a um e em lote, com a
// simulação antes) e o diálogo de emissão com os requisitos (o mesmo da ficha do aluno).
// Antes só havia o botão "Emitir certificado" da ficha, sem requisito nem documento.
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  openPrintWindow: vi.fn(),
  printCertificates: vi.fn(() => true),
}))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../lib/printDocument', async (importOriginal) => ({ ...(await importOriginal()), openPrintWindow: mocks.openPrintWindow }))
vi.mock('../../lib/certificatePrint', async (importOriginal) => ({ ...(await importOriginal()), printCertificates: mocks.printCertificates }))

import { CertificadosTurmaPanel } from './CertificadosTurmaPanel'
import { CertificateIssueDialog, requirementItems } from './CertificateIssueDialog'

const ELIGIBLE = { elegivel: true, motivos: [], situacao: 'aprovado', situacaoRotulo: 'Aprovado', regraAntiga: false, frequencia: 92, frequenciaMinima: 75 }
const NOT_ELIGIBLE = { elegivel: false, motivos: ['Frequência 60% abaixo da mínima de 75%.'], situacao: 'reprovado', situacaoRotulo: 'Reprovado', regraAntiga: false, frequencia: 60, frequenciaMinima: 75 }

function issuedCert(extra = {}) {
  return { id: 'cert-1', codigo: 'IC-AAAA-BBBB-CCCC', situacao: 'Emitido', courseId: 'DES', curso: 'Técnico em TI', turma: '1DES', cargaHoraria: 800, dataConclusao: '2026-11-27', emitidoEm: '2026-11-30', formatoAntigo: false, temDocumento: true, titular: 'ativo', ...extra }
}

function listing(extra = {}) {
  return {
    turma: { courseId: 'DES', nome: '1DES', curso: 'Técnico em TI' },
    configuracao: { habilitado: true, cargaHoraria: 800, exigirAprovacao: true, exigirFrequencia: true },
    padroes: { dataConclusao: '2026-11-30', dataInicio: '2026-02-02', cargaHoraria: 800, turmaEncerrada: false, modelo: { titulo: 'Certificado', avisos: ['O texto do certificado usa {cidade}, mas a escola não tem a cidade cadastrada.'] } },
    alunos: [
      { studentId: 's-ana', email: 'ana@x.com', nome: 'Ana Souza', nomeSocial: '', situacaoCadastro: 'Ativo', matricula: { atual: true, desde: '2026-02-02', ate: null }, certificado: null, certificados: [], elegibilidade: ELIGIBLE },
      { studentId: 's-bia', email: 'bia@x.com', nome: 'Beatriz Lima', nomeSocial: '', situacaoCadastro: 'Ativo', matricula: { atual: true, desde: '2026-02-02', ate: null }, certificado: null, certificados: [], elegibilidade: NOT_ELIGIBLE },
      { studentId: 's-caio', email: 'caio@x.com', nome: 'Caio Reis', nomeSocial: '', situacaoCadastro: 'Ativo', matricula: { atual: true, desde: '2026-02-02', ate: null }, certificado: issuedCert({ id: 'cert-caio', codigo: 'IC-CAIO-0000-0001' }), certificados: [], elegibilidade: ELIGIBLE },
    ],
    limites: { justificativaMin: 3, justificativaMax: 500, reasonMin: 3, reasonMax: 500, cargaHorariaMax: 10000, lote: 200 },
    ...extra,
  }
}

function documentFor(id) {
  return { certificado: { id, codigo: id, nome: 'Aluno', escola: 'Escola' }, modelo: { titulo: 'Certificado', orientacao: 'paisagem', texto: 'Texto' }, validacao: { codigo: id }, qr: null }
}

function fakeWindow() {
  return { closed: false, close: vi.fn(), document: { open: vi.fn(), write: vi.fn(), close: vi.fn() } }
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.openPrintWindow.mockReset()
  mocks.printCertificates.mockReset()
  mocks.printCertificates.mockReturnValue(true)
  Object.values(mocks.toast).forEach((fn) => fn.mockReset())
  mocks.get.mockImplementation(async (path) => {
    if (path.startsWith('/api/admin/certificates?')) return listing()
    if (/\/api\/admin\/certificates\/[^/]+\/document$/.test(path)) return documentFor(decodeURIComponent(path.split('/')[4]))
    throw new Error(`GET inesperado: ${path}`)
  })
})
afterEach(cleanup)

describe('[UC-CERT-008] certificados da turma e emissão com requisitos', () => {
  it('lista os alunos com a situação de cada um e os avisos do modelo', async () => {
    render(<CertificadosTurmaPanel courseId="DES" studentClass="1DES" displayName="IClass" />)
    expect(await screen.findByText('Ana Souza')).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/certificates?courseId=DES&studentClass=1DES', undefined)
    expect(screen.getByText(/3 aluno\(s\) · 1 pode\(m\) receber agora · 1 com certificado emitido/)).toBeInTheDocument()
    const bia = screen.getByText('Beatriz Lima').closest('li')
    expect(within(bia).getByText('Não cumpre')).toBeInTheDocument()
    expect(within(bia).getByText(/Frequência 60% abaixo/)).toBeInTheDocument()
    const caio = screen.getByText('Caio Reis').closest('li')
    expect(within(caio).getByText('IC-CAIO-0000-0001')).toBeInTheDocument()
    expect(screen.getByText(/escola não tem a cidade cadastrada/)).toBeInTheDocument()
  })

  it('lote: simula antes (quem recebe e quem não), emite só no Confirmar e oferece imprimir os emitidos', async () => {
    const user = userEvent.setup()
    mocks.post.mockImplementation(async (path, body) => {
      if (body.modo === 'simular') return { recebem: [{ studentId: 's-ana', nome: 'Ana Souza' }], recusados: [{ studentId: 's-bia', nome: 'Beatriz Lima', motivos: ['Frequência 60% abaixo da mínima de 75%.'] }], avisos: [] }
      return { loteId: 'L1', emitidos: [{ studentId: 's-ana', nome: 'Ana Souza', certificado: issuedCert({ id: 'cert-ana' }) }], recusados: [], avisos: [] }
    })
    render(<CertificadosTurmaPanel courseId="DES" studentClass="1DES" displayName="IClass" />)
    await screen.findByText('Ana Souza')
    await user.type(screen.getByLabelText('Carga horária (horas)'), '900')
    await user.click(screen.getByRole('button', { name: 'Ver quem recebe' }))
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/certificates/issue-batch', { modo: 'simular', courseId: 'DES', studentClass: '1DES', alunos: 'elegiveis', cargaHoraria: 900 })
    expect(await screen.findByText('Vão receber (1)')).toBeInTheDocument()
    expect(screen.getByText('Não vão receber (1)')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirmar e emitir 1' }))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/certificates/issue-batch', { modo: 'confirmar', courseId: 'DES', studentClass: '1DES', alunos: 'elegiveis', cargaHoraria: 900 })
    expect(mocks.toast.success).toHaveBeenCalledWith('1 certificado(s) emitido(s).')
    // A janela abre no clique; depois o documento é buscado e impresso.
    const win = fakeWindow()
    mocks.openPrintWindow.mockReturnValue(win)
    await user.click(await screen.findByRole('button', { name: 'Imprimir os 1 emitidos' }))
    await waitFor(() => expect(mocks.printCertificates).toHaveBeenCalled())
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/certificates/cert-ana/document')
    expect(mocks.printCertificates.mock.calls[0][0]).toHaveLength(1)
    expect(mocks.printCertificates.mock.calls[0][1]).toBe(win)
  })

  it('cancelar pede o motivo e manda para a rota nova', async () => {
    const user = userEvent.setup()
    mocks.post.mockResolvedValue({ success: true })
    render(<CertificadosTurmaPanel courseId="DES" studentClass="1DES" />)
    const caio = (await screen.findByText('Caio Reis')).closest('li')
    await user.click(within(caio).getByRole('button', { name: 'Cancelar certificado' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Cancelar certificado' })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByLabelText(/Motivo do cancelamento/), 'Data errada')
    await user.click(confirm)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/certificates/revoke', { id: 'cert-caio', reason: 'Data errada' }))
  })

  it('emitir um aluno que não cumpre exige "Emitir mesmo assim" e a justificativa', async () => {
    const user = userEvent.setup()
    const onIssued = vi.fn()
    mocks.post.mockResolvedValue({ success: true, certificado: issuedCert({ id: 'cert-bia', codigo: 'IC-BIA0-0000-0002' }), avisos: [] })
    render(<CertificateIssueDialog open onClose={() => {}} onIssued={onIssued} fixedClass={{ key: 'DES::1DES', courseId: 'DES', studentClass: '1DES', curso: 'Técnico em TI' }} student={{ id: 's-bia', email: 'bia@x.com', name: 'Beatriz Lima' }} />)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Situação final: Reprovado')).toBeInTheDocument()
    expect(within(dialog).getByText('Frequência 60% < mínima de 75%')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Carga horária (horas)')).toHaveValue(800)
    expect(within(dialog).getByLabelText('Data de conclusão')).toHaveValue('2026-11-30')
    const submit = within(dialog).getByRole('button', { name: 'Emitir mesmo assim' })
    expect(submit).toBeDisabled()
    await user.click(within(dialog).getByRole('switch', { name: 'Emitir mesmo assim' }))
    expect(submit).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Justificativa (obrigatória)'), 'Ata da coordenação 12/2026')
    expect(submit).toBeEnabled()
    await user.click(submit)
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/certificates/issue', {
      studentId: 's-bia', courseId: 'DES', studentClass: '1DES', dataInicio: '2026-02-02', dataConclusao: '2026-11-30', cargaHoraria: 800,
      ignorarRequisitos: true, justificativa: 'Ata da coordenação 12/2026',
    })
    expect(await within(dialog).findByText('IC-BIA0-0000-0002')).toBeInTheDocument()
    expect(onIssued).toHaveBeenCalled()
  })

  it('aluno elegível emite direto, sem justificativa; quem já tem certificado não emite de novo', async () => {
    const user = userEvent.setup()
    mocks.post.mockResolvedValue({ success: true, certificado: issuedCert({ id: 'cert-ana' }), avisos: [] })
    const { unmount } = render(<CertificateIssueDialog open onClose={() => {}} fixedClass={{ key: 'DES::1DES', courseId: 'DES', studentClass: '1DES' }} student={{ id: 's-ana', email: 'ana@x.com', name: 'Ana Souza' }} />)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Situação final: Aprovado')).toBeInTheDocument()
    expect(within(dialog).queryByRole('switch')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Emitir certificado' }))
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty('ignorarRequisitos')
    unmount()
    render(<CertificateIssueDialog open onClose={() => {}} fixedClass={{ key: 'DES::1DES', courseId: 'DES', studentClass: '1DES' }} student={{ id: 's-caio', email: 'caio@x.com', name: 'Caio Reis' }} />)
    const again = await screen.findByRole('dialog')
    expect(await within(again).findByText(/já tem certificado emitido/)).toBeInTheDocument()
    expect(within(again).getByRole('button', { name: 'Emitir certificado' })).toBeDisabled()
  })

  it('requisitos: regra antiga, frequência sem aulas e requisito não exigido pelo curso', () => {
    const old = requirementItems({ matricula: { atual: false, ate: '2026-06-30' }, elegibilidade: { regraAntiga: true, motivos: ['O curso ainda não foi concluído.'], frequencia: null } }, {})
    expect(old.map((item) => [item.state, item.text])).toEqual([
      ['neutro', 'Matrícula na turma até 30/06/2026'],
      ['falta', 'Curso ainda não concluído (turma aberta e cadastro não está "Concluído")'],
      ['neutro', 'Frequência: nenhuma aula lançada ainda (não conta)'],
    ])
    const free = requirementItems({ elegibilidade: {} }, { exigirAprovacao: false, exigirFrequencia: false })
    expect(free.map((item) => item.text)).toEqual(['Aprovação: não exigida neste curso', 'Frequência: não exigida neste curso'])
  })
})
