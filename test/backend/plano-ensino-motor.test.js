// Motor do Plano de Ensino, fachada (backend/utils/planoEnsino/index.mjs): conferirPlano junta as
// conferências V01 a V15 do gerador do Word e as regras V16 a V28 do iClass. Nos dois exemplos e
// nos 62 casos de test/fixtures/plano-ensino, o relatório do gerador sai literal, nenhuma mensagem
// se repete e gerar o Word, enviar e aprovar batem com o código de saída do gerador real
// (esperado/*.json, saida_cli) e com a V25 (especificação, seção 6 e critério de aceite 6). Mais as
// propriedades cruzadas (operações da 5.14, importar e exportar) e as guardas do motor: sem nome do
// cliente, sem arquivo acima de 800 linhas, sem disco, processo, relógio ou sorteio.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = (arquivo = 'index.mjs') => import(pathToFileURL(path.join(MOTOR, arquivo)).href);
const lerTexto = relativo => fs.readFileSync(path.join(FIXTURES, relativo), 'utf8').replace(/^\ufeff/, '');
const lerJson = relativo => JSON.parse(lerTexto(relativo));

// os.path.isfile com o gerador rodando na pasta das fixtures (LEIAME de lá, "Logotipo").
function logoExiste(caminho) {
    try {
        return fs.statSync(path.resolve(FIXTURES, caminho)).isFile();
    } catch {
        return false;
    }
}

// Os planos de esperado/ (os que têm "arquivo"): o exemplo __com-logo é o exemplo com o logo_path
// da variante. O texto vai como contexto.textoJson, como a tela faz com o arquivo importado.
function planos() {
    const pasta = path.join(FIXTURES, 'esperado');
    return fs.readdirSync(pasta).sort()
        .map(nome => ({ nome: nome.replace(/\.json$/, ''), esperado: JSON.parse(fs.readFileSync(path.join(pasta, nome), 'utf8')) }))
        .filter(({ esperado }) => typeof esperado.arquivo === 'string')
        .map(({ nome, esperado }) => {
            const texto = lerTexto(esperado.arquivo);
            const plano = JSON.parse(texto);
            if (esperado.variante) plano.meta.marca.logo_path = /logo_path = (.+)$/.exec(esperado.variante)[1];
            return { nome, esperado, texto, plano };
        });
}

const BLOQUEIAM_ENVIO_NO_ICLASS = ['V16', 'V17', 'V18', 'V25'];
const grave = x => x.nivel !== 'aviso' && x.nivel !== 'pendencia';
const chave = x => `${x.regra}|${x.caminho}|${x.mensagem}`;

