import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  auth: { accountRole: 'admin' },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  announce: vi.fn(),
  library: [],
  rules: null,
}))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post, put: mocks.put, delete: mocks.del } }))
vi.mock('../../lib/announce', async (importOriginal) => ({ ...(await importOriginal()), announce: mocks.announce }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'DES', courseName: 'Técnico em TI', className: '1DES' }) }))

import BibliotecaPage, { libraryDeleteConfirmation, libraryUploadBlocked, libraryUploadHint, libraryUploadRules } from './BibliotecaPage'

// Itens como o GET /api/admin/library devolve para a turma 1DES: os do curso inteiro (sem
// studentClass), os só da turma e a cópia da turma de um item do curso (sourceLibraryId).
const LIBRARY = [
  { id: 'lib_1', courseId: 'DES', kind: 'file', type: 'pdf', name: 'Lógica de programação', tags: ['Algoritmos'], filename: 'l.pdf', url: '/uploads/l.pdf' },
  { id: 'lib_2', courseId: 'DES', kind: 'file', type: 'pdf', name: 'Cabeamento estruturado', tags: ['Redes', 'Infraestrutura'], filename: 'c.pdf', url: '/uploads/c.pdf' },
  { id: 'lib_3', courseId: 'DES', kind: 'link', type: 'video', name: 'Introdução à Computação', tags: [], url: 'https://video.local/1' },
  { id: 'lib_4', courseId: 'DES', studentClass: '1DES', kind: 'file', type: 'pdf', name: 'Lista da turma', tags: [], filename: 't.pdf', url: '/uploads/t.pdf' },
  { id: 'lib_5', courseId: 'DES', studentClass: '1DES', kind: 'link', type: 'link', name: 'Site da turma', tags: [], url: 'https://turma.local' },
  { id: 'lib_6', courseId: 'DES', studentClass: '1DES', sourceLibraryId: 'lib_9', kind: 'file', type: 'pdf', name: 'Apostila ajustada', tags: [], filename: 'a.pdf', url: '/uploads/a.pdf' },
]

// Regras do envio como o GET /api/admin/library/upload-rules devolve no padrão de Sistema >
// Configurações (50 MB, todos os tipos, inclusive "outros": o seletor aceita qualquer arquivo).
const DEFAULT_RULES = { success: true, maxSizeMb: 50, maxBytes: 50 * 1024 * 1024, allowedTypes: ['pdf', 'image', 'video', 'doc', 'sheet', 'zip', 'other'], accept: '' }

beforeEach(() => {
  window.scrollTo = vi.fn()
  mocks.auth = { accountRole: 'admin' }
  Object.values(mocks.toast).forEach((fn) => fn.mockReset())
  mocks.announce.mockReset()
  mocks.library = LIBRARY
  mocks.rules = DEFAULT_RULES
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.put.mockReset()
  mocks.del.mockReset()
  mocks.get.mockImplementation(async (url) => {
    if (url === '/api/admin/library/upload-rules') {
      if (mocks.rules instanceof Error) throw mocks.rules
      return mocks.rules
    }
    if (url.startsWith('/api/admin/library?')) return mocks.library
    if (url === '/api/admin/course-summaries') return [{ id: 'DES', classes: [{ name: '1DES' }, { name: '2DES' }] }]
    return { structure: [] }
  })
})
afterEach(cleanup)

const cards = () => screen.queryAllByRole('button', { name: /^Editar / }).map((button) => button.closest('.p-4').querySelector('p.font-medium').textContent)
const cardOf = (name) => screen.getByText(name).closest('.p-4')

// Fase 3, C0a (CRIT-07): a busca da Biblioteca não tirava o acento ("logica" não achava
// "Lógica"); e as confirmações eram caixas do navegador (window.confirm).
describe('[UC-BUSCA-001] Biblioteca do professor: busca sem acento no nome e nas etiquetas', () => {
  it('"logica" acha "Lógica", "introducao computacao" acha por palavras e a etiqueta conta', async () => {
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const search = screen.getByRole('textbox', { name: 'Buscar na biblioteca' })
    fireEvent.change(search, { target: { value: 'logica' } })
    expect(cards()).toEqual(['Lógica de programação'])
    fireEvent.change(search, { target: { value: 'introducao   computacao' } })
    expect(cards()).toEqual(['Introdução à Computação'])
    fireEvent.change(search, { target: { value: 'REDES' } })
    expect(cards()).toEqual(['Cabeamento estruturado'])
    fireEvent.change(search, { target: { value: '' } })
    expect(cards()).toHaveLength(LIBRARY.length)
  })
})

