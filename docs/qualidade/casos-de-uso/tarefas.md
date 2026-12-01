# Tarefas

Tarefas com prazo e envio pelo aluno (fase 3, P1; FUN-01): o professor cria a tarefa em **Avaliações > Tarefas** (`/tarefas`), o aluno envia em **Atividades** (`/aluno/atividades`), o professor corrige e devolve, a nota entra no quadro de notas e o relatório **Entregas pendentes** mostra quem ainda deve. Modelo em `backend/utils/assignments.js` e `backend/utils/assignmentFiles.js`; rotas em `backend/routes/adminAssignments.js` e `backend/routes/studentAssignments.js`; formato gravado em [MODELO_DADOS.md](../../MODELO_DADOS.md) (coleções `assignments` e `assignmentSubmissions`).

## UC-TAREFAS-001 — A nota da tarefa no quadro de notas e na média

**Ator:** professor (e quem lê notas da turma).

**Fluxo principal:**

1. O professor devolve a correção de uma tarefa publicada.
2. O quadro de notas de **Resultados** ganha a coluna "Tarefa: <título>" logo depois das provas do módulo da tarefa (sem módulo, no fim) e a nota entra na média do aluno como uma avaliação de peso 1.

**Resultado esperado:** a correção salva e ainda não devolvida aparece só para o professor; rascunho não entra; a nota é lida de `assignmentSubmissions.grade`, já com o desconto de atraso, e nada vai para `submissions`. Sem tarefa, o quadro e o boletim ficam iguais aos de antes.

## UC-TAREFAS-002 — "Conta na média" e o plano de avaliação

**Ator:** professor.

**Fluxo principal:**

1. O professor desmarca **Conta na média** no formulário da tarefa (ou marca **Não conta** no plano de avaliação da turma).
2. A nota continua no quadro e em Minhas notas, marcada "fora da média", e sai da média.

**Fluxos alternativos:**

- Com nota já devolvida, arquivar, reativar, publicar de novo e mudar **Conta na média** pedem o motivo, que fica na Auditoria.
- Turma encerrada: a mudança é recusada (409 `class_closed`).

## UC-TAREFAS-003 — O aluno vê a nota devolvida

**Ator:** aluno.

**Resultado esperado:** em **Provas > Minhas notas** e no Início, a tarefa devolvida aparece com a nota (já com o desconto); a correção salva e não devolvida não aparece.

## UC-TAREFAS-004 — Criar, publicar, arquivar e excluir a tarefa

- Estado: automatizado
- Atores: professor (turmas dele), administrador; a Coordenação só vê
- Telas: `/tarefas`, `/tarefas/nova`, `/tarefas/:id/editar`
- APIs: `GET|POST /api/admin/assignments`, `GET /api/admin/assignments/form-options`, `POST /api/admin/assignments/:id/update|publish|archive|unarchive|delete|copy`
- Testes: `assignments-admin-routes.test.js`, `TarefasPage.test.jsx`, `TarefaForm.test.jsx`, `assignmentDialogs.test.js`

### Dado
Uma turma do professor, com módulos, unidades e materiais na Biblioteca.

### Quando
O professor toca em **Nova tarefa**, preenche o título, as instruções, o que o aluno responde (arquivo, texto, link), os tipos e limites de arquivo, o prazo, o encerramento, a regra de atraso e a abertura, e salva como rascunho ou publica. Depois arquiva, reativa, copia para outra turma ou exclui.

### Então — interface
Cada cartão da lista mostra o prazo no relógio da escola (com quanto falta), a situação (**Rascunho**, **Publicada**, **Arquivada**) e "Para corrigir · Atrasadas · Sem envio". Publicar, arquivar e excluir confirmam pelo diálogo (nunca `window.confirm`); a recusa do servidor aparece no diálogo.

### Então — servidor e persistência
A tarefa é gravada com id `asg_<ms>_<6 hex>`, prazos em ms convertidos do relógio da escola (`schoolTime`) e auditoria. Publicar exige o prazo. Mudar o prazo de tarefa com entrega ou nota pede o motivo. Copiar cria um rascunho na outra turma, sem as entregas.

### Segurança e bordas
Professor de outra turma: 403. Professor auxiliar e Secretaria não têm a tela. Coordenação lê e não grava (403 `read_only_account`). Excluir só sem nenhum registro de aluno (409 com a explicação). Cada campo inválido volta 400 com `field` e a frase em português.

## UC-TAREFAS-005 — O aluno envia a tarefa

- Estado: automatizado
- Atores: aluno
- Telas: `/aluno/atividades`, `/aluno/atividades/:id`
- APIs: `GET /api/student/assignments`, `GET /api/student/assignments/:id`, `POST /api/student/assignments/:id/submit`, `GET /api/student/assignments/:id/files/:fileId`
- Testes: `assignments-student-submit.test.js`, `assignments-student-screen.test.js`, `assignments-model.test.js`

### Dado
Uma tarefa publicada e aberta da turma do aluno.

### Quando
O aluno escolhe os arquivos (ou escreve o texto, ou cola o link) e toca em **Enviar**.

