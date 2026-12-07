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
import { decodeText, planUnitPackage, reportToText, sourceFromMap } from './ucPackagePlan'
import { sha256HexSync } from './sha256'
import { markdownToHtml, roundTripSafe } from '../../../lib/contentMarkdown'
import { checkContentA11y } from '../../../lib/contentA11y'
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
// Um parágrafo de texto de verdade (bem mais que as 80 palavras da página interativa).
const LOREM = 'Um algoritmo é uma sequência finita de passos que resolve um problema. Nesta aula vamos escrever algoritmos em português estruturado, testar cada passo com valores de exemplo e depois passar o mesmo raciocínio para a linguagem de programação. Repare que cada passo precisa ser claro, sem duas leituras possíveis, e que o algoritmo sempre termina. Ao final, compare a sua solução com a de um colega e anote as diferenças que encontrar entre as duas versões, porque há mais de um caminho certo para o mesmo problema e cada um tem vantagens.'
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
      <body onload="alert(1)"><h1 onclick="x()">Título</h1><p>${LOREM}</p>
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
    // Campo, lista, caixa de texto, canvas e botão: partes interativas; a original fica guardada (plano).
    expect(result.guardarOriginal).toBe(true)
    expect(result.avisos.find((item) => item.codigo === 'conversao_interativo')).toMatchObject({ nivel: 'aviso', mensagem: expect.stringContaining(': 5.') })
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

// Os casos com { paginaWeb: false } conferem a importação só em texto (AG9b). Desde a AG9c a
// apostila HTML rica também é guardada como página web (o que o aluno abre por padrão), e a
// que o conversor não lê vira unidade pela página web em vez de ZIP escondido: esses casos
// estão em ucPackagePlan.test.js, no describe "[UC-MATERIAL-104]".
describe('[UC-PACOTE-005] o plano do pacote usa o conversor por padrão', () => {
  it('a apostila só em HTML vira unidade, com a imagem embutida no pacote e o relatório da conversão', async () => {
    const plan = await planUnitPackage(sourceFromMap(fixtureMap(), { name: 'uc-exemplo.zip' }), { now: 0, paginaWeb: false })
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
    }), { now: 0, paginaWeb: false })
    expect(plan.manifest.curso.structure[1].units).toEqual([])
    expect(plan.report.avisos.find((item) => item.codigo === 'conversao_falhou').mensagem).toContain('não tem texto')
    expect(plan.manifest.biblioteca.find((item) => item.originalName === 'app.html.zip')).toMatchObject({ moduleId: 'Z_SA2', hidden: true })
  })
})

