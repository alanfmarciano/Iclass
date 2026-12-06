// Motor do Plano de Ensino, regras do iClass V16 a V28 (backend/utils/planoEnsino/regrasIclass.mjs;
// espec seção 6, tabela "Regras do iClass"). Três frentes: os dois exemplos (nenhum erro grave; os
// avisos ficam listados com o motivo), os 62 casos de test/fixtures/plano-ensino/casos/ (o que cada
// um muda nas regras, e a V16 igual ao esquema do esperado/) e casos montados aqui, a partir do
// exemplo mínimo, para cada regra. O motor é ESM e entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = async () => ({
    ...(await import(pathToFileURL(path.join(MOTOR, 'regrasIclass.mjs')).href)),
    O: await import(pathToFileURL(path.join(MOTOR, 'operacoes.mjs')).href),
});

// O caso "bom" começa com BOM; o LEIAME manda tirar antes de ler.
const lerTexto = (relativo) => fs.readFileSync(path.join(FIXTURES, relativo), 'utf8').replace(/^\ufeff/, '');
const lerPlano = (relativo) => JSON.parse(lerTexto(relativo));
const minimo = () => lerPlano('entrada/minimo.json');
const lpv = () => lerPlano('entrada/lpv.json');
const chaves = (itens) => itens.map((x) => `${x.regra} ${x.caminho}`);
const so = (regra, itens) => itens.filter((x) => x.regra === regra);
const GRAVES = ['erro', 'erro_enviar', 'erro_aprovar'];

// Plano da turma montado do mínimo: oferta preenchida e uma data por encontro, em março de 2027
// (o período do plano vai do 1º ao último encontro; o da turma, no contexto, é o mês todo).
function turma() {
    const p = minimo();
    Object.assign(p.identificacao, {
        instituicao_unidade: 'Unidade Centro', periodo: '01/03/2027 a 22/03/2027', turma: 'T1', turno: 'Manhã',
        num_alunos: 32, docente: 'Docente Exemplo',
    });
    ['01/03/2027', '08/03/2027', '15/03/2027', '22/03/2027'].forEach((d, k) => { p.sas[k >> 1].aulas[k % 2].data = d; });
    return p;
}
const CTX_TURMA = { tipoPlano: 'turma', periodo: { inicio: '2027-03-01', fim: '2027-03-31' }, limiteHorasPorDia: 4 };
const aula = (p, n) => p.sas[(n - 1) >> 1].aulas[(n - 1) % 2]; // mínimo: 2 SAs de 2 encontros

// ---------------------------------------------------------------- exemplos

// Avisos esperados nos exemplos, como plano-modelo: [regra, caminho, motivo]. O mínimo é curto de
// propósito (textos abaixo das referências da 5.0); o LPV passa um pouco de algumas (a 5.0 diz que
// o piloto chega a 164 palavras na contextualização).
const AVISOS_MINIMO = [
    ['V20', 'sas[1].resultados_esperados[1]', 'o R2 da SA02 só tem o critério SA02-C2, desejável'],
    ['V22', 'sas[0].contextualizacao', '55 palavras (95 a 155)'],
    ['V22', 'sas[1].contextualizacao', '49 palavras (95 a 155)'],
    ['V22', 'sas[0].desafio', '77 caracteres (300 a 600)'],
    ['V22', 'sas[1].desafio', '66 caracteres (300 a 600)'],
    ['V22', 'sas[0].resultados_esperados[0].texto', '43 caracteres (80 a 230)'],
    ['V22', 'sas[1].resultados_esperados[0].texto', '43 caracteres (80 a 230)'],
    ['V22', 'sas[1].resultados_esperados[1].texto', '27 caracteres (80 a 230)'],
    ['V22', 'sas[0].criterios[0].criterio', '39 caracteres (60 a 275)'],
    ['V22', 'sas[0].criterios[1].criterio', '36 caracteres (60 a 275)'],
    ['V22', 'sas[1].criterios[0].criterio', '51 caracteres (60 a 275)'],
    ['V22', 'sas[1].criterios[1].criterio', '49 caracteres (60 a 275)'],
    ['V22', 'sas[0].recuperacao', '71 caracteres (380 a 500)'],
    ['V22', 'sas[1].recuperacao', '44 caracteres (380 a 500)'],
];
const AVISOS_LPV = [
    ['V22', 'sas[3].contextualizacao', '164 palavras (95 a 155)'],
    ['V22', 'sas[3].desafio', '601 caracteres (300 a 600)'],
    ['V22', 'sas[1].resultados_esperados[1].texto', '233 caracteres (80 a 230)'],
    ['V22', 'sas[2].aulas[3].foco', '55 caracteres (até 50)'],
    ['V22', 'sas[0].aulas[0].sequencia[1].atividade', '69 caracteres (bloco central, até 66)'],
    ['V22', 'sas[0].aulas[0].sequencia[2].atividade', '69 caracteres (bloco central, até 66)'],
];

test('[UC-PLANO-004] exemplos: nenhum erro grave como plano-modelo; os avisos são os listados', async () => {
    const { conferirRegrasIclass } = await carregar();
    for (const [arquivo, avisos] of [['entrada/minimo.json', AVISOS_MINIMO], ['entrada/lpv.json', AVISOS_LPV]]) {
        const texto = lerTexto(arquivo);
        for (const contexto of [{ tipoPlano: 'modelo', textoJson: texto }, {}]) {
            const itens = conferirRegrasIclass(JSON.parse(texto), contexto);
            assert.deepStrictEqual(itens.filter((x) => GRAVES.includes(x.nivel)), [], arquivo);
            assert.deepStrictEqual(chaves(itens), avisos.map(([r, c]) => `${r} ${c}`), arquivo);
            // O número do motivo (palavras ou caracteres) é o da mensagem; na V20, o resultado.
            itens.forEach((x, k) => {
                const [n] = /^\d+|R\d+/.exec(avisos[k][2]);
                assert.match(x.mensagem, new RegExp(`\\b${n}\\b`), `${arquivo}: ${avisos[k][2]}`);
            });
        }
    }
});

