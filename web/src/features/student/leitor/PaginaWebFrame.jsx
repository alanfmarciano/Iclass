import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { FileText, Maximize2, Minimize2, Puzzle, RefreshCw } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { api } from '../../../lib/api'
import { announce } from '../../../lib/announce'
import { createProgressGate, createProgressSaver, itemsSummary, mergeProgress } from './paginaWebProgresso'

// Página web da unidade (fase 4, AG9c; decisão de 01/12/2026: "como ela é, isolada"). A
// apostila HTML importada abre aqui, com o programa e o visual dela, num iframe
// sandbox="allow-scripts": origem opaca (sem cookies, sem localStorage, sem pedidos ao
// IClass), sem formulário, sem janela nova e sem mexer na janela de cima. O endereço vem do
// GET /api/pagina-web/acesso (token curto no caminho, nunca a sessão); o servidor manda a
// mesma regra na CSP de cada arquivo (backend/utils/paginaWeb.js).
//
// O QUADRO DE FORA: o iframe da página fica dentro de outro iframe, do próprio IClass
// (srcdoc, sem programa nenhum), cuja política (a meta CSP de wrapperDocument) só deixa
// aquele quadro abrir /pagina-web/<token>/. Quem decide para onde um iframe pode NAVEGAR é a
// página que o contém, e a do leitor deixa o YouTube e o Vimeo da Biblioteca: sem o quadro
// de fora, um location.href = 'https://www.youtube.com/...?dados=...' da página saía para a
// internet. O quadro de fora tem a origem do IClass (sem sandbox) para o iframe da página
// passar no frame-ancestors 'self' do servidor; ele não tem script (default-src 'none') e a
// página, de origem opaca, não alcança nada nele.
//
// A única conversa é a ponte de progresso (paginaWebProgresso.js): só a mensagem cuja
// event.source é o iframe da página (o window.parent dela é o quadro de fora: a casca ouve
// lá e na própria janela), no formato fechado, com os ids declarados na importação. A casca
// nunca responde à página. A gravação usa a mesma fila do "Concluir unidade" do leitor
// (gravarProgresso) e não acontece na pré-visualização.
//
// "Abrir em tela cheia" fica DENTRO do IClass (decisão do coordenador): o mesmo quadro passa
// a ocupar a janela (sem recarregar a página), como um diálogo; Esc ou "Sair da tela cheia"
// voltam, e o Tab não sai do diálogo enquanto ele está aberto.

export const PAGINA_WEB_AVISO = 'Material interativo: esta página abre como foi feita, numa área protegida do IClass, sem internet. Ela não vê seus dados.'
const PAGE_URL = /^\/pagina-web\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\//

// Uma fila só para o progresso do aluno nesta janela: a ponte da página e o "Concluir
// unidade" do leitor leem o mapa atual do servidor antes de cada gravação, um de cada vez
// (o POST substitui o mapa inteiro). change(mapaAtual) -> mapa novo ou null.
const progressQueue = createProgressSaver({
  get: async (email) => ((await api.get(`/api/student/progress?email=${encodeURIComponent(email)}`)) || {}).completedUnits || {},
  post: (email, completedUnits) => api.post('/api/student/progress', { email, completedUnits }),
})
export function gravarProgresso(email, change) {
  return progressQueue(email, change)
}

