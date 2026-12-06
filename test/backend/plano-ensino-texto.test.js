// Motor do Plano de Ensino, utilitários de texto (backend/utils/planoEnsino/texto.mjs): o
// porte dos helpers do gerador do Word confere com as respostas do gerador real
// (test/fixtures/plano-ensino/esperado/funcoes.json, todas as entradas, e os
// asteriscos_soltos e contar_pendentes de cada caso). Os casos de repr, "%" e sorted() que
// não estão nos esperados foram conferidos no Python 3.13 e ficam escritos aqui. O motor é
// ESM e entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = () => import(pathToFileURL(path.join(MOTOR, 'texto.mjs')).href);
const lerJson = arquivo => JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\ufeff/, ''));
const funcoes = lerJson(path.join(FIXTURES, 'esperado', 'funcoes.json'));

// Nome no gerador -> função do motor (com um argumento só, como o funcoes.json grava).
function mapaFuncoes(T) {
    return {
        parse_tempo: T.parseTempo,
        pendente: T.pendente,
        partes_enfase: T.partesEnfase,
        asteriscos_soltos: x => T.asteriscosSoltos(x),
        contar_pendentes: x => T.contarPendentes(x),
        txt: T.txt,
        itens: T.itens,
        faixa_ids: T.faixaIds,
        lista_num: T.listaNum,
        intervalo: T.intervalo,
        nn: T.nn,
        iniciais_maiusculas: T.iniciaisMaiusculas,
        marca_efetiva: T.marcaEfetiva,
    };
}

function conferirEntrada(nome, fn, entrada) {
    const rotulo = `${nome}(${JSON.stringify(entrada.entrada)})`;
    if ('erro' in entrada) {
        assert.throws(() => fn(entrada.entrada), e => e.name === entrada.erro, rotulo);
    } else {
        assert.deepStrictEqual(fn(entrada.entrada), entrada.saida, rotulo);
    }
}

test('[UC-PLANO-007] plano de ensino, texto: todas as entradas do funcoes.json batem com o gerador', async () => {
    const T = await carregar();
    const mapa = mapaFuncoes(T);
    const fora = ['MARCA_PADRAO', 'MARCA_OBRIGATORIAS', 'TEXTO_PENDENTE', 'arvores'];
    const chaves = Object.keys(funcoes).filter(k => !k.startsWith('ArvoreK.') && !fora.includes(k));
    assert.deepStrictEqual(chaves.slice().sort(), Object.keys(mapa).sort(), 'toda função do funcoes.json tem par no motor');
    let total = 0;
    for (const nome of chaves) {
        assert.ok(funcoes[nome].length >= 15, `${nome} com pelo menos 15 entradas`);
        for (const entrada of funcoes[nome]) {
            conferirEntrada(nome, mapa[nome], entrada);
            total += 1;
        }
    }
    // 269 + Unicode 16 que o Python 3.13 (Unicode 15.1) não conhece: dígito Garay no tempo e no nn,
    // e três letras sem maiúscula no 15.1; e duas marcas com a chave "__proto__".
    assert.equal(total, 276);
});

test('[UC-PLANO-007] plano de ensino, texto: marcaEfetiva guarda "__proto__" como chave comum', async () => {
    const T = await carregar();
    for (const { entrada, saida } of funcoes.marca_efetiva.filter(e => JSON.stringify(e.entrada).includes('__proto__'))) {
        const m = T.marcaEfetiva(entrada);
        assert.equal(Object.getPrototypeOf(m), Object.prototype, 'o protótipo do resultado não muda');
        assert.ok(Object.prototype.hasOwnProperty.call(m, '__proto__'));
        assert.deepStrictEqual(m, saida);
    }
    // Objeto em "__proto__": no Python é só mais uma chave; nada passa a ser herdado dele.
    const m = T.marcaEfetiva(JSON.parse('{"marca": {"__proto__": {"cor_primaria": "X"}}}'));
    assert.equal(m.cor_primaria, T.MARCA_PADRAO.cor_primaria);
});

