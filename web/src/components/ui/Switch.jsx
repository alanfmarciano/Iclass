import { useEffect } from 'react'
import { cn } from '../../lib/cn'

// Interruptor de liga e desliga (role="switch"). Fase 4, B10 (G2-S1b e G5-S3b; UXA-21,
// ACS-10 e ENG-16; contratos C-PRIMITIVOS e C-TOKENS): o Switch sempre tem nome.
//
//   <Switch id="receber" checked={on} onChange={setOn} label="Receber mensagens de alunos" />
//   <Switch checked={on} onChange={setOn} ariaLabel="Liberar para a turma: Apostila de Unidade 1" />
//
// - nome: o label (texto ao lado, ligado ao botão pelo <label>) ou, quando a tela não mostra
//   texto ao lado, o ariaLabel (vira o aria-label do botão; também aceita aria-label ou
//   aria-labelledby). Com label, o ariaLabel não é usado: o leitor de tela lê o mesmo texto
//   da tela (WCAG 2.5.3). Sem nenhum dos dois, avisa no console em desenvolvimento (uma vez,
//   não a cada render), e o axe acusa button-name (eram 10 em /materiais);
// - estado em aria-checked (sempre true ou false); clique, Espaço e Enter trocam, porque é um
//   <button>; desligado (disabled) não troca;
// - contraste (WCAG 1.4.11): o trilho desligado é o --switch-off e o ligado é a cor da escola
//   com borda --primary-text, as duas com 3:1 ou mais sobre os fundos de tela (o --primary-text
//   passa de 4,5:1 com qualquer cor de escola); o botão branco tem borda --border-input. Antes
//   o trilho desligado era o --surface-2 (1,12:1 sobre o cartão) e o botão branco sumia nele.
//   As bordas também desenham o interruptor no alto contraste do Windows, que apaga os fundos.

// Avisa uma vez por interruptor (e não a cada render) que falta o nome.
function useWarnUnnamed(unnamed) {
  useEffect(() => {
    if (unnamed && typeof console !== 'undefined' && import.meta.env?.DEV) {
      console.warn('Switch sem nome: passe label ou ariaLabel (o leitor de tela lê o nome do interruptor).')
    }
  }, [unnamed])
}

export function Switch({
  checked,
  onChange,
  label,
  ariaLabel,
  'aria-label': ariaLabelAttribute,
  'aria-labelledby': labelledBy,
  'aria-describedby': describedBy,
  id,
  disabled = false,
}) {
  const hasLabel = Boolean(label)
  const name = hasLabel ? undefined : (ariaLabel || ariaLabelAttribute || undefined)
  const nameFrom = hasLabel ? undefined : (labelledBy || undefined)
  useWarnUnnamed(!hasLabel && !name && !nameFrom)
  const on = Boolean(checked)
  return (
    <label htmlFor={id} className={cn('inline-flex items-center gap-2 select-none', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <button id={id} type="button" role="switch" aria-checked={on} aria-label={name} aria-labelledby={nameFrom} aria-describedby={describedBy || undefined}
        disabled={disabled} onClick={() => { if (!disabled) onChange?.(!on) }}
        className={cn('relative h-6 w-10 shrink-0 rounded-full border transition', on ? 'border-[var(--primary-text)] bg-primary' : 'border-switch-off bg-switch-off')}>
        {/* Com a borda de 1px do trilho, a área de dentro tem 38 x 22 px: o botão de 20 px fica a
            1px das bordas (17px = 38 - 20 - 1 quando ligado). */}
        <span aria-hidden="true" className={cn('absolute top-px h-5 w-5 rounded-full border border-border-input bg-white transition-all', on ? 'left-[17px]' : 'left-px')} />
      </button>
      {hasLabel && <span className="text-sm text-text">{label}</span>}
    </label>
  )
}
