import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import APP_SOURCE from '../../App.jsx?raw'
import { PAGE_CONTAINER_SIZES, PageContainer, pageContainerSize } from './PageContainer'

// PageContainer (fase 4, F2c; contrato C3 do G4; UXI-13 e UXI-06): três tamanhos, todos
// alinhados à esquerda dentro do mesmo quadro de 1500 px, para o título das páginas do
// painel começar sempre no mesmo ponto.
afterEach(cleanup)

describe('[UC-CONTRASTE-016] PageContainer: três larguras no mesmo quadro (UXI-13)', () => {
  it('padrao é o tamanho de quando nada é dito', () => {
    render(<PageContainer><h1>Alunos</h1></PageContainer>)
    const container = screen.getByRole('heading', { name: 'Alunos' }).parentElement
    expect(container).toHaveAttribute('data-page-container', 'padrao')
    expect(container.className).toContain('max-w-6xl')
  })

  it.each([
    ['leitura', 'max-w-4xl'],
    ['padrao', 'max-w-6xl'],
    ['largo', 'max-w-[1500px]'],
  ])('%s usa %s, alinhado à esquerda dentro do quadro de 1500 px', (size, width) => {
    render(<PageContainer size={size} className="space-y-6 pb-28"><p>conteúdo</p></PageContainer>)
    const container = screen.getByText('conteúdo').parentElement
    expect(container).toHaveAttribute('data-page-container', size)
    expect(container.className.split(' ')).toEqual(expect.arrayContaining([width, 'w-full', 'min-w-0', 'space-y-6', 'pb-28']))
    // O conteúdo nunca se centraliza sozinho: é isso que fazia o título pular de lugar.
    expect(container.className).not.toMatch(/(^|\s)mx-auto(\s|$)/)
    const frame = container.parentElement
    expect(frame).toHaveAttribute('data-page-frame')
    expect(frame.className.split(' ')).toEqual(expect.arrayContaining(['max-w-[1500px]', 'w-full']))
    // O quadro também fica à esquerda (desenho G4, D5): em monitor grande o título não
    // se afasta da borda.
    expect(frame.className).not.toMatch(/(^|\s)mx-auto(\s|$)/)
    expect(PAGE_CONTAINER_SIZES[size]).toBe(width)
  })

  it('tamanho desconhecido cai no padrao em vez de deixar a página sem limite', () => {
    expect(pageContainerSize('enorme')).toBe('padrao')
    expect(pageContainerSize(undefined)).toBe('padrao')
    expect(pageContainerSize('toString')).toBe('padrao')
    render(<PageContainer size="enorme"><p>texto</p></PageContainer>)
    expect(screen.getByText('texto').parentElement).toHaveAttribute('data-page-container', 'padrao')
  })

  it('repassa os outros atributos (data-testid, aria) para a raiz da página', () => {
    render(<PageContainer data-testid="pagina" aria-busy="true"><p>x</p></PageContainer>)
    const container = screen.getByTestId('pagina')
    expect(container).toHaveAttribute('aria-busy', 'true')
    expect(container).toHaveAttribute('data-page-container', 'padrao')
  })
})

// --- Guarda: toda página do painel tem <PageContainer> na raiz --------------------------
// Lê o App.jsx, pega as telas montadas dentro do AppShell (o painel do instrutor) e
// confere, no código de cada uma, todo "return" da própria função da página (o final e os
// antecipados, como "if (!courseId) return ..."): a raiz devolvida é <PageContainer>.
// Reprova também max-w com mx-auto na raiz (o jeito antigo, que fazia o título pular) e
// size fora de leitura, padrao e largo; e, nos filhos diretos do <PageContainer>, max-w
// com mx-auto (ou maxWidth com margem auto no style), que traria o pulo de volta. Tela
// nova no AppShell entra sozinha na guarda. Um "return <...>" num bloco que a guarda não
// sabe ler reprova o teste em vez de ficar de fora. Fora dela: o que não desenha página (return null, <Navigate>, children de quem só
// repassa a tela). A conferência segue a formatação do repositório (corpo da função com
// 2 espaços; "return" de um if do corpo com 4); os testes com código de mentira abaixo
// provam que ela pega o jeito antigo e ignora os "return" de funções internas.
// Fim de linha CRLF (clone no Windows com core.autocrlf=true) é lido igual ao LF.
const lf = (text) => String(text).replace(/\r\n?/g, '\n')
const SOURCES = import.meta.glob(['../../features/**/*.jsx', '!../../features/**/*.test.jsx'], { query: '?raw', import: 'default', eager: true })

