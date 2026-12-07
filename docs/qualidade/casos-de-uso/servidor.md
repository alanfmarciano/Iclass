# IClass num servidor alugado

Fase 4, trilha N. Os números de 001 a 049 ficam para o modo servidor dentro do IClass (N1 a N4: `serverMode.js`, política de rede, links de arquivo). De 050 em diante, os scripts do servidor (N8): `scripts/servidor/` e o passo a passo `docs/SERVIDOR.md`.

Os scripts são bash para Ubuntu. Os testes rodam cada script de verdade, com o bash, em modo de simulação: uma pasta faz o papel da raiz do servidor, e comandos falsos (`systemctl`, `apt-get`, `ufw`, `caddy`, `sshd`, `useradd`, `chown`, `runuser`, `curl`...) anotam o que fariam. O script recusa rodar se um desses comandos não for o falso. Os falsos são simples: o `runuser` não troca de usuário, o `chown` não faz nada e o `caddy validate` confere só o básico; um teste à parte roda as funções de pasta e arquivo do `comum.sh` com o `chown` de verdade e um arquivo do root de verdade (como root, com o `runuser` de verdade e o `nobody` no papel do dono; sem root, com o próprio usuário nesse papel). Na cópia para o Drive (052), o rclone e a cifra são os de verdade, com uma pasta no lugar do Google Drive. Na restauração (053), um rclone falso faz o papel do Drive (uma pasta, sem cifra), e só o teste de ponta a ponta usa a cifra e a backup-cli de verdade. O "Restaurar backup" da tela Sistema (053) roda de verdade com as pastas como a unidade do systemd deixa (montagens com `unshare -m` como root, ou a permissão das pastas, sem root ou com o filho como `nobody`). Os testes pulam só no Windows. Fora dele, sem o `unzip`, o ShellCheck, o rclone (o 052, o de ponta a ponta do 053 e parte do 054 usam a cifra de verdade) ou, como root, sem o `runuser` e o `nobody`, os testes falham (não pulam). Os testes de interrupção mandam o sinal ao grupo inteiro do script, como o terminal faz no Ctrl+C e quando a conexão do SSH cai. O que depende de um servidor de verdade (systemd, Caddy, Let's Encrypt, ufw, SSH, apt e Google) está na lista "Conferência depois de instalar" do `docs/SERVIDOR.md`.

## UC-SERVIDOR-050 — Instalar o IClass num servidor Ubuntu

- Estado: automatizado
- Atores: quem administra o servidor (o Alan, pelo SSH)
- Telas: nenhuma (linha de comando); depois, `https://<domínio>`
- APIs: `GET /api/health` (espera o IClass responder)
- Testes: `servidor-instalar.test.js`, `servidor-scripts.test.js`

### Dado
Um servidor Ubuntu 24.04 ou 22.04 (x86_64), o pacote `IClass-<versão>-linux-x64.zip` com o `.sha256` ao lado, um domínio e um e-mail.

### Quando
`sudo bash instalar.sh --pacote <zip> --dominio <domínio> --email <e-mail>`. Sem `--dominio` e `--email`, o instalador pergunta, ou usa os da instalação anterior.

### Então — servidor e persistência
- Usuários de sistema `iclass` e `iclass-backup` (este no grupo `iclass`), sem senha e sem shell.
- Pastas e permissões:
  - `/opt/iclass`, `programa` e `scripts`: `root:root`, 0755.
  - `/var/lib/iclass`: `root:iclass`, 0750.
  - `/var/lib/iclass/app` e as três pastas de dados dentro dele (`dados`, `conteudo`, `cursos-arquivados`): `iclass:iclass`, 0750.
  - `/var/lib/iclass/backup-drive`: `iclass-backup:iclass`, 2750 (o que o `iclass-backup` grava fica no grupo `iclass`); o `cache` dentro dela, 0700.
  - `/etc/iclass`: `root:iclass`, 0750.
  - `/etc/iclass/rclone`: `iclass-backup`, 0700.
- O pacote fica em `/opt/iclass/programa/<versão>`, com o `iclass-pastas.json`. O `versao-atual.txt` aponta para essa versão.
- `/etc/iclass/iclass.env` sai do modelo (`ICLASS_MODO=servidor`, `ICLASS_URL_PUBLICA=https://<domínio>`, `ICLASS_HOST=127.0.0.1`, `PORT=3000`, as três pastas em `/var/lib/iclass/app`, o fuso), `root:iclass` 0640. Nunca leva `TEST_MODE`. As três pastas são fixas: o instalador as põe de volta se estiverem diferentes.
- Nas pastas dos usuários `iclass` e `iclass-backup`, quem cria e acerta o modo é o próprio usuário (`runuser`); o root só faz `chown -h` (que nunca segue link).
- O Caddyfile tem o domínio, o e-mail e o `reverse_proxy 127.0.0.1:3000` (keepalive 2m, sem o `X-Real-IP` e o `Forwarded` que o visitante mandar), as respostas sem `Server` e sem `X-Powered-By` (também os erros do próprio Caddy, com uma frase em português quando o IClass está fora), o registro do Caddy sem o endereço pedido, sem os cabeçalhos e sem o IP de quem pediu, `admin off` (sem a API de administração do Caddy em `localhost:2019`) e `respond 404` para `/api/system/control` e `/api/system/control/*` antes do repasse (a rota de controle é só para os scripts, que falam direto com `127.0.0.1:3000`). O Caddyfile novo é gravado ao lado, conferido pelo `caddy validate` e só então entra no lugar; o Caddy é reiniciado (`restart`: sem a API de administração, o `reload` não funciona). O Caddyfile que já existia fica guardado uma vez.
- As unidades `iclass.service` e `iclass-backup-drive.service`/`.timer` são copiadas. O `iclass.service` roda como `iclass`, com NoNewPrivileges, ProtectSystem=strict (só escreve em `/var/lib/iclass/app`, uma montagem só com as três pastas de dados, para o "Restaurar backup" da tela Sistema trocar pastas nela), PrivateTmp, ProtectHome, filtro de chamadas do sistema, `IPAddressDeny=any` com `IPAddressAllow=localhost` (rede só com o próprio servidor) e o resto do endurecimento.
- O Caddy vem do Ubuntu no 24.04 (componente `universe`, avisado na saída). No 22.04, vem do repositório oficial do Caddy, com a chave conferida pela impressão digital fixada no script (`65760C51EDEA2017CEA2CA15155B6D79CA56EA34`), e esse repositório entra nas atualizações automáticas.
- No 22.04, o rclone vem do Ubuntu 24.04 (o do 22.04, 1.53, é antigo demais para o Google Drive): `iclass-rclone-24-04.sources` (`noble`, `noble-updates` e `noble-security`, só `universe`, assinado pela chave do Ubuntu) e `iclass-rclone-24-04.pref` (`rclone` do `noble` com prioridade 600, o resto do `noble` com 100). A regra entra antes do `apt-get update`, e as atualizações automáticas ganham `origin=Ubuntu,archive=noble-security` (só alcança o rclone). Os nomes dos arquivos seguem a regra do apt (um nome fora dela seria ignorado). No 24.04, esses arquivos saem (de um servidor que passou do 22.04).
- O instalador mostra a versão do rclone. Se for anterior ao 1.56, avisa no meio e no fim que o backup no Google Drive ainda não funciona (em vez de "Ligue o backup").
- Atualizações automáticas de segurança, com reinício às 03:30 quando o núcleo pede.
- `/etc/logrotate.d/iclass` (0644): a saída do `atualizar.sh` e do `restaurar-do-drive.sh` em `/var/log/iclass` é rodada todo mês e guardada por um ano (`copytruncate`).
- Firewall: entrada fechada; SSH com `ufw limit` (quem tenta 6 vezes em 30 s fica de fora um tempo) na 22, nas portas que o `sshd -T` diz, na da sessão (`SSH_CONNECTION`, quando o `sudo` deixa passar) e nas de `--porta-ssh`; 80/tcp, 443/tcp e 443/udp abertas.
- Pelo `sshd -T`, avisa quando o SSH aceita senha ou root com senha, e manda para "Proteger o SSH" do `docs/SERVIDOR.md` (o instalador não muda o SSH sozinho).
- O IClass, o Caddy e o timer ficam habilitados e ligados. O instalador espera o `/api/health` responder `ok` com a versão instalada.
- Com o backup no Drive já configurado e a cópia pausada (servidor novo esperando a restauração), o fim da instalação avisa da pausa e de como tirar (`backup-drive.sh --retomar`).

### Segurança e bordas
- Rodar de novo não muda nada:
  - nenhum usuário é criado de novo;
  - nenhum arquivo é regravado;
  - nada é reiniciado;
  - o que o administrador mudou no `iclass.env` fica.

  Trocar o domínio troca só a URL e o Caddyfile, e reinicia o IClass.
- Recusa sem mudar nada:
  - `.sha256` que não confere ou que falta;
  - pacote do Windows;
  - sistema que não é Ubuntu 22.04 ou 24.04;
  - versão de dentro do pacote diferente da do nome;
  - pacote de uma versão sem o modo servidor (sem `backend/utils/serverMode.js`);
  - outra versão já instalada (manda para o `atualizar.sh`);
  - `TEST_MODE` no `iclass.env`;
  - `ICLASS_CADDY_ORIGEM=ubuntu` no 22.04 (código 2: o 22.04 não tem o pacote do Caddy).
- Caddyfile gerado que não passa no `caddy validate`: recusa, e o Caddyfile que estava no ar fica.
- No 22.04, chave do Caddy baixada com outra impressão digital: recusa sem pôr nada do repositório do Caddy no apt. Uma chave que já estava no lugar e não confere é baixada e conferida de novo.
- Uma instalação, atualização, restauração, configuração do Drive ou cópia fora da nuvem por vez (a mesma trava, em `/run/iclass-admin`, uma pasta só do root); uma trava que é um link é recusada.
- E-mail com caracteres que mudariam o Caddyfile ou o `iclass.env` (`&`, chaves, aspas, `$`) ou sem domínio completo: código 2, sem gravar nada. `PORT` do `iclass.env` que não é número de porta (1 a 65535): código 2, e o Caddyfile que estava no ar fica.
- O usuário `iclass` é criado com o `HOME` em `/nonexistent` (o Node carrega `~/.node_modules` em toda partida; um `HOME` em que o IClass grava deixaria um invasor plantar código que sobrevive a atualizar).
- Pacote que traz `scripts/servidor/` com scripts diferentes dos que estão rodando (um instalador de outro pacote): recusa sem mudar nada; `--forcar` passa por cima, com aviso.
- Um link plantado no lugar de uma pasta ou arquivo dos usuários (`backup-drive/cache`, `rclone.conf`, `app/dados`, `app/conteudo`), ou um `rclone.conf` com outro nome no disco (link duro): recusa, e o arquivo ou a pasta do outro lado não muda.
- Pastas de dados do jeito antigo (direto em `/var/lib/iclass`): movidas para `app/` com o IClass desligado, sem apagar nada, e o `iclass.env` acompanha.
- Sem descobrir a porta do SSH (`sshd -T` falhou, sem `SSH_CONNECTION` nem `--porta-ssh`) e com o ufw desligado: o firewall **não** é ligado, e a mensagem pede `--porta-ssh`.
- Domínio inválido, ou nenhuma resposta às perguntas: código 2.
- O IClass não respondeu depois de instalar: o instalador diz para olhar o `journalctl`. A instalação fica feita e pode rodar de novo.

## UC-SERVIDOR-051 — Atualizar com backup antes e volta automática

- Estado: automatizado
- Atores: quem administra o servidor
- APIs: `GET /api/system/control/status` (provas em andamento, com o token de controle), `GET /api/health`
- Testes: `servidor-atualizar.test.js`

### Quando
`sudo /opt/iclass/scripts/atualizar.sh --pacote <zip novo>`.

### Então — servidor e persistência
- Uma atualização por vez: a trava fica em `/run/iclass-admin/atualizar.lock` (pasta só do root, 0700; some quando o servidor reinicia), a mesma do instalar e do restaurar. Um arquivo de trava no `/run/lock`, que qualquer usuário cria, não impede nada.
- A saída vai também para `/var/log/iclass/atualizar.log`.
- Os passos do Node (a `backup-cli`) rodam como `iclass`, com o `HOME` em `/nonexistent`.
- O script pergunta à rota de controle se há prova em andamento. O token é lido como o usuário `iclass` (`runuser -u iclass -- cat`) e vai num arquivo (`curl -H @arquivo`), nunca na linha de comando.
- Com o IClass ainda ligado: instala a versão nova ao lado da atual e, se o pacote trouxer `scripts/servidor/`, confere os scripts novos pela lista do `comum.sh` **novo** (uma versão nova pode acrescentar ou renomear um arquivo) e prepara a pasta deles ao lado da de agora.
- Desliga o IClass. Faz o backup com a `backup-cli criar --dados` da versão **atual**, sem `TEST_MODE`, em `/var/lib/iclass/app/dados/backups` (pasta criada como `iclass`), e anota tudo em `ultima-atualizacao.txt`.
- Troca o `versao-atual.txt` (a versão de antes vai para o `versao-anterior.txt`), a pasta inteira dos scripts e as unidades que mudaram (com `daemon-reload`), guardando as de antes. Nenhuma sobra fica (`scripts.novos`, `scripts.anterior`, `unidades.anterior`).
- Liga o IClass e espera o `/api/health` responder `ok` com a versão nova. Deu certo: guarda só a versão atual e a anterior.
- A versão nova não respondeu: o script volta sozinho e sai com o código 3.
  1. Desliga o IClass.
  2. Põe de volta a versão de antes no `versao-atual.txt`, os scripts e as unidades de antes.
  3. Restaura o backup com a `backup-cli restaurar --sim` da versão de antes. O que a versão nova gravou vai para a quarentena.
  4. Liga o IClass.

  Se nem a versão de antes responde: código 4, com o caminho do backup na mensagem.
- O `versao-atual.txt` fica legível para o usuário `iclass` (0644) depois de atualizar, depois da volta sozinha e depois de uma falha no meio da troca, mesmo com a umask 0027 do script: o `iclass-iniciar.sh`, que roda como `iclass`, liga a versão certa. Um ponteiro que o `iclass` não lê faz o `iclass-iniciar.sh` sair com 2 e dizer o `chmod` que acerta.

### Segurança e bordas
- Recusa sem mudar nada:
  - com prova em andamento (`--mesmo-com-prova` passa por cima; sem resposta da rota, avisa e segue);
  - versão igual (código 0, "Nada a fazer");
  - versão mais antiga, também a de teste (`3.3.0-teste` vem antes da `3.3.0`);
  - sem instalação;
  - com outra atualização rodando;
  - pacote com os scripts do servidor incompletos (falta um arquivo da lista do `comum.sh` novo, ou o próprio `comum.sh`): recusado antes de desligar o IClass, e a pasta da versão nova sai.
- O token de controle que é um link, ou fora da forma do token (64 hexadecimais), não é lido nem mandado: o script avisa que não deu para saber se há prova e segue.
- O backup falhou: nada é trocado, e o IClass é ligado de novo na versão atual.
- Falha depois de desligar e antes de trocar (por exemplo, a pasta dos backups é um link quebrado): o IClass é ligado de novo na versão atual, código 1.
- Falha no meio da troca (por exemplo, o `daemon-reload`): a versão, os scripts e as unidades de antes voltam e o IClass é ligado de novo, com os mesmos dados (a versão nova nem ligou; nada é restaurado), código 1.
- A conexão do SSH que cai (`SIGHUP` no grupo inteiro do script) não para nada: no `systemctl stop`, a atualização vai até o fim, com o IClass na versão nova; esperando a versão nova que não responde, volta sozinha (código 3). A saída fica no registro.
- Ctrl+C (`SIGINT` no grupo): no `systemctl stop`, o IClass é ligado de novo na versão atual (código 1, "foi interrompida (Ctrl+C) antes de trocar a versão"); esperando a versão nova, volta para a de antes (código 3). O passo do Node que estava rodando não é cortado no meio.
- Com o root numa umask fechada (077), o backup de antes sai legível para o grupo `iclass` (o script fixa a umask 0027): a cópia para o Drive lê.

## UC-SERVIDOR-052 — Cópia cifrada para o Google Drive

- Estado: automatizado
- Atores: quem administra o servidor; o timer do systemd (usuário `iclass-backup`)
- Telas: a tela Sistema lê o `estado.json` (N10)
- Testes: `servidor-drive.test.js`, `servidor-scripts.test.js`

### Dado
O backup automático do IClass em `/var/lib/iclass/app/dados/backups`, os arquivos enviados (`dados/uploads`) e os trabalhos dos alunos (`dados/entregas`).

### Quando
O `configurar-drive.sh` roda uma vez (cliente OAuth próprio, escopo `drive.file`). Depois, o `backup-drive.sh` roda às 04:30 e às 16:30.

### Então — servidor e persistência
- A senha da cifra tem 30 letras e números, mostrados uma vez em 6 grupos de 5, e o último grupo é conferido. Sem a conferência, nada liga.
- No `rclone.conf` (0600, do `iclass-backup`, criado vazio e gravado por ele), a senha fica só obscurecida, nunca escrita como foi digitada. (Obscurecida não é cifrada: quem for root no servidor lê a senha; o `docs/SERVIDOR.md` explica a cópia fora da nuvem e o que fazer depois de uma invasão.)
- No Drive, nenhum nome nem conteúdo fica legível. A senha anotada, num rclone de fora do servidor, abre tudo.
- Vai para o Drive, só copiando:
  - `backups/`: os ZIP e os `.sha256`. Um ZIP que já está lá nunca é trocado: se o daqui mudou, a cópia falha, avisa, e a cópia boa fica.
  - `arquivos/uploads` e `arquivos/entregas`, sem os envios pela metade.
  - `substituidos/<data>/`: a versão de antes de um arquivo que mudou (`<data>` é a hora em que ela foi substituída).
- Apagar um arquivo no servidor não o apaga no Drive. Do servidor, nada é apagado.
- Limpeza no Drive pelo `ICLASS_DRIVE_GUARDAR_DIAS` (padrão 90; 0 = para sempre): só com pelo menos 3 backups mais novos que o prazo lá. `backups/` pela data do backup; `substituidos/<data>/` pela `<data>` do nome, nunca pela data do arquivo (a versão de antes de um arquivo de 200 dias fica os 90 dias inteiros).
- O `estado.json` (formato 1) traz:
  - `situacao`: `ok`, `falhou`, `nao-configurado` ou `pausado`;
  - `mensagem` em português, com o que fazer;
  - horários em UTC;
  - `etapa`, `ultimoBackupLocal`, `backupsNoDrive` e `guardarDias`.

  O aviso aparece quando o backup mais novo do servidor tem mais de 2 dias.
- Servidor novo: o `--senha-anotada` confere se a senha abre a pasta `backups` do Drive e deixa a cópia pausada até a restauração. Assim, o IClass vazio desse servidor não vira "o backup mais recente".
- A pausa nunca fica em silêncio: pausado, o `backup-drive.sh` não copia nada, sai com o código 3, escreve "ATENÇÃO: A cópia para o Google Drive está pausada desde <data> ..." (no journal) e grava `situacao: pausado` com a data e o jeito de tirar. O `configurar-drive.sh --religar` refaz a ligação sem copiar e avisa da pausa.
- Quem restaurou de outro jeito (tela Sistema, pendrive, backup do Windows) tira a pausa com `backup-drive.sh --retomar`: mostra o backup mais novo do servidor, pede RETOMAR digitado (minúsculas valem; `--sim` não pergunta), tira a pausa e copia na hora. Sem RETOMAR: código 1, e a pausa fica. Sem pausa, `--retomar` só copia.

### Segurança e bordas
- O script nunca troca a senha: com a cifra já configurada, recusa (só o `--religar` refaz a autorização do Google, com a mesma senha).
- Também recusa sortear senha nova sobre uma pasta do Drive que já tem backups.
- Senha anotada errada ou incompleta: recusa, e a cifra não fica configurada. A pausa que a tentativa criou sai junto (uma pausa que já estava lá fica).
- `--senha-anotada` com a pasta `IClass-backup` vazia (outra conta Google, ou outro cliente OAuth): recusa ("Não achei backups do IClass nesta conta Google"), sem ligar nada e sem deixar pausa. Erro ao ler a pasta do Drive: recusa também.
- Uma configuração por vez, com a trava do instalar, do atualizar e do restaurar: com outra rodando, recusa antes de perguntar ou mudar qualquer coisa.
- Nada pela metade: antes de mudar o `rclone.conf`, o `configurar-drive.sh` guarda uma cópia dele, que volta se algo falhar ou se ele for interrompido (Ctrl+C, a conexão que cai, `SIGTERM`):
  - interrompido na confirmação da senha: o `rclone.conf` fica como antes (sem a cifra de uma senha que ninguém anotou) e rodar de novo funciona;
  - `--senha-anotada`: a pausa da cópia é gravada logo no começo, antes de qualquer pergunta; interrompido depois de conferir a senha, a cifra fica e a cópia continua pausada até restaurar;
  - `--religar` cuja autorização falha (ou é interrompida): a ligação de antes volta inteira, com o cliente e o token de antes.
- `--religar --novo-cliente` pede de novo o ID e a chave do cliente OAuth (depois de `invalid_client`), com a mesma senha; `--novo-cliente` sozinho é uso errado (código 2).
- IClass invadido: uma pasta de origem trocada por um link (`dados/uploads` para `/etc/iclass/rclone`, ou a própria `dados`) não vai para o Drive, e a cópia falha com "Por segurança, não foi para o Google Drive"; um link dentro da pasta é pulado (o rclone nunca segue link e não sai do disco da pasta) e nada chamado `rclone.conf*` vai. O `rclone.conf` nunca chega ao Drive, nem com outro nome.
- O root nunca segue um link plantado: `rclone.conf` (ou a pasta dele) trocado por um link ou com outro nome no disco é recusado; o `pausado` é gravado pelo `iclass-backup` (o link é trocado, nunca seguido).

## UC-SERVIDOR-053 — Restaurar do Google Drive

- Estado: automatizado
- Atores: quem administra o servidor
- APIs: `GET /api/health` (depois de ligar)
- Testes: `servidor-restaurar.test.js`, `servidor-restaurar-tela.test.js`

### Quando
`sudo /opt/iclass/scripts/restaurar-do-drive.sh [--listar | --so-conferir | --ultimo | --arquivo <nome> | --so-arquivos] [--sem-arquivos] [--sim] [--mesmo-com-prova]`.

### Então — servidor e persistência
- `--listar`: os backups do Drive, do mais antigo para o mais novo, com data e tamanho. Com a cópia para o Drive pausada, o `--listar` e o `--so-conferir` avisam da pausa e de como tirar.
- Baixa e decifra o backup escolhido (o mais recente, por padrão). Confere o `.sha256` e a `backup-cli verificar` da versão instalada.
- `--so-conferir` para aí, sem desligar nem restaurar nada (o resultado vai para o `conferencia.json`).
- Sem `--so-conferir`:
  1. Com prova em andamento, recusa antes de perguntar, como o "Restaurar" do launcher (a mesma leitura do token do `atualizar.sh`; `--mesmo-com-prova` passa por cima).
  2. Pede RESTAURAR digitado.
  3. Desliga o IClass.
  4. Restaura com a restauração do próprio IClass: a `backup-cli restaurar --sim`, a mesma do "Restaurar" do launcher, sem `TEST_MODE`.
  5. Traz do Drive os arquivos enviados e os trabalhos que faltam, sem trocar nenhum que já existe. A cópia para a pasta de dados roda como o usuário `iclass` (`runuser -u iclass`), nunca como root.
  6. Liga o IClass, espera o `/api/health` e tira a pausa da cópia.
- `--so-arquivos` traz só os arquivos que faltam, com o IClass ligado.
- De ponta a ponta, com a backup-cli e o rclone de verdade: o backup do servidor antigo, cifrado no Drive, é restaurado num servidor novo só com a senha anotada. O banco volta com os mesmos alunos, e os trabalhos e arquivos voltam.

### Segurança e bordas
- Soma que não confere, backup que não está no Drive e Drive sem configurar: recusa, sem mexer em nada.
- Sem RESTAURAR: cancela.
- A backup-cli recusou a restauração: o IClass é ligado de novo como estava.
- Um link plantado na pasta de dados (para uma pasta do sistema) não leva a escrita para lá: a cópia roda como `iclass`, e um arquivo que é link (mesmo quebrado) é pulado.
- Um arquivo que não copia (disco cheio, pasta que é um link quebrado) não para os outros: o IClass liga, o script avisa, sai com 1 e diz para rodar `--so-arquivos` depois de resolver.
- Qualquer falha depois de desligar o IClass (por exemplo, o `systemctl start` que falhou) liga ele de novo e diz o que ficou feito (banco restaurado ou não). A pasta de trabalho sai sempre.
- A conexão do SSH que cai (`SIGHUP` no grupo) durante a restauração não para nada: a restauração vai até o fim, o IClass só é ligado depois dela, a pausa sai e a saída fica em `/var/log/iclass/restaurar-do-drive.log`.
- Ctrl+C (`SIGINT` no grupo) durante a restauração do banco: a restauração termina (o passo do Node não é cortado), o IClass é ligado de novo já com os dados do backup, e a mensagem diz isso (nunca "Nada mudou"). Ctrl+C no `systemctl stop`: "foi interrompida antes de mexer no banco", o IClass é ligado de novo e a pausa fica. Ctrl+C na espera final (já restaurado e ligado): a mensagem diz que o backup foi restaurado e o IClass ligado, e como conferir; o IClass continua ligado e a pausa já saiu.
- Uma restauração por vez, com a trava do instalar e do atualizar (o `--listar` roda junto).
- A pasta de trabalho e o `conferencia.json` são criados e gravados pelo `iclass-backup`; um link plantado no lugar deles é trocado, nunca seguido, e o arquivo ou a pasta do outro lado não muda. O `.sha256` é lido como `iclass-backup`.
- Erro do rclone (conexão) ao baixar: recusa sem mexer em nada, com a mensagem sem token. Conexão que cai só nos arquivos: o resto vem, e a saída manda rodar `--so-arquivos`.
- O "Restaurar backup" da tela Sistema (o mesmo `restoreFromFile` da rota) funciona com as pastas da unidade `iclass.service`: um backup completo feito pela backup-cli volta (alunos e conteúdo) sem sobrar pasta de preparo, rodando com a raiz só para leitura e só o `ReadWritePaths` gravável (como root, numa cópia particular das montagens; sem root, ou como root sem `unshare`, pela permissão das pastas, com o filho como o próprio usuário ou como `nobody`). Com o jeito antigo (uma montagem por pasta de dados), a mesma restauração falha.

## UC-SERVIDOR-054 — Scripts sem segredo na tela e com qualidade conferida

- Estado: automatizado
- Testes: `servidor-scripts.test.js`, `servidor-drive.test.js`, `servidor-restaurar.test.js`, `servidor-restaurar-tela.test.js`

### Então
- Todo script:
  - passa no ShellCheck sem aviso e no `bash -n`;
  - tem `set -euo pipefail` (o `comum.sh`, carregado pelos outros, liga o `inherit_errexit`);
  - é gravado com LF, com o bit de execução certo.
- O `comum.sh` lista todos os arquivos da pasta (o instalador copia tudo).
- As unidades e os modelos seguem o contrato do modo servidor:
  - só `/var/lib/iclass/app` com escrita (a pasta-mãe das três pastas de dados, na mesma montagem; a situação do Drive, o `rclone.conf`, o `iclass.env` e os scripts ficam fora);
  - `Environment=HOME=/nonexistent`, fora de tudo que o IClass grava (o mesmo `HOME` do `useradd` e dos passos do Node dos scripts);
  - rede do IClass só com o próprio servidor (`IPAddressDeny=any`, `IPAddressAllow=localhost`);
  - `ICLASS_HOST=127.0.0.1`;
  - nunca `TEST_MODE`;
  - nada de `http://` nem certificado próprio no Caddyfile;
  - `admin off` no Caddyfile e `respond @controle 404` antes do `reverse_proxy`;
  - no repasse, `header_up -X-Real-IP` e `header_up -Forwarded`; na resposta, sem `Server` e sem `X-Powered-By`, também nos erros do próprio Caddy (`handle_errors` com o mesmo trecho de cabeçalhos);
  - o registro do Caddy (`log default`) com o filtro que tira `request>uri`, `request>headers` e o IP de quem pediu, e sem registro de acesso no site.
- Todo `chown` dos scripts é `chown -h` (ou `-R root:root` numa pasta do root). O `backup-drive.sh` nunca passa `-L`, `--copy-links` ou `--links` ao rclone, usa `--one-file-system` e o filtro `- rclone.conf*`.
- As funções de pasta e arquivo do `comum.sh`, com o `chown` de verdade e um arquivo e uma pasta do root de verdade (como root, com o `runuser` de verdade e o `nobody` no papel do dono; sem root, o próprio usuário nesse papel e o `/etc/passwd` e o `/etc` como os do root): link, link duro e link trocado depois da conferência nunca levam o root a mudar um arquivo ou uma pasta do root.
- O `iclass-iniciar.sh` liga o supervisor da versão do `versao-atual.txt`. Com o ponteiro ausente ou inválido, sai com o código 2 (o systemd não insiste).
- A simulação recusa rodar sem os comandos falsos ou com a raiz `/`, antes de qualquer comando.
- Os testes do servidor pulam só no Windows, nunca pelo usuário (root ou não) nem pelo `unshare`. Fora dele, o `unzip`, o `shellcheck` e o `rclone` (a cifra de verdade do `configurar-drive.sh`, do `backup-drive.sh` e do desastre de ponta a ponta) são exigidos, e, como root, o `runuser` e o `nobody`: sem eles, os testes falham em vez de pular.

### Segurança e bordas
Nenhum segredo aparece na saída, no registro dos comandos nem no `estado.json`:
- a chave secreta do cliente OAuth vai direto para o `rclone.conf`, nunca na linha de comando do rclone, e a autorização é feita pelo `config update ... config_refresh_token=true`;
- o token do Google é filtrado (`iclass_sem_segredos`) na saída do rclone e nos erros da cópia, em todos os formatos: `chave = valor`, `- chave: valor` e `chave: valor` da configuração (`client_secret`, `token`, `password`, `password2`), os pares `"access_token": "..."` e `refresh_token=...`, o base64 do `rclone authorize "drive" "..."` e, em qualquer lugar, `eyJ...` (com todas as partes do JWT), `GOCSPX-...`, `ya29....` e `1//...`; o resto da saída passa igual;
- a senha da cifra só aparece uma vez, em grupos, e nunca sem os hífens;
- a senha anotada digitada não volta para a tela.

Um erro desconhecido do rclone vai para o estado passado pelo mesmo filtro (o token sai, o resto fica), com onde ver o resto (`journalctl -u iclass-backup-drive`).

## UC-SERVIDOR-055 — Cópia fora da nuvem para o pendrive, sem dar o root a quem invadir o IClass

- Estado: automatizado
- Atores: quem administra o servidor (todo mês, `docs/SERVIDOR.md`, "Cópia fora da nuvem")
- Testes: `servidor-copia.test.js`

### Dado
O IClass instalado, com backups em `/var/lib/iclass/app/dados/backups` (o ZIP e o `.sha256` de cada um), os arquivos enviados (`dados/uploads`) e os trabalhos dos alunos (`dados/entregas`).

### Quando
`sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh [--arquivo <nome.zip>] [--destino <arquivo.tgz>]`.

### Então — servidor e persistência
- Escolhe o backup mais recente pelo carimbo do nome (a data e a hora que o IClass põe nele), não pela data do arquivo no disco.
- Confere o escolhido antes: a soma `.sha256` (lida e calculada como `iclass`) e a `backup-cli verificar` da versão instalada.
- Grava um `.tgz` com o ZIP, o `.sha256`, `uploads` e `entregas` (padrão: `iclass-fora-da-nuvem.tgz` na pasta de quem rodou o `sudo`, como esse usuário, 0600). Pasta que ainda não existe fica de fora, com aviso.
- O `tar` roda como `iclass`, sem seguir link e sem sair do disco da pasta de dados (`--one-file-system`), com os nomes depois de `--`.
- O `docs/SERVIDOR.md` manda usar o script (nenhum `sudo tar` com um nome vindo da pasta de dados).

### Segurança e bordas
- Um arquivo plantado na pasta dos backups com um nome que viraria opção do `tar` (`--checkpoint-action=exec=...`), um backup "do futuro" (carimbo mais de um dia à frente) ou um link no lugar de um backup: fica de fora, nunca roda nada, e o script avisa que não são backups do IClass (sinal de invasão).
- Soma que não confere, ou backup recusado pela conferência do IClass: nada é gravado (código 1), com o jeito de escolher outro (`--arquivo`).
- `--arquivo` só aceita um nome de backup do IClass que está na pasta dos backups (senão, código 1, sem gravar nada). `--destino` sem o caminho inteiro, ou opção desconhecida: código 2.
- Uma cópia por vez, com a trava do instalar, do atualizar e do restaurar.
- A cópia não é cifrada (tem os dados dos alunos): a saída e o `docs/SERVIDOR.md` dizem isso e mandam guardar o pendrive trancado.
