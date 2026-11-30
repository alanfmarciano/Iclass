// Certificado impresso (fase 3, B17 / P4-S12, FUN-07; D2, D11 e D14 do P4). O usuário
// salva como PDF pela caixa de impressão do navegador, como os outros documentos: o
// certificado passa pelo documento impresso único (lib/printDocument.js, contrato C5 do
// P4), com o cabeçalho da escola, o rodapé "Gerado por <nome da instituição> em <data>",
// o escape de todo texto e a folha A4 (paisagem ou retrato, a do modelo).
//
// O que vai na folha vem pronto do servidor (GET /api/admin/certificates/:id/document e
// GET /api/student/certificates/:id/document): a fotografia do que foi emitido (nome,
// curso, carga horária, datas, escola, cidade e o texto já montado com as variáveis), o
// modelo guardado na emissão (título, orientação, logo, rodapé, assinatura e responsável),
// o código e a validação. A 2ª via sai igual à 1ª mesmo que a Identidade visual mude.
//
// Validação (D14 do P4, K12 do plano): o QR aponta para o endereço da sala por IP na hora
// da impressão (/validar/<código>); o código vai por extenso com "Confira na rede da escola
// ou com a secretaria."; e, só quando o nome fixo da sala (mDNS) está ativo, "Ou digite
// <nome>/validar" (o servidor só manda validacao.nomeUrl com mdnsState 'ativo', lido de
// roomAddress()). Sem rede na hora da impressão, sai sem QR e com o código.
//
// A prévia da Identidade visual usa renderCertificateText e templateWarnings, a mesma
// regra do servidor (backend/utils/certificates.js): variável conhecida troca pelo valor
// (datas em DD/MM/AAAA, carga horária com milhar), desconhecida fica como foi escrita.
import { html, printDocument, printDocumentHtml, safeImageUrl, trustedHtml } from './printDocument'

export const CERT_TITLE_MAX = 80
export const CERT_TEXT_MAX = 2000
export const CERT_FOOTER_MAX = 300
export const DEFAULT_CERT_TITLE = 'Certificado'
export const DEFAULT_CERT_TEXT = 'Certificamos que {nome} concluiu o curso {curso}, com carga horária de {cargaHoraria} horas, em {dataConclusao}.'
export const DEFAULT_CERT_TEXT_WITHOUT_HOURS = 'Certificamos que {nome} concluiu o curso {curso} em {dataConclusao}.'
export const VALIDATION_HINT = 'Confira na rede da escola ou com a secretaria.'

// Variáveis do texto, na ordem dos botões da Identidade visual.
export const CERT_VARIABLES = Object.freeze([
  { key: 'nome', label: 'Nome do aluno' },
  { key: 'curso', label: 'Curso' },
  { key: 'cargaHoraria', label: 'Carga horária' },
  { key: 'dataInicio', label: 'Data de início' },
  { key: 'dataConclusao', label: 'Data de conclusão' },
  { key: 'turma', label: 'Turma' },
  { key: 'escola', label: 'Escola' },
  { key: 'cidade', label: 'Cidade' },
])
const VARIABLE_KEYS = CERT_VARIABLES.map((item) => item.key)

