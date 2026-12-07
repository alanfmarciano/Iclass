import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  announce: vi.fn(),
}))
vi.mock('../../../lib/api', () => ({ api: { get: mocks.get, put: mocks.put, delete: mocks.del } }))
vi.mock('../../../lib/announce', async (importOriginal) => ({ ...(await importOriginal()), announce: mocks.announce }))
vi.mock('../../../context/ToastProvider', () => ({ useToast: () => mocks.toast }))

import {
  LegendaVideoDialog, captionScopeText, captionStatusText, decodeCaptionBytes, isCaptionableVideo, readCaptionFile,
} from './LegendaVideoDialog'

// Fase 4, A11 (CRIT-09, G2-S12 do desenho): o professor envia a legenda (.vtt ou .srt) e
// escreve a transcrição do vídeo da Biblioteca. O servidor converte e limpa a legenda
// (library-captions.test.js); aqui fica a tela: a leitura do arquivo no navegador, o envio,
// o erro no seletor, a remoção com confirmação e a transcrição.

const SRT = '1\n00:00:01,000 --> 00:00:03,000\nOlá, turma.\n'
const VIDEO = { id: 'lib_v', courseId: 'DES', kind: 'file', type: 'video', name: 'Aula de redes', filename: 'aula.mp4', url: '/uploads/aula.mp4' }

function captionFile(text = SRT, name = 'aula.srt') {
  return new File([text], name, { type: '' })
}

function chooseFile(file) {
  fireEvent.change(screen.getByTestId('lib-legenda-arquivo-input'), { target: { files: [file] } })
}

function renderDialog(entry = VIDEO, extra = {}) {
  const props = { open: true, entry, onClose: vi.fn(), onChanged: vi.fn(), ...extra }
  const view = render(<LegendaVideoDialog {...props} />)
  return { ...view, props }
}

beforeEach(() => {
  mocks.get.mockReset()
  mocks.put.mockReset()
  mocks.del.mockReset()
  mocks.announce.mockReset()
  Object.values(mocks.toast).forEach((fn) => fn.mockReset())
})
afterEach(cleanup)

describe('[UC-MATERIAL-207] legenda do vídeo: o arquivo lido no navegador', () => {
  it('UTF-8, Windows-1252 (legenda feita no Windows) e UTF-16 com marca viram o mesmo texto', async () => {
    const utf8 = new TextEncoder().encode('Ação e informação')
    expect(decodeCaptionBytes(utf8)).toBe('Ação e informação')
    // "Ação" em Windows-1252: o ç e o ã são um byte cada (lido como UTF-8, viraria "A��o").
    expect(decodeCaptionBytes(new Uint8Array([0x41, 0xe7, 0xe3, 0x6f]))).toBe('Ação')
    const utf16 = new Uint8Array([0xff, 0xfe, 0x4f, 0x00, 0x6c, 0x00, 0xe1, 0x00])
    expect(decodeCaptionBytes(utf16)).toBe('Olá')
    expect(decodeCaptionBytes(undefined)).toBe('')
    expect(await readCaptionFile(new File([new Uint8Array([0x41, 0xe7, 0xe3, 0x6f])], 'a.srt'))).toBe('Ação')
  })

  it('só o vídeo enviado ao IClass tem legenda; o texto da situação e de onde vale', () => {
    expect(isCaptionableVideo(VIDEO)).toBe(true)
    expect(isCaptionableVideo({ ...VIDEO, kind: 'link', url: 'https://youtu.be/x' })).toBe(false)
    expect(isCaptionableVideo({ ...VIDEO, type: 'pdf' })).toBe(false)
    expect(captionStatusText(VIDEO)).toBe('Este vídeo ainda não tem legenda.')
    const enviadaEm = new Date(2026, 11, 7, 10, 30).getTime()
    expect(captionStatusText({ ...VIDEO, temLegenda: true, legenda: { nomeArquivo: 'aula.srt', trechos: 1, enviadaEm } }))
      .toBe('Legenda: aula.srt, 1 fala, enviada em 07/12/2026.')
    expect(captionStatusText({ ...VIDEO, temLegenda: true, legenda: { nomeArquivo: 'aula.vtt', trechos: 12 } }))
      .toBe('Legenda: aula.vtt, 12 falas.')
    // Dado antigo sem o resumo: não quebra.
    expect(captionStatusText({ ...VIDEO, temLegenda: true })).toBe('Legenda: arquivo enviado.')
    expect(captionScopeText(VIDEO)).toBe('Vale para este vídeo em todas as turmas do curso.')
    expect(captionScopeText({ ...VIDEO, studentClass: '1DES', sourceLibraryId: 'lib_c' })).toMatch(/só para a turma 1DES, que tem a própria cópia/)
    expect(captionScopeText({ ...VIDEO, studentClass: '1DES' })).toMatch(/turma 1DES, a única que tem este vídeo/)
  })
})

