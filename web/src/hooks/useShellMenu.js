import { useCallback, useEffect, useRef, useState } from 'react'

// Menu das cascas no celular (fase 4, B1 = G2-S5; decisão D9b do G2; ACS-18 e ACS-X1).
//
// Antes, o botão "Menu" do painel e do portal do aluno (visual padrão) não dizia se o menu
// estava aberto, o foco ficava no botão ao abrir (o Tab seguia para o tema, Sair e a página,
// porque a gaveta vem antes no DOM) e o Esc não fechava. E o estado "aberto" era lido da
// largura uma vez só: quem abria a janela estreita e alargava ficava com o menu lateral à
// vista, mas inerte. Este hook é o comportamento comum às três cascas (AppShell, StudentShell
// e LumenShell):
//
//   const isDesktop = useMediaQuery(MEDIA_DESKTOP)
//   const menu = useShellMenu({ pathname, isDesktop })
//   <button aria-label="Menu" onClick={menu.toggleMenu} {...menu.triggerProps}>   // aria-controls = SHELL_MENU_ID
//   <aside id={SHELL_MENU_ID} ref={menu.panelRef} inert={!isDesktop && !menu.open ? '' : undefined}>
//
// - open: a gaveta (ou o painel "Todos os módulos" do Lumen) está aberta por cima da página.
//   isDesktop diz que o menu está fixo na lateral agora: aí open é sempre false (não há gaveta
//   para abrir). O Lumen não passa isDesktop: o painel dele é sempre uma camada;
// - triggerProps: aria-expanded e aria-controls (panelId, padrão SHELL_MENU_ID) para o botão
//   que abre;
// - ao abrir, o foco vai para o primeiro link do menu (ou o primeiro controle, ou o próprio
//   painel); o Tab e o Shift+Tab dão a volta dentro do painel (foco preso);
// - Esc fecha e devolve o foco a quem abriu (o botão Menu, o "Mais"); closeMenu() faz o mesmo
//   (fundo escurecido, botão Fechar); closeMenu({ restoreFocus: false }) fecha sem mexer no
//   foco (link do menu: a troca de página leva o foco ao título, useRouteFocus). Com uma
//   janela aberta por cima do menu (a guarda de anotação não salva do "Sair"), o Esc e o Tab
//   ficam com ela;
// - trocar de página (pathname) ou de largura (isDesktop) fecha na mesma renderização, sem
//   passar por um quadro com a gaveta aberta: o menu nunca fica inerte depois de alargar a
//   janela nem aberto por cima da página depois de estreitar.

// id do menu lateral das cascas do visual padrão (aria-controls do botão Menu).
export const SHELL_MENU_ID = 'menu-principal'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function isRendered(el) {
  return typeof el.getClientRects === 'function' && el.getClientRects().length > 0
}

// Controles que recebem o Tab dentro do painel, na ordem do documento. Fora os que estão
// dentro de algo inerte ou escondido do leitor de tela. No navegador, só os que aparecem
// (o "Mais" só da barra estreita, o que está em display: none); o jsdom não desenha nada e
// devolve todos.
export function focusableIn(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return []
  const all = [...container.querySelectorAll(FOCUSABLE)].filter((el) => {
    const blocked = el.closest('[inert], [aria-hidden="true"], [hidden]')
    return !blocked || blocked === container || !container.contains(blocked)
  })
  const rendered = all.filter(isRendered)
  return rendered.length ? rendered : all
}

function focusEl(el) {
  if (!el || typeof el.focus !== 'function') return false
  el.focus()
  return document.activeElement === el
}

// O primeiro link do painel; sem link, o primeiro controle; sem nada, o próprio painel.
function focusFirst(panel) {
  const items = focusableIn(panel)
  const link = items.find((el) => el.matches('a[href]'))
  if (focusEl(link)) return
  if (focusEl(items[0])) return
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1')
  focusEl(panel)
}

export function useShellMenu({ pathname = '', isDesktop = false, panelId = SHELL_MENU_ID } = {}) {
  // A gaveta aberta vale só para a página e a largura em que foi aberta: mudou uma das duas,
  // ela já sai fechada nesta renderização (estado ajustado durante a renderização, sem
  // esperar um efeito; voltar à página de antes não reabre).
  const key = `${isDesktop ? 'fixo' : 'gaveta'}|${pathname}`
  const [state, setState] = useState({ open: false, key })
  if (state.key !== key) setState({ open: false, key })
  const open = !isDesktop && state.open && state.key === key
  const panelRef = useRef(null)
  const returnFocusRef = useRef(null)
  const restoreRef = useRef(false)
  const wasOpenRef = useRef(false)

  const openMenu = useCallback((event) => {
    const from = event?.currentTarget || (typeof document !== 'undefined' ? document.activeElement : null)
    returnFocusRef.current = from && from !== document.body ? from : null
    restoreRef.current = false
    setState({ open: true, key })
  }, [key])

  const closeMenu = useCallback(({ restoreFocus = true } = {}) => {
    restoreRef.current = !!restoreFocus
    setState((current) => (current.open ? { ...current, open: false } : current))
  }, [])

  const toggleMenu = useCallback((event) => {
    if (open) closeMenu()
    else openMenu(event)
  }, [open, openMenu, closeMenu])

  // Abriu: foco no primeiro link. Fechou: devolve o foco a quem abriu, se pedido (depois de
  // a página e o cabeçalho deixarem de ser inertes, nesta mesma renderização).
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true
      if (panelRef.current) focusFirst(panelRef.current)
      return
    }
    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false
      const target = returnFocusRef.current
      const restore = restoreRef.current
      restoreRef.current = false
      if (restore && target && target.isConnected) target.focus()
    }
  }, [open])

  // Esc fecha; Tab e Shift+Tab ficam dentro do painel.
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return
      // Uma janela aberta por cima do menu (o "Sair" com anotação não salva abre o diálogo da
      // guarda): o Esc e o Tab são dela.
      const panel = panelRef.current
      const active = document.activeElement
      const dialog = active && typeof active.closest === 'function' ? active.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') : null
      if (dialog && !(panel && (dialog === panel || panel.contains(dialog)))) return
      if (event.key === 'Escape' || event.key === 'Esc') {
        event.preventDefault()
        closeMenu()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusableIn(panel)
      if (!panel || !items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const inside = panel.contains(active)
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, closeMenu])

  return {
    open,
    openMenu,
    closeMenu,
    toggleMenu,
    panelRef,
    triggerProps: { 'aria-expanded': open, 'aria-controls': panelId },
  }
}
