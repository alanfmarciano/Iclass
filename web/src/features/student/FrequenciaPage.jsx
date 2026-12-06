import { ArrowLeft, CalendarX2, UserCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '../../components/ui/Badge'
import { Card, CardBody, CardHeader } from '../../components/ui/Card'
import { PageHeader } from '../../components/ui/PageHeader'
import { HelpLink } from '../../components/ui/HelpLink'
import { PageState } from '../../components/ui/PageState'
import { useApi } from '../../hooks/useApi'
import { useStudent } from './useStudent'
import { attendancePath } from './attendancePath'

// Frequência do aluno (/aluno/frequencia; fase 3, B18 / P4-S13, FUN-17; D20 do P4). Tudo
// vem pronto de GET /api/student/attendance, pela mesma conta do boletim: a frequência
// geral e o limite (a frequência mínima do curso ou o limite da turma), uma linha por
// disciplina com as faltas e as que ainda pode ter, e os dias com falta do último ano. A
// tela não calcula nada. Chega pelo cartão Frequência do Início.

const pct = (value) => (value === null || value === undefined ? '—' : `${value}%`)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// 'AAAA-MM-DD' como "seg., 10/03/2026" (sem fuso: a data civil da escola).
export function dayLabel(ymd) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''))
  if (!match) return String(ymd || '')
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)
  const weekday = date.toLocaleDateString('pt-BR', { weekday: 'short' })
  return `${weekday} ${match[3]}/${match[2]}/${match[1]}`
}

// "Pode faltar mais 4 aulas" (null: o curso não tem carga ou frequência mínima para contar).
export function remainingText(value) {
  if (value === null || value === undefined) return ''
  if (value <= 0) return 'Não pode faltar mais'
  return `Pode faltar mais ${plural(value, 'aula', 'aulas')}`
}

// Dia marcado só pela presença automática (a hora em que entrou no IClass): conta como no
// boletim, mas não é a chamada do professor. O texto não promete que a chamada ainda vem
// (o dia pode ser de semanas atrás e o professor nunca ter feito a chamada).
export const AUTOMATIC_NOTE = 'Marcada pela hora em que você entrou no IClass, sem chamada do professor nesse dia. Se estiver errada, fale com o professor: ele pode corrigir na chamada.'

// Selos da página com 14 px (Badge size 'sm'), o mínimo do desenho no celular; o padrão é 12 px.
const BADGE_SIZE = 'sm'

// "3 faltas foram marcadas pela hora do seu acesso, em dias sem chamada do professor."
export function automaticSummary(n) {
  if (!n || n <= 0) return ''
  return `${n === 1 ? '1 falta foi marcada' : `${n} faltas foram marcadas`} pela hora do seu acesso, em ${n === 1 ? 'dia' : 'dias'} sem chamada do professor.`
}

function statusText(aula) {
  if (aula.status === 'justificada') return aula.contaComoFalta ? 'justificada (conta como falta)' : 'abonada'
  return 'falta'
}

function Bar({ value, limite }) {
  const safe = Math.max(0, Math.min(100, Number(value) || 0))
  const below = value !== null && value !== undefined && limite !== null && limite !== undefined && value < limite
  return (
    <div className="relative h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
      <div className={`h-full rounded-full ${below ? 'bg-danger' : 'bg-success'}`} style={{ width: `${value === null || value === undefined ? 0 : safe}%` }} />
      {limite !== null && limite !== undefined && <span className="absolute top-0 h-full w-0.5 bg-text opacity-60" style={{ left: `${Math.max(0, Math.min(100, limite))}%` }} />}
    </div>
  )
}

function DisciplineCard({ item, limite }) {
  const remaining = remainingText(item.faltasPermitidasRestantes)
  const below = item.frequencia !== null && item.frequencia !== undefined && limite !== null && limite !== undefined && item.frequencia < limite
  return (
    <li className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-[0.9375rem] font-semibold text-text">{item.nome}</h3>
        <strong className={`text-lg tabular-nums ${below ? 'text-danger' : 'text-text'}`}>{pct(item.frequencia)}</strong>
      </div>
      <div className="mt-2"><Bar value={item.frequencia} limite={limite} /></div>
      <p className="mt-2 text-sm text-muted">
        {item.aulas ? `${plural(item.presencas, 'presença', 'presenças')} e ${plural(item.faltas, 'falta', 'faltas')} em ${plural(item.aulas, 'aula', 'aulas')}` : 'Nenhuma aula lançada ainda'}
        {item.justificadas ? ` · ${plural(item.justificadas, 'abonada', 'abonadas')}` : ''}
        {item.aulasPrevistas ? ` · ${plural(item.aulasPrevistas, 'aula prevista', 'aulas previstas')}` : ''}
      </p>
      {remaining && <p className={`mt-1 text-sm font-medium ${item.faltasPermitidasRestantes <= 0 ? 'text-danger' : 'text-text'}`}>{remaining}</p>}
    </li>
  )
}

