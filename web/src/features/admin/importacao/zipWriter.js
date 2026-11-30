// ZIP sem compressão escrito no navegador do professor (fase 4, AG1 / G3-L1a; D14 do
// desenho G3 e contrato C-G3-8 do plano).
//
// A importação de material de fora lê a pasta ou o ZIP do material no navegador,
// converte o material e monta um pacote iclass-curso v1 (.iclass-curso.zip), o mesmo formato do
// "Exportar curso". Nenhum formato novo: o servidor confere o pacote inteiro (caminhos,
// tamanhos, sha256 e assinatura de cada arquivo) e importa tudo ou nada pelas rotas que já
// existem (POST /api/admin/course-packages/preview e /import).
//
// - Sem compressão (método 0, "stored"): o servidor lê os métodos 0 e 8; apostilas são
//   pequenas e imagens, PDFs e planilhas já vêm comprimidos. Sem pacote npm.
// - CRC-32 de cada arquivo (polinômio 0xEDB88320, o do ZIP), que o servidor e qualquer
//   descompactador conferem. crc32 e ZipError ficam aqui e o zipReader.js importa.
// - Nome em UTF-8, com o sinal de UTF-8 do ZIP (bit 11) quando tem acento. Caminho
//   relativo, com '/', sem '..', sem '.', sem parte vazia e sem repetição (nem por
//   maiúsculas): as regras de checkEntries no servidor (backend/utils/coursePackage.js),
//   para o erro aparecer aqui, antes do envio.
// - Sem ZIP64: o pacote tem no máximo 200 MB e 5000 entradas (PACKAGE_LIMITS do servidor).
// - buildCoursePackageZip repete as conferências de arquivo do servidor (checkEntries,
//   checkListedPath e headOk de coursePackage.js, com as listas de uploadSecurity.js):
//   pasta e nome de cada tipo, extensão aceita e bloqueada, assinatura dos primeiros bytes
//   e limites. O teste test/backend/pacote-navegador.test.js passa os mesmos casos pelos
//   dois lados. Ficam só no servidor a conferência dos dados do manifesto (curso,
//   avaliações, questões) e a do .json/.zip que parece um backup do IClass.
import { bytesOf, sha256Hex } from './sha256.js'

