# IClass num servidor alugado: passo a passo

Este guia é para quem vai colocar o IClass na internet, num servidor alugado, sem precisar ser programador. Ele vai do aluguel do servidor até o teste de restauração do backup. Os comandos estão prontos para copiar e colar. Onde aparece `iclass.escola.com.br`, `voce@escola.com.br` ou `203.0.113.10`, troque pelo seu endereço, pelo seu e-mail e pelo IP do seu servidor.

A instalação no Windows, para usar só na rede da escola, continua igual. Este guia é só para o **modo servidor**: o IClass fica num servidor Linux, com o endereço `https://` da escola, e funciona na sala de aula e nas aulas online.

Os detalhes técnicos de cada script estão em `scripts/servidor/LEIAME.md`.

## Como fica montado

- **O servidor** é um computador alugado num provedor de nuvem, com Ubuntu (Linux). É nele que o IClass roda o tempo todo.
- **O Caddy** é o programa que atende a internet. Ele cuida do cadeado do `https://` sozinho: pede o certificado e renova antes de vencer. Ele repassa cada pedido para o IClass, que fica escondido no próprio servidor.
- **O firewall** só deixa entrar o SSH (para você administrar) e o site (portas 80 e 443). No SSH, quem tenta entrar muitas vezes seguidas fica de fora por um tempo.
- **O backup** é feito em duas partes. O IClass faz um backup por dia no próprio servidor. Duas vezes por dia, o servidor manda uma cópia **cifrada** para o seu Google Drive. A senha da cifra fica com você, fora do Drive. Sem ela, nem o Google, nem quem invadir a sua conta Google consegue abrir os backups.
- **As atualizações de segurança do Ubuntu** entram sozinhas, todo dia. Quando uma delas pede para reiniciar o servidor, ele reinicia às 03:30, e o IClass volta sozinho.

## Antes de começar: o que você vai precisar

- Um computador com Windows 10 ou 11. O PowerShell, que já vem no Windows, tem o `ssh` e o `scp`.
- Um domínio da escola (por exemplo, `escola.com.br`) e acesso ao painel onde se cria registro de DNS (no registro.br ou onde o domínio está).
- Uma conta Google para guardar os backups.
- O pacote do IClass para Linux: os dois arquivos `IClass-<versão>-linux-x64.zip` e `IClass-<versão>-linux-x64.zip.sha256`. O pacote do Windows não serve.
- Papel e caneta, e um gerenciador de senhas que **não** seja o da conta Google dos backups (por exemplo, Bitwarden, 1Password ou KeePassXC). O gerenciador do Chrome e o do Android guardam as senhas na própria conta Google: a senha da cifra ali ficaria na mesma conta dos backups, e quem invadisse a conta abriria os backups.
- De uma a duas horas, sem pressa, fora do horário de aula.

## Passo 1: escolher onde o servidor fica (decisão sua)

> **Esta escolha é sua.** O IClass não depende de um provedor específico. O que importa está abaixo.

O que pesar na escolha:

- **País.** O IClass guarda dados pessoais de alunos, muitos menores de idade (LGPD). Um servidor **no Brasil** (normalmente "região São Paulo" no painel do provedor) deixa os dados no país e responde mais rápido para os alunos. Servidor fora do Brasil costuma ser mais barato, mas os dados saem do país. Se escolher fora, registre o motivo.
- **Sistema:** Ubuntu **24.04 LTS** (recomendado). O 22.04 também funciona: o rclone dele (o programa da cópia para o Google Drive) é antigo demais, e o instalador traz o do Ubuntu 24.04 só para ele, do próprio repositório do Ubuntu. Arquitetura x86_64 (Intel ou AMD), **não** ARM.
- **Tamanho:** 1 processador (vCPU) e 2 GB de memória dão conta de uma escola (1 GB funciona, com folga menor). Disco de 25 GB ou mais. Um IP fixo (IPv4 público).
- **Conta no provedor** com verificação em duas etapas ligada. Quem entra nessa conta pode apagar o servidor.
- Um "snapshot" (cópia do disco inteiro) feito pelo provedor é uma proteção a mais e opcional. Ele não substitui o backup cifrado no Drive.

