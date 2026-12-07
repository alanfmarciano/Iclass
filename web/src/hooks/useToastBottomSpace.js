import { useEffect, useLayoutEffect } from 'react'
import { BOTTOM_BAR_GAP_PX, bottomBarsSpace, watchBottomBars } from './useBottomBars'

// Espaço reservado no fim da tela para a pilha de avisos (ToastProvider) não cobrir um botão
// fixo no canto de baixo (fase 4, C1; contrato C8 do G1, WCAG 2.4.11).
//
// Desde o C1 o erro não some sozinho e, no celular, a pilha ocupa a largura toda: o botão
// fixo "Mensagens" das telas da prova (sala de espera, instruções, entregue...) ficava
// escondido atrás do erro até o aluno fechá-lo, inclusive com o foco nele. Quem tem um botão
// fixo embaixo chama useToastBottomSpace('2.5rem') e a pilha sobe esse tanto (a mais do que
// já sobe pela faixa "Prova disponível", --exam-banner-space), enquanto o componente estiver
// na tela. Com mais de um pedido ao mesmo tempo vale o maior; o último a sair tira a variável.
//
// As barras fixas das cascas, que não são da prova, não pedem espaço: a pilha as mede
// (hooks/useBottomBars.js) e fica acima delas (--toast-bar-space). Hoje é a barra de navegação
// de baixo do visual Lumen (aluno e professor, abaixo de 820 px): antes o erro aberto cobria
// os cinco atalhos dela, inclusive o que estava com o foco.
//
// No sentido contrário, o ToastProvider publica em --toast-stack-space quanto a pilha ocupa a
// partir do fim da tela (do fim da tela ao topo da pilha, mais BOTTOM_BAR_GAP_PX de folga para
// o contorno do foco) enquanto há aviso na tela. styles/toasts.css usa esse espaço na rolagem
// até o elemento com o foco (scroll-padding-bottom) e no fim do conteúdo que rola: o erro que
// não some sozinho não esconde o elemento com o foco, nem a última questão da prova.
export const TOAST_SPACE_VAR = '--toast-bottom-space'
export const TOAST_STACK_VAR = '--toast-stack-space'
export const TOAST_BAR_VAR = '--toast-bar-space'

const requests = new Map()
let nextRequest = 0

function applySpace() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const values = Array.from(requests.values())
  if (!values.length) {
    root.style.removeProperty(TOAST_SPACE_VAR)
    return
  }
  root.style.setProperty(TOAST_SPACE_VAR, values.length === 1 ? values[0] : `max(${values.join(', ')})`)
}

export function useToastBottomSpace(space, enabled = true) {
  useEffect(() => {
    if (!enabled || !space) return undefined
    const id = ++nextRequest
    requests.set(id, space)
    applySpace()
    return () => {
      requests.delete(id)
      applySpace()
    }
  }, [space, enabled])
}

function setVar(root, name, px) {
  if (px > 0) root.style.setProperty(name, `${px}px`)
  else root.style.removeProperty(name)
}

// Enquanto há aviso (count > 0): a altura das barras de baixo em --toast-bar-space (a pilha
// sobe acima delas) e o espaço da pilha em --toast-stack-space; sem aviso, as duas saem.
// Mede de novo quando a pilha ou uma barra muda de tamanho (texto que quebra de outro jeito,
// zoom), quando a janela muda (celular girado; a barra do Lumen só existe abaixo de 820 px) e
// quando a tela muda por baixo (a prova não tem a barra, o portal tem).
export function useToastStackSpace(regionRef, count) {
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    const root = document.documentElement
    const region = regionRef.current
    const active = !!region && count > 0
    const watcher = active ? watchBottomBars(publish) : null
    function publish() {
      if (!active) {
        setVar(root, TOAST_BAR_VAR, 0)
        setVar(root, TOAST_STACK_VAR, 0)
        return
      }
      const viewportHeight = window.innerHeight
      const { bars, space } = bottomBarsSpace(document, viewportHeight)
      bars.forEach((bar) => watcher.observe(bar))
      setVar(root, TOAST_BAR_VAR, space)
      // Mede depois de pôr a variável: a pilha já está no lugar novo.
      const rect = region.getBoundingClientRect()
      setVar(root, TOAST_STACK_VAR, rect.height > 0 ? Math.ceil(viewportHeight - rect.top) + BOTTOM_BAR_GAP_PX : 0)
    }
    publish()
    watcher?.observe(region)
    return () => watcher?.stop()
  }, [regionRef, count])
  useEffect(() => () => {
    if (typeof document === 'undefined') return
    document.documentElement.style.removeProperty(TOAST_STACK_VAR)
    document.documentElement.style.removeProperty(TOAST_BAR_VAR)
  }, [])
}
