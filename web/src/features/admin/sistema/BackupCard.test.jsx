import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupCard, DESTINATION_DATA_WARNING, DOWNLOAD_PASSWORD_REASON, RESTORE_FILE_MAX_BYTES, backupBand, serverBackupMessage } from './BackupCard'
import { ActionQueue } from '../dashboard/ActionQueue'

const HOUR = 3600000
const NOW = Date.parse('2026-11-11T12:00:00Z')

const mocks = vi.hoisted(() => ({
  data: {},
  refetch: vi.fn(),
  post: vi.fn(),
  downloadFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  announce: vi.fn(),
}))

vi.mock('../../../hooks/useApi', () => ({
  useApi: (path) => ({ data: (path && mocks.data[path]) || null, loading: false, error: null, refetch: mocks.refetch }),
}))
vi.mock('../../../lib/api', () => ({ api: { post: mocks.post }, downloadFile: mocks.downloadFile }))
vi.mock('../../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../../lib/announce', async (importOriginal) => ({ ...(await importOriginal()), announce: mocks.announce }))

function status(extra = {}) {
  return {
    success: true,
    configurado: true,
    destino: 'E:\\Backups',
    pasta: 'E:\\Backups\\IClass-SALA1',
    guardarExterno: 14,
    local: { ultimoSucesso: new Date(Date.now() - 2 * HOUR).toISOString(), arquivo: 'automatico_dados_x.zip', bytes: 5 * 1024 * 1024, origem: 'automatico' },
    externo: { ultimoSucesso: new Date(Date.now() - 2 * HOUR).toISOString(), arquivo: 'automatico_completo_x.zip', bytes: 80 * 1024 * 1024, acessivel: true, mesmoDisco: false },
    ultimaFalha: null,
    adiadoPorProva: null,
    emAndamento: null,
    proximoAutomatico: new Date(Date.now() + 18 * HOUR).toISOString(),
    ...extra,
  }
}

const LIST = {
  success: true,
  destino: 'E:\\Backups',
  pasta: 'E:\\Backups\\IClass-SALA1',
  externoAcessivel: true,
  itens: [
    { local: 'externo', nome: 'automatico_completo_2026-11-11T08-00-00-000Z.zip', origem: 'automatico', variante: 'completo', formato: 'zip-2', bytes: 80 * 1024 * 1024, criadoEm: '2026-11-11T08:00:00.000Z' },
    { local: 'servidor', nome: 'automatico_dados_2026-11-11T08-00-00-000Z.zip', origem: 'automatico', variante: 'dados', formato: 'zip-2', bytes: 5 * 1024 * 1024, criadoEm: '2026-11-11T08:00:00.000Z' },
  ],
}

function setData({ statusData = status(), list = LIST, config = { success: true, destino: 'E:\\Backups', guardarExterno: 14, limites: { guardarExterno: { min: 1, max: 90 } }, sugestao: '' } } = {}) {
  mocks.data = {
    '/api/admin/backup/status': statusData,
    '/api/admin/backup/list': list,
    '/api/admin/backup/config': config,
    '/api/admin/backup/history': { entries: [] },
  }
}

