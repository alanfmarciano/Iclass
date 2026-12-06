// Motor do Plano de Ensino, importar e exportar (backend/utils/planoEnsino/importarExportar.mjs):
// seção 7.5 (importação), seção 8 (exportação), seção 5.0 (limpeza, vazio e pendente) e critério
// de aceite 11.1 da especificação. Os dois exemplos voltam iguais ao arquivo, byte a byte; os 62
// casos de test/fixtures/plano-ensino/casos/ são aceitos ou recusados pelo motivo certo, e os erros
// de esquema batem com os do jsonschema guardados em esperado/.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');
const ARQUIVO = path.join(MOTOR, 'importarExportar.mjs');

const url = nome => pathToFileURL(path.join(MOTOR, nome)).href;
const carregar = async () => ({
    ...(await import(pathToFileURL(ARQUIVO).href)),
    E: await import(url('esquema.mjs')),
    C: await import(url('calculos.mjs')),
    T: await import(url('texto.mjs')),
});
const ler = arquivo => fs.readFileSync(path.join(FIXTURES, arquivo), 'utf8');
const TEXTO_MINIMO = ler('entrada/minimo.json');
const TEXTO_LPV = ler('entrada/lpv.json');
const minimo = () => JSON.parse(TEXTO_MINIMO);
const lpv = () => JSON.parse(TEXTO_LPV);
const CASOS = fs.readdirSync(path.join(FIXTURES, 'casos')).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).sort();
const esperado = nome => JSON.parse(ler(`esperado/${nome}.json`));

// ['sas', 0, 'id'] -> "sas[0].id", o formato dos caminhos do motor.
const caminhoTexto = partes => partes.reduce((s, p) => (typeof p === 'number' ? `${s}[${p}]` : s ? `${s}.${p}` : p), '');
const codigos = lista => [...new Set(lista.map(e => e.codigo))];
const deErro = (r, codigo) => r.erros.filter(e => e.codigo === codigo);

function congelar(v) {
    if (v && typeof v === 'object') {
        Object.values(v).forEach(congelar);
        Object.freeze(v);
    }
    return v;
}

// Caminhos de todas as chaves, na ordem em que aparecem: compara a ordem das chaves.
function ordemDasChaves(v, prefixo = '', saida = []) {
    if (Array.isArray(v)) v.forEach((x, i) => ordemDasChaves(x, `${prefixo}[${i}]`, saida));
    else if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) {
            saida.push(`${prefixo}.${k}`);
            ordemDasChaves(v[k], `${prefixo}.${k}`, saida);
        }
    }
    return saida;
}

// Mesmo valor com as chaves de todo objeto em ordem invertida.
function inverterChaves(v) {
    if (Array.isArray(v)) return v.map(inverterChaves);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).reverse().map(k => [k, inverterChaves(v[k])]));
    return v;
}

// Plano aprovado válido no esquema (v1.0 e decisões de aprovação), a partir do mínimo.
function minimoAprovado() {
    const p = minimo();
    p.meta.status = 'Aprovado';
    p.meta.versao = 'v1.0';
    p.aprovacao[0] = { ...p.aprovacao[0], nome: 'Docente A', data: '01/12/2026', decisao: 'Validado', ressalvas: 'Sem ressalvas' };
    p.aprovacao[1] = { ...p.aprovacao[1], nome: 'Coordenação B', data: '02/12/2026', decisao: 'Aprovado', ressalvas: 'Sem ressalvas' };
    return p;
}

// Dados de EMENTA do próprio arquivo, no formato que o cadastro entrega (pedaço de plano).
function ementaDe(p) {
    const { modulo, uc, sigla, carga_horaria: cargaHoraria, ambientes } = p.identificacao;
    return JSON.parse(JSON.stringify({
        identificacao: { modulo, uc, sigla, carga_horaria: cargaHoraria, ambientes },
        objetivo_uc: p.objetivo_uc,
        capacidades_basicas: p.capacidades_basicas,
        capacidades_socioemocionais: p.capacidades_socioemocionais,
        conhecimentos: p.conhecimentos,
        recomendacoes_metodologicas_oficiais: p.recomendacoes_metodologicas_oficiais,
        referencias_basicas: p.referencias_basicas,
        referencias_complementares: p.referencias_complementares,
    }));
}

// Ementa do cadastro só com a sigla: a UC fica conferida (sem o aviso 'uc') e nenhum outro campo
// é comparado. Sem ementa no contexto, todo arquivo aceito ganha o aviso 'uc'.
const UC = sigla => ({ ementa: { identificacao: { sigla } } });
const ucDo = caso => UC(JSON.parse(ler(`casos/${caso}.json`).replace(/^\ufeff/, '')).identificacao.sigla);

// ---------------------------------------------------------------- critério de aceite 11.1

test('[UC-PLANO-006] aceite 11.1: importar e exportar o mínimo e o LPV devolve o mesmo texto, byte a byte', async () => {
    const { importarJson, exportarJson, prepararExportacao, E } = await carregar();
    for (const [nome, texto] of [['minimo', TEXTO_MINIMO], ['lpv', TEXTO_LPV]]) {
        for (const entrada of [texto, Buffer.from(texto, 'utf8'), new Uint8Array(Buffer.from(texto, 'utf8')).buffer]) {
            const r = importarJson(entrada, { ementa: ementaDe(JSON.parse(texto)) });
            assert.deepEqual(r.erros, [], nome);
            assert.deepEqual(r.avisos, [], nome);
            assert.deepEqual(r.divergencias, [], nome);
            assert.equal(r.atualizacao, null);
            assert.equal(r.bloqueado, false);
            assert.deepStrictEqual(r.plano, JSON.parse(texto));
            assert.equal(exportarJson(r.plano), texto, `${nome}: o texto exportado é o do arquivo`);
        }
        const r = importarJson(texto);
        const saida = prepararExportacao(r.plano);
        assert.equal(saida.texto, texto);
        assert.deepEqual(ordemDasChaves(saida.dados), ordemDasChaves(JSON.parse(texto)), 'mesma ordem de chaves');
        assert.deepEqual([saida.valido, saida.erros, saida.removidos], [true, [], []]);
        assert.equal(E.validarEsquema(JSON.parse(saida.texto)).valido, true);
        assert.deepEqual(E.verificarInteiros(saida.texto), []);
        assert.ok(!saida.texto.endsWith('\n'), 'os exemplos não terminam com quebra de linha');
    }
});

test('[UC-PLANO-006] exportar: a ordem das chaves é a do esquema e dos exemplos, não a do objeto recebido', async () => {
    const { exportarJson, prepararExportacao } = await carregar();
    assert.equal(exportarJson(inverterChaves(minimo())), TEXTO_MINIMO);
    assert.equal(exportarJson(inverterChaves(lpv())), TEXTO_LPV);

    // Plano montado na ordem do esquema: marca e avaliacao voltam para a ordem dos exemplos.
    const esquema = (await import(url('esquemaPlano.mjs'))).default;
    const p = lpv();
    const ordemMarca = Object.keys(esquema.$defs.marca.properties);
    p.meta.marca = Object.fromEntries(ordemMarca.filter(k => k in p.meta.marca).map(k => [k, p.meta.marca[k]]));
    const ordemAvaliacao = Object.keys(esquema.properties.avaliacao.properties);
    p.avaliacao = Object.fromEntries(ordemAvaliacao.filter(k => k in p.avaliacao).map(k => [k, p.avaliacao[k]]));
    assert.notEqual(JSON.stringify(p, null, 1), TEXTO_LPV, 'a ordem do esquema difere da do exemplo');
    const saida = prepararExportacao(p);
    assert.equal(saida.texto, TEXTO_LPV);
    assert.deepEqual(Object.keys(saida.dados.meta.marca), Object.keys(lpv().meta.marca));
    assert.equal(Object.keys(saida.dados.avaliacao).at(-1), 'momentos');
    // Fora essas duas, cada objeto segue a ordem do esquema.
    assert.deepEqual(Object.keys(saida.dados), Object.keys(esquema.properties));
    assert.deepEqual(Object.keys(saida.dados.sas[0]), Object.keys(esquema.$defs.sa.properties));
    assert.deepEqual(Object.keys(saida.dados.sas[0].aulas[0]), Object.keys(esquema.$defs.aula.properties));
});

// ---------------------------------------------------------------- exportação (seções 5.0 e 8)

