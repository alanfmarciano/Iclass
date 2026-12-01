// Importação de material de fora, parte 1 (fase 4, AG1 / G3-L1a): ler ZIP no navegador,
// escrever o .iclass-curso.zip sem compressão e o sha256 de reserva (sem crypto.subtle).
// Os ZIPs de teste são feitos aqui byte a byte (rawZip, com o zlib do Node), vêm de
// programas de verdade (Info-ZIP e Python, em base64) ou saem do zipWriter; o que o
// zipWriter escreve é conferido pelo leitor de ZIP do servidor (backend/utils/zipInspect.js,
// só com módulos do Node) e pelo CRC-32 do zlib.
// Este arquivo roda só com o node_modules de web/ (o job 'interface' do CI faz npm ci só
// ali) e não carrega backend/database.js (que abriria data/database.db da pasta do
// programa): a conferência do pacote pelo readCoursePackage do servidor, com os mesmos
// casos dos dois lados, fica em test/backend/pacote-navegador.test.js.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import nodeCrypto from 'node:crypto'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { ZIP_READ_LIMITS, ZipError, canReadCompressedZip, isSystemPath, normalizeZipPath, openZip, problemMessage } from './zipReader'
import { BLOCKED_UPLOAD_EXTENSIONS, PACKAGE_UPLOAD_EXTENSIONS, buildCoursePackageZip, buildZip, buildZipBlob, checkWritePath, crc32, extensionOf, signatureMatches } from './zipWriter'
import { bytesOf, createSha256, hasSubtleDigest, sha256Hex, sha256HexSync } from './sha256'

const require = createRequire(import.meta.url)
const here = nodePath.dirname(fileURLToPath(import.meta.url))
const zipInspect = require('../../../../../backend/utils/zipInspect.js')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const text = (bytes) => new TextDecoder().decode(bytes)
const nodeSha = (data) => nodeCrypto.createHash('sha256').update(data).digest('hex')

