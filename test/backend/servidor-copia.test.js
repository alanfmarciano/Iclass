// copia-fora-da-nuvem.sh do servidor alugado (fase 4, trilha N, N8a): a cópia do mês para o
// pendrive. A pasta de dados é do IClass, que fica na internet: um nome de arquivo plantado lá
// nunca vira opção de comando (antes, o docs/SERVIDOR.md mandava rodar
// "sudo tar ... backups/$(sudo ls -t ... | grep -m1 .zip)", e um arquivo chamado
// "a --checkpoint-action=exec=... .zip" rodava o que quisesse como root), um backup "do futuro"
// ou um link no lugar de um backup não viram "o mais recente", e o backup escolhido é
// conferido (.sha256 e backup-cli verificar) antes de entrar na cópia. Quem lê a pasta de
// dados é o usuário iclass; quem grava a cópia é quem rodou o sudo. Na simulação (node falso
// do pacote), com o tar de verdade.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sim = require('./fixtures/servidorSimulacao.js');

const NO_WINDOWS = process.platform === 'win32' ? 'scripts bash do servidor Linux: não rodam no Windows' : false;
const ler = arquivo => fs.readFileSync(arquivo, 'utf8');

async function servidorComBackups() {
    assert.ok(sim.unzipDisponivel(), 'falta o unzip neste computador (apt install unzip)');
    const s = sim.criarSimulacao();
    const zip = await sim.criarPacote(path.join(s.topo, 'pacotes'), '3.2.0');
    const r = s.rodar('instalar.sh', ['--pacote', zip, '--dominio', 'iclass.escola.com.br', '--email', 'alan@escola.com.br']);
    assert.equal(r.codigo, 0, r.tudo);
    const dados = path.join(s.raiz, 'var/lib/iclass/app/dados');
    const backups = path.join(dados, 'backups');
    fs.mkdirSync(backups, { recursive: true });
    const backup = (nome, conteudo = `zip ${nome}\n`, { soma = true, somaErrada = false } = {}) => {
        fs.writeFileSync(path.join(backups, nome), conteudo);
        if (soma) fs.writeFileSync(path.join(backups, `${nome}.sha256`), `${somaErrada ? '0'.repeat(64) : sim.sha256(Buffer.from(conteudo))}  ${nome}\n`);
    };
    fs.mkdirSync(path.join(dados, 'uploads/turma'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'uploads/turma/foto.png'), 'foto\n');
    fs.mkdirSync(path.join(dados, 'entregas/tarefa-1/entrega-1'), { recursive: true });
    fs.writeFileSync(path.join(dados, 'entregas/tarefa-1/entrega-1/trabalho.pdf'), 'trabalho do aluno\n');
    const saida = path.join(s.topo, 'saida');
    fs.mkdirSync(saida);
    s.limparLog();
    return {
        s,
        dados,
        backups,
        backup,
        saida,
        destino: path.join(saida, 'iclass-fora-da-nuvem.tgz'),
        copiar(args = [], opcoes = {}) { return s.rodar('copia-fora-da-nuvem.sh', args, opcoes); },
        conteudo(arquivo) {
            const r = spawnSync('tar', ['-tzf', arquivo], { encoding: 'utf8' });
            assert.equal(r.status, 0, r.stderr);
            return r.stdout.split('\n').filter(Boolean).map(nome => nome.replace(/\/$/, '')).sort();
        },
    };
}

