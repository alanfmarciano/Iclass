// Scripts do servidor alugado (fase 4, trilha N, N8a): qualidade dos arquivos de
// scripts/servidor (shellcheck, bash -n, set -euo pipefail, LF, bit de execução), o contrato
// das unidades do systemd, do Caddyfile e do iclass.env com o modo servidor, o
// iclass-iniciar.sh (o ExecStart do systemd), o filtro que esconde os segredos da saída do
// rclone e a trava da simulação, que nunca deixa um teste mexer no sistema de verdade. Os
// scripts são bash para Ubuntu: não rodam no Windows (e só lá estes testes pulam).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const PASTA = sim.PASTA_SCRIPTS;
const ler = nome => fs.readFileSync(path.join(PASTA, nome), 'utf8');
const scriptsSh = () => fs.readdirSync(PASTA).filter(nome => nome.endsWith('.sh')).sort();

// Diretivas "Chave=valor" de uma unidade do systemd (a última vale, como no systemd).
function diretivas(texto) {
    const mapa = new Map();
    texto.split('\n').forEach(linha => {
        const achou = /^([A-Za-z]+)=(.*)$/.exec(linha.trim());
        if (achou) mapa.set(achou[1], achou[2].trim());
    });
    return mapa;
}

test('[UC-SERVIDOR-054] shellcheck sem nenhum aviso em todos os scripts do servidor', { skip: NO_WINDOWS }, () => {
    // Sem o shellcheck o teste falha (não pula): é a conferência dos scripts.
    assert.ok(sim.shellcheckDisponivel(), 'falta o shellcheck neste computador (apt install shellcheck)');
    const resultado = spawnSync('shellcheck', ['-x', '-s', 'bash', '-P', 'SCRIPTDIR', ...scriptsSh().map(nome => path.join(PASTA, nome))], { encoding: 'utf8' });
    assert.equal(resultado.status, 0, `${resultado.stdout}${resultado.stderr}`);
});

