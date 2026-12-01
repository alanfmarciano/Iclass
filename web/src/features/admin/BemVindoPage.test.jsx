import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Assistente /bem-vindo (fase 3, A21 / P6-S7: UXI-04): quatro passos pelas rotas que já
// existem, turma sem autocadastro, Voltar/Pular, o fim gravado no servidor e a volta pelo
// sessionStorage. O botão do curso de exemplo só aparece com o pacote presente (P-F3).

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  setActiveWorkspace: vi.fn(),
  refreshBranding: vi.fn(),
  checklist: null,
  courses: [],
}))

vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: { accountRole: 'admin' }, setActiveWorkspace: mocks.setActiveWorkspace }) }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ refreshBranding: mocks.refreshBranding }) }))
vi.mock('./RoomAddress', () => ({
  ROOM_ADDRESS_PATH: '/api/admin/room-address',
  RoomAddressContent: ({ data }) => <p data-testid="endereco-sala">{data?.recommended?.url || 'sem rede'}</p>,
}))

import BemVindoPage, { courseCodeFromName } from './BemVindoPage'

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/bem-vindo']}>
      <Routes>
        <Route path="/bem-vindo" element={<BemVindoPage />} />
        <Route path="/" element={<p>Painel aberto</p>} />
        <Route path="/alunos" element={<p>Tela Alunos</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

function apiError(message, data) {
  const error = new Error(message)
  error.data = data
  return error
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  mocks.checklist = { success: true, itens: [], assistentePendente: true, origem: 'instalacao-nova', cursoExemplo: { disponivel: false } }
  mocks.courses = []
  mocks.savedAtWorkspace = null
  mocks.setActiveWorkspace.mockImplementation(() => { mocks.savedAtWorkspace = JSON.parse(sessionStorage.getItem('iclass-bem-vindo')) })
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/admin/setup/checklist') return mocks.checklist
    if (path === '/api/admin/schools') return [{ id: 'escola_padrao', name: 'Minha Instituição' }]
    if (path === '/api/branding?raw=1') return { displayName: 'IClass', shortName: '', logoLightUrl: '' }
    if (path === '/api/admin/room-address') return { recommended: { kind: 'rede', url: 'http://192.168.0.10:3000' } }
    return null
  })
  mocks.post.mockImplementation(async (path, body) => {
    if (path === '/api/admin/courses') {
      if (mocks.courses.includes(body.id)) throw apiError(`Já existe um curso com o código ${body.id}.`, { field: 'id' })
      mocks.courses.push(body.id)
    }
    if (path === '/api/admin/setup/example-course') return { success: true, courseId: 'curso_exemplo', nome: 'Curso Técnico em TI (exemplo)' }
    return { success: true }
  })
})
afterEach(() => cleanup())