test('[UC-SERVIDOR-055] copia-fora-da-nuvem.sh: o backup mais recente pelo nome, conferido, com uploads e entregas; nome plantado nunca vira opção do tar', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackups();
    const { s } = srv;
    try {
        srv.backup('automatico_dados_2026-12-01T03-00-00-000Z.zip');
        srv.backup('automatico_dados_2026-12-05T03-00-00-000Z.zip');
        // O que alguém que invadiu o IClass plantaria na pasta dos backups:
        // 1. o nome que, sem aspas no comando antigo, virava opções do tar (rodava "touch" aqui);
        const injecao = 'a --checkpoint=1 --checkpoint-action=exec=touch${IFS}PWNED;echo.zip';
        fs.writeFileSync(path.join(srv.backups, injecao), 'zip falso\n');
        fs.utimesSync(path.join(srv.backups, injecao), new Date('2030-01-01'), new Date('2030-01-01'));
        // 2. um backup "do futuro", que viraria o mais novo;
        srv.backup('manual_dados_2099-01-01T00-00-00-000Z.zip', 'lixo do invasor\n');
        // 3. um link com nome de backup novo, para um arquivo de fora.
        const fora = path.join(s.topo, 'segredo-de-fora.txt');
        fs.writeFileSync(fora, 'NAO-PODE-IR\n');
        fs.symlinkSync(fora, path.join(srv.backups, 'automatico_dados_2026-12-06T03-00-00-000Z.zip'));

        const r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, /Backup escolhido: automatico_dados_2026-12-05T03-00-00-000Z\.zip \(05\/12\/2026 03:00 UTC\)\./);
        assert.match(r.saida, /Soma SHA-256: confere\./);
        // Sem o --cifrar, o aviso claro no começo e no fim (N8a ajuste 4; a cifra é o UC-SERVIDOR-056).
        assert.match(r.saida, /ATENÇÃO: esta cópia NÃO é cifrada/);
        assert.match(r.tudo, /3 arquivo\(s\) da pasta dos backups não são backups do IClass/);
        [srv.dados, srv.backups, s.topo, s.raiz, '/'].forEach(pasta => assert.equal(fs.existsSync(path.join(pasta, 'PWNED')), false, `o nome plantado nunca roda nada (${pasta})`));
        assert.deepEqual(srv.conteudo(srv.destino), [
            'backups/automatico_dados_2026-12-05T03-00-00-000Z.zip',
            'backups/automatico_dados_2026-12-05T03-00-00-000Z.zip.sha256',
            'entregas', 'entregas/tarefa-1', 'entregas/tarefa-1/entrega-1', 'entregas/tarefa-1/entrega-1/trabalho.pdf',
            'uploads', 'uploads/turma', 'uploads/turma/foto.png',
        ]);
        assert.equal((fs.statSync(srv.destino).mode & 0o777).toString(8), '600');
        assert.deepEqual(fs.readdirSync(srv.saida), ['iclass-fora-da-nuvem.tgz'], 'nenhum provisório sobrou');
        const log = s.log();
        // Conferido pela backup-cli da versão instalada, como o usuário iclass, sem TEST_MODE.
        assert.ok(log.includes(`node[3.2.0] ${path.join(s.raiz, 'opt/iclass/programa/3.2.0/backend/scripts/backup-cli.js')} verificar ${path.join(srv.backups, 'automatico_dados_2026-12-05T03-00-00-000Z.zip')} | dados=${srv.dados} test_mode=ausente`), log.join('\n'));
        // O tar roda como o iclass, com os nomes depois de "--", sem seguir link nem sair do disco.
        const tar = log.find(linha => linha.startsWith('runuser -u iclass -- tar '));
        assert.ok(tar, log.join('\n'));
        assert.match(tar, / --one-file-system --directory=\S+ -- backups\/automatico_dados_2026-12-05T03-00-00-000Z\.zip backups\/automatico_dados_2026-12-05T03-00-00-000Z\.zip\.sha256 uploads entregas$/);
        assert.doesNotMatch(tar, / (-h|--dereference) /);
        // E a cópia é gravada por quem rodou o sudo (aqui, o root), num provisório ao lado do
        // destino que só toma o lugar dele depois de conferido (N8a ajuste 4, UC-SERVIDOR-056).
        assert.ok(log.some(linha => linha.startsWith('runuser -u root -- bash -c ') && linha.startsWith(`iclass-copia ${srv.destino}.`, linha.lastIndexOf('iclass-copia '))), log.join('\n'));
        assert.ok(log.some(linha => linha.startsWith('runuser -u root -- mv -f -T -- ') && linha.endsWith(` ${srv.destino}`)), log.join('\n'));
        assert.ok(fs.existsSync(path.join(s.raiz, 'run/iclass-admin/atualizar.lock')), 'uma por vez (a trava do atualizar)');
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-055] copia-fora-da-nuvem.sh: soma que não confere ou backup recusado pelo IClass não gera cópia; --arquivo só aceita nome de backup', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackups();
    const { s } = srv;
    try {
        // Sem backup nenhum: diz o que fazer.
        let r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /Não há nenhum backup do IClass em \S+backups\. Faça um na tela Sistema/);

        srv.backup('automatico_dados_2026-12-04T03-00-00-000Z.zip');
        srv.backup('automatico_dados_2026-12-05T03-00-00-000Z.zip', 'zip trocado\n', { somaErrada: true });
        r = srv.copiar(['--destino', srv.destino]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.erro, /O backup automatico_dados_2026-12-05T03-00-00-000Z\.zip não confere com a soma SHA-256 gravada junto/);
        assert.deepEqual(fs.readdirSync(srv.saida), [], 'nada foi gravado');

        // Outro backup, escolhido pelo nome.
        r = srv.copiar(['--arquivo', 'automatico_dados_2026-12-04T03-00-00-000Z.zip', '--destino', srv.destino]);
        assert.equal(r.codigo, 0, r.tudo);
        assert.ok(srv.conteudo(srv.destino).includes('backups/automatico_dados_2026-12-04T03-00-00-000Z.zip'));
        fs.rmSync(srv.destino);

        // --arquivo com um nome que não é de backup (ou que viraria opção): recusado.
        for (const nome of ['--checkpoint=1.zip', 'a b_2026-12-04T03-00-00-000Z.zip', '../../etc/shadow', 'automatico_dados_2026-12-09T03-00-00-000Z.zip']) {
            r = srv.copiar(['--arquivo', nome, '--destino', srv.destino]);
            assert.notEqual(r.codigo, 0, `${nome}: ${r.tudo}`);
            assert.deepEqual(fs.readdirSync(srv.saida), [], nome);
        }

        // Backup que a conferência do IClass recusa (o node falso falha no "verificar").
        fs.writeFileSync(path.join(s.raiz, 'opt/iclass/programa/3.2.0/node/node'), [
            '#!/usr/bin/env bash',
            'printf \'node[3.2.0] %s\\n\' "$*" >> "${ICLASS_SIM_LOG:-/dev/null}"',
            '[[ ${1:-} == --version ]] && { echo v22.23.5; exit 0; }',
            '[[ ${2:-} == verificar ]] && { echo "Backup danificado: o banco não abre." >&2; exit 1; }',
            'exit 0',
            '',
        ].join('\n'), { mode: 0o755 });
        r = srv.copiar(['--arquivo', 'automatico_dados_2026-12-04T03-00-00-000Z.zip', '--destino', srv.destino]);
        assert.equal(r.codigo, 1, r.tudo);
        assert.match(r.tudo, /Backup danificado/);
        assert.match(r.erro, /A conferência do IClass recusou o backup automatico_dados_2026-12-04T03-00-00-000Z\.zip/);
        assert.deepEqual(fs.readdirSync(srv.saida), []);
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-055] copia-fora-da-nuvem.sh: sem --destino, grava na pasta de quem rodou o sudo, como ele', { skip: NO_WINDOWS }, async () => {
    const srv = await servidorComBackups();
    const { s } = srv;
    try {
        srv.backup('automatico_dados_2026-12-05T03-00-00-000Z.zip');
        fs.appendFileSync(path.join(s.estado, 'passwd'), 'alan:x:1000:1000:Alan:/home/alan:/bin/bash\n');
        const casa = path.join(s.raiz, 'home/alan');
        fs.mkdirSync(casa, { recursive: true });
        const r = srv.copiar([], { env: { SUDO_USER: 'alan' } });
        assert.equal(r.codigo, 0, r.tudo);
        assert.match(r.saida, new RegExp(`Cópia gravada em ${path.join(casa, 'iclass-fora-da-nuvem.tgz').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')} \\(`));
        assert.ok(s.log().some(linha => linha.startsWith('runuser -u alan -- bash -c ')), s.log().join('\n'));
        assert.ok(fs.existsSync(path.join(casa, 'iclass-fora-da-nuvem.tgz')));
    } finally {
        s.apagar();
    }
});

test('[UC-SERVIDOR-055] docs/SERVIDOR.md: a cópia do mês é pelo script, sem tar do root com nome vindo da pasta de dados', { skip: NO_WINDOWS }, () => {
    const doc = ler(path.join(sim.RAIZ_REPO, 'docs/SERVIDOR.md'));
    const secao = /## Cópia fora da nuvem: todo mês\n([^]*?)\n## /.exec(doc)[1];
    assert.match(secao, /sudo \/opt\/iclass\/scripts\/copia-fora-da-nuvem\.sh/);
    assert.doesNotMatch(secao, /sudo tar|\$\(sudo ls/);
    // Nenhum comando do guia monta um nome da pasta de dados com $(...) para um comando do root.
    assert.doesNotMatch(doc, /sudo [^\n]*\$\(sudo ls/);
});
