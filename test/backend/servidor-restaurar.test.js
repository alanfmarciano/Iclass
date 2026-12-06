// restaurar-do-drive.sh do servidor alugado (fase 4, trilha N, N8a). Primeiro na simulação
// (node falso do pacote): a ordem parar -> restaurar -> ligar, --so-conferir sem mexer em
// nada, RESTAURAR digitado, soma que não confere, backup escolhido pelo nome e --so-arquivos.
// Depois o caso do desastre de ponta a ponta, com a backup-cli e o rclone de verdade: o
// servidor antigo faz o backup (backup-cli criar) e manda cifrado para o "Drive" (uma pasta);
// um servidor novo, só com a senha anotada, baixa, decifra, confere (backup-cli verificar) e
// restaura (backup-cli restaurar), e traz os arquivos enviados e os trabalhos dos alunos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sqlite3 = require('sqlite3');
const sim = require('./fixtures/servidorSimulacao.js');
const proc = require('./fixtures/server-process.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const PULAR = NO_WINDOWS
    || (!sim.unzipDisponivel() && 'unzip não instalado neste computador')
    || (!sim.rcloneDisponivel() && 'rclone não instalado neste computador');

const CLIENTE = ['123456789-teste', 'apps', 'googleusercontent', 'com'].join('.') + '\nGOC' + 'SPX-SegredoDoClienteDoTeste123\n';
const SENHA_NA_SAIDA = /^\s+([A-Z2-9]{5}(?:-[A-Z2-9]{5}){5})$/m;
const BANCO_FIXO = path.join(__dirname, 'fixtures', 'banco-281029f.db');
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

async function servidor({ drive } = {}) {
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const pastaDrive = drive || path.join(s.topo, 'drive');
    return {
        s,
        drive: pastaDrive,
        env: { ICLASS_DRIVE_TESTE_PASTA: pastaDrive },
        dados: path.join(s.raiz, 'var/lib/iclass/dados'),
        programa: path.join(s.raiz, 'opt/iclass/programa/3.2.0'),
        drivePasta: path.join(s.raiz, 'var/lib/iclass/backup-drive'),
    };
}

// Liga o backup no Drive (primeira vez) e devolve a senha mostrada.
async function ligarDrive(srv) {
    const r = await srv.s.conversar('configurar-drive.sh', [], {
        env: srv.env,
        respostas: [
            { quando: /(?:)/, responder: () => CLIENTE },
            { quando: SENHA_NA_SAIDA, responder: achou => `${achou[1].split('-')[5]}\n` },
        ],
    });
    assert.equal(r.codigo, 0, r.tudo);
    return SENHA_NA_SAIDA.exec(r.tudo)[1];
}

function backupFalso(srv, nome, conteudo) {
    const pasta = path.join(srv.dados, 'backups');
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, nome), conteudo);
    fs.writeFileSync(path.join(pasta, `${nome}.sha256`), `${sim.sha256(Buffer.from(conteudo))}  ${nome}\n`);
}

function arquivo(srv, relativo, conteudo) {
    const completo = path.join(srv.dados, relativo);
    fs.mkdirSync(path.dirname(completo), { recursive: true });
    fs.writeFileSync(completo, conteudo);
}

