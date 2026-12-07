import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SuporteCard, errorWithCode, MANUAL_COPY_TEXT, PACKAGE_PATH, SUMMARY_PATH, SUPPORT_GOES, SUPPORT_STAYS } from './SuporteCard'
import SistemaPage from '../SistemaPage'

// Cartão Suporte da tela Sistema (fase 4, D4 = G6-S4; OPS-11, OPS-22): o código da instalação,
// "Copiar resumo para o suporte" (o texto do /diagnostics/summary, visto antes de copiar) e
// "Baixar pacote de diagnóstico" (o ZIP do /diagnostics), só para o administrador pleno.
const SLOW = { timeout: 5000 }
const CASE_MS = 20000

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  downloadFile: vi.fn(),
  copyText: vi.fn(),
  announce: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  auth: null,
  apiData: {},
  aboutState: null,
}))

vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post }, downloadFile: mocks.downloadFile }))
vi.mock('../../../hooks/useApi', () => ({
  useApi: (path) => {
    if (path === '/api/admin/system/about' && mocks.aboutState) return { ...mocks.aboutState, refetch: vi.fn() }
    return { data: (path && mocks.apiData[path]) || null, loading: false, error: null, refetch: vi.fn() }
  },
}))
vi.mock('../../../lib/clipboard', () => ({ copyText: (...args) => mocks.copyText(...args) }))
// O anunciador de verdade (M-ANUNCIO), espiado para contar as chamadas.
vi.mock('../../../lib/announce', async (importOriginal) => {
  const real = await importOriginal()
  return { ...real, announce: (...args) => { mocks.announce(...args); return real.announce(...args) } }
})
vi.mock('../../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: '', courseName: '', className: '' }) }))
vi.mock('./serverRestart', () => ({ RESTART_WAIT_MS: 90000, readServerHealth: vi.fn(), waitForServerRestart: vi.fn() }))

const INSTALL_ID = '9f1c2d3e-0000-4000-8000-123456789abc'
const ABOUT = { success: true, versao: '3.1.0', instalacao: { id: INSTALL_ID, criadaEm: Date.parse('2026-11-18T13:00:00Z') } }
// O texto do servidor sai com CRLF (Bloco de Notas); a cópia leva o texto como veio.
const TEXTO = [
  'IClass: resumo para o suporte',
  'Gerado em 07/12/2026 10:31 (relógio deste computador)',
  '',
  'Instalação: 9F1C2D3E (pasta do código)',
  'Versão: 3.1.0, Node v20.19.0',
  'Servidor: funcionando, ligado há 2 h 3 min, porta 3000 (sem o supervisor).',
  'Última falha registrada: nenhuma.',
].join('\r\n') + '\r\n'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function httpError(message, status, data = null) {
  const error = new Error(message)
  error.status = status
  error.data = data
  return error
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth = { role: 'admin', accountRole: 'admin' }
  mocks.apiData = { '/api/admin/system/about': ABOUT }
  mocks.aboutState = null
  mocks.get.mockImplementation(async (path) => (path === SUMMARY_PATH ? { success: true, texto: TEXTO, resumo: {} } : null))
  mocks.copyText.mockResolvedValue('copied')
  mocks.downloadFile.mockResolvedValue('diagnostico-iclass-9F1C2D3E-20261207-1031.zip')
})
afterEach(cleanup)

