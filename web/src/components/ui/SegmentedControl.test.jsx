import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rows3 } from 'lucide-react'
import { SegmentedControl } from './SegmentedControl'

const DENSIDADE = [
  { value: 'confortavel', label: 'Confortável' },
  { value: 'compacta', label: 'Compacta', icon: Rows3 },
  { value: 'lista', label: 'Lista', disabled: true },
]

function Controlled({ onChange = () => {}, ...props }) {
  const [value, setValue] = useState('confortavel')
  return <SegmentedControl label="Densidade" options={DENSIDADE} value={value} onChange={(next) => { setValue(next); onChange(next) }} {...props} />
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('[UC-PRIMITIVO-002] SegmentedControl (contrato C-PRIMITIVOS): grupo com aria-pressed', () => {
  it('grupo com nome e um botão por opção; só a escolhida tem aria-pressed=true', () => {
    render(<SegmentedControl label="Densidade" options={DENSIDADE} value="compacta" onChange={() => {}} />)
    const group = screen.getByRole('group', { name: 'Densidade' })
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(3)
    buttons.forEach((button) => {
      expect(group).toContainElement(button)
      expect(button).toHaveAttribute('type', 'button')
    })
    expect(screen.getByRole('button', { name: 'Compacta', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confortável', pressed: false })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lista' })).toBeDisabled()
    // O ícone não entra no nome.
    expect(screen.getByRole('button', { name: 'Compacta' }).querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('clique, Enter e Espaço escolhem; a opção já escolhida e a desligada não chamam onChange', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Controlled onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Confortável' }))
    expect(onChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Lista' }))
    expect(onChange).not.toHaveBeenCalled()

    await user.tab()
    expect(screen.getByRole('button', { name: 'Confortável' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Compacta' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('compacta')
    expect(screen.getByRole('button', { name: 'Compacta' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Confortável' })).toHaveAttribute('aria-pressed', 'false')

    await user.tab({ shift: true })
    await user.keyboard(' ')
    expect(onChange).toHaveBeenLastCalledWith('confortavel')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('aria-labelledby no lugar do label; opção só com ícone tem nome pelo texto escondido', () => {
    render(
      <>
        <h2 id="titulo-vista">Vista</h2>
        <SegmentedControl aria-labelledby="titulo-vista" value="grade" onChange={() => {}}
          options={[{ value: 'grade', label: 'Grade', icon: Rows3, hideLabel: true }, { value: 'lista', label: 'Lista', description: 'Uma linha por aluno' }]} />
      </>,
    )
    expect(screen.getByRole('group', { name: 'Vista' })).not.toHaveAttribute('aria-label')
    expect(screen.getByRole('button', { name: 'Grade', pressed: true })).toHaveAttribute('title', 'Grade')
    expect(screen.getByRole('button', { name: 'Lista' })).toHaveAttribute('title', 'Uma linha por aluno')
  })

  it('grupo inteiro desligado; sem opções não desenha nada; sem nome avisa em desenvolvimento', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { container, rerender } = render(<SegmentedControl label="Modo" disabled options={DENSIDADE} value="confortavel" onChange={onChange} />)
    screen.getAllByRole('button').forEach((button) => expect(button).toBeDisabled())
    await user.click(screen.getByRole('button', { name: 'Compacta' }))
    expect(onChange).not.toHaveBeenCalled()
    rerender(<SegmentedControl label="Modo" options={[]} value="x" onChange={onChange} />)
    expect(container).toBeEmptyDOMElement()

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    rerender(<SegmentedControl options={DENSIDADE} value="confortavel" onChange={onChange} />)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('SegmentedControl sem nome'))
    // Avisa uma vez, não a cada render.
    rerender(<SegmentedControl options={DENSIDADE} value="compacta" onChange={onChange} />)
    rerender(<SegmentedControl options={DENSIDADE} value="confortavel" onChange={onChange} />)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
