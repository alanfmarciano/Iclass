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
      // Algo para os alunos: sem isso, a unidade só com a página que não virou unidade é recusada.
      'U/SA1/anexos/lista.pdf': enc('%PDF-1.4\n'),
      // Só em texto (AG9b): com a página web (padrão desde a AG9c) a página vira unidade.
    }), { now: 0, paginaWeb: false })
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
    // Só em texto (AG9b). A página web (padrão desde a AG9c) leva o mesmo estilo e programa
    // no ZIP dela: ver "[UC-MATERIAL-104]" em ucPackagePlan.test.js.
    const withoutConverter = await planUnitPackage(sourceFromMap(map), { now: 0, convertHtml: null, paginaWeb: false })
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
    const converted = await planUnitPackage(sourceFromMap(map), { now: 0, convertHtml: () => ({ markdown: '# Cabos\n' }), paginaWeb: false })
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
    const plan = await planFixture({ convertHtml: null, paginaWeb: false })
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

// Ajuste 5 da revisão: pasta agrupadora com nome de papel ('Materiais/SA1'), pasta fora do
// padrão só com anexos e unidade sem apostila nenhuma: nada disso recusa o pacote nem
// manda apostila para a Biblioteca como arquivo, em silêncio.
describe('[UC-PACOTE-005] nome de pasta nunca recusa nem esconde apostila (ajuste 5)', () => {
  const ficha = 'Sigla: Z\n'
  const modules = (plan) => plan.manifest.curso.structure.map((module) => [module.id, module.name, module.units.map((unit) => unit.name)])
  const library = (plan) => plan.manifest.biblioteca.map((item) => [item.moduleId, item.originalName, !!item.hidden])
  const plan = (map) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, typeof value === 'string' ? enc(value) : value]))), { now: 0 })

  it.each(['Materiais', 'Arquivos', 'Anexos', 'Imagens'])('ficha ao lado da pasta "%s" com SA1 e SA2 dentro: a pasta com nome de papel é agrupadora', async (pasta) => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, [`U/${pasta}/SA1/a.md`]: '# A\n', [`U/${pasta}/SA2/b.md`]: '# B\n', [`U/${pasta}/SA2/anexos/l.pdf`]: '%PDF-1.4\n' })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']], ['Z_SA2', 'SA2 · B', ['B']]])
    expect(library(result)).toEqual([['Z_SA2', 'l.pdf', false]])
    expect(result.report.avisos.find((item) => item.codigo === 'pasta_agrupadora')).toMatchObject({ nivel: 'info', caminho: pasta })
  })

  it('com outra SA na raiz, as SAs da pasta agrupadora continuam módulos (nenhum .md vai para a Biblioteca)', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n', 'U/Materiais/SA2/b.md': '# B\n', 'U/SA3/c.md': '# C\n', 'U/Materiais/geral.pdf': '%PDF-1.4\n' })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']], ['Z_SA2', 'SA2 · B', ['B']], ['Z_SA3', 'SA3 · C', ['C']]])
    expect(library(result)).toEqual([['', 'geral.pdf', false]])
  })

  it('a pasta de anexos por SA ao lado das SAs não vira módulo repetido; a do professor nunca é descida', async () => {
    const result = await plan({
      'U/FICHA_UC_Z.md': ficha,
      'U/SA1/apostila.md': '# A\n',
      'U/Anexos/SA1/lista.pdf': '%PDF-1.4\n',
      'U/_professor/SA1/apostila_prof.md': '# Prof\n',
    })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']]])
    expect(library(result)).toEqual([['', 'lista.pdf', false], ['', 'apostila_prof.md', true]])
    expect(codes(result)).not.toContain('modulo_repetido')
  })

  it('pasta fora do padrão só com PDF ("Encontro 1") entra como módulo quando a unidade não tem outro, como "SA1" só com PDF', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Encontro 1/aula.pdf': '%PDF-1.4\n', 'U/cronograma.pdf': '%PDF-1.4\n' })
    expect(modules(result)).toEqual([['Z_M1', 'Encontro 1', []]])
    expect(library(result)).toEqual([['Z_M1', 'aula.pdf', false], ['', 'cronograma.pdf', true]])
    expect(result.report.avisos.find((item) => item.codigo === 'pasta_fora_do_padrao')).toMatchObject({ nivel: 'aviso', caminho: 'Encontro 1' })
    expect(codes(result)).toContain('modulo_sem_apostila')
    // Com uma SA de verdade, a pasta fora do padrão sem apostila continua anexo do curso.
    const withModule = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/a.md': '# A\n', 'U/Encontro 1/aula.pdf': '%PDF-1.4\n' })
    expect(modules(withModule)).toEqual([['Z_SA1', 'SA1 · A', ['A']]])
    expect(library(withModule)).toEqual([['', 'aula.pdf', false]])
  })

  it('SAs só com PDF dentro de uma pasta com nome de papel: cada uma vira módulo', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.pdf': '%PDF-1.4\n', 'U/Materiais/SA2/b.pdf': '%PDF-1.4\n' })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1', []], ['Z_SA2', 'SA2', []]])
    expect(library(result)).toEqual([['Z_SA1', 'a.pdf', false], ['Z_SA2', 'b.pdf', false]])
  })

  it('sem apostila e sem pasta de módulo: tudo num módulo só (o professor continua escondido); sem arquivo nenhum, erro', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/anexos/x.pdf': '%PDF-1.4\n', 'U/_professor/p.md': '# P\n' })
    expect(modules(result)).toEqual([['Z_SA1', 'U', []]])
    expect(library(result)).toEqual([['Z_SA1', 'x.pdf', false], ['Z_SA1', 'p.md', true]])
    expect(result.report.avisos.find((item) => item.codigo === 'sem_apostila')).toMatchObject({ nivel: 'aviso' })
    await expect(plan({ 'U/FICHA_UC_Z.md': ficha, 'U/assets/estilo.css': 'a{}', 'U/README.md': '# Leia\n' })).rejects.toMatchObject({ code: 'no_units' })
  })

  it('Markdown numa pasta de anexos vai para a Biblioteca com aviso (não some em silêncio)', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/a.md': '# A\n', 'U/SA1/anexos/leitura.md': '# Leitura\n' })
    expect(library(result)).toEqual([['Z_SA1', 'leitura.md', false]])
    expect(result.report.avisos.find((item) => item.codigo === 'markdown_como_anexo')).toMatchObject({ nivel: 'aviso', caminho: 'SA1/anexos/leitura.md' })
  })

  it('relatório em texto: sem campo nenhum da ficha além da sigla, a seção da unidade não sai vazia', async () => {
    const text = reportToText((await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/a.md': '# A\n' })).report)
    expect(text).not.toMatch(/\nUnidade curricular\n\nO que entra/)
    expect(text).toMatch(/\n\nO que entra\n/)
    const full = reportToText((await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\nCarga horária: 40 h\n', 'U/SA1/a.md': '# A\n' })).report)
    expect(full).toMatch(/\nUnidade curricular\n {2}Carga horária: 40 h\n/)
  })
})

// Ajuste 6 (AG9b, pendências da revisão do AG9a): a SA irmã só com PDF numa pasta com nome
// de papel continua módulo; a única apostila numa pasta de anexos vira unidade; imagem sozinha
// não cria módulo vazio; e o relatório cita pelo nome o que foi para a Biblioteca do curso.
describe('[UC-PACOTE-005] pasta com nome de papel, apostila única e relatório (ajuste 6)', () => {
  const ficha = 'Sigla: Z\n'
  const PDF = '%PDF-1.4\n'
  const modules = (plan) => plan.manifest.curso.structure.map((module) => [module.id, module.name, module.units.map((unit) => unit.name)])
  const library = (plan) => plan.manifest.biblioteca.map((item) => [item.moduleId, item.originalName, !!item.hidden])
  const plan = (map) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, typeof value === 'string' ? enc(value) : value]))), { now: 0 })
  const aviso = (result, codigo) => result.report.avisos.find((item) => item.codigo === codigo)

  it('na pasta "Materiais" com uma SA com apostila, a SA irmã só com PDF também vira módulo (o PDF fica nela, não no curso)', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n', 'U/Materiais/SA2/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']], ['Z_SA2', 'SA2', []]])
    expect(library(result)).toEqual([['Z_SA2', 'aula.pdf', false]])
    // O aviso diz quais pastas entraram como módulo (e todas entraram mesmo).
    expect(aviso(result, 'pasta_agrupadora').mensagem).toContain('dentro da pasta "Materiais" que entraram como módulos: "SA1", "SA2".')
    expect(codes(result)).not.toContain('pasta_papel_sem_modulo')
    expect(aviso(result, 'modulo_sem_apostila').mensagem).toContain('o módulo entrou só com os arquivos para baixar (1 na Biblioteca dele).')
  })

  it('a SA irmã só com imagem não vira módulo vazio: sai um aviso que cita a pasta', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n', 'U/Materiais/SA2/foto.png': PNG })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']]])
    expect(aviso(result, 'pasta_papel_sem_modulo')).toMatchObject({ nivel: 'aviso', caminho: 'Materiais', mensagem: expect.stringContaining('dentro da pasta "Materiais" que não viraram módulo, por não terem apostila nem PDF, planilha ou documento para os alunos: "SA2".') })
    // A imagem foi mesmo para a Biblioteca do curso (a frase não diz que não há nada para os alunos).
    expect(library(result)).toEqual([['', 'foto.png', false]])
    expect(aviso(result, 'pasta_papel_sem_modulo').mensagem).toContain('O que há nelas foi para a Biblioteca do curso')
    expect(aviso(result, 'pasta_agrupadora').mensagem).toContain('que entraram como módulos: "SA1".')
    // Anexos por SA ao lado das SAs (nenhuma com apostila): anexo do curso, com aviso que cita a pasta.
    const anexos = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/apostila.md': '# A\n', 'U/Anexos/SA1/lista.pdf': PDF })
    expect(library(anexos)).toEqual([['', 'lista.pdf', false]])
    expect(aviso(anexos, 'pasta_papel_sem_modulo')).toMatchObject({ nivel: 'info', caminho: 'Anexos', mensagem: expect.stringContaining('por não terem apostila: "SA1"') })
  })

  it('a única apostila da unidade numa pasta de anexos ("U/Materiais/apostila.md") vira unidade, sem avisos que se contradizem', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/apostila.md': '# Cabos\n', 'U/Materiais/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_M1', 'Cabos', ['Cabos']]])
    expect(library(result)).toEqual([['Z_M1', 'aula.pdf', false]])
    expect(aviso(result, 'pasta_papel_com_apostila')).toMatchObject({ nivel: 'aviso', caminho: 'Materiais' })
    ;['sem_apostila', 'modulo_sem_apostila', 'markdown_como_anexo'].forEach((codigo) => expect(codes(result)).not.toContain(codigo))
    const two = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Arquivos/SA1.md': '# Um\n', 'U/Arquivos/SA2.md': '# Dois\n' })
    // Várias apostilas na pasta de anexos: o módulo leva o nome da unidade, como as apostilas
    // soltas na raiz (não o da primeira apostila pela ordem do nome).
    expect(modules(two)).toEqual([['Z_M1', 'U', ['Um', 'Dois']]])
    const loose = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/um.md': '# Um\n', 'U/dois.md': '# Dois\n' })
    expect(modules(loose)[0][1]).toBe('U')
    expect(library(two)).toEqual([])
  })

  it('a única apostila da unidade numa pasta de imagens ("U/imagens/apostila.md") também vira unidade, sem os três avisos repetidos', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/imagens/apostila.md': '# Cabos\n\n![Foto](foto.png)\n', 'U/imagens/foto.png': PNG })
    expect(modules(result)).toEqual([['Z_M1', 'Cabos', ['Cabos']]])
    expect(library(result)).toEqual([])
    expect(aviso(result, 'pasta_papel_com_apostila').mensagem).toContain('tem nome de pasta de imagens, mas tem a apostila da unidade')
    ;['sem_apostila', 'modulo_sem_apostila', 'markdown_como_anexo'].forEach((codigo) => expect(codes(result)).not.toContain(codigo))
    expect(result.files.some((file) => file.caminho.endsWith('/foto.png') && file.caminho.startsWith('midia/imagens/'))).toBe(true)
  })

  it('na segunda passada, a pasta "imagens/SA1" não cria módulo vazio e o aviso da pasta fora do padrão não se contradiz', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Encontro 1/aula.pdf': PDF, 'U/imagens/SA1/foto.png': PNG })
    expect(modules(result)).toEqual([['Z_M1', 'Encontro 1', []]])
    const mensagem = aviso(result, 'pasta_fora_do_padrao').mensagem
    // Um aviso só diz que a pasta não tem apostila (o do módulo, que também diz o que entrou).
    expect(mensagem).toContain('entrou como módulo, com o nome da pasta.')
    expect(result.report.avisos.filter((item) => item.mensagem.includes('não tem apostila'))).toEqual([expect.objectContaining({ codigo: 'modulo_sem_apostila', mensagem: expect.stringContaining('o módulo entrou só com os arquivos para baixar (1 na Biblioteca dele)') })])
    // A imagem da pasta de imagens ficou de fora, e o aviso da pasta diz isso.
    expect(aviso(result, 'pasta_papel_sem_modulo').mensagem).toContain('As imagens delas que nenhuma apostila cita ficaram de fora')
    expect(codes(result)).toContain('imagem_nao_citada')
    expect(mensagem).not.toContain('a unidade não tem outro módulo')
    // Duas pastas assim: as duas entram, e nenhuma diz que é a única.
    const both = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Encontro 1/aula.pdf': PDF, 'U/Encontro 2/aula.pdf': PDF })
    expect(modules(both).map(([, name]) => name)).toEqual(['Encontro 1', 'Encontro 2'])
    both.report.avisos.forEach((item) => expect(item.mensagem).not.toContain('não tem outro módulo'))
  })

  it('unidade só com imagens ou só com material do professor é recusada (nada para os alunos), como promete o LEIAME', async () => {
    await expect(plan({ 'U/FICHA_UC_Z.md': ficha, 'U/fotos/a.png': PNG })).rejects.toMatchObject({ code: 'no_units', message: expect.stringContaining('Nada para importar para os alunos') })
    await expect(plan({ 'U/FICHA_UC_Z.md': ficha, 'U/_professor/plano.md': '# Plano\n' })).rejects.toMatchObject({ code: 'no_units' })
    await expect(plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/imagens/a.png': PNG, 'U/SA1/_professor/p.md': '# P\n' })).rejects.toMatchObject({ code: 'no_units' })
    // Um PDF já basta (vai para os alunos).
    const ok = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/fotos/a.png': PNG, 'U/anexos/x.pdf': PDF })
    expect(library(ok)).toEqual([['Z_SA1', 'x.pdf', false]])
    expect(aviso(ok, 'sem_apostila').mensagem).toContain('não tem apostila para os alunos (.md ou .html fora das pastas de anexos, imagens e do professor)')
  })

  it('o relatório em texto cita pelo nome o que foi para a Biblioteca do curso (visível aos alunos)', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/a.md': '# A\n', 'U/Materiais/geral.pdf': PDF, 'U/Anexos/SA2/aula.pdf': PDF, 'U/cronograma.pdf': PDF })
    const text = reportToText(result.report)
    expect(text).toContain('  Na Biblioteca do curso, para os alunos (fora dos módulos):\n    - Geral (Materiais/geral.pdf)\n    - Aula (Anexos/SA2/aula.pdf)\n')
    // O escondido continua só em "Só para a equipe".
    expect(text).toContain('Só para a equipe')
    const section = text.split('fora dos módulos):\n')[1].split('\n').filter((line) => line.startsWith('    - '))
    expect(section).toEqual(['    - Geral (Materiais/geral.pdf)', '    - Aula (Anexos/SA2/aula.pdf)'])
    expect(text).toContain('  - Cronograma (cronograma.pdf)')
  })
})

