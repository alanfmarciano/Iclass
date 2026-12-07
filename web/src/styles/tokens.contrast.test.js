// Contraste da paleta (fase 4, F2a; contratos C-TOKENS e C-FOCO do G2: ACS-06, ACS-07).
// Lê os tokens de tokens.css e lumen.css como o navegador os aplica e confere, nos quatro
// temas (Premium e Lumen, claro e escuro):
// - texto comum, secundário e "subtle" com 4,5:1 ou mais sobre todos os fundos de tela;
// - os semânticos (sucesso, alerta, erro, informação, saída antecipada) idem, e também
//   sobre o próprio -soft (os selos "Presente", "Ativo", "Pendente");
// - o texto -fg sobre o semântico cheio (botão "Excluir", selo de pendências);
// - o anel de foco com 3:1 sobre os fundos (WCAG 1.4.11 e 2.4.13);
// - o --primary-text calculado em CSS a partir da cor da escola (cor relativa em OKLab)
//   passa de 4,5:1 para qualquer cor que a escola escolher.
// Cor nova na paleta entra aqui (regra do contrato C-TOKENS).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blend, contrastRatio, parseColor, toHex } from '../lib/colorContrast'
import tailwindConfig from '../../tailwind.config.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const TOKENS_CSS = readFileSync(join(HERE, 'tokens.css'), 'utf8')
const LUMEN_CSS = readFileSync(join(HERE, 'lumen.css'), 'utf8')

const AA_TEXTO = 4.5
const AA_NAO_TEXTO = 3

function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

// Declarações '--nome: valor' do primeiro bloco cujo seletor (sem espaços) é exatamente o
// pedido, fora de @supports/@media.
function bloco(css, seletor) {
  const limpo = semComentarios(css)
  const alvo = seletor.replace(/\s+/g, '')
  let profundidade = 0
  let inicio = 0
  for (let i = 0; i < limpo.length; i += 1) {
    const c = limpo[i]
    if (c === '{') {
      const cabecalho = limpo.slice(inicio, i).trim()
      if (profundidade === 0 && cabecalho.replace(/\s+/g, '') === alvo) {
        const fim = limpo.indexOf('}', i)
        const tokens = {}
        for (const decl of limpo.slice(i + 1, fim).split(';')) {
          const m = /^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(decl)
          if (m) tokens[m[1]] = m[2]
        }
        return tokens
      }
      profundidade += 1
      inicio = i + 1
    } else if (c === '}') {
      profundidade -= 1
      inicio = i + 1
    }
  }
  throw new Error(`bloco ${seletor} não encontrado`)
}

const ESCURO = bloco(TOKENS_CSS, ":root,\n[data-theme='dark']")
const CLARO = bloco(TOKENS_CSS, "[data-theme='light']")
const LUMEN = bloco(LUMEN_CSS, "[data-interface='lumen']")
const LUMEN_ESCURO = bloco(LUMEN_CSS, "[data-interface='lumen'][data-theme='dark']")

// Ordem da cascata: tokens.css (tema), depois lumen.css (o bloco do Lumen vale nos dois
// temas; o do Lumen escuro tem seletor mais forte).
const TEMAS = {
  'Premium claro': { ...ESCURO, ...CLARO, claro: true },
  'Premium escuro': { ...ESCURO, claro: false },
  'Lumen claro': { ...ESCURO, ...CLARO, ...LUMEN, claro: true },
  'Lumen escuro': { ...ESCURO, ...LUMEN, ...LUMEN_ESCURO, claro: false },
}

// Valor de um token com var() resolvido (var(--x, recuo)).
function valor(tema, nome, visitados = new Set()) {
  if (visitados.has(nome)) throw new Error(`ciclo em ${nome}`)
  visitados.add(nome)
  const bruto = tema[nome]
  if (bruto === undefined) return undefined
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(bruto.trim())
  if (!m) return bruto.trim()
  const resolvido = valor(tema, m[1], visitados)
  return resolvido !== undefined ? resolvido : m[2] && m[2].trim()
}

