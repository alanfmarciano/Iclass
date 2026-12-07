# Manual do professor

Como usar o painel do IClass no dia a dia da sala. Cada parte tem o nome do item do menu. Nas telas com o botão **?** ao lado do título, ele abre a parte certa deste manual.

<!--
Regras para escrever aqui (contrato C4 do P6, fase 3):
- Este arquivo é o manual das telas do PAINEL. As telas do aluno ficam em aluno.md.
- Cada tema já tem o seu título com a âncora ("## Tarefas {#tarefas}"). Escreva só debaixo do
  título do seu tema; não mude o título, a âncora nem a ordem (é a ordem do menu).
- Não crie arquivo novo em web/src/features/help/conteudo/ (são só os cinco da D20).
- Tela nova do painel com PageHeader recebe helpTopic="<âncora>" e o botão "?" aparece sozinho;
  o npm run test:docs confere que a âncora existe aqui.
- Tema sem texto não aparece na Ajuda (fica só o título guardado aqui).
- Português simples, frases curtas, os nomes dos botões como estão na tela.
-->

## Primeiros passos {#primeiros-passos}

No IClass instalado do zero, depois de criar a conta de administrador, abre o assistente **Bem-vindo ao IClass**, em quatro passos:

1. **Sua instituição**: o nome, a sigla e a logo, que aparecem na entrada dos alunos e nos documentos impressos.
2. **Primeiro curso e turma**: o nome do curso, a turma e o período. A turma nasce fechada para autocadastro; marque **Deixar alunos se cadastrarem sozinhos** só se quiser.
3. **Alunos e professores**: atalhos para cadastrar os alunos e criar as contas dos professores.
4. **Sala e segurança**: o endereço da sala com o QR code, e os atalhos para escolher onde guardar a cópia do backup e publicar os Termos.

Em cada passo há **Voltar**, **Pular este passo** e **Continuar** (no último, **Concluir**); **Pular o assistente** encerra de vez. Se você sair por um atalho, abra o Dashboard para continuar de onde parou. Depois de concluído ou pulado, o assistente não abre mais: o endereço `/bem-vindo` leva ao Dashboard, e o cartão **Primeiros passos** mostra o que falta.

No Dashboard, o cartão **Primeiros passos** mostra o que ainda falta (o nome da instituição, o curso, a turma, os alunos, o primeiro material, o destino do backup, os Termos e a rede da sala), com um botão que abre a tela certa. Cada item fica marcado sozinho quando a coisa é feita. **Ocultar** tira o cartão (logo depois aparece **Mostrar de novo**, se foi sem querer); quando tudo estiver feito, ele some. O cartão e o assistente só aparecem numa instalação nova. O administrador vê os oito itens e é quem oculta o cartão; os professores e as outras contas do painel veem os itens das telas que abrem, sem o backup e os Termos (o nome da instituição só aparece para quem pode alterar a Identidade). Quem já usava o IClass não vê nenhum dos dois, nem depois de restaurar o próprio backup num computador novo.

## Dashboard {#dashboard}

A primeira tela depois de escolher o curso e a turma (no alto do painel, troque o curso e a turma quando quiser). De cima para baixo:

- **Agora**: a aula da grade que está acontecendo, com a situação da chamada ("Chamada ainda não lançada", "Chamada em rascunho" ou "Chamada lançada"), a prova em andamento com quantos já entregaram e quantos alunos estão com o IClass aberto. Em dia sem aula, diz por quê (feriado, recesso ou fora do período letivo) e qual é a próxima aula.
- **Precisa de você**: o que está esperando uma ação sua (chamada não lançada, provas e tarefas para corrigir, pedidos de revisão, mensagens, backup sem destino externo e outros). Toque no item para ir direto ao lugar certo, ou adie o lembrete por 24 horas. O sino no alto do painel junta os mesmos avisos.
- **Próximos 7 dias**: as aulas, provas, entregas e eventos da semana (abre o **Calendário**).
- **Pulso da turma**: a frequência, a média das provas e o engajamento (quantos alunos usaram o IClass), com a tendência.
- **Alunos que precisam de atenção**: os alunos com frequência abaixo do mínimo ou com notas baixas, com o motivo. Toque no aluno para abrir a ficha dele. Os botões **+** e **-** mostram mais ou menos alunos.
- **Frequência por disciplina**: aparece quando a chamada é feita por disciplina na maior parte das aulas.

**Exportar** baixa uma planilha (CSV) com a frequência, as faltas, a média e o risco de cada aluno da turma. Os botões **Endereço da sala** e **Chamada** ficam no alto. Quem não vê notas (como o Professor auxiliar) vê o Dashboard sem as médias.

## Endereço da sala {#endereco-da-sala}

Mostra o endereço que os alunos digitam no navegador e o QR code dele, em tela cheia, para projetar no quadro. Os alunos precisam estar na mesma rede Wi-Fi do computador do IClass.

O endereço tem o IP do computador e a porta, como `http://192.168.0.10:3000`. O aluno digita do jeito que está, com os dois-pontos e o número, ou aponta a câmera para o QR code. A página se atualiza sozinha a cada 30 segundos: se o computador mudar de rede ou de IP, o endereço novo aparece nela. O botão **Endereço da sala** do Dashboard e do Monitor mostra o mesmo, numa janela, com **Copiar endereço** e **Projetar em tela cheia**.

Quando o nome na rede está funcionando, aparece também "ou digite `http://iclass.local:3000`": um endereço que não muda quando o IP muda. Nem todo celular reconhece o nome, por isso o QR code continua com o IP. A situação do nome fica em **Sistema > Rede** (veja **Sistema**, abaixo, e **Instalação e rede > Nome na rede**).

## Matrículas {#matriculas}

Quando a turma está aberta para autocadastro, o aluno cria a conta na tela de entrada, em **Cadastro**, escolhendo o curso e a turma. O pedido chega aqui, em **Matrículas**, como **Pendente**. Quem aprova é o administrador ou a Secretaria.

- **Aprovar**: escolha a turma do aluno e confirme em **Aprovar matrícula**. O acesso ao curso é liberado na hora.
- **Recusar**: escreva o motivo, que o aluno vê, e toque em **Confirmar recusa**.

Os filtros **Pendentes**, **Aprovadas**, **Recusadas**, **Canceladas** e **Todas** e a busca (por aluno, e-mail ou turma) ajudam a achar um pedido. Para a turma não receber pedidos novos, feche o autocadastro dela em **Cursos e turmas**.

## Provas {#provas}

Aqui você monta as avaliações do curso e aplica na turma. Escolha a prova, prepare a aplicação e abra a sala de espera quando os alunos estiverem prontos. Durante a prova, acompanhe tudo pelo **Monitor**.

<!-- P3 escreve aqui: editor de questões, tipos novos, preparar aplicação, segunda chamada e agendamento. -->

**Tipos de questão.** Em **Editar conteúdo** (ou **Nova prova**), escolha o **Tipo da questão**:

- **Uma correta**: marque a alternativa certa (de 2 a 8 alternativas).
- **Várias corretas**: marque todas as certas. Com **Pontuação parcial** ligada, cada certa marcada vale uma parte e cada errada desconta uma parte, sem ficar negativa; desligada, é tudo ou nada.
- **Verdadeiro ou falso**: escreva a afirmação e marque se ela é Verdadeiro ou Falso.
- **Numérica**: a resposta certa (aceita vírgula), a tolerância (por exemplo, 3,5 com tolerância 0,25 aceita de 3,25 a 3,75) e a unidade, que aparece ao lado do campo do aluno.
- **Resposta curta**: as respostas aceitas. Maiúsculas, acentos e espaços a mais não contam.
- **Dissertativa**: a resposta esperada (só você vê) e, se quiser, a rubrica: os critérios e os pontos de cada um. A soma dos critérios precisa ser igual aos pontos da questão; o editor mostra a soma e oferece **Usar ... como pontos**.

Na numérica e na resposta curta, **Mandar para mim quando a resposta não bater** deixa a resposta diferente para você corrigir, em vez de valer zero.

**Pontos.** Cada questão vale de 0,1 a 100 pontos (padrão 1). O topo do editor mostra o total da prova. A nota é a proporção dos pontos que o aluno fez.

**Texto, imagem e prévia.** O enunciado, as alternativas e a explicação aceitam Markdown: `**negrito**`, `` `código` ``, bloco de código entre três crases, tabela e imagem. No enunciado e na explicação, use a barra acima do campo (Negrito, Código, Tabela, Imagem); nas alternativas, digite o Markdown direto no campo (por exemplo, `` `ls -l` ``). A imagem é enviada do computador ou do celular (JPG, PNG, GIF ou WebP) e só aparece para o aluno durante a prova dele. Ao lado do campo (no celular, na aba **Prévia**) a questão aparece como o aluno vai ver, com a resposta certa embaixo. A **Explicação** aparece para o aluno só quando você libera o gabarito. Em **Mais detalhes** ficam a dificuldade, as habilidades e as etiquetas.

**Antes de salvar.** Trocar o tipo não apaga o que já foi escrito. Se faltar alguma coisa, o editor diz o que é ("Questão 2: informe o valor da resposta numérica.") e não salva até você completar. Excluir uma questão preenchida pede confirmação; ela só sai da prova quando você salva.

**Montagem e impressão.** A prévia da montagem mostra o tipo, os pontos e o total. Na prova online, **Versões online** vai até 4. Na impressa, cada folha tem o cabeçalho da escola (nome e dados de **Escolas / Instituições**, logo da **Identidade visual**); a numérica tem uma linha para a resposta, a resposta curta tem duas e a dissertativa tem doze; o verdadeiro ou falso é marcado no cartão-resposta (V ou F); o cartão-resposta traz só as questões de escolha, e o gabarito do professor traz as respostas de todos os tipos e a rubrica das dissertativas.

**Como montar.** Na prova online, o cartão **Montagem** tem **Como montar**. Com **Versões (máx. 4)**, todos recebem as mesmas questões; cada versão (de A a D) muda a ordem das questões e das alternativas. Com **Sorteio por aluno**, cada aluno recebe questões sorteadas da montagem, sem repetir: crie um grupo para cada parte da prova (por exemplo, **Quantidade** 2 com **Dificuldade** Fácil e outro grupo com 1 Difícil) e, se quiser, filtre por **Origem** (escritas na prova ou vindas do banco), **Categoria do banco** e **Etiqueta**. Embaixo de cada grupo aparece quantas questões combinam com o filtro; uma questão que serve para dois grupos fica no primeiro. No sorteio, a montagem é a prova inteira, menos as questões que você tirou da prévia com **Remover**. O sorteio é feito quando o aluno começa a prova: recarregar a página ou trocar a versão dele no Monitor não muda as questões que ele tirou. **Aplicar prova novamente** também tem **Como montar**, com as questões daquela configuração. A prova online é montada pelo IClass a partir da prova gravada, e a impressa é conferida com ela antes de ir para o histórico: se a prova foi editada em outra aba, recarregue a página e monte de novo.

**Para quem é a aplicação.** No cartão **Para quem**, escolha **Turma inteira** (o normal), **Segunda chamada**, **Escolher alunos**, **Recuperação** ou, se a turma tem grupos, **Um grupo** (os alunos do grupo escolhido, como ele está na hora de preparar). A nota da segunda chamada conta como a da prova regular; a da recuperação entra como recuperação, pela regra dos critérios de avaliação do curso (sem critérios, como mais uma nota). Na segunda chamada, o IClass já marca quem ainda não fez a prova regular; quem já fez aparece com a etiqueta **Já fez**. Numa nova segunda chamada, quem já entregou a anterior continua marcado e aparece com **Fez a segunda chamada**: desmarque se ele não precisa fazer de novo. Só os alunos marcados veem a prova e conseguem começar. Depois de preparar, o botão **Alunos desta aplicação** muda a lista enquanto a aplicação não terminar.

**Exceção por aluno.** Em **Exceção por aluno**, dê até 5 tentativas extras para um aluno ou, com o cronômetro **Quando cada aluno iniciar**, um prazo **Pode começar até** só para ele. Escreva o motivo: ele fica na Auditoria. O aluno vê o limite dele no cartão da prova e, nas instruções da prova, o limite e o prazo. Quem já começou antes do prazo continua a prova depois dele. Para tirar só o prazo e manter as tentativas extras, use **Tirar o prazo**.

**Corrigir o gabarito depois da prova.** Descobriu, depois de encerrar, que a resposta certa de uma questão era outra (um aluno reclamou, por exemplo)? Em **Aplicações anteriores**, abra a preparação: o cartão **Aplicações online desta preparação** tem **Corrigir gabarito** em cada aplicação encerrada ou em andamento. Escolha a questão, marque a resposta certa (as letras são as da prova original, com o texto de cada alternativa; na numérica, o valor e a tolerância; na resposta curta, as respostas aceitas, uma por linha) e escreva o motivo. **Ver impacto** mostra, sem mudar nada, quem muda de nota ("Muda a nota de 7 alunos (3 já publicadas: eles serão avisados)."); depois dele, **Corrigir gabarito** grava. Só a resposta certa muda: o texto e a ordem da prova ficam como os alunos viram, inclusive nas versões embaralhadas. A nota de antes fica no histórico da nota com o motivo, a correção fica na Auditoria e no registro da aplicação, e quem já tinha a nota publicada recebe **Nota alterada** no sino. A dissertativa não tem gabarito para corrigir aqui. Questão anulada só é corrigida marcando **Tirar a anulação**. A preparação de onde a aplicação saiu também passa a usar a resposta certa: **Imprimir** e **Aplicar online** de novo nela (a segunda chamada, por exemplo) já saem com ela, e a aplicação dela já preparada que ainda não começou também. Se outra aplicação online da mesma preparação, nesta turma, já começou (uma segunda chamada já feita, por exemplo), ela fica com as notas dela: **Ver impacto** avisa, e você corrige cada uma pelo botão dela. A preparação é de cada turma: a mesma prova em outra turma tem a preparação dela e é corrigida lá. A avaliação no editor não muda: corrija lá também para as provas que você montar de novo. A aplicação que ainda não começou não tem este botão, porque ninguém tem nota: ela guarda o gabarito de quando foi preparada, então corrija a questão no editor e prepare de novo por **Preparar e abrir monitor** (a nova preparação substitui a antiga). Não use o **Aplicar online** dessa preparação: ele reaplica a resposta antiga. Se outra aplicação dessa preparação já começou, corrigir o gabarito por ela já leva a resposta certa à que está preparada.

