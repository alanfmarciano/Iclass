# Instalação e rede

Para quem instala e cuida do computador do IClass na escola (o professor ou o técnico de TI).

<!--
Regras para escrever aqui (contrato C4 do P6, fase 3): este é o guia do técnico. O release
gera o "Guia de instalação.html" a partir deste arquivo (P6-S9). Escreva debaixo do título do
seu tema, sem mudar títulos nem âncoras, e não crie arquivo novo nesta pasta.
-->

## Como o IClass funciona na sala {#como-funciona}

O IClass roda num computador da escola (normalmente o do professor). Os alunos entram pelo navegador, no celular ou no computador, pela rede Wi-Fi da sala. Não precisa de internet: tudo fica neste computador, e nada é mandado para fora da escola.

Esse computador é o **servidor** da sala: enquanto o IClass estiver ligado nele, os alunos entram; desligado, ninguém entra (nem para ver as notas). Os dados (contas, alunos, provas, notas, presença e as apostilas) ficam nas pastas do IClass desse computador, e o backup guarda uma cópia.

## O que é preciso {#requisitos}

- **Computador do IClass**: Windows 10 ou 11 de 64 bits, com pelo menos 4 GB de memória e 2 GB livres no disco (mais o espaço dos arquivos que os alunos entregam e dos backups). Um notebook comum de professor serve. Não precisa instalar o Node.js nem nada além do IClass: o pacote já traz tudo.
- **Rede**: um roteador ou ponto de acesso Wi-Fi na sala, com o computador do IClass e os aparelhos dos alunos na mesma rede. Não precisa de internet.
- **Aparelhos dos alunos**: qualquer celular, tablet ou computador com um navegador atualizado: Chrome, Edge, Firefox ou Safari (no iPhone, iOS 14 ou mais novo). Não precisa instalar aplicativo.
- **Quem instala**: uma conta do Windows que possa confirmar a permissão de administrador uma vez (para liberar o IClass no firewall).
- **Backup fora do computador**: um pendrive, um HD externo ou uma pasta de rede para a cópia diária (veja **Backup**).

## Rede e firewall {#rede-e-firewall}

Para os aparelhos dos alunos chegarem ao IClass:

- o computador do IClass e os aparelhos precisam estar na **mesma rede** (a mesma Wi-Fi ou a rede cabeada ligada a ela);
- o firewall do Windows precisa liberar para o IClass a **porta TCP 3000** (o endereço dos alunos) e a **porta UDP 5353** (o nome na rede, veja **Nome na rede**), com a rede marcada como **Privada**. O instalador cria as duas regras, só para as redes Privadas e de domínio; numa rede marcada como **Pública** o Windows bloqueia os alunos (o instalador avisa quando encontra uma);
- a Wi-Fi não pode ter o **isolamento de clientes** ligado (em algumas redes de visitantes ele vem ligado e um aparelho não enxerga o outro). Ele fica nas configurações do roteador, com nomes como "isolamento de AP", "isolamento de clientes" ou "rede de convidados".

Para marcar a rede como Privada no Windows: **Configurações > Rede e Internet > Wi-Fi** (ou **Ethernet**), clique na rede em uso e escolha **Rede privada**.

O endereço para os alunos e o QR code ficam em **Sistema > Rede** e em **Endereço da sala**. Se o computador tem máquinas virtuais, VPN ou outros adaptadores, o IClass mostra à parte como "Outros adaptadores (não use)": os celulares não chegam por eles.

## Instalar {#instalar}

