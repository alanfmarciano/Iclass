import { matchPath } from 'react-router-dom'
import { LayoutDashboard, MonitorPlay, ClipboardList, BarChart3, Unlock, PenLine, Users, UserCheck, KeyRound, MessagesSquare, Palette, Settings, Building2, School, LayoutGrid, ClipboardCheck, Megaphone, FolderOpen, CalendarDays, ScrollText, ShieldCheck, QrCode, Archive, CircleHelp, FileUp, Mail, FileBarChart, BookUser } from 'lucide-react'
import { canAccessAdminPath, isFullAdmin } from '../../lib/adminPermissions'

// Menu único do painel (fase 4, B2 = G4-S1; UXI-13; contrato C1 do G4).
//
// Antes o menu (Sidebar.jsx), a trilha do topo (CRUMBS do AppShell.jsx) e os títulos das
// páginas viviam em três lugares, e os nomes não batiam ("Administradores" no menu e
// "Contas de acesso" no título, "Avisos" e "Avisos & Comunicados", duas telas "Alunos", o
// menu "Acesso Cursos" e a página "Selecione o curso e a turma"). Agora este arquivo é a
// fonte única. A regra (decisão D2 do G4): o nome no menu é o h1 da página e é o último
// item da trilha.
//
// - adminNavGroups(auth, { pendingEnrollments, newMessages }): os grupos do menu para a conta
//   (Sidebar, visual Lumen e, no B5, a paleta Ctrl+K). Dentro de uma turma, o menu também
//   mostra o grupo "Instituição", recolhível (D3), para chegar a Escolas, Contas de acesso,
//   Sistema... sem trocar de turma. getAdminNavGroups(auth, pendentes, mensagens) é o nome
//   antigo, que o Sidebar.jsx reexporta;
// - pageTitleFor(caminho, { inCourse }): o título da tela. Tela nova do painel entra aqui
//   (no menu ou em PAGINAS_FILHAS) e o h1 dela usa pageTitleFor('/caminho'); o
//   adminNav.test.js reprova h1 diferente do menu;
// - breadcrumbFor(caminho, { inCourse, canOpen }): a trilha do topo, [{ text, to?, current? }].
//   O grupo do menu vem como texto; a tela-mãe de uma página filha (Alunos da turma na ficha
//   do aluno, Contas de acesso na conta) vem como link quando a conta pode abri-la
//   (canOpen); a tela aberta vem por último, com current (aria-current="page" na casca);
// - INSTITUTION_PATHS e isInstitutionPath(caminho): as telas que abrem sem turma escolhida
//   (as do menu da instituição, mais Minha conta). O AdminCourseGate reexporta.
//
// inCourse: há curso e turma escolhidos (auth.activeWorkspace com courseId e className). Sem
// turma, uma tela da turma mostra o portão "Escolher curso e turma" (AdminCourseGate): o
// título e a trilha são os do portão. Sem dizer, vale dentro da turma (é onde as telas da
// turma, como Avisos, chamam pageTitleFor).

