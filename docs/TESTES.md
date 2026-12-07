# Estratégia de Testes — IClass V3

Como o projeto é testado e o que se espera ao contribuir. Fonte: `package.json`, `test/`, arquivos `*.test.js`/`*.test.jsx`.

## Camadas de teste

| Camada | Ferramenta | Local | Cobre |
|--------|-----------|-------|-------|
| Backend | `node:test` + Supertest | `test/backend/*.test.js` | regras de negócio, rotas, segurança, persistência |
| Frontend (unidade) | Vitest + Testing Library | `web/src/**/*.test.jsx` (e `.test.js`) | componentes, utils, hooks |
| E2E | Playwright | `test/e2e/*.spec.js` | fluxos ponta a ponta (login, provas, gestão de curso) |

## Comandos

```bash
npm run test:backend   # node --test test/backend/*.test.js
npm run test:web       # vitest run (dentro de web/)
npm run test:e2e       # playwright test
npm run build          # gera web/dist com as versões .gz/.br (obrigatório antes do e2e/start)
npm run check:bundle   # orçamento do pacote da interface (não roda no build)
npm run check          # test:docs + test:backend + test:web + build + check:bundle + test:audit + test:e2e (verificação completa)
npm run test:audit     # npm audit de produção no servidor e em web/ (reprova só com alta ou crítica; sem rede, avisa e passa)
npm run test:perf      # desempenho do banco com um ano de dados (fora do check; pesado)
```

O `test:perf` (`test/perf/storage-volume.js`) gera numa pasta temporária um banco sintético de um ano de 10 turmas (440 alunos, 6.111 entregas, 72 mil presenças, 18 mil logs do Monitor, 150 mil teclas; cerca de 160 MB) e, num processo novo, mede o boot, a primeira gravação depois do boot, 40 gravações parciais do rascunho da prova (`studentExamState`) e uma gravação completa. Falha se a primeira gravação depois do boot escrever alguma linha, se o p95 do bloqueio do servidor numa gravação parcial passar de 50 ms ou se o boot passar de 10 s. `-- --scale 0.1` gera um banco menor (confere o script em segundos); `-- --dir <pasta>` usa a pasta dada (e reaproveita o banco que já estiver nela); `-- --keep` mantém a pasta para subir o servidor com `ICLASS_DATA_DIR` apontando para ela. Medido na nuvem (Linux, 4 CPUs) com escala 1: boot 2,7 s, primeira gravação 0 linha, p95 do bloqueio na gravação parcial 0,9 ms, gravação completa cerca de 0,4 s.

Envio de tarefas (fase 3, P1-c): `node test/perf/assignments-upload.js` sobe o servidor numa pasta temporária e manda, de processos separados, 40 alunos com um arquivo de 8 MB cada ao mesmo tempo e mais 5 envios seguidos do mesmo aluno, enquanto outro processo mede outras rotas do aluno. Falha se algum envio for perdido, se uma versão ficar pela metade (banco, arquivo e auditoria conferidos no disco), se sobrar arquivo em `.recebendo` ou se outra rota passar de 2 s. `--alunos`, `--mb`, `--mesmo-aluno` e `--keep` mudam a carga. Medido na nuvem: 45 envios (360 MB) em 2,6 s, outras rotas com p95 de 40 ms.

Correção das tarefas (fase 3, P1-d): `test/backend/assignments-grading.test.js` cobre o detalhe da entrega e o download do professor (anexo, `inline` só imagem e PDF, arquivo que sumiu), salvar, devolver e mudar nota devolvida (motivo, sino do aluno), o zero sem entrega, refazer só para um aluno com prazo novo, devolver todas, prorrogação, entrega em mãos, a fila "Precisa de você" e o sino do painel (só com `page.assignments`), o ZIP (pastas e nomes que o Windows abre, `lista.csv` com BOM e `csvSafe`, última ou todas as versões, arquivo que falta) e as recusas (arquivada, rascunho, coordenação, turma encerrada com `assertClassOpen` trocado no teste). As corridas (C6, ajuste 1) seguram o envio do aluno no meio da gravação (`commitReceivedFiles` trocado no teste) e conferem, com `queuedLocks()`, que devolver, prorrogar e "devolver todas" esperam a vez e deixam uma linha só por aluno e tarefa, sem perder a versão nem a nota (também no `database.db`); a entrega trocada fora da trava dá 409 `submission_changed` sem gravar por cima; a entrega em mãos segue o desconto da versão atrasada; o comentário mudado sozinho aparece como comentário na auditoria e no sino; a coordenação não recebe o item "para corrigir". `audit-coverage.test.js` confere a trilha de todas as rotas da correção e do ZIP.

