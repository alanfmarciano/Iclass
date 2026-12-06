import { useEffect, useId, useRef, useState } from 'react'
import { FileUp, FolderUp, X } from 'lucide-react'
import { cn } from '../../lib/cn'
import { announce } from '../../lib/announce'
import { plural } from '../../lib/plural'

// Seletor de arquivo do painel (fase 4, AG14; contrato C5 do G4: UXI-14). É o único jeito de
// escolher arquivo no admin: a Biblioteca, o Backup, a Identidade e a importação de
// material passam a usá-lo nas trilhas (o input type=file cru mostrava o texto do sistema
// operacional, sem estilo, e não aceitava arrastar).
//
//   <FileDrop label="Arquivo do material" description="PDF ou imagem, até 20 MB."
//     accept=".pdf,image/*" maxBytes={20 * 1024 * 1024}
//     onFiles={(files) => setArquivo(files[0] || null)} />
//   <FileDrop label="Pasta da unidade" directory onFiles={(files) => ler(files)} />
//
// - um botão de verdade ("Escolher arquivo", "Escolher arquivos" ou "Escolher pasta") abre o
//   seletor, pelo mouse ou pelo teclado (Enter e Espaço); o <input type=file> fica escondido
//   com sr-only (não display:none) e fora da ordem do Tab;
// - também dá para arrastar e soltar na área; com `directory`, solta-se uma pasta (lida
//   com as subpastas) ou escolhe-se a pasta pelo botão;
// - accept (como o do input: '.pdf,image/*,application/zip') e maxBytes (por arquivo;
//   maxTotalBytes para a soma) são conferidos aqui, com a mensagem em português; o
//   servidor continua conferindo;
// - sem `multiple` (e sem `directory`), vale um arquivo só: soltar dois é erro;
// - onFiles(arquivos, { recusados }) recebe a seleção nova (lista de File; com `directory`,
//   cada File tem relativePath, 'Pasta/sub/arquivo.md', que o leitor de pasta da
//   importação usa); com `multiple` ou `directory`, os arquivos recusados (tipo ou tamanho)
//   ficam fora da lista e aparecem na mensagem; num arquivo só, o recusado não chama
//   onFiles;
// - a seleção aparece embaixo, com o nome e o tamanho, e um botão para remover (que chama
//   onFiles com o que sobrou). `value` (lista de File) deixa a seleção nas mãos de quem usa
//   (para limpar depois de enviar, por exemplo);
// - o que acontece é anunciado ao leitor de tela pelo anunciador único (announce.js): a
//   escolha de forma educada e o erro de forma assertiva; o erro também fica escrito
//   embaixo da área, ligado ao botão por aria-describedby. `error` mostra um erro de fora
//   (o do servidor, por exemplo) no mesmo lugar.

export const MAX_FOLDER_FILES = 10000
const LIST_LIMIT = 5

function fold(text) {
  return String(text || '').toLowerCase()
}

// '850 bytes', '12 KB', '1,5 MB', '2,1 GB' (base 1024, como o Windows mostra).
export function formatFileSize(bytes, digits) {
  const value = Math.max(0, Number(bytes) || 0)
  if (value < 1024) return plural(Math.round(value), 'byte', 'bytes')
  const units = ['KB', 'MB', 'GB', 'TB']
  let amount = value / 1024
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  const places = digits === undefined ? (amount < 10 ? 1 : 0) : digits
  const fixed = amount.toFixed(places)
  const text = (fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed).replace('.', ',')
  return `${text} ${units[unit]}`
}

// Tamanho do arquivo e o limite, com casas a mais quando os dois sairiam iguais.
function sizesApart(size, limit) {
  for (const digits of [undefined, 1, 2, 3]) {
    const a = formatFileSize(size, digits)
    const b = formatFileSize(limit, digits)
    if (a !== b) return [a, b]
  }
  return [plural(size, 'byte', 'bytes'), plural(limit, 'byte', 'bytes')]
}

// Itens do accept: '.pdf', 'image/*', 'application/zip'.
export function acceptTokens(accept) {
  return String(accept || '').split(',').map((token) => fold(token).trim()).filter(Boolean)
}

