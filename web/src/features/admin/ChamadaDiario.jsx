import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, BookOpen, Check, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Textarea } from '../../components/ui/Textarea'
import { api, currentAccountEmail } from '../../lib/api'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'

// ---------------------------------------------------------------------------
// Conteúdo das aulas na Chamada: o diário de classe do dia (fase 3, B11 / P4-S7, FUN-09).
// Um cartão por aula da grade do dia (e as aulas já escritas que saíram da grade), com
// "Conteúdo ministrado" e "Atividade" (opcional). Salva sozinho como a chamada: 2 s depois
// da última tecla, só as aulas que mudaram, com a versão que leu (GET e POST
// /api/admin/attendance/diary). Outra aba ou outra pessoa gravou antes: o servidor
// responde 409 diary_changed com o diário de agora, e a tela pergunta o que fazer (ver a
// versão salva, ou gravar o texto daqui por cima). Só consulta (Coordenação) e turma
// encerrada: os campos ficam travados. Dia sem aula no calendário (feriado, fora do
// período letivo): o bloco só aparece na chamada feita "mesmo assim" (reposição), e os
// pedidos levam mesmoAssim para o servidor usar a grade da semana.
//
// Cada data (curso + turma + data) tem a sua "sessão" de edição: versão lida, textos e
// aulas por salvar. Trocar de data ou de turma, ou sair da Chamada (a Chamada desmonta
// este bloco enquanto carrega), não joga fora o que ficou por salvar: a sessão daquela
// data segue sozinha, encadeia a gravação pendente depois da que está em curso e, se a
// gravação falhar (rede, outra aba gravou antes), guarda o texto até a data ser aberta de
// novo, quando ele volta para os campos com um aviso. Enquanto isso, o bloco de qualquer
// outra data lista os dias com texto guardado e oferece "Tentar salvar agora". Abrir de
// novo uma data que ainda está gravando espera a gravação terminar antes de ler.
// Fechar ou recarregar a aba com texto por salvar (na data da tela, numa gravação em
// curso ou guardado de uma data que já saiu da tela, mesmo depois de sair da Chamada): o
// navegador pergunta antes, e o texto vai num pedido que sobrevive à saída da página
// (keepalive). O aviso do navegador é do módulo, não do bloco: ele continua valendo
// depois que a Chamada sai da tela.
//
// O texto guardado é da conta que o escreveu (B11, rodada de pendências): o "Sair" do
// painel não recarrega a aba, e antes a conta que entrasse depois via o aviso, gravava o
// texto em nome dela com "Tentar salvar agora" e até sem clicar, no keepalive da saída da
// página. Agora cada sessão e cada texto guardado levam o e-mail da conta, e o aviso, o
// "Tentar salvar", a volta para os campos, a pergunta do navegador e o keepalive só valem
// para a conta que está na aba; uma gravação encadeada não sai com a sessão de outra conta.
// Se a mesma conta entrar de novo nesta aba, o texto dela volta a aparecer.
//
// Recusa que tentar de novo não resolve (o dia virou dia sem aula, a aula saiu da grade, a
// conta perdeu a turma): o texto fica guardado com o motivo, sem ir sozinho na saída da
// página e sem "Tentar salvar agora", e pode ser descartado (no dia, ou no aviso de
// qualquer outro dia). A aula que não está mais entre as aulas do dia aparece à parte, só
// para ler e copiar, e não vai junto com as outras (o pedido inteiro seria recusado).
// A troca de senha obrigatória (403 com passwordChangeRequired) não é recusa desse tipo:
// depois da troca o mesmo texto grava, então ele continua com "Tentar salvar agora".
//
// Turma encerrada (409 class_closed) com texto por salvar (B11, rodada de pendências 2): é
// recusa do mesmo tipo. Antes o texto sumia sem aviso (a gravação de uma data que saiu da
// tela, o "Tentar salvar agora" e a leitura de um dia já encerrado jogavam fora o texto
// guardado). Agora ele fica guardado com o motivo e "Descartar"; no dia, os campos travam e
// o texto aparece à parte, só para ler e copiar, até ser descartado. Se a turma for reaberta,
// o texto volta para os campos como qualquer texto que não foi salvo.
// ---------------------------------------------------------------------------
const AUTOSAVE_MS = 2000
const brTime = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const brDateTime = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const EMPTY = Object.freeze({ conteudo: '', atividade: '' })
const ACCOUNT_CHANGED = 'Você saiu da conta antes de este texto ser salvo.'
const CLASS_CLOSED = 'A turma foi encerrada antes de este texto ser salvo. Para salvar, reabra a turma em Turmas.'
const NOT_IN_DAY = 'A aula não está entre as aulas deste dia.'

