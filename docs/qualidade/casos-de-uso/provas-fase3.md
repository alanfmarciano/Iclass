# Casos de uso — Provas (fase 3)

Os casos da prova online que a fase 3 acrescentou: seis tipos de questão, correção do professor, gabarito corrigido depois da prova, segunda chamada, versões e sorteio no servidor, agenda, banco de questões e o que o professor faz com a tentativa de cada aluno. Os de antes (aplicar, retomar, digitação) estão em [provas.md](provas.md). A linha de cada caso na [matriz](../MATRIZ_DE_RASTREABILIDADE.md) tem a regra inteira; aqui fica o caminho de quem usa. As rotas estão no índice "Rotas das provas" do [API.md](../../API.md).

O `npm run test:docs` confere que cada caso abaixo tem esta seção com os campos do [padrão](../PADRAO_DE_CASO_DE_USO.md), que os testes citados existem e que pelo menos um deles leva o ID.

## Demonstração pronta (modo de teste)

`POST /api/test/seed` (só com `TEST_MODE=1`) monta, além dos dados de sempre, a demonstração das provas da fase 3 na turma de demonstração 1DES do "Curso Técnico em TI (Legado)", com as contas `professor@teste.local` e `aluno@teste.local` (Alice), senha `teste` (`backend/utils/demoExamSeed.js`):

- **Avaliação `Avaliacao_IRCOM_2`** — "Avaliação — CLP e redes industriais (seis tipos de questão)": uma correta com a imagem `seed-demo-rede-da-bancada.png` e uma tabela de endereços, várias corretas (2 pontos), verdadeiro ou falso, numérica (80 Hz, tolerância 0,5), resposta curta que vai para o professor quando não bate, e dissertativa com um trecho de código e rubrica de três critérios (3 pontos). Total: 9 pontos. Toda questão tem explicação, dificuldade e etiquetas.
- **Aplicação regular encerrada** há dois dias, com 8 entregas (Bruno a Isabela) "Aguardando correção": a dissertativa de cada um espera a tela Corrigir.
- **Segunda chamada preparada** da mesma prova para quem não fez a regular: Alice, João, Karen e Lucas. Ninguém mais a vê.
- **`Avaliacao_FECOP_4` agendada** para o próximo dia útil, das 8h às 9h30 no relógio da escola. O aluno a vê em Provas num cartão com o selo "Agendada" e o horário, sem questões; o Monitor mostra "Abre sozinha".

Rodar o seed de novo volta a demonstração ao começo: a aplicação regular e a configuração salva são montadas de novo da avaliação, então "Corrigir gabarito", a questão anulada ou trocada e os avisos de questão da regular somem e as notas voltam às do começo; as 8 entregas voltam "Aguardando correção"; a segunda chamada volta preparada com os mesmos quatro, mesmo que tenha ficado em andamento ou já encerrada, sem as entregas e as tentativas de quem a fez (a Alice começa de novo); o gabarito volta bloqueado; e a agenda vencida ou já aplicada ganha horário novo, sem as entregas e as tentativas da anterior (quem a fez começa de novo). Não mexe numa avaliação que o professor já editou (`revision` maior que zero): nela, as aplicações e as entregas da demonstração ficam como estão. Coberto por `demo-provas-seed.test.js`.

Os botões de acesso rápido do login (Administrador, Professor e Aluno) também chamam o seed, mas só para completar o que falta (`{ completar: true }`): a segunda chamada em andamento, a tentativa da Alice, as correções, o gabarito corrigido ou liberado e a agendada já aplicada ficam como estão. Para voltar ao começo, rode o seed de novo pela rota (`POST /api/test/seed` sem `completar`).

Para mostrar a revisão do aluno (explicação, rubrica e comentário): corrija e publique a entrega de um aluno da regular, encerre a segunda chamada no Monitor (iniciada ou não) e só então libere o gabarito da `Avaliacao_IRCOM_2` em Materiais. Com a segunda chamada preparada ou em andamento, o gabarito fica travado (409, a aplicação da mesma prova ainda vai acontecer).

