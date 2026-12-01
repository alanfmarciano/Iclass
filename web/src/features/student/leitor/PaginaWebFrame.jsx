import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Maximize2, Minimize2, Puzzle, RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { api } from '../../../lib/api'
import { createProgressGate, createProgressSaver, itemsSummary } from './paginaWebProgresso'

// Página web da unidade (fase 4, AG9c; decisão de 01/12/2026: "como ela é, isolada"). A
// apostila HTML importada abre aqui, com o programa e o visual dela, num iframe
// sandbox="allow-scripts": origem opaca (sem cookies, sem localStorage, sem pedidos ao
// IClass), sem formulário, sem janela nova e sem mexer na janela de cima. O endereço vem do
// GET /api/pagina-web/acesso (token curto no caminho, nunca a sessão); o servidor manda a
// mesma regra na CSP de cada arquivo (backend/utils/paginaWeb.js).
//
// A única conversa é a ponte de progresso (paginaWebProgresso.js): só a mensagem cuja
// event.source é este iframe, no formato fechado, com os ids declarados na importação. A
// casca nunca responde à página. Quem grava (e não grava na pré-visualização) é quem usa
// o componente, por onItem.
//
// "Abrir em tela cheia" fica DENTRO do IClass (decisão do coordenador): o mesmo iframe passa
// a ocupar a janela (sem recarregar a página), como um diálogo; Esc ou "Sair da tela cheia"
// voltam, e o Tab não sai do diálogo enquanto ele está aberto.

export const PAGINA_WEB_AVISO = 'Material interativo: esta página abre como foi feita, numa área protegida do IClass, sem internet. Ela não vê seus dados.'

// Grava o item da ponte na chave da unidade mostrada (quem chama passa a chave; a
// companheira '<chave>#itens' para seção e atividade), lendo o progresso atual antes, um
// de cada vez. Na pré-visualização não grava nada.
export function usePaginaWebGravacao({ email, preview, onSaved, onError }) {
  const saverRef = useRef(null)
  const callbacks = useRef({ onSaved, onError })
  callbacks.current = { onSaved, onError }
  if (!saverRef.current) {
    saverRef.current = createProgressSaver({
      get: async (who) => ((await api.get(`/api/student/progress?email=${encodeURIComponent(who)}`)) || {}).completedUnits || {},
      post: (who, completedUnits) => api.post('/api/student/progress', { email: who, completedUnits }),
    })
  }
  return useCallback((unitKey, item) => {
    if (preview || !unitKey || !email) return
    saverRef.current(email, unitKey, item)
      .then((saved) => { if (saved && callbacks.current.onSaved) callbacks.current.onSaved() })
      .catch((error) => { if (callbacks.current.onError) callbacks.current.onError(error) })
  }, [email, preview])
}

// "Seções vistas X de Y · Atividades feitas X de Y" (só os ids que a página declarou).
export function PaginaWebResumo({ map, unitKey, items }) {
  if (!items || (!items.secoes.length && !items.atividades.length)) return null
  const summary = itemsSummary(map, unitKey, items)
  const parts = []
  if (summary.secoes.total) parts.push(`Seções vistas: ${summary.secoes.feitas} de ${summary.secoes.total}`)
  if (summary.atividades.total) parts.push(`Atividades feitas: ${summary.atividades.feitas} de ${summary.atividades.total}`)
  return <p className="mt-3 text-xs text-muted" data-testid="pagina-web-resumo">{parts.join(' · ')}</p>
}