test('[UC-PLANO-004] exemplos como plano da turma: só a V24 bloqueia (oferta e datas do modelo), nunca nível "erro"', async () => {
    const { conferirRegrasIclass } = await carregar();
    for (const [p, encontros, oferta] of [[minimo(), '1 a 4', 6], [lpv(), '1 a 20', 7]]) {
        const itens = conferirRegrasIclass(p, { tipoPlano: 'turma' });
        assert.ok(!itens.some((x) => x.nivel === 'erro'));
        const graves = itens.filter((x) => GRAVES.includes(x.nivel));
        assert.ok(graves.every((x) => x.regra === 'V24' && x.nivel === 'erro_aprovar'));
        assert.equal(graves.length, oferta + 1);
        assert.match(graves.at(-1).mensagem, new RegExp(`encontros sem data: ${encontros}\\.`));
    }
});

// ---------------------------------------------------------------- os 62 casos

// O que cada caso muda nas regras V17 a V28 em relação ao exemplo de onde saiu (o mínimo para os
// de BASE_MINIMO; o LPV para os outros). Caso fora da tabela: nada muda. Conferido nos JSONs.
const BASE_MINIMO = new Set(['bom', 'j_heranca_min', 'z5_bloco_inicio_10_sobreposicao', 'z7_controle_min',
    ...fs.readdirSync(path.join(FIXTURES, 'casos')).filter((n) => /^(pa|mu)_/.test(n)).map((n) => n.slice(0, -5))]);
// A SA05 perde o encontro 20, o único que usava SA05-C11, SA05-C18, I3, I6 e I8.
const SA05_SEM_ENCONTRO_20 = ['V21 sas[4].criterios[10]', 'V21 sas[4].criterios[17]', 'V21 sas[4].instrumentos[2]',
    'V21 sas[4].instrumentos[5]', 'V21 sas[4].instrumentos[7]'];
const MUDANCAS = {
    a1_encontro_a_menos_cru: { novos: SA05_SEM_ENCONTRO_20 },
    a2_encontro_a_menos_coerente: { novos: SA05_SEM_ENCONTRO_20 },
    a3_encontros19_carga80: { novos: SA05_SEM_ENCONTRO_20 },
    // CS03 fora de todos os encontros: aviso em cada SA que a lista.
    b_CS03_sem_encontro: { novos: ['V19 sas[0].capacidades[3]', 'V19 sas[2].capacidades[4]', 'V19 sas[3].capacidades[4]',
        'V19 sas[4].capacidades[7]'] },
    // Sem o último bloco, o 3º (52 caracteres) vira o fechamento, que vai até 45.
    c_bloco_3h40: { novos: ['V22 sas[0].aulas[2].sequencia[2].atividade'] },
    e_CT01: { novos: ['V25 capacidades_basicas[0].id'] },
    g_marca_apreencher: { novos: ['V17 meta.marca.nome_empresa'] },
    g2_marca_espacos: { novos: ['V17 meta.marca.nome_empresa'] },
    i_asterisco: { novos: ['V26 sas[0].desafio'] },
    // Os blocos longos do encontro 1 vão para a 2ª posição da lista.
    k_ordem_trocada: {
        novos: ['V22 sas[0].aulas[1].sequencia[1].atividade', 'V22 sas[0].aulas[1].sequencia[2].atividade'],
        saem: ['V22 sas[0].aulas[0].sequencia[1].atividade', 'V22 sas[0].aulas[0].sequencia[2].atividade'],
    },
    s_CB07: { novos: ['V19 sas[0].capacidades[4]'] }, // CB07 está no encontro 1, mas sem critério
    w_tipo_acento: { novos: ['V20 sas[0].resultados_esperados[0]'] }, // "crítico" com acento não é "critico"
    z3_hpe3: { novos: ['V18 identificacao.horas_por_encontro'] }, // 80 / 3
    // A data da decisão 31/02/2026 não existe: aviso da V23, em qualquer tipo de plano.
    p3_data_inexistente: { novos: ['V23 aprovacao[1].data'] },
    // O critério 1 passa a CB02 (CB01 fica sem critério) e o encontro 1 cita SA01-C9 (SA01-C2 sobra).
    mu_referencias_fora_da_sa: { novos: ['V19 sas[0].capacidades[0]', 'V21 sas[0].criterios[1]'] },
};
// V16 além dos erros do esquema: inteiros escritos com ponto ou expoente (só o texto mostra) e
// texto com metade solta de par substituto (o Word não grava).
const V16_ALEM_DO_ESQUEMA = {
    f_carga_float: ['identificacao.carga_horaria'],
    f4_aula_carga_float: ['sas[0].aulas[0].carga'],
    pa_carga_1e400: ['sas[0].aulas[0].carga'],
    pa_legenda_n_bool_float: ['sas[1].aulas[1].n'],
    pa_substituto_solto: ['identificacao.uc'],
};
// Os erros do esquema no nome da empresa e na referência estrutural viram um item só,
// "Configure a marca do cliente", em meta.marca (5.1).
function v16DoEsquema(erros) {
    const out = [];
    for (const c of erros.map((e) => caminhoTexto(e.caminho))) {
        const marca = /^meta\.marca\.(nome_empresa|referencia_estrutural)$/.test(c);
        if (!marca) out.push(c);
        else if (!out.includes('meta.marca')) out.push('meta.marca');
    }
    return out;
}
const caminhoTexto = (trechos) => trechos.reduce((acc, t) => (typeof t === 'number' ? `${acc}[${t}]` : (acc ? `${acc}.${t}` : t)), '');

test('[UC-PLANO-004] os 62 casos: cada regra acusa o que o caso muda, e a V16 bate com o esquema do esperado/', async () => {
    const { conferirRegrasIclass } = await carregar();
    const base = (arquivo) => chaves(conferirRegrasIclass(lerPlano(arquivo), { tipoPlano: 'modelo' }));
    const bases = { minimo: base('entrada/minimo.json'), lpv: base('entrada/lpv.json') };
    const nomes = fs.readdirSync(path.join(FIXTURES, 'casos')).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).sort();
    assert.equal(nomes.length, 62);
    for (const nome of Object.keys({ ...MUDANCAS, ...V16_ALEM_DO_ESQUEMA })) assert.ok(nomes.includes(nome), nome);
    for (const nome of nomes) {
        const texto = lerTexto(`casos/${nome}.json`);
        const itens = conferirRegrasIclass(JSON.parse(texto), { tipoPlano: 'modelo', textoJson: texto });
        const esperado = lerPlano(`esperado/${nome}.json`);
        assert.deepStrictEqual(chaves(so('V16', itens)), [...v16DoEsquema(esperado.esquema.erros),
            ...(V16_ALEM_DO_ESQUEMA[nome] ?? [])].map((c) => `V16 ${c}`), `${nome}: V16`);
        const antes = bases[BASE_MINIMO.has(nome) ? 'minimo' : 'lpv'];
        const depois = chaves(itens.filter((x) => x.regra !== 'V16'));
        const { novos = [], saem = [] } = MUDANCAS[nome] ?? {};
        assert.deepStrictEqual(depois.filter((k) => !antes.includes(k)), novos, `${nome}: novos`);
        assert.deepStrictEqual(antes.filter((k) => !depois.includes(k)), saem, `${nome}: saem`);
    }
});

