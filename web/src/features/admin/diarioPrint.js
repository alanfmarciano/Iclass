// Diário de classe do mês para impressão (fase 3, B12 / P4-S8, FUN-09; D2 e D5 do P4).
// O usuário salva como PDF pela caixa de impressão do navegador.
//
// Passa pelo documento impresso único (web/src/lib/printDocument.js, contrato C5 do P4):
// cabeçalho com os dados da escola do curso, rodapé "Gerado por <nome da instituição> em
// <data>", tudo escapado. A4 paisagem, a partir de uma folha por disciplina: quem é a
// turma, aulas previstas x dadas, a grade alunos x aulas com P, F, J (justificada que conta
// como falta) e A (justificada abonada), faltas e frequência no mês, o conteúdo de cada
// aula e as linhas de assinatura do professor e da coordenação.
//
// Cada folha (article.folha) cabe numa página física, com o cabeçalho da escola e o
// rodapé: a disciplina com muitas aulas continua em outra folha (até AULAS_POR_FOLHA
// colunas por folha) e a turma grande ou o conteúdo longo também (paginar(): a altura de
// cada parte é estimada por cima, em px da folha A4 deitada, e o que não cabe vai para a
// folha seguinte, com "(continuação)" e a numeração dos alunos seguindo). Sem isso a
// grade passava para uma segunda página física sem o cabeçalho da escola.
// A estimativa conta a quebra de linha pela largura de cada letra na Arial (MAIÚSCULAS e
// W ocupam mais que minúsculas), inclusive nos dados da escola do cabeçalho e no rodapé;
// a aula com conteúdo maior que a folha vazia sai em pedaços "(continuação)", e a
// identificação e os avisos também continuam na folha seguinte. Vale com a escala da
// impressão em 100% (o padrão) e a fonte Arial (Windows) ou de mesma métrica.
//
// Os dados vêm prontos de GET /api/admin/attendance/diary/month (resposta inteira:
// { diario, identidade, fuso }): a tela só formata, não conta falta nem aula.
import { html, printDocument, printDocumentHtml, safeImageUrl, schoolFromBranding, trustedHtml } from '../../lib/printDocument'

export const AULAS_POR_FOLHA = 24

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

// 'AAAA-MM' -> 'novembro de 2026'.
export function monthLabel(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''))
  if (!match) return String(month || '')
  return `${MESES[Number(match[2]) - 1] || match[2]} de ${match[1]}`
}

// 'AAAA-MM-DD' -> 'DD/MM' (ou 'DD/MM/AAAA' com ano).
function brDate(value, withYear = false) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match) return String(value || '')
  return withYear ? `${match[3]}/${match[2]}/${match[1]}` : `${match[3]}/${match[2]}`
}

const pct = (value) => (value === null || value === undefined ? '—' : `${value}%`)
const lessonKey = (aula) => `${aula.date}#${aula.ordem}`

function chunks(list, size) {
  if (!list.length) return [[]]
  const out = []
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size))
  return out
}

const MARK_CLASS = { F: ' falta', J: ' just', A: ' abon' }

