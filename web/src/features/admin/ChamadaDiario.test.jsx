import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChamadaDiario, resetChamadaDiarioState } from './ChamadaDiario'

// Conteúdo das aulas na Chamada (fase 3, B11 / P4-S7, FUN-09): um cartão por aula,
// autosave com a versão lida, conflito de versão (409 diary_changed), só consulta e turma
// encerrada, e o texto que ficou por salvar quando a data muda.
const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))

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
    expect(await screen.findByText(/18\/11 \(1DES\) não foi salvo\. Ele está guardado nesta aba: abra esse dia para conferir e escolher o que fazer com ele\./)).toBeInTheDocument()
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
})
