import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import editorSource from './EditorPage.jsx?raw'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post, put: mocks.put } }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))
vi.mock('../../hooks/useAdminWorkspace', () => ({ useAdminWorkspace: () => ({ courseId: 'DES', courseName: 'Técnico em TI', className: '1DES' }) }))

import EditorPage from './EditorPage'
import { markdownToHtml } from '../../lib/contentMarkdown'

const STRUCTURE = [{ id: 'm1', title: 'Módulo 1', units: [{ apostilaKey: 'Apostila_Redes', name: 'Redes' }] }]
const APOSTILA = '# Redes\n\nTexto da aula sobre cabos.\n'

// A mesma regra do contrato-telas.test.js (nativeDialogCalls): chamada a confirm, prompt ou
// alert, com ou sem 'window.'.
const NATIVE_DIALOG_RE = /(^|[^\w.$])(window\.)?(confirm|prompt|alert)\s*\(/

let execCommand
let confirmSpy
let promptSpy

beforeEach(() => {
  window.scrollTo = vi.fn()
  Object.values(mocks.toast).forEach((fn) => fn.mockReset())
  for (const fn of [mocks.get, mocks.post, mocks.put]) fn.mockReset()
  mocks.get.mockImplementation(async (url) => {
    if (url === '/api/admin/course-summaries') return [{ id: 'DES', classes: [{ name: '1DES' }, { name: '2DES' }, { name: '3DES' }] }]
    if (url.startsWith('/api/admin/courses/DES/structure')) return { structure: STRUCTURE }
    if (url === '/Apostila_Redes.md') return APOSTILA
    throw Object.assign(new Error('não encontrado'), { status: 404 })
  })
  mocks.put.mockResolvedValue({ success: true, key: 'Apostila_Redes' })
  // O jsdom não tem execCommand: o teste registra o comando que o editor pediria ao navegador.
  execCommand = vi.fn(() => true)
  document.execCommand = execCommand
  confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => true)
  promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => 'https://caixa-do-navegador.local')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete document.execCommand
})

async function openApostila() {
  render(<EditorPage />)
  const select = await screen.findByRole('combobox', { name: 'Apostila' })
  await screen.findByRole('option', { name: 'Módulo 1 - Redes' })
  fireEvent.change(select, { target: { value: 'Apostila_Redes' } })
  await waitFor(() => expect(document.querySelector('.wysiwyg-editor')?.textContent).toContain('Texto da aula sobre cabos.'))
  return document.querySelector('.wysiwyg-editor')
}

function selectText(editor, text) {
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const index = node.data.indexOf(text)
    if (index < 0) continue
    const range = document.createRange()
    range.setStart(node, index)
    range.setEnd(node, index + text.length)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return range
  }
  throw new Error(`texto não encontrado: ${text}`)
}

function placeCaret(node, offset) {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}

