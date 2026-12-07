import { createContext, isValidElement, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, XCircle, AlertTriangle, Info, X } from 'lucide-react'
import { TOAST_BAR_VAR, TOAST_SPACE_VAR, useToastStackSpace } from '../hooks/useToastBottomSpace'
import '../styles/toasts.css'

// Avisos rápidos da tela (toasts). Contrato C8 do G1 (fase 4, C1; ACS-12, WCAG 2.2.1 e 4.1.3):
// - toast.error: o texto vai num role="alert" (lido na hora pelo leitor de tela), o aviso não
//   some sozinho (só pelo botão Fechar) e ficam no máximo TOAST_MAX_PER_KIND erros na tela:
//   o quarto tira o mais antigo. Antes o erro ia para a mesma região educada dos outros e
//   sumia em 7 s, às vezes antes de ser lido;
// - success, warning e info: região visível aria-live="polite" (o anunciador único,
//   lib/announce.js, é para o que não aparece na tela; os toasts mantêm as regiões deles),
//   somem em TOAST_DURATION_MS, com o relógio parado enquanto o mouse está em cima dos avisos
//   ou o foco está dentro deles; também no máximo TOAST_MAX_PER_KIND. "Mouse em cima" é o
//   ponteiro que se mexeu até a pilha (pointerHoversStack): o aviso que nasce debaixo do
//   ponteiro parado (o "Tentativa iniciada" aparece onde estava o "Iniciar prova" clicado)
//   não fica parado para sempre, e o toque na tela não conta;
// - o mesmo aviso repetido (mesmo tipo e texto) não empilha: sai o de antes e entra o novo,
//   que o leitor de tela lê de novo; erro sem texto vira TOAST_ERROR_FALLBACK, e aviso sem
//   texto dos outros tipos não aparece;
// - a pilha fica acima da faixa "Prova disponível" do aluno (--exam-banner-space, mais
//   --exam-banner-lift quando a faixa sobe acima da barra de baixo do Lumen), no celular
//   e no computador, acima do botão fixo que pediu espaço (useToastBottomSpace, como o
//   "Mensagens" das telas da prova) e acima da barra de baixo do visual Lumen
//   (--toast-bar-space, medida); o espaço que ela ocupa vai para --toast-stack-space enquanto
//   há aviso, e styles/toasts.css o usa na rolagem até o foco e no fim da página que rola;
// - fechar um aviso com o foco nele leva o foco ao aviso vizinho ou, sem outro aviso, de volta
//   para onde estava antes de entrar nos avisos.
// A API não muda: const toast = useToast(); toast.success|error|warning|info(mensagem). O
// objeto toast é o mesmo entre as renderizações (pode entrar em dependência de efeito). A
// mais: cada chamada devolve o número do aviso (null quando nada aparece) e
// toast.dismiss(número) fecha o aviso, para o erro que deixou de valer não ficar na tela.
export const TOAST_DURATION_MS = 4000
export const TOAST_MAX_PER_KIND = 3
export const TOAST_ERROR_FALLBACK = 'Não foi possível concluir a ação.'

const TOAST_BOTTOM = `max(calc(1rem + var(--exam-banner-space, 0px) + var(--exam-banner-lift, 0px) + var(${TOAST_SPACE_VAR}, 0px)), var(${TOAST_BAR_VAR}, 0px))`
const TYPES = ['success', 'error', 'warning', 'info']
const ToastCtx = createContext()
const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info }
// Classes estáticas (o Tailwind não compila classes montadas dinamicamente).
const ICON_COLOR = { success: 'text-success', error: 'text-danger', warning: 'text-warning', info: 'text-info' }

function normalizeMessage(message) {
  if (isValidElement(message)) return message
  if (message instanceof Error) return normalizeMessage(message.message)
  if (typeof message === 'number' && Number.isFinite(message)) return String(message)
  return typeof message === 'string' ? message.trim() : ''
}

// O ponteiro se mexeu até a pilha? last é o último lugar visto do ponteiro na página (movimento
// ou clique); event, o pointermove de agora. O toque na tela não conta (não há "mouse em
// cima"), e o pointermove no mesmo lugar do anterior também não: o aviso que nasce debaixo do
// ponteiro parado não é o usuário indo até ele.
export function pointerHoversStack(last, event, region) {
  if (!region || event.pointerType === 'touch') return null
  if (last && last.x === event.clientX && last.y === event.clientY) return null
  return region.contains(event.target)
}

