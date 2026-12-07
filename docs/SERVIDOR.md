# IClass num servidor alugado: passo a passo

Este guia é para quem vai colocar o IClass na internet, num servidor alugado, sem precisar ser programador. Ele vai do aluguel do servidor até o teste de restauração do backup. Os comandos estão prontos para copiar e colar. Onde aparece `iclass.escola.com.br`, `voce@escola.com.br` ou `203.0.113.10`, troque pelo seu endereço, pelo seu e-mail e pelo IP do seu servidor.

A instalação no Windows, para usar só na rede da escola, continua igual. Este guia é só para o **modo servidor**: o IClass fica num servidor Linux, com o endereço `https://` da escola, e funciona na sala de aula e nas aulas online.

Os detalhes técnicos de cada script estão em `scripts/servidor/LEIAME.md`.

## Como fica montado

- **O servidor** é um computador alugado num provedor de nuvem, com Ubuntu (Linux). É nele que o IClass roda o tempo todo.
- **O Caddy** é o programa que atende a internet. Ele cuida do cadeado do `https://` sozinho: pede o certificado e renova antes de vencer. Ele repassa cada pedido para o IClass, que fica escondido no próprio servidor.
- **O firewall** só deixa entrar o SSH (para você administrar) e o site (portas 80 e 443). No SSH, quem tenta entrar muitas vezes seguidas fica de fora por um tempo.
- **O backup** é feito em duas partes. O IClass faz um backup por dia no próprio servidor. Duas vezes por dia, o servidor manda uma cópia **cifrada** para o seu Google Drive. A senha da cifra fica com você, fora do Drive. Sem ela, nem o Google, nem quem invadir a sua conta Google consegue abrir os backups.
- **O limite do backup no Drive.** Para mandar os backups sozinho, o próprio servidor precisa guardar a senha da cifra e o acesso ao Drive. Por isso, quem conseguir entrar no servidor como administrador (o `root`) consegue ler essa senha, abrir os backups e até apagar a pasta dos backups no Drive. Contra isso, guarde também uma **cópia fora da nuvem**, num pendrive, todo mês (veja "Cópia fora da nuvem: todo mês"). E, se o servidor for invadido, siga "Se o servidor foi invadido".
- **As atualizações de segurança do Ubuntu** entram sozinhas, todo dia. Quando uma delas pede para reiniciar o servidor, ele reinicia às 03:30, e o IClass volta sozinho.

## Antes de começar: o que você vai precisar

- Um computador com Windows 10 ou 11. O PowerShell, que já vem no Windows, tem o `ssh` e o `scp`.
- Um domínio da escola (por exemplo, `escola.com.br`) e acesso ao painel onde se cria registro de DNS (no registro.br ou onde o domínio está).
- Uma conta Google para guardar os backups.
- O pacote do IClass para Linux: os dois arquivos `IClass-<versão>-linux-x64.zip` e `IClass-<versão>-linux-x64.zip.sha256`. O pacote do Windows não serve.
- Um pendrive só para o IClass, guardado num lugar trancado (para a cópia fora da nuvem).
- Papel e caneta, e um gerenciador de senhas que **não** seja o da conta Google dos backups (por exemplo, Bitwarden, 1Password ou KeePassXC). O gerenciador do Chrome e o do Android guardam as senhas na própria conta Google: a senha da cifra ali ficaria na mesma conta dos backups, e quem invadisse a conta abriria os backups.
- De uma a duas horas, sem pressa, fora do horário de aula.

## Passo 1: escolher onde o servidor fica (decisão sua)

> **Esta escolha é sua.** O IClass não depende de um provedor específico. O que importa está abaixo.

O que pesar na escolha:

- **País.** O IClass guarda dados pessoais de alunos, muitos menores de idade (LGPD). Um servidor **no Brasil** (normalmente "região São Paulo" no painel do provedor) deixa os dados no país e responde mais rápido para os alunos. Servidor fora do Brasil costuma ser mais barato, mas os dados saem do país. Se escolher fora, registre o motivo.
- **Sistema:** Ubuntu **24.04 LTS** (recomendado). O 22.04 também funciona: o rclone dele (o programa da cópia para o Google Drive) é antigo demais, e o instalador traz o do Ubuntu 24.04 só para ele, do próprio repositório do Ubuntu. Arquitetura x86_64 (Intel ou AMD), **não** ARM.
- **De onde vem o Caddy.** No 24.04, o Caddy vem do próprio Ubuntu, da parte chamada "universe", que é cuidada pela comunidade do Ubuntu (e não pela empresa do Ubuntu). As correções de segurança dele chegam pelas atualizações automáticas, mas podem demorar um pouco mais que as do próprio Caddy. No 22.04, que não tem o Caddy, ele vem do repositório oficial do Caddy: o instalador baixa a chave desse repositório e só aceita a chave certa (ele confere a "impressão digital" `65760C51EDEA2017CEA2CA15155B6D79CA56EA34`). Se a chave não conferir, ele para sem instalar nada de lá.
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

No servidor, **confira o pacote antes de abrir**:

```bash
cd ~ && sha256sum -c IClass-3.2.0-linux-x64.zip.sha256
```

Tem de aparecer `IClass-3.2.0-linux-x64.zip: OK`. Se aparecer `FAILED` (ou que o arquivo não existe), o pacote veio incompleto ou alterado: copie os dois arquivos de novo e não rode nada que veio dele.

Depois, tire os scripts de dentro do pacote:

```bash
sudo apt install -y unzip
unzip -o ~/IClass-3.2.0-linux-x64.zip 'scripts/servidor/*' -d ~/iclass-pacote
```

