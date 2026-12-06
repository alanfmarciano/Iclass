// Motor do Plano de Ensino, contas (backend/utils/planoEnsino/calculos.mjs): o que a
// espec marca como CALCULADO (3.1, 5.2, 5.6, 5.7, 5.8), a conferência da importação
// (7.5) e os blocos que o gerador do Word calcula (5.13). Os dois exemplos da espec
// saem iguais do cálculo; a linha TOTAL, a compactação dos conhecimentos, as matrizes, a
// nota e o registro batem com test/fixtures/plano-ensino/esperado/ (vindos do gerador).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = async () => ({
    ...(await import(pathToFileURL(path.join(MOTOR, 'calculos.mjs')).href)),
    T: await import(pathToFileURL(path.join(MOTOR, 'texto.mjs')).href),
});
const { comoJson, lerComoPython } = require('./fixtures/plano-ensino-ler-python');

const textoDe = arquivo => fs.readFileSync(path.join(FIXTURES, arquivo), 'utf8').replace(/^\ufeff/, '');
const lerJson = arquivo => JSON.parse(textoDe(arquivo));
const EXEMPLOS = ['entrada/minimo.json', 'entrada/lpv.json'];
const CASOS = fs.readdirSync(path.join(FIXTURES, 'casos')).filter(n => n.endsWith('.json')).sort();

// Congela o plano inteiro: o motor é ESM (modo estrito), então gravar nele lança.
function congelar(v) {
    if (v && typeof v === 'object') {
        Object.values(v).forEach(congelar);
        Object.freeze(v);
    }
    return v;
}

const div = (caminho, esperado, encontrado) => ({ caminho, esperado, encontrado });
const LPV_CARGAS_SA = [16, 12, 20, 16, 16];

