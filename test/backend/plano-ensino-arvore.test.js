// Motor do Plano de Ensino, árvore de conhecimentos (backend/utils/planoEnsino/arvoreK.mjs):
// a ArvoreK portada confere com o gerador do Word em todas as entradas ArvoreK.* do
// test/fixtures/plano-ensino/esperado/funcoes.json, nos "calculos" (compactar e
// resumo_por_raiz) de cada caso e na cobertura de folhas que o validar() do gerador monta.
// Mais a numeração pela posição da espec 5.3. O motor é ESM e entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = async () => ({
    ...(await import(pathToFileURL(path.join(MOTOR, 'arvoreK.mjs')).href)),
    T: await import(pathToFileURL(path.join(MOTOR, 'texto.mjs')).href),
});
const lerJson = arquivo => JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\ufeff/, ''));
const funcoes = lerJson(path.join(FIXTURES, 'esperado', 'funcoes.json'));
const ARVORES = {
    ...funcoes.arvores,
    lpv: lerJson(path.join(FIXTURES, 'entrada', 'lpv.json')).conhecimentos,
    minimo: lerJson(path.join(FIXTURES, 'entrada', 'minimo.json')).conhecimentos,
};

// Respostas de um plano (com "arquivo"); a pasta esperado/ tem outros arquivos.
function casosDePlano() {
    const pasta = path.join(FIXTURES, 'esperado');
    return fs.readdirSync(pasta).sort()
        .map(nome => [nome, lerJson(path.join(pasta, nome))])
        .filter(([, esperado]) => typeof esperado.arquivo === 'string' && esperado.calculos)
        .map(([nome, esperado]) => [nome, esperado, lerJson(path.join(FIXTURES, esperado.arquivo))]);
}

test('[UC-PLANO-007] plano de ensino, árvore: todas as entradas ArvoreK.* do funcoes.json batem com o gerador', async () => {
    const { ArvoreK, T } = await carregar();
    const metodos = {
        construcao: a => {
            // Chave do dict vira String() no JSON (None -> "null"), como o LEIAME diz.
            const nos = {};
            for (const [k, n] of a.nos) nos[String(k)] = { texto: n.texto, pai: n.pai, filhos: n.filhos, nivel: n.nivel, caminho: n.caminho };
            return { ordem: a.ordem, nos };
        },
        folhas: a => a.folhas(),
        ancestrais: (a, k) => a.ancestrais(k),
        descendentes: (a, k) => a.descendentes(k),
        rotulo: (a, k) => a.rotulo(k),
        folhas_de: (a, k) => T.ordenarPython([...a.folhasDe(k)]),
        compactar: (a, ...args) => a.compactar(...args),
        resumo_por_raiz: (a, ids) => a.resumoPorRaiz(ids),
    };
    const chaves = Object.keys(funcoes).filter(k => k.startsWith('ArvoreK.')).map(k => k.slice('ArvoreK.'.length));
    assert.deepStrictEqual(chaves.slice().sort(), Object.keys(metodos).sort(), 'todo método do funcoes.json tem par no motor');
    let total = 0;
    for (const metodo of chaves) {
        assert.ok(funcoes[`ArvoreK.${metodo}`].length >= 15, `${metodo} com pelo menos 15 entradas`);
        for (const e of funcoes[`ArvoreK.${metodo}`]) {
            assert.ok(e.arvore in ARVORES, e.arvore);
            const rodar = () => metodos[metodo](new ArvoreK(ARVORES[e.arvore]), ...e.args);
            const rotulo = `${metodo} ${e.arvore} ${JSON.stringify(e.args)}`;
            if ('erro' in e) assert.throws(rodar, x => x.name === e.erro, rotulo);
            else assert.deepStrictEqual(rodar(), e.saida, rotulo);
            total += 1;
        }
    }
    // 180 + folhas e folhas_de da árvore ids_nao_texto (a folha de id True sai True, não 1). O id
    // 2.0 chega aqui como 2, porque o JSON.parse não separa os dois.
    assert.equal(total, 182);
});

test('[UC-PLANO-007] plano de ensino, árvore: compactar e resumoPorRaiz de cada caso iguais aos do gerador', async () => {
    const { criarArvoreK } = await carregar();
    const casos = casosDePlano();
    assert.ok(casos.length >= 53, `53 planos; achei ${casos.length}`);
    for (const [nome, esperado, plano] of casos) {
        const arv = criarArvoreK(plano.conhecimentos ?? []);
        // Mesmas chamadas do gerar-esperado.py: ", " na SA e na arquitetura, "; " no encontro.
        const calculos = {
            sas: (plano.sas ?? []).map(s => ({
                id: s.id ?? null,
                compactar: arv.compactar(s.conhecimentos ?? [], ', '),
                resumo_por_raiz: arv.resumoPorRaiz(s.conhecimentos ?? []),
                aulas: (s.aulas ?? []).map(a => ({ n: a.n ?? null, compactar: arv.compactar(a.conhecimentos ?? []) })),
            })),
            arquitetura: (plano.arquitetura ?? []).map(a => ({ sa: a.sa ?? null, compactar: arv.compactar(a.conhecimentos ?? [], ', ') })),
        };
        assert.deepStrictEqual(calculos, esperado.calculos, nome);
    }
});

