'use strict';

// Dados da escola fora do git (fase 4, D0a; achado da thread "Permitir cursos online fora da
// sala", 06/12). O repositório do IClass é público e, na instalação pelo git, a pasta de
// dados fica dentro do clone: um 'git add -A' na pasta do professor publicaria o banco, os
// trabalhos dos alunos (data/entregas), os backups, os registros, data/runtime e a senha
// temporária do administrador (data/bootstrap-admin.txt). O .gitignore tira do git as pastas
// data e data-demo inteiras (a regra casa a pasta, então o git nem entra nela e nem um
// .gitignore deixado lá dentro traz arquivo de volta; sem a barra no fim, vale também para a
// pasta que é um atalho para outro lugar). A pasta de conteúdo padrão (content/) também fica
// dentro do clone: o que o professor cria ali (apostilas, avaliações com gabarito, imagens)
// fica fora do git por /content, e os exemplos já versionados continuam versionados.
// [UC-QUALIDADE-001] cada pasta e arquivo do runtimePaths (fora o próprio repositório e a
//   pasta de conteúdo, versionada de propósito), o bootstrap-admin.txt, os nomes que o código
//   grava na pasta de dados, as pastas da demonstração e uma pasta nova qualquer estão
//   ignorados pelo .gitignore do repositório, conferido com 'git check-ignore'; o .gitignore
//   não tem negação e nenhum arquivo está versionado nas pastas de dados; num clone de
//   mentira com o .gitignore do repositório, todos esses arquivos e um .gitignore com '!*'
//   dentro das pastas de dados, 'git add -A' só leva o .gitignore; e com cada pasta de dados
//   da raiz trocada por um atalho (link simbólico ou junção) para outro lugar, também.
// [UC-QUALIDADE-002] apostila, avaliação, imagem e pasta novas que o IClass cria na pasta de
//   conteúdo padrão (content/) ficam fora do git, conferido com 'git check-ignore'; os exemplos
//   versionados de content/ continuam no índice; num clone de mentira com exemplos versionados
//   e um content/.gitignore com '!*', 'git add -A' não leva nada do que o professor criou e
//   continua levando a mudança num exemplo.
// [UC-QUALIDADE-003] o que fica na pasta do programa fora de data/ também está fora do git: o
//   que os .bat da raiz gravam nela (backups/ com o ZIP da pasta inteira da opção [7] do
//   ligarIclassV3.bat, backup_path.txt, as pastas da demonstração), as pastas de preparo da
//   restauração ao lado de content/ (backup.js) e os arquivos de dados de versões antigas
//   (db_*.json, config.json, database.db e uploads/ na raiz); e as pastas configuradas nesta
//   máquina (iclass-pastas.json, variáveis ICLASS_*, a 1a linha do backup_path.txt, com ou sem
//   aspas) que ficam dentro do clone com outro nome reprovam, porque o .gitignore não as conhece.
// [UC-QUALIDADE-004] uma atualização pelo git (git pull) não troca o que a escola criou: o git
//   trata arquivo ignorado como descartável e o sobrescreve sem aviso quando a versão nova traz
//   um arquivo versionado no mesmo caminho. Por isso os arquivos versionados dentro de pastas
//   ignoradas são só os exemplos de content/ que já existiam, numa lista fechada
//   (fixtures/versionados-em-pasta-ignorada.json); num clone de mentira, a atualização da versão
//   instalada (.gitignore antigo) para esta e a seguinte mantém a apostila do professor, e a
//   conferência pega a versão que traria um exemplo novo com o nome dela.
// Sem git (pasta copiada sem o .git) o teste é pulado, menos na integração contínua (CI), onde
// reprova.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');

// As pastas de dados configuradas nesta máquina (variáveis de agora, antes de o teste
// trocá-las), só para o UC-QUALIDADE-003: o teste lê os caminhos, nunca abre os dados.
const AMBIENTE_DA_MAQUINA = { ...process.env };

// Este teste nunca resolve a pasta de dados de verdade: as variáveis apontam para uma pasta
// temporária e os caminhos voltam para os padrões da instalação pelo git (data, content e
// cursos_arquivados) pela própria regra do runtimePaths.
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-gitignore-dados-'));
process.env.ICLASS_DATA_DIR = path.join(tempRoot, 'data');
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
test.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

const runtimePaths = require('../../backend/runtimePaths.js');
const setupState = require('../../backend/utils/setupState.js');
const { demoFolders } = require('../../backend/utils/launcherCore.js');

// Arquivos versionados dentro de pastas que o .gitignore tira do git: lista fechada, só os
// exemplos de content/ que já estavam no repositório (o _leia do arquivo diz por quê). Nas
// pastas de dados, nenhum: o data/notas_simulacao.csv saiu do repositório no D0a (nenhum código
// o usava e ele trazia uma conta de teste).
const VERSIONADOS_EM_PASTA_IGNORADA = require('./fixtures/versionados-em-pasta-ignorada.json').arquivos;

// Exportações do runtimePaths que não são dados: o próprio repositório e a pasta de conteúdo
// (content/ traz as apostilas e avaliações de exemplo, versionadas; o que o professor cria lá
// tem a conferência própria, UC-QUALIDADE-002, no fim deste arquivo).
const FORA_DA_CONFERENCIA = {
    PROJECT_ROOT: 'é o próprio repositório',
    CONTENT_DIR: 'content/ tem exemplos versionados de propósito; o conteúdo novo é conferido no UC-QUALIDADE-002',
};

