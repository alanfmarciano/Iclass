import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

const announceMock = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/announce', () => ({ announce: announceMock }))

import { ExamFocusPause, FocusExitNotice, focusPauseText } from './ExamFocusPause'

const RULE = { returnSeconds: 60, maxAutoReturns: 3, accommodation: false }

function pause(props = {}) {
  const focusReturn = { status: 'returnable', secondsLeft: 45, busy: false, fullscreenFailed: false, returnNow: vi.fn(), ...props.focusReturn }
  const onLeave = vi.fn()
  const view = render(<ExamFocusPause lockReason={props.lockReason || 'Aba oculta'} focusReturn={focusReturn} rule={props.rule || RULE} onLeave={onLeave} />)
  return { ...view, focusReturn, onLeave }
}

afterEach(() => {
  cleanup()
  announceMock.mockReset()
})

// Tela "Prova pausada" com o prazo da aplicação (C3 ajuste 1; contrato C4 do G1, UXA-04).
describe('[UC-FOCO-022] ExamFocusPause: prazo para voltar, "Voltar à prova" e o que o leitor de tela ouve', () => {
  it('com prazo correndo: quanto falta, "Voltar à prova" e "Sair e voltar às provas"', async () => {
    const user = userEvent.setup()
    const view = pause()
    expect(screen.getByRole('heading', { name: 'Prova pausada' })).toBeVisible()
    expect(screen.getByTestId('focus-return-status')).toHaveTextContent('Volte à prova em até 45 s para continuar sem esperar o professor. Suas respostas foram salvas.')
    expect(screen.queryByText('Aguardando liberação...')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Voltar à prova' }))
    expect(view.focusReturn.returnNow).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Sair e voltar às provas' }))
    expect(view.onLeave).toHaveBeenCalledTimes(1)
  })

  it('a contagem por segundo não é lida: uma frase quando a situação muda', () => {
    const view = pause()
    expect(announceMock).toHaveBeenCalledTimes(1)
    expect(announceMock).toHaveBeenLastCalledWith('Prova pausada. Volte à prova em até 45 segundos para continuar sem esperar o professor.')
    for (const secondsLeft of [44, 43, 30]) {
      view.rerender(<ExamFocusPause lockReason="Aba oculta" focusReturn={{ ...view.focusReturn, secondsLeft }} rule={RULE} onLeave={view.onLeave} />)
    }
    expect(screen.getByTestId('focus-return-status')).toHaveTextContent('Volte à prova em até 30 s')
    expect(announceMock).toHaveBeenCalledTimes(1)
    view.rerender(<ExamFocusPause lockReason="Aba oculta" focusReturn={{ ...view.focusReturn, status: 'expired', secondsLeft: 0 }} rule={RULE} onLeave={view.onLeave} />)
    expect(announceMock).toHaveBeenCalledTimes(2)
    expect(announceMock).toHaveBeenLastCalledWith('O prazo para voltar sem o professor terminou. Aguarde a liberação dele.')
    expect(screen.queryByRole('button', { name: 'Voltar à prova' })).not.toBeInTheDocument()
    expect(screen.getByText('Aguardando liberação...')).toBeVisible()
  })

  it('só o professor libera, outro aparelho e a tela cheia que não voltou', () => {
    pause({ focusReturn: { status: 'teacher', secondsLeft: null } })
    expect(screen.getByTestId('focus-return-status')).toHaveTextContent('Aguarde a liberação do professor para continuar. Suas respostas foram salvas.')
    expect(screen.queryByRole('button', { name: 'Voltar à prova' })).not.toBeInTheDocument()
    expect(announceMock).toHaveBeenLastCalledWith('Prova pausada. Aguarde a liberação do professor.')
    cleanup()

    pause({ lockReason: 'session_replaced', focusReturn: { status: 'teacher', secondsLeft: null } })
    expect(screen.getByText(/Esta prova foi aberta em outro aparelho com a sua conta/)).toBeVisible()
    cleanup()

    pause({ focusReturn: { status: 'unknown', secondsLeft: null, fullscreenFailed: true } })
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível voltar à tela cheia. Toque em Voltar à prova de novo.')
  })

  it('textos de cada situação; sem saber quanto falta, o texto não promete que a prova continua', () => {
    // Servidor sem o campo do prazo (C3 ajuste 2): o botão tenta e o servidor confere.
    expect(focusPauseText({ status: 'unknown', rule: { returnSeconds: 120 } }).text).toBe('Toque em Voltar à prova: se ainda estiver dentro do prazo desta aplicação (2 minutos depois de sair), a prova continua sem esperar o professor; se não, aguarde a liberação dele. Suas respostas foram salvas.')
    expect(focusPauseText({ status: 'unknown', rule: { returnSeconds: 30 } }).text).toContain('(30 segundos depois de sair)')
    expect(focusPauseText({ status: 'returnable', secondsLeft: 90, rule: RULE }).text).toContain('Volte à prova em até 1 min 30 s')
    expect(focusPauseText({ status: 'unlocked', rule: RULE })).toEqual({ text: 'Voltando à prova...', spoken: '' })
    // Plural pelo lib/plural.js (contrato C11): antes, '1 segundos'.
    expect(focusPauseText({ status: 'returnable', secondsLeft: 1, rule: RULE }).spoken).toBe('Prova pausada. Volte à prova em até 1 segundo para continuar sem esperar o professor.')
    expect(focusPauseText({ status: 'returnable', secondsLeft: 120, rule: RULE }).spoken).toContain('em até 2 minutos')
    // A situação 'pending' (antes da resposta da saída) não existe mais: a tela prevê pela regra.
    expect(focusPauseText({ status: 'pending', rule: { returnSeconds: 0 } }).text).not.toMatch(/0 segundos|continua sem esperar/)
    for (const status of ['unknown', 'returnable', 'expired', 'teacher']) {
      expect(focusPauseText({ status, secondsLeft: 10, rule: RULE }).text).not.toMatch(/Wi-Fi|rede da escola/)
    }
  })

  it('instruções com "tela cheia" em negrito', () => {
    render(<ul><li data-testid="notice"><FocusExitNotice rule={RULE} /></li></ul>)
    expect(screen.getByText('tela cheia', { selector: 'strong' })).toBeVisible()
    expect(screen.getByTestId('notice')).toHaveTextContent('Volte em até 60 segundos e a prova continua sem esperar o professor')
  })

  it('a ajuda do aluno e a do professor falam do mesmo botão da tela de pausa', async () => {
    const aluno = (await import('../../help/conteudo/aluno.md?raw')).default
    const instrutor = (await import('../../help/conteudo/instrutor.md?raw')).default
    pause()
    const label = screen.getByRole('button', { name: 'Voltar à prova' }).textContent.trim()
    expect(aluno).toContain(`**${label}**`)
    expect(instrutor).toContain(`**${label}**`)
  })
})
