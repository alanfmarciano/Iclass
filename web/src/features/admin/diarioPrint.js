// Diário de classe do mês para impressão (fase 3, B12 / P4-S8, FUN-09; D2 e D5 do P4).
// O usuário salva como PDF pela caixa de impressão do navegador.
//
// Passa pelo documento impresso único (web/src/lib/printDocument.js, contrato C5 do P4):
// cabeçalho com os dados da escola do curso, rodapé "Gerado por <nome da instituição> em
// <data>", tudo escapado. A4 paisagem, uma folha por disciplina: quem é a turma, aulas
// previstas x dadas, a grade alunos x aulas com P, F e J, faltas e frequência no mês, o
// conteúdo de cada aula e as linhas de assinatura do professor e da coordenação. Disciplina
// com muitas aulas no mês continua em outra folha (até AULAS_POR_FOLHA colunas por folha).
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

// Grade alunos x aulas (HTML montado aqui, com os valores escapados).
function gradeTable(aulas, alunos) {
  const head = aulas.map((aula) => html`<th class="aula${aula.reposicao ? ' repo' : ''}" title="${aula.reposicao ? 'Reposição' : ''}">${brDate(aula.date)}<br><span>${aula.ordem}ª${aula.reposicao ? '*' : ''}</span></th>`)
  const rows = alunos.map((aluno, index) => {
    const cells = aulas.map((aula) => {
      const mark = (aluno.marcas || {})[lessonKey(aula)] || ''
      return html`<td class="marca${mark === 'F' ? ' falta' : mark === 'J' ? ' just' : ''}">${mark}</td>`
    })
    const situacao = aluno.situacao && aluno.situacao !== 'Ativo' ? html` <span class="sit">(${aluno.situacao})</span>` : ''
    const matricula = aluno.matricula ? html`<br><span class="mat">Matrícula ${aluno.matricula}</span>` : ''
    return html`<tr><td class="num">${index + 1}</td><td class="nome">${aluno.nome}${situacao}${matricula}</td>${cells}<td class="num">${String(aluno.faltas ?? 0)}</td><td class="num">${pct(aluno.frequencia)}</td></tr>`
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
  const legenda = 'P = presente · F = falta · J = falta justificada (a abonada não conta como falta) · em branco = sem registro nesta aula · * = reposição (aula fora do calendário). Faltas e frequência são do mês.'

  const folhas = []
  disciplinas.forEach((disciplina) => {
    const aulas = Array.isArray(disciplina.aulas) ? disciplina.aulas : []
    const alunos = Array.isArray(disciplina.alunos) ? disciplina.alunos : []
    const partes = chunks(aulas, AULAS_POR_FOLHA)
    const professor = disciplina.professor || professoresTurma.join(', ') || '—'
    partes.forEach((parte, index) => {
      const ultima = index === partes.length - 1
      const secoes = []
      if (index === 0) {
        secoes.push({
          pares: [
            ['Curso', curso || '—'],
            ['Turma', turma || '—'],
            ['Disciplina', disciplina.nome || '—'],
            ['Professor(a)', professor],
            ['Mês', mes],
            ...(diario.periodoLetivo?.nome ? [['Período letivo', `${diario.periodoLetivo.nome} (${brDate(diario.periodoLetivo.inicio, true)} a ${brDate(diario.periodoLetivo.fim, true)})`]] : []),
            ...(disciplina.cargaHoraria !== null && disciplina.cargaHoraria !== undefined ? [['Carga horária da disciplina', `${disciplina.cargaHoraria} h`]] : []),
          ],
        })
        secoes.push({ titulo: 'Aulas previstas x dadas', pares: plannedPairs(disciplina, diario) })
      }
      const intervalo = partes.length > 1 ? ` (aulas ${index * AULAS_POR_FOLHA + 1} a ${index * AULAS_POR_FOLHA + parte.length} de ${aulas.length})` : ''
      secoes.push({
        titulo: `Frequência${intervalo}`,
        html: parte.length ? gradeTable(parte, alunos) : html`<p class="vazio">Nenhuma aula dada desta disciplina no mês.</p>`,
        observacao: legenda,
      })
      if (ultima) {
        const conteudos = Array.isArray(disciplina.conteudos) ? disciplina.conteudos : []
        secoes.push({
          titulo: 'Conteúdo ministrado',
          tabela: {
            colunas: ['Data', 'Aula', 'Conteúdo', 'Atividade'],
            alinhar: ['', 'centro', '', ''],
            linhas: conteudos.map((item) => [
              brDate(item.date, true),
              `${item.ordem}ª${item.reposicao ? ' (reposição)' : ''}`,
              item.conteudo || (item.atividade ? '—' : 'sem registro'),
              item.atividade || '—',
            ]),
            vazio: 'Nenhuma aula dada desta disciplina no mês.',
          },
        })
        secoes.push({
          paragrafos: index === 0 && folhas.length === 0 ? avisos : [],
          assinaturas: [`Professor(a): ${professor}`, 'Coordenação'],
        })
      }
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
  } else if (avisos.length && !folhas[0].secoes.some((parte) => Array.isArray(parte.paragrafos) && parte.paragrafos.length)) {
    // A primeira disciplina continuou em outra folha: os avisos ficam na primeira.
    folhas[0].secoes.push({ titulo: 'Avisos', paragrafos: avisos })
  }

  return {
    titulo: `Diário de classe — ${diario.turma?.nome || diario.studentClass || ''} — ${mes}`,
    orientacao: 'paisagem',
    escola,
    displayName,
    fuso,
    rodapeEsquerda: [escola.nome, curso, diario.turma?.nome || diario.studentClass].filter(Boolean).join(' · '),
    estilo: trustedHtml([
      'table.grade{table-layout:auto;font-size:10px}',
      'table.grade th,table.grade td{padding:2px 3px;text-align:center}',
      'table.grade th.nome,table.grade td.nome{text-align:left;min-width:150px}',
      'table.grade th.aula{font-size:9px;letter-spacing:0;text-transform:none;white-space:nowrap}',
      'table.grade th.aula span{font-weight:400}',
      'table.grade th.repo{background:#4a5568}',
      'td.marca{font-weight:700;min-width:18px} td.falta{color:#b42318} td.just{color:#1f5fbf}',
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
