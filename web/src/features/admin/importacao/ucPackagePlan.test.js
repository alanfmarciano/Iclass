// Importação de material de fora, parte 2 (fase 4, AG9a e AG9b / G3-L1b; o conversor de
// HTML, materialConverter.js, tem os testes dele em materialConverter.test.js):
// o plano do pacote de uma pasta de unidade (ucPackagePlan.js) com o perfil de importação
// (perfis/). A pasta de exemplo é test/fixtures/l4u/uc-exemplo, uma unidade inventada
// (LOGP) no formato do primeiro perfil; os casos de tolerância montam pastas pequenas aqui.
// [UC-PACOTE-005] a pasta de uma unidade vira um iclass-curso v1 (UC -> disciplina, cada
//   pasta de módulo -> módulo, apostila -> unidade, PDFs e anexos -> Biblioteca do módulo,
//   versão do professor escondida dos alunos), com o manifesto sha256 da pasta conferido,
//   nomes fora do padrão virando aviso (nunca recusa) e outro perfil, de outra escola,
//   entrando sem mudar o planejador. A conferência do pacote pelo servidor (prévia e
//   importação) fica em test/backend/pacote-uc-navegador.test.js.
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  LAYOUTS, buildUnitPackage, decodeText, foldName, parseFicha, parseFolderManifest, planUnitPackage,
  reportToText, rewriteMarkdownReferences, sourceFromFiles, sourceFromMap, sourceFromZip, validateProfile,
} from './ucPackagePlan'
import { openZip } from './zipReader'
import { buildZip } from './zipWriter'
import { sha256Hex } from './sha256'
import { DEFAULT_PROFILE, IMPORT_PROFILES, profileById } from './perfis'
import unidadeCurricular from './perfis/unidadeCurricular'
import { unitHref } from '../../student/unitLinks'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const REPO = nodePath.resolve(here, '../../../../..')
const FIXTURE = nodePath.join(REPO, 'test', 'fixtures', 'l4u', 'uc-exemplo')

const enc = (value) => new TextEncoder().encode(value)
const dec = (bytes) => new TextDecoder().decode(bytes)

// A pasta de exemplo como { 'uc-exemplo/caminho': bytes }. Um checkout do Windows com
// core.autocrlf troca LF por CRLF nos arquivos que o git acha que são texto (sem byte 0);
// os originais não têm CR, então voltar para LF devolve os bytes do manifesto.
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

