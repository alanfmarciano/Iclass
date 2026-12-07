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

  it('a .md dá o mesmo aviso (item de lista e célula); a lista para em cinco trechos', () => {
    const itens = Array.from({ length: 6 }, (_, index) => `- item $${index}*2=R$ final`).join('\n')
    const note = ambiguousDollarNote(`# Preços\n\n${itens}\n\n| a | b |\n|---|---|\n| $1+1=R$ | x |\n`)
    expect(note).toMatch(/^Cifrão ambíguo, trecho entre dois \$ que parece dinheiro: "\$0\*2=R\$" \(fica como texto\);/)
    expect(note).toContain('"$4*2=R$" (fica como texto); e mais 2.')
  })
})
