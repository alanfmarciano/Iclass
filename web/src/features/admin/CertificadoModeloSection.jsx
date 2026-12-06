import { AlertTriangle, Award, Printer, RotateCcw } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { formatCharCount } from '../../components/ui/Textarea'
import { openPrintWindow, safeImageUrl } from '../../lib/printDocument'
import {
  CERT_FOOTER_MAX, CERT_TEXT_MAX, CERT_TITLE_MAX, CERT_VARIABLES, DEFAULT_CERT_TEXT, DEFAULT_CERT_TITLE,
  formatDateLong, printCertificates, sampleCertificateDocument,
} from '../../lib/certificatePrint'

// Identidade visual > Certificado (fase 3, B17 / P4-S12, FUN-07; telas do P4): o modelo do
// certificado no nível que está sendo editado (Sistema, Escola ou Curso; vazio herda o
// nível acima): título, texto com as variáveis (botões que inserem {nome}, {curso}...),
// logo do certificado (certLogoUrl; sem ele, o logo do tema claro), rodapé (certFooter) e
// orientação da folha. A assinatura, o responsável e a cidade continuam no cadastro da
// Escola e aparecem na prévia. A prévia usa um aluno de exemplo e a mesma montagem do
// texto que o servidor faz na emissão; "Imprimir exemplo" abre a folha de verdade.
// O que muda aqui vale para os próximos certificados: o já emitido guarda o modelo da
// emissão (a 2ª via sai igual).
const TEXT_ID = 'identidade-cert-texto'

function ownOrInherited(form, inherited, key) {
  const own = form?.[key]
  if (own !== undefined && own !== null && String(own).trim() !== '') return String(own)
  const parent = inherited?.[key]
  return parent !== undefined && parent !== null ? String(parent) : ''
}

// Dados da escola que entram no certificado: os do cadastro da Escola (a do nível editado;
// no Curso, a escola do curso; no Sistema, nenhuma).
export function certificateSchoolInfo({ scope, target, inherited }) {
  const info = (scope === 'school' ? target?.info : inherited?.institution) || {}
  return {
    escola: info.tradeName || (scope === 'school' ? target?.name : inherited?.schoolName) || '',
    cidade: info.cityState || '',
    responsavel: info.directorName || '',
    cargoResponsavel: info.directorRole || '',
    assinaturaUrl: info.signatureUrl || '',
  }
}

export function certificateSampleFor({ form, inherited, scope, target }) {
  const school = certificateSchoolInfo({ scope, target, inherited })
  return sampleCertificateDocument({
    titulo: ownOrInherited(form, inherited, 'certTitle'),
    texto: ownOrInherited(form, inherited, 'certText'),
    orientacao: ownOrInherited(form, inherited, 'certOrientation'),
    rodape: ownOrInherited(form, inherited, 'certFooter'),
    logoUrl: ownOrInherited(form, inherited, 'certLogoUrl') || ownOrInherited(form, inherited, 'logoLightUrl'),
    curso: scope === 'course' ? target?.name : '',
    ...school,
  })
}

// Prévia na tela: a folha em miniatura, na proporção do A4 da orientação escolhida.
export function CertificatePreview({ documento }) {
  const cert = documento?.certificado || {}
  const modelo = documento?.modelo || {}
  const landscape = modelo.orientacao !== 'retrato'
  const logo = safeImageUrl(modelo.logoUrl)
  const assinatura = safeImageUrl(modelo.assinaturaUrl)
  const local = [cert.cidade, formatDateLong(cert.emitidoEm)].filter(Boolean).join(', ')
  return (
    <div data-testid="cert-preview" aria-label="Prévia do certificado com dados de exemplo"
      className={`mx-auto flex w-full flex-col items-center overflow-hidden rounded-lg border border-border bg-white p-[4%] text-center text-[#171a21] shadow-sm ${landscape ? 'aspect-[297/210]' : 'aspect-[210/297] max-w-[22rem]'}`}>
      {logo && <img src={logo} alt="" className="max-h-[12%] max-w-[35%] object-contain" />}
      {cert.escola && <p className="mt-1 text-[0.5625rem] font-bold sm:text-[0.6875rem]">{cert.escola}</p>}
      <p className="mt-[2%] font-serif text-sm font-bold uppercase tracking-[0.12em] text-[#182033] sm:text-xl">{modelo.titulo}</p>
      <p className="mt-[2%] max-w-[85%] whitespace-pre-line font-serif text-[0.5625rem] leading-relaxed sm:text-xs">{modelo.texto}</p>
      {local && <p className="mt-[2%] text-[0.5rem] sm:text-[0.625rem]">{local}.</p>}
      <div className="mt-auto flex w-full items-end justify-between gap-2">
        <span className="w-[22%]" aria-hidden="true" />
        <div className="flex flex-col items-center">
          {assinatura && <img src={assinatura} alt="" className="max-h-6 max-w-[8rem] object-contain" />}
          <span className="block w-28 border-t border-[#182033] sm:w-40" />
          <span className="mt-0.5 text-[0.5rem] font-bold sm:text-[0.625rem]">{modelo.responsavel || 'Responsável pela instituição'}</span>
          {modelo.cargoResponsavel && <span className="text-[0.4375rem] text-[#596273] sm:text-[0.5625rem]">{modelo.cargoResponsavel}</span>}
        </div>
        <div className="flex w-[22%] items-center justify-end gap-1 text-left">
          <span className="grid aspect-square w-8 shrink-0 place-items-center border border-dashed border-[#8790a0] text-[0.375rem] text-[#8790a0] sm:w-10">QR</span>
          <span className="hidden font-mono text-[0.4375rem] leading-tight sm:block">{cert.codigo}</span>
        </div>
      </div>
      {modelo.rodape && <p className="mt-1 text-[0.4375rem] text-[#596273] sm:text-[0.5625rem]">{modelo.rodape}</p>}
    </div>
  )
}