// Grade alunos x aulas (HTML montado aqui, com os valores escapados). inicio: posição do
// primeiro aluno na turma (a numeração segue na folha de continuação).
function gradeTable(aulas, alunos, inicio = 0) {
  const head = aulas.map((aula) => html`<th class="aula${aula.reposicao ? ' repo' : ''}" title="${aula.reposicao ? 'Reposição' : ''}">${brDate(aula.date)}<br><span>${aula.ordem}ª${aula.reposicao ? '*' : ''}</span></th>`)
  const rows = alunos.map((aluno, index) => {
    const cells = aulas.map((aula) => {
      const mark = (aluno.marcas || {})[lessonKey(aula)] || ''
      return html`<td class="marca${MARK_CLASS[mark] || ''}">${mark}</td>`
    })
    const situacao = aluno.situacao && aluno.situacao !== 'Ativo' ? html` <span class="sit">(${aluno.situacao})</span>` : ''
    const matricula = aluno.matricula ? html`<br><span class="mat">Matrícula ${aluno.matricula}</span>` : ''
    return html`<tr><td class="num">${inicio + index + 1}</td><td class="nome">${aluno.nome}${situacao}${matricula}</td>${cells}<td class="num">${String(aluno.faltas ?? 0)}</td><td class="num">${pct(aluno.frequencia)}</td></tr>`
  })
  const empty = alunos.length
    ? ''
    : html`<tr><td class="vazio" colspan="${String(aulas.length + 4)}">Nenhum aluno na turma neste mês.</td></tr>`
  return html`<table class="grade"><thead><tr><th class="num">Nº</th><th class="nome">Aluno</th>${head}<th class="num">Faltas</th><th class="num">Freq.</th></tr></thead><tbody>${rows}${empty}</tbody></table>`
}

function plannedPairs(disciplina, diario) {
  const pares = [['Aulas previstas no mês', String(disciplina.previstas ?? 0)]]
  if (disciplina.previstasAteHoje !== null && disciplina.previstasAteHoje !== undefined) {
    pares.push([`Previstas até hoje (${brDate(diario.hoje, true)})`, String(disciplina.previstasAteHoje)])
  }
  pares.push(['Aulas dadas', String(disciplina.dadas ?? 0)])
  return pares
}

// --- paginação ------------------------------------------------------------------------
// Alturas em px CSS (96 por polegada) da folha A4 deitada com a margem do printDocument
// (@page 14 mm em cima e embaixo, 12 mm dos lados): 182 mm x 273 mm. Os valores abaixo
// foram medidos no Chromium (o Edge do Windows é o mesmo motor) e arredondados para cima;
// a sobra (FOLGA) cobre a diferença de fonte entre aparelhos.
const ALTURA = Object.freeze({
  pagina: 687,
  folga: 8,
  rodape: 46, // margem, borda e uma linha de texto
  linhaRodape: 13,
  cabecalhoBase: 32, // borda, espaço e margem do cabeçalho
  linhaEscola: 14, // cada linha dos dados da escola (abaixo do nome)
  nomeEscola: 19,
  linhaNomeEscola: 17,
  logo: 58,
  titulo: 44, // "Diário de classe" + subtítulo, à direita
  linhaSubtitulo: 15,
  bloco: 14, // margem de cima de cada seção
  h2: 21,
  tabela: 12, // margem da tabela
  par: 26, // linha de "pares" (uma linha de texto)
  linhaPar: 15,
  paragrafo: 20, // aviso de uma linha
  linhaParagrafo: 16,
  gradeCabecalho: 26,
  gradeLinha: 17, // aluno numa linha, sem matrícula
  gradeLinhaExtra: 12, // cada linha a mais do nome (ou a da matrícula)
  legenda: 34, // duas linhas de texto miúdo
  conteudoCabecalho: 24,
  conteudoLinha: 26, // uma linha de texto
  conteudoLinhaExtra: 15,
  assinaturas: 66,
})
// Larguras em px do texto em cada lugar da folha (a área útil tem 273 mm = 1032 px; numa
// célula sai o espaçamento de 8 px de cada lado e a borda). Na grade, a coluna do aluno
// fica com o que sobra das outras (Nº, aulas, faltas e frequência: medido no Chromium,
// 113 px + 29,5 px por aula; aqui 120 + 30,5, por cima), e nunca menos que 150 px.
const LARGURA = Object.freeze({
  pagina: 1032,
  escola: 0.55 * 1032, // .escola{max-width:55%}
  logo: 152, // logo (até 140 px) + espaço
  vaoCabecalho: 24,
  vaoRodape: 12,
  nomeMinimo: 150, // td.nome{min-width:150px}
  gradeOutras: 120,
  gradeAula: 30.5,
  celulaGrade: 7, // padding 3 + 3 e a borda
  parRotulo: 0.32 * 1032 - 17,
  parValor: 0.68 * 1032 - 17,
  conteudo: [0.12, 0.12, 0.46, 0.30].map((fracao) => fracao * 1032 - 17),
})