// Divergências esperadas em cada caso (os outros dão []). a2 e c_bloco_3h40 dão []: as
// contas estão coerentes, o problema deles é de validação (V02 e V08 do gerador).
function divergenciasEsperadas(nome) {
    const tabela = {
        'a1_encontro_a_menos_cru.json': [
            div('arquitetura[4].encontros', [17, 18, 19], [17, 18, 19, 20]),
            div('arquitetura[4].carga', 12, 16),
            div('sas[4].carga', 12, 16),
            div('sas[4].encontros', [17, 18, 19], [17, 18, 19, 20]),
        ],
        'a3_encontros19_carga80.json': [div('identificacao.encontros', 20, 19)],
        'c2b_lacuna_soma_ok.json': [
            div('sas[0].aulas[2].sequencia[1].tempo', '0h15–1h30', '0h20–1h35'),
            div('sas[0].aulas[2].sequencia[2].tempo', '1h30–3h35', '1h35–3h40'),
            div('sas[0].aulas[2].sequencia[3].tempo', '3h35–4h00', '3h40–4h05'),
        ],
        'c3_tempo_hifen.json': [div('sas[0].aulas[0].sequencia[0].tempo', '0h00–0h50', '00h00-0h50')],
        'f2_carga_string.json': [div('identificacao.encontros', null, 20)],
        'f3_encontros_string.json': [div('identificacao.encontros', 20, '20')],
        'k_ordem_trocada.json': [div('sas[0].aulas[0].n', 1, 2), div('sas[0].aulas[1].n', 2, 1)],
        'l_sem_id_criterio.json': [div('sas[0].criterios[0].id', 'SA01-C1', null)],
        's_CB07.json': [div('arquitetura[0].capacidades', ['CB01', 'CS01', 'CS02', 'CS03', 'CB07'], ['CB01', 'CS01', 'CS02', 'CS03'])],
        't_num_sas_4.json': [div('identificacao.num_sas', 5, 4)],
        'u_arq_titulo_caps_divergem.json': [
            div('arquitetura[0].titulo', 'Do pedido de ajuda ao passo a passo: algoritmos do suporte', 'Outro titulo'),
            div('arquitetura[0].capacidades', ['CB01', 'CS01', 'CS02', 'CS03'], ['CB05']),
        ],
        'z4_bloco_ilegivel.json': [div('sas[0].aulas[0].sequencia[1].tempo', null, '0h50 às 1h50')],
        'z5_bloco_inicio_10_sobreposicao.json': [div('sas[0].aulas[0].sequencia[0].tempo', '0h00–0h30', '0h10–0h40')],
        'mu_ordem_v03_v11.json': [
            div('arquitetura[0].encontros', [1, 2], [2, 1]),
            div('sas[0].aulas[0].n', 1, 4), div('sas[0].aulas[1].n', 2, 3), div('sas[1].aulas[0].n', 3, 4), div('sas[1].aulas[1].n', 4, 3),
        ],
        'mu_referencias_fora_da_sa.json': [
            div('arquitetura[0].conhecimentos', ['K1', 'K9'], ['K1']),
            div('arquitetura[1]', {
                sa: 'SA02', titulo: 'Registrando as soluções', estrategia: 'Estudo de caso', capacidades: ['CB02', 'CS01'],
                conhecimentos: ['K2', 'K1.2'], encontros: [3, 4], carga: 8, produto: 'Modelo de registro preenchido',
            }, null),
        ],
        'mu_v08_zero_sem_carga.json': [div('sas[0].aulas[0].sequencia[0].tempo', null, '0h00–0h00'), div('sas[1].aulas[0].carga', 4, null)],
        'pa_carga_1e400.json': [div('sas[0].aulas[0].carga', 4, Infinity)],
        'pa_encontros_1e20.json': [div('identificacao.encontros', 4, 1e20)],
        'pa_int_x1c_carga_aula.json': [div('sas[0].aulas[0].carga', 4, '4\u001c')],
        'pa_int_x1f_carga_arquitetura.json': [div('arquitetura[0].carga', 8, '8\u001f')],
        'pa_legenda_n_bool_float.json': [div('sas[0].aulas[0].n', 1, false)],
        'pa_unicode16_digito_carga.json': [div('sas[0].aulas[0].carga', 4, '\u{10D44}')],
        'pa_unicode16_repr.json': [div('sas[0].encontros', [1, 2], ['E\u{1CC00}'])],
        'pa_unicode16_tempo_titulo.json': [
            div('arquitetura[0].titulo', 'Organizando os pedidos', '\uA7CD x'),
            div('sas[0].aulas[0].sequencia[0].tempo', null, '\u{10D40}h00–\u{10D40}h30'),
        ],
    };
    if (nome !== 'z3_hpe3.json') return tabela[nome] || [];
    // Horas por encontro 3 com carga 80: sem divisão exata (V18) e carga 3 em cada aula.
    const out = [div('identificacao.encontros', null, 20)];
    const aulas = LPV_CARGAS_SA.map(c => c / 4);
    aulas.forEach((qtd, i) => out.push(div(`arquitetura[${i}].carga`, qtd * 3, LPV_CARGAS_SA[i])));
    aulas.forEach((qtd, i) => {
        out.push(div(`sas[${i}].carga`, qtd * 3, LPV_CARGAS_SA[i]));
        for (let j = 0; j < qtd; j += 1) out.push(div(`sas[${i}].aulas[${j}].carga`, 3, 4));
    });
    return out;
}

test('[UC-PLANO-001] plano de ensino, contas: os dois exemplos da espec saem iguais do cálculo (7.5)', async () => {
    const { calcularPlano, calcularPlanoComMapa, conferirCalculados } = await carregar();
    for (const arquivo of EXEMPLOS) {
        const plano = congelar(lerJson(arquivo));
        const antes = JSON.stringify(plano);
        // Mesmos valores e até a mesma ordem das chaves.
        assert.equal(JSON.stringify(calcularPlano(plano)), antes, arquivo);
        assert.deepStrictEqual(conferirCalculados(plano), [], arquivo);
        assert.deepStrictEqual(calcularPlanoComMapa(plano).mapaIds, {}, arquivo);
        assert.equal(JSON.stringify(plano), antes, `${arquivo} não muda`);
    }
});

test('[UC-PLANO-001] plano de ensino, contas: conferirCalculados acusa o que mudou em cada um dos 62 casos', async () => {
    const { conferirCalculados } = await carregar();
    assert.equal(CASOS.length, 62);
    for (const nome of CASOS) {
        const plano = congelar(lerJson(path.join('casos', nome)));
        assert.deepStrictEqual(conferirCalculados(plano), divergenciasEsperadas(nome), nome);
    }
});

