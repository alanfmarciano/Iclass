# IClass num servidor alugado: cópia do pendrive, travas, nomes de fora e conferência do dia da instalação

Fase 4, trilha N, N8a ajuste 4 (e a rodada de revisão dele). Continua os casos dos scripts do servidor de `servidor.md` (050 a 055), com o mesmo jeito de testar: cada script roda de verdade, com o bash, em modo de simulação (comandos falsos anotam o que fariam), e o que é de verdade (o `tar`, o `gpg`, o `rclone`, o `flock`, e o `runuser` num teste à parte) está dito em cada caso. O que só se confere num servidor de verdade fica na lista do `docs/SERVIDOR.md` (059).

## UC-SERVIDOR-056 — Cópia do pendrive que nunca troca a boa por uma cortada, e cifrada com a senha da pessoa

- Estado: automatizado
- Atores: quem administra o servidor (todo mês, `docs/SERVIDOR.md`, "Cópia fora da nuvem")
- Testes: `servidor-copia-segura.test.js` e `servidor-copia.test.js`

### Dado
O IClass instalado, com um backup em `/var/lib/iclass/app/dados/backups`, arquivos enviados e trabalhos dos alunos, e a cópia do mês passado ainda na pasta de quem roda.

### Quando
`sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh --cifrar` (o que o guia manda), ou sem o `--cifrar`.

### Então — servidor e persistência
- A cópia nova é montada num arquivo provisório ao lado do destino (do dono do destino, 0600) e só toma o lugar dele depois que o `tar`, o `gpg` e a gravação terminam bem e a cópia abre de novo na conferência ("== Conferindo a cópia", com o backup escolhido dentro).
- `tar` que falha no meio (erro de leitura no disco), cópia que não abre, ou Ctrl+C: o provisório some, a cópia de antes fica byte a byte como estava (ou nada fica, se não havia), e a mensagem diz isso (código 1).
- `tar` que termina com 1 (um arquivo mudou enquanto era lido): a cópia vale, com um aviso.
- Ctrl+C bem na hora da troca (o `mv -T` já pôs a cópia nova no lugar) ou depois dela, nas mensagens do fim (Ctrl+C, `TERM` ou a conexão que cai): fica sem efeito; o script termina normal ("== Pronto", código 0), com a cópia nova no lugar, e nunca diz "Nada foi trocado".
- Com `--cifrar`: pede a senha do pendrive duas vezes, sem eco (pelo menos 12 caracteres); grava `iclass-fora-da-nuvem.tgz.gpg` (0600), que não é um `.tgz` aberto e não tem nada legível; o `gpg` de verdade abre com a senha e recusa outra.
- Sem `--cifrar`: grava o `.tgz` e avisa no começo ("esta cópia NÃO vai ser cifrada") e no fim ("ATENÇÃO: esta cópia NÃO é cifrada", com o comando da cifrada).
- O `docs/SERVIDOR.md` manda usar o `--cifrar`, com `.tgz.gpg` no `scp` e no `rm`, ensina a abrir com o `gpg` (a senha pedida pelo próprio `gpg`, sem guardar) e põe a senha do pendrive na tabela do que guardar fora do Drive.

### Segurança e bordas
- A senha nunca vai na linha de comando de nenhum processo (o registro dos comandos falsos anota a de cada um, inclusive do `runuser` e do `gpg`), nem na saída: vai ao `gpg` por um cano (`--passphrase-fd 3`).
- O `gpg` roda como quem rodou o `sudo`, numa pasta provisória que some no fim, sem `gpg-agent` dela rodando depois.
- Senha curta ou as duas diferentes: nada é gravado (código 1).
- `--destino` numa pasta em que outro usuário escreve (0777 sem o *sticky*, 0770 do grupo, dono que não é quem rodou o `sudo` nem o root) ou debaixo de uma assim: recusado ("não serve para a cópia", código 1), nada gravado. Lá, outro usuário trocaria o provisório por um link, e a cópia (gravada por quem rodou o `sudo`) iria parar em outro arquivo. Com o *sticky* (como o `/tmp`) serve. Um link no caminho vira o caminho de verdade, que é o conferido; pasta que não existe: código 1.
- Sem `--destino`, com a pasta da própria pessoa gravável pelo grupo (0775): recusado com a mensagem que manda tirar a escrita do grupo (`sudo chmod go-w <pasta>`) ou usar outra pasta com `--destino`, nunca "rode sem o --destino"; com 0750, grava.

## UC-SERVIDOR-057 — Travas 0600, que não vazam para os passos de outro usuário, e cópia do Drive presa que vira erro e se destrava

- Estado: automatizado
- Atores: o root (instalar, atualizar, restaurar, configurar o Drive, cópia do pendrive) e o timer da cópia para o Drive
- Testes: `servidor-travas.test.js`

