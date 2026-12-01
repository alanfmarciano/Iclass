import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GradebookPanel, columnGroupOf, gradebookGroups } from './GradebookPanel'

const apiMocks = vi.hoisted(() => ({ get: vi.fn(), download: vi.fn(), printReport: vi.fn(() => true), win: { close: vi.fn() } }))
vi.mock('../../lib/api', () => ({ api: { get: apiMocks.get, post: vi.fn() }, downloadFile: apiMocks.download }))
vi.mock('../../lib/printDocument', async (importOriginal) => ({ ...(await importOriginal()), openPrintWindow: () => apiMocks.win }))
vi.mock('./relatorios/reportView', async (importOriginal) => ({ ...(await importOriginal()), printReport: apiMocks.printReport }))

afterEach(() => cleanup())

// Quadro como GET /api/admin/gradebook devolve com os critérios do curso ligados (B6).
function quadroComCriterios() {
  return {
    criterio: { mediaMinima: 5, mencoes: [{ sigla: 'B', nome: 'Bom', min: 7 }, { sigla: 'I', nome: 'Insuficiente', min: 0 }], regraAntiga: false },
    etapas: [{ ordem: 1, nome: '1º bimestre', peso: 1 }, { ordem: 2, nome: '2º bimestre', peso: 2 }],
    mencoes: [{ sigla: 'B', nome: 'Bom', min: 7 }, { sigla: 'I', nome: 'Insuficiente', min: 0 }],
    avisos: [{ codigo: 'itens_sem_etapa', texto: 'Quiz sem etapa: não entra na média.' }],
    columns: [
      { id: 'P1', examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1', etapa: 1, peso: 1 },
      { id: 'man_1', examKey: 'man_1', label: 'Seminário', moduleName: 'Avaliações da turma', origem: 'manual', tipo: 'Seminário', etapa: 2, peso: 1 },
      { id: 'REC1', examKey: 'REC1', label: 'Recuperação 1', moduleName: 'Módulo 1', etapa: 1, recuperacaoDe: 'etapa:1' },
      { id: 'Q', examKey: 'Q', label: 'Quiz', moduleName: 'Módulo 1', etapa: null },
      { id: 'X', examKey: 'X', label: 'Simulado', moduleName: 'Módulo 1', fora: true },
    ],
    rows: [
      {
        email: 'ana@x.local', name: 'Ana', cells: { P1: { score: 40, grade: 4, pending: 0 }, REC1: { score: 70, grade: 7, pending: 0 }, man_1: { score: 85, grade: 8.5, pending: 1 } },
        average: 8, averageScore: 80, gradedCount: 3, pendingCount: 1,
        etapas: [
          { ordem: 1, nome: '1º bimestre', peso: 1, media: 4, recuperacao: 7, recuperacaoAplicada: true, final: 7, semNota: false },
          { ordem: 2, nome: '2º bimestre', peso: 2, media: 8.5, recuperacao: null, final: 8.5, semNota: false },
        ],
        mediaFinal: 8, situacao: 'aprovado', situacaoRotulo: 'Aprovado', mencao: { sigla: 'B', nome: 'Bom' }, frequencia: 95, avisos: [],
      },
      {
        email: 'bia@x.local', name: 'Bia', cells: { P1: { score: 45, grade: 4.5, pending: 0 } },
        average: 4.5, averageScore: 45, gradedCount: 1, pendingCount: 0,
        etapas: [
          { ordem: 1, nome: '1º bimestre', peso: 1, media: 4.5, recuperacao: null, final: 4.5, semNota: false },
          { ordem: 2, nome: '2º bimestre', peso: 2, media: null, recuperacao: null, final: null, semNota: true },
        ],
        mediaFinal: 4.5, situacao: 'cursando', situacaoRotulo: 'Cursando', mencao: { sigla: 'I', nome: 'Insuficiente' }, frequencia: 70, avisos: [],
      },
    ],
  }
}

const api = (data) => ({ data, loading: false, error: null, refetch: vi.fn() })

describe('Quadro de notas com critérios', () => {
  it('[UC-NOTAS-008] agrupa as colunas por etapa (recuperação na etapa dela) e separa sem etapa e fora da média', () => {
    const data = quadroComCriterios()
    expect(data.columns.map(columnGroupOf)).toEqual(['etapa:1', 'etapa:2', 'etapa:1', 'sem_etapa', 'fora'])
    const groups = gradebookGroups(data)
    expect(groups.map((group) => group.titulo)).toEqual(['1º bimestre · peso 1', '2º bimestre · peso 2', 'Sem etapa (fora da média)', 'Não contam na média'])
    expect(groups[0].colunas.map((column) => column.id)).toEqual(['P1', 'REC1'])
  })

  it('[UC-NOTAS-008] mostra a média da etapa, a média final, a situação e a menção do servidor, com a mínima do curso', () => {
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(quadroComCriterios())} />)
    const table = screen.getByRole('table')
    expect(within(table).getAllByText('Média da etapa')).toHaveLength(2)
    for (const name of ['Média final', 'Frequência', 'Situação', 'Menção']) expect(within(table).getByRole('columnheader', { name })).toBeInTheDocument()
    const ana = within(table).getByRole('rowheader', { name: /Ana/ }).closest('tr')
    // 1º bimestre com a recuperação aplicada (7,0), média final 8,0 do servidor (não conta local).
    expect(within(ana).getAllByText('7,0').some((el) => el.closest('span')?.textContent === '7,0(rec.)')).toBe(true)
    expect(within(ana).getByText('8,0')).toBeInTheDocument()
    expect(within(ana).getByText('Aprovado')).toBeInTheDocument()
    expect(within(ana).getByText('B')).toBeInTheDocument()
    const bia = within(table).getByRole('rowheader', { name: /Bia/ }).closest('tr')
    // Mínima 5,0 do curso: 4,5 abaixo (vermelho/aviso), situação "Cursando" (etapa sem nota).
    expect(within(bia).getAllByText('4,5').some((el) => /text-(warning|danger)/.test(el.className))).toBe(true)
    expect(within(bia).getByText('Cursando')).toBeInTheDocument()
    expect(screen.getByText(/média mínima 5,0/)).toBeInTheDocument()
    expect(screen.getByText(/Quiz sem etapa: não entra na média\. Ajuste no Plano de avaliação\./)).toBeInTheDocument()
  })

  it('[UC-NOTAS-008] a nota de cada prova tem a cor da faixa pela média mínima do curso (fora da média, sem cor)', () => {
    const data = quadroComCriterios()
    data.rows[0].cells.X = { score: 20, grade: 2, pending: 0 }
    data.rows[0].cells.man_1 = { score: 92, grade: 9.2, pending: 0 }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const table = screen.getByRole('table')
    const ana = within(table).getByRole('rowheader', { name: /Ana/ }).closest('tr')
    // Mínima 5,0: Prova 1 com 4,0 abaixo dela; Seminário com 9,2 acima; Simulado ("Não conta"), sem cor.
    expect(within(ana).getByText('4,0').className).toMatch(/text-(warning|danger)/)
    expect(within(ana).getByText('9,2').className).toMatch(/text-success/)
    expect(within(ana).getByText('2,0').className || '').not.toMatch(/text-(warning|danger|success)/)
  })

  it('[UC-CORRECAO-001] prova que espera a correção do professor diz "aguardando correção", não um traço', () => {
    // A18: a célula vem do quadro sem nota e com aguardandoCorrecao (gradebook.js).
    const data = quadroComCriterios()
    data.rows[1].cells.REC1 = { score: null, grade: null, pending: 1, aguardandoCorrecao: true }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const bia = within(screen.getByRole('table')).getByRole('rowheader', { name: /Bia/ }).closest('tr')
    expect(within(bia).getByText('aguardando correção')).toBeInTheDocument()
  })

  it('[UC-NOTAS-008] no celular, a lista de alunos abre as notas por etapa', async () => {
    const user = userEvent.setup()
    const onOpenStudent = vi.fn()
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(quadroComCriterios())} onOpenStudent={onOpenStudent} />)
    const list = screen.getByRole('list', { name: 'Alunos e notas' })
    expect(list.className).toMatch(/md:hidden/)
    expect(screen.getByRole('table').closest('div').className).toMatch(/\bhidden\b.*\bmd:block\b/)
    const ana = within(list).getByRole('button', { name: /Ana/ })
    expect(ana).toHaveAttribute('aria-expanded', 'false')
    await user.click(ana)
    expect(ana).toHaveAttribute('aria-expanded', 'true')
    const item = ana.closest('li')
    expect(within(item).getByText('1º bimestre · peso 1')).toBeInTheDocument()
    expect(within(item).getByText('Seminário')).toBeInTheDocument()
    expect(within(item).getByText('Frequência 95%')).toBeInTheDocument()
    await user.click(within(item).getByRole('button', { name: 'Ver as provas do aluno' }))
    expect(onOpenStudent).toHaveBeenCalledWith('ana@x.local')
  })

  it('[UC-NOTAS-008] sem critérios, o quadro de sempre (Média, sem etapas nem situação)', () => {
    const data = { columns: [{ id: 'P1', examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1' }], rows: [{ email: 'ana@x.local', name: 'Ana', cells: { P1: { score: 70 } }, average: 7, averageScore: 70, gradedCount: 1, pendingCount: 0 }], etapas: [], avisos: [] }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const table = screen.getByRole('table')
    expect(within(table).getByRole('columnheader', { name: 'Média' })).toBeInTheDocument()
    expect(within(table).queryByText('Situação')).not.toBeInTheDocument()
    expect(within(table).queryByText('Média da etapa')).not.toBeInTheDocument()
  })

  it('[UC-CURSO-003] sem nota, a célula diz "aguardando correção" ou "anulada"; turma encerrada mostra a faixa', () => {
    const data = {
      columns: [{ id: 'P1', examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1' }, { id: 'P2', examKey: 'P2', label: 'Prova 2', moduleName: 'Módulo 1' }],
      rows: [{ email: 'ana@x.local', name: 'Ana', cells: { P1: { score: null, grade: null, pending: 0, aguardandoCorrecao: true }, P2: { score: null, groups: 0, pending: 0, anulada: true } }, average: null, averageScore: null, gradedCount: 0, pendingCount: 0 }],
      etapas: [], avisos: [],
      encerramento: { encerrada: true, situacao: 'encerrada', em: Date.parse('2026-07-10T15:00:00Z'), por: 'adm@x.local' },
    }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const table = screen.getByRole('table')
    expect(within(table).getByText('aguardando correção')).toBeInTheDocument()
    expect(within(table).getByText('anulada')).toBeInTheDocument()
    expect(screen.getByText(/Turma encerrada em 10\/07\/2026: as notas não mudam mais/)).toBeInTheDocument()
  })

  it('[UC-CURSO-003] turma reaberta não mostra a faixa de encerrada', () => {
    const data = { columns: [], rows: [{ email: 'ana@x.local', name: 'Ana', cells: {}, average: null, averageScore: null, gradedCount: 0, pendingCount: 0 }], etapas: [], avisos: [], encerramento: { encerrada: false, situacao: 'reaberta' } }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    expect(screen.queryByText(/Turma encerrada/)).not.toBeInTheDocument()
  })
})

describe('Quadro de notas · tarefas (C18)', () => {
  it('[UC-TAREFAS-001] sem critérios, a coluna "Tarefa: título" e a tarefa que não conta na média marcada "fora da média"', () => {
    const data = {
      columns: [
        { id: 'P1', examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1' },
        { id: 'asg_1', examKey: 'asg_1', label: 'Tarefa: Relatório', moduleName: 'Módulo 1', origem: 'tarefa' },
        { id: 'asg_2', examKey: 'asg_2', label: 'Tarefa: Extra', moduleName: 'Outras avaliações', origem: 'tarefa', foraDaMedia: true },
      ],
      rows: [{ email: 'ana@x.local', name: 'Ana', cells: { P1: { score: 70, grade: 7 }, asg_1: { score: 90, grade: 9 }, asg_2: { score: 20, grade: 2 } }, average: 8, averageScore: 80, gradedCount: 2, pendingCount: 0 }],
      etapas: [], avisos: [],
    }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const table = screen.getByRole('table')
    const headers = within(table).getAllByRole('columnheader')
    expect(headers.some((th) => th.textContent === 'Tarefa: Relatório')).toBe(true)
    const extra = headers.find((th) => th.textContent.startsWith('Tarefa: Extra'))
    expect(extra).toHaveTextContent('fora da média')
    expect(extra).toHaveAttribute('title', expect.stringContaining('não conta na média'))
    expect(headers.find((th) => th.textContent === 'Tarefa: Relatório')).not.toHaveAttribute('title', expect.stringContaining('média'))
  })
})

describe('[UC-NOTAS-007] baixar Excel e imprimir o quadro (B14)', () => {
  it('"Baixar Excel" baixa o mesmo quadro em .xlsx; sem Relatórios não há "Imprimir quadro"', async () => {
    const user = userEvent.setup()
    const onExport = vi.fn()
    render(<GradebookPanel courseId="DES" studentClass="1 DES" gradebook={api(quadroComCriterios())} onExport={onExport} />)
    expect(screen.queryByRole('button', { name: 'Imprimir quadro' })).toBe(null)
    await user.click(screen.getByRole('button', { name: 'Exportar planilha (CSV)' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Baixar Excel' }))
    expect(apiMocks.download).toHaveBeenCalledWith('/api/admin/gradebook?courseId=DES&studentClass=1+DES&format=xlsx', 'planilha_notas_DES_1_DES.xlsx')
  })

  it('"Imprimir quadro" usa o relatório Notas da turma (mesmo cálculo, auditoria) na janela aberta no clique', async () => {
    const user = userEvent.setup()
    const payload = { success: true, relatorio: { titulo: 'Notas da turma', colunas: [], linhas: [] }, identidade: {}, fuso: 'America/Recife' }
    apiMocks.get.mockResolvedValueOnce(payload)
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(quadroComCriterios())} canPrint />)
    await user.click(screen.getByRole('button', { name: 'Imprimir quadro' }))
    await waitFor(() => expect(apiMocks.printReport).toHaveBeenCalledWith(payload, apiMocks.win))
    expect(apiMocks.get).toHaveBeenCalledWith('/api/admin/reports/notas-turma?courseId=DES&studentClass=1DES&imprimir=1')
  })

  it('falha ao imprimir fecha a janela e mostra o erro do servidor', async () => {
    const user = userEvent.setup()
    apiMocks.get.mockRejectedValueOnce(new Error('Sua conta não possui permissão para este relatório.'))
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(quadroComCriterios())} canPrint />)
    await user.click(screen.getByRole('button', { name: 'Imprimir quadro' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Sua conta não possui permissão para este relatório.')
    expect(apiMocks.win.close).toHaveBeenCalled()
  })
})

describe('[UC-NOTAS-007] aluno anonimizado no quadro (B14)', () => {
  it('a linha mostra o pseudônimo sem o e-mail interno; o aluno sem e-mail continua "sem e-mail"', () => {
    const data = {
      columns: [{ id: 'P1', examKey: 'P1', label: 'Prova 1', moduleName: 'Módulo 1' }],
      rows: [
        { email: 'anonimizado-b7b198e05c69@anonimizado.invalid', name: 'Aluno anonimizado B7B198', cells: { P1: { score: 60 } }, average: 6, averageScore: 60, gradedCount: 1, pendingCount: 0 },
        { email: 'aluno-alu_00000000000000f2@sem-email.invalid', name: 'Sem Email', cells: { P1: { score: 70 } }, average: 7, averageScore: 70, gradedCount: 1, pendingCount: 0 },
        { email: 'ana@x.local', name: 'Ana', cells: { P1: { score: 80 } }, average: 8, averageScore: 80, gradedCount: 1, pendingCount: 0 },
      ],
      etapas: [],
      avisos: [],
    }
    render(<GradebookPanel courseId="DES" studentClass="1DES" gradebook={api(data)} />)
    const table = screen.getByRole('table')
    expect(within(table).getByText('Aluno anonimizado B7B198')).toBeInTheDocument()
    expect(table.textContent).not.toMatch(/anonimizado\.invalid|anonimizado-b7b198/)
    expect(within(table).getByText('sem e-mail')).toBeInTheDocument()
    expect(within(table).getByText('ana@x.local')).toBeInTheDocument()
  })
})
