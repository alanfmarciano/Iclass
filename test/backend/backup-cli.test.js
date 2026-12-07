// backup-cli.js (H4a, OPS-05): o caminho de volta com o servidor parado. Antes não havia
// como criar, conferir ou restaurar um backup sem o painel (e o boot com banco danificado
// não abre o painel). Cada teste roda a CLI de verdade, num processo próprio, sobre uma
// pasta de dados descartável.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawnSync } = require('node:child_process');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-backup-cli-test-'));
const cli = path.join(__dirname, '..', '..', 'backend', 'scripts', 'backup-cli.js');
const databaseModule = JSON.stringify(require.resolve('../../backend/database.js'));
const backupModule = JSON.stringify(require.resolve('../../backend/utils/backup.js'));
const proc = require('./fixtures/server-process.js');

function envFor(dataDir, port) {
    return {
        ...process.env,
        ICLASS_DATA_DIR: dataDir,
        ICLASS_CONTENT_DIR: path.join(dataDir, 'content'),
        ICLASS_ARCHIVE_DIR: path.join(dataDir, 'arquivados'),
        TEST_MODE: '1',
        PORT: String(port),
    };
}

// Roda um trecho com o database.js da pasta e devolve o JSON que ele escreveu depois de @@.
function withDatabase(dataDir, body) {
    const script = `const db = require(${databaseModule});
db.init().then(async () => { const result = await (async () => { ${body} })(); await db.save(); await db.close(); process.stdout.write('@@' + JSON.stringify(result === undefined ? null : result)); process.exit(0); })
.catch(err => { process.stdout.write('@@' + JSON.stringify({ failed: true, code: err.code, message: err.message })); process.exit(0); });`;
    const output = execFileSync(process.execPath, ['-e', script], { env: envFor(dataDir, 1), encoding: 'utf8' });
    return JSON.parse(output.slice(output.lastIndexOf('@@') + 2));
}

function runCli(dataDir, port, args, extraEnv = {}) {
    const result = spawnSync(process.execPath, [cli, ...args], { env: { ...envFor(dataDir, port), ...extraEnv }, encoding: 'utf8', input: '' });
    return { code: result.status, stdout: result.stdout, stderr: result.stderr, output: `${result.stdout}\n${result.stderr}` };
}

function makeDataDir(name) {
    const dataDir = path.join(tempRoot, name);
    fs.mkdirSync(path.join(dataDir, 'content'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'content', 'Apostila_CLI.md'), '# apostila do backup');
    withDatabase(dataDir, `
        db.memory.students.push({ name: 'Ana CLI', email: 'ana@cli.local', status: 'Ativo', classes: [] });
        db.memory.config.settings = { ...(db.memory.config.settings || {}), network: { adminAccess: 'local' } };
    `);
    return dataDir;
}

function zipsIn(dataDir) {
    const dir = path.join(dataDir, 'backups');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.zip')).sort() : [];
}

