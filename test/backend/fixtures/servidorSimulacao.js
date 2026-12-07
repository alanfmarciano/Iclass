// Simulação do servidor Linux para os testes dos scripts de scripts/servidor (fase 4,
// trilha N, N8a). Cria uma raiz de teste (o papel do / do servidor), uma pasta de comandos
// falsos (systemctl, apt-get, ufw, caddy, useradd, groupadd, usermod, getent, chown,
// timedatectl, runuser, curl, gpg, sshd) que anotam o que fariam num registro e guardam um
// estado pequeno (usuários criados, serviços ligados, regras do firewall), e pacotes de
// mentira do IClass (IClass-<versão>-linux-x64.zip com o .sha256 ao lado), com um node
// falso que faz o papel da backup-cli.
// Os scripts rodam com bash de verdade, em modo de simulação (ICLASS_SIMULAR=1): nada sai
// da raiz de teste, e o script recusa rodar se um comando que mexe no sistema não for o
// falso. O rclone, quando o teste quer, é o de verdade.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const RAIZ_REPO = path.resolve(__dirname, '..', '..', '..');
const PASTA_SCRIPTS = path.join(RAIZ_REPO, 'scripts', 'servidor');

// Comandos falsos. Todos anotam "<comando> <argumentos>" em $ICLASS_SIM_LOG.
const FALSOS = {
    systemctl: `
u() { printf '%s' "$1"; }
case "$1" in
  daemon-reload)
    # Falha uma vez quando o teste pede (falhar-daemon-reload), para a troca falhar no meio.
    if [[ -f $E/falhar-daemon-reload ]]; then rm -f "$E/falhar-daemon-reload"; echo 'Failed to reload daemon: falha de teste' >&2; exit 1; fi
    exit 0 ;;
  enable|disable)
    acao=$1; shift; agora=0
    for x in "$@"; do
      if [[ $x == --now ]]; then agora=1; continue; fi
      if [[ $acao == enable ]]; then touch "$E/systemd/$x.habilitado"; [[ $agora == 1 ]] && touch "$E/systemd/$x.ativo"
      else rm -f "$E/systemd/$x.habilitado"; fi
    done; exit 0 ;;
  start|restart|reload-or-restart)
    # Falha uma vez quando o teste pede (falhar-start), para o "ligar" falhar no meio.
    if [[ $1 == start && -f $E/falhar-start ]]; then rm -f "$E/falhar-start"; echo "Job for $2 failed: falha de teste" >&2; exit 1; fi
    touch "$E/systemd/$2.ativo"; exit 0 ;;
  stop)
    # Demora quando o teste pede (demora-stop, em segundos), para um sinal chegar no meio.
    if [[ -f $E/demora-stop ]]; then echo 'systemctl-stop-esperando' >> "$ICLASS_SIM_LOG"; sleep "$(cat "$E/demora-stop")"; fi
    rm -f "$E/systemd/$2.ativo"; exit 0 ;;
  is-active) shift; [[ $1 == --quiet ]] && shift; [[ -f $E/systemd/$1.ativo ]] && exit 0; exit 3 ;;
  is-failed) shift; [[ $1 == --quiet ]] && shift; [[ -f $E/systemd/$1.falhou ]] && exit 0; exit 1 ;;
esac
exit 0`,
    'apt-get': `
for x in "$@"; do
  if [[ $x == update ]]; then
    # Anota se a regra do rclone do Ubuntu 24.04 já estava lá na hora do update.
    if [[ -f $ICLASS_RAIZ/etc/apt/sources.list.d/iclass-rclone-24-04.sources ]]; then echo 'update com-rclone-24.04' >> "$E/apt-updates"; else echo 'update' >> "$E/apt-updates"; fi
  fi
  case $x in -*|install|update) ;; *) printf '%s\\n' "$x" >> "$E/apt-instalados" ;; esac
done
exit 0`,
    ufw: `
touch "$E/ufw.regras"
case "$1" in
  allow|limit)
    # Como o ufw: a mesma porta com outra ação troca a regra ("Rule updated").
    grep -vxF -e "ufw allow $2" -e "ufw limit $2" "$E/ufw.regras" > "$E/ufw.regras.novo" || true
    printf 'ufw %s %s\\n' "$1" "$2" >> "$E/ufw.regras.novo"
    if ! grep -qxF "ufw $1 $2" "$E/ufw.regras"; then mv "$E/ufw.regras.novo" "$E/ufw.regras"; else rm -f "$E/ufw.regras.novo"; fi ;;
  status) if [[ -f $E/ufw.ativo ]]; then echo 'Status: active'; else echo 'Status: inactive'; fi ;;
  --force) [[ $2 == enable ]] && touch "$E/ufw.ativo" ;;
  enable) touch "$E/ufw.ativo" ;;
  show) echo "Added user rules (see 'ufw status' for running firewall):"; cat "$E/ufw.regras" ;;
esac
exit 0`,
    caddy: `
# validate: o arquivo existe, tem o repasse, chaves { } fechadas e nenhum @MODELO@ sobrando.
if [[ $1 == validate ]]; then
  [[ -n \${SIM_CADDY_INVALIDO:-} ]] && { echo 'Error: adapting config using caddyfile: falha de teste' >&2; exit 1; }
  [[ -f $3 ]] || exit 1
  grep -q reverse_proxy "$3" || { echo 'sem reverse_proxy' >&2; exit 1; }
  grep -Eq '@[A-Z]+@' "$3" && { echo 'marcador do modelo sobrando' >&2; exit 1; }
  abre=$(grep -v '^[[:space:]]*#' "$3" | tr -cd '{' | wc -c); fecha=$(grep -v '^[[:space:]]*#' "$3" | tr -cd '}' | wc -c)
  [[ $abre == "$fecha" ]] || { echo 'chaves desbalanceadas' >&2; exit 1; }
  exit 0
fi
exit 0`,
    useradd: `
nome=\${!#}
printf '%s:x:999:999::/nao-existe:/usr/sbin/nologin\\n' "$nome" >> "$E/passwd"
for x in "$@"; do [[ $x == --user-group ]] && printf '%s:x:999:\\n' "$nome" >> "$E/group"; done
exit 0`,
    groupadd: `
printf '%s:x:999:\\n' "\${!#}" >> "$E/group"
exit 0`,
    usermod: 'exit 0',
    getent: `
case "$1" in
  passwd) grep "^$2:" "$E/passwd" 2> /dev/null && exit 0; exit 2 ;;
  group) grep "^$2:" "$E/group" 2> /dev/null && exit 0; exit 2 ;;
  ahostsv4) if [[ -n \${SIM_DNS:-} ]]; then printf '%s STREAM %s\\n' "$SIM_DNS" "$2"; exit 0; fi; exit 2 ;;
esac
exit 2`,
    chown: 'exit 0',
    timedatectl: 'exit 0',
    // sshd -T: a configuração do SSH que vale (portas, senha e root), do ambiente do teste.
    sshd: `
[[ $1 == -T ]] || exit 1
[[ -n \${SIM_SSHD_FALHA:-} ]] && { echo 'sshd: no hostkeys available -- exiting.' >&2; exit 255; }
for p in \${SIM_SSHD_PORTAS:-22}; do printf 'port %s\\n' "$p"; done
printf 'permitrootlogin %s\\n' "\${SIM_SSHD_ROOT:-without-password}"
printf 'passwordauthentication %s\\n' "\${SIM_SSHD_SENHA:-no}"
exit 0`,
    // gpg --show-keys --with-colons <arquivo>: a chave falsa do Caddy tem a impressão digital
    // da chave de verdade (65760C51...); "CHAVE DE OUTRA PESSOA", outra. --dearmor: a entrada
    // vai como está para a saída (ou para o -o). O resto (a cifra da cópia fora da nuvem) vai
    // para o gpg de verdade (SIM_GPG_REAL), quando há um.
    gpg: `
modo=''; saida=''; ultimo=''; todos=("$@")
while [[ $# -gt 0 ]]; do
  case $1 in --show-keys) modo=mostrar ;; --dearmor) modo=dearmor ;; -o) saida=$2; shift ;; esac
  ultimo=$1; shift
done
case $modo in
  mostrar)
    if grep -q 'CHAVE FALSA DO CADDY' "$ultimo" 2> /dev/null; then
      echo 'pub:-:4096:1:155B6D79CA56EA34:1640000000:::-:::scESC::::::23::0:'
      echo 'fpr:::::::::65760C51EDEA2017CEA2CA15155B6D79CA56EA34:'
      echo 'uid:-::::1640000000::0::Caddy Web Server <contact@caddyserver.com>::::::::::0:'
      echo 'sub:-:4096:1:ABA1F9B8875A6661:1640000000::::::s::::::23:'
      echo 'fpr:::::::::00000000000000000000000000000000ABA1F9B8875A6661:'
      exit 0
    fi
    if grep -q 'CHAVE DE OUTRA PESSOA' "$ultimo" 2> /dev/null; then
      echo 'pub:-:4096:1:9999888877776666:1640000000:::-:::scESC::::::23::0:'
      echo 'fpr:::::::::11112222333344445555666677778888999900AA:'
      exit 0
    fi
    exit 2 ;;
  dearmor) if [[ -n $saida ]]; then cat > "$saida"; else cat; fi; exit 0 ;;
esac
[[ -n \${SIM_GPG_REAL:-} ]] && exec "$SIM_GPG_REAL" "\${todos[@]}"
exit 0`,
    // Anota em fds-herdados os descritores das travas (8 e 9) que chegaram abertos ao
    // comando rodado como outro usuário (o 9, a trava do instalar/atualizar/restaurar, nunca
    // pode chegar).
    runuser: `
for fd in 8 9; do [[ -e /proc/$$/fd/$fd ]] && printf 'fd%s %s\\n' "$fd" "$*" >> "$E/fds-herdados"; done
while [[ $# -gt 0 && $1 != -- ]]; do shift; done
shift
exec "$@"`,
    curl: `
url=\${!#}
case $url in
  */api/health)
    if [[ ! -f $E/systemd/iclass.service.ativo ]]; then echo 'curl: (7) Failed to connect' >&2; exit 7; fi
    versao=$(tr -d '[:space:]' < "$ICLASS_RAIZ/opt/iclass/programa/versao-atual.txt")
    for q in \${SIM_VERSOES_QUEBRADAS:-}; do
      if [[ $q == "$versao" ]]; then printf '{"status":"starting","starting":true,"phase":"loading","version":"%s"}' "$versao"; exit 0; fi
    done
    printf '{"status":"ok","instanceId":"x","version":"%s","checks":{"database":"ok"}}' "$versao"; exit 0 ;;
  */api/system/control/status)
    if [[ ! -f $E/systemd/iclass.service.ativo ]]; then exit 7; fi
    # O token vem num arquivo (-H @arquivo), nunca na linha de comando.
    cabecalho=''
    while [[ $# -gt 0 ]]; do [[ $1 == -H && $2 == @* ]] && cabecalho=$(cat "\${2#@}"); shift; done
    printf '%s\\n' "$cabecalho" >> "$E/cabecalhos-controle"
    if [[ -n \${SIM_TOKEN:-} && $cabecalho != "x-iclass-control: $SIM_TOKEN" ]]; then printf '{"success":false}'; exit 0; fi
    printf '{"success":true,"versao":"x","provasEmAndamento":%s}' "\${SIM_PROVAS:-0}"; exit 0 ;;
  *gpg.key)
    # A chave do repositório do Caddy (SIM_CADDY_CHAVE troca o conteúdo), no -o ou na saída.
    saida=''
    while [[ $# -gt 0 ]]; do [[ $1 == -o ]] && saida=$2; shift; done
    if [[ -n $saida ]]; then printf '%s\\n' "\${SIM_CADDY_CHAVE:-CHAVE FALSA DO CADDY}" > "$saida"; else printf '%s\\n' "\${SIM_CADDY_CHAVE:-CHAVE FALSA DO CADDY}"; fi
    exit 0 ;;
esac
exit 6`,
};

