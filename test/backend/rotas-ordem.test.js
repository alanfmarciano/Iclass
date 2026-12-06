// Rede de segurança da ordem das rotas (fase 4, F1a; ENG-11, decisão D11 do G5 e regra
// do F1a no plano, conflito K26). No Express, quem responde a um pedido é a primeira
// camada da pilha que casa com ele: mudar uma rota de arquivo ou de lugar pode trocar o
// tratador que responde, e isso não aparece em teste de rota isolada. Este teste lista a
// pilha completa do createApp() (descendo nos roteadores montados uns dentro dos outros),
// com os middlewares de cada rota, e compara com a fixture tirada do código da J4 da
// fase 3 (test/backend/fixtures/rotas-ordem-j4.json).
//
// Regras (compararPilha):
// 1. Toda entrada da fixture continua na pilha, e cada rota com os middlewares que tinha,
//    na mesma ordem e na frente (validateStudentSession, validateAnySession, 'esquema' de
//    entrada, multer...); middleware a mais na rota só depois deles (um esquema novo,
//    sim; algo antes do validateStudentSession, que rodaria sem sessão, não).
// 2. Duas entradas da fixture que atendem o mesmo pedido (rotas do mesmo método que casam
//    com uma mesma URL, um middleware e uma rota que ele alcança, dois middlewares de
//    caminhos sobrepostos) ficam na mesma ordem relativa. Entradas que não atendem
//    nenhum pedido em comum podem mudar de lugar: é o que a divisão do admin.js e do
//    student.js (F1b e F1c) faz ao juntar as rotas de um domínio num roteador só.
// 3. Entrada a mais (fora da fixture) é aceita quando:
//    - rota: não colide com nenhuma outra rota, da fixture ou nova (mesmo método e uma
//      URL que casaria com as duas);
//    - middleware: não fica antes de uma rota da fixture que ele alcançaria, nem antes de
//      um middleware da fixture que ele cobriria inteiro;
//    - nenhuma das duas fica antes de um middleware da fixture montado num caminho próprio
//      (adminRbacGuard em /api/admin, os de /api) que valeria para ela: sairia sem a
//      guarda;
//    - nenhuma das duas fica antes de um middleware da fixture montado na raiz que vem
//      antes de todas as rotas da fixture (parser do JSON, persistenceContext,
//      networkPolicy...), nem antes de um da raiz que vem antes de rotas da fixture do
//      mesmo primeiro trecho de caminho (manutenção e previewSessionGuard antes das rotas
//      de /api): sairia sem ele. Ao lado de /uploads, com outro primeiro trecho, pode;
//    - nenhuma das duas fica depois de um middleware da fixture que vem depois de todas as
//      rotas dela e vale para ela (o fallback da interface, que devolve o index.html, e o
//      errorHandler): o fallback atenderia o pedido antes, e o erro dela sairia sem o
//      errorHandler.
//    Assim uma trilha que monta roteador novo no seu bloco ou acrescenta rota no arquivo
//    do domínio não quebra o teste nem edita a fixture.
//
// A fixture só é gerada de novo pela integradora, nas junções (J0, J1 e J2):
//   node test/backend/rotas-ordem.test.js --gerar [--origem "J0, fase4-int"]
// Limite conhecido: os pedidos em comum são procurados com URLs de amostra (cada
// parâmetro vira 'x_amostra_1', o curinga *nome vira um ou dois segmentos, e as duas
// rotas são cruzadas segmento a segmento) e conferidos pelo próprio path-to-regexp do
// Express; um padrão com parâmetro e texto no mesmo segmento (':id.json') pode escapar.
// Caminho em expressão regular não é aceito (o teste reprova com a rota).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'rotas-ordem-j4.json');
// O pacote 'router' e o path-to-regexp que o express 5 da raiz usa de verdade.
const ROUTER_MODULE = require.resolve('router', { paths: [path.dirname(require.resolve('express', { paths: [RAIZ] }))] });
const { match } = require(require.resolve('path-to-regexp', { paths: [path.dirname(ROUTER_MODULE)] }));

// --- Caminho de montagem de cada camada -------------------------------------------------
// O 'router' não guarda o caminho de app.use('/api/admin', fn) na camada (só o casador).
// Antes de carregar o servidor, Router.prototype.use passa a anotar o caminho em cada
// camada que cria, com o mesmo cálculo do original (primeiro argumento que não é função).
const MONTAGEM = Symbol.for('iclass.rotasOrdem.montagem');
function anotarMontagem() {
    const Router = require(ROUTER_MODULE);
    if (Router.prototype.use[MONTAGEM]) return;
    const original = Router.prototype.use;
    function use(handler) {
        let caminho = '/';
        if (typeof handler !== 'function') {
            let arg = handler;
            while (Array.isArray(arg) && arg.length !== 0) arg = arg[0];
            if (typeof arg !== 'function') caminho = handler;
        }
        const antes = this.stack.length;
        const resultado = original.apply(this, arguments);
        for (let i = antes; i < this.stack.length; i += 1) {
            Object.defineProperty(this.stack[i], MONTAGEM, { value: caminho, enumerable: false });
        }
        return resultado;
    }
    use[MONTAGEM] = true;
    Router.prototype.use = use;
}

// --- Pilha ------------------------------------------------------------------------------
function caminhoEmTexto(caminho, onde) {
    if (typeof caminho === 'string') return caminho;
    throw new Error(`rotas-ordem: caminho que não é texto (${String(caminho)}) em ${onde}; use caminho em texto (':param', '*curinga').`);
}

function juntarCaminho(prefixo, caminho) {
    const resto = caminho === '/' ? '' : caminho.replace(/\/+$/, '');
    return `${prefixo}${resto}` || '/';
}

// Nome de um middleware de rota: o nome da função; o esquema de entrada (inputSchema.body,
// que se chama 'middleware') vira 'esquema', sem os campos: campo novo num esquema não
// mexe na ordem das rotas.
function nomeMiddleware(fn) {
    if (fn && fn.fields && typeof fn.fields === 'object' && typeof fn.check === 'function') return 'esquema';
    return (fn && fn.name) || '(anônima)';
}

// Os middlewares da fixture continuam na frente da rota, na mesma ordem; um a mais (um
// esquema de entrada novo) só depois deles, para não rodar antes da sessão ou da guarda.
function comecaCom(atuais, esperados) {
    return atuais.length >= esperados.length && esperados.every((nome, i) => atuais[i] === nome);
}