// Telas do menu. text: o nome no menu, no h1 e na trilha. end: o link só fica ativo no
// caminho exato. always: aparece sem permissão própria. adminOnly: só o administrador pleno
// (contrato C2 do P4), além da permissão do caminho. foraDaCasca: abre em tela cheia, sem o
// menu nem a trilha (o h1 é o que o aluno lê no quadro, não o nome do menu). shortText: o
// rótulo na barra de baixo do Lumen no celular, onde cabem duas linhas de uma coluna estreita
// (o menu completo, o h1 e a trilha continuam com o text).
const DASHBOARD = { to: '/', icon: LayoutDashboard, text: 'Dashboard', end: true }
const ESCOLHER_TURMA = { to: '/', icon: LayoutGrid, text: 'Escolher curso e turma', shortText: 'Escolher turma', end: true, always: true }
// Endereço e QR code para projetar no quadro (H6a): abre em tela cheia, sem o menu.
const ENDERECO = { to: '/endereco', icon: QrCode, text: 'Endereço da sala', foraDaCasca: true }
// Aprovar matrícula (enrollments.approve): administrador e Secretaria.
const MATRICULAS = { to: '/matriculas', icon: UserCheck, text: 'Matrículas' }
const PROVAS = { to: '/provas', icon: ClipboardList, text: 'Provas' }
const MONITOR = { to: '/monitor', icon: MonitorPlay, text: 'Monitor Online' }
// Tarefas com envio de arquivo (fase 3, C7 / P1-e; FUN-01): page.assignments.
const TAREFAS = { to: '/tarefas', icon: FileUp, text: 'Tarefas' }
const RESULTADOS = { to: '/resultados', icon: BarChart3, text: 'Resultados' }
const MATERIAIS = { to: '/materiais', icon: Unlock, text: 'Materiais e liberação' }
const EDITOR = { to: '/editor', icon: PenLine, text: 'Editor de conteúdo' }
const BIBLIOTECA = { to: '/biblioteca', icon: FolderOpen, text: 'Biblioteca de materiais' }
// Duas telas se chamavam "Alunos" (UXI-13): a da turma e a de todos os alunos da escola.
const ALUNOS = { to: '/alunos', icon: Users, text: 'Alunos da turma' }
const CHAMADA = { to: '/chamada', icon: ClipboardCheck, text: 'Chamada' }
const AVISOS = { to: '/avisos', icon: Megaphone, text: 'Avisos' }
const CALENDARIO = { to: '/calendario', icon: CalendarDays, text: 'Calendário' }
const FORUM = { to: '/forum', icon: MessagesSquare, text: 'Fórum e dúvidas' }
// Mensagens particulares com os alunos (fase 3, C14 / P5-S7b; FUN-14): page.messages. O
// número é o de conversas com mensagem nova de aluno, lido do sino.
const MENSAGENS = { to: '/mensagens', icon: Mail, text: 'Mensagens' }
// Relatórios (fase 3, B14 / P4-S10; FUN-12): reports.view, também sem turma escolhida (a
// Secretaria e a Coordenação trabalham sem turma).
const RELATORIOS = { to: '/relatorios', icon: FileBarChart, text: 'Relatórios' }
const TURMAS = { to: '/turmas', icon: School, text: 'Cursos e turmas' }
const DIRETORIO = { to: '/diretorio', icon: BookUser, text: 'Diretório de alunos' }
const ENCERRADOS = { to: '/encerrados', icon: Archive, text: 'Cadastros encerrados', adminOnly: true }
const ESCOLAS = { to: '/escolas', icon: Building2, text: 'Escolas' }
const IDENTIDADE = { to: '/identidade', icon: Palette, text: 'Identidade visual' }
const CONTAS = { to: '/admins', icon: KeyRound, text: 'Contas de acesso' }
const SISTEMA = { to: '/sistema', icon: Settings, text: 'Sistema' }
const AUDITORIA = { to: '/auditoria', icon: ScrollText, text: 'Auditoria', adminOnly: true }
const LGPD = { to: '/lgpd', icon: ShieldCheck, text: 'Privacidade (LGPD)', adminOnly: true }
// Ajuda (fase 3, A1 / P6-S9, OPS-13): o último grupo dos dois menus, para toda conta do
// painel (sem permissão própria). /ajuda abre com ou sem curso escolhido.
const AJUDA = { to: '/ajuda', icon: CircleHelp, text: 'Ajuda', always: true }

const HELP_GROUP = { label: 'Ajuda', items: [AJUDA] }

// Id do grupo recolhível "Instituição" no menu da turma (D3). O estado aberto/fechado fica
// no navegador (INSTITUTION_GROUP_STORAGE_KEY), com try/catch: sem ele, começa fechado.
export const INSTITUTION_GROUP_ID = 'instituicao'
export const INSTITUTION_GROUP_STORAGE_KEY = 'menu.instituicaoAberto'

const COURSE_GROUPS = [
  { label: 'Visão geral', items: [DASHBOARD, ENDERECO, MATRICULAS] },
  { label: 'Avaliações', items: [PROVAS, MONITOR, TAREFAS, RESULTADOS] },
  { label: 'Conteúdo', items: [MATERIAIS, EDITOR, BIBLIOTECA] },
  // Mensagens e Relatórios ficam em Gestão, ao lado de Avisos e Fórum (fase 3, C14 e B14).
  { label: 'Gestão', items: [ALUNOS, CHAMADA, AVISOS, CALENDARIO, FORUM, MENSAGENS, RELATORIOS] },
  // As telas da instituição também dentro da turma (UXI-13): antes era preciso descobrir que
  // o botão da turma no topo levava a elas. Mensagens e Relatórios já estão em Gestão.
  { id: INSTITUTION_GROUP_ID, label: 'Instituição', collapsible: true, items: [TURMAS, DIRETORIO, ENCERRADOS, ESCOLAS, IDENTIDADE, CONTAS, SISTEMA, AUDITORIA, LGPD] },
  HELP_GROUP,
]

const INSTITUTION_GROUPS = [
  { label: 'Gestão acadêmica', items: [ESCOLHER_TURMA, TURMAS, DIRETORIO, ENCERRADOS, MENSAGENS, RELATORIOS] },
  { label: 'Instituição', items: [ESCOLAS, IDENTIDADE, CONTAS, SISTEMA, AUDITORIA, LGPD] },
  HELP_GROUP,
]

// Telas do painel fora do menu lateral (o avatar do topo abre Minha conta, UXI-07).
// semTurma: abre com ou sem turma escolhida.
const PAGES_OUTSIDE_MENU = [
  { to: '/minha-conta', text: 'Minha conta', group: 'Conta', semTurma: true },
]

