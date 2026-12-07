import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { A11Y_TIPOS, ROTULO_IMAGEM_SEM_DESCRICAO, altLooksLikeFileName, checkContentA11y, imageTextAlternative, isDecorativeImage } from './contentA11y'
import { planUnitPackage, sourceFromMap } from '../features/admin/importacao/ucPackagePlan'
import { markdownToHtml } from './contentMarkdown'

// Verificador de acessibilidade da apostila (fase 4, A4a; CRIT-09, G2-S11 do desenho,
// contrato C-CONTEUDO): checkContentA11y(texto, opções) => [{ tipo, mensagem, trecho, linha }].

const tipos = (achados) => achados.map((item) => item.tipo)

function parse(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

describe('[UC-MATERIAL-001] verificador de acessibilidade: imagens', () => {
  it('imagem sem descrição no Markdown e no HTML (sem alt, alt vazio, alt só com espaço)', () => {
    const texto = [
      '# Aula',
      '',
      '![](imagens/foto.png)',
      '',
      'Antes <img src="imagens/sem-alt.png"> e <img src="imagens/vazio.png" alt=""> e <img src="imagens/espaco.png" alt="  ">.',
    ].join('\n')
    const achados = checkContentA11y(texto)
    expect(achados).toEqual([
      { tipo: 'imagem_sem_descricao', mensagem: expect.stringContaining('Imagem sem descrição.'), trecho: 'imagens/foto.png', linha: 3 },
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/sem-alt.png', linha: 5 },
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/vazio.png', linha: 5 },
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/espaco.png', linha: 5 },
    ])
    expect(achados[0].mensagem).toMatch(/leitor de tela/)
    expect(achados[0].mensagem).toMatch(/decorativa/)
  })

  it('a imagem marcada como decorativa (alt vazio com role="presentation", role="none" ou aria-hidden="true") não conta', () => {
    const texto = [
      '<img src="imagens/borda.svg" alt="" role="presentation">',
      '<img src="imagens/fundo.png" alt="" role="none">',
      '<img src="imagens/icone.png" alt="" aria-hidden="true">',
      '<img src="imagens/sem-alt.png" role="Presentation">',
      '<img src="imagens/com-nome.png" aria-label="Mapa do Brasil">',
    ].join('\n')
    expect(checkContentA11y(texto)).toEqual([])
    const img = parse('<img src="a.png" alt="" role="presentation none">').querySelector('img')
    expect(isDecorativeImage(img)).toBe(true)
    expect(isDecorativeImage(parse('<img src="a.png" alt="">').querySelector('img'))).toBe(false)
    expect(isDecorativeImage(parse('<img src="a.png" alt="" aria-hidden="false">').querySelector('img'))).toBe(false)
    expect(isDecorativeImage(parse('<img src="a.png" alt="" role="img">').querySelector('img'))).toBe(false)
    expect(isDecorativeImage(null)).toBe(false)
  })

  it('descrição que é nome de arquivo: IMG_2031.jpg, foto1.png, o nome da câmera, da captura de tela e o do próprio arquivo', () => {
    const casos = [
      ['IMG_2031.jpg', 'imagens/a.jpg'],
      ['foto1.png', 'imagens/b.png'],
      ['imagens/mapa.SVG', 'imagens/c.svg'],
      ['IMG_2031', 'imagens/d.jpg'],
      ['DSC-0042', 'imagens/e.jpg'],
      ['PXL_20240101_123456', 'imagens/f.jpg'],
      ['image001', 'imagens/g.png'],
      ['Screenshot 2024-01-01 at 10.22.33', 'imagens/h.png'],
      ['Captura de Tela 2024-01-01 às 10.22.33', 'imagens/i.png'],
      ['WhatsApp Image 2024-01-01 at 10.22.33 (1)', 'imagens/j.jpeg'],
      ['Imagem do WhatsApp de 2024-01-01 à(s) 10.22.33', 'imagens/k.jpeg'],
      ['Screenshot', 'imagens/l.png'],
      ['grafico-vendas', 'imagens/grafico-vendas.png'],
      ['Foto 1.png', 'imagens/Foto%201.png'],
      ['IMG-20240101-WA0001', 'imagens/m.jpg'],
      ['image (1)', 'imagens/n.png'],
      ['IMG_2031 (2)', 'imagens/o.jpg'],
      ['Screenshot_20240101-102233_Chrome', 'imagens/p.png'],
      ['Screen Shot 2020-01-01 at 10.22.33 AM', 'imagens/q.png'],
      ['WhatsApp Image 2024-01-01 at 10.22.33_a1b2c3d4', 'imagens/r.jpg'],
      ['Imagem do WhatsApp de 2024-01-01 à(s) 10.22.33_1a2b3c4d', 'imagens/s.jpg'],
      ['C:\\Users\\ana\\Pictures\\mapa.png', 'imagens/t.png'],
    ]
    for (const [alt, src] of casos) expect(altLooksLikeFileName(alt, src), alt).toBe(true)
    const descricoes = [
      ['Gráfico das vendas de 2024', 'imagens/vendas.png'],
      ['Arquitetura de von Neumann', 'imagens/futec/cap1/von-neumann.svg'],
      ['Captura de tela do painel de controle', 'imagens/painel.png'],
      ['Node.js no terminal', 'imagens/node.png'],
      ['Versão 2.0 do sistema', 'imagens/sistema.png'],
      ['Foto da turma no laboratório', 'imagens/foto1.png'],
      ['Imagem do WhatsApp com o recado da turma', 'imagens/recado.png'],
      ['Screenshot as seen on the lab screen', 'imagens/lab.png'],
      // Dois-pontos, aspas e espaço antes do ponto não aparecem em nome de arquivo; frase
      // comprida também não é nome de arquivo, mesmo terminando em '.png'.
      ['Figura 1: logo da escola.png', 'imagens/logo.png'],
      ['Ícone do formato "PNG" ao lado de .png', 'imagens/icone.png'],
      ['Logo no formato .png', 'imagens/logo2.png'],
      [`${'Tela do sistema com o menu aberto e o botão de salvar em destaque, '.repeat(2)}como em tela.png`, 'imagens/tela.png'],
      ['Foto 1', 'imagens/u.png'],
      ['Imagem', 'imagens/v.png'],
    ]
    for (const [alt, src] of descricoes) expect(altLooksLikeFileName(alt, src), alt).toBe(false)

    const achados = checkContentA11y('![IMG_2031.jpg](imagens/IMG_2031.jpg)\n\n![Mapa do Brasil](imagens/mapa.png)\n\n<img src="imagens/foto1.png" alt="foto1">')
    expect(achados).toEqual([
      { tipo: 'imagem_nome_arquivo', mensagem: 'A descrição da imagem é o nome do arquivo ("IMG_2031.jpg"). Escreva no lugar dela uma frase que diga o que a imagem mostra.', trecho: 'imagens/IMG_2031.jpg', linha: 1 },
      { tipo: 'imagem_nome_arquivo', mensagem: expect.stringContaining('("foto1")'), trecho: 'imagens/foto1.png', linha: 5 },
    ])
  })

  // O Editor escreve '![<nome do arquivo>](<endereço>)' e o servidor guarda a imagem com outro
  // nome (adminUploads.js: '<tempo>-<número>.<extensão>'): a descrição é o nome que o arquivo
  // tinha no computador ou no celular de quem enviou, com espaço, parêntese e acento.
  it('o nome de arquivo de verdade, como o Editor escreve, com o endereço que o servidor dá ao arquivo', () => {
    const nomes = [
      'Captura de Tela 2024-01-01 às 10.22.33.png',
      'Screenshot 2024-01-01 at 10.22.33.png',
      'WhatsApp Image 2024-01-01 at 10.22.33.jpeg',
      'WhatsApp Image 2024-01-01 at 10.22.33_a1b2c3d4.jpg',
      'Imagem do WhatsApp de 2024-01-01 à(s) 10.22.33_a1b2c3d4.jpg',
      'Captura de tela 2024-01-01 102233.png',
      'Foto 1.png',
      'foto da aula.jpg',
      'image (1).png',
      'Sem título.PNG',
      'IMG_2031.HEIC',
    ]
    const texto = nomes.map((nome, i) => `![${nome}](/uploads/1796623714631-27103402${i}.png)`).join('\n\n')
    const achados = checkContentA11y(texto)
    expect(achados.map((item) => [item.tipo, item.trecho, item.linha])).toEqual(
      nomes.map((nome, i) => ['imagem_nome_arquivo', `/uploads/1796623714631-27103402${i}.png`, 2 * i + 1]),
    )
    achados.forEach((achado, i) => expect(achado.mensagem).toContain(`("${nomes[i]}")`))
    // A mesma imagem com a descrição escrita passa.
    expect(checkContentA11y('![Tela de login do sistema com o campo de senha](/uploads/1796623714631-271034025.png)')).toEqual([])
  })

  it('aria-labelledby que cita um texto também dá nome à imagem; citação de id que não existe ou de elemento vazio, não', () => {
    const texto = [
      '<figure><img src="imagens/mapa.png" aria-labelledby="leg-mapa"><figcaption id="leg-mapa">Mapa das regiões do Brasil</figcaption></figure>',
      '',
      '<p id="vazio"></p><img src="imagens/vazio.png" aria-labelledby="vazio">',
      '',
      '<img src="imagens/sumiu.png" aria-labelledby="nao-existe">',
      '',
      '<span id="n1">foto1.png</span><img src="imagens/n1.png" aria-labelledby="n1">',
    ].join('\n')
    expect(checkContentA11y(texto).map((item) => [item.tipo, item.trecho, item.linha])).toEqual([
      ['imagem_sem_descricao', 'imagens/vazio.png', 3],
      ['imagem_sem_descricao', 'imagens/sumiu.png', 5],
      ['imagem_nome_arquivo', 'imagens/n1.png', 7],
    ])
    const doc = new DOMParser().parseFromString('<span id="a">Mapa</span><span id="b">do Brasil</span><img aria-labelledby="a  b"><img alt=" Logo " aria-label="Outro">', 'text/html')
    const [comIds, comAlt] = doc.querySelectorAll('img')
    expect(imageTextAlternative(comIds)).toBe('Mapa do Brasil')
    // Ordem do navegador (ajuste 2): o aria-label ganha do alt.
    expect(imageTextAlternative(comAlt)).toBe('Outro')
    expect(imageTextAlternative(null)).toBe('')
  })

  // Ajuste 2: o nome da imagem vem na ordem em que o navegador o procura (aria-labelledby,
  // aria-label, alt e title), e o title sozinho dá nome à imagem (o axe aceita; a importação
  // de HTML, materialConverter.js, já o usava como alt).
  it('o nome da imagem segue a ordem do navegador: aria-labelledby, aria-label, alt e, por último, title', () => {
    const doc = new DOMParser().parseFromString([
      '<span id="leg">Turma no laboratório de redes</span><span id="vazia"> </span>',
      '<img alt="IMG_2031.jpg" aria-labelledby="leg">',
      '<img alt="IMG_2031.jpg" aria-label="Turma montando o cabo">',
      '<img alt="Rack de rede" title="Clique para ampliar">',
      '<img title=" Mapa  do Brasil ">',
      '<img alt="" title="Planta da escola">',
      '<img aria-labelledby="vazia" aria-label=" " alt="" title="">',
    ].join(''), 'text/html')
    expect(Array.from(doc.querySelectorAll('img')).map(imageTextAlternative)).toEqual([
      'Turma no laboratório de redes', 'Turma montando o cabo', 'Rack de rede', 'Mapa do Brasil', 'Planta da escola', '',
    ])
  })

  it('a imagem só com title não é imagem sem descrição; o title que é nome de arquivo é apontado; o nome de arquivo no alt com uma boa legenda no aria-labelledby, não', () => {
    const texto = [
      '![](imagens/mapa.png "Mapa do Brasil com as cinco regiões")',
      '',
      '![](imagens/foto.png "IMG_2031.jpg")',
      '',
      '<img src="imagens/planta.png" alt="" title="Planta da escola">',
      '',
      '<figure><img src="imagens/turma.jpg" alt="IMG_2031.jpg" aria-labelledby="leg-turma"><figcaption id="leg-turma">Turma no laboratório</figcaption></figure>',
      '',
      '<img src="imagens/cabo.jpg" alt="foto1.png" aria-label="Cabo de rede crimpado">',
      '',
      '![](imagens/vazio.png "")',
    ].join('\n')
    expect(checkContentA11y(texto).map((item) => [item.tipo, item.trecho, item.linha])).toEqual([
      ['imagem_nome_arquivo', 'imagens/foto.png', 3],
      ['imagem_sem_descricao', 'imagens/vazio.png', 11],
    ])
  })

  it('o trecho é o endereço como foi escrito, sem a sessão que o Editor antigo gravava', () => {
    const [achado] = checkContentA11y('![](/uploads/foto%20da%20aula.png?v=2&access=sessao-antiga#topo)')
    expect(achado.trecho).toBe('/uploads/foto da aula.png?v=2#topo')
    expect(JSON.stringify(achado)).not.toContain('sessao-antiga')
  })
})

describe('[UC-MATERIAL-001] verificador de acessibilidade: títulos, tabelas e vídeos', () => {
  it('título que pula nível (h2 para h4), no Markdown e no HTML; o primeiro título e a volta a um nível de cima não contam', () => {
    const markdown = ['### Começa no 3', '', '## Dois', '', '#### Quatro', '', '## Volta', '', '### Três', '', '# Um', '', '### Três de novo'].join('\n')
    const achados = checkContentA11y(markdown)
    expect(achados).toEqual([
      {
        tipo: 'titulo_pulado',
        mensagem: 'O título "Quatro" pula do nível 2 (##) para o nível 4 (####). Use o nível 3, para quem navega pelos títulos (com leitor de tela ou pelo sumário) não se perder.',
        trecho: 'Quatro',
        linha: 5,
      },
      { tipo: 'titulo_pulado', mensagem: expect.stringContaining('do nível 1 (#) para o nível 3 (###). Use o nível 2'), trecho: 'Três de novo', linha: 13 },
    ])
    const html = '<!DOCTYPE html>\n<html><body>\n<h2>Parte</h2>\n<h4><img src="i.png" alt="Ícone"></h4>\n</body></html>'
    expect(checkContentA11y(html)).toEqual([
      { tipo: 'titulo_pulado', mensagem: 'Um título sem texto pula do nível 2 (h2) para o nível 4 (h4). Use o nível 3, para quem navega pelos títulos (com leitor de tela ou pelo sumário) não se perder.', trecho: '', linha: 4 },
    ])
  })

  it('tabela sem cabeçalho: HTML só com td e tabela do Markdown com a primeira linha vazia; a de layout e a com th não contam', () => {
    const texto = [
      '| Nome | Nota |',
      '|---|---|',
      '| Ana | 9 |',
      '',
      '|   |   |',
      '|---|---|',
      '| Bruno | 8 |',
      '',
      '<table><caption>Horário</caption><tr><td>Seg</td><td>Ter</td></tr></table>',
      '',
      '<table role="presentation"><tr><td>layout</td></tr></table>',
      '',
      '<table><tr><th scope="col">Item</th></tr><tr><td><table><tr><td>dentro</td><td>sem</td></tr></table></td></tr></table>',
      '',
      '<table></table>',
    ].join('\n')
    expect(checkContentA11y(texto)).toEqual([
      { tipo: 'tabela_sem_cabecalho', mensagem: expect.stringContaining('Tabela sem cabeçalho.'), trecho: 'Bruno | 8', linha: 5 },
      { tipo: 'tabela_sem_cabecalho', mensagem: expect.any(String), trecho: 'Horário', linha: 9 },
      { tipo: 'tabela_sem_cabecalho', mensagem: expect.any(String), trecho: 'dentro | sem', linha: 13 },
    ])
  })

  it('vídeo sem legenda: sem <track>, só com descrição ou capítulos, ou com track sem arquivo; captions, subtitles e track sem kind valem', () => {
    const texto = [
      '<video src="videos/sem.mp4" controls></video>',
      '',
      '<video controls>',
      '<source src="videos/fonte.webm" type="video/webm">',
      '<track src="videos/descr.vtt" kind="descriptions">',
      '<track src="videos/cap.vtt" kind="chapters">',
      '<track kind="captions">',
      '</video>',
      '',
      'Na linha: <video src="videos/a.mp4"><track src="videos/a.vtt" kind="captions" srclang="pt" label="Português"></video>',
      '',
      '<video src="videos/b.mp4"><track src="videos/b.vtt" kind="SUBTITLES"></video>',
      '',
      '<video src="videos/c.mp4"><track src="videos/c.vtt"></video>',
    ].join('\n')
    expect(checkContentA11y(texto)).toEqual([
      { tipo: 'video_sem_legenda', mensagem: 'Vídeo sem legenda. Se ele tem fala, ponha junto o arquivo de legenda (.vtt), para quem não ouve acompanhar.', trecho: 'videos/sem.mp4', linha: 1 },
      { tipo: 'video_sem_legenda', mensagem: expect.any(String), trecho: 'videos/fonte.webm', linha: 3 },
    ])
  })

  it('a legenda precisa ser .vtt: o <track> de um .srt ou do .zip em que a importação guarda o .vtt não conta', () => {
    const texto = [
      '<video src="videos/srt.mp4"><track src="videos/srt.SRT" kind="captions"></video>',
      '',
      // O que a importação da pasta faz hoje com o .vtt de anexos/ (manual, seção 20).
      '<video src="/uploads/1796623714631-271034025.mp4" controls><track src="/uploads/1796623714631-271034026.zip" kind="captions" srclang="pt"></video>',
      '',
      '<video src="videos/ok.mp4"><track src="videos/ok.srt" kind="captions"><track src="/uploads/ok.VTT?access=x#t" kind="subtitles"></video>',
      '',
      '<video src="videos/sem-extensao.mp4"><track src="/api/legendas/12" kind="captions"></video>',
    ].join('\n')
    const achados = checkContentA11y(texto)
    expect(achados).toEqual([
      {
        tipo: 'video_sem_legenda',
        mensagem: 'Vídeo sem legenda que o navegador mostre: a legenda "srt.SRT" não é um arquivo .vtt. Converta a legenda para .vtt (WebVTT), o único formato de legenda que o navegador mostra no vídeo.',
        trecho: 'videos/srt.mp4',
        linha: 1,
      },
      { tipo: 'video_sem_legenda', mensagem: expect.stringContaining('"1796623714631-271034026.zip" não é um arquivo .vtt'), trecho: '/uploads/1796623714631-271034025.mp4', linha: 3 },
    ])
  })
})

describe('[UC-MATERIAL-001] verificador de acessibilidade: linha, formato e ordem', () => {
  it('linha certa dentro de citação, lista e tabela; bloco de código, código na linha e comentário não contam', () => {
    const texto = [
      '# Linhas', // 1
      '',
      '```markdown', // 3
      '![](no-codigo.png)',
      '<img src="no-codigo.png">',
      '#### título no código',
      '```',
      '',
      'Texto com `![](na-crase.png)` e <!-- <img src="comentario.png"> --> fim.', // 9
      '',
      '<!--', // 11
      '<img src="comentario-longo.png">',
      '-->',
      '',
      '> citação', // 15
      '> segunda linha',
      '> ![](na-citacao.png)', // 17
      '',
      '- item', // 19
      '- outro', // 20
      '  ![](na-lista.png)', // 21
      '',
      '| A | B |', // 23
      '|---|---|',
      '| 1 | ![](na-tabela.png) |', // 25
      '',
      '    ![](recuo-e-codigo.png)', // 27
      '',
      'Fim ![](fim.png)', // 29
    ].join('\n')
    const achados = checkContentA11y(texto)
    expect(achados.map((item) => [item.trecho, item.linha])).toEqual([
      ['na-citacao.png', 17],
      ['na-lista.png', 21],
      ['na-tabela.png', 25],
      ['fim.png', 29],
    ])
    // Fim de linha do Windows: as mesmas linhas.
    expect(checkContentA11y(texto.replace(/\n/g, '\r\n'))).toEqual(achados)
  })

  it('a apostila em HTML (página inteira) é lida como HTML: o recuo não vira bloco de código e a linha é a do arquivo', () => {
    const html = [
      '<!doctype html>',
      '<html lang="pt-BR">',
      '<head><title>Aula <img></title><style>.x::after { content: "<img src=x>" }</style></head>',
      '<body>',
      '    <h1>Aula</h1>',
      '    <script>const s = "<img src=no-script.png>"</script>',
      '    <template><img src="no-template.png"></template>',
      '    <p>',
      '        <img src="imagens/recuada.png">',
      '    </p>',
      '</body>',
      '</html>',
    ].join('\n')
    expect(checkContentA11y(html)).toEqual([
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/recuada.png', linha: 9 },
    ])
    // Pedaço de HTML com formato: 'html'; o mesmo texto como Markdown faria do recuo um código.
    const pedaco = '<div>\n\n    <img src="imagens/recuada.png">\n</div>'
    expect(tipos(checkContentA11y(pedaco, { formato: 'html' }))).toEqual(['imagem_sem_descricao'])
    expect(checkContentA11y(pedaco, { formato: 'markdown' })).toEqual([])
  })

  it('quando o navegador arruma o HTML e as contas não batem, a linha fica null (nunca uma linha errada)', () => {
    // <image> fora do SVG vira <img> no navegador, sem aparecer como <img no texto.
    const achados = checkContentA11y('<p><image src="imagens/x.png"></p>\n\n<img src="imagens/y.png">', { formato: 'html' })
    expect(achados).toEqual([
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/x.png', linha: null },
      { tipo: 'imagem_sem_descricao', mensagem: expect.any(String), trecho: 'imagens/y.png', linha: null },
    ])
  })

  it('os achados vêm na ordem do texto, cada um com tipo, mensagem, trecho e linha', () => {
    const texto = '## A\n\n#### B\n\n![](x.png)\n\n<table><tr><td>1</td></tr></table>\n\n<video src="v.mp4"></video>\n\n![foto1.png](y.png)'
    const achados = checkContentA11y(texto)
    expect(tipos(achados)).toEqual(['titulo_pulado', 'imagem_sem_descricao', 'tabela_sem_cabecalho', 'video_sem_legenda', 'imagem_nome_arquivo'])
    expect(achados.map((item) => item.linha)).toEqual([3, 5, 7, 9, 11])
    for (const achado of achados) {
      expect(Object.keys(achado)).toEqual(['tipo', 'mensagem', 'trecho', 'linha'])
      expect(Object.keys(A11Y_TIPOS)).toContain(achado.tipo)
      expect(achado.trecho.length).toBeLessThanOrEqual(80)
    }
  })

  it('trecho longo é cortado em 80 caracteres; texto vazio, nulo ou sem problema dá lista vazia; nada muda na página', () => {
    const titulo = 'Muito '.repeat(30)
    const [achado] = checkContentA11y(`## A\n\n#### ${titulo}`)
    expect(achado.trecho).toHaveLength(80)
    expect(achado.trecho.endsWith('…')).toBe(true)
    expect(checkContentA11y('')).toEqual([])
    expect(checkContentA11y(null)).toEqual([])
    expect(checkContentA11y(undefined)).toEqual([])
    expect(checkContentA11y('   \n  ')).toEqual([])
    expect(checkContentA11y('# Título\n\n![Mapa do Brasil](imagens/mapa.png)\n\n| A |\n|---|\n| 1 |')).toEqual([])
    const antes = document.body.innerHTML
    checkContentA11y('<img src="x.png" onerror="window.__a11yRodou = true">\n\n<script>window.__a11yRodou = true</script>', { formato: 'html' })
    expect(document.body.innerHTML).toBe(antes)
    expect(window.__a11yRodou).toBeUndefined()
  })
})

describe('[UC-MATERIAL-001] o verificador, o leitor do aluno e o manual dizem o mesmo', () => {
  it('a imagem que o verificador aponta como sem descrição é a que o leitor rotula; a decorativa fica calada nos dois', () => {
    const texto = [
      '![](imagens/a.png) <img src="imagens/b.png" alt=""> <img src="imagens/c.png" alt="" role="presentation"> ![Mapa](imagens/d.png)',
      '<img src="imagens/e.png" aria-labelledby="leg-e"> <span id="leg-e">Planta da escola</span> <img src="imagens/f.png" aria-labelledby="nao-existe">',
      '![](imagens/g.png "Mapa do Brasil") <img src="imagens/h.png" alt="IMG_2031.jpg" aria-label="Turma no laboratório">',
    ].join(' ')
    const leitor = parse(markdownToHtml(texto, { leitor: true }))
    const alts = Array.from(leitor.querySelectorAll('img')).map((img) => img.getAttribute('alt'))
    expect(alts).toEqual([ROTULO_IMAGEM_SEM_DESCRICAO, ROTULO_IMAGEM_SEM_DESCRICAO, '', 'Mapa', 'Planta da escola', ROTULO_IMAGEM_SEM_DESCRICAO, 'Mapa do Brasil', 'IMG_2031.jpg'])
    expect(checkContentA11y(texto).map((item) => item.trecho)).toEqual(['imagens/a.png', 'imagens/b.png', 'imagens/f.png'])
  })

  // As apostilas de content/ passam pelo modo leitor no contentCorpus.test.js (UC-CONTEUDO-003);
  // aqui, só o verificador, que é rápido. Sem nada a apontar, nenhuma imagem delas fica sem
  // descrição e o leitor não rotula nenhuma como 'Imagem sem descrição'.
  const CONTENT_DIR = join(__dirname, '../../../content')
  const CORPUS = readdirSync(CONTENT_DIR).filter((name) => name.endsWith('.md')).sort()

  it('o corpus content/*.md tem apostilas com imagem', () => {
    expect(CORPUS.length).toBeGreaterThan(10)
    const comImagem = CORPUS.filter((name) => readFileSync(join(CONTENT_DIR, name), 'utf8').includes(']('))
    expect(comImagem.length).toBeGreaterThan(10)
  })

  it.each(CORPUS)('%s: nada a apontar', (name) => {
    expect(checkContentA11y(readFileSync(join(CONTENT_DIR, name), 'utf8'))).toEqual([])
  })

  it('o manual de quem prepara o material explica a imagem decorativa e os pontos que o verificador aponta', () => {
    const manual = readFileSync(join(__dirname, '../../../docs/MANUAL_NOVAS_UNIDADES_REVISADO.md'), 'utf8').replace(/\r\n/g, '\n')
    const inicio = manual.indexOf('### Acessibilidade da apostila')
    expect(inicio, 'seção "### Acessibilidade da apostila" no manual').toBeGreaterThan(0)
    const secao = manual.slice(inicio, manual.indexOf('\n### ', inicio + 1))
    // O exemplo de imagem decorativa do manual fica calado no leitor e o verificador não o aponta.
    const exemplo = /```markdown\n([\s\S]*?)\n```/.exec(secao)
    expect(exemplo).not.toBeNull()
    expect(exemplo[1]).toMatch(/role="presentation"/)
    const img = parse(markdownToHtml(exemplo[1], { leitor: true })).querySelector('img')
    expect(img.getAttribute('alt')).toBe('')
    expect(checkContentA11y(exemplo[1])).toEqual([])
    // 'Imagem sem descrição' como o leitor diz, e os nomes de arquivo que o manual cita são
    // os que o verificador aponta.
    expect(secao).toContain(`"${ROTULO_IMAGEM_SEM_DESCRICAO}"`)
    const citados = /\(`([^`]+)`, `([^`]+)` e `([^`]+)` não são descrição\)/.exec(secao)
    expect(citados, 'a lista de nomes de arquivo do manual').not.toBeNull()
    for (const nome of citados.slice(1)) expect(altLooksLikeFileName(nome), nome).toBe(true)
    // A boa descrição do exemplo do manual passa.
    const boa = /`(!\[[^\]]+\]\([^)]+\))`/.exec(secao)
    expect(boa).not.toBeNull()
    expect(checkContentA11y(boa[1])).toEqual([])
    for (const marca of ['role="none"', 'aria-hidden="true"', 'kind="captions"', '.vtt']) expect(secao).toContain(marca)
    // A marca vale também na apostila em HTML convertida (o materialConverter.test.js confere
    // a conversão), e o guia do material web diz o mesmo a quem faz a página.
    expect(secao).toMatch(/A marca vale igual na apostila em HTML[^\n]*Versão em texto/)
    const guia = readFileSync(join(__dirname, '../../../docs/GUIA_MATERIAL_WEB.md'), 'utf8').replace(/\s+/g, ' ')
    expect(guia).toContain('`alt=""` com `role="presentation"`')
    expect(guia).toContain(`"${ROTULO_IMAGEM_SEM_DESCRICAO}"`)
    // O manual avisa que a importação ainda não leva a legenda até o vídeo e diz o que fazer
    // enquanto isso (o teste de baixo confere o que a importação faz).
    expect(secao).toMatch(/importação da pasta ainda não leva a legenda/)
    expect(secao).toMatch(/Transcrição do vídeo/)
  })

  it('o que o manual diz da legenda na importação da pasta é o que acontece, e o verificador aponta no texto importado', async () => {
    const apostila = [
      '# Aula',
      '',
      '<video src="anexos/aula.mp4" controls>',
      '<track src="anexos/aula.vtt" kind="captions" srclang="pt" label="Português">',
      '</video>',
    ].join('\n')
    const enc = (value) => new TextEncoder().encode(value)
    const pasta = {
      'unidade/SA1/apostila.md': enc(apostila),
      'unidade/SA1/anexos/aula.mp4': new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0]),
      'unidade/SA1/anexos/aula.vtt': enc('WEBVTT\n\n00:00.000 --> 00:02.000\nOlá, turma!\n'),
    }
    // Na pasta, o vídeo tem legenda.
    expect(checkContentA11y(apostila)).toEqual([])
    const plano = await planUnitPackage(sourceFromMap(pasta, { name: 'unidade.zip' }), { now: 0 })
    // O .vtt vai para a Biblioteca dentro de um ZIP (manual, seção 17, regra 5)...
    expect(plano.report.avisos.find((aviso) => aviso.codigo === 'compactado').mensagem).toContain('aula.vtt')
    // ...e o <track> da apostila importada aponta para o ZIP: o vídeo fica sem legenda, e o
    // verificador diz isso no texto que o aluno vai ler. Quando a importação levar a legenda,
    // este teste falha: mude o manual junto (seção 20, "Legenda no vídeo com fala").
    const importada = new TextDecoder().decode(plano.files.find((file) => file.caminho.startsWith('conteudo/')).data)
    expect(importada).toMatch(/<track src="\/uploads\/[^"]+\.zip" kind="captions"/)
    expect(checkContentA11y(importada)).toEqual([
      { tipo: 'video_sem_legenda', mensagem: expect.stringContaining('não é um arquivo .vtt'), trecho: expect.stringMatching(/^\/uploads\/.+\.mp4$/), linha: 3 },
    ])
  })
})