function percorrer(stack, prefixo, saida) {
    stack.forEach(layer => {
        if (layer.route) {
            const route = layer.route;
            const caminhos = Array.isArray(route.path) ? route.path : [route.path];
            const metodos = Object.keys(route.methods).filter(metodo => route.methods[metodo]);
            caminhos.forEach(item => {
                const caminho = juntarCaminho(prefixo, caminhoEmTexto(item, `rota de ${prefixo || '/'}`));
                metodos.forEach(metodo => {
                    const camadas = route.stack.filter(inner => metodo === '_all' || inner.method === metodo || inner.method === undefined);
                    saida.push({
                        tipo: 'rota',
                        metodo: metodo === '_all' ? 'ALL' : metodo.toUpperCase(),
                        caminho,
                        // O último é o tratador da rota; os outros são os middlewares dela.
                        middlewares: camadas.slice(0, -1).map(inner => nomeMiddleware(inner.handle)),
                    });
                });
            });
            return;
        }
        const montagem = layer[MONTAGEM];
        if (montagem === undefined) throw new Error(`rotas-ordem: camada '${layer.name}' sem caminho de montagem (criada antes de anotarMontagem?).`);
        const montagens = Array.isArray(montagem) ? montagem.flat(Infinity) : [montagem];
        montagens.forEach(item => {
            const caminho = juntarCaminho(prefixo, caminhoEmTexto(item, `middleware '${layer.name}'`));
            if (layer.handle && Array.isArray(layer.handle.stack)) {
                percorrer(layer.handle.stack, caminho === '/' ? '' : caminho, saida);
            } else {
                saida.push({ tipo: 'middleware', caminho, nome: nomeMiddleware(layer.handle) });
            }
        });
    });
}

function chaveBase(entrada) {
    return entrada.tipo === 'rota' ? `${entrada.metodo} ${entrada.caminho}` : `USE ${entrada.caminho} ${entrada.nome}`;
}

// Chave de cada entrada; repetida (middlewares anônimos no mesmo caminho) ganha ' #n'.
function numerar(entradas) {
    const vistas = new Map();
    return entradas.map(entrada => {
        const base = chaveBase(entrada);
        const n = (vistas.get(base) || 0) + 1;
        vistas.set(base, n);
        return { ...entrada, chave: n > 1 ? `${base} #${n}` : base };
    });
}

// Pilha completa de um app express (ou de um Router), na ordem em que o Express tenta.
function descreverPilha(app) {
    const stack = app.router ? app.router.stack : app.stack;
    const saida = [];
    percorrer(stack, '', saida);
    return numerar(saida);
}

// --- Quem atende o mesmo pedido -----------------------------------------------------------
const MARCA = 'x_amostra_';
const casadores = new Map();
function casador(tipo, caminho) {
    const id = `${tipo} ${caminho}`;
    if (!casadores.has(id)) {
        // As mesmas opções do 'router' (sem strict, sem diferenciar maiúsculas): rota casa a
        // URL inteira; middleware, o começo dela.
        // Middleware na raiz alcança tudo (Layer.slash do 'router').
        if (tipo === 'middleware' && caminho === '/') {
            casadores.set(id, () => true);
        } else {
            const solto = caminho === '/' ? '/' : caminho.replace(/\/+$/, '');
            const fn = match(solto, { end: tipo === 'rota', trailing: true, decode: false });
            casadores.set(id, url => !!fn(url));
        }
    }
    return casadores.get(id);
}

const amostrasCache = new Map();
function amostras(caminho) {
    if (!amostrasCache.has(caminho)) {
        let variantes = [caminho];
        // {trecho opcional}: com e sem.
        while (variantes.some(item => /\{[^{}]*\}/.test(item))) {
            variantes = variantes.flatMap(item => {
                const grupo = /\{([^{}]*)\}/.exec(item);
                return grupo ? [item.replace(grupo[0], grupo[1]), item.replace(grupo[0], '')] : [item];
            });
        }
        const urls = new Set();
        variantes.forEach(item => {
            const base = item.replace(/:[A-Za-z_$][\w$]*/g, `${MARCA}1`);
            urls.add(base.replace(/\*[A-Za-z_$][\w$]*/g, `${MARCA}2`));
            urls.add(base.replace(/\*[A-Za-z_$][\w$]*/g, `${MARCA}2/${MARCA}3`));
        });
        amostrasCache.set(caminho, [...urls].map(url => url.replace(/\\(.)/g, '$1') || '/'));
    }
    return amostrasCache.get(caminho);
}

// URL que junta as duas amostras segmento a segmento, preferindo o texto fixo ao parâmetro
// ('/a/:x/b' com '/a/c/:y' dá '/a/c/b').
function cruzar(a, b) {
    const sa = a.split('/');
    const sb = b.split('/');
    const total = Math.max(sa.length, sb.length);
    const partes = [];
    for (let i = 0; i < total; i += 1) {
        const x = sa[i];
        const y = sb[i];
        if (x === undefined) partes.push(y);
        else if (y === undefined) partes.push(x);
        else partes.push(x.includes(MARCA) ? y : x);
    }
    return partes.join('/') || '/';
}

function metodosSeCruzam(a, b) {
    if (a === b || a === 'ALL' || b === 'ALL') return true;
    // HEAD sem rota própria cai no GET (Route.prototype._handlesMethod).
    return (a === 'GET' && b === 'HEAD') || (a === 'HEAD' && b === 'GET');
}

// URL de exemplo que as duas entradas atendem, ou null.
function pedidoEmComum(a, b) {
    if (a.tipo === 'rota' && b.tipo === 'rota' && !metodosSeCruzam(a.metodo, b.metodo)) return null;
    const casaA = casador(a.tipo, a.caminho);
    const casaB = casador(b.tipo, b.caminho);
    const xs = amostras(a.caminho);
    const ys = amostras(b.caminho);
    const candidatas = new Set([...xs, ...ys]);
    xs.forEach(x => ys.forEach(y => candidatas.add(cruzar(x, y))));
    for (const url of candidatas) {
        if (casaA(url) && casaB(url)) return url;
    }
    return null;
}

// O middleware cobre o outro inteiro: casa com o caminho de montagem dele.
function cobre(middleware, outro) {
    return casador('middleware', middleware.caminho)(amostras(outro.caminho)[0]);
}

// URL desta entrada que o middleware alcança, ou null. As amostras das duas são cruzadas,
// como em pedidoEmComum: USE /api/admin/reports/especial alcança GET
// /api/admin/reports/:id, e USE /api/admin alcança GET /api/:recurso/lista.
function alcancado(middleware, entrada) {
    return pedidoEmComum(middleware, entrada);
}

