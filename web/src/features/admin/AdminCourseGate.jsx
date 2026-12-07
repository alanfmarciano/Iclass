import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, BookOpen, Clock3, Search, Star, Users } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Card, CardBody } from '../../components/ui/Card'
import { PageState } from '../../components/ui/PageState'
import { PageLoading } from '../../components/ui/PageLoading'
import { EmptyState } from '../../components/ui/EmptyState'
import { useApi } from '../../hooks/useApi'
import { compareText, matchesSearch } from '../../lib/textSearch'
import { useAuth } from '../../context/AuthProvider'
import { usePreferences } from '../../context/PreferencesProvider'
import { isFullAdmin } from '../../lib/adminPermissions'
import { PreviewButton } from './PreviewLauncher'
import { PrimeirosPassosCard } from './dashboard/PrimeirosPassosCard'
import { PageContainer } from '../../components/layout/PageContainer'
import { isInstitutionPath, pageTitleFor } from '../../components/layout/adminNav'
import { usePageTitle } from '../../hooks/usePageTitle'

// Telas do ambiente da instituição: abrem sem curso escolhido. A lista sai do menu
// (adminNav.js, fase 4, B2): toda tela do menu da instituição entra sozinha, mais Minha
// conta (UXI-07). Antes era uma lista à mão que precisava andar junto com o menu (o
// AdminCourseGate.test confere as duas). A Ajuda (fase 3, A1) abre com ou sem curso
// escolhido; Mensagens (fase 3, C14) e Relatórios abrem nos dois modos: sem turma, a lista
// é a de todas as turmas da conta (ou da escola, para o administrador).
export { INSTITUTION_PATHS } from '../../components/layout/adminNav'

// O nome do portão é o do item do menu da instituição (fase 4, B2; UXI-13): antes o menu
// dizia "Acesso Cursos" e a página "Selecione o curso e a turma".
const GATE_TITLE = pageTitleFor('/', { inCourse: false })

function isDeleted(course) {
  return course?.deleted === true || course?.status === 'deleted' || course?.status === 'inactive' || !!course?.deletedAt
}

function contextKey(courseId, className) {
  return `${courseId}::${className}`
}

