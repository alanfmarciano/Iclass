# Presença e frequência

## UC-PRESENCA-001 — Configurar disciplinas e grade horária

**Ator:** administrador.

**Pré-condições:** curso e turma ativos.

**Fluxo principal:**

1. O administrador acessa **Cursos e turmas**.
2. Cadastra as disciplinas disponíveis no curso.
3. Edita a turma, define tolerância, limiar de risco e aulas de cada dia.
4. O sistema valida horários, disciplinas e ordens antes de persistir a grade.

**Resultado esperado:** a grade fica disponível para a chamada e para o cálculo de frequência.

## UC-PRESENCA-002 — Fazer chamada por aula

**Ator:** administrador ou professor autorizado para a turma.

**Pré-condições:** turma com grade no dia selecionado e alunos matriculados.

**Fluxo principal:**

1. O instrutor abre **Chamada** e escolhe a data.
2. Marca cada aula como presente, falta ou justificada.
3. Quando necessário, registra justificativa e indica se a falta é abonada.
4. Salva a chamada.
5. O sistema prioriza a chamada do professor sobre a presença automática e recalcula a frequência geral e por disciplina.

**Resultado esperado:** a chamada é restaurada ao reabrir a data e faltas abonadas não reduzem a frequência.

## UC-DIARIO-001 — Registrar o conteúdo das aulas na Chamada

**Ator:** quem faz a chamada da turma (professor, Professor auxiliar, Secretaria ou administrador); a Coordenação só consulta.

**Pré-condições:** turma aberta (não encerrada) com grade no dia escolhido.

**Fluxo principal:**

1. O instrutor abre **Chamada**, escolhe a data e desce até **Conteúdo das aulas**.
2. Em cada cartão (Aula 1 · 07:30 · Redes), escreve o **Conteúdo ministrado** e, se quiser, a **Atividade**.
3. O sistema salva sozinho 2 s depois da última tecla ("Salvo às 10:42"), só as aulas que mudaram, com a versão que a tela leu.
4. Se outra aba ou outra pessoa gravou antes, o sistema não sobrescreve: a tela mostra o aviso e deixa escolher entre **Ver a versão salva** e **Gravar o meu texto por cima**.
5. Se o instrutor troca de data ou sai da Chamada com texto por salvar (mesmo com uma gravação ainda em andamento), o texto é gravado logo depois; se a gravação falhar, ele fica guardado na aba e volta para os campos, com um aviso, quando o dia é aberto de novo, e o bloco dos outros dias lista os dias sem salvar com **Tentar salvar agora**. Fechar ou recarregar a aba com texto por salvar (o do dia aberto, o guardado de outro dia ou uma gravação em curso, também depois de sair da Chamada) faz o navegador perguntar antes. O texto guardado é da conta que o escreveu: outra conta que entra na mesma aba depois do **Sair** não vê o aviso, não grava esse texto (nem pelo botão nem sozinho na saída da página) e o navegador não pergunta por ele; a mesma conta, entrando de novo, encontra o texto. O texto que não pode mais ser salvo (400, como o dia que virou feriado, ou 403) mostra o motivo, não vai sozinho de novo e pode ser descartado (com confirmação) no aviso dos outros dias ou no próprio dia, onde a aula que não está entre as aulas do dia aparece à parte, só para ler e copiar. A turma encerrada (409 `class_closed`) com texto por salvar é recusa do mesmo tipo: o texto fica guardado com o motivo e **Descartar**, e no dia (campos travados) aparece à parte; reaberta a turma, o texto volta para os campos. O 403 da troca de senha obrigatória (`passwordChangeRequired`) não é recusa definitiva e mantém **Tentar salvar agora**.

**Fluxo alternativo (dia sem aula):** num feriado ou fora do período letivo, o bloco só aparece depois de **Fazer a chamada mesmo assim** (reposição); sem a reposição, o servidor recusa o conteúdo ("Não há aula neste dia no calendário da turma..."). O conteúdo gravado antes de o dia virar feriado (ou antes de a grade mudar) aparece abaixo do aviso de dia sem aula, marcado "fora da grade deste dia", e continua alterável. Na reposição, o conteúdo grava mesmo antes de a chamada ser concluída e, sozinho, já conta como aula dada no diário do mês (D5: aula dada = chamada ou conteúdo).

**Fluxo alternativo (turma sem alunos):** a turma nova, ainda sem matrículas, mostra "Turma sem alunos" e, abaixo, o bloco **Conteúdo das aulas** do dia, que grava como sempre.

**Resultado esperado:** o diário do dia volta igual ao reabrir a data; a primeira gravação fica na Auditoria como "Diário da aula registrado" e a mudança feita por outra pessoa, ou mais de 24 h depois, como "Diário da aula alterado", com o antes e o depois. O diário nunca é apagado pela tela.

## UC-DIARIO-002 — Imprimir o diário de classe do mês

**Ator:** quem faz ou consulta a chamada da turma (professor, Professor auxiliar, Secretaria, Coordenação ou administrador).

**Fluxo principal:**

1. Na **Chamada**, o instrutor toca em **Diário do mês**.
2. Escolhe o mês (o padrão é o da data da chamada) e a disciplina (todas, cada uma nas suas folhas, ou uma só) e toca em **Abrir para imprimir**.
3. O sistema abre a caixa de impressão do navegador com o diário; para guardar, o instrutor escolhe "Salvar como PDF".