test('[UC-PLANO-004] os casos que a regra pega trazem a mensagem para o docente', async () => {
    const { regraV16, regraV17, regraV18, regraV23, regraV24, regraV25, regraV26 } = await carregar();
    const caso = (nome) => lerPlano(`casos/${nome}.json`);
    assert.deepStrictEqual(regraV25(caso('e_CT01')), [{
        regra: 'V25', nivel: 'erro', caminho: 'capacidades_basicas[0].id', mensagem: 'Esta UC tem Capacidades Técnicas (CT01), que o '
            + 'gerador do Word ainda não suporta: o documento sairia com rótulos errados. Não dá para gerar o Word nem enviar o '
            + 'plano até o gerador ser atualizado.',
    }]);
    assert.equal(regraV18(caso('z3_hpe3'))[0].mensagem, 'A carga horária (80 h) não é divisível por 3 h por encontro: sobram 2 h. '
        + 'Horas por encontro que dividem a carga: 1, 2, 4, 5, 8, 10.');
    assert.equal(regraV17(caso('g2_marca_espacos'))[0].mensagem, '"Nome da empresa" está vazio. Vem da configuração do cliente: '
        + 'peça ao administrador para completar.');
    assert.equal(regraV17(caso('g_marca_apreencher'))[0].mensagem, '"Nome da empresa" está "A preencher". Vem da configuração '
        + 'do cliente: peça ao administrador para completar.');
    assert.match(regraV26(caso('i_asterisco'))[0].mensagem, /^SA01: "Desafio" tem asterisco que não vira ênfase/);
    const texto = lerTexto('casos/f_carga_float.json');
    assert.equal(regraV16(JSON.parse(texto), { textoJson: texto })[0].mensagem,
        '"Carga horária" foi escrito com parte decimal (como 80.0); escreva o número inteiro (80).');
    assert.deepStrictEqual(regraV23(caso('p3_data_inexistente')), [{ regra: 'V23', nivel: 'aviso', caminho: 'aprovacao[1].data',
        mensagem: 'Aprovação (Coordenação): "Data da decisão": a data 31/02/2026 não existe.' }]);
    assert.deepStrictEqual(regraV16(caso('p3_data_inexistente')), []);
    // 5.1: sem marca configurada, a mensagem da espec, num item só.
    for (const nome of ['g_marca_apreencher', 'g2_marca_espacos']) {
        assert.deepStrictEqual(regraV16(caso(nome)).map((x) => [x.caminho, x.mensagem.split(':')[0]]), [['meta.marca', 'Configure a marca do cliente']]);
    }
    // Metade solta de par substituto: o gerar() do gerador para (código 2); a V16 impede o Word.
    assert.deepStrictEqual(regraV16(caso('pa_substituto_solto')), [{ regra: 'V16', nivel: 'erro', caminho: 'identificacao.uc',
        mensagem: '"Unidade Curricular" tem um caractere quebrado (metade de um par substituto, como \\ud800) que o Word não grava. '
            + 'Apague esse caractere e digite de novo.' }]);
    const definido = regraV24(caso('h_modelo_definido'), { tipoPlano: 'turma' });
    assert.equal(definido.length, 8);
    assert.equal(definido[0].mensagem, 'Plano da turma: "Instituição / unidade" está "Definido no plano da turma". Complete pelo '
        + 'cadastro da turma antes de aprovar.');
    assert.deepStrictEqual(regraV24(caso('h_modelo_definido'), { tipoPlano: 'modelo' }), []);
});

// ---------------------------------------------------------------- cada regra

test('[UC-PLANO-004] V16: esquema, inteiros escritos com ponto, JSON inválido e data que não existe', async () => {
    const { regraV16 } = await carregar();
    assert.deepStrictEqual(regraV16(minimo(), { textoJson: lerTexto('entrada/minimo.json') }), []);
    const p = minimo();
    p.identificacao.carga_horaria = '16';
    assert.deepStrictEqual(chaves(regraV16(p)), ['V16 identificacao.carga_horaria']);
    assert.match(regraV16(p)[0].mensagem, /^"Carga horária": /);
    const texto = lerTexto('entrada/minimo.json').replace('"carga_horaria": 16', '"carga_horaria": 16.0');
    assert.notEqual(texto, lerTexto('entrada/minimo.json'));
    assert.deepStrictEqual(chaves(regraV16(JSON.parse(texto), { textoJson: texto })), ['V16 identificacao.carga_horaria']);
    assert.deepStrictEqual(regraV16(minimo(), { textoJson: '{"meta": ' }), [
        { regra: 'V16', nivel: 'erro', mensagem: 'O arquivo não é um JSON válido.', caminho: '' }]);
    // A data que não existe é aviso da V23 (seção 6: a V16 é esquema e inteiros).
    const d = minimo();
    d.meta.data_versao = '29/02/2027'; // 2027 não é bissexto
    d.sas[0].aulas[0].data = '31/02/2027';
    assert.deepStrictEqual(regraV16(d), []);
    // Marca: sem os dois campos, um item só; a marca inteira faltando também.
    const m = minimo();
    delete m.meta.marca.nome_empresa;
    m.meta.marca.referencia_estrutural = 5;
    assert.deepStrictEqual(chaves(regraV16(m)), ['V16 meta.marca']);
    assert.match(regraV16(m)[0].mensagem, /^Configure a marca do cliente/);
    delete m.meta.marca;
    assert.deepStrictEqual(chaves(regraV16(m)), ['V16 meta.marca']);
    m.meta.marca = { ...minimo().meta.marca, cor_primaria: 'azul' }; // outro campo da marca: erro comum
    assert.deepStrictEqual(chaves(regraV16(m)), ['V16 meta.marca.cor_primaria']);
    // Metade solta de par substituto em qualquer texto, inclusive em lista; o par inteiro (emoji) vale.
    const s = minimo();
    s.sas[1].estrategia = 'Estudo \udc00de caso';
    s.referencias_basicas.push('Obra \ud83d\ude00.');
    s.metodologia.cenario.personagens = [{ nome: 'A\ud800', papel: 'x' }];
    assert.deepStrictEqual(chaves(regraV16(s)), ['V16 metodologia.cenario.personagens[0].nome', 'V16 sas[1].estrategia']);
    assert.match(regraV16(s)[0].mensagem, /^Personagem 1: "Nome do personagem" tem um caractere quebrado/);
    assert.ok(regraV16({}).length > 0 && regraV16({}).every((x) => x.nivel === 'erro'));
});

