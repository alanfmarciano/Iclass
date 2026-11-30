// Aviso ao responsável (fase 3, B19 / P5-S8, FUN-11; D1 a D5 do P5).
//
// O IClass não manda nada sozinho e não usa a internet (D1): o servidor monta a mensagem
// pronta (faltas, acompanhamento ou reunião) e o professor confere, edita e escolhe como
// mandar: Copiar (lib/clipboard, com o ManualCopyModal de plano B), abrir no WhatsApp ou
// no e-mail do próprio aparelho (só com settings.comunicacao.linksExternos), ligar, ou
// imprimir o bilhete com canhoto (printDocument). "Marcar como avisado" grava o contato
// (guardianContacts, D4): canal, observação e, no aluno maior de idade, a marca de que ele
// autorizou (D5).
//
// Peças:
// - GuardianNoticePanel: um aviso já carregado (texto editável, ações, registro);
// - GuardianNoticeDialog: busca o aviso de um aluno (motivo, período, reunião) e mostra o
//   painel (ficha do aluno);
// - GuardianClassDialog: os alunos que faltaram no dia, cada um com o painel (Chamada);
// - ChamadaGuardianBand: a faixa da Chamada concluída ("Neste dia faltaram N alunos");
// - GuardianContactsHistory: o histórico de contatos do aluno na turma (ficha), com
//   "Corrigir" em cada contato (D4: registro novo que aponta o anterior em 'corrige').
// O comunicado impresso em lote e o "Marcar como entregues" são do B20.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import { AlertTriangle, Check, Copy, Mail, MessageCircle, Pencil, Phone, Printer, RotateCcw, UserCheck, Users } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Select } from '../../components/ui/Select'
import { Textarea } from '../../components/ui/Textarea'
import { useCopyText } from '../../components/ui/ManualCopyModal'
import { api } from '../../lib/api'
import { html, printDocument, schoolFromBranding } from '../../lib/printDocument'
import { ADMIN_PERMISSIONS, canWriteAdminPermission } from '../../lib/adminPermissions'
import { studentRouteKey } from '../../lib/studentProfile'
import { useAuth } from '../../context/AuthProvider'
import { useToast } from '../../context/ToastProvider'

export const REASONS = [
  { key: 'faltas', label: 'Faltas' },
  { key: 'boletim', label: 'Acompanhamento (frequência e notas)' },
  { key: 'reuniao', label: 'Reunião de pais e responsáveis' },
]
// Motivos de um registro (a correção pode trocar para "Outro assunto").
const CONTACT_REASONS = [...REASONS, { key: 'outro', label: 'Outro assunto' }]
export const CHANNELS = [
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'telefone', label: 'Telefone' },
  { key: 'email', label: 'E-mail' },
  { key: 'impresso', label: 'Bilhete impresso' },
  { key: 'pessoalmente', label: 'Pessoalmente' },
  { key: 'outro', label: 'Outro' },
]
export const OBSERVATION_MAX = 500
export const CONSENT_LABEL = 'O aluno autorizou o contato com o responsável'
const READ_ONLY_HINT = 'Sua conta é só de consulta: não registra contato.'

const brDate = (value) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (value || '')
}
const fmtDateTime = (ms) => (ms ? new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const periodText = (periodo) => (!periodo ? '' : periodo.de === periodo.ate ? brDate(periodo.de) : `${brDate(periodo.de)} a ${brDate(periodo.ate)}`)
const list = (value) => (Array.isArray(value) ? value : [])

// 'AAAA-MM-DD' de hoje no aparelho e de n dias atrás (só o plano B, quando o servidor não
// diz o dia de hoje no fuso da escola).
export function isoDay(offsetDays = 0, base = new Date()) {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 'AAAA-MM-DD' somado de n dias, sem passar pelo fuso do aparelho.
export function shiftIsoDay(ymd, offsetDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '')
  if (!m) return ''
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + offsetDays))
  return d.toISOString().slice(0, 10)
}

// Hoje no fuso da escola (GET /api/settings/public, o mesmo da Chamada); sem resposta, o
// dia do aparelho.
export async function schoolToday() {
  try {
    const res = await api.get('/api/settings/public', { auth: false })
    if (res && /^\d{4}-\d{2}-\d{2}$/.test(res.today || '')) return res.today
  } catch { /* plano B abaixo */ }
  return isoDay(0)
}

