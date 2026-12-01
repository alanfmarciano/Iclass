import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeftRight, ShieldCheck } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Input } from '../../components/ui/Input'
import { Textarea } from '../../components/ui/Textarea'
import { TypedConfirm, typedConfirmMatches } from '../../components/ui/TypedConfirm'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { matchesSearch, normalizeSearch } from '../../lib/textSearch'
import { displayEmail } from '../../lib/studentProfile'
import { isAnonymizedStatus } from './studentDeletion'

// Mesclar cadastros do mesmo aluno (C22 / P4-S4: CRIT-05; D24 do P4), na ficha do
// Diretório ("Mesclar com..."), só do administrador (students.merge). Três passos no mesmo
// diálogo: escolher o outro cadastro pela busca; a prévia lado a lado (o que fica e o que
// sai, com "Trocar"), as contagens do que passa, as notas que mudam e os conflitos (os que
// bloqueiam desligam o botão); a confirmação digitando MESCLAR e o motivo. O servidor faz
// a cópia de segurança antes de gravar e confere tudo de novo
// (POST /api/admin/students/merge/preview e /api/admin/students/merge).
// - student: o cadastro aberto na ficha (fica, até "Trocar");
// - students: a lista do Diretório (/api/admin/students), para a busca;
// - onDone(keepId): depois de mesclar (a ficha abre o cadastro que ficou).
export const MERGE_WORD = 'MESCLAR'
export const MERGE_REASON_MIN = 3
export const MERGE_REASON_MAX = 500
export const MERGE_BACKUP_NOTICE = 'Antes de mesclar, o IClass faz uma cópia de segurança.'

const COUNT_LABELS = [
  ['notas', 'nota de prova', 'notas de prova'],
  ['presencas', 'presença', 'presenças'],
  ['progresso', 'unidade concluída', 'unidades concluídas'],
  ['caderno', 'texto do caderno', 'textos do caderno'],
  ['anotacoes', 'destaque nas apostilas', 'destaques nas apostilas'],
  ['forum', 'mensagem no fórum', 'mensagens no fórum'],
  ['certificados', 'certificado', 'certificados'],
  ['matriculas', 'matrícula', 'matrículas'],
]
const MAX_RESULTS = 8

function plural(count, one, many) { return `${count} ${count === 1 ? one : many}` }
function nameOf(student) { return (student?.nomeSocial && student.nomeSocial.trim()) || student?.name || student?.nome || '' }
function grade(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : 'sem nota'
}
function fmtDate(ms) {
  if (!ms) return ''
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pt-BR')
}
function classNames(student) {
  const raw = Array.isArray(student?.classes) && student.classes.length ? student.classes : (student?.studentClass ? [student.studentClass] : [])
  return raw.map((entry) => (typeof entry === 'string' ? entry : entry?.name)).filter(Boolean)
}
function sameMatricula(a, b) {
  const x = String(a?.matricula || '').replace(/\s+/g, '').toLowerCase()
  return !!x && x === String(b?.matricula || '').replace(/\s+/g, '').toLowerCase()
}
// O mesmo primeiro e último nome (sem acento): sugestão de duplicado quando a busca está vazia.
function sameName(a, b) {
  const parts = (value) => normalizeSearch(value).split(/\s+/).filter(Boolean)
  const x = parts(a?.name)
  const y = parts(b?.name)
  return x.length > 0 && y.length > 0 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1]
}
// Cadastro que pode entrar na mesclagem: nem anonimizado nem já mesclado em outro.
export function canMergeStudent(student) {
  return !!student && !!student.id && !student.mergedInto && !isAnonymizedStatus(student.status)
}

