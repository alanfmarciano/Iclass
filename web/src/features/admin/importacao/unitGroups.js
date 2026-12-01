// Grupos da pasta de unidade (fase 4, AG9a / G3-L1b; D15 do desenho G3): quais pastas viram
// módulo e quais arquivos vão para a Biblioteca do curso. Usado pelo ucPackagePlan.js; todo
// nome de pasta e rótulo vem do perfil de importação (validateProfile, unitFolder.js).
//
// Regra das decisões do coordenador ("Produto para qualquer escola"): nome diferente vira
// aviso no relatório, nunca recusa do pacote. Por isso:
// - pasta de módulo ('SA1', 'SA01', 'sa-1') vira módulo;
// - pasta que agrupa pastas de módulo ('U/SAs/SA1' ou 'U/Materiais/SA1', com a ficha em
//   'U') é descida, mesmo com nome de papel (anexos, imagens): cada pasta de módulo dela
//   vira módulo, com o aviso pasta_agrupadora. Numa pasta com nome de papel, só a pasta de
//   módulo com apostila ('Anexos/SA1/lista.pdf' ao lado de 'SA1/apostila.md' continua
//   anexo do curso), salvo quando a unidade não tem nenhum outro módulo. As pastas do
//   professor e de simuladores nunca são descidas (o que está nelas fica escondido);
// - pasta fora do padrão com apostila vira módulo com aviso; sem apostila vai para a
//   Biblioteca do curso, salvo quando a unidade não tem nenhum outro módulo: aí ela também
//   vira módulo ('Encontro 1/aula.pdf'), como uma 'SA1' só com anexos;
// - sem pasta de módulo, as apostilas soltas na raiz viram um módulo só; sem apostila
//   nenhuma, tudo vira um módulo só, com os arquivos na Biblioteca dele. Só a pasta sem
//   nenhum arquivo que possa entrar no curso é recusada (no_units).
import { baseName, foldName, foldWithMap, humanize, shortPath, stemOf } from './materialText.js'
import { warn } from './unitReport.js'

