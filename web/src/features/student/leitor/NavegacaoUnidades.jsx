import { forwardRef } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react'
import { unitHref } from '../unitLinks'

// Anterior/Próxima e "Unidade X de Y" no leitor (fase 4, AG3; UXA-11, D4 do G3). A ordem
// é a da estrutura do curso (módulo por módulo). Anterior e Próxima andam só entre as
// unidades liberadas (a unidade bloqueada no meio é pulada); quando nenhuma unidade
// depois desta está liberada, a próxima bloqueada aparece desativada com "Bloqueada pelo
// instrutor". A regra de liberação continua no servidor: o link só leva a ?unidade=, e o
// leitor recusa a unidade bloqueada.

const isReleased = (released, unit) => !!(unit && released && released[unit.key])

// units: as unidades do curso em ordem ({ key, title, moduleTitle }), liberadas ou não.
// A mesma apostila duas vezes na estrutura conta uma vez só (no primeiro lugar): senão
// Próxima voltaria a ela e o aluno andaria em círculo.
export function unitNeighbors(units, released, key) {
  const seen = new Set()
  const list = (Array.isArray(units) ? units : []).filter((unit) => {
    if (!unit || !unit.key || seen.has(unit.key)) return false
    seen.add(unit.key)
    return true
  })
  const index = list.findIndex((unit) => unit.key === key)
  if (index < 0) return { position: 0, total: list.length, previous: null, next: null, nextBlocked: null }
  let previous = null
  for (let i = index - 1; i >= 0; i -= 1) {
    if (isReleased(released, list[i])) { previous = list[i]; break }
  }
  let next = null
  for (let i = index + 1; i < list.length; i += 1) {
    if (isReleased(released, list[i])) { next = list[i]; break }
  }
  const nextBlocked = next ? null : (list.slice(index + 1).find((unit) => !isReleased(released, unit)) || null)
  return { position: index + 1, total: list.length, previous, next, nextBlocked }
}

// "Unidade 3 de 12 · Módulo 1", no topo do leitor. Recebe o foco (tabindex=-1) quando o
// aluno troca de unidade por Anterior/Próxima, para o leitor de tela começar do topo.
export const PosicaoUnidade = forwardRef(function PosicaoUnidade({ neighbors, moduleTitle }, ref) {
  if (!neighbors || !neighbors.position) return null
  return (
    <p ref={ref} tabIndex={-1} className="min-w-0 break-words text-sm text-muted" data-testid="posicao-unidade">
      Unidade {neighbors.position} de {neighbors.total}{moduleTitle ? ` · ${moduleTitle}` : ''}
    </p>
  )
})

const BOX = 'flex min-h-[56px] w-full min-w-0 items-center gap-3 rounded-lg border border-border px-4 py-3 text-left'

function Direction({ label, title }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block break-words text-sm font-semibold text-text">{title}</span>
    </span>
  )
}

export default function NavegacaoUnidades({ neighbors, onNavigate }) {
  if (!neighbors || !neighbors.position) return null
  const { previous, next, nextBlocked } = neighbors
  if (!previous && !next && !nextBlocked) return null
  return (
    <nav aria-label="Outras unidades" className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {previous && (
        <Link to={unitHref(previous.key)} onClick={onNavigate} aria-label={`Anterior: ${previous.title}`} className={`${BOX} transition hover:border-primary/50 hover:bg-surface-2`}>
          <ChevronLeft size={18} aria-hidden="true" className="shrink-0 text-primary" />
          <Direction label="Anterior" title={previous.title} />
        </Link>
      )}
      {next && (
        <Link to={unitHref(next.key)} onClick={onNavigate} aria-label={`Próxima: ${next.title}`} className={`${BOX} transition hover:border-primary/50 hover:bg-surface-2 sm:col-start-2 sm:text-right`}>
          <Direction label="Próxima" title={next.title} />
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-primary" />
        </Link>
      )}
      {!next && nextBlocked && (
        <button type="button" disabled aria-label={`Próxima: ${nextBlocked.title}, bloqueada pelo instrutor`} className={`${BOX} cursor-not-allowed bg-surface-2 sm:col-start-2`}>
          <span className="min-w-0 flex-1">
            <span className="block text-xs text-muted">Próxima</span>
            <span className="block break-words text-sm font-semibold text-muted">{nextBlocked.title}</span>
            <span className="block text-xs text-muted">Bloqueada pelo instrutor</span>
          </span>
          <Lock size={16} aria-hidden="true" className="shrink-0 text-subtle" />
        </button>
      )}
    </nav>
  )
}
