import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { announce } from '../../lib/announce'
import { plural } from '../../lib/plural'
import { matchesSearch, normalizeSearch, searchTerms } from '../../lib/textSearch'
import { cn } from '../../lib/cn'
import { closeFloatingMenus } from '../../lib/floatingMenus'

// Paleta Ctrl+K do painel (fase 4, B5 = G4-S3; UXI-13, decisão D6 e contrato C15 do G4).
//
// O professor achava as telas só pelo menu de dois níveis (e, dentro da turma, o grupo
// "Instituição" recolhido). Agora Ctrl+K (Cmd+K no Mac), ou a lupa do topo, abre a caixa
// "Ir para uma tela": digitar parte do nome filtra os destinos do menu (adminNav.js, os mesmos
// do menu lateral e do Lumen, com a permissão da conta), as setas escolhem e o Enter abre.
//
//   const palette = useCommandPalette({ pathname })      // na casca do painel (AppShell)
//   <button type="button" {...palette.triggerProps}><Search /></button>
//   <CommandPalette open={palette.open} onClose={palette.closePalette} groups={adminNavGroups(auth)} />
//
// Regras:
// - Ctrl+K e Cmd+K valem em todo o painel, também dentro de um campo (contrato C15). O campo
//   que precisa do atalho para si marca data-ctrl-k="local" (nele ou num contêiner acima): a
//   paleta deixa a tecla para ele. A tecla que a tela já tratou (preventDefault) também fica
//   com ela. Com Alt (o AltGr do Windows manda Ctrl+Alt) ou Shift, não é o atalho. Com outra
//   janela aberta por cima (diálogo, menu "Todos os módulos" do Lumen), o atalho não abre a
//   paleta: a janela de cima é que manda no teclado. Aberta, Ctrl+K de novo fecha. Os menus
//   suspensos do topo (menu da conta, lista do sino) não seguram o atalho: abrir a paleta os
//   fecha (lib/floatingMenus.js), e o foco que estava dentro deles volta ao botão de cada um
//   (é para lá que a paleta o devolve ao fechar). Exceção: o Endereço da sala (/endereco) é
//   tela cheia fora do AppShell (projetada para a turma): ali não há paleta nem lupa, e o
//   Ctrl+K fica com o navegador;
// - combobox ARIA (padrão da WAI-ARIA "combobox com listbox"): o foco fica no campo, a
//   opção ativa vem por aria-activedescendant e aria-selected, a lista tem role="listbox".
//   A primeira opção já vem ativa (Enter abre o melhor resultado). Setas dão a volta na
//   lista; Enter abre; Esc fecha; Tab fica dentro da caixa (campo e "Fechar");
// - busca só pelo textSearch (contrato C1 do P5): sem acento e com todas as palavras do termo
//   no nome da tela ou no nome do grupo do menu ("alunos gestao" acha "Alunos da turma"). A
//   ordem: o nome que começa com o termo, depois o que tem cada palavra no começo de uma
//   palavra do nome, depois o que tem o termo no meio, depois o resto; no empate, a ordem do
//   menu. Sem termo, todas as telas na ordem do menu;
// - quantas telas foram achadas é lido pelo anunciador único (announce, contrato M-ANUNCIO)
//   quando a pessoa para de digitar (COUNT_ANNOUNCE_DELAY_MS), com o plural do plural.js;
// - escolher uma tela navega, e a caixa fecha com a troca de tela, sem mexer no foco: ele
//   vai para o título da tela nova (useRouteFocus). O mesmo vale para trocar de tela por
//   fora (voltar do navegador). Se a guarda de mudanças não salvas segurar a navegação, a
//   caixa fica aberta por baixo do diálogo da guarda. Esc, o "Fechar", o fundo escurecido ou
//   escolher a tela que já está aberta fecham e devolvem o foco a quem estava com ele antes
//   de abrir (ou à lupa do topo).
// Depois da J1, o B16 acrescenta a busca no servidor (alunos, turmas, provas, apostilas).

export const PALETTE_TITLE = 'Ir para uma tela'
export const PALETTE_KEYSHORTCUTS = 'Control+K Meta+K'
// Marca do campo que fica com o Ctrl+K (contrato C15 do G4).
export const LOCAL_SHORTCUT_ATTRIBUTE = 'data-ctrl-k'
export const LOCAL_SHORTCUT_SELECTOR = `[${LOCAL_SHORTCUT_ATTRIBUTE}="local"]`
// Espera depois da última tecla para ler a contagem (o leitor de tela não fala a cada letra).
export const COUNT_ANNOUNCE_DELAY_MS = 400
// Marca da própria paleta (para ela não contar como "outra janela aberta").
const PALETTE_ATTRIBUTE = 'data-paleta-telas'

