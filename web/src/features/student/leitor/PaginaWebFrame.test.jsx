// Fase 4, AG9c: a casca da página web (PaginaWebFrame.jsx).
// [UC-MATERIAL-106] o iframe da página sai com sandbox="allow-scripts" e nada mais, dentro
//   do quadro de fora do IClass (srcdoc sem programa, cuja política só deixa abrir a pasta da
//   página: a página não navega para a internet), com título e aviso; a ponte só ouve o
//   iframe da página (event.source), no formato fechado e com os ids declarados, e grava na
//   fila do progresso (lendo o atual e mesclando); a pré-visualização não grava; a tela
//   cheia é um diálogo dentro do IClass (Esc e o botão voltam, o foco volta para quem abriu,
//   o Tab dá a volta no diálogo).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PaginaWebFrame, { AlternarPaginaWeb, PAGINA_WEB_AVISO, PaginaWebResumo, gravarProgresso, releaseFixedAncestors, wrapperDocument } from './PaginaWebFrame'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), server: {} }))
vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))

const ACCESS = { success: true, url: '/pagina-web/tok123.sig/SA1/apostila.html', expiraEm: Date.now() + 20 * 60 * 1000, secoes: ['intro', 'fim'], atividades: ['ohm-1'] }
const msg = (tipo, id) => ({ iclass: 'progresso', v: 1, tipo, id })
const progressPosts = () => mocks.post.mock.calls.filter(([url]) => url === '/api/student/progress')

function post(data, source, target = window) {
  act(() => { target.dispatchEvent(new MessageEvent('message', { data, source, origin: 'null' })) })
}

// O jsdom não monta o documento do srcdoc: o teste põe no quadro de fora o iframe que o
// srcdoc tem e avisa que ele carregou, como o navegador faria.
function loadWrapper(wrapper) {
  const html = new DOMParser().parseFromString(wrapper.getAttribute('srcdoc'), 'text/html')
  const model = html.querySelector('iframe[data-pagina-web]')
  const inner = wrapper.contentDocument.createElement('iframe')
  for (const { name, value } of model.attributes) inner.setAttribute(name, value)
  wrapper.contentDocument.body.appendChild(inner)
  fireEvent.load(wrapper)
  return inner
}

async function renderFrame(props = {}) {
  const onSaved = vi.fn()
  render(<PaginaWebFrame unitKey="Apostila_W_1" title="Resistores" courseId="C1" studentClass="1A" email="ana@x.local" progresso={{}} onSaved={onSaved} {...props} />)
  const wrapper = await screen.findByTitle('Material interativo: Resistores')
  const inner = loadWrapper(wrapper)
  return { wrapper, inner, onSaved }
}

