import { useEffect, useMemo, useRef, useState } from 'react'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Select } from '../../components/ui/Select'
import { Switch } from '../../components/ui/Switch'
import { api, downloadFile } from '../../lib/api'
import { fmtGrade } from '../../lib/grades'

// Importar notas de uma avaliação por planilha (fase 3, C21 / P4-S15: FUN-08). Aberto em
// Resultados ("Importar notas", ao lado de "Lançar nota"), com o curso e a turma da tela:
// 1) Arquivo: a avaliação (prova do curso ou avaliação da turma, como no lançamento
//    rápido), a escala da planilha (0 a 10 ou 0 a 100), a planilha (CSV ou XLSX; a lista
//    da turma para preencher fica aqui), "Lançar como nova tentativa para quem já tem nota"
//    e "Publicar as notas para os alunos". "Conferir" manda ao servidor, que lê tudo sem
//    gravar (modo simular).
// 2) Colunas: cada coluna da planilha com o campo (Nome, Matrícula, E-mail, Nota),
//    sugerido pelo cabeçalho.
// 3) Conferir: quantas notas serão lançadas, ignoradas e com erro, com a linha, o aluno do
//    cadastro e o motivo ("Linha 7: A nota 11 passa de 10"). "Lançar" confirma com o sha256
//    e a conferência da simulação (o servidor recusa se o arquivo, as escolhas ou as notas
//    da turma mudaram, e a tela volta ao passo 1).
// 4) Pronto: quantas notas entraram e se ficaram publicadas ou em revisão.
// No celular (375 px) o diálogo ocupa a tela, a conferência é lista de cartões e os botões
// ficam no rodapé.

const STEPS = ['Arquivo', 'Colunas', 'Conferir', 'Pronto']
const ACTION = {
  lancar: { label: 'Lançar', tone: 'success' },
  ignorar: { label: 'Ignorada', tone: 'neutral' },
  erro: { label: 'Com erro', tone: 'danger' },
}
const ACCEPT = '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const MAX_BYTES = 2 * 1024 * 1024
const LIST_LIMIT = 200

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

export function gradeImportSummaryLine(resumo) {
  if (!resumo) return ''
  return [`Lançar ${resumo.lancar || 0}`, `Ignoradas ${resumo.ignorar || 0}`, `Com erro ${resumo.erro || 0}`].join(' · ')
}

function rowTitle(row) {
  const d = row.dados || {}
  return row.cadastro?.nome || d.nome || d.email || (d.matricula ? `Matrícula ${d.matricula}` : '(sem aluno)')
}

