# Casos de uso — Alunos e matrículas

## UC-AUTH-001 — Autenticar aluno em ambiente isolado

- Estado: automatizado
- Tela: `/login` e `/aluno`
- Teste: `student-login.spec.js`

O aluno ativo entra somente com sua sessão, acessa o próprio curso e não compartilha autenticação com a janela administrativa. Aluno inativo ou sessão expirada devem ser recusados pelo servidor.

Novos casos de CRUD e matrícula serão adicionados após a fundação, sem incluir apostilas ou conteúdo pedagógico.

## UC-CONTA-003 — Frequência e telefone do aluno (servidor)

- Estado: automatizado
- Atores: aluno (sessão do portal); administrador (confere o boletim e a Auditoria)
- APIs: `GET /api/student/attendance?courseId=&studentClass=`, `POST /api/student/profile`, `GET /api/student/account`
- Testes: `student-self-service.test.js`, `student-preview.test.js`, `certificates.test.js`

### Dado
Uma aluna da turma 1AUT com faltas na chamada, uma falta com atestado abonado, uma justificada pelo responsável sem abono e um dia em que entrou no IClass depois do começo das aulas (presença automática, antes da chamada).

### Então
- A frequência geral e a de cada disciplina são as mesmas do boletim do painel; a falta abonada não conta, a justificada sem abono conta.
- O limite é a frequência mínima dos critérios do curso ou, sem critérios, o limite de risco da turma.
- Os dias com falta são os dos últimos 365 dias, do mais recente para o mais antigo, só com a aula, a disciplina, a situação e o tipo da justificativa.
- O dia marcado só pela hora do acesso vem como automático (conta como no boletim); quando o professor faz a chamada daquele dia, vale a chamada.
- A aluna troca o próprio telefone e o do responsável; a troca vai para a Auditoria (`student_self_updated`, ator o aluno) e para o histórico de Meus dados.

### Segurança e bordas
Outra turma dá 403. A resposta não leva a observação do professor, o texto nem o comprovante da justificativa, o IP do acesso nem quem marcou. O telefone aceita só dígitos e a pontuação de telefone com o espaço comum (de 8 a 13 dígitos; quebra de linha e tabulação são recusadas); nome, e-mail, matrícula e turma no corpo são ignorados; cadastro encerrado e prévia são recusados; o menor de idade não deixa o responsável sem contato.

## UC-CONTA-004 — Telas de Frequência e Minha conta do aluno

- Estado: automatizado
- Atores: aluno
- Telas: `/aluno` (cartão Frequência), `/aluno/frequencia`, `/aluno/conta`
- Testes: `FrequenciaPage.test.jsx`, `ContaPage.test.jsx`, `boletimAlunoPrint.test.js`, `certificatePrint.test.js`, `InicioPage.test.jsx`, `lazyPage.test.jsx`

### Dado
Uma aluna com faltas, um certificado emitido e outro cancelado pela escola.

### Então
- O cartão Frequência do Início abre a página Frequência: a geral com o mínimo, cada disciplina com "Pode faltar mais N aulas" e os dias com falta; o dia marcado só pela hora do acesso aparece com "Pelo seu acesso" e o aviso de que o dia não teve chamada do professor e ele pode corrigir.
- Em Minha conta, Telefones mostra o erro no campo e salva só o que mudou; Certificados lista os dois, com Imprimir só no emitido ("Cancelado pela escola." sem o motivo interno).
- "Imprimir meu boletim" monta o documento com as notas publicadas e a frequência que o servidor calculou, com o cabeçalho da escola e o rodapé "Gerado por ... em" na hora da escola.

### Segurança e bordas
A tela não calcula média nem frequência. Sem turma escolhida, nada é pedido ao servidor. Na prévia e com o cadastro encerrado, os telefones ficam só para ler.

## UC-IMPORT-001 — Importar a turma por planilha

