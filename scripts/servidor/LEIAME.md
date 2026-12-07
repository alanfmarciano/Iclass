# Scripts do servidor do IClass (modo servidor)

Fase 4, trilha N, subetapa N8a. Estes scripts instalam e mantêm o IClass num servidor Linux alugado (Ubuntu), atrás do Caddy com HTTPS, com backup cifrado no Google Drive. O passo a passo para quem instala (do aluguel do servidor até a restauração testada) está em `docs/SERVIDOR.md`; aqui fica o que é técnico.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `instalar.sh` | Instalação (e reinstalação idempotente) a partir do `IClass-<versão>-linux-x64.zip` com o `.sha256` ao lado. |
| `atualizar.sh` | Troca de versão com backup antes e volta automática se o `/api/health` não responder (ou se algo falhar no meio). |
| `configurar-drive.sh` | Liga o rclone ao Google Drive (cliente OAuth próprio, escopo `drive.file`) e cria a cifra (crypt). |
| `backup-drive.sh` | A cópia cifrada para o Drive (o timer chama duas vezes por dia). |
| `restaurar-do-drive.sh` | Baixa, decifra, confere e restaura um backup do Drive (ou só confere, `--so-conferir`; ou só traz os arquivos que faltam, `--so-arquivos`). |
| `copia-fora-da-nuvem.sh` | A cópia do mês para o pendrive: o backup mais recente (conferido), os uploads e as entregas num `.tgz` na pasta de quem rodou o `sudo`. |
| `iclass-iniciar.sh` | O `ExecStart` do `iclass.service`: lê o `versao-atual.txt` e liga o supervisor do IClass com o Node do pacote. |
| `comum.sh` | Funções comuns (carregado pelos outros; não roda sozinho). |
| `iclass.service` | Unidade do systemd do IClass, com endurecimento. |
| `iclass-backup-drive.service` e `.timer` | Unidade e horário da cópia para o Drive. |
| `Caddyfile.modelo` | O site no Caddy: HTTPS automático, repasse para `127.0.0.1:3000`, `/api/system/control` barrado e sem a API de administração do Caddy. |
| `iclass.env.modelo` | A configuração do IClass no modo servidor (`/etc/iclass/iclass.env`). |

Todos os scripts: `bash`, `set -euo pipefail` (e `inherit_errexit`), ShellCheck limpo, mensagens em português dizendo o que fazer. Códigos de saída no começo de cada um.

## Como o servidor fica

| Caminho | Dono e modo | O quê |
|---|---|---|
| `/opt/iclass/programa/<versão>/` | `root:root`, sem escrita para o grupo e os outros | o pacote (`node/node`, `backend/`, `web/dist/`...) e o `iclass-pastas.json` com as três pastas de dados (o mesmo arquivo do Windows: um script do IClass rodado à mão, sem o `iclass.env`, acha os dados) |
| `/opt/iclass/programa/versao-atual.txt` | `root`, 0644 | a versão que vale (o mesmo esquema do Windows) |
| `/opt/iclass/programa/versao-anterior.txt` | `root`, 0644 | a versão de antes da última atualização |
| `/opt/iclass/programa/ultima-atualizacao.txt` | `root`, 0644 | `de=`, `para=`, `backup=` (o backup de antes) e `em=` |
| `/opt/iclass/scripts/` | `root:root` | estes scripts e modelos (as unidades chamam daqui) |
| `/var/lib/iclass/` | `root:iclass`, 0750 | do root: o IClass não troca nada aqui (o grupo `iclass` só atravessa) |
| `/var/lib/iclass/app/` | `iclass:iclass`, 0750 | a única pasta em que o IClass escreve (`ReadWritePaths` do `iclass.service`) |
| `/var/lib/iclass/app/{dados,conteudo,cursos-arquivados}` | `iclass:iclass`, 0750 | as pastas de dados do IClass (`ICLASS_DATA_DIR`, `ICLASS_CONTENT_DIR`, `ICLASS_ARCHIVE_DIR`) |
| `/var/lib/iclass/backup-drive/` | `iclass-backup:iclass`, 2750 (setgid: o que o `iclass-backup` grava fica no grupo `iclass`, e o IClass lê) | situação da cópia (`estado.json`), `conferencia.json`, a pausa, a pasta de trabalho da restauração e o `cache` do rclone (0700) |
| `/etc/iclass/` | `root:iclass`, 0750 | |
| `/etc/iclass/iclass.env` | `root:iclass`, 0640 | a configuração (o instalador nunca grava por cima do que você mudou; troca só o endereço, o e-mail e o fuso quando você passa outros, e põe de volta as três pastas de dados, que são fixas) |
| `/etc/iclass/rclone/rclone.conf` | `iclass-backup`, 0600 (pasta 0700) | o acesso ao Google Drive e a senha da cifra (obscurecida) |
| `/etc/caddy/Caddyfile` | `root`, 0644 | gerado do modelo e conferido com `caddy validate` antes de entrar no lugar; o que existia antes fica em `Caddyfile.antes-do-iclass` |
| `/etc/systemd/system/iclass*.{service,timer}` | `root`, 0644 | as unidades |
| `/etc/apt/apt.conf.d/20auto-upgrades` e `52iclass-atualizacoes` | `root`, 0644 | atualizações automáticas de segurança (e o reinício automático às 03:30 quando o núcleo pede) |
| `/etc/apt/sources.list.d/iclass-rclone-24-04.sources` e `/etc/apt/preferences.d/iclass-rclone-24-04.pref` | `root`, 0644 | só no Ubuntu 22.04: o rclone do Ubuntu 24.04 (veja abaixo) |
| `/run/iclass-admin/atualizar.lock` | `root:root` (pasta 0700) | a trava do `instalar.sh`, do `atualizar.sh`, do `restaurar-do-drive.sh`, do `configurar-drive.sh` e do `copia-fora-da-nuvem.sh` (um por vez; o `--listar` não pega; some quando o servidor reinicia; um link no lugar dela é recusado). Numa pasta só do root: no `/run/lock`, que todo usuário grava, qualquer um (o `caddy`, por exemplo) criaria a trava antes e seguraria todas as atualizações |
| `/var/log/iclass/` | `root:root`, 0750 | `atualizar.log` e `restaurar-do-drive.log`: a saída desses scripts, também quando a conexão do SSH cai no meio. Rodados todo mês e guardados por um ano (`/etc/logrotate.d/iclass`, gravado pelo `instalar.sh`; `copytruncate`, porque o script pode estar escrevendo) |