// Largura de cada caractere da Arial (a mesma métrica da Liberation Sans e da Helvetica),
// em milésimos do tamanho da fonte, do espaço (32) ao '~' (126). A letra acentuada mede o
// mesmo que a letra sem acento; o caractere que não está aqui conta largo (1 em; fora do
// plano básico, como emoji, 1,3 em). O negrito conta 12% a mais.
const ARIAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
const ARIAL_OUTROS = { 'ª': 370, 'º': 365, '·': 278, '°': 400, '–': 556, '—': 1000, '‘': 222, '’': 222, '“': 333, '”': 333, '…': 1000, '•': 350, '§': 556, '€': 556, '\u00a0': 278 }
const larguras = new Map()

function larguraCaractere(ch) {
  let valor = larguras.get(ch)
  if (valor !== undefined) return valor
  const code = ch.codePointAt(0)
  if (code >= 32 && code <= 126) valor = ARIAL[code - 32]
  else if (ARIAL_OUTROS[ch] !== undefined) valor = ARIAL_OUTROS[ch]
  else {
    const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const baseCode = base.length === 1 ? base.codePointAt(0) : 0
    valor = baseCode >= 32 && baseCode <= 126 ? ARIAL[baseCode - 32] : code > 0xffff ? 1300 : 1000
  }
  larguras.set(ch, valor)
  return valor
}

// Largura em px do texto numa linha só, na fonte de `fonte` px.
export function larguraTexto(texto, fonte, negrito = false) {
  let total = 0
  for (const ch of String(texto ?? '')) total += larguraCaractere(ch)
  return (total * fonte * (negrito ? 1.12 : 1)) / 1000
}

// Quebra o texto em linhas como o navegador (por palavra; a palavra maior que a linha
// quebra no meio, como em word-break:break-word), por cima: a linha útil conta 4% a menos
// e o hífen não é ponto de quebra. preLine: a quebra de linha do texto conta (p, com
// white-space:pre-line); fora dele (célula de tabela) ela vira espaço. Devolve as linhas
// ({ texto, colada }: colada quando a linha continua uma palavra quebrada no meio).
function linhasDoTexto(texto, largura, fonte, { negrito = false, preLine = false } = {}) {
  const util = Math.max(1, largura * 0.96)
  const espaco = larguraTexto(' ', fonte, negrito)
  const valor = String(texto ?? '')
  const blocos = preLine ? valor.split('\n') : [valor]
  const linhas = []
  blocos.forEach((bloco) => {
    let linha = ''
    let usada = 0
    let vazio = true
    let colada = false
    bloco.split(/\s+/).filter(Boolean).forEach((palavra) => {
      vazio = false
      const medida = larguraTexto(palavra, fonte, negrito)
      if (linha && usada + espaco + medida <= util) {
        linha += ` ${palavra}`
        usada += espaco + medida
        return
      }
      if (linha) linhas.push({ texto: linha, colada })
      colada = false
      if (medida <= util) {
        linha = palavra
        usada = medida
        return
      }
      linha = ''
      usada = 0
      for (const ch of palavra) {
        const w = larguraTexto(ch, fonte, negrito)
        if (linha && usada + w > util) { linhas.push({ texto: linha, colada }); colada = true; linha = ''; usada = 0 }
        linha += ch
        usada += w
      }
    })
    if (linha || vazio) linhas.push({ texto: linha, colada })
  })
  return linhas.length ? linhas : [{ texto: '', colada: false }]
}

// As linhas (texto) em que o navegador quebra o texto, contadas por cima.
export function quebrarLinhas(texto, largura, fonte, opcoes) {
  return linhasDoTexto(texto, largura, fonte, opcoes).map((linha) => linha.texto)
}

const contarLinhas = (texto, largura, fonte, opcoes) => linhasDoTexto(texto, largura, fonte, opcoes).length

