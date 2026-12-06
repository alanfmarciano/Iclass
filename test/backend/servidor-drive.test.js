// Backup cifrado no Google Drive do servidor alugado (fase 4, trilha N, N8a), com o rclone
// de verdade: o "Drive" é uma pasta local (remoto alias, ICLASS_DRIVE_TESTE_PASTA na
// simulação) e a cifra é a crypt do rclone, a mesma do servidor. Cobre o configurar-drive.sh
// (senha sorteada mostrada uma vez, conferida pelo último grupo; servidor novo com a senha
// anotada; --religar), o backup-drive.sh (só copia, nada legível no Drive, estado.json para a
// tela Sistema, ZIP já enviado nunca trocado, arquivo mudado guardado em substituidos/,
// limpeza pela idade, pausa até restaurar) e que nenhum segredo (chave do cliente OAuth,
// token, senha da cifra) aparece na saída, no registro ou no estado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
// O rclone de verdade faz a cifra (sem ele, só estes testes pulam); o unzip é exigido.
const PULAR = NO_WINDOWS || (!sim.rcloneDisponivel() && 'rclone não instalado neste computador');

const CLIENTE_ID = ['123456789-teste', 'apps', 'googleusercontent', 'com'].join('.');
const CLIENTE_SEGREDO = 'GOC' + 'SPX-SegredoDoClienteDoTeste123';
const SENHA_NA_SAIDA = /^\s+([A-Z2-9]{5}(?:-[A-Z2-9]{5}){5})$/m;
const AGORA = new Date();
const carimbo = dias => new Date(AGORA.getTime() - dias * 86400000).toISOString().replace(/:/g, '-').replace('.', '-');

const ler = arquivo => fs.readFileSync(arquivo, 'utf8');
const modo = arquivo => (fs.statSync(arquivo).mode & 0o777).toString(8).padStart(4, '0');

function todosOsArquivos(pasta) {
    if (!fs.existsSync(pasta)) return [];
    return fs.readdirSync(pasta, { withFileTypes: true }).flatMap(item => {
        const completo = path.join(pasta, item.name);
        return item.isDirectory() ? [completo, ...todosOsArquivos(completo)] : [completo];
    });
}

