import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  HIGHLIGHT_MAX_CHARS,
  codeLanguage,
  highlightCodeBlocks,
  highlightElement,
  languageFamily,
  languageLabel,
  tokenizeCode,
} from './codeHighlight'

// Fase 4, AG6 (G3-S5; CRIT-10, D3 do G3): o código da apostila saía numa cor só (o
// ```python virava só <code class="language-python">). Antes este módulo não existia.

function codeBlock(language, text) {
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  if (language) code.className = `language-${language}`
  code.textContent = text
  pre.appendChild(code)
  document.body.appendChild(pre)
  return code
}

function spans(code, kind) {
  return Array.from(code.querySelectorAll(`span.tk-${kind}`)).map((span) => span.textContent)
}

function joined(tokens) {
  return tokens.map((token) => token.text).join('')
}

describe('[UC-CONTEUDO-003] realce de código por família de linguagem (codeHighlight.js)', () => {
  it('python: palavra-chave, nome da função, texto, comentário e número', () => {
    const code = codeBlock('python', 'def soma(a, b):\n    """Soma."""\n    return a + b * 2  # dobro\nprint(f"total {soma(1, 2)}")\n')
    expect(highlightElement(code)).toBe(true)
    expect(spans(code, 'kw')).toEqual(expect.arrayContaining(['def', 'return']))
    expect(spans(code, 'fn')).toEqual(expect.arrayContaining(['soma', 'print']))
    expect(spans(code, 'str')).toEqual(expect.arrayContaining(['"""Soma."""', 'f"total {soma(1, 2)}"']))
    expect(spans(code, 'com')).toEqual(['# dobro'])
    expect(spans(code, 'num')).toEqual(['2'])
  })

  it('família C (js, java, c, c#, php): comentários de linha e bloco, textos, números e #include', () => {
    const js = codeBlock('js', 'const total = soma(10, 0x1F) // conta\n/* bloco */ let s = `oi ${nome}`\n')
    highlightElement(js)
    expect(spans(js, 'kw')).toEqual(['const', 'let'])
    expect(spans(js, 'fn')).toEqual(['soma'])
    expect(spans(js, 'num')).toEqual(['10', '0x1F'])
    expect(spans(js, 'com')).toEqual(['// conta', '/* bloco */'])
    expect(spans(js, 'str')).toEqual(['`oi ${nome}`'])
    const c = codeBlock('c', '#include <stdio.h>\nint main(void) { printf("%d\\n", 3); }\n')
    highlightElement(c)
    expect(spans(c, 'kw')).toEqual(expect.arrayContaining(['#include', 'int', 'void']))
    expect(spans(c, 'fn')).toEqual(expect.arrayContaining(['main', 'printf']))
    expect(spans(c, 'str')).toEqual(['"%d\\n"'])
    const java = codeBlock('java', 'public class Main { @Override public String toString() { return "x"; } }')
    highlightElement(java)
    expect(spans(java, 'kw')).toEqual(expect.arrayContaining(['public', 'class', 'return']))
    expect(spans(java, 'fn')).toEqual(expect.arrayContaining(['Main', '@Override', 'toString']))
  })

  it('sql (sem diferenciar maiúsculas), shell, json, html, css e excel', () => {
    const sql = codeBlock('sql', "SELECT nome, COUNT(*) FROM alunos where turma = '1DES' -- só a turma\n")
    highlightElement(sql)
    expect(spans(sql, 'kw')).toEqual(['SELECT', 'FROM', 'where'])
    expect(spans(sql, 'fn')).toEqual(['COUNT'])
    expect(spans(sql, 'str')).toEqual(["'1DES'"])
    expect(spans(sql, 'com')).toEqual(['-- só a turma'])

    const bash = codeBlock('bash', 'if [ -f "$ARQ" ]; then\n  echo $HOME # pasta\nfi\n')
    highlightElement(bash)
    expect(spans(bash, 'kw')).toEqual(expect.arrayContaining(['if', 'then', 'echo', 'fi']))
    expect(spans(bash, 'str')).toEqual(['"$ARQ"'])
    expect(spans(bash, 'fn')).toEqual(['$HOME'])
    expect(spans(bash, 'com')).toEqual(['# pasta'])

    const ps = codeBlock('powershell', 'Get-ChildItem -Path C:\\ <# bloco #>')
    highlightElement(ps)
    expect(spans(ps, 'fn')).toEqual(['Get-ChildItem'])
    expect(spans(ps, 'com')).toEqual(['<# bloco #>'])

    const json = codeBlock('json', '{ "nome": "Ana", "idade": 17, "ativo": true }')
    highlightElement(json)
    expect(spans(json, 'fn')).toEqual(['"nome"', '"idade"', '"ativo"'])
    expect(spans(json, 'str')).toEqual(['"Ana"'])
    expect(spans(json, 'num')).toEqual(['17'])
    expect(spans(json, 'kw')).toEqual(['true'])

    const html = codeBlock('html', '<!-- topo -->\n<a href="/x" target=_blank>Link &amp; mais</a>')
    highlightElement(html)
    expect(spans(html, 'com')).toEqual(['<!-- topo -->'])
    expect(spans(html, 'kw')).toEqual(['a', 'a'])
    expect(spans(html, 'fn')).toEqual(['href', 'target'])
    expect(spans(html, 'str')).toEqual(['"/x"', '_blank'])
    expect(spans(html, 'num')).toEqual(['&amp;'])

    const css = codeBlock('css', '/* cor */\n.card:hover { color: #fff; margin: 0 1.5rem !important; background: rgb(0 0 0); }')
    highlightElement(css)
    expect(spans(css, 'com')).toEqual(['/* cor */'])
    expect(spans(css, 'kw')).toEqual(['.card:hover', '!important'])
    expect(spans(css, 'fn')).toEqual(['color', 'margin', 'background', 'rgb'])
    expect(spans(css, 'num')).toEqual(expect.arrayContaining(['#fff', '1.5rem']))

    // As fórmulas das apostilas atuais (```excel).
    const excel = codeBlock('excel', '=SE(A1>90; "A"; A1>80; "B"; VERDADEIRO; CONT.SE(B:B; 0,5))')
    highlightElement(excel)
    expect(spans(excel, 'fn')).toEqual(['SE', 'CONT.SE'])
    expect(spans(excel, 'str')).toEqual(['"A"', '"B"'])
    expect(spans(excel, 'num')).toEqual(['90', '80', '0,5'])
    expect(spans(excel, 'kw')).toEqual(['VERDADEIRO'])
  })

  it('o texto do bloco nunca muda: a soma dos pedaços é o código, em todas as famílias', () => {
    const samples = [
      'def f(x):\n\treturn x  # ok\n', "SELECT 'a''b' FROM t; -- fim", '<p class="x">a < b</p> <!-- sem fim',
      'a { color: red; } /* sem fim', '{"a": [1, 2.5e3, null], "b": "\\"x\\""}', '=SOMA(A1:A3)*2%', 'echo "${X:-1}" $1 %PATH%',
      'int x = 1; /* sem fim', '"texto sem fim', "'", '', '   ', '\u00a0\u00e7\u00e3o \u{1F600}',
    ]
    for (const family of ['c', 'python', 'sql', 'shell', 'html', 'css', 'json', 'excel', 'text', 'desconhecida']) {
      for (const sample of samples) expect(joined(tokenizeCode(sample, family))).toBe(sample)
    }
  })

  it('o código vira texto: <img onerror> dentro do bloco não vira elemento, e nada usa innerHTML', () => {
    const code = codeBlock('html', '<img src=x onerror=alert(1)><script>alert(2)</script>')
    highlightElement(code)
    expect(code.querySelector('img, script')).toBeNull()
    expect(code.textContent).toBe('<img src=x onerror=alert(1)><script>alert(2)</script>')
    const source = readFileSync(join(__dirname, 'codeHighlight.js'), 'utf8')
    expect(source).not.toMatch(/\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML/)
  })

  it('sem realce: bloco sem linguagem, text, linguagem desconhecida, grande demais ou com marcação dentro', () => {
    expect(highlightElement(codeBlock('', 'SE temperatura > 300'))).toBe(false)
    expect(highlightElement(codeBlock('text', 'if x'))).toBe(false)
    expect(highlightElement(codeBlock('cobol', 'MOVE 1 TO X'))).toBe(false)
    const big = codeBlock('python', `x = 1\n${'#'.repeat(HIGHLIGHT_MAX_CHARS)}`)
    expect(highlightElement(big)).toBe(false)
    expect(big.querySelector('span')).toBeNull()
    const marked = codeBlock('python', '')
    marked.innerHTML = 'veja <a href="/x">isto</a> def'
    expect(highlightElement(marked)).toBe(false)
    expect(marked.querySelector('a')).not.toBeNull()
  })

  it('realçar de novo o que já foi realçado dá o mesmo resultado', () => {
    const code = codeBlock('python', 'def f(): return "x"  # c')
    highlightElement(code)
    const first = code.innerHTML
    highlightElement(code)
    expect(code.innerHTML).toBe(first)
  })

  it('highlightCodeBlocks realça só pre > code e conta os blocos', () => {
    const root = document.createElement('div')
    root.innerHTML = '<pre><code class="language-python">x = 1</code></pre><p><code class="language-python">def</code></p><pre><code>sem</code></pre>'
    expect(highlightCodeBlocks(root)).toBe(1)
    expect(root.querySelector('p code span')).toBeNull()
    expect(highlightCodeBlocks(null)).toBe(0)
  })

  it('linguagem, família e rótulo da faixa do leitor', () => {
    const code = document.createElement('code')
    code.className = 'language-Python'
    expect(codeLanguage(code)).toBe('python')
    expect(codeLanguage(document.createElement('code'))).toBe('')
    expect(languageFamily('ts')).toBe('c')
    expect(languageFamily('PS1')).toBe('shell')
    expect(languageFamily('cobol')).toBe('')
    expect(languageLabel('python')).toBe('Python')
    expect(languageLabel('csharp')).toBe('C#')
    expect(languageLabel('excel')).toBe('Excel')
    expect(languageLabel('text')).toBe('Texto')
    expect(languageLabel('')).toBe('Código')
    expect(languageLabel('cobol')).toBe('cobol')
    expect(languageLabel('x'.repeat(40))).toHaveLength(24)
  })
})

