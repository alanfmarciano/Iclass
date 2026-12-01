// Fase 4, AG9c (apostila web isolada): o plano do pacote (ucPackagePlan.js, com
// unitPaginasWeb.js) guarda a apostila HTML rica como página web. Os casos da importação só
// em texto (AG9b, { paginaWeb: false }) seguem em ucPackagePlan.test.js e
// materialConverter.test.js. A entrega da página (rota /pagina-web/) está em
// test/backend/pagina-web.test.js.
import { describe, expect, it } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { planUnitPackage, reportToText, sourceFromMap } from './ucPackagePlan'
import { declaredItems, isRichHtml } from './unitPaginasWeb'
import { openZip } from './zipReader'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const REPO = nodePath.resolve(here, '../../../../..')
const FIXTURE = nodePath.join(REPO, 'test', 'fixtures', 'l4u', 'uc-exemplo')

const enc = (value) => new TextEncoder().encode(value)
const dec = (bytes) => new TextDecoder().decode(bytes)

// A pasta de exemplo como { 'uc-exemplo/caminho': bytes } (o CRLF de um checkout do Windows
// volta para LF nos arquivos sem byte 0, como em ucPackagePlan.test.js).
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

describe('[UC-MATERIAL-104] o critério da página web e os ids declarados', () => {
  it('rica: programa, estilo próprio, quadro, formulário ou evento; simples: só texto e imagem', () => {
    ;['<script>1</script>', '<link rel="stylesheet" href="a.css">', '<style>p{}</style>', '<iframe src="x.html"></iframe>', '<form><input></form>', '<button onclick="f()">x</button>', '<canvas></canvas>']
      .forEach((html) => expect(isRichHtml(`<h1>T</h1>${html}`)).toBe(true))
    ;['<title>Cabos</title>', '<h1>T</h1><p>texto <a href="b.html">b</a></p><img src="i.png" alt="">']
      .forEach((html) => expect(isRichHtml(html)).toBe(false))
  })

  it('declaredItems lê data-iclass-secao e data-iclass-atividade, sem repetir, e separa os ids fora do padrão', () => {
    const html = `<section data-iclass-secao="a">x</section><div data-iclass-secao='a'></div><p data-iclass-atividade=q.1></p><p data-iclass-secao="b c"></p><p data-iclass-atividade="${'x'.repeat(101)}"></p>`
    expect(declaredItems([html])).toEqual({ secoes: ['a'], atividades: ['q.1'], invalidos: ['b c', 'x'.repeat(101)] })
    const many = Array.from({ length: 250 }, (_, i) => `<p data-iclass-secao="s${i}"></p>`).join('')
    expect(declaredItems([many]).secoes).toHaveLength(200)
  })
})