Usuários de sistema (sem senha, shell `/usr/sbin/nologin`):

- `iclass`: roda o IClass. Escreve só em `/var/lib/iclass/app` (as três pastas de dados). O `HOME` dele é `/nonexistent` (no `useradd`, no `Environment=HOME=` do `iclass.service` e nos passos do Node dos scripts, `iclass_node`): o Node carrega `~/.node_modules` em toda partida, e com o `HOME` numa pasta em que o IClass grava, quem o invadisse uma vez plantaria código ali e continuaria dentro depois de atualizar. Um servidor instalado antes disso fica com o `HOME` antigo no `/etc/passwd` (o usuário já existe e o `useradd` não roda de novo), mas o IClass e os scripts usam `/nonexistent` mesmo assim (o Node lê o `HOME` do ambiente, não do `/etc/passwd`).
- `iclass-backup`: roda a cópia para o Drive. Está no grupo `iclass` (lê os backups, os uploads e as entregas, porque o IClass grava com `UMask=0027`), mas não escreve nas pastas do IClass. Só ele lê o `rclone.conf`: se o IClass (que fica na internet) for invadido, quem invadiu não leva o acesso ao Drive nem a senha da cifra.

Firewall (ufw): entrada fechada, menos SSH, 80/tcp, 443/tcp e 443/udp (HTTP/3 do Caddy). As portas do SSH são a 22, as que o próprio `sshd -T` diz (o `SSH_CONNECTION` da sessão quase nunca chega, porque o `sudo` o apaga; quando chega, entra também) e as de `--porta-ssh`; se nenhuma der para descobrir e o ufw estiver desligado, o instalador **não** liga o firewall e pede `--porta-ssh`, para nunca trancar ninguém do lado de fora. O SSH entra com `ufw limit` (quem tenta 6 vezes em 30 s fica de fora por um tempo). A porta do IClass (3000) fica fechada: ele só escuta em `127.0.0.1`. Regra que já existia e não é do IClass não é apagada: o instalador avisa e diz como apagar.

SSH: o instalador não muda a configuração do SSH (quem ainda entra com senha ficaria trancado do lado de fora). Pelo `sshd -T`, ele avisa quando o SSH aceita senha (`passwordauthentication yes`) ou root com senha (`permitrootlogin yes`); o `docs/SERVIDOR.md`, "Proteger o SSH", mostra como desligar depois de conferir a chave.

Por que `/var/lib/iclass/app`: o "Restaurar backup" da tela Sistema troca uma pasta de dados por outra criando a pasta de preparo ao lado dela (`<pasta-mãe>/.iclass-restauracao-<id>-<nome>`, `backend/utils/backup.js`, `swapFolder`) e renomeando. Isso só funciona com a pasta-mãe gravável e no mesmo ponto de montagem. No systemd, cada `ReadWritePaths` vira uma montagem separada e o resto fica só para leitura (`ProtectSystem=strict`): com uma linha por pasta de dados, a restauração pela tela falharia. Por isso as três ficam juntas em `app/`, e o `ReadWritePaths` é só `app/`. A situação da cópia para o Drive fica fora (o IClass só lê). O `servidor-restaurar-tela.test.js` restaura um backup completo com as pastas montadas como a unidade monta. Uma instalação de teste feita antes disso (dados direto em `/var/lib/iclass`) é movida para `app/` pelo `instalar.sh`, com o IClass desligado; nada é apagado.

O root nunca segue um link numa pasta que outro usuário controla (o `iclass` controla `app/` e tudo dentro; o `iclass-backup`, `backup-drive/` e `/etc/iclass/rclone`). Um dono pode trocar a qualquer hora uma pasta ou um arquivo dele por um link para `/etc/shadow`; um `chown`, `chmod` ou `>` do root ali mudaria o arquivo do sistema. Por isso (funções do `comum.sh`):

