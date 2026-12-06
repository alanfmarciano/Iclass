// Contraste de cores pela fórmula da WCAG 2 (fase 4, AG14; contrato C-COLORCONTRAST do G2:
// ACS-06, ACS-07, UXI-15). Funções puras, sem pacote novo.
//
// Quem usa: o BrandingProvider (G2-S2) para derivar da cor da escola a cor de texto que
// passa de 4,6:1 nos dois temas (ensureContrast), a Identidade visual para o selo
// "legível" e o aviso de cor parecida com a de erro (contrastRatio e hueDistance), e o
// teste dos tokens (F2a) para conferir a paleta (contrastRatio e blend).
//
//   import { contrastRatio, blend, ensureContrast, hueDistance } from '../lib/colorContrast'
//   contrastRatio('#8790a0', '#ffffff')                 // 3,21…
//   contrastRatio('rgba(0,0,0,.6)', '#ffffff')          // a cor da frente é misturada ao fundo
//   blend('#ef4444', '#ffffff', 0.12)                   // '#fde9e9' (fundo "soft" opaco)
//   ensureContrast('#ef4444', ['#ffffff', '#f4f5ef'])   // a mesma cor, só mais escura: ≥ 4,6:1
//   hueDistance('#ef4444', '#dc2626')                   // graus entre os tons (0 a 180)
//
// Regras:
// - aceita '#rgb', '#rgba', '#rrggbb', '#rrggbbaa', rgb()/rgba() (com vírgula ou com espaço
//   e '/ alfa', números ou %), hsl()/hsla(), 'white', 'black', 'transparent' e o objeto
//   { r, g, b, a }; maiúsculas e espaços não importam;
// - cor que não dá para ler: parseColor devolve null, contrastRatio e hueDistance devolvem
//   NaN (NaN >= 4.5 e NaN < 25 são falsos: nada passa por engano) e ensureContrast devolve
//   a entrada como veio, sem quebrar a tela (cor digitada pela escola);
// - luminância relativa da WCAG 2 (limite 0,03928, o mesmo do axe-core);
// - cor da frente com transparência é misturada ao fundo antes de medir; fundo com
//   transparência é misturado à base ({ base }, branco se não disser), como no navegador;
// - as cores que as funções devolvem saem em '#rrggbb' minúsculo ('#rrggbbaa' só quando
//   sobra transparência).

const NAMED = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
}

// Alvo padrão do ensureContrast: 4,6:1 (um pouco acima dos 4,5:1 do AA, para o arredondamento
// do navegador e a mistura com fundos "soft" não derrubarem o texto).
export const DEFAULT_CONTRAST_TARGET = 4.6

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function parseNumber(text) {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text)) return null
  const value = parseFloat(text)
  return Number.isFinite(value) ? value : null
}

// Canal de rgb(): número de 0 a 255 ou porcentagem.
function parseChannel(text) {
  const value = parseNumber(text)
  if (value === null) return null
  return clamp(text.endsWith('%') ? (value / 100) * 255 : value, 0, 255)
}

// Alfa: número de 0 a 1 ou porcentagem.
function parseAlpha(text) {
  if (text === undefined) return 1
  const value = parseNumber(text)
  if (value === null) return null
  return clamp(text.endsWith('%') ? value / 100 : value, 0, 1)
}

// Argumentos de rgb()/hsl(): '1, 2, 3, .5' ou '1 2 3 / 50%'.
function splitArgs(inner) {
  const text = inner.trim()
  if (text.includes(',')) {
    const parts = text.split(',').map((part) => part.trim())
    return parts.length === 3 || parts.length === 4 ? parts : null
  }
  const [main, alpha, extra] = text.split('/').map((part) => part.trim())
  if (extra !== undefined) return null
  const parts = main.split(/\s+/).filter(Boolean)
  if (parts.length !== 3) return null
  if (alpha !== undefined) {
    if (!alpha) return null
    parts.push(alpha)
  }
  return parts
}

function parseHex(text) {
  const hex = text.slice(1)
  if (!/^[0-9a-f]+$/.test(hex) || ![3, 4, 6, 8].includes(hex.length)) return null
  const full = hex.length <= 4 ? hex.split('').map((c) => c + c).join('') : hex
  const channel = (index) => parseInt(full.slice(index, index + 2), 16)
  return { r: channel(0), g: channel(2), b: channel(4), a: full.length === 8 ? channel(6) / 255 : 1 }
}

