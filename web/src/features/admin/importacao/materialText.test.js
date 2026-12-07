// Texto da importação de material de fora (materialText.js), subetapa Atx da fase 4: as
// pendências do AG9b (acentos trocados só em parte do texto) e do AG9d (título que travava a
// importação numa linha com milhares de espaços).
// [UC-PACOTE-201] o texto UTF-8 relido como Latin-1 (os acentos trocados) volta certo trecho a
//   trecho, só nas sequências típicas da troca: a palavra ou a frase trocada num parágrafo
//   certo, o parágrafo colado todo trocado (também quando cita a codificação), o item de lista
//   e a célula da tabela; o texto certo, o que explica a troca (com acento certo), o exemplo
//   entre aspas e o código ficam como estão; a apostila .md e a mesma em HTML dão o mesmo
//   texto. O título da apostila é lido em tempo linear. O conversor avisa 'cifrão ambíguo' no
//   relatório quando um trecho entre dois '$' parece dinheiro, sugerindo escrever \$.
import { describe, expect, it } from 'vitest'
import { ambiguousDollarNote, decodeText, firstHeading, markdownPassages } from './materialText'
import { convertHtml } from './materialConverter'
import { planUnitPackage, sourceFromMap } from './ucPackagePlan'
import { markdownToHtml } from '../../../lib/contentMarkdown'

const enc = (value) => new TextEncoder().encode(value)
// UTF-8 relido como Latin-1 (montado aqui, para o arquivo não cair na varredura de
// test/backend/text-encoding.test.js).
const broken = (value) => new TextDecoder('windows-1252').decode(enc(value))
// Texto certo com bem mais acentos que qualquer trecho trocado dos casos.
const CERTO = 'Esta apostila é sobre funções, laços, condições e decisões na programação de computadores. Um algoritmo é uma sequência finita de passos que resolve um problema; nesta aula vamos escrever algoritmos em português estruturado e testar cada passo com valores de exemplo.'
const md = (...blocks) => `# Introdução\n\n${CERTO}\n\n${blocks.join('\n\n')}\n`
const fix = (markdown) => decodeText(enc(markdown))
const html = (body) => convertHtml({ html: `<h1>Introdução</h1><p>${CERTO}</p>${body}`, caminho: 'SA1/a.html' })

