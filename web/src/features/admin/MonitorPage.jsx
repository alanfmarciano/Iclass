import { useState, useEffect, useMemo, useRef } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Ban, CheckCircle2, Clock, Eye, GitBranch, History, Inbox, Keyboard, Library, ListFilter, MonitorPlay, Pause, Pencil, Play, PlusCircle, RotateCcw, Send, Square, Trash2, Unlock, Users } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Select } from '../../components/ui/Select'
import { Input } from '../../components/ui/Input'
import { Textarea } from '../../components/ui/Textarea'
import { EmptyState } from '../../components/ui/EmptyState'
import { Modal } from '../../components/ui/Modal'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { PageHeader } from '../../components/ui/PageHeader'
import { RoomAddressButton } from './RoomAddress'
import { useApi } from '../../hooks/useApi'
import { usePolling } from '../../hooks/usePolling'
import { api } from '../../lib/api'
import { fmtGrade } from '../../lib/grades'
import { useToast } from '../../context/ToastProvider'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { classTimeExtraFeedback, resolveMonitorTimer, rowStartedAttempt, rowTimerLabel } from './monitorTimer'
import { attemptCountLabel, deliveryLabel, deliveryTone } from './attemptDelivery'
import { MonitorRowMenu } from './MonitorRowMenu'
import { liveCorrectionDraft } from './examTools'
import { FinishApplicationModal } from './FinishApplicationModal'
import { ApplicationTokenPanel } from './ApplicationTokenPanel'
import { controlResultMessage } from './applicationControl'
import { serverOutageNotices, withLiveOutagePauses } from './serverOutage'
import { ApplicationScheduleBanner } from './ApplicationSchedule'
import { StudentAnswersModal } from './StudentAnswersModal'
import { LOG_INFO, buildAlerts, countsAsFocusExit, focusLogLabel, isDeviceChangeItem, isSuspiciousItem, lockReasonLabel, logInfoFor, logLabel, sameIpLabel, sessionChangeText, sessionRowBadges, suspiciousCount } from './monitorLogs'
import { csvCell } from '../../lib/csv'
import { keystrokeColumnLabel, keystrokeLiveEmptyText, keystrokeLiveTitle, keystrokeWatchTitle, normalizeKeystrokeMode } from '../../lib/keystrokeModes'
import { compareText, matchesSearch } from '../../lib/textSearch'
import { answerSummary, questionTypeLabel } from './questionEditorModel'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPermission, canReadStudentGrades } from '../../lib/adminPermissions'
import { displayEmail } from '../../lib/studentProfile'
import { PageContainer } from '../../components/layout/PageContainer'

const ACTIVE_EXAM_STATUSES = new Set(['running', 'waiting', 'paused'])
const ACTIVE_EXAM_STATUS_PRIORITY = { running: 0, waiting: 1, paused: 2 }
const DEFAULT_WAITING_ROOM_MINUTES = 10
// Consultas periódicas do Monitor (fase 2, H2-D): situação dos alunos e digitação ao vivo.
const MONITOR_POLL_MS = 3000
const KEYSTROKE_POLL_MS = 2000
// Teclas guardadas na tela da digitação ao vivo (as mais recentes).
const KEYSTROKE_VIEW_LIMIT = 5000
const STATUS = { online: ['success', 'Online'], active: ['success', 'Online'], blur: ['warning', 'Saiu da aba'], absent: ['neutral', 'Ausente'], ausente: ['neutral', 'Ausente'], finished: ['info', 'Finalizou'], focus_locked: ['danger', 'Foco bloqueado'], time_over: ['warning', 'Tempo esgotado'], discarded: ['neutral', 'Desconsiderada'] }
const EXAM_STATUS = {
  prepared: ['neutral', 'Preparada'],
  running: ['success', 'Em andamento'],
  waiting: ['warning', 'Sala de espera'],
  paused: ['warning', 'Pausada'],
  finished: ['info', 'Finalizada'],
}
const REPORT_REASON_LABELS = {
  sem_resposta_correta: 'Nenhuma resposta correta',
  duas_corretas: 'Mais de uma resposta correta',
  enunciado_confuso: 'Enunciado confuso',
  erro_digitacao: 'Erro de digitação',
  outro: 'Outro',
}

const EMPTY_LIST = []

