import { useMemo, useState } from 'react'
import { AlertTriangle, Award, CheckCircle2, FileClock, Printer, XCircle } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Input } from '../../components/ui/Input'
import { PageState } from '../../components/ui/PageState'
import { useApi } from '../../hooks/useApi'
import { api } from '../../lib/api'
import { openPrintWindow } from '../../lib/printDocument'
import { useToast } from '../../context/ToastProvider'
import { CertificateIssueDialog } from './CertificateIssueDialog'
import { GENERATE_WARNING, OLD_FORMAT_TEXT, POPUP_BLOCKED, brDate, certificateRow, hoursText, printCertificateGroup, printCertificateIds } from './certificateActions'

// Certificados da turma (fase 3, B17 / P4-S12, FUN-07; aba "Certificados" de Cursos e
// turmas > turma). Lista os alunos da turma (matrícula atual ou que terminou) com os
// requisitos de hoje e o certificado de cada um; emite um a um (o mesmo diálogo da ficha)
// ou em lote: "Emitir para os elegíveis" simula antes (quem recebe, quem não e por quê,
// POST /api/admin/certificates/issue-batch modo 'simular') e só emite no "Confirmar"; no
// fim oferece imprimir os emitidos de uma vez (uma folha por certificado). Datas e carga
// horária em branco seguem os padrões do servidor: a conclusão é a data do encerramento da
// turma (ou hoje) e, para quem saiu antes, a data da saída; a carga horária é a do curso.
// No celular os alunos viram cartões, como no computador (a lista já é de cartões).
function emptyBatch() {
  return { dataInicio: '', dataConclusao: '', cargaHoraria: '' }
}

function batchBody(courseId, studentClass, form, modo) {
  const body = { modo, courseId, studentClass, alunos: 'elegiveis' }
  if (form.dataInicio) body.dataInicio = form.dataInicio
  if (form.dataConclusao) body.dataConclusao = form.dataConclusao
  if (form.cargaHoraria.trim() !== '') body.cargaHoraria = Number(form.cargaHoraria.trim())
  return body
}

function Avisos({ avisos }) {
  if (!avisos?.length) return null
  return (
    <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-text">
      {avisos.map((aviso) => <li key={aviso} className="flex gap-2"><AlertTriangle aria-hidden="true" size={15} className="mt-0.5 shrink-0 text-warning" />{aviso}</li>)}
    </ul>
  )
}