function cor(tema, nome) {
  const v = valor(tema, nome)
  expect(parseColor(v), `${nome} = ${v} não é cor que o teste lê`).not.toBeNull()
  return v
}

// Fundos de tela opacos: os translúcidos (barra lateral, vidro) ficam sobre o --bg.
function fundos(tema) {
  const bg = cor(tema, '--bg')
  return {
    '--bg': bg,
    '--surface': cor(tema, '--surface'),
    '--surface-2': cor(tema, '--surface-2'),
    '--surface-raised': cor(tema, '--surface-raised'),
    '--sidebar': blend(cor(tema, '--sidebar'), bg),
    '--surface-glass': blend(cor(tema, '--surface-glass'), bg),
  }
}

const TEXTOS = ['--text', '--text-muted', '--text-subtle']
const SEMANTICOS = ['--success', '--warning', '--danger', '--info', '--early']

function falhas(frente, listaDeFundos, minimo) {
  return Object.entries(listaDeFundos)
    .map(([nome, fundo]) => [nome, contrastRatio(frente, fundo)])
    .filter(([, razao]) => !(razao >= minimo))
    .map(([nome, razao]) => `${nome} ${razao.toFixed(2)}:1`)
}

describe('tokens de cor: contraste AA nos quatro temas [UC-CONTRASTE-001]', () => {
  for (const [nomeTema, tema] of Object.entries(TEMAS)) {
    describe(nomeTema, () => {
      it('texto comum, secundário e subtle com 4,5:1 sobre todos os fundos (ACS-06)', () => {
        for (const token of TEXTOS) {
          expect(falhas(cor(tema, token), fundos(tema), AA_TEXTO), `${token} (${cor(tema, token)})`).toEqual([])
        }
      })

      it('semânticos com 4,5:1 sobre os fundos e sobre o próprio -soft (ACS-07)', () => {
        const telas = fundos(tema)
        for (const token of SEMANTICOS) {
          const frente = cor(tema, token)
          const soft = cor(tema, `${token}-soft`)
          const sobreSoft = {
            [`${token}-soft sobre --surface`]: blend(soft, telas['--surface']),
            [`${token}-soft sobre --surface-2`]: blend(soft, telas['--surface-2']),
            [`${token}-soft sobre --bg`]: blend(soft, telas['--bg']),
          }
          expect(falhas(frente, { ...telas, ...sobreSoft }, AA_TEXTO), `${token} (${frente})`).toEqual([])
        }
      })

      it('texto -fg sobre o semântico cheio com 4,5:1 (bg-danger text-danger-fg)', () => {
        for (const token of SEMANTICOS) {
          const fundo = cor(tema, token)
          const fg = cor(tema, `${token}-fg`)
          expect(contrastRatio(fg, fundo), `${token}-fg ${fg} sobre ${fundo}`).toBeGreaterThanOrEqual(AA_TEXTO)
        }
      })

      it('anel de foco com 3:1 sobre os fundos (C-FOCO)', () => {
        const anel = cor(tema, '--focus-ring')
        expect(falhas(anel, fundos(tema), AA_NAO_TEXTO), `--focus-ring ${anel}`).toEqual([])
      })
    })
  }

  it('o texto branco sobre o semântico cheio do tema escuro é o que reprovava (regressão)', () => {
    // Branco sobre o vermelho do tema escuro: 2,84:1 ("Finalizar" do Monitor, "Excluir").
    expect(contrastRatio('#ffffff', cor(TEMAS['Premium escuro'], '--danger'))).toBeLessThan(AA_TEXTO)
    expect(contrastRatio('#ffffff', cor(TEMAS['Premium escuro'], '--warning'))).toBeLessThan(AA_TEXTO)
    // O --text-subtle antigo do claro (#8790a0) reprova; o novo passa.
    expect(contrastRatio('#8790a0', cor(TEMAS['Premium claro'], '--surface-2'))).toBeLessThan(AA_TEXTO)
    expect(cor(TEMAS['Premium claro'], '--text-subtle')).not.toBe('#8790a0')
  })
})