// position: fixed fica preso a um ancestral com transform, filtro, perspectiva ou contain,
// ou com uma animação que mexe no transform (a animação de entrada da tela, .app-enter, fica
// valendo depois de terminar): na tela cheia o quadro ficava do tamanho da coluna. Enquanto
// ela vale, esses ancestrais ficam sem isso (com !important, que vence a animação); ao sair,
// volta como estava, menos a animação já terminada (devolver a animação a faria rodar de
// novo, e a tela "entraria" outra vez). O iframe não muda de lugar no DOM (mudar recarregaria
// a página e perderia o que o aluno fez).
const KEEP = true
const CONTAINING_BLOCK_RULES = [
  ['animation-name', (cs) => cs.animationName && cs.animationName !== 'none', 'none', KEEP],
  ['transform', (cs) => cs.transform && cs.transform !== 'none', 'none'],
  ['filter', (cs) => cs.filter && cs.filter !== 'none', 'none'],
  ['backdrop-filter', (cs) => cs.backdropFilter && cs.backdropFilter !== 'none', 'none'],
  ['perspective', (cs) => cs.perspective && cs.perspective !== 'none', 'none'],
  ['will-change', (cs) => /transform|filter|perspective/.test(cs.willChange || ''), 'auto'],
  ['contain', (cs) => /paint|layout|strict|content/.test(cs.contain || ''), 'none'],
  ['container-type', (cs) => cs.containerType && cs.containerType !== 'normal', 'normal'],
]
export function releaseFixedAncestors(node) {
  const changed = []
  if (typeof window === 'undefined' || !window.getComputedStyle) return () => {}
  for (let el = node ? node.parentElement : null; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
    const cs = window.getComputedStyle(el)
    CONTAINING_BLOCK_RULES.forEach(([property, applies, value, keep]) => {
      if (!applies(cs)) return
      if (!keep) changed.push([el, property, el.style.getPropertyValue(property), el.style.getPropertyPriority(property)])
      el.style.setProperty(property, value, 'important')
    })
  }
  return () => changed.reverse().forEach(([el, property, value, priority]) => {
    if (value) el.style.setProperty(property, value, priority)
    else el.style.removeProperty(property)
  })
}

function accessError(error) {
  if (error && error.status === 403) return 'Esta unidade não está liberada para você agora.'
  if (error && error.status === 404) return 'O material interativo desta unidade não foi encontrado.'
  if (error && error.status === 503) return (error.data && error.data.error) || 'O IClass está em manutenção.'
  return 'Não foi possível abrir o material interativo agora.'
}