function fmt(sec) { if (sec == null) return '-'; const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${String(s).padStart(2, '0')}` }
function formatApplicationTimestamp(value) {
  if (!value) return 'Data não informada'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Data não informada'
  return date.toLocaleString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace('.', '')
}
function isActiveExamConfig(config) { return !!config && (ACTIVE_EXAM_STATUSES.has(config.status) || config.onlineActive === true) }
function examStatusLabel(status) { return EXAM_STATUS[status]?.[1] || status || 'Ativa' }
function examStatusTone(status) { return EXAM_STATUS[status]?.[0] || 'neutral' }
function applicationTime(application) {
  const value = application?.startsAt || application?.createdAt || 0
  const parsed = typeof value === 'number' ? value : new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : 0
}
function keystrokeText(ev) {
  if (ev.kind === 'clipboard') return ev.key === 'cut' ? '✂ recortar' : ev.key === 'paste' ? '📋 colar' : '⧉ copiar'
  if (ev.kind === 'contextmenu') return '☰ menu (botão direito)'
  if (ev.mods) return `${ev.mods}+${(ev.key || '').toUpperCase()}`
  if (ev.key === ' ') return '␣ espaço'
  if (ev.key === 'Enter') return '⏎ enter'
  if (ev.key === 'Backspace') return '⌫ backspace'
  if (ev.key === 'Tab') return '⇥ tab'
  return ev.key || ev.code || '?'
}

/* ────────────────────────────────────────────────────────────────────────
 * KeystrokeViewer — leitura legível dos comandos capturados (Fase 1)
 * Dicionário canônico (§4.1 do plano): rótulo humano + gravidade por evento.
 * Tudo é derivado no cliente a partir do que o backend já entrega.
 * ──────────────────────────────────────────────────────────────────────── */

// Re-deriva a intenção do atalho a partir de mods+key (o backend guarda kind, não o reason).
function shortcutReason(ev) {
  const k = (ev.key || '').toLowerCase()
  const mods = ev.mods || ''
  const ctrlOrMeta = /Ctrl|Meta/.test(mods)
  const alt = /Alt/.test(mods)
  const shift = /Shift/.test(mods)
  if (ctrlOrMeta && ['c', 'x'].includes(k)) return 'copiar_recortar'
  if (ctrlOrMeta && k === 'v') return 'colar'
  if (ctrlOrMeta && ['f', 'p', 's'].includes(k)) return 'buscar_imprimir_salvar'
  if (ctrlOrMeta && shift && ['i', 'j', 'c'].includes(k)) return 'devtools'
  if (k === 'f12') return 'devtools'
  if (alt && k === 'g') return 'assistente_ia'
  if (/Meta/.test(mods)) return 'tecla_sistema'
  return 'atalho'
}

const SHORTCUT_INFO = {
  copiar_recortar: { label: 'Tentou copiar / recortar', icon: '⧉', sev: 'high' },
  colar: { label: 'Colou conteúdo', icon: '📋', sev: 'med' },
  buscar_imprimir_salvar: { label: 'Buscar / imprimir / salvar página', icon: '🔎', sev: 'med' },
  devtools: { label: 'Abriu ferramentas de desenvolvedor', icon: '🛠', sev: 'high' },
  assistente_ia: { label: 'Atalho de assistente de IA (Alt+G)', icon: '✨', sev: 'high' },
  tecla_sistema: { label: 'Tecla de sistema', icon: '⊞', sev: 'low' },
  atalho: { label: 'Atalho de teclado', icon: '⌘', sev: 'low' },
}
const ALERT_LOG_TYPES = new Set(Object.keys(LOG_INFO))

// Classifica um keystroke → { reason, label, icon, sev }. Char/key não são comandos.
export function classifyKeystroke(ev) {
  if (ev.kind === 'clipboard') {
    // Colar pelo menu da resposta escrita (fase 3, ajuste do A5): não é bloqueado.
    if (ev.key === 'paste') return { reason: 'colar', ...SHORTCUT_INFO.colar }
    const cut = ev.key === 'cut'
    return { reason: 'clipboard', label: cut ? 'Recorte bloqueado' : 'Cópia bloqueada', icon: cut ? '✂' : '⧉', sev: 'high' }
  }
  if (ev.kind === 'contextmenu') return { reason: 'contextmenu', label: 'Menu do botão direito', icon: '☰', sev: 'med' }
  if (ev.kind === 'paste') return { reason: 'paste', label: `Colou ${ev.pasteLen != null ? ev.pasteLen + ' caracteres' : 'conteúdo'}`, icon: '📋', sev: 'high' }
  if (ev.kind === 'shortcut') {
    const r = shortcutReason(ev)
    return { reason: r, ...(SHORTCUT_INFO[r] || SHORTCUT_INFO.atalho) }
  }
  return { reason: ev.kind || 'key', label: keystrokeText(ev), icon: '•', sev: 'low' }
}
const isTypingEvent = (ev) => ev.kind === 'char' || ev.kind === 'key'
const evTime = (ev) => Number(ev.serverTs) || Number(ev.clientTs) || 0

// Monta a linha do tempo unificada (keystrokes + logs de foco), ordenada por tempo.
function buildItems(events, logs) {
  const ks = (events || []).map((ev) => {
    const t = evTime(ev)
    if (isTypingEvent(ev)) return { cat: 'type', kind: ev.kind, key: ev.key, t, ev }
    const info = classifyKeystroke(ev)
    return { cat: 'cmd', kind: ev.kind, key: ev.key, mods: ev.mods, t, sig: info.reason, ...info, ev }
  })
  const lg = (logs || []).filter((l) => ALERT_LOG_TYPES.has(l.eventType)).map((l) => {
    const info = logInfoFor(l)
    const label = logLabel(l)
    // Outro login e troca de IP (P3-S13): cada registro fica separado, com o IP e o
    // navegador de antes e de agora embaixo do rótulo.
    const detail = sessionChangeText(l)
    const sig = ['exam_left', 'page_return'].includes(l.eventType) ? `${l.eventType}:${label}` : (detail ? `${l.eventType}:${l.id || l.timestamp}` : l.eventType)
    return { cat: 'cmd', kind: 'focus', t: Number(l.timestamp) || 0, sig, ...info, label, detail, log: l }
  })
  return [...ks, ...lg].sort((a, b) => a.t - b.t)
}

// Agrupa a linha do tempo: digitação vira bloco único; comandos iguais em sequência colapsam.
function groupStream(items) {
  const segs = []
  let typing = null
  const flush = () => { if (typing) { segs.push({ type: 'typing', ...typing }); typing = null } }
  for (const it of items) {
    if (it.cat === 'type') {
      if (!typing) typing = { text: '', keys: 0, corr: 0, start: it.t, end: it.t }
      typing.keys++; typing.end = it.t
      if (it.key === 'Backspace') { typing.text = typing.text.slice(0, -1); typing.corr++ }
      else if (it.key === 'Enter') typing.text += ' ⏎ '
      else if (it.kind === 'char') typing.text += it.key === ' ' ? ' ' : (it.key || '')
    } else {
      flush()
      const last = segs[segs.length - 1]
      if (last && last.type === 'cmd' && last.sig === it.sig) { last.count++; last.end = it.t }
      else segs.push({ type: 'cmd', count: 1, end: it.t, ...it })
    }
  }
  flush()
  return segs
}

function buildCounters(items) {
  const c = { copy: 0, paste: 0, focus: 0, ia: 0, devtools: 0, menu: 0, device: 0 }
  for (const it of items) {
    if (it.cat !== 'cmd') continue
    if (it.reason === 'copiar_recortar' || it.reason === 'clipboard') c.copy++
    else if (it.reason === 'colar' || it.reason === 'paste') c.paste++
    else if (it.reason === 'assistente_ia') c.ia++
    else if (it.reason === 'devtools') c.devtools++
    else if (it.reason === 'contextmenu') c.menu++
    // O outro aparelho conta à parte: não é saída de foco (P3-S13).
    if (isDeviceChangeItem(it)) c.device++
    else if (countsAsFocusExit(it)) c.focus++
  }
  return c
}

function buildTimeline(items, now, binMs = 10000, bins = 30) {
  const end = now
  const start = end - binMs * bins
  const arr = Array.from({ length: bins }, () => ({ count: 0, sus: false }))
  for (const it of items) {
    if (it.t < start || it.t > end) continue
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((it.t - start) / binMs)))
    arr[idx].count++
    if (isSuspiciousItem(it)) arr[idx].sus = true
  }
  const max = Math.max(1, ...arr.map((b) => b.count))
  return { arr, max, start, end }
}

const SEV_TONE = { high: 'danger', med: 'warning', low: 'subtle' }
const hhmmss = (t) => (t ? new Date(t).toLocaleTimeString('pt-BR', { hour12: false }) : '')

function exportKeystrokesCsv(events, name) {
  const header = ['seq', 'hora', 'questao', 'tipo', 'rotulo', 'gravidade', 'tecla', 'mods', 'suspeito', 'bloqueado']
  const lines = (events || []).map((ev) => {
    const info = isTypingEvent(ev) ? { label: 'digitação', sev: '-' } : classifyKeystroke(ev)
    return [ev.seq ?? '', ev.serverTs ? new Date(ev.serverTs).toLocaleString('pt-BR') : '', ev.question ?? '', ev.kind ?? '', info.label, info.sev, ev.key ?? '', ev.mods ?? '', ev.suspicious ? 'sim' : 'nao', ev.blocked ? 'sim' : 'nao']
  })
  const csv = [header, ...lines].map((r) => r.map(csvCell).join(',')).join('\n')
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `digitacao-${String(name || 'aluno').replace(/\s+/g, '_')}.csv`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Stat({ k, v, sub, warn }) {
  return (
    <div className="px-4 py-3 bg-surface">
      <div className="text-2xs uppercase tracking-wide text-subtle mb-1.5">{k}</div>
      <div className={`text-xl font-bold font-mono leading-none ${warn ? 'text-danger' : 'text-text'}`}>{v}</div>
      {sub && <div className={`text-2xs mt-1.5 ${warn ? 'text-danger' : 'text-subtle'}`}>{sub}</div>}
    </div>
  )
}

// logs: eventos de foco do aluno na aplicação, da resposta da digitação ao vivo (todos, até
// 500). Antes de ela chegar, os últimos que vêm na linha do Monitor.
function KeystrokeViewer({ events, row, loading, logs: liveLogs, emptyText = 'Nenhuma digitação registrada ainda.' }) {
  const [tab, setTab] = useState('resumo')
  const [susOnly, setSusOnly] = useState(false)
  const logs = liveLogs || row?.logs || EMPTY_LIST
  const items = useMemo(() => buildItems(events, logs), [events, logs])
  const alerts = useMemo(() => buildAlerts(items), [items])
  const counters = useMemo(() => buildCounters(items), [items])
  const stream = useMemo(() => groupStream(items), [items])
  const timeline = useMemo(() => buildTimeline(items, Date.now()), [items])
  const suspCount = suspiciousCount(alerts)
  const focusExits = counters.focus
  const lastTs = row?.lastKeystrokeAt || (items.length ? items[items.length - 1].t : null)
  const lastAgo = lastTs ? Math.max(0, Math.round((Date.now() - lastTs) / 1000)) : null

  const counterCards = [
    { n: counters.copy, l: 'Cópia / recorte bloqueados', ic: '⧉', tone: 'danger' },
    { n: counters.ia, l: 'Atalho de IA (Alt+G)', ic: '✨', tone: 'danger' },
    { n: counters.devtools, l: 'Ferramentas de dev', ic: '🛠', tone: 'danger' },
    { n: counters.paste, l: 'Colagens sinalizadas', ic: '📋', tone: 'warning' },
    { n: counters.menu, l: 'Menu do botão direito', ic: '☰', tone: 'warning' },
    { n: focusExits, l: 'Saídas de foco', ic: '⇄', tone: 'warning' },
    { n: counters.device, l: 'Entradas em outro aparelho', ic: '⇆', tone: 'danger' },
  ].filter((c) => c.n > 0)

  return (
    <div className="space-y-4">
      {/* STATS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-border rounded-lg overflow-hidden border border-border">
        <Stat k="Eventos capturados" v={row?.keystrokeCount ?? events.length} sub={lastAgo != null ? `última atividade há ${lastAgo}s` : 'aguardando'} />
        <Stat k="Comandos suspeitos" v={suspCount} sub={suspCount ? 'ver aba Resumo' : 'nenhum'} warn={suspCount > 0} />
        <Stat k="Progresso" v={row?.progress || '—'} sub="respondidas / total" />
        <Stat k="Saídas de foco" v={focusExits} sub={focusExits ? 'prova pausou' : 'sem saídas'} warn={focusExits > 0} />
      </div>

      {/* TABS + FILTRO */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="inline-flex bg-surface-2 border border-border rounded-lg p-1">
          <button onClick={() => setTab('resumo')} className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-semibold transition ${tab === 'resumo' ? 'bg-primary text-primary-fg' : 'text-muted hover:text-text'}`}>
            Resumo {suspCount > 0 && <span className="font-mono text-xs rounded px-1.5 bg-danger text-danger-fg">{suspCount}</span>}
          </button>
          <button onClick={() => setTab('stream')} className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition ${tab === 'stream' ? 'bg-primary text-primary-fg' : 'text-muted hover:text-text'}`}>
            Fluxo completo
          </button>
          <button disabled title="Disponível com questões dissertativas" className="px-3.5 py-1.5 rounded-md text-xs font-semibold text-subtle opacity-40 cursor-not-allowed">Texto 🔒</button>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-muted cursor-pointer select-none ml-auto">
          <input type="checkbox" checked={susOnly} onChange={(e) => setSusOnly(e.target.checked)} className="accent-danger" />
          Só suspeitos
        </label>
        {loading && <span className="text-2xs text-subtle">carregando…</span>}
      </div>

      {/* BODY */}
      <div className="max-h-[52vh] overflow-y-auto pr-1">
        {tab === 'resumo' && (
          <div className="space-y-4">
            {counterCards.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {counterCards.map((c, i) => (
                  <div key={i} className={`flex items-center gap-3 rounded-xl border p-3 ${c.tone === 'danger' ? 'bg-danger-soft border-danger/30' : 'bg-warning-soft border-warning/30'}`}>
                    <div className="w-9 h-9 shrink-0 grid place-items-center rounded-lg bg-surface-2 text-base">{c.ic}</div>
                    <div>
                      <div className={`text-xl font-bold font-mono leading-none ${c.tone === 'danger' ? 'text-danger' : 'text-warning'}`}>{c.n}</div>
                      <div className="text-2xs text-subtle mt-0.5">{c.l}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <div className="text-2xs uppercase tracking-wide text-subtle mb-2.5 px-0.5">Comandos capturados — em ordem</div>
              {alerts.length === 0 ? (
                <div className="rounded-xl border border-success/25 bg-success-soft px-4 py-6 text-center">
                  <div className="text-2xl mb-1">✓</div>
                  <p className="text-sm text-success font-medium">Nenhum comando suspeito até agora</p>
                  <p className="text-xs text-subtle mt-1">Atalhos, cópia, colagem e saídas de foco apareceriam aqui.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {alerts.map((a, i) => {
                    const tone = SEV_TONE[a.sev]
                    const cls = tone === 'danger' ? 'bg-danger-soft border-danger/25' : tone === 'warning' ? 'bg-warning-soft border-warning/25' : 'bg-surface-2 border-border'
                    const ttone = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-text'
                    return (
                      <div key={i} className={`flex items-center gap-3 rounded-xl border p-3 ${cls}`}>
                        <div className="w-9 h-9 shrink-0 grid place-items-center rounded-lg bg-surface-2 text-base">{a.icon}</div>
                        <div className="flex-1 min-w-0">
                          <div className={`text-sm font-semibold flex items-center gap-2 flex-wrap ${ttone}`}>
                            {a.label}
                            {a.count > 1 && <span className="font-mono text-xs font-bold rounded-full px-1.5 py-0.5 bg-surface-2 text-danger border border-danger/30">×{a.count}</span>}
                            {a.kind === 'focus' && a.pauses !== false && <span className="text-xs font-semibold uppercase rounded-full px-2 py-0.5 bg-surface-2 text-warning border border-warning/30">pausou a prova</span>}
                            {a.kind === 'focus' && a.pauses === false && a.badge && <span className="text-xs font-semibold uppercase rounded-full px-2 py-0.5 bg-surface-2 text-subtle border border-border">{a.badge}</span>}
                          </div>
                          {(a.mods || a.key) && a.kind !== 'focus' && <div className="text-2xs text-subtle mt-0.5 font-mono">{[a.mods, a.key].filter(Boolean).join('+')}</div>}
                          {a.detail && <div className="text-2xs text-muted mt-0.5 break-words" data-testid="session-change-detail">{a.detail}</div>}
                        </div>
                        <div className="font-mono text-2xs text-subtle whitespace-nowrap">{hhmmss(a.lastT || a.t)}</div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* TIMELINE */}
            <div className="rounded-xl border border-border bg-surface-2 p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-2xs uppercase tracking-wide text-subtle">Ritmo de atividade · últimos 5 min</span>
                <span className="text-xs text-subtle flex gap-3">
                  <span className="inline-flex items-center gap-1"><b className="w-2 h-2 rounded-sm inline-block bg-primary" />teclas</span>
                  <span className="inline-flex items-center gap-1"><b className="w-2 h-2 rounded-sm inline-block bg-danger" />suspeito</span>
                </span>
              </div>
              <div className="flex items-end gap-0.5 h-14">
                {timeline.arr.map((b, i) => (
                  <div key={i} className={`flex-1 rounded-t-sm ${b.sus ? 'bg-danger' : 'bg-primary'} ${b.count ? 'opacity-90' : 'opacity-20'}`} style={{ height: `${Math.max(6, (b.count / timeline.max) * 100)}%` }} title={`${b.count} evento(s)`} />
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'stream' && (
          <div>
            <p className="text-[0.71875rem] text-subtle mb-3">Eventos agrupados na ordem em que aconteceram: digitação normal vira um bloco só; cada comando fica destacado. “Só suspeitos” esconde os blocos de digitação.</p>
            {stream.length === 0 && !loading && <p className="text-sm text-muted text-center py-8">{emptyText}</p>}
            <div className="space-y-2">
              {stream.map((seg, i) => {
                if (seg.type === 'typing') {
                  if (susOnly) return null
                  return (
                    <div key={i} className="flex items-center gap-3 rounded-xl border border-border bg-surface-2 p-2.5">
                      <div className="w-8 h-8 shrink-0 grid place-items-center rounded-lg bg-surface text-sm">⌨</div>
                      <div className="flex-1 min-w-0">
                        <div className="font-mono text-[0.8125rem] text-text break-words leading-snug">{seg.text.trim() || <span className="text-subtle">(teclas sem campo de texto)</span>}</div>
                        <div className="text-2xs text-subtle mt-0.5">{seg.keys} tecla(s){seg.corr ? ` · ${seg.corr} correção(ões)` : ''} · {hhmmss(seg.start)}{seg.end !== seg.start ? ` → ${hhmmss(seg.end)}` : ''}</div>
                      </div>
                    </div>
                  )
                }
                const tone = SEV_TONE[seg.sev]
                const cls = tone === 'danger' ? 'bg-danger-soft border-danger/28' : tone === 'warning' ? 'bg-warning-soft border-warning/28' : 'bg-surface-2 border-border'
                const ttone = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-muted'
                return (
                  <div key={i} className={`flex items-center gap-3 rounded-xl border p-2.5 ${cls}`}>
                    <div className="w-8 h-8 shrink-0 grid place-items-center rounded-lg bg-surface text-sm">{seg.icon}</div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-[0.8125rem] font-semibold flex items-center gap-2 flex-wrap ${ttone}`}>
                        {seg.label}
                        {seg.count > 1 && <span className="font-mono text-xs font-bold rounded-full px-1.5 bg-surface-2 text-danger border border-danger/30">×{seg.count}</span>}
                        {(seg.mods || seg.key) && seg.kind !== 'focus' && <span className="font-mono text-xs text-subtle bg-surface border border-border rounded px-1.5">{[seg.mods, seg.key].filter(Boolean).join('+')}</span>}
                      </div>
                      {seg.detail && <div className="text-2xs text-muted mt-0.5 break-words">{seg.detail}</div>}
                    </div>
                    <div className="font-mono text-2xs text-subtle whitespace-nowrap">{hhmmss(seg.t)}</div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* FOOT */}
      <div className="flex items-center gap-2 pt-2 border-t border-border text-[0.71875rem] text-subtle">
        <span className="text-success">●</span> Captura ativa · atualiza a cada 2s
        <Button size="sm" variant="secondary" className="ml-auto" onClick={() => exportKeystrokesCsv(events, row?.name)}>Exportar histórico (CSV)</Button>
      </div>
    </div>
  )
}