Registre a decisão aqui, quando tomar:

| | |
|---|---|
| Provedor | (a preencher) |
| País e região do servidor | (a preencher) |
| Tamanho (vCPU, memória, disco) | (a preencher) |
| Data da escolha e quem decidiu | (a preencher) |
| Motivo (por exemplo: dados no Brasil, preço, suporte) | (a preencher) |

### Entrar com chave SSH (recomendado)

A chave SSH é mais segura que senha. No PowerShell do seu computador:

```powershell
ssh-keygen -t ed25519
```

Aperte Enter para aceitar o lugar do arquivo. Escolha uma frase-senha, que protege a chave se alguém copiar o seu computador. Depois mostre a parte pública da chave:

```powershell
Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub
```

Na hora de criar o servidor, cole esse texto (começa com `ssh-ed25519`) no campo de chave SSH do provedor. Guarde uma cópia do arquivo `id_ed25519` (a parte privada) num pendrive guardado em lugar seguro: sem ele, só o painel do provedor deixa você entrar.

## Passo 2: entrar no servidor

Com o servidor criado, o provedor mostra o IP dele e o nome do usuário (`root` ou `ubuntu`, conforme o provedor). No PowerShell:

```powershell
ssh root@203.0.113.10
```

Na primeira vez, ele pergunta se confia no servidor: digite `yes`. Se o usuário for `ubuntu` e não `root`, os comandos deste guia já começam com `sudo`, que pede a senha do usuário (quando houver).

Atualize o sistema uma vez e reinicie:

```bash
sudo apt update && sudo apt upgrade -y && sudo reboot
```

Espere um minuto e entre de novo com o mesmo `ssh`.

## Passo 3: apontar o domínio para o servidor

No painel do seu domínio, crie um registro **A**:

| Tipo | Nome | Valor |
|---|---|---|
| A | `iclass` | o IP do servidor (ex.: `203.0.113.10`) |

Com isso, `iclass.escola.com.br` passa a levar ao servidor. Pode levar de alguns minutos a algumas horas para valer. Para conferir, no PowerShell:

```powershell
nslookup iclass.escola.com.br
```

Quando aparecer o IP do servidor, está pronto. O instalador também confere e avisa. Se o domínio ainda não estiver valendo na hora da instalação, não tem problema: o Caddy tenta o certificado de novo sozinho, até conseguir.

Se o provedor deu também um endereço IPv6 e você quiser usá-lo, crie um registro **AAAA** com ele. Na dúvida, fique só com o A.

## Passo 4: levar o pacote para o servidor

No PowerShell do seu computador, na pasta onde estão os dois arquivos do pacote (troque `3.2.0` pela versão que você tem):

```powershell
scp IClass-3.2.0-linux-x64.zip IClass-3.2.0-linux-x64.zip.sha256 root@203.0.113.10:~/
```

(Troque `root` pelo seu usuário, se for outro. Os arquivos vão para a pasta do usuário no servidor, o `~`.)

No servidor, tire os scripts de dentro do pacote:

```bash
sudo apt install -y unzip
unzip -o ~/IClass-3.2.0-linux-x64.zip 'scripts/servidor/*' -d ~/iclass-pacote
```

> Os scripts do servidor vêm dentro do pacote para Linux (na pasta `scripts/servidor`). Se o seu pacote ainda não tiver essa pasta, peça a quem montou o pacote: ela precisa ser montada no Linux, porque copiada de um Windows os scripts podem não rodar. Nunca instale o IClass no servidor pelo `git clone`: o pacote é conferido pelo `.sha256` e não leva dados de ninguém.

## Passo 5: rodar o instalador

