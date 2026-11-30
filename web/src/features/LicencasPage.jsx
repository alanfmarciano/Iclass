import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Download, Scale } from 'lucide-react'
import { api } from '../lib/api'
import { Button } from '../components/ui/Button'
import { PageLoading } from '../components/ui/PageLoading'

// Licenças do IClass /licencas (fase 3, A21b / P6-S10: OPS-21, CRIT-12): página pública,
// com ou sem login, em qualquer aparelho. Mostra a licença de uso do IClass e os avisos das
// bibliotecas de código aberto que ele usa, como o servidor os entrega em
// /iclass-licencas.txt (o LICENSE.txt e o THIRD_PARTY_NOTICES.txt da pasta do programa).
// O texto é puro (nada de HTML): sai num <pre> com quebra de linha, que não rola para o
// lado no celular. O primeiro acesso abre esta página noutra aba.

export const LICENSES_PATH = '/iclass-licencas.txt'

export default function LicencasPage() {
  const [state, setState] = useState({ loading: true, error: '', text: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => { document.title = 'Licenças do IClass' }, [])

  useEffect(() => {
    let active = true
    setState((current) => ({ ...current, loading: true, error: '' }))
    api.get(LICENSES_PATH, { auth: false, raw: true })
      .then((text) => { if (active) setState({ loading: false, error: '', text: typeof text === 'string' ? text : '' }) })
      .catch((error) => { if (active) setState({ loading: false, error: error?.message || 'Não foi possível abrir as licenças.', text: null }) })
    return () => { active = false }
  }, [attempt])

  return (
    <main className="min-h-screen bg-bg text-text">
      <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-10 space-y-4">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-text underline underline-offset-2 hover:opacity-80">
          <ArrowLeft aria-hidden="true" size={16} /> Voltar ao IClass
        </Link>
        <article className="rounded-xl border border-border bg-surface p-4 sm:p-8 shadow-sm space-y-4 min-w-0">
          <header className="space-y-2">
            <h1 className="text-2xl font-bold inline-flex items-center gap-2">
              <Scale aria-hidden="true" size={22} className="text-primary" /> Licenças do IClass
            </h1>
            <p className="text-sm text-muted">A licença de uso do IClass e, depois dela, os avisos das bibliotecas de código aberto que ele usa, cada uma com a licença do seu autor.</p>
            <a href={LICENSES_PATH} download="iclass-licencas.txt" className="inline-flex items-center gap-1.5 text-sm font-semibold text-text underline underline-offset-2 hover:opacity-80">
              <Download aria-hidden="true" size={16} /> Baixar o texto (iclass-licencas.txt)
            </a>
          </header>

          {state.loading && state.text === null && <PageLoading />}

          {state.error && state.text === null && (
            <div role="alert" className="rounded-lg border border-border bg-surface-2 p-4 text-sm space-y-3">
              <p>{state.error}</p>
              <Button variant="secondary" size="sm" onClick={() => setAttempt((value) => value + 1)}>Tentar de novo</Button>
            </div>
          )}

          {state.text !== null && (
            <pre data-testid="licencas-texto"
              className="max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg border border-border bg-surface-2 p-3 sm:p-4 font-mono text-xs leading-relaxed text-text">
              {state.text}
            </pre>
          )}
        </article>
      </div>
    </main>
  )
}
