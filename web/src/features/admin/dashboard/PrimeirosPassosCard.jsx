import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { CheckCircle2, Circle, EyeOff, Rocket } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { HelpLink } from '../../../components/ui/HelpLink'
import { useApi } from '../../../hooks/useApi'
import { api } from '../../../lib/api'
import { useAuth } from '../../../context/AuthProvider'
import { canAccessAdminPermission, isFullAdmin } from '../../../lib/adminPermissions'

// Cartão "Primeiros passos" (fase 3, A21 / P6-S7: UXI-04; D17 do P6). Os itens vêm do
// servidor (GET /api/admin/setup/checklist, calculados do próprio dado: nunca ficam
// desatualizados). Aparece só numa instalação nova e enquanto houver item pendente. O
// administrador pleno vê os oito itens e pode ocultar o cartão (POST
// /api/admin/setup/wizard), com "Mostrar de novo" logo em seguida para desfazer; os outros
// papéis do painel veem os itens das telas que abrem, sem backup e Termos e sem
// "Ocultar" (o servidor decide: podeOcultar). Com redirectWhenPending, leva o
// administrador ao assistente /bem-vindo enquanto ele não foi concluído nem pulado (o
// painel abre nele depois do primeiro acesso) ou a licença de uso não foi aceita (A21b).

export const CHECKLIST_PATH = '/api/admin/setup/checklist'

export function PrimeirosPassosCard({ redirectWhenPending = false }) {
  const { auth } = useAuth()
  const fullAdmin = isFullAdmin(auth)
  const canSee = fullAdmin || canAccessAdminPermission(auth, 'page.dashboard')
  const checklist = useApi(canSee ? CHECKLIST_PATH : null)
  const [hiddenNow, setHiddenNow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!canSee) return null
  const data = checklist.data
  if (!data) return null
  // A licença pendente também leva ao /bem-vindo (A21b, ajuste 1), mesmo com o assistente
  // concluído: a instalação nova restaurada noutro computador pela backup-cli chega assim, e
  // o aceite não tinha outro caminho de tela.
  if (redirectWhenPending && fullAdmin && (data.assistentePendente || data.licencaPendente)) return <Navigate to="/bem-vindo" replace />

  async function act(acao) {
    setBusy(true)
    setError('')
    try {
      await api.post('/api/admin/setup/wizard', { acao })
      setHiddenNow(acao === 'ocultar-primeiros-passos')
      await checklist.refetch()
    } catch (e) {
      setError(e?.message || 'Não foi possível gravar agora. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  if (hiddenNow && data.oculto) {
    return (
      <div role="status" data-testid="primeiros-passos-ocultos" className="flex flex-col gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <span>Primeiros passos ocultados. Eles não voltam sozinhos: se foi sem querer, mostre de novo agora.</span>
        <Button variant="ghost" size="sm" loading={busy} onClick={() => act('mostrar-primeiros-passos')}>Mostrar de novo</Button>
      </div>
    )
  }
  if (!data.mostrar) return null

  const itens = Array.isArray(data.itens) ? data.itens : []
  const feitos = itens.filter((item) => item.feito).length
  const total = itens.length || 1
  const percent = Math.round((feitos / total) * 100)

  return (
    <section aria-labelledby="primeiros-passos-titulo" data-testid="primeiros-passos" className="premium-card rounded-2xl p-4 sm:p-5 space-y-4 min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="primeiros-passos-titulo" className="inline-flex items-center gap-2 text-base font-semibold text-text">
            <Rocket aria-hidden="true" size={18} className="text-primary" /> Primeiros passos
            <HelpLink topic="primeiros-passos" className="h-7 w-7" />
          </h2>
          <p className="mt-0.5 text-sm text-muted">O que falta para o IClass ficar pronto para as aulas.</p>
        </div>
        {data.podeOcultar && <Button variant="ghost" size="sm" icon={EyeOff} loading={busy} onClick={() => act('ocultar-primeiros-passos')}>Ocultar</Button>}
      </header>

      <div>
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{feitos} de {itens.length} feitos</span>
          <span>{percent}%</span>
        </div>
        <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Primeiros passos feitos" aria-valuemin={0} aria-valuemax={itens.length} aria-valuenow={feitos}>
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-danger">{error}</p>}

      <ul className="divide-y divide-border">
        {itens.map((item) => (
          <li key={item.id} data-testid={`passo-${item.id}`} data-feito={item.feito ? 'sim' : 'nao'} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex min-w-0 items-start gap-2.5">
              {item.feito
                ? <CheckCircle2 aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-success" />
                : <Circle aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-subtle" />}
              <div className="min-w-0">
                <p className={`text-sm font-medium ${item.feito ? 'text-muted line-through decoration-1' : 'text-text'}`}>
                  {item.titulo}
                  <span className="sr-only">{item.feito ? ' (feito)' : ' (pendente)'}</span>
                </p>
                {!item.feito && <p className="text-xs text-muted">{item.texto}</p>}
              </div>
            </div>
            {!item.feito && item.link && (
              <Link to={item.link} className="inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-border px-3 text-sm font-medium text-text hover:bg-surface-2 sm:w-auto">
                {item.acao || 'Abrir'}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
