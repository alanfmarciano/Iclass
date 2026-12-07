import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ClipboardCheck, Download, Check, X, Clock, LogOut, FileText, Paperclip, Users,
  AlertTriangle, Search, PencilLine, TrendingDown, Loader2, Wifi, UserX, UserCheck, CalendarOff, BookOpen, Printer,
} from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { PageState } from '../../components/ui/PageState'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { matchesSearch } from '../../lib/textSearch'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canWriteAdminPermission } from '../../lib/adminPermissions'
import { TOUCH_SQUARE } from './tarefas/touch'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { ChamadaDiario } from './ChamadaDiario'
import { Select } from '../../components/ui/Select'
import { groupOptionLabel } from './useClassGroupOptions'
import { openPrintWindow } from '../../lib/printDocument'
import { printDiario } from './diarioPrint'
import { ChamadaGuardianBand } from './GuardianNoticePanel'
import { GuardianLetterDialog, monthOf } from './GuardianLetterDialog'
import { PageContainer } from '../../components/layout/PageContainer'
import { Modal } from '../../components/ui/Modal'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { Switch } from '../../components/ui/Switch'
import { announce } from '../../lib/announce'
import { usePreferences } from '../../context/PreferencesProvider'
import { CHAMADA_ATALHOS_PREF, atalhosLigados, descreverLinha, efeitoDoAtalho, useChamadaTeclado } from './chamada/useChamadaTeclado'
import { avisoDoDesfazer, desfazerTodos, marcarTodosNaTurma } from './chamada/marcarTodos'
import { AvisoDesfazer } from './chamada/AvisoDesfazer'

// ---------------------------------------------------------------------------
// Status exibido por ALUNO. O backend guarda status por AULA (presente/falta/
// justificada); "atrasado" e "saiu cedo" são derivados: faltas no começo do dia
// indicam atraso, faltas no fim indicam saída antecipada (regra §4.2 do plano).
// ---------------------------------------------------------------------------
const STATUS = [
  { key: 'p', label: 'Presente', Icon: Check, cls: 'bg-success-soft text-success border-success/40' },
  { key: 'a', label: 'Atrasado', Icon: Clock, cls: 'bg-warning-soft text-warning border-warning/40' },
  { key: 'f', label: 'Falta', Icon: X, cls: 'bg-danger-soft text-danger border-danger/40' },
  { key: 'j', label: 'Justificado', Icon: FileText, cls: 'bg-info-soft text-info border-info/40' },
]
const JUST_TIPOS = [
  { key: 'atestado', label: 'Atestado médico' },
  { key: 'responsavel', label: 'Justif. do responsável' },
  { key: 'declaracao', label: 'Declaração' },
  { key: 'outro', label: 'Outro' },
]
const FILTROS = [
  { value: 'todos', label: 'Todos' },
  { value: 'semmarcar', label: 'Só sem marcar' },
  { value: 'atrasados', label: 'Atrasados' },
  { value: 'saiucedo', label: 'Saíram cedo' },
  { value: 'risco', label: 'Em risco' },
]
const DENSIDADES = [{ value: 'comfort', label: 'Confortável' }, { value: 'compact', label: 'Compacto' }]
// Tipos que exigem documento anexo para a justificativa ser considerada completa.
const EXIGE_DOC = new Set(['atestado', 'declaracao'])

const dispName = (r) => (r.nomeSocial && r.nomeSocial.trim()) || r.name || r.email
const emptyJust = () => ({ tipo: 'atestado', de: '', ate: '', abonado: false, texto: '', arquivo: '', arquivoNome: '' })
const hhmmToMin = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? (+v.slice(0, 2)) * 60 + (+v.slice(3, 5)) : null)
// Estado de UI de um aluno a partir das aulas salvas.
function deriveUi(aulas) {
  const base = { st: 'p', arrOrdem: null, arrHora: '', early: false, lvOrdem: null, lvHora: '' }
  if (!aulas || !aulas.length) return base
  if (aulas.some((a) => a.status === 'justificada')) return { ...base, st: 'j' }
  if (aulas.every((a) => a.status === 'falta')) return { ...base, st: 'f' }
  if (aulas.every((a) => a.status === 'presente')) return base
  const sts = aulas.map((a) => a.status)
  const firstP = sts.indexOf('presente')
  const lastP = sts.lastIndexOf('presente')
  const leading = firstP > 0
  const trailing = lastP >= 0 && lastP < aulas.length - 1
  return {
    st: leading ? 'a' : 'p',
    arrOrdem: leading ? aulas[firstP].ordem : null,
    arrHora: leading ? (aulas[firstP - 1].hora || '') : '',
    early: trailing,
    lvOrdem: trailing ? aulas[lastP + 1].ordem : null,
    lvHora: trailing ? (aulas[lastP + 1].hora || '') : '',
  }
}

// Reconstrói as aulas (formato do backend) a partir do estado de UI.
function buildAulas(grade, ui, toleranciaMin) {
  return grade.map((g) => {
    const nova = { ordem: g.ordem, disciplinaId: g.disciplinaId || '', inicio: g.inicio || '', status: 'presente', hora: '' }
    if (ui.st === 'j') return { ...nova, status: 'justificada' }
    if (ui.st === 'f') return { ...nova, status: 'falta' }
    // Atraso: por aula escolhida, ou derivado da hora de chegada + tolerância.
    if (ui.st === 'a') {
      if (ui.arrOrdem && g.ordem < ui.arrOrdem) return { ...nova, status: 'falta', hora: ui.arrHora || '' }
      if (!ui.arrOrdem && ui.arrHora) {
        const ini = hhmmToMin(g.inicio); const che = hhmmToMin(ui.arrHora)
        if (ini != null && che != null && che > ini + (toleranciaMin || 0)) return { ...nova, status: 'falta', hora: ui.arrHora }
      }
    }
    if (ui.early) {
      if (ui.lvOrdem && g.ordem >= ui.lvOrdem) return { ...nova, status: 'falta', hora: ui.lvHora || '' }
      if (!ui.lvOrdem && ui.lvHora) {
        const ini = hhmmToMin(g.inicio); const sai = hhmmToMin(ui.lvHora)
        if (ini != null && sai != null && ini >= sai) return { ...nova, status: 'falta', hora: ui.lvHora }
      }
    }
    return nova
  })
}

