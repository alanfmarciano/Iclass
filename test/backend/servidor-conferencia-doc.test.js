// A lista de conferência do dia da instalação (fase 4, trilha N, N8a ajuste 4): o que só se
// confere num servidor de verdade (systemd, o timer da cópia para o Drive, logrotate, Caddy com
// o certificado, firewall, SSH, travas) fica no fim do docs/SERVIDOR.md, em grupos, cada item
// com o comando e o resultado esperado. Este teste confere que a lista existe, tem os comandos
// de cada grupo e bate com os scripts e as unidades (nomes, caminhos, horários, tempos), e que
// o LEIAME e os casos de uso apontam para ela pelo nome certo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sim = require('./fixtures/servidorSimulacao.js');

// Sem o \r do Windows (core.autocrlf): os padrões abaixo contam com \n.
const ler = relativo => fs.readFileSync(path.join(sim.RAIZ_REPO, relativo), 'utf8').replace(/\r\n/g, '\n');
const TITULO = 'Lista de conferência do dia da instalação';

function lista() {
    const doc = ler('docs/SERVIDOR.md');
    const inicio = doc.indexOf(`\n## ${TITULO}\n`);
    assert.ok(inicio >= 0, `docs/SERVIDOR.md tem a seção "## ${TITULO}"`);
    const resto = doc.slice(inicio + 1);
    const fim = resto.slice(3).search(/\n## /);
    const secao = fim < 0 ? resto : resto.slice(0, fim + 3);
    const grupos = {};
    let atual = null;
    secao.split('\n').forEach(linha => {
        if (linha.startsWith('### ')) { atual = linha.slice(4); grupos[atual] = []; return; }
        if (atual && linha.startsWith('- [ ] ')) grupos[atual].push(linha.slice(6));
    });
    return { secao, grupos };
}

test('[UC-SERVIDOR-059] docs/SERVIDOR.md: a lista de conferência do dia da instalação tem os grupos, e cada item um comando e o resultado esperado', () => {
    const { secao, grupos } = lista();
    assert.deepEqual(Object.keys(grupos), [
        'O IClass e o systemd',
        'A cópia para o Google Drive (o timer)',
        'Os registros (logrotate)',
        'O Caddy e o certificado',
        'O firewall e o SSH',
        'Pastas, arquivos e travas',
        'Backup e restauração',
    ]);
    Object.entries(grupos).forEach(([grupo, itens]) => {
        assert.ok(itens.length >= 2, `${grupo}: pelo menos dois itens`);
        // Cada item diz o que rodar (um comando entre crases) ou o que fazer na tela.
        itens.forEach(item => assert.match(item, /`[^`]+`|tela Sistema|ensaio completo/, `${grupo}: ${item}`));
    });
    assert.match(secao, /servidor de verdade/);
    const tudo = Object.values(grupos).flat().join('\n');
    // O que o pedido do ajuste lista, com o resultado esperado de cada um.
    [
        /`systemctl is-enabled iclass caddy iclass-backup-drive\.timer` mostra `enabled` três vezes/,
        /`sudo systemd-analyze verify \/etc\/systemd\/system\/iclass\.service \/etc\/systemd\/system\/iclass-backup-drive\.service \/etc\/systemd\/system\/iclass-backup-drive\.timer` não mostra nenhuma linha/,
        /`sudo systemd-analyze security iclass` mostra nota boa/,
        /`sudo systemctl kill -s KILL iclass`.*`active \(running\)` de novo/,
        /`sudo reboot`/,
        /`systemctl list-timers iclass-backup-drive\.timer` mostra o próximo horário da cópia \(04:30 ou 16:30\)/,
        /`sudo systemctl start iclass-backup-drive\.service`.*`Result=success`/,
        /`sudo ls -l \/var\/lib\/iclass\/backup-drive\/\.trava` mostra `-rw-------` e o dono `iclass-backup`/,
        /`sudo journalctl -u iclass-backup-drive\.service --since yesterday \| grep -c 'Cópia feita'`/,
        /`sudo logrotate -d \/etc\/logrotate\.d\/iclass` termina sem `error`/,
        /`sudo logrotate -f \/etc\/logrotate\.d\/iclass`.*`\.log\.1`/,
        /`sudo caddy validate --config \/etc\/caddy\/Caddyfile --adapter caddyfile` termina com `Valid configuration`/,
        /`sudo journalctl -u caddy \| grep -c 'certificate obtained successfully'`/,
        /`curl -s http:\/\/127\.0\.0\.1:2019\/config\/` não responde/,
        /`sudo ufw status`/,
        /`ssh -o PubkeyAuthentication=no root@203\.0\.113\.10` responde `Permission denied \(publickey\)`/,
        /`sudo ls -l \/run\/iclass-admin` mostra a trava `atualizar\.lock` como `-rw------- root root`/,
        /`sudo \/opt\/iclass\/scripts\/restaurar-do-drive\.sh --so-conferir` passa/,
        /`--cifrar`.*`--output \/dev\/null --decrypt ~\/iclass-fora-da-nuvem\.tgz\.gpg`/,
    ].forEach(padrao => assert.match(tudo, padrao));
});

test('[UC-SERVIDOR-059] a lista bate com os scripts e as unidades: nomes, caminhos, horários e tempos', () => {
    const { grupos } = lista();
    const tudo = Object.values(grupos).flat().join('\n');
    // As três unidades da lista existem e são as que o instalar.sh põe no systemd.
    ['iclass.service', 'iclass-backup-drive.service', 'iclass-backup-drive.timer'].forEach(unidade => {
        assert.ok(fs.existsSync(path.join(sim.PASTA_SCRIPTS, unidade)), unidade);
    });
    assert.match(ler('scripts/servidor/comum.sh'), /SYSTEMD_DIR=\$RAIZ\/etc\/systemd\/system/);
    // O timer roda nos horários que a lista diz.
    const timer = ler('scripts/servidor/iclass-backup-drive.timer');
    assert.match(timer, /^OnCalendar=\*-\*-\* 04:30:00$/m);
    assert.match(timer, /^OnCalendar=\*-\*-\* 16:30:00$/m);
    // "Volta sozinho em uns 15 segundos": Restart=on-failure (o KILL conta como falha) e
    // RestartSec abaixo disso.
    const servico = ler('scripts/servidor/iclass.service');
    assert.match(servico, /^Restart=on-failure$/m);
    assert.ok(Number(/^RestartSec=(\d+)$/m.exec(servico)[1]) < 15);
    // A cópia que trava por mais de 8 horas é dada como presa; a unidade a para antes disso.
    const copia = ler('scripts/servidor/iclass-backup-drive.service');
    assert.match(copia, /^Type=oneshot$/m, 'o systemctl start espera a cópia terminar');
    const horasDaUnidade = Number(/^TimeoutStartSec=(\d+)h$/m.exec(copia)[1]);
    const horasDaTrava = Number(/^readonly TRAVA_LIMITE_HORAS=(\d+)$/m.exec(ler('scripts/servidor/backup-drive.sh'))[1]);
    assert.ok(horasDaUnidade < horasDaTrava, `${horasDaUnidade}h < ${horasDaTrava}h`);
    // O que a lista procura no journal é o que o backup-drive.sh escreve.
    assert.match(ler('scripts/servidor/backup-drive.sh'), /MENSAGEM="Cópia feita: \$NO_DRIVE backup\(s\) no Google Drive\."/);
    assert.match(ler('scripts/servidor/backup-drive.sh'), /^TRAVA=\$DRIVE_DIR\/\.trava$/m);
    // A trava e o logrotate nos caminhos da lista.
    assert.match(ler('scripts/servidor/comum.sh'), /TRAVA_DIR=\$RAIZ\/run\/iclass-admin\n\s+TRAVA_ATUALIZACAO=\$TRAVA_DIR\/atualizar\.lock/);
    assert.match(ler('scripts/servidor/comum.sh'), /LOGROTATE_DIR=\$RAIZ\/etc\/logrotate\.d/);
    assert.match(ler('scripts/servidor/instalar.sh'), /iclass_gravar_se_mudou "\$LOGROTATE_DIR\/iclass" 0644/);
    assert.match(ler('scripts/servidor/instalar.sh'), /\/var\/log\/iclass\/\*\.log \{\n\tmonthly\n\trotate 12\n/);
    assert.match(tudo, /todo mês e ficam 12 meses/);
});

test('[UC-SERVIDOR-059] o LEIAME dos scripts e os casos de uso apontam para a lista pelo nome dela', () => {
    const leiame = ler('scripts/servidor/LEIAME.md');
    assert.ok(leiame.includes(`("${TITULO}")`), 'LEIAME.md, "O que só se confere num servidor de verdade"');
    ['systemd-analyze verify', 'list-timers', 'logrotate -d', 'caddy validate', 'atualizar.lock'].forEach(texto => {
        assert.ok(leiame.slice(leiame.indexOf('## O que só se confere num servidor de verdade')).includes(texto), texto);
    });
    assert.ok(ler('docs/qualidade/casos-de-uso/servidor.md').includes(`"${TITULO}" do \`docs/SERVIDOR.md\``));
    // O nome antigo da lista não sobrou em lugar nenhum.
    ['docs/SERVIDOR.md', 'scripts/servidor/LEIAME.md', 'docs/qualidade/casos-de-uso/servidor.md'].forEach(arquivo => {
        assert.equal(ler(arquivo).includes('Conferência depois de instalar'), false, arquivo);
    });
});
