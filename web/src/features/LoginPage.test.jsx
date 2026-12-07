import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 2, H6b (SEG-03): a tela de login conta, na aba do instrutor, como o painel do
// professor é tratado neste aparelho (GET /api/connection).
const LOCAL_ONLY = 'O painel do professor só abre no computador onde o IClass está ligado. O administrador pode liberar outros aparelhos em Sistema → Rede.'

const mocks = vi.hoisted(() => ({
  connection: null,
  get: vi.fn(),
  post: vi.fn(),
  loginAdmin: vi.fn(),
  loginStudent: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock('../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../context/AuthProvider', () => ({
  useAuth: () => ({ loginAdmin: mocks.loginAdmin, loginAdminSetup: vi.fn(), loginLocalQuick: vi.fn(), loginStudent: mocks.loginStudent }),
}))
vi.mock('../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../context/BrandingProvider', () => ({ useBranding: () => ({ branding: {} }) }))
vi.mock('../components/ui/ThemeToggle', () => ({ ThemeToggle: () => null }))

import LoginPage from './LoginPage'

function renderLogin() {
  return render(<MemoryRouter><LoginPage /></MemoryRouter>)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.connection = { secure: false, thisComputer: true, adminAccess: 'ok', adminAccessMode: 'rede-sem-https', insecureAdmin: false }
  mocks.get.mockImplementation(async (path) => {
    if (path === '/api/connection') return mocks.connection
    if (path === '/api/test-mode') return { enabled: false }
    return []
  })
})

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

const connectionCalls = () => mocks.get.mock.calls.filter(([path]) => path === '/api/connection').length
const LOCAL_REFUSED = { secure: false, thisComputer: false, adminAccess: 'local-only', adminAccessMode: 'local', insecureAdmin: false }
const OPEN_INSECURE = { secure: false, thisComputer: false, adminAccess: 'ok', adminAccessMode: 'rede-sem-https', insecureAdmin: true }

describe('[UC-REDE-001] login do instrutor conforme o aparelho', () => {
  it('no computador do IClass não há aviso e o botão do instrutor fica liberado', async () => {
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/connection', { auth: false }))
    expect(screen.queryByTestId('admin-access-refused')).toBeNull()
    expect(screen.queryByTestId('insecure-connection-notice')).toBeNull()
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeEnabled()
  })

  it('"Só o computador do IClass" em outro aparelho: aviso com o texto fixo e o botão do instrutor desligado', async () => {
    mocks.connection = { secure: false, thisComputer: false, adminAccess: 'local-only', adminAccessMode: 'local', insecureAdmin: false }
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent(LOCAL_ONLY)
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeDisabled()
    // A aba do aluno segue igual: o aviso é só do painel do professor.
    await user.click(screen.getByRole('button', { name: 'Aluno' }))
    expect(screen.queryByTestId('admin-access-refused')).toBeNull()
    expect(screen.getByRole('button', { name: /Entrar como aluno/ })).toBeEnabled()
  })

  it('"Todos os aparelhos da rede" em outro aparelho por http: aviso fixo de conexão sem proteção, sem link de conexão segura', async () => {
    mocks.connection = { secure: false, thisComputer: false, adminAccess: 'ok', adminAccessMode: 'rede-sem-https', insecureAdmin: true }
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    const notice = await screen.findByTestId('insecure-connection-notice')
    expect(notice).toHaveTextContent('Conexão sem proteção')
    expect(notice).toHaveTextContent('a senha e os dados do painel passam pela rede da sala sem proteção')
    expect(notice.querySelector('a')).toBeNull()
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeEnabled()
  })

  it('recusa no próprio login (regra mudou com a tela aberta) mostra o motivo e desliga o botão', async () => {
    mocks.loginAdmin.mockRejectedValue(Object.assign(new Error(LOCAL_ONLY), { status: 403, data: { error: LOCAL_ONLY, adminAccess: 'local-only' } }))
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    await user.type(screen.getByLabelText('E-mail'), 'admin@teste.local')
    await user.type(screen.getByLabelText('Senha'), 'teste')
    await user.click(screen.getByRole('button', { name: /Entrar como instrutor/ }))
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent(LOCAL_ONLY)
    expect(mocks.toast.error).toHaveBeenCalledWith(LOCAL_ONLY)
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeDisabled()
  })

  it('sessão encerrada pela recusa da rede volta na aba do instrutor com o motivo do servidor', async () => {
    sessionStorage.setItem('iclass-logout-reason', 'admin-network')
    sessionStorage.setItem('iclass-logout-message', LOCAL_ONLY)
    mocks.connection = { secure: false, thisComputer: false, adminAccess: 'local-only', adminAccessMode: 'local', insecureAdmin: false }
    renderLogin()
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent(LOCAL_ONLY)
    expect(mocks.toast.error).toHaveBeenCalledWith(LOCAL_ONLY)
    expect(mocks.toast.info).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('iclass-logout-reason')).toBeNull()
    expect(sessionStorage.getItem('iclass-logout-message')).toBeNull()
  })

  it('administrador libera o aparelho com a tela aberta: "Verificar de novo" tira o aviso e liga o botão, sem recarregar', async () => {
    mocks.connection = LOCAL_REFUSED
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent(LOCAL_ONLY)
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeDisabled()
    // No computador do IClass, o administrador volta para "Todos os aparelhos da rede".
    mocks.connection = OPEN_INSECURE
    await user.click(screen.getByRole('button', { name: 'Verificar de novo' }))
    await waitFor(() => expect(screen.queryByTestId('admin-access-refused')).toBeNull())
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeEnabled()
    expect(screen.getByTestId('insecure-connection-notice')).toHaveTextContent('Conexão sem proteção')
  })

  it('a regra é lida de novo quando a tela volta a ficar visível ou ganha o foco', async () => {
    mocks.connection = LOCAL_REFUSED
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(await screen.findByTestId('admin-access-refused')).toBeInTheDocument()
    const before = connectionCalls()
    mocks.connection = OPEN_INSECURE
    // O tablet acorda (a aba volta) mais de 1 s depois da última consulta.
    const later = Date.now() + 5000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(screen.queryByTestId('admin-access-refused')).toBeNull())
    expect(connectionCalls()).toBe(before + 1)
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeEnabled()
    // Foco junto com a volta da aba não gera uma segunda consulta.
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(connectionCalls()).toBe(before + 1)
    Date.now.mockReturnValue(later + 5000)
    mocks.connection = LOCAL_REFUSED
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent(LOCAL_ONLY)
  })

  it('acesso rápido de demonstração: Administrador e Professor desligados quando o painel é recusado; Aluno segue', async () => {
    mocks.connection = LOCAL_REFUSED
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/connection') return mocks.connection
      if (path === '/api/test-mode') return { enabled: true }
      return []
    })
    renderLogin()
    expect(await screen.findByTestId('quick-admin-refused')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Administrador' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Professor' })).toBeDisabled()
    // A aba Aluno e o acesso rápido do aluno.
    for (const button of screen.getAllByRole('button', { name: 'Aluno' })) expect(button).toBeEnabled()
  })

  it('acesso rápido de demonstração no computador do IClass: os três botões ligados', async () => {
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/connection') return mocks.connection
      if (path === '/api/test-mode') return { enabled: true }
      return []
    })
    renderLogin()
    expect(await screen.findByRole('button', { name: 'Administrador' })).toBeEnabled()
    await waitFor(() => expect(connectionCalls()).toBeGreaterThan(0))
    expect(screen.getByRole('button', { name: 'Professor' })).toBeEnabled()
    expect(screen.queryByTestId('quick-admin-refused')).toBeNull()
  })

  // J4: o clique no acesso rápido pede ao seed só o que falta; antes, cada clique (em outro
  // aparelho) desfazia a segunda chamada em andamento e as correções da demonstração.
  it('[UC-PROVA-005] o acesso rápido chama o seed com completar (só o que falta)', async () => {
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/connection') return mocks.connection
      if (path === '/api/test-mode') return { enabled: true }
      return []
    })
    mocks.post.mockImplementation(async (path) => (path === '/api/test/seed' ? {
      admin: { email: 'admin@teste.local', password: 'teste' },
      professor: { email: 'professor@teste.local', password: 'teste' },
      student: { email: 'aluno@teste.local', password: 'teste' },
    } : {}))
    mocks.loginAdmin.mockResolvedValue({})
    const user = userEvent.setup()
    renderLogin()
    await user.click(await screen.findByRole('button', { name: 'Professor' }))
    await waitFor(() => expect(mocks.loginAdmin).toHaveBeenCalledWith('professor@teste.local', 'teste'))
    expect(mocks.post).toHaveBeenCalledWith('/api/test/seed', { completar: true }, { auth: false })
  })
})

