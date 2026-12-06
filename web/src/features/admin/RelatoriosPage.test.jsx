import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RelatoriosPage, { auditPath, missingRequired, periodShortcuts, reportQuery } from './RelatoriosPage'

// Tela Relatórios (fase 3, B14 / P4-S10; FUN-12): catálogo em cartões, filtros com as
// opções do escopo, tabela e cartões no celular, baixar, imprimir e boletins em lote.
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  download: vi.fn(),
  printReport: vi.fn(() => true),
  printBoletins: vi.fn(() => true),
  win: { close: vi.fn() },
  workspace: { courseId: '', className: '' },
  auth: { accountRole: 'professor', effectivePermissions: ['reports.view'] },
}))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get }, downloadFile: mocks.download }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => mocks.workspace }))
vi.mock('../../components/ui/HelpLink', () => ({ HelpLink: () => null }))
vi.mock('../../lib/printDocument', async (importOriginal) => ({ ...(await importOriginal()), openPrintWindow: () => mocks.win }))
vi.mock('./boletimPrint', () => ({ printBoletins: mocks.printBoletins }))
vi.mock('./relatorios/reportView', async (importOriginal) => ({ ...(await importOriginal()), printReport: mocks.printReport }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))

const CATALOG = {
  success: true,
  relatorios: [
    { id: 'lista-alunos', titulo: 'Lista de alunos da turma', descricao: 'Alunos da turma com assinatura.', filtros: ['curso', 'turma', 'grupo', 'situacao'], obrigatorios: ['curso'], formatos: ['tela', 'csv', 'xlsx', 'imprimir'] },
    { id: 'frequencia-turma', titulo: 'Frequência por disciplina e período', descricao: 'Aulas, presenças e faltas.', filtros: ['curso', 'turma', 'grupo', 'aluno', 'periodo', 'disciplina', 'situacao'], obrigatorios: ['curso'], formatos: ['tela', 'csv', 'xlsx', 'imprimir'] },
    { id: 'notas-turma', titulo: 'Notas da turma', descricao: 'O quadro de notas.', filtros: ['curso', 'turma', 'grupo', 'aluno'], obrigatorios: ['curso', 'turma'], formatos: ['tela', 'csv', 'xlsx', 'imprimir'] },
    { id: 'report-cards', titulo: 'Boletins da turma', descricao: 'Um boletim por aluno.', filtros: ['curso', 'turma', 'grupo', 'situacao'], obrigatorios: ['curso', 'turma'], formatos: ['imprimir'], tipo: 'boletins' },
  ],
  limites: { exportMax: 5000 },
}

const OPTIONS = {
  success: true,
  cursos: [{ id: 'INF', nome: 'Informática' }, { id: 'ADM', nome: 'Administração' }],
  turmas: [{ nome: '1A', periodo: 'Manhã', encerrada: false }, { nome: '1B', periodo: 'Tarde', encerrada: true }],
  disciplinas: [{ id: 'RED', nome: 'Redes' }],
  grupos: [{ id: 'grp_1', nome: 'Equipe Azul' }],
  alunos: [{ id: 'alu_a', nome: 'Ana Souza', encerrado: false }],
  periodoLetivo: { nome: '2026', inicio: '2026-02-02', fim: '2026-12-11', etapas: [{ ordem: 1, nome: '1º bimestre', inicio: '2026-02-02', fim: '2026-04-17' }] },
  hoje: '2026-11-30',
}