describe('backupBand: a faixa do cartão Backup', () => {
  it('[UC-BACKUP-004] falha é vermelha com o motivo; atraso é vermelho; só neste computador é amarela; em dia é verde', () => {
    const failed = backupBand(status({ ultimaFalha: { em: '2026-11-11T08:00:00Z', alvo: 'externo', etapa: 'externo', mensagem: 'O destino externo não está acessível.' } }), { now: NOW })
    expect(failed.tone).toBe('danger')
    expect(failed.title).toMatch(/cópia no destino externo falhou/)
    expect(failed.text).toBe('O destino externo não está acessível.')

    const late = backupBand(status({ local: { ultimoSucesso: new Date(NOW - 3 * 24 * HOUR).toISOString() } }), { now: NOW })
    expect(late.tone).toBe('danger')
    expect(late.title).toBe('Último backup há 3 dias')
    expect(backupBand(status({ local: { ultimoSucesso: null } }), { now: NOW }).title).toBe('Nenhum backup feito ainda')
    // Adiado por prova: não acusa atraso.
    expect(backupBand(status({ local: { ultimoSucesso: new Date(NOW - 30 * HOUR).toISOString() }, adiadoPorProva: { desde: 'x', aplicacoes: 1 } }), { now: NOW }).tone).not.toBe('danger')

    const local = backupBand(status({ configurado: false, externo: null, local: { ultimoSucesso: new Date(NOW - HOUR).toISOString() } }), { now: NOW })
    expect(local).toMatchObject({ tone: 'warning', title: 'Backup só neste computador' })
    expect(backupBand(status({ configurado: false, externo: null, local: { ultimoSucesso: new Date(NOW - HOUR).toISOString() } }), { now: NOW, isAdmin: false }).text).toMatch(/Peça ao administrador/)
    expect(backupBand(status({ externo: { acessivel: false } , local: { ultimoSucesso: new Date(NOW - HOUR).toISOString() } }), { now: NOW }).title).toBe('Destino externo desconectado')
    expect(backupBand(status({ local: { ultimoSucesso: new Date(NOW - HOUR).toISOString() }, externo: { acessivel: true, ultimoSucesso: new Date(NOW - HOUR).toISOString() } }), { now: NOW }).tone).toBe('success')
  })

  it('[UC-BACKUP-004] destino no mesmo disco do IClass é amarelo, não "Backup em dia" (desenho H4, Tela Sistema)', () => {
    const recent = new Date(NOW - HOUR).toISOString()
    const sameDisk = status({ local: { ultimoSucesso: recent }, externo: { acessivel: true, mesmoDisco: true, ultimoSucesso: recent } })
    const band = backupBand(sameDisk, { now: NOW })
    expect(band).toMatchObject({ tone: 'warning', title: 'Destino externo no mesmo disco do IClass' })
    expect(band.text).toMatch(/pendrive, HD externo ou pasta de rede/)
    expect(backupBand(sameDisk, { now: NOW, isAdmin: false }).text).toMatch(/Peça ao administrador/)
    // Falha e atraso continuam na frente do aviso de mesmo disco.
    expect(backupBand({ ...sameDisk, ultimaFalha: { em: recent, alvo: 'local', mensagem: 'x' } }, { now: NOW }).tone).toBe('danger')
  })
})

