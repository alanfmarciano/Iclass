import { Marked } from 'marked'

// Verificador de acessibilidade da apostila (fase 4, A4a; CRIT-09, G2-S11 do desenho,
// contrato C-CONTEUDO). checkContentA11y(texto, opções) lê uma apostila em Markdown (o
// formato do IClass, com ou sem HTML no meio) ou em HTML e devolve, na ordem do texto, a
// lista do que atrapalha quem usa leitor de tela ou não ouve:
//   [{ tipo, mensagem, trecho, linha }]
// - tipo: uma das chaves de A11Y_TIPOS (abaixo);
// - mensagem: o problema e o que fazer, em português simples, para o relatório da tela de
//   importação (A5) e, depois, para o painel do Editor (A4b);
// - trecho: o que ajuda a achar o ponto (o arquivo da imagem, o texto do título, a primeira
//   linha da tabela, o arquivo do vídeo), com no máximo 80 caracteres;
// - linha: a linha do texto (1 é a primeira) ou null quando não dá para saber com certeza.
// Função pura: não muda nada na página nem no texto e não busca arquivo nenhum (o HTML é
// lido num documento à parte, sem rede e sem programa).
//
// Imagem decorativa (só enfeite: borda, fundo, ícone repetido do lado do texto): a apostila
// marca em HTML, com alt vazio e role="presentation" (ou role="none", ou
// aria-hidden="true"):
//   <img src="imagens/borda.svg" alt="" role="presentation">
// O alt vazio sozinho não basta: '![](imagens/foto.png)' no Markdown também dá alt vazio, e
// o IClass não tem como saber se a descrição foi esquecida. Sem a marca, imagem sem
// descrição é tratada como imagem que precisa de descrição: o verificador aponta e o leitor
// do aluno (contentMarkdown.js, modo leitor) faz o leitor de tela dizer 'Imagem sem
// descrição'. Com a marca, o leitor de tela pula a imagem e o verificador não a aponta. A
// marca é atributo do HTML, e o Editor guarda a imagem com ela como HTML (o
// markdownSerializer.js só escreve '![...](...)' para a imagem sem outro atributo). O
// manual de quem prepara o material (docs/MANUAL_NOVAS_UNIDADES_REVISADO.md, seções 18 e
// 20) diz o mesmo.

export const ROTULO_IMAGEM_SEM_DESCRICAO = 'Imagem sem descrição'

// Rótulo curto de cada tipo, para agrupar no relatório ou no painel.
export const A11Y_TIPOS = Object.freeze({
  imagem_sem_descricao: 'Imagem sem descrição',
  imagem_nome_arquivo: 'Descrição da imagem é o nome do arquivo',
  titulo_pulado: 'Título que pula um nível',
  tabela_sem_cabecalho: 'Tabela sem cabeçalho',
  video_sem_legenda: 'Vídeo sem legenda',
})

const DECORATIVE_ROLES = new Set(['presentation', 'none'])

// A imagem tem a marca de decorativa (acima)?
export function isDecorativeImage(img) {
  if (!img || typeof img.getAttribute !== 'function') return false
  const role = String(img.getAttribute('role') || '').trim().toLowerCase().split(/\s+/)[0]
  if (DECORATIVE_ROLES.has(role)) return true
  return String(img.getAttribute('aria-hidden') || '').trim().toLowerCase() === 'true'
}

const TRECHO_MAX = 80

