import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANNOUNCE_DELAY_MS, announce, clearAnnouncements } from './announce'

// Fase 4, AG12 (contrato M-ANUNCIO; ACS-X4): um anunciador só para o leitor de tela, com as
// regiões criadas sob demanda no <body>, fora do #root.

function regions(level) {
  return Array.from(document.body.children).filter((el) => el.getAttribute('data-anunciador') === level)
}

function region(level) {
  return regions(level)[0] || null
}

describe('[UC-CASCA-001] announce: regiões polite e assertive sob demanda no body', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearAnnouncements()
    regions('polite').concat(regions('assertive')).forEach((el) => el.remove())
  })
  afterEach(() => {
    clearAnnouncements()
    vi.useRealTimers()
  })

  it('não cria nada antes da primeira chamada', () => {
    expect(region('polite')).toBeNull()
    expect(region('assertive')).toBeNull()
  })

  it('polite: role=status, aria-live=polite, aria-atomic, sr-only, filha direta do body e fora do #root', () => {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    try {
      expect(announce('Ana Souza: falta.')).toBe(true)
      const el = region('polite')
      expect(el).not.toBeNull()
      expect(el.parentElement).toBe(document.body)
      expect(root.contains(el)).toBe(false)
      expect(el).toHaveAttribute('role', 'status')
      expect(el).toHaveAttribute('aria-live', 'polite')
      expect(el).toHaveAttribute('aria-atomic', 'true')
      expect(el).toHaveClass('sr-only')
      expect(el.style.position).toBe('absolute')
      expect(el.style.width).toBe('1px')
      expect(el.style.overflow).toBe('hidden')
      expect(el).toHaveAttribute('data-testid', 'anunciador-polite')
      expect(region('assertive')).toBeNull()
    } finally {
      root.remove()
    }
  })

  it('assertive: role=alert e aria-live=assertive, separada da polite', () => {
    announce('Tempo esgotado.', { politeness: 'assertive' })
    const el = region('assertive')
    expect(el).toHaveAttribute('role', 'alert')
    expect(el).toHaveAttribute('aria-live', 'assertive')
    expect(el).toHaveAttribute('aria-atomic', 'true')
    expect(region('polite')).toBeNull()
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(el).toHaveTextContent('Tempo esgotado.')
  })

  it('o texto entra só depois da espera de 50 ms, com a região já no documento', () => {
    expect(ANNOUNCE_DELAY_MS).toBe(50)
    announce('Salvo.')
    const el = region('polite')
    expect(el.textContent).toBe('')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS - 1)
    expect(el.textContent).toBe('')
    vi.advanceTimersByTime(1)
    expect(el.textContent).toBe('Salvo.')
  })

  it('a mesma frase repetida é limpa e escrita de novo (o leitor de tela lê outra vez)', () => {
    announce('Código copiado.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    const el = region('polite')
    expect(el.textContent).toBe('Código copiado.')
    const observer = new MutationObserver(() => {})
    observer.observe(el, { childList: true, characterData: true, subtree: true })
    announce('Código copiado.')
    expect(el.textContent).toBe('')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(el.textContent).toBe('Código copiado.')
    // Duas mudanças de verdade no DOM: o texto saiu e entrou de novo.
    const records = observer.takeRecords()
    observer.disconnect()
    expect(records.some((r) => r.removedNodes.length > 0)).toBe(true)
    expect(records.some((r) => Array.from(r.addedNodes).some((n) => n.textContent === 'Código copiado.'))).toBe(true)
  })

  it('muitas chamadas usam sempre as mesmas duas regiões', () => {
    for (let i = 0; i < 5; i += 1) {
      announce(`Mensagem ${i}`)
      announce(`Erro ${i}`, { politeness: 'assertive' })
      vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    }
    expect(regions('polite')).toHaveLength(1)
    expect(regions('assertive')).toHaveLength(1)
    expect(document.body.querySelectorAll('[aria-live]').length).toBe(2)
  })

  it('duas chamadas antes da espera: vale a última', () => {
    announce('Primeira.')
    announce('Segunda.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('Segunda.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 4)
    expect(region('polite').textContent).toBe('Segunda.')
  })

  it('polite e assertive não se atrapalham', () => {
    announce('Ana Souza: presente.')
    announce('Sem conexão.', { politeness: 'assertive' })
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('Ana Souza: presente.')
    expect(region('assertive').textContent).toBe('Sem conexão.')
  })

  it('valor desconhecido de politeness vira polite', () => {
    announce('Oi.', { politeness: 'off' })
    announce('Oi de novo.', { politeness: 'ASSERTIVE' })
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('assertive')).toBeNull()
    expect(region('polite').textContent).toBe('Oi de novo.')
  })

  it('quebras de linha e espaços repetidos viram uma linha; número vira texto', () => {
    announce('  Prova\n  enviada.\t ')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('Prova enviada.')
    announce(3)
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('3')
  })

  it('mensagem vazia, nula ou objeto só limpa a região e cancela a que ia entrar', () => {
    announce('Salvo.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    announce('Vai ser cancelada.')
    expect(announce('   ')).toBe(false)
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('')
    expect(announce(null)).toBe(false)
    expect(announce({ texto: 'x' })).toBe(false)
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(region('polite').textContent).toBe('')
  })

  it('clearAnnouncements limpa as duas regiões e cancela o que estava para ser escrito', () => {
    announce('Ana Souza: falta.')
    announce('Tempo esgotado.', { politeness: 'assertive' })
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    announce('Pendente.')
    clearAnnouncements()
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 2)
    expect(region('polite').textContent).toBe('')
    expect(region('assertive').textContent).toBe('')
  })

  it('clearAnnouncements({ removeRegions: true }) tira as regiões do body e cancela o pendente', () => {
    announce('Salvo.')
    announce('Tempo esgotado.', { politeness: 'assertive' })
    clearAnnouncements({ removeRegions: true })
    expect(region('polite')).toBeNull()
    expect(region('assertive')).toBeNull()
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 2)
    // O aviso cancelado não recria a região.
    expect(region('polite')).toBeNull()
    expect(region('assertive')).toBeNull()
    // A próxima chamada cria de novo, uma região só.
    announce('Salvo de novo.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(regions('polite')).toHaveLength(1)
    expect(region('polite')).toHaveTextContent('Salvo de novo.')
  })

  it('clearAnnouncements sem nenhuma região não cria nada nem quebra', () => {
    expect(() => clearAnnouncements()).not.toThrow()
    expect(region('polite')).toBeNull()
  })

  it('se alguém tirar a região do documento, a próxima chamada cria de novo', () => {
    announce('Primeira.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    region('polite').remove()
    announce('Segunda.')
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(regions('polite')).toHaveLength(1)
    expect(region('polite').textContent).toBe('Segunda.')
  })

  it('a região tirada durante a espera volta com o texto', () => {
    announce('Durante a espera.')
    region('polite').remove()
    vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
    expect(regions('polite')).toHaveLength(1)
    expect(region('polite').textContent).toBe('Durante a espera.')
  })
})