beforeEach(() => {
  mocks.server = { Apostila_T: true }
  mocks.get.mockImplementation(async (url) => {
    if (url.startsWith('/api/student/progress')) return { success: true, completedUnits: { ...mocks.server } }
    return ACCESS
  })
  mocks.post.mockImplementation(async (url, body) => {
    if (url === '/api/student/progress') mocks.server = { ...body.completedUnits }
    return {}
  })
  window.requestAnimationFrame = (fn) => setTimeout(fn, 0)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('[UC-MATERIAL-106] iframe da página web', () => {
  it('pede o token da unidade e abre o iframe isolado dentro do quadro de fora, com título, aviso e o endereço do token', async () => {
    const { wrapper, inner } = await renderFrame()
    expect(mocks.get).toHaveBeenCalledWith('/api/pagina-web/acesso?unidade=Apostila_W_1&courseId=C1&studentClass=1A')
    const origin = window.location.origin
    // O iframe da página: sandbox só com allow-scripts, o endereço do token (nunca a sessão).
    expect(inner.getAttribute('sandbox')).toBe('allow-scripts')
    expect(inner.getAttribute('src')).toBe(`${origin}${ACCESS.url}`)
    expect(inner.getAttribute('title')).toBe('Material interativo: Resistores')
    expect(inner.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(inner.getAttribute('src')).not.toMatch(/session|token=/i)
    // O quadro de fora: sem programa, e a política só deixa o quadro de dentro abrir a pasta
    // da página (nem o YouTube que o leitor deixa, nem a API do IClass).
    const srcdoc = wrapper.getAttribute('srcdoc')
    const policy = new DOMParser().parseFromString(srcdoc, 'text/html').querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    expect(policy).toBe(`default-src 'none'; style-src 'unsafe-inline'; frame-src ${origin}/pagina-web/tok123.sig/`)
    expect(srcdoc).not.toMatch(/<script/i)
    expect(wrapper.hasAttribute('src')).toBe(false)
    expect(wrapper.getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByText(PAGINA_WEB_AVISO)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir em tela cheia' })).toBeTruthy()
    expect(screen.getByText('Pular o material interativo')).toBeTruthy()
    // Um segundo "load" do quadro de fora não troca o endereço.
    fireEvent.load(wrapper)
    expect(inner.getAttribute('src')).toBe(`${origin}${ACCESS.url}`)
  })

  it('wrapperDocument escapa a pasta na política e tem título (o documento do quadro precisa de um)', () => {
    expect(wrapperDocument('http://h/pagina-web/a"b<c/')).toContain('frame-src http://h/pagina-web/a&quot;b&lt;c/')
    const doc = new DOMParser().parseFromString(wrapperDocument('http://h/pagina-web/t/', 'Material interativo: <b>Ohm</b> & cia'), 'text/html')
    expect(doc.title).toBe('Material interativo: <b>Ohm</b> & cia')
    expect(doc.querySelector('b')).toBeNull()
  })

  it('endereço que não é da rota da página web não vira iframe', async () => {
    mocks.get.mockResolvedValue({ ...ACCESS, url: 'https://exemplo.invalid/x.html' })
    render(<PaginaWebFrame unitKey="Apostila_W_1" title="Resistores" courseId="C1" studentClass="1A" />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(document.querySelector('iframe')).toBeNull()
  })

  it('403 e 404 dizem o motivo, sem iframe; "Tentar de novo" pede outro token', async () => {
    mocks.get.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 403 }))
    render(<PaginaWebFrame unitKey="Apostila_W_1" title="Resistores" courseId="C1" studentClass="1A" />)
    expect((await screen.findByRole('alert')).textContent).toContain('não está liberada')
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByTitle('Material interativo: Resistores')).toBeTruthy()
  })

  it('"Recarregar" pede um token novo (o de 20 min venceu) e troca o quadro', async () => {
    const { wrapper } = await renderFrame()
    mocks.get.mockImplementation(async () => ({ ...ACCESS, url: '/pagina-web/tok456.sig/SA1/apostila.html' }))
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }))
    await waitFor(() => expect(screen.getByTitle('Material interativo: Resistores').getAttribute('srcdoc')).toContain('/pagina-web/tok456.sig/'))
    expect(wrapper.isConnected).toBe(false)
    const inner = loadWrapper(screen.getByTitle('Material interativo: Resistores'))
    expect(inner.getAttribute('src')).toBe(`${window.location.origin}/pagina-web/tok456.sig/SA1/apostila.html`)
  })
})