describe('[UC-CONFIRMACAO-001] Biblioteca do professor: confirmações no diálogo da tela', () => {
  it('excluir em todas as turmas pede confirmação no ConfirmDialog e o material usado em apostila pede outra', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/admin/library/delete' && !body.force) {
        const error = new Error('Material usado em apostilas.')
        error.status = 409
        error.data = { usedIn: ['Apostila 1', 'Apostila 3'] }
        throw error
      }
      return { success: true }
    })
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    fireEvent.change(screen.getByLabelText('Aplicar alterações em'), { target: { value: 'course' } })
    fireEvent.click(within(cardOf('Lógica de programação')).getByRole('button', { name: 'Excluir Lógica de programação' }))

    const first = screen.getByRole('dialog', { name: 'Excluir em todas as turmas?' })
    expect(first).toHaveTextContent('A exclusão será aplicada em: 1DES, 2DES.')
    // A10: no curso inteiro o arquivo também vai para a Lixeira, e o diálogo diz.
    expect(first).toHaveTextContent('O arquivo vai para a Lixeira (Sistema > Lixeira), mas o item não volta à biblioteca')
    expect(mocks.post).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(first).getByRole('button', { name: 'Excluir' })) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/library/delete', { id: 'lib_1', courseId: 'DES', studentClass: '1DES', scope: 'course' })

    const second = screen.getByRole('dialog', { name: 'Excluir material usado em apostilas?' })
    // Plural por plural.js (sem "apostila(s)").
    expect(second).toHaveTextContent('Usado em 2 apostilas: Apostila 1, Apostila 3.')
    await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'Excluir mesmo assim' })) })
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/library/delete', { id: 'lib_1', force: true, courseId: 'DES', studentClass: '1DES', scope: 'course' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Removido')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('Cancelar não exclui', async () => {
    mocks.post.mockResolvedValue({ success: true })
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    fireEvent.change(screen.getByLabelText('Aplicar alterações em'), { target: { value: 'course' } })
    fireEvent.click(within(cardOf('Cabeamento estruturado')).getByRole('button', { name: 'Excluir Cabeamento estruturado' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('salvar a edição em todas as turmas confirma antes de mandar', async () => {
    mocks.post.mockResolvedValue({ success: true })
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    fireEvent.click(screen.getByRole('button', { name: 'Editar Lógica de programação' }))
    fireEvent.change(screen.getByLabelText('Aplicar alterações em'), { target: { value: 'course' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }))
    const dialog = screen.getByRole('dialog', { name: 'Aplicar em todas as turmas do curso?' })
    expect(dialog).toHaveTextContent('Esta alteração substituirá este recurso em: 1DES, 2DES.')
    expect(mocks.post).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' })) })
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/library/update', expect.objectContaining({ id: 'lib_1', scope: 'course', courseId: 'DES', studentClass: '1DES' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

// Fase 4, A10 (UXI-09, D19 do G4): no escopo da turma a exclusão era direta, sem pergunta
// nenhuma (era a única exclusão do painel sem confirmação). Agora pergunta no ConfirmDialog
// e diz o que acontece com o material, com a Lixeira (Sistema > Lixeira).
describe('[UC-CONFIRMACAO-201] Biblioteca do professor: excluir só nesta turma pede confirmação e cita a Lixeira', () => {
  it('material só desta turma: pergunta, Cancelar não exclui e Excluir manda o pedido da turma', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    mocks.post.mockResolvedValue({ success: true })
    render(<BibliotecaPage />)
    await screen.findByText('Lista da turma')
    expect(screen.getByLabelText('Aplicar alterações em')).toHaveValue('class')
    fireEvent.click(within(cardOf('Lista da turma')).getByRole('button', { name: 'Excluir Lista da turma' }))

    let dialog = screen.getByRole('dialog', { name: 'Excluir “Lista da turma” desta turma?' })
    // Recuperar da Lixeira devolve só o arquivo (os links das apostilas voltam a abrir); o
    // item da biblioteca não volta, e o texto não promete o que a tela não faz.
    expect(dialog).toHaveTextContent('O material sai da biblioteca da turma 1DES. O arquivo vai para a Lixeira (Sistema > Lixeira), mas o item não volta à biblioteca: recuperar o arquivo de lá só faz voltar a abrir os links das apostilas para ele. Para tê-lo aqui de novo, envie o arquivo outra vez.')
    expect(dialog).not.toHaveTextContent('adicioná-lo de novo à biblioteca')
    expect(mocks.post).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocks.post).not.toHaveBeenCalled()

    fireEvent.click(within(cardOf('Lista da turma')).getByRole('button', { name: 'Excluir Lista da turma' }))
    dialog = screen.getByRole('dialog', { name: 'Excluir “Lista da turma” desta turma?' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Excluir' })) })
    expect(mocks.post).toHaveBeenCalledTimes(1)
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/library/delete', { id: 'lib_4', courseId: 'DES', studentClass: '1DES', scope: 'class' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Removido')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('professor sem "Executar manutenção" lê que só o administrador abre a Lixeira', async () => {
    mocks.auth = { accountRole: 'professor' }
    render(<BibliotecaPage />)
    await screen.findByText('Lista da turma')
    fireEvent.click(within(cardOf('Lista da turma')).getByRole('button', { name: 'Excluir Lista da turma' }))
    expect(screen.getByRole('dialog', { name: 'Excluir “Lista da turma” desta turma?' }))
      .toHaveTextContent('O arquivo vai para a Lixeira (Sistema > Lixeira, que só o administrador abre), mas o item não volta à biblioteca: recuperar o arquivo de lá só faz voltar a abrir os links das apostilas para ele. Para tê-lo aqui de novo, envie o arquivo outra vez.')
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('material do curso inteiro sai só desta turma, sem Lixeira; material usado em apostila pede a segunda confirmação', async () => {
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/admin/library/delete' && !body.force) throw Object.assign(new Error('Material em uso.'), { status: 409, data: { usedIn: ['Apostila 2'] } })
      return { success: true }
    })
    render(<BibliotecaPage />)
    await screen.findByText('Cabeamento estruturado')
    fireEvent.click(within(cardOf('Cabeamento estruturado')).getByRole('button', { name: 'Excluir Cabeamento estruturado' }))
    const first = screen.getByRole('dialog', { name: 'Excluir “Cabeamento estruturado” desta turma?' })
    expect(first).toHaveTextContent('O material sai só da turma 1DES; as outras turmas do curso continuam com ele. O arquivo continua no curso e não vai para a Lixeira.')
    expect(mocks.post).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(first).getByRole('button', { name: 'Excluir' })) })
    const second = screen.getByRole('dialog', { name: 'Excluir material usado em apostilas?' })
    expect(second).toHaveTextContent('Usado em 1 apostila: Apostila 2.')
    await act(async () => { fireEvent.click(within(second).getByRole('button', { name: 'Excluir mesmo assim' })) })
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/library/delete', { id: 'lib_2', force: true, courseId: 'DES', studentClass: '1DES', scope: 'class' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('link e cópia da turma dizem o que acontece (link não vai para a Lixeira; a cópia volta ao material do curso)', async () => {
    render(<BibliotecaPage />)
    await screen.findByText('Site da turma')
    fireEvent.click(within(cardOf('Site da turma')).getByRole('button', { name: 'Excluir Site da turma' }))
    const link = screen.getByRole('dialog', { name: 'Excluir “Site da turma” desta turma?' })
    expect(link).toHaveTextContent('O link sai da biblioteca da turma 1DES. Link não vai para a Lixeira: para tê-lo de volta, adicione-o de novo.')
    fireEvent.click(within(link).getByRole('button', { name: 'Cancelar' }))
    fireEvent.click(within(cardOf('Apostila ajustada')).getByRole('button', { name: 'Excluir Apostila ajustada' }))
    expect(screen.getByRole('dialog', { name: 'Excluir “Apostila ajustada” desta turma?' }))
      .toHaveTextContent('Sai a versão que a turma 1DES tinha deste material, e a turma volta a ver o material como está no curso (para tirá-lo da turma, exclua de novo). Nada vai para a Lixeira.')
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('o texto segue a regra da rota de exclusão em cada caso', () => {
    const opts = { scope: 'class', className: '1DES', classesText: '1DES, 2DES', canRestore: true }
    expect(libraryDeleteConfirmation(LIBRARY[2], opts).message).toBe('O link sai só da turma 1DES; as outras turmas do curso continuam com ele.')
    expect(libraryDeleteConfirmation(LIBRARY[2], { ...opts, scope: 'course' }).message).toBe('A exclusão será aplicada em: 1DES, 2DES. Link não vai para a Lixeira: para tê-lo de volta, adicione-o de novo.')
    // Item antigo sem o nome do arquivo guardado: nada vai para a Lixeira, e o texto não promete.
    expect(libraryDeleteConfirmation({ id: 'x', name: 'Antigo', kind: 'file', studentClass: '1DES' }, opts).message).toBe('O material sai da biblioteca da turma 1DES. O material sai da biblioteca.')
    expect(libraryDeleteConfirmation(LIBRARY[3], opts)).toMatchObject({ title: 'Excluir “Lista da turma” desta turma?', confirmLabel: 'Excluir', tone: 'danger' })
  })
})

// Fase 4, A10 (regra do B12, contrato C-PRIMITIVOS): o cartão inteiro era clicável
// (<Card onClick={() => startEdit(e)}>, uma div sem papel de botão nem teclado), com Editar,
// Copiar URL e Excluir dentro. Agora a edição é só pelo botão "Editar <nome>".
describe('[UC-MATERIAL-201] Biblioteca do professor: cartão sem clique, edição só pelo botão "Editar <nome>"', () => {
  it('clicar no cartão não abre a edição; cada botão leva o nome do material', async () => {
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const card = cardOf('Lógica de programação')
    fireEvent.click(card)
    fireEvent.click(screen.getByText('Lógica de programação'))
    expect(screen.getByText('Novo material')).toBeInTheDocument()
    expect(screen.queryByText('Editar material')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancelar edição' })).not.toBeInTheDocument()
    expect(card.tagName).toBe('DIV')
    expect(card).not.toHaveAttribute('role')
    expect(card).not.toHaveAttribute('tabindex')
    expect(card.className).not.toMatch(/cursor-pointer/)
    expect(within(card).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual(['Editar Lógica de programação', 'Copiar URL de Lógica de programação', 'Excluir Lógica de programação'])
    // O nome acessível começa pelo texto visível do botão (WCAG 2.5.3).
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['Editar', 'Copiar URL', 'Excluir'])
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('"Editar <nome>" abre a edição com o foco no Nome; "Cancelar edição" devolve o foco ao botão', async () => {
    render(<BibliotecaPage />)
    await screen.findByText('Cabeamento estruturado')
    const editar = screen.getByRole('button', { name: 'Editar Cabeamento estruturado' })
    editar.focus()
    fireEvent.click(editar)
    expect(screen.getByText('Editar material')).toBeInTheDocument()
    const nome = screen.getByLabelText('Nome')
    expect(nome).toHaveValue('Cabeamento estruturado')
    expect(nome).toHaveFocus()
    expect(screen.getByLabelText('Tags (vírgula)')).toHaveValue('Redes, Infraestrutura')
    expect(cardOf('Cabeamento estruturado')).toHaveTextContent('em edição')
    // Na edição não há troca de arquivo: o seletor some.
    expect(screen.queryByRole('group', { name: 'Arquivo' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar edição' }))
    expect(screen.getByText('Novo material')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar Cabeamento estruturado' })).toHaveFocus()
    expect(screen.getByLabelText('Nome')).toHaveValue('')
  })
})

// Fase 4, A10 (UXI-14, contrato C5 do G4): o arquivo era escolhido no input type=file cru,
// com o texto do sistema operacional ("Choose File / No file chosen") e sem arrastar.
describe('[UC-MATERIAL-202] Biblioteca do professor: arquivo pelo FileDrop', () => {
  function fileOf(name, { size = 10, type = 'application/pdf' } = {}) {
    const file = new File(['x'], name, { type })
    Object.defineProperty(file, 'size', { value: size })
    return file
  }

  it('sem arquivo, o erro fica no seletor e o foco vai para "Escolher arquivo"; o nome acompanha o arquivo escolhido', async () => {
    const user = userEvent.setup()
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    const choose = within(zone).getByRole('button', { name: 'Escolher arquivo' })
    // O único input de arquivo é o do FileDrop, escondido e fora do Tab.
    const inputs = container.querySelectorAll('input[type="file"]')
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toHaveClass('sr-only')
    expect(inputs[0]).toHaveAttribute('tabindex', '-1')

    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Escolha um arquivo.')
    expect(choose).toHaveFocus()
    expect(choose.getAttribute('aria-describedby')).toContain('lib-file-erro')
    expect(mocks.post).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()

    await user.upload(inputs[0], fileOf('aula-1.pdf', { size: 2048 }))
    expect(container.querySelector('#lib-file-erro')).toBeNull()
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('aula-1.pdf')
    expect(screen.getByLabelText('Nome')).toHaveValue('aula-1.pdf')
    // Trocar o arquivo troca o nome que veio do arquivo; o nome digitado fica.
    await user.upload(inputs[0], fileOf('aula-2.pdf'))
    expect(screen.getByLabelText('Nome')).toHaveValue('aula-2.pdf')
    await user.clear(screen.getByLabelText('Nome'))
    await user.type(screen.getByLabelText('Nome'), 'Aula de redes')
    await user.upload(inputs[0], fileOf('aula-3.pdf'))
    expect(screen.getByLabelText('Nome')).toHaveValue('Aula de redes')
    await user.click(screen.getByRole('button', { name: 'Remover aula-3.pdf' }))
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Nome')).toHaveValue('Aula de redes')
  })

  it('envia o arquivo escolhido e limpa a seleção; a recusa do servidor aparece no seletor, não num aviso solto', async () => {
    const user = userEvent.setup()
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const input = container.querySelector('input[type="file"]')
    // O tipo bloqueado (.exe) só o servidor conhece: o seletor aceita e o envio é recusado.
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Erro no upload: tipo de arquivo não permitido.'), { status: 400 }))
    await user.upload(input, fileOf('programa.exe', { type: 'application/x-msdownload' }))
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Erro no upload: tipo de arquivo não permitido.'))
    const choose = within(zone).getByRole('button', { name: 'Escolher arquivo' })
    await waitFor(() => expect(choose).toHaveFocus())
    expect(choose.getAttribute('aria-describedby')).toContain('lib-file-erro')
    expect(mocks.toast.error).not.toHaveBeenCalled()

    mocks.post.mockResolvedValueOnce({ success: true })
    const pdf = fileOf('Apostila 2.pdf')
    await user.upload(input, pdf)
    expect(container.querySelector('#lib-file-erro')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Material adicionado'))
    const [url, form] = mocks.post.mock.calls.at(-1)
    expect(url).toBe('/api/admin/library/upload')
    expect(form.get('file')).toBe(pdf)
    expect(form.get('name')).toBe('Apostila 2.pdf')
    expect(form.get('scope')).toBe('class')
    expect(form.get('studentClass')).toBe('1DES')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Nome')).toHaveValue('')
  })

  // Ajuste 2 do A10: com um arquivo escolhido, escolher outro que o FileDrop recusa (tipo,
  // tamanho) mostrava o erro do novo, mas o de antes continuava escolhido, e era ele que o
  // "Adicionar" enviava. O seletor do sistema troca a seleção a cada escolha.
  it('trocar por um arquivo recusado tira o de antes: nada fica escolhido e nada é enviado', async () => {
    mocks.rules = { success: true, maxSizeMb: 5, maxBytes: 5 * 1024 * 1024, allowedTypes: ['pdf', 'image'], accept: '.pdf,.jpg,.jpeg,.png,.gif,.webp,.svg' }
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(zone).toHaveAccessibleDescription('PDF ou imagem, até 5 MB por arquivo.'))
    const input = container.querySelector('input[type="file"]')
    const nome = screen.getByLabelText('Nome')
    const adicionar = screen.getByRole('button', { name: 'Adicionar à biblioteca' })

    // Pelo botão: o .docx recusado tira o resumo.pdf e o Nome que veio dele.
    await user.upload(input, fileOf('resumo.pdf', { size: 2048 }))
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('resumo.pdf')
    expect(nome).toHaveValue('resumo.pdf')
    await user.upload(input, fileOf('notas.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“notas.docx” não é de um tipo aceito')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(nome).toHaveValue('')
    await user.click(adicionar)
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Escolha um arquivo.')
    expect(mocks.post).not.toHaveBeenCalled()

    // Soltando: o PDF grande demais tira o escolhido; o Nome digitado à mão fica.
    await user.upload(input, fileOf('resumo.pdf', { size: 2048 }))
    await user.clear(nome)
    await user.type(nome, 'Resumo da aula')
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [fileOf('slides.pdf', { size: 6 * 1024 * 1024 })], items: [] } })
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“slides.pdf” tem 6 MB; o limite é 5 MB.')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    expect(nome).toHaveValue('Resumo da aula')
    await user.click(adicionar)
    expect(mocks.post).not.toHaveBeenCalled()

    // Arrastar texto (sem arquivo) não mexe na seleção.
    await user.upload(input, fileOf('resumo.pdf', { size: 2048 }))
    fireEvent.drop(zone, { dataTransfer: { types: ['text/plain'], files: [], items: [] } })
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('resumo.pdf')
    mocks.post.mockResolvedValueOnce({ success: true })
    await user.click(adicionar)
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Material adicionado'))
    expect(mocks.post.mock.calls.at(-1)[1].get('file').name).toBe('resumo.pdf')
  })

  it('outro erro do envio (sem rede) continua no aviso geral', async () => {
    const user = userEvent.setup()
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true }))
    await user.upload(container.querySelector('input[type="file"]'), fileOf('aula.pdf'))
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'))
    // O arquivo continua escolhido para tentar de novo.
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('aula.pdf')
  })

  // Ajuste 1 do A10: o segundo "Adicionar" sem arquivo não fazia nada (o erro era o mesmo,
  // a tela não renderizava de novo e o foco ficava em "Adicionar", sem nada anunciado).
  it('cada "Adicionar" sem arquivo leva o foco de volta ao "Escolher arquivo" e anuncia o erro', async () => {
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const choose = within(screen.getByRole('group', { name: 'Arquivo' })).getByRole('button', { name: 'Escolher arquivo' })
    const adicionar = screen.getByRole('button', { name: 'Adicionar à biblioteca' })
    for (const vez of [1, 2, 3]) {
      adicionar.focus()
      await user.keyboard('{Enter}')
      expect(choose, `vez ${vez}`).toHaveFocus()
      expect(mocks.announce).toHaveBeenCalledTimes(vez)
      expect(mocks.announce).toHaveBeenLastCalledWith('Escolha um arquivo.', { politeness: 'assertive' })
    }
    expect(mocks.post).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })
})

// Fase 4, A10, ajuste 1 (UXI-14, contrato C6 do G4): o título e a URL do link faltando ou a
// URL sem http(s) davam só um aviso solto ("Informe título e URL"), e a recusa do servidor
// também; nenhum campo ficava marcado. Na edição, a URL sem http(s) era ignorada pelo
// servidor e a tela dizia "Material atualizado".
describe('[UC-MATERIAL-203] Biblioteca do professor: erro do link no próprio campo', () => {
  it('link vazio ou com URL sem http(s): erro em cada campo, foco no primeiro, sem aviso solto e sem envio', async () => {
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    await user.click(screen.getByRole('button', { name: 'Link / Vídeo' }))
    const adicionar = screen.getByRole('button', { name: 'Adicionar à biblioteca' })
    await user.click(adicionar)
    const urlField = screen.getByLabelText('URL (site ou vídeo)')
    const titulo = screen.getByLabelText('Título')
    expect(urlField).toHaveAttribute('aria-invalid', 'true')
    expect(urlField).toHaveAccessibleDescription('Informe a URL do site ou do vídeo.')
    expect(titulo).toHaveAttribute('aria-invalid', 'true')
    expect(titulo).toHaveAccessibleDescription('Informe o título.')
    // A URL vem antes do Título na tela: o foco vai para ela.
    expect(urlField).toHaveFocus()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.post).not.toHaveBeenCalled()

    // Digitar tira o erro daquele campo.
    await user.type(titulo, 'Vídeo da aula')
    expect(titulo).toHaveAttribute('aria-invalid', 'false')
    await user.type(urlField, 'youtube.com/aula')
    await user.click(adicionar)
    expect(urlField).toHaveAccessibleDescription('A URL deve começar com http:// ou https://.')
    expect(urlField).toHaveFocus()
    expect(titulo).toHaveAttribute('aria-invalid', 'false')
    expect(mocks.post).not.toHaveBeenCalled()

    // A recusa do servidor com o campo (field) também fica no campo.
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Título e URL são obrigatórios.'), { status: 400, data: { error: 'Título e URL são obrigatórios.', field: 'title' } }))
    await user.clear(urlField)
    await user.type(urlField, ' https://youtube.com/aula ')
    await user.click(adicionar)
    await waitFor(() => expect(titulo).toHaveAccessibleDescription('Título e URL são obrigatórios.'))
    await waitFor(() => expect(titulo).toHaveFocus())
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/library/link', expect.objectContaining({ title: 'Vídeo da aula', url: 'https://youtube.com/aula', scope: 'class' }))
    expect(mocks.toast.error).not.toHaveBeenCalled()

    // Erro que não é de campo continua no aviso geral.
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Contexto de turma não autorizado.'), { status: 403, data: { error: 'Contexto de turma não autorizado.' } }))
    await user.click(adicionar)
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('Contexto de turma não autorizado.'))
  })

  it('na edição: link com URL sem http(s) e material sem nome não são enviados', async () => {
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Site da turma')
    await user.click(screen.getByRole('button', { name: 'Editar Site da turma' }))
    const urlField = screen.getByLabelText('URL (site ou vídeo)')
    await user.clear(urlField)
    await user.type(urlField, 'turma.local')
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }))
    expect(urlField).toHaveAttribute('aria-invalid', 'true')
    expect(urlField).toHaveAccessibleDescription('A URL deve começar com http:// ou https://.')
    expect(urlField).toHaveFocus()
    expect(mocks.post).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Cancelar edição' }))
    await user.click(screen.getByRole('button', { name: 'Editar Lógica de programação' }))
    const nome = screen.getByLabelText('Nome')
    await user.clear(nome)
    await user.click(screen.getByRole('button', { name: 'Salvar alterações' }))
    expect(nome).toHaveAccessibleDescription('Informe o nome.')
    expect(nome).toHaveFocus()
    expect(mocks.post).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })
})

// Fase 4, A10, ajuste 1 (UXI-14, "regras invisíveis"): o seletor não dizia o limite nem os
// tipos de Sistema > Configurações (o professor não lê as configurações), e o arquivo grande
// só era recusado depois de enviado inteiro, com "arquivo maior que o limite de envio.", sem
// o número.
describe('[UC-MATERIAL-204] Biblioteca do professor: limite e tipos do envio à vista e conferidos antes de enviar', () => {
  function fileOf(name, { size = 10, type = 'application/pdf' } = {}) {
    const file = new File(['x'], name, { type })
    Object.defineProperty(file, 'size', { value: size })
    return file
  }
  const dropOn = (zone, file) => fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file], items: [] } })

  it('padrão: o seletor diz os tipos e "até 50 MB"; o arquivo maior é recusado sem enviar', async () => {
    const user = userEvent.setup()
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(zone).toHaveAccessibleDescription('PDF, imagem, vídeo, documento, planilha, ZIP ou outros tipos de arquivo, até 50 MB por arquivo.'))
    expect(container.querySelector('input[type="file"]')).not.toHaveAttribute('accept')
    dropOn(zone, fileOf('aula-gravada.mp4', { size: 60 * 1024 * 1024, type: 'video/mp4' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“aula-gravada.mp4” tem 60 MB; o limite é 50 MB.')
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('Sistema com 5 MB e só PDF e imagem: o seletor só oferece esses tipos e recusa o resto antes de enviar', async () => {
    mocks.rules = { success: true, maxSizeMb: 5, maxBytes: 5 * 1024 * 1024, allowedTypes: ['pdf', 'image'], accept: '.pdf,.jpg,.jpeg,.png,.gif,.webp,.svg' }
    const user = userEvent.setup({ applyAccept: false })
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(zone).toHaveAccessibleDescription('PDF ou imagem, até 5 MB por arquivo.'))
    const input = container.querySelector('input[type="file"]')
    expect(input).toHaveAttribute('accept', '.pdf,.jpg,.jpeg,.png,.gif,.webp,.svg')
    // O erro de antes ("Escolha um arquivo.") não esconde o motivo da recusa nova.
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Escolha um arquivo.')
    await user.upload(input, fileOf('notas.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“notas.docx” não é de um tipo aceito')
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Escolha um arquivo.')
    dropOn(zone, fileOf('planilha.xlsx', { type: '' }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“planilha.xlsx” não é de um tipo aceito')
    await user.upload(input, fileOf('slides.pdf', { size: 6 * 1024 * 1024 }))
    expect(container.querySelector('#lib-file-erro')).toHaveTextContent('“slides.pdf” tem 6 MB; o limite é 5 MB.')
    await user.upload(input, fileOf('resumo.pdf', { size: 4 * 1024 * 1024 }))
    expect(container.querySelector('#lib-file-erro')).toBeNull()
    expect(screen.getByRole('list', { name: 'Arquivo escolhido' })).toHaveTextContent('resumo.pdf')
    expect(mocks.post).not.toHaveBeenCalled()
  })

  it('sem as regras (consulta falhou), o servidor confere no envio e o texto diz isso', async () => {
    mocks.rules = Object.assign(new Error('Sem conexão.'), { status: 0 })
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    expect(screen.getByRole('group', { name: 'Arquivo' })).toHaveAccessibleDescription('PDF, imagem, vídeo, documento, planilha ou ZIP. O tipo e o tamanho são conferidos no envio.')
    expect(container.querySelector('input[type="file"]')).not.toHaveAttribute('accept')
  })

  it('o texto e as regras saem da resposta do servidor', () => {
    expect(libraryUploadRules(null)).toBeNull()
    expect(libraryUploadRules([])).toBeNull()
    expect(libraryUploadRules({ maxSizeMb: 0, maxBytes: 0 })).toBeNull()
    expect(libraryUploadRules({ maxSizeMb: 20, maxBytes: 20 * 1024 * 1024, allowedTypes: ['zip', 'estranho'], accept: '.zip,.rar,.7z' }))
      .toEqual({ maxSizeMb: 20, maxBytes: 20 * 1024 * 1024, allowedTypes: ['zip'], accept: '.zip,.rar,.7z' })
    expect(libraryUploadHint(libraryUploadRules({ maxSizeMb: 20, maxBytes: 1, allowedTypes: ['zip'] }))).toBe('ZIP, até 20 MB por arquivo.')
    expect(libraryUploadHint(libraryUploadRules({ maxSizeMb: 1.5, maxBytes: 1, allowedTypes: ['image', 'video'] }))).toBe('Imagem ou vídeo, até 1,5 MB por arquivo.')
    expect(libraryUploadHint(libraryUploadRules({ maxSizeMb: 50, maxBytes: 1, allowedTypes: [], accept: null })))
      .toBe('Nenhum tipo de arquivo está liberado para envio. Peça ao administrador para liberar os tipos em Sistema > Configurações.')
    expect(libraryUploadHint(libraryUploadRules({ maxSizeMb: 50, maxBytes: 1, allowedTypes: [], accept: null }), { canConfigure: true }))
      .toBe('Nenhum tipo de arquivo está liberado para envio. Libere os tipos em Sistema > Configurações.')
    expect(libraryUploadBlocked(libraryUploadRules({ maxSizeMb: 50, maxBytes: 1, allowedTypes: [], accept: null }))).toBe(true)
    expect(libraryUploadBlocked(libraryUploadRules({ maxSizeMb: 50, maxBytes: 1, allowedTypes: ['estranho'], accept: '' }))).toBe(true)
    expect(libraryUploadBlocked(libraryUploadRules({ maxSizeMb: 50, maxBytes: 1, allowedTypes: ['other'], accept: '' }))).toBe(false)
    // Sem as regras (consulta falhou), o servidor confere no envio: nada desligado.
    expect(libraryUploadBlocked(null)).toBe(false)
  })

  // Ajuste 2 do A10: sem nenhum tipo liberado em Sistema > Configurações, o accept vinha
  // vazio e o seletor aceitava qualquer arquivo, embora o texto dissesse "Nenhum tipo de
  // arquivo está liberado"; o arquivo só era recusado depois de enviado inteiro.
  it('nenhum tipo liberado: "Escolher arquivo" e "Adicionar" desligados, o texto diz quem libera, e o link continua', async () => {
    mocks.rules = { success: true, maxSizeMb: 50, maxBytes: 50 * 1024 * 1024, allowedTypes: [], accept: null }
    mocks.auth = { accountRole: 'professor' }
    const { container } = render(<BibliotecaPage />)
    await screen.findByText('Lógica de programação')
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(zone).toHaveAccessibleDescription('Nenhum tipo de arquivo está liberado para envio. Peça ao administrador para liberar os tipos em Sistema > Configurações.'))
    expect(within(zone).getByRole('button', { name: 'Escolher arquivo' })).toBeDisabled()
    expect(container.querySelector('input[type="file"]')).toBeDisabled()
    const adicionar = screen.getByRole('button', { name: 'Adicionar à biblioteca' })
    expect(adicionar).toBeDisabled()
    // Soltar um arquivo não escolhe nada.
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [fileOf('aula.pdf')], items: [] } })
    expect(screen.queryByRole('list', { name: 'Arquivo escolhido' })).not.toBeInTheDocument()
    fireEvent.click(adicionar)
    expect(mocks.post).not.toHaveBeenCalled()

    // O link não depende dos tipos de arquivo.
    fireEvent.click(screen.getByRole('button', { name: 'Link / Vídeo' }))
    expect(screen.getByRole('button', { name: 'Adicionar à biblioteca' })).toBeEnabled()
  })
})

// Fase 4, A10, ajuste 1 (critério "uso só pelo teclado"): depois de confirmar "Excluir", o
// botão sumia com o cartão e o foco ia parar no body (o Modal tentava devolvê-lo ao botão
// removido).
describe('[UC-CONFIRMACAO-202] Biblioteca do professor: depois de excluir, o foco vai para o material vizinho', () => {
  beforeEach(() => {
    mocks.library = [...LIBRARY]
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/admin/library/delete') mocks.library = mocks.library.filter((item) => item.id !== body.id)
      return { success: true }
    })
  })

  async function excluir(user, nome) {
    const botao = screen.getByRole('button', { name: `Excluir ${nome}` })
    botao.focus()
    await user.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: `Excluir “${nome}” desta turma?` })
    await user.click(within(dialog).getByRole('button', { name: 'Excluir' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByText(nome)).not.toBeInTheDocument())
  }

  it('vai para o "Editar" do seguinte e, no último, para o do anterior', async () => {
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Lista da turma')
    await excluir(user, 'Lista da turma')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar Site da turma' })).toHaveFocus())
    expect(document.activeElement).not.toBe(document.body)

    await excluir(user, 'Apostila ajustada')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar Site da turma' })).toHaveFocus())
  })

  it('sem nenhum material na lista, o foco vai para a busca; com a busca filtrando, o vizinho é o da lista filtrada', async () => {
    const user = userEvent.setup()
    mocks.library = [LIBRARY[0], LIBRARY[4]]
    render(<BibliotecaPage />)
    await screen.findByText('Site da turma')
    // Com a busca, a lista mostra só "Site da turma": o vizinho escondido não conta.
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar na biblioteca' }), { target: { value: 'site' } })
    await excluir(user, 'Site da turma')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Buscar na biblioteca' })).toHaveFocus())
  })

  it('também depois da segunda confirmação (material usado em apostila)', async () => {
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/admin/library/delete' && !body.force) throw Object.assign(new Error('Material em uso.'), { status: 409, data: { usedIn: ['Apostila 2'] } })
      mocks.library = mocks.library.filter((item) => item.id !== body.id)
      return { success: true }
    })
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Cabeamento estruturado')
    screen.getByRole('button', { name: 'Excluir Cabeamento estruturado' }).focus()
    await user.keyboard('{Enter}')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir' }))
    const second = await screen.findByRole('dialog', { name: 'Excluir material usado em apostilas?' })
    await user.click(within(second).getByRole('button', { name: 'Excluir mesmo assim' }))
    await waitFor(() => expect(screen.queryByText('Cabeamento estruturado')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Editar Introdução à Computação' })).toHaveFocus())
  })

  it('Cancelar devolve o foco ao "Excluir" do próprio material', async () => {
    const user = userEvent.setup()
    render(<BibliotecaPage />)
    await screen.findByText('Lista da turma')
    const botao = screen.getByRole('button', { name: 'Excluir Lista da turma' })
    botao.focus()
    await user.keyboard('{Enter}')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(botao).toHaveFocus()
    expect(mocks.post).not.toHaveBeenCalled()
  })
})

