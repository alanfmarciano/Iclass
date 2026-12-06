import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ArrowUp, BookOpen, CheckCircle2, Highlighter, History, Lock, MessageSquare, NotebookPen, Printer, Reply, Search, Trash2, X } from 'lucide-react'
import { Card, CardBody, CardHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageState } from '../../components/ui/PageState'
import { Modal, ConfirmDialog } from '../../components/ui/Modal'
import { ManualCopyModal } from '../../components/ui/ManualCopyModal'
import { Textarea } from '../../components/ui/Textarea'
import { api } from '../../lib/api'
import { markdownToHtml } from '../../lib/contentMarkdown'
import { useApi } from '../../hooks/useApi'
import { useToast } from '../../context/ToastProvider'
import { useStudent } from './useStudent'
import { usePreview } from '../../hooks/usePreview'
import { PREVIEW_DISABLED_TEXT } from '../../lib/previewSession'
import { PreviewDisabledNote } from './PreviewBanner'
import { ANNOTATION_NOTE_MAX_CHARS, FORUM_TEXT_MAX_CHARS, SHORT_TEXT_COUNTER_FROM } from '../../lib/textLimits'
import { normalizeUnit, readerModules, unitKey, useCourseContent } from './useCourseContent'
import { PARAGRAPH_PARAM, SEARCH_PARAM, SECTION_PARAM, UNIT_PARAM, isParagraphId } from './unitLinks'
import { MARK_CURRENT_CLASS, firstMarkFrom, markTerm, sectionHeading, unmarkTerm } from './busca/contentText'
import { ApostilaPrintSheet, useApostilaPrint } from './ApostilaImpressao'
import { useBranding } from '../../context/BrandingProvider'
import { schoolFromBranding } from '../../lib/printDocument'
import SumarioUnidade from './leitor/SumarioUnidade'
import NavegacaoUnidades, { PosicaoUnidade, unitNeighbors } from './leitor/NavegacaoUnidades'
import NotaDaUnidade from './leitor/NotaDaUnidade'
import MateriaisDoModulo from './leitor/MateriaisDoModulo'
import { enhanceContent } from './leitor/enhanceContent'
import PaginaWebFrame, { AlternarPaginaWeb, gravarProgresso } from './leitor/PaginaWebFrame'
import { concludeUnit } from './leitor/paginaWebProgresso'
import {
  annotationIdForNew,
  clearReadingPosition,
  FOLLOW_IMAGES_MS,
  USER_SCROLL_EVENTS,
  currentReadingPosition,
  followTargetWhileImagesLoad,
  loadReadingPosition,
  locateAnnotations,
  paragraphIndex,
  readerParagraphs,
  readingLineTop,
  readingPositionTarget,
  saveReadingPosition,
  scrollAreaTop,
  stickyNoticeLayout,
} from './leitor/readingPosition'
import {
  ANOTAR_DICA_ANOTADO_ID,
  ANOTAR_DICA_ANOTADO_TEXTO,
  ANOTAR_DICA_ID,
  ANOTAR_DICA_TEXTO,
  annotationTargets,
  clickFromControlInside,
  disableAnnotationKeys,
  enableAnnotationKeys,
} from './leitor/anotarTrechos'

// Unidade do endereço (?unidade=): a chave exata ou, se não houver, a mesma sem diferenciar
// maiúsculas (link digitado ou copiado de outro jeito).
export function findUnitByKey(units, key) {
  const wanted = String(key || '')
  if (!wanted) return null
  return units.find((unit) => unit.key === wanted) || units.find((unit) => String(unit.key).toLowerCase() === wanted.toLowerCase()) || null
}