### Dado
Um servidor simulado com o IClass instalado, e (num teste à parte) o `runuser` de verdade com o `nobody` no papel do `iclass`.

### Quando
Os scripts rodam com o root na umask 022; uma trava que sobrou de uma versão antiga está 0644; a cópia para o Drive encontra a trava dela ocupada (há 1 hora, há 9 horas, rodada à mão há 9 ou 49 horas, vazia, estragada ou com a hora no futuro) ou trocada por um link; quem administra roda `backup-drive.sh --destravar`.

### Então — servidor e persistência
- `/run/iclass-admin/atualizar.lock` nasce 0600 e volta a 0600 quando estava com outro modo.
- Nenhum comando rodado como outro usuário (`iclass`, `iclass-backup`, quem rodou o `sudo`) recebe o descritor 9 (a trava) aberto: no instalar, no atualizar (também na volta automática), no configurar-drive com a primeira cópia, no restaurar e na cópia do pendrive. O descritor 8 (a trava do Drive) só vai para o rclone da cópia.
- Com o `runuser` de verdade, o passo como outro usuário nasce sem o 9; um processo do `nobody` que recebesse o 9 por engano não consegue reabrir a trava 0600 do root pelo `/proc/<pid>/fd/9`.
- A trava do Drive (`/var/lib/iclass/backup-drive/.trava`) fica 0600 e guarda a hora em que a cópia começou e de onde veio (`mao` no terminal; `horario` na unidade do systemd, com o `INVOCATION_ID`). Ocupada há menos de 8 horas: a cópia nova diz desde quando e não faz nada (código 0, o `estado.json` não muda).
- Ocupada há mais de 8 horas: código 1, `estado.json` com `situacao: falhou`, `etapa: trava` e a mensagem com a data em que a cópia presa começou e o `--destravar` (nunca o `pkill -u iclass-backup`); a hora de quem está com a trava não muda. Solta, a próxima cópia roda normal.
- Rodada à mão (o primeiro envio grande): 48 horas de prazo. Com 9 horas, a cópia do horário diz "rodada à mão, já está rodando" e não muda o estado; com 49, falha com a mensagem que manda deixar terminar se ela ainda está copiando no terminal, e só senão usar o `--destravar`.
- Ocupada sem uma hora que sirva (vazia, estragada, com zero na frente ou no futuro): a hora de agora fica anotada na trava (`desconhecida`), a cópia diz que conta a partir de agora e não muda o estado; com ela, as mensagens dizem "vista rodando desde" (nunca "começou em"); 8 horas depois, vira falha como as outras (nunca silêncio para sempre).
- Corrida: a trava ainda tem a hora da cópia de ontem (que terminou bem), e outra cópia acabou de pegar a trava e ainda vai gravar a hora dela (ou o `--destravar` pegou a trava por um instante): a cópia que chega olha de novo antes de concluir; diz que a outra já está rodando (ou pega a trava e copia), código 0, sem "presa", sem `desconhecida` e sem mudar o `estado.json`.
- `--destravar`: sem trava, ou com ela livre, diz que não há nada a fazer (código 0). Com a cópia presa, mostra quem segura a trava (PID, tempo, comando; para a rodada à mão, o aviso de deixar terminar), pede `PARAR` (outra resposta: "Cancelado. Nada foi parado.", código 1, nada parado), para a unidade (`systemctl stop`) e manda `TERM` só aos processos com a trava aberta; outro processo do mesmo usuário continua. Quem ignora o `TERM` leva `KILL` depois de 10 segundos (`--sim`, sem perguntar). A trava solta e a cópia seguinte roda normal.

### Segurança e bordas
- Trava do Drive trocada por um link: recusada (código 1, etapa `trava`), sem escrever nada do outro lado.
- `--destravar` e `--retomar` juntos: uso errado (código 2).

## UC-SERVIDOR-058 — Nomes de backup filtrados antes de aparecer, e a senha da cifra fora da linha de comando no procedimento de emergência

- Estado: automatizado
- Atores: quem administra o servidor; quem invadiu o IClass ou tem a senha da cifra (planta nomes)
- Testes: `servidor-nomes-e-senha.test.js` e `servidor-restaurar.test.js` (o resumo da restauração depois do Ctrl+C)

### Dado
Na pasta dos backups do Drive (ou do servidor), arquivos plantados com nomes que têm ESC, BEL, o CSI de 8 bits, DEL, espaço, `;` ou começam com `-`, todos "mais novos" que o backup bom; um backup "do futuro" e um link com nome de backup.