test('[UC-PLANO-001] plano de ensino, contas: calcularPlano corrige o caso, não muda a entrada e é idempotente', async () => {
    const { calcularPlano, conferirCalculados } = await carregar();
    for (const nome of CASOS) {
        const plano = congelar(lerJson(path.join('casos', nome)));
        const calculado = calcularPlano(plano);
        // Sobra só o que não tem valor calculável (V18, carga inválida, bloco ilegível).
        const restantes = conferirCalculados(calculado);
        assert.ok(restantes.every(d => d.esperado === null), `${nome}: ${JSON.stringify(restantes)}`);
        assert.deepStrictEqual(restantes, divergenciasEsperadas(nome).filter(d => d.esperado === null), nome);
        assert.deepStrictEqual(calcularPlano(calculado), calculado, `${nome}: idempotente`);
    }
});

test('[UC-PLANO-001] plano de ensino, contas: 80.0 no arquivo (NumeroDecimal) não passa como inteiro (5.0)', async () => {
    const { conferirCalculados, calcularEncontros, T } = await carregar();
    const f4 = lerJson('casos/f4_aula_carga_float.json');
    assert.match(textoDe('casos/f4_aula_carga_float.json'), /"carga": 4\.0/);
    f4.sas[0].aulas[0].carga = new T.NumeroDecimal(4);
    const [d] = conferirCalculados(f4);
    assert.equal(d.caminho, 'sas[0].aulas[0].carga');
    assert.equal(d.esperado, 4);
    assert.ok(d.encontrado instanceof T.NumeroDecimal);

    const f = lerJson('casos/f_carga_float.json');
    f.identificacao.carga_horaria = new T.NumeroDecimal(80);
    assert.deepStrictEqual(conferirCalculados(f), [div('identificacao.encontros', null, 20)]);
    assert.equal(calcularEncontros(new T.NumeroDecimal(80), 4).encontros, null);
});

test('[UC-PLANO-001] plano de ensino, contas: nº de encontros e a recusa da V18 (5.2)', async () => {
    const { calcularEncontros } = await carregar();
    assert.deepStrictEqual(calcularEncontros(80, 4), { encontros: 20, erro: null });
    assert.deepStrictEqual(calcularEncontros(16, 4), { encontros: 4, erro: null });
    assert.deepStrictEqual(calcularEncontros(80, 3), {
        encontros: null, erro: 'A carga horária (80 h) não é divisível por 3 h por encontro: sobram 2 h.',
    });
    for (const [carga, horas] of [['80', 4], [80, '4'], [0, 4], [80, 0], [80.5, 4], [80, true], [null, 4], [80, undefined]]) {
        const r = calcularEncontros(carga, horas);
        assert.equal(r.encontros, null, `${carga} / ${horas}`);
        assert.match(r.erro, /número inteiro/);
    }
});

test('[UC-PLANO-001] plano de ensino, contas: IDs no formato da espec e do esquema (5.7, seção 9)', async () => {
    const { idSa, idResultado, idCriterio, idInstrumento } = await carregar();
    assert.equal(idSa(1), 'SA01');
    assert.equal(idSa(12), 'SA12');
    assert.equal(idResultado(3), 'R3');
    assert.equal(idCriterio('SA02', 4), 'SA02-C4');
    assert.equal(idInstrumento(1), 'I1');
    const esquema = lerJson('plano_ensino.schema.json');
    assert.match(idSa(7), new RegExp(esquema.$defs.idSA.pattern));
    assert.match(idCriterio(idSa(7), 10), new RegExp(esquema.$defs.sa.properties.criterios.items.properties.id.pattern));
});

