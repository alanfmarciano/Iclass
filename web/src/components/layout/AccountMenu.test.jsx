import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountMenu, accountInitials } from './AccountMenu'
import { closeFloatingMenus } from '../../lib/floatingMenus'

// Avatar do topo do painel (fase 3, B1; UXI-07): iniciais do nome (antes, do e-mail:
// "professor@escola" virava "PE") e um menu com Minha conta e Sair.
afterEach(() => { cleanup() })

function renderMenu(props = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<><AccountMenu name="Maria da Silva Souza" email="maria@escola.local" detail="Professor" {...props} /><button type="button">fora</button></>} />
        <Route path="/minha-conta" element={<h1>Página Minha conta</h1>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('[UC-CONTA-001] avatar e menu da conta', () => {
  it('iniciais: primeira e última palavra do nome, sem "da/de/do"; sem nome, o e-mail', () => {
    expect(accountInitials('Maria da Silva Souza', 'x@y')).toBe('MS')
    expect(accountInitials('  joão  ', '')).toBe('J')
    expect(accountInitials('Ana de Oliveira')).toBe('AO')
    expect(accountInitials('', 'professor@teste.local')).toBe('PT')
    expect(accountInitials('', '')).toBe('IC')
  })

  it('abre com Minha conta e Sair, leva para Minha conta e fecha', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Menu da conta: Maria da Silva Souza' })
    expect(button).toHaveTextContent('MS')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: 'Sua conta' })
    expect(menu).toHaveTextContent('maria@escola.local')
    expect(menu).toHaveTextContent('Professor')
    await user.click(screen.getByRole('menuitem', { name: 'Minha conta' }))
    expect(screen.getByRole('heading', { name: 'Página Minha conta' })).toBeInTheDocument()
  })

  it('Sair chama o logout; Esc e um toque fora fecham sem sair', async () => {
    const user = userEvent.setup()
    const onLogout = vi.fn()
    renderMenu({ onLogout })
    const button = screen.getByRole('button', { name: /Menu da conta/ })
    await user.click(button)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()
    await user.click(button)
    fireEvent.mouseDown(screen.getByRole('button', { name: 'fora' }))
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: 'Sair' }))
    expect(onLogout).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('[UC-CONTA-001] menu da conta em tela estreita', () => {
  it('a 320 px, o menu que passaria da borda esquerda é deslocado para dentro da tela', async () => {
    const user = userEvent.setup()
    const original = HTMLElement.prototype.getBoundingClientRect
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      if (this.getAttribute('role') === 'menu') return { left: -1, right: 255, top: 0, bottom: 0, width: 256, height: 0, x: -1, y: 0 }
      return original.call(this)
    })
    try {
      renderMenu()
      await user.click(screen.getByRole('button', { name: 'Menu da conta: Maria da Silva Souza' }))
      expect(screen.getByRole('menu', { name: 'Sua conta' }).style.transform).toBe('translateX(9px)')
    } finally {
      spy.mockRestore()
    }
  })
})

// Fase 4, B5 ajuste 1 (lib/floatingMenus.js): a paleta Ctrl+K abre por cima e pede aos menus
// suspensos do topo que fechem. Antes o menu ficava aberto atrás da paleta e na tela seguinte.
describe('[UC-BUSCA-005] menu da conta fecha quando a paleta Ctrl+K abre por cima', () => {
  it('fecha com o pedido; o foco que estava num item volta ao avatar; com o foco no avatar, ele fica ali', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Menu da conta: Maria da Silva Souza' })
    await user.click(button)
    screen.getByRole('menuitem', { name: 'Sair' }).focus()
    act(() => { closeFloatingMenus() })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
    await user.click(button)
    expect(button).toHaveFocus()
    act(() => { closeFloatingMenus() })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()
    // Fechado, o pedido não mexe em nada (nem no foco de outro lugar).
    const fora = screen.getByRole('button', { name: 'fora' })
    fora.focus()
    act(() => { closeFloatingMenus() })
    expect(fora).toHaveFocus()
  })
})
