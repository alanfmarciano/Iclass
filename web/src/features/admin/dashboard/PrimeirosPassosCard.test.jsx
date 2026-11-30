import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Cartão "Primeiros passos" (fase 3, A21 / P6-S7: UXI-04): itens do servidor (completos
// para o administrador pleno; os outros papéis recebem os que não são de sistema, sem
// "Ocultar"), "Ocultar" com "Mostrar de novo" e o caminho para o assistente.

const mocks = vi.hoisted(() => ({ auth: {}, checklist: null, get: vi.fn(), post: vi.fn() }))

vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))

import { PrimeirosPassosCard } from './PrimeirosPassosCard'

const ITEMS = [
  ['escola', true, 'Dê o nome da sua instituição', '/identidade', 'Abrir Identidade'],
  ['curso', true, 'Crie o primeiro curso', '/turmas', 'Abrir Turmas'],
  ['turma', true, 'Crie a primeira turma', '/turmas', 'Abrir Turmas'],
  ['alunos', false, 'Cadastre os alunos', '/alunos', 'Abrir Alunos'],
  ['material', false, 'Libere o primeiro material', '/materiais', 'Abrir Materiais'],
  ['backup', false, 'Escolha onde guardar a cópia do backup', '/sistema', 'Abrir Sistema'],
  ['termos', false, 'Publique os Termos de Uso e a Política de Privacidade', '/lgpd', 'Abrir Privacidade'],
  ['endereco', false, 'Ligue este computador à rede da sala', '/endereco', 'Ver endereço da sala'],
].map(([id, feito, titulo, link, acao]) => ({ id, feito, titulo, texto: `Texto de ${id}.`, link, acao }))

function checklist(overrides = {}) {
  return { success: true, itens: ITEMS, feitos: 3, total: 8, oculto: false, concluido: false, mostrar: true, podeOcultar: true, assistentePendente: false, cursoExemplo: { disponivel: false }, ...overrides }
}

function renderCard(props = {}) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<PrimeirosPassosCard {...props} />} />
        <Route path="/bem-vindo" element={<p>Assistente aberto</p>} />
        <Route path="/alunos" element={<p>Tela Alunos</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth = { accountRole: 'admin' }
  mocks.checklist = checklist()
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/admin/setup/checklist') return mocks.checklist
    return null
  })
  mocks.post.mockResolvedValue({ success: true })
})
afterEach(() => cleanup())

