'use strict';

// Dados da escola fora do git (fase 4, D0a; achado da thread "Permitir cursos online fora da
// sala", 06/12). O repositório do IClass é público e, na instalação pelo git, a pasta de
// dados fica dentro do clone: um 'git add -A' na pasta do professor publicaria o banco, os
// trabalhos dos alunos (data/entregas), os backups, os registros, data/runtime e a senha
// temporária do administrador (data/bootstrap-admin.txt). O .gitignore usa lista de
// permissão: /data/* e /data-demo/* ficam inteiros fora e só voltaria, com '!', o que
// estivesse em PERMITIDOS abaixo (hoje nada). A pasta de conteúdo padrão (content/) também fica
// dentro do clone: o que o professor cria ali (apostilas, avaliações com gabarito, imagens)
// fica fora do git por /content/*, e os exemplos já versionados continuam versionados.
// [UC-QUALIDADE-001] cada pasta e arquivo do runtimePaths (fora o próprio repositório e a
//   pasta de conteúdo, versionada de propósito), o bootstrap-admin.txt, os nomes que o código
//   grava na pasta de dados, as pastas da demonstração e uma pasta nova qualquer estão
//   ignorados pelo .gitignore do repositório, conferido com 'git check-ignore'; as únicas
//   negações do .gitignore são as de PERMITIDOS, e só esses arquivos estão versionados nas
//   pastas de dados; num clone de mentira com o .gitignore do repositório e todos esses
//   arquivos criados, 'git add -A' só leva o .gitignore e os PERMITIDOS.
// [UC-QUALIDADE-002] apostila, avaliação, imagem e pasta novas que o IClass cria na pasta de
//   conteúdo padrão (content/) ficam fora do git, conferido com 'git check-ignore'; os exemplos
//   versionados de content/ continuam no índice; num clone de mentira com exemplos versionados,
//   'git add -A' não leva nada do que o professor criou e continua levando a mudança num exemplo.
// Sem git (pasta copiada sem o .git) o teste é pulado, menos na integração contínua (CI), onde
// reprova.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');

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

// Arquivos das pastas de dados versionados de propósito (cada um também com '!' no
// .gitignore). Acrescentar aqui só arquivo de exemplo, nunca dado de escola nem de aluno.
// Vazia desde o D0a: o data/notas_simulacao.csv saiu do repositório (nenhum código o usava e
// ele trazia uma conta de teste).
const PERMITIDOS = [];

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
// qual padrão decide cada caminho. Devolve Map(caminho -> { fonte, linha, padrao }); padrão
// vazio quando nenhuma regra casa.
function regras(caminhos) {
    const r = git(['check-ignore', '--no-index', '--verbose', '--non-matching', '-z', '--stdin'], { input: caminhos.map(c => `${c}\0`).join('') });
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

function conferirIgnorados(caminhos, dica = 'lista de permissão em /data/* e /data-demo/*') {
    const mapa = regras(caminhos);
    const escapam = caminhos.filter(caminho => !ignoradoPeloRepositorio(mapa.get(caminho)))
        .map(caminho => `${caminho} (${descrever(mapa.get(caminho))})`);
    assert.deepEqual(escapam, [], `Estes caminhos de dados iriam para o git num 'git add -A':\n${escapam.join('\n')}\nAcerte o .gitignore (${dica}).`);
}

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
// dentro dela. As raízes da lista de permissão (data/ e data-demo/) não se ignoram inteiras
// (senão o '!' não teria efeito): valem os nomes dentro delas.
function amostras(caminho, { pasta, raizDaLista = false }) {
    if (!pasta) return [caminho];
    const lista = [`${caminho}/arquivo-novo.txt`, `${caminho}/pasta-nova-de-dados/trabalho.pdf`];
    if (!raizDaLista) lista.unshift(`${caminho}/`);
    return lista;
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
    const caminhos = doRuntime.flatMap(item => amostras(item.caminho, {
        pasta: item.pasta,
        raizDaLista: item.chave === 'DATA_DIR',
    }));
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
        caminhos.push(...amostras(raizDeDados, { pasta: true, raizDaLista: true }));
        nomes.forEach(nome => {
            caminhos.push(`${raizDeDados}/${nome}`, `${raizDeDados}/${nome}/`, `${raizDeDados}/${nome}/exemplo.txt`);
        });
    });
    [demo.conteudo, demo.arquivados].forEach(pasta => caminhos.push(...amostras(pasta, { pasta: true })));
    conferirIgnorados(caminhos);
});