Tarefas de ponta a ponta (fase 3, P1; `[UC-TAREFAS-001]` a `[UC-TAREFAS-010]`, casos em `docs/qualidade/casos-de-uso/tarefas.md`): `assignments-model.test.js` (modelo, prazos, aceite, desconto, situações, contagens e arquivos), `assignments-admin-routes.test.js` (cadastro e papéis), `assignments-student-submit.test.js` e `assignments-student-screen.test.js` (envio do aluno e as frases iguais às da tela), `assignments-grading.test.js` e `assignments-correction-screen.test.js` (correção), `assignments-gradebook.test.js` (nota no quadro), `assignments-backup-mirror.test.js`, `assignments-lifecycle*.test.js` e `assignments-bundle-queue-*.test.js` (espelho, ciclo de vida do aluno e pacote do curso), `assignments-settings-route.test.js` (`settings.entregas`) e, no navegador, `assignments-flow.spec.js` (celular 375 x 812 com toque). O relatório "Entregas pendentes" (C23 / P1-k) fica em `assignments-report.test.js`: catálogo por papel (Secretaria fora, 403 `report_forbidden`), cada situação (atrasada, prazo individual, nota zero sem entrega, refazer, encerrada sem envio, turma encerrada) com o prazo e a situação iguais aos da lista do aluno, as linhas de cada tarefa iguais a `naoEntregues + refazer` da tela da tarefa (também depois da versão nova do refazer), filtros de aluno, grupo e turma, escopo do professor, cadastro encerrado fora, avisos, CSV e auditoria, e o catálogo com qualquer módulo carregado primeiro. As tarefas do modo de demonstração ficam em `assignments-seed.test.js` (três tarefas, sete entregas com PDF e PNG conferidos pelo `sha256` e pela assinatura, relatório com o seed e seed de novo sem duplicar nem desfazer o que a tela mudou), `testmode-seed-dates.test.js` (datas do seed no relógio da escola com o processo em UTC e o relógio parado às 23:55 de Brasília).

O `check:bundle` (`web/scripts/check-bundle-size.mjs`) falha com o JavaScript da primeira abertura (script de entrada mais os `modulepreload` do `index.html`) acima de 130 KB em gzip, com qualquer `.js` do build acima de 350 KB, com `import * as` de `lucide-react` em `web/src` ou com um arquivo de `web/dist/assets` cujo nome o servidor não entrega em `/assets` (a mesma regra de `backend/utils/staticAssets.js`). Sem `web/dist`, confere só o código-fonte e avisa "Sem build da interface: orçamento não conferido.". Ele fica de fora do `npm run build` de propósito: o orçamento é para quem desenvolve e nunca impede compilar e ligar o sistema.

### Execução modular

Os mesmos testes podem ser acionados sem IA pela opção **Central de Testes e Qualidade** do `ligarIclassV3.bat` ou diretamente pelo `VALIDAR_ICLASS.bat`.

```bash
npm run test:setup              # prepara dependências e o Chromium completo (uma vez)
npm run test:quick              # documentação, backend, frontend e orçamento do pacote, sem navegador
npm run test:module -- provas   # somente provas
npm run test:module -- admins   # administradores e permissões
npm run test:module -- alunos   # alunos, sessões e matrículas
npm run test:module -- cursos   # cursos e turmas
npm run test:attendance         # disciplinas, grade, chamada e frequência
npm run test:visual             # Premium/Lumen e responsividade
npm run test:security           # segurança e RBAC
npm run test:full               # validação completa
```

Cada execução grava `test-results/ultimo-relatorio.html` e `test-results/resumo.json`. Ausência do Chromium é classificada como ambiente bloqueado, não como falha do produto.