- `iclass_pasta` (pasta numa pasta-mãe do root) recusa um link e usa `chown -h`;
- `iclass_pasta_do_usuario` e `iclass_arquivo_do_usuario` (dentro das pastas dos usuários) recusam um link (e um arquivo com outro nome no disco, link duro); quem cria e muda o modo é o próprio dono (`runuser`); o root só faz `chown -h`, e só quando o dono está errado;
- `iclass_gravar_como` grava como o dono (arquivo provisório renomeado: um link no lugar é trocado, nunca seguido): `conferencia.json`, `pausado`. O `rclone.conf` nasce vazio e fechado, criado pelo `iclass-backup`, e recebe as ligações por `tee -a` dele;
- a cópia dos uploads e entregas na restauração roda como `iclass`; o rclone sempre como `iclass-backup`.

Um link no lugar é recusado com a mensagem "... é um link (atalho) para outro lugar ...", que manda para a seção "Se o servidor foi invadido" do `docs/SERVIDOR.md`.

Rede do IClass: o `iclass.service` tem `IPAddressDeny=any` e `IPAddressAllow=localhost`. O IClass não faz pedidos para fora; com isso, mesmo invadido, ele não manda dados para fora nem alcança outra máquina, e só conversa com o Caddy e os scripts do próprio servidor.

Caddy: `admin off` no bloco global. A API de administração do Caddy (por padrão em `localhost:2019`, sem senha) deixaria qualquer programa do servidor, inclusive um IClass invadido, trocar o site (ler senhas, desligar o https). Sem ela, o `systemctl reload caddy` não funciona: o instalador usa `systemctl restart caddy`, e uma mudança à mão no Caddyfile vale com `sudo systemctl restart caddy` (o site fica fora por um instante). No repasse, o Caddy tira o `X-Real-IP` e o `Forwarded` que o visitante mandar (o IClass usa o endereço da conexão, que o Caddy põe no `X-Forwarded-For`), e a resposta sai sem `Server` e sem `X-Powered-By`, também nas respostas de erro do próprio Caddy (`handle_errors` com o mesmo trecho de cabeçalhos; com o IClass fora, 502 a 504, uma frase em português). Sem registro de acesso; o registro do próprio Caddy (o journal: certificado e erros, como o 502 de toda atualização) passa por um filtro (`log default` com `format filter`) que tira o endereço pedido (pode ter a chave de acesso de um arquivo), os cabeçalhos (as sessões) e o IP de quem pediu. O Caddyfile também responde 404 para `/api/system/control` e `/api/system/control/*`: a rota de controle do IClass é só para os scripts, que falam direto com `127.0.0.1:3000` (atrás do Caddy todo pedido chega do `127.0.0.1`; o token continua sendo a proteção de verdade, e isto é uma porta a menos). O Caddyfile novo passa pelo `caddy validate` antes de entrar no lugar: um inválido não derruba o site que já estava no ar. O que vai para o Caddyfile é conferido antes: o e-mail (`--email`) só com os caracteres de um e-mail comum (letras, números, `.`, `_`, `%`, `+` e `-`; um `&` viraria o texto trocado no `${a//b/c}` do bash 5.2, e chaves ou aspas mudariam o Caddyfile) e o `PORT` do `iclass.env` só um número de porta (1 a 65535); fora disso, sai com 2 sem mudar o site.

## Por que o Caddy vem de onde vem

- **Ubuntu 24.04: o pacote `caddy` do próprio Ubuntu**, do componente `universe`: mantido pela comunidade do Ubuntu, não pela Canonical (sem a manutenção garantida do `main`). As correções de segurança, quando saem, chegam pelo `noble-security`, que as atualizações automáticas do Ubuntu já instalam (o `caddy 2.6.2-6ubuntu0.24.04.x` é desse canal), mas podem demorar mais que as do repositório do Caddy. Não entra chave nem repositório de fora no servidor. A versão (2.6) é mais antiga que a do site do Caddy, mas tem tudo o que o IClass usa: HTTPS automático com renovação, `reverse_proxy` com `X-Forwarded-*`, `header_up` e `header`.
- **Ubuntu 22.04: o repositório oficial do Caddy** (`dl.cloudsmith.io/public/caddy/stable`, o caminho de caddyserver.com/docs/install), porque o 22.04 não tem o pacote `caddy`. A chave baixada só entra no apt se a impressão digital da chave principal for `65760C51EDEA2017CEA2CA15155B6D79CA56EA34` ("Caddy Web Server <contact@caddyserver.com>", subchave de assinatura `ABA1F9B8875A6661`), conferida num `GNUPGHOME` provisório (`gpg --show-keys`); outra chave é recusada sem instalar nada de lá. A chave que já está no lugar é conferida a cada instalação e, se não for essa, é baixada e conferida de novo. O instalador acrescenta esse repositório às atualizações automáticas (`Origins-Pattern` com `site=dl.cloudsmith.io`).
- `ICLASS_CADDY_ORIGEM=ubuntu` ou `oficial` força uma das duas.

