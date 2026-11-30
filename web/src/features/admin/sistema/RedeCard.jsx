import { useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, MonitorSmartphone, Save, Wifi, WifiOff } from 'lucide-react'
import { Card, CardHeader, CardBody } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Badge } from '../../../components/ui/Badge'
import { Modal } from '../../../components/ui/Modal'
import { QrCode } from '../../../components/ui/QrCode'
import { useCopyText } from '../../../components/ui/ManualCopyModal'
import { useApi } from '../../../hooks/useApi'
import { usePolling } from '../../../hooks/usePolling'
import { NO_NETWORK_TEXT, ROOM_ADDRESS_PATH } from '../RoomAddress'
import { api } from '../../../lib/api'
import { useToast } from '../../../context/ToastProvider'
import { ADMIN_ACCESS_MODES, ADMIN_ACCESS_OPTIONS, adminAccessLabel, CERTIFICATE_GUIDE_PATH, secureAdminLoginUrl } from '../../../lib/adminAccess'
import { ConexaoSeguraSection } from './ConexaoSeguraSection'
import { NomeNaRedeSection } from './NomeNaRedeSection'

// Cartão Rede da tela Sistema (H6): endereço para os alunos, com o QR code (H6a, OPS-10),
// os outros adaptadores desta máquina e, para quem gerencia o sistema, onde o painel do
// professor abre (settings.network.adminAccess, SEG-03, H6b). Só o administrador troca a
// regra; o professor vê qual vale. A opção da conexão segura ('rede') fica desligada
// enquanto o https não funcionar neste IClass, e a seção "Conexão segura" (H6c, só para o
// administrador) mostra o certificado e liga o https para os alunos. "Nome na rede"
// (A21c, mDNS): o estado do nome fixo (iclass.local) para todos; o administrador troca o
// nome e liga ou desliga o anúncio.

// GET /api/admin/network-info: { recommended, addresses: [{ name, address, kind, recommended,
// url }] }. A versão anterior devolvia só [{ name, address }]: sem url, mostra o IP.
export function networkAdapters(net) {
  const raw = Array.isArray(net) ? net : (net && Array.isArray(net.addresses) ? net.addresses : [])
  const list = raw.filter(Boolean).map((item) => (typeof item === 'string' ? { address: item } : item))
  // No formato antigo não havia recomendado: vale o primeiro, como a tela mostrava.
  const recommended = (net && !Array.isArray(net) && net.recommended) || list.find((item) => item.recommended) || (Array.isArray(net) ? list[0] || null : null)
  const isRecommended = (item) => !!recommended && item.address === recommended.address && (item.name || '') === (recommended.name || '')
  const others = list.filter((item) => !isRecommended(item))
  return {
    recommended,
    network: others.filter((item) => !item.kind || item.kind === 'rede'),
    hidden: others.filter((item) => item.kind === 'virtual' || item.kind === 'link-local'),
  }
}

// Nome na rede que ainda vai mudar sozinho: durante a sondagem (o POST espera até 1,5 s e
// pode voltar 'sondando' quando vários nomes estão ocupados, como lab1 a lab1-4 numa escola
// com vários laboratórios) a tela pergunta de novo a cada 1,5 s; 'indisponivel' (a porta
// UDP 5353 presa) pergunta no ritmo do vigia do servidor (30 s), que liga o nome quando a
// porta fica livre. Antes, a seção ficava em "Conferindo se ... está livre" até recarregar.
export const NAME_PROBE_POLL_MS = 1500
export const NAME_RETRY_POLL_MS = 30000
export function namePollMs(state) {
  if (state === 'sondando') return NAME_PROBE_POLL_MS
  if (state === 'indisponivel') return NAME_RETRY_POLL_MS
  return 0
}

const KIND_LABELS = { virtual: 'virtual', 'link-local': 'sem endereço da rede' }

function AdapterLine({ item }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Wifi size={15} className="text-info shrink-0" aria-hidden="true" />
      <code className="font-mono text-text break-all">{item.url || item.address}</code>
      {item.name && <Badge tone="neutral">{item.name}</Badge>}
      {KIND_LABELS[item.kind] && <span className="text-xs text-muted">({KIND_LABELS[item.kind]})</span>}
    </div>
  )
}