// Data e hora do MS-DOS (para conferir lastModified).
function dosStamp(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

// ZIP montado byte a byte. Cada item: { name (texto em UTF-8 ou bytes), data, method (0 ou
// 8; outro número grava os dados como estão), compressed (dados gravados), size e crc
// (declarados), flags, descriptor (descritor de dados depois dos dados), extra (do índice),
// localExtra, madeBy, external, stamp }. Opções: prefix (bytes antes do ZIP, sem contar nos
// deslocamentos, como num autoextraível), comment, zip64 (índice e tamanhos em ZIP64) e
// end (campos do registro do fim: count, disk, directoryDisk).
function rawZip(items, { prefix = null, comment = Buffer.alloc(0), zip64 = false, end = {} } = {}) {
  const parts = prefix ? [Buffer.from(prefix)] : []
  const central = []
  let offset = 0
  for (const item of items) {
    const name = typeof item.name === 'string' ? Buffer.from(item.name, 'utf8') : Buffer.from(item.name)
    const data = Buffer.from(item.data ?? '')
    const method = item.method ?? 0
    const compressed = item.compressed ? Buffer.from(item.compressed) : method === 8 ? zlib.deflateRawSync(data) : data
    const crc = item.crc ?? zlib.crc32(data)
    const size = item.size ?? data.length
    const flags = (item.flags ?? 0) | (item.descriptor ? 0x8 : 0)
    const stamp = item.stamp ?? { time: 0, date: (46 << 9) | (11 << 5) | 30 }
    const localExtra = Buffer.from(item.localExtra ?? [])
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(stamp.time, 10)
    local.writeUInt16LE(stamp.date, 12)
    local.writeUInt32LE(item.descriptor ? 0 : crc, 14)
    local.writeUInt32LE(item.descriptor ? 0 : compressed.length, 18)
    local.writeUInt32LE(item.descriptor ? 0 : size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(localExtra.length, 28)
    parts.push(local, name, localExtra, compressed)
    let length = 30 + name.length + localExtra.length + compressed.length
    if (item.descriptor) {
      const descriptor = Buffer.alloc(16)
      descriptor.writeUInt32LE(0x08074b50, 0)
      descriptor.writeUInt32LE(crc, 4)
      descriptor.writeUInt32LE(compressed.length, 8)
      descriptor.writeUInt32LE(size, 12)
      parts.push(descriptor)
      length += 16
    }
    central.push({ name, flags, method, crc, compressedSize: compressed.length, size, offset, stamp, extra: Buffer.from(item.extra ?? []), madeBy: item.madeBy ?? 20, external: item.external ?? 0 })
    offset += length
  }
  const directoryStart = offset
  for (const entry of central) {
    let extra = entry.extra
    if (zip64) {
      const field = Buffer.alloc(28)
      field.writeUInt16LE(0x0001, 0)
      field.writeUInt16LE(24, 2)
      field.writeBigUInt64LE(BigInt(entry.size), 4)
      field.writeBigUInt64LE(BigInt(entry.compressedSize), 12)
      field.writeBigUInt64LE(BigInt(entry.offset), 20)
      extra = Buffer.concat([extra, field])
    }
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(entry.madeBy, 4)
    record.writeUInt16LE(zip64 ? 45 : 20, 6)
    record.writeUInt16LE(entry.flags, 8)
    record.writeUInt16LE(entry.method, 10)
    record.writeUInt16LE(entry.stamp.time, 12)
    record.writeUInt16LE(entry.stamp.date, 14)
    record.writeUInt32LE(entry.crc, 16)
    record.writeUInt32LE(zip64 ? 0xffffffff : entry.compressedSize, 20)
    record.writeUInt32LE(zip64 ? 0xffffffff : entry.size, 24)
    record.writeUInt16LE(entry.name.length, 28)
    record.writeUInt16LE(extra.length, 30)
    record.writeUInt32LE(entry.external >>> 0, 38)
    record.writeUInt32LE(zip64 ? 0xffffffff : entry.offset, 42)
    parts.push(record, entry.name, extra)
    offset += 46 + entry.name.length + extra.length
  }
  const directorySize = offset - directoryStart
  if (zip64) {
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(44n, 4)
    record.writeUInt16LE(45, 12)
    record.writeUInt16LE(45, 14)
    record.writeBigUInt64LE(BigInt(central.length), 24)
    record.writeBigUInt64LE(BigInt(central.length), 32)
    record.writeBigUInt64LE(BigInt(directorySize), 40)
    record.writeBigUInt64LE(BigInt(directoryStart), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(offset), 8)
    locator.writeUInt32LE(1, 16)
    parts.push(record, locator)
  }
  const record = Buffer.alloc(22)
  record.writeUInt32LE(0x06054b50, 0)
  record.writeUInt16LE(end.disk ?? 0, 4)
  record.writeUInt16LE(end.directoryDisk ?? 0, 6)
  record.writeUInt16LE(zip64 ? 0xffff : end.count ?? central.length, 8)
  record.writeUInt16LE(zip64 ? 0xffff : end.count ?? central.length, 10)
  record.writeUInt32LE(zip64 ? 0xffffffff : directorySize, 12)
  record.writeUInt32LE(zip64 ? 0xffffffff : directoryStart, 16)
  record.writeUInt16LE(comment.length, 20)
  parts.push(record, comment)
  return new Uint8Array(Buffer.concat(parts))
}

// ZIP do Info-ZIP 3.0 no Linux, gravado num tubo ("zip -r - . | cat"): deflate com
// descritor de dados, pastas e nomes em UTF-8 sem o sinal do ZIP (SA1_Introdução).
const INFOZIP_STREAM = [
  'UEsDBAoAAAAAAKGafl0AAAAAAAAAAAAAAAAEAAAAU0EyL1BLAwQUAAgACAChmn5dAAAAAAAAAAAYAAAAEQAAAFNBMi9hcG9zdGls',
  'YS5odG1ss8kwtAt2NLLRB9I2BXb+OYcX2ugX2HEBAFBLBwgaWkAbGQAAABgAAABQSwMECgAAAAAAoZp+XQAAAAAAAAAAAAAAABEA',
  'AABTQTFfSW50cm9kdcOnw6NvL1BLAwQUAAgACAChmn5dAAAAAAAAAACZAQAAHAAAAFNBMV9JbnRyb2R1w6fDo28vYXBvc3RpbGEu',
  'bWRTVnAsyC8uycxJVEhJVAh2NOTiCkmtKMlXSM7PVUg8vPzw4nyFVIW00jwwU0+hKLUgtSQzJX+UQVsGFwBQSwcIvBb8SjwAAACZ',
  'AQAAUEsDBAoAAAAAAKGafl0AAAAAAAAAAAAAAAAZAAAAU0ExX0ludHJvZHXDp8Ojby9pbWFnZW5zL1BLAwQUAAgACAChmn5dAAAA',
  'AAAAAAAPAAAAJQAAAFNBMV9JbnRyb2R1w6fDo28vaW1hZ2Vucy9maWd1cmEgMS5wbmfrDPBz5+WS4kpLzE4tyEsHAFBLBwjs26gK',
  'EQAAAA8AAABQSwECHgMKAAAAAAChmn5dAAAAAAAAAAAAAAAABAAAAAAAAAAAABAA7UEAAAAAU0EyL1BLAQIeAxQACAAIAKGafl0a',
  'WkAbGQAAABgAAAARAAAAAAAAAAEAAACkgSIAAABTQTIvYXBvc3RpbGEuaHRtbFBLAQIeAwoAAAAAAKGafl0AAAAAAAAAAAAAAAAR',
  'AAAAAAAAAAAAEADtQXoAAABTQTFfSW50cm9kdcOnw6NvL1BLAQIeAxQACAAIAKGafl28FvxKPAAAAJkBAAAcAAAAAAAAAAEAAACk',
  'gakAAABTQTFfSW50cm9kdcOnw6NvL2Fwb3N0aWxhLm1kUEsBAh4DCgAAAAAAoZp+XQAAAAAAAAAAAAAAABkAAAAAAAAAAAAQAO1B',
  'LwEAAFNBMV9JbnRyb2R1w6fDo28vaW1hZ2Vucy9QSwECHgMUAAgACAChmn5d7NuoChEAAAAPAAAAJQAAAAAAAAABAAAApIFmAQAA',
  'U0ExX0ludHJvZHXDp8Ojby9pbWFnZW5zL2ZpZ3VyYSAxLnBuZ1BLBQYAAAAABgAGAJQBAADKAQAAAAA=',
].join('')

// ZIP do zipfile do Python com force_zip64: campo ZIP64 e descritor no cabeçalho local,
// nome com acento e o sinal de UTF-8.
const PYTHON_ZIP64 = [
  'UEsDBC0AAAgIAAAAIQBRlUXR//////////8TABQAY29udGXDumRvL2HDp8Ojby5tZAEAEABKAQAAAAAAABIAAAAAAAAA8885vFAh',
  'yjPAzETBf5RJCRMAUEsDBBQAAAAIAKaafl2b+4psDwAAAA0AAAAIAAAAbGVpYS50eHQrSa0oyVcozswtyEktBgBQSwECLQMtAAAI',
  'CAAAACEAUZVF0RIAAABKAQAAEwAAAAAAAAAAAAAAgAEAAAAAY29udGXDumRvL2HDp8Ojby5tZFBLAQIUAxQAAAAIAKaafl2b+4ps',
  'DwAAAA0AAAAIAAAAAAAAAAAAAACAAVcAAABsZWlhLnR4dFBLBQYAAAAAAgACAHcAAACMAAAAAAA=',
].join('')

const fromBase64 = (value) => new Uint8Array(Buffer.from(value, 'base64'))

// Lê um Blob ou File do jsdom (sem arrayBuffer) pelo FileReader.
function blobBytes(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

async function expectZipError(promise, code) {
  let caught = null
  try {
    await promise
  } catch (error) {
    caught = error
  }
  expect(caught, `esperava ZipError ${code}`).toBeInstanceOf(ZipError)
  expect(caught.code).toBe(code)
  return caught
}

describe('[UC-PACOTE-005] zipReader: ZIP do material lido no navegador', () => {
  it('lê o ZIP do Info-ZIP (deflate com descritor de dados, pastas e nomes UTF-8 sem o sinal)', async () => {
    const zip = await openZip(fromBase64(INFOZIP_STREAM))
    expect(zip.entries.map((entry) => `${entry.path}${entry.isDirectory ? '/' : ''}`)).toEqual([
      'SA2/', 'SA2/apostila.html', 'SA1_Introdução/', 'SA1_Introdução/apostila.md', 'SA1_Introdução/imagens/', 'SA1_Introdução/imagens/figura 1.png',
    ])
    expect(zip.files.map((entry) => entry.name)).toEqual(['apostila.html', 'apostila.md', 'figura 1.png'])
    const apostila = zip.find('SA1_Introdução/apostila.md')
    expect(apostila).toMatchObject({ method: 8, size: 409, readable: true, problem: null, system: false, symlink: false, encrypted: false })
    expect(text(await zip.read(apostila))).toMatch(/^# Apostila da SA1\n\nTexto com ação e função\. (repetido ){40}\n$/)
    expect(text(await zip.read('SA2\\apostila.html'))).toBe('<h1>SA2</h1><p>Olá</p>\n')
    expect([...await zip.read('SA1_Introdução/imagens/figura 1.png')]).toEqual([...Buffer.from('\x89PNG\r\n\x1a\nfakepng', 'latin1')])
    expect(await zip.read(zip.find('SA2/'))).toHaveLength(0)
    expect(zip.find('SA2')).toBe(zip.entries[0])
    expect(zip.find('nao-existe.md')).toBeNull()
    expect(zip.find('../fora')).toBeNull()
  })

  it('lê o ZIP64 do Python (campo ZIP64 no cabeçalho local) com o nome em UTF-8', async () => {
    const zip = await openZip(fromBase64(PYTHON_ZIP64))
    expect(zip.files.map((entry) => entry.path)).toEqual(['conteúdo/ação.md', 'leia.txt'])
    expect(text(await zip.read('conteúdo/ação.md'))).toBe('Olá ZIP64 '.repeat(30))
    expect(text(await zip.read('leia.txt'))).toBe('texto simples')
  })

  it('aceita File do jsdom (sem arrayBuffer), Blob com arrayBuffer, ArrayBuffer e visão com deslocamento', async () => {
    const bytes = rawZip([{ name: 'SA1/apostila.md', data: '# Olá', method: 8 }, { name: 'leia.txt', data: 'sem compressão' }])
    const file = new File([bytes], 'uc.zip', { type: 'application/zip' })
    expect(typeof file.arrayBuffer).not.toBe('function')
    const viaFile = await openZip(file)
    expect(text(await viaFile.read('SA1/apostila.md'))).toBe('# Olá')

    let slices = 0
    const browserBlob = {
      size: bytes.length,
      slice(start, end) {
        slices += 1
        return { arrayBuffer: async () => bytes.slice(start, end).buffer }
      },
    }
    const viaBlob = await openZip(browserBlob)
    expect(text(await viaBlob.read('leia.txt'))).toBe('sem compressão')
    expect(slices).toBeGreaterThanOrEqual(4) // fim, índice, cabeçalho local e dados: nunca o ZIP inteiro

    const viaBuffer = await openZip(bytes.slice().buffer)
    expect(viaBuffer.files).toHaveLength(2)
    const padded = new Uint8Array(bytes.length + 10)
    padded.set(bytes, 5)
    const viaView = await openZip(padded.subarray(5, 5 + bytes.length))
    expect(text(await viaView.read('leia.txt'))).toBe('sem compressão')
  })

  it('arquivo que some do disco depois de escolhido vira "escolha de novo", não erro técnico', async () => {
    const failing = { size: 100, slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException('mudou', 'NotReadableError')) }) }
    const error = await expectZipError(openZip(failing), 'unreadable')
    expect(error.message).toBe('Não foi possível ler o arquivo escolhido. Escolha o arquivo de novo.')
  })

  it('nomes do Windows (CP850 e barra invertida), do campo Unicode do Info-ZIP e do macOS (NFD) saem certos', async () => {
    const cp850 = Buffer.concat([Buffer.from('SA1_Introdu'), Buffer.from([0x87, 0xc6]), Buffer.from('o\\Avalia'), Buffer.from([0x87, 0xc6]), Buffer.from('o.md')])
    const rawName = Buffer.from([0x53, 0x41, 0x32, 0x5f, 0x46, 0x75, 0x6e, 0x87, 0x83, 0x6f, 0x2e, 0x6d, 0x64]) // 'SA2_Fun' + 2 bytes + 'o.md'
    const unicodeName = Buffer.from('SA2_Função.md', 'utf8')
    const field = (crc) => {
      const out = Buffer.alloc(9 + unicodeName.length)
      out.writeUInt16LE(0x7075, 0)
      out.writeUInt16LE(5 + unicodeName.length, 2)
      out[4] = 1
      out.writeUInt32LE(crc, 5)
      unicodeName.copy(out, 9)
      return out
    }
    const zip = await openZip(rawZip([
      { name: cp850, data: 'windows' },
      { name: rawName, data: 'info-zip', extra: field(zlib.crc32(rawName)) },
      { name: Buffer.from('outro.md'), data: 'crc errado', extra: field(123) },
      { name: 'Introduc\u0327a\u0303o.md', data: 'mac', flags: 0x800 },
      { name: '__MACOSX/SA1/._apostila.md', data: 'lixo do mac' },
      { name: 'SA1/.DS_Store', data: 'x' },
      { name: 'SA1/Thumbs.db', data: 'x' },
      { name: './SA3//apostila.md', data: 'caminho com ./ e //' },
    ]))
    expect(zip.files.map((entry) => entry.path)).toEqual([
      'SA1_Introdução/Avaliação.md', 'SA2_Função.md', 'outro.md', 'Introdução.md', '__MACOSX/SA1/._apostila.md', 'SA1/.DS_Store', 'SA1/Thumbs.db', 'SA3/apostila.md',
    ])
    expect(zip.files[0].originalName).toBe('SA1_Introdução\\Avaliação.md')
    expect(text(await zip.read('SA1_Introdução/Avaliação.md'))).toBe('windows')
    expect(text(await zip.read('Introdução.md'))).toBe('mac')
    expect(zip.files.map((entry) => entry.system)).toEqual([false, false, false, false, true, true, true, false])
    expect(isSystemPath('SA1/desktop.ini')).toBe(true)
    expect(isSystemPath('SA1/apostila.md')).toBe(false)
  })

  it('recusa o ZIP inteiro quando um caminho sai da pasta (..), é absoluto ou tem letra de unidade', async () => {
    const unsafe = [
      'SA1/../../etc/passwd', '../fora.md', '..\\fora.md', 'SA1\\..\\..\\fora.md', '/etc/passwd', '\\\\servidor\\pasta\\x.md',
      'C:\\Windows\\x.md', 'c:/x.md', 'SA1/.. /x.md', 'SA1/.../x.md', 'SA1/a\u0000b.md', 'SA1/linha\nnova.md',
    ]
    for (const name of unsafe) {
      const bytes = rawZip([{ name: 'SA1/apostila.md', data: 'ok' }, { name, data: 'ataque' }])
      const error = await expectZipError(openZip(bytes), 'unsafe_path')
      expect(error.message).toMatch(/^O ZIP tem um caminho inseguro \(.+\)\. Por segurança, o IClass não abre este ZIP\.$/)
      expect(error.message).not.toMatch(/[\u0000-\u001f]/) // nome com quebra de linha ou NUL não vai para a tela
    }
    expect(() => normalizeZipPath('SA1/../x')).toThrow(ZipError)
    expect(normalizeZipPath('SA1\\imagens\\')).toEqual({ path: 'SA1/imagens', isDirectory: true })
    expect(normalizeZipPath('./')).toEqual({ path: '', isDirectory: true })
  })

  it('recusa entradas demais (20.000) antes de ler o índice, e o limite exato passa', async () => {
    expect(ZIP_READ_LIMITS.maxEntries).toBe(20000)
    expect(ZIP_READ_LIMITS.maxEntryBytes).toBe(200 * 1024 * 1024) // PACKAGE_LIMITS.maxEntryBytes (test/backend/pacote-navegador.test.js)
    const claimsMore = rawZip([{ name: 'a.md', data: 'a' }], { end: { count: 20001 } })
    const error = await expectZipError(openZip(claimsMore), 'too_many_entries')
    expect(error.message).toBe('O ZIP tem arquivos demais (20.001; o limite é 20.000).')
    // O número vem do registro do fim: nada do índice é lido nem montado antes da recusa.
    await expectZipError(openZip(rawZip([{ name: 'a.md', data: 'a' }], { end: { count: 60000 } })), 'too_many_entries')

    const four = rawZip(['a', 'b', 'c', 'd'].map((name) => ({ name: `${name}.md`, data: name })))
    await expectZipError(openZip(four, { maxEntries: 3 }), 'too_many_entries')
    expect((await openZip(four, { maxEntries: 4 })).files).toHaveLength(4)
  })

  it('contador no máximo (0xFFFF) sem registro ZIP64 cai no limite de entradas, não em "não é um ZIP"', async () => {
    // Programa que grava 65.535 entradas (ou mais, sem saber contar) sem ZIP64: o resto do
    // registro do fim é válido, então a mensagem certa é a de arquivos demais.
    const saturated = rawZip([{ name: 'a.md', data: 'a' }, { name: 'b.md', data: 'b' }], { end: { count: 0xffff } })
    const error = await expectZipError(openZip(saturated), 'too_many_entries')
    expect(error.message).toBe('O ZIP tem arquivos demais (65.535; o limite é 20.000).')
    // Com tamanho ou posição do índice no máximo e sem o registro ZIP64, não dá para achar o
    // índice: continua "não é um ZIP".
    const lost = rawZip([{ name: 'a.md', data: 'a' }]).slice()
    new DataView(lost.buffer).setUint32(lost.length - 22 + 12, 0xffffffff, true)
    await expectZipError(openZip(lost), 'not_zip')
  })

  it('textos para a tela usam termos genéricos: nada do perfil de uma escola (UC, SENAI, FICHA_UC)', () => {
    // O IClass é para qualquer escola (decisões do coordenador, 30/11): o ZipError leva o
    // texto pronto para a tela, e o nome do perfil só aparece no próprio perfil.
    for (const file of ['zipReader.js', 'zipWriter.js', 'sha256.js']) {
      const source = nodeFs.readFileSync(nodePath.join(here, file), 'utf8')
      expect(source, file).not.toMatch(/\bUC\b|SENAI|FICHA_UC|Learn4us/i)
    }
  })

  it('recusa caminho repetido e índice corrompido', async () => {
    await expectZipError(openZip(rawZip([{ name: 'SA1/a.md', data: '1' }, { name: 'SA1\\a.md', data: '2' }])), 'duplicate_path')
    const bytes = rawZip([{ name: 'a.md', data: 'a' }, { name: 'b.md', data: 'b' }])
    const broken = bytes.slice()
    const second = Buffer.from(broken).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), Buffer.from(broken).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 1)
    broken[second] = 0 // a segunda entrada do índice perde a assinatura
    await expectZipError(openZip(broken), 'corrupt')
  })

  it('não é ZIP: texto, PDF, vazio, ZIP dividido e entrada de tipo errado', async () => {
    for (const input of [new Uint8Array(0), Buffer.from('%PDF-1.4 qualquer coisa que não é zip, com bastante texto'), Buffer.from('PK\x03\x04 texto que começa com PK e não é ZIP de verdade'), nodeCrypto.randomBytes(300)]) {
      const error = await expectZipError(openZip(new Uint8Array(input)), 'not_zip')
      expect(error.message).toBe('Este arquivo não é um ZIP que o IClass consiga ler. Escolha o .zip da pasta do material ou a própria pasta.')
    }
    await expectZipError(openZip(42), 'not_zip')
    await expectZipError(openZip(rawZip([{ name: 'a.md', data: 'a' }], { end: { disk: 1, directoryDisk: 1 } })), 'split')
  })

  it('lê ZIP com bytes antes (autoextraível), comentário com assinatura falsa, ZIP64 no índice e ZIP vazio', async () => {
    const items = [{ name: 'SA1/apostila.md', data: '# SA1\n'.repeat(50), method: 8 }, { name: 'SA1/anexo.csv', data: 'a;b\n1;2\n' }]
    const sfx = await openZip(rawZip(items, { prefix: Buffer.alloc(1000, 0x4d) }))
    expect(text(await sfx.read('SA1/anexo.csv'))).toBe('a;b\n1;2\n')
    expect(text(await sfx.read('SA1/apostila.md'))).toBe('# SA1\n'.repeat(50))

    const fake = Buffer.alloc(22)
    fake.writeUInt32LE(0x06054b50, 0)
    const comment = Buffer.concat([Buffer.from('comentário '), fake, Buffer.from(' fim')])
    const commented = await openZip(rawZip(items, { comment }))
    expect(commented.files.map((entry) => entry.path)).toEqual(['SA1/apostila.md', 'SA1/anexo.csv'])

    const zip64 = await openZip(rawZip(items, { zip64: true }))
    expect(zip64.files.map((entry) => [entry.path, entry.size])).toEqual([['SA1/apostila.md', 300], ['SA1/anexo.csv', 8]])
    expect(text(await zip64.read('SA1/apostila.md'))).toBe('# SA1\n'.repeat(50))

    const empty = await openZip(rawZip([]))
    expect(empty.entries).toEqual([])
  })

  it('arquivo comprimido grande (vários pedaços de 1 MB) lido pelo File, com a data do arquivo', async () => {
    const big = nodeCrypto.randomBytes(3 * 1024 * 1024 + 123)
    const when = new Date(2026, 10, 30, 10, 20, 30)
    const bytes = rawZip([{ name: 'SA1/simulador.bin', data: big, method: 8, stamp: dosStamp(when) }])
    const zip = await openZip(new File([bytes], 'uc.zip'))
    expect(zip.files[0].lastModified).toEqual(when)
    const read = await zip.read(zip.files[0])
    expect(read.length).toBe(big.length)
    expect(nodeSha(read)).toBe(nodeSha(big))
  })

  it('bomba de descompressão: deflate maior que o declarado para, e arquivo grande demais fica de fora', async () => {
    const bomb = rawZip([{ name: 'bomba.txt', data: Buffer.alloc(200000), method: 8, size: 10 }])
    const zip = await openZip(bomb)
    const error = await expectZipError(zip.read('bomba.txt'), 'corrupt')
    expect(error.message).toBe('O arquivo bomba.txt está corrompido no ZIP.')

    const declaredBig = rawZip([{ name: 'video.mp4', data: 'x', size: 300 * 1024 * 1024 }, { name: 'a.md', data: 'a' }])
    const listing = await openZip(declaredBig)
    expect(listing.find('video.mp4')).toMatchObject({ problem: 'too_large', readable: false })
    expect(problemMessage(listing.find('video.mp4'))).toBe('O arquivo video.mp4 é grande demais (300 MB; o limite é 200 MB).')
    await expectZipError(listing.read('video.mp4'), 'too_large')
    expect(text(await listing.read('a.md'))).toBe('a')

    const budget = await openZip(rawZip([{ name: 'a.txt', data: '123456' }, { name: 'b.txt', data: 'abcdef' }]), { maxTotalBytes: 10 })
    expect(text(await budget.read('a.txt'))).toBe('123456')
    await expectZipError(budget.read('b.txt'), 'too_large')
  })

  it('confere o CRC e recusa deflate cortado ou estragado', async () => {
    const zip = await openZip(rawZip([
      { name: 'crc.md', data: 'conteúdo', crc: 12345 },
      { name: 'cortado.md', data: 'texto '.repeat(500), method: 8, compressed: zlib.deflateRawSync(Buffer.from('texto '.repeat(500))).subarray(0, 20) },
      { name: 'lixo.md', data: 'qualquer', method: 8, compressed: Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff]) },
    ]))
    const error = await expectZipError(zip.read('crc.md'), 'crc')
    expect(error.message).toBe('O arquivo crc.md não confere com o ZIP (arquivo corrompido ou incompleto).')
    await expectZipError(zip.read('cortado.md'), 'corrupt')
    await expectZipError(zip.read('lixo.md'), 'corrupt')
  })

  it('cifrado, compressão desconhecida e link simbólico ficam na lista com o motivo, sem derrubar o resto', async () => {
    const zip = await openZip(rawZip([
      { name: 'senha.md', data: 'x', flags: 0x1 },
      { name: 'bzip2.md', data: 'x', method: 12 },
      { name: 'atalho', data: '/etc/passwd', madeBy: 0x031e, external: (0o120777 << 16) >>> 0 },
      { name: 'ok.md', data: 'lido' },
    ]))
    expect(zip.files.map((entry) => [entry.path, entry.problem, entry.readable])).toEqual([
      ['senha.md', 'encrypted', false], ['bzip2.md', 'method', false], ['atalho', 'symlink', false], ['ok.md', null, true],
    ])
    await expectZipError(zip.read('senha.md'), 'encrypted')
    await expectZipError(zip.read('bzip2.md'), 'method')
    await expectZipError(zip.read('atalho'), 'symlink')
    expect(problemMessage(zip.find('senha.md'))).toMatch(/protegido por senha/)
    expect(problemMessage(zip.find('bzip2.md'))).toMatch(/Enviar para > Pasta compactada/)
    expect(text(await zip.read('ok.md'))).toBe('lido')
    await expectZipError(zip.read('nao/existe.md'), 'not_found')
  })

  it('sem DecompressionStream lê só o que não está comprimido; sem deflate-raw usa o gzip', async () => {
    const bytes = rawZip([{ name: 'comprimido.md', data: 'ação '.repeat(100), method: 8 }, { name: 'guardado.md', data: 'sem compressão' }])
    expect(canReadCompressedZip()).toBe(true)

    vi.stubGlobal('DecompressionStream', undefined)
    expect(canReadCompressedZip()).toBe(false)
    const without = await openZip(bytes)
    expect(text(await without.read('guardado.md'))).toBe('sem compressão')
    const error = await expectZipError(without.read('comprimido.md'), 'no_deflate')
    expect(error.message).toBe('Este navegador não descompacta ZIP. Escolha a pasta do material (descompactada) ou atualize o navegador.')
    vi.unstubAllGlobals()

    const Real = globalThis.DecompressionStream
    const formats = []
    class OnlyGzip {
      constructor(format) {
        if (format === 'deflate-raw') throw new TypeError(`Unsupported compression format: '${format}'`)
        formats.push(format)
        return new Real(format)
      }
    }
    vi.stubGlobal('DecompressionStream', OnlyGzip)
    expect(canReadCompressedZip()).toBe(true)
    const viaGzip = await openZip(bytes)
    expect(text(await viaGzip.read('comprimido.md'))).toBe('ação '.repeat(100))
    expect(formats).toContain('gzip')
    const broken = await openZip(rawZip([{ name: 'crc.md', data: 'ação', method: 8, crc: 1 }]))
    await expectZipError(broken.read('crc.md'), 'corrupt') // o gzip confere o CRC no fim
  })
})

