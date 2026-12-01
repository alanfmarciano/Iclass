// Formato dos relatórios na tela e no papel (fase 3, B14 / P4-S10; FUN-12, D6 do P4).
//
// O servidor manda os valores crus (contrato C3): nota de 0 a 10 (número), pct de 0 a 100,
// data 'AAAA-MM-DD' e dataHora 'AAAA-MM-DDTHH:MM' no fuso da escola. Aqui só se formata,
// do mesmo jeito que o CSV do servidor (csvCellText em backend/utils/reports.js): nota com
// uma casa e vírgula, número e porcentagem com vírgula, data DD/MM/AAAA. Nenhuma conta.
//
// reportDocument monta o documento impresso do relatório (printDocument, contrato C5):
// cabeçalho da escola do curso, os filtros, o resumo, os avisos e a tabela com todas as
// linhas; a coluna "Assinatura" fica em branco e larga. A tabela sempre cabe na folha
// (tableLayout): retrato, paisagem, letra menor ou, se for larga demais, em partes.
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
  // Responsáveis a avisar (B20)
  aAvisar: ['Ainda sem aviso', 'numero'],
  avisados: ['Já avisados', 'numero'],
  semContato: ['Sem contato do responsável', 'numero'],
  maiores: ['Maiores de idade', 'numero'],
  // Entregas pendentes (C23)
  tarefas: ['Tarefas abertas', 'numero'],
  pendentes: ['Entregas pendentes', 'numero'],
  alunosComPendencia: ['Alunos com pendência', 'numero'],
  foraDoPrazo: ['Fora do prazo', 'numero'],
  paraCorrigir: ['Esperando correção', 'numero'],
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

// Ordem da coluna no cartão (o 'cartao' que o relatório declara, de 1 a 99); sem ele, vem
// depois das que têm.
function cardRank(coluna) {
  const rank = coluna && coluna.cartao
  return Number.isInteger(rank) && rank >= 1 && rank <= 99 ? rank : 100
}

// Linha do celular: a primeira coluna com texto é o título; os pares seguintes, com
// rótulo e valor. A tela mostra até 4 e "ver tudo" abre o resto. As colunas com 'cartao'
// vêm primeiro, na ordem dele (o que o relatório quer à vista); as outras, na ordem das
// colunas.
export function cardFields(colunas, linha) {
  const cols = Array.isArray(colunas) ? colunas : []
  const titleColumn = cols.find((coluna) => coluna.tipo === 'texto' && coluna.id !== 'turma' && linha[coluna.id]) || cols[0]
  const title = titleColumn ? formatCell(linha[titleColumn.id], titleColumn.tipo) : ''
  const pares = cols
    .filter((coluna) => coluna !== titleColumn && coluna.id !== 'assinatura')
    .map((coluna, index) => ({ coluna, index, rank: cardRank(coluna) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ coluna }) => ({ id: coluna.id, rotulo: coluna.rotulo, valor: formatCell(linha[coluna.id], coluna.tipo) }))
  return { title, pares }
}

// ------------------------------------------------------------------ tabela no papel
// A tabela do relatório precisa caber na folha: com table-layout fixo, cada coluna recebe
// a largura que o conteúdo pede (estimada pelo número de caracteres) e nunca encolhe até
// uma letra por linha. Se não couber nem deitada com a letra menor, a tabela é dividida
// em partes (uma depois da outra, cada uma começando em folha nova), e a coluna do aluno
// (e a da turma) se repete em cada parte. É o caso do quadro de notas (Notas da turma e
// "Imprimir quadro"), com uma coluna por avaliação.

// Largura útil da folha A4 menos as margens do @page do printDocument (12 mm de cada
// lado), em px a 96 dpi, com 3% de folga.
const MM_PX = 96 / 25.4
export const PAGE_WIDTH_PX = Object.freeze({
  retrato: Math.floor((210 - 24) * MM_PX * 0.97),
  paisagem: Math.floor((297 - 24) * MM_PX * 0.97),
})
// Tamanhos de letra da tabela, do normal ao menor que ainda se lê bem no papel.
export const TABLE_FONT_STEPS = [12, 10]
// Largura média de um caractere de Arial, em em (o cabeçalho é em negrito).
const CHAR_EM = 0.56
const HEAD_CHAR_EM = 0.62
// Espaço interno da célula (4 px de cada lado) e a borda.
const CELL_EXTRA_PX = 9
// Texto comum: entre 6 e 28 caracteres por linha (nome e e-mail longos quebram em duas).
const TEXT_MIN_CHARS = 6
const TEXT_MAX_CHARS = 28
const SIGNATURE_CHARS = 32
// Colunas que se repetem em cada parte, para cada linha continuar identificada.
const REPEATED_COLUMNS = ['turma', 'aluno']

