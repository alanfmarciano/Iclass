import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom'
import { hasActiveSession } from '../lib/api'

// Guarda de saída única para texto não salvo (fase 4, AG4; contrato M-GUARDA do plano, que
// junta o useLeaveGuard do G3 e o useUnsavedChangesGuard do G4). Quem tem formulário ou
// texto longo usa só este hook com o <UnsavedChangesDialog/>; nada de beforeunload próprio.
//
// const guard = useUnsavedChangesGuard({ when, message, onSave, saveFirst })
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
// - Sessão encerrada (Sair, sessão revogada): a ida ao login passa sem perguntar, como na
//   prova online (não há mais como gravar).
//
// Devolve o estado do diálogo: { open, saving, error, message, canSave, stay, leave,
// saveAndLeave, blocked }. Fora de um roteador de dados (createBrowserRouter; nos testes,
// MemoryRouter) não há useBlocker: só o beforeunload vale.
export const UNSAVED_DEFAULT_MESSAGE = 'Se sair agora, o que você escreveu e ainda não foi salvo pode se perder.'
export const SAVE_FIRST_DIALOG_MS = 400
export const SAVE_FAILED_MESSAGE = 'Não foi possível salvar. Confira a conexão e tente de novo.'

const NO_BLOCKER = Object.freeze({ state: 'unblocked', proceed: undefined, reset: undefined, location: undefined })

function useOptionalBlocker(shouldBlock) {
  // O contexto do roteador não muda durante a vida do componente: a chamada condicional
  // do useBlocker é sempre a mesma em todas as renderizações.
  const dataRouter = useContext(UNSAFE_DataRouterContext)
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return dataRouter ? useBlocker(shouldBlock) : NO_BLOCKER
}

export function useUnsavedChangesGuard({ when = false, message = UNSAVED_DEFAULT_MESSAGE, onSave, saveFirst = false } = {}) {
  const whenRef = useRef(!!when)
  whenRef.current = !!when
  const onSaveRef = useRef(onSave)
  onSaveRef.current = onSave
  const [saving, setSaving] = useState(false)
  const [showDialog, setShowDialog] = useState(false)
  const [error, setError] = useState('')
  const handledRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false } }, [])

  const shouldBlock = useCallback(({ currentLocation, nextLocation }) => {
    if (!whenRef.current) return false
    if (currentLocation.pathname === nextLocation.pathname && currentLocation.search === nextLocation.search) return false
    if (!hasActiveSession()) return false
    return true
  }, [])
  const blocker = useOptionalBlocker(shouldBlock)
  const blockerRef = useRef(blocker)
  blockerRef.current = blocker
  const blocked = blocker.state === 'blocked'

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
    const current = blockerRef.current
    if (current.state === 'blocked' && typeof current.proceed === 'function') current.proceed()
  }, [])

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
      else if (blockerRef.current.state === 'blocked') { setError(failure); setShowDialog(true) }
      return ok
    })()
    savePromiseRef.current = promise
    return promise
  }, [proceed])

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
    const current = blockerRef.current
    if (current.state === 'blocked' && typeof current.reset === 'function') current.reset()
  }, [])

  const leave = useCallback(() => { proceed() }, [proceed])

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
