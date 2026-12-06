// Texto e nomes da importação de material de fora (fase 4, AG9a / G3-L1b): comparação de
// nomes sem acento e sem diferença de maiúsculas, nomes seguros para o pacote, leitura do
// texto com a codificação certa (UTF-8, UTF-16, Windows-1252 e o UTF-8 lido como Latin-1)
// e a reescrita dos caminhos de links e imagens de uma apostila em Markdown (fora do
// código). Usado pelo plano do pacote (ucPackagePlan.js) e pelo conversor de
// HTML (materialConverter.js, AG9b). Sem pacote npm e sem nenhum nome de escola.
import { PACKAGE_IMAGE_EXTENSIONS, extensionOf } from './zipWriter.js'
import { bytesOf } from './sha256.js'
import { compareOrdinal, compareText, normalizeSearch } from '../../../lib/textSearch.js'

const IMAGE_EXTENSIONS = new Set(PACKAGE_IMAGE_EXTENSIONS)

// ------------------------------------------------------------------ texto e nomes

// Texto sem acento, em minúsculas, com '_', '-', '.' e espaços como um espaço só e sem
// separador nas pontas: 'SA_01 Redes' -> 'sa 01 redes'; '_professor' -> 'professor'. A
// normalização é a do textSearch (normalizeSearch); aqui só se juntam os separadores.
export function foldName(value) {
  return normalizeSearch(String(value ?? '')).replace(/[\s._-]+/g, ' ').trim()
}

// Cada caractere sem acento e em minúsculas (normalizeSearch, letra por letra), com a
// posição no texto original. O espaço fica como está, para a posição não se perder.
export function foldWithMap(value) {
  const original = String(value ?? '').normalize('NFC')
  let folded = ''
  const map = []
  for (let index = 0; index < original.length; index += 1) {
    const piece = /\s/.test(original[index]) ? original[index] : normalizeSearch(original[index])
    for (let k = 0; k < piece.length; k += 1) {
      folded += piece[k]
      map.push(index)
    }
  }
  map.push(original.length)
  return { original, folded, map }
}

export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Padrão (sem âncoras) de um nome do perfil: sem acento, sem diferença de maiúsculas e com
// qualquer separador ('_', '-', '.', espaço) entre as palavras.
export function namePattern(name) {
  return foldName(name).split(' ').filter(Boolean).map(escapeRegExp).join('[\\s._-]*')
}

const SEPARATORS = /^[\s._:–—-]+|[\s._:–—-]+$/g

// Nome de arquivo ou pasta para ler: '_' vira espaço, sem separador nas pontas.
export function humanize(value) {
  return String(value ?? '').normalize('NFC').replace(/_+/g, ' ').replace(/\s+/g, ' ').replace(SEPARATORS, '').trim()
}

// Nome de arquivo para a Biblioteca: '_' e '-' viram espaço e a primeira letra fica
// maiúscula ('lista-exercicios' -> 'Lista exercicios').
export function humanizeFileName(stem) {
  const value = humanize(String(stem ?? '').replace(/-+/g, ' '))
  return value ? value[0].toLocaleUpperCase('pt-BR') + value.slice(1) : ''
}

// Nome do módulo pelo modelo do perfil ('{sigla}{número} · {título}' dá 'SA1 · Redes'; os
// marcadores valem com ou sem acento).
export function moduleName(template, sigla, number, title) {
  const filled = template.replace(/\{sigla\}/g, sigla).replace(/\{n[uú]mero\}/g, String(number)).replace(/\{t[ií]tulo\}/g, title || '')
  return filled.replace(/[\s·:\u2013\u2014-]+$/u, '').trim()
}

export function stemOf(name) {
  const ext = extensionOf(name)
  return ext ? name.slice(0, -ext.length) : name
}

export function baseName(caminho) {
  return caminho.slice(caminho.lastIndexOf('/') + 1)
}

export function dirName(caminho) {
  const index = caminho.lastIndexOf('/')
  return index < 0 ? '' : caminho.slice(0, index)
}

// Parte de caminho para o pacote: só letras sem acento, números, '.', '_' e '-'.
export function slugSegment(value, max = 80) {
  const slug = normalizeSearch(String(value ?? ''))
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, max)
    .replace(/[-._]+$/g, '')
  return slug || 'arquivo'
}

