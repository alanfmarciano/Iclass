// Conferidor do esquema do Plano de Ensino (backend/utils/planoEnsino/esquema.mjs), base da regra
// V16 (especificação, seções 6 e 9). A referência é o jsonschema do Python (Draft202012Validator
// com FormatChecker): para cada arquivo de test/fixtures/plano-ensino/entrada e casos, e para os
// casos de borda de esperado/esquema-bordas.json (gerar-esquema-bordas.py), o resultado e a lista
// de (caminho, palavra) dos erros têm de bater. As mensagens são nossas, em pt-BR.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = (arquivo) => import(pathToFileURL(path.join(MOTOR, arquivo)).href);
const lerTexto = (relativo) => fs.readFileSync(path.join(FIXTURES, relativo), 'utf8');
const lerJson = (relativo) => JSON.parse(lerTexto(relativo));
const semBom = (texto) => (texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto);
const pares = (erros) => erros.map((e) => [e.caminho, e.palavra]);

const ARQUIVOS = ['entrada', 'casos'].flatMap((pasta) => fs.readdirSync(path.join(FIXTURES, pasta))
    .filter((n) => n.endsWith('.json'))
    .sort()
    .map((n) => ({ relativo: `${pasta}/${n}`, nome: n.slice(0, -5) })));
const BORDAS = lerJson('esperado/esquema-bordas.json');

async function validar(dado, esquema) {
    const { validarEsquema } = await carregar('esquema.mjs');
    return esquema === undefined ? validarEsquema(dado) : validarEsquema(dado, esquema);
}

// Onde o "re" do Python e a RegExp do JavaScript (flag u, como o draft 2020-12 manda) discordam.
// O esperado de esquema-bordas.json é o do jsonschema; aqui fica o do JavaScript.
const DIVERGENCIAS = {
    div_id_com_quebra_no_fim: { valido: false, pares: [[['sas', 0, 'id'], 'pattern']] },
    div_item_com_quebra_no_fim: { valido: false, pares: [[['referencias_basicas', 0], 'pattern']] },
    div_digito_arabe: { valido: false, pares: [[['capacidades_basicas', 0, 'id'], 'pattern']] },
    div_texto_bom: { valido: false, pares: [[['identificacao', 'curso'], 'pattern']] },
    div_texto_nel: { valido: true, pares: [] },
    // O "." do ECMA-262 não casa \r, U+2028 nem U+2029 (limparTexto troca os três antes).
    div_ponto_cr: { valido: false, pares: [[['identificacao', 'num_alunos'], 'oneOf']] },
    div_ponto_2029: { valido: false, pares: [[['sas', 0, 'aulas', 0, 'data'], 'pattern']] },
    // O \s do ECMA-262 não inclui U+001C: o "not" (começa com "A preencher") não acusa; os dois recusam.
    div_espaco_x1c: { valido: false, pares: [[['meta', 'marca', 'nome_empresa'], 'pattern']] },
};
// Esquema false numa propriedade: o descend() do jsonschema 4.26 devolve o erro antes de pôr o
// último trecho no caminho. Aqui o caminho é o da propriedade, como o draft 2020-12 diz.
const AVULSOS_DIVERGENTES = { 'esquema_false#0': { valido: false, pares: [[['a'], null]] } };

function aplicar(base, operacoes) {
    let doc = structuredClone(base);
    const numeros = [];
    for (const op of operacoes) {
        let valor = structuredClone(op.valor);
        if (op.op === 'numero') {
            valor = `@@NUMERO_${numeros.length}@@`;
            numeros.push(op.texto);
        }
        if (!op.caminho.length) {
            doc = valor;
            continue;
        }
        const pai = op.caminho.slice(0, -1).reduce((no, trecho) => no[trecho], doc);
        const ultimo = op.caminho[op.caminho.length - 1];
        if (op.op === 'remover') {
            if (Array.isArray(pai)) pai.splice(ultimo, 1);
            else delete pai[ultimo];
        } else {
            pai[ultimo] = valor;
        }
    }
    let texto = JSON.stringify(doc, null, 1);
    numeros.forEach((bruto, i) => {
        const marca = `"@@NUMERO_${i}@@"`;
        assert.equal(texto.split(marca).length, 2, marca);
        texto = texto.replace(marca, bruto);
    });
    return texto;
}