test('[UC-PLANO-006] exportar: limpeza de texto da 5.0, prefixo do perfil, status, inteiros e logo_path', async () => {
    const { exportarJson, prepararExportacao, C, T } = await carregar();
    const p = minimo();
    p.objetivo_uc = 'Linha 1\r\nLinha 2\rLinha 3\u000bfim\u0007\u0000.';
    p.sas[0].titulo = 'Título\ncom quebra';
    p.arquitetura[0].titulo = 'Título\ncom quebra';
    p.identificacao.ambientes = ['Sala\r\nde aula', '', '  ', 'Laboratório\tde informática'];
    p.diagnostico_turma.perfil_esperado = 'Turma ingressante.';
    p.meta.status = ' em_validacao ';
    p.identificacao.carga_horaria = new T.NumeroDecimal(16);
    p.identificacao.horas_por_encontro = '4';
    p.meta.marca.logo_path = 'C:/interno/logo.png';
    const antes = JSON.parse(JSON.stringify(p));
    const saida = prepararExportacao(congelar(p));
    assert.deepEqual(JSON.parse(JSON.stringify(p)), antes, 'a entrada não muda');
    const d = saida.dados;
    assert.equal(d.objetivo_uc, 'Linha 1\nLinha 2\nLinha 3\nfim.');
    assert.equal(d.sas[0].titulo, 'Título com quebra');
    assert.equal(d.arquitetura[0].titulo, 'Título com quebra');
    assert.deepEqual(d.identificacao.ambientes, ['Sala de aula', 'Laboratório\tde informática']);
    assert.equal(d.diagnostico_turma.perfil_esperado, 'Perfil esperado: Turma ingressante.');
    assert.equal(d.meta.status, 'Em validação');
    assert.equal(d.identificacao.carga_horaria, 16);
    assert.equal(d.identificacao.horas_por_encontro, 4);
    assert.match(saida.texto, /\n {2}"carga_horaria": 16,\n {2}"encontros": 4,\n {2}"horas_por_encontro": 4,\n/);
    assert.equal(d.meta.marca.logo_path, null);
    assert.deepEqual(C.conferirCalculados(d), []);
    assert.deepEqual([saida.valido, saida.erros], [true, []]);
    assert.equal(exportarJson(p), saida.texto);
});

test('[UC-PLANO-006] exportar: prefixarPerfil (5.4) e normalizarStatus (7.2)', async () => {
    const { prefixarPerfil, normalizarStatus, STATUS, PREFIXO_PERFIL } = await carregar();
    const esquema = (await import(url('esquemaPlano.mjs'))).default;
    assert.equal(PREFIXO_PERFIL, 'Perfil esperado: ');
    const perfis = [
        ['Turma ingressante.', 'Perfil esperado: Turma ingressante.'],
        ['  Turma ingressante.', 'Perfil esperado: Turma ingressante.'],
        ['Perfil esperado: Turma.', 'Perfil esperado: Turma.'],
        ['Perfil esperado, a confirmar pelo docente: turma.', 'Perfil esperado, a confirmar pelo docente: turma.'],
        ['perfil esperado da turma: x', 'perfil esperado da turma: x'],
        // Pendente fica como está: com o prefixo, o gerador deixaria de contá-lo (V14).
        ['A preencher', 'A preencher'],
        ['a preencher após o diagnóstico', 'a preencher após o diagnóstico'],
        ['', ''],
        ['   ', '   '],
        [null, null],
    ];
    for (const [entrada, saida] of perfis) assert.equal(prefixarPerfil(entrada), saida, JSON.stringify(entrada));

    assert.deepEqual(STATUS, esquema.properties.meta.properties.status.enum);
    const status = [
        ['Rascunho', 'Rascunho'], ['rascunho', 'Rascunho'], [' RASCUNHO ', 'Rascunho'],
        ['Em validação', 'Em validação'], ['em validacao', 'Em validação'], ['EM_VALIDAÇÃO', 'Em validação'],
        ['devolvido para ajustes', 'Devolvido para ajustes'], ['Devolvido-para-ajustes', 'Devolvido para ajustes'],
        ['aprovado', 'Aprovado'], ['Rascunho para validação', 'Rascunho'],
        ['Arquivado', 'Arquivado'], ['', ''], [null, null], [3, 3],
    ];
    for (const [entrada, saida] of status) assert.equal(normalizarStatus(entrada), saida, JSON.stringify(entrada));
});

test('[UC-PLANO-006] exportar: vazio e pendente da 5.0 (chave opcional some, texto obrigatório vira "A preencher")', async () => {
    const { prepararExportacao, T } = await carregar();
    const p = minimo();
    // Opcionais sem conteúdo: a chave some.
    p.recomendacoes_metodologicas_oficiais = [];
    p.observacoes_fonte = ['', ' ', null];
    p.metodologia.cenario.setores = '  ';
    p.metodologia.cenario.personagens = [];
    p.capacidades_basicas[0].conhecimentos_relacionados = [];
    p.meta.marca.descricao_logo = '';
    // Texto obrigatório: "A preencher".
    p.diagnostico_turma.ajustes_previstos = '';
    p.identificacao.turma = null;
    delete p.identificacao.docente;
    p.sas[0].aulas[0].data = ' ';
    p.avaliacao.registro = '\n';
    p.identificacao.num_alunos = '';
    // Lista de textos obrigatória: ["A preencher"].
    p.diagnostico_turma.conhecimentos_previos = [];
    p.recursos_acessibilidade.recursos = ['', null, ' '];
    // Linhas de aprovação: "" antes da decisão (5.12).
    p.aprovacao[0].nome = null;
    delete p.aprovacao[0].ressalvas;
    const { dados, valido, erros } = prepararExportacao(p);
    for (const k of ['recomendacoes_metodologicas_oficiais', 'observacoes_fonte']) assert.ok(!(k in dados), k);
    assert.deepEqual(Object.keys(dados.metodologia.cenario), ['empresa', 'descricao']);
    assert.ok(!('conhecimentos_relacionados' in dados.capacidades_basicas[0]));
    assert.ok(!('descricao_logo' in dados.meta.marca));
    assert.equal(dados.diagnostico_turma.ajustes_previstos, 'A preencher');
    assert.equal(dados.identificacao.turma, 'A preencher');
    assert.equal(dados.identificacao.docente, 'A preencher');
    assert.deepEqual(Object.keys(dados.identificacao), Object.keys(minimo().identificacao), 'docente volta no lugar dele');
    assert.equal(dados.sas[0].aulas[0].data, 'A preencher');
    assert.equal(dados.avaliacao.registro, 'A preencher');
    assert.equal(dados.identificacao.num_alunos, 'A preencher');
    assert.deepEqual(dados.diagnostico_turma.conhecimentos_previos, ['A preencher']);
    assert.deepEqual(dados.recursos_acessibilidade.recursos, ['A preencher']);
    assert.deepEqual(dados.aprovacao[0], { etapa: 'Validação pedagógica', papel: 'Docente', nome: '', data: '', decisao: '', ressalvas: '' });
    assert.deepEqual([valido, erros], [true, []]);
    // Cada "A preencher" novo entra na contagem do gerador (V14); os outros já eram pendentes.
    const antes = T.contarPendentes(minimo());
    assert.equal(antes.length, 20);
    assert.deepEqual(T.contarPendentes(dados).filter(c => !antes.includes(c)), [
        'diagnostico_turma.conhecimentos_previos[0]', 'avaliacao.registro', 'recursos_acessibilidade.recursos[0]',
    ]);

    // Sem valor pendente (seleções, IDs, marca): o vazio fica e o esquema acusa (V16).
    const q = minimo();
    q.identificacao.modalidade = '';
    q.sas[0].estrategia = '';
    q.arquitetura[0].estrategia = '';
    q.meta.marca.nome_empresa = ' ';
    q.sas[0].aulas[0].criterios = [];
    q.conhecimentos[1].filhos = [];
    const r = prepararExportacao(q);
    assert.equal(r.dados.identificacao.modalidade, '');
    assert.equal(r.dados.sas[0].estrategia, '');
    assert.equal(r.dados.meta.marca.nome_empresa, ' ');
    assert.deepEqual(r.dados.sas[0].aulas[0].criterios, []);
    assert.deepEqual(r.dados.conhecimentos[1].filhos, [], 'filhos [] é obrigatório no item-folha');
    assert.equal(r.valido, false);
    assert.deepEqual(r.erros.map(e => `${e.codigo} ${e.caminho} ${e.palavra}`), [
        'esquema arquitetura[0].estrategia minLength',
        'esquema arquitetura[0].estrategia pattern',
        'esquema identificacao.modalidade minLength',
        'esquema identificacao.modalidade pattern',
        'esquema meta.marca.nome_empresa pattern',
        'esquema sas[0].aulas[0].criterios minItems',
        'esquema sas[0].estrategia minLength',
        'esquema sas[0].estrategia pattern',
    ]);
});

test('[UC-PLANO-006] exportar: trechos de ênfase da tela viram asteriscos e o asterisco digitado vira ∗ (5.0)', async () => {
    const { prepararExportacao, T } = await carregar();
    const p = minimo();
    p.sas[0].desafio = [
        { texto: 'Calcular ', negrito: false, italico: false },
        { texto: 'preco*qtd', negrito: false, italico: false },
        { texto: ' em ', negrito: false, italico: false },
        { texto: 'Python', negrito: false, italico: true },
        { texto: '.', negrito: false, italico: false },
    ];
    p.referencias_basicas = [[['AUTOR. ', false, false], ['Obra de exemplo', true, false], ['. 2025.', false, false]]];
    p.sas[0].produto_principal = 'Texto que já chega com *ênfase* vai como está.';
    const { dados, valido } = prepararExportacao(p);
    assert.equal(dados.sas[0].desafio, 'Calcular preco\u2217qtd em *Python*.');
    assert.deepEqual(dados.referencias_basicas, ['AUTOR. **Obra de exemplo**. 2025.']);
    assert.equal(dados.sas[0].produto_principal, 'Texto que já chega com *ênfase* vai como está.');
    assert.equal(valido, true);
    assert.deepEqual(T.asteriscosSoltos(dados), [], 'nenhum asterisco visível no Word (V26)');
    assert.deepEqual(T.lerEnfase(dados.sas[0].desafio).filter(t => t.italico).map(t => t.texto), ['Python']);
});