function hueToRgb(p, q, t) {
  let h = t
  if (h < 0) h += 1
  if (h > 1) h -= 1
  if (h < 1 / 6) return p + (q - p) * 6 * h
  if (h < 1 / 2) return q
  if (h < 2 / 3) return p + (q - p) * (2 / 3 - h) * 6
  return p
}

// HSL (h em graus, s e l de 0 a 1) para RGB de 0 a 255 (sem arredondar).
function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return { r: hueToRgb(p, q, hue + 1 / 3) * 255, g: hueToRgb(p, q, hue) * 255, b: hueToRgb(p, q, hue - 1 / 3) * 255 }
}

// RGB de 0 a 255 para HSL (h em graus, ou NaN sem tom: cinza, branco e preto).
function rgbToHsl({ r, g, b }) {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: NaN, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h
  if (max === rn) h = ((gn - bn) / d) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return { h: (h * 60 + 360) % 360, s: clamp(s, 0, 1), l }
}

function parseFunction(text) {
  const match = /^(rgba?|hsla?)\((.*)\)$/.exec(text)
  if (!match) return null
  const parts = splitArgs(match[2])
  if (!parts) return null
  const alpha = parseAlpha(parts[3])
  if (alpha === null) return null
  if (match[1].startsWith('rgb')) {
    const [r, g, b] = parts.slice(0, 3).map(parseChannel)
    if ([r, g, b].some((value) => value === null)) return null
    return { r, g, b, a: alpha }
  }
  const hue = parseNumber(parts[0].replace(/deg$/, ''))
  const sat = parseNumber(parts[1])
  const light = parseNumber(parts[2])
  if (hue === null || sat === null || light === null || parts[0].endsWith('%')) return null
  const rgb = hslToRgb(hue, clamp(sat / 100, 0, 1), clamp(light / 100, 0, 1))
  return { ...rgb, a: alpha }
}

// Lê uma cor CSS. Devolve { r, g, b, a } (canais de 0 a 255, alfa de 0 a 1) ou null.
export function parseColor(value) {
  if (value && typeof value === 'object') {
    const { r, g, b } = value
    const a = value.a === undefined ? 1 : value.a
    if (![r, g, b, a].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) }
  }
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  if (!text) return null
  if (NAMED[text]) return { ...NAMED[text] }
  if (text.startsWith('#')) return parseHex(text)
  return parseFunction(text)
}

function hex2(value) {
  return Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0')
}

