#!/usr/bin/env node
// Conferência de rotas testadas (fase 4, AG24; ENG-08, decisões D5 e D6 e contrato K4 do G5).
// Uso:
//   node scripts/qualidade/rotas-testadas.js              roda a suíte do servidor
//        (node --test test/backend/*.test.js) com a pré-carga test/support/rotas-executadas.js
//        e compara as rotas executadas com o catálogo e com a lista de rotas sem teste;
//   node scripts/qualidade/rotas-testadas.js --dir <pasta> só compara: a pasta tem os
//        arquivos que a pré-carga gravou (ICLASS_ROTAS_DIR) numa rodada feita antes, por
//        exemplo no job do servidor com NODE_OPTIONS;
//   --atualizar   regrava test/qualidade/rotas-sem-teste.json com as rotas que ficaram sem
//                 teste (só o G5 e a integração, nas junções; as trilhas não regravam). Diz o
//                 que saiu e o que entraria; se alguma rota ENTRAR na lista (a dívida subiria),
//                 recusa (saída 1) e não grava nada;
//   --permitir-novas  com --atualizar, aceita rota nova na lista e lista cada uma que entrou
//                 (só na criação da lista, na F0, ou quando a junção decide aceitar a dívida);
//   --json        imprime no stdout só o resumo em JSON (o progresso e a saída da suíte vão
//                 para o stderr, para o stdout continuar sendo um JSON válido);
//   --raiz <dir>  outro repositório (os testes desta conferência usam um de mentira).
//
// Regras (K4): toda rota do servidor (router.get/post/put/patch/delete em backend/routes e
// app/boot em backend/server.js) precisa ser executada por um teste de test/backend fora da
// varredura entrada-e-erros.test.js, que chama todas as rotas só com corpo errado.
// "Executada" quer dizer que o tratador final da rota rodou: um 401/403/400 de um guarda que
// para antes dele (o adminRbacGuard do app.use em /api/admin, um validateAdmin ou esquema de
// entrada passado como middleware da rota) não conta. Já um guarda chamado DENTRO do
// tratador final (validateAdmin dentro de POST /api/branding e GET /api/courses, em
// common.js) conta: um teste que só confere o 401 dessas rotas as marca como executadas, e
// quem escreve o teste continua devendo conferir o efeito. Rota sem teste fora da lista
// reprova. A lista só diminui (D5): rota da lista que passou a ter teste, ou que não existe
// mais, só gera aviso; quem baixa a contagem não edita o arquivo; e o --atualizar recusa
// rota que entraria na lista, a menos que se passe --permitir-novas.
// Fora do catálogo (decisão da J0): o que um roteador serve por router.use/app.use, e não
// por router.get/post/..., não é rota de API com tratador por método, e a pré-carga não o
// enxerga. Cada montagem dessas que serve arquivos fica em MONTAGENS_DE_ARQUIVOS, com o
// teste de comportamento que a cobre (rotas-testadas.test.js confere que ele existe e pede o
// caminho). A rota que dá o acesso a elas (GET /api/pagina-web/acesso) continua no catálogo.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const PRECARGA = path.join(RAIZ, 'test', 'support', 'rotas-executadas.js');
const LISTA_RELATIVA = path.join('test', 'qualidade', 'rotas-sem-teste.json');
// Testes que chamam todas as rotas sem testar o comportamento de nenhuma (varreduras).
const VARREDURAS = new Set(['entrada-e-erros.test.js']);
const METODOS = ['get', 'post', 'put', 'patch', 'delete', 'all'];
// Montagens por router.use/app.use que servem arquivos: fora do catálogo, cada uma com o seu
// teste (decisão da J0 sobre a apostila web isolada da F0c).
const MONTAGENS_DE_ARQUIVOS = [
    {
        caminho: '/pagina-web',
        arquivo: 'backend/routes/paginasWeb.js',
        teste: 'test/backend/pagina-web.test.js',
        motivo: 'arquivos da apostila web isolada (/pagina-web/<token>/<caminho>), com token de capacidade conferido a cada arquivo',
    },
    {
        caminho: '/assets',
        arquivo: 'backend/server.js',
        teste: 'test/backend/static-assets.test.js',
        motivo: 'arquivos do build da interface (serveBuildAssets), também no app de boot',
    },
];
const FORMATO_ROTA = /^(GET|POST|PUT|PATCH|DELETE|ALL) \/\S*$/;
const LEIAME = 'Rotas do servidor que nenhum teste de test/backend executa (fora da varredura entrada-e-erros.test.js). '
    + 'A lista só diminui: rota nova precisa de teste de comportamento (contrato K4 do G5). '
    + 'Quem cria o teste de uma rota daqui não edita este arquivo; só o G5 e a integração o regravam, '
    + 'nas junções, com node scripts/qualidade/rotas-testadas.js --atualizar.';

