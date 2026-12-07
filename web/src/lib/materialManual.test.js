// O manual de quem prepara material (docs/MANUAL_NOVAS_UNIDADES_REVISADO.md; fase 4, A1;
// G3-S5, G3-S6 e G3-L1b do desenho, CRIT-10 e L4U) confere com o IClass. O manual vai para
// quem faz o material fora da escola (equipe de conteúdo, gerador de material, IA), que não
// lê o código: cada tabela e cada exemplo dele é lido aqui e passa pelo mesmo código do
// leitor do aluno e da importação. Uma regra que mudar no código (linguagem nova no realce,
// tipo de aviso, regra do cifrão, destino de um arquivo da pasta) reprova aqui até o manual
// ser acertado, e um exemplo do manual que deixar de funcionar também.
// [UC-CONTEUDO-007] linguagens dos blocos de código, comandos e exemplos de fórmula (com a
//   trava do '$' de moeda), cifrão de dinheiro, avisos, nota de rodapé, a árvore e a ficha da
//   pasta da unidade, quando o HTML vira página web, as versões da apostila, o que fica de
//   fora, os anexos, o tamanho máximo, o nome da apostila, a situação da tela de importação
//   e os links do manual.
// As tabelas do realce (LANGUAGES do codeHighlight.js) e das fórmulas (mathSubset.js) não
// são exportadas: este teste lê os dois arquivos como texto e confere cada nome lido no
// próprio código (languageFamily, texToMathml), sem mudar o leitor.
// De propósito, o leitor e o manual andam juntos: quem acrescenta linguagem ao realce ou
// comando às fórmulas, ou muda a trava do '$' de moeda (por exemplo para não contar a palavra
// de dentro do \text{}), acerta o manual no mesmo commit (seção 18: tabelas "Linguagens
// aceitas", "Comandos aceitos nas fórmulas" e "Fórmula ou texto: exemplos" e a regra
// "Fórmula que termina numa letra maiúscula solta"). As mensagens de erro daqui dizem onde.
// Na fase 4, o leitor é da faixa 2 da trilha A: quem junta as faixas resolve isso ali.
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { AVISOS, markdownToHtml } from './contentMarkdown'
import { HIGHLIGHT_MAX_CHARS, languageFamily, languageLabel } from './codeHighlight'
import { MATH_MAX_CHARS, texToMathml } from './mathSubset'
import { planUnitPackage, sourceFromMap } from '../features/admin/importacao/ucPackagePlan'
import { sha256Hex } from '../features/admin/importacao/sha256'
import { openZip } from '../features/admin/importacao/zipReader'
import { COURSE_PACKAGE_LIMITS } from '../features/admin/importacao/zipWriter'
import { isRichHtml } from '../features/admin/importacao/unitPaginasWeb'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const REPO = nodePath.resolve(here, '../../..')
const DOCS = nodePath.join(REPO, 'docs')
// Um checkout do Windows com core.autocrlf traz o manual com CRLF.
const MANUAL = nodeFs.readFileSync(nodePath.join(DOCS, 'MANUAL_NOVAS_UNIDADES_REVISADO.md'), 'utf8').replace(/\r\n/g, '\n')

const enc = (value) => new TextEncoder().encode(value)
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