// A5p (pendências do AG9a que sobraram depois do ajuste 6): a única apostila da unidade
// numa pasta de anexos ou de imagens nunca vai como arquivo para baixar, também ao lado de
// uma SA só com PDF e dentro da pasta de anexos de uma SA; e os avisos dizem a verdade.
describe('[UC-PACOTE-010] a única apostila nunca vai como arquivo para baixar e os avisos dizem a verdade (A5p; AG9a)', () => {
  const ficha = 'Sigla: Z\n'
  const PDF = '%PDF-1.4\n'
  const modules = (plan) => plan.manifest.curso.structure.map((module) => [module.id, module.name, module.units.map((unit) => unit.name)])
  const library = (plan) => plan.manifest.biblioteca.map((item) => [item.moduleId, item.originalName, !!item.hidden])
  const plan = (map) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, typeof value === 'string' ? enc(value) : value]))), { now: 0 })
  const aviso = (result, codigo) => result.report.avisos.find((item) => item.codigo === codigo)

  it('a apostila numa pasta de anexos do topo, ao lado de uma SA só com PDF, vira módulo (não arquivo para baixar)', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/apostila.md': '# Cabos\n\nTexto.\n', 'U/SA1/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1', []], ['Z_M2', 'Cabos', ['Cabos']]])
    expect(library(result)).toEqual([['Z_SA1', 'aula.pdf', false]])
    expect(codes(result)).not.toContain('markdown_como_anexo')
    // O aviso não diz que a unidade não tem pastas de SA: ela tem, só que sem apostila.
    const mensagem = aviso(result, 'pasta_papel_com_apostila').mensagem
    expect(mensagem).toContain('mas tem a apostila da unidade e nenhuma pasta de situação de aprendizagem tem apostila; entrou como módulo.')
    expect(mensagem).not.toContain('não tem pastas de')
    const text = reportToText(result.report)
    expect(text).toContain('  Cabos (pasta Materiais)\n    - Cabos\n')
    expect(text).not.toContain('fora dos módulos')
    // Com uma SA com apostila, a da pasta de anexos do topo continua anexo do curso (com aviso).
    const other = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/extra.md': '# Extra\n', 'U/SA1/a.md': '# A\n' })
    expect(modules(other)).toEqual([['Z_SA1', 'SA1 · A', ['A']]])
    expect(library(other)).toEqual([['', 'extra.md', false]])
    expect(codes(other)).toContain('markdown_como_anexo')
  })

  it('pasta de anexos com uma SA só com PDF e a apostila solta nela: o aviso não diz que a unidade não tem SA', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/apostila.md': '# Cabos\n', 'U/Materiais/SA1/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1', []], ['Z_M2', 'Cabos', ['Cabos']]])
    expect(aviso(result, 'pasta_agrupadora').mensagem).toContain('que entraram como módulos: "SA1".')
    expect(aviso(result, 'pasta_papel_com_apostila').mensagem).toContain('nenhuma pasta de situação de aprendizagem tem apostila')
    expect(aviso(result, 'pasta_papel_com_apostila').mensagem).not.toContain('não tem pastas de')
  })

  it('a única apostila numa pasta de anexos ou de imagens de uma SA vira a unidade dessa SA, com aviso', async () => {
    const anexos = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/anexos/apostila.md': '# Cabos\n\nTexto.\n', 'U/SA1/aula.pdf': PDF })
    expect(modules(anexos)).toEqual([['Z_SA1', 'SA1 · Cabos', ['Cabos']]])
    expect(library(anexos)).toEqual([['Z_SA1', 'aula.pdf', false]])
    expect(aviso(anexos, 'apostila_em_anexos')).toMatchObject({ nivel: 'aviso', caminho: 'SA1/anexos/apostila.md', mensagem: expect.stringContaining('entrou como unidade de leitura, não como arquivo para baixar') })
    ;['markdown_como_anexo', 'modulo_sem_apostila', 'sem_apostila'].forEach((codigo) => expect(codes(anexos)).not.toContain(codigo))
    const imagens = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/imagens/apostila.md': '# Cabos\n\n![Foto](foto.png)\n', 'U/SA1/imagens/foto.png': PNG })
    expect(modules(imagens)).toEqual([['Z_SA1', 'SA1 · Cabos', ['Cabos']]])
    expect(aviso(imagens, 'apostila_em_anexos').mensagem).toContain('está numa pasta de imagens')
    expect(imagens.files.some((file) => file.caminho.startsWith('midia/imagens/') && file.caminho.endsWith('/foto.png'))).toBe(true)
    // Também na SA dentro de uma pasta que agrupa as SAs.
    const grouped = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/anexos/apostila.md': '# Cabos\n' })
    expect(modules(grouped)).toEqual([['Z_SA1', 'SA1 · Cabos', ['Cabos']]])
    // O material de apoio da equipe numa pasta de anexos continua escondido, nunca unidade.
    const apoio = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/anexos/gabarito.md': '# Gabarito\n', 'U/SA1/aula.pdf': PDF })
    expect(modules(apoio)).toEqual([['Z_SA1', 'SA1', []]])
    expect(library(apoio)).toEqual([['Z_SA1', 'gabarito.md', true], ['Z_SA1', 'aula.pdf', false]])
  })

  it('com outra apostila na unidade, o .md da pasta de anexos de uma SA continua anexo e o aviso da SA não diz que ela não tem apostila', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/SA1/a.md': '# A\n', 'U/SA2/anexos/b.md': '# B\n', 'U/SA2/x.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']], ['Z_SA2', 'SA2', []]])
    expect(library(result)).toEqual([['Z_SA2', 'b.md', false], ['Z_SA2', 'x.pdf', false]])
    expect(aviso(result, 'markdown_como_anexo')).toMatchObject({ caminho: 'SA2/anexos/b.md' })
    const mensagem = aviso(result, 'modulo_sem_apostila').mensagem
    expect(mensagem).toContain('A pasta "SA2" só tem apostila dentro das pastas de anexos ou de imagens dela ("SA2/anexos/b.md")')
    expect(mensagem).not.toContain('não tem apostila')
    expect(codes(result)).not.toContain('apostila_em_anexos')
  })

  it('pasta sem apostila nenhuma: um aviso só diz isso (sem_apostila), sem o do módulo repetindo', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/README.md': '# Leia\n', 'U/Materiais/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'U', []]])
    expect(codes(result)).toContain('sem_apostila')
    expect(codes(result)).not.toContain('modulo_sem_apostila')
    expect(result.report.avisos.filter((item) => item.mensagem.includes('não tem apostila'))).toHaveLength(1)
  })

  // Ajuste 1 da revisão do A5p.
  it('a SA irmã só com material do professor: o aviso diz que nada foi para os alunos (não "foi para a Biblioteca do curso")', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n', 'U/Materiais/SA2/_professor/guia.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1 · A', ['A']]])
    expect(library(result)).toEqual([['', 'guia.pdf', true]])
    const mensagem = aviso(result, 'pasta_papel_sem_modulo').mensagem
    expect(mensagem).toContain('por não terem apostila nem PDF, planilha ou documento para os alunos: "SA2". Nada delas foi para a Biblioteca dos alunos (o que foi guardado na Biblioteca ficou escondido deles, em "Só para a equipe").')
    expect(mensagem).not.toContain('O que há nelas foi para a Biblioteca do curso')
    expect(reportToText(result.report)).toContain('Só para a equipe')
    // Com o professor e uma imagem que os alunos veem na Biblioteca do curso, a frase de antes vale.
    const mixed = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n', 'U/Materiais/SA2/_professor/guia.pdf': PDF, 'U/Materiais/SA2/foto.png': PNG })
    expect(aviso(mixed, 'pasta_papel_sem_modulo').mensagem).toContain('O que há nelas foi para a Biblioteca do curso, como os outros anexos da pasta "Materiais".')
    // A imagem que a apostila cita vira imagem da apostila: não foi para a Biblioteca.
    const cited = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/Materiais/SA1/a.md': '# A\n\n![Foto](../SA2/foto.png)\n', 'U/Materiais/SA2/foto.png': PNG })
    expect(library(cited)).toEqual([])
    expect(aviso(cited, 'pasta_papel_sem_modulo').mensagem).toMatch(/: "SA2"\. Nada delas foi para a Biblioteca dos alunos\.$/)
  })

  it('unidade recusada por não ter nada para os alunos: o relatório da recusa não fala de módulo vazio criado', async () => {
    for (const map of [
      { 'U/FICHA_UC_Z.md': ficha, 'U/SA1/guia_professor.pdf': PDF },
      { 'U/FICHA_UC_Z.md': ficha, 'U/SA1/_professor/plano.md': '# Plano\n', 'U/SA2/foto.png': PNG },
    ]) {
      const error = await plan(map).catch((err) => err)
      expect(error).toMatchObject({ code: 'no_units', message: expect.stringContaining('Nada para importar para os alunos') })
      const textos = error.report.avisos.map((item) => item.mensagem)
      expect(error.report.avisos.map((item) => item.codigo)).not.toContain('modulo_sem_apostila')
      textos.forEach((texto) => expect(texto).not.toMatch(/módulo ficou vazio|o módulo entrou/))
    }
  })

  it('o .md solto na raiz (escondido, com pasta de SA) não impede a apostila da pasta de anexos de virar unidade', async () => {
    const result = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/intro.md': '# Introdução\n', 'U/Materiais/apostila.md': '# Cabos\n\nTexto.\n', 'U/SA1/aula.pdf': PDF })
    expect(modules(result)).toEqual([['Z_SA1', 'SA1', []], ['Z_M2', 'Cabos', ['Cabos']]])
    expect(library(result)).toEqual([['Z_SA1', 'aula.pdf', false], ['', 'intro.md', true]])
    expect(codes(result)).not.toContain('markdown_como_anexo')
    expect(aviso(result, 'solto_na_raiz')).toMatchObject({ caminho: 'intro.md' })
    // Sem pasta de SA, o .md solto continua sendo a apostila (um módulo só) e o de anexos, anexo.
    const loose = await plan({ 'U/FICHA_UC_Z.md': ficha, 'U/intro.md': '# Introdução\n', 'U/Materiais/apostila.md': '# Cabos\n' })
    expect(modules(loose)).toEqual([['Z_SA1', 'U', ['Introdução']]])
    expect(library(loose)).toEqual([['', 'apostila.md', false]])
  })
})
