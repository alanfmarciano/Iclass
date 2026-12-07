// Conferência de rotas testadas (fase 4, AG24; ENG-08, decisões D5 e D6 e contrato K4 do G5).
// [UC-ROTASTESTE-001] pré-carga test/support/rotas-executadas.js: grava só as rotas cujo
// tratador final rodou (o guarda que responde antes não conta), também nos processos filhos,
// sem mudar a resposta de nenhuma rota; sem ICLASS_ROTAS_DIR não faz nada; pid reaproveitado
// (Windows) junta as rotas do processo anterior em vez de apagá-las.
// [UC-ROTASTESTE-002] scripts/qualidade/rotas-testadas.js: catálogo lido do código, rota
// nova sem teste fora de test/qualidade/rotas-sem-teste.json reprova, rota da lista que
// passou a ter teste ou que sumiu só avisa (a lista só diminui), varredura fora da conta;
// o --atualizar diz o que saiu e recusa rota que entraria na lista sem --permitir-novas; o
// modo padrão roda a suíte com a pré-carga e reprova se ela falhar.
// [UC-ROTASTESTE-003] o repositório: catálogo sem rota de caminho dinâmico, igual às rotas que
// o createApp e o createBootApp montam de verdade (rota que o catálogo não acha sairia da
// conferência sem aviso), e a lista bem formada; as montagens que servem arquivos por
// router.use (a apostila web isolada em /pagina-web, o build em /assets) ficam fora do
// catálogo por decisão da J0, cada uma com o seu teste de comportamento. A conferência
// inteira (a suíte com a pré-carga) roda pelo próprio script.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const PRECARGA = path.join(RAIZ, 'test', 'support', 'rotas-executadas.js');
const SCRIPT = path.join(RAIZ, 'scripts', 'qualidade', 'rotas-testadas.js');
const EXPRESS = require.resolve('express', { paths: [RAIZ] });
const rotas = () => require(SCRIPT);

function pastaTemporaria(t, prefixo) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    return pasta;
}

// Ambiente limpo para o processo filho: sem a medição da rodada que estiver em volta.
function ambiente(extra = {}) {
    const env = { ...process.env };
    ['ICLASS_ROTAS_ORIGEM', 'ICLASS_ROTAS_DIR', 'NODE_OPTIONS'].forEach(chave => { delete env[chave]; });
    Object.entries(extra).forEach(([chave, valor]) => { if (valor !== undefined) env[chave] = valor; });
    return env;
}

const comPrecarga = dir => ambiente({
    ICLASS_ROTAS_DIR: dir,
    NODE_OPTIONS: `--require ${JSON.stringify(PRECARGA)}`,
});

// App de teste: 2 rotas simples (1 chamada), um guarda que responde 401, uma rota com dois
// caminhos, um tratador async que falha e um processo neto com outra rota.
function escreverAppDeTeste(pasta) {
    const arquivo = path.join(pasta, 'mini-app.test.js');
    const neto = `
        const express = require(${JSON.stringify(EXPRESS)});
        const app = express();
        app.get('/neto', (req, res) => res.json({ neto: true }));
        app.get('/neto-sem-chamada', (req, res) => res.json({}));
        const server = app.listen(0, '127.0.0.1', async () => {
            const res = await fetch('http://127.0.0.1:' + server.address().port + '/neto');
            process.stdout.write(String(res.status));
            server.close();
        });`;
    fs.writeFileSync(arquivo, `
        const express = require(${JSON.stringify(EXPRESS)});
        const { spawnSync } = require('node:child_process');
        const app = express();
        const guarda = (req, res, next) => (req.headers['x-ok'] ? next() : res.status(401).json({ error: 'sem sessão' }));
        app.get('/um', (req, res) => res.json({ ok: 1 }));
        app.post('/dois/:id', (req, res) => res.json({ ok: 2 }));
        app.get('/guardado', guarda, (req, res) => res.json({ ok: 3 }));
        app.get(['/a', '/b'], (req, res) => res.json({ ok: 4 }));
        app.get('/falha', async () => { throw new Error('falhou de propósito'); });
        app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
        const server = app.listen(0, '127.0.0.1', async () => {
            const base = 'http://127.0.0.1:' + server.address().port;
            const saida = {};
            for (const [metodo, caminho] of [['GET', '/um'], ['HEAD', '/um'], ['GET', '/guardado'], ['GET', '/b'], ['GET', '/falha'], ['GET', '/nao-existe']]) {
                const res = await fetch(base + caminho, { method: metodo });
                saida[metodo + ' ' + caminho] = [res.status, metodo === 'HEAD' ? '' : await res.text()];
            }
            const neto = spawnSync(process.execPath, ['-e', ${JSON.stringify(neto)}], { encoding: 'utf8' });
            saida.neto = neto.stdout;
            server.close(() => { process.stdout.write(JSON.stringify(saida)); });
        });
    `);
    return arquivo;
}

