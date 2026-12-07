import { useState } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const announceMock = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/announce', () => ({ announce: announceMock }))

import { WAITING_SYNC_JITTER_SECONDS, useWaitingRoomCountdown, waitingMinuteBucket, waitingMinutesText, waitingRoomStep } from './examWaitingRoom'

// O ExamRunner guarda a contagem no estado dele; o teste faz o mesmo.
function useHarness({ phase, initial, sync }) {
  const [waitingRemaining, setWaitingRemaining] = useState(initial)
  useWaitingRoomCountdown({ phase, waitingRemaining, setWaitingRemaining, sync })
  return { waitingRemaining, setWaitingRemaining }
}

const said = () => announceMock.mock.calls.map(([text]) => text)

describe('[UC-VIVO-004] sala de espera da prova lida por minuto', () => {
  beforeEach(() => {
    announceMock.mockReset()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('texto do minuto: 3 minutos de 2:01 a 3:00 e menos de 1 minuto no último', () => {
    expect(waitingMinutesText(180)).toBe('3 minutos')
    expect(waitingMinutesText(121)).toBe('3 minutos')
    expect(waitingMinutesText(120)).toBe('2 minutos')
    expect(waitingMinutesText(61)).toBe('2 minutos')
    expect(waitingMinutesText(60)).toBe('menos de 1 minuto')
    expect(waitingMinutesText(0)).toBe('menos de 1 minuto')
    expect(waitingMinutesText(-5)).toBe('menos de 1 minuto')
    expect(waitingMinutesText('x')).toBe('menos de 1 minuto')
    expect(waitingMinuteBucket(181)).toBe(4)
    expect(waitingMinuteBucket(60)).toBe(1)
  })

  it('passo a passo: lê na entrada, só quando o minuto desce, e não repete com a volta de 1 s da sincronização', () => {
    let step = waitingRoomStep(null, 185)
    expect(step.text).toBe('Sala de espera: a prova começa em 4 minutos.')
    step = waitingRoomStep(step.state, 181)
    expect(step.text).toBeNull()
    step = waitingRoomStep(step.state, 180)
    expect(step.text).toBe('A prova começa em 3 minutos.')
    // A sincronização traz a contagem 1 s para cima (de volta aos 4 minutos): nada é lido,
    // e o "3 minutos" não se repete quando a contagem desce de novo.
    step = waitingRoomStep(step.state, 181)
    expect(step.text).toBeNull()
    step = waitingRoomStep(step.state, 180)
    expect(step.text).toBeNull()
    // O professor mudou a sala de espera para mais tarde: o minuto novo é lido.
    step = waitingRoomStep(step.state, 180 + WAITING_SYNC_JITTER_SECONDS + 300)
    expect(step.text).toBe('A prova começa em 9 minutos.')
    step = waitingRoomStep(step.state, 59)
    expect(step.text).toBe('A prova começa em menos de 1 minuto.')
    step = waitingRoomStep(step.state, 0)
    expect(step.text).toBeNull()
  })

  it('a contagem desce 1 por segundo, o leitor de tela ouve só a entrada e cada minuto novo, e no zero a prova sincroniza', () => {
    const sync = vi.fn()
    const { result } = renderHook((props) => useHarness(props), { initialProps: { phase: 'waiting', initial: 125, sync } })
    expect(said()).toEqual(['Sala de espera: a prova começa em 3 minutos.'])

    // 4 s depois: a tela mudou 4 vezes, o leitor de tela não ouviu nada novo.
    act(() => { vi.advanceTimersByTime(4000) })
    expect(result.current.waitingRemaining).toBe(121)
    expect(said()).toHaveLength(1)

    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current.waitingRemaining).toBe(120)
    expect(said()).toEqual(['Sala de espera: a prova começa em 3 minutos.', 'A prova começa em 2 minutos.'])

    act(() => { vi.advanceTimersByTime(60 * 1000) })
    expect(said().at(-1)).toBe('A prova começa em menos de 1 minuto.')
    expect(said()).toHaveLength(3)
    expect(sync).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(60 * 1000) })
    expect(result.current.waitingRemaining).toBe(0)
    expect(sync).toHaveBeenCalledTimes(1)
    expect(said()).toHaveLength(3)
  })

  it('fora da sala de espera não conta nem anuncia; voltar à sala lê de novo', () => {
    const sync = vi.fn()
    const { result, rerender } = renderHook((props) => useHarness(props), { initialProps: { phase: 'instructions', initial: 90, sync } })
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current.waitingRemaining).toBe(90)
    expect(said()).toEqual([])

    rerender({ phase: 'waiting', initial: 90, sync })
    expect(said()).toEqual(['Sala de espera: a prova começa em 2 minutos.'])
    rerender({ phase: 'paused', initial: 90, sync })
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current.waitingRemaining).toBe(90)
    rerender({ phase: 'waiting', initial: 90, sync })
    expect(said()).toEqual(['Sala de espera: a prova começa em 2 minutos.', 'Sala de espera: a prova começa em 2 minutos.'])

    // Sem contagem (aguardando o professor): nada é lido.
    act(() => { result.current.setWaitingRemaining(null) })
    act(() => { vi.advanceTimersByTime(3000) })
    expect(result.current.waitingRemaining).toBeNull()
    expect(said()).toHaveLength(2)
    expect(sync).not.toHaveBeenCalled()
  })
})