describe('[UC-SUPORTE-103] cartão Suporte na tela Sistema', () => {
  it('só aparece para o administrador pleno, logo depois do cartão Saúde; professor com "Executar manutenção" não vê', () => {
    render(<SistemaPage />, { wrapper: MemoryRouter })
    const heading = screen.getByRole('heading', { level: 2, name: 'Suporte' })
    const headings = screen.getAllByRole('heading', { level: 2 }).map((item) => item.textContent.trim())
    const saude = headings.findIndex((text) => /Saúde/.test(text))
    expect(saude).toBeGreaterThanOrEqual(0)
    expect(headings[saude + 1]).toBe(heading.textContent.trim())
    cleanup()

    mocks.auth = { role: 'admin', accountRole: 'professor', effectivePermissions: ['page.dashboard', 'page.system', 'system.manage'] }
    render(<SistemaPage />, { wrapper: MemoryRouter })
    expect(screen.queryByRole('heading', { level: 2, name: 'Suporte' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copiar resumo para o suporte' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Baixar pacote de diagnóstico/ })).toBeNull()
    // A Manutenção continua para o professor com a permissão: só o Suporte some.
    expect(screen.getByRole('button', { name: 'Reiniciar servidor' })).toBeInTheDocument()
    cleanup()

    mocks.auth = { role: 'admin', accountRole: 'secretaria', effectivePermissions: ['page.dashboard', 'page.system'] }
    render(<SistemaPage />, { wrapper: MemoryRouter })
    expect(screen.queryByRole('heading', { level: 2, name: 'Suporte' })).toBeNull()
  })

  it('mostra o código da instalação (o mesmo do cartão Sobre) e o que vai e o que não vai', () => {
    render(<SuporteCard />)
    expect(screen.getByText('Código da instalação').nextSibling).toHaveTextContent('9F1C2D3E')
    expect(screen.getByText(SUPPORT_GOES)).toBeInTheDocument()
    expect(screen.getByText(SUPPORT_STAYS)).toBeInTheDocument()
    expect(SUPPORT_STAYS).toContain('[e-mail]')
    expect(SUPPORT_STAYS).toMatch(/senhas, notas, respostas de prova/)
    expect(screen.getByText(/Nada é enviado sozinho/)).toBeInTheDocument()
    // Nada é pedido ao servidor antes de a pessoa clicar.
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.downloadFile).not.toHaveBeenCalled()
    cleanup()

    mocks.apiData = { '/api/admin/system/about': { ...ABOUT, instalacao: {} } }
    render(<SuporteCard />)
    expect(screen.getByText('Código da instalação').nextSibling).toHaveTextContent('Ainda sem código (reinicie o IClass).')
    cleanup()

    mocks.aboutState = { data: null, loading: false, error: new Error('Sem conexão.') }
    render(<SuporteCard />)
    expect(screen.getByText('Código da instalação').nextSibling).toHaveTextContent('Não foi possível consultar agora.')
  })

  it('"Copiar resumo" mostra o texto do servidor num campo só de leitura e o Copiar leva o texto à área de transferência', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    mocks.get.mockImplementation(() => pending.promise)
    render(<SuporteCard />)
    const opener = screen.getByRole('button', { name: 'Copiar resumo para o suporte' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Resumo para o suporte' })
    expect(mocks.get).toHaveBeenCalledWith(SUMMARY_PATH, expect.objectContaining({ signal: expect.anything() }))
    expect(within(dialog).getByRole('status')).toHaveTextContent('Montando o resumo…')
    const copyButton = within(dialog).getByRole('button', { name: 'Copiar' })
    expect(copyButton).toBeDisabled()

    pending.resolve({ success: true, texto: TEXTO, resumo: {} })
    const area = await within(dialog).findByLabelText('Texto que vai ser copiado', {}, SLOW)
    expect(area.tagName).toBe('TEXTAREA')
    expect(area).toHaveAttribute('readonly')
    expect(area.value).toBe(TEXTO.replace(/\r\n/g, '\n'))
    expect(area).toHaveAccessibleDescription(SUPPORT_STAYS)
    expect(copyButton).toBeEnabled()

    await user.click(copyButton)
    expect(mocks.copyText).toHaveBeenCalledWith(TEXTO)
    expect(mocks.toast.success).toHaveBeenCalledWith('Resumo copiado')
    expect(within(dialog).queryByText(MANUAL_COPY_TEXT)).toBeNull()
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(within(dialog).queryByText('0')).toBeNull()

    // Fechar devolve o foco ao botão que abriu; abrir de novo busca a situação de agora.
    // O X do alto e o Fechar do rodapé têm o mesmo nome; este é o do rodapé.
    await user.click(within(dialog).getAllByRole('button', { name: 'Fechar' }).find((item) => item.textContent.trim() === 'Fechar'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
    mocks.get.mockResolvedValue({ success: true, texto: 'Outro texto\r\n', resumo: {} })
    await user.click(opener)
    await waitFor(() => expect(screen.getByLabelText('Texto que vai ser copiado').value.trim()).toBe('Outro texto'), SLOW)
    expect(mocks.get).toHaveBeenCalledTimes(2)
  }, CASE_MS)

  it('sem a área de transferência (http pelo IP da sala), o texto fica selecionado no campo para o Ctrl+C e a instrução é lida a cada clique', async () => {
    const user = userEvent.setup()
    mocks.copyText.mockResolvedValue('manual')
    render(<SuporteCard />)
    await user.click(screen.getByRole('button', { name: 'Copiar resumo para o suporte' }))
    const dialog = screen.getByRole('dialog', { name: 'Resumo para o suporte' })
    const area = await within(dialog).findByLabelText('Texto que vai ser copiado', {}, SLOW)
    expect(area).toHaveAccessibleDescription(SUPPORT_STAYS)
    await user.click(within(dialog).getByRole('button', { name: 'Copiar' }))
    expect(within(dialog).getByText(MANUAL_COPY_TEXT)).toBeInTheDocument()
    expect(area).toHaveFocus()
    expect(area.selectionStart).toBe(0)
    expect(area.selectionEnd).toBe(area.value.length)
    expect(mocks.toast.success).not.toHaveBeenCalled()
    // O campo que recebe o foco traz a instrução primeiro na descrição, e o anunciador único
    // (M-ANUNCIO) lê a frase; o aviso visível não é outra região viva dentro do diálogo.
    expect(area).toHaveAccessibleDescription(`${MANUAL_COPY_TEXT} ${SUPPORT_STAYS}`)
    expect(within(dialog).queryByRole('status')).toBeNull()
    expect(mocks.announce).toHaveBeenCalledTimes(1)
    expect(mocks.announce).toHaveBeenLastCalledWith(MANUAL_COPY_TEXT)
    await waitFor(() => expect(screen.getByTestId('anunciador-polite')).toHaveTextContent(MANUAL_COPY_TEXT), SLOW)
    // Clicar de novo em Copiar (o foco saiu do campo) seleciona o texto outra vez e anuncia de
    // novo a mesma frase (o texto na tela não muda).
    area.setSelectionRange(3, 3)
    await user.click(within(dialog).getByRole('button', { name: 'Copiar' }))
    await waitFor(() => expect(area).toHaveFocus(), SLOW)
    expect(area.selectionStart).toBe(0)
    expect(area.selectionEnd).toBe(area.value.length)
    expect(mocks.copyText).toHaveBeenCalledTimes(2)
    expect(mocks.announce).toHaveBeenCalledTimes(2)
    expect(mocks.announce).toHaveBeenLastCalledWith(MANUAL_COPY_TEXT)
    expect(within(dialog).getAllByText(MANUAL_COPY_TEXT)).toHaveLength(1)
    // Quando a cópia passa a dar certo, o aviso some e a descrição volta a ser só o que não vai.
    mocks.copyText.mockResolvedValue('copied')
    await user.click(within(dialog).getByRole('button', { name: 'Copiar' }))
    expect(within(dialog).queryByText(MANUAL_COPY_TEXT)).toBeNull()
    expect(area).toHaveAccessibleDescription(SUPPORT_STAYS)
    expect(mocks.announce).toHaveBeenCalledTimes(2)
  }, CASE_MS)

  it('erro do resumo aparece no diálogo com o código do pedido e "Tentar de novo" busca outra vez', async () => {
    const user = userEvent.setup()
    mocks.get.mockRejectedValueOnce(httpError('Não foi possível gravar agora. Tente de novo em instantes.', 503, { retryable: true, requestId: 'a1b2c3d4' }))
    render(<SuporteCard />)
    await user.click(screen.getByRole('button', { name: 'Copiar resumo para o suporte' }))
    const dialog = screen.getByRole('dialog', { name: 'Resumo para o suporte' })
    expect(await within(dialog).findByRole('alert', {}, SLOW)).toHaveTextContent('Não foi possível gravar agora. Tente de novo em instantes. Código do erro: a1b2c3d4.')
    expect(within(dialog).getByRole('button', { name: 'Copiar' })).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: 'Tentar de novo' }))
    expect(await within(dialog).findByLabelText('Texto que vai ser copiado', {}, SLOW)).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(mocks.get).toHaveBeenCalledTimes(2)
  }, CASE_MS)

  it('"Tentar de novo" pelo teclado: o foco fica no diálogo enquanto carrega e vai para o campo do texto (ou volta ao botão se falhar de novo)', async () => {
    const user = userEvent.setup()
    mocks.get.mockRejectedValueOnce(httpError('Ocorreu um erro interno no servidor. Código do erro: c0ffee12.', 500, { requestId: 'c0ffee12' }))
    render(<SuporteCard />)
    await user.click(screen.getByRole('button', { name: 'Copiar resumo para o suporte' }))
    const dialog = screen.getByRole('dialog', { name: 'Resumo para o suporte' })
    await within(dialog).findByRole('alert', {}, SLOW)

    // Falha outra vez: o foco passa pelo diálogo e volta ao "Tentar de novo".
    const again = deferred()
    mocks.get.mockImplementationOnce(() => again.promise)
    within(dialog).getByRole('button', { name: 'Tentar de novo' }).focus()
    await user.keyboard('{Enter}')
    expect(within(dialog).getByRole('status')).toHaveTextContent('Montando o resumo…')
    expect(within(dialog).queryByRole('button', { name: 'Tentar de novo' })).toBeNull()
    expect(dialog).toHaveFocus()
    again.reject(httpError('Ocorreu um erro interno no servidor. Código do erro: c0ffee13.', 500, { requestId: 'c0ffee13' }))
    expect(await within(dialog).findByRole('alert', {}, SLOW)).toHaveTextContent('Código do erro: c0ffee13.')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toHaveFocus(), SLOW)

    // Agora dá certo: o foco vai para o campo do texto, que o leitor de tela lê com a descrição.
    const ok = deferred()
    mocks.get.mockImplementationOnce(() => ok.promise)
    await user.keyboard('{Enter}')
    expect(dialog).toHaveFocus()
    expect(document.body).not.toHaveFocus()
    ok.resolve({ success: true, texto: TEXTO, resumo: {} })
    const area = await within(dialog).findByLabelText('Texto que vai ser copiado', {}, SLOW)
    await waitFor(() => expect(area).toHaveFocus(), SLOW)
    expect(mocks.get).toHaveBeenCalledTimes(3)

    // Se a pessoa já foi para outro botão do diálogo enquanto esperava, o foco não é puxado.
    cleanup()
    mocks.get.mockRejectedValueOnce(httpError('Falhou.', 500, { requestId: 'deadbeef' }))
    render(<SuporteCard />)
    await user.click(screen.getByRole('button', { name: 'Copiar resumo para o suporte' }))
    const dialog2 = screen.getByRole('dialog', { name: 'Resumo para o suporte' })
    await within(dialog2).findByRole('alert', {}, SLOW)
    const late = deferred()
    mocks.get.mockImplementationOnce(() => late.promise)
    await user.click(within(dialog2).getByRole('button', { name: 'Tentar de novo' }))
    const fechar = within(dialog2).getAllByRole('button', { name: 'Fechar' }).find((item) => item.textContent.trim() === 'Fechar')
    fechar.focus()
    late.resolve({ success: true, texto: TEXTO, resumo: {} })
    await within(dialog2).findByLabelText('Texto que vai ser copiado', {}, SLOW)
    expect(fechar).toHaveFocus()
  }, CASE_MS)

  it('"Baixar pacote" usa o download do cartão Backup, fica em espera enquanto o servidor monta o ZIP e avisa o nome do arquivo', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    mocks.downloadFile.mockImplementation(() => pending.promise)
    render(<SuporteCard />)
    // Pelo teclado: o botão em espera continua com o foco (aria-disabled, sem disabled, que
    // tiraria o foco para o <body> e o próximo Tab sairia do cartão).
    const button = screen.getByRole('button', { name: 'Baixar pacote de diagnóstico (ZIP)' })
    button.focus()
    await user.keyboard('{Enter}')
    expect(mocks.downloadFile).toHaveBeenCalledWith(PACKAGE_PATH, 'diagnostico-iclass.zip')
    const busy = screen.getByRole('button', { name: 'Gerando o pacote…' })
    expect(busy).toBe(button)
    expect(busy).not.toBeDisabled()
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy).toHaveFocus()
    // Outro Enter ou clique durante a espera não pede um segundo pacote.
    await user.keyboard('{Enter}')
    await user.click(busy)
    expect(mocks.downloadFile).toHaveBeenCalledTimes(1)
    pending.resolve('diagnostico-iclass-9F1C2D3E-20261207-1031.zip')
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Pacote de diagnóstico baixado (diagnostico-iclass-9F1C2D3E-20261207-1031.zip). Mande o arquivo ao suporte.'), SLOW)
    const done = screen.getByRole('button', { name: 'Baixar pacote de diagnóstico (ZIP)' })
    expect(done).toBe(button)
    expect(done).toBeEnabled()
    expect(done).not.toHaveAttribute('aria-disabled')
    expect(done).not.toHaveAttribute('aria-busy')
    expect(done).toHaveFocus()
    expect(mocks.downloadFile).toHaveBeenCalledTimes(1)
    expect(mocks.toast.success).toHaveBeenCalledTimes(1)
  }, CASE_MS)

  it('o erro do download mostra o código do pedido (sem repetir quando o texto já traz) e o limite de um por minuto', async () => {
    const user = userEvent.setup()
    render(<SuporteCard />)
    const button = () => screen.getByRole('button', { name: 'Baixar pacote de diagnóstico (ZIP)' })

    mocks.downloadFile.mockRejectedValueOnce(httpError('Não foi possível gravar agora. Tente de novo em instantes.', 503, { retryable: true, requestId: 'a1b2c3d4' }))
    await user.click(button())
    await waitFor(() => expect(mocks.toast.error).toHaveBeenLastCalledWith('Não foi possível gravar agora. Tente de novo em instantes. Código do erro: a1b2c3d4.'), SLOW)

    mocks.downloadFile.mockRejectedValueOnce(httpError('Ocorreu um erro interno no servidor. Código do erro: 0badc0de.', 500, { requestId: '0badc0de' }))
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'), SLOW)
    await user.click(button())
    await waitFor(() => expect(mocks.toast.error).toHaveBeenLastCalledWith('Ocorreu um erro interno no servidor. Código do erro: 0badc0de.'), SLOW)

    mocks.downloadFile.mockRejectedValueOnce(httpError('O pacote de diagnóstico acabou de ser gerado. Tente de novo em 42 segundos.', 429, { code: 'diagnostics_rate_limited', retryAfterSeconds: 42 }))
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-disabled'), SLOW)
    await user.click(button())
    await waitFor(() => expect(mocks.toast.error).toHaveBeenLastCalledWith('O pacote de diagnóstico acabou de ser gerado. Tente de novo em 42 segundos.'), SLOW)
    expect(mocks.toast.success).not.toHaveBeenCalled()
  }, CASE_MS)

  it('errorWithCode: código só quando o servidor mandou e o texto ainda não traz', () => {
    expect(errorWithCode(httpError('Falhou.', 503, { requestId: 'abcd1234' }))).toBe('Falhou. Código do erro: abcd1234.')
    expect(errorWithCode(httpError('Erro. Código do erro: abcd1234.', 500, { requestId: 'abcd1234' }))).toBe('Erro. Código do erro: abcd1234.')
    expect(errorWithCode(httpError('Sem conexão com o servidor do IClass.', 0, null))).toBe('Sem conexão com o servidor do IClass.')
    expect(errorWithCode(null, 'Reserva.')).toBe('Reserva.')
  })
})
