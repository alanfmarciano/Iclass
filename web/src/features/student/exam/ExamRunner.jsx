import { useState, useEffect, useRef, useCallback } from 'react'
import { useParams, useNavigate, useSearchParams, useBlocker } from 'react-router-dom'
import { ShieldAlert, Clock, LockKeyhole, CheckCircle2, ArrowLeft, Send, AlertTriangle, Loader2, History, Trash2, Play, Info } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Input } from '../../../components/ui/Input'
import { Select } from '../../../components/ui/Select'
import { Textarea } from '../../../components/ui/Textarea'
import { Badge } from '../../../components/ui/Badge'
import { ConfirmDialog, Modal } from '../../../components/ui/Modal'
import { api, hasActiveSession } from '../../../lib/api'
import { AUTOSAVE_TIMEOUT_MS, KEYSTROKE_TIMEOUT_MS, POLL_TIMEOUT_MS } from '../../../lib/requestTimeouts'
import { onBeforeUpdateReload, updateReloadPending, UPDATE_RELOAD_EVENT } from '../../../lib/buildVersion'
import { clearInterruptedExam, markInterruptedExam, recentRenderError } from '../../../lib/renderErrors'
import { useStudent } from '../useStudent'
import { useToast } from '../../../context/ToastProvider'
import { usePreview } from '../../../hooks/usePreview'
import { PreviewExamNotice } from './PreviewExamNotice'
import { ExamMessagesButton } from './ExamMessagesButton'
import { useWaitingRoomCountdown } from './examWaitingRoom'
import { useExamErrorToasts } from './useExamErrorToasts'
import { TOAST_STACK_VAR } from '../../../hooks/useToastBottomSpace'
import { normQuestion, fmtTime, fullscreenElement, fullscreenSupported, blankQuestionPositions, formatQuestionPoints, joinPositions } from './examUtils'
import QuestionMarkdown from '../../exam/QuestionMarkdown'
import QuestionAnswer from './QuestionAnswer'
import { autoSubmitExtendedMessage, autoSubmitRetryDelay, classifyAutoSubmitError, countAnswered, optionalNumber, remainingSeconds, wait } from './examAutoSubmit'
import {
  clearExamDraft,
  clearExamDraftsForApplication,
  clearOtherExamDrafts,
  findExamDraftAttempt,
  hasExamAnswer,
  importExamDraftKey,
  readExamDraft,
  sameExamAnswers,
  writeExamDraft,
} from '../../../lib/examDrafts'
import { fmtGrade } from '../../../lib/grades'
import { useOnReconnect } from '../../../hooks/useServerConnection'
import { isAltGrTyping, isAnswerEditingShortcut, isAnswerFieldContextMenu, isAnswerTextField, keystrokeNotice, normalizeKeystrokeMode, shouldRecordKeystroke } from './keystrokePolicy'

// A cada sincronização (4 s) as respostas que mudaram desde o último salvamento vão
// junto para o servidor: encerrar a aplicação ou perder a rede custa poucos segundos.
// A sincronização é o relógio da prova: não pausa com a aba oculta e uma só fica em voo
// por vez (fase 2, H2-C: DES-09). O tique que encontra uma em andamento é pulado; um
// pedido explícito (token aceito, volta da tela cheia, fim da espera) fica na fila e
// roda logo depois dela.
const SYNC_MS = 4000
// Salvamento logo depois de cada resposta (frente do H3, CONF-03): 1,5 s depois da última
// mudança, as respostas vão ao servidor sem esperar a sincronização de 4 s, que continua.
// Antes, até 4 s de respostas ficavam só na tela e se perdiam numa queda do servidor.
export const ANSWER_SAVE_DEBOUNCE_MS = 1500
// Estado do salvamento que cada falha mostra no cabeçalho da prova (frente do H3):
// - sem rede, tempo-limite ou servidor iniciando (503 starting): 'offline', sem culpar o
//   aluno. As respostas ficam na tela e vão quando a conexão voltar (na hora da volta e
//   em cada sincronização);
// - gravação que falhou no servidor (503 retryable, decisões §3): 'retrying', com o erro,
//   as respostas na tela e nova tentativa na sincronização seguinte;
// - o resto (4xx/5xx de verdade): 'error', "Falha no último salvamento".
export const SAVE_OFFLINE_TEXT = 'Sem conexão: as respostas serão enviadas quando a conexão voltar.'
export const SAVE_RETRYING_TEXT = 'O servidor não conseguiu gravar agora: as respostas continuam na tela e serão enviadas de novo em instantes.'
export const SUBMIT_RETRY_TEXT = 'Não foi possível enviar a prova agora. Suas respostas continuam na tela: tente enviar de novo em instantes.'
export function saveFailureStatus(error) {
  if (!error) return 'error'
  if (error.network || error.timeout || error.status === 0 || error.starting || (error.status === 503 && error.data?.starting === true)) return 'offline'
  if (error.retryable || (error.status === 503 && error.data?.retryable === true)) return 'retrying'
  return 'error'
}
const KEYSTROKE_FLUSH_MS = 2000
const KEYSTROKE_FLUSH_SIZE = 20
// Envio da digitação (fase 2, H2-C e H9c): um envio por vez, com no máximo 500 eventos
// (o servidor guarda no máximo 500 por envio e o corpo do aluno tem teto de 512 KB); o
// que sobra fica no buffer para o envio seguinte. Depois de uma queda da rede, o buffer
// acumulado sai em lotes, um logo depois do outro, sem perder eventos.
// - Pedido de envio com outro em andamento fica marcado e sai assim que ele volta, mesmo
//   que a prova já tenha saído da tela (Sair, link do portal): nada fica no buffer.
// - Falha de rede, prazo ou servidor fora: os eventos voltam para a frente do buffer e o
//   envio seguinte espera o recuo (2 s, 4 s, 8 s... até 30 s, com variação de 0,8 a
//   1,2), em vez de sair a cada tecla. Uma nova tentativa fica agendada no fim do recuo.
// - Lote recusado pelo conteúdo (400, 413) ou de aplicação que não existe mais (404):
//   descartado, porque reenviar daria o mesmo erro para sempre.
// - Sessão recusada (401) ou turma e identidade recusadas (403): os eventos ficam no
//   buffer, mas nada é reenviado sozinho (antes tentava de novo a cada recuo enquanto a
//   tela estivesse aberta, sem chance de dar certo). O envio volta quando uma
//   sincronização for aceita, no fim do recuo; se a prova sair da tela antes, descarta.
// - Saída da prova (Sair e desmontagem): o que sobrou sai na hora, sem esperar o envio em
//   andamento; depois que a tela saiu, o recuo vale por no máximo 5 tentativas e só com a
//   sessão aberta.
export const KEYSTROKE_BATCH_MAX = 500
// Espera máxima do último envio da digitação antes de "Enviar prova" (rede lenta não
// segura a entrega).
export const KEYSTROKE_SUBMIT_WAIT_MS = 3000

export function waitForKeystrokeFlush(pending, waitMs = KEYSTROKE_SUBMIT_WAIT_MS) {
  if (!pending || typeof pending.then !== 'function') return Promise.resolve()
  let timer = null
  return Promise.race([
    Promise.resolve(pending).catch(() => {}),
    new Promise((resolve) => { timer = setTimeout(resolve, waitMs) }),
  ]).finally(() => clearTimeout(timer))
}

// Antes de "Enviar prova" (sobra do H5b, J2): espera o envio em andamento e manda todos os
// lotes que sobraram no buffer, em lotes de até 500, um por vez, dentro da mesma espera
// máxima (waitMs, a rede lenta não segura a entrega). Antes só o primeiro lote saía: com a
// rede de volta depois de uma queda (fila de mais de 500 teclas), o resto ficava para
// depois da entrega, quando o servidor já pode recusar a sessão (senha redefinida).
// - pendingSend(): a promessa do envio em andamento, ou null;
// - sendNext(): manda o próximo lote e devolve a promessa (undefined: nada saiu);
// - remaining(): quantos eventos ainda estão no buffer.
// Para quando o buffer esvazia, o prazo acaba ou um lote volta para o buffer (recusado:
// tentar de novo daria o mesmo).
export async function drainKeystrokesBeforeSubmit({ pendingSend, sendNext, remaining, waitMs = KEYSTROKE_SUBMIT_WAIT_MS, now = () => Date.now() }) {
  const deadline = now() + waitMs
  const left = () => Math.max(0, deadline - now())
  for (;;) {
    if (left() <= 0) return
    const inFlight = pendingSend()
    if (inFlight) {
      await waitForKeystrokeFlush(inFlight, left())
      if (pendingSend() === inFlight) return // ainda não voltou: o prazo acabou
      continue
    }
    const before = remaining()
    if (!before) return
    const sent = sendNext()
    if (!sent) return
    await waitForKeystrokeFlush(sent, left())
    if (remaining() >= before) return
  }
}
export const KEYSTROKE_RETRY_BASE_MS = 2000
export const KEYSTROKE_RETRY_MAX_MS = 30000
const KEYSTROKE_RETRIES_AFTER_LEAVE = 5

// Recuo depois de `failures` falhas seguidas (1, 2, 3...), com variação de 0,8 a 1,2.
export function keystrokeRetryDelay(failures, random = Math.random) {
  const step = Math.max(0, Math.min(30, Number(failures) - 1 || 0))
  const delay = Math.min(KEYSTROKE_RETRY_MAX_MS, KEYSTROKE_RETRY_BASE_MS * 2 ** step)
  return Math.round(delay * (0.8 + random() * 0.4))
}
// O envio da saída da página (keepalive) também leva no máximo 500, e cabe no limite do
// navegador para pedidos keepalive (64 KB somando todos os pendentes, inclusive o
// salvamento das respostas que sai junto).
export const KEYSTROKE_KEEPALIVE_MAX_BYTES = 48 * 1024

function jsonBytes(value) {
  const text = JSON.stringify(value)
  try { return new TextEncoder().encode(text).length } catch { return text.length * 3 }
}

// Lote do keepalive: até 500 eventos, cortado até o corpo caber no limite.
export function keepaliveKeystrokeBatch(base, events, maxBytes = KEYSTROKE_KEEPALIVE_MAX_BYTES) {
  let batch = events.slice(0, KEYSTROKE_BATCH_MAX)
  for (let guard = 0; batch.length > 1 && guard < 20; guard += 1) {
    const size = jsonBytes({ ...base, events: batch })
    if (size <= maxBytes) break
    batch = batch.slice(0, Math.max(1, Math.floor(batch.length * (maxBytes / size) * 0.9)))
  }
  return batch
}
// Identificador opaco da alternativa (AVA-05); uma letra avulsa vem de páginas antigas.
const ANSWER_ID_PATTERN = /^[0-9A-Z]{13}$/
// Salvamento das respostas na saída da página (keepalive): o navegador recusa na hora o
// pedido keepalive que passa de 64 KB somando os pendentes, e a digitação leva até 48 KB.
// Com respostas escritas maiores que isto (dissertativas longas, P3-S2), o salvamento da
// saída vai como pedido comum (a aba oculta continua aberta e ele chega; ao fechar a
// página, vale a cópia local cifrada) em vez de não sair.
export const ANSWER_KEEPALIVE_MAX_BYTES = 12 * 1024

// Combinações bloqueadas dentro da prova (fluxos de cópia/busca/impressão/devtools/Lens).
// Retorna a razão se a combinação for suspeita/bloqueável, senão null.
function classifyCombo(e) {
  // Caractere digitado com AltGr (chega com Ctrl e Alt juntos): digitação, não atalho (H8b).
  if (isAltGrTyping(e)) return null
  // Desfazer, selecionar tudo, apagar palavra... no campo da resposta escrita: é escrita.
  if (isAnswerEditingShortcut(e)) return null
  const k = (e.key || '').toLowerCase()
  const ctrl = e.ctrlKey, alt = e.altKey, meta = e.metaKey, shift = e.shiftKey
  if ((ctrl || meta) && ['c', 'x'].includes(k)) return { block: true, reason: 'copiar_recortar' }
  if ((ctrl || meta) && k === 'v') return { block: false, reason: 'colar' }
  if ((ctrl || meta) && ['f', 'p', 's'].includes(k)) return { block: true, reason: 'buscar_imprimir_salvar' }
  if ((ctrl || meta) && shift && ['i', 'j', 'c'].includes(k)) return { block: true, reason: 'devtools' }
  if (k === 'f12') return { block: true, reason: 'devtools' }
  if (alt && k === 'g') return { block: true, reason: 'assistente_ia' } // atalho candidato do Gemini (validar)
  if (meta) return { block: false, reason: 'tecla_sistema' } // Win/Meta: registrar (não bloqueável)
  if (ctrl || alt) return { block: false, reason: 'atalho' } // qualquer outro atalho com modificador
  return null
}

