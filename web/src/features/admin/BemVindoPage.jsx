import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, BookOpen, Building2, Check, HardDrive, ImagePlus, QrCode, Scale, ScrollText, Sparkles, UserPlus, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { useApi } from '../../hooks/useApi'
import { useAuth } from '../../context/AuthProvider'
import { useBranding } from '../../context/BrandingProvider'
import { resolveContentUrl } from '../../lib/contentMarkdown'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { PageLoading } from '../../components/ui/PageLoading'
import { RoomAddressContent, ROOM_ADDRESS_PATH } from './RoomAddress'
import { CHECKLIST_PATH } from './dashboard/PrimeirosPassosCard'

// Assistente de primeiro uso /bem-vindo (fase 3, A21 / P6-S7: UXI-04, OPS-09; D17 do P6).
// Abre depois do primeiro acesso e enquanto o assistente não foi concluído nem pulado
// (o Dashboard e a entrada do painel levam para cá). Quatro passos que usam as rotas que
// já existem, sem regra nova de criação:
//   1. Sua instituição: nome, sigla e logo (POST /api/branding, a escola padrão por
//      POST /api/admin/schools/update e a logo por POST /api/admin/upload-image);
//   2. Primeiro curso e turma (POST /api/admin/courses e /api/admin/class/create, a turma
//      já sem autocadastro); "Carregar curso de exemplo" só quando o pacote existe;
//   3. Alunos e professores: atalhos para Alunos e Contas;
//   4. Sala e segurança: o endereço da sala com o QR, o destino do backup e os Termos.
// Voltar, Pular este passo e Continuar em cada passo (no último, Pular este passo e
// Concluir terminam o assistente); "Pular o assistente" em todos. Só o fim (Concluir) e o
// pulo do assistente gravam POST /api/admin/setup/wizard, com os passos em que algo foi
// feito (passosFeitos): instituição e curso gravados, um atalho de pessoas ou da sala
// aberto. Licença de uso (A21b / P6-S10): o administrador que entrou pela senha temporária
// (sem o /primeiro-acesso, onde ela é aceita) vê antes dos passos o aceite da licença
// (checklist.licencaPendente); o servidor não conclui nem pula o assistente sem ele. O nome
// da instituição do passo 1 vira o "Licenciado para" quando o assistente termina (no
// servidor). O passo e o que já foi criado ficam no
// sessionStorage desta aba: os atalhos levam a outras telas, e a volta continua de onde
// parou, sem criar o curso duas vezes.

export const WIZARD_STEPS = [
  { id: 'instituicao', titulo: 'Sua instituição' },
  { id: 'curso', titulo: 'Primeiro curso e turma' },
  { id: 'pessoas', titulo: 'Alunos e professores' },
  { id: 'sala', titulo: 'Sala e segurança' },
]
const STORAGE_KEY = 'iclass-bem-vindo'
const PERIODS = ['Manhã', 'Tarde', 'Noite']
const NAME_MAX = 120
const SHORT_MAX = 12


function fold(value) {
  return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase()
}

// Nomes de fábrica (instalação limpa e modo demonstração): não vêm preenchidos no passo 1.
const DEFAULT_SCHOOL_NAMES = ['Minha instituição', 'IClass'].map(fold)

// Código do curso a partir do nome (as regras do servidor: letras sem acento, números, "-"
// e "_", até 64): "Técnico em Informática" -> TECNICO_EM_INFORMATICA (até 24 letras).
export function courseCodeFromName(name, suffix = 0) {
  const base = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24).replace(/_+$/g, '') || 'CURSO'
  return suffix > 0 ? `${base}_${suffix + 1}` : base
}

function readSaved() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return null
    const step = Number.isInteger(raw.step) && raw.step >= 0 && raw.step < WIZARD_STEPS.length ? raw.step : 0
    const feitos = Array.isArray(raw.feitos) ? raw.feitos.filter((id) => WIZARD_STEPS.some((s) => s.id === id)) : []
    const criado = raw.criado && typeof raw.criado === 'object' ? raw.criado : {}
    return { step, feitos, criado }
  } catch { return null }
}

function writeSaved(value) {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value)) } catch { /* aba sem armazenamento */ }
}

function clearSaved() {
  try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* idem */ }
}

