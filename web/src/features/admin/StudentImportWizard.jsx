import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, FileSpreadsheet, Printer, Upload } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Modal } from '../../components/ui/Modal'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { useBranding } from '../../context/BrandingProvider'
import { api, downloadFile } from '../../lib/api'
import { csvCell } from '../../lib/csv'
import { openPrintWindow, schoolFromBranding } from '../../lib/printDocument'
import { printStudentPasswords } from './studentPasswordsPrint'

// Importar alunos por planilha (fase 3, C20 / P4-S6: FUN-08, UXI-18; telas do desenho P4).
// Assistente de 4 passos, aberto no Diretório (escolhe curso e turma) e em Alunos da turma
// (curso e turma já escolhidos):
// 1) Arquivo: CSV ou XLSX (os modelos para baixar ficam aqui), a turma de destino e
//    "Matricular na turma quem já está cadastrado". "Conferir" manda ao servidor, que lê
//    tudo sem gravar (modo simular).
// 2) Colunas: cada coluna do arquivo com o campo do cadastro, sugerido pelo cabeçalho; "Esta
//    planilha tem alunos sem e-mail" libera o aluno só com matrícula.
// 3) Conferir: quantos serão criados, matriculados, ignorados e com erro, com a linha e o
//    motivo ("Linha 14: E-mail inválido"); quem já tem cadastro aparece com o nome do
//    cadastro achado ("Cadastro: Bruna Antiga"); filtro por situação. "Importar" confirma
//    com o sha256 e a conferencia da simulação (o servidor recusa se o arquivo, as colunas,
//    as opções ou o que cada linha faria mudaram). Voltar ao passo 1 e conferir de novo
//    com o mesmo arquivo mantém as colunas escolhidas; outro arquivo volta às sugeridas. Enquanto grava, uma barra mostra o andamento estimado (500
//    alunos levam uns 15 s por causa das senhas).
// 4) Pronto: as senhas temporárias (só agora, nunca de novo), "Imprimir senhas" em tiras e
//    "Baixar lista" (sem as senhas). Fechar sem imprimir pede confirmação.
// No celular (375 px) o diálogo ocupa a tela, a conferência vira lista de cartões e os
// botões ficam no rodapé.

const STEPS = ['Arquivo', 'Colunas', 'Conferir', 'Pronto']
const ACTION = {
  criar: { label: 'Criar', tone: 'success' },
  matricular: { label: 'Já cadastrado: matricular', tone: 'info' },
  ignorar: { label: 'Ignorada', tone: 'neutral' },
  erro: { label: 'Com erro', tone: 'danger' },
}
const ACCEPT = '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const MAX_BYTES = 2 * 1024 * 1024
const LIST_LIMIT = 200

