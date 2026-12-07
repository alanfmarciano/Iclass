import { Marked, marked } from 'marked'
import DOMPurify from 'dompurify'
import { currentPreviewToken } from './previewSession'
import { highlightCodeBlocks } from './codeHighlight'
import { findBlockMath, findInlineMath, formulaHtml, mathStartIndex } from './mathSubset'
import { ROTULO_IMAGEM_SEM_DESCRICAO, imageTextAlternative, isDecorativeImage } from './contentA11y'
// Estilos do conteúdo das apostilas (fase 4, AG2; contrato C-G3-6 em arquivo próprio): as
// listas com marcador, a tabela com rolagem própria e a regra de impressão vêm junto com
// quem gera o HTML, para o index.css não virar disputa.
import '../styles/conteudo.css'

const SAFE_URL_RE = /^(https?:|mailto:|tel:|#|\/)/i
const SAFE_IMAGE_DATA_RE = /^data:image\/(png|jpe?g|gif|webp);base64,/i

// Tira ?access=<sessão> de links internos de arquivo. A sessão é acrescentada só na
// hora de exibir e nunca pode ir para o Markdown salvo (o editor antigo gravava a
// sessão do instrutor dentro da apostila).
export function stripFileAccess(value) {
  const url = String(value || '')
  const match = /^(\/(?:uploads|imagens)\/[^?#]*)\?([^#]*)(#.*)?$/.exec(url)
  if (!match) return url
  const kept = match[2].split('&').filter((part) => part && !/^access=/i.test(part))
  return `${match[1]}${kept.length ? `?${kept.join('&')}` : ''}${match[3] || ''}`
}

// Na pré-visualização como aluno (C15 / P5-S6b), a figura da apostila abre com o token da
// prévia: o servidor serve o que o aluno virtual da turma abriria, não o que o painel abre.
function withFileAccess(value) {
  const url = stripFileAccess(value)
  if (!/^\/(uploads|imagens)\//.test(url) || typeof localStorage === 'undefined') return url
  try {
    const auth = JSON.parse(localStorage.getItem('iclass-v3-auth')) || {}
    const access = currentPreviewToken() || auth.adminSession || auth.sessionToken
    if (!access) return url
    const separator = url.includes('?') ? '&' : '?'
    return `${url}${separator}access=${encodeURIComponent(access)}`
  } catch { return url }
}

export function resolveContentUrl(value) {
  const src = String(value || '').trim()
  if (!src) return src
  if (SAFE_URL_RE.test(src) || SAFE_IMAGE_DATA_RE.test(src)) return withFileAccess(src)
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return ''
  if (src.startsWith('/')) return src

  const normalized = src.replace(/^\.?\//, '')
  if (normalized.startsWith('uploads/')) return withFileAccess(`/${normalized}`)
  if (normalized.startsWith('content/imagens/')) return withFileAccess(`/${normalized.replace(/^content\//, '')}`)
  if (normalized.startsWith('imagens/')) return withFileAccess(`/${normalized}`)
  return `/${normalized}`
}

// Tabela da apostila (fase 4, AG2; UXA-15, D3 do G3): cada <table> fica dentro de
// <div class="tabela-rolagem" role="region" tabindex="0" aria-label="Tabela N: ...">. A
// tabela larga rola dentro da caixa dela e a página não rola para o lado no celular; a
// caixa entra na ordem do Tab (quem usa o teclado também rola: regra
// scrollable-region-focusable do axe) e o leitor de tela anuncia o nome dela.
export const TABLE_SCROLL_CLASS = 'tabela-rolagem'
const TABLE_LABEL_MAX = 80

// Modo leitor (fase 4, AG2; contrato C-G3-1): do material de fora, só ficam as classes
// desta lista (linguagem do bloco de código, realce tk-* e avisos aviso-*). Uma classe
// do Tailwind no HTML cru da apostila (class="fixed inset-0 z-50") cobriria a tela do
// aluno; style some pelo mesmo motivo. As classes que o próprio IClass põe depois (a
// tabela-rolagem acima) não passam por este filtro.
const LEITOR_CLASS_RE = /^(?:language-[\w+#.-]+|tk-[\w-]+|aviso-[\w-]+|formula)$/

// Limpeza do DOMPurify. O modo padrão (ajuda, termos, tarefas, editor, questão) não aceita
// MathML nem SVG. O modo leitor (fase 4, AG7; CRIT-10, D10 do G3) aceita MathML: as
// fórmulas $...$ do mathSubset.js e o <math> escrito direto na apostila. Ficam de fora,
// com o que tiverem dentro, maction (troca o que aparece com clique e leva a links) e
// annotation/annotation-xml (annotation-xml é ponto de entrada de HTML dentro do MathML,
// o caminho das falhas de mXSS conhecidas; annotation é o LaTeX de origem, que apareceria
// solto). semantics sai e deixa a fórmula (é como o MathML do pandoc e de outros
// conversores vem); mglyph e malignmark, usados nessas falhas, também saem. SVG continua
// proibido nos dois modos.
const FORBID_TAGS_PADRAO = ['script', 'iframe', 'object', 'embed', 'style', 'svg', 'math']
const MATHML_FORBIDDEN = ['maction', 'semantics', 'annotation', 'annotation-xml', 'mglyph', 'malignmark']
const MATHML_FORBIDDEN_CONTENTS = ['maction', 'annotation', 'annotation-xml', 'mglyph', 'malignmark']
const FORBID_TAGS_LEITOR = ['script', 'iframe', 'object', 'embed', 'style', 'svg', ...MATHML_FORBIDDEN]

function purifyConfig(leitor, extra = {}) {
  if (!leitor) return { USE_PROFILES: { html: true }, FORBID_TAGS: FORBID_TAGS_PADRAO, ALLOW_DATA_ATTR: false, ...extra }
  return {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: FORBID_TAGS_LEITOR,
    ADD_FORBID_CONTENTS: MATHML_FORBIDDEN_CONTENTS,
    ALLOW_DATA_ATTR: false,
    ...extra,
  }
}

// Atributos de MathML que ficam no modo leitor: os de estrutura. Cor, tamanho, link e
// largura (mathcolor, mathbackground, mathsize, href, width de mspace/mpadded com 9999px)
// saem pelo mesmo motivo do style: o material de fora não muda a tela do aluno nem empurra
// a página para o lado. O espaço das fórmulas do mathSubset (\, \quad) é em em e fica.
// scriptlevel só diminui (0 a 7, ou +N): o negativo aumenta a letra sem limite ('-12' dava
// 975 px). linethickness da fração vai até 0,3em (ou thin/medium/thick). id sai: repetiria
// o id de um título (sec-objetivos) e quebraria o sumário e a âncora.
const MATHML_ATTRS = new Set(['display', 'mathvariant', 'accent', 'accentunder', 'fence', 'separator', 'stretchy', 'symmetric', 'largeop', 'movablelimits', 'form', 'displaystyle', 'xmlns', 'columnalign', 'rowalign'])
const MATHML_SPACE_RE = /^(?:0|0?\.\d+|[0-2](?:\.\d+)?)em$/
const MATHML_LIMITED_ATTRS = {
  scriptlevel: /^\+?[0-7]$/,
  linethickness: /^(?:0|thin|medium|thick|0?\.[0-2]\d*em|0?\.3em|[0-4](?:\.\d+)?px)$/,
  // Célula de matriz junta no máximo 50 colunas ou linhas (columnspan="5000" sai).
  columnspan: /^(?:[1-9]|[1-4]\d|50)$/,
  rowspan: /^(?:[1-9]|[1-4]\d|50)$/,
}
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

// HTML dentro do MathML (o <mtext> aceita: '<math><mtext><h2>') vira só o texto dele. Um
// título ali ganharia id sec-* e entraria no sumário 'Nesta unidade', e uma tabela ganharia
// a caixa de rolagem dentro da fórmula.
function flattenHtmlInMath(root) {
  const doc = root.ownerDocument
  root.querySelectorAll('math *').forEach((el) => {
    if (el.namespaceURI === MATHML_NS || !el.parentNode) return
    el.replaceWith(doc.createTextNode(el.textContent))
  })
}

function limitMathAttributes(root) {
  flattenHtmlInMath(root)
  root.querySelectorAll('math, math *').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim()
      if (name === 'width' && el.localName === 'mspace' && MATHML_SPACE_RE.test(value)) continue
      if (Object.prototype.hasOwnProperty.call(MATHML_LIMITED_ATTRS, name) && MATHML_LIMITED_ATTRS[name].test(value)) continue
      if (!MATHML_ATTRS.has(name)) el.removeAttribute(attr.name)
    }
  })
}

// Avisos (fase 4, AG7; CRIT-10, contrato C-G3-1): a citação que começa com [!NOTE],
// [!TIP], [!IMPORTANT], [!WARNING] ou [!CAUTION] (a sintaxe do GitHub, que o material de
// fora já usa) ou com o nome em português ([!NOTA], [!DICA], [!IMPORTANTE], [!ATENÇÃO],
// [!CUIDADO]) vira um aviso com o título em português. A citação continua lá dentro, com
// os mesmos parágrafos: a contagem pN das anotações (p, li e blockquote, contrato C-G3-5)
// não muda; o marcador [!NOTE] dá lugar ao título ("Nota") no primeiro parágrafo.
export const AVISOS = {
  note: ['nota', 'Nota'], nota: ['nota', 'Nota'],
  tip: ['dica', 'Dica'], dica: ['dica', 'Dica'],
  important: ['importante', 'Importante'], importante: ['importante', 'Importante'],
  warning: ['atencao', 'Atenção'], atencao: ['atencao', 'Atenção'], 'atenção': ['atencao', 'Atenção'],
  caution: ['cuidado', 'Cuidado'], cuidado: ['cuidado', 'Cuidado'],
}
const AVISO_MARK_RE = /^\s*\[!([\p{L}]+)\][ \t]*(?:\n|$)/u

function markAvisos(root) {
  const doc = root.ownerDocument
  root.querySelectorAll('blockquote').forEach((quote) => {
    const first = quote.firstElementChild
    if (!first || first.tagName !== 'P') return
    // Só texto antes do primeiro parágrafo (o '\n' que o marked põe).
    for (let node = quote.firstChild; node && node !== first; node = node.nextSibling) {
      if (node.nodeType !== 3 || node.nodeValue.trim()) return
    }
    const text = first.firstChild
    if (!text || text.nodeType !== 3) return
    const match = AVISO_MARK_RE.exec(text.nodeValue)
    const chave = match ? match[1].toLowerCase() : ''
    if (!Object.prototype.hasOwnProperty.call(AVISOS, chave)) return
    const tipo = AVISOS[chave]
    // O marcador fica sozinho na linha (como no GitHub); '> [!NOTE] texto' é citação comum.
    text.nodeValue = text.nodeValue.slice(match[0].length)
    if (!text.nodeValue) {
      const next = text.nextSibling
      text.remove()
      if (next && next.nodeType === 1 && next.tagName === 'BR') next.remove()
    }
    const title = doc.createElement('strong')
    title.className = 'aviso-titulo'
    title.textContent = tipo[1]
    // O título é um bloco (conteudo.css); o espaço separa "Nota" do texto para quem lê o
    // trecho (anotação, leitor de tela).
    if (first.firstChild) first.insertBefore(doc.createTextNode(' '), first.firstChild)
    first.insertBefore(title, first.firstChild)
    const box = doc.createElement('div')
    box.className = `aviso-${tipo[0]}`
    box.setAttribute('role', 'note')
    quote.replaceWith(box)
    box.appendChild(quote)
  })
}

function collapseSpaces(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

// 'Tabela N: <legenda>' ou 'Tabela N: <primeiro cabeçalho>'; sem nenhum dos dois, 'Tabela N'.
function tableLabel(table, number) {
  const caption = Array.from(table.children).find((child) => child.tagName === 'CAPTION')
  const header = table.querySelector('th')
  let text = collapseSpaces((caption && caption.textContent) || (header && header.textContent) || '')
  if (text.length > TABLE_LABEL_MAX) text = `${text.slice(0, TABLE_LABEL_MAX - 1).trimEnd()}…`
  return text ? `Tabela ${number}: ${text}` : `Tabela ${number}`
}

function wrapTables(root) {
  const doc = root.ownerDocument
  root.querySelectorAll('table').forEach((table, index) => {
    let box = table.parentElement
    // HTML que já veio com a caixa (o próprio HTML do IClass passado de novo): reaproveita.
    const reuse = box && box !== root && box.tagName === 'DIV' && box.classList.contains(TABLE_SCROLL_CLASS) && box.children.length === 1
    if (!reuse) {
      box = doc.createElement('div')
      box.className = TABLE_SCROLL_CLASS
      table.replaceWith(box)
      box.appendChild(table)
    }
    box.setAttribute('role', 'region')
    box.setAttribute('tabindex', '0')
    box.setAttribute('aria-label', tableLabel(table, index + 1))
  })
}

// Títulos do modo leitor (fase 4, AG3; UXA-11, D2 do G3, contrato C-G3-1): h1 a h4 ganham
// id 'sec-<slug>' (sem acento, sem emoji, só letras minúsculas, números e '-'; '-2', '-3'
// quando o título se repete), para o sumário 'Nesta unidade' e a posição de leitura. Os
// títulos são os mesmos que a Busca conta como seções (busca/contentText.js), na mesma
// ordem. Um id que o HTML cru do material já trazia no título é trocado, e os links
// internos do próprio texto (href="#antigo") passam a apontar para o id novo.
export const HEADING_ID_PREFIX = 'sec-'
const HEADING_SLUG_MAX = 60

export function headingSlug(text) {
  const slug = String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, HEADING_SLUG_MAX)
    .replace(/-+$/, '')
  return slug || 'secao'
}

function addHeadingIds(root) {
  const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4'))
  if (!headings.length) return
  const headingSet = new Set(headings)
  // Ids que outros elementos do texto já usam não podem repetir.
  const taken = new Set(Array.from(root.querySelectorAll('[id]')).filter((el) => !headingSet.has(el)).map((el) => el.id))
  const renamed = new Map()
  headings.forEach((heading) => {
    const base = `${HEADING_ID_PREFIX}${headingSlug(heading.textContent)}`
    let id = base
    for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`
    taken.add(id)
    const before = heading.getAttribute('id')
    if (before && before !== id && !renamed.has(before)) renamed.set(before, id)
    heading.setAttribute('id', id)
  })
  if (!renamed.size) return
  root.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    const target = renamed.get(anchor.getAttribute('href').slice(1))
    if (target) anchor.setAttribute('href', `#${target}`)
  })
}

// Imagem sem descrição no leitor (fase 4, A4a; CRIT-09, contrato C-CONTEUDO): a imagem sem
// alt (ou com alt vazio) que não tem a marca de decorativa ganha alt 'Imagem sem
// descrição'. Antes ela ficava com alt vazio, que o leitor de tela pula: o aluno que não
// enxerga nem sabia que havia uma imagem ali. A imagem marcada como decorativa (alt vazio
// com role="presentation", role="none" ou aria-hidden="true"; isDecorativeImage, no
// contentA11y.js, que explica a marca) continua calada. A que tem aria-labelledby (com
// texto no elemento citado), aria-label ou title ('![](mapa.png "Mapa do Brasil")') já tem
// nome: o alt fica igual a ele (alt vazio com nome é imagem que se diz decorativa e tem nome
// ao mesmo tempo, e cada leitor de tela entende de um jeito; imageTextAlternative, o mesmo
// texto que o verificador olha); o title igual ao nome sai, senão ficaria também como
// descrição e o leitor de tela diria o mesmo texto duas vezes. Só no modo leitor: o modo
// padrão é o que o Editor transforma de volta em Markdown, e o texto do rótulo iria para a
// apostila.
function labelImagesWithoutAlt(root) {
  root.querySelectorAll('img').forEach((img) => {
    if ((img.getAttribute('alt') || '').trim()) return
    if (isDecorativeImage(img)) { img.setAttribute('alt', ''); return }
    const name = imageTextAlternative(img)
    img.setAttribute('alt', name || ROTULO_IMAGEM_SEM_DESCRICAO)
    if (name && (img.getAttribute('title') || '').replace(/\s+/g, ' ').trim() === name) img.removeAttribute('title')
  })
}

// Vídeo e áudio no leitor (fase 4, A4a; CRIT-09, contrato C-CONTEUDO): src e poster de
// <video>, src de <audio> e src de <source> e <track> passam pelo mesmo resolveContentUrl
// das imagens: o caminho relativo da apostila ('uploads/aula.mp4', 'imagens/capa.png') vira
// o endereço do IClass, o arquivo interno ganha o acesso de quem lê (o navegador não manda
// o cabeçalho da sessão no pedido do vídeo nem no da legenda) e endereço com programa sai.
// O <track> (legenda) continua: o DOMPurify aceita track, kind, srclang, label e default.
// Vídeo e áudio ganham controls: sem os botões do navegador, quem usa teclado ou leitor de
// tela não tem como tocar (a importação já faz o mesmo, materialConverter.js). Só no modo
// leitor, pelo mesmo motivo da imagem: o modo padrão volta ao Markdown pelo Editor, e o
// acesso de quem edita iria para o texto salvo.
// O srcset da imagem e do <source> de um <picture> (ajuste 2) também: o navegador prefere
// o srcset ao src, e o 'imagens/foto.webp' dele era buscado a partir da página do leitor
// (/aluno/imagens/...), com a figura quebrada.
const MEDIA_URL_ATTRS = { video: ['src', 'poster'], audio: ['src'], source: ['src', 'srcset'], track: ['src'], img: ['srcset'] }

// Cada endereço da lista do srcset ('imagens/a.png 1x, imagens/a-2x.png 2x') pelo
// resolveContentUrl, com o descritor (1x, 2x, 480w) junto; o que não pode ficar (com
// programa) sai da lista. O endereço vai até o primeiro espaço (a vírgula dentro dele, como
// no data:, fica); a vírgula do fim dele ou a de depois do descritor separa os itens.
function resolveSrcset(value) {
  const text = String(value || '')
  const items = []
  let at = 0
  while (at < text.length) {
    while (at < text.length && /[\s,]/.test(text[at])) at += 1
    let end = at
    while (end < text.length && !/\s/.test(text[end])) end += 1
    let cut = end
    while (cut > at && text[cut - 1] === ',') cut -= 1
    const url = text.slice(at, cut)
    let descriptor = ''
    if (cut === end) {
      const comma = text.indexOf(',', end)
      const stop = comma < 0 ? text.length : comma
      descriptor = text.slice(end, stop).trim()
      end = stop
    }
    at = end
    const resolved = url ? resolveContentUrl(url) : ''
    if (resolved) items.push(descriptor ? `${resolved} ${descriptor}` : resolved)
  }
  return items.join(', ')
}

function resolveMediaSources(root) {
  root.querySelectorAll('video, audio, source, track, img[srcset]').forEach((el) => {
    for (const name of MEDIA_URL_ATTRS[el.localName] || []) {
      if (!el.hasAttribute(name)) continue
      const url = name === 'srcset' ? resolveSrcset(el.getAttribute(name)) : resolveContentUrl(el.getAttribute(name))
      if (url) el.setAttribute(name, url)
      else el.removeAttribute(name)
    }
  })
  root.querySelectorAll('video, audio').forEach((media) => media.setAttribute('controls', ''))
}

function limitLeitorAttributes(root) {
  root.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'))
  root.querySelectorAll('[class]').forEach((el) => {
    const kept = Array.from(el.classList).filter((name) => LEITOR_CLASS_RE.test(name))
    if (kept.length) el.setAttribute('class', kept.join(' '))
    else el.removeAttribute('class')
  })
}

function cleanGeneratedHtml(html, { leitor = false, tables = true } = {}) {
  const sanitized = DOMPurify.sanitize(html, purifyConfig(leitor, { FORBID_ATTR: ['srcdoc'] }))
  if (typeof DOMParser === 'undefined') return sanitized

  const doc = new DOMParser().parseFromString(`<main>${sanitized}</main>`, 'text/html')
  const root = doc.body.firstElementChild
  if (!root) return html

  root.querySelectorAll('script, iframe, object, embed').forEach((el) => el.remove())
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name)
    }
  })

  root.querySelectorAll('img').forEach((img) => {
    img.setAttribute('src', resolveContentUrl(img.getAttribute('src')))
    img.setAttribute('loading', 'lazy')
    img.setAttribute('decoding', 'async')
    if (!img.getAttribute('alt')) img.setAttribute('alt', '')
  })

  root.querySelectorAll('a').forEach((anchor) => {
    const href = resolveContentUrl(anchor.getAttribute('href'))
    if (href) anchor.setAttribute('href', href)
    else anchor.removeAttribute('href')
    if (anchor.getAttribute('target') === '_blank') anchor.setAttribute('rel', 'noopener noreferrer')
  })

  if (leitor) {
    limitLeitorAttributes(root)
    limitMathAttributes(root)
    labelImagesWithoutAlt(root)
    resolveMediaSources(root)
    markAvisos(root)
    // Bloco de código e fórmula em destaque largos rolam por dentro; com tabindex, o
    // teclado também rola (regra scrollable-region-focusable do axe).
    root.querySelectorAll('pre').forEach((pre) => pre.setAttribute('tabindex', '0'))
    root.querySelectorAll('math[display="block"]').forEach((math) => math.setAttribute('tabindex', '0'))
    addHeadingIds(root)
    // Realce de código (fase 4, AG6; CRIT-10): <span class="tk-*"> por família de
    // linguagem, criados por textContent depois da limpeza (codeHighlight.js). O texto do
    // bloco não muda; as cores são os tokens --code-* do conteudo.css.
    highlightCodeBlocks(root)
  }
  if (tables) wrapTables(root)

  return DOMPurify.sanitize(root.innerHTML, purifyConfig(leitor))
}