// Fase 2, H5a (UXA-13): o cadastro diz como é uma senha aceita, sem caixa rolável no
// celular, e o pedido de nova senha explica o próximo passo.
describe('[UC-SENHA-001] cadastro e pedido de nova senha', () => {
  it('o formulário não tem altura máxima nem rolagem própria, e o cadastro mostra a dica da senha', async () => {
    const user = userEvent.setup()
    const { container } = renderLogin()
    const form = container.querySelector('form')
    expect(form.className).not.toMatch(/max-h-/)
    expect(form.className).not.toMatch(/overflow-auto/)
    await user.click(screen.getByRole('button', { name: 'Cadastro' }))
    expect(screen.getByText('Use pelo menos 8 caracteres. Evite senhas óbvias, como 12345678 ou o seu nome.')).toBeInTheDocument()
    expect(screen.getByLabelText('Senha')).toHaveAttribute('autocomplete', 'new-password')
  })

  it('pedido de nova senha: mostra o que fazer e volta para o login', async () => {
    mocks.post.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Senha' }))
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.click(screen.getByRole('button', { name: /Solicitar nova senha/ }))
    expect(await screen.findByTestId('recover-sent')).toHaveTextContent('Pedido enviado. Avise o professor: ele vai gerar uma senha temporária para você. No próximo acesso, entre com ela e escolha uma senha nova.')
    expect(mocks.post).toHaveBeenCalledWith('/api/student/recover', { email: 'ana@escola.local' }, { auth: false })
    await user.click(screen.getByRole('button', { name: /Voltar para o login/ }))
    expect(screen.getByRole('button', { name: /Entrar como aluno/ })).toBeInTheDocument()
    expect(screen.queryByTestId('recover-sent')).toBeNull()
  })
})