function rodar(arquivo, env) {
    const resultado = spawnSync(process.execPath, [arquivo], { env, encoding: 'utf8', cwd: path.dirname(arquivo), timeout: 60000 });
    assert.equal(resultado.status, 0, resultado.stderr);
    return JSON.parse(resultado.stdout);
}

function lerGravados(dir) {
    return fs.readdirSync(dir).filter(nome => nome.endsWith('.json')).map(nome => ({ nome, ...JSON.parse(fs.readFileSync(path.join(dir, nome), 'utf8')) }));
}

test('[UC-ROTASTESTE-001] a pré-carga grava só as rotas cujo tratador rodou, sem mudar as respostas', t => {
    const pasta = pastaTemporaria(t, 'iclass-rotas-app-');
    const dir = path.join(pasta, 'hits');
    const arquivo = escreverAppDeTeste(pasta);

    const sem = rodar(arquivo, ambiente());
    const com = rodar(arquivo, comPrecarga(dir));
    assert.deepEqual(com, sem, 'a pré-carga não muda nenhuma resposta');
    assert.equal(com['GET /um'][0], 200);
    assert.equal(com['GET /guardado'][0], 401);
    assert.equal(com['GET /falha'][0], 500, 'o erro do tratador async continua indo para o tratador de erro');
    assert.match(com['GET /falha'][1], /falhou de propósito/);
    assert.equal(com.neto, '200');

    const gravados = lerGravados(dir);
    assert.equal(gravados.length, 2, `um arquivo por processo (filho e neto): ${gravados.map(item => item.nome).join(', ')}`);
    gravados.forEach(item => {
        assert.equal(item.arquivo, 'mini-app.test.js', 'o neto leva o nome do teste que o criou');
        assert.equal(item.nome, `${item.pid}-mini-app.test.js.json`);
    });
    const filho = gravados.find(item => item.executadas.includes('GET /um'));
    const neto = gravados.find(item => item !== filho);
    // A rota de dois caminhos conta os dois (o tratador é o mesmo); HEAD cai no GET;
    // POST /dois/:id não foi chamada e o guarda parou o /guardado antes do tratador.
    assert.deepEqual(filho.executadas, ['GET /a', 'GET /b', 'GET /falha', 'GET /um']);
    assert.deepEqual(filho.despachadas, ['GET /a', 'GET /b', 'GET /falha', 'GET /guardado', 'GET /um']);
    assert.deepEqual(neto.executadas, ['GET /neto']);
    assert.ok(!fs.readdirSync(dir).some(nome => nome.endsWith('.tmp')), 'sem arquivo temporário sobrando');
});