export default function FrequenciaPage() {
  const { email, courseId, studentClass } = useStudent()
  const ready = !!(email && courseId && studentClass)
  const api = useApi(ready ? attendancePath(courseId, studentClass) : null, [email, courseId, studentClass])
  const data = api.data || {}
  const disciplinas = Array.isArray(data.porDisciplina) ? data.porDisciplina : []
  const faltas = Array.isArray(data.faltas) ? data.faltas : []
  const limite = data.limite ?? null
  const remaining = remainingText(data.faltasPermitidasRestantes)

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link to="/aluno" className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-muted hover:text-text"><ArrowLeft size={15} aria-hidden="true" /> Início</Link>
      <PageHeader title="Frequência" subtitle={studentClass ? `Turma ${studentClass}: suas presenças e faltas, por disciplina.` : 'Suas presenças e faltas, por disciplina.'}>
        <HelpLink topic="frequencia" doc="aluno" className="h-11 w-11" />
      </PageHeader>
      {!ready ? <p className="text-sm text-muted">Escolha uma turma para ver a frequência.</p> : (
        <PageState loading={api.loading} error={api.error} onRetry={api.refetch}>
          <Card>
            <CardBody className="pt-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="grid h-12 w-12 place-items-center rounded-xl bg-info-soft text-info"><UserCheck size={22} aria-hidden="true" /></span>
                  <div>
                    <p className="text-sm text-muted">Frequência geral</p>
                    <p className={`text-3xl font-semibold tabular-nums ${data.abaixoDoLimite ? 'text-danger' : 'text-text'}`}>{pct(data.frequencia)}</p>
                  </div>
                </div>
                {limite !== null && <Badge size={BADGE_SIZE} tone={data.abaixoDoLimite ? 'danger' : 'success'}>{data.abaixoDoLimite ? `Abaixo do mínimo de ${limite}%` : `Mínimo: ${limite}%`}</Badge>}
              </div>
              <div className="mt-4"><Bar value={data.frequencia} limite={limite} /></div>
              <p className="mt-3 text-sm text-muted">
                {data.aulas ? `${plural(data.presencas || 0, 'presença', 'presenças')} e ${plural(data.faltasTotal || 0, 'falta', 'faltas')} em ${plural(data.aulas, 'aula', 'aulas')} lançadas.` : 'Nenhuma aula lançada ainda.'}
                {data.justificadas ? ` ${plural(data.justificadas, 'falta abonada não conta', 'faltas abonadas não contam')}.` : ''}
              </p>
              {data.faltasAutomaticas > 0 && <p className="mt-1 text-sm text-muted">{automaticSummary(data.faltasAutomaticas)}</p>}
              {remaining && <p className="mt-1 text-sm font-medium text-text">{remaining} no período letivo.</p>}
              {limite !== null && data.limiteOrigem === 'turma' && <p className="mt-1 text-sm text-muted">O mínimo de {limite}% é o aviso da sua turma. A escola confirma o que vale para aprovação.</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Por disciplina" />
            <CardBody>
              {disciplinas.length === 0 ? <p className="text-sm text-muted">Nenhuma aula lançada ainda.</p> : (
                <ul className="space-y-3">{disciplinas.map((item) => <DisciplineCard key={item.id || 'sem'} item={item} limite={limite} />)}</ul>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Dias com falta" subtitle="Do último ano, do mais recente para o mais antigo." />
            <CardBody>
              {faltas.length === 0 ? <p className="flex items-center gap-2 text-sm text-muted"><CalendarX2 size={16} aria-hidden="true" /> Nenhuma falta no último ano.</p> : (
                <ul className="divide-y divide-border">
                  {faltas.map((dia) => (
                    <li key={dia.date} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-[0.9375rem] capitalize text-text">{dayLabel(dia.date)}</strong>
                        <span className="flex flex-wrap gap-1.5">
                          {dia.automatica && <Badge size={BADGE_SIZE} tone="info">Pelo seu acesso</Badge>}
                          {dia.justificativa && <Badge size={BADGE_SIZE} tone={dia.justificativa.abonado ? 'success' : 'warning'}>{dia.justificativa.tipoRotulo}{dia.justificativa.abonado ? ' · abonada' : ''}</Badge>}
                        </span>
                      </div>
                      {dia.automatica && <p className="mt-1 text-sm text-muted">{AUTOMATIC_NOTE}</p>}
                      <ul className="mt-1 space-y-0.5 text-sm text-muted">
                        {dia.aulas.map((aula) => <li key={aula.ordem}>{aula.ordem}ª aula · {aula.disciplina}: {statusText(aula)}</li>)}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-4 text-sm text-muted">Achou algo errado? Fale com o professor da disciplina ou com a secretaria.</p>
            </CardBody>
          </Card>
        </PageState>
      )}
    </div>
  )
}
