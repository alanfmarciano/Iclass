// Motor do Plano de Ensino, operações estruturais da espec 5.14
// (backend/utils/planoEnsino/operacoes.mjs). Para cada operação, nos dois exemplos da
// espec: IDs e números dos encontros continuam contíguos, nenhuma referência aponta para
// ID inexistente, cargas e nº de encontros batem com a conta feita aqui (sem o motor) e a
// entrada não muda; no mínimo, os valores esperados vão escritos. Mais o mapa de IDs (para a
// V27), os afetados (confirmação da tela), as datas pela posição e as recusas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = async () => ({
    O: await import(pathToFileURL(path.join(MOTOR, 'operacoes.mjs')).href),
    C: await import(pathToFileURL(path.join(MOTOR, 'calculos.mjs')).href),
    A: await import(pathToFileURL(path.join(MOTOR, 'arvoreK.mjs')).href),
});
const lerJson = arquivo => JSON.parse(fs.readFileSync(path.join(FIXTURES, arquivo), 'utf8').replace(/^\ufeff/, ''));
const EXEMPLOS = { minimo: 'entrada/minimo.json', lpv: 'entrada/lpv.json' };

function congelar(v) {
    if (v && typeof v === 'object') {
        Object.values(v).forEach(congelar);
        Object.freeze(v);
    }
    return v;
}

const sequencia = (n, inicio = 1) => Array.from({ length: n }, (_, i) => inicio + i);
const RE_CHAVE_MAPA = /^(SA\d{2}|E\d+|SA\d{2}-C\d+|SA\d{2}\/[RI]\d+)$/;

// IDs contíguos, cópia da arquitetura, referências existentes e cargas pela conta simples
// (o conferirCalculados do motor seria verdadeiro por construção: toda operação termina no
// calcularPlano). semResultado e semCapacidade: critérios que a operação deixou sem a
// referência (5.14).
function conferirPlano({ C, A }, plano, rotulo, { semResultado = 0, semCapacidade = 0 } = {}) {
    const { carga_horaria: carga, horas_por_encontro: hpe } = plano.identificacao;
    assert.equal(plano.identificacao.encontros, carga / hpe, `${rotulo}: encontros da UC`);
    for (const s of plano.sas) {
        assert.ok(s.aulas.every(a => a.carga === hpe), `${rotulo}: ${s.id} carga dos encontros`);
        assert.equal(s.carga, s.aulas.length * hpe, `${rotulo}: ${s.id} carga`);
    }
    assert.deepStrictEqual(plano.sas.map(s => s.id), sequencia(plano.sas.length).map(k => `SA${String(k).padStart(2, '0')}`), `${rotulo}: SAs`);
    assert.equal(plano.identificacao.num_sas, plano.sas.length, `${rotulo}: num_sas`);
    const ns = plano.sas.flatMap(s => s.aulas.map(a => a.n));
    assert.deepStrictEqual(ns, sequencia(ns.length), `${rotulo}: encontros 1 a N`);
    assert.deepStrictEqual(plano.arquitetura, plano.sas.map(C.linhaArquitetura), `${rotulo}: arquitetura`);
    const arv = new A.ArvoreK(plano.conhecimentos);
    const ementa = new Set([...plano.capacidades_basicas, ...plano.capacidades_socioemocionais].map(c => c.id));
    let nulosR = 0;
    let nulosCap = 0;
    for (const s of plano.sas) {
        const onde = `${rotulo}: ${s.id}`;
        assert.deepStrictEqual(s.encontros, s.aulas.map(a => a.n), `${onde} encontros`);
        assert.deepStrictEqual(s.resultados_esperados.map(r => r.id), sequencia(s.resultados_esperados.length).map(k => `R${k}`), onde);
        assert.deepStrictEqual(s.criterios.map(c => c.id), sequencia(s.criterios.length).map(k => `${s.id}-C${k}`), onde);
        assert.deepStrictEqual(s.instrumentos.map(i => i.id), sequencia(s.instrumentos.length).map(k => `I${k}`), onde);
        const caps = new Set(s.capacidades);
        const ks = new Set(s.conhecimentos);
        s.capacidades.forEach(c => assert.ok(ementa.has(c), `${onde} cita ${c}`));
        s.conhecimentos.forEach(k => assert.ok(arv.tem(k), `${onde} cita ${k}`));
        const rs = new Set(s.resultados_esperados.map(r => r.id));
        const cs = new Set(s.criterios.map(c => c.id));
        const is = new Set(s.instrumentos.map(i => i.id));
        for (const c of s.criterios) {
            if (c.resultado === null) nulosR += 1;
            else assert.ok(rs.has(c.resultado), `${onde} ${c.id} -> ${c.resultado}`);
            if (c.capacidade === null) nulosCap += 1;
            else assert.ok(caps.has(c.capacidade), `${onde} ${c.id} -> ${c.capacidade}`);
        }
        for (const a of s.aulas) {
            const aqui = `${onde} encontro ${a.n}`;
            a.criterios.forEach(x => assert.ok(cs.has(x), `${aqui} cita ${x}`));
            a.instrumentos.forEach(x => assert.ok(is.has(x), `${aqui} cita ${x}`));
            a.capacidades.forEach(x => assert.ok(caps.has(x), `${aqui} cita ${x}`));
            a.conhecimentos.forEach(k => assert.ok(arv.tem(k) && (ks.has(k) || arv.ancestrais(k).some(x => ks.has(x))), `${aqui} cita ${k}`));
        }
    }
    assert.equal(nulosR, semResultado, `${rotulo}: critérios sem resultado`);
    assert.equal(nulosCap, semCapacidade, `${rotulo}: critérios sem capacidade`);
}