// Extensões dos tipos mais comuns: o tipo que o navegador dá ao arquivo varia (o .zip vem
// como 'application/x-zip-compressed' no Windows, o .md costuma vir sem tipo), então um
// accept só com o tipo ('application/zip') também aceita a extensão conhecida dele.
const MIME_EXTENSIONS = {
  'application/zip': ['.zip'],
  'application/x-zip-compressed': ['.zip'],
  'application/x-zip': ['.zip'],
  'application/json': ['.json'],
  'application/pdf': ['.pdf'],
  'text/markdown': ['.md', '.markdown'],
  'text/x-markdown': ['.md', '.markdown'],
  'text/html': ['.html', '.htm'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
}

// O arquivo combina com o accept? Sem accept, tudo vale.
export function matchesAccept(file, accept) {
  const tokens = acceptTokens(accept)
  if (!tokens.length) return true
  const name = fold(file?.name)
  const type = fold(file?.type)
  return tokens.some((token) => {
    if (token.startsWith('.')) return name.endsWith(token)
    if (token.endsWith('/*')) return !!type && type.startsWith(token.slice(0, -1))
    if (type && type === token) return true
    return (MIME_EXTENSIONS[token] || []).some((extension) => name.endsWith(extension))
  })
}

// Texto curto dos tipos aceitos, para a mensagem: '.pdf, imagens'.
function acceptText(accept) {
  const names = { 'image/*': 'imagens', 'video/*': 'vídeos', 'audio/*': 'áudios', 'text/*': 'textos' }
  return acceptTokens(accept).map((token) => names[token] || token).join(', ')
}

function pathOf(file) {
  return file?.relativePath || file?.webkitRelativePath || file?.name || ''
}

// Confere a seleção. Devolve { aceitos, recusados: [{ file, nome, motivo }], erro }; com
// erro, nada é aceito.
export function checkFiles(files, { accept, maxBytes, maxTotalBytes, multiple = false, directory = false } = {}) {
  const list = Array.from(files || []).filter(Boolean)
  const many = multiple || directory
  if (!list.length) return { aceitos: [], recusados: [], erro: directory ? 'A pasta está vazia.' : 'Nenhum arquivo foi escolhido.' }
  if (!many && list.length > 1) return { aceitos: [], recusados: [], erro: 'Escolha só um arquivo.' }
  if (directory && list.length > MAX_FOLDER_FILES) {
    return { aceitos: [], recusados: [], erro: `A pasta tem arquivos demais (mais de ${plural(MAX_FOLDER_FILES, 'arquivo', 'arquivos')}).` }
  }
  const aceitos = []
  const recusados = []
  for (const file of list) {
    const nome = pathOf(file)
    if (!matchesAccept(file, accept)) {
      recusados.push({ file, nome, motivo: `“${nome}” não é de um tipo aceito (aceitos: ${acceptText(accept)}).` })
    } else if (typeof maxBytes === 'number' && maxBytes > 0 && Number(file.size) > maxBytes) {
      const [size, limit] = sizesApart(Number(file.size), maxBytes)
      recusados.push({ file, nome, motivo: `“${nome}” tem ${size}; o limite é ${limit}.` })
    } else {
      aceitos.push(file)
    }
  }
  if (!many && recusados.length) return { aceitos: [], recusados, erro: recusados[0].motivo }
  if (!aceitos.length) {
    const first = recusados[0]?.motivo || ''
    const erro = recusados.length > 1 ? `Nenhum arquivo pôde ser usado. ${first} ${recusados.length > 2 ? `E mais ${plural(recusados.length - 1, 'arquivo', 'arquivos')}.` : ''}`.trim() : first
    return { aceitos: [], recusados, erro: erro || 'Nenhum arquivo pôde ser usado.' }
  }
  const total = aceitos.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  if (typeof maxTotalBytes === 'number' && maxTotalBytes > 0 && total > maxTotalBytes) {
    const [size, limit] = sizesApart(total, maxTotalBytes)
    return { aceitos: [], recusados, erro: `A seleção tem ${size}; o limite é ${limit}.` }
  }
  return { aceitos, recusados, erro: '' }
}

// Aviso dos arquivos que ficaram de fora (com `multiple` ou `directory`).
function rejectedNotice(recusados) {
  if (!recusados.length) return ''
  const head = `${plural(recusados.length, 'arquivo ficou', 'arquivos ficaram')} de fora.`
  return `${head} ${recusados[0].motivo}${recusados.length > 1 ? ` E mais ${plural(recusados.length - 1, 'arquivo', 'arquivos')}.` : ''}`
}

function setRelativePath(file, relativePath) {
  if (!relativePath) return file
  try {
    Object.defineProperty(file, 'relativePath', { value: relativePath, enumerable: true, configurable: true })
  } catch {
    // Objeto congelado: o caminho fica só no nome.
  }
  return file
}

function readAllEntries(reader) {
  return new Promise((resolve, reject) => {
    const all = []
    const next = () => reader.readEntries((batch) => {
      if (!batch || !batch.length) { resolve(all); return }
      all.push(...batch)
      if (all.length > MAX_FOLDER_FILES) { resolve(all); return }
      next()
    }, reject)
    next()
  })
}

function fileFromEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject))
}

