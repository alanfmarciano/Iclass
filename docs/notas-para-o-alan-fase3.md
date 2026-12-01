# Notas para o Alan: o IClass 3.1.0

Este texto explica, em palavras simples, o que muda no seu IClass com a versão 3.1.0. Ela junta tudo o que ficou pronto nas fases 2 e 3. As notas, as faltas, os alunos, as provas e as apostilas de hoje continuam. Nada muda sozinho nas médias: as regras novas ficam desligadas até você ligar.

## Antes de tudo: avisos importantes

1. **Não atualize o IClass antes da nossa sessão no seu Windows.** Vamos atualizar juntos, num dia sem aula e sem prova. Até lá, não rode `git pull` nem copie arquivos novos para a pasta do IClass.
2. **O IClass vai mudar de pasta.** Hoje ele está dentro do Google Drive (`D:\Google Drive\AppsComIA\Iclass`). Pasta que sincroniza com a internet atrapalha o IClass: ela segura o arquivo dos dados enquanto o IClass grava, e a gravação pode falhar. Na sessão, o instalador novo copia os seus dados para `C:\IClass`, confere a cópia e só então começa a usá-la. A pasta de hoje fica guardada do jeito que está, como plano B. Os celulares e tablets que já têm o certificado do IClass não precisam instalar nada de novo.
3. **Para voltar para a versão anterior, use sempre "[V] Voltar para a versão anterior" no menu do IClass.** Ele faz uma cópia de segurança de agora e restaura a que o IClass fez sozinho antes da atualização. Nunca troque a versão copiando a pasta antiga por cima da nova: a versão antiga abre os dados novos sem avisar, e as coisas novas (tarefas, mensagens, grupos, critérios de avaliação, feriados, diário, certificados) ficam paradas no tempo. A opção [V] aparece depois da primeira atualização feita pelo instalador. Logo depois da mudança de pasta, o plano B é ligar o IClass pela pasta antiga, com o `ligarIclassV3.bat` de sempre (o que for feito na versão nova não vai junto).
4. **Contas de Secretaria e de Coordenação.** Elas passam a aparecer na hora de criar uma conta. A Secretaria cadastra e importa alunos, aprova matrículas, emite certificados e tira relatórios; a Coordenação só consulta, sem mudar nada. Se não quiser alguma delas, é só dizer que escondemos. O papel "Professor auxiliar" (faz chamada e acompanha a prova, sem ver notas) está pronto, mas escondido.
5. **Restaurar uma cópia de segurança volta os dados para o dia em que ela foi feita.** Alunos, cursos, turmas, notas, presença, certificados e critérios ficam como estavam naquele dia, e o que foi feito depois disso se perde. As cópias feitas **antes desta atualização** são a exceção: como elas não têm as funções novas, o que existe hoje dessas funções (tarefas, entregas, mensagens, grupos, diário, períodos letivos, feriados e os contatos com os responsáveis) fica como está. Antes de confirmar, o IClass mostra o que muda e o que fica. E antes de restaurar ele guarda sozinho uma cópia de como tudo estava ("Segurança (antes de restaurar)"): se você se arrepender, restaure essa.
6. **Se você mudar alguma resposta mais tarde, é um ajuste pequeno.** Nada fica esperando.

## Suas respostas já estão valendo

- **Nota e menção:** o boletim mostra a nota e a menção (MB, B, R, I) nos cursos em que você ligar os critérios de avaliação com as menções. Sem isso, o boletim continua só com a nota, como hoje.
- **Matrícula:** o aluno pode entrar digitando a matrícula no lugar do e-mail, e pode existir aluno sem e-mail (ele entra pela matrícula).
- **Diário de classe:** sai impresso por disciplina, uma folha por mês, com linhas de assinatura.
- **Mensagens:** o administrador pode ler as mensagens entre aluno e professor; cada leitura fica registrada na Auditoria, e as duas telas avisam isso.

## No dia da atualização

Eu acompanho a sessão. O que vai acontecer:

1. Você faz um backup do jeito de hoje (opção [7] do `ligarIclassV3.bat`) e desliga o IClass.
2. Primeiro testamos a versão nova numa cópia dos seus dados, para conferir que nenhuma nota, média ou falta muda.
3. Depois rodamos o **Instalar IClass.cmd**. O Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações** e em **Executar assim mesmo**. Ele pede uma vez a permissão de administrador (para liberar o IClass no firewall) e pergunta se o IClass deve ligar junto com o Windows.
4. Na primeira vez que liga, a versão nova faz sozinha uma cópia de segurança ("Antes da atualização") e só depois ajusta os dados. A janela mostra mensagens como "Migrando histórico de digitação" e "Protegendo senhas no formato antigo": isso só acontece uma vez.