test('[UC-PLANO-006] exportar: o que fica fora do JSON (tipo, modelo de origem, datas fixas) nunca sai (3.3)', async () => {
    const { prepararExportacao } = await carregar();
    const p = minimo();
    Object.assign(p, { tipo: 'modelo', modelo_origem: { sigla: 'EXM', versao: 'v1.0' }, origem: { objetivo_uc: 'EMENTA' } });
    p.meta.marca.arquivo_logo = 'logo.png';
    p.sas[0].datas_fixas = [1];
    p.sas[0].aulas[0].data_fixa = true;
    p.sas[1].aulas[0]._rascunho = undefined;
    const saida = prepararExportacao(congelar(p));
    assert.deepStrictEqual(saida.dados, minimo());
    assert.equal(saida.texto, TEXTO_MINIMO);
    assert.deepEqual(saida.removidos, [
        'meta.marca.arquivo_logo', 'sas[0].aulas[0].data_fixa', 'sas[0].datas_fixas', 'tipo', 'modelo_origem', 'origem',
    ]);
});

test('[UC-PLANO-006] exportar: logo_path só ganha caminho na cópia entregue ao gerador (5.1 e 8.2)', async () => {
    const { exportarJson } = await carregar();
    const caminho = '/var/iclass/gerador/logo-teste.png';
    const texto = exportarJson(minimo(), { logoPath: caminho });
    assert.equal(JSON.parse(texto).meta.marca.logo_path, caminho);
    assert.equal(texto.replace(JSON.stringify(caminho), 'null'), TEXTO_MINIMO, 'só logo_path muda, no mesmo lugar');
    const semLogo = minimo();
    delete semLogo.meta.marca.logo_path;
    assert.equal(exportarJson(semLogo), TEXTO_MINIMO, 'logo_path sempre sai, null no JSON guardado');
    assert.throws(() => exportarJson(minimo(), { logoPath: 3 }), TypeError);
    for (const ruim of [null, [], 'plano', 3]) assert.throws(() => exportarJson(ruim), TypeError);
});

// ---------------------------------------------------------------- importação (seção 7.5)

test('[UC-PLANO-006] importar: texto que não é JSON é recusado com linha e coluna', async () => {
    const { importarJson } = await carregar();
    const tabela = [
        ['', 1, 1, 'o arquivo está vazio'],
        ['{', 1, 2, 'terminou no meio do JSON'],
        ['{"a":1,}', 1, 8, 'vírgula sobrando antes de "}"'],
        ['[1,]', 1, 4, 'vírgula sobrando antes de "]"'],
        ["{'a':1}", 1, 2, 'esperava o nome de um campo entre aspas'],
        ['{"a":1} x', 1, 9, 'há conteúdo depois do fim do JSON'],
        ['{"a":\n  tru}', 2, 3, 'valor inválido começando por "t"'],
        ['[1,2', 1, 5, 'antes de fechar a lista'],
        ['{"a": "x\ny"}', 1, 9, 'caractere de controle U+000A dentro das aspas'],
        ['{"a": 01}', 1, 8, 'número inválido'],
        ['[-]', 1, 3, 'número inválido'],
        ['// comentário\n{}', 1, 1, 'não aceita comentários'],
        ['{"a" 1}', 1, 6, 'esperava ":"'],
        ['{"a":1 "b":2}', 1, 8, 'falta uma vírgula antes deste campo'],
        ['[1 2]', 1, 4, 'falta uma vírgula antes deste item'],
        ['{"a": [1, 2,\r\n 3,, 4]}', 2, 4, 'vírgula a mais'],
        ['{"a":"\\q"}', 1, 8, 'escape inválido'],
        ['{"a":1}\n\n]', 3, 1, 'há conteúdo depois do fim do JSON'],
        ['NaN', 1, 1, 'valor inválido'],
    ];
    for (const [texto, linha, coluna, trecho] of tabela) {
        const r = importarJson(texto);
        assert.equal(r.plano, null, JSON.stringify(texto));
        assert.equal(r.erros.length, 1, JSON.stringify(texto));
        const [e] = r.erros;
        assert.deepEqual([e.codigo, e.linha, e.coluna], ['json', linha, coluna], JSON.stringify(texto));
        assert.ok(e.mensagem.includes(trecho), `${JSON.stringify(texto)}: ${e.mensagem}`);
        assert.ok(e.mensagem.includes(`linha ${linha}, coluna ${coluna}`), e.mensagem);
        assert.throws(() => JSON.parse(texto), SyntaxError);
    }
    // Vírgula que falta no meio do exemplo mínimo: linha e coluna do campo seguinte.
    const semVirgula = TEXTO_MINIMO.replace('"documento": "Plano de Ensino",', '"documento": "Plano de Ensino"');
    const [e] = importarJson(semVirgula).erros;
    assert.deepEqual([e.codigo, e.linha, e.coluna], ['json', 5, 3]);
    assert.equal(TEXTO_MINIMO.split('\n')[4], '  "versao": "v0.1",');
});

test('[UC-PLANO-006] importar: bytes fora do UTF-8, BOM e chave repetida', async () => {
    const { importarJson, exportarJson } = await carregar();
    const latin1 = Buffer.from(TEXTO_MINIMO, 'latin1');
    assert.deepEqual(codigos(importarJson(latin1).erros), ['utf8']);
    assert.deepEqual(codigos(importarJson(new Uint8Array([0x7b, 0xff, 0x7d])).erros), ['utf8']);
    assert.throws(() => importarJson(42), TypeError);
    assert.throws(() => importarJson(TEXTO_MINIMO, { tipo: 'outro' }), TypeError);

    // O gerador recusa o BOM (código 2); a importação tira e avisa (7.5).
    assert.equal(esperado('bom').saida_cli.codigo, 2);
    const bom = importarJson(fs.readFileSync(path.join(FIXTURES, 'casos', 'bom.json')), UC('EXM'));
    assert.deepEqual([bom.erros, codigos(bom.avisos)], [[], ['bom']]);
    assert.deepStrictEqual(bom.plano, minimo());
    assert.equal(exportarJson(bom.plano), TEXTO_MINIMO);
    assert.deepEqual(codigos(importarJson(`\ufeff${TEXTO_MINIMO}`, UC('EXM')).avisos), ['bom']);

    // Chave repetida: o JSON.parse ficaria com a última; a importação recusa.
    const repetida = TEXTO_MINIMO.replace('"status": "Rascunho",', '"status": "Aprovado",\n  "status": "Rascunho",');
    const r = importarJson(repetida);
    assert.equal(r.plano, null);
    assert.deepEqual(r.erros.map(e => [e.codigo, e.caminho]), [['chave_repetida', 'meta.status']]);
    const aninhada = importarJson('{"a":[{"x":1,"y":2,"x":3}],"b":{"c":{}},"b":1}');
    assert.deepEqual(deErro(aninhada, 'chave_repetida').map(e => e.caminho), ['a[0].x', 'b']);
});

test('[UC-PLANO-006] importar: número escrito com parte decimal em campo inteiro é recusado (V16, 5.0)', async () => {
    const { importarJson } = await carregar();
    for (const [caso, caminho, correcao] of [
        ['f_carga_float', 'identificacao.carga_horaria', 'escreva 80'],
        ['f4_aula_carga_float', 'sas[0].aulas[0].carga', 'escreva 4'],
    ]) {
        const r = importarJson(ler(`casos/${caso}.json`));
        assert.equal(r.plano, null, caso);
        assert.deepEqual(r.erros.map(e => [e.codigo, e.caminho]), [['inteiro', caminho]], caso);
        assert.ok(r.erros[0].mensagem.includes(correcao), r.erros[0].mensagem);
    }
    const expoente = importarJson(TEXTO_MINIMO.replace('"carga_horaria": 16', '"carga_horaria": 1.6e1'));
    assert.deepEqual(expoente.erros.map(e => [e.codigo, e.caminho]), [['inteiro', 'identificacao.carga_horaria']]);
    const alunos = importarJson(TEXTO_MINIMO.replace('"num_alunos": "A preencher"', '"num_alunos": 32.0'));
    assert.deepEqual(alunos.erros.map(e => [e.codigo, e.caminho]), [['inteiro', 'identificacao.num_alunos']]);
});