describe('[UC-PRIMEIROUSO-004] cartão Primeiros passos', () => {
  it('mostra os oito itens, o progresso e o botão para o lugar certo só nos pendentes', async () => {
    const user = userEvent.setup()
    renderCard()
    const card = await screen.findByTestId('primeiros-passos')
    expect(within(card).getByRole('heading', { name: /Primeiros passos/ })).toBeInTheDocument()
    expect(within(card).getByText('3 de 8 feitos')).toBeInTheDocument()
    expect(within(card).getByRole('progressbar', { name: 'Primeiros passos feitos' })).toHaveAttribute('aria-valuenow', '3')
    expect(within(card).getAllByRole('listitem')).toHaveLength(8)
    const escola = screen.getByTestId('passo-escola')
    expect(escola).toHaveAttribute('data-feito', 'sim')
    expect(within(escola).queryByRole('link')).toBeNull()
    expect(within(escola).getByText(/\(feito\)/)).toBeInTheDocument()
    const alunos = screen.getByTestId('passo-alunos')
    expect(within(alunos).getByText('Texto de alunos.')).toBeInTheDocument()
    expect(within(alunos).getByRole('link', { name: 'Abrir Alunos' })).toHaveAttribute('href', '/alunos')
    expect(within(screen.getByTestId('passo-termos')).getByRole('link', { name: 'Abrir Privacidade' })).toHaveAttribute('href', '/lgpd')
    await user.click(within(alunos).getByRole('link', { name: 'Abrir Alunos' }))
    expect(await screen.findByText('Tela Alunos')).toBeInTheDocument()
  })

  it('Ocultar grava no servidor e oferece Mostrar de novo', async () => {
    const user = userEvent.setup()
    renderCard()
    await screen.findByTestId('primeiros-passos')
    mocks.checklist = checklist({ oculto: true, mostrar: false })
    await user.click(screen.getByRole('button', { name: 'Ocultar' }))
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/setup/wizard', { acao: 'ocultar-primeiros-passos' })
    expect(await screen.findByTestId('primeiros-passos-ocultos')).toHaveTextContent('Primeiros passos ocultados')
    expect(screen.queryByTestId('primeiros-passos')).toBeNull()
    mocks.checklist = checklist()
    await user.click(screen.getByRole('button', { name: 'Mostrar de novo' }))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/setup/wizard', { acao: 'mostrar-primeiros-passos' })
    expect(await screen.findByTestId('primeiros-passos')).toBeInTheDocument()
  })

  it('erro ao ocultar aparece no cartão, que continua', async () => {
    const user = userEvent.setup()
    mocks.post.mockRejectedValueOnce(new Error('Não foi possível gravar agora. Tente de novo em instantes.'))
    renderCard()
    await screen.findByTestId('primeiros-passos')
    await user.click(screen.getByRole('button', { name: 'Ocultar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gravar agora')
    expect(screen.getByTestId('primeiros-passos')).toBeInTheDocument()
  })

  it('some quando o servidor diz que não é para mostrar (tudo feito, oculto ou banco já em uso)', async () => {
    mocks.checklist = checklist({ mostrar: false, concluido: true })
    const { container } = renderCard()
    await waitFor(() => expect(mocks.get).toHaveBeenCalled())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('o professor vê os itens que o servidor manda, sem Ocultar e sem ir ao assistente', async () => {
    mocks.auth = { accountRole: 'professor', effectivePermissions: ['page.dashboard', 'page.classes', 'page.students'] }
    const itens = ITEMS.filter((item) => ['curso', 'turma', 'alunos', 'endereco'].includes(item.id))
    mocks.checklist = checklist({ itens, feitos: 2, total: 4, podeOcultar: false, assistentePendente: true })
    renderCard({ redirectWhenPending: true })
    const card = await screen.findByTestId('primeiros-passos')
    expect(mocks.get.mock.calls[0][0]).toBe('/api/admin/setup/checklist')
    expect(within(card).getAllByRole('listitem')).toHaveLength(4)
    expect(within(card).getByText('2 de 4 feitos')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Ocultar' })).toBeNull()
    expect(screen.queryByText('Assistente aberto')).toBeNull()
  })

  it('conta sem o Dashboard não pede os itens', async () => {
    mocks.auth = { accountRole: 'monitor', effectivePermissions: ['page.monitor'] }
    const { container } = renderCard({ redirectWhenPending: true })
    expect(container).toBeEmptyDOMElement()
    expect(mocks.get).not.toHaveBeenCalled()
  })

  it('com o assistente pendente, leva ao /bem-vindo (só onde pedido)', async () => {
    mocks.checklist = checklist({ assistentePendente: true })
    renderCard({ redirectWhenPending: true })
    expect(await screen.findByText('Assistente aberto')).toBeInTheDocument()
    cleanup()
    renderCard()
    expect(await screen.findByTestId('primeiros-passos')).toBeInTheDocument()
  })

  it('[UC-LICENCA-002] com a licença pendente e o assistente já concluído (instalação restaurada noutro computador), também leva ao /bem-vindo; só o administrador pleno', async () => {
    mocks.checklist = checklist({ assistentePendente: false, licencaPendente: true })
    renderCard({ redirectWhenPending: true })
    expect(await screen.findByText('Assistente aberto')).toBeInTheDocument()
    cleanup()
    // Outro papel do painel: o servidor não manda licencaPendente, e mesmo assim a tela não leva.
    mocks.auth = { accountRole: 'professor', effectivePermissions: ['page.dashboard'] }
    renderCard({ redirectWhenPending: true })
    expect(await screen.findByTestId('primeiros-passos')).toBeInTheDocument()
    expect(screen.queryByText('Assistente aberto')).toBeNull()
  })
})
