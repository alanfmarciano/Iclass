// restaurar-do-drive.sh do servidor alugado (fase 4, trilha N, N8a). Primeiro na simulação
// (node falso do pacote e um rclone falso em que o "Drive" é uma pasta, sem cifra: estes
// testes rodam também sem o rclone neste computador): a ordem parar -> restaurar -> ligar,
// --so-conferir sem mexer em nada, RESTAURAR digitado, soma que não confere, backup escolhido
// pelo nome, --so-arquivos, prova em andamento (recusa antes de perguntar; --mesmo-com-prova
// passa), arquivos que não copiam, falha ao ligar (o IClass é ligado de novo), a trava (uma
// restauração por vez) e os links plantados na pasta do iclass-backup (o root nunca segue).
// A cópia dos arquivos roda como o usuário iclass: um link plantado na pasta de dados não
// leva a escrita para outro lugar.
// Depois o caso do desastre de ponta a ponta, com a backup-cli e o rclone de verdade (a
// cifra; o rclone é exigido, como o unzip): o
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
// A simulação usa o rclone falso; o desastre de ponta a ponta usa a cifra de verdade, e o
// rclone, como o unzip, é exigido fora do Windows: sem ele o teste falha em vez de pular.
const PULAR = NO_WINDOWS;
const TOKEN = 'cd34'.repeat(16);

const CLIENTE = ['123456789-teste', 'apps', 'googleusercontent', 'com'].join('.') + '\nGOC' + 'SPX-SegredoDoClienteDoTeste123\n';
const SENHA_NA_SAIDA = /^\s+([A-Z2-9]{5}(?:-[A-Z2-9]{5}){5})$/m;
const BANCO_FIXO = path.join(__dirname, 'fixtures', 'banco-281029f.db');
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');
const modo = arquivo => (fs.statSync(arquivo).mode & 0o7777).toString(8).padStart(4, '0');

async function servidor({ drive } = {}) {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const pastaDrive = drive || path.join(s.topo, 'drive');
    return {
        s,
        drive: pastaDrive,
        env: { ICLASS_DRIVE_TESTE_PASTA: pastaDrive },
        dados: path.join(s.raiz, 'var/lib/iclass/app/dados'),
        programa: path.join(s.raiz, 'opt/iclass/programa/3.2.0'),
        drivePasta: path.join(s.raiz, 'var/lib/iclass/backup-drive'),
        // restaurar-do-drive.sh com o rclone falso (driveFalso).
        restaurar(args, { input = '', env = {} } = {}) {
            return s.rodar('restaurar-do-drive.sh', args, { input, env: { PATH: s.rcloneLocal(pastaDrive), ...env } });
        },
    };
}

// O backup no Drive "configurado" para o rclone falso: o rclone.conf com o remoto cifrado (o
// rclone falso não lê o arquivo; o script confere que a ligação existe).
function driveFalso(srv) {
    const conf = path.join(srv.s.raiz, 'etc/iclass/rclone/rclone.conf');
    fs.writeFileSync(conf, '[iclass-drive]\ntype = alias\nremote = /nao-usado\n\n[iclass-cripto]\ntype = crypt\nremote = iclass-drive:IClass-backup\npassword = falsa\n', { mode: 0o600 });
}

// Um backup (e a soma .sha256 dele) no "Drive" do rclone falso.
function backupNoDrive(srv, nome, conteudo, soma = sim.sha256(Buffer.from(conteudo))) {
    const pasta = path.join(srv.drive, 'backups');
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, nome), conteudo);
    fs.writeFileSync(path.join(pasta, `${nome}.sha256`), `${soma}  ${nome}\n`);
}