test('[UC-SERVIDOR-054] cada script: bash -n, cabeçalho, set -euo pipefail, LF e o bit de execução certo', { skip: NO_WINDOWS }, () => {
    const lista = scriptsSh();
    assert.deepEqual(lista, ['atualizar.sh', 'backup-drive.sh', 'comum.sh', 'configurar-drive.sh', 'copia-fora-da-nuvem.sh', 'iclass-iniciar.sh', 'instalar.sh', 'nomes.sh', 'restaurar-do-drive.sh']);
    lista.forEach(nome => {
        const texto = ler(nome);
        const sintaxe = spawnSync('bash', ['-n', path.join(PASTA, nome)], { encoding: 'utf8' });
        assert.equal(sintaxe.status, 0, `${nome}: ${sintaxe.stderr}`);
        const modo = fs.statSync(path.join(PASTA, nome)).mode & 0o777;
        if (nome === 'comum.sh' || nome === 'nomes.sh') {
            // Carregados com "source" (o nomes.sh pelo comum.sh): não rodam sozinhos.
            assert.match(texto, /^# shellcheck shell=bash\n/, nome);
            if (nome === 'comum.sh') assert.match(texto, /^shopt -s inherit_errexit$/m, nome);
            assert.equal(modo & 0o111, 0, `${nome} não é executável`);
        } else {
            assert.match(texto, /^#!\/usr\/bin\/env bash\n/, nome);
            assert.match(texto, /^set -euo pipefail$/m, nome);
            assert.equal(modo & 0o111, 0o111, `${nome} precisa ser executável (chmod +x)`);
        }
    });
    fs.readdirSync(PASTA).forEach(nome => {
        assert.equal(fs.readFileSync(path.join(PASTA, nome)).includes(0x0d), false, `${nome} tem CRLF: o bash do servidor quebra com \\r`);
    });
});

test('[UC-SERVIDOR-054] nenhum script do servidor passa de 800 linhas (a R8 também para os .sh: o comum.sh carrega o nomes.sh)', { skip: NO_WINDOWS }, () => {
    scriptsSh().forEach(nome => {
        const linhas = ler(nome).split('\n').length - 1;
        assert.ok(linhas <= 800, `${nome} tem ${linhas} linhas (máximo 800)`);
    });
    assert.match(ler('comum.sh'), /^source "\$\(dirname -- "\$\{BASH_SOURCE\[0\]\}"\)\/nomes\.sh"$/m);
});

test('[UC-SERVIDOR-054] o comum.sh lista todo arquivo da pasta (o instalar.sh copia tudo para /opt/iclass/scripts)', { skip: NO_WINDOWS }, () => {
    const texto = ler('comum.sh');
    const lista = nome => (new RegExp(`^readonly -a ${nome}=\\(([^)]*)\\)$`, 'm').exec(texto) || [])[1].split(/\s+/).filter(Boolean);
    const copiados = [...lista('ICLASS_ARQUIVOS_SCRIPTS'), ...lista('ICLASS_ARQUIVOS_MODELOS')].sort();
    assert.deepEqual(copiados, fs.readdirSync(PASTA).sort());
    assert.deepEqual(lista('ICLASS_UNIDADES'), ['iclass.service', 'iclass-backup-drive.service', 'iclass-backup-drive.timer']);
});

test('[UC-SERVIDOR-054] iclass.service: usuário próprio, endurecido, só escreve nas pastas de dados', { skip: NO_WINDOWS }, () => {
    const unidade = diretivas(ler('iclass.service'));
    const esperado = {
        User: 'iclass',
        Group: 'iclass',
        EnvironmentFile: '/etc/iclass/iclass.env',
        ExecStart: '/opt/iclass/scripts/iclass-iniciar.sh',
        Restart: 'on-failure',
        RestartPreventExitStatus: '2 3',
        KillMode: 'mixed',
        NoNewPrivileges: 'true',
        ProtectSystem: 'strict',
        ProtectHome: 'true',
        PrivateTmp: 'true',
        PrivateDevices: 'true',
        ProtectKernelTunables: 'true',
        ProtectKernelModules: 'true',
        ProtectControlGroups: 'true',
        RestrictSUIDSGID: 'true',
        RestrictNamespaces: 'true',
        LockPersonality: 'true',
        CapabilityBoundingSet: '',
        UMask: '0027',
        // Uma pasta só, com as três pastas de dados dentro (servidor-restaurar-tela.test.js).
        ReadWritePaths: '/var/lib/iclass/app',
    };
    Object.entries(esperado).forEach(([chave, valor]) => assert.equal(unidade.get(chave), valor, chave));
    assert.match(unidade.get('RestrictAddressFamilies'), /AF_INET\b.*AF_INET6.*AF_UNIX/);
    assert.match(unidade.get('SystemCallFilter'), /@system-service/);
    // Rede só com o próprio servidor (o Caddy e os scripts): nada de conexão para fora nem
    // de fora, mesmo que um dia o IClass escute em outro endereço.
    assert.equal(unidade.get('IPAddressDeny'), 'any');
    assert.equal(unidade.get('IPAddressAllow'), 'localhost');
    assert.doesNotMatch(ler('iclass.service'), /TEST_MODE|\bUser=root\b/);
    // As pastas de dados do iclass.env ficam dentro da pasta de escrita (e nada de /opt nem /etc).
    const env = ler('iclass.env.modelo');
    ['ICLASS_DATA_DIR', 'ICLASS_CONTENT_DIR', 'ICLASS_ARCHIVE_DIR'].forEach(chave => {
        const valor = new RegExp(`^${chave}=(.+)$`, 'm').exec(env)[1];
        assert.equal(path.posix.dirname(valor), unidade.get('ReadWritePaths'), chave);
    });
});

test('[UC-SERVIDOR-054] cópia para o Drive: serviço do iclass-backup endurecido e timer duas vezes por dia', { skip: NO_WINDOWS }, () => {
    const servico = diretivas(ler('iclass-backup-drive.service'));
    assert.equal(servico.get('Type'), 'oneshot');
    assert.equal(servico.get('User'), 'iclass-backup');
    assert.equal(servico.get('SupplementaryGroups'), 'iclass');
    assert.equal(servico.get('ExecStart'), '/opt/iclass/scripts/backup-drive.sh');
    assert.equal(servico.get('ProtectSystem'), 'strict');
    assert.equal(servico.get('NoNewPrivileges'), 'true');
    assert.equal(servico.get('ReadWritePaths'), '/var/lib/iclass/backup-drive /etc/iclass/rclone');
    const timer = ler('iclass-backup-drive.timer');
    assert.equal((timer.match(/^OnCalendar=/gm) || []).length, 2);
    assert.match(timer, /^Persistent=true$/m);
    assert.match(timer, /^Unit=iclass-backup-drive\.service$/m);
    assert.match(timer, /^WantedBy=timers\.target$/m);
});

test('[UC-SERVIDOR-054] iclass.env.modelo segue o contrato do modo servidor (e nunca TEST_MODE)', { skip: NO_WINDOWS }, () => {
    const env = ler('iclass.env.modelo');
    ['ICLASS_MODO=servidor', 'ICLASS_URL_PUBLICA=https://@DOMINIO@', 'ICLASS_HOST=127.0.0.1', 'PORT=3000',
        'ICLASS_DATA_DIR=/var/lib/iclass/app/dados', 'ICLASS_CONTENT_DIR=/var/lib/iclass/app/conteudo',
        'ICLASS_ARCHIVE_DIR=/var/lib/iclass/app/cursos-arquivados', 'TZ=@FUSO@', 'ICLASS_EMAIL_AVISOS=@EMAIL@',
        'ICLASS_DRIVE_ESTADO=/var/lib/iclass/backup-drive/estado.json', 'ICLASS_DRIVE_GUARDAR_DIAS=90']
        .forEach(linha => assert.ok(env.split('\n').includes(linha), linha));
    assert.doesNotMatch(env, /^\s*TEST_MODE\s*=/m);
    const caddy = ler('Caddyfile.modelo');
    assert.match(caddy, /^# IClass: gerado pelo instalar\.sh/);
    assert.match(caddy, /^\s*email @EMAIL@$/m);
    assert.match(caddy, /^@DOMINIO@ \{$/m);
    assert.match(caddy, /reverse_proxy 127\.0\.0\.1:@PORTA@/);
    assert.match(caddy, /keepalive 2m/);
    // HTTPS automático: nada de site http:// nem certificado próprio.
    assert.doesNotMatch(caddy, /http:\/\/|tls internal|auto_https off/);
    // Sem a API de administração do Caddy (localhost:2019, sem senha).
    assert.match(caddy, /^\{\n(?:.*\n)*?\s*admin off\n\}$/m);
    // A rota de controle do IClass não sai para a internet: 404 antes do reverse_proxy.
    assert.match(caddy, /^\s*@controle path \/api\/system\/control \/api\/system\/control\/\*$/m);
    assert.match(caddy, /^\s*respond @controle 404$/m);
    assert.ok(caddy.indexOf('respond @controle 404') < caddy.indexOf('reverse_proxy'));
    // O IClass vê o endereço da conexão (o Caddy põe X-Forwarded-For); um X-Real-IP ou um
    // Forwarded mandado pelo próprio visitante é tirado. E a resposta não diz quais programas
    // o servidor usa.
    const repasse = /reverse_proxy 127\.0\.0\.1:@PORTA@ \{([^}]*)\}/.exec(caddy)[1];
    assert.match(repasse, /^\s*header_up -X-Real-IP$/m);
    assert.match(repasse, /^\s*header_up -Forwarded$/m);
    assert.match(caddy, /^\s*-Server$/m);
    assert.match(caddy, /^\s*-X-Powered-By$/m);
    // Os mesmos cabeçalhos (HSTS, sem Server nem X-Powered-By) também nas respostas de erro do
    // próprio Caddy (o IClass desligado dá 502): um trecho importado no site e no handle_errors.
    const trecho = /^\(cabecalhos\) \{\n([^]*?)\n\}$/m.exec(caddy);
    assert.ok(trecho, 'trecho (cabecalhos)');
    assert.match(trecho[1], /Strict-Transport-Security "max-age=31536000"/);
    assert.match(trecho[1], /^\s*-Server$/m);
    const site = /^@DOMINIO@ \{\n([^]*)\n\}\n?$/m.exec(caddy)[1];
    assert.match(site, /^\timport cabecalhos$/m);
    const erros = /^\thandle_errors \{\n([^]*?)\n\t\}$/m.exec(site);
    assert.ok(erros, 'handle_errors no site');
    assert.match(erros[1], /^\s*import cabecalhos$/m);
    assert.match(erros[1], /respond @iclass_fora "O IClass está reiniciando/);
    // O registro do Caddy (journal) nunca leva o endereço pedido (pode ter ?access=), os
    // cabeçalhos (sessões) nem o IP de quem pediu: o registro de erro do 502 levava.
    const registro = /^\tlog default \{\n([^]*?)\n\t\}$/m.exec(caddy);
    assert.ok(registro, 'log default no bloco global');
    ['request>uri delete', 'request>headers delete', 'request>remote_ip delete', 'request>remote_port delete']
        .forEach(campo => assert.match(registro[1], new RegExp(`^\\s*${campo}$`, 'm'), campo));
    assert.doesNotMatch(caddy.replace(/^\s*#.*$/gm, ''), /^\s*log\s*(\{|$)/m, 'nenhum registro de acesso no site');
});

test('[UC-SERVIDOR-054] o root nunca segue link na pasta de outro usuário: todo chown é -h (ou -R root:root numa pasta do root) e o backup-drive.sh nunca segue link', { skip: NO_WINDOWS }, () => {
    scriptsSh().forEach(nome => {
        ler(nome).split('\n').forEach((linha, i) => {
            const codigo = linha.replace(/^\s*#.*$/, '');
            if (!/(^|[\s;&|(])chown\s/.test(codigo) || /iclass_exigir_falsos/.test(codigo)) return;
            assert.match(codigo, /chown (-h -- |-R root:root )/, `${nome}:${i + 1}: ${linha.trim()}`);
        });
    });
    const copia = ler('backup-drive.sh').split('\n').filter(linha => !/^\s*#/.test(linha)).join('\n');
    // As chamadas do rclone (com as linhas continuadas por "\") e as opções comuns delas.
    const chamadas = copia.replace(/\\\n\s*/g, ' ').split('\n').filter(linha => /(rodar_rclone|iclass_rclone|OPCOES=)/.test(linha));
    assert.ok(chamadas.length >= 5, chamadas.join('\n'));
    chamadas.forEach(linha => assert.doesNotMatch(linha, /\s(-L|--copy-links|--links|-l)(\s|$)/, `o rclone nunca segue nem copia links: ${linha.trim()}`));
    assert.match(copia, /--one-file-system/);
    assert.match(copia, /--filter '- rclone\.conf\*'/);
});

test('[UC-SERVIDOR-054] iclass-iniciar.sh liga o supervisor da versão do versao-atual.txt e recusa ponteiro ruim com o código 2', { skip: NO_WINDOWS }, () => {
    const topo = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-iniciar-'));
    try {
        const versao = path.join(topo, '3.2.0');
        fs.mkdirSync(path.join(versao, 'node'), { recursive: true });
        fs.mkdirSync(path.join(versao, 'backend'));
        fs.writeFileSync(path.join(versao, 'backend', 'supervisor.js'), '');
        fs.writeFileSync(path.join(versao, 'node', 'node'), '#!/usr/bin/env bash\nprintf "node %s | pasta=%s" "$*" "$PWD"\n', { mode: 0o755 });
        const rodar = () => spawnSync('bash', [path.join(PASTA, 'iclass-iniciar.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, ICLASS_PROGRAMA_DIR: topo } });
        let resultado = rodar();
        assert.equal(resultado.status, 2);
        assert.match(resultado.stderr, /versao-atual\.txt/);
        fs.writeFileSync(path.join(topo, 'versao-atual.txt'), '../../etc\n');
        assert.equal(rodar().status, 2);
        fs.writeFileSync(path.join(topo, 'versao-atual.txt'), '3.2.0\n');
        resultado = rodar();
        assert.equal(resultado.status, 0, resultado.stderr);
        assert.equal(resultado.stdout, `node ${path.join(versao, 'backend', 'supervisor.js')} | pasta=${versao}`);
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});

test('[UC-SERVIDOR-054] a simulação recusa rodar sem os comandos falsos ou com a raiz de verdade', { skip: NO_WINDOWS }, async () => {
    const s = sim.criarSimulacao();
    try {
        const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
        const argumentos = ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br'];
        let r = s.rodar('instalar.sh', argumentos, { env: { ICLASS_RAIZ: '/' } });
        assert.equal(r.codigo, 2);
        assert.match(r.erro, /ICLASS_RAIZ=\/ não é simulação/);
        // Sem a pasta dos falsos na frente do PATH: recusa antes de qualquer comando.
        const vazia = path.join(s.topo, 'vazia');
        fs.mkdirSync(vazia);
        r = s.rodar('instalar.sh', argumentos, { env: { PATH: process.env.PATH, ICLASS_SIM_BIN: vazia } });
        assert.equal(r.codigo, 2);
        assert.match(r.erro, /sem o comando falso "apt-get"/);
        for (const script of ['atualizar.sh', 'restaurar-do-drive.sh']) {
            r = s.rodar(script, ['--ultimo'].filter(() => script === 'restaurar-do-drive.sh'), { env: { PATH: process.env.PATH, ICLASS_SIM_BIN: vazia } });
            assert.equal(r.codigo, 2, script);
            assert.match(r.erro, /sem o comando falso "systemctl"/, script);
        }
        r = s.rodar('configurar-drive.sh', [], { env: { PATH: process.env.PATH, ICLASS_SIM_BIN: vazia } });
        assert.equal(r.codigo, 2);
        assert.match(r.erro, /sem o comando falso "chown"/);
        r = s.rodar('backup-drive.sh', [], { env: { PATH: process.env.PATH, ICLASS_SIM_BIN: vazia } });
        assert.equal(r.codigo, 2);
        assert.match(r.erro, /sem o comando falso "runuser"/);
        assert.deepEqual(s.log(), []);
        assert.deepEqual(fs.readdirSync(s.raiz), ['etc']);
        // Opção errada: código 2 e a ajuda.
        r = s.rodar('instalar.sh', ['--nada']);
        assert.equal(r.codigo, 2);
        assert.match(r.erro, /Uso: sudo bash instalar\.sh/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-054] iclass_sem_segredos esconde token, chave do cliente e senha em todos os formatos do rclone, e deixa o resto', { skip: NO_WINDOWS }, () => {
    const filtrar = texto => {
        const r = spawnSync('bash', ['-c', 'source "$1"; iclass_sem_segredos', 'filtro', path.join(PASTA, 'comum.sh')], { encoding: 'utf8', input: texto, env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } });
        assert.equal(r.status, 0, r.stderr);
        return r.stdout;
    };
    const casos = [
        // Configuração: "chave = valor" (rclone 1.60), YAML "- chave: valor" e "chave: valor".
        ['client_secret = GOC' + 'SPX-Segredo123', 'client_secret = (guardado, não mostrado)'],
        ['- client_secret: SEGREDO-SEM-FORMATO', '- client_secret: (guardado, não mostrado)'],
        ['  token: {"access_token":"x"}', '  token: (guardado, não mostrado)'],
        ['password = SENHA-OBSCURECIDA', 'password = (guardado, não mostrado)'],
        ['- password2: OUTRA-SENHA', '- password2: (guardado, não mostrado)'],
        ['"token": "abc"', '"token": (guardado, não mostrado)'],
        // Mensagens de erro com o token no meio.
        ['erro {"access_token":"ya29.a0AfH6","refresh_token":"1//0gQwErTy-12345"}', 'erro {"access_token":"(omitido)","refresh_token":"(omitido)"}'],
        ['bad refresh_token=1//0gVAZOU-AQUI&x=1', 'bad refresh_token=(omitido)&x=1'],
        ['erro: {"client_secret" : "SEGREDO"}', 'erro: {"client_secret" : "(omitido)"}'],
        // O pedido do modo sem navegador leva o ID e a chave do cliente em base64.
        ['\trclone authorize "drive" "eyJjbGllbnRfaWQiOiIxMjMiLCJjbGllbnRfc2VjcmV0IjoiR09DU1BYLXgifQ"', '\trclone authorize "drive" (omitido: a autorização vai pelo túnel do SSH, docs/SERVIDOR.md, passo 8)'],
        // Os formatos do Google, onde quer que apareçam.
        ['a chave GOC' + 'SPX-AbC_123-xyz vazou', 'a chave (omitido) vazou'],
        ['Bearer ya29.a0AfH6SMB-xyz_123.abc', 'Bearer (omitido)'],
        ['renovar com 1//0gQwErTyUiOp-asd', 'renovar com (omitido)'],
        ['jwt eyJhbGciOiJSUzI1NiIsImtpZCI6IjEifQ.eyJzdWIiOiIxIn0.c2lnbmF0dXJh fim', 'jwt (omitido) fim'],
    ];
    casos.forEach(([entrada, saida]) => assert.equal(filtrar(`${entrada}\n`), `${saida}\n`, entrada));
    // O que não é segredo passa igual (inclusive o endereço da autorização pelo túnel).
    const comuns = [
        'Transferred:   1 / 1, 100%',
        'Backup criado: /var/lib/iclass/app/dados/backups/manual_dados_2026-12-06T03-00-00-000Z.zip (2 MB).',
        'http://127.0.0.1:53682/auth?state=abc',
        '[iclass-drive]',
        'type = drive',
        'scope = drive.file',
        'O token de acesso do Google venceu: rode configurar-drive.sh --religar',
    ];
    assert.equal(filtrar(`${comuns.join('\n')}\n`), `${comuns.join('\n')}\n`);
});

// As funções de pasta e arquivo do comum.sh com o chown e o chmod de verdade, num disco de
// verdade. Como root (o caso do servidor), o "iclass-backup" deste teste é o nobody, com o
// runuser de verdade, e o "arquivo do root" e a "pasta do root" são criados aqui pelo root.
// Sem root (o computador de quem desenvolve), o "iclass-backup" é o próprio usuário (o runuser
// é trocado por um que só roda como esse mesmo usuário, e recusa qualquer outro), e o "arquivo
// do root" e a "pasta do root" são o /etc/passwd e o /etc, que ele não consegue mudar: o teste
// confere que o script recusa os links e que nada mudou do outro lado. Só pula no Windows.
const COMO_ROOT = process.platform !== 'win32' && process.getuid() === 0;

function ambienteDosLinks(topo) {
    if (COMO_ROOT) {
        const r = spawnSync('runuser', ['-u', 'nobody', '--', 'true']);
        assert.equal(r.status, 0, 'como root, o teste usa o runuser e o usuário nobody (pacote util-linux)');
        return { usuario: 'nobody', grupo: spawnSync('id', ['-gn', 'nobody'], { encoding: 'utf8' }).stdout.trim(), PATH: process.env.PATH };
    }
    const usuario = os.userInfo().username;
    const bin = path.join(topo, 'bin');
    fs.mkdirSync(bin);
    // runuser -u <usuário> -- <comando>: só o próprio usuário (como o runuser de verdade faria
    // para o root, mas sem trocar de usuário).
    fs.writeFileSync(path.join(bin, 'runuser'), `#!/usr/bin/env bash
[[ $1 == -u && $3 == -- ]] || { echo "runuser de teste: uso inesperado: $*" >&2; exit 1; }
[[ $2 == "$(id -un)" ]] || { echo "runuser de teste: só roda como $(id -un), não como $2" >&2; exit 1; }
shift 3
exec "$@"
`, { mode: 0o755 });
    return { usuario, grupo: spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim(), PATH: `${bin}:${process.env.PATH}` };
}

test('[UC-SERVIDOR-054] comum.sh de verdade: link, link duro e link trocado no meio nunca levam o root a mudar um arquivo do root', { skip: NO_WINDOWS }, () => {
    const topo = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-links-'));
    const { usuario, grupo, PATH } = ambienteDosLinks(topo);
    const uid = Number(spawnSync('id', ['-u', usuario], { encoding: 'utf8' }).stdout.trim());
    const funcao = (...args) => spawnSync('bash', ['-c', 'source "$1"; shift; "$@"', 'comum', path.join(PASTA, 'comum.sh'), ...args], { encoding: 'utf8', env: { PATH, LANG: 'C.UTF-8' } });
    const foto = arquivo => { const st = fs.lstatSync(arquivo); return [st.uid, st.gid, (st.mode & 0o7777).toString(8), st.mtimeMs, st.isFile() ? fs.readFileSync(arquivo, 'utf8') : '']; };
    try {
        fs.chmodSync(topo, 0o755);
        let alvo = '/etc/passwd';
        let sistema = '/etc';
        if (COMO_ROOT) {
            alvo = path.join(topo, 'arquivo-do-root');
            fs.writeFileSync(alvo, 'DO-ROOT\n');
            fs.chmodSync(alvo, 0o644);
            sistema = path.join(topo, 'pasta-do-root');
            fs.mkdirSync(sistema, { mode: 0o755 });
            fs.chmodSync(sistema, 0o755);
        }
        assert.equal(fs.statSync(alvo).uid, 0, `${alvo} é do root`);
        assert.equal(fs.statSync(sistema).uid, 0, `${sistema} é do root`);
        const antes = [foto(alvo), foto(sistema)];
        // A pasta do "iclass-backup".
        const pasta = path.join(topo, 'do-usuario');
        fs.mkdirSync(pasta);
        assert.equal(spawnSync('chown', [`${usuario}:${grupo}`, pasta]).status, 0);
        const intacto = () => assert.deepEqual([foto(alvo), foto(sistema)], antes);

        // rclone.conf trocado por um link para o arquivo do root: recusado.
        const conf = path.join(pasta, 'rclone.conf');
        fs.symlinkSync(alvo, conf);
        let r = funcao('iclass_arquivo_do_usuario', conf, usuario, grupo, '0600');
        assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
        assert.match(r.stderr, /é um link \(atalho\)/);
        intacto();
        fs.rmSync(conf);
        // Link duro para um arquivo de fora (o do root; sem root, o kernel não deixa fazer um
        // link duro para o arquivo do root, e o de fora é um arquivo do próprio usuário noutra
        // pasta): recusado, e o arquivo de fora não muda.
        const deFora = COMO_ROOT ? alvo : path.join(topo, 'arquivo-de-fora');
        if (!COMO_ROOT) {
            fs.writeFileSync(deFora, 'DE-FORA\n');
            fs.chmodSync(deFora, 0o644);
        }
        const deForaAntes = foto(deFora);
        fs.linkSync(deFora, conf);
        r = funcao('iclass_arquivo_do_usuario', conf, usuario, grupo, '0600');
        assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
        assert.match(r.stderr, /link duro/);
        assert.deepEqual(foto(deFora), deForaAntes);
        intacto();
        fs.rmSync(conf);
        // O link trocado DEPOIS da conferência: o modo é acertado pelo dono, que não pode mudar
        // o arquivo do root.
        fs.symlinkSync(alvo, conf);
        r = funcao('iclass_como', usuario, 'chmod', '--', '0600', conf);
        assert.notEqual(r.status, 0);
        intacto();
        fs.rmSync(conf);
        // Arquivo de verdade, criado à mão (pelo root, no servidor): o root só faz chown -h; o
        // modo, o dono.
        fs.writeFileSync(conf, '[iclass-cripto]\n');
        r = funcao('iclass_arquivo_do_usuario', conf, usuario, grupo, '0600');
        assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
        assert.deepEqual(foto(conf).slice(0, 1).concat(foto(conf)[2]), [uid, '600']);

        // cache trocada por um link para uma pasta do root: recusada.
        const cache = path.join(pasta, 'cache');
        fs.symlinkSync(sistema, cache);
        r = funcao('iclass_pasta_do_usuario', cache, usuario, grupo, '0700');
        assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
        intacto();
        fs.rmSync(cache);
        r = funcao('iclass_pasta_do_usuario', cache, usuario, grupo, '0700');
        assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
        assert.deepEqual(foto(cache).slice(0, 1).concat(foto(cache)[2]), [uid, '700'], 'criada pelo próprio dono');

        // conferencia.json (ou pausado) trocado por um link: gravado pelo dono, o link é trocado.
        const conferencia = path.join(pasta, 'conferencia.json');
        fs.symlinkSync(alvo, conferencia);
        r = spawnSync('bash', ['-c', 'source "$1"; shift; printf "{}\\n" | iclass_gravar_como "$@"', 'comum', path.join(PASTA, 'comum.sh'), usuario, conferencia, '0640'], { encoding: 'utf8', env: { PATH } });
        assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
        intacto();
        assert.ok(fs.lstatSync(conferencia).isFile());
        assert.deepEqual(foto(conferencia).slice(0, 1).concat(foto(conferencia)[2]), [uid, '640']);
        assert.equal(fs.readFileSync(conferencia, 'utf8'), '{}\n');

        // Numa pasta do root (iclass_pasta), um link também é recusado.
        const link = path.join(topo, 'link-para-pasta-do-root');
        fs.symlinkSync(sistema, link);
        r = funcao('iclass_pasta', link, usuario, grupo, '0700');
        assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
        intacto();
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});