```bash
sudo bash ~/iclass-pacote/scripts/servidor/instalar.sh \
  --pacote ~/IClass-3.2.0-linux-x64.zip \
  --dominio iclass.escola.com.br \
  --email voce@escola.com.br
```

O e-mail é para os avisos do certificado `https://`. O fuso da escola vem como `America/Sao_Paulo`; para outro, acrescente `--fuso America/Manaus` (por exemplo).

O firewall deixa aberta a 22 e a porta em que o SSH deste servidor escuta, que o instalador pergunta ao próprio SSH (`sshd -T`). Se ele não conseguir descobrir, não liga o firewall (para não trancar você do lado de fora) e pede para rodar de novo com `--porta-ssh <número>`: a porta que você usa no `ssh -p`, ou 22 se você entra sem dizer a porta.

O instalador mostra cada etapa. Ele instala os programas do Ubuntu, cria os usuários de sistema, cria as pastas, instala o IClass, grava a configuração, configura o Caddy e o firewall, e liga tudo. Leva de 3 a 10 minutos. No fim aparece:

```
O IClass 3.2.0 está no ar.
```

Se aparecer `ERRO:`, a própria mensagem diz o que fazer. Depois de resolver, rode o mesmo comando de novo. O instalador pode rodar quantas vezes for preciso: o que já está certo fica como está, inclusive o que você mudou na configuração (`/etc/iclass/iclass.env`).

Se o instalador avisar que o SSH aceita entrar com senha, faça a parte abaixo.

## Proteger o SSH

O SSH fica aberto para a internet, e robôs tentam adivinhar senhas o dia inteiro. Quem entra com a chave SSH (passo 1) não precisa de senha: desligue a entrada com senha. O instalador não faz isso sozinho, porque quem ainda entra com senha ficaria trancado do lado de fora.

1. **Confira que a chave funciona.** Deixe a janela do `ssh` de agora aberta. Abra **outra** janela do PowerShell e entre de novo:

   ```powershell
   ssh root@203.0.113.10
   ```

   Ela pode pedir a frase-senha da **chave** (a do passo 1). Se pedir a senha do **servidor**, pare aqui: a chave não está no servidor. Coloque a chave no campo de chave SSH do provedor (ou peça ajuda ao suporte dele) antes de continuar.
2. **Desligue a senha.** No servidor:

   ```bash
   printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' | sudo tee /etc/ssh/sshd_config.d/10-iclass.conf
   sudo sshd -t && sudo systemctl reload ssh
   ```

   O arquivo começa com `10-` para valer antes de outros que o provedor tenha posto na mesma pasta (no SSH, a primeira linha que aparece vale). O `root` continua entrando, só com a chave.
3. **Confira.** `sudo sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin)'` mostra `passwordauthentication no` e `permitrootlogin without-password`. Em outra janela do PowerShell, entre de novo com a chave **antes** de fechar a janela de agora.

Se um dia ficar trancado do lado de fora, o painel do provedor tem um "console" que entra no servidor sem SSH. Por ele, apague o arquivo (`sudo rm /etc/ssh/sshd_config.d/10-iclass.conf`) e rode `sudo systemctl reload ssh`.

## Passo 6: primeiro acesso

Abra `https://iclass.escola.com.br` no navegador. Tem que aparecer o cadeado. Se aparecer aviso de certificado, espere alguns minutos: o Caddy ainda está pedindo o certificado (veja o passo 3).

> **Ainda em definição.** No servidor não existe "este computador" (todos chegam pela internet). Por isso o primeiro acesso, para criar a primeira conta de administrador, é diferente do Windows: só quem tem acesso ao servidor pode fazê-lo. Esse jeito está sendo feito numa parte seguinte do modo servidor (N2), e este passo vai ser completado quando ela estiver pronta. Até lá, siga o que a tela pedir.

## Passo 7: criar o cliente OAuth do Google (para o backup)