test('[UC-PLANO-007] plano de ensino, texto: constantes iguais às do gerador', async () => {
    const T = await carregar();
    assert.deepStrictEqual({ ...T.MARCA_PADRAO }, funcoes.MARCA_PADRAO);
    assert.deepStrictEqual([...T.MARCA_OBRIGATORIAS], funcoes.MARCA_OBRIGATORIAS);
    assert.equal(T.TEXTO_PENDENTE, funcoes.TEXTO_PENDENTE);
    assert.ok(Object.isFrozen(T.MARCA_PADRAO));
    const m = T.marcaEfetiva({ marca: { nome_empresa: 'X' } });
    m.fonte = 'Outra';
    assert.equal(T.MARCA_PADRAO.fonte, 'Arial', 'marcaEfetiva devolve cópia');
});

test('[UC-PLANO-007] plano de ensino, texto: asteriscos soltos e pendências de cada caso iguais aos do gerador', async () => {
    const T = await carregar();
    const pasta = path.join(FIXTURES, 'esperado');
    // Só as respostas de um plano (as que têm "arquivo"): a pasta tem outros esperados.
    const casos = fs.readdirSync(pasta).sort()
        .map(nome => [nome, lerJson(path.join(pasta, nome))])
        .filter(([, esperado]) => typeof esperado.arquivo === 'string' && 'asteriscos_soltos' in esperado);
    assert.ok(casos.length >= 53, `53 planos (2 exemplos, 49 casos, 2 com logo); achei ${casos.length}`);
    for (const [nome, esperado] of casos) {
        const plano = lerJson(path.join(FIXTURES, esperado.arquivo));
        if (esperado.variante) plano.meta.marca.logo_path = 'logo-teste.png';
        assert.deepStrictEqual(T.asteriscosSoltos(plano), esperado.asteriscos_soltos, `${nome}: asteriscos`);
        assert.deepStrictEqual(T.contarPendentes(plano), esperado.contar_pendentes, `${nome}: pendências`);
    }
    const lpv = lerJson(path.join(FIXTURES, 'entrada', 'lpv.json'));
    assert.equal(T.contarPendentes(lpv).length, 37, 'LPV com 37 pendências (espec)');
});

test('[UC-PLANO-007] plano de ensino, texto: repr e str como o Python (listas, None, True, 80 x 80.0)', async () => {
    const T = await carregar();
    const casos = [
        [null, 'None'], [true, 'True'], [false, 'False'], [0, '0'], [-3, '-3'], [80, '80'],
        [0.1, '0.1'], [-2.25, '-2.25'], [1234567890123456.5, '1234567890123456.5'],
        [1e-5, '1e-05'], [0.0001, '0.0001'], [2.5e-7, '2.5e-07'],
        ['abc', "'abc'"], ["it's", '"it\'s"'], ['a"b', '\'a"b\''], ['a\'b"c', '\'a\\\'b"c\''],
        ['\u0085\u200b\ufeff\u007f\u00a0\u2028 é\u{1F600}\u{E0001}', "'\\x85\\u200b\\ufeff\\x7f\\xa0\\u2028 é\u{1F600}\\U000e0001'"],
        ['tab\there\nnl\\', "'tab\\there\\nnl\\\\'"], ['\u0000\u001f', "'\\x00\\x1f'"], ['\ud800', "'\\ud800'"],
        [[1, 2], '[1, 2]'], [['a', null, true], "['a', None, True]"], [{ a: 1, b: [1.5, 'x'] }, "{'a': 1, 'b': [1.5, 'x']}"],
        [[], '[]'], [{}, '{}'], [[[]], '[[]]'],
    ];
    for (const [valor, esperado] of casos) assert.equal(T.reprPython(valor), esperado, JSON.stringify(valor));
    assert.equal(T.reprPython(new T.NumeroDecimal(80)), '80.0');
    assert.equal(T.reprPython(80, { decimal: true }), '80.0');
    assert.equal(T.reprPython([4, 4], { decimal: true }), '[4.0, 4.0]');
    assert.equal(T.reprPython(new T.NumeroDecimal(1e16)), '1e+16');
    assert.equal(T.strPython('abc'), 'abc');
    assert.equal(T.strPython(['abc']), "['abc']");
    assert.equal(T.strPython(new T.NumeroDecimal(16)), '16.0');
});