// Fase 4, AG9c: a apostila HTML rica vira "página web" (o que o aluno abre por padrão, numa
// área protegida e sem internet); a conversão em texto do AG9b continua como "Versão em
// texto". Critério: a página tem programa, estilo próprio, quadro ou formulário (isRichHtml),
// ou o conversor não a leu, ou ele pediu para guardar a original; e o simulador com página.
// A página vai num ZIP de nome '<...>.pagina-web.zip' citado em unit.files (type
// 'pagina-web'), com a entrada e os ids que ela declara (data-iclass-secao/-atividade).
describe('[UC-MATERIAL-104] página web na importação (AG9c)', () => {
  const PAGINA = nodePath.join(REPO, 'test', 'fixtures', 'l4u', 'pagina-web-exemplo')
  const paginaExemplo = (prefix, entrada = 'index.html') => Object.fromEntries(['index.html', 'estilo.css', 'app.js', 'imagens/resistor.svg']
    .map((rel) => [`${prefix}${rel === 'index.html' ? entrada : rel}`, new Uint8Array(nodeFs.readFileSync(nodePath.join(PAGINA, ...rel.split('/'))))]))
  const pageFile = (plan, unit) => plan.files.find((file) => file.caminho === `midia/uploads/${unit.files[0].path.slice('/uploads/'.length)}`)
  const zipPaths = async (plan, unit) => (await openZip(new Blob([pageFile(plan, unit).data]))).files.map((file) => file.path).sort()
  const ficha = '# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Eletricidade |\n| Sigla | ELE |\n'

  it('a apostila HTML rica do exemplo vira página web, com o estilo, a imagem e o programa que ela usa; o texto continua', async () => {
    const plan = await planFixture()
    const [apostila, simulador] = plan.manifest.curso.structure[1].units
    expect(apostila).toMatchObject({ name: 'Variáveis e tipos de dados', apostilaKey: 'Apostila_LOGP_SA2_1_0' })
    expect(apostila.files).toEqual([{
      id: 'pw_Apostila_LOGP_SA2_1_0', name: 'Variáveis e tipos de dados (página web)', type: 'pagina-web',
      path: '/uploads/LOGP-sa-02-variaveis-e-tipos-apostila.pagina-web.zip', entrada: 'apostila.html', secoes: [], atividades: [],
    }])
    // O script do simulador que a página usa vai junto; a página do simulador (outra unidade,
    // que a página só cita por link) não.
    expect(await zipPaths(plan, apostila)).toEqual(['apostila.html', 'estilo.css', 'imagens/memoria.png', 'simuladores/conversor/app.js'])
    // A página vai como veio (byte a byte), com o script e o estilo.
    const zip = await openZip(new Blob([pageFile(plan, apostila).data]))
    const original = nodeFs.readFileSync(nodePath.join(FIXTURE, 'sa-02 Variáveis e tipos', 'apostila.html'))
    expect(Buffer.from(await zip.read(zip.files.find((file) => file.path === 'apostila.html'))).equals(original)).toBe(true)
    // A versão em texto (AG9b) continua.
    expect(fileText(plan, 'conteudo/Apostila_LOGP_SA2_1_0.md')).toContain('# Variáveis e tipos de dados')
    // O ZIP da página não vai para a Biblioteca (é da unidade) nem o ZIP escondido antigo.
    expect(plan.manifest.biblioteca.some((item) => /\.pagina-web\.zip$|^apostila\.html\.zip$/.test(item.originalName))).toBe(false)
    // O simulador com página vira unidade própria, só com a página (sem versão em texto).
    expect(simulador).toMatchObject({ name: 'Conversor de tipos', files: [expect.objectContaining({ type: 'pagina-web', entrada: 'index.html' })] })
    expect(await zipPaths(plan, simulador)).toEqual(['app.js', 'index.html'])
    expect(fileText(plan, `conteudo/${simulador.apostilaKey}.md`)).toContain('material interativo (página web)')
    expect(plan.manifest.biblioteca.some((item) => item.originalName === 'conversor.zip')).toBe(false)
    expect(plan.report.contagens).toMatchObject({ modulos: 2, unidades: 3, paginasWeb: 2 })
    expect(plan.report.paginasWeb.map((item) => item.origem)).toEqual(['sa-02 Variáveis e tipos/apostila.html', 'sa-02 Variáveis e tipos/simuladores/conversor/index.html'])
    expect(plan.report.avisos.filter((item) => item.codigo === 'pagina_web')).toHaveLength(2)
    // A apostila HTML simples da SA1 (sem programa nem estilo) continua ignorada: vale o .md.
    expect(plan.manifest.curso.structure[0].units.map((unit) => unit.files)).toEqual([[]])
    const text = reportToText(plan.report)
    expect(text).toContain('Páginas web (o aluno abre a página como ela é, numa área protegida, sem internet):')
  })

  it('a página web de exemplo (pagina-web-exemplo) entra inteira, com as seções e a atividade que ela declara', async () => {
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_ELE.md': enc(ficha), ...paginaExemplo('U/SA1_Ohm/') }), { now: 0 })
    const [unit] = plan.manifest.curso.structure[0].units
    expect(unit.name).toBe('Resistores e a lei de Ohm')
    expect(unit.files[0]).toMatchObject({ type: 'pagina-web', entrada: 'index.html', secoes: ['intro', 'formula', 'exercicio', 'fim'], atividades: ['ohm-1'] })
    expect(unit.files[0].path).toMatch(/^\/uploads\/[A-Za-z0-9._-]+\.pagina-web\.zip$/)
    expect(await zipPaths(plan, unit)).toEqual(['app.js', 'estilo.css', 'imagens/resistor.svg', 'index.html'])
    expect(codes(plan)).not.toContain('pagina_web_faltando')
    expect(codes(plan)).not.toContain('pagina_web_id')
  })

  it('sem o conversor, a apostila só em HTML vira unidade pela página web (antes a pasta era recusada)', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_RDX.md': enc(ficha),
      'U/SA1/apostila.html': enc('<title>Cabos</title>'),
      'U/SA2/app.html': enc('<title>Simulado</title><div id="app"></div><script src="app.js"></script>'),
      'U/SA2/app.js': enc('document.getElementById("app").textContent = "oi"'),
    }), { now: 0, convertHtml: null })
    const units = plan.manifest.curso.structure.map((module) => module.units)
    expect(units.map((list) => list.map((unit) => unit.name))).toEqual([['Cabos'], ['Simulado']])
    expect(await zipPaths(plan, units[1][0])).toEqual(['app.html', 'app.js'])
    // Sem texto: o leitor mostra só a página; o Markdown curto diz o que é.
    expect(fileText(plan, `conteudo/${units[1][0].apostilaKey}.md`)).toContain('material interativo (página web)')
    expect(codes(plan)).not.toContain('html_sem_conversor')
  })

  it('estilo e programa comuns numa pasta da raiz entram no ZIP da página, com a entrada no caminho certo', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'RED/FICHA_UC_RED.md': enc(ficha),
      'RED/index.html': enc('<link rel="stylesheet" href="assets/estilo.css"><title>Redes</title>'),
      'RED/assets/estilo.css': enc('body{background:url("fundo.png")}'),
      'RED/assets/fundo.png': PNG,
      'RED/assets/app.js': enc('import "./util.js"'),
      'RED/assets/util.js': enc('1'),
      'RED/assets/so-do-indice.css': enc('h1{}'),
      'RED/SA1/apostila.html': enc('<title>Cabos</title><link rel="stylesheet" href="../assets/estilo.css"><script type="module" src="../assets/app.js"></script><h1>Cabos</h1>'),
      'RED/SA2/apostila.md': enc('# Switch\n'),
    }), { now: 0, convertHtml: null })
    const [unit] = plan.manifest.curso.structure[0].units
    expect(unit.files[0].entrada).toBe('SA1/apostila.html')
    expect(await zipPaths(plan, unit)).toEqual(['SA1/apostila.html', 'assets/app.js', 'assets/estilo.css', 'assets/fundo.png', 'assets/util.js'])
    expect(plan.manifest.biblioteca.filter((item) => !item.hidden)).toEqual([])
  })

  it('o .md com uma versão HTML rica: a unidade é o texto do .md e ganha a página web da versão', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_ELE.md': enc(ficha),
      'U/SA1/apostila.md': enc('# Resistores\n\nTexto.\n'),
      // Mesmo nome com outra extensão: é versão do .md.
      ...paginaExemplo('U/SA1/', 'apostila.html'),
    }), { now: 0 })
    const [unit] = plan.manifest.curso.structure[0].units
    expect(plan.manifest.curso.structure[0].units).toHaveLength(1)
    expect(unit.name).toBe('Resistores')
    expect(fileText(plan, `conteudo/${unit.apostilaKey}.md`)).toBe('# Resistores\n\nTexto.\n')
    expect(unit.files[0]).toMatchObject({ type: 'pagina-web', entrada: 'apostila.html', atividades: ['ohm-1'] })
    expect(await zipPaths(plan, unit)).toEqual(['apostila.html', 'app.js', 'estilo.css', 'imagens/resistor.svg'])
    expect(plan.report.avisos.some((item) => item.caminho === 'SA1/apostila.html' && ['html_ignorado', 'outra_versao'].includes(item.codigo))).toBe(false)
  })

  it('ids fora do padrão e arquivo citado que falta viram aviso; a opção paginaWeb: false volta a só texto', async () => {
    const html = '<title>Quiz</title><h1>Quiz</h1><section data-iclass-secao="ok-1">a</section><section data-iclass-secao="com espaço">b</section><div data-iclass-atividade=\'q:1\'></div><script src="quiz.js"></script><img src="falta.png">'
    const map = { 'U/FICHA_UC_ELE.md': enc(ficha), 'U/SA1/quiz.html': enc(html), 'U/SA1/quiz.js': enc('1') }
    const plan = await planUnitPackage(sourceFromMap(map), { now: 0 })
    const [unit] = plan.manifest.curso.structure[0].units
    expect(unit.files[0]).toMatchObject({ secoes: ['ok-1'], atividades: ['q:1'] })
    expect(plan.report.avisos.find((item) => item.codigo === 'pagina_web_id').mensagem).toContain('"com espaço"')
    expect(plan.report.avisos.find((item) => item.codigo === 'pagina_web_faltando').mensagem).toContain('"falta.png"')
    const texto = await planUnitPackage(sourceFromMap(map), { now: 0, paginaWeb: false })
    expect(texto.manifest.curso.structure[0].units.every((item) => item.files.length === 0)).toBe(true)
    expect(texto.files.some((file) => file.caminho.endsWith('.pagina-web.zip'))).toBe(false)
  })

  it('página maior que o limite de um arquivo do pacote fica só com o texto, com aviso', async () => {
    const html = `<title>Grande</title><h1>Grande</h1><p>${'Texto da página. '.repeat(30)}</p><script src="app.js"></script>`
    const plan = await planUnitPackage(sourceFromMap({ 'U/FICHA_UC_ELE.md': enc(ficha), 'U/SA1/a.html': enc(html), 'U/SA1/app.js': enc('x'.repeat(5000)) }), { now: 0, limits: { maxEntryBytes: 3000 } })
    const [unit] = plan.manifest.curso.structure[0].units
    expect(unit.name).toBe('Grande')
    expect(unit.files).toEqual([])
    expect(plan.report.avisos.find((item) => item.codigo === 'pagina_web_grande').mensagem).toContain('a unidade ficou só com o texto')
  })
})

