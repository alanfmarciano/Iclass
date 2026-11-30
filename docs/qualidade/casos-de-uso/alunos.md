# Casos de uso — Alunos e matrículas

## UC-AUTH-001 — Autenticar aluno em ambiente isolado

- Estado: automatizado
- Tela: `/login` e `/aluno`
- Teste: `student-login.spec.js`

O aluno ativo entra somente com sua sessão, acessa o próprio curso e não compartilha autenticação com a janela administrativa. Aluno inativo ou sessão expirada devem ser recusados pelo servidor.

Novos casos de CRUD e matrícula serão adicionados após a fundação, sem incluir apostilas ou conteúdo pedagógico.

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
