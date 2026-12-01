# Comunicação: mensagens e responsáveis

Mensagens entre o aluno e o professor (fase 3, P5-S7a e P5-S7b; FUN-14) e o aviso ao responsável com o registro do contato, o comunicado em lote impresso e o relatório "Responsáveis a avisar" (fase 3, P5-S8 e P5-S9; FUN-11). Regras em `backend/utils/conversations.js` e `backend/utils/guardianNotice.js`; rotas em `backend/routes/studentMessages.js`, `backend/routes/adminMessages.js` e `backend/routes/adminGuardians.js`; formato gravado em [MODELO_DADOS.md](../../MODELO_DADOS.md) (coleções `conversations`, `conversationMessages` e `guardianContacts`).

## UC-MENSAGEM-001 — Começar uma conversa

**Atores:** aluno; professor e administração com a permissão Mensagens (`page.messages`). A Coordenação, a Secretaria e o Professor auxiliar não têm.

**Fluxo principal:**

1. O aluno abre **Mensagens** no portal, toca em **Nova conversa** e escolhe o professor pela lista de quem atende a turma dele (nome e papel, nunca o e-mail).
2. Escreve o assunto (opcional) e o texto e envia.
3. O professor também pode começar a conversa com um aluno ativo da turma dele, em **Mensagens** do painel.

**Fluxos alternativos:**

- Já existe uma conversa aberta entre os dois: a mensagem entra nela (não nasce outra).
- Destinatário forjado, de outra turma ou que não atende mais a turma: recusado (`invalid_recipient`).
- Professor que desligou "Receber mensagens de alunos" em Minha conta sai da lista.

**Resultado esperado:** a conversa e a primeira mensagem são gravadas juntas (gravação só das duas coleções); a lista do aluno identifica o professor por um código opaco, sem e-mail.

## UC-MENSAGEM-002 — Quem lê a conversa

**Atores:** aluno, professor, administrador.

**Resultado esperado:** só os dois participantes leem a conversa. Outro aluno e outro professor recebem 404, também na lista. O administrador vê a lista de todas da escola (permissão `messages.readAll`) sem o assunto e só lê as mensagens de conversa de outra pessoa depois de **Ler como administrador**, que fica na Auditoria (`conversation_read_by_admin`, categoria privacidade, uma vez por dia); ele não responde nem marca como lida. As duas telas mostram "O administrador da escola pode ler estas mensagens.".

## UC-MENSAGEM-003 — Regras do texto e da conversa

**Resultado esperado:** texto vazio, só com espaços ou com mais de 2.000 caracteres é recusado em português; HTML aparece como texto. Limites: 20 mensagens do aluno em 10 minutos, 5 conversas novas do aluno por dia e 60 conversas novas do professor por hora (429 com o tempo de espera); a resposta do professor não tem limite. Durante a prova, o aluno não envia: "Durante a prova, fale com o professor pelo botão da prova.". O professor encerra (com motivo opcional) e reabre, e isso fica na Auditoria; na conversa encerrada o aluno só lê. O aluno arquiva só para ele, e uma mensagem nova tira a conversa do arquivo.

## UC-MENSAGEM-004 — Avisos de mensagem nova

**Resultado esperado:** o sino do aluno mostra "Mensagem de <nome>" e abre a conversa; abrir e ler zera o aviso, e o "Marcar como lidas" do sino não mexe nele. No painel, o Precisa de você mostra "N conversas com mensagem nova" só para o professor da conversa. O número ao lado de **Mensagens** no menu vem do sino.

## UC-MENSAGEM-005 — Conversas no ciclo de vida do aluno

**Resultado esperado:** trocar o e-mail do aluno leva as conversas junto; Meus dados e a exportação da LGPD trazem as mensagens; Cadastros encerrados conta "Conversas com professores"; anonimizar troca o texto do aluno por "[mensagem removida na anonimização]" e tira o nome dele do texto do professor; apagar de vez tira conversas e mensagens; mesclar cadastros passa as conversas. Backup antigo sem as coleções mantém as de agora. Na pré-visualização como aluno, a lista vem vazia e nada grava.

## UC-MENSAGEM-006 — Telas de Mensagens

