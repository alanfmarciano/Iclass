// Formato dos relatórios na tela e no papel (fase 3, B14 / P4-S10; FUN-12, D6 do P4).
//
// O servidor manda os valores crus (contrato C3): nota de 0 a 10 (número), pct de 0 a 100,
// data 'AAAA-MM-DD' e dataHora 'AAAA-MM-DDTHH:MM' no fuso da escola. Aqui só se formata,
// do mesmo jeito que o CSV do servidor (csvCellText em backend/utils/reports.js): nota com
// uma casa e vírgula, número e porcentagem com vírgula, data DD/MM/AAAA. Nenhuma conta.
//
// reportDocument monta o documento impresso do relatório (printDocument, contrato C5):
// cabeçalho da escola do curso, os filtros, o resumo, os avisos e a tabela com todas as
// linhas; a coluna "Assinatura" fica em branco e larga.
import { fmtGradeValue } from '../../../lib/grades'
import { printDocument, printDocumentHtml, schoolFromBranding, trustedHtml } from '../../../lib/printDocument'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/
const DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/

function numberBR(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const rounded = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)))
  return rounded.replace('.', ',')
}

export function formatDateBR(value) {
  const match = DATE_RE.exec(String(value || ''))
  return match ? `${match[3]}/${match[2]}/${match[1]}` : ''
}

