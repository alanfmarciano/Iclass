import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MonthCalendar } from './MonthCalendar'

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get: mocks.get } }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const pad = (n) => String(n).padStart(2, '0')

describe('Calendário de presença da ficha do aluno', () => {
  it('[UC-PRESENCA-005] o acesso num dia não letivo não aparece como presença', async () => {
    const now = new Date()
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
    mocks.get.mockResolvedValue({ month, days: { [`${month}-02`]: 'chamada', [`${month}-03`]: 'nao_letivo' } })
    render(<MonthCalendar email="ana@x.local" />)
    expect(await screen.findByText('Dia não letivo (não conta)')).toBeInTheDocument()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining(`month=${month}`))
    const presente = screen.getByText('2', { selector: 'div' })
    const naoLetivo = screen.getByText('3', { selector: 'div' })
    expect(presente.className).toContain('bg-success-soft')
    expect(naoLetivo.className).not.toContain('bg-success-soft')
    expect(naoLetivo).toHaveAttribute('title', 'Acesso em dia não letivo: não conta na frequência')
  })

  it('[UC-PRESENCA-005] mês sem dia não letivo não mostra a legenda dele', async () => {
    const now = new Date()
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
    mocks.get.mockResolvedValue({ month, days: { [`${month}-02`]: 'login' } })
    render(<MonthCalendar email="ana@x.local" />)
    expect(await screen.findByText('2', { selector: 'div.bg-success-soft' })).toBeInTheDocument()
    expect(screen.queryByText('Dia não letivo (não conta)')).not.toBeInTheDocument()
  })
})

// Fase 4, B7 (ACS-22; contrato C-PRIMITIVOS do G2): o dia de hoje era só um anel na cor da
// escola; o leitor de tela não sabia qual dia era hoje (sonda: aria-current 0).
describe('[UC-PRIMITIVO-009] Calendário de presença: o dia de hoje com aria-current', () => {
  afterEach(() => { vi.useRealTimers() })

  it('só o dia de hoje tem aria-current="date" e o texto "hoje" escondido', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 24, 10))
    mocks.get.mockResolvedValue({ month: '2026-11', days: { '2026-11-24': 'chamada' } })
    const { container } = render(<MonthCalendar email="ana@x.local" />)
    expect(await screen.findByText('24', { selector: 'div.bg-success-soft' })).toBeInTheDocument()
    const atuais = container.querySelectorAll('[aria-current]')
    expect(atuais).toHaveLength(1)
    expect(atuais[0]).toHaveAttribute('aria-current', 'date')
    expect(atuais[0]).toHaveTextContent('24 (hoje)')
    expect(within(atuais[0]).getByText('(hoje)', { exact: false })).toHaveClass('sr-only')
    // O anel na cor da escola continua.
    expect(atuais[0]).toHaveClass('ring-2', 'ring-primary')
  })

  it('noutro mês nenhum dia é marcado como hoje', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 24, 10))
    mocks.get.mockResolvedValue({ month: '2026-11', days: {} })
    const { container } = render(<MonthCalendar email="ana@x.local" />)
    await screen.findByText('24', { selector: 'div' })
    await userEvent.click(screen.getByRole('button', { name: 'Próximo mês' }))
    expect(await screen.findByText('dezembro 2026')).toBeInTheDocument()
    expect(container.querySelectorAll('[aria-current]')).toHaveLength(0)
  })
})
