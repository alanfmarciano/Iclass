import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 2, H2-A (DES-06): com as telas sob demanda, o React espera o arquivo do painel
// antes de desenhar a tela seguinte ao login. A sessão do instrutor era gravada no
// navegador só num efeito, depois desse desenho; nesse intervalo, um envio que lê a sessão
// guardada (backup, biblioteca, chamada) ou uma recarga saía sem sessão e levava 401.
const SESSION = { sessionToken: 'sessao-nova', instanceId: 'inst-1', email: 'professor@teste.local', role: 'professor', assignedClasses: ['1DES'] }
const apiMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({})),
  post: vi.fn(async () => ({})),
  setAuthProvider: vi.fn(),
  deniedHandler: null,
}))
vi.mock('../lib/api', () => ({
  api: apiMock,
  setAuthProvider: apiMock.setAuthProvider,
  setAdminAccessDeniedHandler: (fn) => { apiMock.deniedHandler = fn },
  setPasswordChangeRequiredHandler: (fn) => { apiMock.passwordChangeHandler = fn },
  // A guarda única (useUnsavedChangesGuard) só pergunta com sessão aberta.
  hasActiveSession: () => true,
}))

import { AuthProvider, useAuth } from './AuthProvider'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { UnsavedChangesDialog } from '../components/ui/UnsavedChangesDialog'

