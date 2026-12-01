import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 3, B17 (P4-S12, FUN-07): certificados na ficha do aluno. Antes a ficha só tinha
// "Emitir certificado" (POST antigo, sem requisito) e "Revogar" sem motivo.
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

import { StudentCertificates } from './StudentCertificates'
import { certificateClassOptions, certificateRow } from './certificateActions'

// Registro gravado (GET /api/admin/student/academic manda o certificado como está no banco).
const RAW_NEW = { id: 'c-new', code: 'IC-AAAA-BBBB-CCCC', status: 'Emitido', schemaVersion: 2, courseId: 'DES', courseName: 'Técnico em TI', studentClass: '1DES', issuedAt: '2026-11-30T12:00:00.000Z', cargaHoraria: 800, dataConclusao: '2026-11-27', studentEmail: 'ana@x.com' }
const RAW_OLD = { id: 'c-old', code: 'CERT-123ABC', status: 'Emitido', courseId: 'DES', courseName: 'Técnico em TI', issuedAt: '2025-12-10T12:00:00.000Z', studentEmail: 'ana@x.com' }
const RAW_REVOKED = { id: 'c-rev', code: 'IC-ZZZZ-YYYY-XXXX', status: 'Cancelado', schemaVersion: 2, courseId: 'DES', courseName: 'Técnico em TI', issuedAt: '2026-10-01T12:00:00.000Z', revokeReason: 'Data errada', studentEmail: 'ana@x.com' }
const STUDENT = { id: 's-ana', email: 'ana@x.com', name: 'Ana Souza', status: 'Ativo' }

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
})
afterEach(cleanup)

