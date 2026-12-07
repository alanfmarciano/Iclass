import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, RouterProvider, createMemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ModulosPage, { READING_SAVE_DELAY_MS } from './ModulosPage'
import { clearCourseContentCache } from './useCourseContent'
import { eagerImagesHtml, printSheetHtml, startsWithTitle } from './ApostilaImpressao'
import { unitNeighbors } from './leitor/NavegacaoUnidades'
import { loadReadingPosition, saveReadingPosition } from './leitor/readingPosition'
import { moduleAnchorFromHash, moduleAnchorId, moduleHref, moduleListId, unitHref } from './unitLinks'
import { sameUnitScreen } from './leitor/NotaDaUnidade'
import { resetSchoolTimeZoneCache } from '../../components/ui/SaveStatus'
import { markdownToHtml } from '../../lib/contentMarkdown'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), released: {}, preview: null }))

vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post }, hasActiveSession: () => true }))
vi.mock('./useStudent', () => ({ useStudent: () => ({ email: 'ana@x.local', name: 'Ana', studentClass: '1DES', courseId: 'DES' }) }))
vi.mock('../../hooks/useApi', () => ({
  useApi: () => ({ data: { releasedItems: mocks.released, completedUnits: {} }, loading: false, error: null, refetch: vi.fn() }),
}))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
// Pré-visualização como aluno: null (aluno de verdade), salvo nos testes que a ligam.
vi.mock('../../hooks/usePreview', () => ({ usePreview: () => mocks.preview }))

const courseData = {
  Apostila_DES_1: '# Unidade 1\n\nTexto da apostila.',
  Apostila_DES_2: '# Começo\n\nA rede local liga os computadores.\n\n## Endereços\n\nCada máquina da Rede tem um endereço IP. A **re**de da escola usa DHCP.',
  courses: [{ id: 'DES', structure: [{ id: 'M1', name: 'Módulo 1', units: [
    { id: '1', name: 'Introdução', apostilaKey: 'Apostila_DES_1' },
    { id: '2', name: 'Redes locais', apostilaKey: 'Apostila_DES_2' },
    { id: '3', name: 'Bloqueada', apostilaKey: 'Apostila_DES_3' },
  ] }] }],
}

function LocationProbe() {
  const location = useLocation()
  return <p data-testid="local">{`${location.pathname}${location.search}`}</p>
}

// Roteador de dados, como o do portal (createBrowserRouter no main.jsx): a guarda de saída
// do caderno da unidade (useBlocker, fase 4, AG4) só funciona com ele.
function renderAt(path) {
  const router = createMemoryRouter([
    { path: '/aluno/modulos', element: <><ModulosPage /><LocationProbe /></> },
  ], { initialEntries: [path] })
  return render(<RouterProvider router={router} />)
}

// O texto da unidade aparece no mesmo commit em que o leitor abre, mas os efeitos desse
// commit (o modo de impressão em <html data-impressao>, os ouvintes de beforeprint) rodam
// depois, numa tarefa do React. O findByText pode voltar antes dela: com a máquina
// ocupada, o teste da impressão via o data-impressao ainda vazio (instável na revisão do
// AG3). Esperar os efeitos é o que o navegador faz antes de o aluno conseguir apertar Ctrl+P.
async function readerEffectsDone() {
  await act(async () => {})
}

// O próximo quadro, pelo mesmo agendador que o leitor usa para seguir o alvo
// (followTargetWhileImagesLoad): o que ele agendou antes roda antes deste.
async function nextFrame() {
  await act(async () => {
    await new Promise((resolve) => {
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(() => resolve())
      else setTimeout(resolve, 0)
    })
  })
}

beforeEach(() => {
  resetSchoolTimeZoneCache()
  clearCourseContentCache()
  mocks.released = { Apostila_DES_1: true, Apostila_DES_2: true, Apostila_DES_3: false }
  mocks.preview = null
  Element.prototype.scrollIntoView = vi.fn()
  mocks.get.mockImplementation(async (url) => {
    if (url.startsWith('/api/data.js')) return `const courseData = ${JSON.stringify(courseData)};`
    if (url.startsWith('/api/student/annotations')) return { annotations: {} }
    if (url.startsWith('/api/forum')) return { comments: [] }
    return {}
  })
  mocks.post.mockResolvedValue({})
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Módulos do aluno · sessão nas chamadas da apostila', () => {
  it('[UC-SIGILO-001] anotações e comentários da unidade vão com a sessão do aluno (sem auth: false, que dava 401)', async () => {
    renderAt('/aluno/modulos')
    fireEvent.click(await screen.findByTitle('Introdução'))
    await waitFor(() => {
      expect(mocks.get.mock.calls.some(([url]) => url.startsWith('/api/student/annotations'))).toBe(true)
      expect(mocks.get.mock.calls.some(([url]) => url.startsWith('/api/forum'))).toBe(true)
    })
    const unitCalls = mocks.get.mock.calls.filter(([url]) => url.startsWith('/api/student/annotations') || url.startsWith('/api/forum'))
    unitCalls.forEach(([url, options]) => {
      expect(options?.auth, url).not.toBe(false)
    })
  })
})

// Fase 3, C16 (P5-S2; contrato C8 do P5): a unidade tem endereço próprio. O sino, a
// Início e a Busca levam direto à apostila; ?busca= marca o termo e rola até ele.
describe('[UC-BUSCA-003] Módulos do aluno · abrir a unidade pelo endereço', () => {
  it('?unidade= abre a apostila (também com outra caixa) e conta o acesso', async () => {
    renderAt('/aluno/modulos?unidade=apostila_des_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Voltar aos módulos' })).toBeInTheDocument()
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/track-access', expect.objectContaining({ key: 'Apostila_DES_1' })))
  })

  it('clicar na unidade muda o endereço; "Voltar aos módulos" volta à lista sem o parâmetro', async () => {
    renderAt('/aluno/modulos')
    fireEvent.click(await screen.findByTitle('Redes locais'))
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    expect(screen.getByTestId('local')).toHaveTextContent('/aluno/modulos?unidade=Apostila_DES_2')
    fireEvent.click(screen.getByRole('button', { name: 'Voltar aos módulos' }))
    expect(await screen.findByTitle('Introdução')).toBeInTheDocument()
    expect(screen.getByTestId('local').textContent).toBe('/aluno/modulos')
  })

  it('unidade bloqueada ou que não existe: aviso e a lista, sem abrir nada', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_3')
    expect(await screen.findByRole('alert')).toHaveTextContent('A unidade do link não está liberada para a sua turma')
    expect(screen.getByTitle('Introdução')).toBeInTheDocument()
    expect(mocks.get.mock.calls.some(([url]) => url.includes('Apostila_DES_3'))).toBe(false)
    cleanup()
    renderAt('/aluno/modulos?unidade=Apostila_NAO_EXISTE')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('?busca= marca o termo sem acento no texto (palavra quebrada pelo negrito também) e rola até o primeiro trecho da seção', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_2&busca=rede&secao=2')
    expect(await screen.findByText(/Destacando “rede” nesta unidade/)).toBeInTheDocument()
    // O aviso aparece no commit que abre o leitor; o markTerm roda num efeito depois dele
    // (instável com a máquina ocupada na revisão do AG3, como o teste da impressão).
    await readerEffectsDone()
    const article = document.querySelector('article')
    await waitFor(() => expect([...article.querySelectorAll('mark.busca-marca')].map((mark) => mark.textContent)).toEqual(['rede', 'Rede', 're', 'de']))
    // Seção 2 (Endereços): o primeiro trecho dela é "Rede", não o "rede" da seção 1.
    const current = article.querySelector('mark.busca-marca-atual')
    expect(current.textContent).toBe('Rede')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    expect(Element.prototype.scrollIntoView.mock.contexts[0]).toBe(current)
    // As anotações continuam contando os mesmos parágrafos.
    expect(article.textContent).toContain('A rede da escola usa DHCP.')

    fireEvent.click(screen.getByRole('button', { name: 'Tirar destaque' }))
    await waitFor(() => expect(article.querySelectorAll('mark').length).toBe(0))
    expect(screen.getByTestId('local')).toHaveTextContent('/aluno/modulos?unidade=Apostila_DES_2')
    expect(screen.getByTestId('local').textContent).not.toContain('busca=')
    expect(article.textContent).toContain('A rede da escola usa DHCP.')
  })

  it('termo que não está no texto: avisa e não marca nada', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_1&busca=roteador')
    expect(await screen.findByText('“roteador” não aparece no texto desta unidade.')).toBeInTheDocument()
    expect(document.querySelectorAll('article mark').length).toBe(0)
  })

  it('o leitor usa o data.js guardado: abrir de novo pelo endereço não baixa as apostilas outra vez', async () => {
    const view = renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    view.unmount()
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    await act(async () => {})
    expect(mocks.get.mock.calls.filter(([url]) => url.startsWith('/api/data.js'))).toHaveLength(1)
  })
})