// Sigla ou código: letras sem acento e números, em maiúsculas.
export function codeOf(value, max) {
  return normalizeSearch(String(value ?? ''))
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, max)
}

// Ordem dos nomes de arquivo e pasta: a do português pelo textSearch ('SA2' antes de
// 'SA10', sem diferença de acento e maiúscula) e, no empate, pelo código dos caracteres,
// para a ordem não depender da ordem de chegada.
export function compareNames(a, b) {
  return compareText(a, b) || compareOrdinal(a, b)
}

export function shortPath(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '?')
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

export function clip(text, max) {
  const value = String(text ?? '').trim()
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
}

// Número para o relatório ('1.234').
export function formatCount(value) {
  return Number(value || 0).toLocaleString('pt-BR')
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// ------------------------------------------------------------------ codificação do texto

// Windows-1252 de 0x80 a 0x9F (o resto do byte é o próprio código, como no Latin-1).
const CP1252_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const CP1252_REVERSE = new Map([...CP1252_HIGH].map((char, index) => [char, 0x80 + index]))

// Os bytes de um texto lido em Latin-1/Windows-1252; null quando ele tem um caractere que
// não cabe nessa tabela.
function legacyBytes(text) {
  const out = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff) || (code >= 0x80 && code <= 0x9f && !CP1252_REVERSE.has(text[index]))) out[index] = code
    else if (CP1252_REVERSE.has(text[index])) out[index] = CP1252_REVERSE.get(text[index])
    else return null
  }
  return out
}

// Caractere de continuação do UTF-8 (0x80 a 0xBF) como ele aparece depois de lido em
// Latin-1 ou Windows-1252.
const CONTINUATION = `[\\u0080-\\u00bf${CP1252_HIGH.replace(/[\u0081\u008d\u008f\u0090\u009d]/g, '')}]`
// Um caractere do UTF-8 relido como Latin-1 (o exemplo não fica escrito aqui para não cair
// na varredura de test/backend/text-encoding.test.js): 'Â' ou 'Ã' e uma continuação (os
// acentos do português: o 'ç' vira 'Ã' seguido de um sinal); 'â' (0xE2: setas, aspas,
// travessões, marcas) ou 'ï' (0xEF: o BOM e o seletor de emoji) e duas; 0xF0 a 0xF4 e três
// (emoji). As outras letras de 0xE0 a 0xEF ficam de fora porque 'ã' ou 'é' seguidos de
// reticências e aspas existem no texto certo. Só é trocado quando os bytes voltam a formar
// um caractere UTF-8 válido.
const MOJIBAKE_PIECE_SOURCE = `[\\u00c2\\u00c3]${CONTINUATION}|[\\u00e2\\u00ef]${CONTINUATION}{2}|[\\u00f0-\\u00f4]${CONTINUATION}{3}`
const MOJIBAKE_PIECE = new RegExp(MOJIBAKE_PIECE_SOURCE, 'g')
// O mesmo, sem o 'g', para só perguntar se há (um texto trocado só com setas e emoji, sem
// acento, também conta).
const HAS_MOJIBAKE = new RegExp(MOJIBAKE_PIECE_SOURCE)

// Texto com acentos certos e só alguns trechos trocados: mais letras acentuadas certas (fora
// dos trechos trocados) que trechos trocados. Pode ser o texto que explica a troca e mostra o
// exemplo trocado de propósito, ou um parágrafo colado de um arquivo com a codificação
// trocada numa apostila que no resto está certa: quem decide é cada trecho (isSwappedPassage).
export function isMixedMojibake(text) {
  const pieces = (String(text).match(MOJIBAKE_PIECE) || []).length
  if (!pieces) return false
  const genuine = (String(text).replace(MOJIBAKE_PIECE, ' ').match(/[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]/g) || []).length
  return genuine > pieces
}

export const hasMojibake = (text) => HAS_MOJIBAKE.test(String(text))