Por isso o `docs/SERVIDOR.md` recomenda o Ubuntu 24.04.

## O rclone no Ubuntu 22.04

O rclone do Ubuntu 22.04 (1.53) é antigo demais para o Google Drive de hoje (o `configurar-drive.sh` recusa rclone anterior ao 1.56). No 22.04, o instalador traz o rclone do Ubuntu 24.04 (1.60), do próprio arquivo do Ubuntu, conferido pela chave do Ubuntu que já está no servidor:

- `/etc/apt/sources.list.d/iclass-rclone-24-04.sources`: `noble`, `noble-updates` e `noble-security`, só o componente `universe`, `Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg`;
- `/etc/apt/preferences.d/iclass-rclone-24-04.pref`: `rclone` do `noble` com prioridade 600 (o candidato) e o resto do `noble` com 100 (nunca instalado nem atualizado sozinho: só o rclone vem de lá). Prioridade 100, e não negativa, para não atrapalhar uma futura passagem do servidor para o 24.04 (`do-release-upgrade`);
- o `52iclass-atualizacoes` acrescenta `origin=Ubuntu,archive=noble-security` às origens das atualizações automáticas. Como o `unattended-upgrades` só instala a versão candidata do apt, isso só alcança o rclone: os outros pacotes do `noble` ficam com prioridade 100 e nunca são candidatos;
- o rclone do 24.04 é um programa Go, sem dependência de bibliotecas do 24.04 (só da `libc6`, que o 22.04 já tem).

Num servidor que já passou para o 24.04, o instalador apaga esses dois arquivos. Se o rclone instalado ainda for anterior ao 1.56 (por exemplo, sem acesso ao archive.ubuntu.com), o instalador avisa no meio e no fim que o backup no Google Drive ainda não funciona.

## Atualizar e voltar

`atualizar.sh --pacote <zip novo>`: uma atualização por vez (trava em `/run/iclass-admin/atualizar.lock`, a mesma do instalar e do restaurar). Recusa versão igual ou mais antiga e recusa com prova em andamento: lê `provasEmAndamento` de `GET /api/system/control/status` com o token de `dados/runtime/control.token`. O token é lido como o usuário `iclass` (`runuser -u iclass -- cat`), um link no lugar dele é recusado e só um token com a forma certa (64 hexadecimais) vai para o cabeçalho, por um arquivo (`curl -H @arquivo`), nunca na linha de comando: um IClass invadido não consegue fazer o root ler outro arquivo e mandar para ele. `--mesmo-com-prova` passa por cima; sem resposta da rota, avisa e segue.

Depois, com o IClass ainda ligado: instala a versão nova ao lado e, se o pacote trouxer `scripts/servidor/` (a partir do N8b), confere os scripts novos pela lista do `comum.sh` **novo** (lido num bash à parte: uma versão nova pode acrescentar ou renomear um script) e prepara a pasta `/opt/iclass/scripts.novos`. Pacote ou scripts incompletos são recusados aqui, sem desligar nada.

Então: para o IClass, faz o backup com a `backup-cli criar --dados --destino /var/lib/iclass/app/dados/backups` da versão atual (a pasta `backups` é criada como `iclass`), troca o `versao-atual.txt`, a pasta dos scripts (um `mv` da pasta inteira; a de antes fica em `scripts.anterior`) e as unidades do systemd (as de antes ficam em `unidades.anterior`), liga e espera o `/api/health` responder `"status":"ok"` com a versão nova (3 min; 15 min enquanto a fase for `backup-atualizacao` ou `migrando`; para antes se o systemd desistir). Sem resposta: volta para a versão, os scripts e as unidades de antes e restaura aquele backup com a `backup-cli restaurar --sim` da versão de antes (o banco da versão nova vai para `dados/quarentena`). Deu certo: apaga as cópias de antes e guarda só a versão atual e a anterior.

Uma falha no meio (um `trap` na saída sabe em que fase parou) nunca deixa o IClass desligado: antes de trocar, só liga de novo; no meio da troca, põe de volta a versão, os scripts e as unidades de antes e liga (os dados nem foram mexidos, porque a versão nova não chegou a ligar); depois de ligar a versão nova, faz a volta completa. Códigos de saída: 0 atualizado; 1 recusado, falhou ou foi interrompido, com o IClass na versão de antes; 3 voltou sozinho (também quando foi interrompido esperando a versão nova); 4 a volta também falhou (a mensagem diz o que fazer).

Conexão que cai e Ctrl+C (o `atualizar.sh` e o `restaurar-do-drive.sh`): o `SIGHUP` é ignorado, e a conexão do SSH que cai não para nada: o script vai até o fim (ou até a volta). A saída vai também para `/var/log/iclass/<script>.log` (por um `tee -p` que ignora os sinais: a tela que sumiu não derruba o script). O `SIGINT` (Ctrl+C) e o `SIGTERM` fazem o script parar no fim do passo em que está e seguir o caminho de uma falha (a volta, conforme a fase), com uma mensagem que diz o que ficou feito. Os passos do Node (backup e restauração pela `backup-cli`) rodam numa sessão à parte (`setsid -w`): o sinal do terminal não os corta no meio. Na restauração do banco (do `systemctl stop` ao fim da `backup-cli restaurar`), o sinal fica para o fim desse trecho. O `instalar.sh` não tem esse cuidado: ele é idempotente, e o certo depois de uma queda é rodar de novo.