test('[UC-PLANO-007] plano de ensino, texto: formatação "%" como o Python', async () => {
    const T = await carregar();
    const casos = [
        ['%s x %s', [null, 4], 'None x 4'], ['%d h', [80], '80 h'], ['%dh%02d', [3, 5], '3h05'],
        ['%dh%02d', [0, 0], '0h00'], ['%s', [[17, 18]], '[17, 18]'], ['%d', [true], '1'], ['%d', [3.7], '3'],
        ['%d', [-0.5], '0'], ['%5d|%-5d|%05d|%02d', [3, 3, 3, -3], '    3|3    |00003|-3'], ['%+d % d', [5, 5], '+5  5'],
        ['%.2s|%5s|%-5s|', ['abc', 'ab', 'ab'], 'ab|   ab|ab   |'], ['%r', ['a'], "'a'"], ['100%% %s', ['ok'], '100% ok'],
        ['%3s', ['\u{1F600}'], '  \u{1F600}'], ['%s horas', [new T.NumeroDecimal(80)], '80.0 horas'],
        ['%d h', [new T.NumeroDecimal(4)], '4 h'],
    ];
    for (const [fmt, args, esperado] of casos) assert.equal(T.formatarPython(fmt, ...args), esperado, fmt);
    assert.throws(() => T.formatarPython('%d', 'x'), TypeError);
    assert.throws(() => T.formatarPython('%d', null), TypeError);
    assert.throws(() => T.formatarPython('%s %s', 1), TypeError);
    assert.throws(() => T.formatarPython('%s', 1, 2), TypeError);
    assert.throws(() => T.formatarPython('%x', 1), e => e.name === 'ValueError');
});

test('[UC-PLANO-007] plano de ensino, texto: sorted(), < e == como o Python', async () => {
    const T = await carregar();
    const casos = [
        [[10, 9, 2], [2, 9, 10]], [['b', 'a', 'B'], ['B', 'a', 'b']],
        [['\uffff', '\u{1F600}', '\ue000', 'a'], ['a', '\ue000', '\uffff', '\u{1F600}']],
        [[true, 2, 0, 1.5], [0, true, 1.5, 2]], [[[1, 'a'], [1], [0, 'z']], [[0, 'z'], [1], [1, 'a']]],
        [[null], [null]], [[[1, null], [1, null]], [[1, null], [1, null]]], [[[2, null], [1, null]], [[1, null], [2, null]]],
        ['cab', ['a', 'b', 'c']], [{ b: 1, a: 2 }, ['a', 'b']],
    ];
    for (const [entrada, esperado] of casos) assert.deepStrictEqual(T.ordenarPython(entrada), esperado, JSON.stringify(entrada));
    for (const ruim of [[1, 'a'], [null, null], [null, 1], [{ a: 1 }, { b: 2 }], [[1], ['a']]]) {
        assert.throws(() => T.ordenarPython(ruim), TypeError, JSON.stringify(ruim));
    }
    assert.throws(() => T.ordenarPython(null), TypeError);
    const original = [3, 1];
    assert.deepStrictEqual(T.ordenarPython(original), [1, 3]);
    assert.deepStrictEqual(original, [3, 1], 'ordenarPython não muda a lista');
    assert.deepStrictEqual(T.ordenarPython(['SA10', 'SA9'], s => Number(s.slice(2))), ['SA9', 'SA10']);
    assert.ok(T.igualPython(1, true) && T.igualPython(1, new T.NumeroDecimal(1)) && T.igualPython([1, [null]], [true, [null]]));
    assert.ok(!T.igualPython('1', 1) && !T.igualPython(null, 0) && !T.igualPython({ a: 1 }, { a: 1, b: 2 }));
    assert.ok(T.compararPython('\uffff', '\u{1F600}') < 0, 'ponto de código, não unidade UTF-16');
});

