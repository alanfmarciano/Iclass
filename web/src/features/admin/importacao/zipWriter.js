// ZIP sem compressão escrito no navegador do professor (fase 4, AG1 / G3-L1a; D14 do
// desenho G3 e contrato C-G3-8 do plano).
//
// A importação de material de fora lê a pasta ou o ZIP de UC no navegador, converte o
// material e monta um pacote iclass-curso v1 (.iclass-curso.zip), o mesmo formato do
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

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Monta o .iclass-curso.zip (formato 'iclass-curso', versão 1) a partir do manifesto sem a
// lista de arquivos e dos arquivos do pacote. Cada arquivo vem com o caminho dentro do
// pacote (conteudo/<chave>.md, midia/uploads/<nome> ou midia/imagens/<caminho>) e os
// dados; o tipo, a chave da apostila, o tamanho e o sha256 de manifest.arquivos saem
// daqui, e manifest.json vai no fim do ZIP, como no "Exportar curso".
// Devolve { blob, manifest, bytes }. Lança ZipError com o texto para a tela.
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