// exams: as avaliações do lançamento rápido ({ key, label, manual }); examKey: a já
// escolhida no lançamento manual, se houver.
export default function GradeImportWizard({ open, onClose, onImported, courseId = '', studentClass = '', courseName = '', exams = [], examKey: initialExam = '' }) {
  const [step, setStep] = useState(0)
  const [examKey, setExamKey] = useState(initialExam)
  const [escala, setEscala] = useState('0-10')
  const [file, setFile] = useState(null)
  const [novaTentativa, setNovaTentativa] = useState(false)
  const [publicar, setPublicar] = useState(false)
  const [mapping, setMapping] = useState(null)
  const [sim, setSim] = useState(null)
  const [filter, setFilter] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const requestRef = useRef(0)

  // Cada abertura começa do zero.
  useEffect(() => {
    if (!open) { requestRef.current += 1; return }
    setStep(0); setExamKey(initialExam); setEscala('0-10'); setFile(null); setNovaTentativa(false); setPublicar(false)
    setMapping(null); setSim(null); setFilter(''); setResult(null); setBusy(''); setError('')
  }, [open, initialExam])

  // Mudou a avaliação, a escala ou uma opção: a conferência anterior não vale mais.
  function changeChoice(setter) {
    return (value) => { setter(value); setSim(null); setError('') }
  }

  function form(modo, extra = {}) {
    const data = new FormData()
    data.append('modo', modo)
    data.append('courseId', courseId)
    data.append('studentClass', studentClass)
    data.append('examKey', examKey)
    data.append('escala', escala)
    data.append('novaTentativa', novaTentativa ? 'sim' : 'nao')
    data.append('publicar', publicar ? 'sim' : 'nao')
    if (extra.mapeamento) data.append('mapeamento', JSON.stringify(extra.mapeamento))
    if (extra.sha256) data.append('sha256', extra.sha256)
    if (extra.conferencia) data.append('conferencia', extra.conferencia)
    data.append('arquivo', file, file.name)
    return data
  }

  async function simulate(nextStep, useMapping = mapping) {
    if (!examKey) { setError('Escolha a avaliação.'); return }
    if (!file) { setError('Escolha a planilha.'); return }
    if (file.size > MAX_BYTES) { setError('O arquivo passa de 2 MB. Divida a planilha em arquivos menores.'); return }
    const ticket = ++requestRef.current
    setBusy('simular'); setError('')
    try {
      const data = await api.post('/api/admin/submissions/import', form('simular', { mapeamento: useMapping }), { timeoutMs: 0 })
      if (ticket !== requestRef.current) return
      setSim(data)
      setMapping(data.mapeamento)
      setStep(nextStep)
    } catch (e) {
      if (ticket !== requestRef.current) return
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
      const data = await api.post('/api/admin/submissions/import', form('confirmar', { mapeamento: mapping, sha256: sim.sha256, conferencia: sim.conferencia }), { timeoutMs: 0 })
      if (ticket !== requestRef.current) return
      setResult(data)
      setStep(3)
      onImported?.(data)
    } catch (e) {
      if (ticket !== requestRef.current) return
      // O arquivo, as escolhas ou as notas da turma mudaram: volta ao primeiro passo.
      if (e.data?.code === 'import_changed') { setSim(null); setStep(0) }
      setError(e.message)
    } finally {
      if (ticket === requestRef.current) setBusy('')
    }
  }

  async function downloadList(format) {
    try {
      const query = new URLSearchParams({ format, courseId, studentClass })
      await downloadFile(`/api/admin/submissions/import/template?${query}`, `notas-${studentClass || 'turma'}.${format}`)
    } catch (e) { setError(e.message) }
  }

  function requestClose() {
    if (busy === 'confirmar') return
    onClose?.()
  }

  const resumo = sim?.resumo
  const canImport = !!resumo && resumo.lancar > 0 && !(sim?.problemasMapeamento || []).length && !sim?.turmaEncerrada
  const rows = useMemo(() => (sim?.linhas || []).filter((row) => !filter || row.acao === filter), [sim, filter])
  const mappingChanged = !!sim && JSON.stringify(mapping) !== JSON.stringify(sim.mapeamento)
  const examLabel = sim?.avaliacao?.titulo || exams.find((item) => item.key === examKey)?.label || ''

  let footer
  if (step === 0) {
    footer = <>
      <Button variant="ghost" onClick={requestClose}>Cancelar</Button>
      <Button icon={Upload} loading={busy === 'simular'} disabled={!file || !examKey} onClick={() => simulate(1, mapping)}>Conferir</Button>
    </>
  } else if (step === 1) {
    footer = <>
      <Button variant="ghost" onClick={() => setStep(0)}>Voltar</Button>
      <Button loading={busy === 'simular'} onClick={() => simulate(2)}>{mappingChanged ? 'Aplicar e conferir' : 'Conferir as linhas'}</Button>
    </>
  } else if (step === 2) {
    footer = <>
      <Button variant="ghost" disabled={busy === 'confirmar'} onClick={() => setStep(1)}>Voltar</Button>
      <Button loading={busy === 'confirmar'} disabled={!canImport || busy === 'simular'} onClick={confirm}>
        {resumo ? `Lançar ${plural(resumo.lancar, 'nota', 'notas')}` : 'Lançar'}
      </Button>
    </>
  } else {
    footer = <Button onClick={requestClose}>Concluir</Button>
  }

  return (
    <Modal open={open} onClose={requestClose} size="lg" fullScreenOnPhone
      title="Importar notas por planilha"
      description={`Passo ${step + 1} de 4 · ${STEPS[step]}${courseName ? ` · ${courseName}` : ''} · Turma ${studentClass}`}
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
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_160px] gap-3">
            <Select label="Avaliação" value={examKey} onChange={(e) => changeChoice(setExamKey)(e.target.value)}>
              <option value="">Selecione…</option>
              {exams.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
            </Select>
            <Select label="Notas da planilha" value={escala} onChange={(e) => changeChoice(setEscala)(e.target.value)}>
              <option value="0-10">De 0 a 10</option>
              <option value="0-100">De 0 a 100</option>
            </Select>
          </div>
          <div className="rounded-lg border border-dashed border-border p-4 space-y-3">
            <div className="flex items-center gap-3">
              <FileSpreadsheet size={28} className="text-primary shrink-0" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-text truncate">{file ? file.name : 'Nenhuma planilha escolhida'}</p>
                <p className="text-xs text-muted">CSV ou Excel (.xlsx), até 2 MB e 500 linhas. A primeira linha é o cabeçalho; cada aluno é achado pela matrícula ou pelo e-mail.</p>
              </div>
            </div>
            <input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" aria-label="Planilha das notas"
              onChange={(e) => { setFile(e.target.files?.[0] || null); setSim(null); setMapping(null); setError('') }} />
            <Button variant="secondary" icon={Upload} onClick={() => fileRef.current?.click()}>{file ? 'Trocar planilha' : 'Escolher planilha'}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="text-muted">Lista da turma para preencher:</span>
            <button type="button" className="text-primary underline underline-offset-2" onClick={() => downloadList('csv')}>Baixar CSV</button>
            <button type="button" className="text-primary underline underline-offset-2" onClick={() => downloadList('xlsx')}>Baixar Excel</button>
          </div>
          <Switch checked={novaTentativa} onChange={changeChoice(setNovaTentativa)} label="Lançar como nova tentativa para quem já tem nota" />
          <p className="text-xs text-muted">{novaTentativa
            ? 'Quem já tem nota nesta avaliação ganha outra tentativa, e vale a regra das tentativas da avaliação (Melhor nota, se ninguém mudou). A nota de uma prova aplicada no sistema fica na coluna dela no quadro: a importada entra na coluna do lançamento manual.'
            : 'Quem já tem nota nesta avaliação fica como está: a linha é ignorada.'}</p>
          <Switch checked={publicar} onChange={changeChoice(setPublicar)} label="Publicar as notas para os alunos" />
          <p className="text-xs text-muted">{publicar
            ? 'Os alunos veem as notas assim que forem lançadas.'
            : 'As notas entram em revisão, como no lançamento manual: publique depois em Resultados.'}</p>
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
          <p className="text-sm text-text">
            <span className="font-medium">{examLabel}</span>
            <span className="text-muted"> · notas de {sim.escala === '0-100' ? '0 a 100' : '0 a 10'}{sim.publicar ? ' · publicadas ao lançar' : ' · em revisão'}</span>
          </p>
          {(sim.problemasMapeamento || []).length > 0 ? (
            <ul className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning space-y-1">
              {sim.problemasMapeamento.map((text) => <li key={text}>{text}</li>)}
            </ul>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2" data-testid="grade-import-summary">
                <Count label="Lançar" value={resumo.lancar} tone="text-success" />
                <Count label="Ignoradas" value={resumo.ignorar} tone="text-muted" />
                <Count label="Com erro" value={resumo.erro} tone="text-danger" />
              </div>
              {sim.turmaEncerrada && (
                <p role="alert" className="px-3 py-2 rounded-md text-sm bg-warning-soft text-warning">
                  A turma {sim.turma} foi encerrada e não recebe nota. Para importar, reabra a turma em Turmas.
                </p>
              )}
              {busy === 'confirmar' && <p role="status" className="text-sm text-text">Lançando as notas… Não feche esta janela.</p>}
              {resumo.erro > 0 && <p className="text-xs text-muted">As linhas com erro ficam de fora. Corrija a planilha e importe de novo se precisar (quem já recebeu a nota aparece como ignorado).</p>}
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
                      {row.acao === 'lancar' && <span className="text-sm font-semibold tabular-nums text-text">{fmtGrade(row.nota)}</span>}
                      <Badge tone={ACTION[row.acao]?.tone || 'neutral'} className="ml-auto">{ACTION[row.acao]?.label || row.acao}</Badge>
                    </div>
                    <p className="text-xs text-muted break-words">{[
                      row.dados?.matricula ? `Matrícula ${row.dados.matricula}` : '',
                      row.dados?.email || '',
                      row.dados?.nota ? `Na planilha: ${row.dados.nota}` : '',
                    ].filter(Boolean).join(' · ')}</p>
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
        <div className="space-y-3">
          <div className="px-4 py-3 rounded-lg bg-success-soft text-success text-sm" role="status">
            <p className="font-semibold">{plural(result.lancadas || 0, 'nota lançada', 'notas lançadas')} em {result.avaliacao?.titulo || examLabel}.</p>
            {(result.ignoradas || result.erros) ? <p className="text-xs mt-1">{plural(result.ignoradas || 0, 'linha ignorada', 'linhas ignoradas')} e {plural(result.erros || 0, 'com erro', 'com erro')}.</p> : null}
          </div>
          <p className="text-sm text-muted">{result.publicadas
            ? 'As notas já estão publicadas para os alunos.'
            : 'As notas estão em revisão: os alunos só as veem depois de "Publicar notas".'}</p>
        </div>
      )}
    </Modal>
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
