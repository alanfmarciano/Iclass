// Nomes que vêm de fora e senha da cifra (fase 4, trilha N, N8a ajuste 4). Um nome de arquivo
// na pasta dos backups (do servidor ou do Drive) pode ter sido plantado por quem invadiu o
// IClass ou tem a senha da cifra: com um caractere de controle, ele viraria um comando do
// terminal de quem lê a lista (limpar a tela, mudar o título, esconder linhas). Os scripts só
// usam nomes no padrão do IClass e mostram os outros com "?" no lugar de tudo o que não é
// letra, número, espaço, ponto, hífen ou sublinhado: restaurar-do-drive.sh (--listar, a escolha
// e o --arquivo), copia-fora-da-nuvem.sh (aviso) e backup-drive.sh (o backup mais novo, que vai
// para a tela e para o estado.json). E o procedimento de emergência do docs/SERVIDOR.md ("Se o
// Google esconder os backups"), rodado como está no guia com o rclone de verdade: a senha da
// cifra (nem a obscurecida, que o rclone reveal desfaz) nunca vai na linha de comando de um
// processo, que qualquer usuário do servidor vê com ps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const TOKEN = 'ef56'.repeat(16);
const CLIENTE_ID = ['123456789-teste', 'apps', 'googleusercontent', 'com'].join('.');
const CLIENTE_SEGREDO = 'GOC' + 'SPX-SegredoDoClienteDoTeste123';
const SENHA_NA_SAIDA = /^\s+([A-Z2-9]{5}(?:-[A-Z2-9]{5}){5})$/m;
const AGORA = new Date();
const carimbo = dias => new Date(AGORA.getTime() - dias * 86400000).toISOString().replace(/:/g, '-').replace('.', '-');

const ESC = '\x1b';
const CSI_C1 = '\u009b'; // CSI de 8 bits (em UTF-8, os bytes c2 9b): alguns terminais obedecem
// Nenhum caractere de controle (C0, DEL ou C1) fora a quebra de linha.
const CONTROLE = /[\x00-\x09\x0b-\x1f\x7f\u0080-\u009f]/;

const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

async function servidorInstalado() {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    return { s, dados: path.join(s.raiz, 'var/lib/iclass/app/dados'), drive: path.join(s.topo, 'drive') };
}

function backup(pasta, nome, conteudo = `ZIP ${nome}\n`) {
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(path.join(pasta, nome), conteudo);
    fs.writeFileSync(path.join(pasta, `${nome}.sha256`), `${sim.sha256(Buffer.from(conteudo))}  ${nome}\n`);
}