// Fase 4, AG8a (UXI-09 do G4-S7): o Editor de conteúdo era a última tela com caixas do
// navegador (window.prompt no Link e window.confirm no "Todas as turmas do curso").
describe('[UC-CONFIRMACAO-002] Editor de conteúdo: link e confirmação nos diálogos da tela', () => {
  it('o código do EditorPage não chama window.confirm, window.prompt nem window.alert', () => {
    const lines = editorSource.split('\n')
      .map((line, index) => ({ line, number: index + 1 }))
      .filter(({ line }) => NATIVE_DIALOG_RE.test(line))
      .map(({ number, line }) => `${number}: ${line.trim()}`)
    expect(lines).toEqual([])
    expect(editorSource).toContain("from './EditorLinkDialog'")
    expect(editorSource).toContain("from '../../components/ui/ConfirmDialog'")
  })

  it('Link com texto selecionado abre o EditorLinkDialog e cria o link no trecho selecionado', async () => {
    const editor = await openApostila()
    selectText(editor, 'cabos')
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))

    const dialog = await screen.findByRole('dialog', { name: 'Inserir link' })
    expect(promptSpy).not.toHaveBeenCalled()
    expect(within(dialog).queryByRole('textbox', { name: /Texto do link/ })).toBeNull()
    // O foco no campo tira a seleção do editor; o diálogo guarda e devolve.
    window.getSelection().removeAllRanges()
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Endereço do link' }), { target: { value: 'www.exemplo.com.br/cabos' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inserir link' }))

    expect(execCommand).toHaveBeenCalledWith('createLink', false, 'https://www.exemplo.com.br/cabos')
    expect(window.getSelection().toString()).toBe('cabos')
    expect(editor.contains(window.getSelection().getRangeAt(0).commonAncestorContainer)).toBe(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('sem seleção pede o texto e insere o link onde estava o cursor; endereço inválido não chega ao editor', async () => {
    const editor = await openApostila()
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    placeCaret(paragraph.firstChild, 5)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))

    const dialog = await screen.findByRole('dialog', { name: 'Inserir link' })
    expect(dialog).toHaveAccessibleDescription('Nada estava selecionado no texto: o link entra onde o cursor estava.')
    const field = within(dialog).getByRole('textbox', { name: 'Endereço do link' })
    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inserir link' }))
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/não abre na apostila/)
    expect(execCommand).not.toHaveBeenCalled()

    fireEvent.change(field, { target: { value: '/uploads/tabela.pdf' } })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Texto do link (opcional)' }), { target: { value: 'Tabela <T568A>' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inserir link' }))
    expect(execCommand).toHaveBeenCalledWith('insertHTML', false, '<a href="/uploads/tabela.pdf">Tabela &lt;T568A&gt;</a>')
    const range = window.getSelection().getRangeAt(0)
    expect(range.startContainer).toBe(paragraph.firstChild)
    expect(range.startOffset).toBe(5)
    expect(promptSpy).not.toHaveBeenCalled()
  })

  it('cursor dentro de um link: o diálogo abre para editar com o endereço dele e troca o link inteiro', async () => {
    mocks.get.mockImplementation(async (url) => {
      if (url === '/api/admin/course-summaries') return [{ id: 'DES', classes: [{ name: '1DES' }] }]
      if (url.startsWith('/api/admin/courses/DES/structure')) return { structure: STRUCTURE }
      if (url === '/Apostila_Redes.md') return 'Veja a [norma de cabeamento](https://antigo.exemplo.com) antes. Texto da aula sobre cabos.\n'
      throw Object.assign(new Error('não encontrado'), { status: 404 })
    })
    const editor = await openApostila()
    const anchor = editor.querySelector('a')
    placeCaret(anchor.firstChild, 3)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))

    const dialog = await screen.findByRole('dialog', { name: 'Editar link' })
    const field = within(dialog).getByRole('textbox', { name: 'Endereço do link' })
    expect(field).toHaveValue('https://antigo.exemplo.com')
    fireEvent.change(field, { target: { value: 'https://novo.exemplo.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar link' }))
    expect(execCommand).toHaveBeenCalledWith('createLink', false, 'https://novo.exemplo.com')
    expect(window.getSelection().toString()).toBe('norma de cabeamento')
  })

  it('cursor fora do editor: o link com o texto vai para o fim da apostila', async () => {
    const editor = await openApostila()
    window.getSelection().removeAllRanges()
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Inserir link' })
    expect(dialog).toHaveAccessibleDescription('O cursor não estava no texto: o link entra no fim da apostila.')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Endereço do link' }), { target: { value: 'https://exemplo.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inserir link' }))
    expect(execCommand).toHaveBeenCalledWith('insertHTML', false, '<a href="https://exemplo.com">https://exemplo.com</a>')
    const range = window.getSelection().getRangeAt(0)
    expect(range.collapsed).toBe(true)
    expect(range.startContainer).toBe(editor)
    expect(range.startOffset).toBe(editor.childNodes.length)
  })

  it('Cancelar no diálogo do link não mexe no editor', async () => {
    const editor = await openApostila()
    selectText(editor, 'cabos')
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Inserir link' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(execCommand).not.toHaveBeenCalled()
    expect(promptSpy).not.toHaveBeenCalled()
  })

  it('salvar em todas as turmas pede confirmação no ConfirmDialog com as turmas; Cancelar não grava', async () => {
    await openApostila()
    fireEvent.change(screen.getByRole('combobox', { name: 'Aplicar alterações em' }), { target: { value: 'course' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))

    const dialog = await screen.findByRole('dialog', { name: 'Salvar em todas as turmas do curso?' })
    expect(dialog).toHaveTextContent('Esta alteração substituirá este recurso em: 1DES, 2DES, 3DES.')
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(mocks.put).not.toHaveBeenCalled()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus())

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mocks.put).not.toHaveBeenCalled()
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('confirmar grava no curso inteiro; erro aparece no diálogo, que fica aberto para tentar de novo', async () => {
    await openApostila()
    fireEvent.change(screen.getByRole('combobox', { name: 'Aplicar alterações em' }), { target: { value: 'course' } })
    mocks.put.mockRejectedValueOnce(new Error('Sem permissão para alterar o curso inteiro.'))
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    let dialog = await screen.findByRole('dialog', { name: 'Salvar em todas as turmas do curso?' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar em todas' })) })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Sem permissão para alterar o curso inteiro.')
    expect(mocks.toast.success).not.toHaveBeenCalled()

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar em todas' })) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mocks.put).toHaveBeenCalledTimes(2)
    const [url, body] = mocks.put.mock.calls[1]
    expect(url).toBe('/api/admin/material/Apostila_Redes')
    expect(body).toMatchObject({ courseId: 'DES', studentClass: '1DES', scope: 'course' })
    expect(body.markdownText).toContain('Texto da aula sobre cabos.')
    expect(mocks.toast.success).toHaveBeenCalledWith('Apostila salva')
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('na turma, Salvar grava direto, sem diálogo', async () => {
    await openApostila()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.put).toHaveBeenCalledWith('/api/admin/material/Apostila_Redes', expect.objectContaining({ scope: 'class', studentClass: '1DES' }))
    expect(mocks.toast.success).toHaveBeenCalledWith('Apostila salva')
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('criar material em todas as turmas pede confirmação no ConfirmDialog antes de criar', async () => {
    mocks.post.mockResolvedValue({ apostilaKey: 'Apostila_Redes' })
    render(<EditorPage />)
    await screen.findByRole('option', { name: 'Módulo 1 - Redes' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Aplicar alterações em' }), { target: { value: 'course' } })
    fireEvent.click(screen.getByRole('button', { name: 'Novo material' }))
    const createDialog = await screen.findByRole('dialog', { name: 'Novo material' })
    fireEvent.change(within(createDialog).getByRole('combobox', { name: 'Módulo' }), { target: { value: 'm1' } })
    fireEvent.change(within(createDialog).getByRole('textbox', { name: 'Nome da unidade' }), { target: { value: 'Fibra óptica' } })
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Criar' }))

    const confirm = await screen.findByRole('dialog', { name: 'Criar em todas as turmas do curso?' })
    expect(mocks.post).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Criar em todas' })) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/material/create', { courseId: 'DES', studentClass: '1DES', scope: 'course', moduleId: 'm1', unitName: 'Fibra óptica' })
    expect(mocks.toast.success).toHaveBeenCalledWith('Material criado')
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  it('criar em todas as turmas: erro ao criar fica no diálogo; criado, o diálogo fecha mesmo se a lista não recarregar', async () => {
    render(<EditorPage />)
    await screen.findByRole('option', { name: 'Módulo 1 - Redes' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Aplicar alterações em' }), { target: { value: 'course' } })
    fireEvent.click(screen.getByRole('button', { name: 'Novo material' }))
    const createDialog = await screen.findByRole('dialog', { name: 'Novo material' })
    fireEvent.change(within(createDialog).getByRole('combobox', { name: 'Módulo' }), { target: { value: 'm1' } })
    fireEvent.change(within(createDialog).getByRole('textbox', { name: 'Nome da unidade' }), { target: { value: 'Fibra óptica' } })
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Criar' }))
    const confirm = await screen.findByRole('dialog', { name: 'Criar em todas as turmas do curso?' })

    mocks.post.mockRejectedValueOnce(new Error('Já existe uma unidade com esse nome.'))
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Criar em todas' })) })
    expect(within(confirm).getByRole('alert')).toHaveTextContent('Já existe uma unidade com esse nome.')

    mocks.post.mockResolvedValueOnce({ apostilaKey: 'Apostila_Fibra' })
    const structureFails = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/admin/courses/DES/structure')) throw new Error('Servidor fora do ar.')
      return structureFails(url)
    })
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Criar em todas' })) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Criar em todas as turmas do curso?' })).toBeNull())
    expect(mocks.post).toHaveBeenCalledTimes(2)
    expect(mocks.toast.error).toHaveBeenCalledWith('Servidor fora do ar.')
  })
})

// Fase 4, AG8 (L4U e CRIT-10, D11 do G3): abrir e salvar no modo visual apagava tabelas, a
// linguagem do código e os <details> das apostilas.
const APOSTILA_RICA = [
  '# Redes',
  '',
  '| Camada | Protocolo |',
  '|:--|:-:|',
  '| Transporte | TCP |',
  '',
  '```python',
  'print("oi")',
  '```',
  '',
  '<details>',
  '<summary>Ver resposta</summary>',
  '',
  '**Resposta:** C) Nuvem.',
  '</details>',
  '',
  'Texto da aula sobre cabos.',
  '',
].join('\n')

function mockApostila(text) {
  mocks.get.mockImplementation(async (url) => {
    if (url === '/api/admin/course-summaries') return [{ id: 'DES', classes: [{ name: '1DES' }] }]
    if (url.startsWith('/api/admin/courses/DES/structure')) return { structure: STRUCTURE }
    if (url === '/Apostila_Redes.md') return text
    throw Object.assign(new Error('não encontrado'), { status: 404 })
  })
}

async function chooseApostila() {
  render(<EditorPage />)
  const select = await screen.findByRole('combobox', { name: 'Apostila' })
  await screen.findByRole('option', { name: 'Módulo 1 - Redes' })
  fireEvent.change(select, { target: { value: 'Apostila_Redes' } })
}

describe('[UC-CONTEUDO-005] Editor sem perda: tabela, código e <details> pelo modo visual', () => {
  it('abre no Visual e Salvar sem mexer grava o arquivo igual, letra por letra', async () => {
    mockApostila(APOSTILA_RICA)
    const editor = await openApostila()
    expect(editor.querySelector('table')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Visual' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/não preserva/)).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    expect(mocks.put.mock.calls[0][1].markdownText).toBe(APOSTILA_RICA)
  })

  it('mudar o texto no Visual e salvar mantém a tabela, a linguagem do código e o <details>', async () => {
    mockApostila(APOSTILA_RICA)
    const editor = await openApostila()
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    paragraph.textContent = 'Texto da aula sobre fibra.'
    fireEvent.input(editor)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    const saved = mocks.put.mock.calls[0][1].markdownText
    // Ajuste 2 do AG8: só o parágrafo mexido muda; a tabela ('|:--|:-:|'), o código e o
    // <details> ficam escritos como estavam no arquivo.
    expect(saved).toBe(APOSTILA_RICA.replace('Texto da aula sobre cabos.', 'Texto da aula sobre fibra.'))
    expect(saved).toContain('| Camada | Protocolo |\n|:--|:-:|\n| Transporte | TCP |')
    expect(saved).toContain('```python\nprint("oi")\n```')
    expect(saved).toContain('<details>\n<summary>Ver resposta</summary>\n\n**Resposta:** C) Nuvem.\n</details>')
    expect(saved).not.toContain('cabos')
  })

  it('passar do Visual para o Markdown sem mudar nada mostra o arquivo como ele é', async () => {
    mockApostila(APOSTILA_RICA)
    await openApostila()
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }))
    expect(screen.getByRole('button', { name: 'Markdown' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.getElementById('material-md')).toHaveValue(APOSTILA_RICA)
  })

  it('apostila que o Visual estragaria abre em Markdown, com o aviso e o Visual desligado', async () => {
    const text = '# Redes\n\n<!-- revisar com a coordenação -->\n\nCusta \\$x\\$ por hora.\n'
    mockApostila(text)
    await chooseApostila()
    const field = await waitFor(() => {
      const element = document.getElementById('material-md')
      expect(element).toHaveValue(text)
      return element
    })
    expect(document.querySelector('.wysiwyg-editor')).toBeNull()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Esta apostila tem partes que o editor visual ainda não preserva. Edite em Markdown.')
    expect(status).toHaveTextContent('comentário escondido (<!-- ... -->)')
    expect(status).toHaveTextContent('cifrão escrito com barra')
    const visual = screen.getByRole('button', { name: 'Visual' })
    expect(visual).toHaveAttribute('aria-disabled', 'true')
    expect(visual).toHaveAttribute('aria-pressed', 'false')
    expect(visual).toHaveAccessibleDescription(/não preserva/)
    fireEvent.click(visual)
    expect(document.querySelector('.wysiwyg-editor')).toBeNull()
    expect(field).toHaveValue(text)

    // Salvar em Markdown grava o texto como está.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    expect(mocks.put.mock.calls[0][1].markdownText).toBe(text)

    // Tirado o que o Visual não preserva, ele volta a ligar pouco depois de parar de digitar.
    fireEvent.change(field, { target: { value: '# Redes\n\nCusta 10 reais por hora.\n' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Visual' })).not.toHaveAttribute('aria-disabled'), { timeout: 3000 })
    expect(screen.queryByText(/não preserva/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Visual' }))
    await waitFor(() => expect(document.querySelector('.wysiwyg-editor')?.textContent).toContain('Custa 10 reais por hora.'))
  })

  it('no Markdown, escrever algo que o Visual não preserva desliga o Visual na hora de trocar', async () => {
    mockApostila(APOSTILA)
    await openApostila()
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }))
    fireEvent.change(document.getElementById('material-md'), { target: { value: '# Redes\n\n<iframe src="https://exemplo.com/v"></iframe>\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visual' }))
    expect(document.querySelector('.wysiwyg-editor')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('HTML que o editor visual não mostra (<iframe>)')
    expect(screen.getByRole('button', { name: 'Visual' })).toHaveAttribute('aria-disabled', 'true')

    // Corrigido o texto, o clique no Visual antes da pausa na digitação confere de novo e abre.
    fireEvent.change(document.getElementById('material-md'), { target: { value: '# Redes\n\nVídeo na Biblioteca.\n' } })
    fireEvent.click(screen.getByRole('button', { name: 'Visual' }))
    await waitFor(() => expect(document.querySelector('.wysiwyg-editor')?.textContent).toContain('Vídeo na Biblioteca.'))
    expect(screen.queryByText(/não preserva/)).toBeNull()
  })
})

// Achados do revisor do AG8 (rodada 1): o que o editor do navegador faz na tela.
describe('[UC-CONTEUDO-005] Editor sem perda: Enter no código, resposta aberta e parágrafo novo', () => {
  it('Enter dentro do bloco de código (o Chrome põe <br>) grava a linha nova separada', async () => {
    mockApostila(APOSTILA_RICA)
    const editor = await openApostila()
    const text = editor.querySelector('pre code').firstChild
    text.splitText('print("oi")'.length)
    text.after(document.createElement('br'), document.createTextNode('LINHA_NOVA = 1'))
    fireEvent.input(editor)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    expect(mocks.put.mock.calls[0][1].markdownText).toContain('```python\nprint("oi")\nLINHA_NOVA = 1\n```')
  })

  it('abrir o "Ver resposta" no editor e mudar outro texto não grava a resposta aberta para o aluno', async () => {
    mockApostila(APOSTILA_RICA)
    const editor = await openApostila()
    editor.querySelector('details').setAttribute('open', '')
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    paragraph.textContent = 'Texto da aula sobre fibra.'
    fireEvent.input(editor)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    const saved = mocks.put.mock.calls[0][1].markdownText
    expect(saved).toContain('<details>\n<summary>Ver resposta</summary>')
    expect(saved).not.toMatch(/<details open|data-iclass/)
    expect(saved).toContain('Texto da aula sobre fibra.')
  })

  it('ao entrar no editor, o Enter passa a abrir parágrafo (<p>), e não <div>', async () => {
    const editor = await openApostila()
    fireEvent.focusIn(editor)
    expect(execCommand).toHaveBeenCalledWith('defaultParagraphSeparator', false, 'p')
  })
})

// Achados do revisor do AG8a.
describe('[UC-CONFIRMACAO-002] Link do Editor: endereço com & e seleção que pega parte de um link', () => {
  it('link novo sem seleção: o & do endereço vai escapado no HTML (não vira entidade)', async () => {
    const editor = await openApostila()
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    placeCaret(paragraph.firstChild, 5)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Inserir link' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Endereço do link' }), { target: { value: 'https://exemplo.com/busca?q=redes&copy=1&lt=2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inserir link' }))
    const html = execCommand.mock.calls.find(([command]) => command === 'insertHTML')[2]
    expect(html).toBe('<a href="https://exemplo.com/busca?q=redes&amp;copy=1&amp;lt=2">https://exemplo.com/busca?q=redes&amp;copy=1&amp;lt=2</a>')
    const holder = document.createElement('div')
    holder.innerHTML = html
    expect(holder.querySelector('a').getAttribute('href')).toBe('https://exemplo.com/busca?q=redes&copy=1&lt=2')
  })

  it('seleção com o fim de um link e texto depois dele: edita o link inteiro, sem partir em dois', async () => {
    mockApostila('Veja a [norma de cabeamento](https://antigo.exemplo.com) antes da aula.\n')
    await chooseApostila()
    await waitFor(() => expect(document.querySelector('.wysiwyg-editor a')).not.toBeNull())
    const editor = document.querySelector('.wysiwyg-editor')
    const anchor = editor.querySelector('a')
    const after = anchor.nextSibling
    const range = document.createRange()
    range.setStart(anchor.firstChild, 'norma de '.length)
    range.setEnd(after, ' antes'.length)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))

    const dialog = await screen.findByRole('dialog', { name: 'Editar link' })
    expect(within(dialog).getByRole('textbox', { name: 'Endereço do link' })).toHaveValue('https://antigo.exemplo.com')
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Endereço do link' }), { target: { value: 'https://novo.exemplo.com' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar link' }))
    expect(execCommand).toHaveBeenCalledWith('createLink', false, 'https://novo.exemplo.com')
    expect(window.getSelection().toString()).toBe('norma de cabeamento antes')
  })

  it('seleção que começa antes de um link e termina dentro dele também pega o link inteiro', async () => {
    mockApostila('Veja a [norma de cabeamento](https://antigo.exemplo.com) antes da aula.\n')
    await chooseApostila()
    await waitFor(() => expect(document.querySelector('.wysiwyg-editor a')).not.toBeNull())
    const editor = document.querySelector('.wysiwyg-editor')
    const anchor = editor.querySelector('a')
    const range = document.createRange()
    range.setStart(anchor.previousSibling, 'Veja '.length)
    range.setEnd(anchor.firstChild, 'norma'.length)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    const dialog = await screen.findByRole('dialog', { name: 'Editar link' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar link' }))
    expect(execCommand).toHaveBeenCalledWith('createLink', false, 'https://antigo.exemplo.com')
    expect(window.getSelection().toString()).toBe('a norma de cabeamento')
  })
})

// Achados do revisor do AG8 (rodada 2).
describe('[UC-CONTEUDO-005] Editor sem perda: preço com fórmula de planilha e a forma do arquivo', () => {
  it('"R$ 10 ... =B2*C2*D2 ... R$ 30" escrito no Visual grava os * com barra (o aluno vê os asteriscos)', async () => {
    mockApostila(APOSTILA_RICA)
    const editor = await openApostila()
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    paragraph.textContent = 'Se custa R$ 10 a fórmula =B2*C2*D2 dá R$ 30.'
    fireEvent.input(editor)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar' })) })
    const saved = mocks.put.mock.calls[0][1].markdownText
    expect(saved).toContain('Se custa R$ 10 a fórmula =B2\\*C2\\*D2 dá R$ 30.')
    const leitor = new DOMParser().parseFromString(markdownToHtml(saved, { leitor: true }), 'text/html').body
    expect(leitor.textContent).toContain('=B2*C2*D2')
    expect(leitor.querySelector('em')).toBeNull()
  })

  it('passar do Visual para o Markdown depois de mudar um parágrafo mantém o resto escrito como no arquivo', async () => {
    const original = '# Redes\n\n*   cabo\n*   fibra\n\n![Topologia](imagens/topologia.svg)\n\nTexto da aula sobre cabos.\n'
    mockApostila(original)
    const editor = await openApostila()
    const paragraph = Array.from(editor.querySelectorAll('p')).find((p) => p.textContent.includes('cabos'))
    paragraph.textContent = 'Texto da aula sobre fibra.'
    fireEvent.input(editor)
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }))
    expect(document.getElementById('material-md')).toHaveValue(original.replace('cabos', 'fibra'))
  })

  it('o botão de itálico tem o nome com acento', async () => {
    mockApostila(APOSTILA_RICA)
    await openApostila()
    expect(screen.getByRole('button', { name: 'Itálico' })).toBeInTheDocument()
  })
})