// Fase 3, C17 (P5-S3; UXA-14, D25 do P5): imprimir ou salvar a apostila em PDF no próprio
// leitor. Antes não havia botão nem folha de impressão (o papel saía com menu, caderno e
// fórum, e as imagens que ainda não tinham aparecido na tela saíam em branco).
describe('[UC-CONTEUDO-002] Módulos do aluno · imprimir ou salvar a apostila em PDF', () => {
  afterEach(() => {
    delete courseData.courses[0].permitirImpressao
    delete courseData.courses[0].name
    delete document.documentElement.dataset.impressao
  })

  it('o botão chama window.print com a folha só da apostila (título, curso e texto; sem caderno, fórum nem destaque)', async () => {
    courseData.courses[0].name = 'Desenvolvimento de Sistemas'
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      renderAt('/aluno/modulos?unidade=Apostila_DES_2&busca=rede')
      expect(await screen.findByText(/Destacando “rede” nesta unidade/)).toBeInTheDocument()
      await readerEffectsDone()
      const sheet = screen.getByTestId('folha-impressao')
      // Fora da impressão a folha fica vazia (nada repetido na tela nem no leitor de tela).
      expect(sheet).toBeEmptyDOMElement()
      expect(sheet.parentElement).toBe(document.body)
      expect(sheet).toHaveAttribute('aria-hidden', 'true')
      expect(document.documentElement.dataset.impressao).toBeUndefined()

      fireEvent.click(screen.getByRole('button', { name: 'Imprimir ou salvar em PDF' }))
      await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
      expect(document.documentElement.dataset.impressao).toBe('apostila')
      expect(sheet.querySelector('h1.folha-impressao-titulo')).toHaveTextContent('Redes locais')
      expect(sheet).toHaveTextContent('Desenvolvimento de Sistemas · Módulo 1')
      expect(sheet).toHaveTextContent('A rede local liga os computadores.')
      expect(sheet).toHaveTextContent('Material de uso dos alunos de Desenvolvimento de Sistemas')
      expect(sheet).not.toHaveTextContent('Caderno desta unidade')
      expect(sheet).not.toHaveTextContent('Fórum da unidade')
      expect(sheet.querySelectorAll('mark').length).toBe(0)
      expect(sheet.querySelectorAll('textarea, button').length).toBe(0)

      // Fim da impressão: a folha esvazia e a página volta ao normal.
      act(() => { window.dispatchEvent(new Event('afterprint')) })
      expect(sheet).toBeEmptyDOMElement()
      expect(document.documentElement.dataset.impressao).toBeUndefined()
    } finally {
      print.mockRestore()
    }
  })

  it('Ctrl+P do navegador (beforeprint) também sai só com a apostila; voltar aos módulos tira a folha', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    await readerEffectsDone()
    act(() => { window.dispatchEvent(new Event('beforeprint')) })
    const sheet = screen.getByTestId('folha-impressao')
    expect(document.documentElement.dataset.impressao).toBe('apostila')
    expect(sheet).toHaveTextContent('Texto da apostila.')
    act(() => { window.dispatchEvent(new Event('afterprint')) })

    fireEvent.click(screen.getByRole('button', { name: 'Voltar aos módulos' }))
    await waitFor(() => expect(screen.queryByTestId('folha-impressao')).not.toBeInTheDocument())
    expect(document.documentElement.dataset.impressao).toBeUndefined()
    // Na lista de módulos o Ctrl+P não mexe em nada.
    act(() => { window.dispatchEvent(new Event('beforeprint')) })
    expect(document.documentElement.dataset.impressao).toBeUndefined()
  })

  it('curso com permitirImpressao false: sem botão, e a impressão sai só com "Impressão desativada pela escola."', async () => {
    courseData.courses[0].permitirImpressao = false
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    try {
      renderAt('/aluno/modulos?unidade=Apostila_DES_1')
      expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
      await readerEffectsDone()
      expect(screen.queryByRole('button', { name: 'Imprimir ou salvar em PDF' })).not.toBeInTheDocument()
      const sheet = screen.getByTestId('folha-impressao')
      expect(document.documentElement.dataset.impressao).toBe('bloqueada')
      expect(sheet).toHaveTextContent('Impressão desativada pela escola.')
      act(() => { window.dispatchEvent(new Event('beforeprint')) })
      expect(sheet).not.toHaveTextContent('Texto da apostila.')
      expect(document.documentElement.dataset.impressao).toBe('bloqueada')
      expect(print).not.toHaveBeenCalled()
    } finally {
      print.mockRestore()
    }
  })

  it('a folha carrega as imagens de uma vez (sem loading="lazy"), sem mexer no resto do HTML', () => {
    expect(eagerImagesHtml('<p>a</p><img src="/imagens/x.png" loading="lazy" decoding="async" alt="">'))
      .toBe('<p>a</p><img src="/imagens/x.png" decoding="async" alt="">')
    expect(eagerImagesHtml('<p>loading="lazy" no texto</p>')).toBe('<p>loading="lazy" no texto</p>')
    expect(eagerImagesHtml(null)).toBe('')
  })

  it('a apostila que já começa com o título da unidade não ganha o título repetido na folha', () => {
    expect(startsWithTitle('<h1>Redes  locais</h1><p>x</p>', 'redes locais')).toBe(true)
    expect(startsWithTitle('<p>x</p><h1>Redes locais</h1>', 'Redes locais')).toBe(false)
    expect(startsWithTitle('<h1>Começo</h1>', 'Redes locais')).toBe(false)
    expect(startsWithTitle('', 'Redes locais')).toBe(false)
  })
})

// Fase 4, AG2 (G3-S1; UXA-15, contrato C-G3-1): o leitor usa o modo leitor do
// markdownToHtml (tabela com rolagem própria, <pre> focável, sem style nem classes de
// fora) e a folha de impressão recebe o mesmo HTML, sem nada focável dentro do aria-hidden.
describe('[UC-LEITOR-002] Módulos do aluno · apostila no modo leitor', () => {
  const original = courseData.Apostila_DES_1
  afterEach(() => { courseData.Apostila_DES_1 = original })

  it('a tabela fica na região rolável com nome, o <pre> é focável e o style/classe de fora some; a folha leva a tabela sem tabindex', async () => {
    courseData.Apostila_DES_1 = [
      '# Unidade 1', '', 'Texto da apostila.', '',
      '| Comando | Para que serve |', '| --- | --- |', '| ping | Testa a rede |', '',
      '<p class="fixed inset-0" style="color:red">Aviso cru</p>', '',
      '```bash', 'ping 10.0.0.1', '```',
    ].join('\n')
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    const region = screen.getByRole('region', { name: 'Tabela 1: Comando' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region).toHaveClass('tabela-rolagem')
    const article = region.closest('article')
    expect(article.querySelector('pre')).toHaveAttribute('tabindex', '0')
    expect(article.querySelector('pre > code')).toHaveClass('language-bash')
    const aviso = screen.getByText('Aviso cru')
    expect(aviso).not.toHaveAttribute('style')
    expect(aviso).not.toHaveAttribute('class')

    act(() => { window.dispatchEvent(new Event('beforeprint')) })
    const sheet = screen.getByTestId('folha-impressao')
    expect(sheet.querySelector('.tabela-rolagem > table')).not.toBeNull()
    expect(sheet.querySelector('pre')).not.toBeNull()
    expect(sheet.querySelectorAll('[tabindex]')).toHaveLength(0)
    act(() => { window.dispatchEvent(new Event('afterprint')) })
    delete document.documentElement.dataset.impressao
  })

  it('printSheetHtml tira o tabindex e o carregamento tardio, e mantém o resto do HTML', () => {
    expect(printSheetHtml('<div class="tabela-rolagem" role="region" tabindex="0" aria-label="Tabela 1: A"><table><tbody><tr><td>1</td></tr></tbody></table></div><pre tabindex="0"><code>x</code></pre><img src="/imagens/x.png" loading="lazy" alt="">'))
      .toBe('<div class="tabela-rolagem" role="region" aria-label="Tabela 1: A"><table><tbody><tr><td>1</td></tr></tbody></table></div><pre><code>x</code></pre><img src="/imagens/x.png" alt="">')
    expect(printSheetHtml('')).toBe('')
    expect(printSheetHtml(null)).toBe('')
  })
})

// Fase 4, AG3 (G3-S2; UXA-11, D4 do G3): o leitor não tinha sumário, nem "Unidade X de Y",
// nem Anterior/Próxima; para ir à unidade seguinte o aluno voltava à lista.
describe('[UC-LEITOR-001] Módulos do aluno · sumário e Anterior/Próxima', () => {
  const original = courseData.Apostila_DES_2
  afterEach(() => { courseData.Apostila_DES_2 = original })

  it('"Nesta unidade" lista os h2 e h3; o clique rola até o título e põe o foco nele, sem mudar o endereço', async () => {
    courseData.Apostila_DES_2 = '# Redes locais\n\nComeço.\n\n## Endereços\n\nTexto.\n\n### Máscara\n\nMais.\n\n## Roteamento 🚦\n\nFim.'
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('Começo.')).toBeInTheDocument()
    // No celular um <details>, no computador um cartão (o CSS mostra só um dos dois).
    const mobile = screen.getByTestId('sumario-celular')
    expect(mobile.tagName).toBe('DETAILS')
    expect(mobile.open).toBe(false)
    // O <summary> leva o anel de foco da casa (regra :where(..., [tabindex]):focus-visible).
    expect(mobile.querySelector('summary')).toHaveAttribute('tabindex', '0')
    const desktop = screen.getByTestId('sumario-computador')
    const nav = within(desktop).getByRole('navigation', { name: 'Nesta unidade' })
    expect(within(nav).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Endereços', '#sec-enderecos'],
      ['Máscara', '#sec-mascara'],
      ['Roteamento 🚦', '#sec-roteamento'],
    ])
    Element.prototype.scrollIntoView.mockClear()
    fireEvent.click(within(nav).getByRole('link', { name: 'Máscara' }))
    const heading = screen.getByRole('heading', { name: 'Máscara' })
    expect(heading.id).toBe('sec-mascara')
    expect(document.activeElement).toBe(heading)
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(Element.prototype.scrollIntoView.mock.contexts).toContain(heading)
    expect(screen.getByTestId('local').textContent).toBe('/aluno/modulos?unidade=Apostila_DES_2')
    // O mesmo pelo <details> do celular.
    fireEvent.click(within(mobile).getByRole('link', { name: 'Endereços' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Endereços' }))
  })

  it('com menos de 3 títulos não há sumário', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    expect(screen.queryByTestId('sumario-celular')).not.toBeInTheDocument()
    expect(screen.queryByTestId('sumario-computador')).not.toBeInTheDocument()
  })

  it('"Unidade 1 de 3 · Módulo 1" e Próxima leva à próxima liberada; na última liberada, a bloqueada fica desativada', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    expect(screen.getByTestId('posicao-unidade')).toHaveTextContent('Unidade 1 de 3 · Módulo 1')
    expect(screen.queryByRole('link', { name: /^Anterior/ })).not.toBeInTheDocument()
    const next = screen.getByRole('link', { name: 'Próxima: Redes locais' })
    expect(next).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_2')

    fireEvent.click(next)
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    expect(screen.getByTestId('local').textContent).toBe('/aluno/modulos?unidade=Apostila_DES_2')
    const position = screen.getByTestId('posicao-unidade')
    expect(position).toHaveTextContent('Unidade 2 de 3 · Módulo 1')
    // Trocou de unidade pelo botão do fim: o foco volta ao topo do leitor.
    await waitFor(() => expect(document.activeElement).toBe(position))
    expect(screen.getByRole('link', { name: 'Anterior: Introdução' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_1')
    const blocked = screen.getByRole('button', { name: 'Próxima: Bloqueada, bloqueada pelo instrutor' })
    expect(blocked).toBeDisabled()
    expect(blocked).toHaveTextContent('Bloqueada pelo instrutor')
  })

  it('a unidade bloqueada no meio é pulada: Próxima vai para a liberada depois dela', async () => {
    mocks.released = { Apostila_DES_1: true, Apostila_DES_2: false, Apostila_DES_3: true }
    courseData.Apostila_DES_3 = '# Três\n\nTerceira apostila.'
    try {
      renderAt('/aluno/modulos?unidade=Apostila_DES_3')
      expect(await screen.findByText('Terceira apostila.')).toBeInTheDocument()
      expect(screen.getByTestId('posicao-unidade')).toHaveTextContent('Unidade 3 de 3')
      expect(screen.getByRole('link', { name: 'Anterior: Introdução' })).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: /^Próxima/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Próxima/ })).not.toBeInTheDocument()
    } finally {
      delete courseData.Apostila_DES_3
    }
  })

  it('unitNeighbors: pula as bloqueadas, chave repetida e unidade fora da lista', () => {
    const units = [{ key: 'A', title: 'A' }, { key: 'B', title: 'B' }, { key: 'C', title: 'C' }, { key: 'D', title: 'D' }]
    expect(unitNeighbors(units, { A: true, B: false, C: true, D: false }, 'A')).toMatchObject({ position: 1, total: 4, previous: null, next: { key: 'C' }, nextBlocked: null })
    expect(unitNeighbors(units, { A: true, B: false, C: true, D: false }, 'C')).toMatchObject({ position: 3, previous: { key: 'A' }, next: null, nextBlocked: { key: 'D' } })
    // A apostila repetida na estrutura conta uma vez: da D não se volta para a A.
    const repeated = [...units, { key: 'A', title: 'A de novo' }]
    expect(unitNeighbors(repeated, { A: true, B: true, C: true, D: true }, 'D')).toMatchObject({ position: 4, total: 4, next: null, nextBlocked: null })
    expect(unitNeighbors(repeated, { A: true, B: true, C: true, D: true }, 'A')).toMatchObject({ position: 1, next: { key: 'B' } })
    expect(unitNeighbors(units, {}, 'Z')).toMatchObject({ position: 0, previous: null, next: null })
  })
})