// ---------- limite de campo e interruptor (fase 4, B10; UXA-21 e ACS-10) ----------
// WCAG 1.4.11 (contraste não textual): a borda do Input, do Select e do Textarea
// (--border-input) e o trilho do Switch desligado (--switch-off) com 3:1 sobre todos os
// fundos de tela, e o botão branco do Switch com 3:1 sobre o trilho desligado. Antes a borda
// do campo era o --border decorativo (1,18:1) e o trilho, o --surface-2 (1,12:1 sobre o
// cartão).
describe('borda de campo e interruptor com 3:1 nos quatro temas [UC-FORM-005]', () => {
  for (const [nomeTema, tema] of Object.entries(TEMAS)) {
    it(`${nomeTema}: --border-input e --switch-off sobre os fundos; botão branco sobre o trilho`, () => {
      const telas = fundos(tema)
      expect(falhas(cor(tema, '--border-input'), telas, AA_NAO_TEXTO), `--border-input ${cor(tema, '--border-input')}`).toEqual([])
      const trilho = cor(tema, '--switch-off')
      expect(falhas(trilho, telas, AA_NAO_TEXTO), `--switch-off ${trilho}`).toEqual([])
      expect(contrastRatio('#ffffff', trilho), `botão branco sobre ${trilho}`).toBeGreaterThanOrEqual(AA_NAO_TEXTO)
    })
  }

  it('a borda e o trilho de antes reprovavam (regressão)', () => {
    for (const nomeTema of ['Premium claro', 'Premium escuro']) {
      const tema = TEMAS[nomeTema]
      const surface = cor(tema, '--surface')
      expect(contrastRatio(cor(tema, '--border'), surface), `${nomeTema}: --border`).toBeLessThan(AA_NAO_TEXTO)
      expect(contrastRatio(cor(tema, '--surface-2'), surface), `${nomeTema}: --surface-2`).toBeLessThan(AA_NAO_TEXTO)
    }
    expect(cor(TEMAS['Premium claro'], '--border-input')).not.toBe(cor(TEMAS['Premium claro'], '--border'))
  })

  it('o Tailwind liga border-border-input e bg-switch-off aos tokens', () => {
    const { colors } = tailwindConfig.theme.extend
    expect(colors['border-input']).toBe('var(--border-input)')
    expect(colors['switch-off']).toBe('var(--switch-off)')
  })
})

// ---------- --primary-text: a cor da escola como texto ----------

// OKLab (Björn Ottosson), o mesmo espaço da cor relativa oklab(from ...) do CSS.
function srgbParaLinear(c) {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
function linearParaSrgb(v) {
  const c = Math.min(1, Math.max(0, v))
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
}
function paraOklab({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(srgbParaLinear)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806675561 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
}
// Volta ao sRGB cortando cada canal em [0, 1] (o que o Chromium faz com a cor fora da gama).
function deOklab({ L, a, b }) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return toHex({
    r: linearParaSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearParaSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearParaSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  })
}

// Os limites que o tokens.css usa dentro do @supports.
function limitesDoPrimaryText() {
  const css = semComentarios(TOKENS_CSS)
  const supports = /@supports\s*\(\s*color:\s*oklab\(from red l a b\)\s*\)\s*\{([\s\S]*?\})\s*\}/.exec(css)
  expect(supports, '@supports da cor relativa em tokens.css').not.toBeNull()
  const escuro = /--primary-text-auto:\s*oklab\(from var\(--primary\) max\(l,\s*([\d.]+)\) a b\)/.exec(supports[1])
  const claro = /--primary-text-auto:\s*oklab\(from var\(--primary\) min\(l,\s*([\d.]+)\) a b\)/.exec(supports[1])
  expect(escuro && claro, 'max(l, ...) no escuro e min(l, ...) no claro').toBeTruthy()
  return { escuro: Number(escuro[1]), claro: Number(claro[1]) }
}