// Cada operação com argumentos que valem nos dois exemplos.
function operacoes(O, p) {
    const ids = p.sas.map(s => s.id);
    const ultima = p.sas[p.sas.length - 1];
    const sa2 = p.sas[1];
    const comR1 = sa2.criterios.filter(c => c.resultado === 'R1').length;
    const comCap = sa2.criterios.filter(c => c.capacidade === sa2.capacidades[0]).length;
    return [
        ['reordenarSas', () => O.reordenarSas(p, { ordem: [...ids].reverse() })],
        ['moverSa', () => O.moverSa(p, { sa: ultima.id, posicao: 0 })],
        ['inserirSa', () => O.inserirSa(p, {
            posicao: 1, numEncontros: 2,
            cabecalho: { titulo: 'Nova', capacidades: [p.capacidades_basicas[0].id], conhecimentos: [p.conhecimentos[0].id] },
        })],
        ['duplicarSa', () => O.duplicarSa(p, { sa: 'SA01' })],
        ['excluirSa', () => O.excluirSa(p, { sa: 'SA01' })],
        ['mudarHorasPorEncontro', () => O.mudarHorasPorEncontro(p, { horas: 2 })],
        ['definirEncontrosDaSa (aumentar)', () => O.definirEncontrosDaSa(p, { sa: 'SA01', quantidade: p.sas[0].aulas.length + 2 })],
        ['definirEncontrosDaSa (reduzir)', () => O.definirEncontrosDaSa(p, { sa: 'SA02', quantidade: 1 })],
        ['inserirEncontro', () => O.inserirEncontro(p, { sa: 'SA01', posicao: 0 })],
        ['duplicarEncontro', () => O.duplicarEncontro(p, { n: 2 })],
        ['moverEncontro (mesma SA)', () => O.moverEncontro(p, { n: 1, posicao: 1 })],
        ['moverEncontro (outra SA)', () => O.moverEncontro(p, { n: 1, sa: 'SA02', posicao: 0 })],
        ['excluirEncontro', () => O.excluirEncontro(p, { n: 1 })],
        ['inserirItem (resultado)', () => O.inserirItem(p, { sa: 'SA02', lista: 'resultados_esperados', posicao: 0, item: { texto: 'Novo.' } })],
        ['inserirItem (critério)', () => O.inserirItem(p, {
            sa: 'SA02', lista: 'criterios', posicao: 0,
            item: { resultado: 'R1', capacidade: sa2.capacidades[0], criterio: 'Novo.', tipo: 'critico' },
        })],
        ['inserirItem (instrumento)', () => O.inserirItem(p, { sa: 'SA02', lista: 'instrumentos', posicao: 0, item: { nome: 'Novo' } })],
        ['moverItem (resultado)', () => O.moverItem(p, { sa: 'SA02', lista: 'resultados_esperados', id: 'R1', posicao: 1 })],
        ['moverItem (critério)', () => O.moverItem(p, { sa: 'SA02', lista: 'criterios', id: 'SA02-C1', posicao: sa2.criterios.length - 1 })],
        ['moverItem (instrumento)', () => O.moverItem(p, { sa: 'SA02', lista: 'instrumentos', id: 'I1', posicao: 1 })],
        ['excluirResultado', () => O.excluirResultado(p, { sa: 'SA02', id: 'R1' }), { semResultado: comR1 }],
        ['excluirCriterio', () => O.excluirCriterio(p, { sa: 'SA02', id: 'SA02-C1' })],
        ['excluirInstrumento', () => O.excluirInstrumento(p, { sa: 'SA02', id: 'I1' })],
        ['tirarCapacidadeDaSa', () => O.tirarCapacidadeDaSa(p, { sa: 'SA02', id: sa2.capacidades[0] }), { semCapacidade: comCap }],
        ['tirarConhecimentoDaSa', () => O.tirarConhecimentoDaSa(p, { sa: 'SA02', id: sa2.conhecimentos[0] })],
    ];
}

