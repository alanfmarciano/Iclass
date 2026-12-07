import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import ChamadaPage from './ChamadaPage'
import { resetChamadaDiarioState } from './ChamadaDiario'
import { PreferencesProvider } from '../../context/PreferencesProvider'

// A tela tem o "?" da Ajuda (um link), que só existe dentro do roteador, como no app.
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>)

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), info: vi.fn(), auth: undefined }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post }, currentAccountEmail: () => 'prof@x.local' }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: mocks.info }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({
  useAdminWorkspace: () => ({ courseId: 'curso1', courseName: 'Curso', className: '1DES' }),
}))

const aulas = [
  { ordem: 1, disciplinaId: 'FECOP', inicio: '08:00' },
  { ordem: 2, disciplinaId: 'FECOP', inicio: '08:50' },
]

function aluno(email, extra = {}) {
  return {
    email, name: email.split('@')[0], nomeSocial: '', matricula: '', origin: '', acessoAutomatico: null,
    salvo: false, concluida: false, justificativa: null, observacao: '', frequencia: 100, faltasAcumuladas: 0, emRisco: false,
    aulas: aulas.map((a) => ({ ...a, status: 'presente', hora: '' })),
    ...extra,
  }
}

// A Chamada guarda o grupo escolhido no endereço (?grupo=, P5-S5): renderiza num roteador
// com o endereço pedido (o render acima já põe um roteador sem endereço).
function renderPage(entry = '/chamada') {
  return rtlRender(<MemoryRouter initialEntries={[entry]}><ChamadaPage /></MemoryRouter>)
}

function rosterWith(rows) {
  return { studentClass: '1DES', courseId: 'curso1', date: '2026-10-19', weekday: 1, toleranciaMin: 10, limiarRiscoPct: 75, disciplinas: [], aulas, roster: rows }
}

beforeEach(() => {
  mocks.post.mockResolvedValue({ success: true })
})

afterEach(() => {
  cleanup()
  resetChamadaDiarioState()
  vi.clearAllMocks()
  mocks.auth = undefined
})

describe('Chamada com presença automática', () => {
  it('[UC-PRESENCA-003] só registros automáticos não aparecem como "Rascunho salvo": a tela pede para conferir e concluir', async () => {
    const automatico = aluno('diego@x.local', {
      origin: 'login', salvo: true,
      acessoAutomatico: { hora: '08:40', ip: '10.0.0.5', via: 'login' },
      aulas: [{ ...aulas[0], status: 'falta', hora: '08:40' }, { ...aulas[1], status: 'presente', hora: '' }],
    })
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([automatico, aluno('ana@x.local')]) : {}))
    renderPage()
    expect(await screen.findByText('Só presença automática: confira e conclua')).toBeInTheDocument()
    expect(screen.queryByText('Rascunho salvo')).not.toBeInTheDocument()
    expect(screen.getByText(/Automática · acesso às 08:40 · IP 10\.0\.0\.5/)).toBeInTheDocument()
  })

  it('[UC-PRESENCA-003] com lançamento do professor a tela continua dizendo "Rascunho salvo"', async () => {
    const chamada = aluno('ana@x.local', { origin: 'chamada', salvo: true })
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([chamada]) : {}))
    renderPage()
    expect(await screen.findByText('Rascunho salvo')).toBeInTheDocument()
  })
})

describe('Chamada com presença em versões (H7b)', () => {
  it('[UC-PRESENCA-004] depois que a chamada substitui a presença automática, a tela ainda mostra a hora do acesso', async () => {
    const chamada = aluno('diego@x.local', {
      origin: 'chamada', salvo: true,
      acessoAutomatico: { hora: '07:58', ip: '10.0.0.7', via: 'sessão aberta' },
    })
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([chamada]) : {}))
    renderPage()
    expect(await screen.findByText('Entrou no sistema às 07:58')).toBeInTheDocument()
    expect(screen.queryByText(/^Automática/)).not.toBeInTheDocument()
  })

  it('[UC-PRESENCA-004] aluno com cadastro encerrado que aparece na data mostra a situação', async () => {
    const encerrado = aluno('carla@x.local', { origin: 'chamada', salvo: true, encerrado: true, situacao: 'Transferido' })
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([encerrado, aluno('ana@x.local')]) : {}))
    renderPage()
    expect(await screen.findByText('Transferido')).toBeInTheDocument()
    expect(screen.getAllByText('Transferido')).toHaveLength(1)
  })
})

describe('Chamada em dia não letivo', () => {
  const feriado = { id: 'nl_1', nome: 'Proclamação da República', tipo: 'feriado', tipoRotulo: 'Feriado', inicio: '2026-11-15', fim: '2026-11-15', escopo: 'instituicao' }

  it('[UC-PRESENCA-005] feriado: a tela diz que não há aula (não "sem grade") e "mesmo assim" pede a grade de novo', async () => {
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => {
      if (!url.startsWith('/api/admin/attendance/roster')) return {}
      const forcado = url.includes('mesmoAssim=1')
      return { ...rosterWith([aluno('ana@x.local')]), aulas: forcado ? aulas : [], aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: forcado }
    })
    renderPage()
    expect(await screen.findByText('Não há aula neste dia: Proclamação da República')).toBeInTheDocument()
    // Antes a tela dizia que a turma não tinha grade para o dia da semana.
    expect(screen.queryByText('Sem aulas neste dia')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Concluir chamada' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Fazer a chamada mesmo assim' }))
    expect(await screen.findByText(/chamada lançada mesmo assim, que conta na frequência/)).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('mesmoAssim=1'))
    expect(screen.getByRole('button', { name: 'Concluir chamada' })).toBeInTheDocument()
  })

  it('[UC-PRESENCA-005] voltar ao feriado com a chamada de reposição salva mostra a chamada, não a tela de dia sem aula', async () => {
    // O servidor entra sozinho no "mesmo assim" quando já há chamada naquela data.
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local', { salvo: true, concluida: true, origin: 'chamada' })]), aulas, aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: true, chamadaNoDia: true }
      : {}))
    renderPage()
    expect(await screen.findByText(/chamada lançada mesmo assim, que conta na frequência/)).toBeInTheDocument()
    expect(screen.queryByText('Não há aula neste dia: Proclamação da República')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Concluir chamada' })).toBeInTheDocument()
    // O roster não pediu o "mesmo assim" (o servidor entrou nele sozinho); o conteúdo das
    // aulas, sim, segue a chamada da reposição.
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/attendance\/roster\?.*mesmoAssim=1/))
  })

  it('[UC-PRESENCA-005] "Tentar novamente" depois de um erro não pede a grade "mesmo assim" sem o professor escolher', async () => {
    const user = userEvent.setup()
    let falhar = true
    mocks.get.mockImplementation(async (url) => {
      if (!url.startsWith('/api/admin/attendance/roster')) return {}
      if (falhar) { falhar = false; throw new Error('Servidor fora do ar') }
      return { ...rosterWith([aluno('ana@x.local')]), aulas: url.includes('mesmoAssim=1') ? aulas : [], aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: url.includes('mesmoAssim=1') }
    })
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Tentar novamente' }))
    expect(await screen.findByText('Não há aula neste dia: Proclamação da República')).toBeInTheDocument()
    const rosterCalls = mocks.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/admin/attendance/roster'))
    expect(rosterCalls.length).toBeGreaterThanOrEqual(2)
    rosterCalls.forEach((url) => expect(url).not.toContain('mesmoAssim=1'))
  })

  it('[UC-DIARIO-003] feriado: Exportar CSV (por período) aparece mesmo sem aula; no "mesmo assim" o conteúdo das aulas pede a grade da reposição', async () => {
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => {
      if (!url.startsWith('/api/admin/attendance/roster')) return {}
      const forcado = url.includes('mesmoAssim=1')
      return { ...rosterWith([aluno('ana@x.local')]), aulas: forcado ? aulas : [], aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: forcado }
    })
    render(<ChamadaPage />)
    expect(await screen.findByText('Não há aula neste dia: Proclamação da República')).toBeInTheDocument()
    // Antes o botão só aparecia em dia com grade: num sábado ou feriado não dava para exportar o mês.
    expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument()
    // No dia sem aula o bloco só lê o conteúdo já gravado (sem a grade da reposição).
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/attendance\/diary\?.*mesmoAssim=1/))
    await user.click(screen.getByRole('button', { name: 'Fazer a chamada mesmo assim' }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/attendance\/diary\?.*&mesmoAssim=1$/)))
  })

  it('[UC-PRESENCA-005] dia não letivo sem grade no dia da semana não oferece "mesmo assim"', async () => {
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local')]), aulas: [], aulasGrade: [], naoLetivo: feriado, foraDoPeriodo: false }
      : {}))
    renderPage()
    expect(await screen.findByText('Não há aula neste dia: Proclamação da República')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Fazer a chamada mesmo assim' })).not.toBeInTheDocument()
  })
})