## UC-PROVA-004 — Prova com seis tipos de questão e nota por pontos

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/provas` (editor de questões e prévia), `/aluno/prova/:examKey`, `/monitor`, `/resultados`
- APIs: `GET/PUT /api/admin/evaluation/:key`, `POST /api/admin/upload-image`, `GET /uploads/:filename` (a imagem da questão), `POST /api/student/exam-applications/:applicationId/start-attempt`, `POST /api/student/submit`
- Testes: `exam-scoring.test.js`, `question-model.test.js`, `evaluation-types.test.js`, `exam-media.test.js`, `exam-secrecy.test.js`, `demo-provas-seed.test.js`, `QuestionEditor.test.jsx`, `ExamRunner.test.jsx`, `exam-types.spec.js`

### Dado

Uma avaliação com as seis questões da demonstração (`Avaliacao_IRCOM_2`): uma correta com imagem e tabela, várias corretas, verdadeiro ou falso, numérica com tolerância e unidade, resposta curta e dissertativa com código e rubrica.

### Quando

O professor abre a questão no editor, confere a prévia "como o aluno vê", prepara e abre a aplicação; o aluno responde pelo celular (375 px de largura) e entrega.

### Então — interface

Cada tipo aparece com o controle certo (rádio, caixas, teclado numérico com a unidade, campo de texto com contador). A imagem abre grande ao tocar e a tabela rola sozinha, sem empurrar a tela para o lado. Com dissertativa, a entrega diz "As dissertativas serão corrigidas." e não mostra nota.

### Então — servidor e persistência

A nota sai do servidor pela soma dos pontos de cada tipo (`utils/examScoring.js`); tipo, pontos e gabarito ficam congelados no snapshot da aplicação, e editar a avaliação depois não muda nota já dada. Questão antiga sem tipo vale uma correta de 1 ponto, com a mesma nota do corretor antigo.

### Segurança e bordas

O aluno nunca recebe explicação, respostas aceitas, valor da numérica, rubrica, resposta esperada nem as corretas. A imagem da questão só sai para quem está fazendo a prova (403 antes de começar e para quem não participa; 401 sem sessão). Questão inválida ao salvar dá 400 "Questão N: ...".

## UC-PROVA-005 — Corrigir o gabarito depois da prova

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/provas` (aplicação da preparação, "Corrigir gabarito"), `/aluno` (sino)
- APIs: `POST /api/admin/exam-applications/:applicationId/answer-key-correction`
- Testes: `answer-key-correction.test.js`, `demo-provas-seed.test.js`, `AnswerKeyCorrectionDialog.test.jsx`, `ProvasPage.test.jsx`, `LoginPage.test.jsx`

### Dado

Uma aplicação encerrada (ou em andamento) em que o gabarito de uma questão objetiva estava errado.

### Quando

O professor escolhe a questão, a resposta certa e o motivo, pede a prévia e grava.

### Então — interface

A prévia diz quem muda de nota e quantas notas já publicadas mudam, sem gravar nada; o botão de gravar só vale depois dela. Quem tinha a nota publicada e teve a nota mudada recebe "Nota alterada" no sino.

### Então — servidor e persistência

Só a resposta certa da questão muda, em todas as versões embaralhadas. Quem marcou a letra certa ganha e quem marcou a errada perde; a nota anterior fica no histórico com o motivo (`grade_regrade` por aluno e `exam_answer_key_corrected`). Repetir a mesma correção não muda nada.

### Segurança e bordas

Motivo curto, dissertativa e letra fora da questão dão 400; aplicação cancelada ou não começada dá 409; professor de outra turma e professor auxiliar recebem 403.

