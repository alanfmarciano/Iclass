// Página web isolada na importação de material de fora (fase 4, AG9c; decisão do Alan de
// 01/12/2026: a apostila web abre "como ela é, isolada", dentro do IClass, numa área
// protegida sem internet e sem acesso aos dados do IClass). Separado do ucPackagePlan.js
// para ele não passar de 800 linhas (regra R8).
//
// Critério (o mínimo que entrega a decisão sem perder o que já existia):
// - a apostila HTML RICA vira "página web": é ela que o aluno abre por padrão, num iframe
//   isolado (routes/paginasWeb.js). Rica = tem programa (<script>, on...), estilo próprio
//   (<style>, folha de estilo), partes interativas (campos, botões, canvas, áudio, vídeo,
//   iframe) ou declara seções e atividades para o progresso (data-iclass-secao,
//   data-iclass-atividade). HTML simples (só texto, tabelas e imagens) continua só
//   convertido em texto, como no AG9b: no leitor do IClass ele fica melhor (tema, tamanho
//   da letra, anotações);
// - a conversão em texto (materialConverter.js, AG9b) continua: o texto convertido é o da
//   unidade (busca, anotações, impressão, Caderno) e fica no leitor como "Versão em texto".
//   A página que não se converte (montada por programa, quase toda interativa) entra assim
//   mesmo, com um texto curto no lugar (antes ela ia escondida num ZIP);
// - apostila com .md e também a versão HTML: vale o .md como texto, e a versão HTML rica
//   (a principal antes da '_autocontido') vira a página web da mesma unidade;
// - simulador (pasta de simuladores com uma página .html) vira uma unidade "página web"
//   do módulo, só com o texto curto;
// - o professor que não quer a página web importa com paginaWeb: false (só o texto, como no
//   AG9b; a tela de importação, A5, oferece a escolha).
//
// A página vai num ZIP próprio (midia/uploads/<nome>.pagina-web.zip) com a entrada, o que ela
// cita por caminho relativo (HTML, CSS com url() e @import, caminhos inteiros escritos no
// JS) e os arquivos de página (estilo, programa, imagem, fonte, som) da pasta dela e das
// subpastas. Só o que é DA UNIDADE (revisão do AG9c, pageMembers): página de outra apostila,
// o índice e a subpasta de outra página web (simulador) não entram, mesmo com link, porque o
// token de uma unidade serve qualquer arquivo do ZIP dela. Nunca entram também: material do
// professor (pasta ou nome), programa, ficha, manifesto, Markdown, PDF e o que a área
// protegida não serve; anexo só quando a página o cita (e ele continua na Biblioteca). A unidade ganha em files o item
// { type: 'pagina-web', path: '/uploads/<nome>', entrada, secoes, atividades }, que o servidor
// confere (utils/paginaWeb.js) e o import do pacote reescreve se o nome do arquivo mudar.
import { buildZip, extensionOf } from './zipWriter.js'
import { URL_SCHEME, baseName, clip, compareNames, dirName, formatCount, htmlTaggedReferences, htmlTitle, humanize, joinRelative, lookupKey, shortPath, splitTarget, stemOf } from './materialText.js'
import { leaveOut, warn } from './unitReport.js'

// O que a área protegida serve (CONTENT_TYPES de backend/utils/paginaWeb.js), menos o PDF: o
// navegador não abre PDF numa página em sandbox (o Chromium recusa), então o PDF da apostila
// fica na Biblioteca, como antes (AG9a).
export const PAGINA_WEB_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.css', '.js', '.mjs', '.json', '.map', '.txt', '.csv', '.xml', '.vtt', '.svg',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp', '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.wav', '.ogg', '.oga', '.m4a', '.mp4', '.webm', '.ogv', '.wasm'])
// Da pasta da página entram sozinhos só os arquivos de página; vídeo só quando citado.
const FOLDER_EXTENSIONS = new Set([...PAGINA_WEB_EXTENSIONS].filter((ext) => !['.mp4', '.webm', '.ogv'].includes(ext)))
const PARSED_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.css', '.js', '.mjs', '.svg'])
export const PAGINA_WEB_ITEM_ID = /^[A-Za-z0-9_.:-]{1,100}$/
export const MAX_PAGINA_WEB_ITEMS = 200
const MAX_PAGE_FILES = 2000
export const PAGINA_WEB_STUB = 'Esta unidade é um material interativo (página web) e não tem versão em texto. Ela abre no leitor, numa área protegida, sem internet.'

