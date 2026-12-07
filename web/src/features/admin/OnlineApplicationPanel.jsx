import { CheckCircle2, FileText, MonitorPlay, Pause, Play, Square, Users, XCircle } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { controlsFor, hasControl } from './applicationControl'

// Cartão "Aplicação online" da tela Provas (fase 4, C2; G4-S9, D11 do G4: UXI-19). Saiu do
// ProvasPage (regra R8). Antes ele mostrava Pausar, Retomar, Finalizar e Bloquear sempre,
// também sem aplicação ou com a prova só preparada, e sem aplicação o Pausar ia para a rota
// antiga server-exam-control, que gravava a turma como pausada sem prova nenhuma. Agora os
// controles vêm de controlsFor (o mesmo do Monitor), só os que a tela de montagem oferece:
// - preparada ou agendada: "Abrir Monitor" (é lá que se inicia) e "Cancelar aplicação";
// - sala de espera ou em andamento: Pausar e Finalizar; pausada: Retomar e Finalizar;
// - encerrada, cancelada ou sem aplicação: nenhum.
// onControl(id) recebe pausar, retomar, finalizar ou cancelar.
const PROVAS_CONTROLS = [
  { id: 'pausar', icon: Pause, variant: 'secondary', busy: 'pause' },
  { id: 'retomar', icon: Play, variant: 'secondary', busy: 'resume' },
  { id: 'cancelar', icon: XCircle, variant: 'secondary', busy: 'cancel' },
  { id: 'finalizar', icon: Square, variant: 'destructive', busy: 'finish' },
]

function audienceTone(application) {
  return application.finalidade === 'segunda_chamada' || application.finalidade === 'recuperacao' || Array.isArray(application.participants) ? 'info' : 'neutral'
}

export function OnlineApplicationPanel({
  activeApplication,
  runningApplication,
  busy,
  scheduled = false,
  runningMessage,
  describeAudience,
  onSave,
  onOpenMonitor,
  onAudience,
  onControl,
}) {
  const controls = controlsFor(activeApplication)
  const open = !!activeApplication && !['finalizada', 'cancelada', 'sem_aplicacao'].includes(controls.estado)
  const monitorShown = !!runningApplication && runningApplication.id === activeApplication?.id
  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center gap-2">
        <span className="w-8 h-8 grid place-items-center rounded-md bg-success-soft text-success"><CheckCircle2 size={17} /></span>
        <div>
          <h3 className="text-sm font-bold text-text">Aplicação online</h3>
          <p className="text-xs text-muted">Salvar, preparar e depois iniciar pelo monitor</p>
        </div>
      </div>
      {runningApplication && (
        <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-2">
          <p className="text-sm text-text"><b>Prova em andamento nesta turma.</b> Encerre-a pelo Monitor (salvando ou desconsiderando as respostas) antes de preparar outra aplicação. Perdeu o token? Gere outro no Monitor, sem encerrar a prova.</p>
          <Button size="sm" variant="secondary" icon={Play} onClick={() => onOpenMonitor(runningApplication)}>Abrir Monitor</Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button icon={FileText} loading={busy === 'saveOnline'} onClick={() => onSave(false)}>Salvar online</Button>
        <Button icon={Play} loading={busy === 'prepare'} disabled={!!runningApplication} title={runningApplication ? runningMessage : undefined} onClick={() => onSave(true)}>Preparar e abrir monitor</Button>
      </div>
      <p className="text-xs text-warning">{scheduled ? 'Preparar com agenda: a prova abre sozinha no horário escolhido em “Quando”. Antes disso, os alunos só veem o horário.' : 'Preparar ainda não libera a prova. No monitor, clique em “Iniciar prova e avisar alunos” ou abra a sala de espera.'}</p>
      {open && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={audienceTone(activeApplication)}>{describeAudience(activeApplication)}</Badge>
            <Button size="sm" variant="secondary" icon={Users} onClick={() => onAudience(activeApplication)}>Alunos desta aplicação</Button>
          </div>
          <div role="group" aria-label="Controles da aplicação" className="flex flex-wrap items-center gap-2" data-testid="provas-application-controls" data-estado={controls.estado}>
            <Badge tone="neutral" dot>{controls.rotulo}</Badge>
            {!monitorShown && <Button size="sm" variant="secondary" icon={MonitorPlay} onClick={() => onOpenMonitor(activeApplication)}>Abrir Monitor</Button>}
            {PROVAS_CONTROLS.filter((item) => hasControl(controls, item.id)).map((item) => (
              <Button key={item.id} size="sm" variant={item.variant} icon={item.icon} loading={busy === item.busy} onClick={() => onControl(item.id)}>{controls.rotulos[item.id]}</Button>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