function ToastItem({ toast, onClose }) {
  const Icon = ICONS[toast.type] || Info
  const isError = toast.type === 'error'
  return (
    <div className={`flex items-center gap-3 rounded-lg border bg-surface py-2 pl-4 pr-2 shadow-lg sm:min-w-[260px] ${isError ? 'border-danger/45' : 'border-border'}`} data-toast={toast.type}>
      <Icon size={20} className={ICON_COLOR[toast.type] || 'text-info'} aria-hidden="true" />
      {/* No erro, só o texto é o alerta: o leitor de tela não lê o botão junto. */}
      <div className="min-w-0 flex-1 break-words py-1 text-sm text-text" role={isError ? 'alert' : undefined}>{toast.msg}</div>
      <button
        type="button"
        onClick={() => onClose(toast.id)}
        aria-label={isError ? 'Fechar aviso de erro' : 'Fechar aviso'}
        data-toast-fechar={toast.id}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-text"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  // Cópia da lista fora do estado: push e remove decidem com a lista atual, sem efeito
  // colateral dentro do setState (o StrictMode chama o atualizador duas vezes).
  const listRef = useRef([])
  const seqRef = useRef(0)
  // Relógio de cada aviso que some sozinho: id → { handle, remaining, startedAt }.
  const timersRef = useRef(new Map())
  const pauseRef = useRef({ hovered: false, focused: false, paused: false })
  const regionRef = useRef(null)
  const returnFocusRef = useRef(null)
  const focusAfterRef = useRef(null)
  const pointerRef = useRef(null)

  const commit = useCallback((next) => {
    listRef.current = next
    setToasts(next)
  }, [])

  const clearTimer = useCallback((id) => {
    const timer = timersRef.current.get(id)
    if (timer?.handle) clearTimeout(timer.handle)
    timersRef.current.delete(id)
  }, [])

  const remove = useCallback((id) => {
    clearTimer(id)
    if (listRef.current.some((t) => t.id === id)) commit(listRef.current.filter((t) => t.id !== id))
  }, [clearTimer, commit])

  const runTimer = useCallback((id, timer) => {
    timer.startedAt = Date.now()
    timer.handle = setTimeout(() => remove(id), timer.remaining)
  }, [remove])

  // Mouse em cima ou foco dentro: para o relógio de todos (guardando o que falta); saiu: segue.
  const syncPause = useCallback(() => {
    const state = pauseRef.current
    const paused = state.hovered || state.focused
    if (paused === state.paused) return
    state.paused = paused
    const now = Date.now()
    timersRef.current.forEach((timer, id) => {
      if (!paused) {
        if (!timer.handle) runTimer(id, timer)
        return
      }
      if (!timer.handle) return
      clearTimeout(timer.handle)
      timer.handle = null
      timer.remaining = Math.max(0, timer.remaining - (now - timer.startedAt))
    })
  }, [runTimer])

  const setHovered = useCallback((hovered) => {
    pauseRef.current.hovered = hovered
    syncPause()
  }, [syncPause])

  // Mouse em cima: só o ponteiro que se mexeu (pointerHoversStack). Antes valia o mouseenter,
  // que o navegador também dispara quando o aviso nasce debaixo do ponteiro parado: o
  // "Tentativa iniciada" ficava na tela até o aluno mexer o mouse.
  useEffect(() => {
    const track = (event) => {
      const last = pointerRef.current
      pointerRef.current = { x: event.clientX, y: event.clientY }
      if (event.type !== 'pointermove') return
      const inside = pointerHoversStack(last, event, regionRef.current)
      if (inside !== null && inside !== pauseRef.current.hovered) setHovered(inside)
    }
    const options = { capture: true, passive: true }
    document.addEventListener('pointermove', track, options)
    document.addEventListener('pointerdown', track, options)
    return () => {
      document.removeEventListener('pointermove', track, options)
      document.removeEventListener('pointerdown', track, options)
    }
  }, [setHovered])

  const push = useCallback((type, raw) => {
    const kind = TYPES.includes(type) ? type : 'info'
    const isError = kind === 'error'
    let msg = normalizeMessage(raw)
    if (msg === '') {
      if (!isError) return null
      msg = TOAST_ERROR_FALLBACK
    }
    const replaced = listRef.current.filter((t) => t.type === kind && t.msg === msg)
    const id = ++seqRef.current
    let next = [...listRef.current.filter((t) => !replaced.includes(t)), { id, type: kind, msg }]
    const sameKind = next.filter((t) => (t.type === 'error') === isError)
    const overflow = sameKind.slice(0, Math.max(0, sameKind.length - TOAST_MAX_PER_KIND))
    next = next.filter((t) => !overflow.includes(t))
    replaced.concat(overflow).forEach((t) => clearTimer(t.id))
    commit(next)
    if (isError) return id
    const timer = { handle: null, remaining: TOAST_DURATION_MS, startedAt: 0 }
    timersRef.current.set(id, timer)
    if (!pauseRef.current.paused) runTimer(id, timer)
    return id
  }, [clearTimer, commit, runTimer])

  const close = useCallback((id) => {
    const region = regionRef.current
    if (region && region.contains(document.activeElement)) {
      const buttons = Array.from(region.querySelectorAll('[data-toast-fechar]'))
      const index = buttons.findIndex((button) => button.getAttribute('data-toast-fechar') === String(id))
      focusAfterRef.current = buttons[index + 1] || buttons[index - 1] || returnFocusRef.current
    }
    remove(id)
  }, [remove])

  // Depois de cada mudança da lista: foco pedido pelo Fechar e o estado de pausa conferido
  // (o botão que tinha o foco pode ter saído da tela sem o evento de saída do foco).
  useEffect(() => {
    const target = focusAfterRef.current
    focusAfterRef.current = null
    if (target && target.isConnected && typeof target.focus === 'function') target.focus()
    if (target && target === returnFocusRef.current) returnFocusRef.current = null
    const state = pauseRef.current
    const region = regionRef.current
    if (state.focused && !(region && region.contains(document.activeElement))) state.focused = false
    if (!toasts.length) state.hovered = false
    syncPause()
  }, [toasts, syncPause])

  useToastStackSpace(regionRef, toasts.length)

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((timer) => { if (timer.handle) clearTimeout(timer.handle) })
      timers.clear()
    }
  }, [])

  const toast = useMemo(() => ({
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    warning: (m) => push('warning', m),
    info: (m) => push('info', m),
    // Fecha um aviso pelo número que o toast.* devolveu: o erro que não some sozinho sai
    // quando deixou de valer (por exemplo, o reenvio que deu certo depois da falha).
    dismiss: (id) => remove(id),
  }), [push, remove])

  const others = toasts.filter((t) => t.type !== 'error')
  const errors = toasts.filter((t) => t.type === 'error')

  // Para onde o foco volta: o elemento de fora de onde ele veio. Sem relatedTarget (veio do
  // <body>, ou o botão com o foco acabou de sair da tela) fica o que já estava guardado.
  const onFocus = (event) => {
    const from = event.relatedTarget
    if (from && !event.currentTarget.contains(from)) returnFocusRef.current = from
    pauseRef.current.focused = true
    syncPause()
  }
  const onBlur = (event) => {
    const to = event.relatedTarget
    if (to && event.currentTarget.contains(to)) return
    // Saiu dos avisos para outro elemento (Tab, clique): não há mais para onde voltar.
    if (to) returnFocusRef.current = null
    pauseRef.current.focused = false
    syncPause()
  }

  return (
    <ToastCtx.Provider value={toast}>
      {children}
      {/* Em tela estreita (celular com zoom de 200%) o aviso ocupa a largura da tela, sem sair
          dela. As duas listas existem sempre (vazias não ocupam espaço): a região educada
          precisa estar na página antes do texto entrar para o leitor de tela ler. */}
      <div
        ref={regionRef}
        className="fixed left-4 right-4 z-[9999] flex flex-col sm:left-auto"
        style={{ bottom: TOAST_BOTTOM }}
        data-toasts=""
        onMouseLeave={() => setHovered(false)}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        <div className="flex flex-col gap-2" aria-live="polite" data-toast-regiao="avisos">
          {others.map((t) => <ToastItem key={t.id} toast={t} onClose={close} />)}
        </div>
        <div className={`flex flex-col gap-2 ${others.length && errors.length ? 'mt-2' : ''}`} data-toast-regiao="erros">
          {errors.map((t) => <ToastItem key={t.id} toast={t} onClose={close} />)}
        </div>
      </div>
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)
