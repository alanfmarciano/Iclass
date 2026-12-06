// Motor do Plano de Ensino, conferência V01 a V15 (backend/utils/planoEnsino/conferenciaGerador.mjs):
// o porte do validar() do gerador do Word dá os mesmos erros, avisos, tabela de validação e
// cobertura que o gerador real em todos os planos de test/fixtures/plano-ensino/esperado/ (os dois
// exemplos, com e sem logo, e os 62 casos), a mesma nota final do Word e o mesmo código de saída
// quando é a conferência que o decide. Os casos montados aqui no fim foram rodados no validar() do
// gerador (Python 3.13) e as respostas ficam escritas no teste. O motor é ESM e entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const MOTOR = path.join(ROOT, 'backend', 'utils', 'planoEnsino');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'plano-ensino');

const carregar = async () => ({
    ...(await import(pathToFileURL(path.join(MOTOR, 'conferenciaGerador.mjs')).href)),
    T: await import(pathToFileURL(path.join(MOTOR, 'texto.mjs')).href),
});

// O JSON.parse não separa 80.0 de 80, e o gerador sim: lerComoPython lê como o json.load.
const { comoJson, lerComoPython } = require('./fixtures/plano-ensino-ler-python');

const lerJson = arquivo => JSON.parse(fs.readFileSync(arquivo, 'utf8'));

// os.path.isfile com o gerador rodando nesta pasta (logo_path relativo, LEIAME "Logotipo").
function logoExiste(caminho) {
    try {
        return fs.statSync(path.resolve(FIXTURES, caminho)).isFile();
    } catch {
        return false;
    }
}

// Os planos de esperado/ (os que têm "arquivo"): [nome, esperado, plano]. O BOM sai antes, como o
// LEIAME manda (o gerador recusa o arquivo; as respostas foram calculadas sem ele). A variante
// __com-logo é o exemplo com o logo_path que ela informa.
function casosDePlano(T) {
    const pasta = path.join(FIXTURES, 'esperado');
    return fs.readdirSync(pasta).sort()
        .map(nome => [nome.replace(/\.json$/, ''), lerJson(path.join(pasta, nome))])
        .filter(([, esperado]) => typeof esperado.arquivo === 'string')
        .map(([nome, esperado]) => {
            const texto = fs.readFileSync(path.join(FIXTURES, esperado.arquivo), 'utf8');
            assert.equal(texto.charCodeAt(0) === 0xfeff, Boolean(esperado.bom), `${nome}: BOM`);
            const plano = lerComoPython(texto.replace(/^\ufeff/, ''), T.NumeroDecimal);
            if (esperado.variante) plano.meta.marca.logo_path = /logo_path = (.+)$/.exec(esperado.variante)[1];
            return [nome, esperado, plano];
        });
}

// Resultado do motor no formato do esperado/ (LEIAME, "Formato"): linha da tabela como lista e
// chaves da cobertura com os nomes do gerador. O resto já sai como o gerador grava.
function comoEsperado(r) {
    return {
        erros: r.erros,
        avisos: r.avisos,
        tabela: r.tabela.map(l => [l.item, l.resultado, l.situacao]),
        cobertura: comoJson({
            uso_cap: r.cobertura.usoCap,
            uso_k: r.cobertura.usoK,
            cobertura_k: r.cobertura.coberturaK,
            pendentes: r.cobertura.pendentes,
        }),
    };
}

function congelar(obj) {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
        Object.freeze(obj);
        Object.values(obj).forEach(congelar);
    }
    return obj;
}

test('[UC-PLANO-003] plano de ensino, conferência: erros, avisos, tabela e cobertura iguais aos do gerador em todos os planos', async () => {
    const { conferirComoGerador, LINHAS_TABELA, T } = await carregar();
    const casos = casosDePlano(T);
    assert.equal(casos.length, 66, '2 exemplos, 2 variantes com logo e 62 casos');
    let excecoes = 0;
    for (const [nome, esperado, plano] of casos) {
        assert.equal(logoExiste(esperado.logo.logo_path), esperado.logo.existe, `${nome}: logo`);
        if ('erro' in esperado.validar) {
            // O gerador quebra: f3_encontros_string (TypeError), l_sem_id_criterio (KeyError),
            // pa_int_x1c_carga_aula e pa_unicode16_digito_carga (int() recusa \x1c e o dígito do
            // Unicode 16: ValueError), pa_carga_1e400, pa_encontros_1e20 e pa_logo_path_2_31
            // (OverflowError: int(inf), range() acima de 2**63 e os.stat com fd fora de 32 bits).
            assert.throws(() => conferirComoGerador(plano, { logoExiste }), e => e.name === esperado.validar.erro, nome);
            excecoes += 1;
            continue;
        }
        const r = conferirComoGerador(plano, { logoExiste });
        assert.deepStrictEqual(comoEsperado(r), esperado.validar, nome);
        assert.deepStrictEqual(r.tabela.map(l => l.item), LINHAS_TABELA.map(l => l.item), `${nome}: linhas na ordem`);
    }
    assert.equal(excecoes, 7);
});