describe('[UC-PACOTE-005] pasta de unidade de exemplo (perfil Unidade curricular)', () => {
  it('UC vira disciplina, cada SA um módulo e a apostila em Markdown uma unidade', async () => {
    const plan = await planFixture()
    const { curso } = plan.manifest
    expect(plan.manifest.origem).toEqual({ tipo: 'material-externo', perfil: 'unidade-curricular', nome: 'uc-exemplo.zip' })
    expect(curso.codigo).toBe('LOGP')
    expect(curso.name).toBe('Introdução à Lógica de Programação')
    expect(curso.description).toMatch(/^Desenvolver o raciocínio lógico/)
    expect(curso.structure.map((module) => [module.id, module.name])).toEqual([
      ['LOGP_SA1', 'SA1 · Algoritmos'],
      ['LOGP_SA2', 'SA2 · Variáveis e tipos'],
    ])
    expect(curso.structure[0].units).toEqual([{ id: '1', name: 'Algoritmos e fluxogramas', apostilaKey: 'Apostila_LOGP_SA1_1_0', files: [] }])
    expect(curso.disciplinas).toEqual([{ id: 'LOGP', nome: 'Introdução à Lógica de Programação', cor: '', cargaHoraria: 40, professor: 'Professora Exemplo', modulos: ['LOGP_SA1', 'LOGP_SA2'] }])
    expect(plan.report.unidade).toMatchObject({ sigla: 'LOGP', encontros: 10, periodo: '2027-1', turma: 'T-EXEMPLO' })
    expect(plan.manifest.questoes).toEqual([])
    expect(plan.manifest.avaliacoes).toEqual({})
  })

  // Os casos com { paginaWeb: false } conferem a importação só em texto (AG9b): desde a AG9c
  // o padrão guarda a apostila HTML rica e o simulador como página web (os testes dela estão
  // em unitPaginasWeb.test.js).
  it('PDFs e anexos vão para a Biblioteca do módulo; a versão do professor e o simulador ficam escondidos', async () => {
    const plan = await planFixture({ paginaWeb: false })
    const byName = Object.fromEntries(plan.manifest.biblioteca.map((entry) => [entry.originalName, entry]))
    expect(byName['apostila.pdf']).toMatchObject({ moduleId: 'LOGP_SA1', name: 'Algoritmos e fluxogramas (PDF)', type: 'pdf' })
    expect(byName['apostila.pdf'].hidden).toBeFalsy()
    expect(byName['lista-exercicios.pdf']).toMatchObject({ moduleId: 'LOGP_SA1', type: 'pdf' })
    expect(byName['notas.csv']).toMatchObject({ moduleId: 'LOGP_SA1', type: 'sheet' })
    expect(byName['apostila_professor.md']).toMatchObject({ moduleId: 'LOGP_SA1', name: 'Algoritmos e fluxogramas (Versão do professor)', hidden: true })
    expect(byName['plano-de-ensino.md']).toMatchObject({ moduleId: '', hidden: true })
    expect(byName['conversor.zip']).toMatchObject({ moduleId: 'LOGP_SA2', type: 'zip', hidden: true })
    // .py não é tipo que o servidor guarda solto: entra dentro de um ZIP.
    expect(byName['exercicio.py.zip']).toMatchObject({ moduleId: 'LOGP_SA2', ext: '.zip', name: 'Exercicio' })
    plan.manifest.biblioteca.forEach((entry) => {
      expect(entry.filename).toMatch(/^[A-Za-z0-9._-]{1,200}$/)
      expect(entry.url).toBe(`/uploads/${entry.filename}`)
      expect(entry.tags).toEqual(['LOGP'])
      expect(plan.files.some((file) => file.caminho === `midia/uploads/${entry.filename}`)).toBe(true)
    })
    // A apostila só em HTML da SA2 vira unidade pelo conversor padrão (materialConverter.js).
    expect(plan.report.contagens).toMatchObject({ modulos: 2, unidades: 2, imagens: 4, biblioteca: 7, escondidos: 3 })
  })

  it('o simulador vai inteiro no ZIP (a página e o programa dela)', async () => {
    const plan = await planFixture({ paginaWeb: false })
    const entry = plan.manifest.biblioteca.find((item) => item.originalName === 'conversor.zip')
    const zip = await openZip(new Blob([plan.files.find((file) => file.caminho === `midia/uploads/${entry.filename}`).data]))
    expect(zip.files.map((file) => file.path).sort()).toEqual(['conversor/app.js', 'conversor/index.html'])
  })

  it('apostila só em HTML com a conversão desligada (convertHtml: null): vai como ZIP escondido, com o aviso', async () => {
    const plan = await planFixture({ convertHtml: null, paginaWeb: false })
    expect(plan.manifest.curso.structure[1].units).toEqual([])
    const entry = plan.manifest.biblioteca.find((item) => item.originalName === 'apostila.html.zip')
    expect(entry).toMatchObject({ moduleId: 'LOGP_SA2', type: 'zip', hidden: true, name: 'Variáveis e tipos de dados (HTML)' })
    const zip = await openZip(new Blob([plan.files.find((file) => file.caminho === `midia/uploads/${entry.filename}`).data]))
    const inside = zip.files.map((file) => file.path)
    expect(inside.sort()).toEqual(['apostila.html', 'estilo.css', 'imagens/memoria.png', 'simuladores/conversor/app.js'])
    const aviso = plan.report.avisos.find((item) => item.codigo === 'html_sem_conversor')
    expect(aviso.nivel).toBe('aviso')
    expect(aviso.mensagem).toContain('não foi convertida nesta importação')
    // O conversor já existe: o aviso não promete um conversor que virá (AG9b).
    expect(aviso.mensagem).not.toContain('quando o conversor de HTML existir')
    // A descrição gravada não promete conversão sozinha: diz o que fazer.
    expect(entry.description).toContain('salve-a em Markdown (.md) ou importe a pasta de novo')
    expect(entry.description).not.toContain('quando o conversor')
  })

  it('o Markdown vale sobre o HTML com o mesmo nome; imagem não citada fica de fora', async () => {
    const plan = await planFixture()
    expect(plan.report.foraDoPacote.map((item) => item.caminho)).toEqual(expect.arrayContaining(['SA1_Algoritmos/apostila.html', 'SA1_Algoritmos/imagens/nao-usada.png']))
    // foraDoPacote do v1 é outra coisa (citado e faltando na origem): o que ficou de fora da pasta só vai no relatório.
    expect(plan.manifest.foraDoPacote).toEqual([])
    expect(codes(plan)).toEqual(expect.arrayContaining(['html_ignorado', 'imagem_nao_citada']))
    expect(plan.files.map((file) => file.caminho).filter((caminho) => caminho.startsWith('midia/imagens/logp/sa1'))).toEqual([
      'midia/imagens/logp/sa1_algoritmos/imagens/fluxograma.svg',
      'midia/imagens/logp/sa1_algoritmos/imagens/tela.png',
    ])
  })

  it('reescreve imagens e links da apostila e não mexe nos blocos de código', async () => {
    const plan = await planFixture()
    const md = fileText(plan, 'conteudo/Apostila_LOGP_SA1_1_0.md')
    expect(md).toContain('](imagens/logp/sa1_algoritmos/imagens/fluxograma.svg "Fluxograma")')
    expect(md).toContain('<img src="imagens/logp/sa1_algoritmos/imagens/tela.png"')
    expect(md).toContain('[lista de exercícios](/uploads/LOGP-sa1_algoritmos-anexos-lista-exercicios.pdf)')
    expect(md).toContain('[PDF](/uploads/LOGP-sa1_algoritmos-apostila.pdf)')
    expect(md).toContain('# ![não é imagem](imagens/nao-existe.png)')
    // Link para o índice (não entra) vira só texto; o link para a apostila só em HTML da SA2
    // vai para a unidade que o conversor criou (sem o conversor, ela ficaria escondida e o
    // link viraria só texto).
    expect(md).not.toContain('index.md')
    expect(md).not.toContain('apostila.html')
    expect(md).toContain(`(${unitHref('Apostila_LOGP_SA2_1_0')})`)
    expect(codes(plan)).toContain('link_fora')
    expect(codes(await planFixture({ convertHtml: null, paginaWeb: false }))).toContain('link_escondido')
    expect(codes(plan)).not.toContain('link_quebrado')
  })

  it('confere o manifesto sha256 da pasta', async () => {
    const plan = await planFixture()
    expect(plan.report.manifesto).toMatchObject({ encontrado: true, arquivo: 'manifesto.json', reconhecido: true, iguais: 18, diferentes: [], faltando: [], semHash: [] })
    expect(reportToText(plan.report)).toContain('Iguais: 18. Diferentes: 0. Faltando na pasta: 0. Sem hash: 0.')
  })

  it('arquivo alterado depois do manifesto e arquivo faltando viram aviso, não recusa', async () => {
    const map = fixtureMap()
    map['uc-exemplo/SA1_Algoritmos/anexos/notas.csv'] = enc('dia;minutos\nsegunda;99\n')
    delete map['uc-exemplo/_professor/plano-de-ensino.md']
    map['uc-exemplo/SA1_Algoritmos/anexos/nova.csv'] = enc('a;b\n')
    const plan = await planFixture({}, map)
    expect(plan.report.manifesto).toMatchObject({ iguais: 16, diferentes: ['SA1_Algoritmos/anexos/notas.csv'], faltando: ['_professor/plano-de-ensino.md'], semHash: ['SA1_Algoritmos/anexos/nova.csv'] })
    expect(codes(plan)).toEqual(expect.arrayContaining(['manifesto_diferente', 'manifesto_faltando', 'manifesto_sem_hash']))
    expect(plan.manifest.curso.structure).toHaveLength(2)
  })

  it('manifesto no formato do sha256sum (SHA256SUMS, com "./" na frente, como no LEIAME)', async () => {
    const map = fixtureMap()
    delete map['uc-exemplo/manifesto.json']
    const lines = []
    for (const [caminho, data] of Object.entries(map)) lines.push(`${await sha256Hex(data)}  ./${caminho.slice('uc-exemplo/'.length)}`)
    map['uc-exemplo/SHA256SUMS'] = enc(`${lines.join('\n')}\n`)
    const plan = await planFixture({}, map)
    expect(plan.report.manifesto).toMatchObject({ arquivo: 'SHA256SUMS', reconhecido: true, iguais: 18, diferentes: [], faltando: [], semHash: [] })
    expect(plan.manifest.biblioteca.some((item) => /sha256sums/i.test(item.originalName))).toBe(false)
  })

  it('lê as capacidades e os conhecimentos da ficha (só no relatório, por enquanto)', async () => {
    const plan = await planFixture()
    expect(plan.capacidades.map((item) => [item.codigo, item.tipo])).toEqual([
      ['CT1', 'tecnica'], ['CT2', 'tecnica'], ['CT3', 'tecnica'], ['CS1', 'socioemocional'], ['CS2', 'socioemocional'],
      ['K1', 'conhecimento'], ['K1.1', 'conhecimento'], ['K1.2', 'conhecimento'], ['K2', 'conhecimento'],
    ])
    expect(plan.capacidades.every((item) => item.descricao)).toBe(true)
    expect(JSON.stringify(plan.manifest)).not.toContain('CT1')
  })

  it('pacote montado (buildUnitPackage) abre no leitor de ZIP com o sha256 de cada arquivo', async () => {
    const built = await buildUnitPackage(sourceFromMap(fixtureMap(), { name: 'uc-exemplo.zip' }), { now: Date.UTC(2027, 0, 10) })
    const zip = await openZip(built.blob)
    const manifest = JSON.parse(dec(await zip.read(zip.files.find((file) => file.path === 'manifest.json'))))
    expect(manifest.formato).toBe('iclass-curso')
    expect(manifest.versao).toBe(1)
    expect(manifest.arquivos).toHaveLength(built.files.length)
    for (const item of manifest.arquivos) {
      const entry = zip.files.find((file) => file.path === item.caminho)
      expect(await sha256Hex(await zip.read(entry))).toBe(item.sha256)
    }
    const conteudo = manifest.arquivos.find((item) => item.caminho === `conteudo/Apostila_LOGP_SA1_1_${Date.UTC(2027, 0, 10).toString(36)}.md`)
    expect(conteudo).toMatchObject({ tipo: 'conteudo', chave: `Apostila_LOGP_SA1_1_${Date.UTC(2027, 0, 10).toString(36)}` })
  })

  it('a mesma pasta lida de um ZIP (sourceFromZip) e da escolha de pasta (sourceFromFiles) dá o mesmo plano', async () => {
    const map = fixtureMap()
    const fromMap = await planFixture({}, map)
    const zipBlob = buildZip(Object.entries(map).map(([path, data]) => ({ path, data })))
    const fromZip = await planUnitPackage(sourceFromZip(await openZip(zipBlob), { name: 'uc-exemplo.zip' }), { now: 0 })
    const picked = Object.entries(map).map(([path, data]) => ({ name: path.split('/').pop(), webkitRelativePath: path, size: data.length, arrayBuffer: async () => data.slice().buffer }))
    const fromFiles = await planUnitPackage(sourceFromFiles(picked, { name: 'uc-exemplo.zip' }), { now: 0 })
    expect(fromZip.manifest).toEqual(fromMap.manifest)
    expect(fromFiles.manifest).toEqual(fromMap.manifest)
    expect(fromZip.files.map((file) => file.caminho)).toEqual(fromMap.files.map((file) => file.caminho))
  })

  it('o relatório em texto traz o que entra, o que ficou de fora e os avisos', async () => {
    const text = reportToText((await planFixture({ paginaWeb: false })).report)
    expect(text).toContain('Perfil de leitura: Unidade curricular com Situações de Aprendizagem')
    expect(text).toContain('Arquivos lidos da pasta: 19.')
    // Contagens como 'Rótulo: número' (sem plural local; o plural central ainda não existe).
    expect(text).toContain('Situações de Aprendizagem: 2. Unidades de leitura: 2. Imagens: 4.')
    expect(text).toContain('Arquivos na Biblioteca: 7 (escondidos dos alunos: 3).')
    expect(text).toContain('Apostilas convertidas de HTML\n  - sa-02 Variáveis e tipos/apostila.html\n    Entrou: títulos: 3;')
    expect(text).toMatch(/Ficou de fora: [^\n]*scripts: 2/)
    expect(text).toContain('Capacidades e conhecimentos lidos da ficha: 9')
    expect(text).toContain('O que ficou de fora')
    expect(text).toContain('Avisos')
    expect(text).toContain('Para saber')
  })
})