function scrollToElement(element) {
  if (element && typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

// Parágrafo do link (?paragrafo=pN, fase 4, AG3): marcado por 2 s com um anel, e com o foco
// nele (tabindex=-1) para o leitor de tela continuar dali.
export const PARAGRAPH_FLASH_MS = 2000
const PARAGRAPH_FLASH_CLASSES = ['ring-2', 'ring-warning']
const ANNOTATED_CLASSES = ['bg-warning/10', 'rounded-md', 'px-2']
// Lixeira do fórum da unidade: com nome (axe button-name, fase 4, AG5) e área de toque de
// 32 px (a regra target-size do WCAG 2.2 pede 24).
const FORUM_DELETE_CLASS = 'grid h-8 w-8 shrink-0 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-danger'
// Espera depois da última rolagem para guardar a posição de leitura.
export const READING_SAVE_DELAY_MS = 400
// O aviso "Código copiado" é limpo e escrito de novo depois desta espera, para o leitor de
// tela ler a mesma frase outra vez quando o aluno copia de novo.
export const COPY_STATUS_DELAY_MS = 50

// Frase do leitor de tela depois do "Copiar" de um bloco de código (fase 4, AG6).
export function copiedMessage(label) {
  return label && label !== 'Código' ? `Código ${label} copiado.` : 'Código copiado.'
}

function moduleUnitKeys(mod) {
  return (mod.units || mod.items || []).map(unitKey).filter(Boolean)
}

function moduleProgress(mod, completed) {
  const keys = moduleUnitKeys(mod)
  const done = keys.filter((key) => completed[key]).length
  const total = keys.length
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 }
}

export default function ModulosPage() {
  const { email, name, studentClass, courseId } = useStudent()
  const toast = useToast()
  // Pré-visualização como aluno (C15 / P5-S6b): lê tudo e não grava nada (sem registro de
  // acesso; caderno, conclusão, anotação e fórum desativados).
  const preview = usePreview()
  const articleRef = useRef(null)
  // Endereço próprio da unidade (fase 3, C16 / P5-S2; contrato C8 do P5): ?unidade=<chave>
  // abre o leitor (o sino, a Início e a Busca levam direto à apostila; recarregar a página
  // ou o voltar do navegador mantêm a unidade); ?busca=<termo> marca o termo e rola até o
  // primeiro trecho (a partir da seção ?secao=, quando veio da Busca).
  const [searchParams, setSearchParams] = useSearchParams()
  const wantedUnit = searchParams.get(UNIT_PARAM) || ''
  const highlightTerm = (searchParams.get(SEARCH_PARAM) || '').trim()
  const highlightSection = searchParams.get(SECTION_PARAM) || ''
  // ?paragrafo=pN (fase 4, AG3; contrato C-G3-4): o destaque do Caderno leva ao parágrafo.
  const rawParagraph = searchParams.get(PARAGRAPH_PARAM) || ''
  const paragraphParam = isParagraphId(rawParagraph) ? rawParagraph : ''
  const status = useApi(`/api/status?studentClass=${encodeURIComponent(studentClass)}&courseId=${encodeURIComponent(courseId)}&email=${encodeURIComponent(email)}`, [], { pollMs: 5000 })
  const progress = useApi(`/api/student/progress?email=${encodeURIComponent(email)}`, [email])
  const released = (status.data && status.data.releasedItems) || {}
  // data.js uma vez por turma (useCourseContent), o mesmo da Busca; a liberação nova (pelo
  // /api/status de 5 em 5 s) faz ele vir de novo.
  const content = useCourseContent({ releasedItems: status.data ? status.data.releasedItems : null })
  const courseData = content.data
  const dataError = content.error
  const [openUnit, setOpenUnit] = useState(null)
  const [blockedUnit, setBlockedUnit] = useState('')
  const [highlightCount, setHighlightCount] = useState(null)
  const openKeyRef = useRef('')
  const [html, setHtml] = useState('')
  const [comments, setComments] = useState([])
  const [commentText, setCommentText] = useState('')
  const [replyDrafts, setReplyDrafts] = useState({})
  const [annotation, setAnnotation] = useState(null)
  // Anotações da unidade aberta ({ key, map }); o efeito de pintura espera o HTML e as
  // anotações da mesma unidade.
  const [annotationState, setAnnotationState] = useState({ key: '', map: {} })
  const [missingAnnotations, setMissingAnnotations] = useState(0)
  const [paragraphMissing, setParagraphMissing] = useState(false)
  // Chave da unidade retomada pela posição de leitura ('' = sem retomada). É a chave, e não
  // true/false, para a retomada de outra unidade rodar de novo o efeito que rola até o alvo.
  const [resumed, setResumed] = useState('')
  const resumeTargetRef = useRef(null)
  const resumeNoticeRef = useRef(null)
  // A retomada acabou de rolar até o parágrafo: até o aluno mexer na página (ou o leitor
  // parar de seguir o alvo), a rolagem é do leitor e a posição guardada não muda.
  const resumeHoldRef = useRef(false)
  const paragraphDoneRef = useRef('')
  const restoredRef = useRef('')
  const focusTopRef = useRef(false)
  const flashTimerRef = useRef(null)
  // Para de seguir o alvo (retomada ou ?paragrafo=) enquanto as imagens carregam.
  const followStopRef = useRef(null)
  const readerTopRef = useRef(null)
  const positionRef = useRef(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  // "Anotar trechos" (fase 4, AG5; D8 do G3): ligado, os trechos entram no Tab e Enter ou
  // Espaço abrem a anotação (leitor/anotarTrechos.js). Vale para as próximas unidades até o
  // aluno desligar.
  const [annotateMode, setAnnotateMode] = useState(false)
  // "Copiar" dos blocos de código (fase 4, AG6; CRIT-10): o aviso ao leitor de tela e o
  // plano B (ManualCopyModal) quando o navegador não deixa copiar (http://IP da sala).
  const [copyStatus, setCopyStatus] = useState('')
  const [manualCopy, setManualCopy] = useState(null)
  const copyStatusTimerRef = useRef(null)
  // Página web da unidade (AG9c, leitor/PaginaWebFrame.jsx) ou a versão em texto dela.
  const [textMode, setTextMode] = useState(false)

  const completed = (progress.data && progress.data.completedUnits) || {}
  const modules = readerModules(courseData, released)
  const units = useMemo(() => modules.flatMap((mod) => (mod.units || mod.items || []).map((unit, i) => normalizeUnit(mod, unit, i))).filter((u) => u.key), [modules])
  // A unidade do endereço só abre com o data.js e a liberação na mão (senão "não liberada"
  // apareceria por um instante).
  const unitsReady = content.loaded && !!status.data
  const openModuleUnits = useMemo(() => openUnit ? units.filter((unit) => unit.moduleKey === openUnit.moduleKey) : [], [openUnit, units])
  const openModuleDone = openModuleUnits.filter((unit) => completed[unit.key]).length
  const openModuleTotal = openModuleUnits.length
  const openModulePct = openModuleTotal ? Math.round((openModuleDone / openModuleTotal) * 100) : 0
  // Imprimir ou salvar em PDF (fase 3, C17 / P5-S3; D25 do P5): só a apostila sai no papel
  // (ApostilaImpressao.jsx). O curso que desliga a impressão (permitirImpressao false no
  // data.js) não tem o botão, e o Ctrl+P sai só com o aviso.
  const { branding } = useBranding()
  const course = (courseData && Array.isArray(courseData.courses) && courseData.courses[0]) || null
  const printAllowed = !course || course.permitirImpressao !== false
  const printer = useApostilaPrint({ open: !!openUnit, allowed: printAllowed })
  // "Unidade X de Y" e Anterior/Próxima só entre as liberadas (fase 4, AG3; D4 do G3).
  const neighbors = useMemo(() => (openUnit ? unitNeighbors(units, released, openUnit.key) : null), [openUnit, units, released])
  const readingTarget = openUnit ? { email, courseId, unitKey: openUnit.key } : null
  const pageMode = !!(openUnit && openUnit.paginaWeb && !textMode)
  const showText = !pageMode

  async function openReader(unit) {
    openKeyRef.current = unit.key
    // Voltar a esta unidade com o mesmo ?paragrafo= (voltar do navegador) marca de novo.
    paragraphDoneRef.current = ''
    setTextMode(!!(highlightTerm || paragraphParam))
    setOpenUnit(unit)
    setBlockedUnit('')
    let text = courseData[unit.key]
    if (typeof text !== 'string') {
      setHtml('')
      // O data.js só traz apostilas já liberadas; se o professor liberou esta unidade
      // depois que a página abriu, busca só ela (o servidor confere a liberação).
      text = await api.get(`/${encodeURIComponent(unit.key)}.md`, { raw: true }).catch(() => '')
      if (text) content.putUnitText(unit.key, text)
    }
    // Outra unidade aberta enquanto esta carregava: o resultado desta não vale mais.
    if (openKeyRef.current !== unit.key) return
    // Modo leitor (fase 4, AG2; contrato C-G3-1): tabela com rolagem própria, <pre>
    // focável, sem style e só as classes permitidas do material de fora. A folha de
    // impressão (ApostilaImpressao) usa este mesmo HTML.
    setHtml(markdownToHtml(text || '', { leitor: true }))
    if (!preview) api.post('/api/student/track-access', { email, key: unit.key, moduleKey: unit.moduleKey || '', courseId }).catch(() => {})
    // O caderno da unidade (NotaDaUnidade) lê a nota dele sozinho.
    await Promise.all([loadComments(unit.key), loadAnnotations(unit.key)])
  }

  // Abrir pelo clique muda o endereço (o voltar do navegador volta para a lista); o efeito
  // abaixo abre o leitor.
  function openUnitAddress(unit) {
    setSearchParams({ [UNIT_PARAM]: unit.key })
  }

  function backToModules() {
    setSearchParams({})
  }

  function clearHighlight() {
    if (!openUnit) return
    setSearchParams({ [UNIT_PARAM]: openUnit.key }, { replace: true })
  }

  // O endereço manda: ?unidade= abre (ou troca) a unidade; sem ele, volta para a lista.
  useEffect(() => {
    if (!wantedUnit) {
      openKeyRef.current = ''
      setBlockedUnit('')
      if (openUnit) { setOpenUnit(null); setHtml('') }
      return
    }
    if (!unitsReady) return
    const unit = findUnitByKey(units, wantedUnit)
    if (!unit || !released[unit.key]) {
      openKeyRef.current = ''
      if (openUnit) { setOpenUnit(null); setHtml('') }
      setBlockedUnit(wantedUnit)
      return
    }
    if (openKeyRef.current === unit.key) return
    openReader(unit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedUnit, unitsReady, units, released[findUnitByKey(units, wantedUnit)?.key || '']])

  // Faixa "Linguagem · Copiar" em cima de cada bloco de código (fase 4, AG6; D3 do G3):
  // posta antes dos outros efeitos do texto (busca, anotações, posição de leitura), para a
  // altura da faixa já contar quando eles rolam até um trecho. Só no leitor ao vivo; a
  // folha de impressão usa o HTML sem a faixa.
  useLayoutEffect(() => {
    const root = articleRef.current
    if (!root || !html) return undefined
    return enhanceContent(root, {
      onCopy: ({ result, text, label }) => {
        clearTimeout(copyStatusTimerRef.current)
        if (result === 'copied') {
          setCopyStatus('')
          copyStatusTimerRef.current = setTimeout(() => setCopyStatus(copiedMessage(label)), COPY_STATUS_DELAY_MS)
        } else {
          setManualCopy({ text, label: label === 'Código' ? 'Código' : `Código ${label}` })
        }
      },
    })
  }, [html])
  useEffect(() => () => clearTimeout(copyStatusTimerRef.current), [])

  // Termo da busca marcado no texto (nós de texto, sem innerHTML) e o primeiro trecho à
  // vista; sai junto com o ?busca= (Tirar destaque) ou com outra unidade.
  useEffect(() => {
    setHighlightCount(null)
    const root = articleRef.current
    if (!root || !html || !highlightTerm) return undefined
    const marks = markTerm(root, highlightTerm)
    setHighlightCount(marks.length)
    const first = firstMarkFrom(root, marks, highlightSection)
    if (first) {
      first.classList.add(MARK_CURRENT_CLASS)
      scrollToElement(first)
    } else {
      scrollToElement(sectionHeading(root, highlightSection))
    }
    return () => unmarkTerm(marks)
  }, [html, highlightTerm, highlightSection])

  async function markDone(done) {
    if (!openUnit || preview) return
    try {
      await gravarProgresso(email, (current) => concludeUnit(current, openUnit.key, done))
      progress.refetch()
      toast.success(done ? 'Unidade concluída' : 'Conclusão removida')
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function loadAnnotations(key) {
    try {
      // Com a sessão do aluno: sem ela a rota responde 401 e as anotações nunca aparecem (UXA-10).
      const r = await api.get(`/api/student/annotations?email=${encodeURIComponent(email)}&key=${encodeURIComponent(key)}`)
      const map = r && r.annotations && typeof r.annotations === 'object' ? r.annotations : {}
      if (openKeyRef.current === key) setAnnotationState({ key, map })
    } catch {
      if (openKeyRef.current === key) setAnnotationState({ key, map: {} })
    }
  }

  // Anotações pintadas nos parágrafos (p, li e blockquote, contados como pN). A anotação
  // cujo pN não começa mais com o trecho guardado (a apostila foi editada ou reimportada)
  // aparece no parágrafo que começa com o trecho, sem regravar (fase 4, AG3; D7 do G3);
  // clicar nele edita a mesma anotação. Anotação nova num parágrafo cujo pN ainda guarda
  // uma anotação deslocada vai para um id livre (annotationIdForNew): nada do aluno some.
  // O clique (e, com "Anotar trechos" ligado, Enter e Espaço) vale no trecho de fora: o
  // parágrafo dentro de uma citação ou de um item de lista abre a anotação da citação ou
  // do item, como o clique sempre fez (fase 4, AG5).
  useEffect(() => {
    const root = articleRef.current
    if (!root || !html || !openUnit || annotationState.key !== openUnit.key) return
    const map = annotationState.map
    const nodes = readerParagraphs(root)
    const { byRecord, byNode, missing } = locateAnnotations(nodes, map)
    const targets = new Set(annotationTargets(nodes))
    nodes.forEach((node, index) => {
      node.dataset.paraId = `p${index + 1}`
      const recordId = byNode.get(node)
      ANNOTATED_CLASSES.forEach((name) => node.classList.toggle(name, !!recordId))
      if (!targets.has(node)) {
        node.onclick = null
        disableAnnotationKeys(node)
        return
      }
      const open = () => {
        const annotations = map
        // A anotação deste parágrafo (no lugar ou deslocada) ou o id de uma nova.
        const id = recordId || annotationIdForNew(index, nodes.length, annotations)
        setAnnotation({ paragraphId: id, highlightedText: node.textContent.trim(), note: annotations[id]?.note || '' })
      }
      // O clique num link ou outro controle dentro do trecho (também o que o Enter no link
      // gera) é do controle: não abre a anotação.
      node.onclick = (event) => { if (!clickFromControlInside(event, node)) open() }
      if (annotateMode) enableAnnotationKeys(node, { annotated: !!recordId, onOpen: open })
      else disableAnnotationKeys(node)
    })
    setMissingAnnotations(missing.length)

    // ?paragrafo=pN: uma vez por unidade e parágrafo (salvar outra anotação não rola de novo).
    if (!paragraphParam) { paragraphDoneRef.current = ''; setParagraphMissing(false); return }
    const targetKey = `${openUnit.key}|${paragraphParam}`
    if (highlightTerm || paragraphDoneRef.current === targetKey) return
    paragraphDoneRef.current = targetKey
    const annotated = Object.prototype.hasOwnProperty.call(map, paragraphParam)
    const node = annotated ? (byRecord.get(paragraphParam) || null) : (nodes[paragraphIndex(paragraphParam)] || null)
    setParagraphMissing(annotated && !node)
    if (node) flashParagraph(node)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, openUnit, annotationState, paragraphParam, highlightTerm, annotateMode])

  // Rola até o alvo e continua nele enquanto as imagens acima carregam (loading=lazy, sem
  // altura): sem isso a figura que chega depois empurra o parágrafo para fora da tela.
  function scrollAndFollow(scroll) {
    stopFollowing()
    scroll()
    followStopRef.current = followTargetWhileImagesLoad(articleRef.current, scroll)
  }
  function stopFollowing() {
    if (followStopRef.current) followStopRef.current()
    followStopRef.current = null
  }

  function flashParagraph(node) {
    scrollAndFollow(() => scrollToElement(node))
    if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')
    try { node.focus({ preventScroll: true }) } catch { node.focus() }
    PARAGRAPH_FLASH_CLASSES.forEach((name) => node.classList.add(name))
    clearTimeout(flashTimerRef.current)
    flashTimerRef.current = setTimeout(() => {
      PARAGRAPH_FLASH_CLASSES.forEach((name) => node.classList.remove(name))
    }, PARAGRAPH_FLASH_MS)
  }
  useEffect(() => () => { clearTimeout(flashTimerRef.current); stopFollowing() }, [])

  // Posição de leitura (fase 4, AG3; D5 do G3): ao abrir a unidade sem ?busca= e sem
  // ?paragrafo=, volta ao parágrafo (ou título) onde o aluno parou neste aparelho e avisa
  // "Continuando de onde você parou"; sem posição guardada, o leitor começa do topo (vindo
  // do fim de outra unidade, por exemplo). Na pré-visualização como aluno nada é guardado.
  useEffect(() => {
    const root = articleRef.current
    if (!root || !html || !openUnit || !showText || restoredRef.current === openUnit.key) return
    restoredRef.current = openUnit.key
    stopFollowing()
    resumeTargetRef.current = null
    setResumed('')
    const focusTop = focusTopRef.current
    focusTopRef.current = false
    if (focusTop && positionRef.current) {
      try { positionRef.current.focus({ preventScroll: true }) } catch { positionRef.current.focus() }
    }
    if (highlightTerm || paragraphParam) return
    const saved = preview ? null : loadReadingPosition({ email, courseId, unitKey: openUnit.key })
    const target = readingPositionTarget(root, saved)
    if (target) {
      // A rolagem até o alvo fica para o efeito abaixo, depois que o aviso aparece.
      resumeTargetRef.current = target
      setResumed(openUnit.key)
    } else if (readerTopRef.current && typeof readerTopRef.current.scrollIntoView === 'function') {
      readerTopRef.current.scrollIntoView({ block: 'start' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, openUnit, showText])

  // O aviso "Continuando de onde você parou" fica preso no topo da área que rola (sticky)
  // enquanto a retomada vale: a retomada rola até um parágrafo lá embaixo, e o aviso no
  // começo do texto ficava fora da tela (revisão do AG3). O alvo desce a altura do aviso
  // (--leitor-topo no scroll-margin-top dos parágrafos e títulos), para o aviso não cobrir
  // o parágrafo nem o título do sumário. Roda antes da pintura: o aluno não vê o pulo.
  useLayoutEffect(() => {
    const top = readerTopRef.current
    if (!resumed) {
      resumeHoldRef.current = false
      if (top) { top.style.removeProperty('--leitor-topo'); top.style.removeProperty('--leitor-aviso-topo') }
      return undefined
    }
    const measure = () => {
      if (!top) return
      const layout = stickyNoticeLayout(resumeNoticeRef.current)
      top.style.setProperty('--leitor-aviso-topo', `${layout.top}px`)
      top.style.setProperty('--leitor-topo', `${layout.offset}px`)
    }
    measure()
    const target = resumeTargetRef.current
    if (target && typeof target.scrollIntoView === 'function') scrollAndFollow(() => target.scrollIntoView({ block: 'start' }))
    // A rolagem da retomada (e as de novo, enquanto as figuras carregam) não regrava a
    // posição: o aluno que reabre a unidade e não rola continua no mesmo parágrafo. O
    // primeiro toque, clique, tecla ou roda do mouse solta (as rolagens dele gravam), e o
    // fim da espera das figuras também (o leitor de tela que rola sem tecla na página).
    resumeHoldRef.current = true
    const release = () => { resumeHoldRef.current = false }
    const holdTimer = setTimeout(release, FOLLOW_IMAGES_MS)
    USER_SCROLL_EVENTS.forEach((name) => window.addEventListener(name, release, { capture: true, passive: true }))
    window.addEventListener('resize', measure)
    return () => {
      clearTimeout(holdTimer)
      USER_SCROLL_EVENTS.forEach((name) => window.removeEventListener(name, release, { capture: true }))
      window.removeEventListener('resize', measure)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumed])

  useEffect(() => {
    if (openUnit) return
    stopFollowing()
    restoredRef.current = ''
    paragraphDoneRef.current = ''
    resumeTargetRef.current = null
    setResumed('')
    setParagraphMissing(false)
    setMissingAnnotations(0)
  }, [openUnit])

  // Guarda a posição depois que o aluno para de rolar (a rolagem do <main> da casca chega
  // aqui pela captura do evento na janela).
  useEffect(() => {
    if (!openUnit || !html || preview || !showText || typeof window === 'undefined') return undefined
    const target = { email, courseId, unitKey: openUnit.key }
    let timer = null
    const save = () => {
      const root = articleRef.current
      if (!root || resumeHoldRef.current) return
      // Com o aviso de retomada preso no topo, o que está por baixo dele não está à vista.
      const notice = resumeTargetRef.current ? resumeNoticeRef.current : null
      saveReadingPosition(target, currentReadingPosition(root, readingLineTop(root, notice)))
    }
    const onScroll = () => {
      clearTimeout(timer)
      timer = setTimeout(save, READING_SAVE_DELAY_MS)
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      clearTimeout(timer)
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [openUnit, html, preview, email, courseId, showText])

  function backToStart() {
    stopFollowing()
    if (readingTarget) clearReadingPosition(readingTarget)
    resumeTargetRef.current = null
    setResumed('')
    if (readerTopRef.current && typeof readerTopRef.current.scrollIntoView === 'function') readerTopRef.current.scrollIntoView({ block: 'start' })
    if (positionRef.current) {
      try { positionRef.current.focus({ preventScroll: true }) } catch { positionRef.current.focus() }
    }
  }

  // Fechar o aviso de retomada: a posição continua guardada e o foco vai para o primeiro
  // parágrafo à vista abaixo do aviso (o botão some; o leitor de tela continua dali, e não
  // do topo nem do parágrafo retomado, se o aluno já foi a outra seção pelo sumário).
  function dismissResumeNotice() {
    const root = articleRef.current
    const notice = resumeNoticeRef.current
    const top = Math.max(root ? scrollAreaTop(root) : 0, notice ? notice.getBoundingClientRect().bottom : 0)
    const here = root ? currentReadingPosition(root, top) : null
    const node = (here && readerParagraphs(root)[paragraphIndex(here.paragrafo)]) || positionRef.current
    resumeTargetRef.current = null
    setResumed('')
    if (!node) return
    if (node !== positionRef.current && !node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')
    try { node.focus({ preventScroll: true }) } catch { node.focus() }
  }

  async function saveAnnotation() {
    if (!openUnit || !annotation || preview) return
    try {
      await api.post('/api/student/annotation', { email, key: openUnit.key, ...annotation })
      setAnnotation(null)
      loadAnnotations(openUnit.key)
      toast.success('Anotação salva')
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function deleteAnnotation() {
    if (!openUnit || !annotation || preview) return
    try {
      await api.post('/api/student/annotation', { email, key: openUnit.key, paragraphId: annotation.paragraphId, highlightedText: null, note: null })
      setAnnotation(null)
      loadAnnotations(openUnit.key)
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function loadComments(key) {
    try { setComments((await api.get(`/api/forum?key=${encodeURIComponent(key)}&courseId=${encodeURIComponent(courseId)}&studentClass=${encodeURIComponent(studentClass)}`)).comments || []) } catch { setComments([]) }
  }

  async function postComment() {
    if (!openUnit || !commentText.trim() || preview) return
    try {
      await api.post('/api/forum/comment', { key: openUnit.key, studentName: name, studentEmail: email, courseId, studentClass, text: commentText })
      setCommentText('')
      loadComments(openUnit.key)
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function postReply(commentId) {
    const text = replyDrafts[commentId]
    if (!text?.trim() || preview) return
    try {
      await api.post('/api/forum/reply', { commentId, courseId, studentClass, authorName: name, authorRole: 'Aluno', authorEmail: email, text })
      setReplyDrafts((d) => ({ ...d, [commentId]: '' }))
      loadComments(openUnit.key)
    } catch (e) {
      toast.error(e.message)
    }
  }

  async function removeForumItem() {
    if (!deleteTarget) return
    try {
      if (deleteTarget.replyId) await api.post('/api/forum/reply/delete', { commentId: deleteTarget.commentId, replyId: deleteTarget.replyId, courseId, studentClass, email })
      else await api.post('/api/forum/comment/delete', { commentId: deleteTarget.commentId, courseId, studentClass, email })
      setDeleteTarget(null)
      loadComments(openUnit.key)
    } catch (e) {
      toast.error(e.message)
    }
  }

  if (openUnit) return (
    <div ref={readerTopRef} className="max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" icon={ArrowLeft} onClick={backToModules}>Voltar aos módulos</Button>
        <Badge tone={completed[openUnit.key] ? 'success' : 'neutral'}>{completed[openUnit.key] ? 'Concluída' : 'Em estudo'}</Badge>
        <Button size="sm" variant="secondary" icon={CheckCircle2} disabled={!!preview} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={() => markDone(!completed[openUnit.key])}>{completed[openUnit.key] ? 'Desmarcar' : 'Concluir unidade'}</Button>
        {openUnit.paginaWeb && <AlternarPaginaWeb textMode={textMode} onToggle={() => setTextMode((on) => !on)} />}
        {showText && <Button type="button" size="sm" variant={annotateMode ? 'primary' : 'secondary'} icon={Highlighter} aria-pressed={annotateMode} onClick={() => setAnnotateMode((on) => !on)}>Anotar trechos</Button>}
        {printAllowed && (
          <Button size="sm" variant="secondary" icon={Printer} className="ml-auto" aria-label="Imprimir ou salvar em PDF" title="Imprimir ou salvar em PDF" onClick={printer.print}>
            <span className="hidden sm:inline">Imprimir ou salvar em PDF</span>
          </Button>
        )}
        <PreviewDisabledNote />
      </div>
      {annotateMode && showText && (
        <p className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm text-text">
          <Highlighter size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 break-words">Anotar trechos ligado: o Tab passa pelos trechos do texto, e Enter ou Espaço abre a anotação do trecho. Para desligar, use de novo o botão “Anotar trechos”.</span>
        </p>
      )}
      {/* Dicas lidas pelo leitor de tela no trecho que não vira botão (item de lista ou
          trecho com link dentro), pelo aria-describedby. */}
      <span id={ANOTAR_DICA_ID} hidden>{ANOTAR_DICA_TEXTO}</span>
      <span id={ANOTAR_DICA_ANOTADO_ID} hidden>{ANOTAR_DICA_ANOTADO_TEXTO}</span>
      <PosicaoUnidade ref={positionRef} neighbors={neighbors} moduleTitle={openUnit.moduleTitle} />
      <ApostilaPrintSheet
        open={!!openUnit}
        allowed={printAllowed}
        printing={printer.printing}
        sheetRef={printer.sheetRef}
        html={html}
        unitTitle={openUnit.title}
        moduleTitle={openUnit.moduleTitle}
        courseName={(course && course.name) || ''}
        schoolName={schoolFromBranding(branding).nome}
      />

      {highlightTerm && html && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-text">
          <Search size={15} aria-hidden="true" className="shrink-0 text-warning" />
          <span className="min-w-0 flex-1 break-words">
            {highlightCount === 0 ? `“${highlightTerm}” não aparece no texto desta unidade.` : `Destacando “${highlightTerm}” nesta unidade${highlightCount ? ` (${highlightCount === 1 ? '1 trecho' : `${highlightCount} trechos`})` : ''}.`}
          </span>
          <Button size="sm" variant="ghost" icon={X} onClick={clearHighlight}>Tirar destaque</Button>
        </div>
      )}

      {/* Região viva sempre na página (o leitor de tela anuncia o texto que entra nela) e
          presa no topo da área que rola enquanto a retomada vale. */}
      <div ref={resumeNoticeRef} role="status" data-testid="aviso-retomada" className={resumed ? 'sticky top-[var(--leitor-aviso-topo,0px)] z-20' : undefined}>
        {resumed && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-sm text-text shadow-md">
            <History size={15} aria-hidden="true" className="shrink-0 text-primary" />
            <span className="min-w-0 flex-auto break-words">Continuando de onde você parou.</span>
            <span className="ml-auto flex shrink-0 items-center gap-1">
              <Button size="sm" variant="ghost" icon={ArrowUp} onClick={backToStart}>Voltar ao início</Button>
              <Button size="sm" variant="ghost" icon={X} aria-label="Fechar aviso" title="Fechar aviso" onClick={dismissResumeNotice} />
            </span>
          </div>
        )}
      </div>

      {paragraphMissing && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-text">
          <AlertTriangle size={15} aria-hidden="true" className="shrink-0 text-warning" />
          <span className="min-w-0 flex-1 break-words">Trecho anotado não está mais nesta versão da apostila. A anotação continua no Caderno.</span>
          <Button size="sm" variant="ghost" icon={X} onClick={() => setParagraphMissing(false)}>Fechar aviso</Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4">
        <Card className={pageMode ? 'min-w-0 p-3 sm:p-6' : 'min-w-0 p-6'}>
          {showText && <SumarioUnidade html={html} articleRef={articleRef} variant="celular" />}
          {pageMode && <PaginaWebFrame key={openUnit.key} unitKey={openUnit.key} title={openUnit.title} courseId={courseId} studentClass={studentClass} email={email} progresso={completed} preview={!!preview} onSaved={progress.refetch} onError={(e) => toast.error(e.message)} />}
          <article ref={articleRef} hidden={pageMode} className="prose-iclass cursor-text [&_[data-anotar]]:cursor-pointer [&_h1]:scroll-mt-[calc(var(--leitor-topo,0px)+1rem)] [&_h2]:scroll-mt-[calc(var(--leitor-topo,0px)+1rem)] [&_h3]:scroll-mt-[calc(var(--leitor-topo,0px)+1rem)] [&_h4]:scroll-mt-[calc(var(--leitor-topo,0px)+1rem)] [&_p]:scroll-mt-[var(--leitor-topo,0px)] [&_li]:scroll-mt-[var(--leitor-topo,0px)] [&_blockquote]:scroll-mt-[var(--leitor-topo,0px)]" dangerouslySetInnerHTML={{ __html: html || '<p>Conteúdo indisponível.</p>' }} />
          <div className="mt-8 pt-5 border-t border-border">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text">Progresso deste módulo</p>
                <p className="text-xs text-muted">{openModuleDone} de {openModuleTotal} tópicos concluídos em {openUnit.moduleTitle}</p>
              </div>
              <Badge tone={completed[openUnit.key] ? 'success' : 'neutral'}>{openModulePct}%</Badge>
            </div>
            <div className="mt-3 h-2 rounded-full bg-surface-2 overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${openModulePct}%` }} />
            </div>
            <div className="mt-4 flex justify-end">
              <Button icon={CheckCircle2} disabled={!!preview} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={() => markDone(!completed[openUnit.key])}>
                {completed[openUnit.key] ? 'Desmarcar tópico' : 'Marcar tópico como concluído'}
              </Button>
            </div>
          </div>
          <NavegacaoUnidades neighbors={neighbors} onNavigate={() => { focusTopRef.current = true }} />
          {showText && <p className="mt-6 text-xs text-subtle flex items-center gap-1"><Highlighter size={14} aria-hidden="true" /> Clique em um parágrafo (ou ligue “Anotar trechos” e use Tab e Enter) para criar ou revisar uma anotação.</p>}
          {missingAnnotations > 0 && (
            <p className="mt-2 text-xs text-muted">
              {missingAnnotations === 1 ? '1 anotação sua não aparece' : `${missingAnnotations} anotações suas não aparecem`} nesta versão da apostila (o texto mudou). {missingAnnotations === 1 ? 'Ela continua' : 'Elas continuam'} no <Link to="/aluno/caderno" className="underline underline-offset-2 hover:text-text">Caderno</Link>.
            </p>
          )}
        </Card>

        <div className="group/leitor space-y-4" data-leitor={pageMode ? 'web' : undefined}>
          <SumarioUnidade html={html} articleRef={articleRef} variant="computador" />
          {/* PDF e anexos do módulo pela Biblioteca (fase 4, AG11; L4U): itens com o moduleId
              do módulo da unidade aberta; só leitura, também na pré-visualização. */}
          <MateriaisDoModulo courseId={courseId} studentClass={studentClass} moduleId={openUnit.moduleKey} moduleTitle={openUnit.moduleTitle} />
          {/* Caderno da unidade que se salva sozinho (fase 4, AG4; UXA-18): uma nota por
              unidade (key), presa à unidade em que foi digitada. */}
          <NotaDaUnidade key={openUnit.key} unitKey={openUnit.key} email={email} preview={!!preview} />
          <Card>
            <CardHeader title="Fórum da unidade" />
            <CardBody className="space-y-3">
              <Textarea id="unit-comment" value={commentText} onChange={(e) => setCommentText(e.target.value)} maxLength={FORUM_TEXT_MAX_CHARS} counterFrom={SHORT_TEXT_COUNTER_FROM} placeholder="Escreva sua dúvida..." />
              <Button size="sm" icon={MessageSquare} disabled={!!preview} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={postComment}>Postar</Button>
              <PreviewDisabledNote />
              {comments.map((c) => (
                <div key={c.id} className="rounded-md border border-border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-text">{c.studentName}</b>
                    {c.studentEmail?.toLowerCase() === email?.toLowerCase() && <button type="button" aria-label="Excluir dúvida" title="Excluir dúvida" className={FORUM_DELETE_CLASS} onClick={() => setDeleteTarget({ commentId: c.id })}><Trash2 size={14} aria-hidden="true" /></button>}
                  </div>
                  <p className="text-muted mt-1">{c.text}</p>
                  {(c.replies || []).map((r) => (
                    <div key={r.id} className="mt-2 pl-3 border-l-2 border-border">
                      <div className="flex items-center justify-between gap-2">
                        <span><b className="text-text">{r.authorName || r.authorRole}</b>: <span className="text-muted">{r.text}</span></span>
                        {r.authorEmail?.toLowerCase() === email?.toLowerCase() && <button type="button" aria-label="Excluir resposta" title="Excluir resposta" className={FORUM_DELETE_CLASS} onClick={() => setDeleteTarget({ commentId: c.id, replyId: r.id })}><Trash2 size={14} aria-hidden="true" /></button>}
                      </div>
                    </div>
                  ))}
                  <div className="mt-2 flex gap-2">
                    <input value={replyDrafts[c.id] || ''} onChange={(e) => setReplyDrafts((d) => ({ ...d, [c.id]: e.target.value }))} maxLength={FORUM_TEXT_MAX_CHARS} placeholder="Responder..." className="min-w-0 flex-1 h-8 px-2 rounded-md bg-surface border border-border text-text text-xs" />
                    <Button size="sm" variant="secondary" icon={Reply} disabled={!!preview} title={preview ? PREVIEW_DISABLED_TEXT : undefined} onClick={() => postReply(c.id)}>Responder</Button>
                  </div>
                </div>
              ))}
            </CardBody>
          </Card>
        </div>
      </div>

      <Modal open={!!annotation} onClose={() => setAnnotation(null)} title="Anotação do parágrafo" description={annotation?.highlightedText?.slice(0, 120)}>
        <Textarea id="ann" value={annotation?.note || ''} onChange={(e) => setAnnotation((a) => ({ ...a, note: e.target.value }))} maxLength={ANNOTATION_NOTE_MAX_CHARS} counterFrom={SHORT_TEXT_COUNTER_FROM} className="min-h-[140px]" />
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <PreviewDisabledNote className="mr-auto" />
          <Button variant="destructive" icon={Trash2} disabled={!!preview} onClick={deleteAnnotation}>Excluir</Button>
          <Button icon={NotebookPen} disabled={!!preview} onClick={saveAnnotation}>Salvar</Button>
        </div>
      </Modal>
      <ConfirmDialog open={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={removeForumItem} danger title="Excluir mensagem?" description="A mensagem será removida do fórum desta unidade." confirmLabel="Excluir" />
      <ManualCopyModal open={!!manualCopy} text={manualCopy?.text} label={manualCopy?.label} onClose={() => setManualCopy(null)} />
      <p role="status" className="sr-only" data-testid="aviso-copiar">{copyStatus}</p>
    </div>
  )

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text">Módulos</h1>
        <p className="text-sm text-muted">Apostilas, progresso e atividades liberadas para sua turma.</p>
      </div>
      {blockedUnit && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-text">
          <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 break-words">A unidade do link não está liberada para a sua turma (ou não existe mais neste curso). Escolha uma unidade abaixo.</span>
          <button type="button" onClick={backToModules} className="shrink-0 rounded p-1 text-muted hover:text-text" aria-label="Fechar aviso"><X size={15} /></button>
        </div>
      )}
      <PageState loading={status.loading || (content.loading && !status.error)} error={status.error || dataError} onRetry={() => { status.refetch(); progress.refetch(); content.reload() }}>
        {modules.length === 0 ? (
          <Card><EmptyState icon={BookOpen} title="Curso sem estrutura" description="Nenhum módulo foi encontrado para seu curso." /></Card>
        ) : modules.map((mod, mi) => {
          const modProgress = moduleProgress(mod, completed)
          return (
            <Card key={mod.id || mi}>
              <CardHeader title={mod.title || mod.name || `Módulo ${mi + 1}`} subtitle={`${modProgress.done} de ${modProgress.total} tópicos concluídos`} action={<Badge tone={modProgress.pct === 100 ? 'success' : 'neutral'}>{modProgress.pct}%</Badge>} />
              <CardBody>
                <div className="mb-4 h-2 rounded-full bg-surface-2 overflow-hidden">
                  <div className="h-full bg-primary transition-all" style={{ width: `${modProgress.pct}%` }} />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(mod.units || mod.items || []).map((unit, ui) => {
                    const u = normalizeUnit(mod, unit, ui)
                    const on = !!released[u.key]
                    const done = !!completed[u.key]
                    return (
                      // Título em até duas linhas: o nome do tópico era cortado ("Sistemas Opera…")
                      // e a chave técnica (Apostila_FUTEC_1) ocupava o lugar do status.
                      <button type="button" key={u.key} disabled={!on} onClick={() => openUnitAddress(u)} title={u.title} className="w-full flex items-center gap-3 p-3 rounded-lg border border-border text-left transition hover:border-primary/50 disabled:cursor-default disabled:hover:border-border">
                        <span className={`w-10 h-10 shrink-0 grid place-items-center rounded-md ${done ? 'bg-success-soft text-success' : on ? 'bg-primary-soft text-primary' : 'bg-surface-2 text-subtle'}`}>{done ? <CheckCircle2 size={18} /> : on ? <BookOpen size={18} /> : <Lock size={18} />}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium leading-snug text-text line-clamp-2">{u.title}</p>
                          <p className={`mt-0.5 text-xs ${done ? 'text-success' : 'text-subtle'}`}>{done ? 'Concluído' : on ? 'Disponível' : 'Bloqueado pelo instrutor'}</p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </CardBody>
            </Card>
          )
        })}
        {units.length === 0 && <Card><EmptyState icon={BookOpen} title="Sem unidades" description="A estrutura do curso não possui apostilas." /></Card>}
      </PageState>
    </div>
  )
}