// Fase 4, AG3 (G3-S2; UXA-11 e UXA-18, D5 e D7 do G3, contratos C-G3-4 e C-G3-5): a posição
// de leitura não era guardada e o destaque do Caderno levava só à unidade, não ao
// parágrafo; com a apostila editada, a anotação caía no parágrafo errado.
describe('[UC-LEITOR-004] Módulos do aluno · posição de leitura e link até o parágrafo', () => {
  const original = courseData.Apostila_DES_2
  const EDITED = '# Começo\n\nParágrafo novo do professor.\n\nA rede local liga os computadores.\n\n## Endereços\n\nCada máquina da Rede tem um endereço IP.'
  afterEach(() => {
    courseData.Apostila_DES_2 = original
    localStorage.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const normalize = (text) => String(text).replace(/\s+/g, ' ').trim()

  function annotationsAre(map) {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url.startsWith('/api/student/annotations') ? { annotations: map } : base(url, options)))
  }

  it('unitHref leva &paragrafo=pN só com um id pN válido, junto dos parâmetros de antes', () => {
    expect(unitHref('Apostila_DES_2', { paragrafo: 'p12' })).toBe('/aluno/modulos?unidade=Apostila_DES_2&paragrafo=p12')
    expect(unitHref('Apostila_DES_2', { busca: 'rede', secao: 2, paragrafo: 'p3' })).toBe('/aluno/modulos?unidade=Apostila_DES_2&busca=rede&secao=2&paragrafo=p3')
    expect(unitHref('Apostila_DES_2', { paragrafo: 'geral' })).toBe('/aluno/modulos?unidade=Apostila_DES_2')
    expect(unitHref('Apostila_DES_2', { paragrafo: 'p0' })).toBe('/aluno/modulos?unidade=Apostila_DES_2')
    expect(unitHref('Apostila_DES_2')).toBe('/aluno/modulos?unidade=Apostila_DES_2')
  })

  it('?paragrafo=p2 rola até o parágrafo, põe o foco nele e marca por 2 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2&paragrafo=p2')
    const paragraph = await screen.findByText(/Cada máquina da/)
    await waitFor(() => expect(paragraph).toHaveClass('ring-2'))
    expect(document.activeElement).toBe(paragraph)
    expect(Element.prototype.scrollIntoView.mock.contexts).toContain(paragraph)
    expect(screen.queryByText(/Continuando de onde você parou/)).not.toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(2000) })
    expect(paragraph).not.toHaveClass('ring-2')
  })

  it('apostila editada: a anotação do p1 aparece no parágrafo que começa com o trecho, e o link do Caderno leva até ele', async () => {
    courseData.Apostila_DES_2 = EDITED
    annotationsAre({ p1: { highlightedText: 'A rede local liga os computadores.', note: 'cai na prova' } })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2&paragrafo=p1')
    const moved = await screen.findByText('A rede local liga os computadores.')
    await waitFor(() => expect(moved).toHaveClass('ring-2'))
    expect(moved).toHaveClass('bg-warning/10')
    const nowFirst = screen.getByText('Parágrafo novo do professor.')
    expect(nowFirst).not.toHaveClass('bg-warning/10')
    expect(screen.queryByText(/Trecho anotado não está mais/)).not.toBeInTheDocument()

    // Clicar no parágrafo deslocado edita a mesma anotação (p1), sem regravar nada antes.
    fireEvent.click(moved)
    const field = await screen.findByDisplayValue('cai na prova')
    fireEvent.change(field, { target: { value: 'cai na prova!' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/annotation', expect.objectContaining({ key: 'Apostila_DES_2', paragraphId: 'p1', note: 'cai na prova!' })))
  })

  it('anotação nova no parágrafo cujo pN guarda a anotação deslocada vai para um id livre (a antiga não some)', async () => {
    courseData.Apostila_DES_2 = EDITED
    annotationsAre({ p1: { highlightedText: 'A rede local liga os computadores.', note: 'cai na prova' } })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const moved = await screen.findByText('A rede local liga os computadores.')
    await waitFor(() => expect(moved).toHaveClass('bg-warning/10'))
    fireEvent.click(screen.getByText('Parágrafo novo do professor.'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'nova' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/annotation', expect.objectContaining({ paragraphId: 'p4', highlightedText: 'Parágrafo novo do professor.', note: 'nova' })))
    expect(mocks.post.mock.calls.some(([url, body]) => url === '/api/student/annotation' && body.paragraphId === 'p1')).toBe(false)
  })

  it('trecho que saiu da apostila: o link avisa "não está mais nesta versão" e o leitor diz que a anotação continua no Caderno', async () => {
    annotationsAre({ p2: { highlightedText: 'Texto que o professor apagou.', note: 'x' } })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2&paragrafo=p2')
    expect(await screen.findByText(/Trecho anotado não está mais nesta versão da apostila/)).toBeInTheDocument()
    expect(screen.getByText(/1 anotação sua não aparece nesta versão da apostila/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Caderno' })).toHaveAttribute('href', '/aluno/caderno')
    // Contraste no tema claro (revisão do AG3): sem text-primary no texto pequeno.
    expect(screen.getByRole('link', { name: 'Caderno' })).not.toHaveClass('text-primary')
    expect(document.querySelectorAll('article .ring-2')).toHaveLength(0)
  })

  // Fase 4, AG14 (pendência da F0): o rodapé usa o plural() comum (contrato C11), com o
  // número no jeito do Brasil e o verbo da frase seguinte no plural.
  it('[UC-TEXTO-003] várias anotações deslocadas: plural no rodapé, com milhar em ponto', async () => {
    const many = {}
    for (let i = 1; i <= 1234; i += 1) many[`p${i + 10}`] = { highlightedText: `Trecho apagado número ${i}.`, note: 'x' }
    annotationsAre(many)
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const footer = await screen.findByText(/anotações suas não aparecem nesta versão da apostila/)
    expect(normalize(footer.textContent)).toBe('1.234 anotações suas não aparecem nesta versão da apostila (o texto mudou). Elas continuam no Caderno.')
  })

  it('volta ao parágrafo onde o aluno parou neste aparelho; "Voltar ao início" apaga a posição', async () => {
    saveReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }, { paragrafo: 'p2', trecho: 'Cada máquina', secao: 'sec-enderecos' })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('Continuando de onde você parou.')).toBeInTheDocument()
    const paragraph = screen.getByText(/Cada máquina da/)
    expect(Element.prototype.scrollIntoView.mock.contexts).toContain(paragraph)

    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao início' }))
    expect(screen.queryByText('Continuando de onde você parou.')).not.toBeInTheDocument()
    expect(loadReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('posicao-unidade'))
  })

  it('o aviso de retomada fica preso no topo da área que rola, o alvo desce a altura dele, e o leitor de tela ouve o aviso', async () => {
    saveReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }, { paragrafo: 'p2', trecho: 'Cada máquina', secao: 'sec-enderecos' })
    // O alvo é rolado com o --leitor-topo já posto (scroll-margin-top do parágrafo).
    const offsets = []
    Element.prototype.scrollIntoView = vi.fn(function scrollIntoView() {
      offsets.push(this.closest('[data-testid="aviso-retomada"]') ? null : this.parentElement?.closest('.max-w-6xl')?.style.getPropertyValue('--leitor-topo'))
    })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const region = await screen.findByTestId('aviso-retomada')
    // A região viva já está na página antes do texto entrar (senão o leitor de tela não anuncia).
    expect(region).toHaveAttribute('role', 'status')
    expect(await within(region).findByText('Continuando de onde você parou.')).toBeInTheDocument()
    expect(region).toHaveClass('sticky', 'top-[var(--leitor-aviso-topo,0px)]')
    const paragraph = screen.getByText(/Cada máquina da/)
    const index = Element.prototype.scrollIntoView.mock.contexts.indexOf(paragraph)
    expect(index).toBeGreaterThanOrEqual(0)
    expect(offsets[index]).toMatch(/^\d+px$/)
    expect(paragraph.closest('article').className).toContain('[&_p]:scroll-mt-[var(--leitor-topo,0px)]')
    expect(paragraph.closest('article').className).toContain('[&_h2]:scroll-mt-[calc(var(--leitor-topo,0px)+1rem)]')

    // Fechar o aviso: a posição fica guardada, o aviso solta do topo e o foco vai ao primeiro
    // parágrafo à vista abaixo do aviso (o aluno pode ter ido a outra seção pelo sumário).
    region.getBoundingClientRect = () => ({ top: 80, bottom: 150, left: 0, right: 0, width: 0, height: 70 })
    const [first] = document.querySelectorAll('article p')
    first.getBoundingClientRect = () => ({ top: 60, bottom: 140, left: 0, right: 0, width: 0, height: 80 })
    paragraph.getBoundingClientRect = () => ({ top: 160, bottom: 260, left: 0, right: 0, width: 0, height: 100 })
    fireEvent.click(within(region).getByRole('button', { name: 'Fechar aviso' }))
    expect(screen.queryByText('Continuando de onde você parou.')).not.toBeInTheDocument()
    expect(screen.getByTestId('aviso-retomada')).not.toHaveClass('sticky')
    expect(paragraph.closest('.max-w-6xl').style.getPropertyValue('--leitor-topo')).toBe('')
    expect(paragraph.closest('.max-w-6xl').style.getPropertyValue('--leitor-aviso-topo')).toBe('')
    expect(document.activeElement).toBe(paragraph)
    expect(loadReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' })).toMatchObject({ paragrafo: 'p2' })
  })

  it('rolar até depois do texto (Próxima, Caderno, Fórum) guarda o último parágrafo, não apaga a posição', async () => {
    const target = { email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const last = await screen.findByText(/Cada máquina da/)
    saveReadingPosition(target, { paragrafo: 'p1', trecho: 'A rede local' })
    // Todos os parágrafos já passaram do topo da tela.
    document.querySelectorAll('article p, article li, article blockquote').forEach((node) => {
      node.getBoundingClientRect = () => ({ top: -900, bottom: -800, left: 0, right: 0, width: 0, height: 100 })
    })
    fireEvent.scroll(window)
    await waitFor(() => expect(loadReadingPosition(target)).toMatchObject({ paragrafo: 'p2', trecho: normalize(last.textContent).slice(0, 120) }))
  })

  it('a posição retomada segue o parágrafo enquanto as figuras acima dele carregam, até o aluno rolar', async () => {
    courseData.Apostila_DES_2 = '# Começo\n\n![Figura 1](imagens/f1.png)\n\nA rede local liga os computadores.\n\n![Figura 2](imagens/f2.png)\n\n## Endereços\n\nCada máquina da Rede tem um endereço IP.'
    saveReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }, { paragrafo: 'p4', trecho: 'Cada máquina' })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('Continuando de onde você parou.')).toBeInTheDocument()
    const paragraph = screen.getByText(/Cada máquina da/)
    const calls = () => Element.prototype.scrollIntoView.mock.contexts.filter((el) => el === paragraph).length
    const before = calls()
    expect(before).toBeGreaterThan(0)
    const [f1, f2] = document.querySelectorAll('article img')
    act(() => { f1.dispatchEvent(new Event('load')) })
    await waitFor(() => expect(calls()).toBe(before + 1))
    // O aluno rolou: a figura que chega depois não puxa mais a página.
    act(() => { window.dispatchEvent(new Event('wheel')) })
    act(() => { f2.dispatchEvent(new Event('load')) })
    // Espera o quadro em que o leitor rolaria de novo (o seguir agenda a rolagem no próximo
    // quadro, ou num setTimeout 0 sem requestAnimationFrame): o nosso vem depois dele.
    await nextFrame()
    expect(calls()).toBe(before + 1)
  })

  // Pendência do AG3 (fase4-pre, AGpend): a posição recuava um parágrafo a cada vez que o
  // aluno reabria a unidade sem rolar (no celular, p20, p19, p18...): a rolagem da retomada
  // gravava o parágrafo de antes, que fica por baixo do aviso preso no topo.
  it('reabrir a unidade 3 vezes sem rolar mantém a posição; a rolagem do aluno conta a partir de baixo do aviso', async () => {
    courseData.Apostila_DES_2 = '# Começo\n\nPrimeiro parágrafo.\n\nSegundo parágrafo.\n\nTerceiro parágrafo, onde o aluno parou.\n\nQuarto parágrafo.'
    const target = { email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }
    saveReadingPosition(target, { paragrafo: 'p3', trecho: 'Terceiro parágrafo' })
    // jsdom não faz layout: o aviso preso cobre de 0 a 70 px; a retomada põe o p3 8 px
    // abaixo dele e o p2 fica por baixo do aviso.
    const layout = (shift = 0) => {
      const rect = (top, bottom) => () => ({ top: top + shift, bottom: bottom + shift, left: 0, right: 0, width: 0, height: bottom - top })
      screen.getByTestId('aviso-retomada').getBoundingClientRect = () => ({ top: 0, bottom: 70, left: 0, right: 0, width: 0, height: 70 })
      const [p1, p2, p3, p4] = document.querySelectorAll('article p')
      p1.getBoundingClientRect = rect(-300, -200)
      p2.getBoundingClientRect = rect(10, 60)
      p3.getBoundingClientRect = rect(78, 130)
      p4.getBoundingClientRect = rect(140, 200)
    }
    for (let vez = 1; vez <= 3; vez += 1) {
      renderAt('/aluno/modulos?unidade=Apostila_DES_2')
      expect(await screen.findByText('Continuando de onde você parou.')).toBeInTheDocument()
      expect(Element.prototype.scrollIntoView.mock.contexts).toContain(screen.getByText(/^Terceiro parágrafo/))
      layout()
      // Relógio falso só depois de abrir: a espera de 400 ms é contada só pelo teste.
      vi.useFakeTimers()
      // A rolagem da retomada (do leitor, não do aluno) chega como evento de rolagem.
      act(() => { window.dispatchEvent(new Event('scroll')) })
      act(() => { vi.advanceTimersByTime(READING_SAVE_DELAY_MS) })
      expect(loadReadingPosition(target), `reabertura ${vez}`).toMatchObject({ paragrafo: 'p3' })
      vi.useRealTimers()
      if (vez < 3) cleanup()
    }

    // O aluno rola um pouco (roda do mouse): o p3 sobe para baixo do aviso, e a posição vai
    // para o p4, o primeiro à vista abaixo do aviso (pelo topo da área seria o p3).
    vi.useFakeTimers()
    act(() => { window.dispatchEvent(new Event('wheel')) })
    layout(-60)
    act(() => { window.dispatchEvent(new Event('scroll')) })
    act(() => { vi.advanceTimersByTime(READING_SAVE_DELAY_MS) })
    expect(loadReadingPosition(target)).toMatchObject({ paragrafo: 'p4' })
  })

  it('sem posição guardada o leitor começa do topo; ?busca= e ?paragrafo= não retomam a posição', async () => {
    saveReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }, { paragrafo: 'p2', trecho: 'Cada máquina' })
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    expect(screen.queryByText('Continuando de onde você parou.')).not.toBeInTheDocument()
    cleanup()
    renderAt('/aluno/modulos?unidade=Apostila_DES_2&busca=rede')
    expect(await screen.findByText(/Destacando “rede”/)).toBeInTheDocument()
    expect(screen.queryByText('Continuando de onde você parou.')).not.toBeInTheDocument()
  })

  it('a rolagem grava a posição depois de parar (400 ms); localStorage que lança não quebra o leitor', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const paragraph = await screen.findByText(/Cada máquina da/)
    // Relógio falso só depois de abrir: a espera de 400 ms é contada só pelo teste.
    vi.useFakeTimers()
    const article = paragraph.closest('article')
    Array.from(article.querySelectorAll('p, h1, h2')).forEach((el) => {
      const top = el === paragraph ? 10 : el.tagName === 'H2' ? -60 : -300
      el.getBoundingClientRect = () => ({ top, bottom: top + 40, left: 0, right: 0, width: 0, height: 40 })
    })
    act(() => { document.querySelector('main, body').dispatchEvent(new Event('scroll')) })
    act(() => { vi.advanceTimersByTime(399) })
    expect(loadReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' })).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(loadReadingPosition({ email: 'ana@x.local', courseId: 'DES', unitKey: 'Apostila_DES_2' })).toMatchObject({ paragrafo: 'p2', secao: 'sec-enderecos' })
    cleanup()
    vi.useRealTimers()

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('SecurityError') })
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    expect(screen.queryByText('Continuando de onde você parou.')).not.toBeInTheDocument()
    act(() => { window.dispatchEvent(new Event('scroll')) })
  })
})