Navegador dos testes E2E (fase 4, J0): o `playwright.config.js` roda o Chromium completo no modo headless novo (`use.channel: 'chromium'`), o mesmo navegador dos alunos, com leitor de PDF. O `npm run test:setup` (Windows e Linux) e os jobs `e2e` e `acessibilidade` do `ci.yml` baixam só ele (`npx playwright install chromium --no-shell`). O `chromium-headless-shell`, que o Playwright usa sem o canal, não tem leitor de PDF (o PDF vira download): os casos que dependem dele (`leitor-materiais.spec.js` e o caso dos quadros de fora do `acessibilidade-helper.spec.js`) reprovam logo no começo dizendo o motivo (`test/e2e/support/navegador.js`). Numa config própria com `launchOptions.executablePath`, aponte para o Chromium completo.

`npm run check` é a barreira antes de considerar qualquer tarefa "pronta".

## Convenções

- **Backend** usa diretórios temporários via `ICLASS_DATA_DIR` / `ICLASS_CONTENT_DIR` / `ICLASS_ARCHIVE_DIR`. Nunca teste contra `data/` real.
- **Isolamento**: cada teste monta seu próprio estado; não dependa de ordem de execução nem de dados de outro teste.
- **Nomeação**: backend `assunto.test.js` em `test/backend/`; frontend `Componente.test.jsx` ao lado do componente; E2E `fluxo.spec.js` em `test/e2e/`.
- **E2E** sobe servidor local isolado (ver `test/e2e/start-test-server.js`) em `TEST_MODE`, usando o seed controlado.
- **Sem pausa fixa** (ENG-14, guarda `test/backend/test-sem-pausas.test.js`): espere o estado, não o relógio. No backend, `db.close()` já grava o que falta e espera a fila de gravação, e `await db.flush()` espera as gravações pedidas até ali; regra que depende do tempo recebe o `now` ou tem o `Date.now` adiantado no teste. Na E2E, `test/e2e/support/esperas.js` espera os pedidos (`esperarResposta(page, '/api/student/autosave-progress')`, `contarRespostas(page, '/api/student/sync').esperar(n)`) no lugar de `page.waitForTimeout`. Pausa de 700 ms ou mais só com `// pausa necessária: <motivo>` (o motivo é obrigatório; por exemplo, conferir que nada é enviado durante um tempo). A guarda lê `setTimeout(resolvedor, N)` com qualquer nome de resolvedor, o ajudante do próprio arquivo (com ou sem chaves, `async function`, `promisify(setTimeout)`), `page.waitForTimeout(N)` e `setTimeout`/`timers.setTimeout` de `node:timers/promises`, com N literal (`1500`, `1_500`, `1e3`), conta ou constante do arquivo. Não enxerga ajudante importado de outro arquivo (como o `sleep` de `test/backend/fixtures/server-process.js`): não use um para pausa fixa.

## O que testar ao contribuir

- **Regra de negócio nova** → teste de backend cobrindo caminho feliz e borda (ex.: limite atingido, dado ausente, sem permissão).
- **Correção de segurança** → teste que reproduz a falha e prova que foi fechada (ver exemplos em `upload-security.test.js`, `safe-path.test.js`).
- **Componente/hook novo** → teste de render + interação principal.
- **Fluxo sensível** (provas, login, matrícula) → cobertura E2E; é o fluxo mais crítico do produto.

## Testes existentes (referência)

Backend: `admin-rbac-catalog`, `branding-interface-preset`, `class-content`, `database-persistence`, `exam-applications`, `exam-attempts`, `launcher-safety`, `safe-path`, `student-analytics`, `student-sessions`, `upload-security`.

Frontend: `Modal.test.jsx`, `AdminCourseGate.test.jsx`, `FinishApplicationModal.test.jsx`, `StudentExamAvailability.test.jsx`, `monitorTimer.test.js`, `contentMarkdown.test.js`, `sessionActivity.test.js`.

E2E: `course-management.spec.js`, `exam-flow.spec.js`, `student-login.spec.js`.