test('[UC-SERVIDOR-053] restaurar-do-drive.sh (simulação): lista, confere sem mexer, pede RESTAURAR, para -> restaura -> liga, traz só os arquivos que faltam', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        const antigo = 'automatico_dados_2026-12-01T03-00-00-000Z.zip';
        const novo = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backupFalso(srv, antigo, 'ZIP-ANTIGO');
        backupFalso(srv, novo, 'ZIP-NOVO');
        arquivo(srv, 'uploads/imagens/logo.png', 'LOGO-DO-DRIVE');
        arquivo(srv, 'entregas/t1/trabalho.pdf', 'TRABALHO-DO-DRIVE');
        await ligarDrive(srv);

        let r = s.rodar('restaurar-do-drive.sh', ['--listar']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /automatico_dados_2026-12-01T03-00-00-000Z\.zip {2}\(01\/12\/2026 03:00 UTC, 10 bytes\)\n {2}automatico_dados_2026-12-05T03-00-00-000Z\.zip {2}\(05\/12\/2026 03:00 UTC, 8 bytes\)/);

        // --so-conferir: baixa, decifra, confere; não para o IClass nem restaura.
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--so-conferir']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`Backup escolhido: ${novo}`));
        assert.match(r.saida, /Soma SHA-256: confere\./);
        assert.match(r.saida, /passou na conferência\. Nada foi restaurado\./);
        assert.ok(s.log().some(linha => /^node\[3\.2\.0\] \S+backup-cli\.js verificar \S+\/restaurar\/automatico_dados_2026-12-05T03-00-00-000Z\.zip \| .*test_mode=ausente$/.test(linha)));
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli\.js restaurar/.test(linha)), false);
        let conferencia = JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json')));
        assert.equal(conferencia.resultado, 'ok');
        assert.equal(conferencia.restaurado, false);
        assert.equal(conferencia.arquivo, novo);
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'restaurar')), false, 'a pasta de trabalho sai no fim');

        // Sem digitar RESTAURAR: cancela sem mexer.
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--arquivo', antigo], { input: 'sim\n' });
        assert.equal(r.codigo, 1);
        assert.match(r.saida, /Restauração cancelada\. Nada mudou\./);
        assert.equal(s.log().some(linha => /^systemctl stop/.test(linha)), false);

        // Com RESTAURAR, o backup escolhido: para, restaura com a versão instalada, traz os
        // arquivos que faltam (o que já existe aqui não é trocado), liga e confere a saúde.
        fs.rmSync(path.join(srv.dados, 'entregas'), { recursive: true });
        arquivo(srv, 'uploads/imagens/logo.png', 'LOGO-NOVO-DAQUI');
        fs.writeFileSync(path.join(srv.drivePasta, 'pausado'), 'pausado\n');
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--arquivo', antigo], { input: 'restaurar\n' });
        assert.equal(r.codigo, 0, r.tudo);
        const log = s.log();
        const parou = log.indexOf('systemctl stop iclass.service');
        const restaurou = log.findIndex(linha => new RegExp(`^node\\[3\\.2\\.0\\] \\S+backup-cli\\.js restaurar \\S+/${antigo.replace(/\./g, '\\.')} --sim \\| dados=${srv.dados.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} test_mode=ausente$`).test(linha));
        const ligou = log.indexOf('systemctl start iclass.service');
        const saude = log.lastIndexOf('curl -sS --max-time 5 http://127.0.0.1:3000/api/health');
        assert.ok(parou >= 0 && parou < restaurou && restaurou < ligou && ligou < saude, log.join('\n'));
        assert.match(r.saida, /uploads: 0 arquivo\(s\) trazido\(s\) do Drive\./);
        assert.match(r.saida, /entregas: 1 arquivo\(s\) trazido\(s\) do Drive\./);
        assert.equal(ler(path.join(srv.dados, 'uploads/imagens/logo.png')), 'LOGO-NOVO-DAQUI');
        assert.equal(ler(path.join(srv.dados, 'entregas/t1/trabalho.pdf')), 'TRABALHO-DO-DRIVE');
        assert.ok(log.includes(`chown -R iclass:iclass ${path.join(srv.dados, 'entregas')}`));
        // O ZIP baixado pelo iclass-backup fica legível para a backup-cli (usuário iclass).
        assert.ok(log.includes(`chown iclass-backup:iclass ${path.join(srv.drivePasta, 'restaurar', antigo)}`));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'pausado')), false, 'a cópia para o Drive volta');
        conferencia = JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json')));
        assert.deepEqual([conferencia.arquivo, conferencia.resultado, conferencia.restaurado], [antigo, 'ok', true]);
        assert.match(r.saida, /O IClass está com os dados do backup automatico_dados_2026-12-01T03-00-00-000Z\.zip\./);

        // --so-arquivos: só o que falta, com o IClass ligado (sem parar nem restaurar).
        fs.rmSync(path.join(srv.dados, 'entregas'), { recursive: true });
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--so-arquivos']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(path.join(srv.dados, 'entregas/t1/trabalho.pdf')), 'TRABALHO-DO-DRIVE');
        assert.equal(s.log().some(linha => /^systemctl (stop|start)|backup-cli/.test(linha)), false);
        assert.equal(s.rodar('restaurar-do-drive.sh', ['--so-arquivos', '--sem-arquivos']).codigo, 2);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh recusa backup que não confere, nome que não está no Drive, Drive sem configurar, e religa o IClass se a restauração falhar', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        let r = s.rodar('restaurar-do-drive.sh', ['--ultimo', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /O backup no Google Drive não está configurado neste servidor.*--senha-anotada/);
        const nome = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backupFalso(srv, nome, 'ZIP-BOM');
        await ligarDrive(srv);
        r = s.rodar('restaurar-do-drive.sh', ['--arquivo', 'automatico_dados_2020-01-01T00-00-00-000Z.zip', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não está no Google Drive\. Veja os nomes com --listar/);
        // A soma .sha256 do Drive não bate: nada muda.
        const pasta = path.join(srv.dados, 'backups');
        const outro = 'automatico_dados_2026-12-06T03-00-00-000Z.zip';
        fs.writeFileSync(path.join(pasta, outro), 'ZIP-QUE-NAO-BATE');
        fs.writeFileSync(path.join(pasta, `${outro}.sha256`), `${'a'.repeat(64)}  ${outro}\n`);
        assert.equal(s.rodar('backup-drive.sh', [], { env: srv.env }).codigo, 0);
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--ultimo', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não confere com a soma SHA-256 gravada junto\. Tente outro backup \(--listar\)\. Nada mudou\./);
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli/.test(linha)), false);
        assert.equal(JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json'))).resultado, 'falhou');
        // A backup-cli recusa a restauração: o IClass é ligado de novo.
        const node = path.join(srv.programa, 'node/node');
        fs.writeFileSync(node, ler(node).replace("restaurar) echo 'Backup restaurado.'; exit 0 ;;", "restaurar) echo 'Backup feito por uma versão mais nova do IClass.' >&2; exit 1 ;;"));
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--arquivo', nome, '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.tudo, /Backup feito por uma versão mais nova do IClass\./);
        assert.match(r.erro, /A restauração falhou e o IClass voltou como estava/);
        const log = s.log();
        assert.ok(log.indexOf('systemctl stop iclass.service') < log.indexOf('systemctl start iclass.service'));
        assert.ok(fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')));
    } finally {
        s.apagar();
    }
});