// Nomes que o IClass grava na pasta de dados além dos que a varredura do código acha:
// arquivos do SQLite ao lado do banco e os da fase 4 (porta do launcher, diagnósticos).
const NOMES_CONHECIDOS = [
    'database.db', 'database.db-wal', 'database.db-shm', 'database.db-journal',
    'crash.log', 'entregas', 'runtime', 'logs', 'tls', 'backups', 'uploads', 'alunos', 'lixeira',
    'quarentena', '.restauracao', '.backup-trabalho', '.pacotes-curso', 'config.json',
    'iclass-config.json', 'diagnosticos',
];

// Backup da pasta do programa inteira (opção [7] do ligarIclassV3.bat): sem o
// backup_path.txt, o .bat cria o arquivo apontando para <pasta>\backups e grava ali o
// IclassV3_backup_<data>.zip, cópia da pasta toda menos node_modules (data/ junto: banco,
// trabalhos dos alunos, bootstrap-admin.txt, chave da conexão segura). Fica fixo aqui também
// para valer quando o .bat for trocado pelo launcher.js; a leitura do .bat acrescenta o resto.
const ZIP_DO_BACKUP_DA_PASTA = 'IclassV3_backup_2026-12-07_10-00-00.zip';
const BACKUP_DA_PASTA_DO_PROGRAMA = ['backups', 'backup_path.txt'];

// Arquivos de dados de versões antigas do IClass, gravados na raiz da pasta pelo servidor de
// então (cadastros, turmas, entregas, configuração, banco e envios). Uma pasta antiga
// reaproveitada ainda pode tê-los; .migrated é a sobra de uma migração antiga.
const LEGADO_DE_VERSOES_ANTIGAS = [
    'db_students.json', 'db_admins.json', 'db_classes.json', 'db_submissions.json', 'db_forum.json',
    'db_annotations.json', 'db_notes.json', 'db_uploads.json', 'db_progress.json', 'db_evaluations.json',
    'db_course_structure.json', 'db_students.json.migrated', 'config.json', 'database.db', 'database.db-wal',
    'uploads/', 'uploads/foto-enviada.png',
];

function caminhoGit(...partes) {
    return path.posix.join(...partes.map(parte => String(parte).split(path.sep).join('/')));
}

function dentro(filho, pai) {
    const relativo = path.relative(pai, filho);
    return relativo === '' || (!!relativo && !relativo.startsWith('..') && !path.isAbsolute(relativo));
}

function git(args, opcoes = {}) {
    return spawnSync('git', ['-C', RAIZ, ...args], { encoding: 'utf8', windowsHide: true, ...opcoes });
}

// O teste vale no clone do git (a pasta de trabalho do git é a raiz do projeto).
function motivoSemGit() {
    const r = git(['rev-parse', '--show-toplevel']);
    if (r.error) return `git não encontrado (${r.error.code || r.error.message})`;
    if (r.status !== 0) return `a pasta não é um clone do git (${String(r.stderr).trim()})`;
    const topo = path.resolve(String(r.stdout).trim());
    const real = valor => { try { return fs.realpathSync.native(valor); } catch (e) { return path.resolve(valor); } };
    if (real(topo).toLowerCase() !== real(RAIZ).toLowerCase()) return `o clone do git começa em ${topo}, fora da pasta do IClass`;
    return null;
}

function precisaDeGit(t) {
    const motivo = motivoSemGit();
    if (!motivo) return true;
    assert.ok(!process.env.CI, `Na integração contínua o git precisa existir: ${motivo}.`);
    t.skip(`sem git: ${motivo}`);
    return false;
}

// Pergunta ao git, pelas regras (--no-index: o que já está versionado não esconde a regra),
// qual padrão decide cada caminho no repositório da pasta (o do IClass, se não disser outra).
// Devolve Map(caminho -> { fonte, linha, padrao }); padrão vazio quando nenhuma regra casa.
function regras(caminhos, pasta = RAIZ) {
    const r = spawnSync('git', ['-C', pasta, 'check-ignore', '--no-index', '--verbose', '--non-matching', '-z', '--stdin'],
        { encoding: 'utf8', windowsHide: true, input: caminhos.map(c => `${c}\0`).join('') });
    assert.ok(!r.error && (r.status === 0 || r.status === 1), `git check-ignore falhou: ${r.error ? r.error.message : r.stderr}`);
    const partes = String(r.stdout).split('\0');
    const mapa = new Map();
    for (let i = 0; i + 3 < partes.length; i += 4) {
        mapa.set(partes[i + 3], { fonte: partes[i], linha: partes[i + 1], padrao: partes[i + 2] });
    }
    return mapa;
}

// Ignorado de verdade: o último padrão que casa é do .gitignore da raiz e não é uma negação
// (a exclusão global da máquina ou o .git/info/exclude não contam: valem só para quem os tem).
function ignoradoPeloRepositorio(regra) {
    return !!regra && regra.fonte === '.gitignore' && !!regra.padrao && !regra.padrao.startsWith('!');
}

function descrever(regra) {
    if (!regra || !regra.padrao) return 'nenhuma regra do .gitignore casa';
    return `decide "${regra.padrao}" de ${regra.fonte}${regra.linha ? `:${regra.linha}` : ''}`;
}

function conferirIgnorados(caminhos, dica = 'as pastas /data e /data-demo inteiras fora do git') {
    const mapa = regras(caminhos);
    const escapam = caminhos.filter(caminho => !ignoradoPeloRepositorio(mapa.get(caminho)))
        .map(caminho => `${caminho} (${descrever(mapa.get(caminho))})`);
    assert.deepEqual(escapam, [], `Estes caminhos de dados iriam para o git num 'git add -A':\n${escapam.join('\n')}\nAcerte o .gitignore (${dica}).`);
}

// Arquivos versionados nestes caminhos (pastas com '/' no fim ou arquivos da raiz).
function versionadosEm(caminhos) {
    if (!caminhos.length) return [];
    const r = git(['ls-files', '-z', '--', ...caminhos]);
    assert.equal(r.status, 0, r.stderr);
    return String(r.stdout).split('\0').filter(Boolean).sort();
}

