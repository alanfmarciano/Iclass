// Catálogo de campos do Plano de Ensino (backend/utils/planoEnsino/catalogo.mjs): as tabelas da
// seção 5 da especificação em forma de dado, base das regras V17, V22, V24 e V27. O teste amarra
// o catálogo ao esquema (esquemaPlano.mjs): todo caminho do catálogo existe no esquema, todo
// campo-folha do esquema está no catálogo (ou numa exceção com motivo), a origem bate com a
// anotação x-origem, o tipo com o "type" e a coluna Obrig. com o "required". O motor é ESM e
// entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = (arquivo) => import(pathToFileURL(path.join(MOTOR, arquivo)).href);
const lerJson = (relativo) => JSON.parse(fs.readFileSync(path.join(FIXTURES, relativo), 'utf8'));
const MINIMO = lerJson('entrada/minimo.json');

async function modulos() {
    const catalogo = await carregar('catalogo.mjs');
    const esquema = (await carregar('esquemaPlano.mjs')).default;
    return { ...catalogo, esquema };
}

// Folhas do esquema que podem ficar fora do catálogo, com o motivo. Hoje nenhuma: a lista existe
// para quem acrescentar ao esquema um campo que a seção 5 ainda não descreve.
const EXCECOES = {};

// ---------------------------------------------------------------- leitura do esquema
// Um nó e os alvos dos seus $ref; a anotação mais próxima vale (o x-origem escrito ao lado do
// $ref vence o da definição). allOf, if e then só restringem campos que já existem: não entram.
function cadeia(esquema, no) {
    const out = [];
    const vistos = new Set();
    let n = no;
    while (n && typeof n === 'object') {
        out.push(n);
        if (!n.$ref || vistos.has(n.$ref)) break;
        vistos.add(n.$ref);
        n = n.$ref.slice(2).split('/').reduce((x, k) => x[k], esquema);
    }
    return out;
}
const primeiro = (c, chave) => c.find((n) => n[chave] !== undefined)?.[chave];

// Todas as folhas: [{ caminho, origem, no }]. Lista de objetos entra com "[]"; a árvore de
// conhecimentos (o $ref que volta para si) para em "conhecimentos[].filhos".
function folhasDoEsquema(esquema) {
    const out = [];
    const visitar = (no, caminho, herdada, pilha) => {
        const c = cadeia(esquema, no);
        const origem = primeiro(c, 'x-origem') ?? herdada;
        const refs = c.filter((n) => n.$ref).map((n) => n.$ref);
        const propriedades = primeiro(c, 'properties');
        if (propriedades) {
            for (const [k, sub] of Object.entries(propriedades)) visitar(sub, caminho ? `${caminho}.${k}` : k, origem, [...pilha, ...refs]);
            return;
        }
        const itens = primeiro(c, 'items');
        if (itens) {
            const ci = cadeia(esquema, itens);
            if (ci.some((n) => n.$ref && [...pilha, ...refs].includes(n.$ref))) {
                out.push({ caminho, origem, no });
                return;
            }
            if (primeiro(ci, 'properties')) {
                visitar(itens, `${caminho}[]`, origem, [...pilha, ...refs]);
                return;
            }
        }
        out.push({ caminho, origem, no });
    };
    visitar(esquema, '', undefined, []);
    return out;
}

// O nó do esquema de um caminho do catálogo ('sas[].aulas[].foco'), com a origem herdada e o
// "required" do objeto onde a chave está. undefined se o caminho não existe.
function noDoCaminho(esquema, caminho) {
    let no = esquema;
    let origem;
    let obrigatoria = false;
    for (const trecho of caminho.split('.')) {
        const emLista = trecho.endsWith('[]');
        const chave = emLista ? trecho.slice(0, -2) : trecho;
        const c = cadeia(esquema, no);
        origem = primeiro(c, 'x-origem') ?? origem;
        const propriedades = primeiro(c, 'properties');
        if (!propriedades || !propriedades[chave]) return undefined;
        obrigatoria = (primeiro(c, 'required') ?? []).includes(chave);
        no = propriedades[chave];
        const cn = cadeia(esquema, no);
        origem = primeiro(cn, 'x-origem') ?? origem;
        if (emLista) {
            no = primeiro(cn, 'items');
            if (!no) return undefined;
            origem = primeiro(cadeia(esquema, no), 'x-origem') ?? origem;
        }
    }
    const c = cadeia(esquema, no);
    const tipos = [primeiro(c, 'type'), ...(primeiro(c, 'oneOf') ?? []).map((r) => primeiro(cadeia(esquema, r), 'type'))].flat().filter(Boolean);
    return { no, origem, obrigatoria, tipos };
}