// Erro de leitura ou escrita de ZIP, com o texto pronto para a tela (português), um código
// estável para a tela decidir o que fazer e, quando há, o caminho do arquivo.
export class ZipError extends Error {
  constructor(message, { code = 'invalid_zip', path } = {}) {
    super(message)
    this.name = 'ZipError'
    this.code = code
    if (path) this.path = path
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

// CRC-32 dos bytes. Em partes: crc32(parte2, crc32(parte1)).
export function crc32(data, previous = 0) {
  const bytes = bytesOf(data)
  let crc = (previous ^ -1) | 0
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

// Limites do ZIP sem ZIP64 (16 e 32 bits nos registros).
const ZIP32_MAX_ENTRIES = 0xffff
const ZIP32_MAX_BYTES = 0xffffffff

// Limites do pacote de curso: os mesmos de PACKAGE_LIMITS em backend/utils/coursePackage.js
// (zip.test.js confere). O que passar daqui o servidor recusaria depois do envio.
export const COURSE_PACKAGE_LIMITS = Object.freeze({
  maxBytes: 200 * 1024 * 1024,
  maxEntries: 5000,
  maxTotalBytes: 512 * 1024 * 1024,
  maxEntryBytes: 200 * 1024 * 1024,
})

const UTF8_FLAG = 0x0800
const VERSION = 20 // 2.0, MS-DOS: atributos externos 0 (arquivo comum, nunca link simbólico)
const MB = 1024 * 1024

export function formatMb(bytes) {
  return `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1).replace('.', ',')} MB`
}

function formatCount(value) {
  return Number(value).toLocaleString('pt-BR')
}

// Caminho para a mensagem: até 200 caracteres e sem caractere de controle.
function shortPath(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '?')
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

// Caminho de arquivo dentro do ZIP escrito aqui: relativo, com '/', sem '..', sem '.', sem
// parte vazia, sem caractere de controle, sem letra de unidade e sem '/' no fim (só
// arquivos; as pastas ficam implícitas). Devolve o próprio caminho ou lança ZipError.
export function checkWritePath(value) {
  const text = typeof value === 'string' ? value : ''
  const unsafe = !text
    || text.includes('\\')
    || text.startsWith('/')
    || text.endsWith('/')
    || /^[a-z]:/i.test(text)
    || /[\u0000-\u001f\u007f]/.test(text)
    || text.split('/').some((segment) => !segment || segment === '.' || segment === '..')
  if (unsafe) {
    throw new ZipError(`Caminho inválido para o pacote: "${shortPath(text)}".`, { code: 'unsafe_path', path: shortPath(text) })
  }
  return text
}

// Data e hora no formato do MS-DOS (hora local, de 2 em 2 segundos, de 1980 a 2107).
function dosDateTime(value) {
  let date = value instanceof Date ? value : new Date(value ?? Date.now())
  if (Number.isNaN(date.getTime())) date = new Date()
  const year = date.getFullYear()
  if (year < 1980) return { time: 0, date: (1 << 5) | 1 }
  if (year > 2107) return { time: (23 << 11) | (59 << 5) | 29, date: (127 << 9) | (12 << 5) | 31 }
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

function tooLarge(total, limit) {
  return new ZipError(`O pacote passaria de ${formatMb(limit)} (teria ${formatMb(total)}). Tire os arquivos grandes (vídeos, por exemplo) e tente de novo.`, { code: 'too_large' })
}

// Partes do ZIP (cabeçalhos e dados, sem copiar os dados) e o tamanho total.
// files: [{ path, data, date? }], data em texto (UTF-8), Uint8Array ou ArrayBuffer.
function zipParts(files, { date, maxEntries = ZIP32_MAX_ENTRIES, maxBytes = ZIP32_MAX_BYTES } = {}) {
  if (!Array.isArray(files)) throw new TypeError('files precisa ser uma lista de { path, data }.')
  const entryLimit = Math.min(maxEntries, ZIP32_MAX_ENTRIES)
  const byteLimit = Math.min(maxBytes, ZIP32_MAX_BYTES)
  if (files.length > entryLimit) {
    throw new ZipError(`O pacote teria ${formatCount(files.length)} arquivos; o limite é ${formatCount(entryLimit)}.`, { code: 'too_many_entries' })
  }
  const encoder = new TextEncoder()
  const defaultStamp = dosDateTime(date)
  const seen = new Set()
  const parts = []
  const central = []
  let offset = 0
  for (const file of files) {
    const path = checkWritePath(file && file.path)
    const key = path.toLowerCase()
    if (seen.has(key)) throw new ZipError(`O arquivo "${shortPath(path)}" aparece duas vezes no pacote.`, { code: 'duplicate_path', path: shortPath(path) })
    seen.add(key)
    const data = bytesOf(file.data)
    const name = encoder.encode(path)
    if (name.length > 0xffff) throw new ZipError(`Caminho comprido demais para o pacote: "${shortPath(path)}".`, { code: 'unsafe_path', path: shortPath(path) })
    const flags = /[^\x00-\x7f]/.test(path) ? UTF8_FLAG : 0
    const stamp = file.date ? dosDateTime(file.date) : defaultStamp
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length)
    const view = new DataView(local.buffer)
    view.setUint32(0, 0x04034b50, true)
    view.setUint16(4, VERSION, true)
    view.setUint16(6, flags, true)
    view.setUint16(8, 0, true) // método 0: sem compressão
    view.setUint16(10, stamp.time, true)
    view.setUint16(12, stamp.date, true)
    view.setUint32(14, crc, true)
    view.setUint32(18, data.length, true)
    view.setUint32(22, data.length, true)
    view.setUint16(26, name.length, true)
    view.setUint16(28, 0, true)
    local.set(name, 30)
    central.push({ name, flags, stamp, crc, size: data.length, offset })
    parts.push(local, data)
    offset += local.length + data.length
    if (offset > byteLimit) throw tooLarge(offset, byteLimit)
  }
  const directoryStart = offset
  for (const entry of central) {
    const record = new Uint8Array(46 + entry.name.length)
    const view = new DataView(record.buffer)
    view.setUint32(0, 0x02014b50, true)
    view.setUint16(4, VERSION, true) // feito por: MS-DOS 2.0
    view.setUint16(6, VERSION, true) // preciso para abrir: 2.0
    view.setUint16(8, entry.flags, true)
    view.setUint16(10, 0, true)
    view.setUint16(12, entry.stamp.time, true)
    view.setUint16(14, entry.stamp.date, true)
    view.setUint32(16, entry.crc, true)
    view.setUint32(20, entry.size, true)
    view.setUint32(24, entry.size, true)
    view.setUint16(28, entry.name.length, true)
    // extra, comentário, disco, atributos internos e externos: 0
    view.setUint32(42, entry.offset, true)
    record.set(entry.name, 46)
    parts.push(record)
    offset += record.length
  }
  const end = new Uint8Array(22)
  const view = new DataView(end.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, central.length, true)
  view.setUint16(10, central.length, true)
  view.setUint32(12, offset - directoryStart, true)
  view.setUint32(16, directoryStart, true)
  parts.push(end)
  offset += end.length
  if (offset > byteLimit) throw tooLarge(offset, byteLimit)
  return { parts, total: offset }
}

// ZIP inteiro num Uint8Array. options: { date, maxEntries, maxBytes }.
export function buildZip(files, options = {}) {
  const { parts, total } = zipParts(files, options)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

// ZIP num Blob (application/zip), pronto para o FormData do envio, sem juntar os bytes
// numa cópia só na memória do JavaScript.
export function buildZipBlob(files, options = {}) {
  const { parts } = zipParts(files, options)
  return new Blob(parts, { type: 'application/zip' })
}

// Pastas do pacote iclass-curso v1 e o tipo de cada uma (entryKind do servidor).
const PACKAGE_FOLDERS = [
  ['conteudo/', 'conteudo'],
  ['midia/uploads/', 'upload'],
  ['midia/imagens/', 'imagem'],
]
// Nomes que o servidor aceita em cada pasta (checkListedPath em coursePackage.js).
const CONTENT_FILE = /^conteudo\/([a-zA-Z0-9_-]{1,200})\.md$/
const UPLOAD_FILE = /^midia\/uploads\/[A-Za-z0-9._-]{1,200}$/
// Extensões aceitas: IMAGE_EXTENSIONS e UPLOAD_EXTENSIONS de coursePackage.js; nunca as
// de BLOCKED_EXTENSIONS de uploadSecurity.js (página, script, programa), que o servidor
// recusa também em /uploads mesmo se um dia entrarem na lista aceita.
export const PACKAGE_IMAGE_EXTENSIONS = Object.freeze(['.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp'])
export const PACKAGE_UPLOAD_EXTENSIONS = Object.freeze(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.zip', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.doc', '.xls', '.ppt', '.mp4', '.mov', '.webm', '.csv', '.txt', '.md', '.json'])
export const BLOCKED_UPLOAD_EXTENSIONS = Object.freeze(['.html', '.htm', '.xhtml', '.js', '.mjs', '.cjs', '.svg', '.exe', '.com', '.bat', '.cmd', '.ps1', '.msi', '.scr', '.jar', '.php', '.asp', '.aspx', '.sh'])
const IMAGE_EXTENSION_SET = new Set(PACKAGE_IMAGE_EXTENSIONS)
const UPLOAD_EXTENSION_SET = new Set(PACKAGE_UPLOAD_EXTENSIONS)
const BLOCKED_EXTENSION_SET = new Set(BLOCKED_UPLOAD_EXTENSIONS)

// Extensão do nome como o path.extname do Node (o servidor usa ele): do último ponto do
// último segmento em diante, em minúsculas; '' sem ponto, com o ponto só no começo
// ('.png') e no segmento '..'.
export function extensionOf(value) {
  const text = String(value ?? '')
  const base = text.slice(text.lastIndexOf('/') + 1)
  if (base === '..') return ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot).toLowerCase()
}

// Assinatura dos primeiros 32 bytes para a extensão (headSignatureMatches de
// uploadSecurity.js; o SVG, só nas imagens, é texto sem byte zero).
function startsWith(head, bytes, offset = 0) {
  return bytes.every((byte, index) => head[offset + index] === byte)
}
function asciiAt(head, start, end) {
  return String.fromCharCode(...head.subarray(start, end))
}
export function signatureMatches(data, extension) {
  const head = bytesOf(data).subarray(0, 32)
  const ext = String(extension || '').toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return startsWith(head, [0xff, 0xd8, 0xff])
  if (ext === '.png') return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (ext === '.gif') return asciiAt(head, 0, 6) === 'GIF87a' || asciiAt(head, 0, 6) === 'GIF89a'
  if (ext === '.webp') return asciiAt(head, 0, 4) === 'RIFF' && asciiAt(head, 8, 12) === 'WEBP'
  if (ext === '.pdf') return asciiAt(head, 0, 5) === '%PDF-'
  if (['.zip', '.docx', '.xlsx', '.pptx', '.odt', '.ods'].includes(ext)) return startsWith(head, [0x50, 0x4b])
  if (['.doc', '.xls', '.ppt'].includes(ext)) return startsWith(head, [0xd0, 0xcf, 0x11, 0xe0])
  if (['.mp4', '.mov'].includes(ext)) return asciiAt(head, 4, 8) === 'ftyp'
  if (ext === '.webm') return startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])
  if (['.csv', '.txt', '.md', '.json'].includes(ext)) return !head.includes(0)
  if (ext === '.svg') return head.length > 0 && !head.includes(0)
  return false
}

