import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FileDrop, MAX_FOLDER_FILES, checkFiles, formatFileSize, matchesAccept } from './FileDrop'

const MB = 1024 * 1024

function fileOf(name, { size = 10, type = '' } = {}) {
  const file = new File(['x'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

// O anunciador escreve o texto ANNOUNCE_DELAY_MS depois (announce.js): espera a região
// mostrar o texto, sem pausa fixa.
async function expectAnnounced(text, politeness = 'polite') {
  await waitFor(() => expect(document.querySelector(`[data-anunciador="${politeness}"]`)?.textContent).toBe(text))
}

// Entradas de pasta como as do navegador (webkitGetAsEntry), com leitura em lotes.
function fileEntry(path, file) {
  return { isFile: true, isDirectory: false, name: path.split('/').pop(), fullPath: `/${path}`, file: (ok) => ok(file) }
}
function dirEntry(path, children) {
  return {
    isFile: false,
    isDirectory: true,
    name: path.split('/').pop(),
    fullPath: `/${path}`,
    createReader() {
      // Dois lotes e depois vazio, como o Chrome (no máximo 100 por vez).
      const batches = [children.slice(0, 1), children.slice(1), []]
      return { readEntries: (ok) => ok(batches.shift() || []) }
    },
  }
}
function transferOf(entries, files = []) {
  return {
    types: ['Files'],
    files,
    items: entries.map((entry) => ({ kind: 'file', webkitGetAsEntry: () => entry })),
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('[UC-FORM-002] FileDrop (contrato C5): regras de tipo e tamanho', () => {
  it('accept com extensão, tipo/* e tipo exato, sem diferenciar maiúsculas', () => {
    expect(matchesAccept(fileOf('Apostila.PDF'), '.pdf')).toBe(true)
    expect(matchesAccept(fileOf('foto.png', { type: 'image/png' }), 'image/*')).toBe(true)
    expect(matchesAccept(fileOf('pacote', { type: 'application/zip' }), '.zip, application/zip')).toBe(true)
    // Accept só com o tipo: o .zip do Windows (outro tipo) ou sem tipo vale pela extensão.
    expect(matchesAccept(fileOf('pacote.zip', { type: 'application/x-zip-compressed' }), 'application/zip')).toBe(true)
    expect(matchesAccept(fileOf('pacote.ZIP'), 'application/zip')).toBe(true)
    expect(matchesAccept(fileOf('apostila.md'), 'text/markdown')).toBe(true)
    expect(matchesAccept(fileOf('apostila.pdf', { type: 'application/pdf' }), 'application/zip')).toBe(false)
    expect(matchesAccept(fileOf('pacote.zip.exe'), 'application/zip')).toBe(false)
    expect(matchesAccept(fileOf('virus.exe'), '.pdf,image/*')).toBe(false)
    expect(matchesAccept(fileOf('sem-tipo'), 'image/*')).toBe(false)
    expect(matchesAccept(fileOf('qualquer.xyz'), '')).toBe(true)
  })

  it('tamanho em português, com vírgula e base 1024', () => {
    expect(formatFileSize(0)).toBe('0 bytes')
    expect(formatFileSize(1)).toBe('1 byte')
    expect(formatFileSize(850)).toBe('850 bytes')
    expect(formatFileSize(1536)).toBe('1,5 KB')
    expect(formatFileSize(10 * 1024)).toBe('10 KB')
    expect(formatFileSize(20 * MB)).toBe('20 MB')
    expect(formatFileSize(1.25 * 1024 * MB)).toBe('1,3 GB')
  })

  it('checkFiles: arquivo grande ou de tipo errado dá mensagem em português; um só por vez sem multiple', () => {
    const big = checkFiles([fileOf('aula.pdf', { size: 25 * MB })], { accept: '.pdf', maxBytes: 20 * MB })
    expect(big.aceitos).toEqual([])
    expect(big.erro).toBe('“aula.pdf” tem 25 MB; o limite é 20 MB.')
    // Perto do limite, os números não saem iguais.
    expect(checkFiles([fileOf('a.pdf', { size: 20 * MB + 20000 })], { maxBytes: 20 * MB }).erro).toBe('“a.pdf” tem 20,02 MB; o limite é 20 MB.')
    expect(checkFiles([fileOf('programa.exe')], { accept: '.pdf,image/*' }).erro).toBe('“programa.exe” não é de um tipo aceito (aceitos: .pdf, imagens).')
    expect(checkFiles([fileOf('a.pdf'), fileOf('b.pdf')], { accept: '.pdf' }).erro).toBe('Escolha só um arquivo.')
    expect(checkFiles([], {}).erro).toBe('Nenhum arquivo foi escolhido.')
    expect(checkFiles([], { directory: true }).erro).toBe('A pasta está vazia.')
  })

  it('checkFiles com multiple: recusados ficam de fora; todos recusados ou soma grande demais é erro', () => {
    const mixed = checkFiles([fileOf('a.pdf'), fileOf('b.exe'), fileOf('c.pdf', { size: 3 * MB })], { multiple: true, accept: '.pdf', maxBytes: MB })
    expect(mixed.aceitos.map((file) => file.name)).toEqual(['a.pdf'])
    expect(mixed.recusados.map((entry) => entry.nome)).toEqual(['b.exe', 'c.pdf'])
    expect(mixed.erro).toBe('')
    expect(checkFiles([fileOf('b.exe'), fileOf('c.exe')], { multiple: true, accept: '.pdf' }).erro).toMatch(/^Nenhum arquivo pôde ser usado\. “b\.exe” não é de um tipo aceito/)
    expect(checkFiles([fileOf('a.pdf', { size: 2 * MB }), fileOf('b.pdf', { size: 2 * MB })], { multiple: true, maxTotalBytes: 3 * MB }).erro).toBe('A seleção tem 4 MB; o limite é 3 MB.')
    const tooMany = Array.from({ length: MAX_FOLDER_FILES + 1 }, (_, i) => fileOf(`p/${i}.md`))
    expect(checkFiles(tooMany, { directory: true }).erro).toBe('A pasta tem arquivos demais (mais de 10.000 arquivos).')
  })
})

describe('[UC-FORM-002] FileDrop (contrato C5): botão, arrastar e soltar, leitor de tela', () => {
  it('botão de verdade abre o seletor pelo teclado; o input fica escondido e fora do Tab', async () => {
    const user = userEvent.setup()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    render(<FileDrop label="Arquivo do material" description="PDF até 20 MB." accept=".pdf" maxBytes={20 * MB} onFiles={() => {}} />)
    const group = screen.getByRole('group', { name: 'Arquivo do material' })
    expect(group).toHaveAccessibleDescription('PDF até 20 MB.')
    const button = screen.getByRole('button', { name: 'Escolher arquivo' })
    const input = document.querySelector('input[type="file"]')
    expect(input).toHaveClass('sr-only')
    expect(input).toHaveAttribute('tabindex', '-1')
    expect(input).toHaveAttribute('accept', '.pdf')
    expect(input).not.toHaveAttribute('multiple')
    await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(click).toHaveBeenCalledTimes(1)
    await user.keyboard(' ')
    expect(click).toHaveBeenCalledTimes(2)
  })

  it('arquivo escolhido: onFiles, nome e tamanho na tela, anúncio, e Remover devolve o foco ao botão', async () => {
    const user = userEvent.setup()
    const onFiles = vi.fn()
    render(<FileDrop label="Arquivo" accept=".pdf" onFiles={onFiles} />)
    const file = fileOf('apostila.pdf', { size: 1536 })
    await user.upload(document.querySelector('input[type="file"]'), file)
    expect(onFiles).toHaveBeenLastCalledWith([file], { recusados: [] })
    expect(screen.getByText('apostila.pdf')).toBeInTheDocument()
    expect(screen.getByText('1,5 KB')).toBeInTheDocument()
    await expectAnnounced('Arquivo escolhido: apostila.pdf, 1,5 KB.')
    // O input é limpo: escolher o mesmo arquivo de novo também conta.
    expect(document.querySelector('input[type="file"]').value).toBe('')

    await user.click(screen.getByRole('button', { name: 'Remover apostila.pdf' }))
    expect(onFiles).toHaveBeenLastCalledWith([], { recusados: [], removido: file })
    expect(screen.queryByText('apostila.pdf')).toBeNull()
    expect(screen.getByRole('button', { name: 'Escolher arquivo' })).toHaveFocus()
  })

  it('arquivo grande ou de tipo errado: mensagem em português ligada ao botão, anúncio assertivo, sem onFiles', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const onFiles = vi.fn()
    render(<FileDrop label="Backup" accept=".zip,.json" maxBytes={MB} onFiles={onFiles} />)
    await user.upload(document.querySelector('input[type="file"]'), fileOf('foto.png', { type: 'image/png' }))
    expect(onFiles).not.toHaveBeenCalled()
    const message = '“foto.png” não é de um tipo aceito (aceitos: .zip, .json).'
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Escolher arquivo' })).toHaveAccessibleDescription(`Backup ${message}`)
    await expectAnnounced(message, 'assertive')

    await user.upload(document.querySelector('input[type="file"]'), fileOf('backup.zip', { size: 2 * MB }))
    expect(onFiles).not.toHaveBeenCalled()
    expect(screen.getByText('“backup.zip” tem 2 MB; o limite é 1 MB.')).toBeInTheDocument()

    // Escolha certa limpa o erro.
    await user.upload(document.querySelector('input[type="file"]'), fileOf('backup.zip', { size: 100 }))
    expect(onFiles).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/limite é 1 MB/)).toBeNull()
  })

  it('soltar um arquivo na área funciona como escolher; soltar dois sem multiple, ou uma pasta, é erro', async () => {
    const onFiles = vi.fn()
    render(<FileDrop label="Arquivo" onFiles={onFiles} />)
    const zone = screen.getByRole('group', { name: 'Arquivo' })
    fireEvent.dragOver(zone, { dataTransfer: { types: ['Files'], dropEffect: 'none' } })
    expect(zone).toHaveAttribute('data-arrastando', 'true')
    const file = fileOf('mapa.png', { type: 'image/png' })
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file], items: [] } })
    expect(zone).not.toHaveAttribute('data-arrastando')
    expect(onFiles).toHaveBeenLastCalledWith([file], { recusados: [] })

    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [fileOf('a.png'), fileOf('b.png')], items: [] } })
    expect(screen.getByText('Escolha só um arquivo.')).toBeInTheDocument()
    fireEvent.drop(zone, { dataTransfer: transferOf([dirEntry('Aulas', [])], [fileOf('Aulas')]) })
    expect(screen.getByText('“Aulas” é uma pasta. Solte o arquivo, não a pasta.')).toBeInTheDocument()
    expect(onFiles).toHaveBeenCalledTimes(1)
  })

  it('directory: soltar a pasta lê as subpastas e dá relativePath a cada arquivo; a tela mostra o resumo', async () => {
    const onFiles = vi.fn()
    render(<FileDrop label="Pasta da unidade" directory onFiles={onFiles} />)
    expect(screen.getByRole('button', { name: 'Escolher pasta' })).toBeInTheDocument()
    const input = document.querySelector('input[type="file"]')
    expect(input).toHaveAttribute('webkitdirectory')
    expect(input).toHaveAttribute('multiple')
    const ficha = fileOf('FICHA_UC_RCOMP.md', { size: 2048 })
    const apostila = fileOf('apostila.md', { size: 1024 })
    const imagem = fileOf('rede.png', { size: 1024 })
    const pasta = dirEntry('UC-RCOMP', [
      fileEntry('UC-RCOMP/FICHA_UC_RCOMP.md', ficha),
      dirEntry('UC-RCOMP/SA1', [fileEntry('UC-RCOMP/SA1/apostila.md', apostila), dirEntry('UC-RCOMP/SA1/img', [fileEntry('UC-RCOMP/SA1/img/rede.png', imagem)])]),
    ])
    fireEvent.drop(screen.getByRole('group', { name: 'Pasta da unidade' }), { dataTransfer: transferOf([pasta], [fileOf('UC-RCOMP')]) })
    await waitFor(() => expect(onFiles).toHaveBeenCalledTimes(1))
    const [files] = onFiles.mock.calls[0]
    expect(files.map((file) => file.relativePath)).toEqual(['UC-RCOMP/FICHA_UC_RCOMP.md', 'UC-RCOMP/SA1/apostila.md', 'UC-RCOMP/SA1/img/rede.png'])
    expect(screen.getByText('Pasta “UC-RCOMP”: 3 arquivos, 4 KB')).toBeInTheDocument()
    await expectAnnounced('Pasta “UC-RCOMP” escolhida: 3 arquivos.')

    await userEvent.setup().click(screen.getByRole('button', { name: /Remover a pasta/ }))
    expect(onFiles).toHaveBeenLastCalledWith([], { recusados: [], removido: null })
  })

  it('directory pelo botão: o caminho vem do webkitRelativePath; soltar arquivo solto ou duas pastas é erro', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const onFiles = vi.fn()
    render(<FileDrop label="Pasta" directory accept=".md" onFiles={onFiles} />)
    const md = fileOf('apostila.md')
    Object.defineProperty(md, 'webkitRelativePath', { value: 'UC/SA1/apostila.md' })
    const exe = fileOf('setup.exe')
    Object.defineProperty(exe, 'webkitRelativePath', { value: 'UC/setup.exe' })
    await user.upload(document.querySelector('input[type="file"]'), [md, exe])
    expect(onFiles).toHaveBeenCalledTimes(1)
    const [files, extra] = onFiles.mock.calls[0]
    expect(files).toEqual([md])
    expect(files[0].relativePath).toBe('UC/SA1/apostila.md')
    expect(extra.recusados.map((entry) => entry.nome)).toEqual(['UC/setup.exe'])
    expect(screen.getByText('1 arquivo ficou de fora. “UC/setup.exe” não é de um tipo aceito (aceitos: .md).')).toBeInTheDocument()

    const zone = screen.getByRole('group', { name: 'Pasta' })
    fireEvent.drop(zone, { dataTransfer: transferOf([fileEntry('solto.md', fileOf('solto.md'))], [fileOf('solto.md')]) })
    expect(screen.getByText('Solte uma pasta (ou use o botão “Escolher pasta”).')).toBeInTheDocument()
    fireEvent.drop(zone, { dataTransfer: transferOf([dirEntry('A', []), dirEntry('B', [])]) })
    expect(screen.getByText('Solte só uma pasta.')).toBeInTheDocument()
    expect(onFiles).toHaveBeenCalledTimes(1)
  })

  it('multiple: lista com um Remover por arquivo; value deixa a seleção com quem usa', async () => {
    const user = userEvent.setup()
    function Controlled() {
      const [files, setFiles] = useState([])
      return (
        <>
          <FileDrop label="Anexos" multiple value={files} onFiles={setFiles} />
          <button type="button" onClick={() => setFiles([])}>Enviar</button>
        </>
      )
    }
    render(<Controlled />)
    expect(screen.getByRole('button', { name: 'Escolher arquivos' })).toBeInTheDocument()
    await user.upload(document.querySelector('input[type="file"]'), [fileOf('a.pdf'), fileOf('b.pdf')])
    expect(screen.getByRole('list', { name: 'Arquivos escolhidos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remover a.pdf' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remover a.pdf' }))
    expect(screen.queryByText('a.pdf')).toBeNull()
    expect(screen.getByText('b.pdf')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Enviar' }))
    expect(screen.queryByText('b.pdf')).toBeNull()
  })

  it('desligado: o botão não abre e soltar não faz nada; erro de fora aparece no mesmo lugar', () => {
    const onFiles = vi.fn()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    render(<FileDrop label="Arquivo" disabled error="O servidor recusou o arquivo." onFiles={onFiles} />)
    const button = screen.getByRole('button', { name: 'Escolher arquivo' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(click).not.toHaveBeenCalled()
    fireEvent.drop(screen.getByRole('group', { name: 'Arquivo' }), { dataTransfer: { types: ['Files'], files: [fileOf('a.pdf')], items: [] } })
    expect(onFiles).not.toHaveBeenCalled()
    expect(button).toHaveAccessibleDescription('Arquivo O servidor recusou o arquivo.')
  })
})