- Estado: automatizado
- Tela: `/diretorio` e `/alunos` (Importar planilha)
- Teste: `student-import.test.js`, `StudentImportWizard.test.jsx`, `studentPasswordsPrint.test.js`, `AlunosPage.test.jsx`, `AlunosGlobalPage.test.jsx`

O professor ou a secretaria baixa o modelo (ou usa a planilha da secretaria, em CSV ou Excel), escolhe a turma e envia. O IClass reconhece as colunas pelo cabeçalho (RA, Email, Celular...), deixa trocar o campo de cada coluna e mostra, sem gravar, quantos alunos serão criados, quantos já estão cadastrados (só entram na turma), quantas linhas ficam de fora e o motivo de cada erro, com o número da linha. Ao importar, os alunos novos nascem Ativos, com senha temporária e troca no primeiro acesso; as senhas aparecem uma única vez, para imprimir em tiras e entregar. Fechar sem imprimir pede confirmação. Na lista da turma, a seleção em lote matricula os escolhidos em outra turma, muda a situação deles ou exporta a lista.

## UC-IMPORT-002 — Importação que não estraga o cadastro

- Estado: automatizado
- Tela: `/diretorio` e `/alunos` (Importar planilha)
- Teste: `student-import.test.js`, `StudentImportWizard.test.jsx`

A importação confirma exatamente o arquivo, as colunas e as opções conferidos (se algo mudou, pede para conferir de novo), nunca altera um cadastro que já existe, mostra o nome do cadastro achado e não matricula outra pessoa quando a matrícula da planilha é de alguém com outro nome, não matricula em turma encerrada, recusa arquivo grande demais, de outro formato ou com mais de 500 linhas, não roda com prova em andamento na turma e, se a gravação falhar, nada fica pela metade.

## UC-IMPORT-003 — Quem pode importar e para onde

- Estado: automatizado
- Tela: `/alunos` (Importar planilha)
- Teste: `student-import.test.js`

O professor importa só para as turmas dele (o aluno de outra turma que aparece na planilha fica de fora), a secretaria para as turmas das escolas dela, e a coordenação e o professor auxiliar não importam.

## UC-IMPORT-004 — Importar as notas de uma avaliação por planilha

- Estado: automatizado
- Tela: `/resultados` (Importar notas)
- Teste: `grade-import.test.js`, `GradeImportWizard.test.jsx`, `ResultadosPage.test.jsx`

O professor corrigiu a prova em papel (ou o trabalho, o seminário) fora do sistema. Em Resultados, ele baixa a lista da turma, preenche a coluna Nota no Excel, escolhe a avaliação e envia. O IClass acha cada aluno pela matrícula ou pelo e-mail e mostra, sem gravar, a nota que será lançada para quem, quem fica de fora (sem nota, ou já com nota nesta avaliação) e cada erro com o número da linha. Ao confirmar, cada nota entra como no lançamento manual (em revisão, ou já publicada se ele escolheu) e fica na Auditoria.

## UC-IMPORT-005 — Importação de notas segura e com escopo

- Estado: automatizado
- Tela: `/resultados` (Importar notas)
- Teste: `grade-import.test.js`, `GradeImportWizard.test.jsx`

A importação confirma exatamente o que foi conferido (arquivo, avaliação, escala, colunas, opções e as notas da turma; se algo mudou, pede para conferir de novo), nunca dá a nota a outra pessoa por matrícula digitada errado, nunca muda nota que já existe, não lança em turma encerrada e, se a gravação falhar, nada fica pela metade. O professor importa só nas turmas dele; a coordenação e o professor auxiliar não importam.

## UC-IDENT-001 — Id estável do aluno

- Estado: automatizado
- Atores: servidor (boot, restauração), administrador, professor
- Telas: `/alunos/:id`, `/diretorio/:id`
- APIs: `GET /api/admin/students/by-id/:id`
- Testes: `student-identity.test.js`, `schema-migrations.test.js`, `database-boot.test.js`, `studentProfile.test.js`, `AlunoDetailPage.test.jsx`, `AlunoGlobalEditPage.test.jsx`