// O documento do quadro de fora: sem programa, só o iframe da página (o endereço entra
// depois, pela casca, quando ela já ouve as mensagens). base: a pasta da página
// ('http://host/pagina-web/<token>/'), a única coisa que o quadro de dentro pode abrir.
// title: o título do documento do quadro (leitores de tela e o axe pedem um).
export function wrapperDocument(base, title = 'Material interativo') {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; frame-src ${base}`
  const attribute = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">'
    + `<title>${attribute(String(title)).replace(/>/g, '&gt;')}</title>`
    + `<meta http-equiv="Content-Security-Policy" content="${attribute(policy)}"><meta name="referrer" content="no-referrer">`
    + '<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style>'
    + '</head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" data-pagina-web=""></iframe></body></html>'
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

// O botão do leitor que troca entre a página web e a versão em texto da unidade.
export function AlternarPaginaWeb({ textMode, onToggle }) {
  return (
    <Button type="button" size="sm" variant="secondary" icon={textMode ? Puzzle : FileText} onClick={onToggle} data-testid="alternar-pagina-web">
      {textMode ? 'Material interativo' : 'Versão em texto'}
    </Button>
  )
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

// email: quem grava (o aluno); progresso: o mapa de progresso que o leitor já leu (para o
// resumo); onSaved/onError: depois de gravar um item da ponte (o leitor relê o progresso).
export default function PaginaWebFrame({ unitKey, title, courseId, studentClass, email, progresso, preview = false, onSaved, onError }) {
  const wrapperRef = useRef(null)
  const innerRef = useRef(null)
  const frameBoxRef = useRef(null)
  const closeRef = useRef(null)
  const openerRef = useRef(null)
  const afterRef = useRef(null)
  const gateRef = useRef(null)
  const callbacks = useRef({ onSaved, onError })
  callbacks.current = { onSaved, onError }
  const [access, setAccess] = useState({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [innerReady, setInnerReady] = useState(null)
  const [fullScreen, setFullScreen] = useState(false)
  const noticeId = useId()
  const dialogTitleId = useId()
  const frameTitle = `Material interativo: ${title || 'unidade'}`

  // O token curto (10 a 30 min) para esta unidade; "Recarregar" pede outro.
  useEffect(() => {
    let alive = true
    setAccess({ state: 'loading' })
    setInnerReady(null)
    innerRef.current = null
    const params = new URLSearchParams({ unidade: unitKey || '', courseId: courseId || '', studentClass: studentClass || '' })
    api.get(`/api/pagina-web/acesso?${params.toString()}`)
      .then((data) => {
        if (!alive) return
        const match = data && typeof data.url === 'string' ? PAGE_URL.exec(data.url) : null
        if (!match || typeof window === 'undefined') { setAccess({ state: 'error', message: accessError(null) }); return }
        gateRef.current = createProgressGate({ secoes: data.secoes, atividades: data.atividades })
        const origin = window.location.origin
        setAccess({
          state: 'ready',
          url: `${origin}${data.url}`,
          base: new URL(`/pagina-web/${match[1]}/`, origin).href,
          expiraEm: Number(data.expiraEm) || 0,
          secoes: Array.isArray(data.secoes) ? data.secoes : [],
          atividades: Array.isArray(data.atividades) ? data.atividades : [],
        })
      })
      .catch((error) => { if (alive) setAccess({ state: 'error', message: accessError(error) }) })
    return () => { alive = false }
  }, [unitKey, courseId, studentClass, attempt])

  // O quadro de fora carregou (srcdoc): acha o iframe da página dentro dele, dá o título e o
  // endereço. Só então a página começa a carregar, com a casca já ouvindo.
  function onWrapperLoad() {
    const wrapper = wrapperRef.current
    let inner = null
    try { inner = wrapper && wrapper.contentDocument ? wrapper.contentDocument.querySelector('iframe[data-pagina-web]') : null } catch { inner = null }
    if (!inner || access.state !== 'ready' || inner.getAttribute('src')) return
    inner.setAttribute('title', frameTitle)
    innerRef.current = inner
    setInnerReady({ url: access.url, inner })
    inner.setAttribute('src', access.url)
  }

  // A ponte: só a mensagem do iframe da página (event.source), nunca pela origem (a da área
  // protegida é 'null', a mesma de qualquer outra página em sandbox). O window.parent da
  // página é o quadro de fora; quem usa window.top chega na janela da casca.
  useEffect(() => {
    if (!innerReady) return undefined
    const { inner } = innerReady
    const wrapperWindow = wrapperRef.current && wrapperRef.current.contentWindow
    const onMessage = (event) => {
      if (!inner.contentWindow || event.source !== inner.contentWindow) return
      const gate = gateRef.current
      const item = gate ? gate(event.data) : null
      if (!item) return
      if (preview) {
        if (item.tipo !== 'secao-vista') announce('Pré-visualização: o progresso não é gravado.')
        return
      }
      // Pelo anunciador único (lib/announce.js, contrato M-ANUNCIO): a mesma frase, numa
      // segunda atividade concluída, é lida de novo.
      if (item.tipo === 'atividade-concluida') announce('Atividade registrada no seu progresso.')
      if (item.tipo === 'apostila-concluida') announce('Unidade marcada como concluída.')
      if (!email || !unitKey) return
      // A chave é sempre a da unidade mostrada, nunca uma da mensagem.
      gravarProgresso(email, (map) => mergeProgress(map, unitKey, item))
        .then((saved) => { if (saved && callbacks.current.onSaved) callbacks.current.onSaved() })
        .catch((error) => { if (callbacks.current.onError) callbacks.current.onError(error) })
    }
    const targets = [window, wrapperWindow].filter((target, index, list) => target && list.indexOf(target) === index)
    targets.forEach((target) => target.addEventListener('message', onMessage))
    return () => targets.forEach((target) => { try { target.removeEventListener('message', onMessage) } catch { /* quadro já fechado */ } })
  }, [innerReady, preview, email, unitKey])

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
    setAttempt((value) => value + 1)
  }

  function skipFrame(event) {
    event.preventDefault()
    if (afterRef.current) afterRef.current.focus()
  }

  // No diálogo de tela cheia o Tab dá a volta: do fim (depois do quadro) para o botão de
  // sair, e do começo para o quadro.
  const focusClose = () => { if (closeRef.current) closeRef.current.focus() }
  const focusFrame = () => { if (wrapperRef.current) wrapperRef.current.focus() }
  const items = access.state === 'ready' ? { secoes: access.secoes, atividades: access.atividades } : null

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
            {fullScreen && <span tabIndex={0} onFocus={focusFrame} className="sr-only" data-testid="pagina-web-volta-inicio">Ir para o material interativo</span>}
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
              ref={wrapperRef}
              key={access.url}
              srcDoc={wrapperDocument(access.base, frameTitle)}
              onLoad={onWrapperLoad}
              title={frameTitle}
              aria-describedby={noticeId}
              referrerPolicy="no-referrer"
              className={fullScreen ? 'block w-full flex-1 border-0 bg-white' : 'block h-[70vh] min-h-[22rem] w-full rounded-lg border border-border bg-white'}
              data-testid="pagina-web-iframe"
            />
            {fullScreen && <span tabIndex={0} onFocus={focusClose} className="sr-only" data-testid="pagina-web-volta-fim">Voltar ao botão Sair da tela cheia</span>}
          </div>
          <span ref={afterRef} tabIndex={-1} className="sr-only">Fim do material interativo.</span>
        </>
      )}
      <PaginaWebResumo map={progresso} unitKey={unitKey} items={items} />
    </section>
  )
}
