// sha256 no navegador do professor (fase 4, AG1 / G3-L1a; D14 e D16 do desenho G3).
//
// A importação de material de fora confere o manifesto da pasta ou do ZIP do material
// (sha256 por arquivo) e monta o pacote iclass-curso v1, que leva o sha256 de cada arquivo no
// manifest.json (o servidor confere de novo, backend/utils/coursePackage.js).
//
// crypto.subtle só existe em "contexto seguro" (https ou localhost). Na sala, o professor
// abre o IClass por http://<IP da máquina> ou http://iclass.local, e ali crypto.subtle é
// undefined. Por isso este arquivo tem uma implementação própria do SHA-256 (FIPS 180-4),
// sem pacote npm, usada quando crypto.subtle falta ou recusa. O resultado é o mesmo: 64
// letras hexadecimais minúsculas, o formato que o servidor aceita (/^[a-f0-9]{64}$/).
//
// - sha256Hex(dados): Promise com o hex; usa crypto.subtle quando existe e cai na
//   implementação daqui quando não existe ou falha.
// - sha256HexSync(dados) e sha256Sync(dados): só a implementação daqui, sem esperar.
// - createSha256(): soma em partes (update(...).update(...).digestHex()), para arquivos
//   lidos em pedaços.
// Dados aceitos: Uint8Array (e qualquer TypedArray ou DataView, respeitando o trecho da
// visão), ArrayBuffer ou texto (codificado em UTF-8).

// Primeiros 32 bits das partes fracionárias das raízes cúbicas dos 64 primeiros primos.
const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

// Valores iniciais: partes fracionárias das raízes quadradas dos 8 primeiros primos.
const INITIAL_STATE = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]

function isArrayBuffer(value) {
  return Object.prototype.toString.call(value) === '[object ArrayBuffer]'
}

// Bytes de uma entrada: texto em UTF-8, ArrayBuffer inteiro ou o trecho de uma visão
// (Uint8Array, outro TypedArray, DataView, Buffer). Sem cópia quando já são bytes.
// Usado também pelo zipWriter.js. Confere por ArrayBuffer.isView e não por instanceof,
// que falha com bytes de outro contexto (iframe, ambiente de teste).
export function bytesOf(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (isArrayBuffer(data)) return new Uint8Array(data)
  throw new TypeError('Dados inválidos: use texto, ArrayBuffer ou Uint8Array.')
}

function rotr(value, bits) {
  return (value >>> bits) | (value << (32 - bits))
}

// Um bloco de 64 bytes a partir de `offset`.
function compress(state, w, bytes, offset) {
  for (let t = 0; t < 16; t += 1) {
    const i = offset + t * 4
    w[t] = (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]
  }
  for (let t = 16; t < 64; t += 1) {
    const x = w[t - 15]
    const y = w[t - 2]
    const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)
    const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)
    w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0
  }
  let a = state[0]
  let b = state[1]
  let c = state[2]
  let d = state[3]
  let e = state[4]
  let f = state[5]
  let g = state[6]
  let h = state[7]
  for (let t = 0; t < 64; t += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const t1 = (h + s1 + ch + K[t] + w[t]) | 0
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const t2 = (s0 + maj) | 0
    h = g
    g = f
    f = e
    e = (d + t1) | 0
    d = c
    c = b
    b = a
    a = (t1 + t2) | 0
  }
  state[0] = (state[0] + a) | 0
  state[1] = (state[1] + b) | 0
  state[2] = (state[2] + c) | 0
  state[3] = (state[3] + d) | 0
  state[4] = (state[4] + e) | 0
  state[5] = (state[5] + f) | 0
  state[6] = (state[6] + g) | 0
  state[7] = (state[7] + h) | 0
}

export function toHex(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

// Soma em partes. update() aceita os mesmos dados de bytesOf; digest() fecha a soma (depois
// dele, update() recusa e digest() devolve o mesmo resultado).
export function createSha256() {
  const state = new Int32Array(INITIAL_STATE)
  const w = new Int32Array(64)
  const block = new Uint8Array(64)
  let blockLength = 0
  let total = 0
  let result = null

  const hasher = {
    update(data) {
      if (result) throw new Error('A soma sha256 já foi fechada.')
      const bytes = bytesOf(data)
      let index = 0
      if (blockLength > 0) {
        const take = Math.min(64 - blockLength, bytes.length)
        block.set(bytes.subarray(0, take), blockLength)
        blockLength += take
        index = take
        if (blockLength === 64) {
          compress(state, w, block, 0)
          blockLength = 0
        }
      }
      for (; index + 64 <= bytes.length; index += 64) compress(state, w, bytes, index)
      if (index < bytes.length) {
        block.set(bytes.subarray(index), 0)
        blockLength = bytes.length - index
      }
      total += bytes.length
      return hasher
    },
    digest() {
      if (result) return result.slice()
      // Tamanho em bits (64 bits, big-endian) sem passar de 2^53 nas contas.
      const bitsHigh = Math.floor(total / 0x20000000)
      const bitsLow = (total % 0x20000000) * 8
      block[blockLength] = 0x80
      blockLength += 1
      if (blockLength > 56) {
        block.fill(0, blockLength)
        compress(state, w, block, 0)
        blockLength = 0
      }
      block.fill(0, blockLength, 56)
      const view = new DataView(block.buffer)
      view.setUint32(56, bitsHigh >>> 0)
      view.setUint32(60, bitsLow >>> 0)
      compress(state, w, block, 0)
      result = new Uint8Array(32)
      const out = new DataView(result.buffer)
      for (let i = 0; i < 8; i += 1) out.setInt32(i * 4, state[i])
      return result.slice()
    },
    digestHex() {
      return toHex(hasher.digest())
    },
  }
  return hasher
}

export function sha256Sync(data) {
  return createSha256().update(data).digest()
}

export function sha256HexSync(data) {
  return toHex(sha256Sync(data))
}

// crypto.subtle existe aqui? (contexto seguro: https ou localhost)
export function hasSubtleDigest() {
  const subtle = globalThis.crypto && globalThis.crypto.subtle
  return !!subtle && typeof subtle.digest === 'function'
}

export async function sha256Hex(data) {
  const bytes = bytesOf(data)
  if (hasSubtleDigest()) {
    try {
      return toHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)))
    } catch (error) {
      // Navegador que tem crypto.subtle mas recusa (política, memória): a conta daqui.
    }
  }
  return sha256HexSync(bytes)
}
