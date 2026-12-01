import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import StudentImportWizard, { ImportProgress, estimateImportMs, importResultCsv, importSummaryLine } from './StudentImportWizard'

// Importar alunos por planilha (fase 3, C20 / P4-S6: FUN-08, UXI-18): os 4 passos do
// assistente, a confirmação ao sair sem imprimir as senhas e o arquivo que mudou.
const mocks = vi.hoisted(() => ({ post: vi.fn(), print: vi.fn(() => true), download: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { post: (...args) => mocks.post(...args) }, downloadFile: (...args) => mocks.download(...args) }))
vi.mock('./studentPasswordsPrint', () => ({ printStudentPasswords: (...args) => mocks.print(...args) }))
vi.mock('../../lib/printDocument', async (importOriginal) => ({ ...(await importOriginal()), openPrintWindow: () => null }))
afterEach(() => { mocks.post.mockReset(); mocks.print.mockReset(); mocks.print.mockReturnValue(true); mocks.download.mockReset(); cleanup() })

const SIM = {
  arquivo: 'alunos.csv', sha256: 'a'.repeat(64), conferencia: 'c'.repeat(64), formato: 'csv', avisos: [],
  campos: [{ id: 'name', rotulo: 'Nome' }, { id: 'email', rotulo: 'E-mail' }, { id: 'matricula', rotulo: 'Matrícula' }],
  colunas: [{ indice: 0, titulo: 'Aluno', sugerido: 'name', exemplo: 'Ana' }, { indice: 1, titulo: 'RA', sugerido: 'matricula', exemplo: '2025001' }, { indice: 2, titulo: 'Obs', sugerido: '', exemplo: 'x' }],
  mapeamento: { 0: 'name', 1: 'matricula' },
  problemasMapeamento: [],
  semEmailPermitido: false, matricularExistentes: true, turmaDestino: '1DES', provaEmAndamento: [],
  linhas: [
    { n: 2, dados: { nome: 'Ana Souza', matricula: '2025001' }, acao: 'criar', turma: '1DES', mensagens: [] },
    { n: 3, dados: { nome: 'Bruno L.', email: 'bruno@x.local' }, acao: 'matricular', turma: '1DES', mensagens: ['Já cadastrado como Bruno Lima: só matricular na turma (o cadastro não muda).'], cadastro: { nome: 'Bruno Lima' } },
    { n: 4, dados: { nome: 'Carla' }, acao: 'erro', turma: '1DES', mensagens: ['E-mail inválido.'] },
  ],
  resumo: { total: 3, criar: 1, matricular: 1, ignorar: 0, erro: 1 },
}
const RESULT = {
  success: true, sha256: SIM.sha256, matriculados: 1, ignorados: 0, erros: 1,
  criados: [{ n: 2, nome: 'Ana Souza', nomeCompleto: 'Ana Souza', login: '2025001', semEmail: true, matricula: '2025001', turma: '1DES', senhaTemporaria: 'Xy7#kP2m' }],
  matriculadosLista: [{ n: 3, nome: 'Bruno Lima', login: 'bruno@x.local', turma: '1DES' }],
  linhas: [],
}

function formFields(call) {
  const data = call[1]
  return Object.fromEntries([...data.entries()].filter(([key]) => key !== 'arquivo'))
}

