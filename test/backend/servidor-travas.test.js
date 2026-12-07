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
        // A hora do começo e de onde veio a cópia ("mao": no terminal; o timer anota "horario").
        const anotada = /^(\d+) mao\n$/.exec(ler(srv.travaDrive));
        assert.ok(anotada, ler(srv.travaDrive));
        const hora = Number(anotada[1]);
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
        // Sem "pkill -u iclass-backup" (pararia também o rclone de uma restauração): o
        // --destravar para só quem segura a trava.
        assert.equal(estado.mensagem, `A cópia para o Google Drive não rodou: outra cópia começou em ${quando} e não terminou (mais de 8 horas). Ela está presa (sem conexão com o Google, ou parada no meio) e segura a vez das outras. Pare a cópia presa com: sudo /opt/iclass/scripts/backup-drive.sh --destravar (ele mostra o que vai parar e pede confirmação). Depois copie de novo: sudo /opt/iclass/scripts/backup-drive.sh`);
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

const dataUtc = segundos => {
    const d = new Date(segundos * 1000);
    const dois = n => String(n).padStart(2, '0');
    return `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())} UTC`;
};
const agora = () => Math.floor(Date.now() / 1000);

test('[UC-SERVIDOR-057] backup-drive.sh: trava ocupada sem hora que sirva (vazia, estragada, no futuro) conta de agora; a rodada à mão tem 48 horas antes de virar presa', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    let segura = null;
    try {
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        const estadoAntes = ler(path.join(srv.pastaDrive, 'estado.json'));

        // Vazia (a trava de uma versão antiga, que a abria apagando), estragada ou no futuro
        // (relógio corrigido para trás): a hora de agora fica anotada, e esta cópia não faz nada.
        // Com zero na frente ("0912345678"), a conta do bash erraria a base: também não serve.
        for (const conteudo of ['', 'abc\n', `${agora() + 30 * 86400}\n`, '0912345678 horario\n']) {
            fs.writeFileSync(srv.travaDrive, conteudo);
            segura = await segurarTrava(srv.travaDrive);
            const antes = agora();
            r = s.rodar('backup-drive.sh');
            assert.equal(r.codigo, 0, r.tudo);
            assert.match(r.saida, /^Outra cópia para o Drive já está rodando \(sem a hora do começo: conta a partir de agora, \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} UTC\); esta não faz nada\.$/m);
            const anotada = /^(\d+) desconhecida\n$/.exec(ler(srv.travaDrive));
            assert.ok(anotada, JSON.stringify(ler(srv.travaDrive)));
            assert.ok(Number(anotada[1]) >= antes && Number(anotada[1]) <= antes + 60, anotada[1]);
            assert.equal(ler(path.join(srv.pastaDrive, 'estado.json')), estadoAntes, 'o estado não muda');
            await segura.liberar();
        }

        // Com a hora anotada assim, a mensagem diz que é a hora em que a cópia foi vista
        // rodando, não a do começo.
        const vista = agora() - 3600;
        fs.writeFileSync(srv.travaDrive, `${vista} desconhecida\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`^Outra cópia para o Drive já está rodando \\(sem a hora do começo; vista rodando desde ${dataUtc(vista)}\\); esta não faz nada\\.$`, 'm'));
        assert.doesNotMatch(r.saida, /começou em/);
        await segura.liberar();

        // 8 horas depois de anotada: presa (nunca silêncio para sempre).
        const anotadaHa9 = agora() - 9 * 3600;
        fs.writeFileSync(srv.travaDrive, `${anotadaHa9} desconhecida\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        assert.equal(srv.estadoDrive().etapa, 'trava');
        assert.equal(srv.estadoDrive().mensagem, `A cópia para o Google Drive não rodou: outra cópia está rodando sem terminar desde pelo menos ${dataUtc(anotadaHa9)} (mais de 8 horas; a hora do começo dela não ficou anotada). Ela está presa (sem conexão com o Google, ou parada no meio) e segura a vez das outras. Pare a cópia presa com: sudo /opt/iclass/scripts/backup-drive.sh --destravar (ele mostra o que vai parar e pede confirmação). Depois copie de novo: sudo /opt/iclass/scripts/backup-drive.sh`);
        await segura.liberar();
        const estadoPresa = ler(path.join(srv.pastaDrive, 'estado.json'));

        // Rodada à mão (o primeiro envio grande, no terminal) há 9 horas: ainda não está presa.
        const inicioMao = agora() - 9 * 3600;
        fs.writeFileSync(srv.travaDrive, `${inicioMao} mao\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`^Outra cópia para o Drive, rodada à mão, já está rodando \\(começou em ${dataUtc(inicioMao)}\\); esta não faz nada\\.$`, 'm'));
        assert.equal(ler(path.join(srv.pastaDrive, 'estado.json')), estadoPresa, 'o estado não muda');
        assert.equal(ler(srv.travaDrive), `${inicioMao} mao\n`, 'a hora de quem está com a trava fica');
        await segura.liberar();

        // Rodada à mão há 49 horas: presa, com o aviso de deixar terminar se ainda estiver
        // copiando no terminal, e o --destravar (nunca o pkill).
        const inicioVelho = agora() - 49 * 3600;
        fs.writeFileSync(srv.travaDrive, `${inicioVelho} mao\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        const estado = srv.estadoDrive();
        assert.equal(estado.situacao, 'falhou');
        assert.equal(estado.etapa, 'trava');
        assert.equal(estado.mensagem, `A cópia para o Google Drive não rodou: uma cópia rodada à mão (configurar-drive.sh ou backup-drive.sh, no terminal) começou em ${dataUtc(inicioVelho)} e não terminou (mais de 48 horas). Se ela ainda está copiando no terminal de quem a rodou, deixe terminar: as cópias do horário voltam sozinhas depois dela. Se não está, ela ficou presa e segura a vez das outras: pare a cópia presa com sudo /opt/iclass/scripts/backup-drive.sh --destravar (ele mostra o que vai parar e pede confirmação) e depois copie de novo: sudo /opt/iclass/scripts/backup-drive.sh`);
        assert.doesNotMatch(`${r.tudo}${estado.mensagem}`, /pkill/);
        await segura.liberar();

        // A do horário (a unidade do systemd põe o INVOCATION_ID) anota "horario"; presa com 9 horas.
        r = s.rodar('backup-drive.sh', [], { env: { INVOCATION_ID: 'a1b2c3' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(ler(srv.travaDrive), /^\d+ horario\n$/);
        fs.writeFileSync(srv.travaDrive, `${agora() - 9 * 3600} horario\n`);
        segura = await segurarTrava(srv.travaDrive);
        r = s.rodar('backup-drive.sh', [], { env: { INVOCATION_ID: 'd4e5f6' } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(srv.estadoDrive().mensagem, /^A cópia para o Google Drive não rodou: outra cópia começou em .* \(mais de 8 horas\)\. Ela está presa/);
    } finally {
        if (segura) await segura.liberar();
        s.apagar();
    }
});

// Corrida: um processo pega a trava com a hora que sobrou da cópia anterior (que terminou bem)
// e só faz a parte dele ("escrever": grava a hora nova, como a cópia que acabou de começar;
// "soltar": solta, como o --destravar que olha se a trava está livre) quando a cópia que achou a
// trava ocupada olha de novo. O "sleep" falso, no PATH só da cópia, avisa a hora em que ela
// espera para olhar de novo; sem essa espera, a cópia lia a hora velha e dava a outra por presa.
function quemAcabouDePegar(trava, velha, aviso, depois) {
    const roteiro = [
        'exec 8<> "$1"; flock 8; printf "%s" "$2" > "$1"; : > "$3.pegou"',
        'while [ ! -e "$3" ]; do sleep 0.05; done',
        'if [ "$4" = soltar ]; then exit 0; fi',
        'printf "%s horario\\n" "$(date -u +%s)" > "$1"; exec sleep 60',
    ].join('\n');
    const filho = spawn('bash', ['-c', roteiro, 'pegou', trava, velha, aviso, depois], { stdio: 'ignore' });
    const saiu = new Promise(resolve => filho.on('exit', (codigo, sinal) => resolve(sinal || codigo)));
    return { filho, saiu, matar: () => { try { filho.kill('SIGKILL'); } catch { /* já saiu */ } } };
}

function sleepQueAvisa(pasta, aviso) {
    const real = spawnSync('bash', ['-c', 'command -v sleep'], { encoding: 'utf8' }).stdout.trim();
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, 'sleep'), `#!/usr/bin/env bash\n: > '${aviso}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
}

test('[UC-SERVIDOR-057] backup-drive.sh: a trava com a hora da cópia anterior não vira "presa" quando outra cópia acabou de pegar a trava (ou o --destravar olhou por um instante)', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    const pastaSleep = path.join(s.topo, 'bin-sleep');
    const aviso = path.join(s.topo, 'olhou-de-novo');
    sleepQueAvisa(pastaSleep, aviso);
    const env = { INVOCATION_ID: 'c0ffee', PATH: `${pastaSleep}:${s.bin}:${process.env.PATH}` };
    let outra = null;
    try {
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        const estadoAntes = ler(path.join(srv.pastaDrive, 'estado.json'));
        const ontem = `${agora() - 24 * 3600} horario\n`;

        // A cópia de ontem terminou bem e deixou a hora dela; a de agora pegou a trava e ainda
        // vai gravar a hora dela. Quem chega nessa hora não faz nada, sem alarme falso.
        for (const velha of [ontem, '']) {
            fs.rmSync(aviso, { force: true });
            fs.rmSync(`${aviso}.pegou`, { force: true });
            outra = quemAcabouDePegar(srv.travaDrive, velha, aviso, 'escrever');
            await esperarQue(() => fs.existsSync(`${aviso}.pegou`), 'a outra cópia não pegou a trava');
            r = s.rodar('backup-drive.sh', [], { env });
            assert.equal(r.codigo, 0, r.tudo);
            assert.match(r.saida, /^Outra cópia para o Drive já está rodando \(começou em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} UTC\); esta não faz nada\.$/m);
            assert.doesNotMatch(r.tudo, /presa|não terminou|desconhecida|sem a hora/);
            assert.equal(ler(path.join(srv.pastaDrive, 'estado.json')), estadoAntes, 'o estado não muda');
            assert.match(ler(srv.travaDrive), /^\d+ horario\n$/, 'a hora de quem está com a trava fica');
            outra.matar();
            await outra.saiu;
            outra = null;
        }

        // O --destravar pegou a trava por um instante (para ver se ela está livre): esta cópia
        // espera, pega a trava e copia.
        fs.rmSync(aviso, { force: true });
        fs.rmSync(`${aviso}.pegou`, { force: true });
        outra = quemAcabouDePegar(srv.travaDrive, ontem, aviso, 'soltar');
        await esperarQue(() => fs.existsSync(`${aviso}.pegou`), 'o --destravar não pegou a trava');
        r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(await outra.saiu, 0);
        outra = null;
        assert.doesNotMatch(r.tudo, /presa|não terminou|já está rodando/);
        assert.equal(srv.estadoDrive().situacao, 'nao-configurado');
        assert.match(ler(srv.travaDrive), /^\d+ horario\n$/);
        assert.notEqual(ler(srv.travaDrive), ontem, 'a hora nova é desta cópia');
    } finally {
        if (outra) outra.matar();
        s.apagar();
    }
});

// Um processo que segura a trava do Drive como a cópia (o descritor 8 fica aberto no sleep,
// como no rclone que herda o 8). ignorarTerm: um que só sai com KILL.
function copiaQueSegura(trava, conteudo, { ignorarTerm = false } = {}) {
    const roteiro = `${ignorarTerm ? 'trap "" TERM; ' : ''}exec 8<> "$1"; flock 8; printf '%s' "$2" > "$1"; exec sleep 60`;
    const filho = spawn('bash', ['-c', roteiro, 'copia', trava, conteudo], { stdio: 'ignore' });
    const saiu = new Promise(resolve => filho.on('exit', (codigo, sinal) => resolve(sinal || codigo)));
    return { filho, saiu, vivo: () => filho.exitCode === null && filho.signalCode === null };
}

test('[UC-SERVIDOR-057] backup-drive.sh --destravar: mostra e para só quem segura a trava (nunca outro processo do iclass-backup), pede PARAR, e a cópia seguinte roda', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    const outros = [];
    try {
        // Sem trava, ou com ela livre: nada a fazer.
        fs.rmSync(srv.travaDrive, { force: true });
        let r = s.rodar('backup-drive.sh', ['--destravar']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Nenhuma cópia para o Google Drive está rodando \(ainda não há trava\)\. Nada a fazer\./);
        fs.writeFileSync(srv.travaDrive, '');
        r = s.rodar('backup-drive.sh', ['--destravar']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /A trava da cópia para o Google Drive está livre: nenhuma cópia está rodando\. Nada a fazer\./);
        assert.equal(r.codigo, 0);
        // Opções que não andam juntas.
        assert.equal(s.rodar('backup-drive.sh', ['--destravar', '--retomar']).codigo, 2);

        // Uma cópia rodada à mão, presa há 50 horas, e outro processo do mesmo usuário (o rclone
        // de uma restauração, por exemplo) que não está com a trava.
        const inicio = agora() - 50 * 3600;
        const presa = copiaQueSegura(srv.travaDrive, `${inicio} mao\n`);
        await esperarQue(() => !livre(srv.travaDrive), 'a cópia presa não pegou a trava');
        const outro = spawn('sleep', ['60'], { stdio: 'ignore' });
        outros.push(outro);

        // Sem PARAR: cancela e não para nada.
        r = s.rodar('backup-drive.sh', ['--destravar'], { input: 'nao\n' });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.saida, new RegExp(`A cópia que segura a trava foi rodada à mão \\(no terminal\\) e começou em ${dataUtc(inicio)}\\. Se ela ainda está copiando no terminal de alguém, cancele aqui e deixe terminar\\.`));
        assert.match(r.saida, new RegExp(`^ *${presa.filho.pid} +\\S+ sleep 60$`, 'm'), 'mostra o processo que segura a trava');
        assert.doesNotMatch(r.saida, new RegExp(`^ *${outro.pid} `, 'm'), 'e só ele');
        assert.match(r.saida, /Cancelado\. Nada foi parado\./);
        assert.ok(presa.vivo());
        assert.equal(livre(srv.travaDrive), false);

        // Com PARAR: para a unidade e só quem segura a trava; a trava solta.
        s.limparLog();
        r = s.rodar('backup-drive.sh', ['--destravar'], { input: 'PARAR\n' });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Pronto: a cópia presa parou e a trava está livre\. Copie de novo agora: sudo \/opt\/iclass\/scripts\/backup-drive\.sh/);
        assert.equal(await presa.saiu, 'SIGTERM');
        assert.ok(livre(srv.travaDrive));
        assert.ok(s.log().includes('systemctl stop iclass-backup-drive.service'), s.log().join('\n'));
        assert.equal(outro.exitCode, null, 'o outro processo do mesmo usuário continua');
        assert.equal(outro.signalCode, null);

        // A seguinte roda normal.
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(ler(srv.travaDrive), /^\d+ mao\n$/);

        // Uma que não sai com TERM leva KILL depois de 10 segundos (--sim: sem perguntar).
        const teimosa = copiaQueSegura(srv.travaDrive, `${agora() - 9 * 3600} horario\n`, { ignorarTerm: true });
        await esperarQue(() => !livre(srv.travaDrive), 'a cópia teimosa não pegou a trava');
        r = s.rodar('backup-drive.sh', ['--destravar', '--sim']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(await teimosa.saiu, 'SIGKILL');
        assert.ok(livre(srv.travaDrive));
    } finally {
        outros.forEach(filho => { try { filho.kill('SIGKILL'); } catch { /* já saiu */ } });
        s.apagar();
    }
});