// O que a seção 6 exige, conferido pelo resultado de cada caso (o explícito fica no teste seguinte).
test('[UC-PLANO-008] fachada: conferirPlano nos 66 planos dá o relatório do gerador sem repetir mensagem', async () => {
    const M = await carregar();
    const { verificarInteiros } = M;
    const lista = planos();
    assert.equal(lista.length, 66);
    for (const { nome, esperado, texto, plano } of lista) {
        const r = M.conferirPlano(plano, { textoJson: esperado.variante ? undefined : texto, logoExiste });
        assert.deepStrictEqual(Object.keys(r.porRegra), M.REGRAS_DA_ESPEC, `${nome}: porRegra com as 28 regras`);
        const todos = Object.values(r.porRegra).flat();
        assert.equal(new Set(todos.map(chave)).size, todos.length, `${nome}: nenhuma mensagem repetida`);
        assert.equal(r.errosGraves.length + r.avisos.length + r.pendencias.length, todos.length, `${nome}: cada item numa lista`);
        for (const x of todos) {
            assert.ok(['gerador', 'iclass'].includes(x.conferencia), `${nome}: ${x.regra}`);
            assert.ok(typeof x.mensagem === 'string' && x.mensagem && typeof x.caminho === 'string', `${nome}: ${x.regra}`);
            assert.equal(r.porRegra[x.regra].includes(x), true);
        }
        // O aviso do asterisco do gerador vira a V26 das regras, campo a campo (mesma lista).
        assert.equal(r.porRegra.V26.filter(x => x.conferencia === 'gerador').length, 0, nome);

        if (esperado.validar.erro) {
            // f3_encontros_string (TypeError), l_sem_id_criterio (KeyError) e os pa_ com
            // OverflowError e ValueError: o gerador para com Traceback, código 1, sem Word.
            assert.equal(r.gerador.excecao, esperado.validar.erro, nome);
            assert.deepStrictEqual([r.tabela, r.notaFinal, r.gerador.codigoSaida], [[], null, 1], nome);
            assert.ok(r.errosGraves.some(x => x.regra === 'V16' && x.conferencia === 'gerador' && x.caminho === ''), nome);
            continue;
        }
        assert.equal(r.gerador.excecao, null, nome);
        if (verificarInteiros(texto).length) {
            // f_carga_float e f4_aula_carga_float: o JSON.parse esconde o 80.0 do gerador; a V16 acha
            // no texto (o literal do gerador com "80.0" é conferido em plano-ensino-conferencia).
            assert.ok(r.porRegra.V16.some(x => /parte decimal/.test(x.mensagem)), nome);
            continue;
        }
        const v = esperado.validar;
        assert.deepStrictEqual(r.gerador.erros, v.erros, `${nome}: erros do gerador`);
        assert.deepStrictEqual(r.gerador.avisos, v.avisos, `${nome}: avisos do gerador`);
        assert.deepStrictEqual(r.tabela.map(l => [l.item, l.resultado, l.situacao]), v.tabela, `${nome}: tabela`);
        assert.deepStrictEqual(r.tabela.map(l => l.regras), M.LINHAS_TABELA.map(l => [...l.regras]), `${nome}: regras das linhas`);
        if (!esperado.word.erro) assert.equal(r.notaFinal, esperado.word.nota_validacao, `${nome}: nota final`);
        assert.equal(r.gerador.codigoSaida, v.erros.length ? 1 : 0, nome);
        // Itens do gerador: erros literais e na ordem; avisos e pendências sem o do asterisco.
        assert.deepStrictEqual(r.errosGraves.filter(x => x.conferencia === 'gerador').map(x => x.mensagem), v.erros, nome);
        const doGerador = [...r.avisos, ...r.pendencias].filter(x => x.conferencia === 'gerador' && x.regra !== 'V15');
        const asterisco = v.avisos.filter(a => a.startsWith('Asterisco que não vira ênfase'));
        assert.deepStrictEqual(doGerador.map(x => x.mensagem).sort(), v.avisos.filter(a => !asterisco.includes(a)).sort(), nome);
        assert.deepStrictEqual(r.porRegra.V26.map(x => x.caminho), esperado.asteriscos_soltos, `${nome}: V26`);
        // Pendências (V13, V14, V15): a contagem da tela bate com a do gerador (critério 3). As
        // linhas pendentes dentro de um campo "linhas" vêm à parte (conferencia 'iclass', 5.10).
        const v14 = r.porRegra.V14.filter(x => x.conferencia === 'gerador');
        assert.deepStrictEqual(v14.length ? v14[0].caminhos : [], esperado.contar_pendentes, `${nome}: V14`);
        assert.deepStrictEqual(v14.map(x => x.nivel), v14.length ? ['pendencia'] : [], nome);
        assert.ok(r.porRegra.V14.every(x => x.nivel === 'pendencia' && r.pendencias.includes(x)), nome);
        const linhaAprov = v.tabela.find(l => l[0] === 'Aprovação');
        assert.deepStrictEqual(r.porRegra.V15.map(x => x.mensagem), linhaAprov[2] === 'Pendente' ? [linhaAprov[1]] : [], nome);
        const linhaLogo = v.tabela.find(l => l[0] === 'Logotipo do cliente');
        assert.equal(r.porRegra.V13.length, linhaLogo[2] === 'Pendente' ? 1 : 0, `${nome}: V13`);
        // A V13 (logotipo) é "Pendência" na seção 6: vai para pendencias, não para avisos.
        assert.ok(r.porRegra.V13.every(x => x.nivel === 'pendencia' && r.pendencias.includes(x) && !r.avisos.includes(x)), `${nome}: V13`);
    }
});

// Os planos que podem gerar o Word e os que podem ser enviados, pela seção 6. O Word sai também com
// erro grave em V01 a V12 ("para conferência", marcado "não enviar"); V16 e V25 o impedem.
// p3_data_inexistente: a data da decisão 31/02 é aviso da V23 (a V16 é só esquema e inteiros).
const PODEM_ENVIAR = [
    'bom', 'c2_lacuna', 'c2b_lacuna_soma_ok', 'h_modelo_definido', 'i_asterisco', 'j_heranca_min', 'lpv', 'lpv__com-logo',
    'minimo', 'minimo__com-logo', 'o2_logo_invalido', 'o3_logo_valido', 'o4_logo_relativo', 'o_logo_inexistente',
    'p3_data_inexistente', 'u_arq_titulo_caps_divergem', 'z2_num_alunos_int', 'z7_controle_min',
];
const SO_WORD = [
    'a1_encontro_a_menos_cru', 'a2_encontro_a_menos_coerente', 'a3_encontros19_carga80', 'b_CS03_sem_encontro', 'c_bloco_3h40',
    'd_criterio_R8', 'k_ordem_trocada', 'mu_ordem_v03_v11', 'mu_referencias_fora_da_sa', 'r_K_inexistente_aula', 's_CB07',
    't_num_sas_4', 'v_I9', 'z3_hpe3', 'z5_bloco_inicio_10_sobreposicao',
];
// 7.2: o docente envia só destes estados; a coordenação decide só "Em validação".
const ENVIA_DE = ['Rascunho', 'Devolvido para ajustes'];
// O gerador não faz o Word, mas a conferência não tem como saber: o BOM é do arquivo (a importação
// tira, com aviso) e a imagem inválida é do arquivo do logo (o cadastro confere, 5.1).
const WORD_FALHA_FORA_DA_CONFERENCIA = ['bom', 'o2_logo_invalido'];

