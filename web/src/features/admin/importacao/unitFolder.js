// Pasta da unidade para a importação de material de fora (fase 4, AG9a / G3-L1b; D13 do
// desenho G3): o perfil de importação conferido e pronto para comparar nomes, as fontes
// (ZIP, pasta escolhida ou mapa de arquivos), a ficha da unidade e o manifesto com o
// sha256 de cada arquivo. Nenhum nome de escola aqui: tudo vem do perfil (perfis/).
import { isSystemPath, normalizeZipPath, problemMessage } from './zipReader.js'
import { bytesOf, sha256Hex } from './sha256.js'
import { extensionOf } from './zipWriter.js'
import { baseName, clip, cleanInline, codeOf, compareNames, escapeRegExp, foldName, foldWithMap, formatCount, isPlainObject, joinRelative, lookupKey, namePattern, shortPath, stemOf } from './materialText.js'
import { warn } from './unitReport.js'
import { MARKDOWN_EXTENSIONS } from './unitApostilas.js'

// Estruturas de pasta conhecidas (perfil.estrutura). Cada uma recebe a fonte e devolve (ou
// resolve, pode ser async) uma fonte com a lista { caminho, tamanho, problema, ler } pelos
// nomes de verdade; 'pasta' é a pasta como está. Um formato com os arquivos guardados por
// outro nome (por exemplo pelo sha256, com um índice dos nomes que precisa ser lido antes)
// entra aqui como outra estrutura: é código novo nesta lista (o perfil só escolhe qual),
// e o planejador já espera (await) a estrutura, sem mudar o resto do plano.
export const LAYOUTS = Object.freeze({
  pasta: (source) => source,
})

// ------------------------------------------------------------------ perfil

function stringList(profile, path, value, { required = true } = {}) {
  if (!Array.isArray(value) || (required && !value.length) || value.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new TypeError(`Perfil de importação "${profile && profile.id}" inválido: ${path} precisa ser uma lista de textos.`)
  }
  return value
}

function text(profile, path, value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`Perfil de importação "${profile && profile.id}" inválido: ${path} precisa ser um texto.`)
  return value
}

// Confere o perfil (só dados, campos do primeiro perfil) e devolve os padrões prontos.
// Lança TypeError com o campo que falta ou está errado.
export function validateProfile(profile) {
  if (!isPlainObject(profile)) throw new TypeError('Perfil de importação inválido: precisa ser um objeto.')
  text(profile, 'id', profile.id)
  text(profile, 'nome', profile.nome)
  const estrutura = profile.estrutura === undefined ? 'pasta' : profile.estrutura
  if (!Object.prototype.hasOwnProperty.call(LAYOUTS, estrutura)) {
    throw new TypeError(`Perfil de importação "${profile.id}" inválido: a estrutura "${estrutura}" não existe (${Object.keys(LAYOUTS).join(', ')}).`)
  }
  const rotulos = isPlainObject(profile.rotulos) ? profile.rotulos : {}
  ;['unidade', 'unidadeSigla', 'modulo', 'moduloPlural', 'moduloSigla', 'professor'].forEach((key) => text(profile, `rotulos.${key}`, rotulos[key]))
  const ficha = isPlainObject(profile.ficha) ? profile.ficha : null
  if (!ficha) throw new TypeError(`Perfil de importação "${profile.id}" inválido: falta a ficha.`)
  stringList(profile, 'ficha.prefixos', ficha.prefixos)
  if (!isPlainObject(ficha.campos)) throw new TypeError(`Perfil de importação "${profile.id}" inválido: ficha.campos precisa ser um objeto.`)
  Object.entries(ficha.campos).forEach(([key, list]) => stringList(profile, `ficha.campos.${key}`, list))
  stringList(profile, 'ficha.secoesObjetivo', ficha.secoesObjetivo || [], { required: false })
  stringList(profile, 'indice', profile.indice || [], { required: false })
  stringList(profile, 'manifesto', profile.manifesto || [], { required: false })
  if (!isPlainObject(profile.modulos)) throw new TypeError(`Perfil de importação "${profile.id}" inválido: falta ${'modulos'} (os prefixos das pastas de módulo).`)
  stringList(profile, 'modulos.prefixos', profile.modulos.prefixos)
  const pastas = isPlainObject(profile.pastas) ? profile.pastas : {}
  ;['imagens', 'anexos', 'simuladores', 'professor'].forEach((key) => stringList(profile, `pastas.${key}`, pastas[key] || [], { required: false }))
  stringList(profile, 'sufixosProfessor', profile.sufixosProfessor || [], { required: false })
  stringList(profile, 'sufixosVersao', profile.sufixosVersao || [], { required: false })
  stringList(profile, 'apoio', profile.apoio || [], { required: false })
  stringList(profile, 'ignorar', profile.ignorar || [], { required: false })
  ;['apostila', 'apoio'].forEach((key) => { if (rotulos[key] !== undefined) text(profile, `rotulos.${key}`, rotulos[key]) })
  const capacidades = profile.capacidades === undefined ? [] : profile.capacidades
  if (!Array.isArray(capacidades) || capacidades.some((item) => !isPlainObject(item) || !/^[A-Za-z]{1,6}$/.test(String(item.codigo || '')) || typeof item.tipo !== 'string' || !item.tipo || typeof item.rotulo !== 'string' || !item.rotulo)) {
    throw new TypeError(`Perfil de importação "${profile.id}" inválido: capacidades precisa ser uma lista com código (só letras), tipo e rótulo.`)
  }
  const moduleNameTemplate = rotulos.modeloNomeModulo === undefined ? '{sigla} {número} · {título}' : rotulos.modeloNomeModulo
  if (typeof moduleNameTemplate !== 'string' || !/\{n[uú]mero\}/.test(moduleNameTemplate)) {
    throw new TypeError(`Perfil de importação "${profile.id}" inválido: rotulos.modeloNomeModulo precisa ter {número}.`)
  }
  const prefixoChave = profile.prefixoChave === undefined ? 'Apostila' : profile.prefixoChave
  if (typeof prefixoChave !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,30}$/.test(prefixoChave)) {
    throw new TypeError(`Perfil de importação "${profile.id}" inválido: prefixoChave precisa ser uma palavra só com letras e números.`)
  }

  const folded = (list) => new Set((list || []).map(foldName).filter(Boolean))
  const fileNames = (list) => new Set((list || []).map((item) => item.normalize('NFC').toLowerCase()))
  // O mais comprido primeiro: 'situacao de aprendizagem' antes de 'sa'; 'ct' antes de 'c'.
  const longestFirst = (list) => [...list].sort((a, b) => foldName(b).length - foldName(a).length)
  const modulePrefixes = longestFirst(profile.modulos.prefixos)
  const fichaPrefixes = longestFirst(ficha.prefixos)
  return {
    profile,
    estrutura,
    rotulos,
    modulePattern: new RegExp(`^(?:${modulePrefixes.map(namePattern).join('|')})[\\s._-]*0*(\\d{1,4})(?![0-9])(?:[\\s._:\\u2013\\u2014-]+|$)`),
    fichaPattern: new RegExp(`^(?:${fichaPrefixes.map(namePattern).join('|')})(?:[\\s._-]+|$)`),
    fichaFields: Object.fromEntries(Object.entries(ficha.campos).map(([key, list]) => [key, folded(list)])),
    objectiveSections: folded(ficha.secoesObjetivo),
    indexNames: fileNames(profile.indice),
    manifestNames: fileNames(profile.manifesto),
    folders: {
      imagens: folded(pastas.imagens),
      anexos: folded(pastas.anexos),
      simuladores: folded(pastas.simuladores),
      professor: folded(pastas.professor),
    },
    professorSuffix: (profile.sufixosProfessor || []).length
      ? new RegExp(`(?:${profile.sufixosProfessor.map((item) => `[\\s._-]+${namePattern(item)}`).join('|')})$`)
      : null,
    // Fim do nome de outra versão da mesma apostila ('apostila_autocontido.html'), aplicado
    // ao nome já sem acento e com os separadores como espaço (foldName).
    versionSuffix: (profile.sufixosVersao || []).length
      ? new RegExp(`\\s(?:${profile.sufixosVersao.map(namePattern).join('|')})$`)
      : null,
    // Arquivo de apoio da equipe pelo começo ou pelo fim do nome ('RUBRICA_SA1', 'SA1 gabarito').
    supportName: (profile.apoio || []).length
      ? new RegExp(`^(?:${profile.apoio.map(namePattern).join('|')})(?:\\s|$)|\\s(?:${profile.apoio.map(namePattern).join('|')})$`)
      : null,
    ignored: folded(profile.ignorar),
    capacityTypes: [...capacidades].sort((a, b) => b.codigo.length - a.codigo.length),
    keyPrefix: prefixoChave,
    moduleNameTemplate,
    apostilaLabel: rotulos.apostila || 'Apostila',
    supportLabel: rotulos.apoio || 'Material de apoio da equipe',
    // Códigos internos (ids de módulo e nomes de arquivo), não texto de tela: vêm das siglas
    // do perfil; 'M' e 'U' só quando a sigla do perfil não tem letra nem número.
    moduleCode: codeOf(rotulos.moduloSigla, 8) || 'M',
    unitCode: codeOf(rotulos.unidadeSigla, 8) || 'U',
  }
}

