// Realce de código das apostilas, sem pacote (fase 4, AG6; CRIT-10, D3 e contrato C-G3-1
// do G3, G3-S5 do desenho).
//
// O material técnico (programação, banco de dados, planilha, redes) tem blocos de código, e
// o leitor mostrava tudo numa cor só. Um realce por palavras-chave, textos, comentários,
// números e nomes de função cobre o que a apostila precisa, sem pacote npm (a escola não
// tem internet garantida e o bundle vai para o celular do aluno).
//
// - Roda no passo DOM do modo leitor de markdownToHtml (depois do DOMPurify): cada
//   <pre><code class="language-x"> de uma família conhecida ganha
//   <span class="tk-kw|tk-str|tk-com|tk-num|tk-fn">, criados por createElement e
//   textContent (nunca innerHTML). O texto do bloco não muda (copiar, buscar e anotar
//   continuam iguais); um '<img onerror=...>' dentro do código continua texto.
// - Famílias: C (c, cpp, csharp, java, js, ts, php e afins), python, sql, shell (bash,
//   sh, powershell, cmd), html/xml, css, json, excel (fórmulas) e text (sem realce).
//   Linguagem desconhecida ou bloco sem linguagem: sem realce (o rótulo do leitor mostra
//   a linguagem como veio, ou "Código").
// - Bloco com mais de HIGHLIGHT_MAX_CHARS caracteres não é realçado (celular fraco).
// - As cores ficam nos tokens --code-* de web/src/styles/conteudo.css (claro, escuro e
//   impressão, com contraste de pelo menos 4,5:1); como o realce entra no HTML, ele sai
//   também na folha de impressão.

export const HIGHLIGHT_MAX_CHARS = 20000
export const TOKEN_CLASS = { kw: 'tk-kw', str: 'tk-str', com: 'tk-com', num: 'tk-num', fn: 'tk-fn' }
const LANGUAGE_CLASS_RE = /^language-(.+)$/
const LABEL_MAX = 24

// Linguagem escrita na cerca (```python) => [família, rótulo do leitor]. Exportada para o
// teste que confere a tabela do manual (docs/MANUAL_NOVAS_UNIDADES_REVISADO.md).
export const LANGUAGES = Object.freeze({
  c: ['c', 'C'], h: ['c', 'C'],
  cpp: ['c', 'C++'], 'c++': ['c', 'C++'], cc: ['c', 'C++'], cxx: ['c', 'C++'], hpp: ['c', 'C++'],
  arduino: ['c', 'Arduino'], ino: ['c', 'Arduino'],
  cs: ['c', 'C#'], csharp: ['c', 'C#'], 'c#': ['c', 'C#'],
  java: ['c', 'Java'], kotlin: ['c', 'Kotlin'], kt: ['c', 'Kotlin'],
  js: ['c', 'JavaScript'], javascript: ['c', 'JavaScript'], jsx: ['c', 'JavaScript'], mjs: ['c', 'JavaScript'], node: ['c', 'JavaScript'],
  ts: ['c', 'TypeScript'], typescript: ['c', 'TypeScript'], tsx: ['c', 'TypeScript'],
  php: ['c', 'PHP'], go: ['c', 'Go'], golang: ['c', 'Go'], dart: ['c', 'Dart'], swift: ['c', 'Swift'], rust: ['c', 'Rust'], rs: ['c', 'Rust'],
  python: ['python', 'Python'], py: ['python', 'Python'], python3: ['python', 'Python'],
  sql: ['sql', 'SQL'], mysql: ['sql', 'SQL'], postgresql: ['sql', 'SQL'], postgres: ['sql', 'SQL'], pgsql: ['sql', 'SQL'], sqlite: ['sql', 'SQL'], plsql: ['sql', 'SQL'], tsql: ['sql', 'SQL'],
  shell: ['shell', 'Shell'], sh: ['shell', 'Shell'], bash: ['shell', 'Bash'], zsh: ['shell', 'Shell'], console: ['shell', 'Terminal'], terminal: ['shell', 'Terminal'],
  powershell: ['shell', 'PowerShell'], ps1: ['shell', 'PowerShell'], ps: ['shell', 'PowerShell'], pwsh: ['shell', 'PowerShell'],
  cmd: ['shell', 'Prompt de comando'], bat: ['shell', 'Prompt de comando'], batch: ['shell', 'Prompt de comando'],
  html: ['html', 'HTML'], htm: ['html', 'HTML'], xhtml: ['html', 'HTML'], xml: ['html', 'XML'], svg: ['html', 'SVG'],
  css: ['css', 'CSS'], scss: ['css', 'SCSS'], less: ['css', 'Less'],
  json: ['json', 'JSON'], jsonc: ['json', 'JSON'], json5: ['json', 'JSON'],
  excel: ['excel', 'Excel'], xls: ['excel', 'Excel'], xlsx: ['excel', 'Excel'], formula: ['excel', 'Fórmula'], formulas: ['excel', 'Fórmula'], planilha: ['excel', 'Planilha'],
  text: ['text', 'Texto'], txt: ['text', 'Texto'], plain: ['text', 'Texto'], plaintext: ['text', 'Texto'], texto: ['text', 'Texto'], none: ['text', 'Texto'],
})