// Primeiro trecho do caminho como middleware ('/api/admin/x' dá USE /api), para achar as
// rotas do mesmo primeiro trecho; null quando o trecho tem parâmetro ou curinga (vale para
// qualquer um).
function primeiroTrecho(caminho) {
    const trecho = caminho.split('/')[1] || '';
    return /[:*{}\\]/.test(trecho) ? null : { tipo: 'middleware', caminho: `/${trecho}` };
}

function colisoesDaPilha(entradas) {
    const rotas = entradas.filter(entrada => entrada.tipo === 'rota');
    const saida = [];
    for (let i = 0; i < rotas.length; i += 1) {
        for (let j = i + 1; j < rotas.length; j += 1) {
            const url = pedidoEmComum(rotas[i], rotas[j]);
            if (url) saida.push([rotas[i].chave, rotas[j].chave, url]);
        }
    }
    return saida;
}

// --- Comparação -------------------------------------------------------------------------
function compararPilha(esperada, atual) {
    const problemas = [];
    const posicao = new Map(atual.map((entrada, indice) => [entrada.chave, indice]));
    const naFixture = new Set(esperada.map(entrada => entrada.chave));

    // 1. Toda entrada da fixture existe, e as rotas não perderam middleware.
    esperada.forEach(entrada => {
        if (!posicao.has(entrada.chave)) {
            problemas.push(`Sumiu da pilha: ${entrada.chave}.`);
            return;
        }
        if (entrada.tipo !== 'rota') return;
        const agora = atual[posicao.get(entrada.chave)];
        if (!comecaCom(agora.middlewares, entrada.middlewares)) {
            problemas.push(`${entrada.chave}: os middlewares da rota eram [${entrada.middlewares.join(', ')}] e agora são [${agora.middlewares.join(', ')}].`);
        }
    });

    // 2. Pares da fixture que atendem o mesmo pedido continuam na mesma ordem.
    const presentes = esperada.filter(entrada => posicao.has(entrada.chave));
    for (let i = 0; i < presentes.length; i += 1) {
        for (let j = i + 1; j < presentes.length; j += 1) {
            const antes = presentes[i];
            const depois = presentes[j];
            if (posicao.get(antes.chave) < posicao.get(depois.chave)) continue;
            const url = pedidoEmComum(antes, depois);
            if (url) problemas.push(`Ordem trocada: ${antes.chave} vinha antes de ${depois.chave} (as duas atendem ${url}) e agora vem depois.`);
        }
    }

    // 3. Entradas a mais.
    const indiceDaPrimeiraRota = atual.findIndex(entrada => entrada.tipo === 'rota' && naFixture.has(entrada.chave));
    let indiceDaUltimaRota = -1;
    atual.forEach((entrada, indice) => {
        if (entrada.tipo === 'rota' && naFixture.has(entrada.chave)) indiceDaUltimaRota = indice;
    });
    atual.forEach((nova, k) => {
        if (naFixture.has(nova.chave)) return;
        if (nova.tipo === 'rota') {
            atual.forEach((outra, m) => {
                if (m === k || outra.tipo !== 'rota') return;
                // Par de duas rotas novas: avisado uma vez só.
                if (!naFixture.has(outra.chave) && m < k) return;
                const url = pedidoEmComum(nova, outra);
                if (url) problemas.push(`Colisão nova: ${nova.chave} e ${outra.chave} atendem ${url}${naFixture.has(outra.chave) ? '' : ' (as duas fora da fixture)'}.`);
            });
        } else {
            atual.slice(k + 1).forEach(depois => {
                if (!naFixture.has(depois.chave)) return;
                if (depois.tipo === 'rota') {
                    const url = alcancado(nova, depois);
                    if (url) problemas.push(`Middleware novo ${nova.chave} fica antes de ${depois.chave}, que é da fixture, e alcança ${url}.`);
                } else if (cobre(nova, depois)) {
                    problemas.push(`Middleware novo ${nova.chave} fica antes de ${depois.chave}, que é da fixture, e cobre todo o caminho dele.`);
                }
            });
        }
        // Nada novo antes de um middleware da fixture montado num caminho próprio que vale
        // para ele (a rota nova em /api/admin antes do adminRbacGuard sairia sem a guarda).
        atual.slice(k + 1).forEach(depois => {
            if (!naFixture.has(depois.chave) || depois.tipo !== 'middleware' || depois.caminho === '/') return;
            const url = alcancado(depois, nova);
            if (url) problemas.push(`${nova.chave} é nova e fica antes de ${depois.chave}, que vale para ${url}: sairia sem ele.`);
        });
        // Nem depois de um middleware da fixture que vem depois de todas as rotas dela (o
        // fallback da interface, que devolve o index.html, e o errorHandler) e que vale para
        // ela: o fallback responderia antes (a rota nova nunca responde) e o errorHandler
        // ficaria para trás (o erro dela sairia sem ele).
        if (indiceDaUltimaRota >= 0 && k > indiceDaUltimaRota) {
            const atras = [];
            let pedido = null;
            atual.slice(indiceDaUltimaRota + 1, k).forEach(antes => {
                if (!naFixture.has(antes.chave) || antes.tipo !== 'middleware') return;
                const url = alcancado(antes, nova);
                if (!url) return;
                atras.push(antes.chave);
                pedido = pedido || url;
            });
            if (atras.length) {
                problemas.push(`${nova.chave} é nova e fica depois de middleware da fixture que vem depois de todas as rotas dela e vale para ${pedido} (${atras.join(', ')}): ele atende o pedido antes ou a entrada nova fica sem ele.`);
            }
        }
        // Nem antes de um middleware da fixture na raiz que vem antes das rotas da fixture
        // (todas, ou as do mesmo primeiro trecho). Middleware novo na raiz já é avisado
        // acima ('cobre todo o caminho dele').
        if (nova.caminho === '/') return;
        // Um aviso só por entrada nova, com todos os middlewares da raiz que ela pularia.
        const trecho = primeiroTrecho(nova.caminho);
        const pulados = [];
        let exemplo = null;
        for (let m = k + 1; m < atual.length; m += 1) {
            const depois = atual[m];
            if (!naFixture.has(depois.chave) || depois.tipo !== 'middleware' || depois.caminho !== '/') continue;
            const vizinha = indiceDaPrimeiraRota >= 0 && m < indiceDaPrimeiraRota
                ? atual[indiceDaPrimeiraRota]
                : atual.slice(m + 1).find(rota => rota.tipo === 'rota' && naFixture.has(rota.chave) && (trecho === null || pedidoEmComum(trecho, rota)));
            if (!vizinha) continue;
            pulados.push(depois.chave);
            exemplo = exemplo || vizinha.chave;
        }
        if (pulados.length) {
            problemas.push(`${nova.chave} é nova e fica antes de middleware da raiz que vale para ${exemplo} e as outras rotas da fixture depois dele (${pulados.join(', ')}): sairia sem ele.`);
        }
    });
    return problemas;
}

