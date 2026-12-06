# Casos de uso — IClass num servidor alugado (modo servidor)

Fase 4, trilha N. Os números de 001 a 049 ficam para o modo servidor dentro do IClass (N1 a N4: `serverMode.js`, política de rede, links de arquivo). De 050 em diante, os scripts do servidor (N8): `scripts/servidor/` e o passo a passo `docs/SERVIDOR.md`.

Os scripts são bash para Ubuntu. Os testes rodam cada script de verdade, com o bash, em modo de simulação: uma pasta faz o papel da raiz do servidor, e comandos falsos (`systemctl`, `apt-get`, `ufw`, `caddy`, `useradd`, `chown`, `runuser`, `curl`...) anotam o que fariam. O script recusa rodar se um desses comandos não for o falso. O rclone e a cifra são os de verdade, com uma pasta no lugar do Google Drive. A backup-cli é a de verdade no teste de ponta a ponta da restauração. Os testes pulam só no Windows. O que depende de um servidor de verdade (systemd, Caddy, Let's Encrypt, ufw, apt e Google) está na lista "Conferência depois de instalar" do `docs/SERVIDOR.md`.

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
  - `/var/lib/iclass` e as três pastas de dados: `iclass:iclass`, 0750.
  - `/var/lib/iclass/backup-drive`: `iclass-backup:iclass`, 0750.
  - `/etc/iclass`: `root:iclass`, 0750.
  - `/etc/iclass/rclone`: `iclass-backup`, 0700.
- O pacote fica em `/opt/iclass/programa/<versão>`, com o `iclass-pastas.json`. O `versao-atual.txt` aponta para essa versão.
- `/etc/iclass/iclass.env` sai do modelo (`ICLASS_MODO=servidor`, `ICLASS_URL_PUBLICA=https://<domínio>`, `ICLASS_HOST=127.0.0.1`, `PORT=3000`, as três pastas, o fuso), `root:iclass` 0640. Nunca leva `TEST_MODE`.
- O Caddyfile tem o domínio, o e-mail e o `reverse_proxy 127.0.0.1:3000` (keepalive 2m). Antes de gravar, ele é conferido pelo `caddy validate`. O Caddyfile que já existia fica guardado uma vez.
- As unidades `iclass.service` e `iclass-backup-drive.service`/`.timer` são copiadas. O `iclass.service` roda como `iclass`, com NoNewPrivileges, ProtectSystem=strict (só escreve nas três pastas de dados), PrivateTmp, ProtectHome, filtro de chamadas do sistema e o resto do endurecimento.
- O Caddy vem do Ubuntu no 24.04. No 22.04, vem do repositório oficial do Caddy, com a chave, e esse repositório entra nas atualizações automáticas.
- Atualizações automáticas de segurança, com reinício às 03:30 quando o núcleo pede.
- Firewall: entrada fechada, só 22/tcp (e a porta da sessão SSH e a de `--porta-ssh`), 80/tcp, 443/tcp e 443/udp.
- O IClass, o Caddy e o timer ficam habilitados e ligados. O instalador espera o `/api/health` responder `ok` com a versão instalada.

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
  - `TEST_MODE` no `iclass.env`.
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
- O script pergunta à rota de controle se há prova em andamento. O token vai num arquivo, nunca na linha de comando.
- Instala a versão nova ao lado da atual e desliga o IClass.
- Faz o backup com a `backup-cli criar --dados` da versão **atual**, sem `TEST_MODE`, em `/var/lib/iclass/dados/backups`, e anota tudo em `ultima-atualizacao.txt`.
- Troca o `versao-atual.txt` (a versão de antes vai para o `versao-anterior.txt`). Se o pacote trouxer `scripts/servidor/`, atualiza os scripts e as unidades (com `daemon-reload`).
- Liga o IClass e espera o `/api/health` responder `ok` com a versão nova. Deu certo: guarda só a versão atual e a anterior.
- A versão nova não respondeu: o script volta sozinho e sai com o código 3.
  1. Desliga o IClass.
  2. Põe a versão de antes no `versao-atual.txt`.
  3. Restaura o backup com a `backup-cli restaurar --sim` da versão de antes. O que a versão nova gravou vai para a quarentena.
  4. Liga o IClass.

  Se nem a versão de antes responde: código 4, com o caminho do backup na mensagem.

### Segurança e bordas
- Recusa sem mudar nada:
  - com prova em andamento (`--mesmo-com-prova` passa por cima; sem resposta da rota, avisa e segue);
  - versão igual (código 0, "Nada a fazer");
  - versão mais antiga, também a de teste (`3.3.0-teste` vem antes da `3.3.0`);
  - sem instalação;
  - com outra atualização rodando.
- O backup falhou: nada é trocado, e o IClass é ligado de novo na versão atual.

## UC-SERVIDOR-052 — Cópia cifrada para o Google Drive

- Estado: automatizado
- Atores: quem administra o servidor; o timer do systemd (usuário `iclass-backup`)
- Telas: a tela Sistema lê o `estado.json` (N10)
- Testes: `servidor-drive.test.js`, `servidor-scripts.test.js`

### Dado
O backup automático do IClass em `/var/lib/iclass/dados/backups`, os arquivos enviados (`dados/uploads`) e os trabalhos dos alunos (`dados/entregas`).

### Quando
O `configurar-drive.sh` roda uma vez (cliente OAuth próprio, escopo `drive.file`). Depois, o `backup-drive.sh` roda às 04:30 e às 16:30.

### Então — servidor e persistência
- A senha da cifra tem 30 letras e números, mostrados uma vez em 6 grupos de 5, e o último grupo é conferido. Sem a conferência, nada liga.
- No `rclone.conf` (0600, do `iclass-backup`), a senha fica só obscurecida, nunca escrita como foi digitada.
- No Drive, nenhum nome nem conteúdo fica legível. A senha anotada, num rclone de fora do servidor, abre tudo.
- Vai para o Drive, só copiando:
  - `backups/`: os ZIP e os `.sha256`. Um ZIP que já está lá nunca é trocado: se o daqui mudou, a cópia falha, avisa, e a cópia boa fica.
  - `arquivos/uploads` e `arquivos/entregas`, sem os envios pela metade.
  - `substituidos/<data>/`: a versão de antes de um arquivo que mudou.
- Apagar um arquivo no servidor não o apaga no Drive. Do servidor, nada é apagado.
- Limpeza no Drive pelo `ICLASS_DRIVE_GUARDAR_DIAS` (padrão 90; 0 = para sempre): só com pelo menos 3 backups mais novos que o prazo lá.
- O `estado.json` (formato 1) traz:
  - `situacao`: `ok`, `falhou`, `nao-configurado` ou `pausado`;
  - `mensagem` em português, com o que fazer;
  - horários em UTC;
  - `etapa`, `ultimoBackupLocal`, `backupsNoDrive` e `guardarDias`.

  O aviso aparece quando o backup mais novo do servidor tem mais de 2 dias.
- Servidor novo: o `--senha-anotada` confere se a senha abre a pasta `backups` do Drive e deixa a cópia pausada até a restauração. Assim, o IClass vazio desse servidor não vira "o backup mais recente".

### Segurança e bordas
- O script nunca troca a senha: com a cifra já configurada, recusa (só o `--religar` refaz a autorização do Google, com a mesma senha).
- Também recusa sortear senha nova sobre uma pasta do Drive que já tem backups.
- Senha anotada errada ou incompleta: recusa, e a cifra não fica configurada.

## UC-SERVIDOR-053 — Restaurar do Google Drive

- Estado: automatizado
- Atores: quem administra o servidor
- APIs: `GET /api/health` (depois de ligar)
- Testes: `servidor-restaurar.test.js`

### Quando
`sudo /opt/iclass/scripts/restaurar-do-drive.sh [--listar | --so-conferir | --ultimo | --arquivo <nome> | --so-arquivos] [--sem-arquivos] [--sim]`.

### Então — servidor e persistência
- `--listar`: os backups do Drive, do mais antigo para o mais novo, com data e tamanho.
- Baixa e decifra o backup escolhido (o mais recente, por padrão). Confere o `.sha256` e a `backup-cli verificar` da versão instalada.
- `--so-conferir` para aí, sem desligar nem restaurar nada (o resultado vai para o `conferencia.json`).
- Sem `--so-conferir`:
  1. Pede RESTAURAR digitado.
  2. Desliga o IClass.
  3. Restaura com a restauração do próprio IClass: a `backup-cli restaurar --sim`, a mesma do "Restaurar" do launcher, sem `TEST_MODE`.
  4. Traz do Drive os arquivos enviados e os trabalhos que faltam, sem trocar nenhum que já existe.
  5. Liga o IClass, espera o `/api/health` e tira a pausa da cópia.
- `--so-arquivos` traz só os arquivos que faltam, com o IClass ligado.
- De ponta a ponta, com a backup-cli e o rclone de verdade: o backup do servidor antigo, cifrado no Drive, é restaurado num servidor novo só com a senha anotada. O banco volta com os mesmos alunos, e os trabalhos e arquivos voltam.

### Segurança e bordas
- Soma que não confere, backup que não está no Drive e Drive sem configurar: recusa, sem mexer em nada.
- Sem RESTAURAR: cancela.
- A backup-cli recusou a restauração: o IClass é ligado de novo como estava.

## UC-SERVIDOR-054 — Scripts sem segredo na tela e com qualidade conferida

- Estado: automatizado
- Testes: `servidor-scripts.test.js`, `servidor-drive.test.js`, `servidor-restaurar.test.js`

### Então
- Todo script:
  - passa no ShellCheck sem aviso e no `bash -n`;
  - tem `set -euo pipefail` (o `comum.sh`, carregado pelos outros, liga o `inherit_errexit`);
  - é gravado com LF, com o bit de execução certo.
- O `comum.sh` lista todos os arquivos da pasta (o instalador copia tudo).
- As unidades e os modelos seguem o contrato do modo servidor:
  - só as pastas de dados com escrita;
  - `ICLASS_HOST=127.0.0.1`;
  - nunca `TEST_MODE`;
  - nada de `http://` nem certificado próprio no Caddyfile.
- O `iclass-iniciar.sh` liga o supervisor da versão do `versao-atual.txt`. Com o ponteiro ausente ou inválido, sai com o código 2 (o systemd não insiste).
- A simulação recusa rodar sem os comandos falsos ou com a raiz `/`, antes de qualquer comando.

### Segurança e bordas
Nenhum segredo aparece na saída, no registro dos comandos nem no `estado.json`:
- a chave secreta do cliente OAuth vai direto para o `rclone.conf`, nunca na linha de comando do rclone, e a autorização é feita pelo `config update ... config_refresh_token=true`;
- o token do Google é filtrado (`iclass_sem_segredos`) na saída do rclone e nos erros da cópia;
- a senha da cifra só aparece uma vez, em grupos, e nunca sem os hífens;
- a senha anotada digitada não volta para a tela.

Um erro do rclone que cita token vira "(detalhe omitido)" no estado.