// Fase 2, H5b (SEG-06): a conta com muitas senhas erradas espera antes de tentar de novo
// (429 { loginDelayed, retryAfterSeconds }). O aviso fica na tela, e não só no toast.
describe('[UC-AUTH-002] login com atraso por senha errada', () => {
  const DELAYED = 'Muitas tentativas com senha errada para esta conta. Tente de novo em 30 segundos ou peça ao professor para liberar o seu login.'
  const delayedError = () => Object.assign(new Error(DELAYED), { status: 429, data: { error: DELAYED, loginDelayed: true, retryAfterSeconds: 30 } })

  it('aluno: mostra a espera na tela e some na tentativa seguinte', async () => {
    mocks.loginStudent.mockRejectedValueOnce(delayedError()).mockRejectedValueOnce(Object.assign(new Error('E-mail ou senha incorretos'), { status: 401, data: {} }))
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
    expect(await screen.findByTestId('login-delayed')).toHaveTextContent(DELAYED)
    // Um aviso só: o toast repetido cobria o botão "Entrar" no celular (H5b, ajuste 2).
    expect(mocks.toast.error).not.toHaveBeenCalled()
    // A aba do instrutor não herda o aviso do aluno.
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(screen.queryByTestId('login-delayed')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Aluno' }))
    await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
    await waitFor(() => expect(mocks.loginStudent).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('login-delayed')).toBeNull())
  })

  it('outro erro (401) não mostra o aviso de espera', async () => {
    mocks.loginStudent.mockRejectedValueOnce(Object.assign(new Error('E-mail ou senha incorretos'), { status: 401, data: {} }))
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
    // Fase 4, B9: o erro fica no formulário (antes ia para o toast).
    expect(await screen.findByTestId('login-error')).toHaveTextContent('E-mail ou senha incorretos')
    expect(screen.queryByTestId('login-delayed')).toBeNull()
  })

  it('instrutor: o aviso de espera também aparece uma vez só, sem toast', async () => {
    mocks.loginAdmin.mockRejectedValueOnce(delayedError())
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    await user.type(screen.getByLabelText('E-mail'), 'coordenacao@teste.local')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(screen.getByRole('button', { name: /Entrar como instrutor/ }))
    expect(await screen.findByTestId('login-delayed')).toHaveTextContent(DELAYED)
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })
})

// Fase 2, H5b ajuste 2 (contrato 401 { sessionRevoked, reason }): a sessão encerrada por
// uma ação no servidor mostra o motivo dele, e não o "Sua sessão expirou" genérico.
describe('[UC-AUTH-003] motivo da sessão encerrada no login', () => {
  const RESET = 'A senha desta conta foi redefinida pelo professor. Entre de novo com a senha nova.'

  it('senha redefinida pelo professor: mostra o texto do servidor', async () => {
    sessionStorage.setItem('iclass-logout-reason', 'password_reset')
    sessionStorage.setItem('iclass-logout-message', RESET)
    renderLogin()
    await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledWith(RESET))
    expect(mocks.toast.info).not.toHaveBeenCalledWith('Sua sessão expirou. Faça login novamente.')
    expect(sessionStorage.getItem('iclass-logout-reason')).toBeNull()
  })

  it('Sair em outra aba: nenhum aviso', async () => {
    sessionStorage.setItem('iclass-logout-reason', 'logout')
    renderLogin()
    await waitFor(() => expect(sessionStorage.getItem('iclass-logout-reason')).toBeNull())
    expect(mocks.toast.info).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })
})

// Fase 2, H6c (SEG-03, OPS-08): conexão segura no login.
const HTTPS_REQUIRED = 'O painel do professor em outro aparelho só abre pela conexão segura (https). Abra o endereço seguro. Se o navegador avisar que a conexão não é particular, instale antes o certificado do IClass neste aparelho: o passo a passo está na página /certificado.'

describe('[UC-REDE-005] login com a conexão segura', () => {
  it('"Só com conexão segura" em outro aparelho por http: botão para o endereço seguro e link para o guia', async () => {
    mocks.connection = { secure: false, thisComputer: false, adminAccess: 'https-required', adminAccessMode: 'rede', adminAccessError: HTTPS_REQUIRED, insecureAdmin: false, tlsAvailable: true, httpsUrl: 'https://192.168.0.10:3000' }
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    const refused = await screen.findByTestId('admin-access-refused')
    expect(refused).toHaveTextContent('Abra o endereço seguro')
    expect(screen.getByTestId('open-secure-address')).toHaveAttribute('href', 'https://192.168.0.10:3000/login?mode=admin')
    expect(screen.getByTestId('certificate-guide-link')).toHaveAttribute('href', '/certificado')
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeDisabled()
  })

  it('sem a conexão segura funcionando (httpsUrl null): texto de indisponível e nenhum botão para o https', async () => {
    mocks.connection = { secure: false, thisComputer: false, adminAccess: 'https-required', adminAccessMode: 'rede', insecureAdmin: false, tlsAvailable: false, httpsUrl: null }
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(await screen.findByTestId('admin-access-refused')).toHaveTextContent('ela não está funcionando neste IClass agora')
    expect(screen.queryByTestId('open-secure-address')).toBeNull()
  })

  it('"Todos os aparelhos da rede" com a conexão segura funcionando: o aviso traz "Usar conexão segura"', async () => {
    mocks.connection = { ...OPEN_INSECURE, tlsAvailable: true, httpsUrl: 'https://192.168.0.10:3000' }
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    const notice = await screen.findByTestId('insecure-connection-notice')
    expect(notice.querySelector('a')).toHaveAttribute('href', '/certificado')
    expect(notice).toHaveTextContent('Usar conexão segura')
  })

  it('aluno com a tela aberta por http depois de o https dos alunos ser ligado: vai para o login no endereço seguro', async () => {
    mocks.loginStudent.mockRejectedValue(Object.assign(new Error('Abra o endereço seguro para entrar.'), { status: 403, data: { error: 'Abra o endereço seguro para entrar.', adminAccess: 'https-required', httpsUrl: 'https://192.168.0.10:3000' } }))
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign, search: '' } })
    try {
      const user = userEvent.setup()
      renderLogin()
      await user.type(screen.getByLabelText('E-mail ou matrícula'), 'aluno@teste.local')
      await user.type(screen.getByLabelText('Senha'), 'teste')
      await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://192.168.0.10:3000/login'))
      expect(mocks.toast.error).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('httpsUrl que não é https não vira redirecionamento', async () => {
    mocks.loginStudent.mockRejectedValue(Object.assign(new Error('Abra o endereço seguro para entrar.'), { status: 403, data: { adminAccess: 'https-required', httpsUrl: 'javascript:alert(1)' } }))
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign, search: '' } })
    try {
      const user = userEvent.setup()
      renderLogin()
      await user.type(screen.getByLabelText('E-mail ou matrícula'), 'aluno@teste.local')
      await user.type(screen.getByLabelText('Senha'), 'teste')
      await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
      // Fase 4, B9: o erro fica no formulário (antes ia para o toast).
      expect(await screen.findByTestId('login-error')).toHaveTextContent('Abra o endereço seguro para entrar.')
      expect(mocks.toast.error).not.toHaveBeenCalled()
      expect(assign).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })
})

