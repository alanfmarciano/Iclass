import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Input } from './Input'
import { Select } from './Select'
import { Textarea } from './Textarea'

// Campo de uma linha com teto e contagem, como o Textarea (decisões §12, sobra do H9b:
// o Tema da prova e a Categoria do banco de questões aceitam até 500 caracteres).
describe('Input · maxLength e contagem', () => {
  afterEach(() => cleanup())

  it('sem counterFrom só aplica o teto', () => {
    render(<Input label="Tema" value="abc" maxLength={500} onChange={() => {}} />)
    expect(screen.getByLabelText('Tema')).toHaveAttribute('maxLength', '500')
    expect(screen.queryByText(/caracteres/)).toBeNull()
  })

  it('a partir de counterFrom mostra "N de M caracteres" ligado ao campo', () => {
    render(<Input label="Tema" value={'t'.repeat(460)} maxLength={500} counterFrom={450} onChange={() => {}} />)
    const counter = screen.getByText('460 de 500 caracteres')
    expect(screen.getByLabelText('Tema').getAttribute('aria-describedby')).toContain(counter.id)
  })

  it('abaixo de counterFrom, sem contagem', () => {
    render(<Input label="Tema" value={'t'.repeat(10)} maxLength={500} counterFrom={450} onChange={() => {}} />)
    expect(screen.queryByText(/de 500 caracteres/)).toBeNull()
  })
})

// A dica do campo (helper) precisa de contraste AA sobre o cartão claro (fase 3, A21b: o axe
// achou a dica da senha do /primeiro-acesso em text-subtle, abaixo de 4,5:1).
describe('Input · dica do campo', () => {
  afterEach(() => cleanup())

  it('[UC-LICENCA-002] a dica sai em text-muted, ligada ao campo', () => {
    render(<Input label="Senha" value="" helper="Use 10 caracteres ou mais." onChange={() => {}} />)
    const helper = screen.getByText('Use 10 caracteres ou mais.')
    expect(helper).toHaveClass('text-muted')
    expect(helper).not.toHaveClass('text-subtle')
    expect(screen.getByLabelText('Senha').getAttribute('aria-describedby')).toContain(helper.id)
  })
})

// Borda dos campos com 3:1 sobre os fundos (fase 4, B10 = G2-S1b; UXA-21 e ACS-10, WCAG
// 1.4.11; contrato C-TOKENS). Antes os três usavam o --border decorativo dos cartões
// (border-border, 1,18:1 no claro), e o campo quase não se via no cartão.
describe('[UC-FORM-005] Input, Select e Textarea com a borda border-border-input', () => {
  afterEach(() => cleanup())

  function campos(props = {}) {
    render(
      <>
        <Input label="Nome" value="" onChange={() => {}} {...props} />
        <Select label="Escola" value="" onChange={() => {}} {...props}><option value="">Selecione</option></Select>
        <Textarea label="Descrição" value="" onChange={() => {}} {...props} />
      </>,
    )
    return [screen.getByLabelText('Nome'), screen.getByLabelText('Escola'), screen.getByLabelText('Descrição')]
  }

  it('sem erro: border-border-input, nunca a borda decorativa; o hover deixa a borda mais forte', () => {
    for (const campo of campos()) {
      expect(campo).toHaveClass('border', 'border-border-input', 'hover:border-muted')
      expect(campo).not.toHaveClass('border-border')
      // O hover de antes clareava a borda (--border-strong).
      expect(campo.className).not.toContain('border-strong')
    }
  })

  it('com erro: a borda vermelha no lugar da cinza, e o campo marcado como inválido', () => {
    for (const campo of campos({ error: 'Preencha este campo.' })) {
      expect(campo).toHaveClass('border-danger')
      expect(campo).not.toHaveClass('border-border-input')
      expect(campo).toHaveAttribute('aria-invalid', 'true')
    }
  })
})
