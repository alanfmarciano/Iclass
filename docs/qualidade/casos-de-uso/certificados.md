# Casos de uso — Certificados

Certificado emitido e guardado no servidor, com código conferível na página pública `/validar` (fase 3, B16 / P4-S11 e B17 / P4-S12; FUN-07; D11 a D14 do P4). Regras em `backend/utils/certificates.js`, rotas em `routes/adminCertificates.js` (painel), `routes/studentAcademic.js` (aluno) e `routes/public.js` (validação); a folha impressa sai de `web/src/lib/certificatePrint.js`.

## UC-CERT-001 — Emitir e cancelar um certificado

- Estado: automatizado
- Atores: administrador e Secretaria (permissão `students.certificates`, no escopo da escola); o professor não emite
- Telas: ficha do aluno (aba Certificados, **Emitir certificado**, **Cancelar certificado**)
- APIs: `POST /api/admin/certificates/issue`, `POST /api/admin/certificates/revoke`; rotas antigas `POST /api/admin/student/certificates/issue` e `/revoke` (tela em cache)
- Testes: `certificates.test.js`, `audit-coverage.test.js`, `contrato-telas.test.js`

### Então — servidor e persistência
- O código novo é `IC-XXXX-XXXX-XXXX` (12 caracteres Crockford base32 de `crypto.randomBytes`, 60 bits). É lido sem diferenciar maiúscula, com ou sem hífens, O como 0 e I/L como 1; o antigo `CERT-...` continua aceito.
- A emissão grava a fotografia do que vai impresso (nome impresso com o nome social, curso, turma, carga horária, datas, escola, cidade, responsável, assinatura, título, orientação, texto com as variáveis trocadas e o hash do modelo) e a Auditoria `certificate_issued`.
- Cancelar pede o motivo (3 a 500 caracteres) e grava `certificate_revoked` com antes e depois.

### Segurança e bordas
404 aluno que não existe; 400 `not_enrolled`; 409 `already_issued` (cancelado não conta); 409 `student_anonymized`; 400 data de conclusão no futuro; 409 `already_revoked`. A rota antiga usa o mesmo emissor e aplica os requisitos (422 com "Atualize a página (F5)...").

## UC-CERT-002 — Requisitos e emissão em lote

- Estado: automatizado
- Atores: administrador e Secretaria
- Telas: `/turmas` (Certificados da turma), ficha do aluno
- APIs: `POST /api/admin/certificates/issue-batch`, `GET /api/admin/certificates`
- Testes: `certificates.test.js`

O aluno recebe certificado quando está matriculado na turma (agora ou no histórico), o curso tem certificado habilitado (senão 409 `certificates_disabled`), o curso foi concluído (turma encerrada ou cadastro "Concluído"; com os critérios ligados, situação final "Aprovado") e a frequência chega à mínima do curso (75% sem critérios). Fora disso, 422 `not_eligible` com os motivos em português; "emitir mesmo assim" pede justificativa (400 `justification_required`), que fica no certificado e na Auditoria. A carga horária vem da configuração do curso, da soma das disciplinas ou da digitada. O lote simula antes (`modo: 'simular'`, quem recebe e quem não, com o motivo) e emite com o mesmo `loteId` (`certificate_batch_issued`); nada a emitir é 409 `nothing_to_issue`. A lista só traz o escopo da conta.

## UC-CERT-003 — Validar certificado sem login (servidor)

- Estado: automatizado
- Atores: qualquer pessoa na rede da escola
- APIs: `GET /api/public/certificates/:codigo`
- Testes: `certificates.test.js`, `public-routes.test.js`

A resposta traz só o que está impresso e a situação (válido, Emitido ou Cancelado, nome, curso, carga horária, conclusão, escola, emissão, formato antigo). Nunca o e-mail, quem emitiu nem o motivo do cancelamento; cadastro anonimizado ou apagado sai sem o nome. Código em formato errado: 400 `invalid_code`; que não existe: 404 `{ valido: false }`. Limite de 30 consultas por minuto por IP (a 31.ª recebe 429 com `Retry-After`). A consulta não grava nada. O router público fica fora de `/api/admin`.

## UC-CERT-004 — Certificado no ciclo de vida do aluno e no pacote

- Estado: automatizado
- Atores: administrador (anonimizar, apagar de vez); boot
- Telas: `/encerrados` (Anonimizar, Apagar de vez), Meus dados do aluno, ficha do aluno
- Testes: `certificates.test.js`, `igualdade-c0b.test.js`, `student-lifecycle.test.js`, `student-data-handlers.test.js`, `course-package.test.js`, `AlunoGlobalEditPage.test.jsx`

Anonimizar mantém o certificado com o pseudônimo. Apagar de vez mantém o certificado sem e-mail, id nem nome ("Cadastro apagado"); a justificativa e o motivo do cancelamento viram "Removido com o cadastro." no certificado e na Auditoria, e a validação continua respondendo pelo código, sem o nome. O boot não reescreve certificado antigo. A configuração `certificado` do curso vai e volta no pacote de curso. Meus dados do aluno e a ficha para quem não tem `students.certificates` trazem o certificado sem a justificativa, o motivo do cancelamento, o hash do modelo e quem gerou o documento.

