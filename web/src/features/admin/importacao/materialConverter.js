// Conversor de apostila HTML para Markdown (fase 4, AG9b / G3-L1b; D14 e D16 do desenho G3;
// contratos C-G3-2 e C-G3-8). É o conversor que o plano do pacote de unidade
// (ucPackagePlan.js) usa por padrão quando a apostila só existe em HTML.
//
// O HTML de fora nunca é publicado como está. A página é lida pelo DOMParser do navegador
// (documento inerte: nada roda, nada carrega) e volta como Markdown pelo serializador do
// Editor (htmlToMarkdown, markdownSerializer.js), o mesmo que o modo visual usa:
// - sai tudo que roda programa ou traz o visual próprio da página: script, style, link,
//   meta, iframe e frame (viram um link), object e embed (viram um link), formulário (fica
//   o texto, saem os campos), canvas, botão, eventos (on...), style e class; endereço com
//   programa (javascript:, também escrito 'java&#9;script:') sai do link, da imagem, do
//   vídeo e do áudio. O iframe vira link (D16 do desenho: "iframe trocado por link");
// - página com partes interativas (botões, campos, trechos montados por script): a original
//   fica guardada para a equipe (guardarOriginal); quase toda interativa, não vira unidade.
//   Os botões da interface (menu, tema, Copiar, Anterior/Próxima, busca) não contam;
// - imagens embutidas (data:) e SVG escritos no meio da página viram arquivos (o plano põe
//   em midia/imagens, junto das outras imagens da apostila: o SVG não é aceito em
//   midia/uploads), com o nome pelo sha256, sem repetir a mesma imagem;
// - caminhos relativos (imagens, anexos, outra apostila) ficam relativos à pasta da página,
//   como numa apostila .md: quem os reescreve é o plano do pacote;
// - caixas de destaque (class com nota, dica, importante, atenção, cuidado, alert, callout)
//   viram os avisos do leitor (> [!NOTE], contrato C-G3-1);
// - link para um trecho da própria página (#id) vai para o id que o leitor dá ao título
//   (sec-<slug>, headingSlug do contentMarkdown.js);
// - texto UTF-8 que já foi lido como Latin-1 (os acentos trocados, também em entidades) volta
//   certo antes de tudo (materialAccents.js): na página no resto certa, só o bloco colado de
//   um arquivo trocado; o exemplo entre aspas e o código ficam;
// - o menu e os botões de navegação da página (Índice, Anterior, Próxima) saem: o leitor
//   tem a própria navegação.
// O que entrou e o que ficou de fora vai em `relatorio` e nos avisos, que o plano junta ao
// relatório da importação. Sem pacote npm e sem nenhum nome de escola.
import { htmlToMarkdown } from '../../../lib/markdownSerializer.js'
import { HEADING_ID_PREFIX, headingSlug } from '../../../lib/contentMarkdown.js'
import { ROTULO_IMAGEM_SEM_DESCRICAO, isDecorativeImage } from '../../../lib/contentA11y.js'
import { decodeText, htmlTitle } from './materialText.js'
import { fixPageAccents } from './materialAccents.js'
import { calloutTypeOf, dropCalloutLabel, labelType } from './materialCallouts.js'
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
  a: ['href', 'title'], img: ['src', 'alt', 'title', 'role'], th: ['colspan', 'rowspan', 'align'], td: ['colspan', 'rowspan', 'align'],
  ol: ['start'], code: ['class'], details: ['open'], abbr: ['title'], input: ['type', 'checked', 'disabled'],
  video: ['src', 'controls', 'poster'], audio: ['src', 'controls'], source: ['src', 'type'], track: ['src', 'kind', 'srclang', 'label', 'default'],
}
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'
const SVG_NS = 'http://www.w3.org/2000/svg'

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
// Página que é quase toda interativa (exercício montado por programa): com campos de resposta
// ou lugares que o script preenchia e menos palavras que isto depois de tirar os botões,
// campos e scripts, não vira unidade (o plano guarda a página como veio, escondida dos alunos).
const MIN_WORDS_INTERACTIVE = 80
// Esquemas de endereço que abrem no navegador do aluno (o resto sai ou vira texto).
const WEB_SCHEMES = new Set(['http', 'https', 'ftp', 'mailto', 'tel'])
const PROGRAM_SCHEMES = new Set(['javascript', 'vbscript', 'livescript'])

