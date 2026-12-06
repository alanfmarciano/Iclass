import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fila dos eventos de antifraude da prova (fase 4, AG21: ENG-19, decisão D11 e contrato
// C-G6-5 do G6). Antes cada saída de tela ia num api.post(...).catch(() => {}) solto e se
// perdia com a Wi-Fi da sala oscilando. A fila dá um eventId a cada evento, guarda no
// sessionStorage por tentativa e tenta de novo (2, 5, 15 e 30 s e na volta da conexão);
// o servidor descarta o eventId repetido.
const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn() }))
vi.mock('./api', () => ({ api: { post: apiPost } }))

import {
  EVENT_MAX_AGE_MS,
  EXAM_EVENT_PATH,
  MAX_QUEUED_EVENTS,
  RETRY_DELAYS_MS,
  SEND_TIMEOUT_MS,
  clear,
  clearAll,
  enqueue,
  examEventOutbox,
  examEventStorageKey,
  flush,
  newExamEventId,
  pendingEvents,
  resetExamEventOutboxForTests,
  resume,
} from './examEventOutbox'
import { reportFailure, reportResponse, resetConnectionForTests } from './connection'

const ATTEMPT = 'tentativa-1'
const base = { email: 'aluno@escola.local', studentClass: '3DES', courseId: 'curso', examKey: 'Prova_1', applicationId: 'app-1', attemptId: ATTEMPT }
const exit = (extra = {}) => ({ ...base, eventType: 'tab_blur', details: 'Aba oculta', ...extra })
const networkError = () => Object.assign(new Error('Sem conexão'), { status: 0, network: true })
const httpError = (status) => Object.assign(new Error(`Erro ${status}`), { status })
const UUID_LIKE = /^[A-Za-z0-9-]{1,64}$/

function stored(attemptId = ATTEMPT) {
  const raw = sessionStorage.getItem(examEventStorageKey(attemptId))
  return raw ? JSON.parse(raw).events : []
}

function sentBodies() {
  return apiPost.mock.calls.map(([, body]) => body)
}

beforeEach(() => {
  vi.useFakeTimers()
  apiPost.mockReset()
  sessionStorage.clear()
  resetConnectionForTests()
  resetExamEventOutboxForTests()
})

afterEach(() => {
  resetExamEventOutboxForTests()
  resetConnectionForTests()
  sessionStorage.clear()
  vi.useRealTimers()
})

