import { marked } from 'marked'
import { markdownToHtml, resolveContentUrl, stripFileAccess } from './contentMarkdown'
import { findBlockMath, findInlineMath } from './mathSubset'

// Editor sem perda (fase 4, AG8; L4U e CRIT-10, D11 e contrato C-G3-2 do G3).
//
// htmlToMarkdown(root) volta do HTML do editor visual (o markdownToHtml do modo padrão,
// com o que o professor mudou) para o Markdown da apostila. O conversor antigo
// (contentMarkdown.js até o AG7) apagava tabelas, a linguagem dos blocos de código, os
// títulos h4 a h6, a linha horizontal, o riscado e os 141 <details> das apostilas atuais:
// abrir e salvar no modo visual estragava a apostila. Aqui:
// - Markdown do GitHub quando ele diz a mesma coisa: tabela (com o alinhamento das
//   colunas), cerca de código com a linguagem (```python), # a ######, ---, ~~riscado~~,
//   listas (aninhadas, numeradas a partir de N, com caixa de tarefa, "juntas" ou com linha
//   em branco entre os itens), citação, imagem e link com título, código entre crases
//   (também com crase dentro);
// - HTML cru, como estava, para o que o Markdown não diz: <details>/<summary>, <sub>,
//   <sup>, <kbd>, <mark>, tabela com colspan/rowspan, legenda ou célula com bloco dentro,
//   elemento com atributo (class, id, width...) e qualquer elemento desconhecido. Dentro de
//   um bloco cru com blocos dentro (o <details>), o texto continua em Markdown;
// - o texto é escapado só quando o Markdown o leria diferente ('2*3*4', '&copy;', '1.' no
//   começo da linha, '[1]:'); o '$' das fórmulas fica como está (a fórmula é do leitor).
// A sessão do instrutor (?access=) sai dos links e imagens de arquivo, como antes.
// O que o editor do navegador faz também volta certo: o Enter no bloco de código (<br> ou
// <div> por linha) vira linha nova, negritos vizinhos ('<b>Rede</b><b>s</b>') saem juntos e
// o <details> aberto na tela para editar a resposta volta como veio do arquivo
// (markEditorState).
//
// roundTripSafe(markdown) diz se a ida e volta pelo editor visual mantém a apostila: o que
// o aluno vê (markdownToHtml no modo leitor) e o modo padrão têm de sair iguais antes e
// depois, e nada que o editor visual não mostra (comentário <!-- -->, <iframe>, <svg>...)
// pode estar no texto. Quando não mantém, o Editor abre em Markdown e desliga o Visual.

const TEXT_NODE = 3
const ELEMENT_NODE = 1

// Elementos de linha (ficam dentro de um parágrafo). O resto é bloco.
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i',
  'img', 'input', 'ins', 'kbd', 'label', 'mark', 'math', 'q', 's', 'samp', 'small', 'span',
  'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr',
])
// Blocos do HTML que o CommonMark reconhece numa linha que começa com eles (tipo 6): o bloco
// cru vai até a linha em branco, e o conteúdo pode vir na mesma linha da tag.
const HTML_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'caption', 'center', 'col', 'colgroup', 'dd',
  'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer',
  'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'legend', 'li', 'main', 'menu',
  'nav', 'ol', 'optgroup', 'option', 'p', 'search', 'section', 'summary', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
])
const VOID_TAGS = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'source', 'track', 'wbr'])
// Que entram logo depois da tag de abrir do bloco cru, também cruas (o título do <details>).
const LEADING_RAW_CHILDREN = new Set(['summary', 'legend'])

// Atributos que o Markdown escreve (o resto obriga o HTML cru). loading e decoding da imagem
// e alt="" são postos pelo próprio markdownToHtml.
const MARKDOWN_ATTRS = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'loading', 'decoding'],
  ol: ['start'],
  th: ['align'],
  td: ['align'],
}
const TABLE_SCROLL_CLASS = 'tabela-rolagem'
const TABLE_SCROLL_ATTRS = ['class', 'role', 'tabindex', 'aria-label']

const PUNCT_RE = /[\p{P}\p{S}]/u
const SPACE_RE = /\s/

function tagOf(node) {
  return node && node.nodeType === ELEMENT_NODE ? node.tagName.toLowerCase() : ''
}

function onlyAttrs(el, allowed = []) {
  return Array.from(el.attributes).every((attr) => allowed.includes(attr.name.toLowerCase()))
}

function isInline(node) {
  return node.nodeType === TEXT_NODE || INLINE_TAGS.has(tagOf(node))
}

function isBlank(node) {
  return node.nodeType === TEXT_NODE && !node.data.trim()
}

// Caixa de rolagem que o markdownToHtml põe em volta da tabela: some na volta.
function isTableScrollBox(el) {
  if (tagOf(el) !== 'div' || !el.classList.contains(TABLE_SCROLL_CLASS) || !onlyAttrs(el, TABLE_SCROLL_ATTRS)) return false
  const children = Array.from(el.childNodes).filter((node) => !isBlank(node))
  return children.length === 1 && tagOf(children[0]) === 'table'
}

// ---------------------------------------------------------------------------------------
// Endereços

function srcForMarkdown(src) {
  if (!src) return ''
  try {
    const url = new URL(src, window.location.origin)
    if (url.origin === window.location.origin) return stripFileAccess(`${url.pathname}${url.search}${url.hash}`)
  } catch {}
  return src
}

// Link do texto: endereço absoluto do próprio site vira caminho; âncora (#), mailto e
// caminho relativo ficam como estão. Em qualquer caso a sessão sai do link de arquivo.
function hrefForMarkdown(href) {
  const value = String(href || '')
  if (/^https?:/i.test(value)) return srcForMarkdown(value)
  return stripFileAccess(value)
}

function destination(url) {
  const value = String(url || '')
  if (!value) return '<>'
  let depth = 0
  let balanced = true
  for (const char of value) {
    if (char === '(') depth += 1
    else if (char === ')') { depth -= 1; if (depth < 0) balanced = false }
  }
  if (/[\s<>]/.test(value) || !balanced || depth !== 0) return `<${value.replace(/([<>\\])/g, '\\$1')}>`
  return value.replace(/\\(?=[\p{P}\p{S}])/gu, '\\\\')
}