O backup no Drive usa um "cliente OAuth" seu: uma autorização que o seu Google dá ao seu servidor, e só para a pasta que ele mesmo cria no Drive (permissão `drive.file`). O rclone, que faz a cópia, não tem mais um cliente compartilhado que sirva. Faça no computador, com calma.

1. Entre em <https://console.cloud.google.com> com a **conta Google dos backups**.
2. Crie um projeto: no alto da tela, clique na lista de projetos e depois em **Novo projeto**. Nome: `IClass Backup`. Clique em **Criar** e confira que ele ficou selecionado no alto.
3. Ligue a API do Drive: menu **APIs e serviços**, depois **Biblioteca**. Procure **Google Drive API** e clique em **Ativar**.
4. Configure a tela de permissão. O menu se chama **Google Auth Platform** (em versões antigas, **Tela de permissão OAuth**).
   - Nome do app: `IClass Backup`. E-mail de suporte e e-mail de contato: o seu.
   - Público (tipo de usuário): **Externo**.
   - Não precisa acrescentar escopos.
   - Em **Público-alvo**, clique em **Publicar app** e confirme (status **Em produção**). **Este item é importante.** Se o app ficar em "Teste", o Google derruba a autorização a cada 7 dias e o backup para. Como a permissão pedida é só a dos arquivos que o próprio app cria, o Google não pede verificação.
5. Crie o cliente em **Clientes** (ou **Credenciais**, depois **Criar credenciais**, depois **ID do cliente OAuth**).
   - Tipo de aplicativo: **App para computador**. Nome: `rclone IClass`. Clique em **Criar**.
6. Aparecem o **ID do cliente** (termina em `.apps.googleusercontent.com`) e a **Chave secreta do cliente**. Guarde os dois no gerenciador de senhas. Você vai precisar deles de novo para restaurar num servidor novo, e precisa ser **o mesmo cliente, do mesmo projeto**: com outro, o Google esconde a pasta dos backups antigos.

## Passo 8: ligar o backup no Google Drive

1. Saia do servidor (`exit`) e entre de novo **com o túnel**. O túnel leva a autorização do Google do seu navegador até o servidor:

   ```powershell
   ssh -L 53682:127.0.0.1:53682 root@203.0.113.10
   ```

2. Rode:

   ```bash
   sudo /opt/iclass/scripts/configurar-drive.sh
   ```

3. Cole o **ID do cliente** e aperte Enter. Depois cole a **chave secreta** e aperte Enter (ela não aparece enquanto você cola: é de propósito).
4. Aparece um link que começa com `http://127.0.0.1:53682/auth`. Copie e abra no navegador do **seu computador**. Entre na conta Google dos backups e clique em **Permitir**. Se o Google avisar que o app não foi verificado, clique em **Avançado** e continue: o app é o seu.
5. Aparece a **senha da cifra**, uma vez só, em 6 grupos de 5 letras e números:

   ```
   =================== SENHA DA CIFRA DOS BACKUPS ===================

           K7MQ2-XW9PA-3HTRE-...
   ```

   **Anote agora**, em papel e no gerenciador de senhas (não no da conta Google: veja "Antes de começar"). Para conferir, o script pede o último grupo. Sem essa senha, ninguém abre os backups, nem você. Ela não aparece de novo.
6. O script faz a primeira cópia. No seu Google Drive aparece a pasta **IClass-backup**, com nomes embaralhados dentro. É a cifra funcionando.

A partir daí, a cópia roda sozinha às 04:30 e às 16:30 (hora da escola).

## O que guardar fora do Drive (e onde)

