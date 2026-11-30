import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Monitor, ShieldCheck, UserPlus } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthProvider'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { PageLoading } from '../components/ui/PageLoading'
import { checkNewPassword, passwordHint, passwordMinLength } from '../lib/passwordPolicy'

// Primeiro acesso (fase 3, A20 / P6-S6: OPS-09, UXI-04; D16 do P6): numa instalação nova,
// quem instalou cria o administrador de verdade aqui, no próprio computador do IClass,
// sem procurar a senha temporária no bootstrap-admin.txt. Fora do AppShell e sem login.
// O servidor decide (GET /api/setup/state): de outro aparelho a página só explica onde
// abrir; com o IClass já configurado, leva para a tela de entrada. Quem cria a conta aceita
// a licença de uso do IClass (A21b / P6-S10: a caixa é obrigatória e o texto abre em
// /licencas, noutra aba, sem perder o que foi digitado); depois vem o assistente
// /bem-vindo (A21).

const NAME_MAX = 80
export const LICENSE_REQUIRED = 'Para continuar, leia e aceite a licença de uso do IClass.'

// Medidor simples da política do instrutor (o servidor confere o resto, como as senhas
// comuns): quantos caracteres faltam.
export function passwordMeterText(password) {
  const min = passwordMinLength('instructor')
  const length = String(password || '').trim().length
  if (!length) return passwordHint('instructor')
  if (length < min) return `Faltam ${min - length} ${min - length === 1 ? 'caractere' : 'caracteres'} (mínimo de ${min}).`
  return 'Tamanho bom. Evite senhas óbvias, como o seu nome ou 1234567890.'
}

