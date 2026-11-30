# Perguntas frequentes

<!--
Regras (contrato C4 do P6, fase 3): uma pergunta por título "## ... {#ancora}", resposta curta
logo abaixo. Não crie arquivo novo nesta pasta.
-->

## O IClass precisa de internet? {#precisa-de-internet}

Não. O IClass funciona pela rede da escola: os alunos entram pela Wi-Fi da sala, mesmo sem internet. Nada é mandado para fora da escola.

## Onde ficam os dados? {#onde-ficam-os-dados}

No computador onde o IClass está instalado (na instalação pelo pacote, em `C:\IClass\dados`, `C:\IClass\conteudo` e `C:\IClass\cursos-arquivados`). O backup diário guarda uma cópia dos dados (alunos, notas, provas e apostilas), mas não leva os arquivos da **Biblioteca** nem os arquivos que os alunos entregam nas tarefas. Escolha um destino externo (pendrive ou HD) em **Sistema > Backup**: ele recebe a cópia completa, com a Biblioteca, e uma cópia dos arquivos entregues, fora do computador.

## Como sei qual versão do IClass estou usando? {#qual-versao}

A versão aparece no rodapé do menu e em **Sistema > Sobre o IClass**, junto com as **Novidades** de cada versão.

## Os alunos precisam instalar algum aplicativo? {#aplicativo}

Não. Basta o navegador do celular ou do computador (Chrome, Edge, Firefox ou Safari atualizados). O aluno aponta a câmera para o QR code do **Endereço da sala** ou digita o endereço.

## O endereço dos alunos mudou. Por quê? {#endereco-mudou}

O endereço usa o IP do computador do IClass, e o roteador pode dar outro IP de uma aula para outra (ou quando o computador vai para outra sala). O IClass confere a rede a cada 30 segundos e o **Endereço da sala** mostra sempre o endereço de agora: projete de novo no começo da aula. Para não depender do IP, os alunos podem digitar o nome fixo `iclass.local` com a porta (veja **Instalação e rede > Nome na rede**), nos celulares que reconhecem o nome.

## O aluno pode entrar pela matrícula? {#matricula}

Pode. Na tela de entrada, o campo **E-mail ou matrícula** aceita os dois. O aluno sem e-mail cadastrado entra só pela matrícula.

## Um aluno esqueceu a senha. O que eu faço? {#aluno-esqueceu-senha}

Na lista de **Alunos** (ou na ficha do aluno), use **Redefinir senha**: o IClass gera uma senha temporária para você passar ao aluno, e ele escolhe uma senha nova no próximo acesso. O pedido que o aluno faz em **Senha > Solicitar nova senha**, na tela de entrada, só avisa você; quem gera a senha é o professor.

## A conta ficou esperando depois de várias senhas erradas. {#login-esperando}

Depois de 5 senhas erradas seguidas, a conta espera um pouco antes da próxima tentativa (a espera cresce a cada erro, até 15 minutos). Se foi o próprio aluno que errou, use **Liberar login** na lista de **Alunos**; para a conta de um professor, em **Administradores**.

## Como passo o IClass para outro computador? {#outro-computador}

No computador antigo, em **Sistema > Backup**, use **Baixar completo (ZIP)** (só o administrador). Instale o IClass no computador novo, crie a conta de administrador e, em **Sistema > Backup**, use **Restaurar de um arquivo** com esse ZIP. Na conferência, marque a opção de trazer os professores do backup. Os alunos, as notas, as provas, as apostilas e a Biblioteca vão junto. Os arquivos que os alunos entregaram nas tarefas não entram no ZIP: ligue no computador novo o pendrive ou HD que era o destino externo do antigo, escolha-o como destino em **Sistema > Backup** e use **Trazer arquivos do destino externo** (no cartão **Armazenamento**). Se o computador antigo nunca teve destino externo, escolha um nele e espere o backup do dia (ou use **Fazer backup agora**) antes de trocar. Se o painel pedir, aceite de novo a licença de uso: o aceite é de cada computador. Os aparelhos que tinham instalado o certificado da conexão segura precisam instalar o do computador novo.

## O que acontece com a prova se a luz ou a Wi-Fi cair? {#prova-sem-rede}

As respostas ficam guardadas no aparelho do aluno e são enviadas quando a conexão volta; o aluno continua respondendo. Se o computador do IClass desligar ou reiniciar, a prova continua quando ele liga de novo. Se voltou em até 15 minutos, o tempo que ficou parado é devolvido à turma sozinho e ninguém precisa entrar de novo. Se demorou mais, o tempo não volta sozinho: o Monitor avisa e o professor decide se dá mais tempo (quem já tinha passado do prazo tem a prova entregue com as respostas que chegaram). Se ficou mais de 60 minutos desligado, todos entram de novo com a senha. Durante a prova, o IClass não deixa o computador dormir.

## Dá para apagar um aluno? {#apagar-aluno}

O IClass não apaga ninguém sozinho. Na lista de **Alunos**, **Desligar aluno** tira o aluno da turma e guarda o histórico (notas e presença continuam nos documentos). Os desligados ficam em **Cadastros encerrados** (só o administrador), onde dá para reativar, **Anonimizar** (tira os dados pessoais) ou **Apagar de vez**.