test('[UC-PLANO-006] importar: campo calculado divergente recusa o arquivo com a lista das divergências (7.5)', async () => {
    const { importarJson, C } = await carregar();
    const tabela = {
        a1_encontro_a_menos_cru: ['arquitetura[4].encontros', 'arquitetura[4].carga', 'sas[4].carga', 'sas[4].encontros'],
        a3_encontros19_carga80: ['identificacao.encontros'],
        k_ordem_trocada: ['sas[0].aulas[0].n', 'sas[0].aulas[1].n'],
        s_CB07: ['arquitetura[0].capacidades'],
        t_num_sas_4: ['identificacao.num_sas'],
        u_arq_titulo_caps_divergem: ['arquitetura[0].titulo', 'arquitetura[0].capacidades'],
    };
    for (const [caso, caminhos] of Object.entries(tabela)) {
        const r = importarJson(ler(`casos/${caso}.json`));
        assert.equal(r.plano, null, caso);
        assert.deepEqual(codigos(r.erros), ['calculado'], caso);
        // As divergências são as de conferirCalculados, com mensagem.
        // (O tempo dos blocos não entra: a importação o regrava pelas durações, seção 5.8.)
        const conferidas = C.conferirCalculados(JSON.parse(ler(`casos/${caso}.json`))).filter(d => !d.caminho.endsWith('.tempo'));
        assert.deepEqual(r.erros.map(({ caminho, esperado: e, encontrado }) => ({ caminho, esperado: e, encontrado })), conferidas, caso);
        assert.deepEqual(r.erros.map(e => e.caminho), caminhos, caso);
        for (const e of r.erros) assert.ok(e.mensagem.startsWith(`${e.caminho}: `), e.mensagem);
    }
    const a1 = importarJson(ler('casos/a1_encontro_a_menos_cru.json'));
    assert.equal(a1.erros[2].mensagem, 'sas[4].carga: o arquivo traz 16, e o cálculo dá 12.');
    // Horas por encontro que não dividem a carga: não há valor para encontros (V18).
    const z3 = importarJson(ler('casos/z3_hpe3.json'));
    assert.equal(z3.erros.length, 31);
    assert.equal(z3.erros[0].mensagem, 'identificacao.encontros: o arquivo traz 20. A carga horária (80 h) não é divisível por 3 h por encontro: sobram 2 h.');
    const l = importarJson(ler('casos/l_sem_id_criterio.json'));
    assert.equal(deErro(l, 'calculado')[0].mensagem, 'sas[0].criterios[0].id: falta no arquivo; o cálculo dá "SA01-C1".');

    // a2 e c_bloco_3h40 não divergem: os calculados estão coerentes entre si (SA05 com 3
    // encontros e 12 h; bloco que soma 3h40 com tempos contínuos). O que eles têm é erro de
    // validação (V02, V03 e V08), que o gerador e a tela acusam depois; a 7.5 só recusa
    // campo CALCULADO divergente.
    for (const caso of ['a2_encontro_a_menos_coerente', 'c_bloco_3h40']) {
        const r = importarJson(ler(`casos/${caso}.json`), UC('LPV'));
        assert.deepEqual([r.erros, r.avisos], [[], []], caso);
        assert.ok(esperado(caso).validar.erros.length > 0, `${caso}: o gerador acusa erro grave`);
    }
});

test('[UC-PLANO-006] importar: tempo dos blocos regravado pelas durações, do 0h00 em diante (5.8 e 7.5)', async () => {
    const { importarJson, exportarJson, C } = await carregar();
    // Lacuna (0h15 -> 0h20) no encontro 3 da SA01: cada bloco passa a começar onde o anterior
    // terminou, com a mesma duração. O gerador só avisava (V08); a importação acerta e avisa.
    const c2b = importarJson(ler('casos/c2b_lacuna_soma_ok.json'), UC('LPV'));
    assert.deepEqual(c2b.erros, []);
    assert.deepEqual(c2b.avisos.map(a => [a.codigo, a.caminho]), [1, 2, 3].map(k => ['tempo', `sas[0].aulas[2].sequencia[${k}].tempo`]));
    assert.equal(c2b.avisos[0].mensagem, 'sas[0].aulas[2].sequencia[1].tempo: tempo "0h20–1h35" regravado como "0h15–1h30" '
        + 'pelas durações, do 0h00 em diante (seção 5.8).');
    assert.deepEqual(c2b.plano.sas[0].aulas[2].sequencia.map(b => b.tempo), ['0h00–0h15', '0h15–1h30', '1h30–3h35', '3h35–4h00']);
    assert.deepEqual(C.conferirCalculados(c2b.plano), []);
    assert.deepEqual(esperado('c2b_lacuna_soma_ok').validar.erros, [], 'a soma já dava 4h00');

    // Começo em 0h10 e sobreposição: a soma das durações (4h10) não muda, e o gerador continua
    // acusando o erro da soma (V08), como no arquivo original.
    const z5 = importarJson(ler('casos/z5_bloco_inicio_10_sobreposicao.json'), UC('EXM'));
    assert.deepEqual(z5.erros, []);
    assert.deepEqual(z5.avisos.map(a => a.caminho), ['sas[0].aulas[0].sequencia[0].tempo']);
    assert.deepEqual(z5.plano.sas[0].aulas[0].sequencia.map(b => b.tempo), ['0h00–0h30', '0h30–3h30', '3h30–4h10']);
    assert.deepEqual(esperado('z5_bloco_inicio_10_sobreposicao').validar.erros, ['Encontro 1: blocos de tempo somam 4h10 (esperado 4h00).']);

    // Lacuna de 10 min no mínimo: 0h30, 3h00 e 0h30 de duração.
    const p = minimo();
    ['0h00–0h30', '0h40–3h40', '3h40–4h10'].forEach((t, k) => { p.sas[0].aulas[0].sequencia[k].tempo = t; });
    const r = importarJson(JSON.stringify(p, null, 1), UC('EXM'));
    assert.deepEqual(r.erros, []);
    assert.deepEqual(r.plano.sas[0].aulas[0].sequencia.map(b => b.tempo), ['0h00–0h30', '0h30–3h30', '3h30–4h00']);
    assert.deepEqual(r.avisos.map(a => a.caminho), [1, 2].map(k => `sas[0].aulas[0].sequencia[${k}].tempo`));
    // Na volta não há mais nada a regravar.
    assert.deepEqual(importarJson(exportarJson(r.plano), UC('EXM')).avisos, []);

    // Do primeiro bloco ilegível em diante nada muda: fica o erro do esquema (V08 e V16).
    const z4 = importarJson(ler('casos/z4_bloco_ilegivel.json'), UC('LPV'));
    assert.deepEqual(z4.erros.map(e => [e.codigo, e.caminho, e.palavra]), [['esquema', 'sas[0].aulas[0].sequencia[1].tempo', 'pattern']]);
    assert.deepEqual(z4.avisos, []);
});

test('[UC-PLANO-006] importar: UC com Capacidades Técnicas é recusada (V25)', async () => {
    const { importarJson } = await carregar();
    const r = importarJson(ler('casos/e_CT01.json'));
    assert.equal(r.plano, null);
    assert.deepEqual(codigos(r.erros), ['V25'], 'os erros de padrão do esquema nos IDs CT ficam na V25');
    const [v25] = r.erros;
    assert.deepEqual(v25.ids, ['CT01']);
    const doJsonschema = esperado('e_CT01').esquema.erros.map(e => caminhoTexto(e.caminho));
    assert.deepEqual([...v25.caminhos].sort(), [...doJsonschema].sort());
    assert.match(v25.mensagem, /Capacidades Técnicas \(CT01\).*V25/);
    // O gerador não percebe: sai com código 0 e o Word com rótulos errados (seção 10.1).
    assert.equal(esperado('e_CT01').saida_cli.codigo, 0);

    const p = minimo();
    p.capacidades_tecnicas = [{ id: 'CT01', texto: 'Configurar redes.' }];
    const chave = importarJson(JSON.stringify(p, null, 1));
    assert.deepEqual(chave.erros.map(e => [e.codigo, e.caminho, e.palavra]), [
        ['V25', 'capacidades_tecnicas', undefined],
        ['esquema', '', 'additionalProperties'],
    ]);
    assert.deepEqual(chave.erros[0].ids, ['CT01']);
});

