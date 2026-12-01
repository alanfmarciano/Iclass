// Conversor de apostila HTML para Markdown (fase 4, AG9b / G3-L1b; D14 e D16 do desenho G3;
// contratos C-G3-2 e C-G3-8). É o conversor que o plano do pacote de unidade
// (ucPackagePlan.js) usa por padrão quando a apostila só existe em HTML.
//
// O HTML de fora nunca é publicado como está. A página é lida pelo DOMParser do navegador
// (documento inerte: nada roda, nada carrega) e volta como Markdown pelo serializador do
// Editor (htmlToMarkdown, markdownSerializer.js), o mesmo que o modo visual usa:
// - sai tudo que roda programa ou traz o visual próprio da página: script, style, link,
//   meta, iframe e frame (viram um link), object e embed (viram um link), formulário (fica
//   o texto, saem os campos), canvas, botão, eventos (on...), style e class;
// - imagens embutidas (data:) e SVG escritos no meio da página viram arquivos (o plano põe
//   em midia/imagens), com o nome pelo sha256, sem repetir a mesma imagem;
// - caminhos relativos (imagens, anexos, outra apostila) ficam relativos à pasta da página,
//   como numa apostila .md: quem os reescreve é o plano do pacote;
// - caixas de destaque (class com nota, dica, importante, atenção, cuidado, alert, callout)
//   viram os avisos do leitor (> [!NOTE], contrato C-G3-1);
// - link para um trecho da própria página (#id) vai para o id que o leitor dá ao título
//   (sec-<slug>, headingSlug do contentMarkdown.js);
// - texto UTF-8 que já foi lido como Latin-1 (os acentos trocados, também em entidades) volta
//   certo (decodeText do materialText.js);
// - o menu e os botões de navegação da página (Índice, Anterior, Próxima) saem: o leitor
//   tem a própria navegação.
// O que entrou e o que ficou de fora vai em `relatorio` e nos avisos, que o plano junta ao
// relatório da importação. Sem pacote npm e sem nenhum nome de escola.
import { htmlToMarkdown } from '../../../lib/markdownSerializer.js'
import { HEADING_ID_PREFIX, headingSlug } from '../../../lib/contentMarkdown.js'
import { decodeText, htmlTitle } from './materialText.js'
import { sha256HexSync } from './sha256.js'
import { signatureMatches } from './zipWriter.js'

const ELEMENT = 1
const TEXT = 3

