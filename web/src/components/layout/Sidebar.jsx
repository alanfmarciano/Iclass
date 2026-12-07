import { useEffect, useId, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, GraduationCap, Sparkles } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPermission } from '../../lib/adminPermissions'
import { useBranding } from '../../context/BrandingProvider'
import { useApi } from '../../hooks/useApi'
import { ConnectionStatus } from './ConnectionStatus'
import { navBadgeLabel, useMessageCount } from '../../lib/messageCounter'
import { SHELL_MENU_ID } from '../../hooks/useShellMenu'
import { INSTITUTION_GROUP_STORAGE_KEY, adminNavGroups } from './adminNav'

// Os itens do menu, os nomes e a trilha vêm do adminNav.js (fase 4, B2; UXI-13): o nome do
// menu é o h1 da página e é a trilha. getAdminNavGroups fica aqui com o nome de antes.
export { getAdminNavGroups } from './adminNav'

// Grupo "Instituição" recolhível do menu da turma (fase 4, B2; D3 do G4): o estado fica no
// navegador ('1' aberto, '0' fechado), com try/catch (navegador sem armazenamento, modo
// privado). Sem nada gravado, começa fechado.
function readGroupOpen() {
  try { return window.localStorage.getItem(INSTITUTION_GROUP_STORAGE_KEY) === '1' } catch { return false }
}
function writeGroupOpen(open) {
  try { window.localStorage.setItem(INSTITUTION_GROUP_STORAGE_KEY, open ? '1' : '0') } catch {}
}

function isItemActive(item, pathname) {
  return item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)
}

function NavItem({ item, onNavigate }) {
  return (
    <NavLink to={item.to} end={item.end} onClick={onNavigate}
      className={({ isActive }) => cn('group mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.8125rem] transition-all duration-300',
        isActive ? 'bg-primary-soft font-semibold text-text shadow-[inset_0_0_0_1px_var(--primary-soft)]' : 'text-muted hover:bg-surface-2 hover:text-text')}>
      {({ isActive }) => <><span className={cn('grid h-7 w-7 place-items-center rounded-lg transition-colors', isActive ? 'bg-primary text-primary-fg' : 'text-subtle group-hover:text-text')}><item.icon size={16} /></span><span className="truncate">{item.text}</span>{item.badge > 0 ? <><span aria-hidden="true" className={cn('ml-auto rounded-full px-2 py-0.5 text-xs font-bold', item.badgeTone === 'primary' ? 'bg-primary text-primary-fg' : 'bg-warning text-warning-fg')}>{item.badge > 99 ? '99+' : item.badge}</span><span className="sr-only">{`, ${navBadgeLabel(item)}`}</span></> : isActive && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary" />}</>}
    </NavLink>
  )
}

// O botão do grupo diz se está aberto (aria-expanded) e qual lista controla; fechado, os
// links ficam fora do Tab e do leitor de tela (hidden). Abrir uma tela do grupo (pelo
// endereço, pela trilha ou pelo Ctrl+K) abre o grupo, para o item atual ficar à vista.
export function CollapsibleNavGroup({ group, onNavigate }) {
  const { pathname } = useLocation()
  const listId = `menu-grupo-${useId().replace(/:/g, '')}`
  const activeInside = group.items.some((item) => isItemActive(item, pathname))
  const [open, setOpen] = useState(() => activeInside || readGroupOpen())
  useEffect(() => {
    if (activeInside) setOpen(true)
  }, [activeInside, pathname])
  function toggle() {
    setOpen((current) => {
      writeGroupOpen(!current)
      return !current
    })
  }
  return (
    <div className="mb-6">
      <button type="button" aria-expanded={open} aria-controls={listId} onClick={toggle}
        className="mb-2 flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-xs font-semibold uppercase tracking-[.18em] text-subtle transition-colors hover:bg-surface-2 hover:text-text">
        <span>{group.label}</span>
        <ChevronDown size={15} aria-hidden="true" className={cn('shrink-0 transition-transform duration-200', open && 'rotate-180')} />
      </button>
      <div id={listId} hidden={!open}>
        {group.items.map((it) => <NavItem key={it.to} item={it} onNavigate={onNavigate} />)}
      </div>
    </div>
  )
}

// Largura a partir da qual o menu lateral do painel fica fixo (lg do Tailwind; fase 4, B4 =
// G4-S2, decisão D7 do G4, UXI-06). Antes era a partir de 768 px (md): os 272 px do menu
// deixavam 496 px para a página num tablet, e as telas largas rolavam de lado. Abaixo de
// 1024 px o menu é a gaveta do botão Menu. A casca lê esta media query (useMediaQuery) e as
// classes lg: do <aside>, do fundo escurecido e do botão Menu valem para a mesma largura.
export const SIDEBAR_FIXED_QUERY = '(min-width: 1024px)'

// open: o menu está à vista e usável (fixo na lateral a partir de 1024 px, ou a gaveta aberta
// abaixo disso). Fechado, a gaveta fica fora da tela, inerte e escondida do leitor de tela; a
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
  const visibleGroups = adminNavGroups(auth, { pendingEnrollments: enrollments.data?.pendingCount || 0, newMessages })

  return (
    <aside id={SHELL_MENU_ID} ref={panelRef} aria-label="Menu principal" aria-hidden={!open ? 'true' : undefined} inert={!open ? '' : undefined} className={cn('fixed inset-y-0 left-0 z-40 flex w-[272px] shrink-0 flex-col overflow-hidden border-r border-border bg-[var(--sidebar)] backdrop-blur-2xl transition-transform duration-300 lg:static lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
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
        {visibleGroups.map((g) => g.collapsible ? <CollapsibleNavGroup key={g.label} group={g} onNavigate={onNavigate} /> : (
          <div key={g.label} className="mb-6">
            <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-[.18em] text-subtle">{g.label}</p>
            {g.items.map((it) => <NavItem key={it.to} item={it} onNavigate={onNavigate} />)}
          </div>
        ))}
      </nav>
      <div className="border-t border-border px-5 py-4">
        <div className="flex items-center gap-2 text-2xs text-subtle"><ConnectionStatus /></div>
      </div>
    </aside>
  )
}