test('[UC-PLANO-008] fachada: gerar o Word, enviar e aprovar batem com o código de saída do gerador e com a V25', async () => {
    const M = await carregar();
    const podeWord = [];
    const podeEnviar = [];
    for (const { nome, esperado, texto, plano } of planos()) {
        const r = M.conferirPlano(plano, { textoJson: esperado.variante ? undefined : texto, logoExiste });
        const { codigo, docx_gerado: docx } = esperado.saida_cli;
        if (r.podeGerarWord) podeWord.push(nome);
        if (r.podeEnviar) podeEnviar.push(nome);
        assert.ok(!r.podeEnviar || r.podeGerarWord, `${nome}: enviar exige gerar o Word`);
        // Nenhum plano das fixtures está "Em validação": a coordenação não decide nenhum (7.2).
        assert.equal(r.podeAprovar, false, nome);
        assert.deepStrictEqual(r.bloqueios.aprovar.filter(x => x.regra === 'estado').map(x => x.caminho), ['meta.status'], nome);
        // Critério 6: com erro grave do gerador (código 1) não se envia; sem ele, só V16, V17, V18 e V25.
        const iclassBloqueia = BLOQUEIAM_ENVIO_NO_ICLASS.some(regra => r.porRegra[regra].some(grave));
        const estadoEnvia = ENVIA_DE.includes(plano.meta.status);
        assert.equal(r.podeEnviar, codigo !== 1 && !iclassBloqueia && estadoEnvia, `${nome}: enviar (código ${codigo})`);
        assert.equal(r.podeGerarWord, !['V16', 'V25'].some(regra => r.porRegra[regra].some(grave)), `${nome}: Word`);
        if (codigo === 1 && !docx) assert.equal(r.podeGerarWord, false, `${nome}: o gerador parou`);
        if (r.podeGerarWord && !docx) assert.ok(WORD_FALHA_FORA_DA_CONFERENCIA.includes(nome), `${nome}: Word que o gerador não faz`);
        if (codigo === 0) assert.equal(r.errosGraves.filter(x => x.conferencia === 'gerador').length, 0, nome);
        assert.deepStrictEqual(r.bloqueios.gerarWord.map(x => x.regra).filter(x => !['V16', 'V25'].includes(x)), [], nome);
        // V25 só no caso com CT01, e ela sozinha já impede o Word e o envio.
        assert.equal(r.porRegra.V25.length > 0, nome === 'e_CT01', `${nome}: V25`);
    }
    assert.deepStrictEqual(podeEnviar, PODEM_ENVIAR);
    assert.deepStrictEqual(podeWord, [...PODEM_ENVIAR, ...SO_WORD].sort());

    // V25 sozinha (ementa de Capacidades Técnicas, plano sem CT): o gerador sai com código 0, o
    // iClass não gera o Word nem envia.
    const lpv = lerJson('entrada/lpv.json');
    const ct = M.conferirPlano(lpv, { ementa: { tipoCapacidades: 'tecnicas' } });
    assert.deepStrictEqual([ct.gerador.codigoSaida, ct.podeGerarWord, ct.podeEnviar, ct.podeAprovar], [0, false, false, false]);
    assert.deepStrictEqual(ct.errosGraves.map(x => x.regra), ['V25']);
    // V17 (campo "Sim" pendente) impede só o envio; V24 só a aprovação, no plano da turma.
    const g = M.conferirPlano(lerJson('casos/g_marca_apreencher.json'), {});
    assert.ok(g.porRegra.V17.length && g.porRegra.V16.length && !g.podeEnviar);
    for (const exemplo of ['minimo', 'lpv']) {
        const p = lerJson(`entrada/${exemplo}.json`);
        const emValidacao = { ...p, meta: { ...p.meta, status: 'Em validação' } };
        const modelo = M.conferirPlano(emValidacao, { tipo: 'modelo' });
        const turma = M.conferirPlano(emValidacao, { tipo: 'turma' });
        assert.deepStrictEqual([modelo.podeGerarWord, modelo.podeEnviar, modelo.podeAprovar], [true, false, true], exemplo);
        assert.deepStrictEqual([turma.podeGerarWord, turma.podeEnviar, turma.podeAprovar], [true, false, false], exemplo);
        assert.ok(turma.bloqueios.aprovar.length && turma.bloqueios.aprovar.every(x => x.regra === 'V24' && x.nivel === 'erro_aprovar'), exemplo);
        assert.deepStrictEqual(M.conferirPlano(emValidacao, { tipoPlano: 'turma' }).bloqueios.aprovar, turma.bloqueios.aprovar, `${exemplo}: tipoPlano = tipo`);
        // Em "Rascunho" (o exemplo), o docente envia e a coordenação ainda não decide.
        const rascunho = M.conferirPlano(p, { tipo: 'modelo' });
        assert.deepStrictEqual([rascunho.podeGerarWord, rascunho.podeEnviar, rascunho.podeAprovar], [true, true, false], exemplo);
    }
});

