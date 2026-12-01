// Pré-carga que registra as rotas do servidor executadas pelos testes (fase 4, AG24;
// ENG-08, decisão D6 e contrato K4 do G5). Uso:
//   NODE_OPTIONS='--require "<repo>/test/support/rotas-executadas.js"' ICLASS_ROTAS_DIR=<pasta> node --test ...
// (o scripts/qualidade/rotas-testadas.js monta isso sozinho). Sem ICLASS_ROTAS_DIR não faz
// nada. Pelo NODE_OPTIONS ela vale também nos processos filhos dos testes (servidor
// subido com spawn, CLI de backup...).
//
// Como mede: embrulha Route.prototype.dispatch e Layer.prototype.handleRequest do pacote
// 'router' (o do express 5, resolvido a partir do express da raiz do repositório), sem
// trocar nada nas rotas. Cada processo grava ICLASS_ROTAS_DIR/<pid>-<arquivo>.json com
//   { arquivo, pid, executadas: ['GET /api/x', ...], despachadas: [...] }
// - executadas: o último tratador da rota (o handler de verdade) rodou; um 401/403 do
//   adminRbacGuard (app.use de /api/admin), de um validateAdmin passado como middleware da
//   rota ou um 400 do esquema de entrada, que param antes dele, não contam. Um guarda
//   chamado DENTRO do tratador final (validateAdmin dentro de POST /api/branding e
//   GET /api/courses, em common.js) não é visível daqui: a rota conta como executada;
// - despachadas: a rota casou com o pedido (mesmo que um guarda tenha respondido antes).
// Uma rota router.all('/x') ou app.all('/x') fica gravada com o método do pedido
// ('POST /x'); o script conta a chave 'ALL /x' do catálogo como executada quando algum
// método dela foi.
// <arquivo> é o arquivo de teste que originou o processo: o próprio arquivo *.test.js, ou,
// num processo filho, o do teste que o criou (variável ICLASS_ROTAS_ORIGEM, herdada).
// O arquivo é regravado (gravação em .tmp e rename) a cada rota nova, então um processo
// encerrado à força perde no máximo a rota que estava gravando. Se o arquivo já existe
// (outro processo do mesmo teste, já encerrado, teve o mesmo pid: o Windows reaproveita pid
// depressa), a primeira gravação junta o que ele tinha, em vez de apagar.
// Nada aqui pode derrubar o teste: qualquer erro desliga a medição em silêncio.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIR = process.env.ICLASS_ROTAS_DIR;
const RAIZ = path.resolve(__dirname, '..', '..');
const PADRAO_TESTE = /\.test\.[cm]?js$/i;

function nomeSeguro(texto) {
    return String(texto || 'desconhecido').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'desconhecido';
}

function arquivoDeOrigem() {
    const atual = process.argv[1] ? path.basename(process.argv[1]) : '';
    if (atual && PADRAO_TESTE.test(atual)) return atual;
    return process.env.ICLASS_ROTAS_ORIGEM || atual || 'desconhecido';
}

// Caminhos que a rota responde: texto, lista (router.get(['/a', '/b'])) ou expressão regular.
function caminhosDaRota(route) {
    const lista = Array.isArray(route.path) ? route.path : [route.path];
    return lista.map(item => (typeof item === 'string' ? item : String(item)));
}

// Mesmo cálculo do Route.prototype.dispatch: HEAD cai no GET quando a rota não tem HEAD.
function metodoDoPedido(route, req) {
    const metodo = typeof req.method === 'string' ? req.method.toLowerCase() : '';
    if (metodo === 'head' && !(route.methods && route.methods.head)) return 'get';
    return metodo;
}

// O tratador final da rota para o método: a última camada que atende o método (ou todos).
function camadaFinal(route, metodo) {
    const pilha = Array.isArray(route.stack) ? route.stack : [];
    for (let i = pilha.length - 1; i >= 0; i -= 1) {
        const camada = pilha[i];
        if (!camada.method || camada.method === metodo) return camada;
    }
    return null;
}