// Imagem decorativa (fase 4, A4a; CRIT-09): a marca da página (role="presentation" ou
// "none", ou aria-hidden="true" na imagem ou num elemento em volta) vira a marca da apostila,
// alt="" com role="presentation" (isDecorativeImage, contentA11y.js), e o leitor do aluno a
// deixa calada. Sem a marca, o alt vazio é imagem sem descrição, como na apostila .md: muito
// programa escreve alt="" em toda imagem que ficou sem descrição.
const isMarkedDecorative = (el) => isDecorativeImage(el) || !!el.closest('[aria-hidden="true"]')
const tagOf = (node) => (node && node.nodeType === ELEMENT ? node.localName.toLowerCase() : '')
const isBlank = (node) => node.nodeType === TEXT && !node.data.trim()
const inMath = (el) => el.namespaceURI === MATHML_NS || !!(el.closest && el.closest('math'))
const isInlineNode = (node) => node.nodeType === TEXT || (node.nodeType === ELEMENT && (INLINE.has(tagOf(node)) || tagOf(node) === 'math'))
const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function count(stats, key, amount = 1) {
  if (key) stats.set(key, (stats.get(key) || 0) + amount)
}

// Endereço como o navegador o lê: sem tab e quebra de linha em lugar nenhum e sem espaço ou
// caractere de controle nas pontas ('java&#9;script:' é 'javascript:' para o navegador).
export function cleanUrl(value) {
  return String(value || '').replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
}

// Tipo de um endereço já limpo: 'ancora' (#trecho), 'relativo' (arquivo da pasta), 'web'
// (http, https, ftp, mailto, tel e '//'), 'data', 'programa' (javascript:, vbscript:) ou
// 'outro' (file:, blob:, about:..., que não abrem no navegador do aluno).
export function urlKind(url) {
  if (url.startsWith('#')) return 'ancora'
  if (url.startsWith('//')) return 'web'
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)
  if (!scheme) return 'relativo'
  const name = scheme[1].toLowerCase()
  if (WEB_SCHEMES.has(name)) return 'web'
  if (name === 'data') return 'data'
  return PROGRAM_SCHEMES.has(name) ? 'programa' : 'outro'
}
const isPageAddress = (url) => urlKind(url) === 'relativo' || /^(?:https?:)?\/\//i.test(url)