test('[UC-ROTASTESTE-001] pid reaproveitado: o arquivo de um processo anterior do mesmo teste é juntado, não apagado', t => {
    const pasta = pastaTemporaria(t, 'iclass-rotas-pid-');
    const dir = path.join(pasta, 'hits');
    const script = path.join(pasta, 'reuso.test.js');
    // Simula o processo anterior com o mesmo pid (o Windows reaproveita pid depressa) e um
    // de outro teste que por acaso gravou com o mesmo nome (não pode ser juntado).
    fs.writeFileSync(script, `
        const fs = require('node:fs');
        const path = require('node:path');
        const express = require(${JSON.stringify(EXPRESS)});
        const dir = process.env.ICLASS_ROTAS_DIR;
        fs.mkdirSync(dir, { recursive: true });
        const destino = path.join(dir, process.pid + '-reuso.test.js.json');
        fs.writeFileSync(destino, JSON.stringify({ arquivo: process.argv[2], pid: process.pid, executadas: ['GET /antiga'], despachadas: ['GET /antiga', 'GET /barrada'] }));
        const app = express();
        app.get('/nova', (req, res) => res.json({ ok: true }));
        const server = app.listen(0, '127.0.0.1', async () => {
            const res = await fetch('http://127.0.0.1:' + server.address().port + '/nova');
            server.close(() => process.stdout.write(String(res.status)));
        });
    `);
    const rodarReuso = origem => {
        fs.rmSync(dir, { recursive: true, force: true });
        const resultado = spawnSync(process.execPath, [script, origem], { env: comPrecarga(dir), encoding: 'utf8', cwd: pasta, timeout: 60000 });
        assert.equal(resultado.status, 0, resultado.stderr);
        assert.equal(resultado.stdout, '200');
        const gravados = lerGravados(dir);
        assert.equal(gravados.length, 1);
        return gravados[0];
    };
    const juntado = rodarReuso('reuso.test.js');
    assert.deepEqual(juntado.executadas, ['GET /antiga', 'GET /nova']);
    assert.deepEqual(juntado.despachadas, ['GET /antiga', 'GET /barrada', 'GET /nova']);
    const deOutro = rodarReuso('outro.test.js');
    assert.equal(deOutro.arquivo, 'reuso.test.js');
    assert.deepEqual(deOutro.executadas, ['GET /nova'], 'arquivo de outra origem não entra na conta deste teste');
});

test('[UC-ROTASTESTE-001] sem ICLASS_ROTAS_DIR a pré-carga não grava nada nem embrulha o router', t => {
    const pasta = pastaTemporaria(t, 'iclass-rotas-desligada-');
    const script = path.join(pasta, 'desligada.test.js');
    fs.writeFileSync(script, `
        const path = require('node:path');
        const express = require.resolve(${JSON.stringify(EXPRESS)});
        const router = require.resolve('router', { paths: [path.dirname(express)] });
        const Route = require(path.join(path.dirname(router), 'lib', 'route.js'));
        process.stdout.write(JSON.stringify({ embrulhado: !!Route.prototype.dispatch.__iclassRotas, origem: process.env.ICLASS_ROTAS_ORIGEM || null }));
    `);
    const env = ambiente({ ICLASS_ROTAS_DIR: undefined, NODE_OPTIONS: `--require ${JSON.stringify(PRECARGA)}` });
    const resultado = spawnSync(process.execPath, [script], { env, encoding: 'utf8', cwd: pasta });
    assert.equal(resultado.status, 0, resultado.stderr);
    assert.deepEqual(JSON.parse(resultado.stdout), { embrulhado: false, origem: null });
    assert.deepEqual(fs.readdirSync(pasta), ['desligada.test.js']);

    const ligada = spawnSync(process.execPath, [script], { env: comPrecarga(path.join(pasta, 'hits')), encoding: 'utf8', cwd: pasta });
    assert.deepEqual(JSON.parse(ligada.stdout), { embrulhado: true, origem: 'desligada.test.js' });
});

function escreverRepositorio(raiz, { rotasExtras = '', lista } = {}) {
    fs.mkdirSync(path.join(raiz, 'backend', 'routes'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'backend', 'routes', 'exemplo.js'), `
const express = require('express');
const router = express.Router();
const CAMINHO_FIXO = '/api/fixo';
router.get('/api/um', (req, res) => res.json({}));
router.post("/api/dois/:id", validar, (req, res) => res.json({}));
router.get(['/data.js', '/api/data.js'], (req, res) => res.json({}));
router.post(CAMINHO_FIXO, (req, res) => res.json({}));
// router.get('/api/comentada', (req, res) => res.json({}));
/*
 * router.get('/api/no-bloco', ...)
 */
router.use('/api/forum', (req, res, next) => next());
const mapa = new Map(); mapa.get('/api/nao-e-rota');
${rotasExtras}
module.exports = router;
`);
    fs.writeFileSync(path.join(raiz, 'backend', 'server.js'), `
const app = express();
app.set('trust proxy', true);
const valor = app.get('trust proxy');
app.get('/uploads/:filename', (req, res) => res.end());
app.get('/imagens/*path', (req, res) => res.end());
const boot = express();
boot.get('/api/health', (req, res) => res.end());
`);
    if (lista) {
        fs.mkdirSync(path.join(raiz, 'test', 'qualidade'), { recursive: true });
        fs.writeFileSync(path.join(raiz, 'test', 'qualidade', 'rotas-sem-teste.json'), rotas().textoDaLista(lista));
    }
}

