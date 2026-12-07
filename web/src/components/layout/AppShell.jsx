import { Suspense, useRef } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { SIDEBAR_FIXED_QUERY, Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { AdminCourseGate } from '../../features/admin/AdminCourseGate'
import { useBranding } from '../../context/BrandingProvider'
import { LumenAdminShell } from './LumenAdminShell'
import { PageLoading } from '../ui/PageLoading'
import { InsecureConnectionNotice } from '../ui/InsecureConnectionNotice'
import { ADMIN_ERROR_DESCRIPTION, AppErrorBoundary } from '../ui/ErrorScreen'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useShellMenu } from '../../hooks/useShellMenu'
import { MAIN_CONTENT_ID, skipToContent, useRouteFocus } from '../../hooks/useRouteFocus'
import { usePageTitle } from '../../hooks/usePageTitle'
import { useAuth } from '../../context/AuthProvider'
import { canAccessAdminPath } from '../../lib/adminPermissions'
import { adminNavGroups, breadcrumbFor, pageTitleFor } from './adminNav'
import { CommandPalette, useCommandPalette } from './CommandPalette'

// A trilha e o título de cada tela vêm do adminNav.js (fase 4, B2; UXI-13): o nome do menu é
// o h1 e é a trilha. Ficam reexportados daqui com os nomes de antes.
export { breadcrumbFor, pageTitleFor } from './adminNav'

// Há curso e turma escolhidos? Sem eles, as telas da turma mostram o portão "Escolher curso
// e turma" (AdminCourseGate), e a trilha e o título da aba são os dele.
function workspaceContext(auth) {
  return { inCourse: !!(auth?.activeWorkspace?.courseId && auth?.activeWorkspace?.className) }
}

export function AppShell() {
  const { pathname } = useLocation()
  const { interfacePreset } = useBranding()
  const { auth } = useAuth()
  // Título da aba de base para a tela aberta (fase 4, B1; ACS-11): o nome da tela no menu. A
  // tela com PageHeader põe o dela por cima (usePageTitle); endereço que não é tela, só a escola.
  usePageTitle(pageTitleFor(pathname, workspaceContext(auth)))
  // Paleta Ctrl+K (fase 4, B5 = G4-S3; UXI-13, contrato C15 do G4): o atalho vale nos dois
  // visuais; a lupa do topo abre também. Os destinos são os do menu da conta (adminNav.js).
  const palette = useCommandPalette({ pathname })

  return (
    <>
      {interfacePreset === 'lumen'
        ? <LumenAdminShell paletteButtonProps={palette.triggerProps} />
        : <PremiumAdminShell pathname={pathname} auth={auth} paletteButtonProps={palette.triggerProps} />}
      <CommandPalette open={palette.open} onClose={palette.closePalette} groups={adminNavGroups(auth)} />
    </>
  )
}

// Casca do visual padrão (fase 4, B1 = G2-S5; ACS-11, ACS-18, ACS-X1). O menu lateral fica
// fixo a partir de 1024 px (SIDEBAR_FIXED_QUERY; B4 = G4-S2, UXI-06: antes, a partir de 768,
// a página ficava com 496 px num tablet) e vira gaveta abaixo disso, acompanhando a janela
// sem recarregar (useMediaQuery): inerte só a gaveta fechada. Botão Menu com aria-expanded,
// foco no primeiro link, Esc e foco preso (useShellMenu); link "Ir para o conteúdo" e foco no
// título depois de trocar de página (useRouteFocus).
function PremiumAdminShell({ pathname, auth, paletteButtonProps = null }) {
  const isDesktop = useMediaQuery(SIDEBAR_FIXED_QUERY)
  const menu = useShellMenu({ pathname, isDesktop })
  const mainRef = useRef(null)
  useRouteFocus(pathname, mainRef)
  // Trilha com links (fase 4, B2; D4 do G4): a tela-mãe vira link quando a conta pode abri-la.
  const breadcrumb = breadcrumbFor(pathname, { ...workspaceContext(auth), canOpen: (to) => canAccessAdminPath(auth, to) })
  // Como gaveta, o menu cobre a página: fecha ao escolher um destino (senão os botões da
  // página escolhida ficavam atrás dele até tocar no fundo escurecido). O foco segue para o
  // título da página nova (useRouteFocus), não volta ao botão Menu.
  const closeOnNavigate = () => menu.closeMenu({ restoreFocus: false })
  // Com a gaveta aberta, o resto da tela fica inerte (o foco e o leitor de tela ficam no menu).
  const behindDrawer = menu.open ? { inert: '', 'aria-hidden': 'true' } : {}

  return (
    <div className="app-canvas h-full flex text-text">
      <a href={`#${MAIN_CONTENT_ID}`} className="skip-link" onClick={skipToContent} {...(menu.open ? { tabIndex: -1, 'aria-hidden': 'true' } : {})}>Ir para o conteúdo</a>
      <Sidebar open={isDesktop || menu.open} panelRef={menu.panelRef} onNavigate={closeOnNavigate} />
      {menu.open && <button type="button" aria-label="Fechar menu" className="fixed inset-0 z-30 bg-black/55 backdrop-blur-sm lg:hidden" onClick={() => menu.closeMenu()} />}
      <div className="flex-1 flex flex-col min-w-0" {...behindDrawer}>
        <Topbar onMenu={menu.toggleMenu} menuButtonProps={menu.triggerProps} breadcrumb={breadcrumb} paletteButtonProps={paletteButtonProps} />
        <main id={MAIN_CONTENT_ID} ref={mainRef} tabIndex={-1} className="flex-1 overflow-y-auto px-4 py-6 md:px-8 md:py-8 xl:px-10">
          {/* Painel por http em outro aparelho (SEG-03): aviso fixo, fora do key da rota. */}
          <InsecureConnectionNotice className="mb-4" />
          <div key={pathname} className="app-enter">
            {/* Tela sob demanda (lib/lazyPage.js): "Carregando..." com o menu à vista. Erro
                de tela só nesta página, com o menu à vista e registro no servidor (H9c). */}
            <AppErrorBoundary area="admin" description={ADMIN_ERROR_DESCRIPTION}><Suspense fallback={<PageLoading />}><AdminCourseGate><Outlet /></AdminCourseGate></Suspense></AppErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  )
}
