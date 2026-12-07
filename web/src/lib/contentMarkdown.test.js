import { describe, expect, it } from 'vitest'
import { headingSlug, htmlToMarkdown, markdownToHtml, roundTripSafe, shiftHeadingLevels, stripFileAccess } from './contentMarkdown'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

describe('markdownToHtml', () => {
  it('remove scripts, handlers e links javascript', () => {
    const html = markdownToHtml('<script>alert(1)</script><img src=x onerror=alert(2)> [clique](javascript:alert(3))')
    expect(html).not.toMatch(/<script|onerror|href=["']javascript:/i)
    expect(html).not.toContain('href=')
  })

  it('preserva links https e imagens locais seguras', () => {
    const html = markdownToHtml('[site](https://example.com) ![foto](uploads/foto.png)')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('src="/uploads/foto.png"')
  })
})

describe('sessão fora do Markdown salvo (UXA-X2)', () => {
  it('[UC-IMAGENS-001] stripFileAccess tira só o access= dos links de arquivo internos', () => {
    expect(stripFileAccess('/uploads/foto.png?access=sessao-do-prof')).toBe('/uploads/foto.png')
    expect(stripFileAccess('/imagens/fecop/cap1/x.svg?v=2&access=abc#topo')).toBe('/imagens/fecop/cap1/x.svg?v=2#topo')
    expect(stripFileAccess('https://example.com/a?access=1')).toBe('https://example.com/a?access=1')
  })

  it('[UC-IMAGENS-001] voltar do editor visual para Markdown não grava a sessão do instrutor', () => {
    localStorage.setItem('iclass-v3-auth', JSON.stringify({ adminSession: 'sessao-do-prof' }))
    try {
      const html = markdownToHtml('![foto](/uploads/foto.png)\n\n[apostila](/uploads/apostila.pdf) [topo](#topo)')
      expect(html).toContain('sessao-do-prof')
      const root = document.createElement('div')
      root.innerHTML = html
      const markdown = htmlToMarkdown(root)
      expect(markdown).not.toContain('sessao-do-prof')
      expect(markdown).toContain('![foto](/uploads/foto.png)')
      expect(markdown).toContain('[apostila](/uploads/apostila.pdf)')
      expect(markdown).toContain('[topo](#topo)')
    } finally {
      localStorage.removeItem('iclass-v3-auth')
    }
  })
})

// Fase 3, C9 ajuste 2: as instruções da atividade do aluno ficam debaixo do <h1> da página;
// um '# Parte 1' virava um segundo <h1>.
describe('shiftHeadingLevels', () => {
  it('desce os títulos em offset níveis (até h6), com a classe do nível de antes e os atributos', () => {
    const html = shiftHeadingLevels(markdownToHtml('# Parte 1\n\n## Passo\n\n###### Nota\n\nTexto com <h1> escrito.'), 2)
    const doc = new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html')
    expect(doc.querySelectorAll('h1, h2')).toHaveLength(0)
    expect(doc.querySelector('h3').textContent).toBe('Parte 1')
    expect(doc.querySelector('h3').className).toBe('prose-nivel-1')
    expect(doc.querySelector('h4').textContent).toBe('Passo')
    expect(doc.querySelectorAll('h6')).toHaveLength(1)
    expect(doc.querySelector('h6').className).toBe('prose-nivel-6')
  })

  it('sem título ou com offset 0 devolve o mesmo HTML', () => {
    expect(shiftHeadingLevels('<p>oi</p>', 2)).toBe('<p>oi</p>')
    expect(shiftHeadingLevels('<h1>Oi</h1>', 0)).toBe('<h1>Oi</h1>')
    expect(shiftHeadingLevels('', 2)).toBe('')
  })
})

// Fase 4, AG2 (G3-S1; UXA-15, D2 e D3 do G3, contrato C-G3-1): a tabela larga da apostila
// estourava o cartão no celular e a página inteira rolava para o lado; as listas saíam
// sem marcador; o HTML cru do material de fora podia trazer style e classes do Tailwind
// que cobrem a tela do aluno.
function parse(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

const TABELA_LARGA = [
  '| Comando | Para que serve | Exemplo | Saída esperada |',
  '| --- | --- | --- | --- |',
  '| ipconfig | Mostra o endereço | ipconfig /all | Adaptador Ethernet |',
].join('\n')

describe('[UC-LEITOR-002] tabela com rolagem própria (tabela-rolagem)', () => {
  it('cada tabela fica dentro de div.tabela-rolagem com role=region, tabindex=0 e o nome "Tabela N: <primeiro cabeçalho>"', () => {
    const root = parse(markdownToHtml(`${TABELA_LARGA}\n\nTexto.\n\n| A | B |\n| - | - |\n| 1 | 2 |`))
    const boxes = root.querySelectorAll('div.tabela-rolagem')
    expect(boxes).toHaveLength(2)
    expect(root.querySelectorAll('table')).toHaveLength(2)
    boxes.forEach((box) => {
      expect(box.getAttribute('role')).toBe('region')
      expect(box.getAttribute('tabindex')).toBe('0')
      expect(box.children).toHaveLength(1)
      expect(box.firstElementChild.tagName).toBe('TABLE')
    })
    expect(boxes[0].getAttribute('aria-label')).toBe('Tabela 1: Comando')
    expect(boxes[1].getAttribute('aria-label')).toBe('Tabela 2: A')
    // Nada da contagem do leitor muda: parágrafos, itens e citações continuam os mesmos.
    expect(root.querySelectorAll('p')).toHaveLength(1)
  })

  it('o nome usa a legenda (caption) quando há, corta texto longo e sem cabeçalho fica "Tabela N"', () => {
    const comLegenda = parse(markdownToHtml('<table><caption>Portas   mais usadas</caption><tr><th>Porta</th></tr><tr><td>80</td></tr></table>'))
    expect(comLegenda.querySelector('.tabela-rolagem').getAttribute('aria-label')).toBe('Tabela 1: Portas mais usadas')
    const semCabecalho = parse(markdownToHtml('<table><tr><td>1</td><td>2</td></tr></table>'))
    expect(semCabecalho.querySelector('.tabela-rolagem').getAttribute('aria-label')).toBe('Tabela 1')
    const longo = parse(markdownToHtml(`| ${'palavra '.repeat(30)}|\n| - |\n| x |`))
    const label = longo.querySelector('.tabela-rolagem').getAttribute('aria-label')
    expect(label.length).toBeLessThanOrEqual('Tabela 1: '.length + 80)
    expect(label.endsWith('…')).toBe(true)
  })

  it('vale no modo padrão e no modo leitor; as questões de prova (question/choice) não mudam', () => {
    expect(parse(markdownToHtml(TABELA_LARGA, { leitor: true })).querySelector('div.tabela-rolagem[role="region"] > table')).not.toBeNull()
    for (const options of [{ question: true }, { question: true, choice: true }]) {
      const root = parse(markdownToHtml(TABELA_LARGA, options))
      expect(root.querySelector('table')).not.toBeNull()
      expect(root.querySelector('.tabela-rolagem, [role="region"]')).toBeNull()
    }
  })

  it('HTML que já vem com a caixa (o próprio HTML do IClass de novo) não ganha caixa dentro de caixa', () => {
    const once = markdownToHtml(TABELA_LARGA)
    const twice = parse(markdownToHtml(once))
    expect(twice.querySelectorAll('.tabela-rolagem')).toHaveLength(1)
    expect(twice.querySelector('.tabela-rolagem').getAttribute('aria-label')).toBe('Tabela 1: Comando')
  })

  it('o nome da tabela é texto: cabeçalho com aspas e sinais não vira atributo nem tag', () => {
    const root = parse(markdownToHtml('| "x" onmouseover=alert(1) <b>y</b> |\n| - |\n| 1 |'))
    const box = root.querySelector('.tabela-rolagem')
    expect(box.getAttribute('aria-label')).toBe('Tabela 1: "x" onmouseover=alert(1) y')
    expect(box.hasAttribute('onmouseover')).toBe(false)
  })
})

describe('[UC-CONTEUDO-003] modo leitor: <pre> focável, sem style e só as classes permitidas', () => {
  const RAW = [
    '<div class="fixed inset-0 z-50 aviso-nota" style="position:fixed">Capa</div>',
    '',
    '<p style="color:red" class="text-xl">Texto</p>',
    '',
    '```python',
    'def soma(a, b):',
    '    return a + b  # <img src=x onerror=alert(1)>',
    '```',
  ].join('\n')

  it('{ leitor: true } tira style e as classes de fora da lista, mantém language-* e aviso-*, e o <pre> ganha tabindex=0', () => {
    const root = parse(markdownToHtml(RAW, { leitor: true }))
    expect(root.querySelector('[style]')).toBeNull()
    expect(root.querySelector('.fixed, .inset-0, .z-50, .text-xl')).toBeNull()
    expect(root.querySelector('div').className).toBe('aviso-nota')
    expect(root.querySelector('p').hasAttribute('class')).toBe(false)
    expect(root.querySelector('pre').getAttribute('tabindex')).toBe('0')
    expect(root.querySelector('pre > code').className).toBe('language-python')
    // O <img> dentro do código continua texto.
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('pre').textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('a classe tabela-rolagem escrita à mão no material não passa: a caixa é a do IClass, com role e nome', () => {
    const root = parse(markdownToHtml(`<div class="tabela-rolagem fixed">\n\n${TABELA_LARGA}\n\n</div>`, { leitor: true }))
    const boxes = root.querySelectorAll('.tabela-rolagem')
    expect(boxes).toHaveLength(1)
    expect(boxes[0].getAttribute('role')).toBe('region')
    expect(root.querySelector('.fixed')).toBeNull()
  })

  it('o modo padrão (ajuda, termos, tarefas, editor) não muda style, classes nem o <pre>', () => {
    const root = parse(markdownToHtml(RAW))
    expect(root.querySelector('p').getAttribute('style')).toBe('color:red')
    expect(root.querySelector('p').className).toBe('text-xl')
    expect(root.querySelector('pre').hasAttribute('tabindex')).toBe(false)
  })

  it('continua limpando script, handlers e javascript: no modo leitor', () => {
    const html = markdownToHtml('<script>alert(1)</script><img src=x onerror=alert(2)> [clique](javascript:alert(3))', { leitor: true })
    expect(html).not.toMatch(/<script|onerror|href=["']javascript:/i)
  })
})

describe('[UC-LEITOR-002] conteudo.css: listas com marcador, palavra longa quebra e impressão sem rolagem', () => {
  const conteudoCss = readFileSync(join(__dirname, '../styles/conteudo.css'), 'utf8')
  const contentMarkdownSource = readFileSync(join(__dirname, 'contentMarkdown.js'), 'utf8')

  it('o contentMarkdown.js importa o conteudo.css (os estilos vêm com quem gera o HTML)', () => {
    expect(contentMarkdownSource).toMatch(/import ['"]\.\.\/styles\/conteudo\.css['"]/)
  })

  it('ul com disc (circle dentro de outra lista), ol com decimal, overflow-wrap e tabela-rolagem que rola e mostra o foco', () => {
    const css = conteudoCss.replace(/\s+/g, ' ')
    expect(css).toMatch(/\.prose-iclass ul \{ list-style: disc; \}/)
    expect(css).toMatch(/\.prose-iclass ul ul \{ list-style: circle; \}/)
    expect(css).toMatch(/\.prose-iclass ol \{ list-style: decimal; \}/)
    expect(css).toMatch(/\.prose-iclass \{[^}]*overflow-wrap: break-word/)
    expect(css).toMatch(/\.tabela-rolagem \{[^}]*overflow-x: auto/)
    expect(css).toMatch(/\.tabela-rolagem:focus-visible/)
    const print = css.slice(css.indexOf('@media print'))
    expect(print).toMatch(/\.tabela-rolagem \{[^}]*overflow: visible/)
  })
})

// Fase 4, AG3 (G3-S2; UXA-11, D2 do G3, contrato C-G3-1): os títulos da apostila não
// tinham id (headingsWithId=0), e o leitor não tinha sumário nem como voltar a uma seção.
describe('[UC-LEITOR-001] títulos com id sec-<slug> no modo leitor', () => {
  it('h1 a h4 ganham id sem acento e sem emoji, com -2 na repetição; h5 e h6 não', () => {
    const root = parse(markdownToHtml([
      '# Objetivos de aprendizagem 🎯', '', 'Texto.', '',
      '## Objetivos de Aprendizagem', '', '### Ação e reação', '', '#### Já é', '', '##### Nota', '', '## 🎯', '',
      '## Configuração do `ipconfig`',
    ].join('\n'), { leitor: true }))
    expect(Array.from(root.querySelectorAll('h1, h2, h3, h4')).map((h) => h.id)).toEqual([
      'sec-objetivos-de-aprendizagem',
      'sec-objetivos-de-aprendizagem-2',
      'sec-acao-e-reacao',
      'sec-ja-e',
      'sec-secao',
      'sec-configuracao-do-ipconfig',
    ])
    expect(root.querySelector('h5').hasAttribute('id')).toBe(false)
  })

  it('o modo padrão (ajuda, termos, tarefas, editor) e a questão não ganham id', () => {
    expect(parse(markdownToHtml('# Objetivos\n\n## Passo')).querySelectorAll('[id]')).toHaveLength(0)
    expect(parse(markdownToHtml('# Objetivos', { question: true })).querySelectorAll('[id]')).toHaveLength(0)
  })

  it('id que o HTML cru já trazia no título é trocado e o link interno do texto segue o título', () => {
    const root = parse(markdownToHtml('<h2 id="topo">Começo</h2>\n\n<div id="sec-intro">caixa</div>\n\n## Intro\n\n[voltar](#topo) [fora](#outro)', { leitor: true }))
    expect(root.querySelector('h2').id).toBe('sec-comeco')
    // O id da caixa já existia: o título repete com -2.
    expect(root.querySelectorAll('h2')[1].id).toBe('sec-intro-2')
    expect(root.querySelector('div#sec-intro')).not.toBeNull()
    const links = root.querySelectorAll('a')
    expect(links[0].getAttribute('href')).toBe('#sec-comeco')
    expect(links[1].getAttribute('href')).toBe('#outro')
  })

  it('a contagem de parágrafos (p, li e blockquote) das anotações não muda', () => {
    const markdown = '# A\n\nUm.\n\n- dois\n- três\n\n> quatro\n\n## B\n\nCinco.'
    const leitor = parse(markdownToHtml(markdown, { leitor: true }))
    const padrao = parse(markdownToHtml(markdown))
    const texts = (root) => Array.from(root.querySelectorAll('p, li, blockquote')).map((node) => node.textContent.trim())
    expect(texts(leitor)).toEqual(texts(padrao))
  })

  it('headingSlug: limite de tamanho, só letras, números e "-"', () => {
    expect(headingSlug('  Introdução às Redes (TCP/IP)  ')).toBe('introducao-as-redes-tcp-ip')
    expect(headingSlug('')).toBe('secao')
    expect(headingSlug('a'.repeat(80))).toHaveLength(60)
    expect(headingSlug(`${'a'.repeat(59)} b`)).toBe('a'.repeat(59))
  })
})

// Fase 4, AG6 (G3-S5; CRIT-10, D3 do G3, contrato C-G3-1): o ```python saía só como
// <code class="language-python">, numa cor só. O modo leitor realça o código no passo DOM,
// depois da limpeza; o modo padrão e a questão de prova não mudam.
describe('[UC-CONTEUDO-003] realce de código no modo leitor', () => {
  const PYTHON = [
    '```python',
    'def soma(a, b):',
    '    return a + b  # <img src=x onerror=alert(1)>',
    'print("oi <b>")',
    '```',
  ].join('\n')

  it('```python ganha tk-kw em def, tk-fn no nome, tk-str e tk-com; o código continua texto', () => {
    const root = parse(markdownToHtml(PYTHON, { leitor: true }))
    const code = root.querySelector('pre > code')
    expect(code.className).toBe('language-python')
    const kinds = (kind) => Array.from(code.querySelectorAll(`span.tk-${kind}`)).map((span) => span.textContent)
    expect(kinds('kw')).toEqual(['def', 'return'])
    expect(kinds('fn')).toEqual(['soma', 'print'])
    expect(kinds('str')).toEqual(['"oi <b>"'])
    expect(kinds('com')).toEqual(['# <img src=x onerror=alert(1)>'])
    expect(root.querySelector('img, b')).toBeNull()
    expect(code.textContent).toBe('def soma(a, b):\n    return a + b  # <img src=x onerror=alert(1)>\nprint("oi <b>")\n')
  })

  it('HTML cru com tk-* falso não passa de outro jeito: só span com class da lista e sem style', () => {
    const raw = '<pre><code class="language-sql"><span class="tk-kw fixed" style="color:red">SELECT</span> 1</code></pre>'
    const root = parse(markdownToHtml(raw, { leitor: true }))
    expect(root.querySelector('[style], .fixed')).toBeNull()
    expect(Array.from(root.querySelectorAll('pre span')).map((span) => `${span.className}:${span.textContent}`)).toEqual(['tk-kw:SELECT', 'tk-num:1'])
  })

  it('o modo padrão (ajuda, termos, tarefas, editor) e a questão de prova não ganham realce', () => {
    expect(parse(markdownToHtml(PYTHON)).querySelector('span[class^="tk-"]')).toBeNull()
    expect(parse(markdownToHtml(PYTHON, { question: true })).querySelector('span[class^="tk-"]')).toBeNull()
    expect(parse(markdownToHtml(PYTHON, { question: true, choice: true })).querySelector('span[class^="tk-"]')).toBeNull()
  })

  it('bloco sem linguagem (pseudocódigo das apostilas) fica sem realce e com o mesmo texto', () => {
    const markdown = '```\nSE temperatura > 300\n    EXECUTAR Ligar_Exaustor()\n```'
    const root = parse(markdownToHtml(markdown, { leitor: true }))
    expect(root.querySelector('pre span')).toBeNull()
    expect(root.querySelector('pre').textContent).toBe(parse(markdownToHtml(markdown)).querySelector('pre').textContent)
  })
})

// Fase 4, AG7 (G3-S6; CRIT-10, D10 do G3, contrato C-G3-1): '$x^2$' saía como texto e o
// <math> escrito na apostila era apagado; o '> [!NOTE]' do material de fora saía como uma
// citação com '[!NOTE]' escrito. No modo leitor: fórmula em MathML (sem pacote), MathML
// direto permitido sem maction e annotation-xml, e avisos com título em português.
describe('[UC-CONTEUDO-004] fórmulas em MathML no modo leitor', () => {
  it('$x^2$ vira <math> com <msup> dentro do parágrafo; $$\\frac{a}{b}$$ vira <mfrac> em destaque', () => {
    const root = parse(markdownToHtml('A área é $\\pi r^2$.\n\n$$\n\\frac{a}{b}\n$$', { leitor: true }))
    const [inline, display] = root.querySelectorAll('math')
    expect(inline.closest('p')).not.toBeNull()
    expect(inline.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML')
    expect(inline.querySelector('msup').textContent).toBe('r2')
    expect(inline.hasAttribute('display')).toBe(false)
    expect(display.getAttribute('display')).toBe('block')
    expect(display.querySelector('mfrac')).not.toBeNull()
    // O parágrafo que é só a fórmula continua um <p> (contagem pN das anotações).
    expect(display.parentElement.tagName).toBe('P')
    // A fórmula em destaque larga rola por dentro: entra no Tab, como o <pre>.
    expect(display.getAttribute('tabindex')).toBe('0')
    expect(inline.hasAttribute('tabindex')).toBe(false)
  })

  it("'R$ 10 e R$ 20', 'R$10,00', 'US$ 5' e '$5 e $10' continuam texto, também em tabela e lista", () => {
    const markdown = [
      'Custa R$ 10 e R$ 20, ou R$10,00 e US$ 5; de $5 a $10.',
      '',
      '| Item | Preço |',
      '| --- | --- |',
      '| Placa | R$ 500 - R$ 3.000 |',
      '',
      '- Memória: R$ 250-400',
    ].join('\n')
    const leitor = parse(markdownToHtml(markdown, { leitor: true }))
    expect(leitor.querySelector('math, code.formula')).toBeNull()
    expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
  })

  // Rodada de ajuste 1 do AG7: o 'R$' fechava a fórmula aberta por um '$' solto antes, e
  // a referência de planilha fora de crases perdia os cifrões.
  // Laço em vez de it.each: o título do it.each troca '$5' por 'undefined'.
  for (const markdown of [
    'Moeda: dólar ($) ou real (R$).',
    'O preço foi de $5 para R$ 10.',
    'Tabela de preços em $/h e R$/h.',
    'Contábil ($) ou Moeda (R$), e custos ($US) ou (R$).',
    'Use =PROCV(A2;$A:$C;2;0) para buscar.',
    'Some com =SOMA($A:$A) e =SOMA($B:$B).',
    'No terminal: echo $HOME/$USER',
  ]) {
    it(`${JSON.stringify(markdown)} continua texto, com os cifrões`, () => {
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula')).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
    })
  }

  // Rodada de ajuste 2 do AG7: com sinal de conta no trecho, o 'R$' ainda fechava a
  // fórmula; a frase de planilha aparecia como 'digite =B2*C2paraterovaloremR.' em itálico.
  for (const markdown of [
    'Na célula D2, digite =$B2*C2 para ter o valor em R$.',
    'A fórmula =$B2-C2 (em R$) dá o lucro.',
    'Com =$C2/12 você tem a parcela mensal em R$.',
    'Use =$A2+B2 e formate a coluna como moeda (R$).',
    'O produto custava $5 + frete, hoje custa R$.',
    'Total = $3 * 2 em US$, ou seja R$ 30.',
    'Na planilha, =$B2*C2$ e =Plan1!$A$1+$B$2.',
  ]) {
    it(`${JSON.stringify(markdown)} continua texto, com os cifrões e os espaços`, () => {
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula, em')).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
      expect(leitor.textContent).toContain('$')
    })
  }

  // Pendência do AG7 (fase4-pre, AGpend): trecho que começa com número (ou sinal e número)
  // e tem sinal de conta ainda virava fórmula fechada pelo 'R$'/'US$'.
  for (const markdown of [
    'O kit sai por $10*3 (R$) na promoção.',
    'Cotação de hoje: US$ 1 vale $1 = R$, e o euro sobe.',
    'Câmbio: $1=R$.',
    'Na planilha, =$2,5*4=R$ dá o total.',
    'Saldo: $-5 + 2 = R$.',
    'Preço com IOF: $100 * 1,1 (US$).',
    'Orçamento: $10 + 20 = 30 R$; frete à parte.',
    'Custa R$$5 + 2$ hoje.',
  ]) {
    it(`${JSON.stringify(markdown)} continua texto (preço, câmbio e planilha)`, () => {
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula, em')).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
    })
  }

  // Ajuste 1 do AGpend: planilha com célula no começo, sigla colada no número e moeda que
  // não é toda em maiúsculas.
  for (const markdown of [
    'Na célula, $B2*C2=R$ e pronto.',
    'Na planilha, $A1*2 = R$ final.',
    'Câmbio $1 = 5,20R$ hoje.',
    'Em Angola, $10 + 3 = Kz$; na Suécia, $10 - 3 = kr$.',
  ]) {
    it(`${JSON.stringify(markdown)} continua texto (planilha, câmbio e moeda de fora)`, () => {
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula, em')).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
    })
  }

  // Ajuste 2 do AGpend: função de planilha, nome de coluna e '$US' terminados no 'R$'.
  for (const markdown of [
    'Use $SOMA(B2:B5) = R$ no fim.',
    'Fórmula: $MEDIA(A1:A3) = R$.',
    'O custo $US 10 * 5,2 = R$ hoje.',
    'Câmbio $USD = 5,20 BRL$ e $1 USD = 5,20 BRL$.',
    'Na tabela, $PU*3 = R$ no fim.',
    'Na tabela, $QTD*PRECO = R$ no fim.',
  ]) {
    it(`${JSON.stringify(markdown)} continua texto (planilha e câmbio)`, () => {
      const leitor = parse(markdownToHtml(markdown, { leitor: true }))
      expect(leitor.querySelector('math, code.formula, em')).toBeNull()
      expect(leitor.textContent).toBe(parse(markdownToHtml(markdown)).textContent)
    })
  }

  it('unidade de medida com maiúscula continua fórmula: $4,7 kΩ$, $60 Hz$, $1 kΩ + 2 kΩ = 3 kΩ$', () => {
    const root = parse(markdownToHtml('Resistor de $4,7 kΩ$ na rede de $60 Hz$; em série, $1 kΩ + 2 kΩ = 3 kΩ$. O kit custa R$ 30.', { leitor: true }))
    expect(root.querySelectorAll('math')).toHaveLength(3)
    expect(root.textContent).toContain('O kit custa R$ 30.')
  })

  it("fórmula de verdade continua fórmula ao lado de preço: $x^2$, $2\\pi R$ e $$\\frac{a}{b}$$", () => {
    const markdown = 'A área é $x^2$ e o perímetro $2\\pi R$; o kit custa R$ 30 (US$ 6).\n\n$$\n\\frac{a}{b}\n$$'
    const root = parse(markdownToHtml(markdown, { leitor: true }))
    expect(Array.from(root.querySelectorAll('math')).map((math) => math.textContent)).toEqual(['x2', '2πR', 'ab'])
    expect(root.textContent).toContain('o kit custa R$ 30 (US$ 6).')
  })

  it("fórmula de verdade na mesma frase do 'R$' continua fórmula: $V = I \\cdot R$ e $x^2$ depois de '='", () => {
    const root = parse(markdownToHtml('Com $V = I \\cdot R$ e y =$x^2$, a conta de luz fica em R$ 80.', { leitor: true }))
    expect(Array.from(root.querySelectorAll('math')).map((math) => math.textContent)).toEqual(['V=I⋅R', 'x2'])
    expect(root.textContent).toContain('fica em R$ 80.')
  })

  it("a fórmula que termina numa letra maiúscula ($V = I \\cdot R$) continua fórmula, também com 'R$' depois", () => {
    const root = parse(markdownToHtml('Lei de Ohm: $V = I \\cdot R$, com $R$ em ohms; custa R$ 10.', { leitor: true }))
    expect(Array.from(root.querySelectorAll('math')).map((math) => math.textContent)).toEqual(['V=I⋅R', 'R'])
    expect(root.textContent).toContain('custa R$ 10.')
  })

  it("o código ganha do cifrão: '$A$1' entre crases e o bloco de código ficam como estão", () => {
    const markdown = 'Use `$A$1` e `=B2*$H$1`.\n\n```excel\n=SOMA($A$1:$A$9)\n```\n\nE $x$.'
    const root = parse(markdownToHtml(markdown, { leitor: true }))
    expect(Array.from(root.querySelectorAll('p > code')).map((code) => code.textContent)).toEqual(['$A$1', '=B2*$H$1'])
    expect(root.querySelector('pre').textContent).toBe('=SOMA($A$1:$A$9)\n')
    expect(root.querySelectorAll('math')).toHaveLength(1)
  })

  it('fórmula que o conversor não entende sai como o LaTeX escrito em code.formula', () => {
    const root = parse(markdownToHtml('Matriz: $\\begin{matrix} a \\end{matrix}$', { leitor: true }))
    expect(root.querySelector('math')).toBeNull()
    expect(root.querySelector('code').className).toBe('formula')
    expect(root.querySelector('code').textContent).toBe('\\begin{matrix} a \\end{matrix}')
  })

  it('\\$ é um cifrão escrito; o LaTeX dentro da fórmula não passa pelo Markdown (\\, e _ ficam)', () => {
    const root = parse(markdownToHtml('Custa \\$5. $a_1 \\, b_2 * c$', { leitor: true }))
    expect(root.querySelector('p').firstChild.textContent).toBe('Custa $5. ')
    expect(root.querySelector('em')).toBeNull()
    expect(root.querySelectorAll('math msub')).toHaveLength(2)
    expect(root.querySelector('math mspace').getAttribute('width')).toBe('0.167em')
  })

  it('o modo padrão (ajuda, termos, tarefas, editor e Busca) e a questão de prova não têm fórmula nem MathML', () => {
    const markdown = 'Área $\\pi r^2$ e <math><mi>x</mi></math>'
    for (const options of [{}, { question: true }, { question: true, choice: true }]) {
      const root = parse(markdownToHtml(markdown, options))
      expect(root.querySelector('math, mi')).toBeNull()
      expect(root.textContent).toContain('$\\pi r^2$')
    }
  })

  it('a contagem de parágrafos (p, li e blockquote) das anotações é a mesma do modo padrão', () => {
    const markdown = 'Um $x$.\n\n$$\ny^2\n$$\n\n- dois $a$\n\n> três $b$\n\nTexto\n$$\nz\n$$'
    const count = (root) => root.querySelectorAll('p, li, blockquote').length
    expect(count(parse(markdownToHtml(markdown, { leitor: true })))).toBe(count(parse(markdownToHtml(markdown))))
  })
})

describe('[UC-CONTEUDO-004] MathML escrito direto na apostila (modo leitor)', () => {
  it('<math> fica; maction e annotation-xml somem com o conteúdo; semantics sai e deixa a fórmula', () => {
    const raw = [
      '<math><semantics><mrow><mi>y</mi></mrow><annotation encoding="application/x-tex">y</annotation>',
      '<annotation-xml encoding="text/html"><img src=x onerror=alert(1)></annotation-xml></semantics>',
      '<maction actiontype="statusline"><mi>a</mi><mtext>clique</mtext></maction></math>',
    ].join('')
    const root = parse(markdownToHtml(raw, { leitor: true }))
    const math = root.querySelector('math')
    expect(math).not.toBeNull()
    expect(root.querySelector('maction, semantics, annotation, annotation-xml, img')).toBeNull()
    expect(math.textContent).toBe('y')
  })

  it('cor, tamanho, link e largura enorme saem do MathML; o espaço em em fica', () => {
    const raw = '<math mathsize="900px"><mi mathcolor="red" mathbackground="#000" href="javascript:alert(1)" style="position:fixed">x</mi><mspace width="9999px"></mspace><mspace width="1em"></mspace><mpadded width="9999px"><mi>z</mi></mpadded></math>'
    const root = parse(markdownToHtml(raw, { leitor: true }))
    for (const el of root.querySelectorAll('math, math *')) {
      for (const attr of ['mathsize', 'mathcolor', 'mathbackground', 'href', 'style']) expect(el.hasAttribute(attr), `${el.localName} ${attr}`).toBe(false)
    }
    expect(Array.from(root.querySelectorAll('mspace')).map((el) => el.getAttribute('width'))).toEqual([null, '1em'])
    expect(root.querySelector('mpadded').hasAttribute('width')).toBe(false)
  })

  // Rodada de ajuste 1 do AG7: scriptlevel negativo aumentava a letra sem limite (975 px a
  // 375 px de largura), e o id do MathML podia repetir o id de um título.
  it('scriptlevel só diminui, linethickness tem teto e o id sai do MathML', () => {
    const raw = [
      '<math id="sec-objetivos"><mstyle scriptlevel="-12"><mi>x</mi></mstyle><mstyle scriptlevel="+1"><mi>y</mi></mstyle>',
      '<mstyle scriptlevel="1"><mi>z</mi></mstyle>',
      '<mfrac linethickness="9999px"><mi>a</mi><mi>b</mi></mfrac><mfrac linethickness="0"><mi>c</mi><mi>d</mi></mfrac>',
      '<mfrac linethickness="0.2em"><mi>e</mi><mi>f</mi></mfrac><mfrac linethickness="9em"><mi>g</mi><mi>h</mi></mfrac></math>',
    ].join('')
    const root = parse(markdownToHtml(raw, { leitor: true }))
    expect(root.querySelector('math').hasAttribute('id')).toBe(false)
    expect(Array.from(root.querySelectorAll('mstyle')).map((el) => el.getAttribute('scriptlevel'))).toEqual([null, '+1', '1'])
    expect(Array.from(root.querySelectorAll('mfrac')).map((el) => el.getAttribute('linethickness'))).toEqual([null, '0', '0.2em', null])
  })

  // Rodada de ajuste 2 do AG7: HTML dentro do <mtext> ganhava id sec-* (entrava no sumário)
  // e a tabela ganhava a caixa de rolagem dentro da fórmula; columnspan não tinha teto.
  it('HTML dentro do MathML vira só o texto: título sem id sec-* e tabela sem caixa de rolagem', () => {
    const raw = '# Unidade\n\n<math><mtext><h2 id="x">Título</h2></mtext><mi><b>y</b></mi><mtext><table><tr><td>z</td></tr></table></mtext></math>'
    const root = parse(markdownToHtml(raw, { leitor: true }))
    const math = root.querySelector('math')
    expect(math).not.toBeNull()
    expect(math.querySelector('h2, b, table, td, div')).toBeNull()
    expect(math.textContent).toBe('Títuloyz')
    expect(Array.from(root.querySelectorAll('[id]')).map((el) => el.id)).toEqual(['sec-unidade'])
    expect(root.querySelector('.tabela-rolagem')).toBeNull()
    // As fórmulas do mathSubset continuam com o mtext do \text.
    const formula = parse(markdownToHtml('$\\text{área} = l^2$', { leitor: true }))
    expect(formula.querySelector('mtext').textContent).toBe('área')
  })

  it('columnspan e rowspan da matriz vão até 50; acima disso saem', () => {
    const raw = '<math><mtable><mtr><mtd columnspan="5000" rowspan="2"><mi>a</mi></mtd><mtd columnspan="50" rowspan="51"><mi>b</mi></mtd></mtr></mtable></math>'
    const cells = parse(markdownToHtml(raw, { leitor: true })).querySelectorAll('mtd')
    expect(Array.from(cells).map((el) => [el.getAttribute('columnspan'), el.getAttribute('rowspan')])).toEqual([[null, '2'], ['50', null]])
  })

  // Vetores conhecidos de mXSS com MathML (confusão de namespace entre math, mtext,
  // mglyph, style e form): nada pode sair com handler, script ou javascript:.
  it.each([
    '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
    '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
    '<math><mtext><h1><a href="javascript:alert(1)">x</a></h1></mtext></math>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<math><mtext><svg><style><img src=x onerror=alert(1)></style></svg></mtext></math>',
    '<math><style><img src=x onerror=alert(1)></style></math>',
    '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
    '<math><annotation-xml encoding="text/html"><style><img src=x onerror=alert(1)></style></annotation-xml></math>',
    '<math><malignmark><style><img src=x onerror=alert(1)></style></malignmark></math>',
  ])('%s não gera handler nem script', (raw) => {
    const html = markdownToHtml(raw, { leitor: true })
    const doc = new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html')
    for (const el of doc.querySelectorAll('*')) {
      for (const attr of el.attributes) {
        expect(attr.name.startsWith('on'), `${el.localName} ${attr.name}`).toBe(false)
        expect(/javascript:/i.test(attr.value), `${el.localName} ${attr.name}=${attr.value}`).toBe(false)
      }
    }
    expect(doc.querySelector('script, style, svg, mglyph, malignmark, annotation-xml')).toBeNull()
  })
})

describe('[UC-CONTEUDO-004] avisos > [!NOTE] com título em português', () => {
  it.each([
    ['NOTE', 'aviso-nota', 'Nota'],
    ['TIP', 'aviso-dica', 'Dica'],
    ['IMPORTANT', 'aviso-importante', 'Importante'],
    ['WARNING', 'aviso-atencao', 'Atenção'],
    ['CAUTION', 'aviso-cuidado', 'Cuidado'],
    ['note', 'aviso-nota', 'Nota'],
    ['DICA', 'aviso-dica', 'Dica'],
    ['ATENÇÃO', 'aviso-atencao', 'Atenção'],
    ['Cuidado', 'aviso-cuidado', 'Cuidado'],
  ])('> [!%s] vira div.%s (role=note) com o título "%s"', (marker, className, title) => {
    const root = parse(markdownToHtml(`Antes.\n\n> [!${marker}]\n> Salve antes de **desligar**.\n>\n> Segundo parágrafo.`, { leitor: true }))
    const box = root.querySelector('[role="note"]')
    expect(box.className).toBe(className)
    const quote = box.querySelector(':scope > blockquote')
    expect(quote).not.toBeNull()
    const first = quote.querySelector('p')
    expect(first.firstElementChild.className).toBe('aviso-titulo')
    expect(first.firstElementChild.textContent).toBe(title)
    expect(first.textContent).toBe(`${title} Salve antes de desligar.`)
    expect(first.querySelector('strong:not(.aviso-titulo)').textContent).toBe('desligar')
    expect(quote.textContent).not.toContain('[!')
  })

  it('marcador sozinho no primeiro parágrafo (linha em branco depois) ou com quebra de linha forçada', () => {
    const alone = parse(markdownToHtml('> [!TIP]\n>\n> Texto.', { leitor: true }))
    expect(Array.from(alone.querySelectorAll('blockquote > p')).map((p) => p.textContent)).toEqual(['Dica', 'Texto.'])
    const forced = parse(markdownToHtml('> [!TIP]  \n> Texto.', { leitor: true }))
    expect(forced.querySelector('br')).toBeNull()
    expect(forced.querySelector('blockquote > p').textContent).toBe('Dica Texto.')
  })

  it('não é aviso: tipo desconhecido, texto na mesma linha do marcador, marcador no meio ou fora de citação', () => {
    for (const markdown of ['> [!FOO]\n> x', '> [!constructor]\n> x', '> [!toString]\n> x', '> [!NOTE] texto junto', '> Texto [!NOTE]\n> x', '[!NOTE]\nx', '> **[!NOTE]**\n> x']) {
      const root = parse(markdownToHtml(markdown, { leitor: true }))
      expect(root.querySelector('[role="note"], .aviso-titulo'), markdown).toBeNull()
    }
  })

  it('aviso dentro de lista também vale; o modo padrão e a questão de prova deixam a citação como está', () => {
    expect(parse(markdownToHtml('- item\n\n  > [!WARNING]\n  > Cuidado.', { leitor: true })).querySelector('li .aviso-atencao')).not.toBeNull()
    for (const options of [{}, { question: true }]) {
      const root = parse(markdownToHtml('> [!NOTE]\n> x', options))
      expect(root.querySelector('[role="note"]')).toBeNull()
      expect(root.querySelector('blockquote').textContent).toContain('[!NOTE]')
    }
  })

  it('a contagem de parágrafos (p, li e blockquote) das anotações não muda com o aviso', () => {
    const markdown = 'Um.\n\n> [!NOTE]\n> dois\n>\n> três\n\n> [!TIP]\n>\n> quatro\n\nCinco.'
    const count = (root) => root.querySelectorAll('p, li, blockquote').length
    expect(count(parse(markdownToHtml(markdown, { leitor: true })))).toBe(count(parse(markdownToHtml(markdown))))
  })
})

// Cores dos avisos (contrato C-G3-6, tokens --aviso-* em conteudo.css): o título na cor do
// tipo e o texto em --text, os dois com pelo menos 4,5:1 sobre o fundo do aviso (10% da cor
// sobre o cartão, --surface ou --surface-2), nos temas clássico e Lumen, e na folha de
// impressão (sempre com as cores claras, sobre o branco e o cinza da folha).
describe('[UC-CONTEUDO-004] conteudo.css: fórmula em destaque rola por dentro e avisos com contraste medido', () => {
  const CSS = readFileSync(join(__dirname, '../styles/conteudo.css'), 'utf8')
  const AVISO_TOKENS = ['--aviso-nota', '--aviso-dica', '--aviso-importante', '--aviso-atencao', '--aviso-cuidado']
  const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const luminance = (hex) => {
    const [r, g, b] = hexToRgb(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
    return (x + 0.05) / (y + 0.05)
  }
  const mix = (cor, fundo, part) => `#${hexToRgb(cor).map((v, i) => Math.round(part * v + (1 - part) * hexToRgb(fundo)[i]).toString(16).padStart(2, '0')).join('')}`
  const block = (selector) => {
    const start = CSS.indexOf(`${selector} {`)
    return start < 0 ? '' : CSS.slice(start, CSS.indexOf('}', start))
  }
  const tokenValue = (body, name) => {
    const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(body)
    return match ? match[1] : ''
  }
  // Os blocos :root/[data-theme] dos tokens do código vêm antes; os dos avisos são os
  // segundos com o mesmo seletor.
  const secondBlock = (selector) => {
    const first = CSS.indexOf(`${selector} {`)
    const start = CSS.indexOf(`${selector} {`, first + 1)
    return start < 0 ? '' : CSS.slice(start, CSS.indexOf('}', start))
  }
  const CASES = [
    { nome: 'escuro (clássico e Lumen)', body: () => secondBlock(":root,\n[data-theme='dark']"), fundos: ['#11141c', '#191e29', '#191c25', '#20242e'], textos: ['#f5f7fb', '#f4f5ef'] },
    { nome: 'claro (clássico e Lumen)', body: () => secondBlock("[data-theme='light']"), fundos: ['#ffffff', '#f0f2f5', '#f7f8f4'], textos: ['#171a21', '#171a24'] },
    { nome: 'folha de impressão', body: () => block('  html[data-impressao] .folha-impressao'), fundos: ['#ffffff', '#f1f1f1'], textos: ['#000000', '#171a21'] },
  ]

  it.each(CASES)('$nome: título e texto do aviso passam de 4,5:1', ({ body, fundos, textos }) => {
    const css = body()
    expect(css).not.toBe('')
    for (const name of AVISO_TOKENS) {
      const cor = tokenValue(css, name)
      expect(cor, name).toMatch(/^#/)
      for (const fundo of fundos) {
        const caixa = mix(cor, fundo, 0.1)
        expect(contrast(cor, caixa), `${name} ${cor} sobre ${caixa}`).toBeGreaterThanOrEqual(4.5)
        for (const texto of textos) expect(contrast(texto, caixa), `texto ${texto} sobre ${caixa}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('o fundo do aviso é 10% da cor do tipo; cada tipo usa o seu token; o título é um bloco na cor do tipo', () => {
    const css = CSS.replace(/\s+/g, ' ')
    expect(css).toMatch(/background: color-mix\(in srgb, var\(--aviso-cor\) 10%, transparent\)/)
    for (const tipo of ['nota', 'dica', 'importante', 'atencao', 'cuidado']) {
      expect(css).toMatch(new RegExp(`\\.aviso-${tipo} \\{ --aviso-cor: var\\(--aviso-${tipo}\\); \\}`))
    }
    expect(css).toMatch(/\.aviso-titulo \{[^}]*display: block;[^}]*color: var\(--aviso-cor\)/)
  })

  it('a fórmula em destaque rola dentro dela (a página não rola para o lado) e não é cortada no papel', () => {
    const css = CSS.replace(/\s+/g, ' ')
    expect(css).toMatch(/\.prose-iclass math\[display='block'\] \{[^}]*max-width: 100%;[^}]*overflow-x: auto/)
    const print = css.slice(css.indexOf('@media print'))
    expect(print).toMatch(/\.prose-iclass math\[display='block'\] \{ overflow: visible; \}/)
  })
})

// Imagem sem descrição e vídeo no leitor do aluno (fase 4, A4a; CRIT-09, G2-S11 do desenho,
// contrato C-CONTEUDO).
describe('[UC-LEITOR-006] modo leitor: "Imagem sem descrição" e a imagem decorativa', () => {
  const doc = (html) => new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
  const alts = (html) => Array.from(doc(html).querySelectorAll('img')).map((img) => img.getAttribute('alt'))
  const TEXTO = [
    '# Imagens',
    '',
    '![](imagens/markdown.png)',
    '',
    'HTML: <img src="imagens/sem-alt.png"> <img src="imagens/vazio.png" alt=""> <img src="imagens/espaco.png" alt="   ">',
    '',
    'Decorativas: <img src="imagens/borda.svg" alt="" role="presentation"> <img src="imagens/fundo.png" role="none"> <img src="imagens/icone.png" alt=" " aria-hidden="true">',
    '',
    '![Mapa do Brasil](imagens/mapa.png) e <img src="imagens/logo.png" alt="Logo da escola" role="presentation"> <img src="imagens/nome.png" aria-label="Quadro de horários">',
  ].join('\n')

  it('a imagem sem alt ou com alt vazio ganha alt "Imagem sem descrição"; a marcada como decorativa fica com alt vazio', () => {
    expect(alts(markdownToHtml(TEXTO, { leitor: true }))).toEqual([
      'Imagem sem descrição', 'Imagem sem descrição', 'Imagem sem descrição', 'Imagem sem descrição',
      '', '', '',
      'Mapa do Brasil', 'Logo da escola', 'Quadro de horários',
    ])
    // A imagem com aria-label já tem nome: o alt fica igual a ele, e não o rótulo.
    expect(doc(markdownToHtml(TEXTO, { leitor: true })).querySelector('img[aria-label]').getAttribute('aria-label')).toBe('Quadro de horários')
    // A marca de decorativa continua no HTML (o leitor de tela pula a imagem).
    const leitor = doc(markdownToHtml(TEXTO, { leitor: true }))
    expect(leitor.querySelector('img[src="/imagens/borda.svg"]').getAttribute('role')).toBe('presentation')
    expect(leitor.querySelector('img[src="/imagens/icone.png"]').getAttribute('aria-hidden')).toBe('true')
  })

  it('a imagem com aria-labelledby que cita um texto fica com esse texto; a citação de id que não existe ganha o rótulo', () => {
    const html = markdownToHtml([
      '<figure><img src="imagens/mapa.png" aria-labelledby="leg-mapa"><figcaption id="leg-mapa">Mapa das regiões</figcaption></figure>',
      '',
      '<img src="imagens/sumiu.png" aria-labelledby="nao-existe"> <img src="imagens/vazio.png" aria-labelledby="vazio"><span id="vazio"> </span>',
    ].join('\n'), { leitor: true })
    expect(alts(html)).toEqual(['Mapa das regiões', 'Imagem sem descrição', 'Imagem sem descrição'])
    expect(doc(html).querySelector('img[src="/imagens/mapa.png"]').getAttribute('aria-labelledby')).toBe('leg-mapa')
  })

  // Ajuste 2: o title sozinho dá nome à imagem (o navegador e o axe aceitam; antes ela ficava
  // com alt vazio e sem nome, e o title só como descrição).
  it('a imagem só com title fica com o title como alt, sem o title repetido como descrição', () => {
    const html = markdownToHtml([
      '![](imagens/mapa.png "Mapa do Brasil")',
      '',
      '<img src="imagens/planta.png" alt="" title=" Planta  da escola "> <img src="imagens/rack.png" aria-label="Rack de rede" title="Clique para ampliar">',
      '',
      '<img src="imagens/borda.svg" alt="" role="presentation" title="Borda"> ![](imagens/vazio.png "")',
    ].join('\n'), { leitor: true })
    const imgs = Array.from(doc(html).querySelectorAll('img'))
    expect(imgs.map((img) => img.getAttribute('alt'))).toEqual(['Mapa do Brasil', 'Planta da escola', 'Rack de rede', '', 'Imagem sem descrição'])
    // O title que virou o nome sai (o leitor de tela o diria duas vezes); o que é outra
    // coisa (a dica do mouse da imagem que tem aria-label) fica.
    expect(imgs.map((img) => img.getAttribute('title'))).toEqual([null, null, 'Clique para ampliar', 'Borda', null])
    // No modo padrão (o que o Editor salva), o title fica e o alt continua vazio.
    const padrao = doc(markdownToHtml('![](imagens/mapa.png "Mapa do Brasil")')).querySelector('img')
    expect([padrao.getAttribute('alt'), padrao.getAttribute('title')]).toEqual(['', 'Mapa do Brasil'])
  })

  it('o modo padrão (Editor, ajuda, tarefas) e a questão de prova não mudam: alt vazio, e o Markdown salvo não ganha o rótulo', () => {
    // (O DOMPurify já tira o espaço das pontas do alt.)
    expect(alts(markdownToHtml(TEXTO))).toEqual(['', '', '', '', '', '', '', 'Mapa do Brasil', 'Logo da escola', ''])
    expect(alts(markdownToHtml('![](imagens/q.png)', { question: true }))).toEqual([''])
    const root = doc(markdownToHtml('Texto.\n\n![](imagens/markdown.png)\n'))
    const markdown = htmlToMarkdown(root)
    expect(markdown).toContain('![](/imagens/markdown.png)')
    expect(markdown).not.toContain('Imagem sem descrição')
    // A imagem decorativa volta do Editor visual como HTML, com a marca (o Markdown não a tem).
    const decorativa = htmlToMarkdown(doc(markdownToHtml('<img src="imagens/borda.svg" alt="" role="presentation">')))
    expect(decorativa).toMatch(/<img [^>]*role="presentation"/)
    expect(alts(markdownToHtml(decorativa, { leitor: true }))).toEqual([''])
    // A apostila com imagem sem descrição continua segura para o editor visual.
    expect(roundTripSafe('Texto.\n\n![](imagens/markdown.png)\n\n<img src="imagens/borda.svg" alt="" role="presentation">\n')).toEqual({ seguro: true, motivos: [] })
  })

  it('a contagem de parágrafos das anotações (p, li, blockquote) e o texto são os do modo padrão', () => {
    const texto = `${TEXTO}\n\n- item ![](imagens/item.png)\n\n> citação ![](imagens/citacao.png)\n\n<video src="videos/aula.mp4"><track src="videos/aula.vtt" kind="captions"></video>\n`
    const trechos = (html) => Array.from(doc(html).querySelectorAll('p, li, blockquote')).map((node) => node.textContent.replace(/\s+/g, ' ').trim())
    expect(trechos(markdownToHtml(texto, { leitor: true }))).toEqual(trechos(markdownToHtml(texto)))
    expect(doc(markdownToHtml(texto, { leitor: true })).textContent).toBe(doc(markdownToHtml(texto)).textContent)
  })
})

describe('[UC-LEITOR-006] modo leitor: vídeo, áudio e legenda com o endereço resolvido como o das imagens', () => {
  const doc = (html) => new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
  const VIDEO = [
    'Antes do vídeo.',
    '',
    '<video src="uploads/aula.mp4" poster="imagens/capa.png" width="640">',
    '<source src="./uploads/aula.webm" type="video/webm">',
    '<source src="videos/aula.ogv" type="video/ogg">',
    '<track src="/uploads/aula.vtt" kind="captions" srclang="pt" label="Português" default>',
    '<track src="content/imagens/legendas/aula-en.vtt" kind="subtitles" srclang="en" label="English">',
    '</video>',
    '',
    'No meio da linha: <audio src="uploads/podcast.mp3"><source src="https://exemplo.org/podcast.ogg" type="audio/ogg"></audio>',
    '',
    '<video src="javascript:alert(1)" poster="data:text/html;base64,PHNjcmlwdD4="><track src="vbscript:x" kind="captions"></video>',
  ].join('\n')

  function withSession(fn) {
    localStorage.setItem('iclass-v3-auth', JSON.stringify({ sessionToken: 'sessao do aluno' }))
    try { return fn() } finally { localStorage.removeItem('iclass-v3-auth') }
  }

  it('src e poster de <video>, src de <audio>, <source> e <track> viram o endereço do IClass com o acesso de quem lê', () => {
    const root = withSession(() => doc(markdownToHtml(VIDEO, { leitor: true })))
    const [video, audio, perigoso] = root.querySelectorAll('video, audio')
    const access = 'access=sessao%20do%20aluno'
    expect(video.getAttribute('src')).toBe(`/uploads/aula.mp4?${access}`)
    expect(video.getAttribute('poster')).toBe(`/imagens/capa.png?${access}`)
    expect(Array.from(video.querySelectorAll('source')).map((el) => el.getAttribute('src'))).toEqual([`/uploads/aula.webm?${access}`, '/videos/aula.ogv'])
    const tracks = Array.from(video.querySelectorAll('track'))
    expect(tracks.map((el) => el.getAttribute('src'))).toEqual([`/uploads/aula.vtt?${access}`, `/imagens/legendas/aula-en.vtt?${access}`])
    // O <track> passa pelo DOMPurify inteiro (tipo, idioma, rótulo e a legenda ligada).
    expect(tracks[0].getAttribute('kind')).toBe('captions')
    expect(tracks[0].getAttribute('srclang')).toBe('pt')
    expect(tracks[0].getAttribute('label')).toBe('Português')
    expect(tracks[0].hasAttribute('default')).toBe(true)
    expect(tracks[1].getAttribute('kind')).toBe('subtitles')
    expect(video.getAttribute('width')).toBe('640')
    expect(audio.getAttribute('src')).toBe(`/uploads/podcast.mp3?${access}`)
    expect(audio.querySelector('source').getAttribute('src')).toBe('https://exemplo.org/podcast.ogg')
    // Vídeo e áudio ganham os botões do navegador (teclado e leitor de tela).
    expect(video.hasAttribute('controls')).toBe(true)
    expect(audio.hasAttribute('controls')).toBe(true)
    // Endereço com programa sai do atributo.
    expect(perigoso.hasAttribute('src')).toBe(false)
    expect(perigoso.hasAttribute('poster')).toBe(false)
    expect(perigoso.querySelector('track').hasAttribute('src')).toBe(false)
  })

  it('a sessão antiga gravada no endereço sai e entra a de quem lê; sem sessão, o endereço fica sem acesso', () => {
    const antigo = '<video src="/uploads/aula.mp4?access=sessao-antiga"><track src="/uploads/aula.vtt?access=sessao-antiga" kind="captions"></video>'
    const root = withSession(() => doc(markdownToHtml(antigo, { leitor: true })))
    expect(root.querySelector('video').getAttribute('src')).toBe('/uploads/aula.mp4?access=sessao%20do%20aluno')
    expect(root.querySelector('track').getAttribute('src')).toBe('/uploads/aula.vtt?access=sessao%20do%20aluno')
    const semSessao = doc(markdownToHtml(antigo, { leitor: true }))
    expect(semSessao.querySelector('video').getAttribute('src')).toBe('/uploads/aula.mp4')
  })

  // Ajuste 2: o srcset da imagem e do <source> de um <picture>, que o navegador prefere ao
  // src, buscava 'imagens/foto.webp' a partir da página do leitor (/aluno/imagens/...).
  it('o srcset da imagem e do <source> de um <picture> tem cada endereço resolvido, com o descritor; endereço com programa sai da lista', () => {
    const texto = [
      '<picture><source srcset="imagens/foto.webp 1x, imagens/foto-2x.webp 2x" type="image/webp"><img src="imagens/foto.png" srcset="imagens/foto.png, imagens/foto-2x.png 2x" alt="Laboratório"></picture>',
      '',
      '<img src="uploads/a.png" srcset="uploads/a-480.png 480w, javascript:alert(1) 800w, data:image/png;base64,iVBORw0KGgo= 2x, https://exemplo.org/a.png 3x" sizes="50vw" alt="Placa">',
      '',
      '<picture><source srcset="javascript:alert(1)"><img src="imagens/b.png" alt="B"></picture>',
    ].join('\n')
    const root = withSession(() => doc(markdownToHtml(texto, { leitor: true })))
    const access = 'access=sessao%20do%20aluno'
    const [webp, vazio] = root.querySelectorAll('source')
    const [foto, placa] = root.querySelectorAll('img')
    expect(webp.getAttribute('srcset')).toBe(`/imagens/foto.webp?${access} 1x, /imagens/foto-2x.webp?${access} 2x`)
    expect(webp.getAttribute('type')).toBe('image/webp')
    // A vírgula logo depois do endereço separa os itens (o primeiro fica sem descritor).
    expect(foto.getAttribute('srcset')).toBe(`/imagens/foto.png?${access}, /imagens/foto-2x.png?${access} 2x`)
    expect(foto.getAttribute('src')).toBe(`/imagens/foto.png?${access}`)
    // A vírgula dentro do data: fica; o endereço com programa sai da lista.
    expect(placa.getAttribute('srcset')).toBe(`/uploads/a-480.png?${access} 480w, data:image/png;base64,iVBORw0KGgo= 2x, https://exemplo.org/a.png 3x`)
    expect(placa.getAttribute('sizes')).toBe('50vw')
    // Sem nenhum endereço que sobrou, o srcset sai e vale o src.
    expect(vazio.hasAttribute('srcset')).toBe(false)
    // Lista longa e cheia de vírgulas é lida numa passada só (sem travar a página do aluno).
    const longa = doc(markdownToHtml(`<img src="imagens/x.png" srcset="${','.repeat(200000)}a${','.repeat(200000)}b, imagens/y.png 2x" alt="X">`, { leitor: true })).querySelector('img')
    expect(longa.getAttribute('srcset')).toBe(`/a${','.repeat(200000)}b, /imagens/y.png 2x`)
    // No modo padrão (o que o Editor salva) o srcset fica como foi escrito, sem sessão.
    const padrao = withSession(() => markdownToHtml(texto))
    expect(padrao).not.toMatch(/srcset="[^"]*access=/)
    expect(doc(padrao).querySelector('source').getAttribute('srcset')).toBe('imagens/foto.webp 1x, imagens/foto-2x.webp 2x')
  })

  it('o modo padrão (o que o Editor salva) não resolve nem põe a sessão no vídeo', () => {
    const html = withSession(() => markdownToHtml(VIDEO))
    expect(html).not.toContain('access=')
    const root = doc(html)
    expect(root.querySelector('video').getAttribute('src')).toBe('uploads/aula.mp4')
    expect(root.querySelector('track').getAttribute('src')).toBe('/uploads/aula.vtt')
  })
})