function longestWord(value) {
  return String(value ?? '').split(/\s+/).reduce((max, word) => Math.max(max, word.length), 0)
}

// Quanto cada coluna pede: { chars } do conteúdo (já formatado) e { headChars }, a maior
// palavra do cabeçalho (o cabeçalho quebra entre palavras, nunca no meio de uma).
export function columnNeeds(colunas, celulas) {
  const rows = Array.isArray(celulas) ? celulas : []
  return (Array.isArray(colunas) ? colunas : []).map((coluna, index) => {
    const headChars = longestWord(coluna.rotulo)
    if (coluna.id === 'assinatura') return { chars: SIGNATURE_CHARS, headChars }
    const longest = rows.reduce((max, row) => Math.max(max, String((row && row[index]) ?? '').length), 0)
    if (isNumericColumn(coluna)) return { chars: Math.max(longest, 3), headChars }
    if (coluna.tipo === 'data' || coluna.tipo === 'dataHora') return { chars: Math.max(longest, 10), headChars }
    return { chars: Math.min(TEXT_MAX_CHARS, Math.max(TEXT_MIN_CHARS, longest)), headChars }
  })
}

function columnPx(need, font) {
  return Math.ceil(Math.max(need.chars * font * CHAR_EM, need.headChars * font * HEAD_CHAR_EM) + CELL_EXTRA_PX)
}

function partWidth(indices, needs, font) {
  return indices.reduce((sum, index) => sum + columnPx(needs[index], font), 0)
}

// Folha, letra e partes da tabela: { orientacao, fonte, partes: [[índices das colunas]],
// repetidas: [índices] }. Poucas colunas (até 5, sem assinatura) que cabem em pé: retrato.
// Senão, deitada, com a letra normal ou a menor; se nem assim couber, em partes.
export function tableLayout(colunas, celulas) {
  const cols = Array.isArray(colunas) ? colunas : []
  const needs = columnNeeds(cols, celulas)
  const all = cols.map((_, index) => index)
  const comAssinatura = cols.some((coluna) => coluna.id === 'assinatura')
  const [normal, small] = [TABLE_FONT_STEPS[0], TABLE_FONT_STEPS[TABLE_FONT_STEPS.length - 1]]
  if (cols.length <= 5 && !comAssinatura && partWidth(all, needs, normal) <= PAGE_WIDTH_PX.retrato) {
    return { orientacao: 'retrato', fonte: normal, partes: [all], repetidas: [] }
  }
  for (const font of TABLE_FONT_STEPS) {
    if (partWidth(all, needs, font) <= PAGE_WIDTH_PX.paisagem) return { orientacao: 'paisagem', fonte: font, partes: [all], repetidas: [] }
  }
  // Sem linhas, só o cabeçalho: uma tabela só (as partes repetiriam "Nenhuma linha").
  if (!(Array.isArray(celulas) && celulas.length)) return { orientacao: 'paisagem', fonte: small, partes: [all], repetidas: [] }
  let repetidas = all.filter((index) => REPEATED_COLUMNS.includes(cols[index].id))
  if (!repetidas.length) repetidas = all.slice(0, 1)
  const resto = all.filter((index) => !repetidas.includes(index))
  const partes = []
  let atual = [...repetidas]
  resto.forEach((index) => {
    const tentativa = [...atual, index]
    // A coluna entra na parte se couber; a parte que só tem as repetidas leva a coluna de
    // qualquer jeito (o texto quebra dentro dela).
    if (atual.length > repetidas.length && partWidth(tentativa, needs, small) > PAGE_WIDTH_PX.paisagem) {
      partes.push(atual)
      atual = [...repetidas, index]
    } else {
      atual = tentativa
    }
  })
  partes.push(atual)
  // A primeira parte segue a ordem original das colunas (o aluno onde ele estava).
  partes[0] = [...partes[0]].sort((a, b) => a - b)
  return { orientacao: 'paisagem', fonte: small, partes, repetidas }
}

// Largura de cada coluna de uma parte, em % (somam 100).
function partPercents(indices, needs, font) {
  const widths = indices.map((index) => columnPx(needs[index], font))
  const total = widths.reduce((sum, width) => sum + width, 0) || 1
  return widths.map((width) => (width / total) * 100)
}

