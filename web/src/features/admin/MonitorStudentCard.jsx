import { useId } from 'react'
import { Eye, Keyboard, Unlock } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { cn } from '../../lib/cn'
import { plural } from '../../lib/plural'
import { displayEmail } from '../../lib/studentProfile'
import { keystrokeColumnLabel, keystrokeWatchTitle } from '../../lib/keystrokeModes'
import { attemptCountLabel, deliveryLabel, deliveryTone } from './attemptDelivery'
import { focusLogLabel, lockReasonLabel, sameIpLabel, sessionRowBadges } from './monitorLogs'

// Pedaços da linha do aluno no Monitor e o cartão do aluno no celular e no tablet (fase 4,
// C2; G4-S9, D10 do G4: UXI-19, UXI-06). Saíram do MonitorPage (regra R8) para a tabela (a
// partir de lg) e o cartão (abaixo de lg, MonitorStudentCard) mostrarem o mesmo:
// - StudentStatusDetails: situação, tentativa, entrega, reabertura e anulação;
// - StudentFocusDetails: trava com o motivo, últimos registros de foco e os selos (outro
//   aparelho, troca de IP, sem tela cheia);
// - StudentIpDetails: o IP (só informação de apoio, nunca identidade: na escola e no
//   servidor da internet vários alunos podem aparecer com o mesmo endereço) e o selo
//   "Mesmo IP de ...";
// - KeystrokeButton: o teclado ao vivo, com o nome do aluno no nome acessível;
// - StudentQuickActions: a linha enxuta, com "Ver respostas" em ícone, "Foco" só com a
//   prova travada e o menu "Mais ações de <aluno>" (ActionMenu: tempo, mensagem, versão e
//   as ações da tentativa).

export const STUDENT_STATUS = {
  online: ['success', 'Online'],
  active: ['success', 'Online'],
  blur: ['warning', 'Saiu da aba'],
  absent: ['neutral', 'Ausente'],
  ausente: ['neutral', 'Ausente'],
  finished: ['info', 'Finalizou'],
  focus_locked: ['danger', 'Foco bloqueado'],
  time_over: ['warning', 'Tempo esgotado'],
  discarded: ['neutral', 'Desconsiderada'],
}

// Entrega anulada por integridade (P3-S4a, P-B1): o que a linha do aluno mostra.
const INTEGRITY_ROW_LABELS = {
  zero: 'Tentativa anulada: nota zero',
  desconsiderar: 'Tentativa anulada: não conta',
}

export function studentName(row) {
  return row?.name || displayEmail(row?.email)
}

// Linha do aluno com a tentativa reaberta: pelo professor (Reabrir prova) ou pelo
// "+N min" da turma.
function reopenedRowLabel(row) {
  const base = row.reopenedByInstructor ? 'Reaberta pelo professor' : 'Reaberta com o tempo extra da turma'
  return row.focusLocked ? `${base}: desbloqueie para o aluno continuar` : base
}

export function StudentStatusDetails({ row }) {
  const [tone, label] = STUDENT_STATUS[row.status] || ['neutral', row.status || '-']
  return (
    <>
      <Badge tone={tone} dot>{label}</Badge>
      {attemptCountLabel(row) && <p className="mt-1 text-2xs font-medium text-muted">{attemptCountLabel(row)}</p>}
      {row.status === 'time_over' && <p className="mt-1 text-2xs text-subtle">Entrega automática em instantes</p>}
      {row.status === 'discarded' && <p className="mt-1 max-w-[220px] text-2xs text-subtle">Tentativa em andamento desconsiderada no encerramento</p>}
      {row.status === 'finished' && deliveryLabel(row) && <p className={`mt-1 max-w-[220px] text-2xs ${deliveryTone(row) === 'warning' ? 'text-warning' : 'text-subtle'}`}>{deliveryLabel(row)}</p>}
      {row.status !== 'finished' && row.reopenedAt && <p className="mt-1 max-w-[220px] text-2xs text-subtle">{reopenedRowLabel(row)}</p>}
      {INTEGRITY_ROW_LABELS[row.integrity] && <p className="mt-1"><Badge tone="danger">{INTEGRITY_ROW_LABELS[row.integrity]}</Badge></p>}
    </>
  )
}

export function StudentFocusDetails({ row }) {
  const recentLogs = (row.logs || []).slice(-2).map(focusLogLabel)
  return (
    <>
      {row.focusLocked ? (
        <div>
          <Badge tone="danger">Bloqueado</Badge>
          {row.focusLockReason && <p className="mt-1 max-w-[220px] text-2xs text-subtle">{lockReasonLabel(row.focusLockReason)}</p>}
        </div>
      ) : recentLogs.length > 0 ? <span className="text-xs text-muted">{recentLogs.join(' | ')}</span> : <span className="text-subtle">ok</span>}
      {sessionRowBadges(row).map((badge) => (
        <div key={badge.key} className="mt-1" title={badge.title}><Badge tone={badge.tone}>{badge.text}</Badge></div>
      ))}
      {row.fullscreenUnsupported && (
        <div className="mt-1" title="O navegador do aluno não permite tela cheia (iPhone). A prova seguiu sem ela; foco e aba continuam monitorados."><Badge tone="info">Sem tela cheia</Badge></div>
      )}
    </>
  )
}

