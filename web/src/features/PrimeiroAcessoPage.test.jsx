import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Primeiro acesso (fase 3, A20 / P6-S6: OPS-09, UXI-04): a página pública em que quem
// instalou o IClass cria o administrador, no próprio computador do IClass.

const mocks = vi.hoisted(() => ({
  state: null,
  get: vi.fn(),
  loginFirstAdmin: vi.fn(),
  auth: null,
}))

vi.mock('../lib/api', () => ({ api: { get: mocks.get } }))
vi.mock('../context/AuthProvider', () => ({
  useAuth: () => ({ auth: mocks.auth, loginFirstAdmin: mocks.loginFirstAdmin }),
}))

import PrimeiroAcessoPage, { passwordMeterText } from './PrimeiroAcessoPage'

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/primeiro-acesso']}>
      <Routes>
        <Route path="/primeiro-acesso" element={<PrimeiroAcessoPage />} />
        <Route path="/" element={<p>Painel aberto</p>} />
        <Route path="/login" element={<p>Tela de entrada</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth = null
  mocks.state = { primeiroAcesso: true, esteComputador: true }
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/setup/state') return mocks.state
    return {}
  })
})

afterEach(() => cleanup())

async function fillForm(user, { nome = 'Maria Diretora', email = 'maria@escola.com.br', senha = 'girassol-azul-2026', confirmacao = senha, aceite = true } = {}) {
  await user.type(screen.getByLabelText('Seu nome'), nome)
  await user.type(screen.getByLabelText(/Seu e-mail/), email)
  await user.type(screen.getByLabelText('Senha'), senha)
  await user.type(screen.getByLabelText('Confirmar a senha'), confirmacao)
  const box = screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' })
  if (aceite && !box.checked) await user.click(box)
}

