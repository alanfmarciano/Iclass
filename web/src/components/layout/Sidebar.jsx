import { NavLink } from 'react-router-dom'
import { LayoutDashboard, MonitorPlay, ClipboardList, BarChart3, Unlock, PenLine, Users, UserCheck, KeyRound, MessagesSquare, Palette, Settings, GraduationCap, Building2, School, LayoutGrid, ClipboardCheck, Megaphone, FolderOpen, CalendarDays, Sparkles, ScrollText, ShieldCheck, QrCode, Archive, CircleHelp, FileUp, Mail, FileBarChart } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPath, canAccessAdminPermission, isFullAdmin } from '../../lib/adminPermissions'
import { useBranding } from '../../context/BrandingProvider'
import { useApi } from '../../hooks/useApi'
import { ConnectionStatus } from './ConnectionStatus'
import { navBadgeLabel, useMessageCount } from '../../lib/messageCounter'
import { SHELL_MENU_ID } from '../../hooks/useShellMenu'

// Ajuda (fase 3, A1 / P6-S9, OPS-13): o último grupo dos dois menus, para toda conta do
// painel (sem permissão própria). /ajuda abre com ou sem curso escolhido
// (AdminCourseGate INSTITUTION_PATHS).
const HELP_GROUP = { label: 'Ajuda', items: [
  { to: '/ajuda', icon: CircleHelp, text: 'Ajuda', always: true },
] }

const COURSE_GROUPS = [
  { label: 'Visão geral', items: [
    { to: '/', icon: LayoutDashboard, text: 'Dashboard', end: true },
    // Endereço e QR code para projetar no quadro (H6a): abre em tela cheia, sem o menu.
    { to: '/endereco', icon: QrCode, text: 'Endereço da sala' },
    // Aprovar matrícula (enrollments.approve): administrador e Secretaria.
    { to: '/matriculas', icon: UserCheck, text: 'Matrículas' },
  ] },
  { label: 'Avaliações', items: [
    { to: '/provas', icon: ClipboardList, text: 'Provas' },
    { to: '/monitor', icon: MonitorPlay, text: 'Monitor Online' },
    // Tarefas com envio de arquivo (fase 3, C7 / P1-e; FUN-01): page.assignments.
    { to: '/tarefas', icon: FileUp, text: 'Tarefas' },
    { to: '/resultados', icon: BarChart3, text: 'Resultados' },
  ] },
  { label: 'Conteúdo', items: [
    { to: '/materiais', icon: Unlock, text: 'Materiais & Liberação' },
    { to: '/editor', icon: PenLine, text: 'Editor de Conteúdo' },
    { to: '/biblioteca', icon: FolderOpen, text: 'Biblioteca' },
  ] },
  { label: 'Gestão', items: [
    { to: '/alunos', icon: Users, text: 'Alunos' },
    { to: '/chamada', icon: ClipboardCheck, text: 'Chamada' },
    { to: '/avisos', icon: Megaphone, text: 'Avisos' },
    { to: '/calendario', icon: CalendarDays, text: 'Calendário' },
    { to: '/forum', icon: MessagesSquare, text: 'Fórum & Dúvidas' },
    // Mensagens particulares com os alunos (fase 3, C14 / P5-S7b; FUN-14): page.messages.
    // O número é o de conversas com mensagem nova de aluno, lido do sino. O desenho dizia
    // "em Comunicação", grupo que não existe neste menu: fica em Gestão, ao lado de Avisos
    // e Fórum, sem mexer na ordem que o professor já conhece.
    { to: '/mensagens', icon: Mail, text: 'Mensagens' },
    // Relatórios (fase 3, B14 / P4-S10; FUN-12): reports.view. O desenho dizia "no grupo
    // Alunos", que não existe neste menu: fica em Gestão, depois de Mensagens, e também no
    // ambiente da instituição (a Secretaria e a Coordenação trabalham sem turma escolhida).
    { to: '/relatorios', icon: FileBarChart, text: 'Relatórios' },
  ] },
  HELP_GROUP,
]

const INSTITUTION_GROUPS = [
  { label: 'Gestão acadêmica', items: [
    { to: '/', icon: LayoutGrid, text: 'Acesso Cursos', end: true, always: true },
    { to: '/turmas', icon: School, text: 'Cursos e turmas' },
    { to: '/diretorio', icon: Users, text: 'Alunos' },
    { to: '/encerrados', icon: Archive, text: 'Cadastros encerrados', adminOnly: true },
    // Mensagens também sem turma escolhida (revisão do C14): "Todas as minhas turmas" e,
    // para o administrador, "Todas da escola" (AdminCourseGate INSTITUTION_PATHS).
    { to: '/mensagens', icon: Mail, text: 'Mensagens' },
    { to: '/relatorios', icon: FileBarChart, text: 'Relatórios' },
  ] },
  { label: 'Instituição', items: [
    { to: '/escolas', icon: Building2, text: 'Escolas' },
    { to: '/identidade', icon: Palette, text: 'Identidade Visual' },
    { to: '/admins', icon: KeyRound, text: 'Administradores' },
    { to: '/sistema', icon: Settings, text: 'Sistema' },
    { to: '/auditoria', icon: ScrollText, text: 'Auditoria', adminOnly: true },
    { to: '/lgpd', icon: ShieldCheck, text: 'Privacidade (LGPD)', adminOnly: true },
  ] },
  HELP_GROUP,
]