function titlePart(title) {
  if (!title) return ''
  return ` "${String(title).replace(/(["\\])/g, '\\$1')}"`
}

// ---------------------------------------------------------------------------------------
// HTML cru

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function openTag(el) {
  const attrs = Array.from(el.attributes).map((attr) => (attr.value === '' ? ` ${attr.name}` : ` ${attr.name}="${escapeAttr(attr.value)}"`)).join('')
  return `<${tagOf(el)}${attrs}>`
}

// Estado da tela do editor que não é da apostila. Abrir um <details> no editor (clicar no
// "Ver resposta" para editar a resposta) põe o atributo open nele; salvo assim, o aluno
// passaria a ver a resposta já aberta. markEditorState(root) anota, ao carregar o editor,
// se cada <details> veio aberto do arquivo; na volta vale o que veio do arquivo e a anotação
// some. <details> sem a anotação (colado de fora) fica como está.
const DETAILS_OPEN_MARK = 'data-iclass-aberto'

export function markEditorState(root) {
  if (!root?.querySelectorAll) return
  root.querySelectorAll('details').forEach((details) => {
    if (!details.hasAttribute(DETAILS_OPEN_MARK)) details.setAttribute(DETAILS_OPEN_MARK, details.hasAttribute('open') ? '1' : '0')
  })
}

function restoreMarkedState(holder) {
  holder.querySelectorAll(`details[${DETAILS_OPEN_MARK}]`).forEach((details) => {
    if (details.getAttribute(DETAILS_OPEN_MARK) === '1') details.setAttribute('open', '')
    else details.removeAttribute('open')
    details.removeAttribute(DETAILS_OPEN_MARK)
  })
}

// Cópia do elemento sem o que o markdownToHtml acrescenta (caixa da tabela, loading e
// decoding da imagem), sem a sessão do instrutor nos endereços de arquivo e sem o estado da
// tela do editor (<details> aberto).
function cleanClone(el) {
  const clone = el.cloneNode(true)
  const holder = el.ownerDocument.createElement('div')
  holder.appendChild(clone)
  restoreMarkedState(holder)
  holder.querySelectorAll(`div.${TABLE_SCROLL_CLASS}`).forEach((box) => {
    if (isTableScrollBox(box)) box.replaceWith(...Array.from(box.childNodes))
  })
  holder.querySelectorAll('img').forEach((img) => {
    if (img.hasAttribute('src')) img.setAttribute('src', srcForMarkdown(img.getAttribute('src')))
    img.removeAttribute('loading')
    img.removeAttribute('decoding')
  })
  holder.querySelectorAll('a[href]').forEach((anchor) => anchor.setAttribute('href', hrefForMarkdown(anchor.getAttribute('href'))))
  return holder.firstChild
}

// Linha em branco encerra o bloco cru: dentro dele, as linhas em branco viram uma quebra.
function withoutBlankLines(html) {
  return html.replace(/\n[ \t]*(?:\n[ \t]*)+/g, '\n')
}

function rawOuter(el) {
  const html = cleanClone(el).outerHTML
  return tagOf(el) === 'pre' ? html : withoutBlankLines(html)
}

// ---------------------------------------------------------------------------------------
// Texto

let probe = null
function probeElement() {
  if (!probe || probe.ownerDocument !== document) probe = document.createElement('template')
  return probe
}

// O Markdown lê este texto exatamente como ele é (nenhuma ênfase, link, entidade, HTML)?
function isLiteral(text) {
  if (!text) return true
  const html = marked.parseInline(text, { gfm: true, breaks: false })
  const tpl = probeElement()
  tpl.innerHTML = html
  const nodes = tpl.content.childNodes
  return nodes.length === 1 && nodes[0].nodeType === TEXT_NODE && nodes[0].data === text
}

// Trechos de fórmula ($...$, $$...$$) ficam sem barra: a fórmula é lida do texto cru pelo
// leitor, e '\_' ou '\\' mudariam o que ela mostra. Só conta como fórmula o que o leitor lê
// como fórmula (a regra do cifrão do mathSubset.js, a mesma do markdownToHtml): o trecho
// entre dois 'R$' ('R$ 10 a fórmula =B2*C2*D2 dá R$ 30') é texto e continua escapado, senão
// os '*' da fórmula de planilha virariam itálico para o aluno.
const ESCAPE_CHAR_RE = /[\\`*_[\]<>&~|]/
const NBSP = ' '
const NBSP_RE = / /g

// Espaço fixo (&nbsp;, U+00A0) entre duas letras ou sinais ('10&nbsp;km', 'R$&nbsp;10') é
// do texto e fica. O que o editor do navegador põe sozinho (no fim do texto, junto de
// outro espaço, para mostrar dois espaços seguidos) vira espaço comum.
function keptNbsp(text, index) {
  return text.charAt(index) === NBSP && index > 0 && index < text.length - 1
    && /\S/.test(text.charAt(index - 1)) && /\S/.test(text.charAt(index + 1))
}

function plainChunk(text, start, end, escape) {
  let out = ''
  for (let index = start; index < end; index += 1) {
    const char = text.charAt(index)
    if (char === NBSP) out += keptNbsp(text, index) ? '&nbsp;' : ' '
    else if (escape && ESCAPE_CHAR_RE.test(char)) out += `\\${char}`
    else out += char
  }
  return out
}

// Fórmula que o leitor leria começando no '$' de `index`. prev é o caractere do Markdown
// logo antes dele (o leitor olha esse caractere para decidir se o '$' abre fórmula).
function mathAt(spaced, index, prev) {
  if (index === 0 && !prev) {
    const block = findBlockMath(spaced)
    if (block && block.raw.trimEnd().length === spaced.trimEnd().length) return spaced.trimEnd()
  }
  const found = findInlineMath(spaced.slice(index), prev)
  return found ? found.raw : ''
}

// prevChar é o último caractere do Markdown que vem antes deste texto no parágrafo.
function escapeOutsideMath(text, escape, prevChar = '') {
  const spaced = text.replace(NBSP_RE, ' ')
  let out = ''
  let last = 0
  let index = spaced.indexOf('$')
  while (index >= 0) {
    const prefix = plainChunk(text, last, index, escape)
    const prev = prefix ? prefix.slice(-1) : (out ? out.slice(-1) : prevChar)
    const raw = mathAt(spaced, index, prev)
    if (raw) {
      out += prefix + raw
      last = index + raw.length
      index = spaced.indexOf('$', last)
    } else {
      // Como no leitor: o '$' seguinte (o segundo de '$$') ainda pode abrir uma fórmula.
      index = spaced.indexOf('$', index + 1)
    }
  }
  return out + plainChunk(text, last, text.length, escape)
}

function textToMarkdown(raw, ctx) {
  let text = raw
  if (ctx.oneLine) text = text.replace(/[ \t\r\n\f ]*\n[ \t\r\n\f ]*/g, ' ')
  else text = text.replace(/[ \t ]*\n[ \t ]*/g, '\n')
  if (!text) return ''
  const keepsNbsp = Array.from(text).some((char, index) => keptNbsp(text, index))
  const literal = !keepsNbsp && isLiteral(text.replace(NBSP_RE, ' '))
  let out = escapeOutsideMath(text, !literal, ctx.prevChar || '')
  // Colchete solto dentro do texto de um link fecharia o link antes da hora.
  if (ctx.inLink) out = out.replace(/(^|[^\\])([[\]])/g, '$1\\$2')
  return out
}

function codeSpan(text, ctx) {
  const value = String(text || '').replace(/\n/g, ' ')
  if (!value) return ''
  const runs = value.match(/`+/g) || []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(longest + 1)
  const pad = /^`|`$/.test(value) || (/^ .*[^ ].* $/.test(value)) ? ' ' : ''
  let out = `${fence}${pad}${value}${pad}${fence}`
  if (ctx.inTable) out = out.replace(/\|/g, '\\|')
  return out
}

