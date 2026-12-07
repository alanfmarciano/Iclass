import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, PenLine, ArrowRight, BarChart3, BookOpen, CheckCircle2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardList, Download, Eye, EyeOff, FilePlus2, FileSpreadsheet, FileStack, History, Info, Layers3, Loader2, RotateCcw, Table2, Target, Trash2, TrendingUp, Users, XCircle } from 'lucide-react'
import '../../styles/resultados-board.css'
import { DataTable } from '../../components/ui/Table'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { Modal } from '../../components/ui/Modal'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { PageState } from '../../components/ui/PageState'
import { PageHeader } from '../../components/ui/PageHeader'
import { useApi } from '../../hooks/useApi'
import { api, downloadFile } from '../../lib/api'
import { countByBand, criterioOf, fmtGrade, fmtGradeValue, fmtMencao, gradeBandRanges, gradeOf, gradeTone, isValidScore, previewQuickGrade, scoreBand, situacaoTone, validateQuickGrade } from '../../lib/grades'
import { GradebookPanel } from './GradebookPanel'
import { GradingPlanPanel } from './GradingPlanPanel'
import { ApplicationAuditModal, DeletedGradesModal } from './GradeAuditPanels'
import { printBoletim } from './boletimPrint'
import { openPrintWindow, schoolFromBranding } from '../../lib/printDocument'
import { useBranding } from '../../context/BrandingProvider'
import { useToast } from '../../context/ToastProvider'
import { normalizeEvaluation, snapshotsFromHistory } from './examTools'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { deliveryLabel } from './attemptDelivery'
import { reviewLettersNote } from './reviewLetters'
import { ReviewQuestionCard } from './ReviewQuestionCard'
import { answerStatus, studentAnswerText } from '../exam/answerView'
import { GradeReasonDialog, isReasonRequiredError } from './GradeReasonDialog'
import GradeImportWizard from './GradeImportWizard'
import { displayEmail, isStudentIdParam, studentRouteKey } from '../../lib/studentProfile'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPermission, canWriteAdminPermission } from '../../lib/adminPermissions'
import { PageContainer } from '../../components/layout/PageContainer'

function useCountUp(value, durationMs = 900) {
  const [display, setDisplay] = useState(0)
  useEffect(() => {
    const target = Number(value) || 0
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(target)
      return
    }
    let raf = 0
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(1, (now - start) / durationMs)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(target * eased)
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, durationMs])
  return display
}

const EMPTY_MANUAL = {
  mode: 'quick',
  studentEmail: '',
  className: '',
  courseId: '',
  examKey: '',
  grade: '',
  correctCount: '',
  totalCount: '',
  type: 'impressa',
  snapshotId: '',
  answers: {},
}

const RESULT_POLICIES = [
  { value: 'highest', label: 'Melhor nota' },
  { value: 'latest', label: 'Última tentativa' },
  { value: 'average', label: 'Média das consideradas' },
  { value: 'selected', label: 'Tentativa escolhida' },
]

// Diálogo do motivo para cada ação na composição da nota (nota já publicada).
const RESULT_ACTION_TEXT = {
  policy: { title: 'Mudar a regra de cálculo?', confirm: 'Mudar a regra' },
  select: { title: 'Usar esta tentativa para a nota?', confirm: 'Usar esta nota' },
  archive: { title: 'Desconsiderar esta tentativa?', confirm: 'Desconsiderar' },
  restore: { title: 'Reconsiderar esta tentativa?', confirm: 'Reconsiderar' },
}
const PUBLISHED_NOTE = 'Esta nota já foi publicada para o aluno: a mudança fica na auditoria e no histórico da nota, com o motivo.'

const MODULE_ACCENTS = ['#d9776b', '#6fa294', '#6f88b0', '#c6a35b', '#9b7fa6', '#c07c9e']

// Rótulo curto da política para a linha compacta.
const POLICY_SHORT = { highest: 'Maior nota', latest: 'Última', average: 'Média', selected: 'Escolhida' }

// Faixa de cor da nota (escala 0-100) — gradação quente "Brasa", não arco-íris.
// A faixa vem de gradeBand (web/src/lib/grades.js), a mesma regra do servidor.
// Nota inválida de registro antigo (vazia ou fora de 0 a 10) fica neutra.
const BAND_CLASS = { excelente: 'rb-g9', bom: 'rb-g7', suficiente: 'rb-g6', abaixo: 'rb-g0', muito_abaixo: 'rb-g0' }
const TONE_COLOR = { success: 'var(--success)', warning: 'var(--warning)', danger: 'var(--danger)', neutral: 'var(--border)' }
// Cor de cada barra da "Distribuição de notas" (faixas de gradeBand, da mais baixa à mais alta).
const DISTRIBUTION_COLOR = { muito_abaixo: 'var(--danger)', abaixo: 'var(--warning)', suficiente: 'var(--info)', bom: 'var(--primary)', excelente: 'var(--success)' }

// Estado de uma tentativa dentro do grupo (fonte: campos enriquecidos do backend).
// 'count' = compõe a nota · 'off' = desconsiderada (arquivada) · 'disc' = ativa mas a regra não usa.
const attemptState = (s) => (s.resultStatus === 'archived' ? 'off' : (s.countsTowardResult === true ? 'count' : 'disc'))
const STATE_LABEL = { count: 'Compõe a nota', disc: 'Descartada', off: 'Desconsiderada' }
const fmtNota = (s) => fmtGrade(s, '-')
// Tentativa que espera a correção do professor ou que o professor anulou (P3-S4a,
// enrichSubmissionsWithAttemptResult): em vez da nota gravada (só a parcial das objetivas,
// ou a original da anulada), o que ela é (A18).
const ANULADA_SHORT = { zero: 'Anulada (zero)', desconsiderar: 'Anulada (não conta)' }
const attemptPendingLabel = (s) => (s?.integrityDecision && ANULADA_SHORT[s.integrityDecision]) || (s?.awaitingCorrection ? 'Aguardando correção' : '')
// Endereço da tela Corrigir (CorrecaoPage): com a entrega, só com a prova ou só com a
// aplicação escolhida no filtro de Resultados (?applicationId=, como no desenho).
const CORRECTION_ROUTE = '/resultados/correcao'
export function correctionPath({ id, examKey, applicationId } = {}) {
  const query = new URLSearchParams()
  if (id) query.set('submissionId', id)
  if (examKey) query.set('examKey', examKey)
  if (applicationId) query.set('applicationId', applicationId)
  const text = query.toString()
  return text ? CORRECTION_ROUTE + '?' + text : CORRECTION_ROUTE
}

// Explica em uma linha como a nota da prova foi formada, conforme a política. O
// resultado é a nota consolidada que o servidor calculou (consolidatedScore).
function formulaText(policy, attempts, score) {
  const counts = attempts.filter((a) => a.countsTowardResult === true && a.resultStatus !== 'archived')
  if (policy === 'average') {
    const parts = counts.map((a) => fmtNota(a.score)).join(' + ')
    return `Média das consideradas — (${parts}) ÷ ${counts.length} = ${fmtNota(score)}.`
  }
  if (policy === 'latest') return 'Última tentativa — vale a entrega mais recente entre as que contam.'
  if (policy === 'selected') return 'Tentativa escolhida — o professor fixou qual tentativa vale.'
  return 'Maior nota — entre as tentativas que contam, vale a maior.'
}

function ResultPageFrame({ title, subtitle, backLabel, onBack, action = null, children }) {
  return (
    <section className="space-y-5">
      <header>
        <button
          type="button"
          onClick={onBack}
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-text"
        >
          <ArrowLeft size={16} />
          {backLabel}
        </button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-text">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
          </div>
          {action}
        </div>
      </header>
      <div>{children}</div>
    </section>
  )
}

// Chave de grupo alinhada ao backend (attemptGroupKey): inclui o e-mail para
// não misturar tentativas legadas de alunos diferentes na mesma turma/prova.
function attemptGroupKey(item) {
  const email = String(item.student?.email || item.studentEmail || item.email || '').trim().toLowerCase()
  const course = String(item.student?.courseId || item.courseId || '')
  const klass = String(item.student?.studentClass || item.studentClass || '')
  const scope = item.applicationId ? `application:${item.applicationId}` : `legacy-exam:${String(item.examKey || '')}`
  return `${email}::${course}::${klass}::${scope}`
}

// Nota do grupo: a consolidada que o servidor calculou (consolidatedScore; GET
// /api/admin/submissions sempre manda o campo, null quando o grupo não tem nota
// válida). O navegador não recalcula a regra maior/última/média/escolhida (ENG-02).
function groupScore(attempts) {
  const score = attempts.find((a) => a.consolidatedScore != null)?.consolidatedScore
  return isValidScore(score) ? Number(score) : null
}

function consolidatedScores(submissions) {
  const groups = new Map()
  submissions.forEach((item) => {
    // Nota de avaliação manual arquivada (assessmentArchived, B6): fica na lista e sai da
    // média do aluno, como no quadro e no boletim.
    if (item.assessmentArchived === true) return
    const key = attemptGroupKey(item)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  })
  return [...groups.values()].map(groupScore).filter(Number.isFinite)
}

function studentInClass(student, className) {
  if (!className) return true
  if (student.studentClass === className) return true
  return (student.classes || []).some((cls) => (typeof cls === 'string' ? cls : cls?.name) === className)
}

function snapshotOptions(history) {
  const items = []
  ;(history || []).forEach((entry, entryIndex) => {
    snapshotsFromHistory(entry).forEach((snapshot, snapshotIndex) => {
      items.push({
        id: `${entry.id || entryIndex}:${snapshotIndex}`,
        entry,
        snapshot,
        label: `${entry.type === 'impressa' ? 'Impressa' : 'Online'} ${entry.label || `#${entryIndex + 1}`} - ${snapshot.version || 'A'} - código ${snapshot.examCode || '-'}`,
      })
    })
  })
  return items
}

// Estrutura mínima (módulo e nome de cada prova) a partir do quadro de notas, para quem
// abre Resultados sem o editor de cursos (Coordenação, Secretaria com Resultados): a rota
// da estrutura pede page.editor e daria 403. O quadro vem na ordem da estrutura do curso;
// o nome da prova é o da estrutura (unitName), igual ao que o professor vê; sem ele (quadro
// de antes da atualização), o rótulo da coluna, e prova aplicada mais de uma vez, com uma
// coluna por aplicação "Título (2ª aplicação)", fica com o título sem o sufixo. Prova fora
// da estrutura ("Outras avaliações") fica fora, como na estrutura de verdade.
export const OTHER_EXAMS_MODULE = 'Outras avaliações'
export function structureFromGradebook(gradebook) {
  const columns = Array.isArray(gradebook?.columns) ? gradebook.columns : []
  const byExam = new Map()
  columns.forEach((column) => {
    if (!column?.examKey || !column.moduleName || column.moduleName === OTHER_EXAMS_MODULE) return
    if (!byExam.has(column.examKey)) byExam.set(column.examKey, [])
    byExam.get(column.examKey).push(column)
  })
  const modules = []
  const moduleByName = new Map()
  byExam.forEach((list, examKey) => {
    const first = list[0]
    let module = moduleByName.get(first.moduleName)
    if (!module) {
      module = { id: first.moduleName, name: first.moduleName, units: [] }
      moduleByName.set(first.moduleName, module)
      modules.push(module)
    }
    const unitName = String(first.unitName || '').trim()
    const label = String(first.label || examKey)
    const name = unitName || (list.length > 1 ? label.replace(/\s*\([^()]*\)\s*$/, '') || examKey : label)
    module.units.push({ avaliacaoKey: examKey, name })
  })
  return modules
}