// Trecho trocado sozinho entre aspas ('o "é" aparece como "<trocado>"'): o exemplo de quem
// explica a troca, nunca corrigido num texto que no resto está certo.
const QUOTED_PIECE_SOURCE = `["'\u201c\u2018\u00ab](?:${MOJIBAKE_PIECE_SOURCE})+["'\u201d\u2019\u00bb]`
const PASSAGE_PIECE = new RegExp(`(${QUOTED_PIECE_SOURCE})|${MOJIBAKE_PIECE_SOURCE}`, 'g')
// Trecho que fala da própria troca de acentos (fica como está).
const ENCODING_TALK = /utf-?8|latin-?1|iso-?8859|windows-?1252|codifica|encoding|mojibake|acentos? trocad/
const INLINE_CODE = /`[^`\n]*`/g

// Um trecho (parágrafo, título, célula, item de lista) colado de um arquivo com os acentos
// trocados: tem trecho trocado fora do código e fora das aspas, não fala de codificação e não
// tem mais acentos certos que trechos trocados.
export function isSwappedPassage(text) {
  const plain = String(text).replace(INLINE_CODE, ' ').replace(new RegExp(QUOTED_PIECE_SOURCE, 'g'), ' ')
  if (!HAS_MOJIBAKE.test(plain)) return false
  if (ENCODING_TALK.test(normalizeSearch(plain))) return false
  return !isMixedMojibake(plain)
}

// Os trechos trocados de um trecho voltam certos, fora do código (`...`) e do exemplo entre
// aspas; até três voltas (o texto que passou duas vezes pela troca).
export function repairPassage(text) {
  let current = String(text)
  for (let round = 0; round < 3; round += 1) {
    const next = current.split(/(`[^`\n]*`)/).map((part, index) => (index % 2
      ? part
      : part.replace(PASSAGE_PIECE, (piece, quoted) => (quoted ? piece : (repairWhole(piece) ?? piece))))).join('')
    if (next === current) break
    current = next
  }
  return current
}

// Texto (Markdown) com acentos certos e alguns trechos trocados: cada parágrafo (e cada
// título) é decidido sozinho; o bloco de código (``` ou ~~~) fica como está.
function repairMixedText(text) {
  const lines = String(text).split('\n')
  const out = []
  let passage = []
  let fence = ''
  const flush = () => {
    if (!passage.length) return
    const joined = passage.join('\n')
    out.push(isSwappedPassage(joined) ? repairPassage(joined) : joined)
    passage = []
  }
  for (const line of lines) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence || fenceMatch) {
      flush()
      out.push(line)
      if (fence && fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = ''
      else if (!fence) fence = fenceMatch[1]
      continue
    }
    if (!line.trim()) { flush(); out.push(line); continue }
    if (/^\s{0,3}#/.test(line)) { flush(); passage.push(line); flush(); continue }
    passage.push(line)
  }
  flush()
  return out.join('\n')
}

// O trecho de volta aos bytes e relido como UTF-8; null quando não dá.
function repairWhole(text) {
  const back = legacyBytes(text)
  if (!back) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(back)
  } catch (error) {
    return null
  }
}

function repairPieces(text) {
  return text.replace(MOJIBAKE_PIECE, (piece) => repairWhole(piece) ?? piece)
}