function palavrasDoEsquema(no, achadas = new Set()) {
    if (typeof no === 'boolean') return achadas;
    for (const [k, v] of Object.entries(no)) {
        achadas.add(k);
        if (['properties', 'patternProperties', '$defs', 'dependentSchemas'].includes(k)) {
            Object.values(v).forEach((s) => palavrasDoEsquema(s, achadas));
        } else if (['allOf', 'anyOf', 'oneOf', 'prefixItems'].includes(k)) {
            v.forEach((s) => palavrasDoEsquema(s, achadas));
        } else if (['items', 'additionalProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames',
            'unevaluatedItems', 'unevaluatedProperties'].includes(k)) {
            palavrasDoEsquema(v, achadas);
        }
    }
    return achadas;
}

test('[UC-PLANO-005] esquemaPlano.mjs é o mesmo objeto de plano_ensino.schema.json', async () => {
    const { default: esquemaPlano } = await carregar('esquemaPlano.mjs');
    assert.deepStrictEqual(esquemaPlano, lerJson('plano_ensino.schema.json'));
});

test('[UC-PLANO-005] o validador conhece todas as palavras-chave do esquema do plano e prepara uma vez só', async () => {
    const { PALAVRAS_CONHECIDAS, prepararEsquema } = await carregar('esquema.mjs');
    const { default: esquemaPlano } = await carregar('esquemaPlano.mjs');
    const achadas = [...palavrasDoEsquema(esquemaPlano)];
    const desconhecidas = achadas.filter((k) => !PALAVRAS_CONHECIDAS.includes(k) && !k.startsWith('x-'));
    assert.deepEqual(desconhecidas, []);
    for (const k of ['$ref', '$defs', 'oneOf', 'not', 'if', 'then', 'uniqueItems', 'x-origem']) assert.ok(achadas.includes(k), k);
    const preparado = prepararEsquema(esquemaPlano);
    assert.equal(prepararEsquema(), preparado);
    assert.equal(prepararEsquema(esquemaPlano), preparado);
});