// Desce os títulos de um HTML já limpo (markdownToHtml) em `offset` níveis, para o texto
// caber debaixo dos títulos da página: as instruções da atividade do aluno (C9, ajuste 2)
// ficam debaixo do <h1> da atividade e do <h2> "Instruções", e um '# Parte 1' virava um
// segundo <h1> na página. O título vira h(N + offset), no máximo h6, com a classe
// 'prose-nivel-N', que mantém o tamanho que ele tinha (index.css).
export function shiftHeadingLevels(html, offset = 2) {
  const step = Math.max(0, Math.floor(Number(offset) || 0))
  if (!html || !step || typeof DOMParser === 'undefined') return html || ''
  const doc = new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html')
  const root = doc.body.firstElementChild
  if (!root) return html
  root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    const level = Number(heading.tagName.slice(1))
    const next = doc.createElement(`h${Math.min(6, level + step)}`)
    for (const attr of Array.from(heading.attributes)) next.setAttribute(attr.name, attr.value)
    next.classList.add(`prose-nivel-${level}`)
    while (heading.firstChild) next.appendChild(heading.firstChild)
    heading.replaceWith(next)
  })
  return root.innerHTML
}

function escapeHtmlText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u

// Conversor só das questões de prova (fase 3, P3-S2, contrato C4 do P3). Difere do das
// apostilas para o texto escrito antes do Markdown (e as questões de TI) aparecer como
// foi escrito:
// - quebra de linha mantida (breaks): o enunciado digitado em várias linhas não se junta;
// - HTML cru é texto: '<p>', '<br>', 'Lista<String>' e '#include <stdio.h>' aparecem
//   literais. O bloco HTML não existe (a linha vira parágrafo comum) e a tag no meio da
//   linha vira texto escapado; a formatação é só a do Markdown;
// - asterisco entre letras ou números não é ênfase: '2*3*4' e 'x**2' ficam com os
//   sinais (o Markdown padrão faria '2<em>3</em>4'). '*palavra*' e '**negrito**' com
//   espaço ou pontuação em volta continuam valendo;
// - sublinhado nunca é ênfase: '__init__', '__name__ == "__main__"', 'LIKE '_a%'' e a
//   lacuna '____' ficam como foram escritos. Itálico e negrito na questão são com
//   asterisco ('*itálico*', '**negrito**');
// - barra invertida é texto: '\.' e '\d' da expressão regular, '"\""' e '\\' da string
//   de C e Java ficam inteiros (o Markdown padrão comeria a barra);
// - til simples não risca: '~x & ~y' (operador de bits) fica como foi escrito; riscado só
//   com dois tis ('~~texto~~');
// - definição de link de referência ('[1]: texto') não some: é texto;
// - linha de '---' ou '===' debaixo do texto não transforma a linha de cima em título
//   (título só com '# '); sozinha, '---' continua sendo uma linha horizontal.
// Código entre crases e blocos de código não passam por essas regras (são do Markdown).
const QUESTION_TOKENIZER = {
  // undefined (e não false) desliga o tokenizador: false cairia no padrão.
  html() { return undefined },
  def() { return undefined },
  lheading() { return undefined },
  tag(src) {
    const cap = this.rules.inline.tag.exec(src)
    if (!cap) return undefined
    return { type: 'text', raw: cap[0], text: escapeHtmlText(cap[0]) }
  },
  escape(src) {
    const cap = this.rules.inline.escape.exec(src)
    if (!cap) return undefined
    return { type: 'text', raw: cap[0], text: escapeHtmlText(cap[0]) }
  },
  emStrong(src, maskedSrc, prevChar = '') {
    const underscores = /^_+/.exec(src)
    if (underscores) return { type: 'text', raw: underscores[0], text: underscores[0] }
    const run = /^\*+/.exec(src)
    if (!run || !WORD_CHAR_RE.test(prevChar || '') || !WORD_CHAR_RE.test(src.charAt(run[0].length))) return false
    return { type: 'text', raw: run[0], text: run[0] }
  },
  del(src) {
    const cap = this.rules.inline.del.exec(src)
    if (!cap || cap[1].length < 2) return undefined
    return { type: 'del', raw: cap[0], text: cap[2], tokens: this.lexer.inlineTokens(cap[2]) }
  },
}
const QUESTION_RENDERER = {
  // Defesa a mais: nenhum token HTML sai cru deste conversor.
  html({ text }) { return escapeHtmlText(text) },
}

