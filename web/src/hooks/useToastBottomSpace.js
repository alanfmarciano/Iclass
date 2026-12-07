import { useEffect, useLayoutEffect } from 'react'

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
// No sentido contrário, o ToastProvider publica a altura da pilha (useToastStackSpace) em
// --toast-stack-space enquanto há aviso na tela, e quem tem conteúdo no fim de uma página que
// rola soma esse espaço no fim dela (a prova faz isso embaixo do "Enviar prova"): o erro que
// não some sozinho não esconde a última questão nem o botão do fim da página.
export const TOAST_SPACE_VAR = '--toast-bottom-space'
export const TOAST_STACK_VAR = '--toast-stack-space'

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

// Altura da pilha de avisos em --toast-stack-space, só enquanto há aviso (sem aviso, a
// variável sai). regionRef é a pilha; count, quantos avisos há. Acompanha a altura quando o
// texto quebra de outro jeito (girar o celular, zoom) pelo ResizeObserver, quando há.
export function useToastStackSpace(regionRef, count) {
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined
    const root = document.documentElement
    const region = regionRef.current
    const publish = () => {
      const height = region && count > 0 ? Math.ceil(region.getBoundingClientRect().height) : 0
      if (height > 0) root.style.setProperty(TOAST_STACK_VAR, `${height}px`)
      else root.style.removeProperty(TOAST_STACK_VAR)
    }
    publish()
    if (!region || count <= 0 || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(publish)
    observer.observe(region)
    return () => observer.disconnect()
  }, [regionRef, count])
  useEffect(() => () => {
    if (typeof document !== 'undefined') document.documentElement.style.removeProperty(TOAST_STACK_VAR)
  }, [])
}
