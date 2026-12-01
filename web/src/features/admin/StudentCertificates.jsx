import { useState } from 'react'
import { Award, FileClock, Printer, XCircle } from 'lucide-react'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { CertificateIssueDialog } from './CertificateIssueDialog'
import { GENERATE_WARNING, MERGED_ARCHIVED_TEXT, OLD_FORMAT_TEXT, POPUP_BLOCKED, brDate, certificateRow, hoursText, printCertificateIds } from './certificateActions'
import { openPrintWindow } from '../../lib/printDocument'
import { compareOrdinal } from '../../lib/textSearch'
import { isAnonymizedStatus } from './studentDeletion'

// Certificados na ficha do aluno (fase 3, B17 / P4-S12, FUN-07): a lista (código,
// situação, curso e turma), "Emitir certificado" (diálogo com os requisitos), "Imprimir",
// "Cancelar" com motivo e, no certificado antigo sem documento, "Gerar documento" (com os
// dados de hoje, depois de avisar). Quem não tem students.certificates (o professor) só
// vê a lista. Usada no modal da tela Alunos e na aba Certificados da ficha (/alunos/:id).
const REVOKE_REASON_MAX = 500

export function StudentCertificates({ student, certificates, canManage = false, displayName = '', onChanged, compact = false }) {
  const toast = useToast()
  const [issuing, setIssuing] = useState(false)
  const [revoking, setRevoking] = useState(null)
  const [generating, setGenerating] = useState(null)
  const [busy, setBusy] = useState('')
  const rows = (Array.isArray(certificates) ? certificates : []).map(certificateRow)
    .sort((a, b) => compareOrdinal(String(b.emitidoEm || ''), String(a.emitidoEm || '')))
  const anonymized = isAnonymizedStatus(student?.status) || !!student?.anonymizedAt
  const issuedCount = rows.filter((row) => !row.cancelado).length

  async function print(row) {
    setBusy(row.id)
    try {
      const result = await printCertificateIds([row.id], { displayName })
      if (!result.ok) toast.error(result.error)
      else if (result.modeloMudou) toast.info('A Identidade visual mudou depois da emissão: a 2ª via sai com o modelo da emissão.')
    } finally {
      setBusy('')
    }
  }

  async function revoke(reason) {
    await api.post('/api/admin/certificates/revoke', { id: revoking.id, reason })
    toast.success(`Certificado ${revoking.codigo} cancelado.`)
    setRevoking(null)
    onChanged?.()
  }

  // A janela de impressão abre no clique, antes de esperar o servidor (depois do await o
  // navegador bloqueia); se a geração falhar, ela fecha e o erro fica no diálogo.
  async function generate() {
    const target = generating
    const win = openPrintWindow('Gerando o documento…')
    let result
    try {
      result = await api.post(`/api/admin/certificates/${encodeURIComponent(target.id)}/generate-document`, {})
    } catch (error) {
      try { win?.close() } catch { /* janela já fechada */ }
      throw error
    }
    setGenerating(null)
    onChanged?.()
    toast.success('Documento gerado com os dados de hoje. Confira antes de entregar.')
    if (!win) { toast.error(POPUP_BLOCKED); return }
    const printed = await printCertificateIds([target.id], { displayName, documentos: [result], win })
    if (!printed.ok) toast.error(printed.error)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-subtle">{issuedCount} emitido(s){rows.length > issuedCount ? ` · ${rows.length - issuedCount} cancelado(s)` : ''}</span>
        {canManage && !anonymized && <Button size="sm" variant="secondary" icon={Award} onClick={() => setIssuing(true)}>Emitir certificado</Button>}
      </div>
      {rows.length === 0 ? <p className="text-xs text-muted">Nenhum certificado.</p> : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-md border border-border p-2.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm text-text break-words">{row.curso}{row.turma ? ` · turma ${row.turma}` : ''}</p>
                  <p className="font-mono text-subtle">{row.codigo}</p>
                  <p className="text-subtle">Emitido em {brDate(row.emitidoEm)}{row.cargaHoraria !== null ? ` · ${hoursText(row.cargaHoraria)}` : ''}{row.dataConclusao ? ` · conclusão ${brDate(row.dataConclusao)}` : ''}</p>
                  {row.formatoAntigo && !row.cancelado && <p className="text-subtle">{OLD_FORMAT_TEXT}</p>}
                  {row.arquivadoNaMesclagem && !row.cancelado && <p className="text-subtle" data-testid="certificado-mesclado">{MERGED_ARCHIVED_TEXT}</p>}
                  {row.cancelado && canManage && row.motivoCancelamento && <p className="text-subtle">Motivo: {row.motivoCancelamento}</p>}
                  {row.titular !== 'ativo' && <p className="text-subtle">{row.titular === 'apagado' ? 'Cadastro apagado: o código continua conferível, sem o nome.' : 'Cadastro anonimizado: o código continua conferível, sem o nome.'}</p>}
                </div>
                <Badge tone={row.cancelado ? 'danger' : 'success'}>{row.situacao}</Badge>
              </div>
              {canManage && !row.cancelado && (
                <div className={`mt-2 flex flex-wrap gap-2 ${compact ? '' : 'border-t border-border pt-2'}`}>
                  {row.temDocumento && <Button size="sm" variant="secondary" icon={Printer} loading={busy === row.id} onClick={() => print(row)}>Imprimir</Button>}
                  {row.formatoAntigo && row.titular === 'ativo' && <Button size="sm" variant="secondary" icon={FileClock} onClick={() => setGenerating(row)}>Gerar documento</Button>}
                  <Button size="sm" variant="ghost" icon={XCircle} onClick={() => setRevoking(row)}>Cancelar certificado</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <>
          <CertificateIssueDialog open={issuing} onClose={() => setIssuing(false)} student={student} displayName={displayName} onIssued={() => onChanged?.()} />
          <ConfirmDialog open={!!revoking} onClose={() => setRevoking(null)} onConfirm={revoke}
            title={revoking ? `Cancelar o certificado ${revoking.codigo}?` : 'Cancelar o certificado?'}
            message="O certificado continua registrado, mas a validação passa a responder Cancelado. Não dá para desfazer: para valer de novo, emita outro."
            confirmLabel="Cancelar certificado" cancelLabel="Voltar" tone="danger"
            requireReason reasonLabel="Motivo do cancelamento (fica na Auditoria)" reasonMaxLength={REVOKE_REASON_MAX} reasonPlaceholder="Ex.: emitido com a data de conclusão errada." />
          <ConfirmDialog open={!!generating} onClose={() => setGenerating(null)} onConfirm={generate}
            title="Gerar o documento deste certificado?" message={GENERATE_WARNING} confirmLabel="Gerar e imprimir" tone="primary" />
        </>
      )}
    </div>
  )
}