describe('[UC-PRIMEIROUSO-002] página do primeiro acesso', () => {
  it('no computador do IClass mostra o formulário, cria a conta e abre o painel', async () => {
    mocks.loginFirstAdmin.mockResolvedValue({ email: 'maria@escola.com.br', redirect: '/' })
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByTestId('first-admin-form')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Vamos configurar o IClass/ })).toBeInTheDocument()
    await fillForm(user, { nome: '  Maria   Diretora ', email: ' maria@escola.com.br ' })
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    await waitFor(() => expect(mocks.loginFirstAdmin).toHaveBeenCalledWith({ nome: 'Maria Diretora', email: 'maria@escola.com.br', senha: 'girassol-azul-2026', aceitarLicenca: true }))
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
  })

  it('confere os campos antes de enviar: nome, e-mail, tamanho da senha e confirmação', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('first-admin-form')
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(screen.getByText('Informe o seu nome.')).toBeInTheDocument()
    expect(screen.getByText('Informe o seu e-mail.')).toBeInTheDocument()
    expect(mocks.loginFirstAdmin).not.toHaveBeenCalled()
    // Editar o campo tira o erro dele, e o medidor da senha volta.
    await user.type(screen.getByLabelText('Senha'), 'abc')
    expect(screen.getByText(/^Faltam \d+ caracteres/)).toBeInTheDocument()
    expect(screen.getByText('Informe o seu nome.')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Senha'))

    await fillForm(user, { nome: 'Al', email: 'maria@', senha: 'curta', confirmacao: 'curta' })
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(screen.getByText('O nome precisa ter pelo menos 3 letras.')).toBeInTheDocument()
    expect(screen.getByText('Informe um e-mail válido, como nome@escola.com.br.')).toBeInTheDocument()
    expect(mocks.loginFirstAdmin).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Seu nome'))
    await user.clear(screen.getByLabelText(/Seu e-mail/))
    await user.clear(screen.getByLabelText('Senha'))
    await user.clear(screen.getByLabelText('Confirmar a senha'))
    await fillForm(user, { confirmacao: 'outra-senha-2026' })
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(screen.getByText('As senhas não coincidem.')).toBeInTheDocument()
    expect(mocks.loginFirstAdmin).not.toHaveBeenCalled()
  })

  it('[UC-LICENCA-002] a licença de uso: sem marcar a caixa não envia; o link abre /licencas em outra aba', async () => {
    mocks.loginFirstAdmin.mockResolvedValue({ email: 'maria@escola.com.br', redirect: '/bem-vindo' })
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('first-admin-form')
    const link = screen.getByRole('link', { name: 'Ler a licença de uso' })
    expect(link).toHaveAttribute('href', '/licencas')
    expect(link).toHaveAttribute('target', '_blank')
    await fillForm(user, { aceite: false })
    const box = screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' })
    expect(box).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Para continuar, leia e aceite a licença de uso do IClass.')
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(mocks.loginFirstAdmin).not.toHaveBeenCalled()
    // Marcar tira o erro e o envio leva o aceite.
    await user.click(box)
    expect(screen.queryByText('Para continuar, leia e aceite a licença de uso do IClass.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    await waitFor(() => expect(mocks.loginFirstAdmin).toHaveBeenCalledWith(expect.objectContaining({ aceitarLicenca: true })))
  })

  it('[UC-LICENCA-002] a recusa do servidor sem o aceite aparece junto da caixa', async () => {
    mocks.loginFirstAdmin.mockRejectedValue(Object.assign(new Error('Para continuar, leia e aceite a licença de uso do IClass.'), { status: 400, data: { field: 'aceitarLicenca' } }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('first-admin-form')
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Para continuar, leia e aceite a licença de uso do IClass.')
    expect(screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('a recusa do servidor num campo aparece nele (senha comum)', async () => {
    mocks.loginFirstAdmin.mockRejectedValue(Object.assign(new Error('Essa senha é muito comum. Escolha outra.'), { status: 400, data: { field: 'senha' } }))
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('first-admin-form')
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    expect(await screen.findByText('Essa senha é muito comum. Escolha outra.')).toBeInTheDocument()
    expect(screen.getByTestId('first-admin-form')).toBeInTheDocument()
  })

  it('outra pessoa criou a conta antes (409): a página relê o estado e leva para a tela de entrada', async () => {
    mocks.loginFirstAdmin.mockImplementation(async () => {
      mocks.state = { primeiroAcesso: false, esteComputador: true }
      throw Object.assign(new Error('O IClass já está configurado. Entre com a sua conta.'), { status: 409, data: {} })
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('first-admin-form')
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Criar minha conta' }))
    const done = await screen.findByTestId('setup-done')
    expect(done).toHaveTextContent('O IClass já está configurado. Entre com a sua conta.')
    expect(screen.getByRole('link', { name: 'Ir para a tela de entrada' })).toHaveAttribute('href', '/login?mode=admin')
    expect(screen.queryByTestId('first-admin-form')).toBeNull()
  })

  it('de outro aparelho: só explica onde abrir, sem formulário', async () => {
    mocks.state = { primeiroAcesso: false, esteComputador: false }
    renderPage()
    expect(await screen.findByTestId('setup-other-device')).toHaveTextContent(/Abra o IClass no computador onde ele foi instalado/)
    expect(screen.queryByTestId('first-admin-form')).toBeNull()
  })

  it('com o IClass já configurado: leva para a tela de entrada (ou para o painel, com o administrador já dentro)', async () => {
    mocks.state = { primeiroAcesso: false, esteComputador: true }
    renderPage()
    expect(await screen.findByRole('link', { name: 'Ir para a tela de entrada' })).toBeInTheDocument()
    cleanup()
    mocks.auth = { role: 'admin', email: 'maria@escola.com.br' }
    renderPage()
    expect(await screen.findByRole('link', { name: 'Ir para o painel' })).toHaveAttribute('href', '/')
  })

  it('sem resposta do servidor: mostra o erro e "Tentar de novo" pergunta de novo', async () => {
    mocks.get.mockRejectedValueOnce(new Error('Sem conexão com o IClass.'))
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('Sem conexão com o IClass.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByTestId('first-admin-form')).toBeInTheDocument()
  })

  it('medidor da senha: dica, quantos faltam e tamanho bom', () => {
    expect(passwordMeterText('')).toMatch(/\d+/)
    expect(passwordMeterText('abc')).toMatch(/^Faltam \d+ caracteres \(mínimo de \d+\)\.$/)
    expect(passwordMeterText('girassol-azul-2026')).toMatch(/^Tamanho bom\./)
  })
})
