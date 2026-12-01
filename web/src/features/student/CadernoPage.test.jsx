import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fase 2, H9b (ENG-03): o caderno tem o mesmo teto do servidor (50.000 caracteres por
// unidade) e mostra a contagem a partir de 45.000. Antes não havia limite nenhum e o
// aluno gravava notas de 9 MB que pesavam a sala inteira.
const apiPost = vi.hoisted(() => vi.fn())
const apiGet = vi.hoisted(() => vi.fn())
const printMocks = vi.hoisted(() => ({ open: vi.fn(), print: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get: apiGet, post: apiPost }, hasActiveSession: () => true }))
vi.mock('./useStudent', () => ({ useStudent: () => ({ email: 'ana@escola.local', name: 'Ana', displayName: 'Ana Souza', courseId: 'DES', studentClass: '1DES', courses: [{ id: 'DES', name: 'Desenvolvimento de Sistemas' }] }) }))
vi.mock('../../context/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }))
vi.mock('../../context/BrandingProvider', () => ({ useBranding: () => ({ branding: { displayName: 'Escola Técnica Azul', schoolName: 'Escola Técnica Azul' } }) }))
vi.mock('../../lib/printDocument', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, openPrintWindow: printMocks.open, printDocument: printMocks.print }
})

import { Link, MemoryRouter, RouterProvider, createMemoryRouter } from 'react-router-dom'
import CadernoPageComponent from './CadernoPage'
import { Textarea, formatCharCount } from '../../components/ui/Textarea'
import { notebookFileName, notebookPrintOptions, notebookSections, notebookText } from './cadernoExport'
import { printDocumentHtml } from '../../lib/printDocument'
import { afterUnsavedChangesCheck } from '../../hooks/useUnsavedChangesGuard'
import { resetSchoolTimeZoneCache } from '../../components/ui/SaveStatus'

const EMPTY_NOTEBOOK = { success: true, geral: '', unidades: [], timezone: 'America/Sao_Paulo' }
function CadernoPage() {
  return <MemoryRouter><CadernoPageComponent /></MemoryRouter>
}

beforeEach(() => {
  apiPost.mockReset()
  apiPost.mockResolvedValue({ note: '' })
  apiGet.mockReset()
  apiGet.mockResolvedValue(EMPTY_NOTEBOOK)
  printMocks.open.mockReset()
  printMocks.print.mockReset()
})
afterEach(() => cleanup())

describe('[UC-CADERNO-001] Caderno do aluno: teto de 50.000 caracteres e contagem', () => {
  it('o campo tem maxLength 50.000 e a contagem só aparece a partir de 45.000', async () => {
    apiPost.mockResolvedValue({ note: 'curta' })
    const { container } = render(<CadernoPage />)
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field.value).toBe('curta'))
    expect(field.getAttribute('maxLength')).toBe('50000')
    expect(screen.queryByText(/caracteres$/)).not.toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'a'.repeat(45000) } })
    expect(screen.getByText('45.000 de 50.000 caracteres')).toBeInTheDocument()
    expect(field.getAttribute('aria-describedby')).toBe('nb-counter')
  })

  it('nota antiga maior que o teto aparece inteira, com a contagem em destaque', async () => {
    apiPost.mockResolvedValue({ note: 'b'.repeat(60000) })
    const { container } = render(<CadernoPage />)
    await waitFor(() => expect(container.querySelector('#nb').value.length).toBe(60000))
    expect(screen.getByText('60.000 de 50.000 caracteres')).toHaveClass('text-warning')
  })

  it('Textarea sem counterFrom só aplica o teto; formatCharCount usa o milhar com ponto', () => {
    const { container } = render(<Textarea id="x" value={'c'.repeat(4999)} maxLength={5000} onChange={() => {}} />)
    expect(container.querySelector('#x').getAttribute('maxLength')).toBe('5000')
    expect(screen.queryByText(/caracteres$/)).not.toBeInTheDocument()
    expect(formatCharCount(1000000)).toBe('1.000.000')
    expect(formatCharCount(999)).toBe('999')
  })
})