test('[UC-PLANO-003] plano de ensino, conferência: 80.0 só se reproduz lendo o texto do arquivo', async () => {
    const { conferirComoGerador, T } = await carregar();
    const casos = new Map(casosDePlano(T).map(([nome, esperado]) => [nome, esperado]));
    for (const nome of ['f_carga_float', 'f4_aula_carga_float']) {
        const texto = fs.readFileSync(path.join(FIXTURES, 'casos', `${nome}.json`), 'utf8');
        const r = conferirComoGerador(lerComoPython(texto, T.NumeroDecimal));
        assert.deepStrictEqual(r.erros, casos.get(nome).validar.erros, nome);
        assert.deepStrictEqual(r.tabela[0].resultado, casos.get(nome).validar.tabela[0][1], nome);
    }
    // Com JSON.parse o 80.0 vira 80 e o erro V01 do gerador some: quem importa lê o texto.
    const semDecimal = conferirComoGerador(JSON.parse(fs.readFileSync(path.join(FIXTURES, 'casos', 'f_carga_float.json'), 'utf8')));
    assert.deepStrictEqual(semDecimal.erros, []);
    assert.equal(casos.get('f_carga_float').validar.erros[0], 'Encontros x horas por encontro (20 x 4) diferente da carga da UC (80.0).');
});

test('[UC-PLANO-003] plano de ensino, conferência: codigoSaida igual ao da linha de comando quando a conferência decide', async () => {
    const { conferirComoGerador, codigoSaida, T } = await carregar();
    const vistos = { 0: 0, 1: 0, 2: 0 };
    for (const [nome, esperado, plano] of casosDePlano(T)) {
        const { codigo, relatorio } = esperado.saida_cli;
        let resultado;
        try {
            resultado = conferirComoGerador(plano, { logoExiste });
        } catch (e) {
            resultado = e;
        }
        const nosso = codigoSaida(resultado);
        vistos[codigo] += 1;
        if (codigo !== 2) {
            assert.equal(nosso, codigo, nome);
            continue;
        }
        // Código 2 não vem da conferência: JSON com BOM (o json.load recusa) ou falha ao montar o
        // Word depois da conferência (caractere de controle, fonte "A&B", logo que não é imagem,
        // metade solta de par substituto, int() da linha TOTAL com \x1f, "E" + n com n texto).
        // A conferência em si dá o código que o relatório mostra: 1 com ERRO GRAVE, 0 sem.
        if (esperado.bom) {
            assert.match(relatorio, /ERRO: não foi possível ler o JSON/, nome);
            assert.equal(nosso, 0, nome);
        } else {
            assert.match(relatorio, /ERRO: falha ao gerar o DOCX/, nome);
            const grave = /ERRO GRAVE:/.test(relatorio);
            assert.equal(grave, !/Nenhum erro grave\./.test(relatorio), nome);
            assert.equal(nosso, grave ? 1 : 0, `${nome}: a conferência em si`);
        }
    }
    assert.deepStrictEqual(vistos, { 0: 30, 1: 29, 2: 7 });
});