// Ajuste 1 da revisão do AG9b: página interativa, endereço escrito com tab ou quebra de
// linha, caixas de destaque falsas, link com arquivo embutido e código com acentos trocados.
describe('[UC-PACOTE-005] conversor: página interativa, endereços e caixas (ajuste 1)', () => {
  const EXERCICIO = '<title>Exercícios interativos</title><h1>Exercícios interativos</h1><p>Clique para responder:</p><button onclick="responder()">Responder</button><div id="q"></div><script>render()</script>'
  const plan = (map, options = {}) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, enc(value)]))), { now: 0, ...options })

  it('página quase toda interativa (exercício montado por programa) não vira unidade quase vazia: o original fica no ZIP escondido', async () => {
    expect(() => convert(EXERCICIO)).toThrow(/quase toda interativa/)
    const result = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/a.md': '# A\n\nVeja os [exercícios](exercicios.html).\n', 'U/SA1/exercicios.html': EXERCICIO }, { paginaWeb: false })
    expect(result.manifest.curso.structure[0].units.map((unit) => unit.name)).toEqual(['A'])
    expect(result.manifest.biblioteca).toEqual([expect.objectContaining({ moduleId: 'Z_SA1', originalName: 'exercicios.html.zip', hidden: true })])
    expect(result.report.avisos.find((item) => item.codigo === 'conversao_falhou').mensagem).toContain('quase toda interativa')
  })

  it('página com texto e partes interativas vira unidade e a original também fica, escondida, para a equipe', async () => {
    const html = `<title>Exercícios</title><h1>Exercícios</h1><p>${LOREM}</p><p>Responda:</p><input type="text"><button onclick="c()">Conferir</button><script>c()</script>`
    const converted = convert(html)
    expect(converted.guardarOriginal).toBe(true)
    expect(converted.avisos.find((item) => item.codigo === 'conversao_removido').nivel).toBe('aviso')
    const result = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/a.md': '# A\n\nVeja os [exercícios](exercicios.html).\n', 'U/SA1/exercicios.html': html }, { paginaWeb: false })
    const units = result.manifest.curso.structure[0].units
    expect(units.map((unit) => unit.name)).toEqual(['A', 'Exercícios'])
    expect(result.manifest.biblioteca).toEqual([expect.objectContaining({ moduleId: 'Z_SA1', name: 'Exercícios (página original)', originalName: 'exercicios.html.zip', hidden: true })])
    expect(result.report.avisos.find((item) => item.codigo === 'html_original_guardado')).toMatchObject({ nivel: 'aviso', caminho: 'SA1/exercicios.html' })
    // O link da outra apostila continua levando à unidade (não ao ZIP escondido).
    expect(dec(result.files.find((file) => file.caminho === `conteudo/${units[0].apostilaKey}.md`).data)).toContain(`(${unitHref(units[1].apostilaKey)})`)
    // O ZIP leva a página como veio, com o botão e o script.
    const zip = result.files.find((file) => file.caminho.startsWith('midia/uploads/') && file.caminho.endsWith('.zip'))
    expect(dec(zip.data)).toContain('<button onclick="c()">Conferir</button>')
  })

  it('botão que só mostrava a resposta escondida e script solto (contador de visitas) não tornam a página interativa', () => {
    const result = convert(`<h1>Revisão</h1><p>Quanto é 6 x 7?</p><button onclick="mostrar()">Ver resposta</button><div id="r" style="display:none"><p>42</p></div><script>contar()</script>`)
    expect(result.guardarOriginal).toBe(false)
    expect(codes(result)).not.toContain('conversao_interativo')
    expect(result.avisos.find((item) => item.codigo === 'conversao_removido').nivel).toBe('info')
    expect(result.markdown).toContain('<summary>Mostrar conteúdo</summary>')
  })

  it('endereço com programa escrito com tab ou quebra de linha (java&#9;script:) não passa em link, iframe, imagem, vídeo nem áudio', () => {
    const result = convert(`<h1>Endereços</h1>
      <p><a href="java&#9;script:alert(1)">clique</a> e <a href=" &#1;javascript:alert(2)">outro</a> e <a href="https://exemplo.invalid/a&#10;b">site</a>.</p>
      <iframe src="java&#10;script:alert(3)" title="v"></iframe>
      <p><img src="java&#13;script:alert(5)" alt="Programa"></p>
      <video src="javascript:alert(4)" poster="java&#9;script:x"><source src="vbscript:y" type="video/mp4"><track src="javascript:z"></video>
      <audio src="audio/aula.mp3"></audio>
      <p><a href="file:///C:/Users/prof/aula.pdf">no computador</a></p>`)
    const md = result.markdown
    expect(md).not.toMatch(/script:|Conteúdo incorporado|Programa|file:/i)
    expect(md).toContain('clique e outro e [site](https://exemplo.invalid/ab).')
    expect(md).toContain('<audio src="audio/aula.mp3" controls')
    // O vídeo sem nenhum endereço que sobrou não fica como caixa vazia.
    expect(md).not.toMatch(/<video|<source|<track/)
    const fora = result.avisos.find((item) => item.codigo === 'conversao_removido').mensagem
    expect(fora).toContain('links com programa (javascript:): 2')
    expect(fora).toContain('endereços com programa em vídeo ou áudio: 4')
    expect(fora).toContain('links para o computador de quem fez a página (file:, blob:): 1')
    expect(markdownToHtml(md, { leitor: true })).not.toMatch(/script:/i)
  })

  it('caixas de destaque só pela classe inteira: "key-points", "success-story", "error-page-wrapper" e "info" com título não viram aviso', () => {
    const md = convert(`<h1>Caixas</h1>
      <div class="key-points"><p>Pontos principais da aula.</p></div>
      <div class="success-story"><p>Um aluno que se formou.</p></div>
      <div class="error-page-wrapper"><p>Página de erro.</p></div>
      <div class="info"><h3>Sobre o autor</h3><p>Professor de redes.</p></div>
      <div class="notification is-warning"><p>Prazo amanhã.</p></div>
      <div class="bs-callout bs-callout-info"><p>Leia antes.</p></div>
      <div class="tip-box"><p>Use atalhos.</p></div>
      <div class="box-dica"><p>Teste com valores pequenos.</p></div>
      <div data-callout="cuidado"><p>Alta tensão.</p></div>`).markdown
    expect(md).toContain('Pontos principais da aula.\n\nUm aluno que se formou.\n\nPágina de erro.\n\n### Sobre o autor\n\nProfessor de redes.')
    expect(md).toContain('> [!WARNING]\n> Prazo amanhã.')
    expect(md).toContain('> [!NOTE]\n> Leia antes.')
    expect(md).toContain('> [!TIP]\n> Use atalhos.')
    expect(md).toContain('> [!TIP]\n> Teste com valores pequenos.')
    expect(md).toContain('> [!CAUTION]\n> Alta tensão.')
    expect(md.match(/\[!/g)).toHaveLength(5)
  })

  it('link com arquivo embutido (data:) vira texto com aviso próprio, sem contar como link com programa', () => {
    const result = convert(`<h1>Anexo</h1><p>Baixe a <a href="data:application/pdf;base64,JVBERi0xLjQK">lista de exercícios</a>.</p>`)
    expect(result.markdown).toBe('# Anexo\n\nBaixe a lista de exercícios.\n')
    expect(result.avisos.find((item) => item.codigo === 'conversao_link_embutido')).toMatchObject({ nivel: 'aviso', mensagem: expect.stringContaining(': 1;') })
    expect(codes(result)).not.toContain('conversao_removido')
  })

  it('código com acentos trocados de propósito (exemplo de codificação) fica como está; na página toda trocada, é corrigido', () => {
    const exemplo = convert(`<h1>Codificação</h1><p>O "é" lido errado aparece como <code>${broken('é')}</code>.</p><pre><code>print("${broken('ação')}")</code></pre>`)
    expect(exemplo.markdown).toContain(`\`${broken('é')}\``)
    expect(exemplo.markdown).toContain(`print("${broken('ação')}")`)
    expect(codes(exemplo)).not.toContain('codificacao_trocada')
    const trocada = convert(`<h1>${broken('Funções')}</h1><p>Use <code>${broken('função()')}</code>.</p>`)
    expect(trocada.markdown).toBe('# Funções\n\nUse `função()`.\n')
    expect(codes(trocada)).toContain('codificacao_trocada')
  })

  it('pelo plano também: o exemplo de código fica como está, e a página toda trocada tem um aviso de acentos só', async () => {
    const exemplo = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/cod.html': `<title>Codificação</title><h1>Codificação</h1><p>O "é" lido errado aparece como <code>${broken('é')}</code>.</p>` })
    const key = exemplo.manifest.curso.structure[0].units[0].apostilaKey
    expect(dec(exemplo.files.find((file) => file.caminho === `conteudo/${key}.md`).data)).toContain(`\`${broken('é')}\``)
    expect(exemplo.report.avisos.map((item) => item.codigo)).not.toContain('codificacao_trocada')
    const trocada = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/f.html': `<title>${broken('Funções')}</title><h1>${broken('Funções')}</h1><p>Use <code>${broken('função()')}</code>.</p>` })
    expect(trocada.manifest.curso.structure[0].units[0].name).toBe('Funções')
    expect(dec(trocada.files.find((file) => file.caminho.startsWith('conteudo/')).data)).toBe('# Funções\n\nUse `função()`.\n')
    expect(trocada.report.avisos.filter((item) => item.codigo === 'codificacao_trocada')).toEqual([expect.objectContaining({ caminho: 'SA1/f.html', nivel: 'aviso' })])
  })
})