// A conta que está na aba agora (a mesma dos cabeçalhos dos pedidos), ou '' sem sessão.
const accountNow = () => { try { return currentAccountEmail() || '' } catch { return '' } }

// Fora do componente, porque precisam sobreviver a ele: a gravação em curso de cada data
// e o texto que não chegou ao servidor depois que a data saiu da tela.
const pendingSaves = new Map() // chave -> Promise da sessão que ainda grava
const unsavedDrafts = new Map() // chave -> { account, courseId, className, date, mesmoAssim, texts, ordens, orfas, versao, conflito, erro, permanente, encerrada }
const liveSessions = new Set() // sessões com gravação em curso ou texto por salvar

// Quem mostra a lista de textos guardados (o aviso das outras datas) é avisado quando ela muda.
const draftListeners = new Set()
let draftsVersion = 0
function draftsChanged() {
  draftsVersion += 1
  draftListeners.forEach((listener) => listener())
}
function subscribeDrafts(listener) {
  draftListeners.add(listener)
  return () => draftListeners.delete(listener)
}
const getDraftsVersion = () => draftsVersion

// Para os testes: começa sem gravação pendente nem texto guardado.
export function resetChamadaDiarioState() {
  pendingSaves.clear(); unsavedDrafts.clear(); liveSessions.clear()
  draftsChanged()
}

function textsOf(diario) {
  const out = {}
  ;(diario?.aulas || []).forEach((aula) => { out[aula.ordem] = { conteudo: aula.conteudo || '', atividade: aula.atividade || '' } })
  return out
}

const sameText = (a, b) => (a?.conteudo || '') === (b?.conteudo || '') && (a?.atividade || '') === (b?.atividade || '')

function newSession({ courseId, className, date, mesmoAssim, account }) {
  return {
    key: `${courseId}::${className}::${date}`,
    courseId, className, date, mesmoAssim: !!mesmoAssim,
    // A conta que escreveu: só com a sessão dela o texto é mandado.
    account: account === undefined ? accountNow() : account,
    versao: null, texts: {}, dirty: new Set(),
    // orphans: texto guardado de aulas que não estão entre as aulas do dia (só leitura).
    orphans: {},
    saving: false, again: false, running: null, timer: null,
    conflict: null, error: null, permanent: false, closed: false,
    // active: é a data que está na tela. ui: o que a gravação muda na tela (só se active).
    active: true, ui: null,
  }
}

const hasOrphans = (session) => Object.keys(session.orphans || {}).length > 0
const hasPending = (session) => session.saving || session.dirty.size > 0 || hasOrphans(session)
const isMine = (item, account = accountNow()) => (item?.account || '') === account

// Recusa que tentar de novo não resolve: pedido inválido (dia sem aula, aula fora da
// grade), sem permissão ou turma que não existe mais. Sessão vencida (401), tempo
// esgotado (408), conflito (409; a turma encerrada tem ramo próprio), excesso de pedidos
// (429) e a troca de senha obrigatória (403 passwordChangeRequired, que some depois da
// troca) não contam.
const isPermanentFailure = (error) => {
  const status = Number(error?.status) || 0
  if (status === 403 && error?.data?.passwordChangeRequired === true) return false
  return status >= 400 && status < 500 && ![401, 408, 409, 429].includes(status)
}

// Uma gravação: as aulas por salvar da sessão, com a versão dela. true se gravou.
async function postOnce(session, { keepalive = false } = {}) {
  // Outra conta entrou na aba (ou ninguém): o texto não vai com a sessão dela.
  if (!isMine(session)) {
    session.error = ACCOUNT_CHANGED
    session.ui?.failed(session.error)
    return false
  }
  const ordens = [...session.dirty]
  const aulas = ordens.map((ordem) => ({ ordem, ...(session.texts[ordem] || EMPTY) }))
  session.dirty = new Set()
  session.ui?.saving()
  try {
    const payload = { courseId: session.courseId, studentClass: session.className, date: session.date, versao: session.versao, aulas }
    if (session.mesmoAssim) payload.mesmoAssim = true
    const r = keepalive
      ? await api.post('/api/admin/attendance/diary', payload, { keepalive: true })
      : await api.post('/api/admin/attendance/diary', payload)
    if (r?.diario) session.versao = r.diario.versao ?? null
    session.error = null
    session.permanent = false
    session.ui?.saved(r?.diario || null)
    return true
  } catch (e) {
    // O que foi mandado volta para "por salvar" (com o texto de agora, que pode ser mais novo).
    ordens.forEach((ordem) => session.dirty.add(ordem))
    if (e?.status === 409 && e?.data?.code === 'diary_changed') {
      session.conflict = e.data.atual || { versao: null }
      session.ui?.conflict(session.conflict)
    } else if (e?.status === 409 && e?.data?.code === 'class_closed') {
      // Turma encerrada: tentar de novo não resolve; o texto fica guardado (keepUnsaved)
      // com o motivo, para copiar e descartar.
      session.closed = true
      session.error = CLASS_CLOSED
      session.permanent = true
      session.ui?.closed(e.message)
    } else {
      session.error = e?.message || 'Não foi possível salvar o conteúdo das aulas.'
      session.permanent = isPermanentFailure(e)
      session.ui?.failed(session.error)
    }
    return false
  }
}

