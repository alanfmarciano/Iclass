import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { markdownToHtml } from './contentMarkdown'
import * as contentMarkdown from './contentMarkdown'
import { htmlToMarkdown, roundTripSafe } from './markdownSerializer'

// Editor sem perda (fase 4, AG8; L4U e CRIT-10, D11 e contrato C-G3-2 do G3). O editor visual
// mostra markdownToHtml(apostila) e salva htmlToMarkdown(editor): a volta tem de dar a mesma
// apostila para o aluno (modo leitor) e no modo padrão.

function parse(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

// O caminho do editor visual: Markdown -> HTML do editor -> Markdown salvo.
function viaEditor(markdown) {
  return htmlToMarkdown(parse(markdownToHtml(markdown)))
}

function fromHtml(html) {
  return htmlToMarkdown(parse(html))
}

describe('[UC-CONTEUDO-005] htmlToMarkdown: ida e volta fiel pelo editor visual', () => {
  it('contentMarkdown.js reexporta o serializador (quem já importava de lá continua igual)', () => {
    expect(contentMarkdown.htmlToMarkdown).toBe(htmlToMarkdown)
    expect(contentMarkdown.roundTripSafe).toBe(roundTripSafe)
  })

  it('tabela do GitHub com alinhamento, código e barra escapada dentro da célula', () => {
    const markdown = '| Camada | Protocolo | Porta |\n|:--|:-:|--:|\n| Aplicação | `a\\|b` | 80 |\n| Transporte | **TCP** | 443 |\n'
    const back = viaEditor(markdown)
    expect(back).toBe('| Camada | Protocolo | Porta |\n| :--- | :---: | ---: |\n| Aplicação | `a\\|b` | 80 |\n| Transporte | **TCP** | 443 |\n')
    expect(markdownToHtml(back)).toBe(markdownToHtml(markdown))
  })

  it('tabela com colspan, legenda ou bloco na célula sai como <table> crua, inteira', () => {
    const back = viaEditor('<table><caption>Pinos</caption><tr><td colspan="2">par trançado</td></tr><tr><td>1</td><td>2</td></tr></table>\n')
    expect(back).toContain('<table><caption>Pinos</caption>')
    expect(back).toContain('<td colspan="2">par trançado</td>')
    expect(back).not.toContain('tabela-rolagem')
    expect(roundTripSafe('<table><tr><td colspan="2">a</td></tr></table>').seguro).toBe(true)
  })

  it('cerca de código com a linguagem, com crases dentro, e títulos h4 a h6, linha e riscado', () => {
    const markdown = '```python\ndef f():\n    return "```"\n```\n\n````text\n```\ncerca dentro do código\n```\n````\n\n#### Quatro\n\n##### Cinco\n\n###### Seis\n\n---\n\n~~riscado~~ e texto\n'
    const back = viaEditor(markdown)
    expect(back).toBe(markdown)
    expect(markdownToHtml(back)).toBe(markdownToHtml(markdown))
    expect(markdownToHtml(back, { leitor: true })).toBe(markdownToHtml(markdown, { leitor: true }))
  })

  it('listas aninhadas, numeradas a partir de N, com tarefa, soltas e duas listas seguidas', () => {
    const tight = '- a\n- b\n  - c\n    1. d\n\n3. três\n4. quatro\n\n- [ ] fazer\n- [x] feito\n'
    expect(viaEditor(tight)).toBe(tight)
    const loose = '- a\n\n- b\n\n  parágrafo\n\n- c\n'
    expect(viaEditor(loose)).toBe(loose)
    const twoLists = fromHtml('<ul><li>um</li></ul><ul><li>dois</li></ul><ol><li>a</li></ol><ol start="5"><li>b</li></ol>')
    expect(twoLists).toBe('- um\n\n* dois\n\n1. a\n\n5) b\n')
    expect(parse(markdownToHtml(twoLists)).querySelectorAll('ul')).toHaveLength(2)
  })

  it('<details> das apostilas: a tag e o <summary> ficam crus e a resposta continua em Markdown', () => {
    const markdown = '<details>\n<summary>👀 Ver Resposta e Explicação</summary>\n\n**Resposta:** C) Nuvem.\n**Por que?** Porque sim.\n</details>\n\n---\n'
    const back = viaEditor(markdown)
    expect(back).toBe('<details>\n<summary>👀 Ver Resposta e Explicação</summary>\n\n**Resposta:** C) Nuvem.\n**Por que?** Porque sim.\n\n</details>\n\n---\n')
    const html = parse(markdownToHtml(back))
    expect(html.querySelector('details > summary').textContent).toBe('👀 Ver Resposta e Explicação')
    expect(html.querySelector('details > p > strong').textContent).toBe('Resposta:')
    expect(html.querySelector('hr')).not.toBeNull()
  })

  it('sub, sup, kbd, mark e elemento com atributo ficam como HTML cru', () => {
    const markdown = 'H<sub>2</sub>O e x<sup>2</sup>, <kbd>Ctrl</kbd>+<kbd>C</kbd> e <mark>marcado</mark>\n\n<p align="center">centro</p>\n\n<div class="caixa">\n\ntexto **forte**\n\n</div>\n'
    const back = viaEditor(markdown)
    expect(back).toContain('H<sub>2</sub>O e x<sup>2</sup>, <kbd>Ctrl</kbd>+<kbd>C</kbd> e <mark>marcado</mark>')
    expect(back).toContain('<p align="center">centro</p>')
    expect(back).toContain('<div class="caixa">\n\ntexto **forte**\n\n</div>')
    expect(roundTripSafe(markdown)).toEqual({ seguro: true, motivos: [] })
  })

  it('imagem e link com título, link automático, código com crase e quebra de linha', () => {
    const markdown = '![foto](/uploads/a.png "Legenda") [site](https://x.com "Título") <https://y.com>\n\nUse `` a`b `` e `x` aqui. Linha<br>\nquebrada\n'
    const back = viaEditor(markdown)
    expect(back).toContain('![foto](/uploads/a.png "Legenda") [site](https://x.com "Título") <https://y.com>')
    expect(back).toContain('``a`b``')
    expect(back).toContain('Linha<br>\nquebrada')
    expect(markdownToHtml(back)).toBe(markdownToHtml(markdown))
  })

  it('escapa só o que o Markdown leria diferente', () => {
    const markdown = '2\\*3\\*4 e \\&copy; aqui\n\n\\# não é título\n\n\\- não é item\n\n1\\. não é lista\n\n\\[1]: não é nota\n\n\\---\n'
    const back = viaEditor(markdown)
    expect(back).toBe('2\\*3\\*4 e \\&copy; aqui\n\n\\# não é título\n\n\\- não é item\n\n1\\. não é lista\n\n\\[1]: não é nota\n\n\\---\n')
    expect(markdownToHtml(back)).toBe(markdownToHtml(markdown))
    // Texto comum fica sem barra nenhuma (snake_case, R$, 2 * 3).
    expect(viaEditor('arquivo_de_rede.txt custa R$ 10 e 2 * 3 = 6\n')).toBe('arquivo_de_rede.txt custa R$ 10 e 2 * 3 = 6\n')
  })

  it('fórmulas $...$ e avisos > [!NOTE] passam pelo editor visual sem mudar', () => {
    const markdown = 'A área é $x_{1}^2$ e a razão $\\frac{a}{b}$, por R$ 10.\n\n$$\n\\sum_{i=1}^{n} i\n$$\n\n> [!NOTE]\n> Cuidado com o cabo.\n'
    const back = viaEditor(markdown)
    expect(back).toBe(markdown)
    const leitor = parse(markdownToHtml(back, { leitor: true }))
    expect(leitor.querySelectorAll('math')).toHaveLength(3)
    expect(leitor.querySelector('.aviso-nota')).not.toBeNull()
  })

  it('o que o editor do navegador produz: <b>, <i>, &nbsp;, <span> e parágrafo vazio', () => {
    const back = fromHtml('<p>Olá&nbsp;mundo <b>forte</b> e <i>itálico</i><span>solto</span></p><p><br></p><h2>Título #</h2><p>Veja!<a href="https://x.com">link</a> C:\\<strong>x</strong></p>')
    expect(back).toBe('Olá mundo **forte** e *itálico*solto\n\n## Título \\#\n\nVeja\\![link](https://x.com) C:\\\\**x**\n')
    const html = parse(markdownToHtml(back))
    expect(html.querySelector('h2').textContent).toBe('Título #')
    expect(html.querySelector('img')).toBeNull()
    expect(html.querySelectorAll('p')[1].textContent).toBe('Veja!link C:\\x')
  })

  it('a sessão do instrutor sai do link, da imagem e do HTML cru', () => {
    const back = fromHtml('<p><a href="/uploads/a.pdf?access=SEGREDO">pdf</a> <img src="/uploads/x.png?access=SEGREDO" alt="x" width="50" loading="lazy" decoding="async"></p>')
    expect(back).toBe('[pdf](/uploads/a.pdf) <img src="/uploads/x.png" alt="x" width="50">\n')
  })

  it('o conversor antigo destruía tabela, linguagem, h4, linha e <details>; o novo não', () => {
    const markdown = '#### Passo\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```python\nx = 1\n```\n\n---\n\n<details>\n<summary>Ver</summary>\n\nResposta\n\n</details>\n'
    const html = parse(markdownToHtml(viaEditor(markdown)))
    expect(html.querySelector('h4').textContent).toBe('Passo')
    expect(html.querySelectorAll('table td')).toHaveLength(2)
    expect(html.querySelector('pre code').className).toBe('language-python')
    expect(html.querySelector('hr')).not.toBeNull()
    expect(html.querySelector('details summary').textContent).toBe('Ver')
  })
})

describe('[UC-CONTEUDO-005] roundTripSafe: o modo visual só abre o que preserva', () => {
  it('apostila vazia ou comum é segura', () => {
    expect(roundTripSafe('')).toEqual({ seguro: true, motivos: [] })
    expect(roundTripSafe('# Redes\n\nTexto **forte**.\n')).toEqual({ seguro: true, motivos: [] })
  })

  it('comentário, HTML que o editor não mostra e MathML escrito à mão não são seguros', () => {
    expect(roundTripSafe('<!-- nota do professor -->\n\nTexto\n')).toEqual({ seguro: false, motivos: ['comentário escondido (<!-- ... -->)'] })
    const iframe = roundTripSafe('Vídeo:\n\n<iframe src="https://exemplo.com/v"></iframe>\n')
    expect(iframe.seguro).toBe(false)
    expect(iframe.motivos).toContain('HTML que o editor visual não mostra (<iframe>)')
    const math = roundTripSafe('<math><mi>x</mi></math>\n')
    expect(math.seguro).toBe(false)
    expect(math.motivos[0]).toBe('fórmula escrita em MathML (<math>)')
  })

  it('cifrão escrito com barra viraria fórmula: não é seguro, com o trecho no motivo', () => {
    const check = roundTripSafe('Custa \\$x\\$ por hora.\n')
    expect(check.seguro).toBe(false)
    expect(check.motivos).toEqual(['cifrão escrito com barra (\\$), que viraria fórmula (“Custa $x$ por hora.”)'])
  })

  it('fórmula com \\{ (a barra some no editor) não é segura e o motivo diz que é fórmula', () => {
    const check = roundTripSafe('O conjunto $\\{a, b\\}$ tem dois itens.\n')
    expect(check.seguro).toBe(false)
    expect(check.motivos[0]).toMatch(/^fórmula \(“/)
  })
})

// Todas as apostilas de content/ (as cópias iguais contam uma vez): passam pela trava e a
// segunda volta pelo editor já não muda nada.
const CONTENT_DIR = join(__dirname, '../../../content')
const UNIQUE_FILES = (() => {
  const seen = new Set()
  return readdirSync(CONTENT_DIR).filter((name) => name.endsWith('.md')).sort().filter((name) => {
    const hash = createHash('sha256').update(readFileSync(join(CONTENT_DIR, name))).digest('hex')
    if (seen.has(hash)) return false
    seen.add(hash)
    return true
  })
})()

describe('[UC-CONTEUDO-005] corpus: as apostilas atuais pelo editor visual', () => {
  it('há apostilas com tabela, <details> e código no corpus', () => {
    const all = UNIQUE_FILES.map((name) => readFileSync(join(CONTENT_DIR, name), 'utf8')).join('\n')
    expect(UNIQUE_FILES.length).toBeGreaterThan(10)
    expect(all).toMatch(/^\|.*\|$/m)
    expect(all).toContain('<details>')
    expect(all).toContain('```excel')
  })

  it.each(UNIQUE_FILES)('%s: abre no Visual e salva sem perder nada', (name) => {
    const markdown = readFileSync(join(CONTENT_DIR, name), 'utf8')
    expect(roundTripSafe(markdown)).toEqual({ seguro: true, motivos: [] })
    const back = viaEditor(markdown)
    // A segunda volta pelo editor já não muda o texto (salvar de novo não mexe em nada).
    expect(viaEditor(back)).toBe(back)
  }, 20000)
})
