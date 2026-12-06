// Arquivos do pacote da importação de material de fora (fase 4, AG9a / G3-L1b): as
// apostilas convertidas, as imagens citadas e os itens da Biblioteca (sozinhos ou dentro de
// um ZIP), com a assinatura de cada arquivo conferida e os limites do pacote
// (COURSE_PACKAGE_LIMITS do zipWriter.js). O que não cabe ou não confere fica de fora,
// com o motivo no relatório: um arquivo ruim nunca derruba o pacote inteiro.
import { PACKAGE_IMAGE_EXTENSIONS, buildZip, extensionOf, formatMb, signatureMatches } from './zipWriter.js'
import { baseName, clip, formatCount, shortPath } from './materialText.js'
import { leaveOut, warn } from './unitReport.js'

const IMAGE_EXTENSIONS = new Set(PACKAGE_IMAGE_EXTENSIONS)

// ------------------------------------------------------------------ biblioteca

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

export function libraryType(ext) {
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  if (['.mp4', '.webm', '.mov'].includes(ext)) return 'video'
  if (ext === '.zip') return 'zip'
  if (['.doc', '.docx', '.odt'].includes(ext)) return 'doc'
  if (['.xls', '.xlsx', '.ods', '.csv'].includes(ext)) return 'sheet'
  return 'other'
}

// contentFiles: [{ caminho (conteudo/<chave>.md), data (texto), origem }]; images: Map
// arquivo -> caminho dentro de midia/imagens/; library: os itens planejados ({ moduleId,
// members, zip, zipBase?, hidden, name, originalName, description, filename, origem, dropped });
// tryRead(arquivo): bytes ou null (o erro já foi para o relatório); extras: arquivos já
// montados que vão para midia/uploads sem item na Biblioteca ({ caminho, data, origem }: o ZIP
// de cada página web, AG9c, citado pela unidade). Devolve { packageFiles (o que
// buildCoursePackageZip recebe), biblioteca (manifest.biblioteca), total (bytes), extrasFora
// (caminhos dos extras que não couberam) }.
export async function assemblePackageFiles({ contentFiles, images, library, limits, report, tryRead, sigla, extras = [] }) {
const packageFiles = []
let total = 0
const budgetFor = (size, caminho) => {
  if (size > limits.maxEntryBytes) {
    leaveOut(report, caminho, 'grande demais para o pacote')
    warn(report, 'grande_demais', `"${shortPath(caminho)}" é grande demais para o pacote (${formatMb(size)}; o limite é ${formatMb(limits.maxEntryBytes)}).`, { caminho })
    return false
  }
  if (total + size > Math.min(limits.maxTotalBytes, limits.maxBytes - 1024 * 1024) || packageFiles.length + 2 > limits.maxEntries) {
    leaveOut(report, caminho, 'o pacote passaria do limite')
    warn(report, 'limite_pacote', `"${shortPath(caminho)}" ficou de fora porque o pacote passaria do limite (tamanho máximo: ${formatMb(limits.maxBytes)}; número máximo de arquivos: ${formatCount(limits.maxEntries)}).`, { caminho })
    return false
  }
  total += size
  return true
}
const encoder = new TextEncoder()
for (const item of contentFiles) {
  const data = encoder.encode(item.data)
  if (budgetFor(data.length, item.origem)) packageFiles.push({ caminho: item.caminho, data })
}
const extrasFora = new Set()
for (const item of extras) {
  if (budgetFor(item.data.length, item.origem)) packageFiles.push({ caminho: item.caminho, data: item.data })
  else extrasFora.add(item.caminho)
}
for (const [file, rel] of images) {
  const data = file.virtual ? file.data : await tryRead(file)
  if (!data) continue
  if (!signatureMatches(data, extensionOf(file.caminho))) {
    leaveOut(report, file.caminho, 'o conteúdo não é do tipo que o nome diz')
    warn(report, 'tipo_trocado', `A imagem "${shortPath(file.caminho)}" não é do tipo que o nome diz (arquivo corrompido ou com a extensão trocada) e ficou de fora.`, { caminho: file.caminho })
    continue
  }
  if (budgetFor(data.length, file.caminho)) packageFiles.push({ caminho: `midia/imagens/${rel}`, data })
}
const biblioteca = []
for (const item of library) {
  if (item.dropped) continue
  let data
  if (item.zip) {
    // Dentro do ZIP, os caminhos ficam a partir da pasta comum (ou de item.zipBase), para
    // os links relativos da página continuarem valendo depois de extrair.
    const base = typeof item.zipBase === 'string' ? item.zipBase : commonFolder(item.members.map((member) => member.caminho))
    const entries = []
    for (const member of item.members) {
      const bytes = await tryRead(member)
      if (bytes) entries.push({ path: base && member.caminho.startsWith(`${base}/`) ? member.caminho.slice(base.length + 1) : member.caminho, data: bytes })
    }
    if (!entries.length) continue
    try {
      data = buildZip(entries)
    } catch (error) {
      leaveOut(report, item.origem, 'não foi possível montar o ZIP')
      continue
    }
  } else {
    data = await tryRead(item.members[0])
    if (!data) continue
    if (!signatureMatches(data, extensionOf(item.filename))) {
      leaveOut(report, item.origem, 'o conteúdo não é do tipo que o nome diz')
      warn(report, 'tipo_trocado', `"${shortPath(item.origem)}" não é do tipo que o nome diz (arquivo corrompido ou com a extensão trocada) e ficou de fora.`, { caminho: item.origem })
      continue
    }
  }
  if (!budgetFor(data.length, item.origem)) continue
  packageFiles.push({ caminho: `midia/uploads/${item.filename}`, data })
  const ext = extensionOf(item.filename)
  const entry = {
    kind: 'file',
    moduleId: item.moduleId,
    name: item.name,
    originalName: clip(item.originalName || baseName(item.origem) || item.filename, 255),
    filename: item.filename,
    url: `/uploads/${item.filename}`,
    type: libraryType(ext),
    ext,
    size: data.length,
    description: clip(item.description || '', 500),
    tags: [sigla],
  }
  if (item.hidden) entry.hidden = true
  biblioteca.push(entry)
  report.biblioteca.push({ nome: entry.name, arquivo: entry.filename, origem: shortPath(item.origem), modulo: item.moduleId, escondido: !!item.hidden, compactado: !!item.zip })
}
  return { packageFiles, biblioteca, total, extrasFora }
}