// ---------------------------------------------------------------- testes

test('[UC-PLANO-004] catálogo: um campo por caminho, congelado, com os valores das tabelas da seção 5', async () => {
    const { CAMPOS, ORIGENS, CAMPOS_DA_TELA } = await modulos();
    assert.ok(CAMPOS.length > 140);
    assert.equal(new Set(CAMPOS.map((c) => c.caminho)).size, CAMPOS.length, 'caminho repetido');
    assert.ok(Object.isFrozen(CAMPOS) && CAMPOS.every(Object.isFrozen));
    const TIPOS = ['texto', 'texto longo', 'linhas', 'lista', 'inteiro', 'data', 'seleção', 'seleção múltipla',
        'seleção múltipla na árvore', 'tabela', 'árvore', 'blocos', 'arquivo', 'cor', 'lista de inteiros', 'grupo'];
    const SECOES = ['5.1', '5.2', '5.3', '5.4', '5.5', '5.6', '5.7', '5.8', '5.9', '5.10', '5.11', '5.12'];
    for (const c of CAMPOS) {
        assert.ok(c.rotulo && typeof c.rotulo === 'string', c.caminho);
        assert.ok(TIPOS.includes(c.tipo), `${c.caminho}: tipo ${c.tipo}`);
        assert.match(c.obrigatorio, /^(Sim|Pend\.|Não)( |$)/, c.caminho);
        assert.ok(ORIGENS.includes(c.origem), `${c.caminho}: origem ${c.origem}`);
        assert.ok(SECOES.includes(c.secao), c.caminho);
        assert.ok(!/\[\d/.test(c.caminho), c.caminho);
    }
    // Só a modalidade muda de origem no plano-modelo (seção 3.3).
    assert.deepEqual(CAMPOS.filter((c) => c.origemNoModelo).map((c) => [c.caminho, c.origemNoModelo]),
        [['identificacao.modalidade', 'DOCENTE']]);
    assert.deepEqual(CAMPOS_DA_TELA.map((c) => c.rotulo), ['Acréscimos ao conteúdo da ementa', 'Nº de encontros da SA', 'Assinatura']);
    // As 12 seções têm campos, na ordem da espec.
    assert.deepEqual([...new Set(CAMPOS.map((c) => c.secao))], SECOES);
});

test('[UC-PLANO-004] todo caminho do catálogo existe no esquema', async () => {
    const { CAMPOS, CAMPOS_DA_TELA, esquema } = await modulos();
    for (const c of CAMPOS) assert.ok(noDoCaminho(esquema, c.caminho), `${c.caminho} não existe no esquema`);
    // O destino dos campos só da tela também existe.
    for (const c of CAMPOS_DA_TELA) assert.ok(noDoCaminho(esquema, c.destino), c.destino);
});

test('[UC-PLANO-004] todo campo-folha do esquema está no catálogo (ou numa exceção com motivo)', async () => {
    const { CAMPOS, esquema } = await modulos();
    const noCatalogo = new Set(CAMPOS.map((c) => c.caminho));
    const folhas = folhasDoEsquema(esquema);
    assert.ok(folhas.length > 130);
    for (const { caminho } of folhas) {
        if (EXCECOES[caminho]) continue;
        assert.ok(noCatalogo.has(caminho), `${caminho} falta no catálogo`);
    }
    for (const [caminho, motivo] of Object.entries(EXCECOES)) {
        assert.ok(folhas.some((f) => f.caminho === caminho), `exceção ${caminho} não é folha do esquema`);
        assert.ok(motivo && motivo.length > 10, `exceção ${caminho} sem motivo`);
    }
    // O que sobra no catálogo são as listas, a árvore e o grupo da contextualização.
    const folhasSet = new Set(folhas.map((f) => f.caminho));
    const conteineres = CAMPOS.filter((c) => !folhasSet.has(c.caminho)).map((c) => c.caminho);
    assert.ok(conteineres.every((c) => c.endsWith('[]') || c === 'sas[].contextualizacao'), conteineres.join(', '));
});

test('[UC-PLANO-004] origem do catálogo = x-origem do esquema (herdada até um descendente declarar outra)', async () => {
    const { CAMPOS, esquema } = await modulos();
    for (const c of CAMPOS) assert.equal(noDoCaminho(esquema, c.caminho).origem, c.origem, c.caminho);
    for (const f of folhasDoEsquema(esquema)) assert.equal(CAMPOS.find((c) => c.caminho === f.caminho).origem, f.origem, f.caminho);
});

test('[UC-PLANO-004] tipo do catálogo combina com o "type" do esquema', async () => {
    const { CAMPOS, esquema } = await modulos();
    const TIPO_JSON = {
        texto: 'string', 'texto longo': 'string', linhas: 'string', data: 'string', seleção: 'string', cor: 'string',
        inteiro: 'integer', lista: 'array', 'seleção múltipla': 'array', 'seleção múltipla na árvore': 'array',
        tabela: 'array', árvore: 'array', blocos: 'array', 'lista de inteiros': 'array', grupo: 'object',
    };
    for (const c of CAMPOS) {
        const { tipos } = noDoCaminho(esquema, c.caminho);
        if (c.caminho.endsWith('[]')) continue; // item de lista de objetos: o tipo é o da lista
        if (c.tipo === 'arquivo') {
            assert.deepEqual(tipos, ['null', 'string'], c.caminho);
            continue;
        }
        assert.ok(tipos.includes(TIPO_JSON[c.tipo]), `${c.caminho}: ${c.tipo} x ${tipos}`);
    }
    // Quantidade de alunos aceita inteiro ou texto ("A preencher"), seção 5.2.
    assert.deepEqual(noDoCaminho(esquema, 'identificacao.num_alunos').tipos, ['integer', 'string']);
});

test('[UC-PLANO-004] coluna Obrig.: "Sim" e "Pend." são chaves obrigatórias no esquema; "Não", opcionais', async () => {
    const { CAMPOS, esquema } = await modulos();
    for (const c of CAMPOS) {
        const { obrigatoria } = noDoCaminho(esquema, c.caminho);
        if (c.obrigatorio.startsWith('Não se aplica')) {
            // Logotipo: a chave existe sempre, com null no JSON armazenado (5.1).
            assert.equal(c.caminho, 'meta.marca.logo_path');
            assert.equal(obrigatoria, true);
        } else if (c.obrigatorio.startsWith('Não')) {
            assert.equal(obrigatoria, false, `${c.caminho} é "Não" mas o esquema exige`);
        } else {
            assert.equal(obrigatoria, true, `${c.caminho} é "${c.obrigatorio}" mas o esquema não exige`);
        }
    }
    // Pend. só em texto, lista de textos, data e nos dois campos de OFERTA que aceitam texto (5.0),
    // e nos campos da aprovação, que ficam "" antes da decisão (5.12).
    const pend = CAMPOS.filter((c) => c.obrigatorio === 'Pend.');
    for (const c of pend) {
        const permitido = ['texto', 'texto longo', 'linhas', 'lista', 'data'].includes(c.tipo)
            || ['identificacao.turno', 'identificacao.num_alunos', 'aprovacao[].decisao'].includes(c.caminho);
        assert.ok(permitido, c.caminho);
    }
    assert.deepEqual(pend.map((c) => c.caminho), [
        'identificacao.instituicao_unidade', 'identificacao.periodicidade', 'identificacao.periodo', 'identificacao.turma',
        'identificacao.turno', 'identificacao.num_alunos', 'identificacao.docente', 'diagnostico_turma.ajustes_previstos',
        'sas[].aulas[].data', 'avaliacao.regra_institucional', 'aprovacao[].nome', 'aprovacao[].data',
        'aprovacao[].decisao', 'aprovacao[].ressalvas',
    ]);
    // Mínimos das listas (coluna Obrig. e esquema).
    const minimos = Object.fromEntries(CAMPOS.filter((c) => c.minimo).map((c) => [c.caminho, c.minimo]));
    assert.equal(minimos['avaliacao.niveis_desempenho[]'], 2);
    for (const [caminho, minimo] of Object.entries(minimos)) {
        const pai = noDoCaminho(esquema, caminho.slice(0, -2));
        assert.equal(primeiro(cadeia(esquema, pai.no), 'minItems'), minimo, caminho);
    }
});

test('[UC-PLANO-004] semPendente: seleções de IDs, inteiros, tabelas e blocos (5.0) não têm valor pendente', async () => {
    const { CAMPOS } = await modulos();
    const sem = new Set(CAMPOS.filter((c) => c.semPendente).map((c) => c.caminho));
    for (const caminho of ['sas[].capacidades', 'sas[].conhecimentos', 'sas[].aulas[].capacidades', 'sas[].aulas[].conhecimentos',
        'sas[].criterios[].resultado', 'sas[].criterios[].capacidade', 'sas[].aulas[].criterios', 'sas[].aulas[].instrumentos',
        'sas[].criterios[].tipo', 'identificacao.carga_horaria', 'identificacao.horas_por_encontro', 'sas[].criterios[]',
        'sas[].aulas[].sequencia[]', 'meta.status']) {
        assert.ok(sem.has(caminho), caminho);
    }
    for (const c of CAMPOS) if (c.tipo === 'inteiro' && c.caminho !== 'identificacao.num_alunos') assert.ok(c.semPendente, c.caminho);
    // As exceções da 5.0: turno e quantidade de alunos aceitam "A preencher".
    assert.ok(!sem.has('identificacao.turno') && !sem.has('identificacao.num_alunos'));
});

test('[UC-PLANO-004] tamanhos de referência da 5.0 (V22), mais o título (5.7) e os recursos do encontro (5.8)', async () => {
    const { CAMPOS } = await modulos();
    const tamanhos = Object.fromEntries(CAMPOS.filter((c) => c.tamanho).map((c) => [c.caminho, { ...c.tamanho }]));
    assert.deepEqual(tamanhos, {
        'metodologia.progressao': { maximo: 2, unidade: 'linhas' },
        'sas[].titulo': { maximo: 70, unidade: 'caracteres' },
        'sas[].produto_principal': { maximo: 200, unidade: 'caracteres' },
        'sas[].contextualizacao': { minimo: 95, maximo: 155, unidade: 'palavras' },
        'sas[].desafio': { minimo: 300, maximo: 600, unidade: 'caracteres' },
        'sas[].resultados_esperados[].texto': { minimo: 80, maximo: 230, unidade: 'caracteres' },
        'sas[].criterios[].criterio': { minimo: 60, maximo: 275, unidade: 'caracteres' },
        'sas[].recuperacao': { minimo: 380, maximo: 500, unidade: 'caracteres' },
        'sas[].aulas[].foco': { maximo: 50, unidade: 'caracteres' },
        'sas[].aulas[].sequencia[].atividade': { maximo: 66, maximoPontas: 45, unidade: 'caracteres' },
        'sas[].aulas[].recursos': { maximo: 4, unidade: 'itens' },
        'sas[].aulas[].evidencias': { maximo: 77, unidade: 'caracteres' },
        'sas[].aulas[].recuperacao': { maximo: 68, unidade: 'caracteres' },
    });
    assert.ok(CAMPOS.filter((c) => c.tamanho).every((c) => Object.isFrozen(c.tamanho)));
});

test('[UC-PLANO-004] normalizarCaminho e porCaminho: caminho concreto, lista, árvore e lista inteira', async () => {
    const { normalizarCaminho, porCaminho } = await modulos();
    assert.equal(normalizarCaminho('sas[3].aulas[12].sequencia[0].atividade'), 'sas[].aulas[].sequencia[].atividade');
    assert.equal(normalizarCaminho(['sas', 0, 'aulas', 2, 'foco']), 'sas[].aulas[].foco');
    assert.equal(normalizarCaminho('conhecimentos[1].filhos[0].filhos[2].texto'), 'conhecimentos[].texto');
    assert.equal(normalizarCaminho(['conhecimentos', 0, 'filhos', 1, 'filhos']), 'conhecimentos[].filhos');
    assert.equal(normalizarCaminho('conhecimentos[0].filhos[3]'), 'conhecimentos[]');
    assert.equal(normalizarCaminho(''), '');
    assert.equal(porCaminho('sas[1].aulas[0].foco').rotulo, 'Foco do encontro');
    assert.equal(porCaminho(['identificacao', 'turno']).origem, 'OFERTA');
    assert.equal(porCaminho('conhecimentos[0].filhos[1].filhos[0].id').caminho, 'conhecimentos[].id');
    assert.equal(porCaminho('sas[].criterios[].tipo').rotulo, 'Tipo');
    // A lista inteira, sem índice, é o campo "x[]".
    assert.equal(porCaminho('aprovacao').caminho, 'aprovacao[]');
    assert.equal(porCaminho('sas[0].aulas').caminho, 'sas[].aulas[]');
    assert.equal(porCaminho('sas[0].criterios[2]').caminho, 'sas[].criterios[]');
    // Item de lista de textos não é campo do catálogo; o campo é a lista.
    assert.equal(porCaminho('identificacao.ambientes[0]'), null);
    assert.equal(porCaminho('identificacao.ambientes').tipo, 'lista');
    for (const nada of ['nao.existe', 'sas[0].inventado', undefined, null]) assert.equal(porCaminho(nada), null);
});

test('[UC-PLANO-004] porOrigem e exigeConteudo', async () => {
    const { porOrigem, exigeConteudo, porCaminho } = await modulos();
    assert.deepEqual(porOrigem('OFERTA').map((c) => c.caminho), [
        'identificacao.instituicao_unidade', 'identificacao.periodicidade', 'identificacao.modalidade', 'identificacao.periodo',
        'identificacao.turma', 'identificacao.turno', 'identificacao.num_alunos', 'identificacao.docente',
    ]);
    assert.deepEqual(porOrigem('OFERTA+DOCENTE').map((c) => c.caminho), ['sas[].aulas[].data']);
    assert.deepEqual(porOrigem('OFERTA', { combinadas: true }).map((c) => c.caminho).slice(-1), ['sas[].aulas[].data']);
    assert.deepEqual(porOrigem('PLANO_DE_CURSO').map((c) => c.caminho),
        ['identificacao.curso', 'identificacao.eixo', 'identificacao.plano_de_curso_ref']);
    const clienteMaisDocente = porOrigem('CLIENTE', { combinadas: true });
    assert.ok(clienteMaisDocente.some((c) => c.origem === 'CLIENTE+DOCENTE') && clienteMaisDocente.some((c) => c.origem === 'CLIENTE'));
    assert.ok(!porOrigem('CLIENTE').some((c) => c.origem !== 'CLIENTE'));
    assert.deepEqual(porOrigem('INVENTADA'), []);
    assert.equal(exigeConteudo(porCaminho('sas[].desafio')), true);
    assert.equal(exigeConteudo(porCaminho('sas[].criterios[]')), true); // "Sim (1 ou mais)"
    assert.equal(exigeConteudo(porCaminho('identificacao.turma')), false); // Pend.
    assert.equal(exigeConteudo(porCaminho('metodologia.cenario.setores')), false); // Não
    assert.equal(exigeConteudo(porCaminho('metodologia.cenario.personagens[]')), false); // "Não (recomendado 2 a 4)"
    assert.equal(exigeConteudo(porCaminho('meta.marca.logo_path')), false);
    assert.equal(exigeConteudo(null), false);
});

test('[UC-PLANO-004] valoresDoCampo percorre as listas e a árvore na ordem do plano', async () => {
    const { valoresDoCampo } = await modulos();
    assert.deepEqual(valoresDoCampo(MINIMO, 'sas[].aulas[].foco').map((v) => v.caminho),
        ['sas[0].aulas[0].foco', 'sas[0].aulas[1].foco', 'sas[1].aulas[0].foco', 'sas[1].aulas[1].foco']);
    assert.equal(valoresDoCampo(MINIMO, 'sas[].aulas[].foco')[2].valor, 'Modelo de registro');
    // A árvore inteira, em profundidade, como a ordem da ArvoreK.
    assert.deepEqual(valoresDoCampo(MINIMO, 'conhecimentos[].id').map((v) => v.valor), ['K1', 'K1.1', 'K1.2', 'K1.2.1', 'K1.2.2', 'K2']);
    assert.equal(valoresDoCampo(MINIMO, 'conhecimentos[].id')[3].caminho, 'conhecimentos[0].filhos[1].filhos[0].id');
    // Lista de textos e lista de objetos: o valor é a lista.
    assert.deepEqual(valoresDoCampo(MINIMO, 'identificacao.ambientes'), [{ caminho: 'identificacao.ambientes', valor: ['Sala de aula', 'Laboratório de informática'] }]);
    assert.equal(valoresDoCampo(MINIMO, 'sas[].aulas[]').length, 2);
    // Chave ausente: o item existe, o campo vem undefined. Lista opcional ausente: nada.
    assert.deepEqual(valoresDoCampo(MINIMO, 'metodologia.cenario.setores'), [{ caminho: 'metodologia.cenario.setores', valor: undefined }]);
    assert.deepEqual(valoresDoCampo(MINIMO, 'avaliacao.momentos[].uso'), []);
    // Concreto ou do catálogo dá o mesmo; plano que não é objeto não tem valores.
    assert.deepEqual(valoresDoCampo(MINIMO, 'sas[1].titulo'), valoresDoCampo(MINIMO, 'sas[].titulo'));
    for (const nada of [null, 'x', [], { sas: 'x' }]) assert.deepEqual(valoresDoCampo(nada, 'sas[].titulo'), []);
});

test('[UC-PLANO-004] localDoCampo nomeia o lugar do campo para as mensagens', async () => {
    const { localDoCampo } = await modulos();
    assert.equal(localDoCampo(MINIMO, 'sas[1].aulas[0].sequencia[1].atividade'), 'SA02, encontro 3, bloco 2');
    assert.equal(localDoCampo(MINIMO, 'sas[0].criterios[1].criterio'), 'SA01-C2');
    assert.equal(localDoCampo(MINIMO, 'sas[1].resultados_esperados[1]'), 'SA02, R2');
    assert.equal(localDoCampo(MINIMO, 'sas[1].instrumentos[0].nome'), 'SA02, I1');
    assert.equal(localDoCampo(MINIMO, 'conhecimentos[0].filhos[1].filhos[0].texto'), 'K1.2.1');
    assert.equal(localDoCampo(MINIMO, 'aprovacao[1].ressalvas'), 'aprovação (Coordenação)');
    assert.equal(localDoCampo(MINIMO, 'historico_versoes[0].descricao'), 'histórico v0.1');
    assert.equal(localDoCampo(MINIMO, 'metodologia.cenario.personagens[0].nome'), 'personagem 1');
    assert.equal(localDoCampo(MINIMO, 'arquitetura[1].titulo'), 'arquitetura SA02');
    // Fora de lista de objetos, nada; lista de textos também não nomeia o item.
    assert.equal(localDoCampo(MINIMO, 'identificacao.turma'), '');
    assert.equal(localDoCampo(MINIMO, 'identificacao.ambientes[1]'), '');
    // Item que não existe ou sem id: pela posição.
    assert.equal(localDoCampo(MINIMO, 'sas[5].aulas[2].foco'), 'SA 6, encontro 3 da SA');
    assert.equal(localDoCampo({ sas: [{ criterios: [{}] }] }, 'sas[0].criterios[0].tipo'), 'SA 1, critério 1');
    assert.equal(localDoCampo(MINIMO, ''), '');
    assert.equal(localDoCampo(MINIMO, 'chave[estranha].x'), '');
});

test('[UC-PLANO-004] catalogo.mjs fica puro e genérico', () => {
    const fonte = fs.readFileSync(path.join(MOTOR, 'catalogo.mjs'), 'utf8');
    for (const proibido of [/\brequire\(/, /\bprocess\./, /\bimport\s*\(/, /Date\.now|new Date\(\)/, /Math\.random/,
        /SENAI|MSEP|Learn4Us/i, /Object\.groupBy|\.union\(|\.intersection\(|Iterator\./]) {
        assert.doesNotMatch(fonte, proibido);
    }
    // Só importa os utilitários do próprio motor (comum.mjs), nada de fora.
    const importacoes = [...fonte.matchAll(/^import\b.*?from\s+'([^']+)'/gms)].map(m => m[1]);
    assert.deepEqual(importacoes, ['./comum.mjs']);
    assert.ok(fonte.split('\n').length < 800); // limite de arquivo novo do repositório
});