// Além das telas das rotas: o portão "Selecione o curso e a turma" aparece no lugar da
// página enquanto não há curso escolhido, então segue a mesma largura.
const EXTRA_ROOTS = [
  { file: '../../features/admin/AdminCourseGate.jsx', name: 'AdminCourseGate', motivo: 'portão de curso e turma, no lugar da página' },
]
const ROUTE_WRAPPERS = new Set(['RequireAdminPath', 'RequireAdministrator', 'RequireRole', 'Navigate', 'Suspense'])
const NON_PAGE_RETURNS = [/^null\b/, /^children\b/, /^<Navigate\b/]

// Lê as tags <Route ...> do bloco do AppShell sem depender de linha: a tag pode ter os
// atributos em várias linhas, o element={...} pode quebrar linha e a rota pode ter rotas
// filhas (<Route ...>...</Route>). Chaves e aspas são contadas, então o ">" de dentro do
// element={<Tela />} não fecha a tag. Comentários {/* ... */} saem antes.
function routeTags(block) {
  const text = block.replace(/\{\/\*[\s\S]*?\*\/\}/g, (comment) => comment.replace(/[^\n]/g, ' '))
  const tags = []
  const opening = /<Route(?=[\s/>])/g
  let match
  while ((match = opening.exec(text))) {
    const line = text.slice(0, match.index).split('\n').length
    let depth = 0
    let quote = null
    let end = -1
    for (let at = match.index + '<Route'.length; at < text.length; at += 1) {
      const char = text[at]
      if (quote) {
        if (char === '\\') at += 1
        else if (char === quote) quote = null
        continue
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char
        continue
      }
      if (char === '{') depth += 1
      else if (char === '}') depth -= 1
      else if (char === '>' && depth === 0) { end = at; break }
    }
    if (end < 0) throw new Error(`App.jsx: a <Route> da linha ${line} do bloco do AppShell não fecha a tag`)
    tags.push({ line, tag: text.slice(match.index, end + 1) })
    opening.lastIndex = end + 1
  }
  return tags
}

