// Pasta da unidade para a importação de material de fora (fase 4, AG9a / G3-L1b; D13 do
// desenho G3): o perfil de importação conferido e pronto para comparar nomes, as fontes
// (ZIP, pasta escolhida ou mapa de arquivos), a ficha da unidade e o manifesto com o
// sha256 de cada arquivo. Nenhum nome de escola aqui: tudo vem do perfil (perfis/).
import { isSystemPath, normalizeZipPath, problemMessage } from './zipReader.js'
import { bytesOf, sha256Hex } from './sha256.js'
import { extensionOf } from './zipWriter.js'
import { baseName, clip, cleanInline, codeOf, compareNames, escapeRegExp, firstHeading, foldName, foldWithMap, formatCount, isPlainObject, joinRelative, lookupKey, namePattern, shortPath, stemOf } from './materialText.js'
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

// Lê a ficha: campos da tabela '| Campo | Valor |', de linhas 'Campo: valor' e do
// cabeçalho '---' do topo; o objetivo (seção com um dos títulos do perfil); as
// capacidades e conhecimentos (código do perfil seguido de número, em lista ou tabela:
// 'CT1', 'K1.3' e também o código com letras no meio, que começa e termina em número,
// como 'EF09MA01' com o código 'EF').
export function parseFicha(markdown, prepared) {
  const fields = {}
  const take = (label, value) => {
    const key = foldLabel(label)
    const clean = cleanInline(value)
    if (!key || !clean) return
    for (const [field, names] of Object.entries(prepared.fichaFields)) {
      if (names.has(key) && fields[field] === undefined) fields[field] = clean
    }
  }
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n')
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
  let objective = null
  let inObjective = false
  let objectiveLevel = 0
  let fence = false
  const capacidades = []
  const seen = new Set()
  const capacityLine = prepared.capacityTypes.length
    ? new RegExp(`^\\s*(?:[-*+]\\s+|\\d+[.)]\\s+|\\|\\s*)?(?:\\*\\*|__|\`)?\\s*((?:${prepared.capacityTypes.map((item) => escapeRegExp(item.codigo)).join('|')})\\s?\\d(?:[0-9A-Za-z]{0,8}\\d)?(?:\\.\\d{1,3})*)\\b\\s*(?:\\*\\*|__|\`)?\\s*(?:[|:\\u2013\\u2014-]\\s*)?(.*)$`, 'i')
    : null
  for (const line of lines.slice(start)) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) { fence = !fence; continue }
    if (fence) continue
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line)
    if (heading) {
      const level = heading[1].length
      if (inObjective && level <= objectiveLevel) inObjective = false
      if (objective === null && prepared.objectiveSections.has(foldLabel(heading[2]))) {
        inObjective = true
        objectiveLevel = level
        objective = []
      }
      continue
    }
    const row = /^\s*\|(.+)\|\s*$/.exec(line)
    if (row) {
      const cells = row[1].split('|').map((cell) => cell.trim())
      if (cells.length >= 2 && !/^[\s:-]+$/.test(cells[0])) take(cells[0], cells.slice(1).join(' | '))
    } else {
      const pair = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?([^:*_|#]{2,60}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.+)$/.exec(line)
      if (pair) take(pair[1], pair[2])
    }
    let capacity = false
    if (capacityLine) {
      const match = capacityLine.exec(line)
      if (match) {
        const codigo = match[1].replace(/\s/g, '').toUpperCase()
        const type = prepared.capacityTypes.find((item) => codigo.startsWith(item.codigo.toUpperCase()) && /^\d/.test(codigo.slice(item.codigo.length)))
        const descricao = clip(cleanInline(match[2].replace(/\|\s*$/, '').replace(/\s*\|\s*/g, ' · ')), 500)
        capacity = Boolean(type && descricao)
        if (capacity && !seen.has(codigo)) {
          seen.add(codigo)
          capacidades.push({ codigo, tipo: type.tipo, descricao })
        }
      }
    }
    // O objetivo é o texto da seção, sem as linhas de capacidade que vierem dentro dela.
    if (inObjective && !capacity) {
      const clean = cleanInline(line.replace(/^\s*(?:[-*+>]|\d+[.)])\s+/, ''))
      if (clean && !/^\|?[\s:|-]+\|?$/.test(line)) objective.push(clean)
    }
  }
  return { fields, objective: objective && objective.length ? objective.join(' ') : '', capacidades, titulo: firstHeading(markdown) }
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
    const data = textValue !== null ? parseFicha(textValue, prepared) : null
    const campos = data ? Object.keys(data.fields).length + (data.objective ? 1 : 0) + (data.capacidades.length ? 1 : 0) : 0
    candidates.push({ file, ...found, data, campos })
  }
  candidates.sort((a, b) => (b.especificidade - a.especificidade) || (b.campos - a.campos) || (!!b.sigla - !!a.sigla) || compareNames(a.file.caminho, b.file.caminho))
  const ficha = candidates.find((item) => item.campos > 0 || !item.generico) || null
  const others = candidates.filter((item) => item !== ficha).map((item) => `"${shortPath(item.file.caminho)}"`).join(', ')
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
