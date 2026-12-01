import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GradeImportWizard, { gradeImportSummaryLine } from './GradeImportWizard'

// Importar notas por planilha (fase 3, C21 / P4-S15: FUN-08): os 4 passos do assistente,
// a lista da turma para baixar e a conferência que mudou.
const mocks = vi.hoisted(() => ({ post: vi.fn(), download: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { post: (...args) => mocks.post(...args) }, downloadFile: (...args) => mocks.download(...args) }))
afterEach(() => { mocks.post.mockReset(); mocks.download.mockReset(); cleanup() })

const EXAMS = [
  { key: 'Prova_1', label: 'Módulo 1 - Prova 1' },
  { key: 'man_1', label: 'Seminário - Seminário de redes', manual: true },
]
const SIM = {
  arquivo: 'notas.csv', sha256: 'a'.repeat(64), conferencia: 'c'.repeat(64), formato: 'csv', avisos: [],
  campos: [{ id: 'name', rotulo: 'Nome' }, { id: 'matricula', rotulo: 'Matrícula' }, { id: 'email', rotulo: 'E-mail' }, { id: 'nota', rotulo: 'Nota' }],
  colunas: [{ indice: 0, titulo: 'Aluno', sugerido: 'name', exemplo: 'Ana' }, { indice: 1, titulo: 'RA', sugerido: 'matricula', exemplo: 'M-1' }, { indice: 2, titulo: 'Resultado', sugerido: 'nota', exemplo: '7,5' }],
  mapeamento: { 0: 'name', 1: 'matricula', 2: 'nota' },
  problemasMapeamento: [],
  escala: '0-10', novaTentativa: false, publicar: false, turma: '1DES', turmaEncerrada: false,
  avaliacao: { examKey: 'man_1', titulo: 'Seminário de redes', manual: true, tipoRotulo: 'Seminário' },
  linhas: [
    { n: 2, dados: { nome: 'Ana', matricula: 'M-1', nota: '7,5' }, acao: 'lancar', nota: 75, tentativa: 1, mensagens: ['Nota 7,5.'], cadastro: { nome: 'Ana Souza' } },
    { n: 3, dados: { nome: 'Bruno', matricula: 'M-2', nota: '8' }, acao: 'ignorar', notaAnterior: 60, mensagens: ['Já tem nota 6,0 nesta avaliação: fica como está.'], cadastro: { nome: 'Bruno Lima' } },
    { n: 4, dados: { nome: 'Carla', matricula: 'M-3', nota: '11' }, acao: 'erro', mensagens: ['A nota 11 passa de 10. Se a planilha usa notas de 0 a 100, escolha a escala "0 a 100".'] },
  ],
  resumo: { total: 3, lancar: 1, ignorar: 1, erro: 1 },
}
const RESULT = { success: true, sha256: SIM.sha256, lancadas: 1, ignoradas: 1, erros: 1, publicadas: 0, avaliacao: { examKey: 'man_1', titulo: 'Seminário de redes' }, linhas: [] }

function formFields(call) {
  return Object.fromEntries([...call[1].entries()].filter(([key]) => key !== 'arquivo'))
}

function renderWizard(props = {}) {
  const onClose = vi.fn()
  const onImported = vi.fn()
  render(<GradeImportWizard open onClose={onClose} onImported={onImported} courseId="DES" studentClass="1DES" courseName="Desenvolvimento" exams={EXAMS} {...props} />)
  const dialog = () => within(screen.getByRole('dialog', { name: 'Importar notas por planilha' }))
  return { dialog, onClose, onImported }
}

