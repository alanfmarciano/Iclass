import { useState, useEffect, useMemo, useId } from 'react'
import { useSearchParams } from 'react-router-dom'
import { FolderOpen, ExternalLink, FileText, Image as ImageIcon, Film, FileArchive, File, Globe, Play, ScrollText } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Badge } from '../../components/ui/Badge'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageState } from '../../components/ui/PageState'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { api } from '../../lib/api'
import { useStudent } from './useStudent'

const ICON = { image: ImageIcon, pdf: FileText, video: Film, link: Globe, zip: FileArchive, doc: FileText, sheet: FileText, other: File }
function ytId(url) { const m = (url || '').match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([\w-]{11})/); return m ? m[1] : null }
function vimeoId(url) { const m = (url || '').match(/vimeo\.com\/(?:video\/)?(\d+)/); return m ? m[1] : null }

// Miniatura mostrada direto no card (sem clique).
function thumbFor(e) {
  const url = e.url || ''
  const yt = ytId(url); if (yt) return { kind: 'img', src: `https://img.youtube.com/vi/${yt}/mqdefault.jpg`, play: true }
  if (e.type === 'image') return { kind: 'img', src: url }
  if (e.kind !== 'link' && (e.type === 'video' || /\.(mp4|webm|ogg)(\?|$)/i.test(url))) return { kind: 'video', src: url, play: true }
  return { kind: 'none' }
}
// Player/visualizador grande (ao abrir).
export function embed(e) {
  const url = e.url || ''
  const yt = ytId(url); if (yt) return { kind: 'iframe', src: `https://www.youtube.com/embed/${yt}` }
  const vm = vimeoId(url); if (vm) return { kind: 'iframe', src: `https://player.vimeo.com/video/${vm}` }
  if (e.type === 'video' || /\.(mp4|webm|ogg)(\?|$)/i.test(url)) return { kind: 'video', src: url }
  if (e.type === 'image') return { kind: 'image', src: url }
  // Prévia só do PDF enviado ao IClass (/uploads): a CSP (frame-src, H5d) não deixa
  // embutir página de outro site, e um PDF de link externo abre por "Abrir em nova aba".
  if ((e.type === 'pdf' || /\.pdf(\?|$)/i.test(url)) && isSameOrigin(url)) return { kind: 'pdf', src: `${url}${url.includes('?') ? '&' : '?'}preview=1` }
  return { kind: 'none' }
}
function isSameOrigin(url) {
  try { return new URL(url, window.location.href).origin === window.location.origin } catch { return false }
}

function Thumb({ e }) {
  const t = thumbFor(e)
  const Ico = ICON[e.type] || File
  return (
    <div className="relative w-28 h-16 rounded-md overflow-hidden bg-surface-2 grid place-items-center shrink-0">
      {t.kind === 'img' && <img src={t.src} alt="" loading="lazy" className="w-full h-full object-cover" />}
      {t.kind === 'video' && <video src={t.src} muted preload="metadata" className="w-full h-full object-cover" />}
      {t.kind === 'none' && <Ico size={22} className="text-primary" />}
      {t.play && <span className="absolute inset-0 grid place-items-center"><span className="w-7 h-7 rounded-full bg-black/55 grid place-items-center"><Play size={14} className="text-white ml-0.5" /></span></span>}
    </div>
  )
}
// Legenda e transcrição do vídeo (fase 4, A11; CRIT-09). O <track> não manda o cabeçalho da
// sessão, então a legenda vem pela API (GET /api/student/library/:id/legenda, text/vtt) e
// vira um Blob URL (a CSP já deixa media-src blob:). A transcrição vem pela rota dela quando
// o aluno pede "Ver transcrição".
export function libraryTextPath(entry, kind, { courseId, studentClass } = {}) {
  return `/api/student/library/${encodeURIComponent(entry.id)}/${kind}?courseId=${encodeURIComponent(courseId || '')}&studentClass=${encodeURIComponent(studentClass || '')}`
}

