import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOAST_DURATION_MS, TOAST_ERROR_FALLBACK, TOAST_MAX_PER_KIND, ToastProvider, useToast } from './ToastProvider'

// Fase 4, C1 (contrato C8 do G1; ACS-12, WCAG 2.2.1 e 4.1.3). Antes, todo aviso ia para a
// mesma região aria-live="polite" e sumia sozinho (4 s; o erro em 7 s), sem pausar com o
// mouse em cima nem com o foco dentro: o erro passava como aviso educado e podia sumir antes
// de ser lido.

let api = null
function Grab() {
  const toast = useToast()
  useEffect(() => { api = toast })
  return null
}

function renderProvider(extra = null) {
  return render(<ToastProvider><Grab />{extra}</ToastProvider>)
}

const show = (fn) => act(() => { fn() })
const wait = (ms) => act(() => { vi.advanceTimersByTime(ms) })
const region = () => document.querySelector('[data-toasts]')

beforeEach(() => {
  api = null
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('[UC-TOAST-001] erro: role=alert, não some sozinho, no máximo 3', () => {
  it('o texto do erro está num role=alert e continua na tela depois de 10 s, até o Fechar', () => {
    renderProvider()
    show(() => api.error('Não foi possível salvar a chamada.'))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Não foi possível salvar a chamada.')
    // O botão Fechar fica fora do alerta (o leitor de tela lê só o texto).
    expect(within(alert).queryByRole('button')).toBeNull()
    // O erro não fica dentro da região educada dos outros avisos.
    expect(alert.closest('[aria-live="polite"]')).toBeNull()
    wait(10_000)
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível salvar a chamada.')
    wait(60_000)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso de erro' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('no máximo 3 erros: o quarto tira o mais antigo', () => {
    renderProvider()
    show(() => { ['Erro 1', 'Erro 2', 'Erro 3', 'Erro 4'].forEach((m) => api.error(m)) })
    const alerts = screen.getAllByRole('alert').map((el) => el.textContent)
    expect(TOAST_MAX_PER_KIND).toBe(3)
    expect(alerts).toEqual(['Erro 2', 'Erro 3', 'Erro 4'])
  })

  it('o mesmo erro repetido não empilha: sai o de antes e entra de novo (lido outra vez)', () => {
    renderProvider()
    show(() => api.error('Sem conexão.'))
    const first = screen.getByRole('alert')
    show(() => api.error('Sem conexão.'))
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).not.toBe(first)
  })

  it('erro sem texto mostra uma frase em português; aviso sem texto não aparece; Error vira a mensagem', () => {
    renderProvider()
    show(() => { api.error(undefined); api.success('  '); api.info(null) })
    expect(screen.getByRole('alert')).toHaveTextContent(TOAST_ERROR_FALLBACK)
    expect(region().querySelectorAll('[data-toast]')).toHaveLength(1)
    show(() => api.error(new Error('Falhou ao enviar.')))
    expect(screen.getAllByRole('alert').map((el) => el.textContent)).toContain('Falhou ao enviar.')
  })
})

describe('[UC-TOAST-002] sucesso, aviso e informação: educados, 4 s pausados no mouse ou no foco', () => {
  it('ficam na região aria-live=polite, sem role=alert, e somem em 4 s', () => {
    renderProvider()
    show(() => { api.success('Salvo.'); api.warning('Atenção.'); api.info('Dica.') })
    const polite = region().querySelector('[aria-live="polite"]')
    expect(within(polite).getByText('Salvo.')).toBeInTheDocument()
    expect(within(polite).getByText('Atenção.')).toBeInTheDocument()
    expect(within(polite).getByText('Dica.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    wait(TOAST_DURATION_MS - 1)
    expect(screen.getByText('Salvo.')).toBeInTheDocument()
    wait(1)
    expect(screen.queryByText('Salvo.')).toBeNull()
    expect(screen.queryByText('Atenção.')).toBeNull()
  })

  it('com o mouse em cima o relógio para; ao sair, termina o tempo que faltava', () => {
    renderProvider()
    show(() => api.info('Ajuste registrado.'))
    wait(1000)
    fireEvent.mouseEnter(region())
    wait(10_000)
    expect(screen.getByText('Ajuste registrado.')).toBeInTheDocument()
    fireEvent.mouseLeave(region())
    wait(TOAST_DURATION_MS - 1000 - 1)
    expect(screen.getByText('Ajuste registrado.')).toBeInTheDocument()
    wait(1)
    expect(screen.queryByText('Ajuste registrado.')).toBeNull()
  })

  it('com o foco dentro o relógio para; aviso novo com o foco dentro também espera', () => {
    renderProvider(<button type="button">Salvar</button>)
    const save = screen.getByRole('button', { name: 'Salvar' })
    save.focus()
    show(() => api.success('Turma salva.'))
    const close = screen.getByRole('button', { name: 'Fechar aviso' })
    act(() => { close.focus() })
    show(() => api.success('Aluno salvo.'))
    wait(20_000)
    expect(screen.getByText('Turma salva.')).toBeInTheDocument()
    expect(screen.getByText('Aluno salvo.')).toBeInTheDocument()
    act(() => { save.focus() })
    wait(TOAST_DURATION_MS)
    expect(screen.queryByText('Turma salva.')).toBeNull()
    expect(screen.queryByText('Aluno salvo.')).toBeNull()
  })

  it('no máximo 3 avisos de cada vez, sem tirar os erros', () => {
    renderProvider()
    show(() => {
      api.error('Erro A')
      ;['Um', 'Dois', 'Três', 'Quatro'].forEach((m) => api.success(m))
    })
    expect(screen.queryByText('Um')).toBeNull()
    expect(screen.getByText('Quatro')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Erro A')
  })
})

describe('[UC-TOAST-003] posição, foco ao fechar e API estável', () => {
  it('a pilha fica acima da faixa "Prova disponível" (--exam-banner-space) e do botão fixo que pediu espaço (--toast-bottom-space)', () => {
    renderProvider()
    expect(region().style.bottom).toBe('calc(1rem + var(--exam-banner-space, 0px) + var(--toast-bottom-space, 0px))')
  })

  it('com aviso na tela, a altura da pilha vai para --toast-stack-space; sem aviso, sai', () => {
    renderProvider()
    vi.spyOn(region(), 'getBoundingClientRect').mockReturnValue({ height: 88, width: 300, top: 0, left: 0, right: 300, bottom: 88, x: 0, y: 0 })
    const space = () => document.documentElement.style.getPropertyValue('--toast-stack-space')
    expect(space()).toBe('')
    let id = null
    show(() => { id = api.error('Não foi possível enviar a prova agora.') })
    expect(space()).toBe('88px')
    show(() => api.dismiss(id))
    expect(space()).toBe('')
  })

  it('fechar pelo teclado leva o foco ao aviso vizinho e, no último, de volta para onde estava', () => {
    renderProvider(<button type="button">Enviar</button>)
    const send = screen.getByRole('button', { name: 'Enviar' })
    send.focus()
    show(() => { api.error('Erro 1'); api.error('Erro 2') })
    const [first, second] = screen.getAllByRole('button', { name: 'Fechar aviso de erro' })
    act(() => { first.focus() })
    act(() => { first.click() })
    expect(document.activeElement).toBe(second)
    act(() => { second.click() })
    expect(document.activeElement).toBe(send)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('o objeto toast é o mesmo entre as renderizações', () => {
    const seen = []
    function Watch() {
      const toast = useToast()
      seen.push(toast)
      return null
    }
    const { rerender } = render(<ToastProvider><Watch /><Grab /></ToastProvider>)
    show(() => api.success('Pronto.'))
    rerender(<ToastProvider><Watch /><Grab /></ToastProvider>)
    expect(new Set(seen).size).toBe(1)
    expect(Object.keys(seen[0]).sort()).toEqual(['dismiss', 'error', 'info', 'success', 'warning'])
  })

  it('toast.* devolve o número do aviso e toast.dismiss fecha o erro que deixou de valer', () => {
    renderProvider()
    let failed = null
    let skipped = 'x'
    show(() => { failed = api.error('Não foi possível enviar.'); skipped = api.success('') })
    expect(typeof failed).toBe('number')
    expect(skipped).toBeNull()
    show(() => { api.dismiss(failed); api.success('Enviado!') })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Enviado!')).toBeInTheDocument()
    show(() => api.dismiss(12345))
    expect(screen.getByText('Enviado!')).toBeInTheDocument()
  })
})