// ------------------------------------------------------------------ fontes

function fileProblemFromZip(entry) {
  if (!entry.problem) return null
  return problemMessage(entry) || `O arquivo ${shortPath(entry.path)} não pôde ser lido no ZIP.`
}

// Fonte a partir de um ZIP aberto pelo openZip do zipReader.js. Os arquivos de sistema
// (__MACOSX, Thumbs.db...) ficam de fora sem aviso.
export function sourceFromZip(zip, { name = '' } = {}) {
  if (!zip || !Array.isArray(zip.files) || typeof zip.read !== 'function') throw new TypeError('sourceFromZip precisa do resultado de openZip.')
  return {
    tipo: 'zip',
    nome: String(name || ''),
    arquivos: zip.files.filter((entry) => !entry.system).map((entry) => ({
      caminho: entry.path,
      tamanho: entry.size,
      problema: fileProblemFromZip(entry),
      ler: () => zip.read(entry),
    })),
    recusados: [],
  }
}

async function readBlob(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  return new Uint8Array(await new Response(file).arrayBuffer())
}

// Fonte a partir dos arquivos de uma pasta escolhida (<input webkitdirectory> ou arrastar
// a pasta): o caminho vem de webkitRelativePath (ou relativePath/path, quando a tela o
// preenche). Caminho inseguro não derruba a pasta: o arquivo vai para os recusados.
export function sourceFromFiles(fileList, { name = '' } = {}) {
  const list = Array.from(fileList || [])
  const arquivos = []
  const recusados = []
  for (const file of list) {
    // Só o caminho relativo: o 'path' que alguns ambientes põem no File é o caminho
    // absoluto do disco e não vale aqui.
    const raw = file.webkitRelativePath || file.relativePath || file.name
    let normalized
    try {
      normalized = normalizeZipPath(raw)
    } catch (error) {
      recusados.push({ caminho: shortPath(raw), motivo: 'nome de arquivo inseguro' })
      continue
    }
    if (!normalized.path || isSystemPath(normalized.path)) continue
    arquivos.push({ caminho: normalized.path, tamanho: Number(file.size) || 0, problema: null, ler: () => readBlob(file) })
  }
  return { tipo: 'pasta', nome: String(name || ''), arquivos, recusados }
}