describe('[UC-MATERIAL-207] legenda do vídeo: enviar, erro no seletor e remover', () => {
  it('envia o .srt como texto ao PUT da legenda e avisa no toast; as falas ignoradas entram no aviso', async () => {
    mocks.put.mockResolvedValueOnce({ success: true, ignoradas: 0 }).mockResolvedValueOnce({ success: true, ignoradas: 2 })
    const { props } = renderDialog()
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    expect(dialog).toHaveTextContent('Aula de redes')
    expect(dialog).toHaveTextContent('Este vídeo ainda não tem legenda.')
    expect(within(dialog).queryByRole('button', { name: 'Remover legenda' })).not.toBeInTheDocument()

    chooseFile(captionFile())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar legenda' }))
    // O arquivo é lido no navegador (FileReader) antes do envio.
    await waitFor(() => expect(mocks.toast.success).toHaveBeenLastCalledWith('Legenda enviada.'))
    expect(mocks.put).toHaveBeenCalledWith('/api/admin/library/lib_v/legenda', { nomeArquivo: 'aula.srt', conteudo: SRT })
    expect(props.onChanged).toHaveBeenCalledTimes(1)
    // A seleção sai depois de enviar.
    expect(within(dialog).queryByText('aula.srt')).not.toBeInTheDocument()

    chooseFile(captionFile(SRT, 'outra.srt'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar legenda' }))
    await waitFor(() => expect(mocks.toast.success).toHaveBeenLastCalledWith('Legenda enviada. 2 falas com tempo inválido ficaram de fora.'))
    expect(mocks.put).toHaveBeenLastCalledWith('/api/admin/library/lib_v/legenda', { nomeArquivo: 'outra.srt', conteudo: SRT })
  })

  it('sem arquivo: o erro fica no seletor, é anunciado e o foco vai para "Escolher arquivo"', async () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar legenda' })) })
    expect(mocks.put).not.toHaveBeenCalled()
    const message = 'Escolha o arquivo da legenda (.vtt ou .srt).'
    expect(within(dialog).getByText(message)).toBeInTheDocument()
    expect(mocks.announce).toHaveBeenCalledWith(message, { politeness: 'assertive' })
    const choose = within(dialog).getByRole('button', { name: 'Escolher arquivo' })
    await waitFor(() => expect(choose).toHaveFocus())
    expect(choose.getAttribute('aria-describedby')).toContain('lib-legenda-arquivo-erro')
  })

  it('o tipo errado é barrado no seletor; a recusa do servidor (413) aparece no mesmo lugar', async () => {
    const error = new Error('A legenda passa de 512 KB. Divida o arquivo ou tire as falas repetidas.')
    error.status = 413
    mocks.put.mockRejectedValueOnce(error)
    const { props } = renderDialog()
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    chooseFile(captionFile('x', 'aula.mp4'))
    expect(within(dialog).getByText(/“aula\.mp4” não é de um tipo aceito/)).toBeInTheDocument()

    chooseFile(captionFile())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar legenda' }))
    expect(await within(dialog).findByText(error.message)).toBeInTheDocument()
    expect(mocks.announce).toHaveBeenCalledWith(error.message, { politeness: 'assertive' })
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(props.onChanged).not.toHaveBeenCalled()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Escolher arquivo' })).toHaveFocus())
  })

  it('"Remover legenda" pergunta antes; Cancelar não remove; Remover chama o DELETE e o vídeo continua', async () => {
    mocks.del.mockResolvedValue({ success: true })
    const entry = { ...VIDEO, temLegenda: true, legenda: { nomeArquivo: 'aula.srt', trechos: 3 } }
    const { props } = renderDialog(entry)
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    expect(dialog).toHaveTextContent('Legenda: aula.srt, 3 falas.')
    expect(within(dialog).getByRole('button', { name: 'Enviar a nova legenda' })).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remover legenda' }))
    let confirm = screen.getByRole('dialog', { name: 'Remover a legenda de “Aula de redes”?' })
    expect(confirm).toHaveTextContent('O vídeo continua na biblioteca')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }))
    expect(mocks.del).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Remover legenda' }))
    confirm = screen.getByRole('dialog', { name: 'Remover a legenda de “Aula de redes”?' })
    await act(async () => { fireEvent.click(within(confirm).getByRole('button', { name: 'Remover legenda' })) })
    expect(mocks.del).toHaveBeenCalledWith('/api/admin/library/lib_v/legenda')
    expect(mocks.toast.success).toHaveBeenCalledWith('Legenda removida. O vídeo continua na biblioteca.')
    expect(props.onChanged).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: /Remover a legenda/ })).not.toBeInTheDocument()
  })

  it('vídeo do YouTube ou do Vimeo: sem envio de legenda, só a transcrição', () => {
    renderDialog({ ...VIDEO, kind: 'link', url: 'https://youtu.be/abc', filename: undefined })
    const dialog = screen.getByRole('dialog', { name: 'Legenda e transcrição' })
    expect(dialog).toHaveTextContent('Vídeo de outro site (YouTube, Vimeo): a legenda é a do próprio site.')
    expect(screen.queryByTestId('lib-legenda-arquivo-input')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Enviar legenda' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('textbox', { name: 'Transcrição do vídeo' })).toBeInTheDocument()
  })
})

