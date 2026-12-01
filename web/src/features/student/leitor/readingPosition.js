// Posição de leitura e parágrafos do leitor do aluno (fase 4, AG3; UXA-11 e UXA-18, D5 e
// D7 do G3, contratos C-G3-4 e C-G3-5).
//
// - Parágrafos: o leitor conta p, li e blockquote do <article>, na ordem do documento; o
//   N-ésimo é o 'pN' das anotações, do link do Caderno (?paragrafo=pN) e da posição de
//   leitura. Ninguém muda essa contagem sem migrar as anotações.
// - Anotação fora do lugar: a apostila editada ou reimportada desloca a contagem. Cada
//   anotação guarda o trecho do parágrafo (highlightedText); se o pN de hoje não começa
//   com esse trecho, o leitor procura o parágrafo que começa com ele (o mais perto do
//   lugar antigo) e mostra ali, sem regravar nada. Sem parágrafo com o trecho, a anotação
//   fica "fora desta versão" (continua no Caderno).
// - Posição de leitura: fica só neste aparelho (localStorage), por aluno, curso e unidade.
//   É conveniência: localStorage que falta, está cheio ou lança (modo privado, cota,
//   navegador travado pela escola) não quebra o leitor; a unidade em andamento continua
//   vindo do servidor. A chave leva um resumo do e-mail, não o e-mail: no computador
//   compartilhado do laboratório ninguém lê ali quem estudou.

export const READER_PARAGRAPHS = 'p, li, blockquote'
export const READER_HEADINGS = 'h1, h2, h3, h4'
export const READING_POSITION_PREFIX = 'iclass-leitura:'
// Quantas posições o aparelho guarda (todas as unidades de todos os alunos que usaram este
// navegador); passou disso, as mais antigas saem.
export const READING_POSITION_MAX = 200
const TRECHO_MAX = 120
const PARAGRAPH_ID_RE = /^p([1-9]\d{0,5})$/

export function normalizeText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

export function readerParagraphs(root) {
  return root ? Array.from(root.querySelectorAll(READER_PARAGRAPHS)) : []
}

// 'p7' => 6 (posição na lista); outro formato => -1.
export function paragraphIndex(id) {
  const match = PARAGRAPH_ID_RE.exec(String(id || ''))
  return match ? Number(match[1]) - 1 : -1
}

// O parágrafo começa com o trecho guardado? Trecho vazio (anotação antiga, sem trecho)
// aceita o parágrafo do lugar.
function startsWithTrecho(node, trecho) {
  const wanted = normalizeText(trecho)
  if (!wanted) return true
  return normalizeText(node && node.textContent).startsWith(wanted)
}

// Parágrafo mais perto de `near` que começa com o trecho e não está em `skip`.
function nearestWithTrecho(nodes, trecho, near, skip) {
  const wanted = normalizeText(trecho)
  if (!wanted) return null
  let best = null
  let bestDistance = Infinity
  nodes.forEach((node, index) => {
    if (skip && skip.has(node)) return
    if (!normalizeText(node.textContent).startsWith(wanted)) return
    const distance = Math.abs(index - near)
    if (distance < bestDistance) { best = node; bestDistance = distance }
  })
  return best
}

// O parágrafo do id, conferido pelo trecho; se não bate, o que começa com o trecho.
export function findParagraph(nodes, id, trecho) {
  const index = paragraphIndex(id)
  const node = index >= 0 ? nodes[index] : null
  if (node && startsWithTrecho(node, trecho)) return node
  return nearestWithTrecho(nodes, trecho, Math.max(index, 0), null)
}

// Onde cada anotação aparece. annotations: { pN: { highlightedText, note } } (GET
// /api/student/annotations). Devolve byRecord (id => parágrafo), byNode (parágrafo => id)
// e missing (ids sem parágrafo nesta versão). Primeiro as que estão no lugar; depois as
// deslocadas, cada parágrafo com uma anotação só.
export function locateAnnotations(nodes, annotations) {
  const byRecord = new Map()
  const byNode = new Map()
  const missing = []
  const source = annotations && typeof annotations === 'object' ? annotations : {}
  const pending = []
  Object.keys(source).forEach((id) => {
    const record = source[id] || {}
    const index = paragraphIndex(id)
    const node = index >= 0 ? nodes[index] : null
    if (node && !byNode.has(node) && startsWithTrecho(node, record.highlightedText)) {
      byRecord.set(id, node)
      byNode.set(node, id)
    } else {
      pending.push(id)
    }
  })
  pending.forEach((id) => {
    const node = nearestWithTrecho(nodes, (source[id] || {}).highlightedText, Math.max(paragraphIndex(id), 0), byNode)
    if (node) {
      byRecord.set(id, node)
      byNode.set(node, id)
    } else {
      missing.push(id)
    }
  })
  return { byRecord, byNode, missing }
}