function posix(caminho) {
    return caminho.split(path.sep).join('/');
}

function linhaDe(fonte, indice) {
    let linha = 1;
    for (let i = 0; i < indice; i += 1) if (fonte.charCodeAt(i) === 10) linha += 1;
    return linha;
}

// Linha de comentário (// ..., /* ..., * ...): a rota citada num comentário não existe.
function emComentario(fonte, indice) {
    const inicio = fonte.lastIndexOf('\n', indice - 1) + 1;
    const antes = fonte.slice(inicio, indice).trim();
    return antes.startsWith('//') || antes.startsWith('*') || antes.startsWith('/*');
}

// Texto entre aspas no começo do trecho: { valor, fim } (fim = logo depois da aspa final).
function literalNoInicio(trecho) {
    const match = /^(['"`])((?:\\.|(?!\1)[^\\])*)\1/.exec(trecho);
    if (!match) return null;
    if (match[1] === '`' && match[2].includes('${')) return null;
    return { valor: match[2], fim: match[0].length };
}

function textoLiteral(trecho) {
    const literal = literalNoInicio(trecho);
    return literal ? literal.valor : null;
}

// Constantes de texto do arquivo (const X = '/api/...'), para router.post(X, ...).
function constantesDoArquivo(fonte) {
    const mapa = new Map();
    for (const match of fonte.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2\s*;/g)) {
        if (match[2] === '`' && match[3].includes('${')) continue;
        mapa.set(match[1], match[3]);
    }
    return mapa;
}

// Primeiro argumento de router.get(...): texto, lista de textos ou constante do arquivo.
// Devolve { caminhos } ou { naoResolvido: motivo }, ou null quando não é rota (app.get('x')
// de configuração do express, que não começa por '/' e não tem tratador).
function primeiroArgumento(fonte, indice, constantes) {
    const resto = fonte.slice(indice);
    const literal = literalNoInicio(resto);
    if (literal) {
        if (!literal.valor.startsWith('/') || !/^\s*,/.test(resto.slice(literal.fim))) return null;
        return { caminhos: [literal.valor] };
    }
    if (resto.startsWith('[')) {
        const fim = resto.indexOf(']');
        if (fim < 0) return { naoResolvido: 'lista de caminhos sem fim' };
        const itens = resto.slice(1, fim).split(',').map(item => item.trim()).filter(Boolean);
        const caminhos = itens.map(item => textoLiteral(item));
        if (!itens.length || caminhos.some(item => item === null || !item.startsWith('/'))) return { naoResolvido: 'lista com item que não é texto' };
        return { caminhos };
    }
    const identificador = /^([A-Za-z_$][\w$]*)\s*,/.exec(resto);
    if (identificador && constantes.has(identificador[1])) {
        const valor = constantes.get(identificador[1]);
        if (!valor.startsWith('/')) return null;
        return { caminhos: [valor] };
    }
    return { naoResolvido: `caminho que não é texto escrito no arquivo (${resto.slice(0, 40).split('\n')[0]})` };
}

function arquivosDoCatalogo(raiz) {
    const pasta = path.join(raiz, 'backend', 'routes');
    const lista = [];
    const andar = dir => {
        if (!fs.existsSync(dir)) return;
        for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
            const completo = path.join(dir, entrada.name);
            if (entrada.isDirectory()) andar(completo);
            else if (entrada.name.endsWith('.js')) lista.push({ arquivo: completo, receptores: ['router'] });
        }
    };
    andar(pasta);
    const servidor = path.join(raiz, 'backend', 'server.js');
    if (fs.existsSync(servidor)) lista.push({ arquivo: servidor, receptores: ['router', 'app', 'boot'] });
    return lista.sort((a, b) => a.arquivo.localeCompare(b.arquivo));
}

// Catálogo das rotas do servidor lido do código (sem subir o servidor).
function catalogoDeRotas(raiz = RAIZ) {
    const rotas = [];
    const naoResolvidas = [];
    for (const { arquivo, receptores } of arquivosDoCatalogo(raiz)) {
        const fonte = fs.readFileSync(arquivo, 'utf8');
        const constantes = constantesDoArquivo(fonte);
        const padrao = new RegExp(`\\b(${receptores.join('|')})\\.(${METODOS.join('|')})\\(\\s*`, 'g');
        const relativo = posix(path.relative(raiz, arquivo));
        for (const match of fonte.matchAll(padrao)) {
            if (emComentario(fonte, match.index)) continue;
            const linha = linhaDe(fonte, match.index);
            const argumento = primeiroArgumento(fonte, match.index + match[0].length, constantes);
            if (!argumento) continue;
            if (argumento.naoResolvido) {
                naoResolvidas.push({ arquivo: relativo, linha, motivo: argumento.naoResolvido });
                continue;
            }
            for (const caminho of argumento.caminhos) {
                rotas.push({ chave: `${match[2].toUpperCase()} ${caminho}`, arquivo: relativo, linha });
            }
        }
    }
    return { rotas, naoResolvidas };
}

