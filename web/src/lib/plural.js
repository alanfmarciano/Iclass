// Plural em português (fase 4, AG14; contrato C11 do G4: UXI-10, UXI-11).
//
// Antes, cada tela e cada módulo do servidor tinha a sua cópia de plural() (umas dez), e
// outras telas montavam o plural à mão com `n === 1 ? ... : ...`. Agora o texto com número
// sai daqui na tela e de backend/utils/plural.js no servidor (as duas dão o mesmo texto;
// test/backend/plural.test.js confere):
//
//   import { plural, pluralWord } from '../lib/plural'
//   plural(3, 'aluno', 'alunos')                 // '3 alunos'
//   plural(1, 'questão', 'questões')             // '1 questão'
//   plural(1234, 'trecho', 'trechos')            // '1.234 trechos'
//   plural(0, 'aluno', 'alunos', { zero: 'Nenhum aluno' })   // 'Nenhum aluno'
//   pluralWord(2, 'Ela continua', 'Elas continuam')          // 'Elas continuam' (sem o número)
//
// Regras:
// - singular só para 1 e -1; 0, frações e o resto vão para o plural ('0 alunos',
//   '1,5 horas'), como as cópias antigas faziam;
// - o número sai no jeito do Brasil: milhar com ponto e decimal com vírgula ('1.234',
//   '2,5'), sem depender do ICU do navegador ou do Node (igual ao formatCount do
//   inputSchema do servidor);
// - número em texto ('3') vale como número; o que não é número (null, undefined, NaN,
//   Infinity, '') vale 0, para a tela nunca mostrar 'NaN alunos';
// - as duas formas são obrigatórias: o português não tem uma regra única para o plural
//   (questão/questões, papel/papéis), e um plural inventado sairia errado em silêncio;
// - { zero } troca o texto inteiro quando a contagem é 0 ('Nenhuma entrega').

// Número da contagem: o que não é número finito vira 0.
function countOf(n) {
  if (typeof n === 'string' && !n.trim()) return 0
  if (typeof n === 'symbol') return 0
  const number = typeof n === 'number' ? n : Number(n)
  return Number.isFinite(number) ? number : 0
}

function checkForms(one, many) {
  if (typeof one !== 'string' || typeof many !== 'string') {
    throw new TypeError('plural(n, singular, plural): informe as duas formas da palavra.')
  }
}

// Número no jeito do Brasil: 1.234 e 2,5 (o -0 sai como 0).
export function formatCount(n) {
  const number = countOf(n)
  if (number === 0) return '0'
  const text = String(Math.abs(number))
  // Notação científica (1e21, 1e-7) fica como o JavaScript escreve: não é contagem de tela.
  if (/e/i.test(text)) return String(number)
  const [whole, fraction] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${number < 0 ? '-' : ''}${grouped}${fraction ? `,${fraction}` : ''}`
}

// Só a palavra (ou a frase) na forma certa, sem o número.
export function pluralWord(n, one, many) {
  checkForms(one, many)
  return Math.abs(countOf(n)) === 1 ? one : many
}

// O número e a palavra na forma certa: plural(3, 'aluno', 'alunos') === '3 alunos'.
export function plural(n, one, many, options) {
  checkForms(one, many)
  const count = countOf(n)
  const zero = options && typeof options.zero === 'string' ? options.zero : ''
  if (count === 0 && zero) return zero
  return `${formatCount(count)} ${Math.abs(count) === 1 ? one : many}`
}
