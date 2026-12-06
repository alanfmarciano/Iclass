import { useEffect } from 'react'
import { cn } from '../../lib/cn'

// Grupo de botões de filtro ou de modo (fase 4, AG14; contrato C-PRIMITIVOS do G2: ACS-14).
//
// Antes, cada tela fazia o seu grupo de botões (densidade da Chamada, modos do Login,
// filtros de Mensagens e da Identidade), e vários não diziam ao leitor de tela qual estava
// escolhido. Agora:
//
//   <SegmentedControl label="Densidade" value={densidade} onChange={setDensidade}
//     options={[{ value: 'confortavel', label: 'Confortável' }, { value: 'compacta', label: 'Compacta' }]} />
//
// - o grupo tem role="group" com o nome do label (ou aria-labelledby, se vier); um grupo
//   sem nome avisa no console em desenvolvimento (uma vez, não a cada render);
// - cada opção é um <button type="button"> com aria-pressed (true só na escolhida), na
//   ordem do Tab como qualquer botão (Enter e Espaço escolhem);
// - escolher a opção que já está escolhida não chama onChange;
// - opção desligada (disabled) fica no grupo, mas não é escolhida;
// - option.icon (um ícone do lucide) aparece antes do texto; option.hideLabel deixa só o
//   ícone na tela e o texto só para o leitor de tela (o nome do botão) e no title;
// - option.description vira o title (dica ao passar o mouse);
// - size 'sm' | 'md' (padrão); fullWidth divide a largura entre as opções; na tela
//   estreita o grupo quebra a linha em vez de criar rolagem de lado.
// Para abas (conteúdo que troca embaixo), use Tabs; este é só para filtro ou modo.

const SIZES = {
  sm: 'min-h-[36px] px-2.5 text-xs',
  md: 'min-h-[40px] px-3 text-sm',
}

// Avisa uma vez por grupo (e não a cada render) que falta o nome.
function useWarnUnnamed(unnamed) {
  useEffect(() => {
    if (unnamed && typeof console !== 'undefined' && import.meta.env?.DEV) {
      console.warn('SegmentedControl sem nome: passe label ou aria-labelledby (o leitor de tela lê o nome do grupo).')
    }
  }, [unnamed])
}

export function SegmentedControl({
  label,
  'aria-labelledby': labelledBy,
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  disabled = false,
  className,
  id,
}) {
  const list = (options || []).filter((option) => option && option.value !== undefined && option.value !== null)
  useWarnUnnamed(!label && !labelledBy)
  if (list.length === 0) return null

  function choose(option) {
    if (disabled || option.disabled || option.value === value) return
    onChange?.(option.value)
  }

  return (
    <div
      id={id}
      role="group"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className={cn('flex max-w-full flex-wrap gap-1 rounded-lg border border-border bg-surface-2 p-1', fullWidth ? 'w-full' : 'w-fit', className)}
    >
      {list.map((option) => {
        const selected = option.value === value
        const Icon = option.icon
        const off = disabled || !!option.disabled
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={selected}
            title={option.description || (option.hideLabel ? option.label : undefined)}
            disabled={off}
            onClick={() => choose(option)}
            className={cn(
              'inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              SIZES[size] || SIZES.md,
              fullWidth && 'flex-1',
              selected ? 'bg-surface text-text shadow-sm ring-1 ring-[var(--border-strong)]' : 'text-muted hover:bg-surface hover:text-text',
            )}
          >
            {Icon && <Icon size={size === 'sm' ? 14 : 16} aria-hidden="true" className="shrink-0" />}
            {option.hideLabel ? <span className="sr-only">{option.label}</span> : <span className="min-w-0 break-words">{option.label}</span>}
          </button>
        )
      })}
    </div>
  )
}

export default SegmentedControl