// --- Fixture ----------------------------------------------------------------------------
function semChave(entrada) {
    if (entrada.tipo === 'rota') return { tipo: 'rota', metodo: entrada.metodo, caminho: entrada.caminho, middlewares: entrada.middlewares };
    return { tipo: 'middleware', caminho: entrada.caminho, nome: entrada.nome };
}

function textoDaFixture(entradas, origem) {
    const linhas = [
        '{',
        `  "descricao": ${JSON.stringify('Pilha de rotas e middlewares do createApp() na ordem do Express (test/backend/rotas-ordem.test.js, F1a). Gerada só pela integradora, nas junções: node test/backend/rotas-ordem.test.js --gerar')},`,
        `  "origem": ${JSON.stringify(origem)},`,
        '  "pilha": [',
        entradas.map(entrada => `    ${JSON.stringify(semChave(entrada))}`).join(',\n'),
        '  ],',
        '  "colisoes": [',
        colisoesDaPilha(entradas).map(par => `    ${JSON.stringify(par)}`).join(',\n'),
        '  ]',
        '}',
        '',
    ];
    return linhas.join('\n');
}

function lerFixture(arquivo = FIXTURE) {
    const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return { ...dados, pilha: numerar(dados.pilha) };
}

// --- Servidor de verdade -----------------------------------------------------------------
function prepararAmbiente() {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-rotas-ordem-'));
    process.env.ICLASS_DATA_DIR = tempRoot;
    process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
    process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
    // As rotas do modo teste fazem parte da pilha (montadas sempre; só respondem com ele).
    process.env.TEST_MODE = '1';
    return tempRoot;
}

