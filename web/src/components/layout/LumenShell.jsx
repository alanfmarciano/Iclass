import { useMemo, useRef } from 'react'
import { NavLink } from 'react-router-dom'
import { GraduationCap, LogOut, Menu, Search, X } from 'lucide-react'
import { ThemeToggle } from '../ui/ThemeToggle'
import { cn } from '../../lib/cn'
import { ConnectionStatus } from './ConnectionStatus'
import { AccountMenu } from './AccountMenu'
import { navBadgeLabel } from '../../lib/messageCounter'
import { useShellMenu } from '../../hooks/useShellMenu'
import { MAIN_CONTENT_ID, skipToContent, useRouteFocus } from '../../hooks/useRouteFocus'

// Painel "Todos os módulos" (camada por cima da página em qualquer largura).
const LUMEN_MENU_ID = 'lumen-navigation-panel'

function initials(value = '') {
  return value
    .split(/[ @.]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'IC'
}

// Número de um item que está na barra de cima ou na de baixo (Mensagens do professor no
// modo instituição, que fica entre os 4 primeiros). Antes só o menu completo desenhava o
// número, e o "Mais" só soma os itens escondidos: o aviso não aparecia em lugar nenhum
// (revisão do C14, rodada 2).
function NavCount({ item, className }) {
  const count = Number(item.badge) || 0
  if (count <= 0) return null
  return (
    <>
      <b aria-hidden="true" className={cn(className, item.badgeTone === 'primary' ? 'bg-primary text-primary-fg' : 'bg-warning text-warning-fg')}>{count > 99 ? '99+' : count}</b>
      <span className="sr-only">{`, ${navBadgeLabel(item)}`}</span>
    </>
  )
}

export function LumenShell({
  navGroups,
  brandName = 'IClass',
  logo = '',
  conceptLabel = 'Learning OS',
  userName = '',
  userDetail = '',
  contextAction = null,
  notifications = null,
  // { accountPath, email }: o avatar vira o menu Minha conta · Sair (painel, UXI-07).
  accountMenu = null,
  pathname,
  onLogout,
  // Texto do botão de sair (a pré-visualização como aluno usa 'Sair da pré-visualização').
  logoutLabel = 'Sair',
  // Faixa acima do cabeçalho, no fluxo da página (pré-visualização como aluno, C15).
  banner = null,
  // { to, label, text, icon }: botão de busca no cabeçalho, ao lado do sino, visível
  // também no celular (Busca do aluno, C16 / P5-S2). text é o nome da tela no topo.
  searchAction = null,
  // Propriedades da lupa da paleta "Ir para uma tela" do painel (fase 4, B5; CommandPalette.jsx):
  // nome, atalho Ctrl+K (title e aria-keyshortcuts) e o clique que abre. Só o painel passa; o
  // portal do aluno tem a sua Busca (searchAction).
  paletteButtonProps = null,
  children,
}) {
  // Menu completo (fase 4, B1 = G2-S5; ACS-18): o mesmo useShellMenu das outras cascas. Ao
  // abrir, foco no primeiro link; Tab preso no painel; Esc, o X e o fundo fecham e devolvem o
  // foco ao botão que abriu (o do topo ou o "Mais"); trocar de página fecha. O conteúdo fica
  // em <main id="conteudo">, alvo do "Ir para o conteúdo", e recebe o foco no título depois
  // de trocar de página (useRouteFocus).
  const menu = useShellMenu({ pathname, panelId: LUMEN_MENU_ID })
  const menuOpen = menu.open
  const mainRef = useRef(null)
  useRouteFocus(pathname, mainRef)
  const allItems = useMemo(() => navGroups.flatMap((group) => group.items), [navGroups])
  const primaryItems = allItems.slice(0, 4)
  // Número de algum item que só está no menu completo (Mensagens, Matrículas): o botão
  // "Mais" do celular e o do menu completo no computador ganham um ponto, para o aviso não
  // ficar escondido.
  const hiddenBadge = allItems.slice(4).reduce((sum, item) => sum + (Number(item.badge) > 0 ? Number(item.badge) : 0), 0)
  const activeItem = [...allItems]
    .sort((a, b) => b.to.length - a.to.length)
    .find((item) => item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))
  // Barra de baixo estreita (F2b): quando a barra tem menos de 21,5rem por dentro (celular abaixo
  // de 360 px na fonte padrão, ou fonte maior), um atalho sai dela (continua no menu completo) e o
  // "Mais" passa a avisar o número dele. Sai o 4º, ou o 3º quando o 4º é a página aberta: a tela
  // atual nunca some da barra (em /aluno/provas, Provas continua lá e marcado). Quem decide se a
  // barra é estreita é o CSS (@container lumen-barra em lumen.css), em rem: acompanha a fonte da
  // raiz, inclusive a escala do aluno (C-MODOS).
  const narrowHiddenIndex = activeItem && primaryItems.indexOf(activeItem) === 3 ? 2 : 3
  const narrowBadge = hiddenBadge === 0 && Number(primaryItems[narrowHiddenIndex]?.badge) > 0
  // A tela aberta só está no menu completo (Chamada, Avisos... fora dos 4 atalhos da barra de
  // baixo): o "Mais" fica marcado como o item atual, só no visual (o botão não ganha
  // aria-current; o link da tela no menu completo é que tem). Antes nenhum item da barra
  // aparecia como atual nessas telas (pendência da J0, fase 4, B5). Vale para o painel e para
  // o portal do aluno, que usa esta casca no Lumen (Atividades, Caderno, Dúvidas...).
  const activeOnlyInMenu = !!activeItem && !primaryItems.includes(activeItem)
  const onSearchPage = !!(searchAction && pathname === searchAction.to)
  const activeLabel = onSearchPage ? searchAction.text : activeItem?.text

  return (
    <div className="lumen-shell app-canvas h-full text-text">
      <a className="lumen-skip-link" href={`#${MAIN_CONTENT_ID}`} onClick={skipToContent} aria-hidden={menuOpen ? 'true' : undefined} tabIndex={menuOpen ? -1 : undefined}>Ir para o conteúdo</a>

      {banner}
      <header className="lumen-topbar" aria-hidden={menuOpen ? 'true' : undefined} inert={menuOpen ? '' : undefined}>
        <div className="lumen-brand">
          {logo ? (
            <img src={logo} alt={brandName} className="lumen-brand-logo" />
          ) : (
            <span className="lumen-brand-mark" aria-hidden="true"><GraduationCap size={21} /></span>
          )}
          <span className="lumen-brand-copy">
            <strong>{brandName}</strong>
            <span>{conceptLabel}</span>
          </span>
        </div>

        <nav className="lumen-desktop-nav" aria-label="Navegação principal">
          {primaryItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => cn('lumen-nav-link', isActive && 'is-active')}
            >
              <item.icon size={17} aria-hidden="true" />
              <span>{item.text}</span>
              <NavCount item={item} className="lumen-nav-count" />
            </NavLink>
          ))}
        </nav>

        <div className="lumen-top-actions">
          {contextAction && (
            <button type="button" className="lumen-context-action" onClick={contextAction.onClick} title={contextAction.title || contextAction.label}>
              {contextAction.icon && <contextAction.icon size={16} aria-hidden="true" />}
              <span>{contextAction.label}</span>
            </button>
          )}
          {paletteButtonProps && (
            <button type="button" {...paletteButtonProps} className="lumen-icon-button">
              <Search size={19} aria-hidden="true" />
            </button>
          )}
          {searchAction && (
            <NavLink to={searchAction.to} aria-label={searchAction.label} title={searchAction.label} className={({ isActive }) => cn('lumen-icon-button lumen-search-action', isActive && 'is-active')}>
              {searchAction.icon && <searchAction.icon size={19} aria-hidden="true" />}
            </NavLink>
          )}
          {notifications}
          <ThemeToggle />
          {accountMenu ? (
            <AccountMenu
              name={userName === accountMenu.email ? '' : userName}
              email={accountMenu.email || ''}
              detail={userDetail}
              accountPath={accountMenu.accountPath}
              onLogout={onLogout}
              buttonClassName="lumen-profile text-left"
              avatarClassName="lumen-avatar"
            >
              <span className="lumen-profile-copy"><strong>{userName || 'Usuário'}</strong><span>{userDetail}</span></span>
            </AccountMenu>
          ) : (
            <div className="lumen-profile" title={userDetail || userName}>
              <span className="lumen-avatar">{initials(userName || userDetail)}</span>
              <span className="lumen-profile-copy"><strong>{userName || 'Usuário'}</strong><span>{userDetail}</span></span>
            </div>
          )}
          <button type="button" className="lumen-icon-button lumen-logout" onClick={onLogout} aria-label={logoutLabel}><LogOut size={18} /></button>
          <button
            type="button"
            className={cn('lumen-icon-button lumen-menu-trigger', menuOpen && 'is-active')}
            onClick={menu.toggleMenu}
            {...menu.triggerProps}
            aria-label={hiddenBadge > 0 ? 'Abrir todos os módulos (há novidades no menu)' : 'Abrir todos os módulos'}
          >
            <Menu size={20} />
            {hiddenBadge > 0 && <i aria-hidden="true" className="lumen-more-dot" />}
          </button>
        </div>
      </header>

      {menuOpen && (
        <div className="lumen-menu-layer">
          <button type="button" className="lumen-menu-backdrop" onClick={() => menu.closeMenu()} aria-hidden="true" tabIndex="-1" />
          <aside ref={menu.panelRef} id={LUMEN_MENU_ID} className="lumen-menu-panel" role="dialog" aria-modal="true" aria-label="Todos os módulos">
            <div className="lumen-menu-head">
              <div><span>Menu completo</span><strong>{activeLabel || conceptLabel}</strong></div>
              <button type="button" className="lumen-icon-button" onClick={() => menu.closeMenu()} aria-label="Fechar menu"><X size={20} aria-hidden="true" /></button>
            </div>
            <nav className="lumen-menu-groups" aria-label="Todos os módulos">
              {navGroups.map((group) => (
                <section key={group.label} className="lumen-menu-group" aria-labelledby={`lumen-group-${group.label.replace(/\W+/g, '-').toLowerCase()}`}>
                  <h2 id={`lumen-group-${group.label.replace(/\W+/g, '-').toLowerCase()}`}>{group.label}</h2>
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={() => menu.closeMenu({ restoreFocus: false })}
                      className={({ isActive }) => cn('lumen-menu-link', isActive && 'is-active')}
                    >
                      <span className="lumen-menu-icon"><item.icon size={17} aria-hidden="true" /></span>
                      <span>{item.text}</span>
                      {item.badge > 0 && <><span aria-hidden="true" className={cn('ml-auto rounded-full px-2 py-0.5 text-xs font-bold', item.badgeTone === 'primary' ? 'bg-primary text-primary-fg' : 'bg-warning text-warning-fg')}>{item.badge > 99 ? '99+' : item.badge}</span><span className="sr-only">{`, ${navBadgeLabel(item)}`}</span></>}
                    </NavLink>
                  ))}
                </section>
              ))}
            </nav>
            <div className="lumen-menu-footer">
              <ConnectionStatus variant="lumen" />
              <button type="button" onClick={onLogout}><LogOut size={15} /> {logoutLabel}</button>
            </div>
          </aside>
        </div>
      )}

      <main id={MAIN_CONTENT_ID} ref={mainRef} className="lumen-main" tabIndex={-1} aria-hidden={menuOpen ? 'true' : undefined} inert={menuOpen ? '' : undefined}>
        <div className="lumen-page-context" aria-hidden="true">
          <span>{conceptLabel}</span>
          <strong>{activeLabel || 'Visão geral'}</strong>
        </div>
        {children}
      </main>

      <nav className="lumen-bottom-nav" aria-label="Navegação móvel" aria-hidden={menuOpen ? 'true' : undefined} inert={menuOpen ? '' : undefined}>
        {primaryItems.map((item, index) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => cn('relative', index === narrowHiddenIndex && 'lumen-bottom-optional', isActive && 'is-active')}
          >
            <item.icon size={19} aria-hidden="true" />
            {/* shortText (adminNav.js, fase 4, B2): "Escolher curso e turma" não cabe em duas
                linhas da barra estreita de 320 px; aqui fica "Escolher turma". */}
            <span>{item.shortText || item.text}</span>
            <NavCount item={item} className="lumen-bottom-count" />
          </NavLink>
        ))}
        <button
          type="button"
          onClick={menu.openMenu}
          className={cn('relative', (menuOpen || activeOnlyInMenu) && 'is-active')}
          {...menu.triggerProps}
        >
          <Menu size={20} aria-hidden="true" />
          <span>Mais</span>
          {hiddenBadge > 0 && <><span className="sr-only"> (há novidades no menu)</span><i aria-hidden="true" className="lumen-more-dot" /></>}
          {narrowBadge && <><span className="sr-only lumen-narrow-only"> (há novidades no menu)</span><i aria-hidden="true" className="lumen-more-dot lumen-narrow-only" /></>}
        </button>
      </nav>
    </div>
  )
}