export default function PrimeiroAcessoPage() {
  const { auth, loginFirstAdmin } = useAuth()
  const nav = useNavigate()
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [attempt, setAttempt] = useState(0)
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const [aceite, setAceite] = useState(false)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)

  useEffect(() => { document.title = 'Primeiro acesso ao IClass' }, [])

  useEffect(() => {
    let active = true
    setState((current) => ({ ...current, loading: true, error: '' }))
    api.get('/api/setup/state', { auth: false })
      .then((data) => { if (active) setState({ loading: false, error: '', data }) })
      .catch((error) => { if (active) setState({ loading: false, error: error?.message || 'Não foi possível falar com o IClass.', data: null }) })
    return () => { active = false }
  }, [attempt])

  async function submit(event) {
    event.preventDefault()
    const next = {}
    const name = nome.trim().replace(/\s+/g, ' ')
    if (name.length < 3) next.nome = name ? 'O nome precisa ter pelo menos 3 letras.' : 'Informe o seu nome.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = email.trim() ? 'Informe um e-mail válido, como nome@escola.com.br.' : 'Informe o seu e-mail.'
    const passwordProblem = checkNewPassword(senha, undefined, 'instructor')
    if (passwordProblem) next.senha = passwordProblem
    else if (senha !== confirmacao) next.confirmacao = 'As senhas não coincidem.'
    if (!aceite) next.aceitarLicenca = LICENSE_REQUIRED
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      const who = await loginFirstAdmin({ nome: name, email: email.trim(), senha, aceitarLicenca: true })
      nav(typeof who?.redirect === 'string' && who.redirect.startsWith('/') ? who.redirect : '/', { replace: true })
    } catch (error) {
      const data = error?.data || {}
      if (error?.status === 409 || error?.status === 403) {
        setErrors({ geral: error.message })
        setAttempt((value) => value + 1)
      } else if (['nome', 'email', 'senha', 'aceitarLicenca'].includes(data.field)) {
        setErrors({ [data.field]: error.message })
      } else {
        setErrors({ geral: error?.message || 'Não foi possível criar a conta. Tente de novo.' })
      }
    } finally {
      setBusy(false)
    }
  }

  // Ao editar um campo, o erro dele sai (o medidor da senha volta a aparecer).
  function edit(field, setter) {
    return (event) => {
      setter(event.target.value)
      setErrors((current) => (current[field] || current.geral ? { ...current, [field]: undefined, geral: undefined } : current))
    }
  }

  const data = state.data
  const alreadyIn = auth?.role === 'admin'

  return (
    <main className="min-h-screen bg-bg text-text">
      <div className="mx-auto w-full max-w-lg px-4 py-6 sm:py-12">
        <article className="rounded-xl border border-border bg-surface p-5 sm:p-8 shadow-sm space-y-6">
          <header className="space-y-2">
            <h1 className="text-2xl font-bold inline-flex items-center gap-2">
              <UserPlus aria-hidden="true" size={22} className="text-primary" /> Vamos configurar o IClass
            </h1>
            <p className="text-sm text-muted">Crie a conta do administrador: é com ela que você vai entrar no painel e cadastrar professores, cursos e turmas.</p>
          </header>

          {state.loading && !data && <PageLoading />}

          {state.error && !data && (
            <div role="alert" className="rounded-lg border border-border bg-surface-2 p-4 text-sm space-y-3">
              <p>{state.error}</p>
              <Button variant="secondary" size="sm" onClick={() => setAttempt((value) => value + 1)}>Tentar de novo</Button>
            </div>
          )}

          {data && !data.esteComputador && (
            <div role="status" data-testid="setup-other-device" className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm">
              <Monitor aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-muted" />
              <p>Abra o IClass no computador onde ele foi instalado (pelo endereço <strong>http://localhost:{typeof window !== 'undefined' && window.location.port ? window.location.port : '3000'}</strong>) para criar a conta do administrador.</p>
            </div>
          )}

          {data && data.esteComputador && !data.primeiroAcesso && (
            <div role="status" data-testid="setup-done" className="space-y-3 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm">
              <p className="inline-flex items-start gap-2"><ShieldCheck aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-success" /> {errors.geral || 'O IClass já está configurado. Entre com a sua conta.'}</p>
              <Link to={alreadyIn ? '/' : '/login?mode=admin'} className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-fg hover:opacity-90">
                {alreadyIn ? 'Ir para o painel' : 'Ir para a tela de entrada'}
              </Link>
            </div>
          )}

          {data && data.esteComputador && data.primeiroAcesso && (
            <form onSubmit={submit} className="space-y-4" noValidate data-testid="first-admin-form">
              <Input label="Seu nome" autoComplete="name" value={nome} maxLength={NAME_MAX}
                onChange={edit('nome', setNome)} error={errors.nome} />
              <Input label="Seu e-mail (é com ele que você entra)" type="email" autoComplete="username" inputMode="email" value={email}
                onChange={edit('email', setEmail)} error={errors.email} />
              <Input label="Senha" type="password" autoComplete="new-password" value={senha}
                onChange={edit('senha', setSenha)} error={errors.senha} helper={passwordMeterText(senha)} />
              <Input label="Confirmar a senha" type="password" autoComplete="new-password" value={confirmacao}
                onChange={edit('confirmacao', setConfirmacao)} error={errors.confirmacao} />
              <div className="space-y-1">
                <label className="flex items-start gap-2.5 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={aceite}
                    aria-invalid={errors.aceitarLicenca ? 'true' : undefined}
                    aria-describedby={errors.aceitarLicenca ? 'aceite-licenca-erro' : undefined}
                    onChange={(event) => {
                      setAceite(event.target.checked)
                      setErrors((current) => (current.aceitarLicenca || current.geral ? { ...current, aceitarLicenca: undefined, geral: undefined } : current))
                    }} />
                  <span>Li e aceito a licença de uso do IClass</span>
                </label>
                <p className="pl-[26px] text-xs text-muted">
                  <Link to="/licencas" target="_blank" rel="noopener" className="font-semibold text-text underline underline-offset-2 hover:opacity-80">Ler a licença de uso</Link> (abre em outra aba).
                </p>
                {errors.aceitarLicenca && <p id="aceite-licenca-erro" role="alert" className="pl-[26px] text-sm text-danger">{errors.aceitarLicenca}</p>}
              </div>
              {errors.geral && <p role="alert" className="text-sm text-danger">{errors.geral}</p>}
              <Button type="submit" className="w-full" loading={busy}>Criar minha conta</Button>
              <p className="text-xs text-muted">Esta página só funciona neste computador. Depois, a conta entra de qualquer aparelho da escola liberado em Sistema → Rede.</p>
            </form>
          )}
        </article>
      </div>
    </main>
  )
}
