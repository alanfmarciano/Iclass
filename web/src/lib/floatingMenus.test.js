import { describe, expect, it } from 'vitest'
import { closeFloatingMenus, onCloseFloatingMenus } from './floatingMenus'

// Fase 4, B5 ajuste 1: a paleta Ctrl+K pede aos menus suspensos do topo (menu da conta, lista
// do sino) que fechem antes de abrir por cima.
describe('[UC-BUSCA-005] pedido para fechar os menus suspensos (floatingMenus.js)', () => {
  it('chama na hora quem está escutando, na ordem; quem parou de escutar não é chamado', () => {
    const chamadas = []
    const pararA = onCloseFloatingMenus(() => chamadas.push('a'))
    const pararB = onCloseFloatingMenus(() => chamadas.push('b'))
    closeFloatingMenus()
    expect(chamadas).toEqual(['a', 'b'])
    pararA()
    closeFloatingMenus()
    expect(chamadas).toEqual(['a', 'b', 'b'])
    pararB()
    closeFloatingMenus()
    expect(chamadas).toEqual(['a', 'b', 'b'])
  })

  it('um menu com erro não impede os outros de fechar; quem não é função é ignorado', () => {
    const chamadas = []
    const pararA = onCloseFloatingMenus(() => { throw new Error('menu com problema') })
    const pararB = onCloseFloatingMenus(() => chamadas.push('b'))
    expect(() => closeFloatingMenus()).not.toThrow()
    expect(chamadas).toEqual(['b'])
    expect(onCloseFloatingMenus(null)).toBeTypeOf('function')
    pararA()
    pararB()
  })

  it('o menu fecha dentro da própria tecla (window.event continua o keydown): o React junta o fechamento e a paleta na mesma renderização', () => {
    // Antes era um evento próprio do window: dentro dele o window.event era esse evento, e o
    // React dava ao fechamento a prioridade normal (a paleta aparecia um instante antes de o
    // menu sumir, por cima dele).
    let tipoDoEvento = null
    const parar = onCloseFloatingMenus(() => { tipoDoEvento = window.event && window.event.type })
    const tecla = () => closeFloatingMenus()
    window.addEventListener('keydown', tecla)
    try {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))
    } finally {
      window.removeEventListener('keydown', tecla)
      parar()
    }
    expect(tipoDoEvento).toBe('keydown')
  })
})
