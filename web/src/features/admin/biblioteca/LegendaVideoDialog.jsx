import { useEffect, useRef, useState } from 'react'
import { RefreshCw, Trash2, Upload, Save } from 'lucide-react'
import { Modal } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { FileDrop } from '../../../components/ui/FileDrop'
import { Textarea } from '../../../components/ui/Textarea'
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog'
import { api } from '../../../lib/api'
import { announce } from '../../../lib/announce'
import { plural } from '../../../lib/plural'
import { useToast } from '../../../context/ToastProvider'

// Legenda e transcrição de um vídeo da Biblioteca (fase 4, A11; CRIT-09, G2-S12 do desenho).
// - Legenda: arquivo .vtt ou .srt de até 512 KB, lido aqui como texto e enviado ao
//   PUT /api/admin/library/:id/legenda, que converte o SRT para WebVTT e limpa o texto
//   (backend/utils/captions.js). Só no vídeo enviado ao IClass: o do YouTube ou do Vimeo
//   tem a legenda do próprio site. "Enviar a nova legenda" (trocar) e "Remover legenda"
//   perguntam antes (a legenda de antes não fica guardada); remover nunca tira o vídeo.
// - Transcrição: o texto falado no vídeo, para quem não ouve ou prefere ler (até 100.000
//   caracteres); salvar o campo vazio tira a transcrição. Se não carregar, "Tentar de novo".
// O erro do arquivo fica no seletor e o da transcrição no campo (contrato C6 do G4); o
// sucesso vai para o aviso (toast). O botão que faz a ação fica travado enquanto o pedido
// roda (Button com loading) e o navegador tira o foco dele: no fim, o foco volta para um
// lugar firme do diálogo (requestFocus), nunca fica no body.

export const CAPTION_MAX_BYTES = 512 * 1024
export const TRANSCRIPT_MAX_CHARS = 100000
const TRANSCRIPT_COUNTER_FROM = TRANSCRIPT_MAX_CHARS - 5000
const CAPTION_ACCEPT = '.vtt,.srt'

// Bytes do arquivo de legenda -> texto. Legenda feita no Windows costuma vir em
// Windows-1252 (Latin-1), e não em UTF-8: lida como UTF-8, "ação" viraria "a��o". Com marca
// de UTF-16 (Bloco de Notas, "Unicode"), lê em UTF-16.
export function decodeCaptionBytes(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data)
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1252').decode(data)
  }
}

function fileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error || new Error('Não foi possível ler o arquivo.'))
    reader.readAsArrayBuffer(file)
  })
}

export async function readCaptionFile(file) {
  return decodeCaptionBytes(new Uint8Array(await fileBytes(file)))
}

// Vídeo enviado ao IClass (o player do IClass, que mostra a legenda).
export function isCaptionableVideo(entry) {
  return entry?.type === 'video' && entry?.kind !== 'link'
}

// Onde vale o que se muda aqui (a mesma regra do servidor, adminLibrary.js captionFamily:
// a cópia da turma com legenda ou transcrição própria fica com a dela).
export function captionScopeText(entry) {
  if (entry?.studentClass) {
    return entry.sourceLibraryId
      ? `Vale só para a turma ${entry.studentClass}, que tem a própria cópia deste vídeo.`
      : `Vale para a turma ${entry.studentClass}, a única que tem este vídeo.`
  }
  return 'Vale para este vídeo em todas as turmas do curso. A turma que pôs uma legenda ou transcrição só na cópia dela fica com a dela.'
}

// Parte do aviso para as cópias das turmas que ficaram com a legenda (ou a transcrição) própria.
export function keptCopiesText(mantidas, what) {
  const count = Number(mantidas) || 0
  if (count <= 0) return ''
  return ` ${plural(count, `turma continua com a ${what} própria`, `turmas continuam com a ${what} própria`)}.`
}