describe('[UC-DESEMPENHO-008] fila dos eventos de antifraude da prova', () => {
  it('manda na hora com um eventId; o sucesso tira da fila e do sessionStorage', async () => {
    apiPost.mockResolvedValueOnce({ success: true, locked: true, returnSeconds: 60, accommodation: false })
    const result = await enqueue(exit())
    expect(result).toEqual({ success: true, locked: true, returnSeconds: 60, accommodation: false })
    expect(apiPost).toHaveBeenCalledTimes(1)
    const [path, body, options] = apiPost.mock.calls[0]
    expect(path).toBe(EXAM_EVENT_PATH)
    expect(body).toMatchObject(exit())
    expect(body.eventId).toMatch(UUID_LIKE)
    expect(options).toEqual({ timeoutMs: SEND_TIMEOUT_MS })
    expect(pendingEvents(ATTEMPT)).toEqual([])
    expect(sessionStorage.getItem(examEventStorageKey(ATTEMPT))).toBeNull()
    // O eventId de quem chama não vale: cada evento ganha o seu.
    apiPost.mockResolvedValueOnce({ success: true })
    await enqueue(exit({ eventId: 'forjado' }))
    expect(apiPost.mock.calls[1][1].eventId).not.toBe('forjado')
    expect(apiPost.mock.calls[1][1].eventId).not.toBe(body.eventId)
  })

  it('falha de rede: fica na fila e tenta de novo em 2, 5 e 15 s com o mesmo eventId; o sucesso tira da fila', async () => {
    apiPost.mockRejectedValue(networkError())
    expect(await enqueue(exit())).toBeNull()
    expect(apiPost).toHaveBeenCalledTimes(1)
    const [{ eventId }] = stored()
    expect(eventId).toMatch(UUID_LIKE)
    expect(RETRY_DELAYS_MS).toEqual([2000, 5000, 15000, 30000])

    await vi.advanceTimersByTimeAsync(1999)
    expect(apiPost).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(apiPost).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(5000)
    expect(apiPost).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(14999)
    expect(apiPost).toHaveBeenCalledTimes(3)
    apiPost.mockReset()
    apiPost.mockResolvedValue({ success: true })
    await vi.advanceTimersByTimeAsync(1)
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(apiPost.mock.calls[0][1].eventId).toBe(eventId)
    expect(pendingEvents(ATTEMPT)).toEqual([])
    expect(stored()).toEqual([])
    await vi.advanceTimersByTimeAsync(60000)
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it('depois de 30 s continua tentando a cada 30 s; 5xx, 408 e 429 também tentam de novo; 400, 401 e 404 saem da fila', async () => {
    apiPost.mockRejectedValue(httpError(503))
    await enqueue(exit())
    await vi.advanceTimersByTimeAsync(2000 + 5000 + 15000 + 30000)
    expect(apiPost).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(30000)
    expect(apiPost).toHaveBeenCalledTimes(6)
    clear(ATTEMPT)

    for (const status of [408, 429, 500]) {
      apiPost.mockReset()
      apiPost.mockRejectedValueOnce(httpError(status)).mockResolvedValueOnce({ success: true })
      await enqueue(exit())
      await vi.advanceTimersByTimeAsync(2000)
      expect(apiPost, `status ${status}`).toHaveBeenCalledTimes(2)
      expect(pendingEvents(ATTEMPT)).toEqual([])
    }
    for (const status of [400, 401, 403, 404]) {
      apiPost.mockReset()
      apiPost.mockRejectedValue(httpError(status))
      expect(await enqueue(exit())).toBeNull()
      expect(pendingEvents(ATTEMPT), `status ${status}`).toEqual([])
      await vi.advanceTimersByTimeAsync(60000)
      expect(apiPost).toHaveBeenCalledTimes(1)
    }
  })

  it('os eventos da tentativa vão na ordem: a volta não passa na frente da saída que ficou na fila', async () => {
    apiPost.mockRejectedValueOnce(networkError()).mockRejectedValueOnce(networkError()).mockResolvedValue({ success: true })
    await enqueue(exit())
    // A volta chega com a saída ainda na fila: tenta já, mas a saída vai primeiro.
    const back = enqueue({ ...base, eventType: 'exam_return', details: 'Voltou à prova' })
    expect(await back).toBeNull()
    expect(sentBodies().map((body) => body.eventType)).toEqual(['tab_blur', 'tab_blur'])
    // Segunda falha seguida: a próxima tentativa é em 5 s.
    await vi.advanceTimersByTimeAsync(4999)
    expect(apiPost).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sentBodies().map((body) => body.eventType)).toEqual(['tab_blur', 'tab_blur', 'tab_blur', 'exam_return'])
    expect(pendingEvents(ATTEMPT)).toEqual([])
  })

  it('recarregar a página com o mesmo attemptId reenvia o que ficou no sessionStorage, com o mesmo eventId', async () => {
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit({ eventType: 'exam_left', details: 'Página da prova foi fechada ou recarregada', pageExit: true }))
    const [left] = stored()
    // A página recarregou: a memória da fila some, o sessionStorage fica.
    resetExamEventOutboxForTests()
    apiPost.mockReset()
    apiPost.mockResolvedValue({ success: true, deduplicated: true })
    expect(pendingEvents(ATTEMPT).map((event) => event.eventId)).toEqual([left.eventId])
    expect(await resume(ATTEMPT)).toEqual({ pending: 0 })
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(apiPost.mock.calls[0][1]).toEqual({ ...left.payload, eventId: left.eventId })
    expect(apiPost.mock.calls[0][1].pageExit).toBe(true)
    expect(stored()).toEqual([])
    // Outra tentativa não leva o que é desta; sessionStorage estragado não quebra.
    sessionStorage.setItem(examEventStorageKey('outra'), '{quebrado')
    expect(await resume('outra')).toEqual({ pending: 0 })
    sessionStorage.setItem(examEventStorageKey('outra'), JSON.stringify({ v: 1, events: [{ eventId: 'com espaço', payload: {}, createdAt: Date.now() }, null] }))
    expect(pendingEvents('outra')).toEqual([])
  })

  it('a saída da página vai com keepalive e já fica no sessionStorage antes de o pedido sair', async () => {
    let finish
    apiPost.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const pending = enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(apiPost.mock.calls[0][2]).toEqual({ keepalive: true })
    expect(stored()).toHaveLength(1)
    expect(stored()[0].payload.pageExit).toBe(true)
    finish({ success: true })
    expect(await pending).toEqual({ success: true })
    expect(stored()).toEqual([])
  })

  it('saída da página com eventos na fila: só o mais antigo sai com keepalive; a volta não passa na frente da saída', async () => {
    // Wi-Fi instável: a saída de aba e a volta ficam na fila.
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit())
    await enqueue({ ...base, eventType: 'exam_return', details: 'Voltou à prova' })
    const [blur, back] = stored()
    expect([blur.payload.eventType, back.payload.eventType]).toEqual(['tab_blur', 'exam_return'])
    // A rede voltou e o aluno fecha ou recarrega a página antes da próxima tentativa; o
    // servidor demora a responder o primeiro pedido.
    apiPost.mockReset()
    const answers = []
    apiPost.mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
    const left = enqueue(exit({ eventType: 'exam_left', details: 'Página da prova foi fechada ou recarregada', pageExit: true }), { keepalive: true })
    // Um pedido só, o da saída de aba, com keepalive; o resto fica no sessionStorage.
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(apiPost.mock.calls[0][1]).toEqual({ ...blur.payload, eventId: blur.eventId })
    expect(apiPost.mock.calls[0][2]).toEqual({ keepalive: true })
    expect(stored().map((event) => event.payload.eventType)).toEqual(['tab_blur', 'exam_return', 'exam_left'])
    const leftId = stored()[2].eventId

    // A página foi embora (recarga): a nova página reenvia o que ficou, na ordem.
    resetExamEventOutboxForTests()
    apiPost.mockReset()
    apiPost.mockImplementation((path, body) => Promise.resolve(body.eventId === blur.eventId ? { success: true, deduplicated: true } : { success: true }))
    expect(await resume(ATTEMPT)).toEqual({ pending: 0 })
    expect(sentBodies().map((body) => [body.eventType, body.eventId])).toEqual([
      ['tab_blur', blur.eventId], ['exam_return', back.eventId], ['exam_left', leftId],
    ])
    expect(apiPost.mock.calls.every(([, , options]) => !options.keepalive)).toBe(true)
    expect(stored()).toEqual([])
    expect(await left).toBeNull()
  })

  it('saída da página que continua viva (desmontagem): depois do primeiro, os seguintes vão um por vez, na ordem', async () => {
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit())
    await enqueue({ ...base, eventType: 'exam_return', details: 'Voltou à prova' })
    apiPost.mockReset()
    const answers = []
    apiPost.mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
    const left = enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    expect(apiPost).toHaveBeenCalledTimes(1)
    answers[0]({ success: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sentBodies().map((body) => body.eventType)).toEqual(['tab_blur', 'exam_return'])
    expect(apiPost.mock.calls[1][2]).toEqual({ timeoutMs: SEND_TIMEOUT_MS })
    answers[1]({ success: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sentBodies().map((body) => body.eventType)).toEqual(['tab_blur', 'exam_return', 'exam_left'])
    answers[2]({ success: true, locked: true })
    expect(await left).toEqual({ success: true, locked: true })
    expect(stored()).toEqual([])
  })

  it('pedido com keepalive que não responde (página viva, conexão pendurada): a fila não fica presa nele', async () => {
    // O lib/api.js não põe prazo no pedido com keepalive. Antes a passada esperava por ele
    // sem fim e nenhum evento seguinte da tentativa saía nem era tentado de novo.
    const answers = []
    let keepaliveSignal = null
    apiPost.mockImplementation((path, body, options) => {
      if (options.keepalive) {
        keepaliveSignal = options.signal || null
        return new Promise(() => {})
      }
      return new Promise((resolve) => { answers.push(resolve) })
    })
    const left = enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    const blurDone = enqueue(exit())
    expect(apiPost).toHaveBeenCalledTimes(1)
    const [leftStored] = stored()
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS - 1)
    expect(apiPost).toHaveBeenCalledTimes(1)
    // No prazo, conta como tempo-limite: quem esperava a saída recebe null, o evento fica
    // e a passada já pedida pelo evento seguinte manda de novo, com o mesmo eventId, como
    // pedido comum, e na ordem.
    await vi.advanceTimersByTimeAsync(1)
    expect(await left).toBe(null)
    expect(apiPost).toHaveBeenCalledTimes(2)
    expect(pendingEvents(ATTEMPT).map((event) => event.payload.eventType)).toEqual(['exam_left', 'tab_blur'])
    expect(apiPost.mock.calls[1][1]).toEqual({ ...leftStored.payload, eventId: leftStored.eventId })
    expect(apiPost.mock.calls[1][2]).toEqual({ timeoutMs: SEND_TIMEOUT_MS })
    // O pedido com keepalive não foi cancelado (o servidor descarta a cópia atrasada).
    expect(keepaliveSignal).toBe(null)
    answers[0]({ success: true, locked: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sentBodies().map((body) => body.eventType)).toEqual(['exam_left', 'exam_left', 'tab_blur'])
    answers[1]({ success: true })
    expect(await blurDone).toEqual({ success: true })
    expect(pendingEvents(ATTEMPT)).toEqual([])
    expect(stored()).toEqual([])
  })

  it('pedido com keepalive sozinho que não responde: a nova tentativa fica marcada (2 s) e sai', async () => {
    apiPost.mockImplementation((path, body, options) => (options.keepalive ? new Promise(() => {}) : Promise.resolve({ success: true })))
    const left = enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS)
    expect(await left).toBe(null)
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(stored()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0])
    expect(apiPost).toHaveBeenCalledTimes(2)
    expect(apiPost.mock.calls[1][2]).toEqual({ timeoutMs: SEND_TIMEOUT_MS })
    expect(apiPost.mock.calls[1][1].eventId).toBe(apiPost.mock.calls[0][1].eventId)
    expect(stored()).toEqual([])
  })

  it('flush com o pedido com keepalive pendurado: manda o resto assim que o prazo do envio vence', async () => {
    apiPost.mockImplementation((path, body, options) => (options.keepalive ? new Promise(() => {}) : Promise.resolve({ success: true })))
    enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    enqueue(exit())
    const result = flush({ attemptId: ATTEMPT, timeoutMs: SEND_TIMEOUT_MS + 1000 })
    // Antes o flush vencia o próprio prazo com os dois eventos na fila.
    await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS)
    expect(await result).toEqual({ pending: 0 })
    expect(sentBodies().map((body) => body.eventType)).toEqual(['exam_left', 'exam_left', 'tab_blur'])
  })

  it('saída da página com o mais antigo já a caminho num pedido comum: vai uma cópia dele com keepalive e a saída espera', async () => {
    const answers = []
    apiPost.mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
    const blurDone = enqueue(exit())
    const [blur] = stored()
    expect(apiPost.mock.calls[0][2]).toEqual({ timeoutMs: SEND_TIMEOUT_MS })
    const left = enqueue(exit({ eventType: 'exam_left', pageExit: true }), { keepalive: true })
    // A cópia leva o mesmo eventId (o servidor descarta a que chegar depois); a saída da
    // página não sai antes da saída de aba.
    expect(apiPost).toHaveBeenCalledTimes(2)
    expect(apiPost.mock.calls[1][1]).toEqual({ ...blur.payload, eventId: blur.eventId })
    expect(apiPost.mock.calls[1][2]).toEqual({ keepalive: true })
    // Uma segunda saída da página não manda outra cópia.
    enqueue(exit({ eventType: 'exam_left', details: 'de novo', pageExit: true }), { keepalive: true })
    expect(apiPost).toHaveBeenCalledTimes(2)
    answers[1]({ success: true, deduplicated: true })
    answers[0]({ success: true })
    expect(await blurDone).toEqual({ success: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(sentBodies().map((body) => body.eventType)).toEqual(['tab_blur', 'tab_blur', 'exam_left'])
    answers[2]({ success: true })
    expect(await left).toEqual({ success: true })
  })

  it('flush manda o que ficou na hora (sem esperar a próxima tentativa) e respeita o prazo', async () => {
    apiPost.mockRejectedValueOnce(networkError()).mockResolvedValue({ success: true })
    await enqueue(exit())
    expect(await flush({ attemptId: ATTEMPT, timeoutMs: 2000 })).toEqual({ pending: 0 })
    expect(apiPost).toHaveBeenCalledTimes(2)

    // Servidor que não responde: o flush desiste no prazo e o evento continua na fila.
    apiPost.mockReset()
    apiPost.mockRejectedValueOnce(networkError()).mockImplementation(() => new Promise(() => {}))
    await enqueue(exit())
    let done = null
    flush({ attemptId: ATTEMPT, timeoutMs: 2000 }).then((value) => { done = value })
    await vi.advanceTimersByTimeAsync(1999)
    expect(done).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toEqual({ pending: 1 })
    expect(await flush({ attemptId: 'sem-nada' })).toEqual({ pending: 0 })
  })

  it('clear apaga a fila da tentativa (memória e sessionStorage) e para as novas tentativas; clearAll apaga todas', async () => {
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit())
    await enqueue(exit({ attemptId: 'tentativa-2' }))
    expect(stored()).toHaveLength(1)
    clear(ATTEMPT)
    expect(stored()).toEqual([])
    expect(pendingEvents(ATTEMPT)).toEqual([])
    apiPost.mockClear()
    await vi.advanceTimersByTimeAsync(2000)
    expect(sentBodies().map((body) => body.attemptId)).toEqual(['tentativa-2'])
    clearAll()
    expect(stored('tentativa-2')).toEqual([])
    apiPost.mockClear()
    await vi.advanceTimersByTimeAsync(120000)
    expect(apiPost).not.toHaveBeenCalled()
    expect(examEventOutbox.enqueue).toBe(enqueue)
    expect(Object.keys(examEventOutbox).sort()).toEqual(['clear', 'clearAll', 'enqueue', 'flush', 'pendingEvents', 'resume'])
  })

  it("a volta da conexão ('online' do navegador ou do estado da conexão) tenta já", async () => {
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit())
    await vi.advanceTimersByTimeAsync(2000)
    expect(apiPost).toHaveBeenCalledTimes(2)
    apiPost.mockReset()
    apiPost.mockResolvedValue({ success: true })
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(pendingEvents(ATTEMPT)).toEqual([])

    apiPost.mockReset()
    apiPost.mockRejectedValue(networkError())
    await enqueue(exit())
    reportFailure(networkError())
    reportFailure(networkError())
    apiPost.mockReset()
    apiPost.mockResolvedValue({ success: true })
    reportResponse(200, {})
    await vi.advanceTimersByTimeAsync(0)
    expect(apiPost).toHaveBeenCalledTimes(1)
    expect(pendingEvents(ATTEMPT)).toEqual([])
  })

  it('até 50 eventos por tentativa (fica a primeira saída e saem os mais antigos depois dela); evento com mais de 1 h 55 min não é reenviado', async () => {
    apiPost.mockRejectedValue(networkError())
    for (let index = 0; index < MAX_QUEUED_EVENTS + 5; index++) await enqueue(exit({ details: `saída ${index}` }))
    const details = pendingEvents(ATTEMPT).map((event) => event.payload.details)
    expect(details).toHaveLength(MAX_QUEUED_EVENTS)
    expect(details[0]).toBe('saída 0')
    expect(details[1]).toBe('saída 6')
    expect(details.at(-1)).toBe(`saída ${MAX_QUEUED_EVENTS + 4}`)
    expect(stored()).toHaveLength(MAX_QUEUED_EVENTS)
    clear(ATTEMPT)

    await enqueue(exit())
    vi.setSystemTime(Date.now() + EVENT_MAX_AGE_MS + 1000)
    apiPost.mockReset()
    apiPost.mockResolvedValue({ success: true })
    expect(await flush({ attemptId: ATTEMPT })).toEqual({ pending: 0 })
    expect(apiPost).not.toHaveBeenCalled()
  })

  it('eventId no formato que o servidor aceita, também sem crypto.randomUUID (http://IP da sala)', () => {
    expect(newExamEventId()).toMatch(UUID_LIKE)
    const original = globalThis.crypto
    try {
      vi.stubGlobal('crypto', { getRandomValues: (bytes) => { bytes.fill(171); return bytes } })
      expect(newExamEventId()).toBe('abababab-abab-abab-abab-abababababab')
      vi.stubGlobal('crypto', undefined)
      const fallback = newExamEventId()
      expect(fallback).toMatch(UUID_LIKE)
      expect(fallback).not.toBe(newExamEventId())
    } finally {
      vi.unstubAllGlobals()
      expect(globalThis.crypto).toBe(original)
    }
  })

  it('sessionStorage indisponível (aba privada, cota cheia): a fila segue na memória', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    try {
      apiPost.mockRejectedValueOnce(networkError()).mockResolvedValue({ success: true })
      await enqueue(exit())
      expect(pendingEvents(ATTEMPT)).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2000)
      expect(pendingEvents(ATTEMPT)).toEqual([])
    } finally {
      setItem.mockRestore()
    }
  })
})