// Arquivos versionados que o .gitignore da raiz ignora: o git só os mantém porque estão no
// índice. Numa atualização (git pull), um arquivo assim troca sem aviso o arquivo ignorado com
// o mesmo nome na pasta da escola, porque o git trata arquivo ignorado como descartável.
function versionadosEmPastaIgnorada(pasta = RAIZ) {
    const r = spawnSync('git', ['-C', pasta, 'ls-files', '-z'], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.error ? r.error.message : r.stderr);
    const versionados = String(r.stdout).split('\0').filter(Boolean);
    const mapa = regras(versionados, pasta);
    return versionados.filter(caminho => ignoradoPeloRepositorio(mapa.get(caminho))).sort();
}

// Clone de mentira numa pasta temporária, com o .gitignore do repositório e sem a exclusão
// global da máquina (vale só o .gitignore do repositório). Com { de: <pasta> }, é um clone
// daquele repositório (a pasta do professor que se atualiza por 'git pull').
function cloneDeMentira(prefixo, { de = null } = {}) {
    const dir = fs.mkdtempSync(path.join(tempRoot, prefixo));
    const opcoes = ['-c', `core.excludesFile=${path.join(tempRoot, 'sem-exclusao-global')}`, '-c', 'core.autocrlf=false',
        '-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.invalid', '-c', 'commit.gpgsign=false'];
    const rodar = (...args) => {
        const r = spawnSync('git', ['-C', dir, ...opcoes, ...args], { encoding: 'utf8', windowsHide: true });
        assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.error ? r.error.message : r.stderr}`);
        return r.stdout;
    };
    const escrever = (rel, texto) => {
        const completo = path.join(dir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(completo), { recursive: true });
        fs.writeFileSync(completo, texto);
    };
    const ler = rel => fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
    if (de) {
        rodar('clone', '-q', de, '.');
    } else {
        fs.copyFileSync(path.join(RAIZ, '.gitignore'), path.join(dir, '.gitignore'));
        rodar('init', '-q');
    }
    return { dir, rodar, escrever, ler };
}

// .gitignore que alguém (ou um backup restaurado) deixasse dentro de uma pasta de dados para
// trazer tudo de volta ao git.
const GITIGNORE_QUE_LIBERA_TUDO = '!*\n!*/\n!.*\n';

// As três pastas como ficam na instalação pelo git, relativas à raiz: { DATA_DIR: 'data', ... }.
function pastasPadrao() {
    const raizSemArquivo = path.join(tempRoot, 'raiz-sem-iclass-pastas');
    const pastas = runtimePaths.resolveRuntimeFolders({ projectRoot: raizSemArquivo, env: {} });
    const padrao = {};
    ['DATA_DIR', 'CONTENT_DIR', 'ARCHIVE_DIR'].forEach(chave => {
        padrao[chave] = caminhoGit(path.relative(raizSemArquivo, pastas[chave]));
    });
    return padrao;
}

// Caminho de cada exportação do runtimePaths como fica na instalação pelo git (relativo à
// raiz), seja qual for a pasta das variáveis de agora: [{ chave, caminho, pasta }], com pasta
// = true nas chaves terminadas em _DIR. Exportação nova entra sozinha na conferência.
function caminhosDoRuntimePaths(padrao) {
    const bases = ['DATA_DIR', 'CONTENT_DIR', 'ARCHIVE_DIR']
        .map(chave => ({ chave, pasta: runtimePaths[chave], destino: padrao[chave] }))
        .sort((a, b) => b.pasta.length - a.pasta.length)
        .concat([{ chave: 'PROJECT_ROOT', pasta: runtimePaths.PROJECT_ROOT, destino: '' }]);
    const lista = [];
    Object.entries(runtimePaths).forEach(([chave, valor]) => {
        if (Object.prototype.hasOwnProperty.call(FORA_DA_CONFERENCIA, chave)) return;
        let relativo = null;
        if (chave === 'FOLDERS_FILE_NAME') relativo = valor;
        else if (typeof valor === 'string' && path.isAbsolute(valor)) {
            const base = bases.find(item => dentro(valor, item.pasta));
            assert.ok(base, `${chave} (${valor}) fica fora do repositório e das pastas do IClass: diga aqui como conferir.`);
            relativo = caminhoGit(base.destino, path.relative(base.pasta, valor));
        }
        if (relativo === null) return;
        lista.push({ chave, caminho: relativo, pasta: chave.endsWith('_DIR') });
    });
    return lista;
}

// Nomes que o código grava direto na pasta de dados: path.join(DATA_DIR, 'nome', ...) e
// path.join(dataDir, 'nome', ...) em backend/ e scripts/.
function nomesGravadosPeloCodigo() {
    const nomes = new Set();
    const padrao = /\b(?:DATA_DIR|dataDir)\s*,\s*(['"`])([^'"`$/\\]+)\1/g;
    const visitar = pasta => {
        fs.readdirSync(pasta, { withFileTypes: true }).forEach(entrada => {
            const completo = path.join(pasta, entrada.name);
            if (entrada.isDirectory()) {
                if (entrada.name !== 'node_modules' && !entrada.name.startsWith('.')) visitar(completo);
                return;
            }
            if (!/\.[cm]?js$/.test(entrada.name)) return;
            for (const achado of fs.readFileSync(completo, 'utf8').matchAll(padrao)) nomes.add(achado[2]);
        });
    };
    ['backend', 'scripts'].forEach(pasta => visitar(path.join(RAIZ, pasta)));
    return nomes;
}

// Pastas da demonstração na instalação pelo git (as da opção 6 do ligarIclassV3.bat),
// relativas à raiz.
function pastasDaDemonstracao(padrao) {
    const raiz = runtimePaths.PROJECT_ROOT;
    const demo = demoFolders({
        projectRoot: raiz,
        folders: {
            origem: { DATA_DIR: 'padrao' },
            DATA_DIR: path.join(raiz, padrao.DATA_DIR),
            CONTENT_DIR: path.join(raiz, padrao.CONTENT_DIR),
            ARCHIVE_DIR: path.join(raiz, padrao.ARCHIVE_DIR),
        },
    });
    return {
        dados: caminhoGit(path.relative(raiz, demo.dataDir)),
        conteudo: caminhoGit(path.relative(raiz, demo.contentDir)),
        arquivados: caminhoGit(path.relative(raiz, demo.archiveDir)),
    };
}

// Tudo que o IClass grava direto na pasta de dados: a lista conhecida, a varredura do código
// e o bootstrap-admin.txt.
function nomesDaPastaDeDados() {
    return [...new Set([...NOMES_CONHECIDOS, ...nomesGravadosPeloCodigo(), setupState.BOOTSTRAP_CREDENTIAL_FILE])].sort();
}

// 'database.db', 'crash.log', 'control.token' são arquivos; 'entregas', '.restauracao' são pastas.
function pareceArquivo(nome) {
    return /^[^.].*\.[a-z0-9-]+$/i.test(nome);
}

// Para cada pasta: ela mesma (com '/', que o git lê como pasta), um arquivo e uma pasta nova
// dentro dela.
function amostras(caminho, { pasta }) {
    if (!pasta) return [caminho];
    return [`${caminho}/`, `${caminho}/arquivo-novo.txt`, `${caminho}/pasta-nova-de-dados/trabalho.pdf`];
}

// Caminhos dentro da pasta do programa que os .bat da raiz usam (%~dp0<caminho>), fora os
// arquivos versionados (os próprios .bat e scripts do backend): o que sobra é o que eles
// gravam ali.
// No ligarIclassV3.bat: backups e backup_path.txt (opção [7]), as pastas da demonstração
// (opção [6]) e data\bootstrap-admin.txt.
function caminhosDosBat() {
    const nomes = new Set();
    fs.readdirSync(RAIZ).filter(nome => /\.(bat|cmd)$/i.test(nome)).forEach(nome => {
        const texto = fs.readFileSync(path.join(RAIZ, nome), 'utf8');
        for (const achado of texto.matchAll(/%~dp0([A-Za-z0-9_.\\-]+)/g)) {
            const rel = achado[1].replace(/\\/g, '/').replace(/\/+$/, '');
            if (rel && rel !== '.') nomes.add(rel);
        }
    });
    const versionados = versionadosEm([...nomes]);
    return [...nomes].filter(rel => !versionados.includes(rel)).sort();
}

// Pastas de preparo da restauração (backend/utils/backup.js, swapPrepDir): ficam ao lado da
// pasta trocada, com o nome <SWAP_PREFIX><id>-<pasta>; para content/ e cursos_arquivados/ a
// pasta-mãe é a raiz do clone. O formato antigo não tem o sufixo da pasta e fica guardado.
function pastasDePreparoDaRestauracao(padrao) {
    const fonte = fs.readFileSync(path.join(RAIZ, 'backend', 'utils', 'backup.js'), 'utf8');
    const prefixo = (fonte.match(/const SWAP_PREFIX = '([^']+)';/) || [])[1];
    assert.ok(prefixo, 'backup.js: SWAP_PREFIX não achado; diga aqui como a restauração nomeia as pastas de preparo.');
    assert.match(fonte, /path\.join\(path\.dirname\(target\), `\$\{SWAP_PREFIX\}\$\{id\}-\$\{path\.basename\(target\)\}`\)/,
        'backup.js: swapPrepDir mudou de lugar ou de nome; acerte aqui onde ficam as pastas de preparo da restauração.');
    const id = '1a2b3c4d';
    const lista = [];
    [padrao.CONTENT_DIR, padrao.ARCHIVE_DIR].forEach(alvo => {
        const prep = caminhoGit(path.posix.dirname(alvo), `${prefixo}${id}-${path.posix.basename(alvo)}`);
        lista.push(`${prep}/`, `${prep}/anterior/Avaliacao_UNIDADE_1.md`, `${prep}/novo/Apostila_UNIDADE_1.md`);
    });
    lista.push(`${prefixo}${id}/`, `${prefixo}${id}/anterior/Avaliacao_UNIDADE_1.md`);
    return lista;
}

// O que fica na pasta do programa fora de data/, como a instalação pelo git o vê.
function caminhosDaPastaDoPrograma(padrao) {
    const lista = new Set();
    const pasta = rel => [`${rel}/`, `${rel}/${ZIP_DO_BACKUP_DA_PASTA}`, `${rel}/pasta-nova/trabalho.pdf`];
    [...BACKUP_DA_PASTA_DO_PROGRAMA, ...caminhosDosBat()].forEach(rel => {
        (pareceArquivo(path.posix.basename(rel)) ? [rel] : pasta(rel)).forEach(item => lista.add(item));
    });
    pastasDePreparoDaRestauracao(padrao).forEach(item => lista.add(item));
    LEGADO_DE_VERSOES_ANTIGAS.forEach(item => lista.add(item));
    return [...lista].sort();
}

test('[UC-QUALIDADE-001] as pastas e arquivos do runtimePaths e o bootstrap-admin.txt ficam fora do git', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    assert.equal(padrao.DATA_DIR, 'data');

    const doRuntime = caminhosDoRuntimePaths(padrao);
    const chaves = doRuntime.map(item => item.chave);
    ['DATA_DIR', 'ARCHIVE_DIR', 'WEB_DIST_DIR', 'UPLOADS_DIR', 'STUDENTS_DIR', 'TRASH_DIR', 'BACKUPS_DIR',
        'ASSIGNMENT_FILES_DIR', 'ASSIGNMENT_RECEIVING_DIR', 'FOLDERS_FILE_NAME'].forEach(chave => {
        assert.ok(chaves.includes(chave), `${chave} do runtimePaths precisa estar na conferência`);
    });
    const caminhos = doRuntime.flatMap(item => amostras(item.caminho, { pasta: item.pasta }));
    assert.ok(caminhos.includes('data/'), 'a pasta de dados inteira entra na conferência');
    assert.ok(caminhos.includes('data/entregas/'), 'as entregas dos alunos (data/entregas) entram na conferência');
    assert.ok(caminhos.includes('data/entregas/.recebendo/'), 'os envios em andamento entram na conferência');
    caminhos.push(caminhoGit(padrao.DATA_DIR, setupState.BOOTSTRAP_CREDENTIAL_FILE));
    assert.ok(caminhos.includes('data/bootstrap-admin.txt'));
    conferirIgnorados(caminhos);
});

