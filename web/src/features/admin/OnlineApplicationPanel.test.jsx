import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OnlineApplicationPanel } from './OnlineApplicationPanel'

// Fase 4, C2 (G4-S9; D11 do G4: UXI-19): o cartão "Aplicação online" de Provas mostrava
// Pausar, Retomar, Finalizar e Bloquear sempre, também sem aplicação ou com a prova só
// preparada. Agora os controles vêm de controlsFor, como no Monitor.
function renderPanel(activeApplication, props = {}) {
  const handlers = { onSave: vi.fn(), onOpenMonitor: vi.fn(), onAudience: vi.fn(), onControl: vi.fn() }
  render(
    <OnlineApplicationPanel
      activeApplication={activeApplication}
      runningApplication={null}
      busy={null}
      runningMessage="Há uma aplicação em andamento desta prova."
      describeAudience={() => 'Turma inteira'}
      {...handlers}
      {...props}
    />,
  )
  return handlers
}

const group = () => screen.queryByRole('group', { name: 'Controles da aplicação' })
const groupButtons = () => within(group()).getAllByRole('button').map((button) => button.textContent)

describe('[UC-APLICACAO-003] Provas · controles da aplicação pelo estado', () => {
  afterEach(cleanup)

  it('sem aplicação: só salvar e preparar, sem Pausar, Retomar, Finalizar nem Bloquear', () => {
    const { onSave } = renderPanel(null)
    expect(group()).toBeNull()
    for (const name of ['Pausar', 'Retomar', 'Finalizar', 'Bloquear']) expect(screen.queryByRole('button', { name })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Preparar e abrir monitor' }))
    expect(onSave).toHaveBeenCalledWith(true)
  })

  it('preparada: Abrir Monitor e Cancelar aplicação; sem Pausar nem Finalizar', () => {
    const application = { id: 'app_1', status: 'prepared' }
    const { onControl, onOpenMonitor } = renderPanel(application)
    expect(group()).toHaveAttribute('data-estado', 'preparada')
    expect(within(group()).getByText('Preparada')).toBeInTheDocument()
    expect(groupButtons()).toEqual(['Abrir Monitor', 'Cancelar aplicação'])
    fireEvent.click(within(group()).getByRole('button', { name: 'Abrir Monitor' }))
    expect(onOpenMonitor).toHaveBeenCalledWith(application)
    fireEvent.click(within(group()).getByRole('button', { name: 'Cancelar aplicação' }))
    expect(onControl).toHaveBeenCalledWith('cancelar')
  })

  it('em andamento: Pausar e Finalizar; o Abrir Monitor fica só no aviso da prova em andamento', () => {
    const application = { id: 'app_1', status: 'running' }
    const { onControl } = renderPanel(application, { runningApplication: application })
    expect(groupButtons()).toEqual(['Pausar', 'Finalizar'])
    expect(screen.getAllByRole('button', { name: 'Abrir Monitor' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Preparar e abrir monitor' })).toBeDisabled()
    fireEvent.click(within(group()).getByRole('button', { name: 'Pausar' }))
    fireEvent.click(within(group()).getByRole('button', { name: 'Finalizar' }))
    expect(onControl.mock.calls.map(([id]) => id)).toEqual(['pausar', 'finalizar'])
  })

  it('pausada: Retomar prova e Finalizar', () => {
    renderPanel({ id: 'app_1', status: 'paused' })
    expect(groupButtons()).toEqual(['Abrir Monitor', 'Retomar prova', 'Finalizar'])
  })

  it('encerrada ou cancelada: nenhum controle', () => {
    renderPanel({ id: 'app_1', status: 'finished' })
    expect(group()).toBeNull()
    cleanup()
    renderPanel({ id: 'app_1', status: 'cancelled' })
    expect(group()).toBeNull()
  })

  it('o botão do controle em andamento mostra o carregamento', () => {
    renderPanel({ id: 'app_1', status: 'running' }, { busy: 'pause' })
    expect(within(group()).getByRole('button', { name: 'Pausar' })).toHaveAttribute('aria-busy', 'true')
  })
})
