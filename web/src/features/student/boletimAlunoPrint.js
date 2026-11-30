// "Imprimir meu boletim" do aluno (fase 3, B18 / P4-S13; FUN-17, D20 do P4). Junta o que o
// servidor já calculou: o resumo de notas da turma (GET /api/student/grades-summary, só o
// publicado, contrato C1 do P2) e a frequência (GET /api/student/attendance, a mesma conta
// do boletim do painel). Nenhuma média nem situação é calculada aqui (D3 do P2): o
// documento só formata e passa pelo documento impresso único (printDocument, C5 do P4),
// com o cabeçalho e o nome da escola do curso (identidade de GET /api/branding).
import { fmtGradeValue, fmtMencao, isPassingGrade } from '../../lib/grades'
import { html, printDocument, printDocumentHtml, trustedHtml } from '../../lib/printDocument'
import { recoveryLabel } from '../admin/boletimPrint'

const grade = (value) => fmtGradeValue(value, '—')
const pct = (value) => (value === null || value === undefined ? '—' : `${value}%`)
const weight = (value) => (value === null || value === undefined ? '—' : String(value).replace('.', ','))
const ymd = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : '—')
const count = (value) => (value === null || value === undefined ? '—' : String(value))

function gradeCell(value, criterio) {
  if (value === null || value === undefined) return '—'
  return isPassingGrade(value, criterio) === false ? html`<b class="nota-baixa">${grade(value)}</b>` : html`<b>${grade(value)}</b>`
}

function itemNote(item, etapaNome) {
  const parts = []
  if (item.foraDaMedia) parts.push('não conta na média')
  else if (item.recuperacaoDe) parts.push(recoveryLabel(item.recuperacaoDe, etapaNome))
  else if (item.etapa) parts.push(`${etapaNome.get(item.etapa) || `Etapa ${item.etapa}`}${item.peso !== null && item.peso !== undefined ? ` · peso ${weight(item.peso)}` : ''}`)
  if (item.disciplina) parts.push(item.disciplina)
  return parts.join(' · ')
}