describe('[UC-PACOTE-201] acentos trocados só em parte: corrigidos trecho a trecho', () => {
  it('a palavra trocada dentro de um parágrafo certo volta certa (antes ficava trocada)', () => {
    const result = fix(md(`A ${broken('instalação')} do programa é rápida e fácil, basta seguir os passos.`))
    expect(result).toEqual({ text: md('A instalação do programa é rápida e fácil, basta seguir os passos.'), encoding: 'utf-8', repaired: true })
    expect(html(`<p>A ${broken('instalação')} do programa é rápida e fácil.</p>`).markdown).toContain('A instalação do programa é rápida e fácil.')
  })

  it('a frase colada no meio de um parágrafo certo, cheio de acentos, volta certa', () => {
    const paragrafo = (frase) => `Ótimo: o programa é rápido, prático e não pesa no computador da sala. ${frase} Depois, abra o menu e escolha a opção da lição.`
    expect(fix(md(paragrafo(broken('Não esqueça da instalação.')))).text).toBe(md(paragrafo('Não esqueça da instalação.')))
    expect(html(`<p>${paragrafo(broken('Não esqueça da instalação.'))}</p>`).markdown).toContain(paragrafo('Não esqueça da instalação.'))
  })

  it("o parágrafo todo trocado que cita 'codificação' ou 'UTF-8' volta certo (o cenário da 3ª rodada do AG9b)", () => {
    for (const frase of ['Este parágrafo foi colado de um arquivo com a codificação errada: não, ação, função.', 'Exemplo em UTF-8 lido como Latin-1: ação']) {
      expect(fix(md(broken(frase)))).toEqual({ text: md(frase), encoding: 'utf-8', repaired: true })
      const result = html(`<p>${broken(frase)}</p>`)
      expect(result.markdown).toContain(frase)
      expect(result.avisos.map((item) => item.codigo)).toContain('codificacao_trocada')
    }
  })

  it('quem explica a troca (fala de codificação e tem acento certo) e o exemplo entre aspas ficam como estão', () => {
    const explica = `Em UTF-8 lido como Latin-1, a palavra ação vira ${broken('ação')}.`
    const aspas = `Quando o arquivo é relido errado, o "é" aparece como "${broken('é')}".`
    for (const trecho of [explica, aspas]) {
      expect(fix(md(trecho))).toMatchObject({ text: md(trecho), repaired: false, mixed: true })
      const result = html(`<p>${trecho}</p>`)
      expect(result.markdown).toContain(trecho)
      expect(result.avisos.map((item) => item.codigo)).toEqual(expect.arrayContaining(['codificacao_mista']))
    }
  })

  it('no .md, o item de lista e a célula da tabela trocados entre itens certos voltam certos, como no HTML', () => {
    const certos = ['Primeiro passo é ótimo', 'Terceiro passo está certo', 'Quarto passo também é fácil', 'Quinto passo é o último']
    const lista = [`- ${certos[0]}`, `- ${broken('Segundo item também não é ruim')}`, ...certos.slice(1).map((item) => `- ${item}`)].join('\n')
    expect(fix(md(lista)).text).toContain('\n- Segundo item também não é ruim\n')
    const htmlLista = html(`<ul><li>${certos[0]}</li><li>${broken('Segundo item também não é ruim')}</li>${certos.slice(1).map((item) => `<li>${item}</li>`).join('')}</ul>`)
    expect(htmlLista.markdown).toContain('Segundo item também não é ruim')

    const tabela = ['| Coluna | Descrição |', '| --- | --- |', '| A | Está certa e é ótima |', `| B | ${broken('Esta descrição está trocada')} |`, '| C | Também está certa |'].join('\n')
    expect(fix(md(tabela)).text).toContain(`\n| B | Esta descrição está trocada |\n`)
    const htmlTabela = html(`<table><tr><th>Coluna</th><th>Descrição</th></tr><tr><td>A</td><td>Está certa e é ótima</td></tr><tr><td>B</td><td>${broken('Esta descrição está trocada')}</td></tr><tr><td>C</td><td>Também está certa</td></tr></table>`)
    expect(htmlTabela.markdown).toContain('| B | Esta descrição está trocada |')
  })

  it('o código (na linha, em bloco cercado ou recuado) de uma apostila certa fica como está', () => {
    const codigo = [`Use \`${broken('ação')}\` no exemplo.`, '```', broken('print("ação")'), '```', `    ${broken('recuado = "função"')}`].join('\n\n')
    const result = fix(md(`${broken('Parágrafo colado com acentos trocados.')}`, codigo))
    expect(result.text).toBe(md('Parágrafo colado com acentos trocados.', codigo))
    expect(result).toMatchObject({ repaired: true, mixed: true })
    // Só o código com acentos trocados: nada muda, nem na apostila toda sem acento certo.
    expect(fix(`# Exemplo\n\nUse \`${broken('ação')}\` no exemplo.\n`)).toMatchObject({ text: `# Exemplo\n\nUse \`${broken('ação')}\` no exemplo.\n`, repaired: false, mixed: true })
    expect(convertHtml({ html: `<h1>Exemplo</h1><p>Use <code>${broken('ação')}</code> no exemplo.</p>`, caminho: 'a.html' }).avisos.map((item) => item.codigo)).toContain('codificacao_mista')
  })

  it("a palavra em maiúsculas terminada em 'Ã' seguida de aspas no texto certo não vira outra letra", () => {
    // 'IRMÃ' e as aspas que fecham têm os mesmos caracteres de um 'Ô' trocado (montado aqui,
    // pela mesma razão do broken()).
    const irma = `IRM${String.fromCharCode(0xc3, 0x201d)}`
    const certo = `Ela gritou “${irma} e todos riram; a lição é fácil.`
    expect(fix(md(certo))).toMatchObject({ text: md(certo), repaired: false, mixed: true })
    expect(fix(`# A ${irma}\n`)).toMatchObject({ text: `# A ${irma}\n`, repaired: false, mixed: true })
    expect(html(`<p>${certo}</p>`).markdown).toContain(certo)
    // No trecho que está trocado sem dúvida, o mesmo par volta certo (o 'Ô' do fim da palavra).
    expect(fix(md(broken('O METRÔ da estação fica longe.'))).text).toContain('\nO METRÔ da estação fica longe.\n')
  })

  it('a apostila toda trocada continua voltando certa, com o código', () => {
    const todo = `# ${broken('Introdução')}\n\n${broken('A função é chamada na ação.')}\n\n\`\`\`\n${broken('print("ação")')}\n\`\`\`\n`
    expect(fix(todo)).toEqual({ text: '# Introdução\n\nA função é chamada na ação.\n\n```\nprint("ação")\n```\n', encoding: 'utf-8', repaired: true })
  })
})

