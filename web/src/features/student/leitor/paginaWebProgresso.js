// Ponte de progresso da página web (fase 4, AG9c). A página roda num iframe
// sandbox="allow-scripts" (origem opaca, sem internet) e só fala com o IClass por
// window.parent.postMessage, num formato fechado:
//   { iclass: 'progresso', v: 1, tipo: 'secao-vista' | 'atividade-concluida' | 'apostila-concluida', id: '<id>' }
// O id tem até 100 caracteres [A-Za-z0-9_.:-]. A casca (PaginaWebFrame.jsx) só ouve a
// mensagem cuja event.source é o contentWindow do iframe (nunca decide por event.origin, que
// é 'null' na área protegida), confere o formato aqui, passa pela porta (ids declarados na
// importação, limite por minuto e de itens) e nunca responde à página.
//
// Onde fica no progresso do aluno (o mapa do POST /api/student/progress, que substitui o
// mapa inteiro: sempre ler o atual e mesclar, numa fila só, createProgressSaver):
// - 'apostila-concluida' marca a própria unidade: progress[<chave da unidade>] = true (o
//   mesmo "Concluir unidade" do leitor);
// - seções vistas e atividades feitas vão numa chave companheira, '<chave>#itens', com a
//   lista ['secao:<id>', 'atividade:<id>']. NÃO na própria chave: todo contador do IClass
//   (o leitor, a Início e o boletim, em student.js e studentReport.js; o painel, em admin.js)
//   lê uma lista não vazia na chave da unidade como "unidade concluída", e a unidade
//   ficaria concluída na primeira seção vista (a página avisa a seção ao abrir). As chaves
//   de apostila nunca têm '#' ([A-Za-z0-9_-]), então a companheira não colide com unidade
//   nenhuma, e o leitor, a Início e o boletim só contam as chaves das unidades;
// - quando a unidade é concluída (pela página ou pelo "Concluir unidade"), a companheira sai
//   do mapa: concluída vale como tudo feito, e a contagem crua do painel (admin.js, que conta
//   toda chave com valor) fica com uma chave por unidade, como antes.
// A chave gravada é SEMPRE a da unidade mostrada (quem chama passa), nunca uma da mensagem.

export const PROGRESSO_TIPOS = Object.freeze(['secao-vista', 'atividade-concluida', 'apostila-concluida'])
export const PROGRESSO_ID = /^[A-Za-z0-9_.:-]{1,100}$/
export const PROGRESSO_POR_MINUTO = 30
export const PROGRESSO_MAX_ITENS = 400
// O servidor aceita chave de até 200 caracteres no mapa do progresso.
const MAX_KEY_LENGTH = 200
const MESSAGE_KEYS = ['iclass', 'id', 'tipo', 'v']

// A mensagem crua da página -> { tipo, id }, ou null quando não é exatamente o formato.
// Objeto simples, só as quatro chaves, sem getters nem protótipo estranho. O protótipo pode
// ser o Object.prototype de OUTRA janela: a mensagem que chega pelo quadro de fora é
// montada na janela dele, não na da casca (o cheque por igualdade recusava tudo).
export function parseProgressMessage(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (Object.prototype.toString.call(data) !== '[object Object]') return null
  const proto = Object.getPrototypeOf(data)
  if (proto !== null && Object.getPrototypeOf(proto) !== null) return null
  const keys = Object.keys(data).sort()
  if (keys.length !== MESSAGE_KEYS.length || keys.some((key, index) => key !== MESSAGE_KEYS[index])) return null
  for (const key of MESSAGE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(data, key)
    if (!descriptor || !('value' in descriptor)) return null
  }
  const { iclass, v, tipo, id } = data
  if (iclass !== 'progresso' || v !== 1) return null
  if (typeof tipo !== 'string' || !PROGRESSO_TIPOS.includes(tipo)) return null
  if (typeof id !== 'string' || !PROGRESSO_ID.test(id)) return null
  return { tipo, id }
}

function cleanList(list) {
  return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && PROGRESSO_ID.test(id)) : []
}

