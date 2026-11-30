// Comunicado aos responsáveis em lote (fase 3, B20 / P5-S9, FUN-11; D5 e D6 do P5).
//
// Chamada > "Comunicado aos responsáveis" e Relatórios > "Responsáveis a avisar": o
// professor escolhe o período (padrão: o mês da data da Chamada), o motivo (faltas,
// acompanhamento ou reunião, com data, hora e local), "Só alunos com falta" e "Incluir
// maiores de idade" (desligado, D5). A prévia vem do servidor
// (GET /api/admin/guardian-notices/class, o mesmo texto do aviso de um aluno) e diz
// quantas folhas saem e quantos alunos estão sem contato do responsável; dá para tirar
// alunos da lista. "Imprimir" abre o documento (guardianLetterPrint.js, printDocument):
// uma folha por aluno com o canhoto. Depois de entregar as folhas, "Marcar como
// entregues" grava um contato por aluno numa chamada só
// (POST /api/admin/guardian-contacts/batch, canal impresso ou pessoalmente). O maior de
// idade só é registrado com a marca de que os alunos autorizaram; sem ela, o servidor o
// deixa de fora e a tela diz quem ficou. Quem já tem contato registrado com o mesmo motivo
// no período (o "entregue"/"avisado" da lista) fica fora do registro, para o histórico não
// repetir, a não ser que o professor marque "Registrar de novo" (outra entrega de verdade).
//
// A Coordenação (só consulta) vê a prévia e imprime, mas não registra a entrega.
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Printer, UserCheck } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Select } from '../../components/ui/Select'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { REASONS, schoolToday } from './GuardianNoticePanel'
import { periodLabel, printGuardianLetters } from './guardianLetterPrint'

export const BATCH_CHANNELS = [
  { key: 'impresso', label: 'Entreguei a folha impressa (aluno levou ou na reunião)' },
  { key: 'pessoalmente', label: 'Falei pessoalmente com o responsável' },
]
export const BATCH_CONSENT_LABEL = 'Os alunos maiores de idade desta lista autorizaram o contato com o responsável'
const READ_ONLY_HINT = 'Sua conta é só de consulta: imprime, mas não registra a entrega.'
const IGNORED_REASONS = {
  maior_de_idade: 'maior de idade sem a autorização marcada',
  fora_da_turma: 'não está mais na turma',
  anonimizado: 'cadastro anonimizado',
}

const list = (value) => (Array.isArray(value) ? value : [])
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const MAX_NAMES = 3

// "Ana, Bruno e Caio" ou "Ana, Bruno, Caio e mais 2".
export function namesSummary(names) {
  const all = list(names).filter(Boolean)
  if (all.length <= 1) return all.join('')
  if (all.length <= MAX_NAMES) return `${all.slice(0, -1).join(', ')} e ${all.at(-1)}`
  return `${all.slice(0, MAX_NAMES).join(', ')} e mais ${all.length - MAX_NAMES}`
}

