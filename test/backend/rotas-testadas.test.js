// Conferência de rotas testadas (fase 4, AG24; ENG-08, decisões D5 e D6 e contrato K4 do G5).
// [UC-ROTASTESTE-001] pré-carga test/support/rotas-executadas.js: grava só as rotas cujo
// tratador final rodou (o guarda que responde antes não conta), também nos processos filhos,
// sem mudar a resposta de nenhuma rota; sem ICLASS_ROTAS_DIR não faz nada.
// [UC-ROTASTESTE-002] scripts/qualidade/rotas-testadas.js: catálogo lido do código, rota
// nova sem teste fora de test/qualidade/rotas-sem-teste.json reprova, rota da lista que
// passou a ter teste ou que sumiu só avisa (a lista só diminui), varredura fora da conta.
// [UC-ROTASTESTE-003] o repositório: catálogo sem rota de caminho dinâmico e a lista bem
// formada. A conferência inteira (a suíte com a pré-carga) roda pelo próprio script.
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
    escreverRepositorio(raiz, { rotasExtras: "router.get(caminhoDinamico, (req, res) => res.json({}));\nrouter.get(`/api/${'x'}`, (req, res) => res.json({}));" });
    const { rotas: catalogo, naoResolvidas } = rotas().catalogoDeRotas(raiz);
    assert.deepEqual(catalogo.map(rota => rota.chave).sort(), [
        'GET /api/data.js', 'GET /api/health', 'GET /api/um', 'GET /data.js', 'GET /imagens/*path', 'GET /uploads/:filename',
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
    assert.equal(rodarScript(['--raiz', raiz, '--dir', dir]).status, 0);

    assert.equal(rodarScript(['--raiz', raiz, '--dir', path.join(raiz, 'nao-existe')]).status, 2);
    assert.equal(rodarScript(['--opcao-errada']).status, 2);
    const vazia = path.join(raiz, 'vazia');
    fs.mkdirSync(vazia);
    const semArquivos = rodarScript(['--raiz', raiz, '--dir', vazia]);
    assert.equal(semArquivos.status, 1);
    assert.match(semArquivos.erro, /Nenhum arquivo de rotas executadas/);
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
