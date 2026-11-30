import { cn } from '../../lib/cn'
const MAP = {
  neutral: 'bg-surface-2 text-muted', success: 'bg-success-soft text-success',
  danger: 'bg-danger-soft text-danger', warning: 'bg-warning-soft text-warning', info: 'bg-info-soft text-info',
}
// size: 'xs' (padrão, 12 px) ou 'sm' (14 px, para telas do celular com texto mínimo de 14 px).
const SIZE = { xs: 'text-xs', sm: 'text-sm' }
export function Badge({ tone = 'neutral', dot, size = 'xs', children, className }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium', SIZE[size] || SIZE.xs, MAP[tone], className)}>
      {dot && <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  )
}