// Endereço dos resultados do aluno: pelo id estável (/resultados/aluno/alu_...), como a
// ficha. Sem id (cadastro de antes da atualização), o e-mail; o endereço interno do aluno
// sem e-mail nunca vai para a barra do navegador (ele sempre tem id).
export function studentResultsPath(student) {
  const key = studentRouteKey(student)
  return key ? `/resultados/aluno/${key}` : '/resultados'
}

export default function ResultadosPage() {
  const navigate = useNavigate()
  const { studentId = '', submissionId = '' } = useParams()
  const { courseId: activeCourseId, courseName, className: activeClassName } = useAdminWorkspace()
  const auth = useAuth()?.auth
  const branding = useBranding()?.branding
  // A Coordenação (só consulta) abre Resultados para ver: sem lançar, publicar, ocultar,
  // excluir nem mudar a regra das tentativas (o servidor recusaria com 403). A lista de
  // aplicações (Provas ou Monitor) e a estrutura do curso (editor) só para quem abre essas
  // telas: sem elas, os pedidos dariam 403 ao abrir (B4).
  const canWrite = canWriteAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_RESULTS)
  const canReadApplications = canAccessAdminPermission(auth, [ADMIN_PERMISSIONS.PAGE_EXAMS, ADMIN_PERMISSIONS.PAGE_MONITOR])
  const canReadStructure = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_EDITOR)
  // "Imprimir quadro" usa o relatório "Notas da turma" (B14): só com Relatórios.
  const canPrintGradebook = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.REPORTS_VIEW)
  // Boletim consolidado (provas + frequência) do aluno, pela caixa de impressão.
  // Passa pelo documento impresso da escola (printDocument): a janela abre no clique,
  // antes de esperar o servidor.
  async function openBoletim(email) {
    const win = openPrintWindow('Preparando o boletim…')
    try {
      const report = await api.get(`/api/admin/student/report?email=${encodeURIComponent(email)}&courseId=${encodeURIComponent(activeCourseId || '')}&studentClass=${encodeURIComponent(activeClassName || '')}`)
      if (!printBoletim(report, { escola: schoolFromBranding(branding), displayName: branding?.displayName || '' }, win)) toast.error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
    } catch (e) {
      try { win?.close() } catch { /* janela já fechada */ }
      toast.error(e.message)
    }
  }
  const contextQuery = new URLSearchParams({ courseId: activeCourseId, studentClass: activeClassName }).toString()
  const { data, loading, error, refetch } = useApi(`/api/admin/submissions?${contextQuery}`)
  const { data: students, loading: studentsLoading } = useApi(`/api/admin/students?${contextQuery}`)
  const { data: classes } = useApi(`/api/admin/classes?${contextQuery}`)
  const { data: applicationsData } = useApi(canReadApplications ? `/api/admin/exam-applications?${contextQuery}` : null)
  // Quadro de notas da turma (média, etapas, situação e menção que o servidor calculou) e o
  // critério do curso que vem com ele (C1 do P2): a cor da nota, a aprovação e a média do
  // aluno saem daqui; o navegador não recalcula a média (D3). Recarrega quando as entregas mudam.
  const gradebookApi = useApi(activeCourseId && activeClassName ? `/api/admin/gradebook?${contextQuery}` : null, [data])
  const gradebookData = gradebookApi.data
  const criterio = criterioOf(gradebookData)
  const withCriteria = Array.isArray(gradebookData?.etapas) && gradebookData.etapas.length > 0
  const gradeBandClass = (score) => BAND_CLASS[scoreBand(score, criterio)] || 'rb-gmuted'
  // Plano de avaliação da turma (etapa, peso e avaliações da turma; GET /grading/plan).
  // Recarrega quando as entregas mudam: a contagem de notas lançadas e publicadas de cada
  // avaliação (que decide se arquivar pede motivo) acompanha o que se lançou na aba Alunos.
  const planApi = useApi(activeCourseId && activeClassName ? `/api/admin/grading/plan?${contextQuery}` : null, [data])
  // Fila da correção (A9, GET /api/admin/corrections): quantas entregas da turma esperam o
  // professor, para o aviso com "Corrigir provas" (A18). Recarrega com as entregas.
  const correctionsApi = useApi(activeCourseId && activeClassName ? `/api/admin/corrections?${contextQuery}` : null, [data])
  const pendingCorrections = Number(correctionsApi.data?.total) || 0
  const [del, setDel] = useState(null)
  const [detail, setDetail] = useState(null)
  const [review, setReview] = useState(null)
  const [reviewLoading, setReviewLoading] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [manual, setManual] = useState(EMPTY_MANUAL)
  const [structure, setStructure] = useState([])
  const [courseStructure, setCourseStructure] = useState([])
  const [evaluation, setEvaluation] = useState(null)
  // Totais da prova na turma (quantidade configurada, questões excluídas): os
  // mesmos que o servidor usa ao gravar (ENG-01).
  const [manualContext, setManualContext] = useState(null)
  const [history, setHistory] = useState([])
  const [loadingManual, setLoadingManual] = useState(false)
  const [filterClass] = useState(activeClassName)
  const [filterExam, setFilterExam] = useState('')
  const [filterApplication, setFilterApplication] = useState('')
  // O botão do aviso abre a correção com os filtros de prova e de aplicação de Resultados,
  // quando há entrega esperando neles; senão, a fila da turma inteira (nunca uma vazia).
  const pendingInFilter = (Array.isArray(correctionsApi.data?.pendentes) ? correctionsApi.data.pendentes : [])
    .filter((entry) => (!filterExam || entry.examKey === filterExam) && (!filterApplication || entry.applicationId === filterApplication)).length
  const [resultActionId, setResultActionId] = useState(null)
  const [openModules, setOpenModules] = useState(() => new Set())
  const [openExams, setOpenExams] = useState(() => new Set())
  const [manualErrors, setManualErrors] = useState({})
  const [savingManual, setSavingManual] = useState(false)
  // Questões em branco no lançamento pelo cartão: quantas, enquanto o diálogo pergunta.
  const [blankConfirm, setBlankConfirm] = useState(null)
  const [view, setView] = useState('alunos')
  const [deletedOpen, setDeletedOpen] = useState(false)
  const [auditApplicationId, setAuditApplicationId] = useState(null)
  // Confirmação com motivo (publicar, ocultar e composição da nota): { title, description,
  // note, confirmLabel, danger, reason, onConfirm }.
  const [reasonAsk, setReasonAsk] = useState(null)
  // Importar notas por planilha (C21): aberto pelo botão da página ou pelo lançamento
  // manual (com a avaliação já escolhida).
  const [gradeImport, setGradeImport] = useState(null)
  const toast = useToast()

  const courseClasses = useMemo(() => (classes || []).filter((c) => c.courseId === activeCourseId && c.name === activeClassName), [classes, activeCourseId, activeClassName])
  const courseClassNames = useMemo(() => new Set(courseClasses.map((c) => c.name)), [courseClasses])
  const rows = (data || []).map((s, i) => ({
    id: s.id || i,
    ...s,
    studentName: s.studentName || s.student?.name || '',
    studentEmail: s.studentEmail || s.student?.email || s.email || '',
    studentClass: s.studentClass || s.student?.studentClass || '',
  })).filter((s) => !activeCourseId || s.courseId === activeCourseId || courseClassNames.has(s.studentClass))
  const examOptions = useMemo(() => [...new Set(rows.map((r) => r.examKey).filter(Boolean))], [data, activeCourseId, courseClassNames])
  // Avaliação manual da turma (man_*, B6): o filtro e o detalhe mostram o título que vem na
  // lista (examTitle), nunca o id técnico; as provas continuam pela chave.
  const examLabels = useMemo(() => {
    const map = new Map()
    rows.forEach((r) => { if (r.examTitle && String(r.examKey || '').startsWith('man_') && !map.has(r.examKey)) map.set(r.examKey, r.examTitle) })
    return map
  }, [data, activeCourseId, courseClassNames])
  const applicationById = useMemo(() => new Map((applicationsData?.applications || []).map((application) => [application.id, application])), [applicationsData])
  const applicationOptions = useMemo(() => (applicationsData?.applications || []).filter((application) =>
    (!activeCourseId || application.courseId === activeCourseId)
    && (!filterClass || application.studentClass === filterClass)
    && (!filterExam || application.examKey === filterExam)), [applicationsData, activeCourseId, filterClass, filterExam])
  const filteredRows = useMemo(() => rows.filter((r) =>
    (!filterClass || r.studentClass === filterClass)
    && (!filterExam || r.examKey === filterExam)
    && (!filterApplication || r.applicationId === filterApplication)), [data, activeCourseId, courseClassNames, filterClass, filterExam, filterApplication])
  const examMeta = useMemo(() => {
    const map = new Map()
    ;(courseStructure || []).forEach((module, moduleIndex) => {
      const moduleName = module.name || module.title || `Módulo ${moduleIndex + 1}`
      // O mesmo id de módulo do servidor (structureModuleId em gradebook.js): a média do
      // módulo vem do resumo do quadro por ele.
      const moduleId = String(module.id || module.key || module.name || module.title || `module_${moduleIndex}`)
      ;(module.units || module.items || []).forEach((unit) => {
        if (!unit.avaliacaoKey) return
        map.set(unit.avaliacaoKey, {
          moduleId,
          moduleName,
          moduleIndex,
          examName: unit.name || unit.title || unit.avaliacaoKey,
        })
      })
    })
    return map
  }, [courseStructure])
  // Linha do quadro de cada aluno (pelo e-mail), para a média que o servidor calculou, e o
  // resumo da turma (gradebook.resumo, B9): com filtro de prova ou de aplicação, a nota do
  // aluno e a média da turma naquela prova ou aplicação também vêm prontas do servidor. O
  // navegador não faz conta de média (D3 e C1 do P2); sem o quadro ainda, a média fica "-".
  const gradebookRowByEmail = useMemo(() => new Map((gradebookData?.rows || []).map((row) => [String(row.email || '').trim().toLowerCase(), row])), [gradebookData])
  const useServerAverage = !!gradebookData && !filterExam && !filterApplication
  const gradeSummary = gradebookData?.resumo || null
  // A nota do aluno no recorte do filtro (ou a média dele no quadro, sem filtro).
  const filteredScoreOf = (email, which = 'porProva') => {
    const aluno = gradeSummary?.alunos?.[email]
    if (!aluno) return null
    const entry = filterApplication ? aluno.porAplicacao?.[filterApplication] : aluno[which]?.[filterExam]
    return entry && isValidScore(entry.score) ? Number(entry.score) : null
  }
  const studentRows = useMemo(() => {
    const grouped = new Map()
    filteredRows.forEach((submission) => {
      const email = String(submission.studentEmail || submission.student?.email || '').trim().toLowerCase()
      const key = email || `sem-email-${submission.studentName || submission.id}`
      if (!grouped.has(key)) {
        grouped.set(key, {
          id: key,
          studentEmail: email,
          studentName: submission.studentName || submission.student?.name || displayEmail(email) || 'Aluno',
          studentClass: submission.studentClass || submission.student?.studentClass || '-',
          submissions: [],
        })
      }
      grouped.get(key).submissions.push(submission)
    })
    return [...grouped.values()].map((student) => {
      const modules = new Set(student.submissions.map((item) => examMeta.get(item.examKey)?.moduleId || 'outros'))
      const server = useServerAverage ? gradebookRowByEmail.get(student.studentEmail) : null
      return {
        ...student,
        gradebookRow: server || null,
        average: server
          ? (isValidScore(server.averageScore) ? Number(server.averageScore) : null)
          : (useServerAverage || !gradebookData ? null : filteredScoreOf(student.studentEmail)),
        submissionCount: student.submissions.length,
        moduleCount: modules.size,
        publishedCount: student.submissions.filter((item) => item.gradePublished === true).length,
      }
    }).sort((a, b) => a.studentName.localeCompare(b.studentName, 'pt-BR'))
  }, [filteredRows, examMeta, useServerAverage, gradebookRowByEmail, gradebookData, filterExam, filterApplication]) // eslint-disable-line react-hooks/exhaustive-deps
  // Cadastro de cada e-mail (o id estável vem da lista de alunos da turma).
  const studentByEmail = useMemo(() => {
    const map = new Map()
    ;(students || []).forEach((student) => {
      const email = String(student?.email || '').trim().toLowerCase()
      if (email) map.set(email, student)
    })
    return map
  }, [students])
  const resultsPathFor = (row) => {
    const email = String(row?.studentEmail || '').trim().toLowerCase()
    const student = email ? studentByEmail.get(email) : null
    if (student?.id) return studentResultsPath(student)
    if (email) return studentResultsPath({ email })
    return row?.id ? `/resultados/aluno/${encodeURIComponent(row.id)}` : '/resultados'
  }
  // O parâmetro da rota: id do aluno (alu_...) ou, em endereço antigo, o e-mail.
  const routeStudentId = useMemo(() => {
    try { return decodeURIComponent(studentId).trim().toLowerCase() } catch { return String(studentId).trim().toLowerCase() }
  }, [studentId])
  const routeIsStudentId = isStudentIdParam(studentId)
  const routeEmail = useMemo(() => {
    if (!routeStudentId) return ''
    if (!routeIsStudentId) return routeStudentId
    const student = (students || []).find((item) => String(item?.id || '').toLowerCase() === routeStudentId)
    return String(student?.email || '').trim().toLowerCase()
  }, [routeStudentId, routeIsStudentId, students])
  const selectedStudent = useMemo(() => {
    if (!routeStudentId) return null
    return studentRows.find((student) => (routeEmail && String(student.studentEmail || '').toLowerCase() === routeEmail)
      || (!routeIsStudentId && String(student.id || '').toLowerCase() === routeStudentId)) || null
  }, [studentRows, routeStudentId, routeEmail, routeIsStudentId])
  const selectedStudentPath = selectedStudent ? resultsPathFor(selectedStudent) : '/resultados'
  const routeSubmission = useMemo(() => {
    if (!submissionId || !selectedStudent) return null
    return selectedStudent.submissions.find((submission) => String(submission.id) === String(submissionId)) || null
  }, [selectedStudent, submissionId])
  const selectedStudentModules = useMemo(() => {
    if (!selectedStudent) return []
    const grouped = new Map()
    selectedStudent.submissions.forEach((submission) => {
      const meta = examMeta.get(submission.examKey) || { moduleId: 'outros', moduleName: 'Outras avaliações', moduleIndex: 999, examName: (String(submission.examKey || '').startsWith('man_') && submission.examTitle && `${submission.examTitle}${submission.assessmentArchived === true ? ' (arquivada, fora da média)' : ''}`) || submission.examKey }
      if (!grouped.has(meta.moduleId)) grouped.set(meta.moduleId, { ...meta, submissions: [] })
      grouped.get(meta.moduleId).submissions.push({ ...submission, examName: meta.examName })
    })
    return [...grouped.values()].map((module) => {
      const counters = {}
      const submissions = [...module.submissions]
        .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0))
        .map((submission) => {
          const scopeKey = submission.applicationId || submission.examKey
          counters[scopeKey] = (counters[scopeKey] || 0) + 1
          return { ...submission, displayAttempt: submission.attemptNumber || counters[scopeKey] }
        })
        .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))
      const exams = new Map()
      submissions.forEach((submission) => {
        const scopeKey = submission.applicationId || `legacy:${submission.examKey}`
        if (!exams.has(scopeKey)) exams.set(scopeKey, {
          scopeKey,
          examKey: submission.examKey,
          examName: submission.examName,
          applicationId: submission.applicationId || null,
          application: applicationById.get(submission.applicationId) || null,
          attempts: [],
        })
        exams.get(scopeKey).attempts.push(submission)
      })
      const examGroups = [...exams.values()].map((exam) => {
        const policy = exam.attempts.find((a) => a.aggregationPolicy)?.aggregationPolicy || 'highest'
        return { ...exam, policy, score: groupScore(exam.attempts) }
      })
      // Linhagem: agrupa as aplicações da MESMA prova (mesmo examKey) sob um tronco.
      const provasMap = new Map()
      examGroups.forEach((ex) => {
        const key = ex.examKey || ex.scopeKey
        if (!provasMap.has(key)) provasMap.set(key, { examKey: ex.examKey, examName: ex.examName, applications: [] })
        provasMap.get(key).applications.push(ex)
      })
      const appTime = (ex) => Number(new Date(ex.application?.createdAt || ex.attempts[0]?.timestamp || 0))
      const provas = [...provasMap.values()].map((p) => ({
        ...p,
        applications: p.applications.slice().sort((a, b) => appTime(b) - appTime(a)),
      }))
      // Média do módulo: a do servidor (resumo do quadro). Com filtro, o módulo só tem a
      // prova filtrada, e a média é a nota do aluno nela.
      const aluno = gradeSummary?.alunos?.[selectedStudent.studentEmail]
      const serverEntry = !aluno ? null : (filterExam || filterApplication)
        ? (filterApplication ? aluno.porAplicacao?.[filterApplication] : aluno.porProva?.[filterExam])
        : aluno.porModulo?.[module.moduleId]
      return { ...module, submissions, examGroups, provas, average: serverEntry && isValidScore(serverEntry.score) ? Number(serverEntry.score) : null }
    }).sort((a, b) => a.moduleIndex - b.moduleIndex || a.moduleName.localeCompare(b.moduleName, 'pt-BR'))
  }, [selectedStudent, examMeta, applicationById, gradeSummary, filterExam, filterApplication])
  const analytics = useMemo(() => {
    const scores = consolidatedScores(filteredRows)
    // Média geral e aprovação da turma: as do servidor (gradebook.resumo, B9). Sem filtro,
    // a média das médias dos alunos (a mesma do quadro) e, com os critérios do curso, a
    // aprovação pela situação (aprovados entre os que já têm a situação fechada); sem
    // critérios, alunos com média >= a média mínima. Com filtro de prova ou aplicação, as
    // mesmas contas só naquela prova ou aplicação. Sem nota válida, "-".
    const stats = !gradeSummary ? null
      : filterApplication ? gradeSummary.porAplicacao?.[filterApplication] || null
        : filterExam ? gradeSummary.porProva?.[filterExam] || null
          : gradeSummary
    const aprovPorSituacao = !!stats && stats === gradeSummary && gradeSummary.aprovacaoPor === 'situacao'
    // Uma barra por faixa de gradeBand, pela nota como aparece (4,96 é 5,0): a barra e a
    // cor da nota na lista contam a mesma faixa (contagem, não média).
    const counts = countByBand(scores.map(gradeOf), criterio)
    const buckets = gradeBandRanges(criterio).map((range) => ({ ...range, n: counts[range.band], color: DISTRIBUTION_COLOR[range.band] }))
    const avg = stats && isValidScore(stats.mediaScore) ? Number(stats.mediaScore) / 10 : null
    const aprov = stats && stats.aprovacao !== undefined ? stats.aprovacao : null
    return { avg, aprov, aprovPorSituacao, count: filteredRows.length, buckets, maxBucket: Math.max(1, ...buckets.map((b) => b.n)) }
  }, [filteredRows, criterio, gradeSummary, filterExam, filterApplication])
  const avgCount = useCountUp(analytics.avg)
  const aprovCount = useCountUp(analytics.aprov ?? 0)
  const countCount = useCountUp(analytics.count)
  const selectedClass = courseClasses.find((c) => c.name === manual.className && (!manual.courseId || c.courseId === manual.courseId))
  const classStudents = (students || []).filter((student) => {
    if (!studentInClass(student, manual.className)) return false
    if (!activeCourseId || manual.className) return true
    const raw = student.classes && student.classes.length ? student.classes : (student.studentClass ? [student.studentClass] : [])
    return raw.map((cls) => typeof cls === 'string' ? cls : cls?.name).some((name) => courseClassNames.has(name))
  })
  const examsFromStructure = structure.flatMap((mod) => (mod.units || mod.items || [])
    .filter((unit) => unit.avaliacaoKey)
    .map((unit) => ({ key: unit.avaliacaoKey, label: `${mod.name || mod.title || mod.id} - ${unit.name || unit.title || unit.avaliacaoKey}` })))
  // Avaliações da turma (trabalho, seminário...; man_*, B6) ativas, do plano: entram no
  // lançamento rápido com o tipo na frente, e recebem só a nota (sem acertos nem cartão).
  const manualItems = (planApi.data?.manuais || []).filter((item) => item && item.id && item.arquivado !== true)
    .map((item) => ({ key: item.id, label: `${item.tipoRotulo || 'Avaliação da turma'} - ${item.titulo}`, manual: true }))
  const manualKeys = new Set(manualItems.map((item) => item.key))
  const fallbackExams = [...new Set(rows.map((r) => r.examKey).filter(Boolean))]
    .filter((key) => !manualKeys.has(key) && !String(key).startsWith('man_'))
    .map((key) => ({ key, label: key }))
  const exams = [...(examsFromStructure.length > 0 ? examsFromStructure : fallbackExams), ...manualItems]
  // As mesmas avaliações para a importação de notas, pela estrutura do curso da turma (o
  // lançamento manual carrega a dele só quando abre).
  const importExams = [
    ...(() => {
      const fromCourse = (courseStructure || []).flatMap((mod) => (mod.units || mod.items || [])
        .filter((unit) => unit.avaliacaoKey)
        .map((unit) => ({ key: unit.avaliacaoKey, label: `${mod.name || mod.title || mod.id} - ${unit.name || unit.title || unit.avaliacaoKey}` })))
      return fromCourse.length > 0 ? fromCourse : fallbackExams
    })(),
    ...manualItems,
  ]
  const isManualItem = String(manual.examKey || '').startsWith('man_')
  const normalizedEval = useMemo(() => evaluation ? normalizeEvaluation(evaluation) : null, [evaluation])
  const manualQuestionCount = manualContext?.questionCount || normalizedEval?.questions?.length || null
  const manualDefaultTotal = manualContext?.defaultTotal || manualQuestionCount
  const manualLimits = { maxQuestions: manualQuestionCount, defaultTotal: manualDefaultTotal }
  const manualQuick = manual.mode === 'quick' ? validateQuickGrade(manual, manualLimits) : null
  const manualPreview = manualQuick && !Object.keys(manualQuick.errors).length ? previewQuickGrade(manualQuick.payload, manualDefaultTotal) : null
  const snapshots = useMemo(() => snapshotOptions(history), [history])
  const selectedSnapshot = snapshots.find((item) => item.id === manual.snapshotId)?.snapshot || null
  const cardRows = selectedSnapshot
    ? selectedSnapshot.questions.map((q, index) => ({ key: `pos-${index + 1}`, title: `Questão ${index + 1}`, question: q, letters: (q.alternatives || []).map((alt) => alt.displayLetter || alt.letter).filter(Boolean) }))
    : (normalizedEval?.questions || []).map((q) => ({ key: `orig-${q.originalNumber}`, title: `Questão ${q.originalNumber}`, question: q, letters: (q.alternatives || []).map((alt) => alt.letter).filter(Boolean) }))

  useEffect(() => {
    if (!activeCourseId) {
      setCourseStructure([])
      return
    }
    let active = true
    // Sem o editor de cursos, o módulo e o nome das provas vêm do quadro de notas (a rota
    // da estrutura daria 403).
    const request = canReadStructure
      ? api.get(`/api/admin/courses/${encodeURIComponent(activeCourseId)}/structure?studentClass=${encodeURIComponent(activeClassName)}`).then((response) => response.structure || [])
      : (activeClassName ? api.get(`/api/admin/gradebook?${contextQuery}`).then(structureFromGradebook) : Promise.resolve([]))
    request
      .then((structureList) => active && setCourseStructure(structureList))
      .catch(() => active && setCourseStructure([]))
    return () => { active = false }
  }, [activeCourseId, activeClassName, canReadStructure]) // eslint-disable-line react-hooks/exhaustive-deps

  // Endereço antigo, com o e-mail do aluno: troca pelo id (o e-mail sai da barra e do
  // histórico do navegador), mantendo a prova aberta.
  useEffect(() => {
    if (!studentId || routeIsStudentId || !selectedStudent) return
    const path = resultsPathFor(selectedStudent)
    if (!/^\/resultados\/aluno\/alu_/i.test(path)) return
    navigate(submissionId ? `${path}/prova/${encodeURIComponent(submissionId)}` : path, { replace: true })
  }, [studentId, routeIsStudentId, selectedStudent, submissionId, studentByEmail]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const main = document.querySelector('main')
    if (main) main.scrollTo({ top: 0, behavior: 'auto' })
  }, [studentId, submissionId])

  useEffect(() => {
    if (!submissionId) {
      setDetail(null)
      setReview(null)
      setReviewLoading(false)
      return
    }
    if (routeSubmission) loadSubmissionReview(routeSubmission)
  }, [submissionId, routeSubmission])

  useEffect(() => {
    if (!manual.courseId) {
      setStructure([])
      return
    }
    api.get(`/api/admin/courses/${encodeURIComponent(manual.courseId)}/structure?studentClass=${encodeURIComponent(activeClassName)}`)
      .then((r) => setStructure(r.structure || []))
      .catch(() => setStructure([]))
  }, [manual.courseId])

  useEffect(() => {
    // Avaliação da turma (man_*) não tem questões, versões nem total: só a nota.
    if (!manual.examKey || String(manual.examKey).startsWith('man_')) {
      setEvaluation(null)
      setHistory([])
      setManualContext(null)
      return
    }
    let active = true
    setLoadingManual(true)
    setManualContext(null)
    const examQuery = `studentClass=${encodeURIComponent(manual.className)}&courseId=${encodeURIComponent(manual.courseId)}&examKey=${encodeURIComponent(manual.examKey)}`
    Promise.all([
      api.get(`/api/admin/evaluation/${encodeURIComponent(manual.examKey)}`).catch(() => null),
      manual.className
        ? api.get(`/api/admin/exam-history?${examQuery}`).catch(() => ({ history: [] }))
        : Promise.resolve({ history: [] }),
      manual.className
        ? api.get(`/api/admin/submissions/manual-context?${examQuery}`).catch(() => null)
        : Promise.resolve(null),
    ]).then(([ev, hist, totals]) => {
      if (!active) return
      setEvaluation(ev?.evaluation || ev)
      setHistory(hist?.history || [])
      setManualContext(totals && totals.defaultTotal ? totals : null)
      setManual((m) => ({ ...m, answers: {}, snapshotId: '' }))
    }).finally(() => active && setLoadingManual(false))
    return () => { active = false }
  }, [manual.examKey, manual.className, manual.courseId])

  function openManual() {
    setManual({ ...EMPTY_MANUAL, courseId: activeCourseId, className: activeClassName })
    setManualErrors({})
    setManualOpen(true)
  }

  function updateClass(className) {
    const cls = courseClasses.find((c) => c.name === className)
    setManual({ ...manual, className, courseId: cls?.courseId || '', studentEmail: '', examKey: '', answers: {}, snapshotId: '' })
  }

  function updateAnswer(rowKey, letter) {
    setManual((m) => ({ ...m, answers: { ...m.answers, [rowKey]: letter } }))
  }

  // Excluir: nota publicada pede o motivo (o diálogo confere antes; o servidor também).
  // Toda recusa volta para o diálogo, que continua aberto: a de falta de motivo passa a
  // exigi-lo; as outras aparecem no aviso do diálogo (antes só num toast, com o diálogo
  // aberto por trás sem dizer nada).
  async function remove(reason) {
    await api.post('/api/admin/submissions/delete', {
      id: del.id,
      studentEmail: del.studentEmail || del.email || del.student?.email,
      examKey: del.examKey,
      ...(reason ? { reason } : {}),
    })
    toast.success('Entrega excluída. Ela pode ser restaurada em "Notas excluídas".')
    setDel(null)
    if (submissionId) navigate(selectedStudentPath)
    else await refetch()
  }

  async function sendResultControl(submission, action, policy, reason) {
    setResultActionId(`${submission.id}:${action}`)
    try {
      await api.post('/api/admin/submissions/result-control', { submissionId: submission.id, action, policy, ...(reason ? { reason } : {}) })
      toast.success(action === 'archive' ? 'Tentativa desconsiderada' : action === 'restore' ? 'Tentativa reconsiderada' : action === 'select' ? 'Tentativa escolhida para a nota' : 'Regra de cálculo atualizada')
      await refetch()
    } finally {
      setResultActionId(null)
    }
  }

  function askResultControlReason(submission, action, policy) {
    const text = RESULT_ACTION_TEXT[action] || RESULT_ACTION_TEXT.policy
    const policyLabel = action === 'policy' ? RESULT_POLICIES.find((option) => option.value === policy)?.label : ''
    setReasonAsk({
      title: text.title,
      description: policyLabel ? `Nova regra: ${policyLabel}.` : `Tentativa ${submission.displayAttempt || submission.attemptNumber || ''} · nota ${fmtGrade(submission.score)}.`,
      note: PUBLISHED_NOTE,
      confirmLabel: text.confirm,
      reason: 'required',
      onConfirm: async (reason) => {
        await sendResultControl(submission, action, policy, reason)
        setReasonAsk(null)
      },
    })
  }

  // group: as tentativas do mesmo aluno na prova (a regra vale para o grupo inteiro).
  // Com nota publicada no grupo, o motivo é pedido antes de mandar.
  async function controlAttempt(submission, action, policy, group = [submission]) {
    if (group.some((item) => item?.gradePublished === true)) {
      askResultControlReason(submission, action, policy)
      return
    }
    try {
      await sendResultControl(submission, action, policy)
    } catch (error) {
      if (isReasonRequiredError(error)) askResultControlReason(submission, action, policy)
      else toast.error(error.message || 'Não foi possível atualizar a tentativa')
    }
  }

  // blanksConfirmed: o professor já confirmou, no diálogo, que as questões em branco
  // contam como erradas (P3-S8: antes era o confirm do navegador).
  async function createManual(blanksConfirmed = false) {
    const errors = {}
    if (!manual.studentEmail) errors.studentEmail = 'Selecione o aluno.'
    if (!manual.examKey) errors.examKey = 'Selecione a prova.'
    // Contexto do workspace: o servidor grava a nota na turma/curso certos
    // mesmo quando o aluno tem mais de uma matrícula.
    const context = { studentEmail: manual.studentEmail, examKey: manual.examKey, courseId: activeCourseId, studentClass: activeClassName }
    let body
    if (isManualItem) {
      const quick = validateQuickGrade({ grade: manual.grade, correctCount: '', totalCount: '' })
      if (!String(manual.grade || '').trim()) errors.grade = 'Informe a nota de 0 a 10 (ex.: 8,5).'
      else if (quick.errors.grade) errors.grade = quick.errors.grade
      if (Object.keys(errors).length) { setManualErrors(errors); return }
      body = { ...context, grade: quick.payload.grade }
    } else if (manual.mode === 'card') {
      if (Object.keys(errors).length) { setManualErrors(errors); return }
      const answers = {}
      const questionNumbers = []
      let blanks = 0
      if (selectedSnapshot) {
        selectedSnapshot.questions.forEach((question, index) => {
          questionNumbers.push(Number(question.originalNumber))
          const picked = manual.answers[`pos-${index + 1}`]
          if (!picked) { blanks++; return }
          const alt = (question.alternatives || []).find((item) => String(item.displayLetter || item.letter).toUpperCase() === String(picked).toUpperCase())
          if (alt?.letter) answers[question.originalNumber] = alt.letter
        })
      } else {
        ;(normalizedEval?.questions || []).forEach((question) => {
          questionNumbers.push(Number(question.originalNumber))
          const picked = manual.answers[`orig-${question.originalNumber}`]
          if (!picked) { blanks++; return }
          answers[question.originalNumber] = picked
        })
      }
      if (Object.keys(answers).length === 0) return toast.error('Marque ao menos uma resposta')
      if (blanks > 0 && !blanksConfirmed) { setBlankConfirm(blanks); return }
      body = { ...context, type: 'impressa', mode: 'card', answers, questionNumbers }
    } else {
      const quick = validateQuickGrade(manual, manualLimits)
      Object.assign(errors, quick.errors)
      if (Object.keys(errors).length) { setManualErrors(errors); return }
      body = { ...context, type: manual.type || 'impressa', ...quick.payload }
    }
    setManualErrors({})
    setSavingManual(true)
    try {
      const result = await api.post('/api/admin/submissions/create', body)
      toast.success(result?.message || 'Nota lançada')
      setManualOpen(false)
      refetch()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setSavingManual(false)
    }
  }

  // Publicar pede só a confirmação; ocultar nota que o aluno já viu pede o motivo.
  function publishGrades(items, published) {
    const ids = items.map((item) => item.id).filter((id) => id !== undefined && id !== null)
    if (ids.length === 0) return toast.error('Nenhuma nota selecionada')
    const hidesPublished = !published && items.some((item) => item.gradePublished === true)
    setReasonAsk({
      title: `${published ? 'Publicar' : 'Ocultar'} ${ids.length} nota(s) para os alunos?`,
      note: hidesPublished ? 'Os alunos deixam de ver estas notas. A mudança fica na auditoria e no histórico de cada nota, com o motivo.' : 'Os alunos passam a ver estas notas no portal.',
      confirmLabel: published ? 'Publicar' : 'Ocultar',
      reason: published ? 'none' : hidesPublished ? 'required' : 'optional',
      onConfirm: async (reason) => {
        const result = await api.post('/api/admin/submissions/publish', { ids, published, ...(reason ? { reason } : {}) })
        setReasonAsk(null)
        toast.success(published ? 'Notas publicadas' : 'Notas ocultadas')
        if (result?.skippedInvalid) toast.error(`${result.skippedInvalid} nota(s) inválida(s) não foram publicadas. Exclua e lance de novo.`)
        // O servidor deixa de fora a entrega que ainda aguarda a correção do professor (D7).
        const skippedPending = Number(result?.skippedPendingCorrection || 0)
        if (published && skippedPending) toast.error(skippedPending === 1 ? '1 entrega aguarda correção e não foi publicada. Conclua a correção e publique de novo.' : `${skippedPending} entregas aguardam correção e não foram publicadas. Conclua a correção e publique de novo.`)
        if (submissionId) navigate(selectedStudentPath)
        else {
          setDetail(null)
          setReview(null)
          await refetch()
        }
      },
    })
  }

  // Download autenticado (window.open não enviava a sessão e abria "Acesso não autorizado.").
  async function exportCsv(row) {
    const studentClass = row.studentClass || row.student?.studentClass
    if (!studentClass || !row.examKey) return toast.error('Registro sem turma/prova para exportar')
    // O servidor exige o curso (turmas homônimas em cursos diferentes).
    const query = new URLSearchParams({ courseId: activeCourseId || row.courseId || row.student?.courseId || '' })
    if (row.applicationId) query.set('applicationId', row.applicationId)
    try {
      await downloadFile(`/api/admin/export-grades/${encodeURIComponent(studentClass)}/${encodeURIComponent(row.examKey)}?${query}`, `notas_${studentClass}_${row.examKey}.csv`)
    } catch (e) { toast.error(e.message || 'Não foi possível exportar as notas') }
  }

  // Planilha da turma: uma linha por aluno, uma coluna por prova e a média.
  async function exportGradebook() {
    try {
      await downloadFile(`/api/admin/gradebook?${contextQuery}&format=csv`, `planilha_notas_${activeClassName}.csv`)
    } catch (e) { toast.error(e.message || 'Não foi possível exportar a planilha') }
  }

  async function loadSubmissionReview(submission) {
    setDetail(submission)
    setReview(null)
    if (!submission?.id) return
    setReviewLoading(true)
    try {
      setReview(await api.get(`/api/admin/submissions/${encodeURIComponent(submission.id)}/review`))
    } catch (error) {
      toast.error(error.message || 'Não foi possível montar a prova corrigida')
    } finally {
      setReviewLoading(false)
    }
  }

  function openSubmissionReview(submission) {
    if (!selectedStudent || !submission?.id) return
    navigate(`${selectedStudentPath}/prova/${encodeURIComponent(submission.id)}`)
  }

  function openStudentResults(student) {
    if (!student?.studentEmail && !student?.id) return
    navigate(resultsPathFor(student))
  }

  function toggleModule(id) {
    setOpenModules((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleExam(key) {
    setOpenExams((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // Renderiza uma prova/aplicação como linha compacta que expande.
  // leading = { type: 'exam' } (prova avulsa) ou { type: 'app', n } (ramo de aplicação).
  function renderExamRow(exam, leading) {
    const examOpen = openExams.has(exam.scopeKey)
    const attempts = exam.attempts
    const policy = exam.policy || 'highest'
    const busy = !!resultActionId
    const isApp = leading?.type === 'app'
    const unitLabel = isApp ? 'aplicação' : 'prova'
    const appDate = exam.application?.createdAt
      ? new Date(exam.application.createdAt).toLocaleDateString('pt-BR')
      : (attempts[0]?.timestamp ? new Date(attempts[0].timestamp).toLocaleDateString('pt-BR') : 'Data indisponível')
    const rowName = isApp ? appDate : (exam.examName || exam.examKey)
    const rowMeta = `${exam.applicationId ? `${exam.applicationId.slice(0, 12)} · ` : 'Registro legado · '}${attempts.length} ${attempts.length === 1 ? 'tentativa' : 'tentativas'}`
    return (
      <div className={`rb-prova ${examOpen ? 'open' : ''}`}>
        <button type="button" className="rb-row" onClick={() => toggleExam(exam.scopeKey)} aria-expanded={examOpen}>
          {isApp
            ? <span className="rb-apnum">Aplic. {leading.n}</span>
            : <span className="rb-pic"><RotateCcw size={16} /></span>}
          <span className="rb-pt">
            <span className="n">{rowName}</span>
            <span className="m">{rowMeta}</span>
          </span>
          <span className="rb-mini">
            {attempts.map((a) => {
              const st = attemptState(a)
              const pending = attemptPendingLabel(a)
              return <span key={a.id} className={`rb-mc ${st}`} title={pending || undefined}><span className="d" /><span className="g">{pending ? (a.integrityDecision ? 'anul.' : 'corr.') : fmtNota(a.score)}</span></span>
            })}
          </span>
          <span className="rb-rule">Regra: <b>{POLICY_SHORT[policy] || 'Maior nota'}</b></span>
          <span className={`rb-fg ${gradeBandClass(exam.score)}`}>{exam.score == null ? '-' : fmtNota(exam.score)}</span>
          <span className="rb-chev"><ChevronDown size={17} /></span>
        </button>
        {examOpen && (
        <div className="rb-detail">
          <div className="rb-dtop">
            <span className="rb-dlabel">Composição da nota</span>
            {exam.applicationId && (
              <button type="button" className="rb-btn" title="O que aconteceu nesta aplicação" onClick={() => setAuditApplicationId(exam.applicationId)}><History size={13} /><span>Registro da aplicação</span></button>
            )}
            {canWrite && (
            <span className="rb-polsel">
              <span className="rb-pollab">Regra</span>
              <select className="rb-sel" value={policy} disabled={busy} onClick={(e) => e.stopPropagation()} onChange={(event) => controlAttempt(attempts[0], 'policy', event.target.value, attempts)} aria-label={`Regra de cálculo de ${exam.examName || exam.examKey}`}>
                {RESULT_POLICIES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </span>
            )}
          </div>
          <div className="rb-pbody">
            <div className="rb-atts">
              {attempts.map((submission) => {
                const st = attemptState(submission)
                const archived = st === 'off'
                return (
                  <div key={submission.id} className={`rb-att ${st}`}>
                    <span className="rb-abar" aria-hidden />
                    <div className="rb-al">
                      <div className="top">
                        <span className="rb-tn">Tentativa {submission.displayAttempt}</span>
                        <span className={`rb-tag ${st}`}>{STATE_LABEL[st]}</span>
                        {submission.scoreInvalid && <span className="rb-tag off" title="Registro antigo com nota vazia ou fora de 0 a 10. Não entra na média nem é publicado. Exclua e lance de novo.">Nota inválida</span>}
                      </div>
                      <div className="meta">{submission.timestamp ? new Date(submission.timestamp).toLocaleString('pt-BR') : 'Data não registrada'} · {submission.type || 'online'} · Versão {submission.assignedVersion || '-'} · {submission.awaitingCorrection ? 'Aguardando correção' : submission.gradePublished === true ? 'Publicada' : 'Em revisão'}{deliveryLabel(submission) ? ` · ${deliveryLabel(submission)}` : ''}</div>
                    </div>
                    {attemptPendingLabel(submission)
                      ? <span className="rb-as rb-gmuted text-xs font-semibold">{attemptPendingLabel(submission)}</span>
                      : <span className={`rb-as ${gradeBandClass(submission.score)}`}>{fmtNota(submission.score)}</span>}
                    <div className="rb-acts">
                      {canWrite && !archived && (
                        <button type="button" className="rb-btn pri" disabled={busy} title="Fixar esta tentativa como a nota" onClick={() => controlAttempt(submission, 'select', undefined, attempts)}><Target size={13} /><span>Usar esta nota</span></button>
                      )}
                      {submission.awaitingCorrection && (
                        <button type="button" className="rb-btn pri" title="Corrigir as questões que esperam o professor" onClick={() => navigate(correctionPath(submission))}><PenLine size={13} /><span>{canWrite ? 'Corrigir' : 'Ver correção'}</span></button>
                      )}
                      <button type="button" className="rb-btn" title="Ver a prova corrigida" onClick={() => openSubmissionReview(submission)}><Eye size={13} /><span>Ver prova</span></button>
                      {canWrite && (archived
                        ? <button type="button" className="rb-btn ok" disabled={busy} title="Voltar a tentativa ao cálculo" onClick={() => controlAttempt(submission, 'restore', undefined, attempts)}><RotateCcw size={13} /><span>Reconsiderar</span></button>
                        : <button type="button" className="rb-btn warn" disabled={busy} title="Tirar a tentativa do cálculo (não apaga)" onClick={() => controlAttempt(submission, 'archive', undefined, attempts)}><EyeOff size={13} /><span>Desconsiderar</span></button>)}
                    </div>
                  </div>
                )
              })}
            </div>
            <span className="rb-arrow"><ArrowRight size={20} /></span>
            <div className="rb-result">
              <span className={`rn ${gradeBandClass(exam.score)}`}>{exam.score == null ? '-' : fmtNota(exam.score)}</span>
              {exam.score == null && attempts.some((a) => a.awaitingCorrection) && <span className="rl font-semibold text-warning">Aguardando correção</span>}
              <span className="rl">Nota da {unitLabel}<br />{POLICY_SHORT[policy] || 'Maior nota'}</span>
            </div>
          </div>
          <div className="rb-formula">
            <span className="ic"><Info size={13} /></span>
            <p><b>Como esta nota foi calculada:</b> {formulaText(policy, attempts, exam.score)}</p>
          </div>
        </div>
        )}
      </div>
    )
  }

  const studentColumns = [
    { key: 'studentName', label: 'Aluno', render: (student) => (
      <button type="button" onClick={(event) => { event.stopPropagation(); openStudentResults(student) }} className="group flex items-center gap-3 text-left">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary ring-1 ring-transparent transition-transform group-hover:scale-105 group-hover:ring-primary">
          {(student.studentName || '?').split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-text group-hover:text-primary">{student.studentName || displayEmail(student.studentEmail)}</span>
          {/* Aluno sem e-mail: o endereço interno aparece como 'sem e-mail' (C1). */}
          <span className="block truncate text-xs text-subtle">{displayEmail(student.studentEmail)}</span>
        </span>
      </button>
    ) },
    { key: 'studentClass', label: 'Turma', render: (student) => student.studentClass || '-' },
    { key: 'submissionCount', label: 'Provas realizadas', render: (student) => <span className="font-semibold tabular-nums text-text">{student.submissionCount}</span> },
    { key: 'moduleCount', label: 'Módulos avaliados', render: (student) => <span className="inline-flex items-center gap-1.5 text-muted"><Layers3 size={14} />{student.moduleCount}</span> },
    { key: 'average', label: 'Média', render: (student) => {
      const score = Number(student.average)
      const tone = gradeTone(gradeOf(student.average), criterio)
      const color = TONE_COLOR[tone]
      return (
        <div className="flex flex-col gap-1.5">
          <Badge tone={tone} className="w-fit tabular-nums">{fmtGrade(student.average, '-')}</Badge>
          {student.average != null && Number.isFinite(score) && (
            <div className="h-1 w-16 overflow-hidden rounded-full bg-surface-2">
              <div className="meter-fill h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, score))}%`, background: color }} />
            </div>
          )}
        </div>
      )
    } },
    { key: 'publishedCount', label: 'Notas publicadas', render: (student) => <span className="text-muted">{student.publishedCount}/{student.submissionCount}</span> },
    { key: 'open', label: '', sortable: false, render: () => <ChevronRight size={17} className="text-subtle" /> },
  ]

  return (
    <PageContainer size="largo" className="space-y-6">
      {!studentId && !submissionId && <>
      <PageHeader title="Resultados" subtitle={`${courseName || activeCourseId} · ${activeClassName} · ${studentRows.length} alunos · ${filteredRows.length} entregas`}>
        {canWrite && <Button variant="secondary" icon={Eye} onClick={() => publishGrades(filteredRows.filter((row) => row.gradePublished !== true), true)}>Publicar notas</Button>}
        {canWrite && <Button variant="secondary" icon={EyeOff} onClick={() => publishGrades(filteredRows.filter((row) => row.gradePublished === true), false)}>Ocultar notas</Button>}
        <Button variant="secondary" icon={Download} onClick={exportGradebook}>Exportar planilha (CSV)</Button>
        {canWrite && <Button variant="secondary" icon={Trash2} onClick={() => setDeletedOpen(true)}>Notas excluídas</Button>}
        {canWrite && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => setGradeImport({ examKey: '' })}>Importar notas</Button>}
        {canWrite && <Button icon={FilePlus2} onClick={openManual}>Lançar nota</Button>}
      </PageHeader>

      {pendingCorrections > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3">
          <p className="text-sm text-text">
            {canWrite ? (
              <><b>{pendingCorrections === 1 ? '1 entrega aguarda' : `${pendingCorrections} entregas aguardam`} a sua correção.</b>{' '}
              A nota delas só sai quando você concluir a correção.</>
            ) : (
              // Coordenação (só consulta): ela não corrige; quem conclui é o professor da turma.
              <><b>{pendingCorrections === 1 ? '1 entrega aguarda' : `${pendingCorrections} entregas aguardam`} a correção do professor.</b>{' '}
              A nota delas só sai quando ele concluir a correção.</>
            )}
          </p>
          <Button size="sm" icon={PenLine} onClick={() => navigate(correctionPath(pendingInFilter > 0 ? { examKey: filterExam, applicationId: filterApplication } : {}))}>
            {canWrite ? `Corrigir provas (${pendingCorrections})` : `Ver correções (${pendingCorrections})`}
          </Button>
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        <div className="flex h-[38px] items-center rounded-md border border-border bg-surface-2 px-3 text-sm font-semibold text-text">Turma {activeClassName}</div>
        <select aria-label="Filtrar por prova" value={filterExam} onChange={(e) => { setFilterExam(e.target.value); setFilterApplication('') }} className="text-sm bg-surface border border-border rounded-md px-3 h-[38px] text-text">
          <option value="">Todas as provas</option>
          {examOptions.map((k) => <option key={k} value={k}>{examLabels.get(k) || k}</option>)}
        </select>
        <select aria-label="Filtrar por aplicação" value={filterApplication} onChange={(e) => setFilterApplication(e.target.value)} className="text-sm bg-surface border border-border rounded-md px-3 h-[38px] text-text">
          <option value="">Todas as aplicações</option>
          {applicationOptions.map((application) => (
            <option key={application.id} value={application.id}>
              {application.examKey} · {application.studentClass} · {new Date(application.createdAt).toLocaleString('pt-BR')}
            </option>
          ))}
        </select>
        <Button variant="secondary" icon={History} disabled={!filterApplication} onClick={() => setAuditApplicationId(filterApplication)}
          title={filterApplication ? 'O que aconteceu nesta aplicação: anulações, trocas de questão, encerramento e alterações de nota' : 'Escolha uma aplicação no filtro'}>Registro da aplicação</Button>
      </div>

      <div className="stagger-grid grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="premium-card rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"><TrendingUp size={18} /></span>
            <span className="text-xs font-medium text-muted">Média geral</span>
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-text">{analytics.avg != null ? fmtGradeValue(avgCount, '-') : '-'}</p>
          <p className="mt-1 text-2xs text-subtle">de 10,0</p>
        </div>
        <div className="premium-card rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-success-soft text-success"><Target size={18} /></span>
            <span className="text-xs font-medium text-muted">Aprovação</span>
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-success">{analytics.aprov == null ? '—' : `${Math.round(aprovCount)}%`}</p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div className="meter-fill h-full rounded-full" style={{ width: `${analytics.aprov ?? 0}%`, background: 'var(--success)' }} />
          </div>
          {analytics.aprovPorSituacao
            ? <p className="mt-1 text-2xs text-subtle">{analytics.aprov == null ? 'Ninguém com a situação fechada ainda' : 'Pela situação no curso'}</p>
            : analytics.aprov != null && <p className="mt-1 text-2xs text-subtle">{filterExam || filterApplication ? 'Alunos com nota' : 'Alunos com média'} a partir de {fmtGradeValue(criterio.mediaMinima)}</p>}
        </div>
        <div className="premium-card rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-info-soft text-info"><FileStack size={18} /></span>
            <span className="text-xs font-medium text-muted">Submissões</span>
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-text">{Math.round(countCount)}</p>
          <p className="mt-1 text-2xs text-subtle">entregas no filtro</p>
        </div>
        <div className="premium-card rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"><BarChart3 size={18} /></span>
            <span className="text-xs font-medium text-muted">Distribuição de notas</span>
          </div>
          <div className="mt-3 flex h-20 items-stretch gap-2">
            {analytics.buckets.map((bucket, i) => (
              <div key={bucket.band} className="flex min-w-0 flex-1 flex-col items-center" title={`${bucket.n} nota(s) de ${bucket.label}`}>
                <span className="text-xs font-semibold tabular-nums text-muted">{bucket.n}</span>
                <div className="flex w-full flex-1 items-end">
                  <div className="bar-grow w-full rounded transition-[filter] hover:brightness-125" style={{ height: `${(bucket.n / analytics.maxBucket) * 100}%`, background: bucket.color, minHeight: '3px', animationDelay: `${i * 0.09}s` }} />
                </div>
                <span className="mt-1 whitespace-nowrap text-xs text-subtle">{bucket.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 [&>*]:shrink-0" role="tablist" aria-label="Visualização dos resultados">
        <Button size="sm" variant={view === 'alunos' ? 'primary' : 'secondary'} icon={Users} role="tab" aria-selected={view === 'alunos'} onClick={() => setView('alunos')}>Alunos</Button>
        <Button size="sm" variant={view === 'quadro' ? 'primary' : 'secondary'} icon={Table2} role="tab" aria-selected={view === 'quadro'} onClick={() => setView('quadro')}>Quadro de notas</Button>
        <Button size="sm" variant={view === 'plano' ? 'primary' : 'secondary'} icon={ClipboardList} role="tab" aria-selected={view === 'plano'} onClick={() => setView('plano')}>Plano de avaliação</Button>
      </div>

      {view === 'quadro' && (
        <GradebookPanel courseId={activeCourseId} studentClass={activeClassName} gradebook={gradebookApi} onExport={exportGradebook} canPrint={canPrintGradebook} onOpenStudent={(email) => openStudentResults({ studentEmail: email })} />
      )}

      {view === 'plano' && (
        <GradingPlanPanel plan={planApi} courseId={activeCourseId} studentClass={activeClassName}
          onChanged={() => Promise.all([gradebookApi.refetch(), refetch()])} />
      )}

      {view === 'alunos' && <div className="app-enter">
        <PageState loading={loading} error={error} onRetry={refetch}>
          <DataTable
            columns={studentColumns}
            rows={studentRows}
            searchKeys={['studentName', 'studentEmail', 'studentClass']}
            onRowClick={openStudentResults}
            emptyTitle="Nenhum aluno com resultados"
            emptyDesc="Os alunos aparecerão aqui depois da primeira entrega."
          />
        </PageState>
      </div>}
      </>}

      {selectedStudent && !submissionId && (
        <ResultPageFrame
          title={selectedStudent.studentName || 'Resultados do aluno'}
          subtitle={`${selectedStudent.studentClass} · ${displayEmail(selectedStudent.studentEmail)}`}
          backLabel="Voltar aos resultados"
          onBack={() => navigate('/resultados')}
          action={<Button variant="secondary" icon={Download} onClick={() => openBoletim(selectedStudent.studentEmail)}>Boletim (PDF)</Button>}
        >
          <div className="space-y-5">
            <dl className="stagger-grid grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-2xs font-medium uppercase tracking-wider text-subtle">{withCriteria && selectedStudent.gradebookRow ? 'Média final' : 'Média geral'}</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-text">{fmtGrade(selectedStudent.average, '-')}</dd>
              </div>
              <div className="rounded-xl bg-surface-2 p-3">
                <dt className="text-2xs font-medium uppercase tracking-wider text-subtle">Tentativas</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-text">{selectedStudent.submissionCount}</dd>
              </div>
              <div className="rounded-xl bg-danger-soft p-3">
                <dt className="text-2xs font-medium uppercase tracking-wider text-primary">Módulos</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-primary">{selectedStudent.moduleCount}</dd>
              </div>
              <div className="rounded-xl bg-success-soft p-3">
                <dt className="text-2xs font-medium uppercase tracking-wider text-success">Publicadas</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-success">{selectedStudent.publishedCount}</dd>
              </div>
            </dl>

            {withCriteria && selectedStudent.gradebookRow && (
              <section aria-label="Resultado pelos critérios do curso" className="rounded-xl border border-border bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-text">Situação</span>
                  <Badge tone={situacaoTone(selectedStudent.gradebookRow.situacao)}>{selectedStudent.gradebookRow.situacaoRotulo || '-'}</Badge>
                  {fmtMencao(selectedStudent.gradebookRow.mencao) && <Badge tone="neutral">Menção {fmtMencao(selectedStudent.gradebookRow.mencao)}</Badge>}
                  <span className="text-xs text-subtle">Média mínima para aprovação: {fmtGradeValue(criterio.mediaMinima)}</span>
                </div>
                <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {(selectedStudent.gradebookRow.etapas || []).map((etapa) => (
                    <li key={etapa.ordem} className="rounded-lg bg-surface-2 px-2.5 py-2">
                      <span className="block truncate text-2xs text-subtle">{etapa.nome}</span>
                      <span className="block text-sm font-semibold tabular-nums text-text">{etapa.semNota ? 'sem nota' : fmtGradeValue(etapa.final, '-')}{etapa.recuperacaoAplicada ? ' (rec.)' : ''}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-subtle">{selectedStudentModules.length} {selectedStudentModules.length === 1 ? 'módulo' : 'módulos'} · clique no módulo para expandir</p>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" icon={ChevronsUpDown} onClick={() => setOpenModules(new Set(selectedStudentModules.map((m) => m.moduleId)))}>Expandir tudo</Button>
                  <Button size="sm" variant="secondary" icon={ChevronsDownUp} onClick={() => setOpenModules(new Set())}>Recolher tudo</Button>
                </div>
              </div>
              {selectedStudentModules.map((module, moduleIdx) => {
                const accent = MODULE_ACCENTS[moduleIdx % MODULE_ACCENTS.length]
                const isOpen = openModules.has(module.moduleId)
                const moduleScores = module.examGroups.map((exam) => Number(exam.score)).filter(Number.isFinite)
                const best = moduleScores.length ? Math.max(...moduleScores) : null
                const worst = moduleScores.length ? Math.min(...moduleScores) : null
                const publishedCount = module.submissions.filter((s) => s.gradePublished === true).length
                const avgTone = gradeTone(gradeOf(module.average), criterio)
                const meterColor = TONE_COLOR[avgTone]
                const nameParts = String(module.moduleName).split('—')
                const code = nameParts.length > 1 ? nameParts[0].trim() : ''
                const title = nameParts.length > 1 ? nameParts.slice(1).join('—').trim() : module.moduleName
                return (
                <section key={module.moduleId} className="relative overflow-hidden rounded-2xl border" style={{ borderColor: `color-mix(in srgb, ${accent} 26%, var(--border))`, background: `color-mix(in srgb, ${accent} 6%, var(--surface))` }}>
                  <span className="absolute inset-y-0 left-0 w-[5px]" style={{ background: accent }} aria-hidden />
                  <button type="button" onClick={() => toggleModule(module.moduleId)} className="flex w-full items-center gap-3 py-4 pl-6 pr-4 text-left transition hover:brightness-110" style={{ background: `color-mix(in srgb, ${accent} 11%, var(--surface-2))` }}>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${accent} 18%, transparent)`, color: accent }}><BookOpen size={19} /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {code && <span className="rounded-md border px-2 py-0.5 font-mono text-2xs font-semibold" style={{ color: accent, borderColor: `color-mix(in srgb, ${accent} 34%, transparent)`, background: `color-mix(in srgb, ${accent} 14%, transparent)` }}>{code}</span>}
                        <h3 className="truncate text-sm font-semibold text-text">{title}</h3>
                      </div>
                      <p className="mt-1 text-2xs text-subtle">{module.submissions.length} {module.submissions.length === 1 ? 'prova' : 'provas'} · {publishedCount} publicadas</p>
                    </div>
                    <Badge tone={avgTone} className="shrink-0">Média {fmtGrade(module.average, '-')}</Badge>
                    <ChevronDown size={18} className="shrink-0 text-muted transition-transform" style={{ transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }} aria-hidden />
                  </button>

                  <div className="flex flex-col gap-3 border-t px-6 py-3 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: 'var(--border)' }}>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center justify-between text-2xs text-subtle">
                        <span>Aproveitamento do módulo</span>
                        <span className="tabular-nums">{fmtGrade(module.average, '-')} / 10</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                        <div className="meter-fill h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, Number(module.average) || 0))}%`, background: meterColor }} />
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted sm:justify-end">
                      <span>melhor <b className="font-semibold tabular-nums text-text">{fmtGrade(best, '-')}</b></span><span className="text-subtle">·</span>
                      <span>pior <b className="font-semibold tabular-nums text-text">{fmtGrade(worst, '-')}</b></span>
                    </div>
                  </div>

                  {isOpen && (
                  <div className="rb space-y-2.5 p-4 pl-6">
                    <p className="rb-hint"><Info size={12} /> Cada prova em uma linha. Clique para ver a composição{canWrite ? ' e ajustar' : ''}.</p>
                    {module.provas.map((prova) => {
                      if (prova.applications.length <= 1) {
                        const only = prova.applications[0]
                        return <div key={prova.examKey || only.scopeKey}>{renderExamRow(only, { type: 'exam' })}</div>
                      }
                      return (
                        <div key={prova.examKey} className="rb-lin">
                          <div className="rb-trunk">
                            <span className="rb-trunk-ic"><BookOpen size={19} /></span>
                            <span className="rb-trunk-t">
                              <span className="n">{prova.examName || prova.examKey}</span>
                              <span className="s">1 prova · {prova.applications.length} aplicações</span>
                            </span>
                          </div>
                          <div className="rb-apps">
                            {prova.applications.map((exam, i) => (
                              <div key={exam.scopeKey} className="rb-ramo">
                                {renderExamRow(exam, { type: 'app', n: i + 1 })}
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  )}
                </section>
                )
              })}
            </div>
          </div>
        </ResultPageFrame>
      )}

      {detail && submissionId && (
        <ResultPageFrame
          title="Prova corrigida"
          subtitle={`${detail.studentName || displayEmail(detail.studentEmail)} · ${detail.examKey}`}
          backLabel={selectedStudent ? `Voltar para ${selectedStudent.studentName}` : 'Voltar aos resultados'}
          onBack={() => navigate(selectedStudentPath)}
        >
        <div className="space-y-4">
          <dl className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-muted">Nota</dt><dd className="mt-1 text-2xl font-semibold text-text">{attemptPendingLabel(detail) ? <span className="text-base text-warning">{attemptPendingLabel(detail)}</span> : fmtGrade(detail.score)}</dd></div>
            <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-muted">Acertos</dt><dd className="mt-1 text-2xl font-semibold text-text">{detail.correctCount ?? '-'}/{detail.totalCount ?? '-'}</dd></div>
            <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-muted">Versão</dt><dd className="mt-1 text-2xl font-semibold text-text">{detail.assignedVersion || '-'}</dd></div>
          </dl>
          {detail.awaitingCorrection && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-text" role="status">
              <PenLine size={16} className="mt-0.5 shrink-0 text-warning" />
              {/* A Coordenação só consulta: o texto fala da correção do professor, como o aviso do topo. */}
              {canWrite
                ? 'Esta entrega tem questões que esperam a sua correção. A nota só sai quando você concluir a correção.'
                : 'Esta entrega tem questões que esperam a correção do professor. A nota só sai quando ele concluir a correção.'}
            </p>
          )}
          {!detail.awaitingCorrection && !detail.integrityDecision && !isValidScore(detail.score) && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning" role="alert">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              Este registro antigo tem nota vazia ou fora da escala de 0 a 10 ({String(detail.score ?? 'vazia')}). Ele não entra na média e não pode ser publicado. Exclua e lance a nota de novo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {detail.awaitingCorrection && <Button icon={PenLine} onClick={() => navigate(correctionPath(detail))}>{canWrite ? 'Corrigir esta prova' : 'Ver a correção'}</Button>}
            {canWrite && <Button variant="secondary" icon={detail.gradePublished === true ? EyeOff : Eye} onClick={() => publishGrades([detail], detail.gradePublished !== true)}>{detail.gradePublished === true ? 'Ocultar do aluno' : 'Publicar para o aluno'}</Button>}
            <Button variant="secondary" icon={Download} onClick={() => exportCsv(detail)}>Exportar CSV da turma</Button>
            {canWrite && <Button variant="destructive" icon={Trash2} onClick={() => setDel(detail)}>Excluir registro</Button>}
          </div>
          {reviewLoading && (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 border-y border-border text-muted">
              <Loader2 size={24} className="animate-spin text-primary" />
              <p className="text-sm">Montando a prova corrigida...</p>
            </div>
          )}
          {!reviewLoading && Array.isArray(review?.questions) && review.questions.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-subtle">
                <Badge tone="neutral">Versão {review.assignedVersion || detail.assignedVersion || '-'}</Badge>
                {review.examCode && <span>Código da prova: {review.examCode}</span>}
              </div>
              {reviewLettersNote(review.alternativeLabels) && <p className="text-xs text-subtle">{reviewLettersNote(review.alternativeLabels)}</p>}
              {review.questions.map((question) => (
                <ReviewQuestionCard key={`${question.questionNumber}-${question.position}`} question={question} />
              ))}
            </div>
          )}
          {!reviewLoading && (!review?.questions || review.questions.length === 0) && Array.isArray(detail.gradedAnswers) && detail.gradedAnswers.length > 0 && (
            <div className="overflow-x-auto border-y border-border">
              {detail.alternativeLabels === 'position' && <p className="px-3 py-2 text-xs text-subtle">Letras do gabarito original. Na tela do aluno as alternativas seguiam a ordem da versão dele.</p>}
              <table className="w-full text-sm">
                <thead><tr className="bg-surface-2 text-muted"><th className="text-left px-3 py-2">Questão</th><th className="text-left px-3 py-2">Aluno</th><th className="text-left px-3 py-2">Correta</th><th className="text-left px-3 py-2">Status</th></tr></thead>
                <tbody>{detail.gradedAnswers.map((a, i) => {
                  const status = answerStatus(a)
                  const correct = Array.isArray(a.correctAnswers) && a.correctAnswers.length ? a.correctAnswers.join(', ') : a.correctAnswer
                  return <tr key={i} className="border-t border-border"><td className="px-3 py-2">{a.questionNumber}</td><td className="max-w-[16rem] break-words px-3 py-2">{studentAnswerText(a, null, { blank: '-' })}</td><td className="px-3 py-2">{correct || '-'}</td><td className="px-3 py-2"><Badge tone={status.tone}>{status.text}</Badge></td></tr>
                })}</tbody>
              </table>
            </div>
          )}
          {!reviewLoading && (!review?.questions || review.questions.length === 0) && (!detail.gradedAnswers || detail.gradedAnswers.length === 0) && (
            <div className="border-y border-border py-6 text-center text-sm text-muted">
              {detail.entryMode === 'quick' || ((detail.type === 'impressa' || detail.type === 'manual') && !detail.applicationId)
                ? 'Nota lançada manualmente, sem cartão-resposta.'
                : 'Não foi possível reconstruir as questões desta entrega antiga.'}
            </div>
          )}
          {!reviewLoading && Array.isArray(review?.history) && (
            <section className="space-y-2" aria-label="Histórico da nota">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-text"><History size={15} /> Histórico da nota</h2>
              {review.history.length === 0 ? (
                <p className="text-sm text-muted">Nenhuma alteração registrada para esta entrega.</p>
              ) : (
                <ol className="divide-y divide-border border-y border-border">
                  {review.history.map((entry) => (
                    <li key={entry.id} className="py-2.5 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-text">{entry.field}</span>
                        <span className="text-xs text-subtle">{entry.at ? new Date(entry.at).toLocaleString('pt-BR') : ''}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        {entry.oldValue && <><span className="text-subtle line-through">{entry.oldValue}</span>{' → '}</>}
                        <span className="text-text">{entry.newValue}</span>
                      </p>
                      {entry.reason && <p className="mt-0.5 text-xs text-text"><span className="text-subtle">Motivo: </span>{entry.reason}</p>}
                      <p className="mt-0.5 text-xs text-subtle">por {entry.actor}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>
        </ResultPageFrame>
      )}

      {studentId && !selectedStudent && (
        <PageState
          loading={loading || (routeIsStudentId && studentsLoading)}
          error={loading || (routeIsStudentId && studentsLoading) ? null : new Error('O aluno informado não possui resultados neste curso.')}
          onRetry={refetch}
        />
      )}

      {submissionId && routeSubmission && !detail && <PageState loading />}
      {submissionId && selectedStudent && !loading && !routeSubmission && (
        <PageState error={new Error('A prova informada não pertence a este aluno.')} />
      )}

      {/* Lançamento manual de notas */}
      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Lançamento manual" description="Use a nota rápida ou corrija uma prova impressa pelo cartão-resposta."
        footer={<><Button variant="ghost" onClick={() => setManualOpen(false)}>Cancelar</Button><Button loading={loadingManual || savingManual} onClick={() => createManual()}>Salvar nota</Button></>}>
        <div className="space-y-4">
          {!isManualItem && (
          <div className="grid grid-cols-2 gap-2">
            <Button variant={manual.mode === 'quick' ? 'primary' : 'secondary'} onClick={() => setManual({ ...manual, mode: 'quick' })}>Rápido</Button>
            <Button variant={manual.mode === 'card' ? 'primary' : 'secondary'} onClick={() => setManual({ ...manual, mode: 'card' })}>Cartão-resposta</Button>
          </div>
          )}
          <div><p className="mb-1 text-sm font-medium text-text">Turma</p><div className="h-[38px] rounded-md border border-border bg-surface-2 px-3 py-2 text-sm font-semibold text-text">{activeClassName}</div></div>
          <Select label="Aluno" value={manual.studentEmail} error={manualErrors.studentEmail} onChange={(e) => setManual({ ...manual, studentEmail: e.target.value })}>
            <option value="">Selecione...</option>
            {classStudents.map((s) => <option key={s.email} value={s.email}>{s.name} - {displayEmail(s.email)}</option>)}
          </Select>
          <Select label={manualItems.length ? 'Prova ou avaliação' : 'Prova'} value={manual.examKey} error={manualErrors.examKey}
            onChange={(e) => {
              const key = e.target.value
              // Avaliação da turma só pelo lançamento rápido, sem acertos nem total.
              setManual({ ...manual, examKey: key, answers: {}, snapshotId: '', ...(String(key).startsWith('man_') ? { mode: 'quick', correctCount: '', totalCount: '' } : {}) })
              setManualErrors((err) => ({ ...err, examKey: undefined, grade: undefined }))
            }}>
            <option value="">Selecione...</option>
            {exams.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
          </Select>

          {isManualItem ? (
            <>
              <Input label="Nota (0 a 10)" inputMode="decimal" placeholder="ex.: 8,5" value={manual.grade} error={manualErrors.grade}
                onChange={(e) => { setManual({ ...manual, grade: e.target.value }); setManualErrors((err) => ({ ...err, grade: undefined })) }} />
              <p className="text-xs text-subtle">Avaliação da turma: lance só a nota. Ela entra na etapa e no peso definidos no Plano de avaliação e aparece para o aluno depois de publicada.</p>
            </>
          ) : manual.mode === 'quick' ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Input label="Nota (0 a 10)" inputMode="decimal" placeholder="ex.: 8,5" value={manual.grade} error={manualErrors.grade}
                  onChange={(e) => { setManual({ ...manual, grade: e.target.value }); setManualErrors((err) => ({ ...err, grade: undefined })) }} />
                <Input label="Acertos" inputMode="numeric" value={manual.correctCount} error={manualErrors.correctCount}
                  onChange={(e) => { setManual({ ...manual, correctCount: e.target.value }); setManualErrors((err) => ({ ...err, correctCount: undefined })) }} />
                <Input label="Total de questões" inputMode="numeric" placeholder={manualDefaultTotal ? String(manualDefaultTotal) : ''} value={manual.totalCount} error={manualErrors.totalCount}
                  onChange={(e) => { setManual({ ...manual, totalCount: e.target.value }); setManualErrors((err) => ({ ...err, totalCount: undefined })) }} />
              </div>
              {manualQuestionCount && manualDefaultTotal && manualDefaultTotal < manualQuestionCount && (
                <p className="text-xs text-subtle">Nesta turma a prova usa {manualDefaultTotal} de {manualQuestionCount} questões (configuração da prova). Sem total digitado, a nota é calculada sobre {manualDefaultTotal}.</p>
              )}
              <p className="text-xs text-subtle" aria-live="polite">
                {manualPreview != null
                  ? `Nota que será gravada: ${fmtGradeValue(manualPreview)}${manual.grade.trim() ? '' : ' (calculada pelos acertos)'}.`
                  : 'Informe a nota de 0 a 10 ou só os acertos (a nota é calculada pelos acertos).'}
              </p>
              <Select label="Tipo" value={manual.type} onChange={(e) => setManual({ ...manual, type: e.target.value })}>
                <option value="manual">Manual</option>
                <option value="impressa">Impressa</option>
                <option value="online">Online</option>
              </Select>
            </>
          ) : (
            <div className="space-y-3">
              <Select label="Versão aplicada" value={manual.snapshotId} onChange={(e) => setManual({ ...manual, snapshotId: e.target.value, answers: {} })}>
                <option value="">Banco original sem embaralhamento</option>
                {snapshots.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </Select>
              <p className="text-xs text-subtle">{selectedSnapshot ? `Corrigindo pela ordem impressa do código ${selectedSnapshot.examCode || '-'}.` : 'Sem versão, as respostas seguem o banco original da avaliação.'}</p>
              <div className="max-h-[340px] divide-y divide-border overflow-auto border-y border-border">
                {cardRows.map((row) => (
                  <div key={row.key} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-sm font-medium text-text">{row.title}</span>
                    <div className="flex flex-wrap gap-1">
                      {row.letters.map((letter) => (
                        <button key={letter} type="button" onClick={() => updateAnswer(row.key, letter)}
                          className={`w-8 h-8 rounded-full border text-xs font-bold ${manual.answers[row.key] === letter ? 'bg-primary text-primary-fg border-primary' : 'border-border text-muted hover:bg-surface-2'}`}>
                          {letter}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
                {cardRows.length === 0 && <p className="text-sm text-muted text-center py-6">Selecione uma prova para desenhar o cartão-resposta.</p>}
              </div>
            </div>
          )}
          {manual.mode === 'quick' && (
            <p className="text-xs text-subtle">
              Notas da turma inteira numa planilha?{' '}
              <button type="button" className="text-primary underline underline-offset-2"
                onClick={() => { setManualOpen(false); setGradeImport({ examKey: manual.examKey || '' }) }}>Importar notas</button>
            </p>
          )}
          <p className="text-xs text-subtle">{courseClasses.length} turmas no curso ativo. {selectedClass ? `Curso: ${selectedClass.courseId}.` : ''}</p>
        </div>
      </Modal>
      <GradeImportWizard open={!!gradeImport} onClose={() => setGradeImport(null)} onImported={() => refetch()}
        courseId={activeCourseId} studentClass={activeClassName} courseName={courseName || ''} exams={importExams} examKey={gradeImport?.examKey || ''} />

      <GradeReasonDialog open={!!del} onClose={() => setDel(null)} onConfirm={remove} danger confirmLabel="Excluir registro"
        title="Excluir esta entrega?" description={`${del?.studentName || displayEmail(del?.studentEmail || del?.student?.email)} - ${del?.examKey} · nota ${fmtGrade(del?.score)}.`}
        note={'A entrega sai de Resultados e vai para "Notas excluídas", de onde pode ser restaurada.'}
        reason={del?.gradePublished === true ? 'required' : 'optional'} />
      <ConfirmDialog open={blankConfirm !== null} onClose={() => setBlankConfirm(null)}
        onConfirm={async () => { setBlankConfirm(null); await createManual(true) }}
        title={`Lançar com ${blankConfirm} ${blankConfirm === 1 ? 'questão em branco' : 'questões em branco'}?`}
        message={blankConfirm === 1 ? 'A questão sem resposta marcada conta como errada.' : 'As questões sem resposta marcada contam como erradas.'}
        confirmLabel="Lançar assim" cancelLabel="Voltar ao cartão" />
      <GradeReasonDialog open={!!reasonAsk} onClose={() => setReasonAsk(null)} onConfirm={(reason) => reasonAsk.onConfirm(reason)}
        title={reasonAsk?.title} description={reasonAsk?.description} note={reasonAsk?.note} confirmLabel={reasonAsk?.confirmLabel}
        danger={!!reasonAsk?.danger} reason={reasonAsk?.reason || 'optional'} />
      <DeletedGradesModal open={deletedOpen} onClose={() => setDeletedOpen(false)} courseId={activeCourseId} studentClass={activeClassName} onRestored={refetch} />
      <ApplicationAuditModal open={!!auditApplicationId} onClose={() => setAuditApplicationId(null)} applicationId={auditApplicationId} />
    </PageContainer>
  )
}