## UC-PROVA-006 — Segunda chamada e exceção por aluno

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/provas` ("Para quem" no Preparar aplicação), `/monitor`, `/aluno/provas`, `/aluno/prova/:examKey`
- APIs: `POST /api/admin/exam-applications`, `GET /api/admin/exam-applications/participant-candidates`, `POST /api/admin/exam-applications/:applicationId/participants`, `POST /api/student/exam-applications/:applicationId/start-attempt`
- Testes: `exam-participants.test.js`, `demo-provas-seed.test.js`, `PrepareApplicationForm.test.jsx`, `ExamRunner.test.jsx`

### Dado

A aplicação regular da demonstração encerrada, com Alice, João, Karen e Lucas sem entrega, e a segunda chamada preparada para eles.

### Quando

O professor inicia a segunda chamada no Monitor; Alice entra e começa; Bruno, que fez a regular, tenta abrir.

### Então — interface

Só os quatro veem a segunda chamada e recebem o sino. O Monitor conta como ausentes só os participantes.

### Então — servidor e persistência

A aplicação grava `finalidade: 'segunda_chamada'` e a lista de participantes. Exceção por aluno (tentativa extra, prazo próprio) vale também no envio e no Monitor.

### Segurança e bordas

Quem não está na lista recebe 403 `not_participant` ao começar, validar o token ou sincronizar, e a imagem da questão dá 403. Aplicação antiga sem os campos é da turma inteira.

## UC-PROVA-007 — Versões montadas no servidor e sorteio por aluno

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/provas` ("Como montar"), `/monitor`, `/aluno/prova/:examKey`
- APIs: `POST /api/admin/exam-history/add`, `GET /api/admin/exam-applications/draw-pool`, `POST /api/admin/exam-applications`
- Testes: `exam-draw.test.js`, `examTools.test.js`, `ProvasPage.test.jsx`, `PrepareApplicationForm.test.jsx`, `MonitorPage.test.jsx`

### Dado

Uma avaliação com questões de categorias e dificuldades diferentes.

### Quando

O professor monta até 4 versões (A a D) ou escolhe "Sorteio por aluno" com grupos; os alunos começam a prova.

### Então — interface

O Monitor mostra a versão ou o sorteio de cada aluno; trocar a versão no Monitor só oferece as que a aplicação tem.

### Então — servidor e persistência

A versão online é montada no servidor pela avaliação; a impressa vem do navegador e o servidor confere cada questão. No sorteio, cada aluno recebe a quantidade de cada grupo, sem repetir, em ordem própria, e recarregar a página mantém o sorteio (`drawSeed`).

### Segurança e bordas

Mais de 4 versões dá 400 `too_many_versions`; snapshot diferente da avaliação dá 400 `snapshot_mismatch`; grupo maior que a montagem dá 400 com a frase também na tela. O aluno não recebe o enunciado das questões que não foram sorteadas para ele.