function collapse(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

function shorten(value) {
  const text = collapse(value)
  return text.length > TRECHO_MAX ? `${text.slice(0, TRECHO_MAX - 1).trimEnd()}…` : text
}

function decoded(value) {
  try { return decodeURI(value) } catch { return value }
}

// O endereço como a pessoa escreveu, sem o '?access=' de sessão que o Editor antigo
// gravava junto (o relatório não mostra sessão de ninguém).
function addressOf(value) {
  const match = /^([^?#]*)(?:\?([^#]*))?(#.*)?$/.exec(String(value || '').trim())
  const kept = (match[2] || '').split('&').filter((part) => part && !/^access=/i.test(part))
  return decoded(`${match[1]}${kept.length ? `?${kept.join('&')}` : ''}${match[3] || ''}`)
}

// --- Descrição que é nome de arquivo --------------------------------------------------------
// - 'IMG_2031.jpg', 'foto1.png', 'imagens/mapa.svg': uma palavra só que termina numa
//   extensão de imagem;
// - 'IMG_2031', 'DSC-0042', 'PXL_20240101_123456', 'foto1', 'imagem2': o nome que a câmera
//   ou o celular dão, uma palavra só;
// - 'Screenshot 2024-01-01 at 10.22.33', 'Captura de Tela 2024-01-01 às 10.22.33',
//   'WhatsApp Image 2024-01-01 at 10.22.33', 'Imagem do WhatsApp de 2024-01-01 à(s)
//   10.22.33': o nome da captura de tela ou da foto do WhatsApp, só com data e hora
//   ('Captura de tela do painel' é descrição e passa);
// - a descrição igual ao nome do arquivo da própria imagem, com ou sem a extensão (o Editor
//   antigo escrevia o nome do arquivo).
const IMAGE_EXTENSION = '(?:png|jpe?g|jfif|gif|webp|svg|bmp|tiff?|heic|heif|avif|ico)'
const FILE_NAME_RE = new RegExp(`^\\S+\\.${IMAGE_EXTENSION}$`, 'i')
const CAMERA_NAME_RE = /^(?:img|dsc|dscn|dscf|pxl|mvimg|vid|foto|photo|image|imagem)[_-]?\d[\w-]*$/i
const CAPTURE_NAME_RE = /^(?:screenshot|captura de tela|whatsapp image|imagem do whatsapp)(?:[\s\d_.:,()-]|at|às|as|à|de|s)*$/i

function fileNameOf(src) {
  const path = addressOf(src).split(/[?#]/)[0]
  return path.slice(path.lastIndexOf('/') + 1)
}

export function altLooksLikeFileName(alt, src = '') {
  const text = collapse(alt)
  if (!text) return false
  if (FILE_NAME_RE.test(text) || CAMERA_NAME_RE.test(text) || CAPTURE_NAME_RE.test(text)) return true
  const name = fileNameOf(src).toLowerCase()
  if (!name) return false
  const lower = text.toLowerCase()
  const stem = name.replace(/\.[^.]+$/, '')
  return lower === name || (stem !== '' && lower === stem)
}

// --- Onde cada elemento está no texto -------------------------------------------------------
// O HTML é montado do texto inteiro (um <video> escrito em várias linhas continua com o
// <track> dentro), e a linha de cada imagem, título, tabela e vídeo vem de outra leitura do
// texto: no Markdown, pelos pedaços do marked (o que fica em bloco de código não conta); no
// HTML, pelas tags. A n-ésima imagem do HTML é a n-ésima do texto; se as duas contas não
// batem (HTML torto que o navegador arruma), aquele tipo fica sem linha, em vez de uma
// linha errada.
const KINDS = ['img', 'heading', 'table', 'video']
const TAG_RE = /<(img|h[1-6]|table|video)(?=[\s/>])/gi
// Comentário e o miolo das tags que guardam texto cru (não viram elementos da página).
const RAW_TEXT_RE = /<!--[\s\S]*?(?:-->|$)|<(script|style|template|textarea|title|xmp|iframe|noembed|noframes)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi

function blankRawText(html) {
  return html.replace(RAW_TEXT_RE, (match) => match.replace(/[^\n]/g, ' '))
}

function kindOfTag(name) {
  const tag = name.toLowerCase()
  if (tag === 'img' || tag === 'table' || tag === 'video') return tag
  return 'heading'
}

function htmlAnchors(html, base, anchors) {
  const text = blankRawText(html)
  TAG_RE.lastIndex = 0
  for (let match = TAG_RE.exec(text); match; match = TAG_RE.exec(text)) {
    anchors[kindOfTag(match[1])].push(base(match.index))
  }
}

function emptyAnchors() {
  return { img: [], heading: [], table: [], video: [] }
}

// Pedaços do marked com a posição de cada um no texto. Os de primeiro nível são pedaços
// exatos do texto; dentro de citação e de lista o marked tira o '>' e o recuo, e aí o pedaço
// é procurado só dentro do pai (a imagem de uma linha, que é o que importa, é achada).
function markdownAnchors(text, tokens) {
  const anchors = emptyAnchors()
  const walk = (list, from, to) => {
    let cursor = from
    for (const token of list || []) {
      const raw = typeof token.raw === 'string' ? token.raw : ''
      let start = cursor
      let end = to
      let exact = false
      if (raw) {
        const found = text.indexOf(raw, cursor)
        if (found >= 0 && found + raw.length <= to) {
          start = found
          end = found + raw.length
          exact = true
        }
      }
      if (token.type === 'image') anchors.img.push(start)
      else if (token.type === 'heading') anchors.heading.push(start)
      else if (token.type === 'table') anchors.table.push(start)
      else if (token.type === 'html') htmlAnchors(raw, (offset) => (exact ? start + offset : start), anchors)
      if (token.type === 'list') walk(token.items, start, end)
      else if (token.type === 'table') {
        let cell = start
        for (const item of token.header || []) cell = walk(item.tokens, cell, end)
        for (const row of token.rows || []) for (const item of row) cell = walk(item.tokens, cell, end)
      } else if (Array.isArray(token.tokens)) walk(token.tokens, start, end)
      if (exact) cursor = end
    }
    return cursor
  }
  walk(tokens, 0, text.length)
  return anchors
}

function lineStarts(text) {
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

function lineOf(starts, offset) {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle] <= offset) low = middle
    else high = middle - 1
  }
  return low + 1
}

// --- As regras ------------------------------------------------------------------------------

function imageFinding(img) {
  if (isDecorativeImage(img)) return null
  // aria-label também dá nome à imagem (HTML escrito à mão ou vindo de outro programa).
  const alt = collapse(img.getAttribute('alt')) || collapse(img.getAttribute('aria-label'))
  const trecho = shorten(addressOf(img.getAttribute('src')))
  if (!alt) {
    return {
      tipo: 'imagem_sem_descricao',
      mensagem: 'Imagem sem descrição. Escreva o que ela mostra (é o que o leitor de tela lê para quem não enxerga) ou, se ela for só enfeite, marque-a como decorativa.',
      trecho,
    }
  }
  if (!altLooksLikeFileName(alt, img.getAttribute('src'))) return null
  return {
    tipo: 'imagem_nome_arquivo',
    mensagem: `A descrição da imagem é o nome do arquivo ("${shorten(alt)}"). Escreva no lugar dela uma frase que diga o que a imagem mostra.`,
    trecho,
  }
}

function levelMark(level, formato) {
  return formato === 'html' ? `h${level}` : '#'.repeat(level)
}

function headingFinding(heading, previous, formato) {
  const level = Number(heading.tagName.slice(1))
  if (!previous || level <= previous + 1) return null
  const texto = shorten(heading.textContent)
  const quem = texto ? `O título "${texto}"` : 'Um título sem texto'
  return {
    tipo: 'titulo_pulado',
    mensagem: `${quem} pula do nível ${previous} (${levelMark(previous, formato)}) para o nível ${level} (${levelMark(level, formato)}). Use o nível ${previous + 1}, para quem navega pelos títulos (com leitor de tela ou pelo sumário) não se perder.`,
    trecho: texto,
  }
}

function cellHasText(cell) {
  if (collapse(cell.textContent) || collapse(cell.getAttribute('aria-label'))) return true
  return Array.from(cell.querySelectorAll('img')).some((img) => collapse(img.getAttribute('alt')))
}

function tableFinding(table) {
  if (DECORATIVE_ROLES.has(String(table.getAttribute('role') || '').trim().toLowerCase())) return null
  // Só as células desta tabela (table.rows não entra na tabela de dentro de uma célula).
  const rows = Array.from(table.rows || [])
  const cells = rows.flatMap((row) => Array.from(row.cells || []))
  if (!cells.length) return null
  if (cells.some((cell) => cell.tagName === 'TH' && cellHasText(cell))) return null
  const caption = Array.from(table.children).find((child) => child.tagName === 'CAPTION')
  const firstRow = rows.find((row) => collapse(row.textContent))
  const trecho = caption && collapse(caption.textContent)
    ? caption.textContent
    : (firstRow ? Array.from(firstRow.cells).map((cell) => collapse(cell.textContent)).join(' | ') : '')
  return {
    tipo: 'tabela_sem_cabecalho',
    mensagem: 'Tabela sem cabeçalho. Ponha os nomes das colunas na primeira linha, como cabeçalho, para o leitor de tela dizer de que coluna é cada valor.',
    trecho: shorten(trecho),
  }
}

// Legenda que vale: <track> filho do vídeo, com arquivo, do tipo captions ou subtitles (sem
// kind, o navegador entende subtitles; kind com outro valor é descrição, capítulos ou
// metadados, que não são legenda).
function hasCaptions(video) {
  return Array.from(video.children).some((child) => {
    if (child.tagName !== 'TRACK' || !collapse(child.getAttribute('src'))) return false
    if (!child.hasAttribute('kind')) return true
    const kind = String(child.getAttribute('kind')).trim().toLowerCase()
    return kind === 'captions' || kind === 'subtitles'
  })
}

function videoFinding(video) {
  if (hasCaptions(video)) return null
  const source = Array.from(video.children).find((child) => child.tagName === 'SOURCE' && collapse(child.getAttribute('src')))
  const src = collapse(video.getAttribute('src')) ? video.getAttribute('src') : (source ? source.getAttribute('src') : '')
  return {
    tipo: 'video_sem_legenda',
    mensagem: 'Vídeo sem legenda. Se ele tem fala, ponha junto o arquivo de legenda (.vtt), para quem não ouve acompanhar.',
    trecho: shorten(addressOf(src)),
  }
}

const checkerMarked = new Marked({ gfm: true, breaks: false })
const FORMATOS = new Set(['markdown', 'html'])
const HTML_DOCUMENT_RE = /^\s*(?:<!doctype\s+html|<html[\s>])/i

// opções.formato: 'markdown' (a apostila do IClass) ou 'html' (página inteira ou pedaço de
// HTML). Sem ele, o texto que começa por <!DOCTYPE html> ou <html> é HTML e o resto é
// Markdown (que pode ter HTML no meio).
export function checkContentA11y(conteudo, opcoes = {}) {
  const text = String(conteudo == null ? '' : conteudo).replace(/\r\n?/g, '\n')
  if (!text.trim() || typeof DOMParser === 'undefined') return []
  const pedido = opcoes && opcoes.formato
  const formato = FORMATOS.has(pedido) ? pedido : (HTML_DOCUMENT_RE.test(text) ? 'html' : 'markdown')

  let html = text
  let anchors = emptyAnchors()
  if (formato === 'html') htmlAnchors(text, (offset) => offset, anchors)
  else {
    const tokens = checkerMarked.lexer(text)
    anchors = markdownAnchors(text, tokens)
    html = checkerMarked.parser(tokens)
  }
  const root = new DOMParser().parseFromString(html, 'text/html').body
  if (!root) return []

  const elements = Array.from(root.querySelectorAll('img, h1, h2, h3, h4, h5, h6, table, video'))
  const kindOf = (el) => (/^H[1-6]$/.test(el.tagName) ? 'heading' : el.tagName.toLowerCase())
  const total = { img: 0, heading: 0, table: 0, video: 0 }
  elements.forEach((el) => { total[kindOf(el)] += 1 })
  const starts = lineStarts(text)
  const usable = new Set(KINDS.filter((kind) => anchors[kind].length === total[kind]))

  const achados = []
  const seen = { img: 0, heading: 0, table: 0, video: 0 }
  let previousLevel = 0
  for (const el of elements) {
    const kind = kindOf(el)
    const index = seen[kind]
    seen[kind] += 1
    let finding = null
    if (kind === 'img') finding = imageFinding(el)
    else if (kind === 'table') finding = tableFinding(el)
    else if (kind === 'video') finding = videoFinding(el)
    else {
      finding = headingFinding(el, previousLevel, formato)
      previousLevel = Number(el.tagName.slice(1))
    }
    if (!finding) continue
    const linha = usable.has(kind) ? lineOf(starts, anchors[kind][index]) : null
    achados.push({ tipo: finding.tipo, mensagem: finding.mensagem, trecho: finding.trecho, linha })
  }
  return achados
}
