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
