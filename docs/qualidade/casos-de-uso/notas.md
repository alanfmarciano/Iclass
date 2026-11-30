# Casos de uso — Notas e critérios de avaliação

Critérios de avaliação por curso, plano de avaliação da turma, quadro de notas, boletim e a regra de nota única (fase 3, P2: B2, B6, B9 e B10). O servidor calcula média, etapa, situação e menção (`backend/utils/gradingRules.js` e `backend/utils/gradebook.js`); as telas só mostram o que vem dele (`web/src/lib/grades.js`, contrato C1 do P2).

## UC-NOTAS-005 — Calcular a média pelos critérios do curso

- Estado: automatizado
- Atores: servidor (motor de critérios)
- Telas: `/resultados` (Quadro de notas), boletim, ficha do aluno, Dashboard, Início do portal
- APIs: `GET /api/admin/gradebook`, `GET /api/admin/student/report`, `POST /api/admin/grading/preview`, `GET/POST /api/admin/grading/plan`
- Testes: `grading-rules.test.js`, `grading-routes.test.js`, `notas-sem-criterios-igual.test.js`

### Dado
Um curso com os critérios de avaliação ligados: média mínima 6,0, frequência mínima 75%, duas etapas com peso, recuperação da etapa "substitui se maior" e menções. A turma tem o plano de avaliação (etapa e peso de cada prova e de cada avaliação manual).

### Quando
O professor publica notas, faz a chamada e abre o Quadro de notas, o boletim ou a ficha do aluno.

### Então — servidor e persistência
- A média de cada etapa é a média ponderada das avaliações dela; a final é a média ponderada das etapas, arredondada só no fim. Cada avaliação conta uma vez por etapa (reaplicação em média; segunda chamada só sem a regular). Avaliação sem etapa fica fora da média, com aviso quando há mais de uma etapa.
- A recuperação (nenhuma, substitui se maior, média ou até a mínima) só vale abaixo da média como aparece e nunca baixa a nota.
- A situação é uma de: sem notas, cursando, em recuperação, reprovado por falta, reprovado por nota, aprovado. A menção sai da faixa da nota como aparece (9,0 e 8,99 são faixas diferentes). O aluno vê as faltas que ainda pode ter.
- Situação por disciplina: a disciplina sem chamada própria usa a frequência da turma; a falta de uma disciplina vem antes da recuperação de outra.
- A prévia (`grading/preview`) mostra quem muda de média e de situação sem gravar nada.

### Segurança e bordas
- Sem critérios (ou com eles desligados), quadro, boletim, CSV, XLSX, ficha, Dashboard e portal ficam iguais aos de antes da fase 3 (saída gravada em `fixtures/igualdade-notas-b6.json`; D1 do P2).
- Turma encerrada usa a situação final: recuperação não lançada vira reprovado por nota, com aviso. Avaliação esperando correção mostra "Aguardando correção" sem situação final.
- O motor é puro (não muda a entrada). O provedor de itens que falha não derruba o quadro.

## UC-NOTAS-006 — Ligar critérios e criar avaliação manual da turma

- Estado: automatizado
- Atores: administrador e quem tem `course.manage` (grava os critérios); professor (lê os critérios, cria avaliação manual e lança nota); Coordenação (só consulta)
- Telas: `/turmas` (Critérios de avaliação), `/resultados` (Plano de avaliação, Nova avaliação da turma, Lançar nota), portal do aluno (Minhas notas)
- APIs: `GET/POST /api/admin/grading/criteria`, `POST /api/admin/grading/manual-items/create|update|archive|restore`, `POST /api/admin/submissions/create`, `GET /api/student/grades-summary`
- Testes: `grading-routes.test.js`

### Dado
Um curso com notas publicadas e uma turma com professor.

### Quando
O administrador liga os critérios do curso; o professor cria "Seminário" como avaliação da turma e lança as notas.

### Então
- Os critérios são conferidos no servidor (limites, vírgula aceita, etapas em sequência, menção repetida recusada); com nota publicada no curso, mudar os critérios pede motivo. Desligar guarda o resto da configuração. A mudança fica na Auditoria (`grading_criteria_updated`).
- A avaliação manual ganha id `man_*` (trabalho, prática, seminário, participação), com módulo e etapa conferidos e auditoria `manual_assessment_*`. A nota entra pelo mesmo lançamento manual (só a nota; acertos e cartão recusados).
- A nota aparece no quadro e, só depois de publicada, no boletim e em Minhas notas do aluno (só o publicado; "Cursando" com etapa sem nota publicada).

### Segurança e bordas
`man_*` de outra turma é recusado; avaliação arquivada não recebe nota. Arquivar com nota publicada pede motivo, guarda a nota e a tira da média com aviso; reativar a devolve. O resumo do aluno só sai para o aluno da turma.

## UC-NOTAS-007 — Baixar o quadro de notas em Excel e imprimir