// Texto de um arquivo (apostila, ficha, manifesto): UTF-8 (com ou sem o BOM); UTF-16 com
// BOM; e, quando não é UTF-8 válido, Windows-1252 (o Bloco de Notas antigo e o Word "Texto
// sem formatação"), com aviso. UTF-8 que já foi lido uma vez como Latin-1 e gravado de novo
// é desfeito trecho a trecho (MOJIBAKE_PIECE), e não o texto inteiro de uma vez: assim o
// texto trocado que tem também uma seta, um emoji ou um acento já certo (que não cabem no
// Latin-1) volta igual, e um 'É' seguido de aspas no texto certo não vira outra letra. Se
// ainda sobrar rastro de acento trocado, suspect: true (o plano avisa).
// Devolve { text, encoding: 'utf-8'|'utf-16le'|'utf-16be'|'windows-1252', repaired, suspect?, mixed? }.
// Com { repair: false }, o texto volta como está (o conversor de HTML desfaz a troca trecho a
// trecho, fora dos exemplos de código). Texto com mais acentos certos que trechos trocados
// (isMixedMojibake) é corrigido parágrafo a parágrafo: só o parágrafo colado de um arquivo
// trocado (isSwappedPassage) volta certo; o que explica a troca, o exemplo entre aspas e o
// código ficam como estão, com mixed: true quando sobrou algum trecho assim.
// { checkMixed: false } desliga essa conta (o conversor a faz na página inteira).
export function decodeText(data, { repair = true, checkMixed = true } = {}) {
  const bytes = bytesOf(data)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le', repaired: false }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be', repaired: false }
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch (error) {
    return { text: new TextDecoder('windows-1252').decode(body), encoding: 'windows-1252', repaired: false }
  }
  if (!repair || !HAS_MOJIBAKE.test(text)) return { text, encoding: 'utf-8', repaired: false }
  // Texto no resto certo: só os parágrafos colados de um arquivo trocado são corrigidos.
  if (checkMixed && isMixedMojibake(text)) {
    const fixed = repairMixedText(text)
    return { text: fixed, encoding: 'utf-8', repaired: fixed !== text, ...(HAS_MOJIBAKE.test(fixed) ? { mixed: true } : {}) }
  }
  // Até três voltas: o texto que passou duas vezes pela troca volta nas duas.
  let current = text
  for (let round = 0; round < 3 && HAS_MOJIBAKE.test(current); round += 1) {
    const next = repairPieces(current)
    if (next === current) break
    current = next
  }
  const suspect = HAS_MOJIBAKE.test(current)
  return { text: current, encoding: 'utf-8', repaired: current !== text, ...(suspect ? { suspect: true } : {}) }
}

// ------------------------------------------------------------------ títulos

// Entidades do HTML (e do Markdown, que também as aceita): '&ccedil;', '&#231;' e
// '&#xE7;' viram 'ç'. A tabela tem as letras acentuadas do Latin-1 (montadas a partir da
// letra e do sinal) e os símbolos comuns em apostila; entidade desconhecida fica como está.
const ENTITY_MARKS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a' }
const NAMED_ENTITIES = new Map(Object.entries({
  nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", shy: '', ordm: 'º', ordf: 'ª', deg: '°',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„',
  laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', times: '×', divide: '÷',
  sect: '§', para: '¶', euro: '€', iexcl: '¡', iquest: '¿', szlig: 'ß', aelig: 'æ', AElig: 'Æ', oslash: 'ø',
  Oslash: 'Ø', eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ', plusmn: '±', sup2: '²', sup3: '³', frac12: '½',
  frac14: '¼', frac34: '¾', micro: 'µ', larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', le: '≤', ge: '≥',
  ne: '≠', minus: '−', infin: '∞', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '', zwj: '',
}))
for (const letter of 'aeiouycnAEIOUYCN') {
  for (const [name, mark] of Object.entries(ENTITY_MARKS)) {
    const composed = `${letter}${mark}`.normalize('NFC')
    if (composed.length === 1) NAMED_ENTITIES.set(`${letter}${name}`, composed)
  }
}

export function decodeEntities(value) {
  return String(value ?? '').replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/g, (match, decimal, hex, name) => {
    if (name) return NAMED_ENTITIES.has(name) ? NAMED_ENTITIES.get(name) : match
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex, 16)
    // 0, substitutos e fora do Unicode viram o caractere de troca, como no navegador.
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd'
    return String.fromCodePoint(code)
  })
}

// Título em texto (nome da unidade, do módulo, campo da ficha) a partir do Markdown de uma
// linha: imagens somem, links ficam com o texto, tags somem, entidades viram letras e saem
// só os marcadores de ênfase EM VOLTA das palavras ('**negrito**', '*itálico*', '_ênfase_').
// O que está dentro das palavras fica: 'snake_case', '2*3', 'x**2'. '__init__' e os outros
// nomes especiais do Python ('__nome__' em minúsculas) também ficam, como no código.
// Código entre crases fica como foi escrito (sem as crases) e '\*' vira '*'.
const KEEP_OPEN = '\ue000'
const KEEP_CLOSE = '\ue001'
const EMPHASIS = /(^|[^\p{L}\p{N}*_])(\*{1,3}|_{1,3})(?![\s*_])((?:(?!\2).)*?[^\s*_\\])\2(?![\p{L}\p{N}*_])/gu

