import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MiniLineChart } from './MiniLineChart'

// Fase 4, F2b (ACS-09; decisão D6 do G2), revisão: os rótulos da evolução das notas (ProvasPage
// do aluno e ficha do aluno no painel) ficavam dentro do SVG em 9 px (style fontSize), esticados
// de lado pelo preserveAspectRatio="none" e sem acompanhar a escala da fonte. Rótulo de 9 px
// passa a 0,75rem (text-xs), em HTML, fora do SVG.
describe('[UC-CONTRASTE-014] MiniLineChart · rótulos em rem', () => {
  afterEach(() => cleanup())

  const pontos = [
    { label: 'FUTEC 1', value: 6 },
    { label: 'Avaliação da', value: 7.5 },
    { label: 'FECOP 2', value: 9 },
  ]

  it('os rótulos são texto HTML em text-xs, nenhum <text> no SVG e nenhum tamanho em px', () => {
    const { container } = render(<MiniLineChart points={pontos} />)
    expect(container.querySelectorAll('svg text')).toHaveLength(0)
    for (const ponto of pontos) {
      const rotulo = screen.getByText(ponto.label)
      expect(rotulo.tagName).toBe('SPAN')
      expect(rotulo).toHaveClass('text-xs')
      expect(rotulo).toHaveAttribute('title', ponto.label)
      expect(rotulo.getAttribute('style') || '').not.toMatch(/font-size/)
    }
    expect(container.innerHTML).not.toMatch(/font-size/)
    // O desenho em si é decorativo; os rótulos ficam como texto.
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('cada rótulo fica no vão do seu ponto e não passa da borda', () => {
    render(<MiniLineChart points={pontos} />)
    const [primeiro, meio, ultimo] = pontos.map((p) => screen.getByText(p.label))
    // Pontos em 7,5%, 50% e 92,5%; vão de 42,5%: metade para cada lado, cortada na borda.
    expect([primeiro.style.left, primeiro.style.width]).toEqual(['0%', '28.75%'])
    expect([meio.style.left, meio.style.width]).toEqual(['28.75%', '42.5%'])
    expect([ultimo.style.left, ultimo.style.width]).toEqual(['71.25%', '28.75%'])
  })

  it('um ponto só: rótulo com a largura toda', () => {
    render(<MiniLineChart points={[{ label: 'Única', value: 8 }]} />)
    const rotulo = screen.getByText('Única')
    expect([rotulo.style.left, rotulo.style.width]).toEqual(['0%', '100%'])
  })

  it('sem pontos, a mensagem de vazio continua', () => {
    render(<MiniLineChart points={[]} />)
    expect(screen.getByText('Sem dados no período.')).toBeInTheDocument()
  })
})
