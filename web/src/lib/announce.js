// Anunciador único para o leitor de tela (fase 4, AG12; contrato M-ANUNCIO, que junta o C1
// do G1 e o C-ANNOUNCE do G2; ACS-X4).
//
// Antes, cada tela improvisava o seu aria-live (a sala de espera da prova, os toasts, o
// "Código copiado" do leitor), e muita mudança de estado não era lida: status da Chamada,
// ações em lote, salvar. Agora quem precisa avisar o leitor de tela chama
//
//   import { announce } from '../lib/announce'
//   announce('Ana Souza: falta.')                                  // educado (polite)
//   announce('Sem conexão: a resposta não foi salva.', { politeness: 'assertive' })
//
// Regras:
// - duas regiões sr-only, criadas sob demanda direto no <body> (fora do #root, para o
//   React não desmontá-las ao trocar de tela, e sem montar nada no main.jsx: vale também
//   em /aluno/prova): role="status" aria-live="polite" e role="alert" aria-live="assertive",
//   as duas com aria-atomic="true". Se alguém tirar a região do documento, a próxima
//   chamada cria de novo;
// - 'assertive' só para erro ou perda iminente (tempo esgotado, resposta não salva); o
//   resto é 'polite'. Valor desconhecido vira 'polite';
// - o texto da região é limpo na hora e escrito ANNOUNCE_DELAY_MS depois: assim a mesma
//   frase repetida ("Código copiado." duas vezes) é lida de novo, e a região criada na
//   primeira chamada já está no documento quando o texto entra (o NVDA e o JAWS ignoram
//   texto que nasce junto com a região). Duas chamadas seguidas
//   na mesma região antes da espera: vale a última (o leitor de tela só leria uma);
// - mensagem vazia só limpa a região; texto com quebras e espaços repetidos vira uma linha;
// - clearAnnouncements() limpa as duas regiões e cancela o que estava para ser escrito
//   (troca de usuário, fim da prova); clearAnnouncements({ removeRegions: true }) também
//   tira as regiões do <body> (entre um teste e outro, no web/src/test/setup.js);
// - ninguém cria outro aria-live global: os toasts mantêm as regiões visíveis deles.
// Sem document (servidor, testes de Node), tudo é ignorado em silêncio.

export const ANNOUNCE_DELAY_MS = 50
export const ANNOUNCE_POLITENESS = Object.freeze(['polite', 'assertive'])

const REGION_ATTR = 'data-anunciador'
const REGION_ROLE = { polite: 'status', assertive: 'alert' }
const pendingTimers = { polite: null, assertive: null }

function hasDocument() {
  return typeof document !== 'undefined' && !!document.body
}

function normalizePoliteness(value) {
  return value === 'assertive' ? 'assertive' : 'polite'
}

function normalizeMessage(message) {
  if (typeof message === 'number' && Number.isFinite(message)) return String(message)
  if (typeof message !== 'string') return ''
  return message.replace(/\s+/g, ' ').trim()
}

// Escondida da tela, mas lida pelo leitor de tela. A classe sr-only do Tailwind já faz isso;
// o estilo vai também direto no nó (pelo CSSOM, que a CSP permite) para valer antes do CSS
// carregar e fora do app (impressão, testes).
function hideVisually(el) {
  const s = el.style
  s.position = 'absolute'
  s.width = '1px'
  s.height = '1px'
  s.padding = '0'
  s.margin = '-1px'
  s.overflow = 'hidden'
  s.clip = 'rect(0, 0, 0, 0)'
  s.whiteSpace = 'nowrap'
  s.border = '0'
}

function findRegion(politeness) {
  if (!hasDocument()) return null
  for (const child of document.body.children) {
    if (child.getAttribute(REGION_ATTR) === politeness) return child
  }
  return null
}

function ensureRegion(politeness) {
  const found = findRegion(politeness)
  if (found) return found
  const el = document.createElement('div')
  el.setAttribute(REGION_ATTR, politeness)
  el.setAttribute('data-testid', `anunciador-${politeness}`)
  el.setAttribute('role', REGION_ROLE[politeness])
  el.setAttribute('aria-live', politeness)
  el.setAttribute('aria-atomic', 'true')
  el.className = 'sr-only'
  hideVisually(el)
  document.body.appendChild(el)
  return el
}

function cancelPending(politeness) {
  if (pendingTimers[politeness] !== null) {
    clearTimeout(pendingTimers[politeness])
    pendingTimers[politeness] = null
  }
}

// Anuncia a mensagem ao leitor de tela. Devolve true se algo vai ser lido.
export function announce(message, { politeness } = {}) {
  if (!hasDocument()) return false
  const level = normalizePoliteness(politeness)
  const text = normalizeMessage(message)
  cancelPending(level)
  const region = ensureRegion(level)
  region.textContent = ''
  if (!text) return false
  pendingTimers[level] = setTimeout(() => {
    pendingTimers[level] = null
    // A região pode ter saído do documento durante a espera.
    ensureRegion(level).textContent = text
  }, ANNOUNCE_DELAY_MS)
  return true
}

// Limpa as duas regiões e cancela o que ainda ia ser escrito. Com { removeRegions: true }
// também tira as regiões do <body> (o setup dos testes usa entre um teste e outro, para a
// região role=status/role=alert vazia não sobrar para o teste seguinte); a próxima chamada
// de announce cria de novo.
export function clearAnnouncements({ removeRegions = false } = {}) {
  ANNOUNCE_POLITENESS.forEach((level) => {
    cancelPending(level)
    const region = findRegion(level)
    if (!region) return
    if (removeRegions) region.remove()
    else region.textContent = ''
  })
}
