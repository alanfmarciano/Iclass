import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markdownToHtml } from '../../../lib/contentMarkdown'
import { COPY_FEEDBACK_MS, codeBlockLabel, codeBlockText, enhanceContent } from './enhanceContent'
import { clickFromControlInside } from './anotarTrechos'
import { readerParagraphs } from './readingPosition'

// Fase 4, AG6 (G3-S5; CRIT-10, D3 do G3): no leitor, o código da apostila não tinha o nome
// da linguagem nem um jeito de copiar; no celular, a seleção com o dedo cortava o código.
// Antes este módulo não existia.

const copyMock = vi.hoisted(() => ({ copyText: vi.fn() }))
vi.mock('../../../lib/clipboard', () => ({ copyText: copyMock.copyText }))

const MARKDOWN = [
  '# Exemplo',
  '',
  'Antes do código.',
  '',
  '```python',
  'def soma(a, b):',
  '    return a + b',
  '```',
  '',
  '- Passo com código:',
  '',
  '  ```',
  '  SE x > 1',
  '  ```',
  '',
  '> Citação.',
].join('\n')

function mount(markdown = MARKDOWN) {
  const root = document.createElement('article')
  root.innerHTML = markdownToHtml(markdown, { leitor: true })
  document.body.appendChild(root)
  return root
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  copyMock.copyText.mockReset()
  copyMock.copyText.mockResolvedValue('copied')
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('[UC-CONTEUDO-003] faixa "Linguagem · Copiar" dos blocos de código (enhanceContent.js)', () => {
  it('cada <pre> ganha em cima a faixa com a linguagem e o botão com nome acessível', () => {
    const root = mount()
    const cleanup = enhanceContent(root)
    const bands = root.querySelectorAll('.codigo-faixa')
    expect(bands).toHaveLength(2)
    expect(bands[0].nextElementSibling.tagName).toBe('PRE')
    expect(bands[0].dataset.linguagem).toBe('Python')
    expect(bands[1].dataset.linguagem).toBe('Código')
    const buttons = root.querySelectorAll('button[data-copiar-codigo]')
    expect(buttons[0].getAttribute('type')).toBe('button')
    expect(buttons[0].getAttribute('aria-label')).toBe('Copiar código Python')
    expect(buttons[1].getAttribute('aria-label')).toBe('Copiar código')
    expect(buttons[0].querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(2)
    cleanup()
  })

  it('a faixa não tem texto: os trechos pN das anotações, a busca e a posição de leitura não mudam', () => {
    const root = mount()
    const before = readerParagraphs(root).map((node) => node.textContent)
    const articleText = root.textContent
    const cleanup = enhanceContent(root)
    expect(Array.from(root.querySelectorAll('.codigo-faixa')).map((band) => band.textContent)).toEqual(['', ''])
    expect(readerParagraphs(root).map((node) => node.textContent)).toEqual(before)
    expect(root.textContent).toBe(articleText)
    // Nem p, li ou blockquote novos (a contagem pN é a mesma).
    expect(readerParagraphs(root)).toHaveLength(before.length)
    cleanup()
  })

  it('chamar de novo não duplica a faixa, e a função de volta tira faixas e o clique', async () => {
    const root = mount()
    const first = enhanceContent(root)
    const second = enhanceContent(root)
    expect(root.querySelectorAll('.codigo-faixa')).toHaveLength(2)
    second()
    first()
    expect(root.querySelectorAll('.codigo-faixa')).toHaveLength(0)
    root.querySelector('pre').click()
    await flush()
    expect(copyMock.copyText).not.toHaveBeenCalled()
  })

  it('Copiar manda o código sem a quebra de linha do fim, mostra "Copiado" por 2 s e avisa quem chamou', async () => {
    vi.useFakeTimers()
    const root = mount()
    const onCopy = vi.fn()
    const cleanup = enhanceContent(root, { onCopy })
    const button = root.querySelector('button[data-copiar-codigo]')
    // O clique pode chegar no ícone, dentro do botão.
    button.querySelector('svg path').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(0)
    expect(copyMock.copyText).toHaveBeenCalledWith('def soma(a, b):\n    return a + b')
    expect(button.dataset.estado).toBe('copiado')
    expect(onCopy).toHaveBeenCalledWith({ result: 'copied', text: 'def soma(a, b):\n    return a + b', label: 'Python' })
    await vi.advanceTimersByTimeAsync(COPY_FEEDBACK_MS - 1)
    expect(button.dataset.estado).toBe('copiado')
    await vi.advanceTimersByTimeAsync(1)
    expect(button.dataset.estado).toBe('pronto')
    cleanup()
  })

  it('o navegador não deixou copiar (http://IP): avisa com result "manual" para abrir o ManualCopyModal', async () => {
    copyMock.copyText.mockResolvedValue('manual')
    const root = mount()
    const onCopy = vi.fn()
    const cleanup = enhanceContent(root, { onCopy })
    const button = root.querySelectorAll('button[data-copiar-codigo]')[1]
    button.click()
    await flush()
    expect(onCopy).toHaveBeenCalledWith({ result: 'manual', text: 'SE x > 1', label: 'Código' })
    expect(button.dataset.estado).toBe('pronto')
    cleanup()
  })

  it('dois cliques seguidos copiam uma vez; clicar no código (fora do botão) não copia', async () => {
    let resolve
    copyMock.copyText.mockImplementation(() => new Promise((done) => { resolve = done }))
    const root = mount()
    const cleanup = enhanceContent(root)
    const button = root.querySelector('button[data-copiar-codigo]')
    button.click()
    button.click()
    root.querySelector('pre code').click()
    expect(copyMock.copyText).toHaveBeenCalledTimes(1)
    resolve('copied')
    await flush()
    cleanup()
  })

  it('o botão dentro de um item de lista é um controle: o clique nele não abre a anotação do item', () => {
    const root = mount()
    const cleanup = enhanceContent(root)
    const li = root.querySelector('li')
    const button = li.querySelector('button[data-copiar-codigo]')
    expect(button).not.toBeNull()
    expect(clickFromControlInside({ target: button }, li)).toBe(true)
    expect(clickFromControlInside({ target: button.querySelector('svg') }, li)).toBe(true)
    cleanup()
  })

  it('codeBlockText e codeBlockLabel', () => {
    const root = mount('```excel\n=SOMA(A1:A3)\n```\n\n<pre>sem code\n</pre>')
    const [excel, raw] = root.querySelectorAll('pre')
    expect(codeBlockLabel(excel)).toBe('Excel')
    expect(codeBlockText(excel)).toBe('=SOMA(A1:A3)')
    expect(codeBlockLabel(raw)).toBe('Código')
    expect(codeBlockText(raw)).toBe('sem code')
    expect(codeBlockText(null)).toBe('')
  })

  it('sem raiz não faz nada', () => {
    expect(typeof enhanceContent(null)).toBe('function')
  })
})