describe('[UC-PRIMEIROUSO-004] assistente de primeiro uso', () => {
  it('courseCodeFromName tira acentos e símbolos e numera as repetições', () => {
    expect(courseCodeFromName('Técnico em Informática')).toBe('TECNICO_EM_INFORMATICA')
    expect(courseCodeFromName('Técnico em Informática', 1)).toBe('TECNICO_EM_INFORMATICA_2')
    expect(courseCodeFromName('  !!  ')).toBe('CURSO')
    expect(courseCodeFromName('Administração de Redes de Computadores Avançadas').length).toBeLessThanOrEqual(24)
  })

  it('os quatro passos gravam instituição, curso e turma sem autocadastro e concluem no servidor', async () => {
    const user = userEvent.setup()
    mocks.courses = ['TECNICO_EM_INFORMATICA']
    renderPage()
    expect(await screen.findByTestId('bem-vindo-passo')).toHaveTextContent('Passo 1 de 4')
    expect(screen.getByRole('heading', { level: 1, name: 'Sua instituição' })).toHaveFocus()
    // Nome de fábrica não vem preenchido.
    await waitFor(() => expect(screen.getByLabelText('Nome da instituição')).toHaveValue(''))
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(await screen.findByText(/Informe o nome da instituição/)).toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Nome da instituição'), 'Escola Técnica Centro')
    await user.type(screen.getByLabelText('Sigla (opcional)'), 'ETC')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    await waitFor(() => expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 2 de 4'))
    expect(mocks.post).toHaveBeenCalledWith('/api/branding', { displayName: 'Escola Técnica Centro', shortName: 'ETC', logoLightUrl: '' })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/schools/update', { id: 'escola_padrao', name: 'Escola Técnica Centro' })
    expect(mocks.refreshBranding).toHaveBeenCalled()

    // Sem o pacote, nada de curso de exemplo.
    expect(screen.queryByTestId('curso-exemplo')).toBeNull()
    expect(screen.getByRole('checkbox', { name: /Deixar alunos se cadastrarem sozinhos/ })).not.toBeChecked()
    await user.type(screen.getByLabelText('Nome do curso'), 'Técnico em Informática')
    await user.type(screen.getByLabelText('Nome da turma'), '1a')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    await waitFor(() => expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 3 de 4'))
    // O código já existia: o segundo pedido leva o sufixo.
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/courses', { id: 'TECNICO_EM_INFORMATICA_2', name: 'Técnico em Informática', schoolId: 'escola_padrao' })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/class/create', { name: '1a', period: 'Manhã', courseId: 'TECNICO_EM_INFORMATICA_2', registrationEnabled: false })
    expect(mocks.setActiveWorkspace).toHaveBeenCalledWith(expect.objectContaining({ courseId: 'TECNICO_EM_INFORMATICA_2', className: '1A' }))
    // Trocar o curso ativo desmonta a tela (BrandingProvider): o passo 3 e a turma já
    // estavam na aba quando a troca aconteceu.
    expect(mocks.savedAtWorkspace).toMatchObject({ step: 2, feitos: ['instituicao', 'curso'], criado: { courseId: 'TECNICO_EM_INFORMATICA_2', className: '1A' } })

    expect(screen.getByRole('link', { name: /Cadastrar alunos/ })).toHaveAttribute('href', '/alunos')
    expect(screen.getByRole('link', { name: /Convidar professor/ })).toHaveAttribute('href', '/admins')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(await screen.findByTestId('endereco-sala')).toHaveTextContent('http://192.168.0.10:3000')
    expect(screen.getByRole('link', { name: /Escolher destino do backup/ })).toHaveAttribute('href', '/sistema')
    expect(screen.getByRole('link', { name: /Publicar Termos/ })).toHaveAttribute('href', '/lgpd')
    // O último passo também tem Pular este passo (A21 ajuste 1).
    expect(screen.getByRole('button', { name: 'Pular este passo' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Concluir' }))
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    // Passar pelos passos 3 e 4 com Continuar e Concluir não conta como feito.
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/setup/wizard', { acao: 'concluir', passosFeitos: ['instituicao', 'curso'] })
    expect(sessionStorage.getItem('iclass-bem-vindo')).toBeNull()
  })

  it('o atalho aberto conta o passo como feito, mesmo saindo da tela; Pular este passo no último conclui', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('iclass-bem-vindo', JSON.stringify({ step: 2, feitos: [], criado: {} }))
    const first = renderPage()
    await screen.findByTestId('bem-vindo-passo')
    await user.click(screen.getByRole('link', { name: /Cadastrar alunos/ }))
    expect(await screen.findByText('Tela Alunos')).toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem('iclass-bem-vindo'))).toMatchObject({ step: 2, feitos: ['pessoas'] })
    first.unmount()

    // A volta continua no passo 3 com o passo marcado; o 4 sai por Pular este passo.
    renderPage()
    expect(await screen.findByTestId('bem-vindo-passo')).toHaveTextContent('Passo 3 de 4')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 4 de 4')
    expect(mocks.post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Pular este passo' }))
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/setup/wizard', { acao: 'concluir', passosFeitos: ['pessoas'] })
  })

  it('Pular este passo e Voltar não gravam nada; Pular o assistente grava o pulo', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('bem-vindo-passo')
    expect(screen.queryByRole('button', { name: 'Voltar' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Pular este passo' }))
    expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 2 de 4')
    await user.click(screen.getByRole('button', { name: 'Voltar' }))
    expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 1 de 4')
    expect(mocks.post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Pular o assistente' }))
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/setup/wizard', { acao: 'pular', passosFeitos: [] })
  })

  it('erro ao gravar o fim aparece e o assistente continua', async () => {
    const user = userEvent.setup()
    mocks.post.mockRejectedValueOnce(new Error('Não foi possível gravar agora. Tente de novo em instantes.'))
    renderPage()
    await screen.findByTestId('bem-vindo-passo')
    await user.click(screen.getByRole('button', { name: 'Pular o assistente' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gravar agora')
    expect(screen.getByTestId('bem-vindo')).toBeInTheDocument()
  })

  it('volta ao passo salvo na aba sem criar o curso de novo', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('iclass-bem-vindo', JSON.stringify({
      step: 1,
      feitos: ['instituicao'],
      criado: { courseId: 'TEC', courseName: 'Técnico', className: '1A', period: 'Tarde' },
    }))
    renderPage()
    expect(await screen.findByTestId('bem-vindo-passo')).toHaveTextContent('Passo 2 de 4')
    expect(screen.getByTestId('curso-criado')).toHaveTextContent('Técnico')
    expect(screen.getByTestId('curso-criado')).toHaveTextContent('1A')
    await user.click(screen.getByRole('button', { name: 'Continuar' }))
    expect(screen.getByTestId('bem-vindo-passo')).toHaveTextContent('Passo 3 de 4')
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('com o pacote presente, carrega o curso de exemplo', async () => {
    const user = userEvent.setup()
    mocks.checklist = { ...mocks.checklist, cursoExemplo: { disponivel: true } }
    sessionStorage.setItem('iclass-bem-vindo', JSON.stringify({ step: 1, feitos: [], criado: {} }))
    renderPage()
    const box = await screen.findByTestId('curso-exemplo')
    await user.click(screen.getByRole('button', { name: /Carregar curso de exemplo/ }))
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/setup/example-course', {})
    await waitFor(() => expect(box).toHaveTextContent('Curso Técnico em TI (exemplo)'))
    expect(box).toHaveTextContent('carregado')
    expect(JSON.parse(sessionStorage.getItem('iclass-bem-vindo')).feitos).toEqual(['curso'])
  })

  it('[UC-LICENCA-002] sem o aceite da licença (entrou pela senha temporária): pede o aceite antes dos passos', async () => {
    mocks.checklist = { ...mocks.checklist, licencaPendente: true }
    mocks.post.mockImplementation(async (path, body) => {
      if (path === '/api/admin/setup/wizard' && body.acao === 'aceitar-licenca') mocks.checklist = { ...mocks.checklist, licencaPendente: false }
      return { success: true }
    })
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByTestId('bem-vindo-licenca')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Licença de uso do IClass/ })).toBeInTheDocument()
    expect(screen.queryByTestId('bem-vindo-passo')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pular o assistente' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ler a licença de uso' })).toHaveAttribute('href', '/licencas')

    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Para continuar, leia e aceite a licença de uso do IClass.')
    expect(mocks.post).not.toHaveBeenCalled()

    await user.click(screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' }))
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/admin/setup/wizard', { acao: 'aceitar-licenca', aceitarLicenca: true }))
    expect(await screen.findByTestId('bem-vindo-passo')).toHaveTextContent('Passo 1 de 4')
    expect(screen.queryByTestId('bem-vindo-licenca')).toBeNull()
  })

  it('[UC-LICENCA-002] assistente já concluído e licença pendente (instalação restaurada noutro computador): o aceite volta ao painel', async () => {
    mocks.checklist = { ...mocks.checklist, assistentePendente: false, licencaPendente: true }
    mocks.post.mockImplementation(async (path, body) => {
      if (path === '/api/admin/setup/wizard' && body.acao === 'aceitar-licenca') return { success: true, alterado: true, setup: { origem: 'instalacao-nova', assistenteConcluidoEm: 2000 } }
      return { success: true }
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('bem-vindo-licenca')
    await user.click(screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' }))
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }))
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    expect(screen.queryByTestId('bem-vindo-passo')).toBeNull()
  })

  it('[UC-LICENCA-002] falha ao gravar o aceite aparece e a tela continua', async () => {
    mocks.checklist = { ...mocks.checklist, licencaPendente: true }
    mocks.post.mockRejectedValue(new Error('Não foi possível gravar agora. Tente de novo em instantes.'))
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('bem-vindo-licenca')
    await user.click(screen.getByRole('checkbox', { name: 'Li e aceito a licença de uso do IClass' }))
    await user.click(screen.getByRole('button', { name: 'Aceitar e continuar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gravar agora. Tente de novo em instantes.')
    expect(screen.getByTestId('bem-vindo-licenca')).toBeInTheDocument()
  })

  // Conferência J3 (D17 do P6): antes, /bem-vindo reabria no passo 1 depois de concluído
  // ou pulado, e o passo 2 criava outro curso e outra turma.
  it('assistente já concluído ou pulado: o endereço /bem-vindo leva ao painel sem criar nada', async () => {
    mocks.checklist = { ...mocks.checklist, assistentePendente: false, licencaPendente: false }
    renderPage()
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    expect(screen.queryByTestId('bem-vindo-passo')).toBeNull()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('o passo de alunos e professores não manda voltar pelo endereço /bem-vindo', async () => {
    sessionStorage.setItem('iclass-bem-vindo', JSON.stringify({ step: 2, feitos: [] }))
    renderPage()
    expect(await screen.findByTestId('bem-vindo-passo')).toHaveTextContent('Passo 3 de 4')
    expect(screen.getByRole('region', { name: 'Alunos e professores' })).not.toHaveTextContent('/bem-vindo')
  })

  it('no IClass que já estava em uso, o endereço /bem-vindo leva ao painel', async () => {
    mocks.checklist = { ...mocks.checklist, assistentePendente: false, origem: 'migrada' }
    renderPage()
    expect(await screen.findByText('Painel aberto')).toBeInTheDocument()
    expect(screen.queryByTestId('bem-vindo')).toBeNull()
    expect(mocks.post).not.toHaveBeenCalled()
  })
})
