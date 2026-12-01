// Anotar trechos pelo teclado (fase 4, AG5; UXA-10, D8 do G3, G3-S4 do desenho).
//
// O clique do mouse num parágrafo sempre abriu a anotação; pelo teclado não havia como,
// porque p, li e blockquote não recebem o foco. Deixar todo parágrafo no Tab o tempo todo
// pesaria para quem usa leitor de tela, então o leitor tem o botão "Anotar trechos"
// (aria-pressed): ligado, cada trecho anotável entra no Tab e Enter ou Espaço abrem o
// diálogo da anotação; desligado, tudo volta como estava.
//
// Quais trechos: os mesmos do mouse. O clique num parágrafo dentro de outro (p dentro de
// blockquote ou de li, item de lista dentro de outro item) sempre abriu a anotação do de
// fora, então só o trecho de fora entra no Tab (annotationTargets); a contagem pN das
// anotações (contrato C-G3-5) não muda.
//
// Como cada trecho é lido:
// - p e blockquote sem nada focável dentro viram role=button com o nome "Anotar: <início
//   do texto>" ("Revisar anotação: …" quando já têm anotação);
// - item de lista (role=button num li quebra a lista: regra "list" do axe) e trecho com
//   link, bloco de código ou tabela dentro (botão com controle dentro: regra
//   "nested-interactive") ficam com o papel deles e ganham só o tabindex e a dica
//   (aria-describedby) "Enter ou Espaço abre a anotação"; o leitor de tela lê o texto
//   inteiro e os links dentro continuam no Tab.

import { normalizeText } from './readingPosition'

export const ANOTAR_DICA_ID = 'anotar-trecho-dica'
export const ANOTAR_DICA_ANOTADO_ID = 'anotar-trecho-dica-anotado'
export const ANOTAR_DICA_TEXTO = 'Trecho para anotar. Enter ou Espaço abre a anotação.'
export const ANOTAR_DICA_ANOTADO_TEXTO = 'Trecho com anotação. Enter ou Espaço abre a anotação.'
// Tamanho do início do texto no nome do botão.
export const ANOTAR_NOME_MAX = 60

// Conteúdo que já recebe o foco (ou que o axe conta como focável, inclusive tabindex=-1).
const FOCUSABLE_INSIDE = [
  'a[href]', 'area[href]', 'button', 'input', 'select', 'textarea', 'summary', 'iframe',
  'audio[controls]', 'video[controls]', '[tabindex]', '[contenteditable]:not([contenteditable="false"])',
].join(', ')
const SPACE_KEYS = new Set([' ', 'Spacebar'])
const PREVIOUS_TABINDEX = 'anotarTabindex'

// Controles que podem estar dentro de um trecho (link, botão de copiar código, resumo de
// <details>, campo). Enter num link gera um clique que sobe até o trecho: sem esta lista,
// seguir o link pelo teclado (ou com o mouse) abria também o diálogo da anotação.
const CONTROL_INSIDE = [
  'a[href]', 'area[href]', 'button', 'input', 'select', 'textarea', 'summary', 'label',
  'iframe', 'audio[controls]', 'video[controls]', '[contenteditable]:not([contenteditable="false"])',
].join(', ')

// O clique veio de um controle dentro do trecho? Então é do controle, não da anotação.
// (Uma região de rolagem com tabindex, como a da tabela, não conta: clicar no texto dela
// continua abrindo a anotação, como sempre.)
export function clickFromControlInside(event, node) {
  let target = event && event.target
  // O alvo pode ser um nó de texto (evento disparado por código): vale o elemento dele.
  if (target && target.nodeType !== 1) target = target.parentElement
  if (!node || !target || typeof target.closest !== 'function') return false
  const control = target.closest(CONTROL_INSIDE)
  return !!control && control !== node && node.contains(control)
}

// Trechos de fora: os nós (em ordem de documento) que não estão dentro de outro nó da lista.
export function annotationTargets(nodes) {
  const all = new Set(nodes)
  return nodes.filter((node) => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (all.has(parent)) return false
    }
    return true
  })
}

// Início do texto do trecho, cortado na palavra, com reticências quando passa do limite.
export function trechoInicio(node, max = ANOTAR_NOME_MAX) {
  let text = normalizeText(node && node.textContent)
  if (!text && node && typeof node.querySelector === 'function') {
    const img = node.querySelector('img[alt]')
    text = normalizeText(img && img.getAttribute('alt'))
  }
  if (!text) return 'trecho sem texto'
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`
}

export function trechoNome(node, { annotated = false } = {}) {
  return `${annotated ? 'Revisar anotação' : 'Anotar'}: ${trechoInicio(node)}`
}

// O trecho pode ser botão? Só p e blockquote, e sem nada focável dentro.
export function canBeButton(node) {
  const tag = String(node && node.tagName).toLowerCase()
  if (tag !== 'p' && tag !== 'blockquote') return false
  return !node.querySelector(FOCUSABLE_INSIDE)
}

// Liga o teclado no trecho. Pode ser chamada de novo no mesmo nó (a anotação foi salva e a
// pintura rodou de novo): troca o nome e a ação, sem perder o tabindex de antes.
export function enableAnnotationKeys(node, { annotated = false, onOpen } = {}) {
  if (!node) return
  if (!node.dataset.anotar) node.dataset[PREVIOUS_TABINDEX] = node.getAttribute('tabindex') ?? ''
  const button = canBeButton(node)
  node.dataset.anotar = button ? 'botao' : 'trecho'
  node.setAttribute('tabindex', '0')
  if (button) {
    node.setAttribute('role', 'button')
    node.setAttribute('aria-label', trechoNome(node, { annotated }))
    node.removeAttribute('aria-describedby')
  } else {
    node.removeAttribute('role')
    node.removeAttribute('aria-label')
    node.setAttribute('aria-describedby', annotated ? ANOTAR_DICA_ANOTADO_ID : ANOTAR_DICA_ID)
  }
  // Enter abre na hora, como um botão; Espaço abre ao soltar a tecla (também como um botão:
  // abrir ao apertar deixaria o soltar cair no primeiro botão do diálogo) e não rola a
  // página. Tecla vinda de um link ou campo dentro do trecho é dele (e o clique que o Enter
  // no link gera também: clickFromControlInside, no onclick do trecho).
  node.onkeydown = (event) => {
    if (event.target !== node || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat && onOpen) onOpen()
    } else if (SPACE_KEYS.has(event.key)) {
      event.preventDefault()
    }
  }
  node.onkeyup = (event) => {
    if (event.target !== node || event.altKey || event.ctrlKey || event.metaKey) return
    if (SPACE_KEYS.has(event.key)) {
      event.preventDefault()
      if (onOpen) onOpen()
    }
  }
}

// Desliga o teclado no trecho e devolve o tabindex que ele tinha antes (o -1 do link até o
// parágrafo, por exemplo). Nó que nunca foi ligado não muda.
export function disableAnnotationKeys(node) {
  if (!node || !node.dataset.anotar) return
  const previous = node.dataset[PREVIOUS_TABINDEX]
  if (previous) node.setAttribute('tabindex', previous)
  else node.removeAttribute('tabindex')
  if (node.dataset.anotar === 'botao') {
    node.removeAttribute('role')
    node.removeAttribute('aria-label')
  }
  node.removeAttribute('aria-describedby')
  node.onkeydown = null
  node.onkeyup = null
  delete node.dataset.anotar
  delete node.dataset[PREVIOUS_TABINDEX]
}
