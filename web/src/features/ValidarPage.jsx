import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BadgeCheck, Ban, SearchX, ShieldQuestion } from 'lucide-react'
import { api } from '../lib/api'
import { Button } from '../components/ui/Button'
import { useBranding } from '../context/BrandingProvider'

// Validar certificado (fase 3, B17 / P4-S12, FUN-07; D14 do P4): /validar e
// /validar/:codigo, páginas públicas, sem login, abertas pelo QR do certificado no
// celular. O código é digitado como está no papel (IC-XXXX-XXXX-XXXX; a máscara põe os
// hífens e as maiúsculas, e o servidor ainda aceita O no lugar de 0 e I/L no lugar de 1)
// ou é o antigo CERT-... . A resposta vem de GET /api/public/certificates/:codigo (só o que
// está impresso e a situação: nunca e-mail, quem emitiu nem o motivo do cancelamento;
// 30 consultas por minuto por endereço). A marca é a do Sistema (white-label).
export const CODE_EXAMPLE = 'IC-7K3M-Q9XW-2HDA'
const OLD_PREFIX = 'CERT'

// Máscara do campo: maiúsculas, só letras, números e hífen; o código novo ganha 'IC-' e
// os hífens a cada 4; o antigo (CERT-...) fica como foi digitado.
export function formatCodeInput(raw) {
  const compact = String(raw ?? '').toUpperCase().replace(/[^0-9A-Z-]/g, '')
  if (!compact) return ''
  if (compact.startsWith(OLD_PREFIX) || (OLD_PREFIX.startsWith(compact) && compact.startsWith('C'))) return compact.slice(0, 60)
  let body = compact.replace(/-/g, '')
  if (body.startsWith('IC')) body = body.slice(2)
  else if (body === 'I') return 'I'
  if (!body) return compact.slice(0, 3)
  body = body.slice(0, 12)
  const groups = [body.slice(0, 4), body.slice(4, 8), body.slice(8, 12)].filter(Boolean)
  return `IC-${groups.join('-')}`
}

// O código pronto para consultar: o novo com os 12 caracteres, ou o antigo.
export function isCompleteCode(code) {
  const value = String(code ?? '').trim().toUpperCase()
  if (value.startsWith(`${OLD_PREFIX}-`)) return value.length > 5
  return /^IC-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(value)
}

function brDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : null
}

function hours(value) {
  return Number.isInteger(value) ? `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} horas` : null
}

// Resultado da consulta -> o que a tela mostra.
export function resultView(state) {
  if (!state) return null
  if (state.kind === 'ok') {
    const data = state.data || {}
    const pairs = [
      ['Nome', data.nomeDisponivel === false || !data.nome ? 'Não disponível (o cadastro do aluno foi encerrado)' : data.nome],
      ['Curso', data.curso],
      ['Carga horária', hours(data.cargaHoraria)],
      ['Conclusão', brDate(data.dataConclusao)],
      ['Escola', data.escola],
      ['Emitido em', brDate(data.emitidoEm)],
      ['Código', data.codigo],
    ].filter(([, value]) => value)
    if (data.situacao === 'Cancelado' || data.valido === false) {
      return { tone: 'danger', title: 'Certificado cancelado', text: 'Este certificado foi cancelado pela escola e não vale mais. Em caso de dúvida, procure a secretaria.', pairs: pairs.filter(([label]) => ['Curso', 'Escola', 'Código'].includes(label)) }
    }
    return {
      tone: 'success',
      title: 'Certificado válido',
      text: data.formatoAntigo ? 'Emitido no formato antigo: a carga horária e as datas podem não constar.' : 'Os dados abaixo são os que a escola registrou na emissão.',
      pairs,
    }
  }
  if (state.kind === 'not_found') return { tone: 'neutral', title: 'Certificado não encontrado', text: 'Nenhum certificado com este código. Confira as letras e os números do papel e tente de novo.', pairs: [] }
  return { tone: 'neutral', title: 'Não foi possível conferir', text: state.message || 'Tente de novo em instantes.', pairs: [] }
}

const TONES = {
  success: { box: 'border-success/40 bg-success-soft', icon: BadgeCheck, iconClass: 'text-success' },
  danger: { box: 'border-danger/40 bg-danger-soft', icon: Ban, iconClass: 'text-danger' },
  neutral: { box: 'border-border bg-surface', icon: SearchX, iconClass: 'text-muted' },
}

