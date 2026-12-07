import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { moduleAnchorFromHash } from './unitLinks'

// Lista de Módulos aberta por /aluno/modulos#modulo-<id> (fase 4, A3; UXA-11, G3-S2 do
// desenho): os cartões de "Meus módulos" da Início levam ao módulo de cada um. O React
// Router não rola até o '#', e ao abrir a página a lista ainda não existe quando o navegador
// procura o id. Quando a lista aparece (ready), rola até o cartão do módulo e põe o foco no
// título dele (tabindex=-1), para o teclado e o leitor de tela continuarem dali.
//
// Roda de novo a cada endereço novo e quando a lista volta a aparecer (o voltar do
// navegador saindo do leitor volta ao módulo de onde o aluno veio); a consulta periódica
// da liberação não rola a página de novo. Módulo que não existe mais (ou outro '#'): nada
// muda, a lista abre do começo.
export function useModuleAnchor(ready) {
  const { hash, key } = useLocation()
  useEffect(() => {
    if (!ready || typeof document === 'undefined') return
    const id = moduleAnchorFromHash(hash)
    const card = id ? document.getElementById(id) : null
    if (!card) return
    if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'start' })
    const title = card.querySelector('h2, h3') || card
    if (!title.hasAttribute('tabindex')) title.setAttribute('tabindex', '-1')
    try { title.focus({ preventScroll: true }) } catch { title.focus() }
  }, [ready, hash, key])
}