function formatDateTimeBR(value) {
  const match = DATE_TIME_RE.exec(String(value || ''))
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}` : formatDateBR(value)
}

// Valor de uma célula como texto, pelo tipo da coluna. empty: o que aparece sem valor.
export function formatCell(value, tipo, empty = '—') {
  if (value === null || value === undefined || value === '') return empty
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  if (typeof value === 'number') {
    if (tipo === 'nota') return fmtGradeValue(value, empty)
    if (tipo === 'pct') return `${numberBR(value)}%`
    return numberBR(value) || empty
  }
  if (tipo === 'data') return formatDateBR(value) || String(value)
  if (tipo === 'dataHora') return formatDateTimeBR(value) || String(value)
  return String(value)
}

// Números do resumo de cada relatório (as chaves que reportDefinitions.js manda), com o
// rótulo e o tipo. Chave nova de outro relatório aparece com o nome dela em palavras.
const RESUMO_LABELS = {
  alunos: ['Alunos', 'numero'],
  turmas: ['Turmas', 'numero'],
  aulas: ['Aulas', 'numero'],
  frequenciaMedia: ['Frequência média', 'pct'],
  avaliados: ['Alunos avaliados', 'numero'],
  limite: ['Frequência mínima', 'pct'],
  avaliacoes: ['Avaliações', 'numero'],
  progressoMedio: ['Progresso médio', 'pct'],
  ativos: ['Alunos ativos', 'numero'],
  dias: ['Dias sem acesso (a partir de)', 'numero'],
  nuncaEntraram: ['Nunca entraram', 'numero'],
  eventos: ['Liberações e bloqueios no período', 'numero'],
  itens: ['Materiais', 'numero'],
  liberadosAgora: ['Liberados agora', 'numero'],
}

function humanizeKey(key) {
  const words = String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().trim()
  return words ? words[0].toUpperCase() + words.slice(1) : String(key)
}

// [{ chave, rotulo, valor }] do resumo, só com número (ou texto) que dá para mostrar.
export function resumoItems(resumo) {
  if (!resumo || typeof resumo !== 'object' || Array.isArray(resumo)) return []
  return Object.entries(resumo)
    .filter(([, value]) => (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim()))
    .map(([key, value]) => {
      const [rotulo, tipo] = RESUMO_LABELS[key] || [humanizeKey(key), 'numero']
      return { chave: key, rotulo, valor: formatCell(value, tipo) }
    })
}

// Coluna de número fica alinhada à direita (tela e papel).
export function isNumericColumn(coluna) {
  return coluna && ['numero', 'nota', 'pct'].includes(coluna.tipo)
}

// Linha do celular: a primeira coluna com texto é o título; os pares seguintes, com
// rótulo e valor. A tela mostra até 4 e "ver tudo" abre o resto.
export function cardFields(colunas, linha) {
  const cols = Array.isArray(colunas) ? colunas : []
  const titleColumn = cols.find((coluna) => coluna.tipo === 'texto' && coluna.id !== 'turma' && linha[coluna.id]) || cols[0]
  const title = titleColumn ? formatCell(linha[titleColumn.id], titleColumn.tipo) : ''
  const pares = cols
    .filter((coluna) => coluna !== titleColumn && coluna.id !== 'assinatura')
    .map((coluna) => ({ id: coluna.id, rotulo: coluna.rotulo, valor: formatCell(linha[coluna.id], coluna.tipo) }))
  return { title, pares }
}

// Opções do printDocument para um relatório. payload: o JSON de
// GET /api/admin/reports/:id?imprimir=1 ({ relatorio, identidade, fuso }).
export function reportDocument(payload) {
  const relatorio = (payload && payload.relatorio) || {}
  const identidade = payload && payload.identidade && typeof payload.identidade === 'object' ? payload.identidade : null
  const escola = identidade ? schoolFromBranding(identidade) : {}
  const colunas = Array.isArray(relatorio.colunas) ? relatorio.colunas : []
  const linhas = Array.isArray(relatorio.linhas) ? relatorio.linhas : []
  const filtros = Array.isArray(relatorio.filtrosAplicados) ? relatorio.filtrosAplicados : []
  const resumo = resumoItems(relatorio.resumo)
  const avisos = Array.isArray(relatorio.avisos) ? relatorio.avisos.filter(Boolean) : []
  const comAssinatura = colunas.some((coluna) => coluna.id === 'assinatura')
  // Muitas colunas (ou a assinatura, que precisa de espaço): folha deitada.
  const paisagem = colunas.length > 5 || comAssinatura
  const secoes = []
  if (filtros.length) secoes.push({ titulo: 'Filtros', pares: filtros.map((filtro) => [filtro.rotulo, filtro.valor]) })
  if (resumo.length) secoes.push({ titulo: 'Resumo', pares: resumo.map((item) => [item.rotulo, item.valor]) })
  if (avisos.length) secoes.push({ titulo: 'Avisos', paragrafos: avisos })
  secoes.push({
    titulo: `${linhas.length} ${linhas.length === 1 ? 'linha' : 'linhas'}`,
    tabela: {
      colunas: colunas.map((coluna) => coluna.rotulo),
      alinhar: colunas.map((coluna) => (isNumericColumn(coluna) ? 'direita' : '')),
      linhas: linhas.map((linha) => colunas.map((coluna) => (coluna.id === 'assinatura' ? '' : formatCell(linha[coluna.id], coluna.tipo, '')))),
      vazio: 'Nenhuma linha com estes filtros.',
    },
  })
  const subtitulo = filtros.filter((filtro) => ['curso', 'turma', 'periodo'].includes(filtro.id)).map((filtro) => filtro.valor).join(' · ')
  return {
    titulo: relatorio.titulo || 'Relatório',
    subtitulo,
    orientacao: paisagem ? 'paisagem' : 'retrato',
    escola,
    displayName: (identidade && identidade.displayName) || escola.nome || '',
    fuso: payload && payload.fuso,
    geradoEm: relatorio.geradoEm,
    rodapeEsquerda: [escola.nome, relatorio.titulo].filter(Boolean).join(' · '),
    // A coluna de assinatura (lista de alunos) fica larga, com a linha alta para assinar.
    estilo: comAssinatura
      ? trustedHtml(`table:not(.pares) td:nth-child(${colunas.findIndex((coluna) => coluna.id === 'assinatura') + 1}){min-width:200px;height:30px}`)
      : undefined,
    secoes,
  }
}

export function reportHtml(payload) {
  return printDocumentHtml(reportDocument(payload))
}

export function printReport(payload, targetWindow) {
  return printDocument(reportDocument(payload), targetWindow)
}
