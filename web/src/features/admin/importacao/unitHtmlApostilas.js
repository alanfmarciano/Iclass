// Apostilas que só existem em HTML, na importação de material de fora (fase 4, AG9b /
// G3-L1b; D14 e D16 do desenho G3; contrato C-G3-8). Separado do ucPackagePlan.js para ele
// não passar de 800 linhas (regra R8).
// - convertHtmlApostilas: cada apostila HTML passa pelo conversor (a opção convertHtml do
//   plano; o padrão é o materialConverter.js, carregado só quando há DOMParser). As imagens
//   que ele extrai viram arquivos virtuais da pasta; os avisos dele vão para o relatório.
// - placeHtmlApostilas: a apostila que não virou unidade (sem conversor, ou a conversão
//   falhou) vai num ZIP com o que a página usa, na Biblioteca do módulo, escondida dos alunos;
//   a convertida com partes interativas também deixa a página original num ZIP escondido.
import { bytesOf } from './sha256.js'
import { URL_SCHEME, baseName, clip, decodeText, dirName, htmlLocalReferences, htmlTitle, humanize, isPlainObject, joinRelative, lookupKey, shortPath, splitTarget, stemOf } from './materialText.js'
import { warn } from './unitReport.js'

// modules: os módulos do plano, com apostilas [{ file, html }]; converter: a opção
// convertHtml (função, ou null); useDefault: vale o conversor do IClass quando não há
// converter; readText e tryRead: as leituras do plano; index: lookupKey -> arquivo.
// Marca cada apostila HTML com markdown e keepOriginal (convertida), fallback
// ('sem_conversor' ou 'falhou', com erro) ou skip (não pôde ser lida), e htmlText e title.
// Devolve os arquivos que o conversor criou (lookupKey -> { caminho, data, virtual: true }).
export async function convertHtmlApostilas({ modules, converter, useDefault, readText, tryRead, index, report }) {
  const virtualFiles = new Map() // caminho (lookupKey) -> { caminho, data, virtual: true }
  let convertHtml = converter
  let builtInConverter = null
  for (const module of modules) {
    for (const apostila of module.apostilas) {
      if (!apostila.html) continue
      const htmlText = await readText(apostila.file)
      if (htmlText === null) { apostila.skip = true; continue }
      apostila.htmlText = htmlText
      apostila.title = htmlTitle(htmlText)
      if (!convertHtml && useDefault) {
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
          if (item.caminho === fileKey && ['codificacao_trocada', 'codificacao_duvidosa', 'codificacao_mista'].includes(item.codigo)) report.avisos.splice(position, 1)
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
  return virtualFiles
}

// O que a página HTML usa (estilo, programa, fonte e imagem) e o ZIP da apostila que não
// virou unidade (ou da página original da convertida com partes interativas). roleOf,
// addLibrary e uploadNameFor são os do plano; isPageSupport(arquivo) diz se ele vai junto da
// página. Devolve o conjunto dos arquivos que só servem às páginas HTML.
export function placeHtmlApostilas({ modules, index, roleOf, addLibrary, uploadNameFor, isPageSupport, report }) {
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
      const used = localTargets(apostila.htmlText, apostila.file.caminho).filter(isPageSupport)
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
  return htmlSupport
}