**Controlar a aplicação por aqui.** Com a prova aberta, o cartão **Aplicação online** mostra a situação da aplicação e só os botões que cabem nela: preparada (ou agendada), **Abrir Monitor** (é lá que você inicia) e **Cancelar aplicação**, que pede confirmação e tira a prova dos alunos antes de começar (a montagem continua em **Aplicações anteriores** para preparar de novo); em andamento ou na sala de espera, **Pausar** e **Finalizar**; pausada, **Retomar prova** e **Finalizar**. Encerrada ou cancelada, nenhum.

**Se o aluno sair da tela da prova.** Na montagem online e em **Aplicar prova novamente**, o campo **Se o aluno sair da tela da prova** diz o que acontece quando o aluno sai da aba, da janela ou da tela cheia no meio da prova (a tela do celular que apaga também conta). A prova dele pausa na hora e a saída aparece no **Monitor**. Com **Volta sozinha em até 60 s (padrão)**, **em até 30 s** ou **em até 2 min**, a tela de pausa do aluno mostra quanto tempo falta e o botão **Voltar à prova**: quem volta dentro do prazo continua a prova sem você, até 3 vezes por tentativa; depois disso, ou passado o prazo, só você libera, pelo **Monitor**. Com **Trava até eu liberar**, toda saída trava a prova até você liberar. Quem sai pelo botão **Sair** da prova também espera você liberar. Se você liberar um aluno que está fora da página da prova (em outra aba ou outro aplicativo), a saída conta de novo e aparece no **Monitor**: a prova só volta quando ele estiver nela. A escolha fica no **Registro da aplicação**, em **Resultados**, e as instruções da prova dizem o prazo ao aluno.

**Link direto para a prova.** Ao abrir uma prova, o endereço do navegador passa a terminar em `?prova=` e o código dela (por exemplo, `/provas?prova=Avaliacao_1`). Copie esse endereço para voltar direto à prova, ou recarregue a página sem perder a prova aberta.

**Agendar a prova.** No cartão **Quando**, **Eu abro pelo Monitor** é o de sempre: a aplicação fica preparada até você iniciar. Com **Agendar dia e horário**, escolha o dia, a hora de abrir e a de fechar (no relógio da escola; de 5 minutos a 12 horas, até 60 dias à frente). Se a prova passa da meia-noite, marque **Fecha no dia seguinte**. A prova abre sozinha no horário (na sala de espera, se ela tiver) e fecha sozinha, entregando o que cada aluno salvou. Os alunos veem **Agendada** com o horário em **Provas** e no **Calendário**, sem as questões. Se o dia não tem aula na turma ou se o horário é menor que a duração da prova, o cartão avisa antes de preparar. O computador do IClass precisa estar ligado: se ele ligar depois da hora de abrir, a prova abre na hora em que ele ligou e o **Precisa de você** avisa; se ligar só depois da hora de fechar, a prova não abre sozinha, e o Monitor e o **Precisa de você** mostram **A prova agendada não abriu** (agende de novo ou inicie pelo Monitor).

## Banco de questões {#banco-de-questoes}

O banco guarda questões para usar em outras provas, nos seis tipos. Abra pelo botão **Ver banco de questões** em Provas ou, com a prova aberta no editor, pelo botão **Banco de questões** (aí cada item tem **Adicionar**).

**Encontrar.** Busque pelo texto (sem se preocupar com acento) e filtre por categoria, tipo, dificuldade e etiqueta. Cada questão mostra em quantas aplicações foi usada e o % de acerto; a conta usa só as entregas consideradas das suas turmas e não conta a dissertativa que ainda aguarda correção.

**Guardar e editar.** Na questão da prova, **Salvar no banco** guarda uma cópia (a categoria é o tema da prova). **Nova questão** e **Editar** usam o mesmo cartão do editor da prova; em **Mais detalhes** ficam a dificuldade, as habilidades e as etiquetas. Cada alteração sobe a revisão e fica na Auditoria. A questão que veio do banco aparece com a etiqueta **Do banco**; é por ela que o banco conta os usos e os acertos.

**Arquivar e excluir.** **Arquivar** tira a questão da lista sem apagar (ligue **Mostrar arquivadas** e use **Desarquivar** para trazer de volta). **Excluir** apaga de vez e pede confirmação.

**Importar.** No banco, **Importar** traz questões de um arquivo **GIFT** (o formato de texto do Moodle: no Moodle, use Banco de questões > Exportar > Formato GIFT; também é o que outro IClass exporta) ou de uma **planilha CSV** (no Excel, use **Salvar como** e escolha **CSV UTF-8 (separado por vírgulas)**; o arquivo .xlsx não é aceito). Escolha o arquivo ou cole o texto e toque em **Ver prévia**: nada entra no banco antes disso. A prévia mostra quantas questões estão prontas, as que têm erro (com a linha do arquivo, por exemplo "Linha 12: Marque exatamente uma alternativa correta.") e as repetidas, que já estão no banco ou aparecem duas vezes no arquivo. As repetidas ficam de fora, a não ser que você ligue **Importar também as repetidas**. As questões com erro ficam de fora; corrija o arquivo e importe de novo só elas. A questão sem categoria entra na categoria que você escrever (ou em **Geral**). O limite é de 2 MB e 2.000 questões por arquivo.

No GIFT, uma questão por bloco, com uma linha em branco entre elas: `{=certa ~errada}` é uma correta, `{~%50%A ~%50%B ~%-100%C}` várias corretas, `{T}` ou `{F}` verdadeiro ou falso, `{#3.5:0.1}` numérica (valor e tolerância), `{=resposta =outra}` resposta curta e `{}` dissertativa. Seta numa alternativa (`{=p->next ~p.next}`) é texto normal; a questão de associação do Moodle (só com `=` e `->`, sem `~`) não existe no IClass e aparece como erro. A questão do Moodle com duas certas em que o aluno marca uma (`{=80 =8080 ~21}`) vira **Várias corretas**, e a prévia avisa para você conferir. O texto informativo do Moodle (a "descrição", sem as chaves `{ }`) não existe no IClass e aparece como erro da linha; se a ideia era uma dissertativa, escreva `{}` no fim.

Na planilha, a primeira linha é o cabeçalho: **Enunciado** é obrigatória; as outras colunas são **Categoria**, **Tipo** (Uma correta, Várias corretas, Verdadeiro ou falso, Numérica, Resposta curta ou Dissertativa), **Alternativa A** a **Alternativa H**, **Correta** (B, ou A, C), **Pontos**, **Valor**, **Tolerância**, **Unidade**, **Respostas aceitas**, **Revisão**, **Resposta esperada**, **Rubrica** (Ideia: 2 | Clareza: 1), **Explicação**, **Dificuldade**, **Habilidades**, **Etiquetas** e **Pontuação parcial**. Listas são separadas por "|"; para um "|" dentro do item (como em `ls | grep txt`), escreva `\|` (`ls \| grep txt`), como a exportação faz. O jeito mais fácil de ter o modelo é exportar o banco em planilha.

**Exportar.** **Exportar** baixa as questões da lista, com os filtros de agora: em **GIFT**, para levar ao Moodle ou a outro IClass (pontos, dificuldade e rubrica vão juntos), ou em **planilha (CSV)**, que abre no Excel com os acentos. A imagem da questão não vai no arquivo, só o endereço dela: a tela avisa quantas questões têm imagem, o arquivo GIFT lista os nomes das imagens e, em outro computador, você envia cada imagem de novo pelo editor.

## Monitor {#monitor}

Acompanha a prova em andamento: quem entrou, quem está respondendo, quem saiu da tela e quem já entregou. Pelo Monitor você manda mensagem para um aluno ou para a turma, ajusta o tempo e encerra a aplicação. O botão **Endereço da sala** mostra o QR para quem ainda não entrou.

**A linha do aluno.** O olho abre **Ver respostas** e o resto fica no botão **⋯** (**Mais ações de** e o nome do aluno). Com a prova do aluno bloqueada, a coluna **Foco** mostra **Bloqueado**, o motivo e o botão **Liberar**, que libera a prova. As colunas **IP** e **Versão** aparecem só em telas largas; nas menores, o IP fica embaixo do nome e a versão vai para o menu (**Versão da prova**). No celular e no tablet, cada aluno é um cartão com as mesmas informações e os mesmos botões. O IP é só uma informação de apoio: vários alunos podem aparecer com o mesmo endereço, na escola e no IClass pela internet.

**A barra de cima.** Só aparecem os botões que cabem na situação da prova: preparada, **Iniciar prova e avisar alunos**; na sala de espera, **Iniciar agora**; em andamento, **Pausar**; pausada, **Retomar prova**; encerrada, **Liberar nota para o aluno** e **Ver resultados**. **+5 min** (para a turma toda) e **Aviso à turma** ficam ao lado e **Finalizar** fica à direita, enquanto a prova está aberta. Em **Mais ações** ficam a **Sala de espera**, o **Histórico msgs**, o **Analytics** e, na prova preparada que não vai mais acontecer, **Cancelar aplicação** (com confirmação; a montagem continua em Provas). Na sala de espera, o tempo se ajusta pelos botões **−1 min** e **+1 min** ao lado da contagem.

No botão **⋯** (Mais ações) da linha do aluno ficam também as ações só dele:

- **Ajustar tempo** e **Enviar mensagem**, enquanto a prova está aberta.

- **Recolher prova**: entrega a prova agora, com as respostas que o servidor já salvou. Use quando o aluno precisa sair ou quando a prova dele tem de terminar antes da turma. O motivo é opcional.
- **Reabrir prova**: a entrega volta para a mesma tentativa, com as respostas e o tempo que faltava quando ela foi entregue. Não conta como tentativa nova. Só funciona com a prova em andamento e a nota ainda não publicada, e o motivo é obrigatório (fica no registro da aplicação). Entrega feita antes desta versão do IClass não pode ser reaberta: dê uma tentativa extra.
- **Dar tentativa extra**: o aluno ganha mais tentativas nesta aplicação (até 5 no total). As entregas que ele já fez continuam valendo.
- **Anular tentativa**: para cola ou outra quebra das regras. Escolha **Fica zero (recomendado)**, e a tentativa conta na nota com zero, ou **Não conta**, como se o aluno não tivesse feito. O motivo é obrigatório e fica na Auditoria. Se a prova ainda está em andamento, ela é recolhida antes, com as respostas salvas. A nota não é apagada: **Desfazer anulação** (também com motivo) devolve a nota de antes. Funciona também depois de encerrar a aplicação. A tentativa anulada não volta para a prova pelo **Reabrir** nem pelo **+N min** da turma: desfaça a anulação antes. Precisa da permissão de Resultados: o Professor auxiliar não vê estas duas opções.

**Outro aparelho e troca de rede.** Se o aluno entra com a mesma conta em outro aparelho no meio da prova, a linha dele mostra **Entrou de outro aparelho às 10:42** e, se a aplicação foi preparada com **Travar até eu liberar** (o padrão, em **Outro aparelho no meio da prova**), a prova fica **Bloqueado** até você clicar em **Liberar** (coluna **Foco**). Entrar de novo com a prova aberta também conta, mesmo no mesmo computador (outro navegador, janela anônima): quando o computador do aluno travou e ele passou para outro, é só clicar em **Liberar**. Com **Só avisar no Monitor**, a prova continua no aparelho novo. Sair da conta com a prova em andamento e entrar de novo conta do mesmo jeito. O IP e o navegador de antes e de agora aparecem ao passar o mouse no selo, no painel do aluno (o botão do teclado na linha, quando o registro do teclado está ligado; conta em **Entradas em outro aparelho**) e no **Registro da aplicação**, em **Resultados**. **Mudou de IP** aparece quando o mesmo aparelho ganha outro endereço de rede (o celular que perde a Wi-Fi e volta com outro IP, por exemplo): a prova não trava. Com os dados móveis o celular não chega ao IClass instalado na escola, sem internet: o aluno precisa ficar na Wi-Fi da sala. No IClass pela internet, o celular que sai da Wi-Fi e segue pelos dados móveis também só mostra **Mudou de IP**. **Mesmo IP de Fulano** aparece quando 2 ou 3 alunos estão no mesmo endereço de rede numa prova em que os outros têm endereços diferentes: confira se não estão no mesmo aparelho. Se muitos alunos aparecem com o mesmo endereço (o roteador da sala ou o proxy do servidor), o Monitor avisa e não marca ninguém.

Em **Ajustar tempo**, os botões −5, +5 e +10 preenchem os minutos, e o motivo é opcional. Em **Enviar mensagem** e **Aviso à turma** há avisos prontos, e a janela mostra para quem a mensagem vai.

**Computador do IClass desligado no meio da prova.** Quando o IClass volta em até 15 minutos, o tempo parado é devolvido a todos sozinho e o Monitor avisa. Se ficou mais de 15 minutos fora do ar, o tempo não volta sozinho: o aviso do Monitor diz quanto tempo foi, e você decide se dá mais tempo à turma em **+5 min** ou a um aluno em **Ajustar tempo** (quem já tinha passado do prazo tem a prova entregue com as respostas que chegaram). Com mais de 60 minutos fora do ar, todos entram de novo com a senha.

**Prova agendada.** No topo do Monitor, **Abre sozinha em 20/11 às 08:00** mostra o horário, com **Mudar horário** e **Cancelar agendamento** (a aplicação continua preparada). Para começar antes, inicie como sempre: ela fecha sozinha no horário marcado do mesmo jeito. Depois de aberta, **Fecha sozinha em ...** mostra a hora do fechamento, que anda junto com as pausas e com os minutos dados à turma (**+N min**). **Não encerrar sozinha** tira o fechamento automático: aí você encerra pelo Monitor. Quem estava fazendo a prova no fechamento aparece com **Entregue no horário de fechar da agenda, com as respostas salvas** (também em **Resultados**).

