// Endereço de uma unidade no leitor do aluno (fase 3, C16 / P5-S2; contrato C8 do P5):
// /aluno/modulos?unidade=<chave> abre a apostila; &busca=<termo> marca o termo e rola até
// o primeiro trecho; &secao=<n> (o n-ésimo título, contado como em busca/contentText.js)
// começa a procurar a partir daquela seção. A fase 4 pode trocar por /aluno/modulos/:chave
// desde que estes parâmetros continuem valendo (links do sino, da Início e da Busca).
//
// Fase 4, AG3 (UXA-11 e UXA-18; contratos C-G3-4 e C-G3-5 do G3): &paragrafo=pN leva ao
// parágrafo N do texto (contado na ordem de p, li e blockquote do article, a mesma das
// anotações). O leitor rola até ele e o marca por 2 s; se a apostila mudou e o parágrafo
// anotado saiu do lugar, procura pelo trecho guardado. ?unidade= continua obrigatório e
// os links antigos continuam valendo.
export const UNIT_PARAM = 'unidade'
export const SEARCH_PARAM = 'busca'
export const SECTION_PARAM = 'secao'
export const PARAGRAPH_PARAM = 'paragrafo'

// Só 'p' seguido de número (p1, p2, ...): outro valor (anotação de um formato antigo, texto
// digitado no endereço) não entra no link e o leitor ignora.
const PARAGRAPH_ID_RE = /^p[1-9]\d{0,5}$/

export function isParagraphId(value) {
  return PARAGRAPH_ID_RE.test(String(value || ''))
}

export function unitHref(key, { busca = '', secao = 0, paragrafo = '' } = {}) {
  const params = new URLSearchParams()
  params.set(UNIT_PARAM, String(key || ''))
  const term = String(busca || '').trim()
  if (term) params.set(SEARCH_PARAM, term)
  const section = Number(secao)
  if (term && Number.isInteger(section) && section > 0) params.set(SECTION_PARAM, String(section))
  if (isParagraphId(paragrafo)) params.set(PARAGRAPH_PARAM, String(paragrafo))
  return `/aluno/modulos?${params.toString()}`
}

// Fase 4, A3 (UXA-11; G3-S2 do desenho): /aluno/modulos#modulo-<id> abre a lista de Módulos
// já no módulo (os cartões de "Meus módulos" da Início). O id é o do painel do aluno
// (GET /api/student/dashboard: id, chave ou module_<posição> da estrutura da turma), o mesmo
// que a lista de Módulos calcula com moduleListId. Vai codificado (encodeURIComponent) para
// valer como id do HTML e no endereço quando o id tem espaço, acento ou '#'.
export const MODULE_ANCHOR_PREFIX = 'modulo-'

export function moduleListId(mod, index) {
  return String((mod && (mod.id || mod.key)) || `module_${index}`)
}

export function moduleAnchorId(id) {
  return `${MODULE_ANCHOR_PREFIX}${encodeURIComponent(String(id))}`
}

export function moduleHref(id) {
  if (id === null || id === undefined || id === '') return '/aluno/modulos'
  return `/aluno/modulos#${moduleAnchorId(id)}`
}

// Id do cartão que o endereço pede (#modulo-<id>), na forma de moduleAnchorId: o link
// digitado sem codificar (#modulo-Módulo 1) acha o mesmo módulo. Outro # ou nenhum: ''.
export function moduleAnchorFromHash(hash) {
  const raw = String(hash || '').replace(/^#/, '')
  if (!raw.startsWith(MODULE_ANCHOR_PREFIX) || raw.length === MODULE_ANCHOR_PREFIX.length) return ''
  const rest = raw.slice(MODULE_ANCHOR_PREFIX.length)
  let id = rest
  try { id = decodeURIComponent(rest) } catch { /* '%' solto: vale como veio */ }
  return moduleAnchorId(id)
}
