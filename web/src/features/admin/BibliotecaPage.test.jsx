import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  auth: { accountRole: 'admin' },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../context/AuthProvider', () => ({ useAuth: () => ({ auth: mocks.auth }) }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'DES', courseName: 'Técnico em TI', className: '1DES' }) }))

import BibliotecaPage, { libraryDeleteConfirmation } from './BibliotecaPage'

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

beforeEach(() => {
  window.scrollTo = vi.fn()
  mocks.auth = { accountRole: 'admin' }
  Object.values(mocks.toast).forEach((fn) => fn.mockReset())
  mocks.get.mockReset()
  mocks.post.mockReset()
  mocks.get.mockImplementation(async (url) => {
    if (url.startsWith('/api/admin/library')) return LIBRARY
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
    expect(first).toHaveTextContent('O arquivo vai para a Lixeira: dá para recuperá-lo em Sistema > Lixeira')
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
    expect(dialog).toHaveTextContent('O material sai da biblioteca da turma 1DES. O arquivo vai para a Lixeira: dá para recuperá-lo em Sistema > Lixeira e depois adicioná-lo de novo à biblioteca.')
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

  it('professor sem "Executar manutenção" lê que o administrador recupera o arquivo na Lixeira', async () => {
    mocks.auth = { accountRole: 'professor' }
    render(<BibliotecaPage />)
    await screen.findByText('Lista da turma')
    fireEvent.click(within(cardOf('Lista da turma')).getByRole('button', { name: 'Excluir Lista da turma' }))
    expect(screen.getByRole('dialog', { name: 'Excluir “Lista da turma” desta turma?' }))
      .toHaveTextContent('O arquivo vai para a Lixeira: o administrador pode recuperá-lo em Sistema > Lixeira, e depois é só adicioná-lo de novo à biblioteca.')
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
    mocks.post.mockRejectedValueOnce(Object.assign(new Error('Arquivo excede o limite de 50 MB.'), { status: 400 }))
    await user.upload(input, fileOf('video.mp4', { size: 60 * 1024 * 1024, type: 'video/mp4' }))
    await user.click(screen.getByRole('button', { name: 'Adicionar à biblioteca' }))
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    await waitFor(() => expect(container.querySelector('#lib-file-erro')).toHaveTextContent('Arquivo excede o limite de 50 MB.'))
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
})