describe('[UC-PACOTE-005] conversor de HTML injetado (outro no lugar do materialConverter.js)', () => {
  it('com o conversor, a apostila HTML vira unidade e as imagens extraídas entram no pacote', async () => {
    const calls = []
    const convertHtml = async ({ html, caminho, ler }) => {
      calls.push(caminho)
      expect(html).toContain('<h1>')
      expect(dec(await ler('estilo.css'))).toContain('{')
      expect(await ler('../../fora.css')).toBeNull()
      return {
        markdown: '# Variáveis e tipos de dados\n\n![memória](imagens/memoria.png)\n\n![extraída](imagens/extraida-1.png)\n\n[Simulador](simuladores/conversor/index.html)\n',
        arquivos: [{ caminho: 'imagens/extraida-1.png', data: PNG }],
        avisos: [{ codigo: 'conversao', mensagem: 'o script da página foi tirado', nivel: 'info' }],
      }
    }
    const plan = await planFixture({ convertHtml, paginaWeb: false })
    expect(calls).toEqual(['sa-02 Variáveis e tipos/apostila.html'])
    expect(plan.manifest.curso.structure[1].units).toEqual([{ id: '1', name: 'Variáveis e tipos de dados', apostilaKey: 'Apostila_LOGP_SA2_1_0', files: [] }])
    expect(codes(plan)).toContain('html_convertido')
    expect(codes(plan)).not.toContain('html_sem_conversor')
    expect(plan.manifest.biblioteca.some((item) => item.originalName === 'apostila.html.zip')).toBe(false)
    const md = fileText(plan, 'conteudo/Apostila_LOGP_SA2_1_0.md')
    expect(md).toContain('](imagens/logp/sa-02-variaveis-e-tipos/imagens/memoria.png)')
    expect(md).toContain('](imagens/logp/sa-02-variaveis-e-tipos/imagens/extraida-1.png)')
    // O simulador está escondido: o link vira só texto.
    expect(md).toContain('Simulador')
    expect(md).not.toContain('index.html')
    // E o link da SA1 para a apostila HTML agora vai para a unidade.
    expect(fileText(plan, 'conteudo/Apostila_LOGP_SA1_1_0.md')).toContain('(/aluno/modulos?unidade=Apostila_LOGP_SA2_1_0)')
  })

  it('conversor que falha: a apostila vai como ZIP escondido, com o motivo no aviso', async () => {
    const plan = await planFixture({ convertHtml: () => { throw new Error('HTML confuso') }, paginaWeb: false })
    const aviso = plan.report.avisos.find((item) => item.codigo === 'conversao_falhou')
    expect(aviso.mensagem).toContain('HTML confuso')
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'apostila.html.zip')).toMatchObject({ hidden: true, type: 'zip' })
  })

  it('conversor que não devolve texto conta como falha', async () => {
    const plan = await planFixture({ convertHtml: async () => ({ markdown: 42 }), paginaWeb: false })
    expect(codes(plan)).toContain('conversao_falhou')
  })
})