function words(list) {
  return new Set(list.trim().split(/\s+/))
}

const C_KEYWORDS = words(`
  abstract as async await auto boolean break byte case catch char class const constexpr continue
  debugger default delete do double echo elif else enum export extends extern false final finally float
  fn for foreach function func go goto if implements import in include instanceof int interface
  internal let long namespace new nil null nullptr of operator override package private
  protected public readonly register return sealed short signed sizeof static string struct
  super switch template this throw throws true try type typedef typeof uint union unsigned use
  using var virtual void volatile while yield define ifdef ifndef endif pragma val impl match mut
  pub mod require require_once include_once undefined bool decimal
`)
const C_DEF_WORDS = words('class function func fn def struct interface enum')

const PYTHON_KEYWORDS = words(`
  False None True and as assert async await break case class continue def del elif else except
  finally for from global if import in is lambda match nonlocal not or pass raise return self try
  while with yield
`)
const PYTHON_DEF_WORDS = words('def class')

// SQL: palavras do comando; COUNT, SUM e as outras funções saem como função pelo '('.
const SQL_KEYWORDS = words(`
  add all alter and any as asc auto_increment begin between by case cascade check column commit
  constraint create cross database default delete desc distinct drop else end exec execute exists
  foreign from full grant group having if in index inner insert into is join key left like limit
  not null offset on or order outer primary procedure references replace revoke right rollback
  select set table then to top transaction trigger truncate union unique update use values view
  when where with int integer varchar char text date datetime timestamp decimal numeric float
  boolean bool serial true false
`)

const SHELL_KEYWORDS = words(`
  if then else elif fi for in do done while until case esac function return exit break continue
  local export readonly declare source alias unset shift select time foreach param begin process
  end switch try catch finally throw trap echo set cd sudo rem goto call
`)

const EXCEL_KEYWORDS = words('verdadeiro falso true false')
const JSON_KEYWORDS = words('true false null')
const CSS_KEYWORDS = words('!important important')