test.after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-BACKUP-002] criar, listar e verificar: ZIP formato 2 com .sha256, listado e conferido', async () => {
    const dataDir = makeDataDir('criar');
    const port = await proc.freePort();
    const created = runCli(dataDir, port, ['criar']);
    assert.equal(created.code, 0, created.output);
    const [zip] = zipsIn(dataDir);
    assert.match(zip, /^manual_completo_.+\.zip$/);
    assert.ok(fs.existsSync(path.join(dataDir, 'backups', `${zip}.sha256`)));

    // O estado.json do servidor (H4b) mora em data/backups e é mais novo que o ZIP: não é
    // backup e não aparece na lista (antes saía como "1. estado.json [formato antigo]",
    // e o restaurar --ultimo do launcher o tomaria pelo backup mais recente).
    fs.writeFileSync(path.join(dataDir, 'backups', 'estado.json'), JSON.stringify({ local: { ultimoSucesso: new Date().toISOString() } }));
    fs.writeFileSync(path.join(dataDir, 'backups', 'anotacoes.json'), '{}');
    const listed = runCli(dataDir, port, ['listar']);
    assert.equal(listed.code, 0, listed.output);
    assert.match(listed.stdout, new RegExp(`1\\. ${zip.replace(/\./g, '\\.')} .*formato 2, completo`));
    assert.equal(/estado\.json|anotacoes\.json/.test(listed.stdout), false, listed.stdout);

    const verified = runCli(dataDir, port, ['verificar', path.join(dataDir, 'backups', zip)]);
    assert.equal(verified.code, 0, verified.output);
    assert.match(verified.stdout, /Backup íntegro/);
    assert.match(verified.stdout, /Pastas: .*content/);

    // O .sha256 ao lado não confere: recusa.
    fs.writeFileSync(path.join(dataDir, 'backups', `${zip}.sha256`), `${'0'.repeat(64)}  ${zip}\n`);
    const tampered = runCli(dataDir, port, ['verificar', path.join(dataDir, 'backups', zip)]);
    assert.equal(tampered.code, 1);
    assert.match(tampered.stderr, /não confere com a soma de verificação gravada ao lado dele/);
});

test('[UC-BACKUP-002] restaurar --ultimo com o servidor parado: banco e content do backup, o de antes na quarentena, a regra de rede de hoje fica', async () => {
    const dataDir = makeDataDir('restaurar');
    const port = await proc.freePort();
    assert.equal(runCli(dataDir, port, ['criar', '--dados']).code, 0);
    assert.equal(runCli(dataDir, port, ['criar']).code, 0);
    // Depois do backup: aluno novo, content trocado e a rede mudada.
    withDatabase(dataDir, `
        db.memory.students.push({ name: 'Bia Depois', email: 'bia@cli.local', status: 'Ativo', classes: [] });
        db.memory.config.settings.network = { adminAccess: 'rede' };
    `);
    fs.writeFileSync(path.join(dataDir, 'content', 'Apostila_CLI.md'), '# editada depois');
    // Sobra de uma restauração pela tela que terminou (marcador 'concluida' que não saiu):
    // vai para a quarentena com o banco de antes (senão o boot anotaria a restauração da
    // tela na Auditoria do banco restaurado pela CLI).
    fs.mkdirSync(path.join(dataDir, '.restauracao', 'desfazer'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, '.restauracao', 'desfazer', 'marcador.json'), JSON.stringify({ id: 'x', estado: 'concluida', banco: null, pastas: [], conteudo: [], cursos: [] }));

    const restored = runCli(dataDir, port, ['restaurar', '--ultimo', '--sim']);
    assert.equal(restored.code, 0, restored.output);
    assert.equal(fs.existsSync(path.join(dataDir, '.restauracao', 'desfazer')), false);
    assert.match(restored.stdout, /Backup restaurado/);
    // A opção de redefinir a senha no menu novo ([7]) e no ligarIclassV3.bat ([S]).
    assert.match(restored.stdout, /menu do IClass \(opção \[7\]; no ligarIclassV3\.bat, opção \[S\]\)/);

    const after = withDatabase(dataDir, `return { emails: db.memory.students.map(s => s.email), network: db.memory.config.settings.network, sessions: db.memory.authSessions ? Object.keys(db.memory.authSessions).length : 0 };`);
    assert.ok(after.emails.includes('ana@cli.local'));
    assert.equal(after.emails.includes('bia@cli.local'), false, 'o aluno criado depois do backup sai');
    assert.deepEqual(after.network, { adminAccess: 'rede' }, 'decisões §7: a regra de rede de hoje fica');
    assert.equal(fs.readFileSync(path.join(dataDir, 'content', 'Apostila_CLI.md'), 'utf8'), '# apostila do backup');

    const quarantine = fs.readdirSync(path.join(dataDir, 'quarentena'));
    assert.equal(quarantine.length, 1);
    assert.match(quarantine[0], /^antes-restauracao_/);
    assert.ok(fs.existsSync(path.join(dataDir, 'quarentena', quarantine[0], 'restauracao-anterior', 'marcador.json')));
    assert.ok(fs.existsSync(path.join(dataDir, 'quarentena', quarantine[0], 'data', 'database.db')), 'o banco de antes não é apagado');
    assert.equal(fs.readFileSync(path.join(dataDir, 'quarentena', quarantine[0], 'content', 'Apostila_CLI.md'), 'utf8'), '# editada depois');
});

