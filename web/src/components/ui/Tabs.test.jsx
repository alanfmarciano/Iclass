import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TabPanel, Tabs, tabButtonId, tabPanelId } from './Tabs'

const ABAS = [
  { id: 'geral', label: 'Visão geral' },
  { id: 'notas', label: 'Notas' },
  { id: 'arquivo', label: 'Arquivo', disabled: true },
  { id: 'auditoria', label: 'Auditoria' },
]

function Controlado({ onChange = () => {}, inicial = 'geral', ...props }) {
  const [aba, setAba] = useState(inicial)
  return (
    <>
      <button type="button">Antes</button>
      <Tabs label="Partes da ficha" tabs={ABAS} active={aba} onChange={(id) => { setAba(id); onChange(id) }} {...props} />
      <button type="button">Depois</button>
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// Fase 4, B7 (ACS-14; contrato C-PRIMITIVOS do G2): as abas eram botões soltos, sem
// role=tab nem aria-selected (o leitor de tela não sabia qual estava aberta) e cada uma era
// uma parada do Tab, sem setas.
describe('[UC-PRIMITIVO-004] Tabs: tablist com aria-selected, setas e uma parada do Tab', () => {
  it('grupo role=tablist com nome; cada aba role=tab e só a aberta com aria-selected=true', () => {
    render(<Tabs label="Partes da ficha" tabs={ABAS} active="notas" onChange={() => {}} />)
    const lista = screen.getByRole('tablist', { name: 'Partes da ficha' })
    const abas = screen.getAllByRole('tab')
    expect(abas).toHaveLength(4)
    abas.forEach((aba) => {
      expect(lista).toContainElement(aba)
      expect(aba).toHaveAttribute('type', 'button')
    })
    expect(screen.getByRole('tab', { name: 'Notas', selected: true })).toBeInTheDocument()
    expect(screen.getAllByRole('tab', { selected: false })).toHaveLength(3)
    expect(screen.getByRole('tab', { name: 'Arquivo' })).toBeDisabled()
  })

  it('só a aba aberta fica na ordem do Tab (tabindex 0; as outras -1)', async () => {
    const user = userEvent.setup()
    render(<Controlado inicial="notas" />)
    expect(screen.getByRole('tab', { name: 'Notas' })).toHaveAttribute('tabindex', '0')
    for (const nome of ['Visão geral', 'Arquivo', 'Auditoria']) expect(screen.getByRole('tab', { name: nome })).toHaveAttribute('tabindex', '-1')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Antes' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('tab', { name: 'Notas' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Depois' })).toHaveFocus()
  })

  it('seta para a direita move o foco e abre a próxima, pulando a desligada e dando a volta', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlado onChange={onChange} />)
    screen.getByRole('tab', { name: 'Visão geral' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Notas', selected: true })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    // "Arquivo" está desligada: vai direto para "Auditoria".
    expect(screen.getByRole('tab', { name: 'Auditoria', selected: true })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Visão geral', selected: true })).toHaveFocus()
    expect(onChange.mock.calls.map(([id]) => id)).toEqual(['notas', 'auditoria', 'geral'])
    expect(screen.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('tabindex', '0')
  })

  it('seta para a esquerda dá a volta; Home e End vão à primeira e à última', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlado onChange={onChange} />)
    screen.getByRole('tab', { name: 'Visão geral' }).focus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Auditoria', selected: true })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: 'Visão geral', selected: true })).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Auditoria', selected: true })).toHaveFocus()
    expect(onChange.mock.calls.map(([id]) => id)).toEqual(['auditoria', 'geral', 'auditoria'])
  })

  it('outras teclas não fazem nada e a tecla que muda a aba não rola a página', () => {
    const onChange = vi.fn()
    render(<Tabs tabs={ABAS} active="geral" onChange={onChange} />)
    const geral = screen.getByRole('tab', { name: 'Visão geral' })
    expect(fireEvent.keyDown(geral, { key: 'ArrowDown' })).toBe(true)
    expect(fireEvent.keyDown(geral, { key: 'a' })).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    // preventDefault: fireEvent devolve false quando o evento foi cancelado.
    expect(fireEvent.keyDown(geral, { key: 'End' })).toBe(false)
    expect(onChange).toHaveBeenCalledWith('auditoria')
  })

  it('clique abre a aba; clicar na aberta chama onChange de novo (como antes); a desligada não abre', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Tabs tabs={ABAS} active="geral" onChange={onChange} />)
    await user.click(screen.getByRole('tab', { name: 'Notas' }))
    await user.click(screen.getByRole('tab', { name: 'Visão geral' }))
    await user.click(screen.getByRole('tab', { name: 'Arquivo' }))
    expect(onChange.mock.calls.map(([id]) => id)).toEqual(['notas', 'geral'])
  })

  it('sem aba aberta (ou com a aberta desligada), a primeira habilitada recebe o Tab', () => {
    const { rerender } = render(<Tabs tabs={ABAS} active="nenhuma" onChange={() => {}} />)
    expect(screen.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('tabindex', '0')
    expect(screen.queryAllByRole('tab', { selected: true })).toHaveLength(0)
    rerender(<Tabs tabs={[{ id: 'a', label: 'A', disabled: true }, ...ABAS]} active="a" onChange={() => {}} />)
    expect(screen.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('tabindex', '0')
  })

  it('com id, a aba aberta aponta (aria-controls) para o TabPanel, que tem o nome da aba', () => {
    function Ficha() {
      const [aba, setAba] = useState('geral')
      return (
        <>
          <Tabs id="ficha" tabs={ABAS} active={aba} onChange={setAba} />
          <TabPanel tabsId="ficha" tabId={aba}>Conteúdo de {aba}</TabPanel>
        </>
      )
    }
    render(<Ficha />)
    const geral = screen.getByRole('tab', { name: 'Visão geral' })
    const painel = screen.getByRole('tabpanel', { name: 'Visão geral' })
    expect(geral).toHaveAttribute('id', tabButtonId('ficha', 'geral'))
    expect(geral).toHaveAttribute('aria-controls', painel.id)
    expect(painel).toHaveAttribute('id', tabPanelId('ficha', 'geral'))
    expect(painel).toHaveAttribute('tabindex', '0')
    expect(painel).toHaveTextContent('Conteúdo de geral')
    // As abas fechadas não apontam para painel nenhum (ele não está na tela).
    expect(screen.getByRole('tab', { name: 'Notas' })).not.toHaveAttribute('aria-controls')
    fireEvent.click(screen.getByRole('tab', { name: 'Notas' }))
    expect(screen.getByRole('tabpanel', { name: 'Notas' })).toHaveTextContent('Conteúdo de notas')
    expect(screen.getByRole('tab', { name: 'Notas' })).toHaveAttribute('aria-controls', tabPanelId('ficha', 'notas'))
  })

  it('sem id, nenhuma aba tem aria-controls (não aponta para painel que não existe) e os ids não se repetem', () => {
    render(
      <>
        <Tabs tabs={ABAS} active="geral" onChange={() => {}} />
        <Tabs tabs={ABAS} active="geral" onChange={() => {}} />
      </>,
    )
    const abas = screen.getAllByRole('tab')
    abas.forEach((aba) => expect(aba).not.toHaveAttribute('aria-controls'))
    const ids = abas.map((aba) => aba.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(tabButtonId('a b', 'c  d')).toBe('a-b-aba-c-d')
  })

  it('tabClassName continua valendo em cada aba e lista vazia não desenha nada', () => {
    const { container, rerender } = render(<Tabs tabs={ABAS} active="geral" onChange={() => {}} tabClassName="min-h-[44px]" />)
    screen.getAllByRole('tab').forEach((aba) => expect(aba).toHaveClass('min-h-[44px]'))
    rerender(<Tabs tabs={[]} active="geral" onChange={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
