import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LockOpen, UserPlus } from 'lucide-react'
import { DataTable } from '../../components/ui/Table'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { PageState } from '../../components/ui/PageState'
import { PageHeader } from '../../components/ui/PageHeader'
import { StatCard } from '../../components/ui/StatCard'
import { useApi } from '../../hooks/useApi'
import { useAuth } from '../../context/AuthProvider'
import { useToast } from '../../context/ToastProvider'
import { api } from '../../lib/api'
import { normalizeSearch } from '../../lib/textSearch'
import { LoginProtectionBadge, UNLOCK_LOGIN_HINT } from './loginProtection'
import { ADMIN_PERMISSIONS, accountRoleId, canAccessAdminPermission, permissionLabel, roleLabelOf, roleScopeOf } from '../../lib/adminPermissions'
import { PageContainer } from '../../components/layout/PageContainer'

// Nome da linha de uma conta para os botões dela (DataTable getRowLabel): o nome da pessoa;
// sem nome, o e-mail; se o nome se repete na lista (comparado pela regra da busca,
// normalizeSearch: sem acento nem maiúscula), o e-mail vai junto, para o leitor de tela não
// ler dois "Ações de Prof" iguais.
export function accountRowLabeler(accounts) {
  const nameOf = (account) => (typeof account?.name === 'string' ? account.name.trim() : '')
  const seen = new Map()
  for (const account of accounts || []) {
    const key = normalizeSearch(nameOf(account))
    if (key) seen.set(key, (seen.get(key) || 0) + 1)
  }
  return (account) => {
    const name = nameOf(account)
    const email = typeof account?.email === 'string' ? account.email.trim() : ''
    if (!name) return email
    return email && seen.get(normalizeSearch(name)) > 1 ? `${name} (${email})` : name
  }
}

export default function AdminsPage() {
  const nav = useNavigate()
  const { auth } = useAuth()
  const { data: admins, loading, error, refetch } = useApi('/api/admin/accounts')
  // Catálogo dos papéis (FUN-13): rótulo e escopo de cada um, do servidor.
  const { data: rolesData } = useApi('/api/admin/roles')
  const { data: schools } = useApi('/api/admin/schools')
  const roles = rolesData?.roles || []
  const schoolName = (id) => (schools || []).find((school) => String(school.id) === String(id))?.name || id
  const canManage = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.ACCOUNTS_MANAGE)
  const toast = useToast()
  const [unlocking, setUnlocking] = useState(null)

  // "Liberar login" (H5b; SEG-06): a conta com atraso por senha errada volta a entrar na
  // hora, sem trocar a senha. Só quem administra contas.
  async function unlockLogin(row) {
    setUnlocking(row.email)
    try {
      const r = await api.post('/api/admin/accounts/unlock-login', { email: row.email })
      toast?.success(r?.message || 'Login liberado.')
      refetch()
    } catch (e) { toast?.error(e.message) } finally { setUnlocking(null) }
  }

  const rows = admins || []
  const stats = useMemo(() => ({
    total: rows.length,
    admins: rows.filter((a) => accountRoleId(a) === 'admin').length,
    // Professores, professores auxiliares, Secretaria e Coordenação.
    others: rows.filter((a) => accountRoleId(a) !== 'admin').length,
  }), [rows])

  const open = (emailAddr) => nav('/admins/' + encodeURIComponent(emailAddr))
  // Nome de cada linha para os botões dela (fase 4, B8; ACS-21): "Ações de Ana Souza".
  const rowLabel = useMemo(() => accountRowLabeler(rows), [rows])

  const columns = [
    // Selo do atraso e "Liberar login" sob o nome, na primeira coluna (H5b): a 375 px a
    // tabela rola para o lado e a coluna própria do fim ficava fora da tela (sobra do H5b, J2).
    { key: 'name', label: 'Nome', render: (r) => (
      <div className="flex flex-col items-start gap-1.5">
        <span className="font-medium text-text">{r.name || '—'}</span>
        {r.loginProtection && (
          <div className="flex flex-wrap items-center gap-2">
            <LoginProtectionBadge protection={r.loginProtection} />
            {canManage && (
              <Button size="sm" variant="secondary" icon={LockOpen} title={UNLOCK_LOGIN_HINT} loading={unlocking === r.email}
                onClick={(event) => { event.stopPropagation(); unlockLogin(r) }}>Liberar login</Button>
            )}
          </div>
        )}
      </div>
    ) },
    { key: 'email', label: 'E-mail', render: (r) => <span className="text-muted">{r.email}</span> },
    // Selo do papel com o rótulo do catálogo (Secretaria, Coordenação...).
    { key: 'role', label: 'Papel', render: (r) => <Badge tone={accountRoleId(r) === 'admin' ? 'neutral' : 'info'}>{roleLabelOf(roles, accountRoleId(r))}</Badge> },
    // Escopo conforme o papel: turmas (professor e professor auxiliar), escolas
    // (Secretaria e Coordenação) ou tudo (administrador).
    { key: 'assignedClasses', label: 'Turmas ou escolas', render: (r) => {
      const scope = roleScopeOf(roles, accountRoleId(r))
      if (scope === 'tudo') return 'Todas as turmas'
      if (scope === 'escolas') return (r.assignedSchoolIds || []).map(schoolName).join(', ') || '—'
      return (r.assignedClasses || []).map((assignment) => assignment.className).join(', ') || '—'
    } },
    { key: 'additionalPermissions', label: 'Acessos extras', render: (r) => accountRoleId(r) !== 'admin' && (r.additionalPermissions || []).length
      ? <span className="text-xs text-muted">{r.additionalPermissions.map(permissionLabel).join(', ')}</span>
      : '—' },
  ]

  return (
    <PageContainer size="padrao" className="space-y-6">
      <PageHeader title="Contas de acesso" subtitle="Administradores, professores, Secretaria e Coordenação com acesso ao painel">
        {canManage ? <Button icon={UserPlus} onClick={() => nav('/admins/novo')}>Nova conta</Button> : <Badge tone="neutral">Somente consulta</Badge>}
      </PageHeader>

      <div className="grid grid-cols-3 gap-4">
        <StatCard label="Total de contas" value={stats.total} icon="KeyRound" />
        <StatCard label="Administradores" value={stats.admins} icon="ShieldCheck" />
        <StatCard label="Professores e equipe" value={stats.others} icon="GraduationCap" />
      </div>

      <PageState loading={loading} error={error} onRetry={refetch}>
        <DataTable columns={columns} rows={rows.map((a, i) => ({ id: a.email || i, ...a }))}
          searchKeys={['name', 'email']} rowActions={(r) => open(r.email)} onRowClick={(r) => open(r.email)}
          getRowLabel={rowLabel}
          emptyTitle="Nenhuma conta" />
      </PageState>
    </PageContainer>
  )
}
