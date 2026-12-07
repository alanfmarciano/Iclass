import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { chartSummary, MiniLineChart } from './MiniLineChart'

// Rótulo visível de baixo do gráfico (o mesmo texto também está na tabela para o leitor de
// tela, desde o B7).
const rotuloVisivel = (texto) => screen.getByText(texto, { selector: 'span' })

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
      const rotulo = rotuloVisivel(ponto.label)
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
    const [primeiro, meio, ultimo] = pontos.map((p) => rotuloVisivel(p.label))
    // Pontos em 7,5%, 50% e 92,5%; vão de 42,5%: metade para cada lado, cortada na borda.
    expect([primeiro.style.left, primeiro.style.width]).toEqual(['0%', '28.75%'])
    expect([meio.style.left, meio.style.width]).toEqual(['28.75%', '42.5%'])
    expect([ultimo.style.left, ultimo.style.width]).toEqual(['71.25%', '28.75%'])
  })

  it('um ponto só: rótulo com a largura toda', () => {
    render(<MiniLineChart points={[{ label: 'Única', value: 8 }]} />)
    const rotulo = rotuloVisivel('Única')
    expect([rotulo.style.left, rotulo.style.width]).toEqual(['0%', '100%'])
  })

  it('sem pontos, a mensagem de vazio continua', () => {
    render(<MiniLineChart points={[]} />)
    expect(screen.getByText('Sem dados no período.')).toBeInTheDocument()
  })
})

// Fase 4, B7 (ACS-22; contrato C-PRIMITIVOS do G2): o gráfico "Evolução das notas" (portal do
// aluno e ficha do aluno no painel) era um SVG sem papel nem nome: o leitor de tela não lia
// nada (sonda: role e label nulos).
describe('[UC-PRIMITIVO-007] MiniLineChart: role=img com resumo e tabela para o leitor de tela', () => {
  afterEach(() => cleanup())

  const notas = [
    { label: 'FUTEC 1', value: 6 },
    { label: 'Avaliação da', value: 7.5 },
    { label: 'FECOP 2', value: 9 },
  ]

  it('role=img com o resumo das notas; o desenho e os rótulos ficam dentro dele', () => {
    const { container } = render(<MiniLineChart points={notas} />)
    const grafico = screen.getByRole('img', { name: 'Evolução das notas: de 6,0 a 9,0 em 3 provas; última 9,0.' })
    expect(grafico).toContainElement(container.querySelector('svg'))
    expect(grafico).toContainElement(rotuloVisivel('FUTEC 1'))
  })

  it('tabela só para o leitor de tela, fora do img, com cada ponto e o valor em pt-BR', () => {
    render(<MiniLineChart points={notas} />)
    const tabela = screen.getByRole('table', { name: 'Evolução das notas' })
    expect(tabela).toHaveClass('sr-only')
    expect(screen.getByRole('img')).not.toContainElement(tabela)
    expect(within(tabela).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Prova', 'Nota'])
    const linhas = within(tabela).getAllByRole('row').slice(1).map((tr) => within(tr).getAllByRole('cell').map((td) => td.textContent))
    expect(linhas).toEqual([['FUTEC 1', '6,0'], ['Avaliação da', '7,5'], ['FECOP 2', '9,0']])
  })

  it('textos trocáveis pelas props (nome, item, cabeçalhos e formato)', () => {
    render(<MiniLineChart points={[{ label: 'Jan', value: 80 }, { label: 'Fev', value: 95 }]} max={100}
      label="Frequência por mês" itemLabel={['mês', 'meses']} itemHeader="Mês" valueHeader="Frequência"
      formatValue={(v) => `${v}%`} />)
    expect(screen.getByRole('img', { name: 'Frequência por mês: de 80% a 95% em 2 meses; última 95%.' })).toBeInTheDocument()
    const tabela = screen.getByRole('table', { name: 'Frequência por mês' })
    expect(within(tabela).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Mês', 'Frequência'])
    expect(within(tabela).getByText('95%')).toBeInTheDocument()
  })

  it('resumo de um ponto, de valores iguais e de pontos sem número', () => {
    expect(chartSummary([{ label: 'P1', value: 8.25 }])).toBe('Evolução das notas: 8,3 em 1 prova.')
    expect(chartSummary([{ value: 7 }, { value: 7 }])).toBe('Evolução das notas: sempre 7,0 em 2 provas; última 7,0.')
    // Nota ainda sem número (null) fica fora do resumo e aparece como "sem valor" na tabela.
    expect(chartSummary([{ value: 6 }, { value: null }, { value: 8 }])).toBe('Evolução das notas: de 6,0 a 8,0 em 2 provas; última 8,0.')
    expect(chartSummary([{ value: null }])).toBe('Evolução das notas: sem valores.')
    render(<MiniLineChart points={[{ label: 'P1', value: 6 }, { label: 'P2', value: null }]} />)
    expect(within(screen.getByRole('table')).getByText('sem valor')).toBeInTheDocument()
  })

  it('sem pontos, só a mensagem de vazio (sem img nem tabela)', () => {
    render(<MiniLineChart points={[]} />)
    expect(screen.getByText('Sem dados no período.')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })
})