// Links com o texto como está no campo (o professor pode ter editado): o servidor manda
// o endereço com o texto original, e aqui só a parte do texto é trocada.
export function noticeLinks(notice, text) {
  const links = notice?.links || {}
  const out = {}
  const body = encodeURIComponent(text ?? notice?.texto ?? '')
  if (links.whatsapp) out.whatsapp = `${String(links.whatsapp).split('?')[0]}?text=${body}`
  if (links.email) out.email = `${String(links.email).split('?')[0]}?subject=${encodeURIComponent(notice?.assunto || '')}&body=${body}`
  if (links.telefone) out.telefone = links.telefone
  return out
}

function guardianLine(responsavel) {
  if (!responsavel?.nome) return 'Responsável não informado no cadastro'
  return responsavel.parentesco ? `${responsavel.nome} (${responsavel.parentesco})` : responsavel.nome
}

// Bilhete ao responsável (printDocument, uma folha por aluno): o texto como está no campo
// (escapado pelo printDocument) e o canhoto para recortar e devolver assinado.
export function guardianNotePrintOptions(notice, text) {
  const aluno = notice?.aluno?.nomeExibido || 'Aluno'
  const turma = notice?.turma?.studentClass || ''
  const identidade = notice?.identidade || {}
  const motivo = String(notice?.motivoTexto || 'aviso').toLowerCase()
  const canhoto = html`<div class="canhoto">
    <p class="corte">Recorte aqui e devolva à escola</p>
    <p>Recebi o bilhete sobre ${motivo} de <b>${aluno}</b>${turma ? html`, turma ${turma}` : ''}.</p>
    <div class="assinaturas"><div>Nome do responsável</div><div>Assinatura</div><div>Data: ____/____/______</div></div>
  </div>`
  return {
    titulo: 'Bilhete ao responsável',
    escola: schoolFromBranding(identidade),
    displayName: identidade.displayName || '',
    fuso: notice?.fuso,
    estilo: html`.canhoto{margin-top:36px;padding-top:10px;border-top:2px dashed #596273}.corte{font-size:11px;color:#596273;margin:0 0 8px}`,
    folhas: [{
      titulo: 'Bilhete ao responsável',
      subtitulo: [aluno, turma ? `Turma ${turma}` : ''].filter(Boolean).join(' · '),
      secoes: [
        { pares: [['Aluno', aluno], ['Turma', [turma, notice?.turma?.curso].filter(Boolean).join(' · ') || '—'], ['Responsável', notice?.responsavel?.nome ? guardianLine(notice.responsavel) : '—']] },
        { texto: text ?? notice?.texto ?? '' },
        { html: canhoto },
      ],
    }],
  }
}

// "Completar o cadastro": a tela de alteração do aluno (Diretório), para quem pode
// alterar cadastro. Fora do roteador (teste isolado), um link comum.
function CompleteRecordLink({ notice }) {
  const auth = useAuth()?.auth
  const inRouter = useInRouterContext()
  if (!auth || !canWriteAdminPermission(auth, ADMIN_PERMISSIONS.STUDENTS_EDIT)) return null
  const key = studentRouteKey({ id: notice?.aluno?.studentId, email: notice?.aluno?.email })
  if (!key) return null
  const to = `/diretorio/${key}`
  const className = 'font-semibold text-primary underline underline-offset-2'
  return inRouter
    ? <Link to={to} className={className}>Completar o cadastro</Link>
    : <a href={to} className={className}>Completar o cadastro</a>
}

