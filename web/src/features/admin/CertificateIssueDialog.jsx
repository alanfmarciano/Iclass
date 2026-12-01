import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, Printer, XCircle } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { Textarea } from '../../components/ui/Textarea'
import { api } from '../../lib/api'
import { useApi } from '../../hooks/useApi'
import { brDate, certificateClassOptions, printCertificateIds } from './certificateActions'

// Emitir certificado de um aluno (fase 3, B17 / P4-S12, FUN-07; D13 do P4). Abre na ficha
// do aluno (escolhendo a turma, entre a matrícula atual e as que terminaram) e na tela de
// certificados da turma (a turma já vem). Mostra os requisitos de hoje, como o servidor
// calcula (GET /api/admin/certificates, certificateEligibility: aprovação ou conclusão do
// curso e frequência mínima), as datas e a carga horária, já preenchidas pela matrícula e
// pelo curso, e os avisos do modelo (variável que sai em branco). Quem não cumpre só
// recebe com "Emitir mesmo assim" e a justificativa (3 a 500), que vai para o certificado
// e para a Auditoria. Depois de emitir, o diálogo mostra o código e oferece "Imprimir".
const JUSTIFICATION_MIN = 3
const JUSTIFICATION_MAX = 500

function Requirement({ state, children }) {
  const Icon = state === 'ok' ? CheckCircle2 : state === 'falta' ? XCircle : CircleDashed
  const tone = state === 'ok' ? 'text-success' : state === 'falta' ? 'text-danger' : 'text-muted'
  return (
    <li className="flex items-start gap-2 text-sm text-text">
      <Icon aria-hidden="true" size={16} className={`mt-0.5 shrink-0 ${tone}`} />
      <span><span className="sr-only">{state === 'ok' ? 'Cumprido: ' : state === 'falta' ? 'Não cumprido: ' : ''}</span>{children}</span>
    </li>
  )
}

// Os requisitos como lista com marca, a partir do que o servidor manda na linha do aluno.
export function requirementItems(row, configuracao) {
  const e = row?.elegibilidade || {}
  const config = configuracao || {}
  const items = []
  if (row?.matricula) {
    items.push({ key: 'matricula', state: row.matricula.atual ? 'ok' : 'neutro', text: row.matricula.atual ? 'Matriculado na turma' : `Matrícula na turma até ${brDate(row.matricula.ate)}` })
  }
  if (config.exigirAprovacao === false) items.push({ key: 'aprovacao', state: 'neutro', text: 'Aprovação: não exigida neste curso' })
  else if (e.regraAntiga) {
    const missing = (e.motivos || []).some((motivo) => /ainda não foi concluído/.test(motivo))
    items.push({ key: 'aprovacao', state: missing ? 'falta' : 'ok', text: missing ? 'Curso ainda não concluído (turma aberta e cadastro não está "Concluído")' : 'Curso concluído' })
  } else {
    items.push({ key: 'aprovacao', state: e.situacao === 'aprovado' ? 'ok' : 'falta', text: `Situação final: ${e.situacaoRotulo || 'sem situação'}` })
  }
  if (config.exigirFrequencia === false) items.push({ key: 'frequencia', state: 'neutro', text: 'Frequência: não exigida neste curso' })
  else if (e.frequencia === null || e.frequencia === undefined) items.push({ key: 'frequencia', state: 'neutro', text: 'Frequência: nenhuma aula lançada ainda (não conta)' })
  else {
    const okFreq = Number(e.frequencia) >= Number(e.frequenciaMinima)
    items.push({ key: 'frequencia', state: okFreq ? 'ok' : 'falta', text: `Frequência ${e.frequencia}% ${okFreq ? '≥' : '<'} mínima de ${e.frequenciaMinima}%` })
  }
  return items
}

function findRow(alunos, student) {
  const email = String(student?.email || '').toLowerCase()
  return (alunos || []).find((row) => (student?.id && row.studentId === student.id) || (email && row.email === email)) || null
}

function displayNameOf(student) {
  return (student?.nomeSocial && String(student.nomeSocial).trim()) || student?.name || student?.nome || ''
}