function lastChar(node) {
  const text = node ? node.textContent || '' : ''
  return text ? text.slice(-1) : ''
}

function firstChar(node) {
  const text = node ? node.textContent || '' : ''
  return text ? text.charAt(0) : ''
}

function boundaryOk(char) {
  return !char || SPACE_RE.test(char) || PUNCT_RE.test(char)
}

// Ênfase que o Markdown escreve com sinais: <strong>/<b> = '**', <em>/<i> = '*',
// <del>/<s>/<strike> = '~~' (só sem atributo).
const DELIMITERS = { strong: '**', b: '**', em: '*', i: '*', del: '~~', s: '~~', strike: '~~' }

function delimiterOf(node) {
  const tag = tagOf(node)
  return tag && DELIMITERS[tag] && onlyAttrs(node) ? DELIMITERS[tag] : ''
}

// '**' e '~~' só valem se o Markdown os enxerga como abre e fecha (regra de "flanco" do
// CommonMark). Quando não (como em 'a**.b.**c'), sai a tag crua (<strong>, <em>, <del>).
// group são elementos vizinhos da mesma ênfase ('<b>Rede</b><b>s</b>', que o editor do
// navegador produz): saem juntos, '**Redes**', e não '**Rede****s**' (o aluno leria os
// asteriscos).
// Ênfase dentro da mesma ênfase ('<strong>a<b>b</b></strong>', de HTML colado de fora)
// sai com a tag crua: '**a**b****' mostraria os asteriscos ao aluno.
function delimited(group, delim, ctx, forceRaw = false) {
  const first = group[0]
  const last = group[group.length - 1]
  const innerCtx = { ...ctx, delims: [...(ctx.delims || []), delim] }
  const inner = group.map((el) => serializeInline(el.childNodes, innerCtx)).join('')
  if (!inner.trim()) return inner
  const lead = /^\s*/.exec(inner)[0]
  const trail = /\s*$/.exec(inner)[0]
  const core = inner.slice(lead.length, inner.length - trail.length)
  const before = lead ? ' ' : lastChar(first.previousSibling)
  const after = trail ? ' ' : firstChar(last.nextSibling)
  const opens = !PUNCT_RE.test(core.charAt(0)) || boundaryOk(before)
  const closes = !PUNCT_RE.test(core.slice(-1)) || boundaryOk(after)
  const tag = tagOf(first)
  if (!forceRaw && opens && closes) return `${lead}${delim}${core}${delim}${trail}`
  return `${lead}<${tag}>${core}</${tag}>${trail}`
}

function rawInline(el, ctx) {
  if (VOID_TAGS.has(tagOf(el))) return rawOuter(el)
  return `${openTag(cleanClone(el))}${serializeInline(el.childNodes, ctx)}</${tagOf(el)}>`
}