// Fonte a partir de um objeto { 'pasta/arquivo.md': texto ou bytes } (testes e ferramentas).
export function sourceFromMap(map, { name = '' } = {}) {
  const arquivos = []
  const recusados = []
  for (const [raw, data] of Object.entries(map || {})) {
    let normalized
    try {
      normalized = normalizeZipPath(raw)
    } catch (error) {
      recusados.push({ caminho: shortPath(raw), motivo: 'nome de arquivo inseguro' })
      continue
    }
    if (!normalized.path || normalized.isDirectory || isSystemPath(normalized.path)) continue
    const bytes = bytesOf(data)
    arquivos.push({ caminho: normalized.path, tamanho: bytes.length, problema: null, ler: async () => bytes })
  }
  return { tipo: 'mapa', nome: String(name || ''), arquivos, recusados }
}

// ------------------------------------------------------------------ manifesto da pasta

const HEX64 = /^[a-f0-9]{64}$/

function hashOf(value) {
  if (typeof value !== 'string') return null
  const clean = value.trim().toLowerCase().replace(/^sha-?256[:=-]/, '')
  return HEX64.test(clean) ? clean : null
}

function manifestPathOf(item) {
  for (const key of ['caminho', 'path', 'arquivo', 'file', 'nome', 'name', 'relpath', 'relativePath']) {
    if (typeof item[key] === 'string' && item[key].trim()) return item[key]
  }
  return null
}

function manifestHashOf(item) {
  for (const key of ['sha256', 'hash', 'sha', 'checksum', 'digest']) {
    const hash = hashOf(item[key])
    if (hash) return hash
  }
  return null
}

function entriesFromValue(value, depth = 0) {
  if (depth > 3) return null
  if (Array.isArray(value)) {
    const list = value.filter(isPlainObject).map((item) => ({ caminho: manifestPathOf(item), sha256: manifestHashOf(item) })).filter((item) => item.caminho)
    return list.length ? list : null
  }
  if (!isPlainObject(value)) return null
  const values = Object.values(value)
  if (values.length && values.every((item) => hashOf(item))) return Object.entries(value).map(([caminho, hash]) => ({ caminho, sha256: hashOf(hash) }))
  for (const key of ['arquivos', 'files', 'itens', 'items', 'entries', 'conteudo']) {
    if (value[key] !== undefined) {
      const found = entriesFromValue(value[key], depth + 1)
      if (found) return found
    }
  }
  return null
}

// Lista { caminho, sha256 } de um manifesto em JSON (lista de objetos, mapa caminho ->
// hash, ou um desses dentro de 'arquivos'/'files') ou em texto do sha256sum ('<hash>
// <caminho>' por linha). null quando o formato não é reconhecido.
export function parseFolderManifest(text) {
  const clean = String(text ?? '').replace(/^\uFEFF/, '')
  const trimmed = clean.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return entriesFromValue(JSON.parse(trimmed))
    } catch (error) {
      return null
    }
  }
  const entries = []
  for (const line of clean.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^\s*([a-fA-F0-9]{64})\s+[* ]?(.+?)\s*$/.exec(line)
    if (!match) return null
    entries.push({ caminho: match[2], sha256: match[1].toLowerCase() })
  }
  return entries.length ? entries : null
}

// Confere o manifesto da pasta (parseFolderManifest): cada arquivo listado igual, diferente
// ou faltando, e os arquivos da pasta sem hash. Nunca recusa: as diferenças viram aviso.
// files e index: a árvore do plano (index pelo lookupKey do caminho); root: a pasta comum
// tirada dos caminhos (o manifesto pode citar com ela na frente). Devolve o resumo.
export async function checkFolderManifest({ manifestFile, files, index, root, readText, tryRead, report }) {
  const result = { encontrado: true, arquivo: manifestFile.caminho, reconhecido: false, iguais: 0, diferentes: [], faltando: [], semHash: [] }
  const textValue = await readText(manifestFile)
  const entries = textValue === null ? null : parseFolderManifest(textValue)
  if (!entries) {
    warn(report, 'manifesto_ilegivel', `O manifesto "${shortPath(manifestFile.caminho)}" está num formato que o IClass não reconhece; os arquivos não foram conferidos.`, { caminho: manifestFile.caminho })
  } else {
    result.reconhecido = true
    const listedKeys = new Set()
    const rootParts = root ? lookupKey(root).split('/') : []
    const rootPrefixes = rootParts.map((part, position) => `${rootParts.slice(position).join('/')}/`)
    for (const entry of entries) {
      const target = joinRelative('', String(entry.caminho).replace(/^\.\//, ''))
      const key = target === null ? null : lookupKey(target)
      // O manifesto pode citar os caminhos com a pasta da unidade na frente (inteira, como
      // 'Pacote/RDX/SA1/x', ou só o fim, como 'RDX/SA1/x').
      const file = key && (index.get(key) || rootPrefixes.map((prefix) => (key.startsWith(prefix) ? index.get(key.slice(prefix.length)) : null)).find(Boolean))
      if (!file) { result.faltando.push(shortPath(entry.caminho)); continue }
      // O mesmo arquivo citado duas vezes (com e sem a pasta da unidade na frente) conta uma.
      if (listedKeys.has(file)) continue
      listedKeys.add(file)
      if (!entry.sha256) { result.semHash.push(file.caminho); continue }
      const data = await tryRead(file)
      if (!data) continue
      if ((await sha256Hex(data)) === entry.sha256) result.iguais += 1
      else result.diferentes.push(file.caminho)
    }
    files.forEach((file) => {
      if (file !== manifestFile && !listedKeys.has(file)) result.semHash.push(file.caminho)
    })
    const { diferentes, faltando, semHash } = result
    const some = (list) => `${list.slice(0, 5).map((item) => `"${shortPath(item)}"`).join(', ')}${list.length > 5 ? '…' : ''}`
    if (diferentes.length) warn(report, 'manifesto_diferente', `Diferentes do manifesto (podem ter sido alterados depois de prontos), ${formatCount(diferentes.length)} no total: ${some(diferentes)}.`)
    if (faltando.length) warn(report, 'manifesto_faltando', `Citados no manifesto e que não estão na pasta, ${formatCount(faltando.length)} no total: ${some(faltando)}.`)
    if (semHash.length) warn(report, 'manifesto_sem_hash', `Arquivos da pasta que o manifesto não cita (sem conferência): ${formatCount(semHash.length)}.`, { nivel: 'info' })
  }
  return result
}

// ------------------------------------------------------------------ ficha

// Campo da ficha pelo nome (sem acento, sem 'nº'/'n°', sem dois-pontos).
function foldLabel(value) {
  return foldName(cleanInline(value).replace(/n[º°o]\.?\s/gi, 'n ').replace(/[ºª°:()]/g, ' '))
}

// Linha de tabela: as células sem as barras das pontas (a barra escapada '\|' fica no
// texto); null quando a linha não é de tabela.
function tableCells(line) {
  const match = /^\s*\|(.*)\|\s*$/.exec(line)
  return match ? match[1].split(/(?<!\\)\|/).map((cell) => cell.trim()) : null
}

// Título '#' do Markdown ('## Objetivo ##'): { level, text }, ou null. Sem RegExp com
// '(.+?)[ \t]*#*[ \t]*$', que leva tempo cúbico numa linha com milhares de espaços.
function atxHeading(line) {
  const match = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line)
  if (!match) return null
  let text = match[2].trimEnd()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end -= 1
  if (end < text.length && (end === 0 || text[end - 1] === ' ' || text[end - 1] === '\t')) text = text.slice(0, end).trimEnd()
  return text ? { level: match[1].length, text } : null
}

// Linha separadora do cabeçalho de uma tabela ('| :---- | :---: |').
function isSeparatorRow(cells) {
  return !!cells && cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.replace(/\s+/g, '')))
}