Entrega do app (fase 2, H2-A, `[UC-DESEMPENHO-001]`): `static-assets.test.js` (cache imutável e `.gz`/`.br` em `/assets`, nomes começando com `_` ou `-`, 404 sem `index.html`, 500 do contrato com o código do erro numa falha de disco, no-store na API e no `index.html`, rota com o próprio Cache-Control), `http-compression.test.js` (gzip das respostas de texto, composição com o redator de privacidade e com a resposta que espera o COMMIT, download que responde e depois lança), `bundle-budget.test.js` (pré-compressão do build e `check:bundle`, também chamados por um caminho com link simbólico, e nomes do build que o servidor entrega), `StatCard.test.jsx` (ícones nomeados), `lazyPage.test.jsx` (telas sob demanda, recarga depois de uma atualização, nenhuma recarga com o servidor fora do ar ou sem rede, tela deixada durante a queda que se recupera na volta em vez de mostrar a tela de erro, e a ordem dos invólucros em volta do Outlet nos layouts), `AuthProvider.test.jsx` (a sessão do instrutor fica gravada no navegador no instante do login, sem esperar o arquivo do painel) e os testes de layout (`AppShell.test.jsx`, `StudentShell.test.jsx`, `StudentExamShell.test.jsx`) com o "Carregando..." dentro do layout.

Consultas periódicas e prazos (fase 2, H2-C, `[UC-DESEMPENHO-002]`): `usePolling.test.js` (uma consulta por vez com o servidor lento, a próxima só depois da resposta, recuo na falha até o teto, pausa com a aba oculta e consulta na volta, `runNow` com uma só na fila, `resetKey` que recomeça a consulta, desligar e desmontar), `NotificationBell.test.jsx` (trocar de turma consulta o sino novo na hora, sem mostrar nem marcar a contagem da anterior), `StudentCourseGate.test.jsx` (uma consulta só quando a espera da matrícula começa), `DuvidasPage.test.jsx` e `ForumPage.test.jsx` (resposta atrasada do curso anterior descartada), `useApi.test.js` (o `pollMs` atualiza a tela com o servidor mais lento que o intervalo), `useStudentHeartbeat.test.jsx` (presença a cada 15 s, sem ping com a aba oculta), `pollingSources.test.js` (nenhum `setInterval` de consulta fora das exceções conhecidas: relógios, sincronização e digitação da prova ; o Monitor consulta pelo `usePolling` desde o H2-D) e o bloco do `ExamRunner.test.jsx` (digitação em lotes de até 500, um envio por vez, falha de rede de volta ao buffer com recuo em vez de um envio por tecla, 413 descartado, Sair da prova e desmontagem com um envio em andamento sem perder tecla, keepalive dentro do limite do navegador e de volta ao buffer se falhar, e uma sincronização por vez).

Monitor leve (fase 2, H2-D, `[UC-DESEMPENHO-003]` e `[UC-DESEMPENHO-004]`): `monitor-performance.test.js` (um ano de dados com 150 mil teclas de outras aplicações gravadas direto no arquivo antes do boot: `monitor-status` com mediana abaixo de 200 ms e o event loop livre durante 5 consultas, teclas só da aplicação pedida, inclusive com a prova em outra caixa, `logs` com os 10 últimos eventos de foco e `logCount` com o total, o status "Saiu da aba" pela lista completa, e `openAttemptFromEntries` igual ao `findOpenAttemptState` em estados aleatórios), `admin-submissions-list.test.js` (lista de entregas sem `examSnapshot` e com `applicationId`, revisão ainda com as questões, `exam-applications?view=summary` com `openReportCount` e `question-reports` sem `config`) e o bloco H2-D do `MonitorPage.test.jsx` (nenhuma consulta nova com `monitor-status` pendente, digitação ao vivo com `after=<cursor>` acrescentando as teclas e os `logs` da resposta, `hasMore` buscando na hora, troca de aluno sem cursor e "Liberar nota para o aluno" só com as entregas da aplicação).