// Fase 4, A11 (CRIT-09, G2-S12 do desenho): o vídeo enviado ao IClass mostra "Sem legenda"
// até o professor enviar a legenda; o botão "Legenda e transcrição" abre o diálogo
// (LegendaVideoDialog.test.jsx cobre o diálogo por dentro).
describe('[UC-MATERIAL-207] Biblioteca do professor: selo "Sem legenda" e o diálogo da legenda', () => {
  const VIDEOS = [
    { id: 'lib_v1', courseId: 'DES', kind: 'file', type: 'video', name: 'Aula gravada', tags: [], filename: 'g.mp4', url: '/uploads/g.mp4' },
    { id: 'lib_v2', courseId: 'DES', kind: 'file', type: 'video', name: 'Aula legendada', tags: [], filename: 'l.mp4', url: '/uploads/l.mp4', temLegenda: true, temTranscricao: true, legenda: { nomeArquivo: 'l.vtt', trechos: 4 } },
    LIBRARY[2],
    LIBRARY[0],
  ]

  it('o selo de cada vídeo e o botão só nos vídeos (o do YouTube não ganha "Sem legenda")', async () => {
    mocks.library = VIDEOS
    render(<BibliotecaPage />)
    await screen.findByText('Aula gravada')
    const semLegenda = within(cardOf('Aula gravada'))
    expect(semLegenda.getByText('Sem legenda')).toBeInTheDocument()
    expect(semLegenda.queryByText('Com legenda')).not.toBeInTheDocument()
    const legendada = within(cardOf('Aula legendada'))
    expect(legendada.getByText('Com legenda')).toBeInTheDocument()
    expect(legendada.getByText('Com transcrição')).toBeInTheDocument()
    expect(legendada.queryByText('Sem legenda')).not.toBeInTheDocument()
    const youtube = within(cardOf('Introdução à Computação'))
    expect(youtube.queryByText('Sem legenda')).not.toBeInTheDocument()
    expect(youtube.getByRole('button', { name: 'Legenda e transcrição de Introdução à Computação' })).toBeInTheDocument()
    expect(within(cardOf('Lógica de programação')).queryByRole('button', { name: /^Legenda e transcrição/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('enviar a legenda pelo diálogo recarrega a lista: o selo vira "Com legenda" e o diálogo mostra o arquivo; fechar volta ao botão', async () => {
    let library = VIDEOS
    mocks.get.mockImplementation(async (url) => {
      if (url === '/api/admin/library/upload-rules') return DEFAULT_RULES
      if (url.startsWith('/api/admin/library?')) return library
      if (url === '/api/admin/course-summaries') return [{ id: 'DES', classes: [{ name: '1DES' }] }]
      return { structure: [] }
    })
    mocks.put.mockImplementation(async (url, body) => {
      library = library.map((item) => (item.id === 'lib_v1' ? { ...item, temLegenda: true, legenda: { nomeArquivo: body.nomeArquivo, trechos: 2 } } : item))
      return { success: true, ignoradas: 0 }
    })
    render(<BibliotecaPage />)
    await screen.findByText('Aula gravada')
    const opener = within(cardOf('Aula gravada')).getByRole('button', { name: 'Legenda e transcrição de Aula gravada' })
    opener.focus()
    fireEvent.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    expect(dialog).toHaveTextContent('Este vídeo ainda não tem legenda.')

    const file = new File(['1\n00:00:01,000 --> 00:00:02,000\nOi\n'], 'gravada.srt', { type: '' })
    fireEvent.change(screen.getByTestId('lib-legenda-arquivo-input'), { target: { files: [file] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar legenda' }))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith('Legenda enviada.'))
    expect(mocks.put).toHaveBeenCalledWith('/api/admin/library/lib_v1/legenda', expect.objectContaining({ nomeArquivo: 'gravada.srt' }))
    // O nome também está no diálogo: o cartão vem pelo id do "Editar".
    const card = () => document.getElementById('lib-editar-lib_v1').closest('.p-4')
    await waitFor(() => expect(within(card()).getByText('Com legenda')).toBeInTheDocument())
    expect(within(card()).queryByText('Sem legenda')).not.toBeInTheDocument()
    expect(dialog).toHaveTextContent('Legenda: gravada.srt, 2 falas.')
    expect(within(dialog).getByRole('button', { name: 'Remover legenda' })).toBeInTheDocument()

    // O "Fechar" do rodapé (o X do título também se chama "Fechar").
    const closeButtons = within(dialog).getAllByRole('button', { name: 'Fechar' })
    fireEvent.click(closeButtons[closeButtons.length - 1])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })
})
