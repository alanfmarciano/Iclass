import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter, RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, AG4 (contrato M-GUARDA): uma guarda de saída só para texto não salvo, usada pelo
// Caderno e pela nota da unidade agora, e pelo Editor depois (A6). Antes o Caderno não
// tinha guarda nenhuma: trocar de menu apagava o que o aluno escreveu.
const session = vi.hoisted(() => ({ active: true }))
vi.mock('../lib/api', () => ({ hasActiveSession: () => session.active }))

import { SAVE_FIRST_DIALOG_MS, UNSAVED_DEFAULT_MESSAGE, useUnsavedChangesGuard } from './useUnsavedChangesGuard'
import { UnsavedChangesDialog } from '../components/ui/UnsavedChangesDialog'

function Where() {
  const location = useLocation()
  return <p data-testid="local">{`${location.pathname}${location.search}${location.hash}`}</p>
}

function Tela({ when, onSave, saveFirst }) {
  const guard = useUnsavedChangesGuard({ when, onSave, saveFirst })
  return (
    <div>
      <Link to="/aluno/inicio">Início</Link>
      <Link to="/aluno/caderno?aba=2">Outra aba</Link>
      <Link to="#topo">Topo</Link>
      <Where />
      <UnsavedChangesDialog {...guard} title="Você tem anotações não salvas" />
    </div>
  )
}

function renderGuard(props) {
  const router = createMemoryRouter([
    { path: '/aluno/caderno', element: <Tela {...props} /> },
    { path: '/aluno/inicio', element: <><p>Página inicial</p><Where /></> },
  ], { initialEntries: ['/aluno/caderno'] })
  return { ...render(<RouterProvider router={router} />), router }
}

beforeEach(() => { session.active = true })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('[UC-CADERNO-003] useUnsavedChangesGuard + UnsavedChangesDialog', () => {
  it('sem nada pendente, sair passa direto', async () => {
    renderGuard({ when: false })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
  })

  it('com algo pendente e sem onSave: o diálogo pergunta; "Continuar aqui" fica, "Sair sem salvar" sai', async () => {
    renderGuard({ when: true })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    expect(dialog).toHaveAccessibleDescription(UNSAVED_DEFAULT_MESSAGE)
    expect(within(dialog).queryByRole('button', { name: 'Salvar e sair' })).toBeNull()
    // O foco começa na escolha que não perde nada.
    expect(within(dialog).getByRole('button', { name: 'Continuar aqui' })).toHaveFocus()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno')

    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sair sem salvar' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
  })

  it('Esc no diálogo é "Continuar aqui"', async () => {
    renderGuard({ when: true })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    await screen.findByRole('dialog')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno')
  })

  it('saveFirst: grava antes e sai sem diálogo quando a gravação dá certo; outro endereço da mesma tela também passa por aqui, a #âncora não', async () => {
    const onSave = vi.fn(() => Promise.resolve(true))
    renderGuard({ when: true, onSave, saveFirst: true })
    fireEvent.click(screen.getByRole('link', { name: 'Topo' }))
    await waitFor(() => expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno#topo'))
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('link', { name: 'Outra aba' }))
    await waitFor(() => expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno?aba=2'))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledTimes(2)
  })

  it('saveFirst com a gravação falhando: o diálogo mostra o erro; "Salvar e sair" tenta de novo e sai', async () => {
    const onSave = vi.fn()
      .mockRejectedValueOnce(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    renderGuard({ when: true, onSave, saveFirst: true })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Sem conexão com o servidor do IClass')
    expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar e sair' }))
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Não foi possível salvar. Confira a conexão e tente de novo.'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar e sair' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledTimes(3)
  })

  it('saveFirst com a gravação demorando: o diálogo aparece em "Salvando antes de sair…" e sai sozinho quando termina', async () => {
    vi.useFakeTimers()
    let finish
    const onSave = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    renderGuard({ when: true, onSave, saveFirst: true })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    await act(async () => {})
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => { vi.advanceTimersByTime(SAVE_FIRST_DIALOG_MS) })
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('status')).toHaveTextContent('Salvando antes de sair…')
    await act(async () => { finish(true) })
    expect(screen.getByText('Página inicial')).toBeInTheDocument()
  })

  it('com a sessão encerrada (Sair), a ida passa sem perguntar', async () => {
    session.active = false
    renderGuard({ when: true })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
  })

  it('recarregar ou fechar a aba com algo pendente: beforeunload pede a confirmação do navegador; sem pendência, não', () => {
    const { unmount } = renderGuard({ when: true })
    const pending = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(pending)
    expect(pending.defaultPrevented).toBe(true)
    unmount()
    renderGuard({ when: false })
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
  })

  it('fora de um roteador de dados (MemoryRouter) a tela abre e só o beforeunload vale', () => {
    render(<MemoryRouter><Tela when /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Início' })).toBeInTheDocument()
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})
