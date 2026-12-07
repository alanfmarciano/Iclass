// copia-fora-da-nuvem.sh (fase 4, trilha N, N8a ajuste 4): a cópia do mês para o pendrive
// nunca troca a última cópia boa por uma cortada (tar que falha no meio, cópia que não abre,
// Ctrl+C), e pode sair cifrada com uma senha da pessoa (--cifrar, gpg de verdade), sem a
// senha passar pela linha de comando de nenhum processo. Sem --cifrar, o aviso é claro, no
// começo e no fim. Na simulação (node falso do pacote), com o tar e o gpg de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const BACKUP = 'automatico_dados_2026-12-05T03-00-00-000Z.zip';
const SENHA = 'cavalo bateria grampo correto 42';

async function servidorComBackup() {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const dados = path.join(s.raiz, 'var/lib/iclass/app/dados');
    fs.mkdirSync(path.join(dados, 'backups'), { recursive: true });
    const conteudo = 'ZIP-DO-BACKUP-COM-DADOS-DOS-ALUNOS\n';
    fs.writeFileSync(path.join(dados, 'backups', BACKUP), conteudo);
    fs.writeFileSync(path.join(dados, 'backups', `${BACKUP}.sha256`), `${sim.sha256(Buffer.from(conteudo))}  ${BACKUP}\n`);
    fs.mkdirSync(path.join(dados, 'uploads/turma'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'uploads/turma/foto.png'), 'FOTO-DO-ALUNO\n');
    fs.mkdirSync(path.join(dados, 'entregas/tarefa-1'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'entregas/tarefa-1/trabalho.pdf'), 'TRABALHO-DO-ALUNO\n');
    const saida = path.join(s.topo, 'saida');
    fs.mkdirSync(saida);
    // Um tar falso (antes dos comandos falsos no PATH), para o tar que falha no meio.
    const pastaTar = path.join(s.topo, 'tar-falso');
    fs.mkdirSync(pastaTar);
    return {
        s,
        dados,
        saida,
        destino: path.join(saida, 'iclass-fora-da-nuvem.tgz'),
        tarFalso(corpo) {
            fs.writeFileSync(path.join(pastaTar, 'tar'), `#!/usr/bin/env bash\n${corpo}\n`, { mode: 0o755 });
            return { PATH: `${pastaTar}:${s.bin}:${process.env.PATH}` };
        },
        copiar(args = [], opcoes = {}) { return s.rodar('copia-fora-da-nuvem.sh', args, opcoes); },
    };
}