// Linha só em negrito ('**Capacidades técnicas: 13**', '__Objetivo__'): o texto de dentro,
// ou null. '**a** e **b**' não é linha só em negrito.
function boldOnlyText(line) {
  const match = /^\s*(\*\*|__)(?![\s*_])(.+?)(?<![\s\\])\1\s*$/.exec(line)
  if (!match || match[2].includes(match[1])) return null
  return cleanInline(match[2]) || null
}

// Marcadores de item aceitos antes do código de uma capacidade: os do Markdown ('-', '*',
// '+', '1.', '1)'), os que vêm de documento colado ('•', '◦', '▪', '·', '–', '—') e a
// célula de tabela; entre o código e o texto, '—', '–', '-', ':', '.' ou a próxima célula.
// Sem marcador, o separador é obrigatório: 'CT1 e CT2 são avaliadas juntas.' é prosa.
// Nenhum '\s*' fica encostado em outro antes do código: uma linha com milhares de espaços
// não pode custar tempo quadrático (o navegador travaria).
const CAPACITY_BULLET = '((?:[-*+]|\\d+[.)])\\s+|[\\u2022\\u25e6\\u25aa\\u00b7\\u2013\\u2014]\\s*|\\|\\s*)?'
const CAPACITY_SEPARATOR = '[|:.\\u2013\\u2014-]'
const CAPACITY_MARK = '(?:\\*\\*|__|`)'

// O código de uma capacidade do perfil ('CT1', 'K1.3', 'EF09MA01'), como padrão de RegExp.
function capacityCodePattern(capacityTypes) {
  return `(?:${capacityTypes.map((item) => escapeRegExp(item.codigo)).join('|')})\\s?\\d(?:[0-9A-Za-z]{0,8}\\d)?(?:\\.\\d{1,3})*`
}