// Id para uma anotação nova no parágrafo da posição `index`. Normalmente o pN do lugar; se
// esse id ainda guarda uma anotação que saiu do lugar (ou que não está nesta versão),
// gravar ali apagaria a nota antiga do aluno: a nova vai para o primeiro pN livre depois
// do último parágrafo, e o leitor a acha pelo trecho.
export function annotationIdForNew(index, nodeCount, annotations) {
  const source = annotations && typeof annotations === 'object' ? annotations : {}
  const natural = `p${index + 1}`
  if (!Object.prototype.hasOwnProperty.call(source, natural)) return natural
  for (let n = Math.max(nodeCount, index + 1) + 1; ; n += 1) {
    const id = `p${n}`
    if (!Object.prototype.hasOwnProperty.call(source, id)) return id
  }
}

// --- Posição de leitura no aparelho -----------------------------------------------------

function storage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

// FNV-1a de 32 bits em base 36: só separa os alunos do mesmo aparelho.
function emailDigest(email) {
  const text = String(email || '').trim().toLowerCase()
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

export function readingPositionKey({ email, courseId, unitKey } = {}) {
  return `${READING_POSITION_PREFIX}${emailDigest(email)}:${String(courseId || '')}:${String(unitKey || '')}`
}

function validPosition(value) {
  if (!value || typeof value !== 'object') return null
  const paragrafo = paragraphIndex(value.paragrafo) >= 0 ? String(value.paragrafo) : ''
  const secao = typeof value.secao === 'string' && /^sec-[a-z0-9-]{1,80}$/.test(value.secao) ? value.secao : ''
  if (!paragrafo && !secao) return null
  return {
    paragrafo,
    trecho: typeof value.trecho === 'string' ? value.trecho.slice(0, TRECHO_MAX) : '',
    secao,
    em: Number.isFinite(value.em) ? value.em : 0,
  }
}

export function loadReadingPosition(target) {
  const store = storage()
  if (!store || !target || !target.unitKey) return null
  try {
    return validPosition(JSON.parse(store.getItem(readingPositionKey(target)) || 'null'))
  } catch {
    return null
  }
}

export function clearReadingPosition(target) {
  const store = storage()
  if (!store || !target || !target.unitKey) return
  try { store.removeItem(readingPositionKey(target)) } catch { /* aparelho sem localStorage */ }
}

function pruneReadingPositions(store, keep) {
  const entries = []
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i)
    if (!key || !key.startsWith(READING_POSITION_PREFIX) || key === keep) continue
    let em = 0
    try { em = Number(JSON.parse(store.getItem(key) || 'null')?.em) || 0 } catch { em = 0 }
    entries.push({ key, em })
  }
  const extra = entries.length + 1 - READING_POSITION_MAX
  if (extra <= 0) return
  entries.sort((a, b) => a.em - b.em).slice(0, extra).forEach(({ key }) => store.removeItem(key))
}

// Grava { paragrafo, trecho, secao }; posição null (o aluno voltou ao começo) apaga.
export function saveReadingPosition(target, position, now = Date.now()) {
  const store = storage()
  if (!store || !target || !target.unitKey) return false
  const valid = validPosition(position)
  if (!valid) { clearReadingPosition(target); return true }
  const key = readingPositionKey(target)
  try {
    const isNew = store.getItem(key) === null
    store.setItem(key, JSON.stringify({ ...valid, em: now }))
    if (isNew) pruneReadingPositions(store, key)
    return true
  } catch {
    return false
  }
}

// A área que rola o leitor: o primeiro ancestral com rolagem vertical (o <main> da casca do
// aluno) ou null (rola a janela).
export function scrollParent(element) {
  if (typeof window === 'undefined' || !element) return null
  for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const overflowY = window.getComputedStyle(node).overflowY
    if (/(auto|scroll|overlay)/.test(overflowY) && node.scrollHeight > node.clientHeight) return node
  }
  return null
}

// Topo da área que rola o leitor: o que passou para cima dele já foi lido.
export function scrollAreaTop(element) {
  const parent = scrollParent(element)
  return parent ? parent.getBoundingClientRect().top : 0
}

// Folga entre o aviso preso no topo, o topo da área que rola e o texto abaixo dele.
export const STICKY_NOTICE_GAP = 8

// Onde prender o aviso "Continuando de onde você parou" (position: sticky) e quanto ele cobre
// do topo da área que rola. O sticky conta a partir do padding do <main> da casca (24 a
// 34 px): `top` negativo sobe o aviso até a folga abaixo do cabeçalho, sem a faixa de texto
// rolando por cima dele; `offset` é o scroll-margin-top do alvo da retomada (folga, altura
// do aviso e folga), para o aviso não cobrir o parágrafo.
export function stickyNoticeLayout(notice) {
  if (typeof window === 'undefined' || !notice) return { top: 0, offset: 0 }
  const parent = scrollParent(notice)
  const padding = parent ? parseFloat(window.getComputedStyle(parent).paddingTop) || 0 : 0
  const top = Math.min(0, STICKY_NOTICE_GAP - padding)
  return { top, offset: Math.ceil(padding + top + notice.getBoundingClientRect().height + STICKY_NOTICE_GAP) }
}