// Ajuste 2 da revisão do AG9b: os botões e campos da interface da página (menu, tema,
// Anterior/Próxima, busca, Copiar ao lado do código, Imprimir) não tornam a apostila
// interativa; a unidade cuja apostila HTML não virou unidade não fica vazia calada; o texto
// que explica a troca de acentos não é "consertado".
describe('[UC-PACOTE-005] conversor: interface da página, módulo vazio e acentos de exemplo (ajuste 2)', () => {
  const ABERTURA = '<h1>Apresentação</h1><p>Nesta situação de aprendizagem você vai montar uma rede pequena com dois computadores e um switch, e testar a comunicação entre eles.</p>'
  const plan = (map, options = {}) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, enc(value)]))), { now: 0, ...options })
  const interfaceOnly = (result) => {
    expect(result.guardarOriginal).toBe(false)
    expect(codes(result)).not.toContain('conversao_interativo')
    expect(result.avisos.filter((item) => item.codigo === 'conversao_removido').every((item) => item.nivel === 'info')).toBe(true)
  }

  it('abertura curta com o botão de tema no cabeçalho, ou com busca e Anterior/Próxima no menu, vira unidade', () => {
    const tema = convert(`<html><head><title>Intro</title></head><body><header><button id="tema">Tema escuro</button></header>${ABERTURA}<script>1</script></body></html>`)
    expect(tema.markdown).toContain('# Apresentação\n\nNesta situação de aprendizagem')
    interfaceOnly(tema)
    const menu = convert(`<nav><input type="search" placeholder="Buscar"><button>Anterior</button><button>Próxima</button></nav>${ABERTURA}`)
    expect(menu.markdown).toContain('# Apresentação')
    interfaceOnly(menu)
    // Fora do menu também: tema, impressão, fonte e busca pelo nome, pela classe ou pelo rótulo.
    const soltos = convert(`${ABERTURA}<p><button class="btn-print">Imprimir</button> <button aria-label="Aumentar fonte">A+</button> <input type="button" value="Modo escuro"> <input type="search"></p><div id="menu"></div><header><div id="busca"></div></header><script>1</script>`)
    interfaceOnly(soltos)
  })

  it('o botão Copiar ao lado do código não marca a página como interativa (o leitor já tem o próprio)', () => {
    const result = convert(`<nav><a href="../index.html">Índice</a></nav><h1>Laços</h1><p>${LOREM}</p><div class="code"><button class="copy">Copiar</button><pre><code class="language-python">for i in range(3):\n    print(i)</code></pre></div>`)
    expect(result.markdown).toContain('```python\nfor i in range(3):\n    print(i)\n```')
    expect(result.markdown).not.toMatch(/Copiar/)
    interfaceOnly(result)
  })

  it('só campo de resposta ou lugar que o script preenche recusa a página curta; um botão sozinho guarda a original', () => {
    const botao = convert(`${ABERTURA}<button onclick="conferir()">Conferir</button>`)
    expect(botao.markdown).toContain('# Apresentação')
    expect(botao.guardarOriginal).toBe(true)
    expect(() => convert(`${ABERTURA}<input type="text" name="resposta">`)).toThrow(/quase toda interativa/)
    // O script no <head> também conta para o lugar vazio que ele preenchia.
    expect(() => convert(`<html><head><script src="quiz.js"></script></head><body>${ABERTURA}<div id="quiz"></div></body></html>`)).toThrow(/quase toda interativa/)
  })

  it('pelo plano: a SA com a abertura curta e o botão de tema vira módulo com unidade, sem ZIP escondido', async () => {
    const result = await plan({
      'U/FICHA_UC_Z.md': 'Sigla: Z\n',
      'U/SA1/a.md': '# Primeira\n\nTexto.\n',
      'U/SA2/apostila.html': `<!doctype html><html><head><meta charset="utf-8"><title>Apresentação</title></head><body><header><button id="tema">Tema escuro</button></header>${ABERTURA}<script>1</script></body></html>`,
    })
    expect(result.manifest.curso.structure.map((module) => module.units.map((unit) => unit.name))).toEqual([['Primeira'], ['Apresentação']])
    expect(result.manifest.biblioteca).toEqual([])
    ;['conversao_falhou', 'conversao_interativo', 'html_original_guardado', 'modulo_sem_apostila'].forEach((codigo) => expect(result.report.avisos.map((item) => item.codigo)).not.toContain(codigo))
  })

  it('a SA cuja apostila HTML não virou unidade avisa que o módulo ficou vazio para os alunos', async () => {
    const result = await plan({
      'U/FICHA_UC_Z.md': 'Sigla: Z\n',
      'U/SA1/a.md': '# Primeira\n\nTexto.\n',
      'U/SA2/quiz.html': '<title>Quiz</title><h1>Quiz</h1><p>Responda:</p><div id="quiz"></div><script src="quiz.js"></script>',
    }, { paginaWeb: false })
    expect(result.manifest.curso.structure[1]).toMatchObject({ id: 'Z_SA2', units: [] })
    const vazio = result.report.avisos.find((item) => item.codigo === 'modulo_sem_apostila')
    expect(vazio).toMatchObject({ caminho: 'SA2', nivel: 'aviso' })
    expect(vazio.mensagem).toContain('tem apostila, mas nenhuma virou unidade de leitura')
    expect(vazio.mensagem).toContain('o módulo ficou vazio para os alunos')
    expect(vazio.mensagem).not.toContain('não tem apostila')
    expect(reportToText(result.report)).toContain('ficou vazio para os alunos')
  })

  it('a unidade cuja única apostila é montada por programa é recusada (nada para os alunos), com o motivo', async () => {
    const error = await plan({
      'U/FICHA_UC_Z.md': 'Sigla: Z\n',
      'U/SA1/apostila.html': '<html><head><title>App</title></head><body><div id="app"></div><script src="app.js"></script></body></html>',
      'U/SA1/app.js': 'x',
    }, { paginaWeb: false }).catch((caught) => caught)
    expect(error).toMatchObject({ code: 'no_units', message: expect.stringContaining('A apostila em HTML da pasta não pôde virar unidade') })
    expect(error.report.avisos.find((item) => item.codigo === 'conversao_falhou').mensagem).toContain('não tem texto')
    // Com um PDF para os alunos, a pasta entra (o módulo só com o arquivo para baixar).
    const comPdf = await plan({
      'U/FICHA_UC_Z.md': 'Sigla: Z\n',
      'U/SA1/apostila.html': '<html><head><title>App</title></head><body><div id="app"></div><script src="app.js"></script></body></html>',
      'U/SA1/anexos/lista.pdf': '%PDF-1.4\n',
    }, { paginaWeb: false })
    expect(comPdf.report.avisos.find((item) => item.codigo === 'modulo_sem_apostila').mensagem).toContain('o módulo entrou só com os arquivos para baixar (1 na Biblioteca dele).')
  })

  it('o texto que explica a troca de acentos (com o exemplo trocado) fica como está, com aviso de conferir', async () => {
    const html = `<h1>Codificação</h1><p>Quando o arquivo é relido errado, o "é" aparece como "${broken('é')}" e o "ç" como "${broken('ç')}".</p>`
    const result = convert(html)
    expect(result.markdown).toContain(`o "é" aparece como "${broken('é')}" e o "ç" como "${broken('ç')}".`)
    expect(codes(result)).toContain('codificacao_mista')
    expect(codes(result)).not.toContain('codificacao_trocada')
    // A página toda trocada (com um acento certo de uma entidade) continua corrigida.
    const toda = convert(`<h1>${broken('Informação')}</h1><p>${broken('Não é só a função')} &eacute; ${broken('ação')}.</p>`)
    expect(toda.markdown).toBe('# Informação\n\nNão é só a função é ação.\n')
    expect(codes(toda)).toContain('codificacao_trocada')
    // Pelo plano, numa apostila .md: o mesmo texto fica como está, com um aviso só.
    const md = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/a.md': `# Codificação\n\nO "é" aparece como "${broken('é')}" quando o arquivo é relido.\n` })
    expect(dec(md.files.find((file) => file.caminho.startsWith('conteudo/')).data)).toContain(`"${broken('é')}"`)
    expect(md.report.avisos.filter((item) => item.codigo.startsWith('codificacao'))).toEqual([expect.objectContaining({ codigo: 'codificacao_mista', caminho: 'SA1/a.md', nivel: 'aviso' })])
    // E pela página HTML no plano: o aviso do conversor, sem repetir o da leitura do arquivo.
    const pagina = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/cod.html': `<title>Codificação</title>${html}` })
    expect(pagina.report.avisos.filter((item) => item.codigo.startsWith('codificacao'))).toEqual([expect.objectContaining({ codigo: 'codificacao_mista', caminho: 'SA1/cod.html' })])
  })
})