function WorkspaceCard({ item, favorite, onFavorite, onOpen, onManage, isProfessor }) {
  const { course, cls } = item
  const enabled = !!cls
  const label = enabled ? `Entrar em ${course.name}, turma ${cls.name}` : `${course.name} sem turma disponível`

  function open() {
    if (enabled) onOpen(item)
  }

  return (
    <Card
      className={`group relative h-full transition-all duration-300 ${enabled ? 'hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-[0_18px_45px_var(--primary-glow)]' : 'opacity-80'}`}
    >
      {enabled && <button type="button" aria-label={label} onClick={open} className="absolute inset-0 z-0 cursor-pointer rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" />}
      <CardBody className={`relative z-10 flex h-full flex-col gap-4 pt-5 ${enabled ? 'pointer-events-none' : ''}`}>
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><BookOpen size={19} /></span>
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold text-text">{course.name}</h3>
            <p className="mt-1 line-clamp-2 text-xs text-subtle">{course.description || 'Ambiente de aprendizagem'}</p>
          </div>
          {enabled && (
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); onFavorite(item) }}
              aria-label={favorite ? `Remover ${course.name}, ${cls.name} dos favoritos` : `Adicionar ${course.name}, ${cls.name} aos favoritos`}
              className={`pointer-events-auto relative z-20 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${favorite ? 'text-warning' : 'text-subtle hover:bg-surface-2 hover:text-warning'}`}
            >
              <Star size={19} fill={favorite ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>

        {enabled ? (
          <>
            <div className="rounded-xl border border-primary/15 bg-primary-soft px-3.5 py-3">
              <p className="text-xs font-semibold uppercase tracking-[.16em] text-primary">Turma</p>
              <div className="mt-1 flex items-center justify-between gap-3">
                <p className="truncate text-lg font-semibold text-text">{cls.name}</p>
                {cls.period && <span className="rounded-full border border-border bg-surface px-2.5 py-1 text-2xs text-muted">{cls.period}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted"><Users size={14} /><span>{cls.studentCount || 0} aluno(s)</span></div>
            <Button
              className="pointer-events-auto relative z-20 mt-auto w-full"
              icon={ArrowRight}
              onClick={(event) => { event.stopPropagation(); onOpen(item) }}
            >
              Entrar na turma
            </Button>
            {/* Ver como aluno (fase 3, C15 / P5-S6b): o portal desta turma, sem entrar nela. */}
            <PreviewButton courseId={course.id} studentClass={cls.name} courseName={course.name} variant="ghost" className="pointer-events-auto relative z-20 -mt-2 w-full" stopPropagation />
          </>
        ) : (
          <>
            <div className="rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-3">
              <p className="font-semibold text-text">Sem turma</p>
              <p className="mt-1 text-xs text-muted">Este curso ainda não possui um ambiente de turma disponível.</p>
            </div>
            {isProfessor ? (
              <p className="mt-auto text-xs text-subtle">Solicite à administração a criação da primeira turma.</p>
            ) : (
              <Button className="pointer-events-auto relative z-20 mt-auto w-full" variant="secondary" onClick={(event) => { event.stopPropagation(); onManage(course) }}>Criar turma</Button>
            )}
          </>
        )}
      </CardBody>
    </Card>
  )
}

export function AdminCourseGate({ children }) {
  const { auth, setActiveWorkspace, clearActiveWorkspace } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { pref, setPref } = usePreferences()
  const [search, setSearch] = useState('')
  const courses = useApi('/api/admin/course-summaries')
  const schools = useApi('/api/admin/schools')
  // A lista de cursos chegou de fato (fase 4, B3; UXI-08, D20 do G4): o servidor respondeu
  // com a lista. Só com ela na mão o portão pode dizer que a turma guardada sumiu. Antes,
  // com a rede caída ou o servidor reiniciando, o useApi terminava sem lista (o portão monta
  // de novo a cada troca de tela, então a lista começa vazia) e o portão tomava a falha por
  // "a turma sumiu": apagava a turma escolhida, que não voltava nem depois de recarregar, e
  // o menu passava para o da instituição. Falha é qualquer fim de carga sem lista (sem
  // conexão, tempo esgotado, erro do servidor ou resposta que não é lista).
  const coursesList = Array.isArray(courses.data) ? courses.data : null
  const listArrived = !courses.loading && !courses.error && coursesList !== null
  const listFailed = !courses.loading && !listArrived

  const activeCourses = useMemo(() => (coursesList || []).filter(course => !isDeleted(course)), [coursesList])
  const allItems = useMemo(() => activeCourses.flatMap(course => {
    const classes = Array.isArray(course.classes) ? course.classes : []
    return classes.length ? classes.map(cls => ({ course, cls, key: contextKey(course.id, cls.name) })) : [{ course, cls: null, key: `empty::${course.id}` }]
  }), [activeCourses])
  const workspace = auth.activeWorkspace
  const activeItem = workspace ? allItems.find(item => item.cls && item.course.id === workspace.courseId && item.cls.name === workspace.className) : null
  const institutionPage = isInstitutionPath(pathname)
  // Turma guardada que o portão ainda não conferiu: a lista está a caminho ou não veio (B3).
  // Nesses dois casos a turma fica e o portão não aparece.
  const workspaceUnchecked = !!workspace && !activeItem && !listArrived
  const gateVisible = !activeItem && !institutionPage && !workspaceUnchecked
  // Com o portão à vista, a aba diz "Escolher curso e turma · Escola" (a casca, que ainda vê
  // a turma guardada, diria o nome da tela pedida). Só depois que a lista de cursos chega: o
  // portão monta de novo a cada troca de tela (key do AppShell) e, enquanto a lista carrega,
  // ainda não sabe se a turma guardada vale; a aba piscava "Escolher curso e turma" antes do
  // nome de cada tela da turma (B2, ajuste 2). Sem turma guardada, a casca já dá esse título.
  usePageTitle(gateVisible && !courses.loading ? GATE_TITLE : '')

  useEffect(() => {
    // Só com a lista que chegou: carregando ou com falha, a turma guardada fica (B3).
    if (!workspace || !listArrived) return
    if (!activeItem) clearActiveWorkspace(false, { force: true })
    else {
      const canonical = {
        courseId: activeItem.course.id,
        courseName: activeItem.course.name,
        schoolId: activeItem.course.schoolId || '',
        className: activeItem.cls.name,
        period: activeItem.cls.period || '',
      }
      if (Object.keys(canonical).some(key => String(workspace[key] || '') !== String(canonical[key] || ''))) setActiveWorkspace(canonical)
    }
  }, [workspace, listArrived, activeItem, clearActiveWorkspace, setActiveWorkspace])

  if (activeItem) return children
  if (institutionPage) return children
  if (workspaceUnchecked) {
    // Lista que não veio (rede caída, servidor reiniciando ou com erro): a tela pedida, com
    // a turma guardada, o menu da turma e a faixa de conexão da casca (B3). A tela mostra o
    // erro dela e o "Tentar novamente"; na próxima troca de tela (ou ao recarregar) o portão
    // confere a turma de novo.
    if (listFailed) return children
    // Lista ainda a caminho (o portão monta de novo a cada troca de tela, pela key do
    // AppShell): "Carregando..." no lugar da página, sem o portão (B2, ajuste 2). Antes o
    // portão aparecia por um instante a cada tela da turma, e o foco do useRouteFocus passava
    // pelo h1 "Escolher curso e turma" antes do h1 da tela (o leitor de tela lia os dois). Se
    // a turma guardada não estiver na lista que chegar, aí sim aparece o portão.
    return <PageContainer size="padrao"><PageLoading /></PageContainer>
  }

  const schoolMap = new Map((schools.data || []).map(school => [school.id, school.name]))
  const favorites = pref('gate.favorites', [])
  const recent = pref('gate.recentContexts', [])

  const expandedFavoriteKeys = new Set(favorites.flatMap(value => {
    if (String(value).includes('::')) return [value]
    return allItems.filter(item => item.cls && item.course.id === value).map(item => item.key)
  }))

  // Busca sem acento e por palavras (lib/textSearch.js, CRIT-07).
  const filtered = allItems.filter(item => {
    if (!search) return true
    const schoolName = schoolMap.get(item.course.schoolId) || ''
    return matchesSearch([item.course.name, item.course.id, item.course.description, schoolName, item.cls?.name, item.cls?.period], search)
  })

  const groups = (() => {
    const map = new Map()
    filtered.forEach(item => {
      const schoolId = item.course.schoolId || 'escola_default'
      if (!map.has(schoolId)) map.set(schoolId, { id: schoolId, name: schoolMap.get(schoolId) || 'Sem escola definida', items: [] })
      map.get(schoolId).items.push(item)
    })
    return [...map.values()]
      .map(group => ({ ...group, items: group.items.sort((a, b) => compareText(a.course.name, b.course.name) || compareText(a.cls?.name, b.cls?.name)) }))
      .sort((a, b) => compareText(a.name, b.name))
  })()

  const favoriteItems = filtered.filter(item => item.cls && expandedFavoriteKeys.has(item.key))
  const recentItems = recent.map(key => filtered.find(item => item.key === key)).filter(Boolean).slice(0, 3)

  function toggleFavorite(item) {
    const normalizedFavorites = [...expandedFavoriteKeys]
    const next = expandedFavoriteKeys.has(item.key)
      ? normalizedFavorites.filter(key => key !== item.key)
      : [...normalizedFavorites, item.key]
    setPref('gate.favorites', next)
  }

  function openWorkspace(item) {
    let preservePath = false
    try {
      preservePath = sessionStorage.getItem('iclass-workspace-switch') === '1'
      sessionStorage.removeItem('iclass-workspace-switch')
    } catch {}
    setActiveWorkspace({
      courseId: item.course.id,
      courseName: item.course.name,
      schoolId: item.course.schoolId || '',
      className: item.cls.name,
      period: item.cls.period || '',
    })
    setPref('gate.recentContexts', [item.key, ...recent.filter(key => key !== item.key)].slice(0, 5))
    if (!preservePath && pathname !== '/') navigate('/')
  }

  const renderGrid = items => (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {items.map(item => (
        <WorkspaceCard
          key={item.key}
          item={item}
          favorite={expandedFavoriteKeys.has(item.key)}
          onFavorite={toggleFavorite}
          onOpen={openWorkspace}
          onManage={course => navigate(`/turmas?courseId=${encodeURIComponent(course.id)}`)}
          isProfessor={!isFullAdmin(auth)}
        />
      ))}
    </div>
  )

  return (
    <PageContainer size="padrao" className="space-y-7">
      <div>
        <h1 className="text-[2rem] font-semibold tracking-[-0.045em] text-text">{GATE_TITLE}</h1>
        <p className="mt-1.5 text-sm text-muted">Escolha o contexto em que você deseja trabalhar.</p>
      </div>

      {/* Na entrada do painel sem turma escolhida (a instalação nova cai aqui): os Primeiros
          passos e, enquanto o assistente não foi feito nem pulado, o próprio assistente (A21). */}
      {pathname === '/' && <PrimeirosPassosCard redirectWhenPending />}

      <PageState loading={courses.loading || schools.loading} error={courses.error || schools.error} onRetry={() => { courses.refetch(); schools.refetch() }}>
        <label className="relative block max-w-xl">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
          <span className="sr-only">Buscar curso ou turma</span>
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Buscar por curso, turma, período ou escola"
            className="h-11 w-full rounded-lg border border-border bg-surface pl-11 pr-4 text-sm text-text placeholder:text-subtle"
          />
        </label>

        {favoriteItems.length > 0 && (
          <section className="space-y-3" aria-labelledby="favorite-workspaces">
            <h2 id="favorite-workspaces" className="flex items-center gap-2 text-base font-semibold text-text"><Star size={17} className="text-warning" /> Favoritos</h2>
            {renderGrid(favoriteItems)}
          </section>
        )}

        {recentItems.length > 0 && (
          <section className="space-y-3" aria-labelledby="recent-workspaces">
            <h2 id="recent-workspaces" className="flex items-center gap-2 text-base font-semibold text-text"><Clock3 size={17} className="text-primary" /> Recentes</h2>
            {renderGrid(recentItems)}
          </section>
        )}

        {groups.length === 0 ? (
          <Card><CardBody className="pt-5"><EmptyState icon={BookOpen} title="Nenhum contexto encontrado" description={search ? 'Tente outro termo de busca.' : 'Não há cursos e turmas disponíveis para o seu perfil.'} /></CardBody></Card>
        ) : groups.map(group => {
          const courseCount = new Set(group.items.map(item => item.course.id)).size
          const classCount = group.items.filter(item => item.cls).length
          return (
            <section key={group.id} className="space-y-3" aria-labelledby={`school-${group.id}`}>
              <div className="flex items-center justify-between gap-3">
                <h2 id={`school-${group.id}`} className="text-base font-semibold text-text">{group.name}</h2>
                <span className="text-xs text-subtle">{courseCount} curso(s) · {classCount} turma(s)</span>
              </div>
              {renderGrid(group.items)}
            </section>
          )
        })}
      </PageState>
    </PageContainer>
  )
}