// Sigla escrita no campo 'Sigla' da ficha: um código sem espaço ('RDX', 'INF-101'), ou o
// primeiro pedaço quando o resto é uma explicação ('RDX (Redes)', 'RDX - Redes').
// Uma palavra só de letras com minúsculas ('Conhecimento', 'Descrição') é rótulo de
// coluna ou palavra comum, não sigla: fica de fora (com o aviso ficha_sigla_invalida).
function siglaFromField(value) {
  const clean = cleanInline(value)
  const match = /^([\p{L}\p{N}][\p{L}\p{N}._/-]{0,23})(?:$|\s+[(\u2013\u2014-])/u.exec(clean)
  if (!match || (/^\p{L}+$/u.test(match[1]) && /\p{Ll}/u.test(match[1]))) return null
  return codeOf(match[1], 16) || null
}

// Sigla num título do topo da ficha no formato 'Nome - SIGLA' (ou '–', '—', ou 'Nome
// (SIGLA)'): a SIGLA é uma palavra só, em maiúsculas, com letras e números, e pelo menos
// duas letras; versão ('V2', 'REV3') não é sigla ('**FICHA DA UNIDADE - V2**').
function siglaFromTitle(value) {
  const clean = cleanInline(value)
  const match = /^(.*\p{L}.*?)\s+[\u2013\u2014-]\s+(\p{Lu}[\p{Lu}\p{N}]{1,15})$/u.exec(clean)
    || /^(.*\p{L}.*?)\s*\((\p{Lu}[\p{Lu}\p{N}]{1,15})\)$/u.exec(clean)
  if (!match) return null
  const sigla = match[2]
  if ((sigla.match(/\p{L}/gu) || []).length < 2 || /^(?:V|VER|REV)\d/u.test(sigla)) return null
  return codeOf(sigla, 16) || null
}

// Lê a ficha da unidade (Markdown):
// - campos: tabela '| Campo | Valor |' (também quando o primeiro par está no cabeçalho
//   da tabela, como '| Curso | Técnico... |' + '| :--- | :--- |'), linhas 'Campo: valor'
//   e o cabeçalho '---' do topo. O cabeçalho de uma tabela só conta quando alguma linha
//   dela também é campo da ficha (tabela de campos): '| Código | Conhecimento |' é o
//   cabeçalho da lista de conhecimentos, não um campo. A sigla nunca vem de cabeçalho
//   de tabela. Rótulo composto com '/' ('Turma / Turno' com 'X / Tarde'): cada parte vai
//   para o seu campo quando o perfil tem todas e o valor tem o mesmo número de partes;
//   senão, o valor inteiro fica no primeiro campo que o perfil tem.
// - seções: título '#', tabela de uma coluna só com o cabeçalho ('| OBJETIVO |' +
//   '| :---- |') e linha só em negrito ('**Objetivo**'). O objetivo é o texto da seção com
//   um dos títulos do perfil (secoesObjetivo), até o título seguinte: '#' do mesmo nível
//   ou acima (ou qualquer '#', quando a seção abriu sem '#'), tabela-título, ou linha só
//   em negrito depois de algum texto do objetivo.
// - capacidades e conhecimentos: linhas que começam pelo código de um tipo do perfil
//   seguido de número ('CT1', 'K1.3', e o código com letras no meio, que começa e termina
//   em número, como 'EF09MA01' com o código 'EF'), em lista (marcadores do Markdown ou
//   '•', '◦', '▪', '·', '–', '—', lista numerada) ou tabela; o texto precisa ter alguma
//   letra (a linha '| K1 | 3 | 5 |' de uma tabela de contagem não é conhecimento). Vale
//   a primeira vez que o código aparece. 'K1.2' fica com pai 'K1' (nivel 2) quando o K1
//   está na ficha.
// - sigla, nesta ordem: o campo 'Sigla' (ou outro nome do perfil), o nome do arquivo
//   (opções.nomeArquivo, pelos prefixos de ficha do perfil: 'FICHA_UC_RDX.md' dá RDX) e
//   um título do topo no formato 'Nome - SIGLA'. Sem nenhum deles, sigla null e aviso:
//   nada é inventado aqui.
// Devolve { fields, objective, capacidades, titulo, sigla, siglaOrigem, avisos }.
export function parseFicha(markdown, prepared, { nomeArquivo = '' } = {}) {
  const fields = {}
  const avisos = []
  const fichaFields = prepared.fichaFields || {}
  const objectiveSections = prepared.objectiveSections || new Set()
  const capacityTypes = prepared.capacityTypes || []
  const fieldsOf = (key) => Object.entries(fichaFields).filter(([, names]) => names.has(key)).map(([field]) => field)
  const put = (list, value, { semSigla }) => {
    list.forEach((field) => {
      if (semSigla && field === 'sigla') return
      if (fields[field] === undefined) fields[field] = value
    })
  }
  const take = (label, value, { semSigla = false } = {}) => {
    const key = foldLabel(label)
    const clean = cleanInline(value)
    if (!key || !clean) return
    const direct = fieldsOf(key)
    if (direct.length) { put(direct, clean, { semSigla }); return }
    const parts = cleanInline(label).split('/').map(foldLabel)
    if (parts.length < 2 || parts.some((part) => !part)) return
    const known = parts.map(fieldsOf)
    if (!known.some((list) => list.length)) return
    const values = clean.split('/').map((item) => item.trim())
    if (values.length === parts.length && values.every(Boolean) && known.every((list) => list.length)) {
      known.forEach((list, position) => put(list, values[position], { semSigla }))
    } else {
      put(known.find((list) => list.length), clean, { semSigla })
    }
  }
  const lines = String(markdown || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  let start = 0
  if (lines[0] && lines[0].trim() === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) {
      lines.slice(1, end).forEach((line) => {
        const match = /^\s*([^:#]+):\s*(.*)$/.exec(line)
        if (match) take(match[1], match[2].replace(/^["']|["']$/g, ''))
      })
      start = end + 1
    }
  }

  // Linha de capacidade: [1] o marcador, [2] o código, [3] o separador, [4] o texto.
  const capacityLine = capacityTypes.length
    ? new RegExp(`^\\s*${CAPACITY_BULLET}(?:${CAPACITY_MARK}\\s*)?(${capacityCodePattern(capacityTypes)})\\b\\s*${CAPACITY_MARK}?\\s*(${CAPACITY_SEPARATOR}\\s*)?${CAPACITY_MARK}?\\s*(.*)$`, 'i')
    : null
  // Célula que é só o código de uma capacidade ('K1', '**CT2**'): a tabela dela é de
  // capacidades ou de contagem, nunca de campos.
  const codeCell = capacityTypes.length
    ? new RegExp(`^${CAPACITY_MARK}?\\s*${capacityCodePattern(capacityTypes)}\\s*${CAPACITY_MARK}?$`, 'i')
    : null

  // Primeira passada: o que é cada linha (código, título, tabela) e quais tabelas são de
  // campos ou de capacidades, para saber de quais linhas os campos podem sair.
  const kinds = new Array(lines.length).fill('texto')
  const cellsAt = new Array(lines.length).fill(null)
  const tableOf = new Array(lines.length).fill(-1)
  const tables = []
  let fenceMark = null
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (!fenceMark) fenceMark = fenceMatch[1][0]
      else if (fenceMatch[1][0] === fenceMark) fenceMark = null
      kinds[index] = 'codigo'
      continue
    }
    if (fenceMark) { kinds[index] = 'codigo'; continue }
    const cells = tableCells(line)
    if (!cells) continue
    cellsAt[index] = cells
    if (index > start && tableOf[index - 1] >= 0) {
      tableOf[index] = tableOf[index - 1]
      kinds[index] = isSeparatorRow(cells) && tables[tableOf[index]].separador === index ? 'separador' : 'linha'
      continue
    }
    const next = index + 1 < lines.length ? tableCells(lines[index + 1]) : null
    const table = { inicio: index, cabecalho: null, separador: null, campos: false, capacidades: false }
    tables.push(table)
    tableOf[index] = tables.length - 1
    // Título em tabela: uma célula com texto e as outras vazias (a célula de título mesclada
    // que o editor de texto exporta como '| TÍTULO | |'), com a linha separadora embaixo ou
    // sozinha numa linha ('| OBJETIVO OFICIAL DA UC |' sem tabela em volta).
    const titleCells = Boolean(cells[0]) && cells.slice(1).every((cell) => !cell)
    if (isSeparatorRow(next)) {
      table.cabecalho = index
      table.separador = index + 1
      kinds[index] = titleCells ? 'titulo-tabela' : 'cabecalho'
    } else {
      kinds[index] = titleCells && cells.length === 1 && !next ? 'titulo-tabela' : 'linha'
    }
  }
  for (let index = start; index < lines.length; index += 1) {
    if (kinds[index] !== 'linha' && kinds[index] !== 'cabecalho') continue
    const table = tables[tableOf[index]]
    if (codeCell && codeCell.test(cellsAt[index][0])) table.capacidades = true
    else if (kinds[index] === 'linha' && cellsAt[index].length >= 2 && fieldsOf(foldLabel(cellsAt[index][0])).length) table.campos = true
  }

  let objective = null
  let inObjective = false
  let objectiveLevel = 0
  let titulo = ''
  let primeiroTitulo = ''
  let tituloSigla = null
  let topo = true
  const capacidades = []
  const seen = new Set()
  // Título de seção: level 1 a 6 para '#'; 0 para a tabela-título e a linha só em negrito.
  const sectionTitle = (textValue, level, { negrito = false } = {}) => {
    if (inObjective) {
      const closes = level > 0 ? (objectiveLevel === 0 || level <= objectiveLevel) : (!negrito || objective.length > 0)
      if (closes) inObjective = false
    }
    if (objective === null && objectiveSections.has(foldLabel(textValue))) {
      inObjective = true
      objectiveLevel = level
      objective = []
    }
  }
  const topTitle = (textValue) => {
    if (!topo) return
    if (!titulo) titulo = cleanInline(textValue)
    if (!tituloSigla) tituloSigla = siglaFromTitle(textValue)
  }
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    const kind = kinds[index]
    if (kind === 'codigo' || kind === 'separador') continue
    if (kind === 'titulo-tabela') {
      topo = false
      sectionTitle(cellsAt[index][0], 0)
      continue
    }
    const heading = kind === 'texto' ? atxHeading(line) : null
    if (heading) {
      if (!primeiroTitulo && heading.level <= 2) primeiroTitulo = cleanInline(heading.text)
      topTitle(heading.text)
      sectionTitle(heading.text, heading.level)
      continue
    }
    let capacity = false
    if (capacityLine) {
      const match = capacityLine.exec(line)
      // Sem marcador nem separador ('CT1 e CT2 são avaliadas juntas.'), é prosa.
      if (match && (match[1] || match[3])) {
        const codigo = match[2].replace(/\s/g, '').toUpperCase()
        const type = capacityTypes.find((item) => codigo.startsWith(item.codigo.toUpperCase()) && /^\d/.test(codigo.slice(item.codigo.length)))
        // '**CT1 — texto**': o negrito que abriu antes do código fecha no fim do texto.
        let rest = match[4].replace(/\|\s*$/, '')
        if ((rest.match(/\*\*/g) || []).length % 2 === 1) rest = rest.replace(/\*\*\s*$/, '')
        const descricao = clip(cleanInline(rest.replace(/\s*(?<!\\)\|\s*/g, ' · ')), 500)
        capacity = Boolean(type && descricao && /\p{L}/u.test(descricao))
        if (capacity && !seen.has(codigo)) {
          seen.add(codigo)
          capacidades.push({ codigo, tipo: type.tipo, descricao })
        }
      }
    }
    if (capacity) { topo = false; continue }
    const bold = kind === 'texto' ? boldOnlyText(line) : null
    if (bold) {
      topTitle(bold)
      sectionTitle(bold, 0, { negrito: true })
      continue
    }
    if (kind === 'cabecalho' || kind === 'linha') {
      topo = false
      const cells = cellsAt[index]
      const table = tables[tableOf[index]]
      // Campos só de tabela de campos: a de capacidades ou de contagem pode ter o cabeçalho
      // no corpo ('| Código | Conhecimento |' sem a linha separadora, ou depois de uma
      // linha de título), e ele não é campo.
      if (cells.length >= 2 && !table.capacidades && (kind === 'linha' || table.campos)) take(cells[0], cells.slice(1).join(' | '), { semSigla: kind === 'cabecalho' })
    } else if (line.trim()) {
      topo = false
      // O rótulo começa sem espaço: com '\s*' na frente, uma linha de milhares de espaços
      // custaria tempo quadrático.
      const pair = /^\s*(?:[-*+]\s+|[\u2022\u25e6\u25aa\u00b7]\s*)?(?:\*\*|__)?([^\s:*_|#][^:*_|#]{1,59}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.+)$/.exec(line)
      // '**Objetivo:** texto' na mesma linha abre o objetivo com o texto dela.
      if (pair && objective === null && objectiveSections.has(foldLabel(pair[1]))) {
        sectionTitle(pair[1], 0)
        const first = cleanInline(pair[2])
        if (first) objective.push(first)
        continue
      }
      if (pair) take(pair[1], pair[2])
    }
    // O objetivo é o texto da seção, sem as linhas de capacidade que vierem dentro dela (a
    // linha de uma tabela de uma coluna entra sem as barras).
    if (inObjective) {
      const cells = cellsAt[index]
      const raw = cells ? cells.join(' ') : line
      const clean = cleanInline(raw.replace(/^\s*(?:[-*+>]|[\u2022\u25e6\u25aa\u00b7]|\d+[.)])\s+/, ''))
      if (clean) objective.push(clean)
    }
  }

  // Hierarquia: 'K1.2' é filho do 'K1' (o ancestral mais próximo que está na ficha).
  const byCode = new Map(capacidades.map((item) => [item.codigo, item]))
  capacidades.forEach((item) => {
    const parts = item.codigo.split('.')
    item.nivel = parts.length
    for (let size = parts.length - 1; size >= 1; size -= 1) {
      const parent = byCode.get(parts.slice(0, size).join('.'))
      if (parent && parent.tipo === item.tipo) { item.pai = parent.codigo; break }
    }
  })

  // Sigla: campo explícito, nome do arquivo, título do topo; nunca o cabeçalho de tabela.
  let sigla = null
  let siglaOrigem = null
  if (fields.sigla !== undefined) {
    sigla = siglaFromField(fields.sigla)
    if (sigla) {
      siglaOrigem = 'campo'
      fields.sigla = sigla
    } else {
      avisos.push({ codigo: 'ficha_sigla_invalida', mensagem: `O campo da sigla na ficha ("${clip(fields.sigla, 40)}") não parece uma sigla (uma palavra só, como RDX ou INF-101) e não foi usado.` })
      delete fields.sigla
    }
  }
  if (!sigla && nomeArquivo && prepared.profile && prepared.fichaPattern) {
    const found = fichaNameMatcher(prepared)(nomeArquivo)
    if (found && found.sigla) { sigla = found.sigla; siglaOrigem = 'arquivo' }
  }
  if (!sigla && tituloSigla) { sigla = tituloSigla; siglaOrigem = 'titulo' }
  if (!sigla) avisos.push({ codigo: 'ficha_sem_sigla', mensagem: 'A ficha não traz a sigla: nem no campo da sigla, nem no nome do arquivo, nem num título do topo no formato "Nome - SIGLA".' })

  return {
    fields,
    objective: objective && objective.length ? objective.join(' ') : '',
    capacidades,
    titulo: primeiroTitulo || titulo,
    sigla,
    siglaOrigem,
    avisos,
  }
}

// Nome de ficha (Markdown ou texto com um dos prefixos do perfil): devolve a função que,
// para um nome de arquivo, dá a sigla do resto do nome, o tamanho do prefixo que casou (o
// mais comprido é o mais específico) e se ele é genérico (começo de outro prefixo do
// perfil, como 'FICHA' de 'FICHA_UC'); null quando não é nome de ficha.
export function fichaNameMatcher(prepared) {
  const prefixes = prepared.profile.ficha.prefixos.map((item) => ({
    folded: foldName(item),
    pattern: new RegExp(`^${namePattern(item)}(?:[\\s._-]+|$)`),
  }))
  return (name) => {
    const ext = extensionOf(name)
    if (!MARKDOWN_EXTENSIONS.has(ext) && ext !== '.txt') return null
    const { folded, original, map } = foldWithMap(stemOf(name))
    const match = prepared.fichaPattern.exec(folded)
    if (!match) return null
    const prefix = prefixes.filter((item) => item.pattern.test(folded)).sort((a, b) => b.folded.length - a.folded.length)[0]
    const used = prefix ? prefix.folded : ''
    return {
      sigla: codeOf(original.slice(map[match[0].length]), 16),
      especificidade: used.length,
      generico: prefixes.some((item) => item.folded !== used && item.folded.startsWith(`${used} `)),
    }
  }
}

// A ficha da unidade entre os arquivos da raiz. Vale a do prefixo mais específico do perfil
// ('FICHA_UC_RED.md' ganha de 'FICHA_AVALIACAO.md', que só casa com o prefixo genérico
// 'FICHA'), depois a que tem mais campos reconhecidos, depois a que traz a sigla no nome,
// depois a ordem dos nomes. Uma candidata só pelo prefixo genérico e sem nenhum campo
// reconhecido não é a ficha (é uma ficha de exercício, de leitura...). As que não valeram
// seguem como arquivos soltos, com aviso. Devolve { file, sigla, data } ou null.
export async function chooseFicha({ rootFiles, fichaNameOf, readText, prepared, report }) {
  const candidates = []
  for (const file of rootFiles) {
    const found = fichaNameOf(baseName(file.caminho))
    if (!found) continue
    const textValue = await readText(file)
    const data = textValue !== null ? parseFicha(textValue, prepared, { nomeArquivo: baseName(file.caminho) }) : null
    const campos = data ? Object.keys(data.fields).length + (data.objective ? 1 : 0) + (data.capacidades.length ? 1 : 0) : 0
    // A sigla da ficha (parseFicha: campo, nome do arquivo, título do topo); sem ler o
    // texto, só a do nome.
    candidates.push({ file, ...found, sigla: data ? data.sigla || '' : found.sigla, data, campos })
  }
  candidates.sort((a, b) => (b.especificidade - a.especificidade) || (b.campos - a.campos) || (!!b.sigla - !!a.sigla) || compareNames(a.file.caminho, b.file.caminho))
  const ficha = candidates.find((item) => item.campos > 0 || !item.generico) || null
  const others = candidates.filter((item) => item !== ficha).map((item) => `"${shortPath(item.file.caminho)}"`).join(', ')
  if (ficha && ficha.data) {
    ficha.data.avisos.forEach((item) => {
      const mensagem = item.codigo === 'ficha_sem_sigla' ? `${item.mensagem} A importação usou o nome da pasta no lugar; confira a sigla depois.` : item.mensagem
      warn(report, item.codigo, mensagem, { caminho: ficha.file.caminho })
    })
  }
  if (ficha && ficha.campos === 0) {
    warn(report, 'ficha_sem_campos', `A ficha "${shortPath(ficha.file.caminho)}" não tem nenhum campo que o IClass reconheça (${prepared.rotulos.unidade}, carga horária, docente...); só a sigla veio do nome do arquivo. Confira o nome e a carga horária depois da importação.`, { caminho: ficha.file.caminho })
  }
  if (others) {
    warn(report, 'ficha_repetida', ficha
      ? `Há mais de um arquivo com nome de ficha; valeu "${shortPath(ficha.file.caminho)}". Seguem como arquivo solto da pasta: ${others}.`
      : `Com nome de ficha, mas sem nenhum campo de ficha (não valeram como ficha e seguem como arquivo solto da pasta): ${others}.`,
    { nivel: ficha ? 'info' : 'aviso' })
  }
  return ficha
}

// Primeiro número inteiro de um texto ('40 h' -> 40).
export function firstInteger(value) {
  const match = /\d{1,6}/.exec(String(value ?? ''))
  return match ? Number(match[0]) : null
}

// Pasta da unidade dentro da fonte: a pasta comum a todos os arquivos, descendo enquanto
// tudo estiver dentro de uma pasta só (o ZIP feito pelo "Enviar para > Pasta compactada", a
// própria pasta escolhida e o ZIP com a pasta dentro de outra, como 'Pacote/RDX/...').
// stopAt: pasta que já é parte da unidade (pasta de módulo): a descida para antes dela.
// softStopAt: pasta com nome de papel (imagens, anexos, professor...): a descida passa por
// ela, porque a pasta escolhida pode se chamar 'Materiais' ou 'Arquivos' e ter a unidade
// dentro. isUnitRoot(caminho): a pasta tem a ficha ou pastas de módulo logo dentro. Vale a
// pasta mais funda do caminho que tem cara de unidade; sem nenhuma, a primeira pasta com
// nome de papel (como antes: 'U/imagens/...' fica em 'U'). Devolve o caminho ('' quando os
// arquivos já estão no topo).
export function commonRoot(files, { stopAt = () => false, softStopAt = () => false, isUnitRoot = () => false, maxDepth = 8 } = {}) {
  if (!files.length) return ''
  const chain = ['']
  let prefix = ''
  let firstSoft = null
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const start = prefix ? prefix.length + 1 : 0
    const first = files[0].caminho.slice(start).split('/')
    if (first.length < 2) break
    const candidate = first[0]
    const path = prefix ? `${prefix}/${candidate}` : candidate
    if (!files.every((file) => file.caminho.startsWith(`${path}/`)) || stopAt(candidate)) break
    if (firstSoft === null && softStopAt(candidate)) firstSoft = prefix
    prefix = path
    chain.push(prefix)
  }
  for (let position = chain.length - 1; position >= 0; position -= 1) {
    if (isUnitRoot(chain[position])) return chain[position]
  }
  return firstSoft !== null ? firstSoft : prefix
}

// ------------------------------------------------------------------ papéis dos arquivos

// Papel de cada arquivo pelas pastas do caminho e pelo nome, com o perfil pronto
// (validateProfile): professor (pasta ou sufixo do professor, ou arquivo de apoio da
// equipe), simulador, imagens, anexo ou livre; e o nome do grupo de versões de uma
// apostila ('apostila_autocontido' fica junto de 'apostila').
export function fileRoles(prepared) {
  const folderRole = (segment) => {
    const name = foldName(segment)
    for (const role of ['professor', 'simuladores', 'imagens', 'anexos']) if (prepared.folders[role].has(name)) return role
    return null
  }
  const isProfessorName = (name) => !!prepared.professorSuffix && prepared.professorSuffix.test(foldWithMap(stemOf(name)).folded)
  const withoutProfessorSuffix = (stem) => {
    if (!prepared.professorSuffix) return stem
    const { original, folded, map } = foldWithMap(stem)
    const match = prepared.professorSuffix.exec(folded)
    return match ? original.slice(0, map[match.index]) : stem
  }
  // Nome do grupo de versões: sem acento, sem separador e sem os sufixos de versão do perfil.
  const versionStem = (stem) => {
    let folded = foldName(stem)
    while (prepared.versionSuffix && prepared.versionSuffix.test(folded)) folded = folded.replace(prepared.versionSuffix, '').trim()
    return folded
  }
  const isSupportName = (name) => !!prepared.supportName && prepared.supportName.test(versionStem(stemOf(name)))
  // parts: o caminho relativo à pasta do módulo (ou à raiz); prefix: a pasta do módulo,
  // para o nome do grupo do simulador (a subpasta dele ou o próprio arquivo).
  const roleOfPath = (parts, prefix) => {
    const roles = parts.slice(0, -1).map(folderRole)
    const last = parts[parts.length - 1]
    if (roles.includes('professor') || isProfessorName(last)) return { role: 'professor' }
    const simIndex = roles.indexOf('simuladores')
    if (simIndex >= 0) {
      const groupParts = parts.length - 1 > simIndex + 1 ? parts.slice(0, simIndex + 2) : parts
      return { role: 'simulador', grupo: [prefix, ...groupParts].filter(Boolean).join('/') }
    }
    if (isSupportName(last)) return { role: 'professor', apoio: true }
    if (roles.includes('imagens')) return { role: 'imagens' }
    if (roles.includes('anexos')) return { role: 'anexo' }
    return { role: 'livre' }
  }
  return { folderRole, isProfessorName, isSupportName, withoutProfessorSuffix, versionStem, roleOfPath }
}