function StepShortcut({ to, icon: Icon, title, text, onOpen }) {
  return (
    <Link to={to} onClick={onOpen} className="flex min-w-0 items-start gap-3 rounded-xl border border-border bg-surface-2 p-4 text-left hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon aria-hidden="true" size={18} /></span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-text">{title}</span>
        <span className="block text-xs text-muted">{text}</span>
      </span>
    </Link>
  )
}

export default function BemVindoPage() {
  const nav = useNavigate()
  const { setActiveWorkspace } = useAuth()
  const { refreshBranding } = useBranding()
  const saved = useMemo(() => readSaved(), [])
  const [step, setStep] = useState(saved?.step || 0)
  const [feitos, setFeitos] = useState(saved?.feitos || [])
  const [criado, setCriado] = useState(saved?.criado || {})
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState({})
  const headingRef = useRef(null)

  const checklist = useApi(CHECKLIST_PATH)
  const schools = useApi('/api/admin/schools')
  const branding = useApi('/api/branding?raw=1')
  const room = useApi(step === 3 ? ROOM_ADDRESS_PATH : null, [step])
  const ready = !(checklist.loading && !checklist.data)

  // Passo 1
  const [inst, setInst] = useState({ nome: '', sigla: '', logo: '' })
  const [instLoaded, setInstLoaded] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Passo 2
  const [curso, setCurso] = useState({ nome: '', turma: '', periodo: 'Manhã', autocadastro: false })
  const [exemplo, setExemplo] = useState(saved?.criado?.exemplo || null)

  useEffect(() => { document.title = 'Bem-vindo ao IClass' }, [])
  // O foco vai para o título a cada passo (e quando a tela de carregamento sai).
  useEffect(() => { if (ready) headingRef.current?.focus() }, [step, ready])
  useEffect(() => { writeSaved({ step, feitos, criado: { ...criado, exemplo } }) }, [step, feitos, criado, exemplo])

  const defaultSchool = Array.isArray(schools.data) ? schools.data[0] : null
  useEffect(() => {
    if (instLoaded || schools.loading || branding.loading) return
    const brand = branding.data || {}
    const brandName = brand.displayName || ''
    const schoolName = defaultSchool?.name || ''
    const nome = [brandName, schoolName].find((value) => value && !DEFAULT_SCHOOL_NAMES.includes(fold(value))) || ''
    setInst({ nome, sigla: brand.shortName || '', logo: brand.logoLightUrl || '' })
    setInstLoaded(true)
  }, [instLoaded, schools.loading, branding.loading, branding.data, defaultSchool])

  // Marca o passo como feito. Vai para a aba na hora: os atalhos dos passos 3 e 4 levam a
  // outra tela no mesmo clique, e a tela sai antes do efeito que grava a aba rodar.
  function markDone(id) {
    if (feitos.includes(id)) return
    const next = [...feitos, id]
    writeSaved({ step, feitos: next, criado: { ...criado, exemplo } })
    setFeitos(next)
  }

  function go(next) {
    setErrors({})
    setStep(Math.max(0, Math.min(WIZARD_STEPS.length - 1, next)))
  }

  async function finish(acao) {
    setBusy(true)
    setErrors({})
    try {
      // Só os passos em que algo foi feito: a instituição e o curso gravados, um atalho de
      // pessoas ou de segurança aberto. Passar por um passo com Continuar não conta.
      const passosFeitos = WIZARD_STEPS.map((s) => s.id).filter((id) => feitos.includes(id))
      await api.post('/api/admin/setup/wizard', { acao, passosFeitos })
      clearSaved()
      nav('/', { replace: true })
    } catch (error) {
      setErrors({ geral: error?.message || 'Não foi possível gravar agora. Tente de novo.' })
      setBusy(false)
    }
  }

  async function uploadLogo(file) {
    if (!file) return
    const form = new FormData()
    form.append('image', file)
    setUploading(true)
    setErrors({})
    try {
      const data = await api.post('/api/admin/upload-image', form)
      setInst((current) => ({ ...current, logo: data.url }))
    } catch (error) {
      setErrors({ logo: error?.message || 'Não foi possível enviar a logo.' })
    } finally {
      setUploading(false)
    }
  }

  async function saveInstitution() {
    const nome = inst.nome.trim().replace(/\s+/g, ' ')
    const sigla = inst.sigla.trim()
    const next = {}
    if (nome.length < 2) next.nome = nome ? 'O nome precisa ter pelo menos 2 letras.' : 'Informe o nome da instituição (ou use Pular este passo).'
    if (sigla.length > SHORT_MAX) next.sigla = `A sigla tem no máximo ${SHORT_MAX} caracteres.`
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    try {
      await api.post('/api/branding', { displayName: nome, shortName: sigla, logoLightUrl: inst.logo || '' })
      if (defaultSchool && defaultSchool.name !== nome) await api.post('/api/admin/schools/update', { id: defaultSchool.id, name: nome })
      refreshBranding?.()
      markDone('instituicao')
      go(1)
    } catch (error) {
      setErrors({ geral: error?.message || 'Não foi possível gravar. Tente de novo.' })
    } finally {
      setBusy(false)
    }
  }

  // Cria o curso (código tirado do nome, com sufixo se já existir) e a turma, sem
  // autocadastro a não ser que a pessoa marque. O que já foi criado não é criado de novo.
  async function saveCourse() {
    if (criado.courseId && criado.className) { markDone('curso'); go(2); return }
    const nomeCurso = curso.nome.trim()
    const turma = curso.turma.trim()
    const next = {}
    if (!criado.courseId && !nomeCurso) next.nomeCurso = 'Informe o nome do curso (ou use Pular este passo).'
    if (nomeCurso.length > NAME_MAX) next.nomeCurso = `O nome do curso tem no máximo ${NAME_MAX} caracteres.`
    if (!turma) next.turma = 'Informe o nome da turma, como 1A ou INFO-2027.'
    setErrors(next)
    if (Object.keys(next).length) return
    setBusy(true)
    let courseId = criado.courseId
    let courseName = criado.courseName
    try {
      if (!courseId) {
        for (let attempt = 0; attempt < 9 && !courseId; attempt += 1) {
          const id = courseCodeFromName(nomeCurso, attempt)
          try {
            await api.post('/api/admin/courses', { id, name: nomeCurso, schoolId: defaultSchool?.id || '' })
            courseId = id
            courseName = nomeCurso
          } catch (error) {
            const exists = error?.data?.field === 'id' && /existe/i.test(error?.message || '')
            if (!exists) throw error
          }
        }
        if (!courseId) throw new Error('Já existem cursos com esse nome. Use outro nome.')
        setCriado((current) => ({ ...current, courseId, courseName }))
      }
      await api.post('/api/admin/class/create', { name: turma, period: curso.periodo, courseId, registrationEnabled: curso.autocadastro === true })
      const className = turma.toUpperCase()
      const nextCriado = { ...criado, courseId, courseName, className, period: curso.periodo }
      const nextFeitos = feitos.includes('curso') ? feitos : [...feitos, 'curso']
      // Trocar o curso ativo recarrega a identidade do curso, e o BrandingProvider desmonta
      // a tela enquanto isso: o passo seguinte e a turma criada vão para a aba antes, para
      // a tela voltar no passo 3 sem pedir a turma de novo.
      writeSaved({ step: 2, feitos: nextFeitos, criado: { ...nextCriado, exemplo } })
      setCriado(nextCriado)
      setFeitos(nextFeitos)
      go(2)
      setActiveWorkspace?.({ courseId, courseName, schoolId: defaultSchool?.id || '', className, period: curso.periodo })
    } catch (error) {
      const field = error?.data?.field
      if (field === 'name' || field === 'id') setErrors({ nomeCurso: error.message })
      else setErrors({ geral: error?.message || 'Não foi possível criar o curso e a turma. Tente de novo.' })
    } finally {
      setBusy(false)
    }
  }

  async function loadExample() {
    setBusy(true)
    setErrors({})
    try {
      const data = await api.post('/api/admin/setup/example-course', {})
      setExemplo({ courseId: data.courseId, nome: data.nome })
      markDone('curso')
      checklist.refetch()
    } catch (error) {
      setErrors({ exemplo: error?.message || 'Não foi possível carregar o curso de exemplo.' })
    } finally {
      setBusy(false)
    }
  }

  if (!ready) {
    return <main className="min-h-screen grid place-items-center bg-bg text-text"><PageLoading /></main>
  }
  // O assistente é só da instalação nova: no IClass que já estava em uso (e no modo
  // demonstração), o endereço digitado leva ao painel.
  if (checklist.data && checklist.data.origem !== 'instalacao-nova') return <Navigate to="/" replace />

  const current = WIZARD_STEPS[step]
  const last = step === WIZARD_STEPS.length - 1
  const exampleAvailable = checklist.data?.cursoExemplo?.disponivel === true

  if (checklist.data?.licencaPendente) {
    // Com o assistente já concluído (instalação nova restaurada noutro computador), o aceite
    // volta ao painel; senão, o assistente segue do passo 1.
    return <LicenseGate onAccepted={(result) => {
      if (result?.setup?.assistenteConcluidoEm) nav('/', { replace: true })
      else checklist.refetch()
    }} />
  }

  // Assistente já concluído ou pulado (setup.assistenteConcluidoEm): o endereço /bem-vindo
  // leva ao painel, onde o cartão Primeiros passos mostra o que falta. Reabrir os passos
  // criaria outro curso e outra turma (conferência J3, D17 do P6).
  if (checklist.data && checklist.data.assistentePendente === false) return <Navigate to="/" replace />

  function onContinue() {
    if (step === 0) return saveInstitution()
    if (step === 1) return saveCourse()
    if (last) return finish('concluir')
    return go(step + 1)
  }

  // Pular este passo: segue sem gravar nada; no último passo, conclui o assistente.
  function onSkipStep() {
    if (last) return finish('concluir')
    return go(step + 1)
  }

  return (
    <main className="min-h-screen bg-bg text-text">
      <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">
        <article className="rounded-xl border border-border bg-surface p-5 sm:p-8 shadow-sm space-y-6" data-testid="bem-vindo">
          <header className="space-y-2">
            <p className="inline-flex items-center gap-2 text-sm font-medium text-primary"><Sparkles aria-hidden="true" size={16} /> Bem-vindo ao IClass</p>
            <p className="text-xs font-semibold uppercase tracking-[.14em] text-muted" data-testid="bem-vindo-passo">Passo {step + 1} de {WIZARD_STEPS.length}</p>
            <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">{current.titulo}</h1>
          </header>

          {step === 0 && (
            <section className="space-y-4" aria-label="Sua instituição">
              <p className="text-sm text-muted">O nome e a logo aparecem na tela de entrada dos alunos, nos documentos impressos e nos certificados. Dá para mudar depois em Identidade visual.</p>
              <Input label="Nome da instituição" value={inst.nome} maxLength={NAME_MAX} autoComplete="organization"
                onChange={(e) => setInst((c) => ({ ...c, nome: e.target.value }))} error={errors.nome} placeholder="Ex.: Escola Técnica Estadual Centro" />
              <Input label="Sigla (opcional)" value={inst.sigla} maxLength={SHORT_MAX}
                onChange={(e) => setInst((c) => ({ ...c, sigla: e.target.value }))} error={errors.sigla} placeholder="Ex.: ETEC" />
              <div className="space-y-2">
                <p className="text-[0.8125rem] font-medium text-muted">Logo (opcional)</p>
                <div className="flex flex-wrap items-center gap-3">
                  {inst.logo
                    ? <img src={resolveContentUrl(inst.logo)} alt="Logo escolhida" className="h-14 max-w-[160px] rounded-md border border-border bg-white object-contain p-1" />
                    : <span className="grid h-14 w-14 place-items-center rounded-md border border-dashed border-border text-subtle"><Building2 aria-hidden="true" size={22} /></span>}
                  <label className="inline-flex h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface-raised px-4 text-sm font-semibold text-text hover:bg-surface-2 focus-within:ring-2 focus-within:ring-focus">
                    <ImagePlus aria-hidden="true" size={16} /> {uploading ? 'Enviando...' : (inst.logo ? 'Trocar a logo' : 'Escolher imagem')}
                    <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only" disabled={uploading}
                      onChange={(e) => { uploadLogo(e.target.files?.[0]); e.target.value = '' }} />
                  </label>
                  {inst.logo && <Button variant="ghost" size="sm" onClick={() => setInst((c) => ({ ...c, logo: '' }))}>Tirar a logo</Button>}
                </div>
                <p className="text-xs text-muted">PNG, JPG, GIF ou WebP.</p>
                {errors.logo && <p role="alert" className="text-xs text-danger">{errors.logo}</p>}
              </div>
            </section>
          )}

          {step === 1 && (
            <section className="space-y-4" aria-label="Primeiro curso e turma">
              <p className="text-sm text-muted">O curso reúne os módulos, as apostilas e as avaliações. A turma é onde ficam os alunos, a chamada e as provas.</p>
              {criado.courseId && criado.className ? (
                <p role="status" data-testid="curso-criado" className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm">
                  <Check aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-success" />
                  <span>Curso <strong>{criado.courseName}</strong> com a turma <strong>{criado.className}</strong> ({criado.period}) criados. Os módulos e as apostilas entram depois, em Editor de conteúdo.</span>
                </p>
              ) : (
                <>
                  {criado.courseId
                    ? <p className="text-sm">Curso <strong>{criado.courseName}</strong> criado. Falta a turma.</p>
                    : <Input label="Nome do curso" value={curso.nome} maxLength={NAME_MAX} onChange={(e) => setCurso((c) => ({ ...c, nome: e.target.value }))} error={errors.nomeCurso} placeholder="Ex.: Técnico em Informática" />}
                  <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                    <Input label="Nome da turma" value={curso.turma} maxLength={40} onChange={(e) => setCurso((c) => ({ ...c, turma: e.target.value }))} error={errors.turma} placeholder="Ex.: 1A" />
                    <Select label="Período" value={curso.periodo} onChange={(e) => setCurso((c) => ({ ...c, periodo: e.target.value }))}>
                      {PERIODS.map((period) => <option key={period} value={period}>{period}</option>)}
                    </Select>
                  </div>
                  <label className="flex items-start gap-2.5 text-sm">
                    <input type="checkbox" className="mt-0.5 h-4 w-4" checked={curso.autocadastro} onChange={(e) => setCurso((c) => ({ ...c, autocadastro: e.target.checked }))} />
                    <span>Deixar alunos se cadastrarem sozinhos<span className="block text-xs text-muted">Desmarcado, só você e os professores cadastram os alunos. Dá para abrir depois em Turmas.</span></span>
                  </label>
                </>
              )}
              {exampleAvailable && (
                <div className="rounded-lg border border-border px-4 py-3 space-y-2" data-testid="curso-exemplo">
                  {exemplo
                    ? <p role="status" className="text-sm"><Check aria-hidden="true" size={16} className="mr-1 inline text-success" />Curso de exemplo <strong>{exemplo.nome}</strong> carregado, sem turmas e sem nada liberado.</p>
                    : (
                      <>
                        <p className="text-sm text-muted">Quer ver o IClass com conteúdo? O curso de exemplo traz apostilas e avaliações de TI para explorar. Ele entra sem turmas e sem nada liberado, e pode ser excluído depois.</p>
                        <Button variant="secondary" icon={BookOpen} loading={busy} onClick={loadExample}>Carregar curso de exemplo</Button>
                      </>
                    )}
                  {errors.exemplo && <p role="alert" className="text-xs text-danger">{errors.exemplo}</p>}
                </div>
              )}
            </section>
          )}

          {step === 2 && (
            <section className="space-y-4" aria-label="Alunos e professores">
              <p className="text-sm text-muted">Quando quiser, cadastre os alunos e as contas dos professores. Os atalhos abrem a tela certa; para voltar a este assistente enquanto não o concluir, abra o Dashboard. Depois de concluído, o cartão Primeiros passos do Dashboard mostra o que falta.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <StepShortcut to="/alunos" icon={Users} title="Cadastrar alunos" text="Um por um, na turma." onOpen={() => markDone('pessoas')} />
                <StepShortcut to="/alunos" icon={ScrollText} title="Importar planilha" text="Vários alunos de uma vez, pela tela Alunos." onOpen={() => markDone('pessoas')} />
                <StepShortcut to="/admins" icon={UserPlus} title="Convidar professor" text="Crie a conta e passe a senha a ele." onOpen={() => markDone('pessoas')} />
              </div>
            </section>
          )}

          {step === 3 && (
            <section className="space-y-5" aria-label="Sala e segurança">
              <div className="space-y-3">
                <h2 className="inline-flex items-center gap-2 text-sm font-semibold"><QrCode aria-hidden="true" size={16} className="text-primary" /> Endereço da sala</h2>
                {room.loading && !room.data ? <PageLoading /> : room.error
                  ? <p role="alert" className="text-sm text-danger">Não foi possível ler o endereço da sala agora. Ele fica no botão Endereço da sala do Dashboard.</p>
                  : <RoomAddressContent data={room.data} qrSize={240} />}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <StepShortcut to="/sistema" icon={HardDrive} title="Escolher destino do backup" text="Um pendrive ou HD externo guarda a cópia diária, em Sistema." onOpen={() => markDone('sala')} />
                <StepShortcut to="/lgpd" icon={ScrollText} title="Publicar Termos" text="Os Termos de Uso e a Política de Privacidade, em Privacidade." onOpen={() => markDone('sala')} />
              </div>
            </section>
          )}

          {errors.geral && <p role="alert" className="text-sm text-danger">{errors.geral}</p>}

          <footer className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button variant="ghost" onClick={() => finish('pular')} disabled={busy} className="w-full sm:w-auto">Pular o assistente</Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              {step > 0 && <Button variant="secondary" icon={ArrowLeft} onClick={() => go(step - 1)} disabled={busy} className="w-full sm:w-auto">Voltar</Button>}
              <Button variant="secondary" onClick={onSkipStep} disabled={busy} className="w-full sm:w-auto">Pular este passo</Button>
              <Button icon={last ? Check : ArrowRight} loading={busy} onClick={onContinue} className="w-full sm:w-auto">{last ? 'Concluir' : 'Continuar'}</Button>
            </div>
          </footer>
        </article>
      </div>
    </main>
  )
}

