# Relatórios

Motor de relatórios no servidor (fase 3, B13 / P4-S9; FUN-12 e FUN-06). A tela da central de relatórios chega na B14; até lá, os relatórios são tirados pela API (`GET /api/admin/reports` e `GET /api/admin/reports/:id`).

## UC-RELATORIO-001 — Tirar um relatório da turma na tela, em CSV, em Excel ou para imprimir

**Ator:** quem tem a permissão de relatórios (`reports.view`): administrador, Secretaria, Coordenação e professor. O Professor auxiliar não tem.

**Pré-condições:** o curso (e, quando o relatório pede, a turma) está no escopo da conta.

**Fluxo principal:**

1. O instrutor abre o catálogo e vê só os relatórios que pode tirar, com os filtros de cada um (os obrigatórios marcados) e os formatos.
2. Escolhe o relatório e os filtros: curso, turma, grupo, aluno, período (o padrão é o mês de hoje), dias sem acesso (padrão 7), disciplina e situação (só ativos, o padrão, ou todos).
3. O sistema mostra a primeira página (100 linhas; até 500) com os filtros aplicados em português, o resumo e os avisos.
4. Para baixar, escolhe CSV ou Excel; para imprimir, pede a versão de impressão, que vem com todas as linhas, a escola do curso e o fuso.

**Relatórios:** lista de alunos (com a coluna de assinatura), frequência por disciplina e período, abaixo da frequência mínima, notas da turma, progresso da turma, sem acesso há N dias e liberações de material.

**Fluxos alternativos:**

- Sem o curso (ou sem a turma, quando é obrigatória): "Escolha o curso." / "Escolha a turma.", sem rodar o relatório.
- Período ao contrário, data que não existe ou período com mais de 400 dias: o sistema recusa e diz qual campo corrigir.
- Turma, grupo ou aluno fora do escopo: 403; o professor só tira relatório das turmas dele e a Secretaria só das escolas dela.
- Mais de 5.000 linhas para baixar ou imprimir: o sistema recusa com o total e pede para filtrar por período ou turma. Na tela, a paginação continua.
- Relatório com permissão própria que a conta não tem: não aparece no catálogo e dá 403.

**Resultado esperado:** o CSV (`;`, BOM, nota com uma casa e vírgula, data DD/MM/AAAA) e o Excel têm o mesmo cabeçalho da tela; o aluno sem e-mail aparece como "sem e-mail"; as notas da turma são exatamente as do Quadro de notas e da planilha de Resultados (FUN-06).

## UC-RELATORIO-002 — Frequência por disciplina e alunos abaixo da frequência

**Ator:** o mesmo do UC-RELATORIO-001.

**Fluxo principal:**

1. O instrutor tira **Frequência por disciplina e período** com o curso, a turma (ou todas as do curso que pode ver), o período e, se quiser, a disciplina ou o aluno.
2. O sistema mostra uma linha por aluno e disciplina com aulas, presenças, faltas e frequência no período.
3. Em **Alunos abaixo da frequência mínima**, o sistema lista quem está abaixo do mínimo no geral ou em alguma disciplina, do menor para o maior.

**Resultado esperado:** a frequência é a mesma do boletim do aluno (o mesmo cálculo; a falta justificada abonada fica fora das aulas e das faltas, e o relatório avisa quantas faltas abonadas ficaram de fora, somando os alunos, só quando há alguma no período). O mínimo é a frequência mínima dos critérios de avaliação do curso; sem critérios, o limiar de risco da turma.

## UC-RELATORIO-003 — Ver quando o material foi liberado

**Ator:** quem libera material em **Materiais** e quem tira o relatório **Liberações de material**.

**Fluxo principal:**

1. O professor liga ou desliga a apostila ou o gabarito de uma unidade para a turma ou para um aluno.
2. Quando o que a turma (ou o aluno) vê muda, a Auditoria ganha "Material liberado" ou "Material escondido", com o item, para quem e quem fez. Repetir o mesmo estado não grava nada.
3. O instrutor tira **Liberações de material** com o curso, a turma e o período.

**Resultado esperado:** o relatório mostra cada liberação e cada bloqueio no período (as liberações do agendamento aparecem como "Agendamento") e, sem data nem autor, o que está liberado hoje e não tem histórico: "Liberado antes do histórico" (ou "Liberado (padrão do curso)" quando a turma nunca mexeu naquele item). O IClass não inventa data para o que foi liberado antes desta atualização. Numa turma criada depois da atualização não existe "antes": as apostilas que ela recebeu liberadas ao ser criada aparecem como "Liberado ao criar a turma (padrão do curso)" (ou "Liberado na turma de origem (curso duplicado)" quando ela veio do Duplicar curso), e o aviso diz a data em que a turma nasceu. A prova online fica de fora: ela tem o registro da aplicação.

## UC-RELATORIO-005 — Baixar e imprimir relatório fica na Auditoria

**Ator:** quem baixa ou imprime um relatório.

**Fluxo principal:**

1. O instrutor baixa um relatório (CSV ou Excel) ou pede a versão de impressão.
2. O sistema grava na Auditoria (categoria Documentos) "Relatório exportado" ou "Relatório impresso", com o relatório, o formato, os filtros e o número de linhas.

**Fluxos alternativos:**

- Só ver o relatório na tela não grava nada.
- Se a gravação da Auditoria falhar, o arquivo (ou a versão para imprimir) não é entregue, a entrada não fica pela metade e o instrutor vê o erro para tentar de novo.

**Resultado esperado:** a entrada da Auditoria não leva as linhas do relatório nem o e-mail do aluno nos detalhes (o filtro de aluno vai pelo id). Um nome de aluno que começa com `=`, `+`, `-` ou `@` sai neutralizado no CSV, para a planilha não executar fórmula.
