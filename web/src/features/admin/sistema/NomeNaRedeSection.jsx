import { useEffect, useState } from 'react'
import { Globe, Save } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Switch } from '../../../components/ui/Switch'
import { cn } from '../../../lib/cn'
import { api } from '../../../lib/api'
import { useToast } from '../../../context/ToastProvider'

// Seção "Nome na rede" do cartão Rede (fase 3, A21c / P6-S8, D19; OPS-10). Em vez do IP,
// que muda de uma aula para outra, os aparelhos podem digitar um nome fixo (iclass.local),
// anunciado pelo próprio IClass na rede da sala (mDNS). O QR code com o IP continua sendo
// o caminho principal: nem todo celular reconhece o nome.
//
// name: o bloco `hostname` de GET /api/admin/network-info (ou de network-settings)
//   { configurado, emUso, estado, conflitoCom: { nome, ip } | null, desligadoPor, nameUrl }.
// settings: GET /api/admin/network-settings ({ hostname, mdns, ... }), só do administrador,
//   que é quem troca o nome e liga ou desliga o anúncio.

export const HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/
export const HOSTNAME_HINT = 'Use só letras minúsculas sem acento, números e hífen, como sala3.'
export const NAME_NOTICE = 'Nem todo celular reconhece o nome. O QR code funciona sempre.'

// O estado do anúncio em palavras, com o tom do texto.
export function nameStateText(name, port) {
  if (!name || !name.estado) return null
  const base = name.configurado || 'iclass'
  const where = (host) => (port ? `${host}.local:${port}` : `${host}.local`)
  switch (name.estado) {
    case 'ativo':
      if (name.emUso && name.emUso !== base) {
        const ip = name.conflitoCom?.ip ? ` (${name.conflitoCom.ip})` : ''
        return { tone: 'warning', text: `Em uso por outro computador${ip}: usando ${name.emUso}.local. Os aparelhos podem digitar ${where(name.emUso)}.` }
      }
      return { tone: 'success', text: `Ativo: os aparelhos podem digitar ${where(name.emUso || base)}.` }
    case 'sondando':
      return { tone: 'muted', text: `Conferindo se ${base}.local está livre na rede...` }
    case 'conflito':
      return { tone: 'warning', text: `Em uso por outros computadores: ${base}.local e as variações até ${base}-9. Escolha outro nome.` }
    case 'indisponivel':
      return { tone: 'warning', text: 'Indisponível neste computador (porta UDP 5353). Os aparelhos entram pelo endereço com o IP ou pelo QR code.' }
    default:
      if (name.desligadoPor === 'modo-teste') return { tone: 'muted', text: 'Desligado no modo de demonstração e nos testes.' }
      return { tone: 'muted', text: 'Desligado: os aparelhos entram pelo endereço com o IP ou pelo QR code.' }
  }
}

const TONE_CLASS = { success: 'text-success', warning: 'text-warning', muted: 'text-muted' }

export function NomeNaRedeSection({ name, settings, port, canEdit = false, onSaved }) {
  const toast = useToast()
  const storedName = settings?.hostname?.configurado || name?.configurado || 'iclass'
  const storedMdns = settings ? settings.mdns !== false : true
  const [value, setValue] = useState(storedName)
  const [announce, setAnnounce] = useState(storedMdns)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setValue(storedName) }, [storedName])
  useEffect(() => { setAnnounce(storedMdns) }, [storedMdns])

  const current = settings?.hostname || name
  if (!current) return null
  const state = nameStateText(current, port)
  const typed = value.trim().toLowerCase().replace(/\.local$/, '')
  const invalid = canEdit && (typed === 'localhost' || !HOSTNAME_PATTERN.test(typed))
  const changed = typed !== storedName || announce !== storedMdns

  async function save() {
    if (invalid) return
    setBusy(true)
    try {
      const body = {}
      if (typed !== storedName) body.hostname = typed
      if (announce !== storedMdns) body.mdns = announce
      const r = await api.post('/api/admin/network-settings', body)
      toast.success(r?.unchanged ? 'Nada mudou.' : (announce ? `Nome na rede salvo: ${typed}.local.` : 'Anúncio do nome na rede desligado.'))
      onSaved?.()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border pt-4 space-y-3" data-testid="network-name-settings">
      <div>
        <p className="text-sm font-semibold text-text inline-flex items-center gap-2"><Globe size={16} aria-hidden="true" /> Nome na rede</p>
        <p className="text-xs text-muted mt-1">Em vez do IP, que pode mudar de uma aula para outra, os aparelhos podem digitar um nome fixo.</p>
      </div>
      {state && <p className={`text-sm ${TONE_CLASS[state.tone] || 'text-text'} [overflow-wrap:anywhere]`} role="status" data-testid="network-name-state">{state.text}</p>}
      {canEdit && (
        <fieldset className="space-y-3" disabled={busy}>
          <legend className="sr-only">Nome na rede</legend>
          <div className="space-y-1">
            <label htmlFor="network-hostname" className="text-[0.8125rem] font-medium text-muted">Nome na rede</label>
            <div className="flex max-w-sm items-stretch">
              <input
                id="network-hostname"
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={40}
                value={value}
                onChange={(e) => setValue(e.target.value.toLowerCase())}
                aria-invalid={invalid ? 'true' : undefined}
                aria-describedby="network-hostname-hint"
                className={cn('h-11 min-w-0 flex-1 px-3.5 rounded-l-lg bg-surface-2 border font-mono text-text text-sm transition-all duration-300 hover:border-[var(--border-strong)] focus:bg-surface', invalid ? 'border-danger' : 'border-border')}
              />
              <span className="inline-flex h-11 items-center rounded-r-lg border border-l-0 border-border bg-surface px-3 font-mono text-sm text-muted" aria-hidden="true">.local</span>
            </div>
            <p id="network-hostname-hint" className={`text-xs ${invalid ? 'text-danger' : 'text-muted'}`}>
              {typed === 'localhost' ? 'O nome "localhost" é reservado deste computador. Escolha outro, como sala3.' : HOSTNAME_HINT}
            </p>
          </div>
          <div className="space-y-1">
            <Switch id="network-mdns" checked={announce} onChange={setAnnounce} disabled={busy} label="Anunciar o nome na rede (mDNS)" />
            <p className="text-xs text-muted">Desligado, os aparelhos entram só pelo endereço com o IP ou pelo QR code.</p>
          </div>
          <div className="flex justify-end">
            <Button size="sm" icon={Save} loading={busy} disabled={!changed || invalid} onClick={save}>Salvar nome na rede</Button>
          </div>
        </fieldset>
      )}
      <p className="text-xs text-muted">{NAME_NOTICE}</p>
    </div>
  )
}
