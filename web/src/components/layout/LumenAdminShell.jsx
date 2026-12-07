import { Suspense } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { BookOpen } from 'lucide-react'
import { useAuth } from '../../context/AuthProvider'
import { useBranding } from '../../context/BrandingProvider'
import { AdminCourseGate } from '../../features/admin/AdminCourseGate'
import { adminNavGroups } from './adminNav'
import { ADMIN_PERMISSIONS, accountRoleLabel, canAccessAdminPermission } from '../../lib/adminPermissions'
import { LumenShell } from './LumenShell'
import { NotificationBell } from '../ui/NotificationBell'
import { useAdminNotificationOpener } from './useAdminNotificationOpener'
import { useApi } from '../../hooks/useApi'
import { PageLoading } from '../ui/PageLoading'
import { InsecureConnectionNotice } from '../ui/InsecureConnectionNotice'
import { adminMessageCount, setMessageCount, useMessageCount, useMessageCountScope } from '../../lib/messageCounter'
import { ADMIN_ERROR_DESCRIPTION, AppErrorBoundary } from '../ui/ErrorScreen'

// paletteButtonProps (fase 4, B5): a lupa da paleta "Ir para uma tela", que o AppShell monta
// (o atalho Ctrl+K e a caixa ficam lá, iguais nos dois visuais).
export function LumenAdminShell({ paletteButtonProps = null }) {
  const { auth, logout, clearActiveWorkspace } = useAuth()
  const { branding } = useBranding()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const logo = branding?.logoLightUrl || branding?.logoDarkUrl || ''
  const brandName = branding?.displayName || 'IClass'
  const workspace = auth.activeWorkspace
  const courseLabel = workspace ? `${workspace.courseName || workspace.courseId} · ${workspace.className}` : ''
  // Rótulo do papel vindo do servidor (Secretaria, Coordenação...), D18 do P4.
  const accountLabel = accountRoleLabel(auth)
  // O avatar do topo abre o menu Minha conta · Sair (UXI-07).
  const enrollmentPath = workspace?.courseId && canAccessAdminPermission(auth, ADMIN_PERMISSIONS.ENROLLMENTS_APPROVE) ? `/api/admin/enrollment-requests?courseId=${encodeURIComponent(workspace.courseId)}&studentClass=${encodeURIComponent(workspace.className)}` : null
  const enrollments = useApi(enrollmentPath, [workspace?.courseId, workspace?.className], { pollMs: 15000 })
  const openNotification = useAdminNotificationOpener()
  // Contador de Mensagens no menu: lido do sino (lib/messageCounter.js).
  const newMessages = useMessageCount()
  useMessageCountScope(`${auth.email || ''}::${workspace?.courseId || ''}::${workspace?.className || ''}`)

  return (
    <LumenShell
      // Os mesmos grupos do visual padrão (adminNav.js, fase 4, B2): dentro da turma, o menu
      // completo também traz o grupo Instituição.
      navGroups={adminNavGroups(auth, { pendingEnrollments: enrollments.data?.pendingCount || 0, newMessages })}
      brandName={brandName}
      logo={logo}
      conceptLabel={courseLabel || 'Ambiente da instituição'}
      userName={auth.name || auth.email || accountLabel}
      userDetail={accountLabel}
      accountMenu={{ accountPath: '/minha-conta', email: auth.email || '' }}
      pathname={pathname}
      contextAction={courseLabel ? {
        icon: BookOpen,
        label: courseLabel,
        title: 'Trocar curso ou turma',
        onClick: clearActiveWorkspace,
      } : null}
      // logout() devolve false quando a tela aberta segurou a saída para perguntar (A18).
      onLogout={() => { if (logout() !== false) navigate('/login') }}
      paletteButtonProps={paletteButtonProps}
      notifications={<NotificationBell buttonClassName="lumen-icon-button relative" endpoint={workspace ? `/api/admin/notifications?courseId=${encodeURIComponent(workspace.courseId)}&studentClass=${encodeURIComponent(workspace.className)}` : '/api/admin/notifications'} seenEndpoint="/api/admin/notifications/seen" onOpenItem={openNotification} onData={(data) => setMessageCount(adminMessageCount(data))} />}
    >
      {/* Painel por http em outro aparelho (SEG-03): aviso fixo, fora do key da rota. */}
      <InsecureConnectionNotice className="mb-4" />
      {/* Erro de tela só nesta página, com o menu à vista e registro no servidor (H9c). */}
      <div key={pathname} className="app-enter"><AppErrorBoundary area="admin" description={ADMIN_ERROR_DESCRIPTION}><Suspense fallback={<PageLoading />}><AdminCourseGate><Outlet /></AdminCourseGate></Suspense></AppErrorBoundary></div>
    </LumenShell>
  )
}
