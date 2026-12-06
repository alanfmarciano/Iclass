export function MiniLineChart({ points = [], min = 0, max = 10, height = 150 }) {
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
  return (
    <div className="w-full" style={{ height }}>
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
  )
}