const KIND_LABEL = { conteudo: 'da apostila', upload: 'do arquivo', imagem: 'da imagem' }

// Tipo de arquivo de cada pasta: extensão aceita e assinatura que confere. Devolve null ou
// o ZipError com o texto para a tela.
function fileTypeProblem(tipo, caminho, data) {
  const ext = extensionOf(caminho)
  const name = shortPath(caminho.slice(caminho.lastIndexOf('/') + 1))
  if (tipo === 'upload' && (BLOCKED_EXTENSION_SET.has(ext) || !UPLOAD_EXTENSION_SET.has(ext))) {
    return new ZipError(`O arquivo "${name}" é de um tipo que o IClass não aceita no curso (${ext ? ext.slice(1).toUpperCase() : 'sem extensão'}). Aceitos: imagens, PDF, documentos do Office e do LibreOffice, vídeos MP4, MOV e WEBM, CSV, TXT, MD, JSON e ZIP.`, { code: 'file_type', path: shortPath(caminho) })
  }
  if (tipo === 'imagem' && !IMAGE_EXTENSION_SET.has(ext)) {
    return new ZipError(`A imagem "${name}" está num formato que a apostila não mostra (${ext ? ext.slice(1).toUpperCase() : 'sem extensão'}). Use PNG, JPG, GIF, WEBP ou SVG.`, { code: 'file_type', path: shortPath(caminho) })
  }
  const ok = tipo === 'conteudo' ? !bytesOf(data).subarray(0, 32).includes(0) : signatureMatches(data, ext)
  if (!ok) {
    return new ZipError(`O conteúdo ${KIND_LABEL[tipo]} "${name}" não é do tipo que o nome diz (${tipo === 'conteudo' ? 'não é texto' : ext.slice(1).toUpperCase()}). O arquivo pode estar corrompido ou com a extensão trocada.`, { code: 'file_signature', path: shortPath(caminho) })
  }
  return null
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Monta o .iclass-curso.zip (formato 'iclass-curso', versão 1) a partir do manifesto sem a
// lista de arquivos e dos arquivos do pacote. Cada arquivo vem com o caminho dentro do
// pacote (conteudo/<chave>.md, midia/uploads/<nome> ou midia/imagens/<caminho>) e os
// dados; o tipo, a chave da apostila, o tamanho e o sha256 de manifest.arquivos saem
// daqui, e manifest.json vai no fim do ZIP, como no "Exportar curso".
// Devolve { blob, manifest, bytes }. Lança ZipError com o texto para a tela e o código:
// unsafe_path (pasta ou nome), duplicate_path, file_type (extensão que o servidor não
// aceita), file_signature (conteúdo que não é do tipo do nome), too_large ou
// too_many_entries.
export async function buildCoursePackageZip({ manifest, files = [] } = {}, { date, limits = COURSE_PACKAGE_LIMITS } = {}) {
  if (!isPlainObject(manifest)) throw new TypeError('manifest precisa ser um objeto.')
  if (!Array.isArray(files)) throw new TypeError('files precisa ser uma lista de { caminho, data }.')
  if (files.length + 1 > limits.maxEntries) {
    throw new ZipError(`O pacote teria ${formatCount(files.length + 1)} arquivos; o limite é ${formatCount(limits.maxEntries)}.`, { code: 'too_many_entries' })
  }
  const entries = []
  const arquivos = []
  let total = 0
  for (const file of files) {
    const caminho = checkWritePath(file && (file.caminho ?? file.path))
    const folder = PACKAGE_FOLDERS.find(([prefix]) => caminho.startsWith(prefix) && caminho.length > prefix.length)
    if (!folder) {
      throw new ZipError(`O arquivo "${shortPath(caminho)}" está fora das pastas do pacote de curso.`, { code: 'unsafe_path', path: shortPath(caminho) })
    }
    const tipo = folder[1]
    const item = { caminho, tipo }
    if (tipo === 'conteudo') {
      const match = CONTENT_FILE.exec(caminho)
      if (!match) throw new ZipError(`Nome de apostila inválido no pacote: "${shortPath(caminho)}" (a chave usa só letras sem acento, números, _ e -, e termina em .md).`, { code: 'unsafe_path', path: shortPath(caminho) })
      item.chave = match[1]
    }
    if (tipo === 'upload' && !UPLOAD_FILE.test(caminho)) {
      throw new ZipError(`Nome de arquivo inválido no pacote: "${shortPath(caminho)}" (só letras sem acento, números, ponto, _ e -, sem subpasta).`, { code: 'unsafe_path', path: shortPath(caminho) })
    }
    if (tipo === 'imagem' && caminho.includes(':')) {
      throw new ZipError(`Nome de imagem inválido no pacote: "${shortPath(caminho)}" (sem dois-pontos).`, { code: 'unsafe_path', path: shortPath(caminho) })
    }
    const data = bytesOf(file.data)
    const typeProblem = fileTypeProblem(tipo, caminho, data)
    if (typeProblem) throw typeProblem
    if (data.length > limits.maxEntryBytes) {
      throw new ZipError(`O arquivo "${shortPath(caminho)}" é grande demais para o pacote (${formatMb(data.length)}; o limite é ${formatMb(limits.maxEntryBytes)}).`, { code: 'too_large', path: shortPath(caminho) })
    }
    total += data.length
    if (total > limits.maxTotalBytes) throw tooLarge(total, limits.maxTotalBytes)
    item.bytes = data.length
    item.sha256 = await sha256Hex(data)
    arquivos.push(item)
    entries.push({ path: caminho, data })
  }
  const fullManifest = { ...manifest, formato: 'iclass-curso', versao: 1, arquivos }
  entries.push({ path: 'manifest.json', data: JSON.stringify(fullManifest, null, 2) })
  const blob = buildZipBlob(entries, { date, maxEntries: limits.maxEntries, maxBytes: limits.maxBytes })
  return { blob, manifest: fullManifest, bytes: blob.size }
}