Erro de tela e cliente que não gira para sempre (fase 2, H9c, `[UC-ERRO-002]`): `client-error.test.js` (`POST /api/client-error`: 401 sem sessão, 204 com a linha "erro de tela" no `crash.log`, campos conferidos com 400 e o campo, 429 no 11º aviso do minuto, que não conta os recusados, e quebra de linha ou caractere de controle sem forjar bloco no `crash.log`; o bloco do `crash.log` em `entrada-e-erros.test.js` confere o mesmo para qualquer erro), `clientErrors.test.js` (um aviso por mensagem, no máximo cinco por carga da página, sem endereços), `api.test.js` (prazos de 60 s, 10 s e sem prazo, operações longas, mensagens de rede e de prazo em português, `X-IClass-Background`), `AppShell.test.jsx` e `StudentShell.test.jsx` (erro numa página com o menu à vista, o texto do layout e a volta pelo menu), `appRoutes.test.jsx` (a raiz também avisa) e `lazyPage.test.jsx` (conferência do servidor com prazo: o limite de 3 minutos vale com o servidor travado).

## Notas de ambiente

- Requer **Node 20.19+**. O `sqlite3` é binário nativo — em ambientes não-Windows a suíte pode acusar falhas de binário; a validação canônica é no Windows do projeto.
- `npm run build` precisa rodar antes do E2E porque o servidor recusa iniciar sem build íntegro (`utils/buildIntegrity.js`).

## Roteiro da sessão no Windows do Alan (fase 3)

O que a nuvem não confere e fica para a sessão no computador do Alan (Windows, Edge, celulares de verdade na Wi-Fi da sala). Anotar o resultado de cada linha.

O roteiro único da sessão, na ordem de execução e com o que deve acontecer em cada passo (estes itens, os das fases 2 e 3 de notas, secretaria, provas, instalador e a mudança da pasta para `C:\IClass`), é o [roteiro-windows-fase3.md](./roteiro-windows-fase3.md).

Tarefas (P1):

- **C-WIN-1**: celulares na Wi-Fi da sala, Android (Chrome) e iPhone (Safari), tirando foto pela câmera do próprio formulário, pela galeria e mandando PDF do app de arquivos; a foto do iPhone chega como JPEG ou HEIC aceito.
- **C-WIN-2**: 10 a 20 alunos enviando ao mesmo tempo no fim do prazo; olhar o tempo, as falhas e o Monitor de uma prova de outra turma aberta ao mesmo tempo.
- **C-WIN-3**: Windows Defender ligado: enviar um ZIP com o arquivo de teste EICAR; o servidor não trava no `rename` (`renameWithRetry`) e o aluno lê a mensagem se o antivírus apagar o arquivo.
- **C-WIN-4**: espelho das entregas num pendrive exFAT e num HD externo; tirar o pendrive no meio; ver o alerta na fila e trazer de volta com "Trazer arquivos do destino externo".
- **C-WIN-5**: o ZIP de "Baixar entregas" abre no Explorador do Windows com os nomes acentuados ("João", "Relatório final.pdf").
- **C-WIN-6**: disco quase cheio (NTFS): o envio é recusado com 507 e a frase para o aluno; pasta de dados dentro do OneDrive mostra o aviso.
- **C-WIN-7**: o `ligarIclassV3.bat` continua igual e o **[6] Modo Demonstração** mostra as tarefas de exemplo (Atividades da Alice com duas a fazer e uma devolvida; em Tarefas, as entregas para corrigir com o PDF e a foto; o relatório "Entregas pendentes" com linhas).

Comunicação e turma (P5):

- Imprimir o comunicado aos responsáveis em lote numa impressora de verdade e salvar em PDF pelo Edge (margens, canhoto no pé, acentos).
- "Abrir no WhatsApp": no computador do Alan (WhatsApp Desktop ou Web) e no celular dele pela Wi-Fi da sala, sem internet no computador; o IClass não trava nem mostra erro.
- "Copiar mensagem" pelo celular em `http://IP:3000` (o plano B da área de transferência) e em `https`.
- Imprimir ou salvar a apostila em PDF num celular Android e num iPhone de aluno (Chrome e Safari) e no Edge do laboratório.
- Busca com teclado ABNT2 (ç, ã) no Edge e no celular.
- Pré-visualização como aluno no Edge do computador do professor e no tablet (painel em outro aparelho), com a prova da turma aberta ao mesmo tempo.

## Documentação viva

A estratégia, os casos de uso e a matriz que liga regra → tela → API → teste ficam em [`docs/qualidade/`](./qualidade/README.md). Apostilas e conteúdo pedagógico estão explicitamente adiados enquanto a nova arquitetura desse módulo é definida.