// aluno: { nome, matricula, email (já pronto para mostrar: 'sem e-mail' no aluno sem e-mail) };
// curso: nome do curso; identidade: { escola, displayName, fuso? } (escola de schoolFromBranding;
// sem fuso, vale o da escola que vem em frequencia.fuso).
export function boletimAlunoDocument({ resumo, frequencia, aluno = {}, curso = '', identidade = {}, geradoEm } = {}) {
  const summary = resumo || {}
  const attendance = frequencia || {}
  const criterio = summary.criterio
  const etapas = Array.isArray(summary.etapas) ? summary.etapas : []
  const withCriteria = summary.regraAntiga === false && etapas.length > 0
  const etapaNome = new Map(etapas.map((etapa) => [etapa.ordem, etapa.nome]))
  const nome = aluno.nome || 'Aluno'
  const turma = summary.studentClass || attendance.studentClass || ''
  const periodo = summary.periodoLetivo || attendance.periodoLetivo || null
  const escola = identidade.escola || {}

  const secoes = []
  secoes.push({
    titulo: 'Aluno',
    pares: [
      ['Nome', nome],
      ...(aluno.matricula ? [['Matrícula', aluno.matricula]] : []),
      ...(aluno.email ? [['E-mail', aluno.email]] : []),
      ...(curso ? [['Curso', curso]] : []),
      ...(turma ? [['Turma', turma]] : []),
      ...(periodo ? [['Período letivo', `${periodo.nome} (${ymd(periodo.inicio)} a ${ymd(periodo.fim)})`]] : []),
    ],
  })

  const resultado = [[withCriteria ? 'Média final' : 'Média geral', grade(summary.mediaFinal)]]
  if (summary.recuperacaoFinal !== null && summary.recuperacaoFinal !== undefined) resultado.push(['Recuperação final', grade(summary.recuperacaoFinal)])
  if (withCriteria && summary.situacaoRotulo) resultado.push(['Situação', summary.situacaoRotulo])
  if (fmtMencao(summary.mencao)) resultado.push(['Menção', `${fmtMencao(summary.mencao)}${summary.mencao.nome ? ` (${summary.mencao.nome})` : ''}`])
  if (summary.mediaMinimaTexto) resultado.push(['Aprovação', summary.mediaMinimaTexto])
  secoes.push({ titulo: 'Resultado', pares: resultado })

  if (withCriteria) {
    secoes.push({
      titulo: 'Notas por etapa',
      tabela: {
        colunas: ['Etapa', 'Peso', 'Média', 'Recuperação', 'Nota da etapa'],
        alinhar: ['', 'direita', 'direita', 'direita', 'direita'],
        linhas: etapas.map((etapa) => [
          etapa.nome,
          weight(etapa.peso),
          etapa.semNota ? 'sem nota' : grade(etapa.media),
          grade(etapa.recuperacao),
          etapa.semNota ? '—' : gradeCell(etapa.final, criterio),
        ]),
      },
    })
    const porDisciplina = Array.isArray(summary.situacaoPorDisciplina) ? summary.situacaoPorDisciplina : []
    if (porDisciplina.length) {
      const withMencao = porDisciplina.some((item) => fmtMencao(item.mencao))
      secoes.push({
        titulo: 'Situação por disciplina',
        tabela: {
          colunas: ['Disciplina', 'Média final', 'Situação', ...(withMencao ? ['Menção'] : [])],
          alinhar: ['', 'direita', '', ...(withMencao ? [''] : [])],
          linhas: porDisciplina.map((item) => [item.nome, gradeCell(item.mediaFinal, criterio), item.situacaoRotulo || '—', ...(withMencao ? [fmtMencao(item.mencao, '—')] : [])]),
        },
      })
    }
  }

  // Avaliações publicadas, agrupadas como o servidor mandou (módulo).
  const itens = (Array.isArray(summary.itens) ? summary.itens : []).filter((item) => item && item.publicada)
  const linhas = []
  const modulos = Array.isArray(summary.modulos) ? summary.modulos : []
  const grupos = new Map()
  itens.forEach((item) => {
    const key = item.moduloId || '__outras__'
    if (!grupos.has(key)) grupos.set(key, { nome: item.modulo || 'Outras avaliações', itens: [] })
    grupos.get(key).itens.push(item)
  })
  const ordem = [...modulos.map((modulo) => modulo.id), ...[...grupos.keys()].filter((key) => !modulos.some((modulo) => modulo.id === key))]
  ordem.forEach((key) => {
    const grupo = grupos.get(key)
    if (!grupo) return
    const modulo = modulos.find((entry) => entry.id === key)
    linhas.push([html`<b>${(modulo && modulo.nome) || grupo.nome}</b>`, '', modulo && modulo.media !== null && modulo.media !== undefined ? html`<b>Média ${grade(modulo.media)}</b>` : ''])
    grupo.itens.forEach((item) => linhas.push([item.titulo || item.id, itemNote(item, etapaNome) || '—', gradeCell(item.nota, criterio)]))
  })
  secoes.push({
    titulo: 'Avaliações',
    tabela: {
      colunas: ['Avaliação', withCriteria ? 'Etapa e peso' : 'Observação', 'Nota'],
      alinhar: ['', '', 'direita'],
      linhas,
      vazio: 'Nenhuma nota publicada ainda.',
    },
  })

  const disciplinas = Array.isArray(attendance.porDisciplina) ? attendance.porDisciplina : []
  const withPlanned = disciplinas.some((d) => d.aulasPrevistas !== null && d.aulasPrevistas !== undefined)
  const withRemaining = disciplinas.some((d) => d.faltasPermitidasRestantes !== null && d.faltasPermitidasRestantes !== undefined)
  secoes.push({
    titulo: 'Frequência',
    pares: [
      ['Frequência geral', pct(attendance.frequencia)],
      ['Faltas (aulas)', count(attendance.faltasTotal ?? 0)],
      ...(attendance.justificadas ? [['Faltas abonadas (não contam)', count(attendance.justificadas)]] : []),
      ...(attendance.faltasAutomaticas ? [['Faltas pela hora do acesso (dias sem chamada do professor)', count(attendance.faltasAutomaticas)]] : []),
      ...(attendance.aulasPrevistas !== null && attendance.aulasPrevistas !== undefined ? [['Aulas previstas no período', count(attendance.aulasPrevistas)]] : []),
      ...(attendance.limiteOrigem === 'criterios' && attendance.limite !== null && attendance.limite !== undefined ? [['Frequência mínima', `${attendance.limite}%`]] : []),
      ...(attendance.faltasPermitidasRestantes !== null && attendance.faltasPermitidasRestantes !== undefined ? [['Faltas que ainda pode ter', count(attendance.faltasPermitidasRestantes)]] : []),
    ],
  })
  secoes.push({
    titulo: 'Frequência por disciplina',
    tabela: {
      colunas: ['Disciplina', ...(withPlanned ? ['Aulas previstas'] : []), 'Presenças', 'Faltas', 'Frequência', ...(withRemaining ? ['Faltas que ainda pode ter'] : [])],
      alinhar: ['', ...(withPlanned ? ['direita'] : []), 'direita', 'direita', 'direita', ...(withRemaining ? ['direita'] : [])],
      linhas: disciplinas.map((d) => [
        d.nome,
        ...(withPlanned ? [count(d.aulasPrevistas)] : []),
        count(d.presencas ?? 0),
        count(d.faltas ?? 0),
        pct(d.frequencia),
        ...(withRemaining ? [count(d.faltasPermitidasRestantes)] : []),
      ]),
      vazio: 'Nenhuma aula lançada.',
    },
  })

  const avisos = Array.isArray(summary.avisos) ? summary.avisos.filter(Boolean) : []
  secoes.push({
    paragrafos: avisos,
    observacao: 'Só as notas publicadas pelo professor aparecem. Faltas abonadas não contam. Cópia para consulta do aluno: o boletim oficial, assinado, é o da secretaria.',
  })

  return {
    titulo: `Boletim — ${nome}`,
    subtitulo: [curso, turma ? `Turma ${turma}` : '', periodo?.nome || ''].filter(Boolean).join(' · '),
    escola,
    displayName: identidade.displayName || escola.nome || '',
    // Rodapé no fuso da escola (C5 do P4): o que a tela passar ou o que o servidor manda
    // com a frequência (GET /api/student/attendance); nunca o fuso do navegador.
    fuso: identidade.fuso || attendance.fuso || summary.fuso || undefined,
    geradoEm,
    rodapeEsquerda: [escola.nome, curso].filter(Boolean).join(' · '),
    estilo: trustedHtml('.nota-baixa{color:#cf3943}'),
    secoes,
  }
}

export function boletimAlunoHtml(dados) {
  return printDocumentHtml(boletimAlunoDocument(dados))
}

export function printBoletimAluno(dados, targetWindow) {
  return printDocument(boletimAlunoDocument(dados), targetWindow)
}
