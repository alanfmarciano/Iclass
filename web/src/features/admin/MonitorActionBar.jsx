import { useState } from 'react'
import { ArrowRight, BarChart3, CheckCircle2, Clock, History, Pause, Play, Send, Square, XCircle } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { CancelApplicationDialog } from './CancelApplicationDialog'
import { hasControl } from './applicationControl'

// Barra de controle da aplicação no Monitor (fase 4, C2; G4-S9, D10 e D11 do G4: UXI-19).
// Antes eram 8 botões sempre (Iniciar, Pausar, Sala de espera, +5 min, Aviso turma,
// Histórico, Analytics e Finalizar), que quebravam em duas linhas e deixavam "Finalizar"
// sozinho embaixo, e Pausar ou Finalizar apareciam na prova ainda não iniciada. Agora a
// barra mostra só o que cabe no estado (controlsFor, em applicationControl.js):
// - à esquerda, a ação de estado em destaque (Iniciar, Pausar, Retomar ou Liberar nota),
//   "+5 min", "Aviso à turma" (ou "Ver resultados" depois de encerrar) e "Mais ações";
// - em "Mais ações" (ActionMenu), as outras transições do estado (sala de espera, pausar
//   na sala de espera), "Histórico msgs", "Analytics" e "Cancelar aplicação" (preparada
//   ou agendada, que nunca começou; pede confirmação);
// - à direita, "Finalizar" (sala de espera, em andamento ou pausada).
// onControl(id) recebe o id do controle (iniciar, retomar, pausar, espera, maisTempo,
// aviso, liberarNotas, resultados, finalizar, cancelar). No cancelar (CancelApplicationDialog),
// a resposta null (o servidor recusou; o aviso de erro já saiu) deixa o diálogo aberto.
const ICONS = { iniciar: Play, retomar: Play, pausar: Pause, espera: Clock, maisTempo: Clock, aviso: Send, liberarNotas: CheckCircle2, resultados: ArrowRight, cancelar: XCircle, finalizar: Square }
// Ficam à vista quando cabem no estado; as outras transições vão para o menu.
const VISIBLE = ['maisTempo', 'aviso', 'resultados']
const IN_MENU = ['iniciar', 'retomar', 'pausar', 'espera']
// Mexem em nota: só com Resultados (page.results), como antes.
const NEEDS_RESULTS = new Set(['liberarNotas', 'resultados'])

export function MonitorActionBar({ controls, canResults = false, releaseBusy = false, onControl, onHistory, onAnalytics }) {
  const [confirmCancel, setConfirmCancel] = useState(false)
  const allowed = (id) => hasControl(controls, id) && (canResults || !NEEDS_RESULTS.has(id))
  const label = (id) => controls?.rotulos?.[id] || id
  const principal = controls?.principal && allowed(controls.principal) ? controls.principal : null
  const menuItems = [
    ...IN_MENU.filter((id) => id !== principal && allowed(id)).map((id) => ({ id, label: label(id), icon: ICONS[id], onSelect: () => onControl(id) })),
    { id: 'historico', label: 'Histórico msgs', icon: History, onSelect: onHistory },
    canResults && { id: 'analytics', label: 'Analytics', icon: BarChart3, onSelect: onAnalytics },
    allowed('cancelar') && { type: 'separator', id: 'sep-cancelar' },
    allowed('cancelar') && { id: 'cancelar', label: label('cancelar'), icon: ICONS.cancelar, tone: 'danger', onSelect: () => setConfirmCancel(true) },
  ]
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="monitor-action-bar" data-estado={controls?.estado}>
      {principal && (
        <Button icon={ICONS[principal]} loading={principal === 'liberarNotas' && releaseBusy} onClick={() => onControl(principal)}>{label(principal)}</Button>
      )}
      {VISIBLE.filter((id) => id !== principal && allowed(id)).map((id) => (
        <Button key={id} variant="secondary" icon={ICONS[id]} onClick={() => onControl(id)}>{label(id)}</Button>
      ))}
      <ActionMenu label="Mais ações" showLabel items={menuItems} align="start" />
      {allowed('finalizar') && (
        <Button variant="destructive" icon={Square} className="ml-auto" onClick={() => onControl('finalizar')}>{label('finalizar')}</Button>
      )}
      <CancelApplicationDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => onControl('cancelar')} />
    </div>
  )
}
