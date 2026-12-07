import { describe, expect, it } from 'vitest'
import { CONTROL_IDS, controlResultMessage, controlsFor, hasControl } from './applicationControl'

describe('controlResultMessage · encerramento repetido', () => {
  it('[UC-APLICACAO-001] avisa que vale a decisão do primeiro encerramento quando o servidor não muda nada', () => {
    const result = controlResultMessage('finish', {
      unchanged: true,
      application: { status: 'finished', finishResolution: { policy: 'submit' } },
    })
    expect(result.tone).toBe('info')
    expect(result.text).toBe('Esta aplicação já tinha sido encerrada, com as respostas em andamento salvas como entrega. Nada foi alterado: vale a decisão do primeiro encerramento.')
    expect(controlResultMessage('finish', { unchanged: true, application: { status: 'cancelled' } }).text).toMatch(/já estava cancelada/)
  })

  it('nunca mostra o nome interno da ação', () => {
    expect(controlResultMessage('finish', { finish: { policy: 'discard', discarded: 2 } }).text).toBe('Aplicação encerrada. As tentativas em andamento foram desconsideradas.')
    // Tentativa reaberta pelo "+N min" da turma: ao desconsiderar, vale a entrega do fim do tempo (G1-mais5).
    expect(controlResultMessage('finish', { finish: { policy: 'discard', discarded: 1, restoredDeliveries: 1 } }).text).toBe('Aplicação encerrada. As tentativas em andamento foram desconsideradas; 1 tentativa reaberta com o tempo extra ficou com a entrega do fim do tempo.')
    expect(controlResultMessage('finish', { finish: { policy: 'discard', discarded: 0, restoredDeliveries: 2 } }).text).toBe('Aplicação encerrada. 2 tentativas reabertas com o tempo extra ficaram com a entrega do fim do tempo.')
    expect(controlResultMessage('finish', { finish: { policy: 'submit', submitted: 1 } }).text).toMatch(/salvas como entrega/)
    expect(controlResultMessage('finish', { finish: { policy: 'none' } }).text).toBe('Aplicação encerrada.')
    expect(controlResultMessage('stop', {}).text).toBe('Aplicação encerrada.')
    expect(controlResultMessage('qualquer', {}).text).toBe('Estado atualizado.')
    expect(controlResultMessage('qualquer', {}).text).not.toMatch(/qualquer/)
  })
})

// Fase 4, C2 (G4-S9, D11 do G4: UXI-19): os controles que cabem em cada estado, pelas
// transições do servidor. Antes, Monitor e Provas mostravam Pausar, Retomar, Finalizar e
// Bloquear em qualquer estado, inclusive na prova ainda não iniciada.
describe('[UC-APLICACAO-002] controlsFor · controles por estado da aplicação', () => {
  const now = Date.parse('2026-12-07T10:00:00Z')
  const of = (application) => controlsFor(application, { now })

  it('cada estado oferece só as ações que o servidor aceita', () => {
    expect(of({ status: 'prepared' })).toMatchObject({ estado: 'preparada', rotulo: 'Preparada', principal: 'iniciar', controles: ['iniciar', 'espera', 'maisTempo', 'aviso', 'cancelar'] })
    expect(of({ status: 'running' })).toMatchObject({ estado: 'ativa', rotulo: 'Em andamento', principal: 'pausar', controles: ['pausar', 'maisTempo', 'aviso', 'finalizar'] })
    expect(of({ status: 'paused' })).toMatchObject({ estado: 'pausada', principal: 'retomar', controles: ['retomar', 'maisTempo', 'aviso', 'finalizar'] })
    expect(of({ status: 'finished' })).toMatchObject({ estado: 'finalizada', principal: 'liberarNotas', controles: ['liberarNotas', 'resultados'] })
    // Preparada nunca oferece pausar, retomar nem finalizar (era o caso da prova 'Não aplicada').
    for (const id of ['pausar', 'retomar', 'finalizar']) expect(hasControl(of({ status: 'prepared' }), id)).toBe(false)
    // Em andamento não oferece iniciar de novo nem cancelar (cancelar sem decidir as respostas).
    for (const id of ['iniciar', 'retomar', 'cancelar', 'espera']) expect(hasControl(of({ status: 'running' }), id)).toBe(false)
  })

  it('encerrada, cancelada, sem aplicação e status desconhecido não oferecem transição', () => {
    for (const id of ['iniciar', 'pausar', 'retomar', 'finalizar', 'cancelar', 'espera', 'maisTempo', 'aviso']) {
      expect(hasControl(of({ status: 'finished' }), id)).toBe(false)
    }
    expect(of({ status: 'cancelled' })).toMatchObject({ estado: 'cancelada', principal: null, controles: [] })
    expect(of(null)).toMatchObject({ estado: 'sem_aplicacao', principal: null, controles: [] })
    expect(of(undefined).controles).toEqual([])
    expect(of({ status: 'algo_novo' })).toMatchObject({ estado: 'sem_aplicacao', controles: [] })
    expect(of({ status: 'draft' })).toMatchObject({ estado: 'rascunho', controles: ['cancelar'] })
    expect(hasControl(null, 'pausar')).toBe(false)
  })

  it('sala de espera: "Iniciar agora" enquanto não chega a hora; depois da hora conta como em andamento', () => {
    const waiting = of({ status: 'waiting', startsAt: now + 120000 })
    expect(waiting).toMatchObject({ estado: 'espera', principal: 'iniciar', controles: ['iniciar', 'pausar', 'maisTempo', 'aviso', 'finalizar'] })
    expect(waiting.rotulos).toMatchObject({ iniciar: 'Iniciar agora', finalizar: 'Finalizar' })
    // "Redefinir espera" não volta: o servidor não muda a aplicação que já está em espera.
    expect(hasControl(waiting, 'espera')).toBe(false)
    expect(of({ status: 'waiting', startsAt: now - 1000 })).toMatchObject({ estado: 'ativa', principal: 'pausar' })
    // Sem horário gravado (aplicação antiga): continua em espera.
    expect(of({ status: 'waiting' }).estado).toBe('espera')
  })

  it('preparada com horário marcado é agendada; a que perdeu o horário volta a ser só preparada', () => {
    const scheduled = of({ status: 'prepared', agendaView: { estado: 'agendada' } })
    expect(scheduled).toMatchObject({ estado: 'agendada', rotulo: 'Agendada', principal: 'iniciar' })
    expect(scheduled.rotulos.iniciar).toBe('Iniciar prova e avisar alunos')
    expect(hasControl(scheduled, 'cancelar')).toBe(true)
    expect(of({ status: 'prepared', agendaView: { estado: 'perdida' } }).estado).toBe('preparada')
  })

  it('rótulos em português, um para cada controle oferecido, e o resultado é uma cópia', () => {
    for (const status of ['prepared', 'waiting', 'running', 'paused', 'finished', 'draft']) {
      const controls = of({ status, startsAt: now + 60000 })
      expect(Object.keys(controls.rotulos).sort()).toEqual([...controls.controles].sort())
      for (const id of controls.controles) expect(CONTROL_IDS).toContain(id)
    }
    const first = of({ status: 'running' })
    first.controles.push('cancelar')
    expect(of({ status: 'running' }).controles).not.toContain('cancelar')
  })
})
