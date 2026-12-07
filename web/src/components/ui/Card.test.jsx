import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Link } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Card } from './Card'

afterEach(() => cleanup())

// Fase 4, B7 (ACS-04; contrato C-PRIMITIVOS do G2): cartão clicável é as="button" ou
// as={Link}. O Card não vira botão sozinho com onClick (criaria botão dentro de botão nos
// cartões com ações dentro, como o da Biblioteca); cada tela troca o seu cartão.
describe('[UC-PRIMITIVO-010] Card: clicável só com as="button" ou as={Link}', () => {
  it('as="button" é um botão do tipo button (não envia o formulário em volta) e abre pelo teclado', async () => {
    const onClick = vi.fn()
    const onSubmit = vi.fn((event) => event.preventDefault())
    render(<form onSubmit={onSubmit}><Card as="button" onClick={onClick}>Relatório de faltas</Card></form>)
    const cartao = screen.getByRole('button', { name: 'Relatório de faltas' })
    expect(cartao).toHaveAttribute('type', 'button')
    expect(cartao).toHaveClass('premium-card', 'rounded-xl')
    cartao.focus()
    await userEvent.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('o type que a tela passa vence', () => {
    render(<Card as="button" type="submit">Enviar</Card>)
    expect(screen.getByRole('button', { name: 'Enviar' })).toHaveAttribute('type', 'submit')
  })

  it('as={Link} é um link com o endereço', () => {
    render(<MemoryRouter><Card as={Link} to="/aluno/provas">Minhas provas</Card></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Minhas provas' })).toHaveAttribute('href', '/aluno/provas')
  })

  it('sem as continua uma div, mesmo com onClick, e não ganha type', () => {
    const { container } = render(<Card onClick={() => {}}>Aviso</Card>)
    const cartao = container.firstChild
    expect(cartao.tagName).toBe('DIV')
    expect(cartao).not.toHaveAttribute('type')
    expect(screen.queryByRole('button')).toBeNull()
  })
})