test('[UC-PLANO-004] V17: campos "Sim" com conteúdo real; a dica diz quem completa', async () => {
    const { regraV17 } = await carregar();
    assert.deepStrictEqual(regraV17(minimo()), []); // oferta "A preencher" é "Pend."
    assert.deepStrictEqual(regraV17(lpv()), []); // linha pendente dentro de "linhas" (registro) não conta
    const p = minimo();
    p.objetivo_uc = 'A preencher';
    p.sas[1].titulo = '  ';
    p.recursos_acessibilidade.recursos = ['Projetor.', 'A preencher'];
    p.recursos_acessibilidade.acessibilidade = ['A preencher'];
    p.orientacoes_execucao = [];
    p.metodologia.progressao = 'Definido no plano da turma';
    delete p.diagnostico_turma.perfil_esperado;
    const itens = regraV17(p, { tipoPlano: 'modelo' });
    assert.ok(itens.every((x) => x.nivel === 'erro_enviar'));
    const porCaminho = Object.fromEntries(itens.map((x) => [x.caminho, x.mensagem]));
    assert.deepStrictEqual(Object.keys(porCaminho).sort(), ['diagnostico_turma.perfil_esperado', 'metodologia.progressao', 'objetivo_uc',
        'orientacoes_execucao', 'recursos_acessibilidade.acessibilidade', 'recursos_acessibilidade.recursos[1]', 'sas[1].titulo']);
    assert.equal(porCaminho.objetivo_uc, '"Objetivo oficial da UC" está "A preencher". Vem do cadastro da UC: peça ao '
        + 'administrador para completar.');
    assert.equal(porCaminho['sas[1].titulo'], 'SA02: "Título" está vazio. Preencha antes de enviar para validação.');
    assert.equal(porCaminho['recursos_acessibilidade.recursos[1]'], 'O item 2 de "Recursos previstos" está "A preencher". '
        + 'Preencha antes de enviar para validação.');
    assert.match(porCaminho['recursos_acessibilidade.acessibilidade'], /^"Acessibilidade e desenho universal" está "A preencher"\./);
    assert.match(porCaminho.orientacoes_execucao, /^"Orientações de execução" está vazio\./);
    assert.match(porCaminho['metodologia.progressao'], /está "Definido no plano da turma"\./);
    assert.match(porCaminho['diagnostico_turma.perfil_esperado'], /não foi preenchido\./);
    // 3.3: no plano-modelo a modalidade é do docente; no da turma, vem da turma.
    const m = minimo();
    m.identificacao.modalidade = 'A preencher';
    assert.match(regraV17(m, { tipoPlano: 'modelo' })[0].mensagem, /Preencha antes de enviar para validação\.$/);
    assert.match(regraV17(m, { tipoPlano: 'turma' })[0].mensagem, /Vem do cadastro da turma\.$/);
    // Inteiros, seleções de IDs e CALCULADO não entram (a V16 e o recálculo cuidam).
    const s = minimo();
    s.sas[0].capacidades = [];
    s.arquitetura[0].titulo = 'A preencher';
    assert.deepStrictEqual(regraV17(s), []);
});

test('[UC-PLANO-004] V18: carga divisível pelas horas por encontro, em toda etapa (a 9, Revisão, inclusive)', async () => {
    const { regraV18 } = await carregar();
    assert.deepStrictEqual(regraV18(minimo()), []); // 16 / 4
    const p = minimo();
    p.identificacao.carga_horaria = 18;
    assert.deepStrictEqual(regraV18(p), [{ regra: 'V18', nivel: 'erro', caminho: 'identificacao.horas_por_encontro',
        mensagem: 'A carga horária (18 h) não é divisível por 4 h por encontro: sobram 2 h. Horas por encontro que dividem a carga: '
            + '1, 2, 3, 6, 9.' }]);
    for (const etapa of [1, 5, 9]) assert.deepStrictEqual(regraV18(p, { etapa }), regraV18(p), `etapa ${etapa}`);
    p.identificacao.carga_horaria = '18'; // não é inteiro: é da V16
    assert.deepStrictEqual(regraV18(p), []);
});

test('[UC-PLANO-004] V19: capacidade da SA presente num encontro e com critério', async () => {
    const { regraV19 } = await carregar();
    assert.deepStrictEqual(regraV19(minimo()), []);
    const p = minimo();
    p.sas[0].aulas[0].capacidades = ['CB01']; // CS01 só estava no encontro 1
    p.sas[1].capacidades.push('CB01');
    p.sas[1].aulas[0].capacidades.push('CB01');
    assert.deepStrictEqual(regraV19(p).map((x) => [x.caminho, x.mensagem]), [
        ['sas[0].capacidades[1]', 'SA01: CS01 não aparece em nenhum encontro da SA.'],
        ['sas[1].capacidades[2]', 'SA02: CB01 não tem critério de avaliação.'],
    ]);
    assert.ok(regraV19(p).every((x) => x.nivel === 'aviso'));
    p.sas[1].capacidades.push('CS02');
    assert.equal(regraV19(p).filter((x) => x.caminho === 'sas[1].capacidades[3]').length, 2);
});

test('[UC-PLANO-004] V20: resultado esperado com pelo menos um critério crítico', async () => {
    const { regraV20 } = await carregar();
    const p = minimo();
    assert.deepStrictEqual(regraV20(p), [{ regra: 'V20', nivel: 'aviso', caminho: 'sas[1].resultados_esperados[1]',
        mensagem: 'SA02: o resultado R2 não tem critério crítico.' }]);
    p.sas[1].criterios[1].tipo = 'critico';
    assert.deepStrictEqual(regraV20(p), []);
    p.sas[0].criterios[0].tipo = 'desejavel';
    assert.deepStrictEqual(chaves(regraV20(p)), ['V20 sas[0].resultados_esperados[0]']);
});