test('[UC-PLANO-008] fachada: o estado do plano decide quem envia e quem aprova (7.2); aprovado é só consulta', async () => {
    const M = await carregar();
    const p = lerJson('entrada/minimo.json');
    const com = status => M.conferirPlano({ ...p, meta: { ...p.meta, status } }, { tipo: 'modelo' });
    const acoes = r => [r.podeGerarWord, r.podeEnviar, r.podeAprovar];
    assert.deepStrictEqual(acoes(com('Rascunho')), [true, true, false]);
    assert.deepStrictEqual(acoes(com('Devolvido para ajustes')), [true, true, false]);
    assert.deepStrictEqual(acoes(com('Em validação')), [true, false, true]);
    // Aprovado de verdade: v1.0 e as duas decisões registradas (o esquema exige, V16).
    const aprovado = M.conferirPlano({
        ...p, meta: { ...p.meta, status: 'Aprovado', versao: 'v1.0' },
        aprovacao: p.aprovacao.map(a => ({ ...a, nome: 'Fulano', data: '10/03/2026', decisao: 'Aprovado', ressalvas: 'Nenhuma.' })),
    }, { tipo: 'modelo' });
    assert.deepStrictEqual(acoes(aprovado), [true, false, false]);
    assert.deepStrictEqual(aprovado.errosGraves, []);
    assert.deepStrictEqual(aprovado.bloqueios.enviar, [{ regra: 'estado', nivel: 'erro', caminho: 'meta.status', conferencia: 'iclass',
        mensagem: 'O plano está "Aprovado": só se envia para validação um plano "Rascunho" ou "Devolvido para ajustes" (7.2). '
            + 'Plano aprovado é só consulta: para mudar, abra uma nova versão.' }]);
    assert.match(aprovado.bloqueios.aprovar[0].mensagem, /^O plano está "Aprovado": a coordenação só decide sobre um plano "Em validação"/);
    // O item do estado não é regra da seção 6: fica fora de porRegra, dos erros graves e das listas.
    assert.ok(!Object.values(aprovado.porRegra).flat().some(x => x.regra === 'estado'));
    assert.ok(!aprovado.errosGraves.some(x => x.regra === 'estado'));
    // Sem status (ou plano que não é objeto), ninguém envia nem aprova.
    const { status: _s, ...semStatus } = p.meta;
    assert.match(M.conferirPlano({ ...p, meta: semStatus }).bloqueios.enviar.at(-1).mensagem, /^O plano não tem status:/);
});

test('[UC-PLANO-008] fachada: logo do cadastro na cópia do gerador, contexto da importação e plano estragado', async () => {
    const M = await carregar();
    const lpv = lerJson('entrada/lpv.json');
    const comLogo = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'esperado', 'lpv__com-logo.json'), 'utf8'));
    // 5.1: o JSON guardado tem logo_path null; contexto.logoPath vai só na cópia que o gerador confere.
    const r = M.conferirPlano(lpv, { logoPath: 'logo-teste.png', logoExiste });
    assert.deepStrictEqual(r.tabela.map(l => [l.item, l.resultado, l.situacao]), comLogo.validar.tabela);
    // V14 do gerador, a linha "A preencher" do registro (5.10, à parte) e a V15.
    assert.deepStrictEqual(r.pendencias.map(x => [x.regra, x.conferencia, x.caminho]), [['V14', 'gerador', 'identificacao.instituicao_unidade'],
        ['V14', 'iclass', 'avaliacao.registro'], ['V15', 'gerador', 'aprovacao[0].decisao']]);
    assert.equal(r.pendencias[1].linha, 3);
    assert.equal(lpv.meta.marca.logo_path, null, 'o plano recebido não muda');
    assert.equal(M.conferirPlano(lpv, { logoPath: 'nao-existe.png', logoExiste }).porRegra.V13[0].mensagem,
        'logo_path não encontrado (nao-existe.png); o cabeçalho sai com o marcador.');

    // O mesmo contexto da importação (tipo e ementa como pedaço de plano) serve à conferência.
    const ementa = {
        identificacao: { sigla: lpv.identificacao.sigla },
        capacidades_basicas: lpv.capacidades_basicas.map(c => ({ ...c, conhecimentos_relacionados: c.id === 'CB01' ? ['K9'] : [] })),
    };
    const contexto = { tipo: 'turma', ementa };
    assert.deepStrictEqual(M.importarJson(lerTexto('entrada/lpv.json'), contexto).erros, []);
    const c = M.conferirPlano(lpv, contexto);
    assert.ok(c.porRegra.V28.length > 0 && c.porRegra.V28.every(x => /CB01/.test(x.mensagem)), 'V28 pela ementa da importação');
    assert.ok(c.porRegra.V24.length > 0, 'V24 com tipo da importação');
    const tecnica = M.conferirPlano(lpv, { ementa: { capacidades_tecnicas: [{ id: 'CT01', texto: 'x' }] } });
    assert.deepStrictEqual(tecnica.errosGraves.map(x => x.regra), ['V25']);

    // Plano que não é objeto ou que derruba o gerador: resultado sem exceção, tudo bloqueado.
    for (const ruim of [null, [], 7, 'plano', {}, { sas: null }]) {
        const x = M.conferirPlano(ruim, {});
        assert.deepStrictEqual([x.podeGerarWord, x.podeEnviar, x.podeAprovar], [false, false, false], JSON.stringify(ruim));
    }
    const ciclo = lerJson('entrada/minimo.json');
    ciclo.conhecimentos[0].filhos[0].id = 'K1'; // o gerador não termina (ancestrais() em ciclo)
    const rc = M.conferirPlano(ciclo, {});
    assert.equal(rc.gerador.excecao, 'RecursionError');
    assert.match(rc.errosGraves[0].mensagem, /ciclo/);
    // Entrada congelada: a fachada não muda o plano nem o contexto.
    const congelado = JSON.parse(JSON.stringify(lpv), (_k, v) => (v && typeof v === 'object' ? Object.freeze(v) : v));
    const ctx = Object.freeze({ tipo: 'turma', logoPath: 'logo-teste.png', logoExiste });
    assert.deepStrictEqual(M.conferirPlano(congelado, ctx), M.conferirPlano(congelado, ctx));
});

