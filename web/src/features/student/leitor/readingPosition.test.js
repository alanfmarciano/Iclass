import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  READING_POSITION_MAX,
  READING_POSITION_PREFIX,
  annotationIdForNew,
  clearReadingPosition,
  currentReadingPosition,
  findParagraph,
  followTargetWhileImagesLoad,
  loadReadingPosition,
  locateAnnotations,
  readerParagraphs,
  readingLineTop,
  readingPositionKey,
  readingPositionTarget,
  STICKY_NOTICE_GAP,
  saveReadingPosition,
  scrollAreaTop,
  scrollParent,
  stickyNoticeLayout,
} from './readingPosition'

// Fase 4, AG3 (G3-S2; UXA-11 e UXA-18, D5 e D7 do G3, contrato C-G3-5): a posição de
// leitura não era guardada, e a anotação ficava presa ao número do parágrafo: com a
// apostila editada, o destaque caía no parágrafo errado.

function article(html) {
  const root = document.createElement('article')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('[UC-LEITOR-004] anotação achada pelo trecho quando o pN não bate', () => {
  const ORIGINAL = '<h1>Redes</h1><p>Primeiro parágrafo.</p><p>A rede local liga os computadores.</p><ul><li>Cabo</li><li>Switch</li></ul><blockquote><p>Citação</p></blockquote>'

  it('conta p, li e blockquote na ordem do texto (o blockquote e o p de dentro contam os dois)', () => {
    const nodes = readerParagraphs(article(ORIGINAL))
    expect(nodes.map((node) => node.textContent)).toEqual(['Primeiro parágrafo.', 'A rede local liga os computadores.', 'Cabo', 'Switch', 'Citação', 'Citação'])
  })

  it('anotação no lugar fica no pN; com um parágrafo novo antes, vai para o que começa com o trecho', () => {
    const annotations = {
      p2: { highlightedText: 'A rede local liga os computadores.', note: 'cai na prova' },
      p3: { highlightedText: 'Cabo', note: '' },
    }
    const same = locateAnnotations(readerParagraphs(article(ORIGINAL)), annotations)
    expect(same.byRecord.get('p2').textContent).toBe('A rede local liga os computadores.')
    expect(same.missing).toEqual([])

    document.body.innerHTML = ''
    const edited = readerParagraphs(article(ORIGINAL.replace('<p>Primeiro', '<p>Parágrafo novo do professor.</p><p>Primeiro')))
    const moved = locateAnnotations(edited, annotations)
    expect(moved.byRecord.get('p2')).toBe(edited[2])
    expect(moved.byRecord.get('p3')).toBe(edited[3])
    expect(moved.byNode.get(edited[2])).toBe('p2')
    // O parágrafo que está hoje no p2 não tem anotação.
    expect(moved.byNode.has(edited[1])).toBe(false)
  })

  it('trecho que sumiu do texto fica em missing; anotação antiga sem trecho fica no lugar', () => {
    const nodes = readerParagraphs(article(ORIGINAL))
    const result = locateAnnotations(nodes, {
      p1: { highlightedText: '', note: 'nota antiga' },
      p2: { highlightedText: 'Texto que o professor apagou', note: 'x' },
      p40: { highlightedText: '', note: 'sem lugar' },
      geral: { highlightedText: 'Switch', note: 'formato antigo' },
    })
    expect(result.byRecord.get('p1')).toBe(nodes[0])
    expect(result.byRecord.get('geral')).toBe(nodes[3])
    expect(result.missing.sort()).toEqual(['p2', 'p40'])
  })

  it('trecho repetido: o parágrafo mais perto do lugar antigo, e cada parágrafo com uma anotação só', () => {
    const nodes = readerParagraphs(article('<p>Sim.</p><p>Outro</p><p>Sim.</p><p>Mais</p><p>Fim</p>'))
    const result = locateAnnotations(nodes, {
      p4: { highlightedText: 'Sim.', note: 'a' },
      p2: { highlightedText: 'Sim.', note: 'b' },
    })
    // p4 (posição 3): o "Sim." da posição 2 está mais perto que o da posição 0.
    expect(result.byRecord.get('p4')).toBe(nodes[2])
    // p2: o da posição 2 já está com o p4, fica o da posição 0.
    expect(result.byRecord.get('p2')).toBe(nodes[0])
  })

  it('findParagraph confere o trecho, procura quando não bate e aceita espaços diferentes', () => {
    const nodes = readerParagraphs(article('<p>Um   dois\ntrês</p><p>Quatro</p>'))
    expect(findParagraph(nodes, 'p1', 'Um dois três')).toBe(nodes[0])
    expect(findParagraph(nodes, 'p1', 'Quatro')).toBe(nodes[1])
    expect(findParagraph(nodes, 'p2', '')).toBe(nodes[1])
    expect(findParagraph(nodes, 'p9', 'Nada')).toBeNull()
    expect(findParagraph(nodes, 'x', 'Quatro')).toBe(nodes[1])
  })

  it('anotação nova não apaga a deslocada: usa o pN do lugar quando está livre, senão o primeiro livre depois do fim', () => {
    expect(annotationIdForNew(1, 5, {})).toBe('p2')
    expect(annotationIdForNew(1, 5, { p2: { note: 'deslocada' } })).toBe('p6')
    expect(annotationIdForNew(1, 5, { p2: {}, p6: {}, p7: {} })).toBe('p8')
    expect(annotationIdForNew(7, 5, { p8: {} })).toBe('p9')
  })
})

describe('[UC-LEITOR-004] posição de leitura no aparelho (localStorage)', () => {
  const target = { email: 'Ana@Escola.local', courseId: 'DES', unitKey: 'Apostila_DES_2' }

  it('grava, lê e apaga pela chave do aluno, curso e unidade; a chave não leva o e-mail', () => {
    expect(saveReadingPosition(target, { paragrafo: 'p7', trecho: 'Cada máquina', secao: 'sec-enderecos' }, 1000)).toBe(true)
    const key = readingPositionKey(target)
    expect(key.startsWith(READING_POSITION_PREFIX)).toBe(true)
    expect(key.endsWith(':DES:Apostila_DES_2')).toBe(true)
    expect(key.toLowerCase()).not.toContain('ana@escola.local')
    // Mesmo aluno com o e-mail em outra caixa: mesma chave; outro aluno: outra.
    expect(readingPositionKey({ ...target, email: 'ana@escola.local' })).toBe(key)
    expect(readingPositionKey({ ...target, email: 'bia@escola.local' })).not.toBe(key)
    expect(loadReadingPosition(target)).toEqual({ paragrafo: 'p7', trecho: 'Cada máquina', secao: 'sec-enderecos', em: 1000 })
    expect(loadReadingPosition({ ...target, email: 'bia@escola.local' })).toBeNull()

    // Voltar ao começo (posição null) apaga.
    saveReadingPosition(target, null)
    expect(localStorage.getItem(key)).toBeNull()
    saveReadingPosition(target, { paragrafo: 'p2' })
    clearReadingPosition(target)
    expect(loadReadingPosition(target)).toBeNull()
  })

  it('valor estranho guardado (JSON quebrado, id inválido) vira "sem posição"', () => {
    localStorage.setItem(readingPositionKey(target), '{quebrado')
    expect(loadReadingPosition(target)).toBeNull()
    localStorage.setItem(readingPositionKey(target), JSON.stringify({ paragrafo: '<img>', secao: 'javascript:x' }))
    expect(loadReadingPosition(target)).toBeNull()
    localStorage.setItem(readingPositionKey(target), JSON.stringify({ secao: 'sec-ok', trecho: 'x'.repeat(500) }))
    expect(loadReadingPosition(target)).toEqual({ paragrafo: '', trecho: 'x'.repeat(120), secao: 'sec-ok', em: 0 })
  })

  it('localStorage que lança (modo privado, cota cheia, bloqueado) não quebra nada', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('SecurityError') })
    expect(() => saveReadingPosition(target, { paragrafo: 'p3' })).not.toThrow()
    expect(saveReadingPosition(target, { paragrafo: 'p3' })).toBe(false)
    expect(loadReadingPosition(target)).toBeNull()
    expect(() => clearReadingPosition(target)).not.toThrow()
    expect(() => saveReadingPosition(target, null)).not.toThrow()
  })

  it('window.localStorage que lança ao ser lido também não quebra', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('SecurityError') } })
    try {
      expect(saveReadingPosition(target, { paragrafo: 'p3' })).toBe(false)
      expect(loadReadingPosition(target)).toBeNull()
      expect(() => clearReadingPosition(target)).not.toThrow()
    } finally {
      Object.defineProperty(window, 'localStorage', descriptor)
    }
  })

  it(`guarda no máximo ${READING_POSITION_MAX} posições: as mais antigas saem, o resto do localStorage fica`, () => {
    localStorage.setItem('iclass-v3-auth', '{"x":1}')
    for (let i = 0; i < READING_POSITION_MAX; i += 1) {
      saveReadingPosition({ ...target, unitKey: `U${i}` }, { paragrafo: 'p2' }, 1000 + i)
    }
    saveReadingPosition({ ...target, unitKey: 'nova' }, { paragrafo: 'p2' }, 99999)
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(READING_POSITION_PREFIX))
    expect(keys).toHaveLength(READING_POSITION_MAX)
    expect(loadReadingPosition({ ...target, unitKey: 'U0' })).toBeNull()
    expect(loadReadingPosition({ ...target, unitKey: 'U1' })).not.toBeNull()
    expect(loadReadingPosition({ ...target, unitKey: 'nova' })).not.toBeNull()
    expect(localStorage.getItem('iclass-v3-auth')).toBe('{"x":1}')
  })
})