function frequencia(offset = 0, total = 2) {
  return {
    success: true,
    relatorio: {
      id: 'frequencia-turma',
      titulo: 'Frequência por disciplina e período',
      filtrosAplicados: [{ id: 'curso', rotulo: 'Curso', valor: 'Informática' }, { id: 'turma', rotulo: 'Turma', valor: '1A' }],
      colunas: [
        { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
        { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
        { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
        { id: 'disciplina', rotulo: 'Disciplina', tipo: 'texto' },
        { id: 'aulas', rotulo: 'Aulas', tipo: 'numero' },
        { id: 'faltas', rotulo: 'Faltas', tipo: 'numero' },
        { id: 'frequencia', rotulo: 'Frequência (%)', tipo: 'pct' },
      ],
      linhas: total === 0 ? [] : [
        { turma: '1A', aluno: 'Ana Souza', matricula: 'M-1', disciplina: 'Redes', aulas: 4, faltas: 1, frequencia: 75 },
        { turma: '1A', aluno: 'Bruno Lima', matricula: 'M-2', disciplina: 'Redes', aulas: 4, faltas: 0, frequencia: 100 },
      ],
      total,
      offset,
      limit: 100,
      resumo: { alunos: total, frequenciaMedia: 87.5 },
      avisos: total ? ['3 faltas abonadas ficaram de fora.'] : [],
    },
  }
}

function routeGet(overrides = {}) {
  mocks.get.mockImplementation(async (path) => {
    for (const [prefix, value] of Object.entries(overrides)) {
      if (path.startsWith(prefix)) return typeof value === 'function' ? value(path) : value
    }
    if (path === '/api/admin/reports') return CATALOG
    if (path.startsWith('/api/admin/reports/filter-options')) return OPTIONS
    if (path.startsWith('/api/admin/reports/frequencia-turma')) return frequencia()
    throw new Error(`rota inesperada ${path}`)
  })
}

function AuditoriaStub() {
  const location = useLocation()
  return <p>Auditoria aberta: {location.pathname}{location.search}</p>
}

function renderPage(entry = '/relatorios') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/relatorios" element={<RelatoriosPage />} />
        <Route path="/auditoria" element={<AuditoriaStub />} />
      </Routes>
    </MemoryRouter>,
  )
}

const reportCalls = (id) => mocks.get.mock.calls.map(([path]) => path).filter((path) => path.startsWith(`/api/admin/reports/${id}`))

beforeEach(() => {
  mocks.workspace = { courseId: '', className: '' }
  mocks.auth = { accountRole: 'professor', effectivePermissions: ['reports.view'] }
  routeGet()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('[UC-RELATORIO-001] tela Relatórios', () => {
  it('lista os relatórios da conta em cartões, com os formatos, e abre um ao tocar', async () => {
    const user = userEvent.setup()
    renderPage()
    const list = await screen.findByRole('list', { name: 'Relatórios disponíveis' })
    const cards = within(list).getAllByRole('button')
    expect(cards.map((card) => within(card).getByText(/./, { selector: 'span.text-\\[0\\.9375rem\\]' }).textContent)).toEqual([
      'Lista de alunos da turma', 'Frequência por disciplina e período', 'Notas da turma', 'Boletins da turma',
    ])
    expect(within(cards[0]).getByText('Excel')).toBeTruthy()
    expect(within(cards[3]).getByText('Imprimir')).toBeTruthy()
    await user.click(cards[1])
    expect(await screen.findByRole('heading', { name: 'Frequência por disciplina e período' })).toBeTruthy()
    // Sem curso no painel: nada roda sozinho; a tela pede os filtros.
    expect(screen.getByText('Escolha os filtros')).toBeTruthy()
    expect(reportCalls('frequencia-turma')).toEqual([])
  })

  it('sem curso escolhido, "Ver relatório" diz o que falta no campo, sem chamar o servidor', async () => {
    const user = userEvent.setup()
    renderPage('/relatorios?r=notas-turma')
    await user.click(await screen.findByRole('button', { name: 'Ver relatório' }))
    expect(await screen.findByText('Escolha o curso.')).toBeTruthy()
    expect(reportCalls('notas-turma')).toEqual([])
    await user.selectOptions(screen.getByLabelText('Curso'), 'INF')
    await user.click(screen.getByRole('button', { name: 'Ver relatório' }))
    expect(await screen.findByText('Escolha a turma.')).toBeTruthy()
    expect(missingRequired(CATALOG.relatorios[2], { courseId: 'INF', studentClass: '1A' })).toBe(null)
  })

  it('com o curso e a turma do painel, abre direto na tabela com o resumo, os avisos, os cartões do celular e a paginação', async () => {
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage('/relatorios?r=frequencia-turma')
    const table = await screen.findByRole('table')
    expect(reportCalls('frequencia-turma')[0]).toBe('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&offset=0&limit=100')
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Turma', 'Aluno', 'Matrícula', 'Disciplina', 'Aulas', 'Faltas', 'Frequência (%)'])
    expect(within(table).getByText('75%')).toBeTruthy()
    const resumo = screen.getByLabelText('Resumo')
    expect(within(resumo).getByText('Frequência média')).toBeTruthy()
    expect(within(resumo).getByText('87,5%')).toBeTruthy()
    expect(screen.getByText('3 faltas abonadas ficaram de fora.')).toBeTruthy()
    // Celular: um cartão por linha com o aluno como título e até 4 pares.
    const cards = screen.getByRole('list', { name: 'Linhas do relatório' })
    const first = within(cards).getAllByRole('listitem')[0]
    expect(within(first).getByText('Ana Souza')).toBeTruthy()
    expect(within(first).getAllByRole('term')).toHaveLength(4)
    await userEvent.setup().click(within(first).getByRole('button', { name: 'Ver tudo' }))
    expect(within(first).getAllByRole('term')).toHaveLength(6)
    expect(screen.getByText('Mostrando 1–2 de 2')).toBeTruthy()
    // As opções vêm da rota do escopo, com o curso e a turma.
    expect(mocks.get.mock.calls.map(([path]) => path)).toContain('/api/admin/reports/filter-options?courseId=INF&studentClass=1A')
  })

  it('período com atalhos (mês, etapa do período letivo, ano), aluno pelo id e disciplina vão na consulta', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage('/relatorios?r=frequencia-turma')
    await screen.findByRole('table')
    const atalhos = screen.getByRole('group', { name: 'Atalhos do período' })
    expect(within(atalhos).getAllByRole('button').map((button) => button.textContent)).toEqual(['Este mês', '1º bimestre', '2026', 'Ano'])
    await user.click(within(atalhos).getByRole('button', { name: '1º bimestre' }))
    await user.selectOptions(screen.getByLabelText('Aluno (opcional)'), 'alu_a')
    await user.selectOptions(screen.getByLabelText('Disciplina (opcional)'), 'RED')
    expect(screen.getByText(/Os filtros mudaram/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Ver relatório' }))
    await waitFor(() => expect(reportCalls('frequencia-turma')).toHaveLength(2))
    expect(reportCalls('frequencia-turma')[1]).toBe('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&studentId=alu_a&from=2026-02-02&to=2026-04-17&disciplinaId=RED&offset=0&limit=100')
    expect(periodShortcuts('2026-02-10', null)).toEqual([
      { id: 'mes', label: 'Este mês', from: '2026-02-01', to: '2026-02-28' },
      { id: 'ano', label: 'Ano', from: '2026-01-01', to: '2026-12-31' },
    ])
  })

  it('baixar CSV, Excel e imprimir usam os filtros da tabela na tela', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({ '/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&imprimir=1': { success: true, relatorio: frequencia().relatorio, identidade: {}, fuso: 'America/Recife' } })
    renderPage('/relatorios?r=frequencia-turma')
    await screen.findByRole('table')
    // Mudar o filtro sem "Ver relatório" não muda o que se baixa.
    await user.selectOptions(screen.getByLabelText('Disciplina (opcional)'), 'RED')
    await user.click(screen.getByRole('button', { name: 'Baixar CSV' }))
    expect(mocks.download).toHaveBeenCalledWith('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&format=csv', 'relatorio_frequencia-turma.csv')
    await user.click(screen.getByRole('button', { name: 'Baixar Excel (XLSX)' }))
    expect(mocks.download).toHaveBeenLastCalledWith('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&format=xlsx', 'relatorio_frequencia-turma.xlsx')
    await user.click(screen.getByRole('button', { name: 'Imprimir / PDF' }))
    await waitFor(() => expect(mocks.printReport).toHaveBeenCalledTimes(1))
    expect(mocks.printReport.mock.calls[0][0].fuso).toBe('America/Recife')
    expect(mocks.printReport.mock.calls[0][1]).toBe(mocks.win)
  })

  it('recusa do servidor (mais de 5.000 linhas, período longo) aparece em português; o campo certo recebe o erro', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage('/relatorios?r=frequencia-turma')
    await screen.findByRole('table')
    mocks.download.mockRejectedValueOnce(Object.assign(new Error('O relatório tem 6.000 linhas e o máximo para baixar ou imprimir é 5.000. Filtre por período ou turma.'), { data: { code: 'too_many_rows' } }))
    await user.click(screen.getByRole('button', { name: 'Baixar CSV' }))
    expect(await screen.findByText(/6\.000 linhas/)).toBeTruthy()
    routeGet({ '/api/admin/reports/frequencia-turma': () => { throw Object.assign(new Error('O período pode ter no máximo 400 dias. Filtre por um período menor.'), { data: { field: 'to' } }) } })
    await user.type(screen.getByLabelText('De'), '2024-01-01')
    await user.click(screen.getByRole('button', { name: 'Ver relatório' }))
    const error = await screen.findByText('O período pode ter no máximo 400 dias. Filtre por um período menor.')
    expect(screen.getByLabelText('Até').getAttribute('aria-invalid')).toBe('true')
    expect(error).toBeTruthy()
  })

  it('relatório sem linhas mostra o estado vazio com o próximo passo', async () => {
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({ '/api/admin/reports/frequencia-turma': frequencia(0, 0) })
    renderPage('/relatorios?r=frequencia-turma')
    expect(await screen.findByText('Nenhuma linha com estes filtros')).toBeTruthy()
    expect(screen.getByText(/Mude o período, a turma ou a situação/)).toBeTruthy()
  })

  it('conta sem relatório: estado vazio que diz a quem pedir', async () => {
    routeGet({ '/api/admin/reports': { success: true, relatorios: [] } })
    renderPage()
    expect(await screen.findByText('Nenhum relatório para esta conta')).toBeTruthy()
  })

  it('"Próxima" e "Anterior" usam os filtros da tabela na tela, mesmo depois de mexer nos filtros sem "Ver relatório"', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({ '/api/admin/reports/frequencia-turma': (path) => {
      const offset = Number(new URLSearchParams(path.split('?')[1]).get('offset')) || 0
      const page = frequencia(offset, 250)
      return page
    } })
    renderPage('/relatorios?r=frequencia-turma')
    await screen.findByRole('table')
    expect(screen.getByText('Mostrando 1–2 de 250')).toBeTruthy()
    // Muda a disciplina e o período, mas não toca em "Ver relatório".
    await user.selectOptions(screen.getByLabelText('Disciplina (opcional)'), 'RED')
    await user.click(within(screen.getByRole('group', { name: 'Atalhos do período' })).getByRole('button', { name: 'Ano' }))
    expect(screen.getByText(/Os filtros mudaram/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Próxima' }))
    await waitFor(() => expect(reportCalls('frequencia-turma')).toHaveLength(2))
    expect(reportCalls('frequencia-turma')[1]).toBe('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&offset=100&limit=100')
    await screen.findByText('Mostrando 101–102 de 250')
    // O aviso continua: a tabela é a dos filtros antigos.
    expect(screen.getByText(/Os filtros mudaram/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Anterior' }))
    await waitFor(() => expect(reportCalls('frequencia-turma')).toHaveLength(3))
    expect(reportCalls('frequencia-turma')[2]).toBe('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&offset=0&limit=100')
    // "Ver relatório" aplica os filtros novos; daí em diante a paginação segue os novos.
    await user.click(screen.getByRole('button', { name: 'Ver relatório' }))
    await waitFor(() => expect(reportCalls('frequencia-turma')).toHaveLength(4))
    await user.click(await screen.findByRole('button', { name: 'Próxima' }))
    await waitFor(() => expect(reportCalls('frequencia-turma')).toHaveLength(5))
    expect(reportCalls('frequencia-turma')[4]).toBe('/api/admin/reports/frequencia-turma?courseId=INF&studentClass=1A&from=2026-01-01&to=2026-12-31&disciplinaId=RED&offset=100&limit=100')
  })

  it('reportQuery manda só os filtros que o relatório aceita', () => {
    const lista = CATALOG.relatorios[0]
    expect(reportQuery(lista, { courseId: 'INF', studentClass: '1A', from: '2026-01-01', aluno: 'alu_a', situacao: 'todos' }).toString()).toBe('courseId=INF&studentClass=1A&situacao=todos')
    expect(reportQuery(CATALOG.relatorios[1], { courseId: 'INF', aluno: 'email:x@y.local' }).toString()).toBe('courseId=INF&studentEmail=x%40y.local')
  })
})

describe('[UC-RELATORIO-004] boletins da turma pela tela', () => {
  it('"Imprimir boletins" pede o lote com o curso, a turma e o grupo e manda um boletim por folha', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    const lote = { success: true, titulo: 'Boletins da turma', boletins: [{ student: { name: 'Ana' } }, { student: { name: 'Bruno' } }], avisos: [] }
    routeGet({ '/api/admin/reports/report-cards': lote })
    renderPage('/relatorios?r=report-cards')
    await screen.findByRole('heading', { name: 'Boletins da turma' })
    // Os boletins não abrem sozinhos (é impressão): espera o toque.
    expect(reportCalls('report-cards')).toEqual([])
    await user.selectOptions(screen.getByLabelText('Grupo (opcional)'), 'grp_1')
    await user.click(screen.getByRole('button', { name: 'Imprimir boletins' }))
    await waitFor(() => expect(mocks.printBoletins).toHaveBeenCalledTimes(1))
    expect(reportCalls('report-cards')).toEqual(['/api/admin/reports/report-cards?courseId=INF&studentClass=1A&groupId=grp_1'])
    expect(mocks.printBoletins.mock.calls[0][0]).toBe(lote)
    expect(mocks.printBoletins.mock.calls[0][1]).toBe(mocks.win)
    expect(await screen.findByText('2 boletins enviados para a impressão.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Baixar CSV' })).toBe(null)
  })

  it('turma sem aluno: fecha a janela e avisa, sem imprimir', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({ '/api/admin/reports/report-cards': { success: true, boletins: [], avisos: ['Nenhum aluno neste grupo.'] } })
    renderPage('/relatorios?r=report-cards')
    await user.click(await screen.findByRole('button', { name: 'Imprimir boletins' }))
    expect(await screen.findByText('Nenhum boletim foi impresso. Nenhum aluno neste grupo.')).toBeTruthy()
    expect(mocks.printBoletins).not.toHaveBeenCalled()
    expect(mocks.win.close).toHaveBeenCalled()
  })

  it('turma só com anonimizados ("Todos"): o aviso diz que nada foi impresso e traz todos os avisos, não só o primeiro', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({
      '/api/admin/reports/report-cards': {
        success: true,
        boletins: [],
        avisos: ['Nenhum aluno nesta turma com os filtros escolhidos.', '1 cadastro anonimizado ficou de fora (não há boletim de aluno anonimizado).'],
      },
    })
    renderPage('/relatorios?r=report-cards')
    await user.click(await screen.findByRole('button', { name: 'Imprimir boletins' }))
    const status = await screen.findByText(/^Nenhum boletim foi impresso\./)
    expect(status.textContent).toBe('Nenhum boletim foi impresso. Nenhum aluno nesta turma com os filtros escolhidos. 1 cadastro anonimizado ficou de fora (não há boletim de aluno anonimizado).')
    expect(mocks.printBoletins).not.toHaveBeenCalled()
    expect(mocks.win.close).toHaveBeenCalled()
  })

  it('lote vazio sem aviso do servidor: diz que nada foi impresso', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    routeGet({ '/api/admin/reports/report-cards': { success: true, boletins: [], avisos: [] } })
    renderPage('/relatorios?r=report-cards')
    await user.click(await screen.findByRole('button', { name: 'Imprimir boletins' }))
    expect(await screen.findByText('Nenhum boletim foi impresso. Nenhum aluno para imprimir com estes filtros.')).toBeTruthy()
    expect(mocks.printBoletins).not.toHaveBeenCalled()
  })
})