Abriu o Monitor em outro computador, no projetor ou fechou a aba? Em **Token de acesso**, **Mostrar token** traz o mesmo token, sem trocar (cada vez fica no registro da aplicação). Se a aplicação é de antes desta versão ou veio de um backup de outro computador, o IClass não tem como mostrar o token de novo: use **Gerar outro**. Quem já entrou continua na prova.

## Tarefas {#tarefas}

Tarefa é um trabalho com prazo que o aluno entrega pelo IClass: um arquivo (PDF, foto, documento, código, o arquivo do programa do curso), um texto ou um link. Fica em **Avaliações > Tarefas**, dentro da turma.

**A lista.** Cada cartão mostra o prazo (com quanto falta), a situação (**Rascunho**, **Publicada** ou **Arquivada**) e, depois de publicada, quantas entregas estão **Para corrigir**, quantas chegaram **Atrasadas** e quantos alunos estão **Sem envio**. Em **Mostrar** você vê só as publicadas, só os rascunhos ou só as que têm entrega para corrigir (o aviso do Dashboard abre assim).

**Criar.** Toque em **Nova tarefa**. Escreva o título e as instruções (negrito, listas e links como nas apostilas; **Prévia** mostra como o aluno vai ler). Se quiser, ligue a tarefa a um módulo e a uma unidade e escolha materiais de apoio da Biblioteca. Em **O aluno responde com**, marque arquivo, texto ou link. Com arquivo, escolha os tipos aceitos, até quantos arquivos e de quantos MB cada; o tamanho vai até o limite das entregas em **Sistema**. Programa do curso que não está na lista (Packet Tracer, por exemplo)? Escreva a extensão em **Formatos do curso** (.pkt). Programas que se instalam ou rodam sozinhos (.exe, .bat e afins) nunca são aceitos.

**Prazo.** O prazo é a data e a hora no relógio da escola. **Encerrar envios em** é opcional: depois dele, nada chega, nem atrasado. Em **Depois do prazo**, escolha entre aceitar e marcar como atrasada, aceitar com desconto na nota (tanto por dia, até um máximo) ou não aceitar. A frase "O aluno lê" mostra como a regra aparece para ele. **Aparecer para os alunos** pode ser assim que publicar ou numa data.

**Rascunho e publicar.** **Salvar como rascunho** guarda sem os alunos verem (o rascunho pode ficar sem prazo). **Publicar** exige o prazo; a tarefa aparece para a turma e o aluno recebe o aviso no sino. Mudar o prazo de uma tarefa que já tem entrega ou nota lançada pede o motivo, que fica na Auditoria.

**Arquivar e excluir.** **Arquivar** tira a tarefa dos alunos e guarda as entregas e as notas; ela fica na aba **Arquivadas**, de onde volta com **Reativar**. **Excluir** só aparece na tarefa sem nenhum registro de aluno: nem entrega, nem nota lançada, nem prazo prorrogado.

**Entregas da turma.** Toque no título da tarefa (ou em **Entregas**) para ver a lista da turma: cada aluno com a situação (**Sem envio**, **Para corrigir**, **Corrigida, sem devolver**, **Refazer (esperando o aluno)** ou **Devolvida**), quando enviou, se chegou atrasada e a nota. Em **Mostrar**, veja só quem está para corrigir, as corrigidas, as atrasadas, quem não enviou ou as devolvidas. No celular, a lista vira cartões.

**Corrigir.** Toque em **Corrigir** (ou **Abrir**) no aluno. O painel mostra a entrega: a versão (o aluno pode mandar de novo; escolha em **Versão**), a hora que chegou no relógio da escola, os arquivos, o texto e o link. Foto (JPG, PNG, WebP, GIF) e texto aparecem ali mesmo; PDF abre em outra aba com **Abrir**; o resto (Word, planilha, ZIP, arquivo do programa do curso, foto HEIC do iPhone) você baixa com **Baixar**. O link do aluno aparece como texto: confira antes de tocar em **Abrir**.

**Nota e comentário.** Digite a nota de 0 a 10 (aceita vírgula: 8,5) e o comentário para o aluno. Se a entrega chegou atrasada numa tarefa com desconto, o painel mostra a conta antes de salvar ("Atraso de 2 dias: -20%, nota final 6,4."); cada dia começado conta como um dia. **Dispensar desconto** tira o desconto só deste aluno. **Salvar** guarda sem o aluno ver; **Devolver ao aluno** mostra a nota e o comentário para ele e avisa no sino. **Próximo aluno** segue a ordem da lista que estava na tela quando você abriu o painel. Se você digitou e não salvou, o IClass pergunta antes de sair.

**Nota já devolvida.** Mudar a nota ou o comentário de uma correção que o aluno já vê pede o motivo, que fica na Auditoria.

**Outras ações.** Em **Pedir para refazer**, escreva o que o aluno precisa refazer e o novo prazo; ele manda uma versão nova e a correção volta para você. **Prorrogar prazo** dá um prazo só para aquele aluno (o da turma não muda) e pede o motivo; o aluno aparece com **Prazo próprio**. **Entrega em mãos** registra o trabalho entregue fora do IClass (papel, pendrive, apresentação), com uma observação e, se quiser, a nota. Aluno sem entrega nunca recebe zero sozinho: sem envio, só a nota zero que você lança ou a entrega em mãos.

**Devolver todas.** **Devolver todas as corrigidas** devolve de uma vez as correções salvas com nota. A que recebeu versão nova depois da correção fica de fora, para você conferir.

**Baixar entregas (ZIP).** Baixa os arquivos da turma num ZIP, uma pasta por aluno, só a última versão ou todas. Serve para corrigir no computador ou guardar.

**Copiar para outra turma.** Cria a mesma tarefa como rascunho noutra turma sua, com o prazo que você escolher (ou sem prazo). As entregas não vão junto.

**A nota na média.** A nota devolvida aparece no quadro de notas de **Resultados** como uma coluna **Tarefa: título**, logo depois das provas do módulo da tarefa, e entra na média do aluno como uma avaliação de peso 1. A correção salva e ainda não devolvida aparece só para você. Desmarque **Conta na média** no formulário da tarefa para a nota aparecer sem entrar na média. Com os critérios de avaliação do curso ligados, a tarefa aparece no **Plano de avaliação** da turma, onde você escolhe a etapa e o peso; desmarcar **Conta na média** marca **Não conta** no plano, e o contrário também vale. Arquivar a tarefa tira as notas dela da média até reativar. Depois que alguma nota foi devolvida, arquivar, reativar e mudar **Conta na média** pedem um motivo, que fica na Auditoria: os alunos já viram a média com aquela nota.

**Entregas pendentes.** O botão **Entregas pendentes**, no alto da lista, abre o relatório de mesmo nome em **Relatórios**, já com o curso e a turma: uma linha por aluno e tarefa que ele ainda deve. Entra quem não enviou (mesmo com a nota zero que você lançou) e quem você pediu para refazer e ainda não mandou a versão nova. Cada linha diz a situação que o aluno vê em Atividades (**A fazer (no prazo)**, **Atrasada**, **Refazer**, **Encerrada sem envio** ou **Turma encerrada**) ou **Não entregou (nota zero)**, quando você devolveu a nota zero sem entrega (o aluno vê **Devolvida** com o zero). Com a nota zero só salva, o aluno ainda não a vê e ainda pode enviar: a linha mostra a situação dele seguida de **· nota zero ainda não devolvida** (por exemplo, **Atrasada · nota zero ainda não devolvida**). A linha traz também o prazo daquele aluno (com a prorrogação ou o prazo do refazer, marcado em **Prazo individual**) e os dias de atraso, contados como no desconto: cada dia começado conta como um dia. Os números batem com os da lista da tarefa: as linhas de uma tarefa são os **Sem envio** mais os **Refazer** dos alunos ativos da turma. Quem mudou de turma ou teve o cadastro encerrado continua na lista da tarefa, mas não vira linha: um aviso conta essas pendências. Rascunho, tarefa arquivada e tarefa que ainda não apareceu para os alunos ficam de fora (a que ainda não apareceu é contada num aviso), e o aviso também diz quantas entregas esperam a sua correção (o **Para corrigir** das tarefas). Filtre por grupo ou por aluno; para levar ao conselho de classe ou mandar à coordenação, use **Baixar Excel (XLSX)** ou **Imprimir / PDF**.

A Coordenação vê as entregas, abre os arquivos e baixa o ZIP, mas não corrige.

**Quando o aluno sai da escola.** Em **Cadastros encerrados**, **Anonimizar** guarda as entregas com um código no lugar do nome (a situação, as datas, o atraso e a nota ficam; o texto, o link, o seu comentário e o nome dos arquivos saem) e **Apagar de vez** tira as entregas. Nos dois casos, os arquivos vão para a lixeira de arquivos em **Sistema**, que só o administrador vê; na correção, o arquivo aparece como "tirado da entrega quando o cadastro do aluno foi anonimizado". O seu comentário, a observação da entrega em mãos e o motivo da prorrogação saem também da Auditoria. Ao arquivar um curso em **Turmas**, as tarefas e as entregas vão junto para o pacote do curso e voltam quando ele é restaurado.

**Cópia dos arquivos enviados.** Os arquivos dos alunos não entram no arquivo de backup: o backup de todo dia os copia para a pasta "entregas" do pendrive ou HD externo escolhido em **Sistema**, só o que é novo. O cartão **Armazenamento** mostra quantos ainda não têm cópia e quando foi a última; se o computador for trocado, o administrador liga o mesmo pendrive ou HD no computador novo, escolhe-o como destino no cartão **Backup** e usa **Trazer arquivos do destino externo** para trazê-los de volta (o IClass acha a pasta que o computador de antes deixou lá). Se um arquivo deste computador deixar de conferir com o que o aluno enviou (disco com defeito, vírus), a cópia do pendrive não é trocada por ele: o cartão mostra "Diferentes do registro" e **Trazer arquivos do destino externo** põe a cópia boa no lugar (o arquivo estragado vai para a lixeira). Restaurar um backup antigo não apaga os arquivos, mas tira as entregas feitas depois dele (a prévia avisa). Restaure sempre no IClass da mesma versão em que o backup foi feito ou numa mais nova: uma versão de antes das Tarefas aceita o backup, mas deixa de fora, sem avisar, as tarefas e as entregas (e também os grupos, as mensagens e os contatos com responsáveis). Para voltar de versão, use a opção **[V] Voltar para a versão anterior** do menu do IClass (ela aparece no IClass instalado pelo pacote), que restaura o backup de antes da atualização; nunca troque a pasta do IClass pela da versão antiga.

## Resultados {#resultados}

Mostra as entregas das provas da turma, aluno por aluno, com as notas. Daqui você abre a prova de cada aluno, confere as respostas e libera as notas.

No alto, **Média geral** é a média das médias dos alunos da turma (a mesma do quadro de notas) e **Aprovação** diz quantos alunos passam: com os critérios de avaliação do curso, os aprovados entre os que já têm a situação fechada; sem eles, os alunos com média a partir da média mínima. Com o filtro de uma prova ou de uma aplicação, as duas contas valem só para ela.

### Quadro de notas

A aba **Quadro de notas** mostra uma linha por aluno e uma coluna por prova ou avaliação da turma. Com os critérios de avaliação do curso ligados (veja "Cursos e turmas"), as colunas ficam agrupadas por etapa ("1º bimestre · peso 1"), cada etapa tem a **Média da etapa** (com "(rec.)" quando a recuperação mudou a nota) e, no fim, vêm a **Média final**, a **Frequência**, a **Situação** (Aprovado, Em recuperação, Reprovado por nota, Reprovado por falta, Cursando ou Sem notas) e a **Menção**, se o curso usa menções. A cor de cada nota e das médias segue a média mínima do curso. Tudo é calculado pelo IClass com a mesma conta do boletim e da planilha exportada.

No celular, o quadro vira uma lista de alunos: toque no aluno para ver as notas de cada etapa.

### Plano de avaliação

A aba **Plano de avaliação** diz em que etapa e com que peso entra cada avaliação da turma:

- **Etapa** e **Peso**: o peso aceita vírgula (1,5).
- **Recuperação de**: marque quando a avaliação é a recuperação de uma etapa ou a recuperação final. A regra da recuperação é a dos critérios do curso.
- **Não conta**: a avaliação fica no quadro e sai da média (um simulado, por exemplo).

Clique em **Salvar plano** para gravar. Se a turma já tem nota publicada, o IClass pede o motivo, que fica na Auditoria. Se uma avaliação ficou sem etapa, o quadro avisa no alto.

**Nova avaliação da turma** cria um trabalho, uma prática, um seminário ou a participação: uma avaliação sem questões, com título, tipo, data, módulo, etapa e peso. Para lançar a nota, use **Lançar nota**: a avaliação aparece na lista com o tipo na frente ("Seminário - Seminário de redes") e você digita só a nota de 0 a 10, sem acertos nem cartão-resposta. A nota aparece para o aluno depois de publicada. **Arquivar** tira a avaliação da média e guarda as notas; **Reativar** devolve.

Com os critérios do curso desligados, a média é a de sempre (a média simples das notas), e etapa, peso e recuperação só passam a valer quando os critérios forem ligados.

### Boletim

O **Boletim (PDF)**, na página do aluno e na ficha dele, sai com o cabeçalho e o nome da escola. Ele mostra a média final, a situação e a menção, as notas por etapa, as avaliações de cada módulo, a frequência por disciplina (com a carga horária e as aulas previstas no período letivo) e os avisos da conta. Salve como PDF pela caixa de impressão do navegador.

## Correção de provas {#correcao}

<!-- P3 (A9 e A18) escreve aqui: correção manual, anular por cola, revisão pedida pelo aluno e corrigir gabarito. -->