// Revisão do AG9c: cada ZIP só com a própria página. O material gerado por programa (uma
// apostila por pasta, com "Índice", "Anterior" e "Próximo", o PDF da apostila, imagens e um
// simulador embutido) não pode levar as outras apostilas para dentro do ZIP de cada unidade:
// o token de uma unidade liberada serviria a página de uma unidade bloqueada, e os ids de
// progresso das outras valeriam nesta.
describe('[UC-MATERIAL-104] cada página web só com o que é dela (revisão do AG9c)', () => {
  const pageFile = (plan, unit) => plan.files.find((file) => file.caminho === `midia/uploads/${unit.files[0].path.slice('/uploads/'.length)}`)
  const zipPaths = async (plan, unit) => (await openZip(new Blob([pageFile(plan, unit).data]))).files.map((file) => file.path).sort()
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9])
  const nav = (n) => `<nav><a href="../index.html">Índice</a> <a href="../SA${n - 1}/apostila.html">Anterior</a> <a href="../SA${n + 1}/apostila.html">Próximo</a> <a href="apostila.pdf">PDF</a></nav>`
  const sa = (n) => `<!doctype html><html><head><meta charset="utf-8"><title>Apostila ${n}</title><link rel="stylesheet" href="../assets/estilo.css"></head><body>${nav(n)}<h1>Apostila ${n}</h1><p>Texto da apostila ${n}.</p><img src="imagens/f${n}.png" alt="Figura ${n}"><iframe src="simuladores/sim${n}/index.html" title="Simulador"></iframe><section data-iclass-secao="s${n}">x</section><script src="../assets/app.js"></script><script>var proxima = "../SA${n + 1}/apostila.html"</script></body></html>`
  function pacoteGerado() {
    const map = {
      'U/index.html': enc('<title>Índice</title><a href="SA1/apostila.html">1</a><a href="SA2/apostila.html">2</a><a href="SA3/apostila.html">3</a>'),
      'U/assets/estilo.css': enc('body{color:#111} .x{background:url(fundo.png)}'),
      'U/assets/fundo.png': PNG,
      'U/assets/app.js': enc('console.log("ok")'),
    }
    for (const n of [1, 2, 3]) {
      map[`U/SA${n}/apostila.html`] = enc(sa(n))
      map[`U/SA${n}/apostila.pdf`] = enc('%PDF-1.4\n')
      map[`U/SA${n}/imagens/f${n}.png`] = PNG
      map[`U/SA${n}/simuladores/sim${n}/index.html`] = enc(`<title>Sim ${n}</title><script src="app.js"></script><button>x</button><section data-iclass-secao="sim-${n}"></section>`)
      map[`U/SA${n}/simuladores/sim${n}/app.js`] = enc('1')
    }
    return map
  }

  it('o "Anterior/Próximo", o índice e o simulador embutido não levam as outras apostilas para o ZIP; os ids são só da unidade', async () => {
    const plan = await planUnitPackage(sourceFromMap(pacoteGerado(), { name: 'U.zip' }), { now: 0, convertHtml: () => ({ markdown: '# T\n\ntexto\n' }) })
    const modules = plan.manifest.curso.structure
    expect(modules).toHaveLength(3)
    for (const [i, module] of modules.entries()) {
      const n = i + 1
      const [apostila, simulador] = module.units
      expect(await zipPaths(plan, apostila)).toEqual([`SA${n}/apostila.html`, `SA${n}/imagens/f${n}.png`, 'assets/app.js', 'assets/estilo.css', 'assets/fundo.png'])
      expect(apostila.files[0]).toMatchObject({ entrada: `SA${n}/apostila.html`, secoes: [`s${n}`], atividades: [] })
      // O simulador da pasta é outra unidade, com a página e os ids dele.
      expect(simulador.files[0]).toMatchObject({ entrada: 'index.html', secoes: [`sim-${n}`] })
      expect(await zipPaths(plan, simulador)).toEqual(['app.js', 'index.html'])
    }
    // O tamanho não cresce com o número de apostilas (antes, cada ZIP levava o pacote inteiro).
    const sizes = plan.files.filter((file) => /sa\d-apostila\.pagina-web\.zip$/.test(file.caminho)).map((file) => file.data.length)
    expect(Math.max(...sizes)).toBeLessThan(2000)
    // O PDF da apostila fica na Biblioteca do módulo, como antes da página web (o navegador
    // não abre PDF na área protegida).
    expect(plan.manifest.biblioteca.filter((item) => item.originalName === 'apostila.pdf')).toHaveLength(3)
    // O relatório explica os links que não abrem dentro da página e o quadro embutido.
    const avisos = plan.report.avisos.filter((item) => item.caminho === 'SA2/apostila.html')
    const links = avisos.find((item) => item.codigo === 'pagina_web_links')
    expect(links).toMatchObject({ nivel: 'info' })
    expect(links.mensagem).toContain('"../SA1/apostila.html", "../SA3/apostila.html", "apostila.pdf"')
    expect(links.mensagem).toContain('"../index.html"')
    expect(avisos.find((item) => item.codigo === 'pagina_web_quadro').mensagem).toContain('"simuladores/sim2/index.html"')
    expect(codes(plan)).not.toContain('pagina_web_faltando')
    // Sem plural local: "arquivos: 5".
    expect(avisos.find((item) => item.codigo === 'pagina_web').mensagem).toContain('(arquivos: 5)')
  })

  it('duas apostilas na mesma pasta: o link de uma para a outra não leva a outra junto', async () => {
    const pagina = (nome, outra, id) => enc(`<title>${nome}</title><h1>${nome}</h1><script src="comum.js"></script><a href="${outra}">outra</a><section data-iclass-atividade="${id}"></section>`)
    const plan = await planUnitPackage(sourceFromMap({
      'U/SA1/aula-a.html': pagina('Aula A', 'aula-b.html', 'a1'),
      'U/SA1/aula-b.html': pagina('Aula B', 'aula-a.html', 'b1'),
      'U/SA1/comum.js': enc('1'),
    }), { now: 0, convertHtml: null })
    const units = plan.manifest.curso.structure[0].units
    expect(units.map((unit) => unit.name)).toEqual(['Aula A', 'Aula B'])
    expect(await zipPaths(plan, units[0])).toEqual(['aula-a.html', 'comum.js'])
    expect(await zipPaths(plan, units[1])).toEqual(['aula-b.html', 'comum.js'])
    expect(units.map((unit) => unit.files[0].atividades)).toEqual([['a1'], ['b1']])
  })

  it('a página de uma pasta de imagens (que não vira unidade) entra pelo link, com os ids dela; o índice do módulo não', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/SA1/index.html': enc('<title>Índice</title><a href="apostila.html">Aula</a><section data-iclass-secao="indice"></section>'),
      'U/SA1/apostila.html': enc('<title>Aula</title><h1>Aula</h1><script>1</script><a href="imagens/detalhe.html">Detalhe</a><a href="index.html">Índice</a><section data-iclass-secao="p1"></section>'),
      'U/SA1/imagens/detalhe.html': enc('<title>Detalhe</title><section data-iclass-secao="p2"></section>'),
    }), { now: 0, convertHtml: null })
    const [unit, ...rest] = plan.manifest.curso.structure[0].units
    expect(rest).toEqual([])
    expect(await zipPaths(plan, unit)).toEqual(['apostila.html', 'imagens/detalhe.html'])
    expect(unit.files[0].secoes).toEqual(['p1', 'p2'])
  })
})