// O conteúdo de element={...}, com as chaves de dentro balanceadas.
function routeElement(tag) {
  const start = tag.search(/\selement=\{/)
  if (start < 0) return null
  const open = tag.indexOf('{', start)
  let depth = 0
  for (let at = open; at < tag.length; at += 1) {
    if (tag[at] === '{') depth += 1
    else if (tag[at] === '}') {
      depth -= 1
      if (depth === 0) return tag.slice(open + 1, at)
    }
  }
  return null
}

function adminShellPages(rawSource) {
  // Fim de linha CRLF (clone no Windows com core.autocrlf=true) lido igual ao LF.
  const appSource = lf(rawSource)
  const lines = appSource.split('\n')
  const start = lines.findIndex((line) => line.includes('<AppShell />'))
  if (start < 0) throw new Error('App.jsx sem a rota do <AppShell />')
  const indent = lines[start].match(/^\s*/)[0]
  const end = lines.findIndex((line, index) => index > start && line === `${indent}</Route>`)
  if (end < 0) throw new Error('App.jsx: não achei o </Route> do AppShell')
  const imports = new Map()
  for (const match of appSource.matchAll(/const (\w+) = lazyPage\(\(\) => import\('([^']+)'\)(?:,\s*'(\w+)')?/g)) {
    imports.set(match[1], { file: `../../${match[2].replace(/^\.\//, '')}.jsx`, exportName: match[3] || null })
  }
  const pages = new Map()
  for (const { line, tag } of routeTags(lines.slice(start + 1, end).join('\n'))) {
    const where = `App.jsx:${start + 1 + line}`
    // Outro jeito de dizer a tela (Component=, lazy=) a guarda não sabe ler: reprova em vez
    // de deixar a tela de fora.
    if (/\s(?:Component|lazy|render)=/.test(tag)) throw new Error(`${where}: <Route> do AppShell com Component/lazy/render; use element={<Tela />}`)
    const element = routeElement(tag)
    if (element === null) {
      // Só a rota que agrupa rotas filhas pode não ter element (ela não desenha página).
      if (tag.endsWith('/>')) throw new Error(`${where}: <Route> do AppShell sem element={...} legível`)
      continue
    }
    const names = [...element.matchAll(/<([A-Z]\w*)\b/g)].map((name) => name[1]).filter((name) => !ROUTE_WRAPPERS.has(name))
    // Redirecionamento (<Navigate>) não desenha página.
    if (!names.length && /<Navigate\b/.test(element)) continue
    if (!names.length) throw new Error(`${where}: o element da <Route> não tem tela que a guarda conheça ("${element.trim().slice(0, 60)}")`)
    names.forEach((name) => {
      const source = imports.get(name)
      if (!source) throw new Error(`App.jsx: a tela ${name} do AppShell não vem de lazyPage(() => import(...))`)
      pages.set(name, { file: source.file, name: source.exportName })
    })
  }
  return [...pages.entries()].map(([component, page]) => ({ component, ...page }))
}

function functionBody(source, name) {
  const lines = lf(source).split('\n')
  const header = name
    ? new RegExp(`^export (?:default )?function ${name}\\b`)
    : /^export default function\b/
  const start = lines.findIndex((line) => header.test(line))
  if (start < 0) return null
  const end = lines.findIndex((line, index) => index > start && line === '}')
  if (end < 0) return null
  return { lines: lines.slice(start + 1, end), offset: start + 2 }
}

// Os "return" da própria função: no corpo (2 espaços, também "if (...) return ...") ou
// dentro de blocos de controle do corpo (if/else, for, while, try/catch, switch), em
// qualquer profundidade. Cada nível de recuo sabe quem o abriu (a última linha 2 espaços
// mais rasa), que é de um destes tipos:
// - controle: if/else/for/while/do/try/catch/finally/switch/case, com ou sem chaves, com a
//   condição em várias linhas ("if (" ... ") {") e com comentário no fim da linha;
// - funcao: arrow, function ou método (useMemo, map, useEffect, auxiliares): o "return"
//   dali é da função interna e fica de fora;
// - outro: o resto (objeto, chamada, JSX). Um "return <...>" debaixo de um nível "outro"
//   sem função no meio a guarda não sabe ler: ela reprova (falha alto) em vez de pular.
const CONTROL_BLOCK = /^(?:\}\s*)?(?:(?:else\s+)?(?:if|for|while|switch)\b|else\b|do\b|try\b|catch\b|finally\b)|^(?:case\b.*|default\s*):\s*\{?$/
const FUNCTION_OPENER = /=>|\bfunction\b|^(?:async\s+)?(?!(?:if|for|while|switch|catch)\b)[\w$]+\s*\([^)]*\)\s*\{$/
const IS_COMMENT = /^(?:\/\/|\/\*|\*|\{\/\*)/
// Comentário no fim da linha ("if (x) { // sem curso"), quando não há aspas depois dele.
const TRAILING_COMMENT = /\s*(?:\/\/(?!.*['"`]).*|\/\*(?:(?!\*\/).)*\*\/)$/
function openerKind(code, previous) {
  // Linha que termina abrindo o corpo de uma função ("lista.map((item) => {",
  // ") : itens.map((item) => (", "if (x) lista.forEach((item) => {").
  if (/(?:=>|\bfunction\b[^(]*\([^)]*\))\s*[{(]$/.test(code)) return 'funcao'
  if (CONTROL_BLOCK.test(code)) return 'controle'
  // ") {" de um if com a condição em várias linhas, "}, [deps])" e afins continuam o
  // nível aberto pela linha de mesmo recuo que veio antes.
  if (/^[)\]}]/.test(code)) return previous || 'outro'
  return FUNCTION_OPENER.test(code) ? 'funcao' : 'outro'
}

function directReturns(source, name) {
  const body = functionBody(source, name)
  if (!body) return null
  const found = []
  const opener = []
  body.lines.forEach((line, index) => {
    const text = line.trim()
    if (!text || IS_COMMENT.test(text)) return
    const code = text.replace(TRAILING_COMMENT, '')
    const indent = line.length - line.trimStart().length
    const kind = openerKind(code, opener[indent + 2])
    opener.length = indent + 2
    opener[indent + 2] = kind
    const statement = code.replace(/^(?:\}\s*)?(?:else\s+)?(?:if\s*\(.*?\)|else)\s*(?=return\b)/, '')
    const match = statement.match(/^return\b(.*)$/)
    if (!match) return
    // De quem é este return: do nível mais interno para fora, o primeiro que não é
    // controle decide (função interna fica de fora; "outro" é desconhecido).
    let owner = indent >= 2 && indent % 2 === 0 ? 'pagina' : 'desconhecido'
    for (let level = indent; owner === 'pagina' && level >= 4; level -= 2) {
      if (opener[level] === 'funcao') owner = 'funcao'
      else if (opener[level] !== 'controle') owner = { level, kind: opener[level] }
    }
    if (owner === 'funcao') return
    let expression = match[1].trim()
    // "return" sozinho (fim de efeito, saída antecipada sem nada) não desenha nada.
    if (expression === '' || expression === ';') return
    let at = index
    while ((expression === '' || expression === '(' || IS_COMMENT.test(expression)) && at + 1 < body.lines.length) {
      at += 1
      expression = body.lines[at].trim()
    }
    const rootLine = body.offset + at
    const tail = [expression, ...body.lines.slice(at + 1, at + 40).map((next) => next.trim())].join(' ').replace(/^\(\s*/, '')
    if (owner !== 'pagina') {
      // Fora do que a guarda sabe ler: só importa se devolve JSX (pode ser a raiz da página).
      if (/^</.test(tail)) found.push({ line: rootLine, unreadable: true, expression: tail })
      return
    }
    found.push({ line: rootLine, expression: tail, bodyIndex: at, lines: body.lines })
  })
  return found
}

// Tag de abertura com os atributos, lida contando chaves e aspas (o ">" de um "=>" dentro
// de onClick={() => ...} não fecha a tag).
function openingTag(text) {
  const head = text.match(/^<([\w.]+)/)
  if (!head) return null
  let depth = 0
  let quote = null
  for (let at = head[0].length; at < text.length; at += 1) {
    const char = text[at]
    if (quote) {
      if (char === '\\') at += 1
      else if (char === quote) quote = null
      continue
    }
    if (depth > 0 && (char === '"' || char === "'" || char === '`')) quote = char
    else if (depth === 0 && char === '"') quote = char
    else if (char === '{') depth += 1
    else if (char === '}') depth -= 1
    else if (char === '>' && depth === 0) return { name: head[1], attrs: text.slice(head[0].length, at) }
  }
  return { name: head[1], attrs: text.slice(head[0].length) }
}

// Valor de um atributo: "texto" ou o conteúdo de {...} com as chaves balanceadas (pega
// className={cn('max-w-3xl', { 'mx-auto': x })} e template strings).
function attribute(attrs, name) {
  const match = new RegExp(`(?:^|\\s)${name}=(["{])`).exec(attrs)
  if (!match) return null
  const begin = match.index + match[0].length
  if (match[1] === '"') return attrs.slice(begin, attrs.indexOf('"', begin))
  let depth = 1
  for (let at = begin; at < attrs.length; at += 1) {
    if (attrs[at] === '{') depth += 1
    else if (attrs[at] === '}' && --depth === 0) return attrs.slice(begin, at)
  }
  return attrs.slice(begin)
}

// Largura com centralização: max-w com mx-auto no className, ou maxWidth com margem auto
// no style.
function centered(attrs) {
  const classes = attribute(attrs, 'className') || ''
  const style = attribute(attrs, 'style') || ''
  return (/\bmax-w-/.test(classes) && /\bmx-auto\b/.test(classes))
    || (/\bmaxWidth\b/.test(style) && /\bmargin(?:Inline|Left|Right)?\s*:\s*[^,}]*\bauto\b/.test(style))
}

// Filhos diretos da raiz <PageContainer> (um nível de recuo abaixo dela): nenhum deles pode
// trazer de volta a largura com centralização, que fazia o título pular.
function rootChildren(lines, at) {
  const rootIndent = lines[at].length - lines[at].trimStart().length
  const children = []
  for (let index = at + 1; index < lines.length; index += 1) {
    const line = lines[index]
    const text = line.trim()
    if (!text) continue
    const indent = line.length - line.trimStart().length
    if (indent <= rootIndent) break
    if (indent !== rootIndent + 2 || !/^<[A-Za-z]/.test(text)) continue
    const tag = openingTag([text, ...lines.slice(index + 1, index + 30).map((next) => next.trim())].join(' '))
    if (tag) children.push({ offset: index - at, ...tag })
  }
  return children
}

function rootProblems(rawSource, name, label) {
  const source = lf(rawSource)
  const returns = directReturns(source, name)
  if (!returns) return [`${label}: não achei a função ${name || 'da página (export default function)'}`]
  if (!returns.some((item) => !item.unreadable)) return [`${label}: a função não tem return no corpo (a guarda não sabe conferir esta página)`]
  const problems = []
  for (const { line, expression, unreadable, bodyIndex, lines } of returns) {
    const where = `${label}:${line}`
    if (unreadable) {
      problems.push(`${where}: return com JSX dentro de um bloco que a guarda não sabe ler ("${expression.slice(0, 60)}"); use if (...) { ... } com o return dentro, ou leve o JSX para um componente`)
      continue
    }
    if (NON_PAGE_RETURNS.some((pattern) => pattern.test(expression))) continue
    const tag = openingTag(expression)
    if (tag && tag.name !== 'PageContainer' && centered(tag.attrs)) {
      problems.push(`${where}: max-w com mx-auto na raiz (<${tag.name}${tag.attrs.replace(/\s+/g, ' ').slice(0, 80)}>); use <PageContainer size="leitura|padrao|largo">`)
      continue
    }
    if (!tag || tag.name !== 'PageContainer') {
      problems.push(`${where}: a raiz da página não é <PageContainer> (achei "${expression.slice(0, 60)}")`)
      continue
    }
    const classes = attribute(tag.attrs, 'className') || ''
    if (/\bmax-w-|\bmx-auto\b/.test(classes)) problems.push(`${where}: <PageContainer> com largura ou centralização no className ("${classes}"); a largura vem do size`)
    if (/\bmaxWidth\b|\bmargin(?:Inline|Left|Right)?\s*:/.test(attribute(tag.attrs, 'style') || '')) problems.push(`${where}: <PageContainer> com largura ou margem no style; a largura vem do size`)
    const size = attribute(tag.attrs, 'size')
    if (size !== null && !/^(?:leitura|padrao|largo)$/.test(size)) problems.push(`${where}: size="${size}" não existe (use leitura, padrao ou largo)`)
    for (const child of rootChildren(lines, bodyIndex)) {
      if (centered(child.attrs)) problems.push(`${label}:${line + child.offset}: max-w com mx-auto logo abaixo do <PageContainer> (<${child.name}>); a largura vem do size`)
    }
  }
  if (!/import \{[^}]*\bPageContainer\b[^}]*\} from '[./]+\/components\/layout\/PageContainer'/.test(source)) problems.push(`${label}: não importa PageContainer de components/layout/PageContainer`)
  return problems
}

describe('[UC-CONTRASTE-017] guarda: página do painel com PageContainer na raiz, sem max-w com mx-auto (UXI-13, UXI-06)', () => {
  const pages = adminShellPages(APP_SOURCE)

  it('acha as telas do AppShell no App.jsx (a guarda não passa por não achar nada)', () => {
    const components = pages.map((page) => page.component)
    expect(components.length).toBeGreaterThanOrEqual(34)
    expect(components).toEqual(expect.arrayContaining(['DashboardPage', 'MonitorPage', 'TarefaForm', 'AjudaPage', 'CorrecaoPage', 'MinhaContaPage']))
    // Tela cheia fora do painel não entra: o assistente de primeiro uso e o endereço da sala.
    expect(components).not.toContain('BemVindoPage')
    expect(components).not.toContain('EnderecoSalaPage')
    for (const page of [...pages, ...EXTRA_ROOTS]) expect(SOURCES[page.file], page.file).toBeTypeOf('string')
  })

  it('toda tela do painel devolve <PageContainer> na raiz, em todo return da página', () => {
    const problems = [...pages, ...EXTRA_ROOTS].flatMap((page) => rootProblems(SOURCES[page.file] || '', page.name, page.file.replace('../../', 'web/src/')))
    expect(problems).toEqual([])
  })

  // App.jsx de mentira: o bloco do AppShell com as formas de rota que a guarda precisa
  // ler (revisão da F2c: a versão anterior só via a <Route> inteira numa linha).
  const appDeMentira = (rotas) => [
    "const DashboardPage = lazyPage(() => import('./features/admin/DashboardPage'))",
    "const NovaPage = lazyPage(() => import('./features/admin/NovaPage'))",
    "const FilhaPage = lazyPage(() => import('./features/admin/FilhaPage'))",
    "const OutraPage = lazyPage(() => import('./features/admin/OutraPage'), 'OutraPage')",
    'export default function App() {',
    '  return (',
    '      <Routes>',
    '      <Route element={<RequireRole role="admin"><AppShell /></RequireRole>}>',
    '        <Route index element={<RequireAdminPath path="/"><DashboardPage /></RequireAdminPath>} />',
    ...rotas,
    '      </Route>',
    '      <Route path="/fora" element={<OutraPage />} />',
    '      </Routes>',
    '  )',
    '}',
  ].join('\n')

  it('acha a tela nova com a <Route> em várias linhas, com rotas filhas ou com element quebrado', () => {
    const fonte = appDeMentira([
      '        {/* <Route path="comentario" element={<OutraPage />} /> não conta */}',
      '        <Route',
      '          path="nova"',
      '          element={<RequireAdminPath path="/nova"><NovaPage /></RequireAdminPath>}',
      '        />',
      '        <Route path="pai" element={<RequireAdminPath path="/pai"><FilhaPage /></RequireAdminPath>}>',
      '          <Route path="filha" element={',
      '            <RequireAdminPath path="/pai">',
      '              <OutraPage />',
      '            </RequireAdminPath>',
      '          } />',
      '        </Route>',
      '        <Route path="grupo">',
      '          <Route path="velho" element={<Navigate to="/nova" replace />} />',
      '        </Route>',
    ])
    expect(adminShellPages(fonte)).toEqual([
      { component: 'DashboardPage', file: '../../features/admin/DashboardPage.jsx', name: null },
      { component: 'NovaPage', file: '../../features/admin/NovaPage.jsx', name: null },
      { component: 'FilhaPage', file: '../../features/admin/FilhaPage.jsx', name: null },
      { component: 'OutraPage', file: '../../features/admin/OutraPage.jsx', name: 'OutraPage' },
    ])
    // E a tela achada assim passa pela conferência da raiz como qualquer outra.
    const novaAntiga = [
      'export default function NovaPage() {',
      '  return (',
      '    <div className="max-w-3xl mx-auto space-y-6">',
      '    </div>',
      '  )',
      '}',
    ].join('\n')
    expect(rootProblems(novaAntiga, null, 'NovaPage.jsx').join('\n')).toMatch(/NovaPage\.jsx:3: max-w com mx-auto na raiz/)
  })

  it('reprova a <Route> do AppShell que a guarda não sabe ler, em vez de pular a tela', () => {
    expect(() => adminShellPages(appDeMentira(['        <Route path="nova" Component={NovaPage} />']))).toThrow(/App\.jsx:10: <Route> do AppShell com Component/)
    expect(() => adminShellPages(appDeMentira(['        <Route path="nova" element={telaNova} />']))).toThrow(/App\.jsx:10: o element da <Route> não tem tela/)
    expect(() => adminShellPages(appDeMentira(['        <Route path="nova" />']))).toThrow(/App\.jsx:10: <Route> do AppShell sem element/)
    expect(() => adminShellPages(appDeMentira(['        <Route path="nova" element={<NovaPage />}']))).toThrow(/não fecha a tag/)
    expect(() => adminShellPages(appDeMentira(['        <Route path="nova" element={<TelaSolta />} />']))).toThrow(/a tela TelaSolta do AppShell não vem de lazyPage/)
  })

  it('reprova o jeito antigo: max-w com mx-auto na raiz', () => {
    const antigo = [
      "import { PageHeader } from '../../components/ui/PageHeader'",
      'export default function AvisosPage() {',
      '  const x = 1',
      '  return (',
      '    <div className="max-w-4xl mx-auto space-y-6">',
      '      <PageHeader title="Avisos" />',
      '    </div>',
      '  )',
      '}',
    ].join('\n')
    const problems = rootProblems(antigo, null, 'AvisosPage.jsx')
    expect(problems.join('\n')).toMatch(/AvisosPage\.jsx:5: max-w com mx-auto na raiz/)
    expect(problems.join('\n')).toMatch(/não importa PageContainer/)
  })

  it('reprova return antecipado sem PageContainer, largura no className e size inválido', () => {
    const fonte = [
      "import { PageContainer } from '../../components/layout/PageContainer'",
      'export default function BibliotecaPage() {',
      '  if (!courseId) return <Card><EmptyState title="Escolha um curso" /></Card>',
      '  if (erro) {',
      '    return <div className="mx-auto max-w-5xl">erro</div>',
      '  }',
      '  if (vazio) return <PageContainer size="enorme">vazio</PageContainer>',
      '  if (modo === "a") {',
      '    if (carregando) return <PageLoading />',
      '  } else if (modo === "b") {',
      '    switch (aba) {',
      '      case "x": {',
      '        return (',
      '          // comentário antes da raiz',
      '          <section className="max-w-3xl mx-auto">x</section>',
      '        )',
      '      }',
      '    }',
      '  }',
      '  return (',
      '    <PageContainer',
      '      size="gigante"',
      '      className="max-w-5xl space-y-6"',
      '    >',
      '    </PageContainer>',
      '  )',
      '}',
    ].join('\n')
    const problems = rootProblems(fonte, null, 'BibliotecaPage.jsx').join('\n')
    expect(problems).toMatch(/:3: a raiz da página não é <PageContainer>/)
    expect(problems).toMatch(/:5: max-w com mx-auto na raiz/)
    expect(problems).toMatch(/:7: size="enorme" não existe/)
    expect(problems).toMatch(/:9: a raiz da página não é <PageContainer> \(achei "<PageLoading/)
    expect(problems).toMatch(/:15: max-w com mx-auto na raiz \(<section/)
    expect(problems).toMatch(/:21: <PageContainer> com largura ou centralização no className/)
    expect(problems).toMatch(/:21: size="gigante" não existe/)
  })

  // Revisão da F2c (ajuste 2): no clone do Windows (core.autocrlf=true) as fontes chegam com
  // CRLF; a guarda lia "</Route>\r" e "}\r" como outra coisa e o arquivo inteiro reprovava.
  it('lê as fontes com fim de linha CRLF igual às com LF', () => {
    const crlf = (text) => lf(text).replace(/\n/g, '\r\n')
    expect(crlf('a\nb')).toBe('a\r\nb')
    expect(adminShellPages(crlf(APP_SOURCE))).toEqual(pages)
    const problems = [...pages, ...EXTRA_ROOTS].flatMap((page) => rootProblems(crlf(SOURCES[page.file] || ''), page.name, page.file))
    expect(problems).toEqual([])
    for (const page of [...pages, ...EXTRA_ROOTS]) {
      expect(directReturns(crlf(SOURCES[page.file]), page.name), page.file).toEqual(directReturns(SOURCES[page.file], page.name))
    }
    const antiga = crlf([
      'export default function NovaPage() {',
      '  if (!curso) {',
      '    return <div className="max-w-3xl mx-auto">escolha</div>',
      '  }',
      '  return <PageContainer>ok</PageContainer>',
      '}',
    ].join('\n'))
    expect(rootProblems(antiga, null, 'NovaPage.jsx').join('\n')).toMatch(/NovaPage\.jsx:3: max-w com mx-auto na raiz/)
  })

  // Revisão da F2c (ajuste 2): return antecipado que a guarda não sabia ler passava em
  // silêncio. Agora ela lê essas formas e, o que continua sem saber ler, reprova.
  it('lê o if com comentário no fim, com a condição em várias linhas e sem chaves', () => {
    const fonte = [
      "import { PageContainer } from '../../components/layout/PageContainer'",
      'export default function NovaPage() {',
      '  if (!curso) { // sem curso',
      '    return <div className="max-w-3xl mx-auto">a</div>',
      '  }',
      '  if (',
      '    carregando &&',
      '    !erro',
      '  ) {',
      '    return <div className="mx-auto max-w-4xl">b</div>',
      '  }',
      '  if (vazio)',
      '    return <section className="max-w-2xl mx-auto">c</section>',
      '  else',
      '    return (',
      '      <main className="max-w-xl mx-auto">d</main>',
      '    )',
      '  if (lista.some((item) => item.ok)) {',
      '    return <aside className="max-w-lg mx-auto">e</aside>',
      '  }',
      '  if (pronto) lista.forEach((item) => {',
      '    return <div className="max-w-md mx-auto">função interna</div>',
      '  })',
      '  return <PageContainer>ok</PageContainer>',
      '}',
    ].join('\n')
    const problems = rootProblems(fonte, null, 'NovaPage.jsx').join('\n')
    expect(problems).toMatch(/NovaPage\.jsx:4: max-w com mx-auto na raiz/)
    expect(problems).toMatch(/NovaPage\.jsx:10: max-w com mx-auto na raiz/)
    expect(problems).toMatch(/NovaPage\.jsx:13: max-w com mx-auto na raiz/)
    expect(problems).toMatch(/NovaPage\.jsx:16: max-w com mx-auto na raiz/)
    expect(problems).toMatch(/NovaPage\.jsx:19: max-w com mx-auto na raiz/)
    expect(problems).not.toMatch(/NovaPage\.jsx:22/)
  })

  it('reprova o return com JSX num bloco que a guarda não sabe ler, em vez de pular', () => {
    const fonte = [
      "import { PageContainer } from '../../components/layout/PageContainer'",
      'export default function NovaPage() {',
      '  {',
      '    return <div className="max-w-3xl mx-auto">bloco solto</div>',
      '  }',
      '  rotulo: {',
      '    return (',
      '      <div>rótulo</div>',
      '    )',
      '  }',
      '   return <div>recuo torto</div>',
      '  return <PageContainer>ok</PageContainer>',
      '}',
    ].join('\n')
    const problems = rootProblems(fonte, null, 'NovaPage.jsx')
    expect(problems.join('\n')).toMatch(/NovaPage\.jsx:4: return com JSX dentro de um bloco que a guarda não sabe ler/)
    expect(problems.join('\n')).toMatch(/NovaPage\.jsx:8: return com JSX dentro de um bloco que a guarda não sabe ler/)
    expect(problems.join('\n')).toMatch(/NovaPage\.jsx:11: return com JSX dentro de um bloco que a guarda não sabe ler/)
    expect(problems).toHaveLength(3)
  })

  it('reprova centralizar logo abaixo do <PageContainer>, por style e por className montado', () => {
    const fonte = [
      "import { PageContainer } from '../../components/layout/PageContainer'",
      'export default function NovaPage() {',
      '  if (a) return <div style={{ maxWidth: 720, margin: "0 auto" }}>a</div>',
      "  if (b) return <div className={cn('max-w-3xl', 'mx-auto')}>b</div>",
      '  if (c) return <div className={`max-w-3xl mx-auto ${extra}`}>c</div>',
      '  if (d) return <div onClick={() => abrir()} className="max-w-3xl mx-auto">d</div>',
      '  if (e) return <PageContainer style={{ maxWidth: 700 }}>e</PageContainer>',
      '  return (',
      '    <PageContainer size="leitura" className="space-y-6">',
      '      <PageHeader title="Nova" />',
      '      <div',
      '        className="mx-auto max-w-2xl"',
      '      >',
      '        <div className="max-w-md mx-auto">neto: pode (é dentro do conteúdo)</div>',
      '      </div>',
      '      <section style={{ maxWidth: 640, marginInline: "auto" }}>x</section>',
      '      <div className="max-w-md">sem centralizar: pode</div>',
      '    </PageContainer>',
      '  )',
      '}',
    ].join('\n')
    const problems = rootProblems(fonte, null, 'NovaPage.jsx')
    const texto = problems.join('\n')
    expect(texto).toMatch(/NovaPage\.jsx:3: max-w com mx-auto na raiz/)
    expect(texto).toMatch(/NovaPage\.jsx:4: max-w com mx-auto na raiz/)
    expect(texto).toMatch(/NovaPage\.jsx:5: max-w com mx-auto na raiz/)
    expect(texto).toMatch(/NovaPage\.jsx:6: max-w com mx-auto na raiz/)
    expect(texto).toMatch(/NovaPage\.jsx:7: <PageContainer> com largura ou margem no style/)
    expect(texto).toMatch(/NovaPage\.jsx:11: max-w com mx-auto logo abaixo do <PageContainer> \(<div>\)/)
    expect(texto).toMatch(/NovaPage\.jsx:16: max-w com mx-auto logo abaixo do <PageContainer> \(<section>\)/)
    expect(problems).toHaveLength(7)
  })

  it('ignora return de função interna, null, <Navigate> e children; aceita o PageContainer em várias linhas', () => {
    const fonte = [
      "import { PageContainer } from '../../components/layout/PageContainer'",
      'export function Portao({ children }) {',
      '  const itens = useMemo(() => {',
      '    return lista.map((item) => <div className="max-w-md mx-auto">{item}</div>)',
      '  }, [lista])',
      '  useEffect(() => {',
      '    if (!pronto) return',
      '  }, [pronto])',
      '  if (ativo) return children',
      '  if (semAcesso) return <Navigate to="/" replace />',
      '  if (nada) return null',
      '  return (',
      '    <PageContainer',
      '      size="largo"',
      '      className="space-y-6"',
      '    >',
      '      {itens}',
      '    </PageContainer>',
      '  )',
      '}',
    ].join('\n')
    expect(directReturns(fonte, 'Portao').map((item) => item.line)).toEqual([9, 10, 11, 13])
    expect(rootProblems(fonte, 'Portao', 'Portao.jsx')).toEqual([])
  })
})