| O quê | Onde guardar | Para quê |
|---|---|---|
| Senha da cifra (6 grupos de 5) | papel em lugar trancado **e** gerenciador de senhas fora da conta Google | abrir os backups (sem ela, eles não servem) |
| ID e chave secreta do cliente OAuth (passo 7) | gerenciador de senhas | ligar um servidor novo à mesma pasta do Drive |
| Senha da conta Google dos backups, com verificação em duas etapas | gerenciador de senhas | entrar no Drive |
| Acesso ao provedor do servidor, com verificação em duas etapas | gerenciador de senhas | criar, ver e apagar servidores |
| Chave SSH (`id_ed25519`) e a frase-senha dela | pendrive guardado e gerenciador de senhas | entrar no servidor |

Nunca guarde a senha da cifra no próprio Google Drive, num e-mail da mesma conta Google, nem no gerenciador de senhas do Google (o do Chrome ou do Android, que guarda as senhas na conta Google). Tudo isso fica na mesma conta dos backups: quem invadisse a conta teria os backups e a senha que os abre.

## Como o backup funciona

- Todo dia, o IClass faz um backup no servidor (banco de dados, conteúdo e cadastro dos alunos), em `/var/lib/iclass/dados/backups`. Antes de cada atualização, faz outro.
- Duas vezes por dia, o servidor manda para o Drive, já cifrados, os backups, os **arquivos enviados** ao IClass e os **trabalhos dos alunos**.
- Do servidor, nada é apagado pela cópia. No Drive, backups com mais de **90 dias** saem, mas só quando o Drive tem pelo menos 3 backups mais novos. O que sai vai para a lixeira do Drive, onde fica 30 dias. Para mudar o prazo, troque `ICLASS_DRIVE_GUARDAR_DIAS` em `/etc/iclass/iclass.env` (0 = guardar para sempre).
- Um arquivo enviado que mudou não se perde: a versão de antes fica na pasta `substituidos` do Drive.
- Para ver como está a última cópia:

  ```bash
  sudo cat /var/lib/iclass/backup-drive/estado.json
  ```

  `"situacao": "ok"` está tudo certo. Em `"mensagem"` aparece o que fazer quando algo dá errado. A tela Sistema do IClass vai mostrar isso também (parte N10).
- Para copiar agora, sem esperar o horário: `sudo /opt/iclass/scripts/backup-drive.sh`.

## Teste de restauração: todo mês

Backup que nunca foi testado não é backup. Uma vez por mês:

```bash
sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir
```

Ele baixa o backup mais recente do Drive, decifra, confere a soma e o conteúdo do backup, e **não mexe em nada** do IClass. No fim aparece "passou na conferência". Anote a data. Para ver todos os backups que estão no Drive: `sudo /opt/iclass/scripts/restaurar-do-drive.sh --listar`.

## Ensaio completo: a cada 6 meses (e antes de confiar no backup)

O teste de verdade é restaurar num servidor **separado**, como se o servidor da escola tivesse sumido. O servidor da escola fica ligado e não é tocado.

1. Alugue um segundo servidor pequeno, igual ao do passo 1, só por algumas horas.
2. Crie no DNS um registro A `teste-iclass` com o IP dele (passo 3).
3. Leve o pacote da **mesma versão** do servidor da escola (passo 4) e instale com `--dominio teste-iclass.escola.com.br` (passo 5).
4. Entre com o túnel (passo 8) e ligue o Drive **com a senha anotada**:

   ```bash
   sudo /opt/iclass/scripts/configurar-drive.sh --senha-anotada
   ```

   Use o **mesmo** ID e a mesma chave do cliente OAuth, e a mesma conta Google. O script confere se a senha abre os backups. Ele também deixa a cópia deste servidor pausada, para que o IClass vazio dele não vá para o Drive.
5. Desligue a cópia automática neste servidor de teste:

   ```bash
   sudo systemctl disable --now iclass-backup-drive.timer
   ```

6. Restaure o mais recente:

   ```bash
   sudo /opt/iclass/scripts/restaurar-do-drive.sh --ultimo
   ```

   Ele mostra o que tem no backup e pede para digitar `RESTAURAR`. Com prova em andamento, ele recusa antes de perguntar (restaurar desliga o IClass e volta os dados para os do backup); `--mesmo-com-prova` passa por cima.