// Fase 4, AG4 (G3-S3; UXA-18, D6 do G3, contrato M-GUARDA): o "Caderno desta unidade" só
// gravava pelo botão "Salvar", e a nota era uma só para o leitor inteiro: trocar de unidade
// descartava o texto (ou, salvando depois da troca, gravava na unidade errada). Agora a nota
// é da unidade em que foi digitada (NotaDaUnidade com key), grava sozinha e a troca de
// unidade grava antes.
describe('[UC-CADERNO-003] Módulos do aluno · caderno da unidade salva sozinho', () => {
  const NOTES = { Apostila_DES_1: 'nota guardada da unidade 1', Apostila_DES_2: 'nota guardada da unidade 2' }
  const notesSaved = () => mocks.post.mock.calls.filter(([url]) => url === '/api/student/notes/save')

  beforeEach(() => {
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/student/notes/get') return { note: NOTES[body.moduleKey] || '' }
      return { success: true }
    })
  })
  afterEach(() => { vi.useRealTimers() })

  async function openUnitNote(path, text) {
    renderAt(path)
    const field = await screen.findByRole('textbox', { name: 'Caderno desta unidade' })
    await waitFor(() => expect(field).toHaveValue(text))
    return field
  }

  it('a nota digitada na unidade A e trocada para B antes de 1,5 s grava em A, nunca em B, e B mostra a nota dela', async () => {
    const field = await openUnitNote('/aluno/modulos?unidade=Apostila_DES_1', 'nota guardada da unidade 1')
    vi.useFakeTimers()
    fireEvent.change(field, { target: { value: 'nota guardada da unidade 1 + revisar' } })
    act(() => { vi.advanceTimersByTime(500) })
    expect(notesSaved()).toHaveLength(0)
    fireEvent.click(screen.getByRole('link', { name: 'Próxima: Redes locais' }))
    await act(async () => {})
    await act(async () => {})
    expect(notesSaved()).toEqual([['/api/student/notes/save', { email: 'ana@x.local', moduleKey: 'Apostila_DES_1', note: 'nota guardada da unidade 1 + revisar' }, { timeoutMs: 15000 }]])
    vi.useRealTimers()
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    const fieldB = screen.getByRole('textbox', { name: 'Caderno desta unidade' })
    await waitFor(() => expect(fieldB).toHaveValue('nota guardada da unidade 2'))
    expect(screen.queryByRole('dialog')).toBeNull()
    // A nota lida de B não volta ao servidor e nada de A é gravado em B.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
    expect(notesSaved().filter(([, body]) => body.moduleKey === 'Apostila_DES_2')).toEqual([])
    expect(notesSaved()).toHaveLength(1)
  })

  it('sem a guarda (troca de unidade fora do roteador de dados), a nota que sai da tela vai com keepalive para a unidade em que foi digitada', async () => {
    render(<MemoryRouter initialEntries={['/aluno/modulos?unidade=Apostila_DES_1']}><ModulosPage /></MemoryRouter>)
    const field = await screen.findByRole('textbox', { name: 'Caderno desta unidade' })
    await waitFor(() => expect(field).toHaveValue('nota guardada da unidade 1'))
    fireEvent.change(field, { target: { value: 'escrevi e troquei' } })
    fireEvent.click(screen.getByRole('link', { name: 'Próxima: Redes locais' }))
    expect(await screen.findByText('A rede local liga os computadores.')).toBeInTheDocument()
    expect(notesSaved()[0]).toEqual(['/api/student/notes/save', { email: 'ana@x.local', moduleKey: 'Apostila_DES_1', note: 'escrevi e troquei' }, { keepalive: true }])
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Caderno desta unidade' })).toHaveValue('nota guardada da unidade 2'))
    expect(notesSaved().some(([, body]) => body.moduleKey === 'Apostila_DES_2')).toBe(false)
  })

  it('grava sozinho 1,5 s depois da última tecla e mostra "Salvo às"; "Salvar agora" grava na hora', async () => {
    const field = await openUnitNote('/aluno/modulos?unidade=Apostila_DES_2', 'nota guardada da unidade 2')
    expect(screen.getByText('Salvo sozinho enquanto você escreve.').closest('[role="status"]')).toBeTruthy()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T17:32:00Z'))
    fireEvent.change(field, { target: { value: 'endereços IP' } })
    expect(screen.getByText('Salvando…')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(1500) })
    await act(async () => {})
    expect(notesSaved()).toHaveLength(1)
    expect(notesSaved()[0][1]).toEqual({ email: 'ana@x.local', moduleKey: 'Apostila_DES_2', note: 'endereços IP' })
    expect(screen.getByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'endereços IP e máscara' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar agora' }))
    await act(async () => {})
    expect(notesSaved()).toHaveLength(2)
    expect(notesSaved()[1][1].note).toBe('endereços IP e máscara')
  })

  it('voltar aos módulos com o servidor fora do ar: o diálogo pergunta e "Continuar aqui" mantém a unidade e o texto', async () => {
    const field = await openUnitNote('/aluno/modulos?unidade=Apostila_DES_1', 'nota guardada da unidade 1')
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/student/notes/get') return { note: NOTES[body.moduleKey] || '' }
      if (url === '/api/student/notes/save') throw Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true })
      return { success: true }
    })
    fireEvent.change(field, { target: { value: 'não pode sumir' } })
    fireEvent.click(screen.getByRole('button', { name: 'Voltar aos módulos' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('local').textContent).toBe('/aluno/modulos?unidade=Apostila_DES_1')
    expect(screen.getByRole('textbox', { name: 'Caderno desta unidade' })).toHaveValue('não pode sumir')
    expect(screen.getByText(/Não foi possível salvar: sem conexão com o servidor/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument()
  })

  // Revisão do AG4: "Tirar destaque" só troca o ?busca= e continua na mesma unidade; antes
  // a guarda tratava isso como saída e, com o servidor fora do ar, perguntava "Você tem
  // anotações não salvas".
  it('"Tirar destaque" com a nota pendente e o servidor fora do ar não abre o diálogo nem grava antes', async () => {
    const field = await openUnitNote('/aluno/modulos?unidade=Apostila_DES_2&busca=rede', 'nota guardada da unidade 2')
    mocks.post.mockImplementation(async (url, body) => {
      if (url === '/api/student/notes/get') return { note: NOTES[body.moduleKey] || '' }
      if (url === '/api/student/notes/save') throw Object.assign(new Error('Sem conexão com o servidor do IClass.'), { status: 0, network: true })
      return { success: true }
    })
    fireEvent.change(field, { target: { value: 'nota com destaque' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tirar destaque' }))
    await waitFor(() => expect(screen.getByTestId('local').textContent).toBe('/aluno/modulos?unidade=Apostila_DES_2'))
    // O leitor já mostra a unidade sem o destaque (a troca do endereço terminou) e os
    // efeitos dessa tela rodaram: uma guarda que gravasse antes ou abrisse o diálogo já
    // teria feito isso.
    await waitFor(() => expect(screen.queryByText(/Destacando/)).toBeNull())
    await readerEffectsDone()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(notesSaved()).toHaveLength(0)
    expect(screen.getByRole('textbox', { name: 'Caderno desta unidade' })).toHaveValue('nota com destaque')
  })

  it('sameUnitScreen: mesma unidade (também com outra caixa) é a mesma tela; outra unidade, a lista ou outra página não', () => {
    const at = (search, pathname = '/aluno/modulos') => ({ pathname, search })
    const here = at('?unidade=Apostila_DES_2&busca=rede')
    expect(sameUnitScreen('Apostila_DES_2', here, at('?unidade=Apostila_DES_2'))).toBe(true)
    expect(sameUnitScreen('Apostila_DES_2', here, at('?unidade=apostila_des_2&paragrafo=p3'))).toBe(true)
    expect(sameUnitScreen('Apostila_DES_2', here, at('?unidade=Apostila_DES_3'))).toBe(false)
    expect(sameUnitScreen('Apostila_DES_2', here, at(''))).toBe(false)
    expect(sameUnitScreen('Apostila_DES_2', here, at('?unidade=Apostila_DES_2', '/aluno/caderno'))).toBe(false)
    expect(sameUnitScreen('', here, at('?unidade='))).toBe(false)
  })

  // Revisão do AG4 (contrato C-G3-3): o "Salvo às" do leitor sai no fuso da escola, não no
  // do aparelho (antes o leitor não passava fuso nenhum).
  it('"Salvo às" do caderno da unidade sai no fuso da escola (/api/settings/public)', async () => {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url === '/api/settings/public' ? { timezone: 'Asia/Tokyo' } : base(url, options)))
    const field = await openUnitNote('/aluno/modulos?unidade=Apostila_DES_2', 'nota guardada da unidade 2')
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/api/settings/public', { auth: false }))
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T17:32:00Z'))
    fireEvent.change(field, { target: { value: 'fuso da escola' } })
    act(() => { vi.advanceTimersByTime(1500) })
    await act(async () => {})
    // 17:32 UTC é 02:32 em Tóquio (e 17:32 no relógio UTC do aparelho de teste).
    expect(screen.getByText('Salvo às 02:32.')).toBeInTheDocument()
  })
})

// Fase 4, AG5 (G3-S4; UXA-10, D8 do G3): anotar só funcionava com o mouse (onclick no <p>
// sem tabindex) e as lixeiras do fórum eram botões só com o ícone (axe button-name).
describe('[UC-LEITOR-005] Módulos do aluno · anotar trechos pelo teclado e lixeiras do fórum com nome', () => {
  const original = courseData.Apostila_DES_1
  const KEYBOARD = [
    '# Unidade 1',
    '',
    'Texto da apostila para anotar pelo teclado.',
    '',
    'Veja o [manual da rede](https://exemplo.local/manual) e a [**abertura**](#unidade-1) antes da aula.',
    '',
    '> Citação importante da aula.',
    '',
    '- Primeiro item',
    '  - Item de dentro',
    '- Segundo item',
  ].join('\n')
  beforeEach(() => { courseData.Apostila_DES_1 = KEYBOARD })
  afterEach(() => { courseData.Apostila_DES_1 = original })

  function annotationsAre(map) {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url.startsWith('/api/student/annotations') ? { annotations: map } : base(url, options)))
  }

  async function openKeyboardUnit(path = '/aluno/modulos?unidade=Apostila_DES_1') {
    renderAt(path)
    await screen.findByText('Texto da apostila para anotar pelo teclado.')
    await readerEffectsDone()
    const article = document.querySelector('article')
    // O leitor pinta os trechos (data-para-id) depois que as anotações chegam.
    await waitFor(() => expect(article.querySelector('[data-para-id="p1"]')).not.toBeNull())
    return article
  }

  const parts = (article) => ({
    plain: within(article).getByText('Texto da apostila para anotar pelo teclado.'),
    withLink: within(article).getByText(/antes da aula\./),
    quote: article.querySelector('blockquote'),
    quoteParagraph: article.querySelector('blockquote p'),
    firstItem: article.querySelector('ul > li'),
    innerItem: article.querySelector('ul ul > li'),
    secondItem: article.querySelectorAll('article > ul > li')[1],
  })

  it('o botão "Anotar trechos" (aria-pressed) põe os trechos de fora no Tab e tira ao desligar; desligado nenhum parágrafo é focável', async () => {
    const article = await openKeyboardUnit()
    const toggle = screen.getByRole('button', { name: 'Anotar trechos' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(article.querySelectorAll('[tabindex], [role="button"]')).toHaveLength(0)

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/Anotar trechos ligado: o Tab passa pelos trechos do texto/)).toBeInTheDocument()
    const p = parts(article)
    await waitFor(() => expect(p.plain).toHaveAttribute('tabindex', '0'))
    // Parágrafo e citação sem nada focável dentro: botão com o início do texto no nome.
    expect(p.plain).toHaveAttribute('role', 'button')
    expect(within(article).getByRole('button', { name: 'Anotar: Texto da apostila para anotar pelo teclado.' })).toBe(p.plain)
    expect(within(article).getByRole('button', { name: 'Anotar: Citação importante da aula.' })).toBe(p.quote)
    // O parágrafo dentro da citação e o item de dentro não entram (o clique abre o de fora).
    expect(p.quoteParagraph).not.toHaveAttribute('tabindex')
    expect(p.innerItem).not.toHaveAttribute('tabindex')
    // Com link dentro (botão com link dentro reprova no axe) e item de lista (role=button no
    // li quebra a lista): ficam com o papel deles, no Tab, com a dica lida pelo leitor de tela.
    for (const node of [p.withLink, p.firstItem, p.secondItem]) {
      expect(node).toHaveAttribute('tabindex', '0')
      expect(node).not.toHaveAttribute('role')
      expect(node).toHaveAttribute('aria-describedby', 'anotar-trecho-dica')
    }
    expect(document.getElementById('anotar-trecho-dica')).toHaveTextContent('Trecho para anotar. Enter ou Espaço abre a anotação.')
    expect(within(p.withLink).getByRole('link', { name: 'manual da rede' })).toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => expect(article.querySelectorAll('[tabindex], [role="button"], [aria-describedby], [aria-label]')).toHaveLength(0))
    expect(screen.queryByText(/Anotar trechos ligado/)).not.toBeInTheDocument()
  })

  it('Enter abre a anotação do trecho focado; Espaço abre ao soltar e não rola; tecla vinda do link dentro do trecho não abre', async () => {
    const article = await openKeyboardUnit()
    fireEvent.click(screen.getByRole('button', { name: 'Anotar trechos' }))
    const p = parts(article)
    await waitFor(() => expect(p.plain).toHaveAttribute('tabindex', '0'))

    p.plain.focus()
    fireEvent.keyDown(p.plain, { key: 'Enter' })
    let dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    expect(dialog).toHaveTextContent('Texto da apostila para anotar pelo teclado.')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Rever no fim de semana.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/annotation', expect.objectContaining({ key: 'Apostila_DES_1', paragraphId: 'p1', highlightedText: 'Texto da apostila para anotar pelo teclado.', note: 'Rever no fim de semana.' })))

    // Espaço: o apertar não abre (e não deixa a página rolar); o soltar abre.
    const down = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    p.quote.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.keyUp(p.quote, { key: ' ' })
    dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    expect(dialog).toHaveTextContent('Citação importante da aula.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Item de lista também abre (o do item de fora, com o texto do de dentro junto).
    fireEvent.keyDown(p.secondItem, { key: 'Enter' })
    dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    expect(dialog).toHaveTextContent('Segundo item')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Enter no link dentro do trecho é do link; Ctrl+Enter e a tecla repetida também não abrem.
    const link = within(p.withLink).getByRole('link', { name: 'manual da rede' })
    const onLink = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    link.dispatchEvent(onLink)
    expect(onLink.defaultPrevented).toBe(false)
    fireEvent.keyDown(p.withLink, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(p.withLink, { key: 'Enter', repeat: true })
    fireEvent.keyUp(link, { key: ' ' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Desligado, Enter no parágrafo não faz nada (e ele nem recebe o foco pelo Tab).
    fireEvent.click(screen.getByRole('button', { name: 'Anotar trechos' }))
    await waitFor(() => expect(p.plain).not.toHaveAttribute('tabindex'))
    fireEvent.keyDown(p.plain, { key: 'Enter' })
    fireEvent.keyUp(p.plain, { key: ' ' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // Revisão do AG5: Enter num link gera um clique, que subia até o onclick do trecho e abria
  // a anotação junto com o link (com o modo ligado ou desligado, pelo teclado ou pelo mouse).
  it('o clique no link dentro do trecho (o que o Enter no link gera) segue o link e não abre a anotação, com o modo ligado ou desligado', async () => {
    const article = await openKeyboardUnit()
    const p = parts(article)
    const external = within(p.withLink).getByRole('link', { name: 'manual da rede' })
    const internal = within(p.withLink).getByRole('link', { name: 'abertura' })
    // O jsdom não navega para fora; o clique ainda sobe até o trecho.
    external.addEventListener('click', (event) => event.preventDefault())
    const followed = []
    const watch = (event) => followed.push(event.target.textContent)
    article.addEventListener('click', watch)

    const clickLinks = async () => {
      fireEvent.click(external)
      fireEvent.click(internal)
      // Um clique dentro do link (no negrito dele) também é do link.
      expect(internal.firstChild.tagName).toBe('STRONG')
      fireEvent.click(internal.firstChild)
      await readerEffectsDone()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    }
    await clickLinks()
    fireEvent.click(screen.getByRole('button', { name: 'Anotar trechos' }))
    await waitFor(() => expect(p.withLink).toHaveAttribute('tabindex', '0'))
    await clickLinks()
    // Os cliques chegaram ao texto (ninguém parou o clique do link): só a anotação não abriu.
    expect(followed).toEqual(['manual da rede', 'abertura', 'abertura', 'manual da rede', 'abertura', 'abertura'])
    article.removeEventListener('click', watch)

    // O clique no texto do mesmo trecho, fora do link, continua abrindo a anotação.
    fireEvent.click(p.withLink)
    const dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    expect(dialog).toHaveTextContent('Veja o manual da rede e a abertura antes da aula.')
  })

  it('o trecho já anotado diz "Revisar anotação"; o clique continua valendo sempre e abre a anotação do trecho de fora', async () => {
    annotationsAre({ p1: { highlightedText: 'Texto da apostila para anotar pelo teclado.', note: 'já anotado' } })
    const article = await openKeyboardUnit()
    const p = parts(article)
    await waitFor(() => expect(p.plain).toHaveClass('bg-warning/10'))

    // Desligado: o clique abre (como antes).
    fireEvent.click(p.plain)
    expect(await screen.findByDisplayValue('já anotado')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fechar' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // O parágrafo dentro da citação abre a anotação da citação (p3), como o clique sempre fez.
    fireEvent.click(p.quoteParagraph)
    let dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'citação' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/student/annotation', expect.objectContaining({ paragraphId: 'p3', highlightedText: 'Citação importante da aula.' })))
    expect(mocks.post.mock.calls.filter(([url]) => url === '/api/student/annotation')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Anotar trechos' }))
    await waitFor(() => expect(p.plain).toHaveAttribute('aria-label', 'Revisar anotação: Texto da apostila para anotar pelo teclado.'))
    expect(p.quote).toHaveAttribute('aria-label', 'Anotar: Citação importante da aula.')
    // Ligado, o clique também abre.
    fireEvent.click(p.plain)
    dialog = await screen.findByRole('dialog', { name: 'Anotação do parágrafo' })
    expect(within(dialog).getByDisplayValue('já anotado')).toBeInTheDocument()
  })

  it('o parágrafo do link do Caderno (tabindex -1) fica no Tab com "Anotar trechos" e volta a -1 ao desligar', async () => {
    const article = await openKeyboardUnit('/aluno/modulos?unidade=Apostila_DES_1&paragrafo=p1')
    const p = parts(article)
    await waitFor(() => expect(p.plain).toHaveAttribute('tabindex', '-1'))
    const toggle = screen.getByRole('button', { name: 'Anotar trechos' })
    fireEvent.click(toggle)
    await waitFor(() => expect(p.plain).toHaveAttribute('tabindex', '0'))
    fireEvent.click(toggle)
    await waitFor(() => expect(p.plain).toHaveAttribute('tabindex', '-1'))
    expect(p.plain).not.toHaveAttribute('role')
    expect(p.plain).not.toHaveAttribute('aria-label')
  })

  it('as lixeiras do fórum têm nome ("Excluir dúvida" e "Excluir resposta") e pedem confirmação', async () => {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url.startsWith('/api/forum') ? {
      comments: [
        { id: 'c1', studentName: 'Ana', studentEmail: 'ANA@x.local', text: 'Minha dúvida', replies: [
          { id: 'r1', authorName: 'Ana', authorEmail: 'ana@x.local', text: 'Minha resposta' },
          { id: 'r2', authorName: 'Prof. Bia', authorEmail: 'bia@x.local', text: 'Resposta do professor' },
        ] },
        { id: 'c2', studentName: 'Caio', studentEmail: 'caio@x.local', text: 'Dúvida do colega', replies: [] },
      ],
    } : base(url, options)))
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    await screen.findByText('Minha dúvida')
    // Só nas mensagens da própria aluna, e todas com nome.
    expect(screen.getAllByRole('button', { name: 'Excluir dúvida' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Excluir resposta' })).toHaveLength(1)
    document.querySelectorAll('button').forEach((button) => {
      expect(button.getAttribute('aria-label') || button.textContent.trim(), button.outerHTML).not.toBe('')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Excluir resposta' }))
    const confirm = await screen.findByRole('dialog', { name: 'Excluir mensagem?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Excluir' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/forum/reply/delete', expect.objectContaining({ commentId: 'c1', replyId: 'r1' })))

    fireEvent.click(screen.getByRole('button', { name: 'Excluir dúvida' }))
    const confirm2 = await screen.findByRole('dialog', { name: 'Excluir mensagem?' })
    fireEvent.click(within(confirm2).getByRole('button', { name: 'Excluir' }))
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/forum/comment/delete', expect.objectContaining({ commentId: 'c1' })))
  })
})

// Fase 4, AG6 (G3-S5; CRIT-10, D3 do G3): o código da apostila saía numa cor só, sem o
// nome da linguagem e sem botão de copiar; pelo http://IP da sala, o navegador não deixa
// a API de copiar funcionar e o aluno ficava sem nada.
describe('[UC-CONTEUDO-003] Módulos do aluno · código realçado com "Linguagem · Copiar"', () => {
  const CODE_DATA = {
    ...courseData,
    Apostila_DES_1: '# Unidade 1\n\nTexto da apostila.\n\n```python\nprint("oi")  # saudação\n```\n\nDepois do código.',
  }
  let restore = []

  beforeEach(() => {
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url.startsWith('/api/data.js') ? `const courseData = ${JSON.stringify(CODE_DATA)};` : base(url, options)))
    restore = []
  })

  afterEach(() => {
    restore.forEach((undo) => undo())
    delete document.execCommand
  })

  function setNavigatorCopy({ secure, clipboard }) {
    const hadSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext')
    const hadClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: secure })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })
    restore.push(() => {
      if (hadSecure) Object.defineProperty(window, 'isSecureContext', hadSecure)
      else delete window.isSecureContext
      if (hadClipboard) Object.defineProperty(navigator, 'clipboard', hadClipboard)
      else delete navigator.clipboard
    })
  }

  it('o bloco sai realçado, com a faixa da linguagem e o botão "Copiar código Python"; a folha de impressão leva o realce sem a faixa', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const button = await screen.findByRole('button', { name: 'Copiar código Python' })
    const article = document.querySelector('article.prose-iclass')
    expect(article.querySelector('.codigo-faixa').dataset.linguagem).toBe('Python')
    expect(article.querySelector('.codigo-faixa').nextElementSibling).toBe(article.querySelector('pre'))
    expect(article.querySelector('pre span.tk-fn').textContent).toBe('print')
    expect(article.querySelector('pre span.tk-com').textContent).toBe('# saudação')
    expect(button.textContent).toBe('')
    // A faixa não muda os trechos das anotações (p1, p2 e p3 continuam os mesmos).
    expect(Array.from(article.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['Texto da apostila.', 'Depois do código.'])
    const sheet = printSheetHtml(markdownToHtml(CODE_DATA.Apostila_DES_1, { leitor: true }))
    expect(sheet).toContain('tk-fn')
    expect(sheet).not.toContain('codigo-faixa')
  })

  it('Copiar com a API do navegador: copia o código e o leitor de tela ouve "Código Python copiado."', async () => {
    const writeText = vi.fn(async () => {})
    setNavigatorCopy({ secure: true, clipboard: { writeText } })
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar código Python' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('print("oi")  # saudação'))
    // Pelo anunciador único (lib/announce.js, AG12): a região polite no <body>, fora da tela.
    await waitFor(() => expect(screen.getByTestId('anunciador-polite')).toHaveTextContent('Código Python copiado.'))
    expect(screen.getByTestId('anunciador-polite')).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('anunciador-polite').parentElement).toBe(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('pelo http://IP (sem a API e sem o execCommand) abre o ManualCopyModal com o código selecionável', async () => {
    setNavigatorCopy({ secure: false, clipboard: undefined })
    document.execCommand = vi.fn(() => false)
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar código Python' }))
    const dialog = await screen.findByRole('dialog', { name: 'Selecione e copie (Ctrl+C)' })
    const field = within(dialog).getByLabelText('Código Python')
    expect(field).toHaveAttribute('readonly')
    expect(field.value).toContain('print("oi")')
    expect(screen.queryByTestId('anunciador-polite')?.textContent || '').toBe('')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pronto' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // F0 da fase 4: a correção da fase 3 no ManualCopyModal (texto de várias linhas num
  // <textarea>; o <input> juntava as linhas) vale também para o "Copiar" do código.
  it('código de várias linhas pelo http://IP: o ManualCopyModal mostra o código num campo de várias linhas, com as quebras de linha', async () => {
    const MULTI_DATA = {
      ...CODE_DATA,
      Apostila_DES_1: '# Unidade 1\n\nTexto da apostila.\n\n```python\ndef dobro(n):\n    return n * 2\n\nprint(dobro(21))\n```\n\nDepois do código.',
    }
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => (url.startsWith('/api/data.js') ? `const courseData = ${JSON.stringify(MULTI_DATA)};` : base(url, options)))
    setNavigatorCopy({ secure: false, clipboard: undefined })
    document.execCommand = vi.fn(() => false)
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    fireEvent.click(await screen.findByRole('button', { name: 'Copiar código Python' }))
    const dialog = await screen.findByRole('dialog', { name: 'Selecione e copie (Ctrl+C)' })
    const field = within(dialog).getByLabelText('Código Python')
    expect(field.tagName).toBe('TEXTAREA')
    expect(field).toHaveAttribute('readonly')
    expect(field.value).toBe('def dobro(n):\n    return n * 2\n\nprint(dobro(21))')
  })
})

// Fase 4, AG11 (G3-L4 do desenho; L4U e contradição X11 do plano): o PDF e os anexos da
// situação de aprendizagem chegam ao aluno pela Biblioteca do curso. O leitor mostra o
// cartão "Materiais deste módulo" com os itens da Biblioteca (/api/student/library, a
// mesma regra de quem vê da página Biblioteca) cujo moduleId é o do módulo da unidade.
describe('[UC-PACOTE-006] Módulos do aluno · "Materiais deste módulo" no leitor', () => {
  const MATERIAIS_DATA = {
    Apostila_DES_1: '# Unidade 1\n\nTexto da apostila.',
    Apostila_DES_2: '# Unidade 2\n\nSegunda unidade do módulo 1.',
    Apostila_DES_4: '# Unidade 4\n\nTexto do módulo 2.',
    Apostila_DES_5: '# Unidade 5\n\nTexto do módulo 3.',
    courses: [{ id: 'DES', structure: [
      { id: 'M1', name: 'SA1 Redes', units: [
        { id: '1', name: 'Introdução', apostilaKey: 'Apostila_DES_1' },
        { id: '2', name: 'Redes locais', apostilaKey: 'Apostila_DES_2' },
      ] },
      { id: 'M2', name: 'SA2 Servidores', units: [{ id: '4', name: 'Servidores', apostilaKey: 'Apostila_DES_4' }] },
      { id: 'M3', name: 'SA3 Sem material', units: [{ id: '5', name: 'Sem anexos', apostilaKey: 'Apostila_DES_5' }] },
    ] }],
  }
  // Como a rota devolve: o arquivo com ?access= (a sessão do pedido), o link de fora como
  // está, o moduleId ('' = Geral) e a matéria. Escondidos (versão do professor) e itens de
  // outra turma nunca vêm (studentLibrary.js, testado no servidor).
  const LIBRARY = [
    { id: 'lib_sheet', kind: 'file', type: 'sheet', name: 'Planilha de medições', url: '/uploads/medicoes.xlsx?access=tok', moduleId: 'M1', description: 'Dados para o exercício 3.' },
    { id: 'lib_pdf10', kind: 'file', type: 'pdf', name: 'SA10 anexo', url: '/uploads/sa10.pdf?access=tok', moduleId: 'M1' },
    { id: 'lib_pdf', kind: 'file', type: 'pdf', name: 'SA1 apostila em PDF', url: '/uploads/sa1.pdf?access=tok', moduleId: 'M1' },
    { id: 'lib_link', kind: 'link', type: 'link', name: 'Simulador de sub-redes', url: 'https://exemplo.org/simulador', moduleId: 'M1' },
    { id: 'lib_m2', kind: 'file', type: 'doc', name: 'Roteiro do servidor', url: '/uploads/roteiro.docx?access=tok', moduleId: 'M2' },
    { id: 'lib_geral', kind: 'file', type: 'pdf', name: 'Regulamento geral', url: '/uploads/regulamento.pdf?access=tok', moduleId: '' },
  ]
  let library

  beforeEach(() => {
    mocks.released = { Apostila_DES_1: true, Apostila_DES_2: true, Apostila_DES_4: true, Apostila_DES_5: true }
    library = async () => LIBRARY
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/data.js')) return `const courseData = ${JSON.stringify(MATERIAIS_DATA)};`
      if (url.startsWith('/api/student/library')) return library(url)
      return base(url, options)
    })
  })

  function libraryCalls() {
    return mocks.get.mock.calls.filter(([url]) => url.startsWith('/api/student/library'))
  }

  it('lista só os itens da Biblioteca do módulo da unidade, em ordem de nome, com abrir o PDF, baixar e o link de fora', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    expect(within(card).getByRole('heading', { name: 'Materiais deste módulo' })).toBeInTheDocument()
    expect(card).toHaveTextContent('Arquivos e links de SA1 Redes na Biblioteca.')
    // A mesma rota (e o mesmo contexto) da página Biblioteca.
    expect(libraryCalls()[0][0]).toBe('/api/student/library?courseId=DES&studentClass=1DES')
    const names = within(card).getAllByRole('listitem').map((li) => li.querySelector('a').textContent.replace(/\s*\(.*\)$/, ''))
    expect(names).toEqual(['Planilha de medições', 'SA1 apostila em PDF', 'SA10 anexo', 'Simulador de sub-redes'])
    expect(card).not.toHaveTextContent('Roteiro do servidor')
    expect(card).not.toHaveTextContent('Regulamento geral')

    // PDF: abre no leitor de PDF do navegador (?preview=1, inline) numa nova aba; "Baixar" ao lado.
    const pdf = within(card).getByRole('link', { name: 'SA1 apostila em PDF (PDF, abre em nova aba)' })
    expect(pdf).toHaveAttribute('href', '/uploads/sa1.pdf?access=tok&preview=1')
    expect(pdf).toHaveAttribute('target', '_blank')
    expect(pdf).toHaveAttribute('rel', 'noopener noreferrer')
    expect(within(card).getByRole('link', { name: 'Baixar SA1 apostila em PDF' })).toHaveAttribute('href', '/uploads/sa1.pdf?access=tok')
    // Planilha: baixa (o servidor manda como anexo), sem nova aba.
    const sheet = within(card).getByRole('link', { name: 'Planilha de medições (Planilha, baixar arquivo)' })
    expect(sheet).toHaveAttribute('href', '/uploads/medicoes.xlsx?access=tok')
    expect(sheet).not.toHaveAttribute('target')
    expect(card).toHaveTextContent('Dados para o exercício 3.')
    // Link de fora: nova aba, sem levar a página do IClass junto (noopener).
    const site = within(card).getByRole('link', { name: 'Simulador de sub-redes (Link, abre em nova aba)' })
    expect(site).toHaveAttribute('href', 'https://exemplo.org/simulador')
    expect(site).toHaveAttribute('rel', 'noopener noreferrer')
    expect(within(card).queryByRole('link', { name: /^Baixar Simulador/ })).toBeNull()
    expect(within(card).getByRole('link', { name: 'Ver tudo na Biblioteca' })).toHaveAttribute('href', '/aluno/biblioteca')
  })

  it('a próxima unidade de outro módulo troca a lista sem pedir a Biblioteca de novo; módulo sem material não mostra o cartão', async () => {
    renderAt('/aluno/modulos?unidade=Apostila_DES_2')
    const card = await screen.findByTestId('materiais-do-modulo')
    expect(card).toHaveTextContent('SA1 apostila em PDF')
    fireEvent.click(screen.getByRole('link', { name: /Próxima/ }))
    expect(await screen.findByText('Texto do módulo 2.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('materiais-do-modulo')).toHaveTextContent('Roteiro do servidor'))
    expect(screen.getByTestId('materiais-do-modulo')).not.toHaveTextContent('SA1 apostila em PDF')
    expect(screen.getByTestId('materiais-do-modulo')).toHaveTextContent('Arquivos e links de SA2 Servidores na Biblioteca.')
    fireEvent.click(screen.getByRole('link', { name: /Próxima/ }))
    expect(await screen.findByText('Texto do módulo 3.')).toBeInTheDocument()
    expect(screen.queryByTestId('materiais-do-modulo')).toBeNull()
    expect(screen.queryByText('Materiais deste módulo')).toBeNull()
    expect(libraryCalls()).toHaveLength(1)
  })

  it('Biblioteca vazia ou resposta fora do formato: o leitor abre sem o cartão', async () => {
    library = async () => ({})
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    expect(await screen.findByText('Texto da apostila.')).toBeInTheDocument()
    await waitFor(() => expect(libraryCalls()).toHaveLength(1))
    await act(async () => {})
    expect(screen.queryByTestId('materiais-do-modulo')).toBeNull()
  })

  // Promessa que o teste resolve ou rejeita quando quiser (a releitura fica pendente).
  function pendente() {
    let resolve
    let reject
    const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
    return { promise, resolve, reject }
  }

  it('erro ao ler a Biblioteca: o cartão avisa e "Tentar de novo" lê outra vez', async () => {
    library = async () => { throw new Error('Servidor fora do ar') }
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    expect(card).toHaveTextContent('Não foi possível carregar os materiais deste módulo.')
    library = async () => LIBRARY
    fireEvent.click(within(card).getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(screen.getByTestId('materiais-do-modulo')).toHaveTextContent('SA1 apostila em PDF'))
    expect(libraryCalls()).toHaveLength(2)
  })

  // Revisão do AG11 (contrato C-MODOS): o título do cartão estava em text-[16px], que não
  // acompanha a escala de fonte do aluno (data-font-scale). Texto novo só em rem.
  it('o texto do cartão não fixa px (text-[Npx]): título em rem, na lista e no aviso de erro', async () => {
    const pxClass = /(^|\s)text-\[\d+(\.\d+)?px\]/
    const semPx = (card) => [card, ...card.querySelectorAll('*')].filter((node) => pxClass.test(node.getAttribute('class') || ''))
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    const title = within(card).getByRole('heading', { name: 'Materiais deste módulo' })
    expect(title).toHaveClass('text-base')
    expect(semPx(card)).toEqual([])
    cleanup()

    library = async () => { throw new Error('Servidor fora do ar') }
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const errorCard = await screen.findByTestId('materiais-do-modulo')
    expect(errorCard).toHaveTextContent('Não foi possível carregar os materiais deste módulo.')
    expect(within(errorCard).getByRole('heading', { name: 'Materiais deste módulo' })).toHaveClass('text-base')
    expect(semPx(errorCard)).toEqual([])
  })

  // Revisão do AG11: depois de um erro, "Tentar de novo" desmontava o cartão durante a
  // releitura e o foco de quem usa o teclado caía no <body>; o aviso não era anunciado.
  it('"Tentar de novo" pelo teclado: o cartão fica montado, o foco não se perde e o estado é anunciado', async () => {
    library = async () => { throw new Error('Servidor fora do ar') }
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    const aviso = within(card).getByRole('status')
    expect(aviso).toHaveTextContent('Não foi possível carregar os materiais deste módulo. Eles também ficam na Biblioteca.')
    const botao = within(card).getByRole('button', { name: 'Tentar de novo' })
    botao.focus()
    expect(document.activeElement).toBe(botao)

    // Releitura pendente: o cartão e o botão continuam na tela, com o foco, ocupados.
    const primeira = pendente()
    library = () => primeira.promise
    fireEvent.click(botao)
    await waitFor(() => expect(within(screen.getByTestId('materiais-do-modulo')).getByRole('status')).toHaveTextContent('Carregando os materiais deste módulo de novo...'))
    expect(screen.getByTestId('materiais-do-modulo')).toBe(card)
    expect(document.activeElement).toBe(botao)
    expect(botao).not.toBeDisabled()
    expect(botao).toHaveAttribute('aria-busy', 'true')
    expect(botao).toHaveAttribute('aria-disabled', 'true')
    // Outro Enter enquanto relê não pede de novo.
    fireEvent.click(botao)
    expect(libraryCalls()).toHaveLength(2)

    // Falhou outra vez: o aviso volta na região de status e o foco continua no botão.
    await act(async () => { primeira.reject(new Error('Ainda fora do ar')) })
    expect(within(card).getByRole('status')).toHaveTextContent('Não foi possível carregar os materiais deste módulo.')
    expect(document.activeElement).toBe(botao)
    expect(botao).not.toHaveAttribute('aria-busy')

    // Agora deu certo: a lista aparece e o foco vai para o título do cartão.
    const segunda = pendente()
    library = () => segunda.promise
    fireEvent.click(botao)
    await waitFor(() => expect(libraryCalls()).toHaveLength(3))
    expect(document.activeElement).toBe(botao)
    await act(async () => { segunda.resolve(LIBRARY) })
    const atual = screen.getByTestId('materiais-do-modulo')
    expect(atual).toHaveTextContent('SA1 apostila em PDF')
    expect(document.activeElement).toBe(within(atual).getByRole('heading', { name: 'Materiais deste módulo' }))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('"Tentar de novo" com a Biblioteca sem material do módulo: o cartão diz isso e fica com o foco no título', async () => {
    library = async () => { throw new Error('Servidor fora do ar') }
    renderAt('/aluno/modulos?unidade=Apostila_DES_5')
    const card = await screen.findByTestId('materiais-do-modulo')
    const botao = within(card).getByRole('button', { name: 'Tentar de novo' })
    botao.focus()
    library = async () => LIBRARY
    fireEvent.click(botao)
    await waitFor(() => expect(screen.getByTestId('materiais-do-modulo')).toHaveTextContent('Este módulo não tem materiais na Biblioteca.'))
    expect(document.activeElement).toBe(within(screen.getByTestId('materiais-do-modulo')).getByRole('heading', { name: 'Materiais deste módulo' }))
    expect(within(screen.getByTestId('materiais-do-modulo')).getByRole('link', { name: 'Ver tudo na Biblioteca' })).toHaveAttribute('href', '/aluno/biblioteca')
  })

  it('"Tentar de novo" com o mouse (foco fora do cartão) não puxa o foco para o título', async () => {
    library = async () => { throw new Error('Servidor fora do ar') }
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    library = async () => LIBRARY
    fireEvent.click(within(card).getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(screen.getByTestId('materiais-do-modulo')).toHaveTextContent('SA1 apostila em PDF'))
    expect(document.activeElement).not.toBe(within(screen.getByTestId('materiais-do-modulo')).getByRole('heading', { name: 'Materiais deste módulo' }))
  })

  it('na pré-visualização como aluno o cartão só lê: lista e abre o material, e nada é gravado', async () => {
    mocks.preview = { token: 'tok-previa', rotulo: 'Pré-visualização como aluno de 1DES', origem: '/turmas', expiraEm: Date.now() + 3600000 }
    renderAt('/aluno/modulos?unidade=Apostila_DES_1')
    const card = await screen.findByTestId('materiais-do-modulo')
    expect(within(card).getByRole('link', { name: 'SA1 apostila em PDF (PDF, abre em nova aba)' })).toHaveAttribute('href', '/uploads/sa1.pdf?access=tok&preview=1')
    expect(within(card).queryByRole('button')).toBeNull()
    expect(within(card).queryByText('Desativado na pré-visualização')).toBeNull()
    // Só a leitura do caderno da unidade sai por POST; nenhum registro de acesso.
    expect(mocks.post.mock.calls.map(([url]) => url).filter((url) => url !== '/api/student/notes/get')).toEqual([])
  })
})

// Fase 4, A3 (UXA-11; G3-S2 do desenho): os cartões de "Meus módulos" da Início levam a
// /aluno/modulos#modulo-<id>. Cada módulo da lista tem o id do painel (id, chave ou
// module_<posição>, codificado), e a lista rola até ele com o foco no título (o React
// Router não rola até o '#', e a lista ainda não existe quando a página abre).
describe('[UC-LEITOR-201] Módulos do aluno · #modulo-<id> vindo da Início', () => {
  const MODULOS_DATA = {
    Apostila_DES_1: '# Unidade 1\n\nTexto da apostila.',
    Apostila_DES_4: '# Unidade 4\n\nTexto do módulo 2.',
    Apostila_DES_5: '# Unidade 5\n\nTexto do módulo 3.',
    courses: [{ id: 'DES', structure: [
      { id: 'M1', name: 'SA1 Redes', units: [{ id: '1', name: 'Introdução', apostilaKey: 'Apostila_DES_1' }] },
      { id: 'Módulo 2', name: 'SA2 Servidores', units: [{ id: '4', name: 'Servidores', apostilaKey: 'Apostila_DES_4' }] },
      { name: 'SA3 Sem id', units: [{ id: '5', name: 'Sem anexos', apostilaKey: 'Apostila_DES_5' }] },
    ] }],
  }

  beforeEach(() => {
    mocks.released = { Apostila_DES_1: true, Apostila_DES_4: true, Apostila_DES_5: true }
    const base = mocks.get.getMockImplementation()
    mocks.get.mockImplementation(async (url, options) => {
      if (url.startsWith('/api/data.js')) return `const courseData = ${JSON.stringify(MODULOS_DATA)};`
      return base(url, options)
    })
  })

  function HashProbe() {
    const location = useLocation()
    return <p data-testid="endereco">{`${location.pathname}${location.search}${location.hash}`}</p>
  }

  function renderRouter(path) {
    const router = createMemoryRouter([
      { path: '/aluno/modulos', element: <><ModulosPage /><HashProbe /></> },
    ], { initialEntries: [path] })
    render(<RouterProvider router={router} />)
    return router
  }

  function scrolledTo(element) {
    return Element.prototype.scrollIntoView.mock.contexts.includes(element)
  }

  it('moduleHref, moduleListId e moduleAnchorFromHash: o mesmo id do painel e da lista, codificado, ida e volta pelo endereço', () => {
    expect(moduleListId({ id: 'M1', key: 'k' }, 0)).toBe('M1')
    expect(moduleListId({ key: 'chave' }, 1)).toBe('chave')
    expect(moduleListId({ name: 'Sem id' }, 2)).toBe('module_2')
    expect(moduleListId({ id: 7 }, 0)).toBe('7')
    expect(moduleHref('FUTEC')).toBe('/aluno/modulos#modulo-FUTEC')
    expect(moduleHref(7)).toBe('/aluno/modulos#modulo-7')
    expect(moduleHref('')).toBe('/aluno/modulos')
    expect(moduleHref(undefined)).toBe('/aluno/modulos')
    for (const id of ['FUTEC', 'Módulo 2', 'a#b', '100%', 'SA 1/2', 'module_0']) {
      const hash = new URL(`http://iclass.local${moduleHref(id)}`).hash
      expect(moduleAnchorFromHash(hash), id).toBe(moduleAnchorId(id))
      expect(moduleAnchorId(id), id).not.toMatch(/\s|#/)
    }
    // Digitado sem codificar, o mesmo módulo; '%' solto não quebra.
    expect(moduleAnchorFromHash('#modulo-Módulo 2')).toBe(moduleAnchorId('Módulo 2'))
    expect(moduleAnchorFromHash('#modulo-%E0')).toBe('modulo-%25E0')
    expect(moduleAnchorFromHash('#modulo-')).toBe('')
    expect(moduleAnchorFromHash('#sec-objetivos')).toBe('')
    expect(moduleAnchorFromHash('')).toBe('')
  })

  it('cada módulo tem o id; #modulo-<id> rola até o cartão e põe o foco no título (também com o link sem codificar)', async () => {
    renderRouter('/aluno/modulos#modulo-M%C3%B3dulo%202')
    const title = await screen.findByRole('heading', { name: 'SA2 Servidores' })
    const card = document.getElementById(moduleAnchorId('Módulo 2'))
    expect(card).toContainElement(title)
    expect(document.getElementById('modulo-M1')).toHaveTextContent('SA1 Redes')
    expect(document.getElementById('modulo-module_2')).toHaveTextContent('SA3 Sem id')
    await waitFor(() => expect(title).toHaveFocus())
    expect(title).toHaveAttribute('tabindex', '-1')
    expect(scrolledTo(card)).toBe(true)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    // A lista continua a mesma: nenhuma unidade abre e o endereço não muda.
    expect(screen.getByTestId('endereco')).toHaveTextContent('/aluno/modulos#modulo-M%C3%B3dulo%202')
    expect(screen.queryByRole('button', { name: 'Voltar aos módulos' })).toBeNull()
    cleanup()
    renderRouter('/aluno/modulos#modulo-Módulo 2')
    const again = await screen.findByRole('heading', { name: 'SA2 Servidores' })
    await waitFor(() => expect(again).toHaveFocus())
  })

  it('módulo que não existe mais ou outro #: a lista abre do começo, sem rolar e sem mudar o foco', async () => {
    renderRouter('/aluno/modulos#modulo-NAO_EXISTE')
    expect(await screen.findByRole('heading', { name: 'SA1 Redes' })).toBeInTheDocument()
    await act(async () => {})
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
    cleanup()
    renderRouter('/aluno/modulos#topo')
    expect(await screen.findByRole('heading', { name: 'SA1 Redes' })).toBeInTheDocument()
    await act(async () => {})
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    expect(screen.getAllByRole('heading', { level: 2 }).some((heading) => heading.hasAttribute('tabindex'))).toBe(false)
  })

  it('abrir uma unidade tira o # do endereço; o voltar do navegador volta à lista no módulo de onde o aluno veio', async () => {
    const router = renderRouter('/aluno/modulos#modulo-M1')
    const title = await screen.findByRole('heading', { name: 'SA1 Redes' })
    await waitFor(() => expect(title).toHaveFocus())
    fireEvent.click(screen.getByTitle('Servidores'))
    expect(await screen.findByText('Texto do módulo 2.')).toBeInTheDocument()
    expect(screen.getByTestId('endereco').textContent).toBe('/aluno/modulos?unidade=Apostila_DES_4')
    Element.prototype.scrollIntoView.mockClear()
    await act(async () => { await router.navigate(-1) })
    const back = await screen.findByRole('heading', { name: 'SA1 Redes' })
    await waitFor(() => expect(back).toHaveFocus())
    expect(scrolledTo(document.getElementById('modulo-M1'))).toBe(true)
    // "Voltar aos módulos" (sem o #) abre a lista do começo.
    fireEvent.click(screen.getByTitle('Servidores'))
    expect(await screen.findByText('Texto do módulo 2.')).toBeInTheDocument()
    Element.prototype.scrollIntoView.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar aos módulos' }))
    expect(await screen.findByRole('heading', { name: 'SA1 Redes' })).toBeInTheDocument()
    expect(screen.getByTestId('endereco').textContent).toBe('/aluno/modulos')
    await act(async () => {})
    expect(scrolledTo(document.getElementById('modulo-M1'))).toBe(false)
  })
})