// Fecha o banco que o require do server.js abriu na pasta temporária e apaga a pasta. No
// Windows, apagar a pasta com o database.db ainda aberto dá EPERM/EBUSY (conferência no
// Windows da F0). Devolve os arquivos da pasta que o processo ainda tinha abertos depois
// de fechar o banco (lidos de /proc/self/fd; lista vazia onde não há /proc).
async function encerrarAmbiente(tempRoot) {
    const caminhoDoBanco = require.resolve('../../backend/database.js');
    if (require.cache[caminhoDoBanco]) await require(caminhoDoBanco).close();
    const abertos = [];
    if (process.platform === 'linux' && fs.existsSync('/proc/self/fd')) {
        fs.readdirSync('/proc/self/fd').forEach(descritor => {
            try {
                const alvo = fs.readlinkSync(path.join('/proc/self/fd', descritor));
                if (alvo === tempRoot || alvo.startsWith(`${tempRoot}${path.sep}`)) abertos.push(alvo);
            } catch (error) { /* descritor fechado no meio da leitura */ }
        });
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
    return abertos;
}

function pilhaDoServidor() {
    anotarMontagem();
    const { createApp } = require('../../backend/server.js');
    return descreverPilha(createApp());
}

async function gerar() {
    const tempRoot = prepararAmbiente();
    try {
        let commit = 'desconhecido';
        try {
            commit = execFileSync('git', ['-C', RAIZ, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        } catch (error) { /* fora de um clone git */ }
        const entradas = pilhaDoServidor();
        // --origem "texto": de onde veio o código (por exemplo 'J0, fase4-int').
        const extra = process.argv.indexOf('--origem');
        const nota = extra > 0 && process.argv[extra + 1] ? ` (${process.argv[extra + 1]})` : '';
        const origem = `commit ${commit}${nota}, ${new Date().toISOString().slice(0, 10)}`;
        fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
        fs.writeFileSync(FIXTURE, textoDaFixture(entradas, origem));
        const rotas = entradas.filter(entrada => entrada.tipo === 'rota').length;
        console.log(`${path.relative(RAIZ, FIXTURE)}: ${rotas} rotas, ${entradas.length - rotas} middlewares, ${colisoesDaPilha(entradas).length} pares que colidem (${origem}).`);
    } finally {
        await encerrarAmbiente(tempRoot);
    }
}

module.exports = { anotarMontagem, descreverPilha, compararPilha, colisoesDaPilha, pedidoEmComum, lerFixture, textoDaFixture };

if (require.main === module && process.argv.includes('--gerar')) {
    gerar().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
} else if (require.main === module) {
    definirTestes();
}

function definirTestes() {
    const test = require('node:test');
    const assert = require('node:assert/strict');
    const tempRoot = prepararAmbiente();
    anotarMontagem();
    const express = require('express');

    let pilha;
    let fixture;
    test.before(() => {
        pilha = pilhaDoServidor();
        fixture = lerFixture();
    });
    // Rede para o caso de um teste falhar antes do último (que já encerra): fechar de novo
    // não faz nada (db.close devolve a mesma promessa) e o rmSync tem force.
    test.after(async () => {
        await encerrarAmbiente(tempRoot);
    });

    // Monta a pilha de mentira: cada item é ['use', caminho, nome] ou [metodo, caminho] ou
    // ['router', [...itens]] (roteador montado na raiz, como os createAdmin*Router).
    function appDeMentira(itens) {
        const app = express();
        const montar = (alvo, lista) => lista.forEach(item => {
            const [tipo, caminho, extra] = item;
            if (tipo === 'router') {
                const router = express.Router();
                montar(router, caminho);
                alvo.use(router);
            } else if (tipo === 'use') {
                const fn = { [extra]: (req, res, next) => next() }[extra];
                alvo.use(caminho, fn);
            } else {
                const middlewares = (extra || []).map(nome => ({ [nome]: (req, res, next) => next() }[nome]));
                alvo[tipo](caminho, ...middlewares, (req, res) => res.end());
            }
        });
        montar(app, itens);
        return descreverPilha(app);
    }

    const BASE = [
        ['use', '/', 'assignRequestId'],
        ['use', '/api/admin', 'adminRbacGuard'],
        ['router', [
            ['get', '/api/admin/submissions/deleted'],
            ['get', '/api/admin/submissions/:id', ['validateAdmin']],
            ['post', '/api/admin/students/create'],
            ['get', '/api/admin/library'],
        ]],
        ['router', [['get', '/api/admin/courses'], ['post', '/api/admin/courses/:id/clone']]],
        ['use', '/', 'errorHandler'],
    ];

    test('[UC-DIVISAO-001] a pilha do createApp é lida inteira, descendo nos roteadores, com os middlewares de cada rota', () => {
        const rotas = pilha.filter(entrada => entrada.tipo === 'rota');
        assert.ok(rotas.length > 300, `rotas lidas: ${rotas.length}`);
        const chaves = pilha.map(entrada => entrada.chave);
        // Rota do próprio app, de roteador montado no app e de roteador dentro do admin.js.
        ['GET /uploads/:filename', 'POST /api/admin/submissions/publish', 'GET /api/admin/system/health'].forEach(chave => {
            assert.ok(chaves.includes(chave), `${chave} na pilha`);
        });
        // Middlewares com o caminho de montagem, na ordem do createApp.
        const at = chave => chaves.indexOf(chave);
        assert.equal(at('USE / assignRequestId'), 0, 'assignRequestId é o primeiro middleware (C-G6-1)');
        assert.ok(at('USE /api/admin adminRbacGuard') > at('USE / networkPolicy'));
        assert.ok(at('USE /api/admin adminRbacGuard') < at('POST /api/admin/submissions/publish'));
        assert.equal(pilha[pilha.length - 1].chave, 'USE / errorHandler');
        // Middlewares de rota: sessão do aluno e esquema de entrada.
        const login = pilha.find(entrada => entrada.chave === 'GET /api/student/classes') || pilha.find(entrada => entrada.tipo === 'rota' && entrada.middlewares.includes('validateStudentSession'));
        assert.ok(login, 'rota do aluno com validateStudentSession');
        const reset = pilha.find(entrada => entrada.chave === 'POST /api/admin/reset-password');
        assert.deepEqual(reset && reset.middlewares, ['esquema'], 'esquema de entrada (inputSchema.body) como middleware da rota');
        assert.ok(!pilha.some(entrada => entrada.tipo === 'middleware' && entrada.nome === 'router'), 'roteador vira as rotas dele, não uma entrada');
    });

    test('[UC-DIVISAO-001] a pilha atual cumpre a fixture da J4 (nada sumiu, mesma ordem onde importa, nada novo colide)', () => {
        assert.ok(fixture.pilha.length > 300, 'fixture com a pilha da J4');
        const problemas = compararPilha(fixture.pilha, pilha);
        assert.deepEqual(problemas, [], `\n${problemas.join('\n')}\nSe a mudança foi de propósito, só a integradora gera a fixture de novo (node test/backend/rotas-ordem.test.js --gerar), nas junções.`);
    });

    test('[UC-DIVISAO-001] os pares que colidem gravados na fixture são os que a pilha da fixture tem', () => {
        const calculadas = colisoesDaPilha(fixture.pilha).map(par => `${par[0]} | ${par[1]}`);
        const gravadas = fixture.colisoes.map(par => `${par[0]} | ${par[1]}`);
        assert.deepEqual(calculadas, gravadas);
        // A fixture da J4 tem pares de verdade (rota com parâmetro e rota fixa do mesmo
        // método), então a ordem deles é conferida.
        assert.ok(gravadas.length > 0, 'há pares que colidem');
        // E o texto da fixture é o que o gerador escreveria para ela (ninguém edita à mão).
        const texto = fs.readFileSync(FIXTURE, 'utf8').replace(/\r\n/g, '\n');
        assert.equal(texto, textoDaFixture(fixture.pilha, fixture.origem), 'fixture no formato do gerador (node test/backend/rotas-ordem.test.js --gerar)');
    });

    test('[UC-DIVISAO-002] dividir um arquivo em roteadores sem trocar a ordem dos pares que colidem passa', () => {
        const fixtureMentira = appDeMentira(BASE);
        const dividida = appDeMentira([
            ['use', '/', 'assignRequestId'],
            ['use', '/api/admin', 'adminRbacGuard'],
            ['router', [['post', '/api/admin/courses/:id/clone'], ['get', '/api/admin/courses']]],
            ['router', [['get', '/api/admin/library']]],
            ['router', [['get', '/api/admin/submissions/deleted'], ['get', '/api/admin/submissions/:id', ['validateAdmin']]]],
            ['router', [['post', '/api/admin/students/create']]],
            ['use', '/', 'errorHandler'],
        ]);
        assert.deepEqual(compararPilha(fixtureMentira, dividida), []);
        // Na pilha da J4 (a fixture): as rotas de notas do fim do admin.js (export-grades,
        // gradebook, exam-analytics) indo para junto de /api/admin/submissions/create, como
        // o adminSubmissions do F1b faria.
        const notas = ['GET /api/admin/export-grades/:class/:examKey', 'GET /api/admin/gradebook', 'GET /api/admin/exam-analytics/:class/:examKey'];
        const movidas = fixture.pilha.filter(entrada => notas.includes(entrada.chave));
        assert.equal(movidas.length, notas.length);
        const resto = fixture.pilha.filter(entrada => !notas.includes(entrada.chave));
        const alvo = resto.findIndex(entrada => entrada.chave === 'POST /api/admin/submissions/create');
        const simulada = [...resto.slice(0, alvo + 1), ...movidas, ...resto.slice(alvo + 1)];
        assert.deepEqual(compararPilha(fixture.pilha, simulada), []);
    });

    test('[UC-DIVISAO-002] reprova rota que sumiu, middleware de rota trocado e par que colide em outra ordem', () => {
        const fixtureMentira = appDeMentira(BASE);
        const trocada = appDeMentira([
            ['use', '/', 'assignRequestId'],
            ['use', '/api/admin', 'adminRbacGuard'],
            ['router', [
                ['get', '/api/admin/submissions/:id'],
                ['get', '/api/admin/submissions/deleted'],
                ['get', '/api/admin/library'],
            ]],
            ['router', [['get', '/api/admin/courses'], ['post', '/api/admin/courses/:id/clone']]],
            ['use', '/', 'errorHandler'],
        ]);
        const problemas = compararPilha(fixtureMentira, trocada);
        assert.ok(problemas.some(texto => texto.startsWith('Sumiu da pilha: POST /api/admin/students/create')), problemas.join('\n'));
        assert.ok(problemas.some(texto => texto.includes('GET /api/admin/submissions/:id: os middlewares da rota eram [validateAdmin] e agora são []')), problemas.join('\n'));
        assert.ok(problemas.some(texto => texto.startsWith('Ordem trocada: GET /api/admin/submissions/deleted vinha antes de GET /api/admin/submissions/:id')), problemas.join('\n'));
        assert.equal(problemas.length, 3, problemas.join('\n'));
        // Rota levada para antes da guarda de /api/admin (ou para depois do errorHandler).
        const semGuarda = appDeMentira([
            ['use', '/', 'assignRequestId'],
            ['get', '/api/admin/library'],
            ...BASE.slice(1).map(item => (item[0] === 'router' ? ['router', item[1].filter(rota => rota[1] !== '/api/admin/library')] : item)),
        ]);
        assert.deepEqual(compararPilha(fixtureMentira, semGuarda), [
            'Ordem trocada: USE /api/admin adminRbacGuard vinha antes de GET /api/admin/library (as duas atendem /api/admin/library) e agora vem depois.',
        ]);
        // Na pilha da J4 (a fixture): um par real que colide, com a ordem trocada.
        const [primeira, segunda] = fixture.colisoes[0];
        const i = fixture.pilha.findIndex(entrada => entrada.chave === primeira);
        const j = fixture.pilha.findIndex(entrada => entrada.chave === segunda);
        assert.ok(i >= 0 && j > i, `${primeira} antes de ${segunda} na fixture`);
        const invertida = [...fixture.pilha];
        invertida[i] = fixture.pilha[j];
        invertida[j] = fixture.pilha[i];
        const reais = compararPilha(fixture.pilha, invertida);
        assert.ok(reais.some(texto => texto.startsWith(`Ordem trocada: ${primeira} vinha antes de ${segunda}`)), reais.join('\n'));
    });

    test('[UC-DIVISAO-003] roteador novo no bloco da trilha e rota nova no arquivo do domínio passam sem editar a fixture', () => {
        const fixtureMentira = appDeMentira(BASE);
        const comNovas = appDeMentira([
            ['use', '/', 'assignRequestId'],
            ['use', '/api/admin', 'adminRbacGuard'],
            ['router', [
                ['get', '/api/admin/submissions/deleted'],
                // Middleware a mais numa rota da fixture (um esquema de entrada novo).
                ['get', '/api/admin/submissions/:id', ['validateAdmin', 'limitarConsultas']],
                ['post', '/api/admin/students/create'],
                ['get', '/api/admin/library'],
                // Rota nova no arquivo do domínio.
                ['post', '/api/admin/library/legenda'],
            ]],
            ['router', [['get', '/api/admin/courses'], ['post', '/api/admin/courses/:id/clone']]],
            // Bloco '// fase 4 — trilha A': roteador novo, com middleware no caminho dele.
            ['router', [
                ['use', '/api/admin/material/versoes', 'multerMiddleware'],
                ['get', '/api/admin/material/:key/versions'],
                ['post', '/api/admin/material/:key/versions/:id/restore'],
            ]],
            ['use', '/', 'errorHandler'],
        ]);
        assert.deepEqual(compararPilha(fixtureMentira, comNovas), []);
        // Na pilha da J4 (a fixture): um roteador novo no fim do admin.js (antes do fallback
        // da interface e do errorHandler) com rotas que não colidem.
        const fim = fixture.pilha.findIndex(entrada => entrada.chave === 'POST /api/admin/courses/:id/clone');
        assert.ok(fim > 0, 'última rota do admin.js na fixture');
        const novas = appDeMentira([
            ['get', '/api/admin/material/:key/versions'],
            ['post', '/api/admin/material/:key/versions/:id/restore'],
            ['get', '/api/admin/busca-global'],
        ]);
        assert.deepEqual(compararPilha(fixture.pilha, [...fixture.pilha.slice(0, fim + 1), ...novas, ...fixture.pilha.slice(fim + 1)]), []);
    });

    test('[UC-DIVISAO-003] reprova rota nova que colide, middleware novo que alcança rota da fixture e colisão entre duas rotas novas', () => {
        const fixtureMentira = appDeMentira(BASE);
        // Rota nova depois da genérica: nunca responde (GET /api/admin/submissions/:id pega).
        const sombra = appDeMentira([...BASE.slice(0, 4), ['router', [['get', '/api/admin/submissions/resumo']]], BASE[4]]);
        assert.deepEqual(compararPilha(fixtureMentira, sombra), [
            'Colisão nova: GET /api/admin/submissions/resumo e GET /api/admin/submissions/:id atendem /api/admin/submissions/resumo.',
        ]);
        // Rota nova genérica antes de uma da fixture: passaria a responder por ela.
        const captura = appDeMentira([BASE[0], BASE[1], ['router', [['post', '/api/admin/students/:acao']]], ...BASE.slice(2)]);
        assert.deepEqual(compararPilha(fixtureMentira, captura), [
            'Colisão nova: POST /api/admin/students/:acao e POST /api/admin/students/create atendem /api/admin/students/create.',
        ]);
        // Colisão cruzada ('/a/:x/b' com '/a/c/:y'): só a URL juntada mostra.
        const cruzada = appDeMentira([...BASE.slice(0, 4), ['router', [['post', '/api/admin/:recurso/:id/clone']]], BASE[4]]);
        assert.deepEqual(compararPilha(fixtureMentira, cruzada), [
            'Colisão nova: POST /api/admin/:recurso/:id/clone e POST /api/admin/courses/:id/clone atendem /api/admin/courses/x_amostra_1/clone.',
        ]);
        // Duas rotas novas que colidem entre si (nenhuma na fixture).
        const entreNovas = appDeMentira([...BASE.slice(0, 4), ['router', [['get', '/api/admin/busca/:termo'], ['get', '/api/admin/busca/recentes']]], BASE[4]]);
        assert.deepEqual(compararPilha(fixtureMentira, entreNovas), [
            'Colisão nova: GET /api/admin/busca/:termo e GET /api/admin/busca/recentes atendem /api/admin/busca/recentes (as duas fora da fixture).',
        ]);
        // Mesmo caminho, outro método: não colide. ALL colide com todos.
        const metodos = appDeMentira([...BASE.slice(0, 4), ['router', [['post', '/api/admin/library'], ['all', '/api/admin/courses']]], BASE[4]]);
        assert.deepEqual(compararPilha(fixtureMentira, metodos), [
            'Colisão nova: ALL /api/admin/courses e GET /api/admin/courses atendem /api/admin/courses.',
        ]);
        // Middleware novo (roteador da trilha com router.use sem caminho) antes de rotas da
        // fixture: valeria para todas elas.
        const middleware = appDeMentira([BASE[0], BASE[1], ['router', [['use', '/', 'exigirAlgo'], ['get', '/api/admin/nova']]], ...BASE.slice(2)]);
        const problemas = compararPilha(fixtureMentira, middleware);
        assert.ok(problemas.includes('Middleware novo USE / exigirAlgo fica antes de GET /api/admin/submissions/deleted, que é da fixture, e alcança /api/admin/submissions/deleted.'), problemas.join('\n'));
        assert.ok(problemas.includes('Middleware novo USE / exigirAlgo fica antes de USE / errorHandler, que é da fixture, e cobre todo o caminho dele.'), problemas.join('\n'));
        // O mesmo middleware no fim, atrás das rotas, mas antes do errorHandler: cobre o
        // errorHandler (e o fallback da interface, na pilha de verdade).
        const noFim = appDeMentira([...BASE.slice(0, 4), ['router', [['use', '/', 'exigirAlgo']]], BASE[4]]);
        assert.deepEqual(compararPilha(fixtureMentira, noFim), [
            'Middleware novo USE / exigirAlgo fica antes de USE / errorHandler, que é da fixture, e cobre todo o caminho dele.',
        ]);
        // Rota nova de /api/admin antes do adminRbacGuard: sairia sem a guarda.
        const antesDaGuarda = appDeMentira([BASE[0], ['get', '/api/admin/atalho'], ...BASE.slice(1)]);
        assert.deepEqual(compararPilha(fixtureMentira, antesDaGuarda), [
            'GET /api/admin/atalho é nova e fica antes de USE /api/admin adminRbacGuard, que vale para /api/admin/atalho: sairia sem ele.',
        ]);
        // Na pilha da J4 (a fixture): rota nova depois de uma genérica, que a engoliria.
        const par = fixture.colisoes.find(item => item.some(chave => chave.includes(':')));
        const generica = par.find(chave => chave.includes(':'));
        const genericaAt = fixture.pilha.findIndex(entrada => entrada.chave === generica);
        assert.ok(genericaAt >= 0, `${generica} na fixture`);
        const [metodo, caminho] = generica.split(' ');
        const caminhoNovo = caminho.replace(/:[A-Za-z_]+$/, 'rota-nova');
        const nova = { tipo: 'rota', metodo, caminho: caminhoNovo, middlewares: [], chave: `${metodo} ${caminhoNovo}` };
        const reais = compararPilha(fixture.pilha, [...fixture.pilha.slice(0, genericaAt + 1), nova, ...fixture.pilha.slice(genericaAt + 1)]);
        assert.deepEqual(reais, [`Colisão nova: ${nova.chave} e ${generica} atendem ${caminhoNovo}.`]);
    });

    test('[UC-DIVISAO-003] reprova entrada nova que pula uma guarda (amostras das duas cruzadas, middlewares da raiz, middleware antes da sessão)', () => {
        const fixtureMentira = appDeMentira(BASE);
        // Middleware novo num caminho fixo antes da rota genérica que atendia esse caminho:
        // /api/admin/submissions/especial era do GET /api/admin/submissions/:id.
        const antesDaGenerica = appDeMentira([BASE[0], BASE[1], ['router', [
            ['get', '/api/admin/submissions/deleted'],
            ['use', '/api/admin/submissions/especial', 'interceptar'],
            ...BASE[2][1].slice(1),
        ]], ...BASE.slice(3)]);
        assert.deepEqual(compararPilha(fixtureMentira, antesDaGenerica), [
            'Middleware novo USE /api/admin/submissions/especial interceptar fica antes de GET /api/admin/submissions/:id, que é da fixture, e alcança /api/admin/submissions/especial.',
        ]);
        // Rota nova com parâmetro antes da guarda de /api/admin: /api/admin/lista sairia sem ela.
        const paramAntesDaGuarda = appDeMentira([BASE[0], ['get', '/api/:recurso/lista'], ...BASE.slice(1)]);
        assert.deepEqual(compararPilha(fixtureMentira, paramAntesDaGuarda), [
            'GET /api/:recurso/lista é nova e fica antes de USE /api/admin adminRbacGuard, que vale para /api/admin/lista: sairia sem ele.',
        ]);
        // Middleware a mais na rota da fixture, mas na frente do que ela tinha (rodaria antes
        // do validateAdmin).
        const naFrente = appDeMentira(BASE.map(item => (item[0] === 'router'
            ? ['router', item[1].map(rota => (rota[1] === '/api/admin/submissions/:id' ? ['get', rota[1], ['limitarConsultas', 'validateAdmin']] : rota))]
            : item)));
        assert.deepEqual(compararPilha(fixtureMentira, naFrente), [
            'GET /api/admin/submissions/:id: os middlewares da rota eram [validateAdmin] e agora são [limitarConsultas, validateAdmin].',
        ]);
        // Rota nova antes de um middleware da raiz que vem antes de todas as rotas.
        const antesDaRaiz = appDeMentira([['get', '/api/admin/atalho'], ...BASE]);
        const problemas = compararPilha(fixtureMentira, antesDaRaiz);
        assert.ok(problemas.includes('GET /api/admin/atalho é nova e fica antes de middleware da raiz que vale para GET /api/admin/submissions/deleted e as outras rotas da fixture depois dele (USE / assignRequestId): sairia sem ele.'), problemas.join('\n'));

        // Na pilha da J4 (a fixture).
        const at = chave => {
            const indice = fixture.pilha.findIndex(entrada => entrada.chave === chave);
            assert.ok(indice >= 0, `${chave} na fixture`);
            return indice;
        };
        const inserir = (indice, ...novas) => [...fixture.pilha.slice(0, indice), ...novas, ...fixture.pilha.slice(indice)];
        const rota = (metodo, caminho, middlewares = []) => ({ tipo: 'rota', metodo, caminho, middlewares, chave: `${metodo} ${caminho}` });
        // Middleware novo em /api/admin/reports/especial antes do GET /api/admin/reports/:id.
        const especial = { tipo: 'middleware', caminho: '/api/admin/reports/especial', nome: 'interceptar', chave: 'USE /api/admin/reports/especial interceptar' };
        assert.deepEqual(compararPilha(fixture.pilha, inserir(at('GET /api/admin/reports/:id'), especial)), [
            'Middleware novo USE /api/admin/reports/especial interceptar fica antes de GET /api/admin/reports/:id, que é da fixture, e alcança /api/admin/reports/especial.',
        ]);
        // GET /api/:recurso/lista antes do adminRbacGuard: sem a guarda, sem o middleware do
        // fórum e sem o previewSessionGuard.
        const lista = compararPilha(fixture.pilha, inserir(at('USE /api/admin adminRbacGuard'), rota('GET', '/api/:recurso/lista')));
        assert.ok(lista.includes('GET /api/:recurso/lista é nova e fica antes de USE /api/admin adminRbacGuard, que vale para /api/admin/lista: sairia sem ele.'), lista.join('\n'));
        assert.ok(lista.some(texto => texto.includes('(USE / previewSessionGuard)')), lista.join('\n'));
        // Rota nova do aluno no server.js antes da compressão, do parser do JSON, do
        // persistenceContext, da manutenção e do previewSessionGuard.
        const atalho = compararPilha(fixture.pilha, inserir(at('USE / compressTextResponsesMiddleware'), rota('POST', '/api/student/atalho-novo')));
        assert.equal(atalho.length, 1, atalho.join('\n'));
        ['USE / compressTextResponsesMiddleware', 'USE / persistenceContext', 'USE / networkPolicy', 'USE / previewSessionGuard'].forEach(chave => {
            assert.ok(atalho[0].includes(chave), `${chave} em: ${atalho[0]}`);
        });
        // Rota nova de /api ao lado de /uploads: antes da manutenção e do previewSessionGuard.
        const aoLado = at('GET /uploads/:filename') + 1;
        const apiAoLado = compararPilha(fixture.pilha, inserir(aoLado, rota('GET', '/api/publico/marca/:arquivo')));
        assert.equal(apiAoLado.length, 1, apiAoLado.join('\n'));
        assert.ok(apiAoLado[0].includes('USE / previewSessionGuard'), apiAoLado[0]);
        // Com outro primeiro trecho, ao lado de /uploads, pode (nenhuma rota da fixture desse
        // trecho depois da manutenção).
        assert.deepEqual(compararPilha(fixture.pilha, inserir(aoLado, rota('GET', '/marca-publica/:arquivo'))), []);
        // Middleware a mais na frente do validateStudentSession do log-activity.
        const logActivity = fixture.pilha.find(entrada => entrada.chave === 'POST /api/student/log-activity');
        assert.deepEqual(logActivity.middlewares.slice(0, 1), ['validateStudentSession']);
        const comLimite = fixture.pilha.map(entrada => (entrada === logActivity ? { ...entrada, middlewares: ['limitarConsultas', ...entrada.middlewares] } : entrada));
        assert.deepEqual(compararPilha(fixture.pilha, comLimite), [
            `POST /api/student/log-activity: os middlewares da rota eram [${logActivity.middlewares.join(', ')}] e agora são [limitarConsultas, ${logActivity.middlewares.join(', ')}].`,
        ]);
        // Depois deles, pode.
        const comEsquema = fixture.pilha.map(entrada => (entrada === logActivity ? { ...entrada, middlewares: [...entrada.middlewares, 'esquema'] } : entrada));
        assert.deepEqual(compararPilha(fixture.pilha, comEsquema), []);
    });

    test('[UC-DIVISAO-003] reprova entrada nova depois do fallback da interface ou do errorHandler', () => {
        const fixtureMentira = appDeMentira(BASE);
        // Rota nova depois do errorHandler: o erro dela sairia sem ele.
        const depoisDoErro = appDeMentira([...BASE, ['get', '/api/admin/tardia']]);
        assert.deepEqual(compararPilha(fixtureMentira, depoisDoErro), [
            'GET /api/admin/tardia é nova e fica depois de middleware da fixture que vem depois de todas as rotas dela e vale para /api/admin/tardia (USE / errorHandler): ele atende o pedido antes ou a entrada nova fica sem ele.',
        ]);
        // Middleware novo no fim, também.
        const middlewareNoFim = appDeMentira([...BASE, ['use', '/api', 'naoAchou']]);
        assert.deepEqual(compararPilha(fixtureMentira, middlewareNoFim), [
            'USE /api naoAchou é nova e fica depois de middleware da fixture que vem depois de todas as rotas dela e vale para /api (USE / errorHandler): ele atende o pedido antes ou a entrada nova fica sem ele.',
        ]);
        // Na pilha da J4 (a fixture): rota nova entre o fallback da interface (que devolve o
        // index.html) e o errorHandler, e depois dos dois.
        const ultima = fixture.pilha.length - 1;
        assert.equal(fixture.pilha[ultima].chave, 'USE / errorHandler');
        const fallback = fixture.pilha[ultima - 1];
        assert.equal(fallback.tipo, 'middleware');
        assert.equal(fallback.caminho, '/');
        const manifesto = { tipo: 'rota', metodo: 'GET', caminho: '/manifest-novo.json', middlewares: [], chave: 'GET /manifest-novo.json' };
        const entre = [...fixture.pilha.slice(0, ultima), manifesto, fixture.pilha[ultima]];
        assert.deepEqual(compararPilha(fixture.pilha, entre), [
            `GET /manifest-novo.json é nova e fica depois de middleware da fixture que vem depois de todas as rotas dela e vale para /manifest-novo.json (${fallback.chave}): ele atende o pedido antes ou a entrada nova fica sem ele.`,
        ]);
        assert.deepEqual(compararPilha(fixture.pilha, [...fixture.pilha, manifesto]), [
            `GET /manifest-novo.json é nova e fica depois de middleware da fixture que vem depois de todas as rotas dela e vale para /manifest-novo.json (${fallback.chave}, USE / errorHandler): ele atende o pedido antes ou a entrada nova fica sem ele.`,
        ]);
        // Antes do fallback (no fim do admin.js ou num roteador novo montado antes dele), pode.
        assert.deepEqual(compararPilha(fixture.pilha, [...fixture.pilha.slice(0, ultima - 1), manifesto, ...fixture.pilha.slice(ultima - 1)]), []);
    });

    test('[UC-DIVISAO-001] a chave repete com #n para middlewares anônimos no mesmo caminho', () => {
        const entradas = appDeMentira([['use', '/', ''], ['use', '/', ''], ['get', '/x']]);
        assert.deepEqual(entradas.map(entrada => entrada.chave), ['USE / (anônima)', 'USE / (anônima) #2', 'GET /x']);
        assert.equal(pedidoEmComum(entradas[0], entradas[2]), '/x');
    });

    // Por último: os outros testes usam a pilha já lida, sem tocar no banco.
    test('fecha o banco aberto pelo server.js antes de apagar a pasta temporária (no Windows, EPERM)', async () => {
        assert.ok(fs.existsSync(path.join(tempRoot, 'database.db')), 'o require do server.js abriu o banco na pasta temporária');
        const abertos = await encerrarAmbiente(tempRoot);
        assert.deepEqual(abertos, [], 'nenhum arquivo da pasta temporária aberto depois de fechar o banco');
        assert.equal(fs.existsSync(tempRoot), false, 'pasta temporária apagada');
    });
}