Voltar de versão à mão, depois que a versão nova já está em uso, não está aqui de propósito: os dados gravados depois da atualização precisam da regra do `voltar-versao` do launcher (backup de agora, migrações), que fica para quando houver necessidade.

## Backup no Google Drive

Remotos do rclone (`/etc/iclass/rclone/rclone.conf`):

- `iclass-drive`: tipo `drive`, cliente OAuth próprio do Google (o cliente compartilhado do rclone não serve mais), `scope = drive.file` (o rclone só vê o que ele mesmo criou: a pasta `IClass-backup`).
- `iclass-cripto`: tipo `crypt` sobre `iclass-drive:IClass-backup`, nomes de arquivo e de pasta cifrados. Uma senha só (sem `password2`: a senha sorteada já tem 150 bits). A senha tem 30 letras e números (sem 0, 1, I e O), mostrada em 6 grupos de 5, uma vez, e confirmada pelo último grupo; é gravada já obscurecida direto no arquivo (nunca na linha de comando de um processo). O script nunca troca a senha: com a cifra já configurada, recusa (só `--religar` refaz a autorização do Google); e, sem a cifra, recusa sortear senha nova se a pasta `IClass-backup` do Drive já tiver arquivos (backups de outra senha misturados com os novos ficariam ilegíveis e fora da limpeza). Para começar do zero: renomear a pasta no Drive e apagar o `rclone.conf`.

`--religar --novo-cliente` pede de novo o ID e a chave do cliente (depois de `invalid_client`: chave trocada ou cliente apagado no Google Cloud); a cifra continua a mesma.

Nada pela metade: antes de mudar o `rclone.conf`, o `configurar-drive.sh` guarda uma cópia dele (`rclone.conf.antes`, feita pelo `iclass-backup`), que volta para o lugar se algo falhar ou se o script for interrompido (`SIGINT`, `SIGTERM`, `SIGHUP`) antes do fim. A cifra só entra no `rclone.conf` depois que a pessoa confirma o último grupo da senha (uma senha que ninguém anotou nunca cifra backup nenhum); no `--senha-anotada`, a configuração só fica depois que a senha confere com o Drive; no `--religar`, uma autorização que falha devolve a ligação de antes, com o cliente e o token de antes. No `--senha-anotada`, a pausa é gravada logo no começo, antes de qualquer pergunta; se a tentativa falhar e a configuração voltar a ser a de antes, a pausa que ela criou sai junto (uma pausa sem a cifra pararia a cópia para sempre). Interrompido depois de a senha conferir, o script diz que a ligação e a cifra ficaram feitas. Um por vez, com a trava do instalar, do atualizar e do restaurar.

A autorização do Google usa o servidor web local do rclone (`127.0.0.1:53682`) por um túnel do SSH (`ssh -L 53682:127.0.0.1:53682 ...`). O ID e a chave secreta do cliente vão direto para o `rclone.conf` (comando interno do bash) e o rclone só faz a autorização (`rclone config update iclass-drive config_refresh_token=true`): a chave nunca aparece na linha de comando de um processo. A saída do rclone, aqui e nos erros da cópia, passa por um filtro (`iclass_sem_segredos` no `comum.sh`) que esconde a chave, o token e a senha em todos os formatos que o rclone usa: as linhas da configuração (`chave = valor` do rclone 1.60, `- chave: valor` e `chave: valor` de outras versões), os pares `"access_token": "..."` e `refresh_token=...` das mensagens de erro, o pedido `rclone authorize "drive" "<base64>"` do modo sem navegador (o base64 leva o ID e a chave do cliente) e, em qualquer lugar, os formatos do Google (`eyJ...` com as partes do JWT, `GOCSPX-...`, `ya29....`, `1//...`).

Com `drive.file`, o Google só deixa o rclone ver o que foi criado pelo mesmo cliente OAuth (o mesmo projeto do Google Cloud). Num servidor novo, para restaurar, use o mesmo ID e a mesma chave do cliente: com outro projeto, a pasta `IClass-backup` de antes fica invisível (o `--senha-anotada` recusa: "Não achei backups do IClass nesta conta Google", e nada fica ligado nem pausado).

O que vai para o Drive, só copiando: `backups/` (só os `*.zip` e `*.zip.sha256`, com `--immutable`), `arquivos/uploads/` e `arquivos/entregas/` (fora dos ZIP automáticos; sem `.recebendo/`), e `substituidos/<data>/` (a versão de antes de um arquivo que mudou, pelo `--backup-dir`; `<data>` é a hora da cópia em que ela foi substituída). Nada deste servidor é apagado. No Drive, o `backup-drive.sh` apaga, sim, pela retenção abaixo (e só por ela).