const RICH_HTML = /<script\b|<style\b|<link\b[^>]*\bstylesheet\b|<(?:input|select|textarea|button|canvas|iframe|audio|video)\b|\son[a-z]+\s*=|\bdata-iclass-(?:secao|atividade)\s*=/i

export function isRichHtml(html) {
  return RICH_HTML.test(String(html || ''))
}

// Ids que a página declara para a ponte de progresso: data-iclass-secao="..." e
// data-iclass-atividade="..." ([A-Za-z0-9_.:-], até 100 caracteres; no máximo 200 de cada).
export function declaredItems(htmlTexts) {
  const secoes = []
  const atividades = []
  const invalidos = []
  const attribute = /\bdata-iclass-(secao|atividade)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+))/gi
  for (const text of htmlTexts) {
    for (const match of String(text || '').matchAll(attribute)) {
      const id = (match[2] ?? match[3] ?? match[4] ?? '').trim()
      const list = match[1].toLowerCase() === 'secao' ? secoes : atividades
      if (!PAGINA_WEB_ITEM_ID.test(id)) { if (!invalidos.includes(id)) invalidos.push(id); continue }
      if (!list.includes(id) && list.length < MAX_PAGINA_WEB_ITEMS) list.push(id)
    }
  }
  return { secoes, atividades, invalidos }
}