describe('BackupCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setData()
  })
  afterEach(cleanup)

  it('[UC-BACKUP-004] mostra a situação, faz o backup agora e avisa quando só a cópia externa falhou', async () => {
    setData({ statusData: status({ ultimaFalha: { em: '2026-11-11T08:00:00Z', alvo: 'local', etapa: 'local', mensagem: 'O disco ficou sem espaço durante a gravação do backup.' } }) })
    mocks.post.mockResolvedValue({ success: true, fileName: 'manual_dados_x.zip', externo: null, externoErro: 'O destino externo não está acessível (pendrive ou HD desconectado, ou pasta removida): E:\\Backups.' })
    const user = userEvent.setup()
    render(<BackupCard isAdmin />)
    const band = screen.getByRole('alert', { name: 'Situação do backup' })
    expect(band).toHaveTextContent('O backup falhou')
    expect(band).toHaveTextContent('O disco ficou sem espaço')
    expect(screen.getAllByText('Neste computador')[0]).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Fazer backup agora' }))
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/backup/server', {}, { timeoutMs: 0 })
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalledWith(expect.stringMatching(/a cópia externa falhou: O destino externo não está acessível/)))
  })

  it('[UC-BACKUP-004] destino externo: testa e salva; a recusa aparece no campo; o aviso de dados pessoais fica à vista', async () => {
    setData({ config: { success: true, destino: '', guardarExterno: 14, limites: { guardarExterno: { min: 1, max: 90 } }, sugestao: 'F:\\IClass-Backup' } })
    const user = userEvent.setup()
    render(<BackupCard isAdmin />)
    const section = screen.getByRole('region', { name: 'Destino externo' })
    expect(section).toHaveTextContent(DESTINATION_DATA_WARNING)
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Escolha uma pasta fora da pasta do IClass (pendrive, HD externo ou pasta de rede).'), { status: 400, data: { field: 'destino' } }))
    await user.type(within(section).getByLabelText('Pasta do destino'), 'C:\\IClass\\data')
    await user.click(within(section).getByRole('button', { name: 'Testar e salvar' }))
    expect(await within(section).findByRole('alert')).toHaveTextContent('fora da pasta do IClass')

    mocks.post.mockResolvedValueOnce({ success: true, destino: 'E:\\Backups', pasta: 'E:\\Backups\\IClass-SALA1', guardarExterno: 14, livreBytes: 30 * 1024 * 1024 * 1024, mesmoDisco: true })
    await user.clear(within(section).getByLabelText('Pasta do destino'))
    await user.type(within(section).getByLabelText('Pasta do destino'), 'E:\\Backups')
    await user.click(within(section).getByRole('button', { name: 'Testar e salvar' }))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/backup/config', { destino: 'E:\\Backups', guardarExterno: 14 }, { timeoutMs: 0 })
    const result = await within(section).findByRole('status')
    expect(result).toHaveTextContent('Gravação testada em E:\\Backups\\IClass-SALA1')
    expect(result).toHaveTextContent('30 GB livres')
    expect(result).toHaveTextContent('mesmo disco do IClass')
  })

  it('[UC-BACKUP-006] baixar da lista pede a senha de novo com o motivo em uma linha; senha errada fica no diálogo', async () => {
    const user = userEvent.setup()
    render(<BackupCard isAdmin />)
    const list = screen.getByRole('list', { name: 'Lista de backups' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getByText('Destino externo')).toBeVisible()
    await user.click(within(list).getByRole('button', { name: `Baixar ${LIST.itens[1].nome}` }))
    const dialog = await screen.findByRole('dialog', { name: 'Confirme a senha para baixar' })
    expect(dialog).toHaveTextContent(DOWNLOAD_PASSWORD_REASON)
    expect(mocks.downloadFile).not.toHaveBeenCalled()

    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Senha incorreta.'), { status: 400, data: { field: 'password' } }))
    await user.type(within(dialog).getByLabelText('Senha do administrador'), 'errada{Enter}')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Senha incorreta.')
    expect(mocks.downloadFile).not.toHaveBeenCalled()

    mocks.post.mockResolvedValueOnce({ success: true, ticket: 'bilhete-1' })
    await user.clear(within(dialog).getByLabelText('Senha do administrador'))
    await user.type(within(dialog).getByLabelText('Senha do administrador'), 'certa')
    await user.click(within(dialog).getByRole('button', { name: 'Baixar' }))
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/backup/download-ticket', { tipo: 'arquivo', local: 'servidor', nome: LIST.itens[1].nome, password: 'certa' }, { timeoutMs: 0 })
    await waitFor(() => expect(mocks.downloadFile).toHaveBeenCalledWith(`/api/admin/backup/file?local=servidor&nome=${encodeURIComponent(LIST.itens[1].nome)}&ticket=bilhete-1`, LIST.itens[1].nome))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Confirme a senha para baixar' })).not.toBeInTheDocument())
  })

  it('[UC-BACKUP-006] backups da atualização e de antes de mesclar cadastros aparecem com nome em português, não com o código', () => {
    setData({ list: { ...LIST, itens: [
      { local: 'servidor', nome: 'pre-atualizacao_dados_2026-11-30T08-00-00-000Z.zip', origem: 'pre-atualizacao', variante: 'dados', formato: 'zip-2', bytes: 1024, criadoEm: '2026-11-30T08:00:00.000Z' },
      { local: 'servidor', nome: 'antes-mesclagem_dados_2026-11-30T09-00-00-000Z.zip', origem: 'antes-mesclagem', variante: 'dados', formato: 'zip-2', bytes: 1024, criadoEm: '2026-11-30T09:00:00.000Z' },
    ] } })
    render(<BackupCard isAdmin />)
    const list = screen.getByRole('list', { name: 'Lista de backups' })
    const [first, second] = within(list).getAllByRole('listitem')
    expect(first).toHaveTextContent('· Antes da atualização · só os dados')
    expect(second).toHaveTextContent('· Antes de mesclar cadastros · só os dados')
    expect(list).not.toHaveTextContent(/· pre-atualizacao|· antes-mesclagem/)
  })

  it('[UC-BACKUP-006] restaurar da lista abre a prévia do backup escolhido', async () => {
    mocks.post.mockResolvedValue({ success: true, token: 't', formato: 'zip-2', variante: 'completo', geradoEm: '2026-11-11T08:00:00Z', contagens: [{ colecao: 'auditLogs', rotulo: 'Auditoria', backup: 10, atual: 12, nota: 'mantida e somada à do backup' }], arquivos: { inclui: ['data/uploads'], quantidade: 3, bytes: 1024 }, ficaraoVazias: [], provasEmAndamento: [], avisos: [], contas: { noBackup: 1, foraDaqui: 0 }, integridade: { verificada: true, texto: 'ok' } })
    const user = userEvent.setup()
    render(<BackupCard isAdmin />)
    await user.click(screen.getByRole('button', { name: `Restaurar ${LIST.itens[0].nome}` }))
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/backup/restore/preview', { local: 'externo', nome: LIST.itens[0].nome }, { timeoutMs: 0 })
    const dialog = await screen.findByRole('dialog', { name: 'Conferir antes de restaurar' })
    // A auditoria de hoje não sai na restauração: a linha diz isso (decisões §12).
    expect(within(dialog).getByRole('table', { name: 'No backup e hoje' })).toHaveTextContent('Auditoriamantida e somada à do backup')
  })

  it('[UC-BACKUP-004] a linha do destino externo mostra ao administrador onde fica a cópia; ao professor, não', () => {
    render(<BackupCard isAdmin />)
    const lines = screen.getByText('No destino externo').closest('div')
    expect(lines).toHaveTextContent('Em E:\\Backups\\IClass-SALA1')
    cleanup()
    // O status do professor vem sem o caminho (destino e pasta vazios).
    setData({ statusData: status({ destino: '', pasta: '' }) })
    render(<BackupCard isAdmin={false} />)
    expect(screen.getByText('No destino externo').closest('div')).not.toHaveTextContent('IClass-SALA1')
  })

  it('[UC-BACKUP-001] professor vê a situação e faz o backup, sem baixar, restaurar nem mexer no destino', () => {
    render(<BackupCard isAdmin={false} />)
    expect(screen.getByRole('button', { name: 'Fazer backup agora' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Baixar completo (ZIP)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Destino externo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Lista de backups' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Arquivo de backup')).not.toBeInTheDocument()
  })
})