## UC-PROVA-008 — Prova e material agendados

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/provas` ("Quando"), `/monitor`, `/materiais`, `/aluno/provas`, `/aluno/calendario`, `/` (Precisa de você)
- APIs: `POST /api/admin/exam-applications/:applicationId/schedule`, `GET /api/admin/exam-applications/schedule-check`, `GET /api/student/exam-applications`
- Testes: `exam-schedule.test.js`, `demo-provas-seed.test.js`, `ApplicationSchedule.test.jsx`, `PrepareApplicationForm.test.jsx`, `ScheduledExams.test.jsx`

### Dado

A prova `Avaliacao_FECOP_4` da demonstração agendada para o próximo dia útil, das 8h às 9h30 (America/Sao_Paulo).

### Quando

O aluno abre "Provas" antes da hora; o servidor chega às 8h (ou liga dentro da janela, ou depois dela).

### Então — interface

O aluno vê "Agendada" com a janela, no calendário e no sino, sem questões nem token. O Monitor mostra "Abre sozinha" e "Fecha sozinha"; se a prova não abriu, "A prova agendada não abriu".

### Então — servidor e persistência

A varredura a cada 10 segundos (`utils/examSchedule.js`) abre a prova em `abreEm` e encerra em `fechaEm`, entregando o que foi salvo. Ligado dentro da janela, abre e avisa em "Precisa de você"; ligado depois do fim, marca "perdida" e avisa. Pausa, queda do servidor e "+N min" empurram o fechamento (`agenda.fechaEfetivaEm`).

### Segurança e bordas

Agenda no passado, janela de 3 minutos ou de mais de 13 horas e mais de 60 dias à frente dão 400; dia sem aula só avisa. Professor de outra turma 403; aplicação encerrada 409.

## UC-CORRECAO-001 — Corrigir a dissertativa e a resposta curta

- Estado: automatizado
- Atores: professor, coordenação e aluno
- Telas: `/resultados/correcao` ("Corrigir provas"), `/resultados`, `/aluno/provas`
- APIs: `GET /api/admin/corrections`, `GET/POST /api/admin/submissions/:id/correction`
- Testes: `manual-correction.test.js`, `review-requests.test.js`, `demo-provas-seed.test.js`, `CorrecaoPage.test.jsx`, `ResultadosPage.test.jsx`, `exam-correction.spec.js`

### Dado

As 8 entregas da regular da demonstração "Aguardando correção" (a dissertativa de cada uma espera o professor).

### Quando

O professor abre "Corrigir provas", marca os critérios da rubrica, escreve o comentário e conclui; depois publica as notas.

### Então — interface

Resultados mostra "Corrigir provas (N)" e a tentativa "Aguardando correção" (não a nota parcial). Concluir mostra a nota antes e depois e oferece "Corrigir a próxima". "Corrigir sem ver o nome" troca o nome por "Aluno N". O aluno vê os pontos da dissertativa, a rubrica com os pontos de cada critério, o comentário e a explicação; nunca a resposta esperada.

### Então — servidor e persistência

A entrega nasce com `correcao.situacao 'pendente'` e fica fora da nota consolidada, da publicação e das médias até concluir. Concluir recalcula a nota pela soma dos pontos, com `scoreHistory` e a auditoria `grade_correction_completed`.

### Segurança e bordas

Pontos acima do possível, critério acima do máximo e concluir sem os pontos da dissertativa dão 400; outra aba gravando antes dá 409 `correction_conflict`; mudar nota já publicada pede o motivo. A coordenação lê e recebe 403 ao gravar; professor de outra turma vê a fila vazia.

## UC-BANCO-001 — Banco de questões com os seis tipos

- Estado: automatizado
- Atores: professor e administrador
- Telas: `/provas` ("Ver banco de questões"), `/monitor` (trocar questão)
- APIs: `GET /api/admin/question-bank`, `POST /api/admin/question-bank/create`, `POST /api/admin/question-bank/update`, `POST /api/admin/question-bank/archive`, `POST /api/admin/question-bank/import-evaluation`
- Testes: `question-bank-io.test.js`, `evaluation-types.test.js`, `QuestionBankPanel.test.jsx`, `ProvasPage.test.jsx`

### Dado

Questões no banco com categoria, dificuldade, etiquetas e usos em provas já aplicadas.

### Quando

O professor filtra, cria, altera, arquiva e leva as questões de uma avaliação para o banco.

### Então — interface

A lista mostra o tipo, a dificuldade, quantas vezes a questão foi usada e o % de acerto; arquivadas só com o filtro próprio.

### Então — servidor e persistência

Toda questão passa pelo mesmo modelo da avaliação (`normalizeQuestion`), com autor, revisão e auditoria (`question_created`, `question_updated`, `question_archived`). Arquivar não apaga. A estatística é calculada na hora, só das turmas de quem vê.

### Segurança e bordas

Filtro com valor errado dá 400 com o campo; o professor só altera, arquiva e exclui no escopo dele.

## UC-TENTATIVA-004 — Ações do professor na tentativa de um aluno

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/monitor` ("Mais ações"), `/aluno/prova/:examKey`, `/resultados`
- APIs: `POST /api/admin/exam-applications/:applicationId/attempt-action`, `GET/POST /api/admin/exam-applications/:applicationId/access-token`
- Testes: `monitor-attempt-actions.test.js`, `token-historico-sempre.test.js`, `MonitorPage.test.jsx`, `ApplicationTokenPanel.test.jsx`