A pasta de dados é do IClass, que fica na internet: um IClass invadido poderia trocar `dados/uploads` por um link para `/etc/iclass/rclone` e fazer o `iclass-backup` mandar o `rclone.conf` para o Drive. Por isso: uma pasta de origem que é (ou passa por) um link não é copiada (`realpath` igual ao caminho; com a própria `dados` trocada, nada vai); a cópia termina com `situacao: falhou`, etapa `arquivos` e a mensagem "Por segurança, não foi para o Google Drive: <pasta>..." (o que não passa por link foi copiado). O rclone nunca segue os links de dentro da pasta (sem `-L`/`--copy-links`/`--links`), não sai do disco dela (`--one-file-system`) e nunca manda um arquivo chamado `rclone.conf*` (`--filter`), o que vale também se a pasta for trocada entre a conferência e a cópia.

Retenção no Drive: `ICLASS_DRIVE_GUARDAR_DIAS` no `iclass.env` (padrão 90; 0 = para sempre), só quando o Drive tem pelo menos 3 backups mais novos que o prazo (backup parado nunca esvazia o Drive). Em `backups/`, apaga pela data do arquivo (a hora em que o IClass fez o backup, `--min-age`). Em `substituidos/`, apaga a pasta `<data>` inteira quando a `<data>` do nome (a hora em que a versão foi substituída) passou do prazo: a data do arquivo não serve, porque o `--backup-dir` guarda a data original, e a versão de antes de um arquivo antigo sairia do Drive na mesma hora em que entrou. O que sai do Drive vai para a lixeira do Google Drive (30 dias). `arquivos/` nunca é apagado no Drive. A cópia de `backups/` só manda arquivos dentro do prazo (`--max-age`), para o que já saiu não voltar.

O limite: para cifrar sozinho, o servidor guarda a senha da cifra no `rclone.conf` (obscurecida, o que só esconde de quem olha por cima: o `rclone reveal` desfaz). Quem for root no servidor lê a senha e o token do Drive: abre os backups e pode apagar a pasta `IClass-backup`. Pior: com a senha, ele também pode trocar os backups do Drive (e o que está em `substituidos/`) por outros, cifrados com a mesma senha. O `docs/SERVIDOR.md` manda guardar uma cópia fora da nuvem todo mês (pendrive) e, depois de uma invasão, preferir a cópia do pendrive de antes da invasão e trocar a senha da cifra numa pasta nova do Drive ("Se o servidor foi invadido"). Para cortar o acesso do servidor invadido ao Google, o certo é trocar a chave secreta do cliente OAuth no Google Cloud, **não** tirar o acesso do app na conta Google: com `drive.file`, tirar o acesso revoga a autorização por arquivo (a documentação do rclone: "File authorization is revoked when the user deauthorizes the app"), e o app, mesmo autorizado de novo, não vê mais nada do que criou antes. Se isso acontecer, os arquivos continuam no Drive: o `docs/SERVIDOR.md` ensina a baixar a pasta pelo site do Drive e decifrar com o rclone (remoto `:crypt` na linha de comando, sem `rclone.conf`).

Servidor novo (para restaurar): `configurar-drive.sh --senha-anotada` pede a senha anotada, confere que ela abre a pasta `backups` do Drive (pasta `IClass-backup` vazia ou ilegível: recusa) e cria a pausa (`/var/lib/iclass/backup-drive/pausado`): a cópia não manda os backups do IClass vazio até o `restaurar-do-drive.sh` terminar (senão eles virariam "o mais recente").

A pausa nunca fica em silêncio: com ela, o `backup-drive.sh` não copia nada, grava `situacao: pausado` com a data da pausa e o jeito de tirar, escreve `ATENÇÃO: ...` no erro (o journal do `iclass-backup-drive`) e sai com 3 (o timer mostra a unidade como falha). O `restaurar-do-drive.sh --listar`/`--so-conferir`, o `configurar-drive.sh --religar` e o fim do `instalar.sh` avisam dela também. Quem restaurou de outro jeito (tela Sistema, pendrive, backup do Windows) tira com `backup-drive.sh --retomar`: mostra a data do backup mais novo do servidor, pede `RETOMAR` digitado (`--sim` não pergunta) e copia na hora. O `configurar-drive.sh` sem opção (começo do zero) também tira.

### Situação da última cópia (para a tela Sistema, N10)

`/var/lib/iclass/backup-drive/estado.json` (caminho também em `ICLASS_DRIVE_ESTADO` no `iclass.env`), dono `iclass-backup`, grupo `iclass`, 0640: o IClass lê. Gravado no fim de toda execução, também quando ela falha no meio:

```json
{
  "formato": 1,
  "situacao": "ok",
  "mensagem": "Cópia feita: 12 backup(s) no Google Drive.",
  "ultimaTentativaEm": "2026-12-06T07:31:02Z",
  "ultimoSucessoEm": "2026-12-06T07:31:10Z",
  "etapa": null,
  "ultimoBackupLocal": "automatico_dados_2026-12-06T03-02-11-120Z.zip",
  "backupsNoDrive": 12,
  "guardarDias": 90,
  "duracaoSegundos": 8
}
```

