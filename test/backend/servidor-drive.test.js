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
// O rclone de verdade faz a cifra: fora do Windows, ele é exigido (como o unzip), e a falta
// dele falha o teste em vez de pular (uma suíte verde sem testar a cifra enganaria).
const PULAR = NO_WINDOWS;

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
    assert.ok(sim.rcloneDisponivel(), 'falta o rclone neste computador (apt install rclone): é ele que faz a cifra dos backups');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const pastaDrive = drive || path.join(s.topo, 'drive');
    const dados = path.join(s.raiz, 'var/lib/iclass/app/dados');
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
        // Criado e gravado pelo próprio iclass-backup; o root só acerta o dono com chown -h.
        assert.ok(s.log().includes(`chown -h -- iclass-backup:iclass-backup ${srv.conf}`));
        assert.ok(s.log().some(linha => linha.startsWith('runuser -u iclass-backup -- bash -c umask 0077 && set -o noclobber') && linha.endsWith(srv.conf)), 'o rclone.conf nasce vazio, criado pelo iclass-backup');
        assert.ok(s.log().includes(`runuser -u iclass-backup -- tee -a -- ${srv.conf}`), 'a cifra é gravada pelo iclass-backup');
        assert.equal(s.log().some(linha => /^chown (?!-h -- |-R root:root )/.test(linha)), false, 'o root só faz chown -h (e -R root:root no programa)');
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

