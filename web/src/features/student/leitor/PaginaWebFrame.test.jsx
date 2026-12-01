// Fase 4, AG9c: a casca da página web (PaginaWebFrame.jsx).
// [UC-MATERIAL-106] o iframe sai com sandbox="allow-scripts" e nada mais, título e aviso; a
//   ponte só ouve o próprio iframe (event.source), no formato fechado e com os ids
//   declarados; a pré-visualização não grava; a tela cheia é um diálogo dentro do IClass
//   (Esc e o botão voltam, o foco volta para quem abriu, o Tab dá a volta no diálogo).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PaginaWebFrame, { PAGINA_WEB_AVISO, PaginaWebResumo, releaseFixedAncestors } from './PaginaWebFrame'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))

const ACCESS = { success: true, url: '/pagina-web/tok123/SA1/apostila.html', expiraEm: Date.now() + 20 * 60 * 1000, secoes: ['intro', 'fim'], atividades: ['ohm-1'] }
const msg = (tipo, id) => ({ iclass: 'progresso', v: 1, tipo, id })

function post(data, source) {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, source, origin: 'null' })) })
}

async function renderFrame(props = {}) {
  const onItem = vi.fn()
  const onLoaded = vi.fn()
  render(<PaginaWebFrame unitKey="Apostila_W_1" title="Resistores" courseId="C1" studentClass="1A" onItem={onItem} onLoaded={onLoaded} {...props} />)
  const iframe = await screen.findByTitle('Material interativo: Resistores')
  return { iframe, onItem, onLoaded }
}

beforeEach(() => {
  mocks.get.mockResolvedValue(ACCESS)
  window.requestAnimationFrame = (fn) => setTimeout(fn, 0)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('[UC-MATERIAL-106] iframe da página web', () => {
  it('pede o token da unidade e abre o iframe isolado, com título, aviso e o endereço do token', async () => {
    const { iframe, onLoaded } = await renderFrame()
    expect(mocks.get).toHaveBeenCalledWith('/api/pagina-web/acesso?unidade=Apostila_W_1&courseId=C1&studentClass=1A')
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe.getAttribute('src')).toBe(ACCESS.url)
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(iframe.getAttribute('src')).not.toMatch(/session|token=/i)
    expect(screen.getByText(PAGINA_WEB_AVISO)).toBeTruthy()
    expect(iframe.getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Abrir em tela cheia' })).toBeTruthy()
    expect(screen.getByText('Pular o material interativo')).toBeTruthy()
    expect(onLoaded).toHaveBeenCalledWith({ secoes: ['intro', 'fim'], atividades: ['ohm-1'] })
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
    expect(mocks.get).toHaveBeenCalledTimes(2)
  })

  it('"Recarregar" pede um token novo (o de 20 min venceu) e troca o endereço', async () => {
    const { iframe } = await renderFrame()
    mocks.get.mockResolvedValue({ ...ACCESS, url: '/pagina-web/tok456/SA1/apostila.html' })
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar' }))
    await waitFor(() => expect(screen.getByTitle('Material interativo: Resistores').getAttribute('src')).toBe('/pagina-web/tok456/SA1/apostila.html'))
    expect(iframe.isConnected).toBe(false)
  })
})

describe('[UC-MATERIAL-106] ponte de progresso na casca', () => {
  it('aceita só a mensagem do próprio iframe, no formato e com id declarado', async () => {
    const { iframe, onItem } = await renderFrame()
    post(msg('atividade-concluida', 'ohm-1'), window) // da janela de cima
    post(msg('atividade-concluida', 'ohm-1'), null) // sem fonte
    const other = document.createElement('iframe')
    document.body.appendChild(other)
    post(msg('atividade-concluida', 'ohm-1'), other.contentWindow) // de outro iframe
    post({ ...msg('atividade-concluida', 'ohm-1'), chave: 'Apostila_OUTRA' }, iframe.contentWindow) // malformada
    post(msg('atividade-concluida', 'nao-declarada'), iframe.contentWindow)
    post('{"iclass":"progresso"}', iframe.contentWindow)
    expect(onItem).not.toHaveBeenCalled()
    post(msg('atividade-concluida', 'ohm-1'), iframe.contentWindow)
    expect(onItem).toHaveBeenCalledTimes(1)
    expect(onItem).toHaveBeenCalledWith({ tipo: 'atividade-concluida', id: 'ohm-1' })
    expect(screen.getByTestId('pagina-web-status').textContent).toBe('Atividade registrada no seu progresso.')
    post(msg('atividade-concluida', 'ohm-1'), iframe.contentWindow) // repetida
    post(msg('secao-vista', 'intro'), iframe.contentWindow)
    post(msg('apostila-concluida', 'fim'), iframe.contentWindow)
    expect(onItem.mock.calls.map(([item]) => item.tipo)).toEqual(['atividade-concluida', 'secao-vista', 'apostila-concluida'])
    other.remove()
  })

  it('a casca nunca responde à página', async () => {
    const { iframe } = await renderFrame()
    const spy = vi.spyOn(iframe.contentWindow, 'postMessage')
    post(msg('apostila-concluida', 'fim'), iframe.contentWindow)
    expect(spy).not.toHaveBeenCalled()
  })

  it('na pré-visualização nada é gravado (o aviso diz)', async () => {
    const { iframe, onItem } = await renderFrame({ preview: true })
    expect(screen.getByText(/Na pré-visualização, o que você fizer nela não é gravado/)).toBeTruthy()
    post(msg('apostila-concluida', 'fim'), iframe.contentWindow)
    expect(onItem).not.toHaveBeenCalled()
    expect(screen.getByTestId('pagina-web-status').textContent).toBe('Pré-visualização: o progresso não é gravado.')
  })
})

describe('[UC-MATERIAL-106] tela cheia dentro do IClass e teclado', () => {
  it('abre como diálogo sem recarregar o iframe; Esc fecha e o foco volta ao botão', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { iframe } = await renderFrame()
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
      // O Tab dá a volta: a sentinela do fim leva ao botão; a do começo, ao iframe.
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
  it('mostra as seções e atividades declaradas que o aluno já fez', () => {
    render(<PaginaWebResumo map={{ 'A#itens': ['secao:intro', 'atividade:ohm-1'] }} unitKey="A" items={{ secoes: ['intro', 'fim'], atividades: ['ohm-1'] }} />)
    expect(screen.getByTestId('pagina-web-resumo').textContent).toBe('Seções vistas: 1 de 2 · Atividades feitas: 1 de 1')
    cleanup()
    const { container } = render(<PaginaWebResumo map={{}} unitKey="A" items={{ secoes: [], atividades: [] }} />)
    expect(container.textContent).toBe('')
  })
})