// Decisões §12 (sobra do H4b): antes, a CLI substituía a restauração pela tela que tinha
// sido interrompida e não desfeita, levando o marcador e o antes.db para a quarentena; o
// boot não tinha mais como desfazê-la. Agora recusa, com o texto da tela, e nada muda.
test('[UC-BACKUP-002] restaurar com uma restauração pela tela ainda a desfazer recusa e não mexe em nada', async () => {
    const dataDir = makeDataDir('desfazer-pendente');
    const port = await proc.freePort();
    assert.equal(runCli(dataDir, port, ['criar']).code, 0);
    const marker = path.join(dataDir, '.restauracao', 'desfazer', 'marcador.json');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(marker), 'antes.db'), 'cópia do banco de antes');
    fs.writeFileSync(marker, JSON.stringify({ id: 'x', banco: 'antes.db', pastas: [], conteudo: [], cursos: [] }));
    const dbBefore = fs.readFileSync(path.join(dataDir, 'database.db'));

    const refused = runCli(dataDir, port, ['restaurar', '--ultimo', '--sim']);
    assert.equal(refused.code, 1, refused.output);
    assert.match(refused.stderr, /Uma restauração anterior foi interrompida e ainda não foi desfeita\. Feche e abra o IClass de novo para terminar de desfazer antes de restaurar outro backup\./);
    assert.ok(fs.existsSync(marker), 'o marcador fica para o boot');
    assert.ok(fs.existsSync(path.join(path.dirname(marker), 'antes.db')), 'a cópia do banco de antes fica');
    assert.ok(fs.readFileSync(path.join(dataDir, 'database.db')).equals(dbBefore), 'o banco não mudou');
    assert.equal(fs.existsSync(path.join(dataDir, 'quarentena')), false);
});