test('[UC-SERVIDOR-052] servidor novo: --senha-anotada confere a senha com o Drive e pausa a cópia até restaurar; a pausa avisa (código 3) e sai com --retomar', { skip: PULAR }, async () => {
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
            assert.match(resposta.tudo, /ficou como estava antes desta tentativa \(nada pela metade\)/);
            assert.doesNotMatch(ler(novo.conf), /iclass-cripto|iclass-drive/);
            // A pausa é gravada antes de qualquer pergunta, mas sai de novo quando a tentativa
            // falha e a configuração volta a ser a de antes: sem a cifra, uma pausa esquecida
            // pararia a cópia para sempre, em silêncio.
            const pausado = path.join(novo.s.raiz, 'var/lib/iclass/backup-drive/pausado');
            assert.equal(fs.existsSync(pausado), false, 'a tentativa que falhou não deixa a pausa');
            assert.ok(novo.s.log().some(linha => linha.startsWith('runuser -u iclass-backup -- bash -c ') && linha.endsWith(`iclass-gravar ${pausado} 0640`)), 'a pausa foi gravada antes das perguntas');
            // O iclass-backup pôs no lugar do "pausado" (a pasta é dele) um link para um arquivo
            // do root: a pausa é gravada pelo próprio iclass-backup, e o link é trocado, nunca
            // seguido.
            const alvo = path.join(novo.s.topo, 'arquivo-do-root');
            fs.writeFileSync(alvo, 'ARQUIVO-DO-ROOT\n');
            fs.chmodSync(alvo, 0o644);
            fs.symlinkSync(alvo, pausado);
            resposta = await anotada(grupos.toLowerCase().replace(/-/g, ' '));
            assert.equal(resposta.codigo, 0, resposta.tudo);
            assert.equal(ler(alvo), 'ARQUIVO-DO-ROOT\n');
            assert.equal(modo(alvo), '0644');
            assert.match(resposta.tudo, /A senha confere/);
            assert.match(resposta.tudo, /restaurar-do-drive\.sh --ultimo/);
            assert.equal(resposta.tudo.includes(grupos), false, 'a senha digitada não volta para a tela');
            const pausa = path.join(novo.s.raiz, 'var/lib/iclass/backup-drive/pausado');
            assert.ok(fs.lstatSync(pausa).isFile(), 'o pausado é um arquivo (o link saiu)');
            assert.match(ler(pausa), /pausada até restaurar/);
            assert.ok(novo.s.log().some(linha => linha.startsWith('runuser -u iclass-backup -- bash -c ') && linha.endsWith(`iclass-gravar ${pausa} 0640`)));
            // Pausado: o IClass vazio do servidor novo não vai para o Drive, e cada cópia diz
            // isso (código 3, no journal e no estado da tela Sistema), com o jeito de tirar.
            const vazio = `automatico_dados_${carimbo(0)}.zip`;
            novo.backup(vazio, 'ZIP-VAZIO-DO-SERVIDOR-NOVO');
            const antes = todosOsArquivos(antigo.drive).length;
            const copia = novo.s.rodar('backup-drive.sh');
            assert.equal(copia.codigo, 3, copia.tudo);
            assert.match(copia.erro, /ATENÇÃO: A cópia para o Google Drive está pausada desde \d\d\/\d\d\/\d{4} \d\d:\d\d UTC .*nada deste servidor vai para o Drive.*backup-drive\.sh --retomar/);
            assert.equal(novo.estado().situacao, 'pausado');
            assert.match(novo.estado().mensagem, /pausada desde .*backup-drive\.sh --retomar/);
            assert.equal(todosOsArquivos(antigo.drive).length, antes);
            // --religar com a cópia pausada: refaz a ligação, avisa da pausa e não copia nada.
            const religar = await novo.s.conversar('configurar-drive.sh', ['--religar'], { env: novo.env });
            assert.equal(religar.codigo, 0, religar.tudo);
            assert.match(religar.tudo, /A ligação com o Google Drive foi refeita\./);
            assert.match(religar.tudo, /cópia automática para o Google Drive está PAUSADA desde .*backup-drive\.sh --retomar/);
            assert.doesNotMatch(religar.tudo, /Primeira cópia|primeira cópia falhou/);
            assert.ok(fs.lstatSync(pausa).isFile());
            assert.equal(todosOsArquivos(antigo.drive).length, antes);
            // Os dados de antes voltaram por outro caminho (tela Sistema, pendrive): --retomar.
            // Sem digitar RETOMAR, nada muda.
            let retomar = novo.s.rodar('backup-drive.sh', ['--retomar'], { input: 'sim\n' });
            assert.equal(retomar.codigo, 1, retomar.tudo);
            assert.match(retomar.tudo, /Tire a pausa só depois de pôr neste servidor os dados de antes/);
            assert.match(retomar.tudo, new RegExp(`O backup mais novo deste servidor é de .*\\(${vazio.replace(/\./g, '\\.')}\\)`));
            assert.match(retomar.tudo, /Cancelado\. A cópia continua pausada\./);
            assert.ok(fs.lstatSync(pausa).isFile());
            assert.equal(todosOsArquivos(antigo.drive).length, antes);
            // Com RETOMAR (minúsculas valem): tira a pausa e copia na hora.
            retomar = novo.s.rodar('backup-drive.sh', ['--retomar'], { input: 'retomar\n' });
            assert.equal(retomar.codigo, 0, retomar.tudo);
            assert.match(retomar.tudo, /Pausa tirada\. Copiando agora/);
            assert.equal(fs.existsSync(pausa), false);
            assert.equal(novo.estado().situacao, 'ok');
            const senha = grupos.replace(/-/g, '');
            assert.match(rcloneComASenha(novo, senha, 'lsf', 'c:backups').stdout, new RegExp(`^${vazio.replace(/\./g, '\\.')}$`, 'm'));
            // Sem pausa, --retomar só copia (e --sim não pergunta).
            retomar = novo.s.rodar('backup-drive.sh', ['--retomar', '--sim']);
            assert.equal(retomar.codigo, 0, retomar.tudo);
            assert.match(retomar.tudo, /não estava pausada\. Copiando agora/);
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
        // --religar --novo-cliente: pede de novo o ID e a chave (o cliente de antes não vale
        // mais: "invalid_client"); a senha da cifra continua a mesma.
        const novoSegredo = 'GOC' + 'SPX-ChaveNovaDoClienteDoTeste456';
        s.limparLog();
        const novoCliente = await s.conversar('configurar-drive.sh', ['--religar', '--novo-cliente'], {
            env: { PATH: caminho },
            respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${novoSegredo}\n` }],
        });
        assert.equal(novoCliente.codigo, 0, novoCliente.tudo);
        const confNovo = ler(srv.conf);
        assert.match(confNovo, new RegExp(`^client_secret = ${novoSegredo}$`, 'm'));
        assert.equal(confNovo.includes(CLIENTE_SEGREDO), false, 'a chave antiga saiu');
        assert.ok(confNovo.includes(linhaSenha), 'a senha da cifra é a mesma');
        assert.equal(`${novoCliente.tudo}${ler(s.registro)}`.includes(novoSegredo), false);
        assert.equal(s.rodar('configurar-drive.sh', ['--novo-cliente']).codigo, 2, '--novo-cliente só com --religar');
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
        // Erro desconhecido que cita token: a linha vai para o estado sem o token, com onde
        // ver o resto.
        falso('2026/12/06 04:30:01 ERROR : copy failed: bad refresh_token=1//VAZOU-DE-NOVO for client');
        r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 1);
        estado = srv.estado();
        assert.equal(estado.mensagem, 'A cópia para o Google Drive falhou: 2026/12/06 04:30:01 ERROR : copy failed: bad refresh_token=(omitido) for client. Veja o resto com: sudo journalctl -u iclass-backup-drive -n 50');
        assert.equal(`${r.tudo}${JSON.stringify(estado)}`.includes('VAZOU'), false);
        // O cliente OAuth não vale mais (chave trocada ou cliente apagado no Google Cloud).
        falso('2026/12/06 04:30:01 ERROR : Attempt 1/3 failed with 1 errors and: couldn\'t fetch token: oauth2: cannot fetch token: 401 Unauthorized Response: { "error": "invalid_client", "error_description": "Unauthorized", "client_secret": "GOC' + 'SPX-VAZOU-O-CLIENTE" }');
        r = s.rodar('backup-drive.sh', [], { env });
        assert.equal(r.codigo, 1);
        estado = srv.estado();
        assert.match(estado.mensagem, /O Google recusou o cliente OAuth do backup .*configurar-drive\.sh --religar --novo-cliente$/);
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

test('[UC-SERVIDOR-052] backup-drive.sh: pasta de dados trocada por um link para a pasta do rclone (IClass invadido) não vai para o Drive, e o rclone.conf nunca vai', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        srv.backup(`automatico_dados_${carimbo(0.2)}.zip`, 'ZIP-DO-DIA');
        srv.arquivo('entregas/t1/trabalho.pdf', 'TRABALHO');
        const cfg = await configurar(srv);
        assert.equal(cfg.codigo, 0, cfg.tudo);
        const senha = SENHA_NA_SAIDA.exec(cfg.tudo)[1].replace(/-/g, '');
        const conf = ler(srv.conf);
        const pastaRclone = path.dirname(srv.conf);
        const naoVazou = () => {
            const tudo = rcloneComASenha(srv, senha, 'lsf', '-R', '--files-only', 'c:').stdout;
            assert.doesNotMatch(tudo, /rclone\.conf|segredos|conf\.png/, tudo);
            // Nem com outro nome: nenhum arquivo do Drive (decifrado) tem o conteúdo do rclone.conf.
            tudo.split('\n').filter(Boolean).forEach(nome => {
                const conteudo = rcloneComASenha(srv, senha, 'cat', `c:${nome}`).stdout;
                assert.equal(conteudo.includes('type = crypt'), false, nome);
            });
        };

        // 1. uploads trocada por um link para /etc/iclass/rclone: recusada; o resto copia.
        fs.rmSync(path.join(srv.dados, 'uploads'), { recursive: true, force: true });
        fs.symlinkSync(pastaRclone, path.join(srv.dados, 'uploads'));
        srv.arquivo('entregas/t1/novo.pdf', 'NOVO-TRABALHO');
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        let estado = srv.estado();
        assert.equal(estado.situacao, 'falhou');
        assert.equal(estado.etapa, 'arquivos');
        assert.match(estado.mensagem, /^Por segurança, não foi para o Google Drive: \S+\/var\/lib\/iclass\/app\/dados\/uploads\. .*"Se o servidor foi invadido"\.$/);
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/entregas/t1/novo.pdf').stdout, 'NOVO-TRABALHO', 'o que não passa por link foi copiado');
        naoVazou();
        assert.equal(ler(srv.conf), conf);
        fs.rmSync(path.join(srv.dados, 'uploads'));

        // 2. Links dentro da pasta (para a pasta e para o arquivo do rclone): o rclone pula,
        // nunca segue. E um arquivo chamado rclone.conf nunca vai.
        fs.mkdirSync(path.join(srv.dados, 'uploads'));
        fs.symlinkSync(pastaRclone, path.join(srv.dados, 'uploads/segredos'));
        fs.symlinkSync(srv.conf, path.join(srv.dados, 'uploads/conf.png'));
        srv.arquivo('uploads/rclone.conf', '[copia]\ntype = crypt\n');
        srv.arquivo('uploads/foto.png', 'FOTO');
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/uploads/foto.png').stdout, 'FOTO');
        naoVazou();

        // 3. A própria pasta de dados trocada por um link: nada dela vai.
        const dadosDeVerdade = `${srv.dados}-de-verdade`;
        fs.renameSync(srv.dados, dadosDeVerdade);
        const falsa = path.join(s.topo, 'dados-falsos');
        fs.mkdirSync(path.join(falsa, 'backups'), { recursive: true });
        fs.writeFileSync(path.join(falsa, 'backups', `automatico_dados_${carimbo(0.1)}.zip`), 'ZIP-PLANTADO');
        fs.symlinkSync(pastaRclone, path.join(falsa, 'uploads'));
        fs.symlinkSync(falsa, srv.dados);
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 1, r.tudo);
        estado = srv.estado();
        assert.match(estado.mensagem, /^Por segurança, não foi para o Google Drive: \S+\/var\/lib\/iclass\/app\/dados\. /);
        assert.doesNotMatch(rcloneComASenha(srv, senha, 'lsf', '-R', '--files-only', 'c:backups').stdout, /T\d\d-\d\d-\d\d-\d{3}Z\.zip\n.*T\d\d-\d\d-\d\d-\d{3}Z\.zip\n.*\.zip/s);
        naoVazou();
        fs.rmSync(srv.dados);
        fs.renameSync(dadosDeVerdade, srv.dados);
        // De volta ao normal: ok.
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        assert.equal(srv.estado().situacao, 'ok');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] backup-drive.sh: a versão substituída fica no Drive pelo prazo contado de quando foi substituída (não pela data do arquivo)', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        srv.guardarDias(30);
        // 3 backups recentes no Drive (a limpeza só roda com eles lá).
        [3, 2, 1].forEach(dias => srv.backup(`automatico_dados_${carimbo(dias)}.zip`, `R${dias}`, dias));
        // Uma apostila de 200 dias atrás.
        srv.arquivo('uploads/apostila.pdf', 'VERSAO-ANTIGA');
        const velho = new Date(AGORA.getTime() - 200 * 86400000);
        fs.utimesSync(path.join(srv.dados, 'uploads/apostila.pdf'), velho, velho);
        const cfg = await configurar(srv);
        assert.equal(cfg.codigo, 0, cfg.tudo);
        const senha = SENHA_NA_SAIDA.exec(cfg.tudo)[1].replace(/-/g, '');
        // Uma pasta de substituídos de 40 dias atrás (passou do prazo de 30).
        const antiga = path.join(s.topo, 'antiga.pdf');
        fs.writeFileSync(antiga, 'SUBSTITUIDA-HA-40-DIAS');
        const quando = new Date(AGORA.getTime() - 40 * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
        const subiu = rcloneComASenha(srv, senha, 'copyto', antiga, `c:substituidos/${quando}/uploads/antiga.pdf`);
        assert.equal(subiu.status, 0, subiu.stderr);
        // A apostila muda hoje: a versão de 200 dias vai para substituidos/<hoje>.
        srv.arquivo('uploads/apostila.pdf', 'VERSAO-NOVA-DE-HOJE');
        let r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        const substituidos = () => rcloneComASenha(srv, senha, 'lsf', '-R', '--files-only', 'c:substituidos').stdout.trim().split('\n').filter(Boolean);
        let lista = substituidos();
        const deHoje = lista.find(nome => nome.endsWith('/uploads/apostila.pdf'));
        assert.ok(deHoje, `a versão de antes foi guardada: ${lista.join(', ')}`);
        assert.equal(rcloneComASenha(srv, senha, 'cat', `c:substituidos/${deHoje}`).stdout, 'VERSAO-ANTIGA');
        assert.equal(lista.some(nome => nome.startsWith(`${quando}/`)), false, 'a pasta de 40 dias saiu');
        // Rodando de novo (a limpeza roda toda vez): a versão substituída hoje continua lá,
        // mesmo com o arquivo dela tendo 200 dias.
        r = s.rodar('backup-drive.sh');
        assert.equal(r.codigo, 0, r.tudo);
        lista = substituidos();
        assert.ok(lista.includes(deHoje), lista.join(', '));
        assert.equal(rcloneComASenha(srv, senha, 'cat', 'c:arquivos/uploads/apostila.pdf').stdout, 'VERSAO-NOVA-DE-HOJE');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] configurar-drive.sh: rclone.conf trocado por um link (ou com outro nome no disco) é recusado; o arquivo do outro lado não muda', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        const alvo = path.join(s.topo, 'shadow-de-mentira');
        fs.writeFileSync(alvo, 'root:SENHAS:...\n');
        fs.chmodSync(alvo, 0o640);
        fs.symlinkSync(alvo, srv.conf);
        let r = await configurar(srv);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.tudo, /rclone\.conf é um link \(atalho\) para outro lugar, e devia ser um arquivo\. Por segurança nada foi mudado nele\./);
        assert.equal(ler(alvo), 'root:SENHAS:...\n');
        assert.equal(modo(alvo), '0640');
        assert.equal(s.log().some(linha => linha.includes('tee -a')), false, 'nada acrescentado');
        // Link duro (o mesmo arquivo com dois nomes): recusado também.
        fs.rmSync(srv.conf);
        fs.linkSync(alvo, srv.conf);
        r = await configurar(srv);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.tudo, /tem outro nome no disco \(link duro\)/);
        assert.equal(ler(alvo), 'root:SENHAS:...\n');
        assert.equal(modo(alvo), '0640');
        // A pasta do rclone trocada por um link: recusada.
        fs.rmSync(srv.conf);
        const pasta = path.dirname(srv.conf);
        fs.rmSync(pasta, { recursive: true });
        const outra = path.join(s.topo, 'etc-de-mentira');
        fs.mkdirSync(outra);
        fs.chmodSync(outra, 0o755);
        fs.symlinkSync(outra, pasta);
        r = await configurar(srv);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.tudo, /rclone é um link \(atalho\) para outro lugar, e devia ser uma pasta/);
        assert.equal(modo(outra), '0755');
        assert.deepEqual(fs.readdirSync(outra), []);
    } finally {
        s.apagar();
    }
});

// Uma resposta que nunca chega: a entrada do script fica aberta (sem ela, o "read" veria o
// fim da entrada antes do sinal, e o teste mediria a falta de resposta, não a interrupção).
const SEM_FIM_DA_ENTRADA = { quando: /NUNCA-APARECE-NA-SAIDA/, responder: () => '' };

// rclone que para (sleep) num comando, com um aviso na saída de erro, para um sinal chegar
// bem no meio dele; o resto vai para o rclone de verdade (ou para <depois>). Devolve o PATH.
function rcloneQuePara(srv, { quandoArgs, depois = sim.caminhoDoRclone(), falhar = '' }) {
    const pasta = fs.mkdtempSync(path.join(srv.s.topo, 'bin-para-'));
    fs.writeFileSync(path.join(pasta, 'rclone'), [
        '#!/usr/bin/env bash',
        `if [[ " $* " == *${JSON.stringify(` ${quandoArgs} `)}* ]]; then`,
        falhar
            ? `  printf '%s\\n' ${JSON.stringify(falhar)} >&2; exit 1`
            : '  echo "RCLONE-PARADO-NO-MEIO" >&2; sleep 60; exit 1',
        'fi',
        `exec ${JSON.stringify(depois)} "$@"`,
        '',
    ].join('\n'), { mode: 0o755 });
    return `${pasta}:${srv.s.bin}:${process.env.PATH}`;
}

test('[UC-SERVIDOR-052] configurar-drive.sh interrompido (Ctrl+C, SSH que cai) antes de confirmar a senha: nada fica pela metade e dá para rodar de novo', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        for (const sinal of ['SIGINT', 'SIGHUP', 'SIGTERM']) {
            const r = await s.conversar('configurar-drive.sh', [], {
                env: srv.env,
                respostas: [
                    { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` },
                    { quando: SENHA_NA_SAIDA, sinal },
                    SEM_FIM_DA_ENTRADA,
                ],
            });
            assert.equal(r.codigo, 1, `${sinal}: ${r.tudo}`);
            assert.match(r.tudo, /Interrompido\./, sinal);
            assert.match(r.tudo, /A configuração do backup no Google Drive ficou como estava antes desta tentativa \(nada pela metade\)\./, sinal);
            // Nem a cifra de uma senha que ninguém anotou, nem a ligação pela metade.
            assert.doesNotMatch(ler(srv.conf), /iclass-cripto|iclass-drive/, sinal);
            assert.equal(modo(srv.conf), '0600');
            assert.equal(fs.existsSync(`${srv.conf}.antes`), false, `${sinal}: a cópia de antes voltou para o lugar`);
        }
        // Rodar de novo funciona (não diz "já está configurado").
        const r = await configurar(srv);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(ler(srv.conf), /^\[iclass-cripto\]$/m);
        assert.equal(fs.existsSync(`${srv.conf}.antes`), false, 'a cópia de antes sai depois que deu certo');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] configurar-drive.sh --senha-anotada interrompido depois de conferir a senha: a cifra fica e a cópia continua pausada até restaurar', { skip: PULAR }, async () => {
    const antigo = await servidor();
    try {
        antigo.backup(`automatico_dados_${carimbo(1)}.zip`, 'ZIP-DO-SERVIDOR-ANTIGO');
        const r = await configurar(antigo);
        assert.equal(r.codigo, 0, r.tudo);
        const grupos = SENHA_NA_SAIDA.exec(r.tudo)[1];
        const novo = await servidor({ drive: antigo.drive });
        try {
            const caminho = rcloneQuePara(novo, { quandoArgs: 'mkdir iclass-cripto:backups' });
            const resposta = await novo.s.conversar('configurar-drive.sh', ['--senha-anotada'], {
                env: { ...novo.env, PATH: caminho },
                respostas: [
                    { quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n${grupos}\n` },
                    { quando: /RCLONE-PARADO-NO-MEIO/, sinal: 'SIGTERM' },
                    SEM_FIM_DA_ENTRADA,
                ],
            });
            assert.equal(resposta.codigo, 1, resposta.tudo);
            assert.match(resposta.tudo, /A senha confere/);
            assert.match(resposta.tudo, /Interrompido\./);
            assert.match(resposta.tudo, /A ligação com o Google Drive e a cifra ficaram feitas\./);
            assert.match(resposta.tudo, /restaurar-do-drive\.sh --ultimo/);
            assert.doesNotMatch(resposta.tudo, /nada pela metade/);
            assert.match(ler(novo.conf), /^\[iclass-cripto\]$/m);
            assert.equal(fs.existsSync(`${novo.conf}.antes`), false);
            // A pausa já estava gravada: o IClass vazio do servidor novo não vai para o Drive.
            const pausa = path.join(novo.s.raiz, 'var/lib/iclass/backup-drive/pausado');
            assert.match(ler(pausa), /pausada até restaurar/);
            novo.backup(`automatico_dados_${carimbo(0)}.zip`, 'ZIP-VAZIO-DO-SERVIDOR-NOVO');
            const antes = todosOsArquivos(antigo.drive).length;
            const copia = novo.s.rodar('backup-drive.sh');
            assert.equal(copia.codigo, 3, copia.tudo);
            assert.match(copia.erro, /ATENÇÃO: A cópia para o Google Drive está pausada desde/);
            assert.equal(novo.estado().situacao, 'pausado');
            assert.equal(todosOsArquivos(antigo.drive).length, antes);
        } finally {
            novo.s.apagar();
        }
    } finally {
        antigo.s.apagar();
    }
});

test('[UC-SERVIDOR-054] configurar-drive.sh --religar que falha (ou é interrompido) devolve a ligação de antes, com o cliente e o token de antes', { skip: PULAR }, async () => {
    const srv = await servidor({ envDrive: false });
    const { s } = srv;
    try {
        const google = s.rcloneGoogleFalso(srv.drive);
        const r = await configurar(srv, { env: { PATH: google } });
        assert.equal(r.codigo, 0, r.tudo);
        const antes = ler(srv.conf);
        assert.match(antes, /^token = /m);
        // O Google recusa o cliente novo (ID ou chave errados): a ligação de antes volta inteira.
        const recusa = rcloneQuePara(srv, { quandoArgs: 'config_refresh_token=true', depois: google.split(':')[0] + '/rclone', falhar: 'Failed to configure token: invalid_client' });
        const falhou = await s.conversar('configurar-drive.sh', ['--religar', '--novo-cliente'], {
            env: { PATH: recusa },
            respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE_ID}\nGOC${''}SPX-ChaveDigitadaErrada789\n` }],
        });
        assert.equal(falhou.codigo, 1, falhou.tudo);
        assert.match(falhou.tudo, /A autorização do Google não terminou/);
        assert.match(falhou.tudo, /ficou como estava antes desta tentativa \(nada pela metade\)/);
        assert.equal(ler(srv.conf), antes, 'o rclone.conf é o de antes, byte a byte');
        assert.equal(modo(srv.conf), '0600');
        // Interrompido no meio da autorização (a pessoa desistiu com Ctrl+C): idem.
        const lento = rcloneQuePara(srv, { quandoArgs: 'config_refresh_token=true', depois: google.split(':')[0] + '/rclone' });
        const parou = await s.conversar('configurar-drive.sh', ['--religar'], {
            env: { PATH: lento },
            respostas: [{ quando: /RCLONE-PARADO-NO-MEIO/, sinal: 'SIGINT' }, SEM_FIM_DA_ENTRADA],
        });
        assert.equal(parou.codigo, 1, parou.tudo);
        assert.match(parou.tudo, /Interrompido\./);
        assert.equal(ler(srv.conf), antes);
        assert.equal(fs.existsSync(`${srv.conf}.antes`), false);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-052] configurar-drive.sh --senha-anotada com o Drive vazio (outra conta Google ou outro cliente OAuth) recusa, sem deixar pausa; uma configuração por vez', { skip: PULAR }, async () => {
    const srv = await servidor();
    const { s } = srv;
    try {
        srv.backup(`automatico_dados_${carimbo(0.1)}.zip`, 'ZIP-DO-SERVIDOR-NOVO');
        const pausado = path.join(s.raiz, 'var/lib/iclass/backup-drive/pausado');
        // Uma pasta IClass-backup vazia não tem o que restaurar: a pausa ficaria esperando uma
        // restauração que nunca vem, e nenhum backup deste servidor iria para o Drive.
        const vazio = await s.conversar('configurar-drive.sh', ['--senha-anotada'], {
            env: srv.env,
            respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\nAAAAA-BBBBB-CCCCC-DDDDD-EEEEE-FFFFF\n` }],
        });
        assert.equal(vazio.codigo, 1, vazio.tudo);
        assert.match(vazio.tudo, /Não achei backups do IClass nesta conta Google: a pasta IClass-backup está vazia\..*mesmo cliente OAuth.*Se o Google esconder os backups.*sudo \/opt\/iclass\/scripts\/configurar-drive\.sh/s);
        assert.match(vazio.tudo, /ficou como estava antes desta tentativa \(nada pela metade\)/);
        assert.doesNotMatch(ler(srv.conf), /iclass-cripto|iclass-drive/);
        assert.equal(fs.existsSync(pausado), false, 'nenhuma pausa sobrou');
        // Uma pausa que já estava lá (de um --senha-anotada que deu certo antes) não sai.
        fs.writeFileSync(pausado, 'pausada de antes\n');
        const deNovo = await s.conversar('configurar-drive.sh', ['--senha-anotada'], {
            env: srv.env,
            respostas: [{ quando: /(?:)/, responder: () => `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\nAAAAA-BBBBB-CCCCC-DDDDD-EEEEE-FFFFF\n` }],
        });
        assert.equal(deNovo.codigo, 1, deNovo.tudo);
        assert.ok(fs.lstatSync(pausado).isFile(), 'a pausa de antes continua');
        fs.rmSync(pausado);
        // Outra instalação, atualização ou restauração rodando: nada muda, nada é perguntado.
        s.limparLog();
        const travado = s.rodarComTrava('configurar-drive.sh', [], { env: srv.env, input: `${CLIENTE_ID}\n${CLIENTE_SEGREDO}\n` });
        assert.equal(travado.codigo, 1, travado.tudo);
        assert.match(travado.erro, /Já há uma instalação, atualização ou restauração do IClass rodando neste servidor/);
        assert.equal(s.log().some(linha => /^rclone |rclone config|iclass-gravar/.test(linha)), false, s.log().join('\n'));
        assert.equal(fs.existsSync(`${srv.conf}.antes`), false);
        // Sem a trava, a primeira vez liga e copia.
        const ok = await configurar(srv);
        assert.equal(ok.codigo, 0, ok.tudo);
        assert.equal(srv.estado().situacao, 'ok');
    } finally {
        s.apagar();
    }
});