// Um arquivo enviado ou trabalho (relativo à pasta de dados: uploads/..., entregas/...) no
// "Drive" do rclone falso.
function arquivoNoDrive(srv, relativo, conteudo) {
    const completo = path.join(srv.drive, 'arquivos', relativo);
    fs.mkdirSync(path.dirname(completo), { recursive: true });
    fs.writeFileSync(completo, conteudo);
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
        backupNoDrive(srv, antigo, 'ZIP-ANTIGO');
        backupNoDrive(srv, novo, 'ZIP-NOVO');
        arquivoNoDrive(srv, 'uploads/imagens/logo.png', 'LOGO-DO-DRIVE');
        arquivoNoDrive(srv, 'entregas/t1/trabalho.pdf', 'TRABALHO-DO-DRIVE');
        driveFalso(srv);

        let r = srv.restaurar(['--listar']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /automatico_dados_2026-12-01T03-00-00-000Z\.zip {2}\(01\/12\/2026 03:00 UTC, 10 bytes\)\n {2}automatico_dados_2026-12-05T03-00-00-000Z\.zip {2}\(05\/12\/2026 03:00 UTC, 8 bytes\)/);
        // O rclone roda como o iclass-backup (dono da configuração), nunca como o root.
        assert.ok(s.log().some(linha => /^runuser -u iclass-backup -- env HOME=\S+ XDG_CACHE_HOME=\S+ rclone --config \S+rclone\.conf lsf /.test(linha)), s.log().join('\n'));
        assert.doesNotMatch(r.tudo, /PAUSADA/, 'sem pausa, sem aviso');

        // --so-conferir: baixa, decifra, confere; não para o IClass nem restaura.
        s.limparLog();
        r = srv.restaurar(['--so-conferir']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`Backup escolhido: ${novo}`));
        assert.match(r.saida, /Soma SHA-256: confere\./);
        assert.match(r.saida, /passou na conferência\. Nada foi restaurado\./);
        assert.ok(s.log().some(linha => /^node\[3\.2\.0\] \S+backup-cli\.js verificar \S+\/restaurar\/automatico_dados_2026-12-05T03-00-00-000Z\.zip \| .*test_mode=ausente$/.test(linha)));
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli\.js restaurar/.test(linha)), false);
        // A pasta de trabalho e o conferencia.json são criados pelo iclass-backup (a pasta é
        // dele), nunca pelo root.
        const trabalho = path.join(srv.drivePasta, 'restaurar');
        assert.ok(s.log().includes(`runuser -u iclass-backup -- mkdir -p -- ${trabalho}`), s.log().join('\n'));
        assert.ok(s.log().includes(`runuser -u iclass-backup -- chmod -- 2750 ${trabalho}`));
        assert.ok(s.log().some(linha => linha.startsWith('runuser -u iclass-backup -- bash -c ') && linha.endsWith(`iclass-gravar ${path.join(srv.drivePasta, 'conferencia.json')} 0640`)));
        let conferencia = JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json')));
        assert.equal(conferencia.resultado, 'ok');
        assert.equal(conferencia.restaurado, false);
        assert.equal(conferencia.arquivo, novo);
        assert.equal(fs.existsSync(trabalho), false, 'a pasta de trabalho sai no fim');

        // Sem digitar RESTAURAR: cancela sem mexer.
        s.limparLog();
        r = srv.restaurar(['--arquivo', antigo], { input: 'sim\n' });
        assert.equal(r.codigo, 1);
        assert.match(r.saida, /Restauração cancelada\. Nada mudou\./);
        assert.equal(s.log().some(linha => /^systemctl stop/.test(linha)), false);

        // Com RESTAURAR, o backup escolhido: para, restaura com a versão instalada, traz os
        // arquivos que faltam (o que já existe aqui não é trocado), liga e confere a saúde.
        arquivo(srv, 'uploads/imagens/logo.png', 'LOGO-NOVO-DAQUI');
        fs.writeFileSync(path.join(srv.drivePasta, 'pausado'), 'pausado\n');
        // Servidor novo esperando a restauração: --listar e --so-conferir lembram da pausa (e
        // de como tirar, se os dados voltarem de outro jeito).
        for (const opcao of ['--listar', '--so-conferir']) {
            r = srv.restaurar([opcao]);
            assert.equal(r.codigo, 0, r.tudo);
            assert.match(r.tudo, /a cópia automática para o Google Drive está PAUSADA desde \d\d\/\d\d\/\d{4} \d\d:\d\d UTC: nada deste servidor vai para o Drive\..*backup-drive\.sh --retomar/, opcao);
            assert.ok(fs.existsSync(path.join(srv.drivePasta, 'pausado')), opcao);
        }
        s.limparLog();
        r = srv.restaurar(['--arquivo', antigo], { input: 'restaurar\n' });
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
        // A cópia para a pasta de dados roda como o usuário iclass (nunca chown -R do root).
        const copia = new RegExp(`^runuser -u iclass -- bash -c .*iclass_copiar_o_que_falta "\\$@" iclass-copia \\S+/comum\\.sh ${path.join(srv.drivePasta, 'restaurar/arquivos/entregas')} ${path.join(srv.dados, 'entregas')}$`);
        assert.ok(log.some(linha => copia.test(linha)), log.join('\n'));
        assert.equal(log.some(linha => /^chown (?!-h -- )/.test(linha)), false, log.join('\n'));
        // O ZIP baixado pelo iclass-backup fica legível para a backup-cli (usuário iclass): o
        // root só acerta o grupo com chown -h, e o modo é acertado pelo iclass-backup.
        const zipBaixado = path.join(srv.drivePasta, 'restaurar', antigo);
        assert.ok(log.includes(`chown -h -- iclass-backup:iclass ${zipBaixado}`), log.join('\n'));
        assert.ok(log.includes(`runuser -u iclass-backup -- chmod -- 0640 ${zipBaixado}`));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'pausado')), false, 'a cópia para o Drive volta');
        conferencia = JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json')));
        assert.deepEqual([conferencia.arquivo, conferencia.resultado, conferencia.restaurado], [antigo, 'ok', true]);
        assert.match(r.saida, /O IClass está com os dados do backup automatico_dados_2026-12-01T03-00-00-000Z\.zip\./);

        // --so-arquivos: só o que falta, com o IClass ligado (sem parar nem restaurar).
        fs.rmSync(path.join(srv.dados, 'entregas'), { recursive: true });
        s.limparLog();
        r = srv.restaurar(['--so-arquivos']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(path.join(srv.dados, 'entregas/t1/trabalho.pdf')), 'TRABALHO-DO-DRIVE');
        assert.equal(s.log().some(linha => /^systemctl (stop|start)|backup-cli/.test(linha)), false);
        assert.equal(srv.restaurar(['--so-arquivos', '--sem-arquivos']).codigo, 2);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh recusa backup que não confere, nome que não está no Drive, Drive sem configurar, e religa o IClass se a restauração falhar', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        let r = srv.restaurar(['--ultimo', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /O backup no Google Drive não está configurado neste servidor.*--senha-anotada/);
        const nome = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backupNoDrive(srv, nome, 'ZIP-BOM');
        driveFalso(srv);
        r = srv.restaurar(['--arquivo', 'automatico_dados_2020-01-01T00-00-00-000Z.zip', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não está no Google Drive\. Veja os nomes com --listar/);
        // A soma .sha256 do Drive não bate: nada muda.
        backupNoDrive(srv, 'automatico_dados_2026-12-06T03-00-00-000Z.zip', 'ZIP-QUE-NAO-BATE', 'a'.repeat(64));
        s.limparLog();
        r = srv.restaurar(['--ultimo', '--sim']);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não confere com a soma SHA-256 gravada junto\. Tente outro backup \(--listar\)\. Nada mudou\./);
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli/.test(linha)), false);
        assert.equal(JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json'))).resultado, 'falhou');
        // O Drive não respondeu (conexão): a mensagem do rclone vem sem token.
        r = srv.restaurar(['--ultimo', '--sim'], { env: { SIM_RCLONE_FALHA: 'copyto', SIM_RCLONE_MENSAGEM: 'ERROR : Failed to copy: couldn\'t fetch token {"access_token":"ya29.VAZOU-NA-RESTAURACAO"}' } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Não deu para baixar ou decifrar o backup do Google Drive/);
        assert.match(r.erro, /"access_token":"\(omitido\)"/);
        assert.equal(r.tudo.includes('VAZOU'), false);
        // A backup-cli recusa a restauração: o IClass é ligado de novo.
        const node = path.join(srv.programa, 'node/node');
        fs.writeFileSync(node, ler(node).replace("restaurar) echo 'Backup restaurado.'; exit 0 ;;", "restaurar) echo 'Backup feito por uma versão mais nova do IClass.' >&2; exit 1 ;;"));
        s.limparLog();
        r = srv.restaurar(['--arquivo', nome, '--sim']);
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

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: uma restauração por vez (a trava do instalar e do atualizar); o --listar roda junto', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
        driveFalso(srv);
        const env = { PATH: s.rcloneLocal(srv.drive) };
        s.limparLog();
        let r = s.rodarComTrava('restaurar-do-drive.sh', ['--ultimo', '--sim'], { env });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Já há uma instalação, atualização ou restauração do IClass rodando neste servidor\. Espere ela terminar e rode de novo\./);
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli|^rclone /.test(linha)), false, s.log().join('\n'));
        r = s.rodarComTrava('restaurar-do-drive.sh', ['--so-arquivos'], { env });
        assert.equal(r.codigo, 1, r.tudo);
        r = s.rodarComTrava('restaurar-do-drive.sh', ['--listar'], { env });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /automatico_dados_2026-12-05T03-00-00-000Z\.zip/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: o root nunca segue um link plantado na pasta do iclass-backup (conferencia.json e pasta de trabalho)', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
        driveFalso(srv);
        const alvo = path.join(s.topo, 'arquivo-do-root');
        fs.writeFileSync(alvo, 'ARQUIVO-DO-ROOT\n');
        fs.chmodSync(alvo, 0o644);
        // conferencia.json trocado por um link: é trocado (gravado pelo iclass-backup), nunca seguido.
        const conferencia = path.join(srv.drivePasta, 'conferencia.json');
        fs.symlinkSync(alvo, conferencia);
        let r = srv.restaurar(['--so-conferir']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(alvo), 'ARQUIVO-DO-ROOT\n');
        assert.equal(modo(alvo), '0644');
        assert.ok(fs.lstatSync(conferencia).isFile());
        assert.equal(JSON.parse(ler(conferencia)).resultado, 'ok');
        // A pasta de trabalho de uma restauração anterior trocada por um link para uma pasta
        // do root: o link sai (rm nunca segue link) e a pasta nova é criada pelo iclass-backup.
        const sistema = path.join(s.topo, 'pasta-do-root');
        fs.mkdirSync(sistema);
        fs.writeFileSync(path.join(sistema, 'importante'), 'NAO-APAGAR');
        fs.chmodSync(sistema, 0o755);
        fs.symlinkSync(sistema, path.join(srv.drivePasta, 'restaurar'));
        r = srv.restaurar(['--so-conferir']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(path.join(sistema, 'importante')), 'NAO-APAGAR');
        assert.deepEqual(fs.readdirSync(sistema), ['importante']);
        assert.equal(modo(sistema), '0755');
    } finally {
        s.apagar();
    }
});