describe('Chamada em dia sem aula: faixa (B7)', () => {
  it('[UC-PRESENCA-005] recesso: a faixa diz o tipo e o intervalo, e o botão ocupa a largura toda no celular', async () => {
    const recesso = { id: 'nl_2', nome: 'Recesso de julho', tipo: 'recesso', tipoRotulo: 'Recesso', inicio: '2027-07-12', fim: '2027-07-23', escopo: 'instituicao' }
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local')]), aulas: [], aulasGrade: aulas, naoLetivo: recesso, foraDoPeriodo: false }
      : {}))
    renderPage()
    const faixa = (await screen.findByText('Não há aula neste dia: Recesso de julho')).closest('[role="status"]')
    expect(faixa).toHaveTextContent('Recesso, de 12/07/2027 a 23/07/2027.')
    expect(screen.getByRole('button', { name: 'Fazer a chamada mesmo assim' }).className).toMatch(/\bw-full\b/)
  })

  it('[UC-PRESENCA-005] fora do período letivo: a faixa diz o nome e as datas do período', async () => {
    // Antes dizia só "Fora do período letivo da turma", sem dizer qual.
    const periodo = { id: 'per_1', nome: '2027 · 1º semestre', inicio: '2027-02-01', fim: '2027-06-30' }
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local')]), aulas: [], aulasGrade: aulas, naoLetivo: null, foraDoPeriodo: true, periodoLetivo: periodo }
      : {}))
    renderPage()
    const faixa = (await screen.findByText('Fora do período letivo da turma')).closest('[role="status"]')
    expect(faixa).toHaveTextContent('Fora do período letivo 2027 · 1º semestre (de 01/02/2027 a 30/06/2027).')
  })
})

describe('Chamada da Coordenação (só consulta)', () => {
  const coordenacao = {
    role: 'admin', accountRole: 'coordenacao', readOnly: true,
    effectivePermissions: ['page.dashboard', 'page.results', 'page.classes', 'page.students', 'page.forum', 'page.assignments', 'reports.view'],
  }

  it('[UC-PAPEIS-004] mostra a chamada como foi salva, sem concluir, marcar todos nem salvar sozinha (403)', async () => {
    mocks.auth = coordenacao
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([aluno('ana@x.local', { origin: 'chamada', salvo: true })]) : {}))
    renderPage()
    expect(await screen.findByText('Sua conta é só de consulta: a chamada aparece como foi salva, sem alterar.')).toBeInTheDocument()
    // Antes: "Concluir chamada" e "Todos presente" apareciam e o POST de /attendance/bulk dava 403.
    expect(screen.queryByRole('button', { name: 'Concluir chamada' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Todos presente' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument()
    const lista = screen.getByRole('group', { name: 'Chamada (só consulta)' })
    expect(lista).toBeDisabled()
    // Tecla de atalho (F = falta) não muda nada.
    fireEvent.keyDown(document.body, { key: 'f' })
    await user.click(lista)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('[UC-PAPEIS-004] em dia sem aula não oferece "Fazer a chamada mesmo assim"', async () => {
    mocks.auth = coordenacao
    const feriado = { id: 'nl_1', nome: 'Proclamação da República', tipo: 'feriado', tipoRotulo: 'Feriado', inicio: '2026-11-15', fim: '2026-11-15', escopo: 'instituicao' }
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local')]), aulas: [], aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: false }
      : {}))
    renderPage()
    expect(await screen.findByText('Não há aula neste dia: Proclamação da República')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Fazer a chamada mesmo assim' })).not.toBeInTheDocument()
  })

  it('[UC-PAPEIS-004] dia sem chamada salva: avisa que as marcações são o padrão da tela, não um registro', async () => {
    mocks.auth = coordenacao
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([aluno('ana@x.local')]) : {}))
    renderPage()
    expect(await screen.findByText('Sua conta é só de consulta. A chamada deste dia ainda não foi salva: as marcações abaixo são o padrão da tela, não um registro.')).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
  })
})

describe('Ajuda da Chamada (A22)', () => {
  it('[UC-AJUDA-002] o "?" ao lado do título leva ao tema Chamada da Ajuda', async () => {
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([aluno('ana@x.local')]) : {}))
    render(<ChamadaPage />)
    const link = await screen.findByRole('link', { name: 'Ajuda sobre esta tela' })
    expect(link).toHaveAttribute('href', '/ajuda#chamada')
  })
})