describe('[UC-PACOTE-005] tolerância com os nomes (aviso, nunca recusa)', () => {
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Redes Básicas |\n| Carga Horária | 60 h |\n'

  it('SA01, sa-2, "Situação de Aprendizagem 3", maiúsculas e acentos: todos viram módulo', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'Minha UC/fiCha_uc_abc.md': enc(ficha),
      'Minha UC/SA01 Introdução/apostila.md': enc('# Introdução às redes\n'),
      'Minha UC/sa-2/texto.md': enc('# Cabos\n\n[volta](<../SA01 Introdução/apostila.md>) e [de novo](../SA01%20Introdu%C3%A7%C3%A3o/apostila.md)\n'),
      'Minha UC/Situação de Aprendizagem 3 - Final/aula.md': enc('# Final\n'),
      'Minha UC/SITUACAO_DE_APRENDIZAGEM_4/AULA.MD': enc('# Quatro\n'),
    }), { now: 0 })
    expect(plan.manifest.curso.codigo).toBe('ABC')
    expect(plan.manifest.curso.name).toBe('Redes Básicas')
    expect(plan.manifest.curso.disciplinas[0].cargaHoraria).toBe(60)
    expect(plan.manifest.curso.structure.map((module) => [module.id, module.name])).toEqual([
      ['ABC_SA1', 'SA1 · Introdução'], ['ABC_SA2', 'SA2 · Cabos'], ['ABC_SA3', 'SA3 · Final'], ['ABC_SA4', 'SA4 · Quatro'],
    ])
    const md = fileText(plan, 'conteudo/Apostila_ABC_SA2_1_0.md')
    expect(md).toBe('# Cabos\n\n[volta](/aluno/modulos?unidade=Apostila_ABC_SA1_1_0) e [de novo](/aluno/modulos?unidade=Apostila_ABC_SA1_1_0)\n')
    expect(plan.report.avisos.filter((item) => item.nivel === 'aviso')).toEqual([])
  })

  it('pasta fora do padrão com apostila entra como módulo com aviso; sem apostila vai para a Biblioteca do curso', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ABC.md': enc(ficha),
      'U/SA1/a.md': enc('# A\n'),
      'U/Extras/aula.md': enc('# Extra\n'),
      'U/Diversos/planilha.csv': enc('a;b\n'),
    }), { now: 0 })
    expect(plan.manifest.curso.structure.map((module) => [module.id, module.name])).toEqual([['ABC_SA1', 'SA1 · A'], ['ABC_M2', 'Extras']])
    expect(plan.report.avisos.find((item) => item.codigo === 'pasta_fora_do_padrao')).toMatchObject({ nivel: 'aviso', caminho: 'Extras' })
    expect(plan.report.avisos.find((item) => item.codigo === 'pasta_sem_apostila')).toMatchObject({ nivel: 'info', caminho: 'Diversos' })
    expect(plan.report.avisos.find((item) => item.codigo === 'pasta_sem_apostila').mensagem).toMatch(/foram para a Biblioteca do curso\.$/)
    expect(plan.manifest.biblioteca).toEqual([expect.objectContaining({ moduleId: '', originalName: 'planilha.csv' })])
  })

  it('sem ficha: nome e sigla vêm da pasta, com aviso', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'Banco de Dados/SA1/a.md': enc('# A\n') }), { now: 0 })
    expect(plan.manifest.curso.name).toBe('Banco de Dados')
    expect(plan.manifest.curso.codigo).toMatch(/^[A-Z0-9_-]+$/)
    expect(codes(plan)).toContain('sem_ficha')
  })

  it('sem pastas de módulo: as apostilas soltas viram um módulo só', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_XY.md': enc(ficha), 'U/aula-1.md': enc('# Um\n'), 'U/aula-2.md': enc('# Dois\n') }), { now: 0 })
    expect(plan.manifest.curso.structure).toHaveLength(1)
    expect(plan.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['Um', 'Dois'])
    expect(codes(plan)).toContain('sem_modulos')
  })

  it('a ficha de exercício dentro de uma SA não é a ficha da unidade', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_ABC.md': enc(ficha), 'U/SA1/apostila.md': enc('# A\n'), 'U/SA1/ficha_exercicio.md': enc('# Exercício\n') }), { now: 0 })
    expect(plan.manifest.curso.codigo).toBe('ABC')
    expect(plan.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['A', 'Exercício'])
  })

  it('programa fica de fora; nome inseguro vai para os recusados; texto em Windows-1252 é lido', async () => {
    const latin1 = Uint8Array.from([0x23, 0x20, 0x4e, 0xe3, 0x6f, 0x20, 0xe9, 0x20, 0x55, 0x54, 0x46, 0x0a]) // '# Não é UTF\n' em Windows-1252
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ABC.md': enc(ficha),
      'U/SA1/apostila.md': latin1,
      'U/SA1/anexos/instalador.exe': enc('MZ'),
      'U/../fora.md': enc('# Fora\n'),
    }), { now: 0 })
    expect(plan.manifest.curso.structure[0].units[0].name).toBe('Não é UTF')
    expect(codes(plan)).toEqual(expect.arrayContaining(['arquivo_bloqueado', 'codificacao', 'nome_inseguro']))
    expect(plan.files.some((file) => file.caminho.includes('instalador'))).toBe(false)
  })

  it('pasta sem nada que vire unidade nem anexo: erro claro', async () => {
    await expect(planUnitPackage(sourceFromMap({ 'U/.DS_Store': enc('x') }), { now: 0 })).rejects.toThrow()
  })

  it('arquivo grande demais para o pacote fica de fora com aviso', async () => {
    const plan = await planFixture({ limits: { maxEntryBytes: 700 } })
    const fora = plan.report.avisos.filter((item) => item.codigo === 'grande_demais').map((item) => item.caminho)
    expect(fora).toEqual(expect.arrayContaining(['SA1_Algoritmos/anexos/lista-exercicios.pdf']))
    expect(plan.manifest.biblioteca.some((item) => item.originalName === 'lista-exercicios.pdf')).toBe(false)
    // O link da apostila para o arquivo que ficou de fora não aponta para um upload que não existe.
    plan.manifest.biblioteca.forEach((entry) => expect(plan.files.some((file) => file.caminho === `midia/uploads/${entry.filename}`)).toBe(true))
  })

  it('imagem com a extensão trocada fica de fora com aviso', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_ABC.md': enc(ficha), 'U/SA1/a.md': enc('# A\n\n![x](imagens/x.png)\n'), 'U/SA1/imagens/x.png': enc('não é png') }), { now: 0 })
    expect(codes(plan)).toContain('tipo_trocado')
    expect(plan.files.some((file) => file.caminho.endsWith('x.png'))).toBe(false)
  })
})

