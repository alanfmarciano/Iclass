// Fila dos eventos de antifraude da prova (fase 4, AG21: ENG-19, decisão D11 e contrato
// C-G6-5 do G6).
//
// Antes cada saída de tela (aba, janela, tela cheia, página) ia num
// api.post('/api/student/log-activity').catch(() => {}) solto: com a Wi-Fi da sala
// oscilando, o evento se perdia sem aviso e o professor não via a saída no Monitor. O
// .catch continua de propósito (o aluno nunca trava por causa do registro); o que faltava
// era a nova tentativa. Agora:
// - enqueue(payload, { keepalive }) dá ao evento um eventId (crypto.randomUUID, ou uma
//   reserva com getRandomValues no http://IP da sala, onde o randomUUID não existe),
//   guarda na fila da tentativa (memória e sessionStorage, chave por attemptId) e manda
//   na hora. A promessa nunca falha: resolve com a resposta do servidor ou com null
//   (evento ainda na fila ou descartado);
// - falha de rede, tempo-limite, 5xx, 408 e 429: o evento fica e é mandado de novo em
//   2, 5, 15 e 30 s (depois a cada 30 s) e quando a conexão volta ('online' do navegador
//   ou do lib/connection.js). Outra recusa (400, 401, 403, 404) não muda tentando de novo:
//   o evento sai da fila;
// - os eventos de uma tentativa vão um por vez, na ordem (uma volta não chega antes da
//   saída que ela desfaz);
// - o servidor ignora o eventId repetido na mesma tentativa (backend/utils/
//   proctoringIndex.js): se o primeiro pedido chegou e só a resposta se perdeu, a nova
//   tentativa não dobra a saída no Monitor;
// - a saída da página (pagehide) continua com keepalive e também entra na fila. Com
//   keepalive sai só um pedido, o do evento mais antigo da fila (o navegador não espera
//   a resposta de um para mandar o seguinte, e mandar a fila inteira de uma vez deixava a
//   volta chegar antes da saída que ela desfaz); o resto fica no sessionStorage e a
//   página recarregada reenvia (resume) na ordem, com o mesmo eventId. Se a página
//   continua viva e o pedido com keepalive não responde em SEND_TIMEOUT_MS, a fila não
//   fica presa nele: conta como tempo-limite e tenta de novo (o pedido não é cancelado);
// - até 50 eventos por tentativa; acima disso sai o mais antigo depois do primeiro (a
//   primeira saída, que trava, fica); evento com mais de 1 h 55 min não é reenviado (o
//   servidor lembra o eventId por 2 h);
// - flush({ attemptId, timeoutMs: 2000 }) manda o que ficou antes do envio da prova,
//   esperando no máximo o prazo; clear(attemptId) apaga a fila no fim da tentativa.
// Quem usa (contrato C-G6-5, subetapa C7): o ExamRunner e o ExamErrorScreen trocam os
// api.post('/api/student/log-activity') por examEventOutbox.enqueue({ ...payload });
// chamam resume(attemptId) quando a tentativa abre, antes da primeira sincronização (a
// saída da página que ficou da página anterior chega antes da volta que a desfaz),
// await flush(...) antes do envio e clear(attemptId) no fim (envio aceito, tentativa
// encerrada; clearAll no logout).
// Toda leitura e escrita do sessionStorage tolera armazenamento indisponível (aba
// privada, cota cheia): a fila continua na memória.
import { api } from './api'
import { subscribeConnection } from './connection'
import { KEYSTROKE_TIMEOUT_MS } from './requestTimeouts'

export const EXAM_EVENT_PATH = '/api/student/log-activity'
export const RETRY_DELAYS_MS = Object.freeze([2000, 5000, 15000, 30000])
export const MAX_QUEUED_EVENTS = 50
export const FLUSH_TIMEOUT_MS = 2000
// Prazo de cada envio (o pedido do aluno não tem prazo por padrão, lib/api.js). No envio
// com keepalive, o prazo é só da espera da fila (withLocalDeadline): o pedido segue.
export const SEND_TIMEOUT_MS = KEYSTROKE_TIMEOUT_MS
export const EVENT_MAX_AGE_MS = 2 * 60 * 60 * 1000 - 5 * 60 * 1000
export const EXAM_EVENT_STORAGE_PREFIX = 'iclass-exam-events:'
const FORMAT = 1
const EVENT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/
const RETRYABLE_STATUS = new Set([408, 425, 429])

const queues = new Map()
let listenersInstalled = false
let unsubscribeConnection = null

function storage() {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { return null }
}

function bucketOf(attemptId) {
  return attemptId === undefined || attemptId === null ? '' : String(attemptId)
}

