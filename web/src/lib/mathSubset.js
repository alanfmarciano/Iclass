// Fórmulas das apostilas em MathML, sem pacote (fase 4, AG7; CRIT-10, D10 e contrato
// C-G3-1 do G3, G3-S6 do desenho).
//
// O material técnico tem fórmulas simples (potência, fração, raiz, somatório, unidades) e
// o leitor mostrava '$x^2$' como texto. Chrome/Edge 109+, Firefox e Safari desenham MathML
// sem nada a mais, e o leitor de tela lê a fórmula. Aqui fica:
// - a regra do cifrão (findInlineMath, findBlockMath), que decide o que é fórmula no texto;
// - o conversor de um subconjunto do LaTeX para MathML (texToMathml);
// - formulaHtml, que o markdownToHtml do modo leitor chama para cada fórmula.
// Se um dia entrar o KaTeX (pergunta 4 do Alan), a troca fica só dentro deste arquivo.
//
// Regra do cifrão (a do pandoc, com travas a mais para o "R$" e para a planilha):
// - '$' abre só se o caractere de antes não for letra nem número (o "R$10" e o "US$5" não
//   abrem) e o de depois não for espaço (o "R$ 10" não abre) nem um sinal que nenhuma
//   fórmula tem no começo: ) ] } , . ; : ! ? / % (o "dólar ($)" e o "$/h" não abrem);
// - '$' fecha só se o caractere de antes não for espaço nem '\' e o de depois não for
//   letra nem número (em "custa $5 e $10", o segundo '$' não fecha; o "$A:$C" e o
//   "$HOME/$USER" de fora das crases também não); diferente do pandoc, o primeiro '$'
//   depois do de abrir tem de fechar, senão não há fórmula (o '$A$1' do Excel escrito fora
//   de crases nunca vira fórmula com um '$' de linhas abaixo);
// - o '$' de moeda (uma a três maiúsculas coladas nele depois de espaço ou parêntese, como
//   em "para R$", "(US$") fecha só quando a fórmula tem sinal de conta (\ ^ _ = + - * /
//   < > { }), parênteses que abrem antes de fechar, nenhuma palavra comum (duas ou mais
//   minúsculas seguidas fora de um comando \) e não vem um número logo depois ("de $5
//   para R$ 10", "dólar ($US) ou real (R$)" e "=$B2*C2 para ter o valor em R$" ficam
//   texto; "$V = I R$" e "$U/R$" são fórmula);
// - o '$' colado numa sigla de moeda (CURRENCY_SIGNS: "R$", "US$", "Kz$", "BRL$"; a letra
//   solta que também é unidade ou grandeza, como A, C, S, V, fica de fora) nunca fecha o
//   trecho que tem palavra ou sigla de duas ou mais letras ("$SOMA(B2:B5) = R$",
//   "$PU*3 = R$", "$QTD*PRECO = R$", "$US 10 * 5,2 = R$", "$USD = 5,20 BRL$"), que começa
//   com número ou sinal e número ("o kit sai por $10*3 (R$)", "$1 = R$", "$-5 + 2 = R$",
//   "$1 = 5,20 R$") ou com referência de célula ("$B2*C2=R$"): é preço, câmbio ou planilha.
//   A sigla colada no número só conta com igualdade no trecho ("$2R$" é o dobro de R e
//   "$1 = 5,20R$" é câmbio), e a que também é a letra das "células" do trecho é a grandeza
//   ("$R1 + R2 = R$"). Só fecha quando o trecho tem cara de LaTeX, com comando \, ^ ou _
//   ("$2\pi R$", "$10^3 R$"). O trecho só de letras soltas e números ("$V = I R$",
//   "$x*2=R$") segue a regra do '$' de moeda de cima: a fórmula de verdade e a planilha
//   escrita com variável têm a mesma cara. A unidade de medida não é moeda: "$60 Hz$",
//   "$4,7 kΩ$", "$100 kW$", "$10 cm$" e "$1 kΩ + 2 kΩ = 3 kΩ$" são fórmula;
// - '$' colado em letra nunca abre, nem o segundo cifrão de um '$$' ("R$$5" é o "R$5"
//   com um cifrão a mais);
// - depois de um sinal de conta de planilha (= + - * / ^ & ; : ! < >), o '$' seguido de
//   referência de célula (uma a três maiúsculas e número, como em "=$B2*C2" e "=$A$1")
//   não abre: é a planilha escrita fora de crases;
// - '$$...$$' é fórmula em destaque (display); '\$' é um cifrão escrito;
// - a fórmula não atravessa parágrafo (linha em branco) nem tem crase dentro (código entre
//   crases ganha sempre do cifrão), e tem no máximo MATH_MAX_CHARS caracteres.
//
// Subconjunto do LaTeX: letras, números e sinais; ^ e _ (com ou sem chaves); { } para
// agrupar; \frac (e \dfrac, \tfrac); \sqrt e \sqrt[n]; letras gregas; \cdot, \times, \div,
// \pm, \mp, \le, \ge, \neq, \approx, \equiv, \infty, setas e afins; \sum, \prod, \int,
// \lim, \max e \min com limites; \sin, \cos, \log e as outras funções; \text, \mathrm,
// \operatorname e \mathbb (R, N, Z, Q, C); \left e \right; \bar, \overline, \vec e \hat;
// espaços \, \: \; \quad \qquad. O que o conversor não entende (\begin, &, \\, comando
// desconhecido) não vira MathML pela metade: sai como <code class="formula"> com o LaTeX
// que o professor escreveu, para ele ver e o aluno ler.
//
// O MathML sai como texto HTML com todo o texto escapado (nunca HTML do material), e o
// markdownToHtml ainda passa o resultado pelo DOMPurify com o perfil MathML do modo leitor.

