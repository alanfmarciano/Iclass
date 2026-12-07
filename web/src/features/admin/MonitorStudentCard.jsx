import { useEffect, useId, useRef } from 'react'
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
// - StudentFocusDetails: trava com o motivo e o botão "Liberar", últimos registros de foco
//   e os selos (outro aparelho, troca de IP, sem tela cheia);
// - StudentIpDetails: o IP (só informação de apoio, nunca identidade: na escola e no
//   servidor da internet vários alunos podem aparecer com o mesmo endereço) e o selo
//   "Mesmo IP de ...";
// - KeystrokeButton: o teclado ao vivo, com o nome do aluno no nome acessível;
// - StudentQuickActions: a linha enxuta, com "Ver respostas" em ícone e o menu "Mais
//   ações de <aluno>" (ActionMenu: tempo, mensagem, versão e as ações da tentativa).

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

// Liberar a prova tira o botão da tela. Se o foco estava nele (teclado), ele vai para o menu
// "Mais ações" do mesmo aluno (a linha ou o cartão), em vez de cair no começo da página; se
// o professor foi para outro lugar antes da resposta, o foco fica onde ele está.
function useFocusAfterUnlock(locked) {
  const targetRef = useRef(null)
  useEffect(() => {
    if (locked || !targetRef.current) return
    const box = targetRef.current
    targetRef.current = null
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    ;(box.querySelector('[aria-haspopup="menu"]') || box.querySelector('button'))?.focus()
  }, [locked])
  return {
    hold: (event) => {
      const button = event.currentTarget
      targetRef.current = document.activeElement === button ? (button.closest('tr, article') || button.parentElement) : null
    },
    release: (event) => { if (event.relatedTarget) targetRef.current = null },
  }
}

// onUnlock: sem ele (aplicação encerrada), a trava aparece sem o botão. touch: 44 px (cartão).
// O botão fica junto do "Bloqueado", na coluna Foco: na coluna Ações, a turma real com um
// aluno travado fazia a tabela passar do quadro a 1366 px e abaixo (ajuste 1 do C2).
export function StudentFocusDetails({ row, onUnlock, touch = false }) {
  const recentLogs = (row.logs || []).slice(-2).map(focusLogLabel)
  const canUnlock = !!onUnlock && !!row.focusLocked
  const focusReturn = useFocusAfterUnlock(canUnlock)
  return (
    <>
      {row.focusLocked ? (
        <div>
          <Badge tone="danger">Bloqueado</Badge>
          {row.focusLockReason && <p className="mt-1 max-w-[220px] text-2xs text-subtle">{lockReasonLabel(row.focusLockReason)}</p>}
          {canUnlock && (
            <Button size="sm" variant="secondary" icon={Unlock} className={cn('mt-1', touch && '!h-11')} aria-label={`Liberar foco de ${studentName(row)}`} title="Liberar a prova travada" onClick={(event) => { focusReturn.hold(event); onUnlock(row.email) }} onBlur={focusReturn.release}>Liberar</Button>
          )}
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
        <span className={inline ? 'ml-1 inline-block' : 'mt-1 block'} title="Dois ou três alunos desta prova estão no mesmo endereço de rede, numa prova em que os outros têm endereços diferentes. Pode ser o mesmo aparelho."><Badge tone="warning">{same}</Badge></span>
      )}
    </>
  )
}

export function KeystrokeButton({ row, keystrokeMode, keystrokeLegacy, onOpen, touch = false }) {
  if (keystrokeMode === 'nada') return <span className="text-xs text-subtle">Desligado</span>
  const count = Number(row.keystrokeCount) || 0
  const suspicious = Number(row.suspiciousCount) || 0
  return (
    <button
      type="button"
      className={cn('inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-2', touch ? 'min-h-[2.75rem] min-w-[2.75rem]' : 'min-h-[2rem]')}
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

// A linha enxuta (D10): "Ver respostas" vira ícone com o nome do aluno e o resto vai para
// o menu; "Liberar" (a prova travada) fica visível, junto do "Bloqueado" (StudentFocusDetails).
// - Na tabela os botões ficam numa linha só (flex-nowrap): com a turma real (13 alunos e
//   texto longo em Foco), a coluna encolhia até o tamanho de um botão e o ícone e o menu
//   ficavam um embaixo do outro, com 93 px por aluno (ajuste 1 do C2).
// - No cartão (touch: celular e tablet) os botões têm 44 px. As medidas vão com "!" (como
//   no QuestionEditor): o cn() só junta as classes, e no CSS gerado o h-8 e o px-3 do
//   Button "sm" vêm depois do h-11 e do px-0, então ganhavam (o "Ver respostas" ficava com
//   32 px de altura e, na tabela, o ícone espremido em 6 px de largura).
export function StudentQuickActions({ row, canSeeAnswers, menuItems, onAnswers, touch = false }) {
  const name = studentName(row)
  return (
    <div className={cn('flex items-center gap-1', touch ? 'flex-wrap' : 'flex-nowrap')}>
      {canSeeAnswers && (
        <Button size="sm" variant="secondary" icon={Eye} className={touch ? '!h-11 !w-11 !px-0' : '!w-8 !px-0'} aria-label={`Ver respostas de ${name}`} title="Ver respostas" onClick={() => onAnswers(row)} />
      )}
      <ActionMenu label={`Mais ações de ${name}`} items={menuItems} size={touch ? 'md' : 'sm'} buttonClassName={touch ? '!h-11 !w-11' : undefined} />
    </div>
  )
}

// O aluno no celular e no tablet (abaixo de lg; D10): no lugar da linha de 9 colunas, que
// rolava de lado e escondia Foco e Ações, um cartão com nome, ações, situação, tempo,
// progresso, teclado, foco e o IP.
export function MonitorStudentCard({ row, timerText, notStarted, keystrokeMode, keystrokeLegacy, onOpenKeystrokes, onUnlock, actions }) {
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
          <dd><KeystrokeButton row={row} keystrokeMode={keystrokeMode} keystrokeLegacy={keystrokeLegacy} onOpen={onOpenKeystrokes} touch /></dd>
        </div>
        <div className="col-span-3 min-w-0">
          <dt className="text-subtle">Foco</dt>
          <dd><StudentFocusDetails row={row} onUnlock={onUnlock} touch /></dd>
        </div>
        <div className="col-span-3 min-w-0">
          <dt className="text-subtle">IP</dt>
          <dd><StudentIpDetails row={row} inline /></dd>
        </div>
      </dl>
    </article>
  )
}
