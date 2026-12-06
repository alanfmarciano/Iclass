import { cn } from '../../lib/cn'

// Rótulo de seção em maiúsculas com régua ("rótulo de museu" do mockup v3).
// `action` fica à direita da régua — link ou controle pequeno.
// O rótulo quebra linha quando falta espaço (F2b, rodada 2): com a letra em rem e a fonte da raiz
// em 125%, "Alunos que precisam de atenção" numa linha só empurrava a ação para fora da tela a
// 375 px. A régua some primeiro (largura mínima 0) e a ação nunca encolhe.
export function SectionLabel({ children, action, className }) {
  return (
    <div className={cn('mb-3 flex items-center gap-3 text-2xs font-semibold uppercase tracking-[.16em] text-subtle', className)}>
      <span className="min-w-0 break-words">{children}</span>
      <span className="h-px min-w-0 flex-1 bg-border" aria-hidden="true" />
      {action && <span className="flex-none normal-case tracking-normal">{action}</span>}
    </div>
  )
}