test('[UC-PLANO-002] plano de ensino, operações: cada operação mantém IDs, referências e calculados nos dois exemplos', async () => {
    const mods = await carregar();
    const exportadas = Object.keys(mods.O).filter(k => typeof mods.O[k] === 'function' && !/^nov[oa]/.test(k));
    for (const [nome, arquivo] of Object.entries(EXEMPLOS)) {
        const plano = congelar(lerJson(arquivo));
        const antes = JSON.stringify(plano);
        const testadas = new Set();
        for (const [rotulo, rodar, nulos] of operacoes(mods.O, plano)) {
            const { plano: novo, mapaIds } = rodar();
            testadas.add(rotulo.split(' ')[0]);
            conferirPlano(mods, novo, `${nome} ${rotulo}`, nulos);
            for (const [k, v] of Object.entries(mapaIds)) {
                assert.match(k, RE_CHAVE_MAPA, `${nome} ${rotulo}`);
                assert.ok(v === null || (RE_CHAVE_MAPA.test(v) && v !== k), `${nome} ${rotulo}: ${k} -> ${v}`);
            }
            assert.equal(JSON.stringify(plano), antes, `${nome} ${rotulo}: a entrada não muda`);
        }
        // excluirItem entra pelos atalhos excluirResultado, excluirCriterio e excluirInstrumento.
        assert.deepStrictEqual([...testadas].sort(), exportadas.filter(k => k !== 'excluirItem').sort(),
            `${nome}: toda operação exportada foi testada`);
    }
});

test('[UC-PLANO-002] plano de ensino, operações: reordenar SAs renumera SAs, encontros e critérios e devolve o mapa', async () => {
    const mods = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    const { plano, mapaIds } = mods.O.reordenarSas(minimo, { ordem: ['SA02', 'SA01'] });
    assert.deepStrictEqual(plano.sas.map(s => s.titulo), [minimo.sas[1].titulo, minimo.sas[0].titulo]);
    assert.deepStrictEqual(plano.sas.map(s => s.encontros), [[1, 2], [3, 4]]);
    assert.deepStrictEqual(plano.sas[0].aulas.map(a => a.criterios), [['SA01-C1'], ['SA01-C2']]);
    assert.deepStrictEqual(plano.sas[0].aulas.map(a => a.foco), minimo.sas[1].aulas.map(a => a.foco));
    assert.deepStrictEqual(mapaIds, {
        SA02: 'SA01', 'SA02-C1': 'SA01-C1', 'SA02-C2': 'SA01-C2', 'SA02/R1': 'SA01/R1', 'SA02/R2': 'SA01/R2',
        'SA02/I1': 'SA01/I1', 'SA02/I2': 'SA01/I2', E3: 'E1', E4: 'E2',
        SA01: 'SA02', 'SA01-C1': 'SA02-C1', 'SA01-C2': 'SA02-C2', 'SA01/R1': 'SA02/R1', 'SA01/I1': 'SA02/I1', E1: 'E3', E2: 'E4',
    });
    // Mover a SA05 do LPV para o começo: a SA05 vira SA01 e as outras descem uma posição.
    const lpv = congelar(lerJson(EXEMPLOS.lpv));
    const movida = mods.O.moverSa(lpv, { sa: 'SA05', posicao: 0 });
    assert.equal(movida.plano.sas[0].titulo, lpv.sas[4].titulo);
    assert.equal(movida.mapaIds.SA05, 'SA01');
    assert.equal(movida.mapaIds.SA01, 'SA02');
    assert.equal(movida.mapaIds.E17, 'E1');
    assert.equal(movida.mapaIds.E1, 'E5');
    assert.equal(movida.mapaIds.E16, 'E20');
});

test('[UC-PLANO-002] plano de ensino, operações: excluir resultado, critério e instrumento compacta os IDs (5.14)', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    const r = O.excluirResultado(minimo, { sa: 'SA02', id: 'R1' });
    assert.deepStrictEqual(r.plano.sas[1].resultados_esperados, [{ id: 'R1', texto: minimo.sas[1].resultados_esperados[1].texto }]);
    assert.deepStrictEqual(r.plano.sas[1].criterios.map(c => c.resultado), [null, 'R1'], 'sem resultado fica null (V09)');
    assert.deepStrictEqual(r.mapaIds, { 'SA02/R1': null, 'SA02/R2': 'SA02/R1' });

    const c = O.excluirCriterio(minimo, { sa: 'SA02', id: 'SA02-C1' });
    assert.deepStrictEqual(c.plano.sas[1].aulas.map(a => a.criterios), [[], ['SA02-C1']]);
    assert.equal(c.plano.sas[1].criterios[0].criterio, minimo.sas[1].criterios[1].criterio);
    assert.deepStrictEqual(c.mapaIds, { 'SA02-C1': null, 'SA02-C2': 'SA02-C1' });

    const i = O.excluirInstrumento(minimo, { sa: 'SA02', id: 'I1' });
    assert.deepStrictEqual(i.plano.sas[1].aulas.map(a => a.instrumentos), [[], ['I1']]);
    assert.deepStrictEqual(i.mapaIds, { 'SA02/I1': null, 'SA02/I2': 'SA02/I1' });

    // Inserir no começo empurra os IDs e as referências acompanham.
    const novoR = O.inserirItem(minimo, { sa: 'SA02', lista: 'resultados_esperados', posicao: 0 });
    assert.deepStrictEqual(novoR.plano.sas[1].resultados_esperados[0], { id: 'R1', texto: 'A preencher' });
    assert.deepStrictEqual(novoR.plano.sas[1].criterios.map(x => x.resultado), ['R2', 'R3']);
    assert.deepStrictEqual(novoR.mapaIds, { 'SA02/R1': 'SA02/R2', 'SA02/R2': 'SA02/R3' });
    const novoC = O.inserirItem(minimo, { sa: 'SA01', lista: 'criterios' });
    assert.deepStrictEqual(novoC.plano.sas[0].criterios[2],
        { id: 'SA01-C3', resultado: null, capacidade: null, criterio: 'A preencher', tipo: null });
});