// Junta os arquivos que a pré-carga gravou, sem os das varreduras.
function lerExecutadas(dir, { ignorar = VARREDURAS } = {}) {
    const executadas = new Map();
    const despachadas = new Set();
    const arquivos = new Set();
    const ignorados = new Set();
    const invalidos = [];
    if (!dir || !fs.existsSync(dir)) return { executadas, despachadas, arquivos, ignorados, invalidos };
    for (const nome of fs.readdirSync(dir).filter(item => item.endsWith('.json')).sort()) {
        let dados;
        try {
            dados = JSON.parse(fs.readFileSync(path.join(dir, nome), 'utf8'));
        } catch {
            invalidos.push(nome);
            continue;
        }
        const origem = String((dados && dados.arquivo) || '');
        if (ignorar.has(origem)) { ignorados.add(origem); continue; }
        arquivos.add(origem);
        for (const chave of Array.isArray(dados.executadas) ? dados.executadas : []) {
            if (!executadas.has(chave)) executadas.set(chave, new Set());
            executadas.get(chave).add(origem);
        }
        for (const chave of Array.isArray(dados.despachadas) ? dados.despachadas : []) despachadas.add(chave);
    }
    return { executadas, despachadas, arquivos, ignorados, invalidos };
}

function lerLista(arquivo) {
    if (!fs.existsSync(arquivo)) return { rotas: [], problemas: [`${posix(arquivo)} não existe.`] };
    let dados;
    try {
        dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    } catch (erro) {
        return { rotas: [], problemas: [`${posix(arquivo)} não é JSON válido (${erro.message}).`] };
    }
    const rotas = dados && Array.isArray(dados.rotas) ? dados.rotas : null;
    if (!rotas) return { rotas: [], problemas: [`${posix(arquivo)} precisa de { "rotas": [...] }.`] };
    const problemas = [];
    rotas.forEach((rota, indice) => {
        if (typeof rota !== 'string' || !FORMATO_ROTA.test(rota)) problemas.push(`item ${indice + 1} fora do formato "MÉTODO /caminho": ${JSON.stringify(rota)}`);
    });
    if (new Set(rotas).size !== rotas.length) problemas.push('a lista tem rota repetida');
    const ordenada = [...rotas].sort();
    if (ordenada.some((rota, indice) => rota !== rotas[indice])) problemas.push('a lista precisa estar em ordem alfabética (o --atualizar grava assim)');
    return { rotas, problemas };
}

function textoDaLista(rotas) {
    return `${JSON.stringify({ _leiame: LEIAME, rotas: [...new Set(rotas)].sort() }, null, 2)}\n`;
}

// Compara o catálogo com as rotas executadas e com a lista.
//   falhas: rota do catálogo sem teste e fora da lista (reprova);
//   jaTestadas: rota da lista que algum teste passou a executar (aviso: pode sair da lista);
//   inexistentes: rota da lista que não está mais no catálogo (aviso);
//   semTeste: todas as rotas do catálogo sem teste (o que o --atualizar grava).
function compararRotas({ catalogo, executadas, despachadas = new Set(), lista }) {
    const porChave = new Map();
    for (const rota of catalogo) {
        if (!porChave.has(rota.chave)) porChave.set(rota.chave, []);
        porChave.get(rota.chave).push(`${rota.arquivo}:${rota.linha}`);
    }
    // router.all/app.all: a pré-carga grava o método do pedido ('POST /x'), e o catálogo tem
    // 'ALL /x'; qualquer método no mesmo caminho conta.
    const caminhosExecutados = new Set([...executadas.keys()].map(chave => chave.slice(chave.indexOf(' ') + 1)));
    const foiExecutada = chave => executadas.has(chave)
        || (chave.startsWith('ALL ') && caminhosExecutados.has(chave.slice(4)));
    const naLista = new Set(lista);
    const semTeste = [...porChave.keys()].filter(chave => !foiExecutada(chave)).sort();
    const falhas = semTeste.filter(chave => !naLista.has(chave)).map(chave => ({
        rota: chave,
        onde: porChave.get(chave),
        parouNoGuarda: despachadas.has(chave),
    }));
    const jaTestadas = [...naLista].filter(chave => porChave.has(chave) && foiExecutada(chave)).sort();
    const inexistentes = [...naLista].filter(chave => !porChave.has(chave)).sort();
    return {
        total: porChave.size,
        testadas: porChave.size - semTeste.length,
        semTeste,
        falhas,
        jaTestadas,
        inexistentes,
    };
}