- Estado: automatizado
- Atores: professor, administrador; imprimir pelo relatório "Notas da turma" para quem tem Relatórios
- Tela: `/resultados` (Quadro de notas: Baixar Excel, Imprimir quadro)
- APIs: `GET /api/admin/gradebook?format=xlsx`, `GET /api/admin/reports/notas-turma?imprimir=1`
- Testes: `grades-gradebook.test.js`, `tabular-file.test.js`, `GradebookPanel.test.jsx`

O Excel tem as mesmas células do CSV: nota e média como número com uma casa, matrícula como texto (o zero da frente fica), nome que começa com "=" como texto, nunca fórmula. O escopo é o mesmo do professor. "Imprimir quadro" sai com a folha deitada e fica na Auditoria (`report_printed`). O leitor de planilhas (`utils/tabularFile.js`) aceita CSV com `;`, `,` ou tabulação, BOM, Windows-1252 e UTF-16, e XLSX do Excel, do openpyxl e do LibreOffice, com limites contra ZIP-bomba e XML malformado.

## UC-NOTAS-008 — Critérios, plano, quadro, boletim e Minhas notas nas telas

- Estado: automatizado
- Atores: administrador, professor, aluno; Coordenação só consulta
- Telas: `/turmas` (Critérios de avaliação), `/resultados` (Plano de avaliação, Quadro de notas, Lançar nota), ficha do aluno (Boletim), portal do aluno (Provas, Minhas notas)
- APIs: `GET/POST /api/admin/grading/criteria`, `POST /api/admin/grading/preview`, `GET/POST /api/admin/grading/plan`, `GET /api/admin/gradebook`, `GET /api/admin/student/report`, `GET /api/student/grades-summary`
- Testes: `GradingCriteriaDialog.test.jsx`, `GradingPlanPanel.test.jsx`, `GradebookPanel.test.jsx`, `ResultadosPage.test.jsx`, `boletimPrint.test.js`, `ProvasPage.test.jsx`, `grades.test.js`, `regra-de-nota-unica.test.js`, `test/e2e/grading-flow.spec.js`

### Quando
O administrador abre **Critérios de avaliação** no curso, liga **Usar critérios de avaliação neste curso**, preenche a média e a frequência mínimas (com vírgula), as etapas com peso, a recuperação e as menções e clica em **Salvar critérios** (o primeiro clique mostra a prévia de quem muda; o segundo grava). O professor abre **Plano de avaliação** em Resultados, escolhe etapa e peso de cada avaliação e lança as notas.

### Então — interface
- O Quadro de notas agrupa por etapa, com a média da etapa, a média final, a frequência, a situação e a menção do servidor; no celular (abaixo de 768 px) vira lista.
- Resultados mostra a média mínima do critério e a **Média geral** e a **Aprovação** do resumo do quadro; nenhuma conta de média é feita no navegador.
- O boletim sai pelo documento impresso único (cabeçalho, rodapé e fuso da escola do curso), com etapas, média final, situação, menção, situação por disciplina, carga horária, aulas previstas e período letivo.
- Minhas notas do aluno mostra média final, situação, menção, notas por etapa, média mínima e faltas que ainda pode ter, com as avaliações publicadas em acordeão por etapa.

### Segurança e bordas
Sem `course.manage` os critérios abrem só para ler; com os critérios desligados ou sem `podeAlterar`, o plano é só consulta. Recusa do servidor aparece no campo apontado. O fluxo inteiro funciona a 375 px sem rolagem lateral.

## UC-TENTATIVA-003 — Uma regra só para a nota da prova

- Estado: automatizado
- Atores: servidor; telas de Resultados, Provas, Monitor e Provas do aluno
- Telas: `/resultados`, `/provas`, `/aluno/provas`, `/monitor`
- APIs: `GET /api/admin/gradebook`, `GET /api/admin/submissions`, `GET /api/student/grades-summary`
- Testes: `submission-attempts.test.js`, `parser.test.js`, `regra-de-nota-unica.test.js`, `exam-monitor-attempts.test.js`, `student-analytics.test.js`, `grades-gradebook.test.js`, `grades.test.js`, `ResultadosPage.test.jsx`, `DashboardPage.test.jsx`, `boletimPrint.test.js`, `AlunoDetailPage.test.jsx`, `ProvasPage.test.jsx`

A nota que vale de cada aluno sai de uma tabela única (`calculateAttemptResult` e `consolidateSubmissions`): maior, última, média ou escolhida; tentativa arquivada, nota vazia, só espaços, texto ou fora de 0 a 100 não contam; empate vence a mais recente; a escolhida sem marca cai na mais recente. A faixa da nota e a aprovação vêm só de `gradeBand` e `isPassingGrade` (o servidor em `gradebook.js`, a tela em `lib/grades.js`, com a mesma resposta), na nota como aparece e com a média mínima do critério (padrão 6,0). Resultados usa só a `consolidatedScore` do servidor. Um teste de guarda recusa faixa fixa (6, 7, 9, 40 a 90, 85) em telas e rotas e cópia de `getCorrectAnswer`.
