// Importação de material de fora, parte 2 (fase 4, AG9a / G3-L1b): os casos das rodadas
// de ajuste da revisão do plano do pacote de unidade (ucPackagePlan.js). Os casos básicos
// (pasta de exemplo, conversor injetado, tolerância com os nomes, perfis) ficam em
// ucPackagePlan.test.js; este arquivo existe para nenhum dos dois passar de 800 linhas.
// [UC-PACOTE-005] a pasta de uma unidade vira um iclass-curso v1, com nomes fora do padrão
//   virando aviso (nunca recusa).
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeText, foldName, parseFicha, planUnitPackage, reportToText, sourceFromMap, validateProfile } from './ucPackagePlan'
import { openZip } from './zipReader'
import { sha256Hex } from './sha256'
import unidadeCurricular from './perfis/unidadeCurricular'
import { normalizeSearch } from '../../../lib/textSearch'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const FIXTURE = nodePath.resolve(here, '../../../../..', 'test', 'fixtures', 'l4u', 'uc-exemplo')

const enc = (value) => new TextEncoder().encode(value)
const dec = (bytes) => new TextDecoder().decode(bytes)

// A pasta de exemplo como { 'uc-exemplo/caminho': bytes } (CRLF de um checkout do Windows
// volta para LF; veja fixtureMap em ucPackagePlan.test.js).
function fixtureMap() {
  const map = {}
  ;(function walk(dir) {
    for (const name of nodeFs.readdirSync(dir).sort()) {
      const full = nodePath.join(dir, name)
      if (nodeFs.statSync(full).isDirectory()) { walk(full); continue }
      let data = nodeFs.readFileSync(full)
      if (!data.subarray(0, 8000).includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
      map[`uc-exemplo/${nodePath.relative(FIXTURE, full).split(nodePath.sep).join('/')}`] = new Uint8Array(data)
    }
  })(FIXTURE)
  return map
}

const planFixture = (options = {}, map = fixtureMap()) => planUnitPackage(sourceFromMap(map, { name: 'uc-exemplo.zip' }), { now: 0, ...options })
const fileText = (plan, caminho) => dec(plan.files.find((file) => file.caminho === caminho).data)
const codes = (plan) => plan.report.avisos.map((item) => item.codigo)
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

// Ajuste 2 da revisão: títulos com '_' e '*' dentro das palavras, títulos de HTML com
// entidades, manifesto citando o mesmo arquivo duas vezes e a normalização só do textSearch.
describe('[UC-PACOTE-005] títulos, entidades do HTML e manifesto (ajuste 2)', () => {
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Redes de Computadores |\n| Sigla | RDX |\n'
  const titleOf = async (markdown) => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_RDX.md': enc(ficha), 'U/SA1/apostila.md': enc(markdown) }), { now: 0 })
    return plan.manifest.curso.structure[0].units[0].name
  }

  it('o nome da unidade guarda o _ e o * de dentro das palavras e tira só a ênfase em volta', async () => {
    expect(await titleOf('# O método __init__ e snake_case em Python\n')).toBe('O método __init__ e snake_case em Python')
    expect(await titleOf('# 2 * 3 = 6\n')).toBe('2 * 3 = 6')
    expect(await titleOf('# x**2 e 2*3*4\n')).toBe('x**2 e 2*3*4')
    expect(await titleOf("# __name__ == '__main__'\n")).toBe("__name__ == '__main__'")
    expect(await titleOf('# **Negrito**, *itálico* e _ênfase_ em ***tudo***\n')).toBe('Negrito, itálico e ênfase em tudo')
    expect(await titleOf('# Use `a_b * c` e \\*literal\\*\n')).toBe('Use a_b * c e *literal*')
    expect(await titleOf('# Fun&ccedil;&otilde;es &amp; a&#231;&#245;es\n')).toBe('Funções & ações')
  })

  it('os campos da ficha também guardam o _ de dentro das palavras', () => {
    const { fields } = parseFicha('# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Programação com **snake_case** |\n', { fichaFields: { nome: new Set(['unidade curricular']) }, capacityTypes: [], objectiveSections: new Set() })
    expect(fields.nome).toBe('Programação com snake_case')
  })

  it('HTML com o título em entidades (&ccedil; e &#231;) é versão do Markdown: uma unidade só, sem aviso falso', async () => {
    const files = {
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila.md': enc('# Funções e ações\n'),
      'U/SA1/SA1_completa.html': enc('<html><body><h1>Fun&ccedil;&otilde;es e a&#231;&#245;es</h1></body></html>'),
      'U/SA2/apostila.md': enc('# Células\n'),
      'U/SA2/celulas_v2.html': enc('<h1>C&#xE9;lulas</h1>'),
    }
    const calls = []
    const withConverter = await planUnitPackage(sourceFromMap(files), {
      now: 0,
      convertHtml: async ({ caminho }) => { calls.push(caminho); return { markdown: '# Outra\n' } },
    })
    expect(calls).toEqual([])
    expect(withConverter.manifest.curso.structure.map((module) => module.units.map((unit) => unit.name))).toEqual([['Funções e ações'], ['Células']])
    const withoutConverter = await planUnitPackage(sourceFromMap(files), { now: 0 })
    expect(codes(withoutConverter)).not.toContain('html_sem_conversor')
    expect(withoutConverter.report.avisos.filter((item) => item.codigo === 'html_ignorado').map((item) => item.caminho)).toEqual(['SA1/SA1_completa.html', 'SA2/celulas_v2.html'])
  })

  it('o nome na Biblioteca de uma página HTML vem com os acentos, não com as entidades', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/celula.html': enc('<title>C&#233;lula &amp; n&uacute;cleo</title>'),
    }), { now: 0 })
    const item = plan.manifest.biblioteca.find((entry) => entry.originalName === 'celula.html.zip')
    expect(item).toMatchObject({ moduleId: 'RDX_SA1', hidden: true, name: 'Célula & núcleo (HTML)' })
  })

  it('manifesto que cita o mesmo arquivo duas vezes (com e sem a pasta na frente) conta o arquivo uma vez', async () => {
    const apostila = enc('# Cabos\n')
    const hash = await sha256Hex(apostila)
    const plan = await planUnitPackage(sourceFromMap({
      'Pacote/RDX/FICHA_UC_RDX.md': enc(ficha),
      'Pacote/RDX/SA1_Cabos/apostila.md': apostila,
      'Pacote/RDX/SHA256SUMS': enc(`${hash}  RDX/SA1_Cabos/apostila.md\n${hash}  Pacote/RDX/SA1_Cabos/apostila.md\n${hash}  SA1_Cabos/apostila.md\n`),
    }), { now: 0 })
    expect(plan.report.manifesto).toMatchObject({ reconhecido: true, iguais: 1, diferentes: [], faltando: [] })
  })

  it('foldName usa a normalização do textSearch e só junta os separadores', () => {
    expect(foldName('  Situação_de-Aprendizagem.1  ')).toBe(normalizeSearch('situacao de aprendizagem 1'))
    expect(foldName('_professor')).toBe('professor')
    const code = nodeFs.readFileSync(nodePath.join(here, 'materialText.js'), 'utf8')
    // Nenhuma normalização própria (NFD + tirar os sinais): a do textSearch vale para tudo.
    expect(code).not.toMatch(/normalize\('NFD'\)/)
  })
})

