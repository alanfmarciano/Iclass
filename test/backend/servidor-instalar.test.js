// instalar.sh do servidor alugado (fase 4, trilha N, N8a), na simulação (raiz de teste e
// comandos falsos; fixtures/servidorSimulacao.js): o que ele cria, com que dono e permissão,
// o iclass.env e o Caddyfile gerados, o firewall, as atualizações automáticas, a segunda
// rodada sem mudar nada (idempotente), o rclone que serve para o Google Drive também no
// Ubuntu 22.04 (o do 24.04, só ele) e as recusas (pacote adulterado, sistema errado, pacote
// sem o modo servidor, outra versão já instalada, TEST_MODE na configuração, Caddyfile que o
// Caddy recusa, porta do SSH que não deu para descobrir).
// Os testes pulam só no Windows; o unzip é obrigatório no Linux (o instalador usa).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const PULAR = NO_WINDOWS;
const ENDERECO = ['--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br'];

test('[UC-SERVIDOR-050] o unzip (que o instalador usa) está neste computador', { skip: PULAR }, () => {
    assert.ok(sim.unzipDisponivel(), 'Os testes do servidor precisam do unzip: instale com "sudo apt install unzip".');
});

const modo = arquivo => (fs.statSync(arquivo).mode & 0o7777).toString(8).padStart(4, '0');
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

// As regras de nome do apt (apt-pkg/contrib/fileutl.cc, GetListOfFilesInDir): só letras,
// algarismos, "-", "_" e "."; em preferences.d, sem extensão ou ".pref"; em apt.conf.d, sem
// extensão ou ".conf"; em sources.list.d, ".list" ou ".sources". A extensão é o que vem depois
// do último ponto: "iclass-rclone-24.04" teria a extensão "04" e seria ignorado.
function aptAceitaOsNomes(etcApt) {
    const regras = { 'preferences.d': ['', 'pref'], 'apt.conf.d': ['', 'conf'], 'sources.list.d': ['list', 'sources'] };
    Object.entries(regras).forEach(([pasta, extensoes]) => {
        const completa = path.join(etcApt, pasta);
        if (!fs.existsSync(completa)) return;
        fs.readdirSync(completa).forEach(nome => {
            assert.match(nome, /^[A-Za-z0-9_.-]+$/, `${pasta}/${nome}`);
            const ponto = nome.lastIndexOf('.');
            const extensao = ponto < 0 ? '' : nome.slice(ponto + 1);
            assert.ok(extensoes.includes(extensao), `${pasta}/${nome}: o apt ignora a extensão "${extensao}"`);
        });
    });
}

// Simulação com o pacote pronto. O rclone que o instalador confere é um falso que só diz a
// versão (1.60.1, a do Ubuntu 24.04, se o teste não pedir outra): o teste não depende do
// rclone deste computador. s.instalar(args, { env, input }) roda o instalar.sh com ele.
async function simulacaoComPacote(versao = '3.2.0', opcoes = {}) {
    const s = sim.criarSimulacao({ ubuntu: opcoes.ubuntu || '24.04' });
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), versao, opcoes.pacote || {});
    const caminho = s.rcloneDeVersao(opcoes.rclone || '1.60.1');
    s.instalar = (args, { env = {}, input = '' } = {}) => s.rodar('instalar.sh', args, { input, env: { PATH: caminho, ...env } });
    return { s, zip };
}

