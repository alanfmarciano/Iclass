// Leitura de ZIP no navegador do professor (fase 4, AG1 / G3-L1a; D13 e D14 do desenho
// G3). A importação de material de fora recebe a pasta do material escolhida como pasta ou
// como ZIP (o perfil de leitura da escola diz como ela se organiza); o ZIP é lido aqui,
// sem pacote npm e sem mandar nada ao servidor antes da hora.
//
// - Ao abrir (openZip), só o diretório central (o índice no fim do ZIP) é lido; cada
//   arquivo é lido quando pedido (zip.read), em pedaços do File (Blob.slice), sem carregar
//   o ZIP inteiro na memória.
// - Métodos 0 (sem compressão) e 8 (deflate: o do Windows, do macOS, do 7-Zip e do
//   Info-ZIP), pelo DecompressionStream('deflate-raw') do navegador; sem ele, pelo 'gzip'
//   (Chrome e Edge 80 a 102), com o cabeçalho gzip montado em volta dos dados. Sem nenhum
//   dos dois, só o que não está comprimido é lido, e a tela oferece escolher a pasta
//   (canReadCompressedZip).
// - O ZIP inteiro é recusado (ZipError) quando um caminho sai da pasta ('..', caminho
//   absoluto, letra de unidade, caractere de controle), quando há entradas demais (20.000),
//   caminho repetido, ZIP dividido em partes ou índice corrompido.
// - Arquivo cifrado, com compressão que o navegador não lê, link simbólico ou grande demais
//   não derruba o ZIP: fica na lista com `problem` (problemMessage diz o porquê) e só a
//   leitura dele é recusada, para o relatório da importação mostrar o que ficou de fora.
// - Cada arquivo lido tem o tamanho e o CRC-32 conferidos; o deflate que passa do tamanho
//   declarado para na hora (bomba de descompressão), e a soma do que foi lido tem teto.
// - Nomes: UTF-8 com o sinal do ZIP (bit 11); o campo Unicode do Info-ZIP (0x7075); UTF-8
//   sem o sinal (Info-ZIP no Linux); e, fora disso, CP850, a página de código do "Enviar
//   para > Pasta compactada" do Windows em português. Barra invertida vira '/', e o nome
//   sai na forma NFC (o macOS grava 'ç' e 'ã' decompostos). Os arquivos de sistema
//   (__MACOSX/, ._*, .DS_Store, Thumbs.db, desktop.ini) ficam marcados com `system`.
// - ZIP64 (índice e tamanhos) e bytes antes do ZIP (autoextraível) são aceitos.
import { crc32, formatMb, ZipError } from './zipWriter.js'

export { ZipError }

export const ZIP_READ_LIMITS = Object.freeze({
  // Entradas do ZIP do material (pastas contam). Acima das 5000 do pacote de curso porque
  // o material pode trazer simuladores com muitos arquivos, que não entram no pacote e só aparecem no
  // relatório; o pacote montado continua com o teto do servidor (COURSE_PACKAGE_LIMITS).
  maxEntries: 20000,
  maxEntryBytes: 200 * 1024 * 1024, // um arquivo descompactado (PACKAGE_LIMITS.maxEntryBytes)
  maxTotalBytes: 1024 * 1024 * 1024, // soma do que foi lido por este ZIP
  maxDirectoryBytes: 64 * 1024 * 1024, // o índice (zipInspect.js do servidor)
})

const SIGNATURE = Object.freeze({
  local: 0x04034b50,
  central: 0x02014b50,
  end: 0x06054b50,
  zip64Locator: 0x07064b50,
  zip64End: 0x06064b50,
})
const LOCAL_LENGTH = 30
const CENTRAL_LENGTH = 46
const END_LENGTH = 22
const ZIP64_LOCATOR_LENGTH = 20
const ZIP64_END_LENGTH = 56
const READ_CHUNK = 1024 * 1024
const UTF8_FLAG = 0x0800
const UNIX_HOST = 3
const S_IFMT = 0o170000
const S_IFLNK = 0o120000
const DOS_DIRECTORY = 0x10

// Bytes 0x80 a 0xFF da página de código 850 (MS-DOS Latin-1, a do Windows em português).
const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ '

const NOT_ZIP = 'Este arquivo não é um ZIP que o IClass consiga ler. Escolha o .zip da pasta do material ou a própria pasta.'
const CORRUPT_INDEX = 'O índice do ZIP está corrompido ou incompleto. Compacte a pasta de novo ou escolha a própria pasta.'
const SPLIT = 'O ZIP está dividido em partes (.z01, .z02...). Junte as partes num ZIP só ou escolha a pasta.'
const NO_DEFLATE = 'Este navegador não descompacta ZIP. Escolha a pasta do material (descompactada) ou atualize o navegador.'
const UNREADABLE = 'Não foi possível ler o arquivo escolhido. Escolha o arquivo de novo.'

const utf8 = new TextDecoder('utf-8')

// Caminho para a mensagem: até 200 caracteres e sem caractere de controle (um nome com
// quebra de linha ou NUL não bagunça a tela nem o relatório).
function shortPath(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '?')
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

function formatCount(value) {
  return Number(value).toLocaleString('pt-BR')
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function uint64(view, offset) {
  return view.getUint32(offset, true) + view.getUint32(offset + 4, true) * 0x100000000
}

function isArrayBuffer(value) {
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]'
}

// ------------------------------------------------------------------ caminhos e nomes

// Caminho de uma entrada (ou de um arquivo da pasta escolhida): '\' vira '/', a forma NFC,
// sem '.' nem parte vazia. Recusa (ZipError 'unsafe_path') o que sai da pasta: parte '..'
// (ou só de pontos e espaços, que o Windows reduz a nada), caminho absoluto, letra de
// unidade e caractere de controle. Devolve { path, isDirectory }; path '' é a raiz.
export function normalizeZipPath(raw) {
  const text = String(raw ?? '').replace(/\\/g, '/').normalize('NFC')
  const unsafe = /[\u0000-\u001f\u007f]/.test(text)
    || text.startsWith('/')
    || /^[a-z]:/i.test(text)
  const isDirectory = text.endsWith('/')
  const segments = text.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (unsafe || segments.some((segment) => /^[.\s]+$/.test(segment))) {
    throw new ZipError(`O ZIP tem um caminho inseguro (${shortPath(text)}). Por segurança, o IClass não abre este ZIP.`, { code: 'unsafe_path', path: shortPath(text) })
  }
  return { path: segments.join('/'), isDirectory }
}

const SYSTEM_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])

// Arquivo que o sistema operacional põe no ZIP e que não é material: __MACOSX/ e ._* do
// macOS, .DS_Store, Thumbs.db e desktop.ini.
export function isSystemPath(path) {
  const segments = String(path ?? '').split('/')
  const last = segments[segments.length - 1] || ''
  return segments.includes('__MACOSX') || last.startsWith('._') || SYSTEM_FILES.has(last.toLowerCase())
}

function isAscii(bytes) {
  for (let i = 0; i < bytes.length; i += 1) if (bytes[i] > 0x7f) return false
  return true
}

function decodeCp850(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i] < 0x80 ? String.fromCharCode(bytes[i]) : CP850[bytes[i] - 0x80]
  return out
}

// Campo extra 0x7075 (Info-ZIP Unicode Path): versão 1, CRC-32 do nome gravado e o nome em
// UTF-8. Só vale se o CRC bate (um programa que renomeou e não atualizou o campo).
function unicodePathField(extra, nameBytes) {
  const view = viewOf(extra)
  for (let offset = 0; offset + 4 <= extra.length;) {
    const id = view.getUint16(offset, true)
    const length = view.getUint16(offset + 2, true)
    const start = offset + 4
    if (start + length > extra.length) return null
    if (id === 0x7075 && length >= 5 && extra[start] === 1 && view.getUint32(start + 1, true) === crc32(nameBytes)) {
      return utf8.decode(extra.subarray(start + 5, start + length))
    }
    offset = start + length
  }
  return null
}

function decodeName(nameBytes, flags, extra) {
  if (flags & UTF8_FLAG) return utf8.decode(nameBytes)
  const unicode = unicodePathField(extra, nameBytes)
  if (unicode !== null) return unicode
  if (isAscii(nameBytes)) return utf8.decode(nameBytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(nameBytes)
  } catch (error) {
    return decodeCp850(nameBytes)
  }
}

// Campo extra 0x0001 (ZIP64): os valores que não cabem em 32 bits, nesta ordem.
function applyZip64Field(record, extra) {
  const view = viewOf(extra)
  for (let offset = 0; offset + 4 <= extra.length;) {
    const id = view.getUint16(offset, true)
    const length = view.getUint16(offset + 2, true)
    const start = offset + 4
    if (start + length > extra.length) return
    if (id === 0x0001) {
      let cursor = start
      const next = () => {
        if (cursor + 8 > start + length) return null
        const value = uint64(view, cursor)
        cursor += 8
        return value
      }
      if (record.size === 0xffffffff) record.size = next() ?? record.size
      if (record.compressedSize === 0xffffffff) record.compressedSize = next() ?? record.compressedSize
      if (record.localOffset === 0xffffffff) record.localOffset = next() ?? record.localOffset
      return
    }
    offset = start + length
  }
}