// Páginas filhas: path no formato do React Router (casado inteiro, na ordem da lista: a
// mais específica antes); parent é a tela-mãe (o link da trilha), sempre um começo do path
// (pode ter parâmetros, que vêm do caminho aberto). title é o nome na trilha e no título da aba;
// newTitle, quando o parâmetro (newParam) é 'novo' ("Nova escola", "Nova conta").
// h1DoRegistro: o h1 da página é o registro aberto, não o nome da trilha, e o adminNav.test
// confere o nome fixo só nas outras. Nas telas de cadastro o h1 é o registro ou o "novo" (o
// nome da escola, da conta, do aluno, a tarefa, "Nova tarefa"); nos resultados do aluno
// (/resultados/aluno/:id) é o nome do aluno (ResultPageFrame). Só a ficha do aluno
// (/alunos/:id, AlunoDetailPage) ainda não tem h1: fica para a ficha única do A15, e até lá a
// casca põe o foco no <main> e anuncia o título (o adminNav.test cobra o h1 das outras).
export const PAGINAS_FILHAS = [
  { path: '/tarefas/nova', parent: '/tarefas', title: 'Nova tarefa', h1DoRegistro: true },
  { path: '/tarefas/:id/editar', parent: '/tarefas', title: 'Editar tarefa', h1DoRegistro: true },
  { path: '/tarefas/:id', parent: '/tarefas', title: 'Tarefa', h1DoRegistro: true },
  { path: '/resultados/correcao', parent: '/resultados', title: 'Corrigir provas' },
  { path: '/resultados/aluno/:studentId/prova/:submissionId', parent: '/resultados/aluno/:studentId', title: 'Prova corrigida' },
  { path: '/resultados/aluno/:studentId', parent: '/resultados', title: 'Resultados do aluno', h1DoRegistro: true },
  { path: '/turmas/:courseId/:className/assistente', parent: '/turmas', title: 'Assistente de horários' },
  { path: '/turmas/:courseId/:className/grupos', parent: '/turmas', title: 'Grupos' },
  { path: '/alunos/:id', parent: '/alunos', title: 'Ficha do aluno', h1DoRegistro: true },
  { path: '/diretorio/:id', parent: '/diretorio', title: 'Cadastro do aluno', newParam: 'id', newTitle: 'Novo aluno', h1DoRegistro: true },
  { path: '/admins/:email', parent: '/admins', title: 'Conta de acesso', newParam: 'email', newTitle: 'Nova conta', h1DoRegistro: true },
  { path: '/escolas/:id', parent: '/escolas', title: 'Escola', newParam: 'id', newTitle: 'Nova escola', h1DoRegistro: true },
]

// Telas que abrem sem turma escolhida: as do menu da instituição (fora o portão, '/') e as
// de fora do menu com semTurma. Antes era uma lista à mão no AdminCourseGate, que precisava
// andar junto com o menu (o /lgpd ficou de fora uma vez e caía no portão).
export const INSTITUTION_PATHS = Object.freeze([...new Set([
  ...INSTITUTION_GROUPS.flatMap((group) => group.items).map((item) => item.to).filter((to) => to !== '/'),
  ...PAGES_OUTSIDE_MENU.filter((page) => page.semTurma).map((page) => page.to),
])])

// Telas em tela cheia, fora da casca (sem portão, menu nem trilha).
const OUTSIDE_SHELL_PATHS = new Set(COURSE_GROUPS.flatMap((group) => group.items).filter((item) => item.foraDaCasca).map((item) => item.to))