// Fase 3, C17 (P5-S3; UXA-14, D25 do P5): o caderno sai do IClass. Antes só a nota geral
// aparecia (e só para editar); as notas das unidades e os destaques ficavam presos no
// leitor, e nada imprimia nem baixava.
const NOTEBOOK = {
  success: true,
  timezone: 'America/Sao_Paulo',
  geral: 'Estudar para a prova',
  unidades: [
    { chave: 'Apostila_DES_1', titulo: 'Redes <locais>', modulo: 'Fundamentos', nota: 'Linha 1\nLinha 2', destaques: [{ paragrafo: 'p2', trecho: 'A rede liga <b>computadores</b>', nota: 'cai na prova' }] },
    { chave: 'Apostila_DES_3', titulo: 'Laboratório', modulo: 'Prática', nota: '', destaques: [{ paragrafo: 'p1', trecho: 'Cabo par trançado', nota: '' }] },
  ],
}

describe('[UC-CADERNO-002] Caderno do aluno: notas por unidade, imprimir e baixar .txt', () => {
  it('"Minhas notas por unidade" lista cada unidade com o módulo, a nota e os destaques, como texto', async () => {
    apiPost.mockResolvedValue({ note: 'Estudar para a prova' })
    apiGet.mockResolvedValue(NOTEBOOK)
    const { container } = render(<CadernoPage />)
    expect(await screen.findByRole('link', { name: 'Redes <locais>' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_1')
    expect(apiGet).toHaveBeenCalledWith('/api/student/notebook?courseId=DES&studentClass=1DES')
    const unit = screen.getByRole('region', { name: 'Redes <locais>' })
    expect(unit).toHaveTextContent('Fundamentos')
    expect(unit).toHaveTextContent('Linha 1 Linha 2')
    expect(unit).toHaveTextContent('“A rede liga <b>computadores</b>”')
    expect(unit).toHaveTextContent('cai na prova')
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByRole('region', { name: 'Laboratório' })).toHaveTextContent('Cabo par trançado')
  })

  it('sem nota de unidade, diz como começar', async () => {
    render(<CadernoPage />)
    expect(await screen.findByText(/Nenhuma nota de unidade ainda/)).toBeInTheDocument()
  })

  it('falha ao carregar as notas das unidades mostra o erro e "Tentar de novo"', async () => {
    apiGet.mockRejectedValueOnce(new Error('Sem conexão com o servidor.'))
    render(<CadernoPage />)
    expect(await screen.findByText('Sem conexão com o servidor.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText(/Nenhuma nota de unidade ainda/)).toBeInTheDocument()
  })

  it('"Imprimir caderno" abre o documento da escola com a nota geral da tela e as unidades', async () => {
    apiPost.mockResolvedValue({ note: 'Estudar para a prova' })
    apiGet.mockResolvedValue(NOTEBOOK)
    printMocks.open.mockReturnValue({ fake: true })
    printMocks.print.mockReturnValue(true)
    const { container } = render(<CadernoPage />)
    await screen.findByRole('link', { name: 'Redes <locais>' })
    await waitFor(() => expect(container.querySelector('#nb').value).toBe('Estudar para a prova'))
    fireEvent.change(container.querySelector('#nb'), { target: { value: 'Ainda não salvo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir caderno' }))
    expect(printMocks.open).toHaveBeenCalledTimes(1)
    const [options, win] = printMocks.print.mock.calls[0]
    expect(win).toEqual({ fake: true })
    expect(options.titulo).toBe('Caderno')
    expect(options.subtitulo).toBe('Ana Souza · Desenvolvimento de Sistemas · Turma 1DES')
    expect(options.escola.nome).toBe('Escola Técnica Azul')
    expect(options.secoes.map((section) => section.titulo)).toEqual(['Anotações gerais', 'Redes <locais>', 'Laboratório'])
    expect(options.secoes[0].paragrafos).toContain('Ainda não salvo')
    // O HTML do documento escapa tudo o que veio do aluno e da apostila.
    const html = printDocumentHtml(options)
    expect(html).toContain('Redes &lt;locais&gt;')
    expect(html).toContain('A rede liga &lt;b&gt;computadores&lt;/b&gt;')
    expect(html).not.toContain('<b>computadores')
    expect(html).toContain('Gerado por Escola Técnica Azul em')
  })

  it('janela bloqueada: avisa como liberar', async () => {
    printMocks.open.mockReturnValue(null)
    printMocks.print.mockReturnValue(false)
    render(<CadernoPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir caderno' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('O navegador bloqueou a janela do caderno.')
  })

  it('"Baixar caderno (.txt)" baixa no aparelho (Blob), com o nome do curso e a data', async () => {
    apiGet.mockResolvedValue(NOTEBOOK)
    const created = []
    const createObjectURL = vi.fn((blob) => { created.push(blob); return 'blob:caderno' })
    const revokeObjectURL = vi.fn()
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
    const clicks = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function record() { clicks.push({ href: this.href, download: this.download }) })
    try {
      render(<CadernoPage />)
      await screen.findByRole('link', { name: 'Redes <locais>' })
      fireEvent.click(screen.getByRole('button', { name: 'Baixar caderno (.txt)' }))
      expect(clicks).toHaveLength(1)
      expect(clicks[0].download).toMatch(/^caderno-desenvolvimento-de-sistemas-\d{4}-\d{2}-\d{2}\.txt$/)
      expect(created[0].type).toBe('text/plain;charset=utf-8')
      // Blob do jsdom sem .text(): lê pelo FileReader.
      const text = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(created[0]) })
      expect(text).toContain('Caderno de Ana Souza')
      expect(text).toContain('=== Fundamentos · Redes <locais> ===')
      expect(text).toContain('Linha 1\r\nLinha 2')
      expect(text).toContain('- "A rede liga <b>computadores</b>"\r\n  cai na prova')
    } finally {
      click.mockRestore()
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('notebookText e notebookSections: BOM, CRLF, vazio e anotações de antes', () => {
    const when = new Date('2026-11-23T15:05:00Z')
    const text = notebookText({ notebook: NOTEBOOK, studentName: 'Ana', courseName: 'Redes', studentClass: '1DES', when, timeZone: 'America/Sao_Paulo' })
    expect(text.startsWith('﻿Caderno de Ana\r\nRedes · Turma 1DES\r\nBaixado em 23/11/2026 às 12:05\r\n')).toBe(true)
    expect(text).toContain('=== Anotações gerais ===\r\nEstudar para a prova')
    expect(text).toContain('Destaques:\r\n- "Cabo par trançado"')
    expect(text).not.toMatch(/[^\r]\n/)
    expect(notebookText({ notebook: { geral: '', unidades: [] }, when })).toContain('O caderno ainda está vazio.')
    const legacy = notebookSections({ geral: '', unidades: [], anteriores: { nota: 'texto antigo', destaques: [] } })
    expect(legacy).toEqual([{ titulo: 'Anotações anteriores', nota: 'texto antigo', destaques: [] }])
    expect(notebookFileName('Técnico em Informática!', new Date(2026, 10, 3))).toBe('caderno-tecnico-em-informatica-2026-11-03.txt')
    expect(notebookFileName('', new Date(2026, 0, 9))).toBe('caderno-2026-01-09.txt')
    const empty = notebookPrintOptions({ notebook: null })
    expect(empty.secoes).toEqual([{ texto: 'O caderno ainda está vazio.' }])
  })
})

// Fase 4, AG3 (G3-S2; UXA-18, D7 do G3, contrato C-G3-4): o destaque do Caderno levava só
// à unidade (unitHref(chave)); agora leva ao parágrafo, e o leitor acha o trecho mesmo
// com a apostila editada.
describe('[UC-CADERNO-004] Caderno do aluno: destaque leva ao parágrafo da apostila', () => {
  it('o trecho é um link para ?unidade=<chave>&paragrafo=pN; o título continua levando à unidade', async () => {
    apiGet.mockResolvedValue(NOTEBOOK)
    render(<CadernoPage />)
    expect(await screen.findByRole('link', { name: 'Redes <locais>' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_1')
    expect(screen.getByRole('link', { name: '“A rede liga <b>computadores</b>”' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_1&paragrafo=p2')
    expect(screen.getByRole('link', { name: '“Cabo par trançado”' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_3&paragrafo=p1')
  })

  it('destaque só com nota ganha "Abrir o parágrafo na apostila"; id de formato antigo e "Anotações anteriores" ficam sem link', async () => {
    apiGet.mockResolvedValue({
      ...NOTEBOOK,
      unidades: [{ chave: 'Apostila_DES_1', titulo: 'Redes', modulo: 'Fundamentos', nota: '', destaques: [
        { paragrafo: 'p5', trecho: '', nota: 'só a nota' },
        { paragrafo: 'geral', trecho: 'Trecho antigo', nota: '' },
      ] }],
      anteriores: { nota: '', destaques: [{ paragrafo: 'p1', trecho: 'De antes', nota: '' }] },
    })
    render(<CadernoPage />)
    expect(await screen.findByRole('link', { name: 'Abrir o parágrafo na apostila' })).toHaveAttribute('href', '/aluno/modulos?unidade=Apostila_DES_1&paragrafo=p5')
    // Texto pequeno em text-primary ficava abaixo de 4,5:1 no tema claro (axe color-contrast,
    // revisão do AG3): o link usa a cor do texto secundário, sublinhado.
    expect(screen.getByRole('link', { name: 'Abrir o parágrafo na apostila' })).not.toHaveClass('text-primary')
    expect(screen.getByText('“Trecho antigo”').closest('a')).toBeNull()
    expect(screen.getByText('“De antes”').closest('a')).toBeNull()
  })
})

// Fase 4, AG4 (G3-S3; UXA-18, D6 do G3, contratos C-G3-3 e M-GUARDA): a nota geral só
// gravava pelo botão "Salvar", e trocar de menu descartava o texto sem aviso. Agora grava
// 1,5 s depois da última tecla, mostra "Salvo às", tem "Salvar agora" e, ao sair com algo
// pendente, grava antes (e pergunta se não der).
function renderComRotas() {
  const router = createMemoryRouter([
    { path: '/aluno/caderno', element: <><CadernoPageComponent /><Link to="/aluno/inicio">Ir para a Início</Link></> },
    { path: '/aluno/inicio', element: <p>Página inicial</p> },
  ], { initialEntries: ['/aluno/caderno'] })
  return render(<RouterProvider router={router} />)
}

function saveCalls() {
  return apiPost.mock.calls.filter(([url]) => url === '/api/student/notes/save')
}

describe('[UC-CADERNO-003] Caderno do aluno: salva sozinho e avisa ao sair', () => {
  it('grava 1,5 s depois da última tecla na chave geral, com o prazo do salvamento automático, e mostra "Salvo às" no fuso da escola', async () => {
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: 'Estudar' } : { success: true }))
    const { container } = render(<CadernoPage />)
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field.value).toBe('Estudar'))
    expect(field).not.toBeDisabled()
    await screen.findByText('Nenhuma nota de unidade ainda.', { exact: false })
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T17:32:00Z'))
    try {
      fireEvent.change(field, { target: { value: 'Estudar redes' } })
      expect(screen.getByText('Salvando…')).toBeInTheDocument()
      act(() => { vi.advanceTimersByTime(1499) })
      expect(saveCalls()).toHaveLength(0)
      act(() => { vi.advanceTimersByTime(1) })
      await act(async () => {})
      expect(saveCalls()).toEqual([['/api/student/notes/save', { email: 'ana@escola.local', moduleKey: 'geral', note: 'Estudar redes' }, { timeoutMs: 15000 }]])
      expect(screen.getByText('Salvo às 14:32.')).toBeInTheDocument()
      expect(screen.getByText('Salvo às 14:32.').closest('[role="status"]')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('"Salvar agora" grava na hora; a falha mostra o erro com "Tentar de novo", e o texto continua no campo', async () => {
    const offline = Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true })
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    const { container } = render(<CadernoPage />)
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    apiPost.mockImplementation(async (url) => {
      if (url === '/api/student/notes/get') return { note: '' }
      throw offline
    })
    fireEvent.change(field, { target: { value: 'Prova na sexta' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar agora' }))
    expect(await screen.findByText(/Não foi possível salvar: sem conexão com o servidor/)).toBeInTheDocument()
    expect(field.value).toBe('Prova na sexta')
    expect(saveCalls()).toHaveLength(1)

    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText(/^Salvo às \d{2}:\d{2}\.$/)).toBeInTheDocument()
    expect(saveCalls()).toHaveLength(2)
    expect(saveCalls()[1][1]).toEqual({ email: 'ana@escola.local', moduleKey: 'geral', note: 'Prova na sexta' })
  })

  it('a leitura que falha não deixa escrever por cima da nota guardada: campo travado, erro e "Tentar de novo"', async () => {
    apiPost.mockRejectedValueOnce(Object.assign(new Error('Sem conexão com o servidor do IClass'), { status: 0, network: true }))
    const { container } = render(<CadernoPage />)
    expect(await screen.findByText(/Não foi possível abrir o caderno: Sem conexão com o servidor do IClass\./)).toBeInTheDocument()
    expect(container.querySelector('#nb')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Salvar agora' })).toBeDisabled()
    apiPost.mockResolvedValueOnce({ note: 'nota guardada' })
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(container.querySelector('#nb').value).toBe('nota guardada'))
    expect(container.querySelector('#nb')).not.toBeDisabled()
    expect(saveCalls()).toHaveLength(0)
  })

  it('sair pelo menu com texto pendente grava antes e segue, sem diálogo', async () => {
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    const { container } = renderComRotas()
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    fireEvent.change(field, { target: { value: 'Digitei e saí logo' } })
    fireEvent.click(screen.getByRole('link', { name: 'Ir para a Início' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(saveCalls()[0][1]).toEqual({ email: 'ana@escola.local', moduleKey: 'geral', note: 'Digitei e saí logo' })
  })

  it('sair com o servidor fora do ar: o diálogo "Você tem anotações não salvas" pergunta; "Continuar aqui" fica com o texto', async () => {
    apiPost.mockImplementation(async (url) => {
      if (url === '/api/student/notes/get') return { note: '' }
      throw Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true })
    })
    const { container } = renderComRotas()
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    fireEvent.change(field, { target: { value: 'Texto que não pode sumir' } })
    fireEvent.click(screen.getByRole('link', { name: 'Ir para a Início' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Não foi possível salvar. Confira a conexão e tente de novo.')
    expect(within(dialog).getByRole('button', { name: 'Salvar e sair' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Sair sem salvar' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar aqui' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText('Página inicial')).toBeNull()
    expect(container.querySelector('#nb').value).toBe('Texto que não pode sumir')
  })

  // Revisão 2 do AG4: "Sair sem salvar" ainda mandava o texto com keepalive quando a tela
  // saía, e com a rede de volta gravava o que o aluno disse não querer.
  it('"Sair sem salvar" sai sem gravar o texto pendente, mesmo com a rede de volta', async () => {
    const offline = Object.assign(new Error('Sem conexão com o servidor do IClass. Confira a rede e tente de novo.'), { status: 0, network: true })
    apiPost.mockImplementation(async (url) => {
      if (url === '/api/student/notes/get') return { note: '' }
      throw offline
    })
    const { container } = renderComRotas()
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    fireEvent.change(field, { target: { value: 'Não quero guardar isto' } })
    fireEvent.click(screen.getByRole('link', { name: 'Ir para a Início' }))
    const dialog = await screen.findByRole('dialog', { name: 'Você tem anotações não salvas' })
    await within(dialog).findByRole('alert')
    const tentativas = saveCalls().length
    // A rede voltou enquanto o diálogo estava aberto.
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sair sem salvar' }))
    expect(await screen.findByText('Página inicial')).toBeInTheDocument()
    await act(async () => {})
    expect(saveCalls()).toHaveLength(tentativas)
    expect(saveCalls().some(([, , options]) => options && options.keepalive)).toBe(false)
  })

  // Revisão 2 do AG4: dois cliques no "Sair" com a gravação no ar encerravam a sessão duas vezes.
  it('dois cliques no "Sair" com a gravação no ar gravam uma vez e saem uma vez só', async () => {
    let finish
    apiPost.mockImplementation((url) => {
      if (url === '/api/student/notes/get') return Promise.resolve({ note: '' })
      return new Promise((resolve) => { finish = () => resolve({ success: true }) })
    })
    const { container } = renderComRotas()
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    fireEvent.change(field, { target: { value: 'Dois cliques em Sair' } })
    const logout = vi.fn()
    let first
    let second
    act(() => { first = afterUnsavedChangesCheck(logout) })
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    act(() => { second = afterUnsavedChangesCheck(logout) })
    expect(second).toBe(first)
    await act(async () => { finish() })
    await expect(first).resolves.toBe(true)
    await expect(second).resolves.toBe(true)
    expect(logout).toHaveBeenCalledTimes(1)
    expect(saveCalls()).toHaveLength(1)
  })

  // Revisão do AG4: "Sair" logo depois de digitar encerrava a sessão antes de gravar e o
  // texto se perdia sem aviso. O portal (StudentShell) chama afterUnsavedChangesCheck antes
  // do logout: a nota vai para o servidor com a sessão ainda aberta, e só então sai.
  it('"Sair" logo depois de digitar grava a nota geral antes de encerrar a sessão', async () => {
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    const { container } = renderComRotas()
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    fireEvent.change(field, { target: { value: 'Digitei e cliquei em Sair' } })
    const logout = vi.fn(() => { expect(saveCalls()).toHaveLength(1) })
    let result
    act(() => { result = afterUnsavedChangesCheck(logout) })
    expect(logout).not.toHaveBeenCalled()
    await expect(result).resolves.toBe(true)
    expect(logout).toHaveBeenCalledTimes(1)
    expect(saveCalls()[0][1]).toEqual({ email: 'ana@escola.local', moduleKey: 'geral', note: 'Digitei e cliquei em Sair' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // Revisão do AG4 (contrato C-G3-3): sem o caderno das unidades (que traz o fuso), o
  // "Salvo às" usa o fuso da escola de /api/settings/public, não o do aparelho.
  it('sem o caderno das unidades, "Salvo às" continua no fuso da escola', async () => {
    resetSchoolTimeZoneCache()
    apiGet.mockImplementation(async (url) => {
      if (url === '/api/settings/public') return { timezone: 'America/Sao_Paulo' }
      throw Object.assign(new Error('Sem conexão com o servidor do IClass'), { status: 0, network: true })
    })
    apiPost.mockImplementation(async (url) => (url === '/api/student/notes/get' ? { note: '' } : { success: true }))
    const { container } = render(<CadernoPage />)
    const field = container.querySelector('#nb')
    await waitFor(() => expect(field).not.toBeDisabled())
    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/api/settings/public', { auth: false }))
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T17:32:00Z'))
    try {
      fireEvent.change(field, { target: { value: 'sem o caderno das unidades' } })
      act(() => { vi.advanceTimersByTime(1500) })
      await act(async () => {})
      expect(screen.getByText('Salvo às 14:32.')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})
