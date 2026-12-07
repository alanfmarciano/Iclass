import { useEffect, useState } from 'react'

// Barras fixas no fim da tela que as camadas flutuantes do aluno e do professor não podem
// cobrir (fase 4, C1, rodada 2; WCAG 2.4.11). Hoje é a barra de navegação de baixo do visual
// Lumen (LumenShell, aluno e professor, só abaixo de 820 px): a pilha de avisos (ToastProvider)
// e a faixa "Prova disponível" (StudentExamAvailability) ficavam por cima dos cinco atalhos
// dela, inclusive do que estava com o foco. Elas medem a barra e sobem acima dela.
// O teste de styles/toasts.test.js confere que o seletor continua no LumenShell.
export const BOTTOM_BARS = ['.lumen-bottom-nav']
// Folga entre a barra (ou a pilha) e o que fica acima: o contorno do foco fica 3 px para fora
// do elemento e tem 2 px a 3 px de espessura.
export const BOTTOM_BAR_GAP_PX = 8

// Barras de baixo que estão na tela: devolve a lista e quanto a mais alta ocupa a partir do
// fim da tela, com a folga (0 sem barra; a barra escondida no computador mede 0 x 0).
export function bottomBarsSpace(doc = document, viewportHeight = window.innerHeight) {
  const bars = Array.from(doc.querySelectorAll(BOTTOM_BARS.join(', ')))
  let space = 0
  bars.forEach((bar) => {
    const rect = bar.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    space = Math.max(space, viewportHeight - rect.top)
  })
  return { bars, space: space > 0 ? Math.ceil(space) + BOTTOM_BAR_GAP_PX : 0 }
}

// Chama onChange (uma vez por quadro) quando algo pode ter mexido nas barras: o tamanho de um
// elemento observado (observe), a janela (celular girado; a barra do Lumen só existe abaixo de
// 820 px) e a tela por baixo (a prova não tem a barra, o portal tem). stop() desliga tudo.
export function watchBottomBars(onChange) {
  const hasWindow = typeof window !== 'undefined'
  const nextFrame = hasWindow && typeof window.requestAnimationFrame === 'function'
    ? (fn) => window.requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 16)
  const cancelFrame = hasWindow && typeof window.cancelAnimationFrame === 'function'
    ? (id) => window.cancelAnimationFrame(id)
    : (id) => clearTimeout(id)
  let frame = null
  const schedule = () => {
    if (frame != null) return
    frame = nextFrame(() => {
      frame = null
      onChange()
    })
  }
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
  const changes = typeof MutationObserver === 'function' && typeof document !== 'undefined' ? new MutationObserver(schedule) : null
  changes?.observe(document.body, { childList: true, subtree: true })
  if (hasWindow) window.addEventListener('resize', schedule)
  return {
    observe: (element) => { if (element) resize?.observe(element) },
    stop: () => {
      if (frame != null) cancelFrame(frame)
      frame = null
      resize?.disconnect()
      changes?.disconnect()
      if (hasWindow) window.removeEventListener('resize', schedule)
    },
  }
}

// Espaço das barras de baixo em px (com a folga) enquanto enabled; 0 sem barra ou desligado.
export function useBottomBarsSpace(enabled = true) {
  const [space, setSpace] = useState(0)
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined
    const watcher = watchBottomBars(measure)
    function measure() {
      const { bars, space: next } = bottomBarsSpace(document, window.innerHeight)
      bars.forEach((bar) => watcher.observe(bar))
      setSpace(next)
    }
    measure()
    return () => watcher.stop()
  }, [enabled])
  return enabled ? space : 0
}