// Só o caminho, sem barra no fim (o '/' fica), sem ?busca e sem #trecho.
function cleanPath(pathname) {
  const path = String(pathname || '').split(/[?#]/)[0]
  if (!path || path === '/') return '/'
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.startsWith('/') ? trimmed || '/' : `/${trimmed}`
}

export function isInstitutionPath(pathname) {
  const path = cleanPath(pathname)
  return INSTITUTION_PATHS.some((base) => path === base || path.startsWith(`${base}/`))
}

// Com turma ou sem turma (o portão aparece no lugar das telas da turma).
function groupsFor(inCourse) {
  return inCourse ? COURSE_GROUPS : INSTITUTION_GROUPS
}

export function adminNavGroups(auth, { pendingEnrollments = 0, newMessages = 0 } = {}) {
  const inCourse = !!(auth?.activeWorkspace?.courseId && auth?.activeWorkspace?.className)
  return groupsFor(inCourse)
    .map((group) => ({ ...group, items: group.items
      .filter((item) => (!item.adminOnly || isFullAdmin(auth)) && (item.always || canAccessAdminPath(auth, item.to)))
      .map((item) => {
        if (item.to === '/matriculas') return { ...item, badge: pendingEnrollments }
        if (item.to === '/mensagens') return { ...item, badge: newMessages, badgeTone: 'primary' }
        return item
      }) }))
    .filter((group) => group.items.length > 0)
}

// Nome de antes (Sidebar.jsx, LumenShell.test, AdminCourseGate.test...).
export function getAdminNavGroups(auth, pendingEnrollments = 0, newMessages = 0) {
  return adminNavGroups(auth, { pendingEnrollments, newMessages })
}

// Todas as telas do menu, sem repetir caminho com o mesmo nome (para o teste do h1 e, no
// B5, os destinos da paleta). workspace: 'turma', 'instituicao' ou os dois.
export function adminNavItems(workspace) {
  const lists = workspace === 'turma' ? [COURSE_GROUPS] : workspace === 'instituicao' ? [INSTITUTION_GROUPS] : [COURSE_GROUPS, INSTITUTION_GROUPS]
  const seen = new Set()
  const items = []
  for (const groups of lists) {
    for (const group of groups) {
      for (const item of group.items) {
        const key = `${item.to}::${item.text}`
        if (seen.has(key)) continue
        seen.add(key)
        items.push({ ...item, group: group.label, workspace: groups === COURSE_GROUPS ? 'turma' : 'instituicao' })
      }
    }
  }
  return items
}

function findInMenu(path, inCourse) {
  for (const group of groupsFor(inCourse)) {
    const item = group.items.find((entry) => entry.to === path)
    if (item) return { to: item.to, title: item.text, group: group.label }
  }
  return null
}

// A tela de um caminho do topo (sem a mãe): primeiro no menu que está à vista, depois no
// outro (uma tela da instituição aberta dentro da turma), depois as de fora do menu.
function topLevelPage(path, inCourse) {
  if (!inCourse && !isInstitutionPath(path) && !OUTSIDE_SHELL_PATHS.has(path)) {
    // Sem turma, a tela da turma mostra o portão (AdminCourseGate).
    return { to: '/', title: ESCOLHER_TURMA.text, group: INSTITUTION_GROUPS[0].label }
  }
  const found = findInMenu(path, inCourse) || findInMenu(path, !inCourse)
  if (found) return found
  const outside = PAGES_OUTSIDE_MENU.find((page) => page.to === path)
  return outside ? { to: outside.to, title: outside.text, group: outside.group } : null
}

// O caminho da tela-mãe: os primeiros segmentos do caminho aberto (a mãe é sempre um
// começo do caminho da filha; o adminNav.test confere). Assim os parâmetros ficam como
// vieram no endereço, sem codificar de novo.
function parentPathOf(path, parentPattern) {
  const count = parentPattern.split('/').filter(Boolean).length
  return `/${path.split('/').filter(Boolean).slice(0, count).join('/')}`
}

// A tela de um caminho, com a cadeia de telas-mãe (da mais alta para a aberta).
function resolvePage(pathname, inCourse) {
  const path = cleanPath(pathname)
  const top = topLevelPage(path, inCourse)
  if (top) return [{ ...top, to: path }]
  for (const child of PAGINAS_FILHAS) {
    const match = matchPath({ path: child.path, end: true }, path)
    if (!match) continue
    const isNew = child.newParam && match.params[child.newParam] === 'novo'
    const parentPath = parentPathOf(path, child.parent)
    const chain = resolvePage(parentPath, inCourse)
    if (!chain) return null
    return [...chain, { to: path, title: isNew ? child.newTitle : child.title }]
  }
  return null
}

// O título da tela no caminho (o h1, o nome no menu e o último item da trilha); '' quando o
// caminho não é uma tela do painel.
export function pageTitleFor(pathname, { inCourse = true } = {}) {
  const chain = resolvePage(pathname, inCourse)
  return chain ? chain[chain.length - 1].title : ''
}

// A trilha do topo: o grupo do menu (texto), as telas-mãe (link, quando a conta pode abrir)
// e a tela aberta (current). O grupo que tem o mesmo nome da tela ("Ajuda") não se repete.
// Caminho que não é tela do painel: trilha vazia (nunca o nome do produto, UXI-03).
export function breadcrumbFor(pathname, { inCourse = true, canOpen = () => true } = {}) {
  const chain = resolvePage(pathname, inCourse)
  if (!chain) return []
  const crumbs = []
  const group = chain[0].group
  if (group && group !== chain[0].title) crumbs.push({ text: group })
  chain.forEach((page, index) => {
    if (index === chain.length - 1) crumbs.push({ text: page.title, to: page.to, current: true })
    else if (canOpen(page.to)) crumbs.push({ text: page.title, to: page.to })
    else crumbs.push({ text: page.title })
  })
  return crumbs
}
