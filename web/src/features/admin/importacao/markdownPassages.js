// Trechos de um texto em Markdown (fase 4, subetapa Atx; pendência do AG9b): o .md dividido
// como os blocos do HTML (p, h1, li, td) que o conversor de HTML usa (materialAccents.js),
// para o mesmo material dar o mesmo resultado em .md e em HTML. Usado pela correção dos
// acentos trocados e pelo aviso de cifrão ambíguo (materialText.js). Tudo em tempo linear
// (a linha com milhares de espaços, de barras ou de '<' não trava a importação).
//
// markdownPassages devolve [{ text, kind, row?, html? }]; juntos, os textos dão o texto
// inteiro. kind:
// - 'passage': parágrafo, título, item de lista, célula de tabela (com row, o número da
//   linha da tabela) e o texto entre as tags de bloco de um bloco HTML (com html: true);
// - 'code': bloco cercado (``` ou ~~~, também dentro de item de lista e de citação), código
//   recuado, bloco HTML de <pre>, <script>, <style> e <textarea>, comentário HTML e o
//   <code>, <kbd>, <samp> e <pre> de dentro de um bloco HTML;
// - 'sep': linha em branco, linha separadora da tabela, barras entre as células e as tags de
//   bloco de um bloco HTML.
// splitCode separa o código de dentro de um trecho: `código` na linha e o HTML escrito
// <code>, <kbd>, <samp> e <pre>, os mesmos elementos que o conversor de HTML trata como código.

