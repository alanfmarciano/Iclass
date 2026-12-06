import { useMemo, useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Pencil, BookOpen, CheckCircle2, LogIn, FileText, Download, Printer, MessageCircle } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { PageState } from '../../components/ui/PageState'
import { Tabs } from '../../components/ui/Tabs'
import { ProgressRing } from '../../components/ui/ProgressRing'
import { MiniLineChart } from '../../components/ui/MiniLineChart'
import { MonthCalendar } from '../../components/ui/MonthCalendar'
import { Timeline } from '../../components/ui/Timeline'
import { useApi } from '../../hooks/useApi'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { printBoletim } from './boletimPrint'
import { openPrintWindow as openDocumentWindow, schoolFromBranding } from '../../lib/printDocument'
import { useBranding } from '../../context/BrandingProvider'
import { useAuth } from '../../context/AuthProvider'
import { StudentAuditPanel } from './StudentAuditPanel'
import { StudentCertificates } from './StudentCertificates'
import { Modal } from '../../components/ui/Modal'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { AcademicGradeBadge, academicGradeText } from './AcademicGradeBadge'
import { boletimChoiceOptions, boletimContext, fmtGradeValue, gradeOf } from '../../lib/grades'
import { acceptanceText, birthDateText } from '../../lib/legalAcceptance'
import { ANONYMIZED_STATUS, isAnonymizedStatus } from './studentDeletion'
import { downloadDataExport, openPrintWindow, printDataExport } from '../../lib/dataExportPrint'
import { ADMIN_PERMISSIONS, canAccessAdminPermission, canReadStudentGrades, canWriteAdminPermission, isFullAdmin } from '../../lib/adminPermissions'
import { GuardianContactsHistory, GuardianNoticeDialog } from './GuardianNoticePanel'
import { displayEmail, isStudentIdParam, studentRouteKey } from '../../lib/studentProfile'
import { compareOrdinal, compareText } from '../../lib/textSearch'
import { PageContainer } from '../../components/layout/PageContainer'

const STATUS_TONE = { Ativo: 'success', Inativo: 'neutral', Bloqueado: 'danger', 'Concluído': 'success', Transferido: 'warning', Evadido: 'warning', [ANONYMIZED_STATUS]: 'neutral' }
const dn = (s) => (s?.nomeSocial && s.nomeSocial.trim()) || s?.name || ''
const initials = (n) => (n || '?').split(' ').map((x) => x[0]).slice(0, 2).join('')
// Avaliação manual da turma (id 'man_<ms>_<hex>', B6): sem módulo no id (o '<ms>' não é
// módulo) e o rótulo é o título que o servidor manda (examTitle), nunca o id técnico.
const isManualKey = (examKey) => String(examKey || '').startsWith('man_')
const moduleOf = (examKey) => (isManualKey(examKey) ? '—' : String(examKey || '').split('_')[1] || '—')
const examLabelOf = (s) => (isManualKey(s?.examKey) ? (s.examTitle || 'Avaliação da turma') : s?.examKey)
const chartLabelOf = (s) => (isManualKey(s?.examKey)
  ? String(s.examTitle || 'Avaliação').slice(0, 12)
  : moduleOf(s.examKey) + (s.examKey?.split('_')[2] ? ' ' + s.examKey.split('_')[2] : ''))
const semesterOf = (t) => { const d = new Date(t || 0); return `${d.getFullYear()}.${d.getMonth() < 6 ? 1 : 2}` }
// Filtro da evolução das notas (B8 / P2-S8, FUN-05): pelo período letivo da turma da
// entrega, que o servidor manda (periodoLetivo, só quando a data da entrega cai dentro
// dele); a entrega sem período fica no semestre do calendário, como antes ("2026.2").
// key separa os dois tipos, label é o texto do seletor e sort põe na ordem das datas.
export function notePeriodOf(s) {
  const term = s?.periodoLetivo
  if (term && term.id) return { key: `per:${term.id}`, label: term.nome || 'Período letivo', sort: String(term.inicio || ''), term: true }
  const d = new Date(s?.timestamp || 0)
  const semester = semesterOf(s?.timestamp)
  return { key: `sem:${semester}`, label: semester, sort: `${d.getFullYear()}-${d.getMonth() < 6 ? '01' : '07'}-01`, term: false }
}
const fmtDate = (t) => t ? new Date(t).toLocaleDateString('pt-BR') : '—'
const fmtDateTime = (t) => t ? new Date(t).toLocaleString('pt-BR') : '—'