// Texto de uma seção do manual: do título (a linha inteira) até o próximo título do mesmo
// nível ou acima. Os títulos dentro de blocos de código não contam.
function section(heading) {
  const lines = MANUAL.split('\n')
  const level = /^#+/.exec(heading)[0].length
  let inFence = false
  let start = -1
  const out = []
  for (const line of lines) {
    if (/^(```|~~~)/.test(line)) inFence = !inFence
    if (start < 0) {
      if (!inFence && line.trim() === heading) start = out.length
      continue
    }
    const title = !inFence && /^(#+)\s/.exec(line)
    if (title && title[1].length <= level) break
    out.push(line)
  }
  if (start < 0) throw new Error(`O manual não tem o título "${heading}".`)
  return out.join('\n')
}

// Linhas da primeira tabela do trecho, sem o cabeçalho e a linha de traços: [[célula...]].
function firstTable(text) {
  const rows = text.split('\n').filter((line) => /^\|.*\|\s*$/.test(line.trim()))
  expect(rows.length, 'a seção precisa ter uma tabela').toBeGreaterThan(2)
  return rows.slice(2).map((line) => line.trim().slice(1, -1).split('|').map((cell) => cell.trim()))
}

// Trechos de código de uma célula (`x`, `` `x` ``), com a regra de espaço do CommonMark: um
// espaço de cada ponta sai quando os dois existem.
function codeSpans(cell) {
  const spans = []
  const re = /(`+)([\s\S]+?)\1(?!`)/g
  for (let match = re.exec(cell); match; match = re.exec(cell)) {
    const value = match[2]
    spans.push(/^ .* $/.test(value) && value.trim() ? value.slice(1, -1) : value)
  }
  return spans
}

// Primeiro bloco cercado com a linguagem dada dentro do trecho.
function fence(text, language) {
  const match = new RegExp('^```' + language + '\\n([\\s\\S]*?)\\n```$', 'm').exec(text)
  if (!match) throw new Error(`Sem bloco \`\`\`${language} no trecho.`)
  return match[1]
}

function render(markdown) {
  return new DOMParser().parseFromString(`<main>${markdownToHtml(markdown, { leitor: true })}</main>`, 'text/html').body.firstElementChild
}

// As linguagens de LANGUAGES (codeHighlight.js), lidas do arquivo. Cada nome lido passa pelo
// languageFamily (um nome que não está na tabela dá ''), então o recorte não inventa nome; e
// a comparação com o manual reprova o nome que faltar.
function highlightLanguages() {
  const source = nodeFs.readFileSync(nodePath.join(here, 'codeHighlight.js'), 'utf8').replace(/\r\n/g, '\n')
  const block = /^(?:export )?const LANGUAGES = (?:Object\.freeze\()?\{\n([\s\S]*?)\n\}\)?$/m.exec(source)
  expect(block, 'a tabela LANGUAGES do codeHighlight.js').not.toBeNull()
  const names = [...block[1].matchAll(/(?:'([^']+)'|([A-Za-z0-9_$]+))\s*:\s*\[/g)].map((match) => match[1] ?? match[2])
  for (const name of names) expect(languageFamily(name), name).not.toBe('')
  expect(names.length).toBeGreaterThan(50)
  return names
}

// Os comandos que o conversor de fórmulas entende: as palavras do mathSubset.js (tabelas e
// nomes tratados no parseCommand) que viram MathML sozinhas ou com argumento, os sinais
// depois da barra (\, \{ ...) e as letras do \mathbb. Comentário e nome interno do arquivo
// não viram MathML e ficam de fora sozinhos.
function supportedMath() {
  const source = nodeFs.readFileSync(nodePath.join(here, 'mathSubset.js'), 'utf8')
  const forms = (name) => [`\\${name}`, `\\${name} x`, `\\${name}{x}`, `\\${name}{x}{y}`, `\\${name}{R}`, `\\${name}( x \\right)`]
  const words = [...new Set(source.match(/[A-Za-z]+/g))].filter((name) => forms(name).some((tex) => texToMathml(tex) !== null))
  const ascii = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)).filter((char) => !/[A-Za-z]/.test(char))
  const symbols = ascii.filter((char) => texToMathml(`a\\${char}b`) !== null)
  const doubleStruck = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((letter) => texToMathml(`\\mathbb{${letter}}`) !== null)
  const delimiters = [
    ...ascii.filter((char) => char !== '\\' && texToMathml(`\\left${char} x \\right)`) !== null),
    ...[...ascii, ...words].filter((name) => texToMathml(`\\left\\${name} x \\right)`) !== null).map((name) => `\\${name}`),
  ]
  return { words, symbols, doubleStruck, delimiters }
}

describe('[UC-CONTEUDO-007] o manual de quem prepara material confere com o IClass', () => {
  it('aponta o guia do material web e não depende de outro arquivo do código (vai sozinho com o guia)', () => {
    expect(MANUAL).toContain('](./GUIA_MATERIAL_WEB.md)')
    // Links do texto (fora dos blocos e trechos de código, que mostram exemplos).
    const prose = MANUAL.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '').replace(/(`+)[^\n]*?\1(?!`)/g, '')
    const links = [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]).filter((href) => !/^(?:[a-z]+:|#)/i.test(href))
    expect(links.length).toBeGreaterThan(1)
    // O manual vai para quem prepara o material só com o guia ("mande os dois arquivos
    // juntos"): um link para outro arquivo do código (o LEIAME da fixture) chegaria quebrado.
    const SENT_TOGETHER = ['./GUIA_MATERIAL_WEB.md']
    expect(MANUAL).toContain('mande os dois arquivos juntos')
    for (const href of links) {
      expect(SENT_TOGETHER, `link para um arquivo que não vai junto com o manual: ${href}`).toContain(href.split('#')[0])
      expect(nodeFs.existsSync(nodePath.resolve(DOCS, href.split('#')[0])), `link quebrado no manual: ${href}`).toBe(true)
    }
    // O manual antigo mandava rodar um gerador que não existe mais e chamava o IClass por
    // outro nome; o nome da primeira escola cliente só aparece como o perfil de importação.
    expect(MANUAL).not.toMatch(/generate_data|LMS 4\.0/)
    for (const line of MANUAL.split('\n').filter((item) => item.includes('SENAI'))) {
      expect(line, 'o SENAI só aparece como o perfil de importação').toMatch(/perfil/i)
    }
    // Os nomes do perfil padrão (unidade curricular, situação de aprendizagem) só aparecem
    // como nomes do perfil: na linha que fala do perfil ou na ficha de exemplo dele. Fora
    // disso o manual diz "unidade" e "módulo".
    const fichaExample = section('### Exemplo de ficha')
    const profileTerms = MANUAL.split('\n').filter((line) => /unidade curricular|situaç(?:ão|ões) de aprendizagem/i.test(line))
    expect(profileTerms.length).toBeGreaterThan(2)
    for (const line of profileTerms) {
      expect(/perfil/i.test(line) || fichaExample.includes(line), `termo do perfil usado como regra: ${line.slice(0, 120)}`).toBe(true)
    }
  })

  it('a tabela de linguagens tem todas as linguagens do realce, com o nome que o aluno vê', () => {
    const rows = firstTable(section('### Linguagens aceitas'))
    const documented = []
    for (const [label, aliases, colors] of rows) {
      const list = codeSpans(aliases)
      expect(list.length, `linha sem linguagem: ${label}`).toBeGreaterThan(0)
      expect(['sim', 'não']).toContain(colors)
      for (const alias of list) {
        documented.push(alias)
        expect(languageLabel(alias), alias).toBe(label)
        expect(languageFamily(alias), alias).not.toBe('')
        expect(languageFamily(alias) === 'text', alias).toBe(colors === 'não')
        // O leitor mantém a linguagem no bloco (o rótulo e o realce saem dela).
        const code = render(`\`\`\`${alias}\nx = 1\n\`\`\``).querySelector('pre > code')
        expect(code.getAttribute('class'), alias).toBe(`language-${alias}`)
      }
    }
    expect([...documented].sort(), 'a tabela "Linguagens aceitas" (seção 18 do manual) tem de ter as linguagens de LANGUAGES do codeHighlight.js').toEqual(highlightLanguages().sort())
    expect(new Set(documented).size).toBe(documented.length)

    // "Maiúsculas não fazem diferença", outra linguagem e bloco sem linguagem.
    expect(render('```Python\ndef media(notas):\n    return 1\n```').querySelector('pre span.tk-kw')).not.toBeNull()
    expect([languageFamily('mermaid'), languageLabel('mermaid'), languageLabel('')]).toEqual(['', 'mermaid', 'Código'])
    expect(render('```mermaid\ngraph TD; A-->B\n```').querySelector('pre span')).toBeNull()
    expect(section('### Linguagens aceitas')).toContain(`${HIGHLIGHT_MAX_CHARS.toLocaleString('pt-BR')} caracteres`)
  })

  it('cada comando e cada exemplo da tabela de fórmulas vira MathML', () => {
    const rows = firstTable(section('### Comandos aceitos nas fórmulas'))
    let examples = 0
    for (const [what, write, example] of rows) {
      for (const tex of codeSpans(write)) expect(texToMathml(tex), `${what}: ${tex}`).not.toBeNull()
      for (const markdown of codeSpans(example)) {
        expect(markdown, 'o exemplo vem entre cifrões').toMatch(/^\$[^$]+\$$/)
        const root = render(`Exemplo: ${markdown}.`)
        expect(root.querySelector('math'), markdown).not.toBeNull()
        expect(root.querySelector('code.formula'), markdown).toBeNull()
        examples += 1
      }
    }
    expect(examples).toBeGreaterThan(10)
    expect(section('### Fórmulas')).toContain(`${MATH_MAX_CHARS.toLocaleString('pt-BR')} caracteres`)
  })

  it('a tabela de comandos tem todo comando que o conversor entende ("só ele": o resto vira código)', () => {
    const text = `${section('### Fórmulas')}\n${section('### Comandos aceitos nas fórmulas')}`
    expect(text).toContain('O IClass entende o LaTeX da tabela abaixo, e só ele.')
    const { words, symbols, doubleStruck, delimiters } = supportedMath()
    expect(words.length).toBeGreaterThan(150)
    for (const name of words) expect(text, `\\${name} falta na tabela "Comandos aceitos nas fórmulas" (seção 18 do manual)`).toMatch(new RegExp(`\\\\${name}(?![A-Za-z])`))
    for (const char of symbols) expect(text, `\\${char} falta no manual`).toContain(`\\${char}`)
    for (const letter of doubleStruck) expect(text, `\\mathbb{${letter}} falta no manual`).toContain(`\\mathbb{${letter}}`)
    const mathbb = /`\\mathbb` só vale com as letras ([A-Z, e]+)\./.exec(text)
    expect(mathbb, 'a frase das letras do \\mathbb').not.toBeNull()
    expect(mathbb[1].match(/[A-Z]/g).sort()).toEqual(doubleStruck)
    // Os delimitadores dos parênteses que crescem: a lista do manual é a do conversor.
    const line = text.split('\n').find((item) => item.startsWith('- Os parênteses que crescem aceitam'))
    const listed = codeSpans(line).filter((span) => !span.includes(' '))
    expect([...listed].sort()).toEqual([...new Set(delimiters)].sort())
    for (const example of codeSpans(line).filter((span) => span.includes(' '))) expect(texToMathml(example), example).not.toBeNull()
    // Os que ficam na fórmula sem mudar nada e o que o manual diz que não entende.
    for (const tex of ['\\displaystyle x', '\\textstyle x', '\\sum\\limits_{i=1}^{n} x', '\\int\\nolimits_0^1 x']) expect(texToMathml(tex), tex).not.toBeNull()
    for (const tex of ['\\begin{matrix} a \\end{matrix}', 'a & b', 'a \\\\ b', '\\mathbb{A}', '\\comandoinventado']) expect(texToMathml(tex), tex).toBeNull()
  })

  it('os exemplos de fórmula e de cifrão dão o que o manual diz', () => {
    const rows = firstTable(section('### Fórmula ou texto: exemplos'))
    const seen = new Set()
    for (const [written, result] of rows) {
      const markdown = codeSpans(written)[0]
      const root = render(markdown)
      const expected = result.toLowerCase()
      const display = root.querySelector('math[display="block"]')
      const math = root.querySelector('math')
      const formula = root.querySelector('code.formula')
      if (expected.startsWith('fórmula em destaque')) {
        seen.add('destaque')
        expect(display, markdown).not.toBeNull()
      } else if (expected.startsWith('fórmula')) {
        seen.add('fórmula')
        expect([!!math, !!display, !!formula], markdown).toEqual([true, false, false])
      } else if (expected.startsWith('o latex como código')) {
        seen.add('latex')
        expect([!!math, !!formula], markdown).toEqual([false, true])
      } else if (expected.startsWith('código')) {
        seen.add('código')
        expect([!!math, !!formula], markdown).toEqual([false, false])
        expect(root.querySelector('code').textContent, markdown).toContain('$')
      } else if (expected.startsWith('texto')) {
        seen.add('texto')
        expect([!!math, !!formula, root.querySelector('code')], `${markdown}: o mathSubset.js mudou a regra do cifrão? Acerte a tabela "Fórmula ou texto" e a regra "Fórmula que termina numa letra maiúscula solta" (seção 18 do manual)`).toEqual([false, false, null])
        expect(root.textContent, markdown).toContain('$')
        // A fórmula que caiu na trava do '$' de moeda: com a última letra entre chaves, como
        // o manual manda, ela vira fórmula.
        if (/termina na letra solta/.test(result)) {
          seen.add('trava')
          const braced = markdown.replace(/(\s)(\p{Lu})\$/u, (_, space, letter) => `${space}{${letter}}$`)
          expect(braced, markdown).not.toBe(markdown)
          expect(render(braced).querySelector('math'), braced).not.toBeNull()
        }
        // O texto entre aspas é o que o aluno lê ('\$' perde a barra).
        const quoted = /"([^"]+)"/.exec(result)
        if (quoted) expect(root.textContent.trim(), markdown).toBe(quoted[1])
      } else {
        throw new Error(`Resultado que o teste não conhece: "${result}"`)
      }
    }
    expect([...seen].sort()).toEqual(['código', 'destaque', 'fórmula', 'latex', 'texto', 'trava'])
    // A trava do '$' de moeda está explicada na seção das fórmulas, com as duas saídas.
    const rule = section('### Fórmulas').split('\n').find((line) => line.startsWith('- **Fórmula que termina numa letra maiúscula solta**'))
    expect(rule).toBeTruthy()
    for (const markdown of codeSpans(rule).filter((span) => /^\$.+\$$/.test(span))) {
      expect(render(`Exemplo: ${markdown}.`).querySelector('math'), markdown).not.toBeNull()
    }
  })

  it('nota de rodapé: o manual avisa o que acontece e mostra o jeito que funciona', () => {
    const line = section('### O básico').split('\n').find((item) => item.startsWith('- **Nota de rodapé**'))
    expect(line).toMatch(/não existe no IClass: não use/)
    // A nota com frase fica como texto comum, com o [^1] à vista.
    expect(render('Texto[^1].\n\n[^1]: Uma frase da nota.').textContent).toContain('[^1]: Uma frase da nota.')
    // Com uma palavra ou um endereço, o [^1] vira link e o texto da nota some.
    for (const note of ['Wikipedia', 'https://exemplo.org/pagina']) {
      const root = render(`Texto[^1].\n\n[^1]: ${note}`)
      expect(root.querySelector('a')?.textContent, note).toBe('^1')
      expect(root.textContent, note).not.toContain(note.replace('https://', ''))
    }
    // O jeito do manual: (1) no texto e a lista numerada no fim, numa seção de notas.
    expect(codeSpans(line)).toEqual(expect.arrayContaining(['(1)', '## Notas', '## Fontes']))
    const root = render('# Apostila\n\nTexto (1).\n\n## Notas\n\n1. https://exemplo.org/pagina\n')
    expect(root.textContent).toContain('Texto (1).')
    expect(root.querySelector('ol > li > a[href="https://exemplo.org/pagina"]')).not.toBeNull()
  })

  it('o cifrão de dinheiro escrito como a seção ensina nunca vira fórmula', () => {
    const forms = codeSpans(section('### Cifrão de dinheiro'))
    expect(forms).toEqual(expect.arrayContaining(['R$ 10,00', 'R$10', 'US$ 5', '\\$', '\\$5']))
    for (const form of forms) {
      const root = render(`Preço: ${form} e o total sai por ${form}.`)
      expect([root.querySelector('math'), root.querySelector('code.formula')], form).toEqual([null, null])
    }
  })

  it('cada aviso da tabela vira a caixa com o título em português, e a tabela tem todos os tipos', () => {
    const rows = firstTable(section('### Avisos'))
    const keys = []
    for (const [markers, title] of rows) {
      for (const marker of codeSpans(markers)) {
        keys.push(/^> \[!(.+)\]$/.exec(marker)[1].toLowerCase())
        for (const written of [marker, marker.toLowerCase()]) {
          const root = render(`${written}\n> Salve o arquivo antes de rodar o programa.`)
          expect(root.querySelector('[role="note"] strong.aviso-titulo')?.textContent, written).toBe(title)
          expect(root.textContent, written).not.toContain('[!')
        }
      }
    }
    expect([...keys].sort()).toEqual(Object.keys(AVISOS).sort())
    // O exemplo do manual, o marcador com texto na mesma linha e o tipo fora da tabela.
    expect(render(fence(section('### Avisos'), 'markdown')).querySelector('.aviso-dica[role="note"]')).not.toBeNull()
    expect(render('> [!DICA] texto na mesma linha').querySelector('[role="note"]')).toBeNull()
    expect(render('> [!EXEMPLO]\n> texto').querySelector('[role="note"]')).toBeNull()
  })
})