1. Extraia o ZIP do IClass numa pasta qualquer (por exemplo, em Downloads). Não rode de dentro do ZIP.
2. Dê dois cliques em **Instalar IClass.cmd**. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.
3. O instalador pergunta a pasta: **Enter** aceita **C:\IClass**. O programa fica em `C:\IClass\programa` e os dados em `C:\IClass\dados`, `C:\IClass\conteudo` e `C:\IClass\cursos-arquivados`.
4. Se o computador já tinha o IClass antigo (a pasta com o `ligarIclassV3.bat`), o instalador oferece **trazer os dados dele**. A pasta antiga fica como está: os dados são copiados, conferidos (o banco precisa abrir sem problemas) e só então entram na instalação nova. Se o IClass antigo estiver ligado, ele é desligado antes, a não ser que haja prova em andamento nele (o instalador confere no banco dele): aí nada é feito. Se não der para conferir, o instalador pergunta antes de desligar, e só **s** desliga.
5. O Windows pede permissão de administrador uma vez, para liberar no firewall a porta do IClass (TCP 3000) e o nome na rede (UDP 5353), só nas redes **Privadas** e de domínio. Se você não permitir, o IClass instala do mesmo jeito, mas os alunos podem não conseguir entrar até alguém liberar a porta.
6. No fim, o instalador pergunta se o IClass deve **ligar junto com o Windows** (dá para mudar depois na opção **[9] Ligar junto com o Windows** do menu) e abre o IClass.
7. Na instalação nova (sem dados trazidos), o navegador abre a página **Vamos configurar o IClass**: digite o seu nome, o seu e-mail e uma senha de pelo menos 10 caracteres, repita a senha em **Confirmar a senha**, marque **Li e aceito a licença de uso do IClass** (o link **Ler a licença de uso** abre o texto) e clique em **Criar minha conta**. Sem a confirmação igual e sem o aceite, a conta não é criada e a página mostra o que falta. É a conta do administrador, com que você entra no painel e cadastra professores, cursos e turmas. Essa página só funciona no próprio computador do IClass; de outro aparelho, ela só diz onde abrir. O IClass novo vem vazio: sem curso, turma ou aluno de exemplo.

Ficam um atalho **IClass** na Área de Trabalho e, no menu Iniciar, a pasta **IClass** com o IClass e **Desinstalar o IClass**. O IClass também aparece em **Configurações > Aplicativos**.

Para desinstalar: **Desinstalar o IClass** desliga o servidor, tira o programa, os atalhos e as regras do firewall. Os dados ficam na pasta, a não ser que você digite **APAGAR** quando ele perguntar. Instalando de novo na mesma pasta, o IClass continua com os dados que ficaram.

Durante uma prova, o IClass não deixa o computador dormir (a tela ainda pode apagar). Mesmo assim, deixe o notebook na tomada e com a tampa aberta.

## O menu do IClass {#menu}

O atalho **IClass** da Área de Trabalho abre a janela do IClass, com o menu:

- **[1] Ligar o IClass**: liga e abre o painel no navegador. O menu mostra o endereço para os alunos (e, com o nome na rede funcionando, "Ou digite" com o `iclass.local`). O IClass fica ligado numa janela própria, **Servidor do IClass (não feche esta janela)**: pode minimizar, mas não feche, porque fechar essa janela desliga o IClass. O menu pode ser fechado à vontade.
- **[2] Desligar** e **[3] Reiniciar**: com prova em andamento, o IClass não desliga nem reinicia; espere a prova terminar.
- **[4] Fazer backup agora**: uma cópia dos dados na hora (fica em **Sistema > Backup**).
- **[5] Restaurar um backup**: troca os dados de agora pelos de um backup (veja **Backup**).
- **[6] Endereço para os alunos**: mostra o endereço e abre a página **Endereço da sala** para projetar no quadro.
- **[7] Redefinir a senha do administrador**: gera uma senha temporária para a conta do administrador (ou a do e-mail que você digitar). Entre com ela no painel e troque a senha.
- **[8] Modo demonstração (porta 3100)**: um IClass de mentira, com dados de exemplo, para mostrar ou treinar sem mexer nos dados de verdade. Ele é recriado do zero a cada vez.
- **[9] Ligar junto com o Windows**: liga ou desliga o IClass ao entrar no Windows (aparece só na instalação pelo pacote).
- **[V] Voltar para a versão anterior**: aparece quando há uma versão anterior guardada (veja **Atualizar e voltar de versão**).
- **[0] Sair**: fecha o menu. O IClass continua ligado.

