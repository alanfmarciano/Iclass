import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANNOUNCE_DELAY_MS } from '../../lib/announce'
import { lockAnnouncementText, lockedRows, trackNewLocks, useMonitorLockAnnouncer } from './monitorLockAnnouncer'

// Fase 4, C1 (ACS-12, D6 do G1): o leitor de tela do professor ouve a trava NOVA de um aluno
// (uma vez por consulta do Monitor), não o relógio a cada segundo.

const row = (name, extra = {}) => ({ email: `${name.toLowerCase()}@x.local`, name, status: 'online', ...extra })
const locked = (name, at, reason = 'tab_blur') => row(name, { status: 'focus_locked', focusLocked: true, focusLockedAt: at, focusLockReason: reason })
const polite = () => document.querySelector('[data-anunciador="polite"]')

describe('[UC-VIVO-002] monitorLockAnnouncer: travas novas', () => {
  it('lockedRows guarda quem está travado com a hora da trava', () => {
    const locks = lockedRows([row('Ana'), locked('Bruno', 1000), row('Caio', { status: 'focus_locked' }), null])
    expect([...locks.entries()]).toEqual([['bruno@x.local', '1000'], ['caio@x.local', '']])
  })

  it('a primeira leitura (e a primeira depois de trocar de aplicação) só guarda a base, sem anúncio', () => {
    const first = trackNewLocks(null, 'app-1', [locked('Ana', 1000)])
    expect(first.fresh).toEqual([])
    const other = trackNewLocks(first.state, 'app-2', [locked('Ana', 1000), locked('Bruno', 2000)])
    expect(other.fresh).toEqual([])
    expect(other.state.key).toBe('app-2')
  })

  it('trava nova, trava de novo com outra hora e destravar', () => {
    let step = trackNewLocks(null, 'k', [locked('Ana', 1000), row('Bruno')])
    step = trackNewLocks(step.state, 'k', [locked('Ana', 1000), locked('Bruno', 2000)])
    expect(step.fresh.map((r) => r.name)).toEqual(['Bruno'])
    // Mesma trava na leitura seguinte: nada novo.
    step = trackNewLocks(step.state, 'k', [locked('Ana', 1000), locked('Bruno', 2000)])
    expect(step.fresh).toEqual([])
    // Ana destravada e travada de novo entre duas leituras (outra hora): é trava nova.
    step = trackNewLocks(step.state, 'k', [locked('Ana', 5000), locked('Bruno', 2000)])
    expect(step.fresh.map((r) => r.name)).toEqual(['Ana'])
    // Destravar não é anunciado.
    step = trackNewLocks(step.state, 'k', [row('Ana'), row('Bruno')])
    expect(step.fresh).toEqual([])
    // Linha repetida não vira dois avisos.
    step = trackNewLocks(step.state, 'k', [locked('Ana', 6000), locked('Ana', 6000)])
    expect(step.fresh).toHaveLength(1)
  })

  it('texto: um aluno com o motivo em português; dois ou três pelo nome; mais de três com a contagem', () => {
    expect(lockAnnouncementText([])).toBe('')
    expect(lockAnnouncementText([locked('Ana Souza', 1)])).toBe('Prova bloqueada: Ana Souza. Saiu da aba ou da janela da prova.')
    expect(lockAnnouncementText([locked('Ana Souza', 1, 'Página da prova foi fechada ou recarregada')])).toBe('Prova bloqueada: Ana Souza. Página da prova foi fechada ou recarregada.')
    expect(lockAnnouncementText([locked('Ana Souza', 1, '')])).toBe('Prova bloqueada: Ana Souza.')
    expect(lockAnnouncementText([locked('Ana', 1), locked('Bruno', 1)])).toBe('Provas bloqueadas: Ana e Bruno.')
    expect(lockAnnouncementText([locked('Ana', 1), locked('Bruno', 1), locked('Caio', 1)])).toBe('Provas bloqueadas: Ana, Bruno e Caio.')
    expect(lockAnnouncementText(['Ana', 'Bruno', 'Caio', 'Duda'].map((n) => locked(n, 1)))).toBe('Provas bloqueadas: Ana, Bruno, Caio e mais 1 aluno.')
    expect(lockAnnouncementText(['Ana', 'Bruno', 'Caio', 'Duda', 'Eva'].map((n) => locked(n, 1)))).toBe('Provas bloqueadas: Ana, Bruno, Caio e mais 2 alunos.')
  })

  it('aluno sem e-mail e sem nome não expõe o endereço interno', () => {
    const text = lockAnnouncementText([{ email: 'sem-email-123@sem-email.invalid', focusLocked: true, focusLockReason: 'tab_blur' }])
    expect(text).not.toContain('@')
  })

  describe('useMonitorLockAnnouncer', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('um anúncio educado por consulta, só com a trava nova', () => {
      const { result } = renderHook(() => useMonitorLockAnnouncer())
      result.current('k', [locked('Ana', 1000)])
      vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
      expect(polite()).toBeNull()
      result.current('k', [locked('Ana', 1000), locked('Bruno', 2000, 'fullscreen_exit')])
      vi.advanceTimersByTime(ANNOUNCE_DELAY_MS)
      expect(polite().textContent).toBe('Prova bloqueada: Bruno. Saiu da tela cheia.')
      expect(document.querySelector('[data-anunciador="assertive"]')).toBeNull()
      // Sem trava nova, a região não é limpa nem reescrita.
      result.current('k', [locked('Ana', 1000), locked('Bruno', 2000, 'fullscreen_exit')])
      expect(polite().textContent).toBe('Prova bloqueada: Bruno. Saiu da tela cheia.')
    })
  })
})