describe('[UC-PACOTE-005] zipWriter: .iclass-curso.zip sem compressão com CRC-32', () => {
  it('crc32 bate com o do zlib, inteiro e em partes', () => {
    expect(crc32('')).toBe(0)
    expect(crc32('123456789')).toBe(0xcbf43926)
    for (const length of [1, 7, 64, 1000, 65537]) {
      const data = nodeCrypto.randomBytes(length)
      expect(crc32(data)).toBe(zlib.crc32(data))
      const cut = Math.floor(length / 3)
      expect(crc32(data.subarray(cut), crc32(data.subarray(0, cut)))).toBe(zlib.crc32(data))
    }
  })

  it('o ZIP escrito é lido pelo próprio leitor e pelo leitor de ZIP do servidor, com o CRC conferido', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), nodeCrypto.randomBytes(500)])
    const files = [
      { path: 'conteudo/Apostila_SA1.md', data: '# Introdução\n\nTexto com ação.\n' },
      { path: 'midia/imagens/uc/Figura-ação.png', data: png },
      { path: 'midia/uploads/vazio.txt', data: new Uint8Array(0) },
      { path: 'manifest.json', data: new TextEncoder().encode('{"formato":"x"}').buffer },
    ]
    const bytes = buildZip(files, { date: new Date(2026, 10, 30, 12, 34, 56) })

    const own = await openZip(bytes)
    expect(own.files.map((entry) => [entry.path, entry.method, entry.size])).toEqual([
      ['conteudo/Apostila_SA1.md', 0, Buffer.byteLength(files[0].data)], ['midia/imagens/uc/Figura-ação.png', 0, 508], ['midia/uploads/vazio.txt', 0, 0], ['manifest.json', 0, 15],
    ])
    expect(own.files[0].lastModified).toEqual(new Date(2026, 10, 30, 12, 34, 56))
    expect(text(await own.read('conteudo/Apostila_SA1.md'))).toBe('# Introdução\n\nTexto com ação.\n')
    expect(nodeSha(await own.read('midia/imagens/uc/Figura-ação.png'))).toBe(nodeSha(png))

    // O leitor do servidor acha cada entrada pelo índice e pelo cabeçalho local, e os dados
    // que ele lê batem com o CRC-32 gravado (conta do zlib, não a do zipWriter).
    const source = zipInspect.bufferSource(Buffer.from(bytes))
    const directory = await zipInspect.readZipDirectory(source)
    expect(directory.delta).toBe(0)
    expect(directory.entries.map((entry) => entry.name)).toEqual(files.map((file) => file.path))
    for (const [index, entry] of directory.entries.entries()) {
      expect(entry).toMatchObject({ method: 0, encrypted: false, isDirectory: false })
      expect(zipInspect.isSymlinkEntry(entry)).toBe(false)
      const expected = Buffer.from(bytesOf(files[index].data))
      expect(entry.crc32).toBe(zlib.crc32(expected))
      const read = await zipInspect.readZipEntryBuffer(source, directory, entry, entry.size + 1)
      expect(nodeSha(read)).toBe(nodeSha(expected))
      expect(zlib.crc32(read)).toBe(entry.crc32)
    }

    // Só o nome com acento leva o sinal de UTF-8 (bit 11).
    const flagsOf = (name) => {
      const at = Buffer.from(bytes).indexOf(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02])]), 0)
      const entries = directory.entries.map((entry) => entry.name)
      const view = new DataView(bytes.buffer)
      let cursor = at
      for (const entryName of entries) {
        if (entryName === name) return view.getUint16(cursor + 8, true)
        cursor += 46 + view.getUint16(cursor + 28, true) + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true)
      }
      return null
    }
    expect(flagsOf('midia/imagens/uc/Figura-ação.png')).toBe(0x0800)
    expect(flagsOf('conteudo/Apostila_SA1.md')).toBe(0)

    // O CRC gravado vale: com um byte trocado nos dados, o CRC do que o servidor lê deixa
    // de bater e o leitor daqui recusa.
    const tampered = bytes.slice()
    const dataAt = Buffer.from(tampered).indexOf(Buffer.from('Texto com'))
    tampered[dataAt] = 0x74
    const tamperedSource = zipInspect.bufferSource(Buffer.from(tampered))
    const tamperedDirectory = await zipInspect.readZipDirectory(tamperedSource)
    const tamperedEntry = tamperedDirectory.entries[0]
    expect(zlib.crc32(await zipInspect.readZipEntryBuffer(tamperedSource, tamperedDirectory, tamperedEntry, tamperedEntry.size + 1))).not.toBe(tamperedEntry.crc32)
    await expectZipError((await openZip(tampered)).read('conteudo/Apostila_SA1.md'), 'crc')
  })

  it('mesma entrada e mesma data dão os mesmos bytes; data antes de 1980 vira 1/1/1980; o Blob tem os mesmos bytes', async () => {
    const files = [{ path: 'a.md', data: 'a' }, { path: 'b/c.md', data: 'c', date: new Date(1970, 0, 1) }]
    const date = new Date(2026, 10, 30, 8, 0, 0)
    const first = buildZip(files, { date })
    expect(buildZip(files, { date })).toEqual(first)
    const zip = await openZip(first)
    expect(zip.find('a.md').lastModified).toEqual(date)
    expect(zip.find('b/c.md').lastModified).toEqual(new Date(1980, 0, 1, 0, 0, 0))
    const blob = buildZipBlob(files, { date })
    expect(blob.type).toBe('application/zip')
    expect(await blobBytes(blob)).toEqual(first)
  })

  it('recusa caminho que o servidor recusaria, nome repetido (nem por maiúsculas) e passar dos limites', () => {
    for (const path of ['', '/abs.md', 'a\\b.md', 'C:/x.md', 'c:x.md', 'a/../b.md', '../a.md', 'a/./b.md', './a.md', 'a//b.md', 'pasta/', 'a\u0000b.md', 'a\nb.md', 42, null]) {
      let caught = null
      try { buildZip([{ path, data: 'x' }]) } catch (error) { caught = error }
      expect(caught, String(path)).toBeInstanceOf(ZipError)
      expect(caught.code).toBe('unsafe_path')
    }
    expect(checkWritePath('midia/imagens/uc/Figura-ação.png')).toBe('midia/imagens/uc/Figura-ação.png')
    expect(() => buildZip([{ path: 'SA1/A.md', data: '1' }, { path: 'sa1/a.md', data: '2' }])).toThrow(expect.objectContaining({ code: 'duplicate_path' }))
    expect(() => buildZip([{ path: 'a', data: '' }, { path: 'b', data: '' }, { path: 'c', data: '' }], { maxEntries: 2 })).toThrow(expect.objectContaining({ code: 'too_many_entries', message: 'O pacote teria 3 arquivos; o limite é 2.' }))
    expect(() => buildZip([{ path: 'a', data: 'x'.repeat(200) }], { maxBytes: 100 })).toThrow(expect.objectContaining({ code: 'too_large' }))
    expect(() => buildZip([{ path: 'a', data: 12 }])).toThrow(TypeError)
  })

  it('monta o .iclass-curso.zip v1 com manifest.arquivos (tipo, chave, bytes, sha256) e os mesmos bytes com e sem crypto.subtle', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% plano da SA1\n%%EOF\n')
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagem')])
    const input = {
      manifest: { formato: 'outro', versao: 9, curso: { name: 'Redes de Computadores' }, biblioteca: [] },
      files: [
        { caminho: 'conteudo/Apostila_SA1.md', data: '# Situação de aprendizagem 1\n\n![figura](/imagens/uc/Figura-ação.png)\n' },
        { caminho: 'midia/uploads/plano_sa1.pdf', data: pdf },
        { caminho: 'midia/imagens/uc/Figura-ação.png', data: png },
      ],
    }
    const accept = async () => {
      const { blob, manifest, bytes } = await buildCoursePackageZip(input, { date: new Date(2026, 10, 30) })
      expect(blob.size).toBe(bytes)
      expect(manifest).toMatchObject({ formato: 'iclass-curso', versao: 1, curso: { name: 'Redes de Computadores' } })
      expect(manifest.arquivos).toEqual([
        { caminho: 'conteudo/Apostila_SA1.md', tipo: 'conteudo', chave: 'Apostila_SA1', bytes: Buffer.byteLength(input.files[0].data), sha256: nodeSha(input.files[0].data) },
        { caminho: 'midia/uploads/plano_sa1.pdf', tipo: 'upload', bytes: pdf.length, sha256: nodeSha(pdf) },
        { caminho: 'midia/imagens/uc/Figura-ação.png', tipo: 'imagem', bytes: png.length, sha256: nodeSha(png) },
      ])
      const zipBytes = await blobBytes(blob)
      const zip = await openZip(zipBytes)
      expect(zip.files.map((entry) => entry.path)).toEqual([...manifest.arquivos.map((item) => item.caminho), 'manifest.json'])
      expect(JSON.parse(text(await zip.read('manifest.json')))).toEqual(manifest)
      for (const item of manifest.arquivos) expect(nodeSha(await zip.read(item.caminho))).toBe(item.sha256)
      return zipBytes
    }
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    const withSubtle = await accept()
    expect(digest).toHaveBeenCalled()
    vi.restoreAllMocks()

    vi.stubGlobal('crypto', undefined) // http://<IP da sala>: sem contexto seguro
    expect(hasSubtleDigest()).toBe(false)
    expect(await accept()).toEqual(withSubtle)
  })

  it('o pacote recusa arquivo fora das pastas, nome ou tipo que o servidor recusa, conteúdo que não é do tipo do nome e passar dos limites', async () => {
    const build = (files, limits) => buildCoursePackageZip({ manifest: { curso: {} }, files }, limits ? { limits } : {})
    await expectZipError(build([{ caminho: 'outra/x.md', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'manifest.json', data: '{}' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'conteudo/', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'conteudo/Apostila ação.md', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'conteudo/Apostila.txt', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'midia/uploads/../x.pdf', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'midia/uploads/sa1/plano.pdf', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'midia/uploads/plano ação.pdf', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'midia/imagens/uc/a:b.png', data: 'x' }]), 'unsafe_path')
    await expectZipError(build([{ caminho: 'midia/uploads/a.pdf', data: '%PDF-1' }, { caminho: 'midia/uploads/A.pdf', data: '%PDF-2' }]), 'duplicate_path')
    // Tipo de arquivo (extensão) e assinatura dos primeiros bytes: as listas de
    // coursePackage.js e uploadSecurity.js. Um simulador .html de uma SA derrubaria o pacote
    // inteiro só na prévia do servidor; aqui o erro diz qual arquivo é.
    const html = await expectZipError(build([{ caminho: 'midia/uploads/simulador.html', data: '<html></html>' }]), 'file_type')
    expect(html.message).toMatch(/^O arquivo "simulador\.html" é de um tipo que o IClass não aceita no curso \(HTML\)\./)
    expect(html.path).toBe('midia/uploads/simulador.html')
    for (const caminho of ['midia/uploads/setup.exe', 'midia/uploads/LEIAME', 'midia/uploads/.txt', 'midia/uploads/figura.svg', 'midia/uploads/rede.pkt', 'midia/uploads/script.JS']) {
      await expectZipError(build([{ caminho, data: 'texto' }]), 'file_type')
    }
    expect((await expectZipError(build([{ caminho: 'midia/imagens/uc/a.bmp', data: 'BM' }]), 'file_type')).message).toBe('A imagem "a.bmp" está num formato que a apostila não mostra (BMP). Use PNG, JPG, GIF, WEBP ou SVG.')
    await expectZipError(build([{ caminho: 'midia/imagens/uc/sem-extensao', data: 'x' }]), 'file_type')
    const fakePng = await expectZipError(build([{ caminho: 'midia/uploads/foto.png', data: 'não sou PNG' }]), 'file_signature')
    expect(fakePng.message).toBe('O conteúdo do arquivo "foto.png" não é do tipo que o nome diz (PNG). O arquivo pode estar corrompido ou com a extensão trocada.')
    await expectZipError(build([{ caminho: 'midia/imagens/uc/a.jpg', data: '%PDF-1.4' }]), 'file_signature')
    await expectZipError(build([{ caminho: 'midia/imagens/uc/a.svg', data: '' }]), 'file_signature')
    await expectZipError(build([{ caminho: 'midia/uploads/dados.csv', data: new Uint8Array([0x61, 0, 0x62]) }]), 'file_signature')
    await expectZipError(build([{ caminho: 'conteudo/Apostila.md', data: new Uint8Array([0x23, 0x20, 0]) }]), 'file_signature')
    const small = { maxBytes: 1000, maxEntries: 3, maxTotalBytes: 100, maxEntryBytes: 60 }
    await expectZipError(build([{ caminho: 'midia/uploads/a.txt', data: 'x'.repeat(61) }], small), 'too_large')
    await expectZipError(build([{ caminho: 'midia/uploads/a.txt', data: 'x'.repeat(60) }, { caminho: 'midia/uploads/b.txt', data: 'x'.repeat(60) }], small), 'too_large')
    await expectZipError(build(['a', 'b', 'c'].map((name) => ({ caminho: `midia/uploads/${name}.txt`, data: name })), small), 'too_many_entries')
  })
  it('extensão como o path.extname do servidor e assinatura dos primeiros bytes de cada tipo aceito', () => {
    for (const name of ['LEIAME', '.png', 'a.', '..png', '...png', 'a..png', 'a.PNG', 'x/y.b/z', 'uc/.a.b', 'a.b.c', '..', 'uc/..', 'a. png', 'Figura-ação.JPeG']) {
      expect(extensionOf(name), name).toBe(nodePath.extname(name).toLowerCase())
    }
    expect(PACKAGE_UPLOAD_EXTENSIONS.filter((ext) => BLOCKED_UPLOAD_EXTENSIONS.includes(ext))).toEqual([])
    const ascii = (value) => new TextEncoder().encode(value)
    const ok = {
      '.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
      '.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      '.jpeg': new Uint8Array([0xff, 0xd8, 0xff, 0xdb]),
      '.gif': ascii('GIF89a...'),
      '.webp': ascii('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '),
      '.pdf': ascii('%PDF-1.7'),
      '.docx': ascii('PK\u0003\u0004'),
      '.xls': new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]),
      '.mp4': ascii('\u0000\u0000\u0000\u0018ftypmp42'),
      '.webm': new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      '.csv': ascii('a;b\n1;2\n'),
      '.svg': ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    }
    for (const [ext, data] of Object.entries(ok)) {
      expect(signatureMatches(data, ext), ext).toBe(true)
      expect(signatureMatches(ascii('\u0000qualquer coisa'), ext), `${ext} errado`).toBe(false)
    }
    expect(signatureMatches(new Uint8Array(0), '.txt')).toBe(true) // texto vazio: como no servidor
    expect(signatureMatches(ascii('texto'), '.bmp')).toBe(false)
    // Só os 32 primeiros bytes contam (o servidor lê só eles).
    expect(signatureMatches(ascii(`${'a'.repeat(32)}\u0000`), '.md')).toBe(true)
  })
})