test('[UC-QUALIDADE-001] os nomes que o código grava na pasta de dados e as pastas da demonstração ficam fora do git', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const doCodigo = nomesGravadosPeloCodigo();
    ['database.db', 'entregas', 'runtime', 'logs', 'tls', 'backups'].forEach(nome => {
        assert.ok(doCodigo.has(nome), `a varredura do código precisa achar "${nome}" (path.join(DATA_DIR, '${nome}'))`);
    });
    const nomes = nomesDaPastaDeDados();
    const demo = pastasDaDemonstracao(padrao);
    assert.equal(demo.dados, 'data-demo');

    const caminhos = [];
    [padrao.DATA_DIR, demo.dados].forEach(raizDeDados => {
        caminhos.push(...amostras(raizDeDados, { pasta: true }), `${raizDeDados}/.gitignore`);
        nomes.forEach(nome => {
            caminhos.push(`${raizDeDados}/${nome}`, `${raizDeDados}/${nome}/`, `${raizDeDados}/${nome}/exemplo.txt`);
        });
    });
    [demo.conteudo, demo.arquivados].forEach(pasta => caminhos.push(...amostras(pasta, { pasta: true })));
    conferirIgnorados(caminhos);
});

test('[UC-QUALIDADE-001] o .gitignore não tem negação e nenhum arquivo está versionado nas pastas de dados', t => {
    if (!precisaDeGit(t)) return;
    const texto = fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8');
    const linhas = texto.split(/\r?\n/).map(linha => linha.trim());

    // Nenhuma negação: '!*.csv', '!*.json' ou '!data/x' trariam de volta dados da escola (um
    // arquivo da raiz como backup_path.txt ou db_students.json, ou de dentro de uma pasta
    // ignorada com '/*' no fim).
    const negacoes = linhas.filter(linha => linha.startsWith('!')).sort();
    assert.deepEqual(negacoes, [],
        'Negação no .gitignore: as pastas de dados e de conteúdo ficam inteiras fora do git, e nenhum arquivo novo é versionado nelas (UC-QUALIDADE-004).');

    // Nada está versionado nas pastas de dados e nos arquivos da raiz (um 'git add -f' aparece
    // aqui).
    const padrao = pastasPadrao();
    const pastas = [padrao.DATA_DIR, padrao.ARCHIVE_DIR, 'data-demo', 'content-demo', 'cursos_arquivados-demo']
        .map(pasta => `${pasta}/`)
        .concat(caminhosDaPastaDoPrograma(padrao).filter(rel => !rel.includes('/') || /^[^/]+\/$/.test(rel)));
    const versionados = versionadosEm(pastas);
    assert.deepEqual(versionados, [],
        'Há arquivo versionado nas pastas de dados: tire do índice com "git rm --cached <arquivo>" (o arquivo continua no disco).');
});

