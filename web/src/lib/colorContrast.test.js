import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONTRAST_TARGET,
  blend,
  contrastRatio,
  ensureContrast,
  formatContrast,
  hueDistance,
  hueOf,
  parseColor,
  relativeLuminance,
  toHex,
} from './colorContrast'

// Fundos dos temas de hoje (tokens.css): claro (--surface, --bg) e escuro (--surface, --bg).
const CLAROS = ['#ffffff', '#f4f5ef']
const ESCUROS = ['#11141c', '#090b10']

describe('[UC-PRIMITIVO-003] colorContrast (contrato C-COLORCONTRAST): fórmula da WCAG 2', () => {
  it('lê hex curto e longo, rgb/rgba com vírgula ou espaço, hsl, nomes e objeto', () => {
    expect(parseColor('#FFF')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor(' #ef4444 ')).toEqual({ r: 239, g: 68, b: 68, a: 1 })
    expect(parseColor('#0008')).toEqual({ r: 0, g: 0, b: 0, a: 136 / 255 })
    expect(parseColor('#ff4d5780')).toEqual({ r: 255, g: 77, b: 87, a: 128 / 255 })
    expect(parseColor('rgba(255, 77, 87, .14)')).toEqual({ r: 255, g: 77, b: 87, a: 0.14 })
    expect(parseColor('rgb(1 2 3 / 50%)')).toEqual({ r: 1, g: 2, b: 3, a: 0.5 })
    expect(parseColor('rgb(100%, 0%, 0%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 })
    expect(toHex('hsl(0, 100%, 50%)')).toBe('#ff0000')
    expect(toHex('hsla(120deg 100% 25% / .5)')).toBe('#00800080')
    expect(parseColor('transparent').a).toBe(0)
    expect(parseColor({ r: 10, g: 20, b: 30 })).toEqual({ r: 10, g: 20, b: 30, a: 1 })
    for (const bad of ['', 'azul', '#12', '#12345', '#gggggg', 'rgb(1,2)', 'rgb(1 2 3 4)', 'hsl(10%, 50%, 50%)', 'var(--primary)', null, undefined, 42, { r: 'x', g: 0, b: 0 }]) {
      expect(parseColor(bad)).toBeNull()
    }
  })

  it('luminância e razão de contraste batem com os valores de referência (axe)', () => {
    expect(relativeLuminance('#ffffff')).toBe(1)
    expect(relativeLuminance('#000000')).toBe(0)
    expect(contrastRatio('#000', '#fff')).toBe(21)
    expect(contrastRatio('#fff', '#fff')).toBe(1)
    // O cinza "subtle" do tema claro que a auditoria mediu: 3,21:1 sobre branco.
    expect(contrastRatio('#8790a0', '#ffffff')).toBeCloseTo(3.217, 3)
    expect(formatContrast(contrastRatio('#8790a0', '#ffffff'))).toBe('3,2:1')
    // A ordem não importa.
    expect(contrastRatio('#ffffff', '#767676')).toBeCloseTo(contrastRatio('#767676', '#ffffff'), 10)
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5)
    // Cor que não dá para ler: NaN, e nada passa por engano.
    expect(contrastRatio('azul', '#fff')).toBeNaN()
    expect(contrastRatio('azul', '#fff') >= 4.5).toBe(false)
  })

  it('transparência: o texto é misturado ao fundo; o fundo, à base (branco se não disser)', () => {
    expect(blend('#ef4444', '#ffffff', 0.12)).toBe('#fde9e9')
    expect(blend('rgba(0, 0, 0, .5)', '#ffffff')).toBe('#808080')
    expect(blend('#000000', '#ffffff', 0)).toBe('#ffffff')
    expect(blend('#000000', '#ffffff', 1)).toBe('#000000')
    expect(blend('#000000', 'transparent', 0.5)).toBe('#00000080')
    expect(blend('azul', '#fff', 0.5)).toBeNull()
    expect(contrastRatio('rgba(0, 0, 0, .5)', '#ffffff')).toBeCloseTo(contrastRatio('#808080', '#ffffff'), 2)
    // Fundo "soft" do tema escuro sobre a superfície escura, não sobre o branco.
    const softEscuro = contrastRatio('#ff6670', 'rgba(255, 102, 112, .12)', { base: '#11141c' })
    expect(softEscuro).toBeCloseTo(contrastRatio('#ff6670', blend('rgba(255, 102, 112, .12)', '#11141c')), 5)
    expect(contrastRatio('#000', 'rgba(255, 255, 255, .5)', { base: '#000' })).toBeCloseTo(contrastRatio('#000', '#808080'), 2)
  })

  it('ensureContrast: o vermelho de marca vira texto legível nos dois temas, mantendo o tom', () => {
    expect(DEFAULT_CONTRAST_TARGET).toBe(4.6)
    expect(contrastRatio('#ef4444', '#ffffff')).toBeLessThan(4.5)
    const claro = ensureContrast('#ef4444', CLAROS)
    for (const bg of CLAROS) expect(contrastRatio(claro, bg)).toBeGreaterThanOrEqual(4.6)
    expect(hueDistance(claro, '#ef4444')).toBeLessThan(2)
    expect(relativeLuminance(claro)).toBeLessThan(relativeLuminance('#ef4444'))

    const escuro = ensureContrast('#3048e8', ESCUROS)
    for (const bg of ESCUROS) expect(contrastRatio(escuro, bg)).toBeGreaterThanOrEqual(4.6)
    expect(relativeLuminance(escuro)).toBeGreaterThan(relativeLuminance('#3048e8'))
    expect(hueDistance(escuro, '#3048e8')).toBeLessThan(2)

    // Alvo mais alto (alto contraste, 7:1).
    const forte = ensureContrast('#3048e8', ['#ffffff'], 7)
    expect(contrastRatio(forte, '#ffffff')).toBeGreaterThanOrEqual(7)
  })

  it('ensureContrast: a cor que já passa volta igual; a que não dá para ler volta como veio', () => {
    expect(ensureContrast('#1F2937', CLAROS)).toBe('#1f2937')
    expect(ensureContrast('#ef4444', ['#000000'])).toBe('#ef4444')
    expect(ensureContrast('var(--primary)', CLAROS)).toBe('var(--primary)')
    expect(ensureContrast('#ef4444', [])).toBe('#ef4444')
    expect(ensureContrast('#ef4444', ['nada'])).toBe('#ef4444')
    expect(ensureContrast('#ef4444', '#ffffff')).toBe(ensureContrast('#ef4444', ['#ffffff']))
  })

  it('ensureContrast: sem cor que passe em todos os fundos, devolve a de maior contraste mínimo', () => {
    // Nenhum cinza chega a 4,6:1 no preto e no branco ao mesmo tempo (o máximo fica perto de 4,58).
    const meio = ensureContrast('#777777', ['#000000', '#ffffff'])
    const pior = (hex) => Math.min(contrastRatio(hex, '#000000'), contrastRatio(hex, '#ffffff'))
    expect(pior(meio)).toBeGreaterThan(4.5)
    expect(pior(meio)).toBeGreaterThanOrEqual(pior('#777777'))
  })

  it('hueDistance: graus entre os tons (0 a 180), NaN para cinza ou cor não lida', () => {
    expect(hueDistance('#ff0000', '#ff0000')).toBe(0)
    expect(hueDistance('#ff0000', '#00ff00')).toBeCloseTo(120, 5)
    expect(hueDistance('#ff0000', '#ff00ff')).toBeCloseTo(60, 5)
    // Passa pelo 0: 350° e 10° estão a 20° um do outro.
    expect(hueDistance('hsl(350, 80%, 50%)', 'hsl(10, 80%, 50%)')).toBeCloseTo(20, 5)
    expect(hueDistance('#ef4444', '#dc2626')).toBeLessThan(25)
    expect(hueDistance('#3048e8', '#ef4444')).toBeGreaterThan(25)
    expect(hueOf('#808080')).toBeNaN()
    expect(hueDistance('#808080', '#ff0000')).toBeNaN()
    expect(hueDistance('#808080', '#ff0000') < 25).toBe(false)
    expect(hueDistance('azul', '#ff0000')).toBeNaN()
  })

  it('formatContrast: uma casa com vírgula, sem arredondar para cima', () => {
    expect(formatContrast(4.58)).toBe('4,5:1')
    expect(formatContrast(21)).toBe('21,0:1')
    expect(formatContrast(NaN)).toBe('')
  })
})
