// Leitor da query string (backend/utils/httpQuery.js), que saiu do server.js na fase 4 (D0b)
// para o arquivo não passar do teto de linhas da R8. O comportamento pela app inteira está
// em entrada-e-erros.test.js ([UC-ERRO-001]); aqui, a função sozinha e a ligação no createApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseQueryLastValue } = require('../../backend/utils/httpQuery.js');

test('[UC-ERRO-001] parseQueryLastValue: parâmetro repetido vale o último, sempre texto, sem protótipo nem aninhamento', () => {
    const parsed = parseQueryLastValue('email=a%40x.local&email=b%40x.local&nested[a]=1&vazio=&mais=um+dois&__proto__=x&constructor=y');
    assert.equal(Object.getPrototypeOf(parsed), null);
    assert.deepEqual(Object.keys(parsed), ['email', 'nested[a]', 'vazio', 'mais', '__proto__', 'constructor']);
    assert.equal(parsed.email, 'b@x.local');
    assert.equal(parsed['nested[a]'], '1');
    assert.equal(parsed.vazio, '');
    assert.equal(parsed.mais, 'um dois');
    // Nome perigoso é só uma chave de texto (o objeto não tem protótipo para trocar).
    assert.equal(Object.getOwnPropertyDescriptor(parsed, '__proto__').value, 'x');
    assert.equal(parsed.constructor, 'y');
    assert.equal(typeof parsed.email, 'string');
    for (const empty of ['', null, undefined]) {
        const value = parseQueryLastValue(empty);
        assert.equal(Object.getPrototypeOf(value), null);
        assert.deepEqual(Object.keys(value), []);
    }
    // O Express pode entregar a query já como texto de outro tipo: vira texto antes.
    assert.deepEqual({ ...parseQueryLastValue(Buffer.from('a=1&a=2')) }, { a: '2' });
});

test('[UC-ERRO-001] o server.js usa o leitor do httpQuery.js (sem cópia própria)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'server.js'), 'utf8');
    assert.match(source, /const \{ parseQueryLastValue \} = require\('\.\/utils\/httpQuery\.js'\);/);
    assert.match(source, /app\.set\('query parser', parseQueryLastValue\);/);
    assert.doesNotMatch(source, /function parseQueryLastValue/);
});