function joinLabels(labels) {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`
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
  const celulas = linhas.map((linha) => colunas.map((coluna) => (coluna.id === 'assinatura' ? '' : formatCell(linha[coluna.id], coluna.tipo, ''))))
  // Folha deitada com muitas colunas ou com a assinatura (que precisa de espaço); letra
  // menor e partes quando a tabela é larga demais (tableLayout).
  const layout = tableLayout(colunas, celulas)
  const needs = columnNeeds(colunas, celulas)
  const secoes = []
  if (filtros.length) secoes.push({ titulo: 'Filtros', pares: filtros.map((filtro) => [filtro.rotulo, filtro.valor]) })
  if (resumo.length) secoes.push({ titulo: 'Resumo', pares: resumo.map((item) => [item.rotulo, item.valor]) })
  if (avisos.length) secoes.push({ titulo: 'Avisos', paragrafos: avisos })
  const linhasTitulo = `${linhas.length} ${linhas.length === 1 ? 'linha' : 'linhas'}`
  const totalPartes = layout.partes.length
  const repetidasRotulos = layout.repetidas.map((index) => colunas[index].rotulo)
  layout.partes.forEach((indices, parte) => {
    const comAssinaturaNaParte = indices.some((index) => colunas[index].id === 'assinatura')
    const paragrafos = []
    if (totalPartes > 1) {
      const proprias = indices.filter((index) => !layout.repetidas.includes(index)).map((index) => colunas[index].rotulo)
      if (parte === 0) {
        paragrafos.push(`A tabela tem ${colunas.length} colunas e foi dividida em ${totalPartes} partes para caber na folha. ${repetidasRotulos.length === 1 ? `A coluna ${repetidasRotulos[0]} se repete` : `As colunas ${joinLabels(repetidasRotulos)} se repetem`} em cada parte.`)
      }
      if (proprias.length) paragrafos.push(`Colunas desta parte: de ${proprias[0]} a ${proprias[proprias.length - 1]}.`)
    }
    secoes.push({
      titulo: totalPartes > 1 ? `${linhasTitulo} · parte ${parte + 1} de ${totalPartes}` : linhasTitulo,
      quebraAntes: parte > 0,
      paragrafos,
      tabela: {
        classe: `relatorio${comAssinaturaNaParte ? ' assinar' : ''}`,
        larguras: partPercents(indices, needs, layout.fonte),
        colunas: indices.map((index) => colunas[index].rotulo),
        alinhar: indices.map((index) => (isNumericColumn(colunas[index]) ? 'direita' : '')),
        linhas: celulas.map((row) => indices.map((index) => row[index])),
        vazio: 'Nenhuma linha com estes filtros.',
      },
    })
  })
  const subtitulo = filtros.filter((filtro) => ['curso', 'turma', 'periodo'].includes(filtro.id)).map((filtro) => filtro.valor).join(' · ')
  const fonte = layout.fonte
  return {
    titulo: relatorio.titulo || 'Relatório',
    subtitulo,
    orientacao: layout.orientacao,
    escola,
    displayName: (identidade && identidade.displayName) || escola.nome || '',
    fuso: payload && payload.fuso,
    geradoEm: relatorio.geradoEm,
    rodapeEsquerda: [escola.nome, relatorio.titulo].filter(Boolean).join(' · '),
    // Tabela de largura fixa: cada coluna com a largura calculada, o texto quebra entre
    // palavras (e-mail longo quebra onde precisar) e a linha da assinatura fica alta.
    estilo: trustedHtml([
      `table.relatorio{table-layout:fixed;width:100%;font-size:${fonte}px}`,
      'table.relatorio th,table.relatorio td{padding:3px 4px;word-break:normal;overflow-wrap:anywhere}',
      // O cabeçalho de coluna de número também quebra entre palavras (o padrão do
      // printDocument deixa th.num numa linha só, e "Avaliação: Unidade 4" invadia a vizinha).
      `table.relatorio thead th,table.relatorio thead th.num{text-transform:none;letter-spacing:0;font-size:${fonte}px;white-space:normal;overflow-wrap:break-word}`,
      'table.relatorio.assinar td{height:30px}',
    ].join('\n')),
    secoes,
  }
}

export function reportHtml(payload) {
  return printDocumentHtml(reportDocument(payload))
}

export function printReport(payload, targetWindow) {
  return printDocument(reportDocument(payload), targetWindow)
}