describe('ActionQueue: itens do backup', () => {
  afterEach(cleanup)
  it('[UC-BACKUP-004] falha e atraso não têm "adiar 24h"; "sem destino" tem', () => {
    const items = [
      { id: 'backup_falhou', tipo: 'backup_falhou', titulo: 'O backup falhou', detalhe: 'x', count: 1, tone: 'danger', href: '/sistema', adiavel: false },
      { id: 'backup_sem_destino', tipo: 'backup_sem_destino', titulo: 'Backup só neste computador', detalhe: 'y', count: 2, tone: 'warning', href: '/sistema' },
    ]
    render(<ActionQueue items={items} onOpen={() => {}} onSnooze={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Adiar "O backup falhou" por 24 horas' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Adiar "Backup só neste computador" por 24 horas' })).toBeInTheDocument()
  })
  it('[UC-ARMAZENAMENTO-002] "Fazer backup agora" avisa quando a cópia dos trabalhos dos alunos falhou e conta os copiados', () => {
    expect(serverBackupMessage({ fileName: 'a.zip', externo: { fileName: 'b.zip' }, espelho: { ok: false, erro: 'Espaço insuficiente no destino externo para a cópia dos trabalhos dos alunos.' } }))
      .toEqual({ tone: 'warning', text: 'Backup feito neste computador e no destino externo, mas a cópia dos trabalhos dos alunos falhou: Espaço insuficiente no destino externo para a cópia dos trabalhos dos alunos.' })
    expect(serverBackupMessage({ fileName: 'a.zip', externo: { fileName: 'b.zip' }, espelho: { ok: true, copiados: 12 } }))
      .toEqual({ tone: 'success', text: 'Backup feito neste computador e no destino externo (b.zip). 12 arquivos novos de trabalhos copiados para lá.' })
    expect(serverBackupMessage({ fileName: 'a.zip', externo: { fileName: 'b.zip' }, espelho: { ok: true, copiados: 0 } }).text).toBe('Backup feito neste computador e no destino externo (b.zip).')
    // C11, ajuste 2: o arquivo daqui diferente do registro não vai para o destino e o aviso diz.
    expect(serverBackupMessage({ fileName: 'a.zip', externo: { fileName: 'b.zip' }, espelho: { ok: true, copiados: 0, diferentes: 1 } }))
      .toEqual({ tone: 'warning', text: 'Backup feito neste computador e no destino externo (b.zip). 1 arquivo de trabalho deste computador não confere com o registro da entrega e ficou de fora da cópia; veja o cartão Armazenamento.' })
    expect(serverBackupMessage({ fileName: 'a.zip', externoErro: 'O destino externo não está acessível.' }).tone).toBe('warning')
  })
})