export function getAdminNavGroups(auth, pendingEnrollments = 0, newMessages = 0) {
  const baseGroups = auth.activeWorkspace?.courseId && auth.activeWorkspace?.className ? COURSE_GROUPS : INSTITUTION_GROUPS
  return baseGroups
    .map((group) => ({ ...group, items: group.items
      // adminOnly: só o administrador pleno (contrato C2 do P4), além da permissão do caminho.
      .filter((item) => (!item.adminOnly || isFullAdmin(auth)) && (item.always || canAccessAdminPath(auth, item.to)))
      .map((item) => {
        if (item.to === '/matriculas') return { ...item, badge: pendingEnrollments }
        if (item.to === '/mensagens') return { ...item, badge: newMessages, badgeTone: 'primary' }
        return item
      }) }))
    .filter((group) => group.items.length > 0)
}

// open: o menu está à vista e usável (fixo na lateral a partir de 768 px, ou a gaveta aberta
// no celular). Fechado, a gaveta fica fora da tela, inerte e escondida do leitor de tela; a
// casca recalcula a cada mudança de largura (fase 4, B1; ACS-X1: antes o menu ficava inerte
// depois de alargar a janela). panelRef: o useShellMenu prende o foco aqui com a gaveta aberta.
export function Sidebar({ open, onNavigate, panelRef = null }) {
  const { auth } = useAuth()
  const { branding } = useBranding()
  const logo = branding?.logoLightUrl || branding?.logoDarkUrl || ''
  const brandName = branding?.displayName || 'IClass'
  const inCourse = !!(auth.activeWorkspace?.courseId && auth.activeWorkspace?.className)
  const enrollmentPath = inCourse && canAccessAdminPermission(auth, ADMIN_PERMISSIONS.ENROLLMENTS_APPROVE) ? `/api/admin/enrollment-requests?courseId=${encodeURIComponent(auth.activeWorkspace.courseId)}&studentClass=${encodeURIComponent(auth.activeWorkspace.className)}` : null
  const enrollments = useApi(enrollmentPath, [auth.activeWorkspace?.courseId, auth.activeWorkspace?.className], { pollMs: 15000 })
  const newMessages = useMessageCount()
  const visibleGroups = getAdminNavGroups(auth, enrollments.data?.pendingCount || 0, newMessages)

  return (
    <aside id={SHELL_MENU_ID} ref={panelRef} aria-label="Menu principal" aria-hidden={!open ? 'true' : undefined} inert={!open ? '' : undefined} className={cn('fixed inset-y-0 left-0 z-40 flex w-[272px] shrink-0 flex-col overflow-hidden border-r border-border bg-[var(--sidebar)] backdrop-blur-2xl transition-transform duration-300 md:static md:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
      <div className="flex h-[72px] items-center gap-3 border-b border-border px-5">
        {logo ? <img src={logo} alt={brandName} className="h-9 max-w-[165px] object-contain" /> : (
          <>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-fg shadow-[0_10px_28px_var(--primary-glow)]"><GraduationCap size={20} /></span>
            <div className="min-w-0"><span className="block truncate font-semibold tracking-[-0.025em] text-text">{brandName}</span><span className="block text-xs font-medium uppercase tracking-[.16em] text-subtle">Learning OS</span></div>
          </>
        )}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-5">
        {!inCourse && (
          <div className="mx-1 mb-5 flex items-center gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-xs text-muted"><Sparkles size={14} className="text-primary" /><span>Ambiente da instituição</span></div>
        )}
        {visibleGroups.map((g) => (
          <div key={g.label} className="mb-6">
            <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-[.18em] text-subtle">{g.label}</p>
            {g.items.map((it) => (
              <NavLink key={it.to} to={it.to} end={it.end} onClick={onNavigate}
                className={({ isActive }) => cn('group mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.8125rem] transition-all duration-300',
                  isActive ? 'bg-primary-soft font-semibold text-text shadow-[inset_0_0_0_1px_var(--primary-soft)]' : 'text-muted hover:bg-surface-2 hover:text-text')}>
                {({ isActive }) => <><span className={cn('grid h-7 w-7 place-items-center rounded-lg transition-colors', isActive ? 'bg-primary text-primary-fg' : 'text-subtle group-hover:text-text')}><it.icon size={16} /></span><span className="truncate">{it.text}</span>{it.badge > 0 ? <><span aria-hidden="true" className={cn('ml-auto rounded-full px-2 py-0.5 text-xs font-bold', it.badgeTone === 'primary' ? 'bg-primary text-primary-fg' : 'bg-warning text-warning-fg')}>{it.badge > 99 ? '99+' : it.badge}</span><span className="sr-only">{`, ${navBadgeLabel(it)}`}</span></> : isActive && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary" />}</>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className="border-t border-border px-5 py-4">
        <div className="flex items-center gap-2 text-2xs text-subtle"><ConnectionStatus /></div>
      </div>
    </aside>
  )
}
