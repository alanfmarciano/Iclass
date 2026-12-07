import { Suspense, useRef } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { AdminCourseGate } from '../../features/admin/AdminCourseGate'
import { useBranding } from '../../context/BrandingProvider'
import { LumenAdminShell } from './LumenAdminShell'
import { PageLoading } from '../ui/PageLoading'
import { InsecureConnectionNotice } from '../ui/InsecureConnectionNotice'
import { ADMIN_ERROR_DESCRIPTION, AppErrorBoundary } from '../ui/ErrorScreen'
import { MEDIA_DESKTOP, useMediaQuery } from '../../hooks/useMediaQuery'
import { useShellMenu } from '../../hooks/useShellMenu'
import { MAIN_CONTENT_ID, skipToContent, useRouteFocus } from '../../hooks/useRouteFocus'
import { usePageTitle } from '../../hooks/usePageTitle'
const CRUMBS = {
  '/calendario': ['Gestão', 'Calendário'], '/avisos': ['Gestão', 'Avisos'],
  '/': ['Visão geral', 'Dashboard'], '/provas': ['Avaliações', 'Provas'],
  '/monitor': ['Avaliações', 'Monitor Online'], '/tarefas': ['Avaliações', 'Tarefas'], '/resultados': ['Avaliações', 'Resultados'],
  '/materiais': ['Conteúdo', 'Materiais & Liberação'], '/editor': ['Conteúdo', 'Editor'],
  '/turmas': ['Gestão acadêmica', 'Cursos e turmas'], '/alunos': ['Gestão', 'Alunos'], '/matriculas': ['Visão geral', 'Matrículas'], '/admins': ['Instituição', 'Administradores'],
  '/forum': ['Gestão', 'Fórum & Dúvidas'], '/mensagens': ['Gestão', 'Mensagens'], '/relatorios': ['Gestão', 'Relatórios'], '/escolas': ['Instituição', 'Escolas'],
  '/identidade': ['Instituição', 'Identidade Visual'], '/sistema': ['Instituição', 'Sistema'], '/auditoria': ['Instituição', 'Auditoria'],
  '/lgpd': ['Instituição', 'Privacidade (LGPD)'],
  '/encerrados': ['Gestão acadêmica', 'Cadastros encerrados'],
  '/ajuda': ['Ajuda', 'Manual do IClass'],
  '/minha-conta': ['Conta', 'Minha conta'],
}
// Telas com caminho filho (/resultados/:id, /tarefas/nova, /tarefas/:id/editar) herdam a
// trilha da tela-mãe.
const CRUMB_PREFIXES = ['/resultados', '/tarefas']
export function breadcrumbFor(pathname) {
  if (CRUMBS[pathname]) return CRUMBS[pathname]
  const parent = CRUMB_PREFIXES.find((prefix) => pathname.startsWith(`${prefix}/`))
  return parent ? CRUMBS[parent] : ['IClass']
}
// Título da aba de base para a tela aberta (fase 4, B1; ACS-11): o nome da tela na trilha do
// topo. A tela com PageHeader põe o dela por cima (usePageTitle); endereço sem trilha, só a
// escola.
export function shellPageTitleFor(pathname) {
  const crumb = breadcrumbFor(pathname)
  return crumb.length > 1 ? crumb[crumb.length - 1] : ''
}
export function AppShell() {
  const { pathname } = useLocation()
  const { interfacePreset } = useBranding()
  usePageTitle(shellPageTitleFor(pathname))

  if (interfacePreset === 'lumen') return <LumenAdminShell />
  return <PremiumAdminShell pathname={pathname} />
}

// Casca do visual padrão (fase 4, B1 = G2-S5; ACS-11, ACS-18, ACS-X1). O menu lateral fica
// fixo a partir de 768 px e vira gaveta abaixo disso, acompanhando a janela sem recarregar
// (useMediaQuery): inerte só a gaveta fechada no celular. Botão Menu com aria-expanded, foco
// no primeiro link, Esc e foco preso (useShellMenu); link "Ir para o conteúdo" e foco no
// título depois de trocar de página (useRouteFocus).
function PremiumAdminShell({ pathname }) {
  const isDesktop = useMediaQuery(MEDIA_DESKTOP)
  const menu = useShellMenu({ pathname, isDesktop })
  const mainRef = useRef(null)
  useRouteFocus(pathname, mainRef)
  const breadcrumb = breadcrumbFor(pathname)
  // No celular o menu cobre a página: fecha ao escolher um destino (senão os botões da
  // página escolhida ficavam atrás dele até tocar no fundo escurecido). O foco segue para o
  // título da página nova (useRouteFocus), não volta ao botão Menu.
  const closeOnNavigate = () => menu.closeMenu({ restoreFocus: false })
  // Com a gaveta aberta, o resto da tela fica inerte (o foco e o leitor de tela ficam no menu).
  const behindDrawer = menu.open ? { inert: '', 'aria-hidden': 'true' } : {}

  return (
    <div className="app-canvas h-full flex text-text">
      <a href={`#${MAIN_CONTENT_ID}`} className="skip-link" onClick={skipToContent} {...(menu.open ? { tabIndex: -1, 'aria-hidden': 'true' } : {})}>Ir para o conteúdo</a>
      <Sidebar open={isDesktop || menu.open} panelRef={menu.panelRef} onNavigate={closeOnNavigate} />
      {menu.open && <button type="button" aria-label="Fechar menu" className="fixed inset-0 z-30 bg-black/55 backdrop-blur-sm md:hidden" onClick={() => menu.closeMenu()} />}
      <div className="flex-1 flex flex-col min-w-0" {...behindDrawer}>
        <Topbar onMenu={menu.toggleMenu} menuButtonProps={menu.triggerProps} breadcrumb={breadcrumb} />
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