// O texto por salvar de uma sessão, como fica guardado na aba.
function draftOf(session) {
  const ordens = [...session.dirty]
  const orfas = Object.keys(session.orphans || {}).map(Number)
  const conflito = !!session.conflict && !session.closed
  return {
    account: session.account,
    courseId: session.courseId, className: session.className, date: session.date, mesmoAssim: session.mesmoAssim,
    texts: Object.fromEntries([...ordens.map((ordem) => [ordem, { ...(session.texts[ordem] || EMPTY) }]), ...orfas.map((ordem) => [ordem, { ...session.orphans[ordem] }])]),
    ordens,
    orfas,
    versao: session.versao,
    conflito,
    erro: conflito ? null : session.closed ? CLASS_CLOSED : (session.error || (ordens.length ? null : NOT_IN_DAY)),
    // Só a aula fora do dia, turma encerrada ou recusa que tentar de novo não resolve: não
    // vai sozinha e pode ser descartada.
    permanente: !conflito && (session.closed || session.permanent || !ordens.length),
    encerrada: !!session.closed,
  }
}

// A sessão que saiu da tela e não conseguiu gravar guarda o texto para a volta (também a
// turma encerrada: o texto não pode mais ser gravado, mas fica para copiar e descartar).
function keepUnsaved(session) {
  if (session.active || (!session.dirty.size && !hasOrphans(session))) return
  unsavedDrafts.set(session.key, draftOf(session))
  draftsChanged()
}

function settle(session) {
  if (!session.active && !session.saving) {
    keepUnsaved(session)
    liveSessions.delete(session)
  } else if (!hasPending(session)) {
    liveSessions.delete(session)
  }
}

// Grava as aulas que mudaram, uma gravação por vez: o que mudou (ou foi pedido) durante a
// gravação vai logo depois dela, mesmo que a sessão já tenha saído da tela.
function flushSession(session, { keepalive = false } = {}) {
  if (session.saving) { session.again = true; return session.running }
  if (!session.dirty.size || session.conflict || session.closed) { settle(session); return Promise.resolve() }
  session.saving = true
  liveSessions.add(session)
  const running = (async () => {
    try {
      do {
        session.again = false
        if (!session.dirty.size || session.conflict || session.closed) break
        if (!(await postOnce(session, { keepalive }))) break
      } while (session.again)
    } finally {
      session.saving = false
      if (pendingSaves.get(session.key) === running) pendingSaves.delete(session.key)
      settle(session)
    }
  })()
  session.running = running
  pendingSaves.set(session.key, running)
  return running
}

// Tenta gravar o texto guardado das datas que já saíram da tela, só o da conta que está na
// aba e só o que pode dar certo (no conflito a escolha é do professor, na data; a recusa
// que tentar de novo não resolve fica para ele descartar). Cada uma vira uma sessão fora
// da tela: deu certo, o texto sai da lista; não deu, volta para ela (com o conflito, se for
// o caso). Abrir a data enquanto isso espera a gravação terminar (pendingSaves), como sempre.
function retryDrafts({ keepalive = false, except = null } = {}) {
  const runs = []
  const account = accountNow()
  for (const [key, draft] of [...unsavedDrafts]) {
    if (key === except || !isMine(draft, account) || draft.conflito || draft.permanente || pendingSaves.has(key)) continue
    unsavedDrafts.delete(key)
    const session = newSession(draft)
    session.active = false
    session.versao = draft.versao
    session.texts = { ...draft.texts }
    session.dirty = new Set((draft.ordens || []).map(Number))
    session.orphans = Object.fromEntries((draft.orfas || []).map((ordem) => [ordem, { ...(draft.texts[ordem] || EMPTY) }]))
    session.error = draft.erro
    runs.push(flushSession(session, { keepalive }))
  }
  if (runs.length) draftsChanged()
  return Promise.all(runs)
}

// Descarta o texto guardado de uma data que saiu da tela (só o da conta que está na aba).
function discardDraft(key) {
  const draft = unsavedDrafts.get(key)
  if (!draft || !isMine(draft)) return
  unsavedDrafts.delete(key)
  draftsChanged()
}