> Os scripts do servidor vêm dentro do pacote para Linux (na pasta `scripts/servidor`). Se o seu pacote ainda não tiver essa pasta, peça a quem montou o pacote: ela precisa ser montada no Linux, porque copiada de um Windows os scripts podem não rodar. Nunca instale o IClass no servidor pelo `git clone`: o pacote é conferido pelo `.sha256` e não leva dados de ninguém.
>
> Use sempre o instalador de dentro do **mesmo** pacote que vai instalar. Se os scripts que você rodar não forem os do pacote (por exemplo, os de um pacote mais antigo), o instalador recusa sem mudar nada, porque gravaria scripts de outra versão por cima. Só passe por cima disso com `--forcar` se tiver certeza.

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

Se aparecer `ERRO:`, a própria mensagem diz o que fazer. Depois de resolver, rode o mesmo comando de novo. O instalador pode rodar quantas vezes for preciso: o que já está certo fica como está, inclusive o que você mudou na configuração (`/etc/iclass/iclass.env`). Só não rode dois ao mesmo tempo: instalar, atualizar e restaurar do Drive esperam um o outro terminar (o segundo avisa e não faz nada).

Os dados do IClass ficam em `/var/lib/iclass/app` (`dados`, `conteudo` e `cursos-arquivados`). É a única pasta em que o IClass consegue gravar: o resto do servidor fica só para leitura para ele.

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

Na primeira vez que liga, o IClass cria uma conta de administrador provisória, `admin@local`, com uma senha temporária sorteada. A senha fica num arquivo da pasta de dados que só o IClass lê. Para ver, no servidor:

```bash
sudo -u iclass cat /var/lib/iclass/app/dados/bootstrap-admin.txt
```

Ele mostra `Usuário: admin@local` e `Senha temporária: ...`. Entre com esses dois. O IClass pede uma senha nova na hora: guarde-a no gerenciador de senhas. Quando a senha é trocada, o arquivo sai sozinho. Até lá, essa senha abre o IClass inteiro: não mande por mensagem nem por e-mail. Se você trouxer os dados do Windows (abaixo), as contas de lá vêm junto, e a `admin@local` deixa de valer.

> **Ainda em definição.** No servidor não existe "este computador" (todos chegam pela internet). Por isso o primeiro acesso, para criar a primeira conta de administrador, é diferente do Windows: só quem tem acesso ao servidor pode fazê-lo. Esse jeito está sendo feito numa parte seguinte do modo servidor (N2), e este passo vai ser completado quando ela estiver pronta. Até lá, use a senha do arquivo acima e siga o que a tela pedir.

## Trazer os dados do IClass do Windows (se a escola já usa)

Se a escola já usa o IClass no Windows, os dados de lá podem vir para o servidor: alunos, turmas, provas, notas, conteúdo e os trabalhos dos alunos. Faça isto **logo depois de instalar** (passo 5) e **antes** de ligar o backup no Drive (passo 8), num horário sem aula. Depois de trazer, o IClass do Windows não deve mais ser usado: o que mudar nele não vai para o servidor.

1. **No IClass do Windows**, abra **Sistema** > **Backup** e clique em **Baixar completo (ZIP)**. Ele pede a sua senha de novo e baixa um arquivo como `iclass-backup-completo_2026-12-06.zip` (na pasta Downloads). Esse ZIP leva o banco de dados, o conteúdo e os arquivos enviados.
2. **Os trabalhos dos alunos** (entregas) não vão no ZIP. Primeiro, descubra a pasta de dados do IClass do Windows: em **Sistema**, no quadro **Sobre o IClass**, a linha **Pasta dos dados** mostra o caminho inteiro (por exemplo `C:\IClass\data`, ou a pasta `data` dentro da pasta onde o IClass foi copiado, mesmo que ela fique no Google Drive do computador). Dentro dela há uma pasta `entregas`. No PowerShell do computador do IClass, junte essa pasta num arquivo só, trocando o caminho depois do `-C` pela **Pasta dos dados** que apareceu (entre aspas, se tiver espaço):

   ```powershell
   tar -czf $env:USERPROFILE\Downloads\entregas.tgz -C "C:\IClass\data" entregas
   ```

   Se aparecer que a pasta `entregas` não existe, confira o caminho (é a **Pasta dos dados**, não a pasta do programa). Se o caminho está certo, a escola ainda não tem trabalhos enviados: pule este item e o item 5.
3. **Leve os dois arquivos para o servidor**, no PowerShell, na pasta Downloads (troque o nome do ZIP pelo que foi baixado):

   ```powershell
   cd $env:USERPROFILE\Downloads
   scp iclass-backup-completo_2026-12-06.zip entregas.tgz root@203.0.113.10:~/
   ```

4. **No servidor, restaure o ZIP.** O IClass fica desligado durante a restauração. Os comandos gravam o arquivo na pasta de dados como o próprio usuário do IClass (`sudo -u iclass`), nunca como o administrador:

   ```bash
   sudo systemctl stop iclass
   sudo -u iclass sh -c 'cat > /var/lib/iclass/app/dados/migracao-do-windows.zip' < ~/iclass-backup-completo_2026-12-06.zip
   V=$(cat /opt/iclass/programa/versao-atual.txt)
   cd / && sudo -u iclass /opt/iclass/programa/$V/node/node /opt/iclass/programa/$V/backend/scripts/backup-cli.js restaurar /var/lib/iclass/app/dados/migracao-do-windows.zip
   ```

   Ele mostra o que tem no backup e pede para digitar `RESTAURAR`. O que já estava no servidor (o IClass vazio da instalação) vai para `/var/lib/iclass/app/dados/quarentena`. Um backup feito por uma versão **mais nova** do IClass é recusado: instale no servidor a mesma versão do Windows, ou uma mais nova.
5. **Traga os trabalhos dos alunos** (o que já existir no servidor não é trocado):

   ```bash
   sudo -u iclass tar -xzf - -C /var/lib/iclass/app/dados --skip-old-files < ~/entregas.tgz
   ```