// Fase 2, H8a-2 (SEG-08, SEG-09): o login mostra os links dos Termos e da Política, e o
// cadastro pede a data de nascimento, o responsável do menor e manda o id dos documentos.
describe('[UC-LGPD-006] cadastro com data de nascimento, responsável e aceite do documento', () => {
  const LEGAL = {
    terms: { documentId: 'termos_v2', version: 2 },
    privacy: { documentId: 'privacidade_v1', version: 1 },
  }
  function mockRegisterApis() {
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/connection') return mocks.connection
      if (path === '/api/test-mode') return { enabled: false }
      if (path === '/api/classes') return [{ courseId: 'c1', courseName: 'Informática', name: 'Turma A' }]
      if (path.startsWith('/api/legal/documents')) return LEGAL
      return []
    })
  }
  async function fillRegister(user, birthDate) {
    await user.click(screen.getByRole('button', { name: 'Cadastro' }))
    await user.type(screen.getByLabelText('Nome completo'), 'Ana Souza')
    await user.type(screen.getByLabelText('E-mail'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'Ponte-Velha-48')
    await user.selectOptions(await screen.findByLabelText('Curso'), 'c1')
    await user.selectOptions(screen.getByLabelText('Turma'), 'Turma A')
    fireEvent.change(screen.getByLabelText('Data de nascimento'), { target: { value: birthDate } })
  }

  it('o rodapé do login tem os links dos Termos e da Política, em outra aba', () => {
    renderLogin()
    const links = within(screen.getByTestId('login-legal-links')).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/termos', '/privacidade'])
    for (const link of links) expect(link).toHaveAttribute('target', '_blank')
  })

  it('adulto: manda a data e o id dos documentos lidos; os links do aceite levam a escola do curso', async () => {
    mockRegisterApis()
    mocks.post.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    const { container } = renderLogin()
    await fillRegister(user, '2000-03-15')
    expect(screen.getByText('Responsável (opcional)')).toBeInTheDocument()
    const acceptLabel = screen.getByText(/Li e aceito os/)
    expect(within(acceptLabel).getByRole('link', { name: 'Termos de Uso' })).toHaveAttribute('href', '/termos?courseId=c1')
    await user.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/legal/documents?courseId=c1', { auth: false }))
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(mocks.post).toHaveBeenCalled())
    const [path, body] = mocks.post.mock.calls[0]
    expect(path).toBe('/api/student/register')
    expect(body).toMatchObject({ birthDate: '2000-03-15', acceptedTerms: true, termsDocumentId: 'termos_v2', privacyDocumentId: 'privacidade_v1', courseId: 'c1' })
    expect(body.guardian).toBeUndefined()
  })

  it('sem a data de nascimento, o cadastro não é enviado', async () => {
    mockRegisterApis()
    const user = userEvent.setup()
    const { container } = renderLogin()
    await fillRegister(user, '')
    await user.click(screen.getByRole('checkbox'))
    fireEvent.submit(container.querySelector('form'))
    // Fase 4, B9: o aviso fica no campo, com o foco nele (antes só um toast).
    const field = screen.getByLabelText('Data de nascimento')
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription('Informe a data de nascimento.')
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('menor de 18 anos: a seção do responsável abre, é obrigatória e vai no cadastro', async () => {
    mockRegisterApis()
    mocks.post.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    const { container } = renderLogin()
    const year = new Date().getFullYear() - 15
    await fillRegister(user, `${year}-01-10`)
    expect(screen.getByText('Responsável (obrigatório para menores de 18 anos)')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox'))
    fireEvent.submit(container.querySelector('form'))
    // Fase 4, B9: o aviso fica no nome do responsável, com o foco nele (antes só um toast).
    const guardianName = screen.getByLabelText('Nome do responsável')
    await waitFor(() => expect(guardianName).toHaveFocus())
    expect(guardianName).toHaveAttribute('aria-invalid', 'true')
    expect(guardianName).toHaveAccessibleDescription('Para menores de 18 anos, informe o nome e um telefone ou e-mail do responsável.')
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
    await user.type(guardianName, 'Maria Souza')
    expect(guardianName).not.toHaveAttribute('aria-invalid', 'true')
    // Só o nome: o aviso passa para o telefone, que falta.
    fireEvent.submit(container.querySelector('form'))
    const guardianPhone = screen.getByLabelText('Telefone do responsável')
    await waitFor(() => expect(guardianPhone).toHaveFocus())
    expect(guardianPhone).toHaveAttribute('aria-invalid', 'true')
    expect(mocks.post).not.toHaveBeenCalled()
    await user.type(guardianPhone, '11 98888-7777')
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(mocks.post).toHaveBeenCalled())
    expect(mocks.post.mock.calls[0][1].guardian).toMatchObject({ name: 'Maria Souza', phone: '11 98888-7777' })
  })

  it('documento trocado com a tela aberta (409): desmarca o aceite e busca a versão nova', async () => {
    mockRegisterApis()
    mocks.post.mockRejectedValue(Object.assign(new Error('Os documentos foram atualizados. Leia a nova versão e marque o aceite de novo.'), {
      status: 409, data: { code: 'documents_changed', error: 'Os documentos foram atualizados. Leia a nova versão e marque o aceite de novo.' },
    }))
    const user = userEvent.setup()
    const { container } = renderLogin()
    await fillRegister(user, '2000-03-15')
    await user.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/legal/documents?courseId=c1', { auth: false }))
    const before = mocks.get.mock.calls.filter(([path]) => path.startsWith('/api/legal/documents')).length
    fireEvent.submit(container.querySelector('form'))
    // Fase 4, B9: o aviso fica na caixa do aceite, com o foco nela (antes só um toast).
    const accept = screen.getByRole('checkbox')
    await waitFor(() => expect(accept).toHaveFocus())
    expect(accept).toHaveAttribute('aria-invalid', 'true')
    expect(accept).toHaveAccessibleDescription('Os documentos foram atualizados. Leia a nova versão e marque o aceite de novo.')
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    await waitFor(() => expect(mocks.get.mock.calls.filter(([path]) => path.startsWith('/api/legal/documents')).length).toBe(before + 1))
    expect(mocks.loginStudent).not.toHaveBeenCalled()
  })
})