test('[UC-BACKUP-002] restaurar sem --sim pede RESTAURAR; com o servidor ligado criar e restaurar saem com 2 e nada muda', async () => {
    const dataDir = makeDataDir('ligado');
    const port = await proc.freePort();
    assert.equal(runCli(dataDir, port, ['criar']).code, 0);
    const [zip] = zipsIn(dataDir);
    const dbBefore = fs.readFileSync(path.join(dataDir, 'database.db'));

    const cancelled = runCli(dataDir, port, ['restaurar', path.join(dataDir, 'backups', zip)]);
    assert.equal(cancelled.code, 1, cancelled.output);
    assert.match(cancelled.stdout, /Restauração cancelada\. Nada foi alterado\./);

    const server = http.createServer((req, res) => { res.statusCode = 401; res.end(); });
    await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    try {
        const refused = await new Promise(resolve => {
            const child = require('node:child_process').spawn(process.execPath, [cli, 'restaurar', '--ultimo', '--sim'], { env: envFor(dataDir, port) });
            let output = '';
            child.stdout.on('data', chunk => { output += chunk; });
            child.stderr.on('data', chunk => { output += chunk; });
            child.on('exit', code => resolve({ code, output }));
        });
        assert.equal(refused.code, 2, refused.output);
        assert.match(refused.output, /O IClass está ligado/);
        // criar também espera o servidor parado (a memória dele ficaria fora da cópia).
        const createRefused = await new Promise(resolve => {
            const child = require('node:child_process').spawn(process.execPath, [cli, 'criar'], { env: envFor(dataDir, port) });
            let output = '';
            child.stdout.on('data', chunk => { output += chunk; });
            child.stderr.on('data', chunk => { output += chunk; });
            child.on('exit', code => resolve({ code, output }));
        });
        assert.equal(createRefused.code, 2, createRefused.output);
        assert.deepEqual(zipsIn(dataDir), [zip], 'nenhum backup novo com o servidor ligado');
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
    assert.ok(fs.readFileSync(path.join(dataDir, 'database.db')).equals(dbBefore));
    assert.equal(fs.existsSync(path.join(dataDir, 'quarentena')), false);
});

test('[UC-BACKUP-002] banco danificado: restaurar --ultimo devolve um banco que abre', async () => {
    const dataDir = makeDataDir('danificado');
    const port = await proc.freePort();
    assert.equal(runCli(dataDir, port, ['criar']).code, 0);
    // Cabeçalho estragado: não é mais um banco SQLite.
    const file = path.join(dataDir, 'database.db');
    for (const suffix of ['-wal', '-shm']) fs.rmSync(`${file}${suffix}`, { force: true });
    const handle = fs.openSync(file, 'r+');
    fs.writeSync(handle, Buffer.alloc(100, 0x41), 0, 100, 0);
    fs.closeSync(handle);
    assert.equal(withDatabase(dataDir, 'return 1;').code, 'ICLASS_DB_CORRUPT');

    const restored = runCli(dataDir, port, ['restaurar', '--ultimo', '--sim']);
    assert.equal(restored.code, 0, restored.output);
    assert.match(restored.stdout, /A regra de rede do painel voltou à do backup/);
    const after = withDatabase(dataDir, 'return { emails: db.memory.students.map(s => s.email) };');
    assert.ok(after.emails.includes('ana@cli.local'));
});

test('[UC-BACKUP-002] verificar recusa ZIP de formato antigo e ZIP cortado, com saída 1', async () => {
    const dataDir = makeDataDir('antigo');
    const port = await proc.freePort();
    const script = `const db = require(${databaseModule}); const backup = require(${backupModule});
db.init().then(async () => { require('fs').writeFileSync(process.argv[1], backup.buildFullZipBuffer()); await db.close(); process.exit(0); });`;
    const format1 = path.join(tempRoot, 'formato1.zip');
    execFileSync(process.execPath, ['-e', script, format1], { env: envFor(dataDir, port) });
    const old = runCli(dataDir, port, ['verificar', format1]);
    assert.equal(old.code, 1, old.output);
    assert.match(old.stderr, /formato antigo .*tela Sistema/);

    assert.equal(runCli(dataDir, port, ['criar']).code, 0);
    const [zip] = zipsIn(dataDir);
    const whole = fs.readFileSync(path.join(dataDir, 'backups', zip));
    const cut = path.join(tempRoot, 'cortado.zip');
    fs.writeFileSync(cut, whole.subarray(0, Math.floor(whole.length / 2)));
    const broken = runCli(dataDir, port, ['verificar', cut]);
    assert.equal(broken.code, 1, broken.output);
    assert.match(broken.stderr, /corrompido ou incompleto/);
    assert.equal(/at .*\.js:\d+/.test(broken.stderr), false, 'erro esperado sem pilha');
});

test('[UC-BACKUP-004] criar sem --destino grava na pasta deste computador no destino externo da tela Sistema; listar mostra as duas pastas', async () => {
    const dataDir = makeDataDir('destino-externo');
    const pendrive = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-backup-cli-pendrive-'));
    try {
        withDatabase(dataDir, `db.memory.config.settings = { ...(db.memory.config.settings || {}), backup: { destino: ${JSON.stringify(pendrive)}, guardarExterno: 14 } };`);
        const port = await proc.freePort();
        // A CLI como na escola, sem TEST_MODE: em TEST_MODE ela é a da demonstração, que
        // ignora o pendrive (fase 4, D0b; demo-isolada.test.js, UC-DEMO-006).
        const school = { TEST_MODE: '' };
        const created = runCli(dataDir, port, ['criar', '--dados'], school);
        assert.equal(created.code, 0, created.output);
        const store = require('../../backend/utils/backupStore.js');
        const external = store.externalDir(pendrive);
        const [zip] = fs.readdirSync(external).filter(name => name.endsWith('.zip'));
        assert.match(zip, /^manual_dados_.+\.zip$/);
        assert.ok(fs.existsSync(path.join(external, `${zip}.sha256`)));
        assert.deepEqual(zipsIn(dataDir), [], 'sem --destino e com o destino acessível, o backup vai para o pendrive');

        const local = runCli(dataDir, port, ['criar', '--dados', '--destino', path.join(dataDir, 'backups')], school);
        assert.equal(local.code, 0, local.output);
        const listed = runCli(dataDir, port, ['listar'], school);
        assert.equal(listed.code, 0, listed.output);
        assert.match(listed.stdout, /Backups neste computador/);
        assert.match(listed.stdout, new RegExp(`Backups no destino externo, em ${external.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
        assert.match(listed.stdout, new RegExp(zip.replace(/\./g, '\\.')));

        // Pendrive desconectado: criar cai em data/backups e listar avisa.
        fs.rmSync(pendrive, { recursive: true, force: true });
        const fallback = runCli(dataDir, port, ['criar', '--dados'], school);
        assert.equal(fallback.code, 0, fallback.output);
        assert.match(fallback.stdout, /não está acessível/);
        assert.equal(zipsIn(dataDir).length, 2);
        assert.match(runCli(dataDir, port, ['listar'], school).stdout, /não está acessível agora/);
    } finally {
        fs.rmSync(pendrive, { recursive: true, force: true });
    }
});

// Contrato do registro (authSessions com backup: false): o criar da CLI também copia o
// banco inteiro pelo VACUUM INTO; antes o ZIP levava a tabela auth_sessions com o e-mail,
// o IP e o hash de cada sessão gravada.
test('[UC-BACKUP-002] criar sai sem as sessões gravadas (auth_sessions vazia) e o banco parado continua com elas', async () => {
    const dataDir = makeDataDir('sem-sessoes');
    const authSessionsModule = JSON.stringify(require.resolve('../../backend/utils/authSessions.js'));
    const seeded = withDatabase(dataDir, `
        const authSessions = require(${authSessionsModule});
        const token = authSessions.createStudentSession(db.memory, 'ana@cli.local', { ip: '203.0.113.45' });
        return { hash: authSessions.hashSessionToken(token) };
    `);
    assert.ok(seeded && seeded.hash);
    const port = await proc.freePort();
    const created = runCli(dataDir, port, ['criar', '--dados']);
    assert.equal(created.code, 0, created.output);
    const [zip] = zipsIn(dataDir);
    const AdmZip = require('adm-zip');
    const archived = new AdmZip(path.join(dataDir, 'backups', zip));
    const manifest = JSON.parse(archived.readAsText('iclass-backup.json'));
    assert.equal(manifest.banco.tabelas.auth_sessions, 0);
    const copy = archived.getEntry('data/database.db').getData().toString('latin1');
    assert.equal(copy.includes(seeded.hash), false, 'o hash da sessão não vai no ZIP');
    assert.equal(copy.includes('203.0.113.45'), false, 'o IP da sessão não vai no ZIP');
    const dbFile = require('../../backend/utils/dbFile.js');
    const live = await dbFile.openDatabaseFile(path.join(dataDir, 'database.db'));
    try {
        const row = await dbFile.getOn(live, 'SELECT COUNT(*) AS n FROM auth_sessions WHERE key = ?', [seeded.hash]);
        assert.equal(row.n, 1, 'o banco de verdade continua com a sessão');
    } finally {
        await dbFile.closeDatabaseFile(live);
    }
    const verified = runCli(dataDir, port, ['verificar', path.join(dataDir, 'backups', zip)]);
    assert.equal(verified.code, 0, verified.output);
});

// Revisão da J3: o criar carregava o database.js só para ler a lista das tabelas fora do
// backup, e o database.js, ao ser carregado, abre data/database.db em leitura e escrita
// (e o cria se faltar). A CLI existe para o banco parado, que pode estar com problema:
// fora os modos internos do processo filho, ela não abre o banco pelo database.js.
test('[UC-BACKUP-002] criar não carrega o database.js (não abre o banco parado em leitura e escrita); a lista fora do backup é a do registro', async () => {
    const schema = require('../../backend/utils/backupSchema.js');
    const dataDir = makeDataDir('sem-database-js');
    // A lista do registro é lida num processo próprio, sobre a pasta descartável.
    const registry = JSON.parse(execFileSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${databaseModule}).TABLES_OUTSIDE_BACKUP)); process.exit(0);`], { env: envFor(dataDir, 1), encoding: 'utf8' }));
    assert.deepEqual([...schema.TABLES_OUTSIDE_BACKUP], registry);
    const marker = path.join(tempRoot, 'modulos-carregados.json');
    const preload = path.join(tempRoot, 'anota-modulos.js');
    fs.writeFileSync(preload, `process.on('exit', () => require('fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify(Object.keys(require.cache))));`);
    const port = await proc.freePort();
    const result = spawnSync(process.execPath, ['--require', preload, cli, 'criar', '--dados'], { env: envFor(dataDir, port), encoding: 'utf8', input: '' });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const loaded = JSON.parse(fs.readFileSync(marker, 'utf8'));
    assert.ok(loaded.some(file => file.endsWith(path.join('scripts', 'backup-cli.js'))), 'o preload viu a CLI');
    assert.equal(loaded.includes(require.resolve('../../backend/database.js')), false, 'o database.js não foi carregado');
    const [zip] = zipsIn(dataDir);
    const AdmZip = require('adm-zip');
    const manifest = JSON.parse(new AdmZip(path.join(dataDir, 'backups', zip)).readAsText('iclass-backup.json'));
    assert.equal(manifest.banco.tabelas.auth_sessions, 0);
});

// C11, ajuste 2: quem restaura pelo launcher via só a linha fixa sobre data/entregas; o
// resumo da backup-cli agora traz o mesmo aviso da prévia da tela Sistema, com as tarefas
// e entregas de hoje que saem com a restauração.
test('[UC-ARMAZENAMENTO-002] o resumo da backup-cli (o mesmo do verificar e do restaurar) avisa das tarefas e entregas de hoje que o backup não tem', async () => {
    const dataDir = makeDataDir('entregas-de-hoje');
    const port = await proc.freePort();
    assert.equal(runCli(dataDir, port, ['criar', '--dados']).code, 0);
    const [zip] = zipsIn(dataDir);
    withDatabase(dataDir, `
        const now = Date.now();
        db.memory.assignments.push({ id: 'asg_1_cliaaa', schemaVersion: 1, courseId: 'c', studentClass: 'T', title: 'Relatório', status: 'publicada', dueAt: now + 86400000 });
        db.memory.assignmentSubmissions.push({ id: 'asub_1_cliaaa', schemaVersion: 1, assignmentId: 'asg_1_cliaaa', courseId: 'c', studentClass: 'T', studentEmail: 'ana@cli.local', status: 'enviada', versions: [{ n: 1, requestAt: now, receivedAt: now, late: false, lateMs: 0, text: 'oi', link: '', files: [] }], createdAt: now, updatedAt: now });
    `);
    const verified = runCli(dataDir, port, ['verificar', path.join(dataDir, 'backups', zip)]);
    assert.equal(verified.code, 0, verified.output);
    assert.match(verified.stdout, /Aviso: Hoje há 1 tarefa e 1 entrega de aluno que não estão neste backup: esses registros saem com a restauração\./);
});
