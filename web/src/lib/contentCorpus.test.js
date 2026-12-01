import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { markdownToHtml } from './contentMarkdown'
import { HIGHLIGHT_MAX_CHARS, codeLanguage, languageFamily } from './codeHighlight'

// Teste de corpus (fase 4, AG6; CRIT-10, G3-S5 do desenho): todas as apostilas de content/
// passam pelo modo leitor (o do aluno e da folha de impressão) sem lançar e sem mudar o
// texto. Uma regra nova do conversor que estrague uma apostila de verdade aparece aqui,
// com o nome do arquivo, antes de chegar à turma.

const CONTENT_DIR = join(__dirname, '../../../content')
const FILES = readdirSync(CONTENT_DIR).filter((name) => name.endsWith('.md')).sort()
const ALLOWED_CLASS = /^(?:language-[\w+#.-]+|tk-(?:kw|str|com|num|fn)|aviso-[\w-]+|tabela-rolagem|formula)$/

function parse(html) {
  return new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html').body.firstElementChild
}

function blockTexts(root) {
  return Array.from(root.querySelectorAll('pre')).map((pre) => pre.textContent)
}

function collapse(text) {
  return String(text || '').replace(/\s+/g, ' ').trim()
}

function paragraphTexts(root) {
  return Array.from(root.querySelectorAll('p, li, blockquote')).map((node) => node.textContent.replace(/\s+/g, ' ').trim())
}

describe('[UC-CONTEUDO-003] corpus: as apostilas de content/*.md no modo leitor', () => {
  it('há apostilas no corpus', () => {
    expect(FILES.length).toBeGreaterThan(10)
  })

  it.each(FILES)('%s: converte sem lançar, com o mesmo texto e só as classes permitidas', (name) => {
    const markdown = readFileSync(join(CONTENT_DIR, name), 'utf8')
    const leitor = parse(markdownToHtml(markdown, { leitor: true }))
    const padrao = parse(markdownToHtml(markdown))
    // O realce não muda o texto dos blocos nem a contagem pN das anotações (C-G3-5).
    expect(blockTexts(leitor)).toEqual(blockTexts(padrao))
    expect(paragraphTexts(leitor)).toEqual(paragraphTexts(padrao))
    // Nenhuma apostila atual vira fórmula nem aviso (AG7: os 'R$' e os '$A$1' do Excel
    // continuam texto) nem traz style ou classe de fora da lista.
    expect(leitor.querySelector('math, svg, script, style, iframe, [style]')).toBeNull()
    expect(leitor.querySelector('code.formula, [role="note"], .aviso-titulo')).toBeNull()
    expect(collapse(leitor.textContent)).toBe(collapse(padrao.textContent))
    expect(leitor.textContent.split('$').length).toBe(padrao.textContent.split('$').length)
    for (const el of leitor.querySelectorAll('[class]')) {
      for (const name of el.classList) expect(name, `classe "${name}" em ${el.tagName}`).toMatch(ALLOWED_CLASS)
    }
    // O realce só existe dentro de bloco de código com linguagem de uma família conhecida.
    for (const span of leitor.querySelectorAll('span[class^="tk-"]')) {
      const code = span.closest('pre > code')
      expect(code).not.toBeNull()
      expect(languageFamily(codeLanguage(code))).not.toBe('')
    }
    for (const pre of leitor.querySelectorAll('pre')) expect(pre.getAttribute('tabindex')).toBe('0')
  })

  // AG7 (G3-S6; CRIT-10): o cifrão das apostilas atuais é de preço (R$) ou de referência
  // de planilha ($A$1); nenhum vira fórmula (o teste de cada arquivo, acima, confere que o
  // texto do modo leitor é o mesmo do padrão, cifrões inclusive).
  it('há apostilas com cifrão (preço e planilha) no corpus', () => {
    const comCifrao = FILES.filter((name) => readFileSync(join(CONTENT_DIR, name), 'utf8').includes('$'))
    expect(comCifrao.length).toBeGreaterThan(10)
  })

  it('as fórmulas de planilha (```excel) das apostilas atuais saem realçadas', () => {
    const excel = []
    for (const name of FILES) {
      const markdown = readFileSync(join(CONTENT_DIR, name), 'utf8')
      if (!/^```excel\s*$/m.test(markdown)) continue
      const root = parse(markdownToHtml(markdown, { leitor: true }))
      root.querySelectorAll('pre > code.language-excel').forEach((code) => excel.push({ name, code }))
    }
    expect(excel.length).toBeGreaterThan(0)
    for (const { name, code } of excel) {
      expect(code.textContent.length).toBeLessThanOrEqual(HIGHLIGHT_MAX_CHARS)
      expect(code.querySelector('span.tk-fn'), `fórmula sem função realçada em ${name}`).not.toBeNull()
    }
  })
})