function Card({ title, action, children, className = '' }) {
  return (
    <div className={`bg-surface border border-border rounded-xl p-4 sm:p-5 ${className}`}>
      {title && <div className="flex flex-wrap items-center justify-between gap-2 mb-3"><p className="text-sm font-medium text-text">{title}</p>{action}</div>}
      {children}
    </div>
  )
}

function Kpi({ label, value, sub, children }) {
  return (
    <div className="bg-surface-2 rounded-lg p-3.5">
      <p className="text-xs text-muted mb-1.5">{label}</p>
      {children || <p className="text-2xl font-semibold text-text">{value}</p>}
      {sub && <p className="text-xs text-muted mt-1.5">{sub}</p>}
    </div>
  )
}

function CompareBar({ label, me, them, max = 100, suffix = '', format = (value) => value }) {
  const pm = Math.min(100, (Number(me) / max) * 100)
  const pt = Math.min(100, (Number(them) / max) * 100)
  return (
    <div>
      <div className="flex justify-between text-xs mb-1"><span className="text-text">{label}</span><span className="text-muted">aluno {format(me)}{suffix} · turma {format(them)}{suffix}</span></div>
      <div className="space-y-1">
        <div className="h-2 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-primary" style={{ width: pm + '%' }} /></div>
        <div className="h-2 rounded bg-surface-2 overflow-hidden"><div className="h-full" style={{ width: pt + '%', background: 'var(--text-muted)' }} /></div>
      </div>
    </div>
  )
}

