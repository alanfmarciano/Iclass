import { useCallback, useRef } from 'react'
import { announce } from '../../lib/announce'
import { plural } from '../../lib/plural'
import { displayEmail } from '../../lib/studentProfile'
import { lockReasonLabel } from './monitorLogs'

// Travas novas do Monitor lidas pelo leitor de tela (fase 4, C1; ACS-12, D6 do G1).
//
// O relógio do Monitor muda a cada segundo e por isso fica fora de região viva
// (MonitorTimerCard.jsx): antes era aria-live="polite" e o leitor de tela do professor
// falava o relógio sem parar. O que o professor precisa ouvir sem olhar a tela é a trava
// nova. A cada consulta do Monitor (3 s), as linhas travadas que não estavam travadas na
// consulta anterior viram UM anúncio educado (polite) pelo anunciador único
// (lib/announce.js, contrato M-ANUNCIO). Regras:
// - a primeira consulta de uma aplicação (e a primeira depois de trocar de turma, prova ou
//   aplicação) só guarda quem já está travado: abrir o Monitor não lê as travas antigas;
// - trava nova = aluno travado que não estava travado na leitura anterior, ou que travou de
//   novo (outra hora de trava) entre duas leituras;
// - destravar (pelo professor ou pela volta sozinha à tela da prova) não é anunciado;
// - no máximo um anúncio por consulta: um aluno com o motivo ("Prova bloqueada: Ana Souza.
//   Saiu da aba ou da janela da prova."), dois ou três pelo nome ("Provas bloqueadas: Ana
//   Souza e Bruno Lima.") e, acima disso, os três primeiros e quantos mais.
// O nome é o da linha do Monitor (nunca o endereço interno do aluno sem e-mail).

const NAMES_IN_ANNOUNCEMENT = 3

function isLocked(row) {
  return !!row && (row.focusLocked === true || row.status === 'focus_locked')
}

function rowId(row) {
  return String(row?.email || row?.name || '')
}

function rowName(row) {
  return row?.name || displayEmail(row?.email) || 'Aluno sem nome'
}

// Alunos travados nesta leitura: id da linha → hora da trava ('' sem hora).
export function lockedRows(rows) {
  const locks = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isLocked(row)) continue
    const id = rowId(row)
    if (id) locks.set(id, String(row.focusLockedAt ?? ''))
  }
  return locks
}

// Compara a leitura nova com a anterior da mesma chave (turma, prova e aplicação).
// Devolve o estado para a próxima leitura e as linhas com trava nova.
export function trackNewLocks(previous, key, rows) {
  const locks = lockedRows(rows)
  const state = { key, locks }
  if (!previous || previous.key !== key) return { state, fresh: [] }
  const seen = new Set()
  const fresh = (Array.isArray(rows) ? rows : []).filter((row) => {
    const id = rowId(row)
    if (!id || seen.has(id) || !locks.has(id)) return false
    seen.add(id)
    return previous.locks.get(id) !== locks.get(id)
  })
  return { state, fresh }
}

function sentence(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return /[.!?]$/.test(clean) ? clean : `${clean}.`
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || ''
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

// Texto do anúncio das travas novas ('' sem trava nova).
export function lockAnnouncementText(freshRows) {
  const rows = Array.isArray(freshRows) ? freshRows.filter(Boolean) : []
  if (!rows.length) return ''
  if (rows.length === 1) {
    const reason = sentence(lockReasonLabel(rows[0].focusLockReason))
    return `Prova bloqueada: ${rowName(rows[0])}.${reason ? ` ${reason}` : ''}`
  }
  const names = rows.map(rowName)
  const shown = names.slice(0, NAMES_IN_ANNOUNCEMENT)
  const rest = names.length - shown.length
  const list = rest > 0 ? `${shown.join(', ')} e mais ${plural(rest, 'aluno', 'alunos')}` : joinNames(shown)
  return `Provas bloqueadas: ${list}.`
}

// Hook do Monitor: devolve noteLocks(chave, linhas), chamado com a resposta de cada
// consulta do monitor-status (não com a lista esvaziada na troca de aplicação).
export function useMonitorLockAnnouncer() {
  const stateRef = useRef(null)
  return useCallback((key, rows) => {
    const { state, fresh } = trackNewLocks(stateRef.current, key, rows)
    stateRef.current = state
    const text = lockAnnouncementText(fresh)
    if (text) announce(text)
  }, [])
}