7. Abra `https://teste-iclass.escola.com.br`, entre e confira: os alunos, as turmas, uma entrega recente, um arquivo enviado.
8. Apague o servidor de teste no painel do provedor e o registro `teste-iclass` do DNS.

Se algum passo falhar, o backup tem um problema: resolva antes de precisar dele.

## Atualizar o IClass

1. Leve o pacote novo para o servidor (passo 4, com a versão nova).
2. Fora do horário de aula, rode:

   ```bash
   sudo /opt/iclass/scripts/atualizar.sh --pacote ~/IClass-3.3.0-linux-x64.zip
   ```

- Com prova em andamento, ele recusa (os alunos perderiam alguns minutos). Espere a prova acabar. Em último caso, use `--mesmo-com-prova`.
- Ele confere o pacote (e os scripts do servidor que vêm nele) com o IClass ainda ligado. Pacote com problema é recusado sem desligar nada.
- Depois faz um backup, troca a versão e espera o IClass novo responder.
- Se a versão nova não responder, ele **volta sozinho** para a versão de antes, com os dados de antes da atualização, e avisa. Nada é apagado: o que a versão nova gravou fica em `/var/lib/iclass/dados/quarentena`.
- Se algo falhar no meio (disco cheio, por exemplo), ele também põe a versão de antes de volta e liga o IClass de novo.
- O servidor guarda a versão atual e a anterior. Os scripts do servidor também se atualizam com o pacote.

## Se o servidor cair

Comece pelo mais simples:

1. **O site não abre.** Teste do celular, fora do Wi-Fi da escola. Se não abre de lugar nenhum, entre no servidor (`ssh`) e veja:

   ```bash
   sudo systemctl status iclass caddy
   curl -s http://127.0.0.1:3000/api/health
   ```

   - `"status":"ok"` no `curl`: o IClass está bem. Se o site ainda não abre, olhe o Caddy (`sudo journalctl -u caddy -n 60`), o DNS (passo 3) e o firewall (`sudo ufw status`).
   - `"status":"starting"`: o IClass está ligando (por exemplo, atualizando os dados depois de uma atualização). Espere alguns minutos.
   - Nada responde: veja o motivo e tente religar:

     ```bash
     sudo journalctl -u iclass -n 60
     sudo systemctl restart iclass
     ```

2. **O servidor não responde nem ao `ssh`.** Veja no painel do provedor se ele está ligado e reinicie por lá. Se o provedor mostrar problema na região, espere ou abra um chamado.
3. **Disco cheio** (aparece "No space left on device" no `journalctl`). Veja com `df -h`. Os backups antigos do próprio servidor ficam em `/var/lib/iclass/dados/backups`, e o IClass apaga os antigos sozinho. Se for preciso, aumente o disco no painel do provedor.
4. **A cópia para o Drive falhou** (`"situacao": "falhou"` no `estado.json`). A `"mensagem"` diz o que fazer. Os casos mais comuns:
   - "O Google recusou o acesso": entre com o túnel (passo 8) e rode `sudo /opt/iclass/scripts/configurar-drive.sh --religar`. A senha da cifra continua a mesma.
   - "O Google Drive está sem espaço": libere espaço na conta, ou diminua o prazo dos backups.
