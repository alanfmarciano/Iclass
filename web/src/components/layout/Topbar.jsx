import { BookOpen, ChevronRight, LogOut, Menu } from 'lucide-react'
import { ThemeToggle } from '../ui/ThemeToggle'
import { Badge } from '../ui/Badge'
import { useAuth } from '../../context/AuthProvider'
import { NotificationBell } from '../ui/NotificationBell'
import { useAdminNotificationOpener } from './useAdminNotificationOpener'
import { AccountMenu } from './AccountMenu'
import { adminMessageCount, setMessageCount, useMessageCountScope } from '../../lib/messageCounter'
import { accountRoleLabel, isFullAdmin } from '../../lib/adminPermissions'
import { cn } from '../../lib/cn'

// menuButtonProps (fase 4, B1; ACS-18): aria-expanded e aria-controls do botão Menu, vindos do
// useShellMenu da casca.
export function Topbar({ onMenu, menuButtonProps = null, breadcrumb }) {
  const { auth, logout, clearActiveWorkspace } = useAuth()
  const workspace = auth.activeWorkspace
  const openNotification = useAdminNotificationOpener()
  const courseLabel = workspace ? `${workspace.courseName || workspace.courseId} · ${workspace.className}` : ''
  useMessageCountScope(`${auth.email || ''}::${workspace?.courseId || ''}::${workspace?.className || ''}`)

  return (
    <header className="glass-panel z-20 flex h-[72px] shrink-0 items-center gap-2 border-x-0 border-t-0 px-4 md:px-7">
      <button type="button" onClick={onMenu} {...(menuButtonProps || {})} className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-text md:hidden" aria-label="Menu"><Menu size={21} aria-hidden="true" /></button>
      {/* A trilha e o botão da turma encolhem (texto com "...") quando a fonte da raiz cresce
          (F2b, rodada 2): com a letra em rem, a 1024 px e a fonte em 125% os botões da direita
          passavam da borda e a página rolava para o lado. */}
      <nav aria-label="Trilha" className="hidden min-w-0 items-center gap-1.5 text-[0.8125rem] text-muted sm:flex">
        {breadcrumb.map((b, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1.5">
            <span className={cn('truncate', i === breadcrumb.length - 1 && 'font-semibold text-text')}>{b}</span>
            {i < breadcrumb.length - 1 && <ChevronRight size={13} className="shrink-0 text-subtle" />}
          </span>
        ))}
      </nav>
      <div className="flex-1" />
      {auth.role === 'admin' && courseLabel && (
        <button
          onClick={clearActiveWorkspace}
          className="hidden h-10 min-w-0 items-center gap-2 rounded-xl border border-primary/20 bg-primary-soft px-3 text-[0.8125rem] font-semibold text-primary transition-all duration-300 hover:border-primary/40 hover:bg-primary-soft sm:flex"
          title="Trocar curso ou turma"
        >
          <BookOpen size={15} className="shrink-0" />
          <span className="max-w-[11.25rem] truncate">{courseLabel}</span>
        </button>
      )}
      <NotificationBell
        endpoint={workspace ? `/api/admin/notifications?courseId=${encodeURIComponent(workspace.courseId)}&studentClass=${encodeURIComponent(workspace.className)}` : '/api/admin/notifications'}
        seenEndpoint="/api/admin/notifications/seen"
        onOpenItem={openNotification}
        // Contador de Mensagens no menu (Sidebar): lido do sino (lib/messageCounter.js).
        onData={(data) => setMessageCount(adminMessageCount(data))}
      />
      <ThemeToggle />
      {/* Selo do papel com o rótulo do servidor (Professor, Secretaria, Coordenação...). */}
      <Badge className="hidden lg:inline-flex" tone={isFullAdmin(auth) ? 'neutral' : 'info'}>
        {accountRoleLabel(auth)}
      </Badge>
      {/* Avatar com as iniciais do nome e o menu Minha conta · Sair (UXI-07). */}
      <AccountMenu
        name={auth.name || ''}
        email={auth.email || ''}
        detail={accountRoleLabel(auth)}
        onLogout={logout}
        buttonClassName="grid h-10 w-10 place-items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        avatarClassName="grid h-10 w-10 place-items-center rounded-xl bg-primary text-sm font-semibold text-primary-fg shadow-[0_8px_22px_var(--primary-glow)]"
      />
      <button onClick={logout} className="grid h-10 w-10 place-items-center rounded-lg text-muted transition-all duration-300 hover:bg-danger-soft hover:text-danger" aria-label="Sair"><LogOut size={17} /></button>
    </header>
  )
}