test('[UC-PLANO-001] plano de ensino, contas: tempo dos blocos a partir das durações, lido pelo parseTempo (5.8)', async () => {
    const C = await carregar();
    const { temposDosBlocos, duracoesDosBlocos, T } = C;
    assert.deepStrictEqual(temposDosBlocos([50, 60, 110, 20]), ['0h00–0h50', '0h50–1h50', '1h50–3h40', '3h40–4h00']);
    assert.deepStrictEqual(temposDosBlocos([]), []);
    assert.deepStrictEqual(temposDosBlocos([720]), ['0h00–12h00']);
    for (const ruim of [0, -5, 2.5, '10', null]) assert.throws(() => temposDosBlocos([10, ruim]), RangeError);

    // Ida e volta em todos os encontros dos exemplos: durações -> tempos -> mesmos textos.
    const padrao = new RegExp(lerJson('plano_ensino.schema.json').$defs.aula.properties.sequencia.items.properties.tempo.pattern);
    for (const arquivo of EXEMPLOS) {
        for (const s of lerJson(arquivo).sas) {
            for (const a of s.aulas) {
                const tempos = a.sequencia.map(b => b.tempo);
                assert.deepStrictEqual(temposDosBlocos(duracoesDosBlocos(a.sequencia)), tempos, `${arquivo} encontro ${a.n}`);
            }
        }
    }
    // Toda combinação de durações múltiplas de 5 até 12 h sai no padrão do esquema e o
    // parseTempo (o do gerador) lê o mesmo início e fim.
    for (let a = 5; a <= 360; a += 5) {
        for (const b of [5, 55, 60, 65, 360]) {
            const tempos = temposDosBlocos([a, b]);
            tempos.forEach(t => assert.match(t, padrao));
            assert.deepStrictEqual(tempos.map(T.parseTempo), [[0, a], [a, a + b]]);
        }
    }
    // Normalização da importação (7.5): mesmo início e fim no formato canônico. A lacuna
    // continua lacuna (conferirCalculados acusa); o hífen do c3 deixa de ser divergência.
    assert.equal(C.normalizarTempo('00h00-0h50'), '0h00–0h50');
    assert.equal(C.normalizarTempo(' 1 h 5 — 2h40 '), '1h05–2h40');
    assert.equal(C.normalizarTempo('0h00–0h60'), '0h00–1h00');
    assert.equal(C.normalizarTempo('0h50 às 1h50'), '0h50 às 1h50');
    assert.equal(C.normalizarTempo(null), null);
    const normalizar = plano => {
        for (const s of plano.sas) for (const a of s.aulas) for (const b of a.sequencia) b.tempo = C.normalizarTempo(b.tempo);
        return plano;
    };
    assert.deepStrictEqual(C.conferirCalculados(normalizar(lerJson('casos/c3_tempo_hifen.json'))), []);
    assert.deepStrictEqual(C.conferirCalculados(normalizar(lerJson('casos/c2b_lacuna_soma_ok.json'))),
        divergenciasEsperadas('c2b_lacuna_soma_ok.json'));
    // Leitura do arquivo importado: hífen, zero à esquerda e travessão valem; ilegível é null.
    assert.deepStrictEqual(duracoesDosBlocos([
        { tempo: '00h00-0h50' }, { tempo: '0h50—1h50' }, { tempo: '0h50 às 1h50' }, { tempo: '1h00–0h50' }, { tempo: 5 }, null,
    ]), [50, 60, null, null, null, null]);
});

test('[UC-PLANO-001] plano de ensino, contas: arquitetura é cópia fiel do cabeçalho de cada SA (5.6)', async () => {
    const { calcularPlano, linhaArquitetura } = await carregar();
    const lpv = lerJson('entrada/lpv.json');
    const s = lpv.sas[1];
    const linha = linhaArquitetura(s);
    assert.deepStrictEqual(Object.keys(linha), ['sa', 'titulo', 'estrategia', 'capacidades', 'conhecimentos', 'encontros', 'carga', 'produto']);
    assert.equal(linha.produto, s.produto_principal);
    linha.capacidades.push('CB99');
    assert.ok(!s.capacidades.includes('CB99'), 'a cópia não divide listas com a SA');
    assert.deepStrictEqual(linhaArquitetura({ id: 'SA01', titulo: 'T' }), { sa: 'SA01', titulo: 'T' });

    // Arquitetura com SA a mais, a menos ou fora de ordem: refeita na ordem de sas[].
    const bagunca = lerJson('entrada/lpv.json');
    bagunca.arquitetura = [bagunca.arquitetura[1], bagunca.arquitetura[0]];
    assert.deepStrictEqual(calcularPlano(bagunca).arquitetura, lerJson('entrada/lpv.json').arquitetura);
});