// Partes da página que só funcionam com programa: campos de resposta e botões (o botão que só
// mostrava um trecho escondido conta à parte, porque o trecho fica em "Mostrar conteúdo") e,
// quando a página tem script, os lugares vazios que ele preenchia ('<div id="quiz"></div>').
// Não contam os botões e campos da interface da página, que o leitor do IClass já tem ou não
// precisa: os do menu, do cabeçalho e do rodapé (nav, header, footer, barra de ferramentas),
// a busca, o "Copiar" ao lado do código e os de tema, impressão, fonte e navegação.
const INTERFACE_AREA = 'nav, header, footer, search, [role="navigation"], [role="toolbar"], [role="banner"], [role="contentinfo"], [role="menubar"], [role="menu"], [role="search"]'
const INTERFACE_BUTTON = /(?:^|[^a-z])(?:copiar|copy|clipboard|tema|theme|escuro|claro|dark|light|contraste|contrast|imprimir|print|menu|hamburger|fechar|close|voltar|topo|top|anterior|proxim[ao]|next|prev|previous|fonte|font|zoom|aumentar|diminuir|fullscreen|tela cheia|compartilhar|share|sumario|indice|buscar|busca|search|pesquisar)(?:$|[^a-z])/
const INTERFACE_PLACE = /(?:^|[^a-z])(?:menu|nav|navbar|navegacao|sidebar|toc|sumario|indice|busca|search|header|footer|cabecalho|rodape|topo|tema|theme)(?:$|[^a-z])/
// As cores e tamanhos do Bootstrap ('btn btn-dark', 'btn-light') não dizem o que o botão faz.
const STYLE_CLASS = /(?:^|\s)btn(?:-(?:outline-)?(?:primary|secondary|success|danger|warning|info|light|dark|link|sm|lg|block))?(?=\s|$)/g
const isInterfaceButton = (el) => {
  const label = fold([el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), (el.getAttribute('class') || '').replace(STYLE_CLASS, ' '), el.getAttribute('id'), el.getAttribute('value')].filter(Boolean).join(' '))
  if (INTERFACE_BUTTON.test(label)) return true
  // Ao lado do código, só o botão sem texto (o ícone de copiar); 'Executar' é do exercício.
  const near = [el.previousElementSibling, el.nextElementSibling].some((sibling) => tagOf(sibling) === 'pre' || !!(sibling && sibling.querySelector && sibling.querySelector('pre')))
  return (near || !!el.closest('pre') || !!(el.parentElement && el.parentElement.querySelector(':scope > pre'))) && !/[a-z0-9]/.test(fold(el.textContent || el.getAttribute('value') || el.getAttribute('aria-label') || ''))
}
// Script que só mostra a página (fórmulas, cores do código, tema, contador de visitas): não
// preenche nenhum lugar vazio da apostila.
const DISPLAY_SCRIPT = /mathjax|katex|highlight|hljs|prism|(?:^|[^a-z])(?:tema|theme)(?:[^a-z]|$)|dark-?mode|modo-?escuro|analytics|gtag|googletagmanager|datalayer/i
const WRITES_PAGE = /innerHTML|outerHTML|appendChild|append\(|insertAdjacent|createElement|textContent\s*=|document\.write/
const fillsPlaces = (script) => {
  const src = script.getAttribute('src')
  return src ? !DISPLAY_SCRIPT.test(src) : (!DISPLAY_SCRIPT.test(script.textContent) || WRITES_PAGE.test(script.textContent))
}

function interactiveParts(doc, body) {
  let campos = 0
  let botoes = 0
  let interface_ = 0
  body.querySelectorAll('button, select, textarea, canvas, input, [contenteditable]').forEach((el) => {
    if (inMath(el)) return
    const type = (el.getAttribute('type') || '').toLowerCase()
    if (tagOf(el) === 'input' && (type === 'hidden' || (type === 'checkbox' && el.closest('li')))) return
    const button = tagOf(el) === 'button' || (tagOf(el) === 'input' && ['button', 'submit', 'reset', 'image'].includes(type))
    if (el.closest(INTERFACE_AREA) || (tagOf(el) === 'input' && type === 'search') || (button && isInterfaceButton(el))) interface_ += 1
    else if (button) botoes += 1
    else campos += 1
  })
  let vazios = 0
  if (Array.from(doc.querySelectorAll('script')).some(fillsPlaces)) {
    // O destino de um link da própria página ('<div id="exemplo-1"></div>') é uma âncora.
    const targets = new Set(Array.from(body.querySelectorAll('a[href^="#"]')).map((a) => decodeURIComponentSafe(a.getAttribute('href').slice(1))))
    body.querySelectorAll('div[id], section[id], main[id], article[id], ul[id], ol[id], table[id], tbody[id], form[id], p[id]').forEach((el) => {
      if (el.closest(INTERFACE_AREA) || targets.has(el.getAttribute('id')) || (el.textContent || '').trim() || el.querySelector('img, svg, video, audio, iframe, object, embed, picture, math')) return
      // O menu, o sumário e a busca que o script monta ('<div id="menu">') são interface.
      if (INTERFACE_PLACE.test(fold(`${el.getAttribute('id')} ${el.getAttribute('class') || ''}`))) return
      vazios += 1
    })
  }
  return { campos, botoes, vazios, interface: interface_ }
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

// SVG sem programa: sem script, foreignObject, eventos e endereço de fora; sem animação que
// troca um endereço ('<set attributeName="href" to="javascript:...">') e sem estilo que
// carrega arquivo de fora (@import, url(http...)).
function cleanSvgText(svgText) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || tagOf(root) !== 'svg' || doc.getElementsByTagName('parsererror').length) return null
  root.querySelectorAll('script, foreignObject, foreignobject, iframe, object, embed').forEach((el) => el.remove())
  root.querySelectorAll('set, animate, animateMotion, animatemotion, animateTransform, animatetransform, discard').forEach((el) => {
    const target = (el.getAttribute('attributeName') || el.getAttribute('attributename') || '').toLowerCase()
    const values = cleanUrl(`${el.getAttribute('to') || ''} ${el.getAttribute('values') || ''} ${el.getAttribute('from') || ''}`)
    if (/href$/.test(target) || target.startsWith('on') || /script:/i.test(values)) el.remove()
  })
  root.querySelectorAll('style').forEach((style) => {
    style.textContent = style.textContent.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!#|data:image\/)[^)]*\)/gi, 'none')
  })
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
// data }], avisos: [{ codigo, mensagem, nivel }], guardarOriginal, relatorio }. Os caminhos
// de 'arquivos' e os do markdown são relativos à pasta do HTML. guardarOriginal: a página
// tinha partes interativas que a unidade não tem (o plano guarda a original para a equipe).
// Lança Error quando não há DOMParser, a página não tem texto ou é quase toda interativa (o
// plano guarda a apostila como veio, escondida dos alunos).
export function convertMaterialHtml(html, { caminho = '' } = {}) {
  if (typeof DOMParser === 'undefined') throw new Error('este navegador não lê páginas HTML')
  const avisos = []
  const aviso = (codigo, mensagem, nivel = 'info') => avisos.push({ codigo, mensagem, nivel })
  let source = html
  if (typeof html !== 'string') {
    const decoded = decodeText(html, { repair: false })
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
  let badImages = 0
  let noAlt = 0
  let lostAnchors = 0
  let navRemoved = 0
  let hiddenKept = 0
  let dataLinks = 0
  const anchorHeading = new Map() // id de uma caixa que saiu -> o primeiro título dela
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

  // 0. Acentos trocados de volta (materialAccents.js) antes de tudo: o menu ('« Índice'), o
  // rótulo das caixas ('Atenção:') e os botões da interface só são reconhecidos com os
  // acentos certos. Depois, as partes interativas (antes de saírem) decidem se a página
  // original fica guardada.
  const accents = fixPageAccents(doc, body)
  const parts = interactiveParts(doc, body)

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
    const src = cleanUrl(el.getAttribute('src') || el.getAttribute('data'))
    const title = (el.getAttribute('title') || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()
    count(removed, `conteúdo incorporado (${tagOf(el)})`)
    // Só vira link o endereço de uma página (da pasta ou da internet); o resto sai.
    if (!src || !isPageAddress(src)) { el.remove(); return }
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
    const decorative = isMarkedDecorative(svg) || ((svg.closest('a, button')) && (svg.closest('a, button').textContent || '').trim())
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
    let src = cleanUrl(img.getAttribute('src'))
    const lazy = cleanUrl(img.getAttribute('data-src') || img.getAttribute('data-original'))
    if (lazy && (!src || /^data:image\/gif/i.test(src))) src = lazy
    if (!src && img.getAttribute('srcset')) src = cleanUrl(img.getAttribute('srcset').trim().split(/\s+/)[0])
    if (!src || !(isPageAddress(src) || urlKind(src) === 'data')) {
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
    stats.imagens += 1
    // A imagem que a página marca como decorativa fica só com o endereço e a marca da apostila,
    // nesta ordem (isMarkedDecorative).
    if (isMarkedDecorative(img)) {
      for (const attr of Array.from(img.attributes)) img.removeAttribute(attr.name)
      img.setAttribute('src', src)
      img.setAttribute('alt', '')
      img.setAttribute('role', 'presentation')
      return
    }
    img.removeAttribute('role')
    const alt = (img.getAttribute('alt') ?? img.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim()
    if (!alt) noAlt += 1
    img.setAttribute('alt', alt)
  })

  // 7. Links: endereço com programa, arquivo escrito no link (data:) e endereço que só abre
  // no computador de quem fez a página (file:, blob:) viram texto; âncora sem endereço sai
  // (o texto fica).
  body.querySelectorAll('a').forEach((a) => {
    const href = cleanUrl(a.getAttribute('href'))
    const kind = href ? urlKind(href) : ''
    if (!href || ['programa', 'data', 'outro'].includes(kind)) {
      if (kind === 'programa') count(removed, 'links com programa (javascript:)')
      else if (kind === 'outro') count(removed, 'links para o computador de quem fez a página (file:, blob:)')
      else if (kind === 'data') dataLinks += 1
      if (a.getAttribute('id') || a.getAttribute('name')) {
        const marker = doc.createElement('span')
        marker.setAttribute('data-ancora', a.getAttribute('id') || a.getAttribute('name'))
        a.before(marker)
      }
      a.replaceWith(...Array.from(a.childNodes))
      return
    }
    a.setAttribute('href', href)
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
  // Vídeo e áudio: só endereço de arquivo da pasta ou da internet (o resto sai do atributo).
  body.querySelectorAll('video, audio, source, track').forEach((media) => {
    ;['src', 'poster'].forEach((name) => {
      if (!media.hasAttribute(name)) return
      const value = cleanUrl(media.getAttribute(name))
      if (value && isPageAddress(value)) media.setAttribute(name, value)
      else {
        media.removeAttribute(name)
        if (value) count(removed, 'endereços com programa em vídeo ou áudio')
      }
    })
  })
  // Sem nenhum endereço que sobrou, o vídeo seria uma caixa vazia: sai.
  body.querySelectorAll('source, track').forEach((el) => { if (!el.getAttribute('src')) el.remove() })
  body.querySelectorAll('video, audio').forEach((media) => { if (!media.getAttribute('src') && !media.querySelector('source')) media.remove() })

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

  // 12. Texto: espaços como o navegador mostra (fora do código; os acentos já voltaram no 0).
  const textWalker = doc.createTreeWalker(body, 4)
  for (let node = textWalker.nextNode(); node; node = textWalker.nextNode()) {
    if (!(node.parentElement && node.parentElement.closest('pre'))) node.data = node.data.replace(/[ \t\r\n\f]+/g, ' ')
  }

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
  // Exercício interativo: o botão que só mostrava um trecho escondido não conta (o trecho
  // ficou em "Mostrar conteúdo"), nem os da interface da página (interactiveParts). Só é
  // recusada a página curta com campos de resposta ou lugares que o script preenchia: um botão
  // sozinho (abertura curta de uma situação de aprendizagem com "Conferir") não a recusa.
  const interativo = parts.campos + parts.vazios + Math.max(0, parts.botoes - hiddenKept)
  const words = ((body.textContent || '').match(/[\p{L}\p{N}]+/gu) || []).length
  if (parts.campos + parts.vazios && words < MIN_WORDS_INTERACTIVE) {
    throw new Error('a página é quase toda interativa, com campos de resposta ou partes montadas por programa, e o texto que sobra sem elas não forma uma apostila')
  }
  stats.tabelasHtml = (markdown.match(/^\s*<table\b/gim) || []).length

  // Avisos para o relatório da importação.
  const removedList = Array.from(removed.entries()).filter(([, total]) => total > 0)
  if (removedList.length) aviso('conversao_removido', `Tirado da página (o leitor não roda programa nem usa o visual próprio dela): ${removedList.map(([item, total]) => `${item}: ${total}`).join('; ')}.`, interativo ? 'aviso' : 'info')
  if (interativo) aviso('conversao_interativo', `A página tinha partes que só funcionam com programa (botões, campos de resposta ou trechos montados por script): ${interativo}. Elas não estão na unidade; confira se o texto faz sentido sem elas antes de liberar para a turma.`, 'aviso')
  if (dataLinks) aviso('conversao_link_embutido', `Links com um arquivo escrito dentro da página (data:): ${dataLinks}; viraram só texto. Para os alunos baixarem o arquivo, ponha-o na pasta da unidade e faça o link pelo nome dele.`, 'aviso')
  if (stats.linksIncorporados) aviso('conversao_incorporado', `Conteúdo incorporado (iframe, object ou embed) trocado por um link: ${stats.linksIncorporados}. O leitor não mostra outra página dentro da apostila; confira se o link abre sem internet.`, 'aviso')
  if (arquivos.length) aviso('conversao_imagens', `Imagens escritas dentro do HTML (data: ou SVG) que viraram arquivo: ${arquivos.length}.`)
  if (badImages) aviso('conversao_imagem_invalida', `Imagens que não puderam entrar (formato que a apostila não mostra, dado corrompido ou endereço com programa): ${badImages}; ficaram de fora.`, 'aviso')
  if (noAlt) aviso('conversao_sem_alt', `Imagens sem texto alternativo: ${noAlt}. O leitor de tela as lê como "${ROTULO_IMAGEM_SEM_DESCRICAO}". Escreva o texto no Editor ou na página de origem; a imagem que é só enfeite leva alt="" e role="presentation" na página de origem.`)
  if (stats.avisos) aviso('conversao_avisos', `Caixas de destaque que viraram avisos do leitor (Nota, Dica, Importante, Atenção, Cuidado): ${stats.avisos}.`)
  if (navRemoved) aviso('conversao_navegacao', `Menu e links de navegação da página (Índice, Anterior, Próxima) tirados: ${navRemoved}. O IClass tem a própria navegação.`)
  if (hiddenKept) aviso('conversao_escondido', `Trechos que a página escondia (mostrados por um botão) que ficaram em "Mostrar conteúdo": ${hiddenKept}.`)
  if (lostAnchors) aviso('conversao_link_interno', `Links para um trecho da página que não é um título: ${lostAnchors}; viraram só texto.`)
  if (stats.tabelasHtml) aviso('conversao_tabela_html', `Tabelas que ficaram em HTML (célula mesclada ou lista dentro da célula): ${stats.tabelasHtml}. O aluno vê igual; no Editor, essa apostila abre em Markdown.`)
  if (accents.fixed && !accents.suspect) aviso('codificacao_trocada', `A página tinha ${accents.mixed ? 'trechos com ' : ''}acentos trocados (texto UTF-8 relido como Latin-1); ${accents.mixed ? 'esses trechos foram corrigidos' : 'os acentos foram corrigidos'}.`, 'aviso')
  if (accents.mixed) aviso('codificacao_mista', 'A página tem trechos que parecem acentos trocados (texto UTF-8 relido como Latin-1) num texto que no resto está certo, no código, entre aspas ou falando de codificação; ficaram como estavam (pode ser um exemplo de propósito). Confira esses trechos no leitor.', 'aviso')
  if (accents.suspect) aviso('codificacao_duvidosa', 'A página parece ter acentos trocados (texto UTF-8 relido como Latin-1) que não puderam ser corrigidos; confira os acentos.', 'aviso')

  return {
    markdown,
    arquivos,
    avisos,
    // A página tinha partes interativas: o plano guarda a original, escondida dos alunos.
    guardarOriginal: interativo > 0,
    relatorio: {
      caminho,
      titulo: decodeText(new TextEncoder().encode(htmlTitle(String(source || '')))).text,
      entrou: stats,
      ficouDeFora: removedList.map(([item, total]) => ({ item, quantidade: total })),
      imagensExternas: externas,
      interativo,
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
// convertHtml({ html, caminho, ler }) => { markdown, arquivos, avisos, guardarOriginal?,
// relatorio? }. ler(caminho
// relativo) lê outro arquivo da pasta; o conversor não precisa dele hoje (as imagens da pasta
// continuam arquivos da pasta, que o plano leva).
export function convertHtml({ html, caminho = '' } = {}) {
  return convertMaterialHtml(html, { caminho })
}

export default convertHtml