Prova com questão dissertativa, ou com resposta curta e numérica em que você marcou "Mandar para mim quando a resposta não bater", fica **Aguardando correção** até você corrigir. Enquanto isso, a nota não entra na média, no boletim nem no quadro de notas, e **Liberar notas** deixa a entrega de fora. O aluno não vê nota parcial: para ele, a prova aparece como **Aguardando correção do professor**. Em **Precisa de você** e no aviso do alto de **Resultados** aparece quantas provas da turma esperam a sua correção; no quadro de notas, a célula mostra "aguardando correção".

A prova impressa lançada pelo cartão-resposta também espera a sua correção quando tem dissertativa (ou outra questão sem letra para marcar): a letra marcada vale nas questões de escolha, e as outras ficam com você.

Para corrigir, toque em **Corrigir provas** no aviso de **Resultados** (ou em **Corrigir**, na tentativa do aluno). A tela mostra uma entrega por vez, da mais antiga para a mais nova, com **Anterior** e **Próxima**; escolha a prova no filtro para corrigir uma só. Marque **Corrigir sem ver o nome** para ver "Aluno 1", "Aluno 2"... no lugar dos nomes (a escolha fica guardada neste navegador; o número de cada entrega não muda enquanto a tela está aberta). Com uma aplicação escolhida no filtro de Resultados, a tela mostra só as entregas dela, com **Ver todas** para voltar à turma inteira.

Em cada questão aparecem a resposta do aluno, a resposta esperada e a explicação. Lance os pontos (aceita vírgula: 1,5) ou os pontos de cada critério da rubrica, que somam os pontos da questão, e escreva, se quiser, um comentário para o aluno. No fim, há o comentário geral da prova. **Salvar** guarda sem concluir; **Concluir correção** pede os pontos de todas as questões que esperam você, recalcula a nota e mostra a nota antes e depois, com **Corrigir a próxima**. A nota só aparece para o aluno depois que você a liberar em Resultados.

Se você sair da tela (por outra entrega, pelo menu, pelo voltar do navegador, por **Trocar curso ou turma**, pelo **Sair** ou fechando a aba) com pontos ou comentários ainda não salvos, o IClass pergunta antes de descartar.

Para mudar os pontos de uma questão que o sistema corrigiu pelo gabarito, toque em **Ajustar pontos** e informe o motivo (**Cancelar ajuste** volta à conta do sistema antes de salvar); para mudar uma nota já liberada, o IClass também pede o motivo. Se outra pessoa (ou outra aba sua) gravou a mesma correção enquanto você corrigia, o IClass avisa e oferece **Recarregar**: nada do que você digitou é gravado por cima. A Coordenação vê a correção, sem os campos.

Se você apagar os pontos de uma questão que espera você depois de concluir, a prova volta a **Aguardando correção** até você concluir de novo.

Com a nota liberada, o aluno vê a nota e o comentário geral. Os pontos de cada questão, a explicação, o comentário de cada questão e os pontos de cada critério da rubrica só aparecem quando o gabarito também é liberado (antes disso, os pontos de cada questão mostrariam quais ele acertou). A resposta esperada da dissertativa nunca vai para o aluno.

Para anular a tentativa de um aluno por cola, use **Anular tentativa** no Monitor (veja Monitor). Para corrigir uma resposta certa que estava errada no gabarito, use **Corrigir gabarito** em Provas, na aplicação anterior. Se a preparação da prova foi excluída de **Aplicações anteriores**, a aplicação aparece em **Aplicações online sem preparação salva**, com o mesmo botão.

### Pedidos de revisão da nota

Com a nota liberada, o aluno pode pedir revisão em Provas até 7 dias depois da liberação, na tentativa que conta no resultado, um pedido aberto por vez em cada prova, sobre uma questão ou a prova toda. Os pedidos abertos aparecem em **Precisa de você** e no alto de **Corrigir provas**, do mais antigo para o mais novo; toque no pedido para abrir a entrega. Na entrega, a caixa **Pedidos de revisão do aluno** mostra a questão (com o número do cartão de correção e, quando o aluno a vê com outro número, os dois) e o texto do aluno. Se a nota precisar mudar, ajuste os pontos nas questões (com o motivo, como em toda nota já liberada) e salve (a resposta já digitada continua no campo); depois escreva a resposta em **Resposta para o aluno** e toque em **Responder ao aluno**. O IClass marca sozinho se a nota mudou depois do pedido, e o aluno recebe um aviso no sino com a resposta. Toda mudança de nota já liberada também avisa o aluno com **Nota alterada**. A Coordenação vê os pedidos e as respostas, sem responder. Com a turma encerrada, não dá para pedir nem responder.

## Materiais e liberação {#materiais}

Aqui você decide o que a turma aberta no alto vê. Cada módulo do curso aparece com as unidades e, em cada unidade, a **Apostila**, a **Prova online** e o **Gabarito**, cada um com a sua chave: ligada, o aluno vê; desligada, fica bloqueado. A porcentagem no alto de cada módulo mostra quanto já foi liberado.

- **Liberar todas as apostilas** libera as apostilas de todos os módulos de uma vez, e **Bloquear tudo** bloqueia tudo.
- As provas e os gabaritos não são liberados em lote: a prova online é aplicada em **Provas** (preparar e aplicar), e o gabarito de cada prova se libera na chave dele, depois que a aplicação termina.
- A liberação é da turma: as outras turmas do mesmo curso não mudam.

<!-- P3 (A11) e P5 escrevem aqui: liberar unidades, agendamento de material e liberação por grupo. -->

**Liberar em um dia e horário.** Na apostila ou no gabarito ainda bloqueado, **Agendar** escolhe o dia e a hora (no relógio da escola) em que o item é liberado sozinho para a turma inteira. A linha mostra **Libera sozinho em ...**, com **Mudar** e **Cancelar**, e o aluno vê a liberação no **Calendário**. Ligar o interruptor antes libera na hora e tira o agendamento. O gabarito de uma prova que ainda está aberta no horário espera: a linha mostra **Adiado: sai quando a prova for encerrada** e ele é liberado logo depois do encerramento. Se o que segura o gabarito é uma aplicação preparada que não abriu, a linha diz isso: aplique e encerre a prova, ou bloqueie a prova em **Materiais** (a preparação é cancelada) para o gabarito sair. A prova online não é agendada aqui: use o **Quando** ao preparar a aplicação em **Provas**.

## Editor de conteúdo {#editor}

O **Editor de Conteúdo** escreve e corrige as apostilas do curso.

1. Escolha o **Curso** e a **Apostila**.
2. Escreva no modo **Visual** (com a barra de títulos, negrito, listas, citação, link e **Inserir imagem**) ou no modo **Markdown**. **Prévia** mostra como o aluno vai ler.
3. Em **Aplicar alterações em**, o padrão é **Somente esta turma**: as outras turmas do curso continuam com o texto de antes. **Todas as turmas do curso** troca a apostila para todas e pede confirmação.
4. Toque em **Salvar**.

**Novo** cria uma unidade num módulo, com a apostila e a avaliação vazias, já ligadas ao módulo. Depois de criar, libere a apostila em **Materiais e liberação**.

## Biblioteca {#biblioteca}

A **Biblioteca** guarda os materiais de apoio do curso: arquivos (PDF, slides, planilhas) e links (sites e vídeos). O aluno vê na Biblioteca dele, separados por matéria.

1. Escolha **Arquivo** ou **Link / Vídeo**.
2. Escolha a **Matéria (módulo)** ou **Curso todo (sem matéria)**, dê o **Nome do material** e, se quiser, **Tags** e uma **Descrição**.
3. Em **Aplicar alterações em**, escolha **Somente esta turma** ou **Todas as turmas do curso** e envie.

**Editar** muda o nome, a matéria, as tags, a descrição e a URL do link. Para trocar o arquivo, exclua e envie de novo. A busca acha pelo nome ou pela tag. A Biblioteca vai no backup completo (o **Baixar completo (ZIP)** e a cópia do destino externo), não no backup diário deste computador.

## Alunos {#alunos}

**Alunos** lista os alunos da turma aberta no alto, com a busca por nome, e-mail ou matrícula e a situação de cada um (com **online** para quem está com o IClass aberto).

- **Novo aluno** cadastra um aluno: nome, nome social (aparece no lugar do nome), e-mail ou matrícula, telefone, curso e turmas, data de nascimento e, para menor de idade, o responsável. Para o aluno sem e-mail, marque **O aluno não tem e-mail** e informe a matrícula: ela vira o login dele (o IClass mostra "sem e-mail" nas listas e nos documentos). Se ele ganhar e-mail depois, desmarque a caixa e informe o e-mail. Deixe a senha em branco para o IClass gerar uma senha temporária, que o aluno troca no primeiro acesso.
- Na linha do aluno: **Editar**, **Histórico** (provas, presença, unidades concluídas e certificados), **Redefinir senha** (gera uma senha temporária para você passar ao aluno; o aluno que pediu pela tela de entrada aparece com **Pediu nova senha**), **Liberar login** (quando a conta está esperando depois de várias senhas erradas), **Observações** (pedagógicas e de acessibilidade), **Liberações** (unidade liberada só para ele) e **Desligar aluno**.
- **Desligar aluno** tira o aluno da turma sem apagar nada: as notas, a presença e os certificados continuam. O desligado vai para **Cadastros encerrados**, onde o administrador decide se reativa, anonimiza ou apaga de vez.
- **Acessibilidade**: tempo adicional nas provas (em porcentagem), fonte ampliada, alto contraste, menos animações e leitor de tela. Só o administrador altera; o professor vê as adaptações para aplicar em aula. Registre só o que a pessoa precisa, nunca diagnóstico.

Clique no nome para abrir a ficha completa do aluno, com as notas, a frequência e os certificados.

**Ações em lote.** Na lista de alunos da turma, marque os alunos (ou **Selecionar todos**) e use a barra que aparece (no celular, ela fica no rodapé da tela): **Matricular em outra turma** (eles continuam nesta), **Mudar situação** ou **Exportar** (planilha só com os marcados). Quem só consulta, como a coordenação, também pode marcar e exportar. Para trazer uma turma inteira de uma planilha, veja **Importar alunos**.

## Grupos {#grupos}

Grupo é uma parte da turma: uma equipe de trabalho ou uma subturma (a metade que vai ao laboratório, por exemplo). Abra em **Turmas** (botão **Grupos** na turma) ou em **Alunos** (botão **Grupos** no topo).

**Conjuntos.** Cada grupo pertence a um conjunto, que junta as divisões de uma mesma atividade: "Projeto integrador" com as equipes 1, 2 e 3; "Laboratório" com as subturmas A e B. O aluno fica em **no máximo um grupo de cada conjunto**, mas pode estar ao mesmo tempo numa equipe do projeto e numa subturma do laboratório. Abaixo do nome do conjunto aparece quem ainda está **sem grupo** nele.

**Criar.** Toque em **Novo grupo**, escreva o nome, o conjunto (escolha um que já existe ou escreva um novo) e o tipo (**Equipe** ou **Subturma**), e marque os alunos. Quem já está em outro grupo do mesmo conjunto aparece com "Em Equipe 1" e não pode ser marcado aqui.

**Editar.** Em **Editar**, mude o nome, o conjunto, o tipo e quem está no grupo. Marcar um aluno que está em outro grupo do conjunto mostra "Sai de Equipe 2": ao salvar, ele sai de lá e entra neste. Aluno que saiu da turma (transferido, desligado) continua no grupo com a etiqueta **Saiu da turma**, sem contar no total; desmarque para tirar. Se outra pessoa mudou o mesmo grupo enquanto você editava, o IClass avisa, atualiza a lista e você salva de novo.

**Sortear.** **Sortear grupos** divide a turma (só os alunos ativos) pela **quantidade de grupos** ou pelo **número de alunos por grupo**; os tamanhos diferem no máximo em um aluno. Escolha o conjunto e, se quiser, o começo do nome ("Grupo" vira Grupo 1, Grupo 2...). Nada é gravado até você conferir a proposta e tocar em **Criar estes grupos**; **Sortear de novo** faz outra divisão. Num conjunto que já tem grupos, o sorteio pega só quem está sem grupo nele (para sortear a turma toda de novo, use outro conjunto ou arquive os grupos antes). Se a turma mudou entre o sorteio e a confirmação, o IClass pede outro sorteio.

**Arquivar e reativar.** **Arquivar** tira o grupo da lista (o motivo é opcional e fica na Auditoria) e deixa os alunos livres para outro grupo do conjunto. **Mostrar arquivados** traz os arquivados de volta à tela, com **Reativar**; se algum aluno entrou em outro grupo do conjunto nesse meio-tempo, o IClass avisa e não reativa.

**O que o aluno vê.** Na **Início** do portal, o aluno vê o cartão **Meus grupos** com o nome dos grupos dele e dos colegas (só o nome; e-mail e telefone não aparecem). Criar, mudar, arquivar e sortear grupos ficam na **Auditoria**. A Coordenação vê os grupos sem poder mudar.

**Usar o grupo no dia a dia.** Com grupos na turma, quatro telas oferecem o grupo:

- **Avisos** e **Calendário**: em "Destino", **Um grupo da turma** manda o aviso ou o evento só para os alunos do grupo. O aluno vê o selo "Para o grupo Laboratório A". Quem entra no grupo depois passa a ver; quem sai deixa de ver. Arquivar o grupo esconde os avisos dele dos alunos (na sua lista eles continuam, com "(arquivado)").
- **Materiais**: na apostila ou no gabarito ainda bloqueado para a turma, **Liberar para um grupo** libera o item só para aquele grupo, e a linha mostra "Liberado para Laboratório A" (o **x** tira). O aluno vê o item se a turma liberou, se um grupo dele liberou ou se você liberou só para ele. A prova online não se libera assim: use o "Para quem" ao preparar. Ao aplicar a prova de novo, o gabarito volta a ficar bloqueado para a turma e para os grupos.
- **Chamada**: em "Chamada de", escolha o grupo para ver, salvar e exportar só os alunos dele (útil quando metade da turma está no laboratório). **Toda a turma** volta ao normal. Enquanto faltar a chamada de algum aluno, o Dashboard lembra: "Chamada de hoje feita só para parte da turma".
- **Provas**: no "Para quem" da preparação, **Um grupo** marca os alunos do grupo como ele está agora. Quem entrar no grupo depois não entra nessa aplicação, e quem sair continua nela. Em **Alunos desta aplicação**, a lista da preparação aparece para marcar e desmarcar (com a prova em andamento, só marcar), com o aviso de quem saiu do grupo e o botão **Acrescentar à lista** para quem entrou depois.