// Roda a função de cópia do comum.sh como um usuário sem privilégio (o "iclass" deste teste):
// o nobody quando o teste roda como root, ou o próprio usuário, com a pasta "do sistema" sem
// permissão de escrita.
function copiarComoUsuario(origem, destino) {
    const comum = path.join(sim.PASTA_SCRIPTS, 'comum.sh');
    const codigo = 'source "$1"; shift; iclass_copiar_o_que_falta "$@"';
    const comando = process.getuid() === 0
        ? ['setpriv', ['--reuid=65534', '--regid=65534', '--clear-groups', 'bash', '-c', codigo, 'copia', comum, origem, destino]]
        : ['bash', ['-c', codigo, 'copia', comum, origem, destino]];
    return spawnSync(comando[0], comando[1], { encoding: 'utf8', env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } });
}

test('[UC-SERVIDOR-053] iclass_copiar_o_que_falta (como usuário sem privilégio): só o que falta, pula links, e um link plantado para uma pasta do sistema não leva a escrita para lá', { skip: NO_WINDOWS }, () => {
    const topo = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'iclass-copia-'));
    try {
        fs.chmodSync(topo, 0o755);
        const origem = path.join(topo, 'origem');
        const destino = path.join(topo, 'destino');
        const sistema = path.join(topo, 'sistema');
        const escrever = (arquivo, conteudo) => {
            fs.mkdirSync(path.dirname(arquivo), { recursive: true });
            fs.writeFileSync(arquivo, conteudo);
        };
        escrever(path.join(origem, 't1/novo.pdf'), 'NOVO');
        escrever(path.join(origem, 't1/existe.pdf'), 'DO-DRIVE');
        escrever(path.join(origem, 't2/outro.pdf'), 'OUTRO');
        escrever(path.join(origem, 'quebrado.pdf'), 'NAO-VEM');
        escrever(path.join(origem, 'plantado/cron.d/iclass'), 'ESCRITA-NO-SISTEMA');
        escrever(path.join(destino, 't1/existe.pdf'), 'DAQUI');
        fs.symlinkSync(path.join(topo, 'alvo-que-nao-existe'), path.join(destino, 'quebrado.pdf'));
        // A "pasta do sistema": do root (ou sem escrita), e o link plantado na pasta de dados.
        fs.mkdirSync(path.join(sistema, 'cron.d'), { recursive: true });
        fs.symlinkSync(sistema, path.join(destino, 'plantado'));
        if (process.getuid() === 0) {
            spawnSync('chown', ['-R', '65534:65534', origem, destino]);
            spawnSync('chown', ['-h', '65534:65534', path.join(destino, 'quebrado.pdf'), path.join(destino, 'plantado')]);
        } else {
            fs.chmodSync(path.join(sistema, 'cron.d'), 0o555);
        }
        const r = copiarComoUsuario(origem, destino);
        assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
        // 2 copiados (t1/novo.pdf, t2/outro.pdf), 1 falha (a escrita pelo link plantado).
        assert.equal(r.stdout.trim(), '2 1', `${r.stdout}${r.stderr}`);
        assert.equal(ler(path.join(destino, 't1/novo.pdf')), 'NOVO');
        assert.equal(ler(path.join(destino, 't2/outro.pdf')), 'OUTRO');
        assert.equal(ler(path.join(destino, 't1/existe.pdf')), 'DAQUI', 'o que existe não é trocado');
        assert.ok(fs.lstatSync(path.join(destino, 'quebrado.pdf')).isSymbolicLink());
        assert.equal(fs.existsSync(path.join(topo, 'alvo-que-nao-existe')), false, 'um link (mesmo quebrado) não é seguido');
        assert.deepEqual(fs.readdirSync(path.join(sistema, 'cron.d')), [], 'nada foi escrito na pasta do sistema');
    } finally {
        fs.chmodSync(topo, 0o700);
        if (fs.existsSync(path.join(topo, 'sistema/cron.d'))) fs.chmodSync(path.join(topo, 'sistema/cron.d'), 0o755);
        fs.rmSync(topo, { recursive: true, force: true });
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: prova em andamento recusa antes de perguntar e de desligar; --mesmo-com-prova passa', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
        driveFalso(srv);
        const runtime = path.join(srv.dados, 'runtime');
        fs.mkdirSync(runtime, { recursive: true });
        fs.writeFileSync(path.join(runtime, 'control.token'), `${TOKEN}\n`);
        s.limparLog();
        const r = srv.restaurar(['--ultimo'], { input: 'RESTAURAR\n', env: { SIM_PROVAS: '1', SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Há 1 prova\(s\) em andamento agora\. Restaurar desliga o IClass.*--mesmo-com-prova\. Nada mudou\./);
        assert.doesNotMatch(r.saida, /digite RESTAURAR/);
        assert.equal(s.log().some(linha => /^systemctl stop|backup-cli\.js restaurar/.test(linha)), false, s.log().join('\n'));
        assert.ok(s.log().includes(`runuser -u iclass -- cat -- ${path.join(runtime, 'control.token')}`));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'restaurar')), false, 'a pasta de trabalho sai também na recusa');
        s.limparLog();
        const mesmoAssim = srv.restaurar(['--ultimo', '--sim', '--mesmo-com-prova'], { env: { SIM_PROVAS: '1', SIM_TOKEN: TOKEN } });
        assert.equal(mesmoAssim.codigo, 0, mesmoAssim.tudo);
        assert.ok(s.log().some(linha => /backup-cli\.js restaurar /.test(linha)));
        assert.equal(s.log().some(linha => linha.includes('control.token')), false, 'com --mesmo-com-prova nem pergunta');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: arquivo que não copia não para os outros, o IClass liga e a saída diz para rodar --so-arquivos', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
        arquivoNoDrive(srv, 'uploads/imagens/logo.png', 'LOGO-DO-DRIVE');
        arquivoNoDrive(srv, 'entregas/t1/trabalho.pdf', 'TRABALHO-DO-DRIVE');
        driveFalso(srv);
        // Aqui: sem os uploads, e "entregas" virou um link quebrado.
        fs.rmSync(path.join(srv.dados, 'uploads'), { recursive: true, force: true });
        fs.rmSync(path.join(srv.dados, 'entregas'), { recursive: true, force: true });
        fs.symlinkSync(path.join(s.topo, 'sumiu'), path.join(srv.dados, 'entregas'));
        s.limparLog();
        const r = srv.restaurar(['--ultimo', '--sim']);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.saida, /uploads: 1 arquivo\(s\) trazido\(s\) do Drive\./);
        assert.match(r.saida, /entregas: 0 arquivo\(s\) trazido\(s\) do Drive\./);
        assert.match(r.erro, /mkdir: .*entregas/);
        assert.match(r.saida, /Aviso: 1 arquivo\(s\) de entregas não foram copiados.*--so-arquivos/);
        assert.match(r.saida, /Aviso: parte dos arquivos enviados ou dos trabalhos não veio do Drive.*--so-arquivos/);
        assert.equal(ler(path.join(srv.dados, 'uploads/imagens/logo.png')), 'LOGO-DO-DRIVE');
        assert.equal(fs.existsSync(path.join(s.topo, 'sumiu')), false, 'o link quebrado não é seguido');
        assert.ok(fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'restaurar')), false);
        assert.equal(JSON.parse(ler(path.join(srv.drivePasta, 'conferencia.json'))).restaurado, true);
        // A conexão caiu ao trazer os uploads: os trabalhos vêm, e a saída diz o que fazer.
        fs.rmSync(path.join(srv.dados, 'entregas'));
        fs.rmSync(path.join(srv.dados, 'uploads'), { recursive: true });
        const semRede = srv.restaurar(['--so-arquivos'], { env: { SIM_RCLONE_FALHA: 'arquivos/uploads', SIM_RCLONE_MENSAGEM: 'ERROR : dial tcp: lookup www.googleapis.com: no such host' } });
        assert.equal(semRede.codigo, 1, semRede.tudo);
        assert.match(semRede.saida, /Aviso: não deu para trazer uploads do Drive \(conexão\?\).*--so-arquivos/);
        assert.equal(ler(path.join(srv.dados, 'entregas/t1/trabalho.pdf')), 'TRABALHO-DO-DRIVE');
        // De novo, com a rede: completa.
        const completar = srv.restaurar(['--so-arquivos']);
        assert.equal(completar.codigo, 0, completar.tudo);
        assert.equal(ler(path.join(srv.dados, 'uploads/imagens/logo.png')), 'LOGO-DO-DRIVE');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: falha no meio depois de desligar (o "ligar" falhou) liga o IClass de novo e diz o que ficou feito', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
        driveFalso(srv);
        fs.writeFileSync(path.join(s.estado, 'falhar-start'), '');
        s.limparLog();
        const r = srv.restaurar(['--ultimo', '--sim', '--sem-arquivos']);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Job for iclass\.service failed/);
        assert.match(r.erro, /o banco do backup foi restaurado, mas a restauração parou depois disso \(mensagem acima\)\. O IClass foi ligado de novo, já com os dados do backup\..*--so-arquivos/);
        assert.ok(fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'restaurar')), false);
        const log = s.log();
        const restaurou = log.findIndex(linha => /backup-cli\.js restaurar /.test(linha));
        assert.ok(restaurou >= 0 && log.filter((linha, i) => i > restaurou && linha === 'systemctl start iclass.service').length === 2, log.join('\n'));
    } finally {
        s.apagar();
    }
});