const IDENT_C = /[A-Za-z_$][\w$]*/y
const IDENT_WORD = /[A-Za-z_][\w]*/y
const IDENT_SHELL = /[A-Za-z_][\w-]*/y
const IDENT_EXCEL = /[A-Za-z_\u00C0-\u024F][\w.\u00C0-\u024F]*/y
const IDENT_CSS = /-?[A-Za-z_][\w-]*/y
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[A-Za-z]*/y
const NUMBER_EXCEL = /\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?%?/y
const NUMBER_CSS = /(?:\d+\.?\d*|\.\d+)(?:%|[A-Za-z]+)?/y
const FOLLOWED_BY_PAREN = /\s*\(/y
const FOLLOWED_BY_COLON = /\s*:/y
const STATEMENT_END = /[{};]/g

function startsWith(re, text, pos) {
  re.lastIndex = pos
  return re.test(text)
}

function atLineStart(text, pos) {
  for (let i = pos - 1; i >= 0; i -= 1) {
    const ch = text[i]
    if (ch === '\n') return true
    if (ch !== ' ' && ch !== '\t') return false
  }
  return true
}

function afterSpace(text, pos) {
  return pos === 0 || /[\s;|&(]/.test(text[pos - 1])
}

// Famílias com regras: [tipo, expressão (com y), condição opcional]. Testadas em ordem em
// cada posição; sem nenhuma, vale a palavra (palavra-chave, função ou texto comum) e,
// por fim, um caractere comum.
const FAMILIES = {
  c: {
    rules: [
      ['com', /\/\/[^\n]*/y],
      ['com', /\/\*[\s\S]*?(?:\*\/|$)/y],
      ['kw', /#[ \t]*[A-Za-z]+/y, atLineStart],
      ['str', /@"(?:""|[^"])*"?/y],
      ['str', /"(?:\\[\s\S]|[^"\\\n])*"?/y],
      ['str', /'(?:\\[\s\S]|[^'\\\n])*'?/y],
      ['str', /`(?:\\[\s\S]|[^`\\])*`?/y],
      ['fn', /@[A-Za-z_]\w*/y],
      ['num', NUMBER],
    ],
    ident: IDENT_C,
    keywords: C_KEYWORDS,
    defWords: C_DEF_WORDS,
  },
  python: {
    rules: [
      ['com', /#[^\n]*/y],
      ['str', /(?:[rRbBuUfF]{1,2})?(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/y],
      ['str', /(?:[rRbBuUfF]{1,2})?(?:"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)/y],
      ['fn', /@[A-Za-z_][\w.]*/y],
      ['num', NUMBER],
    ],
    ident: IDENT_WORD,
    keywords: PYTHON_KEYWORDS,
    defWords: PYTHON_DEF_WORDS,
  },
  sql: {
    rules: [
      ['com', /--[^\n]*/y],
      ['com', /\/\*[\s\S]*?(?:\*\/|$)/y],
      ['com', /#[^\n]*/y, afterSpace],
      ['str', /'(?:''|\\[\s\S]|[^'\\])*'?/y],
      ['str', /"(?:""|[^"])*"?/y],
      ['str', /`[^`\n]*`?/y],
      ['num', NUMBER],
    ],
    ident: IDENT_WORD,
    keywords: SQL_KEYWORDS,
    caseInsensitive: true,
  },
  shell: {
    rules: [
      ['com', /<#[\s\S]*?(?:#>|$)/y],
      ['com', /#[^\n]*/y, afterSpace],
      ['com', /(?:::|@?rem\b)[^\n]*/iy, atLineStart],
      ['str', /"(?:\\[\s\S]|[^"\\])*"?/y],
      ['str', /'[^']*'?/y],
      ['fn', /\$\{[^}\n]*\}?|\$\(|\$[A-Za-z_][\w:]*|\$[0-9#?@*$!-]|%[A-Za-z_][\w]*%/y],
      ['num', /\d+(?:\.\d+)?/y],
    ],
    ident: IDENT_SHELL,
    keywords: SHELL_KEYWORDS,
    caseInsensitive: true,
    // Cmdlet do PowerShell (Get-ChildItem, Write-Host): verbo-substantivo.
    classifyWord: (word) => (/^[A-Z][a-z]+-[A-Z]\w*$/.test(word) ? 'fn' : null),
  },
  json: {
    rules: [
      ['com', /\/\/[^\n]*/y],
      ['com', /\/\*[\s\S]*?(?:\*\/|$)/y],
      ['str', /"(?:\\[\s\S]|[^"\\\n])*"?/y],
      ['num', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y],
    ],
    ident: IDENT_WORD,
    keywords: JSON_KEYWORDS,
    // A chave ("nome": ...) sai como nome; o valor em texto, como texto.
    classifyRule: (type, text, end) => (type === 'str' && startsWith(FOLLOWED_BY_COLON, text, end) ? 'fn' : type),
  },
  excel: {
    rules: [
      ['str', /"(?:""|[^"])*"?/y],
      // Nome de planilha entre apóstrofos ('Notas 2026'!A1). O Excel limita o nome a 31
      // caracteres: com o limite, muitos apóstrofos numa linha não fazem cada um procurar
      // o '! até o fim da linha.
      ['str', /'(?:''|[^'\n]){1,62}'!/y],
      ['kw', /#(?:N\/[AD]|DIV\/0!|VALOR!|VALUE!|REF!|NOME\?|NAME\?|NUM!|NULO!|NULL!)/y],
      ['num', NUMBER_EXCEL],
    ],
    ident: IDENT_EXCEL,
    keywords: EXCEL_KEYWORDS,
    caseInsensitive: true,
  },
}

function pushToken(tokens, type, text) {
  if (!text) return
  const last = tokens[tokens.length - 1]
  if (last && last.type === type) last.text += text
  else tokens.push({ type, text })
}

