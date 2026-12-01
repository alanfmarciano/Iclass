// Importação de material de fora, parte 2 (fase 4, AG9b / G3-L1b): o conversor de apostila
// HTML para Markdown (materialConverter.js), que o plano do pacote de unidade usa por padrão.
// [UC-PACOTE-005] a apostila que só existe em HTML vira unidade de leitura sem levar nada que
//   rode programa (script, estilo, iframe, formulário, eventos on*), com as imagens embutidas
//   extraídas como arquivo, os caminhos relativos à pasta da página, as caixas de destaque
//   como avisos do leitor, o texto com acentos trocados corrigido e o relatório do que entrou
//   e do que ficou de fora.
import { afterEach, describe, expect, it, vi } from 'vitest'
import nodeFs from 'node:fs'
import nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertHtml, convertMaterialHtml } from './materialConverter'
import { planUnitPackage, reportToText, sourceFromMap } from './ucPackagePlan'
import { sha256HexSync } from './sha256'
import { markdownToHtml, roundTripSafe } from '../../../lib/contentMarkdown'
import { unitHref } from '../../student/unitLinks'

const here = nodePath.dirname(fileURLToPath(import.meta.url))
const FIXTURE = nodePath.resolve(here, '../../../../../test/fixtures/l4u/uc-exemplo')
const SA2_HTML = nodePath.join(FIXTURE, 'sa-02 Variáveis e tipos', 'apostila.html')