// Linha de leitura do leitor: o topo da área que rola ou, com o aviso "Continuando de onde
// você parou" preso no topo (`notice`), a borda de baixo do aviso mais a folga, que é onde
// a retomada põe o parágrafo (stickyNoticeLayout). O parágrafo por baixo do aviso não está
// à vista: contado como lido, a posição recuava um parágrafo a cada vez que o aluno reabria
// a unidade sem rolar (pendência do AG3). Com o aviso solto (no lugar dele, acima do texto,
// ou já fora da tela), vale o maior dos dois.
export function readingLineTop(root, notice = null) {
  const top = scrollAreaTop(root)
  if (!notice || typeof notice.getBoundingClientRect !== 'function') return top
  const box = notice.getBoundingClientRect()
  if (!box || !(box.height > 0)) return top
  return Math.max(top, box.bottom + STICKY_NOTICE_GAP)
}

// Onde o aluno está: o primeiro parágrafo que ainda aparece abaixo do topo e o último
// título que já passou. null no começo do texto (nada a retomar). Se todos os parágrafos
// já passaram do topo (o aluno chegou ao fim do texto, ao Anterior/Próxima ou, no celular,
// desceu até o Caderno da unidade ou o Fórum, que ficam abaixo do texto), a posição é o
// último parágrafo: só o primeiro parágrafo à vista quer dizer "começo".
export function currentReadingPosition(root, top = 0) {
  if (!root) return null
  const nodes = readerParagraphs(root)
  if (!nodes.length) return null
  let index = nodes.findIndex((node) => node.getBoundingClientRect().bottom > top + 1)
  if (index === 0) return null
  if (index < 0) index = nodes.length - 1
  let secao = ''
  root.querySelectorAll(READER_HEADINGS).forEach((heading) => {
    if (heading.id && heading.getBoundingClientRect().top <= top + 8) secao = heading.id
  })
  return { paragrafo: `p${index + 1}`, trecho: normalizeText(nodes[index].textContent).slice(0, TRECHO_MAX), secao }
}

// Onde retomar: o parágrafo guardado (conferido pelo trecho) ou o título da seção.
export function readingPositionTarget(root, position) {
  if (!root || !position) return null
  const node = position.paragrafo ? findParagraph(readerParagraphs(root), position.paragrafo, position.trecho) : null
  if (node) return node
  if (!position.secao) return null
  return Array.from(root.querySelectorAll(READER_HEADINGS)).find((heading) => heading.id === position.secao) || null
}

// Quanto tempo o leitor segue o alvo enquanto as imagens acima dele carregam.
export const FOLLOW_IMAGES_MS = 15000
// O que o aluno faz para mexer na página (roda do mouse, toque, clique, tecla).
export const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'mousedown', 'keydown']

// As imagens da apostila são loading=lazy e chegam sem largura e altura: a que fica acima
// do alvo e carrega depois da rolagem (Wi-Fi da sala, cache vazio) empurra o parágrafo
// para fora da tela. Enquanto o aluno não mexe na página (roda do mouse, toque, clique,
// tecla) e por até FOLLOW_IMAGES_MS, cada imagem que carrega (ou falha) dentro de `root`, e
// o fim da animação de entrada de um ancestral dele, chama scroll() de novo. Devolve a
// função que para de seguir.
export function followTargetWhileImagesLoad(root, scroll, { timeoutMs = FOLLOW_IMAGES_MS } = {}) {
  if (!root || typeof scroll !== 'function' || typeof window === 'undefined') return () => {}
  let stopped = false
  let frame = 0
  let timer = null
  const raf = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : (fn) => setTimeout(fn, 0)
  const caf = typeof window.cancelAnimationFrame === 'function' ? window.cancelAnimationFrame.bind(window) : clearTimeout
  const again = () => {
    caf(frame)
    frame = raf(() => { if (!stopped) scroll() })
  }
  const onImage = (event) => {
    if (stopped || !event.target || event.target.tagName !== 'IMG') return
    again()
  }
  // A entrada da página (.app-enter: translateY de 14 px que volta a 0 em 0,6 s) desloca o
  // texto depois da rolagem: o alvo, rolado durante a animação, terminava 11 a 14 px acima
  // do lugar, por baixo do aviso preso no topo (revisão do AG3). Quando a animação de um
  // ancestral do texto termina, rola de novo.
  const onAnimationEnd = (event) => {
    const node = event.target
    if (stopped || !node || node === root || typeof node.contains !== 'function' || !node.contains(root)) return
    again()
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    caf(frame)
    clearTimeout(timer)
    // 'load' e 'error' não sobem: a captura no <article> pega todas as imagens dele.
    root.removeEventListener('load', onImage, true)
    root.removeEventListener('error', onImage, true)
    window.removeEventListener('animationend', onAnimationEnd, true)
    USER_SCROLL_EVENTS.forEach((name) => window.removeEventListener(name, stop, true))
  }
  root.addEventListener('load', onImage, true)
  root.addEventListener('error', onImage, true)
  window.addEventListener('animationend', onAnimationEnd, true)
  USER_SCROLL_EVENTS.forEach((name) => window.addEventListener(name, stop, { capture: true, passive: true }))
  timer = setTimeout(stop, timeoutMs)
  return stop
}