// P4-S3 (fase 3): o aluno entra pelo e-mail ou pela matrícula. O campo do aluno é de texto
// (aceita "2024 001"), o do instrutor e o do cadastro continuam de e-mail.
describe('[UC-IDENT-002] login do aluno pela matrícula', () => {
  it('o campo do aluno aceita a matrícula e manda o texto como está; o do instrutor segue de e-mail', async () => {
    mocks.loginStudent.mockResolvedValue({})
    const user = userEvent.setup()
    renderLogin()
    const field = screen.getByLabelText('E-mail ou matrícula')
    expect(field).toHaveAttribute('type', 'text')
    expect(field).toHaveAttribute('autocomplete', 'username')
    await user.type(field, '2024 001')
    await user.type(screen.getByLabelText('Senha'), 'Quadro-Verde-2024')
    await user.click(screen.getByRole('button', { name: /Entrar como aluno/ }))
    await waitFor(() => expect(mocks.loginStudent).toHaveBeenCalledWith('2024 001', 'Quadro-Verde-2024'))
    await user.click(screen.getByRole('button', { name: 'Cadastro' }))
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('type', 'email')
    expect(screen.queryByLabelText('E-mail ou matrícula')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('type', 'email')
  })

  it('pedido de nova senha pela matrícula', async () => {
    mocks.post.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Senha' }))
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'R7')
    await user.click(screen.getByRole('button', { name: /Solicitar nova senha/ }))
    await screen.findByTestId('recover-sent')
    expect(mocks.post).toHaveBeenCalledWith('/api/student/recover', { email: 'R7' }, { auth: false })
  })
})

describe('[UC-PRIMEIROUSO-002] instalação nova: a tela de entrada leva ao primeiro acesso', () => {
  function renderWithRoutes() {
    return render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/primeiro-acesso" element={<p>Página do primeiro acesso</p>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('com o primeiro acesso pendente neste computador, vai para /primeiro-acesso', async () => {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (path, options) => (path === '/api/setup/state' ? { primeiroAcesso: true, esteComputador: true } : base(path, options)))
    renderWithRoutes()
    expect(await screen.findByText('Página do primeiro acesso')).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith('/api/setup/state', { auth: false, background: true })
  })

  it('com o IClass já configurado, fica na tela de entrada', async () => {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (path, options) => (path === '/api/setup/state' ? { primeiroAcesso: false, esteComputador: true } : base(path, options)))
    renderWithRoutes()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/setup/state', { auth: false, background: true }))
    expect(screen.queryByText('Página do primeiro acesso')).toBeNull()
    expect(screen.getByRole('button', { name: /Entrar como aluno/ })).toBeInTheDocument()
  })
})