Todo aluno tem `id` `alu_` + 16 hexadecimais, dado uma vez pela migração `2026-11-p4-ids-alunos` e conferido a cada boot (`ensureStudentIds`). O banco de antes da fase 3 sobe com só o campo `id` mudando nos alunos, e o segundo boot não grava nada. Id repetido ou fora do formato é trocado (o primeiro fica). Restaurar backup devolve o id que o mesmo e-mail tinha antes e religa os registros das coleções novas pelo e-mail. A ficha abre por `/alunos/<id>` e `/diretorio/<id>`; o endereço antigo com o e-mail troca pelo do id. Fora do escopo, 403; sem aluno, 404.

## UC-IDENT-002 — Entrar e pedir nova senha pela matrícula

- Estado: automatizado
- Atores: aluno; administrador e Secretaria (Diretório)
- Telas: `/login`, `/diretorio`
- APIs: `POST /api/student/login`, `POST /api/student/recover`, `GET /api/admin/students`
- Testes: `student-identity.test.js`, `LoginPage.test.jsx`, `AlunosGlobalPage.test.jsx`

O campo do aluno é "E-mail ou matrícula": texto sem `@` é procurado como matrícula (sem espaços e sem diferenciar maiúsculas), e só uma conta não anonimizada com aquela matrícula entra. Matrícula repetida ou inexistente dá o mesmo erro e leva o mesmo tempo da senha errada. O pedido de nova senha responde sempre igual. O Diretório avisa quantos alunos estão com a matrícula repetida e marca a linha; matrícula nova repetida é recusada.

## UC-IDENT-003 — Aluno sem e-mail

- Estado: automatizado
- Atores: administrador, Secretaria, professor
- Telas: `/alunos`, `/diretorio/:id`, CSV e impressões
- APIs: `POST /api/admin/student/create`, `POST /api/admin/student/update`
- Testes: `student-identity.test.js`, `studentProfile.test.js`, `AlunoGlobalEditPage.test.jsx`, `AlunoDetailPage.test.jsx`, `AlunosGlobalPage.test.jsx`, `ContaPage.test.jsx`, `AuditoriaPage.test.jsx`, `StudentAuditPanel.test.jsx`, `ResultadosPage.test.jsx`, `MonitorPage.test.jsx`, `RiskList.test.jsx`, `StudentAnswersModal.test.jsx`, `StudentPasswordDialogs.test.jsx`

A caixa "O aluno não tem e-mail" torna a matrícula obrigatória (400 `field: matricula`) e o cadastro guarda o endereço interno `aluno-<id>@sem-email.invalid`, que ninguém digita e que não aparece: telas, CSV, boletim, Auditoria, Resultados, Monitor, Matrículas e Meus dados mostram "sem e-mail". O aluno entra pela matrícula (UC-IDENT-002). Ganhar e-mail depois é desmarcar a caixa e informar o e-mail.

## UC-MATRICULA-002 — Histórico de matrícula

- Estado: automatizado
- Atores: administrador, Secretaria, professor; aluno (Meus dados)
- Telas: `/alunos`, `/matriculas`, `/meus-dados`
- Testes: `enrollment-history.test.js`

A turma em que o aluno entra guarda desde quando (`students[].classes[].desde`: cadastro, ficha, matrícula em lote, aprovação do pedido, importação). A turma de onde ele sai vai para `students[].historicoMatriculas` com o motivo (`removido`, `mudou_de_turma`, `turma_encerrada`), e o desligamento (`concluido`, `transferido`, `evadido`, `desligado`) fica registrado sem tirar o aluno da turma. Reativar começa uma matrícula nova; matrícula antiga sem data continua valendo. Meus dados (do aluno e do administrador) mostra o "Histórico de matrículas", e anonimizar mantém o histórico.