### Dado

Uma aplicação em andamento com um aluno fazendo a prova e outro que já entregou.

### Quando

O professor recolhe a prova de um aluno, reabre a entrega de outro (com motivo), dá uma tentativa extra, anula por cola ou mostra de novo o token da prova.

### Então — interface

O aluno vê "Prova recolhida pelo professor" ou "O professor reabriu a sua prova"; Monitor e Resultados mostram "Recolhida/Reaberta pelo professor" e "Tentativa anulada: nota zero".

### Então — servidor e persistência

Recolher entrega na hora com as respostas salvas no servidor; reabrir devolve a mesma tentativa com o tempo que faltava; anular grava `integrity` na entrega sem mudar a nota gravada. Cada ação vai para a auditoria e para o registro do monitoramento. O token fica selado na preparação (AES-GCM com a chave do servidor) e só sai pela rota própria, com `no-store` e auditoria sem o token.

### Segurança e bordas

Anular e desfazer pedem `page.results` além de `page.monitor`; o professor auxiliar recebe 403. Professor de outra turma 403; reabrir a entrega anulada dá 409 `delivery_invalidated`; selo de outro computador dá 404 `token_unavailable` e a tela oferece "Gerar outro".

## UC-TENTATIVA-005 — Outro login e troca de rede durante a prova

- Estado: automatizado
- Atores: professor e aluno
- Telas: `/monitor`, `/aluno/prova/:examKey`, `/provas` (política de sessão)
- APIs: `POST /api/student/login`, `GET /api/student/sync`, `GET /api/admin/proctoring-logs/:class/:examKey`
- Testes: `exam-session-integrity.test.js`, `monitorLogs.test.js`, `MonitorPage.test.jsx`, `PrepareApplicationForm.test.jsx`

### Dado

Um aluno fazendo a prova no celular, com a política de sessão "travar" (o padrão).

### Quando

Ele entra com a mesma conta no computador do laboratório; ou o celular troca da Wi-Fi para o 4G.

### Então — interface

O aparelho antigo vê "Esta prova foi aberta em outro aparelho com a sua conta"; a prova fica travada até o professor liberar pelo Monitor. O Monitor conta "Entradas em outro aparelho" à parte, com o IP e o navegador. A troca de rede só aparece como "Mudou de IP" e não trava.

### Então — servidor e persistência

O outro login grava `session_replaced` no registro da prova com o IP e o navegador de antes e de agora, fora da auditoria; com a política "avisar" só grava. Sem tentativa em andamento nada é gravado.

### Segurança e bordas

O aparelho antigo recebe 401 `replaced`; "Sair" e entrar de novo também trava; política inválida dá 400.

## Roteiro da sessão no Windows (o que só se confere no computador da escola)

Para a sessão com o Alan no notebook da escola, depois de atualizar. Cada item diz o que fazer e o que deve acontecer.