// Servidor simulado com o IClass instalado, um "Drive" (pasta) e dados para copiar.
async function servidor({ drive, envDrive = true } = {}) {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const pastaDrive = drive || path.join(s.topo, 'drive');
    const dados = path.join(s.raiz, 'var/lib/iclass/dados');
    const env = envDrive ? { ICLASS_DRIVE_TESTE_PASTA: pastaDrive } : {};
    return {
        s,
        drive: pastaDrive,
        dados,
        env,
        conf: path.join(s.raiz, 'etc/iclass/rclone/rclone.conf'),
        estado: () => JSON.parse(ler(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json'))),
        backup(nome, conteudo, dias = 0) {
            const pasta = path.join(dados, 'backups');
            fs.mkdirSync(pasta, { recursive: true });
            const arquivo = path.join(pasta, nome);
            fs.writeFileSync(arquivo, conteudo);
            fs.writeFileSync(`${arquivo}.sha256`, `${sim.sha256(Buffer.from(conteudo))}  ${nome}\n`);
            const quando = new Date(AGORA.getTime() - dias * 86400000);
            fs.utimesSync(arquivo, quando, quando);
            fs.utimesSync(`${arquivo}.sha256`, quando, quando);
            return arquivo;
        },
        arquivo(relativo, conteudo) {
            const completo = path.join(dados, relativo);
            fs.mkdirSync(path.dirname(completo), { recursive: true });
            fs.writeFileSync(completo, conteudo);
        },
        guardarDias(dias) {
            const env = path.join(s.raiz, 'etc/iclass/iclass.env');
            fs.writeFileSync(env, ler(env).replace(/^ICLASS_DRIVE_GUARDAR_DIAS=.*$/m, `ICLASS_DRIVE_GUARDAR_DIAS=${dias}`));
        },
    };
}

// configurar-drive.sh na primeira vez: ID e chave do cliente, e o último grupo da senha
// (ou outra resposta) quando ela aparece.
function configurar(srv, { confirmar = grupos => grupos.split('-')[5], args = [], env = {} } = {}) {
    return srv.s.conversar('configurar-drive.sh', args, {
        env: { ...srv.env, ...env },
        respostas: [
            { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` },
            { quando: SENHA_NA_SAIDA, responder: achou => `${confirmar(achou[1])}\n` },
        ],
    });
}

// O rclone de fora do servidor, só com a senha anotada (o caso do desastre): lê o Drive.
function rcloneComASenha(srv, senha, ...args) {
    const pasta = fs.mkdtempSync(path.join(srv.s.topo, 'fora-'));
    const obscura = spawnSync('rclone', ['obscure', senha], { encoding: 'utf8' }).stdout.trim();
    const conf = path.join(pasta, 'rclone.conf');
    fs.writeFileSync(conf, `[d]\ntype = alias\nremote = ${srv.drive}\n\n[c]\ntype = crypt\nremote = d:IClass-backup\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = ${obscura}\n`);
    return spawnSync('rclone', ['--config', conf, ...args], { encoding: 'utf8' });
}

// Nada no "Drive" com nome ou conteúdo legível.
function assertDriveIlegivel(srv, segredos) {
    const arquivos = todosOsArquivos(srv.drive);
    assert.ok(arquivos.length > 0);
    arquivos.forEach(arquivo => {
        const relativo = path.relative(srv.drive, arquivo);
        assert.doesNotMatch(relativo.replace(/^IClass-backup/, ''), /backups|arquivos|uploads|entregas|automatico|\.zip|\.png|\.pdf|foto|trabalho/i, relativo);
        if (fs.statSync(arquivo).isFile()) {
            const conteudo = fs.readFileSync(arquivo);
            segredos.forEach(texto => assert.equal(conteudo.includes(texto), false, `${relativo} tem "${texto}" legível`));
        }
    });
}

test('[UC-SERVIDOR-052] configurar-drive.sh + backup-drive.sh: senha mostrada uma vez, cópia cifrada (nomes e conteúdo) e a senha anotada abre tudo de fora', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        const nome = `automatico_dados_${carimbo(0.5)}.zip`;
        srv.backup(nome, 'CONTEUDO-DO-BACKUP-ZIP');
        srv.arquivo('uploads/imagens/foto-aluno.png', 'CONTEUDO-DA-FOTO');
        srv.arquivo('entregas/t1/trabalho.pdf', 'CONTEUDO-DO-TRABALHO');
        srv.arquivo('entregas/.recebendo/parcial.part', 'ENVIO-PELA-METADE');
        const r = await configurar(srv);
        assert.equal(r.codigo, 0, r.tudo);
        const grupos = SENHA_NA_SAIDA.exec(r.tudo)[1];
        const senha = grupos.replace(/-/g, '');
        assert.equal(senha.length, 30);
        assert.equal(r.tudo.split(grupos).length - 1, 1, 'a senha aparece uma vez');
        assert.equal(r.tudo.includes(senha), false, 'a senha sem os hífens não aparece');
        assert.match(r.tudo, /Senha confirmada\./);
        assert.match(r.tudo, /Cópia feita: 1 backup\(s\) no Google Drive\./);
        assert.match(r.tudo, /O backup no Google Drive está ligado/);

        // rclone.conf: só do iclass-backup, com a senha obscurecida (nunca a senha em si).
        assert.equal(modo(srv.conf), '0600');
        assert.ok(s.log().includes(`chown iclass-backup:iclass-backup ${srv.conf}`));
        const conf = ler(srv.conf);
        assert.match(conf, /^\[iclass-cripto\]\ntype = crypt\nremote = iclass-drive:IClass-backup\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = \S+$/m);
        assert.equal(conf.includes(senha), false);

        // O Drive não tem nada legível; o .recebendo (envio pela metade) não foi.
        assertDriveIlegivel(srv, ['CONTEUDO-DO-BACKUP-ZIP', 'CONTEUDO-DA-FOTO', 'CONTEUDO-DO-TRABALHO', 'ENVIO-PELA-METADE']);
        const lista = rcloneComASenha(srv, senha, 'lsf', '-R', '--files-only', 'c:');
        assert.equal(lista.status, 0, lista.stderr);
        assert.deepEqual(lista.stdout.trim().split('\n').sort(), [
            'arquivos/entregas/t1/trabalho.pdf', 'arquivos/uploads/imagens/foto-aluno.png', `backups/${nome}`, `backups/${nome}.sha256`,
        ]);
        assert.equal(rcloneComASenha(srv, senha, 'cat', `c:backups/${nome}`).stdout, 'CONTEUDO-DO-BACKUP-ZIP');
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/entregas/t1/trabalho.pdf').stdout, 'CONTEUDO-DO-TRABALHO');
        // Com outra senha, nada abre.
        const errada = rcloneComASenha(srv, 'ABCDEABCDEABCDEABCDEABCDEABCDE', 'lsf', '-R', '--files-only', 'c:');
        assert.equal(errada.stdout.trim(), '');

        // Estado para a tela Sistema (N10).
        const estado = srv.estado();
        assert.equal(estado.formato, 1);
        assert.equal(estado.situacao, 'ok');
        assert.equal(estado.etapa, null);
        assert.equal(estado.backupsNoDrive, 1);
        assert.equal(estado.ultimoBackupLocal, nome);
        assert.equal(estado.guardarDias, 90);
        assert.match(estado.ultimaTentativaEm, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        assert.match(estado.ultimoSucessoEm, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        assert.equal(typeof estado.duracaoSegundos, 'number');
        assert.equal(modo(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json')), '0640');

        // Nenhum segredo na saída, no registro dos comandos nem no estado.
        const tudo = `${r.tudo}\n${ler(s.registro)}\n${JSON.stringify(estado)}`;
        [CLIENTE_SEGREDO, senha].forEach(segredo => assert.equal(tudo.includes(segredo), false, segredo));
        assert.equal(ler(s.registro).includes(grupos), false);

        // O local nunca é apagado; de novo, nada duplica.
        s.limparLog();
        const outra = s.rodar('backup-drive.sh');
        assert.equal(outra.codigo, 0, outra.tudo);
        assert.equal(srv.estado().backupsNoDrive, 1);
        assert.ok(fs.existsSync(path.join(srv.dados, 'backups', nome)));

        // Configurar de novo é recusado: trocar a senha deixaria os backups ilegíveis.
        const denovo = await configurar(srv);
        assert.equal(denovo.codigo, 1);
        assert.match(denovo.tudo, /já está configurado neste servidor, com uma senha da cifra\. Para refazer só a autorização do Google, use --religar/);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] configurar-drive.sh: sem confirmar o último grupo, o backup no Drive não liga; senha nova nunca vai por cima de backups de outra senha', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        const r = await configurar(srv, { confirmar: () => 'XXXXX\nYYYYY\nZZZZZ' });
        assert.equal(r.codigo, 1);
        assert.equal((r.tudo.match(/Não confere \(tentativa \d de 3\)/g) || []).length, 3);
        assert.match(r.tudo, /a senha não foi confirmada, então o backup no Drive NÃO foi ligado/i);
        assert.doesNotMatch(ler(srv.conf), /iclass-cripto/);
        assert.equal(todosOsArquivos(path.join(srv.drive, 'IClass-backup')).length, 0);
        // Confirmado (minúsculas e espaços valem), liga e copia.
        srv.backup(`automatico_dados_${carimbo(0.2)}.zip`, 'ZIP-1');
        const ok = await configurar(srv, { confirmar: grupos => ` ${grupos.split('-')[5].toLowerCase()} ` });
        assert.equal(ok.codigo, 0, ok.tudo);
        // Outro servidor com o mesmo Drive e sem a senha (rclone.conf apagado): recusa.
        const outro = await servidor({ drive: srv.drive });
        try {
            const recusa = await configurar(outro);
            assert.equal(recusa.codigo, 1);
            assert.match(recusa.tudo, /já tem backups cifrados .*--senha-anotada.*renomeie antes a pasta IClass-backup/s);
            assert.doesNotMatch(ler(outro.conf), /iclass-cripto/);
            assert.equal(SENHA_NA_SAIDA.test(recusa.tudo), false, 'nenhuma senha nova sorteada');
        } finally {
            outro.s.apagar();
        }
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] servidor novo: --senha-anotada confere a senha com o Drive e pausa a cópia até restaurar', { skip: PULAR }, async () => {
    const antigo = await servidor();
    try {
        antigo.backup(`automatico_dados_${carimbo(1)}.zip`, 'ZIP-DO-SERVIDOR-ANTIGO');
        const r = await configurar(antigo);
        assert.equal(r.codigo, 0, r.tudo);
        const grupos = SENHA_NA_SAIDA.exec(r.tudo)[1];
        const novo = await servidor({ drive: antigo.drive });
        try {
            const anotada = senha => novo.s.conversar('configurar-drive.sh', ['--senha-anotada'], {
                env: novo.env,
                respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n${senha}\n` }],
            });
            let resposta = await anotada('AAAAA-BBBBB-CCCCC-DDDDD-EEEEE-FFFFF');
            assert.equal(resposta.codigo, 1);
            assert.match(resposta.tudo, /A senha não abre os backups que estão no Google Drive/);
            assert.doesNotMatch(ler(novo.conf), /iclass-cripto/);
            resposta = await anotada('curta');
            assert.equal(resposta.codigo, 1);
            assert.match(resposta.tudo, /A senha tem 30 letras e números/);
            resposta = await anotada(grupos.toLowerCase().replace(/-/g, ' '));
            assert.equal(resposta.codigo, 0, resposta.tudo);
            assert.match(resposta.tudo, /A senha confere/);
            assert.match(resposta.tudo, /restaurar-do-drive\.sh --ultimo/);
            assert.equal(resposta.tudo.includes(grupos), false, 'a senha digitada não volta para a tela');
            const pausa = path.join(novo.s.raiz, 'var/lib/iclass/backup-drive/pausado');
            assert.ok(fs.existsSync(pausa));
            // Pausado: o IClass vazio do servidor novo não vai para o Drive.
            novo.backup(`automatico_dados_${carimbo(0)}.zip`, 'ZIP-VAZIO-DO-SERVIDOR-NOVO');
            const antes = todosOsArquivos(antigo.drive).length;
            const copia = novo.s.rodar('backup-drive.sh');
            assert.equal(copia.codigo, 0);
            assert.match(copia.saida, /Cópia pausada até a restauração/);
            assert.equal(novo.estado().situacao, 'pausado');
            assert.equal(todosOsArquivos(antigo.drive).length, antes);
        } finally {
            novo.s.apagar();
        }
    } finally {
        antigo.s.apagar();
    }
});