test('[UC-PLANO-002] plano de ensino, operações: SA e encontros incluídos, copiados, movidos e excluídos', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));

    const excl = O.excluirSa(minimo, { sa: 'SA01' });
    assert.deepStrictEqual(excl.mapaIds, {
        SA01: null, 'SA01/R1': null, 'SA01-C1': null, 'SA01-C2': null, 'SA01/I1': null, E1: null, E2: null,
        SA02: 'SA01', 'SA02-C1': 'SA01-C1', 'SA02-C2': 'SA01-C2', 'SA02/R1': 'SA01/R1', 'SA02/R2': 'SA01/R2',
        'SA02/I1': 'SA01/I1', 'SA02/I2': 'SA01/I2', E3: 'E1', E4: 'E2',
    });
    assert.equal(excl.plano.identificacao.encontros, 4, 'nº de encontros vem da carga; a V02 acusa o que falta');

    const dup = O.duplicarSa(minimo, { sa: 'SA02' });
    assert.deepStrictEqual(dup.plano.sas.map(s => s.encontros), [[1, 2], [3, 4], [5, 6]]);
    assert.deepStrictEqual(dup.plano.sas[2].aulas.map(a => a.criterios), [['SA03-C1'], ['SA03-C2']]);
    assert.deepStrictEqual(dup.mapaIds, {}, 'a cópia é nova: nada antigo mudou de número');

    const mais = O.definirEncontrosDaSa(minimo, { sa: 'SA01', quantidade: 3 });
    assert.deepStrictEqual(mais.plano.sas.map(s => s.encontros), [[1, 2, 3], [4, 5]]);
    assert.deepStrictEqual(mais.mapaIds, { E3: 'E4', E4: 'E5' });
    assert.deepStrictEqual(mais.plano.sas[0].aulas[2], {
        n: 3, data: 'A preencher', foco: 'A preencher', carga: 4, capacidades: [], conhecimentos: [], sequencia: [],
        recursos: ['A preencher'], criterios: [], instrumentos: [], evidencias: 'A preencher', recuperacao: 'A preencher',
    });
    const menos = O.definirEncontrosDaSa(minimo, { sa: 'SA01', quantidade: 1 });
    assert.deepStrictEqual(menos.mapaIds, { E2: null, E3: 'E2', E4: 'E3' });
    assert.deepStrictEqual(menos.plano.sas[0].carga, 4);

    const dupE = O.duplicarEncontro(minimo, { n: 2 });
    assert.deepStrictEqual(dupE.plano.sas[0].aulas.map(a => a.foco), [minimo.sas[0].aulas[0].foco, minimo.sas[0].aulas[1].foco, minimo.sas[0].aulas[1].foco]);
    assert.deepStrictEqual(dupE.mapaIds, { E3: 'E4', E4: 'E5' });

    // Para outra SA: só o que cabe nela; critérios e instrumentos são da SA de origem.
    const mov = O.moverEncontro(minimo, { n: 1, sa: 'SA02', posicao: 0 });
    const movida = mov.plano.sas[1].aulas[0];
    assert.equal(movida.foco, minimo.sas[0].aulas[0].foco);
    assert.deepStrictEqual([movida.n, movida.capacidades, movida.conhecimentos, movida.criterios, movida.instrumentos],
        [2, ['CS01'], [], [], []]);
    assert.deepStrictEqual(mov.mapaIds, { E2: 'E1', E1: 'E2' });

    const nova = O.inserirSa(minimo, { cabecalho: { titulo: 'Terceira', produto_principal: 'Produto.' }, numEncontros: 1 });
    assert.equal(nova.plano.sas[2].id, 'SA03');
    assert.deepStrictEqual(nova.plano.arquitetura[2], {
        sa: 'SA03', titulo: 'Terceira', estrategia: 'A preencher', capacidades: [], conhecimentos: [], encontros: [5], carga: 4, produto: 'Produto.',
    });
    assert.deepStrictEqual(nova.mapaIds, {});
});

