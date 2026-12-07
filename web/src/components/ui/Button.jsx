import { useId } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '../../lib/cn'
const VARIANTS = {
  primary: 'bg-primary text-primary-fg shadow-[0_8px_22px_var(--primary-glow)] hover:bg-primary-hover',
  secondary: 'bg-surface-raised text-text border border-border hover:border-[var(--border-strong)] hover:bg-surface-2',
  destructive: 'bg-danger text-danger-fg shadow-[0_8px_22px_var(--danger-soft)] hover:brightness-110',
  ghost: 'text-muted hover:bg-surface-2 hover:text-text',
}
const SIZES = { sm: 'h-8 px-3 text-sm', md: 'h-[38px] px-4 text-sm', lg: 'h-11 px-5 text-base' }
// Texto que o leitor de tela lê junto do botão enquanto ele espera (descrição, não nome).
export const BUTTON_BUSY_TEXT = 'Aguarde…'

// Botão "carregando" (fase 4, B9; ACS-13, contrato C7 do G4). Antes o loading punha o
// atributo disabled: o botão clicado perdia o foco (que caía no <body>) e o leitor de tela
// não dizia que ele estava esperando. Agora, com loading:
// - nada de disabled: o botão continua focável, com aria-disabled="true" e aria-busy="true";
// - o leitor de tela ouve "Aguarde…" como descrição (aria-describedby), e o nome do botão
//   não muda (quem fala "clicar em Salvar" continua achando o botão);
// - o clique, o Espaço e o Enter (inclusive o Enter num campo do formulário, que clica o
//   botão de enviar) não fazem nada: o clique é cancelado, então não há envio duplo.
// O disabled de fora do loading continua sendo o atributo de verdade. Durante o loading
// ele vale como aria-disabled, para o botão clicado não perder o foco quando quem chama
// passa disabled={salvando} junto com loading={salvando}.
export function Button({ variant = 'primary', size = 'md', loading, disabled, className, children, icon: Icon, onClick, 'aria-describedby': describedBy, ...props }) {
  const busyId = useId()
  const busy = !!loading
  function handleClick(event) {
    if (busy) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    onClick?.(event)
  }
  const description = [describedBy, busy ? busyId : null].filter(Boolean).join(' ') || undefined
  return (
    <button
      disabled={busy ? undefined : disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      aria-describedby={description}
      onClick={handleClick}
      className={cn('inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all duration-300 ease-out active:translate-y-px disabled:opacity-50 disabled:pointer-events-none aria-disabled:opacity-60 aria-disabled:active:translate-y-0 aria-busy:cursor-wait', VARIANTS[variant], SIZES[size], className)}
      {...props}
    >
      {busy ? <Loader2 aria-hidden="true" size={16} className="animate-spin" /> : Icon && <Icon aria-hidden="true" size={16} />}
      {children}
      {busy && <span id={busyId} hidden>{BUTTON_BUSY_TEXT}</span>}
    </button>
  )
}