describe('[UC-LEITOR-004] onde o aluno está e onde retomar', () => {
  let root
  beforeEach(() => {
    root = article('<h1 id="sec-a">A</h1><p>Um</p><h2 id="sec-b">B</h2><p>Dois</p><p>Três parágrafo longo</p><h2 id="sec-c">C</h2><p>Quatro</p>')
  })

  function placeAt(tops) {
    // Cada elemento com 100 px de altura, na posição dada (o topo da área que rola é 72).
    const all = Array.from(root.querySelectorAll('h1, h2, p'))
    all.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ top: tops[i], bottom: tops[i] + 100, left: 0, right: 0, width: 0, height: 100 })
    })
  }

  it('primeiro parágrafo ainda à vista abaixo do topo e o último título que passou', () => {
    placeAt([-300, -200, -100, -50, 90, 200, 300])
    expect(currentReadingPosition(root, 72)).toEqual({ paragrafo: 'p3', trecho: 'Três parágrafo longo', secao: 'sec-b' })
  })

  it('no começo do texto não há posição (nada a retomar)', () => {
    placeAt([80, 180, 280, 380, 480, 580, 680])
    expect(currentReadingPosition(root, 72)).toBeNull()
    expect(currentReadingPosition(null, 0)).toBeNull()
  })

  it('passou do fim do texto (Anterior/Próxima, Caderno ou Fórum abaixo): guarda o último parágrafo, não apaga', () => {
    // Revisão do AG3: com todos os parágrafos acima do topo a função devolvia null, e o
    // saveReadingPosition(null) apagava a posição de quem desceu até o fórum.
    placeAt([-900, -800, -700, -600, -500, -400, -300])
    expect(currentReadingPosition(root, 72)).toEqual({ paragrafo: 'p4', trecho: 'Quatro', secao: 'sec-c' })
    const target = { email: 'ana@x.local', courseId: 'DES', unitKey: 'U' }
    saveReadingPosition(target, { paragrafo: 'p3', trecho: 'Três' })
    saveReadingPosition(target, currentReadingPosition(root, 72))
    expect(loadReadingPosition(target)).toMatchObject({ paragrafo: 'p4', trecho: 'Quatro' })
    // Texto sem parágrafo nenhum: nada a guardar.
    expect(currentReadingPosition(article('<h1 id="sec-x">X</h1>'), 0)).toBeNull()
  })

  it('retoma pelo parágrafo (conferido pelo trecho) ou, sem ele, pelo título da seção', () => {
    const paragraphs = readerParagraphs(root)
    expect(readingPositionTarget(root, { paragrafo: 'p3', trecho: 'Três', secao: 'sec-b' })).toBe(paragraphs[2])
    // O texto mudou: o p3 de hoje não começa com o trecho, mas o p4 sim.
    expect(readingPositionTarget(root, { paragrafo: 'p3', trecho: 'Quatro', secao: 'sec-b' })).toBe(paragraphs[3])
    expect(readingPositionTarget(root, { paragrafo: 'p3', trecho: 'Sumiu', secao: 'sec-c' }).id).toBe('sec-c')
    expect(readingPositionTarget(root, { paragrafo: '', trecho: '', secao: 'sec-x' })).toBeNull()
    expect(readingPositionTarget(root, null)).toBeNull()
  })
})