// Os textos guardados da conta que está na aba.
const myDrafts = (account = accountNow()) => [...unsavedDrafts.entries()].filter(([, draft]) => isMine(draft, account))

// Há texto da conta da aba por salvar em algum lugar: na data da tela, numa gravação em
// curso ou guardado de uma data que saiu da tela (toda gravação em curso está em liveSessions).
const hasUnsavedWork = () => {
  const account = accountNow()
  return myDrafts(account).length > 0 || [...liveSessions].some((session) => isMine(session, account) && hasPending(session))
}

// Fechar ou recarregar a aba com texto por salvar: o navegador pergunta antes; e na saída
// o texto por salvar vai num pedido que sobrevive à página (keepalive). Fica no módulo, uma
// vez só, e não sai com o bloco: o texto guardado e a gravação em curso continuam depois
// que a Chamada sai da tela (antes, o aviso saía junto com o bloco e o texto guardado não
// contava, e recarregar a aba perdia o texto sem perguntar). Só o texto da conta da aba.
let unloadGuardInstalled = false
function installUnloadGuard() {
  if (unloadGuardInstalled || typeof window === 'undefined') return
  unloadGuardInstalled = true
  window.addEventListener('beforeunload', (event) => {
    if (!hasUnsavedWork()) return
    event.preventDefault()
    event.returnValue = ''
  })
  window.addEventListener('pagehide', () => {
    const account = accountNow()
    liveSessions.forEach((session) => {
      if (!isMine(session, account) || session.saving || !session.dirty.size || session.conflict || session.closed) return
      clearTimeout(session.timer)
      flushSession(session, { keepalive: true })
    })
    retryDrafts({ keepalive: true })
  })
}

const brDay = (date) => { const [, m, d] = String(date || '').split('-'); return d && m ? `${d}/${m}` : String(date || '') }