// Pasta da versão instalada com o Node e o backend de verdade (os do repositório).
function versaoDeVerdade(srv) {
    fs.rmSync(path.join(srv.programa, 'backend'), { recursive: true, force: true });
    fs.symlinkSync(path.join(sim.RAIZ_REPO, 'backend'), path.join(srv.programa, 'backend'));
    fs.writeFileSync(path.join(srv.programa, 'node/node'), [
        '#!/usr/bin/env bash',
        'printf \'node-real %s | dados=%s test_mode=%s\\n\' "$*" "${ICLASS_DATA_DIR:-}" "${TEST_MODE-ausente}" >> "${ICLASS_SIM_LOG:-/dev/null}"',
        `exec ${JSON.stringify(process.execPath)} "$@"`,
        '',
    ].join('\n'), { mode: 0o755 });
}

async function porta(srv, numero) {
    const env = path.join(srv.s.raiz, 'etc/iclass/iclass.env');
    fs.writeFileSync(env, ler(env).replace(/^PORT=3000$/m, `PORT=${numero}`));
}

async function contar(banco, tabela) {
    const db = await new Promise((resolve, reject) => {
        const conexao = new sqlite3.Database(banco, sqlite3.OPEN_READONLY, erro => (erro ? reject(erro) : resolve(conexao)));
    });
    try {
        return await new Promise((resolve, reject) => db.get(`SELECT COUNT(*) AS n FROM ${tabela}`, (erro, linha) => (erro ? reject(erro) : resolve(linha.n))));
    } finally {
        await new Promise(resolve => db.close(() => resolve()));
    }
}