test('[UC-SERVIDOR-058] restaurar-do-drive.sh: só backups do IClass na lista e na escolha; nome plantado no Drive aparece sem caractere de controle; --arquivo fora do padrão é recusado', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        // O backup no Drive "configurado" para o rclone falso (o Drive é uma pasta, sem cifra).
        fs.writeFileSync(path.join(s.raiz, 'etc/iclass/rclone/rclone.conf'), '[iclass-drive]\ntype = alias\nremote = /nao-usado\n\n[iclass-cripto]\ntype = crypt\nremote = iclass-drive:IClass-backup\npassword = falsa\n', { mode: 0o600 });
        const noDrive = path.join(srv.drive, 'backups');
        const BOM = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backup(noDrive, BOM);
        // Plantados por quem tem a senha da cifra, todos "mais novos" que o bom.
        const plantados = [
            `${ESC}[2J${ESC}]0;IClass ok${ESC}\\automatico_dados_2026-12-06T03-00-00-000Z.zip`,
            `x${CSI_C1}8mautomatico_dados_2026-12-06T04-00-00-000Z.zip`,
            '-rf automatico_dados_2026-12-06T05-00-00-000Z.zip',
            'a;b_2026-12-06T06-00-00-000Z.zip',
            `del${'\x7f'}automatico_dados_2026-12-06T07-00-00-000Z.zip`,
        ];
        plantados.forEach(nome => backup(noDrive, nome));
        const env = { PATH: s.rcloneLocal(srv.drive), SIM_TOKEN: TOKEN };

        let r = s.rodar('restaurar-do-drive.sh', ['--listar'], { env });
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        const listados = r.saida.split('\n').filter(linha => /^ {2}\S/.test(linha));
        assert.deepEqual(listados, [`  ${BOM}  (05/12/2026 03:00 UTC, ${fs.statSync(path.join(noDrive, BOM)).size} bytes)`]);
        assert.match(r.saida, /^Aviso: 5 arquivo\(s\) da pasta dos backups no Google Drive não são backups do IClass \(nome fora do padrão\) e ficaram de fora: .*O IClass nunca cria arquivos assim: .*"Se o servidor foi invadido"\.$/m);
        // Cada nome aparece com "?" no lugar do que não é letra, número, espaço, ponto, hífen ou
        // sublinhado (byte a byte).
        assert.ok(r.saida.includes('"??2J??0?IClass ok??automatico_dados_2026-12-06T03-00-00-000Z.zip"'), r.saida);
        assert.ok(r.saida.includes('"x??8mautomatico_dados_2026-12-06T04-00-00-000Z.zip"'), r.saida);
        assert.ok(r.saida.includes('"-rf automatico_dados_2026-12-06T05-00-00-000Z.zip"'), r.saida);
        assert.ok(r.saida.includes('"a?b_2026-12-06T06-00-00-000Z.zip"'), r.saida);
        assert.ok(r.saida.includes('"del?automatico_dados_2026-12-06T07-00-00-000Z.zip"'), r.saida);

        // Sem --arquivo, o "mais recente" é o mais novo entre os do IClass (nenhum plantado).
        s.limparLog();
        r = s.rodar('restaurar-do-drive.sh', ['--so-conferir'], { env });
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE);
        assert.match(r.saida, new RegExp(`^Backup escolhido: ${BOM.replace(/\./g, '\\.')} `, 'm'));
        assert.equal(s.log().filter(linha => linha.startsWith('rclone copyto ')).every(linha => linha.includes(`backups/${BOM}`)), true, s.log().join('\n'));

        // --arquivo com um nome plantado: recusado antes de baixar, e mostrado sem controle.
        for (const nome of [plantados[0], plantados[2]]) {
            s.limparLog();
            r = s.rodar('restaurar-do-drive.sh', ['--so-conferir', '--arquivo', nome], { env });
            assert.equal(r.codigo, 1, r.tudo);
            assert.doesNotMatch(r.tudo, CONTROLE);
            assert.match(r.erro, /não é um nome de backup do IClass \(como automatico_dados_2026-12-06T03-00-00-000Z\.zip\)\. Veja os nomes com --listar\. Nada mudou\./);
            assert.equal(s.log().some(linha => linha.startsWith('rclone copyto ')), false, 'nada foi baixado');
        }
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-058] copia-fora-da-nuvem.sh: o aviso dos arquivos plantados na pasta dos backups não leva caractere de controle (nem C1, nem DEL) para a tela', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const pasta = path.join(srv.dados, 'backups');
        const BOM = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backup(pasta, BOM);
        fs.writeFileSync(path.join(pasta, `x${CSI_C1}2Jautomatico_dados_2026-12-06T03-00-00-000Z.zip`), 'PLANTADO');
        fs.writeFileSync(path.join(pasta, `del${'\x7f'}${ESC}cautomatico_dados_2026-12-06T04-00-00-000Z.zip`), 'PLANTADO');
        fs.writeFileSync(path.join(pasta, `automatico_dados_${carimbo(-30)}.zip`), 'DO-FUTURO');
        fs.symlinkSync(path.join(pasta, BOM), path.join(pasta, `automatico_dados_${carimbo(0.1)}.zip`));
        const destino = path.join(s.topo, 'copia.tgz');
        const r = s.rodar('copia-fora-da-nuvem.sh', ['--destino', destino]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        assert.match(r.tudo, /Aviso: 4 arquivo\(s\) da pasta dos backups não são backups do IClass \(nome fora do padrão, data no futuro ou link\) e ficaram de fora: /);
        assert.ok(r.tudo.includes('"x??2Jautomatico_dados_2026-12-06T03-00-00-000Z.zip"'), r.tudo);
        assert.ok(r.tudo.includes('"del??cautomatico_dados_2026-12-06T04-00-00-000Z.zip"'), r.tudo);
        const lista = spawnSync('tar', ['-tzf', destino], { encoding: 'utf8' }).stdout.split('\n').filter(nome => nome.startsWith('backups/'));
        assert.deepEqual(lista.sort(), [`backups/${BOM}`, `backups/${BOM}.sha256`]);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-058] backup-drive.sh: o "backup mais novo" (tela e estado.json) é só um backup do IClass, sem data no futuro nem link: o aviso de backup parado não some', { skip: NO_WINDOWS }, async () => {
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone): é ele que faz a cifra dos backups');
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const pasta = path.join(srv.dados, 'backups');
        // O IClass parou de fazer backup há 3 dias...
        const BOM = `automatico_dados_${carimbo(3)}.zip`;
        backup(pasta, BOM);
        // ...e alguém plantou nomes que fariam parecer que não parou.
        fs.writeFileSync(path.join(pasta, `automatico_dados_${carimbo(-30)}.zip`), 'DO-FUTURO');
        fs.writeFileSync(path.join(pasta, `${ESC}]0;x${ESC}\\automatico_dados_${carimbo(0.1)}.zip`), 'PLANTADO');
        fs.symlinkSync(path.join(pasta, BOM), path.join(pasta, `automatico_dados_${carimbo(0.2)}.zip`));
        const c = await s.conversar('configurar-drive.sh', [], {
            env: { ICLASS_DRIVE_TESTE_PASTA: srv.drive },
            respostas: [
                { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` },
                { quando: SENHA_NA_SAIDA, responder: achou => `${achou[1].split('-')[5]}\n` },
            ],
        });
        assert.equal(c.codigo, 0, c.tudo);
        const estado = JSON.parse(ler(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json')));
        assert.equal(estado.ultimoBackupLocal, BOM);
        assert.match(estado.mensagem, /Atenção: o backup mais novo do IClass é de \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} UTC; confira se o IClass está ligado/);
        assert.doesNotMatch(c.tudo, CONTROLE);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-058] iclass_sem_segredos: o que vem do rclone chega à tela sem caractere de controle (C0, DEL, C1), com os acentos e sem esperar o fim', { skip: NO_WINDOWS }, () => {
    const roteiro = 'source "$1"; iclass_sem_segredos';
    const filtrar = entrada => spawnSync('bash', ['-c', roteiro, 'filtro', path.join(sim.PASTA_SCRIPTS, 'comum.sh')], { input: entrada, env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } });
    const r = filtrar(Buffer.from(`ERROR : ${ESC}]0;PWN\x07foto.png: open /x/${ESC}[2J\rmeio${CSI_C1}8m\x7ffim: permission denied\taqui ação ě refresh_token=1//SEGREDO-DO-TESTE\n`));
    assert.equal(r.status, 0, String(r.stderr));
    const saida = r.stdout.toString('utf8');
    assert.equal(saida, 'ERROR : ?]0;PWN?foto.png: open /x/?[2J?meio?8m?fim: permission denied\taqui ação ě refresh_token=(omitido)\n');
    assert.doesNotMatch(saida.replace(/\t/g, ''), CONTROLE);
    // Linha a linha (sed -u): o link da autorização do Google aparece enquanto o rclone espera.
    const vivo = spawnSync('bash', ['-c', `{ echo 'NOTICE: abra o link'; sleep 3; echo fim; } | (${roteiro}) | { IFS= read -r linha; printf '%s %s\\n' "$SECONDS" "$linha"; cat > /dev/null; }`, 'filtro', path.join(sim.PASTA_SCRIPTS, 'comum.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } });
    assert.match(vivo.stdout, /^[01] NOTICE: abra o link$/m, vivo.stdout + vivo.stderr);
});

test('[UC-SERVIDOR-058] milhares de .zip plantados na pasta dos backups não deixam a cópia lenta: a escolha do mais novo não abre um processo por nome, e o aviso para no limite', { skip: NO_WINDOWS }, () => {
    const topo = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'iclass-muitos-'));
    try {
        const pasta = path.join(topo, 'backups');
        fs.mkdirSync(pasta);
        for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(pasta, `plantado-${String(i).padStart(4, '0')}.zip`), '');
        fs.writeFileSync(path.join(pasta, 'automatico_dados_2026-12-05T03-00-00-000Z.zip'), 'ZIP');
        fs.writeFileSync(path.join(pasta, 'manual_dados_2026-12-04T03-00-00-000Z.zip'), 'ZIP');
        // Um tr que conta as vezes que é chamado (o iclass_para_mostrar chama um por nome).
        const pastaTr = path.join(topo, 'bin');
        fs.mkdirSync(pastaTr);
        const contagem = path.join(topo, 'tr-chamado');
        const trDeVerdade = spawnSync('bash', ['-c', 'command -v tr'], { encoding: 'utf8' }).stdout.trim();
        fs.writeFileSync(path.join(pastaTr, 'tr'), `#!/usr/bin/env bash\necho >> '${contagem}'\nexec '${trDeVerdade}' "$@"\n`, { mode: 0o755 });
        const roteiro = 'source "$1"; SECONDS=0; iclass_backup_mais_novo "$2"; printf "%s %s %s\\n" "$BACKUP_MAIS_NOVO" "${#FORA_DO_PADRAO[@]}" "$SECONDS"; iclass_nomes_para_mostrar 300 "${FORA_DO_PADRAO[@]}"';
        const r = spawnSync('bash', ['-c', roteiro, 'muitos', path.join(sim.PASTA_SCRIPTS, 'nomes.sh'), pasta], { encoding: 'utf8', env: { PATH: `${pastaTr}:${process.env.PATH}`, LANG: 'C.UTF-8' }, timeout: 60000 });
        assert.equal(r.status, 0, r.stderr);
        const [linha, lista] = r.stdout.split('\n');
        const [maisNovo, fora, segundos] = linha.split(' ');
        assert.equal(maisNovo, 'automatico_dados_2026-12-05T03-00-00-000Z.zip');
        assert.equal(fora, '3000');
        assert.ok(Number(segundos) <= 5, `${segundos} s para escolher entre 3000 nomes`);
        assert.ok(lista.startsWith('"plantado-0000.zip", "plantado-0001.zip", '), lista);
        assert.ok(lista.endsWith('...') && lista.length === 303, lista);
        const chamadas = fs.readFileSync(contagem, 'utf8').length;
        assert.ok(chamadas <= 30, `o tr foi chamado ${chamadas} vezes: o aviso devia parar no limite de 300 caracteres`);
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});

test('[UC-SERVIDOR-058] backup-drive.sh: erro do rclone com o nome de um arquivo do IClass (que pode trazer ESC, BEL ou CSI) chega ao terminal e ao estado sem caractere de controle', { skip: NO_WINDOWS }, async () => {
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone): é ele que faz a cifra dos backups');
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        backup(path.join(srv.dados, 'backups'), `automatico_dados_${carimbo(0.2)}.zip`);
        const c = await s.conversar('configurar-drive.sh', [], {
            env: { ICLASS_DRIVE_TESTE_PASTA: srv.drive },
            respostas: [
                { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` },
                { quando: SENHA_NA_SAIDA, responder: achou => `${achou[1].split('-')[5]}\n` },
            ],
        });
        assert.equal(c.codigo, 0, c.tudo);
        // O rclone recusa um upload plantado com sequências do terminal no nome: o começo da
        // linha vem codificado pelo rclone (␛, ␇), mas o texto do erro do sistema vem cru.
        const pasta = path.join(s.topo, 'bin-erro');
        fs.mkdirSync(pasta);
        const real = sim.caminhoDoRclone();
        const nome = `${ESC}]0;PWN\x07${ESC}[2J\r${CSI_C1}8mfoto.png`;
        // A mensagem vai num arquivo (com os bytes de controle de verdade) que o rclone falso mostra.
        const mensagem = path.join(s.topo, 'mensagem-do-rclone');
        fs.writeFileSync(mensagem, `2026/12/07 04:30:01 ERROR : ␛]0;PWN␇foto.png: Failed to copy: failed to open source object: open /var/lib/iclass/app/dados/uploads/${nome}: permission denied\n`);
        fs.writeFileSync(path.join(pasta, 'rclone'), [
            '#!/usr/bin/env bash',
            'for a in "$@"; do if [[ $a == copy ]]; then',
            `  cat ${JSON.stringify(mensagem)} >&2; exit 1`,
            'fi; done',
            `exec ${JSON.stringify(real)} "$@"`,
            '',
        ].join('\n'), { mode: 0o755 });
        const r = s.rodar('backup-drive.sh', [], { env: { PATH: `${pasta}:${s.bin}:${process.env.PATH}` } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        assert.ok(r.erro.includes('open /var/lib/iclass/app/dados/uploads/?]0;PWN??[2J??8mfoto.png: permission denied'), r.erro);
        const estado = JSON.parse(ler(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json')));
        assert.equal(estado.situacao, 'falhou');
        assert.doesNotMatch(estado.mensagem, CONTROLE);
        assert.match(estado.mensagem, /^A cópia para o Google Drive falhou: .*permission denied\. Veja o resto com: sudo journalctl -u iclass-backup-drive -n 50$/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-058] o resumo da conferência do IClass (backup-cli verificar), com textos de dentro do ZIP, chega à tela sem caractere de controle: cópia do pendrive e restauração', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorInstalado();
    const { s } = srv;
    try {
        const BOM = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
        backup(path.join(srv.dados, 'backups'), BOM);
        // O nome do computador e a versão vêm do manifesto do ZIP, que um IClass invadido escolhe.
        fs.writeFileSync(path.join(s.estado, 'saida-verificar'), `Computador: ${ESC}]0;PWN\x07PC-DA-ESCOLA${ESC}[2J\rVersão: 3.2.0${CSI_C1}8m\n`);
        const esperado = 'Computador: ?]0;PWN?PC-DA-ESCOLA?[2J?Versão: 3.2.0?8m';
        let r = s.rodar('copia-fora-da-nuvem.sh', ['--destino', path.join(s.topo, 'copia.tgz')]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        assert.ok(r.tudo.includes(esperado), r.tudo);
        assert.match(r.tudo, /Backup íntegro: conferido\./);

        fs.writeFileSync(path.join(s.raiz, 'etc/iclass/rclone/rclone.conf'), '[iclass-drive]\ntype = alias\nremote = /nao-usado\n\n[iclass-cripto]\ntype = crypt\nremote = iclass-drive:IClass-backup\npassword = falsa\n', { mode: 0o600 });
        backup(path.join(srv.drive, 'backups'), BOM);
        r = s.rodar('restaurar-do-drive.sh', ['--so-conferir'], { env: { PATH: s.rcloneLocal(srv.drive), SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        assert.ok(r.tudo.includes(esperado), r.tudo);

        // A restauração de verdade (backup-cli restaurar) repete o resumo: na tela e no
        // registro /var/log/iclass/restaurar-do-drive.log, também sem caractere de controle, e
        // na ordem (o resumo antes do "Ligando").
        fs.writeFileSync(path.join(s.estado, 'saida-restaurar'), `Restaurando o backup feito no computador ${ESC}]0;PWN\x07PC-DA-ESCOLA${ESC}[2J${ESC}[1A\r (versão 3.2.0${CSI_C1}8m)
`);
        const restaurado = 'Restaurando o backup feito no computador ?]0;PWN?PC-DA-ESCOLA?[2J?[1A? (versão 3.2.0?8m)';
        r = s.rodar('restaurar-do-drive.sh', ['--ultimo', '--sim', '--sem-arquivos', '--mesmo-com-prova'], { env: { PATH: s.rcloneLocal(srv.drive), SIM_TOKEN: TOKEN } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, CONTROLE, JSON.stringify(r.tudo));
        assert.ok(r.saida.includes(`${restaurado}\nBackup restaurado.\n`), r.saida);
        assert.ok(r.saida.indexOf('Backup restaurado.') < r.saida.indexOf('Ligando'), r.saida);
        const registro = ler(path.join(s.raiz, 'var/log/iclass/restaurar-do-drive.log'));
        assert.doesNotMatch(registro, CONTROLE, JSON.stringify(registro));
        assert.ok(registro.includes(restaurado), registro);
    } finally {
        s.apagar();
    }
});

// --- o procedimento de emergência do guia, como está escrito -------------------------------

// Os blocos ```bash de uma seção do guia, na ordem.
function blocosDaSecao(titulo) {
    const doc = ler(path.join(sim.RAIZ_REPO, 'docs/SERVIDOR.md'));
    const inicio = doc.indexOf(`\n${titulo}\n`);
    assert.ok(inicio >= 0, `seção "${titulo}" no docs/SERVIDOR.md`);
    const resto = doc.slice(inicio + titulo.length + 2);
    const secao = resto.slice(0, resto.search(/\n#{2,3} /));
    return [...secao.matchAll(/```bash\n([^]*?)```/g)].map(achou => achou[1].replace(/^ {3}/gm, ''));
}

async function zipDaPasta(pasta, nomeNoZip, destino) {
    const archiver = require('archiver');
    await new Promise((resolve, reject) => {
        const saida = fs.createWriteStream(destino);
        const arquivo = archiver('zip', { zlib: { level: 1 } });
        saida.on('close', resolve);
        arquivo.on('error', reject);
        arquivo.pipe(saida);
        arquivo.directory(pasta, nomeNoZip);
        arquivo.finalize();
    });
}

test('[UC-SERVIDOR-058] docs/SERVIDOR.md, "Se o Google esconder os backups": com o rclone de verdade, a senha anotada abre o Drive baixado e nunca vai na linha de comando', { skip: NO_WINDOWS }, async () => {
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone)');
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const topo = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'iclass-emergencia-'));
    try {
        // A pasta IClass-backup do Drive, cifrada como o servidor cifra (crypt, nomes e pastas
        // cifrados), com a senha de 6 grupos de 5.
        const grupos = 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567';
        const senha = grupos.replace(/-/g, '');
        const obscura = spawnSync('rclone', ['obscure', senha], { encoding: 'utf8' }).stdout.trim();
        const drive = path.join(topo, 'drive');
        const conf = path.join(topo, 'rclone.conf');
        fs.writeFileSync(conf, `[d]\ntype = alias\nremote = ${drive}\n\n[c]\ntype = crypt\nremote = d:IClass-backup\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = ${obscura}\n`);
        const aberto = path.join(topo, 'aberto');
        const NOME = 'automatico_dados_2026-12-06T03-00-00-000Z.zip';
        backup(path.join(aberto, 'backups'), NOME, 'ZIP-DO-BACKUP\n');
        fs.mkdirSync(path.join(aberto, 'arquivos/uploads/turma'), { recursive: true });
        fs.writeFileSync(path.join(aberto, 'arquivos/uploads/turma/foto.png'), 'FOTO\n');
        // Um nome plantado por quem tem a senha: a lista do guia não o mostra.
        fs.writeFileSync(path.join(aberto, 'backups', `${ESC}[2Jautomatico_dados_2026-12-07T03-00-00-000Z.zip`), 'PLANTADO');
        let r = spawnSync('rclone', ['--config', conf, 'copy', aberto, 'c:'], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);

        // O "Fazer download" do Google: um ZIP com a pasta IClass-backup, na pasta da pessoa.
        const casa = path.join(topo, 'casa');
        fs.mkdirSync(casa);
        await zipDaPasta(path.join(drive, 'IClass-backup'), 'IClass-backup', path.join(casa, 'IClass-backup-20261207T120000Z-001.zip'));

        // Um rclone que anota a linha de comando de cada chamada (o que o ps mostra a todos).
        const bin = path.join(topo, 'bin');
        fs.mkdirSync(bin);
        const anotacoes = path.join(topo, 'linhas-de-comando');
        fs.writeFileSync(path.join(bin, 'rclone'), `#!/usr/bin/env bash\nprintf 'rclone %s\\n' "$*" >> ${JSON.stringify(anotacoes)}\nexec ${JSON.stringify(sim.caminhoDoRclone())} "$@"\n`, { mode: 0o755 });

        const blocos = blocosDaSecao('### Se o Google esconder os backups');
        assert.ok(blocos.length >= 2, 'os passos 3 e 4 têm comandos');
        // Os passos 3 e 4, como estão no guia; no fim, o que ficou no ambiente do terminal.
        const roteiro = `set -e\n${blocos[0]}\n${blocos[1]}\necho "variaveis-do-rclone: $(env | grep -c '^RCLONE_' || true)"\n`;
        const rodar = digitada => spawnSync('bash', ['-c', roteiro], {
            encoding: 'utf8',
            cwd: casa,
            input: `${digitada}\n`,
            env: { PATH: `${bin}:${process.env.PATH}`, HOME: casa, LANG: 'C.UTF-8' },
        });
        // A senha digitada como foi anotada, com os hífens (e em minúsculas, por engano).
        r = rodar(grupos.toLowerCase());
        assert.equal(r.status, 0, r.stdout + r.stderr);
        // Nenhuma linha de comando leva a senha, nem a obscurecida (o rclone reveal a desfaz).
        const linhas = ler(anotacoes).trim().split('\n');
        linhas.forEach(linha => {
            assert.doesNotMatch(linha, /password|pass=|:crypt,/i, linha);
            assert.equal(linha.toUpperCase().replace(/[^A-Z0-9]/g, '').includes(senha), false, linha);
            linha.split(' ').filter(parte => parte.length >= 20).forEach(parte => {
                const revelada = spawnSync('rclone', ['reveal', parte.replace(/^.*=/, '')], { encoding: 'utf8' });
                assert.notEqual(revelada.stdout.trim(), senha, `"${parte}" é a senha obscurecida`);
            });
        });
        assert.deepEqual(linhas.map(linha => linha.split(' ').slice(0, 4).join(' ')), [
            'rclone obscure -', 'rclone --config /dev/null lsf', 'rclone --config /dev/null copy',
        ]);

        assert.equal(r.stdout.split('\n').filter(linha => linha === NOME).length, 2, `a lista do passo 3 e a do passo 4 mostram o backup:\n${r.stdout}`);
        assert.doesNotMatch(r.stdout, CONTROLE, 'o nome plantado não aparece');
        assert.match(r.stdout, /^variaveis-do-rclone: 0$/m, 'o passo 4 apaga a senha do terminal');
        assert.equal(ler(path.join(casa, 'drive-aberto/backups', NOME)), 'ZIP-DO-BACKUP\n');
        assert.equal(ler(path.join(casa, 'drive-aberto/arquivos/uploads/turma/foto.png')), 'FOTO\n');

        // Com a senha errada, o rclone diz "directory not found" (o guia manda repetir).
        fs.rmSync(path.join(casa, 'drive-aberto'), { recursive: true, force: true });
        r = rodar('ABCDE-ABCDE-ABCDE-ABCDE-ABCDE-ABCDE');
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /directory not found/);
    } finally {
        fs.rmSync(topo, { recursive: true, force: true });
    }
});