test('[UC-PLANO-002] plano de ensino, operações: tirar capacidade ou conhecimento da SA (5.14)', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    const cap = O.tirarCapacidadeDaSa(minimo, { sa: 'SA02', id: 'CS01' });
    assert.deepStrictEqual(cap.plano.sas[1].capacidades, ['CB02']);
    assert.deepStrictEqual(cap.plano.arquitetura[1].capacidades, ['CB02']);
    assert.deepStrictEqual(cap.plano.sas[1].aulas.map(a => a.capacidades), [['CB02'], ['CB02']]);
    assert.deepStrictEqual(cap.plano.sas[1].criterios.map(c => c.capacidade), ['CB02', null]);
    assert.deepStrictEqual(cap.mapaIds, {});

    // K1.2.2 só estava na SA02 por causa do K1.2: sai junto. K2 fica.
    const k = O.tirarConhecimentoDaSa(minimo, { sa: 'SA02', id: 'K1.2' });
    assert.deepStrictEqual(k.plano.sas[1].conhecimentos, ['K2']);
    assert.deepStrictEqual(k.plano.sas[1].aulas.map(a => a.conhecimentos), [['K2'], ['K2']]);
    // No LPV, tirar um item cujo descendente também está na SA não tira o descendente.
    const lpv = lerJson(EXEMPLOS.lpv);
    lpv.sas[0].conhecimentos.push('K1');
    const sa = lpv.sas[0];
    const outro = sa.conhecimentos.find(x => x !== 'K1' && x.startsWith('K1'));
    const r = O.tirarConhecimentoDaSa(lpv, { sa: 'SA01', id: 'K1' });
    assert.ok(r.plano.sas[0].aulas.some(a => a.conhecimentos.some(x => x === outro || x.startsWith(`${outro}.`))), outro);
});

test('[UC-PLANO-002] plano de ensino, operações: datas fora das fixadas seguem a posição (5.14, 7.4)', async () => {
    const { O } = await carregar();
    const datas = ['02/03/2026', '09/03/2026', '16/03/2026', '23/03/2026'];
    const base = lerJson(EXEMPLOS.minimo);
    base.sas.flatMap(s => s.aulas).forEach((a, i) => { a.data = datas[i]; });
    congelar(base);
    const datasDe = p => p.sas.flatMap(s => s.aulas.map(a => [a.foco, a.data]));
    const foco = n => base.sas.flatMap(s => s.aulas).find(a => a.n === n).foco;

    const reord = O.reordenarSas(base, { ordem: ['SA02', 'SA01'] });
    assert.deepStrictEqual(datasDe(reord.plano).map(x => x[1]), datas, 'as datas ficam na posição');
    const fixo = O.reordenarSas(base, { ordem: ['SA02', 'SA01'], datasFixas: [3] });
    assert.deepStrictEqual(datasDe(fixo.plano), [
        [foco(3), '16/03/2026'], [foco(4), '02/03/2026'], [foco(1), '09/03/2026'], [foco(2), '23/03/2026'],
    ]);
    assert.deepStrictEqual(datasDe(O.excluirEncontro(base, { n: 1 }).plano).map(x => x[1]), datas.slice(0, 3));
    assert.deepStrictEqual(datasDe(O.inserirEncontro(base, { sa: 'SA01', posicao: 0 }).plano).map(x => x[1]), [...datas, 'A preencher']);
    const comData = O.inserirEncontro(base, { sa: 'SA02', encontro: { data: '30/03/2026', foco: 'Revisão' } });
    assert.deepStrictEqual(datasDe(comData.plano).map(x => x[1]), [...datas, '30/03/2026']);
    assert.equal(comData.plano.sas[1].aulas[2].foco, 'Revisão');

    // Plano-modelo: o encontro novo nasce "Definida no plano da turma".
    const modelo = congelar(lerJson('casos/h_modelo_definido.json'));
    const m = O.inserirEncontro(modelo, { sa: 'SA03' });
    assert.ok(m.plano.sas.flatMap(s => s.aulas).every(a => a.data === 'Definida no plano da turma'));
});