Daí em diante, o IClass abre pelo atalho **IClass** da Área de Trabalho, que mostra este menu:

- **[1] Ligar o IClass**: liga e abre o painel. O IClass fica numa janela chamada **Servidor do IClass (não feche esta janela)**: pode minimizar, mas não feche.
- **[2] Desligar** e **[3] Reiniciar**: com prova em andamento, ele não desliga; espere a prova terminar.
- **[4] Fazer backup agora** e **[5] Restaurar um backup**.
- **[6] Endereço para os alunos**: mostra o endereço e o QR code para projetar.
- **[7] Redefinir a senha do administrador**: gera uma senha temporária.
- **[8] Modo demonstração**: um IClass de mentira, com dados de exemplo, para mostrar ou treinar sem mexer nos dados de verdade.
- **[9] Ligar junto com o Windows**: liga ou desliga essa opção.
- **[V] Voltar para a versão anterior** (aparece depois de uma atualização) e **[0] Sair** (fecha só o menu; o IClass continua ligado).

Durante uma prova, o IClass não deixa o computador dormir. Mesmo assim, deixe o notebook na tomada e com a tampa aberta.

## O que fazer depois de atualizar

1. **Senhas fracas.** No primeiro acesso, quem tem senha fraca (como "teste" ou "aluno123") escolhe uma nova: professor com pelo menos 10 caracteres, aluno com pelo menos 8. Peça a cada professor que entre uma vez antes da aula. O aluno nunca troca a senha no meio de uma prova.
2. **Todo mundo entra de novo uma vez.** Depois disso, reiniciar o IClass não tira mais ninguém da tela.
3. **Destino do backup.** Em **Sistema** > **Backup**, escolha um pendrive ou HD externo. O IClass faz backup sozinho todos os dias e guarda lá uma cópia completa, com as apostilas e os trabalhos dos alunos. Sem isso, o painel lembra que o backup está só neste computador.
4. **Exclusão no antivírus.** Vamos pôr a pasta `C:\IClass\dados` nas exclusões do Windows Defender: o IClass grava mais rápido.
5. **Certificado da conexão segura**, só nos aparelhos que abrem o painel do professor (o computador do projetor, o seu celular): abra o endereço da sala seguido de **/certificado** e siga o passo a passo da página. Confira se a impressão digital é igual à de **Sistema** > **Rede**.
6. **Termos de Uso e Política de Privacidade**, quando quiser: em **Instituição** > **Privacidade (LGPD)** > **Documentos**, revise os modelos (já vêm com os dados da escola) e publique (digite PUBLICAR). Até lá, ninguém precisa aceitar nada.
7. **Data de nascimento.** No próximo acesso, cada aluno vê "Antes de continuar", que pede a data de nascimento e, para menor de 18 anos, o responsável. Não bloqueia a entrada e nunca aparece na hora da prova.
8. **Compactar depois de anonimizar.** Quando anonimizar ou apagar de vez um aluno em "Cadastros encerrados", use depois **Sistema** > **Armazenamento** > **Compactar banco** (digite COMPACTAR, fora do horário de prova).

## O que há de novo para você e para os professores

### Tarefas e entregas

- Em **Tarefas**, o professor cria a tarefa com prazo e instruções e escolhe como o aluno responde: arquivo (foto, PDF...), texto ou link.
- O aluno manda pelo celular, em **Atividades**: pode tirar a foto na hora. O IClass diz se a entrega ficou atrasada.
- O professor corrige na tela da tarefa: vê a foto ou o PDF, dá a nota e um comentário e clica em **Devolver ao aluno**. Também pode **Pedir para refazer** ou **Prorrogar prazo** só para um aluno. A nota entra na média (dá para desmarcar "Conta na média").
- **Entregas pendentes** (novo, em **Relatórios**, ou pelo botão no alto da lista de tarefas): uma linha para cada aluno e tarefa que ele ainda deve, com a mesma situação que o aluno vê (**A fazer**, **Atrasada**, **Refazer**...). A nota zero sem entrega só aparece como "Não entregou (nota zero)" depois que você devolve essa nota. Aluno que saiu da turma não vira linha, mas um aviso conta as pendências dele. Dá para baixar em Excel ou imprimir.
- Os trabalhos dos alunos vão junto com a cópia completa do backup para o pendrive. Se um arquivo sumir do computador, **Trazer arquivos do destino externo** traz de volta.

