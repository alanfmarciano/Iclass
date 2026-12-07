// Travas dos scripts do servidor alugado (fase 4, trilha N, N8a ajuste 4):
//  - a trava do instalar/atualizar/restaurar/configurar-drive/cópia fora da nuvem
//    (/run/iclass-admin/atualizar.lock, descritor 9) é 0600, também a que sobrou com outro
//    modo, e nunca chega aberta a um comando rodado como outro usuário (o iclass, o
//    iclass-backup, quem rodou o sudo): com ela, um processo do IClass invadido seguraria a
//    trava e impediria toda atualização e restauração;
//  - a trava da cópia para o Drive (/var/lib/iclass/backup-drive/.trava) é 0600 (o grupo
//    iclass lê a pasta) e anota a hora em que a cópia começou; ocupada por mais de 8 horas,
//    vira falha no estado.json com o jeito de destravar, nunca silêncio.
// Na simulação (o runuser falso anota os descritores 8 e 9 que chegam abertos) e, como root,
// com o runuser de verdade e o usuário nobody.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const TOKEN = 'ab12'.repeat(16);
const CLIENTE_ID = ['123456789-teste', 'apps', 'googleusercontent', 'com'].join('.');
const CLIENTE_SEGREDO = 'GOC' + 'SPX-SegredoDoClienteDoTeste123';
const SENHA_NA_SAIDA = /^\s+([A-Z2-9]{5}(?:-[A-Z2-9]{5}){5})$/m;
const BACKUP = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');
const modo = arquivo => (fs.statSync(arquivo).mode & 0o7777).toString(8).padStart(4, '0');