// docs/GUIA_MATERIAL_WEB.md: a árvore da seção 1 é aceita como o guia diz, e a página
// sozinha (sem a pasta do módulo) é recusada, como o guia avisa.
describe('[UC-MATERIAL-104] a pasta do guia do material web', () => {
  const PAGINA = nodePath.join(REPO, 'test', 'fixtures', 'l4u', 'pagina-web-exemplo')
  const exemplo = (rel) => new Uint8Array(nodeFs.readFileSync(nodePath.join(PAGINA, ...rel.split('/'))))
  const zipPaths = async (plan, unit) => {
    const file = plan.files.find((item) => item.caminho === `midia/uploads/${unit.files[0].path.slice('/uploads/'.length)}`)
    return (await openZip(new Blob([file.data]))).files.map((item) => item.path).sort()
  }

  it('a árvore do guia vira dois módulos, com a apostila, o simulador e a Biblioteca nos lugares certos', async () => {
    const map = {
      'minha-unidade/FICHA_UC_ABC.md': enc('# Ficha\n\n| Campo | Valor |\n|---|---|\n| Unidade Curricular | Eletricidade básica |\n| Sigla | ABC |\n'),
      'minha-unidade/index.html': enc('<title>Eletricidade</title><a href="SA1_Resistores/apostila.html">1</a>'),
      'minha-unidade/assets/fontes/texto.woff2': enc('wOF2'),
      'minha-unidade/SA1_Resistores/apostila.html': exemplo('index.html'),
      'minha-unidade/SA1_Resistores/estilo.css': exemplo('estilo.css'),
      'minha-unidade/SA1_Resistores/app.js': exemplo('app.js'),
      'minha-unidade/SA1_Resistores/imagens/resistor.svg': exemplo('imagens/resistor.svg'),
      'minha-unidade/SA1_Resistores/apostila.pdf': enc('%PDF-1.4\n'),
      'minha-unidade/SA1_Resistores/anexos/tabela.csv': enc('a;b\n1;2\n'),
      'minha-unidade/SA1_Resistores/simuladores/circuito/index.html': enc('<title>Circuito</title><script src="app.js"></script><button type="button">Ligar</button>'),
      'minha-unidade/SA1_Resistores/simuladores/circuito/app.js': enc('1'),
      'minha-unidade/SA1_Resistores/_professor/gabarito.md': enc('# Gabarito\n'),
      'minha-unidade/SA2_Lei_de_Ohm/apostila.html': enc('<title>Lei de Ohm</title><h1>Lei de Ohm</h1><p>V = R × I.</p><script>1</script>'),
    }
    const plan = await planUnitPackage(sourceFromMap(map, { name: 'minha-unidade.zip' }), { now: 0, convertHtml: () => ({ markdown: '# Texto\n\nConvertido.\n' }) })
    const modules = plan.manifest.curso.structure
    expect(modules).toHaveLength(2)
    const [apostila, simulador] = modules[0].units
    expect(apostila.files[0]).toMatchObject({ type: 'pagina-web', entrada: 'apostila.html', secoes: ['intro', 'formula', 'exercicio', 'fim'], atividades: ['ohm-1'] })
    expect(await zipPaths(plan, apostila)).toEqual(['apostila.html', 'app.js', 'estilo.css', 'imagens/resistor.svg'])
    expect(simulador.files[0]).toMatchObject({ type: 'pagina-web', entrada: 'index.html' })
    expect(modules[1].units[0].files[0]).toMatchObject({ type: 'pagina-web', entrada: 'apostila.html' })
    const biblioteca = plan.manifest.biblioteca.map((item) => item.originalName)
    expect(biblioteca).toEqual(expect.arrayContaining(['apostila.pdf', 'tabela.csv']))
  })

  it('a página sozinha, sem a pasta do módulo, é recusada (o guia avisa)', async () => {
    const map = { 'minha-apostila/index.html': exemplo('index.html'), 'minha-apostila/app.js': exemplo('app.js') }
    await expect(planUnitPackage(sourceFromMap(map, { name: 'x.zip' }), { now: 0 })).rejects.toMatchObject({ code: 'no_units' })
  })
})

