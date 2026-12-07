import { cn } from '../../lib/cn'
import { useId } from 'react'
import { formatCharCount } from './Textarea'

// maxLength e counterFrom como no Textarea (H9b): a partir de counterFrom caracteres a
// contagem "N de M caracteres" aparece embaixo do campo.
// Borda do campo (fase 4, B10; UXA-21 e ACS-10, WCAG 1.4.11): border-border-input, com 3:1
// sobre os fundos (tokens.css), igual no Select e no Textarea. Antes era o --border
// decorativo dos cartões (1,18:1) e o hover clareava a borda; agora o hover a deixa mais
// forte (--text-muted). O campo com erro fica com a borda vermelha.
export function Input({ label, error, helper, id, className, maxLength, counterFrom, ...props }) {
  const generatedId = useId()
  const fieldId = id || generatedId
  const helpId = `${fieldId}-help`
  const counterId = `${fieldId}-counter`
  const length = typeof props.value === 'string' ? props.value.length : 0
  const showCounter = !!maxLength && counterFrom !== undefined && length >= counterFrom
  const describedBy = [(error || helper) ? helpId : null, showCounter ? counterId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="min-w-0 flex flex-col gap-1.5">
      {label && <label htmlFor={fieldId} className="text-[0.8125rem] font-medium text-muted">{label}</label>}
      <input id={fieldId}
        className={cn('h-11 min-w-0 w-full px-3.5 rounded-lg bg-surface-2 border text-text text-sm placeholder:text-subtle transition-all duration-300 focus:bg-surface', error ? 'border-danger' : 'border-border-input hover:border-muted', className)}
        maxLength={maxLength} aria-invalid={!!error} aria-describedby={describedBy} {...props} />
      {showCounter && (
        <span id={counterId} aria-live="polite" className={cn('text-xs self-end', length >= maxLength ? 'text-warning' : 'text-muted')}>
          {formatCharCount(length)} de {formatCharCount(maxLength)} caracteres
        </span>
      )}
      {/* A dica do campo usa text-muted: text-subtle sobre o fundo claro do cartão (--surface) fica
          abaixo de 4,5:1 (axe color-contrast no /primeiro-acesso, fase 3, A21b). */}
      {error ? <span id={helpId} role="alert" className="text-xs text-danger">{error}</span> : helper && <span id={helpId} className="text-xs text-muted">{helper}</span>}
    </div>
  )
}