describe('[UC-MATERIAL-207] transcrição do vídeo', () => {
  it('busca a transcrição gravada, salva só quando muda e apagar o texto tira a transcrição', async () => {
    mocks.get.mockResolvedValue({ success: true, transcricao: 'Olá, turma.' })
    mocks.put.mockResolvedValue({ success: true })
    const { props } = renderDialog({ ...VIDEO, temTranscricao: true })
    expect(screen.getByRole('status')).toHaveTextContent('Carregando a transcrição…')
    const field = await screen.findByRole('textbox', { name: 'Transcrição do vídeo' })
    expect(mocks.get).toHaveBeenCalledWith('/api/admin/library/lib_v/transcricao')
    expect(field).toHaveValue('Olá, turma.')
    expect(field.getAttribute('aria-describedby')).toBe('lib-transcricao-dica')
    expect(field).toHaveAttribute('maxLength', '100000')
    const save = screen.getByRole('button', { name: 'Salvar transcrição' })
    expect(save).toBeDisabled()

    fireEvent.change(field, { target: { value: 'Olá, turma. Hoje: cabos.' } })
    expect(save).toBeEnabled()
    await act(async () => { fireEvent.click(save) })
    expect(mocks.put).toHaveBeenLastCalledWith('/api/admin/library/lib_v/transcricao', { transcricao: 'Olá, turma. Hoje: cabos.' })
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Transcrição salva.')
    expect(save).toBeDisabled()

    fireEvent.change(field, { target: { value: '   ' } })
    await act(async () => { fireEvent.click(save) })
    expect(mocks.put).toHaveBeenLastCalledWith('/api/admin/library/lib_v/transcricao', { transcricao: '   ' })
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Transcrição apagada.')
    expect(field).toHaveValue('')
    expect(props.onChanged).toHaveBeenCalledTimes(2)
  })

  it('vídeo sem transcrição não busca nada; o erro do servidor fica no campo, com o foco nele', async () => {
    const error = new Error('A transcrição passa de 100000 caracteres.')
    error.status = 400
    mocks.put.mockRejectedValueOnce(error)
    renderDialog()
    expect(mocks.get).not.toHaveBeenCalled()
    const field = screen.getByRole('textbox', { name: 'Transcrição do vídeo' })
    fireEvent.change(field, { target: { value: 'Texto' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Salvar transcrição' })) })
    expect(screen.getByRole('alert')).toHaveTextContent(error.message)
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.getAttribute('aria-describedby')).toBe('lib-transcricao-dica lib-transcricao-error')
    expect(field).toHaveFocus()
    expect(mocks.toast.success).not.toHaveBeenCalled()
    // Escrever de novo tira o erro.
    fireEvent.change(field, { target: { value: 'Texto novo' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a transcrição que não carrega deixa o campo travado, com o erro (não apaga a gravada por engano)', async () => {
    mocks.get.mockRejectedValue(new Error('Sem conexão com o servidor.'))
    renderDialog({ ...VIDEO, temTranscricao: true })
    const field = await screen.findByRole('textbox', { name: 'Transcrição do vídeo' })
    expect(field).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Sem conexão com o servidor.')
    expect(screen.getByRole('button', { name: 'Salvar transcrição' })).toBeDisabled()
  })

  it('fechado ou sem item, não mostra nada', () => {
    const { container } = render(<LegendaVideoDialog open={false} entry={VIDEO} onClose={() => {}} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