async function servidorInstalado() {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const pacotes = path.join(s.topo, 'pacotes');
    const zip = await sim.criarPacote(pacotes, '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br'], { umask: '022' });
    assert.equal(r.codigo, 0, r.tudo);
    const dados = path.join(s.raiz, 'var/lib/iclass/app/dados');
    fs.mkdirSync(path.join(dados, 'runtime'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'runtime/control.token'), `${TOKEN}\n`);
    fs.mkdirSync(path.join(dados, 'backups'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'backups', BACKUP), 'zip\n');
    fs.writeFileSync(path.join(dados, 'backups', `${BACKUP}.sha256`), `${sim.sha256(Buffer.from('zip\n'))}  ${BACKUP}\n`);
    return {
        s,
        dados,
        pacote: (versao, opcoes) => sim.criarPacote(pacotes, versao, opcoes),
        trava: path.join(s.raiz, 'run/iclass-admin/atualizar.lock'),
        pastaDrive: path.join(s.raiz, 'var/lib/iclass/backup-drive'),
        travaDrive: path.join(s.raiz, 'var/lib/iclass/backup-drive/.trava'),
        estadoDrive: () => JSON.parse(ler(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json'))),
        // Linhas "fd8 <runuser ...>" e "fd9 <runuser ...>" do runuser falso.
        herdados: () => {
            const arquivo = path.join(s.estado, 'fds-herdados');
            return fs.existsSync(arquivo) ? ler(arquivo).split('\n').filter(Boolean) : [];
        },
    };
}

test('[UC-SERVIDOR-057] trava do instalar/atualizar/restaurar/cópia: 0600 e o descritor 9 nunca chega a um comando rodado como outro usuário', { skip: NO_WINDOWS }, async () => {
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone): é ele que faz a cifra dos backups');
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        // O instalar.sh, com o root na umask 022: a trava nasce 0600.
        assert.equal(modo(srv.trava), '0600');
        // A trava que sobrou com outro modo (de uma versão antiga) volta a 0600.
        fs.chmodSync(srv.trava, 0o644);
        let r = s.rodar('copia-fora-da-nuvem.sh', ['--destino', path.join(s.topo, 'copia.tgz')], { umask: '022' });
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(modo(srv.trava), '0600');

        // atualizar.sh (backup e restauração pela backup-cli como iclass, token como iclass,
        // scripts novos), com a versão nova quebrada: passa também pela volta automática.
        const zip = await srv.pacote('3.3.0', { scriptsServidor: true });
        r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_TOKEN: TOKEN, SIM_VERSOES_QUEBRADAS: '3.3.0' } });
        assert.equal(r.codigo, 3, r.tudo);
        r = s.rodar('atualizar.sh', ['--pacote', zip], { env: { SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);

        // configurar-drive.sh (rclone como iclass-backup) e a primeira cópia, que ele chama.
        const drive = path.join(s.topo, 'drive');
        const c = await s.conversar('configurar-drive.sh', [], {
            env: { ICLASS_DRIVE_TESTE_PASTA: drive },
            respostas: [
                { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` },
                { quando: SENHA_NA_SAIDA, responder: achou => `${achou[1].split('-')[5]}\n` },
            ],
        });
        assert.equal(c.codigo, 0, c.tudo);
        assert.match(c.tudo, /Cópia feita: \d+ backup\(s\) no Google Drive\./);

        // restaurar-do-drive.sh --so-conferir (rclone, sha256sum e backup-cli como outros usuários).
        r = s.rodar('restaurar-do-drive.sh', ['--so-conferir'], { env: { SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);

        const herdados = srv.herdados();
        const log = s.log();
        assert.ok(log.filter(linha => linha.startsWith('runuser ')).length > 20, 'os comandos como outro usuário rodaram');
        assert.deepEqual(herdados.filter(linha => linha.startsWith('fd9 ')), [], 'o descritor 9 (a trava) nunca chega aberto');
        // O 8 é a trava da cópia para o Drive: vai só para o rclone do backup-drive.sh.
        herdados.filter(linha => linha.startsWith('fd8 ')).forEach(linha => assert.match(linha, /^fd8 -u iclass-backup -- env HOME=\S+ XDG_CACHE_HOME=\S+ rclone /, linha));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-057] comum.sh: com o runuser de verdade, o passo como outro usuário nasce sem a trava, e a trava 0600 não reabre pelo /proc', { skip: NO_WINDOWS }, () => {
    const topo = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-trava-'));
    try {
        fs.chmodSync(topo, 0o755);
        const comoRoot = process.getuid && process.getuid() === 0;
        let usuario;
        let caminho = process.env.PATH;
        if (comoRoot) {
            assert.equal(spawnSync('runuser', ['--version']).status, 0, 'falta o runuser (util-linux)');
            assert.equal(spawnSync('id', ['nobody']).status, 0, 'falta o usuário nobody');
            usuario = 'nobody';
        } else {
            // Sem root, o próprio usuário no papel do iclass e um runuser que só roda o comando.
            usuario = os.userInfo().username;
            const bin = path.join(topo, 'bin');
            fs.mkdirSync(bin);
            fs.writeFileSync(path.join(bin, 'runuser'), '#!/usr/bin/env bash\nwhile [[ $# -gt 0 && $1 != -- ]]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 });
            caminho = `${bin}:${process.env.PATH}`;
        }
        const roteiro = [
            'set -euo pipefail',
            'source "$1"',
            'SIMULAR=1; TRAVA_DIR=$2/run-iclass-admin; TRAVA_ATUALIZACAO=$TRAVA_DIR/atualizar.lock',
            'umask 022',
            'chown() { command chown "$@" 2> /dev/null || true; }',
            'iclass_travar',
            'stat -c "trava %a" -- "$TRAVA_ATUALIZACAO"',
            // O passo como o outro usuário: quais descritores ele recebeu?
            'iclass_como "$3" bash -c \'for fd in 8 9; do [[ -e /proc/$$/fd/$fd ]] && echo "filho-com-fd$fd"; done; echo filho-ok\'',
            // Um passo que recebesse o 9 por engano (de propósito aqui, sem o iclass_como): o
            // mesmo usuário tenta reabrir a trava pelo /proc dele.
            'mkdir -m 1777 "$2/pid"',
            '(cd / && runuser -u "$3" -- bash -c \'echo $$ > "$1/pid/filho"; exec sleep 3\' passo "$2") &',
            'for _ in $(seq 1 50); do [[ -s $2/pid/filho ]] && break; sleep 0.1; done',
            'filho=$(cat "$2/pid/filho")',
            '[[ -e /proc/$filho/fd/9 ]] && echo "passo-com-fd9"',
            'if runuser -u "$3" -- bash -c "exec 7< /proc/$filho/fd/9" 2> /dev/null; then echo reabriu; else echo nao-reabriu; fi',
            'kill "$filho" 2> /dev/null || true',
            'wait',
        ].join('\n');
        const r = spawnSync('bash', ['-c', roteiro, 'teste', path.join(sim.PASTA_SCRIPTS, 'comum.sh'), topo, usuario], { encoding: 'utf8', env: { ...process.env, PATH: caminho } });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /^trava 600$/m);
        assert.match(r.stdout, /^filho-ok$/m);
        assert.doesNotMatch(r.stdout, /filho-com-fd9/);
        assert.match(r.stdout, /^passo-com-fd9$/m, 'o passo de propósito recebeu o 9');
        if (comoRoot) assert.match(r.stdout, /^nao-reabriu$/m, 'o nobody não reabre a trava 0600 do root pelo /proc');
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});

const livre = arquivo => spawnSync('flock', ['-n', arquivo, 'true']).status === 0;
const esperarQue = async (condicao, mensagem) => {
    for (let i = 0; i < 200; i++) {
        if (condicao()) return;
        await new Promise(ok => setTimeout(ok, 50));
    }
    assert.fail(mensagem);
};

// Segura a trava do Drive como outro processo, até liberar(). O flock -o fecha a trava no
// sleep: só o próprio flock a segura, e ela solta quando ele sai.
async function segurarTrava(arquivo) {
    const filho = spawn('flock', ['-o', arquivo, 'sleep', '30'], { stdio: 'ignore' });
    await esperarQue(() => !livre(arquivo), 'a trava não foi pega');
    return {
        liberar: async () => {
            try { filho.kill('SIGKILL'); } catch { /* já saiu */ }
            await esperarQue(() => livre(arquivo), 'a trava não soltou');
        },
    };
}

test('[UC-SERVIDOR-057] backup-drive.sh: trava 0600 com a hora do começo; ocupada por mais de 8 horas vira falha no estado.json, nunca silêncio', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    let segura = null;
    try {
        // Uma cópia que roda normal (ainda sem o Drive configurado): a trava fica 0600, com a hora.
        fs.writeFileSync(srv.travaDrive, '');
        fs.chmodSync(srv.travaDrive, 0o640);
        const antes = Math.floor(Date.now() / 1000);
        let r = s.rodar('backup-drive.sh', [], { umask: '022' });
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(modo(srv.travaDrive), '0600');
        const hora = Number(ler(srv.travaDrive).trim());
        assert.ok(hora >= antes && hora <= antes + 60, `hora anotada: ${hora}`);
        assert.equal(srv.estadoDrive().situacao, 'nao-configurado');

        // Ocupada por uma cópia que começou há 1 hora: esta não faz nada e diz desde quando.
        fs.writeFileSync(srv.travaDrive, `${Math.floor(Date.now() / 1000) - 3600}\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Outra cópia para o Drive já está rodando \(começou em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} UTC\); esta não faz nada\./);
        assert.equal(srv.estadoDrive().situacao, 'nao-configurado', 'o estado não muda');
        await segura.liberar();

        // Ocupada por uma cópia que começou há 9 horas: presa. Falha (código 1), com o estado
        // "falhou", a etapa "trava" e o jeito de destravar.
        const inicio = Math.floor(Date.now() / 1000) - 9 * 3600;
        fs.writeFileSync(srv.travaDrive, `${inicio}\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        const data = new Date(inicio * 1000);
        const quando = `${String(data.getUTCDate()).padStart(2, '0')}/${String(data.getUTCMonth() + 1).padStart(2, '0')}/${data.getUTCFullYear()} ${String(data.getUTCHours()).padStart(2, '0')}:${String(data.getUTCMinutes()).padStart(2, '0')} UTC`;
        const estado = srv.estadoDrive();
        assert.equal(estado.situacao, 'falhou');
        assert.equal(estado.etapa, 'trava');
        assert.equal(estado.mensagem, `A cópia para o Google Drive não rodou: outra cópia começou em ${quando} e não terminou (mais de 8 horas). Ela está presa (sem conexão com o Google, ou parada no meio) e segura a vez das outras. Fora do horário de aula, pare a cópia presa com: sudo systemctl stop iclass-backup-drive.service e sudo pkill -u iclass-backup (ou reinicie o servidor: sudo reboot). Depois copie de novo: sudo /opt/iclass/scripts/backup-drive.sh`);
        assert.match(r.erro, /^ERRO: A cópia para o Google Drive não rodou: outra cópia começou em /m);
        assert.equal(ler(srv.travaDrive).trim(), String(inicio), 'a hora de quem está com a trava fica como estava');
        await segura.liberar();
        segura = null;

        // Solta, a próxima cópia roda normal.
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(srv.estadoDrive().situacao, 'nao-configurado');

        // Trava que é um link: recusada, com falha no estado (nada é escrito no alvo).
        const alvo = path.join(s.topo, 'alvo.txt');
        fs.writeFileSync(alvo, 'NAO-MEXER\n');
        fs.rmSync(srv.travaDrive);
        fs.symlinkSync(alvo, srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        assert.equal(srv.estadoDrive().etapa, 'trava');
        assert.match(srv.estadoDrive().mensagem, /é um link \(atalho\)/);
        assert.equal(ler(alvo), 'NAO-MEXER\n');
    } finally {
        if (segura) await segura.liberar();
        s.apagar();
    }
});