test('[UC-PLANO-003] plano de ensino, conferência: nota final igual à que o gerador escreve no Word', async () => {
    const { conferirComoGerador, T } = await carregar();
    let comparadas = 0;
    const notas = new Set();
    for (const [nome, esperado, plano] of casosDePlano(T)) {
        if (!esperado.word || esperado.word.nota_validacao === undefined) continue;
        assert.equal(conferirComoGerador(plano, { logoExiste }).notaFinal, esperado.word.nota_validacao, nome);
        notas.add(esperado.word.nota_validacao.includes('erro(s) grave(s)') ? 'erro' : 'ok');
        comparadas += 1;
    }
    assert.equal(comparadas, 54, 'todos menos as 7 exceções do validar() e as 5 do gerar()');
    assert.deepStrictEqual([...notas].sort(), ['erro', 'ok']);
    // Sem pendência o gerador tira só o trecho "; há campos a preencher..." (gerar(), l.1490).
    const minimo = lerJson(path.join(FIXTURES, 'entrada', 'minimo.json'));
    const preencher = o => {
        for (const [k, v] of Object.entries(o)) {
            if (typeof v === 'string' && T.pendente(v)) o[k] = 'ok';
            else if (v && typeof v === 'object') preencher(v);
        }
    };
    preencher(minimo);
    const r = conferirComoGerador(minimo);
    assert.deepStrictEqual(r.cobertura.pendentes, []);
    assert.equal(r.notaFinal, 'Resultado da validação técnica: cargas, sequência de encontros, cobertura de capacidades e '
        + 'conhecimentos e referências internas verificados na conferência técnica do plano.');
    assert.deepStrictEqual(r.tabela[13], { item: 'Campos a preencher', resultado: 'Nenhum', situacao: 'Conforme' });
    assert.deepStrictEqual(r.tabela[14], { item: 'Aprovação', resultado: 'Registrada', situacao: 'Conforme' });
});

// Campo de cada erro e aviso (fora o aviso de logo ausente e a contagem de pendências, que todo
// caso tem): [regra, tipo, caminho], na ordem do gerador.
const DETALHES = {
    a1_encontro_a_menos_cru: [['V03', 'erro', 'sas[4].encontros'], ['V03', 'erro', 'sas[4].carga'], ['V03', 'erro', 'sas']],
    a2_encontro_a_menos_coerente: [['V02', 'erro', 'sas'], ['V03', 'erro', 'sas']],
    a3_encontros19_carga80: [['V01', 'erro', 'identificacao.encontros'], ['V02', 'erro', 'sas']],
    b_CS03_sem_encontro: [['V05', 'erro', 'capacidades_socioemocionais']],
    c2b_lacuna_soma_ok: [['V08', 'aviso', 'sas[0].aulas[2].sequencia[1].tempo']],
    c_bloco_3h40: [['V08', 'erro', 'sas[0].aulas[2].sequencia']],
    d_criterio_R8: [['V09', 'erro', 'sas[0].criterios[3].resultado']],
    f2_carga_string: [['V01', 'erro', 'identificacao.carga_horaria'], ['V02', 'erro', 'sas']],
    f_carga_float: [['V01', 'erro', 'identificacao.carga_horaria']],
    i_asterisco: [['V26', 'aviso', 'sas[0].desafio']],
    j_heranca_min: [['V06', 'aviso', 'conhecimentos']],
    k_ordem_trocada: [['V03', 'erro', 'sas']],
    o_logo_inexistente: [['V13', 'aviso', 'meta.marca.logo_path']],
    r_K_inexistente_aula: [['V07', 'erro', 'sas[0].aulas[0].conhecimentos'], ['V07', 'erro', 'sas[0].aulas[0].conhecimentos']],
    s_CB07: [['V04', 'erro', 'sas[0].capacidades[4]']],
    t_num_sas_4: [['V02', 'erro', 'identificacao.num_sas']],
    v_I9: [['V10', 'erro', 'sas[0].aulas[1].instrumentos[3]']],
    w_tipo_acento: [['V09', 'erro', 'sas[0].criterios[0].tipo']],
    // 80 h não se divide por 3 h: o V01 aponta para horas_por_encontro; depois, um V03 por aula.
    z3_hpe3: [['V01', 'erro', 'identificacao.horas_por_encontro'],
        ...[4, 3, 5, 4, 4].flatMap((n, i) => Array.from({ length: n }, (_x, j) => ['V03', 'erro', `sas[${i}].aulas[${j}].carga`]))],
    z4_bloco_ilegivel: [['V08', 'erro', 'sas[0].aulas[0].sequencia[1].tempo']],
    z5_bloco_inicio_10_sobreposicao: [
        ['V08', 'aviso', 'sas[0].aulas[0].sequencia[0].tempo'], ['V08', 'aviso', 'sas[0].aulas[0].sequencia[1].tempo'],
        ['V08', 'erro', 'sas[0].aulas[0].sequencia'],
    ],
    // Encontros da arquitetura [2, 1] (o gerador compara sorted(): sem V11) e n [4, 3, 4, 3]
    // (repetidos [3, 4] ordenados, faltando [1, 2]).
    mu_ordem_v03_v11: [['V03', 'erro', 'sas[0].encontros'], ['V03', 'erro', 'sas']],
    // As mensagens da V04 (K inexistente), V09 (capacidade fora da SA), V07 (capacidade do
    // encontro), V10 (critério que não existe) e V11 ("Arquitetura sem a SA02").
    mu_referencias_fora_da_sa: [['V04', 'erro', 'sas[0].conhecimentos[1]'], ['V09', 'erro', 'sas[0].criterios[0].capacidade'],
        ['V07', 'erro', 'sas[0].aulas[0].capacidades'], ['V10', 'erro', 'sas[0].aulas[0].criterios[0]'], ['V11', 'erro', 'arquitetura']],
    // Bloco 0h00–0h00 é ilegível (V08); sem carga na aula, a V03 acusa None e a V08 mede pelas
    // horas por encontro (os blocos do encontro 3 somam 4h00: sem V08).
    mu_v08_zero_sem_carga: [['V03', 'erro', 'sas[1].carga'], ['V03', 'erro', 'sas[1].aulas[0].carga'],
        ['V08', 'erro', 'sas[0].aulas[0].sequencia[0].tempo']],
    pa_int_x1f_carga_arquitetura: [['V11', 'erro', 'arquitetura[0]']],
    pa_legenda_n_bool_float: [['V03', 'erro', 'sas[0].encontros'], ['V03', 'erro', 'sas']],
    pa_unicode16_repr: [['V03', 'erro', 'sas[0].encontros'], ['V11', 'erro', 'arquitetura[0]']],
    pa_unicode16_tempo_titulo: [['V08', 'erro', 'sas[0].aulas[0].sequencia[0].tempo']],
};