// Avisos sobre o aluno e o contato (faixa acima da mensagem).
function NoticeWarnings({ notice }) {
  const avisos = list(notice?.avisos)
  const items = []
  if (avisos.includes('maior_de_idade')) {
    items.push({ key: 'maior', tone: 'warning', text: `Aluno maior de idade${notice?.aluno?.idade ? ` (${notice.aluno.idade} anos)` : ''}. Fale com o responsável só se o aluno autorizar.` })
  }
  if (avisos.includes('sem_contato')) items.push({ key: 'contato', tone: 'warning', text: 'O cadastro não tem telefone nem e-mail válido do responsável. Use o bilhete impresso ou atualize o cadastro.', extra: <CompleteRecordLink notice={notice} /> })
  if (avisos.includes('sem_data_nascimento')) items.push({ key: 'nascimento', tone: 'info', text: 'Sem data de nascimento no cadastro: o aviso trata o aluno como menor de idade.' })
  if (avisos.includes('cadastro_encerrado')) items.push({ key: 'encerrado', tone: 'info', text: `Cadastro encerrado (${notice?.aluno?.situacao || 'inativo'}).` })
  if (avisos.includes('notas_ocultas')) items.push({ key: 'notas', tone: 'info', text: 'Sua conta não lê notas: a mensagem vai só com a frequência.' })
  if (!items.length) return null
  return (
    <div className="space-y-2">
      {items.map((item) => (
        <div key={item.key} role="status" className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm text-text ${item.tone === 'warning' ? 'border-warning/40 bg-warning-soft' : 'border-info/40 bg-info-soft'}`}>
          <AlertTriangle size={15} className={`mt-0.5 shrink-0 ${item.tone === 'warning' ? 'text-warning' : 'text-info'}`} aria-hidden="true" />
          <span>{item.text}{item.extra ? <> {item.extra}</> : null}</span>
        </div>
      ))}
    </div>
  )
}

// Um contato do histórico. corrected: o contato que este corrige (quando está na lista);
// correction: { courseId, studentClass, email, onRecorded } liga o "Corrigir" (sem ele, ou
// com readOnly, só leitura).
// correctedBy: a correção mais nova deste contato (ele deixa de valer, D4).
function ContactLine({ contato, corrected = null, correctedBy = null, correction = null, readOnly = false }) {
  const [fixing, setFixing] = useState(false)
  const canFix = !!correction && !readOnly && !!contato.id
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm">
      <span className="min-w-0 text-text">
        {contato.canalTexto || contato.canal} · {contato.motivoTexto || contato.motivo}
        {contato.periodo?.de ? <span className="text-muted"> · {periodText(contato.periodo)}</span> : null}
        {contato.corrige ? <span className="text-muted"> · {corrected ? `corrige o registro de ${fmtDateTime(corrected.registradoEm)}` : 'corrige um registro anterior'}</span> : null}
        {contato.lote ? <span className="text-muted"> · comunicado da turma</span> : null}
        {correctedBy ? <span className="text-muted"> · corrigido em {fmtDateTime(correctedBy.registradoEm)}</span> : null}
      </span>
      <span className="flex items-center gap-2 text-xs text-subtle">
        {fmtDateTime(contato.registradoEm)}{contato.registradoPorNome ? ` · ${contato.registradoPorNome}` : ''}
        {canFix && !fixing && (
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setFixing(true)} aria-label={`Corrigir o registro de ${fmtDateTime(contato.registradoEm)}`}>Corrigir</Button>
        )}
      </span>
      {contato.observacao ? <span className="basis-full text-xs text-muted break-words">{contato.observacao}</span> : null}
      {canFix && fixing && (
        <div className="basis-full pt-2">
          <ContactCorrectionForm contato={contato} {...correction} onDone={(novo) => { setFixing(false); correction.onRecorded?.(novo) }} onCancel={() => setFixing(false)} />
        </div>
      )}
    </li>
  )
}

// Corrigir um registro (D4): o contato não se edita nem se apaga; a correção é um contato
// novo com 'corrige' apontando o anterior, no mesmo período, com o canal e o motivo certos
// e a observação do que estava errado.
export function ContactCorrectionForm({ contato, courseId, studentClass, email, onDone, onCancel }) {
  const toast = useToast()
  const [form, setForm] = useState(() => ({
    canal: contato?.canal || 'outro',
    motivo: CONTACT_REASONS.some((item) => item.key === contato?.motivo) ? contato.motivo : 'outro',
    observacao: '',
    autorizado: false,
  }))
  const [askConsent, setAskConsent] = useState(!!contato?.autorizadoPeloAluno)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (saving) return
    if (!form.observacao.trim()) { setError('Escreva o que estava errado no registro.'); return }
    if (askConsent && !form.autorizado) { setError('Marque que o aluno autorizou o contato.'); return }
    setSaving(true)
    setError('')
    try {
      const res = await api.post('/api/admin/guardian-contacts', {
        courseId,
        studentClass,
        email,
        motivo: form.motivo,
        canal: form.canal,
        ...(contato?.periodo?.de ? { de: contato.periodo.de, ate: contato.periodo.ate || contato.periodo.de } : {}),
        observacao: form.observacao,
        corrige: contato.id,
        ...(askConsent && form.autorizado ? { autorizadoPeloAluno: true } : {}),
      })
      toast.success('Correção registrada')
      onDone?.(res?.contato || null)
    } catch (e) {
      // Aluno que fez 18 anos depois do registro: o servidor pede a marca.
      if (e?.data?.code === 'consent_required') setAskConsent(true)
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface-2 p-3">
      <p className="text-sm font-medium text-text">Corrigir o registro de {fmtDateTime(contato?.registradoEm)}</p>
      <p className="text-xs text-muted">O registro de antes fica no histórico; a correção entra como um registro novo que aponta para ele.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select label="Como avisou (correção)" value={form.canal} onChange={(e) => setForm((cur) => ({ ...cur, canal: e.target.value }))}>
          {CHANNELS.map((channel) => <option key={channel.key} value={channel.key}>{channel.label}</option>)}
        </Select>
        <Select label="Motivo (correção)" value={form.motivo} onChange={(e) => setForm((cur) => ({ ...cur, motivo: e.target.value }))}>
          {CONTACT_REASONS.map((reason) => <option key={reason.key} value={reason.key}>{reason.label}</option>)}
        </Select>
      </div>
      <Textarea label="O que estava errado" value={form.observacao} maxLength={OBSERVATION_MAX} counterFrom={400}
        onChange={(e) => setForm((cur) => ({ ...cur, observacao: e.target.value }))} rows={2} className="min-h-[64px]"
        placeholder="Ex.: foi por telefone, não por WhatsApp." />
      {askConsent && (
        <label className="flex items-start gap-2 text-sm text-text">
          <input type="checkbox" className="mt-0.5" checked={form.autorizado} onChange={(e) => setForm((cur) => ({ ...cur, autorizado: e.target.checked }))} />
          <span>{CONSENT_LABEL}</span>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onCancel}>Cancelar</Button>
        <Button size="sm" loading={saving} onClick={save}>Registrar correção</Button>
      </div>
    </div>
  )
}

// Lista de contatos (mais novo primeiro, como o servidor manda) com o "Corrigir".
function ContactList({ rows, correction = null, readOnly = false }) {
  const byId = new Map(list(rows).filter((row) => row?.id).map((row) => [row.id, row]))
  const correctedBy = new Map()
  list(rows).forEach((row) => {
    if (!row?.corrige) return
    const known = correctedBy.get(row.corrige)
    if (!known || (row.registradoEm || 0) > (known.registradoEm || 0)) correctedBy.set(row.corrige, row)
  })
  return (
    <ul className="divide-y divide-border">
      {list(rows).map((contato) => (
        <ContactLine key={contato.id} contato={contato} corrected={contato.corrige ? byId.get(contato.corrige) || null : null}
          correctedBy={correctedBy.get(contato.id) || null} correction={correction} readOnly={readOnly} />
      ))}
    </ul>
  )
}

// Um aviso carregado: mensagem editável, ações e "Marcar como avisado".
export function GuardianNoticePanel({ notice, readOnly = false, onRecorded }) {
  const toast = useToast()
  const { copy, manualCopy } = useCopyText()
  const [text, setText] = useState(notice?.texto || '')
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [lastChannel, setLastChannel] = useState('')
  const [recorded, setRecorded] = useState(notice?.ultimoContatoNoPeriodo || null)
  useEffect(() => {
    setText(notice?.texto || '')
    setForm(null)
    setFormError('')
    setRecorded(notice?.ultimoContatoNoPeriodo || null)
  }, [notice])
  const links = useMemo(() => noticeLinks(notice, text), [notice, text])
  if (!notice) return null
  const adult = !!notice.aluno?.maiorDeIdade
  const edited = text !== (notice.texto || '')
  const responsavel = notice.responsavel || {}

  function openForm(channel) {
    setFormError('')
    setForm({ canal: channel || lastChannel || (links.whatsapp ? 'whatsapp' : 'impresso'), observacao: '', autorizado: false })
  }

  function printNote() {
    setLastChannel('impresso')
    if (!printDocument(guardianNotePrintOptions(notice, text))) toast.error('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
  }

  async function record() {
    if (!form || saving) return
    if (adult && !form.autorizado) { setFormError('Marque que o aluno autorizou o contato.'); return }
    setSaving(true)
    setFormError('')
    try {
      const res = await api.post('/api/admin/guardian-contacts', {
        courseId: notice.turma?.courseId,
        studentClass: notice.turma?.studentClass,
        email: notice.aluno?.email,
        motivo: notice.motivo,
        canal: form.canal,
        de: notice.periodo?.de,
        ate: notice.periodo?.ate,
        observacao: form.observacao,
        ...(adult ? { autorizadoPeloAluno: true } : {}),
      })
      const contato = res?.contato || null
      setRecorded(contato ? { id: contato.id, registradoEm: contato.registradoEm, canal: contato.canal, canalTexto: contato.canalTexto, motivo: contato.motivo } : { registradoEm: Date.now() })
      setForm(null)
      toast.success('Contato registrado')
      onRecorded?.(contato)
    } catch (e) {
      setFormError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
        <div className="min-w-0">
          <p className="text-text"><span className="text-muted">Responsável:</span> {guardianLine(responsavel)}</p>
          <p className="text-xs text-muted break-words">
            {[responsavel.telefone, responsavel.email].filter(Boolean).join(' · ') || 'Sem telefone nem e-mail no cadastro'}
          </p>
        </div>
        {recorded && (
          <Badge tone="success"><UserCheck size={12} aria-hidden="true" /> Avisado{recorded.canalTexto ? ` por ${recorded.canalTexto}` : ''}{recorded.registradoEm ? ` em ${fmtDateTime(recorded.registradoEm)}` : ''}</Badge>
        )}
      </div>
      <NoticeWarnings notice={notice} />
      <Textarea
        label="Mensagem (confira e edite antes de mandar)"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        className="min-h-[180px]"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={Copy} onClick={() => copy(text, { success: 'Mensagem copiada', label: 'Mensagem ao responsável' })}>Copiar</Button>
        {links.whatsapp && (
          <a href={links.whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => setLastChannel('whatsapp')}
            className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 text-sm font-semibold text-text hover:bg-surface-2">
            <MessageCircle size={16} aria-hidden="true" /> Abrir no WhatsApp
          </a>
        )}
        {links.email && (
          <a href={links.email} onClick={() => setLastChannel('email')}
            className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 text-sm font-semibold text-text hover:bg-surface-2">
            <Mail size={16} aria-hidden="true" /> Abrir no e-mail
          </a>
        )}
        {links.telefone && (
          <a href={links.telefone} onClick={() => setLastChannel('telefone')}
            className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 text-sm font-semibold text-text hover:bg-surface-2">
            <Phone size={16} aria-hidden="true" /> Ligar
          </a>
        )}
        <Button size="sm" variant="secondary" icon={Printer} onClick={printNote}>Imprimir bilhete</Button>
        {edited && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setText(notice.texto || '')}>Voltar ao texto pronto</Button>}
        <Button size="sm" icon={Check} disabled={readOnly || !!form} title={readOnly ? READ_ONLY_HINT : undefined} onClick={() => openForm()}>Marcar como avisado</Button>
      </div>
      {readOnly && <p className="text-xs text-muted">{READ_ONLY_HINT}</p>}
      {!notice.linksExternos && !readOnly && (
        <p className="text-xs text-subtle">Os botões do WhatsApp e do e-mail estão desligados em Sistema. Copie a mensagem ou imprima o bilhete.</p>
      )}
      {form && (
        <div className="space-y-3 rounded-lg border border-border bg-surface-2 p-3">
          <p className="text-sm font-medium text-text">Registrar o contato</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select label="Como avisou" value={form.canal} onChange={(e) => setForm((cur) => ({ ...cur, canal: e.target.value }))}>
              {CHANNELS.map((channel) => <option key={channel.key} value={channel.key}>{channel.label}</option>)}
            </Select>
            <div className="text-xs text-muted sm:pt-7">Período: {periodText(notice.periodo)} · {notice.motivoTexto}</div>
          </div>
          <Textarea label="Observação (opcional)" value={form.observacao} maxLength={OBSERVATION_MAX} counterFrom={400}
            onChange={(e) => setForm((cur) => ({ ...cur, observacao: e.target.value }))} rows={2} className="min-h-[64px]"
            placeholder="Ex.: a mãe respondeu que vai trazer o atestado." />
          {adult && (
            <label className="flex items-start gap-2 text-sm text-text">
              <input type="checkbox" className="mt-0.5" checked={form.autorizado} onChange={(e) => setForm((cur) => ({ ...cur, autorizado: e.target.checked }))} />
              <span>{CONSENT_LABEL}</span>
            </label>
          )}
          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => { setForm(null); setFormError('') }}>Cancelar</Button>
            <Button size="sm" loading={saving} onClick={record}>Registrar contato</Button>
          </div>
        </div>
      )}
      {list(notice.ultimosContatos).length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-subtle">Últimos contatos nesta turma</p>
          <ContactList rows={notice.ultimosContatos} readOnly={readOnly}
            correction={{ courseId: notice.turma?.courseId, studentClass: notice.turma?.studentClass, email: notice.aluno?.email, onRecorded }} />
        </div>
      )}
      {manualCopy}
    </div>
  )
}

function noticeQuery({ courseId, studentClass, email, motivo, de, ate, reuniao }) {
  const params = new URLSearchParams({ courseId: courseId || '', studentClass: studentClass || '', motivo: motivo || 'faltas' })
  if (email) params.set('email', email)
  if (de) params.set('de', de)
  if (ate) params.set('ate', ate)
  if (motivo === 'reuniao') {
    if (reuniao?.data) params.set('reuniaoData', reuniao.data)
    if (reuniao?.hora) params.set('reuniaoHora', reuniao.hora)
    if (reuniao?.local) params.set('reuniaoLocal', reuniao.local)
  }
  return params.toString()
}

// Ficha do aluno: escolhe a matrícula (turma), o motivo e o período e mostra o aviso.
// classes: [{ courseId, studentClass, label }].
export function GuardianNoticeDialog({ open, onClose, email, studentName = '', classes = [], defaultClass = null, readOnly = false, onRecorded }) {
  const [klass, setKlass] = useState(null)
  const [motivo, setMotivo] = useState('faltas')
  // Período padrão: os últimos 30 dias até hoje no fuso da escola (o servidor diz o dia);
  // o aviso só é pedido depois de saber o dia.
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [reuniao, setReuniao] = useState({ data: '', hora: '', local: '' })
  const [notice, setNotice] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    const first = defaultClass || classes[0] || null
    setKlass(first ? `${first.courseId}::${first.studentClass}` : '')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || (de && ate)) return undefined
    let alive = true
    schoolToday().then((today) => {
      if (!alive) return
      setAte((cur) => cur || today)
      setDe((cur) => cur || shiftIsoDay(today, -30))
    })
    return () => { alive = false }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = useMemo(() => classes.find((item) => `${item.courseId}::${item.studentClass}` === klass) || null, [classes, klass])

  const load = useCallback(async () => {
    if (!open || !chosen || !email) return
    if (motivo !== 'reuniao' && (!de || !ate)) return
    setLoading(true)
    setError('')
    try {
      const res = await api.get(`/api/admin/guardian-notices/student?${noticeQuery({ courseId: chosen.courseId, studentClass: chosen.studentClass, email, motivo, de, ate, reuniao })}`)
      setNotice(res?.aviso || null)
    } catch (e) {
      setNotice(null)
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [open, chosen, email, motivo, de, ate, reuniao])
  useEffect(() => { load() }, [load])

  return (
    <Modal open={open} onClose={onClose} size="lg" fullScreenOnPhone title={`Avisar o responsável${studentName ? ` · ${studentName}` : ''}`}
      description="O IClass monta a mensagem. Quem manda é você, pelo seu WhatsApp, e-mail, telefone ou bilhete impresso."
      footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {classes.length > 1 && (
            <Select label="Turma" value={klass || ''} onChange={(e) => setKlass(e.target.value)}>
              {classes.map((item) => <option key={`${item.courseId}::${item.studentClass}`} value={`${item.courseId}::${item.studentClass}`}>{item.label || item.studentClass}</option>)}
            </Select>
          )}
          <Select label="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {REASONS.map((reason) => <option key={reason.key} value={reason.key}>{reason.label}</option>)}
          </Select>
        </div>
        {motivo === 'reuniao' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <DateField label="Data da reunião" value={reuniao.data} onChange={(value) => setReuniao((cur) => ({ ...cur, data: value }))} />
            <label className="flex flex-col gap-1.5 text-sm font-medium text-text">Hora
              <input type="time" value={reuniao.hora} onChange={(e) => setReuniao((cur) => ({ ...cur, hora: e.target.value }))} className="h-[38px] rounded-md border border-border bg-surface px-3 text-sm text-text" />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium text-text">Local
              <input type="text" maxLength={120} value={reuniao.local} onChange={(e) => setReuniao((cur) => ({ ...cur, local: e.target.value }))} placeholder="Ex.: sala 3" className="h-[38px] rounded-md border border-border bg-surface px-3 text-sm text-text" />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateField label="De" value={de} onChange={setDe} />
            <DateField label="Até" value={ate} onChange={setAte} />
          </div>
        )}
        {!classes.length && <p className="text-sm text-muted">O aluno não está matriculado em nenhuma turma que você acompanha.</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {loading && !notice && <p className="text-sm text-muted">Montando a mensagem…</p>}
        {notice && <GuardianNoticePanel notice={notice} readOnly={readOnly} onRecorded={(contato) => { onRecorded?.(contato); load() }} />}
      </div>
    </Modal>
  )
}

function DateField({ label, value, onChange }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium text-text">{label}
      <input type="date" value={value || ''} onChange={(e) => onChange(e.target.value)} className="h-[38px] rounded-md border border-border bg-surface px-3 text-sm text-text" />
    </label>
  )
}

function absenceSummary(notice) {
  const aulas = list(notice?.faltas).reduce((sum, day) => sum + list(day.aulas).length, 0)
  return aulas === 1 ? '1 aula' : `${aulas} aulas`
}

// Chamada: quem faltou no dia (com os maiores de idade, marcados), cada um com o aviso.
export function GuardianClassDialog({ open, onClose, courseId, studentClass, date, readOnly = false, data = null, onChanged }) {
  const [state, setState] = useState(data)
  const [openEmail, setOpenEmail] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { if (data) setState(data) }, [data])
  useEffect(() => {
    if (!open || data) return
    setError('')
    api.get(`/api/admin/guardian-notices/class?${noticeQuery({ courseId, studentClass, motivo: 'faltas', de: date, ate: date })}&somente=faltosos&maiores=1`)
      .then((res) => setState(res || null))
      .catch((e) => setError(e.message))
  }, [open, data, courseId, studentClass, date])
  useEffect(() => { if (!open) setOpenEmail('') }, [open])
  const avisos = list(state?.avisos)

  function markRecorded(email, contato) {
    setState((cur) => ({
      ...(cur || {}),
      avisos: list(cur?.avisos).map((item) => (item.aluno?.email === email
        ? { ...item, ultimoContatoNoPeriodo: { id: contato?.id, registradoEm: contato?.registradoEm || Date.now(), canal: contato?.canal, canalTexto: contato?.canalTexto } }
        : item)),
    }))
    onChanged?.()
  }

  return (
    <Modal open={open} onClose={onClose} size="lg" fullScreenOnPhone title={`Avisar responsáveis · ${brDate(date)}`}
      description={`Alunos da turma ${studentClass} que faltaram neste dia. O IClass monta a mensagem; quem manda é você.`}
      footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {!error && !avisos.length && <p className="text-sm text-muted">Ninguém faltou neste dia.</p>}
      <ul className="divide-y divide-border">
        {avisos.map((item) => {
          const email = item.aluno?.email
          const expanded = openEmail === email
          return (
            <li key={email} className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                {/* No celular o nome fica numa linha só dele; etiquetas e botão vão abaixo. */}
                <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                  <p className="text-sm font-medium text-text break-words">{item.aluno?.nomeExibido}</p>
                  <p className="text-xs text-muted">Faltou {absenceSummary(item)} · {item.responsavel?.temContato ? guardianLine(item.responsavel) : 'sem contato do responsável'}</p>
                </div>
                {item.aluno?.maiorDeIdade && <Badge tone="warning">maior de idade</Badge>}
                {item.ultimoContatoNoPeriodo && <Badge tone="success"><UserCheck size={12} aria-hidden="true" /> avisado</Badge>}
                <Button size="sm" className="ml-auto sm:ml-0" variant={expanded ? 'ghost' : 'secondary'} onClick={() => setOpenEmail(expanded ? '' : email)}
                  aria-expanded={expanded}>{expanded ? 'Fechar' : 'Ver mensagem'}</Button>
              </div>
              {expanded && (
                <div className="mt-3">
                  <GuardianNoticePanel notice={item} readOnly={readOnly} onRecorded={(contato) => markRecorded(email, contato)} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}

// Faixa da Chamada depois de concluir: quantos faltaram no dia e quantos são menores.
// Some sem falta, sem resposta (teste com api.get vazio) ou com erro.
// onNotified(mapa e-mail -> ultimoContatoNoPeriodo) leva à lista da Chamada quem já teve
// o responsável avisado das faltas deste dia (etiqueta "avisado" ao lado do nome).
export function ChamadaGuardianBand({ courseId, studentClass, date, refreshKey, readOnly = false, onNotified }) {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(false)
  const reload = useCallback(() => {
    if (!courseId || !studentClass || !date) { setData(null); return undefined }
    let alive = true
    api.get(`/api/admin/guardian-notices/class?${noticeQuery({ courseId, studentClass, motivo: 'faltas', de: date, ate: date })}&somente=faltosos&maiores=1`)
      .then((res) => { if (alive) setData(res && Array.isArray(res.avisos) ? res : null) })
      .catch(() => { if (alive) setData(null) })
    return () => { alive = false }
  }, [courseId, studentClass, date])
  useEffect(() => reload(), [reload, refreshKey])
  useEffect(() => {
    if (!onNotified) return
    const map = {}
    list(data?.avisos).forEach((item) => { if (item?.aluno?.email && item.ultimoContatoNoPeriodo) map[item.aluno.email] = item.ultimoContatoNoPeriodo })
    onNotified(map)
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const avisos = list(data?.avisos)
  if (!avisos.length) return null
  const menores = avisos.filter((item) => !item.aluno?.maiorDeIdade).length
  const avisados = avisos.filter((item) => item.ultimoContatoNoPeriodo).length
  const total = avisos.length
  return (
    <>
      <div role="status" className="flex flex-col gap-3 rounded-xl border border-info/40 bg-info-soft px-4 py-3 sm:flex-row sm:items-center">
        <Users size={18} className="hidden shrink-0 text-info sm:block" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm text-text">
          Neste dia {total === 1 ? 'faltou 1 aluno' : `faltaram ${total} alunos`} ({menores === 1 ? '1 menor de idade' : `${menores} menores de idade`}).
          {avisados > 0 ? ` ${avisados === total ? 'Todos os responsáveis já foram avisados.' : `${avisados} já ${avisados === 1 ? 'avisado' : 'avisados'}.`}` : ''}
        </p>
        <Button size="sm" className="w-full sm:w-auto" icon={MessageCircle} onClick={() => setOpen(true)}>Avisar responsáveis</Button>
      </div>
      <GuardianClassDialog open={open} onClose={() => { setOpen(false); reload() }} courseId={courseId} studentClass={studentClass} date={date} readOnly={readOnly} data={data} onChanged={reload} />
    </>
  )
}

// Histórico de contatos do aluno numa turma (ficha do aluno), do mais novo para o mais
// antigo, com "Corrigir" em cada um (fora da conta só de consulta).
export function GuardianContactsHistory({ courseId, studentClass, email, refreshKey, readOnly = false, onRecorded }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!courseId || !studentClass || !email) { setRows([]); return undefined }
    let alive = true
    setError('')
    const params = new URLSearchParams({ courseId, studentClass, email })
    api.get(`/api/admin/guardian-contacts?${params}`)
      .then((res) => { if (alive) setRows(list(res?.contatos)) })
      .catch((e) => { if (alive) { setRows([]); setError(e.message) } })
    return () => { alive = false }
  }, [courseId, studentClass, email, refreshKey, version])
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>
  if (!rows) return <p className="text-sm text-muted">Carregando…</p>
  if (!rows.length) return <p className="text-sm text-muted">Nenhum contato com o responsável registrado nesta turma.</p>
  const newestFirst = [...rows].sort((a, b) => (b.registradoEm || 0) - (a.registradoEm || 0))
  return (
    <ContactList rows={newestFirst} readOnly={readOnly}
      correction={{ courseId, studentClass, email, onRecorded: (novo) => { setVersion((v) => v + 1); onRecorded?.(novo) } }} />
  )
}
