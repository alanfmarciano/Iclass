import { useCallback, useEffect, useRef, useState } from 'react'
import { AUTOSAVE_TIMEOUT_MS } from '../lib/requestTimeouts'

// Salvamento automático de texto longo (fase 4, AG4; contrato C-G3-3 e M-GUARDA do plano;
// UXA-18). O Caderno e o caderno da unidade gravavam só pelo botão "Salvar", e trocar de
// menu, de unidade ou fechar a aba descartava o que o aluno escreveu.
//
// useAutosave({ value, saveKey, save, delayMs = 1500, enabled = true })
//   => { status, savedAt, error, pendente, flush, retry, discard }
//
// - value: o texto na tela. saveKey: a chave em que ele é gravado (a unidade). A chave é
//   presa no momento da digitação: o texto digitado na unidade A vai para A mesmo que a
//   tela já tenha trocado para B (as duas ficam na fila, cada uma com a sua chave).
// - save(valor, chave, { keepalive }): grava no servidor e devolve uma promessa. Com
//   keepalive a página pode estar indo embora (aba escondida, fechada ou trocada); quem
//   grava escolhe as opções do pedido com autosaveRequestOptions.
// - enabled: false enquanto o texto ainda não veio do servidor e na pré-visualização como
//   aluno. Com enabled false nenhuma alteração entra na fila (na prévia nada é gravado), e
//   o valor que chega é tomado como o que já está no servidor (carregar a nota não conta
//   como alteração). O que já estava na fila (de outra chave) continua indo.
// - status: 'salvo' (nada pendente), 'alterado' (esperando a pausa de delayMs na
//   digitação), 'salvando' ou 'erro' (a última tentativa falhou; o texto continua na tela).
//   savedAt: hora (ms) da última gravação confirmada. error: o erro da última tentativa.
//   pendente: há texto que o servidor ainda não confirmou (status diferente de 'salvo').
// - flush(): grava já o que está pendente e devolve uma promessa de true (tudo gravado) ou
//   false. retry(): o "Tentar de novo" do SaveStatus.
// - discard(): o "Sair sem salvar" do UnsavedChangesDialog (a guarda chama pelo onDiscard).
//   O texto pendente deixa de ir sozinho: nem na pausa, nem na nova tentativa, nem com
//   keepalive quando a tela sai. Uma gravação que já estava no ar não tem como voltar. Se o
//   aluno ficar e digitar de novo, o texto novo volta a ser gravado normalmente.
//
// Sozinho, o hook também grava com keepalive quando a aba fica escondida (o celular troca
// de aplicativo, o aluno fecha a aba) e quando o componente sai da tela, e tenta de novo a
// cada AUTOSAVE_RETRY_MS depois de uma falha de conexão (servidor reiniciando, Wi-Fi
// caindo). Recusa do servidor (texto acima do teto, sessão encerrada) não é tentada de novo
// sozinha: fica o erro na tela e o botão. Nenhum texto vai para o localStorage (o Caderno
// fica só no servidor, contrato M-GUARDA).
export const AUTOSAVE_DELAY_MS = 1500
export const AUTOSAVE_RETRY_MS = 10000
// O navegador recusa pedido keepalive com corpo acima de 64 KB (somando os que estão no
// ar). Acima deste tamanho a gravação vai como pedido comum, que pode não terminar se a
// página fechar, mas termina quando a aba só ficou escondida.
export const KEEPALIVE_MAX_BYTES = 60000

function byteLength(text) {
  try {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length
  } catch {}
  return String(text).length * 3
}

// Opções do api.post de quem grava: keepalive quando pedido e o corpo cabe; senão o prazo
// do salvamento automático (sem ele, o pedido do aluno não tem prazo e o "Salvando…"
// ficaria girando sem fim com a Wi-Fi caída).
export function autosaveRequestOptions(body, { keepalive = false } = {}) {
  if (keepalive) {
    let size = Infinity
    try { size = byteLength(JSON.stringify(body)) } catch {}
    if (size <= KEEPALIVE_MAX_BYTES) return { keepalive: true }
  }
  return { timeoutMs: AUTOSAVE_TIMEOUT_MS }
}

// Falha passageira (sem resposta, tempo-limite, 503 de gravação): vale tentar de novo sozinho.
export function isTransientSaveError(error) {
  if (!error) return false
  return error.status === 0 || error.network === true || error.timeout === true || error.retryable === true || Number(error.status) >= 500
}