test('[UC-PLANO-004] V21: critério e instrumento usados em algum encontro da SA', async () => {
    const { regraV21 } = await carregar();
    assert.deepStrictEqual(regraV21(minimo()), []);
    const p = minimo();
    p.sas[0].aulas[0].criterios = [];
    p.sas[0].instrumentos.push({ ...p.sas[0].instrumentos[0], id: 'I2' });
    p.sas[1].aulas[0].criterios.push('SA01-C2'); // o uso em outra SA não conta
    assert.deepStrictEqual(regraV21(p).map((x) => [x.caminho, x.mensagem]), [
        ['sas[0].criterios[1]', 'SA01: o critério SA01-C2 não é usado em nenhum encontro.'],
        ['sas[0].instrumentos[1]', 'SA01: o instrumento I2 não é usado em nenhum encontro.'],
    ]);
});

test('[UC-PLANO-004] V22: tamanhos de referência, contados como o Word mostra', async () => {
    const { regraV22, CARACTERES_POR_LINHA_PROGRESSAO } = await carregar();
    const v22 = (mudar) => {
        const p = minimo();
        mudar(p);
        const antes = chaves(regraV22(minimo()));
        return regraV22(p).filter((x) => !antes.includes(`${x.regra} ${x.caminho}`) || x.caminho.includes('contextualizacao'));
    };
    const x = (n) => 'x'.repeat(n);
    // Atividade: blocos centrais até 66; abertura e fechamento até 45.
    assert.deepStrictEqual(v22((p) => { p.sas[0].aulas[0].sequencia[1].atividade = x(66); }).filter((i) => i.caminho.includes('sequencia')), []);
    assert.deepStrictEqual(v22((p) => { p.sas[0].aulas[0].sequencia[1].atividade = x(67); }).map((i) => i.mensagem).slice(-1),
        ['SA01, encontro 1, bloco 2: "Atividade do bloco" tem 67 caracteres; a referência é de até 66.']);
    assert.equal(v22((p) => { p.sas[0].aulas[0].sequencia[0].atividade = x(45); }).filter((i) => i.caminho.includes('sequencia')).length, 0);
    assert.equal(v22((p) => { p.sas[0].aulas[0].sequencia[2].atividade = x(46); }).filter((i) => i.caminho.includes('sequencia')).length, 1);
    // Os asteriscos da ênfase não aparecem no Word; acento conta como um caractere.
    assert.equal(v22((p) => { p.sas[0].titulo = `**${x(66)}ção**`; }).filter((i) => i.caminho === 'sas[0].titulo').length, 0);
    assert.equal(v22((p) => { p.sas[0].titulo = x(71); }).filter((i) => i.caminho === 'sas[0].titulo').length, 1);
    assert.deepStrictEqual(v22((p) => { p.sas[0].aulas[1].recursos = ['a', 'b', 'c', 'd', 'e']; }).map((i) => i.mensagem).slice(-1),
        ['SA01, encontro 2: "Recursos e ambientes" tem 5 itens; cabem até 4 na página paisagem.']);
    // Progressão: 2 linhas de cerca de 120 caracteres, menos o "Progressão: " da linha.
    const maxProgressao = 2 * CARACTERES_POR_LINHA_PROGRESSAO - 'Progressão: '.length;
    assert.equal(v22((p) => { p.metodologia.progressao = x(maxProgressao); }).length, 2);
    assert.deepStrictEqual(v22((p) => { p.metodologia.progressao = x(maxProgressao + 1); }).map((i) => i.mensagem)[0],
        `"Frase de progressão" tem ${maxProgressao + 1} caracteres; cabem cerca de ${maxProgressao} (2 linhas no Word).`);
    // Contextualização: soma dos 6 subcampos; com um pendente, só o máximo vale.
    const ctx = (mudar) => v22(mudar).filter((i) => i.caminho === 'sas[0].contextualizacao').map((i) => i.mensagem);
    assert.deepStrictEqual(ctx(() => {}), ['SA01: "Contextualização" soma 55 palavras; a referência é de 95 a 155.']);
    assert.deepStrictEqual(ctx((p) => { p.sas[0].contextualizacao.cenario = 'A preencher'; }), []);
    assert.deepStrictEqual(ctx((p) => { p.sas[0].contextualizacao.cenario = 'A preencher'; p.sas[0].contextualizacao.problema = 'pa '.repeat(160); }),
        ['SA01: "Contextualização" soma 190 palavras; a referência é de até 155.']); // 55 - 13 (cenário) - 12 (problema) + 160
    // Campo pendente é da V17, não da V22.
    assert.deepStrictEqual(v22((p) => { p.sas[0].desafio = 'A preencher'; }).filter((i) => i.caminho === 'sas[0].desafio'), []);
    assert.ok(regraV22(lpv()).every((i) => i.nivel === 'aviso'));
});

