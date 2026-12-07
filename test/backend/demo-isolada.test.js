// Demonstração separada da produção (fase 4, D0b; achado da thread "Permitir cursos online
// fora da sala", 06/12). A opção [6] do ligarIclassV3.bat liga a demonstração (TEST_MODE,
// senhas "teste", /api/test/seed) na mesma porta do IClass de verdade, e as rotas de backup
// dela alcançavam o pendrive de verdade: a sugestão do backup_path.txt, um destino externo
// gravado no banco (um banco de verdade copiado para a demonstração) e a retenção, a limpeza
// e a restauração nessa pasta. Aqui:
// - o boot recusa TEST_MODE sem ICLASS_DATA_DIR ou com qualquer pasta da demonstração igual,
//   dentro ou em volta de uma pasta de verdade (UC-DEMO-001 com as regras; UC-DEMO-002 com o
//   servidor de verdade pelos dois caminhos de boot, numa pasta "de verdade" temporária);
// - o servidor da demonstração ligado não lê nem altera o pendrive de verdade: backup,
//   lista, prévia e restauração, "Trazer arquivos" e a limpeza ficam na pasta da
//   demonstração (UC-DEMO-003, servidor de verdade; UC-DEMO-005, as peças por dentro).
// Tudo em pastas temporárias: nenhum teste sobe o servidor sem ICLASS_DATA_DIR (ele cairia na
// pasta data/ do repositório, que no computador do Alan é a de verdade).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-demo-isolada-'));
// Pastas deste processo (as peças por dentro, UC-DEMO-005): as de uma demonstração.
process.env.ICLASS_DATA_DIR = path.join(tempRoot, 'proc', 'data-demo');
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'proc', 'content-demo');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'proc', 'cursos_arquivados-demo');
process.env.TEST_MODE = '1';

const runtimePaths = require('../../backend/runtimePaths.js');
const demoIsolation = require('../../backend/utils/demoIsolation.js');
const launcherCore = require('../../backend/utils/launcherCore.js');
const proc = require('./fixtures/server-process.js');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'backend', 'server.js');
const SERVER_CHILD = path.join(__dirname, 'fixtures', 'server-main-child.js');
const FAKE_ROOT_PRELOAD = path.join(__dirname, 'fixtures', 'demo-raiz-falsa.js');