function dosDate(date, time) {
  if (!date) return null
  const year = 1980 + (date >> 9)
  const month = (date >> 5) & 0x0f
  const day = date & 0x1f
  const hours = time >> 11
  const minutes = (time >> 5) & 0x3f
  const seconds = (time & 0x1f) * 2
  if (month < 1 || month > 12 || day < 1 || hours > 23 || minutes > 59 || seconds > 59) return null
  return new Date(year, month - 1, day, hours, minutes, seconds)
}

// ------------------------------------------------------------------ fonte dos bytes

function readWithFileReader(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

async function blobBytes(blob) {
  try {
    if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer())
    if (typeof FileReader === 'function') return new Uint8Array(await readWithFileReader(blob))
    return new Uint8Array(await new Response(blob).arrayBuffer())
  } catch (error) {
    // O arquivo mudou ou sumiu do disco depois de escolhido (NotReadableError).
    throw new ZipError(UNREADABLE, { code: 'unreadable' })
  }
}

// { size, read(start, length) } sobre um File/Blob (lido em pedaços) ou sobre bytes.
function sourceOf(input) {
  if (isArrayBuffer(input)) return sourceOf(new Uint8Array(input))
  if (ArrayBuffer.isView(input)) {
    const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    return {
      size: bytes.length,
      read: async (start, length) => bytes.slice(Math.max(0, start), Math.max(0, start + length)),
    }
  }
  if (input && typeof input.slice === 'function' && Number.isFinite(input.size)) {
    return {
      size: input.size,
      read: (start, length) => blobBytes(input.slice(Math.max(0, start), Math.max(0, start + length))),
    }
  }
  throw new ZipError(NOT_ZIP, { code: 'not_zip' })
}

// ------------------------------------------------------------------ índice do ZIP

async function readZip64End(source, tailView, index, tailStart) {
  const locator = index - ZIP64_LOCATOR_LENGTH
  if (locator < 0 || tailView.getUint32(locator, true) !== SIGNATURE.zip64Locator) return null
  // O deslocamento gravado não conta bytes antes do ZIP; o registro costuma vir logo antes
  // do localizador.
  for (const position of [uint64(tailView, locator + 8), tailStart + locator - ZIP64_END_LENGTH]) {
    if (position < 0 || position + ZIP64_END_LENGTH > source.size) continue
    const record = await source.read(position, ZIP64_END_LENGTH)
    if (record.length < ZIP64_END_LENGTH) continue
    const view = viewOf(record)
    if (view.getUint32(0, true) !== SIGNATURE.zip64End) continue
    return {
      disk: view.getUint32(16, true),
      directoryDisk: view.getUint32(20, true),
      count: uint64(view, 32),
      directorySize: uint64(view, 40),
      directoryOffset: uint64(view, 48),
      directoryEnd: position,
    }
  }
  return null
}

// Registro do fim do ZIP. Procura do fim para o começo (o comentário pode ter até 64 KB) e
// fica com o primeiro que aponta para um índice de verdade. Primeiro só os registros que
// terminam no fim do arquivo (o comentário pode conter a assinatura); depois, os seguidos
// de bytes a mais (ZIP com lixo no fim). delta: bytes antes do ZIP (autoextraível), que os
// deslocamentos gravados não contam.
async function readEnd(source) {
  const tailLength = Math.min(source.size, END_LENGTH + 0xffff + ZIP64_LOCATOR_LENGTH + ZIP64_END_LENGTH)
  const tailStart = source.size - tailLength
  const tail = await source.read(tailStart, tailLength)
  for (const exactEnd of [true, false]) {
    const record = await findEnd(source, tail, tailStart, exactEnd)
    if (record) return record
  }
  return null
}

