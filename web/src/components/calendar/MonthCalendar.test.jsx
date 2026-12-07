import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import { afterEach, describe, expect, it, vi } from 'vitest'
import tailwindConfig from '../../../tailwind.config.js'
import { MonthCalendar, firstOfMonth } from './MonthCalendar'

// O dia não letivo é "pintado" no mês (B7 / P2-S6, FUN-15). O jsdom não aplica o CSS do
// Tailwind, então o teste compila com o próprio Tailwind do projeto as classes de fundo da
// célula e confere que cada uma gera CSS: as cores do tailwind.config são var(--...), e com
// elas "bg-warning-soft/40" não gerava nada (a célula ficava sem fundo).
async function generatedCss(classNames) {
  const html = `<div class="${classNames.join(' ')}"></div>`
  const result = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: html, extension: 'html' }], corePlugins: { preflight: false } })])
    .process('@tailwind utilities;', { from: undefined })
  return result.css
}

const escapeClass = (name) => name.replace(/[/:.[\]]/g, (ch) => `\\${ch}`)

async function expectBackgroundGenerated(element) {
  const backgrounds = [...element.classList].filter((name) => /^bg-/.test(name))
  expect(backgrounds.length, 'a célula do dia sem aula tem classe de fundo').toBeGreaterThan(0)
  const css = await generatedCss(backgrounds)
  backgrounds.forEach((name) => {
    const rule = new RegExp(`\\.${escapeClass(name).replace(/\\/g, '\\\\')}\\s*\\{[^}]*background-color`)
    expect(css, `${name} gera background-color`).toMatch(rule)
  })
}

const month = firstOfMonth(new Date(2026, 10, 1))
const events = [
  { id: 'nl_1', title: 'Recesso escolar', eventDate: '2026-11-23', endDate: '2026-11-25', eventType: 'nao_letivo' },
  { id: 'cal_1', title: 'Prova de Redes', eventDate: '2026-11-10', startTime: '08:00', eventType: 'prova' },
]

afterEach(() => cleanup())

describe('[UC-PRESENCA-005] mês do calendário com dia não letivo', () => {
  it('a célula do dia sem aula fica pintada (a classe de fundo gera CSS) e a do dia comum não', async () => {
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} />)
    const cell = container.querySelector('[data-date="2026-11-24"]')
    expect(cell).toHaveAttribute('data-sem-aula', 'true')
    expect(cell.classList.contains('bg-warning-soft')).toBe(true)
    await expectBackgroundGenerated(cell)
    const comum = container.querySelector('[data-date="2026-11-26"]')
    expect([...comum.classList].some((name) => name.startsWith('bg-warning'))).toBe(false)
  }, 20000)

  it('no celular o dia sem aula da lista também fica pintado', async () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn((query) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    try {
      render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} />)
      const itens = within(screen.getByRole('list', { name: /^Dias de / })).getAllByRole('listitem')
      const semAula = itens.find((item) => within(item).queryByText('Sem aula'))
      expect(semAula).toBeTruthy()
      await expectBackgroundGenerated(semAula)
      expect([...itens[0].classList].some((name) => name.startsWith('bg-'))).toBe(false)
    } finally { window.matchMedia = original }
  }, 20000)

  it('a guarda pega o modificador de opacidade que não gera CSS', async () => {
    // Confere a própria conferência: com a classe antiga o teste acima teria falhado.
    const css = await generatedCss(['bg-warning-soft/40', 'bg-warning-soft'])
    expect(css).not.toMatch(/bg-warning-soft\\\/40/)
    expect(css).toMatch(/\.bg-warning-soft\s*\{[^}]*background-color/)
  }, 20000)
})

