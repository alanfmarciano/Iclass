import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 3, B17 (P4-S12, FUN-07): Identidade visual > Certificado (o modelo, com as
// variáveis e a prévia). Antes não havia onde escrever o texto do certificado.
const mocks = vi.hoisted(() => ({ openPrintWindow: vi.fn(), printCertificates: vi.fn(() => true) }))
vi.mock('../../lib/printDocument', async (importOriginal) => ({ ...(await importOriginal()), openPrintWindow: mocks.openPrintWindow }))
vi.mock('../../lib/certificatePrint', async (importOriginal) => ({ ...(await importOriginal()), printCertificates: mocks.printCertificates }))

import { CertificadoModeloSection, certificateSchoolInfo } from './CertificadoModeloSection'

const SCHOOL = { id: 'escola-a', name: 'Escola A', info: { tradeName: 'Escola Aurora', cityState: 'Recife/PE', directorName: 'Carla Dias', directorRole: 'Diretora', signatureUrl: '/uploads/assinatura.png' } }

function Harness({ initial = {}, inherited = {}, scope = 'school', target = SCHOOL, canManage = true, onPrintError }) {
  const [form, setForm] = useState(initial)
  return (
    <>
      <CertificadoModeloSection form={form} inherited={inherited} set={(patch) => setForm((current) => ({ ...current, ...patch }))}
        canManage={canManage} scope={scope} target={target} displayName="IClass" onPrintError={onPrintError} />
      <output data-testid="form">{JSON.stringify(form)}</output>
    </>
  )
}

function formState() {
  return JSON.parse(screen.getByTestId('form').textContent)
}

beforeEach(() => { vi.clearAllMocks(); mocks.printCertificates.mockReturnValue(true) })
afterEach(cleanup)

describe('[UC-CERT-006] Identidade visual > Certificado', () => {
  it('prévia com aluno de exemplo, a escola do nível e o texto padrão quando o campo está vazio', () => {
    render(<Harness />)
    const preview = screen.getByTestId('cert-preview')
    expect(preview).toHaveTextContent('Maria Exemplo da Silva')
    expect(preview).toHaveTextContent('Escola Aurora')
    expect(preview).toHaveTextContent(/Recife\/PE, \d+º? de \w+ de \d{4}\./)
    expect(preview).toHaveTextContent('Carla Dias')
    expect(preview).toHaveTextContent('Diretora')
    expect(preview).toHaveClass('aspect-[297/210]')
    expect(screen.getByLabelText('Texto')).toHaveAttribute('placeholder', expect.stringMatching(/^Certificamos que \{nome\}/))
  })

  it('os botões inserem a variável no texto, e a prévia mostra o valor de exemplo', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.type(screen.getByLabelText('Texto'), 'Conferido a ')
    const group = screen.getByRole('group', { name: 'Inserir variável no texto' })
    await user.click(within(group).getByRole('button', { name: 'Nome do aluno' }))
    expect(formState().certText).toBe('Conferido a {nome}')
    expect(screen.getByTestId('cert-preview')).toHaveTextContent('Conferido a Maria Exemplo da Silva')
    await user.click(within(group).getByRole('button', { name: 'Herdar o texto' }))
    expect(formState().certText).toBe('')
  })

  it('variável desconhecida e cidade em branco aparecem como aviso', async () => {
    const user = userEvent.setup()
    render(<Harness target={{ ...SCHOOL, info: { ...SCHOOL.info, cityState: '' } }} />)
    await user.type(screen.getByLabelText('Texto'), 'Em {{cidade}, {{nomee}')
    expect(screen.getByText(/\{nomee\} não é uma variável/)).toBeInTheDocument()
    expect(screen.getByText(/usa \{cidade\}, mas a escola não tem a cidade cadastrada/)).toBeInTheDocument()
  })

  it('orientação retrato muda a prévia; no Curso a orientação herdada aparece no seletor', async () => {
    const user = userEvent.setup()
    render(<Harness scope="course" target={{ id: 'DES', name: 'Técnico em TI' }} inherited={{ certOrientation: 'retrato', certTitle: 'Diploma', institution: SCHOOL.info, schoolName: 'Escola A' }} />)
    expect(screen.getByRole('option', { name: 'Herda (retrato)' })).toBeInTheDocument()
    const preview = screen.getByTestId('cert-preview')
    expect(preview).toHaveClass('aspect-[210/297]')
    expect(preview).toHaveTextContent('Diploma')
    expect(preview).toHaveTextContent('Técnico em TI')
    await user.selectOptions(screen.getByLabelText('Orientação da folha'), 'paisagem')
    expect(screen.getByTestId('cert-preview')).toHaveClass('aspect-[297/210]')
    expect(formState().certOrientation).toBe('paisagem')
  })

  it('"Imprimir exemplo" abre a folha de verdade; janela bloqueada vira aviso', async () => {
    const user = userEvent.setup()
    const onPrintError = vi.fn()
    const win = { closed: false }
    mocks.openPrintWindow.mockReturnValueOnce(win).mockReturnValueOnce(null)
    render(<Harness onPrintError={onPrintError} />)
    await user.click(screen.getByRole('button', { name: 'Imprimir exemplo' }))
    expect(mocks.printCertificates).toHaveBeenCalledWith([expect.objectContaining({ qrExemplo: true })], win, { displayName: 'IClass' })
    await user.click(screen.getByRole('button', { name: 'Imprimir exemplo' }))
    expect(onPrintError).toHaveBeenCalledWith(expect.stringMatching(/bloqueou a janela/))
  })

  it('quem não gerencia a Identidade só vê; a escola do Sistema é nenhuma', () => {
    render(<Harness canManage={false} scope="system" target={null} />)
    expect(screen.getByLabelText('Texto')).toBeDisabled()
    expect(screen.getByLabelText('Título')).toBeDisabled()
    expect(within(screen.getByRole('group', { name: 'Inserir variável no texto' })).getByRole('button', { name: 'Curso' })).toBeDisabled()
    expect(screen.getByText(/no Sistema a prévia sai sem escola/)).toBeInTheDocument()
    expect(certificateSchoolInfo({ scope: 'system', target: null, inherited: {} })).toEqual({ escola: '', cidade: '', responsavel: '', cargoResponsavel: '', assinaturaUrl: '' })
  })
})