test('[UC-PLANO-008] fachada: plano fundo demais, circular ou com encontros demais não derruba a conferência', async () => {
    const M = await carregar();
    const { MAXIMO_ENCONTROS, conferirComoGerador } = await carregar('conferenciaGerador.mjs');
    // Árvore de conhecimentos com 5 mil níveis (JSON válido) e um objeto que contém a si mesmo: as
    // conferências descem o plano por recursão; sai um item V16 só, sem estourar a pilha.
    const fundo = lerJson('entrada/minimo.json');
    let no = { id: 'K3', texto: 'x' };
    for (let i = 0; i < 5000; i += 1) no = { id: 'K3', texto: 'x', filhos: [no] };
    fundo.conhecimentos.push(no);
    const circular = lerJson('entrada/minimo.json');
    circular.sas[0].aulas[0].eu = circular;
    for (const [nome, plano] of [['fundo', fundo], ['circular', circular]]) {
        const r = M.conferirPlano(plano, { tipo: 'turma' });
        assert.deepStrictEqual(r.errosGraves.map(x => [x.regra, x.caminho]), [['V16', '']], nome);
        assert.match(r.errosGraves[0].mensagem, /mais de 100 níveis/, nome);
        assert.deepStrictEqual([r.podeGerarWord, r.podeEnviar, r.podeAprovar, r.gerador.codigoSaida], [false, false, false, 1], nome);
        const regras = M.conferirRegrasIclass(plano, { tipo: 'turma' });
        assert.deepStrictEqual(regras.map(x => [x.regra, x.nivel, x.caminho]), [['V16', 'erro', '']], nome);
        assert.equal(regras[0].mensagem, r.errosGraves[0].mensagem, nome);
    }
    // encontros acima de MAXIMO_ENCONTROS: o gerador montaria a lista 1..N inteira; o motor para
    // com MemoryError, que vira V16, sem travar. No limite, ainda confere (V01 e V03).
    assert.equal(MAXIMO_ENCONTROS, 100000);
    const muitos = lerJson('entrada/minimo.json');
    muitos.identificacao.encontros = MAXIMO_ENCONTROS + 1;
    assert.throws(() => conferirComoGerador(muitos), e => e.name === 'MemoryError');
    const r = M.conferirPlano(muitos, {});
    assert.equal(r.gerador.excecao, 'MemoryError');
    assert.ok(r.porRegra.V16.some(x => x.excecao === 'MemoryError'), 'item V16 da exceção');
    assert.equal(r.podeGerarWord, false);
    muitos.identificacao.encontros = MAXIMO_ENCONTROS;
    const limite = conferirComoGerador(muitos);
    assert.deepStrictEqual(limite.detalhes.filter(d => d.tipo === 'erro').map(d => d.regra), ['V01', 'V03']);
});