// O programa do rclone falso de rcloneLocal (Node; @DRIVE@ é a pasta do "Drive").
const RCLONE_LOCAL = `
const fs = require('fs');
const path = require('path');
const DRIVE = @DRIVE@;
const args = process.argv.slice(2);
if (process.env.ICLASS_SIM_LOG) fs.appendFileSync(process.env.ICLASS_SIM_LOG, 'rclone ' + args.join(' ') + '\\n');
const falha = process.env.SIM_RCLONE_FALHA;
if (falha && args.join(' ').includes(falha)) {
    process.stderr.write((process.env.SIM_RCLONE_MENSAGEM || 'ERROR : falha de teste') + '\\n');
    process.exit(1);
}
const COM_VALOR = new Set(['--config', '--include', '--format', '--separator', '--log-level', '--max-depth']);
const opcoes = { include: [] };
const posicionais = [];
for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (COM_VALOR.has(a)) { if (a === '--include') opcoes.include.push(args[i + 1]); else opcoes[a.slice(2)] = args[i + 1]; i++; continue; }
    if (a.startsWith('-')) { opcoes[a.replace(/^-+/, '')] = true; continue; }
    posicionais.push(a);
}
const [op, ...caminhos] = posicionais;
const local = c => (/^iclass-cripto:/.test(c) ? path.join(DRIVE, c.replace(/^iclass-cripto:/, '')) : c);
const sair = (texto, codigo) => { process.stderr.write(texto + '\\n'); process.exit(codigo); };
const casa = (padrao, nome, relativo) => {
    const ancorado = padrao.startsWith('/');
    const re = new RegExp('^' + (ancorado ? padrao.slice(1) : padrao).replace(/[.+^\${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '[^/]*').replace(/\\?/g, '[^/]') + '$');
    return re.test(ancorado ? relativo : nome);
};
if (op === 'version') { console.log('rclone v1.60.1-falso'); process.exit(0); }
if (op === 'lsf') {
    const pasta = local(caminhos[0]);
    if (!fs.existsSync(pasta) || !fs.statSync(pasta).isDirectory()) sair('ERROR : : error listing: directory not found', 3);
    const sep = opcoes.separator || ';';
    const linhas = [];
    for (const item of fs.readdirSync(pasta, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (item.isDirectory()) {
            if (opcoes['files-only']) continue;
            linhas.push(item.name + '/');
            continue;
        }
        if (opcoes['dirs-only']) continue;
        if (opcoes.include.length && !opcoes.include.some(p => casa(p, item.name, item.name))) continue;
        const tamanho = fs.statSync(path.join(pasta, item.name)).size;
        linhas.push(opcoes.format === 'ps' ? item.name + sep + tamanho : item.name);
    }
    if (linhas.length) process.stdout.write(linhas.join('\\n') + '\\n');
    process.exit(0);
}
if (op === 'copyto') {
    const origem = local(caminhos[0]);
    const destino = local(caminhos[1]);
    if (!fs.existsSync(origem)) sair('ERROR : ' + caminhos[0] + ': object not found', 3);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.copyFileSync(origem, destino);
    process.exit(0);
}
if (op === 'copy') {
    const origem = local(caminhos[0]);
    const destino = local(caminhos[1]);
    if (!fs.existsSync(origem)) sair('ERROR : : error reading source root directory: directory not found', 3);
    fs.mkdirSync(destino, { recursive: true });
    fs.cpSync(origem, destino, { recursive: true });
    process.exit(0);
}
if (op === 'mkdir') { fs.mkdirSync(local(caminhos[0]), { recursive: true }); process.exit(0); }
sair('rclone falso: comando não previsto: ' + args.join(' '), 1);
`;