export function useAutosave({ value, saveKey = '', save, delayMs = AUTOSAVE_DELAY_MS, enabled = true } = {}) {
  const key = String(saveKey ?? '')
  const text = typeof value === 'string' ? value : String(value ?? '')
  const [view, setView] = useState({ status: 'salvo', savedAt: null, error: null })
  // Texto que o servidor ainda não confirmou, por chave (a da digitação).
  const pendingRef = useRef(new Map())
  // O que o servidor tem da chave atual (o texto carregado ou o último gravado).
  const confirmedRef = useRef({ key, value: text })
  // O que está na tela agora (para conferir depois de cada gravação).
  const latestRef = useRef({ key, value: text })
  const runningRef = useRef(null)
  // Textos que o aluno escolheu não gravar ("Sair sem salvar"), por chave.
  const discardedRef = useRef(new Map())
  const againRef = useRef(false)
  const errorRef = useRef(null)
  const savedAtRef = useRef(null)
  const timerRef = useRef(null)
  const retryTimerRef = useRef(null)
  const mountedRef = useRef(true)
  const saveRef = useRef(save)
  const delayRef = useRef(delayMs)
  saveRef.current = save
  delayRef.current = delayMs
  latestRef.current = { key, value: text }

  const refresh = useCallback(() => {
    if (!mountedRef.current) return
    const pending = pendingRef.current.size > 0
    const status = runningRef.current ? 'salvando' : pending && errorRef.current ? 'erro' : pending ? 'alterado' : 'salvo'
    const error = pending ? errorRef.current : null
    setView((prev) => (prev.status === status && prev.savedAt === savedAtRef.current && prev.error === error ? prev : { status, savedAt: savedAtRef.current, error }))
  }, [])

  // Gravação confirmada: tira da fila (se ninguém digitou mais nada nessa chave) e confere
  // se a tela ainda mostra outra coisa (o aluno voltou o texto ao que era durante a
  // gravação, ou uma gravação mais velha chegou depois de uma mais nova).
  const confirm = useCallback((saveKeyDone, savedValue) => {
    if (pendingRef.current.get(saveKeyDone) === savedValue) pendingRef.current.delete(saveKeyDone)
    if (confirmedRef.current.key === saveKeyDone) confirmedRef.current = { key: saveKeyDone, value: savedValue }
    const latest = latestRef.current
    if (latest.key === saveKeyDone && latest.value !== savedValue && !pendingRef.current.has(saveKeyDone)) {
      pendingRef.current.set(saveKeyDone, latest.value)
    }
    errorRef.current = null
    savedAtRef.current = Date.now()
  }, [])

  // Falha de conexão: tenta de novo sozinho daqui a AUTOSAVE_RETRY_MS.
  const runSavesRef = useRef(null)
  const scheduleRetry = useCallback((error) => {
    clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
    if (!isTransientSaveError(error) || !mountedRef.current) return
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null
      if (runSavesRef.current) runSavesRef.current()
    }, AUTOSAVE_RETRY_MS)
  }, [])

  // Sobrou texto na fila depois de uma gravação: grava na próxima pausa.
  const scheduleNext = useCallback(() => {
    if (!pendingRef.current.size || timerRef.current || !mountedRef.current) return
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (runSavesRef.current) runSavesRef.current()
    }, delayRef.current)
  }, [])

  // Grava a fila, uma chave por vez. Uma gravação por vez: se outra for pedida enquanto
  // esta roda, ela roda de novo no fim (com o texto mais novo).
  const runSaves = useCallback(() => {
    clearTimeout(timerRef.current)
    timerRef.current = null
    if (runningRef.current) {
      againRef.current = true
      return runningRef.current
    }
    if (pendingRef.current.size === 0 || typeof saveRef.current !== 'function') {
      return Promise.resolve(pendingRef.current.size === 0)
    }
    clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
    const run = (async () => {
      let failure = null
      for (const [saveKeyNow, saveValue] of Array.from(pendingRef.current.entries())) {
        try {
          await saveRef.current(saveValue, saveKeyNow, { keepalive: false })
          confirm(saveKeyNow, saveValue)
        } catch (error) {
          failure = error || new Error('Não foi possível salvar.')
          break
        }
      }
      if (failure) errorRef.current = failure
      return failure
    })()
    const tracked = run.then((failure) => {
      runningRef.current = null
      const again = againRef.current
      againRef.current = false
      if (failure) {
        scheduleRetry(failure)
        refresh()
        return false
      }
      if (again && pendingRef.current.size) {
        // Pedido no meio da gravação (flush, troca de unidade): grava o resto já.
        refresh()
        return runSaves()
      }
      // O aluno continuou digitando durante a gravação: espera a próxima pausa.
      scheduleNext()
      refresh()
      return pendingRef.current.size === 0
    })
    runningRef.current = tracked
    refresh()
    return tracked
  }, [confirm, refresh, scheduleRetry, scheduleNext])
  runSavesRef.current = runSaves

  // Página indo embora ou aba escondida: manda o que está pendente com keepalive, sem
  // esperar a gravação em andamento (que o navegador pode cortar). Repetir o mesmo texto
  // não estraga nada; a gravação mais velha que chegar depois é corrigida pelo confirm.
  const sendKeepalive = useCallback(() => {
    if (typeof saveRef.current !== 'function') return
    clearTimeout(timerRef.current)
    timerRef.current = null
    for (const [saveKeyNow, saveValue] of Array.from(pendingRef.current.entries())) {
      if (discardedRef.current.get(saveKeyNow) === saveValue) continue
      let request
      try { request = Promise.resolve(saveRef.current(saveValue, saveKeyNow, { keepalive: true })) } catch (error) { request = Promise.reject(error) }
      request.then(() => {
        confirm(saveKeyNow, saveValue)
        // A tela mudou enquanto o keepalive ia (a aba voltou e o aluno digitou): grava na pausa.
        if (!runningRef.current) scheduleNext()
        refresh()
      }).catch((error) => {
        if (!mountedRef.current) return
        errorRef.current = error || new Error('Não foi possível salvar.')
        scheduleRetry(errorRef.current)
        refresh()
      })
    }
  }, [confirm, refresh, scheduleRetry, scheduleNext])

  // Cada mudança do texto, da chave ou do enabled.
  const wasEnabledRef = useRef(enabled)
  useEffect(() => {
    const justEnabled = enabled && !wasEnabledRef.current
    wasEnabledRef.current = enabled
    const keyChanged = confirmedRef.current.key !== key
    if (!enabled || justEnabled || keyChanged) {
      // Texto carregado (ou na prévia): é o que o servidor tem. O texto que chega junto
      // com o enabled (a leitura terminou) também, e o da chave nova quando a chave muda
      // com o componente na tela. O pendente da chave anterior vai já, com a chave dele.
      confirmedRef.current = { key, value: text }
      if (keyChanged && pendingRef.current.size) runSaves()
      else if (keyChanged) refresh()
      return
    }
    if (text === confirmedRef.current.value && !runningRef.current) {
      if (pendingRef.current.delete(key)) {
        if (pendingRef.current.size === 0) { clearTimeout(timerRef.current); timerRef.current = null }
        refresh()
      }
      return
    }
    if (pendingRef.current.get(key) === text) return
    pendingRef.current.set(key, text)
    discardedRef.current.delete(key)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => { timerRef.current = null; runSaves() }, delayRef.current)
    refresh()
  }, [text, key, enabled, runSaves, refresh])

  // Aba escondida (troca de aplicativo no celular, outra aba, tela bloqueada) e página
  // fechando: grava com keepalive.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined
    const onVisibility = () => { if (document.visibilityState === 'hidden' && pendingRef.current.size) sendKeepalive() }
    const onPageHide = () => { if (pendingRef.current.size) sendKeepalive() }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [sendKeepalive])

  // Saiu da tela (outro menu, outra unidade): o que ficou pendente vai com keepalive.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimeout(timerRef.current)
      clearTimeout(retryTimerRef.current)
      timerRef.current = null
      retryTimerRef.current = null
      if (pendingRef.current.size) sendKeepalive()
    }
  }, [sendKeepalive])

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current)
    timerRef.current = null
    if (runningRef.current) await runningRef.current
    if (pendingRef.current.size === 0) return true
    return runSaves()
  }, [runSaves])

  const retry = useCallback(() => {
    errorRef.current = null
    refresh()
    return runSaves()
  }, [refresh, runSaves])

  // "Sair sem salvar": para a pausa e a nova tentativa e marca o que está pendente para
  // não ir com keepalive quando a tela sair logo em seguida (antes ia, e o texto que o
  // aluno disse não querer era gravado se a rede tivesse voltado).
  const discard = useCallback(() => {
    clearTimeout(timerRef.current)
    clearTimeout(retryTimerRef.current)
    timerRef.current = null
    retryTimerRef.current = null
    discardedRef.current = new Map(pendingRef.current)
  }, [])

  return { status: view.status, savedAt: view.savedAt, error: view.error, pendente: view.status !== 'salvo', flush, retry, discard }
}