// Tempo estimado da confirmação (as senhas temporárias são o grosso: uns 28 ms por aluno
// novo no computador da sala, medido com 500 linhas).
export function estimateImportMs(count) {
  return 1500 + Math.max(0, Number(count) || 0) * 30
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

export function importSummaryLine(resumo) {
  if (!resumo) return ''
  return [
    `Criar ${resumo.criar || 0}`,
    `Já cadastrados ${resumo.matricular || 0}`,
    `Ignoradas ${resumo.ignorar || 0}`,
    `Com erro ${resumo.erro || 0}`,
  ].join(' · ')
}

// Lista para baixar depois da importação (sem as senhas): nome, login, matrícula, turma e
// o que aconteceu.
export function importResultCsv(result) {
  const head = ['Nome', 'Login', 'Matrícula', 'Turma', 'Situação']
  const rows = [
    ...(result?.criados || []).map((item) => [item.nomeCompleto || item.nome, item.login, item.matricula || '', item.turma, 'Criado (senha temporária)']),
    ...(result?.matriculadosLista || []).map((item) => [item.nome, item.login, '', item.turma, 'Já cadastrado: matriculado na turma']),
  ]
  return '﻿' + [head, ...rows].map((line) => line.map(csvCell).join(';')).join('\r\n')
}

function rowTitle(row) {
  const d = row.dados || {}
  return d.nomeSocial || d.nome || d.email || d.matricula || '(sem nome)'
}

// courseId e studentClass: o destino já escolhido. Com lockDestination (padrão, Alunos da
// turma) os seletores somem; sem ele (Diretório) só vêm preenchidos pelo filtro da tela.
export default function StudentImportWizard({ open, onClose, onImported, courseId: fixedCourseId = '', studentClass: fixedClass = '', courseName = '', classes = [], courses = [], lockDestination = true }) {
  const branding = useBranding()?.branding
  const fixed = lockDestination && !!(fixedCourseId && fixedClass)
  const [step, setStep] = useState(0)
  const [courseId, setCourseId] = useState(fixedCourseId)
  const [className, setClassName] = useState(fixedClass)
  const [file, setFile] = useState(null)
  const [matricularExistentes, setMatricularExistentes] = useState(true)
  const [semEmail, setSemEmail] = useState(false)
  const [mapping, setMapping] = useState(null)
  const [sim, setSim] = useState(null)
  const [filter, setFilter] = useState('')
  const [result, setResult] = useState(null)
  const [printed, setPrinted] = useState(false)
  const [askClose, setAskClose] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const requestRef = useRef(0)

  // Cada abertura começa do zero (nada do arquivo nem das senhas da vez anterior fica).
  useEffect(() => {
    if (!open) { requestRef.current += 1; return }
    setStep(0); setCourseId(fixedCourseId); setClassName(fixedClass); setFile(null)
    setMatricularExistentes(true); setSemEmail(false); setMapping(null); setSim(null)
    setFilter(''); setResult(null); setPrinted(false); setAskClose(false); setBusy(''); setError('')
  }, [open, fixedCourseId, fixedClass])

  const courseOptions = useMemo(() => {
    const withClasses = new Set((classes || []).map((cls) => cls.courseId))
    return (courses || []).filter((course) => withClasses.has(course.id))
  }, [classes, courses])
  const classOptions = useMemo(() => (classes || []).filter((cls) => cls.courseId === courseId), [classes, courseId])
  const courseLabel = courseName || (courses || []).find((course) => course.id === courseId)?.name || courseId

  function form(modo, extra = {}) {
    const data = new FormData()
    data.append('modo', modo)
    data.append('courseId', courseId)
    if (className) data.append('studentClass', className)
    data.append('matricularExistentes', matricularExistentes ? 'sim' : 'nao')
    data.append('semEmailPermitido', semEmail ? 'sim' : 'nao')
    if (extra.mapeamento) data.append('mapeamento', JSON.stringify(extra.mapeamento))
    if (extra.sha256) data.append('sha256', extra.sha256)
    if (extra.conferencia) data.append('conferencia', extra.conferencia)
    data.append('arquivo', file, file.name)
    return data
  }

  // Simula no servidor (nada é gravado). nextStep: para onde ir quando der certo.
  async function simulate(nextStep, useMapping = mapping) {
    if (!file) { setError('Escolha a planilha.'); return }
    if (!courseId) { setError('Escolha o curso.'); return }
    if (file.size > MAX_BYTES) { setError('O arquivo passa de 2 MB. Divida a planilha em arquivos menores.'); return }
    const ticket = ++requestRef.current
    setBusy('simular'); setError('')
    try {
      const data = await api.post('/api/admin/students/import', form('simular', { mapeamento: useMapping }), { timeoutMs: 0 })
      if (ticket !== requestRef.current) return
      setSim(data)
      setMapping(data.mapeamento)
      setStep(nextStep)
    } catch (e) {
      if (ticket !== requestRef.current) return
      // Colunas escolhidas que não servem mais (o arquivo mudou): a próxima conferência
      // volta às sugeridas pelo cabeçalho.
      if (e.data?.code === 'mapping_invalid') setMapping(null)
      setError(e.message)
    } finally {
      if (ticket === requestRef.current) setBusy('')
    }
  }

  async function confirm() {
    if (!sim) return
    const ticket = ++requestRef.current
    setBusy('confirmar'); setError('')
    try {
      const data = await api.post('/api/admin/students/import', form('confirmar', { mapeamento: mapping, sha256: sim.sha256, conferencia: sim.conferencia }), { timeoutMs: 0 })
      if (ticket !== requestRef.current) return
      setResult(data)
      setPrinted(!(data.criados || []).length)
      setStep(3)
      onImported?.(data)
    } catch (e) {
      if (ticket !== requestRef.current) return
      // O arquivo mudou desde a conferência: volta ao primeiro passo para conferir de novo.
      if (e.data?.code === 'import_changed') { setSim(null); setStep(0) }
      setError(e.message)
    } finally {
      if (ticket === requestRef.current) setBusy('')
    }
  }

  async function downloadTemplate(format) {
    try {
      const query = new URLSearchParams({ format, ...(className ? { studentClass: className } : {}) })
      await downloadFile(`/api/admin/students/import/template?${query}`, `modelo-importacao-alunos.${format}`)
    } catch (e) { setError(e.message) }
  }

  function printPasswords() {
    const win = openPrintWindow('Preparando as senhas…')
    const ok = printStudentPasswords(result?.criados || [], {
      curso: courseLabel,
      turma: className,
      escola: schoolFromBranding(branding),
      displayName: branding?.displayName || '',
    }, win)
    if (ok) setPrinted(true)
    else setError('O navegador bloqueou a janela de impressão. Libere pop-ups para este site e tente de novo.')
  }

  function downloadList() {
    const url = URL.createObjectURL(new Blob([importResultCsv(result)], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url; a.download = 'alunos-importados.csv'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function requestClose() {
    if (busy === 'confirmar') return
    if (step === 3 && !printed) { setAskClose(true); return }
    onClose?.()
  }

  const resumo = sim?.resumo
  const canImport = !!resumo && (resumo.criar + resumo.matricular) > 0 && !(sim?.provaEmAndamento || []).length && !(sim?.problemasMapeamento || []).length && !sim?.turmaEncerrada
  const rows = useMemo(() => (sim?.linhas || []).filter((row) => !filter || row.acao === filter), [sim, filter])
  const mappingChanged = !!sim && JSON.stringify(mapping) !== JSON.stringify(sim.mapeamento)

  let footer
  if (step === 0) {
    footer = <>
      <Button variant="ghost" onClick={requestClose}>Cancelar</Button>
      <Button icon={Upload} loading={busy === 'simular'} disabled={!file || !courseId} onClick={() => simulate(1, mapping)}>Conferir</Button>
    </>
  } else if (step === 1) {
    footer = <>
      <Button variant="ghost" onClick={() => setStep(0)}>Voltar</Button>
      <Button loading={busy === 'simular'} onClick={() => simulate(2)}>{mappingChanged ? 'Aplicar e conferir' : 'Conferir as linhas'}</Button>
    </>
  } else if (step === 2) {
    footer = <>
      <Button variant="ghost" onClick={() => setStep(1)}>Voltar</Button>
      <Button loading={busy === 'confirmar'} disabled={!canImport || busy === 'simular'} onClick={confirm}>
        {resumo ? `Importar ${plural(resumo.criar + resumo.matricular, 'aluno', 'alunos')}` : 'Importar'}
      </Button>
    </>
  } else {
    footer = <>
      {(result?.criados || []).length > 0 && <Button variant="secondary" icon={Printer} onClick={printPasswords}>Imprimir senhas</Button>}
      <Button variant="secondary" icon={Download} onClick={downloadList}>Baixar lista</Button>
      <Button onClick={requestClose}>Concluir</Button>
    </>
  }

  return (
    <>
      <Modal open={open} onClose={requestClose} size="lg" fullScreenOnPhone
        title="Importar alunos por planilha"
        description={`Passo ${step + 1} de 4 · ${STEPS[step]}${fixed ? ` · ${courseLabel} · Turma ${fixedClass}` : ''}`}
        footer={footer}>
        <ol className="flex flex-wrap gap-2 mb-4 text-xs" aria-label="Passos">
          {STEPS.map((label, index) => (
            <li key={label} aria-current={index === step ? 'step' : undefined}
              className={`px-2.5 py-1 rounded-full ${index === step ? 'bg-primary text-white' : index < step ? 'bg-primary-soft text-primary' : 'bg-surface-2 text-muted'}`}>
              {index + 1}. {label}
            </li>
          ))}
        </ol>

        {error && <p role="alert" className="mb-3 px-3 py-2 rounded-md text-sm bg-danger-soft text-danger">{error}</p>}

        {step === 0 && (
          <div className="space-y-4">
            {!fixed && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select label="Curso" value={courseId} onChange={(e) => { setCourseId(e.target.value); setClassName(''); setSim(null) }}>
                  <option value="">Selecione…</option>
                  {courseOptions.map((course) => <option key={course.id} value={course.id}>{course.name || course.id}</option>)}
                </Select>
                <Select label="Turma de destino" value={className} onChange={(e) => { setClassName(e.target.value); setSim(null) }} disabled={!courseId}>
                  <option value="">Pela coluna Turma da planilha</option>
                  {classOptions.map((cls) => <option key={cls.name} value={cls.name}>{cls.name}</option>)}
                </Select>
              </div>
            )}
            <div className="rounded-lg border border-dashed border-border p-4 space-y-3">
              <div className="flex items-center gap-3">
                <FileSpreadsheet size={28} className="text-primary shrink-0" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text truncate">{file ? file.name : 'Nenhuma planilha escolhida'}</p>
                  <p className="text-xs text-muted">CSV ou Excel (.xlsx), até 2 MB e 500 alunos. A primeira linha é o cabeçalho.</p>
                </div>
              </div>
              <input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" aria-label="Planilha dos alunos"
                onChange={(e) => { setFile(e.target.files?.[0] || null); setSim(null); setMapping(null); setError('') }} />
              <Button variant="secondary" icon={Upload} onClick={() => fileRef.current?.click()}>{file ? 'Trocar planilha' : 'Escolher planilha'}</Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <span className="text-muted">Modelo:</span>
              <button type="button" className="text-primary underline underline-offset-2" onClick={() => downloadTemplate('csv')}>Baixar modelo CSV</button>
              <button type="button" className="text-primary underline underline-offset-2" onClick={() => downloadTemplate('xlsx')}>Baixar modelo Excel</button>
            </div>
            <Switch checked={matricularExistentes} onChange={(value) => { setMatricularExistentes(value); setSim(null) }}
              label="Matricular na turma quem já está cadastrado" />
            <p className="text-xs text-muted">Quem já tem cadastro (mesmo e-mail ou matrícula) nunca é alterado: só entra na turma. Aluno novo nasce Ativo, com senha temporária e troca no primeiro acesso.</p>
          </div>
        )}

        {step === 1 && sim && (
          <div className="space-y-4">
            <p className="text-sm text-muted">Diga o que é cada coluna da planilha. Colunas sem campo não entram.</p>
            <ul className="space-y-2">
              {(sim.colunas || []).map((col) => (
                <li key={col.indice} className="grid grid-cols-1 sm:grid-cols-[1fr_220px] gap-2 items-end rounded-md border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-text truncate">{col.titulo || `Coluna ${col.indice + 1}`}</p>
                    {col.exemplo && <p className="text-xs text-subtle truncate">Ex.: {col.exemplo}</p>}
                  </div>
                  <Select aria-label={`Campo da coluna ${col.titulo || col.indice + 1}`} value={mapping?.[String(col.indice)] || ''}
                    onChange={(e) => setMapping({ ...(mapping || {}), [String(col.indice)]: e.target.value })}>
                    <option value="">Não importar</option>
                    {(sim.campos || []).map((field) => <option key={field.id} value={field.id}>{field.rotulo}</option>)}
                  </Select>
                </li>
              ))}
            </ul>
            <Switch checked={semEmail} onChange={setSemEmail} label="Esta planilha tem alunos sem e-mail" />
            {semEmail && <p className="text-xs text-muted">Aluno sem e-mail precisa da matrícula: é com ela que ele entra no IClass.</p>}
            {(sim.problemasMapeamento || []).length > 0 && !mappingChanged && (
              <ul className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning space-y-1">
                {sim.problemasMapeamento.map((text) => <li key={text}>{text}</li>)}
              </ul>
            )}
            {(sim.avisos || []).length > 0 && <ul className="text-xs text-muted space-y-1">{sim.avisos.map((text) => <li key={text}>{text}</li>)}</ul>}
          </div>
        )}

        {step === 2 && sim && (
          <div className="space-y-4">
            {(sim.problemasMapeamento || []).length > 0 ? (
              <ul className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning space-y-1">
                {sim.problemasMapeamento.map((text) => <li key={text}>{text}</li>)}
              </ul>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="import-summary">
                  <Count label="Criar" value={resumo.criar} tone="text-success" />
                  <Count label="Já cadastrados" value={resumo.matricular} tone="text-info" />
                  <Count label="Ignoradas" value={resumo.ignorar} tone="text-muted" />
                  <Count label="Com erro" value={resumo.erro} tone="text-danger" />
                </div>
                {busy === 'confirmar' && <ImportProgress total={resumo.criar + resumo.matricular} creating={resumo.criar} />}
                {sim.turmaEncerrada && (
                  <p role="alert" className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning">
                    A turma {sim.turmaDestino} foi encerrada e não recebe matrícula nova. Para importar, reabra a turma em Turmas.
                  </p>
                )}
                {(sim.provaEmAndamento || []).length > 0 && (
                  <p role="alert" className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning">
                    Há prova em andamento na turma {sim.provaEmAndamento.join(', ')}. Importe os alunos depois que a prova terminar.
                  </p>
                )}
                {resumo.erro > 0 && <p className="text-xs text-muted">As linhas com erro ficam de fora. Corrija a planilha e importe de novo se precisar (quem já entrou aparece como já cadastrado).</p>}
                <Select label="Mostrar" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">Todas as linhas ({resumo.total})</option>
                  {Object.entries(ACTION).map(([key, info]) => <option key={key} value={key}>{info.label} ({resumo[key] || 0})</option>)}
                </Select>
                <ul className="space-y-2 max-h-[50vh] overflow-y-auto" aria-label="Linhas da planilha">
                  {rows.slice(0, LIST_LIMIT).map((row) => (
                    <li key={row.n} className="rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-subtle tabular-nums">Linha {row.n}</span>
                        <span className="text-sm font-medium text-text min-w-0 break-words">{rowTitle(row)}</span>
                        <Badge tone={ACTION[row.acao]?.tone || 'neutral'} className="ml-auto">{ACTION[row.acao]?.label || row.acao}</Badge>
                      </div>
                      <p className="text-xs text-muted break-words">{[row.dados?.email || (row.dados?.matricula ? `Matrícula ${row.dados.matricula}` : ''), row.turma ? `Turma ${row.turma}` : ''].filter(Boolean).join(' · ')}</p>
                      {row.cadastro?.nome && <p className="text-xs text-text mt-0.5 break-words">Cadastro: <span className="font-medium">{row.cadastro.nome}</span></p>}
                      {(row.mensagens || []).length > 0 && (
                        <p className={`text-xs mt-1 ${row.acao === 'erro' ? 'text-danger' : 'text-muted'}`}>
                          {row.acao === 'erro' ? `Linha ${row.n}: ` : ''}{row.mensagens.join(' ')}
                        </p>
                      )}
                    </li>
                  ))}
                  {rows.length > LIST_LIMIT && <li className="text-xs text-muted">Mostrando {LIST_LIMIT} de {rows.length}. Use o filtro para ver as outras.</li>}
                  {rows.length === 0 && <li className="text-sm text-muted">Nenhuma linha nesta situação.</li>}
                </ul>
              </>
            )}
          </div>
        )}

        {step === 3 && result && (
          <div className="space-y-4">
            <div className="px-4 py-3 rounded-lg bg-success-soft text-success text-sm" role="status">
              <p className="font-semibold">{plural(result.criados?.length || 0, 'aluno criado', 'alunos criados')}{result.matriculados ? ` · ${plural(result.matriculados, 'já cadastrado matriculado', 'já cadastrados matriculados')}` : ''}.</p>
              {(result.ignorados || result.erros) ? <p className="text-xs mt-1">{plural(result.ignorados || 0, 'linha ignorada', 'linhas ignoradas')} e {plural(result.erros || 0, 'com erro', 'com erro')}.</p> : null}
            </div>
            {(result.criados || []).length > 0 && (
              <>
                <p className="text-sm text-warning font-medium">As senhas temporárias aparecem só agora. Imprima as tiras ou anote antes de sair.</p>
                <ul className="divide-y divide-border rounded-md border border-border max-h-[40vh] overflow-y-auto" aria-label="Senhas temporárias">
                  {result.criados.map((item) => (
                    <li key={`${item.n}-${item.login}`} className="p-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="font-medium text-text min-w-0 break-words">{item.nome}</span>
                      <span className="text-muted break-all">{item.login}</span>
                      <code className="ml-auto font-mono text-text">{item.senhaTemporaria}</code>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </Modal>
      <ConfirmDialog open={askClose} onClose={() => setAskClose(false)}
        title="Sair sem imprimir as senhas?"
        message="As senhas temporárias não aparecem de novo. Se sair agora, para entregar a senha a um aluno será preciso usar Redefinir senha."
        confirmLabel="Sair mesmo assim" tone="danger"
        onConfirm={() => { setAskClose(false); onClose?.() }} />
    </>
  )
}

// Andamento da confirmação. O servidor responde de uma vez no fim (as senhas só saem na
// resposta), então a barra é uma estimativa pelo tempo (estimateImportMs), parada em 95%
// até a resposta chegar.
export function ImportProgress({ total, creating }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const id = setInterval(() => setElapsed(Date.now() - start), 400)
    return () => clearInterval(id)
  }, [])
  const expected = estimateImportMs(creating)
  const percent = Math.min(95, Math.round((elapsed / expected) * 100))
  const seconds = Math.max(1, Math.round(expected / 1000))
  return (
    <div className="rounded-md border border-primary p-3 space-y-2" role="status" aria-live="polite">
      <p className="text-sm font-medium text-text">
        Importando {plural(total, 'aluno', 'alunos')}{creating ? ' e gerando as senhas temporárias' : ''}… Não feche esta janela.
      </p>
      <div className="h-2 rounded-full bg-surface-2 overflow-hidden" role="progressbar" aria-label="Andamento da importação (estimado)"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted">Leva cerca de {seconds} s (estimativa).</p>
    </div>
  )
}

function Count({ label, value, tone }) {
  return (
    <div className="rounded-md border border-border p-3 text-center">
      <p className={`text-2xl font-bold tabular-nums ${tone}`}>{value || 0}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  )
}