function isApplePlatform() {
  if (typeof navigator === 'undefined') return false
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || ''
  return /mac|iphone|ipad|ipod/i.test(platform)
}

// O atalho como aparece na tela: "⌘K" no Mac, "Ctrl+K" no resto.
export function paletteShortcutText() {
  return isApplePlatform() ? '⌘K' : 'Ctrl+K'
}

// Ctrl+K ou Cmd+K, sem Alt nem Shift (maiúscula com Caps Lock vale).
export function isPaletteShortcut(event) {
  if (!event || event.altKey || event.shiftKey) return false
  if (!event.ctrlKey && !event.metaKey) return false
  return typeof event.key === 'string' && event.key.toLowerCase() === 'k'
}

// O elemento (ou um contêiner acima dele) pediu o Ctrl+K para si.
export function wantsLocalShortcut(target) {
  return !!(target && typeof target.closest === 'function' && target.closest(LOCAL_SHORTCUT_SELECTOR))
}

// Outra janela modal aberta (Modal, ConfirmDialog, menu completo do Lumen), fora a paleta.
function otherModalOpen() {
  if (typeof document === 'undefined') return false
  return [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.hasAttribute(PALETTE_ATTRIBUTE))
}

// Os destinos da paleta: os itens dos grupos do menu (adminNavGroups), na ordem do menu e sem
// repetir caminho. group: o nome do grupo, quando não é o próprio nome da tela ("Ajuda").
export function paletteDestinations(groups) {
  const seen = new Set()
  const list = []
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const item of Array.isArray(group && group.items) ? group.items : []) {
      if (!item || typeof item.to !== 'string' || !item.text || seen.has(item.to)) continue
      seen.add(item.to)
      const groupLabel = group.label && group.label !== item.text ? group.label : ''
      list.push({ key: item.to, to: item.to, text: item.text, group: groupLabel, icon: item.icon || null })
    }
  }
  return list
}

// Palavras do nome já sem acento ("Privacidade (LGPD)" -> privacidade, lgpd).
function nameWords(text) {
  return normalizeSearch(text).split(/[^a-z0-9]+/).filter(Boolean)
}

function matchRank(item, phrase, words) {
  const name = normalizeSearch(item.text)
  if (name.startsWith(phrase)) return 0
  const parts = nameWords(item.text)
  if (words.every((word) => parts.some((part) => part.startsWith(word)))) return 1
  if (name.includes(phrase)) return 2
  return 3
}

