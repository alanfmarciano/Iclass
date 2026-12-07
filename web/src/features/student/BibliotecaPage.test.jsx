import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BibliotecaPage, { embed } from './BibliotecaPage'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get, post: vi.fn() } }))
vi.mock('./useStudent', () => ({ useStudent: () => ({ email: 'ana@x.local', studentClass: '1DES', courseId: 'DES' }) }))

// H5d (SEG-16): a CSP do IClass (frame-src) só deixa embutir o próprio IClass e os
// players do YouTube e do Vimeo. A prévia de PDF fica para o PDF enviado ao IClass; o PDF
// de link externo deixou de virar um iframe que o navegador recusaria (tela em branco) e
// abre pelo botão "Abrir em nova aba".
describe('Biblioteca do aluno · prévia compatível com a CSP', () => {
  it('[UC-SEC-002] YouTube e Vimeo continuam no player embutido', () => {
    expect(embed({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })).toEqual({ kind: 'iframe', src: 'https://www.youtube.com/embed/dQw4w9WgXcQ' })
    expect(embed({ url: 'https://vimeo.com/123456' })).toEqual({ kind: 'iframe', src: 'https://player.vimeo.com/video/123456' })
  })

  it('[UC-SEC-002] PDF enviado ao IClass tem prévia; PDF de outro site não vira iframe', () => {
    expect(embed({ type: 'pdf', url: '/uploads/apostila.pdf' })).toEqual({ kind: 'pdf', src: '/uploads/apostila.pdf?preview=1' })
    expect(embed({ type: 'pdf', url: '/uploads/apostila.pdf?access=abc' })).toEqual({ kind: 'pdf', src: '/uploads/apostila.pdf?access=abc&preview=1' })
    expect(embed({ type: 'pdf', url: `${window.location.origin}/uploads/a.pdf` }).kind).toBe('pdf')
    expect(embed({ type: 'pdf', url: 'https://outro-site.example/material.pdf' })).toEqual({ kind: 'none' })
    expect(embed({ url: 'http://192.168.0.50/material.pdf' })).toEqual({ kind: 'none' })
  })
})

// Fase 3, C16 (P5-S2): o resultado da Busca abre o material pelo endereço (?material=<id>).
describe('[UC-BUSCA-003] Biblioteca do aluno · material aberto pelo endereço', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks() })

  it('?material= abre o material; fechar tira o parâmetro (o voltar não reabre)', async () => {
    mocks.get.mockResolvedValue([
      { id: 'lib1', name: 'Guia do roteador', description: 'Passo a passo.', type: 'link', kind: 'link', url: 'https://exemplo.invalid/guia', tags: [], materia: 'Geral' },
      { id: 'lib2', name: 'Outro', description: '', type: 'link', kind: 'link', url: 'https://exemplo.invalid/outro', tags: [], materia: 'Geral' },
    ])
    function Probe() { const location = useLocation(); return <p data-testid="local">{location.search}</p> }
    render(
      <MemoryRouter initialEntries={['/aluno/biblioteca?material=lib1']}>
        <Routes><Route path="/aluno/biblioteca" element={<><BibliotecaPage /><Probe /></>} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByRole('dialog', { name: 'Guia do roteador' })).toBeInTheDocument()
    // Sob carga, o ouvinte do Escape do diálogo pode entrar depois de o diálogo aparecer
    // (efeito): aperta de novo até ele fechar, em vez de conferir na hora (conferência J3,
    // teste intermitente).
    await waitFor(() => {
      if (screen.queryByRole('dialog')) fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => expect(screen.getByTestId('local').textContent).toBe(''))
  })
})