test('[UC-PLANO-006] importar: esquema inválido e campo desconhecido recusam o arquivo (V16)', async () => {
    const { importarJson } = await carregar();
    // Mesmos (caminho, palavra) do jsonschema, salvo onde a normalização da 7.5 conserta o
    // arquivo antes (texto, tempo, status, logo_path)
    // e na V25. pa_logo_path_2_31: o logo_path (2**31) é descartado antes (5.1).
    const consertados = ['c3_tempo_hifen', 'm_ctrl_char', 'm2_CR', 'lpv_status_piloto', 'e_CT01', 'pa_logo_path_2_31'];
    for (const caso of CASOS) {
        const r = importarJson(ler(`casos/${caso}.json`));
        const obtidos = deErro(r, 'esquema').map(e => [e.caminho, e.palavra]);
        const doJsonschema = esperado(caso).esquema.erros.map(e => [caminhoTexto(e.caminho), e.palavra]);
        assert.deepEqual(obtidos, consertados.includes(caso) ? [] : doJsonschema, caso);
        if (obtidos.length) assert.equal(r.plano, null, caso);
    }
    for (const caso of ['g_marca_apreencher', 'p2_aprovado_v01', 'w_tipo_acento', 'y_aprovacao_vazia', 'z6_duplicada', 'q_linhas_como_lista', 'n_fonte_e_comercial', 'z_lista_opcional_vazia']) {
        assert.deepEqual(codigos(importarJson(ler(`casos/${caso}.json`)).erros), ['esquema'], caso);
    }

    const p = minimo();
    p.campo_x = 1;
    p.meta.marca.logo = 'logo.png';
    p.sas[0].aulas[0].anotacao = 'nota interna';
    const r = importarJson(JSON.stringify(p));
    assert.equal(r.plano, null);
    assert.deepEqual(r.erros.map(e => [e.codigo, e.caminho, e.palavra]), [
        ['esquema', '', 'additionalProperties'],
        ['esquema', 'meta.marca', 'additionalProperties'],
        ['esquema', 'sas[0].aulas[0]', 'additionalProperties'],
    ]);
    assert.ok(r.erros[0].mensagem.includes('"campo_x"'), r.erros[0].mensagem);
    assert.deepEqual(codigos(importarJson('[]').erros), ['esquema']);
});

test('[UC-PLANO-006] importar: normalização da 7.5 (texto, tempo, status, logo) antes do esquema', async () => {
    const { importarJson, exportarJson } = await carregar();
    // Só muda o que a normalização acerta: o resultado é o LPV, byte a byte.
    for (const [caso, aviso, caminho] of [
        ['c3_tempo_hifen', 'tempo', 'sas[0].aulas[0].sequencia[0].tempo'],
        ['lpv_status_piloto', 'status', 'meta.status'],
        ['o_logo_inexistente', 'logo', 'meta.marca.logo_path'],
        ['o3_logo_valido', 'logo', 'meta.marca.logo_path'],
    ]) {
        const r = importarJson(ler(`casos/${caso}.json`), ucDo(caso));
        assert.deepEqual(r.erros, [], caso);
        assert.deepEqual(r.avisos.map(a => [a.codigo, a.caminho]), [[aviso, caminho]], caso);
        assert.equal(exportarJson(r.plano), TEXTO_LPV, caso);
    }
    const c3 = importarJson(ler('casos/c3_tempo_hifen.json'), ucDo('c3_tempo_hifen'));
    assert.equal(c3.avisos[0].mensagem, 'sas[0].aulas[0].sequencia[0].tempo: tempo "00h00-0h50" regravado como "0h00\u20130h50" (seção 5.8).');

    // \r\n e U+000B no objetivo (texto longo): viram \n; sem a limpeza, o esquema recusa e o
    // gerador quebra com U+000B (código 2).
    assert.equal(esperado('m_ctrl_char').saida_cli.codigo, 2);
    for (const caso of ['m2_CR', 'm_ctrl_char']) {
        const r = importarJson(ler(`casos/${caso}.json`), ucDo(caso));
        assert.deepEqual([r.erros, r.avisos.map(a => [a.codigo, a.caminho])], [[], [['texto', 'objetivo_uc']]], caso);
        const original = JSON.parse(ler(`casos/${caso}.json`)).objetivo_uc;
        assert.match(original, /\r\n|\u000b/);
        assert.equal(r.plano.objetivo_uc, original.replace(/\r\n|\r|\u000b/g, '\n'), caso);
    }

    // "Em validação" entra como Rascunho (7.5, Estado) e a ida e volta dá o LPV.
    const emValidacao = importarJson(TEXTO_LPV.replace('"status": "Rascunho"', '"status": "Em validação"'), UC('LPV'));
    assert.equal(emValidacao.plano.meta.status, 'Rascunho');
    assert.deepEqual(emValidacao.avisos.map(a => a.codigo), ['status']);
    assert.equal(exportarJson(emValidacao.plano), TEXTO_LPV);

    // Item de lista e texto de uma linha: a quebra vira espaço; arquitetura acompanha a SA.
    const p = minimo();
    p.identificacao.ambientes[0] = 'Sala\nde aula';
    p.sas[0].titulo = 'Título\r\nem duas linhas';
    p.arquitetura[0].titulo = 'Título\r\nem duas linhas';
    const r = importarJson(JSON.stringify(p), UC('EXM'));
    assert.deepEqual(r.erros, []);
    assert.deepEqual(r.avisos.map(a => a.caminho), ['identificacao.ambientes[0]', 'arquitetura[0].titulo', 'sas[0].titulo']);
    assert.equal(r.plano.identificacao.ambientes[0], 'Sala de aula');
    assert.equal(r.plano.sas[0].titulo, 'Título em duas linhas', '\r\n vira um espaço só');

    // Data que não existe (o esquema não pega, seção 9): aviso, o plano entra.
    const p3 = importarJson(ler('casos/p3_data_inexistente.json'), ucDo('p3_data_inexistente'));
    assert.deepEqual(p3.erros, []);
    assert.deepEqual(p3.avisos.map(a => [a.codigo, a.caminho]), [['data', 'aprovacao[1].data']]);
});

test('[UC-PLANO-006] importar: estado do plano e plano aprovado bloqueado (7.5)', async () => {
    const { importarJson, exportarJson } = await carregar();
    const texto = JSON.stringify(minimoAprovado(), null, 1);
    const r = importarJson(texto, UC('EXM'));
    assert.deepEqual(r.erros, []);
    assert.equal(r.bloqueado, true);
    assert.equal(r.plano.meta.status, 'Aprovado');
    assert.deepEqual(r.avisos.map(a => a.codigo), ['aprovado']);
    assert.equal(exportarJson(r.plano), texto);
    for (const status of ['Rascunho', 'Devolvido para ajustes']) {
        const outro = importarJson(TEXTO_MINIMO.replace('"status": "Rascunho"', `"status": "${status}"`), UC('EXM'));
        assert.deepEqual([outro.erros, outro.avisos, outro.bloqueado, outro.plano.meta.status], [[], [], false, status]);
    }
});

test('[UC-PLANO-006] importar: a UC precisa existir no cadastro com a mesma sigla (7.5)', async () => {
    const { importarJson } = await carregar();
    const semUc = importarJson(TEXTO_MINIMO, { ementa: null });
    assert.equal(semUc.plano, null);
    assert.deepEqual(semUc.erros.map(e => [e.codigo, e.caminho]), [['uc', 'identificacao.sigla']]);
    assert.match(semUc.erros[0].mensagem, /"EXM" não está no cadastro/);
    const ementa = ementaDe(minimo());
    ementa.identificacao.sigla = 'LPV';
    const outra = importarJson(TEXTO_MINIMO, { ementa });
    assert.deepEqual(outra.erros.map(e => e.codigo), ['uc']);
    assert.match(outra.erros[0].mensagem, /UC "EXM", e a ementa do cadastro é da UC "LPV"/);
});

test('[UC-PLANO-006] importar: diferenças com o cadastro aparecem e não são aplicadas (3.2 e 7.5)', async () => {
    const { importarJson } = await carregar();
    const ementa = ementaDe(minimo());
    ementa.objetivo_uc = 'Objetivo corrigido no cadastro.';
    ementa.capacidades_basicas[1].texto = 'Registrar soluções.';
    ementa.capacidades_basicas[0].conhecimentos_relacionados = ['K1'];
    ementa.conhecimentos[0].filhos[1].texto = 'Representações';
    ementa.referencias_basicas.push('Outra referência.');
    // Notas do cadastro seguidas das do docente: basta o arquivo começar por elas.
    ementa.observacoes_fonte = ['Exemplo mínimo para teste do gerador; não é ementa oficial.'];
    const r = importarJson(TEXTO_MINIMO, {
        ementa,
        planoDeCurso: { identificacao: { curso: 'Curso de Exemplo', eixo: 'Informação e Comunicação' } },
        cliente: {
            meta: { cliente: 'Cliente Exemplo', marca: { nome_empresa: 'Cliente Exemplo', logo_path: '/cadastro/logo.png' } },
            avaliacao: { regra_institucional: 'Média 5, frequência mínima de 75%.' },
        },
    });
    assert.deepEqual(r.erros, []);
    assert.deepStrictEqual(r.plano, minimo(), 'nada é aplicado sozinho');
    const linha = d => [d.grupo, d.origem, d.caminho];
    assert.deepEqual(r.divergencias.map(linha), [
        ['ementa', 'EMENTA', 'objetivo_uc'],
        ['ementa', 'EMENTA', 'capacidades_basicas[0].conhecimentos_relacionados'],
        ['ementa', 'EMENTA', 'capacidades_basicas[1].texto'],
        ['ementa', 'EMENTA', 'conhecimentos[0].filhos[1].texto'],
        ['ementa', 'EMENTA', 'referencias_basicas'],
        ['planoDeCurso', 'PLANO_DE_CURSO', 'identificacao.curso'],
        ['cliente', 'CLIENTE', 'meta.cliente'],
        ['cliente', 'CLIENTE', 'meta.marca.nome_empresa'],
        ['cliente', 'CLIENTE', 'avaliacao.regra_institucional'],
    ]);
    assert.deepEqual(r.divergencias[0], {
        grupo: 'ementa', origem: 'EMENTA', caminho: 'objetivo_uc',
        arquivo: minimo().objetivo_uc, cadastro: 'Objetivo corrigido no cadastro.',
    });
    assert.deepEqual([r.divergencias[1].arquivo, r.divergencias[1].cadastro], [null, ['K1']]);
    assert.equal(r.atualizacao, 'aplicar');
    assert.deepEqual(r.avisos.map(a => a.codigo), ['cadastro']);
    assert.match(r.avisos[0].mensagem, /9 campo\(s\).*"Aplicar atualização"/);

    // Nota do cadastro que o arquivo não traz no começo: diferença na lista toda.
    const notas = importarJson(TEXTO_MINIMO, { ementa: { ...ementaDe(minimo()), observacoes_fonte: ['Nota nova do cadastro.'] } });
    assert.deepEqual(notas.divergencias.map(linha), [['ementa', 'EMENTA+DOCENTE', 'observacoes_fonte']]);

    // Plano aprovado: só aviso para abrir uma nova versão.
    const aprovado = importarJson(JSON.stringify(minimoAprovado()), { ementa: { identificacao: { sigla: 'EXM' }, objetivo_uc: 'Outro objetivo.' } });
    assert.equal(aprovado.atualizacao, 'novaVersao');
    assert.deepEqual(aprovado.avisos.map(a => a.codigo), ['aprovado', 'cadastro']);
    assert.match(aprovado.avisos[1].mensagem, /nova versão/);
});