test('[UC-SERVIDOR-052] backup-drive.sh: sem configurar diz no estado; arquivo mudado vai para substituidos/; ZIP já enviado nunca é trocado', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0);
        assert.equal(srv.estado().situacao, 'nao-configurado');
        assert.match(srv.estado().mensagem, /configurar-drive\.sh/);
        const nome = `automatico_dados_${carimbo(0.1)}.zip`;
        const zip = srv.backup(nome, 'ZIP-ORIGINAL');
        srv.arquivo('uploads/apostila.pdf', 'VERSAO-1');
        const cfg = await configurar(srv);
        assert.equal(cfg.codigo, 0, cfg.tudo);
        const senha = SENHA_NA_SAIDA.exec(cfg.tudo)[1].replace(/-/g, '');
        // O arquivo mudou aqui: a versão nova vai para arquivos/, a de antes para substituidos/.
        srv.arquivo('uploads/apostila.pdf', 'VERSAO-2-MAIOR');
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/uploads/apostila.pdf').stdout, 'VERSAO-2-MAIOR');
        const substituidos = rcloneComASenha(srv, senha, 'lsf', '-R', '--files-only', 'c:substituidos').stdout.trim().split('\n');
        assert.equal(substituidos.length, 1);
        assert.match(substituidos[0], /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ\/uploads\/apostila\.pdf$/);
        assert.equal(rcloneComASenha(srv, senha, 'cat', `c:substituidos/${substituidos[0]}`).stdout, 'VERSAO-1');
        // Apagar aqui não apaga no Drive (só cópia).
        fs.rmSync(path.join(srv.dados, 'uploads/apostila.pdf'));
        assert.equal(s.rodar('backup-drive.sh').codigo, 0);
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/uploads/apostila.pdf').stdout, 'VERSAO-2-MAIOR');
        // O ZIP daqui mudou depois de enviado: falha e avisa, e a cópia boa do Drive fica.
        fs.writeFileSync(zip, 'ZIP-DANIFICADO-NO-DISCO');
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1);
        const estado = srv.estado();
        assert.equal(estado.situacao, 'falhou');
        assert.equal(estado.etapa, 'backups');
        assert.match(estado.mensagem, /mudou depois de já estar no Drive .*A cópia boa do Drive foi mantida/);
        assert.match(estado.ultimoSucessoEm, /^\d{4}-/);
        assert.equal(rcloneComASenha(srv, senha, 'cat', `c:backups/${nome}`).stdout, 'ZIP-ORIGINAL');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] backup-drive.sh: limpa do Drive só o que passou do prazo, e só com 3 backups recentes lá; o servidor nunca perde nada', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        srv.guardarDias(0);
        const antigos = [`automatico_dados_${carimbo(70)}.zip`, `automatico_dados_${carimbo(50)}.zip`];
        const recentes = [`automatico_dados_${carimbo(3)}.zip`, `automatico_dados_${carimbo(2)}.zip`];
        srv.backup(antigos[0], 'A0', 70);
        srv.backup(antigos[1], 'A1', 50);
        srv.backup(recentes[0], 'R0', 3);
        srv.backup(recentes[1], 'R1', 2);
        const cfg = await configurar(srv);
        assert.equal(cfg.codigo, 0, cfg.tudo);
        const senha = SENHA_NA_SAIDA.exec(cfg.tudo)[1].replace(/-/g, '');
        const noDrive = () => rcloneComASenha(srv, senha, 'lsf', '--files-only', '--include', '*.zip', 'c:backups').stdout.trim().split('\n').filter(Boolean).sort();
        assert.deepEqual(noDrive(), [...antigos, ...recentes].sort(), 'guardar para sempre (0): tudo vai');
        // 30 dias, mas só 2 recentes no Drive: nada é apagado lá.
        srv.guardarDias(30);
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /menos de 3 backups dos últimos 30 dias: nada antigo foi apagado/);
        assert.equal(noDrive().length, 4);
        // Com o terceiro recente, os de mais de 30 dias saem do Drive (e o .sha256 junto).
        const terceiro = `automatico_dados_${carimbo(1)}.zip`;
        srv.backup(terceiro, 'R2', 1);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.deepEqual(noDrive(), [...recentes, terceiro].sort());
        const todos = rcloneComASenha(srv, senha, 'lsf', '--files-only', 'c:backups').stdout;
        antigos.forEach(nome => assert.equal(todos.includes(nome), false, `${nome}.sha256`));
        assert.equal(srv.estado().backupsNoDrive, 3);
        assert.equal(srv.estado().guardarDias, 30);
        // No servidor, os 5 continuam.
        assert.equal(fs.readdirSync(path.join(srv.dados, 'backups')).filter(nome => nome.endsWith('.zip')).length, 5);
        // O backup mais novo daqui com mais de 2 dias: a mensagem avisa.
        const velho = await servidor({ drive: path.join(s.topo, 'drive-2') });
        try {
            velho.backup(`automatico_dados_${carimbo(4)}.zip`, 'V', 4);
            const v = await configurar(velho);
            assert.equal(v.codigo, 0, v.tudo);
            assert.match(velho.estado().mensagem, /Atenção: o backup mais novo do IClass é de .*confira se o IClass está ligado/);
        } finally {
            velho.s.apagar();
        }
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-054] Google de verdade (simulado): a chave do cliente vai para o rclone.conf e nunca para a linha de comando nem para a tela; --religar reaproveita', { skip: PULAR }, async () => {
    const srv = await servidor({ envDrive: false });
    const { s } = srv;
    try {
        const caminho = s.rcloneGoogleFalso(srv.drive);
        srv.backup(`automatico_dados_${carimbo(0.3)}.zip`, 'ZIP-DO-GOOGLE');
        const r = await configurar(srv, { env: { PATH: caminho } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.tudo, /http:\/\/127\.0\.0\.1:53682\/auth/);
        assert.match(r.tudo, /client_secret = \(guardado, não mostrado\)/);
        assert.match(r.tudo, /token = \(guardado, não mostrado\)/);
        const comandos = s.log().filter(linha => linha.startsWith('rclone ') || linha.startsWith('runuser '));
        assert.ok(comandos.some(linha => /config update iclass-drive config_refresh_token=true$/.test(linha)), comandos.join('\n'));
        const conf = ler(srv.conf);
        assert.match(conf, new RegExp(`^client_secret = ${CLIENTE_SEGREDO}$`, 'm'), 'guardada para o rclone renovar o token');
        assert.match(conf, new RegExp(`^client_id = ${CLIENTE_ID.replace(/\./g, '\\.')}$`, 'm'));
        assert.match(conf, /^scope = drive\.file$/m);
        assert.equal(modo(srv.conf), '0600');
        const senha = SENHA_NA_SAIDA.exec(r.tudo)[1].replace(/-/g, '');
        const proibidos = [CLIENTE_SEGREDO, 'ya29.TOKEN-SECRETO-DO-TESTE', 'REFRESH-SECRETO', senha];
        const visto = `${r.tudo}\n${ler(s.registro)}\n${ler(path.join(s.raiz, 'var/lib/iclass/backup-drive/estado.json'))}`;
        proibidos.forEach(segredo => assert.equal(visto.includes(segredo), false, segredo));
        assert.equal(srv.estado().situacao, 'ok');
        // --religar: sem perguntar nada, refaz a autorização com o mesmo cliente e a mesma senha.
        const linhaSenha = /^password = .*$/m.exec(conf)[0];
        s.limparLog();
        const religar = await s.conversar('configurar-drive.sh', ['--religar'], { env: { PATH: caminho } });
        assert.equal(religar.codigo, 0, religar.tudo);
        assert.match(religar.tudo, /A senha da cifra continua a mesma\./);
        assert.ok(ler(srv.conf).includes(linhaSenha));
        proibidos.forEach(segredo => assert.equal(`${religar.tudo}${ler(s.registro)}`.includes(segredo), false, segredo));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-054] backup-drive.sh com erro do rclone: estado em português e nenhum token na saída nem no estado', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        srv.backup(`automatico_dados_${carimbo(0.3)}.zip`, 'ZIP');
        assert.equal((await configurar(srv)).codigo, 0);
        // rclone que falha no copy com a mensagem que o Google dá (e um token no meio).
        const pasta = path.join(s.topo, 'bin-erro');
        fs.mkdirSync(pasta);
        const real = spawnSync('bash', ['-c', 'command -v rclone'], { encoding: 'utf8' }).stdout.trim();
        const falso = mensagem => fs.writeFileSync(path.join(pasta, 'rclone'), [
            '#!/usr/bin/env bash',
            'for a in "$@"; do if [[ $a == copy ]]; then',
            `  printf '%s\\n' ${JSON.stringify(mensagem)} >&2; exit 1`,
            'fi; done',
            `exec ${JSON.stringify(real)} "$@"`,
            '',
        ].join('\n'), { mode: 0o755 });
        const env = { PATH: `${pasta}:${s.bin}:${process.env.PATH}` };
        falso('2026/12/06 04:30:01 ERROR : Attempt 3/3 failed with 1 errors and: couldn\'t fetch token: invalid_grant: maybe token expired? - try refreshing with "rclone config reconnect iclass-drive:" {"access_token":"ya29.VAZOU-NO-ERRO","refresh_token":"1//VAZOU-NO-ERRO"}');
        let r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 1);
        let estado = srv.estado();
        assert.equal(estado.situacao, 'falhou');
        assert.equal(estado.etapa, 'backups');
        assert.match(estado.mensagem, /O Google recusou o acesso .*configurar-drive\.sh --religar/);
        assert.match(r.erro, /"access_token":"\(omitido\)"/);
        assert.equal(`${r.tudo}${JSON.stringify(estado)}`.includes('VAZOU'), false);
        // Erro desconhecido que cita token: a mensagem do estado não repete a linha.
        falso('2026/12/06 04:30:01 ERROR : copy failed: bad refresh_token=1//VAZOU-DE-NOVO for client');
        r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 1);
        estado = srv.estado();
        assert.equal(estado.mensagem, 'A cópia para o Google Drive falhou: (detalhe omitido)');
        assert.equal(`${r.tudo}${JSON.stringify(estado)}`.includes('VAZOU'), false);
        // Sem rede.
        falso('2026/12/06 04:30:01 ERROR : dial tcp: lookup www.googleapis.com: no such host');
        r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 1);
        assert.match(srv.estado().mensagem, /Sem conexão com o Google Drive/);
        // Voltou a funcionar: ok, com o último sucesso atualizado.
        assert.equal(s.rodar('backup-drive.sh').codigo, 0);
        assert.equal(srv.estado().situacao, 'ok');
    } finally {
        s.apagar();
    }
});