async function findEnd(source, tail, tailStart, exactEnd) {
  const view = viewOf(tail)
  for (let index = tail.length - END_LENGTH; index >= 0; index -= 1) {
    if (view.getUint32(index, true) !== SIGNATURE.end) continue
    const commentLength = view.getUint16(index + 20, true)
    const recordEnd = index + END_LENGTH + commentLength
    if (exactEnd ? recordEnd !== tail.length : recordEnd > tail.length) continue
    let record = {
      disk: view.getUint16(index + 4, true),
      directoryDisk: view.getUint16(index + 6, true),
      count: view.getUint16(index + 10, true),
      directorySize: view.getUint32(index + 12, true),
      directoryOffset: view.getUint32(index + 16, true),
      directoryEnd: tailStart + index,
    }
    if (record.count === 0xffff || record.directorySize === 0xffffffff || record.directoryOffset === 0xffffffff) {
      const zip64 = await readZip64End(source, view, index, tailStart)
      if (zip64) record = zip64
      else if (record.directorySize === 0xffffffff || record.directoryOffset === 0xffffffff) continue
      // Só o contador no máximo e sem registro ZIP64: 65.535 entradas, ou mais que o
      // programa que gravou não soube contar. Segue com 65.535, e o limite de entradas
      // recusa com a mensagem certa (too_many_entries) em vez de "não é um ZIP".
    }
    if (record.disk !== 0 || record.directoryDisk !== 0) {
      // Última parte de um ZIP dividido (.z01, .z02... e o .zip): o registro termina no fim.
      if (exactEnd) throw new ZipError(SPLIT, { code: 'split' })
      continue
    }
    const delta = record.directoryEnd - record.directorySize - record.directoryOffset
    if (delta < 0) continue
    if (record.count > 0) {
      const head = await source.read(record.directoryOffset + delta, 4)
      if (head.length < 4 || viewOf(head).getUint32(0, true) !== SIGNATURE.central) continue
    }
    return { ...record, delta }
  }
  return null
}

// Por que um arquivo do ZIP não é lido (null quando é lido).
function problemOf(record, limits) {
  if (record.isDirectory) return null
  if (record.symlink) return 'symlink'
  if (record.encrypted) return 'encrypted'
  if (record.method !== 0 && record.method !== 8) return 'method'
  if (record.size > limits.maxEntryBytes) return 'too_large'
  return null
}

// Texto para o relatório de um arquivo com `problem`.
export function problemMessage(entry, limits = ZIP_READ_LIMITS) {
  const path = shortPath(entry && entry.path)
  switch (entry && entry.problem) {
    case 'encrypted': return `O arquivo ${path} está protegido por senha no ZIP. Tire a senha e compacte de novo, ou escolha a pasta.`
    case 'method': return `O arquivo ${path} usa uma compressão que o navegador não lê. Compacte de novo pelo Windows (botão direito > Enviar para > Pasta compactada) ou escolha a pasta.`
    case 'symlink': return `${path} é um atalho (link simbólico) dentro do ZIP e não é lido.`
    case 'too_large': return `O arquivo ${path} é grande demais (${formatMb(entry.size)}; o limite é ${formatMb(limits.maxEntryBytes)}).`
    default: return ''
  }
}

function corruptEntry(entry) {
  return new ZipError(`O arquivo ${shortPath(entry.path)} está corrompido no ZIP.`, { code: 'corrupt', path: shortPath(entry.path) })
}

// ------------------------------------------------------------------ descompressão

// Formato do DecompressionStream para o deflate do ZIP: 'deflate-raw' ou, sem ele, 'gzip'
// (os dados vão embrulhados num gzip); null quando o navegador não descompacta.
function deflateFormat() {
  const Stream = globalThis.DecompressionStream
  if (typeof Stream !== 'function') return null
  for (const format of ['deflate-raw', 'gzip']) {
    try {
      new Stream(format)
      return format
    } catch (error) {
      // formato que este navegador não tem: tenta o próximo
    }
  }
  return null
}

// Este navegador lê os arquivos comprimidos de um ZIP? Sem isso, a tela oferece a pasta.
export function canReadCompressedZip() {
  return deflateFormat() !== null
}

const GZIP_HEADER = new Uint8Array([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff])

function gzipTrailer(crc, size) {
  const trailer = new Uint8Array(8)
  const view = new DataView(trailer.buffer)
  view.setUint32(0, crc, true)
  view.setUint32(4, size % 0x100000000, true)
  return trailer
}