// Larguras de itens lado a lado num flex (cabeçalho: escola e título; rodapé: os dois
// textos), como o navegador encolhe (CSS Flexbox 9.7, flex-shrink 1): cada um no seu
// tamanho (até o máximo) se couberem; senão a falta sai de cada um na proporção do seu
// tamanho sem o máximo, e o que passar do máximo fica no máximo.
function ladoALado(bases, maximos, disponivel) {
  const hipoteticas = bases.map((base, index) => Math.min(base, maximos[index]))
  if (hipoteticas.reduce((a, b) => a + b, 0) <= disponivel) return hipoteticas
  const alvo = [...bases]
  const presos = bases.map(() => false)
  for (let volta = 0; volta < bases.length; volta += 1) {
    const livre = disponivel - alvo.reduce((sum, valor, index) => sum + (presos[index] ? valor : bases[index]), 0)
    const peso = bases.reduce((sum, base, index) => sum + (presos[index] ? 0 : base), 0) || 1
    let violou = false
    bases.forEach((base, index) => {
      if (presos[index]) return
      alvo[index] = base + (livre * base) / peso
      if (alvo[index] > maximos[index]) { alvo[index] = maximos[index]; presos[index] = true; violou = true }
    })
    if (!violou) break
  }
  return alvo.map((valor) => Math.max(1, valor))
}

// Linhas de um texto num elemento de `largura` px que mede `base` px sem quebra (o maior
// texto dele): se o elemento ficou com a largura do próprio conteúdo, nada quebra.
function linhasNoElemento(texto, largura, base, fonte, opcoes = {}) {
  if (largura >= base - 0.01 && larguraTexto(texto, fonte, opcoes.negrito) <= largura) {
    return opcoes.preLine ? String(texto ?? '').split('\n').length : 1
  }
  return contarLinhas(texto, largura, fonte, opcoes)
}

// Altura do cabeçalho da escola (renderHeader do printDocument), com a quebra de linha dos
// dados da escola e do subtítulo de cada folha (o maior, o da continuação).
function alturaCabecalho(escola, subtitulo) {
  const logo = safeImageUrl(escola.logoUrl) ? LARGURA.logo : 0
  const linhas = [escola.razaoSocial, escola.registro ? `CNPJ / registro ${escola.registro}` : '', escola.endereco, escola.contato].filter(Boolean)
  const textoEscola = Math.max(escola.nome ? larguraTexto(escola.nome, 14, true) : 0, ...linhas.map((linha) => larguraTexto(linha, 11)))
  const textoTitulo = Math.max(larguraTexto('Diário de classe', 20, true), larguraTexto(subtitulo, 12))
  const [larguraEscola, larguraTitulo] = ladoALado([logo + textoEscola, textoTitulo], [LARGURA.escola, Infinity], LARGURA.pagina - LARGURA.vaoCabecalho)
  const util = Math.max(1, larguraEscola - logo)
  const alturaEscola = (escola.nome ? ALTURA.nomeEscola + (linhasNoElemento(escola.nome, util, textoEscola, 14, { negrito: true, preLine: true }) - 1) * ALTURA.linhaNomeEscola : 0)
    + linhas.reduce((sum, linha) => sum + linhasNoElemento(linha, util, textoEscola, 11, { preLine: true }) * ALTURA.linhaEscola, 0)
  const alturaTitulo = ALTURA.titulo + (linhasNoElemento(subtitulo, larguraTitulo, textoTitulo, 12, { preLine: true }) - 1) * ALTURA.linhaSubtitulo
  return ALTURA.cabecalhoBase + Math.max(logo ? ALTURA.logo : 0, alturaEscola, alturaTitulo)
}

