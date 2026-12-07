import { plural } from '../../lib/plural'

// Gráfico de linha pequeno (evolução das notas do aluno, no portal e na ficha do painel).
//
// Alternativa em texto (fase 4, B7; contrato C-PRIMITIVOS do G2: ACS-22): o desenho era um
// SVG sem papel nem nome, mudo para o leitor de tela. Agora o gráfico tem role="img" com um
// resumo ("Evolução das notas: de 6,0 a 9,0 em 3 provas; última 9,0") e, logo depois, uma
// tabela só para o leitor de tela com cada ponto e o seu valor. As props mudam os textos:
// - label: nome do gráfico (padrão 'Evolução das notas');
// - itemLabel: [singular, plural] do que cada ponto é (padrão ['prova', 'provas']);
// - itemHeader e valueHeader: cabeçalhos da tabela (padrão 'Prova' e 'Nota');
// - formatValue(valor): o número no texto (padrão uma casa com vírgula: '8,5').
// Ponto sem valor numérico (nota ainda sem número) aparece na tabela como 'sem valor' e fica
// fora do resumo.

const DEFAULT_ITEM_LABEL = ['prova', 'provas']

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

export function formatChartValue(value) {
  return isNumber(value) ? (Math.round(value * 10) / 10).toFixed(1).replace('.', ',') : 'sem valor'
}

// Resumo do role="img". Exportado para a tela (ou o teste) conferir o mesmo texto.
export function chartSummary(points, { label = 'Evolução das notas', itemLabel = DEFAULT_ITEM_LABEL, formatValue = formatChartValue } = {}) {
  const [one, many] = Array.isArray(itemLabel) && itemLabel.length === 2 ? itemLabel : DEFAULT_ITEM_LABEL
  const values = (points || []).map((point) => point?.value).filter(isNumber)
  if (values.length === 0) return `${label}: sem valores.`
  const count = plural(values.length, one, many)
  const last = formatValue(values[values.length - 1])
  if (values.length === 1) return `${label}: ${last} em ${count}.`
  const low = formatValue(Math.min(...values))
  const high = formatValue(Math.max(...values))
  const range = low === high ? `sempre ${low}` : `de ${low} a ${high}`
  return `${label}: ${range} em ${count}; última ${last}.`
}

export function MiniLineChart({
  points = [], min = 0, max = 10, height = 150,
  label = 'Evolução das notas', itemLabel = DEFAULT_ITEM_LABEL, itemHeader = 'Prova', valueHeader = 'Nota', formatValue = formatChartValue,
}) {
  if (!points.length) return <div className="grid place-items-center text-sm text-muted" style={{ height }}>Sem dados no período.</div>
  const w = 320, h = height, pad = 24
  const span = Math.max(1, max - min)
  const xs = (i) => points.length === 1 ? w / 2 : pad + (i * (w - pad * 2)) / (points.length - 1)
  const ys = (v) => h - pad - ((v - min) / span) * (h - pad * 2)
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xs(i).toFixed(1)} ${ys(p.value).toFixed(1)}`).join(' ')
  // Rótulos em HTML, abaixo do traço (F2b, ACS-09): dentro do SVG (preserveAspectRatio="none")
  // a letra ficava em 9 px, esticada de lado com a largura do cartão e sem acompanhar a escala
  // da fonte. Agora é text-xs (0,75rem, o piso dos rótulos) e cada rótulo ocupa no máximo o vão
  // entre dois pontos (sem passar da borda do cartão), com "..." e o nome inteiro no title
  // quando não cabe.
  const slot = points.length === 1 ? 100 : ((w - pad * 2) / (points.length - 1) / w) * 100
  const chartHeight = h - pad + 6
  const summary = chartSummary(points, { label, itemLabel, formatValue })
  return (
    <div className="relative w-full" style={{ height }}>
      {/* role="img": o leitor de tela lê só o resumo; o desenho e os rótulos de baixo ficam
          dentro dele como apresentação. A tabela com os valores vem depois, fora do img. */}
      <div role="img" aria-label={summary} className="h-full">
        <svg viewBox={`0 0 ${w} ${chartHeight}`} className="block w-full" style={{ height: 'calc(100% - 1.25rem)' }} preserveAspectRatio="none" aria-hidden="true">
          {[0, 0.5, 1].map((t) => <line key={t} x1={pad} x2={w - pad} y1={pad + t * (h - pad * 2)} y2={pad + t * (h - pad * 2)} className="text-border" stroke="currentColor" strokeWidth="0.5" />)}
          <path d={d} fill="none" className="text-primary" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => <circle key={i} cx={xs(i)} cy={ys(p.value)} r="3" className="text-primary" fill="currentColor" />)}
        </svg>
        <div className="relative h-5">
          {points.map((p, i) => {
            // Faixa do rótulo: metade do vão para cada lado do ponto, sem passar da borda.
            const center = (xs(i) / w) * 100
            const start = Math.max(0, center - slot / 2)
            const end = Math.min(100, center + slot / 2)
            return (
              <span
                key={`t${i}`}
                className="absolute top-0 truncate text-center text-xs leading-5 text-subtle"
                style={{ left: `${+start.toFixed(3)}%`, width: `${+(end - start).toFixed(3)}%` }}
                title={p.label}
              >
                {p.label}
              </span>
            )
          })}
        </div>
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr><th scope="col">{itemHeader}</th><th scope="col">{valueHeader}</th></tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={`v${i}`}><td>{p.label}</td><td>{isNumber(p.value) ? formatValue(p.value) : 'sem valor'}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