function tokenizeWithRules(text, family) {
  const tokens = []
  const n = text.length
  let pos = 0
  let lastWord = ''
  while (pos < n) {
    let matched = false
    for (const [type, re, when] of family.rules) {
      re.lastIndex = pos
      const match = re.exec(text)
      // A condição (começo de linha, depois de espaço) só roda quando a regra casa: antes
      // da expressão, atLineStart voltava pelos espaços em cada posição e uma linha longa
      // de espaços ou tabulações ficava quadrática (meio segundo num bloco de 20.000).
      if (match && match[0].length && (!when || when(text, pos))) {
        const end = pos + match[0].length
        pushToken(tokens, family.classifyRule ? family.classifyRule(type, text, end) : type, match[0])
        pos = end
        matched = true
        lastWord = ''
        break
      }
    }
    if (matched) continue
    family.ident.lastIndex = pos
    const word = family.ident.exec(text)
    if (word && word[0].length) {
      const value = word[0]
      const end = pos + value.length
      const key = family.caseInsensitive ? value.toLowerCase() : value
      let type = null
      if (family.keywords.has(key)) type = 'kw'
      else if (family.defWords && family.defWords.has(lastWord)) type = 'fn'
      else if (family.classifyWord && family.classifyWord(value)) type = family.classifyWord(value)
      else if (startsWith(FOLLOWED_BY_PAREN, text, end)) type = 'fn'
      pushToken(tokens, type, value)
      lastWord = type === 'kw' ? key : ''
      pos = end
      continue
    }
    const ch = text[pos]
    if (!/\s/.test(ch)) lastWord = ''
    pushToken(tokens, null, ch)
    pos += 1
  }
  return tokens
}