export default function MonitorPage() {
  const auth = useAuth()?.auth || {}
  // "Ver respostas" mostra o gabarito e o acerto de cada questão (é nota): some para quem
  // acompanha a prova sem ler nota (Professor auxiliar; o servidor responde 403).
  const canSeeAnswers = canReadStudentGrades(auth)
  // Liberar nota, Ver resultados, Analytics e corrigir, anular ou trocar questão mexem em
  // nota (page.results; trocar também lê o banco de questões, page.exams). O Professor
  // auxiliar acompanha a prova sem esses botões (o servidor responderia 403).
  const canResults = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_RESULTS)
  // A agenda da aplicação (POST .../schedule) é de page.exams e não vale para conta só de
  // leitura: sem isso, o aviso do Monitor aparece sem os botões (P3-S12).
  const canSchedule = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_EXAMS) && auth.readOnly !== true
  const canReplaceQuestion = canResults && canAccessAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_EXAMS)
  // A marca do gabarito em "Ver questão" (contestações) só para quem corrige a questão ou
  // prepara a prova; o servidor manda a questão sem a correta para o Professor auxiliar.
  const canSeeAnswerKey = canResults || canAccessAdminPermission(auth, ADMIN_PERMISSIONS.PAGE_EXAMS)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { courseId: activeCourseId, courseName, className: activeClassName } = useAdminWorkspace()
  const { data: classes, refetch: refetchClasses } = useApi(`/api/admin/classes?courseId=${encodeURIComponent(activeCourseId)}&studentClass=${encodeURIComponent(activeClassName)}`)
  const [className, setClassName] = useState(activeClassName)
  const [courseId, setCourseId] = useState(activeCourseId)
  const [examKey, setExamKey] = useState('')
  const [applicationId, setApplicationId] = useState('')
  const [applications, setApplications] = useState([])
  // Turma cujas aplicações já chegaram do servidor: antes disso a lista vazia não quer
  // dizer "sem aplicação" e a aplicação pedida no link (Materiais, Provas) não se perde.
  const [applicationsLoadedFor, setApplicationsLoadedFor] = useState('')
  const [applicationCatalog, setApplicationCatalog] = useState([])
  const [applicationChooserOpen, setApplicationChooserOpen] = useState(false)
  const [applicationChooserLoading, setApplicationChooserLoading] = useState(false)
  const [applicationSearch, setApplicationSearch] = useState('')
  const [finishOpen, setFinishOpen] = useState(false)
  const [finishSummary, setFinishSummary] = useState(null)
  const [finishBusy, setFinishBusy] = useState(null)
  const [releaseBusy, setReleaseBusy] = useState(false)
  // Diálogo aberto no lugar das caixas do navegador (C12 do P3, fundação C0a): o prompt e
  // o confirm congelavam a página, e o polling do Monitor parava junto. { kind:
  // 'message'|'time'|'version'|'release', email, name, value }.
  const [actionDialog, setActionDialog] = useState(null)
  const [reportGroups, setReportGroups] = useState([])
  const [reportTotal, setReportTotal] = useState(0)
  const [previewIssue, setPreviewIssue] = useState(null)
  const [correctIssue, setCorrectIssue] = useState(null)
  const [annulIssue, setAnnulIssue] = useState(null)
  const [replaceIssue, setReplaceIssue] = useState(null)
  const [bankQuestions, setBankQuestions] = useState([])
  const [issueBusy, setIssueBusy] = useState(null)
  const [rows, setRows] = useState([])
  const [rowsSyncedAt, setRowsSyncedAt] = useState(() => Date.now())
  const [waitMinutes, setWaitMinutes] = useState(DEFAULT_WAITING_ROOM_MINUTES)
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [analytics, setAnalytics] = useState(null)
  const [messageHistory, setMessageHistory] = useState([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [answersFor, setAnswersFor] = useState(null) // aluno cuja prova/respostas está aberta
  const [keystrokeWatch, setKeystrokeWatch] = useState(null) // { email, name }
  const [keystrokeEvents, setKeystrokeEvents] = useState([])
  const [keystrokeLoading, setKeystrokeLoading] = useState(false)
  const [keystrokeLogs, setKeystrokeLogs] = useState(null) // eventos de foco da resposta da digitação ao vivo
  const [err, setErr] = useState(null)
  const toast = useToast()
  // view=summary: sem as versões da prova e as contestações, que o Monitor não lê da lista
  // (consultada a cada 5 s).
  const activeApplicationsPath = `/api/admin/exam-applications?courseId=${encodeURIComponent(activeCourseId)}&studentClass=${encodeURIComponent(activeClassName)}&view=summary`
  const activeApplicationsRequest = useApi(activeApplicationsPath, [activeCourseId, activeClassName], { pollMs: 5000 })

  const courseClasses = useMemo(() => (classes || []).filter((c) => !activeCourseId || c.courseId === activeCourseId), [classes, activeCourseId])
  const activeApplications = useMemo(() => (activeApplicationsRequest.data?.applications || [])
    .filter((application) => ACTIVE_EXAM_STATUSES.has(application.status))
    .sort((a, b) => (ACTIVE_EXAM_STATUS_PRIORITY[a.status] ?? 99) - (ACTIVE_EXAM_STATUS_PRIORITY[b.status] ?? 99) || applicationTime(b) - applicationTime(a)), [activeApplicationsRequest.data])
  const selectedClass = useMemo(() => courseClasses.find((c) => c.name === className && (!courseId || c.courseId === courseId)), [courseClasses, className, courseId])
  const selectedApplication = useMemo(() => applications.find((item) => item.id === applicationId) || null, [applications, applicationId])
  // Versão atual do token no servidor (a lista da turma é consultada a cada 5 s): se
  // outro navegador trocou o token, o painel deixa de mostrar o guardado nesta aba.
  const liveApplication = useMemo(() => (activeApplicationsRequest.data?.applications || []).find((item) => item.id === applicationId) || null, [activeApplicationsRequest.data, applicationId])
  const tokenIssuedAt = (liveApplication || selectedApplication)?.accessTokenIssuedAt || ''
  // Versões que a aplicação tem (A, B...): o diálogo da versão só oferece essas (D20).
  const monitorVersionLabels = (liveApplication || selectedApplication)?.versionLabels || EMPTY_LIST
  // Registro do teclado da aplicação (H8b): a coluna diz o que mostra ('nada': desligado).
  const keystrokeMode = normalizeKeystrokeMode((liveApplication || selectedApplication)?.keystrokeMode)
  // Aplicação de antes desta versão: o que ela já guardou é a digitação completa.
  const keystrokeLegacy = (liveApplication || selectedApplication)?.keystrokeModeLegacy === true
  // Queda do servidor com a prova correndo (H3b): o aviso (uma linha por queda) e as
  // pausas da queda vêm da lista consultada a cada 5 s, porque a compensação acontece
  // no servidor.
  const outageNotice = useMemo(() => serverOutageNotices(liveApplication || selectedApplication), [liveApplication, selectedApplication])
  // Agendamento (P3-S12): o servidor abre e fecha a aplicação agendada sozinho. A lista
  // consultada a cada 5 s traz o status novo; a aplicação da tela passa a ele (e a turma é
  // relida) para o Monitor mostrar "em andamento" ou "encerrada" sem recarregar a página.
  useEffect(() => {
    if (!liveApplication || !selectedApplication || liveApplication.id !== selectedApplication.id) return
    if (liveApplication.status === selectedApplication.status && liveApplication.updatedAt === selectedApplication.updatedAt) return
    setApplications((items) => items.map((item) => (item.id === liveApplication.id ? { ...item, ...liveApplication, agendaView: liveApplication.agendaView } : item)))
    if (liveApplication.status !== selectedApplication.status) refetchClasses(true)
  }, [liveApplication, selectedApplication, refetchClasses])
  const scheduleApplication = liveApplication || selectedApplication
  // Sorteio por aluno (P3-S11): vem na lista das aplicações (sorteioView).
  const drawView = liveApplication?.sorteioView || selectedApplication?.sorteioView || null
  const selectedConfig = useMemo(() => {
    const current = selectedClass?.onlineExamConfigs?.[examKey] || {}
    if (!selectedApplication) return current
    const sameCurrentApplication = current.applicationId === selectedApplication.id
    return {
      ...(sameCurrentApplication ? current : {}),
      applicationId: selectedApplication.id,
      status: selectedApplication.status,
      onlineActive: ACTIVE_EXAM_STATUSES.has(selectedApplication.status),
      startTime: selectedApplication.startsAt,
      durationMinutes: selectedApplication.durationMinutes,
      timerEnabled: selectedApplication.timerEnabled,
      timerMode: selectedApplication.timerMode,
      globalTimeAdjustment: selectedApplication.globalTimeAdjustment,
      waitingRoomDuration: selectedApplication.waitingRoomDuration,
      pauses: withLiveOutagePauses(selectedApplication.pauses || [], liveApplication?.pauses),
      maxAttempts: selectedApplication.maxAttempts,
      requiresToken: selectedApplication.tokenEnabled === true,
    }
  }, [selectedClass, examKey, selectedApplication, liveApplication])
  const waitingStartsAt = Number(selectedConfig.startTime || 0)
  const waitingHasEnded = selectedConfig.status === 'waiting' && waitingStartsAt > 0 && clockNow >= waitingStartsAt
  const displayedStatus = waitingHasEnded ? 'running' : selectedConfig.status
  const waitingRemaining = selectedConfig.status === 'waiting' && waitingStartsAt > clockNow
    ? Math.ceil((waitingStartsAt - clockNow) / 1000)
    : null
  const monitorTimer = resolveMonitorTimer({ config: selectedConfig, rows, now: clockNow, rowsSyncedAt })
  const examHasStarted = monitorTimer.started
  const examRemaining = monitorTimer.remaining
  const applicationPrepared = selectedConfig.status === 'prepared'
  const applicationFinished = selectedConfig.status === 'finished'
  const activeExamOptions = useMemo(() => applications
    .filter((item) => !['cancelled'].includes(item.status))
    .map((application) => ({ key: application.examKey, application, config: { status: application.status } })), [applications])
  const applicationCatalogGroups = useMemo(() => {
    const groups = new Map()
    applicationCatalog
      .filter((application) => application.status !== 'cancelled')
      .filter((application) => matchesSearch([application.studentClass, application.examKey, examStatusLabel(application.status)], applicationSearch))
      .forEach((application) => {
        const key = `${application.courseId || ''}::${application.studentClass || 'Sem turma'}`
        if (!groups.has(key)) groups.set(key, { key, className: application.studentClass || 'Sem turma', applications: [] })
        groups.get(key).applications.push(application)
      })
    return [...groups.values()]
      .map((group) => ({ ...group, applications: group.applications.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)) }))
      .sort((a, b) => compareText(a.className, b.className))
  }, [applicationCatalog, applicationSearch])

  useEffect(() => {
    setCourseId(activeCourseId)
    setClassName(activeClassName)
    if (className && className !== activeClassName) {
      setExamKey('')
      setApplicationId('')
      setApplications([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCourseId, activeClassName, classes])

  useEffect(() => {
    if (!classes?.length) return
    const queryCourseId = searchParams.get('courseId') || activeCourseId
    const queryClassName = searchParams.get('className')
    const queryExamKey = searchParams.get('examKey')
    const queryApplicationId = searchParams.get('applicationId')
    if (queryClassName && (queryClassName !== activeClassName || queryCourseId !== activeCourseId)) return
    const match = (classes || []).find((c) => c.name === activeClassName && c.courseId === activeCourseId)
    if (!match) return
    setCourseId(activeCourseId)
    setClassName(activeClassName)
    if (queryExamKey) setExamKey(queryExamKey)
    if (queryApplicationId) setApplicationId(queryApplicationId)
  }, [classes, searchParams, activeCourseId, activeClassName])

  useEffect(() => {
    let cancelled = false
    if (!selectedClass) {
      setApplications([])
      return () => { cancelled = true }
    }
    const params = new URLSearchParams({ studentClass: selectedClass.name, courseId: selectedClass.courseId || courseId })
    const loadedKey = params.toString()
    api.get(`/api/admin/exam-applications?${loadedKey}&view=summary`)
      .then((response) => {
        if (cancelled) return
        setApplications(response.applications || [])
        setApplicationsLoadedFor(loadedKey)
      })
      .catch((error) => { if (!cancelled) setErr(error) })
    return () => { cancelled = true }
  }, [selectedClass, courseId])

  useEffect(() => {
    if (!selectedClass) return
    const classKey = new URLSearchParams({ studentClass: selectedClass.name, courseId: selectedClass.courseId || courseId }).toString()
    if (applicationsLoadedFor !== classKey) return
    const selected = activeExamOptions.find((item) => item.application.id === applicationId)
    if (selected) {
      if (examKey !== selected.key) setExamKey(selected.key)
      return
    }
    if (activeExamOptions.length > 0) {
      setApplicationId(activeExamOptions[0].application.id)
      setExamKey(activeExamOptions[0].key)
    } else {
      setApplicationId('')
      setExamKey('')
      setRows([])
    }
  }, [selectedClass, activeExamOptions, applicationId, examKey, applicationsLoadedFor, courseId])

  useEffect(() => {
    setWaitMinutes(DEFAULT_WAITING_ROOM_MINUTES)
  }, [className, examKey, applicationId])

  // Consulta do Monitor (situação dos alunos e contestações) a cada 3 s pelo usePolling
  // (fase 2, H2-D: DES-04, DES-09): uma por vez, pausa com a aba oculta, recuo de até 15 s
  // com o servidor fora e consulta na hora ao voltar. Antes era um setInterval: com o
  // servidor lento, as consultas se acumulavam. Depois de uma ação na tela, refreshMonitor()
  // consulta na hora (ou logo depois da que está em andamento).
  const monitorKey = className && examKey ? `${courseId}\u0000${className}\u0000${examKey}\u0000${applicationId}` : ''
  const monitorKeyRef = useRef(monitorKey)
  monitorKeyRef.current = monitorKey
  async function poll(requestOptions) {
    if (!className || !examKey) return true
    const requestKey = monitorKey
    try {
      const params = new URLSearchParams()
      if (courseId) params.set('courseId', courseId)
      if (applicationId) params.set('applicationId', applicationId)
      const qs = params.toString() ? `?${params.toString()}` : ''
      const [r, reports] = await Promise.all([
        api.get(`/api/admin/monitor-status/${encodeURIComponent(className)}/${encodeURIComponent(examKey)}${qs}`, requestOptions),
        applicationId
          ? api.get(`/api/admin/question-reports/${encodeURIComponent(className)}/${encodeURIComponent(examKey)}?applicationId=${encodeURIComponent(applicationId)}`, requestOptions)
          : Promise.resolve({ groups: [], totalOpen: 0 }),
      ])
      // Resposta da turma, prova ou aplicação anterior (trocadas durante a consulta): descarta.
      if (monitorKeyRef.current !== requestKey) return true
      setRows(Array.isArray(r) ? r : (r.monitorList || []))
      setReportGroups(reports.groups || [])
      setReportTotal(Number(reports.totalOpen || 0))
      setRowsSyncedAt(Date.now())
      setErr(null)
      return true
    } catch (e) {
      if (monitorKeyRef.current === requestKey) setErr(e)
      return false
    }
  }
  const monitorPolling = usePolling((requestOptions) => poll(requestOptions), {
    intervalMs: MONITOR_POLL_MS,
    enabled: !!(className && examKey),
    resetKey: monitorKey,
  })
  const refreshMonitor = monitorPolling.runNow

  useEffect(() => {
    setRows([])
    setReportGroups([])
    setReportTotal(0)
    setRowsSyncedAt(Date.now())
  }, [applicationId])

  useEffect(() => {
    const shouldTick = selectedConfig.status === 'waiting'
      || (selectedConfig.status === 'running' && selectedConfig.timerEnabled !== false)
    if (!shouldTick) return
    setClockNow(Date.now())
    const id = setInterval(() => setClockNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [selectedConfig.status, selectedConfig.startTime, selectedConfig.timerEnabled])

  // Digitação ao vivo (a cada 2 s, pelo usePolling): a primeira consulta traz as últimas
  // teclas; as seguintes pedem só as que chegaram depois do cursor do servidor (`after`,
  // o row_id da tabela: o seq do navegador recomeça quando o aluno recarrega a página) e
  // acrescentam, guardando as últimas KEYSTROKE_VIEW_LIMIT. Com hasMore, busca de novo na
  // hora. Os eventos de foco do aluno (`logs`) vêm na mesma resposta. Trocar de aluno,
  // turma, prova ou aplicação recomeça do zero.
  const keystrokeEmail = keystrokeWatch?.email || ''
  const keystrokeKey = keystrokeEmail && className && examKey ? `${keystrokeEmail}\u0000${className}\u0000${examKey}\u0000${applicationId}` : ''
  const keystrokeKeyRef = useRef(keystrokeKey)
  keystrokeKeyRef.current = keystrokeKey
  const keystrokeCursor = useRef(null)
  useEffect(() => {
    keystrokeCursor.current = null
    setKeystrokeEvents([])
    setKeystrokeLogs(null)
  }, [keystrokeKey])

  async function fetchKeystrokes(requestOptions) {
    if (!keystrokeKey) return true
    const requestKey = keystrokeKey
    const after = keystrokeCursor.current
    try {
      const params = new URLSearchParams({ email: keystrokeEmail })
      if (applicationId) params.set('applicationId', applicationId)
      if (after !== null) params.set('after', String(after))
      const r = await api.get(`/api/admin/exam-keystrokes/${encodeURIComponent(className)}/${encodeURIComponent(examKey)}?${params.toString()}`, requestOptions)
      if (keystrokeKeyRef.current !== requestKey || keystrokeCursor.current !== after) return true
      const events = Array.isArray(r.events) ? r.events : []
      if (after === null) setKeystrokeEvents(events.slice(-KEYSTROKE_VIEW_LIMIT))
      else if (events.length) setKeystrokeEvents((current) => [...current, ...events].slice(-KEYSTROKE_VIEW_LIMIT))
      if (Array.isArray(r.logs)) setKeystrokeLogs(r.logs)
      // Servidor sem cursor (versão anterior): continua buscando as últimas a cada vez.
      const cursor = Number(r.cursor)
      keystrokeCursor.current = r.cursor !== undefined && r.cursor !== null && Number.isFinite(cursor) ? cursor : null
      if (r.hasMore === true && keystrokeCursor.current !== null) keystrokePolling.runNow()
      return true
    } catch (e) {
      if (keystrokeKeyRef.current === requestKey) setErr(e)
      return false
    } finally {
      if (keystrokeKeyRef.current === requestKey) setKeystrokeLoading(false)
    }
  }
  const keystrokePolling = usePolling((requestOptions) => fetchKeystrokes(requestOptions), {
    intervalMs: KEYSTROKE_POLL_MS,
    enabled: !!keystrokeKey,
    resetKey: keystrokeKey,
  })

  function openKeystrokeWatch(row) {
    setKeystrokeWatch({ email: row.email, name: row.name || displayEmail(row.email) })
    setKeystrokeEvents([])
    setKeystrokeLogs(null)
    setKeystrokeLoading(true)
  }

  async function control(action, extra = {}) {
    try {
      const response = applicationId
        ? await api.post(`/api/admin/exam-applications/${encodeURIComponent(applicationId)}/control`, { action, ...extra })
        : await api.post('/api/admin/server-exam-control', { studentClass: className, courseId, examKey, action, ...extra })
      if (response.application) {
        setApplications((items) => items.map((item) => item.id === response.application.id ? response.application : item))
      }
      // Encerramento repetido (outra aba já encerrou): avisa que nada mudou.
      const result = controlResultMessage(action, response)
      if (result.tone === 'info') toast.info(result.text)
      else toast.success(result.text)
      await refetchClasses(true)
      await activeApplicationsRequest.refetch(true)
      refreshMonitor()
      return response
    } catch (e) { toast.error(e.message); return null }
  }

  async function openFinishDecision() {
    if (!applicationId) return
    try {
      const response = await api.get(`/api/admin/exam-applications/${encodeURIComponent(applicationId)}/finish-summary`)
      setFinishSummary(response.summary || {})
      setFinishOpen(true)
    } catch (error) {
      toast.error(error.message)
    }
  }

  async function finishApplication(inProgressPolicy) {
    setFinishBusy(inProgressPolicy)
    const response = await control('finish', { inProgressPolicy })
    setFinishBusy(null)
    if (response) {
      setFinishOpen(false)
      setFinishSummary(null)
    }
  }

  async function dismissReports(group) {
    setIssueBusy(`dismiss-${group.questionNumber}`)
    try {
      await api.post('/api/admin/question-reports/resolve', {
        applicationId,
        questionNumber: group.questionNumber,
      })
      toast.success('Contestações marcadas como revisadas')
      refreshMonitor()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setIssueBusy(null)
    }
  }

  function openCorrection(group) {
    setCorrectIssue({ group, ...liveCorrectionDraft(group.question || {}) })
  }

  async function saveCorrection() {
    if (!correctIssue) return
    setIssueBusy('correct')
    try {
      await api.post('/api/admin/correct-live-question', {
        applicationId,
        questionNumber: correctIssue.group.questionNumber,
        question: {
          text: correctIssue.text,
          alternatives: correctIssue.alternatives,
          correctAnswer: correctIssue.correctAnswer,
        },
      })
      setCorrectIssue(null)
      toast.success('Questão corrigida. Os alunos foram avisados.')
      refreshMonitor()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setIssueBusy(null)
    }
  }

  async function annulQuestion() {
    if (!annulIssue) return
    setIssueBusy('annul')
    try {
      await api.post('/api/admin/annul-question', {
        applicationId,
        questionNumber: annulIssue.group.questionNumber,
        mode: annulIssue.mode,
        reason: annulIssue.reason,
      })
      setAnnulIssue(null)
      toast.success('Questão anulada e resultados recalculados.')
      refreshMonitor()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setIssueBusy(null)
    }
  }

  async function openReplacement(group) {
    try {
      const response = await api.get('/api/admin/question-bank')
      setBankQuestions(response.questions || [])
      setReplaceIssue({ group, bankQuestionKey: '', extraMinutes: 5, search: '' })
    } catch (error) {
      toast.error(error.message)
    }
  }

  async function replaceQuestion() {
    if (!replaceIssue?.bankQuestionKey) return
    setIssueBusy('replace')
    try {
      await api.post('/api/admin/replace-question', {
        applicationId,
        questionNumber: replaceIssue.group.questionNumber,
        bankQuestionKey: replaceIssue.bankQuestionKey,
        extraMinutes: Number(replaceIssue.extraMinutes) || 0,
      })
      setReplaceIssue(null)
      toast.success('Questão substituída. Os alunos receberão a nova questão em instantes.')
      await refetchClasses(true)
      refreshMonitor()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setIssueBusy(null)
    }
  }

  function startApplication() {
    if (selectedConfig.status === 'paused') return control('resume')
    if (selectedConfig.status === 'waiting') return control('start')
    const configuredWaitingSeconds = Math.max(0, Number(selectedApplication?.waitingRoomDuration ?? selectedConfig.waitingRoomDuration) || 0)
    if (configuredWaitingSeconds > 0) {
      return control('waiting', { waitingRoomDuration: configuredWaitingSeconds })
    }
    return control('start')
  }

  async function addTime(targetEmail = null, adjustmentMinutes = 5, reason = '') {
    try {
      const r = await api.post('/api/admin/adjust-student-time', { studentClass: className, courseId, examKey, applicationId, targetEmail, adjustmentMinutes, ...(reason ? { reason } : {}) })
      if (r?.appliesToNextAttempt) toast.info('Ajuste registrado: vale quando o aluno iniciar a tentativa.')
      else if (targetEmail) toast.success('Tempo do aluno ajustado')
      else {
        const feedback = classTimeExtraFeedback(r, adjustmentMinutes)
        toast[feedback.tone](feedback.message)
      }
      if (!targetEmail) await refetchClasses(true)
      refreshMonitor()
    } catch (e) { toast.error(e.message) }
  }

  function broadcast(targetEmail = null) {
    setActionDialog({ kind: 'message', email: targetEmail, name: targetEmail ? studentLabel(targetEmail) : '', value: '' })
  }

  // Erro do envio aparece no próprio diálogo (ConfirmDialog), que continua aberto com o texto.
  async function sendBroadcast(targetEmail, messageText) {
    if (!messageText) return
    await api.post('/api/admin/send-broadcast-message', { studentClass: className, courseId, examKey, applicationId, targetEmail, messageText })
    toast.success('Aviso enviado')
    setActionDialog(null)
    loadMessageHistory()
  }

  function studentLabel(email) {
    const row = rows.find((item) => item.email === email)
    return row?.name || displayEmail(email)
  }

  // Destino da mensagem individual no histórico: nome e e-mail, com 'sem e-mail' no lugar
  // do endereço interno do aluno sem e-mail (C1 / P4-S3).
  function messageTargetLabel(message) {
    const name = message.targetName || rows.find((item) => item.email === message.targetEmail)?.name || ''
    const shown = displayEmail(message.targetEmail)
    return name ? `${name} (${shown})` : shown
  }

  async function loadMessageHistory() {
    if (!className) return
    try {
      const qs = new URLSearchParams({ studentClass: className, courseId, examKey, applicationId }).toString()
      const r = await api.get(`/api/admin/message-history?${qs}`)
      setMessageHistory(r.messages || [])
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function openMessageHistory() {
    await loadMessageHistory()
    setHistoryOpen(true)
  }

  async function deleteMessageHistory(messageId = null) {
    try {
      await api.post('/api/admin/message-history/delete', { messageId, studentClass: className, courseId, examKey, applicationId })
      toast.success(messageId ? 'Mensagem removida do histórico' : 'Histórico limpo')
      loadMessageHistory()
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function waitingRoom() {
    await control('waiting', { waitingRoomDuration: Math.max(0, Number(waitMinutes) || 0) * 60 })
  }

  async function adjustWaiting(minutes) {
    await control('adjust_waiting', { adjustmentSeconds: minutes * 60 })
  }

  async function toggleApplicationChooser() {
    if (applicationChooserOpen) {
      setApplicationChooserOpen(false)
      return
    }
    setApplicationChooserOpen(true)
    setApplicationChooserLoading(true)
    setApplicationSearch('')
    try {
      const params = new URLSearchParams()
      if (activeCourseId) params.set('courseId', activeCourseId)
      if (activeClassName) params.set('studentClass', activeClassName)
      const response = await api.get(`/api/admin/exam-applications${params.toString() ? `?${params.toString()}` : ''}`)
      setApplicationCatalog(response.applications || [])
    } catch (error) {
      toast.error(error.message || 'Não foi possível carregar as aplicações')
    } finally {
      setApplicationChooserLoading(false)
    }
  }

  function selectApplication(application, availableApplications) {
    if (application.courseId !== activeCourseId || application.studentClass !== activeClassName) return toast.error('A aplicação não pertence à turma ativa')
    const nextClass = courseClasses.find((item) => item.name === application.studentClass && (!application.courseId || item.courseId === application.courseId))
    if (!nextClass) return toast.error('A turma desta aplicação não está disponível neste curso')
    const classApplications = (availableApplications || []).filter((item) => item.studentClass === application.studentClass && item.courseId === application.courseId)
    setCourseId(application.courseId || nextClass.courseId || activeCourseId)
    setClassName(application.studentClass)
    setApplications(classApplications.length > 0 ? classApplications : [application])
    setExamKey(application.examKey || '')
    setApplicationId(application.id)
    setApplicationChooserOpen(false)
    setApplicationSearch('')
  }

  function selectCatalogApplication(application) {
    selectApplication(application, applicationCatalog)
  }

  function resumeActiveApplication(application) {
    selectApplication(application, activeApplicationsRequest.data?.applications || activeApplications)
  }

  async function unlock(email) {
    try { await api.post('/api/admin/unlock-student-focus', { studentEmail: email, studentClass: className, courseId, examKey, applicationId }); toast.success('Aluno desbloqueado'); refreshMonitor() }
    catch (e) { toast.error(e.message) }
  }

  // Cancelar não envia nada (com o prompt, Cancelar virava um ajuste de 0 minutos).
  function adjustOne(email) {
    setActionDialog({ kind: 'time', email, name: studentLabel(email), value: '5' })
  }

  async function confirmAdjustOne(reason) {
    const minutes = parseAdjustMinutes(actionDialog?.value)
    if (minutes === null) return
    const email = actionDialog.email
    setActionDialog(null)
    await addTime(email, minutes, reason || '')
  }

  function assignVersion(email, currentVersion) {
    setActionDialog({ kind: 'version', email, name: studentLabel(email), value: currentVersion || 'A', versions: monitorVersionLabels })
  }

  // Ações por aluno (P3-S8: AVA-14; D18 do P3): recolher a prova em andamento, reabrir a
  // entrega e dar uma tentativa extra, todas pelo ConfirmDialog e pela rota attempt-action.
  // O erro do servidor fica no diálogo (ele continua aberto); a tentativa vencida que o
  // servidor entregou pelo fim do tempo fecha o diálogo com o aviso.
  function openStudentAction(kind, row) {
    const initial = kind === 'extra' ? '1' : kind === 'invalidate' ? 'zero' : ''
    setActionDialog({ kind, email: row.email, name: row.name || displayEmail(row.email), value: initial, row })
  }

  async function confirmStudentAction(motivo) {
    const dialog = actionDialog
    if (!dialog) return
    const action = { collect: 'recolher', reopen: 'reabrir', extra: 'tentativa_extra', invalidate: 'anular', undoInvalidate: 'desfazer_anulacao' }[dialog.kind]
    const body = { action, studentEmail: dialog.email, ...(motivo ? { motivo } : {}) }
    if (dialog.kind === 'invalidate') body.decisao = dialog.value === 'desconsiderar' ? 'desconsiderar' : 'zero'
    if (dialog.kind === 'extra') {
      const extra = parseExtraAttempts(dialog.value)
      if (extra === null) return
      body.extraAttempts = extra
    }
    let response
    try {
      response = await api.post(`/api/admin/exam-applications/${encodeURIComponent(applicationId)}/attempt-action`, body)
    } catch (error) {
      if (error?.data?.attemptFinalized) {
        toast.info(error.message)
        setActionDialog(null)
        refreshMonitor()
        return
      }
      throw error
    }
    const who = dialog.name || displayEmail(dialog.email)
    if (dialog.kind === 'collect') {
      const answered = Number(response?.submission?.answeredCount || 0)
      toast.success(`Prova de ${who} recolhida com ${answered} ${answered === 1 ? 'resposta salva' : 'respostas salvas'}.`)
    } else if (dialog.kind === 'reopen') {
      const minutes = response?.state?.remainingMinutes
      toast.success(minutes == null ? `Prova de ${who} reaberta.` : `Prova de ${who} reaberta com ${minutes} min para terminar.`)
    } else if (dialog.kind === 'invalidate') {
      const zero = response?.submission?.integrity === 'zero'
      const collected = response?.submission?.recolhida ? 'A prova foi recolhida e a tentativa ' : 'A tentativa '
      toast.success(`${collected}de ${who} foi anulada: ${zero ? 'vale nota zero' : 'não conta na nota'}.`)
    } else if (dialog.kind === 'undoInvalidate') {
      toast.success(`Anulação desfeita: a tentativa de ${who} volta a contar como antes.`)
    } else {
      const total = response?.maxAttempts
      toast.success(total ? `${who} pode fazer ${total} tentativas nesta aplicação.` : `Tentativa extra registrada para ${who}.`)
    }
    setActionDialog(null)
    refreshMonitor()
  }

  // Anular por cola e desfazer (P3-S4a) mexem na nota: só com Resultados (page.results), e
  // também depois de encerrar a aplicação (o caso típico é descobrir depois).
  function studentActions(row) {
    if (selectedConfig.status === 'cancelled') return []
    const invalidation = canResults ? [
      row.canInvalidate && { id: 'invalidate', label: 'Anular tentativa', icon: Ban, onSelect: () => openStudentAction('invalidate', row) },
      row.canUndoInvalidation && { id: 'undoInvalidate', label: 'Desfazer anulação', icon: RotateCcw, onSelect: () => openStudentAction('undoInvalidate', row) },
    ] : []
    if (applicationFinished) return invalidation.filter(Boolean)
    return [
      row.attemptInProgress && { id: 'collect', label: 'Recolher prova', icon: Inbox, onSelect: () => openStudentAction('collect', row) },
      row.canReopen && { id: 'reopen', label: 'Reabrir prova', icon: RotateCcw, onSelect: () => openStudentAction('reopen', row) },
      Number(row.maxAttempts) > 0 && row.activeStudent !== false && { id: 'extra', label: 'Dar tentativa extra', icon: PlusCircle, onSelect: () => openStudentAction('extra', row) },
      ...invalidation,
    ].filter(Boolean)
  }

  async function confirmAssignVersion() {
    const version = normalizeVersionInput(actionDialog?.value)
    if (!version) return
    await api.post('/api/admin/assign-student-version', { studentEmail: actionDialog.email, examKey, applicationId, version })
    toast.success('Versão atribuída')
    setActionDialog(null)
    refreshMonitor()
  }

  async function loadAnalytics() {
    try { setAnalytics(await api.get(`/api/admin/exam-analytics/${encodeURIComponent(className)}/${encodeURIComponent(examKey)}?applicationId=${encodeURIComponent(applicationId)}`)) }
    catch (e) { toast.error(e.message) }
  }

  function goToResults() {
    const params = new URLSearchParams()
    if (courseId) params.set('courseId', courseId)
    if (className) params.set('studentClass', className)
    if (examKey) params.set('examKey', examKey)
    const qs = params.toString()
    navigate(qs ? `/resultados?${qs}` : '/resultados')
  }

  // Liberar notas (D20 do P3): o diálogo diz quantas notas vão para os alunos e quantas
  // ficam de fora por estarem aguardando a correção do professor; liberar manda só as
  // contadas. Quem espera a correção vem do servidor (awaitingCorrection, pela mesma regra
  // do calculador de notas: C1 do P3), nunca de correcao lido aqui: a entrega sem correcao
  // com questão para revisar espera; a anulada por cola não espera (vale a decisão).
  async function releaseGrades() {
    if (!applicationId) return
    setActionDialog({ kind: 'release', loading: true, ids: [], pendingCorrection: 0 })
    try {
      const params = new URLSearchParams()
      if (courseId) params.set('courseId', courseId)
      if (className) params.set('studentClass', className)
      // Só as entregas desta aplicação (antes vinham todas as da turma, com as questões).
      params.set('applicationId', applicationId)
      const list = await api.get(`/api/admin/submissions?${params.toString()}`)
      const subs = (Array.isArray(list) ? list : (list?.submissions || []))
        .filter((s) => String(s.applicationId || '') === String(applicationId) && s.gradePublished !== true)
      const pending = subs.filter((s) => s.awaitingCorrection === true)
      const ids = subs.filter((s) => !pending.includes(s)).map((s) => s.id)
      setActionDialog((current) => current && current.kind === 'release' ? { ...current, loading: false, ids, pendingCorrection: pending.length } : current)
    } catch (e) {
      setActionDialog((current) => current && current.kind === 'release' ? { ...current, loading: false, loadError: e.message || 'Não foi possível contar as notas.' } : current)
    }
  }

  async function confirmReleaseGrades() {
    const ids = actionDialog?.ids || []
    if (!applicationId || ids.length === 0) return
    setReleaseBusy(true)
    try {
      const res = await api.post('/api/admin/submissions/publish', { ids, published: true })
      let message = `${res.updated ?? ids.length} ${(res.updated ?? ids.length) === 1 ? 'nota liberada' : 'notas liberadas'} para os alunos.`
      // O servidor confere de novo: a entrega que passou a aguardar correção depois da
      // contagem (ou com nota inválida) fica de fora, e o professor fica sabendo.
      const skippedPending = Number(res.skippedPendingCorrection || 0)
      const skippedInvalid = Number(res.skippedInvalid || 0)
      if (skippedPending) message += skippedPending === 1 ? ' 1 entrega aguarda correção e ficou de fora.' : ` ${skippedPending} entregas aguardam correção e ficaram de fora.`
      if (skippedInvalid) message += skippedInvalid === 1 ? ' 1 entrega sem nota válida ficou de fora.' : ` ${skippedInvalid} entregas sem nota válida ficaram de fora.`
      toast.success(message)
      setActionDialog(null)
    } finally {
      setReleaseBusy(false)
    }
  }

  const totalStudents = rows.length
  const online = rows.filter((r) => ['online', 'active'].includes(r.status)).length
  const finished = rows.filter((r) => r.status === 'finished').length
  // Só quem começou uma tentativa nesta aplicação (antes contava todo aluno online).
  const started = rows.filter(rowStartedAttempt).length
  const alerts = rows.filter((r) => r.status === 'blur' || r.status === 'focus_locked' || r.focusLocked).length
  const absent = rows.filter((r) => ['absent', 'ausente'].includes(r.status)).length

  return (
    <PageContainer size="largo" className="space-y-6">
      <PageHeader title="Monitor Online" helpTopic="monitor" subtitle={`Acompanhe a prova em tempo real · ${courseName || activeCourseId} · ${activeClassName}.`}><RoomAddressButton /></PageHeader>
      {activeApplications.length > 0 && (
        <section className="border-y border-success/45 bg-success-soft/20" aria-labelledby="active-monitor-applications-title">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-success-soft text-success" aria-hidden>
                <MonitorPlay size={19} />
                <span className="absolute right-0 top-0 h-2.5 w-2.5 rounded-full bg-success ring-2 ring-bg" />
              </span>
              <div className="min-w-0">
                <h2 id="active-monitor-applications-title" className="font-semibold text-text">Provas em andamento agora</h2>
                <p className="text-xs text-muted">Acesse diretamente o acompanhamento sem procurar a turma novamente.</p>
              </div>
            </div>
            <Badge tone="success" dot>{activeApplications.length} {activeApplications.length === 1 ? 'ativa' : 'ativas'}</Badge>
          </div>
          <div className="divide-y divide-success/20 border-t border-success/25">
            {activeApplications.map((application) => (
              <button
                key={application.id}
                type="button"
                onClick={() => resumeActiveApplication(application)}
                className={`grid w-full gap-3 px-4 py-3 text-left transition hover:bg-success-soft/35 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center ${application.id === applicationId ? 'bg-success-soft/30' : ''}`}
              >
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="truncate text-sm text-text">{application.examKey}</strong>
                    <Badge tone={examStatusTone(application.status)} dot>{examStatusLabel(application.status)}</Badge>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span className="font-semibold text-text">Turma {application.studentClass || 'não informada'}</span>
                    <span>{formatApplicationTimestamp(application.startsAt || application.createdAt)}</span>
                  </span>
                </span>
                <span className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold text-success sm:justify-self-end">
                  {application.id === applicationId ? 'Monitor aberto' : 'Retomar monitor'} <ArrowRight size={16} />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div>
        <span className="mb-2 block text-sm font-semibold text-text">Aplicação monitorada</span>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-y border-border py-3 md:grid-cols-[auto_minmax(0,1fr)_auto]">
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-surface-2 text-muted" aria-hidden><MonitorPlay size={18} /></span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text">{selectedApplication?.examKey || 'Nenhuma aplicação selecionada'}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge tone="neutral">{className || 'Sem turma'}</Badge>
              {selectedApplication?.id && <span className="font-mono text-subtle">{selectedApplication.id.slice(0, 16)}</span>}
            </div>
          </div>
          <Button
            className="col-start-2 justify-self-start md:col-start-auto"
            variant="secondary"
            icon={ListFilter}
            onClick={toggleApplicationChooser}
            aria-expanded={applicationChooserOpen}
            aria-controls="monitor-application-chooser"
          >
            {selectedApplication ? 'Trocar aplicação' : 'Escolher aplicação'}
          </Button>
        </div>

        {applicationChooserOpen && (
          <div id="monitor-application-chooser" className="border-b border-border py-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <Input
                label="Buscar turma ou prova"
                type="search"
                placeholder="Ex.: 1DES ou FUTEC"
                value={applicationSearch}
                onChange={(event) => setApplicationSearch(event.target.value)}
              />
              <Button variant="ghost" onClick={() => setApplicationChooserOpen(false)}>Fechar</Button>
            </div>
            {applicationChooserLoading ? (
              <p className="py-5 text-sm text-muted">Carregando aplicações...</p>
            ) : applicationCatalogGroups.length === 0 ? (
              <p className="py-5 text-sm text-muted">Nenhuma aplicação encontrada.</p>
            ) : (
              <div className="mt-4 space-y-4">
                {applicationCatalogGroups.map((group) => (
                  <section key={group.key}>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <h3 className="text-xs font-semibold uppercase tracking-[.12em] text-muted">Turma {group.className}</h3>
                      <span className="text-xs text-subtle">{group.applications.length} {group.applications.length === 1 ? 'aplicação' : 'aplicações'}</span>
                    </div>
                    <div className="grid gap-2 lg:grid-cols-2">
                      {group.applications.map((application) => (
                        <Button
                          key={application.id}
                          variant="secondary"
                          className={`h-auto min-h-14 w-full justify-between px-3 py-2.5 text-left ${application.id === applicationId ? 'border-primary bg-primary-soft' : ''}`}
                          onClick={() => selectCatalogApplication(application)}
                        >
                          <span className="min-w-0">
                            <strong className="block truncate text-sm">{application.examKey}</strong>
                            <span className="mt-0.5 block text-xs font-normal text-muted">{formatApplicationTimestamp(application.createdAt)}</span>
                          </span>
                          <Badge tone={examStatusTone(application.status)} dot>{examStatusLabel(application.status)}</Badge>
                        </Button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
        )}

      </div>

      {!className || !examKey ? (
        <Card><EmptyState icon={Play} title={!className ? 'Selecione uma turma' : 'Nenhuma prova ativa selecionada'} description={!className ? 'Escolha a turma para ver somente as provas ativas dela.' : 'Prepare uma prova em Provas ou escolha uma avaliação ativa para monitorar.'} /></Card>
      ) : (
        <>
          <Card className={`p-4 ${applicationPrepared ? 'border-warning/55 bg-warning-soft/20' : ''} ${applicationFinished ? 'border-info/45 bg-info-soft/15' : ''}`}>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={examStatusTone(displayedStatus)} dot>{waitingHasEnded ? 'Prova liberada' : examStatusLabel(displayedStatus)}</Badge>
                  {applicationFinished && <Badge tone="neutral">Somente leitura</Badge>}
                  {selectedConfig.timerEnabled !== false && <Badge tone="info">{monitorTimer.collective ? 'Cronômetro coletivo' : 'Cronômetro por aluno'}</Badge>}
                  <span className="text-xs text-muted">Turma {className}</span>
                  <span className="text-xs text-muted">{examKey}</span>
                  {applicationId && <span className="text-xs font-mono text-subtle">{applicationId.slice(0, 12)}</span>}
                </div>
                <h2 className="text-lg font-bold text-text">{applicationFinished ? 'Aplicação encerrada — pronta para correção' : applicationPrepared ? 'Aplicação preparada — ainda não iniciada' : 'Aplicação online em acompanhamento'}</h2>
                <p className="text-sm text-muted">{applicationFinished ? 'A prova não está mais visível para os alunos. Nenhuma resposta pode ser enviada.' : applicationPrepared ? 'A prova ainda não aparece para os alunos. Inicie agora ou abra a sala de espera.' : 'A prova já está visível no portal do aluno enquanto permanecer ativa.'}</p>
                {applicationFinished && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-info/40 bg-info-soft px-3 py-2.5 text-sm text-info" role="status">
                    <CheckCircle2 size={17} className="mt-0.5 shrink-0" />
                    <span><strong>Aplicação encerrada.</strong> Os cronômetros foram congelados e o portal do aluno foi bloqueado. {finished} {finished === 1 ? 'entregou' : 'entregaram'} · {absent} {absent === 1 ? 'não entregou' : 'não entregaram'}.</span>
                  </div>
                )}
                {applicationPrepared && scheduleApplication?.agendaView?.estado !== 'agendada' && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/45 bg-warning-soft px-3 py-2.5 text-sm text-warning" role="status">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                    <span><strong>Não visível aos alunos.</strong> “Preparar” monta a aplicação; o aviso só será enviado depois de clicar em “Iniciar prova e avisar alunos” ou “Sala de espera”.</span>
                  </div>
                )}
                {drawView?.modo === 'por_aluno' && (
                  <p className="mt-2 text-sm text-text" data-testid="monitor-draw">
                    <strong>Sorteio por aluno:</strong> {drawSentence(drawView)} O progresso de cada um conta as questões que ele tirou.
                  </p>
                )}
                {scheduleApplication?.agendaView && (
                  <div className="mt-3">
                    <ApplicationScheduleBanner
                      application={scheduleApplication}
                      toast={toast}
                      canEdit={canSchedule}
                      onChanged={(application) => {
                        if (application) {
                          setApplications((items) => items.map((item) => (item.id === application.id
                            ? { ...item, status: application.status, updatedAt: application.updatedAt, agenda: application.agenda, agendaView: application.agendaView }
                            : item)))
                        }
                        activeApplicationsRequest.refetch(true)
                      }}
                    />
                  </div>
                )}
                {outageNotice && (
                  <div className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${outageNotice.compensated ? 'border-info/40 bg-info-soft text-info' : 'border-warning/45 bg-warning-soft text-warning'}`} role="status">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <strong>{outageNotice.title}</strong>
                      <ul className="mt-1 space-y-1">
                        {outageNotice.visible.map((item) => (
                          <li key={item.key} className={item.compensated ? '' : 'font-semibold'}>{item.text}</li>
                        ))}
                      </ul>
                      {outageNotice.hidden.length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer underline">{outageNotice.hidden.length === 1 ? 'Ver a outra queda' : `Ver as outras ${outageNotice.hidden.length} quedas`}</summary>
                          <ul className="mt-1 space-y-1">
                            {outageNotice.hidden.map((item) => <li key={item.key}>{item.text}</li>)}
                          </ul>
                        </details>
                      )}
                    </div>
                  </div>
                )}
                {waitingRemaining != null && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <p className="mr-1 font-mono text-lg font-bold tabular-nums text-warning">Liberação em {fmt(waitingRemaining)}</p>
                    <Button size="sm" variant="secondary" onClick={() => adjustWaiting(-1)}>−1 min</Button>
                    <Button size="sm" variant="secondary" onClick={() => adjustWaiting(1)}>+1 min</Button>
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="rounded-lg border border-border bg-surface-2 px-4 py-3 min-w-[190px]" aria-live="polite">
                  <p className="text-2xs font-semibold uppercase text-muted">{applicationFinished ? 'Aplicação' : monitorTimer.collective ? (examHasStarted ? 'Tempo restante' : 'Duração da prova') : (examHasStarted ? 'Menor tempo restante' : 'Duração por aluno')}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <Clock size={17} className={applicationFinished ? 'text-info' : examRemaining != null && examRemaining <= 300 && examHasStarted ? 'text-danger' : 'text-primary'} />
                    <span className={`font-mono text-xl font-bold tabular-nums ${applicationFinished ? 'text-info' : examRemaining != null && examRemaining <= 300 && examHasStarted ? 'text-danger' : 'text-text'}`}>
                      {applicationFinished ? 'Encerrada' : selectedConfig.timerEnabled === false ? 'Desativado' : fmt(examRemaining)}
                    </span>
                  </div>
                  {applicationFinished && (
                    <p className="mt-1 text-2xs text-subtle">Cronômetros parados no encerramento</p>
                  )}
                  {!applicationFinished && selectedConfig.timerEnabled !== false && (
                    <p className="mt-1 text-2xs text-subtle">
                      {monitorTimer.collective
                        ? (examHasStarted ? 'Cronômetro coletivo da turma' : 'Inicia após a sala de espera')
                        : (examHasStarted
                            ? `${monitorTimer.activeCount} ${monitorTimer.activeCount === 1 ? 'cronômetro individual em andamento' : 'cronômetros individuais em andamento'}`
                            : 'Começa quando cada aluno confirmar o início')}
                    </p>
                  )}
                </div>
                <ApplicationTokenPanel applicationId={applicationId} requiresToken={!!selectedConfig.requiresToken} closed={applicationFinished || selectedConfig.status === 'cancelled'} legacyToken={selectedConfig.accessToken || ''} tokenIssuedAt={tokenIssuedAt} />
              </div>
            </div>
          </Card>
          <div className="flex flex-wrap gap-2">
            {applicationFinished ? (
              <>
                {canResults && <Button icon={CheckCircle2} loading={releaseBusy} onClick={releaseGrades}>Liberar nota para o aluno</Button>}
                {canResults && <Button variant="secondary" icon={ArrowRight} onClick={goToResults}>Ver resultados</Button>}
                <Button variant="secondary" icon={History} onClick={openMessageHistory}>Histórico msgs</Button>
                {canResults && <Button variant="secondary" onClick={loadAnalytics}>Analytics</Button>}
              </>
            ) : (
              <>
                <Button icon={Play} disabled={selectedConfig.status === 'running' || waitingHasEnded} onClick={startApplication}>{applicationPrepared ? 'Iniciar prova e avisar alunos' : selectedConfig.status === 'waiting' ? (waitingHasEnded ? 'Prova liberada' : 'Iniciar agora') : selectedConfig.status === 'running' ? 'Prova iniciada' : selectedConfig.status === 'paused' ? 'Retomar prova' : 'Iniciar prova'}</Button>
                <Button variant="secondary" disabled={applicationPrepared} icon={selectedConfig.status === 'paused' ? Play : Pause} onClick={() => control(selectedConfig.status === 'paused' ? 'resume' : 'pause')}>{selectedConfig.status === 'paused' ? 'Retomar' : 'Pausar'}</Button>
                <Button variant="secondary" icon={Clock} onClick={waitingRoom}>{selectedConfig.status === 'waiting' ? 'Redefinir espera' : 'Sala de espera'}</Button>
                <Button variant="secondary" icon={Clock} onClick={() => addTime()}>+5 min</Button>
                <Button variant="secondary" icon={Send} onClick={() => broadcast()}>Aviso turma</Button>
                <Button variant="secondary" icon={History} onClick={openMessageHistory}>Histórico msgs</Button>
                {canResults && <Button variant="secondary" onClick={loadAnalytics}>Analytics</Button>}
                <Button variant="destructive" icon={Square} onClick={openFinishDecision}>Finalizar</Button>
              </>
            )}
          </div>
          {reportGroups.length > 0 && (
            <Card className="overflow-hidden border-warning/50">
              <div className="flex items-center gap-3 border-b border-border bg-warning-soft px-4 py-3 text-warning">
                <AlertTriangle className="h-5 w-5" />
                <div className="flex-1">
                  <h3 className="font-semibold">Contestações ({reportTotal})</h3>
                  <p className="text-xs opacity-90">Atualização automática pelo monitor, sem recarregar a página.</p>
                </div>
                <Badge tone="warning">{reportGroups.length} {reportGroups.length === 1 ? 'questão' : 'questões'}</Badge>
              </div>
              <div className="divide-y divide-border">
                {reportGroups.map((group) => {
                  const reasonSummary = Object.entries(group.reasons || {})
                    .map(([reason, count]) => `${count}× ${REPORT_REASON_LABELS[reason] || reason}`)
                    .join(', ')
                  return (
                    <div key={group.questionNumber} className="p-4">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-semibold text-text">Questão {group.questionPosition || group.questionNumber}</h4>
                            <Badge tone="warning">{group.count} {group.count === 1 ? 'aluno' : 'alunos'}</Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted">{reasonSummary}</p>
                          <p className="mt-2 line-clamp-2 text-sm text-text">{group.question?.questionText || group.question?.text || 'Enunciado indisponível'}</p>
                          <p className="mt-1 text-xs text-subtle">{group.reports.map((report) => report.studentName || displayEmail(report.studentEmail)).join(', ')}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="ghost" icon={Eye} onClick={() => setPreviewIssue(group)}>Ver questão</Button>
                          {canResults && <Button size="sm" variant="secondary" icon={Pencil} onClick={() => openCorrection(group)}>Corrigir</Button>}
                          <Button size="sm" variant="secondary" loading={issueBusy === `dismiss-${group.questionNumber}`} onClick={() => dismissReports(group)}>Descartar</Button>
                          {canResults && <Button size="sm" variant="secondary" icon={Ban} onClick={() => setAnnulIssue({ group, mode: 'remover_do_total', reason: '' })}>Anular...</Button>}
                          {canReplaceQuestion && <Button size="sm" icon={Library} onClick={() => openReplacement(group)}>Anular e substituir...</Button>}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="p-4"><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">Alunos</span><Users className="h-4 w-4 text-muted" /></div><div className="text-2xl font-bold text-text tabular-nums">{totalStudents}</div></Card>
            <Card className="p-4"><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">Online</span><Play className="h-4 w-4 text-success" /></div><div className="text-2xl font-bold text-success tabular-nums">{online}</div></Card>
            <Card className="p-4"><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">Iniciaram</span><Clock className="h-4 w-4 text-primary" /></div><div className="text-2xl font-bold text-primary tabular-nums">{started}</div></Card>
            <Card className="p-4"><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">Entregaram</span><CheckCircle2 className="h-4 w-4 text-info" /></div><div className="text-2xl font-bold text-info tabular-nums">{finished}</div></Card>
            <Card className="p-4"><div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">Alertas</span><AlertTriangle className="h-4 w-4 text-warning" /></div><div className="text-2xl font-bold text-warning tabular-nums">{alerts}</div><p className="text-xs text-subtle">{absent} ausentes</p></Card>
          </div>
          {err && <p className="text-sm text-danger">Erro ao atualizar: {err.message}</p>}
          {rows.some((r) => r.networkSharedIp) && (
            <p className="text-xs text-subtle" role="note">A rede da sala mostra o mesmo endereço para todos: o aviso de IP repetido fica desligado nesta prova.</p>
          )}
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-muted border-b border-border bg-surface-2">
                <th className="px-4 py-3 font-semibold">Aluno</th><th className="px-4 py-3 font-semibold">IP</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold">Versão</th><th className="px-4 py-3 font-semibold">Tempo</th><th className="px-4 py-3 font-semibold">Progresso</th><th className="px-4 py-3 font-semibold">{keystrokeColumnLabel(keystrokeMode, keystrokeLegacy)}</th><th className="px-4 py-3 font-semibold">Foco</th><th className="px-4 py-3 font-semibold">Ações</th>
              </tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  const st = STATUS[r.status] || ['neutral', r.status || '-']
                  const recentLogs = (r.logs || []).slice(-2).map(focusLogLabel)
                  const notStarted = rowTimerLabel(r, monitorTimer, fmt) === 'Não iniciou'
                  return (
                    <tr key={r.email || i} className="border-b border-border last:border-0">
                      <td className="px-4 py-3"><div className="font-medium text-text">{r.name || displayEmail(r.email)}</div><div className="text-xs text-muted">{displayEmail(r.email)}</div></td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs text-muted">{r.ip || '-'}</span>
                        {sameIpLabel(r, (person) => person?.name || displayEmail(person?.email)) && (
                          <p className="mt-1" title="Dois ou três alunos desta prova estão no mesmo endereço de rede, numa sala em que os outros têm endereços diferentes. Pode ser o mesmo aparelho."><Badge tone="warning">{sameIpLabel(r, (person) => person?.name || displayEmail(person?.email))}</Badge></p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={st[0]} dot>{st[1]}</Badge>
                        {attemptCountLabel(r) && <p className="mt-1 text-2xs font-medium text-muted">{attemptCountLabel(r)}</p>}
                        {r.status === 'time_over' && <p className="mt-1 text-2xs text-subtle">Entrega automática em instantes</p>}
                        {r.status === 'discarded' && <p className="mt-1 max-w-[220px] text-2xs text-subtle">Tentativa em andamento desconsiderada no encerramento</p>}
                        {r.status === 'finished' && deliveryLabel(r) && <p className={`mt-1 max-w-[220px] text-2xs ${deliveryTone(r) === 'warning' ? 'text-warning' : 'text-subtle'}`}>{deliveryLabel(r)}</p>}
                        {r.status !== 'finished' && r.reopenedAt && <p className="mt-1 max-w-[220px] text-2xs text-subtle">{reopenedRowLabel(r)}</p>}
                        {INTEGRITY_ROW_LABELS[r.integrity] && <p className="mt-1"><Badge tone="danger">{INTEGRITY_ROW_LABELS[r.integrity]}</Badge></p>}
                      </td>
                      <td className="px-4 py-3"><Button size="sm" variant="ghost" icon={GitBranch} onClick={() => assignVersion(r.email, r.assignedVersion)}>{r.assignedVersion || 'A'}</Button></td>
                      <td className={`px-4 py-3 ${notStarted ? 'text-xs text-subtle whitespace-nowrap' : 'font-mono text-muted'}`}>{rowTimerLabel(r, monitorTimer, fmt)}</td>
                      <td className="px-4 py-3 font-mono text-muted">{r.progress || '-'}</td>
                      <td className="px-4 py-3">
                        {keystrokeMode === 'nada' ? <span className="text-xs text-subtle">Desligado</span> : <button
                          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-surface-2"
                          onClick={() => openKeystrokeWatch(r)}
                          title={keystrokeWatchTitle(keystrokeMode, keystrokeLegacy)}
                        >
                          <Keyboard size={13} />
                          <span className="font-mono">{r.keystrokeCount || 0}</span>
                          {r.suspiciousCount > 0 && <Badge tone="danger">{r.suspiciousCount}</Badge>}
                        </button>}
                      </td>
                      <td className="px-4 py-3">
                        {r.focusLocked ? (
                          <div>
                            <Badge tone="danger">Bloqueado</Badge>
                            {r.focusLockReason && <p className="mt-1 max-w-[220px] text-2xs text-subtle">{lockReasonLabel(r.focusLockReason)}</p>}
                          </div>
                        ) : recentLogs.length > 0 ? <span className="text-xs text-muted">{recentLogs.join(' | ')}</span> : <span className="text-subtle">ok</span>}
                        {sessionRowBadges(r).map((badge) => (
                          <div key={badge.key} className="mt-1" title={badge.title}><Badge tone={badge.tone}>{badge.text}</Badge></div>
                        ))}
                        {r.fullscreenUnsupported && (
                          <div className="mt-1" title="O navegador do aluno não permite tela cheia (iPhone). A prova seguiu sem ela; foco e aba continuam monitorados."><Badge tone="info">Sem tela cheia</Badge></div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {applicationFinished ? (
                            <>
                              {canSeeAnswers && <Button size="sm" variant="secondary" icon={Eye} onClick={() => setAnswersFor(r)}>Ver respostas</Button>}
                              {studentActions(r).length > 0 && <MonitorRowMenu label={`Mais ações de ${r.name || displayEmail(r.email)}`} items={studentActions(r)} />}
                            </>
                          ) : (
                            <>
                              {canSeeAnswers && <Button size="sm" variant="secondary" icon={Eye} onClick={() => setAnswersFor(r)}>Ver respostas</Button>}
                              {r.focusLocked && <Button size="sm" variant="secondary" icon={Unlock} onClick={() => unlock(r.email)}>Foco</Button>}
                              <Button size="sm" variant="secondary" icon={Clock} onClick={() => adjustOne(r.email)}>Tempo</Button>
                              <Button size="sm" variant="secondary" icon={Send} onClick={() => broadcast(r.email)}>Msg</Button>
                              <MonitorRowMenu label={`Mais ações de ${r.name || displayEmail(r.email)}`} items={studentActions(r)} />
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {rows.length === 0 && <tr><td colSpan="9" className="py-6 text-center text-muted">Nenhum aluno cadastrado nesta turma.</td></tr>}
              </tbody>
            </table>
          </Card>
        </>
      )}
      <Modal
        open={!!keystrokeWatch}
        onClose={() => setKeystrokeWatch(null)}
        title={keystrokeLiveTitle(keystrokeMode, keystrokeLegacy, keystrokeWatch?.name)}
        description="Leitura dos comandos capturados. Atualiza a cada 2s."
        size="lg"
      >
        <KeystrokeViewer
          events={keystrokeEvents}
          logs={keystrokeLogs}
          row={rows.find((r) => r.email === keystrokeWatch?.email) || keystrokeWatch}
          loading={keystrokeLoading}
          emptyText={keystrokeLiveEmptyText(keystrokeMode, keystrokeLegacy)}
        />
      </Modal>
      <Modal open={!!previewIssue} onClose={() => setPreviewIssue(null)} title={`Questão ${previewIssue?.questionPosition || previewIssue?.questionNumber || ''}`} description={`${previewIssue?.count || 0} contestação(ões) recebida(s)`}>
        {previewIssue && (
          <div className="space-y-4">
            <Card className="p-4">
              <p className="font-medium text-text">{previewIssue.question?.questionText || previewIssue.question?.text}</p>
              <div className="mt-3 space-y-2">
                {(previewIssue.question?.alternatives || []).map((alternative, index) => {
                  const letter = String(alternative.letter || String.fromCharCode(65 + index)).toUpperCase()
                  const correct = canSeeAnswerKey && (letter === String(previewIssue.question?.correctAnswer || '').toUpperCase() || alternative.isCorrect === true)
                  return <div key={letter} className={`rounded-md border p-3 text-sm ${correct ? 'border-success/50 bg-success-soft text-success' : 'border-border text-text'}`}><strong>{letter})</strong> {alternative.text} {correct && '— gabarito'}</div>
                })}
              </div>
              {!canSeeAnswerKey && <p className="mt-3 text-xs text-muted">O gabarito não aparece para o seu papel.</p>}
            </Card>
            <div className="space-y-2">
              {previewIssue.reports?.map((report) => (
                <div key={report.id} className="rounded-md border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><strong className="text-text">{report.studentName || displayEmail(report.studentEmail)}</strong><Badge tone="warning">{REPORT_REASON_LABELS[report.reason] || report.reason}</Badge></div>
                  {report.text && <p className="mt-2 text-muted">{report.text}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!correctIssue}
        onClose={() => !issueBusy && setCorrectIssue(null)}
        title={`Corrigir questão ${correctIssue?.group?.questionPosition || correctIssue?.group?.questionNumber || ''}`}
        description="A alteração vale para esta aplicação. Alunos e entregas já realizadas serão atualizados."
        footer={<><Button variant="ghost" onClick={() => setCorrectIssue(null)} disabled={!!issueBusy}>Cancelar</Button><Button icon={Pencil} onClick={saveCorrection} loading={issueBusy === 'correct'}>Salvar correção e avisar</Button></>}
      >
        {correctIssue && (
          <div className="space-y-4">
            <Textarea label="Enunciado" value={correctIssue.text} onChange={(event) => setCorrectIssue((current) => ({ ...current, text: event.target.value }))} />
            <div className="space-y-2">
              <p className="text-sm font-medium text-text">Alternativas e gabarito</p>
              {correctIssue.alternatives.map((alternative, index) => (
                <div key={alternative.letter} className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-2 rounded-lg border border-border p-2">
                  <input type="radio" name="live-correct-answer" checked={correctIssue.correctAnswer === alternative.letter} onChange={() => setCorrectIssue((current) => ({ ...current, correctAnswer: alternative.letter }))} aria-label={`Marcar ${alternative.letter} como correta`} />
                  <span className="w-5 text-sm font-semibold text-text" aria-hidden="true">{alternative.letter})</span>
                  <Input value={alternative.text} onChange={(event) => setCorrectIssue((current) => ({ ...current, alternatives: current.alternatives.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item) }))} aria-label={`Texto da alternativa ${alternative.letter}`} />
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!annulIssue}
        onClose={() => !issueBusy && setAnnulIssue(null)}
        title={`Anular questão ${annulIssue?.group?.questionPosition || annulIssue?.group?.questionNumber || ''}?`}
        description="A recorreção de entregas existentes será automática."
        footer={<><Button variant="ghost" onClick={() => setAnnulIssue(null)} disabled={!!issueBusy}>Cancelar</Button><Button variant="destructive" icon={Ban} onClick={annulQuestion} loading={issueBusy === 'annul'}>Anular e avisar alunos</Button></>}
      >
        {annulIssue && <div className="space-y-4">
          <Select label="Como calcular a nota?" value={annulIssue.mode} onChange={(event) => setAnnulIssue((current) => ({ ...current, mode: event.target.value }))}>
            <option value="remover_do_total">Remover a questão do total</option>
            <option value="ponto_para_todos">Dar o ponto para todos</option>
          </Select>
          <Textarea label="Motivo da anulação" value={annulIssue.reason} maxLength={300} onChange={(event) => setAnnulIssue((current) => ({ ...current, reason: event.target.value }))} />
        </div>}
      </Modal>

      <Modal
        open={!!replaceIssue}
        onClose={() => !issueBusy && setReplaceIssue(null)}
        title={`Substituir questão ${replaceIssue?.group?.questionPosition || replaceIssue?.group?.questionNumber || ''}`}
        description="A original será anulada e a nova questão aparecerá no final da prova."
        size="lg"
        footer={<><Button variant="ghost" onClick={() => setReplaceIssue(null)} disabled={!!issueBusy}>Cancelar</Button><Button icon={Library} onClick={replaceQuestion} loading={issueBusy === 'replace'} disabled={!replaceIssue?.bankQuestionKey || displayedStatus !== 'running' || (examRemaining != null && examRemaining < 300)}>Confirmar substituição</Button></>}
      >
        {replaceIssue && <div className="space-y-4">
          {(displayedStatus !== 'running' || (examRemaining != null && examRemaining < 300)) && (
            <div className="rounded-lg border border-danger/50 bg-danger-soft p-3 text-sm text-danger">Não é possível substituir agora — tempo restante insuficiente ou prova pausada.</div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Buscar no banco" value={replaceIssue.search} onChange={(event) => setReplaceIssue((current) => ({ ...current, search: event.target.value }))} />
            <Input label="Minutos extras para a turma" type="number" min="0" max="30" value={replaceIssue.extraMinutes} onChange={(event) => setReplaceIssue((current) => ({ ...current, extraMinutes: event.target.value }))} />
          </div>
          <p className="text-xs text-subtle">O tempo extra compensa os alunos que já tinham respondido à questão anulada.</p>
          <div className="max-h-[380px] space-y-2 overflow-auto">
            {bankQuestions.filter((question) => matchesSearch(question.questionText, replaceIssue.search)).map((question) => (
              <label key={question.key} className={`block cursor-pointer rounded-lg border p-3 ${replaceIssue.bankQuestionKey === question.key ? 'border-primary bg-primary-soft' : 'border-border hover:bg-surface-2'}`}>
                <div className="flex items-start gap-3">
                  <input type="radio" name="replacement-question" className="mt-1" checked={replaceIssue.bankQuestionKey === question.key} onChange={() => setReplaceIssue((current) => ({ ...current, bankQuestionKey: question.key }))} />
                  <div><p className="text-sm font-medium text-text">{question.questionText}</p><p className="mt-1 text-xs text-subtle">{questionTypeLabel(question.type)} · {question.category || 'Geral'} · resposta {answerSummary(question) || '-'}</p></div>
                </div>
              </label>
            ))}
            {bankQuestions.filter((question) => matchesSearch(question.questionText, replaceIssue.search)).length === 0 && (
              <EmptyState icon={Library} title="Nenhuma questão compatível no banco" description="Importe ou crie questões em Provas antes de fazer a substituição." />
            )}
          </div>
        </div>}
      </Modal>

      <Modal open={!!analytics} onClose={() => setAnalytics(null)} title="Analytics da prova" description={`${className} - ${examKey}`}>
        {analytics && <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Card className="p-3"><span className="text-xs text-muted">Entregas</span><div className="text-2xl font-bold text-text">{analytics.totalSubmissions}</div></Card>
            <Card className="p-3"><span className="text-xs text-muted">Média</span><div className="text-2xl font-bold text-text">{fmtGrade(analytics.averageScore)}</div></Card>
            <Card className="p-3"><span className="text-xs text-muted">Perdas de foco</span><div className="text-2xl font-bold text-text">{analytics.proctoringSummary?.totalFocusLosses || 0}</div></Card>
          </div>
          <div className="space-y-2">
            {(analytics.questions || []).map((q) => <div key={q.questionNumber} className="flex items-center justify-between rounded-md border border-border p-3 text-sm"><span>Questão {q.questionNumber}</span><Badge tone={q.difficulty === 'alta' ? 'danger' : q.difficulty === 'media' ? 'warning' : 'success'}>{q.accuracyPercent}%</Badge></div>)}
          </div>
        </div>}
      </Modal>
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="Histórico de mensagens" description={`${className || '-'} - ${examKey || '-'}`}>
        <div className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" icon={Trash2} onClick={() => deleteMessageHistory(null)} disabled={messageHistory.length === 0}>Limpar histórico</Button>
          </div>
          <div className="space-y-2 max-h-[420px] overflow-auto">
            {messageHistory.map((m) => (
              <div key={m.id} className="rounded-lg border border-border p-3">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-text whitespace-pre-wrap">{m.messageText}</p>
                    <p className="text-xs text-subtle mt-1">
                      {m.targetEmail ? `Aluno: ${messageTargetLabel(m)}` : 'Turma toda'} - {m.createdAt ? new Date(m.createdAt).toLocaleString('pt-BR') : new Date(Number(m.timestamp || Date.now())).toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => deleteMessageHistory(m.id)}>Excluir</Button>
                </div>
              </div>
            ))}
            {messageHistory.length === 0 && <p className="text-sm text-muted text-center py-6">Nenhuma mensagem no histórico.</p>}
          </div>
        </div>
      </Modal>
      <FinishApplicationModal
        open={finishOpen}
        onClose={() => setFinishOpen(false)}
        summary={finishSummary}
        busy={finishBusy}
        onSubmit={() => finishApplication('submit')}
        onDiscard={() => finishApplication('discard')}
      />
      <StudentAnswersModal
        open={!!answersFor}
        onClose={() => setAnswersFor(null)}
        student={answersFor}
        className={className}
        courseId={courseId}
        examKey={examKey}
        applicationId={applicationId}
        onOpenResults={() => { setAnswersFor(null); goToResults() }}
      />
      <MonitorActionDialog
        dialog={actionDialog}
        // Só quem está ativo: o Monitor lista também quem foi desligado ou anonimizado
        // depois de entregar (activeStudent: false), e esses não recebem o aviso.
        studentCount={rows.filter((item) => item && item.activeStudent !== false).length}
        busy={releaseBusy}
        onChange={(value) => setActionDialog((current) => current && { ...current, value })}
        onClose={() => setActionDialog(null)}
        onSendMessage={(text) => sendBroadcast(actionDialog?.email || null, text)}
        onAdjustTime={confirmAdjustOne}
        onAssignVersion={confirmAssignVersion}
        onReleaseGrades={confirmReleaseGrades}
        onStudentAction={confirmStudentAction}
      />
    </PageContainer>
  )
}

// Limites do ajuste de tempo por aluno no diálogo (D20 do P3): de 30 minutos a menos a
// 120 a mais, em minutos inteiros e diferente de zero.
// O sorteio por aluno em uma frase (sorteioView do servidor). Um grupo sem filtro é a
// montagem inteira: "cada aluno recebe 3 de 4 questões da montagem.".
export function drawSentence(view) {
  const grupos = Array.isArray(view?.grupos) ? view.grupos : []
  const total = Number(view?.total) || 0
  const noun = (count) => (count === 1 ? 'questão' : 'questões')
  const unfiltered = (grupo) => !grupo?.filtro || Object.keys(grupo.filtro).length === 0
  if (grupos.length === 1 && unfiltered(grupos[0])) {
    return `cada aluno recebe ${grupos[0].quantidade} de ${grupos[0].disponiveis} ${noun(grupos[0].disponiveis)} da montagem.`
  }
  const partes = grupos.map((grupo) => `${grupo.quantidade} de ${grupo.disponiveis} ${grupo.descricao}`).join('; ')
  return `cada aluno recebe ${total} ${noun(total)} da montagem (${partes}).`
}

export const ADJUST_MINUTES_MIN = -30
export const ADJUST_MINUTES_MAX = 120
export const MONITOR_MESSAGE_MAX = 500
const VERSION_MAX_CHARS = 10

export function parseAdjustMinutes(value) {
  const text = String(value ?? '').trim().replace(/^\u2212/, '-')
  if (!/^[+-]?\d+$/.test(text)) return null
  const minutes = Number(text)
  if (!Number.isInteger(minutes) || minutes === 0) return null
  if (minutes < ADJUST_MINUTES_MIN || minutes > ADJUST_MINUTES_MAX) return null
  return minutes
}

export function normalizeVersionInput(value) {
  return String(value ?? '').trim().toUpperCase().slice(0, VERSION_MAX_CHARS)
}

// Modelos prontos do aviso (D20 do P3): um clique preenche o texto, que ainda pode ser
// editado antes de enviar.
export const MESSAGE_TEMPLATES = ['Faltam 10 minutos', 'Confira se respondeu todas', 'Levante a mão se precisar de ajuda']
// Atalhos do ajuste de tempo (D20): trocam o valor do campo.
export const ADJUST_PRESETS = [-5, 5, 10]
const ADJUST_REASON_MAX = 300
const STUDENT_ACTION_REASON_MAX = 500
// Tentativas extras por vez no Monitor (o servidor recusa passar de 5 no total).
export const EXTRA_ATTEMPTS_MAX = 5

export function parseExtraAttempts(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) return null
  const count = Number(text)
  return count >= 1 && count <= EXTRA_ATTEMPTS_MAX ? count : null
}

function minutesText(minutes) {
  return `${minutes > 0 ? '+' : minutes < 0 ? '−' : ''}${Math.abs(minutes)} min`
}

// Entrega anulada por integridade (P3-S4a, P-B1): o que a linha do aluno mostra.
const INTEGRITY_ROW_LABELS = {
  zero: 'Tentativa anulada: nota zero',
  desconsiderar: 'Tentativa anulada: não conta',
}

// Linha do aluno com a tentativa reaberta: pelo professor (Reabrir prova) ou pelo
// "+N min" da turma.
function reopenedRowLabel(row) {
  const base = row.reopenedByInstructor ? 'Reaberta pelo professor' : 'Reaberta com o tempo extra da turma'
  return row.focusLocked ? `${base}: desbloqueie para o aluno continuar` : base
}

// Os diálogos de ação do Monitor, todos no ConfirmDialog (C12): mensagem com modelos e o
// destinatário, tempo com atalhos e motivo opcional, versão só entre as que existem,
// liberar notas com a contagem (D20 do P3) e as ações por aluno (recolher, reabrir,
// tentativa extra, anular e desfazer a anulação, D18).
function MonitorActionDialog({ dialog, studentCount = 0, busy = false, onChange, onClose, onSendMessage, onAdjustTime, onAssignVersion, onReleaseGrades, onStudentAction }) {
  const kind = dialog?.kind
  const who = dialog?.name || displayEmail(dialog?.email || '')
  if (kind === 'message') {
    const text = String(dialog.value ?? '')
    const recipient = dialog.email
      ? `${who}${dialog.name && dialog.name !== dialog.email && displayEmail(dialog.email) !== dialog.name ? ` (${displayEmail(dialog.email)})` : ''}`
      : `todos os alunos desta aplicação${studentCount ? ` (${studentCount})` : ''}`
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={() => onSendMessage(text.trim())} tone="primary"
        title={dialog.email ? 'Mensagem para o aluno' : 'Aviso para a turma'}
        message={dialog.email ? `Aparece na tela da prova de ${who}.` : 'Aparece na tela da prova de todos os alunos desta aplicação.'}
        confirmLabel="Enviar" confirmDisabled={!text.trim()}>
        <p className="text-sm text-text"><span className="font-medium">Para:</span> {recipient}</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Modelos prontos">
          {MESSAGE_TEMPLATES.map((template) => (
            <Button key={template} size="sm" variant="secondary" onClick={() => onChange(template)}>{template}</Button>
          ))}
        </div>
        <Textarea label="Mensagem" value={text} maxLength={MONITOR_MESSAGE_MAX} counterFrom={Math.floor(MONITOR_MESSAGE_MAX * 0.9)}
          onChange={(event) => onChange(event.target.value)} autoFocus className="min-h-[100px]"
          placeholder="Escreva o aviso. Pode usar mais de uma linha." />
      </ConfirmDialog>
    )
  }
  if (kind === 'time') {
    const minutes = parseAdjustMinutes(dialog.value)
    const invalid = minutes === null
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onAdjustTime} tone="primary"
        title="Ajustar o tempo do aluno" message={`Minutos a mais ou a menos para ${who}. Use um número negativo para tirar tempo.`}
        confirmLabel="Ajustar tempo" confirmDisabled={invalid}
        askReason reasonLabel="Motivo" reasonMaxLength={ADJUST_REASON_MAX} reasonPlaceholder="Ex.: laudo de tempo extra, problema no computador">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Atalhos de tempo">
          {ADJUST_PRESETS.map((preset) => (
            <Button key={preset} size="sm" variant={minutes === preset ? 'primary' : 'secondary'} aria-pressed={minutes === preset}
              onClick={() => onChange(String(preset))}>{minutesText(preset)}</Button>
          ))}
        </div>
        <Input label="Minutos" type="number" inputMode="numeric" min={ADJUST_MINUTES_MIN} max={ADJUST_MINUTES_MAX} step={1}
          value={dialog.value ?? ''} onChange={(event) => onChange(event.target.value)}
          error={invalid && String(dialog.value ?? '').trim() !== '' ? `Use um número inteiro de ${ADJUST_MINUTES_MIN} a ${ADJUST_MINUTES_MAX}, diferente de zero.` : undefined} />
      </ConfirmDialog>
    )
  }
  if (kind === 'version') {
    const version = normalizeVersionInput(dialog.value)
    const versions = Array.isArray(dialog.versions) ? dialog.versions.filter(Boolean) : []
    // Aplicação com as versões conhecidas: só elas (a versão atual entra mesmo que a lista
    // não a tenha, para não sumir do campo). Sem a lista (aplicação antiga), o campo livre.
    const options = versions.length ? [...new Set([...versions, ...(version ? [version] : [])])] : []
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onAssignVersion} tone="primary"
        title="Versão da prova do aluno" message={`A versão define a ordem das questões de ${who}.`}
        confirmLabel="Atribuir versão" confirmDisabled={!version}>
        {options.length
          ? (
            <Select label="Versão" value={version} autoFocus onChange={(event) => onChange(event.target.value)}>
              {options.map((label) => <option key={label} value={label}>{`Versão ${label}`}</option>)}
            </Select>
          )
          : <Input label="Versão" value={dialog.value ?? ''} maxLength={VERSION_MAX_CHARS} autoFocus onChange={(event) => onChange(event.target.value)} />}
      </ConfirmDialog>
    )
  }
  if (kind === 'collect') {
    const answered = dialog.row?.progress ? ` (${dialog.row.progress} respondidas)` : ''
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onStudentAction} tone="danger"
        title={`Recolher a prova de ${who}?`}
        message={`A prova é entregue agora com as respostas que o servidor já salvou${answered}. O aluno vê a prova como entregue e não responde mais nesta tentativa. Se precisar, você pode reabrir depois, enquanto a prova estiver em andamento.`}
        askReason reasonLabel="Motivo" reasonMaxLength={STUDENT_ACTION_REASON_MAX} confirmLabel="Recolher prova" />
    )
  }
  if (kind === 'reopen') {
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onStudentAction} tone="primary"
        title={`Reabrir a prova de ${who}?`}
        message="A entrega volta para a mesma tentativa, com as respostas dela e o tempo que faltava quando foi entregue. Não conta como tentativa nova. O motivo fica no registro da aplicação."
        requireReason reasonLabel="Motivo" reasonMaxLength={STUDENT_ACTION_REASON_MAX}
        reasonPlaceholder="Ex.: o computador desligou, enviou sem querer" confirmLabel="Reabrir prova" />
    )
  }
  if (kind === 'invalidate') {
    const decision = dialog.value === 'desconsiderar' ? 'desconsiderar' : 'zero'
    const inProgress = dialog.row?.attemptInProgress === true
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onStudentAction} tone="danger"
        title={`Anular a tentativa de ${who}?`}
        message={`${inProgress ? 'A prova está em andamento: ela é recolhida agora, com as respostas salvas, e essa tentativa fica anulada.' : 'A última entrega desta aplicação fica anulada.'} A nota gravada não é apagada: você pode desfazer depois, e a nota volta a ser a de antes. O motivo fica na Auditoria; com a nota publicada, o aluno vê só que a tentativa foi anulada.`}
        requireReason reasonLabel="Motivo" reasonMaxLength={STUDENT_ACTION_REASON_MAX}
        reasonPlaceholder="Ex.: consultou o celular durante a prova" confirmLabel="Anular tentativa">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-text">O que acontece com a nota</legend>
          {[
            ['zero', 'Fica zero (recomendado)', 'A tentativa conta na nota com zero.'],
            ['desconsiderar', 'Não conta', 'Como se o aluno não tivesse feito: a nota sai das médias. Ele pode fazer de novo com uma tentativa extra ou na segunda chamada.'],
          ].map(([value, label, help]) => (
            <label key={value} className="flex min-h-[44px] cursor-pointer items-start gap-2 rounded-md border border-border p-2">
              <input type="radio" name="integrity-decision" value={value} checked={decision === value} onChange={() => onChange(value)} className="mt-1" />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-text">{label}</span>
                <span className="block text-xs text-muted">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </ConfirmDialog>
    )
  }
  if (kind === 'undoInvalidate') {
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onStudentAction} tone="primary"
        title={`Desfazer a anulação da tentativa de ${who}?`}
        message="A tentativa anulada volta a contar com a nota que tinha. O motivo fica na Auditoria, junto do motivo da anulação."
        requireReason reasonLabel="Motivo" reasonMaxLength={STUDENT_ACTION_REASON_MAX}
        reasonPlaceholder="Ex.: anulei o aluno errado" confirmLabel="Desfazer anulação" />
    )
  }
  if (kind === 'extra') {
    const count = parseExtraAttempts(dialog.value)
    const max = Number(dialog.row?.maxAttempts) || 0
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onStudentAction} tone="primary"
        title={`Dar tentativa extra a ${who}?`}
        message={`Só ${who} ganha a tentativa a mais nesta aplicação${max ? ` (hoje são ${max})` : ''}. As entregas anteriores continuam valendo como antes.`}
        confirmLabel="Dar tentativa extra" confirmDisabled={count === null}
        askReason reasonLabel="Motivo" reasonMaxLength={ADJUST_REASON_MAX}>
        <Input label="Tentativas a mais" type="number" inputMode="numeric" min={1} max={EXTRA_ATTEMPTS_MAX} step={1} autoFocus
          value={dialog.value ?? ''} onChange={(event) => onChange(event.target.value)}
          error={count === null && String(dialog.value ?? '').trim() !== '' ? `Use um número inteiro de 1 a ${EXTRA_ATTEMPTS_MAX}.` : undefined} />
      </ConfirmDialog>
    )
  }
  if (kind === 'release') {
    const ids = dialog.ids || []
    const pending = Number(dialog.pendingCorrection || 0)
    let message
    if (dialog.loading) message = 'Contando as notas desta aplicação...'
    else if (dialog.loadError) message = dialog.loadError
    else if (ids.length === 0) message = pending ? `Nenhuma nota pronta para liberar: ${pending} ${pending === 1 ? 'entrega aguarda' : 'entregas aguardam'} correção.` : 'Nenhuma nota pendente para liberar.'
    else {
      message = ids.length === 1
        ? '1 nota será liberada e o aluno passará a vê-la no portal.'
        : `${ids.length} notas serão liberadas e os alunos passarão a vê-las no portal.`
      if (pending) message += ` ${pending} ${pending === 1 ? 'entrega aguardando correção fica' : 'entregas aguardando correção ficam'} de fora.`
    }
    return (
      <ConfirmDialog open onClose={onClose} onConfirm={onReleaseGrades} tone="primary" busy={busy}
        title="Liberar as notas desta aplicação?" message={message}
        confirmLabel="Liberar notas" confirmDisabled={!!dialog.loading || !!dialog.loadError || ids.length === 0} />
    )
  }
  return null
}
