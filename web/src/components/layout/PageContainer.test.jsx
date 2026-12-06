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
    expect(frame.className.split(' ')).toEqual(expect.arrayContaining(['max-w-[1500px]', 'mx-auto', 'w-full']))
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
// size fora de leitura, padrao e largo. Tela nova no AppShell entra sozinha na guarda.
// Fora dela: o que não desenha página (return null, <Navigate>, children de quem só
// repassa a tela). A conferência segue a formatação do repositório (corpo da função com
// 2 espaços; "return" de um if do corpo com 4); os testes com código de mentira abaixo
// provam que ela pega o jeito antigo e ignora os "return" de funções internas.
const SOURCES = import.meta.glob(['../../features/**/*.jsx', '!../../features/**/*.test.jsx'], { query: '?raw', import: 'default', eager: true })

// Além das telas das rotas: o portão "Selecione o curso e a turma" aparece no lugar da
// página enquanto não há curso escolhido, então segue a mesma largura.
const EXTRA_ROOTS = [
  { file: '../../features/admin/AdminCourseGate.jsx', name: 'AdminCourseGate', motivo: 'portão de curso e turma, no lugar da página' },
]
const ROUTE_WRAPPERS = new Set(['RequireAdminPath', 'RequireAdministrator', 'RequireRole', 'Navigate', 'Suspense'])
const NON_PAGE_RETURNS = [/^null\b/, /^children\b/, /^<Navigate\b/]

function adminShellPages(appSource) {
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
  lines.slice(start + 1, end).forEach((line) => {
    const element = line.match(/element=\{(.*)\}\s*\/>\s*$/)
    if (!element) return
    const names = [...element[1].matchAll(/<([A-Z]\w*)\b/g)].map((match) => match[1]).filter((name) => !ROUTE_WRAPPERS.has(name))
    names.forEach((name) => {
      const source = imports.get(name)
      if (!source) throw new Error(`App.jsx: a tela ${name} do AppShell não vem de lazyPage(() => import(...))`)
      pages.set(name, { file: source.file, name: source.exportName })
    })
  })
  return [...pages.entries()].map(([component, page]) => ({ component, ...page }))
}

function functionBody(source, name) {
  const lines = source.split('\n')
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
// mais rasa): os "return" de funções internas (useMemo, map, useEffect, funções
// auxiliares) ficam de fora, porque algum nível acima deles não é bloco de controle.
const CONTROL_BLOCK = /^(?:\}\s*)?(?:if|else|for|while|do|try|catch|finally|switch)\b.*\{$|^(?:case\b.*|default\s*):\s*\{?$/
const IS_COMMENT = /^(?:\/\/|\/\*|\*|\{\/\*)/
function directReturns(source, name) {
  const body = functionBody(source, name)
  if (!body) return null
  const found = []
  const opener = []
  body.lines.forEach((line, index) => {
    const text = line.trim()
    if (!text || IS_COMMENT.test(text)) return
    const indent = line.length - line.trimStart().length
    opener[indent + 2] = CONTROL_BLOCK.test(text) ? 'controle' : 'outro'
    let inside = indent >= 2 && indent % 2 === 0
    for (let level = 4; inside && level <= indent; level += 2) inside = opener[level] === 'controle'
    if (!inside) return
    const statement = text.replace(/^(?:\}\s*)?(?:else\s+)?(?:if\s*\(.*?\)|else)\s*(?=return\b)/, '')
    const match = statement.match(/^return\b(.*)$/)
    if (!match) return
    let expression = match[1].trim()
    // "return" sozinho (fim de efeito, saída antecipada sem nada) não desenha nada.
    if (expression === '' || expression === ';') return
    let at = index
    while ((expression === '' || expression === '(' || IS_COMMENT.test(expression)) && at + 1 < body.lines.length) {
      at += 1
      expression = body.lines[at].trim()
    }
    const rootLine = body.offset + at
    // Raiz com os atributos em várias linhas: junta até fechar a tag de abertura.
    while (/^\(?\s*<[\w.]/.test(expression) && !expression.includes('>') && at + 1 < body.lines.length) {
      at += 1
      expression = `${expression} ${body.lines[at].trim()}`
    }
    found.push({ line: rootLine, expression: expression.replace(/^\(\s*/, '') })
  })
  return found
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}=(?:"([^"]*)"|\\{([^}]*)\\})`))
  return match ? (match[1] ?? match[2]) : null
}

function rootProblems(source, name, label) {
  const returns = directReturns(source, name)
  if (!returns) return [`${label}: não achei a função ${name || 'da página (export default function)'}`]
  if (!returns.length) return [`${label}: a função não tem return no corpo (a guarda não sabe conferir esta página)`]
  const problems = []
  for (const { line, expression } of returns) {
    const where = `${label}:${line}`
    if (NON_PAGE_RETURNS.some((pattern) => pattern.test(expression))) continue
    const tag = expression.match(/^<([\w.]+)([^>]*)/)
    const classes = tag ? (attribute(tag[2], 'className') || '') : ''
    if (tag && tag[1] !== 'PageContainer' && /\bmax-w-/.test(classes) && /\bmx-auto\b/.test(classes)) {
      problems.push(`${where}: max-w com mx-auto na raiz (<${tag[1]} className="${classes}">); use <PageContainer size="leitura|padrao|largo">`)
      continue
    }
    if (!tag || tag[1] !== 'PageContainer') {
      problems.push(`${where}: a raiz da página não é <PageContainer> (achei "${expression.slice(0, 60)}")`)
      continue
    }
    if (/\bmax-w-|\bmx-auto\b/.test(classes)) problems.push(`${where}: <PageContainer> com largura ou centralização no className ("${classes}"); a largura vem do size`)
    const size = attribute(tag[2], 'size')
    if (size !== null && !Object.prototype.hasOwnProperty.call(PAGE_CONTAINER_SIZES, size)) problems.push(`${where}: size="${size}" não existe (use leitura, padrao ou largo)`)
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