export const MATH_MAX_CHARS = 2000
export const FORMULA_CLASS = 'formula'
const MAX_DEPTH = 40

const WORD_CHAR_RE = /[\p{L}\p{N}]/u
const DIGIT_RE = /[0-9]/
const SPACE_RE = /\s/
const LETTER_RE = /\p{L}/u

// ---------------------------------------------------------------------------------------
// Regra do cifrão

// Sinais que não começam fórmula: quem escreve "dólar ($)" ou "$/h" fala da moeda.
const NOT_FORMULA_START = ')]},.;:!?/%'
// Moeda colada no '$' de fechar: "para R$", "(US$", "em C$".
const CURRENCY_END_RE = /[\s([{"'“‘,;:]\p{Lu}{1,3}$/u
const MATH_SIGNAL_RE = /[\\^_=+\-*/<>{}]/
// Sigla de moeda colada no '$' de fechar: uma a três letras depois de qualquer coisa que
// não seja letra ("=R$", "*US$", " R$", "= Kz$", "5,20R$"), se for uma das siglas de
// CURRENCY_SIGNS. O 'R' é a única letra solta da lista: A (ampere), C, S, N, J, T, U e V são
// também unidade ou grandeza ("$10 A + 5 A = 15 A$" é fórmula). Unidade com minúscula
// ("Hz", "kW", "mA", "kΩ", "cm") nunca é moeda.
const CURRENCY_TOKEN_END_RE = /(^|[^\p{L}_\\])(\p{L}{1,3})$/u
const CURRENCY_SIGNS = new Set([
  'R', 'US', 'AU', 'CA', 'NZ', 'HK', 'SG', 'NT', 'MX', 'Mex', 'RD', 'Bs', 'Kz', 'KZ', 'kr', 'KR',
  'USD', 'BRL', 'EUR', 'AUD', 'CAD', 'NZD', 'HKD', 'SGD', 'MXN', 'ARS', 'CLP', 'COP', 'UYU',
  'PYG', 'BOB', 'PEN', 'GBP', 'JPY', 'CNY', 'AOA', 'MZN', 'CVE',
])
// Palavra ou sigla de duas letras ou mais ("SOMA", "PU", "QTD", "US"): na fórmula as letras
// são soltas ("V = I R") ou vêm de comando \ (que sai antes de procurar).
const LETTER_RUN_RE = /\p{L}{2,}/u
const NUMBER_START_RE = /^[\s([{]*[+\-−±]?\s*[0-9]/
const CELL_START_RE = /^[\s([{]*[=+\-]?\s*\p{Lu}{1,3}[0-9]/u
const TEX_EVIDENCE_RE = /\\[a-zA-Z]|[\^_]/
const PRICE_AFTER_RE = /^[ \t\u00a0]*[0-9]/
// Palavra comum dentro da "fórmula" ("para", "em", "frete"): os comandos (\cdot, \frac)
// saem antes de procurar.
const TEX_COMMAND_RE = /\\[a-zA-Z]+/g
const COMMON_WORD_RE = /\p{Ll}{2,}/u
// Referência de célula logo depois do '$' ("$B2", "$AB$12") e os sinais de fórmula de
// planilha que vêm antes dela ("=$B2", "+$C3", "!$A$1").
const SHEET_PREV = '=+-*/^&;:!<>'
const CELL_REF_RE = /^\p{Lu}{1,3}\$?[0-9]/u

function canOpen(prevChar, rest, display) {
  const nextChar = rest.charAt(0)
  if (prevChar && WORD_CHAR_RE.test(prevChar)) return false
  if (prevChar === '\\' || !nextChar) return false
  if (!display && prevChar && SHEET_PREV.includes(prevChar) && CELL_REF_RE.test(rest)) return false
  if (NOT_FORMULA_START.includes(nextChar)) return false
  // Em destaque ($$ x $$), a fórmula pode ter espaço junto do cifrão, como no pandoc.
  return display || !SPACE_RE.test(nextChar)
}

// Parênteses e colchetes que fecham antes de abrir: "US) ou real (R" é texto.
function bracketsOpenFirst(tex) {
  let depth = 0
  for (const char of tex) {
    if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') {
      if (depth === 0) return false
      depth -= 1
    }
  }
  return true
}

// O trecho entre os cifrões é preço, câmbio ou planilha que termina na sigla da moeda.
function endsInCurrency(tex) {
  const match = CURRENCY_TOKEN_END_RE.exec(tex)
  if (!match) return false
  const [, before, token] = match
  if (!CURRENCY_SIGNS.has(token)) return false
  if (TEX_EVIDENCE_RE.test(tex)) return false
  // "$SOMA(B2:B5) = R$", "$PU*3 = R$", "$US 10 * 5,2 = R$", "$USD = 5,20 BRL$".
  if (LETTER_RUN_RE.test(tex)) return true
  if (NUMBER_START_RE.test(tex)) {
    // Sigla colada no número ("5,20R$") só com igualdade no trecho: "$2R$" é o dobro de R.
    return DIGIT_RE.test(before) ? tex.includes('=') : true
  }
  if (!CELL_START_RE.test(tex)) return false
  // "$R1 + R2 = R$" é a fórmula da resistência: a sigla do fim é a letra das "células".
  return !new RegExp(`(?:^|[^\\p{L}])${token}[0-9]`, 'u').test(tex)
}

function canClose(src, index, width) {
  const before = src.charAt(index - 1)
  const after = src.charAt(index + width)
  if (!before || before === '\\') return false
  if (width === 1 && SPACE_RE.test(before)) return false
  // Letra ou número logo depois: "$A:$C". O ordinal "$n$º" fecha.
  if (after && WORD_CHAR_RE.test(after) && !'ºª'.includes(after)) return false
  const tex = src.slice(width, index)
  // Preço, câmbio ou planilha que termina na moeda: "$10*3 (R$)", "$1=R$", "$B2*C2=R$".
  if (endsInCurrency(tex)) return false
  if (!CURRENCY_END_RE.test(tex)) return true
  // '$' de moeda: só fecha com cara de conta, e nunca antes de um preço.
  if (PRICE_AFTER_RE.test(src.slice(index + width))) return false
  if (COMMON_WORD_RE.test(tex.replace(TEX_COMMAND_RE, ' '))) return false
  return MATH_SIGNAL_RE.test(tex) && bracketsOpenFirst(tex)
}

function acceptableTex(tex) {
  if (!tex.trim() || tex.length > MATH_MAX_CHARS) return false
  if (tex.includes('`')) return false
  return !/\n[ \t]*\n/.test(tex)
}

// Fórmula no começo de `src` (que começa com '$'). `prevChar` é o caractere do texto logo
// antes do '$' ('' no começo do parágrafo). Devolve { raw, tex, display } ou null.
export function findInlineMath(src, prevChar = '') {
  const text = String(src || '')
  if (text.charAt(0) !== '$') return null
  const display = text.charAt(1) === '$'
  const width = display ? 2 : 1
  if (display && text.charAt(2) === '$') return null
  if (!canOpen(prevChar, text.slice(width, width + 8), display)) return null
  const limit = Math.min(text.length, width + MATH_MAX_CHARS + width)
  for (let index = width + 1; index < limit; index += 1) {
    const char = text.charAt(index)
    if (char === '\\') { index += 1; continue }
    if (char === '`') return null
    if (char === '\n' && /^\n[ \t]*\n/.test(text.slice(index))) return null
    if (char !== '$') continue
    if (display) {
      if (text.charAt(index + 1) !== '$') return null
      if (!canClose(text, index, 2)) return null
    } else if (!canClose(text, index, 1)) {
      // Um '$' que não fecha não fica dentro da fórmula: o '=B2*(1+$H$1)' de uma linha e o
      // '$H#1' da linha de baixo não viram fórmula juntos.
      return null
    }
    const tex = text.slice(width, index)
    if (!acceptableTex(tex)) return null
    return { raw: text.slice(0, index + width), tex, display }
  }
  return null
}

// Onde pode começar uma fórmula em `src` (para o start da extensão do marked): o primeiro
// '$' que não vem depois de letra, número ou '\\'. O '$' do 'R$' e do 'US$' é pulado sem
// partir o texto, e o parágrafo com milhares de preços não fica lento. O '$' do começo
// conta sempre (o caractere de antes está fora de `src`).
export function mathStartIndex(src) {
  const text = String(src || '')
  for (let index = text.indexOf('$'); index >= 0; index = text.indexOf('$', index + 1)) {
    const before = text.charAt(index - 1)
    if (index === 0) return index
    // O segundo cifrão de um '$$' abre (é o '$$' de destaque partido pelo start), menos
    // quando o primeiro vem colado em letra ou número: "R$$5" é moeda.
    if (before === '$') {
      if (!WORD_CHAR_RE.test(text.charAt(index - 2))) return index
      continue
    }
    if (before !== '\\' && !WORD_CHAR_RE.test(before)) return index
  }
  return -1
}

// Parágrafo inteiro de fórmula em destaque: '$$', a fórmula (pode ter várias linhas, sem
// linha em branco) e '$$', sozinhos no bloco. Devolve { raw, tex } ou null.
const BLOCK_MATH_RE = /^ {0,3}\$\$(?!\$)([\s\S]+?)\$\$[ \t]*(?:\n|$)/
export function findBlockMath(src) {
  const match = BLOCK_MATH_RE.exec(String(src || ''))
  if (!match) return null
  const tex = match[1]
  if (!acceptableTex(tex) || tex.includes('$')) return null
  return { raw: match[0], tex }
}

// ---------------------------------------------------------------------------------------
// Conversor de LaTeX (subconjunto) para MathML

class Unsupported extends Error {}

function fail(reason) { throw new Unsupported(reason) }

function el(tag, children = [], attrs = null) { return { tag, children, attrs } }
function leaf(tag, text, attrs = null) { return { tag, text, attrs } }

const GREEK_LOWER = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
  varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
}
const GREEK_UPPER = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
}
// Símbolos que são "letras" (mi), sem itálico.
const IDENTIFIERS = { infty: '∞', partial: '∂', nabla: '∇', ell: 'ℓ', hbar: 'ℏ', emptyset: '∅', varnothing: '∅' }
const OPERATORS = {
  cdot: '⋅', times: '×', div: '÷', pm: '±', mp: '∓', ast: '∗', star: '⋆', circ: '∘', bullet: '∙',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼',
  simeq: '≃', cong: '≅', propto: '∝', ll: '≪', gg: '≫', lt: '<', gt: '>',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐',
  Leftrightarrow: '⇔', implies: '⟹', iff: '⟺', mapsto: '↦', uparrow: '↑', downarrow: '↓',
  in: '∈', notin: '∉', ni: '∋', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', setminus: '∖', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧',
  wedge: '∧', lor: '∨', vee: '∨', oplus: '⊕', otimes: '⊗', perp: '⊥', parallel: '∥', angle: '∠',
  triangle: '△', degree: '°', prime: '′', ldots: '…', dots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  colon: ':', mid: '∣', vert: '|', Vert: '‖', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋',
  lceil: '⌈', rceil: '⌉', lbrace: '{', rbrace: '}', therefore: '∴', because: '∵',
}
// Operadores grandes: limites embaixo e em cima (munderover) ou como índices (msubsup).
const BIG_OPERATORS = {
  sum: ['∑', 'limites'], prod: ['∏', 'limites'], coprod: ['∐', 'limites'], bigcup: ['⋃', 'limites'],
  bigcap: ['⋂', 'limites'], int: ['∫', 'indices'], iint: ['∬', 'indices'], iiint: ['∭', 'indices'],
  oint: ['∮', 'indices'],
}
const LIMIT_WORDS = new Set(['lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd'])
const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'coth', 'log', 'ln', 'lg', 'exp', 'arg', 'deg', 'dim', 'ker', 'hom', 'mod', 'Pr',
])
const SPACES = { ',': '0.167em', ':': '0.222em', '>': '0.222em', ';': '0.278em', ' ': '0.25em', quad: '1em', qquad: '2em', enspace: '0.5em', thinspace: '0.167em' }
const ESCAPED_SYMBOLS = { '{': '{', '}': '}', '%': '%', $: '$', '#': '#', '&': '&', _: '_', '|': '‖' }
const ACCENTS = { bar: '¯', overline: '‾', vec: '→', hat: '^', widehat: '^', tilde: '~', widetilde: '~', dot: '˙', ddot: '¨' }
const DOUBLE_STRUCK = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ', H: 'ℍ' }
const TEXT_COMMANDS = new Set(['text', 'textrm', 'textnormal', 'mbox', 'textit', 'textbf'])
const DELIMITERS = new Set(['(', ')', '[', ']', '|', '/', '.', '<', '>'])
const ASCII_OPERATORS = '+-=<>()[]|/,;:!?.*'

class Parser {
  constructor(tex) {
    this.src = tex
    this.pos = 0
    this.depth = 0
  }

  peek() { return this.src.charAt(this.pos) }

  skipSpaces() {
    while (this.pos < this.src.length && SPACE_RE.test(this.peek())) this.pos += 1
  }

  enter() {
    this.depth += 1
    if (this.depth > MAX_DEPTH) fail('fórmula aninhada demais')
  }

  leave() { this.depth -= 1 }

  // Lista de átomos até o fim ou até '}' (que fica para quem chamou).
  parseList(stopAtBrace) {
    this.enter()
    const items = []
    for (;;) {
      this.skipSpaces()
      const char = this.peek()
      if (!char) {
        if (stopAtBrace) fail('chave sem fechar')
        break
      }
      if (char === '}') {
        if (!stopAtBrace) fail('chave sobrando')
        break
      }
      if (char === '\\' && this.src.startsWith('\\right', this.pos) && !LETTER_RE.test(this.src.charAt(this.pos + 6))) {
        if (!this.inLeft) fail('\\right sem \\left')
        break
      }
      items.push(this.parseScripted())
    }
    this.leave()
    return items.filter(Boolean)
  }

  parseGroup() {
    if (this.peek() !== '{') fail('esperava {')
    this.pos += 1
    const items = this.parseList(true)
    if (this.peek() !== '}') fail('chave sem fechar')
    this.pos += 1
    return row(items)
  }

  // Argumento de comando ou de ^ e _: {grupo}, um caractere (um dígito só) ou um comando.
  parseArgument() {
    this.skipSpaces()
    const char = this.peek()
    if (!char) fail('falta argumento')
    if (char === '{') return this.parseGroup()
    if (char === '}' || char === '^' || char === '_' || char === '&') fail('argumento inválido')
    if (DIGIT_RE.test(char)) { this.pos += 1; return leaf('mn', char) }
    this.enter()
    const atom = this.parseAtom()
    this.leave()
    if (atom === null) fail('argumento vazio')
    return atom
  }

  parseScripted() {
    const base = this.parseAtom()
    if (base === null) return null
    let sub = null
    let sup = null
    let primes = 0
    for (;;) {
      this.skipSpaces()
      const char = this.peek()
      if (char === "'") { this.pos += 1; primes += 1; continue }
      if (char === '^') {
        if (sup) fail('expoente duplo')
        this.pos += 1
        sup = this.parseArgument()
        continue
      }
      if (char === '_') {
        if (sub) fail('índice duplo')
        this.pos += 1
        sub = this.parseArgument()
        continue
      }
      break
    }
    if (primes) {
      const mark = leaf('mo', '′'.repeat(primes))
      sup = sup ? row([mark, sup]) : mark
    }
    if (!sub && !sup) return base
    const kind = base.bigKind || 'indices'
    if (kind === 'limites') {
      if (sub && sup) return el('munderover', [base, sub, sup])
      return el(sub ? 'munder' : 'mover', [base, sub || sup])
    }
    if (sub && sup) return el('msubsup', [base, sub, sup])
    return el(sub ? 'msub' : 'msup', [base, sub || sup])
  }

  parseAtom() {
    this.skipSpaces()
    const char = this.peek()
    if (char === '{') return this.parseGroup()
    if (char === '^' || char === '_') {
      // Índice sem base ('^2' no começo): a base é vazia, como no LaTeX.
      return el('mrow')
    }
    if (char === '\\') return this.parseCommand()
    if (char === '&') fail('alinhamento (&) não é aceito')
    if (char === '%') fail('comentário (%) não é aceito')
    if (char === '$') fail('cifrão dentro da fórmula')
    if (char === '#' || char === '~') {
      this.pos += 1
      return char === '~' ? leaf('mspace', '', { width: '0.25em' }) : leaf('mo', '#')
    }
    if (DIGIT_RE.test(char)) return this.parseNumber()
    this.pos += 1
    if (char === '-') return leaf('mo', '−')
    if (char === "'") return leaf('mo', '′')
    if (ASCII_OPERATORS.includes(char)) return leaf('mo', char)
    if (LETTER_RE.test(char)) return leaf('mi', char)
    return leaf('mo', char)
  }

  // 3, 3.14 e 3,14 (decimal brasileiro) são um número só.
  parseNumber() {
    const match = /^[0-9]+(?:[.,][0-9]+)*/.exec(this.src.slice(this.pos))
    this.pos += match[0].length
    return leaf('mn', match[0])
  }

  readCommandName() {
    this.pos += 1
    const match = /^[A-Za-z]+/.exec(this.src.slice(this.pos))
    if (match) {
      this.pos += match[0].length
      return match[0]
    }
    const char = this.peek()
    if (!char) fail('barra no fim')
    this.pos += 1
    return char
  }

  // Texto de \text{...}: o que está entre as chaves, como foi escrito.
  readRawGroup() {
    this.skipSpaces()
    if (this.peek() !== '{') fail('esperava {')
    let depth = 0
    let out = ''
    for (this.pos += 1; this.pos < this.src.length; this.pos += 1) {
      const char = this.peek()
      if (char === '\\') {
        const next = this.src.charAt(this.pos + 1)
        if ('{}$%&#_ '.includes(next) && next) { out += next; this.pos += 1; continue }
        if (next === '\\') fail('quebra de linha dentro do texto')
        out += char
        continue
      }
      if (char === '{') depth += 1
      if (char === '}') {
        if (depth === 0) { this.pos += 1; return out }
        depth -= 1
      }
      out += char
    }
    return fail('chave sem fechar')
  }

  readDelimiter() {
    this.skipSpaces()
    const char = this.peek()
    if (!char) fail('falta o delimitador')
    if (char === '\\') {
      const name = this.readCommandName()
      if (name === '{' || name === '}') return name
      if (name === '|') return '‖'
      if (OPERATORS[name] && /^(?:langle|rangle|lfloor|rfloor|lceil|rceil|vert|Vert|lbrace|rbrace|uparrow|downarrow)$/.test(name)) return OPERATORS[name]
      return fail('delimitador desconhecido')
    }
    if (!DELIMITERS.has(char)) fail('delimitador desconhecido')
    this.pos += 1
    return char === '.' ? '' : char
  }

  parseCommand() {
    const name = this.readCommandName()
    if (Object.prototype.hasOwnProperty.call(SPACES, name)) return leaf('mspace', '', { width: SPACES[name] })
    if (name === '!' || name === 'negthinspace') return null
    if (Object.prototype.hasOwnProperty.call(ESCAPED_SYMBOLS, name)) {
      return leaf('mo', ESCAPED_SYMBOLS[name])
    }
    if (name === '\\') fail('quebra de linha (\\\\) não é aceita')
    if (Object.prototype.hasOwnProperty.call(GREEK_LOWER, name)) return leaf('mi', GREEK_LOWER[name])
    if (Object.prototype.hasOwnProperty.call(GREEK_UPPER, name)) return leaf('mi', GREEK_UPPER[name], { mathvariant: 'normal' })
    if (Object.prototype.hasOwnProperty.call(IDENTIFIERS, name)) return leaf('mi', IDENTIFIERS[name], { mathvariant: 'normal' })
    if (Object.prototype.hasOwnProperty.call(OPERATORS, name)) return leaf('mo', OPERATORS[name])
    if (Object.prototype.hasOwnProperty.call(BIG_OPERATORS, name)) {
      const [symbol, kind] = BIG_OPERATORS[name]
      const node = leaf('mo', symbol, { largeop: 'true', movablelimits: kind === 'limites' ? 'true' : 'false' })
      node.bigKind = kind
      return node
    }
    if (LIMIT_WORDS.has(name)) {
      const node = leaf('mo', name, { movablelimits: 'true' })
      node.bigKind = 'limites'
      return node
    }
    if (FUNCTIONS.has(name)) return leaf('mi', name)
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
      const top = this.parseArgument()
      const bottom = this.parseArgument()
      return el('mfrac', [top, bottom])
    }
    if (name === 'sqrt') {
      this.skipSpaces()
      if (this.peek() === '[') {
        this.pos += 1
        const index = []
        while (this.peek() !== ']') {
          if (!this.peek()) fail('colchete sem fechar')
          this.skipSpaces()
          if (this.peek() === ']') break
          index.push(this.parseScripted())
          this.skipSpaces()
        }
        this.pos += 1
        const radicand = this.parseArgument()
        return el('mroot', [radicand, row(index.filter(Boolean))])
      }
      return el('msqrt', [this.parseArgument()])
    }
    if (TEXT_COMMANDS.has(name)) return leaf('mtext', this.readRawGroup())
    if (name === 'mathrm' || name === 'operatorname' || name === 'mathit') {
      const text = this.readRawGroup().replace(/\s+/g, ' ').trim()
      if (!text) return el('mrow')
      if (name === 'mathit') return leaf('mi', text, text.length === 1 ? null : { mathvariant: 'italic' })
      return leaf('mi', text, text.length === 1 ? { mathvariant: 'normal' } : null)
    }
    if (name === 'mathbb') {
      const letter = this.readRawGroup().trim()
      if (!DOUBLE_STRUCK[letter]) fail('\\mathbb só com R, N, Z, Q, C, P e H')
      return leaf('mi', DOUBLE_STRUCK[letter], { mathvariant: 'normal' })
    }
    if (Object.prototype.hasOwnProperty.call(ACCENTS, name)) {
      const base = this.parseArgument()
      const stretchy = name === 'overline' || name.startsWith('wide') ? 'true' : 'false'
      return el('mover', [base, leaf('mo', ACCENTS[name], { stretchy })], { accent: 'true' })
    }
    if (name === 'left') {
      const open = this.readDelimiter()
      const wasInLeft = this.inLeft
      this.inLeft = true
      const items = this.parseList(false)
      this.inLeft = wasInLeft
      if (!this.src.startsWith('\\right', this.pos)) fail('\\left sem \\right')
      this.pos += '\\right'.length
      const close = this.readDelimiter()
      const children = []
      if (open) children.push(leaf('mo', open, { fence: 'true', stretchy: 'true' }))
      children.push(...items)
      if (close) children.push(leaf('mo', close, { fence: 'true', stretchy: 'true' }))
      return el('mrow', children)
    }
    if (name === 'displaystyle' || name === 'textstyle' || name === 'limits' || name === 'nolimits') return null
    return fail(`comando desconhecido \\${name}`)
  }
}

function row(items) {
  return items.length === 1 ? items[0] : el('mrow', items)
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(value) {
  return escapeText(value).replace(/"/g, '&quot;')
}

function serialize(node) {
  const attrs = node.attrs
    ? Object.entries(node.attrs).map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join('')
    : ''
  if (node.text !== undefined) return `<${node.tag}${attrs}>${escapeText(node.text)}</${node.tag}>`
  return `<${node.tag}${attrs}>${node.children.map(serialize).join('')}</${node.tag}>`
}

// LaTeX (subconjunto) => texto MathML (<math>...</math>), ou null quando o conversor não
// entende a fórmula inteira.
export function texToMathml(tex, { display = false } = {}) {
  const source = String(tex ?? '')
  if (!source.trim() || source.length > MATH_MAX_CHARS) return null
  try {
    const items = new Parser(source).parseList(false)
    if (!items.length) return null
    const attrs = display ? { display: 'block' } : null
    return serialize(el('math', items, attrs))
  } catch (error) {
    if (error instanceof Unsupported || error instanceof RangeError) return null
    throw error
  }
}

// HTML de uma fórmula do texto: o MathML ou, se o conversor não entender, o LaTeX original
// em <code class="formula">.
export function formulaHtml(tex, { display = false } = {}) {
  const mathml = texToMathml(tex, { display })
  if (mathml) return mathml
  return `<code class="${FORMULA_CLASS}">${escapeText(String(tex ?? '').trim())}</code>`
}