## Ver como aluno {#ver-como-aluno}

Mostra o portal do aluno exatamente como um aluno da turma o vê, sem criar um aluno de teste e sem sair do painel. Toque em **Ver como aluno**: na linha da turma em **Turmas**, no topo de **Materiais** (com a turma escolhida) ou no cartão da turma ao escolher a turma no **Dashboard**.

**Escolher o grupo.** O diálogo "Ver o portal como um aluno de 1DES" deixa escolher, se quiser, um grupo ativo da turma (**Ver como membro de um grupo**): a prévia mostra então o que um membro desse grupo vê, como o cartão **Meus grupos**. Sem grupo, você vê só o que a turma inteira vê. Não existe "ver como um aluno específico": liberações individuais e avisos particulares de um aluno não aparecem.

**Nada é gravado.** O portal abre na mesma aba com a faixa "Pré-visualização como aluno de 1DES · nada é gravado". Você lê apostilas, biblioteca, avisos, calendário, fórum e provas abertas, mas os botões que gravam (Concluir unidade, Salvar o caderno, anotações, Postar no fórum, Enviar dúvida, entregar tarefa, Nova mensagem, Alterar senha, Baixar meus dados) ficam desativados com o texto "Desativado na pré-visualização". Abrir a apostila não conta como acesso do aluno, abrir um aviso não o marca como lido e a presença não é registrada. **A prova não começa**: para ver as questões, use **Provas > Visualizar**.

**Sair.** **Sair da pré-visualização** (na faixa ou no Sair do menu do portal) fecha a prévia e volta para a tela do painel de onde você veio; o seu login no painel continua. A prévia dura 60 minutos e também termina quando você sai do painel, troca a senha ou perde o acesso à turma; nesses casos o IClass volta ao painel e avisa o motivo. Abrir uma tela do painel (pelo voltar do navegador, por exemplo) também fecha a prévia.

**Quem pode.** Quem cuida do conteúdo das turmas (Professor e Administrador) nas turmas dele. A Coordenação, que só consulta, não tem o botão.

## Chamada {#chamada}

Registra a presença por aula. Escolha a data, marque quem veio e salve. A presença também pode ser marcada sozinha quando o aluno entra no IClass, se a turma estiver configurada assim.

**Conteúdo das aulas.** Abaixo da lista de alunos fica o bloco **Conteúdo das aulas**, com um cartão para cada aula do dia (por exemplo, "Aula 1 · 07:30 · Redes"). Escreva o **Conteúdo ministrado** e, se quiser, a **Atividade** passada. Salva sozinho, como a chamada ("Salvo às 10:42"), e vai para o diário de classe da turma (veja Diário de classe). Não escreva dados de alunos ali: o que for de um aluno vai na observação dele, na chamada.

Num feriado ou outro dia sem aula, o bloco só aparece depois de **Fazer a chamada mesmo assim** (reposição): o conteúdo de um dia sem aula conta como aula dada no diário, mesmo antes de você concluir a chamada, por isso ele só é aceito na reposição. O conteúdo que você escreveu antes de o dia virar feriado continua aparecendo abaixo do aviso, marcado "fora da grade deste dia", e pode ser corrigido.

Turma ainda sem alunos matriculados (turma nova): a Chamada mostra "Turma sem alunos" e, abaixo, o bloco **Conteúdo das aulas**, para registrar o que foi dado antes das matrículas.

**Exportar CSV.** O botão pede o período (o padrão é o mês da data escolhida) e baixa a planilha só desta turma, deste curso, com uma linha por aula de cada aluno. Ele aparece também em dia sem aula (sábado, feriado).

**Avisar o responsável.** Depois de **Concluir chamada**, se alguém faltou, aparece a faixa "Neste dia faltaram N alunos (M menores de idade)". Toque em **Avisar responsáveis** para ver quem faltou e a mensagem pronta de cada um (veja Responsáveis).

## Diário de classe {#diario}

O diário de classe guarda o que foi dado em cada aula da turma, dia a dia. Ele é preenchido na **Chamada**, no bloco **Conteúdo das aulas**.

- **Quem escreve.** Quem faz a chamada da turma: o professor, o Professor auxiliar, a Secretaria e o administrador. A Coordenação só consulta. Turma encerrada fica só para consulta; para mudar, reabra a turma em Turmas.
- **Nada se perde.** O diário nunca é apagado pela tela. Se duas abas (ou duas pessoas) mexem no mesmo dia, o IClass não grava por cima: avisa "O conteúdo deste dia foi alterado em outra aba ou por outra pessoa" e deixa escolher entre **Ver a versão salva** e **Gravar o meu texto por cima**. Trocar de data ou sair da Chamada com texto ainda não salvo grava antes de sair, mesmo que outra gravação ainda esteja em andamento. Se essa gravação não der certo (sem rede, ou alguém gravou antes), o texto fica guardado na aba e volta para os campos quando você abrir aquele dia de novo, com um aviso; enquanto isso, o bloco de qualquer outro dia diz quais dias ficaram sem salvar e oferece **Tentar salvar agora**. Fechar ou recarregar a aba com texto por salvar (o do dia aberto, o de outro dia ou o que ainda está sendo salvo, mesmo depois de sair da Chamada) faz o navegador perguntar antes. Se você confirmar a saída, o IClass ainda tenta salvar o texto ao sair; sem rede, ele se perde. O texto guardado é só da sua conta: se você clicar em **Sair** e outra pessoa entrar nesta aba, ela não vê esse texto e ele não é gravado em nome dela; entre de novo com a sua conta, sem fechar a aba, para salvá-lo. Quando o texto não pode mais ser salvo (o dia virou feriado, a aula saiu da grade da turma ou você não tem mais a turma), o aviso diz o motivo e oferece **Descartar**; no próprio dia, a aula que não está mais entre as aulas do dia aparece à parte, para você copiar o texto antes de descartar. O mesmo vale quando a turma é encerrada antes de o texto ser salvo: ele não some, o aviso diz "A turma foi encerrada antes de este texto ser salvo", e no dia os campos ficam travados e o texto aparece à parte, para copiar e descartar. Se a turma for reaberta em **Turmas**, abra o dia de novo: o texto volta para os campos e pode ser salvo.
- **Auditoria.** A primeira gravação do dia aparece como "Diário da aula registrado". Uma mudança feita por outra pessoa, ou mais de 24 horas depois, aparece como "Diário da aula alterado", com o texto de antes e o de depois. As correções do mesmo professor no mesmo dia não enchem a Auditoria.
- **Aula que saiu da grade.** Se a grade da turma mudar depois, a aula já escrita continua no diário, marcada "fora da grade deste dia".
- **Backup.** O diário vai no backup. Restaurar um backup de antes desta versão não apaga o diário de agora.

**Diário do mês (para imprimir ou salvar em PDF).** Na Chamada, toque em **Diário do mês**, escolha o mês (vem o da data aberta) e a disciplina (todas, cada uma nas suas folhas, ou uma só) e toque em **Abrir para imprimir**. Abre a caixa de impressão do navegador; para guardar o arquivo, escolha "Salvar como PDF". Cada disciplina começa numa folha A4 deitada e traz:

- a turma, a disciplina, o professor, o mês e o período letivo;
- **aulas previstas x dadas**: previstas são as aulas da grade no mês, sem os feriados e os dias não letivos e só dentro do período letivo (no mês de hoje aparecem também as previstas até hoje); dadas são as aulas com chamada feita ou com conteúdo escrito;
- a grade dos alunos com **P** (presente), **F** (falta), **J** (falta justificada que conta como falta) e **A** (falta justificada e abonada, que não conta como falta nem entra na frequência) em cada aula, as faltas e a frequência do mês. A aula de reposição (num feriado, com a chamada feita mesmo assim) aparece com `*`;
- o conteúdo de cada aula e as linhas de assinatura do professor e da coordenação.

Turma grande, mês com muitas aulas ou conteúdo longo continuam na folha seguinte, marcada "(continuação)": cada folha cabe numa página, com o cabeçalho da escola, e a numeração dos alunos segue de uma folha para a outra. Uma aula com o conteúdo maior que uma folha inteira sai em pedaços, com "(continuação)" ao lado do número da aula. Para isso dar certo, deixe a escala da caixa de impressão em 100% (o padrão): com a escala maior, uma folha pode passar para outra página sem o cabeçalho.

O dia que só tem a presença automática (o aluno entrou no IClass) sem a chamada não conta como aula dada: o diário avisa, e basta fazer a chamada daquele dia. Turma sem período letivo cadastrado conta as previstas pela grade da semana; o diário avisa. Aluno que saiu da turma no meio do mês continua na folha daquele mês, com as presenças que teve.

## Avisos {#avisos}

**Avisos & Comunicados** manda um recado que o aluno vê em **Avisos**, no Início e no sino.

1. Escolha o **Destino**: **Somente esta turma**, **Todas as turmas do curso**, **Um aluno (e-mail)** ou, para o administrador, **Toda a instituição**.
2. Escreva o **Título** e a **Mensagem**.
3. Se quiser, escolha a **Prioridade** **Alta**, marque **Fixar no topo** e dê uma data em **Expira em** (depois dela o aviso sai da tela do aluno).
4. Publique.

Os filtros (**Ativos**, **Fixados**, **Alta prioridade**, **Expirados**) e a busca ajudam a achar um aviso antigo. Aviso para toda a instituição só o administrador edita ou exclui.

## Calendário {#calendario}

Mostra as aulas, provas, entregas e avisos do curso e os dias sem aula. Clique num dia para criar um evento; o aluno vê o evento no calendário dele.

**Dia não letivo** cadastra um feriado, recesso, ponto facultativo ou evento da escola. Para vários dias seguidos (o recesso de julho, por exemplo), preencha também "Até". Em "Para quem vale" aparecem só os alcances que a sua conta pode usar: o professor cadastra para a própria turma; o administrador e quem gerencia as turmas cadastram também para o curso, a escola ou a instituição inteira. Nesses dias:

- a Chamada avisa que não há aula e o Dashboard não cobra a chamada (se houve reposição, use "Fazer a chamada mesmo assim": ela conta normalmente);
- a presença automática de quem entrou no IClass não conta na frequência (o registro fica guardado e volta a contar se você excluir o dia);
- o aluno vê "Sem aula" no calendário e no Início.

Os dias do mês aparecem pintados e listados em "Feriados e recessos deste mês"; clique num deles para alterar ou excluir. O dia que vale para toda a instituição só o administrador ou quem gerencia as turmas altera.

**Feriados nacionais de 2027** (o ano do mês que está na tela) traz de uma vez os feriados nacionais do ano, calculados pelo próprio IClass, sem internet. Carnaval e Corpus Christi vêm como ponto facultativo: desmarque se a escola tem aula nesses dias. Feriados estaduais e municipais você cadastra em "Dia não letivo". Adicionar de novo não repete nenhum.

**Baixar agenda (.ics)** gera um arquivo com os eventos e os dias sem aula da turma para abrir no Google Agenda, no Outlook ou no celular. Importar de novo atualiza a agenda em vez de repetir os eventos.

No celular, o mês aparece como uma lista dos dias que têm evento.

## Fórum e dúvidas {#forum}

**Fórum & Dúvidas** junta as dúvidas que os alunos mandam em **Dúvidas** e no fórum de cada unidade da apostila. O alto da tela mostra o total, as **Pendentes**, as **Resolvidas** e o tempo médio de resposta.

- Escreva em **Responder como instrutor...** e envie. **Respostas rápidas** guarda textos que você usa sempre (salvos na sua conta).
- **Resolver** marca a dúvida como resolvida (**Reabrir** volta). A estrela marca a dúvida como **FAQ**: ela aparece para a turma inteira como pergunta frequente.
- **Excluir** manda a mensagem para **Excluídas**, de onde dá para **Restaurar**; **Apagar de vez** não tem volta. **Histórico** mostra quem respondeu, resolveu ou excluiu cada mensagem.

A Coordenação lê as dúvidas e o histórico, sem responder.

## Mensagens {#mensagens}

**Mensagens** (no menu, em Gestão dentro de uma turma, ou em Gestão acadêmica sem turma escolhida) é a conversa particular entre você e um aluno de uma das suas turmas. A turma não vê. Para dúvidas da matéria, o **Fórum** continua sendo o melhor lugar.

**A lista.** Mostra as suas conversas da turma escolhida no painel (sem turma escolhida, as de todas as suas turmas), da mais recente para a mais antiga, com o nome e a matrícula do aluno, o assunto e o selo **nova** quando o aluno escreveu e você ainda não leu. Filtre por **Abertas**, **Encerradas** ou **Todas**, troque, no seletor **Turmas** da própria tela Mensagens, para **Todas as minhas turmas** e busque pelo nome (sem precisar de acento). O item **Mensagens** do menu e o **sino** mostram quantas conversas têm mensagem nova.

**Começar.** O aluno pode começar a conversa pelo portal (ele escolhe entre os professores da turma) ou você toca em **Nova conversa**, escolhe a turma (já vem a do painel; dá para trocar por outra das suas turmas) e o aluno, escreve o assunto (opcional) e a mensagem. Se já existe uma conversa aberta com o mesmo aluno, a mensagem entra nela.

**Responder.** Toque na conversa, escreva no campo de baixo e toque em **Enviar** (ou **Ctrl+Enter**). Com a conversa aberta, as mensagens novas do aluno aparecem sozinhas. Só texto, até 2.000 caracteres; as mensagens **não podem ser apagadas** nem editadas.

