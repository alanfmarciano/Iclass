import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANNOUNCE_DELAY_MS } from '../../lib/announce'

// A faixa completa (StudentExamAvailability) lê a sessão e a lista de provas: os dois de mentira.
const apiState = vi.hoisted(() => ({ applications: [] }))
vi.mock('../../context/AuthProvider', () => ({
  useAuth: () => ({ auth: { email: 'ana@escola.local', activeClass: { courseId: 'curso', name: '1DES' }, student: { classes: [] } }, setActiveClass: () => {} }),
}))
vi.mock('../../hooks/useApi', () => ({
  useApi: () => ({ data: { applications: apiState.applications }, pollNow: () => {} }),
}))

import { EXAM_BANNER_LIFT_VAR, EXAM_BANNER_SPACE_VAR, ExamAvailabilityPopup, StudentExamAvailability, availabilityAnnouncement, waitingMinutesText } from './StudentExamAvailability'

const runningApplication = {
  id: 'app-1',
  examKey: 'Avaliacao_FUTEC_1',
  examTitle: 'Fundamentos de Tecnologia',
  studentClass: '1DES',
  courseName: 'Desenvolvimento de Sistemas',
  status: 'running',
}

afterEach(() => {
  cleanup()
  apiState.applications = []
  document.querySelectorAll('.lumen-bottom-nav').forEach((bar) => bar.remove())
  vi.restoreAllMocks()
})

describe('ExamAvailabilityPopup', () => {
  it('permanece visível e abre a prova sem oferecer botão de dispensar', async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<ExamAvailabilityPopup application={runningApplication} onOpen={onOpen} />)

    // A faixa é um marco com nome (aside), não uma região viva (C1, ACS-12).
    expect(screen.getByRole('complementary', { name: 'Aviso de prova disponível' })).toBeVisible()
    expect(screen.getByText('PROVA DISPONÍVEL')).toBeVisible()
    expect(screen.getByText('Fundamentos de Tecnologia')).toBeVisible()
    expect(screen.queryByRole('button', { name: /fechar/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /abrir prova/i }))
    expect(onOpen).toHaveBeenCalledWith(runningApplication)
  })

  it('mostra a contagem regressiva da sala de espera', () => {
    render(<ExamAvailabilityPopup
      application={{ ...runningApplication, status: 'waiting', startsAt: 70000 }}
      now={10000}
    />)

    expect(screen.getByText('SALA DE ESPERA ABERTA')).toBeVisible()
    expect(screen.getByText(/começa em 01:00/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /entrar na sala/i })).toBeVisible()
  })

  it('troca automaticamente da sala de espera para prova disponível ao chegar a zero', () => {
    const popup = render(<ExamAvailabilityPopup
      application={{ ...runningApplication, status: 'waiting', startsAt: 10000 }}
      now={10001}
    />)

    expect(popup.getByText('PROVA DISPONÍVEL')).toBeVisible()
    expect(popup.queryByText('SALA DE ESPERA ABERTA')).not.toBeInTheDocument()
    expect(popup.getByRole('button', { name: /abrir prova/i })).toBeVisible()
  })
})