6. **Ligue o IClass e apague as cópias** que ficaram no servidor:

   ```bash
   sudo systemctl start iclass
   sudo -u iclass rm /var/lib/iclass/app/dados/migracao-do-windows.zip
   rm ~/iclass-backup-completo_2026-12-06.zip ~/entregas.tgz
   ```

7. Abra `https://iclass.escola.com.br`, entre com uma conta de administrador **do Windows** (as contas vieram junto) e confira: alunos, turmas, uma entrega recente, um arquivo enviado. Todos vão precisar entrar de novo.
8. **Desligue o destino externo do Windows.** Em **Sistema** > **Backup**, no quadro **Destino externo**, clique em **Desligar cópia externa**. A pasta que aparece lá (um pendrive ou uma pasta do Windows, como `E:\Backups`) veio junto com os dados, mas não existe no servidor. No servidor, os backups vão para o Google Drive (passo 8) e para o pendrive da cópia fora da nuvem.

Guarde o ZIP e o `entregas.tgz` do computador do Windows no pendrive da cópia fora da nuvem, até o primeiro ensaio completo (abaixo) passar.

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

   **Anote agora**, em papel e no gerenciador de senhas (não no da conta Google: veja "Antes de começar"). Para conferir, o script pede o último grupo. Sem essa senha, ninguém abre os backups, nem você. Ela não aparece de novo na tela. (O servidor guarda uma cópia dela, embaralhada, para cifrar os backups sozinho: é o limite explicado em "Como fica montado".)
6. O script faz a primeira cópia. No seu Google Drive aparece a pasta **IClass-backup**, com nomes embaralhados dentro. É a cifra funcionando.

Se a conexão cair ou você apertar Ctrl+C antes de confirmar a senha, nada fica pela metade: a configuração volta a ser como era antes, e é só rodar de novo (sai uma senha nova; a que apareceu não vale). O mesmo vale para o `--religar`: se a autorização do Google não terminar, a ligação de antes continua valendo.

A partir daí, a cópia roda sozinha às 04:30 e às 16:30 (hora da escola).

## O que guardar fora do Drive (e onde)

| O quê | Onde guardar | Para quê |
|---|---|---|
| Senha da cifra (6 grupos de 5) | papel em lugar trancado **e** gerenciador de senhas fora da conta Google | abrir os backups (sem ela, eles não servem) |
| ID e chave secreta do cliente OAuth (passo 7) | gerenciador de senhas | ligar um servidor novo à mesma pasta do Drive |
| Senha da conta Google dos backups, com verificação em duas etapas | gerenciador de senhas | entrar no Drive |
| Acesso ao provedor do servidor, com verificação em duas etapas | gerenciador de senhas | criar, ver e apagar servidores |
| Chave SSH (`id_ed25519`) e a frase-senha dela | pendrive guardado e gerenciador de senhas | entrar no servidor |
| Senha do pendrive (a da cópia fora da nuvem, `--cifrar`) | papel em lugar trancado (longe do pendrive) **e** gerenciador de senhas fora da conta Google | abrir a cópia do pendrive (sem ela, a cópia não serve) |

Nunca guarde a senha da cifra no próprio Google Drive, num e-mail da mesma conta Google, nem no gerenciador de senhas do Google (o do Chrome ou do Android, que guarda as senhas na conta Google). Tudo isso fica na mesma conta dos backups: quem invadisse a conta teria os backups e a senha que os abre.

## Como o backup funciona

- Todo dia, o IClass faz um backup no servidor (banco de dados, conteúdo e cadastro dos alunos), em `/var/lib/iclass/app/dados/backups`. Antes de cada atualização, faz outro.
- Duas vezes por dia, o servidor manda para o Drive, já cifrados, os backups, os **arquivos enviados** ao IClass e os **trabalhos dos alunos**.
- Do servidor, nada é apagado pela cópia. No Drive, backups com mais de **90 dias** saem, mas só quando o Drive tem pelo menos 3 backups mais novos. O que sai vai para a lixeira do Drive, onde fica 30 dias. Para mudar o prazo, troque `ICLASS_DRIVE_GUARDAR_DIAS` em `/etc/iclass/iclass.env` (0 = guardar para sempre).
- Um arquivo enviado que mudou não se perde: a versão de antes fica na pasta `substituidos` do Drive, pelo mesmo prazo (90 dias), contado do dia em que ela foi substituída (não da data do arquivo).
- A cópia só manda o que está dentro das pastas de dados do IClass. Se uma dessas pastas tiver virado um atalho (link) para outro lugar do servidor, o que o IClass nunca faz sozinho, a cópia não manda essa pasta e avisa: "Por segurança, não foi para o Google Drive". Trate como sinal de invasão (veja "Se o servidor foi invadido").
- Para ver como está a última cópia:

  ```bash
  sudo -u iclass-backup cat /var/lib/iclass/backup-drive/estado.json
  ```

  `"situacao": "ok"` está tudo certo. Em `"mensagem"` aparece o que fazer quando algo dá errado. A tela Sistema do IClass vai mostrar isso também (parte N10).
- Para copiar agora, sem esperar o horário: `sudo /opt/iclass/scripts/backup-drive.sh`.
- **Cópia pausada.** Num servidor novo ligado ao Drive com a senha anotada (`configurar-drive.sh --senha-anotada`, em "Se o servidor cair"), a cópia fica **pausada** até os dados de antes voltarem: senão, os backups do IClass ainda vazio iriam para o Drive como "os mais recentes". O `restaurar-do-drive.sh` tira a pausa sozinho. Enquanto ela dura, cada cópia avisa (`"situacao": "pausado"` no `estado.json`, e o `backup-drive.sh` termina com "ATENÇÃO: A cópia para o Google Drive está pausada desde ..."). Se você pôs os dados de antes no servidor de outro jeito (pela tela Sistema, pelo pendrive ou pelo backup do Windows), tire a pausa com:

  ```bash
  sudo /opt/iclass/scripts/backup-drive.sh --retomar
  ```

  Ele mostra a data do backup mais novo do servidor, pede para digitar `RETOMAR` e copia na hora. Tire a pausa só **depois** de pôr os dados de antes no servidor.