// Node falso do pacote de teste: faz o papel da backup-cli (criar, verificar, restaurar) e
// anota cada chamada, com as pastas e a presença do TEST_MODE.
function nodeFalso(versao) {
    return `#!/usr/bin/env bash
printf 'node[%s] %s | dados=%s test_mode=%s\\n' '${versao}' "$*" "\${ICLASS_DATA_DIR:-}" "\${TEST_MODE-ausente}" >> "\${ICLASS_SIM_LOG:-/dev/null}"
[[ \${1:-} == --version ]] && { echo v22.23.5; exit 0; }
# O HOME de cada passo do Node (menos o --version, que o root roda para conferir o pacote), à
# parte: o registro de cima fica como os testes conferem.
[[ -n \${ICLASS_SIM_ESTADO:-} ]] && printf '%s\\n' "\${HOME-ausente}" >> "$ICLASS_SIM_ESTADO/node-home"
script=\${1:-}; shift || true
case $script in
  */backup-cli.js)
    cmd=\${1:-}; shift || true
    # Restauração que demora quando o teste pede (demora-restaurar, em segundos), para um
    # sinal chegar no meio; anota o começo e o fim.
    if [[ $cmd == restaurar && -f \${ICLASS_SIM_ESTADO:-/nao}/demora-restaurar ]]; then
      echo 'restaurar-comecou' >> "\${ICLASS_SIM_LOG:-/dev/null}"
      sleep "$(cat "\$ICLASS_SIM_ESTADO/demora-restaurar")"
      echo 'restaurar-terminou' >> "\${ICLASS_SIM_LOG:-/dev/null}"
    fi
    # O resumo da restauração que o teste quiser (saida-restaurar, com os bytes como estão),
    # como o da backup-cli de verdade, que repete o nome do computador e a versão do manifesto.
    if [[ $cmd == restaurar && -f \${ICLASS_SIM_ESTADO:-/nao}/saida-restaurar ]]; then cat "$ICLASS_SIM_ESTADO/saida-restaurar"; fi
    case $cmd in
      criar)
        [[ -f \${ICLASS_SIM_ESTADO:-/nao}/falhar-backup ]] && { echo 'Banco de dados não encontrado.' >&2; exit 1; }
        destino=''
        while [[ $# -gt 0 ]]; do [[ $1 == --destino ]] && destino=$2; shift; done
        nome="manual_dados_$(date -u +%Y-%m-%dT%H-%M-%S-%3N)Z.zip"
        echo 'zip falso' > "$destino/$nome"
        echo "Backup criado: $destino/$nome (1 KB)."
        echo 'Soma de verificação (SHA-256): 00'
        exit 0 ;;
      verificar)
        # O resumo que o teste quiser (saida-verificar, com os bytes como estão), e o código.
        if [[ -f \${ICLASS_SIM_ESTADO:-/nao}/saida-verificar ]]; then cat "$ICLASS_SIM_ESTADO/saida-verificar"; fi
        echo 'Backup íntegro: conferido.'; exit 0 ;;
      restaurar) echo 'Backup restaurado.'; exit 0 ;;
    esac ;;
esac
exit 0
`;
}