// Ajuste 1 da revisão: o código escrito em HTML no .md, a cerca dentro de item de lista e de
// citação, o bloco HTML e a tabela que explica a troca dão no .md o mesmo que no HTML.
describe('[UC-PACOTE-201] .md igual ao HTML: código em HTML escrito, cerca em lista, bloco HTML e tabela que explica a troca', () => {
  const b = broken('ação')
  const colado = 'Parágrafo colado com acentos trocados.'
  // O mesmo material em .md e em HTML, com um parágrafo colado trocado (que volta certo nos
  // dois) e o trecho que precisa ficar como está.
  const both = (mdBody, htmlBody, keep) => {
    const fromMd = fix(md(mdBody, broken(colado)))
    const fromHtml = html(`${htmlBody}<p>${broken(colado)}</p>`)
    expect(fromMd.text, mdBody).toContain(keep)
    expect(fromMd.text).toContain(`\n${colado}\n`)
    expect(fromMd).toMatchObject({ repaired: true, mixed: true })
    expect(fromHtml.markdown, htmlBody).toContain(keep)
    expect(fromHtml.markdown).toContain(colado)
  }

  it('o <code>, <kbd>, <samp> e <pre> escritos em HTML no .md ficam como estão, como no HTML (antes o .md os corrigia)', () => {
    both(`Use <code>${b}</code> no exemplo.`, `<p>Use <code>${b}</code> no exemplo.</p>`, b)
    both(`Tecle <kbd>${b}</kbd> agora.`, `<p>Tecle <kbd>${b}</kbd> agora.</p>`, b)
    both(`A saída é <samp>${b}</samp> na tela.`, `<p>A saída é <samp>${b}</samp> na tela.</p>`, b)
    both(`<pre><code>print("${b}")</code></pre>`, `<pre><code>print("${b}")</code></pre>`, `print("${b}")`)
    both(`<pre>\nlinha("${b}")\n\nmais("${b}")\n</pre>`, `<pre>linha("${b}")\n\nmais("${b}")</pre>`, `mais("${b}")`)
    both(`<table><tr><td colspan="2"><code>${b}</code></td></tr></table>`, `<table><tr><td colspan="2"><code>${b}</code></td></tr></table>`, b)
    // Só o código em HTML com acentos trocados: nada muda.
    expect(fix(md(`Tecle <kbd>${b}</kbd> agora.`))).toMatchObject({ text: md(`Tecle <kbd>${b}</kbd> agora.`), repaired: false, mixed: true })
  })

  it("a cerca de código dentro de item de lista ('10.' e a cerca com quatro espaços) e de citação fica como está", () => {
    both(`10. Passo:\n\n    \`\`\`\n    print("${b}")\n    \`\`\``, `<ol start="10"><li><p>Passo:</p><pre><code>print("${b}")</code></pre></li></ol>`, `print("${b}")`)
    both(`- Passo:\n\n  ~~~\n  print("${b}")\n  ~~~`, `<ul><li><p>Passo:</p><pre><code>print("${b}")</code></pre></li></ul>`, `print("${b}")`)
    both(`> \`\`\`\n> print("${b}")\n> \`\`\``, `<blockquote><pre><code>print("${b}")</code></pre></blockquote>`, `print("${b}")`)
  })

  it('muitos exemplos trocados no código não fazem a apostila certa parecer toda trocada: o código fica, no .md e no HTML', () => {
    const exemplos = Array.from({ length: 12 }, (_, index) => `Exemplo ${index + 1}: <code>${b}</code> e \`${broken('função')}\`.`).join('\n\n')
    both(`${exemplos}\n\n<pre><code>print("${b}")</code></pre>`, `${Array.from({ length: 12 }, (_, index) => `<p>Exemplo ${index + 1}: <code>${b}</code> e <code>${broken('função')}</code>.</p>`).join('')}<pre><code>print("${b}")</code></pre>`, `Exemplo 12: `)
    const fromMd = fix(md(exemplos, broken(colado)))
    expect(fromMd.text).toContain(`Exemplo 12: <code>${b}</code> e \`${broken('função')}\`.`)
    expect(fromMd.text).not.toContain('<code>ação</code>')
  })

  it('a tabela que explica a troca (a célula corrigida fica igual à outra da linha) fica como está, no .md e no HTML', () => {
    const tabela = `| Aparece como | Deveria ser |\n| --- | --- |\n| ${broken('é')} | é |\n| ${broken('ção')} | **ção** |`
    expect(fix(md(tabela))).toMatchObject({ text: md(tabela), repaired: false, mixed: true })
    const htmlTabela = html(`<table><tr><th>Aparece como</th><th>Deveria ser</th></tr><tr><td>${broken('é')}</td><td>é</td></tr><tr><td>${broken('ção')}</td><td><b>ção</b></td></tr></table>`)
    expect(htmlTabela.markdown).toContain(`| ${broken('é')} | é |`)
    expect(htmlTabela.markdown).toContain(`| ${broken('ção')} |`)
    expect(htmlTabela.avisos.map((item) => item.codigo)).toContain('codificacao_mista')
    // A mesma tabela escrita em HTML dentro do .md.
    const tabelaHtml = `<table>\n<tr><td>${broken('é')}</td><td>é</td></tr>\n<tr><td>${broken('ção')}</td><td>ção</td></tr>\n</table>`
    expect(fix(md(tabelaHtml)).text).toBe(md(tabelaHtml))
    // A célula trocada sem par na linha volta certa (no .md e no HTML).
    expect(fix(md(`| Item | Nota |\n| --- | --- |\n| A | ${broken('Descrição trocada')} |`)).text).toContain('\n| A | Descrição trocada |\n')
    expect(html(`<table><tr><th>Item</th><th>Nota</th></tr><tr><td>A</td><td>${broken('Descrição trocada')}</td></tr></table>`).markdown).toContain('| A | Descrição trocada |')
  })

  it('o bloco HTML do .md é dividido nas tags de bloco, como no HTML: a célula trocada volta certa e a certa fica', () => {
    const bloco = (cell) => `<table>\n<tr><td>Está certa e é ótima</td><td>${cell}</td></tr>\n</table>`
    expect(fix(md(bloco(broken('Esta descrição está trocada')))).text).toBe(md(bloco('Esta descrição está trocada')))
    const parts = markdownPassages('<div>\n<p>Um</p><p>Dois <b>três</b></p>\n</div>\n\nFim.\n')
    expect(parts.map((part) => part.text).join('')).toBe('<div>\n<p>Um</p><p>Dois <b>três</b></p>\n</div>\n\nFim.\n')
    expect(parts.filter((part) => part.kind === 'passage' && part.text.trim()).map((part) => [part.text.trim(), !!part.html])).toEqual([['Um', true], ['Dois <b>três</b>', true], ['Fim.', false]])
  })
})