test('[UC-PLANO-004] V23: datas que existem em todo plano; no da turma, crescem, ficam no período e cabem no dia', async () => {
    const { regraV23 } = await carregar();
    assert.deepStrictEqual(regraV23(turma(), CTX_TURMA), []);
    assert.deepStrictEqual(regraV23(minimo(), CTX_TURMA), []); // "A preencher" é da V24
    // Data que não existe: aviso em qualquer tipo de plano e em todos os campos de data.
    const p = turma();
    aula(p, 2).data = '31/02/2027';
    p.meta.data_versao = '29/02/2027'; // 2027 não é bissexto
    p.historico_versoes[0].data = '29/02/2028'; // 2028 é
    const inexistentes = [['meta.data_versao', '"Data da versão": a data 29/02/2027 não existe.'],
        ['sas[0].aulas[1].data', 'SA01, encontro 2: "Data": a data 31/02/2027 não existe.']];
    for (const tipoPlano of ['modelo', undefined, 'turma']) {
        assert.deepStrictEqual(regraV23(p, { ...CTX_TURMA, tipoPlano }).map((x) => [x.caminho, x.mensagem]), inexistentes, String(tipoPlano));
    }
    const o = turma();
    aula(o, 3).data = '05/03/2027';
    aula(o, 4).data = '01/04/2027';
    o.identificacao.periodo = '01/03/2027 a 01/04/2027'; // o do plano acompanha as datas
    assert.deepStrictEqual(regraV23(o, { ...CTX_TURMA, periodo: { inicio: '01/03/2027', fim: '31/03/2027' } }).map((x) => x.mensagem), [
        'Encontro 3: a data 05/03/2027 vem antes da data do encontro anterior (08/03/2027); as datas seguem a ordem dos encontros.',
        'Encontro 4: a data 01/04/2027 está fora do período da turma (01/03/2027 a 31/03/2027).',
    ]);
    assert.deepStrictEqual(regraV23(o, { tipoPlano: 'turma' }).length, 1); // sem período, só a ordem
    // O período inclui o primeiro e o último dia.
    const u = turma();
    aula(u, 1).data = '01/03/2027';
    aula(u, 4).data = '31/03/2027';
    u.identificacao.periodo = '01/03/2027 a 31/03/2027';
    assert.deepStrictEqual(regraV23(u, CTX_TURMA), []);
    // Dois encontros de 4 h no mesmo dia: só cabem num dia de 8 h.
    const d = turma();
    aula(d, 2).data = '01/03/2027';
    const msg = 'Encontro 2: no dia 01/03/2027 os encontros somam 8 h; o dia tem 4 h de aula.';
    assert.deepStrictEqual(regraV23(d, CTX_TURMA).map((x) => x.mensagem), [msg]);
    assert.deepStrictEqual(regraV23(d, { ...CTX_TURMA, limiteHorasPorDia: 8 }), []);
    assert.deepStrictEqual(regraV23(d, { ...CTX_TURMA, limiteHorasPorDia: { '2027-03-01': 4 } }).map((x) => x.mensagem), [msg]);
    assert.deepStrictEqual(regraV23(d, { ...CTX_TURMA, limiteHorasPorDia: (data) => (data === '01/03/2027' ? 4 : 8) }).length, 1);
    assert.ok(regraV23(d, CTX_TURMA).every((x) => x.nivel === 'aviso'));
    // Três encontros no mesmo dia: um aviso só, no encontro que passa do limite.
    aula(d, 3).data = '01/03/2027';
    assert.deepStrictEqual(regraV23(d, CTX_TURMA).map((x) => x.mensagem), [msg]);
    assert.deepStrictEqual(regraV23(d, { ...CTX_TURMA, limiteHorasPorDia: 8 }).map((x) => x.mensagem),
        ['Encontro 3: no dia 01/03/2027 os encontros somam 12 h; o dia tem 8 h de aula.']);
    // Período do plano (calculado: 1º e último encontro, 5.2) que não bate com as datas.
    const per = turma();
    aula(per, 4).data = '29/03/2027';
    assert.deepStrictEqual(regraV23(per, CTX_TURMA).map((x) => [x.caminho, x.mensagem]), [['identificacao.periodo',
        '"Período" diz 01/03/2027 a 22/03/2027, mas os encontros vão de 01/03/2027 a 29/03/2027 (do 1º ao último encontro); '
            + 'recalcule o período.']]);
    per.identificacao.periodo = '01/03/2027 a 29/03/2027';
    assert.deepStrictEqual(regraV23(per, CTX_TURMA), []);
    per.identificacao.periodo = 'A preencher'; // pendente é da V24
    assert.deepStrictEqual(regraV23(per, CTX_TURMA), []);
});

test('[UC-PLANO-004] V24: oferta e datas preenchidas para aprovar o plano da turma', async () => {
    const { regraV24 } = await carregar();
    assert.deepStrictEqual(regraV24(turma(), CTX_TURMA), []);
    assert.deepStrictEqual(regraV24(minimo(), { tipoPlano: 'modelo' }), []);
    assert.deepStrictEqual(chaves(regraV24(minimo(), { tipoPlano: 'turma' })), ['identificacao.instituicao_unidade',
        'identificacao.periodo', 'identificacao.turma', 'identificacao.turno', 'identificacao.num_alunos', 'identificacao.docente',
        'sas[0].aulas[0].data'].map((c) => `V24 ${c}`));
    const p = turma();
    aula(p, 1).data = 'A preencher';
    aula(p, 2).data = 'Definida no plano da turma';
    aula(p, 4).data = 'A preencher';
    p.identificacao.docente = 'Definido no plano da turma';
    assert.deepStrictEqual(regraV24(p, { tipoPlano: 'turma' }).map((x) => [x.nivel, x.caminho, x.mensagem]), [
        ['erro_aprovar', 'identificacao.docente', 'Plano da turma: "Docente" está "Definido no plano da turma". Complete pelo cadastro da turma antes de aprovar.'],
        ['erro_aprovar', 'sas[0].aulas[0].data', 'Plano da turma: encontros sem data: 1, 2, 4. Preencha as datas pelo calendário da turma (ou à mão) antes de aprovar.'],
    ]);
});

test('[UC-PLANO-004] V25: UC com Capacidades Técnicas bloqueia o Word', async () => {
    const { regraV25 } = await carregar();
    assert.deepStrictEqual(regraV25(minimo()), []);
    assert.deepStrictEqual(regraV25(minimo(), { ementa: { tipoCapacidades: 'Básicas' } }), []);
    const porTipo = regraV25(minimo(), { ementa: { tipoCapacidades: 'Técnicas' } });
    assert.deepStrictEqual(chaves(porTipo), ['V25 capacidades_basicas']);
    assert.match(porTipo[0].mensagem, /^Esta UC tem Capacidades Técnicas, que o gerador/);
    assert.match(regraV25(minimo(), { ementa: { capacidades: [{ id: 'CT02' }] } })[0].mensagem, /Técnicas \(CT02\)/);
    const p = minimo();
    p.sas[1].aulas[1].capacidades.push('CT03');
    assert.deepStrictEqual(chaves(regraV25(p)), ['V25 sas[1].aulas[1].capacidades[2]']);
    assert.equal(regraV25(p)[0].nivel, 'erro');
    assert.equal(regraV25({ ...minimo(), tipo_capacidades: 'tecnicas' }).length, 1);
    // "Técnica" no singular também (sem acento e sem maiúscula); CT na lista da SA.
    assert.equal(regraV25(minimo(), { ementa: { tipoCapacidades: 'Técnica' } }).length, 1);
    const sa = minimo();
    sa.sas[0].capacidades.push('CT01');
    assert.deepStrictEqual(chaves(regraV25(sa)), [`V25 sas[0].capacidades[${sa.sas[0].capacidades.length - 1}]`]);
    // Sem ementa no contexto, o módulo da UC (as Capacidades Técnicas são as do Módulo Específico).
    const modulo = minimo();
    modulo.identificacao.modulo = 'Módulo ESPECIFICO - Função 3';
    assert.deepStrictEqual(regraV25(modulo).map((x) => [x.caminho, x.mensagem.split(',')[0]]),
        [['identificacao.modulo', 'Esta UC tem Capacidades Técnicas (Módulo Específico)']]);
    modulo.identificacao.modulo = 'Módulo Introdutório - Específicos de base'; // a palavra tem de ser "específico"
    assert.deepStrictEqual(regraV25(modulo), []);
});

