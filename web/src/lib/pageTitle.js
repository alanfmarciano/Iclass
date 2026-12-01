// Título da aba do navegador (fase 4, AG12; contrato C-PAGETITLE do G2; ACS-11).
//
// Antes, document.title era sempre "IClass" ou o nome da escola em todas as telas: quem usa
// leitor de tela não ouvia para onde tinha ido, e com várias abas abertas não dava para
// achar a da Chamada. Agora o título é "Página · Escola" (por exemplo "Alunos · Escola
// Técnica Modelo"), e o document.title passa a ser escrito só por este módulo. Hoje ainda
// escrevem direto o BrandingProvider e algumas telas públicas (BemVindoPage, ValidarPage,
// LicencasPage, CertificadoPage, AjudaAlunoPage, PrimeiroAcessoPage, LegalDocumentPage):
// quando o BrandingProvider passar a chamar setBrandName (B1), essas telas precisam passar
// para o usePageTitle junto, senão a marca que carrega depois sobrescreve o título delas.
// As funções:
// - setBrandName(nome): o nome da escola (o BrandingProvider chama quando a marca carrega,
//   no B1). Vazio volta para "IClass";
// - setPageTitle(título): o título de base, para quem está fora do React; vale quando
//   nenhuma tela montada pediu o seu pelo usePageTitle;
// - usePageTitle(título) (hooks/usePageTitle.js): o título da tela montada. O PageHeader
//   chama sozinho (B1); tela sem PageHeader chama o hook; a prova usa "Prova: <nome>".
//   Várias telas montadas ao mesmo tempo (a casca e a página dentro dela): vale a que
//   montou por último, que é a mais funda (a página dentro da casca, a página nova depois
//   de trocar de rota). Título vazio (ainda carregando) passa a vez para a de baixo.
// Texto com quebras e espaços repetidos vira uma linha; a página com o mesmo nome da
// escola não repete ("IClass", e não "IClass · IClass").

export const DEFAULT_BRAND_NAME = 'IClass'
export const PAGE_TITLE_SEPARATOR = ' · '

let brandName = DEFAULT_BRAND_NAME
let baseTitle = ''
// Títulos pedidos pelas telas montadas: id (ordem de montagem) → título.
const claims = new Map()
let lastClaimId = 0

function cleanText(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim()
}

// "Página · Escola"; sem página, só a escola; sem escola, "IClass".
export function formatPageTitle(page, brand = brandName) {
  const site = cleanText(brand) || DEFAULT_BRAND_NAME
  const title = cleanText(page)
  if (!title || title === site) return site
  return `${title}${PAGE_TITLE_SEPARATOR}${site}`
}

// O título da tela que vale agora (sem o nome da escola).
export function currentPageTitle() {
  let winnerId = -1
  let winner = ''
  claims.forEach((title, id) => {
    if (title && id > winnerId) { winnerId = id; winner = title }
  })
  return winner || baseTitle
}

export function getBrandName() {
  return brandName
}

function applyTitle() {
  if (typeof document === 'undefined') return
  const next = formatPageTitle(currentPageTitle(), brandName)
  if (document.title !== next) document.title = next
}

export function setBrandName(name) {
  brandName = cleanText(name) || DEFAULT_BRAND_NAME
  applyTitle()
}

export function setPageTitle(title) {
  baseTitle = cleanText(title)
  applyTitle()
}

// Para o usePageTitle: um id por tela montada, em ordem de montagem (o mais novo vence).
export function nextPageTitleId() {
  lastClaimId += 1
  return lastClaimId
}

export function claimPageTitle(id, title) {
  claims.set(id, cleanText(title))
  applyTitle()
}

export function releasePageTitle(id) {
  if (!claims.delete(id)) return
  applyTitle()
}
