import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom'
import { hasActiveSession } from '../lib/api'

// Guarda de saída única para texto não salvo (fase 4, AG4; contrato M-GUARDA do plano, que
// junta o useLeaveGuard do G3 e o useUnsavedChangesGuard do G4). Quem tem formulário ou
// texto longo usa só este hook com o <UnsavedChangesDialog/>; nada de beforeunload próprio.
//
// const guard = useUnsavedChangesGuard({ when, message, onSave, saveFirst, onDiscard })
// <UnsavedChangesDialog {...guard} title="Você tem anotações não salvas" />
//
// - when: há algo que se perderia ao sair. Enquanto for true, sair da tela pelo portal
//   (menu, link, voltar do navegador, outro endereço da mesma tela, como trocar de unidade)
//   passa por aqui, e recarregar ou fechar a aba mostra a caixa do navegador (beforeunload).
//   Só a mudança de #âncora não conta.
// - message: o texto do diálogo (há um padrão).
// - onSave(): grava o que falta e devolve true (ou uma promessa de true) quando deu certo.
//   Com ele, o diálogo ganha "Salvar e sair".
// - saveFirst: com onSave, a saída tenta gravar antes de perguntar (salvamento automático:
//   o Caderno). Deu certo, a saída segue sem diálogo; se demorar mais que
//   SAVE_FIRST_DIALOG_MS, o diálogo aparece mostrando que está salvando; se falhar, o
//   diálogo aparece com o erro e as três escolhas.
// - onDiscard(): opcional; roda quando o aluno escolhe "Sair sem salvar", logo antes de a
//   saída seguir. Quem salva sozinho (useAutosave) passa o discard, para o texto pendente
//   não ir com keepalive quando a tela sair (o botão diz "sem salvar").
// - sameScreen(atual, próximo): opcional; devolve true quando a mudança de endereço não
//   sai da tela (no leitor: tirar o destaque da busca muda o ?busca= e continua na mesma
//   unidade). Essas mudanças passam sem gravar nem perguntar.
// - "Sair" (encerrar a sessão): o portal chama afterUnsavedChangesCheck(sair) antes de
//   encerrar, e a guarda faz o mesmo que numa saída pelo menu (grava antes; se não der,
//   pergunta), com a sessão ainda aberta. Dois cliques no "Sair" enquanto a gravação
//   está no ar rodam o sair uma vez só. Sessão já encerrada (sessão revogada, o tempo
//   acabou): a ida ao login passa sem perguntar, como na prova online (não há mais como
//   gravar).
// - Saídas que não mudam o endereço sozinhas ("Sair" e "Trocar curso ou turma" do topo do
//   painel e do portal): o logout() e o clearActiveWorkspace() do AuthProvider também
//   consultam esta guarda (hasUnsavedChanges + afterUnsavedChangesCheck), depois da
//   guarda antiga do A18 (setLeaveGuard, Corrigir provas). O que o sair liberado faz
//   (encerrar a sessão, limpar a turma, ir para outra tela) passa sem perguntar de novo.
//
// Devolve o estado do diálogo: { open, saving, error, message, canSave, stay, leave,
// saveAndLeave, blocked }. Fora de um roteador de dados (createBrowserRouter; nos testes,
// MemoryRouter) não há useBlocker: só o beforeunload e o afterUnsavedChangesCheck valem.
export const UNSAVED_DEFAULT_MESSAGE = 'Se sair agora, o que você escreveu e ainda não foi salvo pode se perder.'
export const SAVE_FIRST_DIALOG_MS = 400
export const SAVE_FAILED_MESSAGE = 'Não foi possível salvar. Confira a conexão e tente de novo.'

const NO_BLOCKER = Object.freeze({ state: 'unblocked', proceed: undefined, reset: undefined, location: undefined })

// Guardas com algo pendente agora (when true), na ordem em que ficaram pendentes. Cada uma
// guarda a função que pede a saída (promessa de true = pode sair).
const pendingGuards = new Set()
// Saída pelo "Sair" em andamento (grava ou pergunta): outro pedido enquanto ela não acaba
// espera a mesma, sem encadear um segundo sair.
let exitInFlight = null
// Saída já liberada pelas guardas, com o action rodando agora. O action pode consultar a
// guarda de novo (o "Sair" do portal chama o logout() do AuthProvider, que também
// consulta) e navegar (a troca de turma do aluno vai a /aluno com o texto ainda
// pendente, depois de "Sair sem salvar"): as duas coisas passam sem abrir o diálogo outra
// vez (F0 da fase 4, contrato M-GUARDA).
let approvedExit = 0