function lerArgumentos(argv) {
    const opcoes = { dir: null, atualizar: false, permitirNovas: false, json: false, raiz: RAIZ };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--atualizar') opcoes.atualizar = true;
        else if (arg === '--permitir-novas') opcoes.permitirNovas = true;
        else if (arg === '--json') opcoes.json = true;
        else if (arg === '--dir' || arg === '--raiz') {
            const valor = argv[i + 1];
            if (!valor || valor.startsWith('--')) throw new Error(`${arg} precisa de uma pasta.`);
            opcoes[arg.slice(2)] = path.resolve(valor);
            i += 1;
        } else throw new Error(`Opção desconhecida: ${arg}. Use --dir <pasta>, --atualizar, --permitir-novas, --json ou --raiz <dir>.`);
    }
    if (opcoes.permitirNovas && !opcoes.atualizar) throw new Error('--permitir-novas só vale junto com --atualizar.');
    return opcoes;
}

// Roda node --test test/backend/*.test.js com a pré-carga gravando em dir. Com
// saidaNoErro (--json), a saída da suíte vai para o stderr: o stdout fica só com o JSON.
function rodarSuite(raiz, dir, { saidaNoErro = false } = {}) {
    const pastaTestes = path.join(raiz, 'test', 'backend');
    const arquivos = fs.readdirSync(pastaTestes).filter(nome => nome.endsWith('.test.js')).sort()
        .map(nome => path.join('test', 'backend', nome));
    const env = { ...process.env, ICLASS_ROTAS_DIR: dir };
    delete env.ICLASS_ROTAS_ORIGEM;
    // Chamado de dentro de um node --test (o próprio teste desta conferência, ou um job que
    // embrulha tudo num teste), o node --test filho veria NODE_TEST_CONTEXT e pularia todos
    // os arquivos ("called recursively ... skipping running files").
    delete env.NODE_TEST_CONTEXT;
    // JSON.stringify protege espaço e barra invertida do Windows no NODE_OPTIONS.
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ` : ''}--require ${JSON.stringify(PRECARGA)}`;
    const resultado = spawnSync(process.execPath, ['--test', '--test-reporter=dot', ...arquivos], {
        cwd: raiz, env, stdio: ['ignore', saidaNoErro ? 2 : 'inherit', 'inherit'],
    });
    if (resultado.error) throw resultado.error;
    return resultado.status === 0;
}

