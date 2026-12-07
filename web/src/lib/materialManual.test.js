// O manual de quem prepara material (docs/MANUAL_NOVAS_UNIDADES_REVISADO.md; fase 4, A1;
// G3-S5, G3-S6 e G3-L1b do desenho, CRIT-10 e L4U) confere com o IClass. O manual vai para
// quem faz o material fora da escola (equipe de conteúdo, gerador de material, IA), que não
// lê o código: cada tabela e cada exemplo dele é lido aqui e passa pelo mesmo código do
// leitor do aluno e da importação. Uma regra que mudar no código (linguagem nova no realce,
// tipo de aviso, regra do cifrão, destino de um arquivo da pasta) reprova aqui até o manual
// ser acertado, e um exemplo do manual que deixar de funcionar também.
// [UC-CONTEUDO-007] linguagens dos blocos de código, comandos e exemplos de fórmula, cifrão
//   de dinheiro, avisos, a árvore e a ficha da pasta da unidade, e os links do manual.
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { AVISOS, markdownToHtml } from './contentMarkdown'
import { HIGHLIGHT_MAX_CHARS, LANGUAGES, languageFamily, languageLabel } from './codeHighlight'
import { MATH_MAX_CHARS, texToMathml } from './mathSubset'
import { planUnitPackage, sourceFromMap } from '../features/admin/importacao/ucPackagePlan'
import { sha256Hex } from '../features/admin/importacao/sha256'
import { openZip } from '../features/admin/importacao/zipReader'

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

describe('[UC-CONTEUDO-007] o manual de quem prepara material confere com o IClass', () => {
  it('aponta o guia do material web e o LEIAME da pasta de unidade; todo link relativo existe', () => {
    expect(MANUAL).toContain('](./GUIA_MATERIAL_WEB.md)')
    expect(MANUAL).toContain('](../test/fixtures/l4u/LEIAME.md)')
    // Links do texto (fora dos blocos e trechos de código, que mostram exemplos).
    const prose = MANUAL.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '').replace(/(`+)[^\n]*?\1(?!`)/g, '')
    const links = [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]).filter((href) => !/^(?:[a-z]+:|#)/i.test(href))
    expect(links.length).toBeGreaterThan(1)
    for (const href of links) {
      expect(nodeFs.existsSync(nodePath.resolve(DOCS, href.split('#')[0])), `link quebrado no manual: ${href}`).toBe(true)
    }
    // O manual antigo mandava rodar um gerador que não existe mais e chamava o IClass por
    // outro nome; o nome da primeira escola cliente só aparece como o perfil de importação.
    expect(MANUAL).not.toMatch(/generate_data|LMS 4\.0/)
    for (const line of MANUAL.split('\n').filter((item) => item.includes('SENAI'))) {
      expect(line, 'o SENAI só aparece como o perfil de importação').toMatch(/perfil/i)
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
    expect([...documented].sort()).toEqual(Object.keys(LANGUAGES).sort())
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
        expect([!!math, !!formula, root.querySelector('code')], markdown).toEqual([false, false, null])
        expect(root.textContent, markdown).toContain('$')
        // O texto entre aspas é o que o aluno lê ('\$' perde a barra).
        const quoted = /"([^"]+)"/.exec(result)
        if (quoted) expect(root.textContent.trim(), markdown).toBe(quoted[1])
      } else {
        throw new Error(`Resultado que o teste não conhece: "${result}"`)
      }
    }
    expect([...seen].sort()).toEqual(['código', 'destaque', 'fórmula', 'latex', 'texto'])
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
        expect(unitNames).not.toContain('Índice da unidade')
        expect(library(path), path).toBeUndefined()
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
  })
})