// Altura do rodapé: rodapeEsquerda à esquerda e "Gerado por <nome> em <data>" à direita,
// que quebram linha quando os dois não cabem lado a lado.
function alturaRodape(esquerda, displayName) {
  const direita = `Gerado por ${displayName || 'IClass'} em 00/00/0000 às 00:00`
  const bases = [larguraTexto(esquerda, 11), larguraTexto(direita, 11)]
  const [le, ld] = ladoALado(bases, [Infinity, Infinity], LARGURA.pagina - LARGURA.vaoRodape)
  const linhas = Math.max(esquerda ? linhasNoElemento(esquerda, le, bases[0], 11, { preLine: true }) : 1, linhasNoElemento(direita, ld, bases[1], 11))
  return ALTURA.rodape + (linhas - 1) * ALTURA.linhaRodape
}

// Mínimo de linhas da tabela numa folha antes de passar para a seguinte (menos que isso
// deixa um pedaço solto no pé da página).
const MIN_LINHAS = 3

function alturaPar([rotulo, valor]) {
  const linhas = Math.max(contarLinhas(rotulo, LARGURA.parRotulo, 12, { negrito: true }), contarLinhas(valor ?? '—', LARGURA.parValor, 12))
  return ALTURA.par + (linhas - 1) * ALTURA.linhaPar
}

// Tabela de pares (rótulo e valor) como parte da paginação: com valores enormes (curso,
// professores), continua na folha seguinte como as outras tabelas.
function parteDePares(pares, titulo) {
  return {
    linhas: pares.map(alturaPar),
    fixa: ALTURA.bloco + (titulo ? ALTURA.h2 : 0) + ALTURA.tabela,
    minimo: MIN_LINHAS,
    montar: (de, ate, pedaco) => ({ ...(titulo ? { titulo: `${titulo}${pedaco > 0 ? ' (continuação)' : ''}` } : {}), pares: pares.slice(de, ate) }),
  }
}

const alturaParagrafo = (texto) => ALTURA.paragrafo + (contarLinhas(texto, LARGURA.pagina, 13, { preLine: true }) - 1) * ALTURA.linhaParagrafo

// Largura do texto na coluna do aluno de uma grade com `aulas` colunas de aula.
const larguraNome = (aulas) => Math.max(LARGURA.nomeMinimo, LARGURA.pagina - LARGURA.gradeOutras - aulas * LARGURA.gradeAula) - LARGURA.celulaGrade

function alturaAluno(aluno, largura) {
  const nome = `${aluno.nome || ''}${aluno.situacao && aluno.situacao !== 'Ativo' ? ` (${aluno.situacao})` : ''}`
  const matricula = aluno.matricula ? contarLinhas(`Matrícula ${aluno.matricula}`, largura, 10) : 0
  return ALTURA.gradeLinha + (contarLinhas(nome, largura, 10) - 1 + matricula) * ALTURA.gradeLinhaExtra
}

// Linhas de texto de uma linha da tabela de conteúdo (a coluna que mais quebra).
const linhasConteudo = (linha) => Math.max(...linha.map((celula, index) => contarLinhas(celula, LARGURA.conteudo[index], 12)))
const alturaConteudo = (linha) => ALTURA.conteudoLinha + (linhasConteudo(linha) - 1) * ALTURA.conteudoLinhaExtra

// A aula com conteúdo maior que uma folha inteira sai em pedaços: a primeira linha com a
// aula, as outras com "(continuação)", cada uma com até maxLinhas linhas de texto, sem
// perder nem repetir texto (os pedaços, juntos, são o texto da aula).
export function dividirConteudo(linha, maxLinhas) {
  if (linhasConteudo(linha) <= maxLinhas) return [linha]
  const [data, aula, conteudo, atividade] = linha
  const rotuloContinua = `${aula} (continuação)`
  const limite = Math.max(1, maxLinhas)
  const pedacos = (texto, largura) => {
    const linhas = linhasDoTexto(texto, largura, 12)
    const out = []
    for (let index = 0; index < linhas.length; index += limite) {
      out.push(linhas.slice(index, index + limite).map((linha, ordem) => (ordem && !linha.colada ? ` ${linha.texto}` : linha.texto)).join(''))
    }
    return out
  }
  const textos = pedacos(conteudo, LARGURA.conteudo[2])
  const atividades = pedacos(atividade, LARGURA.conteudo[3])
  const total = Math.max(textos.length, atividades.length)
  return Array.from({ length: total }, (_, index) => [data, index ? rotuloContinua : aula, textos[index] ?? '', atividades[index] ?? ''])
}