function runApproved(action) {
  approvedExit += 1
  try {
    action()
  } finally {
    approvedExit -= 1
  }
}

// Há texto pendente que uma saída fora do roteador (logout, troca de turma) precisa
// consultar? Durante uma saída já liberada, não.
export function hasUnsavedChanges() {
  return pendingGuards.size > 0 && approvedExit === 0
}

// Sair do portal sem perder o que não foi salvo (fase 4, AG4; UXA-18): antes o "Sair" logo
// depois de digitar no Caderno encerrava a sessão e o texto se perdia sem aviso. Sem nada
// pendente, action roda na hora; com algo pendente, cada guarda grava antes (ou pergunta, se
// não der) e action só roda quando todas deixarem. "Continuar aqui" cancela. Devolve uma
// promessa de true quando action rodou. Chamado de novo antes de a saída acabar (dois
// cliques no "Sair" com a gravação no ar), devolve a mesma promessa e não roda o segundo
// action (antes o logout ia duas vezes).
export function afterUnsavedChangesCheck(action) {
  if (approvedExit) {
    action()
    return Promise.resolve(true)
  }
  if (exitInFlight) return exitInFlight
  if (!pendingGuards.size) {
    runApproved(action)
    return Promise.resolve(true)
  }
  const requests = Array.from(pendingGuards)
  const run = requests
    .reduce((chain, request) => chain.then((ok) => (ok ? request() : false)), Promise.resolve(true))
    .then((ok) => {
      exitInFlight = null
      if (ok) runApproved(action)
      return ok
    }, (error) => {
      exitInFlight = null
      throw error
    })
  exitInFlight = run
  return run
}

function useOptionalBlocker(shouldBlock) {
  // O contexto do roteador não muda durante a vida do componente: a chamada condicional
  // do useBlocker é sempre a mesma em todas as renderizações.
  const dataRouter = useContext(UNSAFE_DataRouterContext)
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return dataRouter ? useBlocker(shouldBlock) : NO_BLOCKER
}

