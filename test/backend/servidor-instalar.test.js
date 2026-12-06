// instalar.sh do servidor alugado (fase 4, trilha N, N8a), na simulação (raiz de teste e
// comandos falsos; fixtures/servidorSimulacao.js): o que ele cria, com que dono e permissão,
// o iclass.env e o Caddyfile gerados, o firewall, as atualizações automáticas, a segunda
// rodada sem mudar nada (idempotente) e as recusas (pacote adulterado, sistema errado,
// pacote sem o modo servidor, outra versão já instalada, TEST_MODE na configuração).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const SEM_UNZIP = !NO_WINDOWS && !sim.unzipDisponivel() && 'unzip não instalado neste computador';
const PULAR = NO_WINDOWS || SEM_UNZIP;
const ENDERECO = ['--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br'];

const modo = arquivo => (fs.statSync(arquivo).mode & 0o7777).toString(8).padStart(4, '0');
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

async function simulacaoComPacote(versao = '3.2.0', opcoes = {}) {
    const s = sim.criarSimulacao({ ubuntu: opcoes.ubuntu || '24.04' });
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), versao, opcoes.pacote || {});
    return { s, zip };
}

// Fotografia dos arquivos que o instalador grava (conteúdo e hora da última gravação).
function fotografia(raiz) {
    const arquivos = [
        'etc/iclass/iclass.env', 'etc/caddy/Caddyfile', 'etc/systemd/system/iclass.service',
        'etc/systemd/system/iclass-backup-drive.service', 'etc/systemd/system/iclass-backup-drive.timer',
        'etc/apt/apt.conf.d/20auto-upgrades', 'etc/apt/apt.conf.d/52iclass-atualizacoes',
        'opt/iclass/scripts/instalar.sh', 'opt/iclass/scripts/comum.sh', 'opt/iclass/programa/versao-atual.txt',
    ];
    return Object.fromEntries(arquivos.map(nome => {
        const completo = path.join(raiz, nome);
        return [nome, { texto: ler(completo), gravado: fs.statSync(completo).mtimeMs }];
    }));
}