test('[UC-PLANO-007] plano de ensino, texto: tipos, "not x", strip() e join() do Python', async () => {
    const T = await carregar();
    const tipos = [[null, 'NoneType'], [true, 'bool'], [80, 'int'], [8.5, 'float'], [new T.NumeroDecimal(80), 'float'],
        ['', 'str'], [[], 'list'], [{}, 'dict']];
    for (const [valor, tipo] of tipos) assert.equal(T.tipoPython(valor), tipo);
    assert.deepStrictEqual([true, 80, new T.NumeroDecimal(80), '80', 8.5].map(T.ehIntPython), [true, true, false, false, false]);
    for (const falso of [null, undefined, false, 0, '', [], {}, new T.NumeroDecimal(0)]) assert.ok(T.falsoPython(falso));
    for (const verdadeiro of [true, 1, ' ', [0], { a: null }, NaN]) assert.ok(!T.falsoPython(verdadeiro));
    assert.equal(T.stripPython('\u001c\u0085 x \u3000\n'), 'x');
    assert.equal(T.stripPython('\ufeffx'), '\ufeffx', 'o BOM não é espaço para o Python');
    assert.equal(T.juntarPython(', ', ['a', 'b']), 'a, b');
    assert.throws(() => T.juntarPython(', ', ['a', 1]), TypeError);
    assert.deepStrictEqual(T.iteravelPython('a\u{1F600}'), ['a', '\u{1F600}']);
    assert.throws(() => T.iteravelPython(5), TypeError);
    assert.equal(T.chavePython(true), 1);
    assert.throws(() => T.chavePython(['K1']), TypeError);
    const erro = T.erroPython('KeyError', 'id');
    assert.equal(erro.name, 'KeyError');
    assert.ok(T.erroPython('TypeError') instanceof TypeError);
});

test('[UC-PLANO-007] plano de ensino, texto: tempo canônico (espec 5.8) e volta pelo parseTempo', async () => {
    const T = await carregar();
    assert.equal(T.tempoCanonico(0, 50), '0h00–0h50');
    assert.equal(T.tempoCanonico(195, 240), '3h15–4h00');
    assert.equal(T.tempoCanonico(600, 605), '10h00–10h05');
    for (const [a, b] of [[0, 30], [50, 110], [215, 240], [720, 780]]) {
        assert.deepStrictEqual(T.parseTempo(T.tempoCanonico(a, b)), [a, b]);
    }
    assert.deepStrictEqual(T.parseTempo('\u0085 0h00 - 0h30 \u00a0'), [0, 30], 'espaços do Python em volta');
    assert.equal(T.parseTempo('\ufeff0h00–0h30'), null, 'o BOM não é espaço para o Python');
});