1. **Foto e tabela na questão.** Abrir pelo `ligarIclassV3.bat`, criar uma prova com uma foto tirada no celular (JPG grande) e uma tabela colada do Word. Abrir a prova no celular de um aluno pela Wi-Fi da sala: a foto aparece e abre grande ao tocar; a tabela rola dentro dela, sem a tela andar para o lado.
2. **Prova agendada com o notebook suspenso.** Agendar uma prova para o começo da próxima aula e fechar a tampa do notebook antes da hora. Abrir dentro da janela: a prova abre sozinha em até 10 segundos. Abrir depois do fim: a prova fica "perdida" e aparece em "Precisa de você", sem abrir sozinha.
3. **Celular que troca de rede.** Um aluno começa no celular pela Wi-Fi e passa para o 4G (se o 4G chegar ao notebook) ou para outra Wi-Fi da escola: aparece "Mudou de IP" no Monitor e a prova não trava. Entrar com a mesma conta num computador do laboratório: a prova trava e o professor libera pelo Monitor.
4. **CSV do banco no Excel e GIFT do Moodle.** Exportar o banco em CSV e abrir no Excel do Windows: acentos certos e colunas separadas por ";". Importar um arquivo GIFT exportado do Moodle da escola, se houver, e conferir a prévia antes de gravar.
5. **Prova impressa com dissertativa.** Imprimir uma prova com dissertativa na impressora da escola (conferir o espaço para a resposta) e lançar a impressa: as objetivas pela letra, a dissertativa pela tela "Corrigir provas".
6. **Turma cheia.** Com 30 a 40 celulares e 2 dissertativas, o "Salvo às" de cada aluno continua andando e `/api/health` responde rápido durante a prova.

## Para o Alan (em palavras simples)

- A prova online agora aceita **seis tipos de questão**: uma correta, várias corretas, verdadeiro ou falso, número (com margem e unidade), resposta curta e dissertativa. Cada questão tem os seus pontos, e a nota é a soma.
- **Dissertativa** fica sempre "Aguardando correção". Na **resposta curta** (e na de número), a resposta que não bate com as aceitas vale zero sozinha; se você quiser olhar essas respostas, ligue na questão "Mandar para mim quando a resposta não bater", e aí elas também ficam "Aguardando correção". Você corrige em Resultados → "Corrigir provas", marcando a rubrica; a nota só aparece para o aluno depois que você conclui e publica.
- **Foto na questão**: o aluno só vê a imagem durante a prova dele e, depois, na revisão, quando o gabarito estiver liberado e a nota publicada. Antes de começar, ou se ele não é da prova, a imagem não abre.
- **Segunda chamada**: no "Para quem", escolha "Segunda chamada" e o IClass já marca quem faltou. Os outros alunos nem veem essa prova.
- **Prova agendada**: escolha o dia e a hora de abrir e de fechar; a prova abre e fecha sozinha, mesmo sem você na sala. Se o computador estiver desligado na hora de abrir e for ligado antes da hora de fechar, a prova abre atrasada assim que o IClass liga, e o IClass avisa do atraso em "Precisa de você". Se ele só for ligado depois da hora de fechar, a prova fica "perdida" (não abre sozinha) e o IClass avisa em "Precisa de você": aí você decide se abre à mão ou marca outro horário.
- **Errou o gabarito?** Em Provas, na aplicação, "Corrigir gabarito" muda a resposta certa e refaz as notas, guardando a nota antiga com o motivo.
- **Para experimentar sem mexer em turma de verdade**: no modo de teste, a turma 1DES de demonstração já vem com uma prova dos seis tipos, oito provas esperando correção, uma segunda chamada pronta e uma prova agendada para o próximo dia útil às 8h. Rodar o seed de novo deixa tudo como no começo, também depois de corrigir o gabarito, anular uma questão ou aplicar a prova agendada. Os botões de acesso rápido da tela de entrada não apagam nada: só completam o que falta. Para o aluno ver a correção com a explicação, encerre antes a segunda chamada: enquanto ela não acontece, o gabarito dessa prova fica travado.
- **Voltar de versão**: depois de usar os tipos novos, a versão antiga do IClass não sabe corrigir essas questões. Se precisar voltar, restaure na versão antiga o backup `pre-atualizacao` que o IClass faz sozinho, em `data/backups`, na primeira vez que abre a versão nova. Nunca troque só a pasta do programa mantendo os dados.