## Teste de restauração: todo mês

Backup que nunca foi testado não é backup. Uma vez por mês:

```bash
sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir
```

Ele baixa o backup mais recente do Drive, decifra, confere a soma e o conteúdo do backup, e **não mexe em nada** do IClass. No fim aparece "passou na conferência". Anote a data. Para ver todos os backups que estão no Drive: `sudo /opt/iclass/scripts/restaurar-do-drive.sh --listar`.

Teste também, uma vez, o **Restaurar backup da tela Sistema** no próprio servidor (na mesma semana da instalação, fora do horário de aula): em **Sistema** > **Backup**, faça um backup e restaure esse mesmo backup. O IClass reinicia sozinho e volta com os mesmos dados.

## Cópia fora da nuvem: todo mês

O backup do Drive depende do servidor e da conta Google. Uma vez por mês, guarde também uma cópia num **pendrive**, que fica desligado de tudo, num lugar trancado. Se um dia alguém invadir o servidor e apagar os backups do Drive, essa cópia ainda existe.

1. No servidor, junte o backup mais recente, os arquivos enviados e os trabalhos dos alunos num arquivo só, cifrado com uma senha sua (a **senha do pendrive**):

   ```bash
   sudo /opt/iclass/scripts/copia-fora-da-nuvem.sh --cifrar
   ```

   Ele pede a senha do pendrive duas vezes (ela não aparece enquanto você digita). Use pelo menos 12 caracteres, por exemplo 4 ou 5 palavras soltas, e a mesma todo mês. Guarde essa senha como a senha da cifra (veja "O que guardar fora do Drive"), nunca junto do pendrive: sem ela, a cópia não abre.

   Ele escolhe o backup mais recente pelo nome (a data e a hora que o IClass põe nele), confere esse backup (a soma `.sha256` e a conferência do próprio IClass), monta a cópia, confere que ela abre e grava `iclass-fora-da-nuvem.tgz.gpg` na sua pasta. Se algo der errado no meio (disco cheio, erro de leitura no disco, Ctrl+C), a cópia de antes, se havia, fica como estava, e a mensagem diz o que fazer. Se ele avisar que há arquivos na pasta dos backups que "não são backups do IClass", trate como sinal de invasão (veja "Se o servidor foi invadido"): o IClass nunca cria arquivos assim. Para usar outro backup, rode com `--arquivo <nome.zip>`.
2. No PowerShell do seu computador, com o pendrive ligado (troque `E:` pela letra do pendrive):

   ```powershell
   scp root@203.0.113.10:~/iclass-fora-da-nuvem.tgz.gpg E:\iclass-$(Get-Date -Format yyyy-MM).tgz.gpg
   ```

3. No servidor, apague a cópia da sua pasta: `rm ~/iclass-fora-da-nuvem.tgz.gpg`.

Fique com as 3 últimas no pendrive e apague as mais antigas. Guarde o pendrive trancado, como os documentos da escola.

**Sem o `--cifrar`**, a cópia sai **aberta** (`iclass-fora-da-nuvem.tgz`), e o script avisa no começo e no fim: ela tem os dados dos alunos (cadastro, notas e trabalhos), e quem pegar o pendrive lê tudo. Se for mesmo usar assim, ligue o "BitLocker To Go" no pendrive (no Windows que tiver o BitLocker) e tire o `.gpg` dos nomes nos passos 2 e 3.

**Para usar a cópia do pendrive** (por exemplo, num servidor novo, depois de instalar): leve o arquivo para o servidor (`scp E:\iclass-2026-12.tgz.gpg root@203.0.113.10:~/`) e, no servidor, abra com a senha do pendrive (o `gpg` pede com `Enter passphrase:`, e ela não aparece enquanto você digita). Se a cópia é das antigas, sem cifra (`.tgz`, sem o `.gpg`), pule esta linha.

```bash
gpg --pinentry-mode loopback --no-symkey-cache --output ~/iclass-2026-12.tgz --decrypt ~/iclass-2026-12.tgz.gpg
```

Se a senha não confere, o `gpg` diz `decryption failed: Bad session key`: confira o que você anotou e repita. Depois:

```bash
tar -tzf ~/iclass-2026-12.tgz | grep '^backups/.*\.zip$'
sudo systemctl stop iclass
sudo -u iclass tar -xzf - -C /var/lib/iclass/app/dados --skip-old-files < ~/iclass-2026-12.tgz
V=$(cat /opt/iclass/programa/versao-atual.txt)
cd / && sudo -u iclass /opt/iclass/programa/$V/node/node /opt/iclass/programa/$V/backend/scripts/backup-cli.js restaurar /var/lib/iclass/app/dados/backups/NOME-DO-ZIP.zip
sudo systemctl start iclass
```

Troque `NOME-DO-ZIP.zip` pelo nome que a primeira linha mostrou (ele começa com `backups/`; use só o que vem depois). Digite `RESTAURAR` quando ele pedir. Os arquivos enviados e os trabalhos dos alunos voltam pelo `tar` (o que já existe no servidor não é trocado). No fim, apague a cópia aberta: `rm ~/iclass-2026-12.tgz` (o `.gpg` pode ficar).

Se esse servidor novo já foi ligado ao Drive com a senha anotada (`configurar-drive.sh --senha-anotada`), a cópia para o Drive está pausada (veja "Como o backup funciona"). Depois de conferir no IClass que os dados voltaram, tire a pausa: `sudo /opt/iclass/scripts/backup-drive.sh --retomar`.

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
- Se a versão nova não responder, ele **volta sozinho** para a versão de antes, com os dados de antes da atualização, e avisa. Nada é apagado: o que a versão nova gravou fica em `/var/lib/iclass/app/dados/quarentena`.
- Se algo falhar no meio (disco cheio, por exemplo), ele também põe a versão de antes de volta e liga o IClass de novo.
- Se a conexão do SSH cair no meio, a atualização **continua sozinha** até o fim (ou até voltar para a versão de antes). Entre de novo e veja como terminou:

  ```bash
  sudo tail -n 30 /var/log/iclass/atualizar.log
  ```