async function walkToStep4({ onClose = vi.fn(), onImported = vi.fn() } = {}) {
  mocks.post.mockResolvedValueOnce(SIM).mockResolvedValueOnce(SIM).mockResolvedValueOnce(RESULT)
  render(<StudentImportWizard open onClose={onClose} onImported={onImported} courseId="C1" studentClass="1DES" courseName="Desenvolvimento" />)
  const dialog = () => within(screen.getByRole('dialog', { name: 'Importar alunos por planilha' }))
  // Passo 1: arquivo (curso e turma já escolhidos na tela da turma).
  expect(dialog().getByText(/Passo 1 de 4 · Arquivo · Desenvolvimento · Turma 1DES/)).toBeInTheDocument()
  expect(dialog().getByRole('button', { name: 'Conferir' })).toBeDisabled()
  await userEvent.upload(dialog().getByLabelText('Planilha dos alunos'), new File(['Aluno;RA\nAna Souza;2025001\n'], 'alunos.csv', { type: 'text/csv' }))
  await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
  // Passo 2: colunas, com o campo sugerido pelo cabeçalho; "Obs" fica sem campo.
  expect(dialog().getByText(/Passo 2 de 4 · Colunas/)).toBeInTheDocument()
  expect(dialog().getByLabelText('Campo da coluna RA')).toHaveValue('matricula')
  expect(dialog().getByLabelText('Campo da coluna Obs')).toHaveValue('')
  await userEvent.click(dialog().getByRole('switch', { name: 'Esta planilha tem alunos sem e-mail' }))
  await userEvent.click(dialog().getByRole('button', { name: 'Conferir as linhas' }))
  // Passo 3: conferir, com a linha e o motivo.
  expect(dialog().getByText(/Passo 3 de 4 · Conferir/)).toBeInTheDocument()
  const summary = within(dialog().getByTestId('import-summary'))
  expect(summary.getByText('Criar').previousSibling).toHaveTextContent('1')
  expect(summary.getByText('Com erro').previousSibling).toHaveTextContent('1')
  expect(dialog().getByText('Linha 4: E-mail inválido.')).toBeInTheDocument()
  // Quem já tem cadastro aparece com o nome do cadastro achado (não só o da planilha).
  expect(dialog().getByText('Bruno Lima', { selector: 'span' }).closest('p')).toHaveTextContent('Cadastro: Bruno Lima')
  await userEvent.click(dialog().getByRole('button', { name: 'Importar 2 alunos' }))
  // Passo 4: pronto, com a senha temporária.
  expect(dialog().getByText(/Passo 4 de 4 · Pronto/)).toBeInTheDocument()
  expect(dialog().getByText('Xy7#kP2m')).toBeInTheDocument()
  return { dialog, onClose, onImported }
}

