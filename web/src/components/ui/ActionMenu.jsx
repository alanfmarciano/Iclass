import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { ChevronDown, MoreHorizontal } from 'lucide-react'
import { cn } from '../../lib/cn'
import { normalizeSearch } from '../../lib/textSearch'

// Menu de ações (fase 4, AG14; contrato C14 do G4: UXI-19, UXI-06, UXI-20). É o menu de
// ações por linha das tabelas (Monitor, Alunos) e o "Mais ações" das barras; nasceu do
// MonitorRowMenu da fase 3, que vai reexportar este quando a trilha C fizer o Monitor enxuto.
//
//   <ActionMenu label="Ações de Ana Souza" items={[
//     { id: 'tempo', label: 'Dar mais tempo', icon: Clock, onSelect: () => abrirTempo(aluno) },
//     { id: 'ficha', label: 'Abrir a ficha', to: `/alunos/${aluno.id}` },
//     { type: 'separator', id: 'sep' },
//     { id: 'tirar', label: 'Tirar da prova', tone: 'danger', onSelect: tirar, disabled: !podeTirar },
//   ]} />
//   <ActionMenu label="Mais ações" showLabel items={...} />
//
// Teclado e leitor de tela (padrão "menu button" da WAI-ARIA):
// - o botão tem aria-haspopup="menu", aria-expanded e, aberto, aria-controls; sem
//   showLabel ele é só o ícone, com o label como nome (aria-label e title); com showLabel
//   o texto aparece e é o nome; no celular (abaixo de sm) ele tem 44 px de altura;
// - Enter, Espaço, clique ou seta para baixo abrem com o foco no primeiro item; seta para
//   cima abre no último;
// - dentro do menu: setas andam (dando a volta), Home e End vão às pontas, uma letra vai
//   ao próximo item que começa com ela (sem diferenciar acento), Enter ou Espaço escolhem
//   (também nos itens que são link);
// - Esc fecha e devolve o foco ao botão; Tab (e Shift+Tab) fecha e leva o foco ao próximo
//   (ou ao anterior) depois do botão, dando a volta dentro de um diálogo; clicar fora
//   fecha sem mexer no foco;
// - escolher um item fecha o menu, devolve o foco ao botão e depois chama onSelect (um
//   diálogo aberto por ele devolve o foco ao botão quando fechar); item com `to` é um link
//   do roteador e item com `href`, um link comum;
// - item desligado (disabled) continua na lista para o leitor de tela (aria-disabled), mas
//   não faz nada; separador ({ type: 'separator' }) só separa;
// - sem itens, o botão não aparece.
// O menu é desenhado em document.body (portal; dentro de um diálogo, no próprio diálogo,
// para o aria-modal não escondê-lo do leitor de tela) com posição fixa junto ao botão e
// acima do diálogo: a tabela que rola de lado não corta o menu, e o .app-enter (transform)
// não o tira do lugar. Perto do fim da tela ele abre para cima; rolar a página leva o menu
// junto, e ele fecha quando o botão sai da tela. Sem medidas (testes), fica logo abaixo do
// botão, sem portal.

const MENU_ITEM_SELECTOR = '[role="menuitem"]'
const ITEM_HEIGHT = 44

// Onde o menu é desenhado: no diálogo que contém o botão (o aria-modal esconde do leitor de
// tela o que fica fora dele) ou no <body>.
function portalTarget(button) {
  return button?.closest?.('[role="dialog"], [role="alertdialog"]') || document.body
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable=""], [contenteditable="true"]'

function isTabbable(el) {
  if (el.disabled || (el.tagName === 'INPUT' && el.type === 'hidden')) return false
  const tabindex = el.getAttribute('tabindex')
  if (tabindex !== null && Number(tabindex) < 0) return false
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  const style = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(el) : null
  return !style || (style.display !== 'none' && style.visibility !== 'hidden')
}

// Foco no próximo (ou no anterior) elemento da ordem do Tab a partir do botão; dentro de um
// diálogo, dá a volta dentro dele. Sem outro elemento, o foco fica no botão.
function focusNextFrom(button, direction) {
  if (!button) return
  const root = portalTarget(button)
  const list = [...root.querySelectorAll(TABBABLE)].filter((el) => el === button || (isTabbable(el) && !el.closest('[role="menu"]')))
  const index = list.indexOf(button)
  const inDialog = root !== document.body
  let next = list[index + direction]
  if (!next && inDialog) next = direction > 0 ? list[0] : list[list.length - 1]
  ;(next || button).focus()
}

function isSeparator(item) {
  return item && item.type === 'separator'
}