function sha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

// Monta IClass-<versão>-linux-x64.zip (e o .sha256) em <pasta>. opcoes.semModoServidor:
// pacote de uma versão sem o modo servidor; opcoes.scriptsServidor: leva scripts/servidor/
// (o que o N8b vai fazer); opcoes.extra: { caminho: conteúdo } (acrescenta ou troca);
// opcoes.semArquivos: [caminho] (tira do pacote).
async function criarPacote(pasta, versao, opcoes = {}) {
    const archiver = require('archiver');
    fs.mkdirSync(pasta, { recursive: true });
    const arquivos = {
        'release-manifest.json': { dados: `${JSON.stringify({ produto: 'IClass', formato: 1, versao, commit: 'f'.repeat(40), plataforma: 'linux-x64', arquivos: {} }, null, 2)}\n` },
        'node/node': { dados: nodeFalso(versao), modo: 0o755 },
        'backend/supervisor.js': { dados: `// supervisor ${versao}\n` },
        'backend/scripts/backup-cli.js': { dados: `// backup-cli ${versao}\n` },
        'backend/server.js': { dados: opcoes.semModoServidor ? '// servidor sem o modo servidor\n' : "const serverMode = require('./utils/serverMode.js');\n" },
        'package.json': { dados: JSON.stringify({ name: 'iclass', version: versao }) },
    };
    if (!opcoes.semModoServidor) arquivos['backend/utils/serverMode.js'] = { dados: '// modo servidor\n' };
    if (opcoes.scriptsServidor) {
        fs.readdirSync(PASTA_SCRIPTS).forEach(nome => {
            const completo = path.join(PASTA_SCRIPTS, nome);
            arquivos[`scripts/servidor/${nome}`] = { dados: fs.readFileSync(completo), modo: (fs.statSync(completo).mode & 0o111) ? 0o755 : 0o644 };
        });
    }
    Object.entries(opcoes.extra || {}).forEach(([nome, dados]) => { arquivos[nome] = { dados }; });
    (opcoes.semArquivos || []).forEach(nome => { delete arquivos[nome]; });
    const zip = path.join(pasta, `IClass-${versao}-linux-x64.zip`);
    await new Promise((resolve, reject) => {
        const saida = fs.createWriteStream(zip);
        const arquivo = archiver('zip', { zlib: { level: 1 } });
        saida.on('close', resolve);
        arquivo.on('error', reject);
        arquivo.pipe(saida);
        Object.entries(arquivos).forEach(([nome, { dados, modo }]) => arquivo.append(dados, { name: nome, mode: modo || 0o644 }));
        arquivo.finalize();
    });
    fs.writeFileSync(`${zip}.sha256`, `${sha256(fs.readFileSync(zip))}  ${path.basename(zip)}\n`);
    return zip;
}