test('[UC-QUALIDADE-001] só os arquivos de PERMITIDOS voltam para o git nas pastas de dados', t => {
    if (!precisaDeGit(t)) return;
    const texto = fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8');
    const linhas = texto.split(/\r?\n/).map(linha => linha.trim());
    ['/data/*', '/data-demo/*'].forEach(regra => {
        assert.ok(linhas.includes(regra), `o .gitignore precisa da regra ${regra} (lista de permissão)`);
    });

    // Toda negação do .gitignore é de um arquivo de PERMITIDOS: '!*.csv' ou '!data/x' trariam
    // de volta dados da escola.
    const negacoes = linhas.filter(linha => linha.startsWith('!')).sort();
    assert.deepEqual(negacoes, PERMITIDOS.map(caminho => `!/${caminho}`).sort(),
        'Negação nova no .gitignore: liberar arquivo nas pastas de dados só de propósito, em PERMITIDOS deste teste.');

    // Cada permitido é decidido pela própria negação (não está ignorado) e está versionado.
    const mapa = regras(PERMITIDOS);
    PERMITIDOS.forEach(caminho => {
        const regra = mapa.get(caminho);
        assert.ok(regra && regra.fonte === '.gitignore' && regra.padrao === `!/${caminho}`, `${caminho}: ${descrever(regra)}`);
    });

    // Nada além dos permitidos está versionado nas pastas de dados (um 'git add -f' aparece aqui).
    const padrao = pastasPadrao();
    const pastas = [padrao.DATA_DIR, padrao.ARCHIVE_DIR, 'data-demo', 'content-demo', 'cursos_arquivados-demo', 'backups'];
    const r = git(['ls-files', '-z', '--', ...pastas.map(pasta => `${pasta}/`)]);
    assert.equal(r.status, 0, r.stderr);
    const versionados = String(r.stdout).split('\0').filter(Boolean).sort();
    assert.deepEqual(versionados, [...PERMITIDOS].sort(),
        'Há arquivo versionado nas pastas de dados fora de PERMITIDOS: tire do índice com "git rm --cached <arquivo>" (o arquivo continua no disco).');
});

test('[UC-QUALIDADE-001] git add -A num clone com todos os dados do IClass só leva o .gitignore e os PERMITIDOS', t => {
    if (!precisaDeGit(t)) return;
    const padrao = pastasPadrao();
    const demo = pastasDaDemonstracao(padrao);
    const arquivos = new Set(PERMITIDOS);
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

    const clone = fs.mkdtempSync(path.join(tempRoot, 'clone-'));
    fs.copyFileSync(path.join(RAIZ, '.gitignore'), path.join(clone, '.gitignore'));
    arquivos.forEach(rel => {
        const completo = path.join(clone, ...rel.split('/'));
        fs.mkdirSync(path.dirname(completo), { recursive: true });
        fs.writeFileSync(completo, 'dado de teste\n');
    });
    // A exclusão global da máquina fica de fora: vale só o .gitignore do repositório.
    const semGlobal = ['-c', `core.excludesFile=${path.join(tempRoot, 'sem-exclusao-global')}`, '-c', 'core.autocrlf=false'];
    const rodarNoClone = (...args) => {
        const r = spawnSync('git', ['-C', clone, ...semGlobal, ...args], { encoding: 'utf8', windowsHide: true });
        assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.error ? r.error.message : r.stderr}`);
        return r.stdout;
    };
    rodarNoClone('init', '-q');
    rodarNoClone('add', '-A');
    const levados = rodarNoClone('ls-files', '-z').split('\0').filter(Boolean).sort();
    assert.deepEqual(levados, ['.gitignore', ...PERMITIDOS].sort(),
        `Um 'git add -A' levaria dados da escola para o git (${arquivos.size} arquivos criados).`);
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
    conferirIgnorados(novos, 'regra /content/* para o conteúdo que o professor cria');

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
    const clone = fs.mkdtempSync(path.join(tempRoot, 'clone-conteudo-'));
    const semGlobal = ['-c', `core.excludesFile=${path.join(tempRoot, 'sem-exclusao-global')}`, '-c', 'core.autocrlf=false',
        '-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.invalid', '-c', 'commit.gpgsign=false'];
    const rodarNoClone = (...args) => {
        const r = spawnSync('git', ['-C', clone, ...semGlobal, ...args], { encoding: 'utf8', windowsHide: true });
        assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.error ? r.error.message : r.stderr}`);
        return r.stdout;
    };
    const escrever = (rel, texto) => {
        const completo = path.join(clone, ...rel.split('/'));
        fs.mkdirSync(path.dirname(completo), { recursive: true });
        fs.writeFileSync(completo, texto);
    };
    fs.copyFileSync(path.join(RAIZ, '.gitignore'), path.join(clone, '.gitignore'));
    rodarNoClone('init', '-q');
    // Exemplos versionados de propósito, como os de content/ no repositório.
    const exemplos = [`${padrao.CONTENT_DIR}/Apostila_EXEMPLO_1.md`, `${padrao.CONTENT_DIR}/imagens/exemplo/cap1/figura.svg`];
    exemplos.forEach(rel => escrever(rel, 'exemplo\n'));
    rodarNoClone('add', '.gitignore');
    rodarNoClone('add', '-f', '--', ...exemplos);
    rodarNoClone('commit', '-q', '-m', 'exemplos');

    // O professor cria e envia conteúdo pela tela.
    conteudoDoProfessor(padrao.CONTENT_DIR).filter(rel => !rel.endsWith('/')).forEach(rel => {
        escrever(rel, rel.includes('Avaliacao_') ? '## Gabarito\n1) b\n' : 'material da turma\n');
    });
    rodarNoClone('add', '-A');
    const levados = rodarNoClone('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean);
    assert.deepEqual(levados, [], `Um 'git add -A' levaria para o git o conteúdo criado pelo professor: ${levados.join(', ')}`);
    assert.equal(rodarNoClone('status', '--porcelain', '-z'), '', 'o conteúdo do professor não aparece como arquivo novo no git status');

    // O exemplo versionado continua versionado: a mudança nele aparece e entra no git add -A.
    escrever(exemplos[0], 'exemplo mudado\n');
    rodarNoClone('add', '-A');
    const mudados = rodarNoClone('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean);
    assert.deepEqual(mudados, [exemplos[0]]);
});