// Os destinos que casam com o termo (textSearch), do melhor para o pior; sem termo, todos.
export function filterDestinations(destinations, query) {
  const list = Array.isArray(destinations) ? destinations : []
  const words = searchTerms(query)
  if (!words.length) return list
  const phrase = normalizeSearch(query)
  return list
    .map((item, order) => ({ item, order }))
    .filter(({ item }) => matchesSearch([item.text, item.group], query))
    .map((entry) => ({ ...entry, rank: matchRank(entry.item, phrase, words) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(({ item }) => item)
}

export function resultsMessage(count) {
  return plural(count, 'tela encontrada', 'telas encontradas', { zero: 'Nenhuma tela encontrada' })
}

// O nome lido pelo leitor de tela: a tela e o grupo do menu ("Alunos da turma, Gestão").
export function optionLabel(item) {
  return item.group ? `${item.text}, ${item.group}` : item.text
}

function cleanPath(path) {
  const value = String(path || '').split(/[?#]/)[0].replace(/\/+$/, '')
  return value || '/'
}

function canReceiveFocus(el) {
  return !!(el && el.isConnected && typeof el.focus === 'function' && !el.closest('[inert], [aria-hidden="true"], [hidden]'))
}

// Estado da paleta e o atalho de teclado, para a casca do painel. pathname: a tela aberta
// (trocar de tela fecha a paleta). enabled: false desliga o atalho.
export function useCommandPalette({ pathname = '', enabled = true } = {}) {
  const [state, setState] = useState({ open: false, path: pathname })
  // A paleta aberta vale só para a tela em que foi aberta: trocou de tela (voltar do
  // navegador), ela já sai fechada nesta renderização.
  if (state.open && state.path !== pathname) setState({ open: false, path: pathname })
  const open = state.open && state.path === pathname
  const openRef = useRef(open)
  const triggerRef = useRef(null)
  const returnFocusRef = useRef(null)
  const restoreRef = useRef(true)
  const openedPathRef = useRef(pathname)
  const wasOpenRef = useRef(false)

  useEffect(() => { openRef.current = open }, [open])

  const openPalette = useCallback(() => {
    // Fecha antes os menus suspensos do topo: o foco que estava num item deles já volta ao
    // botão do menu, e é esse botão que a paleta guarda para devolver o foco.
    closeFloatingMenus()
    const active = typeof document !== 'undefined' ? document.activeElement : null
    returnFocusRef.current = active && active !== document.body && active !== document.documentElement ? active : null
    restoreRef.current = true
    openedPathRef.current = pathname
    openRef.current = true
    setState({ open: true, path: pathname })
  }, [pathname])

  // restoreFocus: false fecha sem devolver o foco (quem chama cuida dele). Escolher outra tela
  // nem chama: a caixa fecha com a troca de tela, logo acima.
  const closePalette = useCallback(({ restoreFocus = true } = {}) => {
    restoreRef.current = restoreFocus !== false
    openRef.current = false
    setState((current) => (current.open ? { ...current, open: false } : current))
  }, [])

  // Fechou: devolve o foco a quem estava com ele antes de abrir (ou à lupa do topo), se a
  // tela continua a mesma.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true
      return
    }
    if (!wasOpenRef.current) return
    wasOpenRef.current = false
    const restore = restoreRef.current && openedPathRef.current === pathname
    restoreRef.current = true
    if (!restore) return
    const target = [returnFocusRef.current, triggerRef.current].find(canReceiveFocus)
    if (target) target.focus()
  }, [open, pathname])

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || !isPaletteShortcut(event)) return
      if (wantsLocalShortcut(event.target)) return
      if (!openRef.current && otherModalOpen()) return
      event.preventDefault()
      // Tecla segurada: não fica abrindo e fechando.
      if (event.repeat) return
      if (openRef.current) closePalette()
      else openPalette()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled, openPalette, closePalette])

  // Propriedades do botão que abre (a lupa do topo, nos dois visuais).
  const triggerProps = useMemo(() => {
    const shortcut = paletteShortcutText()
    return {
      ref: triggerRef,
      onClick: () => openPalette(),
      'aria-label': PALETTE_TITLE,
      'aria-haspopup': 'dialog',
      'aria-keyshortcuts': PALETTE_KEYSHORTCUTS,
      title: `${PALETTE_TITLE} (${shortcut})`,
    }
  }, [openPalette])

  return { open, openPalette, closePalette, triggerProps }
}

// A caixa "Ir para uma tela". groups: os grupos do menu da conta (adminNavGroups).
export function CommandPalette({ open, onClose, groups }) {
  if (!open || typeof document === 'undefined') return null
  return createPortal(<PaletteDialog onClose={onClose} groups={groups} />, document.body)
}