export function StudentIpDetails({ row, inline = false }) {
  const same = sameIpLabel(row, (person) => person?.name || displayEmail(person?.email))
  return (
    <>
      <span className="font-mono text-xs text-muted">{row.ip || '-'}</span>
      {same && (
        <span className={inline ? 'ml-1 inline-block' : 'mt-1 block'} title="Dois ou três alunos desta prova estão no mesmo endereço de rede, numa sala em que os outros têm endereços diferentes. Pode ser o mesmo aparelho."><Badge tone="warning">{same}</Badge></span>
      )}
    </>
  )
}

export function KeystrokeButton({ row, keystrokeMode, keystrokeLegacy, onOpen }) {
  if (keystrokeMode === 'nada') return <span className="text-xs text-subtle">Desligado</span>
  const count = Number(row.keystrokeCount) || 0
  const suspicious = Number(row.suspiciousCount) || 0
  return (
    <button
      type="button"
      className="inline-flex min-h-[2rem] items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-2"
      onClick={() => onOpen(row)}
      title={keystrokeWatchTitle(keystrokeMode, keystrokeLegacy)}
      aria-label={`${keystrokeColumnLabel(keystrokeMode, keystrokeLegacy)} de ${studentName(row)}: ${count}${suspicious ? `, ${plural(suspicious, 'suspeito', 'suspeitos')}` : ''}`}
    >
      <Keyboard size={13} aria-hidden="true" />
      <span className="font-mono">{count}</span>
      {suspicious > 0 && <Badge tone="danger">{suspicious}</Badge>}
    </button>
  )
}

// A linha enxuta (D10): "Ver respostas" vira ícone com o nome do aluno; "Foco" (liberar a
// prova travada) fica visível porque é a ação urgente; o resto vai para o menu. No cartão
// (touch: celular e tablet) os botões têm 44 px.
export function StudentQuickActions({ row, canSeeAnswers, finished, menuItems, onAnswers, onUnlock, touch = false }) {
  const name = studentName(row)
  const size = touch ? 'h-11 min-w-[2.75rem]' : ''
  return (
    <div className="flex flex-wrap items-center gap-1">
      {canSeeAnswers && (
        <Button size="sm" variant="secondary" icon={Eye} className={cn('px-0 w-8', touch && 'w-11', size)} aria-label={`Ver respostas de ${name}`} title="Ver respostas" onClick={() => onAnswers(row)} />
      )}
      {!finished && row.focusLocked && (
        <Button size="sm" variant="secondary" icon={Unlock} className={size} aria-label={`Liberar foco de ${name}`} title="Liberar a prova travada" onClick={() => onUnlock(row.email)}>Foco</Button>
      )}
      <ActionMenu label={`Mais ações de ${name}`} items={menuItems} size={touch ? 'md' : 'sm'} />
    </div>
  )
}

// O aluno no celular e no tablet (abaixo de lg; D10): no lugar da linha de 9 colunas, que
// rolava de lado e escondia Foco e Ações, um cartão com nome, ações, situação, tempo,
// progresso, teclado, foco e o IP.
export function MonitorStudentCard({ row, timerText, notStarted, keystrokeMode, keystrokeLegacy, onOpenKeystrokes, actions }) {
  const titleId = useId()
  return (
    <article aria-labelledby={titleId} className="rounded-xl border border-border bg-surface p-3" data-testid="monitor-student-card">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-[10rem] flex-1">
          <h3 id={titleId} className="break-words font-medium text-text">{studentName(row)}</h3>
          <p className="break-all text-xs text-muted">{displayEmail(row.email)}</p>
        </div>
        {actions}
      </div>
      <div className="mt-2"><StudentStatusDetails row={row} /></div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div className="min-w-0">
          <dt className="text-subtle">Tempo</dt>
          <dd className={notStarted ? 'text-subtle' : 'font-mono text-muted'}>{timerText}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-subtle">Progresso</dt>
          <dd className="font-mono text-muted">{row.progress || '-'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-subtle">{keystrokeColumnLabel(keystrokeMode, keystrokeLegacy)}</dt>
          <dd><KeystrokeButton row={row} keystrokeMode={keystrokeMode} keystrokeLegacy={keystrokeLegacy} onOpen={onOpenKeystrokes} /></dd>
        </div>
        <div className="col-span-3 min-w-0">
          <dt className="text-subtle">Foco</dt>
          <dd><StudentFocusDetails row={row} /></dd>
        </div>
        <div className="col-span-3 min-w-0">
          <dt className="text-subtle">IP</dt>
          <dd><StudentIpDetails row={row} inline /></dd>
        </div>
      </dl>
    </article>
  )
}
