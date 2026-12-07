// Acentos trocados numa página HTML (fase 4, AG9b / G3-L1b): texto UTF-8 que já foi lido
// como Latin-1 e gravado de novo. Usado pelo materialConverter.js logo depois de saírem os
// scripts e estilos, ANTES de o menu ('« Índice | Próxima »') e os rótulos das caixas de
// destaque ('Atenção:') serem procurados: escritos com os acentos trocados, eles não seriam
// reconhecidos.
// - Página toda trocada (não tem mais acentos certos que trechos trocados): todo o texto, o
//   title e o alt voltam certos; o código também, porque a página inteira foi relida errado.
// - Página no resto certa (isMixedMojibake): cada bloco (parágrafo, título, célula, item)
//   é decidido sozinho, como cada trecho do .md (markdownPassages.js); o bloco com acentos
//   trocados (isSwappedPassage: a palavra, a frase ou o bloco todo) volta certo. O texto que
//   explica a troca (fala de codificação e tem acento certo), o exemplo entre aspas, a célula
//   que corrigida fica igual a outra da mesma linha numa tabela de exemplos (isExampleCell e
//   keptExampleTables) e o código ficam como estão. O texto de cada nó vai com
//   { markdown: false }: o DOM já separou o código, e a tag escrita como texto ('A tag
//   &lt;kbd&gt; mostra uma tecla') ou a crase no texto não são código.
// - Página só com o trecho ambíguo (a palavra em maiúsculas terminada em 'Ã' e as aspas, que
//   pode ser texto certo): fica como está, com o aviso de conferir.
import { decodeText, explainsSwap, hasClearMojibake, hasMojibake, isExampleCell, isMixedMojibake, isSwappedPassage, keptExampleTables, repairPassage } from './materialText.js'

const SKIPPED = 'script, style, noscript, template'
const CODE = 'pre, code, kbd, samp'
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, dt, dd, caption, summary, figcaption, legend, blockquote, pre, div, section, article, aside, main, header, footer, nav, details, form, fieldset, body'
const HINT = /[ÂÃâïð-ô]/
const CELL = ['td', 'th']

// Devolve { fixed, suspect, mixed }: quantos textos voltaram certos, quantos ainda têm rastro
// de troca numa página toda trocada (para o aviso de conferir) e se sobrou trecho trocado de
// propósito numa página no resto certa.
export function fixPageAccents(doc, body) {
  const result = { fixed: 0, suspect: 0, mixed: false }
  const walker = doc.createTreeWalker(body, 4)
  const codeNodes = []
  const textNodes = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest(SKIPPED)) continue
    if (parent.closest(CODE)) codeNodes.push(node)
    else textNodes.push(node)
  }
  const labelled = Array.from(body.querySelectorAll('[title], img[alt], [aria-label]')).filter((el) => !el.closest(SKIPPED))
  const ATTRS = ['title', 'alt', 'aria-label']
  const attrText = (el) => ATTRS.map((name) => el.getAttribute(name) || '').join(' ')
  const pageText = [...textNodes.map((node) => node.data), ...labelled.map(attrText)].join(' ')
  if (!HINT.test(pageText) && !codeNodes.some((node) => HINT.test(node.data))) return result

  const fixWhole = (value) => {
    if (!HINT.test(value)) return value
    const decoded = decodeText(new TextEncoder().encode(value), { checkMixed: false, ambiguous: true })
    if (decoded.suspect) result.suspect += 1
    if (decoded.text !== value) result.fixed += 1
    return decoded.text
  }
  const NODE = { ambiguous: true, markdown: false }
  const fixPassage = (value) => {
    const next = repairPassage(value, NODE)
    if (next !== value) result.fixed += 1
    return next
  }

  // Fora do código, nenhum trecho trocado sem dúvida (só o ambíguo, ou só o exemplo de
  // código): nada muda, com o aviso de conferir.
  if (!hasClearMojibake(pageText)) {
    result.mixed = hasMojibake([pageText, ...codeNodes.map((node) => node.data)].join(' '))
    return result
  }
  if (!isMixedMojibake(pageText)) {
    textNodes.forEach((node) => { node.data = fixWhole(node.data) })
    labelled.forEach((el) => ATTRS.forEach((name) => { if (el.hasAttribute(name)) el.setAttribute(name, fixWhole(el.getAttribute(name))) }))
    // O código só é corrigido quando o resto da página também estava trocado.
    if (result.fixed) codeNodes.forEach((node) => { node.data = fixWhole(node.data) })
    else result.mixed = codeNodes.some((node) => hasMojibake(node.data))
    return result
  }

  // Página no resto certa: bloco a bloco (o texto de um bloco é o dos nós cujo bloco mais
  // próximo é ele; o código fica de fora).
  const blocks = new Map()
  textNodes.forEach((node) => {
    const block = node.parentElement.closest(BLOCK) || body
    if (!blocks.has(block)) blocks.set(block, [])
    blocks.get(block).push(node)
  })
  const swapped = []
  const examples = new Map() // célula-exemplo -> { table, row }
  blocks.forEach((nodes, block) => {
    if (!isSwappedPassage(nodes.map((node) => node.data).join(''), NODE)) return
    swapped.push(nodes)
    // A célula que, corrigida, fica igual a outra da mesma linha pode explicar a troca.
    if (CELL.includes(block.localName) && block.parentElement) {
      const repaired = nodes.map((node) => repairPassage(node.data, NODE)).join('')
      const others = Array.from(block.parentElement.children).filter((cell) => cell !== block && CELL.includes(cell.localName)).map((cell) => cell.textContent)
      if (isExampleCell(repaired, others)) examples.set(nodes, { table: block.closest('table') || block.parentElement, row: block.parentElement })
    }
  })
  const talks = [...blocks.values()].some((nodes) => explainsSwap(nodes.map((node) => node.data).join(''), NODE))
  const kept = keptExampleTables([...examples.values()], talks)
  swapped.forEach((nodes) => {
    if (examples.has(nodes) && kept.has(examples.get(nodes).table)) return
    nodes.forEach((node) => { node.data = fixPassage(node.data) })
  })
  labelled.forEach((el) => ATTRS.forEach((name) => {
    const value = el.getAttribute(name)
    if (value && isSwappedPassage(value, NODE)) el.setAttribute(name, fixPassage(value))
  }))
  result.mixed = [...textNodes, ...codeNodes].some((node) => hasMojibake(node.data))
  return result
}
