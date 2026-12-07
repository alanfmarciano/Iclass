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
        /`sudo cat \/var\/lib\/iclass\/backup-drive\/\.trava` mostra um número e a palavra `horario`/,
        /`sudo \/opt\/iclass\/scripts\/backup-drive\.sh --destravar` diz `A trava da cópia para o Google Drive está livre`/,
        // O --destravar contra uma cópia do horário de verdade (o /proc no espaço da unidade),
        // sem parar nada.
        /`sudo systemctl start --no-block iclass-backup-drive\.service`.*`sudo \/opt\/iclass\/scripts\/backup-drive\.sh --destravar`.*Responda `nao` \(Enter\): ele diz `Cancelado\. Nada foi parado\.`/,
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
        // A linha do gpg inteira, pronta para copiar (nada de montar o comando juntando partes).
        /`--cifrar`.*`gpg --pinentry-mode loopback --no-symkey-cache --output \/dev\/null --decrypt ~\/iclass-fora-da-nuvem\.tgz\.gpg`.*`decryption failed: Bad session key`/,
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

test('[UC-SERVIDOR-057] a cópia presa no guia e no LEIAME: o item 4 de "Se o servidor cair" com o --destravar, os códigos de saída e a tela Sistema só na parte N10', () => {
    const guia = ler('docs/SERVIDOR.md');
    const item4 = /\n4\. \*\*A cópia para o Drive falhou\*\*([^]*?)\n5\. \*\*/.exec(guia)[1];
    assert.match(item4, /"A cópia para o Google Drive não rodou: outra cópia começou em \.\.\. e não terminou".*`"etapa": "trava"`/);
    assert.match(item4, /ainda está copiando no terminal, deixe terminar/);
    assert.match(item4, /```bash\n {5}sudo \/opt\/iclass\/scripts\/backup-drive\.sh --destravar\n {5}```/);
    assert.match(item4, /digitar `PARAR`/);
    assert.doesNotMatch(guia, /pkill/);
    // O --destravar existe no script, com a confirmação que o guia diz.
    const script = ler('scripts/servidor/backup-drive.sh');
    assert.match(script, /--destravar\) DESTRAVAR=1/);
    assert.match(script, /digite PARAR e Enter/);

    const leiame = ler('scripts/servidor/LEIAME.md');
    // A tela Sistema ainda não lê o estado.json (parte N10): nada de prometer que já mostra.
    assert.doesNotMatch(leiame, /a tela Sistema mostra/i);
    assert.match(leiame.slice(leiame.indexOf('## As travas')), /a tela Sistema vai mostrar o `estado\.json` na parte N10/);
    assert.doesNotMatch(script, /tela Sistema do\s+# IClass lê/);
    // Os códigos de saída do backup-drive.sh com a trava ocupada (0) e presa (1).
    const codigos = /Códigos de saída do `backup-drive\.sh`: ([^\n]*)/.exec(leiame)[1];
    // Fora da lista dos campos do estado.json (num parágrafo dele, depois dela).
    assert.match(leiame, /\n- Horários em UTC \(ISO 8601\)\.\n\nCódigos de saída do `backup-drive\.sh`: /);
    assert.ok(script.includes("iclass_dizer 'Cancelado. Nada foi parado.'"), 'a resposta que a lista de conferência espera');
    assert.match(codigos, /^0 copiou .*outra cópia está rodando dentro do prazo.*; 1 a cópia falhou \(ou outra cópia está presa, etapa `trava`/);
    assert.match(codigos, /--destravar/);
});