### Quando
`restaurar-do-drive.sh --listar`, `--so-conferir` (com e sem `--arquivo`), `copia-fora-da-nuvem.sh` e a cópia para o Drive; e os passos 3 e 4 de "Se o Google esconder os backups" do `docs/SERVIDOR.md`, rodados como estão, com o rclone de verdade, num ZIP como o do "Fazer download" do Google.

### Então — servidor e persistência
- A lista e a escolha do "mais recente" só têm backups do IClass; os outros aparecem num aviso de invasão, com `?` no lugar de tudo o que não é letra, número, espaço, ponto, hífen ou sublinhado. Nenhum caractere de controle chega à tela.
- `--arquivo` com um nome plantado é recusado antes de baixar ("não é um nome de backup do IClass").
- A cópia do pendrive avisa dos plantados sem caractere de controle (nem C1, nem DEL) e só leva o backup bom.
- O `ultimoBackupLocal` do `estado.json` é o backup bom: um nome "do futuro", um link ou um nome plantado não fazem sumir o aviso de que o IClass parou de fazer backup.
- Uma mensagem de erro do rclone com o nome cru de um upload plantado (ESC, BEL, `\r`, CSI de 8 bits no `open <caminho>: permission denied`) chega ao terminal e ao `estado.json` com `?` no lugar de cada caractere de controle; os acentos ficam, e o filtro passa linha a linha (o link da autorização do Google aparece sem esperar o rclone terminar).
- No procedimento de emergência, a senha anotada (com os hífens, em minúsculas) abre o Drive baixado: a lista mostra o backup e o `~/drive-aberto` tem o backup e os arquivos decifrados. Com a senha errada, aparece `directory not found`.

- O resumo da conferência (`backup-cli verificar`) e o da restauração (`backup-cli restaurar`), que repetem o nome do computador e a versão de dentro do ZIP, chegam à tela e ao `/var/log/iclass/restaurar-do-drive.log` com `?` no lugar de cada caractere de controle, na ordem (o resumo antes do "Ligando"). O filtro da restauração ignora o Ctrl+C: a restauração interrompida termina e o resumo dela chega à tela.
- Milhares de `.zip` plantados na pasta dos backups (3000 no teste): a escolha do mais novo não abre um processo por nome, e o aviso para no limite de 300 caracteres.

### Segurança e bordas
- Nenhuma linha de comando do procedimento leva a senha, nem a obscurecida (o `rclone reveal` a desfaz): ela vai ao rclone pelas variáveis `RCLONE_CRYPT_REMOTE` e `RCLONE_CRYPT_PASSWORD`, que o passo 4 apaga no fim.
- A lista do guia mostra só nomes no padrão do IClass (o nome plantado não aparece).

## UC-SERVIDOR-059 — Lista de conferência do dia da instalação

- Estado: automatizado
- Atores: quem instala o servidor, de preferência com alguém da área técnica
- Testes: `servidor-conferencia-doc.test.js`

### Dado
O que os testes não conseguem conferir num contêiner: o systemd, o timer da cópia para o Drive, o logrotate, o Caddy com o certificado, o firewall, o SSH e as travas no servidor de verdade.

### Quando
O dia da instalação (e cada servidor novo).

### Então — servidor e persistência
- O fim do `docs/SERVIDOR.md` tem a "Lista de conferência do dia da instalação", em grupos (o IClass e o systemd; a cópia para o Google Drive; os registros; o Caddy e o certificado; o firewall e o SSH; pastas, arquivos e travas; backup e restauração), cada item com o comando e o resultado esperado: `systemctl is-enabled`, `systemd-analyze verify` das três unidades, `systemd-analyze security iclass`, o IClass que volta depois de um `systemctl kill -s KILL` e de reiniciar o servidor, `systemctl list-timers`, `systemctl start iclass-backup-drive.service` com `Result=success`, a `.trava` 0600, o `--destravar` com a trava livre e durante uma cópia do horário de verdade (respondendo `nao`: ele acha os processos da unidade e nada para), `logrotate -d` e `-f`, `caddy validate`, o certificado no journal, `ufw`, SSH sem senha, `atualizar.lock` 0600, a restauração conferida e a cópia do pendrive cifrada que abre (com a linha do `gpg` inteira, pronta para copiar, e o que ele diz com a senha errada).
- A lista bate com os scripts: as unidades existem, o timer roda às 04:30 e às 16:30, o `Restart=on-failure` com `RestartSec` abaixo de 15 s, a unidade da cópia para antes das 8 horas da trava, o texto que a lista procura no journal é o que o `backup-drive.sh` escreve, e os caminhos da trava e do logrotate são os dos scripts.

### Segurança e bordas
- O `LEIAME.md` dos scripts e os casos de uso apontam para a lista pelo nome dela; o nome antigo ("Conferência depois de instalar") não sobrou.
