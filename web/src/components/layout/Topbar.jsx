import { Link } from 'react-router-dom'
import { BookOpen, ChevronRight, LogOut, Menu, Search } from 'lucide-react'
import { ThemeToggle } from '../ui/ThemeToggle'
import { Badge } from '../ui/Badge'
import { useAuth } from '../../context/AuthProvider'
import { NotificationBell } from '../ui/NotificationBell'
import { useAdminNotificationOpener } from './useAdminNotificationOpener'
import { AccountMenu } from './AccountMenu'
import { adminMessageCount, setMessageCount, useMessageCountScope } from '../../lib/messageCounter'
import { accountRoleLabel, isFullAdmin } from '../../lib/adminPermissions'
import { cn } from '../../lib/cn'

// Trilha do topo (fase 4, B2; D4 do G4, UXI-13): lista numa <nav aria-label="Trilha">, com o
// grupo do menu como texto, a tela-mãe como link (Alunos da turma na ficha do aluno) e a tela
// aberta por último, com aria-current="page" (sem link: ela já está aberta). items vem do
// breadcrumbFor do adminNav.js; aceita também o formato antigo (lista de textos). Sem itens,
// nada aparece (nunca o nome do produto). className: as classes da <nav> (a casca decide em
// que largura a trilha aparece).
// Largura (B2, ajuste 1): entre 1024 e 1279 px, com o menu lateral fixo e o botão da turma, a
// trilha de três itens ficava cortada até não dar para ler ("Insti… > Contas d… > Nova c…").
// Agora cada item aparece conforme a distância até a tela aberta (crumbVisibilityClass): a
// tela aberta e a de cima dela (a tela-mãe, ou o grupo do menu) sempre; o item antes deles (o
// grupo de uma página filha) a partir de 1280 px; os mais distantes (o grupo e a tela
// Resultados na "Prova corrigida") a partir de 1536 px. O nome inteiro de cada item fica no
// title, para o que ainda encolher (fonte maior, outro tipo de letra).
export function crumbVisibilityClass(distanceFromCurrent) {
  if (distanceFromCurrent <= 1) return 'flex'
  return distanceFromCurrent === 2 ? 'hidden xl:flex' : 'hidden 2xl:flex'
}
export function AdminBreadcrumb({ items, className }) {
  const crumbs = (Array.isArray(items) ? items : []).map((item) => (typeof item === 'string' ? { text: item } : item)).filter((item) => item && item.text)
  if (!crumbs.length) return null
  return (
    <nav aria-label="Trilha" className={className}>
      <ol className="flex min-w-0 items-center gap-1.5">
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1
          return (
            <li key={`${i}-${crumb.text}`} className={cn('min-w-0 items-center gap-1.5', crumbVisibilityClass(crumbs.length - 1 - i), last ? 'shrink' : 'shrink-[2]')}>
              {last
                ? <span aria-current="page" title={crumb.text} className="truncate font-semibold text-text">{crumb.text}</span>
                : crumb.to
                  ? <Link to={crumb.to} title={crumb.text} className="truncate rounded-md underline-offset-4 transition-colors hover:text-text hover:underline">{crumb.text}</Link>
                  : <span title={crumb.text} className="truncate">{crumb.text}</span>}
              {!last && <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-subtle" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

// menuButtonProps (fase 4, B1; ACS-18): aria-expanded e aria-controls do botão Menu, vindos do
// useShellMenu da casca.
// Topo compacto (fase 4, B4 = G4-S2; decisão D8 do G4, UXI-06): abaixo de 1024 px (lg), onde o
// menu lateral é gaveta, aparecem o botão Menu, o botão da turma (a partir de 640 px), o sino,
// o tema e o avatar; o "Sair" de ícone fica só a partir de 1024 px, e abaixo disso sai pelo
// menu da conta (avatar), que sempre tem "Sair". Antes, a 768 px com o menu fixo ao lado, o
// topo rolava de lado e empurrava o "Sair" para fora da tela.
// paletteButtonProps (fase 4, B5 = G4-S3; UXI-13): a lupa que abre a paleta "Ir para uma tela"
// (CommandPalette.jsx), com o nome, o atalho Ctrl+K no title e aria-keyshortcuts. Aparece em
// toda largura: no celular, onde não há Ctrl+K, é o jeito de buscar uma tela pelo nome.
export function Topbar({ onMenu, menuButtonProps = null, breadcrumb, paletteButtonProps = null }) {
  const { auth, logout, clearActiveWorkspace } = useAuth()
  const workspace = auth.activeWorkspace
  const openNotification = useAdminNotificationOpener()
  const courseLabel = workspace ? `${workspace.courseName || workspace.courseId} · ${workspace.className}` : ''
  useMessageCountScope(`${auth.email || ''}::${workspace?.courseId || ''}::${workspace?.className || ''}`)

  return (
    <header className="glass-panel z-20 flex h-[72px] shrink-0 items-center gap-2 border-x-0 border-t-0 px-4 md:px-7">
      <button type="button" onClick={onMenu} {...(menuButtonProps || {})} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-text lg:hidden" aria-label="Menu"><Menu size={21} aria-hidden="true" /></button>
      {/* A trilha e o botão da turma encolhem (texto com "...") quando a fonte da raiz cresce
          (F2b, rodada 2): com a letra em rem, a 1024 px e a fonte em 125% os botões da direita
          passavam da borda e a página rolava para o lado. Abaixo de 1024 px a trilha fica
          escondida e só o h1 diz onde se está (D4 do G4; B2, ajuste 1): ali ela ficava
          ilegível ("I > C. > Assistente…"). Os botões de ícone não encolhem (shrink-0). */}
      <AdminBreadcrumb items={breadcrumb} className="hidden min-w-0 text-[0.8125rem] text-muted lg:flex" />
      <div className="flex-1" />
      {paletteButtonProps && (
        <button type="button" {...paletteButtonProps} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-text">
          <Search size={18} aria-hidden="true" />
        </button>
      )}
      {/* Botão da turma: o nome do curso e da turma numa linha só, com "..." quando não cabe;
          o nome inteiro aparece passando o mouse (B4; D8 do G4). */}
      {auth.role === 'admin' && courseLabel && (
        <button
          onClick={clearActiveWorkspace}
          className="hidden h-10 min-w-0 items-center gap-2 rounded-xl border border-primary/20 bg-primary-soft px-3 text-[0.8125rem] font-semibold text-primary transition-all duration-300 hover:border-primary/40 hover:bg-primary-soft sm:flex"
          title={`Trocar curso ou turma: ${courseLabel}`}
        >
          <BookOpen size={15} className="shrink-0" aria-hidden="true" />
          {/* Entre 1024 e 1279 px, um pouco mais estreito, para a trilha caber (B2, ajuste 1). */}
          <span className="max-w-[11.25rem] truncate lg:max-w-[10rem] xl:max-w-[11.25rem]">{courseLabel}</span>
        </button>
      )}
      <NotificationBell
        endpoint={workspace ? `/api/admin/notifications?courseId=${encodeURIComponent(workspace.courseId)}&studentClass=${encodeURIComponent(workspace.className)}` : '/api/admin/notifications'}
        seenEndpoint="/api/admin/notifications/seen"
        onOpenItem={openNotification}
        // Contador de Mensagens no menu (Sidebar): lido do sino (lib/messageCounter.js).
        onData={(data) => setMessageCount(adminMessageCount(data))}
      />
      <span className="flex shrink-0"><ThemeToggle /></span>
      {/* Selo do papel com o rótulo do servidor (Professor, Secretaria, Coordenação...). A
          partir de 1280 px: entre 1024 e 1279 o espaço fica para a trilha (B2, ajuste 1); o
          papel continua no menu da conta (avatar). */}
      <Badge className="hidden xl:inline-flex" tone={isFullAdmin(auth) ? 'neutral' : 'info'}>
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
      {/* "Sair" de ícone só a partir de 1024 px (B4); abaixo, no menu da conta. */}
      <button onClick={logout} className="hidden h-10 w-10 shrink-0 place-items-center rounded-lg text-muted transition-all duration-300 hover:bg-danger-soft hover:text-danger lg:grid" aria-label="Sair"><LogOut size={17} aria-hidden="true" /></button>
    </header>
  )
}