// Distribui as partes de uma disciplina em folhas que cabem numa página. partes: na ordem,
// { secao, altura } (fica inteira) ou { linhas: [altura], fixa, minimo, montar(de, ate) }
// (tabela que pode continuar na folha seguinte; montar devolve a seção com as linhas
// [de, ate)). Devolve [[seção]] (uma lista de seções por folha).
export function paginar(partes, disponivel) {
  const folhas = []
  let atual = null
  let sobra = 0
  const nova = () => { atual = []; folhas.push(atual); sobra = disponivel }
  partes.forEach((parte) => {
    if (!parte) return
    if (!parte.linhas) {
      if (!atual || (atual.length && parte.altura > sobra)) nova()
      atual.push(parte.secao)
      sobra -= parte.altura
      return
    }
    const total = parte.linhas.length
    if (!total) {
      if (!atual || (atual.length && parte.fixa > sobra)) nova()
      atual.push(parte.montar(0, 0, 0))
      sobra -= parte.fixa
      return
    }
    let de = 0
    let pedaco = 0
    while (de < total) {
      if (!atual) nova()
      let ate = de
      let altura = parte.fixa
      while (ate < total && altura + parte.linhas[ate] <= sobra) { altura += parte.linhas[ate]; ate += 1 }
      const minimo = Math.min(parte.minimo || 1, total - de)
      if (ate - de < minimo) {
        if (atual.length) { nova(); continue }
        // Nem a folha vazia comporta: vai assim mesmo (uma linha enorme), para não travar.
        ate = Math.max(ate, de + 1)
        altura = parte.fixa + parte.linhas.slice(de, ate).reduce((sum, h) => sum + h, 0)
      }
      atual.push(parte.montar(de, ate, pedaco))
      sobra -= altura
      de = ate
      pedaco += 1
    }
  })
  return folhas
}