const questionMarked = new Marked({ gfm: true, breaks: true }, {
  tokenizer: QUESTION_TOKENIZER,
  renderer: QUESTION_RENDERER,
})

// Alternativa de questão (choice: true): além das regras acima, não existe título, lista,
// citação, linha horizontal nem bloco de código por recuo. A alternativa costuma ser uma
// palavra, um número ou um sinal: '+', '-', '*', '>=', '#', '>', '- 1', '* ponteiro',
// '1984.', '___' e '---' aparecem como foram escritos (como bloco, virariam um item de
// lista vazio, um título, uma citação ou uma linha). Negrito, código entre crases, bloco
// de código com ```, tabela e imagem continuam.
const choiceMarked = new Marked({ gfm: true, breaks: true }, {
  tokenizer: {
    ...QUESTION_TOKENIZER,
    heading() { return undefined },
    hr() { return undefined },
    blockquote() { return undefined },
    list() { return undefined },
    code() { return undefined },
  },
  renderer: QUESTION_RENDERER,
})

// Fórmulas do modo leitor (fase 4, AG7; CRIT-10, D10 do G3): $...$ e $$...$$ pela regra do
// cifrão do mathSubset.js ('R$ 10' nunca vira fórmula). O código entre crases e os blocos
// de código ganham do cifrão ('$A$1' do Excel fica como está). O parágrafo que é só
// '$$ ... $$' (em várias linhas) continua sendo um <p>, com a fórmula em destaque dentro:
// a contagem pN das anotações é a mesma de antes. O modo padrão não tem fórmula.
// O texto antes da fórmula é um token de texto que o marked vai emendando (raw += ...);
// ler o último caractere dele copia o texto inteiro. Por isso a fórmula é procurada
// primeiro sem o caractere de antes (a regra mais aberta) e só o que passa é conferido de
// novo com ele: o parágrafo com milhares de '$' que não fecham não fica lento.
function previousChar(tokens) {
  const last = tokens && tokens[tokens.length - 1]
  return last && typeof last.raw === 'string' ? last.raw.slice(-1) : ''
}