- Se você apertar Ctrl+C, ele para no fim do passo em que está e põe tudo como estava: a versão de antes, ligada.
- Uma atualização por vez: se outra atualização, instalação ou restauração estiver rodando, ele avisa e não faz nada.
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
3. **Disco cheio** (aparece "No space left on device" no `journalctl`). Veja com `df -h`. Os backups antigos do próprio servidor ficam em `/var/lib/iclass/app/dados/backups`, e o IClass apaga os antigos sozinho. Se for preciso, aumente o disco no painel do provedor.
4. **A cópia para o Drive falhou** (`"situacao": "falhou"` no `estado.json`). A `"mensagem"` diz o que fazer. Os casos mais comuns:
   - "O Google recusou o acesso": entre com o túnel (passo 8) e rode `sudo /opt/iclass/scripts/configurar-drive.sh --religar`. A senha da cifra continua a mesma.
   - "O Google recusou o cliente OAuth do backup": a chave secreta do cliente foi trocada, ou o cliente foi apagado no Google Cloud. Confira o cliente (passo 7; se for preciso, gere uma chave secreta nova), entre com o túnel e rode `sudo /opt/iclass/scripts/configurar-drive.sh --religar --novo-cliente`. Ele pede o ID e a chave de novo; a senha da cifra continua a mesma.
   - "O Google Drive está sem espaço": libere espaço na conta, ou diminua o prazo dos backups.
   - "Por segurança, não foi para o Google Drive": veja "Se o servidor foi invadido".
   - "A cópia para o Google Drive não rodou: outra cópia começou em ... e não terminou" (ou "uma cópia rodada à mão ... não terminou", ou "outra cópia está rodando sem terminar desde pelo menos ..."), com `"etapa": "trava"`: uma cópia anterior ficou presa (sem conexão com o Google, ou parada no meio) e segura a vez das outras. Se foi você quem rodou uma cópia à mão (o `configurar-drive.sh` ou o `backup-drive.sh`) e ela ainda está copiando no terminal, deixe terminar: o primeiro envio de muitos arquivos pode levar horas. Senão, solte a trava com:

     ```bash
     sudo /opt/iclass/scripts/backup-drive.sh --destravar
     ```

     Ele mostra o que vai parar (só a cópia presa), pede para digitar `PARAR` e confere que a trava soltou. Depois copie de novo: `sudo /opt/iclass/scripts/backup-drive.sh`.
   - `"situacao": "pausado"` ("A cópia para o Google Drive está pausada desde ..."): é um servidor novo esperando os dados de antes. Veja "Cópia pausada" em "Como o backup funciona".
5. **O servidor sumiu, foi apagado ou invadido.** Os dados estão no backup cifrado do Drive (e na cópia do pendrive):
   1. Se houve invasão, faça antes o que diz "Se o servidor foi invadido", logo abaixo.
   2. Alugue um servidor novo (passo 1) e aponte o mesmo domínio para o IP novo (passo 3, trocando o valor do registro A).
   3. Instale a mesma versão, ou uma mais nova (passos 4 e 5).
   4. Faça como no ensaio: `configurar-drive.sh --senha-anotada` (com o mesmo cliente OAuth e a mesma conta Google) e depois `restaurar-do-drive.sh --ultimo`. **Aqui não desligue a cópia automática**: este é o servidor da escola. Ela volta sozinha depois da restauração.
   5. Os trabalhos dos alunos e os arquivos enviados também voltam do Drive. Se o script avisar que algum arquivo não veio, rode `sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-arquivos`. Se a conexão do SSH cair, a restauração continua sozinha até o fim; entre de novo e veja como terminou com `sudo tail -n 30 /var/log/iclass/restaurar-do-drive.log`. Se algo falhar no meio (ou você apertar Ctrl+C), o script liga o IClass de novo e diz o que ficou feito.
   6. Todos vão precisar entrar de novo no IClass.
   7. Se houve invasão, troque a senha da cifra (item 5 de "Se o servidor foi invadido").

### Se o servidor foi invadido

Sinais: um script diz que algo "é um link (atalho) para outro lugar" ou que "por segurança, não foi para o Google Drive"; contas ou dados que ninguém da escola mexeu; o provedor avisa de uso estranho. Na dúvida, trate como invasão. Não apague nada no servidor antes de seguir os passos: o que ficou lá pode mostrar o que aconteceu.

O que um invasor consegue depende de até onde ele chegou:

- **Só o IClass** (o programa que fica na internet): ele vê e pode mudar os dados do IClass, mas não a senha da cifra nem o acesso ao Drive, que ficam numa pasta que o IClass não lê. Os scripts do servidor não seguem os atalhos que ele plantar, e os comandos deste guia que mexem na pasta de dados rodam como o próprio IClass (`sudo -u iclass`) ou pelos scripts: um arquivo com nome esquisito que ele plante ali não vira um comando do administrador. Ele pode, sim, estragar ou trocar os backups que ficam no servidor (e os que ainda vão para o Drive): por isso, depois de uma invasão, prefira a cópia do pendrive de antes dela.
- **O administrador do servidor** (`root`): ele consegue ler a senha da cifra (o servidor guarda uma cópia dela, embaralhada, mas dá para desembaralhar) e o acesso ao Drive. Com isso, consegue abrir os backups, **apagar** a pasta dos backups no Drive e até **trocar** backups do Drive por outros, feitos por ele (inclusive os da pasta `substituidos`). A cópia do pendrive continua a salvo.

O que fazer:

1. **Guarde uma cópia do que está no Drive, antes de mexer em qualquer coisa.** No navegador do seu computador, abra o Google Drive, clique com o botão direito na pasta `IClass-backup` e em **Fazer download**. O Google junta a pasta em um ou mais arquivos ZIP (`IClass-backup-....zip`). Guarde no pendrive da cópia fora da nuvem. São os backups cifrados (os nomes embaralhados são normais): se o invasor apagar a pasta do Drive depois, ainda dá para abrir essa cópia (veja "Se o Google esconder os backups", abaixo).
2. **Corte o acesso do servidor invadido ao Google, sem tirar o acesso do app.**
   - No Google Cloud (passo 7), abra o cliente `rclone IClass` e clique em **Adicionar chave secreta**. Guarde a chave nova no gerenciador de senhas, no lugar da antiga. Depois, **desative e apague a chave antiga**. Sem ela, o acesso ao Drive que ficou guardado no servidor invadido para de funcionar.
   - Troque a senha da conta Google dos backups.
   - **Não** tire o acesso do "IClass Backup" em <https://myaccount.google.com/permissions>. Com o tipo de permissão do backup (só os arquivos que o próprio app criou), o Google passaria a esconder do app tudo o que ele gravou antes, e o servidor novo não acharia mais nenhum backup no Drive.
3. **Desligue o servidor invadido** no painel do provedor (não apague ainda) e troque a senha da conta do provedor.
4. **Restaure num servidor novo**, como no item 5 de "Se o servidor cair": instalar e `configurar-drive.sh --senha-anotada` (com o mesmo ID do cliente e a chave secreta **nova**). Escolha com cuidado o que restaurar:
   - Os backups do Drive feitos **depois** da invasão não são confiáveis: o invasor tinha a senha da cifra e podia trocar um backup por outro. O mais seguro é a **cópia do pendrive de antes da invasão** (veja "Cópia fora da nuvem").
   - Se quiser um backup do Drive mais novo que o pendrive, escolha um de **antes** da invasão: veja a lista com `sudo /opt/iclass/scripts/restaurar-do-drive.sh --listar` e restaure com `--arquivo <nome>` no lugar de `--ultimo`. Depois, confira no IClass se os dados batem com o que a escola lembra (alunos, turmas, notas recentes).
   - O que foi feito no IClass entre o backup restaurado e hoje vai precisar ser refeito.
   - Se restaurou pela cópia do pendrive (e não pelo `restaurar-do-drive.sh`), a cópia para o Drive continua pausada: como no item 5 você vai ligar o Drive de novo, do zero, ela sai lá. Se não for trocar a senha da cifra, tire a pausa com `sudo /opt/iclass/scripts/backup-drive.sh --retomar` (veja "Como o backup funciona").
5. **Troque a senha da cifra**, porque a antiga pode ter sido lida. Com o IClass já restaurado no servidor novo:
   1. No Google Drive, renomeie a pasta `IClass-backup` para `IClass-backup-antes-da-invasao` (ela continua guardada, com a senha antiga).
   2. No servidor novo, apague a configuração da cópia e ligue de novo, do zero (com o túnel do passo 8):

      ```bash
      sudo rm /etc/iclass/rclone/rclone.conf
      sudo /opt/iclass/scripts/configurar-drive.sh
      ```

      Aparece uma **senha nova**: anote como no passo 8 e risque a antiga no papel (guarde a antiga só enquanto a pasta `IClass-backup-antes-da-invasao` existir).
   3. Depois de 90 dias, com o Drive cheio de backups novos e um ensaio completo feito, apague a pasta `IClass-backup-antes-da-invasao` do Drive.
6. **Troque as senhas de quem usa o IClass**, a começar pelos administradores, e confira na tela Sistema as contas de administrador: apague a que ninguém da escola reconhecer.

### Se o Google esconder os backups