test('[UC-PLANO-007] plano de ensino, texto: limpeza da seção 5.0 por tipo de campo', async () => {
    const T = await carregar();
    const casos = [
        ['textoLongo', 'a\r\nb\rc\u000bd\ne', 'a\nb\nc\nd\ne'],
        ['linhas', 'item 1\r\nitem 2\u000b', 'item 1\nitem 2\n'],
        ['texto', 'a\r\nb\rc\u000bd\ne', 'a b c d e'],
        ['lista', 'um\nitem', 'um item'],
        ['texto', 'tab\tfica', 'tab\tfica'],
        ['textoLongo', 'x\u0000\u0001\u0008\u000c\u001b\u001fy', 'xy'],
        ['texto', '\ufeffin\u0085icio', 'inicio'],
        ['textoLongo', 'a\ufffeb\uffffc\ud800d\udc00e', 'abcde'],
        ['texto', 'emoji \u{1F600} fica', 'emoji \u{1F600} fica'],
        ['texto', 'preco*qtd e *ênfase*', 'preco*qtd e *ênfase*'],
    ];
    for (const [tipo, entrada, esperado] of casos) assert.equal(T.limparTexto(entrada, tipo), esperado, `${tipo}: ${JSON.stringify(entrada)}`);
    assert.equal(T.limparTexto('a\nb'), 'a b', 'o padrão é texto de uma linha');
    assert.equal(T.limparTexto('a\nb', 'texto longo'), 'a\nb');
    assert.equal(T.limparTexto(80, 'texto'), 80, 'o que não é texto passa como está');
    assert.throws(() => T.limparTexto('x', 'desconhecido'), TypeError);
    const limpo = T.limparTexto('Objetivo\u000bcom quebra\r\n', 'textoLongo');
    assert.ok(!/[\u0000-\u0008\u000b-\u001f]/.test(limpo));
});

test('[UC-PLANO-007] plano de ensino, texto: lerEnfase mostra os trechos do Word e escreverEnfase troca o asterisco por U+2217', async () => {
    const T = await carregar();
    assert.deepStrictEqual(T.lerEnfase('SILVA. ***Big Data*:** guia.'), [
        { texto: 'SILVA. ', negrito: false, italico: false },
        { texto: 'Big Data', negrito: true, italico: true },
        { texto: ':', negrito: true, italico: false },
        { texto: ' guia.', negrito: false, italico: false },
    ]);
    assert.deepStrictEqual(T.lerEnfase(null), []);
    assert.equal(T.ASTERISCO_TEXTO, '∗');
    const s = (texto, negrito = false, italico = false) => ({ texto, negrito, italico });
    assert.equal(T.escreverEnfase([s('preco*qtd')]), 'preco∗qtd');
    assert.equal(T.escreverEnfase([s('o '), s('Array', false, true), s(' e '), s('X', true), s(' e '), s('Y', true, true)]), 'o *Array* e **X** e ***Y***');
    assert.equal(T.escreverEnfase([s(' a ', false, true)]), ' *a* ', 'espaço da borda sai da ênfase');
    assert.equal(T.escreverEnfase([s('a', false, true), s('b', false, true), s('', true)]), '*ab*', 'vizinhos iguais juntos, vazio some');
    assert.equal(T.escreverEnfase([s('a', false, true), s('b', true, true)]), '*a****b***');
    assert.equal(T.escreverEnfase([['x', true, false], ['y', false, false]]), '**x**y', 'aceita a saída de partesEnfase');
    assert.equal(T.escreverEnfase([s('   ', true)]), '   ');
    assert.equal(T.escreverEnfase([]), '');
    assert.deepStrictEqual(T.asteriscosSoltos({ a: T.escreverEnfase([s('2 * 3 = 6')]) }), [], 'sem asterisco solto depois de escrever');
    const texto = 'Leia *O Cortiço* e **anote**: ***tudo***.';
    assert.equal(T.escreverEnfase(T.lerEnfase(texto)), texto, 'texto canônico volta igual');
});

test('[UC-PLANO-007] plano de ensino, texto: escreverEnfase e lerEnfase de volta dão os mesmos trechos (combinações até 3)', async () => {
    const T = await carregar();
    const estilos = [[false, false], [false, true], [true, false], [true, true]];
    const textos = ['a', 'b c', ' d', 'e ', '*', 'x\ny', ' ', 'é\u{1F600}'];
    const segs = [];
    for (const [negrito, italico] of estilos) for (const texto of textos) segs.push({ texto, negrito, italico });
    let total = 0;
    const conferir = lista => {
        const escrito = T.escreverEnfase(lista);
        assert.deepStrictEqual(T.lerEnfase(escrito), T.normalizarSegmentos(lista), JSON.stringify(lista));
        assert.ok(!T.asteriscosSoltos({ k: escrito }).length, escrito);
        total += 1;
    };
    for (const a of segs) {
        conferir([a]);
        for (const b of segs) {
            conferir([a, b]);
            for (const c of segs) conferir([a, b, c]);
        }
    }
    assert.equal(total, 33824);
});

