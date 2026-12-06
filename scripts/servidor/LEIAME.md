# Scripts do servidor do IClass (modo servidor)

Fase 4, trilha N, subetapa N8a. Estes scripts instalam e mantêm o IClass num servidor Linux alugado (Ubuntu), atrás do Caddy com HTTPS, com backup cifrado no Google Drive. O passo a passo para quem instala (do aluguel do servidor até a restauração testada) está em `docs/SERVIDOR.md`; aqui fica o que é técnico.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `instalar.sh` | Instalação (e reinstalação idempotente) a partir do `IClass-<versão>-linux-x64.zip` com o `.sha256` ao lado. |
| `atualizar.sh` | Troca de versão com backup antes e volta automática se o `/api/health` não responder. |
| `configurar-drive.sh` | Liga o rclone ao Google Drive (cliente OAuth próprio, escopo `drive.file`) e cria a cifra (crypt). |
| `backup-drive.sh` | A cópia cifrada para o Drive (o timer chama duas vezes por dia). |
| `restaurar-do-drive.sh` | Baixa, decifra, confere e restaura um backup do Drive (ou só confere, `--so-conferir`; ou só traz os arquivos que faltam, `--so-arquivos`). |
| `iclass-iniciar.sh` | O `ExecStart` do `iclass.service`: lê o `versao-atual.txt` e liga o supervisor do IClass com o Node do pacote. |
| `comum.sh` | Funções comuns (carregado pelos outros; não roda sozinho). |
| `iclass.service` | Unidade do systemd do IClass, com endurecimento. |
| `iclass-backup-drive.service` e `.timer` | Unidade e horário da cópia para o Drive. |
| `Caddyfile.modelo` | O site no Caddy: HTTPS automático e repasse para `127.0.0.1:3000`. |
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
| `/var/lib/iclass/` | `iclass:iclass`, 0750 | |
| `/var/lib/iclass/{dados,conteudo,cursos-arquivados}` | `iclass:iclass`, 0750 | as pastas de dados do IClass (`ICLASS_DATA_DIR`, `ICLASS_CONTENT_DIR`, `ICLASS_ARCHIVE_DIR`) |
| `/var/lib/iclass/backup-drive/` | `iclass-backup:iclass`, 2750 (setgid: o que o `iclass-backup` grava fica no grupo `iclass`, e o IClass lê) | situação da cópia (`estado.json`), `conferencia.json`, a pausa |
| `/etc/iclass/` | `root:iclass`, 0750 | |
| `/etc/iclass/iclass.env` | `root:iclass`, 0640 | a configuração (o instalador nunca grava por cima do que você mudou; troca só o endereço, o e-mail e o fuso quando você passa outros) |
| `/etc/iclass/rclone/rclone.conf` | `iclass-backup`, 0600 (pasta 0700) | o acesso ao Google Drive e a senha da cifra (obscurecida) |
| `/etc/caddy/Caddyfile` | `root`, 0644 | gerado do modelo; o que existia antes fica em `Caddyfile.antes-do-iclass` |
| `/etc/systemd/system/iclass*.{service,timer}` | `root`, 0644 | as unidades |
| `/etc/apt/apt.conf.d/20auto-upgrades` e `52iclass-atualizacoes` | `root`, 0644 | atualizações automáticas de segurança (e o reinício automático às 03:30 quando o núcleo pede) |

Usuários de sistema (sem senha, shell `/usr/sbin/nologin`):

- `iclass`: roda o IClass. Escreve só nas três pastas de dados.
- `iclass-backup`: roda a cópia para o Drive. Está no grupo `iclass` (lê os backups, os uploads e as entregas, porque o IClass grava com `UMask=0027`), mas não escreve nas pastas do IClass. Só ele lê o `rclone.conf`: se o IClass (que fica na internet) for invadido, quem invadiu não leva o acesso ao Drive nem a senha da cifra.

Firewall (ufw): entrada fechada, menos SSH (22 e a porta da sessão de onde o instalador rodou, para nunca trancar você do lado de fora; `--porta-ssh` acrescenta outra), 80/tcp, 443/tcp e 443/udp (HTTP/3 do Caddy). A porta do IClass (3000) fica fechada: ele só escuta em `127.0.0.1`. Regra que já existia e não é do IClass não é apagada: o instalador avisa e diz como apagar.

## Por que o Caddy vem de onde vem

- **Ubuntu 24.04: o pacote `caddy` do próprio Ubuntu.** As correções de segurança chegam pelo `noble-security`, que as atualizações automáticas do Ubuntu já instalam (o `caddy 2.6.2-6ubuntu0.24.04.x` é desse canal). Não entra chave nem repositório de fora no servidor. A versão (2.6) é mais antiga que a do site do Caddy, mas tem tudo o que o IClass usa: HTTPS automático com renovação, `reverse_proxy` com `X-Forwarded-*` e `header`.
- **Ubuntu 22.04: o repositório oficial do Caddy** (`dl.cloudsmith.io/public/caddy/stable`, o caminho de caddyserver.com/docs/install), porque o 22.04 não tem o pacote `caddy`. O instalador acrescenta esse repositório às atualizações automáticas (`Origins-Pattern` com `site=dl.cloudsmith.io`).
- `ICLASS_CADDY_ORIGEM=ubuntu` ou `oficial` força uma das duas.