describe('[UC-LEITOR-004] retomada segue o alvo enquanto as imagens acima carregam', () => {
  // Revisão do AG3: as figuras (loading=lazy, sem altura) que chegavam depois da rolagem
  // empurravam o parágrafo retomado para fora da tela.
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function imageLoads(img, type = 'load') {
    img.dispatchEvent(new Event(type))
    vi.advanceTimersByTime(20)
  }

  it('cada imagem que carrega (ou falha) rola de novo até o alvo', () => {
    const root = article('<p><img src="a.png" alt=""></p><p>Alvo</p><p><img src="b.png" alt=""></p>')
    const [a, b] = root.querySelectorAll('img')
    const scroll = vi.fn()
    const stop = followTargetWhileImagesLoad(root, scroll)
    imageLoads(a)
    expect(scroll).toHaveBeenCalledTimes(1)
    imageLoads(b, 'error')
    expect(scroll).toHaveBeenCalledTimes(2)
    // Um <p> que dispara 'load' (não é imagem) não conta.
    root.querySelector('p').dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(20)
    expect(scroll).toHaveBeenCalledTimes(2)
    stop()
    imageLoads(a)
    expect(scroll).toHaveBeenCalledTimes(2)
  })

  it('para quando o aluno rola por conta própria (roda, toque, tecla) ou o tempo acaba', () => {
    const root = article('<p><img src="a.png" alt=""></p><p>Alvo</p>')
    const img = root.querySelector('img')
    for (const event of [new Event('wheel'), new Event('touchstart'), new KeyboardEvent('keydown', { key: 'PageDown' })]) {
      const scroll = vi.fn()
      followTargetWhileImagesLoad(root, scroll)
      window.dispatchEvent(event)
      imageLoads(img)
      expect(scroll).not.toHaveBeenCalled()
    }
    const scroll = vi.fn()
    followTargetWhileImagesLoad(root, scroll, { timeoutMs: 1000 })
    vi.advanceTimersByTime(1001)
    imageLoads(img)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('o fim da animação de entrada de um ancestral (.app-enter) rola de novo; a de outro elemento, não', () => {
    const enter = document.createElement('div')
    enter.className = 'app-enter'
    const other = document.createElement('div')
    const root = document.createElement('article')
    root.innerHTML = '<p>Alvo</p>'
    enter.appendChild(root)
    document.body.append(enter, other)
    const scroll = vi.fn()
    const stop = followTargetWhileImagesLoad(root, scroll)
    other.dispatchEvent(new Event('animationend', { bubbles: true }))
    root.querySelector('p').dispatchEvent(new Event('animationend', { bubbles: true }))
    vi.advanceTimersByTime(20)
    expect(scroll).not.toHaveBeenCalled()
    enter.dispatchEvent(new Event('animationend', { bubbles: true }))
    vi.advanceTimersByTime(20)
    expect(scroll).toHaveBeenCalledTimes(1)
    stop()
    enter.dispatchEvent(new Event('animationend', { bubbles: true }))
    vi.advanceTimersByTime(20)
    expect(scroll).toHaveBeenCalledTimes(1)
    enter.remove()
    other.remove()
  })

  it('sem raiz ou sem função não quebra', () => {
    expect(() => followTargetWhileImagesLoad(null, () => {})()).not.toThrow()
    expect(() => followTargetWhileImagesLoad(article('<p>x</p>'), null)()).not.toThrow()
  })
})

describe('[UC-LEITOR-004] aviso de retomada preso no topo não cobre o alvo', () => {
  afterEach(() => { document.body.innerHTML = '' })

  // jsdom não faz layout: a área que rola e o aviso ganham medidas à mão.
  function scroller({ padding = 27, scrolls = true } = {}) {
    const main = document.createElement('main')
    main.style.overflowY = 'auto'
    main.style.paddingTop = `${padding}px`
    Object.defineProperty(main, 'scrollHeight', { value: scrolls ? 3000 : 600 })
    Object.defineProperty(main, 'clientHeight', { value: 600 })
    main.getBoundingClientRect = () => ({ top: 72, bottom: 672, left: 0, right: 375, width: 375, height: 600 })
    const notice = document.createElement('div')
    notice.getBoundingClientRect = () => ({ top: 99, bottom: 147, left: 0, right: 375, width: 375, height: 48 })
    const wrapper = document.createElement('div')
    wrapper.appendChild(notice)
    main.appendChild(wrapper)
    document.body.appendChild(main)
    return { main, notice }
  }

  it('o aviso sobe até a folga abaixo do topo da área (o sticky conta do padding) e o alvo desce a altura dele', () => {
    const { main, notice } = scroller()
    expect(scrollParent(notice)).toBe(main)
    expect(scrollAreaTop(notice)).toBe(72)
    // Preso a 8 px do topo do <main> (27 - 19), o aviso vai até 8 + 48; o alvo, 8 px abaixo.
    expect(stickyNoticeLayout(notice)).toEqual({ top: STICKY_NOTICE_GAP - 27, offset: STICKY_NOTICE_GAP + 48 + STICKY_NOTICE_GAP })
  })

  it('sem área que rola (a janela rola): o aviso fica no topo e o alvo desce a altura dele e a folga; sem aviso, nada', () => {
    const { notice } = scroller({ scrolls: false })
    expect(scrollParent(notice)).toBeNull()
    expect(scrollAreaTop(notice)).toBe(0)
    expect(stickyNoticeLayout(notice)).toEqual({ top: 0, offset: 48 + STICKY_NOTICE_GAP })
    expect(stickyNoticeLayout(null)).toEqual({ top: 0, offset: 0 })
  })
})

// Pendência do AG3 (fase4-pre, AGpend): a posição era medida do topo da área que rola, e o
// aviso preso no topo cobre o parágrafo de antes do retomado: cada vez que o aluno reabria
// a unidade sem rolar, a posição recuava um parágrafo (p20, p19, p18...).
describe('[UC-LEITOR-004] linha de leitura abaixo do aviso de retomada preso no topo', () => {
  afterEach(() => { document.body.innerHTML = '' })

  function box(top, bottom) {
    return () => ({ top, bottom, left: 0, right: 375, width: 375, height: bottom - top })
  }

  it('com o aviso preso, o parágrafo por baixo dele não conta como à vista', () => {
    const root = article('<p>Um</p><p>Dois</p><p>Três</p><p>Quatro</p>')
    const [p1, p2, p3, p4] = root.querySelectorAll('p')
    p1.getBoundingClientRect = box(-300, -200)
    // O aviso cobre de 8 a 56; o retomado (p3) começa 8 px abaixo dele.
    p2.getBoundingClientRect = box(10, 60)
    p3.getBoundingClientRect = box(64, 120)
    p4.getBoundingClientRect = box(130, 200)
    const notice = document.createElement('div')
    notice.getBoundingClientRect = box(8, 56)
    document.body.appendChild(notice)
    expect(readingLineTop(root, notice)).toBe(56 + STICKY_NOTICE_GAP)
    expect(currentReadingPosition(root, readingLineTop(root, notice))).toMatchObject({ paragrafo: 'p3', trecho: 'Três' })
    // Sem descontar o aviso, era o p2 (a posição recuava).
    expect(currentReadingPosition(root, readingLineTop(root))).toMatchObject({ paragrafo: 'p2' })
  })

  it('aviso vazio (sem altura) ou que já saiu por cima da área: vale o topo da área que rola', () => {
    const root = article('<p>Um</p>')
    const notice = document.createElement('div')
    notice.getBoundingClientRect = box(0, 0)
    expect(readingLineTop(root, notice)).toBe(0)
    notice.getBoundingClientRect = box(-120, -60)
    expect(readingLineTop(root, notice)).toBe(0)
    expect(readingLineTop(root, null)).toBe(0)
  })
})
