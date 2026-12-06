import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ChevronDown, FileSpreadsheet, FileText, Filter, Mail, Printer, ScrollText, Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Select } from '../../components/ui/Select'
import { Input } from '../../components/ui/Input'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageState } from '../../components/ui/PageState'
import { useApi } from '../../hooks/useApi'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPermission, canWriteAdminPermission, isFullAdmin } from '../../lib/adminPermissions'
import { api, downloadFile } from '../../lib/api'
import { openPrintWindow } from '../../lib/printDocument'
import { printBoletins } from './boletimPrint'
import { ExportActions } from './relatorios/ExportActions'
import { cardFields, formatCell, isNumericColumn, printReport, resumoItems } from './relatorios/reportView'
import { GuardianLetterDialog } from './GuardianLetterDialog'
import { PageContainer } from '../../components/layout/PageContainer'

// Central de relatórios (fase 3, B14 / P4-S10; FUN-12 e FUN-06, D6 e D7 do P4).
//
// A lista mostra os relatórios que a conta pode tirar (GET /api/admin/reports, já no
// escopo dela). Ao abrir um: os filtros que ele aceita (curso, turma, grupo, aluno,
// período com atalhos, dias sem acesso, disciplina e situação), com as opções de
// GET /api/admin/reports/filter-options (também no escopo, para a Secretaria e a
// Coordenação, que só têm Relatórios); "Ver relatório" traz a primeira página (100 linhas)
// com o resumo e os avisos; "Baixar CSV", "Baixar Excel (XLSX)" e "Imprimir / PDF" usam os
// filtros da tabela que está na tela (e a paginação também, mesmo depois de mexer nos
// filtros sem "Ver relatório"). "Boletins da turma" abre direto a impressão em lote.
// Para o administrador, "Registros administrativos" é um atalho (D7 do P4): escolhe o
// curso, a turma e o período e abre a Auditoria com esses filtros.
// Tudo que é nota, frequência e data vem pronto do servidor; a tela só formata.
// "Responsáveis a avisar" (B20 / P5-S9) tem o filtro "Faltas no período (mínimo)" e, com
// a turma escolhida, o botão "Comunicado aos responsáveis" (o mesmo da Chamada, com o
// período, o mínimo de faltas e o grupo da tabela).
//
// No celular (abaixo de 768 px): os filtros num acordeão "Filtros (N)", a tabela vira uma
// lista de cartões (a primeira coluna como título, até 4 pares e "Ver tudo") e os botões
// de baixar ficam no menu "Baixar".

const PAGE_SIZE = 100
const MAX_CARD_PAIRS = 4
const FORMAT_LABELS = { tela: 'Tela', csv: 'CSV', xlsx: 'Excel', imprimir: 'Imprimir', auditoria: 'Abre a Auditoria' }
const EMPTY_FILTERS = { courseId: '', studentClass: '', groupId: '', aluno: '', from: '', to: '', dias: '', minFaltas: '', disciplinaId: '', situacao: '' }
// O relatório que tem o comunicado impresso da turma (B20).
export const GUARDIAN_REPORT_ID = 'responsaveis-a-avisar'

// Atalho "Registros administrativos" (D7 do P4, só o administrador, audit.view): não é um
// relatório do servidor (o id é reservado em backend/utils/reports.js); abre a Auditoria,
// que já filtra por curso, turma e período e baixa em CSV.
export const AUDIT_SHORTCUT = Object.freeze({
  id: 'registros-administrativos',
  titulo: 'Registros administrativos',
  descricao: 'Quem mudou nota, presença, cadastro e configuração, e quando: abre a Auditoria com o curso, a turma e o período escolhidos.',
  filtros: ['curso', 'turma', 'periodo'],
  obrigatorios: [],
  formatos: ['auditoria'],
  tipo: 'auditoria',
})

// Endereço da Auditoria com os filtros (os nomes que AuditoriaPage lê do endereço).
export function auditPath(filters) {
  const params = new URLSearchParams()
  if (filters.courseId) {
    params.set('courseId', filters.courseId)
    if (filters.studentClass) params.set('studentClass', filters.studentClass)
  }
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  const query = params.toString()
  return `/auditoria${query ? `?${query}` : ''}`
}