5. **O servidor sumiu, foi apagado ou invadido.** Os dados estão no backup cifrado do Drive:
   1. Se houve invasão, antes de tudo: troque a senha da conta Google dos backups. Em <https://myaccount.google.com/permissions>, tire o acesso do "IClass Backup". No Google Cloud (passo 7), gere uma chave secreta nova para o cliente e guarde-a no lugar da antiga.
   2. Alugue um servidor novo (passo 1) e aponte o mesmo domínio para o IP novo (passo 3, trocando o valor do registro A).
   3. Instale a mesma versão, ou uma mais nova (passos 4 e 5).
   4. Faça como no ensaio: `configurar-drive.sh --senha-anotada` (com o mesmo cliente OAuth e a mesma conta Google) e depois `restaurar-do-drive.sh --ultimo`. **Aqui não desligue a cópia automática**: este é o servidor da escola. Ela volta sozinha depois da restauração.
   5. Os trabalhos dos alunos e os arquivos enviados também voltam do Drive. Se a conexão cair só nessa parte, ou o script avisar que algum arquivo não veio, rode `sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos`. Se algo falhar no meio da restauração, o script liga o IClass de novo e diz o que ficou feito.
   6. Todos vão precisar entrar de novo no IClass.

### Esqueci a senha do administrador

Com acesso ao servidor (o IClass fica fora do ar por alguns segundos):

```bash
sudo systemctl stop iclass
V=$(cat /opt/iclass/programa/versao-atual.txt)
cd / && sudo -u iclass /opt/iclass/programa/$V/node/node /opt/iclass/programa/$V/backend/scripts/reset-admin-password.js
sudo systemctl start iclass
```

Aparece uma senha temporária para o primeiro administrador. Para outra conta, ponha o e-mail dela no fim da terceira linha. No próximo login, o IClass pede uma senha nova.

## Conferência depois de instalar

Uma lista para conferir uma vez, depois da instalação, de preferência com alguém da área técnica. São as coisas que os testes automáticos do IClass não conseguem conferir, porque dependem de um servidor de verdade.

- [ ] `https://iclass.escola.com.br` abre com o cadeado. `http://iclass.escola.com.br` vai sozinho para o `https://`.
- [ ] `http://203.0.113.10:3000` (o IP com a porta do IClass) **não** abre de fora.
- [ ] `sudo ufw status` mostra só 22 (e a sua porta de SSH) como `LIMIT`, e 80 e 443 como `ALLOW`.
- [ ] Depois de "Proteger o SSH", entrar com senha é recusado: `ssh -o PubkeyAuthentication=no root@203.0.113.10` responde `Permission denied (publickey)`.
- [ ] A rota de controle do IClass não abre de fora: `curl -s -o /dev/null -w '%{http_code}\n' https://iclass.escola.com.br/api/system/control/status` mostra `404`.
- [ ] A administração do Caddy está desligada: no servidor, `curl -s http://127.0.0.1:2019/config/` não responde. (Por isso, depois de mudar o `/etc/caddy/Caddyfile` à mão, use `sudo systemctl restart caddy`; o `reload` não funciona.)
- [ ] `sudo systemctl status iclass caddy` mostra os dois `active (running)`.
- [ ] `systemctl list-timers iclass-backup-drive.timer` mostra o próximo horário da cópia.
- [ ] `sudo systemd-analyze security iclass` mostra nota boa (`OK` ou `MEDIUM`), e o IClass funciona com essas proteções. Confira: entrar, enviar um arquivo, fazer um backup pela tela Sistema.
- [ ] `sudo ls -l /etc/iclass` mostra `iclass.env` como `-rw-r----- root iclass`.
- [ ] `sudo unattended-upgrade --dry-run` termina sem erro. No Ubuntu 22.04, o Caddy e as correções de segurança do 24.04 (`noble-security`, só para o rclone) aparecem nas origens permitidas, e `apt-cache policy rclone` mostra o candidato vindo do `noble`.
- [ ] Depois do passo 8, `sudo cat /var/lib/iclass/backup-drive/estado.json` mostra `"situacao": "ok"`, e a pasta `IClass-backup` do Drive tem nomes embaralhados.
- [ ] Uma semana depois, o `estado.json` continua `"ok"`. Assim fica conferido que a autorização do Google não venceu com 7 dias (passo 7, item 4).
- [ ] `sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir` passa.
- [ ] O ensaio completo (acima) foi feito pelo menos uma vez.
