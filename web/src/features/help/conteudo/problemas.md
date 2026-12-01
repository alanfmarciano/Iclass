# Quando algo dá errado

<!--
Regras (contrato C4 do P6, fase 3): um problema por título "## ... {#ancora}", com o que
fazer em passos curtos. Não crie arquivo novo nesta pasta.
-->

## Os alunos não conseguem abrir o endereço {#alunos-nao-abrem}

1. Confira se o celular do aluno está na mesma Wi-Fi do computador do IClass (e não nos dados móveis).
2. Peça para o aluno digitar o endereço exatamente como aparece em **Endereço da sala**, com o `http://` e a porta (`:3000`). Melhor ainda: use o QR code.
3. Se o endereço mudou desde a última aula, projete o **Endereço da sala** de novo (ele mostra sempre o de agora).
4. Se nenhum aparelho abre, mas o painel abre no próprio computador do IClass: confira se a rede do Windows está como **Privada**, se o firewall libera a porta TCP 3000 e se a Wi-Fi não tem o isolamento de clientes ligado (veja **Instalação e rede > Rede e firewall**).

## O iclass.local não abre {#nome-nao-abre}

1. Use o endereço com o IP ou o QR code: eles funcionam sempre. Nem todo celular reconhece o nome (alguns Android antigos não reconhecem).
2. Digite com a porta: `http://iclass.local:3000`.
3. Em **Sistema > Rede**, veja a situação em **Nome na rede**. **Indisponível neste computador** quer dizer que outro programa usa a porta UDP 5353 ou que o firewall a bloqueia (o instalador libera essa porta; numa instalação feita sem ele, peça para liberar). **Em uso por outro computador** quer dizer que outro IClass da rede já usa o nome: os alunos digitam o nome que a tela mostra (como `iclass-2`), ou o administrador dá um nome diferente para esta sala. **Em uso por outros computadores** quer dizer que o nome e as variações até `-9` já estão todos em uso na rede: o administrador escolhe outro nome em **Sistema > Rede**; enquanto isso, use o IP ou o QR code.

## Aparece "Sem conexão com o servidor" {#sem-conexao}

O navegador não está conseguindo falar com o computador do IClass. Confira se o computador está ligado e com o IClass aberto, e se a Wi-Fi não caiu. Na prova, os alunos continuam respondendo: as respostas são enviadas quando a conexão voltar.

## O IClass não liga {#nao-liga}

1. Abra o atalho **IClass** e use **[1] Ligar o IClass**. A janela mostra o motivo quando não consegue ligar, com o próximo passo.
2. **Porta ocupada**: outro programa (ou o IClass antigo, da pasta com o ligarIclassV3.bat) está usando a porta 3000. Desligue o outro programa e tente de novo.
3. **Falta espaço no disco**: libere espaço. Na primeira vez depois de uma atualização, o IClass faz um backup antes de mexer nos dados e não liga sem ele (veja **Instalação e rede > Atualizar e voltar de versão**).
4. **Banco de dados com problema**: não apague nada. Use **[5] Restaurar um backup** com o backup mais recente; os dados de agora vão para a pasta de quarentena, sem perder nada.

## O navegador diz "Sua conexão não é particular" {#conexao-nao-particular}

O aparelho abriu o endereço seguro (`https`) sem ter o certificado do IClass instalado. Abra o endereço da sala seguido de `/certificado` nesse aparelho e siga o passo a passo, conferindo se a impressão digital é a mesma de **Sistema > Rede**. Se não quiser instalar, use o endereço normal (`http`), a não ser que o administrador tenha ligado a entrada só pela conexão segura.

## O painel do professor não abre em outro aparelho {#painel-outro-aparelho}

Em **Sistema > Rede**, **Painel do professor** pode estar em **Só o computador do IClass** ou em **Outros aparelhos só com conexão segura**. No segundo caso, instale o certificado no aparelho e abra o endereço seguro (`https`). Só o administrador muda essa opção, no próprio computador do IClass.

## Esqueci a senha do administrador {#senha-do-administrador}

No computador do IClass, abra o atalho **IClass** e use **[7] Redefinir a senha do administrador**. A janela mostra uma senha temporária: entre com ela no painel e escolha uma senha nova. Com prova em andamento, nada é feito: espere a prova terminar.

## O backup está atrasado ou falhou {#backup-falhou}

No **Dashboard**, o **Precisa de você** diz o que aconteceu, e em **Sistema** o cartão **Backup** mostra os detalhes. Os motivos mais comuns: o pendrive ou o HD do destino externo não está ligado, ou falta espaço. Ligue o destino e use **Fazer backup agora**. Enquanto o destino externo não estiver escolhido, a cópia fica só neste computador.