describe('[UC-IMPORT-001] assistente de importação de alunos', () => {
  it('passa pelos 4 passos: simular duas vezes e confirmar com o sha256 da conferência', async () => {
    const { onImported } = await walkToStep4()
    expect(mocks.post).toHaveBeenCalledTimes(3)
    const [first, second, third] = mocks.post.mock.calls
    expect(first[0]).toBe('/api/admin/students/import')
    expect(first[1].get('arquivo').name).toBe('alunos.csv')
    // A primeira conferência deixa o servidor sugerir as colunas (sem mapeamento).
    expect(formFields(first)).toEqual({ modo: 'simular', courseId: 'C1', studentClass: '1DES', matricularExistentes: 'sim', semEmailPermitido: 'nao' })
    expect(formFields(second)).toMatchObject({ modo: 'simular', semEmailPermitido: 'sim', mapeamento: JSON.stringify(SIM.mapeamento) })
    expect(formFields(third)).toMatchObject({ modo: 'confirmar', sha256: SIM.sha256, conferencia: SIM.conferencia, semEmailPermitido: 'sim', mapeamento: JSON.stringify(SIM.mapeamento) })
    expect(onImported).toHaveBeenCalledWith(RESULT)
  })

  it('voltar ao passo 1 e conferir de novo mantém a coluna escolhida no passo 2; outro arquivo volta às sugeridas', async () => {
    const sim = { ...SIM, campos: [...SIM.campos, { id: 'nomeSocial', rotulo: 'Nome social' }] }
    const chosen = { 0: 'name', 1: 'matricula', 2: 'nomeSocial' }
    mocks.post.mockResolvedValueOnce(sim).mockResolvedValueOnce({ ...sim, mapeamento: chosen }).mockResolvedValueOnce(sim)
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1DES" courseName="Desenvolvimento" />)
    const dialog = () => within(screen.getByRole('dialog', { name: 'Importar alunos por planilha' }))
    await userEvent.upload(dialog().getByLabelText('Planilha dos alunos'), new File(['Aluno;RA;Obs\nAna;1;x\n'], 'alunos.csv', { type: 'text/csv' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    await userEvent.selectOptions(dialog().getByLabelText('Campo da coluna Obs'), 'nomeSocial')
    await userEvent.click(dialog().getByRole('button', { name: 'Voltar' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    expect(formFields(mocks.post.mock.calls[1])).toMatchObject({ modo: 'simular', mapeamento: JSON.stringify(chosen) })
    expect(dialog().getByLabelText('Campo da coluna Obs')).toHaveValue('nomeSocial')
    // Outro arquivo: as colunas voltam às sugeridas pelo cabeçalho do novo.
    await userEvent.click(dialog().getByRole('button', { name: 'Voltar' }))
    await userEvent.upload(dialog().getByLabelText('Planilha dos alunos'), new File(['Nome\nBia\n'], 'outra.csv', { type: 'text/csv' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    expect(formFields(mocks.post.mock.calls[2]).mapeamento).toBeUndefined()
  })

  it('fechar o passo 4 sem imprimir pede confirmação ("As senhas não aparecem de novo")', async () => {
    const { dialog, onClose } = await walkToStep4()
    await userEvent.click(dialog().getByRole('button', { name: 'Concluir' }))
    expect(onClose).not.toHaveBeenCalled()
    const confirm = within(screen.getByRole('dialog', { name: 'Sair sem imprimir as senhas?' }))
    expect(confirm.getByText(/As senhas temporárias não aparecem de novo/)).toBeInTheDocument()
    await userEvent.click(confirm.getByRole('button', { name: 'Cancelar' }))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(dialog().getByRole('button', { name: 'Concluir' }))
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Sair sem imprimir as senhas?' })).getByRole('button', { name: 'Sair mesmo assim' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('depois de imprimir as senhas, Concluir fecha sem perguntar', async () => {
    const { dialog, onClose } = await walkToStep4()
    await userEvent.click(dialog().getByRole('button', { name: 'Imprimir senhas' }))
    expect(mocks.print).toHaveBeenCalledTimes(1)
    const [criados, contexto] = mocks.print.mock.calls[0]
    expect(criados).toEqual(RESULT.criados)
    expect(contexto).toMatchObject({ curso: 'Desenvolvimento', turma: '1DES' })
    await userEvent.click(dialog().getByRole('button', { name: 'Concluir' }))
    expect(screen.queryByRole('dialog', { name: 'Sair sem imprimir as senhas?' })).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('janela de impressão bloqueada avisa e continua pedindo confirmação ao sair', async () => {
    mocks.print.mockReturnValue(false)
    const { dialog, onClose } = await walkToStep4()
    await userEvent.click(dialog().getByRole('button', { name: 'Imprimir senhas' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('O navegador bloqueou a janela de impressão')
    await userEvent.click(dialog().getByRole('button', { name: 'Concluir' }))
    expect(screen.getByRole('dialog', { name: 'Sair sem imprimir as senhas?' })).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('arquivo mudou depois da conferência (409 import_changed): volta ao passo 1 com o aviso', async () => {
    const changed = Object.assign(new Error('O arquivo mudou desde a conferência. Confira de novo antes de importar.'), { status: 409, data: { code: 'import_changed' } })
    mocks.post.mockResolvedValueOnce(SIM).mockResolvedValueOnce(SIM).mockRejectedValueOnce(changed)
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1DES" courseName="Desenvolvimento" />)
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), new File(['x'], 'alunos.csv', { type: 'text/csv' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir as linhas' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Importar 2 alunos' }))
    expect(dialog.getByText(/Passo 1 de 4 · Arquivo/)).toBeInTheDocument()
    expect(dialog.getByRole('alert')).toHaveTextContent('O arquivo mudou desde a conferência')
  })

  it('prova em andamento na turma: mostra o aviso e não deixa importar', async () => {
    const busy = { ...SIM, provaEmAndamento: ['1DES'] }
    mocks.post.mockResolvedValueOnce(busy).mockResolvedValueOnce(busy)
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1DES" />)
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), new File(['x'], 'alunos.csv', { type: 'text/csv' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir as linhas' }))
    expect(dialog.getByText(/Há prova em andamento na turma 1DES/)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Importar 2 alunos' })).toBeDisabled()
  })

  it('turma encerrada: mostra o aviso e não deixa importar', async () => {
    const closed = { ...SIM, turmaEncerrada: true }
    mocks.post.mockResolvedValueOnce(closed).mockResolvedValueOnce(closed)
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1DES" />)
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), new File(['x'], 'alunos.csv', { type: 'text/csv' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir as linhas' }))
    expect(dialog.getByText(/A turma 1DES foi encerrada e não recebe matrícula nova/)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Importar 2 alunos' })).toBeDisabled()
  })

  it('enquanto a importação grava, mostra o andamento estimado e não deixa fechar', async () => {
    let finish
    mocks.post.mockResolvedValueOnce(SIM).mockResolvedValueOnce(SIM).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const onClose = vi.fn()
    render(<StudentImportWizard open onClose={onClose} courseId="C1" studentClass="1DES" />)
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), new File(['x'], 'alunos.csv', { type: 'text/csv' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir as linhas' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Importar 2 alunos' }))
    expect(dialog.getByText(/Importando 2 alunos e gerando as senhas temporárias… Não feche esta janela/)).toBeInTheDocument()
    expect(dialog.getByRole('progressbar', { name: 'Andamento da importação (estimado)' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => { finish(RESULT) })
    expect(dialog.getByText(/Passo 4 de 4 · Pronto/)).toBeInTheDocument()
    expect(dialog.queryByRole('progressbar')).toBeNull()
  })

  it('a barra de andamento avança pelo tempo estimado e para em 95% até a resposta', async () => {
    vi.useFakeTimers()
    try {
      render(<ImportProgress total={500} creating={500} />)
      const bar = screen.getByRole('progressbar')
      expect(bar).toHaveAttribute('aria-valuenow', '0')
      expect(screen.getByText(`Leva cerca de ${Math.round(estimateImportMs(500) / 1000)} s (estimativa).`)).toBeInTheDocument()
      await act(async () => { vi.advanceTimersByTime(estimateImportMs(500) / 2) })
      expect(Number(bar.getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(45)
      await act(async () => { vi.advanceTimersByTime(estimateImportMs(500) * 3) })
      expect(bar).toHaveAttribute('aria-valuenow', '95')
    } finally {
      vi.useRealTimers()
    }
  })

  it('no Diretório escolhe o curso e a turma; sem turma, vale a coluna Turma da planilha', async () => {
    mocks.post.mockResolvedValueOnce(SIM)
    const classes = [{ name: '1DES', courseId: 'C1' }, { name: '2ADM', courseId: 'C2' }]
    const courses = [{ id: 'C1', name: 'Desenvolvimento' }, { id: 'C2', name: 'Administração' }, { id: 'C3', name: 'Sem turmas' }]
    render(<StudentImportWizard open onClose={vi.fn()} classes={classes} courses={courses} lockDestination={false} />)
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getAllByRole('option').map((o) => o.textContent)).toEqual(['Selecione…', 'Desenvolvimento', 'Administração', 'Pela coluna Turma da planilha'])
    await userEvent.selectOptions(dialog.getByLabelText('Curso'), 'C2')
    expect(dialog.getByLabelText('Turma de destino')).toHaveValue('')
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), new File(['x'], 'alunos.xlsx'))
    await userEvent.click(dialog.getByRole('switch', { name: 'Matricular na turma quem já está cadastrado' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    expect(formFields(mocks.post.mock.calls[0])).toEqual({ modo: 'simular', courseId: 'C2', matricularExistentes: 'nao', semEmailPermitido: 'nao' })
  })

  it('arquivo acima de 2 MB é recusado antes de enviar', async () => {
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1DES" />)
    const dialog = within(screen.getByRole('dialog'))
    const big = new File(['x'], 'grande.csv', { type: 'text/csv' })
    Object.defineProperty(big, 'size', { value: 2 * 1024 * 1024 + 1 })
    await userEvent.upload(dialog.getByLabelText('Planilha dos alunos'), big)
    await userEvent.click(dialog.getByRole('button', { name: 'Conferir' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('O arquivo passa de 2 MB')
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('baixa os modelos CSV e Excel com a turma do assistente', async () => {
    render(<StudentImportWizard open onClose={vi.fn()} courseId="C1" studentClass="1 DES" />)
    await userEvent.click(screen.getByRole('button', { name: 'Baixar modelo Excel' }))
    expect(mocks.download).toHaveBeenCalledWith('/api/admin/students/import/template?format=xlsx&studentClass=1+DES', 'modelo-importacao-alunos.xlsx')
  })

  it('resumo e lista para baixar (sem as senhas)', () => {
    expect(importSummaryLine(SIM.resumo)).toBe('Criar 1 · Já cadastrados 1 · Ignoradas 0 · Com erro 1')
    const csv = importResultCsv(RESULT)
    expect(csv).not.toContain('Xy7#kP2m')
    expect(csv.split('\r\n')).toEqual([
      '﻿"Nome";"Login";"Matrícula";"Turma";"Situação"',
      '"Ana Souza";"2025001";"2025001";"1DES";"Criado (senha temporária)"',
      '"Bruno Lima";"bruno@x.local";"";"1DES";"Já cadastrado: matriculado na turma"',
    ])
  })
})
