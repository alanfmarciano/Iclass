import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bold,
  Code2,
  Eye,
  Heading1,
  Heading2,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Save,
  Plus,
  Type,
  Undo2,
} from 'lucide-react'
import { Card, CardBody, CardHeader } from '../../components/ui/Card'
import { Select } from '../../components/ui/Select'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { Textarea } from '../../components/ui/Textarea'
import { Input } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { useApi } from '../../hooks/useApi'
import { api } from '../../lib/api'
import { markdownToHtml, resolveContentUrl } from '../../lib/contentMarkdown'
import { htmlToMarkdown, markEditorState, roundTripSafe } from '../../lib/markdownSerializer'
import { useToast } from '../../context/ToastProvider'
import { useAdminWorkspace } from '../../hooks/useAdminWorkspace'
import { EditorLinkDialog } from './EditorLinkDialog'
import { PageContainer } from '../../components/layout/PageContainer'

function ToolButton({ icon: Icon, label, onClick, disabled }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="w-9 h-9 inline-grid place-items-center rounded-md border border-border bg-surface text-text hover:bg-surface-2 disabled:opacity-50"
    >
      <Icon size={16} />
    </button>
  )
}

// Texto e atributo do HTML que o editor insere: o '&' vai primeiro, senão o endereço
// '...?q=redes&copy' viraria 'q=redes©' (entidade) no link.
function escapeHtml(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// Trava de ida e volta (fase 4, AG8; D11 do G3): depois de mudar o Markdown, a conferência
// de que o modo visual preservaria a apostila roda de novo quando o professor para de
// digitar.
const RECHECK_DELAY_MS = 600

// Enter no editor do navegador abre <p>, e não <div> (o padrão do Chrome e do Firefox):
// o <div> seria salvo como HTML cru e não contaria como parágrafo nas anotações do leitor.
function preferParagraphs() {
  try {
    document.execCommand?.('defaultParagraphSeparator', false, 'p')
  } catch {
    // Navegador sem o comando: o Enter segue o padrão dele.
  }
}

// Link (<a>) onde está o nó, sem sair do editor.
function closestAnchor(node, root) {
  let current = node
  while (current && current !== root) {
    if (current.nodeType === 1 && current.tagName === 'A') return current
    current = current.parentNode
  }
  return null
}

export default function EditorPage() {
  const { data: summaries } = useApi('/api/admin/course-summaries')
  const workspace = useAdminWorkspace()
  const courseId = workspace.courseId
  const className = workspace.className
  const [scope, setScope] = useState('class')
  const [structure, setStructure] = useState([])
  const [key, setKey] = useState('')
  const [markdown, setMarkdown] = useState('')
  const [html, setHtml] = useState('')
  const [mode, setMode] = useState('visual')
  const [createOpen, setCreateOpen] = useState(false)
  const [newUnit, setNewUnit] = useState({ moduleId: '', unitName: '' })
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Diálogos da tela no lugar das caixas do navegador (AG8a): o do link guarda a seleção
  // do editor, que se perde quando o foco vai para o campo do endereço; o da confirmação
  // guarda o que fazer depois do "sim" ('save' ou 'create').
  const [linkDialog, setLinkDialog] = useState(null)
  const [scopeConfirm, setScopeConfirm] = useState(null)
  // Apostila que o modo visual não preserva (roundTripSafe): { motivos } e o Visual
  // desligado. preferredMode é o modo que o professor escolheu por último (volta a valer
  // na apostila que pode abrir no Visual). visualEdited diz se o texto do editor visual
  // mudou: sem mudança, o Markdown salvo é o mesmo que veio do arquivo, letra por letra.
  const [visualBlock, setVisualBlock] = useState(null)
  const preferredMode = useRef('visual')
  const visualEdited = useRef(false)
  const checkedMarkdown = useRef(null)
  const avisoId = useId()
  const editorRef = useRef(null)
  // O HTML que está no editor visual (e em qual elemento): o editor só é recarregado quando
  // a apostila muda ou quando o modo visual abre de novo.
  const shownHtml = useRef({ editor: null, html: null })
  const fileRef = useRef(null)
  const toast = useToast()

  useEffect(() => {
    setScope('class')
    setKey('')
    setMarkdown('')
    setHtml('')
    setVisualBlock(null)
  }, [courseId, className])

  useEffect(() => {
    if (!courseId) {
      setStructure([])
      setKey('')
      setMarkdown('')
      setHtml('')
      return
    }
    api.get(`/api/admin/courses/${courseId}/structure?studentClass=${encodeURIComponent(className)}`)
      .then((s) => setStructure(s.structure || []))
      .catch((e) => toast.error(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, className])

  const affectedClasses = useMemo(() => {
    const course = (summaries || []).find((item) => String(item.id) === String(courseId))
    return (course?.classes || []).map((item) => item.name).filter(Boolean)
  }, [summaries, courseId])

  // No curso inteiro, salvar ou criar pede confirmação no ConfirmDialog, com as turmas que
  // recebem a mudança; na turma, segue direto.
  const scopeNames = affectedClasses.length ? affectedClasses.join(', ') : 'todas as turmas do curso'

  const units = useMemo(() => {
    return structure
      .flatMap((mod) => (mod.units || mod.items || []).map((unit) => ({
        key: unit.apostilaKey || unit.key,
        name: `${mod.title || mod.name || ''} - ${unit.name || unit.title || unit.key}`,
      })))
      .filter((unit) => unit.key)
  }, [structure])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor || mode !== 'visual') return
    if (shownHtml.current.editor === editor && shownHtml.current.html === html) return
    editor.innerHTML = html
    // Anota o que é da tela e não da apostila (o <details> que veio aberto ou fechado): abrir
    // a resposta para editá-la não grava a resposta aberta para o aluno.
    markEditorState(editor)
    shownHtml.current = { editor, html }
  }, [html, mode])

  // No modo Markdown, o Visual liga ou desliga conforme o texto: a conferência roda de
  // novo um pouco depois da última tecla (não a cada tecla: ela converte a apostila
  // inteira algumas vezes).
  useEffect(() => {
    if (mode !== 'markdown' || !key || loading || checkedMarkdown.current === markdown) return undefined
    const timer = setTimeout(() => checkVisual(markdown), RECHECK_DELAY_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markdown, mode, key, loading])

  // Confere se o modo visual preserva este Markdown e liga ou desliga o Visual.
  function checkVisual(text) {
    const check = roundTripSafe(text)
    checkedMarkdown.current = text
    setVisualBlock(check.seguro ? null : { motivos: check.motivos })
    return check.seguro
  }

  async function loadMd(nextKey) {
    setKey(nextKey)
    setMarkdown('')
    setHtml('')
    setVisualBlock(null)
    checkedMarkdown.current = null
    visualEdited.current = false
    if (!nextKey) return

    setLoading(true)
    try {
      // A rota de apostilas exige sessão: passa pelo cliente de API (envia o token do instrutor).
      const text = (await api.get(`/${encodeURIComponent(nextKey)}.md`, { raw: true })) || ''
      // Apostila que o modo visual estragaria (tabela especial, fórmula, comentário...)
      // abre em Markdown, com o aviso e o Visual desligado.
      const safe = checkVisual(text)
      setMode(safe ? preferredMode.current : 'markdown')
      setMarkdown(text)
      setHtml(markdownToHtml(text))
    } catch (error) {
      setMarkdown('')
      setHtml('')
      setMode(preferredMode.current)
      // 404 = apostila nova (arquivo ainda não existe); outro erro não pode parecer apostila vazia.
      if (error?.status !== 404) toast.error(error?.message || 'Não foi possível carregar a apostila.')
    } finally {
      setLoading(false)
    }
  }

  // O texto do editor visual mudou. A conversão para Markdown (a apostila inteira) fica
  // para a hora de salvar ou de passar para o modo Markdown.
  function syncFromEditor() {
    if (!editorRef.current) return
    visualEdited.current = true
  }

  // Markdown do que está na tela: no Visual sem mudança, o texto que veio do arquivo. Com
  // mudança, só os blocos mexidos saem na forma do serializador; o resto fica escrito como
  // estava no arquivo (markdown é o texto de onde o editor visual foi carregado).
  function visualMarkdown() {
    return htmlToMarkdown(editorRef.current, { original: markdown })
  }

  function currentMarkdown() {
    if (mode === 'visual' && editorRef.current && visualEdited.current) return visualMarkdown()
    return markdown
  }

  function runCommand(command, value = null) {
    if (!editorRef.current) return
    editorRef.current.focus()
    document.execCommand(command, false, value)
    syncFromEditor()
  }

  function setBlock(tag) {
    runCommand('formatBlock', tag)
  }

  // Guarda a seleção do editor e abre o EditorLinkDialog. Cursor dentro de um link: o
  // diálogo já vem com o endereço dele e o link inteiro é trocado.
  function addLink() {
    const editor = editorRef.current
    if (!editor) return
    const selection = window.getSelection?.()
    let range = null
    if (selection && selection.rangeCount > 0) {
      const current = selection.getRangeAt(0)
      if (editor.contains(current.commonAncestorContainer)) range = current.cloneRange()
    }
    const startAnchor = range ? closestAnchor(range.startContainer, editor) : null
    const endAnchor = range ? closestAnchor(range.endContainer, editor) : null
    const anchor = startAnchor || endAnchor
    if (range && anchor && range.collapsed) range.selectNodeContents(anchor)
    else if (range && anchor) {
      // Seleção que pega parte de um link (e talvez texto fora dele): o link inteiro entra
      // na seleção. "Editar link" troca o endereço do link todo, em vez de partir o link
      // em dois com endereços diferentes.
      if (startAnchor) range.setStartBefore(startAnchor)
      if (endAnchor) range.setEndAfter(endAnchor)
    }
    setLinkDialog({
      range,
      initialUrl: anchor?.getAttribute('href') || '',
      askText: !range || (range.collapsed && !anchor),
      atEnd: !range,
    })
  }

  function insertLink({ url, text }) {
    const editor = editorRef.current
    const saved = linkDialog?.range
    setLinkDialog(null)
    if (!editor) return
    editor.focus()
    const selection = window.getSelection?.()
    if (selection) {
      selection.removeAllRanges()
      if (saved && editor.contains(saved.commonAncestorContainer)) selection.addRange(saved)
      else {
        // Sem seleção guardada (o texto mudou nesse meio-tempo): o link vai para o fim.
        const end = document.createRange()
        end.selectNodeContents(editor)
        end.collapse(false)
        selection.addRange(end)
      }
    }
    if (saved && !saved.collapsed) document.execCommand('createLink', false, url)
    else document.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(text || url)}</a>`)
    syncFromEditor()
  }

  function onMarkdownChange(value) {
    setMarkdown(value)
    setHtml(markdownToHtml(value))
  }

  function switchMode(nextMode) {
    if (nextMode === mode) return
    if (nextMode === 'visual') {
      // O Markdown pode ter mudado depois da última conferência (antes da pausa na
      // digitação): confere de novo antes de abrir o Visual.
      const safe = checkedMarkdown.current === markdown ? !visualBlock : checkVisual(markdown)
      if (!safe) return
      preferredMode.current = 'visual'
      visualEdited.current = false
      setHtml(markdownToHtml(markdown))
      setMode('visual')
      return
    }
    if (visualEdited.current && editorRef.current) {
      const nextMarkdown = visualMarkdown()
      setMarkdown(nextMarkdown)
      setHtml(markdownToHtml(nextMarkdown))
    }
    visualEdited.current = false
    preferredMode.current = 'markdown'
    setMode('markdown')
  }

  // Grava a apostila. Erro sobe para quem chamou: o botão Salvar mostra no aviso e o
  // ConfirmDialog mostra dentro dele, que continua aberto para tentar de novo.
  async function persistMaterial() {
    const finalMarkdown = currentMarkdown()
    setSaving(true)
    try {
      const response = await api.put(`/api/admin/material/${encodeURIComponent(key)}`, { markdownText: finalMarkdown, courseId, studentClass: className, scope })
      const nextKey = response.key || key
      setKey(nextKey)
      setMarkdown(finalMarkdown)
      setHtml(markdownToHtml(finalMarkdown))
      visualEdited.current = false
      toast.success('Apostila salva')
    } finally {
      setSaving(false)
    }
  }

  async function save() {
    if (!key || saving) return
    if (scope === 'course') {
      setScopeConfirm({ action: 'save' })
      return
    }
    try {
      await persistMaterial()
    } catch (e) {
      toast.error(e.message)
    }
  }

  function postNewUnit() {
    return api.post('/api/admin/material/create', { courseId, studentClass: className, scope, moduleId: newUnit.moduleId, unitName: newUnit.unitName })
  }

  async function afterUnitCreated(created) {
    const s = await api.get(`/api/admin/courses/${courseId}/structure?studentClass=${encodeURIComponent(className)}`)
    setStructure(s.structure || [])
    setCreateOpen(false)
    setNewUnit({ moduleId: '', unitName: '' })
    await loadMd(created.apostilaKey)
    toast.success('Material criado')
  }

  async function createMaterial() {
    if (!courseId || !newUnit.moduleId || !newUnit.unitName) return toast.error('Selecione módulo e nome da unidade')
    if (scope === 'course') {
      setScopeConfirm({ action: 'create' })
      return
    }
    try {
      await afterUnitCreated(await postNewUnit())
    } catch (e) {
      toast.error(e.message)
    }
  }

  // Erro na gravação fica no diálogo (tentar de novo é seguro). Criado o material, o
  // diálogo fecha antes de recarregar a lista: tentar de novo ali criaria outro igual.
  async function confirmCourseScope() {
    if (scopeConfirm?.action !== 'create') {
      await persistMaterial()
      setScopeConfirm(null)
      return
    }
    const created = await postNewUnit()
    setScopeConfirm(null)
    try {
      await afterUnitCreated(created)
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function uploadImage(file) {
    if (!file) return
    const form = new FormData()
    form.append('image', file)
    setUploading(true)
    try {
      // Pelo cliente da API: só a sessão do instrutor (a senha nunca vai junto), sem prazo
      // e, sem rede, a mensagem em português (fase 2, H9c).
      const data = await api.post('/api/admin/upload-image', form)

      // No Markdown vai o endereço limpo; a sessão só entra na imagem exibida no editor.
      const url = resolveContentUrl(data.url)
      if (mode === 'markdown') {
        onMarkdownChange(`${markdown.trimEnd()}\n\n![${file.name}](${data.url})\n`)
      } else {
        editorRef.current?.focus()
        document.execCommand('insertHTML', false, `<p><img src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}"></p>`)
        syncFromEditor()
      }
      toast.success('Imagem inserida')
    } catch (e) {
      toast.error(e.message)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <PageContainer size="largo" className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text">Editor de Conteúdo</h1>
        <p className="text-sm text-muted">Edite apostilas em modo visual e salve em Markdown.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Select label="Curso" value={courseId} onChange={() => {}} disabled>
          <option value={courseId}>{workspace.courseName || courseId} · {className}</option>
        </Select>
        <Select label="Apostila" value={key} onChange={(e) => loadMd(e.target.value)} disabled={!courseId}>
          <option value="">Selecione...</option>
          {units.map((unit) => <option key={unit.key} value={unit.key}>{unit.name}</option>)}
        </Select>
      </div>

      <Card className="p-4">
        <Select label="Aplicar alterações em" value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="class">Somente esta turma ({className})</option>
          <option value="course">Todas as turmas do curso</option>
        </Select>
        <p className="mt-2 text-xs text-muted">O padrão protege as demais turmas. Alterações no curso inteiro pedem confirmação e substituem apenas este recurso.</p>
      </Card>

      {!key ? (
        <Card><EmptyState title="Escolha uma apostila" description="Selecione curso e apostila para editar." action="Novo material" onAction={() => setCreateOpen(true)} /></Card>
      ) : (
        <Card>
          <CardHeader
            title={loading ? 'Carregando...' : key.replace(/_/g, ' ')}
            subtitle={mode === 'visual' ? 'Editor visual' : 'Código Markdown'}
            action={<div className="flex gap-2"><Button variant="secondary" icon={Plus} onClick={() => setCreateOpen(true)}>Novo</Button><Button icon={Save} loading={saving} onClick={save}>Salvar</Button></div>}
          />
          <CardBody className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Modo de edição" className="inline-flex rounded-md border border-border overflow-hidden">
                {/* Visual desligado com aria-disabled (e não disabled): o botão continua no Tab e
                    o leitor de tela lê o motivo (o aviso abaixo, por aria-describedby). */}
                <button
                  type="button"
                  aria-pressed={mode === 'visual'}
                  aria-disabled={visualBlock ? 'true' : undefined}
                  aria-describedby={visualBlock ? avisoId : undefined}
                  title={visualBlock ? 'Desligado nesta apostila: o modo visual apagaria partes dela.' : undefined}
                  onClick={() => switchMode('visual')}
                  className={`h-9 px-3 text-sm font-semibold ${mode === 'visual' ? 'bg-primary text-primary-fg' : 'bg-surface text-text'} ${visualBlock ? 'cursor-not-allowed opacity-50' : ''}`}
                >
                  Visual
                </button>
                <button type="button" aria-pressed={mode === 'markdown'} onClick={() => switchMode('markdown')} className={`h-9 px-3 text-sm font-semibold ${mode === 'markdown' ? 'bg-primary text-primary-fg' : 'bg-surface text-text'}`}>Markdown</button>
              </div>

              <div className="flex flex-wrap gap-1">
                <ToolButton icon={Type} label="Parágrafo" disabled={mode !== 'visual'} onClick={() => setBlock('p')} />
                <ToolButton icon={Heading1} label="Título 1" disabled={mode !== 'visual'} onClick={() => setBlock('h1')} />
                <ToolButton icon={Heading2} label="Título 2" disabled={mode !== 'visual'} onClick={() => setBlock('h2')} />
                <ToolButton icon={Bold} label="Negrito" disabled={mode !== 'visual'} onClick={() => runCommand('bold')} />
                <ToolButton icon={Italic} label="Itálico" disabled={mode !== 'visual'} onClick={() => runCommand('italic')} />
                <ToolButton icon={List} label="Lista" disabled={mode !== 'visual'} onClick={() => runCommand('insertUnorderedList')} />
                <ToolButton icon={ListOrdered} label="Lista numerada" disabled={mode !== 'visual'} onClick={() => runCommand('insertOrderedList')} />
                <ToolButton icon={Quote} label="Citação" disabled={mode !== 'visual'} onClick={() => setBlock('blockquote')} />
                <ToolButton icon={Link} label="Link" disabled={mode !== 'visual' || loading} onClick={addLink} />
                <ToolButton icon={Undo2} label="Desfazer" disabled={mode !== 'visual'} onClick={() => runCommand('undo')} />
                <ToolButton icon={Redo2} label="Refazer" disabled={mode !== 'visual'} onClick={() => runCommand('redo')} />
                <ToolButton icon={Image} label={uploading ? 'Enviando imagem' : 'Inserir imagem'} onClick={() => fileRef.current?.click()} />
              </div>

              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => uploadImage(e.target.files?.[0])}
              />
            </div>

            {/* Região sempre presente: o aviso que aparece nela é lido pelo leitor de tela. */}
            <div role="status">
              {visualBlock && (
                <div id={avisoId} className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-text">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                  <div className="min-w-0 space-y-1 break-words">
                    <p className="font-semibold">Esta apostila tem partes que o editor visual ainda não preserva. Edite em Markdown.</p>
                    <p>O modo Visual fica desligado enquanto o texto tiver: {visualBlock.motivos.join('; ')}.</p>
                  </div>
                </div>
              )}
            </div>

            {mode === 'visual' ? (
              <div
                ref={editorRef}
                className="wysiwyg-editor prose-iclass min-h-[520px] rounded-md border border-border bg-surface px-5 py-4 focus:outline-none focus:ring-2 focus:ring-focus"
                contentEditable={!loading}
                suppressContentEditableWarning
                onInput={syncFromEditor}
                onFocus={preferParagraphs}
              />
            ) : (
              <Textarea
                id="material-md"
                aria-label="Texto da apostila em Markdown"
                value={loading ? 'Carregando...' : markdown}
                onChange={(e) => onMarkdownChange(e.target.value)}
                className="font-mono min-h-[520px]"
              />
            )}

            {mode === 'markdown' && (
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-muted mb-2"><Eye size={16} /> Prévia</div>
                <article className="prose-iclass rounded-md border border-border bg-surface px-5 py-4" dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-muted">
              <Code2 size={14} />
              <span>O conteúdo visual é convertido para Markdown ao salvar.</span>
            </div>
          </CardBody>
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Novo material" description="Cria uma apostila e avaliação vazia vinculadas ao módulo."
        footer={<><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button><Button onClick={createMaterial}>Criar</Button></>}>
        <div className="space-y-3">
          <Select label="Módulo" value={newUnit.moduleId} onChange={(e) => setNewUnit({ ...newUnit, moduleId: e.target.value })} disabled={!courseId}>
            <option value="">Selecione...</option>
            {structure.map((mod) => <option key={mod.id} value={mod.id}>{mod.name || mod.title || mod.id}</option>)}
          </Select>
          <Input label="Nome da unidade" value={newUnit.unitName} onChange={(e) => setNewUnit({ ...newUnit, unitName: e.target.value })} />
        </div>
      </Modal>

      <EditorLinkDialog
        open={!!linkDialog}
        initialUrl={linkDialog?.initialUrl || ''}
        askText={!!linkDialog?.askText}
        atEnd={!!linkDialog?.atEnd}
        onClose={() => setLinkDialog(null)}
        onSubmit={insertLink}
      />

      <ConfirmDialog
        open={!!scopeConfirm}
        onClose={() => setScopeConfirm(null)}
        onConfirm={confirmCourseScope}
        title={scopeConfirm?.action === 'create' ? 'Criar em todas as turmas do curso?' : 'Salvar em todas as turmas do curso?'}
        message={`Esta alteração substituirá este recurso em: ${scopeNames}. Para mudar só a turma ${className}, cancele e escolha "Somente esta turma".`}
        confirmLabel={scopeConfirm?.action === 'create' ? 'Criar em todas' : 'Salvar em todas'}
      />
    </PageContainer>
  )
}