// { status: 'sem' | 'carregando' | 'pronta' | 'falhou', url }. Com legenda, o vídeo espera
// por ela: o <track default> precisa existir quando o vídeo nasce para já começar ligado.
// O Blob URL é liberado quando o vídeo sai da tela.
export function useCaptionTrack(entry, context) {
  const wanted = !!entry?.temLegenda && embed(entry || {}).kind === 'video'
  const path = wanted ? libraryTextPath(entry, 'legenda', context) : ''
  const [state, setState] = useState({ status: wanted ? 'carregando' : 'sem', url: '' })
  useEffect(() => {
    if (!path) { setState({ status: 'sem', url: '' }); return undefined }
    let active = true
    let url = ''
    setState({ status: 'carregando', url: '' })
    api.get(path, { raw: true })
      .then((text) => {
        if (!active) return
        if (typeof text !== 'string' || !/^WEBVTT/.test(text)) throw new Error('legenda inválida')
        url = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }))
        setState({ status: 'pronta', url })
      })
      .catch(() => { if (active) setState({ status: 'falhou', url: '' }) })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])
  return state
}

function VideoPlayer({ e, src, context }) {
  const caption = useCaptionTrack(e, context)
  if (caption.status === 'carregando') {
    return <div role="status" className="grid w-full place-items-center rounded-lg bg-surface-2 p-6 text-sm text-muted" style={{ aspectRatio: '16/9' }}>Carregando a legenda do vídeo…</div>
  }
  return (
    <div className="space-y-2">
      <video src={src} controls className="w-full rounded-lg max-h-[70vh] bg-black">
        {caption.url && <track kind="captions" src={caption.url} srcLang="pt" label="Português" default />}
      </video>
      {caption.status === 'falhou' && (
        <p role="status" className="text-sm text-warning">
          Não foi possível carregar a legenda deste vídeo.{e.temTranscricao ? ' A transcrição continua disponível abaixo.' : ''}
        </p>
      )}
    </div>
  )
}

// "Ver transcrição": o texto aparece logo abaixo do player, numa região com nome, que
// rola por dentro (vale também para o vídeo do YouTube ou do Vimeo).
export function TranscriptPanel({ e, context }) {
  const regionId = useId()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState({ status: 'nada', text: '', error: '' })

  async function load() {
    setState({ status: 'carregando', text: '', error: '' })
    try {
      const data = await api.get(libraryTextPath(e, 'transcricao', context))
      setState({ status: 'pronta', text: String(data?.transcricao || ''), error: '' })
    } catch (err) {
      setState({ status: 'falhou', text: '', error: err.message || 'Não foi possível carregar a transcrição.' })
    }
  }

  function toggle() {
    if (!open && state.status !== 'pronta' && state.status !== 'carregando') load()
    setOpen((value) => !value)
  }

  return (
    <div className="mt-3">
      <Button variant="secondary" size="sm" icon={ScrollText} aria-expanded={open} aria-controls={regionId} onClick={toggle}>
        {open ? 'Esconder transcrição' : 'Ver transcrição'}
      </Button>
      <div id={regionId} hidden={!open}>
        {open && state.status === 'carregando' && <p role="status" className="mt-2 text-sm text-muted">Carregando a transcrição…</p>}
        {open && state.status === 'falhou' && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-danger">{state.error}</p>
            <Button variant="ghost" size="sm" onClick={load}>Tentar de novo</Button>
          </div>
        )}
        {open && state.status === 'pronta' && (
          <div role="region" aria-label={`Transcrição de ${e.name}`} tabIndex={0}
            className="mt-2 max-h-[40vh] overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-2 p-3 text-sm text-text">
            {state.text}
          </div>
        )}
      </div>
    </div>
  )
}

function Preview({ e, context }) {
  const p = embed(e)
  if (p.kind === 'iframe') return <div className="relative w-full rounded-lg overflow-hidden bg-black" style={{ aspectRatio: '16/9' }}><iframe src={p.src} title={e.name} className="absolute inset-0 w-full h-full" frameBorder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen /></div>
  if (p.kind === 'video') return <VideoPlayer e={e} src={p.src} context={context} />
  if (p.kind === 'image') return <img src={p.src} alt={e.name} className="max-h-[70vh] rounded-lg mx-auto" />
  if (p.kind === 'pdf') return <iframe src={p.src} title={e.name} className="w-full rounded-lg border border-border" style={{ height: '70vh' }} />
  return <div className="rounded-lg border border-border bg-surface-2 p-6 text-center text-sm text-muted">Pré-visualização não disponível para este material. Use "Abrir em nova aba".</div>
}