test('[UC-ROTASTESTE-002] o catálogo lê as rotas do código e aponta caminho que não é texto', t => {
    const raiz = pastaTemporaria(t, 'iclass-rotas-catalogo-');
    escreverRepositorio(raiz, { rotasExtras: "router.get(caminhoDinamico, (req, res) => res.json({}));\nrouter.get(`/api/${'x'}`, (req, res) => res.json({}));\nrouter.all('/api/todas', (req, res) => res.json({}));" });
    const { rotas: catalogo, naoResolvidas } = rotas().catalogoDeRotas(raiz);
    assert.deepEqual(catalogo.map(rota => rota.chave).sort(), [
        'ALL /api/todas', 'GET /api/data.js', 'GET /api/health', 'GET /api/um', 'GET /data.js', 'GET /imagens/*path', 'GET /uploads/:filename',
        'POST /api/dois/:id', 'POST /api/fixo',
    ]);
    assert.deepEqual(catalogo.find(rota => rota.chave === 'GET /api/um'), { chave: 'GET /api/um', arquivo: 'backend/routes/exemplo.js', linha: 5 });
    assert.deepEqual(naoResolvidas.map(item => `${item.arquivo}:${item.linha}`), ['backend/routes/exemplo.js:15', 'backend/routes/exemplo.js:16']);
});

test('[UC-ROTASTESTE-002] rota nova sem teste reprova; a lista só diminui e o que cai só avisa', () => {
    const catalogo = ['GET /um', 'POST /dois', 'GET /nova', 'GET /tres'].map((chave, indice) => ({ chave, arquivo: 'backend/routes/x.js', linha: indice + 1 }));
    const executadas = new Map([['GET /um', new Set(['a.test.js'])], ['GET /tres', new Set(['b.test.js'])]]);
    const resultado = rotas().compararRotas({
        catalogo, executadas, despachadas: new Set(['GET /nova']), lista: ['GET /sumiu', 'GET /tres', 'POST /dois'],
    });
    assert.deepEqual(resultado.falhas, [{ rota: 'GET /nova', onde: ['backend/routes/x.js:3'], parouNoGuarda: true }]);
    assert.deepEqual(resultado.jaTestadas, ['GET /tres']);
    assert.deepEqual(resultado.inexistentes, ['GET /sumiu']);
    assert.deepEqual(resultado.semTeste, ['GET /nova', 'POST /dois']);
    assert.equal(resultado.total, 4);
    assert.equal(resultado.testadas, 2);

    // router.all/app.all: a pré-carga grava o método do pedido; o catálogo tem 'ALL /x'.
    const comAll = rotas().compararRotas({
        catalogo: [{ chave: 'ALL /todas', arquivo: 'x.js', linha: 1 }, { chave: 'ALL /nunca', arquivo: 'x.js', linha: 2 }],
        executadas: new Map([['POST /todas', new Set(['a.test.js'])], ['GET /nunca/outra', new Set(['a.test.js'])]]),
        lista: [],
    });
    assert.deepEqual(comAll.semTeste, ['ALL /nunca']);
    assert.equal(comAll.testadas, 1);
});

test('[UC-ROTASTESTE-002] a varredura entrada-e-erros não conta e arquivo estragado é apontado', t => {
    const dir = pastaTemporaria(t, 'iclass-rotas-lidas-');
    fs.writeFileSync(path.join(dir, '1-entrada-e-erros.test.js.json'), JSON.stringify({ arquivo: 'entrada-e-erros.test.js', executadas: ['GET /so-na-varredura'] }));
    fs.writeFileSync(path.join(dir, '2-a.test.js.json'), JSON.stringify({ arquivo: 'a.test.js', executadas: ['GET /um'], despachadas: ['GET /um', 'GET /guardado'] }));
    fs.writeFileSync(path.join(dir, '3-a.test.js.json'), JSON.stringify({ arquivo: 'a.test.js', executadas: ['GET /dois'] }));
    fs.writeFileSync(path.join(dir, '4-b.test.js.json'), '{"arquivo": "b.test.js", "execut');
    const lidas = rotas().lerExecutadas(dir);
    assert.deepEqual([...lidas.executadas.keys()].sort(), ['GET /dois', 'GET /um']);
    assert.deepEqual([...lidas.despachadas].sort(), ['GET /guardado', 'GET /um']);
    assert.deepEqual([...lidas.ignorados], ['entrada-e-erros.test.js']);
    assert.deepEqual([...lidas.arquivos], ['a.test.js']);
    assert.deepEqual(lidas.invalidos, ['4-b.test.js.json']);
    assert.ok(fs.existsSync(path.join(RAIZ, 'test', 'backend', 'entrada-e-erros.test.js')), 'a varredura que fica fora da conta ainda tem este nome');
});

