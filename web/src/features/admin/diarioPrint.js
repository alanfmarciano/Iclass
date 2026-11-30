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
//
// Os dados vêm prontos de GET /api/admin/attendance/diary/month (resposta inteira:
// { diario, identidade, fuso }): a tela só formata, não conta falta nem aula.
import { html, printDocument, printDocumentHtml, schoolFromBranding, trustedHtml } from '../../lib/printDocument'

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
// (@page 14 mm em cima e embaixo): 182 mm. Os valores abaixo foram medidos no Chromium
// (o Edge do Windows é o mesmo motor) e arredondados para cima; a sobra (FOLGA) cobre a
// diferença de fonte entre aparelhos. Linhas: quantos caracteres cabem por linha em cada
// coluna, contados por baixo (nome comprido quebra mais cedo).
const ALTURA = Object.freeze({
  pagina: 687,
  folga: 8,
  rodape: 46,
  cabecalhoBase: 32, // borda, espaço e margem do cabeçalho
  linhaEscola: 14, // cada linha dos dados da escola (abaixo do nome)
  nomeEscola: 19,
  logo: 58,
  titulo: 44, // "Diário de classe" + subtítulo, à direita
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
const CARACTERES = Object.freeze({ nome: 28, par: 90, paragrafo: 130, conteudo: 60, atividade: 34 })
// Mínimo de linhas da tabela numa folha antes de passar para a seguinte (menos que isso
// deixa um pedaço solto no pé da página).
const MIN_LINHAS = 3

const linhasDe = (value, porLinha) => Math.max(1, Math.ceil(String(value ?? '').length / porLinha))

function alturaCabecalho(escola) {
  const linhas = [escola.razaoSocial, escola.registro, escola.endereco, escola.contato].filter(Boolean).length
  const textoEscola = (escola.nome ? ALTURA.nomeEscola : 0) + linhas * ALTURA.linhaEscola
  return ALTURA.cabecalhoBase + Math.max(escola.logoUrl ? ALTURA.logo : 0, textoEscola, ALTURA.titulo)
}

function alturaPares(pares, titulo) {
  return ALTURA.bloco + (titulo ? ALTURA.h2 : 0) + ALTURA.tabela
    + pares.reduce((sum, [, valor]) => sum + ALTURA.par + (linhasDe(valor, CARACTERES.par) - 1) * ALTURA.linhaPar, 0)
}

function alturaParagrafos(paragrafos, titulo) {
  return ALTURA.bloco + (titulo ? ALTURA.h2 : 0)
    + paragrafos.reduce((sum, texto) => sum + ALTURA.paragrafo + (linhasDe(texto, CARACTERES.paragrafo) - 1) * ALTURA.linhaParagrafo, 0)
}

function alturaAluno(aluno) {
  const nome = `${aluno.nome || ''}${aluno.situacao && aluno.situacao !== 'Ativo' ? ` (${aluno.situacao})` : ''}`
  return ALTURA.gradeLinha + (linhasDe(nome, CARACTERES.nome) - 1 + (aluno.matricula ? 1 : 0)) * ALTURA.gradeLinhaExtra
}

function alturaConteudo(linha) {
  const linhas = Math.max(linhasDe(linha[2], CARACTERES.conteudo), linhasDe(linha[3], CARACTERES.atividade))
  return ALTURA.conteudoLinha + (linhas - 1) * ALTURA.conteudoLinhaExtra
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
  const disponivel = ALTURA.pagina - ALTURA.folga - ALTURA.rodape - alturaCabecalho(escola)

  const folhas = []
  disciplinas.forEach((disciplina, posicao) => {
    const aulas = Array.isArray(disciplina.aulas) ? disciplina.aulas : []
    const alunos = Array.isArray(disciplina.alunos) ? disciplina.alunos : []
    const blocos = chunks(aulas, AULAS_POR_FOLHA)
    const professor = disciplina.professor || professoresTurma.join(', ') || '—'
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
    partes.push({ secao: { pares: identificacao }, altura: alturaPares(identificacao, false) })
    const previstas = plannedPairs(disciplina, diario)
    partes.push({ secao: { titulo: 'Aulas previstas x dadas', pares: previstas }, altura: alturaPares(previstas, true) })

    // A grade: um bloco por grupo de até AULAS_POR_FOLHA aulas; cada bloco continua na
    // folha seguinte quando a turma não cabe.
    const alturasAlunos = alunos.map(alturaAluno)
    blocos.forEach((parte, indice) => {
      const intervaloAulas = blocos.length > 1 ? `aulas ${indice * AULAS_POR_FOLHA + 1} a ${indice * AULAS_POR_FOLHA + parte.length} de ${aulas.length}` : ''
      if (!parte.length) {
        const vazio = 'Nenhuma aula dada desta disciplina no mês.'
        partes.push({ secao: { titulo: 'Frequência', paragrafos: [vazio] }, altura: alturaParagrafos([vazio], true) })
        return
      }
      partes.push({
        linhas: alturasAlunos,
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

    const conteudos = (Array.isArray(disciplina.conteudos) ? disciplina.conteudos : []).map((item) => [
      brDate(item.date, true),
      `${item.ordem}ª${item.reposicao ? ' (reposição)' : ''}`,
      item.conteudo || (item.atividade ? '—' : 'sem registro'),
      item.atividade || '—',
    ])
    partes.push({
      linhas: conteudos.map(alturaConteudo),
      fixa: ALTURA.bloco + ALTURA.h2 + ALTURA.tabela + ALTURA.conteudoCabecalho + (conteudos.length ? 0 : ALTURA.conteudoLinha),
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
    if (posicao === 0 && avisos.length) partes.push({ secao: { titulo: 'Avisos', paragrafos: avisos }, altura: alturaParagrafos(avisos, true) })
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
    rodapeEsquerda: [escola.nome, curso, diario.turma?.nome || diario.studentClass].filter(Boolean).join(' · '),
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