describe('[UC-PACOTE-005] sha256: o mesmo resultado com e sem crypto.subtle', () => {
  it('bate com os vetores do padrão e com o node:crypto em todos os tamanhos em volta do bloco', () => {
    expect(sha256HexSync('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256HexSync('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256HexSync('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
    expect(sha256HexSync('a'.repeat(1000000))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
    for (let length = 0; length <= 200; length += 1) {
      const data = nodeCrypto.randomBytes(length)
      expect(sha256HexSync(data)).toBe(nodeSha(data))
    }
    expect(sha256HexSync('Situação de aprendizagem — ação')).toBe(nodeSha(Buffer.from('Situação de aprendizagem — ação', 'utf8')))
  })

  it('soma em partes de qualquer tamanho dá o mesmo que de uma vez, e respeita o trecho da visão', () => {
    const data = nodeCrypto.randomBytes(5000)
    for (const step of [1, 3, 63, 64, 65, 1000]) {
      const hasher = createSha256()
      for (let offset = 0; offset < data.length; offset += step) hasher.update(data.subarray(offset, offset + step))
      expect(hasher.digestHex()).toBe(nodeSha(data))
      expect(hasher.digestHex()).toBe(nodeSha(data)) // fechada: o mesmo resultado
      expect(() => hasher.update('x')).toThrow()
    }
    const padded = Buffer.from('xxabcxx')
    expect(sha256HexSync(padded.subarray(2, 5))).toBe(nodeSha('abc'))
    expect(sha256HexSync(new DataView(padded.buffer, padded.byteOffset + 2, 3))).toBe(nodeSha('abc'))
    expect(sha256HexSync(new Uint8Array([97, 98, 99]).buffer)).toBe(nodeSha('abc'))
    expect(() => sha256HexSync(42)).toThrow(TypeError)
  })

  it('sha256Hex usa crypto.subtle quando existe e a conta daqui quando falta ou falha', async () => {
    const data = Buffer.concat([Buffer.from('zz'), nodeCrypto.randomBytes(3000), Buffer.from('zz')])
    const view = data.subarray(2, data.length - 2)
    const expected = nodeSha(view)

    expect(hasSubtleDigest()).toBe(true)
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest')
    expect(await sha256Hex(view)).toBe(expected)
    expect(digest).toHaveBeenCalledTimes(1)

    digest.mockRejectedValueOnce(new Error('NotSupportedError'))
    expect(await sha256Hex(view)).toBe(expected)
    vi.restoreAllMocks()

    vi.stubGlobal('crypto', {}) // sem subtle (http://<IP>)
    expect(hasSubtleDigest()).toBe(false)
    expect(await sha256Hex(view)).toBe(expected)
    vi.stubGlobal('crypto', undefined)
    expect(await sha256Hex('abc')).toBe(nodeSha('abc'))
  })
})