// Ajuste 2 da revisão: a tag escrita como texto numa página HTML, o código que o leitor mostra
// como código no .md (recuado em item de lista e em citação, com duas crases, em mais de uma
// linha), a tabela dentro de citação e o nome repetido certo em outra coluna da tabela.
describe('[UC-PACOTE-201] .md igual ao HTML (ajuste 2): tag escrita como texto, código recuado e de crases, tabela em citação', () => {
  const b = broken('ação')
  const colado = 'Parágrafo colado com acentos trocados.'
  const leitor = (markdown) => markdownToHtml(markdown, { leitor: true })
  // O mesmo material em .md e em HTML, com um parágrafo colado trocado (que volta certo nos
  // dois) e o código que precisa ficar como está (o leitor o mostra como código).
  const both = (mdBody, htmlBody, keep) => {
    const fromMd = fix(md(mdBody, broken(colado)))
    const fromHtml = html(`${htmlBody}<p>${broken(colado)}</p>`)
    expect(fromMd.text, mdBody).toContain(keep)
    expect(fromMd.text).toContain(`\n${colado}\n`)
    expect(fromMd).toMatchObject({ repaired: true, mixed: true })
    expect(leitor(fromMd.text), mdBody).toMatch(/<code>[^<]*print\(|<code>[^<]*Ã/)
    expect(fromHtml.markdown, htmlBody).toContain(keep)
    expect(fromHtml.markdown).toContain(colado)
  }

  it('na página HTML, o texto trocado depois de uma tag escrita como texto (&lt;kbd&gt;) volta certo, como no .md (antes ficava trocado)', () => {
    const frase = 'Não esqueça da instalação do editor.'
    for (const tag of ['kbd', 'code', 'pre', 'samp']) {
      const fromHtml = html(`<p>A tag &lt;${tag}&gt; aparece no texto. ${broken(frase)}</p>`)
      expect(fromHtml.markdown, tag).toContain(`A tag \\<${tag}\\> aparece no texto. ${frase}`)
      expect(fromHtml.avisos.map((item) => item.codigo)).not.toContain('codificacao_mista')
      expect(fix(md(`A tag \`<${tag}>\` aparece no texto. ${broken(frase)}`)).text).toContain(`A tag \`<${tag}>\` aparece no texto. ${frase}`)
    }
    // A crase no texto da página HTML é texto (o conversor escreve \`): o trecho entre duas
    // crases também volta certo.
    expect(html(`<p>Use a crase: \`${broken('função')}\` vira código no Markdown.</p>`).markdown).toContain('Use a crase: \\`função\\` vira código no Markdown.')
    // No título, na célula e no texto alternativo também.
    const varios = html(`<h2>A tag &lt;pre&gt; e a ${broken('instalação')}</h2><table><tr><th>Tag</th><th>Uso</th></tr><tr><td>&lt;kbd&gt;</td><td>&lt;kbd&gt; ${broken('é a tecla')}</td></tr></table><p><img src="figura.png" alt="&lt;code&gt; ${broken('ação')}"></p>`)
    expect(varios.markdown).toContain('## A tag \\<pre\\> e a instalação')
    expect(varios.markdown).toContain('| \\<kbd\\> | \\<kbd\\> é a tecla |')
    expect(varios.markdown).toContain('![\\<code\\> ação](figura.png)')
  })

  it('no .md, o código que o leitor mostra como código fica como está, como no HTML: recuado em item de lista e em citação, com duas crases e em mais de uma linha (antes o .md o corrigia)', () => {
    both(`- Passo:\n\n      print("${b}")`, `<ul><li><p>Passo:</p><pre><code>print("${b}")</code></pre></li></ul>`, `print("${b}")`)
    both(`> Passo:\n>\n>     print("${b}")`, `<blockquote><p>Passo:</p><pre><code>print("${b}")</code></pre></blockquote>`, `print("${b}")`)
    both(`- A:\n  - B:\n\n  Volta ao A.\n\n      print("${b}")`, `<ul><li>A:<ul><li>B:</li></ul><p>Volta ao A.</p><pre><code>print("${b}")</code></pre></li></ul>`, `print("${b}")`)
    both(`Use \`\`${b}\`\` no exemplo.`, `<p>Use <code>${b}</code> no exemplo.</p>`, b)
    both(`Use \`\`a\`${b}\`\` no exemplo.`, `<p>Use <code>a\`${b}</code> no exemplo.</p>`, `a\`${b}`)
    both(`Use \`print(\n"${b}")\` no exemplo.`, `<p>Use <code>print(\n"${b}")</code> no exemplo.</p>`, `"${b}")`)
    // O texto do item com quatro espaços (menos que o item mais quatro) continua texto e volta certo.
    expect(fix(md(`- Passo:\n\n    ${broken('Não esqueça da instalação.')}`)).text).toContain('\n    Não esqueça da instalação.\n')
  })

  it('a tabela dentro de citação é dividida em células, como no HTML: a linha trocada volta certa e a que explica a troca fica', () => {
    const linhas = [['A', 'Está certa e é ótima, já é'], ['B', broken('Esta descrição está trocada')], ['C', `${broken('Em UTF-8, ação')} é`]]
    const tabela = `> | Col | Descrição |\n> | --- | --- |\n${linhas.map(([a, d]) => `> | ${a} | ${d} |`).join('\n')}`
    const fromMd = fix(md(tabela))
    expect(fromMd.text).toContain('\n> | B | Esta descrição está trocada |\n')
    expect(fromMd.text).toContain(`\n> | C | ${broken('Em UTF-8, ação')} é |\n`)
    const fromHtml = html(`<blockquote><table><tr><th>Col</th><th>Descrição</th></tr>${linhas.map(([a, d]) => `<tr><td>${a}</td><td>${d}</td></tr>`).join('')}</table></blockquote>`)
    expect(fromHtml.markdown).toContain('> | B | Esta descrição está trocada |')
    expect(fromHtml.markdown).toContain(`> | C | ${broken('Em UTF-8, ação')} é |`)
  })

  it("o nome trocado repetido certo em outra coluna ('| José trocado | José |') volta certo, no .md e no HTML; a linha de exemplo fica numa apostila que fala da troca", () => {
    const nomes = `| Nome | Nome no diário |\n| --- | --- |\n| ${broken('José')} | José |\n| Ana | Ana |`
    expect(fix(md(nomes))).toMatchObject({ text: md(nomes.replace(broken('José'), 'José')), repaired: true })
    const htmlNomes = `<table><tr><th>Nome</th><th>Nome no diário</th></tr><tr><td>${broken('José')}</td><td>José</td></tr><tr><td>Ana</td><td>Ana</td></tr></table>`
    expect(html(htmlNomes).markdown).toContain('| José | José |')
    // O parágrafo colado todo trocado que cita a codificação não explica a troca: o nome volta
    // certo também com ele.
    const colado = broken('Este parágrafo foi colado de um arquivo com a codificação errada: não, ação, função.')
    expect(fix(md(colado, nomes)).text).toContain('\n| José | José |\n')
    expect(html(`<p>${colado}</p>${htmlNomes}`).markdown).toContain('| José | José |')
    // Uma linha de exemplo numa apostila que fala da troca (UTF-8 lido como Latin-1): fica.
    const fala = 'Quando o arquivo em UTF-8 é aberto como Latin-1, os acentos aparecem trocados.'
    const exemplo = `| Aparece como | Deveria ser |\n| --- | --- |\n| ${broken('é')} | é |`
    expect(fix(md(fala, exemplo))).toMatchObject({ text: md(fala, exemplo), repaired: false, mixed: true })
    expect(html(`<p>${fala}</p><table><tr><th>Aparece como</th><th>Deveria ser</th></tr><tr><td>${broken('é')}</td><td>é</td></tr></table>`).markdown).toContain(`| ${broken('é')} | é |`)
  })
})

describe('[UC-PACOTE-201] trechos do Markdown (markdownPassages)', () => {
  it('juntos, os trechos dão o texto inteiro; parágrafo, título, item e célula são trechos separados', () => {
    const texto = '# Título\n\nParágrafo de\nduas linhas.\n\n- item 1\n- item 2\n  continua\n\n| A | B |\n| --- | --- |\n| 1 | dois \\| três |\n\n```js\nx = 1\n```\n\n> Citação\n>\n> outra\n'
    const parts = markdownPassages(texto)
    expect(parts.map((part) => part.text).join('')).toBe(texto)
    expect(parts.filter((part) => part.kind === 'passage').map((part) => part.text.trim())).toEqual([
      '# Título', 'Parágrafo de\nduas linhas.', '- item 1', '- item 2\n  continua', 'A', 'B', '1', 'dois \\| três', '> Citação', '> outra',
    ])
    expect(parts.filter((part) => part.kind === 'code').map((part) => part.text)).toEqual(['```js\nx = 1\n```\n'])
  })

  it('CRLF e linha longa com milhares de espaços em tempo linear', () => {
    expect(markdownPassages('a\r\n\r\n| x | y |\r\n|---|---|\r\n| 1 | 2 |\r\n').map((part) => part.text).join('')).toBe('a\r\n\r\n| x | y |\r\n|---|---|\r\n| 1 | 2 |\r\n')
    const longo = `${' '.repeat(200000)}x\n${'|'.repeat(50000)}\n${' -'.repeat(50000)}|\n`
    const inicio = performance.now()
    expect(markdownPassages(longo).map((part) => part.text).join('')).toBe(longo)
    expect(performance.now() - inicio).toBeLessThan(2000)
  })
})

describe('[UC-PACOTE-201] título da apostila (firstHeading)', () => {
  it("lê '# Título' e '## Título ##'; o '#' colado no texto fica ('C#'); nível 3 e código não contam", () => {
    expect(firstHeading('texto\n\n# Primeiro título\n\n# Segundo')).toBe('Primeiro título')
    expect(firstHeading('## Laços de repetição ##')).toBe('Laços de repetição')
    expect(firstHeading('# Linguagem C#')).toBe('Linguagem C#')
    expect(firstHeading('#   **Funções**   #   ')).toBe('Funções')
    expect(firstHeading('### Nível três\n```\n# comentário\n```\n# Certo')).toBe('Certo')
    expect(firstHeading('# #\n#sem espaço\n# \n')).toBe('')
  })

  it("linha '# a' com milhares de espaços, '#' e mais espaços não trava (antes, tempo cúbico)", () => {
    const linha = `# a${' '.repeat(2500)}#${' '.repeat(2500)}x`
    const inicio = performance.now()
    expect(firstHeading(`${linha}\n# Depois`)).toBe(`a${' '.repeat(2500)}#${' '.repeat(2500)}x`.replace(/\s+/g, ' '))
    expect(firstHeading(`# a${' '.repeat(200000)}#${' '.repeat(200000)}`)).toBe('a')
    expect(performance.now() - inicio).toBeLessThan(500)
  })

  it("título com milhares de '[', '<' ou crases também não trava (só o começo passa pela limpeza)", () => {
    const inicio = performance.now()
    expect(firstHeading(`# ${'['.repeat(40000)}`)).toBe('['.repeat(2000))
    expect(firstHeading(`# ${'<'.repeat(40000)}`)).toBe('<'.repeat(2000))
    expect(firstHeading(`# ${'`'.repeat(20000)}${'a'.repeat(20000)}`)).toBe('`'.repeat(2000))
    expect(performance.now() - inicio).toBeLessThan(1000)
    expect(firstHeading('# [Redes](SA1/a.md) com `ping`   e   **IPv4**')).toBe('Redes com ping e IPv4')
  })
})

describe("[UC-PACOTE-201] conversor avisa 'cifrão ambíguo' (trecho entre cifrões que parece dinheiro)", () => {
  const cifrao = (result) => result.avisos.find((item) => item.codigo === 'cifrao_ambiguo')

  it('o trecho entre dois $ colado em R$ é avisado como texto, sugerindo escrever \\$', () => {
    const result = html('<p>O total $x*2=R$ 40 sai na nota.</p><p>Pagamento de $= 5 + 5 = R$ 10 à vista.</p><p>Conta $a*b*2=R$ 9.</p>')
    // O '*' que viraria itálico ganha '\' no Markdown; o aviso mostra o trecho como o leitor.
    expect(result.markdown).toContain('Conta $a\\*b\\*2=R$ 9.')
    expect(cifrao(result)).toMatchObject({ nivel: 'aviso', mensagem: expect.stringContaining('"$x*2=R$" (fica como texto); "$= 5 + 5 = R$" (fica como texto); "$a*b*2=R$" (fica como texto).') })
    expect(cifrao(result).mensagem).toContain('escreva \\$')
  })

  it('a fórmula com palavra de dinheiro dentro é avisada como fórmula', () => {
    expect(cifrao(html('<p>Some $10 reais + 5$ ao valor.</p>')).mensagem).toContain('"$10 reais + 5$" (vira fórmula)')
  })

  it('fórmula de verdade, dinheiro sem par e código não são avisados', () => {
    const result = html('<p>A potência $P = V \\cdot I$, $x^2$ e $60 Hz$; a resistência $R$.</p><p>Custa R$ 10 e US$ 5.</p><p><code>echo $HOME R$</code> e <code>$a*2=R$</code></p><pre><code>total = $x*2=R$</code></pre>')
    expect(cifrao(result)).toBeUndefined()
    expect(ambiguousDollarNote('Texto com R$ 10.\n\n```\n$x*2=R$\n```\n\n    $y*3=R$\n')).toBe('')
  })

  // Ajuste 2 da revisão: antes, só o código de uma crase saía da conta, e o .md avisava o
  // trecho dentro de <code>, <kbd>, ``...`` e do código recuado em item de lista.
  it('o trecho dentro de código que o leitor mostra como código não é avisado, no .md e no HTML (<code>, <kbd>, duas crases, código em mais de uma linha e recuado em item de lista ou citação)', () => {
    for (const texto of ['Use <code>$x*2=R$</code> aqui.\n', 'Tecle <kbd>$x*2=R$</kbd> aqui.\n', 'Use ``$x*2=R$`` aqui.\n', 'Use `total =\n$x*2=R$` aqui.\n', '- Passo:\n\n      total = $x*2=R$\n', '> Passo:\n>\n>     total = $x*2=R$\n']) {
      expect(ambiguousDollarNote(texto), texto).toBe('')
    }
    expect(cifrao(html('<p>Use <code>$x*2=R$</code> e <kbd>$y*2=R$</kbd> aqui.</p>'))).toBeUndefined()
    // Fora do código, continua avisando.
    expect(ambiguousDollarNote('Use ``a`` e <kbd>b</kbd>; total $x*2=R$ 40.\n')).toContain('"$x*2=R$" (fica como texto)')
  })

  it("o parágrafo que só começa com uma tag ('<mark>Nota</mark>: ...') é avisado; o bloco HTML, que o leitor não lê como fórmula, não", () => {
    expect(ambiguousDollarNote('<mark>Nota</mark>: total $x*2=R$ 40.\n')).toContain('"$x*2=R$" (fica como texto)')
    expect(cifrao(convertHtml({ html: '<p><mark>Nota</mark>: total $x*2=R$ 40.</p>', caminho: 'a.html' })).mensagem).toContain('"$x*2=R$" (fica como texto)')
    expect(ambiguousDollarNote('<div>\nTotal $x*2=R$ 40.\n</div>\n')).toBe('')
    expect(ambiguousDollarNote('<table><tr><td>$x*2=R$</td></tr></table>\n')).toBe('')
  })

  it("com dois '*' soltos nos trechos que ficam texto, o aviso diz que eles podem virar itálico (escreva \\*)", () => {
    expect(ambiguousDollarNote('Totais: $x*2=R$ e $y*3=R$.\n')).toContain('O * solto nesses trechos pode virar itálico no leitor (e sumir): escreva \\*.')
    expect(ambiguousDollarNote('Total: $x*2=R$ 40.\n')).not.toContain('itálico')
    expect(ambiguousDollarNote('Totais: $x\\*2=R$ e $y\\*3=R$.\n')).not.toContain('itálico')
  })

  it('a importação avisa também na apostila .md (antes só na HTML), uma vez por apostila', async () => {
    const enc8 = (value) => new TextEncoder().encode(value)
    const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Redes Locais |\n| Sigla | RDX |\n'
    const plan = await planUnitPackage(sourceFromMap({
      'RDX/FICHA_UC_RDX.md': enc8(ficha),
      'RDX/SA1_Cabos/apostila.md': enc8('# Cabos\n\nTotais: $x*2=R$ e $y*3=R$.\n\nA lei de Ohm: $V = I \\cdot R$.\n'),
      'RDX/SA2_Redes/apostila.html': enc8('<h1>Redes</h1><p>Conta $a*2=R$ 9.</p>'),
      'RDX/SA3_Fibra/apostila.md': enc8('# Fibra\n\nCusta R$ 10 e $x^2$.\n'),
    }), { now: 0, paginaWeb: false })
    const avisos = plan.report.avisos.filter((item) => item.codigo === 'cifrao_ambiguo')
    expect(avisos.map((item) => item.caminho).sort()).toEqual(['SA1_Cabos/apostila.md', 'SA2_Redes/apostila.html'])
    const md1 = avisos.find((item) => item.caminho.endsWith('.md'))
    expect(md1).toMatchObject({ nivel: 'aviso', mensagem: expect.stringContaining('SA1_Cabos/apostila.md: Cifrão ambíguo') })
    expect(md1.mensagem).toContain('"$x*2=R$" (fica como texto); "$y*3=R$" (fica como texto)')
    expect(md1.mensagem).toContain('escreva \\*')
  })

  it('a .md dá o mesmo aviso (item de lista e célula); a lista para em cinco trechos', () => {
    const itens = Array.from({ length: 6 }, (_, index) => `- item $${index}*2=R$ final`).join('\n')
    const note = ambiguousDollarNote(`# Preços\n\n${itens}\n\n| a | b |\n|---|---|\n| $1+1=R$ | x |\n`)
    expect(note).toMatch(/^Cifrão ambíguo, trecho entre dois \$ que parece dinheiro: "\$0\*2=R\$" \(fica como texto\);/)
    expect(note).toContain('"$4*2=R$" (fica como texto); e mais 2.')
  })
})