describe('[UC-CERT-009] certificados na ficha do aluno', () => {
  it('normaliza o registro gravado e a resposta da lista da turma', () => {
    expect(certificateRow(RAW_NEW)).toMatchObject({ codigo: 'IC-AAAA-BBBB-CCCC', formatoAntigo: false, temDocumento: true, titular: 'ativo', cargaHoraria: 800, curso: 'Técnico em TI', turma: '1DES' })
    expect(certificateRow(RAW_OLD)).toMatchObject({ codigo: 'CERT-123ABC', formatoAntigo: true, temDocumento: false })
    expect(certificateRow(RAW_REVOKED)).toMatchObject({ cancelado: true, temDocumento: false, motivoCancelamento: 'Data errada' })
    expect(certificateRow({ ...RAW_NEW, studentEmail: 'x@anonimizado.invalid' })).toMatchObject({ titular: 'anonimizado', temDocumento: false })
    expect(certificateRow({ codigo: 'IC-1', situacao: 'Emitido', formatoAntigo: false, temDocumento: true, titular: 'ativo', emitidoEm: '2026-11-30' })).toMatchObject({ emitidoEm: '2026-11-30', temDocumento: true })
  })

  it('turmas para escolher: a matrícula atual primeiro, depois as que terminaram', () => {
    const student = { classes: [{ name: '2DES', courseId: 'DES' }], historicoMatriculas: [{ name: '1DES', courseId: 'DES', ate: '2025-12-15' }] }
    const classes = [{ name: '1DES', courseId: 'DES' }, { name: '2DES', courseId: 'DES' }, { name: '1ADM', courseId: 'ADM' }]
    expect(certificateClassOptions(student, classes, [{ id: 'DES', name: 'Técnico em TI' }])).toEqual([
      { key: 'DES::2DES', courseId: 'DES', studentClass: '2DES', curso: 'Técnico em TI', atual: true, ate: null },
      { key: 'DES::1DES', courseId: 'DES', studentClass: '1DES', curso: 'Técnico em TI', atual: false, ate: '2025-12-15' },
    ])
  })

  it('lista os certificados, mais novo primeiro, com Imprimir, Gerar documento (antigo) e o motivo do cancelado', () => {
    render(<StudentCertificates student={STUDENT} certificates={[RAW_OLD, RAW_REVOKED, RAW_NEW]} canManage />)
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => within(li).getByText(/^(IC|CERT)-/).textContent)).toEqual(['IC-AAAA-BBBB-CCCC', 'IC-ZZZZ-YYYY-XXXX', 'CERT-123ABC'])
    expect(within(items[0]).getByRole('button', { name: 'Imprimir' })).toBeInTheDocument()
    expect(within(items[0]).queryByRole('button', { name: 'Gerar documento' })).not.toBeInTheDocument()
    expect(within(items[1]).getByText('Motivo: Data errada')).toBeInTheDocument()
    expect(within(items[1]).queryByRole('button')).not.toBeInTheDocument()
    expect(within(items[2]).getByRole('button', { name: 'Gerar documento' })).toBeInTheDocument()
    expect(within(items[2]).queryByRole('button', { name: 'Imprimir' })).not.toBeInTheDocument()
    expect(screen.getByText('2 emitido(s) · 1 cancelado(s)')).toBeInTheDocument()
  })

  // C22 (rodada 3): o certificado do cadastro mesclado que colidiu com outro do mesmo curso
  // e turma fica arquivado, mas válido; a ficha diz de onde ele veio.
  it('marca o certificado que veio do cadastro mesclado (arquivado e ainda válido)', () => {
    expect(certificateRow({ ...RAW_NEW, archived: true })).toMatchObject({ arquivadoNaMesclagem: true, temDocumento: true })
    expect(certificateRow({ codigo: 'IC-1', situacao: 'Emitido', arquivadoNaMesclagem: true })).toMatchObject({ arquivadoNaMesclagem: true })
    expect(certificateRow(RAW_NEW).arquivadoNaMesclagem).toBe(false)
    render(<StudentCertificates student={STUDENT} certificates={[RAW_NEW, { ...RAW_NEW, id: 'c-dup', code: 'IC-DDDD-EEEE-FFFF', archived: true }]} canManage />)
    const marks = screen.getAllByTestId('certificado-mesclado')
    expect(marks).toHaveLength(1)
    expect(marks[0]).toHaveTextContent('Veio do cadastro mesclado')
    expect(within(marks[0].closest('li')).getByText('IC-DDDD-EEEE-FFFF')).toBeInTheDocument()
    expect(within(marks[0].closest('li')).getByRole('button', { name: 'Cancelar certificado' })).toBeInTheDocument()
  })

  it('o professor (sem students.certificates) só vê a lista', () => {
    render(<StudentCertificates student={STUDENT} certificates={[RAW_NEW, RAW_REVOKED]} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('Motivo: Data errada')).not.toBeInTheDocument()
  })

  it('Imprimir abre a janela no clique e imprime o documento guardado; avisa se o modelo mudou', async () => {
    const user = userEvent.setup()
    const win = fakeWindow()
    mocks.openPrintWindow.mockReturnValue(win)
    mocks.get.mockResolvedValue({ certificado: { id: 'c-new', codigo: 'IC-AAAA-BBBB-CCCC' }, modelo: { orientacao: 'paisagem', modeloAtualDiferente: true }, validacao: {}, qr: null })
    render(<StudentCertificates student={STUDENT} certificates={[RAW_NEW]} canManage displayName="IClass" />)
    await user.click(screen.getByRole('button', { name: 'Imprimir' }))
    await waitFor(() => expect(mocks.printCertificates).toHaveBeenCalled())
    expect(mocks.openPrintWindow).toHaveBeenCalledTimes(1)
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/certificates/c-new/document')
    expect(mocks.printCertificates.mock.calls[0][1]).toBe(win)
    expect(mocks.printCertificates.mock.calls[0][2]).toEqual({ displayName: 'IClass' })
    expect(mocks.toast.info).toHaveBeenCalledWith(expect.stringMatching(/modelo da emissão/))
  })

  it('janela bloqueada: avisa e nem busca o documento', async () => {
    const user = userEvent.setup()
    mocks.openPrintWindow.mockReturnValue(null)
    render(<StudentCertificates student={STUDENT} certificates={[RAW_NEW]} canManage />)
    await user.click(screen.getByRole('button', { name: 'Imprimir' }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringMatching(/bloqueou a janela/)))
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('Gerar documento avisa antes, abre a janela no clique e imprime o documento novo', async () => {
    const user = userEvent.setup()
    const onChanged = vi.fn()
    const win = fakeWindow()
    mocks.openPrintWindow.mockReturnValue(win)
    mocks.post.mockResolvedValue({ certificado: { id: 'c-old', codigo: 'CERT-123ABC', documentoGeradoDepois: true }, modelo: { orientacao: 'paisagem' }, validacao: {}, qr: null })
    render(<StudentCertificates student={STUDENT} certificates={[RAW_OLD]} canManage onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: 'Gerar documento' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/dados de hoje/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Gerar e imprimir' }))
    await waitFor(() => expect(mocks.printCertificates).toHaveBeenCalled())
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/certificates/c-old/generate-document', {})
    expect(mocks.openPrintWindow).toHaveBeenCalledTimes(1)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.printCertificates.mock.calls[0][1]).toBe(win)
    expect(onChanged).toHaveBeenCalled()
  })

  it('cadastro anonimizado: sem "Emitir certificado" e sem "Gerar documento"', () => {
    const anon = { ...RAW_OLD, studentEmail: 'x@anonimizado.invalid' }
    render(<StudentCertificates student={{ ...STUDENT, status: 'Anonimizado', anonymizedAt: '2026-11-01' }} certificates={[anon]} canManage />)
    expect(screen.queryByRole('button', { name: 'Emitir certificado' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar documento' })).not.toBeInTheDocument()
    expect(screen.getByText(/código continua conferível, sem o nome/)).toBeInTheDocument()
  })
})
