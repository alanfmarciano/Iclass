import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle, ArrowRight, BookOpen, CheckCircle2, ChevronDown, ExternalLink, GraduationCap, KeyRound, Layers3, LogIn, MonitorX, RefreshCw, ShieldCheck, Sparkles, User, UserPlus, Wifi } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { ThemeToggle } from '../components/ui/ThemeToggle'
import { useAuth } from '../context/AuthProvider'
import { useToast } from '../context/ToastProvider'
import { api } from '../lib/api'
import { cn } from '../lib/cn'
import { errorIdFor, fieldErrorProps, fieldErrorsFrom, focusFirstError } from '../lib/formErrors'
import { passwordHint } from '../lib/passwordPolicy'
import { useBranding } from '../context/BrandingProvider'
import { InsecureConnectionNotice } from '../components/ui/InsecureConnectionNotice'
import { adminAccessRefusalText, CERTIFICATE_GUIDE_PATH, LOCAL_ONLY_TEXT, secureAdminLoginUrl } from '../lib/adminAccess'
import { useConnectionInfo } from '../hooks/useConnectionInfo'
import { DOCUMENTS_CHANGED_MESSAGE, MINOR_GUARDIAN_MESSAGE, guardianComplete, isMinorBirthDate, todayIso } from '../lib/legalAcceptance'