const arrMissing = (u) => u.st === 'a' && !u.arrOrdem && !u.arrHora
const lvMissing = (u) => u.early && !u.lvOrdem && !u.lvHora
const jMissing = (u) => u.st === 'j' && (EXIGE_DOC.has(u.just?.tipo) ? !u.just?.arquivo : !(u.just?.arquivo || (u.just?.texto || '').trim()))
const isInvalid = (u) => arrMissing(u) || lvMissing(u) || jMissing(u)
// '2027-11-15' → '15/11/2027'.
const brDate = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (v || '') }
// A linha embaixo do título da faixa de dia sem aula: o tipo (e o intervalo do recesso)
// ou o período letivo da turma com as datas dele.
function semAulaDetalhe(semAula) {
  const dia = semAula.naoLetivo
  if (dia) {
    const intervalo = dia.fim && dia.inicio && dia.fim !== dia.inicio ? `, de ${brDate(dia.inicio)} a ${brDate(dia.fim)}` : ''
    return `${dia.tipoRotulo || 'Dia sem aula'}${intervalo}.`
  }
  const termo = semAula.periodo
  if (!termo?.nome) return 'A data está fora do período letivo da turma.'
  const datas = termo.inicio && termo.fim ? ` (de ${brDate(termo.inicio)} a ${brDate(termo.fim)})` : ''
  return `Fora do período letivo ${termo.nome}${datas}.`
}
// Primeiro e último dia do mês de uma data 'AAAA-MM-DD' (o período padrão da exportação).
function monthRange(value) {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(value || '')
  if (!m) return { from: '', to: '' }
  const last = new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate()
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` }
}
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const freqTone = (f) => (f == null ? 'text-subtle bg-surface-2' : f < 75 ? 'text-danger bg-danger-soft' : f < 85 ? 'text-warning bg-warning-soft' : 'text-success bg-success-soft')

export default function ChamadaPage() {
  const { courseId: activeCourseId, courseName, className } = useAdminWorkspace()
  const auth = useAuth()?.auth
  // A Coordenação (só consulta) vê a chamada como foi salva: sem marcar, anexar, concluir
  // nem salvar sozinha (o servidor recusaria com 403; B4).
  const readOnly = !canWriteAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_STUDENTS)
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [grade, setGrade] = useState([])
  const [roster, setRoster] = useState([])
  const [ui, setUi] = useState({})              // email -> estado de UI
  const [tolerancia, setTolerancia] = useState(10)
  const [search, setSearch] = useState('')
  const [filtro, setFiltro] = useState('todos')
  const [density, setDensity] = useState('comfort')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [undoSnap, setUndoSnap] = useState(null)
  // Quanto da janela o aviso de desfazer ocupa embaixo: margem de rolagem e espaço no fim (C8).
  const [avisoEspaco, setAvisoEspaco] = useState(0)
  const [modal, setModal] = useState(null)
  // Dia sem aula no calendário (feriado, recesso, fora do período letivo): o servidor manda
  // as aulas vazias e diz por quê; "mesmo assim" pede a grade de novo (reposição). Com
  // chamada já lançada naquela data, o servidor já entra no "mesmo assim" (chamadaNoDia).
  const [semAula, setSemAula] = useState(null)
  const [mesmoAssim, setMesmoAssim] = useState(false)
  // A turma e a data do que está na tela (o roster carregado). Logo depois de trocar de
  // data, a tela ainda tem o roster da data anterior por uma renderização: o conteúdo das
  // aulas só monta quando o roster é da data escolhida, para não abrir (e largar) uma
  // sessão do diário da data nova em cima da chamada da data velha.
  const [loadedKey, setLoadedKey] = useState(null)
  const viewKey = `${activeCourseId || ''}::${className || ''}::${date || ''}`
  // Quem faltou e já teve o responsável avisado das faltas deste dia (B19 / P5-S8, D4):
  // vem da faixa da Chamada concluída, marcado com a turma e o dia de onde veio.
  const [guardianNotified, setGuardianNotified] = useState({ key: '', byEmail: {} })
  const notifiedNow = guardianNotified.key === viewKey ? guardianNotified.byEmail : {}
  // Exportar a presença (FUN-09): o período (padrão: o mês da data escolhida) e o curso.
  const [exportRange, setExportRange] = useState(null)
  // Chamada de um grupo da turma (P5-S5, D18): a escolha fica no endereço (?grupo=id),
  // para o professor voltar ao mesmo grupo; vazio é a turma inteira, como sempre. O
  // servidor manda os grupos ativos da turma junto com a lista (grupos) e o grupo da
  // chamada (grupo); um grupo arquivado ou de outra turma volta para a turma inteira.
  const [searchParams, setSearchParams] = useSearchParams()
  const groupId = searchParams.get('grupo') || ''
  const [classGroups, setClassGroups] = useState([])
  const [groupLabel, setGroupLabel] = useState(null)
  const chooseGroup = useCallback((next) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      if (next) params.set('grupo', next); else params.delete('grupo')
      return params
    }, { replace: true })
  }, [setSearchParams])
  // Diário de classe do mês (B12, FUN-09): o mês (padrão: o da data escolhida) e a
  // disciplina ('' = todas, cada uma nas suas folhas).
  const [diarioMes, setDiarioMes] = useState(null)
  const [disciplinas, setDisciplinas] = useState([])
  // Comunicado aos responsáveis em lote, impresso (B20 / P5-S9, FUN-11): o período
  // começa no mês da data escolhida. Registrar a entrega atualiza a faixa e o "avisado".
  const [comunicado, setComunicado] = useState(null)
  const [guardianRefresh, setGuardianRefresh] = useState(0)
  const guardianBandKey = useMemo(() => ({ roster, n: guardianRefresh }), [roster, guardianRefresh])
  const toast = useToast()
  const autosaveRef = useRef(null)
  // Atalhos de teclado (C8): só com o foco na lista; a chave é lembrada por conta.
  const { pref, setPref } = usePreferences()
  const atalhos = !readOnly && atalhosLigados(pref(CHAMADA_ATALHOS_PREF, true))

  async function load(forcar = mesmoAssim) {
    if (!className || !date) { setRoster([]); setGrade([]); setUi({}); setSemAula(null); setLoadedKey(null); return }
    const requestedKey = `${activeCourseId || ''}::${className}::${date}`
    setLoading(true); setError(null)
    try {
      const groupQuery = groupId ? `&groupId=${encodeURIComponent(groupId)}` : ''
      let r
      try {
        r = await api.get(`/api/admin/attendance/roster?studentClass=${encodeURIComponent(className)}&courseId=${encodeURIComponent(activeCourseId || '')}&date=${encodeURIComponent(date)}${forcar ? '&mesmoAssim=1' : ''}${groupQuery}`)
      } catch (e) {
        // Grupo arquivado ou de outra turma (link antigo): volta para a turma inteira.
        if (groupId && e?.data?.code === 'group_not_found') {
          toast.info('Esse grupo não está mais ativo nesta turma: mostrando a turma inteira.')
          chooseGroup('')
          return
        }
        throw e
      }
      setClassGroups(Array.isArray(r.grupos) ? r.grupos : [])
      setGroupLabel(r.grupo || null)
      setGrade(r.aulas || [])
      // O "mesmo assim" segue o servidor: vale o pedido do professor e a chamada já lançada.
      setMesmoAssim(!!r.mesmoAssim)
      setSemAula(r.naoLetivo || r.foraDoPeriodo ? { naoLetivo: r.naoLetivo || null, foraDoPeriodo: !!r.foraDoPeriodo, periodo: r.periodoLetivo || null, temGrade: (r.aulasGrade || []).length > 0 } : null)
      setRoster(r.roster || [])
      setDisciplinas(Array.isArray(r.disciplinas) ? r.disciplinas : [])
      setTolerancia(r.toleranciaMin ?? 10)
      const next = {}
      ;(r.roster || []).forEach((s) => {
        next[s.email] = {
          ...deriveUi(s.aulas || []),
          just: s.justificativa ? { ...emptyJust(), ...s.justificativa } : emptyJust(),
          nota: s.observacao || '',
          showNota: !!s.observacao,
        }
      })
      // Outra data, turma ou grupo (ou a chamada recarregada depois de concluir): o "Desfazer"
      // da tela anterior voltaria marcações de outro dia por cima desta.
      setUi(next); setDirty(false); setUndoSnap(null)
      setLoadedKey(requestedKey)
      // Registro só da presença automática (acesso do aluno) não é rascunho do professor:
      // a tela pede para conferir e concluir (CRIT-02).
      const rows = r.roster || []
      setSavedAt(rows.some((s) => s.salvo && s.origin !== 'login') ? 'carregado' : rows.some((s) => s.salvo) ? 'automatica' : null)
    } catch (e) { setError(e) } finally { setLoading(false) }
  }
  // O "hoje" da escola (fuso das configurações) só vale enquanto ninguém escolheu a data:
  // antes, a resposta que chegava depois da escolha voltava a data para hoje sem aviso, e
  // o conteúdo das aulas escrito em seguida ia para o dia errado.
  const datePickedRef = useRef(false)
  useEffect(() => { api.get('/api/settings/public', { auth: false }).then((r) => { if (r && r.today && !datePickedRef.current) setDate(r.today) }).catch(() => {}) }, [])
  // Outra turma ou outra data começa sem o "mesmo assim".
  useEffect(() => { setMesmoAssim(false); load(false) /* eslint-disable-next-line */ }, [className, date, activeCourseId, groupId])
  const fazerMesmoAssim = () => { setMesmoAssim(true); load(true) }

  // ---- edição ----
  const patch = useCallback((email, p) => {
    if (readOnly) return
    setUi((m) => ({ ...m, [email]: { ...m[email], ...(typeof p === 'function' ? p(m[email]) : p) } }))
    setDirty(true)
  }, [readOnly])

  // Status, "saiu cedo", aula e observação, pelo clique ou pelo atalho (C8): o leitor de tela
  // ouve cada mudança ("Ana Souza: falta.").
  const aplicar = useCallback((s, acao) => {
    if (readOnly || !s) return
    const { patch: mudanca, aviso } = efeitoDoAtalho(ui[s.email], acao, grade)
    if (mudanca) patch(s.email, (cur) => ({ ...mudanca, just: cur?.just || emptyJust() }))
    if (aviso) announce(`${dispName(s)}: ${aviso}.`)
  }, [readOnly, ui, grade, patch])

  // "Todos presente": o Desfazer volta só a situação dos alunos que ninguém mexeu depois
  // (observação e justificativa escritas com o aviso aberto ficam; chamada/marcarTodos.js).
  const marcarTodos = (st) => {
    if (readOnly) return
    const r = marcarTodosNaTurma(ui, roster.map((s) => s.email), st, undoSnap)
    setUi(r.ui); setUndoSnap(r.desfazer); setDirty(true)
  }
  // Fechar o aviso de "Todos presente" (com ou sem desfazer): o foco volta ao botão.
  const fecharDesfazer = (desfazer) => {
    if (desfazer && undoSnap) { const r = desfazerTodos(ui, undoSnap); setUi(r.ui); setDirty(true); announce(avisoDoDesfazer(r)) }
    setUndoSnap(null)
    document.querySelector('[data-chamada-todos]')?.focus()
  }

  async function uploadJust(email, file) {
    if (!file) return
    // O servidor confere o curso e a turma: sem eles, o professor recebia 403 (C8, ajuste 2).
    const fd = new FormData(); fd.append('file', file); fd.append('studentEmail', email)
    fd.append('courseId', activeCourseId || ''); fd.append('studentClass', className || ''); fd.append('scope', 'class')
    try {
      // Pelo cliente da API: só a sessão do instrutor (a senha nunca vai junto), sem prazo
      // e, sem rede, a mensagem em português (fase 2, H9c).
      const data = await api.post('/api/admin/attendance/justification-upload', fd)
      patch(email, (cur) => ({ ...cur, just: { ...(cur.just || emptyJust()), arquivo: data.file, arquivoNome: data.name } }))
      toast.success('Comprovante anexado')
    } catch (e) { toast.error(e.message) }
  }

  // ---- persistência ----
  const buildEntries = useCallback(() => roster.map((s) => {
    const u = ui[s.email] || {}
    const aulas = buildAulas(grade, u, tolerancia)
    return {
      email: s.email,
      aulas,
      justificativa: u.st === 'j' ? u.just : null,
      observacao: u.nota || '',
    }
  }), [roster, ui, grade, tolerancia])

  const salvar = useCallback(async (concluida) => {
    if (readOnly || !className || !activeCourseId || !grade.length) return false
    setSaving(true)
    try {
      const r = await api.post('/api/admin/attendance/bulk', {
        studentClass: className, courseId: activeCourseId, date, concluida, entries: buildEntries(),
        ...(groupId ? { groupId } : {}),
      })
      setDirty(false)
      setSavedAt(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }))
      if (concluida) { toast.success(`Chamada concluída (${r.saved} alunos)`); load() }
      return true
    } catch (e) { toast.error(e.message); return false } finally { setSaving(false) }
  }, [readOnly, className, activeCourseId, date, grade.length, buildEntries, groupId]) // eslint-disable-line

  // Autosave de rascunho: 2s após a última alteração. Não conclui a chamada.
  useEffect(() => {
    if (readOnly || !dirty || !grade.length || !roster.length) return
    clearTimeout(autosaveRef.current)
    autosaveRef.current = setTimeout(() => { salvar(false) }, 2000)
    return () => clearTimeout(autosaveRef.current)
  }, [readOnly, dirty, ui, grade.length, roster.length, salvar])

  // Antes a tela mandava só a turma: a planilha trazia todas as datas e também a turma de
  // mesmo nome de outro curso. Agora vão o período e o curso e, na chamada de um grupo
  // (P5-S5), o grupo: só as linhas dos membros (junção J3: B11 + C19).
  async function exportCsv({ from, to }) {
    if (from && to && from > to) throw new Error('O início do período é depois do fim.')
    const params = new URLSearchParams({ studentClass: className, courseId: activeCourseId || '' })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (groupId) params.set('groupId', groupId)
    const text = await api.get(`/api/admin/attendance/export?${params.toString()}`, { raw: true })
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    const groupSuffix = groupId && groupLabel ? `_${String(groupLabel.nome || 'grupo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '_')}` : ''
    const periodo = from || to ? `_${from || 'inicio'}_a_${to || 'hoje'}` : ''
    a.href = URL.createObjectURL(blob); a.download = `presenca_${className}${groupSuffix}${periodo}.csv`; a.click(); URL.revokeObjectURL(a.href)
    setExportRange(null)
  }

  // Diário do mês: a janela de impressão abre no clique (antes de esperar o servidor, senão
  // o navegador bloqueia o pop-up); o documento vem pronto do servidor (diarioPrint.js).
  async function imprimirDiario({ month, disciplinaId }) {
    if (!MONTH_RE.test(month || '')) throw new Error('Escolha o mês (AAAA-MM).')
    const win = openPrintWindow('Preparando o diário de classe…')
    try {
      const params = new URLSearchParams({ courseId: activeCourseId || '', studentClass: className, month })
      if (disciplinaId) params.set('disciplinaId', disciplinaId)
      const data = await api.get(`/api/admin/attendance/diary/month?${params.toString()}`)
      if (!printDiario(data, {}, win)) throw new Error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site e tente de novo.')
      setDiarioMes(null)
    } catch (e) {
      try { win?.close() } catch { /* janela já fechada */ }
      throw e
    }
  }

  // ---- derivados ----
  const counts = useMemo(() => {
    const c = { p: 0, a: 0, f: 0, j: 0, early: 0, risco: 0, invalid: 0 }
    roster.forEach((s) => {
      const u = ui[s.email]; if (!u) return
      c[u.st] = (c[u.st] || 0) + 1
      if (u.early) c.early++
      if (s.emRisco) c.risco++
      if (isInvalid(u)) c.invalid++
    })
    return c
  }, [roster, ui])

  const visible = useMemo(() => {
    return roster.filter((s) => {
      if (!matchesSearch(dispName(s), search)) return false
      const u = ui[s.email] || {}
      if (filtro === 'semmarcar') return !s.salvo
      if (filtro === 'atrasados') return u.st === 'a'
      if (filtro === 'saiucedo') return !!u.early
      if (filtro === 'risco') return !!s.emRisco
      return true
    })
  }, [roster, ui, search, filtro])

  // ---- teclado (C8): atalhos só com o foco numa linha da lista ----
  const teclado = useChamadaTeclado({ total: visible.length, ligado: atalhos, onAcao: (i, acao) => aplicar(visible[i], acao) })

  function abrirConclusao() {
    const problemas = []
    const semHoraChegada = roster.filter((s) => arrMissing(ui[s.email] || {})).length
    const semHoraSaida = roster.filter((s) => lvMissing(ui[s.email] || {})).length
    const justIncompleta = roster.filter((s) => jMissing(ui[s.email] || {})).length
    if (semHoraChegada) problemas.push({ tipo: 'bloqueio', texto: 'Atraso sem aula ou hora de chegada', n: semHoraChegada })
    if (semHoraSaida) problemas.push({ tipo: 'bloqueio', texto: 'Saída antecipada sem aula ou hora', n: semHoraSaida })
    if (justIncompleta) problemas.push({ tipo: 'bloqueio', texto: 'Justificativa sem documento ou texto', n: justIncompleta })
    if (counts.risco) problemas.push({ tipo: 'aviso', texto: 'Alunos em risco de frequência', n: counts.risco })
    setModal({ problemas })
  }

  const pad = density === 'compact' ? 'py-1.5' : 'py-3'
  const avatarSize = density === 'compact' ? 'w-8 h-8 text-2xs' : 'w-10 h-10 text-xs'
  const total = roster.length
  const pct = (n) => (total ? (n / total) * 100 : 0)

  return (
    <PageContainer size="padrao" className="space-y-4 [&_*]:scroll-mb-[var(--chamada-aviso,0)]" style={avisoEspaco ? { '--chamada-aviso': `${avisoEspaco}px` } : undefined}>
      <PageHeader title="Chamada" helpTopic="chamada" helpClassName={TOUCH_SQUARE} subtitle={`Presença por aula · ${courseName || activeCourseId} · ${className}${groupId && groupLabel ? ` · ${groupOptionLabel(groupLabel)}` : ''}`}>
        {/* Exportar e o diário do mês são por período: aparecem também em dia sem aula
            (sábado, feriado). O diário aparece também na turma sem alunos (o conteúdo). */}
        {className && (
          <div className="flex flex-wrap gap-2">
            {roster.length > 0 && <Button size="sm" variant="secondary" icon={Download} onClick={() => setExportRange(monthRange(date))}>Exportar CSV</Button>}
            <Button size="sm" variant="secondary" icon={BookOpen} onClick={() => setDiarioMes({ month: (date || '').slice(0, 7), disciplinaId: '' })}>Diário do mês</Button>
            {roster.length > 0 && <Button size="sm" variant="secondary" icon={Printer} onClick={() => setComunicado({ ...monthOf(date), motivo: 'faltas' })}>Comunicado aos responsáveis</Button>}
            {!readOnly && roster.length > 0 && grade.length > 0 && <Button size="sm" icon={ClipboardCheck} loading={saving} onClick={abrirConclusao}>Concluir chamada</Button>}
          </div>
        )}
      </PageHeader>

      <div className={`grid grid-cols-1 gap-3 ${classGroups.length > 0 || groupId ? 'sm:grid-cols-3 max-w-3xl' : 'sm:grid-cols-2 max-w-xl'}`}>
        <div className="flex flex-col gap-1.5"><span className="text-sm font-medium text-text">Turma</span><div className="h-[38px] rounded-md border border-border bg-surface-2 px-3 py-2 text-sm font-semibold text-text">{className}</div></div>
        {(classGroups.length > 0 || groupId) && (
          <Select label="Chamada de" value={groupId} onChange={(e) => { if (dirty && !readOnly) salvar(false); chooseGroup(e.target.value) }}>
            <option value="">Toda a turma</option>
            {classGroups.map((group) => <option key={group.id} value={group.id}>{groupOptionLabel(group)}</option>)}
            {groupId && !classGroups.some((group) => group.id === groupId) && <option value={groupId}>{groupLabel ? groupOptionLabel(groupLabel) : 'Grupo'}</option>}
          </Select>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="attendance-date" className="text-sm font-medium text-text">Data</label>
          <input id="attendance-date" type="date" value={date} onChange={(e) => { datePickedRef.current = true; setDate(e.target.value) }} className="h-[38px] px-3 rounded-md bg-surface border border-border text-text text-sm" />
        </div>
      </div>

      {!className ? (
        <div className="bg-surface border border-border rounded-xl p-6"><EmptyState icon={Users} title="Selecione uma turma" description="Escolha a turma e a data para fazer a chamada." /></div>
      ) : (
        <PageState loading={loading} error={error} onRetry={() => load()}>
          {roster.length === 0 ? (
            // Turma (ou grupo) sem alunos: sem chamada, mas o conteúdo das aulas do dia já
            // pode ser registrado (o diário é da turma; turma nova, antes das matrículas).
            <div className="space-y-4">
              <div className="bg-surface border border-border rounded-xl p-6">{groupId
                ? <EmptyState icon={Users} title="Grupo sem alunos" description="Nenhum aluno ativo da turma está neste grupo. Escolha Toda a turma ou ajuste o grupo em Alunos › Grupos." />
                : <EmptyState icon={Users} title="Turma sem alunos" description="Nenhum aluno matriculado nesta turma." />}</div>
              {loadedKey === viewKey && (
                <ChamadaDiario courseId={activeCourseId} className={className} date={date} readOnly={readOnly} accountEmail={auth?.email || ''} mesmoAssim={!!semAula && mesmoAssim} />
              )}
            </div>
          ) : grade.length === 0 && semAula ? (
            // Dia sem aula (B3 e B7 / P2-S6, FUN-15): a faixa diz por quê, sem a grade; no
            // celular o texto quebra e o botão ocupa a largura toda.
            <div className="space-y-4">
              <div role="status" className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <CalendarOff size={20} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-[0.9375rem] font-semibold text-text">{semAula.naoLetivo ? `Não há aula neste dia: ${semAula.naoLetivo.nome}` : 'Fora do período letivo da turma'}</h3>
                    <p className="text-sm text-muted">{semAulaDetalhe(semAula)}</p>
                    <p className="text-sm text-muted">A chamada não é cobrada e a presença automática do acesso não conta na frequência.{semAula.temGrade && !readOnly ? ' Se houve aula (reposição), faça a chamada mesmo assim: ela conta normalmente.' : ''}</p>
                  </div>
                </div>
                {semAula.temGrade && !readOnly && <Button className="w-full sm:w-auto" onClick={fazerMesmoAssim}>Fazer a chamada mesmo assim</Button>}
              </div>
              {/* Conteúdo gravado antes de o dia virar dia sem aula (o feriado cadastrado
                  depois): continua visível e alterável aqui, marcado "fora da grade deste
                  dia". Sem conteúdo gravado, o servidor não manda aula e o bloco não aparece. */}
              {loadedKey === viewKey && (
                <ChamadaDiario courseId={activeCourseId} className={className} date={date} readOnly={readOnly} accountEmail={auth?.email || ''} />
              )}
            </div>
          ) : grade.length === 0 ? (
            <div className="space-y-4">
              <div className="bg-surface border border-border rounded-xl p-6"><EmptyState icon={Clock} title="Sem aulas neste dia" description="Esta turma não tem grade horária configurada para este dia da semana. Configure a grade em Cursos e turmas, ou escolha outra data." /></div>
              {/* Conteúdo gravado antes de a grade mudar: continua visível, fora da grade. */}
              {loadedKey === viewKey && (
                <ChamadaDiario courseId={activeCourseId} className={className} date={date} readOnly={readOnly} accountEmail={auth?.email || ''} />
              )}
            </div>
          ) : (
            <>
              {semAula && (
                <div role="status" className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning-soft px-4 py-2 text-sm text-text">
                  <CalendarOff size={16} className="shrink-0 text-warning" />
                  <span>{semAula.naoLetivo ? `${semAula.naoLetivo.nome} (${String(semAula.naoLetivo.tipoRotulo || 'dia sem aula').toLowerCase()})` : ['Fora do período letivo', semAula.periodo?.nome].filter(Boolean).join(' ')}: chamada lançada mesmo assim, que conta na frequência.</span>
                </div>
              )}
              {readOnly && (
                <div role="status" className="rounded-xl border border-info/40 bg-info-soft px-4 py-2 text-sm text-text">
                  {roster.some((s) => s.salvo)
                    ? 'Sua conta é só de consulta: a chamada aparece como foi salva, sem alterar.'
                    : 'Sua conta é só de consulta. A chamada deste dia ainda não foi salva: as marcações abaixo são o padrão da tela, não um registro.'}
                </div>
              )}
              {/* Chamada concluída com falta (B19 / P5-S8, FUN-11): quantos faltaram e o
                  atalho para avisar os responsáveis. Some sem falta no dia. */}
              {loadedKey === viewKey && roster.some((s) => s.concluida) && (
                <ChamadaGuardianBand courseId={activeCourseId} studentClass={className} date={date} refreshKey={guardianBandKey} readOnly={readOnly}
                  onNotified={(byEmail) => setGuardianNotified({ key: viewKey, byEmail })} />
              )}
              {/* Barra de progresso + autosave */}
              <section className="sticky top-2 z-30 bg-surface-glass backdrop-blur border border-border rounded-xl shadow-sm p-3 flex flex-wrap items-center gap-4">
                <div className="flex-1 min-w-[240px]">
                  <div className="flex items-baseline justify-between mb-1.5 text-xs">
                    <span className="text-muted font-medium">Progresso da chamada</span>
                    {readOnly
                      ? <span className="text-muted font-semibold">só consulta</span>
                      : <span className={counts.invalid ? 'text-danger font-semibold' : 'text-success font-semibold'}>
                          {counts.invalid ? `${counts.invalid} com pendência` : 'pronto para concluir'}
                        </span>}
                  </div>
                  <div className="h-2 rounded-full bg-surface-2 overflow-hidden flex" role="img" aria-label={`${counts.p} presentes, ${counts.a} atrasados, ${counts.f} faltas, ${counts.j} justificados`}>
                    <span className="bg-success h-full" style={{ width: `${pct(counts.p)}%` }} />
                    <span className="bg-warning h-full" style={{ width: `${pct(counts.a)}%` }} />
                    <span className="bg-danger h-full" style={{ width: `${pct(counts.f)}%` }} />
                    <span className="bg-info h-full" style={{ width: `${pct(counts.j)}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {saving ? (
                    <span className="inline-flex items-center gap-1.5 text-muted"><Loader2 size={13} className="animate-spin" /> Salvando…</span>
                  ) : dirty ? (
                    <span className="inline-flex items-center gap-1.5 text-warning font-semibold"><span className="w-2 h-2 rounded-full bg-warning" /> Alterações não salvas</span>
                  ) : savedAt === 'automatica' ? (
                    <span className="inline-flex items-center gap-1.5 text-info font-semibold"><Wifi size={13} /> Só presença automática: confira e conclua</span>
                  ) : savedAt ? (
                    <span className="inline-flex items-center gap-1.5 text-success font-semibold"><Check size={13} /> {savedAt === 'carregado' ? 'Rascunho salvo' : `Salvo ${savedAt}`}</span>
                  ) : null}
                </div>
              </section>

              {/* Legenda */}
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted px-1">
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-success" />{counts.p} presentes</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-warning" />{counts.a} atrasados</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-danger" />{counts.f} ausentes</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-info" />{counts.j} justificados</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-early" />{counts.early} saíram cedo</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm bg-danger" />{counts.risco} em risco</span>
              </div>

              {/* Aulas do dia */}
              <div className="flex flex-wrap gap-2 items-center text-xs">
                <span className="text-subtle">Aulas do dia:</span>
                {grade.map((a) => (
                  <span key={a.ordem} className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 border border-border px-2.5 py-1 text-text">
                    <b>{a.ordem}ª</b>{a.inicio && <span className="text-subtle tabular-nums">{a.inicio}</span>}{a.disciplinaNome && <span>· {a.disciplinaNome}</span>}
                  </span>
                ))}
              </div>

              {/* Ferramentas */}
              <div className="flex flex-wrap gap-2 items-center bg-surface-2 border border-border rounded-xl p-2.5">
                <div className="flex items-center gap-2 bg-surface border border-border rounded-md px-2.5 h-9 flex-1 min-w-[170px] max-w-[260px]">
                  <Search size={14} className="text-subtle shrink-0" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar aluno…" aria-label="Buscar aluno" className="bg-transparent border-none text-sm text-text w-full" />
                </div>
                <SegmentedControl label="Filtro da lista" size="sm" options={FILTROS} value={filtro} onChange={setFiltro} />
                <div className="ml-auto flex flex-wrap gap-2 items-center">
                  <SegmentedControl label="Densidade da lista" size="sm" options={DENSIDADES} value={density} onChange={setDensity} />
                  {!readOnly && <Button size="sm" variant="ghost" icon={Check} data-chamada-todos="" onClick={() => marcarTodos('p')}>Todos presente</Button>}
                </div>
              </div>

              {/* Atalhos de teclado (C8): a chave e a legenda ficam logo acima da lista. */}
              {!readOnly && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-muted">
                <Switch id="chamada-atalhos" checked={atalhos} onChange={(ligar) => setPref(CHAMADA_ATALHOS_PREF, ligar === true)} label="Atalhos de teclado" />
                {atalhos ? <p className="flex flex-wrap gap-x-4 gap-y-1"><span>Com um aluno da lista em foco:</span>
                  <span><Kbd>↑</Kbd><Kbd>↓</Kbd> outro aluno</span><span><Kbd>P</Kbd> presente</span><span><Kbd>A</Kbd> atrasado</span>
                  <span><Kbd>F</Kbd> falta</span><span><Kbd>J</Kbd> justificado</span><span><Kbd>S</Kbd> saiu cedo</span>
                  <span><Kbd>1</Kbd>{grade.length > 1 && <>–<Kbd>{Math.min(9, grade.length)}</Kbd></>} aula</span><span><Kbd>N</Kbd> observação</span></p>
                  : <p>Desligados: as teclas não mudam a chamada.</p>}
              </div>}
              {/* Lista (só consulta: tudo desabilitado dentro do fieldset) */}
              <fieldset disabled={readOnly} aria-label={readOnly ? 'Chamada (só consulta)' : undefined} className="m-0 min-w-0 border-0 p-0">
              <div {...teclado.listaProps} role="group" aria-label="Alunos da chamada" aria-describedby={visible.length === 0 ? 'chamada-lista-vazia' : undefined} className="bg-surface border border-border rounded-xl divide-y divide-border">
                {visible.map((s, idx) => {
                  const u = ui[s.email] || {}
                  const invalid = isInvalid(u)
                  return (
                    <div key={s.email} {...teclado.linhaProps(idx)} role="group" aria-label={descreverLinha(dispName(s), u)}
                      className={`px-3 ${pad} flex flex-col gap-2 scroll-mt-28 focus-within:bg-info-soft focus-visible:-outline-offset-2 ${invalid ? 'shadow-[inset_3px_0_0_var(--danger)]' : ''}`}>
                      <div className="flex flex-wrap items-center gap-3">
                        <span className={`${avatarSize} rounded-full bg-primary-soft text-primary grid place-items-center font-semibold shrink-0`}>{(dispName(s)[0] || '?').toUpperCase()}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-text truncate flex items-center gap-2">
                            {dispName(s)}
                            <span className={`text-2xs font-bold px-2 py-0.5 rounded-full tabular-nums ${freqTone(s.frequencia)}`} title={`${s.faltasAcumuladas || 0} faltas acumuladas`}>
                              {s.frequencia == null ? '—' : `${s.frequencia}%`}
                            </span>
                            {!s.salvo && <span className="text-xs text-subtle">· não salvo</span>}
                          </p>
                          <div className="flex flex-wrap gap-1.5 mt-1">
                            {u.st === 'a' && (u.arrOrdem || u.arrHora) && <Tag tone="warning" Icon={Clock}>chegou {u.arrOrdem ? `${u.arrOrdem}ª aula` : ''}{u.arrOrdem && u.arrHora ? ' · ' : ''}{u.arrHora}</Tag>}
                            {u.early && (u.lvOrdem || u.lvHora) && <Tag tone="early" Icon={LogOut}>saiu {u.lvOrdem ? `${u.lvOrdem}ª aula` : ''}{u.lvOrdem && u.lvHora ? ' · ' : ''}{u.lvHora}</Tag>}
                            {arrMissing(u) && <Tag tone="danger" Icon={AlertTriangle}>falta a hora da chegada</Tag>}
                            {lvMissing(u) && <Tag tone="danger" Icon={AlertTriangle}>falta a hora da saída</Tag>}
                            {jMissing(u) && <Tag tone="danger" Icon={AlertTriangle}>justificativa incompleta</Tag>}
                            {notifiedNow[s.email] && (
                              <span title={`Responsável avisado das faltas deste dia${notifiedNow[s.email].canalTexto ? ` por ${notifiedNow[s.email].canalTexto}` : ''}.`}>
                                <Tag tone="success" Icon={UserCheck}>avisado</Tag>
                              </span>
                            )}
                            {u.st === 'j' && u.just?.arquivoNome && <Tag tone="info" Icon={Paperclip}>{u.just.arquivoNome}{u.just.abonado ? ' · abona' : ' · não abona'}</Tag>}
                            {s.origin === 'login' && (
                              <span title="Registro criado pelo acesso do aluno ao sistema. Confira antes de concluir a chamada.">
                                <Tag tone="info" Icon={Wifi}>Automática{s.acessoAutomatico?.hora ? ` · acesso às ${s.acessoAutomatico.hora}` : ''}{s.acessoAutomatico?.ip ? ` · IP ${s.acessoAutomatico.ip}` : ''}</Tag>
                              </span>
                            )}
                            {s.origin !== 'login' && s.acessoAutomatico && (
                              <span title={`O aluno entrou no sistema neste dia${s.acessoAutomatico.ip ? ` (IP ${s.acessoAutomatico.ip})` : ''}. A chamada substituiu a presença automática.`}>
                                <Tag tone="info" Icon={Wifi}>Entrou no sistema{s.acessoAutomatico.hora ? ` às ${s.acessoAutomatico.hora}` : ''}</Tag>
                              </span>
                            )}
                            {s.encerrado && (
                              <span title="Cadastro encerrado: só aparece na chamada de uma data em que já tem registro ou que é anterior ao desligamento.">
                                <Tag tone="warning" Icon={UserX}>{s.situacao || 'Cadastro encerrado'}</Tag>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {u.st !== 'j' && (
                            <button type="button" title="Observação" aria-label={`Observação sobre ${dispName(s)}`} aria-expanded={!!u.showNota} onClick={() => patch(s.email, { showNota: !u.showNota })}
                              className={`w-9 h-9 rounded-md border grid place-items-center transition ${u.showNota || u.nota ? 'bg-info-soft text-info border-info/40' : 'border-border text-subtle hover:text-text'}`}>
                              <PencilLine size={14} />
                            </button>
                          )}
                          <button type="button" disabled={u.st === 'f' || u.st === 'j'} aria-pressed={!!u.early} onClick={() => aplicar(s, { tipo: 'saiuCedo' })} title="Saiu mais cedo"
                            className={`h-9 px-3 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 transition disabled:opacity-35 disabled:cursor-not-allowed ${u.early ? 'bg-early-soft text-early border-early/40' : 'border-dashed border-border text-subtle hover:text-text'}`}>
                            <LogOut size={13} /> Saiu cedo
                          </button>
                          <div className="flex gap-1 bg-surface-2 border border-border rounded-lg p-1" role="radiogroup" aria-label={`Status de ${dispName(s)}`}>
                            {STATUS.map((st) => (
                              <button key={st.key} type="button" role="radio" aria-checked={u.st === st.key} onClick={() => aplicar(s, { tipo: 'status', st: st.key })} title={st.label}
                                className={`h-8 px-2.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 transition ${u.st === st.key ? st.cls : 'border-transparent text-subtle hover:text-text'}`}>
                                <st.Icon size={13} /><span className="hidden lg:inline">{st.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Blocos de detalhe */}
                      {(u.st === 'a' || u.early || u.st === 'j' || u.showNota) && (
                        <div className="flex flex-wrap gap-2.5 sm:pl-[52px]">
                          {u.st === 'a' && (
                            <DetailBlock tone="warning" Icon={Clock} title="Chegada (atraso)" warn={arrMissing(u) ? 'informe aula ou hora' : ''}>
                              <AulaPicker grade={grade} value={u.arrOrdem} tone="warning" label="Aula da chegada" onPick={(o) => aplicar(s, { tipo: 'aula', ordem: o, campo: 'arrOrdem' })} />
                              <span className="text-xs text-subtle">ou</span>
                              <input type="time" value={u.arrHora || ''} onChange={(e) => patch(s.email, { arrHora: e.target.value })} aria-label="Hora de chegada"
                                className="h-8 px-2 rounded-md bg-surface border border-border text-text text-xs tabular-nums" />
                            </DetailBlock>
                          )}
                          {u.early && (
                            <DetailBlock tone="early" Icon={LogOut} title="Saída antecipada" warn={lvMissing(u) ? 'informe aula ou hora' : ''}>
                              <AulaPicker grade={grade} value={u.lvOrdem} tone="early" label="Aula da saída" onPick={(o) => aplicar(s, { tipo: 'aula', ordem: o, campo: 'lvOrdem' })} />
                              <span className="text-xs text-subtle">ou</span>
                              <input type="time" value={u.lvHora || ''} onChange={(e) => patch(s.email, { lvHora: e.target.value })} aria-label="Hora de saída"
                                className="h-8 px-2 rounded-md bg-surface border border-border text-text text-xs tabular-nums" />
                            </DetailBlock>
                          )}
                          {u.st === 'j' && (
                            <div className="flex-1 min-w-[320px] rounded-lg border border-border bg-info-soft/40 p-3 flex flex-col gap-2">
                              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-info">
                                <FileText size={14} /> Justificativa de ausência
                                {jMissing(u) && <span className="normal-case tracking-normal font-semibold text-danger">— anexe o documento ou escreva a justificativa</span>}
                              </div>
                              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de justificativa">
                                {JUST_TIPOS.map((t) => (
                                  <button key={t.key} type="button" aria-pressed={u.just?.tipo === t.key} onClick={() => patch(s.email, { just: { ...(u.just || emptyJust()), tipo: t.key } })}
                                    className={`px-2.5 py-1.5 rounded-md border text-xs font-semibold transition ${u.just?.tipo === t.key ? 'bg-info-soft text-info border-info/40' : 'border-border text-muted hover:text-text'}`}>
                                    {t.label}
                                  </button>
                                ))}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {u.just?.arquivo ? (
                                  <span className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-info-soft text-info border border-info/40 font-semibold">
                                    <Paperclip size={13} />{u.just.arquivoNome || 'comprovante'}
                                    <button type="button" onClick={() => patch(s.email, { just: { ...u.just, arquivo: '', arquivoNome: '' } })} className="text-danger" aria-label="Remover anexo">×</button>
                                  </span>
                                ) : (
                                  <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-dashed border-border text-subtle hover:text-text cursor-pointer font-semibold focus-within:ring-2 focus-within:ring-focus">
                                    <Paperclip size={13} /> Anexar {EXIGE_DOC.has(u.just?.tipo) ? 'atestado/documento' : 'documento (opcional)'}
                                    <input type="file" accept=".pdf,image/*" className="sr-only" onChange={(e) => { uploadJust(s.email, e.target.files?.[0]); e.target.value = '' }} />
                                  </label>
                                )}
                                <span className="inline-flex items-center gap-1.5 text-subtle">
                                  de <input type="date" value={u.just?.de || ''} onChange={(e) => patch(s.email, { just: { ...(u.just || emptyJust()), de: e.target.value } })} className="h-8 px-2 rounded-md bg-surface border border-border text-text text-xs" aria-label="Início" />
                                  até <input type="date" value={u.just?.ate || ''} onChange={(e) => patch(s.email, { just: { ...(u.just || emptyJust()), ate: e.target.value } })} className="h-8 px-2 rounded-md bg-surface border border-border text-text text-xs" aria-label="Fim" />
                                </span>
                                <button type="button" onClick={() => patch(s.email, { just: { ...(u.just || emptyJust()), abonado: !u.just?.abonado } })}
                                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${u.just?.abonado ? 'bg-success-soft text-success border-success/40' : 'border-border text-subtle hover:text-text'}`}>
                                  {u.just?.abonado ? 'Abona falta' : 'Não abona falta'}
                                </button>
                              </div>
                              <input value={u.just?.texto || ''} onChange={(e) => patch(s.email, { just: { ...(u.just || emptyJust()), texto: e.target.value } })}
                                placeholder="Justificativa, motivo, observações…" className="h-8 px-3 rounded-md bg-surface border border-border text-text text-xs w-full" />
                            </div>
                          )}
                          {u.showNota && u.st !== 'j' && (
                            <DetailBlock tone="info" Icon={PencilLine} title="Observação">
                              <input value={u.nota || ''} onChange={(e) => patch(s.email, { nota: e.target.value })} placeholder="Motivo, observação, contexto…"
                                className="h-8 px-3 rounded-md bg-surface border border-border text-text text-xs w-full min-w-[240px]" />
                            </DetailBlock>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
                {visible.length === 0 && (
                  <div id="chamada-lista-vazia" className="p-6"><EmptyState icon={Search} title="Nenhum aluno encontrado" description="Ajuste a busca ou o filtro para ver os alunos." /></div>
                )}
              </div>
              </fieldset>

              {/* Conteúdo das aulas: o diário de classe do dia (B11, FUN-09) */}
              {loadedKey === viewKey && (
                <ChamadaDiario courseId={activeCourseId} className={className} date={date} readOnly={readOnly} accountEmail={auth?.email || ''} mesmoAssim={!!semAula && mesmoAssim} />
              )}
            </>
          )}
        </PageState>
      )}

      {/* Exportar a presença: período e curso */}
      <ConfirmDialog
        open={!!exportRange}
        onClose={() => setExportRange(null)}
        onConfirm={() => exportCsv(exportRange || {})}
        title="Exportar a presença"
        message={`Planilha da turma ${className}${courseName ? ` (${courseName})` : ''}, uma linha por aula. Escolha o período.`}
        confirmLabel="Baixar CSV"
        confirmDisabled={!exportRange?.from || !exportRange?.to}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text">De
            <input type="date" autoFocus value={exportRange?.from || ''} onChange={(e) => setExportRange((cur) => ({ ...(cur || {}), from: e.target.value }))}
              className="h-[38px] px-3 rounded-md bg-surface border border-border text-text text-sm w-full" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text">Até
            <input type="date" value={exportRange?.to || ''} onChange={(e) => setExportRange((cur) => ({ ...(cur || {}), to: e.target.value }))}
              className="h-[38px] px-3 rounded-md bg-surface border border-border text-text text-sm w-full" />
          </label>
        </div>
      </ConfirmDialog>

      {/* Diário de classe do mês: documento para imprimir ou salvar em PDF */}
      <ConfirmDialog
        open={!!diarioMes}
        onClose={() => setDiarioMes(null)}
        onConfirm={() => imprimirDiario(diarioMes || {})}
        title="Diário de classe do mês"
        message={`Documento da turma ${className}${courseName ? ` (${courseName})` : ''}: presença por aula, aulas previstas e dadas e o conteúdo de cada aula, cada disciplina nas suas folhas. Abre a caixa de impressão; para PDF, escolha "Salvar como PDF".`}
        confirmLabel="Abrir para imprimir"
        confirmDisabled={!MONTH_RE.test(diarioMes?.month || '')}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text">Mês
            <input type="month" autoFocus value={diarioMes?.month || ''} placeholder="AAAA-MM" onChange={(e) => setDiarioMes((cur) => ({ ...(cur || {}), month: e.target.value }))}
              className="h-[38px] px-3 rounded-md bg-surface border border-border text-text text-sm w-full" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium text-text">Disciplina
            <select value={diarioMes?.disciplinaId || ''} onChange={(e) => setDiarioMes((cur) => ({ ...(cur || {}), disciplinaId: e.target.value }))}
              className="h-[38px] px-3 rounded-md bg-surface border border-border text-text text-sm w-full">
              <option value="">Todas (cada disciplina em folha separada)</option>
              {disciplinas.filter((d) => d && d.id).map((d) => <option key={d.id} value={d.id}>{d.nome || d.id}</option>)}
            </select>
          </label>
        </div>
      </ConfirmDialog>

      {/* Comunicado aos responsáveis: uma folha por aluno e "Marcar como entregues" */}
      <GuardianLetterDialog
        open={!!comunicado}
        onClose={() => setComunicado(null)}
        courseId={activeCourseId}
        studentClass={className}
        courseName={courseName}
        initial={comunicado}
        readOnly={readOnly}
        onChanged={() => setGuardianRefresh((n) => n + 1)}
      />

      {/* Desfazer "Todos presente" (C8): no rodapé da janela, sem cobrir o que tem o foco e logo
          depois do botão na ordem do Tab (chamada/AvisoDesfazer.jsx). */}
      <AvisoDesfazer aberto={!!undoSnap} texto="Todos os alunos foram marcados como presente." ancora="[data-chamada-todos]"
        onDesfazer={() => fecharDesfazer(true)} onFechar={() => fecharDesfazer(false)} onEspaco={setAvisoEspaco} />
      {avisoEspaco > 0 && <div aria-hidden="true" data-chamada-espaco="" style={{ height: avisoEspaco }} />}

      {/* Concluir (C8): o Modal comum (no <body>, foco dentro e preso, Esc fecha). */}
      <Modal open={!!modal} onClose={() => setModal(null)} title="Concluir chamada?"
        footer={<><Button size="sm" variant="secondary" onClick={() => setModal(null)}>Revisar</Button>
          <Button size="sm" loading={saving} onClick={async () => { const ok = await salvar(true); if (ok) setModal(null) }}>Concluir chamada</Button></>}>
        <p className="mb-4 text-sm text-muted">{modal?.problemas.some((p) => p.tipo === 'bloqueio') ? 'Encontramos pontos que valem revisão antes de finalizar:' : 'Revise o resumo antes de finalizar.'}</p>
        {modal?.problemas.length === 0 ? (
          <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-md bg-success-soft border border-success/30 text-success text-sm font-semibold">
            <Check size={16} aria-hidden="true" /> Nenhuma pendência. Tudo certo para concluir.
          </div>
        ) : modal?.problemas.map((p, i) => (
          <div key={i} className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md border mb-2 text-sm font-semibold ${p.tipo === 'bloqueio' ? 'bg-danger-soft border-danger/30 text-danger' : 'bg-surface-2 border-border text-muted'}`}>
            {p.tipo === 'bloqueio' ? <AlertTriangle size={15} aria-hidden="true" /> : <TrendingDown size={15} aria-hidden="true" />}
            {p.texto}<span className="ml-auto tabular-nums font-bold">{p.n}</span>
          </div>
        ))}
      </Modal>
    </PageContainer>
  )
}

// --- subcomponentes ---------------------------------------------------------
const TAG_TONE = {
  warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info', early: 'bg-early-soft text-early',
  success: 'bg-success-soft text-success',
}
function Tag({ tone, Icon, children }) {
  return <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${TAG_TONE[tone]}`}><Icon size={11} />{children}</span>
}

const BLOCK_TONE = { warning: 'border-l-warning', early: 'border-l-early', info: 'border-l-info' }
const BLOCK_TEXT = { warning: 'text-warning', early: 'text-early', info: 'text-info' }
function DetailBlock({ tone, Icon, title, warn, children }) {
  return (
    <div className={`rounded-lg border border-border border-l-[3px] ${BLOCK_TONE[tone]} bg-surface-2 p-3 flex flex-col gap-2 min-w-[250px]`}>
      <div className={`flex items-center gap-2 text-2xs font-bold uppercase tracking-wide ${BLOCK_TEXT[tone]}`}>
        <Icon size={13} /> {title}
        {warn && <span className="normal-case tracking-normal font-semibold text-danger">— {warn}</span>}
      </div>
      <div className="flex flex-wrap gap-2 items-center">{children}</div>
    </div>
  )
}

// Botões da aula (chegada ou saída): o leitor de tela ouve o grupo e qual está escolhida.
function AulaPicker({ grade, value, tone, label, onPick }) {
  const on = tone === 'early' ? 'bg-early-soft text-early border-early/50' : 'bg-warning-soft text-warning border-warning/50'
  return (
    <div className="flex gap-1" role="group" aria-label={label}>
      {grade.map((g) => (
        <button key={g.ordem} type="button" aria-pressed={value === g.ordem} onClick={() => onPick(g.ordem)} title={g.disciplinaNome || `${g.ordem}ª aula`}
          className={`min-w-[34px] h-8 rounded-md border text-xs font-semibold transition ${value === g.ordem ? on : 'border-border text-muted hover:text-text'}`}>
          {g.ordem}ª
        </button>
      ))}
    </div>
  )
}

const Kbd = ({ children }) => <kbd className="bg-surface-2 border border-border rounded px-1.5 py-0.5 text-xs font-semibold text-text mx-0.5">{children}</kbd>
