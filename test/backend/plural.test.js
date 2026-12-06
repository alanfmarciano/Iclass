const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { plural, pluralWord, formatCount } = require('../../backend/utils/plural.js');

const WEB_PLURAL = pathToFileURL(path.join(__dirname, '..', '..', 'web', 'src', 'lib', 'plural.js')).href;

test('[UC-TEXTO-002] plural do servidor (contrato C11): singular só para 1, número no jeito do Brasil', () => {
    assert.equal(plural(1, 'aluno', 'alunos'), '1 aluno');
    assert.equal(plural(-1, 'ponto', 'pontos'), '-1 ponto');
    assert.equal(plural(0, 'aluno', 'alunos'), '0 alunos');
    assert.equal(plural(2, 'questão', 'questões'), '2 questões');
    assert.equal(plural(1234, 'entrega', 'entregas'), '1.234 entregas');
    assert.equal(plural(1000000, 'pedido', 'pedidos'), '1.000.000 pedidos');
    assert.equal(plural(2.5, 'hora', 'horas'), '2,5 horas');
    assert.equal(plural('7', 'aluno', 'alunos'), '7 alunos');
    for (const value of [null, undefined, NaN, Infinity, '', 'abc', {}, Symbol('x')]) {
        assert.equal(plural(value, 'aluno', 'alunos'), '0 alunos');
    }
    assert.equal(plural(0, 'aluno', 'alunos', { zero: 'Nenhum aluno' }), 'Nenhum aluno');
    assert.equal(plural(0, 'aluno', 'alunos', null), '0 alunos');
    assert.equal(pluralWord(1, 'foi apagado', 'foram apagados'), 'foi apagado');
    assert.equal(pluralWord(3, 'foi apagado', 'foram apagados'), 'foram apagados');
    assert.equal(formatCount(-0), '0');
    assert.throws(() => plural(2, 'aluno'), TypeError);
    assert.throws(() => pluralWord(2, null, 'alunos'), TypeError);
});

test('[UC-TEXTO-002] o plural do servidor e o da tela dão o mesmo texto para a mesma entrada', async () => {
    const web = await import(WEB_PLURAL);
    const cases = [
        [0], [1], [-1], [2], [999], [1000], [1234], [-12345.75], [1.5], [0.25], [1e21], [-0],
        ['1'], [' 3 '], [''], [null], [undefined], [NaN], [Infinity], ['abc'], [true],
        [0, { zero: 'Nenhum aluno' }], [1, { zero: 'Nenhum aluno' }], [0, null],
    ];
    for (const [n, options] of cases) {
        const label = `plural(${String(n)}${options === undefined ? '' : `, ${JSON.stringify(options)}`})`;
        assert.equal(web.plural(n, 'aluno', 'alunos', options), plural(n, 'aluno', 'alunos', options), label);
        assert.equal(web.pluralWord(n, 'aluno', 'alunos'), pluralWord(n, 'aluno', 'alunos'), label);
        assert.equal(web.formatCount(n), formatCount(n), label);
    }
});