### Provas

- **Seis tipos de questão**: uma correta, várias corretas, verdadeiro ou falso, número (com margem), resposta curta e dissertativa. Cada questão tem os seus pontos, e a nota é a soma. A questão pode ter foto, tabela e trecho de código.
- **Dissertativa** fica "Aguardando correção". Você corrige em **Resultados** > **Corrigir provas**, marcando a rubrica; o aluno só vê a nota depois que você publica.
- **Segunda chamada**: no "Para quem", escolha "Segunda chamada" e o IClass já marca quem faltou. Os outros nem veem essa prova.
- **Prova agendada**: escolha o dia e a hora de abrir e de fechar; ela abre e fecha sozinha. Se o computador estiver desligado na hora de abrir e for ligado antes da hora de fechar, ela abre atrasada e o IClass avisa em "Precisa de você". Ligado só depois da hora de fechar, a prova fica "perdida" e você decide.
- **Errou o gabarito?** "Corrigir gabarito" muda a resposta certa e refaz as notas, guardando a nota antiga com o motivo.
- **Banco de questões**, **anular a prova por cola** e **pedido de revisão** da nota pelo aluno.
- Depois de usar os tipos novos, a versão antiga do IClass não sabe corrigir essas questões: mais um motivo para voltar de versão só pelo **[V]**.

### Notas, critérios e boletim

- **Critérios de avaliação do curso** (em **Cursos e turmas** > **Critérios de avaliação**): média mínima, frequência mínima, etapas (bimestres) com peso, recuperação e menção. **Ver prévia** mostra, sem gravar nada, quantos alunos mudariam de média ou de situação. Desligar volta à média de antes.
- Em **Resultados** > **Plano de avaliação**, o professor escolhe a etapa e o peso de cada prova ou trabalho; **Nova avaliação da turma** serve para trabalho, seminário ou participação.
- **Quadro de notas**, **Minhas notas** do aluno, **Boletim (PDF)** com etapas e situação, e **Importar notas** por planilha.

### Turmas, calendário, chamada e grupos

- **Calendário**: botão **Feriados nacionais de ...** (escolha o ano e clique em **Adicionar**) e **Dia não letivo** para feriado da cidade ou recesso. Nesses dias a Chamada avisa que não há aula e o Dashboard não cobra a chamada. **Baixar agenda (.ics)** leva os feriados para o Outlook ou o celular.
- **Período letivo** (em **Cursos e turmas** > **Períodos letivos**), com etapas sugeridas pelo IClass. Ligue cada turma ao período em **Editar**.
- **Diário de classe**: na Chamada, o bloco **Conteúdo das aulas** guarda o que foi dado em cada aula; **Diário do mês** imprime.
- **Encerrar turma** no fim do semestre (digite ENCERRAR): as notas, a presença e o boletim ficam como estão, e a turma não recebe mais nota nem chamada. **Reabrir turma** pede um motivo.
- **Grupos de alunos**: para mandar aviso, material, chamada ou prova só para um grupo. **Sortear grupos** monta os grupos pela quantidade ou pelo número de alunos por grupo; a proposta aparece antes e só vira grupo em **Criar estes grupos**.

### Alunos e secretaria

- **Importar alunos por planilha** (em **Alunos** > **Importar planilha**, CSV ou Excel, até 500 alunos): o IClass reconhece as colunas pelo título, mostra os erros com o número da linha antes de gravar e, no fim, imprime uma tira de senha para cada aluno novo.
- **Juntar dois cadastros do mesmo aluno** (novo): quando o mesmo aluno foi cadastrado duas vezes, o administrador abre a ficha de um deles (em **Gestão acadêmica** > **Alunos**) e toca em **Mesclar com...**. O IClass mostra antes o que vai mudar, faz sozinho uma cópia de segurança ("Antes de mesclar cadastros") e pede para digitar MESCLAR. As notas, a presença, as provas, as tarefas, as mensagens e os certificados passam para o cadastro que fica. Nome, e-mail e matrícula continuam os do cadastro que fica; a data de nascimento, o telefone e o responsável do outro passam só quando faltam no que fica, e as adaptações de acessibilidade se somam. Se a junção mudaria uma nota ou a frequência de uma turma já encerrada, ela não acontece: reabra a turma, junte e encerre de novo. Para desfazer, restaure a cópia "Antes de mesclar cadastros" em **Sistema** > **Backup**.
- **Contas de Secretaria e de Coordenação** (em **Administradores** > **Nova conta**, escolhendo o **Papel** e as **Escolas atribuídas**).