function formatDate(value) {
  const date = new Date(Number(value))
  if (!Number(value) || Number.isNaN(date.getTime())) return ''
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`
}

export function captionStatusText(entry) {
  if (!entry?.temLegenda) return 'Este vídeo ainda não tem legenda.'
  const legenda = entry.legenda || {}
  const parts = [`Legenda: ${legenda.nomeArquivo || 'arquivo enviado'}`]
  if (Number.isFinite(legenda.trechos)) parts.push(plural(legenda.trechos, 'fala', 'falas'))
  const date = formatDate(legenda.enviadaEm)
  return `${parts.join(', ')}${date ? `, enviada em ${date}` : ''}.`
}

export function LegendaVideoDialog({ open, entry, onClose, onChanged }) {
  const toast = useToast()
  const [file, setFile] = useState(null)
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [confirmReplace, setConfirmReplace] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [savedTranscript, setSavedTranscript] = useState('')
  const [transcriptState, setTranscriptState] = useState('pronta')
  const [transcriptError, setTranscriptError] = useState('')
  const [transcriptLoad, setTranscriptLoad] = useState(0)
  // Para onde vai o foco quando nada mais está em andamento (pedido e confirmação):
  // 'arquivo' = "Escolher arquivo" (erro do arquivo; legenda removida, o "Remover" some);
  // 'enviar' = o botão de enviar (legenda enviada); 'transcricao' = o campo (transcrição
  // salva ou carregada) ou "Tentar de novo" (não carregou).
  const [focusTick, setFocusTick] = useState(0)
  const focusTarget = useRef('')
  const fileZoneRef = useRef(null)
  const id = entry?.id || ''
  const hasTranscript = !!entry?.temTranscricao

  function requestFocus(target) {
    focusTarget.current = target
    setFocusTick((n) => n + 1)
  }

  // Ao abrir (ou trocar de vídeo): começa do zero.
  useEffect(() => {
    if (!open || !id) return
    setFile(null); setFileError(''); setBusy(''); setConfirmRemove(false); setConfirmReplace(false)
    setTranscriptError(''); setTranscript(''); setSavedTranscript('')
    focusTarget.current = ''
  }, [open, id])

  // Busca a transcrição gravada ao abrir, ao trocar de vídeo e no "Tentar de novo".
  useEffect(() => {
    if (!open || !id) return undefined
    let active = true
    if (!hasTranscript) { setTranscriptState('pronta'); return undefined }
    setTranscriptState('carregando')
    setTranscriptError('')
    api.get(`/api/admin/library/${encodeURIComponent(id)}/transcricao`)
      .then((data) => {
        if (!active) return
        const text = String(data?.transcricao || '')
        setTranscript(text); setSavedTranscript(text); setTranscriptState('pronta')
      })
      .catch((err) => {
        if (!active) return
        setTranscriptState('falhou')
        setTranscriptError(err.message || 'Não foi possível carregar a transcrição.')
      })
    return () => { active = false }
    // A transcrição é lida de novo só ao abrir, trocar de vídeo ou tentar de novo (não
    // depois de salvar).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id, transcriptLoad])

  useEffect(() => {
    const target = focusTarget.current
    if (!target || busy || confirmRemove || confirmReplace) return
    if (target === 'transcricao' && transcriptState === 'carregando') {
      // Enquanto a transcrição carrega de novo, o foco fica no aviso (o "Tentar de novo" sai).
      document.getElementById('lib-transcricao-carregando')?.focus()
      return
    }
    focusTarget.current = ''
    let element = null
    if (target === 'arquivo') element = fileZoneRef.current?.querySelector('button:not([disabled])')
    else if (target === 'enviar') element = document.getElementById('lib-legenda-enviar')
    else if (target === 'transcricao') element = document.getElementById(transcriptState === 'falhou' ? 'lib-transcricao-tentar' : 'lib-transcricao')
    element?.focus()
  }, [focusTick, busy, confirmRemove, confirmReplace, transcriptState])

  if (!open || !entry) return null
  const captionable = isCaptionableVideo(entry)
  const base = `/api/admin/library/${encodeURIComponent(id)}`

  function showFileError(message) {
    setFileError(message)
    announce(message, { politeness: 'assertive' })
    requestFocus('arquivo')
  }

  // Nova escolha: o erro de antes sai; o arquivo recusado pelo seletor (tipo, tamanho) não
  // fica escolhido.
  function chooseFile(files) {
    setFile(files[0] || null)
    setFileError('')
  }

  // "Enviar legenda": sem arquivo, o erro no seletor; com legenda já enviada, pergunta antes
  // de trocar (a de antes não fica guardada).
  function askSendCaption() {
    if (!file) { showFileError('Escolha o arquivo da legenda (.vtt ou .srt).'); return }
    if (entry.temLegenda) { setConfirmReplace(true); return }
    sendCaption()
  }

  async function sendCaption() {
    if (!file) { showFileError('Escolha o arquivo da legenda (.vtt ou .srt).'); return }
    setBusy('legenda')
    try {
      const conteudo = await readCaptionFile(file)
      const result = await api.put(`${base}/legenda`, { nomeArquivo: file.name, conteudo })
      const ignored = Number(result?.ignoradas) || 0
      toast.success(`Legenda enviada.${ignored
        ? ` ${plural(ignored, 'fala com tempo inválido ficou de fora', 'falas com tempo inválido ficaram de fora')}.`
        : ''}${keptCopiesText(result?.mantidas, 'legenda')}`)
      setFile(null)
      requestFocus('enviar')
      onChanged?.()
    } catch (err) {
      showFileError(err.message || 'Não foi possível enviar a legenda.')
    } finally {
      setBusy('')
      setConfirmReplace(false)
    }
  }

  async function removeCaption() {
    setBusy('remover')
    try {
      const result = await api.delete(`${base}/legenda`)
      toast.success(`Legenda removida. O vídeo continua na biblioteca.${keptCopiesText(result?.mantidas, 'legenda')}`)
      requestFocus('arquivo')
      onChanged?.()
    } catch (err) {
      toast.error(err.message)
    } finally {
      setBusy('')
      setConfirmRemove(false)
    }
  }

  async function saveTranscript() {
    setBusy('transcricao')
    setTranscriptError('')
    try {
      const body = { transcricao: transcript }
      const result = await api.put(`${base}/transcricao`, body)
      const cleared = !transcript.trim()
      setSavedTranscript(cleared ? '' : transcript)
      if (cleared) setTranscript('')
      toast.success(`${cleared ? 'Transcrição apagada.' : 'Transcrição salva.'}${keptCopiesText(result?.mantidas, 'transcrição')}`)
      onChanged?.()
    } catch (err) {
      setTranscriptError(err.message || 'Não foi possível salvar a transcrição.')
    } finally {
      setBusy('')
      // "Salvar transcrição" fica travado depois de salvar (nada mudou): o foco vai para o campo.
      requestFocus('transcricao')
    }
  }

  function retryTranscript() {
    // 'carregando' já aqui (e não só no efeito), para o foco ir ao aviso e não ao botão que sai.
    setTranscriptState('carregando')
    setTranscriptLoad((n) => n + 1)
    requestFocus('transcricao')
  }

  const transcriptChanged = transcript !== savedTranscript
  // A dica, o erro e a contagem (o Textarea junta só os dois últimos e o aria-describedby
  // daqui vale mais que o dele).
  const transcriptDescribedBy = ['lib-transcricao-dica', transcriptError ? 'lib-transcricao-error' : null,
    transcript.length >= TRANSCRIPT_COUNTER_FROM ? 'lib-transcricao-counter' : null].filter(Boolean).join(' ')
  return (
    <>
      <Modal open={open} onClose={onClose} size="lg" fullScreenOnPhone title="Legenda e transcrição" description={entry.name}
        footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
        <div className="space-y-6">
          <p className="text-sm text-muted">{captionScopeText(entry)}</p>

          <section aria-labelledby="lib-legenda-titulo" className="space-y-3">
            <h3 id="lib-legenda-titulo" className="text-base font-semibold text-text">Legenda</h3>
            {captionable ? (
              <>
                <p className="text-sm text-text">{captionStatusText(entry)}</p>
                <div ref={fileZoneRef}>
                  <FileDrop id="lib-legenda-arquivo" label={entry.temLegenda ? 'Trocar a legenda' : 'Arquivo de legenda'}
                    description="Arquivo .vtt ou .srt de até 512 KB. O .srt vira .vtt ao enviar. A legenda aparece ligada no vídeo do aluno, que pode desligá-la no player."
                    accept={CAPTION_ACCEPT} maxBytes={CAPTION_MAX_BYTES}
                    value={file ? [file] : []} onFiles={chooseFile} error={fileError} disabled={!!busy} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button id="lib-legenda-enviar" icon={Upload} loading={busy === 'legenda'} disabled={!!busy && busy !== 'legenda'} onClick={askSendCaption}>
                    {entry.temLegenda ? 'Enviar a nova legenda' : 'Enviar legenda'}
                  </Button>
                  {entry.temLegenda && (
                    <Button variant="ghost" icon={Trash2} className="text-danger" loading={busy === 'remover'} disabled={!!busy && busy !== 'remover'}
                      onClick={() => setConfirmRemove(true)}>
                      Remover legenda
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">Vídeo de outro site (YouTube, Vimeo): a legenda é a do próprio site. Aqui você escreve a transcrição.</p>
            )}
          </section>

          <section aria-labelledby="lib-transcricao-titulo" className="space-y-3">
            <h3 id="lib-transcricao-titulo" className="text-base font-semibold text-text">Transcrição</h3>
            {transcriptState === 'carregando' ? (
              <p id="lib-transcricao-carregando" role="status" tabIndex={-1} className="text-sm text-muted">Carregando a transcrição…</p>
            ) : (
              <>
                <Textarea id="lib-transcricao" label="Transcrição do vídeo" value={transcript} rows={8}
                  maxLength={TRANSCRIPT_MAX_CHARS} counterFrom={TRANSCRIPT_COUNTER_FROM} error={transcriptError}
                  disabled={transcriptState === 'falhou'}
                  aria-describedby={transcriptDescribedBy}
                  onChange={(event) => { setTranscript(event.target.value); setTranscriptError('') }}
                  placeholder="O que é falado no vídeo, para quem não ouve o áudio ou prefere ler." />
                <p id="lib-transcricao-dica" className="text-xs text-muted">O aluno abre a transcrição pelo botão “Ver transcrição”, abaixo do vídeo. Para tirá-la, apague o texto e salve.</p>
                <div className="flex flex-wrap justify-end gap-2">
                  {transcriptState === 'falhou' && (
                    <Button id="lib-transcricao-tentar" variant="secondary" icon={RefreshCw} onClick={retryTranscript}>Tentar de novo</Button>
                  )}
                  <Button icon={Save} loading={busy === 'transcricao'} disabled={!transcriptChanged || transcriptState === 'falhou' || (!!busy && busy !== 'transcricao')}
                    onClick={saveTranscript}>
                    Salvar transcrição
                  </Button>
                </div>
              </>
            )}
          </section>
        </div>
      </Modal>
      <ConfirmDialog open={confirmReplace} onClose={() => setConfirmReplace(false)} onConfirm={sendCaption}
        title={`Trocar a legenda de “${entry.name}”?`}
        message={`Os alunos passam a ver a legenda de “${file?.name || ''}”. A de agora (${entry.legenda?.nomeArquivo || 'arquivo enviado'}) não fica guardada: para voltar a ela, envie o arquivo dela de novo.`}
        confirmLabel="Trocar a legenda" />
      <ConfirmDialog open={confirmRemove} onClose={() => setConfirmRemove(false)} onConfirm={removeCaption}
        title={`Remover a legenda de “${entry.name}”?`}
        message="Os alunos deixam de ver a legenda neste vídeo. O vídeo continua na biblioteca; para ter a legenda de novo, envie o arquivo outra vez."
        confirmLabel="Remover legenda" tone="danger" />
    </>
  )
}