// Fase 4, B7 (ACS-22 e ACS-04; contrato C-PRIMITIVOS do G2): o dia de hoje era só um círculo
// colorido (nenhum aria-current: o leitor de tela não sabia qual era hoje), o "+N evento(s)"
// era um parágrafo sem como abrir os outros eventos do dia e o dia que abre um evento novo
// (onDayClick do painel) era uma <div> com onClick, só para o mouse.
describe('[UC-PRIMITIVO-008] mês do calendário: hoje com aria-current, dia como botão e "+N eventos" que abre os outros', () => {
  const lotado = [
    { id: 'e1', title: 'Aula de redes', eventDate: '2026-11-24', startTime: '08:00', eventType: 'aula' },
    { id: 'e2', title: 'Prova de banco', eventDate: '2026-11-24', startTime: '09:00', eventType: 'prova' },
    { id: 'e3', title: 'Entrega do projeto', eventDate: '2026-11-24', startTime: '10:00', eventType: 'entrega' },
    { id: 'e4', title: 'Reunião de pais', eventDate: '2026-11-24', startTime: '19:00', eventType: 'reuniao' },
    { id: 'e5', title: 'Aviso da secretaria', eventDate: '2026-11-24', startTime: '20:00', eventType: 'aviso' },
    { id: 'e6', title: 'Prova de Redes', eventDate: '2026-11-10', startTime: '08:00', eventType: 'prova' },
  ]

  function hoje(date) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(date)
  }

  afterEach(() => { vi.useRealTimers() })

  it('o dia de hoje tem aria-current="date" e "hoje" para o leitor de tela; os outros dias, não', () => {
    hoje(new Date(2026, 10, 24, 10))
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} />)
    const atuais = container.querySelectorAll('[aria-current]')
    expect(atuais).toHaveLength(1)
    expect(atuais[0]).toHaveAttribute('aria-current', 'date')
    expect(container.querySelector('[data-date="2026-11-24"]')).toContainElement(atuais[0])
    expect(atuais[0]).toHaveTextContent('24 (hoje)')
    expect(within(atuais[0]).getByText('(hoje)', { exact: false })).toHaveClass('sr-only')
    // Sem onDayClick o dia não é botão.
    expect(within(container.querySelector('[data-date="2026-11-24"]')).queryByRole('button', { name: /novembro/ })).toBeNull()
  })

  it('mês sem o dia de hoje não marca nenhum dia', () => {
    hoje(new Date(2027, 2, 5, 10))
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} />)
    expect(container.querySelectorAll('[aria-current]')).toHaveLength(0)
  })

  it('com onDayClick o número do dia é um botão com a data por extenso, que chama onDayClick uma vez', async () => {
    hoje(new Date(2026, 10, 24, 10))
    const onDayClick = vi.fn()
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} onDayClick={onDayClick} dayActionLabel="novo evento" />)
    const dia = screen.getByRole('button', { name: 'segunda-feira, 23 de novembro de 2026, sem aula: novo evento' })
    expect(dia).toHaveAttribute('type', 'button')
    expect(dia).toHaveTextContent('23')
    dia.focus()
    await userEvent.keyboard('{Enter}')
    expect(onDayClick).toHaveBeenCalledTimes(1)
    expect(onDayClick).toHaveBeenCalledWith('2026-11-23')
    // Hoje: o botão leva o aria-current.
    const hojeBotao = screen.getByRole('button', { name: 'terça-feira, 24 de novembro de 2026, hoje, sem aula: novo evento' })
    expect(hojeBotao).toHaveAttribute('aria-current', 'date')
    // O clique na célula com o mouse continua valendo.
    fireEvent.click(container.querySelector('[data-date="2026-11-26"]'))
    expect(onDayClick).toHaveBeenLastCalledWith('2026-11-26')
    expect(onDayClick).toHaveBeenCalledTimes(2)
  })

  it('sem dayActionLabel o nome do botão é só a data', () => {
    hoje(new Date(2026, 10, 2, 10))
    render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={[]} onDayClick={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'quinta-feira, 26 de novembro de 2026' })).toBeInTheDocument()
  })

  it('"+2 eventos" é um botão que mostra os outros eventos do dia na célula e leva o foco ao primeiro deles', async () => {
    hoje(new Date(2026, 10, 2, 10))
    const user = userEvent.setup()
    const onDayClick = vi.fn()
    const onEventClick = vi.fn()
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={lotado} onDayClick={onDayClick} onEventClick={onEventClick} />)
    const celula = container.querySelector('[data-date="2026-11-24"]')
    expect(within(celula).queryByRole('button', { name: /Reunião de pais/ })).toBeNull()
    const mais = within(celula).getByRole('button', { name: '+2 eventos em 24 de novembro' })
    expect(mais).toHaveAttribute('aria-expanded', 'false')
    expect(mais).toHaveTextContent(/^\+2 eventos/)
    await user.click(mais)
    // Abrir a lista não cria evento novo no dia.
    expect(onDayClick).not.toHaveBeenCalled()
    const reuniao = within(celula).getByRole('button', { name: /Reunião de pais/ })
    expect(reuniao).toHaveFocus()
    expect(within(celula).getByRole('button', { name: /Aviso da secretaria/ })).toBeInTheDocument()
    const menos = within(celula).getByRole('button', { name: 'Mostrar menos eventos de 24 de novembro' })
    expect(menos).toHaveAttribute('aria-expanded', 'true')
    await user.click(reuniao)
    expect(onEventClick).toHaveBeenCalledWith(lotado[3])
    await user.click(menos)
    expect(within(celula).queryByRole('button', { name: /Reunião de pais/ })).toBeNull()
    expect(within(celula).getByRole('button', { name: '+2 eventos em 24 de novembro' })).toHaveFocus()
    expect(onDayClick).not.toHaveBeenCalled()
  })

  it('a grade que rola é relative: o texto escondido das células não estica a página', () => {
    hoje(new Date(2026, 10, 24, 10))
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={lotado} />)
    const caixa = container.querySelector('.overflow-x-auto')
    expect(caixa).toHaveClass('relative')
    container.querySelectorAll('[data-date] .sr-only').forEach((escondido) => expect(caixa).toContainElement(escondido))
  })

  it('"+1 evento" no singular e o total do mês sem "(s)"', () => {
    hoje(new Date(2026, 10, 2, 10))
    const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={lotado.slice(0, 4)} />)
    expect(within(container.querySelector('[data-date="2026-11-24"]')).getByRole('button', { name: '+1 evento em 24 de novembro' })).toBeInTheDocument()
    expect(screen.getByText('4 eventos')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/evento\(s\)/)
  })

  it('no celular, o dia de hoje da lista tem aria-current="date"', () => {
    hoje(new Date(2026, 10, 10, 10))
    const original = window.matchMedia
    window.matchMedia = vi.fn((query) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    try {
      const { container } = render(<MonthCalendar month={month} onMonthChange={vi.fn()} events={events} />)
      const atuais = container.querySelectorAll('[aria-current="date"]')
      expect(atuais).toHaveLength(1)
      expect(atuais[0]).toHaveTextContent(/hoje$/)
    } finally { window.matchMedia = original }
  })
})