// Rodada de ajuste da revisão (ajuste 3): pasta escolhida com nome de papel, ficha certa
// entre vários arquivos 'FICHA...', estilo e programa comuns das páginas HTML na raiz,
// acentos trocados misturados com seta, emoji ou acento certo, códigos de capacidade com
// letras no meio, link com programa em HTML dentro do Markdown e o material escondido
// dos alunos listado no relatório.
describe('[UC-PACOTE-005] pasta com nome de papel, ficha certa e acentos trocados (ajuste 3)', () => {
  const ficha = (sigla, nome = 'Redes Locais') => `# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | ${nome} |\n| Sigla | ${sigla} |\n| Carga Horária | 80 h |\n\n## Objetivo\n\nMontar redes.\n`
  const broken = (value) => new TextDecoder('windows-1252').decode(enc(value))

  it.each(['Materiais', 'Arquivos', 'PDF', 'Planilhas', 'Imagens', 'Docente', '_professor'])('pasta escolhida chamada "%s" com a ficha e as SAs dentro: entra, sem recusa', async (pasta) => {
    const plan = await planUnitPackage(sourceFromMap({
      [`${pasta}/FICHA_UC_RED.md`]: enc(ficha('RED')),
      [`${pasta}/SA1/apostila.md`]: enc('# Cabos\n'),
      [`${pasta}/SA2/apostila.md`]: enc('# Switch\n'),
    }), { now: 0 })
    expect(plan.report.origem.pastaRaiz).toBe(pasta)
    expect(plan.manifest.curso).toMatchObject({ codigo: 'RED', name: 'Redes Locais' })
    expect(plan.manifest.curso.structure.map((module) => module.id)).toEqual(['RED_SA1', 'RED_SA2'])
    expect(plan.manifest.biblioteca).toEqual([])
  })

  it('pasta da unidade dentro de uma pasta com nome de papel ("Arquivos/RED") e só com SAs ("Materiais/SA1")', async () => {
    const nested = await planUnitPackage(sourceFromMap({
      'Arquivos/RED/FICHA_UC_RED.md': enc(ficha('RED')),
      'Arquivos/RED/SA1/apostila.md': enc('# Cabos\n'),
      'Arquivos/RED/SA1/imagens/a.png': PNG,
    }), { now: 0 })
    expect(nested.report.origem.pastaRaiz).toBe('Arquivos/RED')
    expect(nested.manifest.curso.codigo).toBe('RED')
    const onlyModules = await planUnitPackage(sourceFromMap({ 'Materiais/SA1/apostila.md': enc('# Cabos\n'), 'Materiais/SA1/anexos/l.pdf': enc('%PDF-1.4\n') }), { now: 0 })
    expect(onlyModules.report.origem.pastaRaiz).toBe('Materiais')
    expect(onlyModules.manifest.curso.structure.map((module) => module.name)).toEqual(['SA1 · Cabos'])
    // Sem ficha e sem SA, a pasta de imagens continua sendo parte da unidade (como antes).
    const images = await planUnitPackage(sourceFromMap({ 'U/aula.md': enc('# Aula\n\n![x](imagens/x.png)\n'), 'U/imagens/x.png': PNG }), { now: 0 })
    expect(images.report.origem.pastaRaiz).toBe('U')
    expect(images.files.some((file) => file.caminho.endsWith('/imagens/x.png'))).toBe(true)
  })

  it('FICHA_UC_<SIGLA> ganha de outros arquivos que começam por "FICHA"; os outros seguem como arquivo solto', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_AVALIACAO.md': enc('# Ficha de avaliação\n\n- Critério 1\n'),
      'U/Ficha_de_exercicios.md': enc('# Exercícios\n'),
      'U/Ficha de leitura.md': enc('# Leitura\n'),
      'U/FICHA_UC_REDL.md': enc(ficha('REDL')),
      'U/SA1/apostila.md': enc('# Cabos\n'),
    }), { now: 0 })
    expect(plan.manifest.curso).toMatchObject({ codigo: 'REDL', name: 'Redes Locais', description: 'Montar redes.' })
    expect(plan.manifest.curso.disciplinas[0].cargaHoraria).toBe(80)
    expect(plan.report.unidade.ficha).toBe('FICHA_UC_REDL.md')
    expect(plan.report.avisos.find((item) => item.codigo === 'ficha_repetida')).toMatchObject({ nivel: 'info' })
    const loose = plan.manifest.biblioteca.filter((item) => item.moduleId === '').map((item) => [item.originalName, item.hidden])
    expect(loose).toEqual(expect.arrayContaining([['FICHA_AVALIACAO.md', true], ['Ficha_de_exercicios.md', true], ['Ficha de leitura.md', true]]))
  })

  it('arquivo "FICHA..." genérico e sem nenhum campo não é a ficha; "FICHA_UC_<SIGLA>" sem campos vale com aviso', async () => {
    const generic = await planUnitPackage(sourceFromMap({ 'Redes/Ficha_de_exercicios.md': enc('# Exercícios\n\n1. Conte os cabos.\n'), 'Redes/SA1/apostila.md': enc('# Cabos\n') }), { now: 0 })
    expect(generic.manifest.curso.codigo).toBe('REDES')
    expect(generic.manifest.curso.name).toBe('Redes')
    expect(codes(generic)).toEqual(expect.arrayContaining(['sem_ficha', 'ficha_repetida']))
    expect(generic.report.avisos.find((item) => item.codigo === 'ficha_repetida')).toMatchObject({ nivel: 'aviso' })
    // 'FICHA' sozinho, com campos: continua valendo (perfil com um prefixo genérico).
    const withFields = await planUnitPackage(sourceFromMap({ 'U/FICHA_RED.md': enc(ficha('RED')), 'U/SA1/apostila.md': enc('# Cabos\n') }), { now: 0 })
    expect(withFields.manifest.curso.codigo).toBe('RED')
    const empty = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_XYZ.md': enc('# Sem tabela\n\nTexto livre.\n'), 'U/SA1/apostila.md': enc('# Cabos\n') }), { now: 0 })
    expect(empty.manifest.curso.codigo).toBe('XYZ')
    expect(empty.report.avisos.find((item) => item.codigo === 'ficha_sem_campos')).toMatchObject({ nivel: 'aviso', caminho: 'FICHA_UC_XYZ.md' })
  })

  it('estilo e programa comuns das páginas HTML numa pasta da raiz não vão para a Biblioteca dos alunos', async () => {
    const map = {
      'RED/FICHA_UC_RED.md': enc(ficha('RED')),
      'RED/index.html': enc('<link rel="stylesheet" href="assets/estilo.css"><script src="assets/app.js"></script><title>Redes</title>'),
      'RED/assets/estilo.css': enc('body{}'),
      'RED/assets/app.js': enc('1'),
      'RED/assets/so-do-indice.css': enc('h1{}'),
      'RED/SA1/apostila.html': enc('<title>Cabos</title><link rel="stylesheet" href="../assets/estilo.css"><script src="../assets/app.js"></script><h1>Cabos</h1>'),
      'RED/SA2/apostila.md': enc('# Switch\n'),
    }
    const withoutConverter = await planUnitPackage(sourceFromMap(map), { now: 0 })
    const course = withoutConverter.manifest.biblioteca.filter((item) => item.moduleId === '')
    expect(course).toEqual([])
    expect(withoutConverter.manifest.biblioteca.filter((item) => !item.hidden)).toEqual([])
    expect(withoutConverter.report.foraDoPacote.map((item) => item.caminho)).toContain('assets/so-do-indice.css')
    expect(withoutConverter.report.avisos.find((item) => item.codigo === 'pasta_sem_apostila').mensagem).toContain('nenhum arquivo dela foi sozinho para a Biblioteca')
    // A apostila HTML guardada leva o estilo e o programa dela dentro do ZIP.
    const zipItem = withoutConverter.manifest.biblioteca.find((item) => item.moduleId === 'RED_SA1')
    const zipFile = withoutConverter.files.find((file) => file.caminho === `midia/uploads/${zipItem.filename}`)
    const inside = (await openZip(zipFile.data)).files.map((entry) => entry.path)
    expect(inside).toEqual(expect.arrayContaining(['SA1/apostila.html', 'assets/estilo.css', 'assets/app.js']))
    const converted = await planUnitPackage(sourceFromMap(map), { now: 0, convertHtml: () => ({ markdown: '# Cabos\n' }) })
    expect(converted.manifest.biblioteca).toEqual([])
    expect(converted.report.foraDoPacote.map((item) => item.caminho)).toEqual(expect.arrayContaining(['assets/estilo.css', 'assets/app.js']))
  })

  it('decodeText: texto trocado com seta, emoji, acento certo ou trocado duas vezes volta certo', () => {
    const cases = [
      [`${broken('Funções e ações')} → fim`, 'Funções e ações → fim'],
      [`${broken('Funções')} 💡`, 'Funções 💡'],
      [`${broken('Funções')} e ç certo`, 'Funções e ç certo'],
      [broken(broken('ação dupla')), 'ação dupla'],
      [broken('seta → emoji 💡 travessão — CONSTRUÇÃO ÍNDICE'), 'seta → emoji 💡 travessão — CONSTRUÇÃO ÍNDICE'],
    ]
    cases.forEach(([input, expected]) => expect(decodeText(enc(input))).toEqual({ text: expected, encoding: 'utf-8', repaired: true }))
    // Texto certo com 'É' seguido de aspas e reticências seguidas de aspas fica como está.
    expect(decodeText(enc(`JOSÉ” e não…” ${broken('ação')}`)).text).toBe('JOSÉ” e não…” ação')
    expect(decodeText(enc('não… “citação” café”.'))).toEqual({ text: 'não… “citação” café”.', encoding: 'utf-8', repaired: false })
  })

  it('apostila com acentos trocados e seta: título corrigido e aviso; o que não volta vira aviso de conferir', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RED.md': enc(ficha('RED')),
      'U/SA1/apostila.md': enc(`# ${broken('Funções e ações')} → 💡\n`),
    }), { now: 0 })
    expect(plan.manifest.curso.structure[0].units[0].name).toBe('Funções e ações → 💡')
    expect(plan.report.avisos.find((item) => item.codigo === 'codificacao_trocada')).toMatchObject({ caminho: 'SA1/apostila.md' })
    // 'ð' e três sinais que não formam um caractere: fica como está, com o aviso de conferir.
    const bad = decodeText(enc('texto ð\u0080\u0080\u0080 fim'))
    expect(bad).toMatchObject({ repaired: false, suspect: true })
    const suspect = await planUnitPackage(sourceFromMap({ 'U/SA1/apostila.md': enc('# Título ð\u0080\u0080\u0080\n') }), { now: 0 })
    expect(codes(suspect)).toContain('codificacao_duvidosa')
  })

  it('código de capacidade com letras no meio (EF09MA01) num perfil com o código EF; "K8s" não é conhecimento', () => {
    const prepared = validateProfile({ ...unidadeCurricular, capacidades: [{ codigo: 'EF', tipo: 'habilidade', rotulo: 'Habilidades' }, { codigo: 'K', tipo: 'conhecimento', rotulo: 'Conhecimentos' }] })
    const parsed = parseFicha('# Ficha\n\n- EF09MA01 Reconhecer números reais\n| EF09MA02 | Resolver equações |\n- K8s no laboratório\n- K2 Funções\n', prepared)
    expect(parsed.capacidades.map((item) => [item.codigo, item.tipo, item.descricao])).toEqual([
      ['EF09MA01', 'habilidade', 'Reconhecer números reais'],
      ['EF09MA02', 'habilidade', 'Resolver equações'],
      ['K2', 'conhecimento', 'Funções'],
    ])
  })

  it('link com programa em HTML dentro do Markdown perde o endereço (o aviso diz a verdade)', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/SA1/apostila.md': enc('# A\n\n<a href="javascript:alert(1)">clique</a> e [outro](javascript:void(0))\n') }), { now: 0 })
    const md = fileText(plan, plan.files.find((file) => file.caminho.startsWith('conteudo/')).caminho)
    expect(md).toBe('# A\n\n<a>clique</a> e outro\n')
    expect(codes(plan)).toContain('link_inseguro')
  })

  it('o material escondido dos alunos fica listado no relatório ("Só para a equipe"), sem prometer que aparece na Biblioteca', async () => {
    const plan = await planFixture()
    const hidden = plan.manifest.biblioteca.filter((item) => item.hidden)
    expect(hidden.length).toBeGreaterThan(0)
    expect(plan.report.avisos.find((item) => item.codigo === 'escondidos_guardados')).toMatchObject({ nivel: 'aviso' })
    const text = reportToText(plan.report)
    expect(text).toContain('Só para a equipe (guardado no curso, escondido dos alunos)')
    hidden.forEach((item) => expect(text).toContain(`  - ${item.name} (`))
    expect(plan.report.avisos.find((item) => item.codigo === 'html_sem_conversor').mensagem).not.toContain('Biblioteca do módulo')
    // Sem nada escondido, nem o aviso nem a seção.
    const plain = await planUnitPackage(sourceFromMap({ 'U/SA1/apostila.md': enc('# A\n'), 'U/SA1/anexos/l.pdf': enc('%PDF-1.4\n') }), { now: 0 })
    expect(codes(plain)).not.toContain('escondidos_guardados')
    expect(reportToText(plain.report)).not.toContain('Só para a equipe')
  })
})

