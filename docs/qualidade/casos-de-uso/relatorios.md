# Relatórios

Motor de relatórios no servidor (fase 3, B13 / P4-S9; FUN-12 e FUN-06) e a tela **Relatórios** do painel (`/relatorios`, B14 / P4-S10), com os boletins da turma em lote e o Quadro de notas para imprimir e em Excel.

## UC-RELATORIO-001 — Tirar um relatório da turma na tela, em CSV, em Excel ou para imprimir

**Ator:** quem tem a permissão de relatórios (`reports.view`): administrador, Secretaria, Coordenação e professor. O Professor auxiliar não tem.

**Pré-condições:** o curso (e, quando o relatório pede, a turma) está no escopo da conta.

**Fluxo principal:**

1. O instrutor abre **Relatórios** no menu (dentro da turma, em Gestão; sem turma escolhida, em Gestão acadêmica) e vê, em cartões, só os relatórios que pode tirar, com uma frase e os formatos de cada um.
2. Toca num relatório e escolhe os filtros que ele aceita: curso, turma, grupo, aluno, período (com os atalhos "Este mês", as etapas do período letivo da turma, o período letivo e "Ano"; sem datas, o mês de hoje), dias sem acesso (padrão 7), disciplina e situação (só ativos, o padrão, ou todos). As opções vêm do escopo da conta; com o curso e a turma do painel já escolhidos, o relatório abre direto na tabela.
3. Em **Ver relatório**, o sistema mostra a primeira página (100 linhas) com os filtros aplicados em português, o resumo e os avisos; **Anterior** e **Próxima** andam pelas páginas, sempre com os filtros da tabela que está na tela (mudar um filtro sem tocar em "Ver relatório" não muda a paginação). No celular, os filtros ficam no acordeão "Filtros (N)", cada linha vira um cartão (o aluno como título, até 4 dados e "Ver tudo") e os botões ficam no menu "Baixar".
4. **Baixar CSV**, **Baixar Excel (XLSX)** e **Imprimir / PDF** usam os filtros da tabela que está na tela (se o instrutor mudou um filtro sem tocar em "Ver relatório", a tela avisa). A impressão sai pelo documento da escola do curso, com os filtros, o resumo, os avisos e todas as linhas, em folha deitada quando há muitas colunas ou a coluna de assinatura. A tabela sempre cabe na folha: cada coluna com a largura do conteúdo (nome e e-mail não quebram letra por letra), letra menor quando precisa e, se ainda não couber (o quadro de notas com muitas avaliações), em partes, uma depois da outra, com a coluna do aluno repetida em cada uma; nenhuma coluna fica de fora.
5. O administrador também vê o cartão **Registros administrativos**: escolhe o curso, a turma e o período e toca em **Abrir na Auditoria**, que abre com esses filtros. O professor, a Secretaria e a Coordenação não veem esse cartão.

**Relatórios:** lista de alunos (com a coluna de assinatura), frequência por disciplina e período, abaixo da frequência mínima, notas da turma, progresso da turma, sem acesso há N dias e liberações de material.

**Fluxos alternativos:**

- Sem o curso (ou sem a turma, quando é obrigatória): "Escolha o curso." / "Escolha a turma.", sem rodar o relatório.
- Período ao contrário, data que não existe ou período com mais de 400 dias: o sistema recusa e diz qual campo corrigir.
- Turma, grupo ou aluno fora do escopo: 403; o professor só tira relatório das turmas dele e a Secretaria só das escolas dela.
- Mais de 5.000 linhas para baixar ou imprimir: o sistema recusa com o total e pede para filtrar por período ou turma. Na tela, a paginação continua.
- Relatório com permissão própria que a conta não tem: não aparece no catálogo e dá 403.

- Filtro obrigatório vazio: a tela diz no campo ("Escolha o curso.", "Escolha a turma.") sem chamar o servidor; a recusa do servidor com campo (período de mais de 400 dias, data que não existe) aparece no campo certo, e a sem campo (mais de 5.000 linhas) aparece embaixo dos filtros.
- Nenhuma linha com os filtros: "Nenhuma linha com estes filtros", com o próximo passo. Conta sem nenhum relatório: a tela diz para pedir a permissão Relatórios.

**Resultado esperado:** o CSV (`;`, BOM, nota com uma casa e vírgula, data DD/MM/AAAA) e o Excel têm o mesmo cabeçalho da tela; o último acesso de "Sem acesso há N dias" e do "Progresso da turma" é o mesmo do Dashboard (o mais recente entre o login, a abertura de uma apostila e o uso do portal com a sessão aberta), e o "sem acesso há 14 dias ou mais" do Dashboard é o relatório com N = 14 (só alunos ativos, dias de calendário da escola); a sessão do portal dura no máximo a "Sessão máxima" de Sistema (8 h no padrão, até 24 h) e nasce de um login, então o uso do portal muda o último acesso em horas, nunca em dias; o uso do portal fica só na memória do servidor: depois de religar, vale o login daquela sessão até o aluno usar o portal de novo; o aluno sem e-mail aparece como "sem e-mail"; as notas da turma são exatamente as do Quadro de notas e da planilha de Resultados (FUN-06).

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