// Fase 4, A11 (CRIT-09; G2-S12 do desenho): o vídeo da Biblioteca abria sem <track> e sem
// transcrição. Agora a legenda vem pela API (o <track> não manda o cabeçalho da sessão) e
// entra no player como Blob URL, ligada; "Ver transcrição" mostra o texto abaixo do vídeo.
describe('[UC-MATERIAL-206] Biblioteca do aluno · legenda e transcrição do vídeo', () => {
  const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nOlá, turma\n'
  const VIDEO = { id: 'lib_v', name: 'Aula de cabos', description: '', type: 'video', kind: 'file', url: '/uploads/aula.mp4?access=t', tags: [], materia: 'Geral', temLegenda: true, temTranscricao: true }
  let created
  let revoked

  function renderAt(material) {
    return render(
      <MemoryRouter initialEntries={[`/aluno/biblioteca?material=${material}`]}>
        <Routes><Route path="/aluno/biblioteca" element={<BibliotecaPage />} /></Routes>
      </MemoryRouter>,
    )
  }

  beforeEach(() => {
    created = []
    revoked = []
    URL.createObjectURL = vi.fn((blob) => { created.push(blob); return `blob:legenda-${created.length}` })
    URL.revokeObjectURL = vi.fn((url) => { revoked.push(url) })
  })
  afterEach(() => { cleanup(); vi.clearAllMocks() })

  it('vídeo com legenda: busca o VTT pela API e o player nasce com <track kind=captions> ligado; fechar libera o Blob URL', async () => {
    let answer
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/student/library?')) return Promise.resolve([VIDEO])
      if (url.startsWith('/api/student/library/lib_v/legenda?')) return new Promise((resolve) => { answer = resolve })
      return Promise.reject(new Error(`inesperado: ${url}`))
    })
    renderAt('lib_v')
    const dialog = await screen.findByRole('dialog', { name: 'Aula de cabos' })
    // Enquanto a legenda não chega, o vídeo espera (o track precisa existir quando ele nasce).
    expect(within(dialog).getByRole('status')).toHaveTextContent('Carregando a legenda do vídeo…')
    expect(dialog.querySelector('video')).toBeNull()
    expect(mocks.get).toHaveBeenCalledWith('/api/student/library/lib_v/legenda?courseId=DES&studentClass=1DES', { raw: true })
    answer(VTT)
    await waitFor(() => expect(dialog.querySelector('video')).not.toBeNull())
    const track = dialog.querySelector('video track')
    expect(track).not.toBeNull()
    expect(track.getAttribute('kind')).toBe('captions')
    expect(track.getAttribute('srclang')).toBe('pt')
    expect(track.getAttribute('label')).toBe('Português')
    expect(track.hasAttribute('default')).toBe(true)
    expect(track.getAttribute('src')).toBe('blob:legenda-1')
    expect(created[0].type).toBe('text/vtt')
    const lido = await new Promise((resolve) => {
      const leitor = new FileReader()
      leitor.onload = () => resolve(leitor.result)
      leitor.readAsText(created[0])
    })
    expect(lido).toBe(VTT)
    await waitFor(() => {
      if (screen.queryByRole('dialog')) fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(revoked).toEqual(['blob:legenda-1'])
  })

  it('legenda que não carrega: o vídeo abre sem ela e avisa que a transcrição continua', async () => {
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/student/library?')) return Promise.resolve([VIDEO])
      return Promise.reject(Object.assign(new Error('Este vídeo não tem legenda.'), { status: 404 }))
    })
    renderAt('lib_v')
    const dialog = await screen.findByRole('dialog', { name: 'Aula de cabos' })
    expect(await within(dialog).findByText(/Não foi possível carregar a legenda deste vídeo\. A transcrição continua disponível abaixo\./)).toBeInTheDocument()
    expect(dialog.querySelector('video')).not.toBeNull()
    expect(dialog.querySelector('video track')).toBeNull()
  })

  it('vídeo sem legenda abre na hora, sem pedir legenda nem mostrar "Ver transcrição"', async () => {
    mocks.get.mockResolvedValue([{ ...VIDEO, temLegenda: false, temTranscricao: false }])
    renderAt('lib_v')
    const dialog = await screen.findByRole('dialog', { name: 'Aula de cabos' })
    expect(dialog.querySelector('video')).not.toBeNull()
    expect(dialog.querySelector('video track')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Ver transcrição' })).toBeNull()
    expect(mocks.get).toHaveBeenCalledTimes(1)
  })

  it('"Ver transcrição" (também no vídeo do YouTube): busca o texto, mostra numa região com nome e esconde de novo', async () => {
    const youtube = { ...VIDEO, id: 'lib_yt', name: 'Vídeo do YouTube', kind: 'link', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', temLegenda: false }
    mocks.get.mockImplementation((url) => {
      if (url.startsWith('/api/student/library?')) return Promise.resolve([youtube])
      if (url === '/api/student/library/lib_yt/transcricao?courseId=DES&studentClass=1DES') return Promise.resolve({ transcricao: 'Bom dia, turma.\nHoje: cabos.' })
      return Promise.reject(new Error(`inesperado: ${url}`))
    })
    renderAt('lib_yt')
    const dialog = await screen.findByRole('dialog', { name: 'Vídeo do YouTube' })
    const button = within(dialog).getByRole('button', { name: 'Ver transcrição' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    const region = await within(dialog).findByRole('region', { name: 'Transcrição de Vídeo do YouTube' })
    expect(region).toHaveTextContent('Bom dia, turma. Hoje: cabos.')
    expect(region).toHaveAttribute('tabindex', '0')
    const hide = within(dialog).getByRole('button', { name: 'Esconder transcrição' })
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(hide.getAttribute('aria-controls'))).toContainElement(region)
    fireEvent.click(hide)
    expect(within(dialog).queryByRole('region', { name: /Transcrição/ })).toBeNull()
    // Abrir de novo não busca outra vez.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ver transcrição' }))
    expect(within(dialog).getByRole('region', { name: 'Transcrição de Vídeo do YouTube' })).toBeInTheDocument()
    expect(mocks.get.mock.calls.filter(([url]) => url.includes('/transcricao')).length).toBe(1)
  })

  it('o cartão do vídeo diz "Com legenda" e "Com transcrição"', async () => {
    mocks.get.mockImplementation((url) => (url.startsWith('/api/student/library?')
      ? Promise.resolve([VIDEO, { ...VIDEO, id: 'lib_pdf', name: 'Apostila', type: 'pdf', temLegenda: false, temTranscricao: false }])
      : Promise.reject(new Error(url))))
    render(<MemoryRouter><BibliotecaPage /></MemoryRouter>)
    const card = (await screen.findByText('Aula de cabos')).closest('button')
    expect(within(card).getByText('Com legenda')).toBeInTheDocument()
    expect(within(card).getByText('Com transcrição')).toBeInTheDocument()
    expect(within(screen.getByText('Apostila').closest('button')).queryByText('Com legenda')).toBeNull()
  })
})