// Opções do documento (printDocument) do diário do mês. data: a resposta de
// GET /api/admin/attendance/diary/month; identity ({ escola, displayName, fuso }) só vale
// para resposta sem identidade (versão anterior do servidor).
export function diarioDocument(data, identity = {}) {
  const diario = (data && data.diario) || {}
  const own = data && data.identidade && typeof data.identidade === 'object' ? data.identidade : null
  const escola = { ...((own ? schoolFromBranding(own) : identity.escola) || {}) }
  const displayName = (own && own.displayName) || identity.displayName || escola.nome || ''
  const fuso = (data && data.fuso) || identity.fuso
  const mes = monthLabel(diario.mes)
  const curso = diario.curso?.nome || diario.courseId || ''
  const turma = [diario.turma?.nome || diario.studentClass || '', diario.turma?.periodo || ''].filter(Boolean).join(' · ')
  const professoresTurma = Array.isArray(diario.professores) ? diario.professores.filter(Boolean) : []
  const avisos = Array.isArray(diario.avisos) ? diario.avisos.filter(Boolean) : []
  const disciplinas = Array.isArray(diario.disciplinas) ? diario.disciplinas : []
  const legenda = 'P = presente · F = falta · J = falta justificada que conta como falta · A = falta justificada e abonada, que não conta como falta nem entra na frequência · em branco = sem registro nesta aula · * = reposição (aula fora do calendário). Faltas e frequência são do mês.'
  const rodapeEsquerda = [escola.nome, curso, diario.turma?.nome || diario.studentClass].filter(Boolean).join(' · ')
  const rodape = alturaRodape(rodapeEsquerda, String(displayName || escola.nome || 'IClass').trim())

  const folhas = []
  disciplinas.forEach((disciplina, posicao) => {
    const aulas = Array.isArray(disciplina.aulas) ? disciplina.aulas : []
    const alunos = Array.isArray(disciplina.alunos) ? disciplina.alunos : []
    const blocos = chunks(aulas, AULAS_POR_FOLHA)
    const professor = disciplina.professor || professoresTurma.join(', ') || '—'
    // Altura livre de cada folha desta disciplina: a página sem o cabeçalho (com o
    // subtítulo maior, o da continuação) e sem o rodapé.
    const disponivel = ALTURA.pagina - ALTURA.folga - rodape - alturaCabecalho(escola, `${disciplina.nome || ''} · ${mes} (continuação)`)
    const partes = []

    const identificacao = [
      ['Curso', curso || '—'],
      ['Turma', turma || '—'],
      ['Disciplina', disciplina.nome || '—'],
      ['Professor(a)', professor],
      ['Mês', mes],
      ...(diario.periodoLetivo?.nome ? [['Período letivo', `${diario.periodoLetivo.nome} (${brDate(diario.periodoLetivo.inicio, true)} a ${brDate(diario.periodoLetivo.fim, true)})`]] : []),
      ...(disciplina.cargaHoraria !== null && disciplina.cargaHoraria !== undefined ? [['Carga horária da disciplina', `${disciplina.cargaHoraria} h`]] : []),
    ]
    partes.push(parteDePares(identificacao, ''))
    const previstas = plannedPairs(disciplina, diario)
    partes.push(parteDePares(previstas, 'Aulas previstas x dadas'))

    // A grade: um bloco por grupo de até AULAS_POR_FOLHA aulas; cada bloco continua na
    // folha seguinte quando a turma não cabe.
    blocos.forEach((parte, indice) => {
      const intervaloAulas = blocos.length > 1 ? `aulas ${indice * AULAS_POR_FOLHA + 1} a ${indice * AULAS_POR_FOLHA + parte.length} de ${aulas.length}` : ''
      if (!parte.length) {
        const vazio = 'Nenhuma aula dada desta disciplina no mês.'
        partes.push({ secao: { titulo: 'Frequência', paragrafos: [vazio] }, altura: ALTURA.bloco + ALTURA.h2 + alturaParagrafo(vazio) })
        return
      }
      partes.push({
        linhas: alunos.map((aluno) => alturaAluno(aluno, larguraNome(parte.length))),
        fixa: ALTURA.bloco + ALTURA.h2 + ALTURA.tabela + ALTURA.gradeCabecalho + ALTURA.legenda + (alunos.length ? 0 : ALTURA.gradeLinha),
        minimo: MIN_LINHAS,
        montar: (de, ate) => {
          const parcial = alunos.length && (de > 0 || ate < alunos.length)
          const intervalo = [intervaloAulas, parcial ? `alunos ${de + 1} a ${ate} de ${alunos.length}` : ''].filter(Boolean).join('; ')
          return {
            titulo: `Frequência${intervalo ? ` (${intervalo})` : ''}`,
            html: gradeTable(parte, alunos.slice(de, ate), de),
            observacao: legenda,
          }
        },
      })
    })

    // A aula com conteúdo maior que a folha vazia sai em pedaços (dividirConteudo), para
    // nenhuma linha passar da página.
    const fixaConteudo = ALTURA.bloco + ALTURA.h2 + ALTURA.tabela + ALTURA.conteudoCabecalho
    const maxLinhas = Math.max(1, Math.floor((disponivel - fixaConteudo - ALTURA.conteudoLinha) / ALTURA.conteudoLinhaExtra) + 1)
    const conteudos = (Array.isArray(disciplina.conteudos) ? disciplina.conteudos : []).flatMap((item) => dividirConteudo([
      brDate(item.date, true),
      `${item.ordem}ª${item.reposicao ? ' (reposição)' : ''}`,
      item.conteudo || (item.atividade ? '—' : 'sem registro'),
      item.atividade || '—',
    ], maxLinhas))
    partes.push({
      linhas: conteudos.map(alturaConteudo),
      fixa: fixaConteudo + (conteudos.length ? 0 : ALTURA.conteudoLinha),
      minimo: MIN_LINHAS,
      montar: (de, ate, pedaco) => ({
        titulo: `Conteúdo ministrado${pedaco > 0 ? ' (continuação)' : ''}`,
        tabela: {
          colunas: ['Data', 'Aula', 'Conteúdo', 'Atividade'],
          alinhar: ['', 'centro', '', ''],
          larguras: [12, 12, 46, 30],
          linhas: conteudos.slice(de, ate),
          vazio: 'Nenhuma aula dada desta disciplina no mês.',
        },
      }),
    })
    // Os avisos do mês saem uma vez, no fim da primeira disciplina (antes das assinaturas).
    // Muitos avisos continuam na folha seguinte, como as tabelas.
    if (posicao === 0 && avisos.length) {
      partes.push({
        linhas: avisos.map(alturaParagrafo),
        fixa: ALTURA.bloco + ALTURA.h2,
        minimo: 1,
        montar: (de, ate, pedaco) => ({ titulo: `Avisos${pedaco > 0 ? ' (continuação)' : ''}`, paragrafos: avisos.slice(de, ate) }),
      })
    }
    partes.push({ secao: { assinaturas: [`Professor(a): ${professor}`, 'Coordenação'] }, altura: ALTURA.bloco + ALTURA.assinaturas })

    paginar(partes, disponivel).forEach((secoes, index) => {
      folhas.push({
        titulo: 'Diário de classe',
        subtitulo: `${disciplina.nome || ''} · ${mes}${index > 0 ? ' (continuação)' : ''}`,
        secoes,
      })
    })
  })
  if (!folhas.length) {
    folhas.push({
      titulo: 'Diário de classe',
      subtitulo: mes,
      secoes: [
        { pares: [['Curso', curso || '—'], ['Turma', turma || '—'], ['Mês', mes]] },
        { titulo: 'Aulas', paragrafos: avisos.length ? avisos : ['Nenhuma aula prevista nem dada neste mês.'] },
      ],
    })
  }

  return {
    titulo: `Diário de classe — ${diario.turma?.nome || diario.studentClass || ''} — ${mes}`,
    orientacao: 'paisagem',
    escola,
    displayName,
    fuso,
    rodapeEsquerda,
    estilo: trustedHtml([
      // A grade ocupa só a largura que precisa (com poucas aulas, a coluna do aluno não
      // estica até a borda da folha).
      'table.grade{table-layout:auto;font-size:10px;width:auto;max-width:100%}',
      'table.grade th,table.grade td{padding:2px 3px;text-align:center}',
      'table.grade th.nome,table.grade td.nome{text-align:left;min-width:150px}',
      'table.grade th.aula{font-size:9px;letter-spacing:0;text-transform:none;white-space:nowrap;min-width:26px}',
      'table.grade th.aula span{font-weight:400}',
      'table.grade th.repo{background:#4a5568}',
      'td.marca{font-weight:700;min-width:18px} td.falta{color:#b42318} td.just{color:#b54708} td.abon{color:#1f5fbf;font-weight:400;font-style:italic}',
      '.mat,.sit{color:#596273;font-size:9px;font-weight:400}',
      'p.vazio,td.vazio{color:#8790a0;text-align:center}',
    ].join('\n')),
    folhas,
  }
}

// HTML do diário (o que vai para a janela de impressão; os testes conferem por aqui).
export function diarioHtml(data, identity) {
  return printDocumentHtml(diarioDocument(data, identity))
}

// Abre a caixa de impressão com o diário, na janela aberta no clique (openPrintWindow) ou
// numa nova. Retorna false se o pop-up foi bloqueado.
export function printDiario(data, identity, targetWindow) {
  return printDocument(diarioDocument(data, identity), targetWindow)
}