// Primeiro e último dia do mês de 'AAAA-MM-DD'.
export function monthOf(ymd) {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(ymd || '')
  if (!m) return { de: '', ate: '' }
  const last = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate()
  return { de: `${m[1]}-${m[2]}-01`, ate: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` }
}

// Query do aviso da turma para a prévia.
export function letterQuery({ courseId, studentClass, form, minFaltas, groupId }) {
  const params = new URLSearchParams({ courseId: courseId || '', studentClass: studentClass || '', motivo: form.motivo || 'faltas' })
  if (form.de) params.set('de', form.de)
  if (form.ate) params.set('ate', form.ate)
  params.set('somente', form.soFaltosos ? 'faltosos' : 'todos')
  params.set('maiores', form.maiores ? '1' : '0')
  if (form.soFaltosos && Number(minFaltas) > 1) params.set('minFaltas', String(Number(minFaltas)))
  if (groupId) params.set('groupId', groupId)
  if (form.motivo === 'reuniao') {
    if (form.reuniaoData) params.set('reuniaoData', form.reuniaoData)
    if (form.reuniaoHora) params.set('reuniaoHora', form.reuniaoHora)
    if (form.reuniaoLocal) params.set('reuniaoLocal', form.reuniaoLocal)
  }
  return params.toString()
}

function initialForm(initial) {
  const motivo = REASONS.some((item) => item.key === initial?.motivo) ? initial.motivo : 'faltas'
  return {
    motivo,
    de: initial?.de || '',
    ate: initial?.ate || '',
    // Faltas: só quem faltou; acompanhamento e reunião: a turma inteira.
    soFaltosos: motivo === 'faltas',
    maiores: false,
    reuniaoData: '',
    reuniaoHora: '',
    reuniaoLocal: '',
  }
}

function DateInput({ label, value, onChange }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-text">{label}
      <input type="date" value={value || ''} onChange={(e) => onChange(e.target.value)} className="h-[38px] w-full rounded-md border border-border bg-surface px-3 text-sm text-text" />
    </label>
  )
}

function absenceLine(aviso) {
  const faltas = Number(aviso?.resumo?.faltasNoPeriodo) || 0
  const freq = aviso?.resumo?.frequenciaPct
  return [faltas ? plural(faltas, 'falta', 'faltas') : 'sem faltas', freq === null || freq === undefined ? '' : `frequência ${freq}%`].filter(Boolean).join(' · ')
}

export function GuardianLetterDialog({ open, onClose, courseId, studentClass, courseName = '', initial = null, minFaltas = 1, groupId = '', groupName = '', readOnly = false, onChanged }) {
  const toast = useToast()
  const [form, setForm] = useState(() => initialForm(initial))
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [excluded, setExcluded] = useState(() => new Set())
  const [printed, setPrinted] = useState(false)
  const [marking, setMarking] = useState(null)
  const [saving, setSaving] = useState(false)
  const [markError, setMarkError] = useState('')
  const [result, setResult] = useState(null)

  // Abrir: o formulário do pedido (período padrão: o mês de hoje no fuso da escola, se a
  // tela não mandou um).
  useEffect(() => {
    if (!open) return undefined
    setForm(initialForm(initial))
    setExcluded(new Set())
    setPrinted(false)
    setMarking(null)
    setMarkError('')
    setResult(null)
    setData(null)
    setError('')
    if (initial?.de && initial?.ate) return undefined
    let alive = true
    schoolToday().then((today) => {
      if (!alive) return
      const month = monthOf(today)
      setForm((cur) => ({ ...cur, de: cur.de || month.de, ate: cur.ate || month.ate }))
    })
    return () => { alive = false }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const query = useMemo(() => letterQuery({ courseId, studentClass, form, minFaltas, groupId }), [courseId, studentClass, form, minFaltas, groupId])
  const ready = open && !!courseId && !!studentClass && !!form.de && !!form.ate

  // Prévia: a cada mudança (com uma pausa curta para a digitação das datas e do local).
  useEffect(() => {
    if (!ready) return undefined
    let alive = true
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      api.get(`/api/admin/guardian-notices/class?${query}`)
        .then((res) => { if (alive) { setData(res || null); setPrinted(false); setResult(null); setMarking(null) } })
        .catch((e) => { if (alive) { setData(null); setError(e.message) } })
        .finally(() => { if (alive) setLoading(false) })
    }, 300)
    return () => { alive = false; clearTimeout(timer) }
  }, [ready, query])

  const avisos = list(data?.avisos)
  const selected = avisos.filter((item) => !excluded.has(item.aluno?.email))
  const semContato = selected.filter((item) => !item.responsavel?.temContato).length
  const adultsSelected = selected.filter((item) => item.aluno?.maiorDeIdade)
  // Já com contato do mesmo motivo no período: ficam fora do registro, a não ser que o
  // professor peça para registrar de novo.
  const alreadyMarked = selected.filter((item) => item.ultimoContatoNoPeriodo)
  const toRegister = marking?.repetir ? selected : selected.filter((item) => !item.ultimoContatoNoPeriodo)
  const adultsToRegister = toRegister.filter((item) => item.aluno?.maiorDeIdade)
  const set = (patch) => setForm((cur) => ({ ...cur, ...patch }))

  function setMotivo(motivo) {
    setForm((cur) => ({ ...cur, motivo, soFaltosos: motivo === 'faltas' }))
  }

  function toggle(email) {
    setExcluded((cur) => {
      const next = new Set(cur)
      if (next.has(email)) next.delete(email)
      else next.add(email)
      return next
    })
  }

  function print() {
    if (!selected.length) return
    if (!printGuardianLetters(selected)) {
      toast.error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
      return
    }
    setPrinted(true)
  }

  async function markDelivered() {
    if (!marking || saving || !toRegister.length) return
    const skipped = selected.length - toRegister.length
    setSaving(true)
    setMarkError('')
    try {
      const res = await api.post('/api/admin/guardian-contacts/batch', {
        courseId,
        studentClass,
        emails: toRegister.map((item) => item.aluno?.email).filter(Boolean),
        motivo: form.motivo,
        canal: marking.canal,
        de: form.de,
        ate: form.ate,
        autorizados: marking.autorizou ? adultsToRegister.map((item) => item.aluno?.email).filter(Boolean) : [],
      })
      const registrados = Number(res?.registrados) || 0
      const byEmail = new Map(list(res?.contatos).map((contato) => [contato.studentEmail, contato]))
      setData((cur) => ({
        ...(cur || {}),
        avisos: list(cur?.avisos).map((item) => {
          const contato = byEmail.get(item.aluno?.email)
          return contato ? { ...item, ultimoContatoNoPeriodo: { id: contato.id, registradoEm: contato.registradoEm, canal: contato.canal, canalTexto: contato.canalTexto, motivo: contato.motivo } } : item
        }),
      }))
      setResult({ registrados, ignorados: list(res?.ignorados), jaRegistrados: skipped })
      setMarking(null)
      if (registrados) toast.success(registrados === 1 ? '1 entrega registrada' : `${registrados} entregas registradas`)
      onChanged?.()
    } catch (e) {
      setMarkError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const nameOf = (email) => avisos.find((item) => item.aluno?.email === email)?.aluno?.nomeExibido || email
  const resumo = data?.resumo || {}

  return (
    <Modal open={open} onClose={onClose} size="lg" fullScreenOnPhone title="Comunicado aos responsáveis"
      description={`Turma ${studentClass}${courseName ? ` (${courseName})` : ''}${groupName ? ` · grupo ${groupName}` : ''}. Uma folha por aluno, com a mensagem pronta e o canhoto para o responsável assinar.`}
      footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Select label="Motivo" value={form.motivo} onChange={(e) => setMotivo(e.target.value)}>
            {REASONS.map((reason) => <option key={reason.key} value={reason.key}>{reason.label}</option>)}
          </Select>
          <DateInput label="De" value={form.de} onChange={(value) => set({ de: value })} />
          <DateInput label="Até" value={form.ate} onChange={(value) => set({ ate: value })} />
        </div>
        {form.motivo === 'reuniao' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <DateInput label="Data da reunião" value={form.reuniaoData} onChange={(value) => set({ reuniaoData: value })} />
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-text">Hora
              <input type="time" value={form.reuniaoHora} onChange={(e) => set({ reuniaoHora: e.target.value })} className="h-[38px] w-full rounded-md border border-border bg-surface px-3 text-sm text-text" />
            </label>
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-text">Local
              <input type="text" maxLength={120} value={form.reuniaoLocal} onChange={(e) => set({ reuniaoLocal: e.target.value })} placeholder="Ex.: sala 3" className="h-[38px] w-full rounded-md border border-border bg-surface px-3 text-sm text-text" />
            </label>
          </div>
        )}
        <div className="flex flex-col gap-2 text-sm text-text sm:flex-row sm:flex-wrap sm:gap-x-6">
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={form.soFaltosos} onChange={(e) => set({ soFaltosos: e.target.checked })} />
            <span>Só alunos com falta no período{form.soFaltosos && Number(minFaltas) > 1 ? ` (${minFaltas} ou mais)` : ''}</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5" checked={form.maiores} onChange={(e) => set({ maiores: e.target.checked })} />
            <span>Incluir maiores de idade</span>
          </label>
        </div>

        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {loading && !data && <p className="text-sm text-muted">Montando a prévia…</p>}

        {data && (
          <section aria-label="Prévia do comunicado" className="space-y-3">
            <div role="status" className="rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text">
              <p className="font-semibold">
                {plural(selected.length, 'folha', 'folhas')}
                {semContato ? `, ${plural(semContato, 'sem contato do responsável', 'sem contato do responsável')}` : ''}
                {loading ? ' · atualizando…' : ''}
              </p>
              <p className="text-xs text-muted">
                {form.motivo === 'reuniao' ? 'Convite para a reunião' : `Período: ${periodLabel({ de: data.periodo?.de || form.de, ate: data.periodo?.ate || form.ate })}`}
                {resumo.maioresForaDaLista ? ` · ${plural(resumo.maioresForaDaLista, 'maior de idade ficou', 'maiores de idade ficaram')} de fora` : ''}
                {excluded.size ? ` · ${plural(excluded.size, 'aluno tirado', 'alunos tirados')} da lista` : ''}
                {alreadyMarked.length ? ` · ${plural(alreadyMarked.length, 'já tem contato registrado', 'já têm contato registrado')} neste período` : ''}
              </p>
            </div>
            {!avisos.length ? (
              <p className="text-sm text-muted">{form.soFaltosos ? 'Nenhum aluno com falta no período.' : 'Nenhum aluno ativo nesta turma.'}</p>
            ) : (
              <ul className="max-h-[40vh] divide-y divide-border overflow-y-auto rounded-lg border border-border" aria-label="Alunos do comunicado">
                {avisos.map((item) => {
                  const email = item.aluno?.email
                  const checked = !excluded.has(email)
                  return (
                    <li key={email} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <label className="flex min-w-0 flex-1 basis-full items-start gap-2 sm:basis-0">
                        <input type="checkbox" className="mt-1" checked={checked} onChange={() => toggle(email)} aria-label={`Incluir ${item.aluno?.nomeExibido || email}`} />
                        <span className="min-w-0">
                          <span className="block break-words text-sm font-medium text-text">{item.aluno?.nomeExibido}</span>
                          <span className="block text-xs text-muted">{absenceLine(item)} · {item.responsavel?.nome ? item.responsavel.nome : 'responsável não informado'}</span>
                        </span>
                      </label>
                      {item.aluno?.maiorDeIdade && <Badge tone="warning">maior de idade</Badge>}
                      {!item.responsavel?.temContato && <Badge tone="warning">sem contato</Badge>}
                      {item.ultimoContatoNoPeriodo && <Badge tone="success"><UserCheck size={12} aria-hidden="true" /> {item.ultimoContatoNoPeriodo.canal === 'impresso' ? 'entregue' : 'avisado'}</Badge>}
                    </li>
                  )
                })}
              </ul>
            )}
            {form.maiores && adultsSelected.length > 0 && (
              <p role="status" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-text">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                <span>{plural(adultsSelected.length, 'aluno maior de idade está', 'alunos maiores de idade estão')} na lista. Mande o comunicado ao responsável só se o aluno autorizar.</span>
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button icon={Printer} className="w-full sm:w-auto" disabled={!selected.length || loading} onClick={print}>
                Imprimir ({plural(selected.length, 'folha', 'folhas')})
              </Button>
              {!readOnly && (
                <Button variant={printed ? 'primary' : 'secondary'} icon={Check} className="w-full sm:w-auto" disabled={!selected.length || loading || !!marking}
                  onClick={() => { setMarkError(''); setMarking({ canal: 'impresso', autorizou: false, repetir: false }) }}>
                  Marcar como entregues
                </Button>
              )}
            </div>
            {printed && !marking && !readOnly && !result && (
              <p className="text-xs text-muted">Depois de entregar as folhas (pelo aluno ou na reunião), toque em <b>Marcar como entregues</b>: cada aluno ganha o registro do contato.</p>
            )}
            {readOnly && <p className="text-xs text-muted">{READ_ONLY_HINT}</p>}
            {marking && (
              <div className="space-y-3 rounded-lg border border-border bg-surface-2 p-3">
                <p className="text-sm font-medium text-text">
                  {toRegister.length ? `Registrar a entrega para ${plural(toRegister.length, 'aluno', 'alunos')}` : 'Nenhum aluno para registrar'}
                </p>
                {alreadyMarked.length > 0 && (
                  <div role="status" className="space-y-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-text">
                    <p className="flex items-start gap-2">
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                      <span>
                        {alreadyMarked.length === selected.length
                          ? `${alreadyMarked.length === 1 ? 'O aluno da lista já tem' : `Todos os ${alreadyMarked.length} alunos da lista já têm`} contato registrado com este motivo neste período (${namesSummary(alreadyMarked.map((item) => item.aluno?.nomeExibido))}).`
                          : `${namesSummary(alreadyMarked.map((item) => item.aluno?.nomeExibido))} já ${alreadyMarked.length === 1 ? 'tem' : 'têm'} contato registrado com este motivo neste período.`}
                        {marking.repetir ? (alreadyMarked.length === 1 ? ' Ele ganha outro registro no histórico.' : ' Cada um ganha outro registro no histórico.') : ` ${alreadyMarked.length === 1 ? 'Fica' : 'Ficam'} fora deste registro, para o histórico não repetir.`}
                      </span>
                    </p>
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5" checked={!!marking.repetir} onChange={(e) => setMarking((cur) => ({ ...cur, repetir: e.target.checked, autorizou: false }))} />
                      <span>Registrar de novo também para {alreadyMarked.length === 1 ? 'ele' : 'eles'} (entreguei outra vez)</span>
                    </label>
                  </div>
                )}
                <Select label="Como entregou" value={marking.canal} onChange={(e) => setMarking((cur) => ({ ...cur, canal: e.target.value }))}>
                  {BATCH_CHANNELS.map((channel) => <option key={channel.key} value={channel.key}>{channel.label}</option>)}
                </Select>
                {adultsToRegister.length > 0 && (
                  <label className="flex items-start gap-2 text-sm text-text">
                    <input type="checkbox" className="mt-0.5" checked={marking.autorizou} onChange={(e) => setMarking((cur) => ({ ...cur, autorizou: e.target.checked }))} />
                    <span>{BATCH_CONSENT_LABEL}</span>
                  </label>
                )}
                <p className="text-xs text-muted">Fica no histórico de contatos de cada aluno e na Auditoria. O registro não se apaga: se errar, corrija na ficha do aluno.</p>
                {markError && <p role="alert" className="text-sm text-danger">{markError}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => { setMarking(null); setMarkError('') }}>Cancelar</Button>
                  <Button size="sm" loading={saving} disabled={!toRegister.length} onClick={markDelivered}>Registrar a entrega</Button>
                </div>
              </div>
            )}
            {result && (
              <div role="status" className="space-y-1 rounded-lg border border-success/40 bg-success-soft px-3 py-2 text-sm text-text">
                <p>{result.registrados ? `${plural(result.registrados, 'entrega registrada', 'entregas registradas')}.` : 'Nenhuma entrega registrada.'}</p>
                {result.jaRegistrados > 0 && (
                  <p className="text-xs text-muted">{plural(result.jaRegistrados, 'aluno já tinha', 'alunos já tinham')} contato registrado neste período e {result.jaRegistrados === 1 ? 'ficou' : 'ficaram'} fora deste registro.</p>
                )}
                {result.ignorados.length > 0 && (
                  <ul className="list-disc pl-5 text-xs text-muted">
                    {result.ignorados.map((item) => <li key={item.email}>{nameOf(item.email)}: ficou sem registro ({IGNORED_REASONS[item.motivo] || item.motivo}).</li>)}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  )
}