export function ChamadaDiario({ courseId, className, date, readOnly = false, accountEmail = '', mesmoAssim = false }) {
  const [diario, setDiario] = useState(null)
  const [limites, setLimites] = useState({ conteudoMax: 2000, atividadeMax: 1000 })
  const [texts, setTexts] = useState({})
  const [dirtyOrdens, setDirtyOrdens] = useState([])
  const [loadError, setLoadError] = useState(null)
  const [status, setStatus] = useState(null) // null | 'saving' | { savedAt } | { error }
  const [conflict, setConflict] = useState(null)
  const [closed, setClosed] = useState(false)
  const [restored, setRestored] = useState(null) // texto que voltou de uma saída sem gravar
  const [orphans, setOrphans] = useState({}) // texto guardado de aulas que não estão entre as deste dia
  const [discardAsk, setDiscardAsk] = useState(null) // { title, message, run }: pergunta antes de descartar
  const sessionRef = useRef(null)
  const timerRef = useRef(null)
  const key = `${courseId}::${className}::${date}`
  const locked = readOnly || closed || !!diario?.encerrada

  // O que a gravação de uma sessão muda na tela, só enquanto ela é a data na tela.
  function attachUi(session) {
    const when = (fn) => (...args) => { if (session.active && sessionRef.current === session) fn(...args) }
    session.ui = {
      saving: when(() => setStatus('saving')),
      saved: when((saved) => {
        if (saved) setDiario((cur) => (cur ? { ...cur, versao: saved.versao, atualizadoPor: saved.atualizadoPor, atualizadoEm: saved.atualizadoEm, registradoPor: saved.registradoPor } : saved))
        setDirtyOrdens([...session.dirty])
        setStatus({ savedAt: brTime(Date.now()) })
        if (!session.dirty.size) setRestored(null)
      }),
      conflict: when((atual) => { setDirtyOrdens([...session.dirty]); setConflict(atual); setStatus(null) }),
      // A turma foi encerrada com texto por salvar na tela: os campos travam e o texto
      // não pode mais ir. Ele fica guardado (como o de uma data que saiu da tela) e a leitura
      // de novo do dia o mostra à parte, para copiar e descartar; os campos voltam ao salvo.
      closed: when((message) => {
        setClosed(true); setStatus({ error: message })
        if (!session.dirty.size && !hasOrphans(session)) return
        unsavedDrafts.set(session.key, draftOf(session))
        session.dirty = new Set()
        session.orphans = {}
        draftsChanged()
        load(session)
      }),
      failed: when((message) => { setDirtyOrdens([...session.dirty]); setStatus({ error: message }) }),
    }
  }

  async function load(session = sessionRef.current) {
    if (!session) return
    if (!courseId || !className || !date) { setDiario(null); return }
    // Depois de cada espera, só segue se esta sessão ainda é a data na tela deste bloco
    // montado: a sessão de um bloco que já desmontou (a Chamada desmonta e monta o bloco
    // de novo ao trocar de data) não pode pegar o texto guardado da data, senão ele fica
    // numa sessão que ninguém grava nem mostra, e o bloco que ficou na tela não o acha.
    const current = () => session.active && sessionRef.current === session
    setLoadError(null)
    try {
      // A mesma data ainda gravando (voltou logo depois de sair): espera, para não ler a
      // versão de antes da gravação.
      const inflight = pendingSaves.get(session.key)
      if (inflight) { setStatus('saving'); await inflight.catch(() => {}) }
      if (!current()) return
      const r = await api.get(`/api/admin/attendance/diary?courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(className)}&date=${encodeURIComponent(date)}${session.mesmoAssim ? '&mesmoAssim=1' : ''}`)
      if (!current()) return
      if (!r || !r.diario) { setDiario(null); setStatus(null); return }
      const base = textsOf(r.diario)
      session.versao = r.diario.versao ?? null
      session.texts = base
      session.dirty = new Set()
      session.conflict = null
      session.error = null
      session.permanent = false
      session.orphans = {}
      session.closed = !!r.diario.encerrada
      let nextConflict = null
      let nextStatus = null
      let back = null
      // Texto que ficou sem gravar quando esta data saiu da tela: volta para os campos (só o
      // da conta que está na aba; o de outra conta fica guardado para ela).
      const draft = unsavedDrafts.get(session.key)
      if (draft && isMine(draft, session.account)) {
        unsavedDrafts.delete(session.key)
        draftsChanged()
        const all = [...new Set([...(draft.ordens || []), ...(draft.orfas || [])].map(Number))]
        const changed = all.filter((ordem) => !sameText(draft.texts[ordem], base[ordem]))
        // A aula que não está entre as aulas do dia (o dia virou dia sem aula, a grade
        // mudou) não tem cartão: o texto aparece à parte, para ler e copiar, e não vai. Na
        // turma encerrada, nenhuma aula recebe texto: tudo aparece à parte (antes, o texto
        // guardado sumia sem aviso ao abrir o dia).
        const inDay = new Set(session.closed ? [] : (r.diario.aulas || []).map((aula) => Number(aula.ordem)))
        const cards = changed.filter((ordem) => inDay.has(ordem))
        changed.filter((ordem) => !inDay.has(ordem)).forEach((ordem) => { session.orphans[ordem] = { ...EMPTY, ...draft.texts[ordem] } })
        if (cards.length) {
          session.texts = { ...base }
          cards.forEach((ordem) => { session.texts[ordem] = draft.texts[ordem]; session.dirty.add(ordem) })
          if (draft.conflito || draft.versao !== session.versao) {
            // Outra aba ou pessoa gravou: a escolha é do professor, com a versão de agora.
            nextConflict = r.diario
            session.conflict = r.diario
          } else {
            // Guardado quando a turma estava encerrada, e ela foi reaberta: pode salvar de novo.
            const reopened = !!draft.encerrada
            nextStatus = { error: (!reopened && draft.erro) || 'Não foi possível salvar o conteúdo das aulas.' }
            session.error = nextStatus.error
            session.permanent = !reopened && !!draft.permanente && !(draft.orfas || []).length
          }
        }
        if (cards.length || hasOrphans(session)) {
          back = { conflito: !!nextConflict }
          liveSessions.add(session)
        }
      }
      setDiario(r.diario); setTexts(session.texts); setDirtyOrdens([...session.dirty]); setConflict(nextConflict); setStatus(nextStatus)
      setOrphans({ ...session.orphans })
      setClosed(!!r.diario.encerrada)
      setRestored(back)
      if (r.limites) setLimites((cur) => ({ ...cur, ...r.limites }))
    } catch (e) {
      if (current()) { setDiario(null); setStatus(null); setLoadError(e) }
    }
  }

  // Outra data ou turma: uma sessão nova; a de antes segue sozinha com o que ficou por
  // salvar (grava depois da gravação em curso, ou guarda o texto para a volta).
  useEffect(() => {
    const session = newSession({ courseId, className, date, mesmoAssim })
    attachUi(session)
    sessionRef.current = session
    setDiario(null); setTexts({}); setDirtyOrdens([]); setStatus(null); setConflict(null); setClosed(false); setRestored(null); setOrphans({})
    load(session)
    return () => {
      clearTimeout(timerRef.current)
      session.active = false
      if (session.dirty.size && !session.conflict && !session.closed) flushSession(session)
      else settle(session)
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  // A chamada da data passou para o "mesmo assim" (reposição) sem trocar de data.
  useEffect(() => { if (sessionRef.current) sessionRef.current.mesmoAssim = !!mesmoAssim }, [mesmoAssim])

  // Fechar ou recarregar a aba com texto por salvar: o aviso do navegador é do módulo
  // (installUnloadGuard) e continua depois que este bloco sai da tela.
  useEffect(() => { installUnloadGuard() }, [])

  // Texto guardado de outras datas (a gravação falhou depois que elas saíram da tela), só o
  // da conta que está na aba.
  useSyncExternalStore(subscribeDrafts, getDraftsVersion, getDraftsVersion)
  const otherDrafts = myDrafts().filter(([draftKey]) => draftKey !== key)

  function edit(ordem, field, value) {
    const session = sessionRef.current
    if (locked || !session) return
    const next = { ...session.texts, [ordem]: { ...(session.texts[ordem] || EMPTY), [field]: value } }
    session.texts = next
    session.dirty.add(ordem)
    liveSessions.add(session)
    setTexts(next)
    setDirtyOrdens([...session.dirty])
    setStatus(null)
    clearTimeout(timerRef.current)
    if (!session.conflict) session.timer = timerRef.current = setTimeout(() => flushSession(session), AUTOSAVE_MS)
  }

  function retry() {
    const session = sessionRef.current
    if (session) flushSession(session)
  }

  // Descarta o texto que não foi salvo neste dia (o dos campos e o das aulas que não estão
  // mais no dia) e lê de novo a versão salva. Para a recusa que tentar de novo não resolve.
  function discardHere() {
    const session = sessionRef.current
    if (!session) return
    clearTimeout(timerRef.current); clearTimeout(session.timer)
    session.dirty = new Set()
    session.orphans = {}
    session.error = null
    session.permanent = false
    session.conflict = null
    settle(session)
    setRestored(null); setOrphans({}); setDirtyOrdens([]); setStatus(null); setConflict(null)
    return load(session)
  }

  function askDiscardHere() {
    setDiscardAsk({
      title: `Descartar o texto não salvo de ${brDay(date)}?`,
      message: 'O texto deste dia que não foi salvo sai desta aba e não volta. O que já está salvo no diário não muda.',
      run: discardHere,
    })
  }

  function askDiscardDraft(draftKey, draft) {
    setDiscardAsk({
      title: `Descartar o texto não salvo de ${brDay(draft.date)} (${draft.className})?`,
      message: 'O texto que não foi salvo sai desta aba e não volta. O que já está salvo no diário não muda.',
      run: () => discardDraft(draftKey),
    })
  }

  function takeSaved() {
    const session = sessionRef.current
    const atual = conflict
    if (!atual || !session) return
    const next = textsOf(atual)
    session.versao = atual.versao ?? null
    session.texts = next
    session.dirty = new Set()
    session.conflict = null
    settle(session)
    setDiario(atual); setTexts(next); setDirtyOrdens([]); setConflict(null); setStatus(null); setRestored(null)
  }

  function keepMine() {
    const session = sessionRef.current
    const atual = conflict
    if (!atual || !session) return
    session.versao = atual.versao ?? null
    // As aulas daqui que estão diferentes da versão salva vão todas.
    const saved = textsOf(atual)
    Object.keys(session.texts).forEach((ordem) => {
      if (!sameText(session.texts[ordem], saved[ordem] || EMPTY)) session.dirty.add(Number(ordem))
    })
    session.conflict = null
    setDiario((cur) => ({ ...(cur || atual), versao: atual.versao, atualizadoPor: atual.atualizadoPor, atualizadoEm: atual.atualizadoEm }))
    setConflict(null)
    flushSession(session)
  }

  const discardDialog = (
    <ConfirmDialog
      open={!!discardAsk}
      onClose={() => setDiscardAsk(null)}
      onConfirm={async () => { const ask = discardAsk; if (ask) await ask.run(); setDiscardAsk(null) }}
      title={discardAsk?.title || ''}
      message={discardAsk?.message || ''}
      confirmLabel="Descartar"
      tone="danger"
    />
  )

  // Aviso do texto guardado de outras datas: fica na tela até ele ser salvo ou descartado.
  // Na data que não abre (sem acesso, por exemplo), lista também o texto guardado dela.
  const noticeDrafts = loadError ? myDrafts() : otherDrafts
  const retryable = noticeDrafts.some(([, draft]) => !draft.conflito && !draft.permanente)
  const draftDays = noticeDrafts.map(([, draft]) => `${brDay(draft.date)} (${draft.className})`)
  const draftsNotice = !readOnly && noticeDrafts.length > 0 ? (
    <div role="alert" className="rounded-lg border border-warning/40 bg-warning-soft p-3 space-y-2 text-sm text-text">
      <p>
        O conteúdo das aulas de {draftDays.length > 1 ? `${draftDays.slice(0, -1).join(', ')} e ${draftDays[draftDays.length - 1]}` : draftDays[0]} não foi salvo.
        {' '}Ele está guardado nesta aba, só para a sua conta: abra {draftDays.length > 1 ? 'cada dia' : 'esse dia'} para conferir{retryable ? ', ou tente salvar agora' : ' e escolher o que fazer com ele'}. Fechar ou recarregar a aba antes disso faz o navegador perguntar.
      </p>
      <ul className="space-y-1.5">
        {noticeDrafts.map(([draftKey, draft]) => (
          <li key={draftKey} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 break-words text-muted">
              <span className="font-semibold text-text">{brDay(draft.date)} ({draft.className}):</span>{' '}
              {draft.conflito ? 'alterado em outra aba ou por outra pessoa.' : (draft.erro || 'não foi possível salvar.')}
            </span>
            <Button size="sm" variant="ghost" onClick={() => askDiscardDraft(draftKey, draft)} aria-label={`Descartar o texto não salvo de ${brDay(draft.date)} (${draft.className})`}>Descartar</Button>
          </li>
        ))}
      </ul>
      {retryable && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => retryDrafts({ except: loadError ? null : key })}>Tentar salvar agora</Button>}
    </div>
  ) : null

  if (loadError) {
    return (
      <section aria-label="Conteúdo das aulas" className="rounded-xl border border-border bg-surface p-4 space-y-3">
        <div className="text-sm text-muted flex flex-wrap items-center gap-3">
          <AlertTriangle size={16} className="text-warning shrink-0" />
          <span className="flex-1 min-w-0">Não foi possível abrir o conteúdo das aulas deste dia. {loadError.message}</span>
          <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => load()}>Tentar de novo</Button>
        </div>
        {draftsNotice}
        {discardDialog}
      </section>
    )
  }

  const orphanList = Object.entries(orphans).sort(([a], [b]) => Number(a) - Number(b))
  const isClosed = closed || !!diario?.encerrada
  if (!diario || !Array.isArray(diario.aulas) || (diario.aulas.length === 0 && orphanList.length === 0)) {
    return draftsNotice ? <section aria-label="Conteúdo das aulas" className="rounded-xl border border-border bg-surface p-3 sm:p-4">{draftsNotice}{discardDialog}</section> : null
  }

  const someContent = diario.aulas.some((aula) => (texts[aula.ordem]?.conteudo || texts[aula.ordem]?.atividade))
  const otherAuthor = diario.atualizadoPor && accountEmail && diario.atualizadoPor.toLowerCase() !== String(accountEmail).toLowerCase()

  return (
    <section aria-labelledby="diario-titulo" className="rounded-xl border border-border bg-surface p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-start gap-2">
        <BookOpen size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h3 id="diario-titulo" className="text-[0.9375rem] font-semibold text-text">Conteúdo das aulas</h3>
          <p className="text-xs text-muted">O que foi dado em cada aula vai para o diário de classe da turma. Não escreva dados de alunos aqui; use a observação do aluno na chamada.</p>
        </div>
        <div className="text-xs" aria-live="polite">
          {status === 'saving' ? (
            <span className="inline-flex items-center gap-1.5 text-muted"><Loader2 size={13} className="animate-spin" /> Salvando…</span>
          ) : status?.error ? (
            <span className="inline-flex items-center gap-1.5 text-danger font-semibold"><AlertTriangle size={13} /> Não salvo: {status.error}</span>
          ) : dirtyOrdens.length && !locked ? (
            <span className="inline-flex items-center gap-1.5 text-warning font-semibold"><span className="w-2 h-2 rounded-full bg-warning" /> Alterações não salvas</span>
          ) : status?.savedAt ? (
            <span className="inline-flex items-center gap-1.5 text-success font-semibold"><Check size={13} /> Salvo às {status.savedAt}</span>
          ) : null}
        </div>
      </div>

      {draftsNotice}

      {restored && dirtyOrdens.length > 0 && !locked && (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-text">
          O texto que você escreveu neste dia não foi salvo quando você saiu dele. Ele voltou para os campos abaixo: {restored.conflito ? 'escolha o que fazer com ele.' : 'confira e salve.'}
        </p>
      )}

      {orphanList.length > 0 && !readOnly && (
        <div role="alert" className="rounded-lg border border-warning/40 bg-warning-soft p-3 space-y-2 text-sm text-text">
          {isClosed ? (
            <>
              <p className="font-semibold">Texto que não foi salvo antes de a turma ser encerrada</p>
              <p className="text-muted">A turma foi encerrada, e por isso este texto não pode mais ser salvo. Copie o que for usar e depois descarte. Para salvar, reabra a turma em Turmas e abra este dia de novo.</p>
            </>
          ) : (
            <>
              <p className="font-semibold">Texto guardado de {orphanList.length > 1 ? 'aulas que não estão' : 'uma aula que não está'} entre as aulas deste dia</p>
              <p className="text-muted">O dia pode ter virado dia sem aula, ou a grade da turma mudou, e por isso este texto não pode ser salvo aqui. Copie o que for usar em outro dia e depois descarte.</p>
            </>
          )}
          <ul className="space-y-1.5">
            {orphanList.map(([ordem, t]) => (
              <li key={ordem} className="min-w-0 whitespace-pre-wrap break-words rounded-md border border-border bg-surface px-2 py-1.5">
                <span className="font-semibold">Aula {ordem}:</span> {t.conteudo || '(sem conteúdo)'}{t.atividade ? `\nAtividade: ${t.atividade}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!readOnly && (orphanList.length > 0 || (!locked && status?.error && dirtyOrdens.length > 0)) && (
        <div className="flex flex-wrap gap-2">
          {!locked && status?.error && dirtyOrdens.length > 0 && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={retry}>Tentar salvar de novo</Button>}
          <Button size="sm" variant="ghost" onClick={askDiscardHere}>Descartar o que não foi salvo</Button>
        </div>
      )}

      {conflict && (
        <div role="alert" className="rounded-lg border border-warning/40 bg-warning-soft p-3 space-y-2 text-sm text-text">
          <p className="font-semibold">O conteúdo deste dia foi alterado em outra aba ou por outra pessoa{conflict.atualizadoPor ? ` (${conflict.atualizadoPor}${conflict.atualizadoEm ? `, ${brDateTime(conflict.atualizadoEm)}` : ''})` : ''}.</p>
          <p className="text-muted">O seu texto ainda não foi salvo. Veja a versão salva ou grave o que está aqui por cima dela.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={takeSaved}>Ver a versão salva</Button>
            <Button size="sm" onClick={keepMine}>Gravar o meu texto por cima</Button>
          </div>
        </div>
      )}

      {(readOnly || locked) && (
        <p role="status" className="text-xs text-muted">
          {closed || diario.encerrada ? 'Turma encerrada: o conteúdo das aulas fica só para consulta.' : 'Sua conta é só de consulta: o conteúdo aparece como foi salvo.'}
          {!someContent ? ' Nenhum conteúdo registrado neste dia.' : ''}
        </p>
      )}
      {otherAuthor && diario.atualizadoEm && !conflict && (
        <p className="text-xs text-subtle">Última alteração por {diario.atualizadoPor} em {brDateTime(diario.atualizadoEm)}.</p>
      )}

      <fieldset disabled={locked} aria-label={locked ? 'Conteúdo das aulas (só consulta)' : undefined} className="m-0 min-w-0 border-0 p-0">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {diario.aulas.map((aula) => {
            const t = texts[aula.ordem] || EMPTY
            const titulo = [`Aula ${aula.ordem}`, aula.inicio, aula.disciplinaNome].filter(Boolean).join(' · ')
            return (
              <div key={aula.ordem} className="min-w-0 rounded-lg border border-border bg-surface-2 p-3 space-y-2">
                <p className="text-sm font-semibold text-text flex flex-wrap items-center gap-2">
                  {titulo}
                  {!aula.naGrade && <span className="text-2xs font-semibold px-2 py-0.5 rounded-full bg-warning-soft text-warning">fora da grade deste dia</span>}
                </p>
                <Textarea label="Conteúdo ministrado" value={t.conteudo} maxLength={limites.conteudoMax} counterFrom={Math.floor(limites.conteudoMax * 0.9)}
                  onChange={(e) => edit(aula.ordem, 'conteudo', e.target.value)} placeholder="Ex.: Endereçamento IPv4 e máscara de rede"
                  className="min-h-[80px] w-full" />
                <Textarea label="Atividade (opcional)" value={t.atividade} maxLength={limites.atividadeMax} counterFrom={Math.floor(limites.atividadeMax * 0.9)}
                  onChange={(e) => edit(aula.ordem, 'atividade', e.target.value)} placeholder="Ex.: Lista de exercícios 1 a 5"
                  className="min-h-[56px] w-full" />
              </div>
            )
          })}
        </div>
      </fieldset>
      {discardDialog}
    </section>
  )
}