test('[UC-PLANO-002] plano de ensino, operações: mudar horas por encontro e as recusas', async () => {
    const { O } = await carregar();
    const lpv = congelar(lerJson(EXEMPLOS.lpv));
    const { plano, mapaIds } = O.mudarHorasPorEncontro(lpv, { horas: 2 });
    assert.equal(plano.identificacao.encontros, 40);
    assert.deepStrictEqual(plano.sas.map(s => s.carga), [8, 6, 10, 8, 8]);
    assert.ok(plano.sas.every(s => s.aulas.every(a => a.carga === 2)));
    assert.deepStrictEqual(plano.sas.map(s => s.aulas.map(a => a.sequencia)), lpv.sas.map(s => s.aulas.map(a => a.sequencia)),
        'os blocos ficam (V08 até o ajuste)');
    assert.deepStrictEqual(mapaIds, {});

    const recusa = (fn, padrao) => assert.throws(fn, e => e instanceof RangeError && padrao.test(e.message), String(padrao));
    recusa(() => O.mudarHorasPorEncontro(lpv, { horas: 3 }), /não é divisível por 3 h por encontro: sobram 2 h/);
    recusa(() => O.mudarHorasPorEncontro(lpv, { horas: 13 }), /^Horas por encontro inválidas: 13 \(de 1 a 12\)\.$/);
    recusa(() => O.reordenarSas(lpv, { ordem: ['SA01', 'SA02'] }), /cada SA uma vez/);
    recusa(() => O.reordenarSas(lpv, { ordem: ['SA01', 'SA01', 'SA02', 'SA03', 'SA04'] }), /cada SA uma vez/);
    recusa(() => O.moverSa(lpv, { sa: 'SA09', posicao: 0 }), /SA não encontrada/);
    recusa(() => O.moverSa(lpv, { sa: 'SA01', posicao: 5 }), /^Posição inválida: 5 \(de 0 a 4\)\.$/);
    recusa(() => O.excluirEncontro(lpv, { n: 21 }), /Encontro não encontrado/);
    recusa(() => O.moverEncontro(lpv, { n: 1, posicao: 9 }), /Posição inválida/);
    recusa(() => O.excluirItem(lpv, { sa: 'SA01', lista: 'aulas', id: 'R1' }), /Lista desconhecida/);
    recusa(() => O.excluirCriterio(lpv, { sa: 'SA01', id: 'SA01-C99' }), /não existe na SA01/);
    recusa(() => O.tirarCapacidadeDaSa(lpv, { sa: 'SA01', id: 'CB05' }), /não está na SA01/);
    recusa(() => O.definirEncontrosDaSa(lpv, { sa: 'SA01', quantidade: 0 }), /^Nº de encontros inválido: 0/);
    recusa(() => O.moverSa(lpv, 'SA01'), /vão num objeto/);
    recusa(() => O.excluirSa({ meta: {} }, { sa: 'SA01' }), /Plano sem a lista de SAs/);
    // Sem argumentos (null ou nada) vale {}: a recusa é a do argumento que falta.
    recusa(() => O.excluirSa(lpv), /SA não encontrada: undefined/);
    recusa(() => O.mudarHorasPorEncontro(lpv, null), /Horas por encontro inválidas: undefined/);
});

test('[UC-PLANO-002] plano de ensino, operações: árvore malformada e plano fundo demais viram RangeError com a mensagem da tela', async () => {
    const { O } = await carregar();
    // ID repetido que fecha um ciclo de itens-pai (K1 dentro do K1.1): a ArvoreK lança a exceção do
    // Python (RecursionError); a operação, RangeError com a exceção original em cause.
    const repetida = lerJson(EXEMPLOS.minimo);
    repetida.conhecimentos[0].filhos[0].filhos = [{ id: 'K1', texto: 'Ciclo', filhos: [] }];
    for (const [rotulo, fn, acao] of [
        ['moverEncontro', () => O.moverEncontro(repetida, { n: 1, sa: 'SA02', posicao: 0 }), 'mover o encontro para outra SA'],
        ['tirarConhecimentoDaSa', () => O.tirarConhecimentoDaSa(repetida, { sa: 'SA02', id: 'K2' }), 'tirar o conhecimento da SA'],
    ]) {
        assert.throws(fn, (e) => {
            assert.ok(e instanceof RangeError, rotulo);
            assert.equal(e.message, `A árvore de conhecimentos tem itens malformados ou IDs repetidos; corrija-a antes de ${acao}.`);
            assert.equal(e.cause?.name, 'RecursionError', `${rotulo}: a exceção original fica em cause`);
            return true;
        }, rotulo);
    }
    // Item da árvore que não é objeto.
    const malformada = lerJson(EXEMPLOS.minimo);
    malformada.conhecimentos[1].filhos = ['K2.1'];
    assert.throws(() => O.tirarConhecimentoDaSa(malformada, { sa: 'SA02', id: 'K2' }), e => e instanceof RangeError && e.cause?.name === 'AttributeError');
    // Mesmo plano, operação que não usa a árvore: segue.
    assert.equal(O.excluirEncontro(repetida, { n: 1 }).plano.sas[0].aulas.length, 1);

    // Plano fundo demais ou circular: RangeError antes de copiar (sem estourar a pilha).
    const fundo = lerJson(EXEMPLOS.minimo);
    let no = fundo.sas[0].aulas[0];
    for (let i = 0; i < 5000; i += 1) no = (no.x = {});
    const circular = lerJson(EXEMPLOS.minimo);
    circular.sas[0].eu = circular;
    for (const plano of [fundo, circular]) {
        assert.throws(() => O.excluirEncontro(plano, { n: 1 }), e => e instanceof RangeError && /mais de 100 níveis/.test(e.message));
    }
});