test('[UC-ROTASTESTE-002] a lista precisa estar em ordem, sem repetição e no formato "MÉTODO /caminho"', t => {
    const pasta = pastaTemporaria(t, 'iclass-rotas-lista-');
    const arquivo = path.join(pasta, 'lista.json');
    fs.writeFileSync(arquivo, JSON.stringify({ rotas: ['POST /b', 'GET /a', 'GET /a', 'get /c', 'GET sem-barra'] }));
    const { problemas } = rotas().lerLista(arquivo);
    assert.equal(problemas.length, 4, problemas.join('\n'));
    assert.match(problemas.join('\n'), /"get \/c"/);
    assert.match(problemas.join('\n'), /"GET sem-barra"/);
    assert.match(problemas.join('\n'), /repetida/);
    assert.match(problemas.join('\n'), /ordem alfabética/);
    fs.writeFileSync(arquivo, rotas().textoDaLista(['POST /b', 'GET /a', 'GET /a']));
    assert.deepEqual(rotas().lerLista(arquivo), { rotas: ['GET /a', 'POST /b'], problemas: [] });
    assert.match(rotas().lerLista(path.join(pasta, 'nao-existe.json')).problemas[0], /não existe/);
});

function rodarScript(argumentos) {
    const resultado = spawnSync(process.execPath, [SCRIPT, ...argumentos], { encoding: 'utf8', env: ambiente(), timeout: 60000 });
    return { status: resultado.status, saida: resultado.stdout, erro: resultado.stderr };
}