// Ajuste 4 da revisão: com a ficha na pasta da unidade, as pastas de módulo podem vir
// dentro de uma pasta que só as agrupa ('U/SAs/SA1'); antes, todas viravam um módulo só.
describe('[UC-PACOTE-005] pastas de módulo dentro de uma pasta só, com a ficha em cima (ajuste 4)', () => {
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Zoologia |\n| Sigla | ZOO |\n'
  const modules = (plan) => plan.manifest.curso.structure.map((module) => [module.id, module.name, module.units.map((unit) => unit.name)])

  it('ficha na raiz e "SAs/SA1", "SAs/SA2": cada pasta de módulo vira um módulo, com a ficha lida', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ZOO.md': enc(ficha),
      'U/SAs/SA1 Aves/a.md': enc('# Aves\n'),
      'U/SAs/SA1 Aves/anexos/l.pdf': enc('%PDF-1.4\n'),
      'U/SAs/sa-02/b.md': enc('# Peixes\n'),
    }), { now: 0 })
    expect(plan.report.origem.pastaRaiz).toBe('U')
    expect(plan.manifest.curso).toMatchObject({ codigo: 'ZOO', name: 'Zoologia' })
    expect(modules(plan)).toEqual([['ZOO_SA1', 'SA1 · Aves', ['Aves']], ['ZOO_SA2', 'SA2 · Peixes', ['Peixes']]])
    expect(plan.manifest.biblioteca.map((item) => [item.moduleId, item.originalName])).toEqual([['ZOO_SA1', 'l.pdf']])
    expect(codes(plan)).not.toContain('pasta_fora_do_padrao')
    expect(plan.report.avisos.find((item) => item.codigo === 'pasta_agrupadora')).toMatchObject({ nivel: 'info', caminho: 'SAs' })
  })

  it('o que sobra na pasta agrupadora segue a regra de sempre (apostila solta vira módulo com aviso; anexo vai para a Biblioteca)', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ZOO.md': enc(ficha),
      'U/Conteudo/SA1/a.md': enc('# Aves\n'),
      'U/Conteudo/extra.md': enc('# Extra\n'),
      'U/Outros/SA2/b.md': enc('# Peixes\n'),
      'U/Outros/tabela.pdf': enc('%PDF-1.4\n'),
    }), { now: 0 })
    expect(modules(plan)).toEqual([
      ['ZOO_SA1', 'SA1 · Aves', ['Aves']], ['ZOO_SA2', 'SA2 · Peixes', ['Peixes']], ['ZOO_M3', 'Conteudo', ['Extra']],
    ])
    expect(plan.report.avisos.filter((item) => item.codigo === 'pasta_fora_do_padrao').map((item) => item.caminho)).toEqual(['Conteudo'])
    expect(plan.manifest.biblioteca.map((item) => [item.moduleId, item.originalName])).toEqual([['', 'tabela.pdf']])
  })

  it('pasta de módulo com subpasta de nome parecido ("SA1/SA1-extra") não é pasta agrupadora', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ZOO.md': enc(ficha),
      'U/SA1/a.md': enc('# Aves\n'),
      'U/SA1/SA1-extra/b.md': enc('# Mais aves\n'),
    }), { now: 0 })
    expect(modules(plan).map(([id]) => id)).toEqual(['ZOO_SA1'])
    expect(codes(plan)).not.toContain('pasta_agrupadora')
  })
})
