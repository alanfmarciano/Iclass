import { afterEach, describe, expect, it } from 'vitest'
import { errorIdFor, fieldErrorProps, fieldErrorsFrom, focusFirstError, generalErrorFrom, hasFieldErrors } from './formErrors'

// Erro como o api.js lança numa resposta 400 do inputSchema.
function apiError(status, data) {
  const err = new Error((data && data.error) || `Erro ${status}`)
  err.status = status
  err.data = data
  return err
}

function mount(html) {
  const form = document.createElement('form')
  form.innerHTML = html
  document.body.appendChild(form)
  return form
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('[UC-FORM-001] formErrors (contrato C6): fieldErrorsFrom', () => {
  it('lê o { error, field } do servidor (400 do inputSchema) dentro do erro do api.js', () => {
    const err = apiError(400, { success: false, error: 'O campo "e-mail" é obrigatório.', field: 'email' })
    expect(fieldErrorsFrom(err)).toEqual({ email: 'O campo "e-mail" é obrigatório.' })
    expect(fieldErrorsFrom({ error: 'Nome grande demais.', field: 'guardian.name' })).toEqual({ 'guardian.name': 'Nome grande demais.' })
    expect(fieldErrorsFrom({ message: 'Data inválida.', field: 'events[3]' })).toEqual({ 'events[3]': 'Data inválida.' })
  })

  it('troca o nome do servidor pelo do formulário com { campos }', () => {
    const err = apiError(400, { error: 'Senha inicial inválida.', field: 'studentPassword' })
    expect(fieldErrorsFrom(err, { campos: { studentPassword: 'senha' } })).toEqual({ senha: 'Senha inicial inválida.' })
    expect(fieldErrorsFrom(err, { campos: { outro: 'x' } })).toEqual({ studentPassword: 'Senha inicial inválida.' })
  })

  it('erro geral (sem field) não vira erro de campo', () => {
    expect(fieldErrorsFrom(apiError(500, { success: false, error: 'Falha ao salvar.' }))).toEqual({})
    expect(fieldErrorsFrom(apiError(403, { error: 'Sem permissão.', code: 'forbidden' }))).toEqual({})
    expect(fieldErrorsFrom({ success: false, error: 'Falha.' })).toEqual({})
    const network = new Error('Sem conexão com o servidor.')
    network.status = 0
    network.data = null
    expect(fieldErrorsFrom(network)).toEqual({})
    expect(fieldErrorsFrom(apiError(400, { error: 'x', field: '' }))).toEqual({})
    for (const nothing of [null, undefined, '', 'texto', 42, [], {}]) expect(fieldErrorsFrom(nothing)).toEqual({})
  })

  it('validação local: mapa { campo: mensagem }, lista e { errors: [...] }; o primeiro erro do campo vence', () => {
    expect(fieldErrorsFrom({ nome: 'Informe o nome.', email: '', turma: null, senha: false, code: ['Informe o código.', 'outro'] }))
      .toEqual({ nome: 'Informe o nome.', code: 'Informe o código.' })
    expect(fieldErrorsFrom([{ field: 'nome', error: 'Informe o nome.' }, { field: 'nome', error: 'Outro.' }, { field: 'email', message: 'E-mail inválido.' }, { error: 'sem campo' }]))
      .toEqual({ nome: 'Informe o nome.', email: 'E-mail inválido.' })
    expect(fieldErrorsFrom(apiError(400, { errors: [{ field: 'data', error: 'Data inválida.' }] }))).toEqual({ data: 'Data inválida.' })
    expect(fieldErrorsFrom({ nome: '  ' })).toEqual({})
    // Sempre um objeto novo.
    const local = { nome: 'Informe o nome.' }
    expect(fieldErrorsFrom(local)).not.toBe(local)
  })

  it('generalErrorFrom: mensagem para o toast só quando o erro não é de campo', () => {
    expect(generalErrorFrom(apiError(400, { error: 'Obrigatório.', field: 'email' }))).toBe('')
    expect(generalErrorFrom({ nome: 'Informe o nome.' })).toBe('')
    expect(generalErrorFrom(apiError(500, { error: 'Falha ao salvar o aluno.' }))).toBe('Falha ao salvar o aluno.')
    expect(generalErrorFrom(new Error('Sem conexão com o servidor.'))).toBe('Sem conexão com o servidor.')
    expect(generalErrorFrom(null)).toBe('Não foi possível salvar. Tente de novo.')
    expect(generalErrorFrom(undefined, 'Não foi possível entrar.')).toBe('Não foi possível entrar.')
    expect(generalErrorFrom('Texto pronto.')).toBe('Texto pronto.')
    expect(hasFieldErrors({ nome: '' })).toBe(false)
    expect(hasFieldErrors({ nome: 'x' })).toBe(true)
    expect(hasFieldErrors(null)).toBe(false)
  })

  it('fieldErrorProps: aria-invalid e aria-describedby com a mensagem, sem perder a dica', () => {
    const errors = { email: 'E-mail inválido.' }
    expect(errorIdFor('aluno email')).toBe('aluno-email-erro')
    expect(fieldErrorProps(errors, 'email', { id: 'aluno-email', describedBy: 'aluno-email-dica' }))
      .toEqual({ 'aria-invalid': true, 'aria-describedby': 'aluno-email-dica aluno-email-erro' })
    expect(fieldErrorProps(errors, 'nome', { describedBy: 'dica' })).toEqual({ 'aria-invalid': undefined, 'aria-describedby': 'dica' })
    expect(fieldErrorProps(null, 'nome')).toEqual({ 'aria-invalid': undefined, 'aria-describedby': undefined })
  })
})

describe('[UC-FORM-001] formErrors (contrato C6): focusFirstError', () => {
  it('põe o foco no primeiro campo com erro na ordem da tela, não na ordem do objeto', () => {
    const form = mount('<input name="nome"><input name="email"><textarea name="obs"></textarea><button type="submit">Salvar</button>')
    expect(focusFirstError(form, { obs: 'Grande demais.', email: 'Inválido.' })).toBe('email')
    expect(document.activeElement).toBe(form.querySelector('[name="email"]'))
  })

  it('acha o campo pelo data-field, pelo name ou pelo id; aceita ref do React', () => {
    const form = mount('<div data-field="turma"><span>Turma</span><select id="turma-select"><option>1A</option></select></div><input id="matricula">')
    expect(focusFirstError({ current: form }, { matricula: 'Obrigatória.', turma: 'Escolha a turma.' })).toBe('turma')
    expect(document.activeElement).toBe(form.querySelector('select'))
    expect(focusFirstError(form, { matricula: 'Obrigatória.' })).toBe('matricula')
    expect(document.activeElement).toBe(form.querySelector('#matricula'))
  })

  it('rádio: o marcado do grupo recebe o foco; contêiner sem controle recebe tabindex=-1', () => {
    const form = mount('<input type="radio" name="tipo" value="a"><input type="radio" name="tipo" value="b" checked><div data-field="foto"><p>Sem foto</p></div>')
    expect(focusFirstError(form, { tipo: 'Escolha o tipo.' })).toBe('tipo')
    expect(document.activeElement).toBe(form.querySelector('[value="b"]'))
    expect(focusFirstError(form, { foto: 'Envie a foto.' })).toBe('foto')
    const foto = form.querySelector('[data-field="foto"]')
    expect(foto).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement).toBe(foto)
  })

  it('pula campo desligado ou oculto do formulário e devolve null sem erro ou sem o campo na tela', () => {
    const form = mount('<input name="nome" disabled><input type="hidden" name="id"><input name="email">')
    expect(focusFirstError(form, { nome: 'x', id: 'y', email: 'z' })).toBe('email')
    const button = document.createElement('button')
    document.body.appendChild(button)
    button.focus()
    expect(focusFirstError(form, { nome: 'x' })).toBeNull()
    expect(focusFirstError(form, { aba2: 'Campo de outra aba.' })).toBeNull()
    expect(focusFirstError(form, {})).toBeNull()
    expect(focusFirstError(form, { email: '' })).toBeNull()
    expect(focusFirstError(null, { email: 'x' })).toBeNull()
    expect(focusFirstError({ current: null }, { email: 'x' })).toBeNull()
    expect(document.activeElement).toBe(button)
  })
})