// Descomprime os dados de `entry` (a partir de `start`) em pedaços, para no que passar do
// tamanho declarado e confere que chegou ao tamanho certo.
async function inflate(source, start, entry) {
  const format = deflateFormat()
  if (!format) throw new ZipError(NO_DEFLATE, { code: 'no_deflate', path: shortPath(entry.path) })
  const stream = new DecompressionStream(format)
  const writer = stream.writable.getWriter()
  const reader = stream.readable.getReader()
  const pump = (async () => {
    if (format === 'gzip') await writer.write(GZIP_HEADER)
    for (let offset = 0; offset < entry.compressedSize; offset += READ_CHUNK) {
      const length = Math.min(READ_CHUNK, entry.compressedSize - offset)
      const chunk = await source.read(start + offset, length)
      if (chunk.length !== length) throw corruptEntry(entry)
      await writer.write(chunk)
    }
    if (format === 'gzip') await writer.write(gzipTrailer(entry.crc32, entry.size))
    await writer.close()
  })()
  // O erro do envio aparece no await de baixo; sem isto, ele viraria "rejeição sem
  // tratamento" enquanto a leitura ainda espera.
  pump.catch(() => {})
  const out = new Uint8Array(entry.size)
  let filled = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (filled + value.length > out.length) throw corruptEntry(entry) // maior que o declarado
      out.set(value, filled)
      filled += value.length
    }
    await pump
  } catch (error) {
    reader.cancel().catch(() => {})
    writer.abort().catch(() => {})
    if (error instanceof ZipError) throw error
    throw corruptEntry(entry)
  }
  if (filled !== out.length) throw corruptEntry(entry)
  return out
}

// ------------------------------------------------------------------ abrir e ler