test('[UC-QUALIDADE-001] git add -A num clone com todos os dados do IClass só leva o .gitignore', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const demo = pastasDaDemonstracao(padrao);
    const arquivos = new Set();
    caminhosDoRuntimePaths(padrao).forEach(item => {
        if (!item.pasta) { arquivos.add(item.caminho); return; }
        arquivos.add(`${item.caminho}/arquivo-novo.txt`);
        arquivos.add(`${item.caminho}/pasta-nova-de-dados/trabalho.pdf`);
    });
    arquivos.add(caminhoGit(padrao.DATA_DIR, setupState.BOOTSTRAP_CREDENTIAL_FILE));
    [padrao.DATA_DIR, demo.dados].forEach(raizDeDados => {
        nomesDaPastaDeDados().forEach(nome => {
            arquivos.add(pareceArquivo(nome) ? `${raizDeDados}/${nome}` : `${raizDeDados}/${nome}/exemplo.txt`);
        });
    });
    [demo.conteudo, demo.arquivados].forEach(pasta => arquivos.add(`${pasta}/exemplo.md`));
    caminhosDaPastaDoPrograma(padrao).filter(rel => !rel.endsWith('/')).forEach(rel => arquivos.add(rel));
    assert.ok(arquivos.has(`backups/${ZIP_DO_BACKUP_DA_PASTA}`) && arquivos.has('backup_path.txt'));

    const clone = cloneDeMentira('clone-');
    arquivos.forEach(rel => clone.escrever(rel, 'dado de teste\n'));
    // Um .gitignore com '!*' dentro das pastas de dados não traz nada de volta.
    [padrao.DATA_DIR, demo.dados, caminhoGit(padrao.DATA_DIR, 'entregas'), 'backups']
        .forEach(pasta => clone.escrever(`${pasta}/.gitignore`, GITIGNORE_QUE_LIBERA_TUDO));
    clone.rodar('add', '-A');
    const levados = clone.rodar('ls-files', '-z').split('\0').filter(Boolean).sort();
    assert.deepEqual(levados, ['.gitignore'],
        `Um 'git add -A' levaria dados da escola para o git (${arquivos.size} arquivos criados).`);
});