test.after(() => {
    proc.killAll();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

function mkdirs(...dirs) {
    dirs.forEach(dir => fs.mkdirSync(dir, { recursive: true }));
}

// Instalação pelo pacote de mentira: <base>/programa com o iclass-pastas.json apontando para
// <base>/dados, <base>/conteudo e <base>/cursos-arquivados (as pastas de verdade).
function packageInstall(name) {
    const base = path.join(tempRoot, name);
    const real = { DATA_DIR: path.join(base, 'dados'), CONTENT_DIR: path.join(base, 'conteudo'), ARCHIVE_DIR: path.join(base, 'cursos-arquivados') };
    mkdirs(path.join(base, 'programa'), real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR);
    fs.writeFileSync(path.join(base, 'programa', 'iclass-pastas.json'), JSON.stringify({ dados: real.DATA_DIR, conteudo: real.CONTENT_DIR, cursosArquivados: real.ARCHIVE_DIR }));
    return { base, projectRoot: path.join(base, 'programa'), real };
}

function demo(dataDir, contentDir, archiveDir, origem = 'variavel') {
    return { DATA_DIR: dataDir, CONTENT_DIR: contentDir, ARCHIVE_DIR: archiveDir, origem: { DATA_DIR: origem, CONTENT_DIR: origem, ARCHIVE_DIR: origem } };
}

const DEMO_ENV = { TEST_MODE: '1' };

// Fotografia de uma pasta: cada arquivo e pasta com tamanho, SHA-256 e data de modificação.
function snapshot(dir) {
    const out = [];
    const walk = current => {
        fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach(entry => {
            const full = path.join(current, entry.name);
            const rel = path.relative(dir, full);
            const stat = fs.lstatSync(full);
            if (entry.isDirectory()) {
                out.push(`${rel}/ ${stat.mtimeMs}`);
                walk(full);
            } else {
                out.push(`${rel} ${stat.size} ${stat.mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`);
            }
        });
    };
    walk(dir);
    return out;
}

function stamp(ms) {
    return new Date(ms).toISOString().replace(/[:.]/g, '-');
}

// ------------------------------------------------------------------------------------------

test('[UC-DEMO-001] boot da demonstração: sem ICLASS_DATA_DIR ou com uma pasta igual, dentro ou em volta de uma pasta de verdade, recusa com o motivo; as pastas da demonstração do launcher e do .bat passam', () => {
    const { base, projectRoot, real } = packageInstall('pacote');
    const ok = (folders, extra = {}) => demoIsolation.demoBootRefusal({ env: DEMO_ENV, projectRoot, folders, ...extra });

    // Fora do TEST_MODE, nada a conferir (o IClass de verdade usa as pastas de verdade).
    assert.equal(demoIsolation.demoBootRefusal({ env: {}, projectRoot, folders: demo(real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR, 'arquivo') }), null);
    assert.equal(demoIsolation.demoBootRefusal({ env: { TEST_MODE: '0' }, projectRoot, folders: demo(real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR, 'arquivo') }), null);

    // TEST_MODE sem ICLASS_DATA_DIR: abriria os dados de verdade (do iclass-pastas.json).
    const missing = ok(demo(real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR, 'arquivo'));
    assert.match(missing, /só liga com uma pasta de dados própria, informada em ICLASS_DATA_DIR/);
    assert.ok(missing.includes(real.DATA_DIR), missing);
    assert.match(missing, /Nada foi alterado/);

    // A própria pasta de verdade, dentro dela, em volta dela, e o conteúdo e os cursos
    // arquivados (variável que faltou: vale a pasta de verdade).
    assert.match(ok(demo(real.DATA_DIR, path.join(base, 'd', 'c'), path.join(base, 'd', 'a'))), /pasta de dados da demonstração \(.+\) é a própria pasta de dados de verdade/);
    assert.match(ok(demo(path.join(real.DATA_DIR, 'demonstracao'), path.join(base, 'd', 'c'), path.join(base, 'd', 'a'))), /fica dentro da pasta de dados de verdade/);
    assert.match(ok(demo(base, path.join(base, 'd', 'c'), path.join(base, 'd', 'a'))), /pasta de dados da demonstração \(.+\) contém a pasta de dados de verdade/);
    const content = ok(demo(path.join(base, 'd', 'dados'), real.CONTENT_DIR, path.join(base, 'd', 'a')));
    assert.match(content, /pasta de conteúdo da demonstração \(.+\) é a própria pasta de conteúdo de verdade/);
    assert.match(content, /ICLASS_CONTENT_DIR/);
    assert.match(ok(demo(path.join(base, 'd', 'dados'), path.join(base, 'd', 'c'), path.join(real.DATA_DIR, 'arq'))), /pasta de cursos arquivados da demonstração \(.+\) fica dentro da pasta de dados de verdade/);
    assert.match(ok(demo(real.CONTENT_DIR, path.join(base, 'd', 'c'), path.join(base, 'd', 'a'))), /pasta de dados da demonstração \(.+\) é a própria pasta de conteúdo de verdade/);

    // Atalho para a pasta de verdade conta como ela (caminho real).
    const link = path.join(base, 'atalho-para-dados');
    let linked = true;
    try { fs.symlinkSync(real.DATA_DIR, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) { linked = false; }
    if (linked) assert.match(ok(demo(link, path.join(base, 'd', 'c'), path.join(base, 'd', 'a'))), /é a própria pasta de dados de verdade/);

    // No Windows, maiúsculas não fazem outra pasta.
    const upper = path.join(path.dirname(real.DATA_DIR), 'DADOS');
    assert.match(ok(demo(upper, path.join(base, 'd', 'c'), path.join(base, 'd', 'a')), { platform: 'win32' }), /é a própria pasta de dados de verdade/);
    if (!fs.existsSync(upper)) assert.equal(ok(demo(upper, path.join(base, 'd', 'c'), path.join(base, 'd', 'a')), { platform: 'linux' }), null);

    // As pastas da demonstração do launcher (pacote: <dados>/../demonstracao) passam.
    const launcherDemo = launcherCore.demoFolders({ projectRoot, folders: runtimePaths.resolveRuntimeFolders({ projectRoot, env: {} }) });
    assert.equal(ok(demo(launcherDemo.dataDir, launcherDemo.contentDir, launcherDemo.archiveDir)), null);

    // Instalação pelo git (sem iclass-pastas.json): as pastas de verdade são data, content e
    // cursos_arquivados da pasta do programa; as -demo do ligarIclassV3.bat passam, e o .bat
    // sem as variáveis (só TEST_MODE) é recusado.
    const git = path.join(tempRoot, 'clone-git');
    mkdirs(path.join(git, 'data'), path.join(git, 'content'));
    const gitDemo = demoIsolation.demoBootRefusal({ env: DEMO_ENV, projectRoot: git, folders: demo(path.join(git, 'data-demo'), path.join(git, 'content-demo'), path.join(git, 'cursos_arquivados-demo')) });
    assert.equal(gitDemo, null);
    const gitFolders = runtimePaths.resolveRuntimeFolders({ projectRoot: git, env: { TEST_MODE: '1' } });
    assert.match(demoIsolation.demoBootRefusal({ env: DEMO_ENV, projectRoot: git, folders: { ...gitFolders } }), /ICLASS_DATA_DIR/);
    const legacy = launcherCore.demoFolders({ projectRoot: git, folders: runtimePaths.resolveRuntimeFolders({ projectRoot: git, env: {} }) });
    assert.equal(demoIsolation.demoBootRefusal({ env: DEMO_ENV, projectRoot: git, folders: demo(legacy.dataDir, legacy.contentDir, legacy.archiveDir) }), null);

    // A conferência do boot: com motivo, diz no console e sai com o código 2 (o de
    // configuração do servidor), sem ligar a trava do destino.
    const calls = { exit: [], error: [], log: [] };
    const log = { error: text => calls.error.push(text), log: text => calls.log.push(text) };
    const passed = demoIsolation.guardDemoBoot({ env: DEMO_ENV, projectRoot, folders: demo(real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR), exit: code => calls.exit.push(code), log });
    assert.equal(passed, false);
    assert.deepEqual(calls.exit, [2]);
    assert.equal(demoIsolation.EXIT_CONFIG, require('../../backend/utils/serverLifecycle.js').EXIT_CODES.CONFIG);
    assert.match(calls.error[0], /não liga sobre os dados de verdade/);
    assert.deepEqual(calls.log, []);
    assert.equal(demoIsolation.demoConfined(), false);
    // Fora do TEST_MODE, a conferência não faz nada.
    assert.equal(demoIsolation.guardDemoBoot({ env: {}, projectRoot, folders: demo(real.DATA_DIR, real.CONTENT_DIR, real.ARCHIVE_DIR, 'arquivo'), exit: code => calls.exit.push(code), log }), true);
    assert.deepEqual(calls.exit, [2]);
    assert.equal(demoIsolation.demoConfined(), false);

    // O server.js confere antes de tudo: como "node backend/server.js" (o .bat e o
    // supervisor do launcher), antes de carregar o banco; pelo startServer (a e2e), antes
    // dos tratadores, do build e da porta.
    const source = fs.readFileSync(SERVER, 'utf8');
    const mainGuard = source.indexOf("if (require.main === module) require('./utils/demoIsolation.js').guardDemoBoot();");
    assert.ok(mainGuard >= 0 && mainGuard < source.indexOf("require('./database.js')"), 'a conferência vem antes de carregar o banco');
    assert.equal(source.slice(0, mainGuard).split('\n').filter(line => line.trim() && !line.trim().startsWith('//')).length, 0, 'nada roda antes da conferência');
    const start = source.slice(source.indexOf('async function startServer('));
    assert.match(start, /^async function startServer\([^)]*\) \{\n {4}if \(!guardDemoBoot\(\)\) return null;\n {4}installProcessHandlers\(\);/);
});

test('[UC-DEMO-002] servidor de verdade em TEST_MODE sobre a pasta de dados de verdade: sai com o código 2 e o motivo, sem abrir a porta e sem mudar nada na pasta (node backend/server.js e startServer)', { timeout: 120000 }, async () => {
    const { base, projectRoot, real } = packageInstall('pacote-boot');
    // "Dados de verdade" de mentira: um banco e um backup que não podem mudar.
    fs.writeFileSync(path.join(real.DATA_DIR, 'database.db'), 'banco de verdade da escola');
    mkdirs(path.join(real.DATA_DIR, 'backups'));
    fs.writeFileSync(path.join(real.DATA_DIR, 'backups', `automatico_dados_${stamp(Date.now() - 3600000)}.zip`), 'PK backup de verdade');
    const before = snapshot(base);
    const env = (port, extra = {}) => proc.processEnv(real.DATA_DIR, port, {
        ICLASS_CONTENT_DIR: path.join(base, 'demo', 'conteudo'),
        ICLASS_ARCHIVE_DIR: path.join(base, 'demo', 'arquivados'),
        ICLASS_TEST_RAIZ_FALSA: projectRoot,
        ...extra,
    });
    for (const script of [SERVER, SERVER_CHILD]) {
        const port = await proc.freePort();
        const child = spawn(process.execPath, ['-r', FAKE_ROOT_PRELOAD, script], { env: env(port), stdio: ['ignore', 'pipe', 'pipe'] });
        proc.running.add(child);
        let output = '';
        child.stdout.on('data', chunk => { output += chunk; });
        child.stderr.on('data', chunk => { output += chunk; });
        // Sem a conferência, o servidor ligaria: depois de 30 s, encerra e o teste reprova.
        const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
        const exited = await new Promise(resolve => child.once('exit', (code, signal) => { clearTimeout(timer); proc.running.delete(child); resolve({ code, signal }); }));
        assert.equal(exited.code, 2, `${path.basename(script)}: ${output}`);
        assert.match(output, /O modo demonstração \(TEST_MODE=1\) não liga sobre os dados de verdade da escola/, output);
        assert.ok(output.includes(real.DATA_DIR), output);
        assert.doesNotMatch(output, /Carregando os dados|porta .* já respondendo/, 'a porta não abriu');
        // A porta não ficou aberta e nada mudou na pasta de verdade (nem crash.log, nem runtime).
        await assert.rejects(proc.call(`http://127.0.0.1:${port}`, '/api/health'));
        assert.deepEqual(snapshot(base), before, `${path.basename(script)} mexeu na pasta de verdade`);
    }
});

test('[UC-DEMO-003] servidor da demonstração ligado não lê nem altera o pendrive de verdade: destino gravado no banco ignorado, sugestão e destino só na pasta da demonstração, backup, lista, prévia, restauração, "Trazer arquivos" e limpeza sem tocar nele', { timeout: 240000 }, async () => {
    const dataDir = path.join(tempRoot, 'servidor', 'data-demo');
    const pendrive = path.join(tempRoot, 'pendrive-de-verdade');
    const store = require('../../backend/utils/backupStore.js');
    const hostDir = path.join(pendrive, store.hostFolderName());
    // O pendrive de verdade: 22 backups manuais (a retenção do grupo manual no destino guarda
    // 20), a sobra de uma gravação interrompida há 2 h (a limpeza apagaria), o espelho das
    // entregas e a pasta de outro computador (que o "Trazer arquivos" leria).
    mkdirs(hostDir, path.join(hostDir, 'entregas', 'tarefa-1', 'entrega-1'), path.join(pendrive, 'IClass-outro-pc', 'entregas', 'tarefa-1', 'entrega-1'));
    const now = Date.now();
    const names = [];
    for (let index = 0; index < 22; index += 1) {
        const name = `manual_completo_${stamp(now - (30 - index) * 86400000)}.zip`;
        const bytes = Buffer.from(`PK backup de verdade ${index}`);
        fs.writeFileSync(path.join(hostDir, name), bytes);
        fs.writeFileSync(path.join(hostDir, `${name}.sha256`), `${crypto.createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);
        names.push(name);
    }
    const leftover = path.join(hostDir, `automatico_completo_${stamp(now - 3 * 3600000)}.zip.parcial`);
    fs.writeFileSync(leftover, 'gravação interrompida');
    fs.utimesSync(leftover, new Date(now - 2 * 3600000), new Date(now - 2 * 3600000));
    fs.writeFileSync(path.join(hostDir, 'entregas', 'tarefa-1', 'entrega-1', 'trabalho.pdf'), 'trabalho de verdade');
    fs.writeFileSync(path.join(pendrive, 'IClass-outro-pc', 'entregas', 'tarefa-1', 'entrega-1', 'trabalho.pdf'), 'trabalho de outro computador');
    const before = snapshot(pendrive);

    // Um banco de verdade copiado para a demonstração traz o destino de verdade gravado.
    const port = await proc.freePort();
    const childEnv = proc.processEnv(dataDir, port);
    const databaseModule = JSON.stringify(require.resolve('../../backend/database.js'));
    execFileSync(process.execPath, ['-e', `const db = require(${databaseModule});
db.init().then(async () => { db.memory.config.settings = { ...(db.memory.config.settings || {}), backup: { destino: ${JSON.stringify(pendrive)}, guardarExterno: 5 } }; await db.save(); await db.close(); process.exit(0); })
.catch(err => { console.error(err); process.exit(1); });`], { env: childEnv, encoding: 'utf8' });

    const server = proc.launch(SERVER_CHILD, { dataDir, port });
    await proc.waitForHealth(server.base, { exited: server.exited, timeoutMs: 60000 });
    assert.match(server.output(), /Modo demonstração: dados em .*data-demo\. Backup, destino externo e restauração ficam nas pastas da demonstração/);
    assert.equal((await proc.call(server.base, '/api/test/seed', { method: 'POST', body: {} })).status, 200);
    const login = await proc.call(server.base, '/api/session/admin-login', { method: 'POST', body: { email: 'admin@teste.local', password: 'teste' } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const headers = { 'x-admin-session': login.body.sessionToken };
    const api = (pathname, options = {}) => proc.call(server.base, pathname, { ...options, headers: { ...headers, ...(options.headers || {}) } });
    const demoRoot = path.join(dataDir, demoIsolation.DEMO_DESTINATION_FOLDER);

    // O destino gravado (o pendrive de verdade) é ignorado: sem destino, e a sugestão é a
    // pasta da demonstração, nunca o backup_path.txt do launcher.
    const status = await api('/api/admin/backup/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.configurado, false);
    assert.equal(status.body.destino, '');
    const config = await api('/api/admin/backup/config');
    assert.equal(config.status, 200);
    assert.equal(config.body.destino, '');
    assert.equal(fs.realpathSync(config.body.sugestao), fs.realpathSync(demoRoot));
    const launcherFile = path.join(ROOT, 'backup_path.txt');
    if (fs.existsSync(launcherFile)) {
        const first = fs.readFileSync(launcherFile, 'utf8').replace(/^﻿/, '').split(/\r?\n/)[0].trim().replace(/^"|"$/g, '');
        if (first) assert.notEqual(path.resolve(config.body.sugestao), path.resolve(first));
    }

    // "Fazer backup agora": só o local, na pasta da demonstração; nada no pendrive (a retenção
    // e a limpeza de lá apagariam 2 backups e a sobra .parcial).
    const made = await api('/api/admin/backup/server', { method: 'POST', body: {} });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.externo, null);
    assert.ok(fs.existsSync(path.join(dataDir, 'backups', made.body.fileName)));

    // Lista, download, prévia e restauração de um backup do pendrive de verdade: não acha.
    const list = await api('/api/admin/backup/list');
    assert.equal(list.status, 200);
    assert.equal(list.body.pasta, '');
    assert.deepEqual(list.body.itens.filter(item => item.local === 'externo'), []);
    const preview = await api('/api/admin/backup/restore/preview', { method: 'POST', body: { local: 'externo', nome: names[names.length - 1] } });
    assert.equal(preview.status, 404, JSON.stringify(preview.body));
    const ticket = await api('/api/admin/backup/download-ticket', { method: 'POST', body: { tipo: 'arquivo', local: 'externo', nome: names[0], password: 'teste' } });
    assert.equal(ticket.status, 400, JSON.stringify(ticket.body));

    // "Trazer arquivos do destino externo": sem destino, nada é lido do pendrive.
    const recovered = await api('/api/admin/backup/entregas/recuperar', { method: 'POST', body: {} });
    assert.equal(recovered.status, 409, JSON.stringify(recovered.body));

    // Escolher o pendrive de verdade (ou outra pasta fora da demonstração) na tela: recusado
    // antes de olhar a pasta (sem a subpasta IClass-<computador> nem o arquivo de teste).
    for (const destino of [pendrive, path.join(dataDir, 'backups'), dataDir]) {
        const refused = await api('/api/admin/backup/config', { method: 'POST', body: { destino } });
        assert.equal(refused.status, 400, `${destino}: ${JSON.stringify(refused.body)}`);
        assert.equal(refused.body.field, 'destino');
        assert.match(refused.body.error, /Na demonstração, o backup externo fica só na pasta da demonstração/);
    }
    assert.deepEqual(snapshot(pendrive), before, 'a demonstração mexeu no pendrive de verdade');

    // A pasta sugerida funciona de ponta a ponta: destino, backup externo, lista, prévia e
    // restauração, tudo dentro da pasta da demonstração.
    const chosen = await api('/api/admin/backup/config', { method: 'POST', body: { destino: config.body.sugestao } });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    assert.ok(fs.realpathSync(chosen.body.pasta).startsWith(fs.realpathSync(demoRoot)));
    const external = await api('/api/admin/backup/server', { method: 'POST', body: {} });
    assert.equal(external.status, 200, JSON.stringify(external.body));
    assert.ok(external.body.externo, JSON.stringify(external.body));
    assert.ok(fs.existsSync(path.join(chosen.body.pasta, external.body.externo.fileName)));
    const listed = await api('/api/admin/backup/list');
    const demoItem = listed.body.itens.find(item => item.local === 'externo');
    assert.ok(demoItem, JSON.stringify(listed.body));
    const demoPreview = await api('/api/admin/backup/restore/preview', { method: 'POST', body: { local: 'externo', nome: demoItem.nome } });
    assert.equal(demoPreview.status, 200, JSON.stringify(demoPreview.body));
    const restored = await api('/api/admin/backup/restore', { method: 'POST', body: { token: demoPreview.body.token, confirm: 'RESTAURAR' } });
    assert.equal(restored.status, 200, JSON.stringify(restored.body));

    // No fim, o pendrive de verdade está como estava: os 22 backups, a sobra e as entregas.
    assert.deepEqual(snapshot(pendrive), before, 'a demonstração mexeu no pendrive de verdade');
    server.child.kill('SIGTERM');
    assert.equal((await server.exited).code, 0, server.output());
});

// As peças por dentro, neste processo (por último: a trava fica ligada até o fim do arquivo).
test('[UC-DEMO-005] trava do destino externo da demonstração: antes do boot vale a regra de produção; ligada, o destino de fora vale "" em todo lugar, a sugestão não lê o backup_path.txt, a tela só aceita a pasta da demonstração e o backup antes de atualizar não copia para o pendrive', { timeout: 120000 }, async () => {
    const db = require('../../backend/database.js');
    const settingsUtil = require('../../backend/utils/settings.js');
    const store = require('../../backend/utils/backupStore.js');
    const backup = require('../../backend/utils/backup.js');
    await db.init();
    const pendrive = path.join(tempRoot, 'pendrive-processo');
    const fakeRoot = path.join(tempRoot, 'programa-processo');
    mkdirs(pendrive, fakeRoot);
    fs.writeFileSync(path.join(fakeRoot, 'backup_path.txt'), `﻿"${pendrive}"\r\n`);
    const before = snapshot(pendrive);

    // Antes da conferência do boot (createApp dos testes): a regra de produção.
    assert.equal(demoIsolation.demoConfined(), false);
    assert.equal(settingsUtil.backupSettings({ backup: { destino: pendrive } }).destino, pendrive);
    assert.equal(store.launcherPathSuggestion({ projectRoot: fakeRoot }), pendrive);
    assert.equal(demoIsolation.confineDestination(pendrive), pendrive);
    assert.equal(demoIsolation.demoDestinationSuggestion(), '');

    // A conferência do boot, com as pastas deste processo (uma demonstração).
    const lines = [];
    const log = { error: text => lines.push(`erro: ${text}`), log: text => lines.push(text) };
    const folders = { DATA_DIR: runtimePaths.DATA_DIR, CONTENT_DIR: runtimePaths.CONTENT_DIR, ARCHIVE_DIR: runtimePaths.ARCHIVE_DIR, origem: runtimePaths.FOLDERS_SOURCE };
    assert.equal(runtimePaths.FOLDERS_SOURCE.DATA_DIR, 'variavel');
    assert.equal(demoIsolation.guardDemoBoot({ env: DEMO_ENV, projectRoot: fakeRoot, folders, exit: () => assert.fail('não devia sair'), log }), true);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^🧪 Modo demonstração: dados em /);
    assert.equal(demoIsolation.demoConfined(), true);
    // De novo (o server.js confere no carregamento e no startServer): não repete.
    assert.equal(demoIsolation.guardDemoBoot({ env: DEMO_ENV, projectRoot: fakeRoot, folders, log }), true);
    assert.equal(lines.length, 1);

    const demoRoot = demoIsolation.demoDestinationRoot();
    assert.equal(demoRoot, path.join(path.resolve(runtimePaths.DATA_DIR), 'destino-externo-demonstracao'));
    // Destino gravado fora da pasta da demonstração: vale '' (status, backup, lista,
    // restauração, espelho e "Trazer arquivos" passam todos pelo backupSettings).
    assert.equal(settingsUtil.backupSettings({ backup: { destino: pendrive, guardarExterno: 9 } }).destino, '');
    assert.equal(settingsUtil.backupSettings({ backup: { destino: pendrive, guardarExterno: 9 } }).guardarExterno, 9);
    assert.equal(settingsUtil.backupSettings({ backup: { destino: runtimePaths.DATA_DIR } }).destino, '');
    assert.equal(settingsUtil.backupSettings({ backup: { destino: path.join(demoRoot, 'sub') } }).destino, path.join(demoRoot, 'sub'));
    assert.equal(settingsUtil.backupSettings({ backup: { destino: `${demoRoot}-irmao` } }).destino, '');
    assert.equal(demoIsolation.confineDestination(''), '');
    assert.equal(demoIsolation.insideDemoDestination('relativo/destino-externo-demonstracao'), false);

    // A sugestão é a pasta da demonstração (criada), e o backup_path.txt nem é lido.
    assert.equal(store.launcherPathSuggestion({ projectRoot: fakeRoot }), demoRoot);
    assert.ok(fs.statSync(demoRoot).isDirectory());
    // Atalho dentro da pasta da demonstração que leva ao pendrive: vale como o pendrive.
    const link = path.join(demoRoot, 'atalho-pendrive');
    let linked = true;
    try { fs.symlinkSync(pendrive, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) { linked = false; }
    if (linked) {
        assert.equal(settingsUtil.backupSettings({ backup: { destino: link } }).destino, '');
        await assert.rejects(store.checkDestination(link), { status: 400, field: 'destino', message: /Na demonstração/ });
    }

    // A tela: o pendrive e as pastas da demonstração fora da pasta de destino são recusados
    // antes de olhar a pasta; a pasta da demonstração passa (a regra "fora da pasta do
    // IClass" não vale nela) e grava em <pasta>/IClass-<computador>.
    for (const destino of [pendrive, runtimePaths.DATA_DIR, runtimePaths.BACKUPS_DIR, runtimePaths.CONTENT_DIR, path.join(tempRoot, 'nao-existe')]) {
        await assert.rejects(store.checkDestination(destino), { status: 400, field: 'destino', message: /Na demonstração, o backup externo fica só na pasta da demonstração/ }, destino);
    }
    const checked = await store.checkDestination(demoRoot);
    assert.equal(checked.destino, demoRoot);
    assert.equal(checked.pasta, store.externalDir(demoRoot));
    assert.ok(fs.existsSync(checked.pasta));

    // Backup antes de atualizar os dados com o destino de verdade no banco (banco de verdade
    // copiado para a demonstração): só o local; nada no pendrive.
    const made = await backup.createPreUpdateBackup({ pendentes: ['teste'], config: { settings: { backup: { destino: pendrive } } } });
    assert.equal(made.destinoExterno, false);
    assert.ok(fs.existsSync(made.file));
    assert.ok(made.file.startsWith(runtimePaths.BACKUPS_DIR));
    assert.deepEqual(snapshot(pendrive), before, 'a demonstração mexeu no pendrive de verdade');
    await db.close();
});
