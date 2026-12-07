// Grupos da pasta de unidade (fase 4, AG9a / G3-L1b; D15 do desenho G3): quais pastas viram
// módulo e quais arquivos vão para a Biblioteca do curso. Usado pelo ucPackagePlan.js; todo
// nome de pasta e rótulo vem do perfil de importação (validateProfile, unitFolder.js).
//
// Regra das decisões do coordenador ("Produto para qualquer escola"): nome diferente vira
// aviso no relatório, nunca recusa do pacote. Por isso:
// - pasta de módulo ('SA1', 'SA01', 'sa-1') vira módulo;
// - pasta que agrupa pastas de módulo ('U/SAs/SA1' ou 'U/Materiais/SA1', com a ficha em
//   'U') é descida, mesmo com nome de papel (anexos, imagens): cada pasta de módulo dela
//   vira módulo, com o aviso pasta_agrupadora. Numa pasta com nome de papel, as pastas de
//   módulo viram módulo quando ao menos uma delas tem apostila (a irmã só com PDF também
//   vira, se tiver algo para os alunos); quando nenhuma tem, continuam anexos do curso
//   ('Anexos/SA1/lista.pdf' ao lado de 'SA1/apostila.md'), com o aviso
//   pasta_papel_sem_modulo, salvo quando a unidade não tem nenhum outro módulo. As pastas do
//   professor e de simuladores nunca são descidas (o que está nelas fica escondido);
// - pasta fora do padrão com apostila vira módulo com aviso; sem apostila vai para a
//   Biblioteca do curso, salvo quando a unidade não tem nenhum outro módulo: aí ela também
//   vira módulo ('Encontro 1/aula.pdf'), como uma 'SA1' só com anexos, se tiver algo para
//   os alunos (só imagem não basta); a pasta de anexos ou de imagens com a única apostila
//   da unidade ('U/Materiais/apostila.md', 'U/imagens/apostila.md', também ao lado de uma
//   'SA1' só com PDF) também vira módulo: a apostila nunca vai como arquivo para baixar
//   (a de uma pasta de anexos dentro de uma SA, o ucPackagePlan.js trata do mesmo jeito);
// - sem pasta de módulo, as apostilas soltas na raiz viram um módulo só; sem apostila
//   nenhuma, tudo vira um módulo só, com os arquivos na Biblioteca dele. Só a pasta sem
//   nenhum arquivo para os alunos (apostila, PDF, planilha, documento) é recusada
//   (no_units): imagens que nenhuma apostila cita e o material do professor sozinhos não
//   formam um curso.
import { baseName, foldName, foldWithMap, humanize, shortPath, stemOf } from './materialText.js'
import { warn } from './unitReport.js'
import { pluralWord } from '../../../lib/plural.js'