// Pastas de dados da raiz que podem ser um atalho para outro lugar (quem tira os dados do
// Google Drive com 'mklink /J data D:\\IClass\\dados', por exemplo): as três padrão, as da
// demonstração, backups e a uploads de versões antigas.
test('[UC-QUALIDADE-001] pasta de dados da raiz que é um atalho (link simbólico ou junção) para outro lugar também fica fora do git', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const demo = pastasDaDemonstracao(padrao);
    const pastasDaRaiz = rel => /^[^/]+\/?$/.test(rel) && !pareceArquivo(rel.replace(/\/$/, ''));
    const nomes = [...new Set([padrao.DATA_DIR, padrao.CONTENT_DIR, padrao.ARCHIVE_DIR, demo.dados, demo.conteudo, demo.arquivados,
        ...BACKUP_DA_PASTA_DO_PROGRAMA.filter(pastasDaRaiz), ...LEGADO_DE_VERSOES_ANTIGAS.filter(pastasDaRaiz)]
        .map(rel => rel.replace(/\/$/, '')))].sort();
    ['data', 'data-demo', 'content', 'backups', 'uploads'].forEach(nome => assert.ok(nomes.includes(nome), `${nome} entra na conferência`));
    assert.ok(nomes.every(nome => !nome.includes('/')), `só pastas da raiz: ${nomes.join(', ')}`);

    const fora = fs.mkdtempSync(path.join(tempRoot, 'dados-em-outro-disco-'));
    fs.writeFileSync(path.join(fora, 'database.db'), 'banco da escola\n');
    fs.mkdirSync(path.join(fora, 'entregas'));
    fs.writeFileSync(path.join(fora, 'entregas', 'trabalho.pdf'), 'trabalho\n');
    const clone = cloneDeMentira('clone-atalhos-');
    for (const nome of nomes) {
        try {
            fs.symlinkSync(fora, path.join(clone.dir, nome), process.platform === 'win32' ? 'junction' : 'dir');
        } catch (err) {
            if (!['EPERM', 'EACCES', 'ENOSYS', 'EINVAL'].includes(err.code)) throw err;
            t.skip(`este sistema não cria atalho de pasta (${err.code})`);
            return;
        }
    }
    clone.rodar('add', '-A');
    const levados = clone.rodar('ls-files', '-z').split('\0').filter(Boolean).sort();
    assert.deepEqual(levados, ['.gitignore'],
        `Um 'git add -A' levaria para o git o atalho (e o caminho dos dados) de: ${levados.filter(rel => rel !== '.gitignore').join(', ')}. No .gitignore, a pasta de dados vai sem a barra no fim (/data, não /data/).`);
});

test('[UC-QUALIDADE-003] o ZIP da pasta inteira em backups/, o backup_path.txt, as pastas de preparo da restauração e os dados de versões antigas ficam fora do git', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const doBat = caminhosDosBat();
    if (fs.existsSync(path.join(RAIZ, 'ligarIclassV3.bat'))) {
        ['backups', 'backup_path.txt', 'data-demo', 'data/bootstrap-admin.txt'].forEach(rel => {
            assert.ok(doBat.includes(rel), `a leitura do ligarIclassV3.bat precisa achar "${rel}" (%~dp0${rel.replace(/\//g, '\\')})`);
        });
    }
    const caminhos = caminhosDaPastaDoPrograma(padrao);
    [`backups/${ZIP_DO_BACKUP_DA_PASTA}`, 'backup_path.txt', '.iclass-restauracao-1a2b3c4d-content/anterior/Avaliacao_UNIDADE_1.md',
        'db_students.json', 'config.json'].forEach(rel => {
        assert.ok(caminhos.includes(rel), `${rel} precisa entrar na conferência`);
    });
    conferirIgnorados(caminhos, 'o que fica na pasta do programa fora de data/: backups, backup_path.txt, /.iclass-restauracao-* e os arquivos de versões antigas');
});

// 1a linha do backup_path.txt como o .bat e o backupStore a leem: sem BOM, sem espaços e sem
// as aspas em volta ("C:\\IClass\\backups" vale como C:\\IClass\\backups).
function primeiraLinhaDoBackupPath(texto) {
    return String(texto).replace(/^\uFEFF/, '').split(/\r?\n/)[0].trim().replace(/^"|"$/g, '').trim();
}

test('[UC-QUALIDADE-003] a 1a linha do backup_path.txt é lida sem aspas, BOM nem fim de linha do Windows', () => {
    assert.equal(primeiraLinhaDoBackupPath('"C:\\IClass\\backups"\r\noutra linha\r\n'), 'C:\\IClass\\backups');
    assert.equal(primeiraLinhaDoBackupPath('\uFEFF  D:\\Backups do IClass  \r\n'), 'D:\\Backups do IClass');
    assert.equal(primeiraLinhaDoBackupPath('"/srv/iclass/backups"'), '/srv/iclass/backups');
    assert.equal(primeiraLinhaDoBackupPath('\r\n'), '');
});