## Nome na rede (iclass.local) {#nome-na-rede}

O IP do computador do IClass pode mudar de uma aula para outra (o roteador escolhe). Por isso, além do endereço com o IP e do QR code, o IClass anuncia na rede da sala um nome fixo, **iclass.local**: os alunos podem digitar `http://iclass.local:3000` (sempre com a porta), e o endereço continua o mesmo quando o IP muda.

- O nome usa a **porta UDP 5353** (o mDNS, o mesmo jeito que impressoras e TVs se anunciam na rede). O instalador já libera essa porta no firewall, só nas redes Privadas e de domínio.
- **Nem todo celular reconhece o nome** (alguns Android antigos e alguns navegadores não reconhecem). O QR code e o endereço com o IP funcionam sempre: por isso o QR continua com o IP, e o nome aparece só como "ou digite".
- A situação do nome fica em **Sistema > Rede**, em **Nome na rede**: **Ativo** (os aparelhos podem digitar o nome), **Em uso por outro computador** (o IClass usa `iclass-2`, até `iclass-9`, e avisa), **Em uso por outros computadores** (o nome e todas as variações até `iclass-9` estão ocupados: o administrador escolhe outro nome, como `sala3`), **Conferindo** (logo depois de ligar ou de trocar o nome), **Indisponível neste computador** (outro programa ocupa a porta UDP 5353 ou o firewall bloqueia; o IClass funciona normalmente pelo IP e tenta de novo sozinho a cada 30 segundos) ou **Desligado**.
- Com duas salas, cada uma com o seu computador do IClass na mesma rede, dê um nome para cada uma (por exemplo, `sala3`), para ninguém entrar no IClass da outra sala por engano. Só o administrador troca o nome ou desliga o anúncio, em **Sistema > Rede**; a troca fica na Auditoria.
- O endereço da sala (no Dashboard, no Monitor e na página **Endereço da sala**) mostra "ou digite" com o nome só quando ele está funcionando.
- No modo demonstração ([8]) o nome fica desligado, para não disputar o nome com o IClass de verdade.

## Conexão segura (https) e certificado {#conexao-segura}

O IClass atende pelo endereço normal (`http`) e pelo seguro (`https`), na mesma porta. Na rede da sala, o normal basta para os alunos. A conexão segura protege a senha do professor quando ele abre o painel em outro aparelho (o notebook ligado ao projetor, o celular do professor).

- Para o `https` abrir sem o aviso "Sua conexão não é particular", cada aparelho instala uma vez o **certificado do IClass**. O guia passo a passo abre em qualquer aparelho, sem login, na página **Certificado** do IClass (o endereço da sala seguido de `/certificado`). Antes de instalar, confira se a **impressão digital (SHA-256)** mostrada no aparelho é igual à de **Sistema > Rede**: se for diferente, não instale.
- Em **Sistema > Rede**, **Painel do professor** escolhe em quais aparelhos o painel abre: **Todos os aparelhos da rede** (o padrão), **Só o computador do IClass** ou **Outros aparelhos só com conexão segura**. Os alunos entram do mesmo jeito em qualquer opção.
- **Alunos entram pela conexão segura** leva o endereço da sala e o QR code para o `https`. Ligue só depois de instalar o certificado em todos os aparelhos dos alunos (senão eles não entram) e nunca com prova em andamento.
- Com o nome na rede funcionando, a conexão segura vale também pelo nome (`https://iclass.local:3000`), mesmo quando o IP muda, sem instalar nada de novo nos aparelhos.

## Atualizar e voltar de versão {#atualizar}

