import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, CheckCheck, ChevronRight } from 'lucide-react'
import { api } from '../../lib/api'
import { cn } from '../../lib/cn'
import { usePolling } from '../../hooks/usePolling'
import { NOTIFICATIONS_REFRESH_EVENT } from '../../lib/messageCounter'
import { onCloseFloatingMenus } from '../../lib/floatingMenus'

const TONE = {
  aviso: 'bg-info-soft text-info',
  duvida: 'bg-success-soft text-success',
  nota: 'bg-primary-soft text-primary',
  prova: 'bg-warning-soft text-warning',
  chamada_pendente: 'bg-danger-soft text-danger',
  duvidas_paradas: 'bg-warning-soft text-warning',
  sem_avaliacao: 'bg-info-soft text-info',
  matriculas: 'bg-early-soft text-early',
  conteudo_bloqueado: 'bg-surface-2 text-subtle',
  provas_recuperadas: 'bg-warning-soft text-warning',
  // Mensagens (fase 3, C14 / P5-S7b): conversa com mensagem nova (aluno) e a fila do
  // instrutor.
  mensagem: 'bg-primary-soft text-primary',
  mensagens: 'bg-primary-soft text-primary',
}

// Painel: até 360px de largura, a 16px das bordas da tela.
const PANEL_WIDTH = 360
const PANEL_EDGE = 16

// Deslocamento horizontal do painel (ancorado à direita do sino) para ele caber na
// tela: no celular o sino não fica na borda e o painel saía cortado à esquerda.
function panelShift(bellRight, viewportWidth) {
  const width = Math.min(PANEL_WIDTH, Math.max(0, viewportWidth - 2 * PANEL_EDGE))
  return Math.max(PANEL_EDGE + width - bellRight, Math.min(0, viewportWidth - PANEL_EDGE - bellRight))
}