**Fluxo principal:**

1. O aluno vê as conversas da turma (Conversas e Arquivadas, com os selos "nova" e "Encerrada"), abre pelo sino, lê, responde (Ctrl+Enter também envia) e arquiva.
2. O professor filtra Abertas, Encerradas e Todas, e Esta turma ou Todas as minhas turmas; busca pelo nome sem acento; responde, encerra e reabre.
3. Com a conversa aberta, a tela busca mensagens novas a cada 10 s.

**Resultado esperado:** o modo de demonstração traz duas conversas na 1DES: a da Alice, aberta, com uma mensagem nova do professor, e a do Bruno, encerrada.

## UC-RESPONSAVEL-001 — Avisar o responsável

**Atores:** professor (turmas dele), administrador, Secretaria e Coordenação da escola (a Coordenação só lê e imprime).

**Fluxo principal:**

1. Depois de concluir a chamada, a faixa diz "Neste dia faltaram N alunos (M menores de idade)"; na ficha do aluno, **Responsável e contato** abre o aviso com o motivo (faltas, acompanhamento, reunião) e o período.
2. O sistema monta o texto pronto, com as faltas do período, a frequência e só as notas publicadas.
3. O professor copia o texto, abre o WhatsApp ou o e-mail com o texto (quando a escola deixa os links ligados em **Sistema > Comunicação com o responsável**) ou imprime o bilhete com o canhoto.

**Resultado esperado:** o texto nunca leva e-mail nem matrícula de aluno; o Professor auxiliar não vê notas no aviso. Os links `wa.me`, `mailto:` e `tel:` só aparecem com a opção ligada (padrão ligado).

## UC-RESPONSAVEL-002 — Aluno maior de idade

**Resultado esperado:** o aviso marca o aluno maior de idade; registrar o contato pede a marca "o aluno autorizou o contato" (sem ela, "Marque que o aluno autorizou o contato."). O aviso da turma deixa os maiores de fora por padrão e diz quantos ficaram; no lote, o maior só entra quando está entre os autorizados.

## UC-RESPONSAVEL-003 — Registrar o contato

**Resultado esperado:** **Marcar como avisado** grava o contato (data, canal, motivo, período e uma observação curta, sem o telefone nem o e-mail do responsável) e a Auditoria na mesma gravação. Um contato errado é corrigido por outro que o substitui; a linha antiga nunca muda. O histórico mostra os contatos do mais antigo ao mais novo. Quando o aluno sai da turma, o histórico continua para quem ainda o enxerga (o professor da turma antiga, não). A Coordenação não registra.

## UC-RESPONSAVEL-004 — Contatos no ciclo de vida do aluno

**Resultado esperado:** trocar o e-mail leva os contatos junto; Meus dados traz a seção dos contatos com responsáveis; Cadastros encerrados conta "Contatos com responsáveis"; anonimizar tira o nome do responsável e troca a observação por "[observação removida na anonimização]", mantendo as datas e os números; apagar de vez tira as linhas. Backup antigo sem a coleção mantém os contatos de agora.

## UC-RESPONSAVEL-005 — Comunicado em lote e relatório "Responsáveis a avisar"

**Fluxo principal:**

1. Na Chamada, **Comunicado aos responsáveis** abre a prévia com o motivo, o período, "Só alunos com falta no período" e "Incluir maiores de idade" (desligado), e a lista para tirar alunos.
2. **Imprimir** sai uma folha por aluno, com o texto do servidor e o canhoto "Recebi o comunicado sobre faltas de <aluno>...".
3. **Marcar como entregues** grava os contatos do lote (impresso ou pessoalmente).
4. Em Relatórios, **Responsáveis a avisar** lista quem teve pelo menos N faltas no período, com o responsável, o telefone, as faltas, a frequência e quando foi avisado; quem ainda não foi avisado vem primeiro, e o botão do comunicado abre com os filtros do relatório.

**Resultado esperado:** o mínimo de faltas e o grupo valem igual no comunicado e no relatório; o relatório pede a permissão de alunos (leva o telefone do responsável) e baixar fica na Auditoria sem telefone nem e-mail.