const MATH_EXTENSIONS = [
  {
    name: 'formulaBloco',
    level: 'block',
    tokenizer(src) {
      const found = findBlockMath(src)
      if (!found) return undefined
      return { type: 'formulaBloco', raw: found.raw, tex: found.tex }
    },
    renderer(token) { return `<p>${formulaHtml(token.tex, { display: true })}</p>\n` },
  },
  {
    name: 'formula',
    level: 'inline',
    start(src) {
      const index = mathStartIndex(src)
      return index < 0 ? undefined : index
    },
    tokenizer(src, tokens) {
      if (!findInlineMath(src)) return undefined
      const found = findInlineMath(src, previousChar(tokens))
      if (!found) return undefined
      return { type: 'formula', raw: found.raw, tex: found.tex, display: found.display }
    },
    renderer(token) { return formulaHtml(token.tex, { display: token.display }) },
  },
]

const leitorMarked = new Marked({ gfm: true, breaks: false }, { extensions: MATH_EXTENSIONS })

// question: true usa o conversor das questões de prova (acima); com choice: true, o das
// alternativas. Sem a opção, o Markdown padrão das apostilas, da ajuda e dos termos
// (linha em branco separa parágrafos).
// leitor: true (fase 4, AG2 e AG3; contrato C-G3-1) é o modo do leitor do aluno e da
// folha de impressão: além do padrão, <pre tabindex="0">, sem atributo style, só as
// classes da lista do modo leitor, id 'sec-<slug>' nos títulos h1 a h4, o realce tk-* nos
// blocos de código com linguagem (AG6), as fórmulas em MathML e os avisos > [!NOTE] (AG7),
// 'Imagem sem descrição' e os endereços de vídeo, áudio e legenda resolvidos (A4a).
// A tabela com rolagem própria (tabela-rolagem) vale
// em todos os modos que não são de questão; a questão (question/choice) não muda.
export function markdownToHtml(markdownText, { question = false, choice = false, leitor = false } = {}) {
  if (question === true) {
    const html = (choice === true ? choiceMarked : questionMarked).parse(markdownText || '')
    return cleanGeneratedHtml(html, { tables: false })
  }
  if (leitor === true) return cleanGeneratedHtml(leitorMarked.parse(markdownText || ''), { leitor: true })
  const html = marked.parse(markdownText || '', { gfm: true, breaks: false })
  return cleanGeneratedHtml(html)
}

// Volta do HTML do editor visual para o Markdown (fase 4, AG8; contrato C-G3-2): o
// serializador fiel e a trava de ida e volta ficam em markdownSerializer.js. Daqui só
// reexportados, para quem já importava o htmlToMarkdown deste arquivo.
export { htmlToMarkdown, roundTripSafe } from './markdownSerializer'