describe('Exportar a presença e o conteúdo das aulas (B11, FUN-09)', () => {
  const diario = {
    courseId: 'curso1', studentClass: '1DES', date: '2026-11-10', versao: null, encerrada: false,
    aulas: aulas.map((a) => ({ ...a, disciplinaNome: 'Fundamentos', naGrade: true, conteudo: '', atividade: '', observacao: '' })),
  }
  function routes(url) {
    if (url.startsWith('/api/settings/public')) return { today: '2026-11-10' }
    if (url.startsWith('/api/admin/attendance/roster')) return rosterWith([aluno('ana@x.local')])
    if (url.startsWith('/api/admin/attendance/diary')) return { success: true, diario, limites: { conteudoMax: 2000, atividadeMax: 1000 } }
    if (url.startsWith('/api/admin/attendance/export')) return 'Data;Aluno\n'
    return {}
  }

  it('[UC-DIARIO-003] Exportar CSV pede o período (padrão: o mês da data) e manda from, to e courseId', async () => {
    const user = userEvent.setup()
    const created = vi.fn(() => 'blob:presenca')
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = created
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      mocks.get.mockImplementation(async (url) => routes(url))
      render(<ChamadaPage />)
      await screen.findByText('ana')
      await waitFor(() => expect(screen.getByLabelText('Data')).toHaveValue('2026-11-10'))
      await user.click(screen.getByRole('button', { name: 'Exportar CSV' }))
      expect(await screen.findByRole('dialog')).toHaveTextContent('Exportar a presença')
      expect(screen.getByLabelText('De')).toHaveValue('2026-11-01')
      expect(screen.getByLabelText('Até')).toHaveValue('2026-11-30')
      fireEvent.change(screen.getByLabelText('De'), { target: { value: '2026-11-03' } })
      await user.click(screen.getByRole('button', { name: 'Baixar CSV' }))
      await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/export?'), { raw: true }))
      const url = mocks.get.mock.calls.map(([u]) => u).find((u) => u.startsWith('/api/admin/attendance/export'))
      const params = new URL(url, 'http://x').searchParams
      // Antes: só studentClass (todas as datas, e a turma de mesmo nome de outro curso junto).
      expect(Object.fromEntries(params)).toEqual({ studentClass: '1DES', courseId: 'curso1', from: '2026-11-03', to: '2026-11-30' })
      expect(created).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    } finally {
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
      click.mockRestore()
    }
  })

  it('[UC-DIARIO-003] período ao contrário: o diálogo avisa e não baixa', async () => {
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => routes(url))
    render(<ChamadaPage />)
    await screen.findByText('ana')
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    fireEvent.change(await screen.findByLabelText('De'), { target: { value: '2026-12-01' } })
    await user.click(screen.getByRole('button', { name: 'Baixar CSV' }))
    expect(await screen.findByText('O início do período é depois do fim.')).toBeInTheDocument()
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/export'), expect.anything())
  })

  it('[UC-DIARIO-001] o bloco "Conteúdo das aulas" aparece abaixo da lista, com um cartão por aula', async () => {
    mocks.get.mockImplementation(async (url) => routes(url))
    render(<ChamadaPage />)
    expect(await screen.findByRole('heading', { name: 'Conteúdo das aulas' })).toBeInTheDocument()
    expect(screen.getAllByLabelText('Conteúdo ministrado')).toHaveLength(2)
    expect(mocks.get).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/attendance\/diary\?courseId=curso1&studentClass=1DES&date=/))
  })

  // Na Chamada inteira (não só no bloco sozinho): ao trocar de data, a tela ainda tem o
  // roster da data anterior por uma renderização. Antes, o bloco montava ali com a data
  // nova, desmontava no "carregando" e montava de novo: a primeira montagem (já fora da
  // tela) pegava o texto que não tinha sido salvo, e ele sumia sem aviso; e a sessão
  // largada fazia o navegador perguntar "Sair do site?" para sempre.
  describe('trocar de data com o conteúdo por salvar', () => {
    const vazio = (date) => ({ ...diario, date, aulas: diario.aulas.map((a) => ({ ...a })) })
    function rotasComData() {
      mocks.get.mockImplementation(async (url) => {
        if (url.startsWith('/api/admin/attendance/diary')) {
          const date = new URL(url, 'http://x').searchParams.get('date')
          return { success: true, diario: vazio(date), limites: { conteudoMax: 2000, atividadeMax: 1000 } }
        }
        return routes(url)
      })
    }
    const diaryGets = (date) => mocks.get.mock.calls.map(([u]) => u).filter((u) => u.startsWith('/api/admin/attendance/diary') && u.includes(`date=${date}`))
    function beforeUnloadBlocked() {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    async function abrirEscrever(texto) {
      render(<ChamadaPage />)
      await waitFor(() => expect(screen.getByLabelText('Data')).toHaveValue('2026-11-10'))
      const campo = (await screen.findAllByLabelText('Conteúdo ministrado'))[0]
      fireEvent.change(campo, { target: { value: texto } })
    }
    async function trocarData(date) {
      fireEvent.change(screen.getByLabelText('Data'), { target: { value: date } })
      await waitFor(() => expect(screen.getAllByLabelText('Conteúdo ministrado')[0]).toHaveValue(''))
      await waitFor(() => expect(diaryGets(date).length).toBeGreaterThan(0))
    }

    it('[UC-DIARIO-001] sem rede: o texto que não foi salvo volta, com o aviso e "Tentar salvar de novo", e só um pedido do diário por troca de data', async () => {
      rotasComData()
      mocks.post.mockRejectedValue(Object.assign(new Error('Sem conexão com o servidor.'), { status: 0 }))
      await abrirEscrever('Sem rede')
      await trocarData('2026-11-11')
      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
      fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-11-10' } })
      expect(await screen.findByText(/O texto que você escreveu neste dia não foi salvo quando você saiu dele/)).toBeInTheDocument()
      expect(screen.getAllByLabelText('Conteúdo ministrado')[0]).toHaveValue('Sem rede')
      expect(screen.getByText(/Não salvo: Sem conexão com o servidor\./)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Tentar salvar de novo' })).toBeInTheDocument()
      // Antes saíam dois GET do diário a cada troca (o bloco montava com o roster velho).
      expect(diaryGets('2026-11-11')).toHaveLength(1)
      expect(diaryGets('2026-11-10')).toHaveLength(2)
      // O texto está na tela, por salvar: fechar a aba pergunta.
      expect(beforeUnloadBlocked()).toBe(true)
      // Gravou: nada mais por salvar, e fechar a aba não pergunta.
      mocks.post.mockReset()
      mocks.post.mockResolvedValue({ success: true, changed: true, diario: { ...vazio('2026-11-10'), versao: 1 } })
      fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar de novo' }))
      expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
      expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ date: '2026-11-10', aulas: [{ ordem: 1, conteudo: 'Sem rede', atividade: '' }] }))
      expect(beforeUnloadBlocked()).toBe(false)
    })

    it('[UC-DIARIO-001] outra pessoa gravou antes (409) depois de sair: na volta o texto vem com a pergunta; ver a versão salva não deixa aviso falso ao fechar a aba', async () => {
      rotasComData()
      const atual = { ...vazio('2026-11-10'), versao: 3, atualizadoPor: 'outra@x.local', aulas: diario.aulas.map((a) => ({ ...a, conteudo: a.ordem === 1 ? 'Texto da outra' : '' })) }
      mocks.post.mockRejectedValue(Object.assign(new Error('O diário deste dia foi alterado em outra aba ou por outra pessoa.'), { status: 409, data: { code: 'diary_changed', atual } }))
      await abrirEscrever('Meu texto')
      await trocarData('2026-11-11')
      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
      // O servidor agora tem a versão da outra pessoa.
      mocks.get.mockImplementation(async (url) => {
        if (url.startsWith('/api/admin/attendance/diary') && url.includes('date=2026-11-10')) return { success: true, diario: atual, limites: { conteudoMax: 2000, atividadeMax: 1000 } }
        if (url.startsWith('/api/admin/attendance/diary')) {
          const date = new URL(url, 'http://x').searchParams.get('date')
          return { success: true, diario: vazio(date), limites: { conteudoMax: 2000, atividadeMax: 1000 } }
        }
        return routes(url)
      })
      fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-11-10' } })
      expect(await screen.findByText(/O conteúdo deste dia foi alterado em outra aba ou por outra pessoa/)).toBeInTheDocument()
      expect(screen.getAllByLabelText('Conteúdo ministrado')[0]).toHaveValue('Meu texto')
      fireEvent.click(screen.getByRole('button', { name: 'Ver a versão salva' }))
      await waitFor(() => expect(screen.getAllByLabelText('Conteúdo ministrado')[0]).toHaveValue('Texto da outra'))
      // Antes, a sessão largada da primeira montagem ficava "por salvar" até fechar a aba.
      expect(beforeUnloadBlocked()).toBe(false)
    })

    // Rodada de pendências do B11 (lost.cjs do revisor): antes, com o POST falhando, trocar
    // de data ou sair da Chamada e recarregar a aba não perguntava nada e o texto sumia.
    it('[UC-DIARIO-001] sem rede: trocar de data e recarregar pergunta; a outra data lista o dia sem salvar; sair da Chamada continua perguntando', async () => {
      rotasComData()
      mocks.post.mockRejectedValue(Object.assign(new Error('Sem conexão com o servidor.'), { status: 0 }))
      await abrirEscrever('Texto que vai sumir')
      await trocarData('2026-11-11')
      await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
      expect(await screen.findByText(/O conteúdo das aulas de 10\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Tentar salvar agora' })).toBeInTheDocument()
      expect(beforeUnloadBlocked()).toBe(true)
      // Sair da Chamada (a página sai da tela): o aviso do navegador continua.
      cleanup()
      expect(beforeUnloadBlocked()).toBe(true)
      // Voltar à Chamada e ao dia: o texto volta, e salvo, nada mais pergunta.
      mocks.post.mockReset()
      mocks.post.mockResolvedValue({ success: true, changed: true, diario: { ...vazio('2026-11-10'), versao: 1 } })
      render(<ChamadaPage />)
      await waitFor(() => expect(screen.getAllByLabelText('Conteúdo ministrado')[0]).toHaveValue('Texto que vai sumir'))
      fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar de novo' }))
      expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
      expect(beforeUnloadBlocked()).toBe(false)
    })
  })

  it('[UC-DIARIO-001] a data escolhida antes de chegar o "hoje" da escola não volta para hoje (o conteúdo não vai para o dia errado)', async () => {
    let releaseToday
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/settings/public')) return new Promise((resolve) => { releaseToday = () => resolve({ today: '2026-11-10' }) })
      return routes(url)
    })
    render(<ChamadaPage />)
    await waitFor(() => expect(releaseToday).toBeTypeOf('function'))
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-07-13' } })
    releaseToday()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/roster?studentClass=1DES&courseId=curso1&date=2026-07-13')))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByLabelText('Data')).toHaveValue('2026-07-13')
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/diary?courseId=curso1&studentClass=1DES&date=2026-07-13')))
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/diary?courseId=curso1&studentClass=1DES&date=2026-11-10'))
  })

  it('[UC-DIARIO-001] turma sem alunos: o aviso "Turma sem alunos" e, abaixo, o conteúdo das aulas do dia, que grava', async () => {
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? rosterWith([]) : routes(url)))
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: { ...diario, versao: 1 } })
    render(<ChamadaPage />)
    expect(await screen.findByText('Turma sem alunos')).toBeInTheDocument()
    // Antes, o ramo "Turma sem alunos" vinha antes e o bloco não aparecia.
    const campos = await screen.findAllByLabelText('Conteúdo ministrado')
    expect(campos).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Concluir chamada' })).not.toBeInTheDocument()
    fireEvent.change(campos[0], { target: { value: 'Apresentação do curso' } })
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ aulas: [{ ordem: 1, conteudo: 'Apresentação do curso', atividade: '' }] })), { timeout: 4000 })
  })

  it('[UC-DIARIO-001] feriado cadastrado depois do conteúdo: o conteúdo gravado aparece abaixo do aviso, fora da grade, e pode ser corrigido', async () => {
    const feriado = { id: 'nl_9', nome: 'Feriado municipal', tipo: 'feriado', tipoRotulo: 'Feriado', inicio: '2026-11-10', fim: '2026-11-10', escopo: 'turma' }
    const gravado = { ...diario, versao: 2, naoLetivo: feriado, aulas: [{ ...diario.aulas[0], naGrade: false, conteudo: 'Antes do feriado' }] }
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return { ...rosterWith([aluno('ana@x.local')]), aulas: [], aulasGrade: aulas, naoLetivo: feriado, foraDoPeriodo: false, mesmoAssim: false }
      if (url.startsWith('/api/admin/attendance/diary')) return { success: true, diario: gravado, limites: { conteudoMax: 2000, atividadeMax: 1000 } }
      return routes(url)
    })
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: { ...gravado, versao: 3 } })
    render(<ChamadaPage />)
    expect(await screen.findByText('Não há aula neste dia: Feriado municipal')).toBeInTheDocument()
    // Antes, só o cartão "Não há aula": o conteúdo gravado não aparecia na Chamada.
    const campo = await screen.findByLabelText('Conteúdo ministrado')
    expect(campo).toHaveValue('Antes do feriado')
    expect(screen.getByText('fora da grade deste dia')).toBeInTheDocument()
    // O pedido do dia sem aula não pede a grade da reposição.
    expect(mocks.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/api\/admin\/attendance\/diary\?.*mesmoAssim=1/))
    fireEvent.change(campo, { target: { value: 'Antes do feriado (corrigido)' } })
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ versao: 2, aulas: [{ ordem: 1, conteudo: 'Antes do feriado (corrigido)', atividade: '' }] })), { timeout: 4000 })
    expect(mocks.post.mock.calls[0][1]).not.toHaveProperty('mesmoAssim')
  })
})