export default function AlunoDetailPage() {
  // /alunos/:id (C1 / P4-S3): o id estável do aluno; o formato antigo, com o e-mail no
  // endereço (favorito, Dashboard), ainda abre e troca o endereço pelo do id.
  const { id: param = '' } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const { auth } = useAuth()
  const workspace = useAdminWorkspace()
  const branding = useBranding()?.branding
  const [boletimChoices, setBoletimChoices] = useState(null)
  // Avisar o responsável (B19 / P5-S8, FUN-11): o diálogo e a versão do histórico (relido
  // depois de registrar um contato).
  const [guardianOpen, setGuardianOpen] = useState(false)
  const [guardianVersion, setGuardianVersion] = useState(0)
  const [historyClass, setHistoryClass] = useState('')
  const [courseNames, setCourseNames] = useState({})
  // Turmas com contatos registrados (GET /guardian-contacts?email): a de onde o aluno saiu
  // continua no seletor do histórico (D4: a prova de que a escola avisou não some).
  const [contactClasses, setContactClasses] = useState([])
  // Boletim do curso/turma ativos (UXI-X1, FUN-X1). Aluno em vários cursos e fora
  // do curso ativo: o professor escolhe a matrícula.
  async function openBoletim(context) {
    const ctx = context || boletimContext(student, { courseId: workspace.courseId, className: workspace.className })
    if (ctx.choose) {
      // Nome do curso no seletor (o id técnico não diz nada ao professor); matrícula
      // em curso fora do escopo do professor aparece desativada (o boletim dela daria 403).
      const summaries = await api.get('/api/admin/course-summaries').catch(() => [])
      const list = Array.isArray(summaries) ? summaries : summaries?.courses || []
      setBoletimChoices(boletimChoiceOptions(ctx.choose, list, { restricted: !isFullAdmin(auth), workspace }))
      return
    }
    setBoletimChoices(null)
    // Janela aberta no clique, antes de esperar o servidor (depois do await o navegador
    // costuma bloquear o pop-up).
    const win = openDocumentWindow('Preparando o boletim…')
    try {
      const query = new URLSearchParams({ email, courseId: ctx.courseId || '', studentClass: ctx.studentClass || '' })
      const report = await api.get(`/api/admin/student/report?${query}`)
      if (!printBoletim(report, { escola: schoolFromBranding(branding), displayName: branding?.displayName || '' }, win)) toast.error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
    } catch (e) {
      try { win?.close() } catch { /* janela já fechada */ }
      toast.error(e.message)
    }
  }
  // Auditoria (audit.view) e Segurança (students.security) seguem a permissão (só o
  // administrador pleno hoje); antes era "não é professor" (contrato C2 do P4).
  const canAudit = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.AUDIT_VIEW)
  const canSecurity = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.STUDENTS_SECURITY)
  // Editar o cadastro pede students.edit (professor e Secretaria; o Professor auxiliar e a
  // Coordenação só consultam e o servidor recusaria a gravação).
  const canEditStudent = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.STUDENTS_EDIT)
  // Certificados (B17 / P4-S12): emitir, imprimir e cancelar pedem students.certificates
  // (administrador e Secretaria); as outras contas veem a lista.
  const canCertificates = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.STUDENTS_CERTIFICATES)
  // Conta que não lê nota (Professor auxiliar): o servidor manda a ficha sem nota
  // (gradesHidden) e a tela tira os quadros de nota em vez de mostrar zeros.
  const gradesHidden = !canReadStudentGrades(auth)
  const { data: students, loading, error } = useApi('/api/admin/students')
  const [academic, setAcademic] = useState(null)
  const [dash, setDash] = useState(null)
  // Critério de nota que vem com a ficha (GET /api/admin/student/dashboard, C1 do P2);
  // enquanto a ficha carrega, gradeTone usa o padrão (média mínima 6,0).
  const criterio = dash?.criterio
  const [tab, setTab] = useState('geral')
  const [auditRows, setAuditRows] = useState([])
  const [filterModule, setFilterModule] = useState('all')
  const [filterSemester, setFilterSemester] = useState('all')
  const [exporting, setExporting] = useState('')

  // Cópia dos dados pessoais do aluno (H8c reduzido; SEG-14): só o administrador
  // (students.security). Cada pedido fica na auditoria com a finalidade; a aba Auditoria
  // é relida em seguida para mostrar o registro.
  async function exportStudentData(purpose) {
    if (exporting) return
    const win = purpose === 'imprimir' ? openPrintWindow() : null
    if (purpose === 'imprimir' && !win) {
      toast.error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
      return
    }
    setExporting(purpose)
    try {
      const query = new URLSearchParams({ email, finalidade: purpose })
      const data = await api.get(`/api/admin/lgpd/students/export?${query}`)
      if (purpose === 'imprimir') {
        if (!printDataExport(data, win, { displayName: branding?.displayName || '' })) toast.error('A janela de impressão foi fechada antes de a cópia ficar pronta.')
      } else {
        const name = downloadDataExport(data)
        toast.success(`Arquivo ${name} salvo na pasta de downloads.`)
      }
      api.get(`/api/admin/student/audit?email=${encodeURIComponent(email)}`).then((r) => setAuditRows(Array.isArray(r) ? r : [])).catch(() => {})
    } catch (e) {
      if (win && !win.closed) win.close()
      toast.error(e.message)
    } finally {
      setExporting('')
    }
  }

  const legacyEmail = useMemo(() => {
    if (isStudentIdParam(param)) return ''
    try { return decodeURIComponent(param) } catch { return param }
  }, [param])
  const student = useMemo(() => (students || []).find((s) => (isStudentIdParam(param)
    ? s.id === param
    : s.email && s.email.toLowerCase() === legacyEmail.toLowerCase())), [students, param, legacyEmail])
  // As rotas da ficha continuam pelo e-mail do cadastro (no aluno sem e-mail, o endereço
  // interno, que não aparece na tela).
  const email = student ? student.email : legacyEmail
  useEffect(() => {
    if (student && student.id && !isStudentIdParam(param)) nav(`/alunos/${student.id}`, { replace: true })
  }, [student, param, nav])

  function loadAcademic() {
    if (!email) return
    api.get(`/api/admin/student/academic?email=${encodeURIComponent(email)}`).then(setAcademic).catch(() => setAcademic({ submissions: [], progress: { completedCount: 0 }, moduleAccess: [], attendance: { count: 0, recent: [] }, certificates: [] }))
  }

  useEffect(() => {
    if (!email) return
    loadAcademic()
    // Média da matrícula no curso/turma ativos, consolidada como em Resultados.
    const dashQuery = new URLSearchParams({ email, courseId: workspace.courseId || '', studentClass: workspace.className || '' })
    api.get(`/api/admin/student/dashboard?${dashQuery}`).then(setDash).catch(() => setDash(null))
    // Aba Auditoria: só o administrador (audit.view, decisão P5). O professor nem pede
    // a trilha (o servidor responde 403); o histórico de cada nota está em Resultados.
    if (canAudit) api.get(`/api/admin/student/audit?email=${encodeURIComponent(email)}`).then((r) => setAuditRows(Array.isArray(r) ? r : [])).catch(() => setAuditRows([]))
    else setAuditRows([])
  }, [email, workspace.courseId, workspace.className, canAudit])

  const subs = academic?.submissions || []
  // Nota inválida de registro antigo (vazia ou fora de 0 a 10) não entra em média nem gráfico.
  const validSubs = useMemo(() => subs.filter((s) => gradeOf(s.score) !== null), [subs])
  const modules = useMemo(() => [...new Set(subs.map((s) => moduleOf(s.examKey)))].filter((m) => m !== '—'), [subs])
  const semesters = useMemo(() => {
    const byKey = new Map()
    subs.forEach((s) => { const period = notePeriodOf(s); if (!byKey.has(period.key)) byKey.set(period.key, period) })
    return [...byKey.values()].sort((a, b) => compareOrdinal(a.sort, b.sort) || compareText(a.label, b.label))
  }, [subs])
  const byTerm = semesters.some((period) => period.term)
  const filteredSubs = useMemo(() => validSubs.filter((s) => (filterModule === 'all' || moduleOf(s.examKey) === filterModule) && (filterSemester === 'all' || notePeriodOf(s).key === filterSemester)), [validSubs, filterModule, filterSemester])
  const notas = useMemo(() => [...filteredSubs].sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0)).map((s) => ({ label: chartLabelOf(s), value: gradeOf(s.score) })), [filteredSubs])
  // Média por módulo do servidor: mesma consolidação e mesmo curso/turma da "Média geral"
  // (antes era a média simples de todas as tentativas, feita aqui no navegador).
  const modulos = Array.isArray(dash?.modulos) ? dash.modulos : []
  const timeline = useMemo(() => {
    const ev = []
    subs.forEach((s) => ev.push({ id: 'g' + s.id, t: new Date(s.timestamp || 0).getTime(), tone: 'bg-success', title: `${isManualKey(s.examKey) ? examLabelOf(s) : `Prova ${s.examKey}`} · ${academicGradeText(s)}`, time: fmtDate(s.timestamp) }))
    ;(academic?.moduleAccess || []).forEach((m) => ev.push({ id: 'a' + m.id, t: m.timestamp, tone: 'bg-primary', title: `Abriu ${String(m.key).replace(/_/g, ' ')}`, time: fmtDateTime(m.timestamp) }))
    ;(academic?.attendance?.recent || []).forEach((a) => ev.push({ id: 'p' + a.id, t: a.timestamp, tone: 'bg-surface-2', title: `Presença (${a.origin === 'login' ? (a.naoLetivoId ? 'automática, dia não letivo: não conta' : 'automática') : a.origin === 'chamada' ? 'chamada' : 'manual'})`, time: a.date }))
    return ev.sort((x, y) => y.t - x.t).slice(0, 8)
  }, [subs, academic])

  const cls = (student?.classes || []).map((c) => typeof c === 'string' ? c : c.name).filter(Boolean).join(', ')
  // Matrículas do aluno para o aviso ao responsável: a turma aberta no painel primeiro.
  const guardianClasses = useMemo(() => {
    const seen = new Set()
    const out = []
    ;(student?.classes || []).forEach((entry) => {
      const studentClass = typeof entry === 'string' ? entry : (entry?.name || entry?.className || '')
      const courseId = typeof entry === 'string' ? (student?.courseId || student?.currentCourseId || '') : (entry?.courseId || student?.courseId || '')
      const key = `${courseId}::${studentClass}`
      if (!studentClass || !courseId || seen.has(key)) return
      seen.add(key)
      const courseName = courseNames[courseId] || (courseId === workspace.courseId ? workspace.courseName : '')
      out.push({ courseId, studentClass, label: `${studentClass} · ${courseName || courseId}` })
    })
    return out.sort((a, b) => Number(b.courseId === workspace.courseId && b.studentClass === workspace.className) - Number(a.courseId === workspace.courseId && a.studentClass === workspace.className))
  }, [student, workspace.courseId, workspace.className, workspace.courseName, courseNames])
  // Aluno em mais de um curso: o nome de cada curso no seletor de turma (o id técnico não
  // diz nada ao professor).
  const guardianCourseIds = [...new Set(guardianClasses.map((item) => item.courseId))].sort().join('|')
  useEffect(() => {
    if (!guardianCourseIds.includes('|')) return
    api.get('/api/admin/course-summaries').then((summaries) => {
      const rows = Array.isArray(summaries) ? summaries : summaries?.courses || []
      setCourseNames(Object.fromEntries(rows.filter((row) => row && row.id).map((row) => [row.id, row.name || row.id])))
    }).catch(() => {})
  }, [guardianCourseIds])
  const canNotifyGuardian = !!student && !isAnonymizedStatus(student.status) && guardianClasses.length > 0
  const guardianReadOnly = !canWriteAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_STUDENTS)
  const studentEmail = student?.email || ''
  useEffect(() => {
    if (!studentEmail) { setContactClasses([]); return undefined }
    let alive = true
    api.get(`/api/admin/guardian-contacts?${new URLSearchParams({ email: studentEmail })}`)
      .then((res) => { if (alive) setContactClasses(Array.isArray(res?.turmas) ? res.turmas.filter((item) => item && item.courseId && item.studentClass) : []) })
      .catch(() => { if (alive) setContactClasses([]) })
    return () => { alive = false }
  }, [studentEmail, guardianVersion])
  // Histórico: as turmas de agora e, depois, as de onde o aluno saiu com contato registrado.
  const historyClasses = useMemo(() => {
    const keys = new Set(guardianClasses.map((item) => `${item.courseId}::${item.studentClass}`))
    const former = contactClasses
      .filter((item) => !keys.has(`${item.courseId}::${item.studentClass}`))
      .map((item) => ({ courseId: item.courseId, studentClass: item.studentClass, label: `${item.studentClass} · ${item.curso || courseNames[item.courseId] || item.courseId} (saiu da turma)`, former: true }))
    return [...guardianClasses, ...former]
  }, [guardianClasses, contactClasses, courseNames])
  const historyTarget = historyClasses.find((item) => `${item.courseId}::${item.studentClass}` === historyClass) || historyClasses[0] || null

  const tabs = [
    { id: 'geral', label: 'Visão geral' },
    { id: 'academico', label: 'Acadêmico' },
    { id: 'frequencia', label: 'Frequência' },
    { id: 'certificados', label: 'Certificados' },
    ...(canAudit ? [{ id: 'auditoria', label: 'Auditoria' }] : []),
    ...(canSecurity ? [{ id: 'seguranca', label: 'Segurança' }] : []),
  ]

  return (
    <PageContainer size="padrao" className="space-y-4">
      <button onClick={() => nav('/alunos')} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-text"><ArrowLeft size={15} /> Alunos</button>

      <PageState loading={loading} error={error}>
        {!student ? <p className="text-sm text-muted">Aluno não encontrado.</p> : (
          <div className="space-y-4">
            <div className="bg-surface border border-border rounded-2xl p-4 sm:p-5 flex items-center gap-4 flex-wrap">
              <span className="w-13 h-13 min-w-[52px] rounded-full bg-primary-soft text-primary grid place-items-center text-lg font-semibold" style={{ width: 52, height: 52 }}>{initials(dn(student))}</span>
              <div className="flex-1 min-w-[180px]">
                <div className="flex items-center gap-2">
                  <span className="text-lg font-semibold text-text">{dn(student)}</span>
                  <Badge tone={STATUS_TONE[student.status] || 'neutral'}>{student.status || 'Ativo'}</Badge>
                  {student.isOnline && <Badge tone="success" dot>online</Badge>}
                </div>
                <p className="text-xs text-muted mt-1">{student.matricula || 's/ matrícula'} · {cls || 's/ turma'} · {displayEmail(student.email)}</p>
              </div>
              {/* O boletim é nota: some para quem não lê nota (Professor auxiliar). */}
              {!gradesHidden && <Button variant="secondary" icon={FileText} onClick={() => openBoletim()}>Boletim (PDF)</Button>}
              {/* Cadastro anonimizado não se edita (o servidor responde 409): sem Editar. */}
              {canEditStudent && !(isAnonymizedStatus(student.status) || student.anonymizedAt) && <Button variant="secondary" icon={Pencil} onClick={() => nav('/diretorio/' + studentRouteKey(student))}>Editar</Button>}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Kpi label="Frequência">
                {/* null = turma sem chamada lançada. "0%" acusaria o aluno de faltar a tudo. */}
                <p className="text-2xl font-semibold text-text">{dash?.kpis?.frequencia == null ? <span className="text-base text-muted">sem aulas</span> : `${dash.kpis.frequencia}%`}</p>
                <div className="h-1.5 rounded bg-surface overflow-hidden mt-1.5"><div className="h-full bg-primary" style={{ width: (dash?.kpis?.frequencia ?? 0) + '%' }} /></div>
              </Kpi>
              {/* Média do servidor: consolidada como em Resultados (sem nota no curso ativo, "—"). */}
              {gradesHidden
                ? <Kpi label="Média geral" value="—" sub="As notas não aparecem para o seu papel." />
                : <Kpi label="Média geral" value={fmtGradeValue(dash?.kpis?.media)} sub={`${dash?.kpis?.provasFeitas ?? subs.length} prova(s)`} />}
              <Kpi label="Progresso"><div className="flex items-center gap-2.5"><ProgressRing value={dash?.kpis?.progresso ?? 0}>{(dash?.kpis?.progresso ?? 0)}%</ProgressRing></div></Kpi>
              <Kpi label="Provas" value={`${dash?.kpis?.provasFeitas ?? subs.length}/${dash?.kpis?.provasTotais ?? 0}`} sub={`${Math.max(0, (dash?.kpis?.provasTotais ?? 0) - (dash?.kpis?.provasFeitas ?? subs.length))} pendentes`} />
            </div>

            <Tabs tabs={tabs} active={tab} onChange={setTab} />

            {tab === 'geral' && (
              <div className="space-y-4">
                {!gradesHidden && <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <Card title="Evolução das notas" className="lg:col-span-2" action={
                    <div className="flex min-w-0 flex-wrap gap-2">
                      <select aria-label={byTerm ? 'Filtrar por período letivo' : 'Filtrar por semestre'} value={filterSemester} onChange={(e) => setFilterSemester(e.target.value)} className="min-w-0 max-w-[11rem] text-xs bg-surface border border-border rounded-md px-2 py-1 text-text">
                        <option value="all">{byTerm ? 'Todos os períodos' : 'Todos os semestres'}</option>
                        {semesters.map((period) => <option key={period.key} value={period.key}>{period.label}</option>)}
                      </select>
                      <select value={filterModule} onChange={(e) => setFilterModule(e.target.value)} className="text-xs bg-surface border border-border rounded-md px-2 py-1 text-text">
                        <option value="all">Todas as matérias</option>
                        {modules.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                  }><MiniLineChart points={notas} /></Card>
                  <Card title="Desempenho por módulo">
                    {modulos.length ? <div className="space-y-3">{modulos.map((m) => (
                      <div key={m.id || m.modulo}><div className="flex justify-between text-xs mb-1"><span className="text-text">{m.modulo}</span><span className="text-muted">{fmtGradeValue(m.media)}</span></div><div className="h-1.5 rounded bg-surface-2 overflow-hidden"><div className="h-full bg-primary" style={{ width: `${Math.min(100, Number(m.media) * 10)}%` }} /></div></div>
                    ))}</div> : <p className="text-sm text-muted">Sem notas ainda.</p>}
                  </Card>
                </div>}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card title="Comparativo com a turma">
                    <div className="space-y-4">
                      {!gradesHidden && <CompareBar label="Média" me={dash?.comparativo?.studentMedia ?? 0} them={dash?.comparativo?.turmaMedia ?? 0} max={10} format={(value) => fmtGradeValue(value, '0,0')} />}
                      <CompareBar label="Frequência" me={dash?.comparativo?.studentFreq ?? 0} them={dash?.comparativo?.turmaFreq ?? 0} max={100} suffix="%" />
                      <p className="text-xs text-subtle">Comparado com {dash?.comparativo?.turmaSize ?? 0} aluno(s) da turma.</p>
                    </div>
                  </Card>
                  <Card title="Risco de evasão">
                    {dash ? (
                      <div className="space-y-2">
                        <Badge tone={dash.risco.level === 'alto' ? 'danger' : dash.risco.level === 'medio' ? 'warning' : 'success'}>Risco {dash.risco.level}</Badge>
                        {dash.risco.reasons.length ? (
                          <ul className="mt-1 space-y-1">{dash.risco.reasons.map((r, i) => <li key={i} className="text-sm text-muted flex gap-2"><span className="text-danger">•</span>{r}</li>)}</ul>
                        ) : <p className="text-sm text-muted">Nenhum sinal de alerta.</p>}
                      </div>
                    ) : <p className="text-sm text-muted">Carregando…</p>}
                  </Card>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card title="Engajamento">
                    <div className="flex items-stretch gap-2 h-24 mb-2">
                      {(dash?.engajamento?.weeks || []).map((w) => {
                        const max = Math.max(1, ...(dash?.engajamento?.weeks || []).map((x) => x.count))
                        return (
                          <div key={w.label} className="flex-1 flex flex-col items-center gap-1">
                            <div className="w-full flex-1 flex items-end bg-surface-2 rounded overflow-hidden"><div className="w-full bg-primary rounded" style={{ height: ((w.count / max) * 100) + '%' }} /></div>
                            <span className="text-xs text-subtle">{w.label}</span>
                          </div>
                        )
                      })}
                    </div>
                    <p className="text-xs text-muted">{dash?.engajamento?.diasAtivos ?? 0} dias ativos nos últimos 30.</p>
                  </Card>
                  <Card title="Assiduidade e evolução">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-surface-2 rounded-lg p-3"><p className="text-xs text-muted mb-1">Sequência atual</p><p className="text-xl font-semibold text-text">{dash?.streak?.atual ?? 0} <span className="text-xs text-muted font-normal">dias</span></p></div>
                      <div className="bg-surface-2 rounded-lg p-3"><p className="text-xs text-muted mb-1">Recorde</p><p className="text-xl font-semibold text-text">{dash?.streak?.recorde ?? 0} <span className="text-xs text-muted font-normal">dias</span></p></div>
                    </div>
                    <div className="mt-3 space-y-1.5 text-sm">
                      {!gradesHidden && <div className="flex justify-between"><span className="text-muted">Média (mês atual vs anterior)</span><span className="text-text">{fmtGradeValue(dash?.temporal?.mediaAtual ?? 0)} vs {fmtGradeValue(dash?.temporal?.mediaAnterior ?? 0)}</span></div>}
                      <div className="flex justify-between"><span className="text-muted">Presenças (mês)</span><span className="text-text">{dash?.temporal?.presencaAtual ?? 0} vs {dash?.temporal?.presencaAnterior ?? 0}</span></div>
                    </div>
                  </Card>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card title="Atividade recente"><Timeline items={timeline} /></Card>
                  <Card title="Responsável e contato" action={canNotifyGuardian ? <Button size="sm" variant="secondary" icon={MessageCircle} onClick={() => setGuardianOpen(true)}>Avisar responsável</Button> : null}>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between border-b border-border/50 pb-2"><span className="text-muted">Telefone</span><span className="text-text">{student.phone || '—'}</span></div>
                      <div className="flex justify-between border-b border-border/50 pb-2"><span className="text-muted">Unidade</span><span className="text-text">{student.unidade || '—'}</span></div>
                      <div className="flex justify-between gap-3 border-b border-border/50 pb-2"><span className="text-muted">Nascimento</span><span className="text-right text-text">{birthDateText(student.birthDate) || 'Não informado'}</span></div>
                      <div className="flex justify-between"><span className="text-muted">Responsável</span><span className="text-text">{student.guardian?.name ? `${student.guardian.name}${student.guardian.parentesco ? ' (' + student.guardian.parentesco + ')' : ''}` : '—'}</span></div>
                    </div>
                    {historyTarget && (
                      <div className="mt-4 border-t border-border/50 pt-3">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-subtle">Histórico de contatos</p>
                          {historyClasses.length > 1 && (
                            <select aria-label="Turma do histórico de contatos" value={`${historyTarget.courseId}::${historyTarget.studentClass}`} onChange={(e) => setHistoryClass(e.target.value)}
                              className="h-8 max-w-full rounded-md border border-border bg-surface px-2 text-xs text-text">
                              {historyClasses.map((item) => <option key={`${item.courseId}::${item.studentClass}`} value={`${item.courseId}::${item.studentClass}`}>{item.label}</option>)}
                            </select>
                          )}
                        </div>
                        {historyTarget.former && <p className="mb-1 text-xs text-muted">O aluno não está mais nesta turma; o histórico continua aqui.</p>}
                        <GuardianContactsHistory courseId={historyTarget.courseId} studentClass={historyTarget.studentClass} email={email} refreshKey={guardianVersion} readOnly={guardianReadOnly} />
                      </div>
                    )}
                  </Card>
                </div>
              </div>
            )}

            {tab === 'academico' && (
              <Card title="Boletim">
                {subs.length ? (
                  <div className="divide-y divide-border">
                    {[...subs].sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0)).map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                        <div className="min-w-0"><p className="text-text break-words">{examLabelOf(s)}</p><p className="text-xs text-subtle">{Number.isInteger(s.correctCount) && Number.isInteger(s.totalCount) ? `${s.correctCount}/${s.totalCount} acertos · ` : ''}{fmtDate(s.timestamp)}</p></div>
                        <AcademicGradeBadge submission={s} criterio={criterio} />
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-muted">Nenhuma prova realizada.</p>}
              </Card>
            )}

            {tab === 'frequencia' && (
              <div className="space-y-4">
                <Card title="Frequência por disciplina">
                  {dash?.frequenciaDisciplinas?.length ? (
                    <div className="space-y-3">
                      {dash.frequenciaDisciplinas.map((d) => (
                        <div key={d.disciplinaId}>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-text flex items-center gap-2">{d.nome}{d.emRisco && <Badge tone="danger">em risco</Badge>}</span>
                            <span className="text-muted">{d.frequencia == null ? '—' : `${d.frequencia}%`} · {d.presentes}/{d.total} aulas</span>
                          </div>
                          <div className="h-1.5 rounded bg-surface-2 overflow-hidden">
                            <div className={`h-full ${d.emRisco ? 'bg-danger' : 'bg-primary'}`} style={{ width: `${d.frequencia ?? 0}%` }} />
                          </div>
                        </div>
                      ))}
                      <p className="text-xs text-subtle">Limiar de risco desta turma: {dash.limiarRisco ?? 75}%. Faltas abonadas não entram no cálculo.</p>
                    </div>
                  ) : <p className="text-sm text-muted">Sem aulas lançadas ainda.</p>}
                </Card>
                <Card title="Calendário de frequência"><MonthCalendar email={student.email} /></Card>
              </div>
            )}

            {tab === 'certificados' && (
              <Card title="Certificados">
                {!academic ? <p className="text-sm text-muted">Carregando…</p> : (
                  <StudentCertificates student={student} certificates={academic.certificates} canManage={canCertificates}
                    displayName={branding?.displayName || ''} onChanged={loadAcademic} />
                )}
              </Card>
            )}

            <Modal open={!!boletimChoices} onClose={() => setBoletimChoices(null)} title="Boletim de qual curso?" description="O aluno tem matrícula em mais de um curso. Escolha a turma do boletim.">
              <div className="grid gap-2">
                {(boletimChoices || []).map((m) => (
                  <Button key={`${m.courseId}:${m.name}`} variant="secondary" disabled={!m.allowed} onClick={() => openBoletim({ courseId: m.courseId, studentClass: m.name })}>
                    Turma {m.name}{m.allowed ? (m.courseName ? ` · ${m.courseName}` : '') : ' · curso fora do seu acesso'}
                  </Button>
                ))}
              </div>
            </Modal>

            {tab === 'auditoria' && canAudit && (
              <Card title="Auditoria do aluno">
                <StudentAuditPanel rows={auditRows} />
              </Card>
            )}

            {tab === 'seguranca' && canSecurity && (
              <Card title="Segurança e privacidade">
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between border-b border-border/50 pb-2"><span className="text-muted">Último login</span><span className="text-text">{fmtDateTime(student.lastLoginAt)}</span></div>
                  <div className="flex justify-between border-b border-border/50 pb-2"><span className="text-muted">Último acesso</span><span className="text-text">{fmtDateTime(student.lastSeenAt)}</span></div>
                  <div className="flex justify-between border-b border-border/50 pb-2"><span className="text-muted">Aceite dos Termos</span><span className="text-text">{acceptanceText(student.termsAcceptance)}</span></div>
                  <div className="flex justify-between"><span className="text-muted">Política de Privacidade</span><span className="text-text">{acceptanceText(student.privacyAcceptance)}</span></div>
                </div>
                <div className="mt-4 border-t border-border/50 pt-4">
                  <p className="text-sm font-semibold text-text">Dados pessoais (LGPD)</p>
                  <p className="mt-1 text-xs text-muted">Cópia de tudo o que o IClass guarda sobre este aluno, para atender um pedido dele. Fica registrada na auditoria.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="secondary" icon={Download} loading={exporting === 'baixar'} disabled={!!exporting && exporting !== 'baixar'} onClick={() => exportStudentData('baixar')}>Baixar dados (JSON)</Button>
                    <Button variant="secondary" icon={Printer} loading={exporting === 'imprimir'} disabled={!!exporting && exporting !== 'imprimir'} onClick={() => exportStudentData('imprimir')}>Imprimir</Button>
                  </div>
                </div>
              </Card>
            )}
          </div>
        )}
      </PageState>
      {canNotifyGuardian && (
        <GuardianNoticeDialog open={guardianOpen} onClose={() => setGuardianOpen(false)} email={email} studentName={dn(student)}
          classes={guardianClasses} readOnly={guardianReadOnly} onRecorded={() => setGuardianVersion((v) => v + 1)} />
      )}
    </PageContainer>
  )
}