describe('[UC-IMPORT-004] assistente de importação de notas', () => {
  it('passa pelos 4 passos: simular duas vezes e lançar com o sha256 e a conferência', async () => {
    mocks.post.mockResolvedValueOnce(SIM).mockResolvedValueOnce(SIM).mockResolvedValueOnce(RESULT)
    const { dialog, onImported } = renderWizard()
    expect(dialog().getByText(/Passo 1 de 4 · Arquivo · Desenvolvimento · Turma 1DES/)).toBeInTheDocument()
    expect(dialog().getByRole('button', { name: 'Conferir' })).toBeDisabled()
    await userEvent.selectOptions(dialog().getByLabelText('Avaliação'), 'man_1')
    await userEvent.upload(dialog().getByLabelText('Planilha das notas'), new File(['Aluno;RA;Resultado\nAna;M-1;7,5\n'], 'notas.csv', { type: 'text/csv' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    // Passo 2: as colunas, com o campo sugerido pelo cabeçalho.
    expect(dialog().getByText(/Passo 2 de 4 · Colunas/)).toBeInTheDocument()
    expect(dialog().getByLabelText('Campo da coluna Resultado')).toHaveValue('nota')
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir as linhas' }))
    // Passo 3: conferir, com o aluno do cadastro, a nota e o motivo de cada linha.
    expect(dialog().getByText(/Passo 3 de 4 · Conferir/)).toBeInTheDocument()
    expect(dialog().getByText('Seminário de redes')).toBeInTheDocument()
    const summary = within(dialog().getByTestId('grade-import-summary'))
    expect(summary.getByText('Lançar').previousSibling).toHaveTextContent('1')
    expect(summary.getByText('Com erro').previousSibling).toHaveTextContent('1')
    expect(dialog().getByText('Ana Souza')).toBeInTheDocument()
    expect(dialog().getByText('7,5')).toBeInTheDocument()
    expect(dialog().getByText(/Linha 4: A nota 11 passa de 10/)).toBeInTheDocument()
    expect(dialog().getByText(/Já tem nota 6,0 nesta avaliação/)).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('button', { name: 'Lançar 1 nota' }))
    // Passo 4: pronto, em revisão.
    expect(dialog().getByText(/Passo 4 de 4 · Pronto/)).toBeInTheDocument()
    expect(dialog().getByText('1 nota lançada em Seminário de redes.')).toBeInTheDocument()
    expect(dialog().getByText(/em revisão/)).toBeInTheDocument()
    expect(onImported).toHaveBeenCalledWith(RESULT)

    const [first, second, third] = mocks.post.mock.calls
    expect(first[0]).toBe('/api/admin/submissions/import')
    expect(first[1].get('arquivo').name).toBe('notas.csv')
    expect(formFields(first)).toEqual({ modo: 'simular', courseId: 'DES', studentClass: '1DES', examKey: 'man_1', escala: '0-10', novaTentativa: 'nao', publicar: 'nao' })
    expect(formFields(second)).toMatchObject({ modo: 'simular', mapeamento: JSON.stringify(SIM.mapeamento) })
    expect(formFields(third)).toMatchObject({ modo: 'confirmar', sha256: SIM.sha256, conferencia: SIM.conferencia, mapeamento: JSON.stringify(SIM.mapeamento) })
  })

  it('escala, nova tentativa e publicar vão para o servidor; a avaliação vem escolhida do lançamento manual', async () => {
    mocks.post.mockResolvedValueOnce({ ...SIM, escala: '0-100', publicar: true })
    const { dialog } = renderWizard({ examKey: 'Prova_1' })
    expect(dialog().getByLabelText('Avaliação')).toHaveValue('Prova_1')
    await userEvent.selectOptions(dialog().getByLabelText('Notas da planilha'), '0-100')
    await userEvent.click(dialog().getByRole('switch', { name: 'Lançar como nova tentativa para quem já tem nota' }))
    // Ajuste 2 do C21: a nota da prova aplicada no sistema não é trocada pela importada.
    expect(dialog().getByText(/fica na coluna dela no quadro: a importada entra na coluna do lançamento manual/)).toBeInTheDocument()
    await userEvent.click(dialog().getByRole('switch', { name: 'Publicar as notas para os alunos' }))
    expect(dialog().getByText('Os alunos veem as notas assim que forem lançadas.')).toBeInTheDocument()
    await userEvent.upload(dialog().getByLabelText('Planilha das notas'), new File(['RA;Nota\nM-1;75\n'], 'notas.csv', { type: 'text/csv' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    expect(formFields(mocks.post.mock.calls[0])).toMatchObject({ examKey: 'Prova_1', escala: '0-100', novaTentativa: 'sim', publicar: 'sim' })
  })

  it('baixa a lista da turma para preencher (CSV e Excel)', async () => {
    mocks.download.mockResolvedValue('notas-1DES.csv')
    const { dialog } = renderWizard()
    await userEvent.click(dialog().getByRole('button', { name: 'Baixar CSV' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Baixar Excel' }))
    expect(mocks.download).toHaveBeenNthCalledWith(1, '/api/admin/submissions/import/template?format=csv&courseId=DES&studentClass=1DES', 'notas-1DES.csv')
    expect(mocks.download).toHaveBeenNthCalledWith(2, '/api/admin/submissions/import/template?format=xlsx&courseId=DES&studentClass=1DES', 'notas-1DES.xlsx')
  })

  it('turma encerrada ou nada a lançar deixa o botão desligado; o arquivo que mudou volta ao passo 1', async () => {
    mocks.post.mockResolvedValueOnce(SIM).mockResolvedValueOnce({ ...SIM, turmaEncerrada: true }).mockResolvedValueOnce(SIM)
    const changed = Object.assign(new Error('O arquivo mudou desde a conferência. Confira a planilha de novo antes de importar.'), { data: { code: 'import_changed' } })
    mocks.post.mockRejectedValueOnce(changed)
    const { dialog } = renderWizard({ examKey: 'man_1' })
    await userEvent.upload(dialog().getByLabelText('Planilha das notas'), new File(['RA;Nota\n'], 'notas.csv', { type: 'text/csv' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir as linhas' }))
    expect(dialog().getByRole('alert')).toHaveTextContent('A turma 1DES foi encerrada e não recebe nota.')
    expect(dialog().getByRole('button', { name: 'Lançar 1 nota' })).toBeDisabled()
    // Reabriu a turma: confere de novo e lança, mas o arquivo mudou.
    await userEvent.click(dialog().getByRole('button', { name: 'Voltar' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Conferir as linhas' }))
    await userEvent.click(dialog().getByRole('button', { name: 'Lançar 1 nota' }))
    expect(dialog().getByText(/Passo 1 de 4/)).toBeInTheDocument()
    expect(dialog().getByRole('alert')).toHaveTextContent('O arquivo mudou desde a conferência.')
  })

  it('resumo em uma linha', () => {
    expect(gradeImportSummaryLine(SIM.resumo)).toBe('Lançar 1 · Ignoradas 1 · Com erro 1')
  })
})