export function CertificadosTurmaPanel({ courseId, studentClass, displayName = '' }) {
  const toast = useToast()
  const listUrl = courseId && studentClass ? `/api/admin/certificates?${new URLSearchParams({ courseId, studentClass })}` : null
  const listApi = useApi(listUrl)
  const data = listApi.data
  const alunos = useMemo(() => (Array.isArray(data?.alunos) ? data.alunos : []), [data])
  const [batch, setBatch] = useState(emptyBatch())
  const [simulation, setSimulation] = useState(null)
  const [result, setResult] = useState(null)
  const [pendentes, setPendentes] = useState([])
  const [working, setWorking] = useState('')
  const [issueFor, setIssueFor] = useState(null)
  const [revoking, setRevoking] = useState(null)
  const [generating, setGenerating] = useState(null)

  const configuracao = data?.configuracao || {}
  const padroes = data?.padroes || {}
  const comCertificado = alunos.filter((row) => row.certificado)
  const elegiveis = alunos.filter((row) => !row.certificado && row.elegibilidade?.elegivel)
  const imprimiveis = comCertificado.map((row) => certificateRow(row.certificado)).filter((cert) => cert.temDocumento)
  const fixedClass = data ? { key: `${courseId}::${studentClass}`, courseId, studentClass, curso: data.turma?.curso || courseId } : null

  function refresh() {
    listApi.refetch()
  }

  async function simulate() {
    setWorking('simular')
    setResult(null)
    try {
      setSimulation(await api.post('/api/admin/certificates/issue-batch', batchBody(courseId, studentClass, batch, 'simular')))
    } catch (error) {
      toast.error(error.message)
    } finally {
      setWorking('')
    }
  }

  async function confirmBatch() {
    setWorking('confirmar')
    try {
      const done = await api.post('/api/admin/certificates/issue-batch', batchBody(courseId, studentClass, batch, 'confirmar'))
      setResult(done)
      setSimulation(null)
      toast.success(`${done.emitidos?.length || 0} certificado(s) emitido(s).`)
      refresh()
    } catch (error) {
      toast.error(error.message)
      if (error.data?.recusados) setSimulation((current) => (current ? { ...current, recebem: [], recusados: error.data.recusados } : current))
    } finally {
      setWorking('')
    }
  }

  async function printIds(ids, key) {
    if (!ids.length) return
    setWorking(key)
    try {
      const printed = await printCertificateIds(ids, { displayName })
      if (!printed.ok) toast.error(printed.error)
      else {
        if (printed.falhas.length) toast.warning(`${printed.falhas.length} certificado(s) ficaram de fora: ${printed.falhas[0].error}`)
        if (printed.modeloMudou) toast.info('A Identidade visual mudou depois da emissão de algum certificado: a 2ª via sai com o modelo da emissão.')
        setPendentes(printed.pendentes || [])
      }
    } finally {
      setWorking('')
    }
  }

  function printPending(group) {
    const printed = printCertificateGroup(group.documentos, { displayName })
    if (!printed.ok) toast.error(printed.error)
    setPendentes((current) => current.filter((item) => item !== group))
  }

  async function revoke(reason) {
    await api.post('/api/admin/certificates/revoke', { id: revoking.id, reason })
    toast.success(`Certificado ${revoking.codigo} cancelado.`)
    setRevoking(null)
    refresh()
  }

  async function generate() {
    const target = generating
    const win = openPrintWindow('Gerando o documento…')
    let documento
    try {
      documento = await api.post(`/api/admin/certificates/${encodeURIComponent(target.id)}/generate-document`, {})
    } catch (error) {
      try { win?.close() } catch { /* janela já fechada */ }
      throw error
    }
    setGenerating(null)
    refresh()
    toast.success('Documento gerado com os dados de hoje. Confira antes de entregar.')
    if (!win) { toast.error(POPUP_BLOCKED); return }
    const printed = await printCertificateIds([target.id], { displayName, documentos: [documento], win })
    if (!printed.ok) toast.error(printed.error)
  }

  const emitidosIds = (result?.emitidos || []).map((item) => item.certificado?.id).filter(Boolean)

  return (
    <PageState loading={listApi.loading && !data} error={listApi.error} onRetry={refresh}>
      {data && (
        <div className="space-y-4">
          <section className="rounded-lg border border-border p-3 text-sm" aria-label="Configuração do certificado do curso">
            <p className="font-medium text-text">{data.turma?.curso} · turma {data.turma?.nome}{padroes.turmaEncerrada ? ' (encerrada)' : ''}</p>
            {configuracao.habilitado === false
              ? <p className="mt-1 text-danger">Este curso está configurado para não emitir certificado (Cursos e turmas → Editar o curso).</p>
              : <p className="mt-1 text-muted">Carga horária {hoursText(padroes.cargaHoraria)} · {configuracao.exigirAprovacao === false ? 'aprovação não exigida' : 'exige aprovação (ou curso concluído)'} · {configuracao.exigirFrequencia === false ? 'frequência não exigida' : 'exige a frequência mínima'}.</p>}
            <p className="mt-1 text-muted">{alunos.length} aluno(s) · {elegiveis.length} pode(m) receber agora · {comCertificado.length} com certificado emitido.</p>
          </section>
          <Avisos avisos={padroes.modelo?.avisos} />

          {configuracao.habilitado !== false && (
            <section className="space-y-3 rounded-lg border border-border p-3" aria-labelledby="cert-lote-title">
              <div>
                <h3 id="cert-lote-title" className="font-semibold text-text">Emitir para os elegíveis</h3>
                <p className="text-xs text-muted">Primeiro o IClass mostra quem vai receber e quem não (e por quê); nada é emitido antes de você confirmar. Em branco, a conclusão é a data do encerramento da turma (ou hoje) e, para quem saiu antes, a data da saída; a carga horária é a do curso.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input type="date" label="Data de início" value={batch.dataInicio} onChange={(event) => { setBatch((current) => ({ ...current, dataInicio: event.target.value })); setSimulation(null) }} />
                <Input type="date" label="Data de conclusão" value={batch.dataConclusao} onChange={(event) => { setBatch((current) => ({ ...current, dataConclusao: event.target.value })); setSimulation(null) }} helper={padroes.dataConclusao ? `Em branco: ${brDate(padroes.dataConclusao)}${padroes.turmaEncerrada ? ' (encerramento)' : ''}.` : undefined} />
                <Input type="number" inputMode="numeric" min={0} max={data.limites?.cargaHorariaMax || 10000} label="Carga horária (horas)" value={batch.cargaHoraria} placeholder={Number.isInteger(padroes.cargaHoraria) ? String(padroes.cargaHoraria) : ''} onChange={(event) => { setBatch((current) => ({ ...current, cargaHoraria: event.target.value })); setSimulation(null) }} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button icon={Award} variant="secondary" loading={working === 'simular'} disabled={!!working || elegiveis.length === 0} onClick={simulate}>Ver quem recebe</Button>
                {elegiveis.length === 0 && <span className="self-center text-xs text-muted">Ninguém pode receber agora.</span>}
              </div>
              {simulation && (
                <div className="space-y-3 rounded-lg bg-surface-2 p-3">
                  <div>
                    <p className="text-sm font-medium text-text">Vão receber ({simulation.recebem?.length || 0})</p>
                    {simulation.recebem?.length ? <ul className="mt-1 list-disc pl-5 text-sm text-text">{simulation.recebem.map((item) => <li key={item.studentId || item.email}>{item.nome}</li>)}</ul> : <p className="text-sm text-muted">Ninguém.</p>}
                  </div>
                  {simulation.recusados?.length > 0 && (
                    <div>
                      <p className="text-sm font-medium text-text">Não vão receber ({simulation.recusados.length})</p>
                      <ul className="mt-1 space-y-0.5 text-sm text-text">{simulation.recusados.map((item, index) => <li key={`${item.studentId || item.email || item.aluno}-${index}`}><b>{item.nome || item.aluno}</b>: {(item.motivos || []).join(' ')}</li>)}</ul>
                    </div>
                  )}
                  <Avisos avisos={simulation.avisos} />
                  <div className="flex flex-wrap gap-2">
                    <Button loading={working === 'confirmar'} disabled={!!working || !simulation.recebem?.length} onClick={confirmBatch}>Confirmar e emitir {simulation.recebem?.length || 0}</Button>
                    <Button variant="ghost" disabled={!!working} onClick={() => setSimulation(null)}>Voltar</Button>
                  </div>
                </div>
              )}
              {result && (
                <div className="space-y-2 rounded-lg border border-success/40 bg-success-soft p-3 text-sm text-text" role="status">
                  <p className="flex items-center gap-2"><CheckCircle2 aria-hidden="true" size={16} className="text-success" />{result.emitidos?.length || 0} certificado(s) emitido(s){result.recusados?.length ? `; ${result.recusados.length} ficaram de fora` : ''}.</p>
                  {emitidosIds.length > 0 && <Button size="sm" icon={Printer} loading={working === 'lote'} disabled={!!working} onClick={() => printIds(emitidosIds, 'lote')}>Imprimir os {emitidosIds.length} emitidos</Button>}
                </div>
              )}
            </section>
          )}

          <section aria-labelledby="cert-alunos-title" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="cert-alunos-title" className="font-semibold text-text">Alunos</h3>
              {imprimiveis.length > 0 && <Button size="sm" variant="secondary" icon={Printer} loading={working === 'todos'} disabled={!!working} onClick={() => printIds(imprimiveis.map((cert) => cert.id), 'todos')}>Imprimir todos os emitidos ({imprimiveis.length})</Button>}
            </div>
            {pendentes.map((group) => (
              <p key={group.orientacao} className="flex flex-wrap items-center gap-2 text-sm text-text">
                {group.documentos.length} certificado(s) em {group.orientacao} ficaram para outra janela (a folha muda de orientação).
                <Button size="sm" icon={Printer} onClick={() => printPending(group)}>Imprimir os de {group.orientacao}</Button>
              </p>
            ))}
            {alunos.length === 0 ? <p className="text-sm text-muted">Nenhum aluno matriculado nesta turma.</p> : (
              <ul className="space-y-2">
                {alunos.map((row) => {
                  const cert = row.certificado ? certificateRow(row.certificado) : null
                  const e = row.elegibilidade || {}
                  return (
                    <li key={row.studentId || row.email} className="rounded-lg border border-border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-text break-words">{row.nomeSocial || row.nome}</p>
                          <p className="text-xs text-subtle">{row.situacaoCadastro}{row.matricula && !row.matricula.atual ? ` · saiu da turma em ${brDate(row.matricula.ate)}` : ''}{e.frequencia !== null && e.frequencia !== undefined ? ` · frequência ${e.frequencia}%` : ''}{e.situacaoRotulo && !e.regraAntiga ? ` · ${e.situacaoRotulo}` : ''}</p>
                        </div>
                        {cert ? <Badge tone="success">Emitido</Badge> : e.elegivel ? <Badge tone="info">Pode receber</Badge> : <Badge tone="warning">Não cumpre</Badge>}
                      </div>
                      {!cert && !e.elegivel && e.motivos?.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-muted">{e.motivos.map((motivo) => <li key={motivo}>{motivo}</li>)}</ul>}
                      {cert && (
                        <p className="mt-1 text-xs text-subtle"><span className="font-mono">{cert.codigo}</span> · emitido em {brDate(cert.emitidoEm)}{cert.formatoAntigo ? ` · ${OLD_FORMAT_TEXT}` : ''}</p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {!cert && configuracao.habilitado !== false && <Button size="sm" variant={e.elegivel ? 'secondary' : 'ghost'} icon={Award} onClick={() => setIssueFor(row)}>{e.elegivel ? 'Emitir' : 'Emitir mesmo assim…'}</Button>}
                        {cert?.temDocumento && <Button size="sm" variant="secondary" icon={Printer} loading={working === cert.id} disabled={!!working} onClick={() => printIds([cert.id], cert.id)}>Imprimir</Button>}
                        {cert?.formatoAntigo && cert.titular === 'ativo' && <Button size="sm" variant="secondary" icon={FileClock} onClick={() => setGenerating(cert)}>Gerar documento</Button>}
                        {cert && <Button size="sm" variant="ghost" icon={XCircle} onClick={() => setRevoking(cert)}>Cancelar certificado</Button>}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <CertificateIssueDialog open={!!issueFor} onClose={() => setIssueFor(null)} fixedClass={fixedClass}
            student={issueFor ? { id: issueFor.studentId, email: issueFor.email, name: issueFor.nome, nomeSocial: issueFor.nomeSocial } : null}
            displayName={displayName} onIssued={refresh} />
          <ConfirmDialog open={!!revoking} onClose={() => setRevoking(null)} onConfirm={revoke}
            title={revoking ? `Cancelar o certificado ${revoking.codigo}?` : 'Cancelar o certificado?'}
            message="O certificado continua registrado, mas a validação passa a responder Cancelado. Não dá para desfazer: para valer de novo, emita outro."
            confirmLabel="Cancelar certificado" cancelLabel="Voltar" tone="danger"
            requireReason reasonLabel="Motivo do cancelamento (fica na Auditoria)" reasonMaxLength={data.limites?.reasonMax || 500} reasonPlaceholder="Ex.: emitido com a data de conclusão errada." />
          <ConfirmDialog open={!!generating} onClose={() => setGenerating(null)} onConfirm={generate}
            title="Gerar o documento deste certificado?" message={GENERATE_WARNING} confirmLabel="Gerar e imprimir" tone="primary" />
        </div>
      )}
    </PageState>
  )
}