export function ActionMenu({
  label,
  items,
  showLabel = false,
  icon,
  align = 'end',
  size = 'md',
  disabled = false,
  className,
  buttonClassName,
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState(null)
  const buttonRef = useRef(null)
  const menuRef = useRef(null)
  const focusOnOpenRef = useRef('first')
  const baseId = useId()
  const menuId = `${baseId}-menu`
  const buttonId = `${baseId}-botao`

  const list = (items || []).filter(Boolean).filter((item, index, all) => {
    if (!isSeparator(item)) return true
    // Separador só entre dois itens: nada de separador na ponta ou repetido.
    const before = all.slice(0, index).some((other) => !isSeparator(other))
    const next = all[index + 1]
    return before && next && !isSeparator(next)
  })
  const actions = list.filter((item) => !isSeparator(item))

  const menuEntries = useCallback(() => [...(menuRef.current?.querySelectorAll(MENU_ITEM_SELECTOR) || [])], [])

  // Posição fixa do menu junto ao botão; null sem medidas (testes), false com o botão
  // fora da tela.
  const menuPosition = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect()
    const height = window.innerHeight || 0
    const width = window.innerWidth || 0
    if (!rect || !height || !width || (!rect.width && !rect.height)) return null
    if (rect.bottom < 0 || rect.top > height) return false
    const count = Math.max(1, actions.length)
    const upward = rect.bottom + ITEM_HEIGHT * count + 16 > height && rect.top > height / 2
    const horizontal = align === 'start'
      ? { left: Math.min(Math.max(8, rect.left), Math.max(8, width - 220)) }
      : { right: Math.min(Math.max(8, width - rect.right), Math.max(8, width - 220)) }
    return {
      ...horizontal,
      ...(upward
        ? { bottom: Math.min(Math.max(8, height - rect.top + 4), Math.max(8, height - 56)) }
        : { top: Math.min(Math.max(8, rect.bottom + 4), Math.max(8, height - 56)) }),
      maxHeight: Math.max(120, (upward ? rect.top : height - rect.bottom) - 16),
      maxWidth: Math.max(160, width - 16),
      overflowY: 'auto',
    }
  }, [actions.length, align])

  const close = useCallback((returnFocus = true) => {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }, [])

  // Ao abrir: foco no primeiro (ou no último) item, sem rolar a página.
  useLayoutEffect(() => {
    if (!open) return
    const entries = menuEntries()
    const target = focusOnOpenRef.current === 'last' ? entries[entries.length - 1] : entries[0]
    target?.focus({ preventScroll: true })
  }, [open, menuEntries])

  useEffect(() => {
    if (!open) return undefined
    function onPointer(event) {
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return
      setOpen(false)
    }
    function onMove() {
      const next = menuPosition()
      if (next === false) setOpen(false)
      else setPosition(next)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('touchstart', onPointer)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('touchstart', onPointer)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open, menuPosition])

  // O botão saiu da tela (a linha da tabela sumiu, a lista mudou): o menu fecha.
  useEffect(() => {
    if (open && actions.length === 0) setOpen(false)
  }, [open, actions.length])

  if (actions.length === 0) return null

  function openMenu(focus = 'first') {
    if (disabled) return
    focusOnOpenRef.current = focus
    const next = menuPosition()
    setPosition(next || null)
    setOpen(true)
  }

  function onButtonClick() {
    if (open) close(false)
    else openMenu('first')
  }

  function onButtonKeyDown(event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); openMenu('first') }
    else if (event.key === 'ArrowUp') { event.preventDefault(); openMenu('last') }
  }

  function moveFocus(event, pick) {
    event.preventDefault()
    const entries = menuEntries()
    if (!entries.length) return
    const index = entries.indexOf(document.activeElement)
    entries[pick(index, entries.length)]?.focus({ preventScroll: true })
  }

  function typeAhead(char) {
    const entries = menuEntries()
    if (!entries.length) return
    const wanted = normalizeSearch(char)
    const start = entries.indexOf(document.activeElement)
    for (let step = 1; step <= entries.length; step += 1) {
      const entry = entries[(start + step + entries.length) % entries.length]
      if (wanted && normalizeSearch(entry.textContent).startsWith(wanted)) {
        entry.focus({ preventScroll: true })
        return
      }
    }
  }

  function onMenuKeyDown(event) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true) }
    else if (event.key === 'ArrowDown') moveFocus(event, (index, length) => (index + 1) % length)
    else if (event.key === 'ArrowUp') moveFocus(event, (index, length) => (index - 1 + length) % length)
    else if (event.key === 'Home' || event.key === 'PageUp') moveFocus(event, () => 0)
    else if (event.key === 'End' || event.key === 'PageDown') moveFocus(event, (index, length) => length - 1)
    else if (event.key === ' ' || event.key === 'Spacebar') {
      // Espaço escolhe também os itens que são link (to/href): o <a> não age com Espaço e o
      // navegador rolaria a página (o botão sairia da tela, o menu fecharia e o foco iria
      // para o <body>). O <button> já age sozinho com Espaço (ao soltar a tecla).
      const entry = event.target?.closest?.(MENU_ITEM_SELECTOR)
      if (entry && entry.tagName !== 'BUTTON') {
        event.preventDefault()
        entry.click()
      } else if (!entry) {
        event.preventDefault()
      }
    } else if (event.key === 'Tab') {
      // Fecha e segue a ordem do Tab a partir do botão, como se o menu não estivesse lá (ele
      // fica no fim do <body>). Feito aqui, e não pelo navegador, para valer igual em todos
      // eles e não brigar com a volta do Tab dentro de um diálogo.
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      focusNextFrom(buttonRef.current, event.shiftKey ? -1 : 1)
    } else if (event.key.length === 1 && /\S/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      typeAhead(event.key)
    }
  }

  // Foco que sai do menu para outro lugar da página (leitor de tela, clique em campo): fecha.
  function onMenuBlur(event) {
    const next = event.relatedTarget
    if (!next) return
    if (menuRef.current?.contains(next) || buttonRef.current?.contains(next)) return
    setOpen(false)
  }

  function choose(event, item) {
    if (item.disabled) {
      event.preventDefault()
      return
    }
    close(true)
    item.onSelect?.()
  }

  function renderItem(item, index) {
    if (isSeparator(item)) return <div key={item.id || `sep-${index}`} role="separator" className="my-1 h-px bg-border" />
    const Icon = item.icon
    const common = {
      role: 'menuitem',
      tabIndex: -1,
      'aria-disabled': item.disabled ? 'true' : undefined,
      title: item.description || undefined,
      className: cn(
        'flex min-h-[44px] w-full items-center gap-2 px-3 py-2 text-left text-sm sm:min-h-[36px]',
        item.disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-surface-2 focus:bg-surface-2',
        item.tone === 'danger' ? 'text-danger' : 'text-text',
      ),
      onClick: (event) => choose(event, item),
    }
    const content = (
      <>
        {Icon && <Icon size={16} aria-hidden="true" className="shrink-0" />}
        <span className="min-w-0 break-words">{item.label}</span>
      </>
    )
    const key = item.id || `item-${index}`
    if (item.to && !item.disabled) return <Link key={key} to={item.to} {...common}>{content}</Link>
    if (item.href && !item.disabled) return <a key={key} href={item.href} download={item.download} target={item.target} rel={item.target === '_blank' ? 'noopener noreferrer' : undefined} {...common}>{content}</a>
    return <button key={key} type="button" {...common}>{content}</button>
  }

  const menu = open ? (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-labelledby={buttonId}
      onKeyDown={onMenuKeyDown}
      onBlur={onMenuBlur}
      style={position ? { position: 'fixed', ...position } : undefined}
      className={cn(
        'z-[9999] min-w-[13rem] rounded-md border border-border bg-surface py-1 shadow-lg',
        !position && cn('absolute mt-1', align === 'start' ? 'left-0' : 'right-0'),
      )}
    >
      {list.map(renderItem)}
    </div>
  ) : null

  const TriggerIcon = icon || (showLabel ? null : MoreHorizontal)

  return (
    <div className={cn('relative inline-flex', className)}>
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        aria-label={showLabel ? undefined : label}
        title={showLabel ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={onButtonClick}
        onKeyDown={onButtonKeyDown}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-md border border-border text-muted hover:bg-surface-2 hover:text-text disabled:cursor-not-allowed disabled:opacity-50',
          showLabel
            ? (size === 'sm' ? 'min-h-[44px] px-2.5 text-xs font-medium sm:min-h-[32px]' : 'min-h-[44px] px-3 text-sm font-medium sm:min-h-[38px]')
            : (size === 'sm' ? 'h-11 w-11 sm:h-8 sm:w-8' : 'h-11 w-11 sm:h-9 sm:w-9'),
          buttonClassName,
        )}
      >
        {TriggerIcon && <TriggerIcon size={16} aria-hidden="true" className="shrink-0" />}
        {showLabel && <span>{label}</span>}
        {showLabel && <ChevronDown size={14} aria-hidden="true" className="shrink-0" />}
      </button>
      {menu && (position && typeof document !== 'undefined' ? createPortal(menu, portalTarget(buttonRef.current)) : menu)}
    </div>
  )
}

export default ActionMenu