export default function ValidarPage() {
  const { codigo: param = '' } = useParams()
  const navigate = useNavigate()
  const { branding } = useBranding() || {}
  const [code, setCode] = useState(() => formatCodeInput(param))
  const [state, setState] = useState(null)
  const [loading, setLoading] = useState(false)
  // Conferir de novo o mesmo código (o endereço não muda): a consulta roda outra vez.
  const [again, setAgain] = useState(0)

  useEffect(() => { document.title = `Validar certificado · ${branding?.displayName || 'IClass'}` }, [branding?.displayName])

  // /validar/:codigo (o QR): consulta ao abrir, e de novo quando o endereço muda.
  useEffect(() => {
    const value = String(param || '').trim()
    if (!value) { setState(null); return undefined }
    setCode(formatCodeInput(value))
    let active = true
    setLoading(true)
    setState(null)
    api.get(`/api/public/certificates/${encodeURIComponent(value)}`, { auth: false })
      .then((data) => { if (active) setState({ kind: 'ok', data }) })
      .catch((error) => {
        if (!active) return
        if (error.status === 404) setState({ kind: 'not_found' })
        else setState({ kind: 'error', message: error.message })
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [param, again])

  function submit(event) {
    event.preventDefault()
    const value = code.trim()
    if (!value) return
    if (value === formatCodeInput(param)) setAgain((count) => count + 1)
    else navigate(`/validar/${encodeURIComponent(value)}`)
  }

  const view = resultView(state)
  const tone = view ? TONES[view.tone] : null
  const logo = branding?.logoLightUrl || branding?.logoUrl || ''
  const name = branding?.displayName || 'IClass'

  return (
    <main className="min-h-screen bg-bg text-text">
      <div className="mx-auto max-w-xl px-4 py-6 sm:py-10">
        <nav className="mb-6 text-sm">
          <Link to="/" className="inline-flex items-center gap-1.5 text-muted hover:text-text"><ArrowLeft aria-hidden="true" size={16} /> Voltar ao {name}</Link>
        </nav>
        <header className="mb-5 flex items-center gap-3">
          {logo ? <img src={logo} alt="" className="h-10 w-auto max-w-[140px] object-contain" /> : <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary text-primary-fg"><ShieldQuestion aria-hidden="true" size={20} /></span>}
          <div>
            <p className="text-xs text-muted">{name}</p>
            <h1 className="text-xl font-semibold">Validar certificado</h1>
          </div>
        </header>
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <label htmlFor="codigo-certificado" className="block text-sm font-medium">Código do certificado</label>
          <input id="codigo-certificado" value={code} onChange={(event) => setCode(formatCodeInput(event.target.value))}
            autoCapitalize="characters" autoComplete="off" spellCheck={false} inputMode="text" maxLength={60}
            placeholder={CODE_EXAMPLE} aria-describedby="codigo-ajuda"
            className="h-12 w-full rounded-lg border border-border bg-surface-2 px-3.5 font-mono text-base tracking-wider text-text placeholder:text-subtle" />
          <p id="codigo-ajuda" className="text-xs text-muted">Digite o código impresso no certificado, perto do QR code (exemplo: {CODE_EXAMPLE}).</p>
          <Button type="submit" className="w-full sm:w-auto" loading={loading} disabled={!isCompleteCode(code)}>Conferir</Button>
        </form>

        <div aria-live="polite" className="mt-4">
          {view && (
            <section className={`rounded-xl border p-4 ${tone.box}`}>
              <h2 className="flex items-center gap-2 text-lg font-semibold"><tone.icon aria-hidden="true" size={22} className={tone.iconClass} />{view.title}</h2>
              <p className="mt-1 text-sm text-text">{view.text}</p>
              {view.pairs.length > 0 && (
                <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
                  {view.pairs.map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted">{label}</dt>
                      <dd className={`break-words font-medium ${label === 'Código' ? 'font-mono' : ''}`}>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          )}
        </div>
        <p className="mt-6 text-xs text-muted">A consulta funciona na rede da escola. Fora dela, confirme o certificado com a secretaria.</p>
      </div>
    </main>
  )
}
