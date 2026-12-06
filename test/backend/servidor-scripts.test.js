// Scripts do servidor alugado (fase 4, trilha N, N8a): qualidade dos arquivos de
// scripts/servidor (shellcheck, bash -n, set -euo pipefail, LF, bit de execução), o contrato
// das unidades do systemd, do Caddyfile e do iclass.env com o modo servidor, o
// iclass-iniciar.sh (o ExecStart do systemd) e a trava da simulação, que nunca deixa um
// teste mexer no sistema de verdade. Os scripts são bash para Ubuntu: não rodam no Windows.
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

test('[UC-SERVIDOR-054] shellcheck sem nenhum aviso em todos os scripts do servidor', { skip: NO_WINDOWS || (!sim.shellcheckDisponivel() && 'shellcheck não instalado neste computador') }, () => {
    const resultado = spawnSync('shellcheck', ['-x', '-s', 'bash', '-P', 'SCRIPTDIR', ...scriptsSh().map(nome => path.join(PASTA, nome))], { encoding: 'utf8' });
    assert.equal(resultado.status, 0, `${resultado.stdout}${resultado.stderr}`);
});

test('[UC-SERVIDOR-054] cada script: bash -n, cabeçalho, set -euo pipefail, LF e o bit de execução certo', { skip: NO_WINDOWS }, () => {
    const lista = scriptsSh();
    assert.deepEqual(lista, ['atualizar.sh', 'backup-drive.sh', 'comum.sh', 'configurar-drive.sh', 'iclass-iniciar.sh', 'instalar.sh', 'restaurar-do-drive.sh']);
    lista.forEach(nome => {
        const texto = ler(nome);
        const sintaxe = spawnSync('bash', ['-n', path.join(PASTA, nome)], { encoding: 'utf8' });
        assert.equal(sintaxe.status, 0, `${nome}: ${sintaxe.stderr}`);
        const modo = fs.statSync(path.join(PASTA, nome)).mode & 0o777;
        if (nome === 'comum.sh') {
            // Carregado com "source" pelos outros: não roda sozinho.
            assert.match(texto, /^# shellcheck shell=bash\n/, nome);
            assert.match(texto, /^shopt -s inherit_errexit$/m, nome);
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
        ReadWritePaths: '/var/lib/iclass/dados /var/lib/iclass/conteudo /var/lib/iclass/cursos-arquivados',
    };
    Object.entries(esperado).forEach(([chave, valor]) => assert.equal(unidade.get(chave), valor, chave));
    assert.match(unidade.get('RestrictAddressFamilies'), /AF_INET\b.*AF_INET6.*AF_UNIX/);
    assert.match(unidade.get('SystemCallFilter'), /@system-service/);
    assert.doesNotMatch(ler('iclass.service'), /TEST_MODE|\bUser=root\b/);
    // As pastas de escrita são as mesmas do iclass.env (e nada de /opt nem /etc).
    const env = ler('iclass.env.modelo');
    ['ICLASS_DATA_DIR', 'ICLASS_CONTENT_DIR', 'ICLASS_ARCHIVE_DIR'].forEach(chave => {
        const valor = new RegExp(`^${chave}=(.+)$`, 'm').exec(env)[1];
        assert.ok(unidade.get('ReadWritePaths').split(' ').includes(valor), chave);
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
        'ICLASS_DATA_DIR=/var/lib/iclass/dados', 'ICLASS_CONTENT_DIR=/var/lib/iclass/conteudo',
        'ICLASS_ARCHIVE_DIR=/var/lib/iclass/cursos-arquivados', 'TZ=@FUSO@', 'ICLASS_EMAIL_AVISOS=@EMAIL@',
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