export function CertificadoModeloSection({ form, inherited, set, canManage, scope, target, displayName = '', onPrintError }) {
  const documento = certificateSampleFor({ form, inherited, scope, target })
  const school = certificateSchoolInfo({ scope, target, inherited })
  const text = form?.certText || ''
  const inheritedOrientation = inherited?.certOrientation === 'retrato' ? 'retrato' : 'paisagem'

  function insertVariable(key) {
    const token = `{${key}}`
    const field = typeof document !== 'undefined' ? document.getElementById(TEXT_ID) : null
    const current = text
    const start = field && Number.isInteger(field.selectionStart) ? field.selectionStart : current.length
    const end = field && Number.isInteger(field.selectionEnd) ? field.selectionEnd : current.length
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`.slice(0, CERT_TEXT_MAX)
    set({ certText: next })
    if (field) {
      requestAnimationFrame(() => {
        try { field.focus(); field.setSelectionRange(start + token.length, start + token.length) } catch { /* campo saiu da tela */ }
      })
    }
  }

  function printSample() {
    const win = openPrintWindow('Preparando o exemplo do certificado…')
    if (!win || !printCertificates([documento], win, { displayName })) onPrintError?.('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.')
  }

  return (
    <section className="pt-3 border-t border-border space-y-3" aria-labelledby="identidade-certificado-title">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary"><Award size={17} aria-hidden="true" /></span>
        <div>
          <h2 id="identidade-certificado-title" className="text-sm font-semibold text-text">Certificado</h2>
          <p className="mt-1 text-2xs leading-relaxed text-muted">Modelo dos próximos certificados emitidos. Certificado já emitido guarda o modelo da emissão: a 2ª via sai igual.</p>
        </div>
      </div>
      <Input label="Título" value={form.certTitle || ''} maxLength={CERT_TITLE_MAX} disabled={!canManage} onChange={(e) => set({ certTitle: e.target.value })} placeholder={inherited.certTitle || DEFAULT_CERT_TITLE} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={TEXT_ID} className="text-sm font-medium text-text">Texto</label>
        <textarea id={TEXT_ID} value={text} maxLength={CERT_TEXT_MAX} disabled={!canManage} rows={4}
          onChange={(e) => set({ certText: e.target.value })} placeholder={inherited.certText || DEFAULT_CERT_TEXT}
          className="px-3 py-2 rounded-md bg-surface border border-border text-text text-sm min-h-[100px] disabled:opacity-60" />
        {text.length >= 1800 && <span aria-live="polite" className="self-end text-xs text-muted">{formatCharCount(text.length)} de {formatCharCount(CERT_TEXT_MAX)} caracteres</span>}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Inserir variável no texto">
          {CERT_VARIABLES.map((variable) => (
            <button key={variable.key} type="button" disabled={!canManage} onClick={() => insertVariable(variable.key)}
              title={`Insere {${variable.key}}`} className="rounded-full border border-border bg-surface-2 px-2.5 py-1 text-2xs text-text hover:border-[var(--border-strong)] disabled:opacity-50">
              {variable.label}
            </button>
          ))}
          {text && <button type="button" disabled={!canManage} onClick={() => set({ certText: '' })} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-2xs text-muted hover:text-text disabled:opacity-50"><RotateCcw size={12} aria-hidden="true" />{scope === 'system' ? 'Usar o texto padrão' : 'Herdar o texto'}</button>}
        </div>
        <p className="text-2xs text-subtle">Vazio, {scope === 'system' ? 'vale o texto padrão' : 'vale o texto do nível acima'}. Sem carga horária no curso, o texto padrão não fala dela.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select label="Orientação da folha" value={form.certOrientation || ''} disabled={!canManage} onChange={(e) => set({ certOrientation: e.target.value })}>
          <option value="">{scope === 'system' ? 'Padrão (paisagem)' : `Herda (${inheritedOrientation})`}</option>
          <option value="paisagem">Paisagem</option>
          <option value="retrato">Retrato</option>
        </Select>
        <Input label="Logo do certificado — URL" value={form.certLogoUrl || ''} disabled={!canManage} onChange={(e) => set({ certLogoUrl: e.target.value })} placeholder={inherited.certLogoUrl || 'usa o logo do tema claro'} />
      </div>
      <Input label="Rodapé do certificado" value={form.certFooter || ''} maxLength={CERT_FOOTER_MAX} disabled={!canManage} onChange={(e) => set({ certFooter: e.target.value })} placeholder={inherited.certFooter || 'opcional (ex.: autorização de funcionamento)'} />
      <p className="text-2xs text-subtle">Assinatura, responsável e cidade vêm do cadastro da escola (Escolas → editar){scope === 'system' ? '; no Sistema a prévia sai sem escola' : school.escola ? `: ${school.escola}` : ''}.</p>
      {documento.avisos.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning-soft p-3 text-xs text-text">
          {documento.avisos.map((aviso) => <li key={aviso} className="flex gap-2"><AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />{aviso}</li>)}
        </ul>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">Prévia com dados de exemplo</p>
          <Button type="button" size="sm" variant="secondary" icon={Printer} onClick={printSample}>Imprimir exemplo</Button>
        </div>
        <CertificatePreview documento={documento} />
      </div>
    </section>
  )
}