describe('Diário de classe do mês (B12, FUN-09)', () => {
  const mes = {
    success: true,
    diario: {
      courseId: 'curso1', studentClass: '1DES', curso: { id: 'curso1', nome: 'Curso' }, turma: { nome: '1DES', periodo: '' },
      mes: '2026-11', de: '2026-11-01', ate: '2026-11-30', hoje: null, periodoLetivo: null, professores: ['Marta'],
      totais: { previstas: 4, previstasAteHoje: null, dadas: 1, alunos: 1 },
      disciplinas: [{
        id: 'PROG', nome: 'Programação', professor: '', cargaHoraria: null, noCurso: true, previstas: 4, previstasAteHoje: null, dadas: 1,
        aulas: [{ date: '2026-11-03', ordem: 2, inicio: '08:20', chamada: true, reposicao: false }],
        alunos: [{ nome: 'Ana', matricula: '', situacao: 'Ativo', marcas: { '2026-11-03#2': 'P' }, presencas: 1, faltas: 0, justificadas: 0, frequencia: 100 }],
        conteudos: [{ date: '2026-11-03', ordem: 2, conteudo: 'Laços de repetição', atividade: '', chamada: true, reposicao: false }],
      }],
      avisos: [],
    },
    identidade: { displayName: 'Rede Técnica', institution: { tradeName: 'Escola Modelo' } },
    fuso: 'America/Sao_Paulo',
  }
  const disciplinas = [{ id: 'RED', nome: 'Redes' }, { id: 'PROG', nome: 'Programação' }]
  function routes(url, monthResult = () => mes) {
    if (url.startsWith('/api/settings/public')) return { today: '2026-11-10' }
    if (url.startsWith('/api/admin/attendance/roster')) return { ...rosterWith([aluno('ana@x.local')]), disciplinas }
    if (url.startsWith('/api/admin/attendance/diary/month')) return monthResult()
    if (url.startsWith('/api/admin/attendance/diary')) return { success: true, diario: { courseId: 'curso1', studentClass: '1DES', date: '2026-11-10', versao: null, aulas: [] }, limites: {} }
    return {}
  }
  function fakeWindow() {
    const written = []
    return {
      written,
      closed: false,
      document: { readyState: 'complete', open: vi.fn(), write: vi.fn((markup) => written.push(markup)), close: vi.fn() },
      addEventListener: vi.fn(),
      focus: vi.fn(),
      print: vi.fn(),
      close: vi.fn(function close() { this.closed = true }),
    }
  }

  it('[UC-DIARIO-002] "Diário do mês" pede o mês (padrão: o da data) e a disciplina, busca o mês e abre o documento para imprimir', async () => {
    const user = userEvent.setup()
    const win = fakeWindow()
    const open = vi.spyOn(window, 'open').mockReturnValue(win)
    try {
      mocks.get.mockImplementation(async (url) => routes(url))
      render(<ChamadaPage />)
      await screen.findByText('ana')
      await waitFor(() => expect(screen.getByLabelText('Data')).toHaveValue('2026-11-10'))
      await user.click(screen.getByRole('button', { name: 'Diário do mês' }))
      expect(await screen.findByRole('dialog')).toHaveTextContent('Diário de classe do mês')
      expect(screen.getByLabelText('Mês')).toHaveValue('2026-11')
      const select = screen.getByLabelText('Disciplina')
      expect([...select.options].map((option) => option.textContent)).toEqual(['Todas (cada disciplina em folha separada)', 'Redes', 'Programação'])
      await user.selectOptions(select, 'PROG')
      await user.click(screen.getByRole('button', { name: 'Abrir para imprimir' }))
      await waitFor(() => expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('/api/admin/attendance/diary/month?')))
      const url = mocks.get.mock.calls.map(([u]) => u).find((u) => u.startsWith('/api/admin/attendance/diary/month'))
      expect(Object.fromEntries(new URL(url, 'http://x').searchParams)).toEqual({ courseId: 'curso1', studentClass: '1DES', month: '2026-11', disciplinaId: 'PROG' })
      // A janela abre no clique (antes da resposta) e recebe o documento pronto.
      expect(open).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(win.written.some((markup) => markup.includes('Diário de classe') && markup.includes('Laços de repetição'))).toBe(true))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    } finally {
      open.mockRestore()
    }
  })

  it('[UC-DIARIO-002] erro do servidor: o diálogo mostra a mensagem e a janela de impressão fecha', async () => {
    const user = userEvent.setup()
    const win = fakeWindow()
    const open = vi.spyOn(window, 'open').mockReturnValue(win)
    try {
      mocks.get.mockImplementation(async (url) => routes(url, () => { throw new Error('Mês inválido. Informe o mês no formato AAAA-MM.') }))
      render(<ChamadaPage />)
      await screen.findByText('ana')
      await user.click(screen.getByRole('button', { name: 'Diário do mês' }))
      await user.click(await screen.findByRole('button', { name: 'Abrir para imprimir' }))
      expect(await screen.findByText('Mês inválido. Informe o mês no formato AAAA-MM.')).toBeInTheDocument()
      expect(win.close).toHaveBeenCalled()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    } finally {
      open.mockRestore()
    }
  })

  it('[UC-DIARIO-002] pop-up bloqueado: avisa para liberar pop-ups; sem mês, o botão fica travado', async () => {
    const user = userEvent.setup()
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    try {
      mocks.get.mockImplementation(async (url) => routes(url))
      render(<ChamadaPage />)
      await screen.findByText('ana')
      await user.click(screen.getByRole('button', { name: 'Diário do mês' }))
      await user.click(await screen.findByRole('button', { name: 'Abrir para imprimir' }))
      expect(await screen.findByText(/O navegador bloqueou a janela de impressão/)).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('Mês'), { target: { value: '' } })
      expect(screen.getByRole('button', { name: 'Abrir para imprimir' })).toBeDisabled()
    } finally {
      open.mockRestore()
    }
  })
})

