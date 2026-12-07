import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOTTOM_BARS, BOTTOM_BAR_GAP_PX, bottomBarsSpace, useBottomBarsSpace, watchBottomBars } from './useBottomBars'

// Fase 4, C1, rodada 2: a barra de navegação de baixo do visual Lumen (celular) ficava debaixo
// da pilha de avisos e da faixa "Prova disponível". Quem flutua no fim da tela a mede e sobe.

afterEach(() => {
  cleanup()
  document.querySelectorAll('.lumen-bottom-nav').forEach((bar) => bar.remove())
  vi.restoreAllMocks()
})

// O jsdom não mede: cada elemento devolve a altura e a distância do topo dele ao fim da tela
// (768 px no jsdom) que o teste põe em data-altura e data-acima.
function mockRects() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure() {
    const height = Number(this.getAttribute('data-altura') || 0)
    const top = window.innerHeight - Number(this.getAttribute('data-acima') || 0)
    return { height, width: height ? 300 : 0, top, left: 0, right: height ? 300 : 0, bottom: top + height, x: 0, y: top }
  })
}

function addBar(height, above) {
  const bar = document.createElement('nav')
  bar.className = 'lumen-bottom-nav'
  bar.setAttribute('data-altura', String(height))
  bar.setAttribute('data-acima', String(above))
  document.body.append(bar)
  return bar
}

// Quadros de animação na mão: o teste decide quando o quadro roda (sem relógio de verdade).
function mockFrames() {
  const pending = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
    pending.push(fn)
    return pending.length
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  return {
    pending: () => pending.length,
    // As mudanças do MutationObserver chegam numa microtarefa: espera, depois roda os quadros.
    flush: async () => {
      await act(async () => {})
      act(() => { pending.splice(0).forEach((fn) => fn(0)) })
    },
  }
}

function Probe({ enabled }) {
  const space = useBottomBarsSpace(enabled)
  return <output data-espaco={space} />
}
const probed = () => Number(document.querySelector('output').getAttribute('data-espaco'))

describe('[UC-TOAST-005] barra fixa de baixo das cascas (Lumen)', () => {
  it('bottomBarsSpace mede a barra que está na tela (topo até o fim da tela, mais a folga); escondida, 0', () => {
    mockRects()
    expect(BOTTOM_BARS).toEqual(['.lumen-bottom-nav'])
    expect(BOTTOM_BAR_GAP_PX).toBe(8)
    expect(bottomBarsSpace(document, 768)).toEqual({ bars: [], space: 0 })
    // Barra de 61 px, 12 px acima do fim da tela: o topo fica 73 px acima do fim; mais 8.
    const bar = addBar(61, 73)
    expect(bottomBarsSpace(document, 768)).toEqual({ bars: [bar], space: 81 })
    expect(bottomBarsSpace(document, 768.4).space).toBe(82)
    bar.setAttribute('data-altura', '0') // display: none no computador
    expect(bottomBarsSpace(document, 768).space).toBe(0)
  })

  it('useBottomBarsSpace: mede ao ligar, de novo quando a barra aparece (troca de tela) ou a janela muda; desligado, 0', async () => {
    mockRects()
    const frames = mockFrames()
    const view = render(<Probe enabled />)
    expect(probed()).toBe(0)
    const bar = addBar(61, 73)
    await frames.flush()
    expect(probed()).toBe(81)
    bar.setAttribute('data-altura', '0')
    act(() => { window.dispatchEvent(new Event('resize')) })
    await frames.flush()
    expect(probed()).toBe(0)
    bar.setAttribute('data-altura', '61')
    view.rerender(<Probe enabled={false} />)
    expect(probed()).toBe(0)
    view.rerender(<Probe enabled />)
    expect(probed()).toBe(81)
  })

  it('watchBottomBars junta as mudanças num quadro e para de vez no stop', async () => {
    const frames = mockFrames()
    const onChange = vi.fn()
    const watcher = watchBottomBars(onChange)
    act(() => {
      window.dispatchEvent(new Event('resize'))
      window.dispatchEvent(new Event('resize'))
    })
    addBar(10, 10)
    await act(async () => {})
    expect(frames.pending()).toBe(1)
    await frames.flush()
    expect(onChange).toHaveBeenCalledTimes(1)
    watcher.stop()
    act(() => { window.dispatchEvent(new Event('resize')) })
    addBar(10, 10)
    await act(async () => {})
    expect(frames.pending()).toBe(0)
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
