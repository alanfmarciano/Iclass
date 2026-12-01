# Casos de uso — Cursos e turmas

## UC-CURSO-001 — Preservar herança e vínculos específicos

- Estado: automatizado
- Tela: `/turmas`
- APIs: `POST /api/admin/courses`, `PUT`/`DELETE /api/admin/courses/:id`, `POST /api/admin/courses/:id/clone`
- Testes: `course-management.spec.js`, `admin-professor-scope.test.js`, `branding-interface-preset.test.js`, `TurmasPage.test.jsx`

Atribuições por escola e curso devem alcançar entidades futuras sem remover vínculos específicos de uma turma. Exclusões e alterações em uma entidade não podem afetar cursos ou turmas fora do escopo.

Criar, alterar, excluir e restaurar curso vão pelo painel (`/api/admin/courses`), que grava só os campos permitidos: nome (1 a 120 caracteres), descrição (até 2.000), escola (existente; só o administrador muda a escola de um curso, e o professor só cria ou duplica curso para uma escola atribuída a ele, para a cópia e as turmas copiadas não ficarem fora do escopo dele) e identidade visual. A estrutura começa vazia e só muda pela rota `/structure`; o resto do corpo é ignorado. O código do curso (também ao duplicar) aceita só letras sem acento, números, `-` e `_`, com até 64 caracteres. Cada mudança fica na auditoria (`course_created`, `course_updated` só quando algo mudou, `course_deleted` e `course_cloned`). As rotas antigas (`/api/courses` com POST, PUT e DELETE) respondem 410 pedindo para recarregar a página (F5), sem gravar nada.

O conteúdo pedagógico e as apostilas estão fora deste ciclo de expansão de testes.

## UC-CURSO-002 — Período letivo, etapas, disciplinas e aulas previstas

- Estado: automatizado
- Atores: administrador e quem tem `classes.manage` (cria e altera); professor, Secretaria e Coordenação (consultam)
- Telas: `/turmas` (Períodos letivos, Editar turma > Período letivo, disciplinas do curso), `/chamada`
- APIs: `GET /api/admin/academic/terms`, `POST /api/admin/academic/terms/create|update|close|reopen`, `POST /api/admin/class/create|update` (`periodoLetivoId`), `POST /api/admin/course/disciplinas`
- Testes: `academic-calendar.test.js`, `academic-terms.test.js`, `contrato-telas.test.js`

### Dado
Uma escola com a turma "Manhã" do curso FUTEC e a grade da semana cadastrada.

### Quando
O administrador cria o período "2027.1" (início, fim e duas etapas pelo **Sugerir datas das etapas**) e liga a turma a ele em **Editar** > **Período letivo**. Nas disciplinas do curso, informa carga horária, professor e módulos.

### Então
- As etapas ficam em sequência, dentro do período e sem se cruzar; o período tem até 400 dias e nome único na escola. A mudança fica na Auditoria (`academic_term_*`).
- Fora das datas do período a Chamada avisa que não há aula e o Dashboard não cobra a chamada; a turma sem período continua como antes.
- `academicCalendar.plannedLessons` conta as aulas previstas por disciplina e no total (grade de cada dia, sem dias não letivos e fora do período), base do boletim (aulas previstas, carga horária e faltas que ainda pode ter).
- Encerrar o período não muda turma nem nota; o encerrado não recebe turma nova nem muda de data; reabrir pede motivo.

### Segurança e bordas
Período inexistente, de outra escola ou encerrado é recusado antes de mudar a turma; sem o campo `periodoLetivoId` nada muda e `null` tira a turma do período. Módulo inexistente ou que já está em outra disciplina dá 400. O pedido antigo das disciplinas (id, nome e cor) não apaga os campos novos. Duplicar curso mantém as disciplinas, o período aberto e o plano com as chaves novas.

## UC-CURSO-003 — Encerrar e reabrir a turma

- Estado: automatizado
- Atores: administrador e quem tem `classes.manage`; Coordenação só lê
- Telas: `/turmas` (Encerrar turma, Reabrir turma, encerrar as turmas do período encerrado), `/resultados` (faixa "Turma encerrada")
- APIs: `GET /api/admin/class/close-summary`, `POST /api/admin/class/close`, `POST /api/admin/class/reopen`
- Testes: `class-closure.test.js`, `class-open-guard.test.js`, `grading-routes.test.js`, `ClassClosureDialog.test.jsx`, `TurmasPage.test.jsx`, `AcademicTermsSection.test.jsx`, `GradebookPanel.test.jsx`

### Quando
No fim do semestre, o administrador clica em **Encerrar turma**, confere quantos alunos estão em cada situação e o que ainda segura (prova aberta ou agendada, prova ou tarefa esperando correção), digita **ENCERRAR** e confirma.

### Então
- A turma guarda uma cópia dos critérios do curso, do plano e das disciplinas: mudar os critérios depois não muda a média dela. A Auditoria registra `class_closed`.
- A turma encerrada não recebe nota, chamada, prova nem matrícula nova: toda rota que grava responde 409 `class_closed` ("Esta turma foi encerrada. Para mudar notas ou presença, reabra a turma em Turmas."), e a matrícula nova recebe "Esta turma foi encerrada e não recebe matrícula nova. Para matricular, reabra a turma em Turmas.".
- Alunos, notas e presença continuam; Resultados mostra a faixa "Turma encerrada" e o boletim sai como estava.
- **Reabrir turma** pede motivo (3 a 500 caracteres; `class_reopened` na Auditoria) e volta aos critérios de agora do curso.