Se alguém tirou o acesso do "IClass Backup" na conta Google (em <https://myaccount.google.com/permissions>), ou se o cliente do passo 7 foi apagado, o Google passa a esconder do servidor tudo o que ele gravou antes. O `configurar-drive.sh --senha-anotada` diz então "Não achei backups do IClass nesta conta Google" e não liga nada, embora a pasta `IClass-backup` continue lá. Os backups não se perderam: dá para trazer à mão, com a senha da cifra anotada. Faça num servidor recém-instalado (passos 4 e 5), num horário sem aula.

1. No navegador do seu computador, abra o Google Drive, clique com o botão direito na pasta `IClass-backup` e em **Fazer download**. O Google junta a pasta em um ou mais arquivos ZIP, na pasta Downloads. (Se você já guardou esses ZIP no pendrive, use os do pendrive.)
2. Leve os ZIP para o servidor (PowerShell, na pasta Downloads):

   ```powershell
   scp IClass-backup-*.zip root@203.0.113.10:~/
   ```

3. No servidor, abra os ZIP e confira a senha (ela não aparece enquanto você digita):

   ```bash
   mkdir -p ~/drive-baixado && cd ~/drive-baixado
   for z in ~/IClass-backup-*.zip; do unzip -q -o "$z"; done
   read -r -s -p 'Senha da cifra: ' SENHA; echo
   export RCLONE_CRYPT_REMOTE="$HOME/drive-baixado/IClass-backup"
   export RCLONE_CRYPT_PASSWORD="$(printf '%s\n' "$SENHA" | tr -d ' -' | tr a-z A-Z | rclone obscure -)"
   unset SENHA
   rclone --config /dev/null lsf --files-only :crypt:backups | grep -E '^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$'
   ```

   Aparece a lista dos backups, com nomes legíveis: a senha confere. Se aparecer `directory not found`, a senha não confere: confira o que você anotou e repita a partir da linha do `read`. A senha vai para o rclone por uma variável do terminal (`RCLONE_CRYPT_PASSWORD`), nunca na linha de comando: o que vai na linha de comando de um programa qualquer usuário do servidor vê (com `ps`), enquanto a variável só você e o root veem. A lista mostra só os nomes no padrão do IClass: um nome com outros caracteres não é um backup do IClass (veja "Se o servidor foi invadido").
4. Decifre tudo para a pasta `~/drive-aberto` e veja os backups. O nome de cada um tem a data e a hora (em UTC): `automatico_dados_2026-12-06T03-00-00-000Z.zip` é de 6/12/2026. A última linha apaga a senha do terminal.

   ```bash
   rclone --config /dev/null copy :crypt: ~/drive-aberto
   ls ~/drive-aberto/backups | grep -E '^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$'
   unset RCLONE_CRYPT_PASSWORD RCLONE_CRYPT_REMOTE
   ```

5. Restaure o backup escolhido e traga os arquivos enviados e os trabalhos dos alunos (o que já existe no servidor não é trocado). Troque `NOME-DO-ZIP.zip` pelo nome escolhido, nas duas primeiras linhas:

   ```bash
   cd ~/drive-aberto/backups && sha256sum -c NOME-DO-ZIP.zip.sha256
   sudo -u iclass sh -c 'cat > /var/lib/iclass/app/dados/backup-baixado-do-drive.zip' < ~/drive-aberto/backups/NOME-DO-ZIP.zip
   sudo systemctl stop iclass
   tar -cf - -C ~/drive-aberto/arquivos . | sudo -u iclass tar -xf - -C /var/lib/iclass/app/dados --skip-old-files
   V=$(cat /opt/iclass/programa/versao-atual.txt)
   cd / && sudo -u iclass /opt/iclass/programa/$V/node/node /opt/iclass/programa/$V/backend/scripts/backup-cli.js restaurar /var/lib/iclass/app/dados/backup-baixado-do-drive.zip
   sudo systemctl start iclass
   ```

   A primeira linha tem de mostrar `OK`. A restauração mostra o que tem no backup e pede para digitar `RESTAURAR`.
6. Apague as cópias abertas, que não são cifradas:

   ```bash
   sudo -u iclass rm /var/lib/iclass/app/dados/backup-baixado-do-drive.zip
   rm -r ~/drive-baixado ~/drive-aberto ~/IClass-backup-*.zip
   ```

7. Ligue o backup no Drive do zero: renomeie no Google Drive a pasta antiga para `IClass-backup-antigo` e rode, com o túnel do passo 8, `sudo rm /etc/iclass/rclone/rclone.conf` e `sudo /opt/iclass/scripts/configurar-drive.sh`. Aparece uma senha nova: anote como no passo 8 (guarde a antiga enquanto a pasta `IClass-backup-antigo` existir).

### Esqueci a senha do administrador

Com acesso ao servidor (o IClass fica fora do ar por alguns segundos):

```bash
sudo systemctl stop iclass
V=$(cat /opt/iclass/programa/versao-atual.txt)
cd / && sudo -u iclass /opt/iclass/programa/$V/node/node /opt/iclass/programa/$V/backend/scripts/reset-admin-password.js
sudo systemctl start iclass
```

Aparece uma senha temporária para o primeiro administrador. Para outra conta, ponha o e-mail dela no fim da terceira linha. No próximo login, o IClass pede uma senha nova.

## Lista de conferência do dia da instalação

Uma lista para o dia da instalação (e para cada servidor novo, inclusive depois de "Se o servidor cair"), de preferência com alguém da área técnica, fora do horário de aula. São as coisas que os testes automáticos do IClass não conseguem conferir, porque dependem de um servidor de verdade: o systemd (o IClass e o timer da cópia para o Drive), o logrotate, o Caddy com o certificado, o firewall e o SSH. Marque cada item. Se um deles não der o que a lista diz, resolva antes de pôr os alunos no servidor.

### O IClass e o systemd

- [ ] `systemctl is-enabled iclass caddy iclass-backup-drive.timer` mostra `enabled` três vezes (os três ligam sozinhos com o servidor).
- [ ] `sudo systemctl status iclass caddy` mostra os dois `active (running)`.
- [ ] `sudo systemd-analyze verify /etc/systemd/system/iclass.service /etc/systemd/system/iclass-backup-drive.service /etc/systemd/system/iclass-backup-drive.timer` não mostra nenhuma linha (as três unidades estão certas).
- [ ] `sudo systemd-analyze security iclass` mostra nota boa (`OK` ou `MEDIUM`), e o IClass funciona com essas proteções. Confira: entrar, enviar um arquivo, fazer um backup pela tela Sistema.
- [ ] O IClass volta sozinho se cair: rode `sudo systemctl kill -s KILL iclass` e, depois de uns 15 segundos, `systemctl status iclass` mostra `active (running)` de novo e o site abre.
- [ ] Depois de reiniciar o servidor (`sudo reboot`), o site abre sozinho, sem você rodar nada.

### A cópia para o Google Drive (o timer)

- [ ] `systemctl list-timers iclass-backup-drive.timer` mostra o próximo horário da cópia (04:30 ou 16:30).
- [ ] Depois do passo 8, `sudo systemctl start iclass-backup-drive.service` termina sem erro (pode levar alguns minutos) e `systemctl show -p Result iclass-backup-drive.service` mostra `Result=success`.
- [ ] `sudo -u iclass-backup cat /var/lib/iclass/backup-drive/estado.json` mostra `"situacao": "ok"`, e a pasta `IClass-backup` do Drive tem nomes embaralhados.
- [ ] `sudo ls -l /var/lib/iclass/backup-drive/.trava` mostra `-rw-------` e o dono `iclass-backup` (a trava da cópia, só dele), e `sudo cat /var/lib/iclass/backup-drive/.trava` mostra um número e a palavra `horario` (a cópia do item de cima foi reconhecida como a do horário, que tem prazo de 8 horas; a rodada à mão anota `mao`).
- [ ] Com nenhuma cópia rodando, `sudo /opt/iclass/scripts/backup-drive.sh --destravar` diz `A trava da cópia para o Google Drive está livre` (é o comando que solta uma cópia presa: veja o item 4 de "Se o servidor cair").
- [ ] O `--destravar` acha uma cópia do horário que está rodando de verdade. Comece uma com `sudo systemctl start --no-block iclass-backup-drive.service` e, logo depois (enquanto `systemctl is-active iclass-backup-drive.service` mostra `active`), rode `sudo /opt/iclass/scripts/backup-drive.sh --destravar`: ele mostra o horário em que ela começou e a lista dos processos (o `backup-drive.sh` e o `rclone`, do usuário `iclass-backup`). Responda `nao` (Enter): ele diz `Cancelado. Nada foi parado.`, e a cópia continua até o fim (`systemctl show -p Result iclass-backup-drive.service` mostra `Result=success` quando ela acaba). Se a cópia terminar antes do `--destravar` (Drive com pouca coisa nova), ele diz que a trava está livre: comece outra e rode de novo mais rápido.
- [ ] No dia seguinte, `sudo journalctl -u iclass-backup-drive.service --since yesterday | grep -c 'Cópia feita'` mostra pelo menos `2` (as cópias das 04:30 e das 16:30 rodaram sozinhas).
- [ ] Uma semana depois, o `estado.json` continua `"ok"`. Assim fica conferido que a autorização do Google não venceu com 7 dias (passo 7, item 4).

### Os registros (logrotate)

- [ ] `sudo logrotate -d /etc/logrotate.d/iclass` termina sem `error` (é só um ensaio: não mexe em nada).
- [ ] `sudo logrotate -f /etc/logrotate.d/iclass` termina sem erro. Se já havia um `.log` com conteúdo em `/var/log/iclass` (de uma atualização ou restauração), `sudo ls -l /var/log/iclass` mostra ao lado dele um `.log.1`. Os registros são rodados todo mês e ficam 12 meses.

### O Caddy e o certificado

- [ ] `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` termina com `Valid configuration`.
- [ ] `sudo journalctl -u caddy | grep -c 'certificate obtained successfully'` mostra pelo menos `1` (o Let's Encrypt deu o certificado).
- [ ] `https://iclass.escola.com.br` abre com o cadeado. `http://iclass.escola.com.br` vai sozinho para o `https://`.
- [ ] `http://203.0.113.10:3000` (o IP com a porta do IClass) **não** abre de fora.
- [ ] A rota de controle do IClass não abre de fora: `curl -s -o /dev/null -w '%{http_code}\n' https://iclass.escola.com.br/api/system/control/status` mostra `404`.
- [ ] A administração do Caddy está desligada: no servidor, `curl -s http://127.0.0.1:2019/config/` não responde. (Por isso, depois de mudar o `/etc/caddy/Caddyfile` à mão, use `sudo systemctl restart caddy`; o `reload` não funciona.)
- [ ] O Caddy não guarda os endereços pedidos nem as sessões, e não diz quem é nas respostas de erro. Desligue o IClass por um instante (`sudo systemctl stop iclass`) e, no servidor, rode `curl -si 'https://iclass.escola.com.br/teste?chave=123' | grep -i -e '^server' -e 'reiniciando'`: aparece só a frase "O IClass está reiniciando...", sem nenhuma linha `Server`. Ligue de novo (`sudo systemctl start iclass`) e confira que `sudo journalctl -u caddy -n 20 | grep -c chave=123` mostra `0`.

### O firewall e o SSH

- [ ] `sudo ufw status` mostra só 22 (e a sua porta de SSH) como `LIMIT`, e 80 e 443 como `ALLOW`.
- [ ] Depois de "Proteger o SSH", entrar com senha é recusado: `ssh -o PubkeyAuthentication=no root@203.0.113.10` responde `Permission denied (publickey)`.
- [ ] `sudo unattended-upgrade --dry-run` termina sem erro. No Ubuntu 22.04, o Caddy e as correções de segurança do 24.04 (`noble-security`, só para o rclone) aparecem nas origens permitidas, e `apt-cache policy rclone` mostra o candidato vindo do `noble`.

### Pastas, arquivos e travas

- [ ] `sudo ls -l /etc/iclass` mostra `iclass.env` como `-rw-r----- root iclass`.
- [ ] `sudo ls -ld /var/lib/iclass /var/lib/iclass/app /var/lib/iclass/backup-drive` mostra `root iclass`, `iclass iclass` e `iclass-backup iclass`, nessa ordem.
- [ ] `sudo ls -l /run/iclass-admin` mostra a trava `atualizar.lock` como `-rw------- root root` (ela aparece quando roda o instalador, o `atualizar.sh`, o `restaurar-do-drive.sh` ou o `copia-fora-da-nuvem.sh`, e some quando o servidor reinicia; se não estiver lá, confira depois do `--so-conferir` de "Backup e restauração", abaixo).
- [ ] `sysctl fs.protected_symlinks fs.protected_hardlinks` mostra os dois `= 1` (o padrão do Ubuntu).

### Backup e restauração

- [ ] O **Restaurar backup** da tela Sistema funciona no servidor: faça um backup pela tela Sistema e restaure esse mesmo backup. O IClass reinicia sozinho e volta com os mesmos dados.
- [ ] `sudo /opt/iclass/scripts/restaurar-do-drive.sh --so-conferir` passa.
- [ ] O ensaio completo (acima) foi feito pelo menos uma vez.
- [ ] A primeira cópia fora da nuvem foi feita com `--cifrar` e abre com a senha do pendrive: antes de apagar a cópia da sua pasta (passo 3), rode `gpg --pinentry-mode loopback --no-symkey-cache --output /dev/null --decrypt ~/iclass-fora-da-nuvem.tgz.gpg` (só confere, sem gravar nada). Com a senha do pendrive, ele termina sem erro; com outra, diz `decryption failed: Bad session key`. O pendrive está trancado.
