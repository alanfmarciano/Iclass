import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { NowBand } from './NowBand'

afterEach(cleanup)

// C19 (P5-S5): a chamada feita só para um grupo não aparece como lançada na faixa
// "Agora"; o resto da turma continua cobrado.
describe('[UC-GRUPO-003] NowBand · chamada de um grupo só', () => {
  const now = (aula) => ({ aula: { ordem: 1, nome: 'Lógica', inicio: '08:00', fim: '08:50', toleranciaMin: 10, ...aula }, aplicacao: null, online: { count: 0 } })

  it('mostra "feita só para parte da turma" quando o servidor manda chamadaParcial', () => {
    render(<NowBand now={now({ chamadaStatus: 'rascunho', chamadaParcial: true })} onChamada={() => {}} />)
    expect(screen.getByText('Chamada feita só para parte da turma →')).toBeTruthy()
    expect(screen.queryByText(/Chamada lançada/)).toBeNull()
  })

  it('sem grupo, o mesmo texto de antes', () => {
    render(<NowBand now={now({ chamadaStatus: 'rascunho' })} onChamada={() => {}} />)
    expect(screen.getByText('Chamada em rascunho →')).toBeTruthy()
    cleanup()
    render(<NowBand now={now({ chamadaStatus: 'concluida' })} onChamada={() => {}} />)
    expect(screen.getByText('Chamada lançada ✓')).toBeTruthy()
  })
})

// Fase 4, B4 (G4-S2; UXI-06, decisão D9 do G4): com "1.35fr 1fr" (Dashboard) e "1.5fr 1.2fr
// 1fr" (faixa "Agora"), a coluna crescia até caber o texto mais comprido dela (o título com
// "..." não quebra a linha): "Próximos 7 dias" passava da tela a 1024, 1280 e 1366 px. Com
// minmax(0, …) a coluna fica na largura dela. A medida no navegador fica em
// test/e2e/painel-layout.spec.js.
describe('[UC-LAYOUT-004] grades do Dashboard e da faixa "Agora" com minmax(0, …) (UXI-06)', () => {
  const comAula = {
    aula: { ordem: 3, nome: 'Fundamentos de Tecnologia da Informação e Comunicação aplicados', inicio: '08:00', fim: '08:50', toleranciaMin: 10, chamadaStatus: 'rascunho' },
    aplicacao: { status: 'running', titulo: 'Avaliação de Fundamentos de Tecnologia da Informação', entregues: 3, total: 24 },
    online: { count: 18, janelaMin: 5, ultimoAcessoAt: null },
  }

  it('a faixa com aula: três colunas que não passam da largura e células com min-w-0', () => {
    const { container } = render(<NowBand now={comAula} onChamada={() => {}} onProva={() => {}} />)
    const grade = container.firstElementChild
    expect(grade.className.split(/\s+/)).toContain('lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1fr)]')
    const celulas = [...grade.children]
    expect(celulas).toHaveLength(3)
    for (const celula of celulas) expect(celula.className.split(/\s+/)).toContain('min-w-0')
    expect(screen.getByRole('button', { name: /Aula em andamento/ })).toBeTruthy()
  })

  it('nenhuma grade do Dashboard (DashboardPage.jsx e dashboard/*.jsx) tem coluna em fr sem minmax(0, …)', () => {
    const arquivos = [
      join(__dirname, '..', 'DashboardPage.jsx'),
      ...readdirSync(__dirname).filter((nome) => nome.endsWith('.jsx') && !nome.includes('.test.')).map((nome) => join(__dirname, nome)),
    ]
    const grades = []
    for (const arquivo of arquivos) {
      for (const achado of readFileSync(arquivo, 'utf8').matchAll(/grid-cols-\[([^\]]+)\]/g)) grades.push({ arquivo, valor: achado[1] })
    }
    // Pelo menos a faixa "Agora" e as duas linhas de duas colunas do Dashboard.
    expect(grades.map((grade) => grade.arquivo.split(/[\\/]/).pop())).toEqual(expect.arrayContaining(['NowBand.jsx', 'DashboardPage.jsx']))
    for (const { arquivo, valor } of grades) {
      // Colunas separadas por "_" fora dos parênteses.
      for (const coluna of valor.split(/_(?![^(]*\))/)) {
        if (/fr\b/.test(coluna)) expect(coluna, `${arquivo}: grid-cols-[${valor}]`).toMatch(/^minmax\(0,\s*[\d.]+fr\)$/)
      }
    }
  })
})
