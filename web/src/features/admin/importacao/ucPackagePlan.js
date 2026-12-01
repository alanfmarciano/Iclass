// Plano do pacote de unidade (fase 4, AG9a / G3-L1b; D13 a D16 do desenho G3; contrato
// C-G3-8: nenhum formato novo, o navegador monta um iclass-curso v1 e o servidor confere
// tudo ou nada pelas rotas que já existem).
//
// Recebe a pasta de uma unidade (escolhida como pasta ou como ZIP, lida pelo zipReader.js)
// e um PERFIL DE IMPORTAÇÃO (perfis/, só dados: nomes da ficha, padrão das pastas de
// módulo, pastas de imagens, anexos e simuladores, versão do professor, tipos de
// capacidades e rótulos). Devolve o manifesto iclass-curso v1 (sem a lista de arquivos,
// que o buildCoursePackageZip do zipWriter.js calcula), os arquivos do pacote e o
// relatório do que entrou e do que ficou de fora. Este arquivo não conhece nenhuma escola:
// todo nome de pasta, rótulo e tipo vem do perfil.
//
// Mapeamento (D15):
// - a unidade (a pasta) vira uma disciplina do curso: id = sigla, nome, carga horária e
//   docente da ficha, módulos = os módulos criados; o objetivo vira a descrição do curso;
// - cada pasta de módulo (no primeiro perfil, uma Situação de Aprendizagem: 'SA1', 'SA01',
//   'sa-1', 'SA1_Titulo') vira um módulo; cada apostila dela (várias versões da mesma
//   apostila contam uma vez, unitApostilas.js) vira uma unidade com uma chave de apostila
//   nova a cada montagem (etiquetaChave), para o servidor não precisar renomear: ele não
//   reescreve os links '?unidade=' (unitHref) de uma apostila para outra;
// - a apostila em Markdown entra direto, com os caminhos relativos reescritos (imagens
//   para midia/imagens, anexos para /uploads, outra apostila do pacote para o leitor);
//   apostila só em HTML passa pelo conversor (opção convertHtml; o padrão é o
//   materialConverter.js, que tira script, estilo, iframe e eventos e extrai as imagens
//   embutidas); se a conversão falhar ou estiver desligada (convertHtml: null, ou fora do
//   navegador, sem DOMParser), ela vai para a Biblioteca do módulo dentro de um ZIP,
//   escondida dos alunos, com o aviso no relatório (nada se converte sozinho depois); a
//   página convertida que tinha partes interativas (botões, campos, script) vira unidade e a
//   original também vai num ZIP escondido, para a equipe;
// - PDFs, planilhas e outros anexos vão para a Biblioteca do módulo (moduleId); a versão
//   do professor (pasta '_professor' ou nome terminado em '_professor') vai escondida
//   (hidden: true); simulador e página HTML vão num ZIP, escondidos, para o professor abrir
//   no computador; tipo que o IClass não serve direto (por exemplo .pkt ou .py) vai num ZIP;
//   programa (.exe, .bat...) fica de fora;
// - o manifesto da pasta (sha256 por arquivo), quando existe, é conferido: iguais,
//   diferentes, faltando e sem hash vão para o relatório, nunca recusam o pacote;
// - rubrica, gabarito, plano de aula (perfil.apoio) vão para a Biblioteca escondidos;
// - nome fora do padrão (ficha, pasta de módulo, pasta que agrupa as pastas de módulo,
//   mesmo com nome de papel como 'Materiais') vira aviso, nunca recusa (unitGroups.js); a
//   pasta da unidade pode vir dentro de outras pastas (commonRoot desce até ela).
//
// Uso: planUnitPackage(fonte, { profile, convertHtml, now }) e, para o .iclass-curso.zip,
// buildUnitPackage(fonte, opções). A fonte sai de sourceFromZip(openZip(...)),
// sourceFromFiles(lista de File da pasta escolhida) ou sourceFromMap({ caminho: dados }).
import { BLOCKED_UPLOAD_EXTENSIONS, COURSE_PACKAGE_LIMITS, PACKAGE_IMAGE_EXTENSIONS, PACKAGE_UPLOAD_EXTENSIONS, buildCoursePackageZip, extensionOf } from './zipWriter.js'
import { bytesOf } from './sha256.js'
import { isSystemPath } from './zipReader.js'
import { DEFAULT_PROFILE } from './perfis/index.js'
import { unitHref } from '../../student/unitLinks.js'
import { URL_SCHEME, baseName, clip, codeOf, compareNames, decodeText, dirName, firstHeading, foldName, formatCount, foldWithMap, htmlLocalReferences, htmlTitle, humanize, humanizeFileName, isPlainObject, joinRelative, lookupKey, moduleName, rewriteMarkdownReferences, shortPath, slugSegment, splitTarget, stemOf, uniqueName } from './materialText.js'
import { LAYOUTS, checkFolderManifest, chooseFicha, commonRoot, fichaNameMatcher, fileRoles, firstInteger, validateProfile } from './unitFolder.js'
import { leaveOut, warn } from './unitReport.js'
import { assemblePackageFiles } from './unitPackageFiles.js'
import { groupUnitFolders, noUnits } from './unitGroups.js'
import { HTML_EXTENSIONS, MARKDOWN_EXTENSIONS, chooseApostilas } from './unitApostilas.js'

// Um ponto de entrada só para a tela de importação (A5) e para os testes.
export { LAYOUTS, parseFicha, parseFolderManifest, sourceFromFiles, sourceFromMap, sourceFromZip, validateProfile } from './unitFolder.js'
export { decodeText, foldName, rewriteMarkdownReferences } from './materialText.js'
export { reportToText } from './unitReport.js'

// ------------------------------------------------------------------ constantes

const IMAGE_EXTENSIONS = new Set(PACKAGE_IMAGE_EXTENSIONS)
// Imagens que a apostila não mostra (o relatório pede PNG, JPG, GIF, WEBP ou SVG).
const OTHER_IMAGE_EXTENSIONS = new Set(['.bmp', '.tif', '.tiff', '.ico', '.heic', '.heif', '.avif', '.jfif'])
const UPLOAD_EXTENSIONS = new Set(PACKAGE_UPLOAD_EXTENSIONS)
const BLOCKED_EXTENSIONS = new Set(BLOCKED_UPLOAD_EXTENSIONS)
// Estilo, programa e fonte de uma página HTML: vão junto no ZIP da página, nunca sozinhos.
const HTML_SUPPORT_EXTENSIONS = new Set(['.css', '.js', '.mjs', '.map', '.woff', '.woff2', '.ttf', '.otf', '.eot'])
// Programas: ficam de fora (nem dentro de ZIP).
const PROGRAM_EXTENSIONS = new Set(['.exe', '.com', '.bat', '.cmd', '.ps1', '.psm1', '.msi', '.scr', '.jar', '.vbs', '.vbe', '.reg', '.lnk', '.dll', '.hta', '.wsf', '.pif', '.cpl', '.apk', '.app', '.dmg', '.msc'])
const MAX_KEY = 200
const MAX_UPLOAD_NAME = 200

