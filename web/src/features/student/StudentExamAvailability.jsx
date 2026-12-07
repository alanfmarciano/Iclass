import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BellRing, ClipboardList, Clock3, PauseCircle } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthProvider'
import { useApi } from '../../hooks/useApi'
import { useBottomBarsSpace } from '../../hooks/useBottomBars'
import { announce } from '../../lib/announce'
import { plural } from '../../lib/plural'
import { waitingMinutesText } from './exam/examWaitingRoom'

const ACTIVE_STATUSES = new Set(['waiting', 'running', 'paused'])
const STATUS_PRIORITY = { running: 0, waiting: 1, paused: 2 }
// Espaço que a faixa reserva no fim do conteúdo e na rolagem até o foco; e quanto ela sobe
// para ficar acima da barra de baixo do visual Lumen no celular (fase 4, C1, rodada 2: antes a
// faixa, fixa no fim da tela, cobria os cinco atalhos da barra enquanto havia prova aberta).
export const EXAM_BANNER_SPACE_VAR = '--exam-banner-space'
export const EXAM_BANNER_LIFT_VAR = '--exam-banner-lift'

function formatCountdown(seconds) {
  const safe = Math.max(0, Number(seconds) || 0)
  const minutes = Math.floor(safe / 60)
  const rest = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function applicationTitle(application) {
  return application.examTitle || String(application.examKey || 'Prova').replace(/_/g, ' ')
}

// Estado mostrado na faixa: pausada, sala de espera (com os segundos que faltam) ou disponível.
function availabilityState(application, now) {
  const startsAt = Number(application.startsAt || application.config?.startTime || 0)
  const waitingSeconds = application.status === 'waiting' && startsAt > now
    ? Math.ceil((startsAt - now) / 1000)
    : 0
  if (application.status === 'paused') return { phase: 'paused', waitingSeconds: 0 }
  return waitingSeconds > 0 ? { phase: 'waiting', waitingSeconds } : { phase: 'available', waitingSeconds: 0 }
}

// Contagem da sala de espera para o leitor de tela, por minuto (fase 4, C1; ACS-12, D6 do
// G1): '3 minutos' de 2:01 a 3:00 e 'menos de 1 minuto' no último minuto, o mesmo texto da
// sala de espera dentro da prova (exam/examWaitingRoom.js). A contagem por segundo continua
// na tela, mas fora de região viva: antes a faixa inteira era role="status" e o leitor de
// tela lia "A prova começa em 02:59", "02:58"... sem parar.
export { waitingMinutesText }

// O que o leitor de tela ouve da faixa (pelo anunciador único, lib/announce.js): uma frase
// quando a faixa aparece, quando o estado muda (sala de espera, disponível, pausada) e, na
// sala de espera, quando o minuto muda. key muda só nesses casos; null sem aplicação.
export function availabilityAnnouncement(application, { now = Date.now(), count = 1 } = {}) {
  if (!application) return null
  const { phase, waitingSeconds } = availabilityState(application, now)
  const title = applicationTitle(application)
  const minutes = phase === 'waiting' ? waitingMinutesText(waitingSeconds) : ''
  const text = phase === 'paused'
    ? `Prova pausada: ${title}. O professor pausou a aplicação. Você pode abrir a tela e aguardar a retomada.`
    : phase === 'waiting'
      ? `Sala de espera aberta: ${title}. A prova começa em ${minutes}. Entre agora na sala de espera.`
      : `Prova disponível: ${title}. A aplicação já foi iniciada e está disponível para você.`
  const others = Math.max(0, (Number(count) || 1) - 1)
  return {
    key: `${application.id || title}|${phase}|${minutes}`,
    text: others > 0 ? `${text} Há mais ${plural(others, 'prova aberta', 'provas abertas')} para você.` : text,
  }
}

export function ExamAvailabilityPopup({ application, count = 1, now = Date.now(), onOpen, lift = 0 }) {
  // Anuncia só quando a frase muda de sentido (key), nunca a cada segundo.
  const announcement = availabilityAnnouncement(application, { now, count })
  const announcementRef = useRef(announcement)
  announcementRef.current = announcement
  const announcementKey = announcement?.key || ''
  const announcedKeyRef = useRef('')
  useEffect(() => {
    if (!announcementKey || announcementKey === announcedKeyRef.current) return
    announcedKeyRef.current = announcementKey
    announce(announcementRef.current.text)
  }, [announcementKey])

  if (!application) return null
  const { phase, waitingSeconds } = availabilityState(application, now)
  const paused = phase === 'paused'
  const waiting = phase === 'waiting'
  const Icon = paused ? PauseCircle : waiting ? Clock3 : BellRing
  const eyebrow = paused ? 'PROVA PAUSADA' : waiting ? 'SALA DE ESPERA ABERTA' : 'PROVA DISPONÍVEL'
  const statusText = paused
    ? 'O professor pausou a aplicação. Você pode abrir a tela e aguardar a retomada.'
    : waiting
      ? `A prova começa em ${formatCountdown(waitingSeconds)}. Entre agora na sala de espera.`
      : 'A aplicação já foi iniciada e está disponível para você.'
  const actionLabel = paused ? 'Ver status' : waiting ? 'Entrar na sala' : 'Abrir prova'

  // Faixa compacta (uma linha) em vez de cartão flutuante: continua sempre visível,
  // mas não cobre o conteúdo — o portal reserva o espaço via --exam-banner-space.
  // É um marco (aside com nome), não uma região viva: o texto por segundo da sala de espera
  // fica na tela e o leitor de tela ouve o anúncio por minuto acima (C1, ACS-12).
  return (
    <aside
      style={lift > 0 ? { bottom: `${lift}px` } : undefined}
      className={`fixed inset-x-0 bottom-0 z-[70] border-t bg-surface-raised/95 shadow-[0_-12px_40px_rgba(0,0,0,.28)] backdrop-blur-xl md:inset-x-auto md:bottom-5 md:right-6 md:w-[min(560px,calc(100vw-320px))] md:rounded-xl md:border ${paused ? 'border-warning/55' : 'border-primary/55'}`}
      aria-label="Aviso de prova disponível"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-lg ${paused ? 'bg-warning-soft text-warning' : 'bg-primary-soft text-primary'}`}>
          <Icon size={18} aria-hidden="true" />
          {!paused && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-pulse rounded-full border-2 border-surface-raised bg-primary" aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`text-xs font-bold uppercase tracking-[.16em] ${paused ? 'text-warning' : 'text-primary'}`}>
            {eyebrow}{count > 1 && <span className="ml-2 normal-case tracking-normal text-subtle">+{plural(count - 1, 'prova', 'provas')}</span>}
          </p>
          <h2 className="truncate text-sm font-bold text-text" title={statusText}>{applicationTitle(application)}</h2>
          <p className="truncate text-xs text-muted">{statusText}</p>
        </div>
        <button
          type="button"
          onClick={() => onOpen?.(application)}
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-bold transition active:translate-y-px ${paused ? 'bg-warning text-warning-fg hover:brightness-105' : 'bg-primary text-primary-fg hover:bg-primary-hover'}`}
        >
          <ClipboardList size={16} aria-hidden="true" className="hidden sm:block" />
          {actionLabel}
          <ArrowRight size={15} aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}

export function StudentExamAvailability() {
  const { auth, setActiveClass } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const activeCourseId = auth.activeClass?.courseId || ''
  const activeClassName = auth.activeClass?.name || ''
  // Aluno em duas turmas ou mais e ainda sem turma escolhida (o login deixa activeClass
  // null, e a escolha mora no StudentCourseGate, por dentro do StudentPrivacyGate): a
  // faixa procura a prova em todas as turmas dele (o servidor filtra pelas matrículas).
  // Sem isso, quem tinha o primeiro acesso pendente não chegava à prova, nem para voltar
  // a uma em andamento depois de entrar de novo (decisão P4: a prova nunca passa pelo
  // portão). "Abrir prova" já escolhe a turma da aplicação.
  const hasMemberships = (auth.student?.classes || []).length > 0
  const endpoint = !auth.email
    ? null
    : activeCourseId && activeClassName
      ? `/api/student/exam-applications?courseId=${encodeURIComponent(activeCourseId)}&studentClass=${encodeURIComponent(activeClassName)}`
      : !auth.activeClass && hasMemberships ? '/api/student/exam-applications' : null
  const applications = useApi(endpoint, [endpoint], { pollMs: 3000 })
  const [now, setNow] = useState(Date.now())

  const available = useMemo(() => (applications.data?.applications || [])
    .filter(application => ACTIVE_STATUSES.has(application.status) && application.attemptsExhausted !== true)
    .sort((a, b) => (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9)), [applications.data])
  const application = available[0] || null
  const currentApplicationId = new URLSearchParams(location.search).get('applicationId') || ''
  const insideCurrentExam = location.pathname.startsWith('/aluno/prova/') && currentApplicationId === application?.id

  useEffect(() => {
    if (!application || application.status !== 'waiting') return undefined
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [application?.id, application?.status, application?.startsAt])

  // A janela voltou a ter o foco: confere já. A volta da aba oculta o usePolling do
  // useApi já confere, e pollNow não dispara uma segunda consulta junto com uma em voo.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') applications.pollNow()
    }
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
    }
  }, [applications.pollNow])

  const showBanner = !!application && !insideCurrentExam
  // Barra de baixo do Lumen na tela (celular): a faixa fica acima dela, não por cima.
  const lift = useBottomBarsSpace(showBanner)
  useEffect(() => {
    // Reserva espaço no fim do conteúdo para a faixa não cobrir a última linha; com a faixa
    // erguida acima da barra de baixo, a rolagem até o foco e a pilha de avisos (toasts.css,
    // ToastProvider) somam a altura da barra (--exam-banner-lift).
    const root = document.documentElement
    if (showBanner) root.style.setProperty(EXAM_BANNER_SPACE_VAR, '88px')
    else root.style.removeProperty(EXAM_BANNER_SPACE_VAR)
    if (showBanner && lift > 0) root.style.setProperty(EXAM_BANNER_LIFT_VAR, `${lift}px`)
    else root.style.removeProperty(EXAM_BANNER_LIFT_VAR)
    return () => {
      root.style.removeProperty(EXAM_BANNER_SPACE_VAR)
      root.style.removeProperty(EXAM_BANNER_LIFT_VAR)
    }
  }, [showBanner, lift])

  if (!showBanner) return null

  const openApplication = (target) => {
    const memberships = auth.student?.classes || []
    const matchingClass = memberships.find(item => typeof item === 'object'
      && item?.name === target.studentClass
      && (!target.courseId || !item.courseId || item.courseId === target.courseId))
    if (matchingClass) setActiveClass(matchingClass)
    else if (target.studentClass) setActiveClass({ name: target.studentClass, courseId: target.courseId || '' })
    navigate(`/aluno/prova/${encodeURIComponent(target.examKey)}?applicationId=${encodeURIComponent(target.id)}`)
  }

  return <ExamAvailabilityPopup application={application} count={available.length} now={now} onOpen={openApplication} lift={lift} />
}