describe('Avisar o responsável depois de concluir (B19, FUN-11)', () => {
  it('[UC-RESPONSAVEL-001] concluir a chamada com 2 faltas mostra a faixa "Neste dia faltaram 2 alunos" e abre a lista', async () => {
    let concluded = false
    const faltou = (email) => aluno(email, { aulas: aulas.map((a) => ({ ...a, status: 'falta', hora: '' })) })
    const rows = () => [faltou('ana@x.local'), faltou('bruno@x.local'), aluno('caio@x.local')].map((row) => ({ ...row, salvo: concluded, concluida: concluded, origin: concluded ? 'chamada' : '' }))
    const avisos = [
      { aluno: { email: 'ana@x.local', nomeExibido: 'ana', maiorDeIdade: false }, turma: { courseId: 'curso1', studentClass: '1DES' }, responsavel: { nome: 'Mãe da Ana', temContato: true }, faltas: [{ data: '2026-10-19', aulas: [{ ordem: 1 }, { ordem: 2 }] }], texto: 'Olá.', links: {}, avisos: [], periodo: { de: '2026-10-19', ate: '2026-10-19' } },
      { aluno: { email: 'bruno@x.local', nomeExibido: 'bruno', maiorDeIdade: false }, turma: { courseId: 'curso1', studentClass: '1DES' }, responsavel: { nome: '', temContato: false }, faltas: [{ data: '2026-10-19', aulas: [{ ordem: 1 }, { ordem: 2 }] }], texto: 'Olá.', links: {}, avisos: ['sem_contato'], periodo: { de: '2026-10-19', ate: '2026-10-19' } },
    ]
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return rosterWith(rows())
      if (url.startsWith('/api/admin/guardian-notices/class')) return { success: true, avisos }
      return {}
    })
    mocks.post.mockImplementation(async (url) => { if (url === '/api/admin/attendance/bulk') concluded = true; return { success: true, saved: 3 } })
    render(<ChamadaPage />)
    await screen.findAllByRole('radiogroup')
    expect(screen.queryByText(/Neste dia faltaram/)).not.toBeInTheDocument()
    expect(mocks.get.mock.calls.some(([url]) => url.startsWith('/api/admin/guardian-notices'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Concluir chamada' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Concluir chamada' }))
    expect(await screen.findByText(/Neste dia faltaram 2 alunos \(2 menores de idade\)\./)).toBeInTheDocument()
    const url = mocks.get.mock.calls.map(([value]) => value).find((value) => value.startsWith('/api/admin/guardian-notices/class'))
    const params = new URLSearchParams(url.split('?')[1])
    expect(params.get('courseId')).toBe('curso1')
    expect(params.get('studentClass')).toBe('1DES')
    expect(params.get('de')).toBe(params.get('ate'))
    expect(params.get('somente')).toBe('faltosos')
    expect(params.get('maiores')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Avisar responsáveis' }))
    expect(await screen.findByText(/Faltou 2 aulas · Mãe da Ana/)).toBeInTheDocument()
    expect(screen.getByText(/Faltou 2 aulas · sem contato do responsável/)).toBeInTheDocument()
  })

  it('[UC-RESPONSAVEL-003] quem já teve o responsável avisado das faltas do dia aparece com "avisado" na lista da Chamada', async () => {
    const faltou = (email) => aluno(email, { aulas: aulas.map((a) => ({ ...a, status: 'falta', hora: '' })) })
    const rows = [faltou('ana@x.local'), faltou('bruno@x.local'), aluno('caio@x.local')].map((row) => ({ ...row, salvo: true, concluida: true, origin: 'chamada' }))
    const avisos = [
      { aluno: { email: 'ana@x.local', nomeExibido: 'ana' }, turma: { courseId: 'curso1', studentClass: '1DES' }, responsavel: { nome: 'Mãe da Ana', temContato: true }, faltas: [{ data: '2026-10-19', aulas: [{ ordem: 1 }] }], texto: 'Olá.', links: {}, avisos: [], periodo: { de: '2026-10-19', ate: '2026-10-19' },
        ultimoContatoNoPeriodo: { id: 'gc_1', canal: 'telefone', canalTexto: 'Telefone', motivo: 'faltas', registradoEm: 1 } },
      { aluno: { email: 'bruno@x.local', nomeExibido: 'bruno' }, turma: { courseId: 'curso1', studentClass: '1DES' }, responsavel: { nome: '', temContato: false }, faltas: [{ data: '2026-10-19', aulas: [{ ordem: 1 }] }], texto: 'Olá.', links: {}, avisos: [], periodo: { de: '2026-10-19', ate: '2026-10-19' }, ultimoContatoNoPeriodo: null },
    ]
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return rosterWith(rows)
      if (url.startsWith('/api/admin/guardian-notices/class')) return { success: true, avisos }
      return {}
    })
    render(<ChamadaPage />)
    expect(await screen.findByText(/1 já avisado\./)).toBeInTheDocument()
    const tags = await screen.findAllByText('avisado')
    expect(tags).toHaveLength(1)
    expect(tags[0].closest('[title]').getAttribute('title')).toBe('Responsável avisado das faltas deste dia por Telefone.')
    const anaRow = tags[0].closest('div.px-3')
    expect(within(anaRow).getByText('ana')).toBeInTheDocument()
  })
})

describe('Comunicado aos responsáveis (B20, FUN-11)', () => {
  it('[UC-RESPONSAVEL-005] "Comunicado aos responsáveis" abre a prévia do mês da data escolhida, só com quem faltou e sem os maiores', async () => {
    const avisos = [
      { aluno: { email: 'ana@x.local', nomeExibido: 'ana', maiorDeIdade: false }, turma: { courseId: 'curso1', studentClass: '1DES' }, responsavel: { nome: 'Mãe da Ana', temContato: true }, motivo: 'faltas', resumo: { faltasNoPeriodo: 3, frequenciaPct: 70 }, texto: 'Olá.', avisos: [], periodo: { de: '2026-10-01', ate: '2026-10-31' } },
    ]
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return rosterWith([aluno('ana@x.local')])
      if (url.startsWith('/api/admin/guardian-notices/class')) return { success: true, avisos, resumo: { maioresForaDaLista: 0 } }
      return {}
    })
    render(<ChamadaPage />)
    await screen.findAllByRole('radiogroup')
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-10-19' } })
    await screen.findAllByRole('radiogroup')
    fireEvent.click(screen.getByRole('button', { name: 'Comunicado aos responsáveis' }))
    const dialog = await screen.findByRole('dialog', { name: 'Comunicado aos responsáveis' })
    expect(await within(dialog).findByText('1 folha')).toBeInTheDocument()
    const url = mocks.get.mock.calls.map(([value]) => value).filter((value) => value.startsWith('/api/admin/guardian-notices/class')).at(-1)
    const params = new URLSearchParams(url.split('?')[1])
    expect(params.get('courseId')).toBe('curso1')
    expect(params.get('studentClass')).toBe('1DES')
    expect(params.get('de')).toBe('2026-10-01')
    expect(params.get('ate')).toBe('2026-10-31')
    expect(params.get('somente')).toBe('faltosos')
    expect(params.get('maiores')).toBe('0')
    expect(within(dialog).getByRole('button', { name: 'Imprimir (1 folha)' })).toBeEnabled()
    // Atalhos de teclado da Chamada ficam parados com o diálogo aberto ('f' não marca falta).
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    fireEvent.keyDown(document.body, { key: 'f' })
    expect(screen.getAllByRole('radio', { name: 'Falta' })[0]).toHaveAttribute('aria-checked', 'false')
  })
})