function primaryText(corDaEscola, tema, limites) {
  const lab = paraOklab(parseColor(corDaEscola))
  const L = tema.claro ? Math.min(lab.L, limites.claro) : Math.max(lab.L, limites.escuro)
  return deOklab({ ...lab, L })
}

// Cores de escola: tons a cada 15°, várias saturações e luminosidades, mais as de fábrica.
const CORES_DE_ESCOLA = (() => {
  const lista = ['#ef4444', '#e54850', '#ff4d57', '#2563eb', '#f5c400', '#ffffff', '#000000', '#808080', '#c8f04b', '#3048e8']
  for (let h = 0; h < 360; h += 15) {
    for (const s of [30, 60, 90, 100]) {
      for (const l of [20, 35, 45, 55, 65, 75, 85]) lista.push(`hsl(${h}, ${s}%, ${l}%)`)
    }
  }
  return lista
})()

describe('--primary-text: texto na cor da escola [UC-CONTRASTE-002]', () => {
  it('cada tema escolhe a variante do BrandingProvider e, sem ela, a calculada em CSS', () => {
    expect(ESCURO['--primary-text']).toBe('var(--primary-text-dark, var(--primary-text-auto))')
    expect(CLARO['--primary-text']).toBe('var(--primary-text-light, var(--primary-text-auto))')
    // Navegador sem cor relativa: a cor da escola, como antes da fase 4.
    expect(ESCURO['--primary-text-auto']).toBe('var(--primary)')
    expect(CLARO['--primary-text-auto']).toBe('var(--primary)')
  })

  it('com qualquer cor de escola, o texto passa de 4,5:1 sobre os fundos e o --primary-soft', () => {
    const limites = limitesDoPrimaryText()
    const piores = []
    for (const [nomeTema, tema] of Object.entries(TEMAS)) {
      const telas = fundos(tema)
      let pior = { razao: Infinity }
      for (const escola of CORES_DE_ESCOLA) {
        const texto = primaryText(escola, tema, limites)
        // --primary-soft do BrandingProvider: a cor da escola a 16%.
        const lista = { ...telas }
        for (const [nome, fundo] of Object.entries(telas)) lista[`soft sobre ${nome}`] = blend(escola, fundo, 0.16)
        for (const [nome, fundo] of Object.entries(lista)) {
          const razao = contrastRatio(texto, fundo)
          if (razao < pior.razao) pior = { razao, escola, texto, nome }
        }
      }
      if (!(pior.razao >= AA_TEXTO)) piores.push(`${nomeTema}: ${pior.escola} vira ${pior.texto}, ${pior.razao.toFixed(2)}:1 sobre ${pior.nome}`)
    }
    expect(piores).toEqual([])
  })

  it('a cor da escola que já passa não muda de tom; a vermelha de fábrica escurece no claro', () => {
    const limites = limitesDoPrimaryText()
    const claro = TEMAS['Premium claro']
    // #ef4444 (fábrica) dava 3,76:1 sobre o branco.
    expect(contrastRatio('#ef4444', '#ffffff')).toBeLessThan(AA_TEXTO)
    const texto = primaryText('#ef4444', claro, limites)
    expect(contrastRatio(texto, '#ffffff')).toBeGreaterThanOrEqual(AA_TEXTO)
    // Azul-marinho já escuro: fica igual no claro.
    expect(primaryText('#1e3a8a', claro, limites)).toBe('#1e3a8a')
  })
})

