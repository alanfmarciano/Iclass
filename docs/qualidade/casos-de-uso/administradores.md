# Casos de uso — Administradores e permissões

## UC-ADMIN-001 — Restringir gestão de contas por perfil

- Estado: automatizado
- Atores: administrador e professor
- Tela: `/admins`
- Regra: `accounts.manage`
- Testes: `admin-access.spec.js` e `admin-rbac-catalog.test.js`

O administrador autorizado deve visualizar e acessar a gestão de contas. O professor não deve ver o item de navegação e não pode obter acesso digitando a URL diretamente ou chamando a API protegida.

## UC-ADMIN-002 — Catálogo RBAC completo

- Estado: automatizado
- Teste: `admin-rbac-catalog.test.js`

Toda rota `/api/admin` deve possuir decisão explícita no catálogo de permissões.

## UC-ADMIN-003 — Escopo do professor nas mensagens, no fórum e nos cursos

- Estado: automatizado
- Atores: administrador, professor e aluno
- Telas: `/monitor` (histórico de mensagens), `/forum`, `/turmas`, `/aluno/modulos`
- APIs: `GET /api/admin/message-history`, `POST /api/admin/message-history/delete`, `POST /api/admin/forum/all`, `GET /api/forum`, `GET /api/courses`, `PUT`/`DELETE /api/admin/courses/:id`, `POST /api/admin/courses/:id/clone`
- Testes: `admin-professor-scope.test.js`

### Dado
Um professor atribuído só à turma 1DES de um curso com duas turmas (1DES e 2DES), com a permissão adicional `course.manage`, e um curso de outra escola.

### Então — servidor e persistência
- O histórico de mensagens do Monitor traz só as mensagens das turmas do professor, inclusive sem turma no pedido; mensagem antiga sem curso vale pela turma quando o nome dela é único.
- Apagar do histórico exige a mensagem ou a turma (400 "Informe a mensagem ou a turma.", também para o administrador); mensagem de outra turma dá 403 "Você não tem acesso a esta mensagem." e nada é apagado.
- O fórum do painel traz só as dúvidas das turmas do professor, dúvida por dúvida; dúvida antiga sem turma que se possa inferir fica só com o administrador.
- O aluno lista as dúvidas só informando curso e turma da matrícula dele (400 "Informe o curso e a turma." sem eles).
- O professor não altera, não exclui, não duplica nem recebe na lista um curso fora do escopo dele (403), e só duplica curso para uma escola atribuída a ele: com só a turma atribuída, duplicar para a escola do próprio curso dá 403, porque a cópia nasceria fora do escopo dele.

### Segurança e bordas
Antes, o professor da 1DES lia a mensagem privada enviada a um aluno da 2DES, apagava as mensagens de todas as turmas com um corpo vazio, via as dúvidas (com e-mail) da 2DES e alterava ou excluía curso de outra coordenação.

## UC-CONTA-001 — Minha conta do instrutor

- Estado: automatizado
- Atores: qualquer conta do painel (administrador, professor, Secretaria, Coordenação)
- Telas: avatar do topo (menu Minha conta · Sair) e `/minha-conta`
- APIs: `POST /api/admin/account/profile`, `POST /api/admin/account/end-other-sessions`, `POST /api/admin/change-password`
- Testes: `admin-own-account.test.js`, `MinhaContaPage.test.jsx`, `AccountMenu.test.jsx`

### Dado
Um professor com a conta aberta em dois computadores (o da sala e o de casa).

### Então
- O avatar do topo mostra as iniciais do nome ("Maria da Silva Souza" vira "MS"; sem nome, as do e-mail) e abre o menu com Minha conta e Sair.
- Em Minha conta, o professor corrige o próprio nome; o e-mail e o papel aparecem só para ler (quem muda é o administrador, em Contas). Nome vazio é recusado no campo; o nome novo aparece no topo na hora.
- "Alterar senha" pede a senha atual; as outras sessões da conta saem.
- "Sair dos outros aparelhos" pergunta antes, na janela do IClass; confirmado, o outro computador recebe "Esta sessão foi encerrada pela própria conta em outro aparelho" no pedido seguinte, e este continua conectado.
- A Coordenação (só consulta) também usa Minha conta: é autoatendimento.

### Segurança e bordas
A rota do nome muda só a conta da sessão (um `email` no corpo não troca de conta). Nome igual ao atual não grava nem vai para a auditoria.

## UC-CONTA-002 — Redefinir a senha de outra conta do painel

- Estado: automatizado
- Atores: administrador
- Tela: `/admins/:email` (botão "Redefinir senha")
- API: `POST /api/admin/accounts/reset-password`
- Testes: `admin-own-account.test.js`, `AdminEditPage.test.jsx`

### Dado
Um professor que esqueceu a senha e já errou cinco vezes (login em espera).

### Então
- O administrador abre a conta e usa "Redefinir senha": por padrão o IClass gera uma senha temporária e mostra uma vez, com Copiar; ou o administrador digita uma senha (com a política do instrutor).
- A senha antiga deixa de valer, o login em espera é liberado e o professor sai dos aparelhos onde estava conectado ("A senha desta conta foi redefinida pelo administrador").
- No próximo acesso o professor escolhe uma senha só dele, informando a temporária como senha atual.
- A auditoria (segurança) registra quem redefiniu, para qual conta e de que jeito, sem a senha.