function modsOf(e) {
  if (isAltGrTyping(e)) return ['AltGr', e.shiftKey && 'Shift'].filter(Boolean).join('+')
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean).join('+')
}

// O que as instruções dizem do aparelho e da rede (P3-S13, D28): o IP e o aparelho de cada
// entrada na conta ficam registrados; entrar em outro aparelho trava a prova ('travar', o
// padrão) ou só avisa o professor ('avisar'); trocar de rede nunca trava.
export function sessionPolicyNotice(policy) {
  const base = 'O endereço de rede (IP) e o aparelho de cada entrada na sua conta durante a prova ficam registrados para o professor.'
  const other = policy === 'avisar'
    ? 'Se a sua conta entrar em outro aparelho, o professor é avisado.'
    : 'Se a sua conta entrar em outro aparelho (ou se você sair da conta e entrar de novo), a prova é pausada até a liberação do professor.'
  return `${base} ${other} Trocar de rede (do Wi-Fi para os dados do celular, por exemplo) só fica registrado e não pausa a prova.`
}

// Na pré-visualização como aluno (C15 / P5-S6b) a prova não começa: nem o estado da
// prova é pedido (o StudentExamShell já mostra o aviso; aqui é a segunda trava, para a
// tela montada em outro lugar).
export default function ExamRunner() {
  const preview = usePreview()
  if (preview) return <PreviewExamNotice />
  return <ExamRunnerScreen />
}