describe('Tailwind usa os tokens [UC-CONTRASTE-003]', () => {
  const { colors, textColor } = tailwindConfig.theme.extend
  it('text-primary é --primary-text; bg-primary continua a cor da escola', () => {
    expect(textColor.primary.DEFAULT).toBe('var(--primary-text)')
    expect(textColor.primary.fg).toBe('var(--primary-fg)')
    expect(colors.primary.DEFAULT).toBe('var(--primary)')
  })
  it('cada semântico tem a cor -fg para texto sobre o fundo cheio, e há a cor do foco', () => {
    for (const nome of ['success', 'warning', 'danger', 'info', 'early']) {
      expect(colors[nome].fg).toBe(`var(--${nome}-fg)`)
    }
    expect(colors.focus).toBe('var(--focus-ring)')
  })
})

// ---------- cores locais do quadro de Resultados (resultados-board.css) ----------
// Ocre (descartada), sálvia (reconsiderar) e a gradação das notas são cores próprias do
// quadro, fora de tokens.css; pelo C-TOKENS também entram aqui. O ocre e a sálvia do
// claro antes da rodada de ajuste (#9a6b1f e #2f7a63) davam 4,01:1 e 4,39:1 sobre o
// próprio -soft ("Descartada", "Desconsiderar", "Considerar").
const RB_CSS = readFileSync(join(HERE, 'resultados-board.css'), 'utf8')
const RB = bloco(RB_CSS, '.rb')
const RB_CLARO = bloco(RB_CSS, "[data-theme='light'] .rb")
const RB_TEXTOS = ['--rb-ochre', '--rb-sage', '--g0', '--g6', '--g7', '--g9']
// Fundos com -soft: a cor de texto (ou o --text-muted, no "off": o --text-subtle dava
// 4,47:1 sobre o cinza suave no claro) sobre ele.
const RB_SOFTS = [
  ['--rb-ochre', '--rb-ochre-soft'],
  ['--rb-sage', '--rb-sage-soft'],
  ['--text-muted', '--rb-ash-soft'],
]

function temaDoQuadro(tema) {
  return { ...tema, ...RB, ...(tema.claro ? RB_CLARO : {}) }
}

describe('cores do quadro de Resultados com contraste AA [UC-CONTRASTE-007]', () => {
  for (const [nomeTema, temaBase] of Object.entries(TEMAS)) {
    const tema = temaDoQuadro(temaBase)
    it(`${nomeTema}: texto do quadro sobre os fundos e sobre o próprio -soft`, () => {
      const telas = fundos(tema)
      for (const token of RB_TEXTOS) {
        expect(falhas(cor(tema, token), telas, AA_TEXTO), `${token} (${cor(tema, token)})`).toEqual([])
      }
      for (const [texto, soft] of RB_SOFTS) {
        const sobreSoft = {}
        for (const nome of ['--bg', '--surface', '--surface-2', '--surface-raised']) {
          sobreSoft[`${soft} sobre ${nome}`] = blend(cor(tema, soft), telas[nome])
        }
        expect(falhas(cor(tema, texto), sobreSoft, AA_TEXTO), `${texto} sobre ${soft}`).toEqual([])
      }
    })
  }

  it('o ocre e a sálvia de antes reprovavam sobre o -soft no claro (regressão)', () => {
    const claro = temaDoQuadro(TEMAS['Premium claro'])
    expect(contrastRatio('#9a6b1f', blend('rgba(154, 107, 31, .12)', '#ffffff'))).toBeLessThan(AA_TEXTO)
    expect(contrastRatio('#2f7a63', blend('rgba(47, 122, 99, .12)', '#ffffff'))).toBeLessThan(AA_TEXTO)
    expect(cor(claro, '--rb-ochre')).not.toBe('#9a6b1f')
    expect(cor(claro, '--rb-sage')).not.toBe('#2f7a63')
  })

  it('a nota grande do resultado passa de 3:1 sobre o fundo tingido pela cor da escola', () => {
    // .rb-result .rn: 30px em negrito (texto grande) sobre a cor da escola a 13% no --surface-2.
    const piores = []
    for (const [nomeTema, temaBase] of Object.entries(TEMAS)) {
      const tema = temaDoQuadro(temaBase)
      const surface2 = cor(tema, '--surface-2')
      for (const escola of CORES_DE_ESCOLA) {
        const fundo = blend(escola, surface2, 0.13)
        for (const token of ['--g0', '--g6', '--g7', '--g9', '--text-subtle']) {
          const razao = contrastRatio(cor(tema, token), fundo)
          if (!(razao >= AA_NAO_TEXTO)) piores.push(`${nomeTema}: ${token} sobre ${escola} ${razao.toFixed(2)}:1`)
        }
      }
    }
    expect(piores).toEqual([])
  })
})