// Uma simulação nova: { raiz, bin, estado, registro, rodar(script, args, opcoes), log() }.
function criarSimulacao({ ubuntu = '24.04', base = os.tmpdir() } = {}) {
    const topo = fs.mkdtempSync(path.join(base, 'iclass-servidor-'));
    const raiz = path.join(topo, 'raiz');
    const bin = path.join(topo, 'bin');
    const estado = path.join(topo, 'estado');
    const registro = path.join(topo, 'registro.log');
    [raiz, bin, path.join(estado, 'systemd'), path.join(raiz, 'etc')].forEach(pasta => fs.mkdirSync(pasta, { recursive: true }));
    fs.writeFileSync(path.join(raiz, 'etc', 'os-release'), `NAME="Ubuntu"\nVERSION_ID="${ubuntu}"\nID=ubuntu\nID_LIKE=debian\n`);
    fs.writeFileSync(registro, '');
    Object.entries(FALSOS).forEach(([nome, corpo]) => {
        const arquivo = path.join(bin, nome);
        fs.writeFileSync(arquivo, `#!/usr/bin/env bash
E=\${ICLASS_SIM_ESTADO:?}
printf '%s %s\\n' '${nome}' "$*" >> "\${ICLASS_SIM_LOG:?}"
${corpo.trim()}
`, { mode: 0o755 });
    });
    function ambiente(extra = {}) {
        return {
            PATH: `${bin}:${process.env.PATH}`,
            HOME: topo,
            LANG: 'C.UTF-8',
            ICLASS_SIMULAR: '1',
            ICLASS_RAIZ: raiz,
            ICLASS_SIM_BIN: bin,
            ICLASS_SIM_LOG: registro,
            ICLASS_SIM_ESTADO: estado,
            ICLASS_SAUDE_LIMITE: '2',
            ICLASS_SAUDE_LIMITE_DADOS: '4',
            ICLASS_SAUDE_INTERVALO: '0.1',
            SIM_GPG_REAL: caminhoDoGpg(),
            ...extra,
        };
    }
    // umask: roda o script com esta umask (como um root com outra umask no servidor).
    function rodar(script, args = [], { input = '', env = {}, pasta = PASTA_SCRIPTS, umask = null } = {}) {
        const comando = umask === null ? [path.join(pasta, script), ...args] : ['-c', `umask ${umask}; exec bash "$0" "$@"`, path.join(pasta, script), ...args];
        const resultado = spawnSync('bash', comando, {
            env: ambiente(env),
            input,
            encoding: 'utf8',
            timeout: 120000,
        });
        return { codigo: resultado.status, saida: resultado.stdout || '', erro: resultado.stderr || '', tudo: `${resultado.stdout || ''}${resultado.stderr || ''}` };
    }
    // Roda um script que pergunta: cada resposta é escrita quando a saída (as duas, juntas)
    // casa com "quando"; "responder" recebe o resultado do match. Para a senha da cifra, que
    // só se conhece ao ver.
    // Uma resposta com "sinal" no lugar de "responder" manda o sinal ao grupo inteiro do script
    // (como o Ctrl+C de um terminal, ou a conexão do SSH que cai): o script roda numa sessão
    // própria (detached).
    function conversar(script, args = [], { env = {}, respostas = [], pasta = PASTA_SCRIPTS } = {}) {
        return new Promise((resolve, reject) => {
            const filho = spawn('bash', [path.join(pasta, script), ...args], { env: ambiente(env), detached: true });
            let tudo = '';
            let proxima = 0;
            const tempo = setTimeout(() => { matarGrupo(filho, 'SIGKILL'); reject(new Error(`${script} não terminou: ${tudo}`)); }, 120000);
            const ouvir = pedaco => {
                tudo += pedaco;
                while (proxima < respostas.length) {
                    const achou = respostas[proxima].quando.exec(tudo);
                    if (!achou) break;
                    proxima += 1;
                    const resposta = respostas[proxima - 1];
                    if (resposta.sinal) matarGrupo(filho, resposta.sinal);
                    else filho.stdin.write(resposta.responder(achou));
                }
                if (proxima >= respostas.length) filho.stdin.end();
            };
            filho.stdout.on('data', ouvir);
            filho.stderr.on('data', ouvir);
            filho.stdin.on('error', () => {});
            filho.on('error', reject);
            filho.on('close', codigo => { clearTimeout(tempo); resolve({ codigo, tudo }); });
            ouvir('');
        });
    }
    // rclone que faz o papel do Google na autorização (config update ... config_refresh_token=
    // true): confere que o ID e a chave já estão no rclone.conf (0600), mostra a seção com a
    // chave e um token (como o rclone de verdade), e troca a ligação por uma pasta (alias), com
    // o token gravado. O resto vai para o rclone de verdade. Devolve o PATH para o "env".
    function rcloneGoogleFalso(pastaDrive) {
        const pasta = path.join(topo, 'bin-google');
        fs.mkdirSync(pasta, { recursive: true });
        fs.mkdirSync(pastaDrive, { recursive: true });
        const corpo = [
            '#!/usr/bin/env bash',
            'printf \'rclone %s\\n\' "$*" >> "${ICLASS_SIM_LOG:?}"',
            'conf=\'\'; acao=\'\'; args=("$@")',
            'for ((i = 0; i < ${#args[@]}; i++)); do',
            '  [[ ${args[i]} == --config ]] && conf=${args[i+1]}',
            '  [[ ${args[i]} == update && ${args[i-1]:-} == config ]] && acao=update',
            'done',
            'if [[ $acao == update ]]; then',
            '  [[ $(stat -c %a "$conf") == 600 ]] || { echo "rclone.conf sem 0600" >&2; exit 1; }',
            '  segredo=$(awk -F\' = \' \'/^\\[/{s=($0=="[iclass-drive]")} s && $1=="client_secret"{print $2}\' "$conf")',
            '  [[ -n $segredo ]] || { echo "sem client_secret no rclone.conf" >&2; exit 1; }',
            '  echo "NOTICE: If your browser does not open automatically go to the following link: http://127.0.0.1:53682/auth?state=abc" >&2',
            '  printf -- \'--------------------\\n[iclass-drive]\\ntype = drive\\nclient_secret = %s\\nscope = drive.file\\ntoken = {"access_token":"ya29.TOKEN-SECRETO-DO-TESTE","refresh_token":"1//REFRESH-SECRETO"}\\n--------------------\\n\' "$segredo"',
            `  awk -v pasta=${JSON.stringify(pastaDrive)} '/^\\[/{s=($0=="[iclass-drive]")} s && $0=="type = drive"{print "type = alias"; print "remote = " pasta; print "token = ya29.TOKEN-SECRETO-DO-TESTE"; next} {print}' "$conf" > "$conf.novo"`,
            '  cat "$conf.novo" > "$conf"; rm -f "$conf.novo"',
            '  exit 0',
            'fi',
            `exec ${JSON.stringify(caminhoDoRclone())} "$@"`,
            '',
        ];
        fs.writeFileSync(path.join(pasta, 'rclone'), corpo.join('\n'), { mode: 0o755 });
        return `${pasta}:${bin}:${process.env.PATH}`;
    }
    // Uma pasta com um rclone falso que só diz a versão (para o instalar.sh conferir o rclone
    // instalado sem depender do rclone deste computador). Devolve o PATH para o "env".
    function rcloneDeVersao(versao) {
        const pasta = path.join(topo, `bin-rclone-${versao}`);
        fs.mkdirSync(pasta, { recursive: true });
        fs.writeFileSync(path.join(pasta, 'rclone'), `#!/usr/bin/env bash\n[[ \${1:-} == version ]] && { echo 'rclone v${versao}'; echo '- os/version: ubuntu'; exit 0; }\nexit 1\n`, { mode: 0o755 });
        return `${pasta}:${bin}:${process.env.PATH}`;
    }
    // rclone falso para a restauração (sem a cifra, que é o que só o rclone de verdade
    // testa): o remoto iclass-cripto: é a pasta <pastaDrive>, sem cifra nenhuma. Faz o que o
    // restaurar-do-drive.sh usa (lsf, copyto, copy, version) e anota cada chamada no registro.
    // SIM_RCLONE_FALHA: um pedaço dos argumentos; a chamada que o tiver falha com a mensagem
    // de SIM_RCLONE_MENSAGEM. Devolve o PATH para o "env".
    function rcloneLocal(pastaDrive) {
        const pasta = path.join(topo, 'bin-rclone-local');
        fs.mkdirSync(pasta, { recursive: true });
        fs.mkdirSync(pastaDrive, { recursive: true });
        fs.writeFileSync(path.join(pasta, 'rclone'), `#!${process.execPath}\n${RCLONE_LOCAL.replace('@DRIVE@', JSON.stringify(pastaDrive))}`, { mode: 0o755 });
        return `${pasta}:${bin}:${process.env.PATH}`;
    }
    // Roda um script e manda <sinal> ao grupo inteiro dele (como um terminal: o Ctrl+C, ou a
    // conexão do SSH que cai) quando uma linha do registro casa com <quando>. Devolve também
    // as linhas do registro, para conferir a ordem.
    function rodarEInterromper(script, args = [], { env = {}, quando, sinal, esperarDepois = 0 } = {}) {
        return new Promise((resolve, reject) => {
            const filho = spawn('bash', [path.join(PASTA_SCRIPTS, script), ...args], { env: ambiente(env), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
            let saida = '';
            let erro = '';
            let mandou = false;
            filho.stdout.on('data', pedaco => { saida += pedaco; });
            filho.stderr.on('data', pedaco => { erro += pedaco; });
            const relogio = setInterval(() => {
                if (mandou || !log().some(linha => quando.test(linha))) return;
                mandou = true;
                setTimeout(() => matarGrupo(filho, sinal), esperarDepois);
            }, 20);
            const tempo = setTimeout(() => { clearInterval(relogio); matarGrupo(filho, 'SIGKILL'); reject(new Error(`${script} não terminou: ${saida}${erro}`)); }, 120000);
            filho.on('error', reject);
            filho.on('close', (codigo, sinalRecebido) => {
                clearInterval(relogio);
                clearTimeout(tempo);
                resolve({ codigo, sinal: sinalRecebido, mandou, saida, erro, tudo: `${saida}${erro}` });
            });
        });
    }
    // Roda um script com a trava do instalar/atualizar/restaurar já pega por outro processo
    // (o flock segura a trava enquanto o script roda).
    function rodarComTrava(script, args = [], { input = '', env = {} } = {}) {
        const trava = path.join(raiz, 'run/iclass-admin/atualizar.lock');
        fs.mkdirSync(path.dirname(trava), { recursive: true });
        const resultado = spawnSync('flock', ['-n', trava, 'bash', path.join(PASTA_SCRIPTS, script), ...args], {
            env: ambiente(env),
            input,
            encoding: 'utf8',
            timeout: 120000,
        });
        return { codigo: resultado.status, saida: resultado.stdout || '', erro: resultado.stderr || '', tudo: `${resultado.stdout || ''}${resultado.stderr || ''}` };
    }
    function log() {
        return fs.readFileSync(registro, 'utf8').split('\n').filter(Boolean);
    }
    function limparLog() {
        fs.writeFileSync(registro, '');
    }
    function apagar() {
        fs.rmSync(topo, { recursive: true, force: true });
    }
    return { topo, raiz, bin, estado, registro, ambiente, rodar, rodarComTrava, rodarEInterromper, conversar, rcloneGoogleFalso, rcloneDeVersao, rcloneLocal, log, limparLog, apagar };
}

// Sinal para o grupo inteiro de um filho criado com detached (o grupo tem o pid dele).
function matarGrupo(filho, sinal) {
    try {
        process.kill(-filho.pid, sinal);
    } catch {
        // já terminou
    }
}

function caminhoDoRclone() {
    const resultado = spawnSync('bash', ['-c', 'command -v rclone'], { encoding: 'utf8' });
    return (resultado.stdout || '').trim();
}

// O gpg de verdade deste computador (fora da pasta dos comandos falsos), ou vazio.
function caminhoDoGpg() {
    const resultado = spawnSync('bash', ['-c', 'command -v gpg'], { encoding: 'utf8' });
    return (resultado.stdout || '').trim();
}

function rcloneDisponivel() {
    const resultado = spawnSync('rclone', ['version'], { encoding: 'utf8' });
    return resultado.status === 0;
}

function shellcheckDisponivel() {
    const resultado = spawnSync('shellcheck', ['--version'], { encoding: 'utf8' });
    return resultado.status === 0;
}

function unzipDisponivel() {
    const resultado = spawnSync('unzip', ['-v'], { encoding: 'utf8' });
    return resultado.status === 0;
}

module.exports = {
    PASTA_SCRIPTS,
    RAIZ_REPO,
    caminhoDoGpg,
    caminhoDoRclone,
    criarPacote,
    criarSimulacao,
    rcloneDisponivel,
    sha256,
    shellcheckDisponivel,
    unzipDisponivel,
};
