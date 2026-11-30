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