function monthBounds(date) {
  const [year, month] = String(date).split('-').map(Number)
  if (!year || !month) return null
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const prefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
  return { from: `${prefix}-01`, to: `${prefix}-${String(last).padStart(2, '0')}` }
}

// Atalhos do período: este mês, cada etapa do período letivo da turma ("1º bimestre"), o
// período letivo inteiro e o ano de hoje.
export function periodShortcuts(hoje, periodoLetivo) {
  const list = []
  const month = monthBounds(hoje)
  if (month) list.push({ id: 'mes', label: 'Este mês', ...month })
  const etapas = Array.isArray(periodoLetivo?.etapas) ? periodoLetivo.etapas : []
  etapas.forEach((etapa) => list.push({ id: `etapa-${etapa.ordem}`, label: etapa.nome, from: etapa.inicio, to: etapa.fim }))
  if (periodoLetivo?.inicio && periodoLetivo?.fim) list.push({ id: 'periodo', label: periodoLetivo.nome || 'Período letivo', from: periodoLetivo.inicio, to: periodoLetivo.fim })
  const year = /^(\d{4})/.exec(String(hoje || ''))
  if (year) list.push({ id: 'ano', label: 'Ano', from: `${year[1]}-01-01`, to: `${year[1]}-12-31` })
  return list
}

// Query do relatório com os filtros que ele aceita e estão preenchidos.
export function reportQuery(report, filters) {
  const accepts = new Set(report?.filtros || [])
  const params = new URLSearchParams()
  if (accepts.has('curso') && filters.courseId) params.set('courseId', filters.courseId)
  if (accepts.has('turma') && filters.studentClass) params.set('studentClass', filters.studentClass)
  if (accepts.has('grupo') && filters.groupId) params.set('groupId', filters.groupId)
  if (accepts.has('aluno') && filters.aluno) {
    if (filters.aluno.startsWith('email:')) params.set('studentEmail', filters.aluno.slice(6))
    else params.set('studentId', filters.aluno)
  }
  if (accepts.has('periodo')) {
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
  }
  if (accepts.has('dias') && filters.dias) params.set('dias', String(filters.dias))
  if (accepts.has('faltas') && filters.minFaltas) params.set('minFaltas', String(filters.minFaltas))
  if (accepts.has('disciplina') && filters.disciplinaId) params.set('disciplinaId', filters.disciplinaId)
  if (accepts.has('situacao') && filters.situacao) params.set('situacao', filters.situacao)
  return params
}

// O que falta para rodar: o primeiro filtro obrigatório vazio, com a frase da tela.
export function missingRequired(report, filters) {
  const required = new Set(report?.obrigatorios || [])
  if (required.has('curso') && !filters.courseId) return { field: 'courseId', message: 'Escolha o curso.' }
  if (required.has('turma') && !filters.studentClass) return { field: 'studentClass', message: 'Escolha a turma.' }
  if (required.has('aluno') && !filters.aluno) return { field: 'aluno', message: 'Escolha o aluno.' }
  return null
}

function filledCount(report, filters) {
  const accepts = new Set(report?.filtros || [])
  let count = 0
  if (accepts.has('curso') && filters.courseId) count += 1
  if (accepts.has('turma') && filters.studentClass) count += 1
  if (accepts.has('grupo') && filters.groupId) count += 1
  if (accepts.has('aluno') && filters.aluno) count += 1
  if (accepts.has('periodo') && (filters.from || filters.to)) count += 1
  if (accepts.has('dias') && filters.dias) count += 1
  if (accepts.has('faltas') && filters.minFaltas) count += 1
  if (accepts.has('disciplina') && filters.disciplinaId) count += 1
  if (accepts.has('situacao') && filters.situacao) count += 1
  return count
}

function fileBase(report) {
  return `relatorio_${report.id}`
}

// Campo do servidor (field) -> campo da tela.
const FIELD_OF = { courseId: 'courseId', studentClass: 'studentClass', groupId: 'groupId', studentId: 'aluno', studentEmail: 'aluno', from: 'from', to: 'to', dias: 'dias', minFaltas: 'minFaltas', disciplinaId: 'disciplinaId', situacao: 'situacao' }

