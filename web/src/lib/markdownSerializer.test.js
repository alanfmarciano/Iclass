import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { markdownToHtml } from './contentMarkdown'
import * as contentMarkdown from './contentMarkdown'
import { htmlToMarkdown, keepSourceForm, markEditorState, roundTripSafe } from './markdownSerializer'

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
    // O &nbsp; entre duas palavras é do texto e fica (ajuste 2 do AG8); o do fim, não.
    expect(back).toBe('Olá&nbsp;mundo **forte** e *itálico*solto\n\n## Título \\#\n\nVeja\\![link](https://x.com) C:\\\\**x**\n')
    const html = parse(markdownToHtml(back))
    expect(html.querySelector('h2').textContent).toBe('Título #')
    expect(html.querySelector('img')).toBeNull()
    expect(html.querySelectorAll('p')[1].textContent).toBe('Veja!link C:\\x')
  })

  it('a sessão do instrutor sai do link, da imagem e do HTML cru', () => {
    const back = fromHtml('<p><a href="/uploads/a.pdf?access=SEGREDO">pdf</a> <img src="/uploads/x.png?access=SEGREDO" alt="x" width="50" loading="lazy" decoding="async"></p>')
    expect(back).toBe('[pdf](/uploads/a.pdf) <img src="/uploads/x.png" alt="x" width="50">\n')
  })

  it('Enter dentro do bloco de código (<br> do Chrome, <div> por linha) vira linha nova, sem grudar', () => {
    // Revisor do AG8: 'a = 1<br>b = 2' virava 'a = 1b = 2' (o textContent descartava o <br>).
    expect(fromHtml('<pre><code class="language-python">a = 1<br>b = 2\n</code></pre>')).toBe('```python\na = 1\nb = 2\n```\n')
    expect(fromHtml('<pre><code>linha1<div>linha2</div><div><br></div><div>linha4</div></code></pre>')).toBe('```\nlinha1\nlinha2\n\nlinha4\n```\n')
    // O mesmo no caminho do editor: Enter no fim da primeira linha de um bloco que veio do arquivo.
    const root = parse(markdownToHtml('```python\nx = 1\ny = 2\n```\n'))
    const text = root.querySelector('code').firstChild
    text.splitText('x = 1'.length)
    text.after(root.ownerDocument.createElement('br'), root.ownerDocument.createTextNode('z = 3'))
    expect(htmlToMarkdown(root)).toBe('```python\nx = 1\nz = 3\ny = 2\n```\n')
    // Código no meio do texto com quebra: espaço, sem juntar as palavras.
    expect(fromHtml('<p>use <code>a<br>b</code></p>')).toBe('use `a b`\n')
  })

  it('<details> aberto no editor para editar a resposta é salvo como veio do arquivo', () => {
    const markdown = '<details open>\n<summary>A</summary>\n\nx\n\n</details>\n\n<details>\n<summary>Ver resposta</summary>\n\ny\n\n</details>\n'
    const root = parse(markdownToHtml(markdown))
    markEditorState(root)
    const [first, second] = root.querySelectorAll('details')
    first.removeAttribute('open')
    second.setAttribute('open', '')
    second.querySelector('p').textContent = 'y editado'
    const back = htmlToMarkdown(root)
    expect(back).toBe('<details open>\n<summary>A</summary>\n\nx\n\n</details>\n\n<details>\n<summary>Ver resposta</summary>\n\ny editado\n\n</details>\n')
    expect(back).not.toContain('data-iclass')
    // Sem a anotação (HTML de fora), o open fica como está.
    expect(fromHtml('<details open><summary>S</summary><p>t</p></details>')).toContain('<details open>')
  })

  it('negritos vizinhos (<strong> e <b> do navegador) saem juntos, sem asteriscos para o aluno', () => {
    // Revisor do AG8: '<b>a</b><b>b</b>' virava '**a****b**' e o aluno lia 'a****b'.
    const back = fromHtml('<p><strong>Rede</strong><b>s</b> e <i>x</i><span><i>y</i></span>, <del>a</del><s>b</s>; <em>e</em><strong>f</strong>; 2*<b>3</b> e <b>4</b>*5</p>')
    expect(back).toBe('**Redes** e *xy*, ~~ab~~; *e*<strong>f</strong>; 2\\***3** e **4**\\*5\n')
    const html = parse(markdownToHtml(back))
    expect(html.textContent).toBe('Redes e xy, ab; ef; 2*3 e 4*5\n')
    expect(Array.from(html.querySelectorAll('strong')).map((el) => el.textContent)).toEqual(['Redes', 'f', '3', '4'])
    expect(html.querySelector('em').textContent).toBe('xy')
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

  it('nota escondida com definição de link sem uso ([//]: # (nota)) não é segura; a usada é', () => {
    // Revisor do AG8: a nota sumia ao salvar pelo Visual e a trava dizia seguro.
    expect(roundTripSafe('Texto\n\n[//]: # (nota do professor)\n')).toEqual({ seguro: false, motivos: ['nota escondida ou definição de link sem uso ([//]:)'] })
    expect(roundTripSafe('x [y][r]\n\n[r]: http://a\n[s]: http://b\n').motivos).toEqual(['nota escondida ou definição de link sem uso ([s]:)'])
    // Usadas ([texto][rótulo], [rótulo][] e [rótulo]) viram link comum com o mesmo endereço.
    expect(roundTripSafe('Veja [a][ref], [b] e [C d][].\n\n[ref]: http://x\n[b]: http://y\n[c  D]: http://z\n')).toEqual({ seguro: true, motivos: [] })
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

// Achados do revisor do AG8 (rodada 2).
describe('[UC-CONTEUDO-005] htmlToMarkdown: preço e fórmula de planilha, ênfase dentro de ênfase e &nbsp;', () => {
  it('o trecho entre dois R$ é texto: os * da fórmula de planilha ficam com barra e o aluno lê os asteriscos', () => {
    // Revisor: 'R$ 10 ... R$ 30' era tratado como fórmula e saía sem barra; o leitor mostrava
    // '=B2<em>C2</em>D2'.
    const back = fromHtml('<p>Se custa R$ 10 a fórmula =B2*C2*D2 dá R$ 30.</p>')
    expect(back).toBe('Se custa R$ 10 a fórmula =B2\\*C2\\*D2 dá R$ 30.\n')
    const leitor = parse(markdownToHtml(back, { leitor: true }))
    expect(leitor.textContent.trim()).toBe('Se custa R$ 10 a fórmula =B2*C2*D2 dá R$ 30.')
    expect(leitor.querySelector('em, math')).toBeNull()
    // '<', '&' e '_' entre dois R$ também: com barra quando o Markdown os leria diferente.
    const sheet = fromHtml('<p>R$ 5 se A1&lt;B1 &amp;copy; _nome_ R$ 6</p>')
    expect(sheet).toBe('R$ 5 se A1\\<B1 \\&copy; \\_nome\\_ R$ 6\n')
    expect(parse(markdownToHtml(sheet, { leitor: true })).textContent.trim()).toBe('R$ 5 se A1<B1 &copy; _nome_ R$ 6')
    // A fórmula de verdade continua sem barra, mesmo no meio de preços.
    const formula = fromHtml('<p>Por R$ 10, a área $x_1*y_2$ e R$ 20 *promo*</p>')
    expect(formula).toBe('Por R$ 10, a área $x_1*y_2$ e R$ 20 \\*promo\\*\n')
    expect(parse(markdownToHtml(formula, { leitor: true })).querySelectorAll('math')).toHaveLength(1)
    expect(roundTripSafe('Preço R$ 10 \\*promo\\* e R$ 20 =B2*C2\n')).toEqual({ seguro: true, motivos: [] })
  })

  it('ênfase dentro da mesma ênfase sai com a tag crua, sem asteriscos para o aluno', () => {
    const back = fromHtml('<p><strong>a<b>b</b></strong> <i>c<i>d</i></i> <del>e<s>f</s></del> <strong>g<b>h</b>i</strong></p>')
    expect(back).toBe('**a<b>b</b>** *c<i>d</i>* ~~e<s>f</s>~~ **g<b>h</b>i**\n')
    const html = parse(markdownToHtml(back))
    expect(html.textContent.trim()).toBe('ab cd ef ghi')
    expect(html.querySelectorAll('strong b, em i, del s')).toHaveLength(4)
  })

  it('&nbsp; entre duas palavras fica; o do fim do texto e o junto de outro espaço viram espaço', () => {
    expect(fromHtml('<p>10\u00a0km, R$\u00a010 e 2\u00a0*\u00a03</p>')).toBe('10&nbsp;km, R$&nbsp;10 e 2&nbsp;\\*&nbsp;3\n')
    expect(fromHtml('<p>dois\u00a0 espaços e fim\u00a0</p><p>\u00a0</p>')).toBe('dois  espaços e fim\n')
    const markdown = 'A distância é 10&nbsp;km.\n'
    expect(viaEditor(markdown)).toBe(markdown)
    expect(roundTripSafe(markdown)).toEqual({ seguro: true, motivos: [] })
  })
})

describe('[UC-CONTEUDO-005] roundTripSafe: motivo do cifrão só quando aparece fórmula', () => {
  it('parágrafo com R$ que muda por outro motivo não fala de cifrão com barra', () => {
    const check = roundTripSafe('Preço R$ 10 <b>a</b><b>b</b>\n')
    expect(check.seguro).toBe(false)
    expect(check.motivos).toEqual(['parágrafo com formatação especial (“Preço R$ 10 ab”)'])
    expect(roundTripSafe('Custa \\$x\\$ por hora.\n').motivos[0]).toMatch(/^cifrão escrito com barra/)
  })
})

// Revisor do AG8 (rodada 2): salvar uma palavra mudada pelo Visual reescrevia o arquivo
// inteiro ('*   ' virava '- ', 'imagens/x' virava '/imagens/x', '|---|' virava '| --- |').
describe('[UC-CONTEUDO-005] htmlToMarkdown com o original: só o bloco mexido muda no arquivo', () => {
  const ORIGINAL = [
    '# Redes',
    'Texto logo abaixo do título.',
    '',
    '*   item um',
    '*   item dois',
    '',
    '![Topologia](imagens/redes/topologia.svg)',
    '',
    '|Camada|Porta|',
    '|---|---|',
    '|HTTP|80|',
    '',
    'Parágrafo que o professor vai mudar.',
    '',
    '<details>',
    '<summary>Ver resposta</summary>',
    '<b>Resposta:</b> C.',
    '</details>',
  ].join('\n')

  function editParagraph(markdown, from, to) {
    const root = parse(markdownToHtml(markdown))
    markEditorState(root)
    root.querySelectorAll('details').forEach((details) => details.setAttribute('open', ''))
    const paragraph = Array.from(root.querySelectorAll('p')).find((p) => p.textContent === from)
    paragraph.textContent = to
    return root
  }

  it('mudar um parágrafo grava só esse parágrafo; o resto fica letra por letra como estava', () => {
    const root = editParagraph(ORIGINAL, 'Parágrafo que o professor vai mudar.', 'Parágrafo mudado pelo professor.')
    const back = htmlToMarkdown(root, { original: ORIGINAL })
    expect(back).toBe(ORIGINAL.replace('Parágrafo que o professor vai mudar.', 'Parágrafo mudado pelo professor.'))
    // Sem o original, o serializador escreve do jeito dele (o que a importação usa).
    expect(htmlToMarkdown(root)).toContain('- item um')
    const shown = (markdown) => markdownToHtml(markdown, { leitor: true }).replace(/\s+</g, '<').trim()
    expect(shown(back)).toBe(shown(htmlToMarkdown(root)))
  })

  it('sem mudança, devolve o arquivo como veio (até com CRLF e sem linha nova no fim)', () => {
    const crlf = '# Título\r\n\r\n*   a\r\n*   b\r\n\r\nfim'
    expect(htmlToMarkdown(parse(markdownToHtml(crlf)), { original: crlf })).toBe(crlf)
  })

  it('bloco novo entra na forma do serializador, entre os do arquivo', () => {
    const root = parse(markdownToHtml(ORIGINAL))
    const extra = root.ownerDocument.createElement('p')
    extra.textContent = 'Parágrafo novo com *asteriscos*.'
    root.querySelector('h1').after(extra)
    const back = htmlToMarkdown(root, { original: ORIGINAL })
    expect(back.startsWith('# Redes\n\nParágrafo novo com \\*asteriscos\\*.\n\nTexto logo abaixo do título.\n\n*   item um\n')).toBe(true)
    expect(back).toContain('|Camada|Porta|\n|---|---|')
  })

  it('quando juntar com o arquivo mudaria o que o aluno vê, fica tudo na forma do serializador', () => {
    // Apagar o parágrafo do meio deixa duas listas numeradas vizinhas: com o '1.' do arquivo
    // nas duas, viravam uma lista só. O serializador troca o marcador da segunda ('1)').
    const original = '1. a\n\nmeio\n\n1. b\n'
    const root = parse(markdownToHtml(original))
    root.querySelector('p').remove()
    const back = htmlToMarkdown(root, { original })
    expect(back).toBe(htmlToMarkdown(root))
    expect(parse(markdownToHtml(back)).querySelectorAll('ol')).toHaveLength(2)
    expect(keepSourceForm(original, '')).toBe('')
    expect(keepSourceForm('', 'x\n')).toBe('x\n')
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
    // Com o original (o caminho do Editor), sem mudança volta o arquivo, letra por letra.
    expect(htmlToMarkdown(parse(markdownToHtml(markdown)), { original: markdown })).toBe(markdown)
  }, 20000)
})