// Elementos de linha (como no serializador): ficam dentro do parágrafo.
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'img', 'input', 'ins', 'kbd', 'mark', 'math', 'q', 's', 'samp', 'small', 'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var'])
// Blocos que o Markdown (ou o HTML cru que o leitor aceita) guarda.
const KEPT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'details', 'summary', 'dl', 'dt', 'dd', 'video', 'audio', 'source', 'track'])
// Caixas que só organizam a página: saem e o conteúdo fica.
const CONTAINERS = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'center', 'hgroup', 'address', 'figure', 'form', 'fieldset', 'span', 'font', 'label', 'nobr', 'big', 'tt', 'legend', 'figcaption', 'picture', 'search'])
// Onde o texto fica numa linha só (célula, item, título): a caixa sai sem virar parágrafo.
const LINE_CONTEXT = new Set(['td', 'th', 'li', 'summary', 'caption', 'dt', 'dd', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a'])
// O que roda programa ou só serve ao visual: sai inteiro (com o que está dentro).
const REMOVED = {
  script: 'scripts', noscript: 'scripts', style: 'estilos', link: 'estilos', template: 'modelos de página',
  canvas: 'desenhos feitos por programa (canvas)', button: 'botões', select: 'campos de formulário',
  textarea: 'campos de formulário', option: 'campos de formulário', datalist: 'campos de formulário',
  output: 'campos de formulário', meter: 'campos de formulário', progress: 'campos de formulário',
  dialog: 'janelas da página (dialog)', map: 'mapas de imagem', area: 'mapas de imagem', base: '',
  meta: '', applet: 'programas (applet)', param: 'programas (applet)', wbr: '',
}
const EMBEDS = new Set(['iframe', 'frame', 'object', 'embed'])
// Atributos que ficam (o resto sai): o Markdown escreve estes, e o leitor aceita o resto do
// HTML cru que sobra (célula mesclada, vídeo, <details>).
const KEPT_ATTRS = {
  a: ['href', 'title'], img: ['src', 'alt', 'title'], th: ['colspan', 'rowspan', 'align'], td: ['colspan', 'rowspan', 'align'],
  ol: ['start'], code: ['class'], details: ['open'], abbr: ['title'], input: ['type', 'checked', 'disabled'],
  video: ['src', 'controls', 'poster'], audio: ['src', 'controls'], source: ['src', 'type'], track: ['src', 'kind', 'srclang', 'label', 'default'],
}
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
const SVG_NS = 'http://www.w3.org/2000/svg'

// Tipos de aviso do leitor (contentMarkdown.js, AVISOS) pelas palavras da class da caixa.
const CALLOUT_WORDS = {
  NOTE: ['nota', 'note', 'notes', 'info', 'informacao', 'information', 'observacao', 'obs', 'lembrete', 'saiba', 'curiosidade'],
  TIP: ['dica', 'dicas', 'tip', 'tips', 'hint', 'sugestao', 'success', 'sucesso'],
  IMPORTANT: ['importante', 'important', 'destaque', 'essencial', 'key'],
  WARNING: ['atencao', 'warning', 'warn'],
  CAUTION: ['cuidado', 'caution', 'perigo', 'danger', 'error', 'erro', 'proibido'],
}
const CALLOUT_BY_WORD = new Map(Object.entries(CALLOUT_WORDS).flatMap(([type, words]) => words.map((word) => [word, type])))
// Caixa sem tipo: 'alerta' e 'aviso' viram atenção; as outras, nota ('alert alert-info' fica
// com o tipo da palavra mais específica).
const GENERIC_WARNING = new Set(['alerta', 'alert', 'aviso'])
const GENERIC_BOX = new Set(['box', 'caixa', 'admonition', 'notice', 'quadro', 'callout'])
const CALLOUT_TITLES = { NOTE: ['nota', 'note', 'observacao', 'obs', 'info'], TIP: ['dica', 'tip'], IMPORTANT: ['importante', 'important'], WARNING: ['atencao', 'aviso', 'warning', 'alerta'], CAUTION: ['cuidado', 'caution', 'perigo'] }
const CALLOUT_BLOCK_TAGS = new Set(['div', 'aside', 'section', 'blockquote', 'p'])
const LABEL_HOLDERS = new Set(['strong', 'b', 'em', 'i', 'span', 'p', 'div', 'h3', 'h4', 'h5', 'h6'])

const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/pjpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg' }
// Imagem embutida maior que isto fica de fora (o pacote inteiro tem limite próprio).
const MAX_EMBEDDED_IMAGE = 20 * 1024 * 1024
const EMBEDDED_FOLDER = 'imagens-embutidas'
// Marcas trocadas depois de serializar (nunca aparecem num texto de verdade).
const RELATIVE_MARK = 'x-iclass-relativo:'
const CALLOUT_MARK = 'ICLASSAVISOMARCA'
// Link de navegação da página: "← Voltar ao índice", "Anterior", "Próxima »".
const NAV_TEXT = /^[\s←→«»‹›<>|·•\-–—]*(?:voltar(?:\s+(?:ao|para\s+o)\s+(?:[íi]ndice|in[íi]cio|sum[áa]rio))?|[íi]ndice|sum[áa]rio|in[íi]cio|anterior|pr[óo]xim[ao]|seguinte|topo|voltar ao topo)[\s←→«»‹›<>|·•\-–—]*$/i
const NAV_SEPARATORS = /^[\s←→«»‹›<>|·•\-–—]*$/
// Letras que denunciam o UTF-8 relido como Latin-1 (a conta de verdade é a do decodeText).
const MOJIBAKE_HINT = /[ÂÃâïð-ô]/

const tagOf = (node) => (node && node.nodeType === ELEMENT ? node.localName.toLowerCase() : '')
const isBlank = (node) => node.nodeType === TEXT && !node.data.trim()
const inMath = (el) => el.namespaceURI === MATHML_NS || !!(el.closest && el.closest('math'))
const isInlineNode = (node) => node.nodeType === TEXT || (node.nodeType === ELEMENT && (INLINE.has(tagOf(node)) || tagOf(node) === 'math'))
const fold = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function count(stats, key, amount = 1) {
  if (key) stats.set(key, (stats.get(key) || 0) + amount)
}

// Texto de um bloco de código com a quebra das linhas (<br> e um bloco por linha).
function codeTextOf(node) {
  let out = ''
  const visit = (current) => {
    for (const child of Array.from(current.childNodes)) {
      if (child.nodeType === TEXT) out += child.data
      else if (child.nodeType !== ELEMENT) continue
      else if (tagOf(child) === 'br') out += '\n'
      else if (['div', 'p', 'li', 'tr'].includes(tagOf(child))) {
        if (out && !out.endsWith('\n')) out += '\n'
        visit(child)
        if (!out.endsWith('\n')) out += '\n'
      } else visit(child)
    }
  }
  visit(node)
  return out
}

// Linguagem do bloco de código pelas classes do pre, do code ou da caixa em volta
// ('language-python', 'lang-js', 'brush: sql', 'highlight-source-c', 'sourceCode r').
function languageOf(pre, code) {
  const sources = [code, pre, pre.parentElement, pre.parentElement && pre.parentElement.parentElement].filter(Boolean)
  for (const el of sources) {
    const data = el.getAttribute('data-lang') || el.getAttribute('data-language')
    if (data && /^[\w+#.-]{1,30}$/.test(data.trim())) return data.trim().toLowerCase()
    const cls = el.getAttribute('class') || ''
    const match = /(?:^|\s)(?:language|lang|highlight-source|highlight)-([\w+#.-]{1,30})(?=\s|$)/i.exec(cls) || /brush:\s*([\w+#.-]{1,30})/i.exec(cls) || /(?:^|\s)(?:sourceCode|hljs)\s+([\w+#-]{1,30})(?=\s|$)/.exec(cls)
    if (match && !/^(?:none|plaintext|text|nohighlight|source)$/i.test(match[1])) return match[1].toLowerCase()
  }
  return ''
}

// Tipo de aviso de uma caixa pela class, role e data-*; null quando não é caixa de destaque.
function calloutTypeOf(el) {
  if (!CALLOUT_BLOCK_TAGS.has(tagOf(el))) return null
  // Seção inteira da página (com título grande ou tabela) não é caixa de destaque.
  if (el.querySelector('h1, h2, table') || (el.textContent || '').length > 3000) return null
  const words = fold([el.getAttribute('class'), el.getAttribute('data-callout'), el.getAttribute('data-type')].filter(Boolean).join(' ')).split(/[^a-z0-9]+/).filter(Boolean)
  const specific = words.find((word) => CALLOUT_BY_WORD.has(word))
  if (specific) return CALLOUT_BY_WORD.get(specific)
  const role = (el.getAttribute('role') || '').toLowerCase()
  if (role === 'note') return 'NOTE'
  if (role === 'alert' || words.some((word) => GENERIC_WARNING.has(word))) return 'WARNING'
  if (words.some((word) => GENERIC_BOX.has(word))) return 'NOTE'
  return null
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
function labelType(box, type) {
  const label = firstLabel(box)
  return label && type === 'NOTE' ? label.type : type
}

function dropCalloutLabel(box, type) {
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

// Caixa sem papel: sai e o conteúdo fica. Só texto numa linha vira parágrafo; misturado
// com blocos, cada trecho de texto vira um parágrafo (senão as linhas grudariam).
function unwrapContainer(el) {
  const doc = el.ownerDocument
  const children = Array.from(el.childNodes)
  const hasBlock = children.some((node) => node.nodeType === ELEMENT && !isInlineNode(node))
  const parentTag = tagOf(el.parentElement)
  if (!hasBlock) {
    if (!children.some((node) => !isBlank(node) && node.nodeType !== 8)) { el.remove(); return }
    if (LINE_CONTEXT.has(parentTag) || INLINE.has(parentTag)) {
      const next = el.nextSibling
      const needsBreak = LINE_CONTEXT.has(parentTag) && !['span', 'font', 'label', 'nobr', 'big', 'tt'].includes(tagOf(el)) && next && !(isBlank(next) && !next.nextSibling)
      el.replaceWith(...children, ...(needsBreak ? [doc.createElement('br')] : []))
      return
    }
    if (['span', 'font', 'label', 'nobr', 'big', 'tt'].includes(tagOf(el))) { el.replaceWith(...children); return }
    const p = doc.createElement('p')
    children.forEach((node) => p.appendChild(node))
    el.replaceWith(p)
    return
  }
  const out = []
  let run = null
  for (const node of children) {
    if (isInlineNode(node)) {
      if (!run) {
        if (isBlank(node)) continue
        run = doc.createElement('p')
        out.push(run)
      }
      run.appendChild(node)
    } else {
      run = null
      out.push(node)
    }
  }
  el.replaceWith(...out)
}

function base64Bytes(text) {
  const binary = atob(text.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

// Bytes e extensão de um endereço data:; null quando não é imagem que a apostila mostra.
function dataImage(src) {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(src.trim())
  if (!match) return null
  const ext = IMAGE_TYPES[match[1].trim().toLowerCase()]
  if (!ext) return { formato: match[1].trim().toLowerCase() || 'desconhecido' }
  try {
    const bytes = /;base64/i.test(match[2]) ? base64Bytes(match[3]) : new TextEncoder().encode(decodeURIComponent(match[3]))
    return { bytes, ext }
  } catch (error) {
    return { formato: 'dado corrompido' }
  }
}

// SVG sem programa: sem script, foreignObject, eventos e endereço de fora.
function cleanSvgText(svgText) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || tagOf(root) !== 'svg' || doc.getElementsByTagName('parsererror').length) return null
  root.querySelectorAll('script, foreignObject, foreignobject, iframe, object, embed').forEach((el) => el.remove())
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      if (name.startsWith('on') || ((name === 'href' || name.endsWith(':href')) && !value.startsWith('#') && !value.startsWith('data:image/'))) el.removeAttribute(attr.name)
    }
  }
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', SVG_NS)
  return new XMLSerializer().serializeToString(root)
}

// Converte o HTML de uma apostila. html: texto (ou os bytes do arquivo, lidos aqui com o
// decodeText); caminho: o arquivo, para os avisos. Devolve { markdown, arquivos: [{ caminho,
// data }], avisos: [{ codigo, mensagem, nivel }], relatorio }. Os caminhos de 'arquivos' e
// os do markdown são relativos à pasta do HTML. Lança Error quando não há DOMParser ou a
// página não tem texto (o plano guarda a apostila como veio, escondida dos alunos).
export function convertMaterialHtml(html, { caminho = '' } = {}) {
  if (typeof DOMParser === 'undefined') throw new Error('este navegador não lê páginas HTML')
  const avisos = []
  const aviso = (codigo, mensagem, nivel = 'info') => avisos.push({ codigo, mensagem, nivel })
  let source = html
  if (typeof html !== 'string') {
    const decoded = decodeText(html)
    source = decoded.text
    if (decoded.encoding === 'windows-1252') aviso('codificacao', 'A página não estava em UTF-8; foi lida como Windows-1252 (confira os acentos).', 'aviso')
  }
  const doc = new DOMParser().parseFromString(String(source || ''), 'text/html')
  const body = doc.body || doc.createElement('body')
  const removed = new Map() // o que saiu da página -> quantidade
  const stats = { titulos: 0, paragrafos: 0, listas: 0, tabelas: 0, tabelasHtml: 0, codigos: 0, imagens: 0, imagensExtraidas: 0, avisos: 0, links: 0, linksIncorporados: 0 }
  const externas = []
  const arquivos = []
  const byHash = new Map()
  let mojibakeFixed = 0
  let mojibakeSuspect = 0
  let badImages = 0
  let noAlt = 0
  let lostAnchors = 0
  let navRemoved = 0
  let hiddenKept = 0
  const anchorHeading = new Map() // id de uma caixa que saiu -> o primeiro título dela
  const fixText = (value) => {
    if (!MOJIBAKE_HINT.test(value)) return value
    const decoded = decodeText(new TextEncoder().encode(value))
    if (decoded.suspect) mojibakeSuspect += 1
    if (decoded.text !== value) mojibakeFixed += 1
    return decoded.text
  }
  const saveImage = (bytes, ext, hint) => {
    const hash = sha256HexSync(bytes).slice(0, 16)
    if (!byHash.has(hash)) {
      const name = `${EMBEDDED_FOLDER}/${hint}-${hash}${ext}`
      byHash.set(hash, name)
      arquivos.push({ caminho: name, data: bytes })
    }
    stats.imagensExtraidas += 1
    return byHash.get(hash)
  }

  // 1. O que roda programa ou só traz o visual (contado no documento inteiro, com o <head>).
  doc.querySelectorAll(Object.keys(REMOVED).join(', ')).forEach((el) => {
    // O estilo de dentro de um desenho SVG fica com ele (o SVG vira arquivo de imagem).
    if (inMath(el) || !el.isConnected || (tagOf(el) === 'style' && el.closest('svg'))) return
    count(removed, REMOVED[tagOf(el)])
    el.remove()
  })
  const walker = doc.createTreeWalker(body, 128) // comentários
  const comments = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) comments.push(node)
  comments.forEach((node) => node.remove())
  let events = 0
  let styles = 0
  for (const el of body.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name)) { el.removeAttribute(attr.name); events += 1 }
    }
    if (el.hasAttribute('style')) styles += 1
  }
  count(removed, 'eventos (on...)', events)

  // 2. Navegação da página: <nav> e linhas só com "Índice", "Anterior", "Próxima".
  body.querySelectorAll('nav, [role="navigation"]').forEach((el) => {
    if (!el.isConnected) return
    navRemoved += 1
    el.remove()
  })
  body.querySelectorAll('p, div, footer, header, li').forEach((el) => {
    if (!el.isConnected || el.querySelector('img, table, pre, h1, h2, h3, h4, h5, h6')) return
    const links = Array.from(el.querySelectorAll('a'))
    if (!links.length || !links.every((a) => NAV_TEXT.test(a.textContent || ''))) return
    const rest = el.cloneNode(true)
    rest.querySelectorAll('a').forEach((a) => a.remove())
    if (!NAV_SEPARATORS.test(rest.textContent || '')) return
    navRemoved += 1
    el.remove()
  })

  // 3. Conteúdo escondido pela página (a resposta que um botão mostrava): fica num
  // <details>, para o texto não se perder nem aparecer de cara.
  body.querySelectorAll('[hidden], [style]').forEach((el) => {
    if (!el.isConnected || inMath(el) || (!el.hasAttribute('hidden') && !/display\s*:\s*none/i.test(el.getAttribute('style') || ''))) return
    if (!(el.textContent || '').trim() || INLINE.has(tagOf(el)) || ['span', 'font'].includes(tagOf(el))) { el.remove(); return }
    const details = doc.createElement('details')
    const summary = doc.createElement('summary')
    summary.textContent = 'Mostrar conteúdo'
    details.appendChild(summary)
    el.removeAttribute('hidden')
    el.removeAttribute('style')
    el.replaceWith(details)
    details.appendChild(el)
    hiddenKept += 1
  })

  // 4. Conteúdo incorporado (iframe, object, embed): vira um link para abrir.
  body.querySelectorAll('iframe, frame, object, embed').forEach((el) => {
    if (!el.isConnected) return
    const src = (el.getAttribute('src') || el.getAttribute('data') || '').trim()
    const title = (el.getAttribute('title') || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
    count(removed, `conteúdo incorporado (${tagOf(el)})`)
    if (!src || /^(?:javascript|vbscript|data|blob|about):/i.test(src)) { el.remove(); return }
    const p = doc.createElement('p')
    const a = doc.createElement('a')
    a.setAttribute('href', src)
    a.textContent = title ? `Conteúdo incorporado: ${title}` : 'Conteúdo incorporado na página original (abrir)'
    p.appendChild(a)
    el.replaceWith(p)
    stats.linksIncorporados += 1
  })

  // 5. SVG escrito na página: vira um arquivo de imagem (o leitor não mostra SVG no texto).
  body.querySelectorAll('svg').forEach((svg) => {
    if (!svg.isConnected || (svg.parentElement && svg.parentElement.closest('svg'))) return
    const decorative = svg.getAttribute('aria-hidden') === 'true' || ((svg.closest('a, button')) && (svg.closest('a, button').textContent || '').trim())
    const cleaned = decorative ? null : cleanSvgText(new XMLSerializer().serializeToString(svg))
    if (!cleaned) { svg.remove(); return }
    const titleEl = Array.from(svg.children).find((child) => tagOf(child) === 'title')
    const img = doc.createElement('img')
    img.setAttribute('src', saveImage(new TextEncoder().encode(cleaned), '.svg', 'desenho'))
    img.setAttribute('alt', (svg.getAttribute('aria-label') || (titleEl && titleEl.textContent) || '').replace(/\s+/g, ' ').trim())
    svg.replaceWith(img)
  })

  // 6. Imagens: <picture> fica com a <img>; data: vira arquivo; endereço com programa sai.
  body.querySelectorAll('picture').forEach((picture) => {
    const img = picture.querySelector('img')
    const source = picture.querySelector('source[srcset]')
    if (img && !img.getAttribute('src') && source) img.setAttribute('src', source.getAttribute('srcset').trim().split(/\s+/)[0])
    picture.replaceWith(...(img ? [img] : []))
  })
  body.querySelectorAll('img').forEach((img) => {
    let src = (img.getAttribute('src') || '').trim()
    const lazy = (img.getAttribute('data-src') || img.getAttribute('data-original') || '').trim()
    if (lazy && (!src || /^data:image\/gif/i.test(src))) src = lazy
    if (!src && img.getAttribute('srcset')) src = img.getAttribute('srcset').trim().split(/\s+/)[0]
    if (!src || /^(?:javascript|vbscript|blob|file|about):/i.test(src)) {
      badImages += src ? 1 : 0
      img.remove()
      return
    }
    if (/^data:/i.test(src)) {
      const found = dataImage(src)
      // SVG embutido passa pela mesma limpeza do SVG escrito na página.
      if (found && found.ext === '.svg' && found.bytes) {
        const cleaned = cleanSvgText(new TextDecoder().decode(found.bytes))
        found.bytes = cleaned ? new TextEncoder().encode(cleaned) : null
      }
      if (!found || !found.bytes || found.bytes.length > MAX_EMBEDDED_IMAGE || !signatureMatches(found.bytes, found.ext)) {
        badImages += 1
        img.remove()
        return
      }
      src = saveImage(found.bytes, found.ext, 'imagem')
    } else if (/^(?:https?:)?\/\//i.test(src)) {
      if (externas.length < 50 && !externas.includes(src)) externas.push(src)
    }
    img.setAttribute('src', src)
    const alt = (img.getAttribute('alt') ?? img.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim()
    if (!alt) noAlt += 1
    img.setAttribute('alt', fixText(alt))
    stats.imagens += 1
  })

  // 7. Links: endereço com programa vira texto; âncora sem endereço sai (o texto fica).
  body.querySelectorAll('a').forEach((a) => {
    const href = (a.getAttribute('href') || '').trim()
    if (!href || /^(?:javascript|vbscript|data|blob|file):/i.test(href)) {
      if (href) count(removed, 'links com programa (javascript:)')
      if (a.getAttribute('id') || a.getAttribute('name')) {
        const marker = doc.createElement('span')
        marker.setAttribute('data-ancora', a.getAttribute('id') || a.getAttribute('name'))
        a.before(marker)
      }
      a.replaceWith(...Array.from(a.childNodes))
      return
    }
    stats.links += 1
  })

  // 8. Caixas de destaque viram avisos; o rótulo repetido ("Atenção:") sai.
  Array.from(body.querySelectorAll('div, aside, section, blockquote, p')).forEach((el) => {
    if (!el.isConnected || (el.parentElement && el.parentElement.closest('[data-aviso]'))) return
    let type = calloutTypeOf(el)
    if (!type) return
    const quote = doc.createElement('blockquote')
    quote.setAttribute('data-aviso', type)
    Array.from(el.childNodes).forEach((node) => quote.appendChild(node))
    type = labelType(quote, type)
    quote.setAttribute('data-aviso', type)
    dropCalloutLabel(quote, type)
    if (!(quote.textContent || '').trim() && !quote.querySelector('img')) { el.remove(); return }
    // <p class="nota"> vira citação com o texto num parágrafo.
    if (Array.from(quote.childNodes).every(isInlineNode)) {
      const p = doc.createElement('p')
      Array.from(quote.childNodes).forEach((node) => p.appendChild(node))
      quote.appendChild(p)
    }
    const mark = doc.createElement('p')
    mark.textContent = `${CALLOUT_MARK}${type}`
    quote.insertBefore(mark, quote.firstChild)
    el.replaceWith(quote)
    stats.avisos += 1
  })

  // 9. Código: um <pre><code class="language-x"> só com o texto.
  body.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement && pre.parentElement.closest('pre')) return
    const children = Array.from(pre.childNodes).filter((node) => !isBlank(node))
    const code = children.length === 1 && tagOf(children[0]) === 'code' ? children[0] : null
    const language = languageOf(pre, code)
    const textValue = codeTextOf(code || pre)
    const fresh = doc.createElement('code')
    if (language) fresh.setAttribute('class', `language-${language}`)
    fresh.textContent = textValue.replace(/\n$/, '')
    const box = doc.createElement('pre')
    box.appendChild(fresh)
    pre.replaceWith(box)
    stats.codigos += 1
  })

  // 10. Tabelas: a de uma célula só (página montada em tabela) sai; a primeira linha só de
  // títulos vira o cabeçalho; parágrafos na célula viram quebras de linha.
  body.querySelectorAll('colgroup, col').forEach((el) => el.remove())
  Array.from(body.querySelectorAll('table')).reverse().forEach((table) => {
    const cells = table.querySelectorAll('td, th')
    if (cells.length === 1 && !table.querySelector('table')) {
      const holder = doc.createElement('div')
      Array.from(cells[0].childNodes).forEach((node) => holder.appendChild(node))
      table.replaceWith(holder)
      return
    }
    const rows = Array.from(table.rows || [])
    if (!table.tHead && rows.length > 1 && Array.from(rows[0].cells).every((cell) => tagOf(cell) === 'th')) {
      const thead = doc.createElement('thead')
      thead.appendChild(rows[0])
      table.insertBefore(thead, table.firstChild)
    }
    table.querySelectorAll('th, td').forEach((cell) => {
      const align = (cell.getAttribute('align') || (/text-align\s*:\s*(left|center|right)/i.exec(cell.getAttribute('style') || '') || [])[1] || '').toLowerCase()
      if (['left', 'center', 'right'].includes(align)) cell.setAttribute('align', align)
      else cell.removeAttribute('align')
      // O alinhamento do título vale para a coluna (como no Markdown), se a célula não diz outro.
      const head = table.tHead && table.tHead.rows[0]
      const column = head && cell.parentElement && cell.parentElement.parentElement !== table.tHead ? head.cells[cell.cellIndex] : null
      if (column && column.getAttribute('align') && !cell.getAttribute('align') && cell.colSpan === 1) cell.setAttribute('align', column.getAttribute('align'))
      const blocks = Array.from(cell.children).filter((child) => tagOf(child) === 'p')
      blocks.forEach((p, index) => p.replaceWith(...Array.from(p.childNodes), ...(index < blocks.length - 1 ? [doc.createElement('br')] : [])))
    })
    stats.tabelas += 1
  })
  body.querySelectorAll('figcaption').forEach((caption) => {
    const p = doc.createElement('p')
    const em = doc.createElement('em')
    Array.from(caption.childNodes).forEach((node) => em.appendChild(node))
    p.appendChild(em)
    caption.replaceWith(p)
  })
  body.querySelectorAll('input').forEach((input) => {
    const box = (input.getAttribute('type') || '').toLowerCase() === 'checkbox' && input.closest('li')
    if (!box) { count(removed, 'campos de formulário'); input.remove() }
  })
  body.querySelectorAll('form').forEach(() => count(removed, 'formulários (ficou o texto)'))
  body.querySelectorAll('video, audio').forEach((media) => media.setAttribute('controls', ''))

  // 11. Elementos desconhecidos e caixas sem papel saem (o conteúdo fica); o que é de
  // linha e ficou vazio (ícone de fonte) sai.
  Array.from(body.querySelectorAll('*')).reverse().forEach((el) => {
    if (!el.isConnected || inMath(el) || tagOf(el) === 'math') return
    const tag = tagOf(el)
    if (el.hasAttribute('data-ancora')) return
    if (CONTAINERS.has(tag) || (!INLINE.has(tag) && !KEPT_BLOCKS.has(tag) && tag !== 'blockquote')) {
      const anchor = el.getAttribute('id')
      const heading = anchor && el.querySelector('h1, h2, h3, h4')
      if (heading && !anchorHeading.has(anchor)) anchorHeading.set(anchor, heading)
      else if (anchor) {
        const marker = doc.createElement('span')
        marker.setAttribute('data-ancora', anchor)
        el.before(marker)
      }
      unwrapContainer(el)
      return
    }
    if (INLINE.has(tag) && !['br', 'img', 'input'].includes(tag) && !(el.textContent || '').trim() && !el.querySelector('img, br, math')) el.remove()
  })
  // Corpo só com texto (sem parágrafo): um parágrafo.
  if (Array.from(body.childNodes).some((node) => isInlineNode(node) && !isBlank(node))) {
    const wrapper = doc.createElement('div')
    Array.from(body.childNodes).forEach((node) => wrapper.appendChild(node))
    body.appendChild(wrapper)
    unwrapContainer(wrapper)
  }

  // 12. Texto: espaços como o navegador mostra (fora do código) e acentos trocados de volta.
  const textWalker = doc.createTreeWalker(body, 4)
  for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
    if (node.parentElement && node.parentElement.closest('pre')) continue
    node.data = fixText(node.data.replace(/[ \t\r\n\f]+/g, ' '))
  }
  body.querySelectorAll('[title]').forEach((el) => el.setAttribute('title', fixText(el.getAttribute('title'))))

  // 13. Link para um trecho da página (#id): o id que o leitor dá ao título (sec-<slug>,
  // com -2, -3 quando o título se repete, como o addHeadingIds do contentMarkdown.js).
  const headings = Array.from(body.querySelectorAll('h1, h2, h3, h4'))
  const headingIds = new Map()
  const taken = new Set()
  headings.forEach((heading) => {
    const base = `${HEADING_ID_PREFIX}${headingSlug(heading.textContent)}`
    let id = base
    for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`
    taken.add(id)
    headingIds.set(heading, id)
  })
  const ordered = Array.from(body.querySelectorAll('h1, h2, h3, h4, h5, h6, [id], [data-ancora]'))
  const targetOf = new Map()
  let lastHeading = null
  ordered.forEach((el) => {
    if (headingIds.has(el)) lastHeading = el
    const id = el.getAttribute('data-ancora') || el.getAttribute('id')
    if (!id || targetOf.has(id)) return
    const inner = headingIds.has(el) ? el : el.querySelector && el.querySelector('h1, h2, h3, h4')
    const target = inner || lastHeading
    if (target) targetOf.set(id, headingIds.get(target))
  })
  anchorHeading.forEach((heading, id) => {
    if (!targetOf.has(id) && headingIds.has(heading)) targetOf.set(id, headingIds.get(heading))
  })
  body.querySelectorAll('[data-ancora]').forEach((el) => el.remove())
  body.querySelectorAll('a[href^="#"]').forEach((a) => {
    const target = targetOf.get(decodeURIComponentSafe(a.getAttribute('href').slice(1)))
    if (target) a.setAttribute('href', `#${target}`)
    else if (a.getAttribute('href') !== '#') { lostAnchors += 1; a.replaceWith(...Array.from(a.childNodes)) }
    else a.replaceWith(...Array.from(a.childNodes))
  })

  // 14. Atributos: só os que o Markdown escreve (style, class, id e o resto saem).
  let classes = 0
  for (const el of Array.from(body.querySelectorAll('*'))) {
    const tag = tagOf(el)
    if (inMath(el)) {
      for (const attr of Array.from(el.attributes)) if (/^(?:on|style$|class$|id$|href$|xlink:href$)/i.test(attr.name)) el.removeAttribute(attr.name)
      continue
    }
    const kept = KEPT_ATTRS[tag] || []
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name === 'class' && !(tag === 'code' && /^language-[\w+#.-]+$/.test(attr.value))) classes += 1
      if (!kept.includes(name) || (tag === 'code' && name === 'class' && !/^language-[\w+#.-]+$/.test(attr.value))) el.removeAttribute(attr.name)
    }
    if (tag === 'img' && el.getAttribute('src') && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(el.getAttribute('src'))) {
      el.setAttribute('src', `${RELATIVE_MARK}${el.getAttribute('src')}`)
    }
  }
  if (styles) count(removed, 'estilos escritos nos elementos (style)', styles)
  if (classes) count(removed, 'classes de estilo (class)', classes)

  stats.titulos = body.querySelectorAll('h1, h2, h3, h4, h5, h6').length
  stats.paragrafos = body.querySelectorAll('p').length
  stats.listas = body.querySelectorAll('ul, ol').length

  // 15. Markdown pelo serializador do Editor; as marcas voltam ao texto final.
  let markdown = htmlToMarkdown(body)
  markdown = markdown.split(RELATIVE_MARK).join('')
  markdown = markdown.replace(new RegExp(`^([ \\t]*(?:>[ \\t]?)+)${CALLOUT_MARK}([A-Z]+)\\n(?:[ \\t]*(?:>[ \\t]?)+\\n)?`, 'gm'), '$1[!$2]\n')
  markdown = markdown.replace(new RegExp(`${CALLOUT_MARK}([A-Z]+)`, 'g'), '[!$1]')
  if (!markdown.replace(/[#>*_`\-|\s[\]!]/g, '')) {
    throw new Error('a página não tem texto (o conteúdo dela é montado por programa)')
  }
  stats.tabelasHtml = (markdown.match(/^\s*<table\b/gim) || []).length

  // Avisos para o relatório da importação.
  const removedList = Array.from(removed.entries()).filter(([, total]) => total > 0)
  if (removedList.length) aviso('conversao_removido', `Tirado da página (o leitor não roda programa nem usa o visual próprio dela): ${removedList.map(([item, total]) => `${item}: ${total}`).join('; ')}.`)
  if (stats.linksIncorporados) aviso('conversao_incorporado', `Conteúdo incorporado (iframe, object ou embed) trocado por um link: ${stats.linksIncorporados}. O leitor não mostra outra página dentro da apostila; confira se o link abre sem internet.`, 'aviso')
  if (arquivos.length) aviso('conversao_imagens', `Imagens escritas dentro do HTML (data: ou SVG) que viraram arquivo: ${arquivos.length}.`)
  if (badImages) aviso('conversao_imagem_invalida', `Imagens que não puderam entrar (formato que a apostila não mostra, dado corrompido ou endereço com programa): ${badImages}; ficaram de fora.`, 'aviso')
  if (noAlt) aviso('conversao_sem_alt', `Imagens sem texto alternativo: ${noAlt}. Escreva o texto no Editor, para quem usa leitor de tela.`)
  if (stats.avisos) aviso('conversao_avisos', `Caixas de destaque que viraram avisos do leitor (Nota, Dica, Importante, Atenção, Cuidado): ${stats.avisos}.`)
  if (navRemoved) aviso('conversao_navegacao', `Menu e links de navegação da página (Índice, Anterior, Próxima) tirados: ${navRemoved}. O IClass tem a própria navegação.`)
  if (hiddenKept) aviso('conversao_escondido', `Trechos que a página escondia (mostrados por um botão) que ficaram em "Mostrar conteúdo": ${hiddenKept}.`)
  if (lostAnchors) aviso('conversao_link_interno', `Links para um trecho da página que não é um título: ${lostAnchors}; viraram só texto.`)
  if (stats.tabelasHtml) aviso('conversao_tabela_html', `Tabelas que ficaram em HTML (célula mesclada ou lista dentro da célula): ${stats.tabelasHtml}. O aluno vê igual; no Editor, essa apostila abre em Markdown.`)
  if (mojibakeFixed && !mojibakeSuspect) aviso('codificacao_trocada', 'A página tinha acentos trocados (texto UTF-8 relido como Latin-1); os acentos foram corrigidos.', 'aviso')
  if (mojibakeSuspect) aviso('codificacao_duvidosa', 'A página parece ter acentos trocados (texto UTF-8 relido como Latin-1) que não puderam ser corrigidos; confira os acentos.', 'aviso')

  return {
    markdown,
    arquivos,
    avisos,
    relatorio: {
      caminho,
      titulo: htmlTitle(String(source || '')),
      entrou: stats,
      ficouDeFora: removedList.map(([item, total]) => ({ item, quantidade: total })),
      imagensExternas: externas,
    },
  }
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    return value
  }
}

// A interface que o plano do pacote injeta (opção convertHtml do ucPackagePlan.js):
// convertHtml({ html, caminho, ler }) => { markdown, arquivos, avisos, relatorio }. ler(caminho
// relativo) lê outro arquivo da pasta; o conversor não precisa dele hoje (as imagens da pasta
// continuam arquivos da pasta, que o plano leva).
export function convertHtml({ html, caminho = '' } = {}) {
  return convertMaterialHtml(html, { caminho })
}

export default convertHtml