function serializeImage(img) {
  if (!onlyAttrs(img, MARKDOWN_ATTRS.img)) return rawOuter(img)
  const alt = (img.getAttribute('alt') || '').replace(/[\\[\]`*_<>&!]/g, '\\$&').replace(/\s*\n\s*/g, ' ')
  return `![${alt}](${destination(srcForMarkdown(img.getAttribute('src') || ''))}${titlePart(img.getAttribute('title'))})`
}

function serializeLink(anchor, ctx) {
  if (!anchor.hasAttribute('href') || !onlyAttrs(anchor, MARKDOWN_ATTRS.a)) return rawInline(anchor, ctx)
  const href = hrefForMarkdown(anchor.getAttribute('href'))
  const title = anchor.getAttribute('title')
  const text = anchor.textContent || ''
  const onlyText = Array.from(anchor.childNodes).every((node) => node.nodeType === TEXT_NODE)
  // Link automático: <https://...> e <nome@escola.com>.
  if (!title && onlyText && text && !/[\s<>]/.test(text)) {
    if (href === text && /^https?:\/\//i.test(href)) return `<${href}>`
    if (href === `mailto:${text}` && /^[^@\s]+@[^@\s]+$/.test(text)) return `<${text}>`
  }
  const label = serializeInline(anchor.childNodes, { ...ctx, inLink: true }).replace(/\s*\n\s*/g, ' ').trim()
  return `[${label}](${destination(href)}${titlePart(title)})`
}

function serializeInlineNode(node, ctx) {
  if (node.nodeType === TEXT_NODE) return textToMarkdown(node.data, ctx)
  if (node.nodeType !== ELEMENT_NODE) return ''
  const tag = tagOf(node)
  if (!INLINE_TAGS.has(tag)) {
    // Bloco dentro de uma linha (editor que juntou um <div> no meio do texto): cru.
    return rawOuter(node).replace(/\n+/g, ' ')
  }
  if (tag === 'br') return '<br>'
  if (tag === 'img') return serializeImage(node)
  if (tag === 'a') return serializeLink(node, ctx)
  const plain = onlyAttrs(node)
  const delim = delimiterOf(node)
  if (delim) return delimited([node], delim, ctx)
  if (plain && tag === 'code') return codeSpan(codeText(node), ctx)
  // <span> e <font> sem atributo vêm do editor do navegador: só o conteúdo fica.
  if (plain && (tag === 'span' || tag === 'font')) return serializeInline(node.childNodes, ctx)
  return rawInline(node, ctx)
}

const ODD_BACKSLASH_END_RE = /(^|[^\\])(?:\\\\)*\\$/
const ASCII_PUNCT_START_RE = /^[!-/:-@[-`{-~]/

const EMPHASIS_CHARS = '*~'

function serializeInline(nodes, ctx) {
  let out = ''
  let lastWasCode = false
  // O último pedaço terminou com o sinal de fechar de uma ênfase ('**a**').
  let lastWasDelimited = false
  // <span> e <font> sem atributo vêm do editor do navegador: só o conteúdo conta (e a
  // ênfase de dentro junta com a vizinha de fora).
  const list = []
  const collect = (items) => {
    for (const node of Array.from(items)) {
      if (node === ctx.skipNode || (node.nodeType === TEXT_NODE && !node.data)) continue
      if (['span', 'font'].includes(tagOf(node)) && onlyAttrs(node)) collect(node.childNodes)
      else list.push(node)
    }
  }
  collect(nodes)
  for (let index = 0; index < list.length; index += 1) {
    const node = list[index]
    const delim = delimiterOf(node)
    let group = null
    if (delim) {
      group = [node]
      while (index + 1 < list.length && delimiterOf(list[index + 1]) === delim) group.push(list[(index += 1)])
    }
    const nested = !!group && (ctx.delims || []).includes(delim)
    const nodeCtx = node.nodeType === TEXT_NODE ? { ...ctx, prevChar: out.slice(-1) } : ctx
    let part = group ? delimited(group, delim, ctx, nested) : serializeInlineNode(node, nodeCtx)
    if (!part) continue
    const isDelimited = !!group && part.startsWith(delim) && part.endsWith(delim)
    // Sinal de ênfase colado em outro igual ('**a**' e '*b*', 'a*' e '**b**') mudaria a
    // ênfase: o texto ganha barra; duas ênfases diferentes, a segunda sai com a tag crua.
    const tail = out.slice(-1)
    if (tail && EMPHASIS_CHARS.includes(tail) && part.startsWith(tail) && !ODD_BACKSLASH_END_RE.test(out.slice(0, -1))) {
      if (!lastWasDelimited) out = `${out.slice(0, -1)}\\${tail}`
      else if (group) part = delimited(group, delim, ctx, true)
      else part = `\\${part}`
    }
    const isCode = node.nodeType === ELEMENT_NODE && tagOf(node) === 'code' && part.startsWith('`')
    // 'Veja!' seguido de um link viraria imagem (![...](...)).
    if (part.startsWith('[') && out.endsWith('!') && !ODD_BACKSLASH_END_RE.test(out.slice(0, -1))) out = `${out.slice(0, -1)}\\!`
    // Crase do texto colada no código entre crases mudaria a cerca dele.
    if (part.startsWith('`') && out.endsWith('`') && !lastWasCode && !ODD_BACKSLASH_END_RE.test(out.slice(0, -1))) out = `${out.slice(0, -1)}\\\``
    // Barra no fim do texto ('C:\\') escaparia o sinal que vem depois ('**', '[').
    if (ODD_BACKSLASH_END_RE.test(out) && ASCII_PUNCT_START_RE.test(part)) out += '\\'
    out += part
    lastWasCode = isCode
    lastWasDelimited = isDelimited && !part.startsWith('<')
  }
  return out
}

// ---------------------------------------------------------------------------------------
// Blocos

// O que, no começo de uma linha de parágrafo, o Markdown leria como outro bloco.
function escapeLineStart(line) {
  let match = /^(#{1,6})(?=\s|$)/.exec(line)
  if (match) return `\\${line}`
  if (/^[-+*](?=\s|$)/.test(line)) return `\\${line}`
  match = /^(\d{1,9})([.)])(?=\s|$)/.exec(line)
  if (match) return `${match[1]}\\${line.slice(match[1].length)}`
  if (/^>/.test(line)) return `\\${line}`
  if (/^(?:=+|-+)\s*$/.test(line)) return `\\${line}`
  if (/^(?:`{3,}|~{3,})/.test(line)) return `\\${line}`
  if (/^(?:(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) return `\\${line}`
  if (/^\[[^\]]*\]:/.test(line)) return `\\${line}`
  return line
}

// Parágrafo vazio do editor do navegador (<p><br></p>): não vira nada.
function onlyBreaks(nodes) {
  return Array.from(nodes).every((node) => (node.nodeType === TEXT_NODE ? !node.data.replace(/\u00a0/g, ' ').trim() : tagOf(node) === 'br'))
}

function paragraphText(nodes, ctx) {
  if (onlyBreaks(nodes)) return ''
  const inline = serializeInline(nodes, ctx)
  const lines = inline.split('\n').map((line) => line.trim())
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines.filter(Boolean).map(escapeLineStart).join('\n')
}

function serializeHeading(el, ctx) {
  const level = Number(tagOf(el).slice(1))
  let text = serializeInline(el.childNodes, { ...ctx, oneLine: true }).replace(/\s*\n\s*/g, ' ').trim()
  // '## Título #' perderia o '#' do fim (seria o fechamento opcional do título).
  text = text.replace(/(^|\s)(#+)\s*$/, '$1\\$2')
  return `${'#'.repeat(level)}${text ? ` ${text}` : ''}`
}

// Texto de um bloco de código como o professor o vê no editor. O Enter do navegador dentro
// do <pre> não escreve '\n': põe um <br> (Chrome) ou abre um <div>/<p> por linha. Com o
// textContent, a linha nova grudava na anterior ('a = 1<br>b = 2' virava 'a = 1b = 2').
const CODE_LINE_BLOCKS = new Set(['div', 'p', 'li', 'pre', 'tr', ...HTML_BLOCK_TAGS])

function codeText(node) {
  let out = ''
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n' }
  const visit = (current) => {
    for (const child of Array.from(current.childNodes)) {
      if (child.nodeType === TEXT_NODE) out += child.data
      else if (child.nodeType !== ELEMENT_NODE) continue
      else if (tagOf(child) === 'br') out += '\n'
      else if (CODE_LINE_BLOCKS.has(tagOf(child))) {
        newline()
        visit(child)
        newline()
      } else visit(child)
    }
  }
  visit(node)
  return out
}

function serializeCode(pre) {
  const children = Array.from(pre.childNodes).filter((node) => !isBlank(node))
  const code = children.length === 1 && tagOf(children[0]) === 'code' ? children[0] : null
  if (!code || !onlyAttrs(pre) || !onlyAttrs(code, ['class'])) return null
  const classes = Array.from(code.classList)
  const languages = classes.filter((name) => /^language-[^\s`]+$/.test(name))
  if (classes.length !== languages.length || languages.length > 1) return null
  const language = languages.length ? languages[0].slice('language-'.length) : ''
  let content = codeText(code)
  if (!content.endsWith('\n')) content += '\n'
  const runs = content.match(/^ {0,3}`{3,}/gm) || []
  const longest = runs.reduce((max, run) => Math.max(max, run.trim().length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${content}${fence}`
}

function serializeBlockquote(el, ctx) {
  const body = serializeBlocks(el, ctx).join('\n\n')
  return body.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n')
}

function indentRest(text, width) {
  const pad = ' '.repeat(width)
  return text.split('\n').map((line, index) => (index === 0 || !line ? line : `${pad}${line}`)).join('\n')
}

function serializeList(el, ctx, variant) {
  const ordered = tagOf(el) === 'ol'
  const children = Array.from(el.childNodes).filter((node) => !isBlank(node))
  if (!onlyAttrs(el, ordered ? MARKDOWN_ATTRS.ol : []) || children.some((node) => tagOf(node) !== 'li' || !onlyAttrs(node))) return null
  const loose = children.some((li) => Array.from(li.children).some((child) => tagOf(child) === 'p'))
  const startAttr = Number.parseInt(el.getAttribute('start') || '1', 10)
  let number = Number.isFinite(startAttr) && startAttr >= 0 ? startAttr : 1
  const bullet = variant ? '*' : '-'
  const delimiter = variant ? ')' : '.'
  return children.map((li) => {
    const marker = ordered ? `${number++}${delimiter} ` : `${bullet} `
    let skip = null
    let task = ''
    const first = Array.from(li.childNodes).find((node) => !isBlank(node))
    const box = tagOf(first) === 'p' ? Array.from(first.childNodes).find((node) => !isBlank(node)) : first
    if (tagOf(box) === 'input' && box.getAttribute('type') === 'checkbox') {
      skip = box
      task = box.hasAttribute('checked') ? '[x] ' : '[ ] '
    }
    const blocks = serializeBlocks(li, skip ? { ...ctx, skipNode: skip } : ctx)
    let body = blocks.join(loose ? '\n\n' : '\n')
    if (task) body = `${task}${body.replace(/^ +/, '')}`
    if (!body) return marker.trimEnd()
    // Item que começa com um bloco que só existe no começo da linha ('- # título' é um
    // título dentro do item, como na origem).
    return `${marker}${indentRest(body, marker.length)}`
  }).join(loose ? '\n\n' : '\n')
}

function cellsOf(row) {
  const cells = Array.from(row.childNodes).filter((node) => !isBlank(node))
  return cells.every((cell) => ['th', 'td'].includes(tagOf(cell))) ? cells : null
}

function cellMarkdown(cell, ctx) {
  if (!onlyAttrs(cell, MARKDOWN_ATTRS[tagOf(cell)])) return null
  if (Array.from(cell.childNodes).some((node) => !isInline(node))) return null
  const text = serializeInline(cell.childNodes, { ...ctx, inTable: true, oneLine: true }).replace(/\s*\n\s*/g, ' ').trim()
  // A barra separa as células: no texto ela vai escapada (o código já veio escapado).
  return text.replace(/(^|[^\\])\|/g, '$1\\|').replace(/(^|[^\\])\|/g, '$1\\|')
}

const ALIGN_ROW = { left: ':---', center: ':---:', right: '---:', '': '---' }

// Tabela do GitHub quando cabe nela; senão, a <table> crua inteira.
function serializeTable(table, ctx) {
  if (!onlyAttrs(table)) return rawOuter(table)
  const parts = Array.from(table.childNodes).filter((node) => !isBlank(node))
  const head = parts[0]
  const body = parts[1]
  if (tagOf(head) !== 'thead' || parts.length > 2 || (body && tagOf(body) !== 'tbody') || !onlyAttrs(head) || (body && !onlyAttrs(body))) return rawOuter(table)
  const headRows = Array.from(head.childNodes).filter((node) => !isBlank(node))
  if (headRows.length !== 1 || tagOf(headRows[0]) !== 'tr' || !onlyAttrs(headRows[0])) return rawOuter(table)
  const headCells = cellsOf(headRows[0])
  if (!headCells || !headCells.length || headCells.some((cell) => tagOf(cell) !== 'th')) return rawOuter(table)
  const aligns = headCells.map((cell) => cell.getAttribute('align') || '')
  if (aligns.some((align) => !(align in ALIGN_ROW))) return rawOuter(table)
  const bodyRows = body ? Array.from(body.childNodes).filter((node) => !isBlank(node)) : []
  if (body && !bodyRows.length) return rawOuter(table)
  const rows = [headCells]
  for (const row of bodyRows) {
    if (tagOf(row) !== 'tr' || !onlyAttrs(row)) return rawOuter(table)
    const cells = cellsOf(row)
    if (!cells || cells.length !== headCells.length || cells.some((cell) => tagOf(cell) !== 'td')) return rawOuter(table)
    if (cells.some((cell, index) => (cell.getAttribute('align') || '') !== aligns[index])) return rawOuter(table)
    rows.push(cells)
  }
  const lines = []
  for (const cells of rows) {
    const texts = cells.map((cell) => cellMarkdown(cell, ctx))
    if (texts.some((text) => text === null)) return rawOuter(table)
    lines.push(`| ${texts.join(' | ')} |`)
  }
  lines.splice(1, 0, `| ${aligns.map((align) => ALIGN_ROW[align]).join(' | ')} |`)
  return lines.join('\n')
}

// Bloco que o Markdown não tem: HTML cru. Com blocos dentro (o <details> das apostilas),
// a tag de abrir e o título (<summary>) ficam crus e o resto continua em Markdown.
function rawBlock(el, ctx) {
  const tag = tagOf(el)
  if (VOID_TAGS.has(tag) || tag === 'pre') return rawOuter(el)
  const children = Array.from(el.childNodes).filter((node) => !isBlank(node))
  const hasBlock = children.some((node) => !isInline(node) && !LEADING_RAW_CHILDREN.has(tagOf(node)))
  const clone = cleanClone(el)
  if (!hasBlock) {
    const inner = withoutBlankLines(clone.innerHTML).trim()
    if (HTML_BLOCK_TAGS.has(tag)) return `${openTag(clone)}${inner}</${tag}>`
    // Outro elemento de bloco (<video>, <audio>): a tag sozinha na linha abre o bloco cru.
    return `${openTag(clone)}\n${inner}\n</${tag}>`
  }
  const head = [openTag(clone)]
  let skip = 0
  for (const node of children) {
    if (!LEADING_RAW_CHILDREN.has(tagOf(node))) break
    head.push(rawOuter(node))
    skip += 1
  }
  const rest = children.slice(skip)
  const holder = el.ownerDocument.createElement('div')
  rest.forEach((node) => holder.appendChild(node.cloneNode(true)))
  const blocks = serializeBlocks(holder, ctx)
  return [head.join('\n'), ...blocks, `</${tag}>`].join('\n\n')
}

function serializeBlock(el, ctx, variant) {
  const tag = tagOf(el)
  if (isTableScrollBox(el)) return serializeTable(Array.from(el.children)[0], ctx)
  if (tag === 'p' && onlyAttrs(el)) return paragraphText(el.childNodes, ctx)
  if (/^h[1-6]$/.test(tag) && onlyAttrs(el)) return serializeHeading(el, ctx)
  if (tag === 'hr' && onlyAttrs(el)) return '---'
  if (tag === 'pre') return serializeCode(el) || rawOuter(el)
  if (tag === 'blockquote' && onlyAttrs(el)) return serializeBlockquote(el, ctx)
  if (tag === 'ul' || tag === 'ol') return serializeList(el, ctx, variant) || rawOuter(el)
  if (tag === 'table') return serializeTable(el, ctx)
  return rawBlock(el, ctx)
}

function serializeBlocks(parent, ctx) {
  const blocks = []
  let run = []
  let lastList = ''
  let variant = false
  const flush = () => {
    if (!run.length) return
    const text = paragraphText(run, ctx)
    run = []
    if (text) { blocks.push(text); lastList = '' }
  }
  for (const node of Array.from(parent.childNodes)) {
    if (node === ctx.skipNode) continue
    if (node.nodeType !== TEXT_NODE && node.nodeType !== ELEMENT_NODE) continue
    if (isInline(node)) {
      if (!run.length && isBlank(node)) continue
      run.push(node)
      continue
    }
    flush()
    const tag = tagOf(node)
    // Duas listas seguidas do mesmo tipo virariam uma só: a segunda troca o marcador.
    if (tag === 'ul' || tag === 'ol') {
      variant = lastList === tag ? !variant : false
      lastList = tag
    } else {
      lastList = ''
    }
    const text = serializeBlock(node, ctx, variant)
    if (text) blocks.push(text)
  }
  flush()
  return blocks
}

// original (opcional): o Markdown de onde o HTML do editor saiu. Com ele, os blocos que o
// professor não mexeu voltam escritos como estavam no arquivo (keepSourceForm).
export function htmlToMarkdown(root, { original } = {}) {
  if (!root) return ''
  const markdown = serializeBlocks(root, {}).join('\n\n').trim()
  const out = markdown ? `${markdown}\n` : ''
  return typeof original === 'string' ? keepSourceForm(original, out) : out
}

// ---------------------------------------------------------------------------------------
// Trava de ida e volta

const BLOCK_TAGS_FOR_SPACE = new Set([...HTML_BLOCK_TAGS, 'pre', 'math'])
const SAME_TAG = { b: 'strong', i: 'em', s: 'del', strike: 'del' }

// Espaços seguidos contam como um (o navegador mostra um só), menos o espaço fixo entre
// duas letras (keptNbsp), que o serializador guarda como &nbsp;.
function canonicalText(data) {
  return data.replace(/(?<=\S)\u00a0(?=\S)/g, '\u0001').replace(/\s+/g, ' ').replace(/\u0001/g, NBSP)
}

function canonicalNode(node, inPre) {
  if (node.nodeType === TEXT_NODE) return inPre ? node.data : canonicalText(node.data)
  if (node.nodeType !== ELEMENT_NODE) return ''
  const tag = tagOf(node)
  const name = SAME_TAG[tag] || tag
  const attrs = Array.from(node.attributes).map((attr) => `${attr.name}="${attr.value}"`).sort().join(' ')
  const pre = inPre || tag === 'pre'
  const parts = []
  const children = Array.from(node.childNodes).filter((child) => child.nodeType === TEXT_NODE || child.nodeType === ELEMENT_NODE)
  children.forEach((child, index) => {
    let text = canonicalNode(child, pre)
    if (child.nodeType === TEXT_NODE && !pre) {
      const prev = children[index - 1]
      const next = children[index + 1]
      if (!prev || BLOCK_TAGS_FOR_SPACE.has(tagOf(prev))) text = text.replace(/^ /, '')
      if (!next || BLOCK_TAGS_FOR_SPACE.has(tagOf(next))) text = text.replace(/ $/, '')
      if (!text) return
    }
    parts.push(text)
  })
  if (VOID_TAGS.has(tag)) return `<${name}${attrs ? ` ${attrs}` : ''}>`
  return `<${name}${attrs ? ` ${attrs}` : ''}>${parts.join('')}</${name}>`
}

function parseHtml(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

function topLevel(root) {
  return Array.from(root.childNodes)
    .filter((node) => node.nodeType === ELEMENT_NODE || (node.nodeType === TEXT_NODE && node.data.trim()))
    .map((node) => ({ node, key: canonicalNode(node, false).trim() }))
}

// Blocos da primeira lista que não estão, na mesma ordem, na segunda (maior subsequência
// comum).
function missingBlocks(before, after) {
  const n = before.length
  const m = after.length
  const table = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = before[i].key === after[j].key ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const missing = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i].key === after[j].key) { i += 1; j += 1 } else if (table[i + 1][j] >= table[i][j + 1]) { missing.push(before[i]); i += 1 } else j += 1
  }
  while (i < n) { missing.push(before[i]); i += 1 }
  return missing
}

function excerpt(node) {
  const text = (node.textContent || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text
}

const FORMULA_SELECTOR = 'math, code.formula'

// formulaAppeared: a volta tem mais fórmulas que a ida (um '\$' que perdeu a barra).
function describeBlock(node, formulaAppeared = false) {
  if (node.nodeType !== ELEMENT_NODE) return 'texto solto fora de um parágrafo'
  const tag = tagOf(node)
  const has = (selector) => node.matches(selector) || !!node.querySelector(selector)
  if (has('table')) return 'tabela especial'
  if (has('details')) return 'bloco que abre e fecha (<details>)'
  if (has(FORMULA_SELECTOR)) return 'fórmula'
  if (has('pre')) return 'bloco de código'
  if (node.matches('[role="note"]')) return 'aviso (> [!NOTE])'
  if (tag === 'ul' || tag === 'ol') return 'lista'
  if (/^h[1-6]$/.test(tag)) return 'título'
  if (tag === 'blockquote') return 'citação'
  if (has('img')) return 'imagem'
  if (has('code')) return 'código no meio do texto'
  if (has('a')) return 'link'
  if (formulaAppeared && (node.textContent || '').includes('$')) return 'cifrão escrito com barra (\\$), que viraria fórmula'
  if (tag === 'p') return 'parágrafo com formatação especial'
  return `HTML (<${tag}>)`
}

const MAX_MOTIVOS = 6

function differences(htmlBefore, htmlAfter) {
  const rootBefore = parseHtml(htmlBefore)
  const rootAfter = parseHtml(htmlAfter)
  const before = topLevel(rootBefore)
  const after = topLevel(rootAfter)
  if (before.map((item) => item.key).join('\n') === after.map((item) => item.key).join('\n')) return null
  let missing = missingBlocks(before, after)
  // Nada sumiu, mas sobrou alguma coisa: descreve o que apareceu a mais.
  if (!missing.length) missing = missingBlocks(after, before)
  const formulaAppeared = rootAfter.querySelectorAll(FORMULA_SELECTOR).length > rootBefore.querySelectorAll(FORMULA_SELECTOR).length
  const motivos = []
  const seen = new Set()
  for (const { node } of missing) {
    const label = describeBlock(node, formulaAppeared)
    if (seen.has(label)) continue
    seen.add(label)
    const text = excerpt(node)
    motivos.push(text ? `${label} (“${text}”)` : label)
    if (motivos.length >= MAX_MOTIVOS) break
  }
  return motivos.length ? motivos : ['parte da apostila que mudaria ao salvar']
}

// HTML que nenhum dos dois modos mostra e que o editor visual apagaria ao salvar.
const HIDDEN_TAG_RE = /<(script|style|iframe|object|embed|svg|math|template|noscript|link|meta|base|frame|frameset)\b/i

// Rótulo de um link de referência ('[texto][rótulo]', '[rótulo][]' ou '[rótulo]'), como o
// marked guarda (minúsculas, espaços juntos).
function normalizeLabel(label) {
  return String(label).trim().replace(/\s+/g, ' ').toLowerCase()
}

function referenceLabel(raw) {
  const full = /\]\s*\[([^\]]*)\]$/.exec(raw)
  if (full && full[1].trim()) return normalizeLabel(full[1])
  const short = /^!?\[([\s\S]*?)\](?:\s*\[\])?$/.exec(raw)
  return short ? normalizeLabel(short[1]) : null
}

function hiddenContent(markdown) {
  const motivos = []
  let comment = false
  const tags = new Set()
  const usedLabels = new Set()
  const visit = (tokens) => {
    for (const token of tokens || []) {
      if (token.type === 'link' || token.type === 'image') {
        const label = referenceLabel(String(token.raw || ''))
        if (label !== null) usedLabels.add(label)
      }
      if (token.type === 'html' || token.type === 'tag') {
        const raw = String(token.raw || token.text || '')
        if (raw.includes('<!--')) comment = true
        const match = HIDDEN_TAG_RE.exec(raw)
        if (match) tags.add(match[1].toLowerCase())
      }
      if (token.tokens) visit(token.tokens)
      if (token.items) visit(token.items)
      if (token.header) token.header.forEach((cell) => visit(cell.tokens))
      if (token.rows) token.rows.forEach((row) => row.forEach((cell) => visit(cell.tokens)))
    }
  }
  const tokens = marked.lexer(markdown, { gfm: true, breaks: false })
  visit(tokens)
  if (comment) motivos.push('comentário escondido (<!-- ... -->)')
  // Definição de link que nenhum link usa ('[//]: # (nota)', jeito comum de escrever nota
  // escondida no Markdown): o modo visual não a mostra e ela sumiria ao salvar. A que é
  // usada vira link comum no texto, com o mesmo endereço.
  const unused = Object.keys(tokens.links || {}).filter((label) => !usedLabels.has(label))
  if (unused.length) motivos.push(`nota escondida ou definição de link sem uso (${unused.slice(0, 3).map((label) => `[${label}]:`).join(', ')})`)
  if (tags.has('math')) motivos.push('fórmula escrita em MathML (<math>)')
  tags.delete('math')
  if (tags.size) motivos.push(`HTML que o editor visual não mostra (${Array.from(tags).map((tag) => `<${tag}>`).join(', ')})`)
  return motivos
}

// A apostila passa pelo editor visual sem perder nada? { seguro, motivos }: motivos diz,
// em português, o que se perderia (com um pedaço do texto para o professor achar).
export function roundTripSafe(markdown) {
  const text = String(markdown || '')
  if (!text.trim()) return { seguro: true, motivos: [] }
  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    return { seguro: false, motivos: ['o editor visual não está disponível aqui'] }
  }
  try {
    const motivos = hiddenContent(text)
    const root = parseHtml(markdownToHtml(text))
    const back = htmlToMarkdown(root)
    const leitor = differences(markdownToHtml(text, { leitor: true }), markdownToHtml(back, { leitor: true }))
    const padrao = leitor ? null : differences(markdownToHtml(text), markdownToHtml(back))
    for (const motivo of leitor || padrao || []) if (!motivos.includes(motivo)) motivos.push(motivo)
    return { seguro: motivos.length === 0, motivos }
  } catch {
    return { seguro: false, motivos: ['a apostila não pôde ser conferida pelo editor visual'] }
  }
}