export function useUnsavedChangesGuard({ when = false, message = UNSAVED_DEFAULT_MESSAGE, onSave, saveFirst = false, sameScreen, onDiscard } = {}) {
  const whenRef = useRef(!!when)
  whenRef.current = !!when
  const onSaveRef = useRef(onSave)
  onSaveRef.current = onSave
  const sameScreenRef = useRef(sameScreen)
  sameScreenRef.current = sameScreen
  const onDiscardRef = useRef(onDiscard)
  onDiscardRef.current = onDiscard
  const [saving, setSaving] = useState(false)
  const [showDialog, setShowDialog] = useState(false)
  const [error, setError] = useState('')
  const handledRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])

  const shouldBlock = useCallback(({ currentLocation, nextLocation }) => {
    if (!whenRef.current) return false
    if (approvedExit) return false
    if (currentLocation.pathname === nextLocation.pathname && currentLocation.search === nextLocation.search) return false
    if (typeof sameScreenRef.current === 'function' && sameScreenRef.current(currentLocation, nextLocation)) return false
    if (!hasActiveSession()) return false
    return true
  }, [])
  const blocker = useOptionalBlocker(shouldBlock)
  const blockerRef = useRef(blocker)
  blockerRef.current = blocker
  // Saída pedida pelo "Sair" (afterUnsavedChangesCheck), fora do roteador: resolve com true
  // (pode sair) ou false (o aluno ficou).
  const [requested, setRequested] = useState(false)
  const requestRef = useRef(null)
  const blocked = blocker.state === 'blocked' || requested
  const isBlocked = useCallback(() => blockerRef.current.state === 'blocked' || !!requestRef.current, [])
  const settleRequest = useCallback((ok) => {
    const current = requestRef.current
    if (!current) return false
    requestRef.current = null
    if (mountedRef.current) setRequested(false)
    current.resolve(ok)
    return true
  }, [])
  const requestLeave = useCallback(() => {
    if (!whenRef.current || !hasActiveSession()) return Promise.resolve(true)
    if (requestRef.current) return requestRef.current.promise
    let resolve
    const promise = new Promise((done) => { resolve = done })
    requestRef.current = { promise, resolve }
    setRequested(true)
    return promise
  }, [])
  useEffect(() => {
    if (!when) return undefined
    pendingGuards.add(requestLeave)
    return () => { pendingGuards.delete(requestLeave) }
  }, [when, requestLeave])
  // Saiu da tela com o pedido no ar: o que ficou pendente já foi com keepalive (useAutosave).
  useEffect(() => () => { settleRequest(true) }, [settleRequest])

  // Recarregar, fechar a aba ou ir para outro endereço digitado: a caixa do navegador.
  useEffect(() => {
    if (!when || typeof window === 'undefined') return undefined
    const onBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
      return ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [when])

  const proceed = useCallback(() => {
    if (settleRequest(true)) return
    const current = blockerRef.current
    if (current.state === 'blocked' && typeof current.proceed === 'function') current.proceed()
  }, [settleRequest])

  // Grava e, se deu certo, deixa a saída seguir. Uma gravação por vez: pedir de novo
  // enquanto ela roda espera a mesma.
  const savePromiseRef = useRef(null)
  const dialogTimerRef = useRef(null)
  const runSave = useCallback(() => {
    if (savePromiseRef.current) return savePromiseRef.current
    const save = onSaveRef.current
    if (typeof save !== 'function') return Promise.resolve(false)
    setSaving(true)
    setError('')
    const promise = (async () => {
      let ok = false
      let failure = ''
      try {
        ok = (await save()) !== false
        if (!ok) failure = SAVE_FAILED_MESSAGE
      } catch (err) {
        failure = (err && err.message) || SAVE_FAILED_MESSAGE
      }
      savePromiseRef.current = null
      clearTimeout(dialogTimerRef.current)
      if (!mountedRef.current) return ok
      setSaving(false)
      if (ok) proceed()
      else if (isBlocked()) { setError(failure); setShowDialog(true) }
      return ok
    })()
    savePromiseRef.current = promise
    return promise
  }, [proceed, isBlocked])

  // Saída bloqueada: com saveFirst, grava antes e só pergunta se demorar ou falhar.
  useEffect(() => {
    if (!blocked) {
      handledRef.current = false
      clearTimeout(dialogTimerRef.current)
      setShowDialog(false)
      setError('')
      return
    }
    if (handledRef.current) return
    handledRef.current = true
    if (!saveFirst || typeof onSaveRef.current !== 'function') {
      setShowDialog(true)
      return
    }
    clearTimeout(dialogTimerRef.current)
    dialogTimerRef.current = setTimeout(() => { if (mountedRef.current) setShowDialog(true) }, SAVE_FIRST_DIALOG_MS)
    runSave()
  }, [blocked, saveFirst, runSave])
  useEffect(() => () => clearTimeout(dialogTimerRef.current), [])

  // Tudo ficou salvo com o diálogo aberto (o salvamento automático terminou): a saída segue.
  useEffect(() => {
    if (blocked && !when && !savePromiseRef.current) proceed()
  }, [blocked, when, proceed])

  // "Continuar aqui" e "Sair sem salvar" valem também com a gravação no ar (a Wi-Fi pode
  // demorar até o prazo do pedido): a gravação continua e, se terminar depois, não muda
  // de tela sozinha.
  const stay = useCallback(() => {
    if (settleRequest(false)) return
    const current = blockerRef.current
    if (current.state === 'blocked' && typeof current.reset === 'function') current.reset()
  }, [settleRequest])

  // "Sair sem salvar": avisa quem salva sozinho (onDiscard) e deixa a saída seguir.
  const leave = useCallback(() => {
    if (typeof onDiscardRef.current === 'function') onDiscardRef.current()
    proceed()
  }, [proceed])

  const saveAndLeave = useCallback(() => runSave(), [runSave])

  return {
    open: blocked && showDialog,
    blocked,
    saving,
    error,
    message,
    canSave: typeof onSave === 'function',
    stay,
    leave,
    saveAndLeave,
  }
}

export default useUnsavedChangesGuard