// Segue "a.b[0].c" no plano; o último trecho pode faltar (campo ausente da marca).
function existeCaminho(plano, caminho) {
    const partes = caminho.match(/[^.[\]]+|\[\d+\]/g).map(p => (p[0] === '[' ? Number(p.slice(1, -1)) : p));
    let o = plano;
    for (let i = 0; i < partes.length - 1; i += 1) {
        if (!o || typeof o !== 'object' || !(partes[i] in o)) return false;
        o = o[partes[i]];
    }
    return Boolean(o) && typeof o === 'object';
}

test('[UC-PLANO-003] plano de ensino, conferência: detalhes ligam cada erro e aviso à regra e ao campo', async () => {
    const { conferirComoGerador, T } = await carregar();
    const REGRAS = /^V(0[1-9]|1[0-5]|26)$/;
    for (const [nome, esperado, plano] of casosDePlano(T)) {
        if ('erro' in esperado.validar) continue;
        const r = conferirComoGerador(plano, { logoExiste });
        assert.deepStrictEqual(r.detalhes.filter(d => d.tipo === 'erro').map(d => d.mensagem), r.erros, nome);
        assert.deepStrictEqual(r.detalhes.filter(d => d.tipo === 'aviso').map(d => d.mensagem), r.avisos, nome);
        for (const d of r.detalhes) {
            assert.match(d.regra, REGRAS, nome);
            assert.ok(existeCaminho(plano, d.caminho), `${nome}: ${d.caminho}`);
            if (d.regra === 'V14') {
                assert.deepStrictEqual(d.caminhos, r.cobertura.pendentes, nome);
                assert.equal(d.caminho, d.caminhos[0], `${nome}: a V14 leva ao primeiro campo pendente`);
            }
        }
        const outros = r.detalhes.filter(d => d.regra !== 'V14' && !(d.regra === 'V13' && /não informado/.test(d.mensagem)));
        assert.deepStrictEqual(outros.map(d => [d.regra, d.tipo, d.caminho]), DETALHES[nome] || [], nome);
    }
});