// HTML e XML: comentário, <!DOCTYPE>, nome da tag, nome e valor dos atributos. O texto
// entre as tags fica comum.
function tokenizeMarkup(text) {
  const tokens = []
  const n = text.length
  let pos = 0
  const take = (type, re) => {
    re.lastIndex = pos
    const match = re.exec(text)
    if (!match || !match[0].length) return false
    pushToken(tokens, type, match[0])
    pos += match[0].length
    return true
  }
  while (pos < n) {
    if (take('com', /<!--[\s\S]*?(?:-->|$)/y)) continue
    if (take('com', /<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/y)) continue
    if (take('kw', /<[!?][^>]*>?/y)) continue
    if (startsWith(/<\/?[A-Za-z]/y, text, pos)) {
      take(null, /<\/?/y)
      take('kw', /[A-Za-z][\w:.-]*/y)
      while (pos < n && text[pos] !== '>' && !startsWith(/\/>/y, text, pos) && text[pos] !== '<') {
        if (take(null, /\s+/y)) continue
        if (take('str', /"[^"]*"?|'[^']*'?/y)) continue
        if (take(null, /=/y)) continue
        if (pos > 0 && text[pos - 1] === '=' && take('str', /[^\s"'=<>`]+/y)) continue
        if (take('fn', /[^\s"'>/=<]+/y)) continue
        take(null, /[\s\S]/y)
      }
      take(null, /\/?>/y)
      continue
    }
    if (take('num', /&(?:#\d+|#x[\da-fA-F]+|[A-Za-z]\w*);/y)) continue
    take(null, /[^<&]+|[\s\S]/y)
  }
  return tokens
}

// CSS: comentário, texto, @regra, seletor (fora das chaves), propriedade (antes do ':'
// dentro das chaves), número com unidade, cor #hex e função (rgb(, var().
function tokenizeCss(text) {
  const tokens = []
  const n = text.length
  let pos = 0
  let depth = 0
  let atRule = false
  let parens = 0
  let statementStart = true
  let nestedRule = false
  const take = (type, re) => {
    re.lastIndex = pos
    const match = re.exec(text)
    if (!match || !match[0].length) return false
    pushToken(tokens, type, match[0])
    pos += match[0].length
    return true
  }
  while (pos < n) {
    if (take('com', /\/\*[\s\S]*?(?:\*\/|$)/y)) continue
    if (take('str', /"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/y)) continue
    const ch = text[pos]
    // Dentro das chaves, cada trecho é declaração (color: red) ou, dentro de uma @media,
    // outra regra (.a { ... }): o que vier primeiro, '{' ou ';'/'}', decide. Cada trecho é
    // olhado uma vez só (sem voltar), então o custo segue linear.
    if (depth > 0 && statementStart && !/\s/.test(ch)) {
      STATEMENT_END.lastIndex = pos
      const end = STATEMENT_END.exec(text)
      nestedRule = !!end && end[0] === '{'
      statementStart = false
    }
    const inSelector = depth === 0 || nestedRule
    if (take('kw', /@[\w-]+/y)) { if (inSelector) atRule = true; continue }
    if (take('kw', /!\s*important/y)) continue
    if (ch === '{' || ch === '}' || ch === ';') {
      if (ch === '{') depth += 1
      if (ch === '}') depth = Math.max(0, depth - 1)
      atRule = false
      parens = 0
      nestedRule = false
      statementStart = true
      pushToken(tokens, null, ch)
      pos += 1
      continue
    }
    if (atRule && ch === '(') parens += 1
    if (atRule && ch === ')') parens = Math.max(0, parens - 1)
    // Declaração, e também entre parênteses de uma @regra (@media (max-width: 600px)):
    // propriedade antes do ':' e número com unidade.
    if (!inSelector || (atRule && parens > 0)) {
      if (take('num', /#[\da-fA-F]{3,8}(?![\w-])/y)) continue
      IDENT_CSS.lastIndex = pos
      const word = IDENT_CSS.exec(text)
      if (word) {
        const end = pos + word[0].length
        let type = null
        if (startsWith(FOLLOWED_BY_COLON, text, end)) type = 'fn'
        else if (startsWith(/\(/y, text, end)) type = 'fn'
        else if (CSS_KEYWORDS.has(word[0])) type = 'kw'
        pushToken(tokens, type, word[0])
        pos = end
        continue
      }
      if (/[\d.]/.test(ch) && take('num', NUMBER_CSS)) continue
    } else if (take('kw', /[.#:]{0,2}-?[A-Za-z_][\w-]*/y)) {
      continue
    }
    pushToken(tokens, null, ch)
    pos += 1
  }
  return tokens
}

// Linguagem da cerca, em minúsculas ('' sem linguagem), pela classe language-x do <code>.
export function codeLanguage(element) {
  if (!element || !element.classList) return ''
  for (const name of Array.from(element.classList)) {
    const match = LANGUAGE_CLASS_RE.exec(name)
    if (match) return match[1].toLowerCase()
  }
  return ''
}

// Família de realce da linguagem ('' quando não há realce para ela).
export function languageFamily(language) {
  const entry = LANGUAGES[String(language || '').trim().toLowerCase()]
  return entry ? entry[0] : ''
}

// Rótulo da faixa do leitor: o nome conhecido ('Python', 'C#', 'Excel'), a linguagem como
// veio (até 24 caracteres) ou 'Código' sem linguagem.
export function languageLabel(language) {
  const value = String(language || '').trim()
  if (!value) return 'Código'
  const entry = LANGUAGES[value.toLowerCase()]
  if (entry) return entry[1]
  return value.length > LABEL_MAX ? `${value.slice(0, LABEL_MAX - 1)}…` : value
}

// Divide o código em pedaços [{ type: 'kw'|'str'|'com'|'num'|'fn'|null, text }]; a soma dos
// textos é sempre o código original. Família sem realce: um pedaço comum só.
export function tokenizeCode(code, family) {
  const text = String(code ?? '')
  if (!text) return []
  if (family === 'html') return tokenizeMarkup(text)
  if (family === 'css') return tokenizeCss(text)
  const spec = FAMILIES[family]
  if (!spec) return [{ type: null, text }]
  return tokenizeWithRules(text, spec)
}

// Realça um <code> (troca os filhos por texto e <span class="tk-*">). Devolve true quando
// realçou. Não mexe em código sem família, grande demais ou com marcação de verdade dentro
// (HTML cru com <a> ou <b> no bloco: o realce perderia a marcação).
export function highlightElement(code) {
  if (!code || !code.ownerDocument) return false
  const family = languageFamily(codeLanguage(code))
  if (!family || family === 'text') return false
  if (Array.from(code.querySelectorAll('*')).some((el) => el.tagName !== 'SPAN')) return false
  const text = code.textContent || ''
  if (!text.trim() || text.length > HIGHLIGHT_MAX_CHARS) return false
  const doc = code.ownerDocument
  const fragment = doc.createDocumentFragment()
  for (const token of tokenizeCode(text, family)) {
    if (!token.type) {
      fragment.appendChild(doc.createTextNode(token.text))
      continue
    }
    const span = doc.createElement('span')
    span.className = TOKEN_CLASS[token.type]
    span.textContent = token.text
    fragment.appendChild(span)
  }
  while (code.firstChild) code.removeChild(code.firstChild)
  code.appendChild(fragment)
  return true
}

// Realça todos os blocos <pre><code class="language-x"> dentro de root. Devolve quantos.
export function highlightCodeBlocks(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0
  let count = 0
  root.querySelectorAll('pre > code').forEach((code) => {
    if (highlightElement(code)) count += 1
  })
  return count
}