**Resultado esperado:** cada disciplina começa numa folha A4 deitada, com o cabeçalho da escola, a turma, o professor e o mês; as aulas previstas no mês (pelo calendário letivo, sem os feriados) e as aulas dadas (com chamada ou com conteúdo no diário); a grade dos alunos com P, F, J (justificada que conta como falta) ou A (justificada e abonada, que não conta) em cada aula, as faltas e a frequência do mês; o conteúdo de cada aula; e as linhas de assinatura do professor e da coordenação. Turma grande, muitas aulas ou conteúdo longo (inclusive em MAIÚSCULAS, ou uma aula com o conteúdo maior que uma folha, que sai em pedaços) continuam na folha seguinte ("continuação"), e cada folha cabe numa página, com o cabeçalho da escola e a numeração dos alunos seguindo, também quando os dados da escola são longos (com a escala da impressão em 100%, o padrão). Mês inexistente (como 2026-13 ou o ano 0000) é recusado. O dia que só tem a presença automática do acesso não conta como aula dada e aparece num aviso, para o professor fazer a chamada. Se o navegador bloquear a janela, o diálogo avisa para liberar os pop-ups.

## UC-DIARIO-003 — Exportar a presença por período e curso

**Ator:** quem faz ou consulta a chamada da turma.

**Fluxo principal:**

1. Na **Chamada**, o instrutor toca em **Exportar CSV**.
2. Escolhe o período (o padrão é o mês da data da chamada) e toca em **Baixar CSV**.

**Resultado esperado:** a planilha traz só as datas do período e só a turma daquele curso (a turma com o mesmo nome em outro curso fica de fora). O botão aparece também em dia sem aula; data que não existe é recusada, sem baixar o histórico inteiro.

## UC-DIARIO-004 — O diário no backup

**Resultado esperado:** o diário de classe entra no backup e volta ao restaurar; restaurar um backup de antes desta função (como o dos dados do 281029f, a versão do Alan) mantém o diário atual, pela tela Sistema e pela backup-cli (o "restaurar" do launcher).

## UC-PRESENCA-005 — Feriados, recessos e dias sem aula

- Estado: automatizado
- Atores: administrador e `classes.manage` (dias da instituição e da escola); professor (dias da turma dele); Coordenação (só consulta); aluno (vê)
- Telas: `/calendario` (Dia não letivo, Feriados nacionais de <ano>, Baixar agenda (.ics)), `/chamada`, `/` (Dashboard), `/aluno/calendario`, Início do portal
- APIs: `GET /api/admin/calendar/non-school-days`, `POST /api/admin/calendar/non-school-days/create|update|delete`, `GET/POST /api/admin/calendar/non-school-days/national-holidays`, `GET /api/admin/calendar/ics`, `GET /api/student/calendar.ics`
- Testes: `academic-calendar.test.js`, `CalendarioPage.test.jsx` (painel e aluno), `ChamadaPage.test.jsx`, `MonthCalendar.test.jsx`, `InicioPage.test.jsx`, `helpDocs.test.js`, `attendance-flow.spec.js`

### Dado
Uma turma com grade de segunda a sexta.

### Quando
O administrador cadastra em **Dia não letivo** um feriado, um ponto facultativo ou um recesso de vários dias (com **Até** e **Para quem vale**: instituição, escola, curso ou turma), ou marca as caixas de **Feriados nacionais de 2027**.

### Então
- `utils/academicCalendar.js` é o único que responde "há aula nesta turma nesta data?" (`lessonsForDate`, `isNonSchoolDay`, `dayStatus`, `termForClass`).
- A Chamada diz "Não há aula neste dia: <nome>" e oferece "Fazer a chamada mesmo assim" quando o dia da semana tem grade; a chamada do professor no feriado continua contando.
- A presença automática do login num dia não letivo sai da frequência sem ser apagada (`naoLetivoId`), e o login no feriado não cria presença.
- Os feriados nacionais vêm da Páscoa (Carnaval e Corpus Christi como ponto facultativo; Consciência Negra desde 2024) e entram uma vez só.
- O calendário do painel e o do aluno mostram "Sem aula"; o Início do aluno diz "Hoje não tem aula". "Baixar agenda (.ics)" gera eventos de dia inteiro (fim exclusivo) com o mesmo UID no painel e no aluno.

### Segurança e bordas
Repetido dá 409; o erro de campo vem com `field`. A instituição só o administrador ou `classes.manage`; o professor só a turma dele; a Coordenação vê e baixa sem cadastrar. O dia de uma turma passa pelo portão da turma encerrada. Cada mudança fica na Auditoria (`non_school_day_*`, `national_holidays_added`).

## UC-DASH-005 — Dashboard em dia sem aula

- Estado: automatizado
- Atores: administrador, professor
- Tela: `/` (Dashboard)
- APIs: `GET /api/admin/dashboard/now`, `GET /api/admin/dashboard/queue`
- Testes: `dashboard-aggregates.test.js`, `DashboardPage.test.jsx`

Num dia não letivo da turma, a fila "Precisa de você" não cobra a chamada, a faixa "Agora" diz "Hoje não tem aula: <nome> (<tipo>)" (ou que a turma está fora do período letivo) com a próxima aula, e a próxima aula pula o feriado e o recesso. "Próximos 7 dias" mostra o recesso que já começou. Feriado de outra turma não muda nada.
