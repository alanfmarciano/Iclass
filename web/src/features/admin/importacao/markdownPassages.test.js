// Trechos do Markdown da importação (markdownPassages.js), subetapa Atx da fase 4 (ajuste 1
// da revisão): o .md dividido como os blocos do HTML, com o código escrito em HTML, a cerca
// dentro de item de lista e de citação e os blocos HTML.
// [UC-PACOTE-201] o código (`código`, <code>, <kbd>, <samp>, <pre>, cerca também em item de
//   lista e em citação, bloco HTML de <pre>) fica fora dos trechos de texto; o bloco HTML é
//   dividido nas tags de bloco, como no conversor de HTML; tudo em tempo linear.
import { describe, expect, it } from 'vitest'
import { htmlBlockStart, markdownPassages, splitCode } from './markdownPassages'

const kinds = (markdown) => markdownPassages(markdown).filter((part) => part.text.trim()).map((part) => [part.kind, part.text.trim()])

describe('[UC-PACOTE-201] código no meio do texto (splitCode)', () => {
  it('separa `código` e os elementos <code>, <kbd>, <samp> e <pre> escritos em HTML', () => {
    expect(splitCode('Use `a` e <code class="x">b</code>, <KBD>Ctrl</KBD> e <samp>c</samp>.')).toEqual(['Use ', '`a`', ' e ', '<code class="x">b</code>', ', ', '<KBD>Ctrl</KBD>', ' e ', '<samp>c</samp>', '.'])
    expect(splitCode('<pre><code>x</code></pre> fim')).toEqual(['', '<pre><code>x</code></pre>', ' fim'])
    // Sem fechar: vai até o fim, como no navegador. <codigo> e <b> não são código.
    expect(splitCode('a <code>b c')).toEqual(['a ', '<code>b c', ''])
    expect(splitCode('<codigo>x</codigo> <b>y</b>')).toEqual(['<codigo>x</codigo> <b>y</b>'])
  })

  it('milhares de tags abertas, de "<" ou de crases em tempo linear', () => {
    const inicio = performance.now()
    for (const text of ['<code>'.repeat(100000), '<code>a</code>'.repeat(50000), '<'.repeat(200000), '`'.repeat(200000)]) {
      expect(splitCode(text).join('')).toBe(text)
    }
    expect(performance.now() - inicio).toBeLessThan(2000)
  })
})

describe('[UC-PACOTE-201] blocos do Markdown (markdownPassages)', () => {
  it('cerca dentro de item de lista (com o recuo do item) e de citação é código', () => {
    expect(kinds('10. Passo:\n\n    ```\n    x = 1\n    ```\n\nFim.\n')).toEqual([['passage', '10. Passo:'], ['code', '```\n    x = 1\n    ```'], ['passage', 'Fim.']])
    expect(kinds('> ```\n> x = 1\n> ```\n')).toEqual([['code', '> ```\n> x = 1\n> ```']])
    // Fora de lista, quatro espaços são código recuado, não cerca; a crase no texto da cerca
    // de crases não abre cerca.
    expect(kinds('Texto.\n\n    ```\n    x\n')).toEqual([['passage', 'Texto.'], ['code', '```\n    x']])
    expect(kinds('```a` b\n\nfim\n')).toEqual([['passage', '```a` b'], ['passage', 'fim']])
  })

  it('bloco HTML: <pre>, <script> e comentário são código até fechar; o de tag de bloco é dividido nas tags', () => {
    expect(kinds('<pre>\na\n\nb\n</pre>\nDepois.\n')).toEqual([['code', '<pre>\na\n\nb\n</pre>'], ['passage', 'Depois.']])
    expect(kinds('<!-- nota\n\nfim -->\nTexto.\n')).toEqual([['code', '<!-- nota\n\nfim -->'], ['passage', 'Texto.']])
    const parts = markdownPassages('<table>\n<tr><th>A</th><td>B <code>c</code></td></tr>\n<tr><td>D</td></tr>\n</table>\n')
    expect(parts.filter((part) => part.kind === 'passage' && part.text.trim()).map((part) => [part.text, part.row, part.html])).toEqual([['A', 1, true], ['B ', 1, true], ['D', 2, true]])
    expect(parts.filter((part) => part.kind === 'code').map((part) => part.text)).toEqual(['<code>c</code>'])
  })

  it("parágrafo que só começa com uma tag ('<mark>Nota</mark>: ...') continua parágrafo; a tag sozinha na linha abre bloco", () => {
    expect(markdownPassages('<mark>Nota</mark>: texto.\n')).toEqual([{ text: '<mark>Nota</mark>: texto.\n', kind: 'passage' }])
    expect(htmlBlockStart('<mark>Nota</mark>: texto.')).toBeNull()
    expect(htmlBlockStart('<img src="a.png" alt="x">')).toEqual({ blank: true })
    expect(htmlBlockStart('<img src="a.png">', true)).toBeNull()
    expect(htmlBlockStart('<div class="aviso">')).toEqual({ blank: true })
    expect(htmlBlockStart('<PRE>')).toMatchObject({ end: expect.any(RegExp) })
  })

  it('linhas da tabela levam o número da linha; juntos, os trechos dão o texto inteiro', () => {
    const texto = '| A | B |\n|---|---|\n| 1 | 2 |\n\n| C |\n|---|\n| 3 |\n'
    const parts = markdownPassages(texto)
    expect(parts.map((part) => part.text).join('')).toBe(texto)
    expect(parts.filter((part) => part.kind === 'passage' && part.text.trim()).map((part) => [part.text.trim(), part.row])).toEqual([['A', 1], ['B', 1], ['1', 2], ['2', 2], ['C', 3], ['3', 4]])
  })

  it('citação com milhares de ">" e listas com cerca em tempo linear', () => {
    const texto = `${'>'.repeat(200000)}\n${'> > > ```\n'.repeat(20000)}${'- a\n\n    ```\n    x\n    ```\n'.repeat(20000)}`
    const inicio = performance.now()
    expect(markdownPassages(texto).map((part) => part.text).join('')).toBe(texto)
    expect(performance.now() - inicio).toBeLessThan(3000)
  })
})
