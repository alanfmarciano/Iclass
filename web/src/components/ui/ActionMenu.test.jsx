import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Clock } from 'lucide-react'
import { ActionMenu } from './ActionMenu'
import { Modal } from './Modal'

function itemsWith(spies = {}) {
  return [
    { id: 'tempo', label: 'Dar mais tempo', icon: Clock, onSelect: spies.tempo || vi.fn() },
    { id: 'mensagem', label: 'Mandar mensagem', onSelect: spies.mensagem || vi.fn() },
    { type: 'separator', id: 'sep' },
    { id: 'liberar', label: 'Liberar o foco', onSelect: spies.liberar || vi.fn(), disabled: true },
    { id: 'tirar', label: 'Tirar da prova', tone: 'danger', onSelect: spies.tirar || vi.fn() },
  ]
}

function renderMenu(props = {}) {
  return render(
    <MemoryRouter>
      <button type="button">Antes</button>
      <ActionMenu label="Ações de Ana Souza" items={itemsWith()} {...props} />
      <button type="button">Depois</button>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('[UC-PRIMITIVO-001] ActionMenu (contrato C14): menu de ações pelo teclado', () => {
  it('botão com aria-haspopup=menu e nome; aberto, aria-expanded e aria-controls apontam para o menu', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).not.toHaveAttribute('aria-controls')
    expect(screen.queryByRole('menu')).toBeNull()

    await user.click(button)
    const menu = screen.getByRole('menu', { name: 'Ações de Ana Souza' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', menu.id)
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Dar mais tempo', 'Mandar mensagem', 'Liberar o foco', 'Tirar da prova'])
    items.forEach((item) => expect(item).toHaveAttribute('tabindex', '-1'))
    expect(within(menu).getByRole('separator')).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'Liberar o foco' })).toHaveAttribute('aria-disabled', 'true')
    expect(items[0]).toHaveFocus()
  })

  it('Enter abre no primeiro item; setas dão a volta; Home, End e a primeira letra (sem acento) movem o foco', async () => {
    const user = userEvent.setup()
    renderMenu()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Ações de Ana Souza' })).toHaveFocus()
    await user.keyboard('{Enter}')
    const item = (name) => screen.getByRole('menuitem', { name })
    expect(item('Dar mais tempo')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item('Mandar mensagem')).toHaveFocus()
    // O item desligado continua na ordem das setas (o leitor de tela o anuncia como indisponível).
    await user.keyboard('{ArrowDown}')
    expect(item('Liberar o foco')).toHaveFocus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(item('Dar mais tempo')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(item('Tirar da prova')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(item('Dar mais tempo')).toHaveFocus()
    await user.keyboard('{End}')
    expect(item('Tirar da prova')).toHaveFocus()
    await user.keyboard('m')
    expect(item('Mandar mensagem')).toHaveFocus()
    await user.keyboard('D')
    expect(item('Dar mais tempo')).toHaveFocus()
  })

  it('seta para baixo no botão abre no primeiro item; seta para cima abre no último', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    button.focus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Tirar da prova' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Dar mais tempo' })).toHaveFocus()
  })

  it('Esc fecha e devolve o foco ao botão; Tab fecha e segue para o próximo da página', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    await user.click(button)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-expanded', 'false')

    await user.keyboard('{Enter}')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.tab()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Depois' })).toHaveFocus()

    await user.tab({ shift: true })
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.tab({ shift: true })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Antes' })).toHaveFocus()
  })

  it('escolher fecha, devolve o foco ao botão e chama onSelect; item desligado não faz nada', async () => {
    const user = userEvent.setup()
    const spies = { tempo: vi.fn(), liberar: vi.fn() }
    render(<MemoryRouter><ActionMenu label="Ações de Ana Souza" items={itemsWith(spies)} /></MemoryRouter>)
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    await user.click(button)
    await user.click(screen.getByRole('menuitem', { name: 'Liberar o foco' }))
    expect(spies.liberar).not.toHaveBeenCalled()
    expect(screen.getByRole('menu')).toBeInTheDocument()

    await user.keyboard('{Home}{Enter}')
    expect(spies.tempo).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()

    await user.click(button)
    await user.keyboard(' ')
    expect(spies.tempo).toHaveBeenCalledTimes(2)
  })

  it('clique fora fecha sem roubar o foco; clicar no botão de novo fecha', async () => {
    const user = userEvent.setup()
    renderMenu()
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    await user.click(button)
    await user.click(screen.getByRole('button', { name: 'Antes' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Antes' })).toHaveFocus()
    await user.click(button)
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.click(button)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('item com to é link do roteador; com showLabel o texto é o nome do botão', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/alunos']}>
        <Routes>
          <Route path="/alunos" element={<ActionMenu label="Mais ações" showLabel items={[{ id: 'ficha', label: 'Abrir a ficha', to: '/alunos/7' }]} />} />
          <Route path="/alunos/7" element={<h1>Ficha da Ana</h1>} />
        </Routes>
      </MemoryRouter>,
    )
    const button = screen.getByRole('button', { name: 'Mais ações' })
    expect(button).not.toHaveAttribute('aria-label')
    expect(button).toHaveTextContent('Mais ações')
    await user.click(button)
    const link = screen.getByRole('menuitem', { name: 'Abrir a ficha' })
    expect(link.tagName).toBe('A')
    expect(link).toHaveAttribute('href', '/alunos/7')
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: 'Ficha da Ana' })).toBeInTheDocument()
  })

  it('Espaço num item que é link (to ou href) escolhe o item, sem rolar a página', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <MemoryRouter initialEntries={['/alunos']}>
        <Routes>
          <Route path="/alunos" element={(
            <ActionMenu label="Ações de Ana Souza" items={[
              { id: 'tempo', label: 'Dar mais tempo', onSelect: vi.fn() },
              { id: 'ficha', label: 'Abrir a ficha', to: '/alunos/7', onSelect },
              { id: 'manual', label: 'Baixar o manual', href: '#manual' },
            ]} />
          )} />
          <Route path="/alunos/7" element={<h1>Ficha da Ana</h1>} />
        </Routes>
      </MemoryRouter>,
    )
    const button = screen.getByRole('button', { name: 'Ações de Ana Souza' })
    button.focus()
    await user.keyboard('{ArrowUp}')
    const manual = screen.getByRole('menuitem', { name: 'Baixar o manual' })
    expect(manual).toHaveFocus()
    const clicks = vi.fn()
    manual.addEventListener('click', (event) => { clicks(); event.preventDefault() })
    // O keydown de Espaço é cancelado (o navegador não rola a página) e o link é clicado.
    let notCanceled
    act(() => { notCanceled = manual.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })) })
    expect(notCanceled).toBe(false)
    expect(clicks).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(button).toHaveFocus()

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Abrir a ficha' })).toHaveFocus()
    await user.keyboard(' ')
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('heading', { name: 'Ficha da Ana' })).toBeInTheDocument()
  })

  it('sem itens o botão não aparece; separador na ponta ou repetido some', async () => {
    const user = userEvent.setup()
    const { container, rerender } = render(<ActionMenu label="Ações" items={[null, { type: 'separator' }]} />)
    expect(container).toBeEmptyDOMElement()
    rerender(<ActionMenu label="Ações" items={[{ type: 'separator', id: 'a' }, { id: 'x', label: 'Um', onSelect: vi.fn() }, { type: 'separator', id: 'b' }, { type: 'separator', id: 'c' }, { id: 'y', label: 'Dois', onSelect: vi.fn() }, { type: 'separator', id: 'd' }]} />)
    await user.click(screen.getByRole('button', { name: 'Ações' }))
    expect(screen.getAllByRole('separator')).toHaveLength(1)
  })

  it('a lista que esvazia com o menu aberto fecha o menu', async () => {
    const user = userEvent.setup()
    function Harness() {
      const [items, setItems] = useState([{ id: 'x', label: 'Esvaziar', onSelect: () => {} }])
      return (
        <>
          <ActionMenu label="Ações" items={items} />
          <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setItems([])}>Limpar</button>
        </>
      )
    }
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Ações' }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Limpar' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ações' })).toBeNull()
  })

  it('com medidas, o menu fica fixo junto ao botão em document.body; dentro de um diálogo, no próprio diálogo', async () => {
    const user = userEvent.setup()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 132, left: 300, right: 332, width: 32, height: 32, x: 300, y: 100, toJSON() {} })
    const { unmount } = renderMenu()
    await user.click(screen.getByRole('button', { name: 'Ações de Ana Souza' }))
    const menu = screen.getByRole('menu')
    expect(menu.parentElement).toBe(document.body)
    expect(menu.style.position).toBe('fixed')
    expect(menu.style.top).toBe('136px')
    await user.keyboard('{Escape}')
    unmount()

    render(
      <MemoryRouter>
        <Modal open title="Aluno" onClose={() => {}}>
          <ActionMenu label="Ações do aluno" items={itemsWith()} />
        </Modal>
      </MemoryRouter>,
    )
    await user.click(screen.getByRole('button', { name: 'Ações do aluno' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toContainElement(screen.getByRole('menu'))
    // Esc fecha só o menu, não o diálogo.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ações do aluno' })).toHaveFocus()
    // Tab com o menu aberto no último controle do diálogo dá a volta dentro dele (o X).
    await user.keyboard('{Enter}')
    await user.tab()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: 'Fechar' })).toHaveFocus()
  })
})
