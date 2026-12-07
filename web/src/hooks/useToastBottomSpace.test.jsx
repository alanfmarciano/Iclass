import { useRef } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOAST_SPACE_VAR, TOAST_STACK_VAR, useToastBottomSpace, useToastStackSpace } from './useToastBottomSpace'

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
  vi.restoreAllMocks()
})

// Pilha de avisos de mentira com a altura que o teste manda (o jsdom não mede).
function Stack({ count, height }) {
  const ref = useRef(null)
  useToastStackSpace(ref, count)
  return <div ref={ref} data-altura={height} />
}

const stackSpace = () => document.documentElement.style.getPropertyValue(TOAST_STACK_VAR)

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

describe('[UC-TOAST-004] altura da pilha de avisos para o fim da página', () => {
  it('publica a altura enquanto há aviso e tira quando a pilha esvazia ou sai da tela', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measure() {
      return { height: Number(this.getAttribute('data-altura') || 0), width: 300, top: 0, left: 0, right: 300, bottom: 0, x: 0, y: 0 }
    })
    expect(TOAST_STACK_VAR).toBe('--toast-stack-space')
    const view = render(<Stack count={0} height={0} />)
    expect(stackSpace()).toBe('')
    view.rerender(<Stack count={1} height={96.4} />)
    expect(stackSpace()).toBe('97px')
    view.rerender(<Stack count={2} height={150} />)
    expect(stackSpace()).toBe('150px')
    view.rerender(<Stack count={0} height={0} />)
    expect(stackSpace()).toBe('')
    view.rerender(<Stack count={1} height={60} />)
    expect(stackSpace()).toBe('60px')
    view.unmount()
    expect(stackSpace()).toBe('')
  })
})