test('[UC-PLANO-001] plano de ensino, contas: renumerar corrige as referências da mesma SA e devolve o mapa', async () => {
    const { calcularPlanoComMapa, conferirCalculados } = await carregar();
    const minimo = lerJson('entrada/minimo.json');
    const textoDoCriterio = (p, sa, id) => p.sas[sa].criterios.find(c => c.id === id).criterio;
    const original = lerJson('entrada/minimo.json');

    // Critérios e resultados da SA02 trocados de lugar; instrumentos e aulas da SA01 também.
    minimo.sas[1].criterios.reverse();
    minimo.sas[1].resultados_esperados.reverse();
    minimo.sas[0].instrumentos.push({ id: 'I2', nome: 'Extra', descricao: 'Extra.' });
    minimo.sas[0].instrumentos.reverse();
    minimo.sas[0].aulas.reverse();
    const { plano, mapaIds } = calcularPlanoComMapa(minimo);
    assert.deepStrictEqual(conferirCalculados(plano), []);
    assert.deepStrictEqual(mapaIds, {
        'SA01/I2': 'SA01/I1', 'SA01/I1': 'SA01/I2', E2: 'E1', E1: 'E2',
        'SA02-C2': 'SA02-C1', 'SA02-C1': 'SA02-C2', 'SA02/R2': 'SA02/R1', 'SA02/R1': 'SA02/R2',
    });
    // Cada encontro continua apontando para o mesmo critério, resultado e instrumento.
    for (const [i, aulaOriginal] of original.sas[1].aulas.entries()) {
        assert.deepStrictEqual(plano.sas[1].aulas[i].criterios.map(id => textoDoCriterio(plano, 1, id)),
            aulaOriginal.criterios.map(id => textoDoCriterio(original, 1, id)));
    }
    const resultadoDe = (p, c) => p.sas[1].resultados_esperados.find(r => r.id === c.resultado).texto;
    for (const c of original.sas[1].criterios) {
        const novo = plano.sas[1].criterios.find(x => x.criterio === c.criterio);
        assert.equal(resultadoDe(plano, novo), resultadoDe(original, c));
    }
    assert.deepStrictEqual(plano.sas[0].aulas.map(a => a.instrumentos), [['I2'], ['I2']], 'I1 virou I2');
    assert.deepStrictEqual(plano.sas[0].aulas.map(a => a.foco), original.sas[0].aulas.map(a => a.foco).reverse());

    // Referência que já não existia fica como está (é erro da V10, não conta).
    const v = calcularPlanoComMapa(lerJson('casos/v_I9.json'));
    assert.ok(v.plano.sas[0].aulas[1].instrumentos.includes('I9'));
});

test('[UC-PLANO-001] plano de ensino, contas: blocos do gerador batem com o esperado de todos os casos (5.13)', async () => {
    const C = await carregar();
    let comparados = 0;
    for (const nome of fs.readdirSync(path.join(FIXTURES, 'esperado')).sort()) {
        const esperado = lerJson(path.join('esperado', nome));
        if (typeof esperado.arquivo !== 'string') continue;
        // Lido como o json.load: o gerador escreve "80.0 horas" e "E4.0" (LEIAME).
        const plano = congelar(lerComoPython(textoDe(esperado.arquivo), C.T.NumeroDecimal));
        if (!('erro' in esperado.calculos)) {
            assert.deepStrictEqual(comoJson(C.previaConhecimentos(plano)), esperado.calculos, `${nome}: compactação`);
            comparados += 1;
        }
        const word = esperado.word;
        if ('erro' in word) continue;
        assert.deepStrictEqual(C.tabelaArquitetura(plano), word.arquitetura, `${nome}: arquitetura`);
        assert.deepStrictEqual(C.linhaTotalArquitetura(plano), word.arquitetura.total, `${nome}: TOTAL`);
        // A cobertura do gerador traz os n como vieram (4.0 na legenda "E4.0"): lida como o json.load.
        const validar = lerComoPython(textoDe(path.join('esperado', nome)), C.T.NumeroDecimal).validar;
        assert.deepStrictEqual(C.matrizesRastreabilidade(plano, validar.cobertura), word.matriz, `${nome}: matrizes`);
        assert.equal(C.notaValidacao(validar), word.nota_validacao, `${nome}: nota`);
        assert.deepStrictEqual(C.registroConsolidacao(plano, validar), word.registro, `${nome}: registro`);
        comparados += 5;
    }
    assert.ok(comparados >= 290, `comparados: ${comparados}`);
    // Os exemplos da espec: "CB01–CB05; CS01–CS03" e "K1–K6" no LPV (Apêndice A).
    assert.deepStrictEqual(C.linhaTotalArquitetura(lerJson('entrada/lpv.json')),
        ['TOTAL', '', '', 'CB01–CB05; CS01–CS03', 'K1–K6', '20', '80 h']);
});