// Lê as pastas soltas (FileSystemEntry), com as subpastas. Para em MAX_FOLDER_FILES + 1.
async function filesFromEntries(entries) {
  const out = []
  async function walk(entry) {
    if (out.length > MAX_FOLDER_FILES) return
    if (entry.isFile) {
      const file = await fileFromEntry(entry)
      out.push(setRelativePath(file, String(entry.fullPath || entry.name || '').replace(/^\/+/, '')))
    } else if (entry.isDirectory) {
      const children = await readAllEntries(entry.createReader())
      for (const child of children) await walk(child)
    }
  }
  for (const entry of entries) await walk(entry)
  return out
}

// Nome da pasta escolhida (o primeiro pedaço do caminho).
function folderName(files) {
  const first = pathOf(files[0])
  return first.includes('/') ? first.split('/')[0] : ''
}

function totalSize(files) {
  return files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
}

export function FileDrop({
  label,
  description,
  accept,
  maxBytes,
  maxTotalBytes,
  multiple = false,
  directory = false,
  onFiles,
  value,
  error,
  disabled = false,
  buttonLabel,
  showSelection = true,
  id,
  className,
}) {
  const generatedId = useId()
  const baseId = id || `filedrop-${generatedId.replace(/[^A-Za-z0-9_-]/g, '')}`
  const labelId = `${baseId}-rotulo`
  const descriptionId = `${baseId}-descricao`
  const errorId = `${baseId}-erro`
  const inputRef = useRef(null)
  const buttonRef = useRef(null)
  const zoneRef = useRef(null)
  const mountedRef = useRef(true)
  const [internal, setInternal] = useState([])
  const [localError, setLocalError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const selection = Array.isArray(value) ? value : internal
  const shownError = error || localError
  const many = multiple || directory
  const off = disabled || reading

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const chooseText = buttonLabel || (directory ? 'Escolher pasta' : multiple ? 'Escolher arquivos' : 'Escolher arquivo')
  const Icon = directory ? FolderUp : FileUp

  function commit(nextSelection, extra) {
    if (!Array.isArray(value)) setInternal(nextSelection)
    onFiles?.(nextSelection, extra)
  }

  function take(files) {
    const result = checkFiles(files, { accept, maxBytes, maxTotalBytes, multiple, directory })
    if (result.erro) {
      setLocalError(result.erro)
      setNotice('')
      announce(result.erro, { politeness: 'assertive' })
      return
    }
    const aceitos = result.aceitos.map((file) => (file.webkitRelativePath && !file.relativePath ? setRelativePath(file, file.webkitRelativePath) : file))
    setLocalError('')
    const aviso = rejectedNotice(result.recusados)
    setNotice(aviso)
    commit(aceitos, { recusados: result.recusados })
    const pasta = directory ? folderName(aceitos) : ''
    const escolhido = directory
      ? `${pasta ? `Pasta “${pasta}” escolhida` : 'Pasta escolhida'}: ${plural(aceitos.length, 'arquivo', 'arquivos')}.`
      : aceitos.length === 1
        ? `Arquivo escolhido: ${aceitos[0].name}, ${formatFileSize(aceitos[0].size)}.`
        : `${plural(aceitos.length, 'arquivo escolhido', 'arquivos escolhidos')}.`
    announce(aviso ? `${escolhido} ${aviso}` : escolhido)
  }

  function onInputChange(event) {
    const files = Array.from(event.target.files || [])
    // Limpa o input: escolher o mesmo arquivo de novo também conta.
    event.target.value = ''
    if (!files.length) return
    take(files)
  }

  function openPicker() {
    if (off) return
    inputRef.current?.click()
  }

  function hasFiles(event) {
    const types = event.dataTransfer?.types
    return !types || Array.from(types).includes('Files')
  }

  function onDragOver(event) {
    if (!hasFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = off ? 'none' : 'copy'
    if (!off && !dragging) setDragging(true)
  }

  function onDragLeave(event) {
    if (zoneRef.current && event.relatedTarget && zoneRef.current.contains(event.relatedTarget)) return
    setDragging(false)
  }

  async function onDrop(event) {
    if (!hasFiles(event)) return
    event.preventDefault()
    setDragging(false)
    if (off) return
    const transfer = event.dataTransfer
    // As entradas (pastas) só podem ser pedidas durante o próprio evento.
    const entries = Array.from(transfer?.items || [])
      .filter((item) => item.kind === 'file' && typeof item.webkitGetAsEntry === 'function')
      .map((item) => item.webkitGetAsEntry())
      .filter(Boolean)
    const files = Array.from(transfer?.files || [])
    if (!directory) {
      const pasta = entries.find((entry) => entry.isDirectory)
      if (pasta) {
        const erro = `“${pasta.name}” é uma pasta. Solte ${multiple ? 'os arquivos' : 'o arquivo'}, não a pasta.`
        setLocalError(erro)
        setNotice('')
        announce(erro, { politeness: 'assertive' })
        return
      }
      take(files)
      return
    }
    const folders = entries.filter((entry) => entry.isDirectory)
    if (!entries.length || !folders.length) {
      const erro = entries.length || files.length ? 'Solte uma pasta (ou use o botão “Escolher pasta”).' : 'A pasta está vazia.'
      setLocalError(erro)
      setNotice('')
      announce(erro, { politeness: 'assertive' })
      return
    }
    if (!multiple && folders.length > 1) {
      setLocalError('Solte só uma pasta.')
      setNotice('')
      announce('Solte só uma pasta.', { politeness: 'assertive' })
      return
    }
    setReading(true)
    announce('Lendo a pasta…')
    try {
      const read = await filesFromEntries(entries)
      if (!mountedRef.current) return
      take(read)
    } catch {
      if (!mountedRef.current) return
      const erro = 'Não foi possível ler a pasta. Tente pelo botão “Escolher pasta”.'
      setLocalError(erro)
      announce(erro, { politeness: 'assertive' })
    } finally {
      if (mountedRef.current) setReading(false)
    }
  }

  function remove(file) {
    const rest = file ? selection.filter((item) => item !== file) : []
    setLocalError('')
    setNotice('')
    commit(rest, { recusados: [], removido: file || null })
    announce(file ? `${file.name} removido da seleção.` : 'Seleção removida.')
    buttonRef.current?.focus()
  }

  const describedBy = [label ? labelId : null, description ? descriptionId : null, shownError ? errorId : null].filter(Boolean).join(' ') || undefined
  const pasta = directory && selection.length ? folderName(selection) : ''

  return (
    <div className={cn('min-w-0 space-y-2', className)}>
      {label && <p id={labelId} className="text-sm font-medium text-muted">{label}</p>}
      <div
        ref={zoneRef}
        role="group"
        aria-labelledby={label ? labelId : undefined}
        aria-label={label ? undefined : chooseText}
        aria-describedby={description ? descriptionId : undefined}
        data-arrastando={dragging ? 'true' : undefined}
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          'flex min-w-0 flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left',
          dragging ? 'border-primary bg-primary-soft' : shownError ? 'border-danger' : 'border-border bg-surface-2',
          off && 'opacity-60',
        )}
      >
        <Icon size={22} aria-hidden="true" className="shrink-0 text-muted" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm text-text">
            {reading ? 'Lendo a pasta…' : directory ? 'Arraste a pasta para cá ou' : many ? 'Arraste os arquivos para cá ou' : 'Arraste o arquivo para cá ou'}
          </p>
          {description && <p id={descriptionId} className="break-words text-xs text-muted">{description}</p>}
        </div>
        <button
          ref={buttonRef}
          type="button"
          onClick={openPicker}
          disabled={off}
          aria-describedby={describedBy}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-text hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
        >
          <Icon size={16} aria-hidden="true" />
          {chooseText}
        </button>
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          accept={accept || undefined}
          multiple={many || undefined}
          disabled={off}
          onChange={onInputChange}
          {...(directory ? { webkitdirectory: '', directory: '' } : {})}
          data-testid={`${baseId}-input`}
        />
      </div>
      {shownError && <p id={errorId} className="break-words text-sm text-danger">{shownError}</p>}
      {!shownError && notice && <p className="break-words text-sm text-warning">{notice}</p>}
      {showSelection && selection.length > 0 && (
        directory || selection.length > LIST_LIMIT ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 break-words text-text">
              {pasta ? `Pasta “${pasta}”: ` : ''}{plural(selection.length, 'arquivo', 'arquivos')}, {formatFileSize(totalSize(selection))}
            </span>
            <button type="button" onClick={() => remove(null)} disabled={off}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-2 text-sm text-muted hover:bg-surface-2 hover:text-text sm:min-h-[32px]">
              <X size={14} aria-hidden="true" /> {directory ? 'Remover a pasta' : 'Remover todos'}
            </button>
          </div>
        ) : (
          <ul className="space-y-1" aria-label={many ? 'Arquivos escolhidos' : 'Arquivo escolhido'}>
            {selection.map((file, index) => (
              <li key={`${pathOf(file)}-${index}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 break-words text-text">{file.name}</span>
                <span className="shrink-0 text-xs text-muted">{formatFileSize(file.size)}</span>
                <button type="button" onClick={() => remove(file)} disabled={off} aria-label={`Remover ${file.name}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-text sm:min-h-[32px] sm:min-w-[32px]">
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  )
}

export default FileDrop