describe('Chamada por grupo (P5-S5)', () => {
  const grupos = [
    { id: 'grp_a', nome: 'Laboratório A', conjunto: 'Laboratório', quantidade: 1 },
    { id: 'grp_b', nome: 'Laboratório B', conjunto: 'Laboratório', quantidade: 1 },
  ]

  it('[UC-GRUPO-003] o grupo do endereço (?grupo=) filtra a lista, conclui e exporta só ele', async () => {
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return { ...rosterWith([aluno('ana@x.local')]), grupo: { id: 'grp_a', nome: 'Laboratório A', conjunto: 'Laboratório' }, grupos }
      if (url.startsWith('/api/admin/attendance/export')) return 'email;data\n'
      return {}
    })
    mocks.post.mockResolvedValue({ success: true, saved: 1, skipped: 0, groupId: 'grp_a', foraDoGrupo: 0 })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    renderPage('/chamada?grupo=grp_a')
    const seletor = await screen.findByLabelText('Chamada de')
    expect(seletor).toHaveValue('grp_a')
    expect(mocks.get.mock.calls.find(([url]) => url.startsWith('/api/admin/attendance/roster'))[0]).toContain('&groupId=grp_a')
    expect(await screen.findByText(/Presença por aula · Curso · 1DES · Laboratório · Laboratório A/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Concluir chamada' }))
    const confirmar = screen.getAllByRole('button', { name: 'Concluir chamada' }).at(-1)
    await user.click(confirmar)
    const bulk = mocks.post.mock.calls.find(([url]) => url === '/api/admin/attendance/bulk')
    expect(bulk[1]).toMatchObject({ studentClass: '1DES', courseId: 'curso1', groupId: 'grp_a', concluida: true })

    // Exportar abre o diálogo do período (B11); o arquivo leva o período e o grupo.
    await user.click(screen.getByRole('button', { name: 'Exportar CSV' }))
    await user.click(await screen.findByRole('button', { name: 'Baixar CSV' }))
    await vi.waitFor(() => expect(mocks.get.mock.calls.some(([url]) => url.startsWith('/api/admin/attendance/export'))).toBe(true))
    const exportUrl = mocks.get.mock.calls.find(([url]) => url.startsWith('/api/admin/attendance/export'))[0]
    expect(exportUrl).toContain('groupId=grp_a')
    expect(exportUrl).toContain('courseId=curso1')
    expect(exportUrl).toMatch(/from=\d{4}-\d{2}-\d{2}/)
  })

  it('[UC-GRUPO-003] trocar para um grupo pede a lista dele; "Toda a turma" volta à turma inteira', async () => {
    const user = userEvent.setup()
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster')
      ? { ...rosterWith([aluno('ana@x.local'), aluno('bia@x.local')]), grupo: url.includes('groupId=grp_b') ? grupos[1] : null, grupos }
      : {}))
    renderPage()
    const seletor = await screen.findByLabelText('Chamada de')
    expect(seletor).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Laboratório · Laboratório B' })).toBeInTheDocument()
    await user.selectOptions(seletor, 'grp_b')
    await vi.waitFor(() => expect(mocks.get.mock.calls.some(([url]) => url.includes('/attendance/roster') && url.includes('groupId=grp_b'))).toBe(true))
    await user.selectOptions(screen.getByLabelText('Chamada de'), '')
    await vi.waitFor(() => {
      const rosterCalls = mocks.get.mock.calls.filter(([url]) => url.includes('/attendance/roster'))
      expect(rosterCalls.at(-1)[0]).not.toContain('groupId')
    })
  })

  it('[UC-GRUPO-003] link de um grupo arquivado volta para a turma inteira com aviso', async () => {
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster') && url.includes('groupId=')) {
        const error = new Error('Grupo não encontrado nesta turma (ele pode ter sido arquivado).')
        error.status = 404; error.data = { code: 'group_not_found' }
        throw error
      }
      return url.startsWith('/api/admin/attendance/roster') ? { ...rosterWith([aluno('ana@x.local')]), grupo: null, grupos } : {}
    })
    renderPage('/chamada?grupo=grp_velho')
    await vi.waitFor(() => expect(screen.getByLabelText('Chamada de')).toHaveValue(''))
    expect(await screen.findByText('ana')).toBeInTheDocument()
    expect(mocks.info).toHaveBeenCalledWith('Esse grupo não está mais ativo nesta turma: mostrando a turma inteira.')
    expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument()
  })

  it('[UC-GRUPO-003] turma sem grupos não mostra o seletor', async () => {
    mocks.get.mockImplementation(async (url) => (url.startsWith('/api/admin/attendance/roster') ? { ...rosterWith([aluno('ana@x.local')]), grupos: [] } : {}))
    renderPage()
    expect(await screen.findByText('ana')).toBeInTheDocument()
    expect(screen.queryByLabelText('Chamada de')).not.toBeInTheDocument()
  })
})

