import { Marked, marked } from 'marked'
import DOMPurify from 'dompurify'
import { currentPreviewToken } from './previewSession'
import { highlightCodeBlocks } from './codeHighlight'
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
const LEITOR_CLASS_RE = /^(?:language-[\w+#.-]+|tk-[\w-]+|aviso-[\w-]+)$/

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

function limitLeitorAttributes(root) {
  root.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'))
  root.querySelectorAll('[class]').forEach((el) => {
    const kept = Array.from(el.classList).filter((name) => LEITOR_CLASS_RE.test(name))
    if (kept.length) el.setAttribute('class', kept.join(' '))
    else el.removeAttribute('class')
  })
}

function cleanGeneratedHtml(html, { leitor = false, tables = true } = {}) {
  const sanitized = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'svg', 'math'],
    FORBID_ATTR: ['srcdoc'],
    ALLOW_DATA_ATTR: false,
  })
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
    // Bloco de código largo rola por dentro; com tabindex, o teclado também rola.
    root.querySelectorAll('pre').forEach((pre) => pre.setAttribute('tabindex', '0'))
    addHeadingIds(root)
    // Realce de código (fase 4, AG6; CRIT-10): <span class="tk-*"> por família de
    // linguagem, criados por textContent depois da limpeza (codeHighlight.js). O texto do
    // bloco não muda; as cores são os tokens --code-* do conteudo.css.
    highlightCodeBlocks(root)
  }
  if (tables) wrapTables(root)

  return DOMPurify.sanitize(root.innerHTML, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'svg', 'math'],
    ALLOW_DATA_ATTR: false,
  })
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

// question: true usa o conversor das questões de prova (acima); com choice: true, o das
// alternativas. Sem a opção, o Markdown padrão das apostilas, da ajuda e dos termos
// (linha em branco separa parágrafos).
// leitor: true (fase 4, AG2 e AG3; contrato C-G3-1) é o modo do leitor do aluno e da
// folha de impressão: além do padrão, <pre tabindex="0">, sem atributo style, só as
// classes da lista do modo leitor, id 'sec-<slug>' nos títulos h1 a h4 e o realce tk-* nos
// blocos de código com linguagem (AG6). A tabela com rolagem própria (tabela-rolagem) vale
// em todos os modos que não são de questão; a questão (question/choice) não muda.
export function markdownToHtml(markdownText, { question = false, choice = false, leitor = false } = {}) {
  if (question === true) {
    const html = (choice === true ? choiceMarked : questionMarked).parse(markdownText || '')
    return cleanGeneratedHtml(html, { tables: false })
  }
  const html = marked.parse(markdownText || '', { gfm: true, breaks: false })
  return cleanGeneratedHtml(html, { leitor: leitor === true })
}

function textOf(node) {
  return (node.textContent || '').replace(/\s+/g, ' ').trim()
}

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

function serializeChildren(node) {
  return Array.from(node.childNodes).map(serializeNode).join('')
}

function serializeList(node, ordered) {
  return Array.from(node.children)
    .filter((child) => child.tagName === 'LI')
    .map((child, index) => {
      const marker = ordered ? `${index + 1}. ` : '- '
      return `${marker}${serializeChildren(child).trim()}`
    })
    .join('\n') + '\n\n'
}

function serializeNode(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || ''
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const tag = node.tagName.toLowerCase()
  if (tag === 'br') return '\n'
  if (tag === 'h1') return `\n# ${textOf(node)}\n\n`
  if (tag === 'h2') return `\n## ${textOf(node)}\n\n`
  if (tag === 'h3') return `\n### ${textOf(node)}\n\n`
  if (tag === 'p') return `${serializeChildren(node).trim()}\n\n`
  if (tag === 'strong' || tag === 'b') return `**${serializeChildren(node)}**`
  if (tag === 'em' || tag === 'i') return `*${serializeChildren(node)}*`
  if (tag === 'code') return `\`${node.textContent || ''}\``
  if (tag === 'pre') return `\n\`\`\`\n${node.textContent || ''}\n\`\`\`\n\n`
  if (tag === 'ul') return serializeList(node, false)
  if (tag === 'ol') return serializeList(node, true)
  if (tag === 'blockquote') {
    return serializeChildren(node)
      .trim()
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n') + '\n\n'
  }
  if (tag === 'a') return `[${serializeChildren(node).trim() || node.getAttribute('href')}](${hrefForMarkdown(node.getAttribute('href') || '')})`
  if (tag === 'img') return `\n\n![${node.getAttribute('alt') || ''}](${srcForMarkdown(node.getAttribute('src') || '')})\n\n`
  if (tag === 'li') return serializeChildren(node)

  return serializeChildren(node)
}

export function htmlToMarkdown(root) {
  if (!root) return ''
  return serializeChildren(root)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n'
}