// Aceite da licença de uso antes do assistente (A21b): a caixa, o link para o texto (noutra
// aba) e "Aceitar e continuar" (POST /api/admin/setup/wizard { acao: 'aceitar-licenca' }).
export function LicenseGate({ onAccepted }) {
  const [aceite, setAceite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const headingRef = useRef(null)
  useEffect(() => { headingRef.current?.focus() }, [])

  async function accept() {
    if (!aceite) { setError('Para continuar, leia e aceite a licença de uso do IClass.'); return }
    setBusy(true)
    setError('')
    try {
      const result = await api.post('/api/admin/setup/wizard', { acao: 'aceitar-licenca', aceitarLicenca: true })
      onAccepted?.(result)
    } catch (err) {
      setError(err?.message || 'Não foi possível gravar agora. Tente de novo.')
      setBusy(false)
    }
  }

  return (
    <main className="min-h-screen bg-bg text-text">
      <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">
        <article className="rounded-xl border border-border bg-surface p-5 sm:p-8 shadow-sm space-y-6" data-testid="bem-vindo-licenca">
          <header className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium text-primary"><Sparkles aria-hidden="true" size={16} /> Bem-vindo ao IClass</p>
            <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none flex items-center gap-2">
              <Scale aria-hidden="true" size={22} className="text-primary" /> Licença de uso do IClass
            </h1>
          </header>
          <p className="text-sm text-muted">Antes de configurar o IClass, leia e aceite a licença de uso. Ela diz o que a instituição pode fazer com o IClass e que os dados dos alunos são da instituição.</p>
          <div className="space-y-1">
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={aceite}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? 'licenca-erro' : undefined}
                onChange={(event) => { setAceite(event.target.checked); setError('') }} />
              <span>Li e aceito a licença de uso do IClass</span>
            </label>
            <p className="pl-[26px] text-xs text-muted">
              <Link to="/licencas" target="_blank" rel="noopener" className="font-semibold text-text underline underline-offset-2 hover:opacity-80">Ler a licença de uso</Link> (abre em outra aba).
            </p>
            {error && <p id="licenca-erro" role="alert" className="pl-[26px] text-sm text-danger">{error}</p>}
          </div>
          <footer className="flex justify-end border-t border-border pt-4">
            <Button icon={ArrowRight} loading={busy} onClick={accept} className="w-full sm:w-auto">Aceitar e continuar</Button>
          </footer>
        </article>
      </div>
    </main>
  )
}