Por isso o `docs/SERVIDOR.md` recomenda o Ubuntu 24.04. Outro motivo: o rclone do Ubuntu 22.04 (1.53) é antigo demais para o Google Drive de hoje; o `configurar-drive.sh` recusa rclone anterior ao 1.56 e diz para usar o 24.04 (que traz o 1.60).

## Atualizar e voltar

`atualizar.sh --pacote <zip novo>`: recusa versão igual ou mais antiga e recusa com prova em andamento (lê `provasEmAndamento` de `GET /api/system/control/status` com o token de `dados/runtime/control.token`; `--mesmo-com-prova` passa por cima; sem resposta da rota, avisa e segue). Depois: instala a versão nova ao lado, para o IClass, faz o backup com a `backup-cli criar --dados --destino /var/lib/iclass/dados/backups` da versão atual, troca o `versao-atual.txt`, liga e espera o `/api/health` responder `"status":"ok"` com a versão nova (3 min; 15 min enquanto a fase for `backup-atualizacao` ou `migrando`; para antes se o systemd desistir). Sem resposta: volta para a versão de antes e restaura aquele backup com a `backup-cli restaurar --sim` da versão de antes (o banco da versão nova vai para `dados/quarentena`). Deu certo: guarda só a versão atual e a anterior. Se o pacote trouxer `scripts/servidor/` (a partir do N8b), os scripts e as unidades são atualizados junto.

Voltar de versão à mão, depois que a versão nova já está em uso, não está aqui de propósito: os dados gravados depois da atualização precisam da regra do `voltar-versao` do launcher (backup de agora, migrações), que fica para quando houver necessidade.

## Backup no Google Drive

Remotos do rclone (`/etc/iclass/rclone/rclone.conf`):

- `iclass-drive`: tipo `drive`, cliente OAuth próprio do Google (o cliente compartilhado do rclone não serve mais), `scope = drive.file` (o rclone só vê o que ele mesmo criou: a pasta `IClass-backup`).
- `iclass-cripto`: tipo `crypt` sobre `iclass-drive:IClass-backup`, nomes de arquivo e de pasta cifrados. Uma senha só (sem `password2`: a senha sorteada já tem 150 bits). A senha tem 30 letras e números (sem 0, 1, I e O), mostrada em 6 grupos de 5, uma vez, e confirmada pelo último grupo; é gravada já obscurecida direto no arquivo (nunca na linha de comando de um processo). O script nunca troca a senha: com a cifra já configurada, recusa (só `--religar` refaz a autorização do Google); e, sem a cifra, recusa sortear senha nova se a pasta `IClass-backup` do Drive já tiver arquivos (backups de outra senha misturados com os novos ficariam ilegíveis e fora da limpeza). Para começar do zero: renomear a pasta no Drive e apagar o `rclone.conf`.

A autorização do Google usa o servidor web local do rclone (`127.0.0.1:53682`) por um túnel do SSH (`ssh -L 53682:127.0.0.1:53682 ...`). O ID e a chave secreta do cliente vão direto para o `rclone.conf` (comando interno do bash) e o rclone só faz a autorização (`rclone config update iclass-drive config_refresh_token=true`): a chave nunca aparece na linha de comando de um processo. A saída do rclone, aqui e nos erros da cópia, passa por um filtro (`iclass_sem_segredos` no `comum.sh`) que esconde a chave, o token e a senha.

Com `drive.file`, o Google só deixa o rclone ver o que foi criado pelo mesmo cliente OAuth (o mesmo projeto do Google Cloud). Num servidor novo, para restaurar, use o mesmo ID e a mesma chave do cliente: com outro projeto, a pasta `IClass-backup` de antes fica invisível (o `--senha-anotada` avisa que o Drive "ainda não tem backups").

O que vai para o Drive, só copiando: `backups/` (os ZIP e os `.sha256`, com `--immutable`), `arquivos/uploads/` e `arquivos/entregas/` (fora dos ZIP automáticos), e `substituidos/<data>/` (a versão de antes de um arquivo que mudou, pelo `--backup-dir`). Nada deste servidor é apagado.

Retenção no Drive: `ICLASS_DRIVE_GUARDAR_DIAS` no `iclass.env` (padrão 90; 0 = para sempre). Apaga de `backups/` e `substituidos/` o que passou do prazo, só quando o Drive tem pelo menos 3 backups mais novos que o prazo (backup parado nunca esvazia o Drive). O que sai do Drive vai para a lixeira do Google Drive (30 dias). `arquivos/` nunca é apagado no Drive. A cópia só manda arquivos dentro do prazo (`--max-age`), para o que já saiu não voltar.