test('[UC-SERVIDOR-053] desastre de ponta a ponta: backup do servidor antigo cifrado no Drive, servidor novo só com a senha anotada restaura com a backup-cli de verdade', { skip: PULAR, timeout: 300000 }, async () => {
    const antigo = await servidor();
    let novo = null;
    try {
        // Servidor antigo: IClass com dados (cópia do banco de teste), o backup do dia pela
        // backup-cli de verdade, arquivos enviados e trabalhos dos alunos.
        versaoDeVerdade(antigo);
        const portaAntiga = await proc.freePort();
        await porta(antigo, portaAntiga);
        fs.copyFileSync(BANCO_FIXO, path.join(antigo.dados, 'database.db'));
        const criado = spawnSync(process.execPath, [path.join(sim.RAIZ_REPO, 'backend/scripts/backup-cli.js'), 'criar', '--dados', '--destino', path.join(antigo.dados, 'backups')], {
            encoding: 'utf8',
            env: { PATH: process.env.PATH, HOME: antigo.s.topo, ICLASS_DATA_DIR: antigo.dados, ICLASS_CONTENT_DIR: path.join(antigo.s.raiz, 'var/lib/iclass/conteudo'), ICLASS_ARCHIVE_DIR: path.join(antigo.s.raiz, 'var/lib/iclass/cursos-arquivados'), PORT: String(portaAntiga) },
            timeout: 120000,
        });
        assert.equal(criado.status, 0, `${criado.stdout}${criado.stderr}`);
        const nome = /Backup criado: \S+\/(manual_dados_\S+\.zip) /.exec(criado.stdout)[1];
        arquivo(antigo, 'uploads/imagens/logo-da-escola.png', 'LOGO');
        arquivo(antigo, 'entregas/turma-1/aluno-7/trabalho.pdf', 'TRABALHO-DO-ALUNO-7');
        const alunos = await contar(path.join(antigo.dados, 'database.db'), 'students');
        assert.ok(alunos > 0);
        const grupos = await ligarDrive(antigo);

        // Servidor novo (o antigo sumiu): instala, liga o Drive com a senha anotada, restaura.
        novo = await servidor({ drive: antigo.drive });
        versaoDeVerdade(novo);
        await porta(novo, await proc.freePort());
        arquivo(novo, 'uploads/imagens/logo-da-escola.png', 'LOGO-QUE-JA-ESTAVA-AQUI');
        const anotada = await novo.s.conversar('configurar-drive.sh', ['--senha-anotada'], {
            env: novo.env,
            respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE}${grupos}\n` }],
        });
        assert.equal(anotada.codigo, 0, anotada.tudo);
        novo.s.limparLog();
        const r = novo.s.rodar('restaurar-do-drive.sh', ['--ultimo', '--sim'], { env: { ICLASS_SAUDE_LIMITE: '1' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`Backup escolhido: ${nome.replace(/\./g, '\\.')}`));
        assert.match(r.saida, /Soma SHA-256: confere\./);
        assert.match(r.saida, /Backup íntegro: soma de verificação \(SHA-256\), integridade do banco, contagens e estrutura conferidas\./);
        assert.match(r.saida, /Backup restaurado\./);
        const log = novo.s.log();
        const verificou = log.findIndex(linha => /^node-real \S+backup-cli\.js verificar .* test_mode=ausente$/.test(linha));
        const parou = log.indexOf('systemctl stop iclass.service');
        const restaurou = log.findIndex(linha => /^node-real \S+backup-cli\.js restaurar .* --sim \| dados=\S+ test_mode=ausente$/.test(linha));
        const ligou = log.indexOf('systemctl start iclass.service');
        assert.ok(verificou >= 0 && verificou < parou && parou < restaurou && restaurou < ligou, log.join('\n'));
        // O banco do servidor antigo está no novo; arquivos trazidos sem trocar o que existia.
        assert.equal(await contar(path.join(novo.dados, 'database.db'), 'students'), alunos);
        assert.equal(ler(path.join(novo.dados, 'entregas/turma-1/aluno-7/trabalho.pdf')), 'TRABALHO-DO-ALUNO-7');
        assert.equal(ler(path.join(novo.dados, 'uploads/imagens/logo-da-escola.png')), 'LOGO-QUE-JA-ESTAVA-AQUI');
        assert.equal(fs.existsSync(path.join(novo.drivePasta, 'pausado')), false);
        assert.deepEqual(JSON.parse(ler(path.join(novo.drivePasta, 'conferencia.json'))).restaurado, true);
        // A cópia para o Drive volta a rodar no servidor novo.
        const copia = novo.s.rodar('backup-drive.sh', [], { env: novo.env });
        assert.equal(copia.codigo, 0, copia.tudo);
        assert.equal(JSON.parse(ler(path.join(novo.drivePasta, 'estado.json'))).situacao, 'ok');
        // Nada do caminho deixou a senha na tela ou no registro.
        const senha = grupos.replace(/-/g, '');
        assert.equal(`${anotada.tudo}${r.tudo}${ler(novo.s.registro)}`.includes(senha), false);
        assert.equal(`${anotada.tudo}${r.tudo}`.includes(grupos), false);
    } finally {
        antigo.s.apagar();
        if (novo) novo.s.apagar();
    }
});