// O setup dos testes (web/src/test/setup.js) tira as regiões do <body> entre um teste e
// outro: sem isso, a região vazia do teste anterior faz um getByRole('status') ou
// getByRole('alert') sem nome achar dois elementos no teste seguinte (ExamRunner, AppShell).
// Os dois casos rodam em ordem e de propósito sem limpeza própria.
describe('[UC-CASCA-001] announce: a região não passa de um teste para o outro', () => {
  it('1º teste: anuncia nas duas regiões e não limpa', () => {
    vi.useFakeTimers()
    try {
      announce('Salvo às 10:00.')
      announce('Tempo esgotado.', { politeness: 'assertive' })
      vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
      expect(screen.getByRole('status')).toHaveTextContent('Salvo às 10:00.')
      expect(screen.getByRole('alert')).toHaveTextContent('Tempo esgotado.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('2º teste: nenhuma região sobrou e o role=status/role=alert da tela é o único', () => {
    expect(document.body.querySelector('[data-anunciador]')).toBeNull()
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    status.textContent = 'Salvo às 10:00'
    const alerta = document.createElement('p')
    alerta.setAttribute('role', 'alert')
    alerta.textContent = 'Sem conexão'
    document.body.append(status, alerta)
    try {
      expect(screen.getByRole('status')).toBe(status)
      expect(screen.getByRole('alert')).toBe(alerta)
    } finally {
      status.remove()
      alerta.remove()
    }
  })
})