// Servidor com um backup no "Drive" falso, pronto para restaurar com o IClass ligado.
function prontoParaRestaurar(srv) {
    backupNoDrive(srv, 'automatico_dados_2026-12-05T03-00-00-000Z.zip', 'ZIP-BOM');
    driveFalso(srv);
    fs.writeFileSync(path.join(srv.s.estado, 'systemd', 'iclass.service.ativo'), '');
    // Pausa da cópia para o Drive (servidor novo), que sai quando o banco é restaurado.
    fs.writeFileSync(path.join(srv.drivePasta, 'pausado'), 'pausada\n');
    srv.s.limparLog();
}

const ARGS_RESTAURAR = ['--ultimo', '--sim', '--sem-arquivos', '--mesmo-com-prova'];

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: a conexão do SSH que cai (SIGHUP no grupo) no meio da restauração não para nada; o IClass só liga depois, e a saída fica em /var/log/iclass', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        prontoParaRestaurar(srv);
        fs.writeFileSync(path.join(s.estado, 'demora-restaurar'), '1');
        const r = await s.rodarEInterromper('restaurar-do-drive.sh', ARGS_RESTAURAR, {
            env: { PATH: s.rcloneLocal(srv.drive) },
            quando: /^restaurar-comecou$/,
            sinal: 'SIGHUP',
        });
        assert.equal(r.mandou, true);
        assert.equal(r.codigo, 0, `${r.sinal} ${r.tudo}`);
        assert.match(r.saida, /O IClass está com os dados do backup automatico_dados_2026-12-05T03-00-00-000Z\.zip\./);
        assert.doesNotMatch(r.tudo, /Nada mudou/);
        const log = s.log();
        const terminou = log.indexOf('restaurar-terminou');
        const parou = log.indexOf('systemctl stop iclass.service');
        assert.ok(parou >= 0 && terminou > parou, log.join('\n'));
        assert.equal(log.slice(parou, terminou).includes('systemctl start iclass.service'), false, 'o IClass não liga no meio da restauração');
        assert.ok(log.indexOf('systemctl start iclass.service', terminou) > terminou);
        assert.ok(fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'pausado')), false, 'a pausa da cópia saiu');
        assert.match(ler(path.join(s.raiz, 'var/log/iclass/restaurar-do-drive.log')), /O IClass está com os dados do backup/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-053] restaurar-do-drive.sh: Ctrl+C (SIGINT no grupo) espera a restauração do banco terminar e diz a verdade; antes do banco, nada muda', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        // 1. Ctrl+C durante a restauração do banco: ela termina, o IClass liga depois, e a
        // mensagem diz que o banco foi restaurado (nunca "Nada mudou").
        prontoParaRestaurar(srv);
        fs.writeFileSync(path.join(s.estado, 'demora-restaurar'), '1');
        let r = await s.rodarEInterromper('restaurar-do-drive.sh', ARGS_RESTAURAR, {
            env: { PATH: s.rcloneLocal(srv.drive) },
            quando: /^restaurar-comecou$/,
            sinal: 'SIGINT',
        });
        assert.equal(r.mandou, true);
        assert.equal(r.codigo, 1, `${r.sinal} ${r.tudo}`);
        assert.match(r.erro, /o banco do backup foi restaurado, mas a restauração foi interrompida depois disso \(Ctrl\+C\)\. O IClass foi ligado de novo, já com os dados do backup\./);
        // O resumo que o passo do IClass mostra depois do Ctrl+C chega à tela: o filtro de
        // controle por onde ele passa não parou com o Ctrl+C.
        assert.match(r.saida, /^Backup restaurado\.$/m);
        assert.doesNotMatch(r.tudo, /Nada mudou/);
        let log = s.log();
        const terminou = log.indexOf('restaurar-terminou');
        assert.ok(terminou >= 0 && log.indexOf('systemctl start iclass.service', terminou) > terminou, log.join('\n'));
        assert.equal(log.slice(0, terminou).includes('systemctl start iclass.service'), false, log.join('\n'));
        assert.ok(fs.existsSync(path.join(s.estado, 'systemd', 'iclass.service.ativo')));
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'pausado')), false);
        fs.rmSync(path.join(s.estado, 'demora-restaurar'));

        // 2. Ctrl+C enquanto o IClass para (antes da restauração do banco): nada muda, ele é
        // ligado de novo, e a pausa da cópia continua.
        prontoParaRestaurar(srv);
        fs.writeFileSync(path.join(s.estado, 'demora-stop'), '1');
        r = await s.rodarEInterromper('restaurar-do-drive.sh', ARGS_RESTAURAR, {
            env: { PATH: s.rcloneLocal(srv.drive) },
            quando: /^systemctl-stop-esperando$/,
            sinal: 'SIGINT',
        });
        assert.equal(r.codigo, 1, `${r.sinal} ${r.tudo}`);
        assert.match(r.erro, /a restauração foi interrompida antes de mexer no banco \(Ctrl\+C\)\. Nada mudou, e o IClass foi ligado de novo\./);
        log = s.log();
        assert.equal(log.some(linha => /backup-cli\.js restaurar /.test(linha)), false, log.join('\n'));
        assert.ok(log.includes('systemctl start iclass.service'));
        assert.ok(fs.existsSync(path.join(srv.drivePasta, 'pausado')), 'sem restaurar, a pausa fica');
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'restaurar')), false, 'a pasta de trabalho sai');
        fs.rmSync(path.join(s.estado, 'demora-stop'));

        // 3. Ctrl+C na espera final (o IClass já restaurado e ligado, ainda sem responder): a
        // mensagem diz que deu certo até ali e como conferir, nunca só "Interrompido.".
        prontoParaRestaurar(srv);
        r = await s.rodarEInterromper('restaurar-do-drive.sh', ARGS_RESTAURAR, {
            env: { PATH: s.rcloneLocal(srv.drive), SIM_VERSOES_QUEBRADAS: '3.2.0', ICLASS_SAUDE_LIMITE: '30' },
            quando: /^curl -sS --max-time 5 http:\/\/127\.0\.0\.1:3000\/api\/health$/,
            sinal: 'SIGINT',
        });
        assert.equal(r.mandou, true);
        assert.equal(r.codigo, 1, `${r.sinal} ${r.tudo}`);
        assert.match(r.erro, /O backup foi restaurado e o IClass foi ligado; só a espera pela resposta dele foi interrompida \(Ctrl\+C\)\. Confira em alguns minutos com: curl -s http:\/\/127\.0\.0\.1:3000\/api\/health/);
        assert.doesNotMatch(r.tudo, /Nada mudou/);
        log = s.log();
        const ligou = log.indexOf('systemctl start iclass.service');
        assert.ok(log.some(linha => /backup-cli\.js restaurar /.test(linha)) && ligou >= 0, log.join('\n'));
        assert.equal(log.indexOf('systemctl stop iclass.service', ligou), -1, 'o IClass continua ligado');
        assert.equal(fs.existsSync(path.join(srv.drivePasta, 'pausado')), false);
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
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone): é ele que faz a cifra dos backups');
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
            env: { PATH: process.env.PATH, HOME: antigo.s.topo, ICLASS_DATA_DIR: antigo.dados, ICLASS_CONTENT_DIR: path.join(antigo.s.raiz, 'var/lib/iclass/app/conteudo'), ICLASS_ARCHIVE_DIR: path.join(antigo.s.raiz, 'var/lib/iclass/app/cursos-arquivados'), PORT: String(portaAntiga) },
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