test('[UC-PLANO-007] plano de ensino, texto: strip, pendente, bordas e nn em tempo linear (texto com 200 mil espaços)', async () => {
    const T = await carregar();
    const espacos = ' \t'.repeat(100000);
    const meio = `a${espacos}b`;
    const inicio = performance.now();
    assert.equal(T.stripPython(meio), meio);
    assert.equal(T.stripPython(`${espacos}x${espacos}`), 'x');
    assert.equal(T.pendente(meio), false);
    assert.equal(T.pendente(`${espacos}A PREENCHER${espacos}`), true);
    assert.deepEqual(T.normalizarSegmentos([{ texto: meio, negrito: true, italico: false }]).map(t => t.texto.length), [meio.length]);
    const semNumeroNoFim = `SA${'1'.repeat(200000)}x`;
    assert.equal(T.nn(semNumeroNoFim), semNumeroNoFim, 'sem número no fim, volta o valor');
    assert.equal(T.nn(`SA${' '.repeat(200000)}7`), '07');
    // Antes, 40 mil espaços já levavam cerca de 1 s (regex com retrocesso quadrático).
    assert.ok(performance.now() - inicio < 500, `${Math.round(performance.now() - inicio)} ms`);
});

test('[UC-PLANO-007] plano de ensino, texto: pendente olha só o começo; comCacheDeEnfase guarda as partes durante a chamada', async () => {
    const T = await carregar();
    // Mesmo resultado que s.lower().startswith("a preencher") do gerador, também com letras que
    // mudam de tamanho na minúscula (İ) e com o sinal de Kelvin.
    for (const [texto, esperado] of [['A Preencher', true], ['a preencherx', true], ['İ preencher', false], ['A PREENCHE', false],
        ['K preencher', false], ['  a preencher conforme', true], ['ª preencher', false]]) {
        assert.equal(T.pendente(texto), esperado, JSON.stringify(texto));
    }
    const texto = 'Um *itálico* e **negrito**.';
    const fora = T.partesEnfase(texto);
    assert.notEqual(T.partesEnfase(texto), fora, 'fora do cache, cada chamada monta a lista');
    const dentro = T.comCacheDeEnfase(() => {
        const a = T.partesEnfase(texto);
        assert.equal(T.partesEnfase(texto), a, 'dentro, o mesmo texto devolve a mesma lista');
        assert.equal(T.comCacheDeEnfase(() => T.partesEnfase(texto)), a, 'aninhado usa o mesmo cache');
        return a;
    });
    assert.deepStrictEqual(dentro, fora);
    assert.notEqual(T.partesEnfase(texto), dentro, 'o cache acaba com a chamada');
    assert.throws(() => T.comCacheDeEnfase(() => { throw new Error('x'); }), /x/);
    assert.notEqual(T.partesEnfase(texto), T.partesEnfase(texto), 'e acaba também quando a função lança');
});

test('[UC-PLANO-007] plano de ensino, texto: o motor não depende de fora nem cita o cliente', () => {
    for (const nome of ['texto.mjs', 'arvoreK.mjs']) {
        const fonte = fs.readFileSync(path.join(MOTOR, nome), 'utf8');
        assert.doesNotMatch(fonte, /SENAI|MSEP|Learn4Us/i, `${nome}: produto genérico`);
        assert.doesNotMatch(fonte, /\brequire\(|from 'node:|\bprocess\.|Date\.now\(|new Date\(\)|Math\.random/, `${nome}: função pura`);
        assert.ok(fonte.split('\n').length <= 800, `${nome}: até 800 linhas`);
    }
});