function ExamRunnerScreen() {
  const { examKey } = useParams()
  const [searchParams] = useSearchParams()
  const applicationId = searchParams.get('applicationId') || ''
  const nav = useNavigate()
  const { email, studentClass, courseId } = useStudent()
  const toast = useToast()
  const actionErrors = useExamErrorToasts(toast) // erro de envio, token e início sai quando a ação dá certo (C1)

  const [phase, setPhase] = useState('loading')
  const [cfg, setCfg] = useState(null)
  // Registro do teclado desta aplicação (H8b) e o prazo de guarda do monitoramento, para
  // as instruções. O ref é o que o keydown lê (sem refazer os ouvintes a cada sync).
  const keystrokeModeRef = useRef('eventos')
  const [proctoringRetentionDays, setProctoringRetentionDays] = useState(0)
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState({})
  const [assignedVersion, setAssignedVersion] = useState('A')
  const [examConfigVersion, setExamConfigVersion] = useState(null)
  const [examTitle, setExamTitle] = useState('')
  const [remaining, setRemaining] = useState(null)
  const [waitingRemaining, setWaitingRemaining] = useState(null)
  const [tokenInput, setTokenInput] = useState('')
  const [tokenOk, setTokenOk] = useState(false)
  const [result, setResult] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [fatal, setFatal] = useState(null)
  const [instructorMessage, setInstructorMessage] = useState(null)
  const [messageHistory, setMessageHistory] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saveState, setSaveState] = useState({ status: 'idle', at: null })
  const [attemptLimit, setAttemptLimit] = useState(null)
  // Limite de tentativas do próprio aluno (o sync já soma as tentativas extras da exceção
  // dele) e quantas ele já usou, para as instruções; o prazo dele para começar (exceção com
  // prazo), já formatado no relógio da escola.
  const [studentAttempts, setStudentAttempts] = useState({ limit: null, used: 0 })
  const [startDeadlineLabel, setStartDeadlineLabel] = useState(null)
  // Aplicação agendada que fecha sozinha (P3-S12): "Fecha em 20/11 às 09:30". O cronômetro
  // conta a duração do aluno; no horário de fechar, o que estiver salvo é entregue.
  const [scheduleCloseLabel, setScheduleCloseLabel] = useState(null)
  const [attemptId, setAttemptId] = useState(null)
  const [extraMinutes, setExtraMinutes] = useState(0) // tempo adicional de acessibilidade
  const [instructionsAccepted, setInstructionsAccepted] = useState(false)
  const [submitConfirm, setSubmitConfirm] = useState(false)
  const [exitConfirm, setExitConfirm] = useState(false)
  const [leavingBusy, setLeavingBusy] = useState(false)
  const [reportedQuestions, setReportedQuestions] = useState(() => new Set())
  const [reportQuestion, setReportQuestion] = useState(null)
  const [reportForm, setReportForm] = useState({ reason: 'sem_resposta_correta', text: '' })
  const [reportBusy, setReportBusy] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(() => !!fullscreenElement())
  // Aparelho sem tela cheia para a página (iPhone): a prova abre sem exigir tela cheia,
  // com aviso ao aluno e registro no Monitor (UXA-02). Foco e aba seguem monitorados.
  const [noFullscreen] = useState(() => !fullscreenSupported())
  const [timeupInfo, setTimeupInfo] = useState(null)
  // Motivo da trava que o servidor mandou: 'session_replaced' quando a conta entrou em
  // outro aparelho no meio da prova (P3-S13); os outros textos são de saída da prova.
  const [lockReason, setLockReason] = useState('')
  const answersRef = useRef(answers)
  const submittedRef = useRef(false)
  const keyBufferRef = useRef([])
  const keySeqRef = useRef(0)
  // Hora do último Ctrl+V registrado (o evento paste que vem logo depois não conta de novo).
  const lastPasteShortcutAtRef = useRef(0)
  const flushInFlightRef = useRef(0) // envios da digitação em andamento
  const flushPromiseRef = useRef(null) // promessa do envio da digitação em andamento
  const flushQueuedRef = useRef(false) // pedido de envio durante um em andamento ou no recuo
  const flushFailuresRef = useRef(0) // falhas seguidas do envio da digitação
  const flushRetryAtRef = useRef(0) // até quando o envio espera o recuo
  const flushRetryTimerRef = useRef(null)
  const flushLeaveFailuresRef = useRef(0) // falhas depois que a prova saiu da tela
  const flushRefusedRef = useRef(false) // sessão ou turma recusada: espera uma sincronização aceita
  const flushRef = useRef(null)
  const syncInFlightRef = useRef(false) // sincronização em andamento
  const syncQueuedRef = useRef(false) // pedido explícito de sincronização durante uma
  const phaseRef = useRef(phase)
  const attemptIdRef = useRef(attemptId)
  const examConfigVersionRef = useRef(examConfigVersion)
  const lastSavedRef = useRef(null) // respostas que o servidor já confirmou
  const savingRef = useRef(false)
  const saveQueuedRef = useRef(false) // resposta mudou enquanto um salvamento estava em andamento
  const loadedAttemptRef = useRef(null)
  const timeupRef = useRef(null) // respostas congeladas no fim do tempo, até a entrega
  const deliveredAttemptRef = useRef(null) // tentativa que esta tela mostrou como entregue
  const mountedRef = useRef(true)
  const saveRef = useRef(null)
  const syncRef = useRef(null)
  const startTimeUpRef = useRef(null)
  // Cópia local cifrada (AVA-11): a chave da tentativa fica só em memória.
  const draftCryptoRef = useRef(null) // { attemptId, rawKey, cryptoKey }
  const draftReadyRef = useRef(null) // tentativa cuja cópia anterior já foi lida
  const leavingRef = useRef(false) // saída confirmada pelo aluno: a navegação segue
  const blockedActionRef = useRef(null) // POP (voltar do navegador) ou PUSH/REPLACE (link)
  const unsupportedLoggedRef = useRef(null) // tentativa já registrada como sem tela cheia
  const pageHiddenRef = useRef(false) // a página está sendo recarregada ou fechada
  const timeOverScreenRef = useRef(false) // a tela de erro é a de "tempo terminou" (pode voltar)
  const noDeadlineAttemptRef = useRef(null) // tentativa que o servidor confirmou ser sem prazo
  // Impressão digital das questões já recebidas: o servidor só reenvia quando mudam.
  const questionsVersionRef = useRef('')
  answersRef.current = answers
  phaseRef.current = phase
  attemptIdRef.current = attemptId
  examConfigVersionRef.current = examConfigVersion
  // Dados do registro de saída feito na desmontagem (sem acesso ao render seguinte).
  const exitContextRef = useRef(null)
  exitContextRef.current = { email, studentClass, courseId, examKey, applicationId }

  useEffect(() => {
    mountedRef.current = true
    // A prova voltou à tela: não há mais tela de erro no lugar dela.
    clearInterruptedExam()
    return () => {
      mountedRef.current = false
      // Saiu da tela por qualquer caminho (Sair, telas de pausa, link, fim da sessão): a
      // digitação que ainda está no buffer sai agora, e o que falhar segue no recuo.
      flushRef.current?.({ final: true })
    }
  }, [])

  // Chave da cópia local da tentativa: importada uma vez e mantida só em memória.
  const ensureDraftKey = useCallback(async (forAttemptId, rawKey) => {
    const current = draftCryptoRef.current
    if (current && current.attemptId === forAttemptId && (!rawKey || current.rawKey === rawKey)) return current.cryptoKey
    if (!forAttemptId || !rawKey) return null
    const cryptoKey = await importExamDraftKey(rawKey)
    draftCryptoRef.current = cryptoKey ? { attemptId: forAttemptId, rawKey, cryptoKey } : null
    return cryptoKey
  }, [])

  // Grava a cópia cifrada da tentativa (sem chave ou sem WebCrypto, não grava nada).
  const saveLocalCopy = useCallback((forAttemptId, answersToSave, saved) => {
    const current = draftCryptoRef.current
    if (!forAttemptId || !current || current.attemptId !== forAttemptId) return
    if (draftReadyRef.current !== forAttemptId) return // a cópia anterior ainda não foi lida
    writeExamDraft({ attemptId: forAttemptId, applicationId, cryptoKey: current.cryptoKey, answers: answersToSave, saved }).catch(() => {})
  }, [applicationId])

  // Primeira leitura de uma tentativa (abertura, recarga ou início): as respostas do
  // servidor mais o que só a cópia local tinha, que vai no próximo salvamento. As cópias
  // de outras tentativas ou alunos neste aparelho são apagadas.
  const loadAttemptAnswers = useCallback(async (forAttemptId, rawKey, serverAnswers) => {
    loadedAttemptRef.current = forAttemptId
    lastSavedRef.current = serverAnswers
    const cryptoKey = await ensureDraftKey(forAttemptId, rawKey)
    const draft = cryptoKey ? await readExamDraft({ attemptId: forAttemptId, cryptoKey }) : null
    clearOtherExamDrafts(forAttemptId)
    draftReadyRef.current = forAttemptId
    if (!mountedRef.current || loadedAttemptRef.current !== forAttemptId) return
    const restored = draft && draft.saved === false ? { ...serverAnswers, ...draft.answers } : serverAnswers
    setAnswers((current) => ({ ...restored, ...current }))
  }, [ensureDraftKey])

  // Entrega confirmada (pelo aluno, pelo fim do tempo, pelo servidor ou pelo professor).
  const finishDelivered = useCallback((delivered) => {
    const deliveredAttemptId = timeupRef.current?.attemptId || attemptIdRef.current
    deliveredAttemptRef.current = deliveredAttemptId || null
    timeupRef.current = null
    submittedRef.current = true
    if (deliveredAttemptId) clearExamDraft(deliveredAttemptId)
    clearExamDraftsForApplication(applicationId)
    draftCryptoRef.current = null
    draftReadyRef.current = null
    setResult(delivered)
    setSubmitConfirm(false)
    setTimeupInfo(null)
    setPhase('done')
    actionErrors.clear('submit') // o erro do envio que falhou antes não fica na tela final
  }, [applicationId, actionErrors])

  // A tentativa entregue no fim do tempo foi reaberta pelo "+N min" da turma (ou o
  // professor deu mais tempo enquanto o envio automático saía): a tela volta para as
  // questões, com as respostas do servidor e o prazo novo, na próxima sincronização.
  const resumeExtendedAttempt = useCallback((message) => {
    timeupRef.current = null
    submittedRef.current = false
    deliveredAttemptRef.current = null
    loadedAttemptRef.current = null
    timeOverScreenRef.current = false
    setFatal(null)
    setTimeupInfo(null)
    setResult(null)
    setSubmitConfirm(false)
    // O aviso de falha era do salvamento que caiu no fim do tempo: a tentativa volta com
    // as respostas do servidor, e o que ainda faltar salvar mostra o próprio estado.
    setSaveState({ status: 'idle', at: null })
    setPhase('loading')
    toast.info(message)
  }, [toast])

  // Tempo que falta na tentativa, pelo que o servidor mandou. Sem prazo (cronômetro
  // desligado na aplicação, timerRemaining null/ausente/vazio, ou tentativa que o servidor
  // já disse não ter prazo): null, sem cronômetro e sem envio automático. Antes o null
  // virava 0 e a prova era enviada sozinha assim que o aluno abria a tela.
  const attemptRemaining = useCallback((timerRemaining, config, forAttemptId) => {
    if (config?.timerEnabled === false) return null
    if (forAttemptId && noDeadlineAttemptRef.current === forAttemptId) return null
    return remainingSeconds(timerRemaining)
  }, [])

  // As questões chegam só da tentativa iniciada (sync ou start-attempt), nunca da config da turma.
  const applyAttemptQuestions = useCallback((payload) => {
    if (!payload || !Array.isArray(payload.questions)) return
    setQuestions(payload.questions.map(normQuestion))
    questionsVersionRef.current = payload.questionsVersion || ''
  }, [])

  const qs = (v = '') => `email=${encodeURIComponent(email)}&studentClass=${encodeURIComponent(studentClass)}&courseId=${encodeURIComponent(courseId)}&examKey=${encodeURIComponent(examKey)}&applicationId=${encodeURIComponent(applicationId)}${v}`
  const submit = useCallback(async (auto = false) => {
    if (submittedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    try {
      // A digitação que ainda está no buffer sai antes da entrega, com espera curta
      // (KEYSTROKE_SUBMIT_WAIT_MS): depois da entrega o servidor pode recusar a sessão (senha
      // redefinida pelo professor durante a prova, H5b) e o último lote sumia do Monitor.
      // Espera o envio em andamento e manda todos os lotes que sobraram, não só o primeiro.
      await drainKeystrokesBeforeSubmit({
        pendingSend: () => (flushInFlightRef.current > 0 ? flushPromiseRef.current : null),
        sendNext: () => flushRef.current?.({ final: true }),
        remaining: () => keyBufferRef.current.length,
      })
      const r = await api.post('/api/student/submit', {
        email,
        studentClass,
        courseId,
        examKey,
        applicationId,
        attemptId,
        answers: answersRef.current,
        examConfigVersion,
        auto,
      })
      finishDelivered({ ...r, auto })
      if (auto) toast.info('Tempo esgotado - prova enviada automaticamente.')
      else toast.success('Prova enviada!')
    } catch (e) {
      submittedRef.current = false
      if (e.status === 403 && e.data?.attemptsExhausted) {
        setAttemptLimit(Number(e.data.maxAttempts) || null)
        setPhase('exhausted')
      } else if (e.status === 408 && e.data?.finalizedByServer) {
        finishDelivered({ finalizedByServer: true, answeredCount: e.data.answeredCount, gradePublished: false, awaitingCorrection: e.data.awaitingCorrection === true })
      } else if (saveFailureStatus(e) !== 'error') {
        // Sem conexão, servidor iniciando ou gravação que falhou: a prova continua aberta,
        // com as respostas na tela (o salvamento automático segue tentando).
        actionErrors.show('submit', SUBMIT_RETRY_TEXT)
      } else {
        actionErrors.show('submit', e.message || 'Falha ao enviar a prova')
      }
    } finally {
      setSubmitting(false)
    }
    // eslint-disable-next-line
  }, [email, studentClass, courseId, examKey, applicationId, attemptId, examConfigVersion, toast, finishDelivered, actionErrors])

  // Salva as respostas que mudaram desde o último salvamento confirmado. keepalive:
  // usado ao sair/recarregar/esconder a aba, a requisição sobrevive à página.
  const saveAnswersIfDirty = useCallback(async ({ keepalive = false } = {}) => {
    const currentAttemptId = attemptIdRef.current
    if (!currentAttemptId || timeupRef.current || submittedRef.current) return
    if (!['active', 'paused', 'server_paused'].includes(phaseRef.current)) return
    const snapshot = answersRef.current
    if (lastSavedRef.current ? sameExamAnswers(lastSavedRef.current, snapshot) : countAnswered(snapshot) === 0) return
    // Um salvamento por vez; o pedido que chega no meio (resposta marcada durante o
    // salvamento) sai logo depois dele, com as respostas de então.
    if (savingRef.current && !keepalive) { saveQueuedRef.current = true; return }
    savingRef.current = true
    let saved = false
    if (!keepalive) setSaveState((current) => ({ ...current, status: 'saving' }))
    try {
      const payload = { email, studentClass, courseId, examKey, applicationId, attemptId: currentAttemptId, answers: snapshot }
      const useKeepalive = keepalive && jsonBytes(payload) <= ANSWER_KEEPALIVE_MAX_BYTES
      await api.post('/api/student/autosave-progress', payload, useKeepalive ? { keepalive: true } : { timeoutMs: AUTOSAVE_TIMEOUT_MS })
      lastSavedRef.current = snapshot
      saved = true
      saveLocalCopy(currentAttemptId, answersRef.current, sameExamAnswers(snapshot, answersRef.current))
      if (!keepalive) setSaveState({ status: 'saved', at: new Date() })
    } catch (e) {
      if (!keepalive) setSaveState((current) => ({ ...current, status: saveFailureStatus(e) }))
      // O servidor já considera o tempo esgotado: entrega o que está na tela agora.
      if (e.status === 408 && phaseRef.current === 'active') startTimeUpRef.current?.()
    } finally {
      savingRef.current = false
    }
    // Só depois de um salvamento aceito: na falha, a próxima tentativa é a da sincronização
    // (ou a da volta da conexão), sem insistir em seguida.
    if (saveQueuedRef.current && !keepalive) {
      saveQueuedRef.current = false
      if (saved && mountedRef.current) setTimeout(() => { if (mountedRef.current) saveRef.current?.() }, 0)
    }
  }, [email, studentClass, courseId, examKey, applicationId, saveLocalCopy])
  saveRef.current = saveAnswersIfDirty

  // Fim do tempo: congela as respostas no zero e envia até o servidor confirmar.
  const runAutoSubmit = useCallback(async () => {
    let retry = 0
    while (mountedRef.current && timeupRef.current) {
      const frozen = timeupRef.current
      try {
        const r = await api.post('/api/student/submit', {
          email,
          studentClass,
          courseId,
          examKey,
          applicationId,
          attemptId: frozen.attemptId,
          answers: frozen.answers,
          examConfigVersion: frozen.examConfigVersion,
          auto: true,
        })
        if (!mountedRef.current) return
        finishDelivered({ ...r, auto: true, answeredCount: r?.answeredCount ?? countAnswered(frozen.answers) })
        toast.info('Tempo esgotado - prova enviada automaticamente.')
        return
      } catch (e) {
        if (!mountedRef.current) return
        const kind = classifyAutoSubmitError(e)
        if (kind === 'retry') {
          const delay = autoSubmitRetryDelay(retry)
          retry += 1
          setTimeupInfo({ retrying: true, attempt: retry, nextRetryMs: delay })
          await wait(delay)
          continue
        }
        if (kind === 'finalized') {
          finishDelivered({ finalizedByServer: true, answeredCount: e.data?.answeredCount, gradePublished: false, awaitingCorrection: e.data?.awaitingCorrection === true })
          return
        }
        if (kind === 'extended') {
          if (timeupRef.current === frozen) {
            // Texto do servidor: tempo devolvido por uma queda do servidor (reason
            // 'server_outage') ou mais tempo dado pelo professor.
            resumeExtendedAttempt(autoSubmitExtendedMessage(e))
            syncRef.current?.()
          }
          return
        }
        if (kind === 'no_deadline') {
          // A prova não tem prazo: o servidor não fechou a tentativa. A tela volta para as
          // questões, sem cronômetro, com as respostas que estavam na tela.
          if (timeupRef.current === frozen) {
            noDeadlineAttemptRef.current = frozen.attemptId
            setRemaining(null)
            resumeExtendedAttempt('Esta prova não tem tempo limite. Continue respondendo e envie quando terminar.')
            syncRef.current?.()
          }
          return
        }
        if (kind === 'locked' || kind === 'paused') {
          timeupRef.current = null
          submittedRef.current = false
          setTimeupInfo(null)
          setPhase(kind === 'locked' ? 'paused' : 'server_paused')
          return
        }
        // Erro definitivo: não insiste. O servidor entrega as respostas salvas no fim
        // da tolerância e a próxima sincronização mostra a entrega.
        timeupRef.current = { ...frozen, failed: true }
        setTimeupInfo({ failed: true, message: e.message || 'Falha ao enviar a prova.' })
        return
      }
    }
  }, [email, studentClass, courseId, examKey, applicationId, finishDelivered, resumeExtendedAttempt, toast])

  const startTimeUp = useCallback((override = {}) => {
    if (timeupRef.current || submittedRef.current) return
    const frozen = {
      attemptId: override.attemptId || attemptIdRef.current,
      answers: { ...(override.answers || answersRef.current) },
      examConfigVersion: override.examConfigVersion ?? examConfigVersionRef.current,
    }
    if (!frozen.attemptId) return
    timeupRef.current = frozen
    submittedRef.current = true
    saveLocalCopy(frozen.attemptId, frozen.answers, false)
    setTimeupInfo({ retrying: false, attempt: 0 })
    setPhase('timeup')
    runAutoSubmit()
  }, [saveLocalCopy, runAutoSubmit])
  startTimeUpRef.current = startTimeUp

  // Próximo envio da digitação no fim do recuo (o relógio do navegador pode disparar um
  // instante antes da conta).
  const scheduleKeystrokeRetry = useCallback(() => {
    clearTimeout(flushRetryTimerRef.current)
    const wait = Math.max(0, flushRetryAtRef.current - Date.now())
    flushRetryTimerRef.current = setTimeout(() => {
      flushRetryTimerRef.current = null
      flushRetryAtRef.current = 0
      flushRef.current?.()
    }, wait)
  }, [])

  // flushKeystrokes() envia o próximo lote; { keepalive: true } é a saída da página e
  // { final: true } a saída da prova (não espera o envio em andamento, o recuo nem uma
  // sincronização aceita depois de uma recusa da sessão). Devolve a promessa do envio
  // (resolvida também na falha), ou undefined quando nada saiu: o "Enviar prova" espera o
  // último lote antes da entrega (submit).
  const flushKeystrokes = useCallback(({ keepalive = false, final = false } = {}) => {
    const buffer = keyBufferRef.current
    if (!buffer.length) return
    // Depois que a prova saiu da tela, só com a sessão aberta (no logout o servidor
    // recusaria; a sessão acabou de fato).
    if (!mountedRef.current && !hasActiveSession()) {
      keyBufferRef.current = []
      return
    }
    // Um envio por vez e, depois de uma falha, só no fim do recuo (e, se o servidor recusou
    // a sessão ou a turma, só depois de uma sincronização aceita): o pedido fica marcado e
    // os eventos esperam no buffer.
    if (!keepalive && !final && (flushInFlightRef.current > 0 || flushRefusedRef.current || Date.now() < flushRetryAtRef.current)) {
      flushQueuedRef.current = true
      return
    }
    const base = { email, studentClass, courseId, examKey, applicationId, attemptId }
    const events = keepalive ? keepaliveKeystrokeBatch(base, buffer) : buffer.slice(0, KEYSTROKE_BATCH_MAX)
    keyBufferRef.current = buffer.slice(events.length)
    const payload = { ...base, events }
    // Lote recusado pelo conteúdo (400 ou 413) ou de aplicação que não existe mais (404):
    // reenviar daria o mesmo erro para sempre. Os outros (rede, prazo, servidor fora,
    // sessão ou turma recusada) voltam para a frente do buffer (não perde a cauda).
    const requeue = (err) => {
      if (err?.status === 400 || err?.status === 404 || err?.status === 413) return false
      keyBufferRef.current = events.concat(keyBufferRef.current)
      return true
    }
    if (keepalive) {
      // Saída da página: fetch com keepalive leva o token de sessão (o sendBeacon não
      // levava e o servidor recusava com 401). Se falhar com a página ainda aberta (aba
      // oculta sem rede), os eventos voltam para o buffer.
      api.post('/api/student/log-keystrokes', payload, { keepalive: true }).catch(requeue)
      return
    }
    flushQueuedRef.current = false
    flushInFlightRef.current += 1
    const sending = api.post('/api/student/log-keystrokes', payload, { timeoutMs: KEYSTROKE_TIMEOUT_MS }).then(() => {
      flushInFlightRef.current = Math.max(0, flushInFlightRef.current - 1)
      flushFailuresRef.current = 0
      flushRetryAtRef.current = 0
      flushRefusedRef.current = false
      if (flushInFlightRef.current > 0) return
      // Sobrou um lote inteiro (fila de uma queda da rede), houve pedido durante o envio,
      // a prova saiu da fase ativa (sem o relógio de 2 s) ou saiu da tela: o próximo lote
      // sai já.
      const pending = keyBufferRef.current.length
      if (pending && (flushQueuedRef.current || pending >= KEYSTROKE_FLUSH_SIZE || phaseRef.current !== 'active' || !mountedRef.current)) {
        flushRef.current?.()
      }
    }, (err) => {
      flushInFlightRef.current = Math.max(0, flushInFlightRef.current - 1)
      if (!requeue(err)) return
      flushFailuresRef.current += 1
      flushRetryAtRef.current = Date.now() + keystrokeRetryDelay(flushFailuresRef.current)
      // Sessão (401) ou turma e identidade (403) recusadas: tentar de novo no recuo não
      // muda nada. Nenhuma tentativa fica agendada; a sincronização aceita seguinte retoma
      // o envio (runSync). Fora da tela, ninguém retoma: descarta.
      if (err?.status === 401 || err?.status === 403) {
        clearTimeout(flushRetryTimerRef.current)
        flushRetryTimerRef.current = null
        if (!mountedRef.current) {
          keyBufferRef.current = []
          return
        }
        flushRefusedRef.current = true
        return
      }
      // Saiu da tela: tenta mais algumas vezes e desiste (a página não guarda mais nada).
      if (!mountedRef.current) {
        flushLeaveFailuresRef.current += 1
        if (flushLeaveFailuresRef.current > KEYSTROKE_RETRIES_AFTER_LEAVE) {
          keyBufferRef.current = []
          return
        }
      }
      scheduleKeystrokeRetry()
    })
    // O envio em andamento, para o "Enviar prova" esperar por ele (drainKeystrokesBeforeSubmit).
    flushPromiseRef.current = sending
    return sending
  }, [email, studentClass, courseId, examKey, applicationId, attemptId, scheduleKeystrokeRetry])
  flushRef.current = flushKeystrokes

  // Pede a tela cheia e diz se a página ficou em tela cheia. Sem a API (iPhone) ou com a
  // tela cheia proibida, retorna false: antes retornava true sem nada acontecer (UXA-02).
  const enterFullscreen = useCallback(async () => {
    if (fullscreenElement()) return true
    if (!fullscreenSupported()) return false
    try {
      const el = document.documentElement
      if (typeof el.requestFullscreen === 'function') await el.requestFullscreen()
      else await el.webkitRequestFullscreen()
    } catch (err) {
      return false
    }
    return !!fullscreenElement()
  }, [])

  // Captura do histórico de digitação + bloqueio de atalhos perigosos (só na fase ativa).
  useEffect(() => {
    if (phase !== 'active') return
    // Registro do teclado (H8b, CRIT-04): o bloqueio acima vale sempre; o que entra no
    // buffer segue o modo da aplicação (keystrokePolicy.js), e nada do que se digita no
    // "Reportar problema" (campo de texto fora das alternativas) é registrado.
    const record = (e, entry) => {
      if (!shouldRecordKeystroke(keystrokeModeRef.current, e.target, entry)) return false
      keyBufferRef.current.push({ seq: ++keySeqRef.current, clientTs: Date.now(), ...entry })
      return true
    }
    const onKeyDown = (e) => {
      const cls = classifyCombo(e)
      const isChar = e.key && e.key.length === 1 && ((!e.ctrlKey && !e.altKey && !e.metaKey) || isAltGrTyping(e))
      if (cls && cls.block) e.preventDefault()
      const recorded = record(e, {
        key: e.key,
        code: e.code,
        mods: modsOf(e),
        kind: cls ? 'shortcut' : (isChar ? 'char' : 'key'),
        question: null,
        blocked: !!(cls && cls.block),
        suspicious: !!cls,
      })
      if (recorded && cls && cls.reason === 'colar') lastPasteShortcutAtRef.current = Date.now()
      if (recorded && keyBufferRef.current.length >= KEYSTROKE_FLUSH_SIZE) flushKeystrokes()
    }
    const onCopy = (e) => {
      e.preventDefault()
      if (record(e, { key: 'copy', code: 'copy', mods: '', kind: 'clipboard', question: null, blocked: true, suspicious: true })) flushKeystrokes()
    }
    const onCut = onCopy
    // Último ponteiro que tocou a página (mouse, toque ou caneta), para saber se o menu
    // de contexto veio de um toque longo (keystrokePolicy.js isTouchContextMenu).
    let lastPointer = null
    const onPointerDown = (e) => {
      if (typeof e.pointerType === 'string' && e.pointerType) lastPointer = { type: e.pointerType, at: Date.now() }
    }
    const onTouchStart = () => { lastPointer = { type: 'touch', at: Date.now() } }
    const onContext = (e) => {
      // Toque longo dentro da resposta escrita: posicionar o cursor e selecionar a
      // própria resposta (Android). Passa, sem registro. O botão direito do mouse
      // continua bloqueado e registrado, inclusive na resposta (keystrokePolicy.js).
      if (isAnswerFieldContextMenu(e, lastPointer)) return
      e.preventDefault()
      if (record(e, { key: 'contextmenu', code: 'contextmenu', mods: '', kind: 'contextmenu', question: null, blocked: true, suspicious: true })) flushKeystrokes()
    }
    // Colar numa resposta escrita pelo menu do campo (que agora abre) entra no registro
    // como o Ctrl+V: não é bloqueado. O Ctrl+V já registrado logo antes não conta duas vezes.
    const onPaste = (e) => {
      if (!isAnswerTextField(e.target)) return
      if (Date.now() - lastPasteShortcutAtRef.current < 1000) return
      if (record(e, { key: 'paste', code: 'paste', mods: '', kind: 'clipboard', question: null, blocked: false, suspicious: true })) flushKeystrokes()
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('copy', onCopy, true)
    document.addEventListener('cut', onCut, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    document.addEventListener('contextmenu', onContext, true)
    document.addEventListener('paste', onPaste, true)
    const flushTimer = setInterval(() => flushKeystrokes(), KEYSTROKE_FLUSH_MS)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('copy', onCopy, true)
      document.removeEventListener('cut', onCut, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('touchstart', onTouchStart, { capture: true })
      document.removeEventListener('contextmenu', onContext, true)
      document.removeEventListener('paste', onPaste, true)
      clearInterval(flushTimer)
      flushKeystrokes()
    }
  }, [phase, flushKeystrokes])

  // Detecção de saída de tela cheia → pausa (mesmo fluxo do blur, com desbloqueio pelo professor).
  useEffect(() => {
    const onFsChange = () => {
      const active = !!fullscreenElement()
      setIsFullscreen(active)
      // Recarga da atualização do IClass: a saída da tela cheia da descarga não é do aluno.
      if (!active && phase === 'active' && !submittedRef.current && !updateReloadPending()) {
        flushKeystrokes()
        api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType: 'fullscreen_exit', details: 'Saiu do modo tela cheia da prova' }).catch(() => {})
        setPhase('paused')
      }
    }
    // O Safari do iPad antigo só emite o evento com prefixo.
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
    }
  }, [phase, email, studentClass, courseId, examKey, applicationId, attemptId, flushKeystrokes])

  // Aparelho sem tela cheia: registra uma vez por tentativa para o professor (Monitor).
  // Não pausa a prova; perder o foco ou esconder a aba continua pausando.
  useEffect(() => {
    if (!noFullscreen || phase !== 'active' || !attemptId) return
    if (unsupportedLoggedRef.current === attemptId) return
    unsupportedLoggedRef.current = attemptId
    api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType: 'fullscreen_unsupported', details: 'Dispositivo sem tela cheia: a prova seguiu sem ela' }).catch(() => {})
  }, [noFullscreen, phase, email, studentClass, courseId, examKey, applicationId, attemptId])

  useEffect(() => {
    if (phase !== 'active') return
    const report = (eventType, details) => {
      // A página está descarregando (recarregar, fechar): a saída da página já foi
      // registrada no pagehide; a aba oculta da descarga não é troca de aba.
      if (pageHiddenRef.current || updateReloadPending()) return
      // Envio já saiu (a tela segue nas questões até a resposta chegar): a tentativa
      // está sendo entregue, então perder o foco agora não é saída da prova.
      if (submittedRef.current) return
      api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType, details }).catch(() => {})
      setPhase('paused')
    }
    const onBlur = () => report('tab_blur', 'Janela perdeu o foco')
    const onVis = () => { if (document.hidden) report('tab_blur', 'Aba oculta') }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [phase, email, studentClass, courseId, examKey, applicationId, attemptId])

  useEffect(() => {
    if (phase !== 'active') return
    const onBeforeUnload = (event) => {
      // Recarga automática da atualização do IClass: segue sem o "sair do site?".
      if (updateReloadPending()) return
      event.preventDefault()
      event.returnValue = ''
    }
    // Saída da página (recarregar, fechar, ir para outro endereço): fica registrada e
    // trava a prova; se esta mesma sessão voltar logo à tentativa, o servidor destrava
    // sozinho e o Monitor mostra em quanto tempo ela voltou (backend/utils/examFocusRules.js).
    const onPageHide = () => {
      pageHiddenRef.current = true
      // A recarga da atualização já foi registrada como evento neutro (abaixo): não é saída.
      if (updateReloadPending()) return
      api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType: 'exam_left', details: 'Página da prova foi fechada ou recarregada', pageExit: true }, { keepalive: true }).catch(() => {})
    }
    // Página restaurada do cache do navegador (voltar/avançar): segue a regra de retorno.
    const onPageShow = () => { pageHiddenRef.current = false }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [phase, email, studentClass, courseId, examKey, applicationId, attemptId])

  // Ao sair, recarregar ou esconder a aba, as respostas pendentes vão com keepalive.
  useEffect(() => {
    if (!['active', 'paused', 'server_paused'].includes(phase)) return
    const flush = () => {
      flushKeystrokes({ keepalive: true })
      saveRef.current?.({ keepalive: true })
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [phase, flushKeystrokes])

  // O IClass foi atualizado com a prova aberta (lib/buildVersion.js): antes da recarga
  // automática as respostas pendentes vão com keepalive e o Monitor recebe um evento
  // técnico neutro. A recarga não é saída da prova (mesma regra da recarga pelo botão da
  // tela de erro): sem "sair do site?", sem registro de saída e sem travar; ao voltar, a
  // página retoma a mesma tentativa.
  useEffect(() => {
    if (!['active', 'paused', 'server_paused'].includes(phase)) return
    return onBeforeUpdateReload(() => {
      pageHiddenRef.current = true
      if (submittedRef.current) return
      flushKeystrokes({ keepalive: true })
      saveRef.current?.({ keepalive: true })
      api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType: UPDATE_RELOAD_EVENT, details: 'A página da prova recarregou sozinha com a atualização do IClass' }, { keepalive: true }).catch(() => {})
    })
  }, [phase, email, studentClass, courseId, examKey, applicationId, attemptId, flushKeystrokes])

  // Cópia local cifrada das respostas (sobrevive à queda da rede e à recarga da página).
  useEffect(() => {
    if (phase !== 'active' || !attemptId || timeupRef.current) return
    saveLocalCopy(attemptId, answers, !!lastSavedRef.current && sameExamAnswers(lastSavedRef.current, answers))
  }, [answers, attemptId, phase, saveLocalCopy])

  // Salvamento 1,5 s depois da última resposta marcada (ANSWER_SAVE_DEBOUNCE_MS). Nada a
  // salvar (respostas iguais às confirmadas): saveAnswersIfDirty não manda pedido.
  useEffect(() => {
    if (phase !== 'active' || !attemptId || timeupRef.current) return undefined
    const timer = setTimeout(() => saveRef.current?.(), ANSWER_SAVE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [answers, attemptId, phase])

  // A conexão voltou (lib/connection.js): salva e sincroniza na hora, sem esperar o tique.
  useOnReconnect(() => {
    if (!mountedRef.current) return
    syncRef.current?.()
  })

  useEffect(() => {
    if (phase !== 'active' || remaining == null) return
    if (remaining <= 0) {
      startTimeUp()
      return
    }
    const id = setInterval(() => setRemaining((r) => (r == null ? r : r - 1)), 1000)
    return () => clearInterval(id)
  }, [phase, remaining, startTimeUp])

  const runSync = useCallback(async () => {
    try {
      await saveRef.current?.()
      const knownAttemptId = timeupRef.current?.attemptId || attemptIdRef.current || findExamDraftAttempt(applicationId) || ''
      const r = await api.get(`/api/student/sync?${qs(`&attemptId=${encodeURIComponent(knownAttemptId)}&questionsVersion=${encodeURIComponent(questionsVersionRef.current)}`)}`, { timeoutMs: POLL_TIMEOUT_MS })
      const c = (r.onlineExamConfigs || {})[examKey]
      if (!c) {
        timeOverScreenRef.current = false
        setFatal('Esta prova não está mais disponível para sua turma.')
        setPhase('error')
        return
      }
      // Sessão e turma aceitas de novo: a digitação que o servidor tinha recusado (401 ou
      // 403) volta a sair, no fim do recuo.
      if (flushRefusedRef.current) {
        flushRefusedRef.current = false
        if (keyBufferRef.current.length) scheduleKeystrokeRetry()
      }
      setCfg(c)
      keystrokeModeRef.current = normalizeKeystrokeMode(c.keystrokeMode)
      setProctoringRetentionDays(Number(r.proctoringRetentionDays) || 0)
      setExamConfigVersion(r.examConfigVersion || null)
      setExtraMinutes(Number(r.accessibilityExtraMinutes) || 0)
      {
        const limit = optionalNumber(r.maxAttempts ?? c.maxAttempts)
        setStudentAttempts({ limit: Number.isInteger(limit) && limit >= 1 ? limit : null, used: Number(r.attemptsUsed) || 0 })
      }
      setStartDeadlineLabel(r.startDeadlineLabel || null)
      setScheduleCloseLabel(r.scheduleCloseLabel || null)
      if (r.examTitle) setExamTitle(r.examTitle)
      if (r.tokenAccepted === true) setTokenOk(true)

      // A tentativa que este navegador conhece já virou entrega (fim do tempo no
      // servidor, professor ou outra aba). Se esta página tem respostas que o servidor
      // não tinha, elas ainda vão como envio automático dentro da tolerância. Depois de
      // recarregar, a cópia local de uma tentativa finalizada não é mais legível (a
      // chave sumiu com ela) e é apagada.
      const outcome = r.attemptOutcome
      if (outcome && knownAttemptId && outcome.attemptId === knownAttemptId && phaseRef.current !== 'done') {
        if (timeupRef.current && !timeupRef.current.failed) return
        const unsaved = loadedAttemptRef.current === outcome.attemptId
          && !!lastSavedRef.current
          && !sameExamAnswers(lastSavedRef.current, answersRef.current)
        if (outcome.finalizedByServer && unsaved && !timeupRef.current) {
          startTimeUpRef.current?.({ attemptId: outcome.attemptId, answers: answersRef.current })
          return
        }
        finishDelivered({
          gradePublished: false,
          finalizedByServer: outcome.finalizedByServer === true,
          submittedByInstructor: outcome.source === 'instructor_finish',
          // Recolhida pelo professor no Monitor (P3-S8): entregue com o que o servidor salvou.
          collectedByInstructor: outcome.source === 'instructor_collect',
          answeredCount: outcome.answeredCount,
          lateBySeconds: outcome.lateBySeconds,
          awaitingCorrection: outcome.awaitingCorrection === true,
          // Encerrada pela agenda (P3-S12): a tela final não diz que foi o professor.
          closedBySchedule: r.finishedBySchedule === true,
        })
        return
      }
      if (r.attemptId && !timeupRef.current) setAttemptId(r.attemptId)

      const st = r.state || {}
      if (st.assignedVersion) setAssignedVersion(st.assignedVersion)
      const stateAttemptId = r.attemptId || st.attemptId || null
      // A tentativa que esta tela mostrou como entregue (ou que estava enviando no fim
      // do tempo) voltou a ter prazo: o professor deu mais tempo à turma logo depois do
      // fim do tempo e ela foi reaberta. A prova continua de onde parou. O mesmo vale para
      // a página aberta (ou recarregada) depois da entrega, que mostrava "Tentativas
      // esgotadas" ou "o tempo terminou": o servidor tem de novo uma tentativa em andamento.
      const shownAsDelivered = deliveredAttemptRef.current || timeupRef.current?.attemptId || null
      const openStartedAttempt = !!(st.startedAt && stateAttemptId && !['submitted', 'invalidated'].includes(st.status))
      const reopenedHere = submittedRef.current && st.reopenedAt && openStartedAttempt && stateAttemptId === shownAsDelivered
      const reopenedForClosedScreen = !submittedRef.current && openStartedAttempt
        && (phaseRef.current === 'exhausted' || (phaseRef.current === 'error' && timeOverScreenRef.current))
      if (reopenedHere || reopenedForClosedScreen) {
        resumeExtendedAttempt(st.reopenedByInstructor
          ? 'O professor reabriu a sua prova. Ela continua de onde parou, com as suas respostas.'
          : st.reopenedAt ? 'O professor deu mais tempo à turma: sua prova foi reaberta.' : 'Sua prova continua.')
        setAttemptId(stateAttemptId)
      }
      if (st.startedAt && stateAttemptId && !timeupRef.current) {
        const serverAnswers = st.answers || {}
        if (loadedAttemptRef.current !== stateAttemptId) {
          await loadAttemptAnswers(stateAttemptId, r.localCopyKey, serverAnswers)
        } else {
          // Letra avulsa de uma cópia ou página antiga já confirmada pelo servidor: troca
          // pelo identificador que o servidor devolveu, para a alternativa ficar marcada.
          const confirmed = lastSavedRef.current || {}
          // Só a letra avulsa (texto): a resposta digitada e a lista ficam como o aluno
          // deixou (trocar pelo que o servidor guardou, já aparado, comia o espaço que o
          // aluno tinha acabado de digitar no fim da dissertativa).
          const legacy = Object.entries(answersRef.current)
            .filter(([number, value]) => typeof value === 'string' && !ANSWER_ID_PATTERN.test(value) && confirmed[number] === value && typeof serverAnswers[number] === 'string')
          if (legacy.length) {
            setAnswers((current) => {
              const next = { ...current }
              legacy.forEach(([number, value]) => { if (next[number] === value) next[number] = serverAnswers[number] })
              return next
            })
          }
          lastSavedRef.current = serverAnswers
        }
      } else if (!st.startedAt && !timeupRef.current) {
        // Nenhuma tentativa em andamento nesta aplicação: cópia guardada aqui é velha.
        clearExamDraftsForApplication(applicationId)
      }

      applyAttemptQuestions(r)

      if (Array.isArray(r.messages)) {
        const nextMessage = r.messages.find((m) => m && m.messageText)
        if (nextMessage && !instructorMessage) setInstructorMessage(nextMessage)
      }
      if (Array.isArray(r.questionReports)) {
        setReportedQuestions(new Set(r.questionReports.map((report) => optionalNumber(report.questionNumber)).filter((number) => number !== null)))
      }

      if (submittedRef.current) return
      if (['finished', 'cancelled'].includes(c.status)) {
        if (r.finishOutcome === 'submitted' || r.finishOutcome === 'delivered') {
          // Salva pelo professor ao encerrar, ou entrega do próprio aluno que conta.
          const delivered = r.attemptOutcome
          finishDelivered({
            gradePublished: false,
            submittedByInstructor: delivered ? delivered.source === 'instructor_finish' : r.finishOutcome === 'submitted',
            collectedByInstructor: delivered?.source === 'instructor_collect',
            finalizedByServer: delivered?.finalizedByServer === true,
            answeredCount: delivered?.answeredCount ?? null,
            lateBySeconds: delivered?.lateBySeconds || 0,
            awaitingCorrection: delivered?.awaitingCorrection === true,
            closedBySchedule: r.finishedBySchedule === true,
          })
        } else {
          clearExamDraftsForApplication(applicationId)
          timeOverScreenRef.current = false
          setFatal(r.finishOutcome === 'discarded'
            ? 'A aplicação foi encerrada e o professor desconsiderou as tentativas que estavam em andamento.'
            : r.finishedBySchedule === true
              ? 'Esta aplicação foi encerrada no horário marcado pelo professor.'
              : 'Esta aplicação foi encerrada pelo professor.')
          setPhase('error')
        }
        return
      }
      // Aplicação só preparada: a prova ainda não começou (antes caía nas instruções, com
      // um "Iniciar prova" que só devolvia erro). A tela muda sozinha quando o professor iniciar.
      if (['prepared', 'draft'].includes(c.status) && !st.startedAt) {
        setWaitingRemaining(null)
        setPhase('not_started')
        return
      }
      const resolvedMaxAttempts = optionalNumber(r.maxAttempts ?? c.maxAttempts)
      const attemptsUsed = Number(r.attemptsUsed || 0)
      if (Number.isInteger(resolvedMaxAttempts) && resolvedMaxAttempts >= 1 && attemptsUsed >= resolvedMaxAttempts) {
        setAttemptLimit(resolvedMaxAttempts)
        setRemaining(null)
        setWaitingRemaining(null)
        setPhase('exhausted')
        return
      }
      // Prazo do aluno para começar (exceção dada pelo professor) já passou: não há o que
      // iniciar; a tentativa já começada continua.
      if (r.startDeadlinePassed && !st.startedAt) {
        timeOverScreenRef.current = false
        setFatal(r.startDeadlineMessage || 'O seu prazo para começar esta prova terminou. Procure o professor.')
        setPhase('error')
        return
      }
      if (r.timeOver && !st.startedAt) {
        timeOverScreenRef.current = true
        setFatal('O tempo desta aplicação já terminou. Procure o professor se precisar de uma nova oportunidade.')
        setPhase('error')
        return
      }
      setLockReason(st.focusLocked === true ? String(st.focusLockReason || '') : '')
      if (st.focusLocked === true) {
        setPhase('paused')
        return
      }
      if (c.status === 'paused') {
        setPhase('server_paused')
        return
      }
      if (c.requiresToken && !tokenOk && r.tokenAccepted !== true) {
        setWaitingRemaining(null)
        setPhase('token')
        return
      }
      const startsAt = optionalNumber(c.startTime)
      if (c.status === 'waiting' && startsAt !== null && startsAt > Date.now()) {
        setWaitingRemaining(Math.max(0, Math.ceil((startsAt - Date.now()) / 1000)))
        setPhase('waiting')
        return
      }
      if (!st.startedAt) {
        setWaitingRemaining(null)
        setPhase('instructions')
        return
      }

      setWaitingRemaining(null)
      setRemaining(attemptRemaining(st.timerRemaining, c, stateAttemptId))
      setPhase((p) => (['paused', 'server_paused', 'loading', 'waiting', 'token', 'instructions', 'not_started'].includes(p) ? 'active' : p))
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        timeOverScreenRef.current = false
        setFatal(e.message)
        setPhase('error')
      }
    }
    // eslint-disable-next-line
  }, [examKey, applicationId, tokenOk, instructorMessage])

  // Uma sincronização por vez (ver SYNC_MS). fromTimer: tique do relógio, pulado se já
  // houver uma em voo; sem ele, o pedido fica na fila e roda logo depois.
  const sync = useCallback(async ({ fromTimer = false } = {}) => {
    if (syncInFlightRef.current) {
      if (!fromTimer) syncQueuedRef.current = true
      return
    }
    syncInFlightRef.current = true
    try {
      await runSync()
    } finally {
      syncInFlightRef.current = false
      if (syncQueuedRef.current) {
        syncQueuedRef.current = false
        if (mountedRef.current) setTimeout(() => { if (mountedRef.current) syncRef.current?.() }, 0)
      }
    }
  }, [runSync])

  async function closeInstructorMessage() {
    const message = instructorMessage
    setInstructorMessage(null)
    if (message?.id) {
      await api.post('/api/student/acknowledge-message', { email, messageId: message.id }).catch(() => {})
      loadMessageHistory()
    }
  }

  async function loadMessageHistory() {
    if (!email || !studentClass) return
    try {
      const params = new URLSearchParams({ email, studentClass, courseId, examKey, applicationId })
      const r = await api.get(`/api/student/message-history?${params.toString()}`)
      setMessageHistory(r.messages || [])
    } catch {
      setMessageHistory([])
    }
  }

  async function openMessageHistory() {
    await loadMessageHistory()
    setHistoryOpen(true)
  }

  async function deleteMessageHistory(messageId = null) {
    try {
      await api.post('/api/student/message-history/delete', { email, messageId, studentClass, courseId, examKey, applicationId })
      toast.success(messageId ? 'Mensagem removida do histórico' : 'Histórico limpo')
      loadMessageHistory()
    } catch (e) {
      toast.error(e.message)
    }
  }

  syncRef.current = sync

  useEffect(() => {
    sync()
    const id = setInterval(() => sync({ fromTimer: true }), SYNC_MS)
    return () => clearInterval(id)
  }, [sync])

  // Sala de espera: contagem por segundo na tela, lida por minuto pelo anunciador (C1, ACS-12).
  useWaitingRoomCountdown({ phase, waitingRemaining, setWaitingRemaining, sync })

  async function validateToken() {
    try {
      const r = await api.post('/api/student/validate-exam-token', { email, studentClass, courseId, examKey, applicationId, attemptId, token: tokenInput })
      if (r.valid) {
        setTokenOk(true)
        if (r.attemptId) setAttemptId(r.attemptId)
        actionErrors.clear('token')
        toast.success('Token válido')
        sync()
      } else {
        actionErrors.show('token', 'Token incorreto')
      }
    } catch (e) {
      actionErrors.show('token', e.message)
      // Tentativas esgotadas, tempo acabado ou aplicação fora de andamento: a tela segue o servidor.
      if (e.data?.attemptsExhausted || e.data?.timeOver || e.data?.notStarted || e.data?.applicationClosed || e.data?.notParticipant || e.data?.startDeadlinePassed) sync()
    }
  }

  async function startAttempt() {
    if (!applicationId || !instructionsAccepted) return
    // Entra em tela cheia usando o gesto do clique (requisito do requestFullscreen).
    await enterFullscreen()
    try {
      const response = await api.post(`/api/student/exam-applications/${encodeURIComponent(applicationId)}/start-attempt`, {})
      attemptIdRef.current = response.attemptId
      setAttemptId(response.attemptId)
      setExamConfigVersion(response.examConfigVersion || examConfigVersion)
      if (response.state?.assignedVersion) setAssignedVersion(response.state.assignedVersion)
      setRemaining(attemptRemaining(response.state?.timerRemaining, cfg, response.attemptId))
      applyAttemptQuestions(response)
      await loadAttemptAnswers(response.attemptId, response.localCopyKey, response.state?.answers || {})
      setPhase('active')
      // A prova começa da primeira questão (a página das instruções podia estar rolada).
      document.querySelector('main')?.scrollTo?.(0, 0)
      actionErrors.clear('start')
      toast.success('Tentativa iniciada')
    } catch (error) {
      if (error.data?.timeOver) {
        // O cronômetro coletivo acabou enquanto o aluno lia as instruções.
        timeOverScreenRef.current = true
        setFatal('O tempo desta aplicação já terminou. Procure o professor se precisar de uma nova oportunidade.')
        setPhase('error')
        return
      }
      // Fora da lista desta aplicação (segunda chamada) ou com o prazo para começar vencido.
      if (error.data?.notParticipant || error.data?.startDeadlinePassed) {
        timeOverScreenRef.current = false
        setFatal(error.message)
        setPhase('error')
        return
      }
      if (error.data?.attemptFinalized) {
        const delivered = error.data.attemptOutcome || {}
        finishDelivered({ gradePublished: false, finalizedByServer: true, answeredCount: delivered.answeredCount ?? null, lateBySeconds: delivered.lateBySeconds || 0, awaitingCorrection: delivered.awaitingCorrection === true })
        return
      }
      if (error.data?.paused) {
        // O professor pausou entre a última sincronização e o clique: a tela de pausa
        // volta para as instruções quando ele retomar.
        setPhase('server_paused')
        return
      }
      actionErrors.show('start', error.message)
    }
  }

  // Reentra em tela cheia por gesto do aluno após liberação do professor.
  async function resumeFullscreen() {
    const ok = await enterFullscreen()
    setIsFullscreen(!!fullscreenElement())
    if (ok) sync()
  }

  // Saída da prova em andamento (AVA-12, UXA-X1): qualquer caminho para fora da rota
  // (botão Sair, voltar do navegador, link) passa pela confirmação. A saída salva as
  // respostas e fica registrada no Monitor (exam_left, que bloqueia a prova até o
  // professor liberar, como já fazia o botão Sair). Ao voltar, a tentativa é a mesma.
  const blocker = useBlocker(useCallback(({ currentLocation, nextLocation, historyAction }) => {
    if (leavingRef.current || submittedRef.current || phaseRef.current !== 'active') return false
    if (currentLocation.pathname === nextLocation.pathname && currentLocation.search === nextLocation.search) return false
    // Sessão encerrada (logout, revogação): o portal manda para o login sem perguntar.
    // Vale pelo fim da sessão, não pelo destino: com a sessão aberta, a entrada do login
    // no histórico (lista do botão voltar) é uma saída como outra qualquer.
    if (!hasActiveSession()) return false
    blockedActionRef.current = historyAction
    return true
  }, []))
  const blockerRef = useRef(blocker)
  blockerRef.current = blocker
  const navigationBlocked = blocker.state === 'blocked'

  // Navegação bloqueada e a prova deixou de estar em andamento (pausa, entrega): libera.
  useEffect(() => {
    if (navigationBlocked && phase !== 'active' && !leavingRef.current) blockerRef.current.reset()
  }, [navigationBlocked, phase])

  async function leaveAttempt(details) {
    if (leavingRef.current) return false
    leavingRef.current = true
    setLeavingBusy(true)
    await saveAnswersIfDirty()
    // A digitação que sobrou sai já, sem esperar o envio em andamento: a tela vai sair.
    flushKeystrokes({ final: true })
    await api.post('/api/student/log-activity', { email, studentClass, courseId, examKey, applicationId, attemptId, eventType: 'exam_left', details }).catch(() => {})
    if (mountedRef.current) {
      setLeavingBusy(false)
      setExitConfirm(false)
    }
    return true
  }

  async function leaveExam() {
    if (blockerRef.current.state === 'blocked') {
      const viaBack = blockedActionRef.current === 'POP'
      if (!await leaveAttempt(viaBack ? 'Saiu da prova pelo botão voltar do navegador' : 'Saiu da prova por um link do portal')) return
      if (blockerRef.current.state === 'blocked') blockerRef.current.proceed()
      return
    }
    if (!await leaveAttempt('Aluno saiu usando o botão da prova')) return
    nav('/aluno/provas')
  }

  function stayInExam() {
    setExitConfirm(false)
    if (blockerRef.current.state === 'blocked') blockerRef.current.reset()
  }

  // Saída pelas telas de pausa: salva antes o que ainda não chegou ao servidor.
  async function leaveToExamList() {
    leavingRef.current = true
    await saveAnswersIfDirty()
    nav('/aluno/provas')
  }

  // Desmontagem com a prova em andamento sem saída confirmada: as respostas que ainda
  // não chegaram ao servidor vão com keepalive (a digitação sai na limpeza do efeito de
  // captura). Com a sessão aberta, é uma saída da prova que escapou da confirmação
  // (navegação que o roteador não conseguiu segurar): fica registrada no Monitor e a
  // prova trava até o professor liberar, como na saída confirmada. No logout não há
  // registro (a sessão acabou) e em manutenção o servidor recusa as chamadas do aluno.
  useEffect(() => () => {
    if (leavingRef.current || submittedRef.current || phaseRef.current !== 'active') return
    saveRef.current?.({ keepalive: true })
    if (!hasActiveSession()) return
    const ctx = exitContextRef.current
    // A tela de erro tomou o lugar da prova (erro de renderização): não é saída. Vai ao
    // Monitor como erro técnico e a prova não trava (o aluno recarrega e continua).
    const renderError = recentRenderError()
    if (renderError) {
      api.post('/api/student/log-activity', { ...ctx, attemptId: attemptIdRef.current, eventType: 'exam_render_error', details: `Erro técnico na tela da prova: ${String(renderError.message || '').slice(0, 400)}` }, { keepalive: true }).catch(() => {})
      // A tela de erro da prova confirma e registra uma saída por voltar ou link.
      markInterruptedExam({ ...ctx, attemptId: attemptIdRef.current })
      return
    }
    api.post('/api/student/log-activity', { ...ctx, attemptId: attemptIdRef.current, eventType: 'exam_left', details: 'Saiu da prova pela navegação' }, { keepalive: true }).catch(() => {})
  }, [])

  function openQuestionReport(question) {
    if (reportedQuestions.has(Number(question.number))) {
      toast.info('Você já reportou esta questão.')
      return
    }
    setReportForm({ reason: 'sem_resposta_correta', text: '' })
    setReportQuestion(question)
  }

  async function submitQuestionReport() {
    if (!reportQuestion) return
    setReportBusy(true)
    try {
      await api.post('/api/student/report-question', {
        applicationId,
        attemptId,
        questionNumber: reportQuestion.number,
        reason: reportForm.reason,
        text: reportForm.text,
      })
      setReportedQuestions((current) => new Set([...current, Number(reportQuestion.number)]))
      setReportQuestion(null)
      toast.success('O professor foi notificado.')
    } catch (error) {
      if (error.data?.alreadyReported) {
        setReportedQuestions((current) => new Set([...current, Number(reportQuestion.number)]))
        setReportQuestion(null)
        toast.info('Você já reportou esta questão.')
      } else {
        toast.error(error.message)
      }
    } finally {
      setReportBusy(false)
    }
  }

  // Respondidas: resposta não vazia de qualquer tipo (letra, lista, número ou texto). Com
  // as questões na tela, conta só as delas.
  const answeredCount = questions.length
    ? questions.filter((q) => hasExamAnswer(answers[q.number])).length
    : countAnswered(answers)
  const blankPositions = blankQuestionPositions(questions, answers, hasExamAnswer)
  const setAnswer = (number, value) => setAnswers((current) => {
    const next = { ...current }
    if (value === undefined || value === null) delete next[number]
    else next[number] = value
    return next
  })
  // "Cronômetro ativo" desligado na aplicação: a prova não tem tempo limite.
  const untimed = cfg?.timerEnabled === false
  const instructorMessageOverlay = instructorMessage && (
    <div className="fixed inset-0 z-[10000] grid place-items-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface shadow-lg p-6 text-center">
        <div className="w-14 h-14 mx-auto grid place-items-center rounded-full bg-primary-soft text-primary mb-3"><AlertTriangle size={26} /></div>
        <h2 className="text-xl font-bold text-text">Mensagem do instrutor</h2>
        <p className="text-sm text-muted mt-3 whitespace-pre-wrap">{instructorMessage.messageText}</p>
        <Button className="mt-5" onClick={closeInstructorMessage}>Entendi</Button>
      </div>
    </div>
  )
  const messageHistoryButton = <ExamMessagesButton onClick={openMessageHistory} />
  const messageHistoryModal = (
    <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="Histórico de mensagens" description={examTitle || examKey.replace(/_/g, ' ')}>
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" icon={Trash2} onClick={() => deleteMessageHistory(null)} disabled={messageHistory.length === 0}>Limpar histórico</Button>
        </div>
        <div className="space-y-2 max-h-[420px] overflow-auto">
          {messageHistory.map((m) => (
            <div key={m.id} className="rounded-lg border border-border p-3">
              <p className="text-sm text-text whitespace-pre-wrap">{m.messageText}</p>
              <p className="text-xs text-subtle mt-1">{m.createdAt ? new Date(m.createdAt).toLocaleString('pt-BR') : new Date(Number(m.timestamp || Date.now())).toLocaleString('pt-BR')}</p>
              <div className="mt-2 flex justify-end">
                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => deleteMessageHistory(m.id)}>Excluir</Button>
              </div>
            </div>
          ))}
          {messageHistory.length === 0 && <p className="text-sm text-muted text-center py-6">Nenhuma mensagem no histórico.</p>}
        </div>
      </div>
    </Modal>
  )
  const withInstructorMessage = (content) => <>{content}{messageHistoryButton}{messageHistoryModal}{instructorMessageOverlay}</>
  // Confirmação de saída: botão Sair da prova, voltar do navegador ou link (AVA-12).
  const exitDialog = (
    <Modal
      open={exitConfirm || navigationBlocked}
      onClose={() => !leavingBusy && stayInExam()}
      title="Sair da prova agora?"
      description="Suas respostas serão salvas e a saída fica registrada para o professor."
      footer={<>
        <Button variant="ghost" onClick={stayInExam} disabled={leavingBusy}>Continuar na prova</Button>
        <Button onClick={leaveExam} loading={leavingBusy}>Salvar e sair</Button>
      </>}
    >
      {navigationBlocked && (
        <p className="text-sm text-text mb-2">{blockedActionRef.current === 'POP' ? 'Você usou o botão voltar do navegador.' : 'Você tentou abrir outra página do portal.'}</p>
      )}
      <p className="text-sm text-muted">A prova fica bloqueada até o professor liberar. Depois disso, você volta à mesma tentativa enquanto a aplicação estiver aberta e ainda houver tempo.</p>
    </Modal>
  )

  if (phase === 'loading') return withInstructorMessage(
    <Center>
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
      <p className="text-muted mt-3">Carregando prova...</p>
    </Center>
  )

  if (phase === 'error') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-danger-soft text-danger mb-3"><AlertTriangle size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Não foi possível abrir a prova</h2>
      <p className="text-sm text-muted mt-1 max-w-sm text-center">{fatal}</p>
      <Button className="mt-4" variant="secondary" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar</Button>
    </Center>
  )

  if (phase === 'exhausted') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-warning-soft text-warning mb-3"><ShieldAlert size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Tentativas esgotadas</h2>
      <p className="text-sm text-muted mt-1 max-w-sm text-center">Você já usou todas as {attemptLimit || cfg?.maxAttempts} tentativas desta prova. Procure o professor se acredita que houve um engano.</p>
      <Button className="mt-4" variant="secondary" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar às provas</Button>
    </Center>
  )

  // Tela final. Com dissertativa esperando o professor (P3-S2), a frase "As dissertativas
  // serão corrigidas." toma o lugar de "Sua nota será exibida depois da publicação": as
  // duas juntas diziam a mesma coisa duas vezes. O que aconteceu com a entrega (recolhida,
  // tempo esgotado) continua acima dela.
  const doneAwaitingCorrection = result?.awaitingCorrection === true
  const doneShowsGrade = result?.gradePublished === true && !doneAwaitingCorrection
  const doneGradeLater = doneAwaitingCorrection ? '' : 'Sua nota será exibida depois da publicação pelo professor.'
  const doneNotice = (result?.collectedByInstructor
    ? ['O professor recolheu a sua prova e entregou as respostas que já estavam salvas.', doneGradeLater]
    : result?.submittedByInstructor
      ? [result?.closedBySchedule
        ? 'A prova fechou no horário marcado e o que você havia respondido foi salvo e entregue.'
        : 'O professor encerrou a aplicação e salvou o que você havia respondido.']
      : result?.finalizedByServer
        ? ['O tempo acabou e as respostas salvas no servidor foram entregues automaticamente.', doneGradeLater]
        : [result?.auto ? 'O tempo acabou e suas respostas foram enviadas automaticamente.' : '', doneGradeLater]
  ).filter(Boolean).join(' ')

  if (phase === 'done') return withInstructorMessage(
    <Center>
      <div className="w-16 h-16 grid place-items-center rounded-full bg-success-soft text-success mb-3"><CheckCircle2 size={32} /></div>
      <h2 className="text-xl font-bold text-text">{result?.collectedByInstructor ? 'Prova recolhida pelo professor' : result?.submittedByInstructor ? 'Respostas salvas e entregues' : result?.finalizedByServer ? 'Tempo esgotado: prova entregue' : 'Prova enviada!'}</h2>
      {doneShowsGrade
        ? <p className="text-4xl font-bold text-text tabular-nums mt-3">{fmtGrade(result.score)}</p>
        : doneNotice && <p className="text-sm text-muted mt-3 max-w-sm text-center">{doneNotice}</p>}
      {doneAwaitingCorrection && (
        <p className="text-sm font-medium text-text mt-2 max-w-sm text-center" data-testid="awaiting-correction">Sua prova foi entregue. As dissertativas serão corrigidas.</p>
      )}
      {optionalNumber(result?.answeredCount) !== null && (
        <p className="text-sm text-text mt-2">{Number(result.answeredCount) === 1 ? '1 resposta registrada.' : `${Number(result.answeredCount)} respostas registradas.`}</p>
      )}
      {Number(result?.lateBySeconds) > 0 && (
        <p className="text-xs text-warning mt-1 max-w-sm text-center">O envio chegou {Number(result.lateBySeconds)} s depois do fim do tempo. O professor verá esse atraso.</p>
      )}
      <Button className="mt-5" onClick={() => nav('/aluno')}>Voltar ao início</Button>
    </Center>
  )

  if (phase === 'timeup') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-warning-soft text-warning mb-3"><Clock size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Tempo esgotado</h2>
      <p className="text-sm text-muted mt-1 max-w-sm text-center">Suas respostas foram registradas no fim do tempo e estão sendo enviadas. Não feche esta página.</p>
      <div className="mt-4 max-w-sm text-center" role="status" aria-live="polite">
        {timeupInfo?.failed ? (
          <>
            <p className="text-sm text-danger">{timeupInfo.message} As respostas salvas no servidor serão entregues automaticamente.</p>
            <Button className="mt-4" variant="secondary" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar às provas</Button>
          </>
        ) : timeupInfo?.retrying ? (
          <p className="text-sm text-warning">Sem conexão com o servidor. Nova tentativa de envio em {Math.max(1, Math.ceil(Number(timeupInfo.nextRetryMs || 0) / 1000))} s.</p>
        ) : (
          <p className="flex items-center justify-center gap-2 text-sm text-muted"><Loader2 className="w-4 h-4 animate-spin" /> Enviando respostas...</p>
        )}
      </div>
    </Center>
  )

  if (phase === 'token') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-primary-soft text-primary mb-3"><LockKeyhole size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Token de acesso</h2>
      <p className="text-sm text-muted mt-1 mb-4 text-center max-w-xs">Digite o token informado pelo instrutor para entrar na prova.</p>
      <div className="flex gap-2">
        <Input id="tok" value={tokenInput} maxLength={5} autoComplete="off" spellCheck={false} onChange={(e) => setTokenInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5))} placeholder="ABCDE" className="font-mono w-40 text-center tracking-[0.2em]" />
        <Button onClick={validateToken} disabled={tokenInput.length !== 5}>Validar</Button>
      </div>
      <Button className="mt-6" variant="ghost" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar às provas</Button>
    </Center>
  )

  if (phase === 'instructions') return withInstructorMessage(
    <Center>
      <Card className="w-full max-w-xl p-6">
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 grid place-items-center rounded-full bg-primary-soft text-primary shrink-0"><ShieldAlert size={24} /></div>
          <div>
            <h2 className="text-xl font-bold text-text">Instruções da prova</h2>
            {examTitle && <p className="mt-0.5 text-sm font-medium text-text">{examTitle}</p>}
            <p className="text-sm text-muted mt-1">{untimed ? 'Leia antes de iniciar. Esta prova não tem tempo limite: não há cronômetro.' : 'Leia antes de iniciar. O cronômetro só começa depois da sua confirmação.'}</p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border border-border p-3"><p className="text-xs text-subtle">Duração</p><p className="font-semibold text-text">{untimed ? 'Sem tempo limite' : `${cfg?.durationMinutes || '-'} min`}</p>{!untimed && extraMinutes > 0 && <p className="text-xs font-medium text-success">+{extraMinutes} min de tempo adicional</p>}</div>
          <div className="rounded-lg border border-border p-3"><p className="text-xs text-subtle">Cronômetro</p><p className="font-semibold text-text">{untimed ? 'Desligado' : cfg?.timerMode === 'per_attempt' ? 'Ao iniciar' : 'Coletivo'}</p></div>
          <div className="rounded-lg border border-border p-3" data-testid="attempts-info">
            {studentAttempts.limit
              ? <><p className="text-xs text-subtle">Tentativa</p><p className="font-semibold text-text">{Math.min(studentAttempts.used + 1, studentAttempts.limit)} de {studentAttempts.limit}</p></>
              : <><p className="text-xs text-subtle">Tentativas</p><p className="font-semibold text-text">Sem limite</p></>}
          </div>
        </div>
        {scheduleCloseLabel && (
          <p className="mt-3 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-text" data-testid="schedule-close-notice">
            Esta prova fecha sozinha em <strong>{scheduleCloseLabel}</strong>. Nesse horário, o que estiver salvo é entregue, mesmo que o seu tempo ainda não tenha acabado.
          </p>
        )}
        {startDeadlineLabel && (
          <p className="mt-3 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-text" data-testid="start-deadline">
            Você pode começar esta prova até <strong>{startDeadlineLabel}</strong>. Depois disso, só com o professor.
          </p>
        )}
        <ul className="mt-5 space-y-2 text-sm text-muted list-disc pl-5">
          <li>Suas respostas são salvas automaticamente durante a prova.</li>
          {noFullscreen
            ? <li>Este aparelho não permite <strong>tela cheia</strong>: a prova abre sem ela e o professor é avisado. Sair da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.</li>
            : <li>A prova roda em <strong>tela cheia</strong>. Sair da tela cheia, da aba ou da janela é registrado e bloqueia a prova até a liberação do professor.</li>}
          <li data-testid="keystroke-notice">{keystrokeNotice(cfg?.keystrokeMode, proctoringRetentionDays)}</li>
          <li data-testid="session-notice">{sessionPolicyNotice(cfg?.sessionPolicy)}</li>
          <li>Durante a prova, o menu do portal fica indisponível. Sair da prova (pelo botão Sair ou pelo voltar do navegador) pede confirmação, fica registrado para o professor e bloqueia a prova até a liberação dele.</li>
          <li>Depois de sair, você retorna à mesma tentativa, com as respostas salvas, enquanto houver tempo e a aplicação estiver aberta.</li>
          <li>Revise as respostas antes de confirmar o envio final.</li>
        </ul>
        <label className="mt-5 flex items-start gap-3 rounded-lg border border-border p-3 text-sm text-text cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={instructionsAccepted} onChange={(event) => setInstructionsAccepted(event.target.checked)} />
          <span>Li as instruções e estou pronto para iniciar esta tentativa.</span>
        </label>
        <div className="mt-5 flex justify-between gap-3">
          <Button variant="ghost" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar</Button>
          <Button icon={Play} disabled={!instructionsAccepted} onClick={startAttempt}>Iniciar prova</Button>
        </div>
      </Card>
    </Center>
  )

  if (phase === 'waiting') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-info-soft text-info mb-3"><Clock size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Sala de espera</h2>
      <p className="text-sm text-muted mt-1 text-center max-w-sm">A prova será liberada automaticamente quando o tempo terminar.</p>
      {waitingRemaining != null ? (
        <div className="mt-5 text-center">
          <p className="font-mono text-5xl font-bold tabular-nums text-text">{fmtTime(waitingRemaining)}</p>
          <p className="mt-2 text-xs uppercase tracking-wider text-subtle">tempo para liberação</p>
        </div>
      ) : (
        <Badge tone="info" className="mt-4">Aguardando o instrutor</Badge>
      )}
      <Button className="mt-6" variant="ghost" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Sair da sala</Button>
    </Center>
  )

  if (phase === 'not_started') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-info-soft text-info mb-3"><Clock size={26} /></div>
      <h2 className="text-lg font-semibold text-text">A prova ainda não começou</h2>
      {examTitle && <p className="mt-0.5 text-sm font-medium text-text text-center">{examTitle}</p>}
      <p className="text-sm text-muted mt-2 text-center max-w-sm">O professor preparou esta prova, mas ainda não iniciou a aplicação. Esta página abre a prova sozinha quando ela começar.</p>
      <div className="mt-4 flex items-center gap-2 text-info" role="status" aria-live="polite"><Loader2 className="w-4 h-4 animate-spin" /><span className="text-sm">Aguardando o professor iniciar...</span></div>
      <Button className="mt-6" variant="ghost" icon={ArrowLeft} onClick={() => nav('/aluno/provas')}>Voltar às provas</Button>
    </Center>
  )

  if (phase === 'server_paused') return withInstructorMessage(
    <Center>
      <div className="w-14 h-14 grid place-items-center rounded-full bg-warning-soft text-warning mb-3"><Clock size={26} /></div>
      <h2 className="text-lg font-semibold text-text">Aplicação pausada pelo professor</h2>
      <p className="text-sm text-muted mt-2 text-center max-w-sm">Suas respostas continuam salvas. Aguarde o professor retomar a aplicação.</p>
      <div className="mt-4 flex items-center gap-2 text-warning"><Loader2 className="w-4 h-4 animate-spin" /><span className="text-sm">Aguardando retomada...</span></div>
      <Button className="mt-6" variant="secondary" icon={ArrowLeft} onClick={leaveToExamList}>Sair e voltar depois</Button>
    </Center>
  )

  if (phase === 'paused') return withInstructorMessage(
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-bg/95 backdrop-blur-sm p-4">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 grid place-items-center rounded-full bg-danger-soft text-danger mb-4 mx-auto"><ShieldAlert size={32} /></div>
        <h2 className="text-xl font-bold text-text">Prova pausada</h2>
        {lockReason === 'session_replaced'
          ? <p className="text-sm text-muted mt-2">Esta prova foi aberta em outro aparelho com a sua conta. Por segurança, a prova foi pausada e o instrutor foi notificado.</p>
          : <p className="text-sm text-muted mt-2">Detectamos que você saiu da tela cheia, da aba ou da janela da prova. Por segurança, a prova foi pausada e o instrutor foi notificado.</p>}
        <p className="text-sm text-muted mt-2">Aguarde a liberação do instrutor para continuar. Suas respostas foram salvas.</p>
        <div className="mt-4 flex items-center justify-center gap-2 text-warning"><Loader2 className="w-4 h-4 animate-spin" /> <span className="text-sm">Aguardando liberação...</span></div>
        <Button className="mt-6" variant="secondary" icon={ArrowLeft} onClick={leaveToExamList}>Sair e voltar às provas</Button>
      </div>
    </div>
  )

  if (phase === 'active' && !isFullscreen && !noFullscreen) return withInstructorMessage(
    <div className="fixed inset-0 z-[9999] grid place-items-center bg-bg/95 backdrop-blur-sm p-4">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 grid place-items-center rounded-full bg-warning-soft text-warning mb-4 mx-auto"><ShieldAlert size={32} /></div>
        <h2 className="text-xl font-bold text-text">Tela cheia obrigatória</h2>
        <p className="text-sm text-muted mt-2">Esta prova roda em modo tela cheia por segurança. As questões só aparecem enquanto você estiver em tela cheia.</p>
        <Button className="mt-6" icon={Play} onClick={resumeFullscreen}>Voltar à tela cheia</Button>
        <div className="mt-4"><Button variant="ghost" icon={ArrowLeft} onClick={() => setExitConfirm(true)}>Sair da prova</Button></div>
      </div>
      {exitDialog}
    </div>
  )

  return (
    <div className="max-w-3xl mx-auto">
      {instructorMessageOverlay}
      {messageHistoryModal}
      <ConfirmDialog
        open={submitConfirm}
        onClose={() => setSubmitConfirm(false)}
        onConfirm={() => submit(false)}
        title="Enviar a prova?"
        description={`Você respondeu ${answeredCount} de ${questions.length} questões.${blankPositions.length && questions.length
          ? (blankPositions.length === 1 ? ` A questão ${blankPositions[0]} está em branco.` : ` As questões ${joinPositions(blankPositions)} estão em branco.`)
          : ''} Depois do envio esta tentativa será encerrada.`}
        confirmLabel="Enviar prova"
      />
      {exitDialog}
      <Modal
        open={!!reportQuestion}
        onClose={() => !reportBusy && setReportQuestion(null)}
        title={`Reportar problema na questão ${reportQuestion?.number || ''}`}
        description="A contestação aparecerá imediatamente no monitor do professor."
        footer={<>
          <Button variant="ghost" onClick={() => setReportQuestion(null)} disabled={reportBusy}>Cancelar</Button>
          <Button icon={Send} onClick={submitQuestionReport} loading={reportBusy}>Enviar para o professor</Button>
        </>}
      >
        <div className="space-y-4">
          <Select label="Qual é o problema?" value={reportForm.reason} onChange={(event) => setReportForm((current) => ({ ...current, reason: event.target.value }))}>
            <option value="sem_resposta_correta">Nenhuma resposta parece correta</option>
            <option value="duas_corretas">Há mais de uma resposta correta</option>
            <option value="enunciado_confuso">Enunciado confuso</option>
            <option value="erro_digitacao">Erro de digitação</option>
            <option value="outro">Outro</option>
          </Select>
          <Textarea
            label="Detalhe (opcional)"
            value={reportForm.text}
            maxLength={300}
            rows={4}
            onChange={(event) => setReportForm((current) => ({ ...current, text: event.target.value }))}
          />
          <p className="-mt-3 text-xs text-subtle">{reportForm.text.length}/300 caracteres</p>
        </div>
      </Modal>
      {/* Cabeçalho que cabe no celular e com zoom de 200% a 400% (UXA-03, ACS-16). Abaixo
          de 640 px: título e cronômetro na 1ª linha (o título encurta, o cronômetro fica
          inteiro); contagem e botões na 2ª, e os botões descem para uma 3ª linha quando não
          cabem ao lado da contagem (zoom de 200% num celular de 390 px = 195 px CSS). Sair
          e Mensagens viram só ícone e o Enviar fica sempre visível, dentro da tela. A partir
          de 640 px, título e contagem à esquerda, cronômetro e botões à direita. */}
      <div className="sticky top-0 z-10 -mx-4 md:-mx-6 px-3 sm:px-4 md:px-6 py-2 sm:py-3 bg-surface/95 backdrop-blur border-b border-border">
        <div className="flex flex-col gap-1 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-3 sm:gap-y-0">
          <div className="flex min-w-0 items-center gap-2 sm:contents">
            <div className="min-w-0 flex-1 sm:col-start-1 sm:row-start-1">
              <h1 className="truncate sm:whitespace-normal sm:line-clamp-2 text-sm sm:text-base font-bold text-text" title={examTitle || examKey.replace(/_/g, ' ')}>{examTitle || examKey.replace(/_/g, ' ')}</h1>
            </div>
            {remaining != null && (
              <div className={`shrink-0 whitespace-nowrap sm:col-start-2 sm:row-start-1 sm:row-span-2 sm:justify-self-end flex items-center gap-1 font-mono text-sm sm:text-base font-bold tabular-nums ${remaining < 60 ? 'text-danger' : 'text-text'}`} title="Tempo restante"><Clock size={16} aria-hidden="true" className="shrink-0" /> {fmtTime(remaining)}</div>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 sm:contents">
            <div className="min-w-0 flex-1 basis-24 sm:col-start-1 sm:row-start-2 flex flex-wrap items-baseline gap-x-2">
              <p className="text-xs text-subtle">{answeredCount}/{questions.length} respondidas</p>
              {scheduleCloseLabel && <p className="text-2xs font-medium text-warning" data-testid="schedule-close">Fecha em {scheduleCloseLabel}</p>}
              <p className={`text-2xs ${saveState.status === 'error' ? 'text-danger' : saveState.status === 'offline' || saveState.status === 'retrying' ? 'text-warning' : 'text-subtle'}`} aria-live="polite">
                {saveState.status === 'saving' && 'Salvando respostas...'}
                {saveState.status === 'saved' && `Salvo às ${saveState.at?.toLocaleTimeString('pt-BR')}`}
                {saveState.status === 'offline' && SAVE_OFFLINE_TEXT}
                {saveState.status === 'retrying' && SAVE_RETRYING_TEXT}
                {saveState.status === 'error' && 'Falha no último salvamento'}
              </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:col-start-3 sm:row-start-1 sm:row-span-2 sm:gap-2">
              <Button size="sm" variant="ghost" icon={ArrowLeft} className="!px-2 sm:!px-3" aria-label="Sair" title="Sair da prova" onClick={() => setExitConfirm(true)}><span className="hidden sm:inline">Sair</span></Button>
              <Button size="sm" variant="secondary" icon={History} className="!px-2 sm:!px-3" aria-label="Mensagens" title="Mensagens do professor" onClick={openMessageHistory}><span className="hidden sm:inline">Mensagens</span></Button>
              <Button size="sm" icon={Send} className="!gap-1.5 !px-2.5 sm:!gap-2 sm:!px-3" loading={submitting} onClick={() => setSubmitConfirm(true)}>Enviar</Button>
            </div>
          </div>
        </div>
        {noFullscreen && (
          <p className="mt-1 flex items-center gap-1 text-2xs text-subtle"><Info size={12} aria-hidden="true" className="shrink-0" /> Este aparelho não permite tela cheia. A prova segue normalmente e o professor foi avisado.</p>
        )}
      </div>

      <div className="py-5 space-y-4">
        {questions.map((q, i) => {
          const annulled = (cfg?.annulledQuestions || []).some((item) => Number(item.questionNumber) === Number(q.number))
          const pointsId = `questao-${q.number}-pontos`
          const textId = `questao-${q.number}-enunciado`
          return (
          <Card key={q.number} className={`p-5 max-[359px]:p-3 ${annulled ? 'border-warning/60 bg-warning-soft/10' : ''}`}>
            {/* Tela muito estreita (abaixo de 360 px, como o celular com zoom de 200%): o número
                e "Reportar" ficam na 1ª linha e o enunciado ganha a largura toda do cartão
                embaixo (ao lado do número sobravam ~60 px para o texto). */}
            <div className="flex items-start gap-2 mb-3 max-[359px]:flex-wrap">
              <span className="w-7 h-7 shrink-0 grid place-items-center rounded-md bg-primary-soft text-primary text-sm font-bold">{i + 1}</span>
              <div className="min-w-0 flex-1 max-[359px]:order-3 max-[359px]:basis-full">
                <div className="mb-1 flex flex-wrap items-center gap-2">
                  {/* Pontos da questão (P3-S2): o campo da resposta aponta para cá (aria-describedby). */}
                  <span id={pointsId} className="text-xs font-medium text-subtle">{formatQuestionPoints(q.points)}</span>
                  {q.isAdditional && <Badge tone="info">Questão adicional</Badge>}
                  {annulled && <Badge tone="warning">Questão anulada</Badge>}
                </div>
                {/* Enunciado em Markdown (imagem, tabela, código e quebra de linha, UXA-12); o
                    link vira texto para o toque não levar o aluno para fora da prova. */}
                <QuestionMarkdown id={textId} text={q.text} links={false} className="text-text font-medium" />
              </div>
              <Button
                size="sm"
                variant="ghost"
                icon={AlertTriangle}
                className={`shrink-0 px-2 sm:px-3 max-[359px]:order-2 max-[359px]:ml-auto ${reportedQuestions.has(Number(q.number)) ? 'text-warning' : 'text-subtle'}`}
                aria-label={reportedQuestions.has(Number(q.number)) ? 'Problema já reportado nesta questão' : 'Reportar problema nesta questão'}
                title={reportedQuestions.has(Number(q.number)) ? 'Problema reportado' : 'Reportar problema'}
                onClick={() => openQuestionReport(q)}
              >
                <span className="hidden sm:inline">{reportedQuestions.has(Number(q.number)) ? 'Reportada' : 'Reportar'}</span>
              </Button>
            </div>
            {/* Abaixo de 360 px as respostas usam a largura toda do cartão. */}
            <div className="space-y-2 pl-9 max-[359px]:pl-0" data-exam-answer="">
              {/* O aluno vê a letra da posição (A, B, C... nesta versão) e a resposta guarda o
                  identificador da alternativa; a letra original nunca chega aqui (AVA-05).
                  Cada tipo tem o seu campo (QuestionAnswer.jsx). */}
              <QuestionAnswer
                question={q}
                value={answers[q.number]}
                onChange={(value) => setAnswer(q.number, value)}
                disabled={(remaining != null && remaining <= 0) || annulled}
                describedBy={`${textId} ${pointsId}`}
              />
            </div>
          </Card>
          )
        })}
        {questions.length === 0 && <Card className="p-8 text-center text-muted">As questões aparecerão quando a prova iniciar.</Card>}
      </div>

      <div className="flex justify-end" style={{ paddingBottom: `calc(2rem + var(${TOAST_STACK_VAR}, 0px))` }}>{/* rola acima do erro aberto (C1) */}
        <Button icon={Send} loading={submitting} onClick={() => setSubmitConfirm(true)}>Enviar prova ({answeredCount}/{questions.length})</Button>
      </div>
    </div>
  )
}

function Center({ children }) {
  return <div className="min-h-[70vh] flex flex-col items-center justify-center">{children}</div>
}