function StudentCard({ title, tone, summary }) {
  return (
    <div className={`rounded-lg border p-3 space-y-1 min-w-0 ${tone === 'sai' ? 'border-warning/40 bg-warning-soft' : 'border-success/40 bg-success-soft'}`} data-testid={`mesclar-${tone}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <p className="font-semibold text-text break-words">{summary.nomeSocial || summary.nome}</p>
      {summary.nomeSocial && summary.nome && <p className="text-xs text-muted break-words">{summary.nome}</p>}
      <p className="text-sm text-muted break-words"><span className="break-all">{summary.semEmail ? 'sem e-mail' : summary.email}</span>{summary.matricula ? ` · matrícula ${summary.matricula}` : ''}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={summary.situacao === 'Ativo' ? 'success' : 'neutral'}>{summary.situacao}</Badge>
        {summary.ultimoAcesso && <span className="text-xs text-muted">Último acesso em {fmtDate(summary.ultimoAcesso)}</span>}
      </div>
      <p className="text-sm text-muted break-words">{summary.turmas?.length ? `Turmas: ${summary.turmas.map((item) => item.nome).join(', ')}` : 'Sem turma'}</p>
    </div>
  )
}

export function MesclarAlunosDialog({ open, student, students = [], onClose, onDone }) {
  const toast = useToast()
  const [term, setTerm] = useState('')
  const [otherId, setOtherId] = useState(null)
  const [swapped, setSwapped] = useState(false)
  const [plan, setPlan] = useState(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setTerm(''); setOtherId(null); setSwapped(false); setPlan(null); setLoadError(''); setReason(''); setTyped('')
  }, [open, student?.id])

  const candidates = useMemo(() => (students || []).filter((item) => item && item.id !== student?.id && canMergeStudent(item)), [students, student?.id])
  const results = useMemo(() => {
    const wanted = term.trim()
    const list = wanted
      ? candidates.filter((item) => matchesSearch([item.name, item.nomeSocial, displayEmail(item), item.matricula], wanted))
      : candidates.filter((item) => sameMatricula(item, student) || sameName(item, student))
    return list.slice(0, MAX_RESULTS)
  }, [candidates, term, student])

  const keepId = swapped ? otherId : student?.id
  const mergeId = swapped ? student?.id : otherId

  useEffect(() => {
    if (!open || !otherId || !keepId || !mergeId) return undefined
    let alive = true
    setLoading(true); setLoadError(''); setPlan(null)
    api.post('/api/admin/students/merge/preview', { keepId, mergeId })
      .then((res) => { if (alive) setPlan(res) })
      .catch((err) => { if (alive) setLoadError(err.message || 'Não foi possível montar a prévia.') })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [open, otherId, keepId, mergeId])

  const trimmed = reason.trim()
  const reasonOk = trimmed.length >= MERGE_REASON_MIN && trimmed.length <= MERGE_REASON_MAX
  const blocked = !!plan?.bloqueado
  const canConfirm = !!plan && !blocked && reasonOk && typedConfirmMatches(typed, MERGE_WORD) && !busy
  const counts = plan ? COUNT_LABELS.filter(([key]) => Number(plan.contagens?.[key]) > 0).map(([key, one, many]) => plural(Number(plan.contagens[key]), one, many)) : []
  const others = plan && Array.isArray(plan.outros) ? plan.outros.filter((item) => Number(item.quantidade) > 0).map((item) => `${item.rotulo}: ${item.quantidade}`) : []
  const blocking = plan ? (plan.conflitos || []).filter((item) => item.bloqueia) : []
  const warnings = plan ? (plan.conflitos || []).filter((item) => !item.bloqueia) : []

  async function confirm() {
    if (!canConfirm) return
    setBusy(true)
    try {
      const res = await api.post('/api/admin/students/merge', { keepId, mergeId, confirm: typed.trim(), reason: trimmed })
      toast.success(res?.message || 'Cadastros mesclados.')
      onDone && onDone(res?.keepId || keepId)
    } catch (err) {
      // Bloqueio que apareceu depois da prévia (uma prova começou): a prévia mostra.
      if (err?.data && Array.isArray(err.data.conflitos) && plan) setPlan({ ...plan, conflitos: err.data.conflitos, bloqueado: true })
      toast.error(err.message || 'Não foi possível mesclar.')
    } finally { setBusy(false) }
  }

  function close() { if (!busy && onClose) onClose() }

  const choosing = !otherId
  const footer = choosing
    ? <Button variant="ghost" onClick={close}>Cancelar</Button>
    : <>
      <Button variant="ghost" onClick={() => { if (!busy) { setOtherId(null); setPlan(null); setSwapped(false) } }} disabled={busy}>Escolher outro</Button>
      <Button variant="ghost" onClick={close} disabled={busy}>Cancelar</Button>
      <Button variant="destructive" onClick={confirm} loading={busy} disabled={!canConfirm}>Mesclar</Button>
    </>

  return (
    <Modal open={open} onClose={close} size="lg" fullScreenOnPhone
      title={`Mesclar ${nameOf(student) || 'aluno'} com outro cadastro`}
      description="Para quando o mesmo aluno tem dois cadastros. Tudo do cadastro que sai passa para o que fica."
      footer={footer}>
      {choosing ? (
        <div className="space-y-3">
          <Input label="Buscar o outro cadastro" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Nome, e-mail ou matrícula" autoFocus />
          {!term.trim() && <p className="text-sm text-muted">{results.length ? 'Cadastros parecidos (mesmo nome ou mesma matrícula):' : 'Digite o nome, o e-mail ou a matrícula do outro cadastro.'}</p>}
          {term.trim() && !results.length && <p className="text-sm text-muted">Nenhum cadastro encontrado.</p>}
          <ul className="space-y-2" aria-label="Cadastros encontrados">
            {results.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium text-text break-words">{nameOf(item)}</p>
                  <p className="text-sm text-muted break-words"><span className="break-all">{displayEmail(item)}</span>{item.matricula ? ` · matrícula ${item.matricula}` : ''} · {item.status || 'Ativo'}</p>
                  {classNames(item).length > 0 && <p className="text-xs text-muted break-words">Turmas: {classNames(item).join(', ')}</p>}
                </div>
                <Button size="sm" variant="secondary" onClick={() => setOtherId(item.id)} aria-label={`Escolher ${nameOf(item)}`}>Escolher</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="space-y-4">
          {loading && <p className="text-sm text-muted">Montando a prévia...</p>}
          {loadError && <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{loadError}</p>}
          {plan && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <StudentCard title="Fica" tone="fica" summary={plan.fica} />
                <StudentCard title="Sai (fica Inativo, sem senha)" tone="sai" summary={plan.sai} />
              </div>
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" icon={ArrowLeftRight} onClick={() => setSwapped((value) => !value)} disabled={busy || loading}>Trocar</Button>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-text">Passa para o cadastro que fica</p>
                {counts.length || others.length
                  ? <p className="text-sm text-text" data-testid="mesclar-contagens">{[...counts, ...others].join(' · ')}</p>
                  : <p className="text-sm text-muted">O cadastro que sai não tem notas, presença nem outros registros.</p>}
                {Array.isArray(plan.turmasNovas) && plan.turmasNovas.length > 0 && <p className="text-sm text-muted">Turmas que o cadastro que fica ganha: {plan.turmasNovas.map((item) => item.nome).join(', ')}.</p>}
              </div>
              {Array.isArray(plan.notasQueMudam) && plan.notasQueMudam.length > 0 && (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-text">Notas que mudam</p>
                  <ul className="space-y-1 text-sm text-text" data-testid="mesclar-notas">
                    {plan.notasQueMudam.map((item, index) => (
                      <li key={`${item.turma}-${item.prova}-${index}`} className="break-words">{item.prova} ({item.turma}): {grade(item.antes)} → <b>{grade(item.depois)}</b> <span className="text-muted">(no outro cadastro: {grade(item.doOutro)})</span></li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted">As entregas dos dois viram tentativas da mesma prova, e vale a regra da prova (maior nota, última, média...).</p>
                </div>
              )}
              {blocking.length > 0 && (
                <div className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger space-y-1" role="alert" data-testid="mesclar-bloqueio">
                  <p className="font-semibold inline-flex items-center gap-1.5"><AlertTriangle size={16} />Não dá para mesclar agora</p>
                  {blocking.map((item, index) => <p key={`${item.tipo}-${index}`} className="break-words">{item.mensagem}</p>)}
                </div>
              )}
              {warnings.length > 0 && (
                <div className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-text space-y-1" data-testid="mesclar-avisos">
                  <p className="font-semibold">Confira antes</p>
                  <ul className="list-disc pl-5 space-y-1">{warnings.map((item, index) => <li key={`${item.tipo}-${index}`} className="break-words">{item.mensagem}</li>)}</ul>
                </div>
              )}
              <div className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text space-y-1">
                <p className="font-medium inline-flex items-center gap-1.5"><ShieldCheck size={16} />{MERGE_BACKUP_NOTICE}</p>
                <p className="text-muted">A mesclagem não se desfaz pela tela: para voltar atrás, restaure essa cópia em Sistema. O cadastro que sai não é apagado. Nome, e-mail e matrícula continuam os do cadastro que fica; a data de nascimento, o telefone e o responsável do que sai passam para ele só quando faltam no que fica, e as adaptações de acessibilidade do que sai são somadas às dele. Os dois alunos precisam entrar de novo.</p>
              </div>
              {!blocked && (
                <div className="space-y-3">
                  <Textarea label="Motivo" value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-[72px]" placeholder="Ex.: aluno cadastrado duas vezes"
                    error={trimmed.length > MERGE_REASON_MAX ? `No máximo ${MERGE_REASON_MAX} caracteres.` : undefined} />
                  <TypedConfirm word={MERGE_WORD} value={typed} onChange={setTyped} onConfirm={confirm} disabled={busy} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