test('[UC-PLANO-006] importar: plano da turma compara oferta e datas com a turma; plano-modelo não (7.5)', async () => {
    const { importarJson } = await carregar();
    const turma = {
        identificacao: { turma: 'T1-2027', docente: 'A preencher', turno: 'Noite' },
        datas: ['02/03/2027', undefined, '09/03/2027', '16/03/2027'],
    };
    const r = importarJson(TEXTO_MINIMO, { ...UC('EXM'), tipo: 'turma', turma });
    assert.deepEqual(r.erros, []);
    assert.deepEqual(r.divergencias.map(d => [d.grupo, d.origem, d.caminho, d.arquivo, d.cadastro]), [
        ['turma', 'OFERTA', 'identificacao.turma', 'A preencher', 'T1-2027'],
        ['turma', 'OFERTA', 'identificacao.turno', 'A preencher', 'Noite'],
        ['turma', 'OFERTA+DOCENTE', 'sas[0].aulas[0].data', 'A preencher', '02/03/2027'],
        ['turma', 'OFERTA+DOCENTE', 'sas[1].aulas[0].data', 'A preencher', '09/03/2027'],
        ['turma', 'OFERTA+DOCENTE', 'sas[1].aulas[1].data', 'A preencher', '16/03/2027'],
    ]);
    assert.equal(r.atualizacao, 'aplicar');
    const modelo = importarJson(TEXTO_MINIMO, { ...UC('EXM'), tipo: 'modelo', turma });
    assert.deepEqual([modelo.divergencias, modelo.avisos, modelo.atualizacao], [[], [], null]);
});

test('[UC-PLANO-006] importar: estratégia fora da lista do cliente é mantida, com aviso (7.5)', async () => {
    const { importarJson } = await carregar();
    const r = importarJson(TEXTO_LPV, { ...UC('LPV'), estrategias: ['Situação-problema', 'Estudo de caso', 'Projeto', 'Pesquisa aplicada'] });
    assert.deepEqual(r.erros, []);
    const fora = lpv().sas.filter(s => !['Situação-problema', 'Estudo de caso', 'Projeto', 'Pesquisa aplicada'].includes(s.estrategia));
    assert.ok(fora.length > 0);
    assert.deepEqual(r.avisos.map(a => a.codigo), fora.map(() => 'estrategia'));
    assert.deepStrictEqual(r.plano, lpv());
});

test('[UC-PLANO-006] importar: os 62 casos (aceitos e recusados pelo motivo certo; o aceito volta igual)', async () => {
    const { importarJson, exportarJson, prepararExportacao } = await carregar();
    const aceitos = {
        a2_encontro_a_menos_coerente: [], b_CS03_sem_encontro: [], bom: ['bom'], c2_lacuna: [], c2b_lacuna_soma_ok: ['tempo'],
        c3_tempo_hifen: ['tempo'], c_bloco_3h40: [], d_criterio_R8: [], h_modelo_definido: [], i_asterisco: [], j_heranca_min: [],
        lpv_status_piloto: ['status'], m2_CR: ['texto'], m_ctrl_char: ['texto'], o2_logo_invalido: ['logo'],
        o3_logo_valido: ['logo'], o4_logo_relativo: ['logo'], o_logo_inexistente: ['logo'], p3_data_inexistente: ['data'],
        // logo_path 2**31 é descartado (5.1); o substituto solto sai na limpeza de texto (5.0).
        pa_logo_path_2_31: ['logo'], pa_substituto_solto: ['texto'],
        r_K_inexistente_aula: [], v_I9: [], z2_num_alunos_int: [], z5_bloco_inicio_10_sobreposicao: ['tempo'], z7_controle_min: [],
    };
    const recusados = {
        a1_encontro_a_menos_cru: ['calculado'], a3_encontros19_carga80: ['calculado'],
        e_CT01: ['V25'], f2_carga_string: ['esquema', 'calculado'], f3_encontros_string: ['esquema', 'calculado'],
        f4_aula_carga_float: ['inteiro'], f_carga_float: ['inteiro'], g2_marca_espacos: ['esquema'],
        g_marca_apreencher: ['esquema'], h2_genero_trocado: ['esquema'], k_ordem_trocada: ['calculado'],
        l_sem_id_criterio: ['esquema', 'calculado'],
        // Encontros fora de ordem e referências fora da SA: n e arquitetura divergem do cálculo.
        mu_ordem_v03_v11: ['calculado'], mu_referencias_fora_da_sa: ['calculado'],
        // Encontro sem carga: o esquema pede a chave, e a carga da SA não fecha.
        mu_v08_zero_sem_carga: ['esquema', 'calculado'],
        n_fonte_e_comercial: ['esquema'], p2_aprovado_v01: ['esquema'], p_aprov_ressalva_vazia: ['esquema'],
        // 1e400 e n escrito 4.0 (e false): inteiro com expoente ou parte decimal, tipo errado e cálculo divergente.
        pa_carga_1e400: ['inteiro', 'esquema', 'calculado'], pa_legenda_n_bool_float: ['inteiro', 'esquema', 'calculado'],
        // 1e20 encontros: diferente de carga ÷ horas por encontro.
        pa_encontros_1e20: ['calculado'],
        // Número em texto (com U+001C/U+001F ou dígito do Unicode 16) e tempo com caractere do Unicode 16:
        // o esquema pede número (ou o formato do tempo), e o cálculo diverge.
        pa_int_x1c_carga_aula: ['esquema', 'calculado'], pa_int_x1f_carga_arquitetura: ['esquema', 'calculado'],
        pa_unicode16_digito_carga: ['esquema', 'calculado'], pa_unicode16_repr: ['esquema', 'calculado'],
        pa_unicode16_tempo_titulo: ['esquema', 'calculado'],
        q_linhas_como_lista: ['esquema'], s_CB07: ['calculado'],
        t_num_sas_4: ['calculado'], u_arq_titulo_caps_divergem: ['calculado'], w_tipo_acento: ['esquema'],
        y_aprovacao_vazia: ['esquema'], z3_hpe3: ['calculado'],
        // Bloco ilegível: só o esquema (o tempo é regravado pelas durações, não conferido).
        z4_bloco_ilegivel: ['esquema'],
        z6_duplicada: ['esquema'], z_lista_opcional_vazia: ['esquema'],
    };
    assert.equal(CASOS.length, 62);
    assert.deepEqual([...Object.keys(aceitos), ...Object.keys(recusados)].sort(), CASOS);
    for (const caso of CASOS) {
        const bytes = fs.readFileSync(path.join(FIXTURES, 'casos', `${caso}.json`));
        const r = importarJson(bytes);
        assert.equal(r.plano === null, r.erros.length > 0, caso);
        // Sem a ementa no contexto, a UC não é conferida: aviso 'uc', aceito ou recusado.
        assert.equal(r.avisos.filter(a => a.codigo === 'uc').length, 1, caso);
        if (recusados[caso]) {
            assert.deepEqual(codigos(r.erros), recusados[caso], caso);
            assert.deepEqual([r.divergencias, r.atualizacao, r.bloqueado], [[], null, false], caso);
            continue;
        }
        assert.deepEqual(codigos(r.avisos), [...aceitos[caso], 'uc'], caso);
        assert.deepEqual(codigos(importarJson(bytes, ucDo(caso)).avisos), aceitos[caso], `${caso}, com a UC conferida`);
        const saida = prepararExportacao(r.plano);
        assert.deepEqual([saida.valido, saida.erros, saida.removidos], [true, [], []], caso);
        // Ida e volta: o exportado reimporta sem nada a normalizar e exporta igual.
        // Na volta não há mais o que normalizar; a data inexistente (p3) continua avisada.
        const volta = importarJson(saida.texto, ucDo(caso));
        assert.deepEqual([volta.erros, codigos(volta.avisos)], [[], aceitos[caso].filter(c => c === 'data')], caso);
        assert.deepStrictEqual(volta.plano, r.plano, caso);
        assert.equal(exportarJson(volta.plano), saida.texto, caso);
    }
});