test('[UC-PLANO-002] plano de ensino, operações: valores esperados de cada operação no mínimo (escritos, sem o motor)', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    // SA:encontros:carga:nº de resultados, critérios e instrumentos; e encontros x horas / nº de SAs da UC.
    const resumo = p => [
        p.sas.map(s => `${s.id}:${s.encontros.join(',')}:${s.carga}h:R${s.resultados_esperados.length}:C${s.criterios.length}:I${s.instrumentos.length}`).join(' '),
        `${p.identificacao.encontros}x${p.identificacao.horas_por_encontro}h/${p.identificacao.num_sas}`,
    ];
    assert.deepStrictEqual(resumo(minimo), ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2']);
    const esperado = {
        reordenarSas: ['SA01:1,2:8h:R2:C2:I2 SA02:3,4:8h:R1:C2:I1', '4x4h/2'],
        moverSa: ['SA01:1,2:8h:R2:C2:I2 SA02:3,4:8h:R1:C2:I1', '4x4h/2'],
        inserirSa: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R0:C0:I0 SA03:5,6:8h:R2:C2:I2', '4x4h/3'],
        duplicarSa: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R1:C2:I1 SA03:5,6:8h:R2:C2:I2', '4x4h/3'],
        excluirSa: ['SA01:1,2:8h:R2:C2:I2', '4x4h/1'],
        mudarHorasPorEncontro: ['SA01:1,2:4h:R1:C2:I1 SA02:3,4:4h:R2:C2:I2', '8x2h/2'],
        'definirEncontrosDaSa (aumentar)': ['SA01:1,2,3,4:16h:R1:C2:I1 SA02:5,6:8h:R2:C2:I2', '4x4h/2'],
        'definirEncontrosDaSa (reduzir)': ['SA01:1,2:8h:R1:C2:I1 SA02:3:4h:R2:C2:I2', '4x4h/2'],
        inserirEncontro: ['SA01:1,2,3:12h:R1:C2:I1 SA02:4,5:8h:R2:C2:I2', '4x4h/2'],
        duplicarEncontro: ['SA01:1,2,3:12h:R1:C2:I1 SA02:4,5:8h:R2:C2:I2', '4x4h/2'],
        'moverEncontro (mesma SA)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
        'moverEncontro (outra SA)': ['SA01:1:4h:R1:C2:I1 SA02:2,3,4:12h:R2:C2:I2', '4x4h/2'],
        excluirEncontro: ['SA01:1:4h:R1:C2:I1 SA02:2,3:8h:R2:C2:I2', '4x4h/2'],
        'inserirItem (resultado)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R3:C2:I2', '4x4h/2'],
        'inserirItem (critério)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C3:I2', '4x4h/2'],
        'inserirItem (instrumento)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I3', '4x4h/2'],
        'moverItem (resultado)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
        'moverItem (critério)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
        'moverItem (instrumento)': ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
        excluirResultado: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R1:C2:I2', '4x4h/2'],
        excluirCriterio: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C1:I2', '4x4h/2'],
        excluirInstrumento: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I1', '4x4h/2'],
        tirarCapacidadeDaSa: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
        tirarConhecimentoDaSa: ['SA01:1,2:8h:R1:C2:I1 SA02:3,4:8h:R2:C2:I2', '4x4h/2'],
    };
    const feitas = operacoes(O, minimo);
    assert.deepStrictEqual(feitas.map(([rotulo]) => rotulo), Object.keys(esperado));
    for (const [rotulo, rodar] of feitas) assert.deepStrictEqual(resumo(rodar().plano), esperado[rotulo], rotulo);
});