// Fase 4, C1 (ACS-12, D6 do G1): a faixa inteira era role="status" aria-live="polite" e a
// contagem "A prova começa em 02:59" mudava a cada segundo dentro dela: o leitor de tela lia
// a contagem sem parar. A contagem por segundo continua na tela, fora de região viva, e o
// leitor de tela ouve pelo anunciador (lib/announce.js) só quando o minuto ou o estado muda.
describe('[UC-VIVO-003] faixa "Prova disponível": contagem lida por minuto', () => {
  const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"], [role="timer"]'
  const polite = () => document.querySelector('[data-anunciador="polite"]')
  const waiting = { ...runningApplication, status: 'waiting', startsAt: 1_000_000 }
  const at = (secondsLeft) => 1_000_000 - secondsLeft * 1000

  afterEach(() => { vi.useRealTimers() })

  it('minutos arredondados para cima e "menos de 1 minuto" no último', () => {
    expect(waitingMinutesText(179)).toBe('3 minutos')
    expect(waitingMinutesText(121)).toBe('3 minutos')
    expect(waitingMinutesText(120)).toBe('2 minutos')
    expect(waitingMinutesText(61)).toBe('2 minutos')
    expect(waitingMinutesText(60)).toBe('menos de 1 minuto')
    expect(waitingMinutesText(1)).toBe('menos de 1 minuto')
    expect(waitingMinutesText('x')).toBe('menos de 1 minuto')
  })

  it('a chave do anúncio não muda entre 2:59 e 2:01 e muda em 2:00, na troca de estado e de aplicação', () => {
    const key = (app, secondsLeft) => availabilityAnnouncement(app, { now: at(secondsLeft) }).key
    const base = key(waiting, 179)
    for (const left of [178, 150, 122, 121]) expect(key(waiting, left)).toBe(base)
    expect(key(waiting, 120)).not.toBe(base)
    expect(key({ ...waiting, status: 'running' }, 179)).not.toBe(base)
    expect(key({ ...waiting, status: 'paused' }, 179)).not.toBe(base)
    expect(key({ ...waiting, id: 'app-2' }, 179)).not.toBe(base)
    expect(availabilityAnnouncement(null)).toBeNull()
  })

  it('textos do anúncio: sala de espera, disponível, pausada e mais provas', () => {
    expect(availabilityAnnouncement(waiting, { now: at(179) }).text)
      .toBe('Sala de espera aberta: Fundamentos de Tecnologia. A prova começa em 3 minutos. Entre agora na sala de espera.')
    expect(availabilityAnnouncement(runningApplication, { now: at(10) }).text)
      .toBe('Prova disponível: Fundamentos de Tecnologia. A aplicação já foi iniciada e está disponível para você.')
    expect(availabilityAnnouncement({ ...runningApplication, status: 'paused' }, { now: at(10) }).text)
      .toBe('Prova pausada: Fundamentos de Tecnologia. O professor pausou a aplicação. Você pode abrir a tela e aguardar a retomada.')
    expect(availabilityAnnouncement(runningApplication, { now: at(10), count: 2 }).text).toMatch(/ Há mais 1 prova aberta para você\.$/)
    expect(availabilityAnnouncement(runningApplication, { now: at(10), count: 3 }).text).toMatch(/ Há mais 2 provas abertas para você\.$/)
  })

  it('a contagem por segundo fica fora de região viva e o anúncio não muda entre 2:59 e 2:01', async () => {
    vi.useFakeTimers()
    const { rerender, container } = render(<ExamAvailabilityPopup application={waiting} now={at(179)} />)
    const countdown = screen.getByText(/começa em 02:59/)
    expect(countdown.closest(LIVE)).toBeNull()
    expect(container.querySelector(LIVE)).toBeNull()
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    const first = 'Sala de espera aberta: Fundamentos de Tecnologia. A prova começa em 3 minutos. Entre agora na sala de espera.'
    expect(polite().textContent).toBe(first)
    for (const left of [178, 150, 122, 121]) {
      rerender(<ExamAvailabilityPopup application={{ ...waiting }} now={at(left)} />)
      // announce() limparia a região na hora: a região intacta prova que não houve anúncio.
      expect(polite().textContent).toBe(first)
      await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
      expect(polite().textContent).toBe(first)
    }
    expect(screen.getByText(/começa em 02:01/)).toBeVisible()
    rerender(<ExamAvailabilityPopup application={waiting} now={at(120)} />)
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    expect(polite().textContent).toBe('Sala de espera aberta: Fundamentos de Tecnologia. A prova começa em 2 minutos. Entre agora na sala de espera.')
    rerender(<ExamAvailabilityPopup application={waiting} now={at(59)} />)
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    expect(polite().textContent).toMatch(/começa em menos de 1 minuto\./)
    // Chegou a zero: a faixa vira "Prova disponível" e o leitor de tela ouve isso uma vez.
    rerender(<ExamAvailabilityPopup application={waiting} now={at(0)} />)
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    expect(polite().textContent).toBe('Prova disponível: Fundamentos de Tecnologia. A aplicação já foi iniciada e está disponível para você.')
    expect(document.querySelector('[data-anunciador="assertive"]')).toBeNull()
  })

  it('a faixa sem prova não anuncia nada; a prova em andamento é anunciada uma vez', async () => {
    vi.useFakeTimers()
    const { rerender } = render(<ExamAvailabilityPopup application={null} />)
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    expect(polite()).toBeNull()
    rerender(<ExamAvailabilityPopup application={runningApplication} now={5000} />)
    await act(async () => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })
    expect(polite().textContent).toMatch(/^Prova disponível: Fundamentos de Tecnologia\./)
    rerender(<ExamAvailabilityPopup application={{ ...runningApplication }} now={9000} />)
    expect(polite().textContent).toMatch(/^Prova disponível: Fundamentos de Tecnologia\./)
  })

  // Sobra da F0 para a F2a: o rótulo "Prova disponível" era text-primary em 10px e dava 1 nó
  // de contraste no tema claro. Guarda (o F2a e o F2b já corrigiram): cor por token
  // (text-primary = --primary-text; text-warning na pausa) e piso de 0,75rem.
  it('rótulo da faixa com cor por token e piso de 0,75rem', () => {
    const { rerender } = render(<ExamAvailabilityPopup application={runningApplication} now={5000} />)
    const label = screen.getByText('PROVA DISPONÍVEL')
    expect(label.className).toMatch(/\btext-xs\b/)
    expect(label.className).toMatch(/\btext-primary\b/)
    expect(label.className).not.toMatch(/text-\[\d+px\]/)
    rerender(<ExamAvailabilityPopup application={{ ...runningApplication, status: 'paused' }} now={5000} />)
    expect(screen.getByText('PROVA PAUSADA').className).toMatch(/\btext-warning\b/)
  })
})