### Segurança e bordas
A própria conta não é redefinida por aqui (a troca é em Minha conta, com a senha atual). Quem não gerencia contas recebe 403, e o botão não aparece para ele.

## UC-PAPEIS-001 — Cada papel faz só o que é dele

- Estado: automatizado
- Atores: administrador, professor, professor auxiliar, Secretaria, Coordenação
- Telas: todo o painel
- APIs: toda rota de `/api/admin` (guarda `resolveAdminApiPermission`)
- Testes: `admin-roles-matrix.test.js`, `professor-auxiliar-sem-notas.test.js`, `AlunoDetailPage.test.jsx`, `MonitorPage.test.jsx`, `DashboardPage.test.jsx`, `AlunosPage.test.jsx`, `AlunosGlobalPage.test.jsx`, `AlunoGlobalEditPage.test.jsx`, `adminPermissions.test.js`

### Dado
O catálogo único de papéis (`backend/utils/adminRoles.js`): Administrador, Professor, Professor auxiliar (pronto e escondido na criação de conta), Secretaria e Coordenação.

### Então
- Para cada papel e cada rota de `/api/admin`, o guarda deixa passar exatamente as permissões do papel, também com outra caixa ou com a barra no fim no caminho.
- A Secretaria recebe 403 em backup, restauração, reset da sala, identidade, provas, Monitor, editor e contas.
- A Coordenação recebe 403 `read_only_account` em todo pedido que grava, fora do autoatendimento da própria conta.
- O Professor auxiliar faz a chamada e acompanha a prova no Monitor sem mudar nota, sem provas, sem conteúdo e sem alterar cadastro de aluno; não lê nota em lugar nenhum (`gradesHidden`, 403 `grades_hidden` na revisão da prova) nem gabarito.

## UC-PAPEIS-002 — Escopo por escola

- Estado: automatizado
- Atores: Secretaria, Coordenação
- Telas: `/diretorio`, `/turmas`, `/matriculas`
- Testes: `admin-roles-matrix.test.js`

Secretaria e Coordenação da escola A não veem aluno, turma, curso nem escola da escola B; sem escola atribuída, nada. A Secretaria (`enrollments.approve`) vê, aprova e recusa só os pedidos de matrícula de curso das escolas dela, e a fila do Dashboard conta só esses; o professor não vê pedidos. O que era só do administrador (laudo de acessibilidade, situação do backup) continua só dele. Papel desconhecido gravado na conta não recebe permissão nenhuma.

## UC-PAPEIS-003 — "Não é professor" nunca vira "é administrador"

- Estado: automatizado
- Atores: servidor e telas
- Testes: `admin-roles-matrix.test.js`, `adminPermissions.test.js`

Teste de guarda: nenhum arquivo do backend usa `isProfessorAccount` nem `role === 'professor'` como "é administrador" (a única exceção é a contagem de professores da turma), e nenhuma tela de `web/src` usa `accountRole !== 'professor'` para isso. "Só administrador" é `isFullAdmin`; as listas de professores usam `isProfessorRoleAccount` (contrato C2 do P4).

## UC-PAPEIS-004 — A tela segue as permissões do servidor

- Estado: automatizado
- Atores: qualquer conta do painel
- Telas: `/login`, menu do painel e as telas que gravam
- APIs: `GET /api/admin/whoami`, `POST /api/session/admin-login`, `GET /api/admin/roles`
- Testes: `professor-permissions-snapshot.test.js`, `admin-roles-matrix.test.js`, `Sidebar.professor.test.jsx`, `adminPermissions.test.js`, `AuthProvider.test.jsx`, `ResultadosPage.test.jsx`, `ChamadaPage.test.jsx`, `ForumPage.test.jsx`, `AvisosPage.test.jsx`, `CalendarioPage.test.jsx`, `DashboardPage.test.jsx`

O login e o whoami mandam `effectivePermissions`, `scopeKind`, `readOnly` e `roleLabel`, e o menu usa só essa lista: o professor de hoje continua vendo tudo o que via antes da fase 3. A conta só de consulta (Coordenação) abre Resultados, Chamada, Fórum, Avisos e Calendário sem nenhum botão de gravar (`canWriteAdminPermission`).

## UC-PAPEIS-005 — Criar conta com papel e escopo

- Estado: automatizado
- Atores: administrador
- Tela: `/admins` (Nova conta, Editar)
- APIs: `POST /api/admin/accounts/create|update`, `GET /api/admin/roles`
- Testes: `admin-roles-matrix.test.js`, `AdminEditPage.test.jsx`, `adminPermissions.test.js`

### Quando
O administrador clica em **Nova conta**, preenche nome, e-mail e senha (10 caracteres ou mais), escolhe o **Papel** "Secretaria" e marca as **Escolas atribuídas**.

### Então
- O papel é uma lista com a frase de cada papel do catálogo; o Professor auxiliar só aparece na conta que já o tem.
- Secretaria e Coordenação recebem escolas; o professor, turmas. Trocar de papel tira a permissão extra que o papel novo não aceita.
- A última conta de administrador não perde o papel. Backup só com contas de outros papéis não substitui as contas. O boot mantém os papéis (conta sem papel continua administrador).