test('[UC-PLANO-003] plano de ensino, conferência: não altera o plano recebido e repete o resultado', async () => {
    const { conferirComoGerador, T } = await carregar();
    for (const [nome, , plano] of casosDePlano(T)) {
        const antes = JSON.stringify(plano);
        congelar(plano);
        const rodar = () => {
            try {
                return conferirComoGerador(plano, { logoExiste });
            } catch (e) {
                return e.name;
            }
        };
        const primeiro = rodar();
        assert.deepStrictEqual(rodar(), primeiro, nome);
        assert.equal(JSON.stringify(plano), antes, nome);
    }
});

// Casos montados sobre entrada/minimo.json e rodados no validar() do gerador (Python 3.13).
// situacoes: uma letra por linha da tabela (C Conforme, N Não conforme, P Pendente).
const AVISO_LOGO = 'Logotipo do cliente não informado (meta.marca.logo_path = null): o cabeçalho sai com o marcador '
    + '[LOGO DO CLIENTE]. Não enviar ao cliente nesse estado.';
const avisos = n => [AVISO_LOGO, `${n} campo(s) 'A preencher' ou vazios (destacados em amarelo no Word).`];
const MONTADOS = [
    {
        nome: 'carga da SA " 8 " e da aula "4" (int() aceita, == não)',
        mudar: d => { d.sas[0].carga = ' 8 '; d.sas[0].aulas[0].carga = '4'; },
        erros: ['SA01: soma das cargas das aulas (8 h) diferente da carga da SA ( 8  h).',
            'Encontro 1: carga 4 h diferente de 4 h por encontro.', 'Arquitetura e ficha da SA01 divergem em carga ou encontros.'],
        avisos: avisos(20),
        situacoes: 'CCCCCCCCCCNCPPP',
    },
    { nome: 'encontros 4.0 (range() recusa float)', mudar: (d, T) => { d.identificacao.encontros = new T.NumeroDecimal(4); }, erro: 'TypeError' },
    { nome: 'logo_path lista (os.path.isfile lança)', mudar: d => { d.meta.marca.logo_path = ['a.png']; }, erro: 'TypeError' },
    {
        nome: 'num_sas true',
        mudar: d => { d.identificacao.num_sas = true; },
        erros: ['identificacao.num_sas (True) diferente do número de SAs (2).'],
        avisos: avisos(20),
        situacoes: 'CCNCCCCCCCCCPPP',
    },
    {
        nome: 'SA repetida na arquitetura (vale a última)',
        mudar: d => { d.arquitetura.push({ ...d.arquitetura[0], carga: 99 }); },
        erros: ['Arquitetura e ficha da SA01 divergem em carga ou encontros.'],
        avisos: avisos(20),
        situacoes: 'CCCCCCCCCCNCPPP',
        caminho: 'arquitetura[2]',
    },
    // O gerador não termina (ancestrais() em ciclo); o motor para com RecursionError.
    { nome: 'id repetido que fecha um ciclo na árvore', mudar: d => { d.conhecimentos[0].filhos[0].id = 'K1'; }, erro: 'RecursionError' },
    {
        nome: 'bloco sem tempo',
        mudar: d => { delete d.sas[0].aulas[0].sequencia[1].tempo; },
        erros: ["Encontro 1: blocos de tempo somam 0h30 (esperado 4h00); bloco de tempo ilegível 'None'."],
        avisos: avisos(20),
        situacoes: 'CCCCCCCCNCCCPPP',
        caminho: 'sas[0].aulas[0].sequencia[1].tempo',
    },
    { nome: 'n em texto (sorted() mistura str e int)', mudar: d => { d.sas[0].aulas[0].n = '1'; }, erro: 'TypeError' },
    {
        nome: 'n repetido',
        mudar: d => { d.sas[1].aulas[1].n = 3; },
        erros: ["SA02: lista 'encontros' [3, 4] difere dos números das aulas [3, 3].",
            'Encontros não contínuos de 1 a 4 (repetidos: [3]; faltando: [4]; ordem lida: [1, 2, 3, 3]).'],
        avisos: avisos(20),
        situacoes: 'CCCNCCCCCCCCPPP',
    },
    {
        nome: 'marca vazia',
        mudar: d => { d.meta.marca = {}; },
        erros: ['meta.marca sem campo obrigatório: nome_empresa, referencia_estrutural.'],
        avisos: avisos(20),
        situacoes: 'CCCCCCCCCCCNPPP',
        caminho: 'meta.marca.nome_empresa',
    },
    {
        nome: 'tipo do critério em lista',
        mudar: d => { d.sas[0].criterios[0].tipo = ['critico']; },
        erros: ["SA01: critério SA01-C1 com tipo inválido (['critico'])."],
        avisos: avisos(20),
        situacoes: 'CCCCCCCCCNCCPPP',
    },
    { nome: 'sas null', mudar: d => { d.sas = null; }, erro: 'TypeError' },
    {
        nome: 'decisão do docente registrada',
        mudar: d => { d.aprovacao[0].decisao = 'Aprovado'; },
        erros: [],
        avisos: avisos(19),
        situacoes: 'CCCCCCCCCCCCPPP',
        aprovacao: 'Aguardando: Coordenação',
    },
    { nome: 'id de capacidade numérico (join lança)', mudar: d => { d.capacidades_basicas[0].id = 1; }, erro: 'TypeError' },
    {
        nome: 'sem sas',
        mudar: d => { delete d.sas; },
        erros: ['Soma das cargas das SAs (0 h) diferente da carga da UC (16 h).',
            'identificacao.num_sas (2) diferente do número de SAs (0).',
            'Encontros não contínuos de 1 a 4 (repetidos: -; faltando: [1, 2, 3, 4]; ordem lida: []).',
            'Capacidades básicas sem encontro: CB01, CB02.', 'Capacidades socioemocionais sem encontro: CS01.',
            'Conhecimentos (folhas) sem encontro: K1.1, K1.2.1, K1.2.2, K2.',
            'Arquitetura cita SA sem ficha: SA01.', 'Arquitetura cita SA sem ficha: SA02.'],
        avisos: avisos(16),
        situacoes: 'CCNNNNNCCCNCPPP',
    },
];

