import { useEffect, useState, useMemo, useRef } from 'react'
import { FolderOpen, Upload, Search, Copy, Trash2, FileText, Image as ImageIcon, Film, FileArchive, File, Link2, Check, Globe, X, Save, Pencil } from 'lucide-react'
import { Input } from '../../components/ui/Input'
import { Select } from '../../components/ui/Select'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Card } from '../../components/ui/Card'
import { PageState } from '../../components/ui/PageState'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'
import { FileDrop } from '../../components/ui/FileDrop'
import { useApi } from '../../hooks/useApi'
import { api } from '../../lib/api'
import { useToast } from '../../context/ToastProvider'
import { useAuth } from '../../context/AuthProvider'
import { ADMIN_PERMISSIONS, canAccessAdminPermission } from '../../lib/adminPermissions'
import { copyText } from '../../lib/clipboard'
import { announce } from '../../lib/announce'
import { plural } from '../../lib/plural'
import { ManualCopyModal } from '../../components/ui/ManualCopyModal'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { matchesSearch } from '../../lib/textSearch'
import { PageContainer } from '../../components/layout/PageContainer'

const ICON = { image: ImageIcon, pdf: FileText, video: Film, link: Globe, zip: FileArchive, doc: FileText, sheet: FileText, other: File }
function human(b) { if (!b) return ''; const u = ['B', 'KB', 'MB', 'GB']; let i = 0, n = b; while (n >= 1024 && i < 3) { n /= 1024; i++ } return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}` }

// O que a exclusão faz com o material, dito no diálogo antes de excluir (fase 4, A10; UXI-09,
// D19 do G4). As regras são as da rota POST /api/admin/library/delete (adminLibrary.js):
// - "Somente esta turma" num material do curso inteiro só o tira desta turma: as outras
//   turmas continuam com ele e o arquivo fica onde está;
// - na cópia que a turma tem de um material do curso (sourceLibraryId, criada ao editar só
//   nesta turma), sai a cópia e a turma volta a ver o material como está no curso;
// - no material só desta turma (e em "Todas as turmas do curso"), o arquivo vai para a
//   Lixeira de arquivos (Sistema > Lixeira), de onde volta só o arquivo: o item da
//   biblioteca precisa ser adicionado de novo. Link não tem arquivo e não vai para a Lixeira.
// A Lixeira é de quem tem "Executar manutenção" (system.manage); quem não tem lê que o
// administrador recupera.
const TRASH_PLACE = 'Sistema > Lixeira'

export function libraryTrashNote(entry, { canRestore = false } = {}) {
  if (entry?.kind === 'link') return 'Link não vai para a Lixeira: para tê-lo de volta, adicione-o de novo.'
  if (!entry?.filename) return 'O material sai da biblioteca.'
  return canRestore
    ? `O arquivo vai para a Lixeira: dá para recuperá-lo em ${TRASH_PLACE} e depois adicioná-lo de novo à biblioteca.`
    : `O arquivo vai para a Lixeira: o administrador pode recuperá-lo em ${TRASH_PLACE}, e depois é só adicioná-lo de novo à biblioteca.`
}

// { title, message, confirmLabel, tone } do ConfirmDialog da exclusão.
export function libraryDeleteConfirmation(entry, { scope, className = '', classesText = '', canRestore = false } = {}) {
  const base = { confirmLabel: 'Excluir', tone: 'danger' }
  if (scope === 'course') {
    return { ...base, title: 'Excluir em todas as turmas?', message: `A exclusão será aplicada em: ${classesText}. ${libraryTrashNote(entry, { canRestore })}` }
  }
  const title = `Excluir “${entry?.name || 'material'}” desta turma?`
  const what = entry?.kind === 'link' ? 'O link' : 'O material'
  if (!entry?.studentClass) {
    const kept = entry?.kind === 'link' ? '' : ' O arquivo continua no curso e não vai para a Lixeira.'
    return { ...base, title, message: `${what} sai só da turma ${className}; as outras turmas do curso continuam com ele.${kept}` }
  }
  if (entry.sourceLibraryId) {
    return { ...base, title, message: `Sai a versão que a turma ${className} tinha deste material, e a turma volta a ver o material como está no curso (para tirá-lo da turma, exclua de novo). Nada vai para a Lixeira.` }
  }
  return { ...base, title, message: `${what} sai da biblioteca da turma ${className}. ${libraryTrashNote(entry, { canRestore })}` }
}

export default function BibliotecaPage() {
  const { courseId, courseName, className } = useAdminWorkspace()
  const auth = useAuth()?.auth
  const canRestore = canAccessAdminPermission(auth, ADMIN_PERMISSIONS.SYSTEM_MANAGE)
  const { data: struct } = useApi(courseId ? `/api/admin/courses/${courseId}/structure?studentClass=${encodeURIComponent(className)}` : null, [courseId, className])
  const { data: summaries } = useApi('/api/admin/course-summaries')
  const { data: list, loading, error, refetch } = useApi(courseId && className ? `/api/admin/library?courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(className)}` : null, [courseId, className])
  const toast = useToast()

  const modules = useMemo(() => ((struct?.structure) || []).map((m) => ({ id: m.id, name: m.name || m.id })), [struct])
  const modName = useMemo(() => Object.fromEntries(modules.map((m) => [m.id, m.name])), [modules])

  const [editingId, setEditingId] = useState(null)
  const [kind, setKind] = useState('file')
  const [moduleId, setModuleId] = useState('')
  const [file, setFile] = useState(null)
  // Erro do arquivo (nenhum escolhido, ou o servidor recusou o envio): fica no FileDrop,
  // ligado ao botão "Escolher arquivo" (contrato C6 do G4: erro de campo no campo).
  const [fileError, setFileError] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [tags, setTags] = useState('')
  const [desc, setDesc] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [manualCopy, setManualCopy] = useState('')
  const [scope, setScope] = useState('class')
  // Confirmação aberta (ConfirmDialog no lugar do confirm do navegador): { title, message, confirmLabel, tone, run }.
  const [pendingConfirm, setPendingConfirm] = useState(null)
  const fileDropRef = useRef(null)
  // Foco no "Escolher arquivo" depois de um erro do arquivo; espera o envio terminar, porque
  // o botão fica desligado enquanto envia.
  const focusFilePending = useRef(false)

  const affectedClasses = useMemo(() => {
    const course = (summaries || []).find((item) => String(item.id) === String(courseId))
    return (course?.classes || []).map((item) => item.name).filter(Boolean)
  }, [summaries, courseId])

  const rows = useMemo(() => {
    // Busca sem acento, por palavras, no nome e nas etiquetas (lib/textSearch.js, CRIT-07).
    return (list || []).filter((e) => e.courseId === courseId)
      .filter((e) => matchesSearch([e.name, e.tags], q))
  }, [list, courseId, q])

  function reset() { setEditingId(null); setKind('file'); setFile(null); setFileError(''); setName(''); setUrl(''); setTags(''); setDesc(''); setModuleId(''); setScope('class') }

  // A edição começa só pelo botão "Editar <nome>" do cartão (o cartão não é clicável: A10,
  // regra do B12). O foco vai para o Nome, no formulário lá no alto.
  function startEdit(e) {
    setEditingId(e.id); setKind(e.kind || 'file'); setName(e.name || ''); setFile(null); setFileError('')
    setTags((e.tags || []).join(', ')); setDesc(e.description || ''); setModuleId(e.moduleId || ''); setUrl(e.url || '')
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' })
    document.getElementById('lib-name')?.focus({ preventScroll: true })
    announce(`Editando “${e.name || 'material'}”.`)
  }

  // "Cancelar edição" some com a edição: o foco volta ao "Editar" do cartão de onde veio.
  function cancelEdit() {
    const id = editingId
    reset()
    if (id) document.getElementById(`lib-editar-${id}`)?.focus()
  }

  // O nome acompanha o arquivo escolhido enquanto ninguém o mudou à mão.
  function chooseFile(files) {
    const next = files[0] || null
    setName((current) => (!current || (file && current === file.name) ? (next ? next.name : '') : current))
    setFile(next)
    setFileError('')
  }

  function fileProblem(message) {
    setFileError(message)
    focusFilePending.current = true
  }

  useEffect(() => {
    if (!focusFilePending.current || busy) return
    const button = fileDropRef.current?.querySelector('button')
    if (!button || button.disabled) return
    focusFilePending.current = false
    button.focus()
  }, [busy, fileError])

  const classesText = () => affectedClasses.join(', ') || 'todas as turmas do curso'

  // Ao confirmar, a ação roda e o diálogo fecha (o erro já sai no aviso da própria ação).
  async function runConfirmed() {
    const current = pendingConfirm
    if (!current) return
    await current.run()
    // A ação pode ter aberto outra confirmação (material usado em apostilas): só fecha esta.
    setPendingConfirm((now) => (now === current ? null : now))
  }

  // Confere o que falta antes de perguntar ou de enviar.
  function validate() {
    if (editingId) return true
    if (kind === 'file' && !file) { fileProblem('Escolha um arquivo.'); return false }
    if (kind === 'link' && (!name || !url)) { toast.error('Informe título e URL'); return false }
    return true
  }

  // Alteração no curso inteiro pede confirmação antes (vale para todas as turmas).
  function submit() {
    if (!validate()) return
    if (scope === 'course') {
      setPendingConfirm({ title: 'Aplicar em todas as turmas do curso?', message: `Esta alteração substituirá este recurso em: ${classesText()}.`, confirmLabel: 'Continuar', tone: 'primary', run: save })
      return
    }
    save()
  }

  async function save() {
    setBusy(true)
    const uploading = !editingId && kind === 'file'
    try {
      const context = { courseId, studentClass: className, scope }
      if (editingId) {
        await api.post('/api/admin/library/update', { id: editingId, name, description: desc, tags, moduleId, ...context, ...(kind === 'link' ? { url } : {}) })
        toast.success('Material atualizado')
      } else if (kind === 'file') {
        const fd = new FormData()
        fd.append('file', file); fd.append('courseId', courseId); fd.append('studentClass', className); fd.append('scope', scope); fd.append('moduleId', moduleId)
        if (name) fd.append('name', name); if (tags) fd.append('tags', tags); if (desc) fd.append('description', desc)
        // Pelo cliente da API (sessão do instrutor, sem prazo e, sem rede, a mensagem em
        // português; fase 2, H9c).
        await api.post('/api/admin/library/upload', fd)
        toast.success('Material adicionado')
      } else {
        await api.post('/api/admin/library/link', { title: name, url, description: desc, tags, moduleId, ...context })
        toast.success('Material adicionado')
      }
      reset(); refetch()
    } catch (e) {
      // Envio recusado pelo servidor (tamanho, tipo, arquivo inválido): o erro é do arquivo e
      // fica no seletor; o foco vai para "Escolher arquivo", que tem o erro na descrição.
      if (uploading && e.status === 400) fileProblem(e.message)
      else toast.error(e.message)
    } finally { setBusy(false) }
  }

  // Copiar com plano B (H6a): pelo IP da rede (http) o navegador não libera a API de
  // copiar; sem nenhum jeito, o endereço aparece selecionado para o Ctrl+C.
  async function copy(u) {
    if (await copyText(u) === 'copied') { setCopied(u); announce('URL copiada.'); setTimeout(() => setCopied(''), 1500) }
    else setManualCopy(u)
  }

  // Excluir sempre pergunta antes, nesta turma ou no curso inteiro (A10, UXI-09), e diz
  // para onde vai o arquivo (a Lixeira).
  function remove(e) {
    const confirmation = libraryDeleteConfirmation(e, { scope, className, classesText: classesText(), canRestore })
    setPendingConfirm({ ...confirmation, run: () => removeNow(e) })
  }

  async function removeNow(e) {
    const context = { courseId, studentClass: className, scope }
    try { await api.post('/api/admin/library/delete', { id: e.id, ...context }); toast.success('Removido'); if (editingId === e.id) reset(); refetch() }
    catch (err) {
      if (err.status === 409) {
        const usados = (err.data && err.data.usedIn) || []
        // Material citado em apostilas: a exclusão forçada pede outra confirmação.
        setPendingConfirm({
          title: 'Excluir material usado em apostilas?',
          message: `Usado em ${plural(usados.length, 'apostila', 'apostilas')}: ${usados.join(', ')}.`,
          confirmLabel: 'Excluir mesmo assim',
          tone: 'danger',
          run: async () => {
            try { await api.post('/api/admin/library/delete', { id: e.id, force: true, ...context }); toast.success('Removido'); if (editingId === e.id) reset(); refetch() } catch (e2) { toast.error(e2.message) }
          },
        })
      } else toast.error(err.message)
    }
  }

  if (!courseId) return <PageContainer size="leitura"><Card><EmptyState icon={FolderOpen} title="Escolha um curso" description="Entre em um curso para gerenciar sua biblioteca." /></Card></PageContainer>

  return (
    <PageContainer size="padrao" className="space-y-6">
      <PageHeader title="Biblioteca de Materiais" subtitle={`Apostilas, links e vídeos por matéria · ${courseName} · ${className}`} />

      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-text">{editingId ? 'Editar material' : 'Novo material'}</p>
          {editingId && <Button size="sm" variant="ghost" icon={X} onClick={cancelEdit}>Cancelar edição</Button>}
        </div>
        {!editingId && (
          <div className="flex gap-2">
            <Button size="sm" variant={kind === 'file' ? 'primary' : 'secondary'} icon={Upload} onClick={() => setKind('file')}>Arquivo</Button>
            <Button size="sm" variant={kind === 'link' ? 'primary' : 'secondary'} icon={Globe} onClick={() => setKind('link')}>Link / Vídeo</Button>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Seletor de arquivo único do painel (FileDrop, contrato C5 do G4: UXI-14): botão de
              verdade, arrastar e soltar, o nome e o tamanho do escolhido. O tipo e o tamanho
              máximo são os das configurações do sistema, conferidos pelo servidor no envio. */}
          {!editingId && kind === 'file' && (
            <div ref={fileDropRef} className="sm:col-span-2">
              <FileDrop id="lib-file" label="Arquivo" description="PDF, imagem, vídeo, documento, planilha ou ZIP. O tipo e o tamanho são conferidos no envio."
                value={file ? [file] : []} onFiles={chooseFile} error={fileError} disabled={busy} />
            </div>
          )}
          <Select label="Matéria (módulo)" value={moduleId} onChange={(e) => setModuleId(e.target.value)}>
            <option value="">Curso todo (sem matéria)</option>
            {modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          {kind === 'link' && (
            <Input id="lib-url" label="URL (site ou vídeo)" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          )}
          <Input id="lib-name" label={kind === 'link' ? 'Título' : 'Nome'} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do material" />
          <Input id="lib-tags" label="Tags (vírgula)" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="ex.: redes, aula 3" />
        </div>
        <Input id="lib-desc" label="Descrição (opcional)" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Do que se trata" />
        <Select label="Aplicar alterações em" value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="class">Somente esta turma ({className})</option>
          <option value="course">Todas as turmas do curso</option>
        </Select>
        {editingId && <p className="text-xs text-subtle">Na edição você altera nome, matéria, tags, descrição e (para link) a URL. Para trocar um arquivo, exclua e crie de novo.</p>}
        <div className="flex justify-end"><Button icon={editingId ? Save : (kind === 'file' ? Upload : Link2)} loading={busy} onClick={submit}>{editingId ? 'Salvar alterações' : 'Adicionar à biblioteca'}</Button></div>
      </Card>

      <div className="relative max-w-sm">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nome ou tag…" aria-label="Buscar na biblioteca" className="w-full h-9 pl-9 pr-3 rounded-md bg-surface border border-border text-text text-sm" />
      </div>

      <PageState loading={loading} error={error} onRetry={refetch}>
        {rows.length === 0 ? (
          <Card><EmptyState icon={FolderOpen} title="Biblioteca vazia" description="Adicione apostilas, links ou vídeos acima. O aluno verá aqui na matéria." /></Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {rows.map((e) => {
              const Ico = ICON[e.type] || File
              const isCopied = copied === e.url
              // Cartão sem clique (A10): editar, copiar e excluir são botões, cada um com o
              // nome do material no nome acessível ("Editar Apostila 1", que começa pelo
              // texto visível do botão).
              return (
                <Card key={e.id} className={`p-4 ${editingId === e.id ? 'border-primary' : ''}`}>
                  <div className="flex items-start gap-3">
                    <span className="w-10 h-10 rounded-md bg-primary-soft text-primary grid place-items-center shrink-0"><Ico size={18} aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-text truncate">{e.name}</p>
                      <p className="text-xs text-subtle">{e.kind === 'link' ? (e.type === 'video' ? 'vídeo' : 'link') : e.type}{e.size ? ` · ${human(e.size)}` : ''} · {e.moduleId ? modName[e.moduleId] || e.moduleId : 'Curso todo'}{editingId === e.id ? ' · em edição' : ''}</p>
                      {e.description && <p className="text-sm text-muted mt-1">{e.description}</p>}
                      {(e.tags || []).length > 0 && <div className="flex flex-wrap gap-1 mt-2">{e.tags.map((t, i) => <Badge key={i} tone="neutral">{t}</Badge>)}</div>}
                      <div className="flex flex-wrap gap-2 mt-3">
                        <Button id={`lib-editar-${e.id}`} size="sm" variant="secondary" icon={Pencil} aria-label={`Editar ${e.name}`} onClick={() => startEdit(e)}>Editar</Button>
                        {e.kind !== 'link' && <Button size="sm" variant="secondary" icon={isCopied ? Check : Copy} aria-label={isCopied ? `Copiado: URL de ${e.name}` : `Copiar URL de ${e.name}`} onClick={() => copy(e.url)}>{isCopied ? 'Copiado' : 'Copiar URL'}</Button>}
                        <Button size="sm" variant="ghost" icon={Trash2} className="text-danger" aria-label={`Excluir ${e.name}`} onClick={() => remove(e)}>Excluir</Button>
                      </div>
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      </PageState>
      <ManualCopyModal open={!!manualCopy} text={manualCopy} label="URL do material" onClose={() => setManualCopy('')} />
      <ConfirmDialog open={!!pendingConfirm} onClose={() => setPendingConfirm(null)} onConfirm={runConfirmed}
        title={pendingConfirm?.title} message={pendingConfirm?.message} confirmLabel={pendingConfirm?.confirmLabel} tone={pendingConfirm?.tone} />
    </PageContainer>
  )
}