// Fase 4, C1, rodada 2: no visual Lumen a 375 px a faixa, fixa no fim da tela (z-index 70),
// ficava por cima da barra de navegação de baixo (Início, Módulos, Biblioteca, Provas, Mais)
// enquanto havia prova aberta: os cinco atalhos sumiam, inclusive o que tinha o foco.
describe('[UC-TOAST-005] faixa "Prova disponível" acima da barra de baixo do Lumen', () => {
  const rootVar = (name) => document.documentElement.style.getPropertyValue(name)
  function renderBanner() {
    apiState.applications = [runningApplication]
    return render(<MemoryRouter initialEntries={['/aluno']}><StudentExamAvailability /></MemoryRouter>)
  }

  it('com a barra na tela, a faixa sobe acima dela e a rolagem até o foco soma a subida', () => {
    const bar = document.createElement('nav')
    bar.className = 'lumen-bottom-nav'
    document.body.append(bar)
    // Barra de 61 px, 12 px acima do fim da tela (768 px no jsdom): topo 73 px acima do fim.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ height: 61, width: 367, top: 695, left: 4, right: 371, bottom: 756, x: 4, y: 695 })
    const view = renderBanner()
    const aside = screen.getByRole('complementary', { name: 'Aviso de prova disponível' })
    expect(aside.style.bottom).toBe('81px')
    expect(rootVar(EXAM_BANNER_SPACE_VAR)).toBe('88px')
    expect(rootVar(EXAM_BANNER_LIFT_VAR)).toBe('81px')
    view.unmount()
    expect(rootVar(EXAM_BANNER_SPACE_VAR)).toBe('')
    expect(rootVar(EXAM_BANNER_LIFT_VAR)).toBe('')
  })

  it('sem a barra (visual Premium ou computador), a faixa fica no fim da tela como antes', () => {
    renderBanner()
    const aside = screen.getByRole('complementary', { name: 'Aviso de prova disponível' })
    expect(aside.style.bottom).toBe('')
    expect(aside.className).toMatch(/\bbottom-0\b/)
    expect(rootVar(EXAM_BANNER_SPACE_VAR)).toBe('88px')
    expect(rootVar(EXAM_BANNER_LIFT_VAR)).toBe('')
  })
})