// ---------------------------------------------------------------- campos do catálogo (seção 5)

// "sas[0].aulas[1].foco" -> ['sas', 0, 'aulas', 1, 'foco'].
const partesDe = caminho => caminho.split(/\.|(?=\[)/).map(p => (p.startsWith('[') ? Number(p.slice(1, -1)) : p));
const obter = (obj, caminho) => partesDe(caminho).reduce((o, p) => o?.[p], obj);
function definir(obj, caminho, valor) {
    const partes = partesDe(caminho);
    partes.slice(0, -1).reduce((o, p) => o[p], obj)[partes.at(-1)] = valor;
}
const ehObjetoDoPlano = v => v !== null && typeof v === 'object' && !Array.isArray(v);

test('[UC-PLANO-006] exportar e importar: campo "texto" ou "seleção" do catálogo fica numa linha; "texto longo" e "linhas" não (5.0)', async () => {
    const { prepararExportacao, importarJson } = await carregar();
    const { CAMPOS, valoresDoCampo } = await import(url('catalogo.mjs'));
    // Em cada texto do LPV, o último espaço vira quebra de linha.
    const p = lpv();
    const umaLinha = [];
    const varias = [];
    for (const campo of CAMPOS) {
        const deUmaLinha = ['texto', 'seleção'].includes(campo.tipo);
        if (!deUmaLinha && !['texto longo', 'linhas'].includes(campo.tipo)) continue;
        for (const { caminho, valor } of valoresDoCampo(p, campo.caminho)) {
            if (typeof valor !== 'string' || !valor.includes(' ')) continue;
            const i = valor.lastIndexOf(' ');
            definir(p, caminho, `${valor.slice(0, i)}\n${valor.slice(i + 1)}`);
            (deUmaLinha ? umaLinha : varias).push(caminho);
        }
    }
    // Os campos do achado da revisão (uma linha no catálogo, antes tratados como texto longo).
    for (const caminho of ['sas[0].instrumentos[0].nome', 'sas[0].resultados_esperados[0].texto', 'sas[0].aulas[0].sequencia[0].atividade',
        'capacidades_basicas[0].texto', 'capacidades_socioemocionais[0].texto', 'conhecimentos[0].filhos[0].texto',
        'metodologia.cenario.personagens[0].papel', 'avaliacao.momentos[0].finalidade', 'avaliacao.niveis_desempenho[0].nivel',
        'historico_versoes[0].responsavel', 'sas[0].titulo', 'identificacao.turno']) {
        assert.ok(umaLinha.includes(caminho) || !obter(lpv(), caminho)?.includes(' '), caminho);
    }
    assert.ok(umaLinha.length > 150 && varias.length > 50, `${umaLinha.length} e ${varias.length}`);

    const { dados } = prepararExportacao(p);
    for (const caminho of umaLinha) assert.equal(obter(dados, caminho), obter(lpv(), caminho), caminho);
    for (const caminho of varias) assert.equal(obter(dados, caminho), obter(p, caminho), caminho);

    const r = importarJson(JSON.stringify(p, null, 1), UC('LPV'));
    assert.deepEqual(r.erros, []);
    assert.deepEqual(new Set(r.avisos.map(a => a.caminho)), new Set(umaLinha));
    assert.ok(r.avisos.every(a => a.codigo === 'texto'));
    for (const caminho of umaLinha) assert.equal(obter(r.plano, caminho), obter(lpv(), caminho), caminho);
    for (const caminho of varias) assert.equal(obter(r.plano, caminho), obter(p, caminho), caminho);
});

test('[UC-PLANO-006] exportar: os campos que saem "A preencher" vêm do catálogo; a regra institucional tem o texto da 5.10', async () => {
    const { prepararExportacao, REGRA_INSTITUCIONAL_PENDENTE, T } = await carregar();
    const { CAMPOS, valoresDoCampo } = await import(url('catalogo.mjs'));
    const comPendente = [];
    for (const campo of CAMPOS) {
        if (campo.caminho.startsWith('conhecimentos')) continue;
        const p = lpv();
        const [primeiro] = valoresDoCampo(p, campo.caminho);
        if (!primeiro || primeiro.valor === undefined || Array.isArray(primeiro.valor) || ehObjetoDoPlano(primeiro.valor)) continue;
        definir(p, primeiro.caminho, '');
        const saiu = obter(prepararExportacao(p).dados, primeiro.caminho);
        if (typeof saiu === 'string' && saiu !== '' && T.pendente(saiu)) comPendente.push([campo.caminho, saiu]);
    }
    const PEND = 'A preencher';
    assert.deepEqual(comPendente, [
        ['meta.cliente', PEND], ['meta.documento', PEND], ['identificacao.instituicao_unidade', PEND], ['identificacao.curso', PEND],
        ['identificacao.eixo', PEND], ['identificacao.modulo', PEND], ['identificacao.uc', PEND], ['identificacao.periodicidade', PEND],
        ['identificacao.periodo', PEND], ['identificacao.turma', PEND], ['identificacao.turno', PEND], ['identificacao.num_alunos', PEND],
        ['identificacao.docente', PEND], ['identificacao.plano_de_curso_ref', PEND], ['objetivo_uc', PEND],
        ['diagnostico_turma.perfil_esperado', PEND], ['diagnostico_turma.atividade_diagnostica', PEND],
        ['diagnostico_turma.ajustes_previstos', PEND], ['metodologia.cenario.empresa', PEND], ['metodologia.cenario.descricao', PEND],
        ['metodologia.progressao', PEND], ['arquitetura[].titulo', PEND], ['arquitetura[].produto', PEND], ['sas[].titulo', PEND],
        ['sas[].produto_principal', PEND], ['sas[].contextualizacao.cenario', PEND], ['sas[].contextualizacao.problema', PEND],
        ['sas[].contextualizacao.consequencias', PEND], ['sas[].contextualizacao.papel_estudante', PEND],
        ['sas[].contextualizacao.relacao_curricular', PEND], ['sas[].contextualizacao.finalidade', PEND], ['sas[].desafio', PEND],
        ['sas[].recuperacao', PEND], ['sas[].aulas[].data', PEND], ['sas[].aulas[].foco', PEND], ['sas[].aulas[].evidencias', PEND],
        ['sas[].aulas[].recuperacao', PEND], ['avaliacao.concepcao', PEND], ['avaliacao.regra_institucional', REGRA_INSTITUCIONAL_PENDENTE],
        ['avaliacao.recuperacao_continua', PEND], ['avaliacao.registro', PEND],
    ]);
    // Cada um tem Obrig. "Sim" ou "Pend." no catálogo e valor pendente.
    for (const [caminho] of comPendente) {
        const campo = CAMPOS.find(c => c.caminho === caminho);
        assert.match(campo.obrigatorio, /^(Sim|Pend\.)/, caminho);
        assert.ok(!campo.semPendente, caminho);
    }

    // 5.10: sem a chave, vazia ou só com espaços, sai o texto da espec, que o gerador conta como pendente (V14).
    assert.equal(REGRA_INSTITUCIONAL_PENDENTE, 'A preencher conforme norma do cliente (média, pesos, frequência mínima)');
    for (const valor of [undefined, '', '  ', null]) {
        const p = minimo();
        if (valor === undefined) delete p.avaliacao.regra_institucional;
        else p.avaliacao.regra_institucional = valor;
        const saida = prepararExportacao(p);
        assert.equal(saida.dados.avaliacao.regra_institucional, REGRA_INSTITUCIONAL_PENDENTE, String(valor));
        assert.deepEqual(Object.keys(saida.dados.avaliacao), Object.keys(minimo().avaliacao), 'no lugar da chave');
        assert.equal(saida.valido, true);
        assert.ok(T.contarPendentes(saida.dados).includes('avaliacao.regra_institucional'));
    }
});

test('[UC-PLANO-006] exportar: plano-modelo com OFERTA e datas "Definido/Definida no plano da turma" (3.3)', async () => {
    const { prepararExportacao, exportarJson, DEFINIDO_NA_TURMA, DEFINIDA_NA_TURMA, T } = await carregar();
    const { porOrigem } = await import(url('catalogo.mjs'));
    assert.deepEqual([DEFINIDO_NA_TURMA, DEFINIDA_NA_TURMA], ['Definido no plano da turma', 'Definida no plano da turma']);
    const p = minimo();
    p.identificacao.turma = '';
    delete p.identificacao.docente;
    p.sas[0].aulas[0].data = ' ';
    const modelo = prepararExportacao(p, { tipo: 'modelo' });
    assert.deepEqual([modelo.valido, modelo.erros], [true, []]);
    const oferta = porOrigem('OFERTA').map(c => c.caminho.split('.')[1]);
    assert.deepEqual(Object.fromEntries(oferta.map(k => [k, modelo.dados.identificacao[k]])), {
        instituicao_unidade: DEFINIDO_NA_TURMA,
        periodicidade: 'Semanal', // preenchida: fica
        modalidade: 'Presencial', // o docente escolhe no modelo (3.3)
        periodo: DEFINIDO_NA_TURMA, turma: DEFINIDO_NA_TURMA, turno: DEFINIDO_NA_TURMA, num_alunos: DEFINIDO_NA_TURMA,
        docente: DEFINIDO_NA_TURMA,
    });
    assert.deepEqual(modelo.dados.sas.flatMap(s => s.aulas.map(a => a.data)), Array(4).fill(DEFINIDA_NA_TURMA));
    // Fora do valor pendente (V14): o gerador deixa de destacar esses campos em amarelo.
    assert.equal(T.contarPendentes(minimo()).length - T.contarPendentes(modelo.dados).length, 10);
    // Sem tipo, ou na turma, ficam "A preencher".
    for (const opcoes of [{}, { tipo: 'turma' }]) {
        const d = prepararExportacao(p, opcoes).dados;
        assert.deepEqual([d.identificacao.turma, d.identificacao.docente, d.sas[0].aulas[0].data], ['A preencher', 'A preencher', 'A preencher']);
    }
    // O caso h (modelo do LPV já com os valores do modelo) sai igual, com e sem o tipo.
    const h = ler('casos/h_modelo_definido.json');
    assert.equal(exportarJson(JSON.parse(h), { tipo: 'modelo' }), h);
    assert.throws(() => exportarJson(minimo(), { tipo: 'outro' }), TypeError);
});

test('[UC-PLANO-006] importar: perfil sem o prefixo da 5.4 entra com o prefixo e aviso; a ida e volta fecha', async () => {
    const { importarJson, exportarJson } = await carregar();
    const p = minimo();
    p.diagnostico_turma.perfil_esperado = 'Turma ingressante.';
    const r = importarJson(JSON.stringify(p, null, 1), UC('EXM'));
    assert.deepEqual(r.erros, []);
    assert.deepEqual(r.avisos.map(a => [a.codigo, a.caminho]), [['perfil', 'diagnostico_turma.perfil_esperado']]);
    assert.equal(r.avisos[0].mensagem, 'diagnostico_turma.perfil_esperado: o perfil recebeu o prefixo "Perfil esperado: " (seção 5.4), como na exportação.');
    assert.equal(r.plano.diagnostico_turma.perfil_esperado, 'Perfil esperado: Turma ingressante.');
    const texto = exportarJson(r.plano);
    const volta = importarJson(texto, UC('EXM'));
    assert.deepEqual([volta.erros, volta.avisos], [[], []]);
    assert.deepStrictEqual(volta.plano, r.plano, 'importar o exportado não muda mais nada');
    // Perfil pendente fica como está (o gerador o conta como "A preencher").
    p.diagnostico_turma.perfil_esperado = 'A preencher';
    assert.deepEqual(importarJson(JSON.stringify(p), UC('EXM')).avisos, []);
});

test('[UC-PLANO-006] importar: sem a ementa no contexto, a UC não é conferida e o aviso diz isso (7.5)', async () => {
    const { importarJson } = await carregar();
    const r = importarJson(TEXTO_MINIMO);
    assert.deepEqual(r.erros, []);
    assert.deepEqual(r.avisos, [{
        codigo: 'uc', caminho: 'identificacao.sigla',
        mensagem: 'A UC "EXM" não foi conferida com o cadastro: falta a ementa com a sigla no contexto da importação (seção 7.5).',
    }]);
    // Ementa sem a sigla: também não confere. Com a sigla, sem aviso.
    assert.deepEqual(codigos(importarJson(TEXTO_MINIMO, { ementa: { objetivo_uc: minimo().objetivo_uc } }).avisos), ['uc']);
    assert.deepEqual(importarJson(TEXTO_MINIMO, UC('EXM')).avisos, []);
    assert.deepEqual(importarJson(TEXTO_MINIMO, { ementa: ementaDe(minimo()) }).avisos, []);
});

test('[UC-PLANO-006] exportar e importar: acréscimos ao conteúdo da ementa num item de estrategias_desafiadoras (5.5)', async () => {
    const { juntarAcrescimos, separarAcrescimos, PREFIXO_ACRESCIMOS, exportarJson, prepararExportacao, importarJson } = await carregar();
    assert.equal(PREFIXO_ACRESCIMOS, 'Acréscimos ao conteúdo da ementa (decisão do docente): ');
    const base = ['Situação-problema e estudo de caso.'];
    const item = `${PREFIXO_ACRESCIMOS}Python 3; Git`;
    assert.deepEqual(juntarAcrescimos(base, [' Python 3 ', '', null, 'Git']), [...base, item]);
    assert.deepEqual(juntarAcrescimos([...base, `${PREFIXO_ACRESCIMOS}antigo`], ['Git']), [...base, `${PREFIXO_ACRESCIMOS}Git`], 'troca o item, não duplica');
    assert.deepEqual(juntarAcrescimos([...base, item], []), base, 'lista vazia tira o item');
    assert.deepEqual(separarAcrescimos([...base, item]), { estrategias: base, acrescimos: ['Python 3', 'Git'] });
    assert.deepEqual(separarAcrescimos(base), { estrategias: base, acrescimos: [] });
    assert.deepEqual(separarAcrescimos(undefined), { estrategias: [], acrescimos: [] });

    // Exportar com o campo da tela: o item entra no fim de estrategias_desafiadoras.
    const saida = prepararExportacao(minimo(), { acrescimos: ['Python 3', 'Git'] });
    assert.deepEqual(saida.dados.metodologia.estrategias_desafiadoras, [...base, item]);
    assert.deepEqual([saida.valido, saida.removidos], [true, []]);
    assert.equal(exportarJson(minimo(), { acrescimos: [] }), TEXTO_MINIMO);
    assert.throws(() => exportarJson(minimo(), { acrescimos: 'Git' }), TypeError);

    // Importar: o item fica no plano (é o JSON do gerador) e volta separado em acrescimos.
    const r = importarJson(saida.texto, UC('EXM'));
    assert.deepEqual([r.erros, r.avisos, r.acrescimos], [[], [], ['Python 3', 'Git']]);
    assert.deepEqual(r.plano.metodologia.estrategias_desafiadoras, [...base, item]);
    assert.equal(exportarJson(r.plano, { acrescimos: r.acrescimos }), saida.texto, 'a ida e volta pela tela fecha');
    assert.deepEqual(importarJson(TEXTO_MINIMO, UC('EXM')).acrescimos, []);
});

test('[UC-PLANO-006] importar e exportar: plano com mais de 100 níveis (ou circular) é recusado sem estourar a pilha', async () => {
    const { importarJson, exportarJson, prepararExportacao } = await carregar();
    assert.equal((await import(url('comum.mjs'))).LIMITE_PROFUNDIDADE, 100);
    for (const n of [101, 1000, 100000]) {
        const r = importarJson(`${'['.repeat(n)}${']'.repeat(n)}`);
        assert.equal(r.plano, null, String(n));
        assert.deepEqual(r.erros.map(e => [e.codigo, e.caminho]), [['json', '']], String(n));
        assert.match(r.erros[0].mensagem, /mais de 100 níveis/);
    }
    // 100 níveis passam da leitura; quem recusa é o esquema (não é um plano).
    assert.deepEqual(codigos(importarJson(`${'['.repeat(100)}${']'.repeat(100)}`).erros), ['esquema']);
    // Árvore de conhecimentos funda demais, dentro de um plano.
    const p = minimo();
    let no = p.conhecimentos[0];
    for (let i = 0; i < 60; i += 1) {
        no.filhos = [{ id: `${no.id}.1`, texto: 'x', filhos: [] }];
        [no] = no.filhos;
    }
    const funda = importarJson(JSON.stringify(p));
    assert.deepEqual(funda.erros.map(e => e.codigo), ['json']);
    assert.throws(() => exportarJson(p), RangeError);
    assert.throws(() => prepararExportacao(p), RangeError);
    const circular = minimo();
    circular.sas[0].aulas[0].eu = circular;
    assert.throws(() => exportarJson(circular), RangeError);
});

test('[UC-PLANO-006] o módulo é puro e genérico: sem disco, processo, relógio, sorteio ou nome de cliente', () => {
    const fonte = fs.readFileSync(ARQUIVO, 'utf8');
    for (const proibido of [/\brequire\s*\(/, /\bfrom\s+['"](node:)?(fs|path|process|child_process)['"]/, /\bprocess\./,
        /Date\.now\(/, /new Date\(\s*\)/, /Math\.random\(/, /\bfetch\(/, /Object\.groupBy|Iterator\.from|\.union\(/]) {
        assert.doesNotMatch(fonte, proibido, String(proibido));
    }
    assert.doesNotMatch(fonte, /senai|msep|learn4us/i);
    assert.ok(fonte.split('\n').length <= 800, 'arquivo novo com até 800 linhas');
});
