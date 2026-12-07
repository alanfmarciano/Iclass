import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { SHELL_MENU_ID, focusableIn, useShellMenu } from './useShellMenu'

// Fase 4, B1 (G2-S5; decisão D9b do G2; ACS-18 e ACS-X1): o botão Menu das cascas não dizia
// se o menu estava aberto, o foco ficava no botão ao abrir (o Tab ia para o tema, Sair e a
// página) e o Esc não fechava. O useShellMenu é o comportamento comum às três cascas.

function Casca({ pathname = '/', isDesktop = false, panelId }) {
  const menu = useShellMenu({ pathname, isDesktop, panelId })
  return (
    <div>
      <button type="button" aria-label="Menu" onClick={menu.toggleMenu} {...menu.triggerProps}>Menu</button>
      <button type="button">Tema</button>
      <aside id={panelId || SHELL_MENU_ID} ref={menu.panelRef} aria-label="Menu principal" inert={!isDesktop && !menu.open ? '' : undefined}>
        <button type="button">Trocar curso/turma</button>
        <a href="/aluno">Início</a>
        <a href="/aluno/provas">Provas</a>
        <button type="button" onClick={() => menu.closeMenu({ restoreFocus: false })}>Sair</button>
      </aside>
      <p data-testid="estado">{menu.open ? 'aberto' : 'fechado'}</p>
      <button type="button" onClick={() => menu.closeMenu()}>Fechar menu</button>
    </div>
  )
}

describe('[UC-CASCA-004] useShellMenu: estado, foco, Esc e foco preso', () => {
  afterEach(cleanup)

  it('o botão diz se o menu está aberto e qual menu controla; abrir leva o foco ao primeiro link', async () => {
    const user = userEvent.setup()
    render(<Casca />)
    const botao = screen.getByRole('button', { name: 'Menu' })
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveAttribute('aria-controls', SHELL_MENU_ID)
    expect(document.getElementById(SHELL_MENU_ID)).not.toBeNull()
    await user.click(botao)
    expect(botao).toHaveAttribute('aria-expanded', 'true')
    // O primeiro LINK, não o "Trocar curso/turma" que vem antes.
    expect(screen.getByRole('link', { name: 'Início' })).toHaveFocus()
  })

  it('Esc fecha e devolve o foco ao botão que abriu', async () => {
    const user = userEvent.setup()
    render(<Casca />)
    const botao = screen.getByRole('button', { name: 'Menu' })
    await user.click(botao)
    expect(screen.getByTestId('estado')).toHaveTextContent('aberto')
    await user.keyboard('{Escape}')
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
    expect(botao).toHaveAttribute('aria-expanded', 'false')
    expect(botao).toHaveFocus()
  })

  it('Tab e Shift+Tab dão a volta dentro do menu aberto (o foco não vai para Tema nem para a página)', async () => {
    const user = userEvent.setup()
    render(<Casca />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('link', { name: 'Início' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Provas' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Sair' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Trocar curso/turma' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Sair' })).toHaveFocus()
    // Foco fora do painel (um clique no fundo, por exemplo): o Tab volta para dentro.
    act(() => { screen.getByRole('button', { name: 'Tema' }).focus() })
    await user.tab()
    expect(screen.getByRole('button', { name: 'Trocar curso/turma' })).toHaveFocus()
  })

  it('fechar sem devolver o foco (link do menu) e fechar pelo fundo (devolve)', async () => {
    const user = userEvent.setup()
    render(<Casca />)
    const botao = screen.getByRole('button', { name: 'Menu' })
    await user.click(botao)
    await user.click(screen.getByRole('button', { name: 'Sair' }))
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
    expect(botao).not.toHaveFocus()
    await user.click(botao)
    fireEvent.click(screen.getByRole('button', { name: 'Fechar menu' }))
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
    expect(botao).toHaveFocus()
  })

  it('Esc e Tab com o menu fechado não fazem nada', async () => {
    const user = userEvent.setup()
    render(<Casca />)
    const tema = screen.getByRole('button', { name: 'Tema' })
    act(() => tema.focus())
    await user.keyboard('{Escape}')
    expect(tema).toHaveFocus()
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
  })

  it('trocar de página ou de largura fecha na mesma renderização; voltar à página não reabre', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Casca pathname="/a" />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByTestId('estado')).toHaveTextContent('aberto')
    rerender(<Casca pathname="/b" />)
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
    rerender(<Casca pathname="/a" />)
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')

    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByTestId('estado')).toHaveTextContent('aberto')
    // ACS-X1: alargou a janela com a gaveta aberta: o menu passa a ser o fixo da lateral,
    // sem gaveta aberta nem inerte.
    rerender(<Casca pathname="/a" isDesktop />)
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
    expect(screen.getByRole('complementary', { name: 'Menu principal' })).not.toHaveAttribute('inert')
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false')
    // Estreitou de novo: a gaveta não volta aberta por cima da página.
    rerender(<Casca pathname="/a" />)
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
  })

  it('no computador (menu fixo) o botão não abre gaveta', async () => {
    const user = userEvent.setup()
    render(<Casca isDesktop />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByTestId('estado')).toHaveTextContent('fechado')
  })

  it('aria-controls segue o id do painel de quem usa (o painel do Lumen)', () => {
    render(<Casca panelId="lumen-navigation-panel" />)
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-controls', 'lumen-navigation-panel')
  })

  it('com uma janela aberta por cima do menu (diálogo da guarda), o Esc e o Tab ficam com ela', async () => {
    const user = userEvent.setup()
    function ComJanela() {
      const menu = useShellMenu({ pathname: '/' })
      return (
        <>
          <button type="button" aria-label="Menu" onClick={menu.toggleMenu} {...menu.triggerProps}>Menu</button>
          <aside id={SHELL_MENU_ID} ref={menu.panelRef}><a href="/a">Início</a><a href="/b">Provas</a></aside>
          <p data-testid="estado">{menu.open ? 'aberto' : 'fechado'}</p>
          {menu.open && <div role="dialog" aria-modal="true" aria-label="Você tem anotações não salvas"><button type="button">Continuar aqui</button><button type="button">Sair sem salvar</button></div>}
        </>
      )
    }
    render(<ComJanela />)
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    act(() => screen.getByRole('button', { name: 'Continuar aqui' }).focus())
    await user.tab()
    expect(screen.getByRole('button', { name: 'Sair sem salvar' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByTestId('estado')).toHaveTextContent('aberto')
  })

  it('focusableIn ignora o que está dentro de algo inerte ou escondido no painel', () => {
    const { container } = render(
      <div data-testid="painel">
        <a href="/x">Um</a>
        <div inert=""><a href="/y">Inerte</a></div>
        <div aria-hidden="true"><button type="button">Escondido</button></div>
        <button type="button" disabled>Desligado</button>
        <span tabIndex={-1}>Programa</span>
        <button type="button">Dois</button>
      </div>,
    )
    const painel = container.querySelector('[data-testid="painel"]')
    expect(focusableIn(painel).map((el) => el.textContent)).toEqual(['Um', 'Dois'])
    expect(focusableIn(null)).toEqual([])
  })
})