- `situacao`: `ok`, `falhou`, `nao-configurado` (o `configurar-drive.sh` ainda não rodou) ou `pausado` (servidor novo esperando a restauração; a `mensagem` diz desde quando e como tirar a pausa).

Códigos de saída do `backup-drive.sh`: 0 copiou (ou não está configurado); 1 a cópia falhou (ou o `--retomar` foi cancelado); 2 uso errado; 3 pausada (nada foi copiado).
- `mensagem`: em português, para mostrar como está (diz o que fazer nos casos conhecidos: autorização do Google vencida, cliente OAuth que não vale mais, Drive cheio, sem conexão, backup local que mudou, pasta recusada por ser um link). Num erro desconhecido, a última linha de erro do rclone, passada pelo filtro de segredos, e onde ver o resto (`journalctl -u iclass-backup-drive`).
- `ultimoSucessoEm`: a última cópia que deu certo (fica quando a de agora falha); `null` se nunca deu.
- `etapa`: onde falhou (`configuracao`, `backups`, `arquivos`, `retencao`), ou `null`.
- `ultimoBackupLocal`: o ZIP mais novo deste servidor; `backupsNoDrive`: quantos ZIP há no Drive (`null` quando não deu para contar).
- Horários em UTC (ISO 8601).

`/var/lib/iclass/backup-drive/conferencia.json`: a última conferência ou restauração pelo `restaurar-do-drive.sh` (`em`, `arquivo`, `resultado` `ok`/`falhou`, `restaurado` `true`/`false`).

## Restaurar

`restaurar-do-drive.sh` (um por vez, com a trava do instalar e do atualizar; o `--listar` roda junto) baixa com `rclone copyto` como `iclass-backup`, numa pasta de trabalho criada por ele (o crypt decifra e recusa arquivo adulterado; os erros do rclone passam pelo filtro de segredos), confere o `.sha256` (lido e calculado como `iclass-backup`) e roda a `backup-cli verificar` da versão instalada. Com `--so-conferir` para aí. Senão, recusa com prova em andamento, como o "Restaurar um backup" do launcher do Windows (a mesma leitura do token do `atualizar.sh`; `--mesmo-com-prova` passa por cima), pede RESTAURAR, para o serviço e chama a restauração do próprio IClass: a mesma `backend/scripts/backup-cli.js restaurar <zip> --sim` que o `launcher.js restaurar` usa no Windows. O launcher não é usado aqui porque, depois de restaurar, ele liga o supervisor por conta própria; no servidor quem liga é o systemd. Depois traz do Drive os uploads e as entregas que faltam (nunca troca um arquivo que já existe), liga o IClass e tira a pausa.

A cópia dos arquivos para a pasta de dados roda como o usuário `iclass` (`runuser -u iclass`, função `iclass_copiar_o_que_falta` do `comum.sh`), nunca como root: a pasta de dados é do IClass, que fica na internet, e um link que um IClass invadido plantasse ali (para `/etc`, por exemplo) só levaria aonde o próprio `iclass` já escreve. Um link no lugar de um arquivo (mesmo quebrado) é pulado. Um arquivo que não copia (disco cheio, pasta que é um link quebrado) não para os outros: no fim o script avisa, sai com 1 e diz para rodar o `--so-arquivos` depois de resolver. Se algo falhar depois de desligar o IClass, um `trap` na saída liga ele de novo e diz o que ficou feito (banco restaurado ou não). Se a conexão cair só nos arquivos, o banco já está restaurado e o `--so-arquivos` completa (com o IClass ligado, sem mexer no banco).

O fim da saída da `backup-cli restaurar` fala do menu do Windows ("Agora abra o IClass de novo", opção [7]); no servidor, o próprio `restaurar-do-drive.sh` liga o IClass, e a senha do administrador se redefine pelo `backend/scripts/reset-admin-password.js` da versão instalada, com o serviço parado (comandos em `docs/SERVIDOR.md`, "Esqueci a senha do administrador").

## Cópia fora da nuvem (pendrive)

`copia-fora-da-nuvem.sh [--arquivo <nome.zip>] [--destino <arquivo.tgz>]` junta num `.tgz` o backup mais recente de `dados/backups` (o ZIP e o `.sha256`), `dados/uploads` e `dados/entregas`, para o pendrive do mês (`docs/SERVIDOR.md`, "Cópia fora da nuvem"). A pasta de dados é do IClass, que fica na internet, e um nome de arquivo plantado ali não pode virar opção de comando do root (um `tar --checkpoint-action=exec=...` rodaria como root) nem passar por "o backup mais novo":

- o backup é escolhido pelo carimbo do nome (o mesmo de `iclass_carimbo_backup`), só entre nomes de `[A-Za-z0-9._-]` terminados em `.zip` e com o carimbo até um dia à frente de agora; a data do arquivo no disco não conta. O que fica de fora (nome fora do padrão, "do futuro", link) é avisado como sinal de invasão;
- o escolhido é conferido antes: a soma `.sha256` (lida e calculada como `iclass`) e a `backup-cli verificar` da versão instalada; se não conferir, nada é gravado;
- o `tar` roda como `iclass` (lê só o que o IClass lê), com `--one-file-system`, sem seguir link e com os nomes depois de `--`; a saída vai por um cano e é gravada (arquivo provisório renomeado, 0600) por quem rodou o `sudo`, na pasta dele (padrão: `iclass-fora-da-nuvem.tgz` no `HOME` do `SUDO_USER`).