export function CertificateIssueDialog({ open, onClose, student, fixedClass = null, displayName = '', onIssued }) {
  const needsChoice = !fixedClass
  const classesApi = useApi(open && needsChoice ? '/api/admin/classes' : null)
  const coursesApi = useApi(open && needsChoice ? '/api/admin/course-summaries' : null)
  const options = useMemo(() => (needsChoice ? certificateClassOptions(student, classesApi.data || [], coursesApi.data || []) : []), [needsChoice, student, classesApi.data, coursesApi.data])
  const [choice, setChoice] = useState('')
  const target = fixedClass || options.find((option) => option.key === choice) || options[0] || null
  const listUrl = open && target ? `/api/admin/certificates?${new URLSearchParams({ courseId: target.courseId, studentClass: target.studentClass })}` : null
  const listApi = useApi(listUrl)
  const data = listApi.data
  const row = useMemo(() => findRow(data?.alunos, student), [data, student])
  const [form, setForm] = useState({ dataInicio: '', dataConclusao: '', cargaHoraria: '', ignorar: false, justificativa: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [issued, setIssued] = useState(null)
  const [printing, setPrinting] = useState(false)

  // Cada abertura começa do zero.
  useEffect(() => {
    if (!open) return
    setChoice('')
    setIssued(null)
    setError('')
  }, [open])

  // Datas e carga horária padrão: as da matrícula (quem saiu antes conclui na saída) e
  // as do curso; o servidor usa os mesmos padrões.
  useEffect(() => {
    if (!data) return
    const padroes = data.padroes || {}
    const matricula = row?.matricula || null
    setForm({
      dataInicio: (matricula && matricula.desde) || padroes.dataInicio || '',
      dataConclusao: (matricula && !matricula.atual && matricula.ate) || padroes.dataConclusao || '',
      cargaHoraria: Number.isInteger(padroes.cargaHoraria) ? String(padroes.cargaHoraria) : '',
      ignorar: false,
      justificativa: '',
    })
    setError('')
  }, [data, row])

  const configuracao = data?.configuracao || {}
  const elegivel = !!row?.elegibilidade?.elegivel
  const jaTem = row?.certificado || null
  const avisos = data?.padroes?.modelo?.avisos || []
  const disabled = configuracao.habilitado === false
  const justificativa = form.justificativa.trim()
  const needsJustification = !elegivel
  const canSubmit = !!row && !jaTem && !disabled && !saving && (elegivel || (form.ignorar && justificativa.length >= JUSTIFICATION_MIN))
  const nome = displayNameOf(student) || row?.nome || ''

  async function issue() {
    if (!canSubmit || !target) return
    setSaving(true)
    setError('')
    const hours = form.cargaHoraria.trim()
    const payload = {
      ...(student?.id ? { studentId: student.id } : { email: student?.email }),
      courseId: target.courseId,
      studentClass: target.studentClass,
      dataInicio: form.dataInicio || null,
      dataConclusao: form.dataConclusao || null,
      cargaHoraria: hours === '' ? null : Number(hours),
      ...(needsJustification ? { ignorarRequisitos: true, justificativa } : {}),
    }
    try {
      const result = await api.post('/api/admin/certificates/issue', payload)
      setIssued({ certificado: result.certificado, avisos: Array.isArray(result.avisos) ? result.avisos : [] })
      onIssued?.(result.certificado)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function printIssued() {
    if (!issued?.certificado?.id || printing) return
    setPrinting(true)
    try {
      const result = await printCertificateIds([issued.certificado.id], { displayName })
      if (!result.ok) setError(result.error)
    } finally {
      setPrinting(false)
    }
  }

  const footer = issued
    ? <><Button variant="ghost" onClick={onClose}>Fechar</Button><Button icon={Printer} loading={printing} onClick={printIssued}>Imprimir</Button></>
    : <><Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button><Button loading={saving} disabled={!canSubmit} variant={!elegivel ? 'destructive' : 'primary'} onClick={issue}>{elegivel ? 'Emitir certificado' : 'Emitir mesmo assim'}</Button></>

  return (
    <Modal open={open} onClose={saving ? () => {} : onClose} size="lg" fullScreenOnPhone title={issued ? 'Certificado emitido' : 'Emitir certificado'} description={nome || undefined} footer={footer}>
      {issued ? (
        <div className="space-y-3">
          <p className="text-sm text-text">Código <b className="font-mono">{issued.certificado?.codigo}</b>: {issued.certificado?.curso}{issued.certificado?.turma ? ` · turma ${issued.certificado.turma}` : ''}.</p>
          <p className="text-sm text-muted">O documento guarda o que foi emitido: a 2ª via sai igual, mesmo que o cadastro ou a Identidade visual mudem.</p>
          {issued.avisos.length > 0 && <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-text">{issued.avisos.map((aviso) => <li key={aviso} className="flex gap-2"><AlertTriangle aria-hidden="true" size={15} className="mt-0.5 shrink-0 text-warning" />{aviso}</li>)}</ul>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </div>
      ) : (
        <div className="space-y-4">
          {needsChoice && (
            classesApi.loading || coursesApi.loading ? <p className="text-sm text-muted">Carregando as turmas…</p>
              : options.length === 0 ? <p className="text-sm text-muted">O aluno não tem matrícula em nenhuma turma que você acessa.</p>
                : options.length > 1 && (
                  <Select label="Curso e turma" value={target?.key || ''} onChange={(event) => setChoice(event.target.value)}>
                    {options.map((option) => <option key={option.key} value={option.key}>{option.curso} · turma {option.studentClass}{option.atual ? '' : ' (matrícula encerrada)'}</option>)}
                  </Select>
                )
          )}
          {target && (listApi.loading && !data ? <p className="text-sm text-muted">Conferindo os requisitos…</p>
            : listApi.error ? <p role="alert" className="text-sm text-danger">{listApi.error.message || String(listApi.error)}</p>
              : data && (
                <>
                  <p className="text-sm text-muted">{data.turma?.curso || target.curso} · turma {data.turma?.nome || target.studentClass}</p>
                  {!row ? <p className="text-sm text-danger">O aluno não aparece entre os matriculados desta turma.</p> : (
                    <>
                      {disabled && <p role="alert" className="rounded-lg border border-border bg-surface-2 p-3 text-sm text-text">Este curso está configurado para não emitir certificado (Cursos e turmas → Editar o curso).</p>}
                      {jaTem && <p role="alert" className="rounded-lg border border-border bg-surface-2 p-3 text-sm text-text">O aluno já tem certificado emitido deste curso nesta turma (<span className="font-mono">{jaTem.codigo}</span>). Para emitir outro, cancele o anterior.</p>}
                      <section aria-labelledby="cert-req-title" className="rounded-lg border border-border p-3">
                        <h3 id="cert-req-title" className="mb-2 text-sm font-semibold text-text">Requisitos</h3>
                        <ul className="space-y-1.5">{requirementItems(row, configuracao).map((item) => <Requirement key={item.key} state={item.state}>{item.text}</Requirement>)}</ul>
                        {!elegivel && row.elegibilidade?.motivos?.length > 0 && (
                          <div className="mt-3 border-t border-border pt-2">
                            <p className="text-xs font-medium text-muted">Por que ainda não pode receber</p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-text">{row.elegibilidade.motivos.map((motivo) => <li key={motivo}>{motivo}</li>)}</ul>
                          </div>
                        )}
                      </section>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Input type="date" label="Data de início" value={form.dataInicio} onChange={(event) => setForm((current) => ({ ...current, dataInicio: event.target.value }))} />
                        <Input type="date" label="Data de conclusão" value={form.dataConclusao} onChange={(event) => setForm((current) => ({ ...current, dataConclusao: event.target.value }))} />
                        <Input type="number" inputMode="numeric" min={0} max={data.limites?.cargaHorariaMax || 10000} label="Carga horária (horas)" value={form.cargaHoraria} onChange={(event) => setForm((current) => ({ ...current, cargaHoraria: event.target.value }))} helper={Number.isInteger(data.padroes?.cargaHoraria) ? 'Preenchida pelo curso.' : 'O curso não tem carga horária cadastrada.'} />
                      </div>
                      {avisos.length > 0 && <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-text">{avisos.map((aviso) => <li key={aviso} className="flex gap-2"><AlertTriangle aria-hidden="true" size={15} className="mt-0.5 shrink-0 text-warning" />{aviso}</li>)}</ul>}
                      {needsJustification && !jaTem && !disabled && (
                        <div className="space-y-2 rounded-lg border border-danger/40 p-3">
                          <Switch id="cert-ignorar" checked={form.ignorar} onChange={(value) => setForm((current) => ({ ...current, ignorar: value }))} label="Emitir mesmo assim" />
                          {form.ignorar && (
                            <>
                              <Textarea label="Justificativa (obrigatória)" value={form.justificativa} maxLength={data.limites?.justificativaMax || JUSTIFICATION_MAX} counterFrom={400} rows={3}
                                onChange={(event) => setForm((current) => ({ ...current, justificativa: event.target.value }))} placeholder="Ex.: aluno concluiu o curso em outra turma, conforme ata da coordenação." />
                              <p className="text-xs text-muted">A justificativa fica no certificado e na Auditoria (não aparece no documento nem para o aluno). Não escreva dado de saúde.</p>
                            </>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </>
              ))}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