export function cleanInline(value) {
  const kept = []
  const keep = (textValue) => {
    kept.push(textValue)
    return `${KEEP_OPEN}${kept.length - 1}${KEEP_CLOSE}`
  }
  let text = String(value ?? '')
    .replace(/[\ue000\ue001]/g, '')
    .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (match, run, code) => keep(code.trim()))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\([!-/:-@[-`{-~])/g, (match, char) => keep(char))
    .replace(/(^|[^\p{L}\p{N}_])(__[a-z][a-z0-9_]*?[a-z0-9]__)(?![\p{L}\p{N}_])/gu, (match, before, name) => `${before}${keep(name)}`)
  // Ênfase dentro de ênfase ('***x***', '**a _b_ c**'): algumas voltas, de fora para dentro.
  for (let round = 0; round < 3; round += 1) {
    const next = text.replace(EMPHASIS, '$1$3')
    if (next === text) break
    text = next
  }
  text = decodeEntities(text)
  // Os trechos guardados podem ter outros dentro (o código num link): volta de fora para dentro.
  const restore = new RegExp(`${KEEP_OPEN}(\\d+)${KEEP_CLOSE}`, 'g')
  for (let round = 0; round < 3 && restore.test(text); round += 1) {
    restore.lastIndex = 0
    text = text.replace(restore, (match, position) => kept[Number(position)] ?? '')
  }
  return text.replace(/\s+/g, ' ').trim()
}

export function firstHeading(markdown) {
  let fence = null
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0]
      else if (fenceMatch[1][0] === fence) fence = null
      continue
    }
    if (fence) continue
    const match = /^ {0,3}#{1,2}[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line)
    if (match) {
      const title = cleanInline(match[1])
      if (title) return title
    }
  }
  return ''
}

// Título de uma página HTML (o primeiro <h1>, ou o <title>) em texto: sem as tags, com as
// entidades ('Fun&ccedil;&otilde;es', 'a&#231;&#245;es') decodificadas. No HTML, '*' e '_'
// são texto, não ênfase.
export function htmlTitle(html) {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (!match) return ''
  return decodeEntities(match[1].replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' '))
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
}

// ------------------------------------------------------------------ referências no texto

export const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i

// Trechos do Markdown: código (cercas ``` e ~~~ e `código` na linha) não é mexido.
function mapOutsideCode(markdown, fn) {
  const lines = markdown.split(/(?<=\n)/)
  let out = ''
  let buffer = ''
  let fence = null
  const flush = () => {
    if (!buffer) return
    out += mapOutsideInlineCode(buffer, fn)
    buffer = ''
  }
  for (const line of lines) {
    const match = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      out += line
      if (match && match[1][0] === fence.char && match[1].length >= fence.length && !line.slice(match[0].length).trim()) fence = null
      continue
    }
    if (match) {
      flush()
      fence = { char: match[1][0], length: match[1].length }
      out += line
      continue
    }
    buffer += line
  }
  flush()
  return out
}

function mapOutsideInlineCode(textValue, fn) {
  let out = ''
  let index = 0
  let plain = ''
  while (index < textValue.length) {
    if (textValue[index] === '`') {
      const run = /^`+/.exec(textValue.slice(index))[0]
      const close = textValue.indexOf(run, index + run.length)
      let end = close
      // A sequência de fechamento precisa ter o mesmo tamanho (não pode ser parte de uma maior).
      while (end >= 0 && textValue[end + run.length] === '`') end = textValue.indexOf(run, end + run.length + 1)
      if (end >= 0) {
        out += fn(plain) + textValue.slice(index, end + run.length)
        plain = ''
        index = end + run.length
        continue
      }
      plain += run
      index += run.length
      continue
    }
    plain += textValue[index]
    index += 1
  }
  return out + fn(plain)
}

const INLINE_LINK = /(!?)\[((?:\\.|[^\\[\]]|\[(?:\\.|[^\\[\]])*\])*)\]\([ \t]*(<[^<>\n]*>|[^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*)\)/g
const LINK_DEFINITION = /^( {0,3}\[[^\]\n]+\]:[ \t]*)(<[^<>\n]*>|\S+)/gm
const HTML_TAG = /<([a-zA-Z][a-zA-Z0-9-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/g
const HTML_URL_ATTRIBUTE = /(\s(src|href|poster|data)\s*=\s*)("([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/gi
const IMAGE_TAGS = new Set(['img', 'image'])

// Reescreve os destinos de links e imagens do Markdown (fora do código): [t](x), ![a](x),
// definições '[id]: x' e src/href/poster de tags HTML. resolve(destino, 'imagem'|'link')
// devolve { target } (novo destino), { drop: true } (link vira só o texto: o texto do link, o
// texto alternativo da imagem, a tag HTML sem o atributo, a definição some) ou null (fica).
export function rewriteMarkdownReferences(markdown, resolve) {
  return mapOutsideCode(String(markdown ?? ''), (chunk) => chunk
    .replace(INLINE_LINK, (match, bang, label, rawTarget, title) => {
      const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1) : rawTarget
      const result = resolve(target, bang ? 'imagem' : 'link')
      if (!result) return match
      if (result.drop) return label
      return `${bang}[${label}](${result.target}${title})`
    })
    .replace(LINK_DEFINITION, (match, head, rawTarget) => {
      const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1) : rawTarget
      const kind = IMAGE_EXTENSIONS.has(extensionOf(target.split(/[?#]/)[0])) ? 'imagem' : 'link'
      const result = resolve(target, kind)
      if (!result) return match
      if (result.drop) return ''
      return `${head}${result.target}`
    })
    .replace(HTML_TAG, (tag, name, attributes) => {
      const lower = name.toLowerCase()
      const changed = attributes.replace(HTML_URL_ATTRIBUTE, (match, head, attribute, quoted, double, single, bare) => {
        const target = double ?? single ?? bare ?? ''
        const kind = IMAGE_TAGS.has(lower) || attribute.toLowerCase() === 'poster' ? 'imagem' : 'link'
        const result = resolve(target, kind)
        if (!result) return match
        if (result.drop) return ''
        return `${head}"${result.target}"`
      })
      return `<${name}${changed}>`
    }))
}

// Destinos src/href de uma página HTML (para levar junto, no ZIP, o que ela usa).
export function htmlLocalReferences(html) {
  return htmlTaggedReferences(html).map((item) => item.value)
}

// O mesmo, com a tag de cada destino ([{ tag: 'a', value: '../x.html' }], tag em minúsculas):
// a página web (unitPaginasWeb.js) separa link e quadro (a, area, iframe) de recurso.
export function htmlTaggedReferences(html) {
  const found = []
  String(html || '').replace(HTML_TAG, (tag, name, attributes) => {
    attributes.replace(HTML_URL_ATTRIBUTE, (match, head, attribute, quoted, double, single, bare) => {
      found.push({ tag: name.toLowerCase(), value: double ?? single ?? bare ?? '' })
      return match
    })
    return tag
  })
  return found
}

export function splitTarget(raw) {
  const value = String(raw ?? '').trim()
  const cut = value.search(/[?#]/)
  return cut < 0 ? { path: value, suffix: '' } : { path: value.slice(0, cut), suffix: value.slice(cut) }
}

// Junta um caminho relativo a uma pasta ('SA1' + '../imagens/a.png' -> 'imagens/a.png').
// null quando sai da pasta da unidade.
export function joinRelative(folder, relative) {
  let decoded = relative
  try { decoded = decodeURIComponent(relative) } catch (error) { decoded = relative }
  const parts = folder ? folder.split('/') : []
  for (const segment of decoded.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!parts.length) return null
      parts.pop()
    } else {
      parts.push(segment)
    }
  }
  return parts.join('/').normalize('NFC')
}

// Caminho para achar o arquivo sem diferença de maiúsculas e de acentos compostos.
export function lookupKey(caminho) {
  return String(caminho ?? '').normalize('NFC').toLowerCase()
}

// Nome que ainda não foi usado (sem diferença de maiúsculas): 'a.png', 'a-2.png'...
// Com no máximo `max` caracteres e a extensão preservada. Marca o nome como usado.
export function uniqueName(wanted, taken, max) {
  const ext = extensionOf(wanted)
  const stem = ext ? wanted.slice(0, -ext.length) : wanted
  let candidate = `${stem.slice(0, max - ext.length)}${ext}`
  let index = 2
  while (taken.has(candidate.toLowerCase())) {
    const suffix = `-${index}`
    candidate = `${stem.slice(0, max - ext.length - suffix.length)}${suffix}${ext}`
    index += 1
  }
  taken.add(candidate.toLowerCase())
  return candidate
}