describe('[UC-RELATORIO-001] atalho "Registros administrativos" (só o administrador)', () => {
  it('o administrador vê o cartão no fim do catálogo; escolhe curso, turma e período e abre a Auditoria com esses filtros', async () => {
    const user = userEvent.setup()
    mocks.auth = { accountRole: 'admin', effectivePermissions: ['reports.view', 'audit.view'] }
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage()
    const list = await screen.findByRole('list', { name: 'Relatórios disponíveis' })
    const cards = within(list).getAllByRole('button')
    expect(cards).toHaveLength(5)
    expect(within(cards[4]).getByText('Registros administrativos')).toBeTruthy()
    expect(within(cards[4]).getByText('Abre a Auditoria')).toBeTruthy()
    await user.click(cards[4])
    expect(await screen.findByRole('heading', { name: 'Registros administrativos' })).toBeTruthy()
    // Curso e turma do painel já preenchidos; nada vai ao servidor de relatórios.
    expect(screen.getByLabelText('Curso (opcional)').value).toBe('INF')
    expect(screen.getByLabelText('Turma (opcional)').value).toBe('1A')
    expect(screen.queryByRole('button', { name: 'Baixar CSV' })).toBe(null)
    expect(screen.getByText(/Sem datas, a Auditoria mostra todos os registros/)).toBeTruthy()
    await user.click(within(screen.getByRole('group', { name: 'Atalhos do período' })).getByRole('button', { name: '1º bimestre' }))
    await user.click(screen.getByRole('button', { name: 'Abrir na Auditoria' }))
    expect(await screen.findByText('Auditoria aberta: /auditoria?courseId=INF&studentClass=1A&from=2026-02-02&to=2026-04-17')).toBeTruthy()
    expect(mocks.get.mock.calls.map(([path]) => path).filter((path) => path.startsWith('/api/admin/reports/registros'))).toEqual([])
  })

  it('professor, Secretaria e Coordenação não veem o atalho; o endereço direto cai no catálogo com o aviso', async () => {
    for (const auth of [
      { accountRole: 'professor', effectivePermissions: ['reports.view'] },
      { accountRole: 'secretaria', effectivePermissions: ['reports.view', 'audit.view'] },
      { accountRole: 'coordenacao', effectivePermissions: ['reports.view'] },
    ]) {
      mocks.auth = auth
      renderPage('/relatorios?r=registros-administrativos')
      expect(await screen.findByText('Esse relatório não está disponível para a sua conta. Escolha outro abaixo.')).toBeTruthy()
      const list = screen.getByRole('list', { name: 'Relatórios disponíveis' })
      expect(within(list).queryByText('Registros administrativos')).toBe(null)
      cleanup()
    }
  })

  it('auditPath: turma só com o curso; sem filtros, a Auditoria inteira', () => {
    expect(auditPath({ courseId: '', studentClass: '1A', from: '', to: '' })).toBe('/auditoria')
    expect(auditPath({ courseId: 'INF', studentClass: '', from: '2026-11-01', to: '' })).toBe('/auditoria?courseId=INF&from=2026-11-01')
  })
})

