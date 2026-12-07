// Trechos de um texto em Markdown (fase 4, subetapa Atx; pendência do AG9b): o .md dividido
// como os blocos do HTML (p, h1, li, td) que o conversor de HTML usa (materialAccents.js),
// para o mesmo material dar o mesmo resultado em .md e em HTML. Usado pela correção dos
// acentos trocados e pelo aviso de cifrão ambíguo (materialText.js). Tudo em tempo linear
// (a linha com milhares de espaços, de barras ou de '<' não trava a importação).
//
// markdownPassages devolve [{ text, kind, row?, table?, html? }]; juntos, os textos dão o
// texto inteiro. kind:
// - 'passage': parágrafo, título, item de lista, célula de tabela (com row e table, os
//   números da linha e da tabela) e o texto entre as tags de bloco de um bloco HTML (com
//   html: true);
// - 'code': bloco cercado (``` ou ~~~, também dentro de item de lista e de citação), código
//   recuado (também dentro de item de lista e de citação), bloco HTML de <pre>, <script>,
//   <style> e <textarea>, comentário HTML e o <code>, <kbd>, <samp> e <pre> de dentro de um
//   bloco HTML;
// - 'sep': linha em branco, linha separadora da tabela, barras entre as células, os '>' da
//   citação antes de uma linha de tabela e as tags de bloco de um bloco HTML.
// splitCode separa o código de dentro de um trecho: `código` na linha (com qualquer número
// de crases, também em mais de uma linha, como no leitor) e o HTML escrito <code>, <kbd>,
// <samp> e <pre>, os mesmos elementos que o conversor de HTML trata como código.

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
// A tag que abre um elemento de código, lida bem na posição do '<' (lastIndex).
const CODE_TAG = /<(code|kbd|samp|pre)\b[^<>]*>/iy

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

// O caractere em `index` vem depois de um número ímpar de '\\' (está escapado no Markdown).
function escapedAt(text, index) {
  let count = 0
  while (index - count - 1 >= 0 && text[index - count - 1] === '\\') count += 1
  return count % 2 === 1
}

// As sequências de crases do texto ([{ start, length }]) e, para cada uma, a próxima com o
// mesmo tamanho (same) e com uma crase a menos (shorter, para a sequência que começa com uma
// crase escapada: '\\``a`' abre com uma crase só). Assim o código na linha é achado como no
// leitor (CommonMark): abre com N crases e fecha na próxima sequência de exatamente N, em
// tempo linear.
function backtickRuns(text) {
  const runs = []
  for (let index = text.indexOf('`'); index >= 0; index = text.indexOf('`', index)) {
    const start = index
    while (text[index] === '`') index += 1
    runs.push({ start, length: index - start, same: -1, shorter: -1 })
  }
  const nextOfLength = new Map()
  for (let position = runs.length - 1; position >= 0; position -= 1) {
    const run = runs[position]
    run.same = nextOfLength.get(run.length) ?? -1
    run.shorter = nextOfLength.get(run.length - 1) ?? -1
    nextOfLength.set(run.length, position)
  }
  return runs
}

