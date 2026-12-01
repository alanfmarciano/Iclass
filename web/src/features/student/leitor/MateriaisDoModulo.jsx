import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, ExternalLink, File, FileArchive, FileSpreadsheet, FileText, Film, Globe, Image as ImageIcon, Library, Loader2, RotateCw } from 'lucide-react'
import { Card, CardBody } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { api } from '../../../lib/api'
import { compareText } from '../../../lib/textSearch'

// "Materiais deste módulo" no leitor (fase 4, AG11; L4U, G3-L4 do desenho; contradição X11
// do plano). O PDF da situação de aprendizagem, as planilhas e os anexos do módulo chegam
// ao aluno pela Biblioteca do curso: os itens com o moduleId do módulo da unidade aberta.
// A lista vem de /api/student/library, a mesma da página Biblioteca, que já aplica a regra
// de quem vê (item da turma, item escondido como a versão do professor, versão da turma) e
// devolve o link do arquivo com a sessão do pedido; o download (/uploads, server.js) confere
// a mesma regra. Nada novo no servidor.
// Só leitura: o cartão lista e abre, não grava nada, nem na pré-visualização como aluno
// (o link leva o token da prévia, que a rota de download aceita).
// O cartão só aparece quando o módulo tem material; a lista é lida uma vez por turma
// enquanto o leitor está aberto (trocar de unidade no mesmo leitor só refaz o filtro).
// Erro e "Tentar de novo" pelo teclado: o cartão continua montado enquanto relê (o botão
// fica ocupado, sem perder o foco), o aviso sai numa região role="status" (o leitor de tela
// ouve "Carregando de novo..." e, se falhar outra vez, o aviso de novo) e, quando a lista
// chega, o foco vai para o título do cartão; se o módulo não tiver material, o cartão diz
// isso em vez de sumir com o foco.

export const MATERIAIS_TITLE = 'Materiais deste módulo'

const TYPE_LABEL = {
  pdf: 'PDF',
  image: 'Imagem',
  video: 'Vídeo',
  link: 'Link',
  zip: 'Arquivo compactado',
  doc: 'Documento',
  sheet: 'Planilha',
  other: 'Arquivo',
}
const TYPE_ICON = { pdf: FileText, image: ImageIcon, video: Film, link: Globe, zip: FileArchive, doc: FileText, sheet: FileSpreadsheet, other: File }

function sameModule(a, b) {
  const left = String(a == null ? '' : a).trim()
  return left !== '' && left === String(b == null ? '' : b).trim()
}

function isSameOrigin(url) {
  try { return new URL(url, window.location.href).origin === window.location.origin } catch { return false }
}

function withQuery(url, param) {
  return `${url}${url.includes('?') ? '&' : '?'}${param}`
}

// Itens da Biblioteca do módulo, em ordem de nome (SA1, SA2, ..., SA10 com o número em
// ordem natural). Item sem moduleId (Geral) não entra.
export function moduleMaterials(list, moduleId) {
  if (!Array.isArray(list)) return []
  return list
    .filter((item) => item && typeof item === 'object' && item.url && sameModule(item.moduleId, moduleId))
    .sort((a, b) => compareText(a.name, b.name))
}

// Como o link do item abre:
// - link de fora (site, vídeo do YouTube): nova aba;
// - PDF enviado ao IClass: nova aba no leitor de PDF do navegador (?preview=1, que o
//   servidor manda inline) e, ao lado, "Baixar" (o mesmo arquivo como anexo);
// - imagem enviada: nova aba (o servidor manda imagem inline);
// - outro arquivo (planilha, documento, ZIP, vídeo enviado): baixa (o servidor manda como
//   anexo), sem nova aba.
export function materialLinks(item) {
  const url = String((item && item.url) || '')
  const type = TYPE_LABEL[item && item.type] ? item.type : 'other'
  if (item && item.kind === 'link') return { href: url, newTab: true, type, download: null }
  if ((type === 'pdf' || /\.pdf(\?|$)/i.test(url)) && isSameOrigin(url)) {
    return { href: withQuery(url, 'preview=1'), newTab: true, type: 'pdf', download: url }
  }
  if (type === 'image') return { href: url, newTab: true, type, download: null }
  return { href: url, newTab: false, type, download: null }
}

function actionHint(links) {
  if (links.newTab) return links.type === 'pdf' ? 'PDF, abre em nova aba' : `${TYPE_LABEL[links.type]}, abre em nova aba`
  return `${TYPE_LABEL[links.type]}, baixar arquivo`
}