### Mensagens e responsáveis

- **Mensagens** entre aluno e professor, dentro do IClass.
- **Avisar o responsável**: depois de **Concluir chamada**, a Chamada mostra quantos alunos faltaram e o botão **Avisar responsáveis**, com a mensagem pronta para cada um. **Abrir no WhatsApp** abre a conversa com o texto pronto; o IClass nunca manda nada sozinho. A ficha do aluno guarda o **Histórico de contatos**.
- Relatório **Responsáveis a avisar**: quem faltou no período, com o responsável e o telefone; o botão **Comunicado aos responsáveis** imprime o comunicado de todos de uma vez.

### Portal do aluno e "Ver como aluno"

- O aluno tem busca, apostila para imprimir, a frequência, o boletim e os certificados no celular.
- **Ver como aluno** (em Turmas, em Materiais e no cartão da turma do Dashboard): você vê o portal exatamente como o aluno vê. Nada do que você fizer ali é gravado, e a prova não começa.

### Relatórios e certificados

- **Relatórios** prontos: lista de alunos com coluna de assinatura, frequência, abaixo da frequência mínima, notas da turma, alunos sem acesso, entregas pendentes, responsáveis a avisar e os boletins da turma de uma vez. Cada um sai em Excel ou impresso.
- **Certificado** com código e QR code. Qualquer pessoa na rede da escola confere em **/validar** se ele é válido ou foi cancelado. Acerte a logo, a assinatura e o responsável **antes de emitir**: cada certificado guarda os do dia em que foi emitido. Na sessão eu coloco a logo e a assinatura com você (o campo pede o endereço da imagem, não o arquivo).

### Rede da sala

- Além do endereço com números e do QR code, os alunos podem digitar **http://iclass.local:3000**, que não muda quando o roteador troca o número do computador. Nem todo celular reconhece o nome: o QR code funciona sempre.
- Se a Wi-Fi estiver marcada como **Pública** no Windows, os alunos não entram: marque como **Rede privada** em **Configurações** > **Rede e Internet**.

## Para experimentar sem mexer nos dados de verdade

Use a opção **[8] Modo demonstração** do menu. Ela abre um IClass separado, com uma turma de exemplo (1DES): uma prova com os seis tipos de questão, oito provas esperando correção, uma segunda chamada pronta, uma prova agendada para o próximo dia útil e tarefas com entregas para corrigir e pendências. Entre pelos botões **Administrador**, **Professor** ou **Aluno** da tela de entrada. Esses botões só completam o que falta nos dados de exemplo: o que você fez na demonstração não é apagado por eles. Cada vez que você abre a demonstração pelo menu, ela começa do zero.

## Escolhas que ficam com você

- **Registro do teclado na prova**: o padrão é "Só atalhos suspeitos" (copiar, colar, botão direito, troca de janela), sem guardar o que o aluno digita. Em cada prova dá para escolher "Toda a digitação" ou "Não registrar o teclado".
- **Quem vê a Auditoria**: hoje, só o administrador. Se quiser que os professores vejam, é só pedir.
- **Painel em outro aparelho**: continua abrindo em qualquer aparelho da rede, com o aviso de conexão sem proteção. Em **Sistema** > **Rede** dá para deixar só no computador do IClass ou exigir a conexão segura.
- **Prazos de limpeza dos registros** (**Sistema** > **Retenção**): começam desligados; nada é apagado sozinho.
- **Entrega atrasada**: o padrão é aceitar e marcar como "Atrasada"; o professor muda em cada tarefa (com desconto por dia ou sem aceitar).

## Se algo der errado

- O IClass não abre para os alunos: confira se o IClass está ligado (menu, opção [1]), se o celular está na mesma Wi-Fi e se a rede está como **Rede privada**.
- "Não foi possível gravar os dados agora": espere alguns segundos e tente de novo; se repetir, me avise.
- Para qualquer dúvida, o menu **Ajuda** do IClass tem o passo a passo de cada tela, e a página **Novidades** mostra tudo o que mudou nesta versão.