// Planeja o pacote. fonte: sourceFromZip, sourceFromFiles ou sourceFromMap. Opções:
//   profile      perfil de importação (padrão: o primeiro de perfis/);
//   convertHtml  conversor de apostila HTML, chamado com { html, caminho,
//                ler(caminhoRelativo) } e que devolve (ou resolve) { markdown, arquivos?:
//                [{ caminho, data }], avisos?: [{ codigo?, mensagem, nivel? }],
//                guardarOriginal?: true (a original também vai num ZIP escondido), relatorio? }:
//                os caminhos de 'arquivos' (imagens extraídas de data:, por exemplo) e os
//                do markdown são relativos à pasta do HTML, como numa apostila .md. Sem a
//                opção, vale o materialConverter.js (carregado só quando há apostila em HTML
//                e o ambiente tem DOMParser); null desliga a conversão;
//   now          data do manifesto (padrão: agora);
//   etiquetaChave  fim das chaves das apostilas (letras e números; padrão: o 'now' em base
//                36). Cada montagem do pacote ganha chaves novas, para o servidor não
//                precisar renomear (ele não reescreve os links '?unidade=' entre as
//                apostilas; veja ligacoes abaixo);
//   limits       limites do pacote (COURSE_PACKAGE_LIMITS do zipWriter.js).
// Devolve { manifest, files: [{ caminho, data }], report, capacidades, ligacoes }: manifest
// e files são o que buildCoursePackageZip recebe; ligacoes lista os links de uma apostila
// para outra ({ de, para }, chaves): se a prévia do servidor disser que renomeou chaves,
// esses links apontariam para a unidade antiga, e a tela monta o pacote de novo (outra
// etiqueta) antes de importar. Lança TypeError só para perfil ou fonte inválidos
// e Error (code 'no_units') só quando a pasta não tem nenhum arquivo que possa entrar no
// curso (unitGroups.js).
export async function planUnitPackage(source, options = {}) {
  const prepared = validateProfile(options.profile || DEFAULT_PROFILE)
  const { rotulos } = prepared
  let convertHtml = typeof options.convertHtml === 'function' ? options.convertHtml : null
  const defaultConverter = options.convertHtml === undefined && typeof DOMParser !== 'undefined'
  const limits = { ...COURSE_PACKAGE_LIMITS, ...(isPlainObject(options.limits) ? options.limits : {}) }
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const keyTag = options.etiquetaChave === undefined ? Math.max(0, Math.floor(now)).toString(36) : String(options.etiquetaChave)
  if (!/^[A-Za-z0-9]{1,16}$/.test(keyTag)) throw new TypeError('etiquetaChave precisa ter de 1 a 16 letras ou números.')
  if (!source || !Array.isArray(source.arquivos)) throw new TypeError('planUnitPackage precisa de uma fonte (sourceFromZip, sourceFromFiles ou sourceFromMap).')
  const layout = await LAYOUTS[prepared.estrutura](source)
  if (!layout || !Array.isArray(layout.arquivos)) throw new TypeError(`A estrutura "${prepared.estrutura}" não devolveu a lista de arquivos.`)
  const { folderRole, isProfessorName, isSupportName, withoutProfessorSuffix, versionStem, roleOfPath } = fileRoles(prepared)
  const fichaNameOf = fichaNameMatcher(prepared)

  const report = {
    perfil: { id: prepared.profile.id, nome: prepared.profile.nome },
    rotulos: { ...rotulos },
    origem: { tipo: layout.tipo || 'pasta', nome: layout.nome || '' },
    unidade: {},
    contagens: {},
    manifesto: { encontrado: false },
    modulos: [],
    biblioteca: [],
    conversoes: [],
    capacidades: [],
    avisos: [],
    foraDoPacote: [],
  }
  ;(layout.recusados || []).forEach((item) => {
    leaveOut(report, item.caminho, item.motivo)
    warn(report, 'nome_inseguro', `O arquivo "${shortPath(item.caminho)}" tem um nome que o IClass não aceita e ficou de fora.`, { caminho: item.caminho })
  })

  // Árvore: sem os arquivos de sistema e sem as pastas comuns do topo (a pasta da unidade
  // pode vir dentro de outra: 'Pacote/RDX/FICHA_UC_RDX.md').
  const listed = layout.arquivos.filter((file) => file && typeof file.caminho === 'string' && file.caminho && !isSystemPath(file.caminho))
  const isModuleFolder = (segment) => folderRole(segment) === null && prepared.modulePattern.test(foldWithMap(segment).folded)
  // A pasta da unidade tem a ficha ou pastas de módulo logo dentro. Uma pasta com nome de
  // papel ('Materiais', 'Arquivos', 'Docente') que tem isso dentro é a pasta escolhida, não
  // uma pasta de anexos: a importação não recusa o pacote por causa do nome dela.
  const root = commonRoot(listed, {
    stopAt: isModuleFolder,
    softStopAt: (segment) => folderRole(segment) !== null,
    isUnitRoot: (prefix) => listed.some((file) => {
      if (prefix && !file.caminho.startsWith(`${prefix}/`)) return false
      const parts = (prefix ? file.caminho.slice(prefix.length + 1) : file.caminho).split('/')
      return parts.length === 1 ? !!fichaNameOf(parts[0]) : isModuleFolder(parts[0])
    }),
  })
  const rootName = root ? baseName(root) : ''
  const files = listed.map((file) => ({
    ...file,
    caminho: root ? file.caminho.slice(root.length + 1) : file.caminho,
    original: file.caminho,
  }))
  report.origem.pastaRaiz = root
  report.contagens.arquivosLidos = files.length
  const index = new Map(files.map((file) => [lookupKey(file.caminho), file]))

  const bytesCache = new Map()
  async function readFile(file) {
    if (bytesCache.has(file)) return bytesCache.get(file)
    if (file.problema) throw new Error(file.problema)
    const data = bytesOf(await file.ler())
    bytesCache.set(file, data)
    return data
  }
  async function tryRead(file) {
    try {
      return await readFile(file)
    } catch (error) {
      leaveOut(report, file.caminho, 'não pôde ser lido')
      warn(report, 'arquivo_ilegivel', file.problema || `O arquivo "${shortPath(file.caminho)}" não pôde ser lido${error && error.message ? ` (${error.message})` : ''}.`, { caminho: file.caminho })
      return null
    }
  }
  // Texto de um arquivo, lido uma vez só (o aviso de codificação também sai uma vez).
  const textCache = new Map()
  async function readText(file) {
    if (!textCache.has(file)) textCache.set(file, decodeFile(file))
    return textCache.get(file)
  }
  async function decodeFile(file) {
    const data = await tryRead(file)
    if (!data) return null
    const decoded = decodeText(data)
    if (decoded.encoding === 'windows-1252') {
      warn(report, 'codificacao', `O arquivo "${shortPath(file.caminho)}" não estava em UTF-8; foi lido como Windows-1252 (confira os acentos).`, { caminho: file.caminho })
    } else if (decoded.suspect) {
      warn(report, 'codificacao_duvidosa', `O arquivo "${shortPath(file.caminho)}" parece ter acentos trocados (texto UTF-8 relido como Latin-1)${decoded.repaired ? ' e só parte deles pôde ser corrigida' : ' que não puderam ser corrigidos'}; confira os acentos e, se puder, salve o arquivo de novo em UTF-8.`, { caminho: file.caminho })
    } else if (decoded.repaired) {
      warn(report, 'codificacao_trocada', `O arquivo "${shortPath(file.caminho)}" tinha os acentos trocados (texto UTF-8 relido como Latin-1); os acentos foram corrigidos.`, { caminho: file.caminho })
    }
    return decoded.text
  }

  // --- papéis dos arquivos (fileRoles, unitFolder.js) e grupos ----------------------------
  const topLevel = new Map()
  const rootFiles = []
  files.forEach((file) => {
    const parts = file.caminho.split('/')
    if (parts.length === 1) rootFiles.push(file)
    else {
      if (!topLevel.has(parts[0])) topLevel.set(parts[0], [])
      topLevel.get(parts[0]).push(file)
    }
  })

  // Ficha: na raiz (chooseFicha, unitFolder.js: a do prefixo mais específico do perfil e
  // com campos reconhecidos; as outras seguem como arquivos soltos).
  const ficha = await chooseFicha({ rootFiles, fichaNameOf, readText, prepared, report })
  const special = new Map()
  if (ficha) special.set(ficha.file, 'ficha')
  const manifestFile = rootFiles.find((file) => prepared.manifestNames.has(baseName(file.caminho).toLowerCase())) || null
  if (manifestFile) special.set(manifestFile, 'manifesto')
  const indexFile = rootFiles.find((file) => prepared.indexNames.has(baseName(file.caminho).toLowerCase())) || null
  if (indexFile) special.set(indexFile, 'indice')

  const isApostilaFile = (file) => {
    const ext = extensionOf(file.caminho)
    return MARKDOWN_EXTENSIONS.has(ext) || HTML_EXTENSIONS.has(ext)
  }

  // Grupos: cada pasta de módulo (também dentro de uma pasta que as agrupa) vira módulo; as
  // outras pastas e os arquivos soltos da raiz vão para a Biblioteca do curso. Nome fora do
  // padrão vira aviso, nunca recusa (groupUnitFolders, unitGroups.js).
  const isContentFile = (file) => {
    const ext = extensionOf(file.caminho)
    return !special.has(file) && !PROGRAM_EXTENSIONS.has(ext) && !HTML_SUPPORT_EXTENSIONS.has(ext)
      && !prepared.ignored.has(foldName(stemOf(baseName(file.caminho))))
  }
  // Para os alunos: o que vai visível para a Biblioteca (imagem só entra citada; página HTML,
  // professor e simulador vão escondidos).
  const isForStudents = (file) => {
    const ext = extensionOf(file.caminho)
    return isContentFile(file) && !IMAGE_EXTENSIONS.has(ext) && !OTHER_IMAGE_EXTENSIONS.has(ext) && !HTML_EXTENSIONS.has(ext)
      && !['professor', 'simulador'].includes(roleOfPath(file.caminho.split('/'), '').role)
  }
  const { moduleGroups, courseGroups } = groupUnitFolders({
    topLevel, rootFiles, special, prepared, isModuleFolder, isApostilaFile, isForStudents, report,
    roles: { folderRole, roleOfPath, isProfessorName, isSupportName },
  })
  moduleGroups.sort((a, b) => {
    if (a.numero !== null && b.numero !== null && a.numero !== b.numero) return a.numero - b.numero
    if ((a.numero === null) !== (b.numero === null)) return a.numero === null ? 1 : -1
    return compareNames(a.folder, b.folder)
  })
  const numbers = new Map()
  moduleGroups.filter((group) => group.numero !== null && !group.raiz).forEach((group) => {
    if (numbers.has(group.numero)) warn(report, 'modulo_repetido', `As pastas "${shortPath(numbers.get(group.numero))}" e "${shortPath(group.folder)}" têm o mesmo número; as duas entraram, nesta ordem.`, { caminho: group.folder })
    else numbers.set(group.numero, group.folder)
  })

  // --- ficha, nome e sigla ---------------------------------------------------------------
  const fichaData = (ficha && ficha.data) || { fields: {}, objective: '', capacidades: [], titulo: '' }
  if (!ficha) warn(report, 'sem_ficha', `A pasta não tem a ficha (${prepared.profile.ficha.prefixos[0]}_<SIGLA>.md); o nome e a sigla vieram do nome da pasta e podem ser ajustados depois.`)
  let indexTitle = ''
  if (indexFile) {
    const textValue = await readText(indexFile)
    if (textValue !== null) indexTitle = HTML_EXTENSIONS.has(extensionOf(indexFile.caminho)) ? htmlTitle(textValue) : firstHeading(textValue)
  }
  const fields = fichaData.fields
  const sigla = codeOf(fields.sigla, 16) || (ficha && ficha.sigla) || codeOf(rootName || stemOf(layout.nome || ''), 16) || prepared.unitCode
  const nome = clip(fields.nome || indexTitle || humanize(rootName || stemOf(layout.nome || '')) || `${rotulos.unidade} ${sigla}`, 120)
  if (ficha && !fields.nome) warn(report, 'ficha_sem_nome', `A ficha não traz o nome (${rotulos.unidade}); o nome "${nome}" veio ${indexTitle ? 'do índice' : 'do nome da pasta'}.`, { caminho: ficha.file.caminho, nivel: 'info' })
  const cargaHoraria = firstInteger(fields.cargaHoraria)
  const encontros = firstInteger(fields.encontros)
  report.unidade = {
    sigla,
    nome,
    ...(ficha ? { ficha: ficha.file.caminho } : {}),
    ...(fields.curso ? { curso: clip(fields.curso, 200) } : {}),
    ...(fields.modulo ? { modulo: clip(fields.modulo, 200) } : {}),
    ...(cargaHoraria !== null && cargaHoraria <= 2000 ? { cargaHoraria } : {}),
    ...(encontros !== null ? { encontros } : {}),
    ...(fields.periodo ? { periodo: clip(fields.periodo, 200) } : {}),
    ...(fields.turma ? { turma: clip(fields.turma, 200) } : {}),
    ...(fields.docente ? { docente: clip(fields.docente, 80) } : {}),
    ...(fields.ambientes ? { ambientes: clip(fields.ambientes, 300) } : {}),
    ...(fichaData.objective ? { objetivo: clip(fichaData.objective, 2000) } : {}),
  }
  if (encontros !== null || fields.periodo || fields.turma) {
    warn(report, 'calendario', `A ficha traz o calendário (${[encontros !== null ? `encontros: ${encontros}` : '', fields.periodo ? `período: ${clip(fields.periodo, 60)}` : '', fields.turma ? `turma: ${clip(fields.turma, 40)}` : ''].filter(Boolean).join('; ')}); cadastre as aulas no calendário da turma.`, { nivel: 'info' })
  }
  report.capacidades = fichaData.capacidades
  const typesFound = prepared.capacityTypes.map((type) => ({ ...type, total: fichaData.capacidades.filter((item) => item.tipo === type.tipo).length })).filter((type) => type.total)
  report.contagens.capacidades = Object.fromEntries(typesFound.map((type) => [type.tipo, type.total]))

  // --- módulos e apostilas --------------------------------------------------------------
  const takenModuleIds = new Set()
  const takenKeys = new Set()
  const takenUploads = new Set()
  const takenImages = new Set()
  const roleOf = new Map() // arquivo -> { tipo: 'unidade'|'biblioteca'|'imagem'|..., ... }
  const modules = []
  const library = [] // { moduleId, members: [arquivo], zip, zipBase?, hidden, name, description, filename, origem }
  const imageFolder = slugSegment(sigla, 16)

  const libraryFilename = (wanted) => uniqueName(wanted, takenUploads, MAX_UPLOAD_NAME)
  const uploadNameFor = (caminho, ext) => {
    const stem = [codeOf(sigla, 16) || prepared.unitCode, ...caminho.split('/').map((part, position, all) => slugSegment(position === all.length - 1 ? stemOf(part) : part, 60))].join('-')
    return libraryFilename(`${stem}${ext}`)
  }
  // Arquivos que já estão num item da Biblioteca (sozinhos ou dentro de um ZIP). Só o
  // primeiro arquivo do item ganha o papel (o link para ele vai para o item); o que vai
  // junto num ZIP (o estilo e as imagens de uma página) pode ir também em outro.
  const placed = new Set()
  const addLibrary = (item) => {
    library.push(item)
    roleOf.set(item.members[0], { tipo: 'biblioteca', item })
    item.members.forEach((file) => placed.add(file))
    return item
  }

  for (const group of moduleGroups) {
    const position = modules.length + 1
    const moduleCode = group.numero !== null ? `${prepared.moduleCode}${group.numero}` : `M${position}`
    let moduleId = `${sigla}_${moduleCode}`
    for (let suffix = 2; takenModuleIds.has(moduleId.toLowerCase()); suffix += 1) moduleId = `${sigla}_${moduleCode}_${suffix}`
    takenModuleIds.add(moduleId.toLowerCase())
    const module = { group, id: moduleId, numero: group.numero, apostilas: [], prefixLength: group.folder ? group.folder.length + 1 : 0 }
    modules.push(module)

    // Papel de cada arquivo dentro do módulo, pelas pastas do caminho. Apostila é o .md ou
    // .html fora das pastas de imagens, anexos, simuladores e professor.
    const inside = group.files.filter((file) => !special.has(file))
    const roles = new Map(inside.map((file) => [file, roleOfPath(file.caminho.slice(module.prefixLength).split('/'), group.folder)]))
    const candidates = inside.filter((file) => roles.get(file).role === 'livre' && isApostilaFile(file)
      && !prepared.ignored.has(foldName(stemOf(baseName(file.caminho)))))
    // Versões da mesma apostila viram uma unidade só (chooseApostilas, unitApostilas.js);
    // 'index.html' só vira unidade quando não há outra apostila.
    const chosen = await chooseApostilas({ candidates, versionStem, readText, report, roleOf })
    const indexStems = new Set(['index', 'indice'])
    const real = chosen.filter((item) => !indexStems.has(item.stem))
    const apostilas = real.length ? real : chosen
    chosen.filter((item) => !apostilas.includes(item)).forEach((item) => {
      roleOf.set(item.file, { tipo: 'indice_modulo' })
      leaveOut(report, item.file.caminho, 'página de entrada; o IClass tem a própria navegação')
    })
    apostilas.sort((a, b) => compareNames(a.file.caminho, b.file.caminho))
    module.apostilas = apostilas.map((item) => ({ file: item.file, stem: item.stem, html: HTML_EXTENSIONS.has(extensionOf(item.file.caminho)) }))
    module.inside = inside
    module.roles = roles
  }

  // Apostilas HTML: convertidas antes das outras (os links de uma apostila para outra
  // precisam saber se a outra virou unidade).
  const virtualFiles = new Map() // caminho (lookupKey) -> { caminho, data, virtual: true }
  let builtInConverter = null
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.html) continue
      const htmlText = await readText(apostila.file)
      if (htmlText === null) { apostila.skip = true; continue }
      apostila.htmlText = htmlText
      apostila.title = htmlTitle(htmlText)
      if (!convertHtml && defaultConverter) {
        convertHtml = (await import('./materialConverter.js')).convertHtml
        builtInConverter = convertHtml
      }
      if (!convertHtml) { apostila.fallback = 'sem_conversor'; continue }
      const folder = dirName(apostila.file.caminho)
      // O conversor do IClass recebe a página sem a troca de acentos desfeita: ele desfaz no
      // texto, mas não no exemplo de código de uma página que no resto está certa.
      const ours = convertHtml === builtInConverter
      const rawBytes = ours ? await tryRead(apostila.file) : null
      const rawHtml = rawBytes ? decodeText(rawBytes, { repair: false }).text : htmlText
      try {
        const result = await convertHtml({
          html: rawHtml,
          caminho: apostila.file.caminho,
          ler: async (relative) => {
            const target = joinRelative(folder, splitTarget(relative).path)
            const file = target !== null ? index.get(lookupKey(target)) : null
            return file ? tryRead(file) : null
          },
        })
        if (!result || typeof result.markdown !== 'string') throw new Error('o conversor não devolveu o texto')
        apostila.markdown = result.markdown
        // Página com partes interativas: a original também fica, escondida dos alunos.
        apostila.keepOriginal = result.guardarOriginal === true
        ;(Array.isArray(result.arquivos) ? result.arquivos : []).forEach((extra) => {
          const caminho = extra && joinRelative(folder, String(extra.caminho || ''))
          if (!caminho) return
          virtualFiles.set(lookupKey(caminho), { caminho, data: bytesOf(extra.data), virtual: true })
        })
        // Os acentos trocados da página: vale o aviso do conversor, não o da leitura do arquivo.
        const fileKey = shortPath(apostila.file.caminho)
        for (let position = report.avisos.length - 1; ours && position >= 0; position -= 1) {
          const item = report.avisos[position]
          if (item.caminho === fileKey && ['codificacao_trocada', 'codificacao_duvidosa'].includes(item.codigo)) report.avisos.splice(position, 1)
        }
        ;(Array.isArray(result.avisos) ? result.avisos : []).forEach((item) => {
          const mensagem = typeof item === 'string' ? item : item && item.mensagem
          if (mensagem) warn(report, (item && item.codigo) || 'conversao', `${shortPath(apostila.file.caminho)}: ${mensagem}`, { caminho: apostila.file.caminho, nivel: (item && item.nivel) || 'aviso' })
        })
        if (isPlainObject(result.relatorio)) report.conversoes.push({ ...result.relatorio, caminho: shortPath(apostila.file.caminho) })
        warn(report, 'html_convertido', `A apostila "${shortPath(apostila.file.caminho)}" só existia em HTML e foi convertida em Markdown (sem os programas e o visual próprio da página); confira no leitor antes de liberar para a turma.`, { caminho: apostila.file.caminho, nivel: 'info' })
      } catch (error) {
        apostila.fallback = 'falhou'
        apostila.erro = error && error.message ? String(error.message).slice(0, 200) : ''
      }
    }
  }

  // Chaves das unidades (antes de reescrever os links entre as apostilas).
  for (const module of modules) {
    let position = 0
    for (const apostila of module.apostilas) {
      if (apostila.skip || apostila.fallback) continue
      position += 1
      // 'Apostila_LOGP_SA1_1_<etiqueta>': a etiqueta muda a cada montagem, então importar a
      // mesma unidade de novo (corrigida, ou em outro curso) não colide com as chaves da vez
      // anterior e os links entre as apostilas continuam certos.
      const base = `${prepared.keyPrefix}_${module.id}_${position}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, MAX_KEY - keyTag.length - 4)
      let key = `${base}_${keyTag}`
      for (let suffix = 2; takenKeys.has(key.toLowerCase()); suffix += 1) key = `${base}_${suffix}_${keyTag}`
      takenKeys.add(key.toLowerCase())
      apostila.key = key
      apostila.unitId = String(position)
      roleOf.set(apostila.file, { tipo: 'unidade', key })
    }
  }

  // HTML sem conversor (ou que o conversor não leu): ZIP com o que a página usa, na
  // Biblioteca do módulo, escondido dos alunos.
  const localTargets = (htmlText, caminho) => {
    const folder = dirName(caminho)
    const out = []
    htmlLocalReferences(htmlText).forEach((raw) => {
      const { path } = splitTarget(raw)
      if (!path || URL_SCHEME.test(path) || path.startsWith('/') || path.startsWith('#')) return
      const target = joinRelative(folder, path)
      const file = target !== null ? index.get(lookupKey(target)) : null
      if (file && !out.includes(file)) out.push(file)
    })
    return out
  }
  const htmlSupport = new Set()
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.htmlText) continue
      // O que a página usa (estilo, programa, fonte e imagem) vai no ZIP dela; anexos que ela
      // só cita (PDF, planilha) continuam na Biblioteca.
      const used = localTargets(apostila.htmlText, apostila.file.caminho).filter((file) => {
        const ext = extensionOf(file.caminho)
        return HTML_SUPPORT_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext) || OTHER_IMAGE_EXTENSIONS.has(ext)
      })
      used.forEach((file) => htmlSupport.add(file))
      if (!apostila.fallback && !(apostila.keepOriginal && apostila.key)) continue
      const members = [apostila.file, ...used.filter((file) => !roleOf.has(file))]
      const title = apostila.title || humanize(stemOf(baseName(apostila.file.caminho)))
      if (!apostila.fallback) {
        // Convertida, mas com partes interativas: a página original vai para a equipe, e o
        // arquivo continua sendo a unidade (os links das outras apostilas levam a ela).
        const unitRole = roleOf.get(apostila.file)
        addLibrary({
          moduleId: module.id,
          members,
          zip: true,
          hidden: true,
          name: clip(`${title} (página original)`, 200),
          originalName: `${baseName(apostila.file.caminho)}.zip`,
          description: 'Página original da apostila, com as partes interativas (botões, campos de resposta, programa) que a unidade de leitura não tem. Escondida dos alunos; abra o ZIP no computador para usar.',
          filename: uploadNameFor(apostila.file.caminho, '.zip'),
          origem: apostila.file.caminho,
        })
        roleOf.set(apostila.file, unitRole)
        warn(report, 'html_original_guardado', `A apostila "${shortPath(apostila.file.caminho)}" tinha partes interativas que não estão na unidade; a página original foi guardada no curso como ZIP, escondida dos alunos (veja "Só para a equipe").`, { caminho: apostila.file.caminho })
        continue
      }
      addLibrary({
        moduleId: module.id,
        members,
        zip: true,
        hidden: true,
        name: clip(`${title} (HTML)`, 200),
        originalName: `${baseName(apostila.file.caminho)}.zip`,
        description: 'Apostila em HTML guardada como veio, escondida dos alunos. Para virar unidade, salve-a em Markdown (.md) ou importe a pasta de novo pelo navegador.',
        filename: uploadNameFor(apostila.file.caminho, '.zip'),
        origem: apostila.file.caminho,
      })
      if (apostila.fallback === 'sem_conversor') {
        warn(report, 'html_sem_conversor', `A apostila "${shortPath(apostila.file.caminho)}" só existe em HTML e não foi convertida nesta importação (a conversão estava desligada ou o programa não lê HTML). Ela foi guardada no curso como ZIP, escondida dos alunos (veja "Só para a equipe"); para virar unidade, salve-a em Markdown (.md) ou importe a pasta de novo pelo navegador.`, { caminho: apostila.file.caminho })
      } else {
        warn(report, 'conversao_falhou', `A apostila "${shortPath(apostila.file.caminho)}" não pôde ser convertida${apostila.erro ? ` (${apostila.erro})` : ''}; foi guardada no curso como ZIP, escondida dos alunos (veja "Só para a equipe"). Para virar unidade, salve-a em Markdown (.md).`, { caminho: apostila.file.caminho })
      }
    }
  }

  // Biblioteca: versão do professor, simuladores, anexos e o que sobrou de cada módulo,
  // depois as pastas e os arquivos soltos da raiz (Biblioteca do curso).
  const unitTitleByStem = new Map()
  const placeLibrary = (list, moduleId, roleFn, { looseHidden = false } = {}) => {
    const simulators = new Map()
    for (const file of list) {
      if (roleOf.has(file) || special.has(file)) continue
      // papel: 'livre', 'imagens', 'anexo', 'simulador' ou 'professor' (roleOfPath).
      // semPapel: arquivo de pasta sem papel na raiz, que entra como anexo do curso.
      const { role: papel, grupo, apoio, semPapel } = roleFn(file)
      // O que só serve a uma página HTML da apostila fica com ela.
      if (htmlSupport.has(file) && (papel === 'livre' || papel === 'imagens' || semPapel)) continue
      const ext = extensionOf(file.caminho)
      const name = baseName(file.caminho)
      if (PROGRAM_EXTENSIONS.has(ext)) {
        roleOf.set(file, { tipo: 'fora' })
        leaveOut(report, file.caminho, 'programa (o IClass não guarda programas)')
        warn(report, 'arquivo_bloqueado', `"${shortPath(file.caminho)}" é um programa (${ext.slice(1).toUpperCase()}) e ficou de fora.`, { caminho: file.caminho })
        continue
      }
      if (papel === 'simulador') {
        if (!simulators.has(grupo)) simulators.set(grupo, [])
        simulators.get(grupo).push(file)
        continue
      }
      // Imagem fora da pasta de anexos só entra se uma apostila citar.
      if (papel !== 'anexo' && papel !== 'professor' && (IMAGE_EXTENSIONS.has(ext) || OTHER_IMAGE_EXTENSIONS.has(ext))) continue
      if (papel !== 'professor' && isApostilaFile(file) && prepared.ignored.has(foldName(stemOf(name)))) {
        roleOf.set(file, { tipo: 'fora' })
        leaveOut(report, file.caminho, 'arquivo de apoio (não é apostila nem anexo)')
        continue
      }
      // Estilo, programa e fonte de página ('assets/estilo.css' na raiz, de todas as apostilas
      // HTML) nunca vão sozinhos para a Biblioteca; só quando estão numa pasta de anexos.
      if (HTML_SUPPORT_EXTENSIONS.has(ext) && papel !== 'professor' && (papel !== 'anexo' || semPapel)) {
        roleOf.set(file, { tipo: 'fora' })
        leaveOut(report, file.caminho, 'parte de uma página HTML (estilo, programa ou fonte)')
        continue
      }
      const professor = papel === 'professor'
      const hidden = professor || looseHidden
      const direct = UPLOAD_EXTENSIONS.has(ext) && !BLOCKED_EXTENSIONS.has(ext)
      // O PDF e a versão do professor de uma apostila levam o título da unidade.
      const stemKey = versionStem(professor ? withoutProfessorSuffix(stemOf(name)) : stemOf(name))
      const unitTitle = unitTitleByStem.get(`${moduleId}|${stemKey}`)
      let label = humanizeFileName(professor ? withoutProfessorSuffix(stemOf(name)) : stemOf(name)) || name
      if (unitTitle && !apoio && (professor || ext === '.pdf')) label = professor ? unitTitle : `${unitTitle} (PDF)`
      if (professor && !apoio) label = `${label} (${rotulos.professor})`
      const html = HTML_EXTENSIONS.has(ext)
      addLibrary({
        moduleId,
        members: [file],
        zip: !direct,
        hidden: hidden || html,
        name: clip(label, 200),
        // Guardado dentro de um ZIP: o nome diz isso ('exercicio.py.zip').
        originalName: direct ? name : `${name}.zip`,
        description: professor ? `${apoio ? prepared.supportLabel : rotulos.professor}; escondido dos alunos.` : '',
        filename: uploadNameFor(file.caminho, direct ? ext : '.zip'),
        origem: file.caminho,
        professor,
      })
      if (MARKDOWN_EXTENSIONS.has(ext) && !hidden) {
        warn(report, 'markdown_como_anexo', `"${shortPath(file.caminho)}" está numa pasta de anexos (ou numa pasta fora das de ${rotulos.moduloPlural}); foi para a Biblioteca como arquivo para baixar, sem virar unidade de leitura. Para virar unidade, ponha-o na pasta de ${rotulos.modulo.toLocaleLowerCase('pt-BR')}, fora das pastas de anexos.`, { caminho: file.caminho })
      }
      if (apoio) {
        warn(report, 'apoio_equipe', `"${shortPath(file.caminho)}" parece ${prepared.supportLabel.toLocaleLowerCase('pt-BR')} (pelo nome); foi guardado no curso, escondido dos alunos, e não virou unidade de leitura.`, { caminho: file.caminho, nivel: 'info' })
      }
      if (!direct) {
        warn(report, html ? 'pagina_html' : 'compactado', html
          ? `"${shortPath(file.caminho)}" é uma página HTML; foi guardada num ZIP, escondida dos alunos, para abrir no computador.`
          : `"${shortPath(file.caminho)}" (${ext ? ext.slice(1).toUpperCase() : 'sem extensão'}) não é um tipo que o IClass mostra direto; foi guardado dentro de um ZIP na Biblioteca.`, { caminho: file.caminho, nivel: 'info' })
      }
    }
    for (const [grupo, members] of simulators) {
      const single = members.length === 1 && UPLOAD_EXTENSIONS.has(extensionOf(members[0].caminho)) && !BLOCKED_EXTENSIONS.has(extensionOf(members[0].caminho))
      const label = humanize(baseName(grupo)) || 'Simulador'
      addLibrary({
        moduleId,
        members,
        zip: !single,
        zipBase: dirName(grupo),
        hidden: !single,
        name: clip(single ? humanizeFileName(stemOf(baseName(members[0].caminho))) : `${humanizeFileName(label)} (simulador)`, 200),
        originalName: single ? baseName(members[0].caminho) : `${baseName(grupo)}.zip`,
        description: single ? '' : 'Simulador para abrir no computador; escondido dos alunos.',
        filename: uploadNameFor(single ? members[0].caminho : grupo, single ? extensionOf(members[0].caminho) : '.zip'),
        origem: grupo,
      })
      if (!single) warn(report, 'simulador', `O simulador "${shortPath(grupo)}" foi guardado num ZIP na Biblioteca, escondido dos alunos, para o professor abrir no computador (o IClass não roda páginas com programa).`, { caminho: grupo, nivel: 'info' })
    }
  }
  modules.forEach((module) => {
    module.apostilas.forEach((apostila) => {
      if (apostila.key) unitTitleByStem.set(`${module.id}|${apostila.stem}`, null)
    })
  })

  // Títulos das unidades (para o nome do PDF da apostila na Biblioteca) e textos.
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.key) continue
      if (apostila.markdown === undefined) {
        const textValue = await readText(apostila.file)
        if (textValue === null) { roleOf.delete(apostila.file); apostila.key = null; continue }
        apostila.markdown = textValue
      }
      apostila.title = clip(firstHeading(apostila.markdown) || apostila.title || humanize(stemOf(baseName(apostila.file.caminho))) || `${prepared.apostilaLabel} ${apostila.unitId}`, 200)
      unitTitleByStem.set(`${module.id}|${apostila.stem}`, apostila.title)
    }
  }
  for (const module of modules) placeLibrary(module.inside, module.id, (file) => module.roles.get(file) || { role: 'livre' })
  for (const group of courseGroups) {
    // Arquivo solto na raiz (fora da ficha, do índice e do manifesto) e pasta sem papel:
    // anexo do curso; solto na raiz, escondido (costuma ser planejamento do professor).
    placeLibrary(group.files, '', (file) => {
      const found = roleOfPath(file.caminho.split('/'), '')
      return found.role === 'livre' ? { role: 'anexo', semPapel: true } : found
    }, { looseHidden: !!group.raiz })
    if (group.pastaSemApostila) {
      const courseMembers = new Set(library.filter((item) => item.moduleId === '').flatMap((item) => item.members))
      const inLibrary = group.files.filter((file) => courseMembers.has(file)).length
      warn(report, 'pasta_sem_apostila', `A pasta "${shortPath(group.pastaSemApostila)}" não tem apostila nem segue o padrão de ${rotulos.moduloPlural}; ${inLibrary
        ? `os arquivos dela foram para a Biblioteca do curso${inLibrary < group.files.length ? ` (${formatCount(inLibrary)} de ${formatCount(group.files.length)}; o resto foi junto de uma apostila ou está em "O que ficou de fora")` : ''}.`
        : 'nenhum arquivo dela foi sozinho para a Biblioteca (estilo e programa de página vão junto da apostila HTML que os usa; o resto está em "O que ficou de fora").'}`, { caminho: group.pastaSemApostila, nivel: 'info' })
    }
    if (group.raiz) {
      group.files.filter((file) => roleOf.has(file) && roleOf.get(file).tipo === 'biblioteca' && isApostilaFile(file)).forEach((file) => {
        warn(report, 'solto_na_raiz', `"${shortPath(file.caminho)}" está solto na raiz da pasta; foi para a Biblioteca do curso, escondido dos alunos.`, { caminho: file.caminho, nivel: 'info' })
      })
    }
  }

  // --- reescrever as apostilas --------------------------------------------------------------
  const images = new Map() // arquivo -> caminho do pacote (dentro de midia/imagens/)
  const imageFor = (file) => {
    if (images.has(file)) return images.get(file)
    const parts = file.caminho.split('/')
    const rel = [imageFolder, ...parts.map((part, position) => (position === parts.length - 1 ? `${slugSegment(stemOf(part), 80)}${extensionOf(part)}` : slugSegment(part, 60)))].join('/')
    const unique = uniqueName(rel, takenImages, 400)
    images.set(file, unique)
    return unique
  }
  const linkNotes = new Map()
  // Um aviso por (código, chave); a chave junta a apostila e o alvo quando o mesmo alvo
  // pode aparecer em várias apostilas. O caminho do aviso é sempre o da apostila.
  const note = (codigo, chave, mensagem, nivel, caminho = chave.split('|')[0]) => {
    const key = `${codigo}|${chave}`
    if (linkNotes.has(key)) return
    linkNotes.set(key, true)
    warn(report, codigo, mensagem, { caminho, nivel })
  }
  const contentFiles = []
  const ligacoes = [] // links de uma apostila para outra: { de, para } (chaves)
  for (const module of modules) {
    const units = []
    for (const apostila of module.apostilas) {
      if (!apostila.key) continue
      const from = apostila.file.caminho
      const folder = dirName(from)
      const markdown = rewriteMarkdownReferences(apostila.markdown.replace(/\r\n?/g, '\n'), (raw, kind) => {
        const { path, suffix } = splitTarget(raw)
        if (!path) return null
        if (path.startsWith('//') || /^https?:/i.test(path)) {
          if (kind === 'imagem') note('imagem_externa', from, `"${shortPath(from)}" mostra uma imagem da internet (${shortPath(raw)}), que não aparece sem internet.`, 'aviso')
          return null
        }
        if (/^(?:javascript|vbscript):/i.test(path)) {
          note('link_inseguro', from, `"${shortPath(from)}" tinha um link com programa (${shortPath(path.slice(0, 40))}); o link virou só texto.`, 'aviso')
          return { drop: true }
        }
        if (URL_SCHEME.test(path) || path.startsWith('/')) return null
        const target = joinRelative(folder, path)
        const virtual = target !== null ? virtualFiles.get(lookupKey(target)) : null
        const file = virtual || (target !== null ? index.get(lookupKey(target)) : null)
        if (!file) {
          note('link_quebrado', `${from}|${raw}`, `"${shortPath(from)}" cita "${shortPath(raw)}", que não está na pasta.`, 'aviso')
          return null
        }
        const ext = extensionOf(file.caminho)
        const role = roleOf.get(file)
        // Outra apostila do pacote (ou outra versão dela): o endereço do leitor (unitHref,
        // contrato C-G3-4). O '#trecho' do link original fica de fora: o endereço do leitor
        // não tem trecho por nome (só ?busca=, &secao= com a busca e &paragrafo=), e os ids
        // dos títulos do modo leitor (sec-<slug>, C-G3-1) não são os do outro programa.
        const unitRole = role && role.tipo === 'versao_ignorada' ? roleOf.get(role.of) : role
        if (unitRole && unitRole.tipo === 'unidade') {
          if (kind !== 'link') return null
          if (unitRole.key !== apostila.key && !ligacoes.some((item) => item.de === apostila.key && item.para === unitRole.key)) ligacoes.push({ de: apostila.key, para: unitRole.key })
          const hash = suffix.includes('#') ? suffix.slice(suffix.indexOf('#') + 1) : ''
          if (hash) note('link_trecho', `${from}|${unitRole.key}`, `"${shortPath(from)}" aponta para o trecho "#${shortPath(hash)}" de "${shortPath(file.caminho)}"; o link abre essa apostila do começo.`, 'info')
          return { target: unitHref(unitRole.key) }
        }
        if (IMAGE_EXTENSIONS.has(ext) && (kind === 'imagem' || !role || role.tipo === 'biblioteca')) {
          if (role && role.tipo === 'biblioteca' && !role.item.zip && role.item.members.length === 1) {
            role.item.dropped = true // virou imagem da apostila
            roleOf.delete(file)
          }
          return { target: `imagens/${imageFor(file)}` }
        }
        if (OTHER_IMAGE_EXTENSIONS.has(ext) && kind === 'imagem') {
          note('formato_imagem', file.caminho, `A imagem "${shortPath(file.caminho)}" está num formato que a apostila não mostra (${ext.slice(1).toUpperCase()}); converta para PNG ou JPG.`, 'aviso')
          leaveOut(report, file.caminho, 'formato de imagem que a apostila não mostra')
          return null
        }
        if (role && role.tipo === 'biblioteca') {
          // Arquivo escondido dos alunos: o link na apostila do aluno levaria a um "sem acesso".
          if (role.item.hidden) {
            note('link_escondido', `${from}|${role.item.filename}`, `"${shortPath(from)}" aponta para "${shortPath(file.caminho)}", que está escondido dos alunos na Biblioteca; o link virou só texto.`, 'info')
            return { drop: true }
          }
          return { target: `/uploads/${role.item.filename}${suffix.startsWith('#') ? suffix : ''}` }
        }
        note('link_fora', `${from}|${file.caminho}`, `"${shortPath(from)}" aponta para "${shortPath(file.caminho)}", que não entra no curso; o link virou só texto.`, 'info')
        return { drop: true }
      })
      if (/<\s*(script|iframe|object|embed|form)\b|\son[a-z]+\s*=/i.test(markdown)) {
        warn(report, 'conteudo_ativo', `"${shortPath(from)}" tem script, iframe, formulário ou evento (on...) no meio do texto; o leitor tira isso ao mostrar a apostila.`, { caminho: from, nivel: 'info' })
      }
      contentFiles.push({ caminho: `conteudo/${apostila.key}.md`, data: markdown, origem: from })
      units.push({ id: apostila.unitId, name: apostila.title, apostilaKey: apostila.key, files: [] })
    }
    const first = units[0]
    // Módulo sem nome de pasta (apostilas soltas na raiz, ou várias numa pasta de anexos):
    // o nome da unidade; com uma apostila só na pasta de anexos, o nome dela.
    const moduleTitle = module.group.titulo || (module.group.raiz || (module.group.pastaPapel && units.length > 1) ? nome : '') || (first ? first.name : '')
    module.name = clip(module.numero !== null && module.group.padrao
      ? moduleName(prepared.moduleNameTemplate, rotulos.moduloSigla, module.numero, moduleTitle)
      : (moduleTitle || `${rotulos.modulo} ${modules.indexOf(module) + 1}`), 200)
    module.units = units
  }

  // Módulo sem unidade (o aviso diz o que entrou nele) e unidade sem nada para os alunos
  // (recusada, como a pasta vazia: unitGroups.js).
  const forStudents = (module) => library.filter((item) => item.moduleId === module.id && !item.hidden && !item.dropped).length
  modules.filter((module) => !module.units.length && !module.apostilas.length).forEach((module) => {
    const visible = forStudents(module)
    warn(report, 'modulo_sem_apostila', `A pasta "${shortPath(module.group.folder || root || '.')}" não tem apostila (.md ou .html fora das pastas de anexos, imagens e do professor); ${visible ? `o módulo entrou só com os arquivos para baixar (${formatCount(visible)} na Biblioteca dele).` : 'o módulo entrou sem nada que os alunos vejam; confira a pasta.'}`, { caminho: module.group.folder })
  })
  if (!modules.some((module) => module.units.length || module.apostilas.length || forStudents(module)) && !library.some((item) => item.moduleId === '' && !item.hidden)) {
    throw noUnits(report, rotulos, prepared.profile.modulos.prefixos[0])
  }

  // Imagens que nenhuma apostila cita ficam de fora (o servidor também não grava mídia sem dono).
  files.forEach((file) => {
    if (roleOf.has(file) || images.has(file) || special.has(file) || htmlSupport.has(file) || placed.has(file)) return
    const ext = extensionOf(file.caminho)
    if (IMAGE_EXTENSIONS.has(ext) || OTHER_IMAGE_EXTENSIONS.has(ext)) {
      leaveOut(report, file.caminho, 'imagem que nenhuma apostila cita')
      warn(report, 'imagem_nao_citada', `A imagem "${shortPath(file.caminho)}" não é citada por nenhuma apostila e ficou de fora.`, { caminho: file.caminho, nivel: 'info' })
    } else if (HTML_EXTENSIONS.has(ext) || MARKDOWN_EXTENSIONS.has(ext)) {
      // apostila ignorada ou de fora: já está no relatório
    }
  })
  files.filter((file) => htmlSupport.has(file) && !placed.has(file) && !images.has(file)).forEach((file) => {
    leaveOut(report, file.caminho, 'parte da versão HTML (estilo, programa ou imagem da página)')
  })

  // --- arquivos do pacote, com os limites ------------------------------------------------------
  const { packageFiles, biblioteca, total } = await assemblePackageFiles({ contentFiles, images, library, limits, report, tryRead, sigla })

  // --- manifesto da pasta ------------------------------------------------------------------
  if (manifestFile) {
    report.manifesto = await checkFolderManifest({ manifestFile, files, index, root, readText, tryRead, report })
  }

  // O material escondido dos alunos (versão do professor, apoio da equipe, simulador, página
  // e apostila só em HTML) fica guardado no curso com hidden: true, o único campo do formato
  // v1 para isso. Hoje a Biblioteca da turma também não lista o que está escondido, nem para a
  // equipe (o servidor tira esses itens da lista quando há curso e turma); o relatório diz
  // isso e traz a lista, em vez de prometer que o professor acha o arquivo na Biblioteca.
  const hiddenCount = biblioteca.filter((entry) => entry.hidden).length
  if (hiddenCount) {
    warn(report, 'escondidos_guardados', `Guardados no curso e escondidos dos alunos: ${formatCount(hiddenCount)} (lista em "Só para a equipe"). Por enquanto a Biblioteca da turma não mostra o que está escondido, nem para a equipe: para usar esses arquivos agora, abra-os da pasta original.`)
  }

  // --- manifesto do pacote ---------------------------------------------------------------------
  const structure = modules.map((module) => ({ id: module.id, name: module.name, units: module.units }))
  const disciplina = { id: sigla, nome: clip(nome, 60), cor: '' }
  if (report.unidade.cargaHoraria !== undefined) disciplina.cargaHoraria = report.unidade.cargaHoraria
  if (report.unidade.docente) disciplina.professor = report.unidade.docente
  disciplina.modulos = structure.map((module) => module.id).slice(0, 60)
  const manifest = {
    versaoApp: '',
    exportadoEm: now,
    origem: { tipo: 'material-externo', perfil: prepared.profile.id, nome: clip(layout.nome || root || '', 200) },
    curso: {
      codigo: sigla,
      name: nome,
      description: report.unidade.objetivo || '',
      structure,
      disciplinas: [disciplina],
    },
    avaliacoes: {},
    biblioteca,
    questoes: [],
    turmasModelo: [],
    // No formato v1, foraDoPacote é "citado no curso e que faltava na instalação de origem"
    // (a prévia do servidor avisa com essa frase). O que a importação deixou de fora da pasta
    // fica no relatório (report.foraDoPacote e o .txt), que a tela mostra antes de enviar.
    foraDoPacote: [],
  }

  report.modulos = modules.map((module) => ({
    id: module.id,
    nome: module.name,
    pasta: module.group.folder,
    unidades: module.units.map((unit) => ({ nome: unit.name, chave: unit.apostilaKey })),
    biblioteca: biblioteca.filter((entry) => entry.moduleId === module.id).length,
  }))
  report.contagens = {
    ...report.contagens,
    modulos: structure.length,
    unidades: structure.reduce((sum, module) => sum + module.units.length, 0),
    imagens: packageFiles.filter((file) => file.caminho.startsWith('midia/imagens/')).length,
    biblioteca: biblioteca.length,
    escondidos: biblioteca.filter((entry) => entry.hidden).length,
    foraDoPacote: report.foraDoPacote.length,
    ligacoes: ligacoes.length,
    avisos: report.avisos.filter((item) => item.nivel === 'aviso').length,
    bytes: total,
  }
  return { manifest, files: packageFiles, report, capacidades: fichaData.capacidades, ligacoes }
}

// Plano e .iclass-curso.zip de uma vez: { ...plano, blob, manifest (com a lista de
// arquivos), bytes }. Os erros do zipWriter (ZipError) passam como vieram.
export async function buildUnitPackage(source, options = {}) {
  const plan = await planUnitPackage(source, options)
  const built = await buildCoursePackageZip({ manifest: plan.manifest, files: plan.files }, { date: options.now ? new Date(options.now) : undefined })
  return { ...plan, blob: built.blob, manifest: built.manifest, bytes: built.bytes }
}
