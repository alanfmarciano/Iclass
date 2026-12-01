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
// subpastas. Nunca entram: material do professor (pasta ou nome), programa, ficha, manifesto,
// Markdown e o que a área protegida não serve. A unidade ganha em files o item
// { type: 'pagina-web', path: '/uploads/<nome>', entrada, secoes, atividades }, que o servidor
// confere (utils/paginaWeb.js) e o import do pacote reescreve se o nome do arquivo mudar.
import { buildZip, extensionOf } from './zipWriter.js'
import { URL_SCHEME, baseName, clip, compareNames, dirName, formatCount, htmlLocalReferences, htmlTitle, humanize, joinRelative, lookupKey, shortPath, splitTarget, stemOf } from './materialText.js'
import { leaveOut, warn } from './unitReport.js'

// O que a área protegida serve (CONTENT_TYPES de backend/utils/paginaWeb.js).
export const PAGINA_WEB_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.css', '.js', '.mjs', '.json', '.map', '.txt', '.csv', '.xml', '.vtt', '.svg',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp', '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.wav', '.ogg', '.oga', '.m4a', '.mp4', '.webm', '.ogv', '.pdf', '.wasm'])
// Da pasta da página entram sozinhos só os arquivos de página; PDF e vídeo só quando citados.
const FOLDER_EXTENSIONS = new Set([...PAGINA_WEB_EXTENSIONS].filter((ext) => !['.pdf', '.mp4', '.webm', '.ogv'].includes(ext)))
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

// Destinos locais citados por um arquivo de página (relativos a ele).
function references(text, ext) {
  const out = []
  const value = String(text || '')
  const cssUrls = (css) => {
    for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi)) out.push(match[1] ?? match[2] ?? match[3] ?? '')
    for (const match of css.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/gi)) out.push(match[1] ?? match[2] ?? '')
  }
  if (ext === '.css') { cssUrls(value); return out }
  if (ext === '.js' || ext === '.mjs') return out
  htmlLocalReferences(value).forEach((raw) => out.push(raw))
  for (const match of value.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    String(match[1] ?? match[2] ?? '').split(',').forEach((part) => out.push(part.trim().split(/\s+/)[0] || ''))
  }
  cssUrls(value)
  for (const match of value.matchAll(/\b(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) out.push(match[1])
  return out
}

// Caminhos inteiros escritos no programa ('imagens/passo-1.png'): o navegador resolve a
// partir da página, não do .js. Caminho montado em pedaços ('img/' + n) não é achado.
function scriptPaths(text) {
  const out = []
  for (const match of String(text || '').matchAll(/["'`]((?:\.{1,2}\/)?[A-Za-z0-9_\-./%]{1,300}\.[A-Za-z0-9]{1,5})["'`]/g)) out.push(match[1])
  return out
}

// Os arquivos da página: a entrada, o que ela cita (de arquivo em arquivo) e os arquivos de
// página da pasta dela. isExcluded(arquivo): professor, programa, ficha... nunca entram.
async function pageMembers({ entry, folder, index, files, readText, isExcluded }) {
  const allowed = (file) => file && !isExcluded(file) && PAGINA_WEB_EXTENSIONS.has(extensionOf(file.caminho))
  const members = [entry]
  const seen = new Set([entry])
  const entryFolder = dirName(entry.caminho)
  const missing = []
  const resolve = (from, raw) => {
    const { path } = splitTarget(raw)
    if (!path || URL_SCHEME.test(path) || path.startsWith('/') || path.startsWith('#')) return null
    const target = joinRelative(from, path)
    return target !== null ? index.get(lookupKey(target)) || null : null
  }
  for (let position = 0; position < members.length && members.length < MAX_PAGE_FILES; position += 1) {
    const file = members[position]
    const ext = extensionOf(file.caminho)
    if (!PARSED_EXTENSIONS.has(ext)) continue
    const text = await readText(file)
    if (text === null) continue
    const found = references(text, ext).map((raw) => {
      const target = resolve(dirName(file.caminho), raw)
      const { path } = splitTarget(raw)
      if (!target && path && !URL_SCHEME.test(path) && !path.startsWith('/') && joinRelative(dirName(file.caminho), path) !== null) missing.push(raw)
      return target
    })
    if (ext === '.js' || ext === '.mjs') {
      scriptPaths(text).forEach((raw) => found.push(resolve(entryFolder, raw) || resolve(dirName(file.caminho), raw)))
    }
    for (const target of found) {
      if (!target || seen.has(target) || !allowed(target)) continue
      seen.add(target)
      members.push(target)
    }
  }
  // A pasta da página e as subpastas: estilo, programa, imagem, fonte e som que o programa
  // pode montar pelo nome.
  const prefix = folder ? `${folder}/` : ''
  files.filter((file) => file.caminho.startsWith(prefix) && !seen.has(file) && allowed(file) && FOLDER_EXTENSIONS.has(extensionOf(file.caminho)))
    .sort((a, b) => compareNames(a.caminho, b.caminho))
    .forEach((file) => {
      if (members.length >= MAX_PAGE_FILES) return
      seen.add(file)
      members.push(file)
    })
  return { members, missing: [...new Set(missing)] }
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
export async function buildPaginasWeb({ modules, index, files, readText, tryRead, isExcluded, uploadNameFor, limits, report }) {
  const uploads = []
  const pageFiles = new Set()
  report.paginasWeb = []
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.paginaWeb || !apostila.key) continue
      const { entry } = apostila.paginaWeb
      const folder = apostila.paginaWeb.folder ?? dirName(entry.caminho)
      const { members, missing } = await pageMembers({ entry, folder, index, files, readText, isExcluded })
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
      const htmlTexts = []
      for (const item of entries.filter((entryItem) => /\.x?html?$/i.test(entryItem.member.caminho))) htmlTexts.push((await readText(item.member)) || '')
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
      warn(report, 'pagina_web', `"${shortPath(entry.caminho)}" entrou como página web: o aluno abre a página como ela é, numa área protegida, sem internet (${formatCount(entries.length)} ${entries.length === 1 ? 'arquivo' : 'arquivos'}).${apostila.semTexto ? ' Ela não tem versão em texto.' : ' O texto fica como "Versão em texto" no leitor.'}`, { caminho: entry.caminho, nivel: 'info' })
      if (invalidos.length) warn(report, 'pagina_web_id', `"${shortPath(entry.caminho)}" declara ids de seção ou atividade fora do padrão (letras sem acento, números e _ . : -, até 100 caracteres): ${invalidos.slice(0, 5).map((id) => `"${clip(id, 40)}"`).join(', ')}; eles não contam no progresso.`, { caminho: entry.caminho })
      if (missing.length) warn(report, 'pagina_web_faltando', `"${shortPath(entry.caminho)}" cita ${missing.slice(0, 5).map((raw) => `"${clip(raw, 60)}"`).join(', ')}${missing.length > 5 ? ` e mais ${formatCount(missing.length - 5)}` : ''}, que não ${missing.length === 1 ? 'está' : 'estão'} na pasta; na página, ${missing.length === 1 ? 'esse arquivo não abre' : 'esses arquivos não abrem'}.`, { caminho: entry.caminho })
    }
  }
  return { uploads, pageFiles }
}
