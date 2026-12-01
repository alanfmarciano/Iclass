import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { Button } from './Button'
import { cn } from '../../lib/cn'
import { api } from '../../lib/api'
import { isTransientSaveError } from '../../hooks/useAutosave'

// Indicador do salvamento automático (fase 4, AG4; contrato C-G3-3): fica ao lado do
// campo e diz se o texto já está no servidor. O texto vai numa região role=status (o leitor
// de tela ouve "Salvando…" e "Salvo às 14:32" sem tirar o foco do campo); "Tentar de novo"
// fica fora dela, para não ser lido a cada mudança.
//
// status e savedAt vêm do useAutosave; error é o erro da última tentativa; onRetry é o
// retry do hook. timeZone: o fuso da escola (settings.timezone), quando a tela já tem; sem
// ele, o SaveStatus busca o fuso da escola em /api/settings/public (uma vez por página,
// useSchoolTimeZone) e, enquanto não chega ou se não vier, usa o do aparelho.
export function isValidTimeZone(zone) {
  if (!zone || typeof zone !== 'string') return false
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

let schoolTimeZone = { value: '', promise: null }

// Só para os testes: esquece o fuso já buscado.
export function resetSchoolTimeZoneCache() {
  schoolTimeZone = { value: '', promise: null }
}

export function loadSchoolTimeZone() {
  if (schoolTimeZone.value) return Promise.resolve(schoolTimeZone.value)
  if (schoolTimeZone.promise) return schoolTimeZone.promise
  const promise = Promise.resolve()
    .then(() => api.get('/api/settings/public', { auth: false }))
    .then((data) => {
      const zone = data && isValidTimeZone(data.timezone) ? data.timezone : ''
      if (zone) schoolTimeZone.value = zone
      return zone
    })
    .catch(() => '')
    .then((zone) => {
      // Falhou (servidor fora do ar): a próxima tela tenta de novo.
      if (schoolTimeZone.promise === promise) schoolTimeZone.promise = null
      return zone
    })
  schoolTimeZone.promise = promise
  return promise
}

// O fuso da escola: o que a tela passou ou o buscado no servidor; undefined = o do aparelho.
export function useSchoolTimeZone(explicit) {
  const given = isValidTimeZone(explicit) ? explicit : ''
  const [loaded, setLoaded] = useState(() => schoolTimeZone.value)
  useEffect(() => {
    if (given) return undefined
    let alive = true
    loadSchoolTimeZone().then((zone) => { if (alive && zone) setLoaded(zone) })
    return () => { alive = false }
  }, [given])
  return given || loaded || undefined
}
export function formatSavedTime(when, timeZone) {
  const date = when instanceof Date ? when : new Date(when)
  if (Number.isNaN(date.getTime())) return ''
  const options = { hour: '2-digit', minute: '2-digit' }
  try {
    return new Intl.DateTimeFormat('pt-BR', timeZone ? { ...options, timeZone } : options).format(date)
  } catch {
    return new Intl.DateTimeFormat('pt-BR', options).format(date)
  }
}

export function saveStatusText({ status, savedAt, error, timeZone, idleText = 'Salvo sozinho enquanto você escreve.' }) {
  if (status === 'alterado' || status === 'salvando') return 'Salvando…'
  if (status === 'erro') {
    if (isTransientSaveError(error)) return 'Não foi possível salvar: sem conexão com o servidor. O texto continua aqui e será salvo quando a conexão voltar.'
    const reason = error && error.message ? ` ${String(error.message).replace(/\s*\.?\s*$/, '.')}` : ''
    return `Não foi possível salvar.${reason} O texto continua aqui.`
  }
  if (savedAt) {
    const time = formatSavedTime(savedAt, timeZone)
    if (time) return `Salvo às ${time}.`
  }
  return idleText
}

export function SaveStatus({ status = 'salvo', savedAt = null, error = null, onRetry, timeZone, idleText, className }) {
  const zone = useSchoolTimeZone(timeZone)
  const text = saveStatusText({ status, savedAt, error, timeZone: zone, idleText })
  const failed = status === 'erro'
  const busy = status === 'alterado' || status === 'salvando'
  const Icon = failed ? AlertTriangle : busy ? Loader2 : CheckCircle2
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs', className)}>
      <p role="status" data-save-status={status} className={cn('flex min-w-0 flex-1 items-start gap-1.5 break-words', failed ? 'text-danger' : 'text-muted')}>
        <Icon size={14} aria-hidden="true" className={cn('mt-px shrink-0', busy && 'animate-spin motion-reduce:animate-none')} />
        <span className="min-w-0">{text}</span>
      </p>
      {failed && typeof onRetry === 'function' && (
        <Button size="sm" variant="secondary" onClick={() => { onRetry() }}>Tentar de novo</Button>
      )}
    </div>
  )
}

export default SaveStatus