// A árvore da seção 17: cada linha diz o que acontece com o arquivo ("vira uma unidade",
// "vai para a Biblioteca do módulo", "escondida dos alunos", "fica de fora"...), e a pasta
// montada com esses nomes passa pelo planejador da importação com o perfil padrão.
function treeEntries(block) {
  const stack = []
  return block.split('\n').filter((line) => line.trim()).map((line) => {
    const indent = /^ */.exec(line)[0].length
    const match = /^(\S+?)(\/?)(?:\s{2,}(.*))?$/.exec(line.slice(indent))
    const depth = indent / 2
    stack.length = depth
    stack[depth] = match[1]
    return { path: stack.slice(1).join('/'), name: match[1], isDir: match[2] === '/', depth, comment: (match[3] || '').trim() }
  })
}

function apostilaTitle(path) {
  return `Apostila de ${path.split('/').slice(0, -1).join(' ') || 'raiz'}`
}

async function unitFolderFromTree(entries, ficha) {
  const root = entries[0].name
  const files = entries.filter((entry) => !entry.isDir && entry.name !== 'manifesto.json')
  const data = {}
  for (const { path, name, comment } of files) {
    const dir = path.split('/').slice(0, -1).join('/')
    if (/^FICHA_/i.test(name)) data[path] = enc(ficha)
    else if (name === 'index.md') data[path] = enc('# Índice da unidade\n\nAs pastas de módulo.\n')
    else if (/vira uma unidade$/.test(comment)) {
      // A apostila cita as imagens da pasta dela que a linha diz que são citadas.
      const images = files.filter((item) => item.path.startsWith(`${dir}/imagens/`) && /citada/.test(item.comment) && !/nenhuma/.test(item.comment))
      data[path] = enc(`# ${apostilaTitle(path)}\n\nTexto.\n\n${images.map((item) => `![Figura](imagens/${item.name})`).join('\n')}\n`)
    } else if (name.endsWith('.md')) data[path] = enc(`# ${name}\n\nMaterial da equipe.\n`)
    else if (name.endsWith('.pdf')) data[path] = enc('%PDF-1.4\n%\n')
    else if (name.endsWith('.csv')) data[path] = enc('aluno;nota\nAna;9\n')
    else if (name.endsWith('.svg')) data[path] = enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>')
    else if (name.endsWith('.png')) data[path] = PNG
    else if (name.endsWith('.html')) data[path] = enc('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Conversor</title><script src="app.js"></script></head><body><h1>Conversor</h1><button type="button">Converter</button></body></html>')
    else if (name.endsWith('.js')) data[path] = enc('document.title = document.title\n')
    else throw new Error(`O teste não sabe montar "${path}": acrescente o tipo aqui.`)
  }
  const map = {}
  const arquivos = []
  for (const [path, bytes] of Object.entries(data)) {
    map[`${root}/${path}`] = bytes
    arquivos.push({ caminho: path, sha256: await sha256Hex(bytes) })
  }
  if (entries.some((entry) => entry.name === 'manifesto.json')) map[`${root}/manifesto.json`] = enc(JSON.stringify({ arquivos }, null, 2))
  return map
}