describe('[UC-PACOTE-005] peças do plano', () => {
  it('decodeText: UTF-8 com e sem BOM, Windows-1252 e acentos trocados (UTF-8 relido como Latin-1)', () => {
    expect(decodeText(enc('ação'))).toEqual({ text: 'ação', encoding: 'utf-8', repaired: false })
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('ok')])).text).toBe('ok')
    expect(decodeText(Uint8Array.from([0x61, 0xe7, 0xe3, 0x6f]))).toEqual({ text: 'ação', encoding: 'windows-1252', repaired: false })
    // 'ação' em UTF-8, lido como Latin-1 e gravado de novo em UTF-8.
    const mojibake = enc(new TextDecoder('windows-1252').decode(enc('Situação de aprendizagem')))
    expect(decodeText(mojibake)).toEqual({ text: 'Situação de aprendizagem', encoding: 'utf-8', repaired: true })
  })

  it('foldName: sem acento, sem diferença de maiúsculas e com _ - . e espaço iguais', () => {
    expect(foldName('Situação_de-Aprendizagem.1')).toBe(foldName('situacao de aprendizagem 1'))
  })

  it('parseFolderManifest: lista JSON, mapa, dentro de "files" e texto do sha256sum', () => {
    const hash = 'a'.repeat(64)
    expect(parseFolderManifest(JSON.stringify([{ path: 'a.md', sha256: hash }]))).toEqual([{ caminho: 'a.md', sha256: hash }])
    expect(parseFolderManifest(JSON.stringify({ 'a.md': `sha256:${hash.toUpperCase()}` }))).toEqual([{ caminho: 'a.md', sha256: hash }])
    expect(parseFolderManifest(JSON.stringify({ versao: 1, files: [{ arquivo: 'b.md', hash }] }))).toEqual([{ caminho: 'b.md', sha256: hash }])
    expect(parseFolderManifest(`${hash}  SA1/a.md\r\n${'b'.repeat(64)} *SA1/b.pdf\n`)).toEqual([{ caminho: 'SA1/a.md', sha256: hash }, { caminho: 'SA1/b.pdf', sha256: 'b'.repeat(64) }])
    expect(parseFolderManifest('qualquer coisa')).toBeNull()
    expect(parseFolderManifest('{ quebrado')).toBeNull()
  })

  it('manifesto em formato desconhecido: aviso e nada conferido', async () => {
    const map = fixtureMap()
    map['uc-exemplo/manifesto.json'] = enc('{"outro": true}')
    const plan = await planFixture({}, map)
    expect(plan.report.manifesto).toMatchObject({ encontrado: true, reconhecido: false })
    expect(codes(plan)).toContain('manifesto_ilegivel')
  })

  it('parseFicha: tabela, linhas "Campo: valor" e cabeçalho ---', () => {
    const prepared = validateProfile(DEFAULT_PROFILE)
    const fromLines = parseFicha('---\nsigla: XPTO\n---\n# Ficha\n\nNome da UC: Eletrônica\nNº de encontros: 12\n\n## Objetivo geral\n\nMedir.\n\n- CT1: medir tensão\n- K1 Ohm\n', prepared)
    expect(fromLines.fields).toMatchObject({ sigla: 'XPTO', nome: 'Eletrônica', encontros: '12' })
    expect(fromLines.objective).toBe('Medir.')
    expect(fromLines.capacidades.map((item) => item.codigo)).toEqual(['CT1', 'K1'])
  })

  it('rewriteMarkdownReferences não mexe em código', () => {
    const out = rewriteMarkdownReferences('`![a](x.png)`\n\n```\n![b](y.png)\n```\n\n![c](z.png)\n', () => ({ target: 'novo.png' }))
    expect(out).toBe('`![a](x.png)`\n\n```\n![b](y.png)\n```\n\n![c](novo.png)\n')
  })
})