Servidor novo (para restaurar): `configurar-drive.sh --senha-anotada` pede a senha anotada, confere que ela abre a pasta `backups` do Drive e cria a pausa (`/var/lib/iclass/backup-drive/pausado`): a cópia não manda os backups do IClass vazio até o `restaurar-do-drive.sh` terminar (senão eles virariam "o mais recente").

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

- `situacao`: `ok`, `falhou`, `nao-configurado` (o `configurar-drive.sh` ainda não rodou) ou `pausado` (servidor novo esperando a restauração).
- `mensagem`: em português, para mostrar como está (diz o que fazer nos casos conhecidos: autorização do Google vencida, Drive cheio, sem conexão, backup local que mudou).
- `ultimoSucessoEm`: a última cópia que deu certo (fica quando a de agora falha); `null` se nunca deu.
- `etapa`: onde falhou (`configuracao`, `backups`, `arquivos`, `retencao`), ou `null`.
- `ultimoBackupLocal`: o ZIP mais novo deste servidor; `backupsNoDrive`: quantos ZIP há no Drive (`null` quando não deu para contar).
- Horários em UTC (ISO 8601).

`/var/lib/iclass/backup-drive/conferencia.json`: a última conferência ou restauração pelo `restaurar-do-drive.sh` (`em`, `arquivo`, `resultado` `ok`/`falhou`, `restaurado` `true`/`false`).

## Restaurar

`restaurar-do-drive.sh` baixa com `rclone copyto` (o crypt decifra e recusa arquivo adulterado), confere o `.sha256` e roda a `backup-cli verificar` da versão instalada. Com `--so-conferir` para aí. Senão, pede RESTAURAR, para o serviço e chama a restauração do próprio IClass: a mesma `backend/scripts/backup-cli.js restaurar <zip> --sim` que o `launcher.js restaurar` usa no Windows. O launcher não é usado aqui porque, depois de restaurar, ele liga o supervisor por conta própria; no servidor quem liga é o systemd. Depois traz do Drive os uploads e as entregas que faltam (nunca troca um arquivo que já existe), liga o IClass e tira a pausa. Se a conexão cair só nos arquivos, o banco já está restaurado e o `--so-arquivos` completa (com o IClass ligado, sem mexer no banco).

O fim da saída da `backup-cli restaurar` fala do menu do Windows ("Agora abra o IClass de novo", opção [7]); no servidor, o próprio `restaurar-do-drive.sh` liga o IClass, e a senha do administrador se redefine pelo `backend/scripts/reset-admin-password.js` da versão instalada, com o serviço parado (comandos em `docs/SERVIDOR.md`, "Esqueci a senha do administrador").

## Modo de simulação (testes)

`--simular` (ou `ICLASS_SIMULAR=1`) com `ICLASS_RAIZ=<raiz de teste>` e `ICLASS_SIM_BIN=<pasta dos comandos falsos>` antes no `PATH`. Todo caminho do servidor fica debaixo da raiz de teste, não precisa ser root, e o script recusa rodar se algum comando que mexe no sistema (`systemctl`, `apt-get`, `ufw`, `caddy`, `useradd`, `groupadd`, `usermod`, `getent`, `chown`, `timedatectl`, `runuser`, `curl`, e `gpg` no caminho do 22.04) não for o falso. O `rclone` pode ser o de verdade: com `ICLASS_DRIVE_TESTE_PASTA`, o `configurar-drive.sh` troca o Google Drive por uma pasta (remoto `alias`) e a cifra é a de verdade. Os testes ficam em `test/backend/servidor-*.test.js` (comandos falsos em `test/backend/fixtures/servidorSimulacao.js`). Variáveis só para os testes: `ICLASS_SAUDE_LIMITE`, `ICLASS_SAUDE_LIMITE_DADOS` e `ICLASS_SAUDE_INTERVALO` (segundos da espera pelo `/api/health`).

## O que só se confere num servidor de verdade

O que depende de systemd, Caddy, ufw, apt, Let's Encrypt e Google não roda no contêiner dos testes: a unidade com o endurecimento (`systemd-analyze security iclass`), o certificado, o firewall, a autorização do Google pelo túnel e a cópia para o Drive de verdade. A lista para conferir está no fim do `docs/SERVIDOR.md` ("Conferência depois de instalar").

## Antes de usar num servidor

O instalador recusa um pacote sem o modo servidor (`backend/utils/serverMode.js` ligado no `server.js`): sem ele, o IClass atrás do Caddy trataria todo visitante como "este computador". O pacote para Linux com `scripts/servidor/` dentro sai do `montar-pacote.js` a partir do N8b. Monte o pacote no Linux: num clone do Windows com `core.autocrlf`, os `.sh` sairiam com CRLF e o bash não os roda.