// Porta de uma página aberta: aceita o item que a importação declarou, uma vez cada, até
// `porMinuto` itens por minuto e `maxItens` no total. Sem nenhuma seção nem atividade
// declarada, só 'apostila-concluida' vale. Devolve o item aceito ou null.
export function createProgressGate({ secoes = [], atividades = [], porMinuto = PROGRESSO_POR_MINUTO, maxItens = PROGRESSO_MAX_ITENS, now = () => Date.now() } = {}) {
  const declaredSecoes = new Set(cleanList(secoes))
  const declaredAtividades = new Set(cleanList(atividades))
  const seen = new Set()
  let recent = []
  let total = 0
  return function accept(message) {
    const item = parseProgressMessage(message)
    if (!item) return null
    if (item.tipo === 'secao-vista' && !declaredSecoes.has(item.id)) return null
    if (item.tipo === 'atividade-concluida' && !declaredAtividades.has(item.id)) return null
    // 'apostila-concluida' vale uma vez por página, qualquer que seja o id.
    const seenKey = item.tipo === 'apostila-concluida' ? item.tipo : `${item.tipo}:${item.id}`
    if (seen.has(seenKey)) return null
    const at = now()
    recent = recent.filter((time) => at - time < 60 * 1000)
    if (recent.length >= porMinuto || total >= maxItens) return null
    recent.push(at)
    total += 1
    seen.add(seenKey)
    return item
  }
}

export function itemsKey(unitKey) {
  return `${unitKey}#itens`
}

function itemEntry(item) {
  return item.tipo === 'secao-vista' ? `secao:${item.id}` : `atividade:${item.id}`
}

const asMap = (current) => (current && typeof current === 'object' && !Array.isArray(current) ? current : {})
const validKey = (key) => !!key && !key.includes('#') && key.length <= MAX_KEY_LENGTH

// Mapa novo com a unidade concluída (done true: sem a companheira) ou desmarcada (false), ou
// null quando nada muda. O "Concluir unidade" do leitor e o 'apostila-concluida' da página.
export function concludeUnit(current, unitKey, done) {
  const map = asMap(current)
  const key = String(unitKey || '')
  if (!validKey(key)) return null
  const companion = itemsKey(key)
  if (!done) return map[key] === false ? null : { ...map, [key]: false }
  if (map[key] === true && !(companion in map)) return null
  const next = { ...map, [key]: true }
  delete next[companion]
  return next
}

// Mapa de progresso novo com o item, ou null quando nada muda (já estava lá, a unidade já
// está concluída, ou não cabe).
export function mergeProgress(current, unitKey, item) {
  const map = asMap(current)
  const key = String(unitKey || '')
  if (!validKey(key) || !item) return null
  if (item.tipo === 'apostila-concluida') return concludeUnit(map, key, true)
  if (map[key] === true) return null
  const companion = itemsKey(key)
  if (companion.length > MAX_KEY_LENGTH) return null
  const list = Array.isArray(map[companion]) ? map[companion].filter((entry) => typeof entry === 'string') : []
  const entry = itemEntry(item)
  if (list.includes(entry) || list.length >= PROGRESSO_MAX_ITENS) return null
  return { ...map, [companion]: [...list, entry] }
}

// Resumo para o leitor: quantas das seções e atividades declaradas o aluno já fez.
// Unidade concluída conta tudo como feito (a companheira sai quando ela é concluída).
export function itemsSummary(map, unitKey, { secoes = [], atividades = [] } = {}) {
  const list = map && Array.isArray(map[itemsKey(unitKey)]) ? map[itemsKey(unitKey)] : []
  const done = !!map && map[unitKey] === true
  const has = (prefix, id) => done || list.includes(`${prefix}:${id}`)
  const declaredSecoes = cleanList(secoes)
  const declaredAtividades = cleanList(atividades)
  return {
    secoes: { feitas: declaredSecoes.filter((id) => has('secao', id)).length, total: declaredSecoes.length },
    atividades: { feitas: declaredAtividades.filter((id) => has('atividade', id)).length, total: declaredAtividades.length },
  }
}

// Gravação em fila: uma mudança de cada vez, cada uma lendo o progresso atual do servidor
// antes de mesclar (o POST substitui o mapa inteiro; gravar o que o leitor tinha na tela
// apagaria o que outra aba ou a própria ponte gravou no meio). get(email) -> mapa atual;
// post(email, mapa) grava. Devolve save(email, change) -> Promise<boolean> (true quando
// gravou); change(mapaAtual) devolve o mapa novo ou null (nada muda): a ponte usa
// mergeProgress, o "Concluir unidade" usa concludeUnit, na MESMA fila.
export function createProgressSaver({ get, post }) {
  let queue = Promise.resolve()
  return function save(email, change) {
    const run = async () => {
      const current = await get(email)
      const next = change(asMap(current))
      if (!next) return false
      await post(email, next)
      return true
    }
    const result = queue.then(run, run)
    queue = result.catch(() => {})
    return result
  }
}