describe('[UC-CONTEUDO-007] a pasta da unidade do manual é importada como o manual diz', () => {
  it('a árvore e a ficha de exemplo viram a disciplina, os módulos, as unidades e a Biblioteca da tabela', async () => {
    const text = section('## 17. A pasta da unidade')
    const entries = treeEntries(fence(section('### A árvore da pasta'), 'txt'))
    const ficha = fence(section('### Exemplo de ficha'), 'markdown')
    const map = await unitFolderFromTree(entries, ficha)
    const plan = await planUnitPackage(sourceFromMap(map, { name: 'minha-unidade.zip' }), { now: 0 })
    const { curso } = plan.manifest
    const { report } = plan

    // A ficha (o parágrafo depois dela no manual).
    expect(text).toContain('cria a disciplina **LOGP** (Introdução à Lógica de Programação, 40 h)')
    expect(curso.disciplinas).toEqual([expect.objectContaining({ id: 'LOGP', nome: 'Introdução à Lógica de Programação', cargaHoraria: 40 })])
    expect(curso.description).toMatch(/^Desenvolver o raciocínio lógico/)
    expect(report.unidade).toMatchObject({ sigla: 'LOGP', ficha: 'FICHA_UC_LOGP.md', encontros: 10, periodo: '2027-1', turma: 'T1' })
    expect(report.capacidades.map((item) => item.codigo)).toEqual(['CT1', 'CT2', 'CS1', 'K1', 'K1.1'])
    expect(report.capacidades.find((item) => item.codigo === 'K1.1').pai).toBe('K1')
    expect(report.avisos.map((item) => item.codigo)).not.toContain('sem_ficha')

    const moduleOf = (path) => report.modulos.find((module) => module.pasta === path.split('/')[0])
    const library = (path) => report.biblioteca.find((item) => item.origem === path)
    const unitNames = curso.structure.flatMap((module) => module.units.map((unit) => unit.name))
    // O título que o teste deu ao .md montado: se ele virasse unidade, seria o nome dela.
    const titleOf = (path) => /^# (.+)$/m.exec(new TextDecoder().decode(map[`${entries[0].name}/${path}`]))[1]
    const checked = new Set()
    for (const entry of entries.filter((item) => item.depth > 0 && item.comment)) {
      const { path, comment } = entry
      const claim = (pattern, check) => {
        if (!pattern.test(comment)) return
        check()
        checked.add(path)
      }
      claim(/vira o módulo "([^"]+)"/, () => expect(moduleOf(path)?.nome, path).toBe(/vira o módulo "([^"]+)"/.exec(comment)[1]))
      claim(/^ficha da unidade/, () => expect(report.unidade.ficha).toBe(path))
      claim(/não vira unidade/, () => {
        expect(unitNames, path).not.toContain(titleOf(path))
        if (!/Biblioteca/.test(comment)) expect(library(path), path).toBeUndefined()
      })
      claim(/o IClass confere/, () => expect(report.manifesto).toMatchObject({ encontrado: true, reconhecido: true, diferentes: [], faltando: [], semHash: [] }))
      claim(/vira uma unidade$/, () => {
        const module = curso.structure.find((item) => item.id === moduleOf(path).id)
        expect(module.units.map((unit) => unit.name), path).toContain(apostilaTitle(path))
      })
      claim(/vira uma unidade \(página web\)/, () => {
        const page = report.paginasWeb.find((item) => item.origem === path)
        expect(page, path).toBeTruthy()
        const unit = curso.structure.find((item) => item.id === moduleOf(path).id).units.find((item) => item.name === page.unidade)
        expect(unit.files[0], path).toMatchObject({ type: 'pagina-web', entrada: entry.name })
      })
      claim(/vai dentro da página web/, () => expect(library(path), path).toBeUndefined())
      claim(/Biblioteca do módulo/, () => expect(library(path), path).toMatchObject({ escondido: false, modulo: moduleOf(path).id }))
      // Biblioteca do curso: sem módulo; escondido só quando a linha diz.
      claim(/Biblioteca do curso/, () => {
        expect(library(path), path).toMatchObject({ escondido: /escondid[oa] dos alunos/.test(comment) })
        expect(library(path).modulo || '', path).toBe('')
      })
      claim(/escondid[oa] dos alunos/, () => expect(library(path), path).toMatchObject({ escondido: true }))
      claim(/vai junto/, () => expect(plan.files.some((file) => file.caminho.startsWith('midia/imagens/') && file.caminho.endsWith(`/${entry.name}`)), path).toBe(true))
      claim(/fica de fora/, () => expect(report.foraDoPacote.map((item) => item.caminho), path).toContain(path))
      if (!checked.has(path)) {
        throw new Error(`A linha "${path}  ${comment}" do manual diz algo que este teste não confere: acrescente a regra aqui.`)
      }
    }
    expect(checked.size).toBeGreaterThan(12)

    // Cada módulo tem as unidades que a árvore diz, e nada mais; o programa do simulador vai
    // dentro da página web dele.
    for (const module of report.modulos) {
      const expected = entries.filter((item) => item.path.startsWith(`${module.pasta}/`) && /vira uma unidade/.test(item.comment)).length
      expect(module.unidades.length, module.pasta).toBe(expected)
    }
    expect(curso.structure).toHaveLength(entries.filter((item) => /vira o módulo/.test(item.comment)).length)
    const pageUnit = curso.structure.flatMap((module) => module.units).find((unit) => unit.files.length)
    const zip = plan.files.find((file) => file.caminho === `midia/uploads/${pageUnit.files[0].path.slice('/uploads/'.length)}`)
    expect((await openZip(new Blob([zip.data]))).files.map((file) => file.path).sort()).toEqual(['app.js', 'index.html'])

    // O nome que o IClass dá à apostila (seção 16): o do exemplo, com a etiqueta do fim que
    // muda a cada importação (a hora da montagem).
    const example = /\(como `(Apostila_[A-Za-z0-9_]+)`, em que o fim é uma etiqueta que muda a cada importação\)/.exec(section('## 16. Como o material entra no IClass'))
    expect(example, 'o exemplo do nome da apostila na seção 16').not.toBeNull()
    const tag = example[1].split('_').pop()
    expect(curso.structure[0].units[0].apostilaKey).toBe(example[1].replace(new RegExp(`${tag}$`), (0).toString(36)))
    const again = await planUnitPackage(sourceFromMap(map, { name: 'minha-unidade.zip' }), { now: parseInt(tag, 36) })
    expect(again.manifest.curso.structure[0].units[0].apostilaKey).toBe(example[1])
  })
})