// Fase 4, B8 (G2-S6b; ACS-11 e ACS-14, contrato C-PRIMITIVOS): a tela de entrada tem um h1 só,
// o título do formulário, que aparece em toda largura (antes o h1 era a frase do lado
// esquerdo, que some no celular, e o título do formulário era h2); os modos do topo
// (Aluno/Instrutor e Entrar/Cadastro/Senha) são grupos com nome pelo SegmentedControl, com
// aria-pressed no escolhido (antes eram botões sem estado).
describe('[UC-PRIMITIVO-011] Entrar: um h1 e modos com estado', () => {
  const group = (name) => screen.getByRole('group', { name })
  const pressed = (container) => within(container).getAllByRole('button').filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.textContent)

  afterEach(() => { window.history.replaceState(null, '', '/') })

  it('o título do formulário é o único h1; a frase de abertura não é título', () => {
    renderLogin()
    const titles = screen.getAllByRole('heading', { level: 1 })
    expect(titles.map((title) => title.textContent)).toEqual(['Acesse sua conta'])
    expect(screen.queryByRole('heading', { level: 2, name: 'Acesse sua conta' })).toBeNull()
    expect(screen.queryByRole('heading', { name: /Conhecimento em movimento/ })).toBeNull()
    expect(screen.getByText(/Conhecimento em movimento/).tagName).toBe('P')
  })

  it('perfil e acesso do aluno são grupos com nome e só a opção escolhida tem aria-pressed', async () => {
    const user = userEvent.setup()
    renderLogin()
    const profile = group('Perfil')
    expect(within(profile).getByRole('button', { name: 'Aluno' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(profile).getByRole('button', { name: 'Instrutor' })).toHaveAttribute('aria-pressed', 'false')
    expect(pressed(profile)).toEqual(['Aluno'])
    const actions = group('Acesso do aluno')
    expect(within(actions).getAllByRole('button').map((button) => button.textContent)).toEqual(['Entrar', 'Cadastro', 'Senha'])
    expect(pressed(actions)).toEqual(['Entrar'])
    // "Senha" sozinho não diz o que faz: a descrição explica (title, lida pelo leitor de tela).
    expect(within(actions).getByRole('button', { name: 'Senha' })).toHaveAccessibleDescription('Esqueci a senha: pedir uma nova ao professor')
    // Nenhum botão do grupo envia o formulário.
    for (const button of within(actions).getAllByRole('button')) expect(button).toHaveAttribute('type', 'button')

    await user.click(within(actions).getByRole('button', { name: 'Cadastro' }))
    expect(pressed(group('Acesso do aluno'))).toEqual(['Cadastro'])
    expect(screen.getByLabelText('Nome completo')).toBeInTheDocument()

    await user.click(within(profile).getByRole('button', { name: 'Instrutor' }))
    expect(pressed(group('Perfil'))).toEqual(['Instrutor'])
    expect(screen.queryByRole('group', { name: 'Acesso do aluno' })).toBeNull()
    expect(screen.getByRole('button', { name: /Entrar como instrutor/ })).toBeInTheDocument()
    await waitFor(() => expect(connectionCalls()).toBeGreaterThan(0))

    // De volta ao aluno, o formulário recomeça no "Entrar" (como antes).
    await user.click(within(group('Perfil')).getByRole('button', { name: 'Aluno' }))
    expect(pressed(group('Perfil'))).toEqual(['Aluno'])
    expect(pressed(group('Acesso do aluno'))).toEqual(['Entrar'])
    expect(screen.getByRole('button', { name: /Entrar como aluno/ })).toBeInTheDocument()
  })

  it('só pelo teclado: Tab chega aos modos e Enter ou Espaço trocam, sem enviar o formulário', async () => {
    const user = userEvent.setup()
    renderLogin()
    const profileButton = (name) => within(group('Perfil')).getByRole('button', { name })
    profileButton('Aluno').focus()
    await user.tab()
    expect(profileButton('Instrutor')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(profileButton('Instrutor')).toHaveAttribute('aria-pressed', 'true')
    await user.tab({ shift: true })
    expect(profileButton('Aluno')).toHaveFocus()
    await user.keyboard(' ')
    expect(profileButton('Aluno')).toHaveAttribute('aria-pressed', 'true')
    // Depois do perfil, o Tab segue pelo grupo do aluno: Entrar, Cadastro, Senha.
    await user.tab()
    await user.tab()
    const actionButton = (name) => within(group('Acesso do aluno')).getByRole('button', { name })
    expect(actionButton('Entrar')).toHaveFocus()
    await user.tab()
    await user.tab()
    expect(actionButton('Senha')).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(actionButton('Senha')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Solicitar nova senha/ })).toBeInTheDocument()
    expect(mocks.loginStudent).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  // O SegmentedControl não repete a opção já escolhida: antes, clicar de novo em "Senha" depois
  // do "Pedido enviado" voltava ao pedido. Agora o aviso tem "Fazer outro pedido" (um clique,
  // com o texto digitado, para corrigir um e-mail errado) e o foco não se perde quando o aviso some.
  it('depois do "Pedido enviado": "Fazer outro pedido" volta ao pedido com o texto e o foco no campo', async () => {
    mocks.post.mockResolvedValue({ success: true })
    const user = userEvent.setup()
    renderLogin()
    await user.click(within(group('Acesso do aluno')).getByRole('button', { name: 'Senha' }))
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escla.local')
    await user.click(screen.getByRole('button', { name: /Solicitar nova senha/ }))
    const sent = await screen.findByTestId('recover-sent')
    // "Senha" continua escolhido no aviso.
    expect(pressed(group('Acesso do aluno'))).toEqual(['Senha'])
    expect(within(sent).getAllByRole('button').map((button) => button.textContent)).toEqual(['Voltar para o login', 'Fazer outro pedido'])

    await user.click(within(sent).getByRole('button', { name: 'Fazer outro pedido' }))
    expect(screen.queryByTestId('recover-sent')).toBeNull()
    expect(pressed(group('Acesso do aluno'))).toEqual(['Senha'])
    const field = screen.getByLabelText('E-mail ou matrícula')
    expect(field).toHaveValue('ana@escla.local')
    await waitFor(() => expect(field).toHaveFocus())
    await user.clear(field)
    await user.type(field, 'ana@escola.local')
    await user.click(screen.getByRole('button', { name: /Solicitar nova senha/ }))
    await screen.findByTestId('recover-sent')
    expect(mocks.post).toHaveBeenCalledTimes(2)
    expect(mocks.post).toHaveBeenLastCalledWith('/api/student/recover', { email: 'ana@escola.local' }, { auth: false })

    // "Voltar para o login" também leva o foco ao campo (o botão some com o aviso).
    await user.click(screen.getByRole('button', { name: 'Voltar para o login' }))
    expect(pressed(group('Acesso do aluno'))).toEqual(['Entrar'])
    await waitFor(() => expect(screen.getByLabelText('E-mail ou matrícula')).toHaveFocus())
    expect(screen.getByRole('button', { name: /Entrar como aluno/ })).toBeInTheDocument()
  })

  it('aberta com ?mode=admin, a tela já mostra Instrutor escolhido', () => {
    window.history.replaceState(null, '', '/login?mode=admin')
    renderLogin()
    expect(pressed(group('Perfil'))).toEqual(['Instrutor'])
    expect(screen.queryByRole('group', { name: 'Acesso do aluno' })).toBeNull()
  })
})

// Fase 4, B9 (G4-S5; ACS-13, contratos C6 e C7 do G4): o erro do Entrar fica no formulário.
// Antes, o login errado só mostrava um toast que sumia, os campos ficavam sem aria-invalid e
// o foco caía no <body> (o botão se desligava durante o envio). O cadastro e o login não
// tinham o autocomplete dos dados do próprio usuário.
describe('[UC-FORM-004] Entrar: erro no formulário, foco de volta no campo e autocomplete', () => {
  const WRONG = 'E-mail ou senha incorretos'
  const wrongPassword = () => Object.assign(new Error(WRONG), { status: 401, data: { error: WRONG } })
  const field400 = (field, error) => Object.assign(new Error(error), { status: 400, data: { success: false, error, field } })
  const loginButton = () => screen.getByRole('button', { name: /Entrar como aluno/ })

  function mockRegisterApis() {
    mocks.get.mockImplementation(async (path) => {
      if (path === '/api/connection') return mocks.connection
      if (path === '/api/test-mode') return { enabled: false }
      if (path === '/api/classes') return [{ courseId: 'c1', courseName: 'Informática', name: 'Turma A' }]
      if (path.startsWith('/api/legal/documents')) return { terms: { documentId: 'termos_v2' }, privacy: { documentId: 'privacidade_v1' } }
      return []
    })
  }
  async function fillRegister(user) {
    await user.click(screen.getByRole('button', { name: 'Cadastro' }))
    await user.type(screen.getByLabelText('Nome completo'), 'Ana Souza')
    await user.type(screen.getByLabelText('E-mail'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'Ponte-Velha-48')
    await user.selectOptions(await screen.findByLabelText('Curso'), 'c1')
    await user.selectOptions(screen.getByLabelText('Turma'), 'Turma A')
    fireEvent.change(screen.getByLabelText('Data de nascimento'), { target: { value: '2000-03-15' } })
    await user.click(screen.getByRole('checkbox'))
  }

  it('senha errada: alerta no formulário, e-mail e senha marcados e ligados a ele, foco na senha, sem toast', async () => {
    mocks.loginStudent.mockRejectedValueOnce(wrongPassword())
    const user = userEvent.setup()
    renderLogin()
    const emailField = screen.getByLabelText('E-mail ou matrícula')
    const passwordField = screen.getByLabelText('Senha')
    await user.type(emailField, 'ana@escola.local')
    await user.type(passwordField, 'errada-123')
    await user.click(loginButton())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(WRONG)
    expect(alert).toHaveAttribute('id', 'login-erro')
    // O alerta fica dentro do formulário (não some como o toast).
    expect(alert.closest('form')).not.toBeNull()
    for (const field of [emailField, passwordField]) {
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAttribute('aria-describedby', 'login-erro')
      expect(field).toHaveAccessibleDescription(WRONG)
    }
    await waitFor(() => expect(passwordField).toHaveFocus())
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('com o e-mail vazio, o foco vai para o e-mail', async () => {
    mocks.loginStudent.mockRejectedValueOnce(wrongPassword())
    const user = userEvent.setup()
    renderLogin()
    // Só espaços: o required do navegador deixa passar, o servidor recusa.
    await user.type(screen.getByLabelText('E-mail ou matrícula'), '   ')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(loginButton())
    await screen.findByTestId('login-error')
    await waitFor(() => expect(screen.getByLabelText('E-mail ou matrícula')).toHaveFocus())
  })

  it('instrutor com senha errada: o mesmo alerta e foco; autocomplete username e current-password', async () => {
    mocks.loginAdmin.mockRejectedValueOnce(wrongPassword())
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    const emailField = screen.getByLabelText('E-mail')
    const passwordField = screen.getByLabelText('Senha')
    expect(emailField).toHaveAttribute('autocomplete', 'username')
    expect(passwordField).toHaveAttribute('autocomplete', 'current-password')
    await user.type(emailField, 'professor@teste.local')
    await user.type(passwordField, 'errada-123')
    await user.click(screen.getByRole('button', { name: /Entrar como instrutor/ }))
    expect(await screen.findByTestId('login-error')).toHaveTextContent(WRONG)
    expect(emailField).toHaveAttribute('aria-invalid', 'true')
    expect(passwordField).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(passwordField).toHaveFocus())
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('enquanto entra, o botão diz que espera e fica com o foco; o envio repetido não chama o login de novo', async () => {
    let reject
    mocks.loginStudent.mockImplementation(() => new Promise((_, fail) => { reject = fail }))
    const user = userEvent.setup()
    const { container } = renderLogin()
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(loginButton())
    const button = loginButton()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).not.toHaveAttribute('disabled')
    expect(button).toHaveFocus()
    // Enter na senha, clique de novo e o formulário enviado por outro caminho: um login só.
    await user.type(screen.getByLabelText('Senha'), '{Enter}')
    await user.click(button)
    fireEvent.submit(container.querySelector('form'))
    expect(mocks.loginStudent).toHaveBeenCalledTimes(1)
    await act(async () => { reject(wrongPassword()) })
    expect(await screen.findByTestId('login-error')).toHaveTextContent(WRONG)
    expect(loginButton()).not.toHaveAttribute('aria-busy')
    await waitFor(() => expect(screen.getByLabelText('Senha')).toHaveFocus())
  })

  it('cada tentativa errada mostra o alerta de novo (para o leitor de tela ler outra vez); trocar de perfil limpa', async () => {
    mocks.loginStudent.mockRejectedValue(wrongPassword())
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'errada-123')
    await user.click(loginButton())
    const first = await screen.findByTestId('login-error')
    await user.click(loginButton())
    await waitFor(() => expect(mocks.loginStudent).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId('login-error')).not.toBe(first))
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Instrutor' }))
    expect(screen.queryByTestId('login-error')).toBeNull()
    expect(screen.getByLabelText('E-mail')).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Senha')).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('erro que não é da senha (conta bloqueada, sem rede): alerta no formulário sem marcar os campos', async () => {
    const BLOCKED = 'Esta conta está bloqueada ou inativa. Procure o instrutor.'
    mocks.loginStudent.mockRejectedValueOnce(Object.assign(new Error(BLOCKED), { status: 403, data: { error: BLOCKED } }))
    const user = userEvent.setup()
    renderLogin()
    await user.type(screen.getByLabelText('E-mail ou matrícula'), 'ana@escola.local')
    await user.type(screen.getByLabelText('Senha'), 'certa-123')
    await user.click(loginButton())
    expect(await screen.findByTestId('login-error')).toHaveTextContent(BLOCKED)
    expect(screen.getByLabelText('Senha')).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('E-mail ou matrícula')).not.toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(screen.getByLabelText('Senha')).toHaveFocus())
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('cadastro: autocomplete dos dados do próprio aluno; nome social e responsável sem autocomplete', async () => {
    mockRegisterApis()
    const user = userEvent.setup()
    renderLogin()
    await user.click(screen.getByRole('button', { name: 'Cadastro' }))
    expect(screen.getByLabelText('Nome completo')).toHaveAttribute('autocomplete', 'name')
    expect(screen.getByLabelText('Nome social (opcional)')).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('autocomplete', 'email')
    expect(screen.getByLabelText('Senha')).toHaveAttribute('autocomplete', 'new-password')
    const phone = screen.getByLabelText('Telefone (opcional)')
    expect(phone).toHaveAttribute('autocomplete', 'tel')
    expect(phone).toHaveAttribute('type', 'tel')
    expect(screen.getByLabelText('Data de nascimento')).toHaveAttribute('autocomplete', 'bday')
    await user.click(screen.getByRole('button', { name: /Responsável \(opcional\)/ }))
    for (const label of ['Nome do responsável', 'Telefone do responsável', 'E-mail do responsável', 'Parentesco']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', 'off')
    }
    // O pedido de nova senha usa o mesmo campo do login.
    await user.click(screen.getByRole('button', { name: 'Senha' }))
    expect(screen.getByLabelText('E-mail ou matrícula')).toHaveAttribute('autocomplete', 'username')
  })

  it('cadastro com erro de um campo no servidor (400 { error, field }): aviso e foco no campo, que sai ao editar', async () => {
    mockRegisterApis()
    mocks.post.mockRejectedValueOnce(field400('email', 'E-mail já cadastrado para outro aluno.'))
    const user = userEvent.setup()
    renderLogin()
    await fillRegister(user)
    await user.click(screen.getByRole('button', { name: /Criar conta/ }))
    const emailField = screen.getByLabelText('E-mail')
    await waitFor(() => expect(emailField).toHaveFocus())
    expect(emailField).toHaveAttribute('aria-invalid', 'true')
    expect(emailField).toHaveAccessibleDescription('E-mail já cadastrado para outro aluno.')
    expect(screen.getByRole('alert')).toHaveTextContent('E-mail já cadastrado para outro aluno.')
    // Erro de campo não vira alerta geral nem toast.
    expect(screen.queryByTestId('login-error')).toBeNull()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.loginStudent).not.toHaveBeenCalled()
    await user.type(emailField, 'x')
    expect(emailField).not.toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('cadastro: a regra da senha aparece na senha, e o erro do responsável abre a seção dele', async () => {
    mockRegisterApis()
    mocks.post
      .mockRejectedValueOnce(field400('password', 'A senha precisa ter pelo menos 8 caracteres.'))
      .mockRejectedValueOnce(field400('guardian.phone', 'Telefone do responsável em formato inválido.'))
    const user = userEvent.setup()
    renderLogin()
    await fillRegister(user)
    await user.click(screen.getByRole('button', { name: /Criar conta/ }))
    const passwordField = screen.getByLabelText('Senha')
    await waitFor(() => expect(passwordField).toHaveFocus())
    expect(passwordField).toHaveAccessibleDescription('A senha precisa ter pelo menos 8 caracteres.')

    expect(screen.queryByLabelText('Telefone do responsável')).toBeNull()
    await user.click(screen.getByRole('button', { name: /Criar conta/ }))
    const guardianPhone = await screen.findByLabelText('Telefone do responsável')
    await waitFor(() => expect(guardianPhone).toHaveFocus())
    expect(guardianPhone).toHaveAttribute('aria-invalid', 'true')
    expect(guardianPhone).toHaveAccessibleDescription('Telefone do responsável em formato inválido.')
    // O envio seguinte limpou o erro da senha.
    expect(passwordField).not.toHaveAttribute('aria-invalid', 'true')
  })

  it('cadastro: turma recusada marca a lista da turma; campo que a tela não tem e falta de rede viram alerta geral', async () => {
    mockRegisterApis()
    mocks.post
      .mockRejectedValueOnce(field400('studentClass', 'A turma selecionada não existe ou não está liberada para cadastro.'))
      .mockRejectedValueOnce(field400('matricula', 'Matrícula/código interno já cadastrado para outro aluno.'))
      .mockRejectedValueOnce(Object.assign(new Error('Sem conexão com o servidor.'), { status: 0, data: null, network: true }))
    const user = userEvent.setup()
    renderLogin()
    await fillRegister(user)
    const submit = screen.getByRole('button', { name: /Criar conta/ })
    await user.click(submit)
    const classField = screen.getByLabelText('Turma')
    await waitFor(() => expect(classField).toHaveFocus())
    expect(classField).toHaveAttribute('aria-invalid', 'true')
    expect(classField).toHaveAccessibleDescription('A turma selecionada não existe ou não está liberada para cadastro.')

    await user.click(submit)
    expect(await screen.findByTestId('login-error')).toHaveTextContent('Matrícula/código interno já cadastrado para outro aluno.')
    expect(classField).not.toHaveAttribute('aria-invalid', 'true')

    await user.click(submit)
    await waitFor(() => expect(screen.getByTestId('login-error')).toHaveTextContent('Sem conexão com o servidor.'))
    // Erro geral do cadastro: o foco fica no botão, que não se desliga mais.
    expect(screen.getByRole('button', { name: /Criar conta/ })).toHaveFocus()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })
})