test('[UC-PLANO-004] V26: asterisco solto sairia visível no Word', async () => {
    const { regraV26 } = await carregar();
    assert.deepStrictEqual(regraV26(minimo()), []);
    const p = minimo();
    p.sas[0].desafio = 'Montar a **tabela** de *pedidos* com ***prioridade***.';
    assert.deepStrictEqual(regraV26(p), []);
    p.sas[0].desafio = 'Calcular preco * qtd.';
    p.sas[1].recuperacao = 'Refazer* a tabela.';
    assert.deepStrictEqual(chaves(regraV26(p)), ['V26 sas[0].desafio', 'V26 sas[1].recuperacao']);
    assert.match(regraV26(p)[0].mensagem, /use ∗\.$/);
});

test('[UC-PLANO-004] V27: textos que citam IDs mudados pela renumeração (com as operações da 5.14)', async () => {
    const { regraV27, O } = await carregar();
    const p = minimo();
    p.sas[0].desafio = 'Organizar os pedidos; o R1 vira a base da SA02, nos encontros E3 e E4.';
    assert.deepStrictEqual(regraV27(p), []); // sem mapaIds (nenhuma renumeração), nada
    const r = O.reordenarSas(p, { ordem: ['SA02', 'SA01'] });
    // A SA01 virou SA02: o desafio cita a SA02 e os encontros dela, que mudaram. O R1 é o da própria
    // SA, que não mudou. A descrição do instrumento da antiga SA01 cita "SA01".
    assert.deepStrictEqual(regraV27(r.plano, { mapaIds: r.mapaIds }).map((x) => [x.caminho, x.mensagem]), [
        ['sas[1].desafio', 'SA02: "Desafio" cita IDs que mudaram depois da renumeração: SA02 (agora SA01), E3 (agora E1), E4 (agora E2). Revise o texto.'],
        ['sas[1].instrumentos[0].descricao', 'SA02, I1: "Descrição do instrumento" cita IDs que mudaram depois da renumeração: SA01 (agora SA02). Revise o texto.'],
    ]);
    const e = O.excluirResultado(minimo(), { sa: 'SA02', id: 'R1' });
    e.plano.sas[1].recuperacao = 'Refazer o R2 e o R1.';
    e.plano.sas[0].recuperacao = 'Refazer o R1 e o R2.'; // R1 e R2 da SA01: não mudaram
    e.plano.orientacoes_execucao = ['Ver o R2 antes do fechamento.'];
    assert.deepStrictEqual(regraV27(e.plano, { mapaIds: e.mapaIds }).map((x) => [x.caminho, x.mensagem]), [
        ['sas[1].recuperacao', 'SA02: "Recuperação da SA" cita IDs que mudaram depois da renumeração: R2 (agora R1), R1 (excluído). Revise o texto.'],
        ['orientacoes_execucao[0]', 'O item 1 de "Orientações de execução" cita IDs que mudaram depois da renumeração: R2 da SA02 (agora R1 da SA02). Revise o texto.'],
    ]);
    // ID dentro de outra palavra, critério que não mudou e histórico de versões não contam.
    const b = minimo();
    b.sas[0].desafio = 'Códigos ESA01, SA012, E10 e SA01-C1 ficam.';
    b.historico_versoes[0].descricao = 'Versão com a SA01 e o E1.';
    b.sas[1].produto_principal = 'Planilha do E1.';
    // A descrição do I1 cita "SA01" de verdade ("Checklist dos critérios da SA01.").
    assert.deepStrictEqual(chaves(regraV27(b, { mapaIds: { SA01: 'SA02', E1: null } })),
        ['V27 sas[1].produto_principal', 'V27 sas[0].instrumentos[0].descricao']);
});

test('[UC-PLANO-004] V28: SA com capacidade e nenhum dos conhecimentos relacionados a ela', async () => {
    const { regraV28 } = await carregar();
    assert.deepStrictEqual(regraV28(minimo()), []); // sem conhecimentos_relacionados
    assert.deepStrictEqual(regraV28(lpv()), []);
    const ementa = (rel) => ({ ementa: { capacidades: Object.entries(rel).map(([id, ks]) => ({ id, conhecimentos_relacionados: ks })) } });
    assert.deepStrictEqual(regraV28(minimo(), ementa({ CB01: ['K2'] })), [{ regra: 'V28', nivel: 'aviso', caminho: 'sas[0].capacidades[0]',
        mensagem: 'SA01: tem CB01, mas nenhum dos conhecimentos relacionados a ela na ementa (K2).' }]);
    // A SA01 tem K1 (acima de K1.2.1); a SA02 tem K1.2 (abaixo de K1).
    assert.deepStrictEqual(regraV28(minimo(), ementa({ CB01: ['K1.2.1'], CB02: ['K1'] })), []);
    assert.deepStrictEqual(regraV28(minimo(), ementa({ CB01: [] })), []);
    // Sem cadastro no contexto, vale a cópia no plano.
    const p = minimo();
    p.capacidades_basicas[1].conhecimentos_relacionados = ['K1.1'];
    assert.deepStrictEqual(chaves(regraV28(p)), ['V28 sas[1].capacidades[0]']);
    assert.deepStrictEqual(regraV28(p, ementa({ CB02: ['K2'] })), []); // o cadastro manda
});