test('[UC-PLANO-005] palavra-chave desconhecida ou esquema malformado falha ao preparar', async () => {
    const { prepararEsquema, validarEsquema } = await carregar('esquema.mjs');
    const casos = [
        [{ type: 'string', minContains: 1 }, /em #\/minContains: palavra-chave desconhecida "minContains"/],
        [{ properties: { a: { unevaluatedProperties: false } } }, /#\/properties\/a\/unevaluatedProperties/],
        [{ $defs: { semUso: { contentMediaType: 'text/plain' } } }, /#\/\$defs\/semUso\/contentMediaType/],
        [{ pattern: '(?P<nome>a)' }, /padrão que o JavaScript não aceita/],
        [{ patternProperties: { '[': {} } }, /padrão que o JavaScript não aceita/],
        [{ $ref: 'outro.json#/$defs/a' }, /só \$ref dentro do próprio esquema/],
        [{ $ref: '#/$defs/nada' }, /não existe/],
        [{ $ref: '#ancora' }, /âncora não suportada/],
        [{ $schema: 'http://json-schema.org/draft-07/schema#' }, /só o draft 2020-12/],
        [{ properties: { a: { $id: 'https://x.test/a' } } }, /\$id só na raiz/],
        [{ type: 'texto' }, /tipo desconhecido/],
        [{ type: ['string', 'string'] }, /tipo desconhecido/],
        [{ minLength: -1 }, /inteiro maior ou igual a 0/],
        [{ maxItems: 1.5 }, /inteiro maior ou igual a 0/],
        [{ required: 'a' }, /lista de textos/],
        [{ allOf: [] }, /pelo menos 1 item/],
        [{ items: 'string' }, /objeto, true ou false/],
        [{ minimum: '1' }, /precisa ser um número/],
        [{ uniqueItems: 'sim' }, /true ou false/],
        ...['ipv6', 'regex', 'idn-hostname', 'uuid'].map((f) => [{ format: f }, new RegExp(`o formato "${f}" não é conferido`)]),
    ];
    for (const [esquema, erro] of casos) {
        assert.throws(() => prepararEsquema(esquema), erro, JSON.stringify(esquema));
        assert.throws(() => validarEsquema(null, esquema), erro, JSON.stringify(esquema));
    }
    assert.throws(() => prepararEsquema('esquema'), TypeError);
    assert.throws(() => prepararEsquema(null), TypeError);
    assert.deepEqual(validarEsquema(1, true), { valido: true, erros: [] });
    assert.equal(validarEsquema(1, false).valido, false);
});

for (const { relativo, nome } of ARQUIVOS) {
    test(`[UC-PLANO-005] paridade com o jsonschema: ${relativo}`, async () => {
        const esperado = lerJson(`esperado/${nome}.json`);
        const texto = lerTexto(relativo);
        // bom.json: o gerador recusa o arquivo; o esperado do esquema foi calculado sem o BOM,
        // como a importação (seção 7.5) faz.
        assert.equal(texto.charCodeAt(0) === 0xfeff, esperado.bom === true);
        const r = await validar(JSON.parse(semBom(texto)));
        assert.equal(r.valido, esperado.esquema.valido);
        assert.deepEqual(pares(r.erros), pares(esperado.esquema.erros));
    });
}

test('[UC-PLANO-005] paridade com o jsonschema: variantes com logotipo', async () => {
    for (const nome of ['minimo', 'lpv']) {
        const esperado = lerJson(`esperado/${nome}__com-logo.json`);
        const dado = lerJson(`entrada/${nome}.json`);
        dado.meta.marca.logo_path = esperado.logo.logo_path;
        const r = await validar(dado);
        assert.equal(r.valido, esperado.esquema.valido, nome);
        assert.deepEqual(pares(r.erros), pares(esperado.esquema.erros), nome);
    }
});

test('[UC-PLANO-005] casos de borda no mínimo: esquema e inteiros iguais aos do jsonschema', async () => {
    const { verificarInteiros } = await carregar('esquema.mjs');
    const base = lerJson(BORDAS.base);
    assert.ok(BORDAS.casos.length >= 30);
    const divergentes = BORDAS.casos.filter((c) => c.divergencia).map((c) => c.nome);
    assert.deepEqual(divergentes.sort(), Object.keys(DIVERGENCIAS).sort());
    for (const caso of BORDAS.casos) {
        const texto = aplicar(base, caso.operacoes);
        const r = await validar(JSON.parse(texto));
        const js = DIVERGENCIAS[caso.nome];
        if (js) {
            assert.deepEqual({ valido: r.valido, pares: pares(r.erros) }, js, caso.nome);
            assert.notDeepEqual(pares(caso.esquema.erros), js.pares, `${caso.nome}: o jsonschema passou a concordar`);
        } else {
            assert.equal(r.valido, caso.esquema.valido, caso.nome);
            assert.deepEqual(pares(r.erros), pares(caso.esquema.erros), caso.nome);
        }
        assert.deepEqual(verificarInteiros(texto), caso.inteiros, caso.nome);
    }
});

test('[UC-PLANO-005] esquemas avulsos: palavras-chave e formatos que o esquema do plano não exercita', async () => {
    for (const avulso of BORDAS.avulsos) {
        for (const [i, item] of avulso.dados.entries()) {
            const r = await validar(item.dado, avulso.esquema);
            const rotulo = `${avulso.nome}#${i}`;
            const js = AVULSOS_DIVERGENTES[rotulo];
            if (js) {
                assert.deepEqual({ valido: r.valido, pares: pares(r.erros) }, js, rotulo);
                assert.notDeepEqual(pares(item.erros), js.pares, `${rotulo}: o jsonschema passou a concordar`);
            } else {
                assert.equal(r.valido, item.valido, rotulo);
                assert.deepEqual(pares(r.erros), pares(item.erros), rotulo);
            }
        }
    }
});

test('[UC-PLANO-005] verificarInteiros: os casos com 80.0, 4.0 e 1e400 e nenhum outro arquivo', async () => {
    const { verificarInteiros } = await carregar('esquema.mjs');
    const esperados = {
        f_carga_float: [['identificacao', 'carga_horaria']],
        f4_aula_carga_float: [['sas', 0, 'aulas', 0, 'carga']],
        pa_carga_1e400: [['sas', 0, 'aulas', 0, 'carga']], // expoente num campo inteiro
        pa_legenda_n_bool_float: [['sas', 1, 'aulas', 1, 'n']], // n 4.0
    };
    for (const { relativo, nome } of ARQUIVOS) {
        assert.deepEqual(verificarInteiros(lerTexto(relativo)), esperados[nome] || [], relativo);
    }
});

test('[UC-PLANO-005] verificarInteiros: chave repetida, escapes, texto inválido e esquema próprio', async () => {
    const { verificarInteiros } = await carregar('esquema.mjs');
    // Vale a última chave repetida, como no JSON.parse.
    assert.deepEqual(verificarInteiros('{"identificacao": {"carga_horaria": 80.0, "carga_horaria": 80}}'), []);
    assert.deepEqual(verificarInteiros('{"identificacao": {"carga_horaria": 80, "carga_horaria": 8E1}}'), [['identificacao', 'carga_horaria']]);
    assert.deepEqual(verificarInteiros('{"sas": [{"carga": 1.0}], "sas": [{"carga": 2}]}'), []);
    // Número dentro de texto não conta; chave escrita com escape é a mesma chave.
    assert.deepEqual(
        verificarInteiros('{"objetivo_uc": "a \\" 1.0 \\\\", "\\u0069dentificacao": {"num_sas": 2.0, "encontros": -4e0}}'),
        [['identificacao', 'encontros'], ['identificacao', 'num_sas']],
    );
    assert.deepEqual(verificarInteiros('\ufeff{"identificacao": {"num_sas": 2.50}}'), [['identificacao', 'num_sas']]);
    assert.throws(() => verificarInteiros('{"identificacao": 1.0'), SyntaxError);
    assert.throws(() => verificarInteiros({ identificacao: 1 }), TypeError);
    const esquema = {
        prefixItems: [{ type: 'number' }, { type: ['integer', 'null'] }],
        items: { patternProperties: { '^n': { type: 'integer' } }, additionalProperties: { $ref: '#/$defs/i' } },
        $defs: { i: { anyOf: [{ type: 'integer' }, { type: 'string' }] } },
    };
    assert.deepEqual(verificarInteiros('[1.0, 2.0, {"n1": 3.0, "x": 4.5, "y": 5}, {"n": 1e2}]', esquema),
        [[1], [2, 'n1'], [2, 'x'], [3, 'n']]);
    assert.deepEqual(verificarInteiros('1.0', { type: 'integer' }), [[]]);
    assert.deepEqual(verificarInteiros('1.0', { type: 'number' }), []);
});

test('[UC-PLANO-005] ordem dos erros: caminho com índice numérico e texto por ponto de código', async () => {
    const r = await validar({ a: 1, '￿': 1, '\u{1F600}': 1, b: 's' }, { additionalProperties: { type: 'string' } });
    assert.deepEqual(r.erros.map((e) => e.caminho), [['a'], ['￿'], ['\u{1F600}']]);
    const lista = Array.from({ length: 11 }, (_, i) => (i === 2 || i === 10 ? 1 : 'x'));
    const r2 = await validar(lista, { items: { type: 'string' } });
    assert.deepEqual(r2.erros.map((e) => e.caminho), [[2], [10]]);
    const r3 = await validar({}, { required: ['c', 'a', 'b'] });
    assert.deepEqual(r3.erros.map((e) => e.mensagem), [
        'Falta o campo obrigatório "a".', 'Falta o campo obrigatório "b".', 'Falta o campo obrigatório "c".',
    ]);
});

test('[UC-PLANO-005] chave com undefined conta como ausente; a entrada não muda; o resultado se repete', async () => {
    const minimo = lerJson('entrada/minimo.json');
    const dado = structuredClone(minimo);
    dado.observacoes_fonte = undefined;
    assert.deepEqual(await validar(dado), { valido: true, erros: [] });
    dado.objetivo_uc = undefined;
    const r = await validar(dado);
    assert.deepEqual(pares(r.erros), [[[], 'required']]);
    const ruim = aplicar(minimo, BORDAS.casos.find((c) => c.nome === 'decisao_fora_da_lista').operacoes);
    const antes = JSON.parse(ruim);
    const copia = structuredClone(antes);
    const r1 = await validar(antes);
    assert.deepEqual(antes, copia);
    assert.deepEqual(await validar(antes), r1);
});

test('[UC-PLANO-005] mensagens em pt-BR', async () => {
    const minimo = lerJson('entrada/minimo.json');
    const caso = (nome) => aplicar(minimo, BORDAS.casos.find((c) => c.nome === nome).operacoes);
    const mensagens = async (nome) => (await validar(JSON.parse(caso(nome)))).erros.map((e) => e.mensagem);
    assert.deepEqual(await mensagens('falta_campo_raiz'), ['Falta o campo obrigatório "historico_versoes".']);
    assert.deepEqual(await mensagens('campos_a_mais_no_encontro'), ['Campos não previstos no esquema: "nota", "obs".']);
    assert.deepEqual(await mensagens('campo_a_mais_raiz'), ['Campo não previsto no esquema: "extra".']);
    assert.deepEqual(await mensagens('tipo_texto_em_inteiro'), ['Tipo errado: deveria ser número inteiro, mas é texto.']);
    assert.deepEqual(await mensagens('tipo_decimal_em_inteiro'), ['Tipo errado: deveria ser número inteiro, mas é número com parte decimal.']);
    assert.deepEqual(await mensagens('lista_vazia'), ['A lista não pode ficar vazia.']);
    assert.deepEqual(await mensagens('niveis_um_so'), ['A lista precisa de pelo menos 2 itens (tem 1).']);
    assert.deepEqual(await mensagens('sequencia_9_blocos'), ['A lista aceita até 8 itens (tem 9).']);
    assert.deepEqual(await mensagens('hpe_13'), ['13 é maior que o máximo aceito (12).']);
    assert.deepEqual(await mensagens('encontros_repetidos'), ['A lista tem itens repetidos: 1.']);
    assert.deepEqual(await mensagens('num_alunos_genero'), ['"Definida no plano da turma" não se encaixa em nenhuma das formas aceitas.']);
    assert.deepEqual(await mensagens('marca_referencia_pendente'), ['"  a PREENCHER" não é permitido aqui.']);
    assert.deepEqual(await mensagens('enum_status'), ['"rascunho" não é um dos valores aceitos: "Rascunho", "Em validação", "Devolvido para ajustes", "Aprovado".']);
    assert.deepEqual(await mensagens('texto_vazio'), ['Não pode ficar vazio.', '"" não está no formato esperado (padrão ^(?=[\\s\\S]*\\S)[^\\u0000-\\u0008\\u000B-\\u001F]*$).']);
    // O padrão sai como está no esquema (o .source da RegExp escreveria \/ no lugar da barra).
    assert.deepEqual(await mensagens('pattern_data_iso'), ['"2026-11-30" não está no formato esperado (padrão ^(0[1-9]|[12]\\d|3[01])/(0[1-9]|1[0-2])/\\d{4}$).']);
    assert.deepEqual(await mensagens('texto_controle'), ['"ok\\u0001" não está no formato esperado (padrão ^[^\\u0000-\\u0008\\u000B-\\u001F]*$).']);
    // Nenhuma mensagem em inglês (as do jsonschema ficam só nos esperados).
    const todas = [];
    for (const { relativo } of ARQUIVOS) todas.push(...(await validar(JSON.parse(semBom(lerTexto(relativo))))).erros);
    for (const c of BORDAS.casos) todas.push(...(await validar(JSON.parse(aplicar(minimo, c.operacoes)))).erros);
    for (const a of BORDAS.avulsos) for (const d of a.dados) todas.push(...(await validar(d.dado, a.esquema)).erros);
    assert.ok(todas.length > 100);
    for (const m of todas.map((e) => e.mensagem)) {
        assert.match(m, /^\S.*\.$/su, m);
        assert.doesNotMatch(m, /\b(is not|does not|should|expected|required property|Additional properties|valid under)\b/, m);
    }
});

test('[UC-PLANO-005] esquema.mjs fica puro e genérico', () => {
    const fonte = fs.readFileSync(path.join(MOTOR, 'esquema.mjs'), 'utf8');
    for (const proibido of [/\brequire\(/, /\bprocess\./, /from ['"](node:)?(fs|path)['"]/, /Date\.now|new Date\(\)/, /Math\.random/,
        /SENAI|MSEP|Learn4Us/i, /Object\.groupBy|\.union\(|\.intersection\(/]) {
        assert.doesNotMatch(fonte, proibido);
    }
    assert.ok(fonte.split('\n').length < 800); // limite de arquivo novo do repositório
});

test('[UC-PLANO-005] robustez: esquema congelado, número infinito, lista longa e plano fundo demais', async () => {
    const { default: esquemaPlano } = await carregar('esquemaPlano.mjs');
    const { validarEsquema } = await carregar('esquema.mjs');
    // Congelado até o fundo: a versão preparada (guardada pelo objeto) não muda por engano.
    assert.ok(Object.isFrozen(esquemaPlano) && Object.isFrozen(esquemaPlano.$defs));
    assert.ok(Object.isFrozen(esquemaPlano.properties.meta.properties.status.enum));
    assert.throws(() => esquemaPlano.properties.meta.properties.status.enum.sort(), TypeError);
    // 1e400 e inteiro de mais de 308 algarismos viram Infinity no JSON.parse: não é "parte decimal".
    const infinito = lerJson('entrada/minimo.json');
    infinito.identificacao.carga_horaria = JSON.parse(`1${'0'.repeat(400)}`);
    const [erro] = validarEsquema(infinito).erros;
    assert.deepEqual([erro.caminho, erro.palavra], [['identificacao', 'carga_horaria'], 'type']);
    assert.match(erro.mensagem, /número grande demais \(passa de 308 algarismos\)/);
    infinito.identificacao.carga_horaria = NaN;
    assert.match(validarEsquema(infinito).erros[0].mensagem, /NaN \(não é número\)/);
    // uniqueItems sem comparar todos com todos: 100 mil IDs diferentes em bem menos de 1 s.
    const longa = lerJson('entrada/minimo.json');
    longa.sas[0].conhecimentos = Array.from({ length: 100000 }, (_x, i) => `K${i + 1}`);
    const inicio = performance.now();
    const r = validarEsquema(longa);
    assert.ok(performance.now() - inicio < 1000, `${Math.round(performance.now() - inicio)} ms`);
    assert.ok(!r.erros.some(e => e.palavra === 'uniqueItems'));
    longa.sas[0].conhecimentos.push('K7', { a: [1] }, { a: [1.0] });
    assert.deepEqual(validarEsquema(longa).erros.filter(e => e.palavra === 'uniqueItems').map(e => e.mensagem),
        ['A lista tem itens repetidos: "K7".']);
    longa.sas[0].conhecimentos = [true, 1, 'K1', { a: [1] }, { a: [1.0] }];
    assert.equal(validarEsquema(longa).erros.find(e => e.palavra === 'uniqueItems').mensagem, 'A lista tem itens repetidos: O objeto.');
    longa.sas[0].conhecimentos = [true, 1, 'K1', 0, false, null, 'K2', NaN, NaN];
    assert.ok(!validarEsquema(longa).erros.some(e => e.palavra === 'uniqueItems'), 'true não é 1; NaN nunca é igual');
    // Mais de 100 níveis (ou um objeto que contém a si mesmo): um erro só, sem estourar a pilha.
    let fundo = { id: 'K9', texto: 'x' };
    for (let i = 0; i < 5000; i += 1) fundo = { id: 'K9', texto: 'x', filhos: [fundo] };
    const p = lerJson('entrada/minimo.json');
    p.conhecimentos.push(fundo);
    assert.deepEqual(validarEsquema(p).erros.map(e => [e.caminho, e.palavra]), [[[], 'profundidade']]);
    const ciclo = lerJson('entrada/minimo.json');
    ciclo.conhecimentos[0].filhos.push(ciclo.conhecimentos[0]);
    assert.match(validarEsquema(ciclo).erros[0].mensagem, /contém a si mesmo/);
});