function instalar() {
    if (!DIR) return false;
    let routerIndex;
    try {
        const express = require.resolve('express', { paths: [RAIZ] });
        routerIndex = require.resolve('router', { paths: [path.dirname(express)] });
    } catch {
        return false;
    }
    const Route = require(path.join(path.dirname(routerIndex), 'lib', 'route.js'));
    const Layer = require(path.join(path.dirname(routerIndex), 'lib', 'layer.js'));
    if (!Route || !Route.prototype || typeof Route.prototype.dispatch !== 'function') return false;
    if (!Layer || !Layer.prototype || typeof Layer.prototype.handleRequest !== 'function') return false;
    if (Route.prototype.dispatch.__iclassRotas) return true;

    const arquivo = arquivoDeOrigem();
    // Os filhos deste processo herdam a origem (o NODE_OPTIONS já vai junto).
    process.env.ICLASS_ROTAS_ORIGEM = arquivo;
    const destino = path.join(DIR, `${process.pid}-${nomeSeguro(arquivo)}.json`);
    const executadas = new Set();
    const despachadas = new Set();
    let ligado = true;
    let juntouAnterior = false;

    // Pid reaproveitado: dois processos com o mesmo pid nunca rodam ao mesmo tempo, então o
    // arquivo que já existe é de um processo encerrado e as rotas dele continuam valendo.
    function juntarAnterior() {
        juntouAnterior = true;
        let anterior;
        try {
            anterior = JSON.parse(fs.readFileSync(destino, 'utf8'));
        } catch {
            return;
        }
        if (!anterior || anterior.arquivo !== arquivo) return;
        for (const [conjunto, lista] of [[executadas, anterior.executadas], [despachadas, anterior.despachadas]]) {
            if (Array.isArray(lista)) lista.forEach(chave => { if (typeof chave === 'string') conjunto.add(chave); });
        }
    }

    function gravar() {
        if (!ligado) return;
        try {
            if (!juntouAnterior) juntarAnterior();
            fs.mkdirSync(DIR, { recursive: true });
            const temporario = `${destino}.tmp`;
            fs.writeFileSync(temporario, JSON.stringify({
                arquivo,
                pid: process.pid,
                executadas: [...executadas].sort(),
                despachadas: [...despachadas].sort(),
            }));
            fs.renameSync(temporario, destino);
        } catch {
            ligado = false;
        }
    }

    function anotar(conjunto, route, metodo) {
        let mudou = false;
        for (const caminho of caminhosDaRota(route)) {
            const chave = `${metodo.toUpperCase()} ${caminho}`;
            if (conjunto.has(chave)) continue;
            conjunto.add(chave);
            mudou = true;
        }
        if (mudou) gravar();
    }

    const dispatchOriginal = Route.prototype.dispatch;
    const dispatch = function dispatch(req, res, done) {
        try {
            if (ligado && req && Array.isArray(this.stack) && this.stack.length) {
                anotar(despachadas, this, metodoDoPedido(this, req));
            }
        } catch {
            ligado = false;
        }
        return dispatchOriginal.call(this, req, res, done);
    };
    dispatch.__iclassRotas = true;
    Route.prototype.dispatch = dispatch;

    const handleRequestOriginal = Layer.prototype.handleRequest;
    Layer.prototype.handleRequest = function handleRequest(req, res, next) {
        try {
            const route = req && req.route;
            // Só a camada de dentro de uma rota (o req.route é a rota que despachou) e só a
            // última dela; middleware de app.use e de router.use não passa por aqui com
            // req.route apontando para a rota dona da camada.
            if (ligado && route && typeof route.dispatch === 'function' && Array.isArray(route.stack)
                && this.handle && this.handle.length <= 3) {
                const metodo = metodoDoPedido(route, req);
                if (camadaFinal(route, metodo) === this) anotar(executadas, route, metodo);
            }
        } catch {
            ligado = false;
        }
        return handleRequestOriginal.call(this, req, res, next);
    };
    return true;
}

try {
    instalar();
} catch {
    // A medição nunca derruba o processo medido.
}