export default function BibliotecaPage() {
  const { email, courseId, studentClass } = useStudent()
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  // ?material=<id> (resultado da Busca, C16 / P5-S2): abre esse material assim que a lista
  // chega; fechar tira o parâmetro (o voltar não reabre).
  const [params, setParams] = useSearchParams()
  const wantedMaterial = params.get('material') || ''

  async function load() {
    setLoading(true); setError(null)
    try { const r = await api.get(`/api/student/library?courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(studentClass)}`); setList(Array.isArray(r) ? r : []) }
    catch (e) { setError(e) } finally { setLoading(false) }
  }
  useEffect(() => { if (email && courseId && studentClass) load() /* eslint-disable-next-line */ }, [email, courseId, studentClass])

  useEffect(() => {
    if (!wantedMaterial || loading) return
    const found = list.find((item) => String(item.id) === wantedMaterial)
    if (found) setSelected(found)
  }, [wantedMaterial, list, loading])

  function closeSelected() {
    setSelected(null)
    if (wantedMaterial) {
      const next = new URLSearchParams(params)
      next.delete('material')
      setParams(next, { replace: true })
    }
  }

  const groups = useMemo(() => {
    const map = new Map()
    list.forEach((e) => { const k = e.materia || 'Geral'; if (!map.has(k)) map.set(k, []); map.get(k).push(e) })
    return [...map.entries()]
  }, [list])

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div><h1 className="text-2xl font-bold text-text">Biblioteca</h1><p className="text-sm text-muted">Apostilas, links e vídeos das suas matérias. Clique para ver em tela cheia.</p></div>
      <PageState loading={loading} error={error} onRetry={load}>
        {list.length === 0 ? (
          <Card><EmptyState icon={FolderOpen} title="Nada por aqui ainda" description="Quando o instrutor publicar materiais, eles aparecem aqui." /></Card>
        ) : groups.map(([materia, items]) => (
          <div key={materia} className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-subtle px-1">{materia}</p>
            {items.map((e) => (
                <Card key={e.id} className="p-4 transition hover:border-primary/50">
                  <button type="button" className="w-full text-left" onClick={() => setSelected(e)}>
                  <div className="flex items-start gap-3">
                    <Thumb e={e} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-text">{e.name}</p>
                      {e.description && <p className="text-sm text-muted mt-0.5">{e.description}</p>}
                      {(e.temLegenda || e.temTranscricao) && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {e.temLegenda && <Badge tone="info">Com legenda</Badge>}
                          {e.temTranscricao && <Badge tone="info">Com transcrição</Badge>}
                        </div>
                      )}
                      {(e.tags || []).length > 0 && <div className="flex flex-wrap gap-1 mt-2">{e.tags.map((t, i) => <Badge key={i} tone="neutral">{t}</Badge>)}</div>}
                    </div>
                  </div>
                  </button>
                </Card>
              ))}
          </div>
        ))}
      </PageState>

      <Modal
        open={Boolean(selected)}
        onClose={closeSelected}
        title={selected?.name || 'Material'}
        description={selected?.description}
        size="xl"
        footer={selected && (
          <Button
            icon={ExternalLink}
            onClick={() => window.open(embed(selected).src || selected.url, '_blank', 'noopener,noreferrer')}
          >
            {embed(selected).kind === 'pdf' ? 'Abrir PDF' : 'Abrir em nova aba'}
          </Button>
        )}
      >
        {selected && (
          <div key={selected.id}>
            <Preview e={selected} context={{ courseId, studentClass }} />
            {selected.temTranscricao && <TranscriptPanel e={selected} context={{ courseId, studentClass }} />}
          </div>
        )}
      </Modal>
    </div>
  )
}