const emptyGuardian = { name: '', phone: '', email: '', parentesco: '' }
// Links dos Termos e da Política (H8a-2): abrem em nova aba, com o curso escolhido no
// cadastro (os marcadores do texto usam os dados da escola dele).
function legalHref(path, courseId) {
  return courseId ? `${path}?courseId=${encodeURIComponent(courseId)}` : path
}
function LegalLink({ path, courseId, children }) {
  return <a href={legalHref(path, courseId)} target="_blank" rel="noopener noreferrer" className="font-medium text-text underline">{children}</a>
}
const LOCAL_QUICK_KEY = 'iclass-local-quick-token'
// Opções dos dois grupos do topo do formulário (SegmentedControl). O texto visível continua o
// de antes; a descrição do "Senha" vira a dica do mouse (title) e a descrição do botão.
const PROFILE_OPTIONS = [
  { value: 'student', label: 'Aluno' },
  { value: 'admin', label: 'Instrutor' },
]
const STUDENT_ACTION_OPTIONS = [
  { value: 'login', label: 'Entrar' },
  { value: 'register', label: 'Cadastro' },
  { value: 'recover', label: 'Senha', description: 'Esqueci a senha: pedir uma nova ao professor' },
]
// Erros do formulário (fase 4, B9; ACS-13, contrato C6 do G4). O nome do campo que o servidor
// manda no 400 ({ error, field }) vira o id do campo nesta tela; campo que a tela não mostra
// (matrícula, situação) cai no erro geral.
const FIELD_IDS = {
  name: 'ln', nomeSocial: 'lns', email: 'le', password: 'lp', phone: 'lph',
  courseId: 'lcc', studentClass: 'lc', birthDate: 'lbd',
  guardian: 'lgn', 'guardian.name': 'lgn', 'guardian.phone': 'lgp', guardianPhone: 'lgp',
  'guardian.email': 'lge', 'guardian.parentesco': 'lgr',
  acceptedTerms: 'laceite', termsDocumentId: 'laceite', privacyDocumentId: 'laceite',
}
const GUARDIAN_IDS = ['lgn', 'lgp', 'lge', 'lgr']
const FORM_IDS = {
  login: ['le', 'lp'],
  recover: ['le'],
  register: ['ln', 'lns', 'le', 'lp', 'lph', 'lcc', 'lc', 'lbd', ...GUARDIAN_IDS, 'laceite'],
}
const SUBMIT_FALLBACK = {
  login: 'Não foi possível entrar. Tente de novo.',
  register: 'Não foi possível criar a conta. Tente de novo.',
  recover: 'Não foi possível enviar o pedido. Tente de novo.',
}
// Caixa do erro geral, ligada ao e-mail e à senha quando os dois ficam marcados.
export const LOGIN_ERROR_ID = 'login-erro'
export const TERMS_REQUIRED_TEXT = 'Aceite os Termos de Uso e a Política de Privacidade.'
export const BIRTH_DATE_REQUIRED_TEXT = 'Informe a data de nascimento.'
// Mensagem de erro de um campo que não é <Input> (listas de curso e turma, caixa do aceite).
function FieldError({ id, errors }) {
  return errors[id] ? <span id={errorIdFor(id)} role="alert" className="text-xs text-danger">{errors[id]}</span> : null
}
export const RECOVER_SENT_TEXT = 'Pedido enviado. Avise o professor: ele vai gerar uma senha temporária para você. No próximo acesso, entre com ela e escolha uma senha nova.'
export default function LoginPage() {
  const [mode, setMode] = useState(() => {
    if (typeof window === 'undefined') return 'student'
    return new URLSearchParams(window.location.search).get('mode') === 'admin' ? 'admin' : 'student'
  }) // 'student' | 'admin'
  const [studentAction, setStudentActionState] = useState('login') // login | register | recover
  // Pedido de nova senha enviado (UXA-13): a tela diz o próximo passo no lugar do formulário.
  const [recoverSent, setRecoverSent] = useState(false)
  // Erro do último envio (fase 4, B9; ACS-13, contrato C6 do G4). Antes ia só para um toast
  // que sumia, os campos ficavam sem aria-invalid e o foco caía no <body>. Agora fica no
  // formulário: formError é o erro geral, numa caixa com role=alert logo acima do botão
  // (credentials: e-mail ou senha errados; os dois campos ficam marcados e ligados à caixa,
  // porque o servidor não diz qual dos dois errou); fieldErrors ({ id: mensagem }) é o erro de
  // um campo, mostrado no próprio campo. Os dois somem no envio seguinte e ao trocar de perfil
  // ou de ação; o erro de um campo some quando ele é editado.
  const [formError, setFormError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  // Para onde vai o foco depois do erro: aplicado depois de a tela atualizar (a seção do
  // responsável pode ter acabado de abrir).
  const [errorFocus, setErrorFocus] = useState(null)
  const formErrorCountRef = useRef(0)
  const formRef = useRef(null)
  const submittingRef = useRef(false)
  const clearErrors = () => { setFormError(null); setFieldErrors({}) }
  const clearFieldError = (id) => setFieldErrors((current) => {
    if (!current[id]) return current
    const next = { ...current }
    delete next[id]
    return next
  })
  useEffect(() => {
    if (!errorFocus) return
    if (errorFocus.errors) focusFirstError(formRef, errorFocus.errors)
    else document.getElementById(errorFocus.fieldId)?.focus()
  }, [errorFocus])
  const setStudentAction = (action) => { setRecoverSent(false); clearErrors(); setStudentActionState(action) }
  // Saída do aviso "Pedido enviado" (fase 4, B8): "Fazer outro pedido" volta ao pedido com o
  // texto digitado (para corrigir um e-mail errado) e "Voltar para o login" ao Entrar. O botão
  // some com o aviso, então o foco vai para o campo do e-mail em vez de se perder. Antes, clicar
  // de novo em "Senha" refazia o pedido; o SegmentedControl não repete a opção já escolhida.
  const [focusEmailAt, setFocusEmailAt] = useState(0)
  const leaveRecoverSent = (action) => { setStudentAction(action); setFocusEmailAt((count) => count + 1) }
  useEffect(() => { if (focusEmailAt) document.getElementById('le')?.focus() }, [focusEmailAt])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [nomeSocial, setNomeSocial] = useState('')
  const [phone, setPhone] = useState('')
  const [guardian, setGuardian] = useState(emptyGuardian)
  const [showGuardian, setShowGuardian] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  // Data de nascimento (H8a-2, SEG-09): obrigatória no autocadastro; para menor de 18
  // anos, o responsável também.
  const [birthDate, setBirthDate] = useState('')
  // Documentos que a tela mostra no aceite (GET /api/legal/documents): os ids vão no
  // cadastro, e o servidor responde 409 se a escola publicou outra versão no meio.
  const [legalDocs, setLegalDocs] = useState(null)
  const [legalDocsAttempt, setLegalDocsAttempt] = useState(0)
  const [courseValue, setCourseValue] = useState('')
  const [classValue, setClassValue] = useState('')
  const [classes, setClasses] = useState([])
  const [loading, setLoading] = useState(false)
  // Login com atraso por senha errada (H5b; SEG-06, 429 { loginDelayed }): o aviso fica na
  // tela, e não só no toast, para quem chamar o professor saber o que dizer.
  const [delayNotice, setDelayNotice] = useState(null)
  const [quickLoginBusy, setQuickLoginBusy] = useState(null)
  const [demoEnabled, setDemoEnabled] = useState(false)
  // Como o servidor trata o painel do professor neste aparelho (GET /api/connection, SEG-03),
  // relido quando a tela volta a ficar visível, ao abrir a aba do instrutor e no
  // "Verificar de novo": o administrador pode liberar o aparelho com esta tela aberta.
  const { connection, checking: checkingConnection, refresh: refreshConnection, override: overrideConnection } = useConnectionInfo()
  const [localQuickToken, setLocalQuickToken] = useState(() => {
    if (typeof sessionStorage === 'undefined') return ''
    try { return sessionStorage.getItem(LOCAL_QUICK_KEY) || '' } catch { return '' }
  })
  const { loginAdmin, loginAdminSetup, loginLocalQuick, loginStudent } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const setupHandledRef = useRef(false)
  const { branding } = useBranding()
  const bLogo = branding?.logoLightUrl || branding?.logoDarkUrl || ''
  const bName = branding?.displayName || 'IClass'
  const bWelcome = branding?.loginWelcome || ''
  const bgStyle = branding?.loginBgUrl ? { backgroundImage: 'url('+branding.loginBgUrl+')', backgroundSize: 'cover', backgroundPosition: 'center' } : (branding?.loginBgColor ? { background: branding.loginBgColor } : undefined)

  useEffect(() => {
    if (setupHandledRef.current || typeof window === 'undefined') return
    const localQuickPrefix = '#local-quick='
    if (window.location.hash.startsWith(localQuickPrefix)) {
      setupHandledRef.current = true
      const token = decodeURIComponent(window.location.hash.slice(localQuickPrefix.length)).trim()
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
      if (token) {
        setLocalQuickToken(token)
        try { sessionStorage.setItem(LOCAL_QUICK_KEY, token) } catch {}
      }
      return
    }
    const prefix = '#admin-setup='
    if (!window.location.hash.startsWith(prefix)) return
    setupHandledRef.current = true
    const token = decodeURIComponent(window.location.hash.slice(prefix.length)).trim()
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
    if (!token) return

    setMode('admin')
    setLoading(true)
    loginAdminSetup(token)
      .then(() => nav('/', { replace: true }))
      .catch((error) => toast.error(error.message || 'Não foi possível autorizar o modo administrativo local.'))
      .finally(() => setLoading(false))
  }, [loginAdminSetup, nav, toast])

  useEffect(() => {
    try {
      const r = sessionStorage.getItem('iclass-logout-reason')
      if (r) {
        sessionStorage.removeItem('iclass-logout-reason')
        let serverMessage = ''
        try { serverMessage = sessionStorage.getItem('iclass-logout-message') || ''; sessionStorage.removeItem('iclass-logout-message') } catch {}
        if (r === 'admin-network') {
          // Painel recusado neste aparelho com a sessão aberta: volta na aba do instrutor,
          // com o aviso da tela e o motivo do servidor.
          setMode('admin')
          toast.error(serverMessage || LOCAL_ONLY_TEXT)
          return
        }
        // Sessão encerrada por uma ação no servidor (lib/sessionRevoked.js): o texto vem dele.
        if (r === 'logout') return
        if (r === 'password_reset' || r === 'password_changed') {
          toast.info(serverMessage || 'A senha desta conta foi alterada. Entre de novo com a senha nova.')
          return
        }
        if (r === 'ended_elsewhere') {
          toast.info(serverMessage || 'Esta sessão foi encerrada pela própria conta em outro aparelho. Faça login novamente.')
          return
        }
        if (r === 'replaced') {
          toast.info(serverMessage || 'Sessão encerrada porque a conta foi acessada em outro dispositivo. Faça login novamente.')
          return
        }
        const msg = r === 'idle' ? 'Sua sessão expirou por inatividade. Faça login novamente.' : r === 'restart' ? 'O servidor foi reiniciado. Faça login novamente.' : 'Sua sessão expirou. Faça login novamente.'
        toast.info(msg)
      }
    } catch {}
  }, [])

  const registering = mode === 'student' && studentAction === 'register'
  useEffect(() => {
    if (!registering) return undefined
    let active = true
    const query = courseValue ? `?courseId=${encodeURIComponent(courseValue)}` : ''
    api.get(`/api/legal/documents${query}`, { auth: false })
      .then((data) => { if (active) setLegalDocs(data) })
      .catch(() => { if (active) setLegalDocs(null) })
    return () => { active = false }
  }, [registering, courseValue, legalDocsAttempt])

  // Menor de 18 anos: a seção do responsável abre sozinha e passa a ser obrigatória.
  const minorRegistration = registering && isMinorBirthDate(birthDate)
  useEffect(() => { if (minorRegistration) setShowGuardian(true) }, [minorRegistration])

  useEffect(() => {
    api.get('/api/classes', { auth: false }).then((r) => setClasses(Array.isArray(r) ? r : (r.classes || []))).catch(() => setClasses([]))
  }, [])

  // Instalação nova (fase 3, A20 / P6-S6): no computador do IClass, enquanto ninguém criou o
  // administrador, a entrada leva ao primeiro acesso (sem a senha temporária do arquivo).
  // Com a autorização do modo setup na URL (#admin-setup, #local-quick), fica aqui.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash) return undefined
    let active = true
    api.get('/api/setup/state', { auth: false, background: true })
      .then((r) => { if (active && r?.primeiroAcesso === true) nav('/primeiro-acesso', { replace: true }) })
      .catch(() => {})
    return () => { active = false }
  }, [nav])

  // Botões de acesso rápido só aparecem quando o servidor está em modo demonstração (TEST_MODE=1).
  useEffect(() => {
    api.get('/api/test-mode', { auth: false }).then((r) => setDemoEnabled(r?.enabled === true)).catch(() => setDemoEnabled(false))
  }, [])

  // Recusa do painel vinda de um 403 (o administrador mudou a regra com a tela aberta):
  // atualiza o aviso da aba do instrutor sem esperar outra consulta.
  function noteRefusal(err) {
    const adminAccess = err?.status === 403 && err?.data?.adminAccess
    if (!adminAccess) return
    const patch = { adminAccess, adminAccessError: err.data.error || '', insecureAdmin: false }
    if (err.data.httpsUrl !== undefined) patch.httpsUrl = err.data.httpsUrl
    overrideConnection((current) => ({ ...(current || {}), ...patch }))
  }

  // Alunos pela conexão segura (Sistema → Rede, H6c): a tela foi aberta por http antes da
  // troca, e o servidor recusa o login, o cadastro e o pedido de senha por http com a
  // resposta de estado do contrato 9, { adminAccess: 'https-required', httpsUrl }. Vai
  // para a mesma tela no endereço seguro.
  function goSecureForStudent(err) {
    const httpsUrl = err?.status === 403 && err?.data?.adminAccess === 'https-required' ? err.data.httpsUrl : ''
    if (typeof httpsUrl !== 'string' || !/^https:\/\//.test(httpsUrl)) return false
    window.location.assign(`${httpsUrl.replace(/\/+$/, '')}/login`)
    return true
  }

  // Erro de campo: marcado no campo, com o foco no primeiro (a seção do responsável abre se
  // o erro é dela).
  function showFieldErrors(errors) {
    if (Object.keys(errors).some((id) => GUARDIAN_IDS.includes(id))) setShowGuardian(true)
    setFieldErrors(errors)
    setErrorFocus({ errors })
  }

  // Erro do envio no formulário (B9). Login que falhou: o foco vai para a senha, ou para o
  // e-mail se ele está vazio (antes caía no <body>).
  function showSubmitError(err) {
    const action = mode === 'admin' ? 'login' : studentAction
    const loginAction = action === 'login'
    const focusLogin = () => setErrorFocus({ fieldId: email.trim() ? 'lp' : 'le' })
    // Login em espera: o aviso fixo acima do botão já mostra o texto; o toast repetido
    // cobria o botão "Entrar" no celular.
    if (loginAction && err?.status === 429 && err?.data?.loginDelayed) {
      setDelayNotice({ mode, text: err.message })
      focusLogin()
      return
    }
    // Painel recusado neste aparelho: o motivo fica no aviso da aba do instrutor.
    if (mode === 'admin' && err?.status === 403 && err?.data?.adminAccess) {
      toast.error(err.message || SUBMIT_FALLBACK.login)
      focusLogin()
      return
    }
    const credentials = loginAction && err?.status === 401
    const mapped = fieldErrorsFrom(err, { campos: FIELD_IDS })
    const fields = Object.fromEntries(Object.entries(mapped).filter(([id]) => FORM_IDS[action].includes(id)))
    if (!credentials && Object.keys(fields).length) { showFieldErrors(fields); return }
    formErrorCountRef.current += 1
    const text = (typeof err?.message === 'string' && err.message.trim()) || SUBMIT_FALLBACK[action]
    setFormError({ key: formErrorCountRef.current, text, credentials })
    if (loginAction) focusLogin()
  }

  async function submit(e) {
    e.preventDefault()
    // Envio em andamento: o botão carregando já não envia de novo (B9); a trava cobre o envio
    // que chega por outro caminho antes de a tela atualizar.
    if (submittingRef.current) return
    submittingRef.current = true
    setLoading(true); setDelayNotice(null); clearErrors()
    try {
      if (mode === 'admin') {
        try { await loginAdmin(email, password) } catch (err) { noteRefusal(err); throw err }
        nav('/')
      } else if (studentAction === 'register') {
        // O navegador já pede os campos com required; estas conferências cobrem o que ele não
        // confere (o responsável do menor) e o envio que chega sem passar por ele.
        if (!birthDate) { showFieldErrors({ lbd: BIRTH_DATE_REQUIRED_TEXT }); return }
        if (minorRegistration && !guardianComplete(guardian)) { showFieldErrors({ [guardian.name.trim() ? 'lgp' : 'lgn']: MINOR_GUARDIAN_MESSAGE }); return }
        if (!acceptedTerms) { showFieldErrors({ laceite: TERMS_REQUIRED_TEXT }); return }
        const courseId = courseValue
        const studentClass = classValue
        const hasGuardian = guardian.name || guardian.phone || guardian.email || guardian.parentesco
        try {
          await api.post('/api/student/register', {
            name, nomeSocial, email, password, phone, courseId, studentClass, birthDate,
            guardian: hasGuardian ? guardian : undefined,
            acceptedTerms,
            termsDocumentId: legalDocs?.terms?.documentId || undefined,
            privacyDocumentId: legalDocs?.privacy?.documentId || undefined,
          }, { auth: false })
        } catch (err) {
          // A escola publicou outra versão enquanto a tela estava aberta: busca a nova e
          // pede o aceite de novo (o aviso fica na caixa do aceite).
          if (err?.status === 409 && err?.data?.code === 'documents_changed') {
            setAcceptedTerms(false)
            setLegalDocsAttempt((value) => value + 1)
            const text = err.data.error || DOCUMENTS_CHANGED_MESSAGE
            throw Object.assign(new Error(text), { status: 409, data: { error: text, field: 'acceptedTerms' } })
          }
          throw err
        }
        await loginStudent(email, password)
        toast.success('Solicitação de matrícula enviada')
        nav('/aluno')
      } else if (studentAction === 'recover') {
        await api.post('/api/student/recover', { email }, { auth: false })
        setRecoverSent(true)
      } else {
        await loginStudent(email, password); nav('/aluno')
      }
    } catch (err) {
      if (mode === 'student' && goSecureForStudent(err)) { toast.info(err.message || 'Abra o endereço seguro para entrar.'); return }
      showSubmitError(err)
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  async function quickLogin(kind) {
    setQuickLoginBusy(kind)
    try {
      if (localQuickToken) {
        await loginLocalQuick(localQuickToken, kind)
        nav(kind === 'student' ? '/aluno' : '/')
        return
      }
      // completar: o clique só semeia o que falta (não desfaz a prova em andamento, as
      // tentativas nem as correções da demonstração feitas em outro aparelho).
      const accounts = await api.post('/api/test/seed', { completar: true }, { auth: false })
      if (kind === 'student') {
        await loginStudent(accounts.student.email, accounts.student.password)
        nav('/aluno')
      } else {
        const account = kind === 'admin' ? accounts.admin : accounts.professor
        try { await loginAdmin(account.email, account.password) } catch (err) { noteRefusal(err); throw err }
        nav('/')
      }
    } catch (err) {
      if (localQuickToken && [403, 404, 410].includes(err?.status)) {
        setLocalQuickToken('')
        try { sessionStorage.removeItem(LOCAL_QUICK_KEY) } catch {}
      }
      toast.error(err.message || 'Falha no acesso rápido')
    } finally {
      setQuickLoginBusy(null)
    }
  }

  const isRegister = mode === 'student' && studentAction === 'register'
  // Painel do professor recusado neste aparelho ('local' ou 'rede' sem conexão segura).
  const adminRefusal = connection && connection.adminAccess && connection.adminAccess !== 'ok'
    ? adminAccessRefusalText(connection.adminAccess, connection.adminAccessError, connection.httpsUrl)
    : ''
  // 'rede' com a conexão segura funcionando: o botão leva ao login no endereço https.
  const secureLoginUrl = adminRefusal && connection.adminAccess === 'https-required' ? secureAdminLoginUrl(connection.httpsUrl) : ''
  const activeCourses = Array.from(new Map((classes || []).map((c) => [c.courseId, c.courseName])).entries()).map(([id, name]) => ({ id, name }))
  const courseClasses = (classes || []).filter((c) => c.courseId === courseValue)
  const setG = (patch) => setGuardian((g) => ({ ...g, ...patch }))
  // Campo do cadastro editado: o erro dele sai (o aviso não fica falando de um valor antigo).
  const edit = (id, set) => (event) => { set(event.target.value); clearFieldError(id) }
  const editGuardian = (id, key) => (event) => { setG({ [key]: event.target.value }); clearFieldError(id) }
  // E-mail ou senha errados (401 do login): os dois campos ficam marcados e ligados à caixa
  // do erro; a borda vermelha vem do aria-invalid.
  const credentialsInvalid = formError?.credentials ? { 'aria-invalid': true, 'aria-describedby': LOGIN_ERROR_ID } : {}

  return (
    <div className="login-page app-canvas relative min-h-full overflow-y-auto" style={bgStyle}>
      <span className="ambient-orb pointer-events-none absolute -left-32 top-1/3 h-80 w-80 rounded-full bg-primary-soft blur-3xl" aria-hidden />
      <span className="ambient-orb ambient-orb-delayed pointer-events-none absolute right-8 top-12 h-72 w-72 rounded-full bg-info-soft blur-3xl" aria-hidden />
      <div className="absolute right-5 top-5 z-20 rounded-xl glass-panel"><ThemeToggle /></div>

      <main className="relative z-10 mx-auto grid min-h-full w-full max-w-[1360px] items-center gap-10 px-5 py-8 lg:grid-cols-[minmax(0,1.05fr)_minmax(430px,.78fr)] lg:px-12 lg:py-10 xl:gap-24">
        <section className="hidden max-w-2xl lg:block app-enter">
          <div className="mb-16 flex items-center gap-3">
            {bLogo ? <img src={bLogo} alt={bName} className="h-11 max-w-[210px] object-contain" /> : (
              <>
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-fg shadow-[0_12px_32px_var(--primary-glow)]"><GraduationCap size={23} /></span>
                <span className="text-xl font-semibold tracking-[-0.03em] text-text">{bName}</span>
              </>
            )}
          </div>
          <div className="mb-9 inline-flex items-center gap-2 rounded-full border border-border bg-surface-glass px-3.5 py-2 text-xs font-medium text-muted backdrop-blur-xl">
            <Sparkles size={14} className="text-primary" /> Aprendizagem que flui com você
          </div>
          {/* Frase de abertura, não título (fase 4, B8; ACS-11): o h1 da tela é o "Acesse sua
              conta" do formulário, o único que aparece em toda largura (este lado some no celular). */}
          <p className="max-w-xl text-5xl font-semibold leading-[1.04] tracking-[-0.055em] text-text xl:text-6xl">
            Conhecimento em movimento. <span className="text-primary">Resultados reais.</span>
          </p>
          <p className="mt-6 max-w-xl text-lg leading-8 text-muted">
            {bWelcome || 'Um ambiente claro e conectado para transformar aulas, conteúdos e progresso em uma jornada de aprendizagem única.'}
          </p>

          <div className="mt-10 grid max-w-xl grid-cols-3 gap-3">
            {[
              [Layers3, 'Tudo conectado', 'Conteúdo e gestão'],
              [CheckCircle2, 'Progresso claro', 'Acompanhamento vivo'],
              [Wifi, 'Local e seguro', 'Na rede da instituição'],
            ].map(([Icon, title, copy]) => (
              <div key={title} className="glass-panel rounded-xl p-4">
                <Icon size={18} className="mb-5 text-primary" />
                <p className="text-sm font-semibold text-text">{title}</p>
                <p className="mt-1 text-xs leading-5 text-subtle">{copy}</p>
              </div>
            ))}
          </div>

          <div className="relative mt-5 max-w-xl overflow-hidden rounded-xl glass-panel p-5">
            <span className="absolute right-5 top-5 rounded-full bg-success-soft px-2.5 py-1 text-2xs font-medium text-success">Em andamento</span>
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary-soft text-primary"><BookOpen size={20} /></span>
              <div><p className="text-xs text-subtle">Sua próxima conquista</p><p className="mt-1 text-sm font-semibold text-text">Fundamentos de Tecnologia</p></div>
            </div>
            <div className="mt-5 flex items-center justify-between text-xs"><span className="text-muted">Progresso da jornada</span><strong className="text-text">72%</strong></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="progress-reveal h-full w-[72%] rounded-full bg-primary" /></div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-[510px] app-enter">
          <div className="mb-7 flex items-center justify-center gap-3 lg:hidden">
            {bLogo ? <img src={bLogo} alt={bName} className="h-10 max-w-[190px] object-contain" /> : <><span className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-fg"><GraduationCap size={21} /></span><span className="text-xl font-semibold tracking-[-0.03em]">{bName}</span></>}
          </div>
          <div className="mb-6">
            <p className="text-2xs font-semibold uppercase tracking-[.18em] text-primary">Bem-vindo de volta</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-[-0.04em] text-text">Acesse sua conta</h1>
            <p className="mt-2 text-sm text-muted">Escolha seu perfil e continue de onde parou.</p>
          </div>

          {(demoEnabled || localQuickToken) && (
            <div className="mb-4">
              <p className="mb-2 text-2xs font-semibold uppercase tracking-[.14em] text-subtle">{localQuickToken ? 'Acesso rápido local' : 'Acesso rápido de demonstração'}</p>
              <div className="grid grid-cols-3 gap-2">
                <Button type="button" variant="secondary" icon={ShieldCheck} loading={quickLoginBusy === 'admin'} disabled={quickLoginBusy !== null || !!adminRefusal} onClick={() => quickLogin('admin')} className="px-2 text-xs">Administrador</Button>
                <Button type="button" variant="secondary" icon={GraduationCap} loading={quickLoginBusy === 'professor'} disabled={quickLoginBusy !== null || !!adminRefusal} onClick={() => quickLogin('professor')} className="px-2 text-xs">Professor</Button>
                <Button type="button" variant="secondary" icon={User} loading={quickLoginBusy === 'student'} disabled={quickLoginBusy !== null} onClick={() => quickLogin('student')} className="px-2 text-xs">Aluno</Button>
              </div>
              {adminRefusal && (
                <p data-testid="quick-admin-refused" className="mt-2 text-xs text-muted">Administrador e Professor não entram neste aparelho: o painel do professor não abre aqui (veja a aba Instrutor).</p>
              )}
            </div>
          )}

          <div className="glass-panel rounded-[24px] p-5 shadow-lg sm:p-7">
            {/* Perfil e, no aluno, o que fazer (fase 4, B8; ACS-14, contrato C-PRIMITIVOS): grupos
                com nome e o botão escolhido com aria-pressed, para o leitor de tela dizer qual
                está ativo (antes eram botões sem estado). */}
            <SegmentedControl label="Perfil" fullWidth value={mode} options={PROFILE_OPTIONS}
              onChange={(next) => {
                setMode(next)
                clearErrors()
                if (next === 'student') setStudentAction('login')
                else refreshConnection()
              }} />
            {mode === 'student' && (
              <SegmentedControl label="Acesso do aluno" size="sm" fullWidth className="mt-3" value={studentAction}
                options={STUDENT_ACTION_OPTIONS} onChange={setStudentAction} />
            )}
            {mode === 'admin' && adminRefusal && (
              <div role="alert" data-testid="admin-access-refused" className="mt-4 flex items-start gap-2.5 rounded-lg border border-danger bg-danger-soft px-4 py-3 text-sm text-text">
                <MonitorX aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-danger" />
                <div className="min-w-0 space-y-2">
                  <p>{adminRefusal}</p>
                  {secureLoginUrl && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <a href={secureLoginUrl} data-testid="open-secure-address" className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-fg hover:opacity-90">
                        <ExternalLink aria-hidden="true" size={15} /> Abrir endereço seguro
                      </a>
                      <a href={CERTIFICATE_GUIDE_PATH} data-testid="certificate-guide-link" className="text-sm font-semibold text-text underline">Como instalar o certificado</a>
                    </div>
                  )}
                  <Button type="button" variant="secondary" size="sm" icon={RefreshCw} loading={checkingConnection} onClick={() => refreshConnection({ force: true })}>Verificar de novo</Button>
                </div>
              </div>
            )}
            {mode === 'admin' && !adminRefusal && <InsecureConnectionNotice connection={connection} className="mt-4" />}
            {mode === 'student' && studentAction === 'recover' && recoverSent ? (
              <div role="status" data-testid="recover-sent" className="mt-5 space-y-4">
                <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-2 px-4 py-3 text-sm text-text">
                  <KeyRound aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-primary" />
                  <p>{RECOVER_SENT_TEXT}</p>
                </div>
                <Button type="button" size="lg" variant="secondary" icon={LogIn} className="w-full" onClick={() => leaveRecoverSent('login')}>Voltar para o login</Button>
                <Button type="button" variant="ghost" icon={KeyRound} className="w-full" onClick={() => leaveRecoverSent('recover')}>Fazer outro pedido</Button>
              </div>
            ) : (
            // Sem altura máxima nem rolagem própria (UXA-13): o cadastro inteiro rola com a
            // página, e o botão Criar conta não fica escondido numa caixa rolável no celular.
            // autocomplete (B9; ACS-13, WCAG 1.3.5): username e current-password no login;
            // name, email, new-password, tel e bday no autocadastro, que são dados do próprio
            // aluno; off no nome social e no responsável (outra pessoa: o navegador preencheria
            // com os dados do aluno).
            <form ref={formRef} onSubmit={submit} className="mt-5 space-y-4">
            {isRegister && (
              <>
                <Input id="ln" label="Nome completo" autoComplete="name" value={name} onChange={edit('ln', setName)} required error={fieldErrors.ln} />
                <Input id="lns" label="Nome social (opcional)" autoComplete="off" value={nomeSocial} onChange={edit('lns', setNomeSocial)} helper="Se preenchido, será exibido no lugar do nome completo." error={fieldErrors.lns} />
              </>
            )}
            {/* Aluno entra pelo e-mail ou pela matrícula (P4-S3): no login e no pedido de senha
                o campo aceita os dois; o cadastro continua pedindo e-mail. */}
            {mode === 'student' && !isRegister ? (
              <Input id="le" label="E-mail ou matrícula" type="text" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
                value={email} onChange={edit('le', setEmail)} placeholder="voce@exemplo.com" required error={fieldErrors.le}
                className="aria-[invalid=true]:border-danger" {...credentialsInvalid} />
            ) : (
              <Input id="le" label="E-mail" type="email" autoComplete={mode === 'admin' ? 'username' : 'email'} value={email} onChange={edit('le', setEmail)} placeholder={mode === 'admin' ? 'admin@exemplo.com' : 'voce@exemplo.com'} required error={fieldErrors.le}
                className="aria-[invalid=true]:border-danger" {...(isRegister ? {} : credentialsInvalid)} />
            )}
            {!(mode === 'student' && studentAction === 'recover') && (
              <Input id="lp" label="Senha" type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} value={password} onChange={edit('lp', setPassword)} required
                helper={isRegister ? passwordHint('student') : undefined} error={fieldErrors.lp}
                className="aria-[invalid=true]:border-danger" {...(isRegister ? {} : credentialsInvalid)} />
            )}
            {isRegister && (
              <Input id="lph" label="Telefone (opcional)" type="tel" autoComplete="tel" value={phone} onChange={edit('lph', setPhone)} placeholder="(11) 90000-0000" error={fieldErrors.lph} />
            )}
            {isRegister && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="lcc" className="text-sm font-medium text-text">Curso</label>
                <select id="lcc" value={courseValue} onChange={(e) => { setCourseValue(e.target.value); setClassValue(''); clearFieldError('lcc'); clearFieldError('lc') }} required {...fieldErrorProps(fieldErrors, 'lcc', { id: 'lcc' })}
                  className={cn('h-11 rounded-lg border bg-surface-2 px-3.5 text-sm text-text', fieldErrors.lcc ? 'border-danger' : 'border-border')}>
                  <option value="">Selecione o curso...</option>
                  {activeCourses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <FieldError id="lcc" errors={fieldErrors} />
              </div>
            )}
            {isRegister && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="lc" className="text-sm font-medium text-text">Turma</label>
                <select id="lc" value={classValue} onChange={edit('lc', setClassValue)} required disabled={!courseValue} {...fieldErrorProps(fieldErrors, 'lc', { id: 'lc' })}
                  className={cn('h-11 rounded-lg border bg-surface-2 px-3.5 text-sm text-text disabled:opacity-50', fieldErrors.lc ? 'border-danger' : 'border-border')}>
                  <option value="">{courseValue ? 'Selecione a turma...' : 'Escolha um curso primeiro'}</option>
                  {courseClasses.map((c, i) => <option key={`${c.name}-${i}`} value={c.name}>{c.name}{c.period ? ` - ${c.period}` : ''}</option>)}
                </select>
                <FieldError id="lc" errors={fieldErrors} />
              </div>
            )}
            {isRegister && (
              <Input id="lbd" label="Data de nascimento" type="date" autoComplete="bday" min="1900-01-01" max={todayIso()} value={birthDate} onChange={edit('lbd', setBirthDate)} required
                helper={minorRegistration ? 'Menor de 18 anos: informe também o responsável, logo abaixo.' : undefined} error={fieldErrors.lbd} />
            )}
            {isRegister && (
              <div className="rounded-xl border border-border bg-surface-2/30">
                <button type="button" onClick={() => setShowGuardian((v) => !v)} className="w-full flex items-center justify-between px-3 py-2 text-sm font-medium text-text">
                  <span>{minorRegistration ? 'Responsável (obrigatório para menores de 18 anos)' : 'Responsável (opcional)'}</span>
                  <ChevronDown size={16} className={`transition-transform ${showGuardian ? 'rotate-180' : ''}`} />
                </button>
                {showGuardian && (
                  <div className="p-3 pt-0 space-y-3">
                    <p className="text-xs text-subtle">{minorRegistration ? MINOR_GUARDIAN_MESSAGE : 'Preencha se você for menor de idade ou a instituição exigir.'}</p>
                    <Input id="lgn" label="Nome do responsável" autoComplete="off" value={guardian.name} onChange={editGuardian('lgn', 'name')} error={fieldErrors.lgn} />
                    <Input id="lgp" label="Telefone do responsável" type="tel" autoComplete="off" value={guardian.phone} onChange={editGuardian('lgp', 'phone')} placeholder="(11) 90000-0000" error={fieldErrors.lgp} />
                    <Input id="lge" label="E-mail do responsável" type="email" autoComplete="off" value={guardian.email} onChange={editGuardian('lge', 'email')} error={fieldErrors.lge} />
                    <Input id="lgr" label="Parentesco" autoComplete="off" value={guardian.parentesco} onChange={editGuardian('lgr', 'parentesco')} placeholder="Mãe, pai, tutor..." error={fieldErrors.lgr} />
                  </div>
                )}
              </div>
            )}
            {isRegister && (
              <div className="flex flex-col gap-1.5">
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input id="laceite" type="checkbox" checked={acceptedTerms} onChange={(e) => { setAcceptedTerms(e.target.checked); clearFieldError('laceite') }} required className="mt-0.5"
                    {...fieldErrorProps(fieldErrors, 'laceite', { id: 'laceite' })} />
                  <span>Li e aceito os <LegalLink path="/termos" courseId={courseValue}>Termos de Uso</LegalLink> e li a <LegalLink path="/privacidade" courseId={courseValue}>Política de Privacidade</LegalLink>.</span>
                </label>
                <FieldError id="laceite" errors={fieldErrors} />
              </div>
            )}
            {formError && (
              <p key={formError.key} id={LOGIN_ERROR_ID} role="alert" data-testid="login-error" className="flex items-start gap-2.5 rounded-lg border border-danger bg-danger-soft px-4 py-3 text-sm text-text">
                <AlertCircle aria-hidden="true" size={18} className="mt-0.5 shrink-0 text-danger" />
                <span>{formError.text}</span>
              </p>
            )}
            {delayNotice && delayNotice.mode === mode && (mode === 'admin' || studentAction === 'login') && (
              <p role="status" data-testid="login-delayed" className="rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm text-text">{delayNotice.text}</p>
            )}
            <Button type="submit" size="lg" icon={mode === 'admin' || studentAction === 'login' ? LogIn : studentAction === 'register' ? UserPlus : KeyRound} loading={loading} disabled={mode === 'admin' && !!adminRefusal} className="w-full">
              {mode === 'admin' ? 'Entrar como instrutor' : studentAction === 'register' ? 'Criar conta' : studentAction === 'recover' ? 'Solicitar nova senha' : 'Entrar como aluno'}
              {!loading && <ArrowRight size={16} className="ml-auto" />}
            </Button>
          </form>
            )}
        </div>
          <p className="mt-5 flex items-center justify-center gap-2 text-center text-xs text-subtle"><ShieldCheck size={13} /> Ambiente protegido · acesso pela rede da instituição</p>
          {/* Ajuda do aluno (fase 3, A1, OPS-13): abre sem login. */}
          <p className="mt-3 text-center text-sm">
            <Link to="/ajuda/aluno" className="font-medium text-text underline" data-testid="login-help-link">Problemas para entrar?</Link>
          </p>
          <p className="mt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-muted" data-testid="login-legal-links">
            <LegalLink path="/termos" courseId={isRegister ? courseValue : ''}>Termos de Uso</LegalLink>
            <span aria-hidden="true">·</span>
            <LegalLink path="/privacidade" courseId={isRegister ? courseValue : ''}>Política de Privacidade</LegalLink>
          </p>
        </section>
      </main>
    </div>
  )
}
