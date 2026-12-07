import { useRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAIN_CONTENT_ID, ROUTE_FOCUS_WAIT_MS, skipToContent, useRouteFocus } from './useRouteFocus'
import { ANNOUNCE_DELAY_MS } from '../lib/announce'
import { claimPageTitle, nextPageTitleId, releasePageTitle, setBrandName } from '../lib/pageTitle'

// Fase 4, B1 (G2-S5; decisões D9c e D9e do G2; ACS-11): depois de escolher uma tela no menu,
// o foco ficava no link do menu e nada era lido. Agora vai para o h1 da página nova (ou para
// o <main>, com o título anunciado), sem roubar o foco de quem já está noutro lugar.

function Casca({ pathname, children }) {
  const mainRef = useRef(null)
  useRouteFocus(pathname, mainRef)
  return (
    <>
      <nav><a href="/x">Link do menu</a><button type="button">Outro do menu</button></nav>
      <main id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={-1}>{children}</main>
    </>
  )
}

describe('[UC-CASCA-005] useRouteFocus: foco no título depois de trocar de página', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    setBrandName('')
  })

  it('a primeira abertura da casca não mexe no foco; trocar de pathname leva ao h1 (que ganha tabindex=-1)', () => {
    const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
    expect(document.body).toHaveFocus()
    const link = screen.getByRole('link', { name: 'Link do menu' })
    act(() => link.focus())
    rerender(<Casca pathname="/b"><h1>Página B</h1></Casca>)
    const titulo = screen.getByRole('heading', { name: 'Página B' })
    expect(titulo).toHaveFocus()
    expect(titulo).toHaveAttribute('tabindex', '-1')
  })

  it('o mesmo pathname (busca, #trecho, nova renderização) não mexe no foco', () => {
    const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
    const link = screen.getByRole('link', { name: 'Link do menu' })
    act(() => link.focus())
    rerender(<Casca pathname="/a"><h1>Página A</h1><p>mais</p></Casca>)
    expect(link).toHaveFocus()
  })

  it('espera o título que chega depois (tela sob demanda) e foca quando ele aparece', async () => {
    function Atrasada() {
      const [pronta, setPronta] = useState(false)
      return (
        <>
          {pronta ? <h1>Chegou</h1> : <p role="status">Carregando...</p>}
          <button type="button" onClick={() => setPronta(true)}>carregar</button>
        </>
      )
    }
    const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
    act(() => screen.getByRole('link', { name: 'Link do menu' }).focus())
    rerender(<Casca pathname="/b"><Atrasada /></Casca>)
    expect(screen.getByRole('link', { name: 'Link do menu' })).toHaveFocus()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'carregar' })) })
    // O clique de mentira não mexe no foco: o foco continua no link e vai para o título.
    expect(screen.getByRole('heading', { name: 'Chegou' })).toHaveFocus()
  })

  it('sem h1 até o fim da espera: foco no <main> e o título da página anunciado', () => {
    setBrandName('Escola Aurora')
    const id = nextPageTitleId()
    claimPageTitle(id, 'Endereço da sala')
    try {
      const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
      act(() => screen.getByRole('link', { name: 'Link do menu' }).focus())
      rerender(<Casca pathname="/b"><p>Sem título</p></Casca>)
      expect(screen.getByRole('main')).not.toHaveFocus()
      act(() => { vi.advanceTimersByTime(ROUTE_FOCUS_WAIT_MS) })
      expect(screen.getByRole('main')).toHaveFocus()
      act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
      expect(screen.getByTestId('anunciador-polite')).toHaveTextContent('Endereço da sala')
    } finally {
      releasePageTitle(id)
    }
  })

  it('não rouba o foco: campo da página nova com autoFocus, ou a pessoa já foi para outro lugar', () => {
    const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
    act(() => screen.getByRole('link', { name: 'Link do menu' }).focus())
    rerender(<Casca pathname="/b"><h1>Busca</h1><input aria-label="Buscar" autoFocus /></Casca>)
    expect(screen.getByRole('textbox', { name: 'Buscar' })).toHaveFocus()

    // Página que demora: enquanto carrega, a pessoa passa para outro controle do menu.
    rerender(<Casca pathname="/c"><p>Carregando...</p></Casca>)
    act(() => screen.getByRole('button', { name: 'Outro do menu' }).focus())
    rerender(<Casca pathname="/c"><h1>Página C</h1></Casca>)
    act(() => { vi.advanceTimersByTime(ROUTE_FOCUS_WAIT_MS) })
    expect(screen.getByRole('button', { name: 'Outro do menu' })).toHaveFocus()
  })

  it('a página que desenha o título de novo (carregando → pronta) não perde o foco; clique fora de controle não traz o foco de volta', async () => {
    function Recarrega() {
      const [pronta, setPronta] = useState(false)
      // Duas árvores diferentes: o h1 da página pronta é outro elemento.
      return pronta
        ? <section><h1>Chamada</h1><p>lista</p></section>
        : <div><h1>Chamada</h1><button type="button" onClick={() => setPronta(true)}>pronta</button></div>
    }
    const { rerender } = render(<Casca pathname="/a"><h1>Página A</h1></Casca>)
    act(() => screen.getByRole('link', { name: 'Link do menu' }).focus())
    rerender(<Casca pathname="/b"><Recarrega /></Casca>)
    const primeiro = screen.getByRole('heading', { name: 'Chamada' })
    expect(primeiro).toHaveFocus()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'pronta' })) })
    const segundo = screen.getByRole('heading', { name: 'Chamada' })
    expect(segundo).not.toBe(primeiro)
    expect(segundo).toHaveFocus()
    // Clique da pessoa num texto (o foco vai para o <body>, o h1 continua lá): fica no <body>.
    act(() => segundo.blur())
    await act(async () => { screen.getByText('lista').appendChild(document.createElement('span')) })
    expect(document.body).toHaveFocus()
  })

  it('o foco perdido (o link do menu sumiu) também vai para o título', () => {
    function ComMenu({ pathname, comLink }) {
      const mainRef = useRef(null)
      useRouteFocus(pathname, mainRef)
      return (
        <>
          {comLink && <a href="/x">Some</a>}
          <main ref={mainRef} tabIndex={-1}><h1>{pathname}</h1></main>
        </>
      )
    }
    const { rerender } = render(<ComMenu pathname="/a" comLink />)
    act(() => screen.getByRole('link', { name: 'Some' }).focus())
    rerender(<ComMenu pathname="/b" comLink={false} />)
    expect(screen.getByRole('heading', { name: '/b' })).toHaveFocus()
  })
})

describe('[UC-CASCA-006] "Ir para o conteúdo"', () => {
  afterEach(cleanup)

  it('leva o foco ao <main id="conteudo"> sem mudar o endereço', () => {
    const scroll = vi.fn()
    render(
      <>
        <a href={`#${MAIN_CONTENT_ID}`} onClick={skipToContent}>Ir para o conteúdo</a>
        <main id={MAIN_CONTENT_ID} tabIndex={-1}><p>conteúdo</p></main>
      </>,
    )
    screen.getByRole('main').scrollIntoView = scroll
    const antes = window.location.href
    fireEvent.click(screen.getByRole('link', { name: 'Ir para o conteúdo' }))
    expect(screen.getByRole('main')).toHaveFocus()
    expect(window.location.href).toBe(antes)
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it('sem o <main> na tela, o link segue o comportamento normal', () => {
    render(<a href="#conteudo" onClick={skipToContent}>Ir para o conteúdo</a>)
    const evento = new MouseEvent('click', { bubbles: true, cancelable: true })
    screen.getByRole('link').dispatchEvent(evento)
    expect(evento.defaultPrevented).toBe(false)
  })
})
