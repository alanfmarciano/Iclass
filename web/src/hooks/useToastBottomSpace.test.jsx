import { useRef } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOAST_BAR_VAR, TOAST_SPACE_VAR, TOAST_STACK_VAR, useToastBottomSpace, useToastStackSpace } from './useToastBottomSpace'
import { BOTTOM_BAR_GAP_PX } from './useBottomBars'

// Fase 4, C1: o botão fixo embaixo pede espaço e a pilha de avisos (ToastProvider) sobe esse
// tanto, para o erro que não some sozinho não cobrir o botão.
function Reserve({ space, enabled }) {
  useToastBottomSpace(space, enabled)
  return null
}

const reserved = () => document.documentElement.style.getPropertyValue(TOAST_SPACE_VAR)

afterEach(() => {
  cleanup()
  document.documentElement.style.removeProperty(TOAST_SPACE_VAR)
  document.documentElement.style.removeProperty(TOAST_STACK_VAR)
  document.documentElement.style.removeProperty(TOAST_BAR_VAR)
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

// Pilha de avisos de mentira com a altura e a posição que o teste manda.
function Stack({ count, height, above = height + 16 }) {
  const ref = useRef(null)
  useToastStackSpace(ref, count)
  return <div ref={ref} data-altura={height} data-acima={above} />
}

function addBar(height, above) {
  const bar = document.createElement('nav')
  bar.className = 'lumen-bottom-nav'
  bar.setAttribute('data-altura', String(height))
  bar.setAttribute('data-acima', String(above))
  document.body.append(bar)
  return bar
}

const stackSpace = () => document.documentElement.style.getPropertyValue(TOAST_STACK_VAR)
const barSpace = () => document.documentElement.style.getPropertyValue(TOAST_BAR_VAR)

describe('[UC-TOAST-004] espaço reservado para a pilha de avisos', () => {
  it('reserva enquanto o componente está na tela e tira ao sair', () => {
    expect(TOAST_SPACE_VAR).toBe('--toast-bottom-space')
    const view = render(<Reserve space="2.5rem" />)
    expect(reserved()).toBe('2.5rem')
    view.unmount()
    expect(reserved()).toBe('')
  })

  it('com dois pedidos vale o maior; quando um sai, fica o outro', () => {
    const first = render(<Reserve space="2.5rem" />)
    const second = render(<Reserve space="4rem" />)
    expect(reserved()).toBe('max(2.5rem, 4rem)')
    first.unmount()
    expect(reserved()).toBe('4rem')
    second.unmount()
    expect(reserved()).toBe('')
  })

  it('desligado ou sem valor não reserva nada', () => {
    const view = render(<><Reserve space="2.5rem" enabled={false} /><Reserve space="" /></>)
    expect(reserved()).toBe('')
    view.rerender(<><Reserve space="2.5rem" enabled /><Reserve space="" /></>)
    expect(reserved()).toBe('2.5rem')
  })
})

describe('[UC-TOAST-005] espaço da pilha de avisos para o foco e o fim da página', () => {
  it('publica do fim da tela ao topo da pilha (mais a folga) enquanto há aviso e tira quando a pilha esvazia ou sai', () => {
    mockRects()
    expect(TOAST_STACK_VAR).toBe('--toast-stack-space')
    expect(BOTTOM_BAR_GAP_PX).toBe(8)
    const view = render(<Stack count={0} height={0} />)
    expect(stackSpace()).toBe('')
    // Pilha de 96,4 px com o fundo 16 px acima do fim da tela: 112,4 + 8 de folga.
    view.rerender(<Stack count={1} height={96.4} above={112.4} />)
    expect(stackSpace()).toBe('121px')
    view.rerender(<Stack count={2} height={150} />)
    expect(stackSpace()).toBe('174px')
    view.rerender(<Stack count={0} height={0} />)
    expect(stackSpace()).toBe('')
    view.rerender(<Stack count={1} height={60} />)
    expect(stackSpace()).toBe('84px')
    view.unmount()
    expect(stackSpace()).toBe('')
  })
})

// Rodada 2 do C1: no visual Lumen a 375 px o erro aberto cobria a barra de baixo inteira.
describe('[UC-TOAST-005] pilha acima da barra fixa de baixo das cascas (Lumen)', () => {
  it('com aviso, a barra vai para --toast-bar-space; a barra que aparece depois (troca de tela) é medida', async () => {
    mockRects()
    const frames = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => frames.push(fn))
    const view = render(<Stack count={1} height={60} />)
    expect(barSpace()).toBe('')
    addBar(61, 73)
    await act(async () => {}) // o MutationObserver avisa numa microtarefa e pede um quadro
    act(() => { frames.splice(0).forEach((fn) => fn(0)) })
    expect(barSpace()).toBe('81px')
    view.rerender(<Stack count={0} height={0} />)
    expect(barSpace()).toBe('')
    view.rerender(<Stack count={1} height={60} />)
    expect(barSpace()).toBe('81px')
    view.unmount()
    expect(barSpace()).toBe('')
  })
})