test('[UC-PLANO-001] plano de ensino, contas: blocos do gerador lançam a exceção do Python', async () => {
    const C = await carregar();
    const lpv = () => lerJson('entrada/lpv.json');
    const comErro = (mudar, fn, classe) => {
        const d = lpv();
        mudar(d);
        assert.throws(() => fn(d), e => e.name === classe, classe);
    };
    comErro(d => delete d.capacidades_basicas[0].id, C.linhaTotalArquitetura, 'KeyError');
    comErro(d => { d.arquitetura[0].carga = 'dezesseis'; }, C.linhaTotalArquitetura, 'ValueError');
    comErro(d => { d.arquitetura[0].carga = null; }, C.linhaTotalArquitetura, 'TypeError');
    comErro(d => { d.arquitetura[0].encontros = ['1', 2]; }, C.tabelaArquitetura, 'TypeError');
    comErro(d => { d.capacidades_socioemocionais = null; }, C.linhaTotalArquitetura, 'TypeError');
    // int() do Python recusa \x1c a \x1f em volta do número (str.strip os tiraria): o caso
    // pa_int_x1f_carga_arquitetura, em que o gerar() do gerador para (código 2).
    const x1f = lerJson('casos/pa_int_x1f_carga_arquitetura.json');
    assert.equal(lerJson('esperado/pa_int_x1f_carga_arquitetura.json').word.erro, 'ValueError');
    assert.throws(() => C.linhaTotalArquitetura(x1f), e => e.name === 'ValueError' && /'8\\x1f'/.test(e.message));
    // int() do Python aceita espaços em volta e "_" entre dígitos.
    const d = lpv();
    d.arquitetura[0].carga = ' 1_6 ';
    assert.equal(C.linhaTotalArquitetura(d)[6], '80 h');
    // Cobertura também pode vir em Map (o validar() portado pode usar Map).
    const minimo = lerJson('entrada/minimo.json');
    const esperado = lerJson('esperado/minimo.json');
    const cob = esperado.validar.cobertura;
    const comMap = { ...cob, uso_cap: new Map(Object.entries(cob.uso_cap)), cobertura_k: new Map(Object.entries(cob.cobertura_k)) };
    assert.deepStrictEqual(C.matrizesRastreabilidade(minimo, comMap), esperado.word.matriz);
    // E com os nomes do validar() portado (conferenciaGerador.mjs): usoCap, usoK e coberturaK.
    const js = { usoCap: cob.uso_cap, usoK: cob.uso_k, coberturaK: cob.cobertura_k, pendentes: cob.pendentes };
    assert.deepStrictEqual(C.matrizesRastreabilidade(minimo, js), esperado.word.matriz);
    assert.deepStrictEqual(C.registroConsolidacao(minimo, { erros: [], cobertura: js }), esperado.word.registro);
    assert.throws(() => C.matrizesRastreabilidade(minimo, {}), e => e.name === 'KeyError');
});

test('[UC-PLANO-001] plano de ensino, contas: plano incompleto ou malformado não derruba o cálculo', async () => {
    const { calcularPlano, conferirCalculados, calcularPlanoComMapa } = await carregar();
    for (const plano of [null, 5, [], {}, { sas: 'x' }, { identificacao: null, sas: [] }, { sas: [null, { aulas: [null, {}] }] }]) {
        congelar(plano);
        assert.doesNotThrow(() => calcularPlano(plano), JSON.stringify(plano));
        assert.ok(Array.isArray(conferirCalculados(plano)), JSON.stringify(plano));
        assert.deepStrictEqual(calcularPlanoComMapa(plano).mapaIds, {});
    }
    // SA nova da tela, ainda sem IDs, números e cargas: tudo preenchido pelo cálculo.
    const plano = calcularPlano({
        identificacao: { carga_horaria: 8, horas_por_encontro: 4 },
        sas: [{ titulo: 'T', resultados_esperados: [{ texto: 'r' }], criterios: [{ resultado: 'R1' }], instrumentos: [{ nome: 'i' }],
            aulas: [{ sequencia: [{ tempo: '0h00–1h00' }, { tempo: '1h00–4h00' }] }, {}] }],
    });
    assert.deepStrictEqual(plano.identificacao, { carga_horaria: 8, horas_por_encontro: 4, encontros: 2, num_sas: 1 });
    assert.deepStrictEqual([plano.sas[0].id, plano.sas[0].carga, plano.sas[0].encontros], ['SA01', 8, [1, 2]]);
    assert.deepStrictEqual(plano.sas[0].criterios[0], { resultado: 'R1', id: 'SA01-C1' });
    assert.deepStrictEqual(plano.sas[0].aulas.map(a => [a.n, a.carga]), [[1, 4], [2, 4]]);
    assert.deepStrictEqual(plano.arquitetura, [{ sa: 'SA01', titulo: 'T', encontros: [1, 2], carga: 8 }]);
});

