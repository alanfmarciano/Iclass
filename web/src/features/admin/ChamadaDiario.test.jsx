import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChamadaDiario, resetChamadaDiarioState } from './ChamadaDiario'

// Conteúdo das aulas na Chamada (fase 3, B11 / P4-S7, FUN-09): um cartão por aula,
// autosave com a versão lida, conflito de versão (409 diary_changed), só consulta e turma
// encerrada, e o texto que ficou por salvar quando a data muda.
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), account: 'prof@x.local' }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post }, currentAccountEmail: () => mocks.account }))

function diario(extra = {}) {
  return {
    courseId: 'curso1', studentClass: '1DES', date: '2026-11-10', versao: null,
    registradoPor: null, registradoEm: null, atualizadoPor: null, atualizadoEm: null,
    encerrada: false, naoLetivo: null, foraDoPeriodo: false,
    aulas: [
      { ordem: 1, inicio: '07:30', disciplinaId: 'RED', disciplinaNome: 'Redes', naGrade: true, conteudo: '', atividade: '', observacao: '' },
      { ordem: 2, inicio: '08:20', disciplinaId: 'PROG', disciplinaNome: 'Programação', naGrade: true, conteudo: '', atividade: '', observacao: '' },
    ],
    ...extra,
  }
}
const limites = { conteudoMax: 2000, atividadeMax: 1000 }
const conflict409 = (atual) => Object.assign(new Error('O diário deste dia foi alterado em outra aba ou por outra pessoa.'), { status: 409, data: { code: 'diary_changed', atual } })

