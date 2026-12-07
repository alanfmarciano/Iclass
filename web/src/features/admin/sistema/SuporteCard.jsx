// Cartão "Suporte" da tela Sistema (fase 4, D4 = G6-S4; OPS-11, OPS-22). O IClass roda só na
// rede da escola, sem nuvem: nada sai sozinho para o suporte. Quem pede ajuda manda, pelo
// WhatsApp ou e-mail, o que este cartão entrega:
// - o código curto desta instalação (o mesmo do cartão Sobre, shortInstallId);
// - "Copiar resumo para o suporte": o texto de GET /api/admin/system/diagnostics/summary num
//   campo somente leitura, para a pessoa ver o que vai antes de copiar (lib/clipboard.js; sem
//   a área de transferência, o texto fica selecionado para o Ctrl+C, e a instrução é lida pelo
//   leitor de tela a cada clique, pelo announce do M-ANUNCIO e pela descrição do campo);
// - "Baixar pacote de diagnóstico": o ZIP de GET /api/admin/system/diagnostics pelo mesmo
//   downloadFile do cartão Backup, com o botão em espera enquanto o servidor monta o pacote e o
//   erro com o código do pedido (o suporte acha o pedido no registro de pedidos, D2). O botão
//   em espera continua ligado (aria-disabled e aria-busy, sem disabled): o botão desligado perde
//   o foco, e quem usa o teclado ia parar no <body>, fora do cartão;
// - o que vai e o que não vai (as máscaras de backend/utils/diagnosticsMask.js).
// Só o administrador pleno vê o cartão (SistemaPage); o servidor recusa as duas rotas para as
// outras contas (contrato C-G6-8).
import { useEffect, useRef, useState } from 'react'
import { Copy, Download, LifeBuoy, Loader2, RefreshCw } from 'lucide-react'
import { Card, CardHeader, CardBody } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useApi } from '../../../hooks/useApi'
import { api, downloadFile } from '../../../lib/api'
import { copyText } from '../../../lib/clipboard'
import { announce } from '../../../lib/announce'
import { cn } from '../../../lib/cn'
import { useToast } from '../../../context/ToastProvider'
import { shortInstallId } from './SobreCard'

export const SUMMARY_PATH = '/api/admin/system/diagnostics/summary'
export const PACKAGE_PATH = '/api/admin/system/diagnostics'
export const PACKAGE_FALLBACK_NAME = 'diagnostico-iclass.zip'

// O que vai e o que não vai, igual ao fim do resumo.txt do pacote (diagnosticsText.js). As pastas
// só vão no pacote (resumo.json); o texto para colar não as traz.
export const SUPPORT_GOES = 'Vai: o código da instalação, a versão e a situação do computador, do servidor, do banco e dos backups; no pacote, também as pastas do IClass neste computador e os registros técnicos dos últimos dias.'
export const SUPPORT_STAYS = 'Não vai: senhas, notas, respostas de prova, textos e nomes dos alunos. Os e-mails aparecem como [e-mail], o endereço de cada aparelho só com o começo (192.168.0.x) e as pastas dos alunos como [pasta do aluno].'
export const SUPPORT_MANUAL_NOTE = 'Nada é enviado sozinho: você escolhe o que mandar e para quem.'
export const MANUAL_COPY_TEXT = 'O navegador não deixou copiar sozinho nesta conexão. O texto já está selecionado: copie com Ctrl+C (no celular, toque e segure sobre o texto).'

// Mensagem do erro com o código do pedido, quando o servidor o mandou no corpo (o 500 já traz
// "Código do erro: ..." no texto; o 503 de gravação sai com o texto fixo das telas, sem ele).
export function errorWithCode(error, fallback = 'Não foi possível falar com o servidor agora.') {
  const message = String((error && error.message) || fallback).trim()
  const code = error && error.data && error.data.requestId ? String(error.data.requestId) : ''
  if (!code || message.includes(code)) return message
  return `${message} Código do erro: ${code}.`
}

// Ícone do botão em espera (o mesmo giro do Button com loading).
function SpinnerIcon(props) {
  return <Loader2 {...props} className="animate-spin" />
}