// Dado que falta e faz a variável sair em branco (o mesmo aviso do servidor).
const EMPTY_VARIABLE_HINTS = {
  turma: 'a turma não tem nome',
  escola: 'a escola não tem o nome cadastrado',
  cidade: 'a escola não tem a cidade cadastrada (Cidade/UF, em Escolas)',
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

function isYmd(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

// 'AAAA-MM-DD' -> 'DD/MM/AAAA' (sem fuso: a data civil não volta um dia).
export function formatDateBr(value) {
  if (!isYmd(value)) return ''
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}

// 'AAAA-MM-DD' -> '30 de novembro de 2026'.
export function formatDateLong(value) {
  if (!isYmd(value)) return ''
  const [y, m, d] = value.split('-').map(Number)
  if (!MONTHS[m - 1]) return ''
  return `${d === 1 ? '1º' : d} de ${MONTHS[m - 1]} de ${y}`
}

function formatHours(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  return String(Math.trunc(number)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

// Texto efetivo do modelo: o escrito na Identidade ou o padrão (sem carga horária, o
// padrão que não fala dela).
export function effectiveCertificateText(texto, cargaHoraria) {
  const own = String(texto ?? '').trim()
  if (own) return own
  return cargaHoraria === null || cargaHoraria === undefined || cargaHoraria === '' ? DEFAULT_CERT_TEXT_WITHOUT_HOURS : DEFAULT_CERT_TEXT
}

// Variáveis usadas no texto: as conhecidas e as que não existem (erro de digitação).
export function templateVariables(texto) {
  const known = new Set()
  const unknown = new Set()
  String(texto ?? '').replace(/\{([A-Za-z]+)\}/g, (match, name) => {
    if (VARIABLE_KEYS.includes(name)) known.add(name)
    else unknown.add(name)
    return match
  })
  return { known: [...known], unknown: [...unknown] }
}

// Monta o texto como o servidor monta na emissão.
export function renderCertificateText(texto, values = {}) {
  const out = String(texto ?? '').replace(/\{([A-Za-z]+)\}/g, (match, name) => {
    if (!VARIABLE_KEYS.includes(name)) return match
    const value = values[name]
    if (value === null || value === undefined || value === '') return ''
    if (name === 'dataInicio' || name === 'dataConclusao') return formatDateBr(value)
    if (name === 'cargaHoraria') return formatHours(value)
    return String(value)
  })
  return out.replace(/[ \t]{2,}/g, ' ').trim().slice(0, 3000)
}

// Avisos da prévia: variável desconhecida (sai como foi escrita) e variável que sai em
// branco porque falta o dado da escola.
export function templateWarnings(texto, values = {}) {
  const { known, unknown } = templateVariables(texto)
  const warnings = unknown.map((name) => `{${name}} não é uma variável do certificado: sai impresso assim mesmo, entre chaves. Use os botões abaixo do texto.`)
  known.forEach((name) => {
    const value = values[name]
    if (EMPTY_VARIABLE_HINTS[name] && (value === null || value === undefined || String(value).trim() === '')) {
      warnings.push(`O texto usa {${name}}, mas ${EMPTY_VARIABLE_HINTS[name]}: esse trecho sai em branco.`)
    }
  })
  return warnings
}

// QR code em SVG a partir da matriz do servidor (rows[y][x] === '1' é módulo escuro):
// só '0' e '1' entram, então nenhum texto do servidor vira HTML aqui.
const QR_MARGIN = 4
export function qrSvgFromRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) return ''
  const total = rows.length + QR_MARGIN * 2
  let d = ''
  rows.forEach((row, y) => {
    const line = String(row)
    let x = 0
    while (x < line.length) {
      if (line[x] !== '1') { x += 1; continue }
      let end = x
      while (end < line.length && line[end] === '1') end += 1
      d += `M${x + QR_MARGIN} ${y + QR_MARGIN}h${end - x}v1h-${end - x}z`
      x = end
    }
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" class="cert-qr" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code da validação do certificado"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`
}

// Endereço para digitar, sem o 'http://' (o navegador completa): 'iclass.local:3000/validar'.
export function typedAddress(url) {
  return String(url ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

function orientationOf(value) {
  return value === 'retrato' ? 'retrato' : 'paisagem'
}

// Corpo da folha de um certificado (documento do servidor).
export function certificateSheetHtml(documento) {
  const cert = documento?.certificado || {}
  const modelo = documento?.modelo || {}
  const validacao = documento?.validacao || {}
  const assinatura = safeImageUrl(modelo.assinaturaUrl)
  const data = formatDateLong(cert.emitidoEm) || formatDateLong(cert.dataConclusao)
  const local = [cert.cidade, data].filter(Boolean).join(', ')
  const qr = qrSvgFromRows(documento?.qr?.rows)
  const codigo = validacao.codigo || cert.codigo || ''
  const nomeUrl = typedAddress(validacao.nomeUrl)
  const placeholderQr = documento?.qrExemplo ? trustedHtml('<div class="cert-qr cert-qr-exemplo">QR code</div>') : ''
  return html`<div class="cert">
    <h2 class="cert-titulo">${modelo.titulo || DEFAULT_CERT_TITLE}</h2>
    <p class="cert-texto">${modelo.texto || ''}</p>
    ${local ? html`<p class="cert-local">${local}.</p>` : ''}
    <div class="cert-assinatura">
      ${assinatura ? html`<img src="${assinatura}" alt="">` : ''}
      <div class="cert-linha"></div>
      <p class="cert-responsavel">${modelo.responsavel || 'Responsável pela instituição'}</p>
      ${modelo.cargoResponsavel ? html`<p class="cert-cargo">${modelo.cargoResponsavel}</p>` : ''}
    </div>
    ${modelo.rodape ? html`<p class="cert-rodape">${modelo.rodape}</p>` : ''}
    <div class="cert-validacao">
      ${qr ? trustedHtml(qr) : placeholderQr}
      <div>
        <p class="cert-rotulo">Código de validação</p>
        <p class="cert-codigo">${codigo}</p>
        <p>${validacao.texto || VALIDATION_HINT}</p>
        ${nomeUrl ? html`<p>Ou digite <b>${nomeUrl}</b> e informe o código.</p>` : ''}
      </div>
    </div>
  </div>`
}

// Estilo próprio do certificado: o cabeçalho da escola centralizado (logo do certificado e
// nome da escola), o título grande no corpo e o bloco de validação embaixo.
const CERTIFICATE_CSS = `
  .cabecalho{justify-content:center;border-bottom:none;padding-bottom:0;margin-bottom:6px}
  .escola{max-width:none;flex-direction:column;align-items:center;text-align:center}
  .logo{max-height:76px;max-width:240px}
  .doc-titulo{display:none}
  .bloco{margin-top:0}
  .cert{display:flex;flex-direction:column;align-items:center;text-align:center}
  .cert-titulo{font-family:Georgia,'Times New Roman',serif;font-size:34px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#182033;margin:6px 0 18px}
  .cert-texto{font-family:Georgia,'Times New Roman',serif;font-size:18px;line-height:1.7;max-width:820px;margin:0 auto;white-space:pre-line}
  .cert-local{margin-top:18px;font-size:14px}
  .cert-assinatura{margin-top:22px;min-width:300px;display:flex;flex-direction:column;align-items:center}
  .cert-assinatura img{max-height:64px;max-width:240px;object-fit:contain;margin-bottom:-4px}
  .cert-linha{border-top:1px solid #182033;width:300px;margin-top:4px}
  .cert-responsavel{margin:4px 0 0;font-weight:700;font-size:13px}
  .cert-cargo{margin:0;color:#596273;font-size:12px}
  .cert-rodape{margin-top:14px;color:#596273;font-size:12px;max-width:820px}
  .cert-validacao{margin-top:18px;display:flex;align-items:center;gap:14px;text-align:left;font-size:11px;color:#596273;align-self:flex-end}
  .cert-validacao p{margin:1px 0}
  .cert-qr{width:92px;height:92px;flex:none}
  .cert-qr-exemplo{border:1px dashed #8790a0;display:grid;place-items:center;font-size:10px;color:#8790a0}
  .cert-rotulo{text-transform:uppercase;letter-spacing:.06em;font-size:10px}
  .cert-codigo{font-family:'Courier New',monospace;font-size:15px;font-weight:700;color:#171a21;letter-spacing:.04em}
  main{display:flex;flex-direction:column}
  main>.bloco{flex:1;display:flex;flex-direction:column}
  .cert{flex:1;justify-content:space-evenly}
`

// Na impressão, cada folha ocupa a página inteira (A4 menos as margens do @page e uma
// folga para não sobrar uma página em branco), e o certificado se distribui nela, em vez
// de ficar na metade de cima.
const SHEET_HEIGHT_MM = { paisagem: 176, retrato: 262 }
function certificateCss(orientacao) {
  return trustedHtml(`${CERTIFICATE_CSS}
  @media print{.folha{min-height:${SHEET_HEIGHT_MM[orientacao] || SHEET_HEIGHT_MM.paisagem}mm}}`)
}

// Opções do printDocument para um ou mais certificados (uma folha por certificado). Todos
// na mesma orientação: a tela agrupa por orientação antes (certificatesByOrientation).
export function certificatePrintOptions(documentos, { displayName = '', fuso, geradoEm } = {}) {
  const list = (Array.isArray(documentos) ? documentos : [documentos]).filter(Boolean)
  const first = list[0] || {}
  const orientacao = orientationOf(first.modelo?.orientacao)
  const titulo = list.length === 1
    ? `${first.modelo?.titulo || DEFAULT_CERT_TITLE}${first.certificado?.nome ? ` — ${first.certificado.nome}` : ''}`
    : `Certificados (${list.length})`
  return {
    titulo,
    orientacao,
    escola: { nome: first.certificado?.escola || '', logoUrl: first.modelo?.logoUrl || '' },
    displayName: displayName || first.certificado?.escola || '',
    rodapeEsquerda: '',
    // Rodapé no fuso da escola (C5 do P4): o documento do servidor traz settings.timezone.
    fuso: fuso || first.fuso || undefined,
    geradoEm,
    estilo: certificateCss(orientacao),
    folhas: list.map((documento) => ({
      titulo: documento.modelo?.titulo || DEFAULT_CERT_TITLE,
      secoes: [certificateSheetHtml(documento)],
    })),
  }
}

// HTML completo (sem abrir janela), para os testes. O cabeçalho leva a escola e o logo do
// primeiro certificado: no lote da turma todos são da mesma escola.
export function certificatesHtml(documentos, options = {}) {
  return printDocumentHtml(certificatePrintOptions(documentos, options))
}

// Separa por orientação (uma janela de impressão por orientação: o @page vale para o
// documento inteiro).
export function certificatesByOrientation(documentos) {
  const groups = new Map()
  ;(documentos || []).filter(Boolean).forEach((documento) => {
    const key = orientationOf(documento.modelo?.orientacao)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(documento)
  })
  return [...groups.entries()].map(([orientacao, itens]) => ({ orientacao, documentos: itens }))
}

// Escreve na janela (a de openPrintWindow, aberta no clique) e abre a caixa de impressão.
export function printCertificates(documentos, targetWindow, options = {}) {
  const list = (Array.isArray(documentos) ? documentos : [documentos]).filter(Boolean)
  if (!list.length) return false
  return printDocument(certificatePrintOptions(list, options), targetWindow)
}

// Documento de exemplo para a prévia da Identidade visual: os campos do modelo (os do
// nível que está sendo editado, com a herança) e um aluno fictício.
export function sampleCertificateDocument({ titulo, texto, orientacao, rodape, logoUrl, assinaturaUrl, responsavel, cargoResponsavel, escola, cidade, curso, hoje } = {}) {
  const dataConclusao = isYmd(hoje) ? hoje : new Date().toISOString().slice(0, 10)
  const values = {
    nome: 'Maria Exemplo da Silva',
    curso: curso || 'Curso de exemplo',
    cargaHoraria: 800,
    dataInicio: `${dataConclusao.slice(0, 4)}-02-02`,
    dataConclusao,
    turma: '1A',
    escola: escola || '',
    cidade: cidade || '',
  }
  const modeloTexto = effectiveCertificateText(texto, values.cargaHoraria)
  return {
    certificado: {
      codigo: 'IC-0000-0000-0000',
      nome: values.nome,
      curso: values.curso,
      turma: values.turma,
      cargaHoraria: values.cargaHoraria,
      dataInicio: values.dataInicio,
      dataConclusao,
      emitidoEm: dataConclusao,
      escola: values.escola,
      cidade: values.cidade,
    },
    modelo: {
      titulo: String(titulo ?? '').trim() || DEFAULT_CERT_TITLE,
      orientacao: orientationOf(orientacao),
      texto: renderCertificateText(modeloTexto, values),
      rodape: String(rodape ?? '').trim(),
      logoUrl: String(logoUrl ?? '').trim(),
      assinaturaUrl: String(assinaturaUrl ?? '').trim(),
      responsavel: String(responsavel ?? '').trim(),
      cargoResponsavel: String(cargoResponsavel ?? '').trim(),
    },
    validacao: { codigo: 'IC-0000-0000-0000', texto: VALIDATION_HINT, nomeUrl: null },
    qr: null,
    qrExemplo: true,
    avisos: templateWarnings(modeloTexto, values),
  }
}
