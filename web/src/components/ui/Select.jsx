import { cn } from '../../lib/cn'
import { useId } from 'react'
// Borda do campo com 3:1 sobre os fundos (fase 4, B10; UXA-21 e ACS-10): border-border-input,
// como no Input e no Textarea.
export function Select({ label, error, id, className, children, ...props }) {
  const generatedId = useId()
  const fieldId = id || generatedId
  const errorId = `${fieldId}-error`
  return (
    <div className="min-w-0 flex flex-col gap-1.5">
      {label && <label htmlFor={fieldId} className="text-sm font-medium text-text">{label}</label>}
      <select id={fieldId} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} className={cn('h-[38px] min-w-0 w-full px-3 rounded-md bg-surface border text-text text-sm', error ? 'border-danger' : 'border-border-input hover:border-muted', className)} {...props}>
        {children}
      </select>
      {error && <span id={errorId} role="alert" className="text-xs text-danger">{error}</span>}
    </div>
  )
}