function PaletteDialog({ onClose, groups }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const baseId = `paleta-${useId().replace(/:/g, '')}`
  const titleId = `${baseId}-titulo`
  const hintId = `${baseId}-dica`
  const listId = `${baseId}-lista`
  const optionId = (index) => `${baseId}-opcao-${index}`
  const inputRef = useRef(null)
  const closeRef = useRef(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const destinations = useMemo(() => paletteDestinations(groups), [groups])
  const results = useMemo(() => filterDestinations(destinations, query), [destinations, query])
  const activeIndex = results.length ? Math.min(Math.max(active, 0), results.length - 1) : -1
  const expanded = results.length > 0
  const shortcut = paletteShortcutText()
  const typedRef = useRef(false)

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus()
  }, [])

  // A contagem é lida quando a pessoa para de digitar (não na abertura: aí o leitor de tela
  // já lê o nome da caixa, o campo e a primeira tela).
  useEffect(() => {
    if (!typedRef.current) return undefined
    const timer = setTimeout(() => announce(resultsMessage(results.length)), COUNT_ANNOUNCE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [query, results.length])

  // A opção ativa fica à vista na lista que rola.
  useEffect(() => {
    if (activeIndex < 0 || typeof document === 'undefined') return
    const el = document.getElementById(`${baseId}-opcao-${activeIndex}`)
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, results, baseId])

  // A tela que já está aberta só fecha a caixa (o foco volta para quem o tinha). Outra tela: a
  // caixa fecha sozinha quando a tela troca (useCommandPalette), e o foco vai para o título da
  // tela nova. Uma navegação segurada pela guarda de mudanças não salvas (useBlocker, como na
  // Correção) deixa a caixa aberta por baixo do diálogo da guarda: "Continuar aqui" volta para
  // o campo da paleta, em vez de deixar o foco perdido na página.
  function choose(item) {
    if (!item) return
    if (cleanPath(pathname) === cleanPath(item.to)) onClose()
    else navigate(item.to)
  }

  function onInputChange(event) {
    typedRef.current = true
    setQuery(event.target.value)
    setActive(0)
  }

  function onInputKeyDown(event) {
    if (event.nativeEvent && event.nativeEvent.isComposing) return
    const count = results.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!count) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((activeIndex + step + count) % count)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(results[activeIndex])
    }
  }

  // Esc fecha de qualquer ponto da caixa; Tab e Shift+Tab ficam entre o campo e o "Fechar".
  function onDialogKeyDown(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab') return
    const items = [inputRef.current, closeRef.current].filter(Boolean)
    if (!items.length) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement)
    const next = event.shiftKey ? items[(index - 1 + items.length) % items.length] : items[(index + 1) % items.length]
    next.focus()
  }

  return (
    <div className="fixed inset-0 z-[9998] flex items-start justify-center px-3 pb-3 pt-[8vh] sm:px-6 sm:pb-6 sm:pt-[12vh]">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" aria-hidden="true" onClick={() => onClose()} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-paleta-telas=""
        onKeyDown={onDialogKeyDown}
        className="relative flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border bg-surface text-text shadow-lg"
      >
        <h2 id={titleId} className="sr-only">{PALETTE_TITLE}</h2>
        <p id={hintId} className="sr-only">Digite parte do nome da tela. As setas escolhem, Enter abre e Esc fecha.</p>
        <div className="flex items-center gap-2 border-b border-border py-1 pl-4 pr-2">
          <Search size={18} aria-hidden="true" className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Nome da tela"
            aria-describedby={hintId}
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Digite o nome da tela"
            value={query}
            onChange={onInputChange}
            onKeyDown={onInputKeyDown}
            className="h-12 min-w-0 flex-1 rounded-md bg-transparent px-1 text-base text-text placeholder:text-muted"
          />
          <button ref={closeRef} type="button" onClick={() => onClose()} aria-label="Fechar" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {expanded ? (
          <ul id={listId} role="listbox" aria-label="Telas" className="min-h-0 flex-1 overflow-y-auto p-2">
            {results.map((item, index) => {
              const isActive = index === activeIndex
              const Icon = item.icon
              return (
                <li
                  key={item.key}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isActive}
                  aria-label={optionLabel(item)}
                  // Mover o mouse sobre a opção a torna ativa: uma marca só na lista (sem um
                  // "hover" à parte, que deixava duas linhas marcadas com o mouse parado).
                  onMouseMove={() => { if (!isActive) setActive(index) }}
                  // O clique não tira o foco do campo (o leitor de tela continua no combobox).
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  className={cn('flex min-h-[2.75rem] cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm', isActive && 'bg-primary-soft font-semibold')}
                >
                  {Icon && <Icon size={17} aria-hidden="true" className="shrink-0 text-muted" />}
                  <span className="min-w-0 flex-1 truncate">{item.text}</span>
                  {item.group && <span className="max-w-[45%] shrink-0 truncate text-xs font-normal text-muted">{item.group}</span>}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-sm text-muted">Nenhuma tela com esse nome. Confira a palavra ou procure no menu.</p>
        )}
        {/* Dica de teclado para quem enxerga (o leitor de tela lê a do aria-describedby). */}
        <div aria-hidden="true" className="hidden flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted sm:flex">
          <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> escolher</span>
          <span><Kbd>Enter</Kbd> abrir</span>
          <span><Kbd>Esc</Kbd> fechar</span>
          <span className="ml-auto"><Kbd>{shortcut}</Kbd> abre de qualquer tela</span>
        </div>
      </div>
    </div>
  )
}

function Kbd({ children }) {
  return <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-sans text-xs text-text">{children}</kbd>
}