// Diálogo do resumo, montado a cada abertura (o cartão só o põe na tela aberto): busca o texto
// da situação de agora, mostra num campo somente leitura e copia pelo botão Copiar. Fechar no
// meio da busca cancela o pedido.
function ResumoDialog({ onClose }) {
  const toast = useToast()
  const [state, setState] = useState({ status: 'loading', texto: '', error: '' })
  // Quantas vezes o navegador não deixou copiar: a cada uma, o texto é selecionado de novo
  // depois de a tela redesenhar.
  const [manual, setManual] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const textRef = useRef(null)
  const contentRef = useRef(null)
  const errorRef = useRef(null)
  // "Tentar de novo" some da tela enquanto o resumo carrega de novo: o foco vai para o próprio
  // diálogo (e não cai no <body>, perdendo a posição do leitor de tela) e, quando a resposta
  // chega, para o campo do texto, ou de volta ao "Tentar de novo" se falhar outra vez.
  const refocusRef = useRef(false)
  useEffect(() => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    let active = true
    setState({ status: 'loading', texto: '', error: '' })
    setManual(0)
    api.get(SUMMARY_PATH, controller ? { signal: controller.signal } : undefined)
      .then((r) => { if (active) setState({ status: 'ready', texto: String((r && r.texto) || ''), error: '' }) })
      .catch((e) => { if (active) setState({ status: 'error', texto: '', error: errorWithCode(e, 'Não foi possível montar o resumo agora.') }) })
    return () => { active = false; controller?.abort() }
  }, [attempt])

  useEffect(() => {
    if (!refocusRef.current || state.status === 'loading') return
    refocusRef.current = false
    const dialog = contentRef.current?.closest('[role="dialog"]')
    const active = document.activeElement
    // Se a pessoa foi para outro botão do diálogo enquanto esperava, o foco fica onde está.
    if (active && active !== document.body && active !== dialog) return
    if (state.status === 'ready') textRef.current?.focus()
    else errorRef.current?.querySelector('button')?.focus()
  }, [state.status])

  function retry() {
    refocusRef.current = true
    contentRef.current?.closest('[role="dialog"]')?.focus()
    setAttempt((n) => n + 1)
  }

  useEffect(() => {
    const area = textRef.current
    if (!manual || !area) return
    area.focus()
    area.select()
    try { area.setSelectionRange(0, area.value.length) } catch { /* alguns navegadores não deixam */ }
  }, [manual])
  // O Copiar entrega ao lib/clipboard.js o texto como o servidor mandou (com CRLF, como o
  // resumo.txt). Com a área de transferência (localhost ou https) ele vai assim; pelo IP da
  // sala (http) a cópia passa por um textarea e o navegador troca o CRLF por LF, o que não muda
  // nada no WhatsApp. O campo mostra as linhas com LF pelo mesmo motivo: com o texto diferente
  // do campo, o React gravaria o valor de novo a cada redesenho, tirando a seleção do Ctrl+C.
  async function copy() {
    if (state.status !== 'ready') return
    const result = await copyText(state.texto)
    if (result === 'copied') { setManual(0); toast.success('Resumo copiado') }
    else {
      setManual((n) => n + 1)
      // O aviso na tela não muda do primeiro para o segundo clique: o anunciador limpa e escreve
      // de novo, e o leitor de tela lê a instrução a cada vez.
      announce(MANUAL_COPY_TEXT)
    }
  }

  const ready = state.status === 'ready'
  return (
    <Modal open onClose={onClose} size="lg" title="Resumo para o suporte"
      description="Confira o que vai ser copiado e cole no WhatsApp ou no e-mail do suporte."
      footer={<>
        <Button variant="ghost" onClick={onClose}>Fechar</Button>
        <Button icon={Copy} disabled={!ready} onClick={copy}>Copiar</Button>
      </>}>
      <div ref={contentRef} className="min-w-0">
        {state.status === 'loading' && <p className="text-sm text-muted" role="status">Montando o resumo…</p>}
        {state.status === 'error' && (
          <div ref={errorRef} className="space-y-3">
            <p className="text-sm text-danger break-words" role="alert">{state.error}</p>
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={retry}>Tentar de novo</Button>
          </div>
        )}
        {ready && (
          <div className="space-y-2">
            <label htmlFor="suporte-resumo" className="block text-sm font-medium text-text">Texto que vai ser copiado</label>
            {/* Sem a área de transferência, a instrução do Ctrl+C vira a primeira parte da
                descrição do campo, que recebe o foco a cada clique em Copiar. */}
            <textarea
              id="suporte-resumo"
              ref={textRef}
              readOnly
              rows={14}
              value={state.texto.replace(/\r\n?/g, '\n')}
              spellCheck={false}
              aria-describedby={manual > 0 ? 'suporte-resumo-copia suporte-resumo-nota' : 'suporte-resumo-nota'}
              className="w-full min-w-0 resize-y rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs leading-relaxed text-text"
            />
            <p id="suporte-resumo-nota" className="text-xs text-muted">{SUPPORT_STAYS}</p>
            {manual > 0 && <p id="suporte-resumo-copia" className="text-sm text-warning">{MANUAL_COPY_TEXT}</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function SuporteCard() {
  const toast = useToast()
  const about = useApi('/api/admin/system/about')
  const code = shortInstallId(about.data?.instalacao?.id)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  // Trava pelo ref: dois cliques seguidos, antes de a tela redesenhar, não pedem dois pacotes.
  const downloadingRef = useRef(false)

  async function downloadPackage() {
    if (downloadingRef.current) return
    downloadingRef.current = true
    setDownloading(true)
    try {
      const name = await downloadFile(PACKAGE_PATH, PACKAGE_FALLBACK_NAME)
      toast.success(`Pacote de diagnóstico baixado (${name || PACKAGE_FALLBACK_NAME}). Mande o arquivo ao suporte.`)
    } catch (e) {
      toast.error(errorWithCode(e, 'Não foi possível gerar o pacote de diagnóstico agora.'))
    } finally {
      downloadingRef.current = false
      setDownloading(false)
    }
  }

  let codeText = code
  if (!code) {
    if (about.loading && !about.data) codeText = 'Carregando…'
    else if (about.error && !about.data) codeText = 'Não foi possível consultar agora.'
    else codeText = 'Ainda sem código (reinicie o IClass).'
  }
  return (
    <Card>
      <CardHeader
        title={<span className="inline-flex items-center gap-2"><LifeBuoy size={16} aria-hidden="true" /> Suporte</span>}
        subtitle="Para pedir ajuda: o código desta instalação, o resumo para colar no WhatsApp e o pacote de diagnóstico."
      />
      <CardBody className="space-y-4 min-w-0">
        <dl className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
          <dt className="text-sm text-muted">Código da instalação</dt>
          <dd className={code ? 'font-mono text-lg font-semibold tracking-wider text-text' : 'text-sm text-muted'}>{codeText}</dd>
        </dl>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button variant="secondary" icon={Copy} className="w-full sm:w-auto" onClick={() => setSummaryOpen(true)}>Copiar resumo para o suporte</Button>
          {/* Em espera sem loading/disabled do Button: o foco do teclado fica no botão. */}
          <Button variant="secondary" icon={downloading ? SpinnerIcon : Download}
            className={cn('w-full sm:w-auto', downloading && 'cursor-progress')}
            aria-busy={downloading || undefined} aria-disabled={downloading ? 'true' : undefined}
            onClick={downloadPackage}>
            {downloading ? 'Gerando o pacote…' : 'Baixar pacote de diagnóstico (ZIP)'}
          </Button>
        </div>
        <div className="space-y-1 text-xs text-muted">
          <p>{SUPPORT_GOES}</p>
          <p>{SUPPORT_STAYS}</p>
          <p>{SUPPORT_MANUAL_NOTE}</p>
        </div>
      </CardBody>
      {summaryOpen && <ResumoDialog onClose={() => setSummaryOpen(false)} />}
    </Card>
  )
}

export default SuporteCard