export function RedeCard({ canManage = false, isAdmin = false }) {
  const netApi = useApi('/api/admin/network-info')
  const net = netApi.data
  const room = useApi(ROOM_ADDRESS_PATH)
  const { copy, manualCopy } = useCopyText()
  const settings = useApi(canManage ? '/api/admin/network-settings' : null, [canManage])
  const current = settings.data?.adminAccess || ''
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  // Confirmação antes de salvar: 'local' (este aparelho sai do painel) ou 'rede' (este
  // aparelho, por http, vai para o endereço seguro).
  const [confirmMode, setConfirmMode] = useState('')
  const toast = useToast()
  useEffect(() => { if (current) setChoice(current) }, [current])

  const adapters = networkAdapters(net)
  const studentUrl = room.data?.studentUrl || adapters.recommended?.url || ''
  const qrRows = room.data?.studentUrl ? room.data?.qr?.rows : null
  // 'rede' só com a conexão segura servindo aos outros aparelhos (httpsReady: o IP da rede
  // está no certificado). Servidor anterior, sem o campo: vale httpsAvailable.
  const httpsReady = settings.data?.httpsReady !== undefined ? settings.data.httpsReady === true : settings.data?.httpsAvailable === true
  // Quem muda daqui para "só o computador do IClass" estando em outro aparelho perde o
  // painel neste aparelho logo depois de salvar: pede confirmação antes.
  const elsewhere = settings.data?.thisComputer === false
  // Em outro aparelho por http, "só com conexão segura" tira este aparelho do http: depois
  // de salvar, a tela vai para o login no endereço seguro.
  const plainElsewhere = elsewhere && settings.data?.secure !== true
  const secureLogin = secureAdminLoginUrl(settings.data?.httpsUrl)
  const changed = !!choice && choice !== current
  const nameInfo = net?.hostname && typeof net.hostname === 'object' ? net.hostname : null
  const nameState = (canManage && settings.data?.hostname?.estado) || nameInfo?.estado || null
  const pollMs = namePollMs(nameState)
  usePolling(async (requestOptions) => {
    const results = await Promise.all([
      netApi.refetch(true, requestOptions),
      canManage ? settings.refetch(true, requestOptions) : true,
    ])
    return results.every(Boolean)
  }, { intervalMs: pollMs, enabled: pollMs > 0, immediate: false })
  // O nome saiu da sondagem (ou da porta presa): o endereço da sala busca de novo para o
  // "ou digite" aparecer (ou sumir) com o nome que ficou.
  const lastNameState = useRef(nameState)
  useEffect(() => {
    const before = lastNameState.current
    lastNameState.current = nameState
    if (before && before !== nameState && namePollMs(before) > 0) room.refetch(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nameState])

  async function save() {
    setBusy(true)
    try {
      const r = await api.post('/api/admin/network-settings', { adminAccess: choice })
      setConfirmMode('')
      toast.success(r?.unchanged ? 'Nada mudou.' : `Painel do professor agora abre em: ${adminAccessLabel(choice)}.`)
      if (!r?.unchanged && choice === ADMIN_ACCESS_MODES.SECURE && plainElsewhere && secureLogin) {
        window.location.assign(secureLogin)
        return
      }
      settings.refetch(true)
    } catch (e) {
      toast.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  // Alunos pela conexão segura ligados ou desligados: o endereço da sala, o QR e os
  // endereços passam de http para https (ou o contrário) na hora, sem recarregar a página.
  function reloadAfterSecureChange() {
    settings.refetch(true)
    netApi.refetch(true)
    room.refetch(true)
  }
  function requestSave() {
    if (choice === ADMIN_ACCESS_MODES.LOCAL && elsewhere) { setConfirmMode(ADMIN_ACCESS_MODES.LOCAL); return }
    if (choice === ADMIN_ACCESS_MODES.SECURE && plainElsewhere) { setConfirmMode(ADMIN_ACCESS_MODES.SECURE); return }
    save()
  }

  return (
    <Card>
      {/* "Rede": o nome que as mensagens de recusa e de ajuda citam (Sistema → Rede). */}
      <CardHeader title="Rede" subtitle="Endereços da rede local para os alunos acessarem e onde o painel do professor abre" />
      <CardBody className="space-y-5">
        <div className="space-y-3" data-testid="room-address-card">
          {!net && <p className="text-sm text-muted flex items-center gap-2"><Wifi size={16} aria-hidden="true" /> Endereços aparecem quando o servidor estiver rodando.</p>}
          {net && !adapters.recommended && (
            <p className="text-sm text-warning flex items-start gap-2" role="status"><WifiOff size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {NO_NETWORK_TEXT}</p>
          )}
          {adapters.recommended && (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              {qrRows && <QrCode rows={qrRows} url={studentUrl} size={140} className="shrink-0 self-center sm:self-auto" />}
              <div className="min-w-0 space-y-1.5">
                <p className="text-xs font-semibold uppercase text-muted">Para os alunos</p>
                <p className="font-mono text-lg font-bold text-text break-all" data-testid="student-url">{studentUrl}</p>
                {room.data?.nameUrl && room.data?.mdnsState === 'ativo' && (
                  <p className="text-sm text-muted break-all" data-testid="student-name-url">ou digite <span className="font-mono text-text">{room.data.nameUrl}</span></p>
                )}
                {adapters.recommended.name && <p className="text-xs text-muted">Adaptador: {adapters.recommended.name}. Digite com o número da porta depois dos dois-pontos.</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="secondary" icon={Copy} onClick={() => copy(studentUrl, { success: 'Endereço copiado', label: 'Endereço da sala' })}>Copiar endereço</Button>
                  <a href="/endereco" target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-text">
                    <ExternalLink size={15} aria-hidden="true" /> Projetar em tela cheia
                  </a>
                </div>
              </div>
            </div>
          )}
          {adapters.network.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted">Outros endereços desta máquina na rede:</p>
              {adapters.network.map((item, i) => <AdapterLine key={`${item.name}-${item.address}-${i}`} item={item} />)}
            </div>
          )}
          {adapters.hidden.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">Outros adaptadores (não use)</summary>
              <p className="mt-1 text-xs text-muted">Máquinas virtuais, VPN e adaptadores sem endereço da rede: os celulares dos alunos não chegam por eles.</p>
              <div className="mt-2 space-y-1.5">
                {adapters.hidden.map((item, i) => <AdapterLine key={`${item.name}-${item.address}-${i}`} item={item} />)}
              </div>
            </details>
          )}
        </div>

        <NomeNaRedeSection
          name={nameInfo}
          settings={canManage && isAdmin ? settings.data : null}
          port={net?.port}
          canEdit={canManage && isAdmin && !!settings.data?.hostname}
          onSaved={reloadAfterSecureChange}
        />
        {canManage && current && (
          <div className="border-t border-border pt-4 space-y-3" data-testid="admin-access-settings">
            <div>
              <p className="text-sm font-semibold text-text inline-flex items-center gap-2"><MonitorSmartphone size={16} /> Painel do professor</p>
              <p className="text-xs text-muted mt-1">Em quais aparelhos o painel do professor abre. Os alunos entram do mesmo jeito em qualquer opção.</p>
            </div>
            {isAdmin ? (
              <fieldset className="space-y-2" disabled={busy}>
                <legend className="sr-only">Onde o painel do professor abre</legend>
                {ADMIN_ACCESS_OPTIONS.map((option) => {
                  const unavailable = option.value === ADMIN_ACCESS_MODES.SECURE && !httpsReady
                  const id = `admin-access-${option.value}`
                  return (
                    <label key={option.value} htmlFor={id} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${choice === option.value ? 'border-primary bg-primary-soft' : 'border-border'} ${unavailable ? 'opacity-60' : 'cursor-pointer'}`}>
                      <input id={id} type="radio" name="admin-access" value={option.value} checked={choice === option.value} disabled={unavailable} onChange={() => setChoice(option.value)} className="mt-1" />
                      <span>
                        <span className="font-medium text-text">{option.label}</span>
                        {option.value === current && <Badge tone="neutral" className="ml-2">em uso</Badge>}
                        <span className="block text-xs text-muted mt-0.5">{option.description}</span>
                        {unavailable && <span className="block text-xs text-warning mt-0.5">{option.unavailable}</span>}
                      </span>
                    </label>
                  )
                })}
              </fieldset>
            ) : (
              <p className="text-sm text-text">Em uso: <strong className="font-semibold">{adminAccessLabel(current)}</strong>. Só o administrador muda esta opção.</p>
            )}
            {isAdmin && (
              <div className="flex justify-end">
                <Button size="sm" icon={Save} loading={busy} disabled={!changed} onClick={requestSave}>Salvar acesso ao painel</Button>
              </div>
            )}
          </div>
        )}
        {canManage && isAdmin && current && (
          <ConexaoSeguraSection https={net?.https} settings={settings.data} copy={copy} onSaved={reloadAfterSecureChange} />
        )}
      </CardBody>
      <Modal open={confirmMode === ADMIN_ACCESS_MODES.LOCAL} onClose={() => !busy && setConfirmMode('')} title="Fechar o painel neste aparelho?"
        description="Você está usando o painel em outro aparelho, fora do computador do IClass."
        footer={<><Button variant="ghost" disabled={busy} onClick={() => setConfirmMode('')}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar mesmo assim</Button></>}>
        <p className="text-sm text-text">Depois de salvar, o painel do professor só abre no computador onde o IClass está ligado. Este aparelho sai do painel na hora, e para voltar a usar daqui alguém precisa trocar a opção nesse computador.</p>
      </Modal>
      <Modal open={confirmMode === ADMIN_ACCESS_MODES.SECURE} onClose={() => !busy && setConfirmMode('')} title="Usar o painel só pela conexão segura?"
        description="Você está usando o painel em outro aparelho, por http."
        footer={<><Button variant="ghost" disabled={busy} onClick={() => setConfirmMode('')}>Cancelar</Button><Button loading={busy} onClick={save}>Salvar e abrir o endereço seguro</Button></>}>
        <div className="space-y-2 text-sm text-text">
          <p>Depois de salvar, este aparelho vai para o login no endereço seguro{secureLogin ? <> (<span className="font-mono break-all">{settings.data?.httpsUrl}</span>)</> : ''} e você entra de novo.</p>
          <p>Instale antes o certificado do IClass neste aparelho e nos dos outros professores (guia em <a href={CERTIFICATE_GUIDE_PATH} target="_blank" rel="noopener" className="underline font-semibold">/certificado</a>): sem ele, o navegador avisa que a conexão não é particular.</p>
        </div>
      </Modal>
      {manualCopy}
    </Card>
  )
}
