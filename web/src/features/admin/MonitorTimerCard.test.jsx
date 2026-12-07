import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MonitorTimerCard } from './MonitorTimerCard'

// Fase 4, C1 (ACS-12, D6 do G1): o relógio do Monitor muda a cada segundo e fica fora de
// região viva. Antes o bloco era aria-live="polite" e o leitor de tela falava o relógio sem
// parar.
const fmt = (sec) => (sec == null ? '-' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`)
const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"], [role="marquee"]'

afterEach(cleanup)

describe('[UC-VIVO-001] MonitorTimerCard: relógio do Monitor fora de região viva', () => {
  it('o relógio coletivo mostra o tempo restante sem aria-live nem papel de região viva', () => {
    const { container } = render(<MonitorTimerCard timer={{ collective: true, started: true, remaining: 2025, activeCount: 0 }} format={fmt} />)
    const time = screen.getByText('33:45')
    expect(screen.getByText('Tempo restante')).toBeInTheDocument()
    expect(time.closest(LIVE)).toBeNull()
    expect(container.querySelector(LIVE)).toBeNull()
    expect(screen.getByText('Cronômetro coletivo da turma')).toBeInTheDocument()
    expect(time.className).toContain('text-text')
  })

  it('nos últimos 5 minutos o relógio fica vermelho, ainda sem região viva', () => {
    const { container } = render(<MonitorTimerCard timer={{ collective: true, started: true, remaining: 300 }} format={fmt} />)
    expect(screen.getByText('5:00').className).toContain('text-danger')
    expect(container.querySelector(LIVE)).toBeNull()
  })

  it('antes de começar mostra a duração; por tentativa conta os cronômetros com plural', () => {
    const { rerender } = render(<MonitorTimerCard timer={{ collective: true, started: false, remaining: 3600 }} format={fmt} />)
    expect(screen.getByText('Duração da prova')).toBeInTheDocument()
    expect(screen.getByText('Inicia após a sala de espera')).toBeInTheDocument()
    rerender(<MonitorTimerCard timer={{ collective: false, started: true, remaining: 600, activeCount: 1 }} format={fmt} />)
    expect(screen.getByText('Menor tempo restante')).toBeInTheDocument()
    expect(screen.getByText('1 cronômetro individual em andamento')).toBeInTheDocument()
    rerender(<MonitorTimerCard timer={{ collective: false, started: true, remaining: 600, activeCount: 12 }} format={fmt} />)
    expect(screen.getByText('12 cronômetros individuais em andamento')).toBeInTheDocument()
    rerender(<MonitorTimerCard timer={{ collective: false, started: false, remaining: 3600, activeCount: 0 }} format={fmt} />)
    expect(screen.getByText('Duração por aluno')).toBeInTheDocument()
    expect(screen.getByText('Começa quando cada aluno confirmar o início')).toBeInTheDocument()
  })

  it('encerrada e cronômetro desligado', () => {
    const { rerender } = render(<MonitorTimerCard finished timer={{ collective: true, started: true, remaining: 0 }} format={fmt} />)
    expect(screen.getByText('Aplicação')).toBeInTheDocument()
    expect(screen.getByText('Encerrada').className).toContain('text-info')
    expect(screen.getByText('Cronômetros parados no encerramento')).toBeInTheDocument()
    rerender(<MonitorTimerCard timerEnabled={false} timer={{ collective: true, started: false, remaining: null }} format={fmt} />)
    expect(screen.getByText('Desativado')).toBeInTheDocument()
    expect(screen.queryByText('Inicia após a sala de espera')).toBeNull()
  })
})