describe('[UC-PACOTE-005] perfis de importação (só dados, qualquer escola)', () => {
  it('o primeiro perfil é o padrão, está congelado e é só dado (sem função nem RegExp)', () => {
    expect(DEFAULT_PROFILE).toBe(IMPORT_PROFILES[0])
    expect(DEFAULT_PROFILE.id).toBe('unidade-curricular')
    expect(profileById('unidade-curricular')).toBe(DEFAULT_PROFILE)
    expect(profileById('nao-existe')).toBeNull()
    expect(Object.isFrozen(DEFAULT_PROFILE.ficha.campos)).toBe(true)
    expect(JSON.parse(JSON.stringify(unidadeCurricular))).toEqual(unidadeCurricular)
    expect(Object.keys(LAYOUTS)).toContain(DEFAULT_PROFILE.estrutura)
  })

  it('perfil inválido: TypeError com o campo', () => {
    expect(() => validateProfile(null)).toThrow(TypeError)
    expect(() => validateProfile({ ...unidadeCurricular, id: '' })).toThrow(/id/)
    expect(() => validateProfile({ ...unidadeCurricular, modulos: { prefixos: [] } })).toThrow(/modulos.prefixos/)
    expect(() => validateProfile({ ...unidadeCurricular, estrutura: 'zc-projeto' })).toThrow(/estrutura/)
    expect(() => validateProfile({ ...unidadeCurricular, capacidades: [{ codigo: 'C1', tipo: 'x', rotulo: 'y' }] })).toThrow(/capacidades/)
    expect(() => validateProfile({ ...unidadeCurricular, rotulos: { ...unidadeCurricular.rotulos, modeloNomeModulo: '{titulo}' } })).toThrow(/modeloNomeModulo/)
    expect(() => validateProfile({ ...unidadeCurricular, prefixoChave: 'com espaço' })).toThrow(/prefixoChave/)
  })

  // Outra escola, outro jeito de organizar: disciplina com aulas, plano no lugar da ficha,
  // gabarito no lugar da versão do professor e habilidades no lugar das capacidades.
  const outraEscola = {
    id: 'disciplina-aulas',
    versao: 1,
    nome: 'Disciplina dividida em aulas',
    estrutura: 'pasta',
    rotulos: { unidade: 'Disciplina', unidadeSigla: 'DISC', modulo: 'Aula', moduloPlural: 'Aulas', moduloSigla: 'Aula', professor: 'Gabarito', modeloNomeModulo: 'Aula {numero}: {titulo}' },
    ficha: { prefixos: ['PLANO'], campos: { nome: ['disciplina'], sigla: ['codigo'], cargaHoraria: ['horas'], docente: ['responsavel'] }, secoesObjetivo: ['ementa'] },
    indice: ['inicio.md'],
    manifesto: ['hashes.txt'],
    modulos: { prefixos: ['Aula', 'Encontro'] },
    pastas: { imagens: ['figuras'], anexos: ['extras'], simuladores: [], professor: ['gabarito'] },
    sufixosProfessor: ['_gabarito'],
    ignorar: ['notas'],
    capacidades: [{ codigo: 'H', tipo: 'habilidade', rotulo: 'Habilidades' }],
    prefixoChave: 'Material',
  }

  it('outro perfil entra sem mudar o planejador', async () => {
    const roteiro = enc('# Roteiro da aula 1\n\n![placa](figuras/placa.png)\n\n[Lista](extras/lista.pdf)\n')
    const pdf = enc('%PDF-1.4\n%%EOF\n')
    const map = {
      'Arduino/PLANO_ARD.md': enc('# Plano\n\nDisciplina: Arduino na prática\nCódigo: ARD\nHoras: 20\nResponsável: Prof. Teste\n\n## Ementa\n\nPrimeiros circuitos.\n\n- H1 montar circuito\n- H2 ler sensor\n'),
      'Arduino/Aula 01 - Primeiro circuito/roteiro.md': roteiro,
      'Arduino/Aula 01 - Primeiro circuito/roteiro_gabarito.md': enc('# Respostas\n'),
      'Arduino/Aula 01 - Primeiro circuito/figuras/placa.png': PNG,
      'Arduino/Aula 01 - Primeiro circuito/extras/lista.pdf': pdf,
      'Arduino/encontro-2/sensores.md': enc('# Sensores\n'),
      'Arduino/notas.md': enc('anotações soltas'),
    }
    const shaOf = async (data) => sha256Hex(data)
    map['Arduino/hashes.txt'] = enc(`${await shaOf(roteiro)}  Aula 01 - Primeiro circuito/roteiro.md\n${await shaOf(pdf)}  Aula 01 - Primeiro circuito/extras/lista.pdf\n`)
    const plan = await planUnitPackage(sourceFromMap(map, { name: 'arduino' }), { now: 0, profile: outraEscola })
    const { curso } = plan.manifest
    expect(plan.manifest.origem.perfil).toBe('disciplina-aulas')
    expect(curso).toMatchObject({ codigo: 'ARD', name: 'Arduino na prática', description: 'Primeiros circuitos.' })
    expect(curso.disciplinas[0]).toMatchObject({ cargaHoraria: 20, professor: 'Prof. Teste' })
    expect(curso.structure.map((module) => [module.id, module.name, module.units.map((unit) => unit.apostilaKey)])).toEqual([
      ['ARD_AULA1', 'Aula 1: Primeiro circuito', ['Material_ARD_AULA1_1_0']],
      ['ARD_AULA2', 'Aula 2: Sensores', ['Material_ARD_AULA2_1_0']],
    ])
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'roteiro_gabarito.md')).toMatchObject({ moduleId: 'ARD_AULA1', hidden: true, name: 'Roteiro da aula 1 (Gabarito)' })
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'lista.pdf')).toMatchObject({ moduleId: 'ARD_AULA1' })
    expect(plan.capacidades.map((item) => [item.codigo, item.tipo])).toEqual([['H1', 'habilidade'], ['H2', 'habilidade']])
    expect(plan.report.manifesto).toMatchObject({ arquivo: 'hashes.txt', iguais: 2, diferentes: [] })
    expect(plan.report.foraDoPacote.map((item) => item.caminho)).toContain('notas.md')
    const md = fileText(plan, 'conteudo/Material_ARD_AULA1_1_0.md')
    expect(md).toContain('](imagens/ard/aula-01-primeiro-circuito/figuras/placa.png)')
    const text = reportToText(plan.report)
    expect(text).toContain('Perfil de leitura: Disciplina dividida em aulas')
    expect(text).toMatch(/^Disciplina$/m)
  })

  it('o nome da escola do primeiro perfil só aparece no arquivo do perfil', () => {
    const files = []
    ;(function walk(dir) {
      for (const name of nodeFs.readdirSync(dir)) {
        const full = nodePath.join(dir, name)
        if (nodeFs.statSync(full).isDirectory()) walk(full)
        else if (/\.js$/.test(name) && !/\.test\.js$/.test(name)) files.push(full)
      }
    })(here)
    // O nome vem do próprio perfil ('... (modelo <ESCOLA>)'), para não ficar escrito aqui.
    const school = /\(modelo (\S+)\)/.exec(unidadeCurricular.nome)[1]
    const withName = files.filter((file) => nodeFs.readFileSync(file, 'utf8').toLowerCase().includes(school.toLowerCase())).map((file) => nodePath.relative(here, file).split(nodePath.sep).join('/'))
    expect(withName).toEqual(['perfis/unidadeCurricular.js'])
  })
})

