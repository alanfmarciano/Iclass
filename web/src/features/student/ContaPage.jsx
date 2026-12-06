import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, KeyRound, Phone, Printer, ShieldCheck } from 'lucide-react'
import { Card, CardHeader, CardBody } from '../../components/ui/Card'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { PageHeader } from '../../components/ui/PageHeader'
import { HelpLink } from '../../components/ui/HelpLink'
import { PasswordChangeForm } from '../../components/PasswordChangeForm'
import { useAuth } from '../../context/AuthProvider'
import { useBranding } from '../../context/BrandingProvider'
import { PREVIEW_DISABLED_TEXT } from '../../lib/previewSession'
import { PreviewDisabledNote } from './PreviewBanner'
import { useToast } from '../../context/ToastProvider'
import { useApi } from '../../hooks/useApi'
import { api } from '../../lib/api'
import { displayEmail } from '../../lib/studentProfile'
import { openPrintWindow, schoolFromBranding } from '../../lib/printDocument'
import { printCertificates } from '../../lib/certificatePrint'
import { printBoletimAluno } from './boletimAlunoPrint'
import { attendancePath } from './attendancePath'
import { useStudent } from './useStudent'

// Minha conta (/aluno/conta, H5a; UXA-13): os dados da conta, só para ler (quem muda
// nome, e-mail e turma é a escola), e o "Alterar senha", que pede a senha atual.
// A matrícula e os telefones vêm do servidor na hora (GET /api/student/account): não
// ficam guardados no navegador com a sessão (H5b, SEG-16). O cartão do fim leva a "Meus
// dados" (H8c, SEG-14).
// Autoatendimento (fase 3, B18 / P4-S13; FUN-17, D20 do P4): o aluno muda o telefone dele
// e o do responsável (POST /api/student/profile; fica na Auditoria e no histórico de Meus
// dados), vê e imprime os certificados (GET /api/student/certificates e .../document, o
// mesmo documento do painel) e imprime o boletim da turma aberta (resumo de notas e
// frequência do servidor, só o que foi publicado).

export const POPUP_BLOCKED = 'O navegador bloqueou a janela de impressão. Libere pop-ups para este site.'
const PHONE_MAX = 40

function brDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''))
  return match ? `${match[3]}/${match[2]}/${match[1]}` : ''
}