// Erros que cada operação da 5.14 deixa até o docente completar: a soma e a sequência mudam até
// redistribuir (V02, V03); encontro novo vem vazio (blocos sem tempo, V08; listas vazias, V16;
// textos "A preencher", V17); o que sai pode deixar capacidade ou conhecimento sem encontro (V05,
// V06); critério sem resultado ou sem capacidade fica com V09 e null (V16). As outras operações
// não deixam erro nenhum.
const SALDO = ['V02', 'V03'];
const VAZIO = ['V08', 'V16', 'V17'];
const PERDA = ['V05', 'V06'];
function operacoes(O, p) {
    const ids = p.sas.map(s => s.id);
    const sa2 = p.sas[1];
    return [
        ['reordenarSas', [], () => O.reordenarSas(p, { ordem: [...ids].reverse() })],
        ['moverSa', [], () => O.moverSa(p, { sa: ids[ids.length - 1], posicao: 0 })],
        ['inserirSa', [...SALDO, ...VAZIO], () => O.inserirSa(p, { posicao: 1, numEncontros: 2 })],
        ['duplicarSa', SALDO, () => O.duplicarSa(p, { sa: 'SA01' })],
        ['excluirSa', [...SALDO, ...PERDA], () => O.excluirSa(p, { sa: 'SA01' })],
        ['mudarHorasPorEncontro', [...SALDO, 'V08'], () => O.mudarHorasPorEncontro(p, { horas: 2 })],
        ['definirEncontrosDaSa (aumentar)', [...SALDO, ...VAZIO], () => O.definirEncontrosDaSa(p, { sa: 'SA01', quantidade: p.sas[0].aulas.length + 2 })],
        ['definirEncontrosDaSa (reduzir)', [...SALDO, ...PERDA], () => O.definirEncontrosDaSa(p, { sa: 'SA02', quantidade: 1 })],
        ['inserirEncontro', [...SALDO, ...VAZIO], () => O.inserirEncontro(p, { sa: 'SA01', posicao: 0 })],
        ['duplicarEncontro', SALDO, () => O.duplicarEncontro(p, { n: 2 })],
        ['moverEncontro (mesma SA)', [], () => O.moverEncontro(p, { n: 1, posicao: 1 })],
        ['moverEncontro (outra SA)', [...PERDA, 'V16'], () => O.moverEncontro(p, { n: 1, sa: 'SA02', posicao: 0 })],
        ['excluirEncontro', [...SALDO, ...PERDA], () => O.excluirEncontro(p, { n: 1 })],
        ['inserirItem (resultado)', [], () => O.inserirItem(p, { sa: 'SA02', lista: 'resultados_esperados', posicao: 0, item: { texto: 'Novo.' } })],
        ['inserirItem (critério)', [], () => O.inserirItem(p, { sa: 'SA02', lista: 'criterios', posicao: 0, item: { resultado: 'R1', capacidade: sa2.capacidades[0], criterio: 'Novo.', tipo: 'critico' } })],
        ['inserirItem (instrumento)', [], () => O.inserirItem(p, { sa: 'SA02', lista: 'instrumentos', posicao: 0, item: { nome: 'Novo', descricao: 'Novo instrumento.' } })],
        ['moverItem (resultado)', [], () => O.moverItem(p, { sa: 'SA02', lista: 'resultados_esperados', id: 'R1', posicao: 1 })],
        ['moverItem (critério)', [], () => O.moverItem(p, { sa: 'SA02', lista: 'criterios', id: 'SA02-C1', posicao: sa2.criterios.length - 1 })],
        ['moverItem (instrumento)', [], () => O.moverItem(p, { sa: 'SA02', lista: 'instrumentos', id: 'I1', posicao: 1 })],
        ['excluirResultado', ['V09', 'V16'], () => O.excluirResultado(p, { sa: 'SA02', id: 'R1' })],
        ['excluirCriterio', ['V16'], () => O.excluirCriterio(p, { sa: 'SA02', id: 'SA02-C1' })],
        ['excluirInstrumento', ['V16'], () => O.excluirInstrumento(p, { sa: 'SA02', id: 'I1' })],
        ['tirarCapacidadeDaSa', ['V05', 'V09', 'V16'], () => O.tirarCapacidadeDaSa(p, { sa: 'SA02', id: sa2.capacidades[0] })],
        ['tirarConhecimentoDaSa', ['V06', 'V16'], () => O.tirarConhecimentoDaSa(p, { sa: 'SA02', id: sa2.conhecimentos[0] })],
    ];
}

test('[UC-PLANO-002] operações: o plano continua válido no esquema e sem erro novo fora do que a 5.14 prevê', async () => {
    const M = await carregar();
    const O = M.operacoes;
    for (const exemplo of ['minimo', 'lpv']) {
        const plano = lerJson(`entrada/${exemplo}.json`);
        const antes = new Set(M.conferirPlano(plano).errosGraves.map(chave));
        assert.equal(antes.size, 0, `${exemplo}: o exemplo começa sem erro grave`);
        const testadas = new Set();
        for (const [rotulo, permitidas, rodar] of operacoes(O, plano)) {
            const { plano: novo } = rodar();
            testadas.add(rotulo.split(' ')[0]);
            const r = M.conferirPlano(novo);
            const novas = r.errosGraves.filter(x => !antes.has(chave(x)));
            const fora = novas.filter(x => !permitidas.includes(x.regra));
            assert.deepStrictEqual(fora.map(x => `${x.regra} ${x.mensagem}`), [], `${exemplo} ${rotulo}`);
            if (!permitidas.includes('V16')) assert.ok(M.validarEsquema(novo).valido, `${exemplo} ${rotulo}: esquema`);
            if (!permitidas.length) assert.ok(r.podeEnviar, `${exemplo} ${rotulo}: pode enviar`);
            assert.deepStrictEqual(M.conferirCalculados(novo), [], `${exemplo} ${rotulo}: calculados`);
        }
        const exportadas = Object.keys(O).filter(k => typeof O[k] === 'function' && !/^nov[oa]|^excluirItem$/.test(k));
        assert.deepStrictEqual([...testadas].sort(), exportadas.sort(), `${exemplo}: toda operação`);
    }
});

