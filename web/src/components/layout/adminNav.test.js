import { describe, expect, it } from 'vitest'
import APP_SOURCE from '../../App.jsx?raw'
import GATE_SOURCE from '../../features/admin/AdminCourseGate.jsx?raw'
import { INSTITUTION_GROUP_ID, INSTITUTION_PATHS, PAGINAS_FILHAS, adminNavGroups, adminNavItems, breadcrumbFor, isInstitutionPath, pageTitleFor } from './adminNav'

// Menu único do painel (fase 4, B2 = G4-S1; UXI-13; contrato C1 do G4): o nome do menu é o
// h1 da página e é a trilha. Fim de linha CRLF (clone no Windows com core.autocrlf=true) é
// lido igual ao LF.
const lf = (text) => String(text).replace(/\r\n?/g, '\n')
const SOURCES = import.meta.glob(['../../features/**/*.jsx', '!../../features/**/*.test.jsx'], { query: '?raw', import: 'default', eager: true })

// Exceções até o A15 (trilha A, depois da J1): o h1 destas telas ainda não tem o nome do
// menu. O teste aceita o h1 antigo (abaixo) ou já o nome do menu (antes da J1 a trilha A pode
// trocar o texto do Editor e da Biblioteca pelo literal igual ao menu). Esta lista só
// diminui: o A15 troca os h1 por pageTitleFor e a zera.
const EXCECOES_H1 = {
  '/editor': 'Editor de Conteúdo', // EditorPage.jsx (trilha A)
  '/biblioteca': 'Biblioteca de Materiais', // BibliotecaPage.jsx (trilha A)
  '/alunos': 'Alunos', // AlunosPage.jsx ("Alunos da turma" no A15)
  '/diretorio': 'Alunos', // AlunosGlobalPage.jsx ("Diretório de alunos" no A15)
}

// Telas cujo h1 já sai do pageTitleFor (fase 4, B2). As outras usam o texto literal igual
// ao menu, que o teste também confere.
const H1_POR_PAGETITLEFOR = ['/avisos', '/escolas']

// Páginas filhas com o registro no h1 (h1DoRegistro) que ainda não desenham h1 nenhum: só a
// ficha do aluno, até a ficha única do A15 (trilha A, depois da J1). Esta lista só diminui.
const SEM_H1 = {
  '/alunos/:id': 'AlunoDetailPage.jsx', // a casca põe o foco no <main> e anuncia o título
}

// --- Leitura do App.jsx: rota do AppShell → arquivo da tela ---------------------------
const WRAPPERS = new Set(['RequireAdminPath', 'RequireAdministrator', 'RequireRole', 'Navigate', 'Suspense'])