## UC-CERT-005 — Documento do certificado e modelo

- Estado: automatizado
- Atores: administrador, Secretaria, aluno (os próprios)
- Telas: portal do aluno (Meus certificados), `/identidade` (Certificado), `/turmas` (Editar curso > Certificado)
- APIs: `GET /api/admin/certificates/:id/document`, `GET /api/student/certificates`, `GET /api/student/certificates/:id/document`, `POST /api/admin/certificates/:id/generate-document`
- Testes: `certificates.test.js`, `student-preview.test.js`

O documento devolve a fotografia da emissão, o endereço de validação pelo endereço da sala (o mesmo do QR da sala) e o QR em SVG. Variável do modelo sem valor (por exemplo, `{cidade}` com a escola sem cidade) não impede a emissão, mas aparece nos avisos. Trocar o modelo na Identidade visual não muda a 2.ª via (avisa `modeloAtualDiferente`). Cancelado responde 409 `certificate_revoked`; o de formato antigo, 409 `old_format` até "Gerar documento" (mesmo código, dados de hoje, `certificate_document_generated`). O aluno lista só os dele; o cancelado aparece com "Cancelado pela escola.", sem o motivo.

## UC-CERT-006 — Modelo do certificado e folha impressa (tela)

- Estado: automatizado
- Atores: administrador (Sistema, Escola e Curso na Identidade visual)
- Telas: `/identidade` (Certificado), impressão do certificado
- Testes: `certificatePrint.test.js`, `CertificadoModeloSection.test.jsx`, `contrato-telas.test.js`

Identidade visual > Certificado: título (até 80), texto (até 2.000) com botões das variáveis (`{nome}`, `{curso}`, `{cargaHoraria}`, `{dataConclusao}`, `{dataInicio}`, `{escola}`, `{cidade}`, `{turma}`), "Herdar o texto", orientação, logo e rodapé; a prévia em miniatura usa um aluno de exemplo e avisa variável desconhecida ou dado que falta; "Imprimir exemplo" avisa quando a janela é bloqueada. A folha sai pelo documento impresso único (`printDocument`), A4 na orientação do modelo, com título, texto, "cidade, data por extenso.", assinatura, responsável e cargo, QR, o código por extenso e "Confira na rede da escola ou com a secretaria."; o lote separa uma janela por orientação.

## UC-CERT-007 — Validar certificado na página pública

- Estado: automatizado
- Atores: qualquer pessoa na rede da escola
- Telas: `/validar`, `/validar/:codigo`
- Testes: `ValidarPage.test.jsx`

O QR do certificado abre `/validar/<código>`. O campo põe o código em maiúsculas com `IC-` e os hífens; **Conferir** só com o código completo. A resposta mostra "Certificado válido" (nome, curso, carga horária, conclusão, escola, emissão e código), "Certificado cancelado" (sem o nome), "Certificado não encontrado" ou "Não foi possível conferir" (limite de consultas ou rede).

## UC-CERT-008 — Certificados da turma e emitir com requisitos (tela)

- Estado: automatizado
- Atores: administrador e Secretaria
- Telas: `/turmas` (Certificados da turma, Editar curso > Certificado), diálogo **Emitir certificado**
- Testes: `CertificadosTurmaPanel.test.jsx`, `TurmasPage.test.jsx`, `contrato-telas.test.js`

**Certificados da turma** lista Pode receber, Não cumpre (com os motivos) e Emitido. **Emitir para os elegíveis** > **Ver quem recebe** simula; **Confirmar e emitir N** emite; **Imprimir os N emitidos** abre a janela no clique. O diálogo de emissão mostra os requisitos marcados, datas e carga horária pré-preenchidas, os avisos do modelo e "Emitir mesmo assim" com justificativa (mínimo 3 caracteres) só para quem não cumpre; quem já tem certificado fica bloqueado. Editar curso > Certificado (habilitado, carga horária, exigir aprovação e frequência) manda `certificado` só quando mudou.

## UC-CERT-009 — Certificados na ficha do aluno

- Estado: automatizado
- Atores: administrador e Secretaria (gerenciam); professor (só vê a lista)
- Telas: `/alunos` (janela do aluno), `/alunos/:id` (aba Certificados)
- Testes: `StudentCertificates.test.jsx`

A lista vai do mais novo para o mais antigo. **Imprimir** abre a janela antes de buscar o documento (bloqueada, avisa e não busca; modelo mudado avisa que vale o da emissão); **Gerar documento** no certificado antigo avisa antes; **Cancelar certificado** pede motivo. O motivo do cancelamento só aparece para quem gerencia. Cadastro anonimizado fica sem Emitir nem Gerar documento. Na emissão, a turma atual vem primeiro, depois o histórico de matrículas.
