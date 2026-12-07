import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AvisoDesfazer, espacoOcupado, proximoFocavel } from './AvisoDesfazer'

// Fase 4, C8 (ajuste 2): o aviso de desfazer do "Todos presente" não cobre o que tem o foco
// (a tela recebe quanto da janela ele ocupa) e fica na ordem do Tab logo depois do botão que
// o abriu. A tela de verdade está em ChamadaPage.test.jsx e o caso no navegador, a 375 px,
// em test/e2e/attendance-flow.spec.js.

afterEach(() => { cleanup(); vi.restoreAllMocks() })

// O jsdom não desenha nada: o retângulo do aviso vem daqui.
function simularRetangulo(top, height) {
  const original = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function retangulo() {
    if (this.hasAttribute('data-aviso-desfazer')) return { top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top }
    return original.call(this)
  })
}

function Tela({ onEspaco, onDesfazer = () => {}, inicial = true }) {
  const [aberto, setAberto] = useState(inicial)
  return (
    <div>
      <button type="button">Antes</button>
      <button type="button" data-todos="" onClick={() => setAberto(true)}>Todos presente</button>
      <button type="button" disabled>Desabilitado</button>
      <div tabIndex={-1}>Fora do Tab</div>
      <button type="button">Atalhos de teclado</button>
      <button type="button">Último da página</button>
      <AvisoDesfazer aberto={aberto} texto="Todos os alunos foram marcados como presente." ancora="[data-todos]"
        onDesfazer={() => { onDesfazer(); setAberto(false) }} onFechar={() => setAberto(false)} onEspaco={onEspaco} />
    </div>
  )
}

describe('[UC-CHAMADATECLA-113] AvisoDesfazer: não cobre o foco e fica no Tab logo depois do botão', () => {
  it('espacoOcupado: do topo do aviso ao fim da janela, com folga; 0 sem aviso desenhado', () => {
    expect(espacoOcupado(null, 812)).toBe(0)
    expect(espacoOcupado({ getBoundingClientRect: () => ({ top: 0, height: 0 }) }, 812)).toBe(0)
    // 375 px: o aviso quebra em duas linhas e vai de 698 a 796 (16 px do rodapé).
    expect(espacoOcupado({ getBoundingClientRect: () => ({ top: 698, height: 98 }) }, 812)).toBe(122)
    expect(espacoOcupado({ getBoundingClientRect: () => ({ top: 737.4, height: 46 }) }, 800)).toBe(71)
  })

  it('proximoFocavel: o primeiro elemento do Tab depois do botão, sem desabilitado, tabIndex -1 nem o próprio aviso', () => {
    render(<Tela onEspaco={() => {}} />)
    const todos = screen.getByRole('button', { name: 'Todos presente' })
    expect(proximoFocavel(todos)).toBe(screen.getByRole('button', { name: 'Atalhos de teclado' }))
    expect(proximoFocavel(screen.getByRole('button', { name: 'Último da página' }), document.querySelector('[data-aviso-desfazer]'))).toBeNull()
    expect(proximoFocavel(null)).toBeNull()
  })

  it('diz à tela quanto da janela ocupa ao abrir e 0 ao fechar', async () => {
    const user = userEvent.setup()
    simularRetangulo(window.innerHeight - 114, 98)
    const onEspaco = vi.fn()
    render(<Tela onEspaco={onEspaco} />)
    expect(onEspaco).toHaveBeenLastCalledWith(122)
    await user.click(screen.getByRole('button', { name: 'Fechar o aviso' }))
    expect(onEspaco).toHaveBeenLastCalledWith(0)
    // Fechado desde o começo: nada ocupa a janela.
    cleanup()
    const fechado = vi.fn()
    render(<Tela onEspaco={fechado} inicial={false} />)
    expect(fechado).toHaveBeenLastCalledWith(0)
  })

  it('Tab no botão vai ao Desfazer; Shift+Tab volta; depois do Fechar vem o que segue o botão; Esc fecha', async () => {
    // Antes: o aviso vinha depois da página toda no DOM (83 Tabs com 12 alunos).
    const user = userEvent.setup()
    const onDesfazer = vi.fn()
    render(<Tela onEspaco={() => {}} onDesfazer={onDesfazer} />)
    const todos = screen.getByRole('button', { name: 'Todos presente' })
    const desfazer = screen.getByRole('button', { name: 'Desfazer' })
    const fechar = screen.getByRole('button', { name: 'Fechar o aviso' })
    expect(desfazer.closest('[role="status"]')).not.toBeNull()
    todos.focus()
    await user.tab()
    expect(desfazer).toHaveFocus()
    await user.tab({ shift: true })
    expect(todos).toHaveFocus()
    await user.tab()
    await user.tab()
    expect(fechar).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Atalhos de teclado' })).toHaveFocus()
    // Shift+Tab no Antes e no Atalhos segue a página (só o botão do aviso muda o Tab).
    await user.tab({ shift: true })
    expect(todos).toHaveFocus()

    await user.tab()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument()
    expect(onDesfazer).not.toHaveBeenCalled()
    // Fechado, o Tab no botão volta ao normal.
    todos.focus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Atalhos de teclado' })).toHaveFocus()

    await user.click(todos)
    await user.keyboard('{Tab}{Enter}')
    expect(onDesfazer).toHaveBeenCalledTimes(1)
  })
})