**Encerrar e reabrir.** **Encerrar conversa** (o motivo é opcional e fica na Auditoria) deixa o aluno só lendo: ele não responde, mas pode começar outra. Você ainda pode escrever na encerrada. **Reabrir** devolve a conversa ao aluno. Durante uma prova, o aluno não consegue mandar mensagem (ele usa o botão da prova); você pode escrever, e ele lê depois.

**Aluno com o cadastro encerrado** (desligado ou anonimizado): a conversa fica só para consulta. Anonimizar o aluno tira o texto dele e o nome dele das suas mensagens.

**Não quer receber mensagens?** Em **Minha conta**, desligue **Receber mensagens de alunos**: os alunos deixam de ver você na lista para começar conversa nova. As conversas que já existem continuam.

**Quem lê.** Você e o aluno da conversa. **O administrador da escola pode ler estas mensagens** (decisão da escola), e as duas telas mostram esse aviso. Para o administrador: na tela **Mensagens**, no seletor **Turmas** acima da lista (não é a tela Turmas do menu), escolha **Todas da escola**; as conversas de outros professores aparecem sem o assunto, e abrir uma delas pede **Ler como administrador**, que fica registrado na **Auditoria** (uma vez por dia e conversa). Lendo a conversa de outra pessoa, o administrador não responde nem encerra.

## Responsáveis {#responsaveis}

O IClass monta a mensagem para o responsável do aluno, mas **não manda nada sozinho e não usa a internet**: quem manda é você, pelo seu WhatsApp, e-mail, telefone ou por um bilhete impresso.

**Onde fica.** Na **Chamada**, depois de concluir (faixa "Neste dia faltaram..."), e na ficha do aluno, no cartão **Responsável e contato**, botão **Avisar responsável**. Na ficha você escolhe o motivo:

- **Faltas**: as aulas que o aluno faltou no período (a justificada que abona não entra) e a frequência geral, as mesmas do boletim.
- **Acompanhamento**: a frequência geral e por disciplina e as notas já publicadas, com a média e a situação do boletim. O Professor auxiliar não vê notas, e a mensagem dele vai só com a frequência.
- **Reunião de pais e responsáveis**: data, hora e local. O que ficar em branco aparece como [data], [hora] ou [local] para você completar.

**Mandar.** Confira e, se quiser, edite o texto. Depois:

- **Copiar** e cole onde quiser. Se o navegador não deixar copiar, o texto aparece selecionado para você copiar com Ctrl+C.
- **Abrir no WhatsApp** ou **Abrir no e-mail**: abre o aplicativo do seu aparelho já com a mensagem e o contato do cadastro. Esses botões só aparecem quando a escola deixa (em **Sistema**, cartão **Comunicação com o responsável**) e quando o cadastro tem o telefone com DDD ou o e-mail do responsável. **Ligar** abre o telefone.
- **Imprimir bilhete**: uma folha com o cabeçalho da escola, a mensagem e um canhoto para o responsável assinar e devolver.

**Marcar como avisado.** Depois de mandar, toque em **Marcar como avisado**, escolha como avisou (WhatsApp, telefone, e-mail, bilhete, pessoalmente) e, se quiser, escreva uma observação. O contato fica no **Histórico de contatos** da ficha e a Chamada mostra "avisado" ao lado do aluno (só o contato sobre as faltas daquele dia; um aviso de acompanhamento ou de reunião não conta). O registro não se apaga: se errou, toque em **Corrigir** no contato do histórico, escolha o canal e o motivo certos e escreva o que estava errado. A correção entra como um registro novo, "corrige o registro de <data>", e o de antes continua no histórico, mas deixa de valer: se a correção diz que o assunto não era falta, o "avisado" sai da Chamada. Se o aluno mudou de turma, o histórico da turma antiga continua na ficha (escolha a turma no seletor do histórico) para quem ainda vê o aluno: o administrador e, enquanto o aluno estiver em alguma turma da escola, a secretaria e a coordenação dela. Se o aluno ficou sem turma ou foi para uma turma de outra escola, a secretaria e a coordenação da escola antiga deixam de vê-lo (como na lista de Alunos), e só o administrador vê e corrige o histórico da turma antiga. O professor vê só os alunos das turmas que dá agora; o aluno que saiu da turma dele sai também do histórico de contatos que ele vê, como sai da Chamada e da lista de Alunos.

**Aluno maior de idade.** A tela avisa "Aluno maior de idade". Fale com o responsável só se o aluno autorizar, e marque **O aluno autorizou o contato com o responsável** ao registrar. Sem data de nascimento no cadastro, o aviso trata o aluno como menor.

**Sem contato do responsável.** Se o cadastro não tem telefone nem e-mail do responsável, a tela avisa: use o bilhete impresso ou toque em **Completar o cadastro** (aparece para quem pode alterar o cadastro do aluno).

A Coordenação vê os avisos e o histórico, mas não registra contato.

**Comunicado da turma impresso.** Na **Chamada**, com a turma aberta, toque em **Comunicado aos responsáveis**. Escolha o motivo (faltas, acompanhamento ou reunião) e o período; o padrão é o mês da data aberta. Com **Só alunos com falta no período** ligado, entram só os alunos que faltaram. A lista mostra quem vai receber; desmarque quem não deve ir. Os alunos maiores de idade ficam de fora, a menos que você ligue **Incluir maiores de idade** (só se eles autorizaram). Toque em **Imprimir**: sai uma folha por aluno, com o cabeçalho da escola, a mensagem e o canhoto "Recebi o comunicado..." para o responsável assinar e devolver.

**Marcar como entregues.** Depois de entregar as folhas, toque em **Marcar como entregues**, escolha como entregou (a folha impressa ou pessoalmente) e toque em **Registrar a entrega**. Cada aluno da lista ganha um contato no **Histórico de contatos**, como se você tivesse marcado um por um. Se a lista tem maior de idade, a tela pede a marca de que eles autorizaram o contato; sem ela, eles ficam de fora e a tela diz quem e por quê. Quem já tem contato registrado com o mesmo motivo no período (aparece "entregue" ou "avisado" na lista) fica fora do registro, para o histórico não repetir; se você entregou outra folha de verdade, marque **Registrar de novo também para eles**. A Coordenação imprime, mas não registra a entrega.

**Quem ainda falta avisar.** Em **Relatórios**, o relatório **Responsáveis a avisar** lista os alunos com faltas no período (escolha o mínimo em **Faltas no período**), com o responsável, o telefone, a frequência e quando o responsável foi avisado. Quem ainda não foi avisado vem primeiro. No celular, cada aluno vira um cartão que mostra logo as faltas, quando o responsável foi avisado, o nome e o telefone dele; a turma e a matrícula ficam em **Ver tudo**. Com a turma escolhida, o botão **Comunicado aos responsáveis** abre o mesmo comunicado com os filtros do relatório.

## Relatórios {#relatorios}

**Relatórios** (no menu, em Gestão) junta as listas que a escola pede: lista de alunos da turma com coluna para assinatura, frequência por disciplina e período, alunos abaixo da frequência mínima, notas da turma, progresso da turma, alunos sem acesso há alguns dias, liberações de material, responsáveis a avisar e os boletins da turma. Você só vê as turmas da sua conta.

1. Toque no cartão do relatório.
2. Escolha os filtros. Os que dizem "(opcional)" podem ficar em branco. No **Período**, use os atalhos ("Este mês", a etapa do período letivo, "Ano") ou escolha as datas; sem datas, vale o mês de hoje (até 400 dias).
3. Toque em **Ver relatório**. A tabela mostra 100 linhas por vez, com o resumo em cima e os avisos (por exemplo, quantos alunos com cadastro encerrado ficaram de fora).
4. Para levar: **Baixar CSV** ou **Baixar Excel (XLSX)** (abrem no Excel, no LibreOffice ou no Google Planilhas) ou **Imprimir / PDF** (na caixa de impressão, escolha a impressora ou "Salvar como PDF"). Eles levam os filtros da tabela que está na tela: se mudar um filtro, toque em **Ver relatório** de novo antes.

**Boletins da turma**: escolha o curso, a turma e, se quiser, um grupo, e toque em **Imprimir boletins**. Sai um boletim por folha, igual ao "Boletim (PDF)" da ficha do aluno, com as notas já publicadas. Até 200 alunos por vez. Aluno anonimizado não tem boletim; se a turma ou o grupo só tem anonimizados, a tela avisa "Nenhum boletim foi impresso.".

**Quadro de notas**: em **Resultados**, aba Quadro de notas, os botões **Baixar Excel** e **Imprimir quadro** fazem o mesmo com o quadro da turma. Com muitas avaliações, o quadro impresso sai em partes (a coluna do aluno se repete em cada uma), para todas as colunas caberem na folha. O aluno anonimizado continua no quadro com as notas que teve, sem e-mail.

**Último acesso** (em **Progresso da turma** e **Sem acesso há N dias**): é a data mais recente entre o login do aluno, a última apostila que ele abriu e o uso do portal com a sessão aberta (prova, tarefa, mensagens). O número "sem acesso há 14 dias ou mais" do cartão Engajamento, no Início, é o mesmo relatório com 14 dias. Só contam os alunos ativos: quem foi desligado ou anonimizado fica de fora. Depois de religar o IClass, o uso do portal antes de desligar passa a contar pelo login daquela sessão (no máximo a **Sessão máxima** de Sistema antes, 8 horas no padrão), até o aluno usar o portal de novo.

**Registros administrativos** (só o administrador): escolha o curso, a turma e o período e toque em **Abrir na Auditoria**. A Auditoria abre com esses filtros, mostrando quem mudou nota, presença, cadastro e configuração.

Baixar ou imprimir fica na **Auditoria** (qual relatório, os filtros e quantas linhas, sem os dados dos alunos). Para baixar ou imprimir, o relatório tem no máximo 5.000 linhas: se passar, filtre por período ou turma. No celular, os filtros ficam em **Filtros**, cada linha vira um cartão (toque em **Ver tudo** para ver todos os dados) e os botões ficam em **Baixar**.

## Cursos e turmas {#turmas}

Lista os cursos da instituição e as turmas de cada um. Daqui você cria turmas e abre ou fecha o autocadastro dos alunos em cada uma.

**Impressão da apostila.** Em **Novo curso** e **Editar**, a chave **Alunos podem imprimir ou salvar a apostila em PDF** vem ligada (também nos cursos que já existiam). Ligada, o aluno tem o botão **Imprimir ou salvar em PDF** na apostila aberta: sai só o texto da unidade, com o nome da escola e "Material de uso dos alunos de <curso>" no rodapé, sem o menu, o caderno nem o fórum. Desligue se o material do curso não pode sair da escola: o botão some e quem tentar imprimir a página pelo navegador recebe só "Impressão desativada pela escola.". A mudança fica na Auditoria. Isso não impede uma foto da tela; é um aviso claro de que o material é da escola. O curso duplicado leva a mesma escolha.

**Duplicar curso.** A cópia leva a estrutura, as apostilas, as avaliações, as disciplinas, os critérios de avaliação, o plano de cada turma, a escolha da impressão da apostila e o modelo de certificado. As turmas copiadas nascem sem alunos e sem grupos. Todo gabarito nasce bloqueado na cópia, também o que estava liberado ou agendado na turma de origem, porque a prova do curso novo ainda não foi aplicada: libere em **Materiais** depois de aplicar a prova. As apostilas vêm liberadas (e agendadas) como estavam.

**Levar um curso para outro IClass.** Escolha o curso e clique em **Exportar curso**. O IClass baixa um arquivo `.iclass-curso.zip` com a estrutura (módulos e unidades), as apostilas com as imagens, as avaliações, os arquivos anexados às unidades, os itens da Biblioteca do curso, as questões do banco usadas nas provas, as disciplinas, as grades de horário e o nome das turmas como modelo. O pacote não leva alunos, notas nem presença. O arquivo tem as provas e os gabaritos: guarde como guardaria a prova impressa (não mande por grupo de mensagens nem deixe num computador da sala).

**Trazer um curso de outro IClass.** Clique em **Importar curso** e escolha o arquivo `.iclass-curso.zip`. Antes de gravar, o IClass confere o arquivo e mostra o que vai entrar: quantos módulos, apostilas, avaliações, arquivos e questões. Se já existe um curso com o mesmo código, a tela avisa ("Já existe um curso FUTEC: será importado como FUTEC2") e você pode trocar o código e o nome. Escolha também a escola. Apostilas, avaliações e arquivos com o nome de um que já existe aqui ganham o código do curso no fim, para não misturar com os daqui, e as apostilas são ajustadas para continuar mostrando as imagens. Marque **Criar as turmas modelo** para já ter as turmas, vazias, com os horários do curso de origem; os alunos se cadastram depois. Se aqui já houver alunos com uma turma de mesmo nome gravada só pelo nome (cadastros antigos), essa turma não é criada, porque eles entrariam nela: a prévia avisa, e você cria a turma depois com outro nome em **Nova turma**.

A importação é tudo ou nada: se o arquivo estiver corrompido, for alterado depois da prévia ou tiver algo que não é de um curso (um programa, um backup do IClass, um caminho para fora das pastas do pacote), nada é gravado e a tela diz o motivo. Uma prova do pacote com questão que o editor não aceitaria (tipo desconhecido, sem enunciado) também recusa o pacote, com o número da questão. Pacote feito por uma versão mais nova do IClass só entra depois de atualizar este. A prévia também avisa quando uma avaliação da estrutura não existia no computador de origem (a unidade chega sem as questões) e quando o pacote traz um arquivo que nenhuma apostila, avaliação ou item da Biblioteca usa (esse arquivo não é gravado). Exportar e importar ficam na Auditoria.

**Critérios de avaliação** (botão do curso) define como a média final e a situação do aluno são calculadas em todas as turmas do curso:

1. Ligue **Usar critérios de avaliação neste curso**.
2. Informe a **média mínima** (de 0 a 10, com vírgula) e a **frequência mínima** (%).
3. Monte as **etapas** (de 1 a 6, por exemplo dois bimestres), cada uma com o nome e o peso.
4. Escolha a regra da **recuperação de cada etapa** e da **recuperação final**. Embaixo de cada regra aparece um exemplo.
5. Se a escola usa conceitos, ligue as **menções** (MB, B, R, I) e ajuste a nota a partir da qual cada uma vale. A mais baixa começa em 0,0.
6. Clique em **Salvar critérios**. Antes de gravar, o IClass mostra a prévia: quantos alunos mudam de média ou de situação, e quem. Confira e clique em **Salvar critérios** de novo para gravar. O botão **Ver prévia** mostra a prévia sem salvar.

Se o curso já tem nota publicada, o IClass pede o motivo, que fica na Auditoria. Desligar os critérios volta à média de sempre e guarda os valores para quando você ligar de novo. Só quem gerencia cursos altera os critérios; o professor e a Coordenação veem os critérios sem alterar. A etapa e o peso de cada avaliação ficam no **Plano de avaliação**, em Resultados.

No formulário da turma, **Turno** é Manhã, Tarde ou Noite, e **Período letivo** liga a turma ao semestre ou ano letivo (veja "Período letivo", abaixo). Cada turma mostra o período dela ou o selo "Sem período letivo".

**Disciplinas** (botão do curso) lista as disciplinas usadas na grade horária. Em cada uma você informa:

- a **carga horária** em horas (deixe em branco se não souber; apagar o número apaga o valor);
- o **professor responsável** (só informativo: não muda quem acessa a turma);
- os **módulos do curso** que são dela. Cada módulo fica em uma disciplina só: o módulo que já está em outra aparece travado, com o nome dela. Assim o boletim liga a frequência, que é por disciplina, às notas, que são por módulo.

**Encerrar a turma.** No fim do semestre ou do curso, clique em **Encerrar turma** na turma. O IClass mostra quantos alunos estão em cada situação (Aprovado, Em recuperação, Reprovado, Cursando) e o que ainda impede encerrar: prova aberta no Monitor, prova agendada, prova ou tarefa esperando correção. Resolva isso primeiro. Depois digite **ENCERRAR** (em letras maiúsculas), escreva o motivo se quiser e confirme. Encerrada, a turma:

- não recebe nota, chamada, prova nem matrícula nova (quem tentar recebe "Esta turma foi encerrada...") e não aparece no cadastro do aluno;
- não pode ser excluída nem mudar a grade da semana, a tolerância ou o período letivo;
- guarda os critérios de avaliação de agora: mudar os critérios do curso depois não muda a média dela;
- continua com os alunos, as notas e a presença, que aparecem em Resultados com a faixa "Turma encerrada" e saem no boletim como estavam.

Nada é apagado. Para corrigir alguma coisa, clique em **Reabrir turma** e escreva o motivo, que fica na Auditoria; a turma volta a usar os critérios de agora do curso. Ao encerrar um período letivo, o IClass oferece encerrar de uma vez as turmas dele que ainda estão abertas (só as que não têm pendência). Para levar os alunos ao semestre seguinte, use a matrícula em lote em **Alunos**: a ficha do aluno guarda desde quando ele está em cada turma, e as turmas de onde saiu, e a turma encerrada (com a data do encerramento), ficam no histórico (aparece em Meus dados).

**Nota esperando correção.** Com os critérios ligados, o aluno com prova que você ainda não corrigiu fica "Aguardando correção" no quadro, no boletim e em Minhas notas, sem situação final, até a correção. A tentativa anulada por cola com "desconsiderar" aparece como "anulada" no quadro e na planilha, e a aplicação de recuperação ou de segunda chamada aparece com esse nome na coluna.

## Período letivo {#periodo-letivo}

Em **Cursos e turmas**, a seção **Períodos letivos** guarda o semestre ou o ano letivo (por exemplo, "2027 · 1º semestre"), com o início, o fim e as etapas (bimestres, trimestres). O período vale para toda a instituição ou para uma escola.

1. Clique em **Novo período letivo**, dê o nome e preencha o início e o fim.
2. Em **Dividir o período em**, escolha quantas etapas (o IClass já sugere o número de etapas dos critérios de avaliação do curso escolhido) e clique em **Sugerir datas das etapas**. As etapas saem em partes iguais; ajuste as datas se houver recesso. As etapas são opcionais.
3. Salve. Se uma data estiver errada (etapa fora do período ou cruzada com a anterior), o IClass mostra o aviso no campo.
4. Ligue cada turma ao período em **Editar** da turma, no campo **Período letivo**.

Com a turma ligada, fora das datas do período a Chamada avisa que não há aula e o Dashboard não cobra a chamada. A turma sem período continua como sempre: todo dia da grade tem aula. Nenhuma turma é ligada sozinha.

**Encerrar** o período não encerra as turmas nem muda nota ou chamada: o período só deixa de receber turma nova e de mudar as datas. **Reabrir** pede o motivo, que fica na Auditoria.

Na ficha do aluno, a "Evolução das notas" passa a filtrar pelo período letivo; as notas de antes do período (ou de turma sem período) continuam pelo semestre ("2026.2").

## Certificados {#certificados}

O IClass emite o certificado de conclusão do curso, imprime (ou salva em PDF) e deixa qualquer pessoa conferir se ele vale, pelo código ou pelo QR code do papel. Emitir, imprimir e cancelar é para quem tem a permissão de certificados (Administrador e Secretaria); o professor vê a lista na ficha do aluno.

**Antes de emitir: o curso e o modelo.**

- Em **Cursos e turmas > Editar** (o curso), a parte **Certificado** diz se o curso emite certificado, a carga horária (em branco, vale a soma das cargas das disciplinas) e se exige aprovação e a frequência mínima.
- Em **Identidade visual**, a parte **Certificado** tem o título, o texto, a orientação da folha (paisagem ou retrato), o logo e o rodapé. Os botões embaixo do texto inserem as variáveis: `{nome}`, `{curso}`, `{cargaHoraria}`, `{dataInicio}`, `{dataConclusao}`, `{turma}`, `{escola}` e `{cidade}`. Em branco, vale o texto do nível acima (no Sistema, o texto padrão). A prévia mostra a folha com um aluno de exemplo, e **Imprimir exemplo** abre a folha de verdade.
- A assinatura, o nome e o cargo do responsável e a cidade vêm do cadastro da escola (**Escolas > editar**). Se o texto usa `{cidade}` e a escola não tem a cidade, a prévia avisa que o trecho sai em branco.

**Emitir para um aluno.** Na ficha do aluno, aba **Certificados**, clique em **Emitir certificado** e escolha a turma (a atual ou uma de onde ele saiu). O diálogo mostra os requisitos de hoje, cada um com a marca de cumprido ou não: matrícula na turma, situação final "Aprovado" (sem critérios de avaliação, curso concluído: turma encerrada ou cadastro "Concluído") e a frequência contra a mínima do curso. As datas e a carga horária já vêm preenchidas pela matrícula e pelo curso; confira e clique em **Emitir certificado**. Quem não cumpre os requisitos só recebe com **Emitir mesmo assim** e uma justificativa, que fica na Auditoria (não sai no papel).

**Emitir para a turma.** Em **Cursos e turmas**, na turma, clique em **Certificados**. A lista mostra cada aluno como **Pode receber**, **Não cumpre** (com o porquê) ou **Emitido**. Em **Emitir para os elegíveis**, deixe as datas em branco para usar as da turma (a conclusão é a data do encerramento, ou hoje; quem saiu antes conclui na data da saída) e clique em **Ver quem recebe**: nada é emitido ainda. Confira a lista e clique em **Confirmar e emitir**. Depois, **Imprimir os emitidos** abre todos de uma vez, uma folha por certificado.

**Imprimir.** **Imprimir** abre a caixa de impressão do navegador: escolha a impressora ou **Salvar como PDF**. Se o navegador bloquear a janela, libere os pop-ups do endereço do IClass. A folha traz o código por extenso e o QR code. A 2ª via sai igual à 1ª, mesmo que a Identidade visual ou o cadastro tenham mudado (a tela avisa quando o modelo mudou). O certificado antigo (código `CERT-...`) não tem documento guardado: **Gerar documento** cria um com os dados de hoje e o mesmo código; confira antes de entregar.

**Cancelar.** **Cancelar certificado** pede o motivo (fica na Auditoria). O certificado continua registrado, mas a conferência passa a responder "Certificado cancelado". Não dá para desfazer: para valer de novo, emita outro.

**Conferir (validar).** O QR code do papel abre a página **/validar** no celular, já com o resultado, sem login. Quem tem só o papel abre **/validar** no endereço da sala e digita o código (os hífens entram sozinhos). A página mostra o nome, o curso, a carga horária, as datas e a escola, como estão no papel, ou diz que o certificado foi cancelado ou não existe. Ela não mostra e-mail nem o motivo do cancelamento. A conferência funciona na rede da escola; fora dela, quem recebe o certificado confirma com a secretaria.

## Importar alunos {#importar-alunos}

Para cadastrar uma turma inteira de uma vez, use **Importar planilha** em **Alunos** (a turma aberta no topo) ou no **Diretório de alunos** (lá você escolhe o curso e a turma). Quem pode: o professor, para as turmas dele, a secretaria e o administrador.

1. **Arquivo.** Envie a planilha em CSV ou Excel (.xlsx), até 2 MB e 500 alunos, com o cabeçalho na primeira linha. Serve a planilha da secretaria; se preferir, baixe o **modelo** (CSV ou Excel) e preencha. A linha de exemplo do modelo nunca é importada. Deixe ligado **Matricular na turma quem já está cadastrado** para que o aluno que já tem cadastro só entre na turma.
2. **Colunas.** O IClass reconhece as colunas pelo título (Nome, E-mail, RA ou Matrícula, Celular, Nascimento...). Confira o campo de cada coluna e troque se precisar; a coluna marcada **Não importar** fica de fora. Se algum aluno não tem e-mail, ligue **Esta planilha tem alunos sem e-mail**: ele precisa da matrícula, que vira o login dele.
3. **Conferir.** Antes de gravar, o IClass mostra quantos alunos serão criados, quantos já estão cadastrados, quantas linhas ficam de fora e cada erro com o número da linha (por exemplo, "Linha 14: E-mail inválido."). Quem já tem cadastro aparece com o nome que está no cadastro: confira se é a pessoa certa. Se a linha só tem a matrícula, o nome da planilha precisa ser o do cadastro: o nome inteiro, ou o primeiro nome e mais um ("Ana Souza" para Ana Paula de Souza). Nome de outra pessoa, ou uma palavra só ("Silva"), fica com erro: matrícula digitada errado não põe outro aluno na turma. As linhas com erro não entram: corrija a planilha e importe de novo, se quiser; quem já entrou aparece como já cadastrado. Com prova em andamento na turma (aberta e dentro do horário dela, ou até 4 horas depois do início quando a prova não tem cronômetro), a importação espera a prova terminar. Turma encerrada não recebe aluno novo: reabra a turma em **Turmas** antes.
4. **Pronto.** Enquanto grava, uma barra mostra o andamento (uma turma de 40 leva poucos segundos; 500 alunos, uns 15 segundos): não feche a janela. Os alunos novos nascem ativos, com senha temporária, e trocam a senha no primeiro acesso. **As senhas aparecem só nesta hora:** use **Imprimir senhas** (uma tira por aluno, para recortar e entregar) ou anote antes de sair. Se uma tira se perder, use **Redefinir senha** na lista de alunos. **Baixar lista** baixa quem foi criado ou matriculado, sem as senhas.

A importação nunca muda o cadastro de quem já existe (nome, telefone e e-mail ficam como estão). Se o arquivo, as colunas, as opções ou o cadastro mudarem entre a conferência e a importação (por exemplo, alguém cadastrou um dos alunos ou reabriu uma turma), o IClass pede para conferir de novo. Voltar ao passo 1 e conferir de novo mantém as colunas que você escolheu.

**Importar notas.** Para lançar de uma vez as notas de uma prova em papel ou de uma avaliação da turma (trabalho, seminário, prática), use **Importar notas** em **Resultados** (ou o link **Importar notas** dentro de **Lançar nota**).

1. **Arquivo.** Escolha a avaliação e se a planilha usa notas de 0 a 10 (como 7,5) ou de 0 a 100. Para não digitar nomes, baixe a **lista da turma** (CSV ou Excel), preencha a coluna **Nota** e envie de volta; serve também outra planilha, desde que tenha a matrícula ou o e-mail de cada aluno. Deixe a nota em branco para quem faltou.
2. **Colunas.** Confira qual coluna é a Nota, a Matrícula, o E-mail e o Nome.
3. **Conferir.** O IClass mostra a nota que vai para cada aluno e cada erro com o número da linha (por exemplo, "A nota 11 passa de 10" ou "não está matriculado na turma"). Se o nome na planilha não for o do aluno daquela matrícula, a linha fica de fora: a nota nunca vai para outra pessoa.
4. **Pronto.** As notas entram em revisão, como no lançamento manual: publique em **Publicar notas**. Se ligou **Publicar as notas para os alunos**, eles já veem.

Quem já tem nota na avaliação fica como está (a conferência diz qual: a nota, a tentativa anulada que conta zero ou a entrega que ainda espera correção). Quem teve a tentativa anulada sem contar recebe a nota da planilha normalmente, como tentativa seguinte. Aluno que saiu da turma (Inativo, Transferido ou Evadido) não aparece na lista da turma e a linha dele fica de fora: se precisar, lance a nota dele pelo **Lançar nota**. Para lançar por cima (uma segunda chance, por exemplo), ligue **Lançar como nova tentativa para quem já tem nota**: vale a regra das tentativas da avaliação (Melhor nota, se você não mudou). A nota de uma prova aplicada no sistema não é trocada pela da planilha: o quadro mostra as duas, cada uma na sua coluna. Se a nota da prova no sistema não deve contar (cola, por exemplo), anule aquela entrega com **Desconsiderar** antes de importar.