test('[UC-ROTASTESTE-002] o script reprova rota nova sem teste, aceita a da lista e regrava a lista com --atualizar', t => {
    const raiz = pastaTemporaria(t, 'iclass-rotas-cli-');
    const dir = path.join(raiz, 'hits');
    fs.mkdirSync(dir);
    escreverRepositorio(raiz, { lista: ['GET /api/health', 'GET /data.js', 'GET /imagens/*path', 'GET /uploads/:filename', 'POST /api/fixo'] });
    fs.writeFileSync(path.join(dir, '10-a.test.js.json'), JSON.stringify({
        arquivo: 'a.test.js', executadas: ['GET /api/um', 'GET /api/data.js', 'GET /imagens/*path'], despachadas: ['POST /api/dois/:id'],
    }));
    fs.writeFileSync(path.join(dir, '11-entrada-e-erros.test.js.json'), JSON.stringify({ arquivo: 'entrada-e-erros.test.js', executadas: ['POST /api/dois/:id'] }));

    const reprovada = rodarScript(['--raiz', raiz, '--dir', dir]);
    assert.equal(reprovada.status, 1, reprovada.saida + reprovada.erro);
    assert.match(reprovada.erro, /Rota sem teste: POST \/api\/dois\/:id \(backend\/routes\/exemplo\.js:6\) — algum teste chama a rota, mas para antes do tratador/);
    assert.doesNotMatch(reprovada.erro, /GET \/data\.js|POST \/api\/fixo/, 'rota da lista não reprova');
    assert.match(reprovada.saida, /Aviso: GET \/imagens\/\*path já tem teste e pode sair/);

    const json = rodarScript(['--raiz', raiz, '--dir', dir, '--json']);
    const resumo = JSON.parse(json.saida);
    assert.equal(json.status, 1);
    assert.deepEqual({ total: resumo.total, testadas: resumo.testadas, semTeste: resumo.semTeste, varreduras: resumo.varredurasIgnoradas },
        { total: 8, testadas: 3, semTeste: 5, varreduras: ['entrada-e-erros.test.js'] });

    fs.writeFileSync(path.join(dir, '12-b.test.js.json'), JSON.stringify({ arquivo: 'b.test.js', executadas: ['POST /api/dois/:id'] }));
    const aprovada = rodarScript(['--raiz', raiz, '--dir', dir]);
    assert.equal(aprovada.status, 0, aprovada.saida + aprovada.erro);

    const listaArquivo = path.join(raiz, 'test', 'qualidade', 'rotas-sem-teste.json');
    const atualizada = rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar']);
    assert.equal(atualizada.status, 0, atualizada.saida + atualizada.erro);
    assert.deepEqual(JSON.parse(fs.readFileSync(listaArquivo, 'utf8')).rotas, ['GET /api/health', 'GET /data.js', 'GET /uploads/:filename', 'POST /api/fixo']);
    assert.match(atualizada.saida, /Lista regravada: .* com 4 rotas \(saíram 1, entraram 0\)/);
    assert.match(atualizada.saida, /Saiu da lista: GET \/imagens\/\*path\./);
    assert.equal(rodarScript(['--raiz', raiz, '--dir', dir]).status, 0);

    // A lista só diminui (D5, K4): uma rota nova sem teste não entra em silêncio pelo --atualizar.
    escreverRepositorio(raiz, { rotasExtras: "router.get('/api/nova', (req, res) => res.json({}));" });
    const antes = fs.readFileSync(listaArquivo, 'utf8');
    const recusada = rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar']);
    assert.equal(recusada.status, 1, recusada.saida + recusada.erro);
    assert.match(recusada.erro, /Rota sem teste: GET \/api\/nova \(backend\/routes\/exemplo\.js:15\)/);
    assert.match(recusada.erro, /A lista só diminui \(D5\): 1 rota sem teste entraria .* não foi regravada.*--permitir-novas/);
    assert.doesNotMatch(recusada.saida, /Lista regravada/);
    assert.equal(fs.readFileSync(listaArquivo, 'utf8'), antes, 'a lista não muda quando o crescimento é recusado');
    const recusadaJson = JSON.parse(rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar', '--json']).saida);
    assert.deepEqual(recusadaJson.falhas.map(falha => falha.rota), ['GET /api/nova']);
    assert.equal(recusadaJson.atualizada, null);

    assert.equal(rodarScript(['--raiz', raiz, '--dir', dir, '--permitir-novas']).status, 2, '--permitir-novas sozinho não vale');
    const permitida = rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar', '--permitir-novas']);
    assert.equal(permitida.status, 0, permitida.saida + permitida.erro);
    assert.match(permitida.saida, /\(saíram 0, entraram 1\)/);
    assert.match(permitida.saida, /Entrou na lista \(--permitir-novas\): GET \/api\/nova \(backend\/routes\/exemplo\.js:15\)/);
    assert.deepEqual(JSON.parse(fs.readFileSync(listaArquivo, 'utf8')).rotas, ['GET /api/health', 'GET /api/nova', 'GET /data.js', 'GET /uploads/:filename', 'POST /api/fixo']);

    // Sem lista anterior (criação, na F0), tudo "entraria": também precisa de --permitir-novas.
    fs.rmSync(listaArquivo);
    assert.equal(rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar']).status, 1);
    assert.ok(!fs.existsSync(listaArquivo));
    assert.equal(rodarScript(['--raiz', raiz, '--dir', dir, '--atualizar', '--permitir-novas']).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(listaArquivo, 'utf8')).rotas.length, 5);

    assert.equal(rodarScript(['--raiz', raiz, '--dir', path.join(raiz, 'nao-existe')]).status, 2);
    assert.equal(rodarScript(['--opcao-errada']).status, 2);
    const vazia = path.join(raiz, 'vazia');
    fs.mkdirSync(vazia);
    const semArquivos = rodarScript(['--raiz', raiz, '--dir', vazia]);
    assert.equal(semArquivos.status, 1);
    assert.match(semArquivos.erro, /Nenhum arquivo de rotas executadas/);
});

test('[UC-ROTASTESTE-002] sem --dir o script roda a suíte do repositório com a pré-carga e reprova se ela falhar', t => {
    const raiz = pastaTemporaria(t, 'iclass-rotas-suite-');
    escreverRepositorio(raiz, { lista: ['GET /api/data.js', 'GET /api/health', 'GET /data.js', 'GET /imagens/*path', 'GET /uploads/:filename', 'POST /api/fixo'] });
    const pastaTestes = path.join(raiz, 'test', 'backend');
    fs.mkdirSync(pastaTestes, { recursive: true });
    // Teste de comportamento de mentira: sobe um express com as duas rotas e confere as respostas.
    fs.writeFileSync(path.join(pastaTestes, 'comportamento.test.js'), `
        const test = require('node:test');
        const assert = require('node:assert/strict');
        const express = require(${JSON.stringify(EXPRESS)});
        test('as duas rotas respondem', async () => {
            const app = express();
            app.get('/api/um', (req, res) => res.json({ um: true }));
            app.post('/api/dois/:id', (req, res) => res.json({ id: req.params.id }));
            const server = await new Promise(pronto => { const s = app.listen(0, '127.0.0.1', () => pronto(s)); });
            const base = 'http://127.0.0.1:' + server.address().port;
            assert.deepEqual(await (await fetch(base + '/api/um')).json(), { um: true });
            assert.deepEqual(await (await fetch(base + '/api/dois/7', { method: 'POST' })).json(), { id: '7' });
            await new Promise(fim => server.close(fim));
        });
    `);
    const verde = rodarScript(['--raiz', raiz]);
    assert.equal(verde.status, 0, verde.saida + verde.erro);
    assert.match(verde.saida, /Rodando a suíte do servidor com a pré-carga/);
    assert.match(verde.saida, /Rotas do servidor: 8; executadas por teste: 2; sem teste: 6 \(1 arquivos de teste medidos/);

    // --json: o stdout é só o JSON (o progresso e os pontos do reporter vão para o stderr).
    const verdeJson = rodarScript(['--raiz', raiz, '--json']);
    assert.equal(verdeJson.status, 0, verdeJson.saida + verdeJson.erro);
    const resumoVerde = JSON.parse(verdeJson.saida);
    assert.deepEqual({ total: resumoVerde.total, testadas: resumoVerde.testadas, semTeste: resumoVerde.semTeste, arquivos: resumoVerde.arquivosDeTeste },
        { total: 8, testadas: 2, semTeste: 6, arquivos: 1 });
    assert.match(verdeJson.erro, /Rodando a suíte do servidor com a pré-carga/);

    fs.writeFileSync(path.join(pastaTestes, 'vermelho.test.js'), `
        require('node:test')('falha de propósito', () => { require('node:assert/strict').equal(1, 2); });
    `);
    const vermelho = rodarScript(['--raiz', raiz]);
    assert.equal(vermelho.status, 1, vermelho.saida + vermelho.erro);
    assert.match(vermelho.erro, /A suíte do servidor falhou/);
    const vermelhoJson = rodarScript(['--raiz', raiz, '--json']);
    assert.equal(vermelhoJson.status, 1, vermelhoJson.saida + vermelhoJson.erro);
    assert.match(JSON.parse(vermelhoJson.saida).problemas.join('\n'), /A suíte do servidor falhou/);
    const atualizar = rodarScript(['--raiz', raiz, '--atualizar']);
    assert.equal(atualizar.status, 1);
    assert.doesNotMatch(atualizar.saida, /Lista regravada/, 'com a suíte vermelha a lista não é regravada');
});

test('[UC-ROTASTESTE-003] o catálogo do servidor não tem rota de caminho dinâmico e a lista de rotas sem teste está bem formada', () => {
    const { rotas: catalogo, naoResolvidas } = rotas().catalogoDeRotas(RAIZ);
    assert.deepEqual(naoResolvidas, [], 'escreva o caminho da rota como texto (ou constante de texto no mesmo arquivo)');
    assert.ok(catalogo.length > 300, `o catálogo achou só ${catalogo.length} rotas`);
    const lista = rotas().lerLista(path.join(RAIZ, rotas().LISTA_RELATIVA));
    assert.deepEqual(lista.problemas, []);
    const chaves = new Set(catalogo.map(rota => rota.chave));
    // D5: rota da lista que saiu do código não reprova; avisa para a junção regravar.
    lista.rotas.filter(rota => !chaves.has(rota)).forEach(rota => console.warn(`Aviso: ${rota} está em ${rotas().LISTA_RELATIVA} mas não existe mais no código.`));
});

// Percorre a pilha do createApp e do createBootApp num processo à parte (pasta de dados
// temporária, TEST_MODE para as rotas de teste existirem) e devolve as chaves "MÉTODO /caminho".
function rotasMontadas(t) {
    const dados = pastaTemporaria(t, 'iclass-rotas-pilha-');
    const programa = `
        const { createApp, createBootApp } = require(${JSON.stringify(path.join(RAIZ, 'backend', 'server.js'))});
        const chaves = new Set();
        const andar = pilha => {
            for (const camada of pilha || []) {
                if (camada.route) {
                    const metodos = Object.keys(camada.route.methods).filter(metodo => camada.route.methods[metodo]);
                    const caminhos = Array.isArray(camada.route.path) ? camada.route.path : [camada.route.path];
                    for (const metodo of metodos) for (const caminho of caminhos) chaves.add((metodo === '_all' ? 'ALL' : metodo.toUpperCase()) + ' ' + caminho);
                } else if (camada.handle && camada.handle.stack) andar(camada.handle.stack);
            }
        };
        for (const app of [createApp(), createBootApp()]) andar((app.router || app._router).stack);
        process.stdout.write(JSON.stringify([...chaves].sort()), () => process.exit(0));
    `;
    const resultado = spawnSync(process.execPath, ['-e', programa], {
        cwd: RAIZ,
        encoding: 'utf8',
        timeout: 60000,
        env: ambiente({
            ICLASS_DATA_DIR: dados,
            ICLASS_CONTENT_DIR: path.join(dados, 'content'),
            ICLASS_ARCHIVE_DIR: path.join(dados, 'archives'),
            TEST_MODE: '1',
        }),
    });
    assert.equal(resultado.status, 0, resultado.stderr);
    return JSON.parse(resultado.stdout);
}

test('[UC-ROTASTESTE-003] o catálogo lido do código é igual às rotas que o servidor monta', t => {
    const montadas = new Set(rotasMontadas(t));
    const catalogo = new Set(rotas().catalogoDeRotas(RAIZ).rotas.map(rota => rota.chave));
    assert.ok(montadas.size > 300, `o servidor montou só ${montadas.size} rotas`);
    assert.deepEqual([...montadas].filter(chave => !catalogo.has(chave)).sort(), [],
        'rota montada que o catálogo não acha (roteador com outro nome de variável, router.route(...), caminho em variável): '
        + 'a conferência ficaria cega para ela. Use router.get/post/... num roteador chamado router, ou ensine o catálogo.');
    assert.deepEqual([...catalogo].filter(chave => !montadas.has(chave)).sort(), [],
        'rota do catálogo que o servidor não monta (código morto ou comentário fora do padrão)');
});

// Decisão da J0 (AG24 x F0c): os arquivos da apostila web isolada (/pagina-web/<token>/...)
// são servidos por router.use no roteador paginasWeb.js, fora do catálogo get/post/...;
// quem dá o acesso (GET /api/pagina-web/acesso) está no catálogo. A decisão fica escrita em
// MONTAGENS_DE_ARQUIVOS e cada montagem aponta um teste que pede o caminho de verdade.
test('[UC-ROTASTESTE-003] montagens que servem arquivos ficam fora do catálogo, cada uma com o seu teste', () => {
    const { MONTAGENS_DE_ARQUIVOS, catalogoDeRotas } = rotas();
    assert.deepEqual(MONTAGENS_DE_ARQUIVOS.map(montagem => montagem.caminho), ['/pagina-web', '/assets']);
    const chaves = catalogoDeRotas(RAIZ).rotas.map(rota => rota.chave);
    assert.ok(chaves.includes('GET /api/pagina-web/acesso'), 'a rota que dá o token da página web continua no catálogo');
    for (const { caminho, arquivo, teste, motivo } of MONTAGENS_DE_ARQUIVOS) {
        assert.ok(motivo, caminho);
        const fonte = fs.readFileSync(path.join(RAIZ, ...arquivo.split('/')), 'utf8');
        const escapado = caminho.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        assert.match(fonte, new RegExp(`\\b(?:router|app|boot)\\.use\\(\\s*['"\`]${escapado}['"\`]`), `${arquivo} monta ${caminho} com use()`);
        assert.deepEqual(chaves.filter(chave => chave.split(' ')[1].startsWith(`${caminho}/`) || chave.split(' ')[1] === caminho), [], `${caminho} fora do catálogo`);
        const testeFonte = fs.readFileSync(path.join(RAIZ, ...teste.split('/')), 'utf8');
        assert.match(testeFonte, new RegExp(`['"\`]${escapado}/`), `${teste} pede ${caminho}/...`);
    }
});