test('[UC-PLANO-001] plano de ensino, contas: período do plano da turma pelas datas do 1º e do último encontro (5.2, 7.4)', async () => {
    const { calcularPlano, calcularPlanoComMapa, conferirCalculados, periodoDasDatas } = await carregar();
    const p = lerJson('entrada/minimo.json');
    const datas = ['02/03/2026', '04/03/2026', '09/03/2026', '11/03/2026'];
    p.sas.flatMap(s => s.aulas).forEach((a, i) => { a.data = datas[i]; });
    assert.equal(periodoDasDatas(p), '02/03/2026 a 11/03/2026');
    assert.equal(calcularPlano(p, { tipo: 'turma' }).identificacao.periodo, '02/03/2026 a 11/03/2026');
    assert.equal(calcularPlanoComMapa(p, { tipoPlano: 'turma' }).plano.identificacao.periodo, '02/03/2026 a 11/03/2026');
    // No modelo (ou sem tipo) o período não é calculado; a importação não o confere (7.5).
    assert.equal(calcularPlano(p).identificacao.periodo, 'A preencher');
    assert.equal(calcularPlano(p, { tipo: 'modelo' }).identificacao.periodo, 'A preencher');
    assert.deepStrictEqual(conferirCalculados(p), []);
    // Sem data que existe no 1º ou no último encontro, não há período calculável.
    for (const ruim of ['A preencher', '31/02/2026', 'Definida no plano da turma']) {
        const q = JSON.parse(JSON.stringify(p));
        q.sas[1].aulas[1].data = ruim;
        assert.equal(periodoDasDatas(q), null, ruim);
        assert.equal(calcularPlano(q, { tipo: 'turma' }).identificacao.periodo, 'A preencher', ruim);
    }
    for (const plano of [null, 5, {}, { sas: [null, { aulas: null }] }]) assert.equal(periodoDasDatas(plano), null);
});

test('[UC-PLANO-001] plano de ensino, contas: id antigo repetido leva as referências ao primeiro item; plano fundo demais', async () => {
    const { calcularPlano, calcularPlanoComMapa } = await carregar();
    const p = lerJson('entrada/minimo.json');
    const primeiro = p.sas[0].criterios[0].criterio;
    p.sas[0].criterios[1].id = 'SA01-C1'; // os dois critérios com o mesmo id
    p.sas[0].aulas[0].criterios = ['SA01-C1'];
    const { plano, mapaIds } = calcularPlanoComMapa(p);
    assert.deepStrictEqual(plano.sas[0].criterios.map(c => c.id), ['SA01-C1', 'SA01-C2']);
    assert.deepStrictEqual(plano.sas[0].aulas[0].criterios, ['SA01-C1'], 'a referência fica com o primeiro');
    assert.equal(plano.sas[0].criterios[0].criterio, primeiro);
    assert.deepStrictEqual(mapaIds, {});
    // Acima de 100 níveis (ou com um objeto que contém a si mesmo), RangeError em vez de estourar a pilha.
    let fundo = { id: 'K9', texto: 'x' };
    for (let i = 0; i < 150; i += 1) fundo = { id: 'K9', texto: 'x', filhos: [fundo] };
    const q = lerJson('entrada/minimo.json');
    q.conhecimentos.push(fundo);
    assert.throws(() => calcularPlano(q), e => e instanceof RangeError && /mais de 100 níveis/.test(e.message));
    const ciclo = lerJson('entrada/minimo.json');
    ciclo.conhecimentos[0].filhos.push(ciclo.conhecimentos[0]);
    assert.throws(() => calcularPlanoComMapa(ciclo), e => e instanceof RangeError && /contém a si mesmo/.test(e.message));
});