function adminRoutes() {
  const app = lf(APP_SOURCE)
  const imports = new Map()
  for (const match of app.matchAll(/const (\w+) = lazyPage\(\(\) => import\('([^']+)'\)/g)) {
    imports.set(match[1], `../../${match[2].replace(/^\.\//, '')}.jsx`)
  }
  const lines = app.split('\n')
  const start = lines.findIndex((line) => line.includes('<AppShell />'))
  if (start < 0) throw new Error('App.jsx sem a rota do <AppShell />')
  const indent = lines[start].match(/^\s*/)[0]
  const end = lines.findIndex((line, index) => index > start && line === `${indent}</Route>`)
  if (end < 0) throw new Error('App.jsx: não achei o </Route> do AppShell')
  const routes = []
  for (const line of lines.slice(start + 1, end)) {
    const text = line.trim()
    if (!text || text.startsWith('{/*')) continue
    const match = text.match(/^<Route\s+(?:index|path="([^"]+)")\s+element=\{(.*)\}\s*\/>$/)
    // Rota escrita de outro jeito o teste não sabe ler: reprova em vez de deixar a tela de fora.
    if (!match) throw new Error(`App.jsx: rota do AppShell que o adminNav.test não sabe ler: ${text.slice(0, 80)}`)
    const names = [...match[2].matchAll(/<([A-Z]\w*)\b/g)].map((name) => name[1]).filter((name) => !WRAPPERS.has(name))
    if (names.length !== 1 || !imports.has(names[0])) throw new Error(`App.jsx: a rota ${match[1] || 'index'} do AppShell não tem uma tela de lazyPage`)
    routes.push({ path: match[1] ? `/${match[1]}` : '/', component: names[0], file: imports.get(names[0]) })
  }
  return routes
}

// --- Títulos que a tela desenha no h1 --------------------------------------------------
// title="..." ou title={...} dos cabeçalhos de página (PageHeader e os *PageFrame, que
// desenham o h1 com o title) e o conteúdo de <h1 ...>...</h1>. Texto fixo vale como está;
// pageTitleFor('/caminho') vale o título do adminNav.
function resolveExpression(expression) {
  const call = expression.trim().match(/^pageTitleFor\('([^']+)'(,\s*\{\s*inCourse:\s*(true|false)\s*\})?\)$/)
  if (!call) return null
  return pageTitleFor(call[1], call[2] ? { inCourse: call[3] === 'true' } : undefined)
}

function attributeValue(text, at) {
  const quote = text[at]
  if (quote === '"' || quote === "'") return { literal: text.slice(at + 1, text.indexOf(quote, at + 1)) }
  if (quote !== '{') return null
  let depth = 0
  for (let index = at; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}' && --depth === 0) {
      const inner = text.slice(at + 1, index).trim()
      const stringLiteral = inner.match(/^(['"`])([^'"`$]*)\1$/)
      return stringLiteral ? { literal: stringLiteral[2] } : { expression: inner }
    }
  }
  return null
}

export function h1Titles(rawSource) {
  const source = lf(rawSource)
  const found = []
  for (const tag of source.matchAll(/<(PageHeader|\w+PageFrame)\b/g)) {
    const window = source.slice(tag.index, tag.index + 600)
    const title = window.match(/\stitle=/)
    if (!title) continue
    const value = attributeValue(window, title.index + title[0].length)
    if (value) found.push(value)
  }
  for (const h1 of source.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)) {
    const inner = h1[1].trim()
    const expression = inner.match(/^\{([\s\S]*)\}$/)
    if (expression) found.push({ expression: expression[1] })
    else if (!/[{<]/.test(inner)) found.push({ literal: inner.replace(/\s+/g, ' ') })
  }
  return found.map((item) => ('literal' in item ? item.literal : resolveExpression(item.expression))).filter(Boolean)
}

// A tela desenha um h1: PageHeader ou *PageFrame com title (o h1 sai do title) ou <h1> cru.
function drawsH1(rawSource) {
  const source = lf(rawSource)
  if (/<h1\b/.test(source)) return true
  return [...source.matchAll(/<(PageHeader|\w+PageFrame)\b/g)].some((tag) => /\stitle=/.test(source.slice(tag.index, tag.index + 600)))
}

const ROUTES = adminRoutes()
function sourceOf(path) {
  const route = ROUTES.find((entry) => entry.path === path)
  if (!route) throw new Error(`adminNav: ${path} não é rota do AppShell no App.jsx`)
  const source = SOURCES[route.file]
  if (typeof source !== 'string') throw new Error(`adminNav: não achei o arquivo ${route.file} da tela ${route.component}`)
  return { ...route, source }
}

// Uma rota do App.jsx com os parâmetros preenchidos (":id" vira "id-de-teste").
const sample = (path) => path.replace(/:(\w+)/g, (_, name) => `${name}-de-teste`)

describe('[UC-NAV-001] o h1 de cada tela do menu é o nome do menu (UXI-13)', () => {
  // Telas do menu dentro da casca. O portão ('/' sem turma) tem teste próprio abaixo, e o
  // Endereço da sala abre em tela cheia, fora da casca: o h1 dele é o que o aluno lê no
  // quadro ("Entre no IClass"), não o nome do menu.
  const items = adminNavItems().filter((item) => !item.foraDaCasca && !(item.to === '/' && item.workspace === 'instituicao'))

  it('só o Endereço da sala fica fora da casca (tela cheia)', () => {
    expect(adminNavItems().filter((item) => item.foraDaCasca).map((item) => item.to)).toEqual(['/endereco'])
    expect(ROUTES.some((route) => route.path === '/endereco')).toBe(false)
  })

  it.each(items.map((item) => [item.to, item.text]))('%s: h1 "%s"', (path, text) => {
    expect(pageTitleFor(path)).toBe(text)
    const { file, source } = sourceOf(path)
    const titles = h1Titles(source)
    expect(titles.length, `${file}: o teste não achou o h1 (PageHeader title ou <h1>)`).toBeGreaterThan(0)
    const aceitos = EXCECOES_H1[path] ? [text, EXCECOES_H1[path]] : [text]
    expect(titles.some((title) => aceitos.includes(title)), `${file}: o h1 (${titles.join(' | ')}) tem de ser "${text}", o nome do menu`).toBe(true)
  })

  it('páginas filhas com nome fixo também (as outras mostram o registro aberto no h1)', () => {
    const fixas = PAGINAS_FILHAS.filter((page) => !page.h1DoRegistro)
    expect(fixas.map((page) => page.path)).toEqual(expect.arrayContaining(['/resultados/correcao', '/turmas/:courseId/:className/grupos', '/turmas/:courseId/:className/assistente']))
    for (const page of fixas) {
      const { file, source } = sourceOf(page.path)
      expect(h1Titles(source), `${file}: o h1 tem de ser "${page.title}"`).toContain(page.title)
    }
  })

  // B2, ajuste 2: o comentário do adminNav.js dizia que os resultados do aluno também não
  // tinham h1, mas têm (o nome do aluno, no ResultPageFrame). Quem não tem é só a ficha.
  it('páginas filhas com o registro no h1 desenham um h1; só a ficha do aluno ainda não, até o A15 (a lista só diminui)', () => {
    const doRegistro = PAGINAS_FILHAS.filter((page) => page.h1DoRegistro)
    expect(doRegistro.map((page) => page.path)).toEqual(expect.arrayContaining(['/resultados/aluno/:studentId', '/alunos/:id', '/diretorio/:id', '/admins/:email', '/escolas/:id', '/tarefas/:id']))
    expect(Object.keys(SEM_H1)).toEqual(['/alunos/:id'])
    for (const page of doRegistro) {
      const { file, source } = sourceOf(page.path)
      if (SEM_H1[page.path]) {
        expect(file).toContain(SEM_H1[page.path])
        continue
      }
      expect(drawsH1(source), `${file}: a página ${page.path} tem de desenhar um h1 (PageHeader title, *PageFrame title ou <h1>)`).toBe(true)
    }
    expect(drawsH1('<ResultPageFrame\n  title={student.name}\n  backLabel="Voltar">')).toBe(true)
    expect(drawsH1('<Card title="Não é h1" /><PageHeader subtitle="sem título" />')).toBe(false)
  })

  it('exceções só do Editor, da Biblioteca, de Alunos e do Diretório, até o A15 (a lista só diminui)', () => {
    expect(Object.keys(EXCECOES_H1).sort()).toEqual(['/alunos', '/biblioteca', '/diretorio', '/editor'])
    for (const path of Object.keys(EXCECOES_H1)) expect(items.map((item) => item.to)).toContain(path)
  })

  it('Avisos e Escolas desenham o h1 pelo pageTitleFor ("Avisos", "Escolas")', () => {
    for (const path of H1_POR_PAGETITLEFOR) {
      const { file, source } = sourceOf(path)
      expect(lf(source), file).toContain(`title={pageTitleFor('${path}')}`)
    }
    expect(pageTitleFor('/avisos')).toBe('Avisos')
    expect(pageTitleFor('/escolas')).toBe('Escolas')
  })

  it('o portão de curso e turma tem o nome do item do menu da instituição', () => {
    const gate = adminNavItems('instituicao').find((item) => item.to === '/')
    expect(gate.text).toBe('Escolher curso e turma')
    expect(pageTitleFor('/', { inCourse: false })).toBe(gate.text)
    expect(lf(GATE_SOURCE)).toContain("const GATE_TITLE = pageTitleFor('/', { inCourse: false })")
    expect(lf(GATE_SOURCE)).toMatch(/<h1\b[^>]*>\{GATE_TITLE\}<\/h1>/)
  })

  it('a leitura dos títulos acha texto fixo, pageTitleFor e o h1 cru, e não confunde com outro texto', () => {
    const fonte = [
      '<PageHeader title="Contas de acesso" subtitle="x" />',
      "<PageHeader\n  title={pageTitleFor('/avisos')}\n  subtitle={`a ${b}`}>",
      '<ResultPageFrame title="Prova corrigida" backLabel="Voltar" />',
      '<h1 className="text-2xl">Cursos e turmas</h1>',
      '<h1 className="x">{GATE}</h1>',
      '<Card title="Não é título" />',
    ].join('\n')
    expect(h1Titles(fonte)).toEqual(['Contas de acesso', 'Avisos', 'Prova corrigida', 'Cursos e turmas'])
    expect(h1Titles('<PageHeader title="Avisos & Comunicados" />')).not.toContain(pageTitleFor('/avisos'))
  })

  it('nenhum nome de menu se repete em telas diferentes (eram duas "Alunos") nem usa "&"', () => {
    const byText = new Map()
    for (const item of adminNavItems()) {
      if (!byText.has(item.text)) byText.set(item.text, new Set())
      byText.get(item.text).add(item.to)
    }
    for (const [text, paths] of byText) {
      expect(paths.size, `"${text}" aparece em ${[...paths].join(' e ')}`).toBe(1)
      expect(text).not.toMatch(/&/)
    }
    const texts = adminNavItems().map((item) => item.text)
    expect(texts).toEqual(expect.arrayContaining(['Materiais e liberação', 'Editor de conteúdo', 'Biblioteca de materiais', 'Alunos da turma', 'Diretório de alunos', 'Avisos', 'Fórum e dúvidas', 'Contas de acesso', 'Escolas', 'Identidade visual', 'Escolher curso e turma', 'Dashboard', 'Monitor Online']))
    expect(texts).not.toEqual(expect.arrayContaining(['Acesso Cursos']))
    expect(texts).not.toContain('Administradores')
    expect(texts).not.toContain('Alunos')
  })
})

describe('[UC-NAV-002] trilha de todas as telas do painel, sem cair no nome do produto (UXI-13, UXI-03)', () => {
  const texts = (pathname, ctx) => breadcrumbFor(pathname, ctx).map((crumb) => crumb.text)

  it('toda rota do AppShell no App.jsx tem título e trilha (tela nova entra no adminNav)', () => {
    expect(ROUTES.length).toBeGreaterThan(30)
    for (const route of ROUTES) {
      const path = sample(route.path)
      const crumbs = breadcrumbFor(path)
      expect(pageTitleFor(path), `${route.path} (${route.component}) sem título no adminNav.js`).not.toBe('')
      expect(crumbs.length, `${route.path} sem trilha`).toBeGreaterThan(0)
      expect(crumbs.map((crumb) => crumb.text)).not.toContain('IClass')
      expect(crumbs[crumbs.length - 1]).toMatchObject({ text: pageTitleFor(path), current: true })
    }
  })

  it('Chamada, Biblioteca, Diretório, ficha do aluno, conta, escola e telas de turma', () => {
    expect(texts('/chamada')).toEqual(['Gestão', 'Chamada'])
    expect(texts('/biblioteca')).toEqual(['Conteúdo', 'Biblioteca de materiais'])
    expect(texts('/diretorio', { inCourse: false })).toEqual(['Gestão acadêmica', 'Diretório de alunos'])
    expect(texts('/diretorio')).toEqual(['Instituição', 'Diretório de alunos'])
    expect(texts('/diretorio/novo', { inCourse: false })).toEqual(['Gestão acadêmica', 'Diretório de alunos', 'Novo aluno'])
    expect(texts('/diretorio/al_9', { inCourse: false })).toEqual(['Gestão acadêmica', 'Diretório de alunos', 'Cadastro do aluno'])
    expect(texts('/alunos/al_9')).toEqual(['Gestão', 'Alunos da turma', 'Ficha do aluno'])
    expect(texts('/admins/prof%40escola.local', { inCourse: false })).toEqual(['Instituição', 'Contas de acesso', 'Conta de acesso'])
    expect(texts('/admins/novo')).toEqual(['Instituição', 'Contas de acesso', 'Nova conta'])
    expect(texts('/escolas/esc_1')).toEqual(['Instituição', 'Escolas', 'Escola'])
    expect(texts('/escolas/novo')).toEqual(['Instituição', 'Escolas', 'Nova escola'])
    expect(texts('/turmas/TDS/1A/assistente', { inCourse: false })).toEqual(['Gestão acadêmica', 'Cursos e turmas', 'Assistente de horários'])
    expect(texts('/turmas/TDS/1A/grupos')).toEqual(['Instituição', 'Cursos e turmas', 'Grupos'])
    expect(texts('/resultados/aluno/al_9/prova/sub_3')).toEqual(['Avaliações', 'Resultados', 'Resultados do aluno', 'Prova corrigida'])
    expect(texts('/ajuda')).toEqual(['Ajuda'])
    expect(texts('/minha-conta')).toEqual(['Conta', 'Minha conta'])
  })

  it('as telas-mãe são links (com os parâmetros do caminho aberto); o grupo e a tela aberta, não', () => {
    expect(breadcrumbFor('/resultados/aluno/al%209/prova/sub_3')).toEqual([
      { text: 'Avaliações' },
      { text: 'Resultados', to: '/resultados' },
      { text: 'Resultados do aluno', to: '/resultados/aluno/al%209' },
      { text: 'Prova corrigida', to: '/resultados/aluno/al%209/prova/sub_3', current: true },
    ])
    // A mãe é sempre um começo do caminho da filha (os parâmetros vêm do endereço aberto).
    for (const page of PAGINAS_FILHAS) expect(page.path.startsWith(`${page.parent}/`), page.path).toBe(true)
    // canOpen decide o link: a tela-mãe que a conta não abre fica como texto.
    const crumbs = breadcrumbFor('/turmas/TDS/1A/grupos', { canOpen: (to) => to !== '/turmas' })
    expect(crumbs[1]).toEqual({ text: 'Cursos e turmas' })
  })

  it('caminho com barra no fim, ?busca ou #trecho é a mesma tela', () => {
    expect(pageTitleFor('/provas/')).toBe('Provas')
    expect(pageTitleFor('/provas?prova=p1')).toBe('Provas')
    expect(pageTitleFor('/editor?apostila=a1#sec-1')).toBe('Editor de conteúdo')
    expect(texts('/alunos/al_1/')).toEqual(['Gestão', 'Alunos da turma', 'Ficha do aluno'])
  })

  it('sem turma escolhida, tela da turma mostra o portão; telas da instituição, as delas', () => {
    expect(texts('/provas', { inCourse: false })).toEqual(['Gestão acadêmica', 'Escolher curso e turma'])
    expect(pageTitleFor('/alunos/al_1', { inCourse: false })).toBe('Escolher curso e turma')
    expect(pageTitleFor('/', { inCourse: false })).toBe('Escolher curso e turma')
    expect(pageTitleFor('/')).toBe('Dashboard')
    expect(pageTitleFor('/escolas', { inCourse: false })).toBe('Escolas')
    expect(pageTitleFor('/endereco', { inCourse: false })).toBe('Endereço da sala')
    expect(texts('/sistema', { inCourse: false })).toEqual(['Instituição', 'Sistema'])
  })

  it('caminho que não é tela do painel: título vazio e trilha vazia', () => {
    for (const path of ['/qualquer', '/tarefasx', '/alunos/a/b', '', '/aluno/provas']) {
      expect(pageTitleFor(path)).toBe(path === '' ? 'Dashboard' : '')
      if (path) expect(breadcrumbFor(path)).toEqual([])
    }
  })
})

describe('[UC-NAV-003] grupo Instituição no menu da turma (UXI-13, D3 do G4)', () => {
  const inCourse = { activeWorkspace: { courseId: 'TDS', className: '1A' } }
  const group = (auth) => adminNavGroups(auth).find((entry) => entry.id === INSTITUTION_GROUP_ID)
  const paths = (entry) => entry.items.map((item) => item.to)

  it('administrador dentro da turma: Escolas, Contas de acesso, Sistema... sem trocar de turma', () => {
    const instituicao = group({ accountRole: 'admin', ...inCourse })
    expect(instituicao).toMatchObject({ label: 'Instituição', collapsible: true })
    expect(paths(instituicao)).toEqual(['/turmas', '/diretorio', '/encerrados', '/escolas', '/identidade', '/admins', '/sistema', '/auditoria', '/lgpd'])
    // As da turma continuam antes, e a Ajuda por último.
    const labels = adminNavGroups({ accountRole: 'admin', ...inCourse }).map((entry) => entry.label)
    expect(labels).toEqual(['Visão geral', 'Avaliações', 'Conteúdo', 'Gestão', 'Instituição', 'Ajuda'])
  })

  it('professor dentro da turma: só o que ele já via no ambiente da instituição', () => {
    const professor = { accountRole: 'professor', additionalPermissions: [], ...inCourse }
    expect(paths(group(professor))).toEqual(['/turmas', '/diretorio', '/identidade'])
    const semTurma = adminNavGroups({ ...professor, activeWorkspace: null }).flatMap((entry) => entry.items.map((item) => item.to)).filter((to) => to !== '/')
    paths(group(professor)).forEach((to) => expect(semTurma).toContain(to))
  })

  it('conta sem nenhuma tela da instituição: o grupo não aparece', () => {
    expect(group({ accountRole: 'monitor', effectivePermissions: ['page.dashboard', 'page.monitor'], ...inCourse })).toBeUndefined()
  })

  it('no ambiente da instituição, os grupos de sempre, sem recolher', () => {
    const groups = adminNavGroups({ accountRole: 'admin', activeWorkspace: null })
    expect(groups.map((entry) => entry.label)).toEqual(['Gestão acadêmica', 'Instituição', 'Ajuda'])
    expect(groups.some((entry) => entry.collapsible)).toBe(false)
  })
})

describe('[UC-NAV-006] portão de curso e turma: as telas que abrem sem turma saem do menu', () => {
  it('a lista é a de antes (nada se perdeu) e vale também para as filhas', () => {
    expect([...INSTITUTION_PATHS].sort()).toEqual(['/admins', '/ajuda', '/auditoria', '/diretorio', '/encerrados', '/escolas', '/identidade', '/lgpd', '/mensagens', '/minha-conta', '/relatorios', '/sistema', '/turmas'])
    expect(isInstitutionPath('/turmas/TDS/1A/grupos')).toBe(true)
    expect(isInstitutionPath('/admins/novo')).toBe(true)
    expect(isInstitutionPath('/turmasx')).toBe(false)
    expect(isInstitutionPath('/provas')).toBe(false)
    expect(isInstitutionPath('/')).toBe(false)
  })
})