const enc = (value) => new TextEncoder().encode(value)
const dec = (bytes) => new TextDecoder().decode(bytes)
const codes = (result) => result.avisos.map((item) => item.codigo)
const convert = (html) => convertHtml({ html, caminho: 'SA1/apostila.html', ler: async () => null })
// UTF-8 relido como Latin-1 (montado aqui, para o arquivo não cair na varredura de
// test/backend/text-encoding.test.js).
const broken = (value) => new TextDecoder('windows-1252').decode(enc(value))
// PNG de 4x4 (o mesmo do HTML da unidade de exemplo).
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAGklEQVR4nGP4////lmBOCMkAZ/3//58BpwwAUEkgaSRcFRgAAAAASUVORK5CYII='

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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('[UC-PACOTE-005] conversor de apostila HTML (materialConverter.js)', () => {
  it('a apostila HTML da unidade de exemplo vira Markdown: título, tabela, código com a linguagem, aviso, imagens e links relativos', async () => {
    const html = nodeFs.readFileSync(SA2_HTML, 'utf8').replace(/\r\n/g, '\n')
    const result = await convertHtml({ html, caminho: 'sa-02 Variáveis e tipos/apostila.html', ler: async () => null })
    const md = result.markdown
    expect(md).toMatch(/^# Variáveis e tipos de dados\n/)
    expect(md).toContain('Uma **variável** guarda um valor')
    expect(md).toContain('| Tipo | Exemplo |\n| --- | --- |\n| int | `idade = 16` |')
    expect(md).toContain('```python\nnome = input("Seu nome: ")\nprint("Olá, " + nome)\n```')
    // A caixa com class="alerta" vira aviso de atenção, sem repetir o rótulo "Atenção:".
    expect(md).toContain('> [!WARNING]\n> Em Python o nome da variável não pode começar com número.')
    expect(md).toContain('![Caixas da memória com valores](imagens/memoria.png)')
    expect(md).toContain('[conversor de tipos](simuladores/conversor/index.html)')
    expect(md).toContain('[exercício](anexos/exercicio.py)')
    // O iframe vira um link; a navegação da página (Índice, Anterior) sai.
    expect(md).toContain('[Conteúdo incorporado na página original (abrir)](https://exemplo.invalid/video)')
    expect(md).not.toMatch(/Índice|Anterior/)
    expect(md).not.toMatch(/<script|<style|<iframe|onclick|style=|class=|<link/i)
    // A imagem escrita no HTML (data:) vira um arquivo, com o nome pelo sha256.
    expect(result.arquivos).toHaveLength(1)
    const [png] = result.arquivos
    expect(png.caminho).toBe(`imagens-embutidas/imagem-${sha256HexSync(png.data).slice(0, 16)}.png`)
    expect(Array.from(png.data.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
    expect(md).toContain(`![Imagem embutida no próprio HTML](${png.caminho})`)
    expect(codes(result)).toEqual(['conversao_removido', 'conversao_incorporado', 'conversao_imagens', 'conversao_avisos', 'conversao_navegacao'])
    expect(result.avisos.find((item) => item.codigo === 'conversao_removido').mensagem).toContain('scripts: 2')
    expect(result.avisos.find((item) => item.codigo === 'conversao_incorporado').nivel).toBe('aviso')
    expect(result.relatorio).toMatchObject({
      caminho: 'sa-02 Variáveis e tipos/apostila.html',
      titulo: 'Variáveis e tipos de dados',
      entrou: { titulos: 3, tabelas: 1, codigos: 1, imagens: 2, imagensExtraidas: 1, avisos: 1, linksIncorporados: 1 },
    })
    expect(result.relatorio.ficouDeFora).toEqual(expect.arrayContaining([{ item: 'scripts', quantidade: 2 }, { item: 'eventos (on...)', quantidade: 1 }]))
    // O Editor abre a apostila convertida no modo visual (nada se perde na ida e volta) e o
    // leitor mostra o aviso, a tabela com rolagem e o código realçado.
    expect(roundTripSafe(md).seguro).toBe(true)
    const leitor = markdownToHtml(md, { leitor: true })
    expect(leitor).toContain('aviso-atencao')
    expect(leitor).toContain('tabela-rolagem')
    expect(leitor).toContain('tk-')
  })

  it('nada que rode programa passa: script, style, iframe, object, embed, formulário, eventos on* e link javascript:', () => {
    const result = convert(`<html><head><style>body{display:none}</style><script>alert(1)</script><link rel="stylesheet" href="a.css"><base href="https://mal.invalid/"></head>
      <body onload="alert(1)"><h1 onclick="x()">Título</h1>
      <p style="color:red" class="fixed inset-0">Texto <a href="javascript:alert(1)">clique</a> e <a href=" JaVaScRiPt:alert(2)">outro</a>.</p>
      <p><img src="foto.png" alt="Foto" onerror="alert(1)"></p>
      <object data="javascript:alert(1)"></object><embed src="anexos/aula.pdf" title="Aula">
      <form action="https://mal.invalid"><label>Nome <input type="text" name="n"></label><select><option>a</option></select><textarea>x</textarea><button onclick="go()">Enviar</button></form>
      <svg viewBox="0 0 10 10" aria-label="Quadrado"><script>alert(1)</script><a href="https://mal.invalid"><rect width="10" height="10" onclick="x()"/></a><foreignObject><p>html</p></foreignObject></svg>
      <noscript><p>Ative o JavaScript</p></noscript><template><p>modelo</p></template><canvas></canvas>
      </body></html>`)
    const md = result.markdown
    expect(md).toContain('# Título')
    expect(md).toContain('Texto clique e outro.')
    expect(md).toContain('![Foto](foto.png)')
    expect(md).toContain('[Conteúdo incorporado: Aula](anexos/aula.pdf)')
    expect(md).toContain('Nome')
    expect(md).not.toMatch(/javascript|onerror|onclick|onload|<script|<style|<iframe|<object|<embed|<form|<input|<select|<textarea|<button|<svg|<canvas|<noscript|<template|style=|class=|Ative o JavaScript|modelo|Enviar/i)
    // O SVG vira arquivo de imagem, sem programa, sem eventos e sem endereço de fora.
    expect(result.arquivos).toHaveLength(1)
    const svg = dec(result.arquivos[0].data)
    expect(result.arquivos[0].caminho).toMatch(/^imagens-embutidas\/desenho-[0-9a-f]{16}\.svg$/)
    expect(svg).toContain('<rect')
    expect(svg).not.toMatch(/<script|onclick|mal\.invalid|foreignObject/i)
    expect(md).toContain(`![Quadrado](${result.arquivos[0].caminho})`)
    const fora = result.avisos.find((item) => item.codigo === 'conversao_removido').mensagem
    expect(fora).toMatch(/scripts: 3/)
    expect(fora).toMatch(/links com programa \(javascript:\): 2/)
    expect(fora).toMatch(/campos de formulário: 3/)
    expect(fora).toMatch(/botões: 1/)
    // O leitor também não recebe nada disso.
    expect(markdownToHtml(md, { leitor: true })).not.toMatch(/onerror|javascript:|<script/i)
  })

  it('imagens embutidas viram arquivo uma vez só; formato que a apostila não mostra, dado corrompido e endereço com programa ficam de fora; a da internet vai para o relatório', () => {
    const svgData = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="2"/></svg>')}`
    const result = convert(`<h1>Imagens</h1>
      <p><img src="data:image/png;base64,${PNG_BASE64}" alt="Um"> <img src="data:image/png;base64,${PNG_BASE64}" alt="De novo"></p>
      <p><img src="${svgData}" alt="Círculo"></p>
      <p><img src="data:image/bmp;base64,Qk0=" alt="BMP"> <img src="data:image/png;base64,AAAA" alt="Quebrada"> <img src="javascript:alert(1)" alt="Programa"></p>
      <p><img src="https://exemplo.invalid/foto.jpg" alt="Da internet"> <img data-src="imagens/tarde.png" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Preguiçosa"></p>
      <picture><source srcset="imagens/grande.webp 2x"><img alt="Sem src"></picture>`)
    expect(result.arquivos.map((file) => file.caminho)).toEqual([
      `imagens-embutidas/imagem-${sha256HexSync(result.arquivos[0].data).slice(0, 16)}.png`,
      `imagens-embutidas/imagem-${sha256HexSync(result.arquivos[1].data).slice(0, 16)}.svg`,
    ])
    expect(dec(result.arquivos[1].data)).not.toContain('onload')
    const md = result.markdown
    expect(md.match(/imagens-embutidas\/imagem-[0-9a-f]{16}\.png/g)).toHaveLength(2)
    expect(md).toContain('![Da internet](https://exemplo.invalid/foto.jpg)')
    expect(md).toContain('![Preguiçosa](imagens/tarde.png)')
    expect(md).toContain('![Sem src](imagens/grande.webp)')
    expect(md).not.toMatch(/BMP|Quebrada|Programa|data:/)
    expect(result.avisos.find((item) => item.codigo === 'conversao_imagem_invalida')).toMatchObject({ nivel: 'aviso', mensagem: expect.stringContaining(': 3;') })
    expect(result.avisos.find((item) => item.codigo === 'conversao_imagens').mensagem).toContain(': 2.')
    expect(result.relatorio.imagensExternas).toEqual(['https://exemplo.invalid/foto.jpg'])
    expect(result.relatorio.entrou.imagensExtraidas).toBe(3)
  })

  it('caixas de destaque viram avisos do leitor, pela classe, pelo papel ou pelo rótulo', () => {
    const md = convert(`<h1>Avisos</h1>
      <div class="alert alert-info"><strong>Dica:</strong> use <code>range()</code>.</div>
      <aside class="callout callout-warning"><h4>Atenção</h4><p>Salve antes.</p><ul><li>um</li><li>dois</li></ul></aside>
      <p class="importante">Entregue até sexta.</p>
      <div role="note">Leia o capítulo 2.</div>
      <div class="caixa-perigo">Não ligue o equipamento molhado.</div>
      <section class="info"><h2>Seção inteira</h2><p>Não é aviso.</p></section>
      <div class="box"><p>Caixa sem tipo.</p></div>`).markdown
    expect(md).toContain('> [!TIP]\n> Use `range()`.')
    expect(md).toContain('> [!WARNING]\n> Salve antes.\n>\n> - um\n> - dois')
    expect(md).toContain('> [!IMPORTANT]\n> Entregue até sexta.')
    expect(md).toContain('> [!NOTE]\n> Leia o capítulo 2.')
    expect(md).toContain('> [!CAUTION]\n> Não ligue o equipamento molhado.')
    expect(md).toContain('> [!NOTE]\n> Caixa sem tipo.')
    expect(md).toContain('## Seção inteira\n\nNão é aviso.')
    const leitor = markdownToHtml(md, { leitor: true })
    ;['aviso-dica', 'aviso-atencao', 'aviso-importante', 'aviso-nota', 'aviso-cuidado'].forEach((name) => expect(leitor).toContain(name))
  })

  it('caixas da página saem sem grudar as linhas; tabela de layout sai; cabeçalho no <tbody> vira cabeçalho; célula mesclada fica em HTML, com aviso', () => {
    const result = convert(`<div class="container"><header><h1>Página</h1><p>Aula 3</p></header>
      <div><div>linha 1</div><div>linha <span style="color:red">2</span></div></div>
      <p>Texto <font face="Arial">antigo</font><o:p></o:p> e <i class="fa fa-star"></i>fim.</p>
      <ul><li><div>item com div</div><div>segunda linha</div></li><li><input type="checkbox" checked> feito</li></ul>
      <table class="tabela" style="width:100%"><tbody><tr><th>Nome</th><th style="text-align:center">Valor</th></tr><tr><td><p>a</p><p>b</p></td><td>1</td></tr></tbody></table>
      <table><tr><td colspan="2" class="x" style="color:red">mesclada</td></tr><tr><td>1</td><td>2</td></tr></table>
      <table><tr><td><h3>Layout</h3><p>conteúdo da tabela de layout</p></td></tr></table>
      <figure><img src="imagens/a.png" alt="A"><figcaption>Figura 1 — legenda</figcaption></figure></div>`)
    const md = result.markdown
    expect(md).toContain('# Página\n\nAula 3\n\nlinha 1\n\nlinha 2\n\nTexto antigo e fim.')
    expect(md).toContain('- item com div<br>segunda linha\n- [x] feito')
    expect(md).toContain('| Nome | Valor |\n| --- | :---: |\n| a<br>b | 1 |')
    expect(md).toContain('<table><tbody><tr><td colspan="2">mesclada</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>')
    expect(md).toContain('### Layout\n\nconteúdo da tabela de layout')
    expect(md).toContain('![A](imagens/a.png)\n\n*Figura 1 — legenda*')
    expect(md).not.toMatch(/<div|<span|<font|o:p|class=|style=/)
    expect(result.avisos.find((item) => item.codigo === 'conversao_tabela_html').mensagem).toContain(': 1.')
  })

  it('código: a linguagem vem das classes (language-, lang-, sourceCode, hljs, brush) e as linhas com <br> ou <div> ficam', () => {
    const md = convert(`<h1>Código</h1>
      <div class="sourceCode"><pre class="sourceCode python"><code class="sourceCode python"><span class="kw">for</span> i <span class="kw">in</span> range(3):
    print(i)</code></pre></div>
      <pre><code class="hljs language-js"><span class="hljs-keyword">const</span> x = 1<br>let y = 2</code></pre>
      <pre class="brush: sql;">SELECT 1</pre>
      <pre><code class="lang-c"><div>int a;</div><div>int b;</div></code></pre>
      <pre>sem linguagem</pre>`).markdown
    expect(md).toContain('```python\nfor i in range(3):\n    print(i)\n```')
    expect(md).toContain('```js\nconst x = 1\nlet y = 2\n```')
    expect(md).toContain('```sql\nSELECT 1\n```')
    expect(md).toContain('```c\nint a;\nint b;\n```')
    expect(md).toContain('```\nsem linguagem\n```')
  })

  it('link para um trecho da página vai para o id que o leitor dá ao título (sec-<slug>, -2 na repetição)', () => {
    const result = convert(`<h1 id="topo">Laços</h1>
      <p><a href="#parte2">Parte 2</a>, <a href="#rep">repetido</a>, <a href="#dentro">dentro</a>, <a href="#nada">perdido</a> e <a href="#">vazio</a>.</p>
      <section id="parte2"><h2>Parte 2: Laços</h2><p>Texto <a name="dentro"></a>com âncora.</p></section>
      <h2>Exemplo</h2><h2 id="rep">Exemplo</h2>`)
    const md = result.markdown
    expect(md).toContain('[Parte 2](#sec-parte-2-lacos), [repetido](#sec-exemplo-2), [dentro](#sec-parte-2-lacos), perdido e vazio.')
    // Os ids batem com os que o leitor dá aos títulos.
    const leitor = markdownToHtml(md, { leitor: true })
    ;['sec-parte-2-lacos', 'sec-exemplo-2'].forEach((id) => expect(leitor).toContain(`id="${id}"`))
    expect(result.avisos.find((item) => item.codigo === 'conversao_link_interno').mensagem).toContain(': 1;')
  })

  it('acentos trocados (UTF-8 relido como Latin-1, também em entidades) voltam certos, com aviso; bytes em Windows-1252 são lidos', () => {
    const entities = [...broken('Função')].map((char) => `&#${char.codePointAt(0)};`).join('')
    const result = convert(`<h1>${broken('Programação')}</h1><p>${entities} e <img src="a.png" alt="${broken('Ilustração')}"></p>`)
    expect(result.markdown).toBe('# Programação\n\nFunção e ![Ilustração](a.png)\n')
    expect(result.avisos.find((item) => item.codigo === 'codificacao_trocada')).toMatchObject({ nivel: 'aviso' })
    const legacy = convertMaterialHtml(new Uint8Array([0x3c, 0x70, 0x3e, 0x41, 0xe7, 0xe3, 0x6f, 0x3c, 0x2f, 0x70, 0x3e]))
    expect(legacy.markdown).toBe('Ação\n')
    expect(codes(legacy)).toContain('codificacao')
  })

  it('o que a página escondia vai para "Mostrar conteúdo"; o menu e os links "Voltar ao índice" e "Próxima" saem', () => {
    const result = convert(`<nav><a href="index.html">Início</a> <a href="sa1.html">SA1</a></nav><h1>Exercícios</h1>
      <p>Quanto é 6 x 7?</p><div hidden><p>Resposta: 42</p></div><span style="display: none">escondido</span>
      <p><a href="../index.html">← Voltar ao índice</a> | <a href="../SA2/apostila.html">Próxima →</a></p>
      <p>Volte ao <a href="#topo">topo</a> quando quiser.</p>`)
    expect(result.markdown).toBe('# Exercícios\n\nQuanto é 6 x 7?\n\n<details>\n<summary>Mostrar conteúdo</summary>\n\nResposta: 42\n\n</details>\n\nVolte ao topo quando quiser.\n')
    expect(result.avisos.find((item) => item.codigo === 'conversao_navegacao').mensagem).toContain(': 2.')
    expect(codes(result)).toContain('conversao_escondido')
  })

  it('página sem texto (montada por programa) e ambiente sem DOMParser: erro, para o plano guardar a apostila como veio', () => {
    expect(() => convert('<div id="app"></div><script src="app.js"></script>')).toThrow(/não tem texto/)
    vi.stubGlobal('DOMParser', undefined)
    expect(() => convert('<h1>Oi</h1>')).toThrow(/não lê páginas HTML/)
  })
})

describe('[UC-PACOTE-005] o plano do pacote usa o conversor por padrão', () => {
  it('a apostila só em HTML vira unidade, com a imagem embutida no pacote e o relatório da conversão', async () => {
    const plan = await planUnitPackage(sourceFromMap(fixtureMap(), { name: 'uc-exemplo.zip' }), { now: 0 })
    const sa2 = plan.manifest.curso.structure[1]
    expect(sa2.units).toEqual([{ id: '1', name: 'Variáveis e tipos de dados', apostilaKey: 'Apostila_LOGP_SA2_1_0', files: [] }])
    expect(plan.manifest.biblioteca.some((item) => item.originalName === 'apostila.html.zip')).toBe(false)
    const embedded = plan.files.filter((file) => /^midia\/imagens\/logp\/sa-02-variaveis-e-tipos\/imagens-embutidas\/imagem-[0-9a-f]{16}\.png$/.test(file.caminho))
    expect(embedded).toHaveLength(1)
    const md = dec(plan.files.find((file) => file.caminho === 'conteudo/Apostila_LOGP_SA2_1_0.md').data)
    expect(md).toContain(`](${embedded[0].caminho.slice('midia/'.length)})`)
    expect(md).toContain('](imagens/logp/sa-02-variaveis-e-tipos/imagens/memoria.png)')
    expect(md).toContain('> [!WARNING]')
    // O simulador está escondido dos alunos: o link vira só texto.
    expect(md).toContain('Teste o conversor de tipos e faça o')
    expect(dec(plan.files.find((file) => file.caminho === 'conteudo/Apostila_LOGP_SA1_1_0.md').data)).toContain(`(${unitHref('Apostila_LOGP_SA2_1_0')})`)
    const codigos = plan.report.avisos.map((item) => item.codigo)
    expect(codigos).toEqual(expect.arrayContaining(['html_convertido', 'conversao_removido', 'conversao_imagens']))
    expect(codigos).not.toContain('html_sem_conversor')
    // Os avisos do conversor dizem de qual apostila são.
    expect(plan.report.avisos.find((item) => item.codigo === 'conversao_removido')).toMatchObject({ caminho: 'sa-02 Variáveis e tipos/apostila.html', mensagem: expect.stringMatching(/^sa-02 Variáveis e tipos\/apostila\.html: Tirado da página/) })
    expect(plan.report.conversoes).toEqual([expect.objectContaining({ caminho: 'sa-02 Variáveis e tipos/apostila.html', titulo: 'Variáveis e tipos de dados' })])
    // O estilo da página não vai para o curso (fica no relatório).
    expect(plan.report.foraDoPacote.map((item) => item.caminho)).toContain('sa-02 Variáveis e tipos/estilo.css')
    const text = reportToText(plan.report)
    expect(text).toContain('Apostilas convertidas de HTML')
    expect(text).toMatch(/Entrou: títulos: 3; parágrafos: \d+; tabelas: 1; blocos de código: 1; imagens: 2 \(escritas no HTML: 1\); avisos: 1\./)
  })

  it('HTML que o conversor não lê (página montada por programa): a apostila vai como ZIP escondido, com o motivo', async () => {
    const plan = await planUnitPackage(sourceFromMap({
      'U/FICHA_UC_Z.md': enc('Sigla: Z\n'),
      'U/SA1/apostila.md': enc('# A\n'),
      'U/SA2/app.html': enc('<title>Simulado</title><div id="app"></div><script src="app.js"></script>'),
    }), { now: 0 })
    expect(plan.manifest.curso.structure[1].units).toEqual([])
    expect(plan.report.avisos.find((item) => item.codigo === 'conversao_falhou').mensagem).toContain('não tem texto')
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'app.html.zip')).toMatchObject({ moduleId: 'Z_SA2', hidden: true })
  })
})