// Contraste das cores do código (contrato C-G3-6, tokens em conteudo.css): pelo menos
// 4,5:1 sobre o fundo do bloco (--surface-2) no tema claro, no escuro (clássico e Lumen) e
// na folha de impressão.
const CSS = readFileSync(join(__dirname, '../styles/conteudo.css'), 'utf8')
const CODE_TOKENS = ['--code-kw', '--code-str', '--code-com', '--code-num', '--code-fn']

function block(selector) {
  const start = CSS.indexOf(`${selector} {`)
  if (start < 0) return ''
  return CSS.slice(start, CSS.indexOf('}', start))
}

function tokenValue(body, name) {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body)
  return match ? match[1] : ''
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

describe('[UC-CONTEUDO-003] tokens --code-* com contraste medido (conteudo.css)', () => {
  // Fundos do bloco de código: --surface-2 de tokens.css e lumen.css, o --surface da
  // página (código fora de cartão) e o cinza da folha de impressão (index.css).
  const CASES = [
    { selector: ':root,\n[data-theme=\'dark\']', fundos: ['#191e29', '#20242e', '#11141c'] },
    { selector: '[data-theme=\'light\']', fundos: ['#f0f2f5', '#f7f8f4', '#ffffff'] },
    { selector: '  html[data-impressao] .folha-impressao', fundos: ['#f1f1f1', '#ffffff'] },
  ]

  it.each(CASES)('$selector: os cinco tokens existem e passam de 4,5:1', ({ selector, fundos }) => {
    const body = block(selector)
    expect(body).not.toBe('')
    for (const name of CODE_TOKENS) {
      const value = tokenValue(body, name)
      expect(value, `${name} em ${selector}`).toMatch(/^#/)
      for (const fundo of fundos) expect(contrast(value, fundo), `${name} ${value} sobre ${fundo}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('cada classe tk-* usa o seu token, e o comentário também muda de estilo (não só de cor)', () => {
    const css = CSS.replace(/\s+/g, ' ')
    for (const kind of ['kw', 'str', 'com', 'num', 'fn']) {
      expect(css).toMatch(new RegExp(`\\.tk-${kind} \\{[^}]*color: var\\(--code-${kind}\\)`))
    }
    expect(css).toMatch(/\.tk-com \{[^}]*font-style: italic/)
  })
})

describe('[UC-CONTEUDO-003] bloco de código sem o recuo do código no meio do texto', () => {
  it('pre code zera fundo e recuo (a primeira linha do bloco alinha com as outras)', () => {
    expect(CSS.replace(/\s+/g, ' ')).toMatch(/\.prose-iclass pre code \{ background: none; padding: 0; border-radius: 0; \}/)
  })
})