### Segurança e bordas
Encerrar e cancelar a prova continuam passando; a agenda vencida da turma encerrada fica perdida; a presença do login e a fila de chamada pendente pulam a turma. Ao encerrar o período letivo, a tela oferece encerrar de uma vez só as turmas dele sem pendência.

## UC-FUNDACAO-004 — Portão da turma encerrada em toda rota que grava

- Estado: automatizado
- Atores: servidor
- Testes: `class-open-guard.test.js`

`assertClassOpen` (`backend/utils/academicCalendar.js`) é chamado antes de gravar nota, presença, diário, entrega, plano, avaliação manual, correção, dia não letivo da turma e ações de prova. O teste de guarda percorre `backend/routes`, acha sozinho as funções auxiliares que gravam (também em `backend/utils`) e recusa rota que grava sem passar pelo portão, a não ser as de `FORA_DO_PORTAO`, cada uma com o motivo (presença automática do login, entrega da prova pelo aluno, encerrar a aplicação e tempo a mais pelo Monitor, reset da sala, anonimizar e apagar o aluno, dados do modo de teste, arquivar e restaurar curso). Com a turma encerrada, cada rota da lista responde 409 `class_closed` sem gravar (UC-CURSO-003).

## UC-PACOTE-001 — Exportar curso

- Estado: automatizado
- Atores: administrador e quem tem `course.manage` (no escopo da escola); Coordenação recebe 403 `read_only_account`
- Tela: `/turmas` (Exportar curso)
- API: `GET /api/admin/courses/:id/package`
- Testes: `course-package.test.js`, `audit-coverage.test.js`, `CoursePackageDialog.test.jsx`

"Exportar curso" avisa antes: "O arquivo tem as provas e os gabaritos: guarde como guardaria a prova impressa." e baixa `curso_<ID>_<data>.iclass-curso.zip` com o `manifest.json` (formato `iclass-curso`, versão 1, os campos de `COURSE_PACKAGE_FIELDS`, avaliações com gabarito, Biblioteca do curso, questões do banco usadas, turmas modelo e a lista de arquivos com tamanho e sha256), as apostilas em Markdown e as imagens e arquivos citados. O que falta na origem vai em `foraDoPacote` e no aviso da prévia. A exportação fica na Auditoria (`course_package_exported`).

## UC-PACOTE-002 — Importar curso

- Estado: automatizado
- Atores: administrador e quem tem `course.manage` (para uma escola atribuída)
- Tela: `/turmas` (Importar curso)
- APIs: `POST /api/admin/course-packages/preview`, `POST /api/admin/course-packages/import`
- Testes: `course-package.test.js`, `CoursePackageDialog.test.jsx`

A prévia não grava e mostra as contagens, o curso que já existe ("Já existe um curso FUTEC: será importado como FUTEC2"), as chaves e os arquivos que serão renomeados e as escolas permitidas. A importação pede o sha256 da prévia (outro arquivo: 409 `import_changed`) e o código novo (código usado: 400 `course_exists`). Chaves que colidem ganham `_<código>`, imagem com o mesmo nome e outro conteúdo entra renomeada com a referência reescrita, e o curso original fica intacto. As turmas modelo entram vazias; a turma modelo em que alunos de cadastro antigo (turma gravada só pelo nome) entrariam não é criada, com aviso. Curso e Auditoria (`course_package_imported`) vão na mesma gravação; se ela falhar, nada fica (memória, auditoria e arquivos).

## UC-PACOTE-003 — Pacote de curso seguro

- Estado: automatizado
- Atores: servidor
- Tela: `/turmas` (Importar curso)
- Testes: `course-package.test.js`

Caminho com `..` ou absoluto, link simbólico, entrada fora de `conteudo/` e `midia/`, arquivo fora do manifesto, sha256 errado, versão do formato mais nova (`package_too_new`), outro formato (`not_course_package`), ZIP-bomba, entrada grande demais, executável, imagem que não é imagem, backup do IClass dentro do pacote, chave de conteúdo insegura ou herdada, avaliação ou questão fora do modelo único da questão, ZIP ilegível, arquivo que não é `.zip` e envio sem arquivo dão 400 com o motivo e não gravam nada. Arquivo de mídia que o curso não cita não é gravado. A pasta temporária do envio não entra no backup e sai no boot.

## UC-PACOTE-004 — Pacote sem dados pessoais e o Duplicar curso

- Estado: automatizado
- Atores: servidor
- Telas: `/turmas` (Exportar curso, Duplicar curso)
- APIs: `GET /api/admin/courses/:id/package`, `POST /api/admin/courses/:id/clone`
- Testes: `course-package.test.js`

O pacote não leva e-mail (de autor, aluno ou de quem exportou, nem em campo aninhado), aluno, entrega, nota nem presença; a turma modelo leva só nome, período e horários. O "Duplicar curso" usa a mesma troca de chaves (`remapCourseKeys`): a cópia leva a estrutura, as apostilas, as avaliações, as disciplinas, os critérios de avaliação, o plano de cada turma, a impressão da apostila e o modelo de certificado; as apostilas vêm liberadas e agendadas como estavam. Desvio aceito do B13 na J3 (muda D27 e UC-PROVA-008): a turma copiada nasce com todo gabarito bloqueado, sem a agenda dele e sem as liberações por aluno e por grupo, porque a prova do curso novo ainda não foi aplicada.