Para atualizar, extraia o ZIP da versão nova e dê dois cliques em **Instalar IClass.cmd**: ele acha a instalação e pergunta se pode atualizar. Com prova em andamento, nada é feito: atualize depois que ela terminar. Sem prova, o IClass é desligado, a versão nova é copiada ao lado da atual e o IClass liga de novo já na versão nova.

Na primeira vez que liga, a versão nova faz um **backup dos dados antes de atualizar** o formato deles (fica em **Sistema > Backup**, com o nome começando por `pre-atualizacao`). Se esse backup não der certo (por exemplo, sem espaço no disco), nada é alterado e o IClass não liga na versão nova. A janela do IClass oferece atualizar sem esse backup, só se você digitar **SIM** (aí não há como voltar para a versão anterior com os dados de antes).

A versão anterior fica guardada (o IClass guarda as duas últimas). Se a versão nova der problema, use a opção **[V] Voltar para a versão anterior** do menu do IClass:

- o IClass faz um backup de agora, com tudo o que foi feito até aqui;
- se a atualização mudou o formato dos dados, ele restaura o backup de antes da atualização (o IClass mostra o nome e a data dele antes de continuar). O que foi feito depois da atualização (notas, presença, provas) não fica nos dados restaurados, só no backup de agora;
- se a atualização não mudou os dados, ou se a versão nova nunca chegou a abrir os dados (por exemplo, o backup de antes da atualização falhou), ele só volta para a versão anterior, com os dados como estão;
- com prova em andamento, nada é feito. Se o IClass foi fechado no meio da prova, ligue, encerre a prova e tente de novo.

Para ir de novo para a versão nova depois de voltar, rode o **Instalar IClass.cmd** dela outra vez.

## Backup {#backup}

Todo dia o IClass guarda no próprio computador um backup dos dados (contas, alunos, provas, notas, presença e configurações), sem os arquivos da Biblioteca. Em **Sistema > Backup**, escolha um destino fora do computador (pendrive, HD externo ou pasta de rede): a cópia que vai para lá é completa, com os arquivos da Biblioteca, e serve se o computador quebrar. O botão **Baixar completo (ZIP)** da mesma tela (só para o administrador) baixa na hora uma cópia com tudo.

## IClass antigo, na pasta com o ligarIclassV3.bat {#pasta-antiga}

Antes do pacote, o IClass era instalado copiando a pasta do programa e usando o **ligarIclassV3.bat**, com o Node.js instalado à mão. Essa pasta continua funcionando como antes. Para passar para o pacote:

1. Faça um backup na pasta antiga (opção **[7] Fazer Backup** do ligarIclassV3.bat, ou **Sistema > Backup**).
2. Rode o **Instalar IClass.cmd** do pacote e aceite **trazer os dados** da pasta antiga (passo 4 de **Instalar**). Os dados são copiados e conferidos; a pasta antiga fica como está.
3. Use daí em diante só o atalho **IClass**. Não ligue os dois ao mesmo tempo: eles usam a mesma porta.

Quem continua na pasta antiga atualiza pela própria pasta e liga pela opção **[1] Iniciar Servidor**. A versão nova também faz o backup dos dados antes de atualizar, como no pacote. Para voltar para a versão anterior numa pasta antiga, não troque os arquivos do programa por cima: restaure o backup que começa por `pre-atualizacao` com a versão anterior (peça ajuda a quem cuida do computador). A versão anterior não mostra esse backup na lista de **Sistema > Backup**: use **Restaurar de um arquivo** e escolha o arquivo `pre-atualizacao_…zip` da pasta `data\backups`. Se a versão anterior chegou a abrir os dados da nova sem restaurar esse backup, não salve nela **Sistema > Configurações** nem as disciplinas do curso: ela não conhece os limites das entregas de tarefa, os links externos da comunicação nem a carga horária, os módulos e o professor de cada disciplina, e esses ajustes se perdem.
