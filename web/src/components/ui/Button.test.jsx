import { useState } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button, BUTTON_BUSY_TEXT } from './Button'

// Fase 4, B9 (G4-S5; ACS-13, contrato C7 do G4): o botão "carregando" não usa mais o
// atributo disabled. Antes, o botão clicado se desligava durante o envio e perdia o foco
// (que caía no <body>), e o leitor de tela não dizia que ele estava esperando.
describe('[UC-FORM-003] Button carregando: continua focável, diz que espera e não envia duas vezes', () => {
  afterEach(() => cleanup())

  it('com loading: sem disabled, com aria-disabled, aria-busy e "Aguarde…" como descrição; o nome não muda', () => {
    render(<Button loading>Salvar</Button>)
    const button = screen.getByRole('button', { name: 'Salvar' })
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveAccessibleDescription(BUTTON_BUSY_TEXT)
    expect(BUTTON_BUSY_TEXT).toBe('Aguarde…')
    // O botão carregando continua recebendo o foco.
    button.focus()
    expect(button).toHaveFocus()
  })

  it('o botão clicado fica com o foco enquanto espera e volta ao normal no fim', async () => {
    let finish
    function Salvar() {
      const [saving, setSaving] = useState(false)
      return (
        <Button loading={saving} disabled={saving} onClick={() => { setSaving(true); finish = () => setSaving(false) }}>Salvar</Button>
      )
    }
    const user = userEvent.setup()
    render(<Salvar />)
    const button = screen.getByRole('button', { name: 'Salvar' })
    await user.click(button)
    expect(button).toHaveAttribute('aria-busy', 'true')
    // disabled={saving} junto com o loading também não desliga o botão de verdade.
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveFocus()
    expect(document.activeElement).not.toBe(document.body)
    await act(async () => { finish() })
    expect(button).not.toHaveAttribute('aria-busy')
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).not.toHaveAttribute('aria-describedby')
    expect(button).toBeEnabled()
    expect(button).toHaveFocus()
  })

  it('clique, Enter e Espaço no botão carregando não chamam o onClick', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    render(<Button type="button" loading onClick={onClick}>Gerar senha</Button>)
    const button = screen.getByRole('button', { name: 'Gerar senha' })
    await user.click(button)
    button.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onClick).not.toHaveBeenCalled()
  })

  it('num formulário: clicar no botão de enviar carregando ou dar Enter num campo não envia de novo', async () => {
    const onSubmit = vi.fn((event) => event.preventDefault())
    const user = userEvent.setup()
    render(
      <form onSubmit={onSubmit}>
        <label htmlFor="campo-email">E-mail</label>
        <input id="campo-email" />
        <Button type="submit" loading>Entrar</Button>
      </form>,
    )
    await user.click(screen.getByRole('button', { name: 'Entrar' }))
    await user.type(screen.getByLabelText('E-mail'), 'ana@escola.local{Enter}')
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('o clique do botão carregando não chega a quem está em volta', async () => {
    const onParentClick = vi.fn()
    const user = userEvent.setup()
    render(
      <div onClick={onParentClick}>
        <Button type="button" loading>Excluir</Button>
      </div>,
    )
    await user.click(screen.getByRole('button', { name: 'Excluir' }))
    expect(onParentClick).not.toHaveBeenCalled()
  })

  it('sem loading: o clique e o Enter funcionam, e o disabled de fora continua sendo o atributo de verdade', async () => {
    const onClick = vi.fn()
    const onSubmit = vi.fn((event) => event.preventDefault())
    const user = userEvent.setup()
    const { rerender } = render(
      <form onSubmit={onSubmit}>
        <label htmlFor="campo-nome">Nome</label>
        <input id="campo-nome" />
        <Button type="submit" onClick={onClick}>Salvar</Button>
      </form>,
    )
    const button = screen.getByRole('button', { name: 'Salvar' })
    expect(button).not.toHaveAttribute('aria-busy')
    expect(button).not.toHaveAttribute('aria-disabled')
    await user.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    // O Enter num campo clica o botão de enviar (envio implícito do formulário).
    await user.type(screen.getByLabelText('Nome'), 'Ana{Enter}')
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(onSubmit).toHaveBeenCalledTimes(2)

    rerender(
      <form onSubmit={onSubmit}>
        <label htmlFor="campo-nome">Nome</label>
        <input id="campo-nome" />
        <Button type="submit" onClick={onClick} disabled>Salvar</Button>
      </form>,
    )
    expect(button).toBeDisabled()
    expect(button).not.toHaveAttribute('aria-disabled')
    await user.click(button)
    expect(onClick).toHaveBeenCalledTimes(2)
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('a descrição de quem chama continua, com o "Aguarde…" junto enquanto carrega', () => {
    const { rerender } = render(
      <>
        <p id="dica-backup">O arquivo fica na pasta de backups.</p>
        <Button aria-describedby="dica-backup">Fazer backup</Button>
      </>,
    )
    const button = screen.getByRole('button', { name: 'Fazer backup' })
    expect(button).toHaveAttribute('aria-describedby', 'dica-backup')
    rerender(
      <>
        <p id="dica-backup">O arquivo fica na pasta de backups.</p>
        <Button aria-describedby="dica-backup" loading>Fazer backup</Button>
      </>,
    )
    expect(button.getAttribute('aria-describedby').split(' ')[0]).toBe('dica-backup')
    expect(button).toHaveAccessibleDescription(`O arquivo fica na pasta de backups. ${BUTTON_BUSY_TEXT}`)
  })

  it('o ícone dá lugar ao indicador de espera, escondido do leitor de tela', () => {
    function Icone(props) { return <svg data-testid="icone" {...props} /> }
    const { container, rerender } = render(<Button icon={Icone}>Enviar</Button>)
    expect(screen.getByTestId('icone')).toHaveAttribute('aria-hidden', 'true')
    rerender(<Button icon={Icone} loading>Enviar</Button>)
    expect(screen.queryByTestId('icone')).toBeNull()
    const spinner = container.querySelector('svg.animate-spin')
    expect(spinner).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeInTheDocument()
  })
})