describe('[UC-MATERIAL-106] ponte de progresso na casca', () => {
  it('aceita só a mensagem do iframe da página, no formato e com id declarado, e grava na chave da unidade mostrada', async () => {
    const { wrapper, inner, onSaved } = await renderFrame()
    const parent = wrapper.contentWindow // o window.parent da página
    post(msg('atividade-concluida', 'ohm-1'), window, parent) // da janela de cima
    post(msg('atividade-concluida', 'ohm-1'), null, parent) // sem fonte
    post(msg('atividade-concluida', 'ohm-1'), parent, parent) // do quadro de fora
    const other = document.createElement('iframe')
    document.body.appendChild(other)
    post(msg('atividade-concluida', 'ohm-1'), other.contentWindow, parent) // de outro iframe
    post({ ...msg('atividade-concluida', 'ohm-1'), chave: 'Apostila_OUTRA' }, inner.contentWindow, parent) // malformada
    post(msg('atividade-concluida', 'nao-declarada'), inner.contentWindow, parent)
    post('{"iclass":"progresso"}', inner.contentWindow, parent)
    await act(async () => {})
    expect(progressPosts()).toHaveLength(0)
    // No navegador, a mensagem que chega pelo quadro de fora é um objeto DA JANELA DELE
    // (outro Object.prototype): o teste monta a mensagem lá, como o navegador faz.
    const naJanelaDoQuadro = parent.JSON.parse(JSON.stringify(msg('atividade-concluida', 'ohm-1')))
    expect(Object.getPrototypeOf(naJanelaDoQuadro)).not.toBe(Object.prototype)
    post(naJanelaDoQuadro, inner.contentWindow, parent)
    await waitFor(() => expect(progressPosts()).toHaveLength(1))
    expect(progressPosts()[0][1]).toEqual({ email: 'ana@x.local', completedUnits: { Apostila_T: true, 'Apostila_W_1#itens': ['atividade:ohm-1'] } })
    // Pelo anunciador único (lib/announce.js, M-ANUNCIO), na região polite do <body>.
    await waitFor(() => expect(screen.getByTestId('anunciador-polite')).toHaveTextContent('Atividade registrada no seu progresso.'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    post(msg('atividade-concluida', 'ohm-1'), inner.contentWindow, parent) // repetida
    // Quem usa window.top chega na janela da casca: vale também, com a mesma fonte.
    post(msg('secao-vista', 'intro'), inner.contentWindow, window)
    post(msg('apostila-concluida', 'fim'), inner.contentWindow, parent)
    await waitFor(() => expect(progressPosts()).toHaveLength(3))
    // Concluída: a companheira sai do mapa (concluída vale tudo).
    expect(mocks.server).toEqual({ Apostila_T: true, Apostila_W_1: true })
    other.remove()
  })

  it('o aviso vai pelo anunciador único (M-ANUNCIO, J0): a mesma frase da segunda atividade é lida de novo', async () => {
    mocks.get.mockImplementation(async (url) => {
      if (url.startsWith('/api/student/progress')) return { success: true, completedUnits: { ...mocks.server } }
      return { ...ACCESS, atividades: ['ohm-1', 'ohm-2'] }
    })
    const { wrapper, inner } = await renderFrame()
    // Sem região viva própria: o texto vai para a região polite do <body> (lib/announce.js).
    expect(screen.queryByTestId('pagina-web-status')).toBeNull()
    post(msg('atividade-concluida', 'ohm-1'), inner.contentWindow, wrapper.contentWindow)
    const regiao = await screen.findByTestId('anunciador-polite')
    await waitFor(() => expect(regiao).toHaveTextContent('Atividade registrada no seu progresso.'))
    expect(regiao.parentElement).toBe(document.body)
    // A segunda atividade: a região é limpa na hora e a mesma frase volta depois da espera,
    // para o leitor de tela ler outra vez (com o <p role="status"> de antes, não lia).
    post(msg('atividade-concluida', 'ohm-2'), inner.contentWindow, wrapper.contentWindow)
    expect(regiao.textContent).toBe('')
    await waitFor(() => expect(regiao).toHaveTextContent('Atividade registrada no seu progresso.'))
    post(msg('apostila-concluida', 'fim'), inner.contentWindow, wrapper.contentWindow)
    await waitFor(() => expect(regiao).toHaveTextContent('Unidade marcada como concluída.'))
  })

  it('a casca nunca responde à página', async () => {
    const { wrapper, inner } = await renderFrame()
    const spy = vi.spyOn(inner.contentWindow, 'postMessage')
    post(msg('apostila-concluida', 'fim'), inner.contentWindow, wrapper.contentWindow)
    await waitFor(() => expect(progressPosts()).toHaveLength(1))
    expect(spy).not.toHaveBeenCalled()
  })

  it('na pré-visualização nada é gravado (o aviso diz)', async () => {
    const { wrapper, inner } = await renderFrame({ preview: true })
    expect(screen.getByText(/Na pré-visualização, o que você fizer nela não é gravado/)).toBeTruthy()
    post(msg('apostila-concluida', 'fim'), inner.contentWindow, wrapper.contentWindow)
    await act(async () => {})
    expect(progressPosts()).toHaveLength(0)
    await waitFor(() => expect(screen.getByTestId('anunciador-polite')).toHaveTextContent('Pré-visualização: o progresso não é gravado.'))
  })

  it('a fila do progresso é uma só: o "Concluir unidade" e a ponte não apagam um ao outro', async () => {
    mocks.server = {}
    const first = gravarProgresso('ana@x.local', (map) => ({ ...map, A: true }))
    const second = gravarProgresso('ana@x.local', (map) => ({ ...map, 'B#itens': ['secao:s1'] }))
    await Promise.all([first, second])
    expect(mocks.server).toEqual({ A: true, 'B#itens': ['secao:s1'] })
  })
})

describe('[UC-MATERIAL-106] tela cheia dentro do IClass e teclado', () => {
  it('abre como diálogo sem recarregar o iframe; Esc fecha e o foco volta ao botão', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { wrapper: iframe } = await renderFrame()
      const open = screen.getByRole('button', { name: 'Abrir em tela cheia' })
      open.focus()
      fireEvent.click(open)
      const dialog = screen.getByRole('dialog', { name: 'Material interativo: Resistores' })
      expect(dialog.getAttribute('aria-modal')).toBe('true')
      expect(dialog.contains(iframe)).toBe(true)
      expect(iframe.isConnected).toBe(true) // o mesmo iframe: a página não recarrega
      await act(async () => { vi.advanceTimersByTime(20) })
      const close = screen.getByRole('button', { name: 'Sair da tela cheia' })
      expect(document.activeElement).toBe(close)
      // O Tab dá a volta: a sentinela do fim leva ao botão; a do começo, ao quadro. As duas
      // têm nome para o leitor de tela.
      expect(screen.getByTestId('pagina-web-volta-fim').textContent).toBe('Voltar ao botão Sair da tela cheia')
      expect(screen.getByTestId('pagina-web-volta-inicio').textContent).toBe('Ir para o material interativo')
      fireEvent.focus(screen.getByTestId('pagina-web-volta-fim'))
      expect(document.activeElement).toBe(close)
      fireEvent.focus(screen.getByTestId('pagina-web-volta-inicio'))
      expect(document.activeElement).toBe(iframe)
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      await act(async () => { vi.advanceTimersByTime(20) })
      expect(document.activeElement).toBe(open)
      fireEvent.click(open)
      fireEvent.click(screen.getByRole('button', { name: 'Sair da tela cheia' }))
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a tela cheia solta os ancestrais que prenderiam o position: fixed (transform, filtro) e devolve ao sair', () => {
    const outer = document.createElement('div')
    outer.style.transform = 'translateY(0px)'
    outer.style.filter = 'blur(0px)'
    const middle = document.createElement('div')
    const box = document.createElement('div')
    middle.appendChild(box)
    outer.appendChild(middle)
    document.body.appendChild(outer)
    const restore = releaseFixedAncestors(box)
    expect(outer.style.getPropertyValue('transform')).toBe('none')
    expect(outer.style.getPropertyPriority('transform')).toBe('important')
    expect(outer.style.getPropertyValue('filter')).toBe('none')
    expect(middle.getAttribute('style')).toBeNull()
    restore()
    expect(outer.style.getPropertyValue('transform')).toBe('translateY(0px)')
    expect(outer.style.getPropertyPriority('transform')).toBe('')
    expect(outer.style.getPropertyValue('filter')).toBe('blur(0px)')
    outer.remove()
  })

  it('"Pular o material interativo" leva o foco para depois do iframe', async () => {
    await renderFrame()
    fireEvent.click(screen.getByText('Pular o material interativo'))
    expect(document.activeElement.textContent).toBe('Fim do material interativo.')
  })
})

describe('[UC-MATERIAL-106] resumo do progresso da página', () => {
  it('mostra as seções e atividades declaradas que o aluno já fez; concluída, todas', () => {
    render(<PaginaWebResumo map={{ 'A#itens': ['secao:intro', 'atividade:ohm-1'] }} unitKey="A" items={{ secoes: ['intro', 'fim'], atividades: ['ohm-1'] }} />)
    expect(screen.getByTestId('pagina-web-resumo').textContent).toBe('Seções vistas: 1 de 2 · Atividades feitas: 1 de 1')
    cleanup()
    render(<PaginaWebResumo map={{ A: true }} unitKey="A" items={{ secoes: ['intro', 'fim'], atividades: ['ohm-1'] }} />)
    expect(screen.getByTestId('pagina-web-resumo').textContent).toBe('Seções vistas: 2 de 2 · Atividades feitas: 1 de 1')
    cleanup()
    const { container } = render(<PaginaWebResumo map={{}} unitKey="A" items={{ secoes: [], atividades: [] }} />)
    expect(container.textContent).toBe('')
  })
})

describe('[UC-MATERIAL-106] botão da versão em texto', () => {
  it('troca o rótulo conforme o modo', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<AlternarPaginaWeb textMode={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Versão em texto' }))
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(<AlternarPaginaWeb textMode onToggle={onToggle} />)
    expect(screen.getByRole('button', { name: 'Material interativo' })).toBeTruthy()
  })
})