// ---------------------------------------------------------------------------------------
// Forma do arquivo
//
// O serializador escreve a apostila do seu jeito ('- ' nas listas, '| --- |' nas tabelas,
// '/imagens/x.svg'): salvar uma palavra mudada pelo Visual reescrevia o arquivo inteiro, o
// histórico de versões mostrava 120 linhas mudadas e o material mantido também fora do
// IClass perdia a forma. keepSourceForm(original, serializado) põe de volta, bloco a bloco,
// o texto do arquivo nos blocos que saem iguais (mesmo HTML) e deixa o serializado só no que
// mudou. Só vale se a apostila inteira continuar igual à serializada para o aluno (modo
// leitor) e no modo padrão; senão, fica a serializada.

const MAX_BLOCK_PAIRS = 4000000

// HTML do bloco sozinho, sem o espaço que o navegador não mostra (junto de tag de bloco) e
// com os endereços como o leitor os abre: '<details>\n<summary>' do arquivo e
// '<details><summary>' do serializador são o mesmo bloco, e 'imagens/x.svg' (caminho
// relativo do arquivo) é o mesmo que '/imagens/x.svg' (o que o editor mostra).
const BLOCK_TAG_SPACE_RE = /\s*(<\/?(?:address|article|aside|blockquote|br|caption|dd|details|div|dl|dt|figcaption|figure|h[1-6]|hr|li|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>)\s*/gi

function blockKey(text) {
  return marked.parse(text, { gfm: true, breaks: false })
    .replace(/(\s(?:src|href)=")([^"]*)"/g, (_, attr, url) => `${attr}${stripFileAccess(resolveContentUrl(url))}"`)
    .replace(BLOCK_TAG_SPACE_RE, '$1').replace(/\s+/g, ' ').trim()
}

// Blocos de primeiro nível do Markdown, com o texto e onde estão. A definição de link
// ('[a]: http://...') não vira bloco no marked: fica no meio do espaço entre dois blocos.
function sourceBlocks(markdown) {
  const blocks = []
  let cursor = 0
  for (const token of marked.lexer(markdown, { gfm: true, breaks: false })) {
    const raw = String(token.raw || '')
    if (token.type === 'space' || !raw.trim()) continue
    const start = markdown.indexOf(raw, cursor)
    if (start < 0) return null
    const text = raw.trimEnd()
    blocks.push({ text, start, end: start + text.length, key: blockKey(text) })
    cursor = start + raw.length
  }
  return blocks
}

// Para cada bloco de `after`, o índice do bloco igual de `before` (maior subsequência comum)
// ou -1.
function matchBlocks(before, after) {
  const n = before.length
  const m = after.length
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = before[i].key === after[j].key ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const match = new Array(m).fill(-1)
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i].key === after[j].key) { match[j] = i; i += 1; j += 1 } else if (table[i + 1][j] >= table[i][j + 1]) i += 1
    else j += 1
  }
  return match
}

function renderedKey(markdown, options) {
  return canonicalNode(parseHtml(markdownToHtml(markdown, options)), false)
}

// O que o aluno vê (modo leitor) e o modo padrão, para comparar duas versões.
function renderedKeys(markdown) {
  return `${renderedKey(markdown, {})}\u0000${renderedKey(markdown, { leitor: true })}`
}

export function keepSourceForm(original, serialized) {
  const out = String(serialized || '')
  const source = String(original || '').replace(/\r\n?/g, '\n')
  if (!source.trim() || !out.trim() || typeof DOMParser === 'undefined') return out
  try {
    const outKeys = renderedKeys(out)
    // Nada mudou para quem lê: o arquivo fica como estava, letra por letra.
    if (renderedKeys(source) === outKeys) return String(original)
    const before = sourceBlocks(source)
    const after = sourceBlocks(out)
    if (!before || !after || before.length * after.length > MAX_BLOCK_PAIRS) return out
    const match = matchBlocks(before, after)
    let merged = ''
    let previous = -2
    after.forEach((block, j) => {
      const i = match[j]
      if (j > 0) {
        // Dois blocos que estavam juntos no arquivo ficam com o espaço de antes (uma linha
        // só, como em '# Título\ntexto'); o resto, com uma linha em branco.
        const gap = i >= 0 && i === previous + 1 ? source.slice(before[previous].end, before[i].start) : ''
        merged += /^[ \t]*\n\s*$/.test(gap) ? gap : '\n\n'
      }
      merged += i >= 0 ? before[i].text : block.text
      previous = i
    })
    // O fim do arquivo (com ou sem a linha nova no fim) fica como estava.
    const lastIndex = match[match.length - 1]
    const tail = lastIndex === before.length - 1 ? source.slice(before[lastIndex].end) : '\n'
    merged += /^\s*$/.test(tail) ? tail : '\n'
    if (merged === out || renderedKeys(merged) !== outKeys) return out
    return merged
  } catch {
    return out
  }
}
