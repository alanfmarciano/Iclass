import { useMemo } from 'react'
import { ListTree } from 'lucide-react'
import { Card, CardBody, CardHeader } from '../../../components/ui/Card'

// Sumário "Nesta unidade" do leitor (fase 4, AG3; UXA-11, D4 do G3). Os títulos h2 e h3 da
// apostila (o markdownToHtml do modo leitor dá a eles o id sec-<slug>), só quando há 3 ou
// mais: no celular, um <details> recolhido no topo do texto; no computador, um cartão
// acima do caderno da unidade. O clique rola até o título e põe o foco nele, sem mudar o
// endereço (o voltar do navegador continua levando à lista de módulos).

export const OUTLINE_MIN_ITEMS = 3
export const OUTLINE_TITLE = 'Nesta unidade'

// [{ id, text, level }] dos h2 e h3 com id, na ordem do texto.
export function unitOutline(html) {
  if (!html || typeof DOMParser === 'undefined') return []
  const doc = new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html')
  return Array.from(doc.querySelectorAll('main h2[id], main h3[id]'))
    .map((heading) => ({ id: heading.id, text: heading.textContent.replace(/\s+/g, ' ').trim(), level: Number(heading.tagName.slice(1)) }))
    .filter((item) => item.text)
}

// Rola até o título e põe o foco nele (tabindex=-1: focável pelo programa, fora do Tab).
export function goToHeading(root, id) {
  const heading = root ? Array.from(root.querySelectorAll('h1, h2, h3, h4')).find((el) => el.id === id) : null
  if (!heading) return false
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
  if (typeof heading.scrollIntoView === 'function') heading.scrollIntoView({ block: 'start' })
  try { heading.focus({ preventScroll: true }) } catch { heading.focus() }
  return true
}

function OutlineList({ items, articleRef }) {
  return (
    <ol className="space-y-1 text-sm">
      {items.map((item) => (
        <li key={item.id} className={item.level === 3 ? 'pl-4' : ''}>
          <a
            href={`#${item.id}`}
            onClick={(event) => {
              event.preventDefault()
              goToHeading(articleRef.current, item.id)
            }}
            className="block rounded-md px-2 py-1.5 text-muted break-words hover:bg-surface-2 hover:text-text"
          >
            {item.text}
          </a>
        </li>
      ))}
    </ol>
  )
}

// variant 'celular' (details, só abaixo de lg) ou 'computador' (cartão, a partir de lg).
export default function SumarioUnidade({ html, articleRef, variant = 'computador' }) {
  const items = useMemo(() => unitOutline(html), [html])
  if (items.length < OUTLINE_MIN_ITEMS) return null
  if (variant === 'celular') {
    return (
      <details className="mb-5 rounded-lg border border-border bg-surface-2 lg:hidden" data-testid="sumario-celular">
        {/* tabIndex=0 (o <summary> já entra no Tab): com ele o anel de foco da casa
            (:where(..., [tabindex]):focus-visible do index.css e do lumen.css) vale aqui
            também, em vez do contorno fino padrão do navegador (revisão do AG3). */}
        <summary tabIndex={0} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-semibold text-text">
          <ListTree size={16} aria-hidden="true" className="shrink-0 text-primary" />
          {OUTLINE_TITLE}
        </summary>
        <nav aria-label={OUTLINE_TITLE} className="px-2 pb-3">
          <OutlineList items={items} articleRef={articleRef} />
        </nav>
      </details>
    )
  }
  return (
    // Some quando o leitor mostra a página web da unidade (fase 4, AG9c): os títulos são os da
    // versão em texto, que fica escondida (data-leitor="web" na coluna, em ModulosPage.jsx).
    <Card className="hidden lg:block group-data-[leitor=web]/leitor:!hidden" data-testid="sumario-computador">
      <CardHeader title={OUTLINE_TITLE} />
      <CardBody>
        <nav aria-label={OUTLINE_TITLE}>
          <OutlineList items={items} articleRef={articleRef} />
        </nav>
      </CardBody>
    </Card>
  )
}
