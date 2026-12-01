import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter, RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 4, AG4 (contrato M-GUARDA): uma guarda de saída só para texto não salvo, usada pelo
// Caderno e pela nota da unidade agora, e pelo Editor depois (A6). Antes o Caderno não
// tinha guarda nenhuma: trocar de menu apagava o que o aluno escreveu.
const session = vi.hoisted(() => ({ active: true }))
vi.mock('../lib/api', () => ({ hasActiveSession: () => session.active }))

import { SAVE_FIRST_DIALOG_MS, UNSAVED_DEFAULT_MESSAGE, afterUnsavedChangesCheck, hasUnsavedChanges, useUnsavedChangesGuard } from './useUnsavedChangesGuard'
import { UnsavedChangesDialog } from '../components/ui/UnsavedChangesDialog'

function Where() {
  const location = useLocation()
  return <p data-testid="local">{`${location.pathname}${location.search}${location.hash}`}</p>
}

function Tela({ when, onSave, saveFirst, sameScreen, onDiscard }) {
  const guard = useUnsavedChangesGuard({ when, onSave, saveFirst, sameScreen, onDiscard })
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

  // Revisão 2 do AG4: "Sair sem salvar" avisa quem salva sozinho (onDiscard), para o texto
  // não ir com keepalive quando a tela sai; "Continuar aqui" e "Salvar e sair" não avisam.
  it('"Sair sem salvar" chama onDiscard antes de sair; "Continuar aqui" e "Salvar e sair" não', async () => {
    const onDiscard = vi.fn()
    const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    renderGuard({ when: true, onSave, saveFirst: true, onDiscard })
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    let dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('alert')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onDiscard).not.toHaveBeenCalled()

    onSave.mockReset()
    onSave.mockResolvedValue(false)
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('alert')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem salvar' }))
    expect(onDiscard).toHaveBeenCalledTimes(1)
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

  it('sameScreen: a mudança de endereço que a tela diz ser a mesma passa sem gravar nem perguntar', async () => {
    const onSave = vi.fn(() => Promise.resolve(false))
    const sameScreen = (current, next) => current.pathname === next.pathname
    renderGuard({ when: true, onSave, saveFirst: true, sameScreen })
    fireEvent.click(screen.getByRole('link', { name: 'Outra aba' }))
    await waitFor(() => expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno?aba=2'))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    // Outra página continua passando pela guarda.
    fireEvent.click(screen.getByRole('link', { name: 'Início' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  // Revisão do AG4: o "Sair" logo depois de digitar encerrava a sessão antes de gravar e o
  // texto se perdia sem aviso. O portal chama afterUnsavedChangesCheck antes do logout.
  describe('afterUnsavedChangesCheck (o "Sair" do portal)', () => {
    it('sem nada pendente, o Sair roda na hora', () => {
      renderGuard({ when: false })
      const sair = vi.fn()
      afterUnsavedChangesCheck(sair)
      expect(hasUnsavedChanges()).toBe(false)
      expect(sair).toHaveBeenCalledTimes(1)
    })

    it('com algo pendente e saveFirst: grava antes, com a sessão ainda aberta, e só então sai', async () => {
      let finish
      const sair = vi.fn()
      const onSave = vi.fn(() => new Promise((resolve) => { finish = resolve }))
      renderGuard({ when: true, onSave, saveFirst: true })
      expect(hasUnsavedChanges()).toBe(true)
      let result
      act(() => { result = afterUnsavedChangesCheck(sair) })
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(sair).not.toHaveBeenCalled()
      await act(async () => { finish(true) })
      await expect(result).resolves.toBe(true)
      expect(sair).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('com a gravação falhando: o diálogo pergunta; "Continuar aqui" não sai e "Sair sem salvar" sai', async () => {
      const sair = vi.fn()
      const onSave = vi.fn().mockRejectedValue(new Error('Sem conexão com o servidor do IClass.'))
      renderGuard({ when: true, onSave, saveFirst: true })
      let first
      act(() => { first = afterUnsavedChangesCheck(sair) })
      const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Sem conexão com o servidor do IClass.')
      expect(within(dialog).getByRole('button', { name: 'Continuar aqui' })).toHaveFocus()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
      await expect(first).resolves.toBe(false)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(sair).not.toHaveBeenCalled()
      expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno')

      let second
      act(() => { second = afterUnsavedChangesCheck(sair) })
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sair sem salvar' }))
      await expect(second).resolves.toBe(true)
      expect(sair).toHaveBeenCalledTimes(1)
    })

    it('sem saveFirst (o Editor), pergunta antes; "Salvar e sair" grava e sai', async () => {
      const sair = vi.fn()
      const onSave = vi.fn(() => Promise.resolve(true))
      renderGuard({ when: true, onSave })
      let result
      act(() => { result = afterUnsavedChangesCheck(sair) })
      const dialog = await screen.findByRole('dialog')
      expect(onSave).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar e sair' }))
      await expect(result).resolves.toBe(true)
      expect(onSave).toHaveBeenCalledTimes(1)
      expect(sair).toHaveBeenCalledTimes(1)
    })

    // Revisão 2 do AG4: o segundo clique encadeava outro logout no mesmo pedido.
    it('dois pedidos de Sair com a gravação no ar rodam o sair uma vez; depois de "Continuar aqui", o próximo Sair vale de novo', async () => {
      let finish
      const sair = vi.fn()
      const onSave = vi.fn(() => new Promise((resolve) => { finish = resolve }))
      renderGuard({ when: true, onSave, saveFirst: true })
      let first
      let second
      act(() => { first = afterUnsavedChangesCheck(sair) })
      act(() => { second = afterUnsavedChangesCheck(sair) })
      expect(second).toBe(first)
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      await act(async () => { finish(false) })
      const dialog = await screen.findByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
      await expect(first).resolves.toBe(false)
      expect(sair).not.toHaveBeenCalled()

      onSave.mockImplementation(() => Promise.resolve(true))
      let third
      act(() => { third = afterUnsavedChangesCheck(sair) })
      expect(third).not.toBe(first)
      await expect(third).resolves.toBe(true)
      expect(sair).toHaveBeenCalledTimes(1)
    })

    // F0 da fase 4 (contrato M-GUARDA): o logout() e o clearActiveWorkspace() do
    // AuthProvider também consultam esta guarda, e o "Sair" do portal chama o logout()
    // dentro do sair já liberado; a troca de turma do aluno navega dentro dele. Antes, a
    // segunda consulta abria o diálogo outra vez e a navegação parava no useBlocker.
    it('dentro do sair liberado, outra consulta e a navegação do próprio sair passam sem perguntar de novo', async () => {
      const sair = vi.fn()
      const { router } = renderGuard({ when: true })
      let result
      let nested
      let pendingInside
      act(() => {
        result = afterUnsavedChangesCheck(() => {
          pendingInside = hasUnsavedChanges()
          nested = afterUnsavedChangesCheck(sair)
          router.navigate('/aluno/inicio')
        })
      })
      const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
      expect(sair).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem salvar' }))
      await expect(result).resolves.toBe(true)
      expect(pendingInside).toBe(false)
      expect(sair).toHaveBeenCalledTimes(1)
      await expect(nested).resolves.toBe(true)
      expect(await screen.findByText('Página inicial')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('a liberação vale só enquanto o sair roda: depois, a tela que ficou volta a perguntar', async () => {
      const sair = vi.fn()
      renderGuard({ when: true })
      let result
      act(() => { result = afterUnsavedChangesCheck(sair) })
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sair sem salvar' }))
      await expect(result).resolves.toBe(true)
      expect(sair).toHaveBeenCalledTimes(1)
      // A tela continua aberta com o texto pendente (o sair desta vez não saiu dela).
      expect(hasUnsavedChanges()).toBe(true)
      fireEvent.click(screen.getByRole('link', { name: 'Início' }))
      expect(await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })).toBeInTheDocument()
      expect(screen.getByTestId('local').textContent).toBe('/aluno/caderno')
    })

    it('a tela que sai da lista ao desmontar não segura o Sair', () => {
      const { unmount } = renderGuard({ when: true })
      expect(hasUnsavedChanges()).toBe(true)
      unmount()
      expect(hasUnsavedChanges()).toBe(false)
      const sair = vi.fn()
      afterUnsavedChangesCheck(sair)
      expect(sair).toHaveBeenCalledTimes(1)
    })
  })

  it('fora de um roteador de dados (MemoryRouter) a tela abre e só o beforeunload vale', () => {
    render(<MemoryRouter><Tela when /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Início' })).toBeInTheDocument()
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
})