function PhonesCard({ account, preview, onSaved }) {
  const toast = useToast()
  const data = account.data || {}
  const [phone, setPhone] = useState('')
  const [guardianPhone, setGuardianPhone] = useState('')
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const loaded = !!account.data
  useEffect(() => {
    if (!account.data) return
    setPhone(account.data.phone || '')
    setGuardianPhone(account.data.guardianPhone || '')
  }, [account.data])
  const canEdit = loaded && !preview && data.podeAlterarTelefone === true
  const changed = loaded && (phone.trim() !== (data.phone || '') || guardianPhone.trim() !== (data.guardianPhone || ''))

  async function save(event) {
    event.preventDefault()
    if (!canEdit || !changed) return
    setSaving(true)
    setErrors({})
    // Só o que mudou vai no pedido.
    const payload = {}
    if (phone.trim() !== (data.phone || '')) payload.phone = phone.trim()
    if (guardianPhone.trim() !== (data.guardianPhone || '')) payload.guardianPhone = guardianPhone.trim()
    try {
      const result = await api.post('/api/student/profile', payload)
      onSaved(result)
      if (toast) toast.success('Telefone salvo. A escola já vê o número novo.')
    } catch (error) {
      const field = error?.data?.field
      if (field === 'phone' || field === 'guardianPhone') setErrors({ [field]: error.message })
      else if (toast) toast.error(error.message || 'Não foi possível salvar.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader title="Telefones" subtitle="Para a escola falar com você e com o seu responsável." />
      <CardBody>
        {account.error && !loaded ? <p className="text-sm text-muted">Não foi possível carregar os telefones agora.</p> : (
          <form className="space-y-3" onSubmit={save} noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Seu telefone" type="tel" inputMode="tel" autoComplete="tel" maxLength={PHONE_MAX} placeholder="(81) 99999-0000"
                value={phone} onChange={(e) => { setPhone(e.target.value); setErrors((cur) => ({ ...cur, phone: undefined })) }}
                disabled={!canEdit || saving} error={errors.phone} />
              <Input label="Telefone do responsável" type="tel" inputMode="tel" maxLength={PHONE_MAX} placeholder="(81) 99999-0000"
                value={guardianPhone} onChange={(e) => { setGuardianPhone(e.target.value); setErrors((cur) => ({ ...cur, guardianPhone: undefined })) }}
                disabled={!canEdit || saving} error={errors.guardianPhone} />
            </div>
            {loaded && !preview && !canEdit && <p className="text-sm text-muted">Seu cadastro está encerrado: para mudar o telefone, fale com a secretaria.</p>}
            {canEdit && <p className="text-sm text-muted">Com DDD. A mudança fica registrada no histórico do seu cadastro.</p>}
            <Button type="submit" icon={Phone} loading={saving} disabled={!canEdit || !changed} title={preview ? PREVIEW_DISABLED_TEXT : undefined}>Salvar telefones</Button>
            <PreviewDisabledNote />
          </form>
        )}
      </CardBody>
    </Card>
  )
}

function CertificatesCard({ enabled, displayName }) {
  const toast = useToast()
  const list = useApi(enabled ? '/api/student/certificates' : null, [enabled])
  const [busy, setBusy] = useState('')
  const certificados = Array.isArray(list.data?.certificados) ? list.data.certificados : []

  async function print(cert) {
    setBusy(cert.id)
    // A janela abre no clique (depois de esperar o servidor o navegador bloqueia).
    const win = openPrintWindow('Preparando o certificado…')
    try {
      const documento = await api.get(`/api/student/certificates/${encodeURIComponent(cert.id)}/document`)
      if (!win) { if (toast) toast.error(POPUP_BLOCKED); return }
      if (!printCertificates([documento], win, { displayName }) && toast) toast.error('A janela de impressão foi fechada.')
    } catch (error) {
      try { win?.close() } catch { /* janela já fechada */ }
      if (toast) toast.error(error.message || 'Não foi possível abrir o certificado.')
    } finally {
      setBusy('')
    }
  }

  return (
    <Card>
      <CardHeader title="Certificados" subtitle="Os certificados de conclusão que a escola emitiu para você." />
      <CardBody>
        {list.loading ? <p className="text-sm text-muted">Carregando…</p>
          : list.error ? <p className="text-sm text-muted">Não foi possível carregar os certificados agora. <button type="button" className="font-semibold text-text underline" onClick={() => list.refetch()}>Tentar de novo</button></p>
          : certificados.length === 0 ? <p className="text-sm text-muted">Nenhum certificado emitido ainda. Ele aparece aqui quando a escola emitir.</p>
          : (
            <ul className="space-y-3">
              {certificados.map((cert) => {
                const cancelado = cert.situacao === 'Cancelado'
                return (
                  <li key={cert.id} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-[0.9375rem] font-semibold text-text">{cert.curso}{cert.turma ? ` · turma ${cert.turma}` : ''}</p>
                        <p className="font-mono text-sm text-muted">{cert.codigo}</p>
                        <p className="text-sm text-muted">Emitido em {brDate(cert.emitidoEm) || '—'}{cert.cargaHoraria !== null && cert.cargaHoraria !== undefined ? ` · ${cert.cargaHoraria} horas` : ''}</p>
                        {cancelado && <p className="text-sm text-muted">{cert.motivoCancelamento || 'Cancelado pela escola.'}</p>}
                        {!cancelado && cert.formatoAntigo && <p className="text-sm text-muted">Emitido no formato antigo, sem documento para imprimir. Peça a 2ª via à secretaria.</p>}
                      </div>
                      <Badge tone={cancelado ? 'danger' : 'success'}>{cert.situacao}</Badge>
                    </div>
                    {!cancelado && cert.temDocumento && (
                      <Button className="mt-3" variant="secondary" icon={Printer} loading={busy === cert.id} onClick={() => print(cert)}>Imprimir</Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        <p className="mt-3 text-sm text-muted">Qualquer pessoa confere o certificado pelo código, na página Validar certificado (o QR impresso abre essa página).</p>
      </CardBody>
    </Card>
  )
}

function BoletimCard({ courseId, studentClass, courseName, aluno, identidade }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const ready = !!(courseId && studentClass)

  async function print() {
    if (!ready) return
    setBusy(true)
    const win = openPrintWindow('Preparando o boletim…')
    try {
      const query = `courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(studentClass)}`
      const [resumo, frequencia] = await Promise.all([
        api.get(`/api/student/grades-summary?${query}`),
        api.get(attendancePath(courseId, studentClass)),
      ])
      if (!win) { if (toast) toast.error(POPUP_BLOCKED); return }
      if (!printBoletimAluno({ resumo, frequencia, aluno, curso: courseName, identidade }, win) && toast) toast.error('A janela de impressão foi fechada.')
    } catch (error) {
      try { win?.close() } catch { /* janela já fechada */ }
      if (toast) toast.error(error.message || 'Não foi possível montar o boletim.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="Boletim" subtitle={ready ? `Notas publicadas e frequência da turma ${studentClass}${courseName ? ` (${courseName})` : ''}.` : 'Escolha uma turma para imprimir o boletim.'} />
      <CardBody>
        <Button variant="secondary" icon={FileText} loading={busy} disabled={!ready} onClick={print}>Imprimir meu boletim</Button>
        <p className="mt-2 text-sm text-muted">No celular, escolha “Salvar como PDF” na janela de impressão.</p>
      </CardBody>
    </Card>
  )
}

export default function ContaPage() {
  const { auth } = useAuth()
  const { branding } = useBranding()
  const { courseId, studentClass } = useStudent()
  // Pré-visualização como aluno (C15 / P5-S6b): o aluno virtual não tem e-mail para mostrar
  // (o endereço interno .invalid nunca aparece) e "Alterar senha" e os telefones ficam
  // desativados.
  const preview = auth.preview || null
  const account = useApi(auth.email ? '/api/student/account' : null, [auth.email])
  const matricula = account.data && typeof account.data.matricula === 'string' ? account.data.matricula : ''
  const toast = useToast()
  const [changing, setChanging] = useState(false)
  const student = auth.student || {}
  const name = (student.nomeSocial && student.nomeSocial.trim()) || student.name || ''
  const classes = Array.isArray(student.classes) ? student.classes : []
  const courses = Array.isArray(student.courses) ? student.courses : []
  const courseName = courses.find((entry) => entry.id === courseId)?.name || ''
  const email = preview ? '' : displayEmail(student.email || auth.email || '')
  const classLabel = (item) => {
    const course = courses.find((entry) => entry.id === item.courseId)
    return course?.name ? `${item.name} (${course.name})` : item.name
  }
  const rows = [
    ['Nome', name],
    ['E-mail', email],
    ...(matricula ? [['Matrícula', matricula]] : []),
    ...(classes.length ? [[classes.length > 1 ? 'Turmas' : 'Turma', classes.map(classLabel).join(', ')]] : []),
  ]
  const identidade = { escola: schoolFromBranding(branding), displayName: branding?.displayName || '' }
  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <PageHeader title="Minha conta" subtitle="Para corrigir nome, e-mail ou turma, fale com o professor ou a secretaria. O telefone você mesmo atualiza.">
        <HelpLink topic="minha-conta" doc="aluno" className="h-11 w-11" />
      </PageHeader>
      <Card>
        <CardHeader title="Seus dados" />
        <CardBody>
          <dl className="grid gap-3 sm:grid-cols-[140px_1fr] text-sm">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="min-w-0 break-words font-medium text-text">{value || '—'}</dd>
              </div>
            ))}
          </dl>
        </CardBody>
      </Card>
      <PhonesCard account={account} preview={preview} onSaved={(result) => account.setData((current) => ({ ...(current || {}), ...result }))} />
      <BoletimCard courseId={courseId} studentClass={studentClass} courseName={courseName} aluno={{ nome: name, matricula, email }} identidade={identidade} />
      <CertificatesCard enabled={!!auth.email} displayName={identidade.displayName} />
      <Card>
        <CardHeader title="Senha" subtitle="Para trocar, informe a senha atual e escolha uma nova." />
        <CardBody>
          {changing ? (
            <PasswordChangeForm
              kind="student"
              endpoint="/api/student/change-password"
              askCurrent
              currentLabel="Senha atual"
              onCancel={() => setChanging(false)}
              onChanged={() => {
                setChanging(false)
                if (toast) toast.success('Senha alterada. Use a senha nova no próximo acesso.')
              }}
            />
          ) : (
            <>
              <Button variant="secondary" icon={KeyRound} disabled={!!preview} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={() => setChanging(true)}>Alterar senha</Button>
              <PreviewDisabledNote className="mt-2" />
            </>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Seus dados pessoais" subtitle="Baixe ou imprima uma cópia do que o IClass guarda sobre você (LGPD)." />
        <CardBody>
          <Link to="/aluno/meus-dados" className="inline-flex h-[38px] items-center gap-2 rounded-lg border border-border bg-surface-raised px-4 text-sm font-semibold text-text transition-all duration-300 hover:border-[var(--border-strong)] hover:bg-surface-2">
            <ShieldCheck aria-hidden="true" size={16} />Ver meus dados
          </Link>
        </CardBody>
      </Card>
    </div>
  )
}