test('[UC-QUALIDADE-003] as pastas configuradas nesta máquina que ficam dentro do clone estão fora do git', t => {
    if (!precisaDeGit(t)) return;
    const configuradas = runtimePaths.resolveRuntimeFolders({ projectRoot: RAIZ, env: AMBIENTE_DA_MAQUINA });
    const demo = demoFolders({ projectRoot: RAIZ, folders: configuradas });
    const pastas = [
        ['dados', configuradas.DATA_DIR], ['conteúdo', configuradas.CONTENT_DIR], ['cursos arquivados', configuradas.ARCHIVE_DIR],
        ['dados da demonstração', demo.dataDir], ['conteúdo da demonstração', demo.contentDir],
        ['cursos arquivados da demonstração', demo.archiveDir],
    ];
    // O backup da pasta pelo .bat vai para a pasta da 1a linha do backup_path.txt, quando ele
    // existe; as aspas em volta saem, como no backupStore.launcherPathSuggestion.
    try {
        const primeira = primeiraLinhaDoBackupPath(fs.readFileSync(path.join(RAIZ, 'backup_path.txt'), 'utf8'));
        if (primeira) pastas.push(['backup da pasta (backup_path.txt)', path.resolve(RAIZ, primeira.replace(/\\/g, path.sep))]);
    } catch (err) {
        if (err.code !== 'ENOENT') throw err;
    }
    const dentroDoClone = pastas.filter(([, pasta]) => dentro(path.resolve(pasta), RAIZ));
    dentroDoClone.forEach(([nome, pasta]) => {
        assert.notEqual(path.relative(RAIZ, path.resolve(pasta)), '', `A pasta de ${nome} é a própria pasta do programa (${pasta}): os dados iriam para o git.`);
    });
    const caminhos = dentroDoClone.flatMap(([, pasta]) => {
        const rel = caminhoGit(path.relative(RAIZ, path.resolve(pasta)));
        return [`${rel}/`, `${rel}/arquivo-novo.txt`];
    });
    t.diagnostic(`pastas desta máquina dentro do clone: ${caminhos.filter(c => c.endsWith('/')).join(', ') || 'nenhuma'}`);
    if (caminhos.length) {
        conferirIgnorados(caminhos, 'pasta de dados configurada dentro do clone com outro nome: deixe as pastas de dados fora da pasta do programa ou use os nomes padrão');
    }
});

// Conteúdo criado pelo professor na pasta de conteúdo padrão, com os nomes que o painel usa
// (adminContent.js: Apostila_<módulo>_<n>.md; a avaliação com o mesmo par; imagens em
// imagens/<curso>/cap<N>/), mais uma pasta nova qualquer. Os nomes não existem no índice.
function conteudoDoProfessor(pastaDeConteudo) {
    return [
        `${pastaDeConteudo}/Apostila_UNIDADENOVA_1.md`,
        `${pastaDeConteudo}/Avaliacao_UNIDADENOVA_1.md`,
        `${pastaDeConteudo}/imagens/cursonovo/cap1/foto-da-aula.png`,
        `${pastaDeConteudo}/imagens/fecop/cap1/imagem-nova.svg`,
        `${pastaDeConteudo}/pasta-nova/material.md`,
        `${pastaDeConteudo}/pasta-nova/`,
    ];
}

test('[UC-QUALIDADE-002] apostila, avaliação e imagem novas na pasta de conteúdo padrão ficam fora do git; os exemplos continuam versionados', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    assert.equal(padrao.CONTENT_DIR, 'content');

    const novos = conteudoDoProfessor(padrao.CONTENT_DIR);
    const r = git(['ls-files', '-z', '--', ...novos]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(String(r.stdout).split('\0').filter(Boolean), [], 'os nomes de conteúdo novo do teste não podem estar versionados');
    conferirIgnorados([...novos, `${padrao.CONTENT_DIR}/.gitignore`], 'regra /content para o conteúdo que o professor cria');

    // Os exemplos versionados continuam no índice (o git não aplica o .gitignore a eles) e
    // nenhuma negação '!' foi usada para isso (a conferência de negações vale para o arquivo todo).
    const exemplos = git(['ls-files', '-z', '--', `${padrao.CONTENT_DIR}/`]);
    assert.equal(exemplos.status, 0, exemplos.stderr);
    const versionados = String(exemplos.stdout).split('\0').filter(Boolean);
    ['content/Apostila_FECOP_1.md', 'content/Avaliacao_FECOP_1.md', 'content/imagens/.gitkeep'].forEach(caminho => {
        assert.ok(versionados.includes(caminho), `${caminho} é exemplo versionado e precisa continuar no índice`);
    });
    // Para o git, nenhum exemplo versionado está ignorado: o check-ignore com o índice não
    // devolve nenhum deles.
    const ignorados = git(['check-ignore', '-z', '--stdin'], { input: versionados.map(c => `${c}\0`).join('') });
    assert.ok(!ignorados.error && (ignorados.status === 0 || ignorados.status === 1), ignorados.stderr);
    assert.deepEqual(String(ignorados.stdout).split('\0').filter(Boolean), [], 'exemplo versionado de content/ passou a ser ignorado');
});