test('[UC-PLANO-003] plano de ensino, conferência: casos montados batem com o validar() do gerador', async () => {
    const { conferirComoGerador, T } = await carregar();
    const SITUACAO = { C: 'Conforme', N: 'Não conforme', P: 'Pendente' };
    for (const caso of MONTADOS) {
        const plano = lerJson(path.join(FIXTURES, 'entrada', 'minimo.json'));
        caso.mudar(plano, T);
        if (caso.erro) {
            assert.throws(() => conferirComoGerador(plano, { logoExiste }), e => e.name === caso.erro, caso.nome);
            continue;
        }
        const r = conferirComoGerador(plano, { logoExiste });
        assert.deepStrictEqual(r.erros, caso.erros, caso.nome);
        assert.deepStrictEqual(r.avisos, caso.avisos, caso.nome);
        assert.deepStrictEqual(r.tabela.map(l => l.situacao), [...caso.situacoes].map(c => SITUACAO[c]), caso.nome);
        if (caso.caminho) assert.equal(r.detalhes[0].caminho, caso.caminho, caso.nome);
        if (caso.aprovacao) assert.equal(r.tabela[14].resultado, caso.aprovacao, caso.nome);
    }
});

// V03: o set() dos repetidos só recebe o n que se repete. Com uma lista solta e um dict repetido, o
// gerador lança "unhashable type: 'dict'", e não o da lista que vem antes. Cada SA tem uma aula só
// (o sorted() da SA não compara nada); respostas do validar() do gerador (Python 3.13).
test('[UC-PLANO-003] plano de ensino, conferência: n repetido em lista ou dict lança o TypeError do set() do gerador', async () => {
    const { conferirComoGerador } = await carregar();
    const montar = (ns) => {
        const plano = lerJson(path.join(FIXTURES, 'entrada', 'minimo.json'));
        const [modelo] = plano.sas;
        plano.sas = ns.map((n, i) => ({
            ...structuredClone(modelo), id: `SA0${i + 1}`, encontros: [n], aulas: [{ ...structuredClone(modelo.aulas[0]), n }],
        }));
        return plano;
    };
    for (const [ns, mensagem] of [
        [[[1], { a: 1 }, { a: 1 }], "unhashable type: 'dict'"],
        [[{ a: 1 }, [1], [1]], "unhashable type: 'list'"],
        [[[1], 2], "unhashable type: 'list'"],
    ]) {
        assert.throws(() => conferirComoGerador(montar(ns), { logoExiste }),
            e => e.name === 'TypeError' && e.message === mensagem, JSON.stringify(ns));
    }
});
