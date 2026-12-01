// Certificados no painel (fase 3, B17 / P4-S12, FUN-07): o que a ficha do aluno e a tela
// de certificados da turma fazem igual. As rotas são as do B16 (routes/adminCertificates.js).
import { api } from '../../lib/api'
import { openPrintWindow } from '../../lib/printDocument'
import { certificatesByOrientation, printCertificates } from '../../lib/certificatePrint'

// Situações e textos fixos.
export const ISSUED = 'Emitido'
export const REVOKED = 'Cancelado'
export const POPUP_BLOCKED = 'O navegador bloqueou a janela de impressão. Libere pop-ups para este site.'
export const OLD_FORMAT_TEXT = 'Emitido no formato antigo: sem documento.'
export const GENERATE_WARNING = 'O documento sai com os dados de hoje do cadastro, do curso e da Identidade visual (o código continua o mesmo). Confira antes de entregar.'

// O certificado como a tela usa, venha ele da lista da turma (adminCertificateView:
// codigo, situacao, curso...) ou da ficha do aluno (GET /api/admin/student/academic, que
// manda o registro gravado: code, status, courseName, schemaVersion...).
export function certificateRow(item) {
  const c = item || {}
  const situacao = c.situacao || c.status || ISSUED
  const formatoAntigo = typeof c.formatoAntigo === 'boolean' ? c.formatoAntigo : !(Number(c.schemaVersion) >= 2)
  const titular = c.titular || (c.cadastroApagado ? 'apagado' : /@anonimizado\.invalid$/i.test(String(c.studentEmail || '')) ? 'anonimizado' : 'ativo')
  const emitidoEm = c.emitidoEm || dateOf(c.issuedAt)
  return {
    id: c.id,
    codigo: c.codigo || c.code || '',
    situacao,
    cancelado: situacao === REVOKED,
    courseId: c.courseId || '',
    curso: c.curso || c.courseName || c.courseId || '',
    turma: c.turma ?? c.studentClass ?? null,
    cargaHoraria: Number.isInteger(c.cargaHoraria) ? c.cargaHoraria : null,
    dataConclusao: c.dataConclusao || null,
    emitidoEm,
    formatoAntigo,
    titular,
    temDocumento: typeof c.temDocumento === 'boolean' ? c.temDocumento : (situacao !== REVOKED && !formatoAntigo && titular === 'ativo'),
    motivoCancelamento: c.motivoCancelamento ?? c.revokeReason ?? null,
    elegibilidade: c.elegibilidade || null,
    // Veio de um cadastro mesclado que tinha outro do mesmo curso e turma (C22): fica
    // arquivado, mas válido (o código impresso continua conferível).
    arquivadoNaMesclagem: c.arquivadoNaMesclagem === true || c.archived === true,
  }
}

export const MERGED_ARCHIVED_TEXT = 'Veio do cadastro mesclado, que também tinha certificado deste curso e turma: fica arquivado e continua válido. Cancele se não deve valer.'

function dateOf(value) {
  if (value === null || value === undefined || value === '') return null
  const ms = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ms)) return null
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// 'AAAA-MM-DD' -> 'DD/MM/AAAA'.
export function brDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : '—'
}

export function hoursText(value) {
  return Number.isInteger(value) ? `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} h` : '—'
}

// Documento de um certificado (GET .../document). O antigo, sem documento, responde 409
// old_format: quem chama oferece "Gerar documento".
export async function fetchCertificateDocument(id) {
  return api.get(`/api/admin/certificates/${encodeURIComponent(id)}/document`)
}

// Imprime um ou mais certificados já emitidos. A janela abre no clique (antes de esperar
// o servidor), senão o navegador bloqueia. Devolve { ok, falhas, modeloMudou }.
// documentos: os já buscados (ex.: o "Gerar documento" devolve o documento junto).
// win: a janela já aberta por quem chama (quando há outro pedido antes, como o "Gerar
// documento"); sem ela, abre aqui.
export async function printCertificateIds(ids, { displayName = '', documentos: ready = null, win: openedWindow = null } = {}) {
  const win = openedWindow || openPrintWindow(ids.length > 1 ? 'Preparando os certificados…' : 'Preparando o certificado…')
  if (!win) return { ok: false, error: POPUP_BLOCKED, falhas: [] }
  const documentos = ready ? [...ready] : []
  const falhas = []
  if (!ready) {
    for (const id of ids) {
      try {
        documentos.push(await fetchCertificateDocument(id))
      } catch (error) {
        falhas.push({ id, error: error.message, code: error.data?.code })
      }
    }
  }
  if (!documentos.length) {
    try { win.close() } catch { /* janela já fechada */ }
    return { ok: false, error: falhas[0]?.error || 'Nenhum certificado para imprimir.', falhas }
  }
  // Uma janela por orientação (o @page vale para o documento inteiro): a primeira usa a
  // janela já aberta; as outras ficam para o botão de cada grupo (quem chama oferece).
  const groups = certificatesByOrientation(documentos)
  const printed = printCertificates(groups[0].documentos, win, { displayName })
  if (!printed) return { ok: false, error: 'A janela de impressão foi fechada antes de o certificado ficar pronto.', falhas }
  return {
    ok: true,
    falhas,
    impressos: groups[0].documentos.length,
    pendentes: groups.slice(1),
    modeloMudou: documentos.some((documento) => documento?.modelo?.modeloAtualDiferente),
  }
}

// Imprime um grupo que ficou para depois (outra orientação), num clique novo.
export function printCertificateGroup(documentos, { displayName = '' } = {}) {
  const win = openPrintWindow('Preparando os certificados…')
  if (!win) return { ok: false, error: POPUP_BLOCKED }
  return printCertificates(documentos, win, { displayName }) ? { ok: true } : { ok: false, error: 'A janela de impressão foi fechada.' }
}

// Turmas em que o aluno pode receber certificado: a matrícula atual (classes) e as que
// terminaram (historicoMatriculas, B10), casadas com as turmas que a conta vê.
export function certificateClassOptions(student, classes = [], courses = []) {
  if (!student) return []
  const courseName = (id) => (courses || []).find((course) => course?.id === id)?.name || id
  const entries = []
  const raw = Array.isArray(student.classes) && student.classes.length ? student.classes : (student.studentClass ? [student.studentClass] : [])
  raw.forEach((entry) => {
    const name = typeof entry === 'string' ? entry : entry?.name
    const courseId = (typeof entry === 'object' && entry?.courseId) || student.courseId || ''
    if (name) entries.push({ name, courseId, atual: true })
  })
  ;(Array.isArray(student.historicoMatriculas) ? student.historicoMatriculas : []).forEach((item) => {
    if (item?.name) entries.push({ name: item.name, courseId: item.courseId || '', atual: false, ate: item.ate || null })
  })
  const out = []
  const seen = new Set()
  entries.forEach((entry) => {
    const matches = (classes || []).filter((cls) => cls?.name === entry.name && (!entry.courseId || cls.courseId === entry.courseId))
    matches.forEach((cls) => {
      const key = `${cls.courseId}::${cls.name}`
      if (seen.has(key)) return
      seen.add(key)
      out.push({ key, courseId: cls.courseId, studentClass: cls.name, curso: courseName(cls.courseId), atual: entry.atual, ate: entry.ate || null })
    })
  })
  return out.sort((a, b) => (a.atual === b.atual ? 0 : a.atual ? -1 : 1))
}