// Fotografia dos arquivos que o instalador grava (conteúdo e hora da última gravação).
function fotografia(raiz) {
    const arquivos = [
        'etc/iclass/iclass.env', 'etc/caddy/Caddyfile', 'etc/systemd/system/iclass.service',
        'etc/systemd/system/iclass-backup-drive.service', 'etc/systemd/system/iclass-backup-drive.timer',
        'etc/apt/apt.conf.d/20auto-upgrades', 'etc/apt/apt.conf.d/52iclass-atualizacoes', 'etc/logrotate.d/iclass',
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
        const r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /O IClass 3\.2\.0 está no ar\./);
        assert.match(r.saida, /Ligue o backup no Google Drive: sudo \/opt\/iclass\/scripts\/configurar-drive\.sh/);
        assert.match(r.saida, /rclone 1\.60\.1 \(o backup no Google Drive\)\./);
        assert.doesNotMatch(r.tudo, /Ubuntu 22\.04|AINDA NÃO FUNCIONA|Proteja o SSH/);
        const raiz = s.raiz;
        const log = s.log();

        // Pastas e permissões (o dono vai pelo chown -h, que nunca segue link, anotado no
        // registro). /var/lib/iclass é do root; as três pastas de dados ficam juntas em app/,
        // a única pasta em que o IClass escreve.
        const pastas = {
            'opt/iclass': ['0755', 'root:root'],
            'opt/iclass/programa': ['0755', 'root:root'],
            'opt/iclass/scripts': ['0755', 'root:root'],
            'var/lib/iclass': ['0750', 'root:iclass'],
            'var/lib/iclass/app': ['0750', 'iclass:iclass'],
            'var/lib/iclass/app/dados': ['0750', 'iclass:iclass'],
            'var/lib/iclass/app/conteudo': ['0750', 'iclass:iclass'],
            'var/lib/iclass/app/cursos-arquivados': ['0750', 'iclass:iclass'],
            'var/lib/iclass/backup-drive': ['2750', 'iclass-backup:iclass'],
            'var/lib/iclass/backup-drive/cache': ['2700', 'iclass-backup:iclass-backup'],
            'etc/iclass': ['0750', 'root:iclass'],
            'etc/iclass/rclone': ['0700', 'iclass-backup:iclass-backup'],
        };
        Object.entries(pastas).forEach(([pasta, [esperado, dono]]) => {
            const completo = path.join(raiz, pasta);
            assert.equal(modo(completo), esperado, pasta);
            assert.ok(log.includes(`chown -h -- ${dono} ${completo}`), `chown -h -- ${dono} ${pasta}`);
        });
        assert.equal(log.some(linha => /^chown (?!-h -- |-R root:root )/.test(linha)), false, 'todo chown do instalador é -h (ou -R root:root no programa)');
        // Dentro das pastas dos usuários, quem cria e acerta o modo é o próprio dono.
        ['dados', 'conteudo', 'cursos-arquivados'].forEach(nome => {
            const completo = path.join(raiz, 'var/lib/iclass/app', nome);
            assert.ok(log.includes(`runuser -u iclass -- mkdir -p -- ${completo}`), nome);
            assert.ok(log.includes(`runuser -u iclass -- chmod -- 0750 ${completo}`), nome);
        });
        assert.ok(log.includes(`runuser -u iclass-backup -- mkdir -p -- ${path.join(raiz, 'var/lib/iclass/backup-drive/cache')}`));
        assert.ok(log.includes(`runuser -u iclass-backup -- chmod -- 0700 ${path.join(raiz, 'var/lib/iclass/backup-drive/cache')}`));
        assert.equal(fs.existsSync(path.join(raiz, 'var/lib/iclass/dados')), false, 'nada no lugar antigo');

        // Usuários de sistema sem shell; o iclass-backup lê os backups pelo grupo iclass.
        assert.ok(log.includes('groupadd --system iclass'));
        // HOME numa pasta que não existe: nada que o IClass grave vira código carregado pelo
        // Node na próxima partida (~/.node_modules).
        assert.ok(log.some(linha => /^useradd --system --gid iclass --home-dir \/nonexistent --no-create-home .*--shell \/usr\/sbin\/nologin .* iclass$/.test(linha)));
        assert.ok(log.some(linha => /^useradd --system --user-group .*--shell \/usr\/sbin\/nologin .* iclass-backup$/.test(linha)));
        assert.ok(log.includes('usermod -a -G iclass iclass-backup'));
        assert.ok(log.includes('timedatectl set-timezone America/Sao_Paulo'));

        // Programa: a versão do pacote, só leitura para o IClass, com as pastas de dados.
        assert.equal(ler(path.join(raiz, 'opt/iclass/programa/versao-atual.txt')), '3.2.0\n');
        assert.equal(modo(path.join(raiz, 'opt/iclass/programa/3.2.0/node/node')), '0755');
        assert.equal(modo(path.join(raiz, 'opt/iclass/programa/3.2.0/backend/server.js')), '0644');
        assert.ok(log.includes(`chown -R root:root ${path.join(raiz, 'opt/iclass/programa/.instalando-3.2.0')}`));
        assert.deepEqual(JSON.parse(ler(path.join(raiz, 'opt/iclass/programa/3.2.0/iclass-pastas.json'))), {
            dados: path.join(raiz, 'var/lib/iclass/app/dados'),
            conteudo: path.join(raiz, 'var/lib/iclass/app/conteudo'),
            cursosArquivados: path.join(raiz, 'var/lib/iclass/app/cursos-arquivados'),
        });
        assert.deepEqual(fs.readdirSync(path.join(raiz, 'opt/iclass/programa')).sort(), ['3.2.0', 'versao-atual.txt']);

        // Scripts e unidades: cópias iguais às do repositório.
        ['instalar.sh', 'atualizar.sh', 'backup-drive.sh', 'configurar-drive.sh', 'restaurar-do-drive.sh', 'iclass-iniciar.sh', 'comum.sh', 'nomes.sh'].forEach(nome => {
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
        assert.ok(log.includes(`chown -h -- root:iclass ${envArquivo}`));
        ['ICLASS_MODO=servidor', 'ICLASS_URL_PUBLICA=https://iclass.escola.com.br', 'ICLASS_HOST=127.0.0.1', 'PORT=3000',
            'TZ=America/Sao_Paulo', 'ICLASS_EMAIL_AVISOS=alan@escola.com.br', 'ICLASS_DATA_DIR=/var/lib/iclass/app/dados',
            'ICLASS_CONTENT_DIR=/var/lib/iclass/app/conteudo', 'ICLASS_ARCHIVE_DIR=/var/lib/iclass/app/cursos-arquivados']
            .forEach(linha => assert.ok(env.split('\n').includes(linha), linha));
        assert.doesNotMatch(env, /@[A-Z]+@|^\s*TEST_MODE/m);

        // Caddyfile: HTTPS automático para o domínio, repasse só para o próprio servidor, sem a
        // API de administração do Caddy e sem a rota de controle do IClass para a internet.
        const caddy = ler(path.join(raiz, 'etc/caddy/Caddyfile'));
        assert.match(caddy, /^iclass\.escola\.com\.br \{$/m);
        assert.match(caddy, /^\s*email alan@escola\.com\.br$/m);
        assert.match(caddy, /^\s*admin off$/m);
        assert.match(caddy, /^\s*@controle path \/api\/system\/control \/api\/system\/control\/\*$/m);
        assert.match(caddy, /^\s*respond @controle 404$/m);
        assert.ok(caddy.indexOf('respond @controle') < caddy.indexOf('reverse_proxy'));
        assert.match(caddy, /reverse_proxy 127\.0\.0\.1:3000 \{/);
        // O endereço de quem visita é o da conexão: um X-Real-IP ou Forwarded mandado pelo
        // próprio visitante não passa para o IClass. E nada diz a quem visita que programas
        // o servidor usa.
        const repasse = /reverse_proxy 127\.0\.0\.1:3000 \{([^}]*)\}/.exec(caddy)[1];
        assert.match(repasse, /^\s*header_up -X-Real-IP$/m);
        assert.match(repasse, /^\s*header_up -Forwarded$/m);
        assert.match(caddy, /^\s*-X-Powered-By$/m);
        assert.match(caddy, /^\s*-Server$/m);
        assert.doesNotMatch(caddy, /@[A-Z]+@/);
        // Conferido pelo Caddy antes de ir para o lugar (o provisório não fica).
        const novo = path.join(raiz, 'etc/caddy/Caddyfile.iclass-novo');
        assert.ok(log.includes(`caddy validate --config ${novo} --adapter caddyfile`));
        assert.equal(fs.existsSync(novo), false);

        // Programas do Ubuntu (o Caddy do próprio Ubuntu no 24.04) e atualizações automáticas.
        const instalados = ler(path.join(s.estado, 'apt-instalados')).split('\n');
        ['caddy', 'rclone', 'ufw', 'unattended-upgrades', 'unzip', 'curl'].forEach(nome => assert.ok(instalados.includes(nome), nome));
        assert.equal(log.some(linha => /^(gpg|curl -fsSL)/.test(linha)), false, 'sem repositório de fora no 24.04');
        assert.equal(fs.existsSync(path.join(raiz, 'etc/apt/sources.list.d/caddy-stable.list')), false);
        assert.equal(fs.existsSync(path.join(raiz, 'etc/apt/sources.list.d/iclass-rclone-24-04.sources')), false, 'no 24.04 o rclone é o do próprio sistema');
        assert.equal(fs.existsSync(path.join(raiz, 'etc/apt/preferences.d/iclass-rclone-24-04.pref')), false);
        assert.match(r.saida, /Caddy: do repositório do Ubuntu \(componente universe, mantido pela comunidade do Ubuntu; as correções de segurança chegam pelas atualizações automáticas\)\./);
        assert.match(ler(path.join(raiz, 'etc/apt/apt.conf.d/20auto-upgrades')), /APT::Periodic::Unattended-Upgrade "1";/);
        const atualizacoes = ler(path.join(raiz, 'etc/apt/apt.conf.d/52iclass-atualizacoes'));
        assert.match(atualizacoes, /Unattended-Upgrade::Automatic-Reboot "true";/);
        assert.doesNotMatch(atualizacoes, /cloudsmith|noble/);
        // A saída do atualizar.sh e do restaurar-do-drive.sh (/var/log/iclass) é rodada todo
        // mês e guardada por um ano (sem crescer para sempre).
        const rodizio = path.join(raiz, 'etc/logrotate.d/iclass');
        assert.match(ler(rodizio), /^\/var\/log\/iclass\/\*\.log \{\n\tmonthly\n\trotate 12\n\tcompress\n\tdelaycompress\n\tmissingok\n\tnotifempty\n\tcopytruncate\n\}$/m);
        assert.equal((fs.statSync(rodizio).mode & 0o777).toString(8), '644');

        // Firewall: entrada fechada, só SSH (com limite de tentativas), 80 e 443. A porta do
        // SSH vem do sshd -T, lido antes de ligar o firewall.
        assert.ok(log.includes('ufw default deny incoming'));
        assert.ok(log.includes('ufw default allow outgoing'));
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n'), ['ufw limit 22/tcp', 'ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp']);
        assert.ok(fs.existsSync(path.join(s.estado, 'ufw.ativo')));
        assert.ok(log.indexOf('sshd -T') >= 0 && log.indexOf('sshd -T') < log.indexOf('ufw --force enable'));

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
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
        const envArquivo = path.join(s.raiz, 'etc/iclass/iclass.env');
        fs.appendFileSync(envArquivo, 'ICLASS_DRIVE_GUARDAR_DIAS=30\n');
        const antes = fotografia(s.raiz);
        s.limparLog();
        // Sem --dominio e --email: usa os da instalação anterior (nada é perguntado).
        const r = s.instalar(['--pacote', zip]);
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
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n'), ['ufw limit 22/tcp', 'ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp']);
        assert.equal(log.some(linha => linha.startsWith('caddy validate')), true, 'o Caddyfile é conferido toda vez');
        assert.ok(log.includes('usermod -a -G iclass iclass-backup'));
        // Trocar o domínio troca só ICLASS_URL_PUBLICA (e o Caddyfile), e reinicia o IClass.
        s.limparLog();
        const outro = s.instalar(['--pacote', zip, '--dominio', 'aulas.escola.com.br']);
        assert.equal(outro.codigo, 0, outro.tudo);
        const env = ler(envArquivo);
        assert.match(env, /^ICLASS_URL_PUBLICA=https:\/\/aulas\.escola\.com\.br$/m);
        assert.match(env, /^ICLASS_DRIVE_GUARDAR_DIAS=30$/m);
        assert.match(env, /^ICLASS_EMAIL_AVISOS=alan@escola\.com\.br$/m);
        assert.match(ler(path.join(s.raiz, 'etc/caddy/Caddyfile')), /^aulas\.escola\.com\.br \{$/m);
        // restart (não reload): sem a API de administração do Caddy, o reload não funciona.
        assert.ok(s.log().includes('systemctl restart caddy.service'));
        assert.equal(s.log().some(linha => /^systemctl (reload|reload-or-restart) caddy/.test(linha)), false);
        assert.ok(s.log().includes('systemctl restart iclass.service'));
        // Drive ligado num servidor novo que ainda espera a restauração: o fim do instalador
        // lembra da pausa (nada vai para o Drive) e de como tirar.
        fs.writeFileSync(path.join(s.raiz, 'etc/iclass/rclone/rclone.conf'), '[iclass-drive]\ntype = drive\n\n[iclass-cripto]\ntype = crypt\n');
        assert.doesNotMatch(s.instalar(['--pacote', zip]).tudo, /PAUSADA/);
        fs.writeFileSync(path.join(s.raiz, 'var/lib/iclass/backup-drive/pausado'), 'pausada\n');
        const pausado = s.instalar(['--pacote', zip]);
        assert.equal(pausado.codigo, 0, pausado.tudo);
        assert.match(pausado.saida, /2\. O backup no Google Drive já está configurado\./);
        assert.match(pausado.tudo, /a cópia automática para o Google Drive está PAUSADA desde .*backup-drive\.sh --retomar/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh pergunta o domínio e o e-mail; Caddyfile de antes guardado; portas SSH da sessão e do --porta-ssh no firewall', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        fs.mkdirSync(path.join(s.raiz, 'etc/caddy'), { recursive: true });
        fs.writeFileSync(path.join(s.raiz, 'etc/caddy/Caddyfile'), ':80 {\n\troot * /usr/share/caddy\n\tfile_server\n}\n');
        const r = s.instalar(['--pacote', zip, '--porta-ssh', '2200'], {
            input: 'HTTPS://IClass.Escola.com.br/\nalan@escola.com.br\n',
            env: { SSH_CONNECTION: '203.0.113.9 51000 198.51.100.7 2222', SIM_DNS: '198.51.100.7' },
        });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(ler(path.join(s.raiz, 'etc/iclass/iclass.env')), /^ICLASS_URL_PUBLICA=https:\/\/iclass\.escola\.com\.br$/m);
        assert.equal(ler(path.join(s.raiz, 'etc/caddy/Caddyfile.antes-do-iclass')), ':80 {\n\troot * /usr/share/caddy\n\tfile_server\n}\n');
        assert.match(r.saida, /Caddyfile\.antes-do-iclass/);
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n').sort(),
            ['ufw limit 2200/tcp', 'ufw limit 2222/tcp', 'ufw limit 22/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp', 'ufw allow 80/tcp'].sort());
        assert.match(r.saida, /aponta para: 198\.51\.100\.7/);
        // Sem resposta (sem terminal) e sem instalação anterior: recusa com o código 2.
        const { s: s2, zip: zip2 } = await simulacaoComPacote();
        try {
            const semResposta = s2.instalar(['--pacote', zip2]);
            assert.equal(semResposta.codigo, 2);
            assert.match(semResposta.erro, /Sem resposta para a pergunta/);
            const dominioRuim = s2.instalar(['--pacote', zip2, '--dominio', 'iclass escola', '--email', 'alan@escola.com.br']);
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
        const r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        const log = s.log();
        // A chave do repositório do Caddy só entra com a impressão digital fixada no script.
        const baixou = log.findIndex(linha => /^curl -fsSL -o \S+ https:\/\/dl\.cloudsmith\.io\/public\/caddy\/stable\/gpg\.key$/.test(linha));
        const conferiu = log.findIndex((linha, i) => i > baixou && /^gpg --batch --quiet --show-keys --with-colons -- \S+$/.test(linha));
        const gravou = log.indexOf('gpg --batch --dearmor');
        assert.ok(baixou >= 0 && conferiu > baixou && gravou > conferiu, log.join('\n'));
        const chave = path.join(s.raiz, 'usr/share/keyrings/caddy-stable-archive-keyring.gpg');
        assert.equal(ler(chave), 'CHAVE FALSA DO CADDY\n');
        assert.equal(modo(chave), '0644');
        assert.match(r.saida, /Chave do repositório do Caddy conferida \(65760C51EDEA2017CEA2CA15155B6D79CA56EA34\)\./);
        assert.equal(ler(path.join(s.raiz, 'etc/apt/sources.list.d/caddy-stable.list')),
            'deb [signed-by=/usr/share/keyrings/caddy-stable-archive-keyring.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main\n');
        const atualizacoes = ler(path.join(s.raiz, 'etc/apt/apt.conf.d/52iclass-atualizacoes'));
        assert.match(atualizacoes, /Origins-Pattern \{ "site=dl\.cloudsmith\.io"; \};/);
        assert.match(r.saida, /Caddy: do repositório oficial do Caddy\./);

        // O rclone do 22.04 (1.53) não serve para o Google Drive: vem o do Ubuntu 24.04, só ele,
        // pelo arquivo oficial do Ubuntu (a mesma chave), com as correções de segurança dele
        // nas atualizações automáticas.
        const fontes = ler(path.join(s.raiz, 'etc/apt/sources.list.d/iclass-rclone-24-04.sources'));
        assert.match(fontes, /^Types: deb$/m);
        assert.match(fontes, /^URIs: http:\/\/archive\.ubuntu\.com\/ubuntu$/m);
        assert.match(fontes, /^Suites: noble noble-updates noble-security$/m);
        assert.match(fontes, /^Components: universe$/m);
        assert.match(fontes, /^Signed-By: \/usr\/share\/keyrings\/ubuntu-archive-keyring\.gpg$/m);
        const prioridade = ler(path.join(s.raiz, 'etc/apt/preferences.d/iclass-rclone-24-04.pref'));
        const registros = prioridade.trim().split(/\n\n/).map(bloco => Object.fromEntries(bloco.split('\n').filter(linha => !linha.startsWith('Explanation:')).map(linha => linha.split(': '))));
        assert.deepEqual(registros, [
            { Package: 'rclone', Pin: 'release n=noble', 'Pin-Priority': '600' },
            { Package: '*', Pin: 'release n=noble', 'Pin-Priority': '100' },
        ]);
        assert.equal(ler(path.join(s.estado, 'apt-updates')).split('\n')[0], 'update com-rclone-24.04', 'a regra vem antes do apt-get update');
        // O apt ignora (só com um aviso) arquivo com nome fora da regra dele: aqui, a regra do
        // rclone ignorada deixaria o 24.04 inteiro com prioridade 500 (o servidor viraria 24.04
        // pela metade no próximo apt upgrade). Confere todo arquivo que o instalador gravou.
        aptAceitaOsNomes(path.join(s.raiz, 'etc/apt'));
        assert.ok(ler(path.join(s.estado, 'apt-instalados')).split('\n').includes('rclone'));
        assert.match(atualizacoes, /Origins-Pattern \{ "origin=Ubuntu,archive=noble-security"; \};/);
        assert.match(r.saida, /o rclone \(que faz o backup no Google Drive\) vem do Ubuntu 24\.04/);
        assert.match(r.saida, /rclone 1\.60\.1 \(o backup no Google Drive\), do Ubuntu 24\.04\./);
        assert.match(r.saida, /Ligue o backup no Google Drive/);
        // De novo: a chave, a lista e a regra do rclone ficam (nada baixado outra vez).
        const antes = fs.statSync(path.join(s.raiz, 'etc/apt/preferences.d/iclass-rclone-24-04.pref')).mtimeMs;
        s.limparLog();
        assert.equal(s.instalar(['--pacote', zip]).codigo, 0);
        assert.equal(s.log().some(linha => /^(gpg --batch --dearmor|curl -fsSL)/.test(linha)), false, 'a chave que está lá confere: nada baixado');
        assert.ok(s.log().some(linha => linha.startsWith('gpg --batch --quiet --show-keys --with-colons -- ')), 'a chave que está lá é conferida');
        assert.equal(fs.statSync(path.join(s.raiz, 'etc/apt/preferences.d/iclass-rclone-24-04.pref')).mtimeMs, antes);
        // O Caddy do Ubuntu não existe no 22.04: forçar essa origem é recusado.
        const forcado = s.instalar(['--pacote', zip], { env: { ICLASS_CADDY_ORIGEM: 'ubuntu' } });
        assert.equal(forcado.codigo, 2);
        assert.match(forcado.erro, /O Ubuntu 22\.04 não tem o pacote do Caddy/);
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
        let r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não confere com o IClass-3\.2\.0-linux-x64\.zip\.sha256/);
        nada();
        fs.rmSync(sidecar);
        r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Falta o arquivo IClass-3\.2\.0-linux-x64\.zip\.sha256/);
        nada();
        fs.writeFileSync(sidecar, original);
        // O pacote do Windows (outro nome).
        const windows = path.join(s.topo, 'pacotes', 'IClass-3.2.0-win-x64.zip');
        fs.copyFileSync(zip, windows);
        r = s.instalar(['--pacote', windows, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Use o pacote para Linux, não o do Windows/);
        nada();
        // Sistema que não é Ubuntu 22.04/24.04.
        const osRelease = path.join(s.raiz, 'etc/os-release');
        fs.writeFileSync(osRelease, 'ID=debian\nVERSION_ID="12"\n');
        r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Este servidor é debian 12\. O IClass instala no Ubuntu 24\.04/);
        fs.writeFileSync(osRelease, 'ID=ubuntu\nVERSION_ID="20.04"\n');
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 1);
        nada();
        fs.writeFileSync(osRelease, 'ID=ubuntu\nVERSION_ID="24.04"\n');
        // Versão sem o modo servidor: recusada sem deixar pasta pela metade.
        const antigo = await sim.criarPacote(path.join(s.topo, 'antigo'), '3.1.0', { semModoServidor: true });
        r = s.instalar(['--pacote', antigo, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Pacote recusado: a versão 3\.1\.0 não tem o modo servidor/);
        assert.deepEqual(fs.readdirSync(path.join(s.raiz, 'opt/iclass/programa')), []);
        assert.equal(s.log().some(linha => /^systemctl (start|restart|enable)/.test(linha)), false);
        // Versão do nome diferente da de dentro do pacote.
        const trocado = path.join(s.topo, 'trocado', 'IClass-3.9.9-linux-x64.zip');
        fs.mkdirSync(path.dirname(trocado));
        fs.copyFileSync(zip, trocado);
        fs.writeFileSync(`${trocado}.sha256`, `${sim.sha256(fs.readFileSync(trocado))}  IClass-3.9.9-linux-x64.zip\n`);
        r = s.instalar(['--pacote', trocado, ...ENDERECO]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /a versão de dentro do pacote não é a 3\.9\.9/);
        // Instalado o 3.2.0, outro pacote vai pelo atualizar.sh.
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
        const novo = await sim.criarPacote(path.join(s.topo, 'novo'), '3.3.0');
        r = s.instalar(['--pacote', novo]);
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /O IClass 3\.2\.0 já está instalado aqui\. Para passar para a 3\.3\.0, use: sudo \/opt\/iclass\/scripts\/atualizar\.sh/);
        assert.equal(ler(path.join(s.raiz, 'opt/iclass/programa/versao-atual.txt')), '3.2.0\n');
        // TEST_MODE na configuração: o instalador não liga o IClass com ele.
        fs.appendFileSync(path.join(s.raiz, 'etc/iclass/iclass.env'), 'TEST_MODE=1\n');
        s.limparLog();
        r = s.instalar(['--pacote', zip]);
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
        const r = s.instalar(['--pacote', zip, ...ENDERECO], { env: { SIM_VERSOES_QUEBRADAS: '3.2.0' } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /o IClass não respondeu\. Veja o motivo com: sudo journalctl -u iclass -n 60/);
        // A instalação ficou feita: rodar de novo, com o IClass bom, termina.
        assert.equal(s.instalar(['--pacote', zip]).codigo, 0);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh com rclone antigo demais para o Google Drive: avisa no fim em vez de mandar ligar o backup', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote('3.2.0', { rclone: '1.53.3' });
    try {
        const r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Aviso: o rclone instalado \(1\.53\.3\) é antigo demais para o Google Drive \(precisa do 1\.56 ou mais novo\)\./);
        assert.match(r.saida, /o backup no Google Drive AINDA NÃO FUNCIONA neste servidor: o rclone instalado \(1\.53\.3\)/);
        assert.doesNotMatch(r.saida, /Ligue o backup no Google Drive/);
        // O mesmo aviso do configurar-drive.sh, que recusa esse rclone e manda rodar o instalador.
        const cfg = s.rodar('configurar-drive.sh', [], { env: { PATH: s.rcloneDeVersao('1.53.3') } });
        assert.equal(cfg.codigo, 1);
        assert.match(cfg.erro, /O rclone deste servidor \(1\.53\.3\) é antigo demais para o Google Drive \(precisa do 1\.56 ou mais novo\)\. Rode o instalador de novo/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh no Ubuntu 24.04 tira a regra do rclone que ficou do tempo do 22.04 (servidor atualizado para o 24.04)', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const fontes = path.join(s.raiz, 'etc/apt/sources.list.d/iclass-rclone-24-04.sources');
        const prioridade = path.join(s.raiz, 'etc/apt/preferences.d/iclass-rclone-24-04.pref');
        [fontes, prioridade].forEach(arquivo => {
            fs.mkdirSync(path.dirname(arquivo), { recursive: true });
            fs.writeFileSync(arquivo, 'do 22.04\n');
        });
        const r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(fs.existsSync(fontes), false);
        assert.equal(fs.existsSync(prioridade), false);
        assert.match(r.saida, /regra do tempo do Ubuntu 22\.04, que saiu/);
        assert.equal(ler(path.join(s.estado, 'apt-updates')).split('\n')[0], 'update', 'a regra saiu antes do apt-get update');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] firewall: a porta do SSH vem do sshd -T (o sudo apaga o SSH_CONNECTION); sem saber a porta, o firewall não liga; avisa SSH com senha', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        // SSH na porta 2222, rodando com sudo (sem SSH_CONNECTION) e sem --porta-ssh.
        let r = s.instalar(['--pacote', zip, ...ENDERECO], { env: { SSH_CONNECTION: '', SIM_SSHD_PORTAS: '2222' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.deepEqual(ler(path.join(s.estado, 'ufw.regras')).trim().split('\n'), ['ufw limit 22/tcp', 'ufw limit 2222/tcp', 'ufw allow 80/tcp', 'ufw allow 443/tcp', 'ufw allow 443/udp']);
        assert.match(r.saida, /Abertas: SSH \(22 2222\), 80 e 443\./);
        assert.doesNotMatch(r.tudo, /aceita entrar com senha/);
    } finally {
        s.apagar();
    }
    const { s: s2, zip: zip2 } = await simulacaoComPacote();
    try {
        // sshd -T falhou e nada diz a porta: o firewall não é ligado (ninguém fica trancado).
        let r = s2.instalar(['--pacote', zip2, ...ENDERECO], { env: { SSH_CONNECTION: '', SIM_SSHD_FALHA: '1' } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /Não deu para descobrir em que porta o SSH deste servidor escuta \(sshd -T\), então o firewall NÃO foi ligado.*--porta-ssh 22/);
        assert.equal(fs.existsSync(path.join(s2.estado, 'ufw.ativo')), false);
        assert.equal(s2.log().some(linha => /^ufw (limit|allow|default|--force)/.test(linha)), false);
        // Com a porta dita, liga.
        r = s2.instalar(['--pacote', zip2, '--porta-ssh', '22'], { env: { SSH_CONNECTION: '', SIM_SSHD_FALHA: '1' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.ok(fs.existsSync(path.join(s2.estado, 'ufw.ativo')));
        // Já ligado, sshd -T falhando de novo não impede (as regras de antes continuam).
        r = s2.instalar(['--pacote', zip2], { env: { SSH_CONNECTION: '', SIM_SSHD_FALHA: '1' } });
        assert.equal(r.codigo, 0, r.tudo);
        // SSH que aceita senha e root com senha: avisa e manda ao "Proteger o SSH" (sem mudar o SSH).
        r = s2.instalar(['--pacote', zip2], { env: { SIM_SSHD_SENHA: 'yes', SIM_SSHD_ROOT: 'yes' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Aviso: o SSH deste servidor aceita entrar com senha\..*"Proteger o SSH"/);
        assert.match(r.saida, /Aviso: o SSH deste servidor deixa entrar como root com senha\./);
        assert.match(r.saida, /3\. Proteja o SSH/);
        assert.equal(s2.log().some(linha => /sshd_config/.test(linha)), false);
    } finally {
        s2.apagar();
    }
});

test('[UC-SERVIDOR-050] Caddyfile que o Caddy recusa nunca vai para o lugar: o de antes fica e nada é religado', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
        const caddyfile = path.join(s.raiz, 'etc/caddy/Caddyfile');
        const antes = ler(caddyfile);
        s.limparLog();
        const r = s.instalar(['--pacote', zip, '--dominio', 'outro.escola.com.br'], { env: { SIM_CADDY_INVALIDO: '1' } });
        assert.equal(r.codigo, 1);
        assert.match(r.erro, /não passou na conferência do Caddy \(caddy validate\)\. Nada mudou no site\./);
        assert.equal(ler(caddyfile), antes);
        assert.equal(fs.existsSync(`${caddyfile}.iclass-novo`), false);
        assert.equal(s.log().some(linha => /^systemctl (start|restart)/.test(linha)), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh no Ubuntu 22.04: chave do Caddy com outra impressão digital é recusada; a que estava no lugar e não confere é trocada', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote('3.2.0', { ubuntu: '22.04' });
    try {
        const chave = path.join(s.raiz, 'usr/share/keyrings/caddy-stable-archive-keyring.gpg');
        const lista = path.join(s.raiz, 'etc/apt/sources.list.d/caddy-stable.list');
        // O servidor de download entregou outra chave: nada do repositório do Caddy entra.
        let r = s.instalar(['--pacote', zip, ...ENDERECO], { env: { SIM_CADDY_CHAVE: 'CHAVE DE OUTRA PESSOA' } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /A chave baixada do repositório do Caddy não é a esperada \(impressão digital 11112222333344445555666677778888999900AA; a certa é 65760C51EDEA2017CEA2CA15155B6D79CA56EA34\)\. Nada foi instalado do repositório do Caddy\./);
        assert.equal(fs.existsSync(chave), false);
        assert.equal(fs.existsSync(lista), false);
        assert.equal(s.log().includes('gpg --batch --dearmor'), false);
        assert.equal((fs.existsSync(path.join(s.estado, 'apt-instalados')) ? ler(path.join(s.estado, 'apt-instalados')) : '').split('\n').includes('caddy'), false);
        // Uma chave que já estava no lugar e não é a do Caddy: baixada e conferida de novo.
        fs.mkdirSync(path.dirname(chave), { recursive: true });
        fs.writeFileSync(chave, 'CHAVE DE OUTRA PESSOA\n');
        s.limparLog();
        r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(chave), 'CHAVE FALSA DO CADDY\n');
        assert.ok(s.log().some(linha => /^curl -fsSL -o \S+ https:\/\/dl\.cloudsmith\.io\/public\/caddy\/stable\/gpg\.key$/.test(linha)));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh: uma instalação, atualização ou restauração por vez (a mesma trava do atualizar.sh)', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const r = s.rodarComTrava('instalar.sh', ['--pacote', zip, ...ENDERECO], { env: { PATH: s.rcloneDeVersao('1.60.1') } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Já há uma instalação, atualização ou restauração do IClass rodando neste servidor\. Espere ela terminar e rode de novo\./);
        assert.equal(fs.existsSync(path.join(s.raiz, 'opt')), false, 'nada instalado');
        assert.equal(s.log().some(linha => /^(apt-get|useradd|systemctl)/.test(linha)), false);
        // Uma trava que é um link (atalho) é recusada, sem abrir o arquivo do outro lado.
        const trava = path.join(s.raiz, 'run/iclass-admin/atualizar.lock');
        const alvo = path.join(s.topo, 'arquivo-do-root');
        fs.writeFileSync(alvo, 'NAO-MEXER\n');
        fs.rmSync(trava, { force: true });
        fs.symlinkSync(alvo, trava);
        const link = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(link.codigo, 1);
        assert.match(link.erro, /A trava .*iclass-admin\/atualizar\.lock é um link \(atalho\)/);
        assert.equal(ler(alvo), 'NAO-MEXER\n');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh de outro pacote não grava scripts e unidades por cima dos que vêm no pacote (só com --forcar)', { skip: PULAR }, async () => {
    // O pacote leva scripts/servidor/ (N8b): o instalar.sh que roda precisa ser o dele.
    const { s, zip } = await simulacaoComPacote('3.2.0', { pacote: { scriptsServidor: true, extra: { 'scripts/servidor/backup-drive.sh': '#!/usr/bin/env bash\n# o backup-drive.sh de outra versão\n' } } });
    try {
        let r = s.instalar(['--pacote', zip, ...ENDERECO]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Estes scripts \(.*\) não são os que vêm dentro do pacote 3\.2\.0 \(diferem: backup-drive\.sh\)\..*--forcar\. Nada foi mudado\./);
        assert.equal(fs.existsSync(path.join(s.raiz, 'opt')), false, 'nada instalado');
        assert.equal(fs.existsSync(path.join(s.raiz, 'etc/systemd/system/iclass.service')), false);
        r = s.instalar(['--pacote', zip, ...ENDERECO, '--forcar']);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Aviso: estes scripts não são os do pacote 3\.2\.0 \(diferem: backup-drive\.sh\); instalando assim mesmo \(--forcar\)\./);
    } finally {
        s.apagar();
    }
    // O pacote com os mesmos scripts: instala sem perguntar nada.
    const igual = await simulacaoComPacote('3.2.0', { pacote: { scriptsServidor: true } });
    try {
        const r = igual.s.instalar(['--pacote', igual.zip, ...ENDERECO]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, /--forcar/);
    } finally {
        igual.s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh: o root nunca segue um link plantado nas pastas do iclass-backup (cache e rclone.conf) nem do iclass (pastas de dados)', { skip: PULAR }, async () => {
    // Cada ponto, numa instalação já feita: o dono da pasta troca o que é dele por um link para
    // um arquivo (ou pasta) "do root". O instalador recusa e o arquivo do outro lado fica
    // como estava (modo e conteúdo).
    const pontos = [
        ['var/lib/iclass/backup-drive/cache', 'pasta'],
        ['etc/iclass/rclone/rclone.conf', 'arquivo'],
        ['var/lib/iclass/app/dados', 'pasta'],
        ['var/lib/iclass/app/conteudo', 'pasta'],
    ];
    for (const [ponto, tipo] of pontos) {
        const { s, zip } = await simulacaoComPacote();
        try {
            assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
            const alvo = path.join(s.topo, `do-root-${path.basename(ponto)}`);
            if (tipo === 'arquivo') fs.writeFileSync(alvo, 'ARQUIVO-DO-ROOT\n', { mode: 0o644 });
            else fs.mkdirSync(alvo, { mode: 0o755 });
            fs.chmodSync(alvo, tipo === 'arquivo' ? 0o644 : 0o755);
            const completo = path.join(s.raiz, ponto);
            fs.rmSync(completo, { recursive: true, force: true });
            fs.symlinkSync(alvo, completo);
            s.limparLog();
            const r = s.instalar(['--pacote', zip]);
            assert.equal(r.codigo, 1, `${ponto}: ${r.tudo}`);
            assert.match(r.erro, /é um link \(atalho\) para outro lugar.*Por segurança nada foi mudado nele\. Veja docs\/SERVIDOR\.md, "Se o servidor foi invadido"\./, ponto);
            assert.equal(modo(alvo), tipo === 'arquivo' ? '0644' : '0755', `${ponto}: o modo do alvo mudou`);
            if (tipo === 'arquivo') assert.equal(ler(alvo), 'ARQUIVO-DO-ROOT\n', ponto);
            assert.equal(s.log().some(linha => linha.startsWith('chown') && linha.endsWith(completo)), false, `${ponto}: chown no link`);
            assert.ok(fs.lstatSync(completo).isSymbolicLink(), `${ponto}: o link ficou (para quem for olhar)`);
        } finally {
            s.apagar();
        }
    }
    // rclone.conf com outro nome no disco (link duro para um arquivo de fora): recusado.
    const { s, zip } = await simulacaoComPacote();
    try {
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
        const alvo = path.join(s.topo, 'shadow-de-mentira');
        fs.writeFileSync(alvo, 'SENHAS\n', { mode: 0o640 });
        fs.chmodSync(alvo, 0o640);
        fs.linkSync(alvo, path.join(s.raiz, 'etc/iclass/rclone/rclone.conf'));
        const r = s.instalar(['--pacote', zip]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /rclone\.conf tem outro nome no disco \(link duro\)\. Por segurança nada foi mudado nele\./);
        assert.equal(modo(alvo), '0640');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh leva as pastas de dados do jeito antigo (/var/lib/iclass/dados) para /var/lib/iclass/app, sem apagar nada', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        assert.equal(s.instalar(['--pacote', zip, ...ENDERECO]).codigo, 0);
        // Como ficava uma instalação de teste de antes do app/: dados direto em /var/lib/iclass.
        const varlib = path.join(s.raiz, 'var/lib/iclass');
        fs.rmSync(path.join(varlib, 'app'), { recursive: true });
        fs.mkdirSync(path.join(varlib, 'dados/backups'), { recursive: true });
        fs.writeFileSync(path.join(varlib, 'dados/database.db'), 'BANCO-DA-ESCOLA');
        fs.mkdirSync(path.join(varlib, 'conteudo'));
        fs.writeFileSync(path.join(varlib, 'conteudo/Apostila.md'), '# Apostila');
        const envArquivo = path.join(s.raiz, 'etc/iclass/iclass.env');
        fs.writeFileSync(envArquivo, ler(envArquivo).replace(/\/var\/lib\/iclass\/app\//g, '/var/lib/iclass/'));
        s.limparLog();
        const r = s.instalar(['--pacote', zip]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(ler(path.join(varlib, 'app/dados/database.db')), 'BANCO-DA-ESCOLA');
        assert.equal(ler(path.join(varlib, 'app/conteudo/Apostila.md')), '# Apostila');
        assert.equal(fs.existsSync(path.join(varlib, 'dados')), false);
        assert.match(r.saida, /Pasta \S+\/var\/lib\/iclass\/dados movida para \S+\/var\/lib\/iclass\/app\/dados\./);
        const env = ler(envArquivo);
        ['ICLASS_DATA_DIR=/var/lib/iclass/app/dados', 'ICLASS_CONTENT_DIR=/var/lib/iclass/app/conteudo', 'ICLASS_ARCHIVE_DIR=/var/lib/iclass/app/cursos-arquivados']
            .forEach(linha => assert.ok(env.split('\n').includes(linha), linha));
        const log = s.log();
        const parou = log.indexOf('systemctl stop iclass.service');
        assert.ok(parou >= 0, 'o IClass desligado antes de mover');
        assert.ok(log.findIndex((linha, i) => i > parou && /^systemctl (start|restart) iclass\.service$/.test(linha)) > parou, 'e religado com as pastas novas');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-050] instalar.sh: e-mail com "&", chaves ou aspas é recusado (mudaria o Caddyfile); PORT que não é número de porta também', { skip: PULAR }, async () => {
    const { s, zip } = await simulacaoComPacote();
    try {
        const caddyfile = path.join(s.raiz, 'etc/caddy/Caddyfile');
        const env = path.join(s.raiz, 'etc/iclass/iclass.env');
        // O "&" de um ${a//b/c} vira o texto trocado no bash 5.2 (Ubuntu 24.04): o Caddyfile
        // sairia com "a@EMAIL@b@escola.com.br".
        for (const email of ['a&b@escola.com.br', 'alan@escola.com.br}', 'al"an@escola.com.br', 'alan$HOME@escola.com.br', 'alan@escola']) {
            const r = s.instalar(['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', email]);
            assert.equal(r.codigo, 2, `${email}: ${r.tudo}`);
            assert.match(r.erro, /não parece um e-mail\. Rode de novo com --email voce@exemplo\.com\.br\./, email);
            assert.equal(fs.existsSync(caddyfile), false, email);
            assert.equal(fs.existsSync(env), false, email);
        }
        // Ponto e "+" são de e-mail comum: passam, e vão iguais para o Caddyfile e o iclass.env.
        const ok = s.instalar(['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan.marciano+iclass@escola.com.br']);
        assert.equal(ok.codigo, 0, ok.tudo);
        assert.match(ler(caddyfile), /^\s*email alan\.marciano\+iclass@escola\.com\.br$/m);
        assert.match(ler(env), /^ICLASS_EMAIL_AVISOS=alan\.marciano\+iclass@escola\.com\.br$/m);
        // A porta (PORT do iclass.env, mudada à mão) vai para o Caddyfile: só número de porta.
        const antes = ler(caddyfile);
        for (const porta of ['3000 {', 'abc', '70000', '0']) {
            fs.writeFileSync(env, ler(env).replace(/^PORT=.*$/m, `PORT=${porta}`));
            s.limparLog();
            const r = s.instalar(['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
            assert.equal(r.codigo, 2, `${porta}: ${r.tudo}`);
            assert.match(r.erro, /A porta do IClass no .*iclass\.env \(PORT=.*\) não é um número de porta\. Corrija para PORT=3000/, porta);
            assert.equal(ler(caddyfile), antes, porta);
            assert.equal(s.log().some(linha => /^systemctl (start|restart|reload) caddy/.test(linha)), false, porta);
        }
        fs.writeFileSync(env, ler(env).replace(/^PORT=.*$/m, 'PORT=3100'));
        const outra = s.instalar(['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
        assert.equal(outra.codigo, 0, outra.tudo);
        assert.match(ler(caddyfile), /reverse_proxy 127\.0\.0\.1:3100 \{/);
    } finally {
        s.apagar();
    }
});