test('[UC-QUALIDADE-002] git add -A num clone com exemplos versionados não leva o conteúdo do professor e continua levando a mudança num exemplo', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const clone = cloneDeMentira('clone-conteudo-');
    // Exemplos versionados de propósito, como os de content/ no repositório.
    const exemplos = [`${padrao.CONTENT_DIR}/Apostila_EXEMPLO_1.md`, `${padrao.CONTENT_DIR}/imagens/exemplo/cap1/figura.svg`];
    exemplos.forEach(rel => clone.escrever(rel, 'exemplo\n'));
    clone.rodar('add', '.gitignore');
    clone.rodar('add', '-f', '--', ...exemplos);
    clone.rodar('commit', '-q', '-m', 'exemplos');

    // O professor cria e envia conteúdo pela tela; um .gitignore com '!*' dentro de content/
    // não traz nada de volta.
    conteudoDoProfessor(padrao.CONTENT_DIR).filter(rel => !rel.endsWith('/')).forEach(rel => {
        clone.escrever(rel, rel.includes('Avaliacao_') ? '## Gabarito\n1) b\n' : 'material da turma\n');
    });
    clone.escrever(`${padrao.CONTENT_DIR}/.gitignore`, GITIGNORE_QUE_LIBERA_TUDO);
    clone.rodar('add', '-A');
    const levados = clone.rodar('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean);
    assert.deepEqual(levados, [], `Um 'git add -A' levaria para o git o conteúdo criado pelo professor: ${levados.join(', ')}`);
    assert.equal(clone.rodar('status', '--porcelain', '-z'), '', 'o conteúdo do professor não aparece como arquivo novo no git status');

    // O exemplo versionado continua versionado: a mudança nele aparece e entra no git add -A.
    clone.escrever(exemplos[0], 'exemplo mudado\n');
    clone.rodar('add', '-A');
    const mudados = clone.rodar('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean);
    assert.deepEqual(mudados, [exemplos[0]]);
});

test('[UC-QUALIDADE-004] nenhum arquivo versionado novo dentro de pasta ignorada: a lista dos exemplos de content/ é fechada', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const fechada = [...VERSIONADOS_EM_PASTA_IGNORADA].sort();
    assert.ok(fechada.length > 0 && fechada.every(rel => rel.startsWith(`${padrao.CONTENT_DIR}/`)),
        'só os exemplos de content/ estão na lista; nas pastas de dados, nenhum arquivo é versionado');
    const atuais = versionadosEmPastaIgnorada();
    const novos = atuais.filter(rel => !fechada.includes(rel));
    assert.deepEqual(novos, [],
        `Arquivo versionado novo em pasta que o .gitignore tira do git: ${novos.join(', ')}. Numa atualização (git pull), o git troca sem aviso o arquivo da escola com o mesmo nome (a apostila que o professor criou, por exemplo). Tire do índice com "git rm --cached <arquivo>"; exemplo novo vai em outra pasta e o código o copia só quando o arquivo não existe. Não acrescente o nome em fixtures/versionados-em-pasta-ignorada.json.`);
    const tirados = fechada.filter(rel => !atuais.includes(rel));
    assert.deepEqual(tirados, [],
        `Exemplo versionado de content/ saiu do índice ou deixou de ser ignorado: ${tirados.join(', ')}. Numa atualização, o git apagaria o exemplo que a escola pode estar usando como material de turma (ou, sem a regra /content, o conteúdo do professor voltaria ao 'git add -A'); combine com o coordenador antes de tirar o nome de fixtures/versionados-em-pasta-ignorada.json.`);
});

test('[UC-QUALIDADE-004] atualização pelo git da versão instalada para esta e a seguinte mantém a apostila do professor; a conferência pega a versão que a trocaria', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const exemplo = `${padrao.CONTENT_DIR}/Apostila_EXEMPLO_1.md`;
    // O próximo nome que o painel dá no módulo do exemplo (adminContent.js: Apostila_<módulo>_<n>).
    const doProfessor = `${padrao.CONTENT_DIR}/Apostila_EXEMPLO_2.md`;
    const banco = `${padrao.DATA_DIR}/database.db`;

    // Repositório de origem na versão instalada: o exemplo versionado e um .gitignore sem as
    // regras do D0a (o de antes não tirava content/ do git).
    const origem = cloneDeMentira('origem-');
    origem.escrever('.gitignore', 'node_modules/\n');
    origem.escrever(exemplo, 'exemplo\n');
    origem.rodar('add', '-A');
    origem.rodar('commit', '-q', '-m', 'versão instalada');
    const professor = cloneDeMentira('pasta-do-professor-', { de: origem.dir });
    professor.escrever(doProfessor, 'apostila do professor\n');
    professor.escrever(banco, 'banco da escola\n');

    // Esta versão: o .gitignore do repositório e o exemplo revisto.
    origem.escrever('.gitignore', fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'));
    origem.escrever(exemplo, 'exemplo revisto\n');
    origem.rodar('add', '-A');
    origem.rodar('commit', '-q', '-m', 'esta versão');
    assert.deepEqual(versionadosEmPastaIgnorada(origem.dir), [exemplo], 'esta versão só tem versionado o exemplo que já existia');
    professor.rodar('pull', '-q', '--no-rebase');
    assert.equal(professor.ler(doProfessor), 'apostila do professor\n');
    assert.equal(professor.ler(banco), 'banco da escola\n');
    assert.equal(professor.ler(exemplo), 'exemplo revisto\n', 'o exemplo versionado continua sendo atualizado');
    assert.equal(professor.rodar('status', '--porcelain', '-z'), '', 'depois da atualização o conteúdo do professor e os dados ficam fora do git status');

    // Uma versão seguinte que trouxesse um exemplo novo com o mesmo nome: a conferência do
    // UC-QUALIDADE-004 acusa o arquivo novo...
    origem.escrever(doProfessor, 'exemplo novo\n');
    origem.rodar('add', '-f', '--', doProfessor);
    origem.rodar('commit', '-q', '-m', 'exemplo novo em content/');
    const novos = versionadosEmPastaIgnorada(origem.dir).filter(rel => rel !== exemplo);
    assert.deepEqual(novos, [doProfessor], 'a conferência acusa o exemplo novo dentro de content/');
    // ...porque a atualização trocaria a apostila do professor sem aviso (o git trata arquivo
    // ignorado como descartável).
    professor.rodar('pull', '-q', '--no-rebase');
    assert.equal(professor.ler(doProfessor), 'exemplo novo\n',
        'o git desta máquina não sobrescreveu o arquivo ignorado; a lista fechada continua valendo, ajuste só esta demonstração');
});