### Então — interface
O comprovante "Envio recebido." mostra a hora (relógio da escola), a versão, os arquivos e o código. Reenviar cria a versão 2 sem apagar a 1.

### Então — servidor e persistência
O arquivo é conferido pela extensão e pelo conteúdo (assinatura), pelo tamanho e pela quantidade, recebido em `data/entregas/.recebendo` e movido para `data/entregas/<tarefa>/<entrega>/` tudo ou nada; a versão grava `requestAt`, `receivedAt`, atraso, `sha256`, tamanho e tipo de cada arquivo. O atraso é medido pelo `requestAt` contra o prazo do aluno (prorrogação ou refazer).

### Segurança e bordas
Executável (`.exe`, `.bat` e afins) nunca, nem como formato do curso. Depois do encerramento, ou na regra "não aceitar atrasada", o envio é recusado com a frase da tela. Devolvida não recebe versão nova; 20 versões no máximo. Turma encerrada: 409 `class_closed`. Nunca sai caminho de arquivo nas respostas.

## UC-TAREFAS-006 — O professor corrige e devolve

- Estado: automatizado
- Atores: professor (turmas dele), administrador; a Coordenação só vê e baixa
- Telas: `/tarefas/:id` (lista da turma e painel de correção)
- APIs: `GET /api/admin/assignments/:id`, `GET /api/admin/assignments/:id/submissions/:submissionId`, `POST /api/admin/assignments/:id/grade|return-all|extension|manual-entry`, `GET /api/admin/assignments/:id/export`
- Testes: `assignments-grading.test.js`, `assignments-correction-screen.test.js`, `TarefaDetalhePage.test.jsx`, `CorrecaoPanel.test.jsx`

### Quando
O professor abre a entrega, digita a nota de 0 a 10 e o comentário e toca em **Salvar** ou **Devolver ao aluno**; ou pede para refazer, prorroga o prazo, registra a entrega em mãos, devolve todas as corrigidas ou baixa o ZIP.

### Então — interface
A prévia mostra o desconto de atraso ("Atraso de 2 dias: -20%, nota final 6,4."), contando cada dia começado como um dia. **Próximo aluno** segue a fila de quando o painel abriu.

### Então — servidor e persistência
"8,5" vira 85 (de 0 a 100). Salvar não aparece para o aluno; devolver publica com o desconto e avisa no sino. Refazer grava o comentário e o prazo do aluno e reabre o envio só para ele.

### Segurança e bordas
Ninguém ganha nota sem entrega: sem versão nem entrega em mãos, só o zero explícito (409 `no_delivery` para outra nota). Mudar a nota já devolvida pede o motivo. Devolver todas pula a entrega com versão nova esperando correção.

## UC-TAREFAS-007 — Os arquivos das entregas no computador do professor

- Estado: automatizado
- Atores: professor, administrador
- Telas: correção (`/tarefas/:id`), **Sistema** (Armazenamento e limites das entregas)
- APIs: `GET /api/admin/assignments/:id/files/:fileId`, `POST /api/admin/settings` (`entregas`)
- Testes: `assignments-model.test.js`, `assignments-grading.test.js`, `assignments-settings-route.test.js`, `assignments-backup-mirror.test.js`

### Resultado esperado
O arquivo é baixado sempre como anexo, com o nome acentuado, `nosniff` e CSP `sandbox`; só imagem e PDF abrem na própria página (`inline=1`); HTML nunca sai como `text/html`. `data/entregas` não entra no ZIP do backup: o backup de todo dia copia os arquivos para o destino externo (UC-ARMAZENAMENTO-002). Os limites de `settings.entregas` (tamanho por arquivo e por envio, espaço livre mínimo) valem para todos; sem espaço no disco, o envio é recusado com a frase para o aluno avisar o professor. Arquivo de entrega na lixeira é só do administrador.

## UC-TAREFAS-008 — Atividades no celular do aluno

- Estado: automatizado
- Atores: aluno
- Telas: `/aluno/atividades`, `/aluno/atividades/:id`, Início (Atividades a fazer)
- Testes: `assignments-flow.spec.js` (Playwright, 375 x 812 com toque), `AtividadesPage.test.jsx`, `AtividadeDetalhePage.test.jsx`

### Resultado esperado
A lista separa **A fazer**, **Enviadas**, **Devolvidas** e **Encerradas sem envio**, com o prazo e o selo escrito. No celular, o aluno escolhe um PDF e tira a foto, envia com a barra de progresso e vê o comprovante com o foco nele; depois da devolução vê a nota e o comentário, e a nota aparece em Minhas notas. Sem rolagem para o lado e sem violação WCAG AA nas telas.

## UC-TAREFAS-009 — Relatório "Entregas pendentes"