// topLevel: Map(pasta do topo -> arquivos); rootFiles: arquivos soltos na raiz; special:
// Map(arquivo -> 'ficha'|'manifesto'|'indice'); roles: fileRoles(prepared); isModuleFolder,
// isApostilaFile (extensão de apostila) e isForStudents (arquivo que o aluno vê sozinho na
// Biblioteca: não é programa, estilo de página, arquivo de controle, imagem, página HTML
// nem material do professor ou do simulador). Devolve { moduleGroups, courseGroups,
// leftovers } (sem ordenar) ou lança Error com code 'no_units' e o relatório. leftovers:
// avisos { codigo, mensagem({ vistos, escondidos }), extra, files } que o plano completa
// depois de montar a Biblioteca (vistos: para cada arquivo que os alunos veem nela, o nome do
// módulo, ou '' na Biblioteca do curso; escondidos: quantos foram para ela escondidos).
export function groupUnitFolders({ topLevel, rootFiles, special, prepared, roles, isModuleFolder, isApostilaFile, isForStudents, report }) {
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

  // Há pasta de módulo na unidade (no topo ou dentro de uma pasta que as agrupa; as do
  // professor e de simuladores não contam): o aviso da pasta de anexos com a apostila diz isso.
  const hasModuleFolder = [...topLevel].some(([folder, entries]) => {
    const papel = folderRole(folder)
    if (!papel) return isModuleFolder(folder) || entries.some((file) => file.caminho.split('/').length > 2 && isModuleFolder(file.caminho.split('/')[1]))
    return !['professor', 'simuladores'].includes(papel) && entries.some((file) => file.caminho.split('/').length > 2 && isModuleFolder(file.caminho.split('/')[1]))
  })

  // weak: a unidade não tem nenhum módulo pela regra de sempre; aceita a pasta de módulo sem
  // apostila dentro de uma pasta com nome de papel e a pasta fora do padrão sem apostila.
  // papelApostila: nenhum módulo tem apostila; a pasta de anexos ou de imagens do topo com
  // apostila também vira módulo (na segunda passada, sempre).
  const pass = (weak, papelApostila = weak) => {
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
        if (papel && inner.size) {
          // Com nome de papel: com uma pasta de módulo com apostila, as irmãs também viram
          // módulo (se tiverem algo para os alunos); sem nenhuma, só na segunda passada.
          const subs = [...inner.keys()]
          const withApostila = subs.filter((sub) => inner.get(sub).some((file) => isApostilaIn(file, `${folder}/${sub}`)))
          const left = subs.filter((sub) => !withApostila.includes(sub) && !((withApostila.length || weak) && inner.get(sub).some(isForStudents)))
          const leftFiles = left.flatMap((sub) => inner.get(sub))
          left.forEach((sub) => inner.delete(sub))
          if (left.length) {
            // A frase de para onde foi o que havia nelas sai depois de montada a Biblioteca
            // (leftoverDestination): só material do professor não foi para os alunos.
            notes.push(['pasta_papel_sem_modulo', (destinos) => `Pastas com nome de ${rotulos.modulo} dentro da pasta "${shortPath(folder)}" que não viraram módulo, por não terem apostila${withApostila.length || weak ? ' nem PDF, planilha ou documento para os alunos' : ''}: ${quoted(left)}. ${leftoverDestination(papel, folder, destinos)}`, { caminho: folder, nivel: withApostila.length ? 'aviso' : 'info' }, leftFiles])
          }
        }
      }
      inner.forEach((list, sub) => moduleGroups.push(moduleOf(`${folder}/${sub}`, list)))
      if (inner.size) notes.push(['pasta_agrupadora', `Pastas de ${rotulos.moduloPlural} dentro da pasta "${shortPath(folder)}" que entraram como módulos: ${quoted([...inner.keys()])}.`, { caminho: folder, nivel: 'info' }])
      const rest = entries.filter((file) => {
        const parts = file.caminho.split('/')
        return parts.length < 3 || !inner.has(parts[1])
      })
      if (!rest.length) continue
      if (papel) {
        // A pasta de anexos ou de imagens com a única apostila da unidade
        // ('U/Materiais/apostila.md', 'U/imagens/apostila.md'; também ao lado de uma 'SA1' só
        // com PDF) vira o módulo, com o nome da apostila (com várias, o nome da unidade, como
        // as apostilas soltas na raiz): a apostila nunca vai como arquivo para baixar.
        if (papelApostila && ['anexos', 'imagens'].includes(papel) && rest.some((file) => isApostilaIn(file, folder))) {
          moduleGroups.push({ folder, files: rest, numero: null, titulo: '', padrao: false, pastaPapel: true })
          notes.push(['pasta_papel_com_apostila', `A pasta "${shortPath(folder)}" tem nome de pasta de ${papel === 'imagens' ? 'imagens' : 'anexos'}, mas tem a apostila da unidade e ${hasModuleFolder ? `nenhuma pasta de ${rotulos.modulo.toLocaleLowerCase('pt-BR')} tem apostila` : `a unidade não tem pastas de ${rotulos.moduloPlural} (${pattern})`}; entrou como módulo.`, { caminho: folder }])
          continue
        }
        courseGroups.push({ folder: '', files: rest })
        continue
      }
      const hasApostila = rest.some((file) => isApostilaIn(file, folder))
      if (hasApostila || (weak && rest.some(isForStudents))) {
        moduleGroups.push({ folder, files: rest, numero: null, titulo: humanize(folder), padrao: false })
        notes.push(['pasta_fora_do_padrao', `A pasta "${shortPath(folder)}" não segue o padrão de nome das pastas de ${rotulos.moduloPlural} (${pattern}); entrou como módulo, com o nome da pasta.`, { caminho: folder }])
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
  } else if (result.moduleGroups.length && !result.moduleGroups.some((group) => group.files.some((file) => isApostilaIn(file, group.folder)))) {
    // Módulos sem nenhuma apostila ('SA1' só com PDF) e a apostila numa pasta de anexos do
    // topo ('Materiais/apostila.md'): ela vira módulo também, em vez de arquivo para baixar.
    // O .md solto na raiz não conta como apostila: com pasta de módulo, ele vai escondido
    // dos alunos (costuma ser planejamento do professor).
    const papel = pass(false, true)
    if (papel.moduleGroups.length > result.moduleGroups.length) result = papel
  }
  const { moduleGroups, notes } = result
  let { courseGroups } = result
  // Aviso que depende de onde os arquivos foram parar: o plano o completa depois da Biblioteca.
  const leftovers = []
  notes.forEach(([codigo, mensagem, extra, files]) => {
    if (typeof mensagem === 'function') leftovers.push({ codigo, mensagem, extra, files })
    else warn(report, codigo, mensagem, extra)
  })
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
    if (!all.some(isForStudents)) throw noUnits(report, rotulos, prefix)
    moduleGroups.push({ folder: '', files: all, numero: 1, titulo: '', padrao: false, raiz: true, semApostila: true })
    courseGroups = []
    warn(report, 'sem_apostila', `A pasta não tem apostila para os alunos (.md ou .html fora das pastas de anexos, imagens e do professor) nem pastas de ${rotulos.moduloPlural} (${prefix}1, ${prefix}2...); os arquivos entraram num módulo só, na Biblioteca dele.`)
  }
  return { moduleGroups, courseGroups, leftovers }
}