// Ajuste 3 da revisão do AG9b: o parágrafo colado de um arquivo com os acentos trocados numa
// apostila que no resto está certa volta certo (trecho a trecho, sem estragar o texto que
// explica a troca nem o código); a troca é desfeita antes de procurar o menu e o rótulo das
// caixas; botão de resposta com cor do Bootstrap ou 'Executar' ao lado do código conta como
// do exercício; âncora vazia e script de fórmulas ou tema não recusam a página curta; o SVG
// extraído perde a animação que troca o endereço e o estilo que carrega arquivo de fora.
describe('[UC-PACOTE-005] conversor: acentos trocados só num trecho, ordem dos passos e interface (ajuste 3)', () => {
  const ABERTURA = '<h1>Apresentação</h1><p>Nesta situação de aprendizagem você vai montar uma rede pequena com dois computadores e um switch, e testar a comunicação entre eles.</p>'
  const plan = (map) => planUnitPackage(sourceFromMap(Object.fromEntries(Object.entries(map).map(([key, value]) => [key, enc(value)]))), { now: 0 })
  // Texto certo com bem mais acentos que o trecho colado (o caso em que a página não é toda trocada).
  const CERTO = `Esta apostila é sobre funções, laços, condições e decisões na programação de computadores. ${LOREM}`
  const COLADO = 'Não é só uma questão de ação: a função também decide o próximo passo.'
  const EXPLICA = `Quando o arquivo é relido errado, o "é" aparece como "${broken('é')}".`

  it('decodeText: numa apostila certa, o parágrafo colado de um arquivo trocado volta certo; a explicação e o código ficam', () => {
    const md = `# Introdução\n\n${CERTO}\n\n${broken(COLADO)}\n\n## ${broken('Seção trocada')}\n\n${EXPLICA}\n\nUse \`${broken('ação')}\` no exemplo.\n\n\`\`\`\n${broken('print("ação")')}\n\`\`\`\n`
    const result = decodeText(enc(md))
    expect(result).toMatchObject({ repaired: true, mixed: true })
    expect(result.text).toContain(`\n\n${COLADO}\n\n## Seção trocada\n\n${EXPLICA}\n\n`)
    expect(result.text).toContain(`Use \`${broken('ação')}\` no exemplo.`)
    expect(result.text).toContain(`\`\`\`\n${broken('print("ação")')}\n\`\`\``)
    // O parágrafo que fala da codificação fica como está, mesmo sem acento certo.
    const fala = decodeText(enc(`${CERTO}\n\n${broken('Exemplo em UTF-8 lido como Latin-1: ação')}\n`))
    expect(fala).toMatchObject({ repaired: false, mixed: true })
    // Só o exemplo entre aspas, sem parágrafo colado: nada muda.
    expect(decodeText(enc(`${CERTO}\n\n${EXPLICA}\n`))).toMatchObject({ repaired: false, mixed: true })
  })

  it('pelo plano (.md) e pelo conversor (HTML): o trecho colado é corrigido, com o aviso de acentos entre os avisos', async () => {
    const md = await plan({ 'U/FICHA_UC_Z.md': 'Sigla: Z\n', 'U/SA1/a.md': `# Introdução\n\n${CERTO}\n\n${broken(COLADO)}\n` })
    expect(dec(md.files.find((file) => file.caminho.startsWith('conteudo/')).data)).toContain(COLADO)
    expect(md.report.avisos.filter((item) => item.codigo.startsWith('codificacao'))).toEqual([expect.objectContaining({ codigo: 'codificacao_trocada', caminho: 'SA1/a.md', nivel: 'aviso' })])
    // Na seção "Avisos" do relatório, não em "Para saber".
    expect(reportToText(md.report)).toMatch(/\nAvisos\n(?:(?!\nPara saber\n)[\s\S])*SA1\/a\.md" tinha os acentos trocados/)
    const html = convert(`<h1>Introdução</h1><p>${CERTO}</p><p>${broken(COLADO)} <strong>${broken('Atenção')}</strong></p><p>${EXPLICA}</p><pre><code>${broken('print("ação")')}</code></pre>`)
    expect(html.markdown).toContain(`${COLADO} **Atenção**`)
    expect(html.markdown).toContain(EXPLICA)
    expect(html.markdown).toContain(broken('print("ação")'))
    expect(html.avisos.filter((item) => item.codigo.startsWith('codificacao'))).toEqual([
      expect.objectContaining({ codigo: 'codificacao_trocada', nivel: 'aviso' }),
      expect.objectContaining({ codigo: 'codificacao_mista', nivel: 'aviso' }),
    ])
  })

  it('na página toda trocada, o menu (« Índice | Próxima ») sai e o rótulo da caixa não se repete', () => {
    const page = broken(`<h1>Laços de repetição</h1><p><a href="../index.html">« Índice</a> | <a href="sa2.html">Próxima »</a></p><div class="alert alert-warning"><strong>Atenção:</strong> não esqueça de salvar.</div><p>Texto da explicação.</p>`)
    const result = convert(page)
    expect(result.markdown).toBe('# Laços de repetição\n\n> [!WARNING]\n> Não esqueça de salvar.\n\nTexto da explicação.\n')
    expect(codes(result)).toEqual(expect.arrayContaining(['conversao_navegacao', 'codificacao_trocada']))
    expect(result.relatorio.titulo).toBe('Laços de repetição')
  })

  it('botão de resposta com cor do Bootstrap ou "Executar" ao lado do código é do exercício (a original fica guardada)', () => {
    ;['<button class="btn btn-dark">Responder</button>', '<button class="btn btn-light">Ver</button>'].forEach((button) => {
      const result = convert(`<h1>Laços</h1><p>${LOREM}</p><p>${button}</p>`)
      expect(result.guardarOriginal).toBe(true)
      expect(codes(result)).toContain('conversao_interativo')
    })
    const executar = convert(`<h1>Laços</h1><p>${LOREM}</p><div><pre><code>print(1)</code></pre><button>Executar</button></div>`)
    expect(executar.guardarOriginal).toBe(true)
    // O ícone de copiar sem texto ao lado do código continua sendo da interface.
    expect(convert(`<h1>Laços</h1><p>${LOREM}</p><div><button aria-hidden="true"></button><pre><code>print(1)</code></pre></div>`).guardarOriginal).toBe(false)
  })

  it('âncora vazia de um link da página e script de fórmulas ou de tema não recusam a página curta', () => {
    const ancora = convert(`<html><head><script src="js/app.js"></script></head><body>${ABERTURA}<p><a href="#exemplo-1">Ver exemplo</a></p><div id="exemplo-1"></div><h2>Exemplo</h2><p>Ligue os cabos.</p></body></html>`)
    expect(ancora.markdown).toContain('# Apresentação')
    ;['<script src="https://cdn.invalid/mathjax/tex-chtml.js"></script>', '<script src="tema.js"></script>', '<script>document.documentElement.dataset.theme = localStorage.tema</script>'].forEach((script) => {
      const result = convert(`<html><head>${script}</head><body>${ABERTURA}<div id="exemplo-2"></div></body></html>`)
      expect(result.markdown).toContain('# Apresentação')
    })
    // O script que escreve na página continua recusando o lugar vazio que ele preenchia.
    expect(() => convert(`<html><head><script>document.getElementById('q').innerHTML = tema</script></head><body>${ABERTURA}<div id="q"></div></body></html>`)).toThrow(/quase toda interativa/)
  })

  it('o SVG extraído perde a animação que troca o endereço e o estilo que carrega arquivo de fora', () => {
    const result = convert(`<h1>Desenho</h1><p>${LOREM}</p><svg viewBox="0 0 10 10" aria-label="Seta"><style>@import url(http://mal.invalid/a.css); rect { fill: url(http://mal.invalid/f.svg#g); stroke: url(#ok) }</style><a href="#x"><set attributeName="href" to="javascript:alert(1)"/><animate attributeName="xlink:href" values="java&#9;script:alert(2)"/><rect width="10" height="10"><animate attributeName="width" values="5;10" dur="1s"/></rect></a></svg>`)
    const svg = dec(result.arquivos.find((file) => file.caminho.endsWith('.svg')).data)
    expect(svg).not.toMatch(/javascript|script:|<set|mal\.invalid|@import/i)
    expect(svg).toContain('attributeName="width"')
    expect(svg).toContain('url(#ok)')
  })
})

// Imagem decorativa da apostila HTML (fase 4, A4a, ajuste 2; CRIT-09, contrato C-CONTEUDO):
// a marca da página passa para a apostila convertida, que o leitor do aluno deixa calada e
// o verificador (contentA11y.js) não aponta; sem a marca, o alt vazio continua sendo imagem
// sem descrição, como na apostila .md.
describe('[UC-MATERIAL-001] conversor: a marca de imagem decorativa da página passa para a apostila', () => {
  const PAGINA = [
    `<h1>Cabos</h1><p>${LOREM}</p>`,
    '<p>Marcadas: <img src="imagens/borda.svg" alt="" role="presentation"> <img src="imagens/fundo.png" role="none" title="Fundo">',
    '<img src="imagens/icone.png" alt="Ícone" aria-hidden="true"> <span aria-hidden="true"><img src="imagens/seta.png" alt="Seta"></span>',
    `<img src="data:image/png;base64,${PNG_BASE64}" alt="" role="presentation"></p>`,
    '<p>Sem marca: <img src="imagens/vazio.png" alt=""> <img src="imagens/sem-alt.png"> <img src="imagens/rede.png" alt="Rede da escola" role="img"> <img src="imagens/mapa.png" title="Mapa do Brasil"></p>',
  ].join('\n')

  it('role="presentation" ou "none" e aria-hidden="true" (na imagem ou em volta) viram alt="" com role="presentation"', () => {
    const result = convert(PAGINA)
    const md = result.markdown
    for (const nome of ['imagens/borda.svg', 'imagens/fundo.png', 'imagens/icone.png', 'imagens/seta.png']) {
      expect(md, nome).toContain(`<img src="${nome}" alt="" role="presentation">`)
    }
    // A imagem embutida (data:) vira arquivo e continua com a marca.
    expect(md).toMatch(/<img src="imagens-embutidas\/imagem-[0-9a-f]{16}\.png" alt="" role="presentation">/)
    // Sem a marca, o alt vazio é imagem sem descrição (o Markdown de sempre); o role que não é
    // de decorativa sai; o title sozinho continua virando o alt.
    expect(md).toContain('![](imagens/vazio.png)')
    expect(md).toContain('![](imagens/sem-alt.png)')
    expect(md).toContain('![Rede da escola](imagens/rede.png)')
    expect(md).toContain('![Mapa do Brasil](imagens/mapa.png "Mapa do Brasil")')
    expect(md).not.toMatch(/role="(?:img|none)"|aria-hidden|title="Fundo"/)
    expect(result.relatorio.entrou.imagens).toBe(9)
    // O aviso conta só as duas sem descrição e diz como marcar a decorativa na origem.
    const aviso = result.avisos.find((item) => item.codigo === 'conversao_sem_alt')
    expect(aviso.mensagem).toMatch(/^Imagens sem texto alternativo: 2\. /)
    expect(aviso.mensagem).toContain('"Imagem sem descrição"')
    expect(aviso.mensagem).toContain('alt="" e role="presentation"')
    // No leitor do aluno, as marcadas ficam caladas e as duas sem descrição ganham o rótulo;
    // o verificador aponta só essas duas.
    const leitor = new DOMParser().parseFromString(markdownToHtml(md, { leitor: true }), 'text/html')
    expect(Array.from(leitor.querySelectorAll('img')).map((img) => img.getAttribute('alt'))).toEqual([
      '', '', '', '', '', 'Imagem sem descrição', 'Imagem sem descrição', 'Rede da escola', 'Mapa do Brasil',
    ])
    expect(checkContentA11y(md).map((item) => [item.tipo, item.trecho])).toEqual([
      ['imagem_sem_descricao', 'imagens/vazio.png'], ['imagem_sem_descricao', 'imagens/sem-alt.png'],
    ])
    // O texto convertido continua seguro para o editor visual.
    expect(roundTripSafe(md).seguro).toBe(true)
  })

  it('o SVG escrito na página com role="presentation" ou "none" sai, como o de aria-hidden; o que tem nome vira imagem', () => {
    const result = convert(`<h1>Desenho</h1><p>${LOREM}</p><svg role="presentation" viewBox="0 0 1 1"><rect width="1" height="1"/></svg><svg role="none"><circle r="1"/></svg><div aria-hidden="true"><svg><circle r="2"/></svg></div><svg aria-label="Seta"><path d="M0 0h1"/></svg>`)
    expect(result.arquivos).toHaveLength(1)
    expect(result.markdown).toMatch(/!\[Seta\]\(imagens-embutidas\/desenho-[0-9a-f]{16}\.svg\)/)
    expect(result.markdown).not.toContain('role=')
  })

  it('pelo plano do pacote, a marca chega à apostila importada com o caminho da imagem reescrito', async () => {
    const pagina = `<!doctype html><html><head><meta charset="utf-8"><title>Cabos</title></head><body><h1>Cabos</h1><p>${LOREM}</p><p><img src="imagens/borda.svg" alt="" role="presentation"> <img src="imagens/deco.png" alt=""></p></body></html>`
    const pasta = {
      'unidade/SA1/apostila.html': enc(pagina),
      'unidade/SA1/imagens/borda.svg': enc('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'),
      'unidade/SA1/imagens/deco.png': Uint8Array.from(atob(PNG_BASE64), (char) => char.charCodeAt(0)),
    }
    const plano = await planUnitPackage(sourceFromMap(pasta, { name: 'unidade.zip' }), { now: 0 })
    const md = dec(plano.files.find((file) => file.caminho.startsWith('conteudo/') && file.caminho.endsWith('.md')).data)
    expect(md).toMatch(/<img src="imagens\/[^"]*borda\.svg" alt="" role="presentation">/)
    expect(md).toMatch(/!\[\]\(imagens\/[^)]*deco\.png\)/)
    const leitor = new DOMParser().parseFromString(markdownToHtml(md, { leitor: true }), 'text/html')
    expect(Array.from(leitor.querySelectorAll('img')).map((img) => img.getAttribute('alt'))).toEqual(['', 'Imagem sem descrição'])
    expect(checkContentA11y(md).map((item) => item.tipo)).toEqual(['imagem_sem_descricao'])
  })
})

// Regra R8 do plano da fase 4: arquivo acima de 800 linhas não cresce. Os da importação
// nasceram abaixo disso e ficam abaixo (quem precisar de espaço extrai um módulo, como o
// materialCallouts.js e o unitHtmlApostilas.js).
describe('importação de material: tamanho dos arquivos (regra R8)', () => {
  it('nenhum arquivo da pasta importacao passa de 800 linhas', () => {
    const big = nodeFs.readdirSync(here).filter((name) => name.endsWith('.js'))
      .map((name) => [name, nodeFs.readFileSync(nodePath.join(here, name), 'utf8').split('\n').length - 1])
      .filter(([, lines]) => lines > 800)
    expect(big).toEqual([])
  })
})