test('[UC-SERVIDOR-050] instalar.sh no Ubuntu 24.04: usuários, pastas com dono e permissão, configuração, Caddy, firewall e o IClass no ar', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /O IClass 3\.2\.0 está no ar\./);
        assert.match(r.saida, /Ligue o backup no Google Drive: sudo \/opt\/iclass\/scripts\/configurar-drive\.sh/);
        const raiz = s.raiz;
        const log = s.log();

        // Pastas e permissões (o dono vai pelo chown, anotado no registro).
        const pastas = {
            'opt/iclass': ['0755', 'root:root'],
            'opt/iclass/programa': ['0755', 'root:root'],
            'opt/iclass/scripts': ['0755', 'root:root'],
            'var/lib/iclass': ['0750', 'iclass:iclass'],
            'var/lib/iclass/dados': ['0750', 'iclass:iclass'],
            'var/lib/iclass/conteudo': ['0750', 'iclass:iclass'],
            'var/lib/iclass/cursos-arquivados': ['0750', 'iclass:iclass'],
            'var/lib/iclass/backup-drive': ['2750', 'iclass-backup:iclass'],
            'var/lib/iclass/backup-drive/cache': ['2700', 'iclass-backup:iclass-backup'],
            'etc/iclass': ['0750', 'root:iclass'],
            'etc/iclass/rclone': ['0700', 'iclass-backup:iclass-backup'],
        };
        Object.entries(pastas).forEach(([pasta, [esperado, dono]]) => {
            const completo = path.join(raiz, pasta);
            assert.equal(modo(completo), esperado, pasta);
            assert.ok(log.includes(`chown ${dono} ${completo}`), `chown ${dono} ${pasta}`);
        });

        // Usuários de sistema sem shell; o iclass-backup lê os backups pelo grupo iclass.
        assert.ok(log.includes('groupadd --system iclass'));
        assert.ok(log.some(linha => /^useradd --system --gid iclass .*--shell \/usr\/sbin\/nologin .* iclass$/.test(linha)));
        assert.ok(log.some(linha => /^useradd --system --user-group .*--shell \/usr\/sbin\/nologin .* iclass-backup$/.test(linha)));
        assert.ok(log.includes('usermod -a -G iclass iclass-backup'));
        assert.ok(log.includes('timedatectl set-timezone America/Sao_Paulo'));

        // Programa: a versão do pacote, só leitura para o IClass, com as pastas de dados.
        assert.equal(ler(path.join(raiz, 'opt/iclass/programa/versao-atual.txt')), '3.2.0\n');
        assert.equal(modo(path.join(raiz, 'opt/iclass/programa/3.2.0/node/node')), '0755');
        assert.equal(modo(path.join(raiz, 'opt/iclass/programa/3.2.0/backend/server.js')), '0644');
        assert.ok(log.includes(`chown -R root:root ${path.join(raiz, 'opt/iclass/programa/.instalando-3.2.0')}`));
        assert.deepEqual(JSON.parse(ler(path.join(raiz, 'opt/iclass/programa/3.2.0/iclass-pastas.json'))), {
            dados: path.join(raiz, 'var/lib/iclass/dados'),
            conteudo: path.join(raiz, 'var/lib/iclass/conteudo'),
            cursosArquivados: path.join(raiz, 'var/lib/iclass/cursos-arquivados'),
        });
        assert.deepEqual(fs.readdirSync(path.join(raiz, 'opt/iclass/programa')).sort(), ['3.2.0', 'versao-atual.txt']);

        // Scripts e unidades: cópias iguais às do repositório.
        ['instalar.sh', 'atualizar.sh', 'backup-drive.sh', 'configurar-drive.sh', 'restaurar-do-drive.sh', 'iclass-iniciar.sh', 'comum.sh'].forEach(nome => {
            const copia = path.join(raiz, 'opt/iclass/scripts', nome);
            assert.equal(ler(copia), ler(path.join(sim.PASTA_SCRIPTS, nome)), nome);
            assert.equal(modo(copia), '0755', nome);
        });
        assert.equal(modo(path.join(raiz, 'opt/iclass/scripts/LEIAME.md')), '0644');
        ['iclass.service', 'iclass-backup-drive.service', 'iclass-backup-drive.timer'].forEach(nome => {
            assert.equal(ler(path.join(raiz, 'etc/systemd/system', nome)), ler(path.join(sim.PASTA_SCRIPTS, nome)), nome);
            assert.equal(modo(path.join(raiz, 'etc/systemd/system', nome)), '0644', nome);
        });

        // iclass.env: o modelo preenchido, root:iclass 0640, sem TEST_MODE.
        const envArquivo = path.join(raiz, 'etc/iclass/iclass.env');
        const env = ler(envArquivo);
        assert.equal(modo(envArquivo), '0640');
        assert.ok(log.includes(`chown root:iclass ${envArquivo}`));
        ['ICLASS_MODO=servidor', 'ICLASS_URL_PUBLICA=https://iclass.escola.com.br', 'ICLASS_HOST=127.0.0.1', 'PORT=3000',
            'TZ=America/Sao_Paulo', 'ICLASS_EMAIL_AVISOS=alan@escola.com.br', 'ICLASS_DATA_DIR=/var/lib/iclass/dados']
            .forEach(linha => assert.ok(env.split('\n').includes(linha), linha));
        assert.doesNotMatch(env, /@[A-Z]+@|^\s*TEST_MODE/m);

        // Caddyfile: HTTPS automático para o domínio, repasse só para o próprio servidor.
        const caddy = ler(path.join(raiz, 'etc/caddy/Caddyfile'));
        assert.match(caddy, /^iclass\.escola\.com\.br \{$/m);
        assert.match(caddy, /^\s*email alan@escola\.com\.br$/m);
        assert.match(caddy, /reverse_proxy 127\.0\.0\.1:3000 \{/);
        assert.doesNotMatch(caddy, /@[A-Z]+@/);
        assert.ok(log.includes(`caddy validate --config ${path.join(raiz, 'etc/caddy/Caddyfile')} --adapter caddyfile`));

        // Programas do Ubuntu (o Caddy do próprio Ubuntu no 24.04) e atualizações automáticas.
        const instalados = ler(path.join(s.estado, 'apt-instalados')).split('\n');
        ['caddy', 'rclone', 'ufw', 'unattended-upgrades', 'unzip', 'curl'].forEach(nome => assert.ok(instalados.includes(nome), nome));
        assert.equal(log.some(linha => /^(gpg|curl -fsSL)/.test(linha)), false, 'sem repositório de fora no 24.04');
        assert.equal(fs.existsSync(path.join(raiz, 'etc/apt/sources.list.d/caddy-stable.list')), false);
        assert.match(r.saida, /Caddy: do repositório do Ubuntu\./);
        assert.match(ler(path.join(raiz, 'etc/apt/apt.conf.d/20auto-upgrades')), /APT::Periodic::Unattended-Upgrade "1";/);
        const atualizacoes = ler(path.join(raiz, 'etc/apt/apt.conf.d/52iclass-atualizacoes'));
        assert.match(atualizacoes, /Unattended-Upgrade::Automatic-Reboot "true";/);
        assert.doesNotMatch(atualizacoes, /cloudsmith/);

        // Firewall: entrada fechada, só SSH, 80 e 443.
        assert.ok(log.includes('ufw default deny incoming'));
        assert.ok(log.includes('ufw default allow outgoing'));
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n'), ['ufw allow 22/tcp', 'ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp']);
        assert.ok(fs.existsSync(path.join(s.estado, 'ufw.ativo')));

        // Serviços ligados e habilitados; o IClass respondeu no /api/health.
        assert.ok(log.includes('systemctl enable iclass.service caddy.service iclass-backup-drive.timer'));
        ['iclass.service', 'caddy.service', 'iclass-backup-drive.timer'].forEach(nome => {
            assert.ok(fs.existsSync(path.join(s.estado, 'systemd', `${nome}.ativo`)), nome);
            assert.ok(fs.existsSync(path.join(s.estado, 'systemd', `${nome}.habilitado`)), nome);
        });
        assert.ok(log.includes('curl -sS --max-time 5 http://127.0.0.1:3000/api/health'));
        assert.ok(log.some(linha => /^node\[3\.2\.0\] --version/.test(linha)), 'o Node do pacote roda no servidor');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh de novo não muda nada: nem usuários, nem arquivos, nem reinício do IClass; o que o administrador mudou fica', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        assert.equal(s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]).codigo, 0);
        const envArquivo = path.join(s.raiz, 'etc/iclass/iclass.env');
        fs.appendFileSync(envArquivo, 'ICLASS_DRIVE_GUARDAR_DIAS=30\n');
        const antes = fotografia(s.raiz);
        s.limparLog();
        // Sem --dominio e --email: usa os da instalação anterior (nada é perguntado).
        const r = s.rodar('instalar.sh', ['--pacote', zip]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Usuário iclass: já existe\./);
        assert.match(r.saida, /Usuário iclass-backup: já existe\./);
        assert.match(r.saida, /A versão 3\.2\.0 já está instalada/);
        assert.match(r.saida, /Já existia: ficou como estava\./);
        assert.deepEqual(fotografia(s.raiz), antes);
        assert.match(ler(envArquivo), /^ICLASS_DRIVE_GUARDAR_DIAS=30$/m);
        const log = s.log();
        assert.equal(log.some(linha => /^(useradd|groupadd)/.test(linha)), false, 'nenhum usuário criado de novo');
        assert.equal(log.some(linha => /^systemctl (restart|reload-or-restart) /.test(linha)), false, 'nada reiniciado');
        assert.ok(log.includes('systemctl start iclass.service'));
        assert.match(r.saida, /Firewall já estava ligado\./);
        assert.equal(log.includes('ufw --force enable'), false);
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n'), ['ufw allow 22/tcp', 'ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp']);
        assert.ok(log.includes('usermod -a -G iclass iclass-backup'));
        // Trocar o domínio troca só ICLASS_URL_PUBLICA (e o Caddyfile), e reinicia o IClass.
        s.limparLog();
        const outro = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'aulas.escola.com.br']);
        assert.equal(outro.codigo, 0, outro.tudo);
        const env = ler(envArquivo);
        assert.match(env, /^ICLASS_URL_PUBLICA=https:\/\/aulas\.escola\.com\.br$/m);
        assert.match(env, /^ICLASS_DRIVE_GUARDAR_DIAS=30$/m);
        assert.match(env, /^ICLASS_EMAIL_AVISOS=alan@escola\.com\.br$/m);
        assert.match(ler(path.join(s.raiz, 'etc/caddy/Caddyfile')), /^aulas\.escola\.com\.br \{$/m);
        assert.ok(s.log().includes('systemctl reload-or-restart caddy.service'));
        assert.ok(s.log().includes('systemctl restart iclass.service'));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh pergunta o domínio e o e-mail; Caddyfile de antes guardado; porta SSH da sessão aberta no firewall', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        fs.mkdirSync(path.join(s.raiz, 'etc/caddy'), { recursive: true });
        fs.writeFileSync(path.join(s.raiz, 'etc/caddy/Caddyfile'), ':80 {\n\troot * /usr/share/caddy\n\tfile_server\n}\n');
        const r = s.rodar('instalar.sh', ['--pacote', zip, '--porta-ssh', '2200'], {
            input: 'HTTPS://IClass.Escola.com.br/\nalan@escola.com.br\n',
            env: { SSH_CONNECTION: '203.0.113.9 51000 198.51.100.7 2222', SIM_DNS: '198.51.100.7' },
        });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(ler(path.join(s.raiz, 'etc/iclass/iclass.env')), /^ICLASS_URL_PUBLICA=https:\/\/iclass\.escola\.com\.br$/m);
        assert.equal(ler(path.join(s.raiz, 'etc/caddy/Caddyfile.antes-do-iclass')), ':80 {\n\troot * /usr/share/caddy\n\tfile_server\n}\n');
        assert.match(r.saida, /Caddyfile\.antes-do-iclass/);
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n').sort(),
            ['ufw allow 2200/tcp', 'ufw allow 2222/tcp', 'ufw allow 22/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp', 'ufw allow 80/tcp'].sort());
        assert.match(r.saida, /aponta para: 198\.51\.100\.7/);
        // Sem resposta (sem terminal) e sem instalação anterior: recusa com o código 2.
        const { s: s2, zip: zip2 } = await simulacaoComPacote();
        try {
            const semResposta = s2.rodar('instalar.sh', ['--pacote', zip2]);
            assert.equal(semResposta.codigo, 2);
            assert.match(semResposta.erro, /Sem resposta para a pergunta/);
            const dominioRuim = s2.rodar('instalar.sh', ['--pacote', zip2, '--dominio', 'iclass escola', '--email', 'alan@escola.com.br']);
            assert.equal(dominioRuim.codigo, 2);
            assert.match(dominioRuim.erro, /não é um endereço válido/);
        } finally {
            s2.apagar();
        }
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh no Ubuntu 22.04: Caddy do repositório oficial, com a chave, e nas atualizações automáticas', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote('3.2.0', { ubuntu: '22.04' });
    try {
        const r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        const log = s.log();
        assert.ok(log.includes('curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key'));
        const chave = path.join(s.raiz, 'usr/share/keyrings/caddy-stable-archive-keyring.gpg');
        assert.ok(log.includes(`gpg --dearmor --yes -o ${chave}`));
        assert.equal(ler(chave), 'CHAVE FALSA DO CADDY\n');
        assert.equal(ler(path.join(s.raiz, 'etc/apt/sources.list.d/caddy-stable.list')),
            'deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main\n');
        assert.match(ler(path.join(s.raiz, 'etc/apt/apt.conf.d/52iclass-atualizacoes')), /Origins-Pattern \{ "site=dl\.cloudsmith\.io"; \};/);
        assert.match(r.saida, /Caddy: do repositório oficial do Caddy\./);
        // De novo: a chave e a lista ficam (nada baixado outra vez).
        s.limparLog();
        assert.equal(s.rodar('instalar.sh', ['--pacote', zip]).codigo, 0);
        assert.equal(s.log().some(linha => /^(gpg|curl -fsSL)/.test(linha)), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh recusa pacote adulterado, sem .sha256, do Windows, sem o modo servidor, sistema que não é Ubuntu e outra versão já instalada', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const nada = () => assert.equal(fs.existsSync(path.join(s.raiz, 'opt')), false, 'nada instalado');
        // .sha256 que não confere.
        const sidecar = `${zip}.sha256`;
        const original = ler(sidecar);
        fs.writeFileSync(sidecar, `${'0'.repeat(64)}  ${path.basename(zip)}\n`);
        let r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não confere com o IClass-3\.2\.0-linux-x64\.zip\.sha256/);
        nada();
        fs.rmSync(sidecar);
        r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Falta o arquivo IClass-3\.2\.0-linux-x64\.zip\.sha256/);
        nada();
        fs.writeFileSync(sidecar, original);
        // O pacote do Windows (outro nome).
        const windows = path.join(s.topo, 'pacotes', 'IClass-3.2.0-win-x64.zip');
        fs.copyFileSync(zip, windows);
        r = s.rodar('instalar.sh', ['--pacote', windows, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Use o pacote para Linux, não o do Windows/);
        nada();
        // Sistema que não é Ubuntu 22.04/24.04.
        const osRelease = path.join(s.raiz, 'etc/os-release');
        fs.writeFileSync(osRelease, 'ID=debian\nVERSION_ID="12"\n');
        r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Este servidor é debian 12\. O IClass instala no Ubuntu 24\.04/);
        fs.writeFileSync(osRelease, 'ID=ubuntu\nVERSION_ID="20.04"\n');
        assert.equal(s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]).codigo, 1);
        nada();
        fs.writeFileSync(osRelease, 'ID=ubuntu\nVERSION_ID="24.04"\n');
        // Versão sem o modo servidor: recusada sem deixar pasta pela metade.
        const antigo = await sim.criarPacote(path.join(s.topo, 'antigo'), '3.1.0', { semModoServidor: true });
        r = s.rodar('instalar.sh', ['--pacote', antigo, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Pacote recusado: a versão 3\.1\.0 não tem o modo servidor/);
        assert.deepEqual(fs.readdirSync(path.join(s.raiz, 'opt/iclass/programa')), []);
        assert.equal(s.log().some(linha => /^systemctl (start|restart|enable)/.test(linha)), false);
        // Versão do nome diferente da de dentro do pacote.
        const trocado = path.join(s.topo, 'trocado', 'IClass-3.9.9-linux-x64.zip');
        fs.mkdirSync(path.dirname(trocado));
        fs.copyFileSync(zip, trocado);
        fs.writeFileSync(`${trocado}.sha256`, `${sim.sha256(fs.readFileSync(trocado))}  IClass-3.9.9-linux-x64.zip\n`);
        r = s.rodar('instalar.sh', ['--pacote', trocado, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /a versão de dentro do pacote não é a 3\.9\.9/);
        // Instalado o 3.2.0, outro pacote vai pelo atualizar.sh.
        assert.equal(s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO]).codigo, 0);
        const novo = await sim.criarPacote(path.join(s.topo, 'novo'), '3.3.0');
        r = s.rodar('instalar.sh', ['--pacote', novo]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /O IClass 3\.2\.0 já está instalado aqui\. Para passar para a 3\.3\.0, use: sudo \/opt\/iclass\/scripts\/atualizar\.sh/);
        assert.equal(ler(path.join(s.raiz, 'opt/iclass/programa/versao-atual.txt')), '3.2.0\n');
        // TEST_MODE na configuração: o instalador não liga o IClass com ele.
        fs.appendFileSync(path.join(s.raiz, 'etc/iclass/iclass.env'), 'TEST_MODE=1\n');
        s.limparLog();
        r = s.rodar('instalar.sh', ['--pacote', zip]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /tem TEST_MODE: no servidor o IClass não liga com ele/);
        assert.equal(s.log().some(linha => /^systemctl (start|restart)/.test(linha)), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh avisa quando o IClass não responde depois de instalar', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const r = s.rodar('instalar.sh', ['--pacote', zip, ...ENDERECO], { env: { SIM_VERSOES_QUEBRADAS: '3.2.0' } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /o IClass não respondeu\. Veja o motivo com: sudo journalctl -u iclass -n 60/);
        // A instalação ficou feita: rodar de novo, com o IClass bom, termina.
        assert.equal(s.rodar('instalar.sh', ['--pacote', zip]).codigo, 0);
    } finally {
        s.apagar();
    }
});