test('[UC-PLANO-004] linhasPendentes: linha "A preencher" dentro de um campo "linhas" (5.10), fora da contagem do gerador', async () => {
    const { linhasPendentes } = await carregar();
    // No LPV, a 3ª linha do registro ("A preencher conforme norma do cliente: forma de lançamento...").
    assert.deepStrictEqual(linhasPendentes(lpv()), [{ regra: 'V14', nivel: 'pendencia', caminho: 'avaliacao.registro', linha: 3,
        mensagem: '"Registro do desempenho", linha 3: começa com "A preencher" e sai em amarelo no Word, mas fica fora da '
            + 'contagem do gerador. Complete antes de aprovar.' }]);
    const p = minimo();
    p.avaliacao.concepcao = 'Avaliação contínua.\n\n  a preencher: pesos\nFeedback.';
    p.avaliacao.recuperacao_continua = 'A preencher\nsegunda linha'; // o campo inteiro é pendente: V14 do gerador
    assert.deepStrictEqual(linhasPendentes(p).map((x) => [x.caminho, x.linha]), [['avaliacao.concepcao', 2]]);
    for (const ruim of [null, {}, { avaliacao: { registro: ['A preencher'] } }]) assert.deepStrictEqual(linhasPendentes(ruim), []);
});

// ---------------------------------------------------------------- conjunto

test('[UC-PLANO-004] conferirRegrasIclass: ordem V16 a V28, formato dos itens e plano estragado sem exceção', async () => {
    const { conferirRegrasIclass, REGRAS, NIVEIS } = await carregar();
    assert.deepStrictEqual(Object.keys(REGRAS), ['V16', 'V17', 'V18', 'V19', 'V20', 'V21', 'V22', 'V23', 'V24', 'V25', 'V26', 'V27', 'V28']);
    const p = minimo();
    p.identificacao.carga_horaria = 18;
    p.objetivo_uc = 'A preencher';
    p.meta.data_versao = '31/02/2027';
    p.identificacao.uc = 'UC \ud800';
    const itens = conferirRegrasIclass(p, { tipoPlano: 'turma', ementa: { tipoCapacidades: 'tecnicas' } });
    const ordem = itens.map((x) => Number(x.regra.slice(1)));
    assert.deepStrictEqual(ordem, [...ordem].sort((a, b) => a - b));
    assert.deepStrictEqual([...new Set(itens.map((x) => x.regra))], ['V16', 'V17', 'V18', 'V20', 'V22', 'V23', 'V24', 'V25']);
    for (const x of itens) {
        assert.deepStrictEqual(Object.keys(x), ['regra', 'nivel', 'mensagem', 'caminho']);
        assert.ok(NIVEIS.includes(x.nivel) && typeof x.mensagem === 'string' && typeof x.caminho === 'string');
    }
    const contextos = [undefined, null, {}, CTX_TURMA, { mapaIds: { SA01: 'SA02', 'SA01/R1': null }, ementa: { capacidades: [{ id: 'CB01', conhecimentos_relacionados: ['K9'] }] } }];
    const planos = [null, undefined, {}, [], 'x', { sas: 'x' }, { sas: [null, 1, { aulas: [null, { data: '31/02/2027' }] }] },
        { identificacao: null, conhecimentos: [{ id: 'K1', filhos: [{ id: 'K1' }] }], sas: [{ id: 'SA01', capacidades: ['CB01'], conhecimentos: ['K1.1'] }] }];
    for (const plano of planos) {
        for (const contexto of contextos) {
            const r = conferirRegrasIclass(plano, contexto);
            assert.ok(Array.isArray(r) && r.some((x) => x.regra === 'V16'), JSON.stringify(plano));
        }
    }
});

test('[UC-PLANO-004] bloqueiosDe: o que cada ação exige (seção 6), com itens das regras e do gerador', async () => {
    const { bloqueiosDe, BLOQUEIOS, conferirRegrasIclass } = await carregar();
    assert.deepStrictEqual(Object.keys(BLOQUEIOS), ['gerarWord', 'enviar', 'aprovar']);
    const itens = [
        ...conferirRegrasIclass(lerPlano('casos/e_CT01.json'), { tipoPlano: 'turma' }),
        { regra: 'V17', nivel: 'erro_enviar', mensagem: '', caminho: 'objetivo_uc' },
        { regra: 'V01', tipo: 'erro', mensagem: '' }, { regra: 'V13', tipo: 'aviso', mensagem: '' },
        { regra: 'V05', tipo: 'aviso', mensagem: '' },
    ];
    // No e_CT01 o esquema também recusa os IDs CT (V16).
    const regras = (acao) => [...new Set(bloqueiosDe(acao, itens).map((x) => x.regra))].sort();
    assert.deepStrictEqual(regras('gerarWord'), ['V16', 'V25']);
    assert.deepStrictEqual(regras('enviar'), ['V01', 'V16', 'V17', 'V25']);
    assert.deepStrictEqual(regras('aprovar'), ['V01', 'V16', 'V17', 'V24', 'V25']);
    assert.deepStrictEqual(bloqueiosDe('enviar', conferirRegrasIclass(minimo(), { tipoPlano: 'modelo' })), []);
    assert.deepStrictEqual(bloqueiosDe('enviar', null), []);
    assert.throws(() => bloqueiosDe('publicar', itens), RangeError);
});

test('[UC-PLANO-004] regrasIclass.mjs fica puro e genérico (também num checkout com CRLF)', () => {
    const lido = fs.readFileSync(path.join(MOTOR, 'regrasIclass.mjs'), 'utf8');
    // Git for Windows (core.autocrlf=true) entrega o arquivo com CRLF: a guarda vale nos dois.
    for (const fonte of [lido, lido.replace(/\r?\n/g, '\r\n')]) {
        for (const proibido of [/\brequire\(/, /\bprocess\./, /\bfrom 'node:|\bfrom '(fs|path)'/, /Date\.now|new Date\(\)/, /Math\.random/,
            /SENAI|MSEP|Learn4Us/i, /Object\.groupBy|\.union\(|\.intersection\(|\.difference\(|\.isSubsetOf\(|Iterator\./]) {
            assert.doesNotMatch(fonte, proibido);
        }
        const linhas = fonte.split(/\r?\n/);
        const imports = linhas.filter((l) => /^import\b/.test(l));
        assert.ok(imports.length > 0 && imports.every((l) => / from '\.\/[A-Za-z]+\.mjs';$/.test(l)), imports.join('\n'));
        assert.ok(linhas.length < 800); // limite de arquivo novo do repositório
    }
});