describe('[UC-PACOTE-005] links entre as apostilas (unitHref, chaves novas a cada montagem)', () => {
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Redes |\n'
  const twoUnits = () => sourceFromMap({
    'U/FICHA_UC_RED.md': enc(ficha),
    'U/SA1/a.md': enc('# Um\n\nSiga para a [parte 2 da SA2](../SA2/b.md#parte-2).\n'),
    'U/SA2/b.md': enc('# Dois\n\n[Voltar](../SA1/a.md) · [aqui mesmo](b.md#topo)\n'),
  })

  // O '#trecho' do link original não vai junto: o endereço do leitor (C-G3-4) não tem trecho
  // por nome e os ids do modo leitor (sec-<slug>, C-G3-1) não são os do outro programa; um
  // '#parte-2' colado no fim nunca levaria a lugar nenhum. O relatório conta o que mudou.
  it('o link para outra apostila usa só o endereço do leitor (sem o #trecho, com aviso); as ligações ficam no plano', async () => {
    const plan = await planUnitPackage(twoUnits(), { now: 0, etiquetaChave: 'k1' })
    const keys = plan.manifest.curso.structure.map((module) => module.units[0].apostilaKey)
    expect(keys).toEqual(['Apostila_RED_SA1_1_k1', 'Apostila_RED_SA2_1_k1'])
    const a = fileText(plan, 'conteudo/Apostila_RED_SA1_1_k1.md')
    expect(a).toContain(`[parte 2 da SA2](${unitHref('Apostila_RED_SA2_1_k1')})`)
    expect(a).not.toContain('#parte-2')
    const b = fileText(plan, 'conteudo/Apostila_RED_SA2_1_k1.md')
    expect(b).toContain(`[Voltar](${unitHref('Apostila_RED_SA1_1_k1')})`)
    expect(b).toContain(`[aqui mesmo](${unitHref('Apostila_RED_SA2_1_k1')})`)
    expect(b).not.toContain('#topo')
    const trechos = plan.report.avisos.filter((item) => item.codigo === 'link_trecho')
    expect(trechos.map((item) => [item.caminho, item.nivel])).toEqual([['SA1/a.md', 'info'], ['SA2/b.md', 'info']])
    expect(trechos[0].mensagem).toContain('"#parte-2"')
    expect(trechos[0].mensagem).toContain('abre essa apostila do começo')
    expect(plan.ligacoes).toEqual([
      { de: 'Apostila_RED_SA1_1_k1', para: 'Apostila_RED_SA2_1_k1' },
      { de: 'Apostila_RED_SA2_1_k1', para: 'Apostila_RED_SA1_1_k1' },
    ])
    expect(plan.report.contagens.ligacoes).toBe(2)
  })

  it('cada montagem ganha chaves novas (a etiqueta sai da hora), para reimportar sem renomear', async () => {
    const first = await planUnitPackage(twoUnits(), { now: Date.UTC(2027, 0, 10) })
    const second = await planUnitPackage(twoUnits(), { now: Date.UTC(2027, 0, 10) + 1 })
    const keysOf = (plan) => plan.manifest.curso.structure.map((module) => module.units[0].apostilaKey)
    expect(keysOf(first)[0]).toBe(`Apostila_RED_SA1_1_${Date.UTC(2027, 0, 10).toString(36)}`)
    expect(keysOf(first).some((key) => keysOf(second).includes(key))).toBe(false)
    // O link de cada montagem aponta para a unidade da mesma montagem.
    expect(fileText(second, `conteudo/${keysOf(second)[0]}.md`)).toContain(`unidade=${keysOf(second)[1]})`)
    await expect(planUnitPackage(twoUnits(), { etiquetaChave: 'com espaço' })).rejects.toThrow(TypeError)
  })
})

