import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download } from 'lucide-react'
import { Button } from '../../../components/ui/Button'

// Botões de baixar e imprimir (fase 3, B14 / P4-S10): lado a lado na tela larga e, no
// celular (abaixo de 768 px), num menu "Baixar" com os mesmos botões um embaixo do outro,
// cada um com 44 px de altura para o toque.
// actions: [{ id, label, icon, onClick, busy?, disabled? }].
export function ExportActions({ actions, label = 'Baixar', className = '' }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  const list = (Array.isArray(actions) ? actions : []).filter(Boolean)

  // Fecha o menu com Esc ou com um toque fora dele.
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false) }
    const onPointer = (event) => { if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  if (!list.length) return null
  const anyBusy = list.some((action) => action.busy)
  return (
    <div className={className}>
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {list.map((action) => (
          <Button key={action.id} size="sm" variant="secondary" icon={action.icon} loading={!!action.busy} disabled={action.disabled || (anyBusy && !action.busy)} onClick={action.onClick}>
            {action.label}
          </Button>
        ))}
      </div>
      <div ref={wrapRef} className="relative md:hidden">
        <Button variant="secondary" className="h-11 w-full" icon={Download} loading={anyBusy} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {label}
          <ChevronDown aria-hidden="true" size={16} />
        </Button>
        {open && (
          <div role="group" aria-label={label} className="absolute left-0 right-0 z-20 mt-1 flex flex-col gap-1 rounded-xl border border-border bg-surface p-1 shadow-lg">
            {list.map((action) => (
              <button
                key={action.id}
                type="button"
                className="flex h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-text hover:bg-surface-2 disabled:opacity-50"
                disabled={action.disabled || anyBusy}
                onClick={() => { setOpen(false); action.onClick() }}
              >
                {action.icon ? <action.icon aria-hidden="true" size={16} className="shrink-0 text-muted" /> : null}
                <span className="min-w-0 flex-1">{action.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
