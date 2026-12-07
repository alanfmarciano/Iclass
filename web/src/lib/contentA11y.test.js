import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { A11Y_TIPOS, ROTULO_IMAGEM_SEM_DESCRICAO, altLooksLikeFileName, checkContentA11y, isDecorativeImage } from './contentA11y'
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
    ]
    for (const [alt, src] of descricoes) expect(altLooksLikeFileName(alt, src), alt).toBe(false)

    const achados = checkContentA11y('![IMG_2031.jpg](imagens/IMG_2031.jpg)\n\n![Mapa do Brasil](imagens/mapa.png)\n\n<img src="imagens/foto1.png" alt="foto1">')
    expect(achados).toEqual([
      { tipo: 'imagem_nome_arquivo', mensagem: 'A descrição da imagem é o nome do arquivo ("IMG_2031.jpg"). Escreva no lugar dela uma frase que diga o que a imagem mostra.', trecho: 'imagens/IMG_2031.jpg', linha: 1 },
      { tipo: 'imagem_nome_arquivo', mensagem: expect.stringContaining('("foto1")'), trecho: 'imagens/foto1.png', linha: 5 },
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
    const texto = '![](imagens/a.png) <img src="imagens/b.png" alt=""> <img src="imagens/c.png" alt="" role="presentation"> ![Mapa](imagens/d.png)'
    const leitor = parse(markdownToHtml(texto, { leitor: true }))
    const alts = Array.from(leitor.querySelectorAll('img')).map((img) => img.getAttribute('alt'))
    expect(alts).toEqual([ROTULO_IMAGEM_SEM_DESCRICAO, ROTULO_IMAGEM_SEM_DESCRICAO, '', 'Mapa'])
    expect(checkContentA11y(texto).map((item) => item.trecho)).toEqual(['imagens/a.png', 'imagens/b.png'])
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
  })
})