function principal(argv = process.argv.slice(2)) {
    let opcoes;
    try {
        opcoes = lerArgumentos(argv);
    } catch (erro) {
        console.error(erro.message);
        return 2;
    }
    const listaArquivo = path.join(opcoes.raiz, LISTA_RELATIVA);
    let dir = opcoes.dir;
    let temporario = null;
    let suiteOk = true;
    if (!dir) {
        temporario = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-rotas-'));
        dir = temporario;
        const progresso = 'Rodando a suíte do servidor com a pré-carga das rotas (node --test test/backend/*.test.js)...';
        if (opcoes.json) console.error(progresso);
        else console.log(progresso);
        suiteOk = rodarSuite(opcoes.raiz, dir, { saidaNoErro: opcoes.json });
    } else if (!fs.existsSync(dir)) {
        console.error(`A pasta ${dir} não existe: rode a suíte com ICLASS_ROTAS_DIR=${dir} e a pré-carga antes.`);
        return 2;
    }
    try {
        const { rotas: catalogo, naoResolvidas } = catalogoDeRotas(opcoes.raiz);
        const lidas = lerExecutadas(dir);
        const lista = lerLista(listaArquivo);
        // No --atualizar a lista anterior não limita nada (o arquivo pode até estar fora de
        // ordem): serve só para dizer o que saiu e barrar o que entraria (D5).
        const anteriores = lista.rotas.filter(rota => typeof rota === 'string');
        const resultado = compararRotas({
            catalogo, executadas: lidas.executadas, despachadas: lidas.despachadas, lista: anteriores,
        });
        const problemas = opcoes.atualizar ? [] : [...lista.problemas];
        naoResolvidas.forEach(item => problemas.push(`${item.arquivo}:${item.linha}: rota com ${item.motivo}; escreva o caminho como texto para a conferência achar a rota.`));
        if (!lidas.arquivos.size) problemas.push(`Nenhum arquivo de rotas executadas em ${dir}: a pré-carga (${posix(path.relative(opcoes.raiz, PRECARGA))}) rodou com ICLASS_ROTAS_DIR?`);
        if (!suiteOk) problemas.push('A suíte do servidor falhou: a conferência pode ter ficado incompleta. Corrija os testes antes.');

        // Rotas sem teste que não estavam na lista: no --atualizar, "entrariam" na lista.
        const entraram = opcoes.atualizar ? resultado.falhas : [];
        const naSemTeste = new Set(resultado.semTeste);
        const sairam = opcoes.atualizar ? [...new Set(anteriores)].filter(rota => !naSemTeste.has(rota)).sort() : [];
        if (entraram.length && !opcoes.permitirNovas) {
            problemas.push(`A lista só diminui (D5): ${entraram.length === 1 ? '1 rota sem teste entraria' : `${entraram.length} rotas sem teste entrariam`} em ${LISTA_RELATIVA}, e ela não foi regravada. `
                + 'Escreva o teste de comportamento da rota; só na criação da lista (F0) ou quando a junção decide aceitar a dívida, rode de novo com --atualizar --permitir-novas.');
        }
        if (opcoes.atualizar && !problemas.length) {
            fs.mkdirSync(path.dirname(listaArquivo), { recursive: true });
            fs.writeFileSync(listaArquivo, textoDaLista(resultado.semTeste));
        }
        const regravada = opcoes.atualizar && !problemas.length;
        // Recusado o crescimento, as rotas novas reprovam como numa conferência comum.
        const falhas = !opcoes.atualizar || (!opcoes.permitirNovas && entraram.length) ? resultado.falhas : [];

        const resumo = {
            total: resultado.total,
            testadas: resultado.testadas,
            semTeste: resultado.semTeste.length,
            arquivosDeTeste: lidas.arquivos.size,
            varredurasIgnoradas: [...lidas.ignorados].sort(),
            falhas,
            jaTestadas: opcoes.atualizar ? [] : resultado.jaTestadas,
            inexistentes: opcoes.atualizar ? [] : resultado.inexistentes,
            entraram: regravada ? entraram.map(falha => falha.rota) : [],
            sairam: regravada ? sairam : [],
            problemas,
            atualizada: regravada ? posix(path.relative(opcoes.raiz, listaArquivo)) : null,
        };
        if (opcoes.json) {
            console.log(JSON.stringify(resumo, null, 2));
        } else {
            console.log(`Rotas do servidor: ${resumo.total}; executadas por teste: ${resumo.testadas}; sem teste: ${resumo.semTeste} (${resumo.arquivosDeTeste} arquivos de teste medidos; fora da conta: ${resumo.varredurasIgnoradas.join(', ') || 'nenhuma varredura'}).`);
            if (resumo.atualizada) {
                console.log(`Lista regravada: ${resumo.atualizada} com ${resumo.semTeste} rotas (saíram ${resumo.sairam.length}, entraram ${resumo.entraram.length}).`);
                resumo.sairam.forEach(rota => console.log(`Saiu da lista: ${rota}.`));
                entraram.forEach(falha => console.log(`Entrou na lista (--permitir-novas): ${falha.rota} (${falha.onde.join(', ')}).`));
            }
            resumo.jaTestadas.forEach(rota => console.log(`Aviso: ${rota} já tem teste e pode sair de ${LISTA_RELATIVA} na próxima junção (quem regrava é o G5 ou a integração).`));
            resumo.inexistentes.forEach(rota => console.log(`Aviso: ${rota} está em ${LISTA_RELATIVA} mas não existe mais no código.`));
            resumo.falhas.forEach(falha => console.error(`Rota sem teste: ${falha.rota} (${falha.onde.join(', ')})${falha.parouNoGuarda ? ' — algum teste chama a rota, mas para antes do tratador (401, 403 ou 400 de validação)' : ''}. Escreva um teste de comportamento em test/backend que execute a rota e confira o efeito.`));
            problemas.forEach(problema => console.error(problema));
        }
        return resumo.falhas.length || problemas.length ? 1 : 0;
    } finally {
        if (temporario) fs.rmSync(temporario, { recursive: true, force: true });
    }
}

module.exports = {
    VARREDURAS,
    LISTA_RELATIVA,
    MONTAGENS_DE_ARQUIVOS,
    catalogoDeRotas,
    lerExecutadas,
    lerLista,
    textoDaLista,
    compararRotas,
    principal,
};

if (require.main === module) process.exitCode = principal();