describe('[UC-PACOTE-005] pasta dentro de pasta, versões da apostila e material de apoio da equipe', () => {
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Redes de Computadores |\n| Sigla | RDX |\n'
  const converter = (calls) => async ({ html, caminho }) => {
    calls.push(caminho)
    return { markdown: `# ${/<title>([^<]*)/.exec(html)[1]}\n` }
  }

  it('ZIP com a pasta da unidade dentro de outra: desce até a pasta da unidade e lê a ficha', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'Pacote/RDX/FICHA_UC_RDX.md': enc(ficha),
      'Pacote/RDX/SA1_Cabos/apostila.md': enc('# Cabos\n'),
      'Pacote/RDX/SA2_Switch/apostila.md': enc('# Switch\n'),
    }, { name: 'pacote.zip' }), { now: 0 })
    expect(plan.report.origem.pastaRaiz).toBe('Pacote/RDX')
    expect(plan.manifest.curso).toMatchObject({ codigo: 'RDX', name: 'Redes de Computadores' })
    expect(plan.manifest.curso.structure.map((module) => [module.name, module.units.map((unit) => unit.name)])).toEqual([
      ['SA1 · Cabos', ['Cabos']], ['SA2 · Switch', ['Switch']],
    ])
    expect(codes(plan)).not.toContain('sem_ficha')
  })

  it('pastas de módulo dentro de uma pasta só ("U/SAs/SA1"): cada uma vira módulo', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/SAs/SA1/a.md': enc('# A\n'), 'U/SAs/SA2/b.md': enc('# B\n') }), { now: 0 })
    expect(plan.manifest.curso.structure.map((module) => module.name)).toEqual(['SA1 · A', 'SA2 · B'])
  })

  it('ZIP de uma pasta de módulo sozinha: a pasta continua sendo o módulo', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'SA3_Roteadores/apostila.md': enc('# Roteadores\n') }, { name: 'sa3.zip' }), { now: 0 })
    expect(plan.manifest.curso.structure.map((module) => module.name)).toEqual(['SA3 · Roteadores'])
    expect(codes(plan)).not.toContain('sem_modulos')
  })

  it('manifesto citando os caminhos com a pasta da unidade na frente (ZIP dentro de outra pasta)', async () => {
    const apostila = enc('# Cabos\n')
    const plan = await planUnitPackage(sourceFromMap({
      'Pacote/RDX/FICHA_UC_RDX.md': enc(ficha),
      'Pacote/RDX/SA1_Cabos/apostila.md': apostila,
      'Pacote/RDX/SHA256SUMS': enc(`${await sha256Hex(apostila)}  RDX/SA1_Cabos/apostila.md\n`),
    }), { now: 0 })
    expect(plan.report.manifesto).toMatchObject({ reconhecido: true, iguais: 1, diferentes: [], faltando: [] })
  })

  it('Markdown e HTML autocontido da mesma apostila: uma unidade só, sem o aviso falso de "só em HTML"', async () => {
    const files = {
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila_SA1.md': enc('# Cabos\n'),
      'U/SA1/apostila_SA1_autocontido.html': enc('<title>Cabos</title><h1>Cabos</h1>'),
    }
    const withoutConverter = await planUnitPackage(sourceFromMap(files), { now: 0 })
    expect(withoutConverter.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['Cabos'])
    expect(codes(withoutConverter)).not.toContain('html_sem_conversor')
    expect(withoutConverter.report.avisos.find((item) => item.codigo === 'html_ignorado')).toMatchObject({ nivel: 'info', caminho: 'SA1/apostila_SA1_autocontido.html' })
    const calls = []
    const withConverter = await planUnitPackage(sourceFromMap(files), { now: 0, convertHtml: converter(calls) })
    expect(calls).toEqual([])
    expect(withConverter.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['Cabos'])
  })

  it('HTML principal e HTML autocontido sem Markdown: converte só o principal', async () => {
    const files = {
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila.html': enc('<title>Cabos</title>'),
      'U/SA1/apostila-standalone.html': enc('<title>Cabos</title>'),
      'U/SA2/apostila_exemplo_v2_aluno.html': enc('<title>Programação</title>'),
      'U/SA2/apostila_exemplo_v2_professor.html': enc('<title>Programação (professor)</title>'),
    }
    const calls = []
    const plan = await planUnitPackage(sourceFromMap(files), { now: 0, convertHtml: converter(calls) })
    expect(calls).toEqual(['SA1/apostila.html', 'SA2/apostila_exemplo_v2_aluno.html'])
    expect(plan.manifest.curso.structure.map((module) => module.units.map((unit) => unit.name))).toEqual([['Cabos'], ['Programação']])
    expect(plan.report.avisos.find((item) => item.codigo === 'outra_versao')).toMatchObject({ nivel: 'info', caminho: 'SA1/apostila-standalone.html' })
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'apostila_exemplo_v2_professor.html.zip')).toMatchObject({ moduleId: 'RDX_SA2', hidden: true, name: 'Programação (Versão do professor)' })
    // Sem conversor e só em texto (paginaWeb: false), nenhuma apostila vira unidade e não sobra
    // nada para os alunos: a pasta é recusada (no_units), com o motivo de cada apostila no
    // relatório que vai junto do erro. (Com a página web, padrão desde a AG9c, as duas viram
    // unidade: ver unitPaginasWeb.test.js.)
    const semConversor = await planUnitPackage(sourceFromMap(files), { now: 0, convertHtml: null, paginaWeb: false }).catch((error) => error)
    expect(semConversor).toMatchObject({ code: 'no_units', message: expect.stringContaining('As 2 apostilas em HTML da pasta não puderam virar unidade') })
    expect(semConversor.report.avisos.filter((item) => item.codigo === 'html_sem_conversor')).toHaveLength(2)
  })

  it('HTML com outro nome e o mesmo título do Markdown é versão dele', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila.md': enc('# Cabos e conectores\n'),
      'U/SA1/SA1_material_completo.html': enc('<html><head><title>Página</title></head><body><h1>Cabos e Conectores</h1></body></html>'),
      'U/SA1/exercicios.html': enc('<h1>Exercícios</h1>'),
    }), { now: 0, convertHtml: null, paginaWeb: false })
    expect(plan.report.avisos.find((item) => item.codigo === 'html_ignorado')).toMatchObject({ caminho: 'SA1/SA1_material_completo.html' })
    // HTML com outro título continua sendo outra apostila.
    expect(plan.report.avisos.find((item) => item.codigo === 'html_sem_conversor')).toMatchObject({ caminho: 'SA1/exercicios.html' })
  })

  it('rubrica, gabarito e plano de aula na pasta da SA: Biblioteca escondida, nunca unidade do aluno', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila.md': enc('# Cabos\n\n[rubrica](RUBRICA_SA1.md)\n'),
      'U/SA1/RUBRICA_SA1.md': enc('# Rubrica da SA1\n'),
      'U/SA1/SA1_gabarito.pdf': enc('%PDF-1.4\n%%EOF\n'),
      'U/SA1/Plano de Aula 1.md': enc('# Plano\n'),
    }), { now: 0 })
    expect(plan.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['Cabos'])
    const byName = Object.fromEntries(plan.manifest.biblioteca.map((entry) => [entry.originalName, entry]))
    expect(byName['RUBRICA_SA1.md']).toMatchObject({ moduleId: 'RDX_SA1', hidden: true, name: 'RUBRICA SA1', description: 'Material de apoio da equipe; escondido dos alunos.' })
    expect(byName['SA1_gabarito.pdf']).toMatchObject({ moduleId: 'RDX_SA1', hidden: true })
    expect(byName['Plano de Aula 1.md']).toMatchObject({ hidden: true })
    expect(codes(plan).filter((code) => code === 'apoio_equipe')).toHaveLength(3)
    // O link da apostila para a rubrica escondida vira só texto.
    expect(fileText(plan, 'conteudo/Apostila_RDX_SA1_1_0.md')).toContain('\n\nrubrica\n')
  })
})

describe('[UC-PACOTE-005] contratos do código da importação', () => {
  const sources = () => nodeFs.readdirSync(here).filter((name) => /\.js$/.test(name) && !/\.test\.js$/.test(name))
    .map((name) => [name, nodeFs.readFileSync(nodePath.join(here, name), 'utf8')])

  it('sem cópia local de plural() e sem localeCompare (ordem e busca só pelo textSearch)', () => {
    const offenders = sources().filter(([, code]) => /function\s+plural\b|\bplural\(|localeCompare\(/.test(code)).map(([name]) => name)
    expect(offenders).toEqual([])
  })

  it('endereço de unidade só por unitHref (contrato C-G3-4)', () => {
    const offenders = sources().filter(([, code]) => /\/aluno\/modulos\?/.test(code)).map(([name]) => name)
    expect(offenders).toEqual([])
  })
})
