import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MonitorActionBar } from './MonitorActionBar'
import { controlsFor } from './applicationControl'

// Fase 4, C2 (G4-S9; D10 e D11 do G4: UXI-19): a barra do Monitor mostra só o que cabe no
// estado da aplicação. Antes eram 8 botões sempre, com Pausar e Finalizar na prova ainda
// não iniciada.
const NOW = Date.parse('2026-12-07T13:00:00Z')

function renderBar(application, props = {}) {
  const onControl = vi.fn(async () => ({ success: true }))
  const onHistory = vi.fn()
  const onAnalytics = vi.fn()
  render(<MonitorActionBar controls={controlsFor(application, { now: NOW })} canResults onControl={onControl} onHistory={onHistory} onAnalytics={onAnalytics} {...props} />)
  return { onControl, onHistory, onAnalytics }
}

const visibleButtons = () => within(screen.getByTestId('monitor-action-bar')).getAllByRole('button').map((button) => button.getAttribute('aria-label') || button.textContent)

function openMore() {
  fireEvent.click(screen.getByRole('button', { name: 'Mais ações' }))
  return screen.getAllByRole('menuitem').map((item) => item.textContent)
}

describe('[UC-MONITOR-003] MonitorActionBar · controles por estado', () => {
  afterEach(cleanup)

  it('preparada: Iniciar em destaque, +5 min, Aviso à turma e Mais ações; sem Pausar nem Finalizar', () => {
    const { onControl } = renderBar({ status: 'prepared' })
    expect(visibleButtons()).toEqual(['Iniciar prova e avisar alunos', '+5 min', 'Aviso à turma', 'Mais ações'])
    expect(screen.queryByRole('button', { name: 'Pausar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Finalizar' })).toBeNull()
    expect(openMore()).toEqual(['Sala de espera', 'Histórico msgs', 'Analytics', 'Cancelar aplicação'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sala de espera' }))
    expect(onControl).toHaveBeenCalledWith('espera')
  })

  it('Cancelar aplicação pede confirmação; Voltar não cancela; confirmar cancela e fecha', async () => {
    const { onControl } = renderBar({ status: 'prepared' })
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancelar aplicação' }))
    let dialog = screen.getByRole('dialog', { name: 'Cancelar esta aplicação?' })
    expect(dialog).toHaveTextContent('A montagem continua salva em Provas')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Voltar' }))
    expect(onControl).not.toHaveBeenCalled()
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancelar aplicação' }))
    dialog = screen.getByRole('dialog', { name: 'Cancelar esta aplicação?' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar aplicação' })) })
    expect(onControl).toHaveBeenCalledWith('cancelar')
    expect(screen.queryByRole('dialog', { name: 'Cancelar esta aplicação?' })).toBeNull()
  })

  it('cancelar recusado pelo servidor (resposta null) deixa o diálogo aberto', async () => {
    renderBar({ status: 'prepared' }, { onControl: vi.fn(async () => null) })
    openMore()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancelar aplicação' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancelar esta aplicação?' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar aplicação' })) })
    expect(screen.getByRole('dialog', { name: 'Cancelar esta aplicação?' })).toBeInTheDocument()
  })

  it('em andamento: Pausar, +5 min, Aviso à turma, Mais ações e Finalizar por último', () => {
    const { onControl } = renderBar({ status: 'running' })
    expect(visibleButtons()).toEqual(['Pausar', '+5 min', 'Aviso à turma', 'Mais ações', 'Finalizar'])
    expect(screen.getByRole('button', { name: 'Finalizar' })).toHaveClass('ml-auto')
    expect(openMore()).toEqual(['Histórico msgs', 'Analytics'])
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Pausar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar' }))
    expect(onControl.mock.calls.map(([id]) => id)).toEqual(['pausar', 'finalizar'])
  })

  it('pausada: Retomar prova em destaque; sala de espera: Iniciar agora, e Pausar no menu', () => {
    renderBar({ status: 'paused' })
    expect(visibleButtons()[0]).toBe('Retomar prova')
    expect(screen.queryByRole('button', { name: 'Pausar' })).toBeNull()
    cleanup()
    const { onControl } = renderBar({ status: 'waiting', startsAt: NOW + 60_000 })
    expect(visibleButtons()).toEqual(['Iniciar agora', '+5 min', 'Aviso à turma', 'Mais ações', 'Finalizar'])
    expect(openMore()).toEqual(['Pausar', 'Histórico msgs', 'Analytics'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pausar' }))
    expect(onControl).toHaveBeenCalledWith('pausar')
  })

  it('encerrada: Liberar nota e Ver resultados; sem Finalizar, +5 min nem Aviso', () => {
    renderBar({ status: 'finished' })
    expect(visibleButtons()).toEqual(['Liberar nota para o aluno', 'Ver resultados', 'Mais ações'])
    cleanup()
    // Sem Resultados (professor auxiliar): nada que mexa em nota.
    renderBar({ status: 'finished' }, { canResults: false })
    expect(visibleButtons()).toEqual(['Mais ações'])
    expect(openMore()).toEqual(['Histórico msgs'])
  })

  it('cancelada ou sem aplicação: só o histórico, em Mais ações', () => {
    renderBar({ status: 'cancelled' })
    expect(visibleButtons()).toEqual(['Mais ações'])
    cleanup()
    renderBar(null)
    expect(visibleButtons()).toEqual(['Mais ações'])
    expect(openMore()).toEqual(['Histórico msgs', 'Analytics'])
  })
})