test('[UC-PLANO-002] operações: ida e volta devolve o plano exato, válido e sem erro', async () => {
    const M = await carregar();
    const O = M.operacoes;
    for (const exemplo of ['minimo', 'lpv']) {
        const p = lerJson(`entrada/${exemplo}.json`);
        const n = p.sas.length;
        const ultima = p.sas[n - 1].id;
        const aulas1 = p.sas[0].aulas.length;
        const de = r => r.plano;
        const voltas = {
            'reordenar duas vezes': () => de(O.reordenarSas(de(O.reordenarSas(p, { ordem: p.sas.map(s => s.id).reverse() })), { ordem: p.sas.map(s => s.id).reverse() })),
            'mover a SA e voltar': () => de(O.moverSa(de(O.moverSa(p, { sa: ultima, posicao: 0 })), { sa: 'SA01', posicao: n - 1 })),
            'duplicar a SA e excluir a cópia': () => de(O.excluirSa(de(O.duplicarSa(p, { sa: 'SA01' })), { sa: 'SA02' })),
            'inserir SA e excluir': () => de(O.excluirSa(de(O.inserirSa(p, { posicao: 1, numEncontros: 2 })), { sa: 'SA02' })),
            'horas por encontro 2 e de volta 4': () => de(O.mudarHorasPorEncontro(de(O.mudarHorasPorEncontro(p, { horas: 2 })), { horas: 4 })),
            'mais 2 encontros e de volta': () => de(O.definirEncontrosDaSa(de(O.definirEncontrosDaSa(p, { sa: 'SA01', quantidade: aulas1 + 2 })), { sa: 'SA01', quantidade: aulas1 })),
            'duplicar o encontro e excluir a cópia': () => de(O.excluirEncontro(de(O.duplicarEncontro(p, { n: 2 })), { n: 3 })),
            'inserir encontro e excluir': () => de(O.excluirEncontro(de(O.inserirEncontro(p, { sa: 'SA01', posicao: 0 })), { n: 1 })),
            'mover o encontro e voltar': () => de(O.moverEncontro(de(O.moverEncontro(p, { n: 1, posicao: 1 })), { n: 2, posicao: 0 })),
            'inserir resultado e excluir': () => de(O.excluirResultado(de(O.inserirItem(p, { sa: 'SA02', lista: 'resultados_esperados', posicao: 0, item: { texto: 'Novo.' } })), { sa: 'SA02', id: 'R1' })),
            'mover o critério e voltar': () => de(O.moverItem(de(O.moverItem(p, { sa: 'SA02', lista: 'criterios', id: 'SA02-C1', posicao: 1 })), { sa: 'SA02', lista: 'criterios', id: 'SA02-C2', posicao: 0 })),
        };
        for (const [rotulo, rodar] of Object.entries(voltas)) {
            const volta = rodar();
            assert.deepStrictEqual(volta, p, `${exemplo}: ${rotulo}`);
            assert.equal(M.exportarJson(volta), lerTexto(`entrada/${exemplo}.json`), `${exemplo}: ${rotulo} (texto)`);
        }
    }
});

test('[UC-PLANO-006] importar e exportar: exportarJson(importarJson(x).plano) é estável em todos os arquivos aceitos', async () => {
    const M = await carregar();
    const arquivos = ['entrada/minimo.json', 'entrada/lpv.json',
        ...fs.readdirSync(path.join(FIXTURES, 'casos')).filter(n => n.endsWith('.json')).sort().map(n => `casos/${n}`)];
    let aceitos = 0;
    for (const relativo of arquivos) {
        const bruto = fs.readFileSync(path.join(FIXTURES, relativo));
        const r = M.importarJson(bruto);
        if (!r.plano) continue;
        aceitos += 1;
        const texto = M.exportarJson(r.plano);
        assert.deepStrictEqual(JSON.parse(texto), r.plano, `${relativo}: o texto exportado é o plano importado`);
        const de_novo = M.importarJson(texto);
        assert.deepStrictEqual(de_novo.erros, [], relativo);
        assert.equal(M.exportarJson(de_novo.plano), texto, `${relativo}: segunda volta igual`);
        assert.ok(M.validarEsquema(JSON.parse(texto)).valido, `${relativo}: esquema`);
        assert.deepStrictEqual(M.conferirPlano(de_novo.plano, { textoJson: texto }), M.conferirPlano(r.plano, { textoJson: texto }),
            `${relativo}: a conferência não muda na volta`);
        if (relativo.startsWith('entrada/')) assert.equal(texto, lerTexto(relativo), `${relativo}: byte a byte (aceite 11.1)`);
    }
    // 22 casos de antes, mais c2b e z5 (tempo regravado pelas durações, 5.8), pa_logo_path_2_31
    // (logo_path descartado, 5.1) e pa_substituto_solto (a limpeza da 5.0 tira a metade solta).
    assert.equal(aceitos, 28, 'os 2 exemplos e os 26 casos que a importação aceita');
});

test('[UC-PLANO-008] fachada: conferirPlano em tempo real com texto colado enorme (200 mil espaços, asteriscos)', async () => {
    const M = await carregar();
    const p = lerJson('entrada/lpv.json');
    p.sas[0].desafio = `Desafio${' '.repeat(200000)}fim`;
    p.sas[1].desafio = `Desafio com *ênfase* e um * solto. `.repeat(5000);
    M.conferirPlano(p);
    const inicio = performance.now();
    const r = M.conferirPlano(p);
    const ms = performance.now() - inicio;
    // Antes, 40 mil espaços levavam a conferência a 3 s (strip quadrático); hoje são milissegundos.
    assert.ok(ms < 2000, `${Math.round(ms)} ms`);
    assert.ok(r.porRegra.V26.some(x => x.caminho === 'sas[1].desafio'), 'o asterisco solto é avisado');
    assert.ok(r.porRegra.V22.some(x => x.caminho === 'sas[0].desafio'), 'o tamanho visível é medido');
});

