import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, ExternalLink, File, FileArchive, FileSpreadsheet, FileText, Film, Globe, Image as ImageIcon, Library, RotateCw } from 'lucide-react'
import { Card, CardBody, CardHeader } from '../../../components/ui/Card'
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

export default function MateriaisDoModulo({ courseId, studentClass, moduleId, moduleTitle }) {
  const [state, setState] = useState({ status: 'loading', list: [] })
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    const requestId = ++requestRef.current
    if (!courseId || !studentClass) { setState({ status: 'ready', list: [] }); return }
    setState((current) => ({ status: 'loading', list: current.list }))
    try {
      const r = await api.get(`/api/student/library?courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(studentClass)}`)
      if (requestId === requestRef.current) setState({ status: 'ready', list: Array.isArray(r) ? r : [] })
    } catch {
      if (requestId === requestRef.current) setState({ status: 'error', list: [] })
    }
  }, [courseId, studentClass])

  useEffect(() => {
    load()
    return () => { requestRef.current += 1 }
  }, [load])

  const items = useMemo(() => moduleMaterials(state.list, moduleId), [state.list, moduleId])

  if (state.status === 'error') {
    return (
      <Card data-testid="materiais-do-modulo">
        <CardHeader title={MATERIAIS_TITLE} />
        <CardBody className="space-y-3">
          <p className="text-sm text-muted">Não foi possível carregar os materiais deste módulo. Eles também ficam na Biblioteca.</p>
          <Button size="sm" variant="secondary" icon={RotateCw} onClick={load}>Tentar de novo</Button>
        </CardBody>
      </Card>
    )
  }
  if (items.length === 0) return null

  return (
    <Card data-testid="materiais-do-modulo">
      <CardHeader title={MATERIAIS_TITLE} subtitle={moduleTitle ? `Arquivos e links de ${moduleTitle} na Biblioteca.` : 'Arquivos e links do módulo na Biblioteca.'} />
      <CardBody>
        <ul className="divide-y divide-border">
          {items.map((item) => <MaterialItem key={item.id || item.url} item={item} />)}
        </ul>
        <Link to="/aluno/biblioteca" className="mt-3 inline-flex items-center gap-1.5 rounded-sm text-sm text-muted underline underline-offset-2 hover:text-text">
          <Library size={14} aria-hidden="true" /> Ver tudo na Biblioteca
        </Link>
      </CardBody>
    </Card>
  )
}