const quoted = (names) => names.map((name) => `"${shortPath(name)}"`).join(', ')

// Para onde foi o que havia nas pastas de módulo de uma pasta de papel que não viraram módulo
// (vistos e escondidos: veja groupUnitFolders). Sem nada na Biblioteca dos alunos (só
// material do professor, imagem que nenhuma apostila cita, página), a frase não diz que foi
// para lá.
function leftoverDestination(papel, folder, { vistos, escondidos }) {
  const pasta = `"${shortPath(folder)}"`
  const imagens = papel === 'imagens' ? `imagens delas que nenhuma apostila cita ficaram de fora, como as outras da pasta ${pasta}` : ''
  if (!vistos.length) {
    const equipe = escondidos ? ' (o que foi guardado na Biblioteca ficou escondido deles, em "Só para a equipe")' : ''
    return `${imagens ? `As ${imagens}; n` : 'N'}ada delas foi para a Biblioteca dos alunos${equipe}.`
  }
  const modulos = [...new Set(vistos.filter(Boolean))]
  if (!modulos.length && !imagens) return `O que há nelas foi para a Biblioteca do curso, como os outros anexos da pasta ${pasta}.`
  const lugares = [vistos.includes('') ? 'do curso' : '', modulos.length ? `${pluralWord(modulos.length, 'do módulo', 'dos módulos')} ${quoted(modulos)}` : ''].filter(Boolean).join(' e ')
  return `O que há nelas para os alunos foi para a Biblioteca ${lugares}${imagens ? `; as ${imagens}` : ''}.`
}

// Erro da pasta sem nada para os alunos (o plano também usa, depois de montar a Biblioteca).
// htmlFalhou: apostilas HTML da pasta que não viraram unidade (sem conversor ou a conversão
// falhou; o motivo de cada uma está nos avisos do relatório, que vai junto do erro).
export function noUnits(report, rotulos, prefix, htmlFalhou = 0) {
  const html = htmlFalhou
    ? ` ${htmlFalhou === 1 ? 'A apostila em HTML da pasta não pôde virar unidade' : `As ${htmlFalhou} apostilas em HTML da pasta não puderam virar unidade`} (o motivo está no relatório); salve em Markdown (.md) para importar.`
    : ''
  const error = new Error(`Nada para importar para os alunos. A pasta precisa ter pastas de ${rotulos.moduloPlural} (${prefix}1, ${prefix}2...) com a apostila em Markdown (.md) ou HTML, ou ao menos um arquivo para os alunos (PDF, planilha, documento). Imagens que nenhuma apostila cita e o material do professor, sozinhos, não formam um curso.${html}`)
  error.code = 'no_units'
  error.report = report
  return error
}