function timeAgo(at) {
  const diff = Date.now() - Number(at || 0)
  if (!at || diff < 0) return ''
  const min = Math.round(diff / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `${min} min`
  const hours = Math.round(min / 60)
  if (hours < 24) return `${hours} h`
  return `${Math.round(hours / 24)} d`
}

// Sino de notificações real: busca `endpoint` (lista + contador de não lidas),
// mostra um painel e "marca como lidas" via `seenEndpoint`. O badge só aparece
// quando há algo novo, em vez do ponto vermelho fixo que existia antes.
// `onOpenItem(item)` (opcional) abre o item: troca de turma no painel do instrutor,
// marca o aviso como lido no do aluno. Se devolver true, o item fica lido na hora.
const NO_NOTIFICATIONS = { endpoint: null, items: [], unread: 0 }

// onData(resposta): chamado a cada consulta que deu certo (o portal do aluno lê dela a
// versão publicada dos documentos).
// `seenDisabledText` (opcional): no lugar de "Marcar como lidas", só o texto (a
// pré-visualização como aluno não grava, C15).
export function NotificationBell({ endpoint, seenEndpoint, seenDisabledText = '', pollMs = 30000, className, buttonClassName, onOpenItem, onData }) {
  // A lista guarda de qual endpoint veio: depois de trocar de turma ou curso, a da turma
  // anterior não aparece nem é marcada como lida (o sino fica vazio até a nova chegar).
  const [stored, setData] = useState(NO_NOTIFICATIONS)
  const data = stored.endpoint === endpoint ? stored : NO_NOTIFICATIONS
  const [open, setOpen] = useState(false)
  const [shift, setShift] = useState(0)
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const navigate = useNavigate()

  // Consulta periódica pelo usePolling (uma por vez, pausa com a aba oculta, recuo com o
  // servidor fora). Trocar de turma ou curso (endpoint novo) consulta na hora; a
  // resposta atrasada do endpoint anterior não vale mais.
  const endpointRef = useRef(endpoint)
  endpointRef.current = endpoint
  const onDataRef = useRef(onData)
  onDataRef.current = onData
  const load = useCallback(async (requestOptions) => {
    if (!endpoint) return true
    try {
      const next = await api.get(endpoint, requestOptions)
      if (endpointRef.current === endpoint) {
        setData({ items: [], unread: 0, ...(next || {}), endpoint })
        if (onDataRef.current) onDataRef.current(next || {})
      }
      return true
    } catch { return false /* mantém o último estado */ }
  }, [endpoint])
  const polling = usePolling(load, { intervalMs: pollMs, enabled: !!endpoint, resetKey: endpoint })

  // A tela Mensagens pede uma consulta na hora depois de ler ou responder uma conversa
  // (lib/messageCounter.js): o sino e o contador do menu baixam sem esperar o intervalo.
  useEffect(() => {
    if (!endpoint) return undefined
    const onFocus = () => { if (document.visibilityState !== 'hidden') polling.runNow() }
    const onRefresh = () => polling.runNow()
    window.addEventListener('focus', onFocus)
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, onRefresh)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, onRefresh)
    }
  }, [endpoint, polling.runNow])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false) }
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    // A paleta Ctrl+K abriu por cima (fase 4, B5 ajuste 1; lib/floatingMenus.js): a lista fecha.
    // Com o foco dentro dela, ele volta antes ao sino, para a paleta devolvê-lo ali ao fechar.
    const stopListening = onCloseFloatingMenus(() => {
      const active = document.activeElement
      if (active && active !== buttonRef.current && rootRef.current?.contains(active)) buttonRef.current?.focus()
      setOpen(false)
    })
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { stopListening(); document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return undefined
    const place = () => {
      const root = rootRef.current
      if (!root) return
      const viewport = window.innerWidth || document.documentElement.clientWidth || 0
      setShift(panelShift(root.getBoundingClientRect().right, viewport))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  async function markAllSeen() {
    // `key` vem do servidor (curso + turma + item); `ids` deixa o aluno marcar os avisos.
    const keys = data.items.map((item) => item.key || `${item.id}:${item.count || 0}`)
    const ids = data.items.map((item) => item.id)
    if (!ids.length || !seenEndpoint) return
    setData((current) => (current.endpoint === endpoint
      ? { ...current, unread: 0, items: current.items.map((item) => ({ ...item, unread: false })) }
      : current))
    try { await api.post(seenEndpoint, { keys, ids }) } catch { /* silencioso */ }
  }

  async function openItem(item) {
    setOpen(false)
    if (!onOpenItem) {
      if (item.href) navigate(item.href)
      return
    }
    let markedRead = false
    try { markedRead = await onOpenItem(item) } catch { /* a navegação já aconteceu */ }
    if (markedRead && item.unread) {
      setData((current) => (current.endpoint === endpoint
        ? {
            ...current,
            unread: Math.max(0, Number(current.unread || 0) - 1),
            items: current.items.map((other) => (other.id === item.id ? { ...other, unread: false } : other)),
          }
        : current))
    }
  }

  const unread = Number(data.unread || 0)
  const label = unread > 0 ? `Notificações: ${unread} nova${unread > 1 ? 's' : ''}` : 'Notificações'

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={buttonClassName || 'relative grid h-10 w-10 place-items-center rounded-lg text-muted transition-all duration-300 hover:bg-surface-2 hover:text-text'}
      >
        <Bell size={17} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs font-bold leading-none text-primary-fg ring-2 ring-surface">{unread > 9 ? '9+' : unread}</span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Notificações" style={{ right: -shift }} className="absolute top-12 z-50 w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-float)]">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm font-semibold text-text">Notificações</p>
            {data.items.length > 0 && seenDisabledText && <span className="text-xs text-muted">{seenDisabledText}</span>}
            {data.items.length > 0 && !seenDisabledText && seenEndpoint && (
              <button type="button" onClick={markAllSeen} disabled={unread === 0} className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-text disabled:opacity-50">
                <CheckCheck size={14} /> Marcar como lidas
              </button>
            )}
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {data.items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted"><BellOff size={20} className="text-subtle" /> Nada novo por aqui.</div>
            ) : data.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openItem(item)}
                className={cn('flex w-full items-start gap-3 border-b border-border px-4 py-3 text-left transition last:border-b-0 hover:bg-surface-2/60', item.unread && 'bg-primary-soft/20')}
              >
                <span className={cn('mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold', TONE[item.type] || 'bg-surface-2 text-subtle')}>
                  {item.count ? item.count : <Bell size={14} />}
                </span>
                <span className="min-w-0 flex-1">
                  {/* Modo instituição: curso e turma em linha própria, sem esconder a descrição. */}
                  {item.context && <span className="block truncate text-2xs font-medium text-subtle">{item.context}</span>}
                  <span className={cn('line-clamp-2 text-sm', item.unread ? 'font-semibold text-text' : 'font-medium text-text')}>{item.title}</span>
                  {item.text && <span className="mt-0.5 line-clamp-2 text-xs text-muted">{item.text}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-2xs text-subtle">{timeAgo(item.at)}<ChevronRight size={13} /></span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