1. O professor liga ou desliga a apostila ou o gabarito de uma unidade para a turma, para um grupo ou para um aluno.
2. Quando o que a turma (ou o aluno) vê muda, a Auditoria ganha "Material liberado" ou "Material escondido", com o item, para quem e quem fez. Repetir o mesmo estado não grava nada. Quando o professor prepara uma nova aplicação de uma prova cujo gabarito estava liberado, o gabarito volta a ficar bloqueado sozinho, e isso também fica na Auditoria como "Material escondido" (motivo: nova aplicação da prova), para a turma, para cada grupo e para cada aluno que tinha liberação própria.
3. O instrutor tira **Liberações de material** com o curso, a turma e o período.

**Resultado esperado:** o relatório mostra cada liberação e cada bloqueio no período (as liberações do agendamento aparecem como "Agendamento"; a trava do gabarito na nova aplicação aparece como "Escondido (nova aplicação da prova)"; a liberação para um grupo aparece como "Grupo <nome>", não como da turma) e, sem data nem autor, o que está liberado hoje e não tem histórico: "Liberado antes do histórico" (ou "Liberado (padrão do curso)" quando a turma nunca mexeu naquele item). O IClass não inventa data para o que foi liberado antes desta atualização. Numa turma criada depois da atualização não existe "antes": as apostilas que ela recebeu liberadas ao ser criada aparecem como "Liberado ao criar a turma (padrão do curso)" (ou "Liberado na turma de origem (curso duplicado)" quando ela veio do Duplicar curso), e o aviso diz a data em que a turma nasceu. A cópia do Duplicar curso nasce com todo gabarito bloqueado (a prova do curso novo ainda não foi aplicada: sem a liberação da turma, sem a agenda do gabarito) e sem liberação por aluno ou por grupo (ela nasce sem alunos e sem grupos; só a matrícula antiga gravada com o nome da turma e sem o curso aparece também na cópia de mesmo nome, como antes), então nenhum aluno matriculado depois na cópia vê o gabarito antes da prova. A prova online fica de fora: ela tem o registro da aplicação.

## UC-RELATORIO-004 — Imprimir os boletins da turma de uma vez

**Ator:** quem tem a permissão de relatórios (`reports.view`): administrador, Secretaria, Coordenação e professor (só as turmas dele).

**Pré-condições:** o curso e a turma estão no escopo da conta.

**Fluxo principal:**

1. Em **Relatórios**, o instrutor abre **Boletins da turma** e escolhe o curso, a turma e, se quiser, o grupo e a situação (só ativos, o padrão, ou todos).
2. Toca em **Imprimir boletins**; a janela de impressão abre no toque e o sistema traz um boletim por aluno, em ordem alfabética.
3. A caixa de impressão mostra uma folha por aluno, com o cabeçalho e o rodapé da escola do curso, as notas publicadas, a situação, a frequência por disciplina e as linhas de assinatura; o instrutor imprime ou salva em PDF.

**Fluxos alternativos:**

- Turma ou grupo sem aluno: a janela fecha e a tela avisa ("Nenhum aluno neste grupo."), sem imprimir e sem registro na Auditoria.
- Mais de 200 alunos de uma vez: o sistema recusa e pede para filtrar por grupo.
- Aluno anonimizado: não ganha boletim, nem com "Todos (com os encerrados)"; o aviso diz quantos ficaram de fora. O e-mail interno nunca sai no boletim impresso.
- Turma de outro professor ou escola fora do escopo: 403. O Professor auxiliar não tem Relatórios.
- Falha ao gravar a Auditoria: nenhum boletim sai e o instrutor tenta de novo.

**Resultado esperado:** cada boletim é exatamente o de **Boletim (PDF)** da ficha do aluno (a mesma conta, `buildStudentReport`); o aluno sem e-mail aparece com "sem e-mail"; a Auditoria ganha "Relatório impresso" com os filtros e quantos boletins, sem notas nem nomes.

## UC-RELATORIO-005 — Baixar e imprimir relatório fica na Auditoria

**Ator:** quem baixa ou imprime um relatório.

**Fluxo principal:**

1. O instrutor baixa um relatório (CSV ou Excel) ou pede a versão de impressão.
2. O sistema grava na Auditoria (categoria Documentos) "Relatório exportado" ou "Relatório impresso", com o relatório, o formato, os filtros e o número de linhas.

**Fluxos alternativos:**

- Só ver o relatório na tela não grava nada.
- Se a gravação da Auditoria falhar, o arquivo (ou a versão para imprimir) não é entregue, a entrada não fica pela metade e o instrutor vê o erro para tentar de novo.

**Resultado esperado:** a entrada da Auditoria não leva as linhas do relatório nem o e-mail do aluno nos detalhes (o filtro de aluno vai pelo id). Um nome de aluno que começa com `=`, `+`, `-` ou `@` sai neutralizado no CSV, para a planilha não executar fórmula.

## UC-IMPRESSAO-001 — Documento impresso único

- Estado: automatizado
- Atores: telas do painel e do portal
- Telas: boletim, diário do mês, certificado, relatórios, carta aos responsáveis, senhas da importação, comprovante
- Testes: `printDocument.test.js`

Todo documento impresso sai de `web/src/lib/printDocument.js` (contrato C5 do P4): cabeçalho da escola (nome, razão social, CNPJ, endereço, contato e logo só com endereço seguro, de `GET /api/branding`) e rodapé "Gerado por <nome da instituição> em <data> às <hora>" em cada folha (nunca "Gerado pelo IClass" fixo; no fuso da escola quando informado), `@page` A4 retrato ou paisagem, uma folha por item com quebra de página e todo texto escapado. A janela abre no clique (`openPrintWindow`); com a janela bloqueada, a tela avisa.
