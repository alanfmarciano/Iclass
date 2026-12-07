import { useEffect, useRef } from 'react'
import { announce } from '../lib/announce'
import { currentPageTitle, getBrandName } from '../lib/pageTitle'

// Foco depois de trocar de página e link "Ir para o conteúdo" das cascas (fase 4, B1 = G2-S5;
// decisão D9c e D9e do G2; ACS-11).
//
// Antes, depois de escolher uma tela no menu o foco ficava no link do menu e nada era lido:
// quem usa leitor de tela não sabia que a página tinha mudado, e quem usa só o teclado
// precisava de 17 a 22 Tabs para chegar ao conteúdo. Agora:
//
//   const mainRef = useRef(null)
//   useRouteFocus(pathname, mainRef)
//   <a href={`#${MAIN_CONTENT_ID}`} className="skip-link" onClick={skipToContent}>Ir para o conteúdo</a>
//   <main id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={-1}>...</main>
//
// - só a troca de pathname move o foco: a primeira abertura da casca (o Tab começa pelo link
//   "Ir para o conteúdo"), a busca (?unidade=, ?prova=) e o #trecho não mexem;
// - o foco vai para o primeiro <h1> da página (o PageHeader já o desenha com tabIndex=-1; um
//   h1 sem tabindex ganha tabindex="-1" na hora), que o leitor de tela lê. A tela que chega
//   sob demanda ("Carregando...") ou que desenha o título depois de buscar os dados é
//   esperada até ROUTE_FOCUS_WAIT_MS; sem h1 até lá, o foco vai para o <main> e o título da
//   página é anunciado (lib/announce.js). Se a página desenha o título de novo nesse tempo (o
//   h1 do "carregando" dá lugar ao da página pronta) e o foco cai no <body>, ele volta ao h1;
// - não rouba o foco: se a página nova já pôs o foco num campo dela (autoFocus) ou a pessoa
//   já foi para outro lugar enquanto a página carregava, fica onde está. Só sai do link do
//   menu, do botão que levou à página, do cabeçalho ou do <body>.

// id fixo do conteúdo das cascas (contrato C-CASCA): o alvo do link "Ir para o conteúdo".
export const MAIN_CONTENT_ID = 'conteudo'
export const ROUTE_FOCUS_WAIT_MS = 3000

function focusTarget(el) {
  if (!el || typeof el.focus !== 'function') return false
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
  el.focus()
  return document.activeElement === el
}

// "Ir para o conteúdo": foco no <main> das cascas, sem mudar o endereço (um #conteudo no
// endereço viraria uma troca de página para o roteador e para a Ajuda, que lê o #tema).
export function skipToContent(event) {
  if (typeof document === 'undefined') return
  const main = document.getElementById(MAIN_CONTENT_ID)
  if (!main) return
  event?.preventDefault?.()
  focusTarget(main)
  if (typeof main.scrollIntoView === 'function') main.scrollIntoView({ block: 'start' })
}

export function useRouteFocus(pathname, mainRef, { waitMs = ROUTE_FOCUS_WAIT_MS } = {}) {
  const lastPathRef = useRef(pathname)

  useEffect(() => {
    if (lastPathRef.current === pathname) return undefined
    lastPathRef.current = pathname
    const main = mainRef?.current
    if (!main || typeof document === 'undefined') return undefined
    const start = document.activeElement
    let finished = false
    let observer = null
    let timer = null

    const stop = () => {
      finished = true
      if (observer) observer.disconnect()
      if (timer !== null) clearTimeout(timer)
    }
    // O foco ainda está onde a navegação o deixou (fora da página nova) ou se perdeu.
    const focusIsFree = () => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement || !active.isConnected) return true
      if (main.contains(active)) return false
      return active === start
    }
    // O título que já recebeu o foco. A tela pode desenhar o título de novo logo depois (o
    // "carregando" da página com o h1 vira a página com os dados): o foco se perde no <body>
    // e volta para o h1 novo enquanto dura a espera.
    let focused = null
    const attempt = (fallback) => {
      if (finished) return
      if (focused) {
        const active = document.activeElement
        if (active === focused && focused.isConnected) {
          if (fallback) stop()
          return
        }
        // Só volta se o h1 saiu da tela e levou o foco junto (um clique da pessoa fora de
        // qualquer controle também deixa o foco no <body>, com o h1 ainda lá: aí fica).
        const lost = !active || active === document.body || active === document.documentElement || !active.isConnected
        if (!lost || focused.isConnected) { stop(); return }
        focused = null
      } else if (!focusIsFree()) {
        stop()
        return
      }
      for (const heading of main.querySelectorAll('h1')) {
        if (focusTarget(heading)) { focused = heading; return }
      }
      if (!fallback) return
      stop()
      if (focusTarget(main)) announce(currentPageTitle() || getBrandName())
    }

    attempt(false)
    if (!finished) {
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver(() => attempt(false))
        observer.observe(main, { childList: true, subtree: true })
      }
      timer = setTimeout(() => attempt(true), waitMs)
    }
    return stop
  }, [pathname, mainRef, waitMs])
}