describe('[UC-RESPONSAVEL-005] Responsáveis a avisar (B20)', () => {
  const GUARDIAN = { id: 'responsaveis-a-avisar', titulo: 'Responsáveis a avisar', descricao: 'Alunos com faltas no período.', filtros: ['curso', 'turma', 'grupo', 'periodo', 'faltas'], obrigatorios: ['curso'], formatos: ['tela', 'csv', 'xlsx', 'imprimir'] }
  function guardianReport(path) {
    const params = new URLSearchParams(path.split('?')[1])
    return {
      success: true,
      relatorio: {
        id: GUARDIAN.id,
        titulo: GUARDIAN.titulo,
        filtros: { courseId: params.get('courseId'), ...(params.get('studentClass') ? { studentClass: params.get('studentClass') } : {}), ...(params.get('groupId') ? { groupId: params.get('groupId') } : {}), from: params.get('from') || '2026-11-01', to: params.get('to') || '2026-11-30', minFaltas: Number(params.get('minFaltas') || 1) },
        filtrosAplicados: [],
        colunas: [
          { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
          { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
          { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
          { id: 'responsavel', rotulo: 'Responsável', tipo: 'texto', cartao: 3 },
          { id: 'telefone', rotulo: 'Telefone do responsável', tipo: 'texto', cartao: 4 },
          { id: 'faltas', rotulo: 'Faltas no período', tipo: 'numero', cartao: 1 },
          { id: 'avisadoEm', rotulo: 'Avisado das faltas em', tipo: 'dataHora', cartao: 2 },
        ],
        linhas: [{ turma: '1A', aluno: 'Ana Souza', matricula: 'M-001', responsavel: 'Maria Souza (Mãe)', telefone: '(11) 98888-1100', faltas: 3, avisadoEm: null }],
        total: 1,
        offset: 0,
        limit: 100,
        resumo: { alunos: 1, aAvisar: 1, avisados: 0, semContato: 0, maiores: 0 },
        avisos: [],
      },
    }
  }

  beforeEach(() => {
    mocks.auth = { accountRole: 'professor', effectivePermissions: ['reports.view', 'page.students'] }
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/admin/reports') return { ...CATALOG, relatorios: [...CATALOG.relatorios, GUARDIAN] }
      if (path.startsWith('/api/admin/reports/filter-options')) return OPTIONS
      if (path.startsWith('/api/admin/reports/responsaveis-a-avisar')) return guardianReport(path)
      if (path.startsWith('/api/admin/guardian-notices/class')) return { success: true, avisos: [], resumo: {} }
      throw new Error(`rota inesperada ${path}`)
    })
  })

  it('"Faltas no período (mínimo)" vai na consulta; com a turma, "Comunicado aos responsáveis" abre a prévia com o período, o mínimo e o grupo da tabela', async () => {
    const user = userEvent.setup()
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage('/relatorios?r=responsaveis-a-avisar')
    await screen.findByRole('table')
    const resumo = screen.getByLabelText('Resumo')
    expect(within(resumo).getByText('Ainda sem aviso')).toBeTruthy()
    await user.type(screen.getByLabelText('Faltas no período (mínimo)'), '3')
    await user.selectOptions(screen.getByLabelText('Grupo (opcional)'), 'grp_1')
    await user.click(screen.getByRole('button', { name: 'Ver relatório' }))
    await waitFor(() => expect(reportCalls('responsaveis-a-avisar').at(-1)).toContain('minFaltas=3'))
    expect(reportCalls('responsaveis-a-avisar').at(-1)).toContain('groupId=grp_1')
    expect(reportQuery(GUARDIAN, { courseId: 'INF', minFaltas: '2', dias: '9' }).toString()).toBe('courseId=INF&minFaltas=2')
    await user.click(screen.getByRole('button', { name: 'Comunicado aos responsáveis' }))
    expect(await screen.findByRole('dialog', { name: 'Comunicado aos responsáveis' })).toBeTruthy()
    await waitFor(() => expect(mocks.get.mock.calls.some(([path]) => path.startsWith('/api/admin/guardian-notices/class'))).toBe(true))
    const url = mocks.get.mock.calls.map(([path]) => path).find((path) => path.startsWith('/api/admin/guardian-notices/class'))
    const params = new URLSearchParams(url.split('?')[1])
    expect(params.get('courseId')).toBe('INF')
    expect(params.get('studentClass')).toBe('1A')
    expect(params.get('de')).toBe('2026-11-01')
    expect(params.get('ate')).toBe('2026-11-30')
    expect(params.get('minFaltas')).toBe('3')
    expect(params.get('groupId')).toBe('grp_1')
    expect(screen.getByText(/grupo Equipe Azul/)).toBeTruthy()
  })

  it('no celular, o cartão de cada aluno mostra primeiro as faltas, quando foi avisado, o responsável e o telefone; turma e matrícula em "Ver tudo"', async () => {
    mocks.workspace = { courseId: 'INF', className: '1A' }
    renderPage('/relatorios?r=responsaveis-a-avisar')
    const cards = await screen.findByRole('list', { name: 'Linhas do relatório' })
    const first = within(cards).getAllByRole('listitem')[0]
    expect(within(first).getByText('Ana Souza')).toBeTruthy()
    expect(within(first).getAllByRole('term').map((dt) => dt.textContent)).toEqual(['Faltas no período', 'Avisado das faltas em', 'Responsável', 'Telefone do responsável'])
    expect(within(first).getAllByRole('definition').map((dd) => dd.textContent)).toEqual(['3', '—', 'Maria Souza (Mãe)', '(11) 98888-1100'])
    await userEvent.setup().click(within(first).getByRole('button', { name: 'Ver tudo' }))
    expect(within(first).getAllByRole('term').map((dt) => dt.textContent).slice(4)).toEqual(['Turma', 'Matrícula'])
  })

  it('sem turma na tabela, o comunicado pede a turma', async () => {
    mocks.workspace = { courseId: 'INF', className: '' }
    renderPage('/relatorios?r=responsaveis-a-avisar')
    await screen.findByRole('table')
    expect(screen.getByText(/Para imprimir o comunicado aos responsáveis/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Comunicado aos responsáveis' })).toBe(null)
  })
})