beforeEach(async () => {
  // A gravação que o teste anterior deixou correndo (o bloco desmontado no cleanup) termina
  // aqui e não pode deixar texto guardado para este teste.
  await new Promise((resolve) => setTimeout(resolve, 0))
  resetChamadaDiarioState()
  mocks.account = 'prof@x.local'
  mocks.get.mockImplementation(async () => ({ success: true, diario: diario(), limites }))
})
afterEach(() => {
  cleanup()
  resetChamadaDiarioState()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const conteudos = () => screen.getAllByLabelText('Conteúdo ministrado')

describe('Conteúdo das aulas na Chamada', () => {
  it('[UC-DIARIO-001] um cartão por aula da grade; o texto salva sozinho, só a aula que mudou, com a versão lida', async () => {
    mocks.post.mockResolvedValueOnce({ success: true, changed: true, diario: diario({ versao: 1 }) })
      .mockResolvedValueOnce({ success: true, changed: true, diario: diario({ versao: 2 }) })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" accountEmail="prof@x.local" />)
    expect(await screen.findByText('Aula 1 · 07:30 · Redes')).toBeInTheDocument()
    expect(screen.getByText('Aula 2 · 08:20 · Programação')).toBeInTheDocument()
    expect(screen.getByText(/Não escreva dados de alunos aqui/)).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/attendance/diary?courseId=curso1&studentClass=1DES&date=2026-11-10')

    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Endereçamento IPv4' } })
    expect(screen.getByText('Alterações não salvas')).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(2100) })
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/attendance/diary', {
      courseId: 'curso1', studentClass: '1DES', date: '2026-11-10', versao: null,
      aulas: [{ ordem: 1, conteudo: 'Endereçamento IPv4', atividade: '' }],
    })
    vi.useRealTimers()
    expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()

    // A próxima gravação manda a versão que o servidor devolveu.
    vi.useFakeTimers()
    fireEvent.change(screen.getAllByLabelText('Atividade (opcional)')[1], { target: { value: 'Lista 1' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/attendance/diary', expect.objectContaining({
      versao: 1, aulas: [{ ordem: 2, conteudo: '', atividade: 'Lista 1' }],
    }))
  })

  it('[UC-DIARIO-001] outra aba gravou antes (409): a tela pergunta; "Gravar o meu texto por cima" usa a versão de agora', async () => {
    const atual = diario({ versao: 3, atualizadoPor: 'admin@x.local', atualizadoEm: Date.UTC(2026, 10, 10, 13, 5), aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Texto da outra aba' } : a)) })
    mocks.post.mockRejectedValueOnce(conflict409(atual)).mockResolvedValueOnce({ success: true, changed: true, diario: { ...atual, versao: 4 } })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Meu texto' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    vi.useRealTimers()
    expect(await screen.findByText(/foi alterado em outra aba ou por outra pessoa \(admin@x\.local/)).toBeInTheDocument()
    expect(conteudos()[0]).toHaveValue('Meu texto')
    fireEvent.click(screen.getByRole('button', { name: 'Gravar o meu texto por cima' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/attendance/diary', expect.objectContaining({ versao: 3, aulas: [{ ordem: 1, conteudo: 'Meu texto', atividade: '' }] }))
    expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
  })

  it('[UC-DIARIO-001] "Ver a versão salva" troca o texto daqui pelo de agora, sem gravar', async () => {
    const atual = diario({ versao: 3, aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Texto da outra aba' } : a)) })
    mocks.post.mockRejectedValueOnce(conflict409(atual))
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Meu texto' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    vi.useRealTimers()
    fireEvent.click(await screen.findByRole('button', { name: 'Ver a versão salva' }))
    expect(conteudos()[0]).toHaveValue('Texto da outra aba')
    expect(screen.queryByText(/foi alterado em outra aba/)).not.toBeInTheDocument()
    expect(mocks.post).toHaveBeenCalledTimes(1)
  })

  it('[UC-DIARIO-001] trocar a data com texto por salvar grava antes de sair', async () => {
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ versao: 1 }) })
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Escrito às pressas' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ date: '2026-11-10', aulas: [{ ordem: 1, conteudo: 'Escrito às pressas', atividade: '' }] }))
    await waitFor(() => expect(mocks.get).toHaveBeenLastCalledWith(expect.stringContaining('date=2026-11-11')))
  })

  it('[UC-DIARIO-001] trocar de data rápido: a resposta atrasada da data anterior não cobre o texto da data de agora', async () => {
    let releaseOld
    const salvo = diario({ versao: 1, aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Hardware' } : a)) })
    mocks.get.mockImplementation(async (url) => {
      if (url.includes('date=2026-11-11')) return new Promise((resolve) => { releaseOld = () => resolve({ success: true, diario: diario({ date: '2026-11-11' }), limites }) })
      return { success: true, diario: salvo, limites }
    })
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(releaseOld).toBeTypeOf('function'))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Hardware'))
    await act(async () => { releaseOld() })
    expect(conteudos()[0]).toHaveValue('Hardware')
  })

  it('[UC-PAPEIS-004] só consulta: os campos ficam travados e nada é gravado', async () => {
    mocks.get.mockResolvedValue({ success: true, diario: diario({ versao: 2, aulas: diario().aulas.map((a) => ({ ...a, conteudo: a.ordem === 1 ? 'Redes: IPv4' : '' })) }), limites })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" readOnly />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    expect(screen.getByText(/Sua conta é só de consulta: o conteúdo aparece como foi salvo/)).toBeInTheDocument()
    expect(conteudos()[0]).toHaveValue('Redes: IPv4')
    expect(conteudos()[0]).toBeDisabled()
    fireEvent.change(conteudos()[0], { target: { value: 'mudar' } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('[UC-DIARIO-001] turma encerrada: o conteúdo fica só para consulta; aula escrita fora da grade aparece marcada', async () => {
    mocks.get.mockResolvedValue({ success: true, diario: diario({ encerrada: true, versao: 1, aulas: [...diario().aulas, { ordem: 3, inicio: '', disciplinaId: 'RED', disciplinaNome: 'Redes', naGrade: false, conteudo: 'Reposição', atividade: '', observacao: '' }] }), limites })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    expect(await screen.findByText('Turma encerrada: o conteúdo das aulas fica só para consulta.')).toBeInTheDocument()
    expect(screen.getByText('fora da grade deste dia')).toBeInTheDocument()
    conteudos().forEach((field) => expect(field).toBeDisabled())
  })

  it('[UC-DIARIO-001] falha ao abrir o diário avisa e oferece "Tentar de novo"; resposta sem diário não mostra nada', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Sem conexão com o servidor.'))
    const { unmount } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    expect(await screen.findByText(/Não foi possível abrir o conteúdo das aulas deste dia/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Aula 1 · 07:30 · Redes')).toBeInTheDocument()
    unmount()
    mocks.get.mockResolvedValueOnce({})
    const { container } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(3))
    expect(container).toBeEmptyDOMElement()
  })

  // --- trocar de data ou sair da Chamada com gravação em curso (rodada de ajuste do B11) ---
  // Antes: a gravação pendente esperava a que estava em curso, mas a tela já tinha trocado
  // de data, e ela nunca era enviada; o texto se perdia sem aviso.
  function slowPost() {
    const calls = []
    mocks.post.mockImplementation((url, body) => new Promise((resolve, reject) => { calls.push({ body, resolve, reject }) }))
    return calls
  }

  it('[UC-DIARIO-001] trocar a data com uma gravação em curso: o texto escrito durante ela vai logo depois, com a versão nova', async () => {
    const calls = slowPost()
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[1], { target: { value: 'Primeira parte' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    expect(calls).toHaveLength(1)
    expect(screen.getByText('Salvando…')).toBeInTheDocument()
    fireEvent.change(conteudos()[1], { target: { value: 'Primeira parte e segunda parte' } })
    vi.useRealTimers()
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(mocks.get).toHaveBeenLastCalledWith(expect.stringContaining('date=2026-11-11')))
    expect(calls).toHaveLength(1)
    await act(async () => { calls[0].resolve({ success: true, changed: true, diario: diario({ versao: 1 }) }) })
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toEqual({
      courseId: 'curso1', studentClass: '1DES', date: '2026-11-10', versao: 1,
      aulas: [{ ordem: 2, conteudo: 'Primeira parte e segunda parte', atividade: '' }],
    })
    await act(async () => { calls[1].resolve({ success: true, changed: true, diario: diario({ versao: 2 }) }) })
  })

  it('[UC-DIARIO-001] sair da Chamada (o bloco desmonta) e voltar logo: a leitura espera a gravação terminar', async () => {
    const calls = slowPost()
    const first = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Parte 1' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    fireEvent.change(conteudos()[0], { target: { value: 'Parte 1 e parte 2' } })
    vi.useRealTimers()
    first.unmount()
    mocks.get.mockClear()
    const salvo = diario({ versao: 2, aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Parte 1 e parte 2' } : a)) })
    mocks.get.mockImplementation(async () => ({ success: true, diario: salvo, limites }))
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(mocks.get).not.toHaveBeenCalled()
    await act(async () => { calls[0].resolve({ success: true, changed: true, diario: diario({ versao: 1 }) }) })
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toEqual(expect.objectContaining({ versao: 1, aulas: [{ ordem: 1, conteudo: 'Parte 1 e parte 2', atividade: '' }] }))
    expect(mocks.get).not.toHaveBeenCalled()
    await act(async () => { calls[1].resolve({ success: true, changed: true, diario: salvo }) })
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Parte 1 e parte 2'))
  })

  it('[UC-DIARIO-001] a gravação de quem saiu falhou (rede): o texto volta para os campos com o aviso e "Tentar salvar de novo"', async () => {
    const calls = slowPost()
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Texto que não pode sumir' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(async () => { calls[0].reject(Object.assign(new Error('Sem conexão com o servidor.'), { status: 0 })) })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Texto que não pode sumir'))
    expect(screen.getByText(/não foi salvo quando você saiu dele\. Ele voltou para os campos abaixo: confira e salve\./)).toBeInTheDocument()
    expect(screen.getByText(/Não salvo: Sem conexão com o servidor\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar de novo' }))
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1].body).toEqual(expect.objectContaining({ date: '2026-11-10', versao: null, aulas: [{ ordem: 1, conteudo: 'Texto que não pode sumir', atividade: '' }] }))
    await act(async () => { calls[1].resolve({ success: true, changed: true, diario: diario({ versao: 1 }) }) })
    expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
    expect(screen.queryByText(/não foi salvo quando você saiu dele/)).not.toBeInTheDocument()
  })

  it('[UC-DIARIO-001] a gravação de quem saiu deu 409 (outra aba): na volta, o texto aparece com a pergunta, com a versão de agora', async () => {
    const atual = diario({ versao: 3, atualizadoPor: 'admin@x.local', atualizadoEm: Date.UTC(2026, 10, 10, 13, 5), aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Texto da outra aba' } : a)) })
    mocks.post.mockRejectedValueOnce(conflict409(atual)).mockResolvedValueOnce({ success: true, changed: true, diario: { ...atual, versao: 4 } })
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Meu texto' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    mocks.get.mockImplementation(async (url) => ({ success: true, diario: url.includes('2026-11-10') ? atual : diario({ date: '2026-11-11' }), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    expect(await screen.findByText(/foi alterado em outra aba ou por outra pessoa \(admin@x\.local/)).toBeInTheDocument()
    expect(screen.getByText(/Ele voltou para os campos abaixo: escolha o que fazer com ele\./)).toBeInTheDocument()
    expect(conteudos()[0]).toHaveValue('Meu texto')
    fireEvent.click(screen.getByRole('button', { name: 'Gravar o meu texto por cima' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/attendance/diary', expect.objectContaining({ versao: 3, aulas: [{ ordem: 1, conteudo: 'Meu texto', atividade: '' }] }))
  })

  it('[UC-DIARIO-001] fechar ou recarregar a aba com texto por salvar: o navegador pergunta e o texto vai com keepalive', async () => {
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ versao: 1 }) })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    const quiet = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(quiet)
    expect(quiet.defaultPrevented).toBe(false)
    fireEvent.change(conteudos()[0], { target: { value: 'Quase perdido' } })
    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)
    expect(leaving.defaultPrevented).toBe(true)
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ aulas: [{ ordem: 1, conteudo: 'Quase perdido', atividade: '' }] }), { keepalive: true })
    await waitFor(() => expect(screen.getByText(/Salvo às/)).toBeInTheDocument())
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
  })

  it('[UC-DIARIO-001] reposição num dia sem aula ("mesmo assim"): a leitura e a gravação dizem mesmoAssim', async () => {
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ versao: 1 }) })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" mesmoAssim />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/attendance/diary?courseId=curso1&studentClass=1DES&date=2026-11-10&mesmoAssim=1')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Reposição' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    vi.useRealTimers()
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ mesmoAssim: true, aulas: [{ ordem: 1, conteudo: 'Reposição', atividade: '' }] }))
  })

  it('[UC-DIARIO-001] um bloco que desmontou durante a leitura não pega o texto guardado: ele volta no bloco que ficou na tela', async () => {
    // A Chamada monta o bloco, desmonta (carregando) e monta de novo ao trocar de data.
    // Antes, a leitura da primeira montagem (já fora da tela) tirava o texto guardado,
    // que sumia, e a sessão largada fazia o navegador perguntar ao fechar a aba.
    mocks.post.mockRejectedValue(Object.assign(new Error('Sem conexão com o servidor.'), { status: 0 }))
    const { rerender, unmount } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Não pode sumir' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-11" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Volta à data: a leitura demora, e o bloco desmonta antes de ela chegar.
    const pending = []
    mocks.get.mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await waitFor(() => expect(pending).toHaveLength(1))
    unmount()
    await act(async () => { pending[0]({ success: true, diario: diario(), limites }) })
    // O texto continua guardado (não ficou na sessão largada): fechar a aba ainda pergunta,
    // até ele voltar para um bloco na tela e ser salvo.
    const guarded = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(guarded)
    expect(guarded.defaultPrevented).toBe(true)
    // O bloco que fica na tela acha o texto.
    mocks.get.mockImplementation(async () => ({ success: true, diario: diario(), limites }))
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-10" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Não pode sumir'))
    expect(screen.getByText(/não foi salvo quando você saiu dele/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar salvar de novo' })).toBeInTheDocument()
  })

  // --- rodada de pendências do B11: o aviso do navegador vale para o texto guardado ---
  // Antes: o aviso olhava só a data na tela e as gravações em curso, e saía junto com o
  // bloco. Com o POST falhando (sem rede), trocar de data (ou sair da Chamada) e recarregar
  // a aba não perguntava nada, e o texto sumia.
  const offline = () => Object.assign(new Error('Sem conexão com o servidor.'), { status: 0 })
  function beforeUnloadBlocked() {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('[UC-DIARIO-001] sem rede: trocar de data e recarregar a aba pergunta; o bloco da outra data avisa e "Tentar salvar agora" grava', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Texto que vai sumir' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    // O texto da data que saiu fica guardado: o bloco da data nova diz qual dia e oferece salvar.
    expect(await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    // "Tentar salvar agora" ainda sem rede: o texto continua guardado e o aviso fica.
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar agora' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
    expect(await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    // A rede voltou: grava com a versão lida, o aviso some e fechar a aba não pergunta.
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1 }) })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar agora' }))
    await waitFor(() => expect(screen.queryByText(/não foi salvo\./)).not.toBeInTheDocument())
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', {
      courseId: 'curso1', studentClass: '1DES', date: '2026-11-18', versao: null,
      aulas: [{ ordem: 1, conteudo: 'Texto que vai sumir', atividade: '' }],
    })
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('[UC-DIARIO-001] sair da Chamada (o bloco sai da tela) com o texto sem salvar: recarregar ainda pergunta e a saída manda o texto com keepalive', async () => {
    mocks.post.mockRejectedValue(offline())
    const first = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" mesmoAssim />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Reposição sem rede' } })
    first.unmount()
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Nenhum bloco na tela: o aviso do navegador continua valendo.
    expect(beforeUnloadBlocked()).toBe(true)
    // Na saída da página, o texto guardado vai num pedido keepalive (com o "mesmo assim").
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1 }) })
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({
      date: '2026-11-18', versao: null, mesmoAssim: true, aulas: [{ ordem: 1, conteudo: 'Reposição sem rede', atividade: '' }],
    }), { keepalive: true })
    await waitFor(() => expect(beforeUnloadBlocked()).toBe(false))
  })

  it('[UC-DIARIO-001] gravação em curso depois de sair da Chamada: recarregar pergunta até ela terminar', async () => {
    const calls = slowPost()
    const first = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Indo' } })
    first.unmount()
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(beforeUnloadBlocked()).toBe(true)
    await act(async () => { calls[0].resolve({ success: true, changed: true, diario: diario({ versao: 1 }) }) })
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('[UC-DIARIO-001] texto guardado com conflito (409): o aviso da outra data manda abrir o dia, sem "Tentar salvar agora"', async () => {
    const atual = diario({ versao: 3, aulas: diario().aulas.map((a) => (a.ordem === 1 ? { ...a, conteudo: 'Texto da outra aba' } : a)) })
    mocks.post.mockRejectedValue(conflict409(atual))
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Meu texto' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    expect(await screen.findByText(/18\/11 \(1DES\) não foi salvo\. Ele está guardado nesta aba, só para a sua conta: abra esse dia para conferir e escolher o que fazer com ele\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
  })

  it('[UC-DIARIO-001] o aviso do texto guardado aparece também numa data sem aula (sem cartões)', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Guardado' } })
    mocks.get.mockImplementation(async () => ({ success: true, diario: diario({ date: '2026-11-21', aulas: [] }), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-21" />)
    expect(await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
    expect(screen.queryByLabelText('Conteúdo ministrado')).not.toBeInTheDocument()
  })

  // --- rodada de pendências 2 do B11 ---
  // Regressão 1 (média): o texto guardado não era da conta. O professor escrevia sem rede,
  // trocava de data e clicava em Sair (sem recarregar); o administrador entrava na mesma
  // aba, via o aviso e "Tentar salvar agora" gravava o texto em nome dele; recarregar a aba
  // mandava o texto sozinho (keepalive) com a sessão do administrador.
  it('[UC-DIARIO-001] o texto guardado é só da conta que o escreveu: outra conta na mesma aba não vê o aviso, o navegador não pergunta e a saída não manda nada', async () => {
    mocks.post.mockRejectedValue(offline())
    const prof = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" accountEmail="prof@x.local" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Texto do professor' } })
    prof.rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" accountEmail="prof@x.local" />)
    expect(await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
    // Sair (o painel sai da tela sem recarregar a aba) e o administrador entra.
    prof.unmount()
    mocks.account = 'admin@x.local'
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1 }) })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" accountEmail="admin@x.local" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    expect(screen.queryByText(/não foi salvo\./)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(false)
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).not.toHaveBeenCalled()
    cleanup()
    // Abrir o mesmo dia com a outra conta mostra o que está salvo, sem o texto do professor.
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" accountEmail="admin@x.local" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    expect(conteudos()[0]).toHaveValue('')
    expect(screen.queryByText(/não foi salvo quando você saiu dele/)).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(false)
    cleanup()
    // O professor entra de novo nesta aba: o texto dele continua guardado e volta.
    mocks.account = 'prof@x.local'
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" accountEmail="prof@x.local" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Texto do professor'))
    expect(beforeUnloadBlocked()).toBe(true)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('[UC-DIARIO-001] gravação encadeada depois que outra conta entrou na aba: o texto não vai com a sessão da outra conta', async () => {
    const calls = slowPost()
    const first = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" accountEmail="prof@x.local" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Primeira' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    vi.useRealTimers()
    expect(calls).toHaveLength(1)
    // Escreve mais durante a gravação e sai: o resto ficaria para depois dela.
    fireEvent.change(conteudos()[0], { target: { value: 'Primeira e segunda' } })
    first.unmount()
    mocks.account = 'admin@x.local'
    await act(async () => { calls[0].resolve({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1 }) }) })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toHaveLength(1)
    expect(beforeUnloadBlocked()).toBe(false)
    // Para o professor, o resto ficou guardado.
    mocks.account = 'prof@x.local'
    expect(beforeUnloadBlocked()).toBe(true)
  })

  // Regressão 2 (leve): o texto que não pode ser gravado (o dia virou feriado, a conta perdeu
  // a turma) não tinha como ser descartado: o aviso ficava em toda data e o navegador
  // perguntava em toda recarga.
  const noLessonDay = () => Object.assign(new Error('Não há aula neste dia no calendário da turma (Feriado). Se houve aula (reposição), faça a chamada mesmo assim e escreva o conteúdo depois.'), { status: 400, data: { code: 'no_lesson_day' } })

  it('[UC-DIARIO-001] recusa que tentar de novo não resolve (400): o aviso diz o motivo, não oferece "Tentar salvar agora", a saída não manda e "Descartar" tira o texto', async () => {
    mocks.post.mockRejectedValue(noLessonDay())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Não vai salvar' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Não há aula neste dia no calendário da turma \(Feriado\)/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).toHaveBeenCalledTimes(1)
    // Descartar pergunta antes; Cancelar não muda nada.
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o texto não salvo de 18/11 (1DES)' }))
    expect(await screen.findByText('Descartar o texto não salvo de 18/11 (1DES)?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByText('Descartar o texto não salvo de 18/11 (1DES)?')).not.toBeInTheDocument())
    expect(screen.getByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o texto não salvo de 18/11 (1DES)' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(screen.queryByText(/não foi salvo\./)).not.toBeInTheDocument())
    expect(beforeUnloadBlocked()).toBe(false)
  })

  it('[UC-DIARIO-001] o dia virou dia sem aula: o texto guardado aparece à parte para copiar, não vai junto com as outras aulas e pode ser descartado no dia', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Aula um' } })
    fireEvent.change(conteudos()[1], { target: { value: 'Aula dois' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)
    // Agora 18/11 só tem a aula 2 (a grade mudou): a 1 aparece à parte, a 2 volta ao cartão.
    mocks.get.mockImplementation(async (url) => ({ success: true, diario: url.includes('2026-11-18') ? diario({ date: '2026-11-18', aulas: [diario().aulas[1]] }) : diario(), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    expect(await screen.findByText('Texto guardado de uma aula que não está entre as aulas deste dia')).toBeInTheDocument()
    expect(screen.getByText('Aula um')).toBeInTheDocument()
    expect(conteudos()).toHaveLength(1)
    expect(conteudos()[0]).toHaveValue('Aula dois')
    // Tentar de novo manda só a aula do dia.
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1, aulas: [{ ...diario().aulas[1], conteudo: 'Aula dois' }] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar de novo' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    expect(mocks.post.mock.calls[0][1].aulas).toEqual([{ ordem: 2, conteudo: 'Aula dois', atividade: '' }])
    expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
    // A aula fora do dia continua à parte e conta como texto por salvar, até ser descartada.
    expect(screen.getByText('Aula um')).toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o que não foi salvo' }))
    expect(await screen.findByText('Descartar o texto não salvo de 18/11?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(screen.queryByText('Aula um')).not.toBeInTheDocument())
    expect(beforeUnloadBlocked()).toBe(false)
    expect(mocks.post).toHaveBeenCalledTimes(1)
  })

  it('[UC-DIARIO-001] dia sem nenhuma aula (feriado) com texto guardado: o bloco aparece só com o texto à parte, e sair dele não perde o texto', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Antes do feriado' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)
    mocks.get.mockImplementation(async (url) => ({ success: true, diario: url.includes('2026-11-18') ? diario({ date: '2026-11-18', aulas: [] }) : diario(), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    expect(await screen.findByText('Antes do feriado')).toBeInTheDocument()
    expect(screen.queryByLabelText('Conteúdo ministrado')).not.toBeInTheDocument()
    mocks.post.mockClear()
    // Sair do dia: o texto volta para a lista, sem pedido (não adianta mandar).
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    expect(await screen.findByText(/18\/11 \(1DES\):/)).toBeInTheDocument()
    expect(screen.getByText(/A aula não está entre as aulas deste dia\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
    expect(beforeUnloadBlocked()).toBe(true)
  })

  it('[UC-DIARIO-001] no dia que voltou com o texto (sem rede), "Descartar o que não foi salvo" lê de novo a versão salva', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Rascunho' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText(/O conteúdo das aulas de 18\/11 \(1DES\) não foi salvo\./)
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Rascunho'))
    const gets = mocks.get.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o que não foi salvo' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(conteudos()[0]).toHaveValue(''))
    expect(mocks.get.mock.calls.length).toBe(gets + 1)
    expect(screen.queryByText(/não foi salvo quando você saiu dele/)).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(false)
  })
  // --- rodada de pendências 3 do B11 ---
  // Regressão 1 (leve): a turma encerrada com texto guardado jogava o texto fora sem aviso.
  // "Tentar salvar agora" (e a saída da página) recebia 409 class_closed, o aviso sumia como
  // se tivesse gravado e o navegador parava de perguntar; abrir o dia de uma turma já
  // encerrada também apagava o texto guardado.
  const classClosed = () => Object.assign(new Error('Esta turma foi encerrada. Para mudar notas ou presença, reabra a turma em Turmas.'), { status: 409, data: { code: 'class_closed' } })

  it('[UC-DIARIO-001] turma encerrada com texto guardado: "Tentar salvar agora" não some com o texto; o aviso diz o motivo e oferece só "Descartar"', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Texto antes do encerramento' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText(/O conteúdo das aulas de 17\/11 \(1DES\) não foi salvo\./)
    // A turma é encerrada; "Tentar salvar agora" recebe 409 class_closed.
    mocks.post.mockReset()
    mocks.post.mockRejectedValue(classClosed())
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar agora' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/17\/11 \(1DES\):/)).toBeInTheDocument()
    expect(screen.getByText(/A turma foi encerrada antes de este texto ser salvo\. Para salvar, reabra a turma em Turmas\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    // A saída da página não manda de novo.
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).toHaveBeenCalledTimes(1)
    // No dia (turma encerrada), o texto aparece à parte para copiar; os campos travam com o salvo.
    mocks.get.mockImplementation(async (url) => ({ success: true, diario: url.includes('2026-11-17') ? diario({ date: '2026-11-17', encerrada: true }) : diario(), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    expect(await screen.findByText('Texto que não foi salvo antes de a turma ser encerrada')).toBeInTheDocument()
    expect(screen.getByText('Texto antes do encerramento')).toBeInTheDocument()
    conteudos().forEach((field) => { expect(field).toBeDisabled(); expect(field).toHaveValue('') })
    expect(beforeUnloadBlocked()).toBe(true)
    // Sair do dia não perde o texto: ele volta para a lista, com o motivo.
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await waitFor(() => expect(conteudos()[0]).not.toBeDisabled())
    expect(screen.getByText(/A turma foi encerrada antes de este texto ser salvo/)).toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    // Descartar (com confirmação) tira o texto, sem pedido.
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o texto não salvo de 17/11 (1DES)' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(screen.queryByText(/não foi salvo\./)).not.toBeInTheDocument())
    expect(beforeUnloadBlocked()).toBe(false)
    expect(mocks.post).toHaveBeenCalledTimes(1)
  })

  it('[UC-DIARIO-001] abrir o dia de uma turma já encerrada com texto guardado: o texto aparece à parte e "Descartar o que não foi salvo" o tira', async () => {
    mocks.post.mockRejectedValue(offline())
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[1], { target: { value: 'Programação guardada' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await screen.findByText(/O conteúdo das aulas de 17\/11 \(1DES\) não foi salvo\./)
    mocks.post.mockClear()
    mocks.get.mockImplementation(async (url) => ({ success: true, diario: url.includes('2026-11-17') ? diario({ date: '2026-11-17', encerrada: true }) : diario(), limites }))
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    expect(await screen.findByText('Programação guardada')).toBeInTheDocument()
    expect(screen.getByText(/Turma encerrada: o conteúdo das aulas fica só para consulta\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar de novo' })).not.toBeInTheDocument()
    expect(beforeUnloadBlocked()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Descartar o que não foi salvo' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }))
    await waitFor(() => expect(screen.queryByText('Programação guardada')).not.toBeInTheDocument())
    expect(beforeUnloadBlocked()).toBe(false)
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('[UC-DIARIO-001] turma encerrada enquanto o texto está na tela: os campos travam, o texto fica à parte e a turma reaberta o devolve aos campos', async () => {
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    mocks.post.mockRejectedValue(classClosed())
    mocks.get.mockImplementation(async () => ({ success: true, diario: diario({ date: '2026-11-17', encerrada: true }), limites }))
    vi.useFakeTimers()
    fireEvent.change(conteudos()[0], { target: { value: 'Escrito na hora do encerramento' } })
    await act(async () => { vi.advanceTimersByTime(2100) })
    vi.useRealTimers()
    expect(await screen.findByText('Texto que não foi salvo antes de a turma ser encerrada')).toBeInTheDocument()
    expect(screen.getByText('Escrito na hora do encerramento')).toBeInTheDocument()
    await waitFor(() => expect(conteudos()[0]).toHaveValue(''))
    conteudos().forEach((field) => expect(field).toBeDisabled())
    expect(beforeUnloadBlocked()).toBe(true)
    expect(mocks.post).toHaveBeenCalledTimes(1)
    cleanup()
    // A turma foi reaberta: o texto volta para os campos, com "Tentar salvar de novo".
    mocks.get.mockImplementation(async () => ({ success: true, diario: diario({ date: '2026-11-17' }), limites }))
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-17', versao: 1 }) })
    render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-17" />)
    await waitFor(() => expect(conteudos()[0]).toHaveValue('Escrito na hora do encerramento'))
    expect(screen.queryByText(/A turma foi encerrada antes/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar salvar de novo' }))
    expect(await screen.findByText(/Salvo às/)).toBeInTheDocument()
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ date: '2026-11-17', aulas: [{ ordem: 1, conteudo: 'Escrito na hora do encerramento', atividade: '' }] }))
    expect(beforeUnloadBlocked()).toBe(false)
  })

  // Regressão 2 (leve): a troca de senha obrigatória (403 passwordChangeRequired) contava
  // como recusa permanente: depois da troca, o aviso só oferecia "Descartar".
  it('[UC-DIARIO-001] troca de senha obrigatória (403 passwordChangeRequired) não é recusa permanente: o aviso mantém "Tentar salvar agora" e a saída manda o texto', async () => {
    mocks.post.mockRejectedValue(Object.assign(new Error('Troque a senha antes de continuar.'), { status: 403, data: { error: 'Troque a senha antes de continuar.', passwordChangeRequired: true } }))
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Antes da troca de senha' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/18\/11 \(1DES\):/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar salvar agora' })).toBeInTheDocument()
    // Senha trocada: a saída da página manda o texto (keepalive) e ele grava.
    mocks.post.mockReset()
    mocks.post.mockResolvedValue({ success: true, changed: true, diario: diario({ date: '2026-11-18', versao: 1 }) })
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/attendance/diary', expect.objectContaining({ date: '2026-11-18', aulas: [{ ordem: 1, conteudo: 'Antes da troca de senha', atividade: '' }] }), { keepalive: true })
    await waitFor(() => expect(beforeUnloadBlocked()).toBe(false))
  })

  it('[UC-DIARIO-001] 403 sem acesso à turma continua recusa permanente (sem "Tentar salvar agora")', async () => {
    mocks.post.mockRejectedValue(Object.assign(new Error('Você não tem acesso a esta turma.'), { status: 403, data: { error: 'Você não tem acesso a esta turma.' } }))
    const { rerender } = render(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-18" />)
    await screen.findByText('Aula 1 · 07:30 · Redes')
    fireEvent.change(conteudos()[0], { target: { value: 'Sem acesso' } })
    rerender(<ChamadaDiario courseId="curso1" className="1DES" date="2026-11-20" />)
    expect(await screen.findByText(/Você não tem acesso a esta turma\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tentar salvar agora' })).not.toBeInTheDocument()
  })
})
