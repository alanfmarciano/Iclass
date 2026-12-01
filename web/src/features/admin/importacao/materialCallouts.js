// Caixas de destaque de uma apostila HTML (fase 4, AG9b / G3-L1b; D14 do desenho G3;
// contrato C-G3-1): o conversor (materialConverter.js) pergunta aqui se um bloco é uma caixa
// de nota, dica, importante, atenção ou cuidado, e tira o rótulo repetido ("Atenção:"), que
// o leitor já escreve no título do aviso. Separado do conversor para ele não passar de 800
// linhas (regra R8).

const ELEMENT = 1
const TEXT = 3
const tagOf = (node) => (node && node.nodeType === ELEMENT ? node.localName.toLowerCase() : '')
const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Tipos de aviso do leitor (contentMarkdown.js, AVISOS) pelas classes da caixa. Cada classe
// conta inteira ('caixa-dica', 'callout-warning'), nunca uma palavra solta do meio dela
// ('key-points', 'success-story' e 'error-page-wrapper' não são caixas de destaque). As
// palavras fortes bastam sozinhas ('dica', 'warning'); as fracas ('info', 'key', 'error')
// só valem numa caixa ('alert-info', 'alert alert-danger', 'notification is-warning').
const CALLOUT_WORDS = {
  NOTE: { forte: ['nota', 'note', 'observacao', 'lembrete', 'curiosidade'], fraca: ['notes', 'info', 'informacao', 'information', 'obs', 'saiba', 'secondary', 'primary'] },
  TIP: { forte: ['dica', 'dicas', 'tip', 'tips', 'hint', 'sugestao'], fraca: ['success', 'sucesso'] },
  IMPORTANT: { forte: ['importante', 'important', 'essencial'], fraca: ['destaque', 'key'] },
  WARNING: { forte: ['atencao', 'warning'], fraca: ['warn'] },
  CAUTION: { forte: ['cuidado', 'caution', 'perigo', 'danger', 'proibido'], fraca: ['error', 'erro'] },
}
const CALLOUT_BY_WORD = new Map(Object.entries(CALLOUT_WORDS).flatMap(([type, { forte, fraca }]) => [
  ...forte.map((word) => [word, { type, forte: true }]),
  ...fraca.map((word) => [word, { type, forte: false }]),
]))
// Palavras de caixa ('alert', 'callout', 'box'...) e modificadores ('is-', 'bg-') que podem
// vir junto da palavra do tipo na mesma classe.
const BOX_WORDS = new Set(['alert', 'alerta', 'aviso', 'callout', 'admonition', 'box', 'caixa', 'bloco', 'quadro', 'notice', 'notification'])
const CLASS_MODIFIERS = new Set(['is', 'bg', 'bs', 'has'])
// Caixa sem tipo: 'alerta', 'alert' e 'aviso' viram atenção; as outras, nota.
const GENERIC_WARNING = new Set(['alerta', 'alert', 'aviso'])
const CALLOUT_TITLES = { NOTE: ['nota', 'note', 'observacao', 'obs', 'info'], TIP: ['dica', 'tip'], IMPORTANT: ['importante', 'important'], WARNING: ['atencao', 'aviso', 'warning', 'alerta'], CAUTION: ['cuidado', 'caution', 'perigo'] }
const CALLOUT_BLOCK_TAGS = new Set(['div', 'aside', 'section', 'blockquote', 'p'])
const LABEL_HOLDERS = new Set(['strong', 'b', 'em', 'i', 'span', 'p', 'div', 'h3', 'h4', 'h5', 'h6'])

// Tipo de aviso de uma caixa pela class, role e data-*; null quando não é caixa de destaque.
export function calloutTypeOf(el) {
  if (!CALLOUT_BLOCK_TAGS.has(tagOf(el))) return null
  // Seção inteira da página (com título grande ou tabela) não é caixa de destaque.
  if (el.querySelector('h1, h2, table') || (el.textContent || '').length > 3000) return null
  const declared = fold([el.getAttribute('data-callout'), el.getAttribute('data-type')].filter(Boolean).join(' ')).trim()
  if (CALLOUT_BY_WORD.has(declared)) return CALLOUT_BY_WORD.get(declared).type
  const tokens = fold(el.getAttribute('class')).split(/\s+/).map((token) => token.split(/[^a-z0-9]+/).filter(Boolean)).filter((parts) => parts.length)
  const isAffix = (part) => BOX_WORDS.has(part) || CLASS_MODIFIERS.has(part)
  // Classe que só diz "caixa" ('alert', 'callout', 'bs-callout').
  const boxClass = tokens.find((parts) => parts.every(isAffix) && parts.some((part) => BOX_WORDS.has(part)))
  for (const parts of tokens) {
    const rest = parts.filter((part) => !isAffix(part))
    const entry = rest.length === 1 ? CALLOUT_BY_WORD.get(rest[0]) : null
    if (entry && (entry.forte || boxClass || parts.some((part) => BOX_WORDS.has(part)))) return entry.type
  }
  const role = (el.getAttribute('role') || '').toLowerCase()
  if (role === 'note') return 'NOTE'
  if (role === 'alert' || (boxClass && boxClass.some((part) => GENERIC_WARNING.has(part)))) return 'WARNING'
  return boxClass ? 'NOTE' : null
}

// O rótulo repetido no começo da caixa ("Atenção:" numa caixa de atenção) sai: o leitor já
// escreve o título do aviso.
function firstLabel(box) {
  const walker = box.ownerDocument.createTreeWalker(box, 4)
  let node = walker.nextNode()
  while (node && !node.data.trim()) node = walker.nextNode()
  const match = node && /^\s*([\p{L}]+)\s*([:!.–—-]?)\s*/u.exec(node.data)
  if (!match) return null
  const type = Object.keys(CALLOUT_TITLES).find((key) => CALLOUT_TITLES[key].includes(fold(match[1])))
  return type ? { node, match, type } : null
}

// Caixa de nota ('alert-info') cujo rótulo diz outro tipo ("Dica:") fica com o tipo do rótulo.
export function labelType(box, type) {
  const label = firstLabel(box)
  return label && type === 'NOTE' ? label.type : type
}

export function dropCalloutLabel(box, type) {
  const label = firstLabel(box)
  if (!label || label.type !== type) return
  const { node, match } = label
  // O rótulo sozinho num elemento ('<strong>Dica:</strong>', '<h4>Atenção</h4>'): o elemento sai.
  for (let holder = node.parentElement; holder && holder !== box; holder = holder.parentElement) {
    if (!LABEL_HOLDERS.has(tagOf(holder))) break
    if (fold(holder.textContent).replace(/[^\p{L}]+/gu, '') === fold(match[1])) {
      const next = holder.nextSibling
      holder.remove()
      if (next && next.nodeType === TEXT) next.data = capitalized(next.data.replace(/^\s*[:!.–—-]?\s*/, ''))
      return
    }
  }
  if (!match[2]) return
  // "Atenção: em Python..." fica "Em Python...".
  node.data = capitalized(node.data.slice(match[0].length))
}

function capitalized(text) {
  return text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1)
}