// ---------- termo marcado pela Busca do aluno (mark.busca-marca, index.css) ----------
// O fundo da marca é o --warning misturado ao fundo da tela (color-mix ... transparent), com
// recuo para o --warning-soft. O texto da marca é o --text: herdando o text-muted do trecho
// do resultado (BuscaPage), dava 3,92:1 no claro e 3,76:1 no escuro (axe em
// /aluno/busca?q=prova, 15 nós por tema).
const INDEX_CSS = readFileSync(join(HERE, '..', 'index.css'), 'utf8')

function regraDaMarca() {
  const m = /(?:^|\n)mark\.busca-marca\s*\{([^}]*)\}/.exec(semComentarios(INDEX_CSS))
  expect(m, 'mark.busca-marca em index.css').not.toBeNull()
  const corpo = m[1]
  const mistura = /background:\s*color-mix\(in srgb,\s*var\((--[\w-]+)\)\s*(\d+)%,\s*transparent\)/.exec(corpo)
  const recuo = /background:\s*var\((--[\w-]+)\)/.exec(corpo)
  const texto = /(?:^|;)\s*color:\s*var\((--[\w-]+)\)/.exec(corpo)
  expect(mistura && recuo && texto, `fundo, recuo e cor do texto da marca: ${corpo}`).toBeTruthy()
  return { fundo: mistura[1], percentual: Number(mistura[2]) / 100, recuo: recuo[1], texto: texto[1] }
}

function fundosDaMarca(tema, marca) {
  const saida = {}
  for (const [nome, fundo] of Object.entries(fundos(tema))) {
    saida[`marca sobre ${nome}`] = blend(cor(tema, marca.fundo), fundo, marca.percentual)
    saida[`recuo sobre ${nome}`] = blend(cor(tema, marca.recuo), fundo)
  }
  return saida
}

describe('termo marcado pela Busca com contraste AA [UC-CONTRASTE-009]', () => {
  it('a marca usa a cor do texto principal (não herda o text-muted do trecho)', () => {
    expect(regraDaMarca().texto).toBe('--text')
  })

  for (const [nomeTema, tema] of Object.entries(TEMAS)) {
    it(`${nomeTema}: o texto da marca passa de 4,5:1 sobre o fundo dela em todos os fundos de tela`, () => {
      const marca = regraDaMarca()
      const frente = cor(tema, marca.texto)
      expect(falhas(frente, fundosDaMarca(tema, marca), AA_TEXTO), `${marca.texto} (${frente})`).toEqual([])
    })
  }

  it('o text-muted herdado reprovava sobre a marca nos dois temas (regressão)', () => {
    const marca = regraDaMarca()
    for (const nomeTema of ['Premium claro', 'Premium escuro']) {
      const tema = TEMAS[nomeTema]
      const sobreSurface = blend(cor(tema, marca.fundo), cor(tema, '--surface'), marca.percentual)
      expect(contrastRatio(cor(tema, '--text-muted'), sobreSurface), nomeTema).toBeLessThan(AA_TEXTO)
    }
  })
})
