import { Clock } from 'lucide-react'
import { plural } from '../../lib/plural'

// Relógio do Monitor (fase 4, C1; ACS-12, D6 do G1). Muda a cada segundo e por isso fica
// FORA de região viva: antes o bloco era aria-live="polite" e o leitor de tela do professor
// falava o relógio sem parar. Quem quiser saber o tempo lê o bloco; o que precisa ser ouvido
// sem olhar a tela (trava nova de um aluno) vai pelo anunciador (monitorLockAnnouncer.js).
// timer: resultado de resolveMonitorTimer (monitorTimer.js); format: segundos → texto.
export function MonitorTimerCard({ finished = false, timer = {}, timerEnabled = true, format = String }) {
  const started = timer.started === true
  const remaining = timer.remaining
  const urgent = !finished && started && remaining != null && remaining <= 300
  const tone = finished ? 'text-info' : urgent ? 'text-danger' : null
  const label = finished
    ? 'Aplicação'
    : timer.collective
      ? (started ? 'Tempo restante' : 'Duração da prova')
      : (started ? 'Menor tempo restante' : 'Duração por aluno')
  return (
    <div className="rounded-lg border border-border bg-surface-2 px-4 py-3 min-w-[190px]" data-monitor-relogio="">
      <p className="text-2xs font-semibold uppercase text-muted">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <Clock size={17} aria-hidden="true" className={tone || 'text-primary'} />
        <span className={`font-mono text-xl font-bold tabular-nums ${tone || 'text-text'}`}>
          {finished ? 'Encerrada' : !timerEnabled ? 'Desativado' : format(remaining)}
        </span>
      </div>
      {finished && (
        <p className="mt-1 text-2xs text-subtle">Cronômetros parados no encerramento</p>
      )}
      {!finished && timerEnabled && (
        <p className="mt-1 text-2xs text-subtle">
          {timer.collective
            ? (started ? 'Cronômetro coletivo da turma' : 'Inicia após a sala de espera')
            : (started
                ? plural(timer.activeCount, 'cronômetro individual em andamento', 'cronômetros individuais em andamento')
                : 'Começa quando cada aluno confirmar o início')}
        </p>
      )}
    </div>
  )
}
