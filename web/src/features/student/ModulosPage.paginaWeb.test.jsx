// Fase 4, AG9c: a unidade com página web no leitor do aluno (ModulosPage.jsx).
// [UC-MATERIAL-106] a unidade importada de uma apostila HTML rica abre a página isolada por
//   padrão; "Versão em texto" mostra a conversão; com ?busca= o leitor começa no texto; a
//   mensagem de progresso válida grava (lendo o progresso atual e mesclando, na chave da
//   unidade mostrada) e a pré-visualização não grava; o "Concluir unidade" usa a mesma fila
//   (lê o atual: não apaga a lista que a ponte acabou de gravar).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ModulosPage from './ModulosPage'
import { clearCourseContentCache, normalizeUnit, unitHasPaginaWeb } from './useCourseContent'
import { resetSchoolTimeZoneCache } from '../../components/ui/SaveStatus'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), preview: null, server: {} }))

vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post }, hasActiveSession: () => true }))
vi.mock('./useStudent', () => ({ useStudent: () => ({ email: 'ana@x.local', name: 'Ana', studentClass: '1DES', courseId: 'DES' }) }))
vi.mock('../../hooks/usePreview', () => ({ usePreview: () => mocks.preview }))
vi.mock('../../hooks/useApi', () => ({
  useApi: () => ({ data: { releasedItems: { Apostila_W: true, Apostila_T: true }, completedUnits: {} }, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))

const PAGE_FILE = { id: 'pw_Apostila_W', name: 'Resistores (página web)', path: '/uploads/ELE-sa1-apostila.pagina-web.zip', type: 'pagina-web', entrada: 'apostila.html', secoes: ['intro'], atividades: ['ohm-1'] }
const courseData = {
  Apostila_W: '# Resistores\n\nTexto convertido da página.',
  Apostila_T: '# Só texto\n\nUnidade comum.',
  courses: [{ id: 'DES', structure: [{ id: 'M1', name: 'Módulo 1', units: [
    { id: '1', name: 'Resistores', apostilaKey: 'Apostila_W', files: [PAGE_FILE] },
    { id: '2', name: 'Só texto', apostilaKey: 'Apostila_T', files: [] },
  ] }] }],
}

// O jsdom não monta o srcdoc do quadro de fora: o teste põe nele o iframe da página e avisa
// que ele carregou, como o navegador faria.
function loadWrapper(wrapper) {
  const inner = wrapper.contentDocument.createElement('iframe')
  inner.setAttribute('sandbox', 'allow-scripts')
  inner.setAttribute('data-pagina-web', '')
  wrapper.contentDocument.body.appendChild(inner)
  fireEvent.load(wrapper)
  return inner
}

function renderAt(path) {
  const router = createMemoryRouter([{ path: '/aluno/modulos', element: <ModulosPage /> }], { initialEntries: [path] })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  resetSchoolTimeZoneCache()
  clearCourseContentCache()
  mocks.preview = null
  mocks.server = { Apostila_T: true }
  Element.prototype.scrollIntoView = vi.fn()
  mocks.get.mockImplementation(async (url) => {
    if (url.startsWith('/api/data.js')) return `const courseData = ${JSON.stringify(courseData)};`
    if (url.startsWith('/api/student/annotations')) return { annotations: {} }
    if (url.startsWith('/api/forum')) return { comments: [] }
    if (url.startsWith('/api/pagina-web/acesso')) return { success: true, url: '/pagina-web/tok.sig/apostila.html', expiraEm: Date.now() + 1200000, secoes: ['intro'], atividades: ['ohm-1'] }
    if (url.startsWith('/api/student/progress')) return { success: true, completedUnits: { ...mocks.server } }
    return {}
  })
  mocks.post.mockImplementation(async (url, body) => {
    if (url === '/api/student/progress') mocks.server = { ...body.completedUnits }
    return {}
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const progressPosts = () => mocks.post.mock.calls.filter(([url]) => url === '/api/student/progress')

describe('[UC-MATERIAL-106] unidade com página web no leitor', () => {
  it('a marca vem de unit.files (type pagina-web ou nome .pagina-web.zip)', () => {
    expect(unitHasPaginaWeb({ files: [PAGE_FILE] })).toBe(true)
    expect(unitHasPaginaWeb({ files: [{ path: '/uploads/x.pagina-web.zip', name: 'x' }] })).toBe(true)
    expect(unitHasPaginaWeb({ files: [{ path: '/uploads/x.zip', name: 'x.zip', type: 'other' }] })).toBe(false)
    expect(unitHasPaginaWeb({ files: [{ path: 'https://fora/x.pagina-web.zip', type: 'pagina-web' }] })).toBe(false)
    expect(normalizeUnit({ id: 'M' }, { apostilaKey: 'A', files: [PAGE_FILE] }, 0).paginaWeb).toBe(true)
    expect(normalizeUnit({ id: 'M' }, { apostilaKey: 'A' }, 0)).not.toHaveProperty('paginaWeb')
  })

  it('abre a página por padrão; "Versão em texto" mostra a conversão e volta', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_W')
    const wrapper = await screen.findByTitle('Material interativo: Resistores')
    expect(wrapper.getAttribute('srcdoc')).toContain('<iframe sandbox="allow-scripts"')
    expect(loadWrapper(wrapper).getAttribute('src')).toBe(`${window.location.origin}/pagina-web/tok.sig/apostila.html`)
    expect(document.querySelector('article').hidden).toBe(true)
    // O sumário do computador (títulos da versão em texto) some com a página web.
    expect(document.querySelector('[data-leitor="web"]')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Anotar trechos' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Versão em texto' }))
    await waitFor(() => expect(document.querySelector('article').hidden).toBe(false))
    expect(document.querySelector('article').textContent).toContain('Texto convertido da página.')
    expect(document.querySelector('iframe')).toBeNull()
    expect(document.querySelector('[data-leitor]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Material interativo' }))
    expect(await screen.findByTitle('Material interativo: Resistores')).toBeTruthy()
  })

  it('com ?busca= começa no texto (o trecho achado pela Busca está nele)', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_W&busca=convertido')
    expect(await screen.findByRole('button', { name: 'Material interativo' })).toBeTruthy()
    expect(document.querySelector('iframe')).toBeNull()
    expect(document.querySelector('article mark')).toBeTruthy()
  })

  it('unidade sem página web continua só no texto, sem o botão', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_T')
    expect(await screen.findByText('Unidade comum.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Versão em texto' })).toBeNull()
    expect(document.querySelector('iframe')).toBeNull()
  })

  it('mensagem válida do iframe grava na chave da unidade mostrada, mesclando com o progresso atual', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_W')
    const wrapper = await screen.findByTitle('Material interativo: Resistores')
    const iframe = loadWrapper(wrapper)
    const parent = wrapper.contentWindow
    act(() => { parent.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { iclass: 'progresso', v: 1, tipo: 'atividade-concluida', id: 'ohm-1' } })) })
    await waitFor(() => expect(progressPosts()).toHaveLength(1))
    expect(progressPosts()[0][1]).toEqual({ email: 'ana@x.local', completedUnits: { Apostila_T: true, 'Apostila_W#itens': ['atividade:ohm-1'] } })
    // Outra janela e a mensagem que tenta escolher a chave: nada.
    act(() => { parent.dispatchEvent(new MessageEvent('message', { source: window, data: { iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim' } })) })
    act(() => { parent.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim', chave: 'Apostila_T' } })) })
    act(() => { parent.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim' } })) })
    await waitFor(() => expect(progressPosts()).toHaveLength(2))
    // Concluída: a companheira sai do mapa.
    expect(mocks.server).toEqual({ Apostila_T: true, Apostila_W: true })
  })

  it('"Marcar tópico como concluído" lê o progresso atual antes de gravar: não apaga a lista que a ponte gravou depois da tela carregar', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_T')
    expect(await screen.findByText('Unidade comum.')).toBeTruthy()
    // Outra aba (ou a ponte) gravou depois que a tela leu o progresso.
    mocks.server = { 'Apostila_W#itens': ['secao:intro'], Apostila_X: true }
    fireEvent.click(screen.getByRole('button', { name: 'Marcar tópico como concluído' }))
    await waitFor(() => expect(progressPosts()).toHaveLength(1))
    expect(mocks.server).toEqual({ 'Apostila_W#itens': ['secao:intro'], Apostila_X: true, Apostila_T: true })
  })

  it('na pré-visualização a página abre e nada é gravado', async () => {
    mocks.preview = { courseId: 'DES', studentClass: '1DES' }
    renderAt('/aluno/modulos?unidade=Apostila_W')
    const wrapper = await screen.findByTitle('Material interativo: Resistores')
    const iframe = loadWrapper(wrapper)
    act(() => { wrapper.contentWindow.dispatchEvent(new MessageEvent('message', { source: iframe.contentWindow, data: { iclass: 'progresso', v: 1, tipo: 'apostila-concluida', id: 'fim' } })) })
    await act(async () => {})
    expect(progressPosts()).toHaveLength(0)
    await waitFor(() => expect(screen.getByTestId('anunciador-polite')).toHaveTextContent('Pré-visualização: o progresso não é gravado.'))
  })
})