// Fase 4, C8 (G2-S8; ACS-15, ACS-08, ACS-14, ACS-04, ACS-X4): atalhos só com o foco numa
// linha da lista, chave "Atalhos de teclado" lembrada por conta, anúncio de cada mudança,
// Concluir pelo Modal comum, densidade com SegmentedControl e o aviso de desfazer com
// role=status. O hook sozinho está em chamada/useChamadaTeclado.test.js.
describe('Chamada pelo teclado (C8)', () => {
  const linha = (nome) => screen.getByRole('group', { name: new RegExp(`^${nome}, `) })
  const statusDe = (nome, rotulo) => within(screen.getByRole('radiogroup', { name: `Status de ${nome}` })).getByRole('radio', { name: rotulo })
  const anunciado = () => document.querySelector('[data-anunciador="polite"]')?.textContent || ''
  function rotas(extra = {}) {
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/attendance/roster')) return rosterWith([aluno('ana@x.local'), aluno('bia@x.local')])
      if (url.startsWith('/api/admin/preferences')) return extra.preferencias || {}
      return {}
    })
  }
  const renderComPreferencias = () => rtlRender(<MemoryRouter><PreferencesProvider><ChamadaPage /></PreferencesProvider></MemoryRouter>)

  it('[UC-CHAMADATECLA-104] F com o foco fora da lista (botão, corpo da página) não muda nada; com o foco na linha muda, anuncia "ana: falta." e as setas trocam de aluno', async () => {
    const user = userEvent.setup()
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    // Antes: com o foco no botão (o de tema, no relato), ↓ e F lançavam falta no aluno "selecionado".
    const fora = screen.getByRole('button', { name: 'Exportar CSV' })
    fora.focus()
    await user.keyboard('{ArrowDown}f')
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    fireEvent.keyDown(document.body, { key: 'f' })
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'false')
    expect(statusDe('bia', 'Falta')).toHaveAttribute('aria-checked', 'false')

    // A linha é um grupo com nome e situação, e só a primeira está na ordem do Tab.
    expect(linha('ana')).toHaveAccessibleName('ana, presente')
    expect(linha('ana')).toHaveAttribute('tabindex', '0')
    expect(linha('bia')).toHaveAttribute('tabindex', '-1')
    linha('ana').focus()
    await user.keyboard('f')
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'true')
    expect(linha('ana')).toHaveAccessibleName('ana, falta')
    await waitFor(() => expect(anunciado()).toBe('ana: falta.'))

    await user.keyboard('{ArrowDown}')
    expect(linha('bia')).toHaveFocus()
    await user.keyboard('a2')
    expect(statusDe('bia', 'Atrasado')).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(anunciado()).toBe('bia: atrasado, chegou na 2ª aula.'))
    expect(screen.getByText(/chegou 2ª aula/)).toBeInTheDocument()
    // Aula que não existe no dia: nada muda (antes, 9 gravava a chegada na 9ª aula).
    await user.keyboard('9')
    await waitFor(() => expect(anunciado()).toBe('bia: não há 9ª aula neste dia.'))
    expect(linha('bia')).toHaveAccessibleName('bia, atrasado, chegou na 2ª aula')
    // No campo da hora de chegada, as teclas são do campo.
    const hora = screen.getByLabelText('Hora de chegada')
    hora.focus()
    fireEvent.keyDown(hora, { key: 'f' })
    expect(statusDe('bia', 'Atrasado')).toHaveAttribute('aria-checked', 'true')
    // O clique no status também anuncia.
    await user.click(statusDe('ana', 'Presente'))
    await waitFor(() => expect(anunciado()).toBe('ana: presente.'))
  })

  it('[UC-CHAMADATECLA-105] a chave "Atalhos de teclado" vem ligada com a legenda; desligada, grava a preferência e as teclas deixam de mudar a chamada; a preferência salva vale ao abrir', async () => {
    const user = userEvent.setup()
    rotas()
    renderComPreferencias()
    await screen.findAllByRole('radiogroup')
    const chave = screen.getByRole('switch', { name: 'Atalhos de teclado' })
    expect(chave).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Com um aluno da lista em foco:')).toBeInTheDocument()
    await user.click(chave)
    expect(chave).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Desligados: as teclas não mudam a chamada.')).toBeInTheDocument()
    expect(linha('ana')).not.toHaveAttribute('tabindex')
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/preferences', { 'chamada.atalhos': false }))
    screen.getAllByRole('radio', { name: 'Presente' })[0].focus()
    await user.keyboard('f')
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'false')
    cleanup()

    // Conta com a chave desligada antes: abre desligada.
    mocks.auth = { role: 'admin', email: 'prof@x.local' }
    rotas({ preferencias: { 'chamada.atalhos': false } })
    renderComPreferencias()
    await screen.findAllByRole('radiogroup')
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Atalhos de teclado' })).toHaveAttribute('aria-checked', 'false'))
    expect(linha('ana')).not.toHaveAttribute('tabindex')
  })

  it('[UC-CHAMADATECLA-105] Coordenação (só consulta): sem a chave, sem a legenda e sem linhas no Tab', async () => {
    mocks.auth = { role: 'admin', accountRole: 'coordenacao', readOnly: true, effectivePermissions: ['page.students'] }
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    expect(screen.queryByRole('switch', { name: 'Atalhos de teclado' })).not.toBeInTheDocument()
    expect(screen.queryByText('Com um aluno da lista em foco:')).not.toBeInTheDocument()
    expect(linha('ana')).not.toHaveAttribute('tabindex')
  })

  it('[UC-CHAMADATECLA-106] Concluir abre o Modal comum: no <body>, com o foco dentro, Esc fecha e o foco volta ao botão', async () => {
    const user = userEvent.setup()
    rotas()
    const { container } = renderPage()
    await screen.findAllByRole('radiogroup')
    const botao = screen.getByRole('button', { name: 'Concluir chamada' })
    await user.click(botao)
    const dialogo = await screen.findByRole('dialog', { name: 'Concluir chamada?' })
    // Antes era um diálogo feito à mão dentro da página: o foco ficava no botão atrás dele.
    expect(container.contains(dialogo)).toBe(false)
    await waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true))
    expect(within(dialogo).getByText('Nenhuma pendência. Tudo certo para concluir.')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(botao).toHaveFocus()
    expect(mocks.post).not.toHaveBeenCalledWith('/api/admin/attendance/bulk', expect.objectContaining({ concluida: true }))
  })

  it('[UC-CHAMADATECLA-107] densidade é um grupo de botões com aria-pressed; os filtros dizem qual está escolhido', async () => {
    const user = userEvent.setup()
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    const densidade = screen.getByRole('group', { name: 'Densidade da lista' })
    expect(within(densidade).getByRole('button', { name: 'Confortável' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(densidade).getByRole('button', { name: 'Compacto' }))
    expect(within(densidade).getByRole('button', { name: 'Compacto' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(densidade).getByRole('button', { name: 'Confortável' })).toHaveAttribute('aria-pressed', 'false')
    expect(linha('ana').className).toMatch(/\bpy-1\.5\b/)
    // Os filtros também são um SegmentedControl: um grupo com nome (antes, botões soltos).
    const filtros = screen.getByRole('group', { name: 'Filtro da lista' })
    expect(within(filtros).getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(filtros).getByRole('button', { name: 'Atrasados' }))
    expect(within(filtros).getByRole('button', { name: 'Atrasados' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(filtros).getByRole('button', { name: 'Todos' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('[UC-CHAMADATECLA-107] os botões da aula e o tipo de justificativa dizem qual está escolhido, e o clique na aula é anunciado', async () => {
    const user = userEvent.setup()
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    await user.click(statusDe('bia', 'Atrasado'))
    const chegada = screen.getByRole('group', { name: 'Aula da chegada' })
    expect(within(chegada).getByRole('button', { name: '2ª' })).toHaveAttribute('aria-pressed', 'false')
    await user.click(within(chegada).getByRole('button', { name: '2ª' }))
    expect(within(chegada).getByRole('button', { name: '2ª' })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(anunciado()).toBe('bia: atrasado, chegou na 2ª aula.'))
    // Atrasado que saiu cedo: o botão da saída muda a saída, não a chegada.
    await user.click(within(linha('bia')).getByRole('button', { name: 'Saiu cedo' }))
    await user.click(within(screen.getByRole('group', { name: 'Aula da saída' })).getByRole('button', { name: '2ª' }))
    await waitFor(() => expect(anunciado()).toBe('bia: atrasado, chegou na 2ª aula, saiu antes da 2ª aula.'))
    expect(within(chegada).getByRole('button', { name: '2ª' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(statusDe('ana', 'Justificado'))
    const tipo = screen.getByRole('group', { name: 'Tipo de justificativa' })
    expect(within(tipo).getByRole('button', { name: 'Atestado médico' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(tipo).getByRole('button', { name: 'Declaração' }))
    expect(within(tipo).getByRole('button', { name: 'Declaração' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(tipo).getByRole('button', { name: 'Atestado médico' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('[UC-CHAMADATECLA-108] "Todos presente" mostra o aviso role=status no <body>; Desfazer volta, anuncia e devolve o foco; trocar de data tira o Desfazer', async () => {
    const user = userEvent.setup()
    rotas()
    const { container } = renderPage()
    await screen.findAllByRole('radiogroup')
    await user.click(statusDe('ana', 'Falta'))
    const todos = screen.getByRole('button', { name: 'Todos presente' })
    await user.click(todos)
    await user.click(todos) // de novo com o aviso aberto: o Desfazer continua voltando ao estado de antes
    expect(statusDe('ana', 'Presente')).toHaveAttribute('aria-checked', 'true')
    const aviso = screen.getByText('Todos os alunos foram marcados como presente.').closest('[role="status"]')
    expect(aviso).not.toBeNull()
    expect(container.contains(aviso)).toBe(false)
    await user.click(within(aviso).getByRole('button', { name: 'Desfazer' }))
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText('Todos os alunos foram marcados como presente.')).not.toBeInTheDocument()
    await waitFor(() => expect(anunciado()).toBe('Marcações desfeitas: a chamada voltou ao que estava antes.'))
    expect(todos).toHaveFocus()

    // Antes, o Desfazer continuava na tela em outra data e voltava as marcações do outro dia.
    await user.click(todos)
    expect(screen.getByText('Todos os alunos foram marcados como presente.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-10-20' } })
    await waitFor(() => expect(screen.queryByText('Todos os alunos foram marcados como presente.')).not.toBeInTheDocument())
  })

  it('[UC-CHAMADATECLA-110] F com o foco em "Saiu cedo" (que fica desabilitado) devolve o foco à linha, e as setas continuam', async () => {
    // Antes: o botão ficava desabilitado com o foco, o navegador o mandava para o <body> e
    // ↓ e as letras paravam até o próximo Tab.
    const user = userEvent.setup()
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    const saiuCedo = within(linha('ana')).getByRole('button', { name: 'Saiu cedo' })
    saiuCedo.focus()
    await user.keyboard('f')
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'true')
    expect(saiuCedo).toBeDisabled()
    expect(linha('ana')).toHaveFocus()
    await user.keyboard('{ArrowDown}j')
    expect(linha('bia')).toHaveFocus()
    expect(statusDe('bia', 'Justificado')).toHaveAttribute('aria-checked', 'true')
  })

  it('[UC-CHAMADATECLA-111] Desfazer depois de dois "Todos presente" não apaga a observação escrita entre os cliques nem a mudança feita depois', async () => {
    const user = userEvent.setup()
    rotas()
    renderPage()
    await screen.findAllByRole('radiogroup')
    await user.click(statusDe('ana', 'Falta'))
    const todos = screen.getByRole('button', { name: 'Todos presente' })
    await user.click(todos)
    await user.click(screen.getByRole('button', { name: 'Observação sobre bia' }))
    await user.type(screen.getByPlaceholderText('Motivo, observação, contexto…'), 'chegou com atestado')
    await user.click(todos)
    const aviso = screen.getByText('Todos os alunos foram marcados como presente.').closest('[role="status"]')
    await user.click(within(aviso).getByRole('button', { name: 'Desfazer' }))
    // Antes, o Desfazer punha de volta a tela do primeiro clique: o campo fechava e o texto sumia.
    expect(screen.getByPlaceholderText('Motivo, observação, contexto…')).toHaveValue('chegou com atestado')
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(anunciado()).toBe('Marcações desfeitas: a chamada voltou ao que estava antes.'))

    // O aluno mudado depois do "Todos presente" fica com a mudança, e o anúncio diz isso.
    await user.click(todos)
    await user.click(statusDe('bia', 'Justificado'))
    await user.click(within(screen.getByText('Todos os alunos foram marcados como presente.').closest('[role="status"]')).getByRole('button', { name: 'Desfazer' }))
    expect(statusDe('ana', 'Falta')).toHaveAttribute('aria-checked', 'true')
    expect(statusDe('bia', 'Justificado')).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(anunciado()).toBe('Marcações desfeitas: a chamada voltou ao que estava antes. O aluno que você mudou depois continua como está.'))
    // O que vai para o servidor leva a observação (antes, o salvamento automático gravava a perda).
    await user.click(screen.getByRole('button', { name: 'Concluir chamada' }))
    await user.click(within(await screen.findByRole('dialog', { name: 'Concluir chamada?' })).getByRole('button', { name: 'Concluir chamada' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/bulk', expect.objectContaining({
      concluida: true,
      entries: expect.arrayContaining([expect.objectContaining({ email: 'bia@x.local', observacao: 'chegou com atestado' })]),
    })))
  })

  it('[UC-CHAMADATECLA-113] o aviso de "Todos presente" não cobre o foco (margem de rolagem e espaço no fim) e o Desfazer vem logo depois do botão no Tab', async () => {
    // Antes: a 375 px a linha em foco ao descer com ↓ ficava atrás do aviso, e o Desfazer
    // vinha depois da página toda no Tab (83 Tabs com 12 alunos).
    const user = userEvent.setup()
    const original = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function retangulo() {
      if (this.hasAttribute('data-aviso-desfazer')) return { top: window.innerHeight - 114, height: 98, bottom: window.innerHeight - 16, left: 0, right: 0, width: 0, x: 0, y: 0 }
      return original.call(this)
    })
    rotas()
    const { container } = renderPage()
    await screen.findAllByRole('radiogroup')
    const pagina = container.querySelector('[data-page-container]')
    expect(pagina.style.getPropertyValue('--chamada-aviso')).toBe('')
    expect(pagina.className).toContain('[&_*]:scroll-mb-[var(--chamada-aviso,0)]')
    const todos = screen.getByRole('button', { name: 'Todos presente' })
    await user.click(todos)
    expect(pagina.style.getPropertyValue('--chamada-aviso')).toBe('122px')
    expect(container.querySelector('[data-chamada-espaco]')).toHaveStyle({ height: '122px' })
    await user.tab()
    expect(screen.getByRole('button', { name: 'Desfazer' })).toHaveFocus()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('switch', { name: 'Atalhos de teclado' })).toHaveFocus()
    todos.focus()
    await user.tab()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('Todos os alunos foram marcados como presente.')).not.toBeInTheDocument()
    expect(todos).toHaveFocus()
    expect(pagina.style.getPropertyValue('--chamada-aviso')).toBe('')
    expect(container.querySelector('[data-chamada-espaco]')).toBeNull()
    // Esc no aviso fecha sem desfazer.
    await user.click(statusDe('ana', 'Falta'))
    await user.click(todos)
    await user.tab()
    await user.keyboard('{Escape}')
    expect(screen.queryByText('Todos os alunos foram marcados como presente.')).not.toBeInTheDocument()
    expect(statusDe('ana', 'Presente')).toHaveAttribute('aria-checked', 'true')
    expect(todos).toHaveFocus()
  })

  it('[UC-CHAMADATECLA-114] o anexo da justificativa recebe o foco pelo Tab e envia com o curso e a turma; a lista vazia tem nome e diz por quê', async () => {
    const user = userEvent.setup()
    rotas()
    mocks.post.mockImplementation(async (url) => (url === '/api/admin/attendance/justification-upload' ? { file: 'just/ana.pdf', name: 'atestado.pdf' } : { success: true }))
    renderPage()
    await screen.findAllByRole('radiogroup')
    linha('ana').focus()
    await user.keyboard('j')
    // Antes, o <input type=file> ficava com display:none: o Tab pulava "Anexar atestado".
    within(screen.getByRole('group', { name: 'Tipo de justificativa' })).getByRole('button', { name: 'Outro' }).focus()
    await user.tab()
    const anexo = screen.getByLabelText('Anexar atestado/documento')
    expect(anexo).toHaveFocus()
    expect(anexo).not.toHaveClass('hidden')
    await user.upload(anexo, new File(['%PDF'], 'atestado.pdf', { type: 'application/pdf' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/justification-upload', expect.any(FormData)))
    // Com o curso e a turma: sem eles o servidor recusava o professor (403, "Contexto de turma não autorizado").
    const enviado = mocks.post.mock.calls.find(([url]) => url === '/api/admin/attendance/justification-upload')[1]
    expect(Object.fromEntries([...enviado.entries()].filter(([k]) => k !== 'file'))).toEqual({ studentEmail: 'ana@x.local', courseId: 'curso1', studentClass: '1DES', scope: 'class' })
    expect(await screen.findByRole('button', { name: 'Remover anexo' })).toBeInTheDocument()

    // Filtro sem ninguém: o foco que cai na lista ouve o nome e o motivo.
    await user.click(within(screen.getByRole('group', { name: 'Filtro da lista' })).getByRole('button', { name: 'Atrasados' }))
    const lista = screen.getByRole('group', { name: 'Alunos da chamada' })
    expect(lista).toHaveAccessibleDescription(/Nenhum aluno encontrado/)
  })
})