- Estado: automatizado
- Atores: administrador, professor (turmas dele), Coordenação (só lê); a Secretaria e o Professor auxiliar não tiram
- Telas: `/relatorios?r=entregas-pendentes`, botão **Entregas pendentes** em `/tarefas`
- APIs: `GET /api/admin/reports/entregas-pendentes?courseId&studentClass&groupId&studentId|studentEmail&format`
- Testes: `assignments-report.test.js`, `assignments-model.test.js`, `reports.test.js`, `admin-rbac-catalog.test.js`, `reportView.test.js`, `TarefasPage.test.jsx`

### Dado
Tarefas publicadas na turma, com alunos que entregaram, alunos sem envio (alguns com a nota zero devolvida ou só salva), um aluno com prazo prorrogado, um com pedido de refazer, um aluno que mudou de turma e um com o cadastro encerrado que têm registro na tarefa, e uma turma encerrada.

### Quando
O professor toca em **Entregas pendentes** na lista de Tarefas (ou abre o relatório em Relatórios) e escolhe, se quiser, o grupo ou o aluno.

### Então — interface
Uma linha por aluno e tarefa que ele ainda deve: turma, aluno, matrícula, tarefa, situação (**A fazer (no prazo)**, **Atrasada**, **Refazer**, **Encerrada sem envio**, **Turma encerrada** ou **Não entregou (nota zero)**), prazo do aluno, dias de atraso e prazo individual (Sim/Não). Tarefa por tarefa, a de prazo mais antigo primeiro. No celular, o cartão mostra o aluno e, à vista, a tarefa, a situação, o prazo e os dias de atraso. O resumo traz **Tarefas abertas**, **Entregas pendentes**, **Alunos com pendência**, **Fora do prazo** e **Esperando correção**.

### Então — servidor e persistência
Nada é recalculado (contrato C4 do P1): a classificação é a das contagens da tela da tarefa (`assignmentRosterStatus`, a mesma de `assignmentStatusSummary`), e as linhas de uma tarefa são os **Sem envio** mais os **Refazer** dos alunos ativos da turma; o prazo é o efetivo do aluno (`effectiveWindow`); a situação é a que o aluno vê na lista dele (`studentSituation` com `situationForClass`; a tarefa que já tinha fechado o envio continua **Encerrada sem envio** na turma encerrada), com duas marcas: a nota zero devolvida sem entrega vira **Não entregou (nota zero)** (o aluno vê **Devolvida**) e a nota zero só salva leva **· nota zero ainda não devolvida** depois da situação do aluno (ele ainda vê **Atrasada** e pode enviar); os dias de atraso contam por dia começado, como o desconto (`lateDaysStarted`). Só tarefas publicadas e já abertas; rascunho e arquivada ficam fora, e a que ainda não abriu é contada num aviso. Só alunos ativos da turma: quem mudou de turma ou teve o cadastro encerrado e tem registro na tarefa continua na lista da tarefa e, sem filtro de grupo nem de aluno, as pendências deles são contadas num aviso, para as linhas mais o aviso baterem com a tela; **Esperando correção** é a soma do **Para corrigir** da tela de cada tarefa. Baixar e imprimir gravam `report_exported`/`report_printed` sem nome nem e-mail.

### Segurança e bordas
Permissão própria `page.assignments`, além de `reports.view`: a Secretaria (sem Tarefas) recebe 403 `report_forbidden` e não vê o relatório no catálogo; o Professor auxiliar não tem `reports.view` nem Tarefas e é barrado antes, pela guarda do painel (403 "Sua conta não possui permissão para esta operação.", sem código). Professor de outra turma: 403; sem turma, só as dele. Sem tarefa aberta: "Nenhuma tarefa publicada e aberta nas turmas escolhidas."; tudo entregue: "Nenhuma entrega pendente: os alunos entregaram todas as tarefas abertas.".

## UC-TAREFAS-010 — Tarefas do modo de demonstração

- Estado: automatizado
- Atores: quem entra pelo acesso rápido do modo de demonstração
- APIs: `POST /api/test/seed` (só com `TEST_MODE=1`)
- Testes: `assignments-seed.test.js`, `testmode-seed-dates.test.js`, `reports.test.js`

### Resultado esperado
As duas entregas que eram eventos soltos do calendário viram tarefas publicadas na turma 1DES ("Entrega do projeto integrador — etapa 1", em 8 dias às 23:00, e "Entrega da atividade de redes", em 20 dias às 18:00), mais "Questionário de cabeamento estruturado", com o prazo vencido há 3 dias. Há entregas de exemplo em cada situação (para corrigir com PDF e foto de verdade em `data/entregas`, corrigida sem devolver, devolvida com nota 9,0 para a Alice, atrasada, refazer e entregue em mãos) e o resto da turma sem envio: a lista do aluno, a correção, o "Precisa de você", o quadro de notas, o calendário e o relatório "Entregas pendentes" abrem com conteúdo. O seed roda a cada acesso rápido: cria só o que falta (ids fixos) e não desfaz a correção nem o arquivamento feitos pela tela. As datas do seed (chamada dos últimos dias de aula, eventos do calendário e prazos das tarefas) contam de hoje no relógio da escola, também com o servidor em outro fuso (na nuvem, UTC: das 21h à meia-noite de Brasília, a chamada de hoje continua por fazer).