export default function PaginaWebFrame({ unitKey, title, courseId, studentClass, preview = false, onItem, onLoaded }) {
  const iframeRef = useRef(null)
  const frameBoxRef = useRef(null)
  const closeRef = useRef(null)
  const openerRef = useRef(null)
  const afterRef = useRef(null)
  const gateRef = useRef(null)
  const onItemRef = useRef(onItem)
  const [access, setAccess] = useState({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [fullScreen, setFullScreen] = useState(false)
  const [status, setStatus] = useState('')
  const noticeId = useId()
  const dialogTitleId = useId()

  useEffect(() => { onItemRef.current = onItem }, [onItem])

  // O token curto (10 a 30 min) para esta unidade; "Recarregar" pede outro.
  useEffect(() => {
    let alive = true
    setAccess({ state: 'loading' })
    const params = new URLSearchParams({ unidade: unitKey || '', courseId: courseId || '', studentClass: studentClass || '' })
    api.get(`/api/pagina-web/acesso?${params.toString()}`)
      .then((data) => {
        if (!alive) return
        if (!data || typeof data.url !== 'string' || !data.url.startsWith('/pagina-web/')) { setAccess({ state: 'error', message: accessError(null) }); return }
        gateRef.current = createProgressGate({ secoes: data.secoes, atividades: data.atividades })
        setAccess({ state: 'ready', url: data.url, expiraEm: Number(data.expiraEm) || 0, secoes: data.secoes || [], atividades: data.atividades || [] })
        if (onLoaded) onLoaded({ secoes: data.secoes || [], atividades: data.atividades || [] })
      })
      .catch((error) => { if (alive) setAccess({ state: 'error', message: accessError(error) }) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitKey, courseId, studentClass, attempt])

  // A ponte: só a mensagem deste iframe (event.source), nunca pela origem (a da área
  // protegida é 'null', a mesma de qualquer outra página em sandbox).
  useEffect(() => {
    if (access.state !== 'ready') return undefined
    const onMessage = (event) => {
      const frame = iframeRef.current
      if (!frame || !frame.contentWindow || event.source !== frame.contentWindow) return
      const gate = gateRef.current
      const item = gate ? gate(event.data) : null
      if (!item) return
      if (preview) {
        if (item.tipo !== 'secao-vista') setStatus('Pré-visualização: o progresso não é gravado.')
        return
      }
      if (item.tipo === 'atividade-concluida') setStatus('Atividade registrada no seu progresso.')
      if (item.tipo === 'apostila-concluida') setStatus('Unidade marcada como concluída.')
      if (onItemRef.current) onItemRef.current(item)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [access.state, preview])

  const leaveFullScreen = useCallback(() => {
    setFullScreen(false)
    requestAnimationFrame(() => { if (openerRef.current) openerRef.current.focus() })
  }, [])

  useEffect(() => {
    if (!fullScreen) return undefined
    requestAnimationFrame(() => { if (closeRef.current) closeRef.current.focus() })
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); leaveFullScreen() } }
    window.addEventListener('keydown', onKey)
    const html = document.documentElement
    const previousOverflow = html.style.overflow
    html.style.overflow = 'hidden'
    const restoreAncestors = releaseFixedAncestors(frameBoxRef.current)
    return () => { window.removeEventListener('keydown', onKey); html.style.overflow = previousOverflow; restoreAncestors() }
  }, [fullScreen, leaveFullScreen])

  function reload() {
    setFullScreen(false)
    setStatus('')
    setAttempt((value) => value + 1)
  }

  function skipFrame(event) {
    event.preventDefault()
    if (afterRef.current) afterRef.current.focus()
  }

  // No diálogo de tela cheia o Tab dá a volta: do fim (depois do iframe) para o botão de
  // sair, e do começo para o iframe.
  const focusClose = () => { if (closeRef.current) closeRef.current.focus() }
  const focusFrame = () => { if (iframeRef.current) iframeRef.current.focus() }
  const frameTitle = `Material interativo: ${title || 'unidade'}`

  return (
    <section aria-label={frameTitle} className="space-y-3" data-testid="pagina-web">
      <p id={noticeId} className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text">
        <Puzzle size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 break-words">
          {PAGINA_WEB_AVISO}
          {preview ? ' Na pré-visualização, o que você fizer nela não é gravado.' : ''}
        </span>
      </p>
      {access.state === 'loading' && <p className="text-sm text-muted" role="status">Abrindo o material interativo...</p>}
      {access.state === 'error' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-text">
          <span className="min-w-0 flex-1 break-words">{access.message}</span>
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={reload}>Tentar de novo</Button>
        </div>
      )}
      {access.state === 'ready' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={Maximize2} onClick={(event) => { openerRef.current = event.currentTarget; setFullScreen(true) }} data-testid="pagina-web-tela-cheia">
              Abrir em tela cheia
            </Button>
            <Button size="sm" variant="ghost" icon={RefreshCw} onClick={reload} title="Recarregar a página (também quando ela parar de abrir as partes dela depois de um tempo parada)">Recarregar</Button>
            <a href="#" onClick={skipFrame} className="sr-only focus:not-sr-only focus:rounded focus:px-2 focus:py-1 focus:text-sm focus:underline">Pular o material interativo</a>
          </div>
          <div
            ref={frameBoxRef}
            role={fullScreen ? 'dialog' : undefined}
            aria-modal={fullScreen ? 'true' : undefined}
            aria-labelledby={fullScreen ? dialogTitleId : undefined}
            className={fullScreen ? 'fixed inset-0 z-[60] flex flex-col bg-surface' : 'relative'}
            data-testid="pagina-web-quadro"
          >
            {fullScreen && <span tabIndex={0} onFocus={focusFrame} data-testid="pagina-web-volta-inicio" />}
            {fullScreen && (
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                <h2 id={dialogTitleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-text">{frameTitle}</h2>
                <span className="hidden text-xs text-muted sm:inline">Esc ou Shift+Tab até o botão para sair</span>
                <button ref={closeRef} type="button" onClick={leaveFullScreen} className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 text-sm font-semibold text-text hover:bg-surface-2">
                  <Minimize2 size={16} aria-hidden="true" /> Sair da tela cheia
                </button>
              </div>
            )}
            <iframe
              ref={iframeRef}
              key={access.url}
              src={access.url}
              title={frameTitle}
              aria-describedby={noticeId}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              className={fullScreen ? 'block w-full flex-1 border-0 bg-white' : 'block h-[70vh] min-h-[22rem] w-full rounded-lg border border-border bg-white'}
              data-testid="pagina-web-iframe"
            />
            {fullScreen && <span tabIndex={0} onFocus={focusClose} data-testid="pagina-web-volta-fim" />}
          </div>
          <span ref={afterRef} tabIndex={-1} className="sr-only">Fim do material interativo.</span>
        </>
      )}
      <p role="status" className="sr-only" data-testid="pagina-web-status">{status}</p>
    </section>
  )
}