test('[UC-PLANO-002] plano de ensino, operações: afetados listam o que a tela pede para confirmar (5.14)', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    const a = (caminho, efeito, valor) => ({ caminho, efeito, valor });
    const casos = [
        [O.excluirSa(minimo, { sa: 'SA01' }), [a('sas[0]', 'removido', 'SA01'), a('sas[0].aulas[0]', 'removido', 1), a('sas[0].aulas[1]', 'removido', 2)]],
        [O.definirEncontrosDaSa(minimo, { sa: 'SA02', quantidade: 1 }), [a('sas[1].aulas[1]', 'removido', 4)]],
        [O.excluirEncontro(minimo, { n: 1 }), [a('sas[0].aulas[0]', 'removido', 1)]],
        // Para outra SA: CB01 e K1.1 não cabem na SA02; critério e instrumento são da SA01.
        [O.moverEncontro(minimo, { n: 1, sa: 'SA02', posicao: 0 }), [
            a('sas[0].aulas[0].capacidades[0]', 'referencia_removida', 'CB01'), a('sas[0].aulas[0].conhecimentos[0]', 'referencia_removida', 'K1.1'),
            a('sas[0].aulas[0].criterios[0]', 'referencia_removida', 'SA01-C2'), a('sas[0].aulas[0].instrumentos[0]', 'referencia_removida', 'I1'),
        ]],
        [O.excluirResultado(minimo, { sa: 'SA02', id: 'R1' }), [a('sas[1].resultados_esperados[0]', 'removido', 'R1'), a('sas[1].criterios[0].resultado', 'sem_resultado', 'SA02-C1')]],
        [O.excluirCriterio(minimo, { sa: 'SA02', id: 'SA02-C1' }), [a('sas[1].criterios[0]', 'removido', 'SA02-C1'), a('sas[1].aulas[0].criterios[0]', 'referencia_removida', 'SA02-C1')]],
        [O.excluirInstrumento(minimo, { sa: 'SA02', id: 'I1' }), [a('sas[1].instrumentos[0]', 'removido', 'I1'), a('sas[1].aulas[0].instrumentos[0]', 'referencia_removida', 'I1')]],
        [O.tirarCapacidadeDaSa(minimo, { sa: 'SA02', id: 'CB02' }), [
            a('sas[1].capacidades[0]', 'removido', 'CB02'), a('sas[1].aulas[0].capacidades[0]', 'referencia_removida', 'CB02'),
            a('sas[1].aulas[1].capacidades[0]', 'referencia_removida', 'CB02'), a('sas[1].criterios[0].capacidade', 'sem_capacidade', 'SA02-C1'),
        ]],
        [O.tirarConhecimentoDaSa(minimo, { sa: 'SA02', id: 'K2' }), [
            a('sas[1].conhecimentos[0]', 'removido', 'K2'), a('sas[1].aulas[0].conhecimentos[0]', 'referencia_removida', 'K2'),
            a('sas[1].aulas[1].conhecimentos[1]', 'referencia_removida', 'K2'),
        ]],
    ];
    for (const [{ afetados }, esperado] of casos) assert.deepStrictEqual(afetados, esperado);
    // O caminho é o do plano de ANTES: aponta para o que some.
    for (const [r] of casos) for (const x of r.afetados) assert.notEqual(x.valor, undefined);
    // Operações que não perdem nada devolvem afetados vazio.
    for (const r of [O.reordenarSas(minimo, { ordem: ['SA02', 'SA01'] }), O.inserirSa(minimo, {}), O.duplicarEncontro(minimo, { n: 1 }),
        O.mudarHorasPorEncontro(minimo, { horas: 2 }), O.inserirItem(minimo, { sa: 'SA01', lista: 'criterios' })]) {
        assert.deepStrictEqual(r.afetados, []);
    }
});

test('[UC-PLANO-002] plano de ensino, operações: encontro novo pelo tipo do plano (3.3): modelo, turma ou dataNova', async () => {
    const { O } = await carregar();
    const minimo = congelar(lerJson(EXEMPLOS.minimo));
    const datasNovas = r => r.plano.sas[2].aulas.map(x => x.data);
    assert.deepStrictEqual(datasNovas(O.inserirSa(minimo, { numEncontros: 2, tipo: 'modelo' })),
        ['Definida no plano da turma', 'Definida no plano da turma'], 'as 4 datas de antes ficam nos 4 primeiros; os 2 do fim recebem a do tipo');
    assert.deepStrictEqual(datasNovas(O.inserirSa(minimo, { numEncontros: 2 })), ['A preencher', 'A preencher'], 'sem tipo, o mínimo não é modelo');
    // Plano-modelo ainda sem encontros: a data nova é a do modelo, não "A preencher".
    const vazio = congelar({ ...lerJson(EXEMPLOS.minimo), sas: [], arquitetura: [] });
    assert.deepStrictEqual(O.inserirSa(vazio, { numEncontros: 2, tipo: 'modelo' }).plano.sas[0].aulas.map(x => x.data),
        ['Definida no plano da turma', 'Definida no plano da turma']);
    assert.deepStrictEqual(O.inserirSa(vazio, { numEncontros: 2, tipo: 'turma' }).plano.sas[0].aulas.map(x => x.data), ['A preencher', 'A preencher']);
    assert.deepStrictEqual(O.inserirSa(vazio, { numEncontros: 1 }).plano.sas[0].aulas.map(x => x.data), ['A preencher']);
    assert.deepStrictEqual(O.inserirSa(vazio, { numEncontros: 1, tipo: 'modelo', dataNova: '01/03/2027' }).plano.sas[0].aulas.map(x => x.data),
        ['01/03/2027'], 'dataNova vale mais que o tipo');
    // No minimo (turma), mais encontros que datas livres: os de fora recebem a do tipo.
    const turma = O.definirEncontrosDaSa(minimo, { sa: 'SA02', quantidade: 3, tipo: 'modelo' });
    assert.deepStrictEqual(turma.plano.sas[1].aulas.map(x => x.data), ['A preencher', 'A preencher', 'Definida no plano da turma']);
});
