// Plural em português no servidor (fase 4, AG14; contrato C11 do G4: UXI-10, UXI-11).
//
// Par de web/src/lib/plural.js: as duas dão o mesmo texto para a mesma entrada
// (test/backend/plural.test.js confere). Antes cada módulo tinha a sua cópia de plural();
// a troca das cópias é do C14 (mutirão de textos, depois da J1).
//
//   const { plural, pluralWord } = require('../utils/plural.js');
//   plural(3, 'aluno', 'alunos');                          // '3 alunos'
//   plural(1234, 'entrega', 'entregas');                   // '1.234 entregas'
//   plural(0, 'aluno', 'alunos', { zero: 'Nenhum aluno' }); // 'Nenhum aluno'
//   pluralWord(1, 'foi apagado', 'foram apagados');         // 'foi apagado'
//
// Regras (as mesmas da tela):
// - singular só para 1 e -1; 0, frações e o resto vão para o plural;
// - o número sai com milhar em ponto e decimal em vírgula, sem depender do ICU do Node;
// - número em texto ('3') vale como número; o que não é número vale 0 (nunca 'NaN alunos');
// - as duas formas da palavra são obrigatórias (TypeError sem elas);
// - { zero } troca o texto inteiro quando a contagem é 0.

function countOf(n) {
    if (typeof n === 'string' && !n.trim()) return 0;
    if (typeof n === 'symbol') return 0;
    const number = typeof n === 'number' ? n : Number(n);
    return Number.isFinite(number) ? number : 0;
}

function checkForms(one, many) {
    if (typeof one !== 'string' || typeof many !== 'string') {
        throw new TypeError('plural(n, singular, plural): informe as duas formas da palavra.');
    }
}

// Número no jeito do Brasil: 1.234 e 2,5 (o -0 sai como 0).
function formatCount(n) {
    const number = countOf(n);
    if (number === 0) return '0';
    const text = String(Math.abs(number));
    // Notação científica (1e21, 1e-7) fica como o JavaScript escreve: não é contagem de tela.
    if (/e/i.test(text)) return String(number);
    const [whole, fraction] = text.split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${number < 0 ? '-' : ''}${grouped}${fraction ? `,${fraction}` : ''}`;
}

// Só a palavra (ou a frase) na forma certa, sem o número.
function pluralWord(n, one, many) {
    checkForms(one, many);
    return Math.abs(countOf(n)) === 1 ? one : many;
}

// O número e a palavra na forma certa: plural(3, 'aluno', 'alunos') === '3 alunos'.
function plural(n, one, many, options) {
    checkForms(one, many);
    const count = countOf(n);
    const zero = options && typeof options.zero === 'string' ? options.zero : '';
    if (count === 0 && zero) return zero;
    return `${formatCount(count)} ${Math.abs(count) === 1 ? one : many}`;
}

module.exports = { plural, pluralWord, formatCount };