beforeEach(() => {
  apiMock.get.mockReset().mockImplementation(async (url) => (url === '/api/admin/whoami' ? SESSION : {}))
  apiMock.post.mockReset().mockImplementation(async (url) => (url === '/api/session/admin-login' ? SESSION : {}))
  apiMock.setAuthProvider.mockReset()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

async function mountAuth() {
  const ref = { current: null }
  function Probe() { ref.current = useAuth(); return null }
  render(<AuthProvider><Probe /></AuthProvider>)
  await act(async () => {})
  return ref
}

describe('[UC-DESEMPENHO-001] sessão do instrutor gravada no momento do login', () => {
  it('loginAdmin grava a sessão no navegador antes do próximo desenho da tela', async () => {
    let ctx = null
    function Probe() { ctx = useAuth(); return null }
    render(<AuthProvider><Probe /></AuthProvider>)
    await act(async () => {})

    // Sem act de propósito: o desenho seguinte ainda não aconteceu quando o login termina,
    // como no navegador enquanto o arquivo do painel chega.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await ctx.loginAdmin('professor@teste.local', 'teste')
    const stored = JSON.parse(localStorage.getItem('iclass-v3-auth') || '{}')
    expect(stored.role).toBe('admin')
    expect(stored.adminSession).toBe('sessao-nova')
    expect(stored.accountRole).toBe('professor')
    expect(stored.adminAuth).toBeUndefined()
    expect(JSON.stringify(stored)).not.toContain('teste"')
    await act(async () => {})
    consoleError.mockRestore()
    expect(ctx.auth.adminSession).toBe('sessao-nova')
  })
})

// Fase 2, H6b (SEG-03): a senha do instrutor vai uma vez, no corpo do POST de login. Nenhum
// pedido leva mais o cabeçalho com e-mail e senha, e a sessão guardada só tem o token.
describe('[UC-AUTH-001] login do instrutor pelo POST /api/session/admin-login', () => {
  it('manda e-mail e senha só no corpo do POST, sem sessão e sem consultar o whoami para entrar', async () => {
    const ctx = await mountAuth()
    await act(async () => { await ctx.current.loginAdmin('professor@teste.local', 'segredo-123') })
    expect(apiMock.post).toHaveBeenCalledWith('/api/session/admin-login', { email: 'professor@teste.local', password: 'segredo-123' }, { auth: false })
    expect(apiMock.get).not.toHaveBeenCalledWith('/api/admin/whoami')
    // O provedor de credenciais nunca devolve e-mail e senha para um cabeçalho.
    for (const [provider] of apiMock.setAuthProvider.mock.calls) {
      const value = typeof provider === 'function' ? provider() : provider
      expect(JSON.stringify(value || {})).not.toContain('segredo-123')
      expect(value?.adminAuth).toBeUndefined()
    }
    const stored = localStorage.getItem('iclass-v3-auth') || ''
    expect(stored).not.toContain('segredo-123')
    expect(JSON.parse(stored).adminSession).toBe('sessao-nova')
  })

  it('sessão guardada no formato antigo (só e-mail:senha, sem token) cai no login e some do navegador', async () => {
    localStorage.setItem('iclass-v3-auth', JSON.stringify({ role: 'admin', email: 'professor@teste.local', adminAuth: 'professor@teste.local:teste' }))
    const ctx = await mountAuth()
    expect(ctx.current.auth?.role).toBeUndefined()
    expect(localStorage.getItem('iclass-v3-auth')).toBeNull()
    expect(apiMock.get).not.toHaveBeenCalledWith('/api/admin/whoami')
  })
})

describe('[UC-REDE-001] painel do professor recusado neste aparelho', () => {
  it('403 com adminAccess encerra a sessão do instrutor e guarda o motivo do servidor para o login', async () => {
    const ctx = await mountAuth()
    await act(async () => { await ctx.current.loginAdmin('professor@teste.local', 'teste') })
    expect(ctx.current.auth?.adminSession).toBe('sessao-nova')
    const text = 'O painel do professor só abre no computador onde o IClass está ligado. O administrador pode liberar outros aparelhos em Sistema → Rede.'
    await act(async () => { apiMock.deniedHandler({ adminAccess: 'local-only', error: text }) })
    expect(ctx.current.auth?.role).toBeUndefined()
    expect(localStorage.getItem('iclass-v3-auth')).toBeNull()
    expect(sessionStorage.getItem('iclass-logout-reason')).toBe('admin-network')
    expect(sessionStorage.getItem('iclass-logout-message')).toBe(text)
  })

  it('a recusa não encerra a sessão do aluno (o painel do aluno nunca é bloqueado pela rede)', async () => {
    apiMock.post.mockImplementation(async (url) => (url === '/api/student/login' ? { sessionToken: 'tok-aluno', student: { email: 'aluno@teste.local', name: 'Aluno' }, instanceId: 'inst-1' } : {}))
    const ctx = await mountAuth()
    await act(async () => { await ctx.current.loginStudent('aluno@teste.local', 'teste') })
    const before = ctx.current.auth
    expect(before?.role).toBe('student')
    await act(async () => { apiMock.deniedHandler({ adminAccess: 'local-only', error: 'x' }) })
    expect(ctx.current.auth).toEqual(before)
    expect(sessionStorage.getItem('iclass-logout-reason')).toBeNull()
  })

  it('validação da sessão guardada com 403 de rede encerra com o motivo, não como "sessão expirada"', async () => {
    localStorage.setItem('iclass-v3-auth', JSON.stringify({ role: 'admin', email: 'professor@teste.local', adminSession: 'sessao-antiga', serverInstanceId: 'inst-1' }))
    apiMock.get.mockImplementation(async (url) => {
      if (url === '/api/admin/whoami') throw Object.assign(new Error('Só no computador do IClass.'), { status: 403, data: { adminAccess: 'local-only', error: 'Só no computador do IClass.' } })
      if (url === '/api/session/status') return { instanceId: 'inst-1' }
      return {}
    })
    const ctx = await mountAuth()
    await act(async () => {})
    expect(ctx.current.auth?.role).toBeUndefined()
    expect(sessionStorage.getItem('iclass-logout-reason')).toBe('admin-network')
    expect(sessionStorage.getItem('iclass-logout-message')).toBe('Só no computador do IClass.')
  })
})

// Fase 3, B4: o contexto expõe readOnly (conta só de consulta, como a Coordenação). Antes
// não havia o campo, e a guarda da tela Provas lia useAuth().readOnly, sempre indefinido.
describe('[UC-PAPEIS-004] conta só de consulta no contexto', () => {
  it('readOnly vem do whoami da Coordenação; o professor não é só de consulta', async () => {
    localStorage.setItem('iclass-v3-auth', JSON.stringify({ role: 'admin', email: 'coord@teste.local', adminSession: 'sessao-coord', serverInstanceId: 'inst-1' }))
    apiMock.get.mockImplementation(async (url) => {
      if (url === '/api/admin/whoami') return { email: 'coord@teste.local', role: 'coordenacao', readOnly: true, roleLabel: 'Coordenação', effectivePermissions: ['page.dashboard', 'page.results'] }
      if (url === '/api/session/status') return { instanceId: 'inst-1' }
      return {}
    })
    const ctx = await mountAuth()
    await act(async () => {})
    expect(ctx.current.auth?.role).toBe('admin')
    expect(ctx.current.readOnly).toBe(true)

    cleanup()
    localStorage.clear()
    const prof = await mountAuth()
    await act(async () => { await prof.current.loginAdmin('professor@teste.local', 'teste') })
    expect(prof.current.auth?.role).toBe('admin')
    expect(prof.current.readOnly).toBe(false)
  })
})

describe('[UC-CORRECAO-001] guarda de saída: troca de turma e Sair perguntam à tela com mudanças (A18)', () => {
  it('clearActiveWorkspace e logout esperam a tela confirmar; o fim da sessão pelo sistema e a limpeza automática não', async () => {
    const ref = await mountAuth()
    await act(async () => { await ref.current.loginAdmin('professor@teste.local', 'teste') })
    const workspace = { courseId: 'DES', courseName: 'Desenvolvimento', className: '1DES' }
    act(() => { ref.current.setActiveWorkspace(workspace) })
    expect(ref.current.auth.activeWorkspace).toMatchObject({ className: '1DES' })

    let pending = null
    let unregister = null
    act(() => { unregister = ref.current.setLeaveGuard((proceed) => { pending = proceed; return true }) })

    // "Trocar curso ou turma" (o botão passa o evento do clique): segura até a tela confirmar.
    let result
    act(() => { result = ref.current.clearActiveWorkspace({ type: 'click' }) })
    expect(result).toBe(false)
    expect(ref.current.auth.activeWorkspace).toMatchObject({ className: '1DES' })
    expect(typeof pending).toBe('function')
    act(() => { pending() })
    expect(ref.current.auth.activeWorkspace).toBe(null)
    expect(sessionStorage.getItem('iclass-workspace-switch')).toBe('1')

    // Limpeza automática (o curso sumiu): não pergunta.
    act(() => { ref.current.setActiveWorkspace(workspace) })
    pending = null
    act(() => { ref.current.clearActiveWorkspace(false, { force: true }) })
    expect(pending).toBe(null)
    expect(ref.current.auth.activeWorkspace).toBe(null)

    // "Sair" da pessoa: segura; confirmar encerra.
    act(() => { result = ref.current.logout({ type: 'click' }) })
    expect(result).toBe(false)
    expect(ref.current.auth.role).toBe('admin')
    act(() => { pending() })
    expect(ref.current.auth.role).toBeUndefined()

    // Fim da sessão pelo sistema (reason em texto) sai sem perguntar.
    await act(async () => { await ref.current.loginAdmin('professor@teste.local', 'teste') })
    pending = null
    act(() => { result = ref.current.logout('expired') })
    expect(result).toBe(true)
    expect(pending).toBe(null)
    expect(ref.current.auth.role).toBeUndefined()

    // Sem guarda registrada (a tela saiu): sai na hora.
    act(() => { unregister() })
    await act(async () => { await ref.current.loginAdmin('professor@teste.local', 'teste') })
    act(() => { ref.current.setActiveWorkspace(workspace) })
    act(() => { result = ref.current.clearActiveWorkspace() })
    expect(result).toBe(true)
    expect(ref.current.auth.activeWorkspace).toBe(null)
  })
})

// F0 da fase 4 (contrato M-GUARDA; contradição X2 do plano): a guarda única de texto não
// salvo (useUnsavedChangesGuard, AG4) convivia com a do A18 (setLeaveGuard), e o logout() e
// o clearActiveWorkspace() só consultavam a do A18. Com o editor no hook (A6), o "Sair" do
// topo do painel encerraria a sessão sem perguntar, e o useBlocker não segura a ida ao login
// sem sessão: o texto se perderia. Agora os dois consultam também a guarda única.
describe('[UC-CADERNO-003] guarda única de texto não salvo no Sair e no Trocar curso ou turma do topo', () => {
  function Tela({ when }) {
    const guard = useUnsavedChangesGuard({ when })
    return <UnsavedChangesDialog {...guard} title="Você tem alterações não salvas" />
  }

  async function mountWithScreen() {
    const ref = { current: null }
    function Probe() { ref.current = useAuth(); return null }
    render(<AuthProvider><Probe /><Tela when /></AuthProvider>)
    await act(async () => {})
    await act(async () => { await ref.current.loginAdmin('professor@teste.local', 'teste') })
    return ref
  }

  const dialogo = () => screen.findByRole('dialog', { name: 'Você tem alterações não salvas' })

  it('com texto pendente, Trocar curso ou turma e Sair perguntam antes; o fim da sessão pelo sistema não', async () => {
    const ref = await mountWithScreen()
    const workspace = { courseId: 'DES', courseName: 'Desenvolvimento', className: '1DES' }
    act(() => { ref.current.setActiveWorkspace(workspace) })

    // "Trocar curso ou turma": segura; "Continuar aqui" fica na turma.
    let result
    act(() => { result = ref.current.clearActiveWorkspace({ type: 'click' }) })
    expect(result).toBe(false)
    fireEvent.click(within(await dialogo()).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(ref.current.auth.activeWorkspace).toMatchObject({ className: '1DES' })
    // "Sair sem salvar" troca.
    act(() => { ref.current.clearActiveWorkspace({ type: 'click' }) })
    fireEvent.click(within(await dialogo()).getByRole('button', { name: 'Sair sem salvar' }))
    await waitFor(() => expect(ref.current.auth.activeWorkspace).toBe(null))
    expect(sessionStorage.getItem('iclass-workspace-switch')).toBe('1')

    // "Sair" do topo: segura com a sessão aberta; "Continuar aqui" fica; "Sair sem salvar" encerra.
    act(() => { result = ref.current.logout({ type: 'click' }) })
    expect(result).toBe(false)
    fireEvent.click(within(await dialogo()).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(ref.current.auth.role).toBe('admin')
    act(() => { ref.current.logout({ type: 'click' }) })
    fireEvent.click(within(await dialogo()).getByRole('button', { name: 'Sair sem salvar' }))
    await waitFor(() => expect(ref.current.auth.role).toBeUndefined())

    // Fim da sessão pelo sistema (reason em texto) e limpeza automática: sem perguntar.
    await act(async () => { await ref.current.loginAdmin('professor@teste.local', 'teste') })
    act(() => { ref.current.setActiveWorkspace(workspace) })
    act(() => { result = ref.current.clearActiveWorkspace(false, { force: true }) })
    expect(result).toBe(true)
    expect(ref.current.auth.activeWorkspace).toBe(null)
    act(() => { result = ref.current.logout('expired') })
    expect(result).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(ref.current.auth.role).toBeUndefined()
  })

  it('a guarda do A18 (Corrigir provas) continua primeiro: quando ela segura, a única não abre outro diálogo', async () => {
    const ref = await mountWithScreen()
    let pending = null
    act(() => { ref.current.setLeaveGuard((proceed) => { pending = proceed; return true }) })
    let result
    act(() => { result = ref.current.logout({ type: 'click' }) })
    expect(result).toBe(false)
    expect(typeof pending).toBe('function')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(ref.current.auth.role).toBe('admin')
    act(() => { pending() })
    expect(ref.current.auth.role).toBeUndefined()
  })
})
