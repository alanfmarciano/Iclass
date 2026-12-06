// Apostilas de uma pasta de módulo na importação de material de fora (fase 4, AG9a /
// G3-L1b): várias versões da mesma apostila (Markdown, HTML principal, HTML autocontido)
// viram uma unidade só. Vale o Markdown; entre dois HTML, o nome sem sufixo de versão do
// perfil (sufixosVersao). Um HTML com outro nome e o mesmo título de um Markdown da pasta
// também é versão dele. O que fica de lado vai para o relatório.
import { extensionOf } from './zipWriter.js'
import { baseName, compareNames, firstHeading, foldName, htmlTitle, shortPath, stemOf } from './materialText.js'
import { leaveOut, warn } from './unitReport.js'

export const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
export const HTML_EXTENSIONS = new Set(['.html', '.htm', '.xhtml'])

const isMarkdown = (file) => MARKDOWN_EXTENSIONS.has(extensionOf(file.caminho))
const foldedStem = (file) => foldName(stemOf(baseName(file.caminho)))

// candidates: os .md e .html livres da pasta do módulo; versionStem: de fileRoles
// (unitFolder.js); readText(arquivo): texto ou null (cacheado pelo plano); roleOf: o mapa de
// papéis do plano (a versão deixada de lado ganha { tipo: 'versao_ignorada', of }).
// Devolve [{ file, stem, versoes }] na ordem de chegada (stem é o nome do grupo de versões;
// versoes, as outras versões deixadas de lado, na ordem de preferência: a página web do
// AG9c procura nelas a versão HTML rica de uma apostila .md).
export async function chooseApostilas({ candidates, versionStem, readText, report, roleOf }) {
  const byStem = new Map()
  candidates.forEach((file) => {
    const stem = versionStem(stemOf(baseName(file.caminho)))
    if (!byStem.has(stem)) byStem.set(stem, [])
    byStem.get(stem).push(file)
  })
  const suffixed = (file) => foldedStem(file) !== versionStem(stemOf(baseName(file.caminho)))
  const setAside = (file, first) => {
    roleOf.set(file, { tipo: 'versao_ignorada', of: first })
    if (HTML_EXTENSIONS.has(extensionOf(file.caminho)) && isMarkdown(first)) {
      leaveOut(report, file.caminho, 'versão HTML de uma apostila que existe em Markdown')
      warn(report, 'html_ignorado', `"${shortPath(file.caminho)}" é a versão HTML de "${shortPath(first.caminho)}"; vale o Markdown.`, { caminho: file.caminho, nivel: 'info' })
    } else if (foldedStem(file) !== foldedStem(first)) {
      leaveOut(report, file.caminho, 'outra versão de uma apostila')
      warn(report, 'outra_versao', `"${shortPath(file.caminho)}" é outra versão de "${shortPath(first.caminho)}"; valeu "${shortPath(first.caminho)}".`, { caminho: file.caminho, nivel: 'info' })
    } else {
      leaveOut(report, file.caminho, 'apostila repetida com o mesmo nome')
      warn(report, 'apostila_repetida', `"${shortPath(file.caminho)}" tem o mesmo nome de "${shortPath(first.caminho)}"; valeu "${shortPath(first.caminho)}".`, { caminho: file.caminho })
    }
  }
  let chosen = []
  for (const [stem, list] of byStem) {
    list.sort((a, b) => (isMarkdown(b) - isMarkdown(a)) || (suffixed(a) - suffixed(b)) || compareNames(a.caminho, b.caminho))
    const [first, ...rest] = list
    rest.forEach((file) => setAside(file, first))
    chosen.push({ file: first, stem, versoes: rest })
  }
  // Mesmo título: 'apostila.md' e 'SA1_apostila_completa.html', os dois "Algoritmos".
  if (chosen.some((item) => isMarkdown(item.file)) && chosen.some((item) => !isMarkdown(item.file))) {
    const markdownTitles = new Map()
    for (const item of chosen.filter((entry) => isMarkdown(entry.file))) {
      const title = foldName(firstHeading((await readText(item.file)) || ''))
      if (title && !markdownTitles.has(title)) markdownTitles.set(title, item)
    }
    const kept = []
    for (const item of chosen) {
      const title = isMarkdown(item.file) ? '' : foldName(htmlTitle((await readText(item.file)) || ''))
      if (title && markdownTitles.has(title)) {
        const markdown = markdownTitles.get(title)
        setAside(item.file, markdown.file)
        markdown.versoes.push(item.file, ...item.versoes)
      } else kept.push(item)
    }
    chosen = kept
  }
  return chosen
}
