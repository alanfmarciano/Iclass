import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MEDIA_DESKTOP, matchesMediaQuery, useMediaQuery } from './useMediaQuery'

// Fase 4, AG12 (decisão D9 do G2; ACS-X1): as cascas liam a largura uma vez só. Quem abria
// a 700 px e alargava a janela ficava com o menu lateral à vista, mas inerte. O hook
// acompanha a media query e renderiza de novo quando ela muda.

// matchMedia de mentira: uma lista por query, com matches que o teste muda e 'change'.
function fakeMatchMedia({ legacy = false } = {}) {
  const lists = new Map()
  const state = new Map()
  const fn = vi.fn((query) => {
    if (!lists.has(query)) {
      const listeners = new Set()
      const list = {
        media: query,
        get matches() { return !!state.get(query) },
        onchange: null,
      }
      if (legacy) {
        list.addListener = vi.fn((cb) => listeners.add(cb))
        list.removeListener = vi.fn((cb) => listeners.delete(cb))
      } else {
        list.addEventListener = vi.fn((type, cb) => { if (type === 'change') listeners.add(cb) })
        list.removeEventListener = vi.fn((type, cb) => { if (type === 'change') listeners.delete(cb) })
      }
      list.listeners = listeners
      lists.set(query, list)
    }
    return lists.get(query)
  })
  return {
    fn,
    lists,
    set(query, value) {
      state.set(query, value)
      const list = lists.get(query)
      if (list) list.listeners.forEach((cb) => cb({ matches: !!value, media: query }))
    },
  }
}

function Mostra({ query, defaultValue }) {
  const value = useMediaQuery(query, defaultValue === undefined ? undefined : { defaultValue })
  return <p data-testid="valor">{value ? 'sim' : 'não'}</p>
}

describe('[UC-CASCA-003] useMediaQuery reativo', () => {
  const original = window.matchMedia
  let media

  beforeEach(() => {
    media = fakeMatchMedia()
    window.matchMedia = media.fn
  })
  afterEach(() => {
    cleanup()
    if (original === undefined) delete window.matchMedia
    else window.matchMedia = original
  })

  it('a primeira renderização já sai com o valor de agora', () => {
    media.set(MEDIA_DESKTOP, true)
    render(<Mostra query={MEDIA_DESKTOP} />)
    expect(screen.getByTestId('valor')).toHaveTextContent('sim')
    expect(MEDIA_DESKTOP).toBe('(min-width: 768px)')
  })

  it('abre a 700 px e alarga a janela: passa de falso para verdadeiro sem recarregar (e volta)', () => {
    media.set(MEDIA_DESKTOP, false)
    render(<Mostra query={MEDIA_DESKTOP} />)
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
    act(() => media.set(MEDIA_DESKTOP, true))
    expect(screen.getByTestId('valor')).toHaveTextContent('sim')
    act(() => media.set(MEDIA_DESKTOP, false))
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
  })

  it('desmontar tira o ouvinte', () => {
    const { unmount } = render(<Mostra query={MEDIA_DESKTOP} />)
    const list = media.lists.get(MEDIA_DESKTOP)
    expect(list.listeners.size).toBe(1)
    unmount()
    expect(list.listeners.size).toBe(0)
    expect(list.removeEventListener).toHaveBeenCalled()
  })

  it('trocar a query troca a inscrição e o valor', () => {
    media.set(MEDIA_DESKTOP, false)
    media.set('(prefers-reduced-motion: reduce)', true)
    const { rerender } = render(<Mostra query={MEDIA_DESKTOP} />)
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
    rerender(<Mostra query="(prefers-reduced-motion: reduce)" />)
    expect(screen.getByTestId('valor')).toHaveTextContent('sim')
    expect(media.lists.get(MEDIA_DESKTOP).listeners.size).toBe(0)
    expect(media.lists.get('(prefers-reduced-motion: reduce)').listeners.size).toBe(1)
    // Mudança na query antiga não mexe mais no valor.
    act(() => media.set(MEDIA_DESKTOP, true))
    act(() => media.set('(prefers-reduced-motion: reduce)', false))
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
  })

  it('várias telas com a mesma query mudam juntas', () => {
    render(<><Mostra query={MEDIA_DESKTOP} /><Mostra query={MEDIA_DESKTOP} /></>)
    act(() => media.set(MEDIA_DESKTOP, true))
    expect(screen.getAllByTestId('valor').map((el) => el.textContent)).toEqual(['sim', 'sim'])
  })

  it('Safari antigo (só addListener/removeListener) também acompanha', () => {
    media = fakeMatchMedia({ legacy: true })
    window.matchMedia = media.fn
    const { unmount } = render(<Mostra query={MEDIA_DESKTOP} />)
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
    act(() => media.set(MEDIA_DESKTOP, true))
    expect(screen.getByTestId('valor')).toHaveTextContent('sim')
    const list = media.lists.get(MEDIA_DESKTOP)
    expect(list.addListener).toHaveBeenCalled()
    unmount()
    expect(list.removeListener).toHaveBeenCalled()
    expect(list.listeners.size).toBe(0)
  })

  it('sem matchMedia, ou com matchMedia que lança erro, devolve o defaultValue (falso por padrão)', () => {
    delete window.matchMedia
    const { rerender } = render(<Mostra query={MEDIA_DESKTOP} />)
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
    rerender(<Mostra query={MEDIA_DESKTOP} defaultValue />)
    expect(screen.getByTestId('valor')).toHaveTextContent('sim')
    window.matchMedia = () => { throw new Error('query inválida') }
    rerender(<Mostra query="(((" />)
    expect(screen.getByTestId('valor')).toHaveTextContent('não')
    expect(matchesMediaQuery('(((', true)).toBe(true)
  })

  it('matchesMediaQuery lê o valor de agora fora do React', () => {
    media.set(MEDIA_DESKTOP, true)
    expect(matchesMediaQuery(MEDIA_DESKTOP)).toBe(true)
    expect(matchesMediaQuery('')).toBe(false)
  })
})