test('[UC-PLANO-007] plano de ensino, árvore: folhas e ancestrais montam a cobertura do validar() do gerador', async () => {
    const { ArvoreK } = await carregar();
    let conferidos = 0;
    for (const [nome, esperado, plano] of casosDePlano()) {
        const cob = esperado.validar && esperado.validar.cobertura;
        if (!cob) continue; // o validar() quebrou neste caso (f3, l): não há cobertura
        const arv = new ArvoreK(plano.conhecimentos ?? []);
        const usoK = cob.uso_k;
        const coberturaK = {};
        for (const f of arv.folhas()) {
            if (f in usoK) {
                coberturaK[f] = ['direta', usoK[f], f];
                continue;
            }
            const via = arv.ancestrais(f).find(a => a in usoK) ?? null;
            coberturaK[f] = via ? ['heranca', usoK[via], via] : ['nenhuma', [], null];
        }
        assert.deepStrictEqual(coberturaK, cob.cobertura_k, nome);
        assert.deepStrictEqual(Object.keys(coberturaK), Object.keys(cob.cobertura_k), `${nome}: ordem das folhas`);
        conferidos += 1;
    }
    assert.ok(conferidos >= 51);
});

test('[UC-PLANO-007] plano de ensino, árvore: tem, no e raizes, o que o validar() lê da árvore', async () => {
    const { ArvoreK } = await carregar();
    const arv = new ArvoreK(ARVORES.lpv);
    assert.ok(arv.tem('K3.3') && !arv.tem('K9') && !arv.tem(null));
    assert.deepStrictEqual(arv.raizes(), ['K1', 'K2', 'K3', 'K4', 'K5', 'K6']);
    assert.deepStrictEqual(arv.no('K3.3'), {
        id: 'K3.3', texto: '*Array*', pai: 'K3', filhos: ['K3.3.1', 'K3.3.2'], nivel: 2,
        caminho: ['Estruturas de programação', '*Array*'],
    });
    assert.equal(arv.no('K9'), undefined);
    assert.throws(() => arv.tem(['K1']), TypeError, 'lista não é chave, como no Python');
    const repetida = new ArvoreK(ARVORES.id_repetido);
    assert.deepStrictEqual(repetida.raizes(), ['K1', 'K1']);
    assert.deepStrictEqual(new ArvoreK(null).ordem, []);
    assert.throws(() => new ArvoreK(['K1']), e => e.name === 'AttributeError');
});

test('[UC-PLANO-007] plano de ensino, árvore: folhasDe devolve cópia e ancestrais não trava em ciclo de id repetido', async () => {
    const { ArvoreK } = await carregar();
    const arv = new ArvoreK(ARVORES.lpv);
    const fol = arv.folhasDe('K6');
    fol.clear();
    assert.equal(arv.folhasDe('K6').size, 5, 'mexer no Set devolvido não muda a árvore');
    // A -> B -> A: o segundo A tem pai B, e B tem pai A. O gerador não termina; aqui lança.
    const ciclo = new ArvoreK([{ id: 'A', texto: 'a', filhos: [{ id: 'B', texto: 'b', filhos: [{ id: 'A', texto: 'a2', filhos: [] }] }] }]);
    assert.throws(() => ciclo.ancestrais('B'), e => e.name === 'RecursionError');
    // O resto segue o gerador (conferido no Python): A ficou no nível 3, então não há raiz.
    assert.deepStrictEqual(ciclo.descendentes('B'), ['A']);
    assert.deepStrictEqual(ciclo.folhas(), ['A', 'A']);
    assert.equal(ciclo.compactar(['A']), '-');
    assert.deepStrictEqual(ciclo.resumoPorRaiz(['A']), []);
    assert.equal(ciclo.rotulo('A'), 'a / b / a2');
});

test('[UC-PLANO-007] plano de ensino, árvore: numerarConhecimentos dá IDs pela posição (espec 5.3) e o mapa de trocas', async () => {
    const { numerarConhecimentos, ArvoreK } = await carregar();
    const entrada = [
        { id: 'K2', texto: 'Segundo virou primeiro', filhos: [{ id: 'K2.2', texto: 'b' }, { id: 'K2.1', texto: 'a', filhos: [] }] },
        { id: 'K1', texto: 'Primeiro', filhos: [{ id: 'K1.1', texto: 'x', filhos: [{ id: 'K1.1.1', texto: 'y', filhos: [] }] }] },
        { texto: 'Novo, sem id' },
    ];
    const copia = JSON.parse(JSON.stringify(entrada));
    const { conhecimentos, trocas } = numerarConhecimentos(entrada);
    assert.deepStrictEqual(entrada, copia, 'não muda a árvore recebida');
    assert.deepStrictEqual(conhecimentos, [
        { id: 'K1', texto: 'Segundo virou primeiro', filhos: [{ id: 'K1.1', texto: 'b', filhos: [] }, { id: 'K1.2', texto: 'a', filhos: [] }] },
        { id: 'K2', texto: 'Primeiro', filhos: [{ id: 'K2.1', texto: 'x', filhos: [{ id: 'K2.1.1', texto: 'y', filhos: [] }] }] },
        { texto: 'Novo, sem id', id: 'K3', filhos: [] },
    ]);
    assert.deepStrictEqual([...trocas], [
        ['K2', 'K1'], ['K2.2', 'K1.1'], ['K2.1', 'K1.2'], ['K1', 'K2'], ['K1.1', 'K2.1'], ['K1.1.1', 'K2.1.1'],
    ]);
    for (const nome of ['lpv', 'minimo']) {
        const { conhecimentos: renumerada, trocas: t } = numerarConhecimentos(ARVORES[nome]);
        assert.deepStrictEqual(renumerada, ARVORES[nome], `${nome} já está numerada pela posição`);
        assert.ok([...t].every(([antigo, novo]) => antigo === novo));
        assert.deepStrictEqual(new ArvoreK(renumerada).ordem, new ArvoreK(ARVORES[nome]).ordem);
    }
    assert.deepStrictEqual(numerarConhecimentos(null).conhecimentos, []);
});