function listar(arquivo) {
    const r = spawnSync('tar', ['-tzf', arquivo], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split('\n').filter(Boolean).map(nome => nome.replace(/\/$/, '')).sort();
}

const CONTEUDO_COMPLETO = [
    `backups/${BACKUP}`, `backups/${BACKUP}.sha256`,
    'entregas', 'entregas/tarefa-1', 'entregas/tarefa-1/trabalho.pdf',
    'uploads', 'uploads/turma', 'uploads/turma/foto.png',
];

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh: tar que falha no meio ou cópia que não abre nunca trocam a cópia boa de antes', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        // A cópia boa do mês passado, ainda na pasta.
        let r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        const boa = fs.readFileSync(srv.destino);
        assert.deepEqual(listar(srv.destino), CONTEUDO_COMPLETO);

        // 1. O tar escreve um pedaço e morre (erro de leitura no disco do servidor).
        r = srv.copiar(['--destino', srv.destino], {
            env: srv.tarFalso('head -c 100 /dev/urandom\necho "tar: uploads/turma/foto.png: Read error at byte 0: Input/output error" >&2\nexit 2'),
        });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /ERRO: Não deu para montar a cópia \(mensagem acima: erro de leitura no disco do servidor, ou falta de espaço onde ela é gravada\)\. A cópia de antes \(\S+iclass-fora-da-nuvem\.tgz\), se havia, ficou como estava\./);
        assert.match(r.erro, /Read error at byte 0/);
        assert.equal(Buffer.compare(fs.readFileSync(srv.destino), boa), 0, 'a cópia boa de antes continua igual');
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz'], 'nenhum provisório sobrou');

        // 2. O tar "termina bem", mas o que saiu não é uma cópia que abre: a conferência pega.
        r = srv.copiar(['--destino', srv.destino], { env: srv.tarFalso('if [[ $1 == --create ]]; then head -c 3000 /dev/urandom; exit 0; fi\nexec /usr/bin/tar "$@"') });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /A cópia montada não abriu na conferência \(ou não tem o backup automatico_dados_2026-12-05T03-00-00-000Z\.zip\)\. A cópia de antes \(\S+\), se havia, ficou como estava\./);
        assert.equal(Buffer.compare(fs.readFileSync(srv.destino), boa), 0);
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz']);

        // 3. Sem cópia de antes, a falha não deixa nada (nem um arquivo cortado com o nome da cópia).
        fs.rmSync(srv.destino);
        r = srv.copiar(['--destino', srv.destino], { env: srv.tarFalso('head -c 100 /dev/urandom\nexit 2') });
        assert.equal(r.codigo, 1, r.tudo);
        assert.deepEqual(fs.readdirSync(srv.saida), []);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh: tar com aviso (arquivo que mudou durante a leitura) grava a cópia inteira, com o aviso', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        const r = srv.copiar(['--destino', srv.destino], {
            env: srv.tarFalso('/usr/bin/tar "$@"; codigo=$?\nif [[ $1 == --create ]]; then echo "tar: entregas/tarefa-1/trabalho.pdf: file changed as we read it" >&2; exit 1; fi\nexit $codigo'),
        });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Aviso: um ou mais arquivos mudaram enquanto eram copiados/);
        assert.deepEqual(listar(srv.destino), CONTEUDO_COMPLETO);
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz']);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh: Ctrl+C no meio do tar apaga o provisório e deixa a cópia de antes', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        let r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        const boa = fs.readFileSync(srv.destino);
        s.limparLog();
        const env = srv.tarFalso('if [[ $1 == --create ]]; then head -c 5000 /dev/urandom; sleep 20; fi\nexit 0');
        r = await s.rodarEInterromper('copia-fora-da-nuvem.sh', ['--destino', srv.destino], { env, quando: /^runuser -u iclass -- tar --create /, sinal: 'SIGINT', esperarDepois: 400 });
        assert.ok(r.mandou, r.tudo);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Interrompido\. Nada foi trocado: a cópia de antes \(\S+iclass-fora-da-nuvem\.tgz\), se havia, ficou como estava\./);
        assert.equal(Buffer.compare(fs.readFileSync(srv.destino), boa), 0);
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz'], 'o provisório saiu');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh --cifrar: cópia cifrada pelo gpg com a senha da pessoa, que nunca vai na linha de comando', { skip: NO_WINDOWS }, async () => {
    assert.ok(sim.caminhoDoGpg(), 'falta o gpg neste computador (apt install gnupg): é ele que cifra a cópia');
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        // Sem --destino: na pasta de quem rodou o sudo, com .gpg no fim.
        fs.appendFileSync(path.join(s.estado, 'passwd'), 'alan:x:1000:1000:Alan:/home/alan:/bin/bash\n');
        const casa = path.join(s.raiz, 'home/alan');
        fs.mkdirSync(casa, { recursive: true });
        s.limparLog();
        const r = srv.copiar(['--cifrar'], { env: { SUDO_USER: 'alan' }, input: `${SENHA}\n${SENHA}\n` });
        assert.equal(r.codigo, 0, r.tudo);
        const cifrada = path.join(casa, 'iclass-fora-da-nuvem.tgz.gpg');
        assert.match(r.saida, /Cópia cifrada gravada em \S+\/home\/alan\/iclass-fora-da-nuvem\.tgz\.gpg \(/);
        assert.match(r.saida, /senha do pendrive/);
        assert.doesNotMatch(r.tudo, /NÃO é cifrada|NÃO vai ser cifrada/);
        assert.deepEqual(fs.readdirSync(casa), ['iclass-fora-da-nuvem.tgz.gpg'], 'nenhum provisório sobrou');
        assert.equal((fs.statSync(cifrada).mode & 0o777).toString(8), '600');

        // Nada legível: nem o gzip, nem os dados.
        const bruto = fs.readFileSync(cifrada);
        assert.notEqual(bruto.subarray(0, 2).toString('hex'), '1f8b', 'não é um .tgz aberto');
        ['ZIP-DO-BACKUP', 'FOTO-DO-ALUNO', 'TRABALHO-DO-ALUNO', 'automatico_dados', 'trabalho.pdf'].forEach(texto => assert.equal(bruto.includes(texto), false, texto));

        // A senha nunca aparece na linha de comando de nenhum processo (o registro anota a de
        // cada comando falso, inclusive do runuser e do gpg), nem na saída.
        const log = s.log();
        assert.ok(log.some(linha => /^gpg --homedir \S+ .*--passphrase-fd 3 --symmetric --cipher-algo AES256 /.test(linha)), log.join('\n'));
        assert.ok(log.some(linha => linha.startsWith('runuser -u alan -- gpg ')), 'o gpg roda como quem rodou o sudo');
        assert.equal(log.some(linha => linha.includes(SENHA) || linha.includes('cavalo')), false, log.join('\n'));
        assert.equal(r.tudo.includes(SENHA), false);
        // A pasta provisória do gpg sai no fim, e nenhum gpg-agent dela fica rodando.
        const casaGpg = /^gpg --homedir (\S+) /.exec(log.find(linha => linha.startsWith('gpg --homedir ')))[1];
        assert.equal(fs.existsSync(casaGpg), false, casaGpg);
        const processos = spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout;
        assert.equal(processos.includes(casaGpg), false, processos);

        // Com a senha, o gpg de verdade abre a cópia (como o docs/SERVIDOR.md ensina).
        const casaTeste = fs.mkdtempSync(path.join(s.topo, 'gnupg-'));
        const aberta = path.join(s.topo, 'aberta.tgz');
        const d = spawnSync('bash', ['-c', 'gpg --homedir "$1" --batch --pinentry-mode loopback --passphrase-fd 3 --output "$2" --decrypt "$3" 3<<< "$4"; c=$?; gpgconf --homedir "$1" --kill gpg-agent; exit $c', 'x', casaTeste, aberta, cifrada, SENHA], { encoding: 'utf8' });
        assert.equal(d.status, 0, d.stderr);
        assert.deepEqual(listar(aberta), CONTEUDO_COMPLETO);
        const errada = spawnSync('bash', ['-c', 'gpg --homedir "$1" --batch --pinentry-mode loopback --passphrase-fd 3 --output - --decrypt "$2" 3<<< "senha errada qualquer"; c=$?; gpgconf --homedir "$1" --kill gpg-agent; exit $c', 'x', casaTeste, cifrada], { encoding: 'utf8' });
        assert.notEqual(errada.status, 0, 'outra senha não abre');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh --cifrar: senha curta ou repetida diferente não grava nada; sem --cifrar, o aviso claro', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        const destino = `${srv.destino}.gpg`;
        let r = srv.copiar(['--cifrar', '--destino', destino], { input: 'curta\ncurta\n' });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /A senha do pendrive precisa de pelo menos 12 caracteres\. Nada foi copiado; rode de novo\./);
        assert.deepEqual(fs.readdirSync(srv.saida), []);

        r = srv.copiar(['--cifrar', '--destino', destino], { input: `${SENHA}\n${SENHA}x\n` });
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /As duas senhas digitadas não são iguais\. Nada foi copiado; rode de novo\./);
        assert.deepEqual(fs.readdirSync(srv.saida), []);
        assert.equal(r.tudo.includes(SENHA), false);

        // Sem --cifrar: avisa antes de começar e, no fim, diz com todas as letras e mostra o
        // comando da cópia cifrada.
        r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Aviso: esta cópia NÃO vai ser cifrada \(sem o --cifrar\): quem pegar o pendrive lê os dados dos alunos\./);
        assert.match(r.saida, /ATENÇÃO: esta cópia NÃO é cifrada\. Ela tem os dados dos alunos \(cadastro, notas e trabalhos\): quem pegar o pendrive lê tudo\.\nGuarde o pendrive trancado, ou faça a cópia cifrada, com uma senha sua: sudo \/opt\/iclass\/scripts\/copia-fora-da-nuvem\.sh --cifrar\n$/);
        assert.ok(r.saida.indexOf('NÃO vai ser cifrada') < r.saida.indexOf('== Conferindo o backup'), 'o aviso vem antes de começar');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] docs/SERVIDOR.md: a cópia do mês é a cifrada, com a senha do pendrive guardada como a da cifra, e o guia ensina a abrir', () => {
    const doc = fs.readFileSync(path.join(sim.RAIZ_REPO, 'docs/SERVIDOR.md'), 'utf8').replace(/\r\n/g, '\n');
    const secao = /## Cópia fora da nuvem: todo mês\n([^]*?)\n## /.exec(doc)[1];
    assert.match(secao, /```bash\n {3}sudo \/opt\/iclass\/scripts\/copia-fora-da-nuvem\.sh --cifrar\n {3}```/);
    assert.match(secao, /scp root@203\.0\.113\.10:~\/iclass-fora-da-nuvem\.tgz\.gpg E:\\iclass-\$\(Get-Date -Format yyyy-MM\)\.tgz\.gpg/);
    assert.match(secao, /`rm ~\/iclass-fora-da-nuvem\.tgz\.gpg`/);
    assert.match(secao, /a cópia de antes, se havia, fica como estava/);
    // Sem --cifrar: dito com todas as letras.
    assert.match(secao, /\*\*Sem o `--cifrar`\*\*, a cópia sai \*\*aberta\*\*.*quem pegar o pendrive lê tudo/);
    // Para abrir: o gpg pede a senha (nunca na linha de comando), sem guardar.
    assert.match(secao, /\ngpg --pinentry-mode loopback --no-symkey-cache --output ~\/iclass-2026-12\.tgz --decrypt ~\/iclass-2026-12\.tgz\.gpg\n/);
    assert.doesNotMatch(secao, /--passphrase[ =]/);
    assert.match(secao, /`rm ~\/iclass-2026-12\.tgz`/);
    // A senha do pendrive entra na tabela do que guardar fora do Drive.
    const tabela = /## O que guardar fora do Drive \(e onde\)\n([^]*?)\n## /.exec(doc)[1];
    assert.match(tabela, /^\| Senha do pendrive \(a da cópia fora da nuvem, `--cifrar`\) \| papel em lugar trancado \(longe do pendrive\) \*\*e\*\* gerenciador de senhas fora da conta Google \|/m);
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh: Ctrl+C bem na hora da troca não diz "nada foi trocado" com a cópia nova já no lugar', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        let r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        // Um arquivo novo desde a cópia de antes: a nova é diferente.
        fs.writeFileSync(path.join(srv.dados, 'uploads/turma/nova.png'), 'FOTO-NOVA\n');
        // Um mv que troca de verdade e depois demora (a janela entre a troca e o "já trocou").
        const pastaMv = path.join(s.topo, 'mv-lento');
        fs.mkdirSync(pastaMv);
        const mvDeVerdade = spawnSync('bash', ['-c', 'command -v mv'], { encoding: 'utf8' }).stdout.trim();
        fs.writeFileSync(path.join(pastaMv, 'mv'), `#!/usr/bin/env bash\n${JSON.stringify(mvDeVerdade)} "$@"; c=$?\nif [[ $c == 0 && \${!#} == *.tgz ]]; then echo mv-da-copia >> "$ICLASS_SIM_LOG"; sleep 2; fi\nexit $c\n`, { mode: 0o755 });
        s.limparLog();
        r = await s.rodarEInterromper('copia-fora-da-nuvem.sh', ['--destino', srv.destino], { env: { PATH: `${pastaMv}:${s.bin}:${process.env.PATH}` }, quando: /^mv-da-copia$/, sinal: 'SIGINT', esperarDepois: 200 });
        assert.ok(r.mandou, r.tudo);
        assert.equal(r.codigo, 0, r.tudo);
        assert.doesNotMatch(r.tudo, /Interrompido|Nada foi trocado/);
        assert.match(r.saida, /== Pronto\nCópia gravada em /);
        assert.deepEqual(listar(srv.destino), [...CONTEUDO_COMPLETO, 'uploads/turma/nova.png'].sort(), 'a cópia nova está no lugar');
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz']);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh: Ctrl+C depois da troca (nas mensagens do fim) não diz "nada foi trocado" nem sai com 1: a cópia nova está pronta', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        let r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        fs.writeFileSync(path.join(srv.dados, 'uploads/turma/nova.png'), 'FOTO-NOVA\n');
        // Um stat que demora só no tamanho da cópia, que o script lê logo depois da troca.
        const pastaStat = path.join(s.topo, 'stat-lento');
        fs.mkdirSync(pastaStat);
        const statDeVerdade = spawnSync('bash', ['-c', 'command -v stat'], { encoding: 'utf8' }).stdout.trim();
        fs.writeFileSync(path.join(pastaStat, 'stat'), `#!/usr/bin/env bash\nif [[ \${1:-} == -c && \${2:-} == %s && \${!#} == *.tgz ]]; then echo stat-do-tamanho >> "$ICLASS_SIM_LOG"; sleep 2; fi\nexec ${JSON.stringify(statDeVerdade)} "$@"\n`, { mode: 0o755 });
        for (const sinal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
            s.limparLog();
            r = await s.rodarEInterromper('copia-fora-da-nuvem.sh', ['--destino', srv.destino], { env: { PATH: `${pastaStat}:${s.bin}:${process.env.PATH}` }, quando: /^stat-do-tamanho$/, sinal, esperarDepois: 200 });
            assert.ok(r.mandou, r.tudo);
            assert.equal(r.codigo, 0, `${sinal}: ${r.tudo}`);
            assert.doesNotMatch(r.tudo, /Interrompido|Nada foi trocado|ficou como estava/);
            assert.match(r.saida, /== Pronto\nCópia gravada em /);
            assert.deepEqual(listar(srv.destino), [...CONTEUDO_COMPLETO, 'uploads/turma/nova.png'].sort(), 'a cópia nova está no lugar');
            assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz']);
        }
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-056] copia-fora-da-nuvem.sh --destino: só numa pasta que só quem rodou o sudo (ou o root) muda; um link no caminho vira o caminho de verdade', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackup();
    const { s } = srv;
    try {
        const recusa = /ERRO: A pasta \S+ não serve para a cópia: outro usuário do servidor pode mudar o que há nela \(ou numa pasta acima dela\)\. Grave numa pasta só sua, por exemplo a padrão \(rode sem o --destino\)\. Nada foi copiado\./;
        // Pasta em que todos escrevem (sem o sticky): outro usuário trocaria o provisório por um link.
        const aberta = path.join(s.topo, 'aberta');
        fs.mkdirSync(aberta);
        fs.chmodSync(aberta, 0o777);
        let r = srv.copiar(['--destino', path.join(aberta, 'c.tgz')]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, recusa);
        assert.deepEqual(fs.readdirSync(aberta), []);
        // Uma pasta boa debaixo de uma aberta: quem escreve na de cima troca a de baixo.
        const debaixo = path.join(aberta, 'minha');
        fs.mkdirSync(debaixo, { mode: 0o700 });
        r = srv.copiar(['--destino', path.join(debaixo, 'c.tgz')]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, recusa);
        assert.deepEqual(fs.readdirSync(debaixo), []);
        // Escrita do grupo, também não.
        const doGrupo = path.join(s.topo, 'do-grupo');
        fs.mkdirSync(doGrupo);
        fs.chmodSync(doGrupo, 0o770);
        r = srv.copiar(['--destino', path.join(doGrupo, 'c.tgz')]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, recusa);
        // Pasta de outro usuário (como root, dá para mudar o dono).
        if (process.getuid && process.getuid() === 0) {
            const deOutro = path.join(s.topo, 'de-outro');
            fs.mkdirSync(deOutro, { mode: 0o755 });
            fs.chownSync(deOutro, 65534, 65534);
            r = srv.copiar(['--destino', path.join(deOutro, 'c.tgz')]);
            assert.equal(r.codigo, 1, r.tudo);
            assert.match(r.erro, recusa);
            assert.deepEqual(fs.readdirSync(deOutro), []);
        }
        // Com o sticky (como o /tmp), cada um só mexe no que é seu: serve.
        const comSticky = path.join(s.topo, 'com-sticky');
        fs.mkdirSync(comSticky);
        fs.chmodSync(comSticky, 0o1777);
        r = srv.copiar(['--destino', path.join(comSticky, 'c.tgz')]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.deepEqual(listar(path.join(comSticky, 'c.tgz')), CONTEUDO_COMPLETO);
        // Sem --destino, a pasta da pessoa com escrita do grupo: a mensagem não manda rodar
        // "sem o --destino" (foi o que ela fez), e sim tirar a escrita do grupo.
        fs.appendFileSync(path.join(s.estado, 'passwd'), 'alan:x:1000:1000:Alan:/home/alan:/bin/bash\n');
        const casa = path.join(s.raiz, 'home/alan');
        fs.mkdirSync(casa, { recursive: true });
        fs.chmodSync(casa, 0o775);
        r = srv.copiar([], { env: { SUDO_USER: 'alan' } });
        assert.equal(r.codigo, 1, r.tudo);
        assert.ok(r.erro.includes(`ERRO: A sua pasta (${fs.realpathSync(casa)}) não serve para a cópia: outro usuário do servidor pode mudar o que há nela (ou numa pasta acima dela). Tire a escrita do grupo e dos outros com: sudo chmod go-w ${fs.realpathSync(casa)} e rode de novo (ou grave numa pasta só sua com --destino /caminho/iclass-fora-da-nuvem.tgz). Nada foi copiado.`), r.erro);
        assert.doesNotMatch(r.tudo, /rode sem o --destino/);
        assert.deepEqual(fs.readdirSync(casa), []);
        fs.chmodSync(casa, 0o750);
        r = srv.copiar([], { env: { SUDO_USER: 'alan' } });
        assert.equal(r.codigo, 0, r.tudo);
        // Pasta que não existe.
        r = srv.copiar(['--destino', path.join(s.topo, 'nao-existe', 'c.tgz')]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /ERRO: Não achei a pasta de \S+nao-existe\/c\.tgz \(ela existe\?\)\. Nada foi copiado\./);
        // Um link no caminho: a cópia vai para o caminho de verdade, que é o conferido.
        const atalho = path.join(s.topo, 'atalho');
        fs.symlinkSync(srv.saida, atalho);
        r = srv.copiar(['--destino', path.join(atalho, 'pelo-atalho.tgz')]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.ok(r.saida.includes(`Cópia gravada em ${path.join(fs.realpathSync(srv.saida), 'pelo-atalho.tgz')} (`), r.saida);
        assert.deepEqual(listar(path.join(srv.saida, 'pelo-atalho.tgz')), CONTEUDO_COMPLETO);
    } finally {
        s.apagar();
    }
});
