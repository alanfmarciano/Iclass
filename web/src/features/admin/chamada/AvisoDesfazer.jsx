import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, X } from 'lucide-react'

// Aviso de desfazer do "Todos presente" da Chamada (fase 4, C8; ajuste 2).
//
// O aviso fica preso ao rodapé da janela, no <body> (a animação de entrada da página prendia o
// position:fixed nela), dentro de um role=status sempre montado, para o leitor de tela ler o
// texto quando ele aparece. Dois cuidados que faltavam:
// - o aviso não cobre o que tem o foco (WCAG 2.4.11 e 2.4.12). A 375 px, depois de "Todos
//   presente", a linha em foco ao descer com ↓ ficava atrás do aviso, com só o contorno de cima
//   à mostra. onEspaco(px) diz à tela quanto da janela, de baixo para cima, o aviso ocupa (0
//   fechado), medido de novo quando ele ou a janela mudam de tamanho (fonte maior, celular
//   deitado). A tela usa esse número como margem de rolagem embaixo (scroll-margin-bottom, que
//   o navegador respeita no Tab, no focus() e no scrollIntoView das setas) e como espaço no fim
//   da página, para o último aluno poder subir acima do aviso;
// - o Desfazer é alcançável pelo teclado. No DOM o aviso vem depois da página toda (eram 83
//   Tabs de "Todos presente" até o Desfazer com 12 alunos). Agora o aviso fica na ordem do Tab
//   como se estivesse logo depois do botão que o abriu (ancora, um seletor CSS): Tab no botão
//   vai para o Desfazer, Shift+Tab no Desfazer volta ao botão, Tab depois do último botão do
//   aviso segue para o que vem depois do botão na página. Esc fecha o aviso.

// Distância entre o aviso e o que tem o foco.
const FOLGA = 8
const FOCAVEIS = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]'

// Quanto da janela, de baixo para cima, o aviso ocupa (0 se ele não está desenhado).
export function espacoOcupado(caixa, alturaDaJanela) {
  if (!caixa || typeof caixa.getBoundingClientRect !== 'function') return 0
  const r = caixa.getBoundingClientRect()
  if (!r || !(r.height > 0)) return 0
  return Math.max(0, Math.ceil(alturaDaJanela - r.top) + FOLGA)
}

// O primeiro elemento que recebe o Tab depois de `depoisDe` na página, fora de `fora`.
export function proximoFocavel(depoisDe, fora) {
  if (!depoisDe || typeof document === 'undefined') return null
  for (const el of document.querySelectorAll(FOCAVEIS)) {
    if (el === depoisDe || depoisDe.contains(el) || (fora && fora.contains(el))) continue
    if (!(depoisDe.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
    if (el.tabIndex < 0 || el.matches(':disabled')) continue
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue
    return el
  }
  return null
}

const teclaDeTab = (event) => event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey

export function AvisoDesfazer({ aberto, texto, ancora, onDesfazer, onFechar, onEspaco }) {
  const caixaRef = useRef(null)
  const espacoRef = useRef(onEspaco)
  useEffect(() => { espacoRef.current = onEspaco }, [onEspaco])

  useLayoutEffect(() => {
    const avisar = (px) => espacoRef.current?.(px)
    if (!aberto || typeof window === 'undefined') { avisar(0); return undefined }
    const medir = () => avisar(espacoOcupado(caixaRef.current, window.innerHeight))
    medir()
    window.addEventListener('resize', medir)
    const observador = typeof ResizeObserver === 'function' ? new ResizeObserver(medir) : null
    if (observador && caixaRef.current) observador.observe(caixaRef.current)
    return () => { window.removeEventListener('resize', medir); observador?.disconnect() }
  }, [aberto])

  // Tab no botão que abriu o aviso: o próximo é o Desfazer.
  useEffect(() => {
    if (!aberto || typeof document === 'undefined') return undefined
    const botao = document.querySelector(ancora)
    if (!botao) return undefined
    const aoTeclar = (event) => {
      if (!teclaDeTab(event) || event.shiftKey) return
      const primeiro = caixaRef.current?.querySelector('button')
      if (!primeiro) return
      event.preventDefault()
      primeiro.focus()
    }
    botao.addEventListener('keydown', aoTeclar)
    return () => botao.removeEventListener('keydown', aoTeclar)
  }, [aberto, ancora])

  const aoTeclarNoAviso = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); onFechar(); return }
    if (!teclaDeTab(event)) return
    const botoes = [...caixaRef.current.querySelectorAll('button')]
    const botao = document.querySelector(ancora)
    if (!botao) return
    if (event.shiftKey && event.target === botoes[0]) { event.preventDefault(); botao.focus(); return }
    if (!event.shiftKey && event.target === botoes[botoes.length - 1]) {
      const proximo = proximoFocavel(botao, caixaRef.current)
      if (proximo) { event.preventDefault(); proximo.focus() }
    }
  }

  if (typeof document === 'undefined') return null
  return createPortal(<div role="status">{aberto && (
    <div ref={caixaRef} data-aviso-desfazer="" onKeyDown={aoTeclarNoAviso}
      className="fixed bottom-4 max-[820px]:[[data-interface=lumen]_&]:bottom-28 left-1/2 z-[9990] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface px-4 py-2 shadow-lg">
      <span className="text-sm text-text">{texto}</span>
      <button type="button" onClick={onDesfazer} className="inline-flex min-h-8 items-center gap-1.5 rounded-md px-1 text-sm font-bold text-primary"><RotateCcw size={14} aria-hidden="true" /> Desfazer</button>
      <button type="button" onClick={onFechar} className="grid h-8 w-8 place-items-center rounded-md text-subtle hover:text-text" aria-label="Fechar o aviso"><X size={15} aria-hidden="true" /></button>
    </div>)}</div>, document.body)
}
