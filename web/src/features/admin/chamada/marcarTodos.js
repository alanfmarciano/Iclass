import { formatCount, pluralWord } from '../../../lib/plural'

// "Todos presente" e o Desfazer da Chamada (fase 4, C8 = G2-S8, ajuste 1).
//
// O botão troca só a situação de cada aluno (status, chegada e saída antecipada). Antes, o
// Desfazer guardava a tela inteira do momento do primeiro clique e a punha de volta: o que o
// professor escreveu depois (observação, justificativa, data, anexo) sumia, e o salvamento
// automático gravava a perda no servidor. Agora o Desfazer volta só os campos que o botão
// mudou, e só nos alunos que ninguém mexeu depois:
// - observação, justificativa e anexo ficam como estão;
// - o aluno que o professor mudou depois do "Todos presente" (marcou falta, por exemplo)
//   continua com a mudança, e o anúncio diz quantos ficaram assim;
// - apertar o botão de novo com o aviso aberto guarda, para cada aluno, o que valia antes do
//   primeiro clique (se ninguém mexeu nele) ou a mudança feita entre os dois cliques.

export const CAMPOS_DA_SITUACAO = Object.freeze(['st', 'arrOrdem', 'arrHora', 'early', 'lvOrdem', 'lvHora'])

const situacaoDe = (u = {}) => Object.fromEntries(CAMPOS_DA_SITUACAO.map((campo) => [campo, u[campo]]))
const mesmaSituacao = (u = {}, alvo = {}) => CAMPOS_DA_SITUACAO.every((campo) => u[campo] === alvo[campo])

// ui: email -> estado da linha; emails: os alunos da chamada; st: o status para todos;
// desfazerAberto: o que o clique anterior devolveu, se o aviso ainda está aberto.
// Devolve { ui, desfazer }, com desfazer = { alvo, antes: email -> situação de antes }.
export function marcarTodosNaTurma(ui = {}, emails = [], st = 'p', desfazerAberto = null) {
  const alvo = { st, arrOrdem: null, arrHora: '', early: false, lvOrdem: null, lvHora: '' }
  const proximo = { ...ui }
  const antes = {}
  emails.forEach((email) => {
    const u = ui[email] || {}
    const doPrimeiroClique = desfazerAberto?.antes?.[email]
    antes[email] = doPrimeiroClique && mesmaSituacao(u, desfazerAberto.alvo) ? doPrimeiroClique : situacaoDe(u)
    proximo[email] = { ...u, ...alvo }
  })
  return { ui: proximo, desfazer: { alvo, antes } }
}

// Devolve { ui, voltaram, mantidos }: voltaram = alunos que voltaram ao que estavam;
// mantidos = alunos mudados depois do "Todos presente", que ficaram como estão.
export function desfazerTodos(ui = {}, desfazer = null) {
  if (!desfazer?.antes) return { ui, voltaram: 0, mantidos: 0 }
  const proximo = { ...ui }
  let voltaram = 0
  let mantidos = 0
  Object.entries(desfazer.antes).forEach(([email, situacao]) => {
    const u = ui[email]
    if (!u) return
    if (!mesmaSituacao(u, desfazer.alvo)) { mantidos += 1; return }
    proximo[email] = { ...u, ...situacao }
    voltaram += 1
  })
  return { ui: proximo, voltaram, mantidos }
}

// O que o leitor de tela ouve depois do Desfazer.
export function avisoDoDesfazer({ mantidos = 0 } = {}) {
  const base = 'Marcações desfeitas: a chamada voltou ao que estava antes.'
  if (!mantidos) return base
  return `${base} ${pluralWord(mantidos, 'O aluno que você mudou depois continua como está.', `Os ${formatCount(mantidos)} alunos que você mudou depois continuam como estão.`)}`
}
