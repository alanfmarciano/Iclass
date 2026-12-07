// "Restaurar backup" da tela Sistema no servidor alugado (fase 4, trilha N, N8a): com as
// pastas que a unidade iclass.service deixa gravaveis (ReadWritePaths) e as pastas de dados
// do iclass.env.modelo. A troca de pasta da restauração (backend/utils/backup.js,
// swapFolder) cria a pasta de preparo AO LADO da pasta de dados e renomeia: só funciona com
// a pasta-mãe gravável e no mesmo ponto de montagem. Uma pasta por ReadWritePaths, como
// antes do ajuste, quebrava a restauração pela tela (sistema de arquivos só de leitura).
//
// Primeiro, a regra lida dos próprios arquivos (unidade e modelo do iclass.env). Depois, a
// restauração de verdade (backup completo feito pela backup-cli com o banco de teste),
// rodando com as pastas montadas como o systemd monta: como root, numa cópia particular das
// montagens (unshare -m), a raiz de teste só para leitura e cada ReadWritePaths gravável por
// cima; sem root (ou root sem unshare, com o filho como nobody), pela permissão das pastas (as
// de fora do ReadWritePaths sem escrita). E o mesmo com o jeito antigo (uma montagem por
// pasta de dados), que precisa falhar: prova que o teste enxerga o problema.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');
const proc = require('./fixtures/server-process.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const BANCO_FIXO = path.join(__dirname, 'fixtures', 'banco-281029f.db');
const FILHO = path.join(__dirname, 'fixtures', 'servidor-restaurar-tela-child.js');
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

function valores(arquivo, chave) {
    return ler(arquivo).split('\n').map(linha => linha.trim())
        .filter(linha => linha.startsWith(`${chave}=`)).map(linha => linha.slice(chave.length + 1).trim());
}

function pastasDaUnidade() {
    const unidade = path.join(sim.PASTA_SCRIPTS, 'iclass.service');
    return valores(unidade, 'ReadWritePaths').flatMap(valor => valor.split(/\s+/)).filter(Boolean);
}

// O HOME que a unidade dá ao IClass (Environment=HOME=...).
function homeDaUnidade() {
    const unidade = path.join(sim.PASTA_SCRIPTS, 'iclass.service');
    const linhas = valores(unidade, 'Environment').filter(valor => valor.startsWith('HOME='));
    assert.equal(linhas.length, 1, 'a unidade iclass.service diz o HOME do IClass (Environment=HOME=...)');
    return linhas[0].slice('HOME='.length);
}

function pastasDeDados() {
    const modelo = path.join(sim.PASTA_SCRIPTS, 'iclass.env.modelo');
    return ['ICLASS_DATA_DIR', 'ICLASS_CONTENT_DIR', 'ICLASS_ARCHIVE_DIR'].map(chave => {
        const [valor] = valores(modelo, chave);
        assert.ok(valor, `${chave} no iclass.env.modelo`);
        return valor;
    });
}

const dentro = (pasta, raiz) => pasta === raiz || pasta.startsWith(`${raiz}/`);

test('[UC-SERVIDOR-054] iclass.service: a pasta-mãe de cada pasta de dados é gravável (mesma montagem); a situação do Drive, o rclone e o HOME ficam fora', { skip: NO_WINDOWS }, () => {
    const gravaveis = pastasDaUnidade();
    assert.ok(gravaveis.length > 0);
    // O IClass grava nas três pastas e nas pastas-mãe delas (preparo da troca); cada pasta
    // de dados e a mãe dela dentro do MESMO ReadWritePaths (senão o rename atravessa
    // montagens).
    pastasDeDados().forEach(pasta => {
        const mae = path.posix.dirname(pasta);
        const raiz = gravaveis.find(rw => dentro(mae, rw));
        assert.ok(raiz, `${pasta}: a pasta-mãe ${mae} não é gravável na unidade (ReadWritePaths=${gravaveis.join(' ')}); a restauração pela tela Sistema falharia`);
        assert.equal(gravaveis.some(rw => rw !== raiz && dentro(rw, raiz) && dentro(pasta, rw)), false, `${pasta} numa montagem separada da mãe`);
    });
    // O que o IClass (que fica na internet) nunca pode mudar.
    ['/var/lib/iclass/backup-drive', '/var/lib/iclass/backup-drive/estado.json', '/etc/iclass/rclone', '/etc/iclass/iclass.env', '/opt/iclass/scripts', '/var/lib/iclass']
        .forEach(pasta => assert.equal(gravaveis.some(rw => dentro(pasta, rw)), false, `${pasta} gravável pelo IClass`));
    // O HOME fica fora de tudo que o IClass grava: o Node carrega ~/.node_modules em toda
    // partida, e um arquivo plantado ali por quem invadiu o IClass sobreviveria a atualizar.
    const home = homeDaUnidade();
    assert.ok(path.posix.isAbsolute(home), home);
    assert.equal(gravaveis.some(rw => dentro(home, rw) || dentro(rw, home)), false, `HOME=${home} gravável pelo IClass`);
    assert.equal(home, '/nonexistent');
    // E o instalador cria o usuário iclass com esse mesmo HOME.
    assert.match(ler(path.join(sim.PASTA_SCRIPTS, 'comum.sh')), new RegExp(`^readonly ICLASS_HOME=${home}$`, 'm'));
    assert.match(ler(path.join(sim.PASTA_SCRIPTS, 'instalar.sh')), /useradd --system --gid "\$ICLASS_USUARIO" --home-dir "\$ICLASS_HOME" --no-create-home/);
});

// Como emular as montagens da unidade aqui: 'montagem' (root com unshare -m), 'permissao'
// (sem root: o filho roda como este usuário) ou 'permissao-nobody' (root sem unshare -m, num
// contêiner, por exemplo: o filho roda como o nobody, que obedece à permissão das pastas).
// Nenhum dos três (root sem unshare e sem runuser ou sem nobody): o teste falha dizendo o
// que falta, em vez de pular.
function jeitoDeEmular() {
    if (process.getuid() !== 0) return 'permissao';
    if (spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0) return 'montagem';
    if (spawnSync('runuser', ['-u', 'nobody', '--', 'true']).status === 0) return 'permissao-nobody';
    return null;
}
const JEITO = NO_WINDOWS ? null : jeitoDeEmular();

// Raiz de teste com as pastas de dados (vazias) e o resto do /var/lib/iclass.
function raizDeTeste(topo, dadosConteudoArquivo) {
    const raiz = path.join(topo, 'raiz');
    dadosConteudoArquivo.forEach(pasta => fs.mkdirSync(path.join(raiz, pasta), { recursive: true }));
    fs.mkdirSync(path.join(raiz, 'var/lib/iclass/backup-drive'), { recursive: true });
    return raiz;
}

// Roda o filho com as pastas montadas como a unidade: só os <gravaveis> com escrita.
function restaurarComoAUnidade(raiz, gravaveis, [dados, conteudo, arquivados], zip, nome) {
    const env = {
        PATH: process.env.PATH,
        // O HOME da unidade, que não existe (nem dá para criar): a restauração não precisa dele.
        HOME: path.join(raiz, homeDaUnidade()),
        LANG: 'C.UTF-8',
        ICLASS_DATA_DIR: path.join(raiz, dados),
        ICLASS_CONTENT_DIR: path.join(raiz, conteudo),
        ICLASS_ARCHIVE_DIR: path.join(raiz, arquivados),
    };
    let r;
    if (JEITO === 'montagem') {
        const montar = [
            'set -euo pipefail',
            'raiz=$1; shift; rw=$1; shift',
            'mount --bind "$raiz" "$raiz"',
            'mount -o remount,bind,ro "$raiz" "$raiz"',
            'for p in $rw; do mount --bind "$raiz$p" "$raiz$p"; mount -o remount,bind,rw "$raiz$p" "$raiz$p"; done',
            // Conferência da emulação: a raiz recusa escrita, e cada ReadWritePaths aceita.
            'if touch "$raiz/.escrita" 2> /dev/null; then echo "a raiz de teste devia estar só para leitura" >&2; exit 90; fi',
            'for p in $rw; do touch "$raiz$p/.escrita" && rm -f "$raiz$p/.escrita"; done',
            'exec "$@"',
        ].join('\n');
        r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', montar, 'montar', raiz, gravaveis.join(' '), process.execPath, FILHO, zip, nome], { encoding: 'utf8', env, timeout: 180000 });
    } else {
        // Sem montagem: tira a escrita de toda pasta da raiz de teste que não está dentro de um
        // ReadWritePaths. O filho roda como este usuário (sem root) ou como o nobody (root sem
        // unshare: o root passaria por cima da permissão), dono da raiz de teste.
        const comoNobody = JEITO === 'permissao-nobody';
        if (comoNobody) assert.equal(spawnSync('chown', ['-R', 'nobody', raiz]).status, 0);
        const travadas = [];
        const travar = pasta => {
            const relativo = `/${path.relative(raiz, pasta)}`.replace(/\/$/, '') || '/';
            if (gravaveis.some(rw => dentro(relativo, rw))) return;
            fs.readdirSync(pasta, { withFileTypes: true }).filter(item => item.isDirectory()).forEach(item => travar(path.join(pasta, item.name)));
            fs.chmodSync(pasta, 0o555);
            travadas.push(pasta);
        };
        travar(raiz);
        try {
            r = comoNobody
                ? spawnSync('runuser', ['-u', 'nobody', '--', 'env', '-i', ...Object.entries(env).map(([chave, valor]) => `${chave}=${valor}`), process.execPath, FILHO, zip, nome], { encoding: 'utf8', timeout: 180000 })
                : spawnSync(process.execPath, [FILHO, zip, nome], { encoding: 'utf8', env, timeout: 180000 });
        } finally {
            travadas.reverse().forEach(pasta => fs.chmodSync(pasta, 0o755));
        }
    }
    const saida = `${r.stdout || ''}${r.stderr || ''}`;
    const json = /@@(.*)$/m.exec(r.stdout || '');
    assert.ok(json, `o filho não respondeu (código ${r.status}): ${saida}`);
    return { ...JSON.parse(json[1]), saida, status: r.status };
}

// Backup completo (banco e conteúdo) feito pela backup-cli de verdade, numa pasta à parte.
async function backupCompleto(topo) {
    const dados = path.join(topo, 'origem/dados');
    const conteudo = path.join(topo, 'origem/conteudo');
    fs.mkdirSync(dados, { recursive: true });
    fs.mkdirSync(conteudo, { recursive: true });
    fs.copyFileSync(BANCO_FIXO, path.join(dados, 'database.db'));
    fs.writeFileSync(path.join(conteudo, 'Apostila_Servidor.md'), '# Apostila que veio do backup\n');
    const destino = path.join(topo, 'backups');
    fs.mkdirSync(destino);
    const r = spawnSync(process.execPath, [path.join(sim.RAIZ_REPO, 'backend/scripts/backup-cli.js'), 'criar', '--destino', destino], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: topo, LANG: 'C.UTF-8', ICLASS_DATA_DIR: dados, ICLASS_CONTENT_DIR: conteudo, ICLASS_ARCHIVE_DIR: path.join(topo, 'origem/cursos-arquivados'), PORT: String(await proc.freePort()) },
        timeout: 120000,
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    const nome = /Backup criado: \S+\/(\S+\.zip) /.exec(r.stdout)[1];
    return { zip: path.join(destino, nome), nome };
}

test('[UC-SERVIDOR-054] Restaurar backup pela tela Sistema funciona com as pastas da unidade iclass.service (e o jeito antigo, uma montagem por pasta, falharia)', { skip: NO_WINDOWS, timeout: 400000 }, async () => {
    assert.ok(JEITO, 'como root, o teste precisa do unshare -m (montagens como as do systemd) ou do runuser e do usuário nobody (pacote util-linux)');
    const topo = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-tela-'));
    try {
        fs.chmodSync(topo, 0o755);
        const { zip, nome } = await backupCompleto(topo);

        // Como a unidade e o modelo do iclass.env estão.
        const gravaveis = pastasDaUnidade();
        const pastas = pastasDeDados();
        const raiz = raizDeTeste(path.join(topo, 'atual'), pastas);
        const envio = path.join(raiz, pastas[0], 'envio-pela-tela.zip');
        fs.copyFileSync(zip, envio);
        const r = restaurarComoAUnidade(raiz, gravaveis, pastas, envio, nome);
        assert.equal(r.ok, true, `a restauração pela tela falhou: ${r.erro} (${r.codigo})\n${r.saida}`);
        assert.ok(r.alunos > 0, 'os alunos do backup voltaram');
        assert.ok(r.conteudo.includes('Apostila_Servidor.md'), `o conteúdo do backup voltou: ${r.conteudo.join(', ')}`);
        assert.deepEqual(r.sobras, [], 'nenhuma pasta de preparo sobrou');
        assert.ok(fs.existsSync(path.join(raiz, pastas[0], 'database.db')));

        // O jeito antigo (uma montagem por pasta de dados, a mãe só para leitura): falha.
        const antigas = ['/var/lib/iclass/dados', '/var/lib/iclass/conteudo', '/var/lib/iclass/cursos-arquivados'];
        const raizAntiga = raizDeTeste(path.join(topo, 'antigo'), antigas);
        const envioAntigo = path.join(raizAntiga, antigas[0], 'envio-pela-tela.zip');
        fs.copyFileSync(zip, envioAntigo);
        const antigo = restaurarComoAUnidade(raizAntiga, antigas, antigas, envioAntigo, nome);
        assert.equal(antigo.ok, false, 'com a mãe só para leitura a troca de pasta não podia ter dado certo');
        // (No sistema só de leitura, o mkdir recursivo do Node diz ENOENT ou EROFS.)
        assert.match(`${antigo.codigo} ${antigo.erro}`, /EROFS|EACCES|EBUSY|EXDEV|ENOENT|read-only|permission/i);
        assert.match(antigo.erro, /\.iclass-restauracao-|var\/lib\/iclass/);
        assert.ok(antigo.alunos === 0 || antigo.alunos !== r.alunos, 'os dados do backup não entraram');
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});