// topLevel: Map(pasta do topo -> arquivos); rootFiles: arquivos soltos na raiz; special:
// Map(arquivo -> 'ficha'|'manifesto'|'indice'); roles: fileRoles(prepared); isModuleFolder,
// isApostilaFile (extensão de apostila) e isContentFile (arquivo que pode entrar no curso:
// não é programa, estilo de página nem arquivo de controle). Devolve { moduleGroups,
// courseGroups } (sem ordenar) ou lança Error com code 'no_units' e o relatório.
export function groupUnitFolders({ topLevel, rootFiles, special, prepared, roles, isModuleFolder, isApostilaFile, isContentFile, report }) {
  const { rotulos } = prepared
  const { folderRole, roleOfPath, isProfessorName, isSupportName } = roles
  const prefix = prepared.profile.modulos.prefixos[0]
  const pattern = `${prefix}1, ${prefix}01, ${prefix.toLowerCase()}-1`
  const notIgnored = (file) => !prepared.ignored.has(foldName(stemOf(baseName(file.caminho))))
  // Apostila de verdade dentro da pasta 'folder': .md ou .html fora das pastas de imagens,
  // anexos, simuladores e professor, e que não é arquivo de controle (README...).
  const isApostilaIn = (file, folder) => isApostilaFile(file) && notIgnored(file)
    && roleOfPath(file.caminho.slice(folder.length + 1).split('/'), folder).role === 'livre'
  const moduleOf = (folder, files) => {
    const { folded, original, map } = foldWithMap(baseName(folder))
    const match = prepared.modulePattern.exec(folded)
    return { folder, files, numero: Number(match[1]), titulo: humanize(original.slice(map[match[0].length])), padrao: true }
  }

  // weak: a unidade não tem nenhum módulo pela regra de sempre; aceita a pasta de módulo sem
  // apostila dentro de uma pasta com nome de papel e a pasta fora do padrão sem apostila.
  const pass = (weak) => {
    const moduleGroups = []
    const courseGroups = []
    const notes = []
    for (const [folder, entries] of topLevel) {
      const papel = folderRole(folder)
      if (!papel && isModuleFolder(folder)) {
        moduleGroups.push(moduleOf(folder, entries))
        continue
      }
      const inner = new Map()
      // Pasta do professor e de simuladores: nunca descida (o que está nela fica escondido).
      if (!['professor', 'simuladores'].includes(papel)) {
        entries.forEach((file) => {
          const parts = file.caminho.split('/')
          if (parts.length > 2 && isModuleFolder(parts[1])) inner.set(parts[1], [...(inner.get(parts[1]) || []), file])
        })
        if (papel && !weak) {
          ;[...inner.keys()].forEach((sub) => {
            if (!inner.get(sub).some((file) => isApostilaIn(file, `${folder}/${sub}`))) inner.delete(sub)
          })
        }
      }
      inner.forEach((list, sub) => moduleGroups.push(moduleOf(`${folder}/${sub}`, list)))
      if (inner.size) notes.push(['pasta_agrupadora', `As pastas de ${rotulos.moduloPlural} estavam dentro da pasta "${shortPath(folder)}"; cada uma entrou como módulo.`, { caminho: folder, nivel: 'info' }])
      const rest = entries.filter((file) => {
        const parts = file.caminho.split('/')
        return parts.length < 3 || !inner.has(parts[1])
      })
      if (!rest.length) continue
      if (papel) {
        courseGroups.push({ folder: '', files: rest })
        continue
      }
      const hasApostila = rest.some((file) => isApostilaIn(file, folder))
      if (hasApostila || (weak && rest.some(isContentFile))) {
        moduleGroups.push({ folder, files: rest, numero: null, titulo: humanize(folder), padrao: false })
        notes.push(['pasta_fora_do_padrao', `A pasta "${shortPath(folder)}" não segue o padrão de nome das pastas de ${rotulos.moduloPlural} (${pattern}); entrou como módulo, com o nome da pasta${hasApostila ? '' : ', só com os arquivos dela (a unidade não tem outro módulo)'}.`, { caminho: folder }])
      } else {
        // O aviso sai depois de a Biblioteca ser montada, para dizer o que foi mesmo para lá.
        courseGroups.push({ folder: '', files: rest, pastaSemApostila: folder })
      }
    }
    return { moduleGroups, courseGroups, notes }
  }

  const looseRoot = rootFiles.filter((file) => !special.has(file))
  const looseApostilas = looseRoot.filter((file) => isApostilaFile(file) && notIgnored(file) && !isProfessorName(baseName(file.caminho)) && !isSupportName(baseName(file.caminho)))
  let result = pass(false)
  if (!result.moduleGroups.length && !looseApostilas.length) {
    const weak = pass(true)
    if (weak.moduleGroups.length) result = weak
  }
  const { moduleGroups, notes } = result
  let { courseGroups } = result
  notes.forEach(([codigo, mensagem, extra]) => warn(report, codigo, mensagem, extra))
  if (!moduleGroups.length && looseApostilas.length) {
    moduleGroups.push({ folder: '', files: looseRoot, numero: 1, titulo: '', padrao: false, raiz: true })
    warn(report, 'sem_modulos', `A pasta não tem pastas de ${rotulos.moduloPlural} (${prefix}1, ${prefix}2...); as apostilas soltas viraram um módulo só.`)
  } else if (looseRoot.length) {
    courseGroups.push({ folder: '', files: looseRoot, raiz: true })
  }
  if (!moduleGroups.length) {
    // Nenhuma apostila e nenhuma pasta que vire módulo: tudo num módulo só, com os
    // arquivos na Biblioteca dele (a versão do professor continua escondida).
    const all = courseGroups.flatMap((group) => group.files)
    if (!all.some(isContentFile)) {
      const error = new Error(`Nada para importar. A pasta precisa ter pastas de ${rotulos.moduloPlural} (${prefix}1, ${prefix}2...) com a apostila em Markdown (.md) ou HTML, ou ao menos um arquivo (PDF, planilha, documento) para a Biblioteca.`)
      error.code = 'no_units'
      error.report = report
      throw error
    }
    moduleGroups.push({ folder: '', files: all, numero: 1, titulo: '', padrao: false, raiz: true })
    courseGroups = []
    warn(report, 'sem_apostila', `A pasta não tem apostila (.md ou .html) nem pastas de ${rotulos.moduloPlural} (${prefix}1, ${prefix}2...); os arquivos entraram num módulo só, na Biblioteca dele.`)
  }
  return { moduleGroups, courseGroups }
}