const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/
const HEADING_MARKER = /^#{1,6}(?:[ \t]|$)/
const FENCE_MARK = /^(`{3,}|~{3,})/

// Blocos HTML do CommonMark (os que o leitor, pelo marked, não lê como Markdown): tipo 1
// (pre, script, style, textarea) até a tag que fecha; tipos 2 a 5 (comentário, <?, <!X,
// CDATA) até o fim deles; tipo 6 (tag de bloco) e tipo 7 (uma tag completa sozinha na
// linha, que não interrompe parágrafo) até a linha em branco.
const BLOCK_TAGS = 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul'
const HTML_RAW_BLOCKS = [
  [/^<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
]
const HTML_BLOCK_6 = new RegExp(`^</?(?:${BLOCK_TAGS})(?:\\s|/?>|$)`, 'i')
const HTML_BLOCK_7 = /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/
// Dentro de um bloco HTML: o elemento de código ou a tag de bloco (o texto entre elas é um
// trecho, como o bloco mais próximo no conversor de HTML).
const HTML_PIECE = new RegExp(`<(code|kbd|samp|pre)\\b[^<>]*>|<(/?)(${BLOCK_TAGS})\\b[^<>]*>`, 'gi')
const CODE_PIECE = /`[^`\n]*`|<(code|kbd|samp|pre)\b[^<>]*>/gi

// Início de bloco HTML na linha (já sem o recuo e sem os '>' da citação): { end } (RegExp
// que fecha os tipos 1 a 5), { blank: true } (tipos 6 e 7, até a linha em branco) ou null.
// O tipo 7 só conta no começo de um trecho (inParagraph falso).
export function htmlBlockStart(start, inParagraph = false) {
  if (start.charAt(0) !== '<') return null
  const raw = HTML_RAW_BLOCKS.find(([open]) => open.test(start))
  if (raw) return { end: raw[1] }
  if (HTML_BLOCK_6.test(start) || (!inParagraph && start.length < 4000 && HTML_BLOCK_7.test(start))) return { blank: true }
  return null
}

// O fim (índice depois de '>') do elemento de código aberto em `from` (o que vem depois da
// tag de abrir), ou o fim do texto quando ele não fecha (como no navegador, que estende o
// elemento até o fim do bloco).
function codeElementEnd(text, lower, name, from) {
  const close = lower.indexOf(`</${name}`, from)
  if (close < 0) return text.length
  const gt = text.indexOf('>', close)
  return gt < 0 ? text.length : gt + 1
}

// O texto em pedaços: índices pares são texto, ímpares são código (`código` e os elementos
// <code>, <kbd>, <samp> e <pre> escritos em HTML). Juntos, dão o texto inteiro.
export function splitCode(text) {
  const value = String(text ?? '')
  if (!value.includes('`') && !value.includes('<')) return [value]
  const lower = value.toLowerCase()
  const parts = []
  let last = 0
  CODE_PIECE.lastIndex = 0
  for (let match = CODE_PIECE.exec(value); match; match = CODE_PIECE.exec(value)) {
    const end = match[1] ? codeElementEnd(value, lower, match[1].toLowerCase(), match.index + match[0].length) : match.index + match[0].length
    parts.push(value.slice(last, match.index), value.slice(match.index, end))
    last = end
    CODE_PIECE.lastIndex = end
  }
  parts.push(value.slice(last))
  return parts
}

// A linha sem o recuo e sem os '>' da citação (sem expressão regular: linha com milhares de
// espaços custa tempo linear).
export function lineStart(body) {
  let index = 0
  while (index < body.length && (body[index] === ' ' || body[index] === '\t' || body[index] === '>')) index += 1
  return body.slice(index)
}

// Linha separadora do cabeçalho de uma tabela ('| :--- | ---: |').
function isTableSeparator(body) {
  if (!body || !body.includes('|') || !body.includes('-')) return false
  const cells = body.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
}

// Cerca de código na linha: { char, length, indent } ou null. Os '>' da citação saem antes;
// o recuo vale até 3 espaços, ou até 3 a mais que o texto do item de lista em que ela está
// ('10. Passo:' e a cerca com 4 espaços na linha de baixo).
function fenceAt(body, maxIndent) {
  let index = 0
  let quote = true
  while (quote) {
    let spaces = 0
    while (spaces < 3 && body[index + spaces] === ' ') spaces += 1
    quote = body[index + spaces] === '>'
    if (quote) index += spaces + 1 + (body[index + spaces + 1] === ' ' ? 1 : 0)
  }
  let indent = 0
  while (body[index] === ' ' || body[index] === '\t') {
    indent += body[index] === '\t' ? 4 - (indent % 4) : 1
    index += 1
  }
  if (indent > maxIndent) return null
  const match = FENCE_MARK.exec(body.slice(index, index + 4096))
  if (!match) return null
  return { char: match[1][0], length: match[1].length, rest: body.slice(index + match[0].length) }
}

// Coluna do texto de um item de lista ('- a' dá 2; '10. a' dá 4).
function listContentColumn(body) {
  let index = 0
  while (body[index] === ' ' || body[index] === '>') index += 1
  const marker = /^(?:[-*+]|\d{1,9}[.)])/.exec(body.slice(index, index + 12))
  index += marker ? marker[0].length : 0
  let spaces = 0
  while (spaces < 5 && body[index + spaces] === ' ') spaces += 1
  return index + (spaces >= 1 && spaces <= 4 ? spaces : 1)
}

// O texto de um bloco HTML em trechos: o texto entre as tags de bloco (com row, o número da
// linha da tabela, dentro de <td> e <th>), o código e as tags.
function htmlBlockPieces(text, push, nextRow) {
  const lower = text.toLowerCase()
  let last = 0
  let row
  let cell = false
  const passage = (value) => push(value, 'passage', { html: true, ...(cell && row !== undefined ? { row } : {}) })
  HTML_PIECE.lastIndex = 0
  for (let match = HTML_PIECE.exec(text); match; match = HTML_PIECE.exec(text)) {
    passage(text.slice(last, match.index))
    let end = match.index + match[0].length
    if (match[1]) {
      end = codeElementEnd(text, lower, match[1].toLowerCase(), end)
      push(text.slice(match.index, end), 'code')
    } else {
      const name = match[3].toLowerCase()
      if (name === 'tr') row = match[2] ? undefined : nextRow()
      else if (name === 'table') row = undefined
      cell = (name === 'td' || name === 'th') && !match[2]
      push(match[0], 'sep')
    }
    last = end
    HTML_PIECE.lastIndex = end
  }
  passage(text.slice(last))
}

export function markdownPassages(markdown) {
  const lines = String(markdown ?? '').split(/(?<=\n)/)
  const bodies = lines.map((line) => line.replace(/\r?\n$/, ''))
  const out = []
  let rows = 0
  const nextRow = () => { rows += 1; return rows }
  const push = (text, kind, extra) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.kind === kind && kind !== 'passage') last.text += text
    else out.push({ text, kind, ...extra })
  }
  let passage = ''
  let html = null // bloco HTML aberto: { end } ou { blank: true }
  const flush = () => {
    if (html && html.blank) htmlBlockPieces(passage, push, nextRow)
    else push(passage, 'passage')
    passage = ''
  }
  let fence = null
  let list = null // coluna do texto do último item de lista
  let row = null // número da linha de tabela atual (null fora de tabela)
  lines.forEach((line, index) => {
    const body = bodies[index]
    if (fence) {
      push(line, 'code')
      const close = fenceAt(body, fence.maxIndent)
      if (close && close.char === fence.char && close.length >= fence.length && !close.rest.trim()) fence = null
      return
    }
    if (html && html.end) {
      push(line, 'code')
      if (html.end.test(body)) html = null
      return
    }
    const start = lineStart(body)
    if (!start) { flush(); html = null; row = null; push(line, 'sep'); return }
    if (html) { passage += line; return }
    const fenceOpen = fenceAt(body, list === null ? 3 : list + 3)
    if (fenceOpen && !(fenceOpen.char === '`' && fenceOpen.rest.includes('`'))) {
      flush()
      row = null
      fence = { char: fenceOpen.char, length: fenceOpen.length, maxIndent: list === null ? 3 : list + 3 }
      push(line, 'code')
      return
    }
    // Código recuado (quatro espaços ou tab) fora de parágrafo e de lista.
    if (!passage && list === null && /^(?: {4}|\t)/.test(body)) { push(line, 'code'); return }
    const htmlStart = /^ {0,3}</.test(body) || body.trimStart().startsWith('>') ? htmlBlockStart(start, !!passage) : null
    if (htmlStart) {
      flush()
      row = null
      if (htmlStart.end) {
        push(line, 'code')
        if (!htmlStart.end.test(start.slice(1))) html = htmlStart
        return
      }
      html = htmlStart
      passage = line
      return
    }
    // Tabela: o cabeçalho (a linha antes da separadora) e as linhas com '|' seguidas depois
    // dela, até a linha em branco. Cada célula é um trecho; a barra escrita com '\' fica
    // dentro da célula.
    const header = row === null && body.includes('|') && isTableSeparator(bodies[index + 1])
    if (header || (row !== null && body.includes('|'))) {
      flush()
      if (row !== null && isTableSeparator(body) && !header) { push(line, 'sep'); return }
      row = nextRow()
      const cellRow = row
      line.split(/((?<!\\)\||\r?\n$)/).forEach((part, position) => push(part, position % 2 ? 'sep' : 'passage', position % 2 ? undefined : { row: cellRow }))
      return
    }
    row = null
    if (HEADING_MARKER.test(start)) { flush(); list = null; push(line, 'passage'); return }
    if (LIST_MARKER.test(start)) { flush(); list = listContentColumn(body) } else if (!passage && !/^[ \t]/.test(body)) list = null
    passage += line
  })
  flush()
  return out
}
