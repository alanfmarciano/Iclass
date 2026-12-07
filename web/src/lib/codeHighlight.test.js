import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { blend, contrastRatio } from './colorContrast'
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

  it('linha longa de espaços, tabulações ou apóstrofos não trava o leitor (custo linear)', () => {
    // Antes: atLineStart voltava pelos espaços em cada posição (C e shell, ~0,5 s em 20.000
    // caracteres) e cada apóstrofo do Excel procurava o '! até o fim da linha.
    const n = HIGHLIGHT_MAX_CHARS - 10
    const cases = [
      ['c', ' '.repeat(n)], ['c', '\t'.repeat(n)], ['shell', ' '.repeat(n)], ['shell', `f${' '.repeat(n)}x`],
      ['shell', '\t'.repeat(n)], ['excel', "'".repeat(n)], ['excel', "'a".repeat(n / 2)], ['css', `@media (${' '.repeat(n)}`],
    ]
    for (const [family, code] of cases) {
      const started = performance.now()
      const tokens = tokenizeCode(code, family)
      const ms = performance.now() - started
      expect(joined(tokens)).toBe(code)
      expect(ms, `${family} ${JSON.stringify(code.slice(0, 3))}… em ${ms.toFixed(0)} ms`).toBeLessThan(200)
    }
  })

  it('excel: nome de planilha entre apóstrofos sai como texto, e # no começo da linha só no C', () => {
    const excel = codeBlock('excel', "='Notas 2026'!A1+'D''Ávila'!B2+Planilha2!C3")
    highlightElement(excel)
    expect(spans(excel, 'str')).toEqual(["'Notas 2026'!", "'D''Ávila'!"])
    const c = codeBlock('c', '  #include <stdio.h>\nint x = 1; #define')
    highlightElement(c)
    expect(spans(c, 'kw')).toEqual(expect.arrayContaining(['#include']))
    expect(spans(c, 'kw')).not.toContain('#define')
    const bat = codeBlock('bat', '   REM comentário\necho rem')
    highlightElement(bat)
    expect(spans(bat, 'com')).toEqual(['REM comentário'])
  })

  it('css: @media (max-width: 600px) com a propriedade e o número, e a regra de dentro como seletor', () => {
    const css = codeBlock('css', '@media (max-width: 600px) {\n  .a:not(.b) { color: red; margin: 0 1rem }\n}')
    highlightElement(css)
    expect(spans(css, 'kw')).toEqual(['@media', '.a:not', '.b'])
    expect(spans(css, 'fn')).toEqual(['max-width', 'color', 'margin'])
    expect(spans(css, 'num')).toEqual(['600px', '0', '1rem'])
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
// 4,5:1 sobre todos os fundos do tema (--bg, --surface, --surface-2 e --surface-raised,
// lidos de tokens.css e lumen.css) no claro e no escuro, clássico e Lumen, e na folha de
// impressão. A conta é a do contrato C-COLORCONTRAST (contrastRatio de colorContrast.js);
// até o ajuste da J0 o teste tinha uma conta própria e uma lista fixa de fundos sem o
// --surface #191c25 e o --bg #10121a do Lumen escuro.
const CSS = readFileSync(join(__dirname, '../styles/conteudo.css'), 'utf8')
const CODE_TOKENS = ['--code-kw', '--code-str', '--code-com', '--code-num', '--code-fn']
const STYLES = join(__dirname, '../styles')
const THEME_CSS = {
  tokens: readFileSync(join(STYLES, 'tokens.css'), 'utf8'),
  lumen: readFileSync(join(STYLES, 'lumen.css'), 'utf8'),
}
const THEME_BACKGROUNDS = ['--bg', '--surface', '--surface-2', '--surface-raised']

function block(selector) {
  const start = CSS.indexOf(`${selector} {`)
  if (start < 0) return ''
  return CSS.slice(start, CSS.indexOf('}', start))
}

function themeBlock(css, selector) {
  const start = css.indexOf(`${selector} {`)
  return start < 0 ? '' : css.slice(start, css.indexOf('}', start))
}

function tokenValue(body, name) {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body)
  return match ? match[1].toLowerCase() : ''
}

// Fundos de um tema: [{ nome, cor }] de --bg, --surface, --surface-2 e --surface-raised.
function themeBackgrounds(css, selector) {
  const body = themeBlock(THEME_CSS[css], selector)
  return THEME_BACKGROUNDS.map((nome) => ({ nome: `${css} ${selector} ${nome}`, cor: tokenValue(body, nome) }))
}

describe('[UC-CONTEUDO-003] tokens --code-* com contraste medido (conteudo.css)', () => {
  // Os tokens escuros do conteudo.css valem no escuro clássico e no Lumen escuro; os claros,
  // no claro clássico e no Lumen claro. A folha de impressão (index.css) tem fundo próprio.
  const CASES = [
    {
      selector: ':root,\n[data-theme=\'dark\']',
      fundos: [...themeBackgrounds('tokens', "[data-theme='dark']"), ...themeBackgrounds('lumen', "[data-interface='lumen'][data-theme='dark']")],
    },
    {
      selector: '[data-theme=\'light\']',
      fundos: [...themeBackgrounds('tokens', "[data-theme='light']"), ...themeBackgrounds('lumen', "[data-interface='lumen']")],
    },
    {
      selector: '  html[data-impressao] .folha-impressao',
      fundos: [{ nome: 'folha de impressão', cor: '#f1f1f1' }, { nome: 'papel', cor: '#ffffff' }],
    },
  ]

  it('os fundos são lidos dos temas, inclusive as superfícies do Lumen escuro', () => {
    for (const { fundos } of CASES) {
      for (const fundo of fundos) expect(fundo.cor, fundo.nome).toMatch(/^#[0-9a-f]{6}$/)
    }
    const escuros = CASES[0].fundos.map((fundo) => fundo.cor)
    for (const cor of ['#191c25', '#10121a', '#20242e', '#191e29', '#11141c']) expect(escuros).toContain(cor)
  })

  it.each(CASES)('$selector: os cinco tokens existem e passam de 4,5:1', ({ selector, fundos }) => {
    const body = block(selector)
    expect(body).not.toBe('')
    for (const name of CODE_TOKENS) {
      const value = tokenValue(body, name)
      expect(value, `${name} em ${selector}`).toMatch(/^#/)
      for (const fundo of fundos) {
        expect(contrastRatio(value, fundo.cor), `${name} ${value} sobre ${fundo.nome} ${fundo.cor}`).toBeGreaterThanOrEqual(4.5)
      }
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

// Termo da Busca marcado dentro do código (ajuste 1 do AG6): o mark.busca-marca do index.css
// tem color: inherit e fundo color-mix(--warning 30%, transparent). Dentro de um .tk-*, a cor
// do token sobre a marca ficava entre 3,1:1 e 4,4:1. A conta abaixo compõe a marca sobre o
// --surface-2 do bloco com as cores de tokens.css e lumen.css, como o navegador faz.
// color-mix(in srgb, cor 30%, transparent) sobre o fundo: 30% da cor e 70% do fundo.
function markOver(warning, fundo) {
  return blend(warning, fundo, 0.3)
}

describe('[UC-CONTEUDO-003] termo da Busca marcado dentro do código continua legível', () => {
  const THEMES = [
    { nome: 'clássico escuro', css: 'tokens', selector: "[data-theme='dark']", codigo: ":root,\n[data-theme='dark']" },
    { nome: 'clássico claro', css: 'tokens', selector: "[data-theme='light']", codigo: "[data-theme='light']" },
    { nome: 'Lumen claro', css: 'lumen', selector: "[data-interface='lumen']", codigo: "[data-theme='light']" },
    { nome: 'Lumen escuro', css: 'lumen', selector: "[data-interface='lumen'][data-theme='dark']", codigo: ":root,\n[data-theme='dark']" },
  ]

  it('a regra do conteudo.css devolve a cor do texto ao termo marcado dentro do bloco', () => {
    expect(CSS.replace(/\s+/g, ' ')).toMatch(/\.prose-iclass pre mark\.busca-marca \{ color: var\(--text\); \}/)
    // Desde a F2a o mark.busca-marca do index.css também usa a cor do texto (o trecho do
    // resultado da Busca é text-muted); a regra do bloco de código continua valendo, mais
    // específica, se o index.css mudar.
    const index = readFileSync(join(__dirname, '../index.css'), 'utf8')
    expect(index).toMatch(/mark\.busca-marca \{[^}]*color: var\(--text\)/)
  })

  it.each(THEMES)('$nome: --text sobre a marca no bloco passa de 4,5:1 (a cor do token não passava)', ({ css, selector, codigo }) => {
    const body = themeBlock(THEME_CSS[css], selector)
    const text = tokenValue(body, '--text')
    const warning = tokenValue(body, '--warning')
    const surface2 = tokenValue(body, '--surface-2')
    expect([text, warning, surface2].every((v) => v.startsWith('#')), `${selector}: ${text} ${warning} ${surface2}`).toBe(true)
    const fundo = markOver(warning, surface2)
    expect(contrastRatio(text, fundo), `--text ${text} sobre ${fundo}`).toBeGreaterThanOrEqual(4.5)
    // O motivo da regra: alguma cor de token sobre a marca fica abaixo de 4,5:1.
    const tokens = CODE_TOKENS.map((name) => contrastRatio(tokenValue(block(codigo), name), fundo))
    expect(Math.min(...tokens)).toBeLessThan(4.5)
  })
})

describe('[UC-CONTEUDO-003] bloco de código sem o recuo do código no meio do texto', () => {
  it('pre code zera fundo e recuo (a primeira linha do bloco alinha com as outras)', () => {
    expect(CSS.replace(/\s+/g, ' ')).toMatch(/\.prose-iclass pre code \{ background: none; padding: 0; border-radius: 0; \}/)
  })
})