// Fase 4, A10 (UXI-14, contrato C5 do G4): o arquivo para restaurar era escolhido no input
// type=file cru ("Choose File / No file chosen"), sem arrastar, e o tipo e o tamanho só eram
// conferidos depois de enviar o arquivo inteiro.
describe('[UC-MATERIAL-202] BackupCard: arquivo para restaurar pelo FileDrop', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setData()
  })
  afterEach(cleanup)

  function fileOf(name, { size = 10, type = '' } = {}) {
    const file = new File(['{}'], name, { type })
    Object.defineProperty(file, 'size', { value: size })
    return file
  }
  const dropOn = (zone, file) => fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file], items: [] } })

  it('botão de verdade, tipo e tamanho conferidos antes de enviar; o escolhido vai na prévia e dá para tirá-lo', async () => {
    mocks.post.mockRejectedValue(Object.assign(new Error('A assinatura do arquivo não corresponde ao formato informado.'), { status: 400 }))
    const user = userEvent.setup()
    const { container } = render(<BackupCard isAdmin />)
    const zone = screen.getByRole('group', { name: 'Arquivo de backup' })
    expect(zone).toHaveAccessibleDescription('Arquivo .zip ou .json de um backup do IClass, até 8 GB.')
    const choose = within(zone).getByRole('button', { name: 'Escolher arquivo' })
    expect(choose).toBeEnabled()
    const inputs = container.querySelectorAll('input[type="file"]')
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toHaveClass('sr-only')
    expect(inputs[0]).toHaveAttribute('accept', '.json,.zip')
    expect(RESTORE_FILE_MAX_BYTES).toBe(8 * 1024 * 1024 * 1024)
    const conferir = screen.getByRole('button', { name: 'Conferir backup' })
    expect(conferir).toBeDisabled()

    dropOn(zone, fileOf('anotacoes.txt', { type: 'text/plain' }))
    expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('“anotacoes.txt” não é de um tipo aceito (aceitos: .json, .zip).')
    expect(conferir).toBeDisabled()
    dropOn(zone, fileOf('grande.zip', { size: 9 * 1024 * 1024 * 1024 }))
    expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('“grande.zip” tem 9 GB; o limite é 8 GB.')
    expect(conferir).toBeDisabled()
    expect(mocks.post).not.toHaveBeenCalled()

    const backup = fileOf('backup.zip', { size: 2048, type: 'application/zip' })
    await user.upload(inputs[0], backup)
    expect(container.querySelector('#backup-arquivo-erro')).toBeNull()
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('backup.zip')
    expect(conferir).toBeEnabled()
    await user.click(conferir)
    // Ajuste 1: a recusa do arquivo fica no seletor (contrato C6), não num aviso solto.
    await waitFor(() => expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('A assinatura do arquivo não corresponde ao formato informado.'))
    expect(mocks.toast.error).not.toHaveBeenCalled()
    const [url, form, options] = mocks.post.mock.calls[0]
    expect(url).toBe('/api/admin/backup/restore/preview')
    expect(form.get('file')).toBe(backup)
    expect(options).toEqual({ timeoutMs: 0 })

    await user.click(screen.getByRole('button', { name: 'Remover backup.zip' }))
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(container.querySelector('#backup-arquivo-erro')).toBeNull()
    expect(conferir).toBeDisabled()
    expect(choose).toHaveFocus()
  })

  // Ajuste 1 do A10 (contrato C6 do G4): a recusa do arquivo na conferência (assinatura,
  // arquivo que não é backup, mais de 8 GB) ia para um aviso solto; agora fica no seletor,
  // com o foco em "Escolher arquivo" a cada recusa. O que não é do arquivo (backup em
  // andamento, falha do servidor) continua no aviso geral.
  it('recusa do arquivo fica no seletor com o foco nele; outra recusa no aviso geral', async () => {
    const recusa = 'Backup inválido: o manifesto iclass-backup.json está ilegível.'
    mocks.post.mockRejectedValue(Object.assign(new Error(recusa), { status: 400, data: { error: recusa } }))
    const user = userEvent.setup()
    const { container } = render(<BackupCard isAdmin />)
    const zone = screen.getByRole('group', { name: 'Arquivo de backup' })
    const choose = within(zone).getByRole('button', { name: 'Escolher arquivo' })
    const input = container.querySelector('input[type="file"]')
    await user.upload(input, fileOf('backup-antigo.zip', { size: 4096, type: 'application/x-zip-compressed' }))
    const conferir = screen.getByRole('button', { name: 'Conferir backup' })
    for (const vez of [1, 2]) {
      conferir.focus()
      await user.keyboard('{Enter}')
      await waitFor(() => expect(choose, `vez ${vez}`).toHaveFocus())
      expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent(recusa)
      expect(choose.getAttribute('aria-describedby')).toContain('backup-arquivo-erro')
      expect(mocks.announce).toHaveBeenLastCalledWith(recusa, { politeness: 'assertive' })
    }
    expect(mocks.toast.error).not.toHaveBeenCalled()
    // O arquivo recusado continua escolhido (para o professor ver qual foi); escolher outro tira o erro.
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('backup-antigo.zip')
    // Soltar um arquivo de outro tipo: a recusa de antes não esconde o motivo da nova, e o
    // arquivo de antes sai da seleção (ajuste 2).
    dropOn(zone, fileOf('anotacoes.txt', { type: 'text/plain' }))
    expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('“anotacoes.txt” não é de um tipo aceito (aceitos: .json, .zip).')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    await user.upload(input, fileOf('backup-novo.zip', { size: 4096, type: 'application/zip' }))
    expect(container.querySelector('#backup-arquivo-erro')).toBeNull()

    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Um backup está em andamento. Tente de novo em instantes.'), { status: 409 }))
    await user.click(screen.getByRole('button', { name: 'Conferir backup' }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Um backup está em andamento. Tente de novo em instantes.'))
    expect(container.querySelector('#backup-arquivo-erro')).toBeNull()
  })

  // Ajuste 2 do A10: com um backup escolhido, escolher outro arquivo que o FileDrop recusa
  // (tipo, tamanho) mostrava o erro do novo, mas o de antes continuava escolhido e "Conferir
  // backup" mandava o arquivo que o administrador tinha trocado.
  it('trocar por um arquivo recusado tira o de antes e desliga "Conferir backup"', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<BackupCard isAdmin />)
    const zone = screen.getByRole('group', { name: 'Arquivo de backup' })
    const input = container.querySelector('input[type="file"]')
    const conferir = screen.getByRole('button', { name: 'Conferir backup' })

    // Pelo botão: o .txt recusado tira o backup.zip.
    await user.upload(input, fileOf('backup.zip', { size: 2048, type: 'application/zip' }))
    expect(conferir).toBeEnabled()
    await user.upload(input, fileOf('notas.txt', { type: 'text/plain' }))
    expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('“notas.txt” não é de um tipo aceito (aceitos: .json, .zip).')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(conferir).toBeDisabled()

    // Soltando: o arquivo grande demais tira o escolhido.
    await user.upload(input, fileOf('backup.zip', { size: 2048, type: 'application/zip' }))
    expect(conferir).toBeEnabled()
    dropOn(zone, fileOf('enorme.zip', { size: 9 * 1024 * 1024 * 1024, type: 'application/zip' }))
    expect(container.querySelector('#backup-arquivo-erro')).toHaveTextContent('“enorme.zip” tem 9 GB; o limite é 8 GB.')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(conferir).toBeDisabled()
    fireEvent.click(conferir)
    expect(mocks.post).not.toHaveBeenCalled()

    // Arrastar texto (sem arquivo) não mexe na seleção.
    await user.upload(input, fileOf('backup.zip', { size: 2048, type: 'application/zip' }))
    fireEvent.drop(zone, { dataTransfer: { types: ['text/plain'], files: [], items: [] } })
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('backup.zip')
    expect(conferir).toBeEnabled()
  })
})