function MaterialItem({ item }) {
  const links = materialLinks(item)
  const Icon = TYPE_ICON[links.type] || File
  const name = String(item.name || '').trim() || 'Material sem nome'
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary-soft text-primary" aria-hidden="true">
        <Icon size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <a
          href={links.href}
          {...(links.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          className="rounded-sm font-medium text-text underline-offset-2 break-words hover:text-primary hover:underline"
        >
          {name}
          {/* O ícone segue a última palavra do nome (inline), também quando o nome quebra. */}
          {links.newTab && <ExternalLink size={13} aria-hidden="true" className="ml-1 inline-block align-[-0.1em] text-subtle" />}
          <span className="sr-only"> ({actionHint(links)})</span>
        </a>
        <p className="mt-0.5 text-xs text-muted break-words">
          <span aria-hidden="true">{TYPE_LABEL[links.type]}</span>
          {item.description ? <span><span aria-hidden="true"> · </span>{item.description}</span> : null}
        </p>
      </div>
      {links.download && (
        <a
          href={links.download}
          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted hover:bg-surface-2 hover:text-text"
          aria-label={`Baixar ${name}`}
        >
          <Download size={14} aria-hidden="true" />
          <span aria-hidden="true">Baixar</span>
        </a>
      )}
    </li>
  )
}

const ERROR_TEXT = 'Não foi possível carregar os materiais deste módulo. Eles também ficam na Biblioteca.'
const RETRYING_TEXT = 'Carregando os materiais deste módulo de novo...'

function Spinner(props) {
  return <Loader2 {...props} className="animate-spin" />
}

// O mesmo cabeçalho do CardHeader, com o título focável pelo programa (tabIndex -1) para
// receber o foco quando "Tentar de novo" dá certo e o botão sai da tela. O tamanho do título
// é em rem (text-base, 1rem = os 16px do CardHeader), para acompanhar a escala de fonte do
// aluno (data-font-scale, contrato C-MODOS: texto novo sem text-[Npx]).
function MateriaisHeader({ titleRef, subtitle }) {
  return (
    <div className="px-5 pt-5 pb-3">
      <h2 ref={titleRef} tabIndex={-1} className="rounded-sm text-base font-semibold tracking-[-0.015em] text-text">{MATERIAIS_TITLE}</h2>
      {subtitle && <p className="text-sm text-muted mt-0.5">{subtitle}</p>}
    </div>
  )
}

export default function MateriaisDoModulo({ courseId, studentClass, moduleId, moduleTitle }) {
  // status: loading (primeira leitura ou troca de turma), ready, error, retrying (releitura
  // pedida em "Tentar de novo", com o cartão de erro ainda montado). retriedFor: o módulo em
  // que a releitura deu certo (o cartão fica, mesmo sem material, para não sumir com o foco).
  const [state, setState] = useState({ status: 'loading', list: [], retriedFor: null })
  const requestRef = useRef(0)
  const titleRef = useRef(null)
  const focusTitleRef = useRef(false)
  const moduleRef = useRef(moduleId)
  moduleRef.current = moduleId

  const load = useCallback(async ({ retry = false } = {}) => {
    const requestId = ++requestRef.current
    if (!courseId || !studentClass) { setState({ status: 'ready', list: [], retriedFor: null }); return }
    setState((current) => (retry ? { status: 'retrying', list: [], retriedFor: null } : { status: 'loading', list: current.list, retriedFor: null }))
    try {
      const r = await api.get(`/api/student/library?courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(studentClass)}`)
      if (requestId !== requestRef.current) return
      // O botão "Tentar de novo" vai sair da tela: se o foco estava nele (ou no cartão),
      // passa para o título do cartão depois de desenhar a lista.
      const card = titleRef.current && titleRef.current.closest('[data-testid="materiais-do-modulo"]')
      if (retry && card && card.contains(document.activeElement)) focusTitleRef.current = true
      setState({ status: 'ready', list: Array.isArray(r) ? r : [], retriedFor: retry ? moduleRef.current : null })
    } catch {
      if (requestId === requestRef.current) setState({ status: 'error', list: [], retriedFor: null })
    }
  }, [courseId, studentClass])

  useEffect(() => {
    load()
    return () => { requestRef.current += 1 }
  }, [load])

  useEffect(() => {
    if (!focusTitleRef.current || state.status !== 'ready') return
    focusTitleRef.current = false
    if (titleRef.current) titleRef.current.focus()
  }, [state])

  const retry = useCallback(() => {
    // Enquanto relê, o botão fica ocupado (aria-disabled, sem disabled, para não tirar o foco).
    if (state.status === 'retrying') return
    load({ retry: true })
  }, [load, state.status])

  const items = useMemo(() => moduleMaterials(state.list, moduleId), [state.list, moduleId])

  if (state.status === 'error' || state.status === 'retrying') {
    const retrying = state.status === 'retrying'
    return (
      <Card data-testid="materiais-do-modulo">
        <MateriaisHeader titleRef={titleRef} />
        <CardBody className="space-y-3">
          <p role="status" className="text-sm text-muted">{retrying ? RETRYING_TEXT : ERROR_TEXT}</p>
          <Button
            size="sm"
            variant="secondary"
            icon={retrying ? Spinner : RotateCw}
            aria-disabled={retrying || undefined}
            aria-busy={retrying || undefined}
            className={retrying ? 'cursor-progress' : undefined}
            onClick={retry}
          >
            Tentar de novo
          </Button>
        </CardBody>
      </Card>
    )
  }
  const keepEmpty = state.status === 'ready' && state.retriedFor != null && state.retriedFor === moduleId
  if (items.length === 0 && !keepEmpty) return null

  return (
    <Card data-testid="materiais-do-modulo">
      <MateriaisHeader titleRef={titleRef} subtitle={items.length === 0 ? null : (moduleTitle ? `Arquivos e links de ${moduleTitle} na Biblioteca.` : 'Arquivos e links do módulo na Biblioteca.')} />
      <CardBody>
        {items.length === 0 ? (
          <p className="text-sm text-muted">Este módulo não tem materiais na Biblioteca.</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => <MaterialItem key={item.id || item.url} item={item} />)}
          </ul>
        )}
        <Link to="/aluno/biblioteca" className="mt-3 inline-flex items-center gap-1.5 rounded-sm text-sm text-muted underline underline-offset-2 hover:text-text">
          <Library size={14} aria-hidden="true" /> Ver tudo na Biblioteca
        </Link>
      </CardBody>
    </Card>
  )
}