function errorOf(e) {
  const field = e?.data?.field ? FIELD_OF[e.data.field] || null : null
  return { message: e?.message || 'Não foi possível tirar o relatório.', field }
}

function ReportCatalog({ relatorios, onOpen }) {
  if (!relatorios.length) {
    return <EmptyState icon={FileText} title="Nenhum relatório para esta conta" description="Peça ao administrador a permissão Relatórios na tela Administradores." />
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Relatórios disponíveis">
      {relatorios.map((report) => (
        <li key={report.id}>
          <Card as="button" type="button" className="flex h-full w-full flex-col items-start gap-2 p-4 text-left transition-colors hover:border-[var(--border-strong)]" onClick={() => onOpen(report.id)}>
            <span className="text-[0.9375rem] font-semibold text-text">{report.titulo}</span>
            {report.descricao && <span className="text-sm text-muted">{report.descricao}</span>}
            <span className="mt-auto flex flex-wrap gap-1.5 pt-1">
              {(report.formatos || []).map((format) => <Badge key={format} tone="neutral">{FORMAT_LABELS[format] || format}</Badge>)}
            </span>
          </Card>
        </li>
      ))}
    </ul>
  )
}

function ReportFilters({ report, filters, setFilters, options, optionsLoading, fieldError, onSubmit, submitLabel, busy }) {
  const accepts = new Set(report.filtros || [])
  const required = new Set(report.obrigatorios || [])
  const [open, setOpen] = useState(false)
  // No celular, o erro de um campo abre o acordeão para o campo aparecer.
  useEffect(() => { if (fieldError && fieldError.field) setOpen(true) }, [fieldError])
  const count = filledCount(report, filters)
  const set = (patch) => setFilters((current) => ({ ...current, ...patch }))
  const cursos = options?.cursos || []
  const turmas = options?.turmas || []
  const shortcuts = periodShortcuts(options?.hoje, options?.periodoLetivo)
  const err = (field) => (fieldError && fieldError.field === field ? fieldError.message : undefined)
  const label = (text, id) => `${text}${required.has(id) ? '' : ' (opcional)'}`

  return (
    <Card className="p-4">
      <button type="button" className="flex h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold text-text md:hidden" aria-expanded={open} aria-controls="relatorio-filtros" onClick={() => setOpen((value) => !value)}>
        <span className="flex items-center gap-2"><Filter size={16} aria-hidden="true" /> Filtros ({count})</span>
        <ChevronDown size={16} aria-hidden="true" className="transition-transform" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>
      <form
        id="relatorio-filtros"
        className={`${open ? 'mt-3 flex' : 'hidden'} flex-col gap-4 md:mt-0 md:flex`}
        onSubmit={(event) => { event.preventDefault(); onSubmit() }}
        aria-label="Filtros do relatório"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {accepts.has('curso') && (
            <Select label={label('Curso', 'curso')} value={filters.courseId} error={err('courseId')}
              onChange={(e) => set({ courseId: e.target.value, studentClass: '', groupId: '', aluno: '', disciplinaId: '' })}>
              <option value="">{optionsLoading && !cursos.length ? 'Carregando…' : 'Escolha o curso'}</option>
              {cursos.map((curso) => <option key={curso.id} value={curso.id}>{curso.nome}</option>)}
            </Select>
          )}
          {accepts.has('turma') && (
            <Select label={label('Turma', 'turma')} value={filters.studentClass} error={err('studentClass')} disabled={!filters.courseId}
              onChange={(e) => set({ studentClass: e.target.value, groupId: '', aluno: '' })}>
              <option value="">{required.has('turma') ? 'Escolha a turma' : 'Todas as turmas do curso'}</option>
              {turmas.map((turma) => <option key={turma.nome} value={turma.nome}>{turma.nome}{turma.encerrada ? ' (encerrada)' : ''}</option>)}
            </Select>
          )}
          {accepts.has('grupo') && (
            <Select label={label('Grupo', 'grupo')} value={filters.groupId} error={err('groupId')} disabled={!filters.studentClass || !(options?.grupos || []).length}
              onChange={(e) => set({ groupId: e.target.value })}>
              <option value="">{filters.studentClass && !(options?.grupos || []).length ? 'Turma sem grupos' : 'Todos os alunos'}</option>
              {(options?.grupos || []).map((grupo) => <option key={grupo.id} value={grupo.id}>{grupo.nome}</option>)}
            </Select>
          )}
          {accepts.has('aluno') && (
            <Select label={label('Aluno', 'aluno')} value={filters.aluno} error={err('aluno')} disabled={!filters.studentClass}
              onChange={(e) => set({ aluno: e.target.value })}>
              <option value="">{filters.studentClass ? 'Todos os alunos' : 'Escolha a turma antes'}</option>
              {(options?.alunos || []).map((aluno) => {
                const value = aluno.id || `email:${aluno.email}`
                return <option key={value} value={value}>{aluno.nome}{aluno.encerrado ? ' (cadastro encerrado)' : ''}</option>
              })}
            </Select>
          )}
          {accepts.has('disciplina') && (
            <Select label={label('Disciplina', 'disciplina')} value={filters.disciplinaId} error={err('disciplinaId')} disabled={!filters.courseId}
              onChange={(e) => set({ disciplinaId: e.target.value })}>
              <option value="">Todas as disciplinas</option>
              {(options?.disciplinas || []).map((disciplina) => <option key={disciplina.id} value={disciplina.id}>{disciplina.nome}</option>)}
            </Select>
          )}
          {accepts.has('situacao') && (
            <Select label="Situação" value={filters.situacao || 'ativos'} error={err('situacao')} onChange={(e) => set({ situacao: e.target.value === 'ativos' ? '' : e.target.value })}>
              <option value="ativos">Só os ativos</option>
              <option value="todos">Todos (com os encerrados)</option>
            </Select>
          )}
          {accepts.has('dias') && (
            <Input label="Sem acesso há (dias)" type="number" inputMode="numeric" min={1} max={365} placeholder="7" value={filters.dias} error={err('dias')}
              helper="De 1 a 365. Vazio: 7 dias." onChange={(e) => set({ dias: e.target.value })} />
          )}
          {accepts.has('faltas') && (
            <Input label="Faltas no período (mínimo)" type="number" inputMode="numeric" min={1} max={999} placeholder="1" value={filters.minFaltas} error={err('minFaltas')}
              helper="Faltas são aulas. Vazio: 1 falta." onChange={(e) => set({ minFaltas: e.target.value })} />
          )}
        </div>
        {accepts.has('periodo') && (
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-text">Período (opcional)</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Input label="De" type="date" value={filters.from} error={err('from')} onChange={(e) => set({ from: e.target.value })} />
              <Input label="Até" type="date" value={filters.to} error={err('to')} onChange={(e) => set({ to: e.target.value })} />
            </div>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Atalhos do período">
              {shortcuts.map((shortcut) => {
                const active = filters.from === shortcut.from && filters.to === shortcut.to
                return (
                  <button key={shortcut.id} type="button" aria-pressed={active}
                    className={`h-9 rounded-full border px-3 text-xs font-medium ${active ? 'border-primary bg-primary-soft text-text' : 'border-border text-muted hover:text-text'}`}
                    onClick={() => set({ from: shortcut.from, to: shortcut.to })}>
                    {shortcut.label}
                  </button>
                )
              })}
              {(filters.from || filters.to) && (
                <button type="button" className="h-9 rounded-full px-3 text-xs font-medium text-muted underline hover:text-text" onClick={() => set({ from: '', to: '' })}>Limpar período</button>
              )}
            </div>
            {!filters.from && !filters.to && (
              <p className="mt-1 text-xs text-subtle">
                {report.tipo === 'auditoria' ? 'Sem datas, a Auditoria mostra todos os registros, do mais novo para o mais antigo.' : 'Sem datas, o relatório usa o mês de hoje. O período vai até 400 dias.'}
              </p>
            )}
          </fieldset>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button type="submit" icon={report.tipo === 'boletins' ? Printer : report.tipo === 'auditoria' ? ScrollText : Search} loading={busy} className="h-11 sm:h-[38px]">{submitLabel}</Button>
        </div>
      </form>
    </Card>
  )
}

function ResultTable({ colunas, linhas }) {
  return (
    <div className="hidden overflow-x-auto rounded-xl border border-border bg-surface md:block">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="bg-surface-2 text-left text-xs text-muted">
            {colunas.map((coluna) => (
              <th key={coluna.id} scope="col" className={`px-3 py-2 font-semibold ${isNumericColumn(coluna) ? 'text-right' : ''}`}>{coluna.rotulo}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha, index) => (
            <tr key={index} className="border-t border-border">
              {colunas.map((coluna) => (
                <td key={coluna.id} className={`px-3 py-2 text-text ${isNumericColumn(coluna) ? 'text-right tabular-nums' : ''} ${coluna.id === 'assinatura' ? 'min-w-[10rem]' : ''}`}>
                  {coluna.id === 'assinatura' ? '' : formatCell(linha[coluna.id], coluna.tipo)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ResultCard({ colunas, linha }) {
  const [all, setAll] = useState(false)
  const { title, pares } = cardFields(colunas, linha)
  const visible = all ? pares : pares.slice(0, MAX_CARD_PAIRS)
  return (
    <li className="rounded-xl border border-border bg-surface px-3 py-3">
      <p className="break-words text-sm font-semibold text-text">{title}</p>
      <dl className="mt-2 space-y-1 text-sm">
        {visible.map((par) => (
          <div key={par.id} className="flex items-start justify-between gap-3">
            <dt className="min-w-0 text-muted">{par.rotulo}</dt>
            <dd className="min-w-0 break-words text-right text-text">{par.valor}</dd>
          </div>
        ))}
      </dl>
      {pares.length > MAX_CARD_PAIRS && (
        <button type="button" className="mt-2 h-9 text-sm font-medium text-primary" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? 'Ver menos' : 'Ver tudo'}
        </button>
      )}
    </li>
  )
}

function ReportResult({ result, onPage, paging }) {
  const colunas = result.colunas || []
  const linhas = result.linhas || []
  const resumo = resumoItems(result.resumo)
  const start = linhas.length ? result.offset + 1 : 0
  const end = result.offset + linhas.length
  return (
    <section className="space-y-3" aria-label="Resultado do relatório">
      {(result.filtrosAplicados || []).length > 0 && (
        <p className="text-xs text-muted">
          {(result.filtrosAplicados || []).map((filtro) => `${filtro.rotulo}: ${filtro.valor}`).join(' · ')}
        </p>
      )}
      {resumo.length > 0 && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Resumo">
          {resumo.map((item) => (
            <div key={item.chave} className="rounded-xl border border-border bg-surface px-3 py-2">
              <dt className="text-2xs font-medium uppercase tracking-wide text-subtle">{item.rotulo}</dt>
              <dd className="text-lg font-semibold tabular-nums text-text">{item.valor}</dd>
            </div>
          ))}
        </dl>
      )}
      {(result.avisos || []).map((aviso) => (
        <p key={aviso} role="status" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" /> <span>{aviso}</span>
        </p>
      ))}
      {result.total === 0 ? (
        <Card><EmptyState icon={Search} title="Nenhuma linha com estes filtros" description="Mude o período, a turma ou a situação e veja de novo." /></Card>
      ) : (
        <>
          <ResultTable colunas={colunas} linhas={linhas} />
          <ul className="space-y-2 md:hidden" aria-label="Linhas do relatório">
            {linhas.map((linha, index) => <ResultCard key={`${result.offset}-${index}`} colunas={colunas} linha={linha} />)}
          </ul>
          <div className="flex flex-col gap-2 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
            <span>Mostrando {start}–{end} de {result.total}</span>
            {result.total > linhas.length && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" className="h-11 flex-1 sm:h-8 sm:flex-none" disabled={paging || result.offset === 0} onClick={() => onPage(Math.max(0, result.offset - PAGE_SIZE))}>Anterior</Button>
                <Button size="sm" variant="secondary" className="h-11 flex-1 sm:h-8 sm:flex-none" disabled={paging || end >= result.total} onClick={() => onPage(result.offset + PAGE_SIZE)}>Próxima</Button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

// "Responsáveis a avisar" (B20): o comunicado impresso da turma da tabela, com o período,
// o mínimo de faltas e o grupo dela (os filtros que o servidor aplicou).
function GuardianLetterAction({ result, options, auth, open, setOpen }) {
  const filtros = result?.filtros || {}
  if (!filtros.studentClass) {
    return <p className="text-xs text-muted">Para imprimir o comunicado aos responsáveis (uma folha por aluno), escolha a turma e toque em "Ver relatório".</p>
  }
  const readOnly = !canWriteAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_STUDENTS)
  const curso = (options?.cursos || []).find((item) => item.id === filtros.courseId)
  const grupo = filtros.groupId ? (options?.grupos || []).find((item) => item.id === filtros.groupId) : null
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted">Uma folha por aluno com a mensagem pronta e o canhoto para o responsável assinar; depois, registre a entrega.</p>
      <Button size="sm" variant="secondary" icon={Mail} className="h-11 w-full sm:h-8 sm:w-auto" onClick={() => setOpen(true)}>Comunicado aos responsáveis</Button>
      <GuardianLetterDialog
        open={open}
        onClose={() => setOpen(false)}
        courseId={filtros.courseId}
        studentClass={filtros.studentClass}
        courseName={curso?.nome || ''}
        initial={{ de: filtros.from, ate: filtros.to, motivo: 'faltas' }}
        minFaltas={filtros.minFaltas || 1}
        groupId={filtros.groupId || ''}
        groupName={grupo?.nome || ''}
        readOnly={readOnly}
      />
    </div>
  )
}

function ReportView({ report, onBack }) {
  const { courseId: workspaceCourse, className: workspaceClass } = useAdminWorkspace()
  const accepts = new Set(report.filtros || [])
  const [filters, setFilters] = useState(() => ({
    ...EMPTY_FILTERS,
    courseId: accepts.has('curso') ? workspaceCourse || '' : '',
    studentClass: accepts.has('turma') && workspaceCourse ? workspaceClass || '' : '',
  }))
  const optionsQuery = new URLSearchParams()
  if (filters.courseId) optionsQuery.set('courseId', filters.courseId)
  if (filters.courseId && filters.studentClass) optionsQuery.set('studentClass', filters.studentClass)
  const optionsPath = `/api/admin/reports/filter-options${optionsQuery.toString() ? `?${optionsQuery}` : ''}`
  const options = useApi(optionsPath, [optionsPath])
  const [result, setResult] = useState(null)
  const [applied, setApplied] = useState(null)
  // Os filtros da tabela que está na tela: a paginação usa estes, não os que estão sendo
  // mexidos no formulário (senão "Próxima" trazia a página 2 de um resultado novo).
  const [appliedFilters, setAppliedFilters] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const isBoletins = report.tipo === 'boletins'
  const isAuditShortcut = report.tipo === 'auditoria'
  const isGuardianReport = report.id === GUARDIAN_REPORT_ID
  const [letterOpen, setLetterOpen] = useState(false)
  const { auth } = useAuth()
  const navigate = useNavigate()
  const autoRan = useRef(false)

  // Curso ou turma que a conta não vê (ou que não existe mais): sai do filtro e as opções
  // voltam a carregar sem ele.
  const optionsField = options.error?.data?.field || ''
  useEffect(() => {
    if (optionsField === 'courseId') setFilters((current) => ({ ...current, courseId: '', studentClass: '', groupId: '', aluno: '', disciplinaId: '' }))
    else if (optionsField === 'studentClass') setFilters((current) => ({ ...current, studentClass: '', groupId: '', aluno: '' }))
  }, [optionsField])

  async function load(nextFilters, offset = 0) {
    const missing = missingRequired(report, nextFilters)
    if (missing) {
      setError(missing)
      return
    }
    const params = reportQuery(report, nextFilters)
    setBusy(offset ? 'page' : 'run')
    setError(null)
    setNotice('')
    try {
      const page = new URLSearchParams(params)
      page.set('offset', String(offset))
      page.set('limit', String(PAGE_SIZE))
      const data = await api.get(`/api/admin/reports/${encodeURIComponent(report.id)}?${page}`)
      setResult(data.relatorio)
      setApplied(params)
      setAppliedFilters(nextFilters)
    } catch (e) {
      setError(errorOf(e))
      if (!offset) { setResult(null); setApplied(null); setAppliedFilters(null) }
    } finally {
      setBusy('')
    }
  }

  // Boletins da turma: a janela abre no clique (antes de esperar o servidor), um boletim
  // por folha.
  async function printCards() {
    const missing = missingRequired(report, filters)
    if (missing) { setError(missing); return }
    const params = reportQuery(report, filters)
    setBusy('run')
    setError(null)
    setNotice('')
    const win = openPrintWindow('Preparando os boletins…')
    try {
      const lote = await api.get(`/api/admin/reports/report-cards?${params}`)
      if (!lote.boletins || !lote.boletins.length) {
        try { win?.close() } catch { /* janela já fechada */ }
        // Nada saiu: a frase diz isso primeiro e traz todos os avisos (a turma só com
        // anonimizados dá "Nenhum aluno..." e quantos ficaram de fora).
        const avisos = (lote.avisos || []).filter(Boolean)
        setNotice(['Nenhum boletim foi impresso.', ...(avisos.length ? avisos : ['Nenhum aluno para imprimir com estes filtros.'])].join(' '))
        return
      }
      if (!printBoletins(lote, win)) throw new Error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site e tente de novo.')
      setNotice(`${lote.boletins.length} ${lote.boletins.length === 1 ? 'boletim enviado' : 'boletins enviados'} para a impressão.${(lote.avisos || []).length ? ` ${lote.avisos.join(' ')}` : ''}`)
    } catch (e) {
      try { win?.close() } catch { /* janela já fechada */ }
      setError(errorOf(e))
    } finally {
      setBusy('')
    }
  }

  // Relatório com os filtros obrigatórios já preenchidos pelo curso e a turma do painel:
  // abre direto na tabela.
  useEffect(() => {
    if (autoRan.current || isBoletins || isAuditShortcut) return
    autoRan.current = true
    if (!missingRequired(report, filters)) load(filters)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function download(format) {
    if (!applied) return
    setBusy(format)
    setError(null)
    try {
      const params = new URLSearchParams(applied)
      params.set('format', format)
      await downloadFile(`/api/admin/reports/${encodeURIComponent(report.id)}?${params}`, `${fileBase(report)}.${format}`)
    } catch (e) {
      setError(errorOf(e))
    } finally {
      setBusy('')
    }
  }

  async function printTable() {
    if (!applied) return
    setBusy('print')
    setError(null)
    const win = openPrintWindow('Preparando o relatório…')
    try {
      const params = new URLSearchParams(applied)
      params.set('imprimir', '1')
      const payload = await api.get(`/api/admin/reports/${encodeURIComponent(report.id)}?${params}`)
      if (!printReport(payload, win)) throw new Error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site e tente de novo.')
    } catch (e) {
      try { win?.close() } catch { /* janela já fechada */ }
      setError(errorOf(e))
    } finally {
      setBusy('')
    }
  }

  const formatos = new Set(report.formatos || [])
  const actions = !applied || !result || isBoletins || isAuditShortcut ? [] : [
    formatos.has('csv') ? { id: 'csv', label: 'Baixar CSV', icon: FileText, onClick: () => download('csv'), busy: busy === 'csv' } : null,
    formatos.has('xlsx') ? { id: 'xlsx', label: 'Baixar Excel (XLSX)', icon: FileSpreadsheet, onClick: () => download('xlsx'), busy: busy === 'xlsx' } : null,
    formatos.has('imprimir') ? { id: 'print', label: 'Imprimir / PDF', icon: Printer, onClick: printTable, busy: busy === 'print' } : null,
  ]
  const tableChanged = applied && reportQuery(report, filters).toString() !== applied.toString()

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Button variant="ghost" size="sm" icon={ArrowLeft} className="-ml-2 h-11 sm:h-8" onClick={onBack}>Todos os relatórios</Button>
          <h2 className="mt-1 text-lg font-semibold text-text">{report.titulo}</h2>
          {report.descricao && <p className="text-sm text-muted">{report.descricao}</p>}
        </div>
        <ExportActions actions={actions} className="w-full sm:w-auto" />
      </div>
      <ReportFilters
        report={report}
        filters={filters}
        setFilters={setFilters}
        options={options.data}
        optionsLoading={options.loading}
        fieldError={error}
        busy={busy === 'run'}
        submitLabel={isBoletins ? 'Imprimir boletins' : isAuditShortcut ? 'Abrir na Auditoria' : 'Ver relatório'}
        onSubmit={() => (isBoletins ? printCards() : isAuditShortcut ? navigate(auditPath(filters)) : load(filters))}
      />
      {options.error && !optionsField && <p role="alert" className="text-sm text-danger">{options.error.message}</p>}
      {error && !error.field && <p role="alert" className="text-sm text-danger">{error.message}</p>}
      {notice && <p role="status" className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info">{notice}</p>}
      {isAuditShortcut ? (
        <p className="text-sm text-muted">A Auditoria mostra cada registro com quem fez, quando, o valor de antes e o de depois. Lá dá para filtrar também por categoria e por quem fez, e baixar em CSV.</p>
      ) : isBoletins ? (
        <p className="text-sm text-muted">Cada aluno sai numa folha, com as notas publicadas, a situação, a frequência por disciplina e as linhas de assinatura. Na caixa de impressão, escolha a impressora ou "Salvar como PDF".</p>
      ) : result ? (
        <>
          {tableChanged && <p className="text-xs text-warning" role="status">Os filtros mudaram: toque em "Ver relatório" para atualizar a tabela antes de baixar ou imprimir.</p>}
          {isGuardianReport && (
            <GuardianLetterAction result={result} options={options.data} auth={auth} open={letterOpen} setOpen={setLetterOpen} />
          )}
          <ReportResult result={result} paging={busy === 'page'} onPage={(offset) => load(appliedFilters || filters, offset)} />
        </>
      ) : busy !== 'run' && (
        <Card><EmptyState icon={Search} title="Escolha os filtros" description={`Depois toque em "Ver relatório". ${report.obrigatorios?.length ? 'Os campos sem "(opcional)" são obrigatórios.' : ''}`} /></Card>
      )}
    </div>
  )
}

export default function RelatoriosPage() {
  const catalog = useApi('/api/admin/reports')
  const { auth } = useAuth()
  const [params, setParams] = useSearchParams()
  const canAudit = isFullAdmin(auth) && canAccessAdminPermission(auth, ADMIN_PERMISSIONS.AUDIT_VIEW)
  const relatorios = useMemo(() => [...(catalog.data?.relatorios || []), ...(canAudit ? [AUDIT_SHORTCUT] : [])], [catalog.data, canAudit])
  const selectedId = params.get('r') || ''
  const selected = relatorios.find((report) => report.id === selectedId) || null

  const open = (id) => setParams(id ? { r: id } : {})

  return (
    <PageContainer size="largo" className="space-y-5">
      <PageHeader title="Relatórios" helpTopic="relatorios" helpClassName="h-11 w-11 md:h-8 md:w-8" subtitle="Listas, frequência, notas, progresso e boletins das suas turmas, na tela, em planilha ou para imprimir." />
      <PageState loading={catalog.loading} error={catalog.error} onRetry={catalog.refetch}>
        {selected
          ? <ReportView key={selected.id} report={selected} onBack={() => open('')} />
          : (
            <>
              {selectedId && <p role="status" className="text-sm text-warning">Esse relatório não está disponível para a sua conta. Escolha outro abaixo.</p>}
              <ReportCatalog relatorios={relatorios} onOpen={open} />
            </>
          )}
      </PageState>
      <p className="text-xs text-subtle">Baixar ou imprimir um relatório fica registrado na Auditoria (qual relatório, os filtros e quantas linhas). Até 5.000 linhas por arquivo; o período vai até 400 dias.</p>
    </PageContainer>
  )
}