export function examEventStorageKey(attemptId) {
  const bucket = bucketOf(attemptId)
  return `${EXAM_EVENT_STORAGE_PREFIX}${bucket ? encodeURIComponent(bucket) : '_'}`
}

function hex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// Identificador do evento: letras, dígitos e '-', como o servidor aceita.
export function newExamEventId() {
  const webCrypto = globalThis.crypto
  try {
    if (webCrypto && typeof webCrypto.randomUUID === 'function') return webCrypto.randomUUID()
  } catch { /* contexto inseguro: segue para a reserva */ }
  try {
    if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
      const value = hex(webCrypto.getRandomValues(new Uint8Array(16)))
      return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
    }
  } catch { /* sem WebCrypto: segue para a última reserva */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`
}

function validStoredEvent(item) {
  return !!item && typeof item === 'object'
    && typeof item.eventId === 'string' && EVENT_ID_PATTERN.test(item.eventId)
    && !!item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
    && Number.isFinite(Number(item.createdAt))
}

function readStored(bucket) {
  const store = storage()
  if (!store) return []
  try {
    const raw = store.getItem(examEventStorageKey(bucket))
    if (!raw) return []
    const data = JSON.parse(raw)
    if (!data || data.v !== FORMAT || !Array.isArray(data.events)) return []
    return data.events.filter(validStoredEvent).map((item) => ({
      eventId: item.eventId,
      payload: item.payload,
      createdAt: Number(item.createdAt),
      tries: Math.max(0, Number(item.tries) || 0),
    }))
  } catch { return [] }
}

function persist(queue) {
  const store = storage()
  if (!store) return
  try {
    const key = examEventStorageKey(queue.bucket)
    if (!queue.events.length) { store.removeItem(key); return }
    const events = queue.events.map(({ eventId, payload, createdAt, tries }) => ({ eventId, payload, createdAt, tries }))
    store.setItem(key, JSON.stringify({ v: FORMAT, events }))
  } catch { /* cota cheia ou armazenamento bloqueado: fica na memória */ }
}

// Fila da tentativa, com o que a página anterior deixou no sessionStorage (recarga).
function queueFor(attemptId) {
  const bucket = bucketOf(attemptId)
  let queue = queues.get(bucket)
  if (!queue) {
    queue = { bucket, events: [], timer: null, retryIndex: 0, running: null, generation: 0 }
    queues.set(bucket, queue)
  }
  if (!queue.loaded) {
    queue.loaded = true
    const known = new Set(queue.events.map((event) => event.eventId))
    const stored = readStored(bucket).filter((event) => !known.has(event.eventId))
    if (stored.length) {
      queue.events = [...stored, ...queue.events]
      trim(queue)
      persist(queue)
    }
  }
  return queue
}

function settle(event, value) {
  const resolve = event.resolve
  event.resolve = null
  if (resolve) resolve(value)
}

function removeEvent(queue, event) {
  const position = queue.events.indexOf(event)
  if (position >= 0) queue.events.splice(position, 1)
  persist(queue)
}

// Acima do teto sai o mais antigo depois do primeiro (a primeira saída fica) que não está
// a caminho do servidor.
function trim(queue) {
  while (queue.events.length > MAX_QUEUED_EVENTS) {
    const position = queue.events.findIndex((event, index) => index > 0 && !event.inFlight)
    if (position < 0) break
    const [dropped] = queue.events.splice(position, 1)
    settle(dropped, null)
  }
}

function retryable(err) {
  const status = Number(err && err.status)
  if (!status || err.network || err.timeout) return true
  return status >= 500 || RETRYABLE_STATUS.has(status)
}

function expired(event, now = Date.now()) {
  return now - event.createdAt > EVENT_MAX_AGE_MS
}

function cancelTimer(queue) {
  if (queue.timer) clearTimeout(queue.timer)
  queue.timer = null
}

function scheduleRetry(queue) {
  cancelTimer(queue)
  if (!queue.events.length) return
  const delay = RETRY_DELAYS_MS[Math.min(queue.retryIndex, RETRY_DELAYS_MS.length - 1)]
  queue.retryIndex += 1
  queue.timer = setTimeout(() => {
    queue.timer = null
    drain(queue)
  }, delay)
}

// O pedido com keepalive não tem prazo no lib/api.js (o navegador o leva mesmo depois de a
// página sair, e um prazo o cancelaria). Se a página continua viva (desmontagem, volta pelo
// histórico) e a conexão fica pendurada (Wi-Fi associada sem tráfego), esperar por ele
// seguraria a fila inteira da tentativa. Aqui o envio só para de esperar depois de
// SEND_TIMEOUT_MS, como um tempo-limite comum (nova tentativa com o mesmo eventId); o
// pedido com keepalive não é cancelado e, se chegar depois, o servidor descarta a cópia.
function withLocalDeadline(request, timeoutMs) {
  let timer = null
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error('Tempo esgotado.'), { status: 0, timeout: true }))
    }, timeoutMs)
  })
  return Promise.race([request, deadline]).finally(() => clearTimeout(timer))
}

// Um envio. Devolve 'ok', 'drop', 'retry' ou 'stop' (a fila foi apagada no meio).
async function send(queue, event, { keepalive = false } = {}) {
  const generation = queue.generation
  event.tries += 1
  if (keepalive) event.keepaliveSent = true
  persist(queue)
  const body = { ...event.payload, eventId: event.eventId }
  const options = keepalive ? { keepalive: true } : { timeoutMs: SEND_TIMEOUT_MS }
  let request
  try {
    request = Promise.resolve(api.post(EXAM_EVENT_PATH, body, options))
  } catch (err) {
    request = Promise.reject(err)
  }
  if (keepalive) request = withLocalDeadline(request, SEND_TIMEOUT_MS)
  event.inFlight = request.then((data) => ({ ok: true, data }), (err) => ({ ok: false, err }))
  const result = await event.inFlight
  event.inFlight = null
  if (queue.generation !== generation || !queue.events.includes(event)) {
    settle(event, result.ok ? (result.data ?? null) : null)
    return 'stop'
  }
  if (result.ok) {
    queue.retryIndex = 0
    removeEvent(queue, event)
    settle(event, result.data ?? null)
    return 'ok'
  }
  if (!retryable(result.err)) {
    removeEvent(queue, event)
    settle(event, null)
    return 'drop'
  }
  // Fica na fila; quem chamou o enqueue não espera as novas tentativas.
  settle(event, null)
  return 'retry'
}

// Manda a fila na ordem, um por vez, até esvaziar ou um envio pedir nova tentativa.
// Pedido de passada com outra em andamento (evento novo, flush, conexão de volta) vira a
// passada seguinte, logo depois dela, sem esperar a próxima tentativa marcada.
// keepalive: o primeiro envio da passada vai com keepalive (saída da página); os
// seguintes, se a página continuar, vão como pedido comum, um por vez.
// Devolve a promessa da passada.
function drain(queue, { keepalive = false } = {}) {
  if (queue.running) {
    if (!queue.next) {
      queue.next = queue.running.then(() => {
        queue.next = null
        if (queues.get(queue.bucket) !== queue || !queue.events.length) return undefined
        return drain(queue)
      })
    }
    return queue.next
  }
  cancelTimer(queue)
  queue.running = (async () => {
    let keepaliveNext = keepalive
    try {
      while (queue.events.length) {
        const event = queue.events[0]
        if (event.inFlight) {
          // Defesa: um envio deste evento ainda está a caminho; espera ele.
          await event.inFlight
          continue
        }
        if (expired(event)) {
          removeEvent(queue, event)
          settle(event, null)
          continue
        }
        const sending = send(queue, event, { keepalive: keepaliveNext })
        keepaliveNext = false
        const outcome = await sending
        if (outcome === 'stop') return
        if (outcome === 'retry') {
          scheduleRetry(queue)
          // Quem chamou o enqueue de um evento que ficou atrás deste não espera as
          // novas tentativas: recebe null e o evento continua na fila (com uma passada
          // pedida logo em seguida, quem responde é ela).
          if (!queue.next) queue.events.forEach((item) => settle(item, null))
          return
        }
      }
    } finally {
      queue.running = null
    }
  })()
  return queue.running
}

function drainAll() {
  queues.forEach((queue) => { if (queue.events.length) drain(queue) })
}

function onOnline() {
  // Conexão de volta: tenta já, com o recuo zerado.
  queues.forEach((queue) => { queue.retryIndex = 0 })
  drainAll()
}

function installListeners() {
  if (listenersInstalled) return
  listenersInstalled = true
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('online', onOnline)
  unsubscribeConnection = subscribeConnection((state) => { if (state === 'online') onOnline() })
}

// Saída da página: só o evento mais antigo da fila sai já com keepalive. O navegador
// manda pedidos com keepalive em paralelo, sem esperar a resposta do anterior; mandar a
// fila inteira de uma vez deixava o servidor receber a volta antes da saída que ela
// desfaz. O resto fica no sessionStorage: se a página continuar (desmontagem, volta pelo
// histórico), a passada segue na ordem quando o primeiro responder; se a página for
// embora, a recarga reenvia (resume) na ordem, com os mesmos eventId.
function sendWithKeepalive(queue) {
  const head = queue.events[0]
  if (!head) return
  if (head.inFlight) {
    // O mais antigo já está a caminho num pedido comum, que o navegador cancela quando a
    // página sai: vai também uma cópia dele com keepalive (mesmo eventId; o servidor
    // descarta a que chegar depois). Os seguintes esperam a passada em andamento.
    if (!head.keepaliveSent) {
      head.keepaliveSent = true
      try {
        Promise.resolve(api.post(EXAM_EVENT_PATH, { ...head.payload, eventId: head.eventId }, { keepalive: true })).catch(() => {})
      } catch { /* o .catch de sempre: o aluno nunca trava por causa do registro */ }
    }
    return
  }
  queue.retryIndex = 0
  drain(queue, { keepalive: true })
}

// Põe o evento na fila e manda. payload: o corpo do log-activity (email, studentClass,
// courseId, examKey, applicationId, attemptId, eventType, details, pageExit, viaEscape).
// keepalive: true na saída da página (pagehide, desmontagem, recarga da atualização).
// Resolve com a resposta do servidor ou null; nunca falha.
export function enqueue(payload, { keepalive = false } = {}) {
  const body = payload && typeof payload === 'object' && !Array.isArray(payload) ? { ...payload } : {}
  delete body.eventId
  const queue = queueFor(body.attemptId)
  installListeners()
  return new Promise((resolve) => {
    const event = { eventId: newExamEventId(), payload: body, createdAt: Date.now(), tries: 0, resolve, inFlight: null }
    queue.events.push(event)
    trim(queue)
    persist(queue)
    if (keepalive) sendWithKeepalive(queue)
    else {
      // Evento novo é motivo para tentar já (a rede pode ter voltado).
      queue.retryIndex = 0
      drain(queue)
    }
  })
}

// Manda o que ficou na fila da tentativa e espera até timeoutMs (padrão 2 s). Resolve
// com { pending }: quantos eventos ainda ficaram na fila.
export async function flush({ attemptId = null, timeoutMs = FLUSH_TIMEOUT_MS } = {}) {
  const queue = queueFor(attemptId)
  if (!queue.events.length) return { pending: 0 }
  installListeners()
  queue.retryIndex = 0
  let timer = null
  const deadline = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, Number(timeoutMs) || 0)) })
  // Uma passada; se ela parar esperando outra passada já pedida, espera também.
  const passes = (async () => {
    while (queue.events.length && queues.get(queue.bucket) === queue) {
      await drain(queue)
      if (queue.timer) break
    }
  })()
  try {
    await Promise.race([passes, deadline])
  } finally {
    clearTimeout(timer)
  }
  return { pending: queue.events.length }
}

// Página recarregada: reenvia o que a anterior deixou no sessionStorage (com os mesmos
// eventId; o servidor descarta o que já tinha chegado).
export function resume(attemptId) {
  const queue = queueFor(attemptId)
  if (!queue.events.length) return Promise.resolve({ pending: 0 })
  installListeners()
  queue.retryIndex = 0
  return drain(queue).then(() => ({ pending: queue.events.length }))
}

// Fim da tentativa (envio aceito, tentativa encerrada): apaga a fila e para as novas
// tentativas. Quem esperava um enqueue recebe null.
export function clear(attemptId) {
  const bucket = bucketOf(attemptId)
  const queue = queues.get(bucket)
  if (queue) {
    queue.generation += 1
    cancelTimer(queue)
    queue.events.forEach((event) => settle(event, null))
    queue.events = []
    queues.delete(bucket)
  }
  const store = storage()
  if (store) {
    try { store.removeItem(examEventStorageKey(bucket)) } catch { /* armazenamento bloqueado */ }
  }
}

// Logout ou troca de conta: apaga as filas de todas as tentativas desta aba.
export function clearAll() {
  Array.from(queues.keys()).forEach((bucket) => clear(bucket))
  const store = storage()
  if (!store) return
  try {
    const keys = []
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index)
      if (key && key.startsWith(EXAM_EVENT_STORAGE_PREFIX)) keys.push(key)
    }
    keys.forEach((key) => store.removeItem(key))
  } catch { /* armazenamento bloqueado */ }
}

// O que ainda está na fila da tentativa (cópia), para a tela e os testes.
export function pendingEvents(attemptId) {
  const queue = queueFor(attemptId)
  return queue.events.map(({ eventId, payload, createdAt, tries }) => ({ eventId, payload: { ...payload }, createdAt, tries }))
}

// Só para os testes: esquece filas e ouvintes (o sessionStorage fica, como numa recarga).
export function resetExamEventOutboxForTests() {
  queues.forEach((queue) => {
    queue.generation += 1
    cancelTimer(queue)
    queue.events.forEach((event) => settle(event, null))
  })
  queues.clear()
  if (listenersInstalled && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('online', onOnline)
  if (unsubscribeConnection) unsubscribeConnection()
  unsubscribeConnection = null
  listenersInstalled = false
}

export const examEventOutbox = Object.freeze({ enqueue, flush, resume, clear, clearAll, pendingEvents })
export default examEventOutbox
