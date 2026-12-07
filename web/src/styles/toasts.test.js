// Pilha de avisos e o elemento com o foco (fase 4, C1, rodada 2; contrato C8 do G1, WCAG
// 2.4.11). Lê styles/toasts.css como o navegador e confere que:
// - a rolagem até o foco (scroll-padding-bottom do <html> e dos <main>) deixa livre o espaço
//   da pilha (--toast-stack-space) além da faixa "Prova disponível" (erguida acima da barra de
//   baixo do Lumen por --exam-banner-lift), com seletor mais forte que
//   a regra de sempre do index.css (html, main), que continua lá;
// - o fim do <main> que rola nas cascas ganha o espaço da pilha enquanto há aviso;
// - os seletores ainda encontram as cascas (o <main> que rola do painel, do portal e da prova,
//   o .lumen-main e a barra .lumen-bottom-nav do LumenShell) e o ToastProvider importa o CSS.
// Antes, a 375 px na prova com o erro de envio aberto (que não some mais sozinho), o Tab levava
// o foco a "Reportar problema nesta questão" e a "Enviar prova" inteiros debaixo do erro.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOAST_STACK_VAR } from '../hooks/useToastBottomSpace'
import { BOTTOM_BARS } from '../hooks/useBottomBars'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '..')
const ler = (...partes) => readFileSync(join(SRC, ...partes), 'utf8')
const semComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

// Blocos 'seletor { corpo }' do CSS, com o seletor normalizado (uma vírgula e um espaço).
function blocos(css) {
  return Array.from(semComentarios(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)).map((m) => ({
    seletores: m[1].split(',').map((parte) => parte.trim().replace(/\s+/g, ' ')),
    corpo: m[2].replace(/\s+/g, ' ').trim(),
  }))
}

// Especificidade simples (ids, classes/pseudo-classes/atributos, tipos/pseudo-elementos).
function especificidade(seletor) {
  const ids = (seletor.match(/#[\w-]+/g) || []).length
  const classes = (seletor.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length
  const tipos = (seletor.replace(/\[[^\]]+\]|\.[\w-]+|#[\w-]+|:(?!:)[\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*|::[\w-]+/g) || []).length
  return ids * 10000 + classes * 100 + tipos
}

const TOASTS_CSS = ler('styles', 'toasts.css')

describe('[UC-TOAST-005] rolagem até o foco e fim da página com a pilha de avisos aberta', () => {
  it('scroll-padding-bottom do <html> e do <main> soma a pilha e a faixa, mais forte que o do index.css', () => {
    const bloco = blocos(TOASTS_CSS).find((b) => b.corpo.includes('scroll-padding-bottom'))
    expect(bloco).toBeTruthy()
    expect(bloco.seletores).toEqual([':root', ':root main'])
    expect(bloco.corpo).toBe(`scroll-padding-bottom: max(calc(var(--exam-banner-space, 0px) + var(--exam-banner-lift, 0px)), var(${TOAST_STACK_VAR}, 0px));`)
    // A regra de sempre (index.css, da casca) continua; a desta folha vence nos dois elementos.
    const indice = blocos(ler('index.css')).find((b) => b.corpo.startsWith('scroll-padding-bottom'))
    expect(indice.seletores).toEqual(['html', 'main'])
    expect(especificidade(':root')).toBeGreaterThan(especificidade('html'))
    expect(especificidade(':root main')).toBeGreaterThan(especificidade('main'))
  })

  it('o <main> que rola nas cascas ganha o espaço da pilha no fim, e só ele', () => {
    const bloco = blocos(TOASTS_CSS).find((b) => b.corpo.includes('content:'))
    expect(bloco.seletores).toEqual(['main.overflow-y-auto::after', '.lumen-main::after'])
    expect(bloco.corpo).toBe(`content: ''; display: block; height: var(${TOAST_STACK_VAR}, 0px);`)
    // Os <main> que rolam: painel (AppShell), portal (StudentShell), prova (StudentExamShell).
    for (const casca of [['components', 'layout', 'AppShell.jsx'], ['features', 'student', 'StudentShell.jsx'], ['features', 'student', 'StudentExamShell.jsx']]) {
      expect(ler(...casca)).toMatch(/<main className="[^"]*\boverflow-y-auto\b/)
    }
    const lumen = ler('components', 'layout', 'LumenShell.jsx')
    expect(lumen).toMatch(/<main [^>]*className="lumen-main"/)
    // A barra de baixo que a pilha e a faixa medem (BOTTOM_BARS) continua com o mesmo nome.
    for (const seletor of BOTTOM_BARS) expect(lumen).toContain(`className="${seletor.slice(1)}"`)
  })

  it('o ToastProvider carrega esta folha', () => {
    expect(ler('context', 'ToastProvider.jsx')).toContain("import '../styles/toasts.css'")
  })
})