## Diretório de alunos {#diretorio}

<!-- P4 (C22) escreve aqui: mesclar cadastros. -->

**Alunos** (em Instituição, no menu) lista todos os alunos da instituição, de qualquer curso e escola. Toque no aluno para abrir a ficha dele: os dados do cadastro, as turmas, a situação e a auditoria.

### Mesclar dois cadastros do mesmo aluno

Às vezes o mesmo aluno fica com dois cadastros: ele se cadastrou sozinho e a secretaria também, o e-mail foi digitado errado ou a planilha foi importada duas vezes. A lista marca **matrícula repetida** quando os dois têm a mesma matrícula. Só o administrador mescla.

1. Abra a ficha de um dos dois e toque em **Mesclar com...**.
2. Escolha o outro cadastro. Com a busca vazia, aparecem os **Cadastros parecidos** (mesmo nome ou mesma matrícula); se não aparecer, busque pelo nome, pelo e-mail ou pela matrícula.
3. Confira a prévia. **Fica** é o cadastro que continua; **Sai** é o que passa tudo para ele. O que fica mantém o nome, o e-mail, a senha e os dados dele, então deixe como **Fica** o que tem o e-mail certo. Se for o contrário, toque em **Trocar**. Quando o que fica não tem e-mail e o outro tem, a prévia avisa.
4. A prévia mostra o que passa (notas, presenças, caderno, certificados, matrículas, trabalhos entregues e o resto), as turmas novas, as notas de prova que mudam (com as tentativas dos dois juntas, vale a regra da prova: maior nota, última...) e os avisos.
5. Escreva o **Motivo**, digite **MESCLAR** e toque em **Mesclar**. Antes de mudar qualquer coisa, o IClass faz uma cópia de segurança (em **Sistema > Backup**, com a origem "Antes de mesclar cadastros"). Para desfazer, restaure essa cópia.

Depois de mesclar:

- Tudo o que era do cadastro que saiu fica no que ficou. Quando os dois têm a mesma coisa, nada se perde: na tarefa entregue pelos dois, as entregas viram versões de uma só e vale a correção do que fica; no caderno, os dois textos ficam juntos; na presença do mesmo dia, vale o registro de maior peso (a chamada vale mais que a marcação manual e o registro do login) e, no empate, o do cadastro que fica. O outro registro fica guardado, fora da frequência (na exportação da presença ele aparece marcado).
- Os pedidos de matrícula do cadastro que saiu passam para o que ficou e aparecem em **Matrículas**. Se o que ficou já está no curso pedido (ou já tinha pedido), o pedido fica cancelado, com o motivo.
- O que fica mantém o nome, o e-mail e a matrícula dele. Do que saiu vêm a data de nascimento, o telefone e o responsável (cada um só quando o que fica não tem; quando os dois têm e são diferentes, continua o do que fica) e as adaptações de acessibilidade, somadas às do que fica (o tempo adicional na prova fica o maior). A prévia avisa em todos esses casos; confira na ficha depois.
- Se os dois tinham certificado emitido do mesmo curso e turma, os dois continuam válidos (o código impresso continua conferível). O do cadastro que saiu fica arquivado, com o aviso "Veio do cadastro mesclado" na ficha. A prévia avisa: cancele na ficha o que não deve valer.
- O cadastro que saiu não é apagado: fica **Inativo**, sem senha e sem turmas, com o aviso "Este cadastro foi mesclado em..." e o caminho para o que ficou. Ele não entra mais e não pode ser editado, reativado nem matriculado. O e-mail dele continua com ele: se o aluno precisa entrar com esse e-mail, ele devia ter ficado como **Fica**.
- As sessões abertas dos dois são encerradas. O aluno entra de novo com o e-mail e a senha do cadastro que ficou (ou com a matrícula).
- Anonimizar ou apagar de vez o cadastro que ficou leva junto o que foi mesclado nele.

A mesclagem não acontece (o botão **Mesclar** fica desligado e a prévia diz por quê) quando um dos dois está fazendo uma prova agora, quando os dois têm uma tentativa aberta na mesma prova, ou quando mudaria uma nota ou a frequência do aluno numa turma encerrada. Isso vale também quando só o cadastro que sai tem presença, prova ou tarefa naquela turma (elas passariam a contar para o que fica) e quando o que fica entraria numa turma encerrada, que não recebe matrícula nova. Nesse caso, reabra a turma, mescle e encerre de novo.

## Cadastros encerrados {#cadastros-encerrados}

Só o administrador vê esta tela. Ela lista os alunos desligados e os anonimizados, com a busca e o filtro **Encerrados há mais de (anos)**. Nada acontece sozinho depois de um prazo: decida caso a caso.

- **Reativar**: o aluno volta a Ativo e entra de novo, com as notas e a presença de antes.
- **Anonimizar**: tira os dados pessoais do aluno (nome, e-mail, telefone, responsável). As notas, a presença e os certificados continuam nos documentos da turma, sem os dados pessoais. Pede o motivo, que fica na Auditoria.
- **Apagar de vez**: apaga o cadastro e os registros do aluno. Não dá para desfazer (só um backup de antes ainda tem os dados).

Depois de anonimizar ou apagar alunos, use **Sistema > Armazenamento > Compactar banco** (fora do horário de prova): só assim os restos dos dados apagados saem de dentro do arquivo do banco.

## Escolas {#escolas}

**Escolas** guarda os dados de cada instituição que usa este IClass: nome fantasia, razão social, CNPJ, telefone, e-mail, site, endereço, cidade, o responsável, o cargo e a assinatura dele (usados nos documentos impressos, como o certificado). Cada curso pertence a uma escola.

**Nova escola** cria outra. As cores e o logo de cada escola ficam em **Identidade visual**, e o encarregado pelos dados pessoais, em **Privacidade (LGPD)**.

## Identidade visual {#identidade}

**Identidade visual** muda o nome, o logo e as cores do IClass: do sistema inteiro, de uma escola ou de um curso (escolha o nível no alto). O que fica em branco herda do nível de cima.

- **Nome de exibição** e **Nome curto**, os logos (tema claro e escuro), o favicon e a mensagem de boas-vindas da tela de entrada.
- **Cor primária**, **Cor secundária**, as **Paletas** prontas e as **Cores avançadas**, com a **Pré-visualização ao vivo** ao lado.
- **Estilo da interface** e o tema **Claro**, **Escuro** ou **Automático**.
- **Meus temas salvos** guarda as cores e o estilo para trocar depois.

Toque em **Salvar** para aplicar (recarregue a página para ver a interface nova). **Restaurar padrões** volta às cores do IClass.

## Contas e papéis {#contas}

**Administradores** (em Instituição, no menu) lista as contas que entram no painel. **Nova conta** cria uma: nome, e-mail, senha (pelo menos 10 caracteres) e o **Papel**:

- **Administrador**: acesso a tudo (contas, backup, restauração, identidade visual, sistema e todas as turmas).
- **Professor**: as turmas atribuídas a ele: provas, notas, conteúdo, chamada, avisos, mensagens e alunos dessas turmas.
- **Secretaria**: as escolas atribuídas: cadastra e importa alunos, aprova matrículas, emite certificados e tira relatórios. Não mexe em provas, conteúdo, backup nem identidade visual.
- **Coordenação**: as escolas atribuídas, só para consultar (turmas, alunos, notas, frequência e relatórios), sem alterar nada.

Para cada conta, marque as **Escolas atribuídas** ou as **Turmas atribuídas** (o que ela enxerga) e, se precisar, **Acessos adicionais** (exceções além do papel). Na conta: **Redefinir senha** gera uma senha temporária, **Liberar login** destrava a conta depois de várias senhas erradas e **Excluir** tira o acesso. Só o administrador gerencia as contas; quem só consulta vê a lista sem os botões.

## Minha conta {#minha-conta}

**Minha conta** (no menu com o seu nome, no alto do painel) mostra o seu e-mail e o seu papel, que o administrador define em **Administradores**.

- **Nome**: troque e toque em **Salvar nome**.
- **Senha**: informe a senha atual e a nova (pelo menos 10 caracteres) e toque em **Alterar senha**. Os outros aparelhos saem da conta.
- **Mensagens**: **Receber mensagens de alunos** liga ou desliga as conversas particulares com os alunos das suas turmas.
- **Aparelhos**: esqueceu a conta aberta em outro computador? **Sair dos outros aparelhos** encerra as outras sessões.

## Sistema {#sistema}

Reúne o que mantém o IClass funcionando neste computador:

- **Sobre o IClass**: a versão instalada, a versão dos dados, o código desta instalação e as **Novidades** de cada versão.
- **Saúde do servidor**: se o servidor está funcionando, há quanto tempo está ligado e a última falha.
- **Rede**: o endereço para os alunos e a conexão segura.
- **Backup**: as cópias de segurança, o destino externo (pendrive ou HD) e a restauração.

Quem tem a permissão de gerenciar o sistema vê também:

- **Configurações**: fuso horário e data, tempo da sessão, limite de envio de arquivos, presença automática e manutenção.
- **Retenção de dados**: por quanto tempo o IClass guarda os registros técnicos (acessos, digitação da prova). Os prazos começam desligados; **Usar prazos recomendados** preenche os sugeridos e **Limpar agora** apaga o que passou do prazo.
- **Lixeira**: os itens excluídos, para restaurar ou apagar de vez.
- **Armazenamento**: o tamanho do banco, o espaço livre no disco e os trabalhos entregues pelos alunos. **Compactar banco** devolve ao disco o espaço de dados apagados (fora do horário de prova); **Trazer arquivos do destino externo** recupera os arquivos de entregas que sumiram deste computador.
- **Manutenção**: **Reiniciar servidor** e **Limpar estado de prova** da turma escolhida. Na **Zona de risco**, **Resetar sala**. Use só quando precisar: cada uma pede confirmação.

**Primeiro acesso.** No IClass instalado do zero, o navegador abre a página **Vamos configurar o IClass** no próprio computador: quem instala digita o nome, o e-mail e a senha, repete a senha em **Confirmar a senha**, marca **Li e aceito a licença de uso do IClass** e cria a conta do administrador (de outro aparelho, a página só diz onde abrir). Depois vem o assistente (veja **Primeiros passos**).

**Nome na rede.** Em **Rede**, a parte **Nome na rede** mostra se os aparelhos podem digitar o nome fixo (`iclass.local`) em vez do IP: **Ativo**, **Em uso por outro computador** (aí o IClass usa `iclass-2` e avisa), **Em uso por outros computadores** (o nome e as variações até `iclass-9` estão ocupados: escolha outro nome), **Conferindo**, **Indisponível neste computador** (a porta UDP 5353 está ocupada ou bloqueada) ou **Desligado**. O administrador pode trocar o nome (por exemplo `sala3`, para cada sala ter o seu, só letras minúsculas sem acento, números e hífen) e desligar o anúncio em **Anunciar o nome na rede (mDNS)**; toque em **Salvar nome na rede**. Nem todo celular reconhece o nome: o QR code, com o IP, funciona sempre. Em **Rede** ficam também a conexão segura e em quais aparelhos o painel do professor abre (veja **Instalação e rede**).


**Licença de uso.** Na instalação nova, quem cria a conta de administrador lê e aceita a licença de uso do IClass em nome da instituição (a caixa **Li e aceito a licença de uso do IClass** no primeiro acesso, ou no começo do assistente para quem entrou com a senha temporária). O aceite vale uma vez para a instalação e é de cada computador: se o IClass for levado para outro computador pela restauração do backup, o administrador aceita de novo ao entrar no painel (ou pelo botão **Aceitar a licença** em Sobre o IClass). O nome da instituição informado no assistente (ou, nesse caso, o nome que ela já tem) vira o **Licenciado para**. Se o assistente foi pulado sem o nome, o nome dado depois em **Identidade** (ou numa escola) vira o Licenciado para; se a licença foi aceita no primeiro acesso do computador novo antes de restaurar o backup do antigo, vale o nome que veio com o backup. Só o primeiro nome conta: renomear depois não troca a licença. Em **Sobre o IClass** aparecem o Licenciado para, quando e por quem a licença foi aceita e o link **Licenças**, que abre a licença e os avisos das bibliotecas de código aberto que o IClass usa (a mesma página `/licencas` abre sem login, em qualquer aparelho, e tem o botão para baixar o texto). O IClass que já estava em uso não pede o aceite.

## Auditoria {#auditoria}

Só o administrador vê esta tela. Ela mostra quem fez o quê, quando e de onde: notas mudadas (com o antes, o depois e o motivo), presença, cadastros, contas, configurações, backups e provas.

Use os filtros (**De**, **Até**, **Categoria**, **Quem fez**, **Aluno**, **Curso**, **Turma**, **Prova**, **Aplicação**) e a busca por campo, valor, motivo ou pessoa. **Carregar mais** traz os registros mais antigos, e **Exportar CSV** baixa o que está filtrado. Os registros não podem ser alterados pela tela; os prazos de limpeza ficam em **Sistema > Retenção de dados**.

## Privacidade (LGPD) {#privacidade}

Só o administrador vê esta tela, com as partes da lei de proteção de dados (LGPD):

- Aba **Documentos**: os **Termos de Uso** e a **Política de Privacidade**. O IClass traz um modelo de cada um, já com os dados da escola (os marcadores entre chaves duplas). Edite o rascunho, confira a **Prévia** e toque em **Publicar** (digite PUBLICAR). Até a primeira publicação, ninguém precisa aceitar nada; depois, cada aluno aceita a versão nova no próximo acesso. Cada versão publicada fica guardada, como registro do texto que os alunos aceitaram.
- Aba **Controlador e encarregado**: o controlador (a escola) e o encarregado pelo tratamento de dados (quem responde aos alunos e responsáveis sobre dados pessoais). Aparece nos Termos e na Política.
- O link **Abrir Cadastros encerrados** leva aos alunos desligados, para anonimizar ou apagar.

O aluno baixa ou imprime uma cópia dos próprios dados em **Meus dados**, no portal dele.