// Abre um ZIP (File, Blob, ArrayBuffer ou Uint8Array) e lê o índice. options: os limites
// de ZIP_READ_LIMITS. Devolve { size, entries, files, find(path), read(entrada ou path) }:
// entries na ordem do índice, com { path, name, originalName, isDirectory, size,
// compressedSize, method, crc32, encrypted, symlink, system, lastModified, problem,
// readable }; files são as entradas que não são pastas; read devolve um Uint8Array.
export async function openZip(input, options = {}) {
  const limits = { ...ZIP_READ_LIMITS }
  const given = options || {}
  for (const key of Object.keys(ZIP_READ_LIMITS)) {
    if (Number.isFinite(given[key]) && given[key] >= 0) limits[key] = given[key]
  }
  const source = sourceOf(input)
  if (source.size < END_LENGTH) throw new ZipError(NOT_ZIP, { code: 'not_zip' })
  const end = await readEnd(source)
  if (!end) throw new ZipError(NOT_ZIP, { code: 'not_zip' })
  if (end.count > limits.maxEntries) {
    throw new ZipError(`O ZIP tem arquivos demais (${formatCount(end.count)}; o limite é ${formatCount(limits.maxEntries)}).`, { code: 'too_many_entries' })
  }
  if (end.directorySize > limits.maxDirectoryBytes) {
    throw new ZipError(`O índice do ZIP é grande demais (${formatMb(end.directorySize)}).`, { code: 'too_many_entries' })
  }
  if (end.count * CENTRAL_LENGTH > end.directorySize) throw new ZipError(CORRUPT_INDEX, { code: 'corrupt' })
  const directory = await source.read(end.directoryOffset + end.delta, end.directorySize)
  if (directory.length < end.directorySize) throw new ZipError(CORRUPT_INDEX, { code: 'corrupt' })
  const view = viewOf(directory)

  const internals = new Map()
  const byKey = new Map()
  const entries = []
  let cursor = 0
  for (let index = 0; index < end.count; index += 1) {
    if (cursor + CENTRAL_LENGTH > directory.length || view.getUint32(cursor, true) !== SIGNATURE.central) {
      throw new ZipError(CORRUPT_INDEX, { code: 'corrupt' })
    }
    const versionMadeBy = view.getUint16(cursor + 4, true)
    const flags = view.getUint16(cursor + 8, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const externalAttributes = view.getUint32(cursor + 38, true)
    const modified = dosDate(view.getUint16(cursor + 14, true), view.getUint16(cursor + 12, true))
    const nameStart = cursor + CENTRAL_LENGTH
    const extraStart = nameStart + nameLength
    const next = extraStart + extraLength + commentLength
    if (next > directory.length) throw new ZipError(CORRUPT_INDEX, { code: 'corrupt' })
    const nameBytes = directory.subarray(nameStart, extraStart)
    const extra = directory.subarray(extraStart, extraStart + extraLength)
    const record = {
      method: view.getUint16(cursor + 10, true),
      crc32: view.getUint32(cursor + 16, true),
      compressedSize: view.getUint32(cursor + 20, true),
      size: view.getUint32(cursor + 24, true),
      localOffset: view.getUint32(cursor + 42, true),
    }
    applyZip64Field(record, extra)
    cursor = next

    const originalName = decodeName(nameBytes, flags, extra)
    const { path, isDirectory: slashDirectory } = normalizeZipPath(originalName)
    const isDirectory = slashDirectory || (!!(externalAttributes & DOS_DIRECTORY) && record.size === 0)
    if (!path) {
      if (isDirectory) continue // './': a própria raiz
      throw new ZipError(`O ZIP tem um caminho inseguro (${shortPath(originalName)}). Por segurança, o IClass não abre este ZIP.`, { code: 'unsafe_path', path: shortPath(originalName) })
    }
    const key = isDirectory ? `${path}/` : path
    if (byKey.has(key)) throw new ZipError(`O ZIP tem o mesmo caminho duas vezes (${shortPath(path)}).`, { code: 'duplicate_path', path: shortPath(path) })
    const symlink = (versionMadeBy >> 8) === UNIX_HOST && ((externalAttributes >>> 16) & S_IFMT) === S_IFLNK
    const fields = {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      originalName,
      isDirectory,
      size: isDirectory ? 0 : record.size,
      compressedSize: record.compressedSize,
      method: record.method,
      crc32: record.crc32,
      encrypted: (flags & 0x1) === 0x1,
      symlink,
      system: isSystemPath(path),
      lastModified: modified,
    }
    fields.problem = problemOf({ ...fields, size: record.size }, limits)
    fields.readable = !fields.problem
    const entry = Object.freeze(fields)
    internals.set(entry, { localOffset: record.localOffset })
    byKey.set(key, entry)
    entries.push(entry)
  }
  Object.freeze(entries)
  const files = Object.freeze(entries.filter((entry) => !entry.isDirectory))

  // Entrada pelo caminho (com '\' ou '/'); 'SA1/' só a pasta, 'SA1' o arquivo e, sem ele,
  // a pasta. null quando não existe.
  function find(rawPath) {
    let normalized
    try {
      normalized = normalizeZipPath(rawPath)
    } catch (error) {
      return null
    }
    if (normalized.isDirectory) return byKey.get(`${normalized.path}/`) || null
    return byKey.get(normalized.path) || byKey.get(`${normalized.path}/`) || null
  }

  let reserved = 0
  async function read(target) {
    const entry = typeof target === 'string' ? find(target) : target
    const info = entry ? internals.get(entry) : null
    if (!info) {
      const wanted = shortPath(typeof target === 'string' ? target : target && target.path)
      throw new ZipError(`O arquivo ${wanted} não está neste ZIP.`, { code: 'not_found', path: wanted })
    }
    if (entry.isDirectory) return new Uint8Array(0)
    if (entry.problem) throw new ZipError(problemMessage(entry, limits), { code: entry.problem, path: shortPath(entry.path) })
    if (reserved + entry.size > limits.maxTotalBytes) {
      throw new ZipError(`Os arquivos lidos deste ZIP passariam de ${formatMb(limits.maxTotalBytes)}. Tire do ZIP o que não é material (vídeos, por exemplo) ou escolha a pasta.`, { code: 'too_large', path: shortPath(entry.path) })
    }
    reserved += entry.size
    try {
      const start = info.localOffset + end.delta
      const header = await source.read(start, LOCAL_LENGTH)
      if (header.length < LOCAL_LENGTH || viewOf(header).getUint32(0, true) !== SIGNATURE.local) throw corruptEntry(entry)
      const headerView = viewOf(header)
      const dataStart = start + LOCAL_LENGTH + headerView.getUint16(26, true) + headerView.getUint16(28, true)
      if (dataStart + entry.compressedSize > source.size) throw corruptEntry(entry)
      let bytes
      if (entry.method === 0) {
        if (entry.compressedSize !== entry.size) throw corruptEntry(entry)
        bytes = await source.read(dataStart, entry.size)
        if (bytes.length !== entry.size) throw corruptEntry(entry)
      } else {
        bytes = await inflate(source, dataStart, entry)
      }
      if (crc32(bytes) !== entry.crc32) {
        throw new ZipError(`O arquivo ${shortPath(entry.path)} não confere com o ZIP (arquivo corrompido ou incompleto).`, { code: 'crc', path: shortPath(entry.path) })
      }
      return bytes
    } catch (error) {
      reserved -= entry.size
      throw error
    }
  }

  return Object.freeze({ size: source.size, entries, files, find, read })
}