test('[UC-PLANO-008] fachada: reexporta as mesmas funções dos módulos', async () => {
    const M = await carregar();
    const pares = {
        'calculos.mjs': ['calcularPlano', 'conferirCalculados', 'calcularPlanoComMapa', 'normalizarTempo'],
        'importarExportar.mjs': ['importarJson', 'exportarJson', 'prepararExportacao'],
        'esquema.mjs': ['validarEsquema', 'verificarInteiros'],
        'texto.mjs': ['lerEnfase', 'escreverEnfase', 'limparTexto', 'NumeroDecimal'],
        'conferenciaGerador.mjs': ['conferirComoGerador', 'codigoSaida'],
        'regrasIclass.mjs': ['conferirRegrasIclass', 'bloqueiosDe'],
        'arvoreK.mjs': ['ArvoreK', 'numerarConhecimentos'],
    };
    for (const [arquivo, nomes] of Object.entries(pares)) {
        const modulo = await carregar(arquivo);
        for (const nome of nomes) assert.equal(M[nome], modulo[nome], `${nome} de ${arquivo}`);
    }
    assert.deepStrictEqual(Object.keys(M.operacoes).sort(), Object.keys(await carregar('operacoes.mjs')).sort());
    assert.deepStrictEqual(Object.keys(M.catalogo).sort(), Object.keys(await carregar('catalogo.mjs')).sort());
    assert.equal(M.esquemaPlano, (await carregar('esquemaPlano.mjs')).default);
    for (const [nome, valor] of Object.entries(M)) assert.notEqual(valor, undefined, nome);
    assert.equal(typeof M.conferirPlano, 'function');
});

// ---------------------------------------------------------------- guardas do motor

const ARQUIVOS_DO_MOTOR = fs.readdirSync(MOTOR).sort();
const MODULOS = ARQUIVOS_DO_MOTOR.filter(n => n.endsWith('.mjs'));
const ler = nome => fs.readFileSync(path.join(MOTOR, nome), 'utf8');

test('[UC-PLANO-008] guardas: produto genérico, nenhum arquivo do motor acima de 800 linhas', () => {
    assert.ok(MODULOS.includes('index.mjs') && MODULOS.length >= 11, MODULOS.join(', '));
    assert.deepStrictEqual(ARQUIVOS_DO_MOTOR.filter(n => !n.endsWith('.mjs')), ['LEIAME.md']);
    // Só o esquema (dado do cliente, cópia byte a byte do .json) pode citar o nome dele.
    const NOMES = /senai|msep|learn4us/i;
    for (const nome of ARQUIVOS_DO_MOTOR.filter(n => n !== 'esquemaPlano.mjs')) {
        const linhas = ler(nome).split('\n').map((l, i) => `${nome}:${i + 1}: ${l.trim()}`).filter(l => NOMES.test(l));
        assert.deepStrictEqual(linhas, [], `${nome}: nome do cliente`);
    }
    for (const nome of ARQUIVOS_DO_MOTOR) {
        const linhas = ler(nome).split('\n').length - (ler(nome).endsWith('\n') ? 1 : 0);
        assert.ok(linhas <= 800, `${nome} tem ${linhas} linhas (limite 800)`);
    }
});

test('[UC-PLANO-008] guardas: módulos puros, que rodam no Node 20 e no navegador', () => {
    const PROIBIDOS = [
        [/\brequire\s*\(/, 'require'],
        [/\bmodule\.exports\b/, 'module.exports'],
        [/\bprocess\./, 'process.'],
        [/\bDate\.now\b/, 'Date.now'],
        [/\bnew\s+Date\s*\(\s*\)/, 'new Date() sem argumento'],
        [/\bMath\.random\b/, 'Math.random'],
        [/\bimport\s*\(\s*[^)\s]/, 'import() dinâmico'],
        [/\b(?:Object|Map)\.groupBy\b/, 'groupBy (Node 21)'],
        [/\.(?:union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\(/, 'métodos novos de Set (Node 22)'],
        [/\bIterator\.|\.(?:values|keys|entries)\(\)\.(?:map|filter|take|drop|flatMap|reduce|toArray|forEach|some|every|find)\(/, 'Iterator helpers (Node 22)'],
        [/\bPromise\.withResolvers\b|\bArray\.fromAsync\b/, 'API do Node 22'],
    ];
    for (const nome of MODULOS) {
        const fonte = ler(nome);
        for (const [re, oque] of PROIBIDOS) {
            const achados = fonte.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => re.test(l)).map(([i, l]) => `${nome}:${i}: ${l.trim()}`);
            assert.deepStrictEqual(achados, [], `${nome}: ${oque}`);
        }
        // import e export ... from só de outro módulo do motor ('./x.mjs'): nada de 'node:', 'fs' ou 'path'.
        for (const [, origem] of fonte.matchAll(/\b(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
            assert.match(origem, /^\.\/[A-Za-z]+\.mjs$/, `${nome}: importa ${origem}`);
            assert.ok(MODULOS.includes(origem.slice(2)), `${nome}: ${origem} existe`);
        }
    }
});
