import { describe, expect, it } from 'vitest'
import { headingSlug, htmlToMarkdown, markdownToHtml, shiftHeadingLevels, stripFileAccess } from './contentMarkdown'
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