// '#rrggbb' (ou '#rrggbbaa' com transparência); null se a cor não for lida.
export function toHex(value) {
  const color = parseColor(value)
  if (!color) return null
  const alpha = Math.round(color.a * 255)
  return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}${alpha < 255 ? hex2(alpha) : ''}`
}

// Mistura a cor da frente sobre o fundo ("over"). alfa: a opacidade da frente (sem ele, a
// da própria cor). Devolve a cor em hex, ou null se uma das cores não for lida.
export function blend(fg, bg, alfa) {
  const front = parseColor(fg)
  const back = parseColor(bg)
  if (!front || !back) return null
  const a = alfa === undefined || alfa === null ? front.a : clamp(Number(alfa), 0, 1)
  if (!Number.isFinite(a)) return null
  const outA = a + back.a * (1 - a)
  if (outA === 0) return toHex({ r: 0, g: 0, b: 0, a: 0 })
  const mix = (f, b) => (f * a + b * back.a * (1 - a)) / outA
  return toHex({ r: mix(front.r, back.r), g: mix(front.g, back.g), b: mix(front.b, back.b), a: outA })
}

function opaque(color, base) {
  if (color.a >= 1) return color
  const under = parseColor(base) || NAMED.white
  const ground = under.a >= 1 ? under : parseColor(blend(under, NAMED.white))
  return parseColor(blend(color, ground))
}

function channelLuminance(value) {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

// Luminância relativa da WCAG 2 (0 = preto, 1 = branco); NaN se a cor não for lida.
// Cor com transparência é misturada ao branco.
export function relativeLuminance(value) {
  const parsed = parseColor(value)
  if (!parsed) return NaN
  const color = opaque(parsed)
  return 0.2126 * channelLuminance(color.r) + 0.7152 * channelLuminance(color.g) + 0.0722 * channelLuminance(color.b)
}

// Razão de contraste (1 a 21) entre o texto e o fundo; NaN se uma das cores não for lida.
// O texto com transparência é misturado ao fundo; o fundo com transparência, à base.
export function contrastRatio(fg, bg, { base = '#ffffff' } = {}) {
  const front = parseColor(fg)
  const backRaw = parseColor(bg)
  if (!front || !backRaw) return NaN
  const back = opaque(backRaw, base)
  const text = front.a >= 1 ? front : parseColor(blend(front, back))
  const l1 = relativeLuminance(text)
  const l2 = relativeLuminance(back)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

// '4,6:1' (uma casa, para o selo da Identidade); '' se não for número.
export function formatContrast(ratio) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return ''
  return `${(Math.floor(ratio * 10) / 10).toFixed(1).replace('.', ',')}:1`
}

function minContrast(hex, backgrounds, base) {
  let worst = Infinity
  for (const bg of backgrounds) worst = Math.min(worst, contrastRatio(hex, bg, { base }))
  return worst
}

// Procura, a partir da luminosidade original, a cor mais próxima (mesmo tom e saturação)
// que passa do alvo contra todos os fundos, andando para o lado dado (-1 escurece,
// +1 clareia). Devolve { hex, distancia } ou { melhor } se não chegar ao alvo.
function searchDirection(hsl, alpha, backgrounds, target, base, direction) {
  const STEPS = 400
  let best = null
  let previousFail = hsl.l
  for (let i = 1; i <= STEPS; i += 1) {
    const l = clamp(hsl.l + (direction * i) / STEPS, 0, 1)
    const hex = toHex({ ...hslToRgb(Number.isNaN(hsl.h) ? 0 : hsl.h, hsl.s, l), a: alpha })
    const worst = minContrast(hex, backgrounds, base)
    if (!best || worst > best.worst) best = { hex, worst }
    if (worst >= target) {
      // Afina entre o último que falhou e este (a cor arredondada é conferida de novo).
      let lo = previousFail
      let hi = l
      let found = hex
      for (let k = 0; k < 20; k += 1) {
        const mid = (lo + hi) / 2
        const candidate = toHex({ ...hslToRgb(Number.isNaN(hsl.h) ? 0 : hsl.h, hsl.s, mid), a: alpha })
        if (minContrast(candidate, backgrounds, base) >= target) { hi = mid; found = candidate } else lo = mid
      }
      return { hex: found, distancia: Math.abs(hi - hsl.l) }
    }
    previousFail = l
    if (l === 0 || l === 1) break
  }
  return { melhor: best }
}

// Ajusta a cor (só a luminosidade, mantendo o tom e a saturação) até ela ter pelo menos
// `alvo` de contraste com todos os fundos. A cor que já passa volta igual (em hex). Entre
// escurecer e clarear, vale o que muda menos. Se nenhum lado chega ao alvo (fundos claros e
// escuros juntos, por exemplo), devolve a cor de maior contraste mínimo que encontrou.
// Cor que não dá para ler volta como veio; sem fundos válidos, a cor em hex.
export function ensureContrast(cor, fundos = [], alvo = DEFAULT_CONTRAST_TARGET, { base = '#ffffff' } = {}) {
  const color = parseColor(cor)
  if (!color) return cor
  const hex = toHex(color)
  const backgrounds = (Array.isArray(fundos) ? fundos : [fundos]).filter((bg) => parseColor(bg))
  const target = typeof alvo === 'number' && Number.isFinite(alvo) ? clamp(alvo, 1, 21) : DEFAULT_CONTRAST_TARGET
  if (!backgrounds.length || minContrast(hex, backgrounds, base) >= target) return hex
  const hsl = rgbToHsl(color)
  const darker = searchDirection(hsl, color.a, backgrounds, target, base, -1)
  const lighter = searchDirection(hsl, color.a, backgrounds, target, base, 1)
  if (darker.hex && lighter.hex) return darker.distancia <= lighter.distancia ? darker.hex : lighter.hex
  if (darker.hex) return darker.hex
  if (lighter.hex) return lighter.hex
  const options = [darker.melhor, lighter.melhor].filter(Boolean)
  options.sort((a, b) => b.worst - a.worst)
  return options[0] ? options[0].hex : hex
}

// Tom da cor em graus (0 a 360), ou NaN sem tom (cinza, branco, preto) ou cor não lida.
export function hueOf(value) {
  const color = parseColor(value)
  return color ? rgbToHsl(color).h : NaN
}

// Distância entre os tons de duas cores, em graus (0 a 180). NaN quando uma delas não tem
// tom (cinza, branco ou preto) ou não é lida: "a menos de 25° do vermelho" nunca é
// verdade para elas.
export function hueDistance(a, b) {
  const ha = hueOf(a)
  const hb = hueOf(b)
  if (Number.isNaN(ha) || Number.isNaN(hb)) return NaN
  const diff = Math.abs(ha - hb) % 360
  return diff > 180 ? 360 - diff : diff
}