// Uma pasta de unidade montada com o que as seções 16, 17 e 19 dizem, passada pelo
// planejador da importação com o perfil padrão.
const page = (title, body = '', head = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head>`
  + `<body><h1>${title}</h1><p>Texto da apostila para o aluno ler com calma, com exemplos e explicação.</p>${body}</body></html>`
const VOID_TAGS = new Set(['input', 'link'])
// O trecho de HTML com a marca que o manual cita ('<style>', 'onclick=', 'data-iclass-secao=').
function markerHtml(marker) {
  if (marker.endsWith('=')) return `<p ${marker}"s1">Parte da página.</p>`
  const tag = /^<([a-z]+)/.exec(marker)[1]
  return VOID_TAGS.has(tag) ? marker : `${marker}</${tag}>`
}
const PDF = enc('%PDF-1.4\n%\n')
const MP4 = new Uint8Array([0, 0, 0, 0x18, ...enc('ftypmp42'), 0, 0, 0, 0])
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4])
const FICHA = enc('# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade curricular | Unidade de teste |\n| Sigla | TST |\n')

function lineOf(text, start) {
  const line = text.split('\n').find((item) => item.trimStart().startsWith(start))
  expect(line, `o manual não tem a linha que começa com "${start}"`).toBeTruthy()
  return line
}

async function planFolder(files, options = {}) {
  const map = { 'Unidade/FICHA_UC_TST.md': FICHA }
  for (const [path, data] of Object.entries(files)) map[`Unidade/${path}`] = typeof data === 'string' ? enc(data) : data
  const plan = await planUnitPackage(sourceFromMap(map, { name: 'unidade.zip' }), { now: 0, ...options })
  const units = (folder) => plan.manifest.curso.structure.find((module) => module.id === `TST_${folder.split('_')[0]}`)?.units || []
  const content = (unit) => new TextDecoder().decode(plan.files.find((file) => file.caminho === `conteudo/${unit.apostilaKey}.md`).data)
  const library = (path) => plan.report.biblioteca.find((item) => item.origem === path)
  const left = (path) => plan.report.foraDoPacote.some((item) => item.caminho === path)
  const warnings = (codigo) => plan.report.avisos.filter((item) => item.codigo === codigo)
  return { plan, units, content, library, left, warnings }
}

describe('[UC-CONTEUDO-007] o HTML, as versões, o que fica de fora e o tamanho são como o manual diz', () => {
  it('seção 19: o HTML com qualquer marca da lista vira página web; o HTML só com style= e class= é convertido', async () => {
    const s19 = section('## 19. Apostila em HTML e páginas interativas')
    const markers = codeSpans(lineOf(s19, '- **Página web**').split('Basta um deles')[0])
    expect(markers).toEqual(expect.arrayContaining(['<script>', '<style>', '<link rel="stylesheet">', '<button>', 'onclick=', 'data-iclass-secao=']))
    const plain = [...new Set(codeSpans(lineOf(s19, '- **HTML sem nada disso**')).filter((span) => span.endsWith('=')))]
    expect(plain).toEqual(['style=', 'class='])
    // A lista do manual é a da regra do IClass (isRichHtml), nas duas direções: cada marca de
    // HTML comum que faz a página web está na lista, e nenhuma da lista deixa de fazer.
    const candidates = ['<script>', '<style>', '<link rel="stylesheet">', '<link rel="icon">', '<input>', '<select>', '<textarea>', '<button>',
      '<canvas>', '<iframe>', '<audio>', '<video>', '<object>', '<embed>', '<form>', '<svg>', '<details>', '<table>', '<img>', '<noscript>',
      '<template>', '<math>', 'onclick=', 'onload=', 'oninput=', 'style=', 'class=', 'id=', 'data-iclass-secao=', 'data-iclass-atividade=', 'data-tema=']
    for (const candidate of candidates) {
      const rich = isRichHtml(page('Teste', markerHtml(candidate)))
      if (/^on[a-z]+=$/.test(candidate)) expect(rich, candidate).toBe(true)
      else expect(markers.includes(candidate), `${candidate}: ${rich ? 'faz' : 'não faz'} página web`).toBe(rich)
    }
    expect(isRichHtml(page('Teste', markerHtml('style=') + markerHtml('class=')))).toBe(false)
    const files = {}
    markers.forEach((marker, index) => { files[`SA${index + 1}_Marca/apostila.html`] = page(`Página ${index + 1}`, markerHtml(marker)) })
    const plainFolder = `SA${markers.length + 1}_Simples`
    files[`${plainFolder}/apostila.html`] = page('Apostila simples', `<p ${plain.map((attribute) => `${attribute}"destaque"`).join(' ')}>Texto com visual nos elementos.</p>`)
    const { units, content } = await planFolder(files)
    markers.forEach((marker, index) => {
      const [unit] = units(`SA${index + 1}_Marca`)
      expect(unit?.files[0], marker).toMatchObject({ type: 'pagina-web', entrada: 'apostila.html' })
    })
    const [simple] = units(plainFolder)
    expect(simple.files).toEqual([])
    expect(content(simple)).toContain('Texto com visual nos elementos.')
    expect(content(simple)).not.toMatch(/style=|class=/)
  })

  it('seção 17, regra 3: as versões da mesma apostila contam uma vez; o HTML com estilo vira a página web que o aluno abre primeiro', async () => {
    const rule = lineOf(section('### Regras da pasta'), '3. **Apostila**')
    const suffixes = codeSpans(rule).filter((span) => /^_[a-z]+$/.test(span))
    expect(suffixes).toEqual(['_autocontido', '_standalone', '_offline', '_aluno', '_principal'])
    const example = lineOf(section('### Regras da pasta'), '- **com programa, estilo próprio ou partes interativas**')
    expect(example).toContain('Com `apostila.md`, `apostila_autocontido.html` (com `<style>`, como quase todo HTML autocontido) e `apostila.pdf`, o aluno abre primeiro o `apostila_autocontido.html`')
    expect(example).toContain('vale o de nome sem sufixo (`apostila.html` antes de `apostila_autocontido.html`)')
    const styled = (title) => page(title, '', '<style>h1 { color: #333 }</style>')
    const files = {
      'SA1_Exemplo/apostila.md': '# Apostila do exemplo\n\nTexto do Markdown.\n',
      'SA1_Exemplo/apostila_autocontido.html': styled('Apostila do exemplo'),
      'SA1_Exemplo/apostila.pdf': PDF,
      'SA2_Dois/apostila.md': '# Apostila dois\n\nTexto do Markdown.\n',
      'SA2_Dois/apostila.html': page('Apostila dois', '<script>window.passo = 1</script>'),
      'SA2_Dois/apostila_autocontido.html': styled('Apostila dois'),
      'SA3_Simples/apostila.md': '# Apostila três\n\nTexto do Markdown.\n',
      'SA3_Simples/apostila.html': page('Apostila três'),
      'SA4_Titulo/aula.md': '# Redes locais\n\nTexto do Markdown.\n',
      'SA4_Titulo/material-web.html': page('Redes locais'),
    }
    suffixes.forEach((suffix, index) => {
      files[`SA${5 + index}_Sufixo/aula.md`] = `# Aula ${index}\n\nTexto.\n`
      files[`SA${5 + index}_Sufixo/aula${suffix}.html`] = page(`Outro título ${index}`)
    })
    const { units, content, library, left } = await planFolder(files)
    const [first] = units('SA1_Exemplo')
    expect(units('SA1_Exemplo')).toHaveLength(1)
    expect(first.files[0]).toMatchObject({ type: 'pagina-web', entrada: 'apostila_autocontido.html' })
    expect(content(first)).toContain('Texto do Markdown.')
    expect(library('SA1_Exemplo/apostila.pdf')).toMatchObject({ escondido: false, modulo: 'TST_SA1' })
    expect(units('SA2_Dois')[0].files[0]).toMatchObject({ type: 'pagina-web', entrada: 'apostila.html' })
    expect(units('SA3_Simples')).toHaveLength(1)
    expect(units('SA3_Simples')[0].files).toEqual([])
    expect(left('SA3_Simples/apostila.html')).toBe(true)
    expect(units('SA4_Titulo')).toHaveLength(1)
    expect(left('SA4_Titulo/material-web.html')).toBe(true)
    suffixes.forEach((suffix, index) => {
      expect(units(`SA${5 + index}_Sufixo`), suffix).toHaveLength(1)
      expect(left(`SA${5 + index}_Sufixo/aula${suffix}.html`), suffix).toBe(true)
    })
  })

  it('seção 17, regras 5 e 8: anexos, vídeo e o que fica de fora pelo nome', async () => {
    const rules = section('### Regras da pasta')
    const attachments = lineOf(rules, '5. **Anexos**')
    expect(codeSpans(attachments)).toEqual(expect.arrayContaining(['.mp4', '.webm', '.py', '.mp3']))
    const out = lineOf(rules, '8. **Fica de fora**')
    const names = codeSpans(out).filter((span) => /^[^./]+$/.test(span))
    expect(names).toEqual(['README', 'LEIAME', 'LEIA-ME', 'CHANGELOG', 'checklist', 'LICENSE', 'licença'])
    const exactOnly = codeSpans(out).find((span) => /^Checklist_/.test(span))
    const visible = codeSpans(out).filter((span) => /^[A-Z]+\.(txt|pdf)$/.test(span))
    expect(visible).toEqual(['LEIAME.txt', 'README.pdf'])
    const files = {
      'SA1_Anexos/apostila.md': '# Apostila\n\nTexto.\n',
      'SA1_Anexos/anexos/aula.mp4': MP4,
      'SA1_Anexos/anexos/aula.webm': WEBM,
      'SA1_Anexos/anexos/programa.py': 'print("oi")\n',
      'SA1_Anexos/anexos/som.mp3': enc('ID3 som'),
      [`SA1_Anexos/${exactOnly}`]: '# Lista de conferência\n\n- [ ] Item.\n',
      'SA1_Anexos/LEIAME.txt': 'Leia antes.\n',
      'SA1_Anexos/README.pdf': PDF,
    }
    names.forEach((name) => { files[`SA1_Anexos/${name}.md`] = `# ${name}\n\nTexto.\n`; files[`SA1_Anexos/${name}.html`] = page(name) })
    const { units, library, left } = await planFolder(files)
    expect(library('SA1_Anexos/anexos/aula.mp4')).toMatchObject({ escondido: false, compactado: false })
    expect(library('SA1_Anexos/anexos/aula.webm')).toMatchObject({ escondido: false, compactado: false })
    expect(library('SA1_Anexos/anexos/programa.py')).toMatchObject({ escondido: false, compactado: true })
    expect(library('SA1_Anexos/anexos/som.mp3')).toMatchObject({ escondido: false, compactado: true })
    for (const name of names) {
      expect(left(`SA1_Anexos/${name}.md`), name).toBe(true)
      expect(left(`SA1_Anexos/${name}.html`), name).toBe(true)
    }
    expect(units('SA1_Anexos').map((unit) => unit.name)).toEqual(['Apostila', 'Lista de conferência'])
    for (const name of visible) expect(library(`SA1_Anexos/${name}`), name).toMatchObject({ escondido: false, modulo: 'TST_SA1' })
  })

  it('seção 17, regras 5 e 12: o .md em anexos/ vai para baixar e o arquivo solto na raiz vai escondido para a Biblioteca do curso', async () => {
    const rules = section('### Regras da pasta')
    expect(lineOf(rules, '5. **Anexos**')).toContain('Um `.md` dentro de `anexos/` também vai para a Biblioteca como arquivo para baixar e **não vira apostila**')
    const loose = lineOf(rules, '12. **Arquivo solto na raiz**')
    expect(codeSpans(loose)).toEqual(expect.arrayContaining(['index.md', 'cronograma.pdf', 'plano.md', 'anexos/']))
    expect(loose).toContain('vai para a Biblioteca **do curso**, **escondido dos alunos**')
    expect(section('## 16. Como o material entra no IClass')).toContain('o arquivo solto na raiz da pasta vai escondido dos alunos: seção 17, regra 12')
    const courseLibrary = (folder, path, escondido) => {
      expect(folder.library(path), path).toMatchObject({ escondido })
      expect(folder.library(path).modulo || '', path).toBe('')
    }
    const folder = await planFolder({
      'index.md': '# Índice\n\nAs pastas da unidade.\n',
      'cronograma.pdf': PDF,
      'plano.md': '# Plano de aulas\n\nTexto.\n',
      'anexos/regulamento.pdf': PDF,
      'anexos/guia.md': '# Guia do curso\n\nTexto.\n',
      'SA1_Um/apostila.md': '# Apostila um\n\nTexto.\n',
      'SA1_Um/anexos/resumo.md': '# Resumo\n\nTexto.\n',
    })
    // Solto na raiz: Biblioteca do curso, escondido dos alunos; o .md solto não vira apostila.
    courseLibrary(folder, 'cronograma.pdf', true)
    courseLibrary(folder, 'plano.md', true)
    expect(folder.library('index.md')).toBeUndefined()
    // Numa pasta anexos/ na raiz: Biblioteca do curso, visível.
    courseLibrary(folder, 'anexos/regulamento.pdf', false)
    courseLibrary(folder, 'anexos/guia.md', false)
    // O .md em anexos/ do módulo vai para baixar, visível, sem virar unidade, com aviso.
    expect(folder.library('SA1_Um/anexos/resumo.md')).toMatchObject({ escondido: false, modulo: 'TST_SA1' })
    expect(folder.plan.manifest.curso.structure.flatMap((module) => module.units.map((unit) => unit.name))).toEqual(['Apostila um'])
    expect(folder.warnings('markdown_como_anexo').map((item) => item.caminho).sort()).toEqual(['anexos/guia.md', 'SA1_Um/anexos/resumo.md'].sort())
    // Sem nenhuma pasta de módulo: as apostilas soltas viram um módulo só, e o arquivo solto
    // vai visível para a Biblioteca dele.
    const flat = await planFolder({ 'apostila.md': '# Apostila solta\n\nTexto.\n', 'outra.md': '# Outra apostila\n\nTexto.\n', 'cronograma.pdf': PDF })
    expect(flat.plan.manifest.curso.structure).toHaveLength(1)
    const [module] = flat.plan.manifest.curso.structure
    expect(module.units.map((unit) => unit.name)).toEqual(['Apostila solta', 'Outra apostila'])
    expect(flat.library('cronograma.pdf')).toMatchObject({ escondido: false, modulo: module.id })
  })

  it('seção 17, regra 11: o tamanho máximo do manual é o da importação, e o que passa fica de fora com aviso', async () => {
    const MB = 1024 * 1024
    const rule = lineOf(section('### Regras da pasta'), '11. **Tamanho**')
    expect(rule).toContain(`no máximo ${COURSE_PACKAGE_LIMITS.maxBytes / MB} MB e ${COURSE_PACKAGE_LIMITS.maxEntries.toLocaleString('pt-BR')} arquivos`)
    expect(rule).toContain(`cada arquivo no máximo ${COURSE_PACKAGE_LIMITS.maxEntryBytes / MB} MB`)
    // Com limites pequenos: o anexo grande e a página web grande ficam de fora, com aviso, e a
    // unidade da página fica só com o texto.
    const big = enc(`%PDF-1.4\n${'x'.repeat(6000)}`)
    const bigPage = page('Página pesada', '', `<style>${'p { color: #333 }\n'.repeat(400)}</style>`)
    const one = await planFolder({ 'SA1_Grande/apostila.md': '# Apostila\n\nTexto.\n', 'SA1_Grande/anexos/grande.pdf': big, 'SA2_Pagina/apostila.html': bigPage }, { limits: { maxEntryBytes: 4000 } })
    expect(one.left('SA1_Grande/anexos/grande.pdf')).toBe(true)
    expect(one.warnings('grande_demais')).toHaveLength(1)
    expect(one.units('SA2_Pagina')[0].files).toEqual([])
    expect(one.content(one.units('SA2_Pagina')[0])).toContain('Texto da apostila para o aluno ler')
    expect(one.warnings('pagina_web_grande')).toHaveLength(1)
    const total = await planFolder({ 'SA1_Grande/apostila.md': '# Apostila\n\nTexto.\n', 'SA1_Grande/anexos/grande.pdf': big }, { limits: { maxBytes: MB + 3000 } })
    expect(total.left('SA1_Grande/anexos/grande.pdf')).toBe(true)
    expect(total.warnings('limite_pacote')).toHaveLength(1)
  })

  it('seção 16: diz que a tela de importação da pasta ainda não está no painel enquanto nenhuma tela usa o planejador', () => {
    const SRC = nodePath.join(REPO, 'web', 'src')
    const IMPORTACAO = nodePath.join(SRC, 'features', 'admin', 'importacao')
    const screens = []
    const walk = (dir) => {
      for (const entry of nodeFs.readdirSync(dir, { withFileTypes: true })) {
        const full = nodePath.join(dir, entry.name)
        if (entry.isDirectory()) { if (full !== IMPORTACAO) walk(full); continue }
        if (!/\.(jsx?|mjs)$/.test(entry.name) || /\.test\.(jsx?|mjs)$/.test(entry.name)) continue
        if (/ucPackagePlan/.test(nodeFs.readFileSync(full, 'utf8'))) screens.push(nodePath.relative(REPO, full))
      }
    }
    walk(SRC)
    const note = 'a tela que importa a pasta da unidade ainda está sendo feita'
    // Quando a tela chegar (A5), este teste reprova até o aviso sair do manual.
    expect(section('## 16. Como o material entra no IClass').includes(note), `telas que usam o planejador: ${screens.join(', ') || 'nenhuma'}`).toBe(screens.length === 0)
  })
})
