// Ficha da unidade para a importação de material de fora (fase 4, AG9a, AG9d e A5p / G3-L1b;
// D13 do desenho G3): campos, objetivo, capacidades e sigla lidos da ficha em Markdown, o
// nome de arquivo de ficha e a escolha da ficha entre os arquivos da raiz. Separado de
// unitFolder.js (regra R8, teto de 800 linhas). Nenhum nome de escola aqui: os nomes de
// campo, os títulos do objetivo, os prefixos da ficha e os tipos de capacidade vêm do
// perfil de importação (perfis/, conferido por validateProfile em unitFolder.js).
import { extensionOf } from './zipWriter.js'
import { baseName, clip, cleanInline, codeOf, compareNames, escapeRegExp, foldName, foldWithMap, namePattern, shortPath, stemOf } from './materialText.js'
import { warn } from './unitReport.js'
import { MARKDOWN_EXTENSIONS } from './unitApostilas.js'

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

// Linha só em negrito, logo no começo da seção do objetivo, que se lê como texto, não como
// título (o objetivo escrito inteiro numa linha em negrito): termina como frase ('.', '!',
// '?', '…', ';') ou tem 10 palavras ou mais. '**Capacidades técnicas**' e '**Objetivo
// oficial da UC**' continuam títulos. Depois de algum texto do objetivo, toda linha só em
// negrito fecha a seção (uma observação em negrito não é objetivo).
function boldReadsAsText(textValue) {
  return /[.!?…;]["'”’)\]]*$/u.test(textValue) || textValue.split(' ').length >= 10
}

// Linha curta só em negrito que ficou sozinha na seção do objetivo (sem texto antes nem
// depois): é o objetivo escrito sem ponto ('**Configurar e manter redes de computadores**'),
// salvo quando parece rótulo: menos de 3 palavras ('**Geral**'), fim em ':' ou em contagem
// ('**Capacidades técnicas: 13**') ou o começo de um rótulo de capacidade do perfil.
function boldCanBeObjective(textValue, capacityLabels) {
  if (textValue.split(' ').filter((word) => /\p{L}/u.test(word)).length < 3) return false
  if (/:\s*[\d.,]*$/.test(textValue)) return false
  const folded = foldLabel(textValue)
  return !capacityLabels.some((label) => folded === label || folded.startsWith(`${label} `))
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

// Palavras que dizem que o arquivo (ou o título) é uma cópia ou outra versão do mesmo
// documento, não a sigla: '_v2', '-final', ' - Cópia', 'Versão 2 - FINAL'. São costumes de
// quem guarda arquivos, de qualquer escola (comparadas sem acento e sem maiúsculas).
const VERSION_WORDS = new Set([
  'final', 'copia', 'copy', 'rascunho', 'revisada', 'revisado', 'atualizada', 'atualizado', 'definitiva', 'definitivo',
  'corrigida', 'corrigido', 'nova', 'novo', 'antiga', 'antigo', 'velha', 'velho', 'backup', 'bkp', 'old', 'new', 'draft',
])
// 'v2', 'ver3', 'versao2', 'rev1', 'revisao4' (a palavra sozinha também, antes do número).
const VERSION_MARK = /^(?:v|ver|versao|rev|revisao)\d{0,3}$/
const isVersionWord = (word) => VERSION_WORDS.has(word) || VERSION_MARK.test(word)
// No título do topo ('Nome - SIGLA'), só a palavra de estado do documento não é sigla
// ('**Versão 2 - FINAL**', '# Ficha - RASCUNHO'); a de idade e a revisão sem número podem
// ser a sigla de verdade ('Ficha nova - NOVA', 'Revestimentos - REV').
const TITLE_VERSION_WORDS = new Set([
  'final', 'copia', 'copy', 'rascunho', 'revisada', 'revisado', 'atualizada', 'atualizado', 'definitiva', 'definitivo',
  'corrigida', 'corrigido', 'backup', 'bkp', 'draft', 'versao', 'revisao',
])
// O fim de cópia entre parênteses no nome do arquivo: '(1)', '(cópia)', '(copy)'.
const COPY_MARK = /^(?:\d{1,3}|c[oó]pia|copy)$/iu

// Sigla no resto do nome do arquivo depois do prefixo da ficha ('RDX' de 'FICHA_UC_RDX.md'),
// sem o fim de cópia ou de versão: o '(1)' do download repetido do Windows, '(cópia)', e
// as palavras de versão no fim ('RDX_v2', 'RDX-final', 'RDX - Cópia', 'RDX_versao_2').
// Número sem parênteses e sem marca de versão fica ('INF_101' dá INF101), e a primeira
// palavra nunca sai (a sigla pode ser 'REV' ou 'NOVA'). Sem RegExp que volte atrás: o nome
// de uma entrada de ZIP pode ter dezenas de milhares de caracteres.
function siglaFromFileName(rest) {
  let value = String(rest ?? '').trimEnd()
  for (let round = 0; round < 4 && value.endsWith(')'); round += 1) {
    const open = value.lastIndexOf('(')
    if (open < 0 || !COPY_MARK.test(value.slice(open + 1, -1).trim())) break
    value = value.slice(0, open).trimEnd()
  }
  const words = foldName(value.replace(/[()[\]]/g, ' ')).split(' ').filter(Boolean)
  while (words.length > 1) {
    const last = words[words.length - 1]
    if (isVersionWord(last)) words.pop()
    else if (/^\d{1,3}$/.test(last) && words.length > 2 && isVersionWord(words[words.length - 2])) words.splice(-2, 2)
    else break
  }
  return codeOf(words.join(' '), 16)
}

// Sigla num título do topo da ficha no formato 'Nome - SIGLA' (ou '–', '—', ou 'Nome
// (SIGLA)'): a SIGLA é uma palavra só, em maiúsculas, com letras e números, e pelo menos
// duas letras; versão e estado do documento não são sigla ('**FICHA DA UNIDADE - V2**',
// '**Versão 2 - FINAL**', '# Ficha - RASCUNHO'). O nome pode falar de versão ou de cópia
// ('# Rev. 3 - ABC', '**Cópia - RDX**'): a SIGLA vale. Sem RegExp que volte atrás sobre o
// título inteiro (um título com milhares de palavras não pode travar a leitura).
function siglaFromTitle(value) {
  const clean = cleanInline(value)
  let name = null
  let sigla = ''
  if (clean.endsWith(')')) {
    const open = clean.lastIndexOf('(')
    if (open > 0) { name = clean.slice(0, open); sigla = clean.slice(open + 1, -1) }
  } else {
    const space = clean.lastIndexOf(' ')
    const dash = space - 1
    if (dash > 1 && /^[\u2013\u2014-]$/.test(clean[dash]) && clean[dash - 1] === ' ') { name = clean.slice(0, dash - 1); sigla = clean.slice(space + 1) }
  }
  if (name === null || !/\p{L}/u.test(name) || !/^\p{Lu}[\p{Lu}\p{N}]{1,15}$/u.test(sigla)) return null
  const folded = foldName(sigla)
  if ((sigla.match(/\p{L}/gu) || []).length < 2 || /^(?:v|ver|versao|rev|revisao)\d/.test(folded) || TITLE_VERSION_WORDS.has(folded)) return null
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
//   em negrito depois de algum texto do objetivo. O objetivo escrito numa linha só em
//   negrito vale: a frase (ou 10 palavras ou mais) logo no começo da seção e a linha curta
//   que fica sozinha nela (boldReadsAsText e boldCanBeObjective).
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
  let objectiveTitle = ''
  // Linhas curtas só em negrito no começo da seção do objetivo, ainda sem texto: viram o
  // objetivo se a seção acabar sem outro texto (boldCanBeObjective, no fim).
  const objectivePending = []
  let lastPending = false
  const capacityLabels = capacityTypes.map((item) => foldLabel(item.rotulo || '')).filter(Boolean)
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
      objectiveTitle = cleanInline(textValue)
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
    const afterPending = lastPending
    if (line.trim()) lastPending = false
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
    if (capacity) {
      // A linha curta em negrito logo acima das capacidades é o rótulo delas.
      if (afterPending) objectivePending.pop()
      topo = false
      continue
    }
    const bold = kind === 'texto' ? boldOnlyText(line) : null
    // No começo da seção do objetivo, a linha só em negrito que se lê como texto é o objetivo
    // (e não é campo da ficha nem título); a curta fica guardada, salvo o título do objetivo
    // ('**Objetivo da UC**') e o campo da ficha ('**Turma: T1**').
    if (bold && inObjective && !objective.length) {
      if (boldReadsAsText(bold)) {
        topo = false
        objective.push(bold)
        continue
      }
      const labelled = /^([^:]{1,60}):/.exec(bold)
      if (!objectiveSections.has(foldLabel(bold)) && !(labelled && fieldsOf(foldLabel(labelled[1])).length)) {
        objectivePending.push(bold)
        lastPending = true
      }
    }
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
  // O objetivo curto em negrito que ficou sozinho na seção; sem ele, a seção sem texto lido
  // deixa a descrição do curso vazia, e o professor sabe.
  if (objective !== null && !objective.length) objectivePending.filter((item) => boldCanBeObjective(item, capacityLabels)).forEach((item) => objective.push(item))
  if (objective !== null && !objective.length) {
    avisos.push({ codigo: 'ficha_objetivo_vazio', mensagem: `A ficha tem a seção "${clip(objectiveTitle, 60)}", mas nenhum texto foi lido nela; a descrição do curso ficou vazia. Confira o objetivo depois da importação.` })
  }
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
      sigla: siglaFromFileName(original.slice(map[match[0].length])),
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