// O texto em pedaços: índices pares são texto, ímpares são código (`código`, com qualquer
// número de crases e também em mais de uma linha, e os elementos <code>, <kbd>, <samp> e
// <pre> escritos em HTML). Juntos, dão o texto inteiro. O primeiro que aparece ganha, como
// no leitor: a tag dentro de `código` é código, e a crase dentro de <code> também. A crase e
// o '<' escapados com '\\' são texto. A sequência de crases sem par é texto.
export function splitCode(text) {
  const value = String(text ?? '')
  if (!value.includes('`') && !value.includes('<')) return [value]
  const lower = value.toLowerCase()
  const runs = backtickRuns(value)
  const parts = []
  let last = 0
  let position = 0
  let next = 0 // próxima sequência de crases ainda não vista
  const code = (start, end) => {
    parts.push(value.slice(last, start), value.slice(start, end))
    last = end
    position = end
  }
  while (position < value.length) {
    while (next < runs.length && runs[next].start < position) next += 1
    const tag = value.indexOf('<', position)
    const run = runs[next]
    if (!run && tag < 0) break
    if (run && (tag < 0 || run.start < tag)) {
      next += 1
      const escaped = escapedAt(value, run.start)
      const close = escaped ? (run.length > 1 ? run.shorter : -1) : run.same
      if (close >= 0) code(run.start + (escaped ? 1 : 0), runs[close].start + runs[close].length)
      else position = run.start + run.length
      continue
    }
    CODE_TAG.lastIndex = tag
    const match = escapedAt(value, tag) ? null : CODE_TAG.exec(value)
    if (match) code(tag, codeElementEnd(value, lower, match[1].toLowerCase(), tag + match[0].length))
    else position = tag + 1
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

// Linha separadora do cabeçalho de uma tabela ('| :--- | ---: |'), também dentro de citação
// ('> | --- | --- |').
function isTableSeparator(body) {
  if (!body || !body.includes('|') || !body.includes('-')) return false
  const cells = lineStart(body).trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
}

// Colunas do começo da linha: base, logo depois dos '>' da citação (cada um com até 3
// espaços antes e 1 depois), e indent, a do primeiro caractere que não é espaço (o tab vai
// até a próxima coluna múltipla de 4). Sem citação, base é 0.
function lineColumns(body) {
  let index = 0
  let base = 0
  for (;;) {
    let spaces = 0
    while (spaces < 3 && body[index + spaces] === ' ') spaces += 1
    if (body[index + spaces] !== '>') break
    index += spaces + 1
    if (body[index] === ' ') index += 1
    base = index
  }
  let indent = index
  while (body[index] === ' ' || body[index] === '\t') {
    indent += body[index] === '\t' ? 4 - (indent % 4) : 1
    index += 1
  }
  return { base, indent }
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

// O texto de um bloco HTML em trechos: o texto entre as tags de bloco (com row e table, os
// números da linha e da tabela, dentro de <td> e <th>), o código e as tags.
function htmlBlockPieces(text, push, nextRow, nextTable) {
  const lower = text.toLowerCase()
  let last = 0
  let row
  let table
  let cell = false
  const passage = (value) => push(value, 'passage', { html: true, ...(cell && row !== undefined ? { row, table } : {}) })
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
      else if (name === 'table') {
        row = undefined
        table = match[2] ? undefined : nextTable()
      }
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
  let tables = 0
  const nextRow = () => { rows += 1; return rows }
  const nextTable = () => { tables += 1; return tables }
  const push = (text, kind, extra) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.kind === kind && kind !== 'passage') last.text += text
    else out.push({ text, kind, ...extra })
  }
  let passage = ''
  let html = null // bloco HTML aberto: { end } ou { blank: true }
  const flush = () => {
    if (html && html.blank) htmlBlockPieces(passage, push, nextRow, nextTable)
    else push(passage, 'passage')
    passage = ''
  }
  let fence = null
  const lists = [] // colunas do texto dos itens de lista abertos (o de dentro por último)
  let row = null // número da linha de tabela atual (null fora de tabela)
  let table = null // número da tabela atual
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
    // Fora de parágrafo, a linha menos recuada que o texto de um item de lista fecha o item.
    const { base, indent } = lineColumns(body)
    if (!passage || LIST_MARKER.test(start) || HEADING_MARKER.test(start)) {
      while (lists.length && lists[lists.length - 1] > indent) lists.pop()
    }
    const list = lists.length ? lists[lists.length - 1] : null
    const fenceOpen = fenceAt(body, list === null ? 3 : list + 3)
    if (fenceOpen && !(fenceOpen.char === '`' && fenceOpen.rest.includes('`'))) {
      flush()
      row = null
      fence = { char: fenceOpen.char, length: fenceOpen.length, maxIndent: list === null ? 3 : list + 3 }
      push(line, 'code')
      return
    }
    // Código recuado: quatro espaços (ou tab) a mais que o texto da citação ou do item de
    // lista em que a linha está ('- Passo:', linha em branco e o código com seis espaços;
    // '>     código'), fora de parágrafo, como no leitor.
    if (!passage && indent >= Math.max(base, list ?? 0) + 4) { push(line, 'code'); return }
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
    // Tabela (também dentro de citação): o cabeçalho (a linha antes da separadora) e as
    // linhas com '|' seguidas depois dela, até a linha em branco. Cada célula é um trecho; a
    // barra escrita com '\' fica dentro da célula, e os '>' da citação ficam de fora.
    const header = row === null && body.includes('|') && isTableSeparator(bodies[index + 1])
    if (header || (row !== null && body.includes('|'))) {
      flush()
      if (row !== null && isTableSeparator(body) && !header) { push(line, 'sep'); return }
      if (header) table = nextTable()
      row = nextRow()
      const cell = { row, table }
      const rest = lineStart(line)
      push(line.slice(0, line.length - rest.length), 'sep')
      rest.split(/((?<!\\)\||\r?\n$)/).forEach((part, position) => push(part, position % 2 ? 'sep' : 'passage', position % 2 ? undefined : cell))
      return
    }
    row = null
    if (HEADING_MARKER.test(start)) { flush(); push(line, 'passage'); return }
    if (LIST_MARKER.test(start)) { flush(); lists.push(listContentColumn(body)) }
    passage += line
  })
  flush()
  return out
}
