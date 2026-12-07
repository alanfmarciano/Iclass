// atualizar.sh do servidor alugado (fase 4, trilha N, N8a), na simulação: backup antes
// (backup-cli criar --dados da versão atual, com o IClass parado), troca pelo
// versao-atual.txt, volta sozinha quando o /api/health da versão nova não responde (o backup
// restaurado pela versão de antes, com os scripts e as unidades de antes), recusa com prova
// em andamento, versão igual ou mais antiga, backup que falhou, scripts incompletos no pacote
// (antes de desligar) e atualização em paralelo; uma falha no meio da troca põe tudo de volta
// e liga o IClass; guarda só a versão atual e a anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const PULAR = NO_WINDOWS;
// A forma do token de verdade (serverLifecycle.js): 64 algarismos hexadecimais.
const TOKEN = 'ab12'.repeat(16);

const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

// Servidor simulado com o IClass 3.2.0 instalado e o token da rota de controle gravado.
async function servidorInstalado() {
    // O unzip é dependência do instalar.sh no servidor (apt): sem ele, o teste falha (não pula).
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const pacotes = path.join(s.topo, 'pacotes');
    const zip = await sim.criarPacote(pacotes, '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const runtime = path.join(s.raiz, 'var/lib/iclass/app/dados/runtime');
    fs.mkdirSync(runtime, { recursive: true });
    fs.writeFileSync(path.join(runtime, 'control.token'), `${TOKEN}\n`);
    s.limparLog();
    const programa = path.join(s.raiz, 'opt/iclass/programa');
    return {
        s,
        programa,
        runtime,
        scripts: path.join(s.raiz, 'opt/iclass/scripts'),
        unidade: nome => path.join(s.raiz, 'etc/systemd/system', nome),
        pacote: (versao, opcoes) => sim.criarPacote(pacotes, versao, opcoes),
        versao: () => ler(path.join(programa, 'versao-atual.txt')).trim(),
        versoes: () => fs.readdirSync(programa).filter(nome => /^\d/.test(nome) && nome !== 'versao-atual.txt').sort(),
        ativo: () => fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')),
    };
}

// Posição da primeira linha do registro que casa (ou -1).
const posicao = (log, padrao) => log.findIndex(linha => padrao.test(linha));

// O usuário iclass consegue ligar o IClass: o systemd roda o iclass-iniciar.sh como ele, e ele
// não é dono nem do grupo de nada em /opt/iclass (tudo root:root). Então o que o
// iclass-iniciar.sh lê e roda precisa estar aberto para "outros" (os bits o+r / o+x), com
// qualquer umask do root. Conferido pelos bits (vale com o teste rodando como root ou não) e
// rodando o próprio iclass-iniciar.sh, que precisa ligar o node da versão do ponteiro.
function conferirQueOIclassLiga(srv, versao) {
    const { s, programa } = srv;
    const aberto = (caminho, bits) => {
        const modo = fs.statSync(caminho).mode & 0o777;
        assert.equal(modo & bits, bits, `${caminho} está ${modo.toString(8)}: o usuário iclass não consegue ${bits & 0o001 ? 'entrar/rodar' : 'ler'}`);
    };
    [path.join(s.raiz, 'opt/iclass'), programa, srv.scripts, path.join(programa, versao), path.join(programa, versao, 'node'), path.join(programa, versao, 'backend')].forEach(pasta => aberto(pasta, 0o005));
    aberto(path.join(programa, 'versao-atual.txt'), 0o004);
    aberto(path.join(srv.scripts, 'iclass-iniciar.sh'), 0o005);
    aberto(path.join(programa, versao, 'node/node'), 0o005);
    aberto(path.join(programa, versao, 'backend/supervisor.js'), 0o004);
    const r = spawnSync('bash', [path.join(srv.scripts, 'iclass-iniciar.sh')], {
        env: { PATH: process.env.PATH, ICLASS_PROGRAMA_DIR: programa, ICLASS_SIM_LOG: s.registro },
        encoding: 'utf8',
    });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.ok(s.log().includes(`node[${versao}] ${path.join(programa, versao, 'backend/supervisor.js')} | dados= test_mode=ausente`), s.log().join('\n'));
}

test('[UC-SERVIDOR-051] atualizar.sh: backup antes pela versão atual, troca a versão, atualiza os scripts e guarda só a atual e a anterior', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        // Cópias instaladas diferentes das do pacote novo (que traz scripts/servidor).
        fs.appendFileSync(path.join(s.raiz, 'opt/iclass/scripts/LEIAME.md'), '\nantigo\n');
        fs.appendFileSync(path.join(s.raiz, 'etc/systemd/system/iclass-backup-drive.timer'), '\n# antigo\n');
        const zip = await srv.pacote('3.3.0', { scriptsServidor: true });
        const r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Atualizando o IClass de 3\.2\.0 para 3\.3\.0\./);
        assert.match(r.saida, /O IClass está na versão 3\.3\.0\./);
        assert.match(r.saida, /Scripts do servidor atualizados\./);
        assert.match(r.saida, /Unidades do systemd atualizadas\./);
        assert.equal(srv.versao(), '3.3.0');
        assert.equal(ler(path.join(srv.programa, 'versao-anterior.txt')), '3.2.0\n');
        assert.equal(ler(path.join(s.raiz, 'opt/iclass/scripts/LEIAME.md')), ler(path.join(sim.PASTA_SCRIPTS, 'LEIAME.md')));
        assert.equal(ler(path.join(s.raiz, 'etc/systemd/system/iclass-backup-drive.timer')), ler(path.join(sim.PASTA_SCRIPTS, 'iclass-backup-drive.timer')));
        // A troca dos scripts é de pasta inteira e não deixa sobras; a trava fica em
        // /run/iclass-admin (só do root), e a saída também em /var/log/iclass/atualizar.log.
        ['scripts.novos', 'scripts.anterior', 'unidades.anterior', 'scripts.falhou'].forEach(nome => {
            assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass', nome)), false, nome);
        });
        assert.ok(fs.existsSync(path.join(s.raiz, 'run/iclass-admin/atualizar.lock')));
        assert.match(ler(path.join(s.raiz, 'var/log/iclass/atualizar.log')), /=== \d{4}-\d\d-\d\dT[\d:]+Z: atualizar\n[^]*O IClass está na versão 3\.3\.0\./);
        assert.equal(fs.existsSync(path.join(srv.programa, '.atualizando')), false);

        // O registro: a rota de controle (token num arquivo, nunca no comando), IClass
        // parado, backup pela backup-cli da 3.2.0 sem TEST_MODE, e só depois a troca.
        const log = s.log();
        const backups = path.join(s.raiz, 'var/lib/iclass/app/dados/backups');
        const controle = posicao(log, /^curl -sS --max-time 5 -H @\S+ http:\/\/127\.0\.0\.1:3000\/api\/system\/control\/status$/);
        const parou = log.indexOf('systemctl stop iclass.service');
        const backup = log.indexOf(`node[3.2.0] ${path.join(srv.programa, '3.2.0/backend/scripts/backup-cli.js')} criar --dados --destino ${backups} | dados=${path.join(s.raiz, 'var/lib/iclass/app/dados')} test_mode=ausente`);
        const ligou = log.indexOf('systemctl start iclass.service');
        assert.ok(controle >= 0 && controle < parou && parou < backup && backup < ligou, log.join('\n'));
        // Os passos do Node rodam com o HOME numa pasta que não existe (nada plantado em
        // ~/.node_modules pelo IClass invadido é carregado pelo Node).
        const homes = ler(path.join(s.estado, 'node-home')).trim().split('\n');
        assert.ok(homes.length > 0);
        assert.deepEqual([...new Set(homes)], ['/nonexistent']);
        // O token é lido como o usuário iclass (a pasta de dados é dele), não pelo root.
        assert.ok(log.includes(`runuser -u iclass -- cat -- ${path.join(srv.runtime, 'control.token')}`), log.join('\n'));
        assert.deepEqual(ler(path.join(s.estado, 'cabecalhos-controle')).trim().split('\n'), [`x-iclass-control: ${TOKEN}`]);
        assert.ok(log.includes('systemctl daemon-reload'));
        // A pasta dos backups fica na pasta de dados (do IClass): criada como ele.
        assert.ok(log.includes(`runuser -u iclass -- mkdir -p -- ${backups}`), log.join('\n'));
        assert.equal(log.some(linha => linha.includes(TOKEN)), false, 'o token não aparece em linha de comando');
        assert.equal(r.tudo.includes(TOKEN), false);
        const registro = Object.fromEntries(ler(path.join(srv.programa, 'ultima-atualizacao.txt')).trim().split('\n').map(linha => linha.split('=')));
        assert.equal(registro.de, '3.2.0');
        assert.equal(registro.para, '3.3.0');
        assert.match(registro.em, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        assert.equal(path.dirname(registro.backup), backups);
        assert.match(path.basename(registro.backup), /^manual_dados_.+\.zip$/);
        assert.ok(fs.existsSync(registro.backup));
        assert.match(r.saida, new RegExp(`O backup de antes da atualização ficou em ${registro.backup.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`));
        assert.deepEqual(srv.versoes(), ['3.2.0', '3.3.0']);

        // A próxima: a 3.2.0 sai (o programa; os dados ficam), a 3.3.0 vira a anterior.
        const zip2 = await srv.pacote('3.4.0');
        const r2 = s.rodar('atualizar.sh', ['--pacote', zip2]);
        assert.equal(r2.codigo, 0, r2.tudo);
        assert.match(r2.saida, /Versão 3\.2\.0 apagada/);
        assert.deepEqual(srv.versoes(), ['3.3.0', '3.4.0']);
        assert.equal(ler(path.join(srv.programa, 'versao-anterior.txt')), '3.3.0\n');
        assert.equal(fs.readdirSync(backups).filter(nome => nome.endsWith('.zip')).length, 2);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh volta sozinho quando a versão nova não responde: versão, scripts, unidades e dados de antes', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        // Os scripts e as unidades de agora diferentes dos do pacote novo: voltam como estavam.
        fs.appendFileSync(path.join(srv.scripts, 'LEIAME.md'), '\nantigo\n');
        fs.appendFileSync(srv.unidade('iclass-backup-drive.timer'), '\n# antigo\n');
        const leiameAntes = ler(path.join(srv.scripts, 'LEIAME.md'));
        const timerAntes = ler(srv.unidade('iclass-backup-drive.timer'));
        const zip = await srv.pacote('3.3.0', { scriptsServidor: true });
        const r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_VERSOES_QUEBRADAS: '3.3.0' } });
        assert.equal(r.codigo, 3, r.tudo);
        assert.match(r.saida, /a versão 3\.3\.0 não respondeu/);
        assert.match(r.saida, /O IClass voltou para a versão 3\.2\.0, com os dados de antes da atualização\./);
        assert.match(r.saida, /quarentena \(nada foi apagado\)/);
        assert.equal(srv.versao(), '3.2.0');
        assert.equal(fs.existsSync(path.join(srv.programa, 'versao-anterior.txt')), false);
        assert.ok(srv.ativo());
        // O ponteiro que a volta gravou (com a umask 0027 do script) fica legível pelo iclass:
        // 0640 root:root deixaria o IClass sem ligar depois da volta.
        assert.equal((fs.statSync(path.join(srv.programa, 'versao-atual.txt')).mode & 0o777).toString(8), '644');
        conferirQueOIclassLiga(srv, '3.2.0');
        assert.equal(ler(path.join(srv.scripts, 'LEIAME.md')), leiameAntes);
        assert.equal(ler(srv.unidade('iclass-backup-drive.timer')), timerAntes);
        ['scripts.novos', 'scripts.anterior', 'unidades.anterior', 'scripts.falhou'].forEach(nome => {
            assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass', nome)), false, nome);
        });
        const log = s.log();
        const { backup } = Object.fromEntries(ler(path.join(srv.programa, 'ultima-atualizacao.txt')).trim().split('\n').map(linha => linha.split('=')));
        // A volta: parar, restaurar o backup com a backup-cli da versão de antes, ligar.
        const ligouNova = log.indexOf('systemctl start iclass.service');
        const parou = log.indexOf('systemctl stop iclass.service', ligouNova);
        const restaurou = log.indexOf(`node[3.2.0] ${path.join(srv.programa, '3.2.0/backend/scripts/backup-cli.js')} restaurar ${backup} --sim | dados=${path.join(s.raiz, 'var/lib/iclass/app/dados')} test_mode=ausente`);
        const ligouAntiga = log.indexOf('systemctl start iclass.service', restaurou);
        assert.ok(ligouNova >= 0 && ligouNova < parou && parou < restaurou && restaurou < ligouAntiga, log.join('\n'));
        // Depois de quedas seguidas o systemd recusaria ligar: a contagem é limpa antes.
        assert.equal(log[ligouAntiga - 1], 'systemctl reset-failed iclass.service');
        assert.equal(log.some(linha => /^node\[3\.3\.0\] .*backup-cli/.test(linha)), false, 'a versão nova não mexe nos dados pela backup-cli');
        // A pasta da versão que falhou fica até a próxima atualização que der certo.
        assert.deepEqual(srv.versoes(), ['3.2.0', '3.3.0']);
        const zip2 = await srv.pacote('3.3.1');
        assert.equal(s.rodar('atualizar.sh', ['--pacote', zip2]).codigo, 0);
        assert.deepEqual(srv.versoes(), ['3.2.0', '3.3.1']);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: quando nem a versão de antes responde, sai com 4 e diz onde está o backup', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const zip = await srv.pacote('3.3.0');
        const r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_VERSOES_QUEBRADAS: '3.2.0 3.3.0' } });
        assert.equal(r.codigo, 4, r.tudo);
        assert.match(r.erro, /A versão nova \(3\.3\.0\) não respondeu e a de antes \(3\.2\.0\) também não\. O backup de antes da atualização está em \S+manual_dados_\S+\.zip/);
        assert.equal(srv.versao(), '3.2.0');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh recusa com prova em andamento (o token vai no cabeçalho) e passa com --mesmo-com-prova', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const zip = await srv.pacote('3.3.0');
        const r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_PROVAS: '2', SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Há 2 prova\(s\) em andamento agora\..*--mesmo-com-prova\. Nada mudou\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.deepEqual(srv.versoes(), ['3.2.0']);
        assert.equal(s.log().some(linha => /^systemctl stop/.test(linha)), false);
        // Token errado: a rota não diz quantas provas; segue com o aviso.
        s.limparLog();
        const semSaber = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_PROVAS: '2', SIM_TOKEN: 'outro' } });
        assert.equal(semSaber.codigo, 0, semSaber.tudo);
        assert.match(semSaber.saida, /não deu para saber se há prova em andamento/);
        const zip2 = await srv.pacote('3.4.0');
        const mesmoAssim = s.rodar('atualizar.sh', ['--pacote', zip2, '--mesmo-com-prova'], { env: { SIM_PROVAS: '2', SIM_TOKEN: TOKEN } });
        assert.equal(mesmoAssim.codigo, 0, mesmoAssim.tudo);
        assert.equal(srv.versao(), '3.4.0');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: mesma versão não faz nada, mais antiga é recusada, sem instalação manda para o instalar.sh', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const mesma = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.2.0')]);
        assert.equal(mesma.codigo, 0);
        assert.match(mesma.saida, /O IClass já está na versão 3\.2\.0\. Nada a fazer\./);
        const antiga = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.1.9')]);
        assert.equal(antiga.codigo, 1);
        assert.match(antiga.erro, /mais antiga que a instalada \(3\.2\.0\)/);
        // A versão de teste (3.3.0-teste) vem antes da 3.3.0 (SemVer).
        assert.equal(s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0')]).codigo, 0);
        const teste = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0-teste.1')]);
        assert.equal(teste.codigo, 1);
        assert.match(teste.erro, /mais antiga/);
        assert.equal(srv.versao(), '3.3.0');
        assert.equal(s.log().filter(linha => linha === 'systemctl stop iclass.service').length, 1);
        fs.rmSync(path.join(srv.programa, 'versao-atual.txt'));
        const semInstalar = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.4.0')]);
        assert.equal(semInstalar.codigo, 1);
        assert.match(semInstalar.erro, /Para a primeira instalação, use o instalar\.sh/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: backup que falhou não troca nada e liga o IClass de novo', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        fs.writeFileSync(path.join(s.estado, 'falhar-backup'), '');
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0')]);
        assert.equal(r.codigo, 1);
        assert.match(r.tudo, /Banco de dados não encontrado\./);
        assert.match(r.erro, /O backup antes de atualizar falhou, então nada foi atualizado: o IClass continua na versão 3\.2\.0 \(ligado de novo\)\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.equal(fs.existsSync(path.join(srv.programa, 'versao-anterior.txt')), false);
        assert.equal(fs.existsSync(path.join(srv.programa, 'ultima-atualizacao.txt')), false);
        const log = s.log();
        assert.ok(log.indexOf('systemctl stop iclass.service') < log.indexOf('systemctl start iclass.service'));
        assert.ok(srv.ativo());
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: uma atualização por vez', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    // A trava fica em /run/iclass-admin (só do root; some quando o servidor reinicia).
    fs.mkdirSync(path.join(s.raiz, 'run/iclass-admin'), { recursive: true });
    const trava = spawn('bash', ['-c', 'exec 9> "$1"; flock 9; echo pronto; exec sleep 60', 'trava', path.join(s.raiz, 'run/iclass-admin/atualizar.lock')]);
    try {
        await new Promise((resolve, reject) => {
            trava.stdout.on('data', dados => { if (String(dados).includes('pronto')) resolve(); });
            trava.on('error', reject);
        });
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0')]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Já há uma instalação, atualização ou restauração do IClass rodando neste servidor/);
        assert.equal(srv.versao(), '3.2.0');
        assert.equal(s.log().some(linha => /^systemctl stop/.test(linha)), false);
    } finally {
        trava.kill();
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: pacote com os scripts do servidor incompletos é recusado antes de desligar o IClass', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const leiameAntes = ler(path.join(srv.scripts, 'LEIAME.md'));
        const zip = await srv.pacote('3.3.0', { scriptsServidor: true, semArquivos: ['scripts/servidor/backup-drive.sh'] });
        const r = s.rodar('atualizar.sh', ['--pacote', zip]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /O pacote 3\.3\.0 veio com os scripts do servidor incompletos \(falta backup-drive\.sh\)\. Nada mudou: o IClass continua na versão 3\.2\.0, ligado\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.deepEqual(srv.versoes(), ['3.2.0']);
        assert.ok(srv.ativo());
        assert.equal(s.log().some(linha => /^systemctl (stop|daemon-reload)/.test(linha)), false, s.log().join('\n'));
        assert.equal(ler(path.join(srv.scripts, 'LEIAME.md')), leiameAntes);
        assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass/scripts.novos')), false);
        // Sem o comum.sh, também.
        const semComum = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.1', { scriptsServidor: true, semArquivos: ['scripts/servidor/comum.sh'] })]);
        assert.equal(semComum.codigo, 1, semComum.tudo);
        assert.match(semComum.erro, /incompletos \(falta o comum\.sh\)/);
        assert.equal(srv.versao(), '3.2.0');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh usa a lista de arquivos do comum.sh NOVO: um arquivo renomeado na versão nova passa', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const comum = ler(path.join(sim.PASTA_SCRIPTS, 'comum.sh'));
        const comumNovo = comum.replace(/(ICLASS_ARQUIVOS_MODELOS=\([^)]*)\bLEIAME\.md\b/, '$1LEIA-ME.md');
        assert.notEqual(comumNovo, comum);
        const zip = await srv.pacote('3.3.0', {
            scriptsServidor: true,
            extra: { 'scripts/servidor/comum.sh': comumNovo, 'scripts/servidor/LEIA-ME.md': '# Leia-me novo\n' },
            semArquivos: ['scripts/servidor/LEIAME.md'],
        });
        const r = s.rodar('atualizar.sh', ['--pacote', zip]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(srv.versao(), '3.3.0');
        assert.equal(ler(path.join(srv.scripts, 'LEIA-ME.md')), '# Leia-me novo\n');
        // A pasta é trocada inteira: o arquivo que saiu da lista não fica para trás.
        assert.equal(fs.existsSync(path.join(srv.scripts, 'LEIAME.md')), false);
        assert.equal(ler(path.join(srv.scripts, 'comum.sh')), comumNovo);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: falha no meio da troca (daemon-reload) põe versão, scripts e unidades de antes de volta e liga o IClass', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        fs.appendFileSync(path.join(srv.scripts, 'LEIAME.md'), '\nantigo\n');
        fs.appendFileSync(srv.unidade('iclass-backup-drive.timer'), '\n# antigo\n');
        const leiameAntes = ler(path.join(srv.scripts, 'LEIAME.md'));
        const timerAntes = ler(srv.unidade('iclass-backup-drive.timer'));
        fs.writeFileSync(path.join(s.estado, 'falhar-daemon-reload'), '');
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0', { scriptsServidor: true })]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Failed to reload daemon/);
        assert.match(r.erro, /A versão, os scripts e as unidades de antes voltaram, e o IClass foi ligado de novo na versão 3\.2\.0, com os mesmos dados/);
        assert.equal(srv.versao(), '3.2.0');
        assert.equal(fs.existsSync(path.join(srv.programa, 'versao-anterior.txt')), false);
        assert.equal(ler(path.join(srv.scripts, 'LEIAME.md')), leiameAntes);
        assert.equal(ler(srv.unidade('iclass-backup-drive.timer')), timerAntes);
        ['scripts.novos', 'scripts.anterior', 'unidades.anterior', 'scripts.falhou'].forEach(nome => {
            assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass', nome)), false, nome);
        });
        assert.ok(srv.ativo());
        const log = s.log();
        // A versão nova nem ligou: os dados não são restaurados (não foram mexidos).
        assert.equal(log.some(linha => / restaurar /.test(linha)), false, log.join('\n'));
        assert.equal(log.filter(linha => linha === 'systemctl daemon-reload').length, 2);
        assert.ok(log.lastIndexOf('systemctl daemon-reload') < log.lastIndexOf('systemctl start iclass.service'));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: token de controle que é um link ou fora da forma não é lido nem mandado', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const tokenArquivo = path.join(srv.runtime, 'control.token');
        // Um link plantado na pasta de dados (do IClass) apontando para um arquivo do root.
        const segredo = path.join(s.topo, 'segredo-do-root');
        fs.writeFileSync(segredo, `${TOKEN}\n`);
        fs.rmSync(tokenArquivo);
        fs.symlinkSync(segredo, tokenArquivo);
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0')], { env: { SIM_PROVAS: '2', SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /não deu para saber se há prova em andamento/);
        assert.equal(s.log().some(linha => linha.includes('control.token') || linha.includes('segredo-do-root')), false, s.log().join('\n'));
        assert.equal(fs.existsSync(path.join(s.estado, 'cabecalhos-controle')), false, 'nada foi mandado para a rota de controle');
        // Conteúdo fora da forma do token (64 hexadecimais): não vai para o cabeçalho.
        fs.rmSync(tokenArquivo);
        fs.writeFileSync(tokenArquivo, 'token-de-controle-do-teste\n');
        const r2 = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.4.0')], { env: { SIM_PROVAS: '2', SIM_TOKEN: 'token-de-controle-do-teste' } });
        assert.equal(r2.codigo, 0, r2.tudo);
        assert.match(r2.saida, /não deu para saber se há prova em andamento/);
        assert.equal(fs.existsSync(path.join(s.estado, 'cabecalhos-controle')), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: falha depois de desligar e antes de trocar (pasta dos backups é um link quebrado) liga o IClass de novo', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const backups = path.join(s.raiz, 'var/lib/iclass/app/dados/backups');
        fs.symlinkSync(path.join(s.topo, 'nao-existe'), backups);
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0', { scriptsServidor: true })]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /a atualização parou antes de trocar a versão \(mensagem acima\)\. Nada foi atualizado: o IClass continua na versão 3\.2\.0 e foi ligado de novo\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.ok(srv.ativo());
        assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass/scripts.novos')), false);
        assert.equal(fs.existsSync(path.join(s.topo, 'nao-existe')), false, 'o root não segue o link');
        const log = s.log();
        assert.ok(log.indexOf('systemctl stop iclass.service') >= 0 && log.indexOf('systemctl stop iclass.service') < log.indexOf('systemctl start iclass.service'), log.join('\n'));
        assert.equal(log.some(linha => /backup-cli/.test(linha)), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: a conexão do SSH que cai (SIGHUP no grupo) não para nada: a atualização termina (ou volta sozinha) e a saída fica em /var/log/iclass', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const registro = path.join(s.raiz, 'var/log/iclass/atualizar.log');
        // 1. SIGHUP enquanto o IClass está parando (o systemctl stop demora 1 s): continua e
        // atualiza.
        fs.writeFileSync(path.join(s.estado, 'demora-stop'), '1');
        const r = await s.rodarEInterromper('atualizar.sh', ['--pacote', await srv.pacote('3.3.0', { scriptsServidor: true })], {
            env: { SIM_TOKEN: TOKEN },
            quando: /^systemctl-stop-esperando$/,
            sinal: 'SIGHUP',
        });
        assert.equal(r.mandou, true);
        assert.equal(r.codigo, 0, `${r.sinal} ${r.tudo}`);
        assert.match(r.saida, /O IClass está na versão 3\.3\.0\./);
        assert.equal(srv.versao(), '3.3.0');
        assert.ok(srv.ativo(), 'o IClass ficou ligado');
        assert.match(ler(registro), /O IClass está na versão 3\.3\.0\./, 'a saída também fica no registro');
        assert.equal((fs.statSync(path.dirname(registro)).mode & 0o777).toString(8), '750');
        fs.rmSync(path.join(s.estado, 'demora-stop'));

        // 2. SIGHUP enquanto espera a versão nova (que não responde): a volta acontece.
        s.limparLog();
        const quebrada = await s.rodarEInterromper('atualizar.sh', ['--pacote', await srv.pacote('3.4.0')], {
            env: { SIM_VERSOES_QUEBRADAS: '3.4.0', ICLASS_SAUDE_LIMITE: '3' },
            quando: /^systemctl start iclass\.service$/,
            sinal: 'SIGHUP',
            esperarDepois: 300,
        });
        assert.equal(quebrada.mandou, true);
        assert.equal(quebrada.codigo, 3, `${quebrada.sinal} ${quebrada.tudo}`);
        assert.match(quebrada.saida, /O IClass voltou para a versão 3\.3\.0, com os dados de antes da atualização\./);
        assert.equal(srv.versao(), '3.3.0');
        assert.ok(srv.ativo());
        assert.ok(s.log().some(linha => / restaurar \S+manual_dados_\S+\.zip --sim /.test(linha)), s.log().join('\n'));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: Ctrl+C (SIGINT no grupo) no meio põe tudo de volta, conforme a fase: parado liga de novo; esperando a versão nova, volta para a de antes', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        // 1. Ctrl+C enquanto o IClass para: nada é trocado e ele é ligado de novo.
        fs.writeFileSync(path.join(s.estado, 'demora-stop'), '1');
        const r = await s.rodarEInterromper('atualizar.sh', ['--pacote', await srv.pacote('3.3.0', { scriptsServidor: true })], {
            quando: /^systemctl-stop-esperando$/,
            sinal: 'SIGINT',
        });
        assert.equal(r.mandou, true);
        assert.equal(r.codigo, 1, `${r.sinal} ${r.tudo}`);
        assert.match(r.erro, /a atualização foi interrompida \(Ctrl\+C\) antes de trocar a versão\. Nada foi atualizado: o IClass continua na versão 3\.2\.0 e foi ligado de novo\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.ok(srv.ativo());
        assert.equal(fs.existsSync(path.join(s.raiz, 'opt/iclass/scripts.novos')), false);
        fs.rmSync(path.join(s.estado, 'demora-stop'));

        // 2. Ctrl+C enquanto espera a versão nova responder: volta para a de antes, com o
        // backup de antes restaurado, e a volta não é interrompida.
        s.limparLog();
        const espera = await s.rodarEInterromper('atualizar.sh', ['--pacote', await srv.pacote('3.3.1')], {
            env: { SIM_VERSOES_QUEBRADAS: '3.3.1', ICLASS_SAUDE_LIMITE: '60' },
            quando: /^systemctl start iclass\.service$/,
            sinal: 'SIGINT',
            esperarDepois: 300,
        });
        assert.equal(espera.mandou, true);
        assert.equal(espera.codigo, 3, `${espera.sinal} ${espera.tudo}`);
        assert.match(espera.saida, /O IClass voltou para a versão 3\.2\.0, com os dados de antes da atualização\./);
        assert.equal(srv.versao(), '3.2.0');
        assert.ok(srv.ativo());
        conferirQueOIclassLiga(srv, '3.2.0');
        const log = s.log();
        assert.ok(log.some(linha => /^node\[3\.2\.0\] \S+backup-cli\.js restaurar \S+ --sim /.test(linha)), log.join('\n'));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh: a trava fica numa pasta só do root (um arquivo de trava em /run/lock, que qualquer usuário cria, não impede nada)', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    // Outro usuário criou e segura a trava antiga, na pasta aberta a todos.
    fs.mkdirSync(path.join(s.raiz, 'run/lock'), { recursive: true });
    const antiga = spawn('bash', ['-c', 'exec 9> "$1"; flock 9; echo pronto; exec sleep 60', 'trava', path.join(s.raiz, 'run/lock/iclass-atualizar.lock')]);
    try {
        await new Promise((resolve, reject) => {
            antiga.stdout.on('data', dados => { if (String(dados).includes('pronto')) resolve(); });
            antiga.on('error', reject);
        });
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0')]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(srv.versao(), '3.3.0');
        const pasta = path.join(s.raiz, 'run/iclass-admin');
        assert.equal((fs.statSync(pasta).mode & 0o777).toString(8), '700');
        assert.ok(fs.existsSync(path.join(pasta, 'atualizar.lock')));
        assert.ok(s.log().includes(`chown -h -- root:root ${pasta}`), s.log().join('\n'));
    } finally {
        antiga.kill();
        s.apagar();
    }
});

test('[UC-SERVIDOR-051] atualizar.sh com o root numa umask fechada (077): o backup de antes sai legível para o grupo iclass (a cópia para o Drive lê) e o IClass liga como o usuário iclass depois de atualizar, da volta sozinha e da falha no meio da troca', { skip: PULAR }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const r = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.3.0', { scriptsServidor: true })], { umask: '077' });
        assert.equal(r.codigo, 0, r.tudo);
        const { backup } = Object.fromEntries(ler(path.join(srv.programa, 'ultima-atualizacao.txt')).trim().split('\n').map(linha => linha.split('=')));
        assert.equal((fs.statSync(backup).mode & 0o777).toString(8), '640');
        conferirQueOIclassLiga(srv, '3.3.0');

        // A volta sozinha (versão nova que não responde), também com a umask 077 do root: a
        // versão de antes liga de novo como o usuário iclass.
        s.limparLog();
        const volta = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.4.0', { scriptsServidor: true })], { umask: '077', env: { SIM_VERSOES_QUEBRADAS: '3.4.0' } });
        assert.equal(volta.codigo, 3, volta.tudo);
        assert.equal(srv.versao(), '3.3.0');
        conferirQueOIclassLiga(srv, '3.3.0');

        // A falha no meio da troca (antes de ligar a versão nova) também.
        s.limparLog();
        fs.writeFileSync(path.join(s.estado, 'falhar-daemon-reload'), '');
        const meio = s.rodar('atualizar.sh', ['--pacote', await srv.pacote('3.4.1', { scriptsServidor: true, extra: { 'scripts/servidor/iclass-backup-drive.timer': '# outro timer\n' } })], { umask: '077' });
        assert.equal(meio.codigo, 1, meio.tudo);
        assert.equal(srv.versao(), '3.3.0');
        conferirQueOIclassLiga(srv, '3.3.0');
    } finally {
        s.apagar();
    }
});