// Destinos locais citados por um arquivo de página (relativos a ele): [{ raw, kind }], kind
// 'link' (a, area: o aluno clica e a página troca), 'quadro' (iframe, frame: outra página
// dentro dela) ou 'recurso' (o resto: imagem, estilo, programa, fonte, som...).
const LINK_TAGS = new Set(['a', 'area'])
const FRAME_TAGS = new Set(['iframe', 'frame'])
function references(text, ext) {
  const out = []
  const value = String(text || '')
  const add = (raw, kind = 'recurso') => out.push({ raw, kind })
  const cssUrls = (css) => {
    for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi)) add(match[1] ?? match[2] ?? match[3] ?? '')
    for (const match of css.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/gi)) add(match[1] ?? match[2] ?? '')
  }
  if (ext === '.css') { cssUrls(value); return out }
  if (ext === '.js' || ext === '.mjs') return out
  htmlTaggedReferences(value).forEach(({ tag, value: raw }) => add(raw, LINK_TAGS.has(tag) ? 'link' : FRAME_TAGS.has(tag) ? 'quadro' : 'recurso'))
  for (const match of value.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    String(match[1] ?? match[2] ?? '').split(',').forEach((part) => add(part.trim().split(/\s+/)[0] || ''))
  }
  cssUrls(value)
  for (const match of value.matchAll(/\b(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) add(match[1])
  return out
}

// Caminhos inteiros escritos no programa ('imagens/passo-1.png'): o navegador resolve a
// partir da página, não do .js. Caminho montado em pedaços ('img/' + n) não é achado.
function scriptPaths(text) {
  const out = []
  for (const match of String(text || '').matchAll(/["'`]((?:\.{1,2}\/)?[A-Za-z0-9_\-./%]{1,300}\.[A-Za-z0-9]{1,5})["'`]/g)) out.push(match[1])
  return out
}

const isHtmlPath = (caminho) => /\.x?html?$/i.test(caminho)
const folderPrefix = (folder) => (folder ? `${folder}/` : '')

// Os arquivos da página: a entrada, o que ela cita (de arquivo em arquivo) e os arquivos de
// página da pasta dela. isExcluded(arquivo): professor, programa, ficha... nunca entram.
// O que é de outra unidade nunca entra (o token de uma unidade não pode servir outra, que
// pode estar bloqueada para o aluno): otherEntries são as entradas e versões das outras
// apostilas do pacote, e ownerFolder(caminho) diz de qual pasta de página web (a mais funda
// que contém o caminho) o arquivo é. Por isso:
// - página HTML e destino de link ou quadro só entram de dentro da pasta da própria página
//   (o "Anterior/Próximo" e o índice do pacote não puxam as outras apostilas para o ZIP);
// - recurso citado (estilo, programa, imagem) entra de qualquer pasta (a pasta comum assets/);
// - da varredura da pasta fica de fora a subpasta de outra página web (um simulador).
// Devolve { members, missing (citados que não estão no pacote), fora (links e quadros que
// não entram: outra unidade ou fora da pasta), quadros (iframe local: não abre na área
// protegida) }.
async function pageMembers({ entry, folder, index, files, readText, isExcluded, isAttachment, otherEntries, ownerFolder }) {
  const allowed = (file) => file && !isExcluded(file) && !otherEntries.has(file) && PAGINA_WEB_EXTENSIONS.has(extensionOf(file.caminho))
  const prefix = folderPrefix(folder)
  const ownFolder = (caminho) => caminho.startsWith(prefix) && ownerFolder(caminho) === folder
  const members = [entry]
  const seen = new Set([entry])
  const entryFolder = dirName(entry.caminho)
  const missing = []
  const fora = []
  const quadros = []
  const local = (raw) => {
    const { path } = splitTarget(raw)
    return path && !URL_SCHEME.test(path) && !path.startsWith('/') && !path.startsWith('#') ? path : ''
  }
  const consider = (from, raw, kind) => {
    const path = local(raw)
    if (!path) return null
    const caminho = joinRelative(from, path)
    if (caminho === null) return null
    if (kind === 'quadro') quadros.push(raw)
    const document = kind !== 'recurso' || isHtmlPath(caminho)
    const target = index.get(lookupKey(caminho)) || null
    if (document && (!ownFolder(caminho) || (target && otherEntries.has(target)))) {
      fora.push(raw)
      return null
    }
    if (!target) {
      missing.push(raw)
      return null
    }
    // Link para o que a área protegida não serve (PDF, anexo, material do professor).
    if (document && !allowed(target)) {
      fora.push(raw)
      return null
    }
    return target
  }
  for (let position = 0; position < members.length && members.length < MAX_PAGE_FILES; position += 1) {
    const file = members[position]
    const ext = extensionOf(file.caminho)
    if (!PARSED_EXTENSIONS.has(ext)) continue
    const text = await readText(file)
    if (text === null) continue
    const from = dirName(file.caminho)
    const found = references(text, ext).map(({ raw, kind }) => consider(from, raw, kind))
    if (ext === '.js' || ext === '.mjs') {
      // Caminho escrito no programa: vale a partir da página ou do próprio .js (sem aviso de
      // falta: um texto entre aspas nem sempre é arquivo).
      scriptPaths(text).forEach((raw) => {
        const path = local(raw)
        if (!path) return
        const target = [entryFolder, from].map((base) => joinRelative(base, path)).filter((caminho) => caminho !== null)
          .map((caminho) => ((!isHtmlPath(caminho) || ownFolder(caminho)) ? index.get(lookupKey(caminho)) : null)).find(Boolean)
        found.push(target || null)
      })
    }
    for (const target of found) {
      if (!target || seen.has(target) || !allowed(target)) continue
      seen.add(target)
      members.push(target)
    }
  }
  // A pasta da página e as subpastas (menos a de outra página web e a de anexos, que são da
  // Biblioteca): estilo, programa, imagem, fonte e som que o programa pode montar pelo nome.
  files.filter((file) => !seen.has(file) && ownFolder(file.caminho) && allowed(file) && !isAttachment(file) && FOLDER_EXTENSIONS.has(extensionOf(file.caminho)))
    .sort((a, b) => compareNames(a.caminho, b.caminho))
    .forEach((file) => {
      if (members.length >= MAX_PAGE_FILES) return
      seen.add(file)
      members.push(file)
    })
  const unique = (list) => [...new Set(list)]
  return { members, missing: unique(missing), fora: unique(fora), quadros: unique(quadros) }
}

// Pasta comum de uma lista de caminhos ('a/b/x.html' e 'a/b/c/y.js' -> 'a/b').
function commonFolder(paths) {
  let common = null
  for (const caminho of paths) {
    const parts = caminho.split('/').slice(0, -1)
    if (common === null) { common = parts; continue }
    let size = 0
    while (size < common.length && size < parts.length && common[size] === parts[size]) size += 1
    common = common.slice(0, size)
  }
  return common ? common.join('/') : ''
}

const stubMarkdown = (title) => `# ${title}\n\n${PAGINA_WEB_STUB}\n`

// Passo 1, logo depois da conversão das apostilas HTML (convertHtmlApostilas) e antes das
// chaves: decide quais apostilas viram página web e cria as unidades dos simuladores.
// modules: os do plano (apostilas, inside, roles); readText: a leitura do plano; roleOf: o
// mapa de papéis. apostila.versoes: as outras versões dela (chooseApostilas).
export async function choosePaginasWeb({ modules, readText, roleOf, report }) {
  const forget = (file) => {
    // A versão HTML que antes ficava de fora (html_ignorado) agora entra como página web.
    const key = shortPath(file.caminho)
    report.foraDoPacote = report.foraDoPacote.filter((item) => item.caminho !== key)
    report.avisos = report.avisos.filter((item) => !(item.caminho === key && ['html_ignorado', 'outra_versao'].includes(item.codigo)))
  }
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (apostila.skip) continue
      if (apostila.html) {
        if (!(apostila.fallback || apostila.keepOriginal || isRichHtml(apostila.htmlText))) continue
        apostila.paginaWeb = { entry: apostila.file }
        apostila.keepOriginal = false
        if (apostila.fallback) {
          // Sem texto convertido: a unidade entra com o texto curto, e a página é o que vale.
          apostila.semTexto = apostila.fallback
          apostila.fallback = undefined
          apostila.markdown = stubMarkdown(apostila.title || humanize(stemOf(baseName(apostila.file.caminho))) || 'Página web')
        }
        continue
      }
      const versions = (apostila.versoes || []).filter((file) => /\.x?html?$/i.test(file.caminho))
      for (const file of versions) {
        if (!isRichHtml(await readText(file))) continue
        apostila.paginaWeb = { entry: file }
        forget(file)
        break
      }
    }
    // Simuladores com uma página: unidades "página web" do módulo.
    const groups = new Map()
    for (const file of module.inside || []) {
      const role = module.roles.get(file)
      if (!role || role.role !== 'simulador' || roleOf.has(file)) continue
      if (!groups.has(role.grupo)) groups.set(role.grupo, [])
      groups.get(role.grupo).push(file)
    }
    for (const [grupo, members] of groups) {
      const pages = members.filter((file) => /\.html?$/i.test(file.caminho))
        .sort((a, b) => a.caminho.split('/').length - b.caminho.split('/').length || compareNames(a.caminho, b.caminho))
      const entry = pages.find((file) => /^index\.html?$/i.test(baseName(file.caminho))) || pages[0]
      if (!entry) continue
      const text = await readText(entry)
      const title = clip(htmlTitle(text || '') || humanize(baseName(grupo)) || 'Simulador', 200)
      members.filter((file) => file !== entry).forEach((file) => roleOf.set(file, { tipo: 'pagina_web_parte' }))
      module.apostilas.push({ file: entry, stem: `simulador:${lookupKey(grupo)}`, html: true, simulador: true, title, markdown: stubMarkdown(title), semTexto: 'simulador', paginaWeb: { entry, folder: grupo } })
    }
  }
}

// Passo 2, depois das chaves e antes da Biblioteca: monta o ZIP de cada página web. Os
// arquivos dela ficam fora da Biblioteca (pageFiles) e do "ficou de fora". Devolve
// { uploads: [{ caminho, data, origem, apostila }], pageFiles: Set }.
const quoteList = (list, max = 5) => `${list.slice(0, max).map((raw) => `"${clip(raw, 60)}"`).join(', ')}${list.length > max ? ` e mais ${formatCount(list.length - max)}` : ''}`
export async function buildPaginasWeb({ modules, index, files, readText, tryRead, isExcluded, isAttachment = () => false, uploadNameFor, limits, report }) {
  const uploads = []
  const pageFiles = new Set()
  report.paginasWeb = []
  const all = modules.flatMap((module) => module.apostilas)
  const filesOf = (apostila) => [apostila.file, ...(apostila.versoes || []), apostila.paginaWeb && apostila.paginaWeb.entry].filter(Boolean)
  const folderOf = (apostila) => apostila.paginaWeb.folder ?? dirName(apostila.paginaWeb.entry.caminho)
  const pageFolders = [...new Set(all.filter((apostila) => apostila.paginaWeb).map(folderOf))]
  // A pasta de página web mais funda que contém o caminho (de quem é o arquivo), ou null.
  const ownerFolder = (caminho) => pageFolders.filter((folder) => caminho.startsWith(folderPrefix(folder)))
    .reduce((best, folder) => (best === null || folder.length > best.length ? folder : best), null)
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.paginaWeb || !apostila.key) continue
      const { entry } = apostila.paginaWeb
      const folder = folderOf(apostila)
      const own = new Set(filesOf(apostila))
      const otherEntries = new Set(all.filter((other) => other !== apostila).flatMap(filesOf).filter((file) => !own.has(file)))
      const { members, missing, fora, quadros } = await pageMembers({ entry, folder, index, files, readText, isExcluded, isAttachment, otherEntries, ownerFolder })
      const entries = []
      let total = 0
      for (const member of members) {
        const data = await tryRead(member)
        if (!data) continue
        entries.push({ member, data })
        total += data.length
      }
      if (!entries.length || entries[0].member !== entry) continue
      if (total > limits.maxEntryBytes) {
        warn(report, 'pagina_web_grande', `A página "${shortPath(entry.caminho)}" passa do limite de um arquivo do pacote com tudo o que usa; ${apostila.semTexto ? 'ela ficou de fora.' : 'a unidade ficou só com o texto.'}`, { caminho: entry.caminho })
        leaveOut(report, entry.caminho, 'página web grande demais para o pacote')
        continue
      }
      const base = commonFolder(entries.map((item) => item.member.caminho))
      const inside = (caminho) => (base ? caminho.slice(base.length + 1) : caminho)
      // Os ids da ponte de progresso: só das páginas HTML desta unidade (todas da pasta dela).
      const htmlTexts = []
      for (const item of entries.filter((entryItem) => isHtmlPath(entryItem.member.caminho))) htmlTexts.push((await readText(item.member)) || '')
      const { secoes, atividades, invalidos } = declaredItems(htmlTexts)
      let data
      try {
        data = buildZip(entries.map((item) => ({ path: inside(item.member.caminho), data: item.data })))
      } catch (error) {
        leaveOut(report, entry.caminho, 'não foi possível montar o ZIP da página web')
        continue
      }
      const filename = uploadNameFor(apostila.simulador ? `${folder}/pagina` : entry.caminho, '.pagina-web.zip')
      entries.forEach((item) => pageFiles.add(item.member))
      apostila.paginaWebFile = {
        id: `pw_${apostila.key}`.slice(0, 120),
        name: clip(`${apostila.title || humanize(stemOf(baseName(entry.caminho)))} (página web)`, 200),
        path: `/uploads/${filename}`,
        type: 'pagina-web',
        entrada: inside(entry.caminho),
        secoes,
        atividades,
      }
      uploads.push({ caminho: `midia/uploads/${filename}`, data, origem: entry.caminho, apostila })
      report.paginasWeb.push({ unidade: apostila.title || '', origem: shortPath(entry.caminho), arquivos: entries.length, bytes: data.length, secoes: secoes.length, atividades: atividades.length, semTexto: !!apostila.semTexto })
      const nome = shortPath(entry.caminho)
      warn(report, 'pagina_web', `"${nome}" entrou como página web: o aluno abre a página como ela é, numa área protegida, sem internet (arquivos: ${formatCount(entries.length)}).${apostila.semTexto ? ' Ela não tem versão em texto.' : ' O texto fica como "Versão em texto" no leitor.'}`, { caminho: entry.caminho, nivel: 'info' })
      if (invalidos.length) warn(report, 'pagina_web_id', `"${nome}" declara ids de seção ou atividade fora do padrão (letras sem acento, números e _ . : -, até 100 caracteres), que não contam no progresso: ${quoteList(invalidos.map((id) => clip(id, 40)))}.`, { caminho: entry.caminho })
      if (missing.length) warn(report, 'pagina_web_faltando', `"${nome}": arquivos citados que não estão no pacote (na página, não abrem): ${quoteList(missing)}.`, { caminho: entry.caminho })
      if (quadros.length) warn(report, 'pagina_web_quadro', `"${nome}" mostra outra página dentro dela (iframe): ${quoteList(quadros)}. Na área protegida isso não abre (o quadro fica em branco). Troque por um link para a página; um simulador na pasta de simuladores já vira uma unidade própria do módulo.`, { caminho: entry.caminho })
      const links = fora.filter((raw) => !quadros.includes(raw))
      if (links.length) warn(report, 'pagina_web_links', `"${nome}": links que não abrem dentro da página (outra apostila ou unidade, fora da pasta dela, PDF ou anexo): ${quoteList(links)}. Cada unidade abre só a própria página; o aluno passa de uma unidade para outra pelo leitor do IClass, e PDF e anexos ficam na Biblioteca.`, { caminho: entry.caminho, nivel: 'info' })
    }
  }
  return { uploads, pageFiles }
}
