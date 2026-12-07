import { describe, expect, it } from 'vitest'
import { MATH_MAX_CHARS, ambiguousDollarSpans, currencySignBefore, findBlockMath, findInlineMath, formulaHtml, mathStartIndex, texToMathml } from './mathSubset'
import { markdownToHtml } from './contentMarkdown'

// Fase 4, AG7 (G3-S6; CRIT-10, D10 do G3): '$x^2$' aparecia como texto no leitor. O
// mathSubset.js converte um subconjunto do LaTeX em MathML (sem pacote) e decide, pela regra
// do cifrão, o que é fórmula; 'R$ 10' nunca é.

function parseMath(mathml) {
  const box = document.createElement('div')
  box.innerHTML = mathml
  return box.firstElementChild
}

function parse(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

function tags(node) {
  return Array.from(node.querySelectorAll('*')).map((child) => child.localName)
}

describe('[UC-CONTEUDO-004] regra do cifrão (findInlineMath)', () => {
  it('$x$ e $$x$$ são fórmula; o de destaque aceita espaço junto do cifrão', () => {
    expect(findInlineMath('$x^2$ e mais', ' ')).toEqual({ raw: '$x^2$', tex: 'x^2', display: false })
    expect(findInlineMath('$$\\frac{a}{b}$$ fim', '')).toEqual({ raw: '$$\\frac{a}{b}$$', tex: '\\frac{a}{b}', display: true })
    expect(findInlineMath('$$ x $$', '').display).toBe(true)
  })

  it.each([
    ['$ 10 e R$ 20', 'R', 'R$ 10: cifrão depois de letra'],
    ['$ 10 e R$ 20', ' ', 'cifrão seguido de espaço não abre'],
    ['$10,00', 'R', 'R$10: cifrão depois de letra'],
    ['$5,00', 'S', 'US$5,00'],
    ['$5 e $10', ' ', 'o segundo $ vem depois de espaço e antes de número: não fecha'],
    ['$x $ y', ' ', 'espaço antes do $ de fechar'],
    ['$x$5', ' ', 'número logo depois do $ de fechar'],
    ['$a `b$` c', ' ', 'crase dentro: o código entre crases ganha'],
    ['$a\n\nb$', ' ', 'não atravessa parágrafo'],
    ['$x', ' ', 'sem fechar'],
    ['$$$x$$$', ' ', 'três cifrões'],
    ['$x$', '2', 'depois de número'],
    ['$x$', '\\', 'cifrão escapado'],
    ['$H$1)\nc) =B2*(1#$H#1)', '+', "referência de planilha fora de crases: o '$' que não fecha encerra a busca"],
    ['$A2*B$1', '=', '=$A2*B$1'],
  ])('%j (antes: %j) não é fórmula: %s', (src, prev) => {
    expect(findInlineMath(src, prev)).toBeNull()
  })

  // Rodada de ajuste 1 do AG7: com um '$' solto antes, o 'R$' fechava a fórmula ('dólar ($)
  // ou real (R$)' perdia os cifrões) e a referência de planilha fora de crases ('$A:$C',
  // '$HOME/$USER') virava fórmula em itálico.
  // Laço em vez de it.each: o título do it.each troca '$5' por 'undefined'.
  for (const [src, prev, why] of [
    ['$) ou real (R$).', '(', "'dólar ($) ou real (R$)': ')' não começa fórmula"],
    ['$/h e R$/h', ' ', "'$/h': '/' não começa fórmula"],
    ['$, ou R$.', ' ', "'$,': ',' não começa fórmula"],
    ['$5 para R$ 10', ' ', "'de $5 para R$ 10': o '$' de moeda não fecha antes de preço"],
    ['$5 + taxa para R$10', ' ', "'R$10' antes de número"],
    ['$US) ou real (R$)', '(', "'(US) ... (R$)': moeda sem sinal de conta"],
    ['$US) = real (R$)', '(', "'(US) = ... (R$)': parêntese que fecha antes de abrir"],
    ['$A:$C;2;0)', ';', "'PROCV(A2;$A:$C;2;0)': letra logo depois do '$' de fechar"],
    ['$A:$A)', '(', "'=SOMA($A:$A)'"],
    ['$HOME/$USER', ' ', "'echo $HOME/$USER'"],
    ['$x$y', ' ', 'letra logo depois do $ de fechar'],
    ['$$x$$y', ' ', 'letra logo depois do $$ de fechar'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) não é fórmula: ${why}`, () => {
      expect(findInlineMath(src, prev)).toBeNull()
    })
  }

  it.each([
    ['$V = I \\cdot R$', 'V = I \\cdot R'],
    ['$R$ do fio', 'R'],
    ['$R_1 + R$)', 'R_1 + R'],
    ['$(a + b) \\cdot R$', '(a + b) \\cdot R'],
    ['$n$º termo', 'n'],
    ['$x$-ésimo', 'x'],
  ])('%j continua fórmula', (src, tex) => {
    expect(findInlineMath(src, ' ').tex).toBe(tex)
  })

  // Rodada de ajuste 2 do AG7: o 'R$' ainda fechava a fórmula quando o trecho tinha sinal
  // de conta, e a frase de planilha escrita fora de crases ('=$B2*C2 ... em R$') virava
  // fórmula em itálico, sem os espaços e sem os cifrões.
  for (const [src, prev, why] of [
    ['$B2*C2 para ter o valor em R$.', '=', "'digite =$B2*C2 para ter o valor em R$'"],
    ['$B2-C2 (em R$) dá o lucro.', '=', "'=$B2-C2 (em R$)'"],
    ['$C2/12 você tem a parcela mensal em R$.', '=', "'=$C2/12 ... em R$'"],
    ['$A2+B2 e formate a coluna como moeda (R$).', '=', "'=$A2+B2 ... (R$)'"],
    ['$5 + frete, hoje custa R$.', ' ', "'$5 + frete, hoje custa R$': palavra comum antes do 'R$'"],
    ['$3 * 2 em US$, ou seja R$ 30', ' ', "'$3 * 2 em US$': palavra comum antes do 'US$'"],
    ['$5 + é o frete em R$', ' ', 'palavra com acento antes do R$'],
    ['$B2*C2$', '=', "'=$B2*C2$': referência de célula depois do '='"],
    ['$A$1*2$', '+', "'+$A$1*2$': referência absoluta depois do '+'"],
    ['$AB12/R$', '!', "'Planilha1!$AB12/R$'"],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) não é fórmula: ${why}`, () => {
      expect(findInlineMath(src, prev)).toBeNull()
    })
  }

  for (const [src, prev, tex] of [
    ['$V = I \\cdot R$', '=', 'V = I \\cdot R'],
    ['$x^2 + R$', '=', 'x^2 + R'],
    ['$\\frac{U}{R}$ e', ' ', '\\frac{U}{R}'],
    ['$\\sqrt{P \\cdot R}$', ' ', '\\sqrt{P \\cdot R}'],
    ['$R1 + R2$', ' ', 'R1 + R2'],
    ['$R1 + R2$', '(', 'R1 + R2'],
    ['$\\Delta V / R$', ' ', '\\Delta V / R'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) continua fórmula`, () => {
      expect(findInlineMath(src, prev).tex).toBe(tex)
    })
  }

  it('mathStartIndex pula o $ depois de letra, número ou \\ (R$, US$, \\$) e acha o que pode abrir', () => {
    expect(mathStartIndex('custa R$ 10 e US$ 5')).toBe(-1)
    expect(mathStartIndex('R$ 10 e \\$5, depois $x$')).toBe(20)
    expect(mathStartIndex('$x$')).toBe(0)
    expect(mathStartIndex('a $$x$$')).toBe(2)
    expect(mathStartIndex('')).toBe(-1)
  })

  it('o \\$ dentro da fórmula não fecha; a fórmula pode ter quebra de linha simples', () => {
    expect(findInlineMath('$x\\$y$', '').tex).toBe('x\\$y')
    expect(findInlineMath('$a +\nb$', '').tex).toBe('a +\nb')
  })

  it(`fórmula com mais de ${MATH_MAX_CHARS} caracteres não é fórmula`, () => {
    expect(findInlineMath(`$${'x'.repeat(MATH_MAX_CHARS + 1)}$`, '')).toBeNull()
    expect(findInlineMath(`$${'x'.repeat(MATH_MAX_CHARS)}$`, '')).not.toBeNull()
  })

  // Pendência do AG7 (fase4-pre, AGpend): o '$' de moeda ('R$', 'US$') ainda fechava a
  // fórmula quando o trecho começava com número (ou sinal e número), tinha sinal de conta e
  // nenhuma palavra minúscula: a frase de preço, de câmbio ou de planilha virava fórmula.
  for (const [src, prev, why] of [
    ['$10*3 (R$).', ' ', "'o kit sai por $10*3 (R$).': preço com conta"],
    ['$1 = R$.', ' ', "'Cotação: $1 = R$.': câmbio"],
    ['$1=R$.', ' ', "'$1=R$.': câmbio sem espaço"],
    ['$1,00 = R$ e o euro', ' ', "'US$ 1 ... $1,00 = R$ e o euro': câmbio"],
    ['$-5 + 2 = R$.', ' ', "'saldo de $-5 + 2 = R$.': sinal e número"],
    ['$$ -5 + 2 = R$$', ' ', 'sinal e número no destaque'],
    ['$100 * 1,1 (US$).', '(', "'($100 * 1,1 (US$))'"],
    ['$2,5*4=R$', ' ', "'$2,5*4=R$': planilha"],
    ['$10 + 20 = 30 R$', '', 'começo do parágrafo'],
    ['$(10 + 5) * 2 R$.', ' ', 'parêntese e número'],
    ['$$10 + 5 R$$', ' ', "'$$10 + 5 R$$': destaque com moeda"],
    ['$1 + IOF (R$).', ' ', 'sigla maiúscula antes do R$'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) não é fórmula: ${why}`, () => {
      expect(findInlineMath(src, prev)).toBeNull()
    })
  }

  for (const [src, prev, tex] of [
    ['$x^2$', ' ', 'x^2'],
    ['$$\\frac{a}{b}$$', ' ', '\\frac{a}{b}'],
    ['$2\\pi R$', ' ', '2\\pi R'],
    ['$2 \\cdot R$', ' ', '2 \\cdot R'],
    ['$10^3 R$', ' ', '10^3 R'],
    ['$3 + 2x$', ' ', '3 + 2x'],
    ['$R_1 + R$', '(', 'R_1 + R'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) continua fórmula`, () => {
      expect(findInlineMath(src, prev).tex).toBe(tex)
    })
  }

  // Ajuste 1 do AGpend: a regra valia só para o trecho que começa com número e para a sigla
  // toda em maiúsculas depois de espaço ou sinal. Planilha com referência de célula no começo,
  // sigla colada no número e moeda que não é toda em maiúsculas ainda viravam fórmula.
  for (const [src, prev, why] of [
    ['$B2*C2=R$ e pronto.', ' ', "'Na célula, $B2*C2=R$ e pronto.': planilha"],
    ['$A1*2 = R$ final.', ' ', "'Na planilha, $A1*2 = R$ final.': planilha"],
    ['$AB12 + C3 = US$ no fim', ' ', 'planilha em dólar'],
    ['$1 = 5,20R$ hoje.', ' ', "'Câmbio $1 = 5,20R$ hoje.': sigla colada no número"],
    ['$1=5R$', ' ', 'câmbio colado'],
    ['$10*3 = Kz$', ' ', "'$10*3 = Kz$': moeda com minúscula"],
    ['$10*3 = kr$', ' ', "'$10*3 = kr$': moeda em minúsculas"],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) não é fórmula: ${why}`, () => {
      expect(findInlineMath(src, prev)).toBeNull()
    })
  }

  for (const [src, prev, tex] of [
    ['$2x$', ' ', '2x'],
    ['$10 = x$', ' ', '10 = x'],
    ['$10 cm$', ' ', '10 cm'],
    ['$H2O$', ' ', 'H2O'],
    ['$CO2 + H2O$', ' ', 'CO2 + H2O'],
    ['$x^2$', '', 'x^2'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) continua fórmula (variável, medida, química)`, () => {
      expect(findInlineMath(src, prev).tex).toBe(tex)
    })
  }

  // Ajuste 2 do AGpend: o '$' de moeda ainda fechava a "fórmula" de planilha e de câmbio que
  // não começa com número nem com célula (função de planilha, nome de coluna, '$US'); e a
  // unidade de medida com maiúscula ('Hz', 'kW', 'mA', 'kΩ') tinha virado moeda.
  for (const [src, prev, why] of [
    ['$SOMA(B2:B5) = R$ no fim.', ' ', "'Use $SOMA(B2:B5) = R$ no fim.': função de planilha"],
    ['$MEDIA(A1:A3) = R$.', ' ', 'função de planilha com intervalo'],
    ['$SOMA(B2:B5)*2 = R$.', ' ', 'função de planilha com conta'],
    ['$US 10 * 5,2 = R$ hoje.', ' ', "'O custo $US 10 * 5,2 = R$ hoje.': '$US'"],
    ['$USD = 5,20 BRL$.', ' ', 'câmbio com código de moeda'],
    ['$1 USD = 5,20 BRL$.', ' ', 'câmbio com número e código de moeda'],
    ['$PU*3 = R$.', ' ', 'nome de coluna (preço unitário)'],
    ['$QTD*PRECO = R$.', ' ', 'nomes de coluna'],
    ['$1 + 1 = R$ e mais $2 + 2 = R$', ' ', "'$1' ... 'R$' duas vezes na frase"],
    ['$10 = KZ$', ' ', 'sigla da moeda em maiúsculas'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) não é fórmula: ${why}`, () => {
      expect(findInlineMath(src, prev)).toBeNull()
    })
  }

  for (const [src, prev, tex] of [
    ['$4,7 kΩ$', ' ', '4,7 kΩ'],
    ['$60 Hz$', ' ', '60 Hz'],
    ['$5 mA$', ' ', '5 mA'],
    ['$100 kW$', ' ', '100 kW'],
    ['$1 MHz$', ' ', '1 MHz'],
    ['$1 kΩ + 2 kΩ = 3 kΩ$', ' ', '1 kΩ + 2 kΩ = 3 kΩ'],
    ['$10 V + 5 V = 15 V$', ' ', '10 V + 5 V = 15 V'],
    ['$10 kg$', ' ', '10 kg'],
    ['$\\Delta V = R$', ' ', '\\Delta V = R'],
    ['$V_{CC} = R$', ' ', 'V_{CC} = R'],
  ]) {
    it(`${JSON.stringify(src)} (antes: ${JSON.stringify(prev)}) continua fórmula (unidade de medida, grandeza)`, () => {
      expect(findInlineMath(src, prev).tex).toBe(tex)
    })
  }

  it("'$' colado em letra nunca abre, nem o segundo de um '$$' ('R$$5' é o 'R$5' com cifrão a mais)", () => {
    expect(mathStartIndex('custa R$$5 + 2$ hoje')).toBe(-1)
    expect(mathStartIndex('US$$x$ e $y$')).toBe(9)
    expect(mathStartIndex('a $$x$$')).toBe(2)
  })
})

// Subetapa Atx da fase 4 (pendência do AG7 passada à trilha A): em vez de mais heurística de
// preço, câmbio e planilha, uma regra simples: o '$' colado numa sigla de moeda (R$, US$, A$,
// C$...) nunca abre nem fecha fórmula; só o trecho que é a própria sigla ('$R$') e o trecho
// com comando de barra, ^ ou _ fecham nela. Antes, os nove primeiros casos abaixo viravam
// fórmula em itálico, sem os espaços e sem o cifrão.
describe('[UC-CONTEUDO-201] cifrão de dinheiro: sigla de moeda colada no $ nunca abre nem fecha fórmula', () => {
  const VIRAVAM_FORMULA = ['$=10*2 R$', '$= 5 + 5 = R$', '$*3 + 1 = R$', '$>10 - 2 = R$', '$×2 + 1 = R$', '$10 * 3R$', '$a1*b1=R$', '$R1*2 = R$', '$x*2=R$']
  for (const src of VIRAVAM_FORMULA) {
    it(`${JSON.stringify(src)} não é fórmula (no começo do parágrafo e depois de espaço)`, () => {
      expect(findInlineMath(src, '')).toBeNull()
      expect(findInlineMath(src, ' ')).toBeNull()
      expect(findInlineMath(`${src}.`, '(')).toBeNull()
    })
  }

  it('no leitor, os mesmos trechos ficam como texto, com os cifrões e os espaços', () => {
    for (const src of VIRAVAM_FORMULA) {
      const markdown = `Na planilha, ${src} no fim.`
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula, em'), src).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
      expect(leitor.textContent).toContain(src)
    }
  })

  for (const [src, tex] of [
    ['$x^2$', 'x^2'],
    ['$V = I \\cdot R$', 'V = I \\cdot R'],
    ['$60 Hz$', '60 Hz'],
    ['$x^2 + R$', 'x^2 + R'],
    ['$R_1 + R$', 'R_1 + R'],
    ['$R$', 'R'],
    ['$A$', 'A'],
    ['$C$', 'C'],
    ['$10 V + 5 V = 15 V$', '10 V + 5 V = 15 V'],
    ['$4,7 kΩ$', '4,7 kΩ'],
  ]) {
    it(`${JSON.stringify(src)} continua fórmula`, () => {
      expect(findInlineMath(src, ' ').tex).toBe(tex)
    })
  }

  // Mudança de comportamento em relação ao AG7 (UC-CONTEUDO-004): o trecho só de letras
  // soltas terminado em R, A ou C, sem comando, era fórmula e agora é texto; escrito com o
  // comando (ou com a letra entre chaves), continua fórmula.
  for (const [antes, comComando] of [
    ['$V = I R$', '$V = I \\cdot R$'],
    ['$U/R$', '$\\frac{U}{R}$'],
    ['$2R$', '$2 \\cdot R$'],
    ['$a = 2R$', '$a = 2{R}$'],
    ['$-x + R$', '$-x + {R}$'],
    ['$R1 + R2 = R$', '$R_1 + R_2 = R$'],
    ['$10 A + 5 A = 15 A$', '$10\\,\\mathrm{A} + 5\\,\\mathrm{A} = 15\\,\\mathrm{A}$'],
  ]) {
    it(`${JSON.stringify(antes)} passa a ser texto; ${JSON.stringify(comComando)} é fórmula`, () => {
      expect(findInlineMath(antes, ' ')).toBeNull()
      expect(findInlineMath(comComando, ' ').tex).toBe(comComando.slice(1, -1))
    })
  }

  // A outra metade da mudança em relação ao AG7 (UC-CONTEUDO-004), registrada no ajuste 2 da
  // revisão: a trava genérica das siglas (uma a três maiúsculas depois de espaço ou parêntese,
  // que só deixava fechar com sinal de conta, sem palavra comum e sem preço logo depois) saiu.
  // A sigla que não é moeda da lista não trava mais o cifrão: esses trechos eram texto e agora
  // são fórmula (S, B e N também são grandeza ou unidade: entropia, campo, newton).
  for (const [src, tex] of [
    ['$x S$', 'x S'],
    ['$10 B$', '10 B'],
    ['$x N$', 'x N'],
    ['$x = ABC$ 10', 'x = ABC'],
  ]) {
    it(`${JSON.stringify(src)} era texto e passa a ser fórmula (a sigla não é moeda da lista)`, () => {
      expect(findInlineMath(src, ' ').tex).toBe(tex)
    })
  }

  it("'$' depois de letra nunca abre (R$, US$, A$, C$), nem o segundo de um '$$'", () => {
    for (const prev of ['R', 'S', 'A', 'C']) expect(findInlineMath('$x^2$', prev)).toBeNull()
    expect(mathStartIndex('R$ 10, US$ 5, A$ 7 e C$ 9')).toBe(-1)
  })

  it('currencySignBefore: a sigla de moeda colada no fim do texto, ou vazio', () => {
    expect(['=10*2 R', '10 * 3R', 'a1*b1=R', 'x*2=US', '1 = 5,20 BRL', 'kit A', 'C'].map(currencySignBefore)).toEqual(['R', 'R', 'R', 'US', 'BRL', 'A', 'C'])
    expect(['60 Hz', '4,7 kΩ', 'IR', 'x', 'V = I \\cdot R2', '', 'SOMA', 'T = 25 °C', 'T = 25 ºC'].map(currencySignBefore)).toEqual(['', '', '', '', '', '', '', '', ''])
  })

  // Ajuste 1 da revisão: a exceção do trecho só da sigla vale só para a letra solta ('$R$' é
  // a resistência, '$A$' o ponto); '$US$' e '$BRL$' voltam a ser texto, como antes do Atx.
  it("o trecho só da sigla de duas ou mais letras ('$US$', '$BRL$') é dinheiro: texto, também no leitor", () => {
    for (const src of ['$US$', '$BRL$', '$USD$', '$Kz$']) {
      expect(findInlineMath(src, ' '), src).toBeNull()
      const leitor = parse(markdownToHtml(`Preço ${src} 10.`, { leitor: true }))
      expect(leitor.querySelector('math, code.formula'), src).toBeNull()
      expect(leitor.textContent).toContain(`Preço ${src} 10.`)
    }
    for (const src of ['$R$', '$A$', '$C$']) expect(findInlineMath(src, ' ').tex).toBe(src.slice(1, -1))
  })

  it("o '°C' do grau Celsius não é o C$ do dólar canadense: '$T = 25 °C$' é fórmula", () => {
    for (const src of ['$T = 25 °C$', '$\\Delta T = 10 °C$', '$T = 25 ºC$']) {
      expect(findInlineMath(src, ' ').tex, src).toBe(src.slice(1, -1))
      expect(ambiguousDollarSpans(`A temperatura é ${src}.`)).toEqual([])
    }
    expect(parse(markdownToHtml('A temperatura é $T = 25 °C$.', { leitor: true })).querySelector('math')).not.toBeNull()
    // O C$ colado em outra coisa continua dinheiro.
    expect(findInlineMath('$x*2 = C$', ' ')).toBeNull()
  })
})

describe('[UC-PACOTE-201] cifrão ambíguo: trechos entre cifrões que parecem dinheiro (ambiguousDollarSpans)', () => {
  it('cada um dos nove casos é ambíguo (o leitor mostra como texto)', () => {
    for (const src of ['$=10*2 R$', '$= 5 + 5 = R$', '$*3 + 1 = R$', '$>10 - 2 = R$', '$×2 + 1 = R$', '$10 * 3R$', '$a1*b1=R$', '$R1*2 = R$', '$x*2=R$']) {
      expect(ambiguousDollarSpans(`Na planilha, ${src} no fim.`)).toEqual([{ trecho: src, formula: false }])
    }
  })

  it('preço com cifrão solto e R$ na mesma frase; fórmula com palavra de dinheiro', () => {
    expect(ambiguousDollarSpans('O preço foi de $5 para R$ 10 e o kit, $10 reais + 5$.')).toEqual([
      { trecho: '$5 para R$', formula: false },
      { trecho: '$10 reais + 5$', formula: true },
    ])
  })

  it('fórmula de verdade, preço sem cifrão solto, \\$ e planilha não são ambíguos', () => {
    for (const text of [
      'A área é $x^2$ e a lei de Ohm, $V = I \\cdot R$, com $R$ em ohms; o kit custa R$ 30 (US$ 6).',
      'Custa R$ 10 e R$ 20, ou R$10,00 e US$ 5; de $5 a $10.',
      'O kit sai por \\$10 * 3 R$ hoje.',
      'Na célula D2, digite =$B2*C2 e veja =$A$1.',
      'Resistor de $4,7 kΩ$ na rede de $60 Hz$; $P = 10 \\text{ reais}$.',
    ]) expect(ambiguousDollarSpans(text), text).toEqual([])
  })

  it('não atravessa crase nem linha em branco; no máximo `max` trechos; linha longa em tempo linear', () => {
    expect(ambiguousDollarSpans('Use `$x` e depois R$ 5.')).toEqual([])
    expect(ambiguousDollarSpans('Custa $5\n\npara R$ 10.')).toEqual([])
    expect(ambiguousDollarSpans('$1 = R$ e $2 = R$ e $3 = R$', { max: 2 })).toHaveLength(2)
    const longo = `${'$1 x '.repeat(20000)}R$`
    const inicio = performance.now()
    ambiguousDollarSpans(longo)
    expect(performance.now() - inicio).toBeLessThan(2000)
  })
})

describe('[UC-CONTEUDO-004] parágrafo de fórmula em destaque (findBlockMath)', () => {
  it('$$ em linhas próprias, com a fórmula no meio, até o fim da linha do $$ de fechar', () => {
    expect(findBlockMath('$$\n\\frac{a}{b}\n$$\nresto')).toEqual({ raw: '$$\n\\frac{a}{b}\n$$\n', tex: '\n\\frac{a}{b}\n' })
    expect(findBlockMath('   $$x$$')).toEqual({ raw: '   $$x$$', tex: 'x' })
  })

  it('texto depois do $$, linha em branco, recuo de código ou cifrão dentro: não é bloco', () => {
    expect(findBlockMath('$$x$$ e texto')).toBeNull()
    expect(findBlockMath('$$\nx\n\ny\n$$')).toBeNull()
    expect(findBlockMath('    $$x$$')).toBeNull()
    expect(findBlockMath('$$ R$ 10 $$')).toBeNull()
    expect(findBlockMath('$$\n$$')).toBeNull()
  })
})

describe('[UC-CONTEUDO-004] LaTeX (subconjunto) para MathML (texToMathml)', () => {
  it('potência, índice e os dois juntos', () => {
    expect(texToMathml('x^2')).toBe('<math><msup><mi>x</mi><mn>2</mn></msup></math>')
    expect(texToMathml('a_{n+1}')).toBe('<math><msub><mi>a</mi><mrow><mi>n</mi><mo>+</mo><mn>1</mn></mrow></msub></math>')
    expect(texToMathml('a_1^2')).toBe('<math><msubsup><mi>a</mi><mn>1</mn><mn>2</mn></msubsup></math>')
    expect(texToMathml("f'(x)")).toBe('<math><msup><mi>f</mi><mo>′</mo></msup><mo>(</mo><mi>x</mi><mo>)</mo></math>')
  })

  it('fração, raiz quadrada e raiz n-ésima (com e sem chaves)', () => {
    expect(texToMathml('\\frac{a}{b}')).toBe('<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>')
    expect(texToMathml('\\frac12')).toBe('<math><mfrac><mn>1</mn><mn>2</mn></mfrac></math>')
    expect(texToMathml('\\sqrt{x}')).toBe('<math><msqrt><mi>x</mi></msqrt></math>')
    expect(texToMathml('\\sqrt[3]{8}')).toBe('<math><mroot><mn>8</mn><mn>3</mn></mroot></math>')
  })

  it('letras gregas, sinais e números com vírgula decimal', () => {
    const math = parseMath(texToMathml('\\Delta V = 3,14 \\cdot r \\times 2 \\pm \\alpha \\le \\beta \\ge \\gamma \\neq \\infty - 1'))
    expect(Array.from(math.querySelectorAll('mo')).map((mo) => mo.textContent)).toEqual(['=', '⋅', '×', '±', '≤', '≥', '≠', '−'])
    expect(Array.from(math.querySelectorAll('mi')).map((mi) => mi.textContent)).toEqual(['Δ', 'V', 'r', 'α', 'β', 'γ', '∞'])
    expect(math.querySelector('mi').getAttribute('mathvariant')).toBe('normal')
    expect(Array.from(math.querySelectorAll('mn')).map((mn) => mn.textContent)).toEqual(['3,14', '2', '1'])
  })

  it('somatório e limite com limites embaixo e em cima; integral com índices', () => {
    expect(tags(parseMath(texToMathml('\\sum_{i=1}^{n} i')))).toEqual(['munderover', 'mo', 'mrow', 'mi', 'mo', 'mn', 'mi', 'mi'])
    expect(parseMath(texToMathml('\\sum_{i=1}^{n} i')).querySelector('mo').textContent).toBe('∑')
    expect(tags(parseMath(texToMathml('\\int_0^1 x\\,dx'))).slice(0, 4)).toEqual(['msubsup', 'mo', 'mn', 'mn'])
    expect(tags(parseMath(texToMathml('\\lim_{x \\to 0} x'))).slice(0, 2)).toEqual(['munder', 'mo'])
  })

  it('\\text vira mtext com o texto como foi escrito (acentos e espaços), sem HTML', () => {
    const math = parseMath(texToMathml('\\text{área <b>total</b>} = \\pi r^2'))
    expect(math.querySelector('mtext').textContent).toBe('área <b>total</b>')
    expect(math.querySelector('b')).toBeNull()
  })

  it('\\left e \\right, acentos, \\mathbb e \\operatorname', () => {
    expect(texToMathml('\\left( x \\right)')).toBe('<math><mrow><mo fence="true" stretchy="true">(</mo><mi>x</mi><mo fence="true" stretchy="true">)</mo></mrow></math>')
    expect(tags(parseMath(texToMathml('\\vec{v}')))).toEqual(['mover', 'mi', 'mo'])
    expect(parseMath(texToMathml('x \\in \\mathbb{R}')).lastElementChild.textContent).toBe('ℝ')
    expect(parseMath(texToMathml('\\operatorname{sen} x')).querySelector('mi').textContent).toBe('sen')
  })

  it('fórmula em destaque leva display="block"', () => {
    expect(texToMathml('x', { display: true })).toBe('<math display="block"><mi>x</mi></math>')
  })

  it.each([
    ['\\foo{x}', 'comando desconhecido'],
    ['a & b', 'alinhamento'],
    ['a \\\\ b', 'quebra de linha'],
    ['\\begin{matrix} a \\end{matrix}', 'ambiente'],
    ['{a', 'chave sem fechar'],
    ['a}', 'chave sobrando'],
    ['x^2^3', 'expoente duplo'],
    ['\\frac{a}', 'falta argumento'],
    ['\\left( a', '\\left sem \\right'],
    ['\\mathbb{X}', '\\mathbb fora da lista'],
    ['', 'vazia'],
  ])('%j não vira MathML pela metade (%s): texToMathml devolve null', (tex) => {
    expect(texToMathml(tex)).toBeNull()
  })

  it('fórmula aninhada demais ou longa demais também não (sem estourar a pilha)', () => {
    expect(texToMathml(`${'{'.repeat(60)}x${'}'.repeat(60)}`)).toBeNull()
    expect(texToMathml('\\sqrt'.repeat(300) + 'x')).toBeNull()
    expect(texToMathml('x'.repeat(MATH_MAX_CHARS + 1))).toBeNull()
  })
})

describe('[UC-CONTEUDO-004] formulaHtml: MathML ou o LaTeX original em code.formula', () => {
  it('fórmula entendida sai como MathML', () => {
    expect(formulaHtml('x^2')).toBe('<math><msup><mi>x</mi><mn>2</mn></msup></math>')
  })

  it('fórmula não entendida sai como <code class="formula"> com o LaTeX escapado', () => {
    const html = formulaHtml(' \\foo{<img src=x onerror=alert(1)>} ')
    expect(html).toBe('<code class="formula">\\foo{&lt;img src=x onerror=alert(1)&gt;}</code>')
  })
})