Um por vez, com a trava do instalar. Códigos de saída: 0 pronto; 1 falhou (nada gravado); 2 uso errado. A cópia não é cifrada (tem os dados dos alunos): o `docs/SERVIDOR.md` manda guardar o pendrive trancado.

## Modo de simulação (testes)

`--simular` (ou `ICLASS_SIMULAR=1`) com `ICLASS_RAIZ=<raiz de teste>` e `ICLASS_SIM_BIN=<pasta dos comandos falsos>` antes no `PATH`. Todo caminho do servidor fica debaixo da raiz de teste (também o `/run/iclass-admin` e o `/var/log/iclass`), não precisa ser root, e o script recusa rodar se algum comando que mexe no sistema (`systemctl`, `apt-get`, `ufw`, `caddy`, `useradd`, `groupadd`, `usermod`, `getent`, `chown`, `timedatectl`, `runuser`, `curl`, `sshd`, e `gpg` no caminho do 22.04) não for o falso. Os falsos são simples: o `runuser` roda o comando sem trocar de usuário e o `chown` não faz nada (dono e permissões de verdade só no servidor); o `caddy validate` confere só o básico do Caddyfile. O `rclone` pode ser o de verdade: com `ICLASS_DRIVE_TESTE_PASTA`, o `configurar-drive.sh` troca o Google Drive por uma pasta (remoto `alias`) e a cifra é a de verdade. Para os testes da restauração, um `rclone` falso (`rcloneLocal`) faz o papel do Drive sem cifra (uma pasta). O desastre de ponta a ponta e os testes do `configurar-drive.sh` e do `backup-drive.sh` usam o rclone de verdade, que é exigido fora do Windows (como o `unzip` e o `shellcheck`): sem ele, esses testes falham em vez de pular. Os testes de interrupção mandam o sinal ao grupo inteiro do script (como o terminal faz), com o `systemctl stop` e a `backup-cli` falsos demorando o bastante para o sinal chegar no meio. Os testes ficam em `test/backend/servidor-*.test.js` (comandos falsos em `test/backend/fixtures/servidorSimulacao.js`). Como o `chown` e o `runuser` da simulação são falsos, um teste à parte roda as funções de pasta e arquivo do `comum.sh` com o `chown` de verdade e um arquivo do root de verdade: como root, o `nobody` faz o papel do dono (com o `runuser` de verdade); sem root, o próprio usuário faz esse papel (com um `runuser` que só roda como ele) e o "arquivo do root" é o `/etc/passwd`. O teste da restauração pela tela emula as montagens da unidade com `unshare -m` (root), pela permissão das pastas (sem root) ou com o filho como `nobody` (root sem `unshare`). Fora do Windows, nenhum teste do servidor pula: o que faltar (rclone, unzip, shellcheck, runuser) faz o teste falhar dizendo o quê. Variáveis só para os testes: `ICLASS_SAUDE_LIMITE`, `ICLASS_SAUDE_LIMITE_DADOS` e `ICLASS_SAUDE_INTERVALO` (segundos da espera pelo `/api/health`).

## O que só se confere num servidor de verdade

O que depende de systemd, Caddy, ufw, apt, Let's Encrypt e Google não roda no contêiner dos testes: a unidade com o endurecimento (`systemd-analyze security iclass`, e o IClass funcionando com o `IPAddressDeny`), o certificado, o `admin off`, o 404 da rota de controle, as respostas de erro sem `Server` e o filtro do registro (sem o endereço pedido nem as sessões, no 502 de uma atualização) no Caddy, o `logrotate`, o firewall (`ufw limit`) e o `sshd -T`, a regra do apt do rclone no 22.04 (`apt-cache policy rclone`, `unattended-upgrade --dry-run`), a autorização do Google pelo túnel, a cópia para o Drive de verdade e as proteções do núcleo contra link (`fs.protected_symlinks` e `fs.protected_hardlinks` ligados, o padrão do Ubuntu). A lista para conferir está no fim do `docs/SERVIDOR.md` ("Conferência depois de instalar").

## Antes de usar num servidor

O instalador recusa um pacote sem o modo servidor (`backend/utils/serverMode.js` ligado no `server.js`): sem ele, o IClass atrás do Caddy trataria todo visitante como "este computador". O pacote para Linux com `scripts/servidor/` dentro sai do `montar-pacote.js` a partir do N8b. Com o pacote trazendo `scripts/servidor/`, o `instalar.sh` confere que os scripts que estão rodando são os de dentro do pacote (um `instalar.sh` de um pacote mais antigo gravaria scripts e unidades antigos por cima) e recusa sem mudar nada; `--forcar` passa por cima. Rodando de `/opt/iclass/scripts`, não confere (não copia scripts por cima). Monte o pacote no Linux: num clone do Windows com `core.autocrlf`, os `.sh` sairiam com CRLF e o bash não os roda.
