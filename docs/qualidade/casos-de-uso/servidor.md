# IClass num servidor alugado

Modo servidor (fase 4, trilha N; decisão do Alan de 06/12/2026, "Eu vou hospedar em uma nuvem"): além da instalação no computador da escola (modo local, que continua igual), o IClass roda num servidor Linux alugado, atrás de um proxy com HTTPS (Caddy nas portas 80 e 443, repassando para `127.0.0.1:3000`), para a sala de aula e para as aulas online. Tudo do modo servidor mora em `backend/utils/serverMode.js`; a política de acesso do painel (`backend/utils/networkPolicy.js`) só chama. Prefixos desta trilha: `UC-SERVIDOR` (modo servidor e scripts do servidor) e `UC-ARQUIVO` (links de arquivo sem a sessão).

Até a J0, o `server.js` ainda não liga o modo servidor (o N1b liga a recusa do boot, o host de escuta, o `applyToApp`, os tempos e o desligamento da CA local e do mDNS): os testes montam o modo servidor pelo ambiente e chamam `applyToApp` no app de teste.

## UC-SERVIDOR-001 — Configuração do modo servidor

- Estado: automatizado
- Atores: quem instala o servidor (o Alan, pelo instalador)
- Telas: nenhuma (variáveis de ambiente em `/etc/iclass/iclass.env`)
- APIs: `serverConfig`, `current`, `resetForTests`, `isServerMode`, `publicUrl`, `publicUrlFor`, `mdnsDisabledReason` e `localCaDisabled` de `backend/utils/serverMode.js`
- Testes: `modo-servidor-config.test.js`

### Dado
As variáveis `ICLASS_MODO`, `ICLASS_URL_PUBLICA`, `ICLASS_HOST` e `TEST_MODE` do processo.

### Quando
O IClass lê a configuração (uma vez por processo, em `current()`; `resetForTests()` relê, só nos testes).

### Então — interface
Nada muda na tela nesta etapa.

### Então — servidor e persistência
- Sem `ICLASS_MODO`, vazio ou `local` (maiúsculas e espaços em volta não contam): modo local, como sempre. `listenHost` é o `ICLASS_HOST` ou `0.0.0.0`, sem trust proxy, sem tempos novos (`timeouts: null`), com mDNS e CA local, `publicUrl` nulo. `ICLASS_URL_PUBLICA` e `TEST_MODE` não mudam nada.
- `ICLASS_MODO=servidor`: `publicUrl` é a origem https sem barra no fim (`https://iclass.escola.com.br`; a porta 443 sai, outra porta fica), `publicHost` o nome (com a porta quando não é a 443), `listenHost` `127.0.0.1` (ou `::1`), `trustProxy: 'loopback'`, tempos do servidor HTTP `keepAliveTimeout` 130000, `headersTimeout` 135000 e `requestTimeout` 3600000 (o Node não fecha a conexão parada antes do Caddy; um envio grande de material por conexão lenta cabe em 1 hora), sem mDNS (`mdnsDisabledReason()` = `'modo-servidor'`) e sem CA local (`localCaDisabled()` = true).
- `publicUrlFor(caminho)` devolve `https://host/caminho` no servidor e `null` no local (quem chama mantém o endereço de rede de hoje). O caminho sempre fica depois da origem: `evil.com`, `//evil.com/x` ou `https://evil.com` nunca levam a outro site.
- A configuração é um objeto congelado, com `problemas` em português (vazio quando está tudo certo).

### Segurança e bordas
Modo desconhecido é tratado como servidor (o mais fechado) até o boot recusar. Endereço inválido não vira `publicUrl`.

## UC-SERVIDOR-002 — Recusa no boot com a configuração errada

- Estado: automatizado
- Atores: quem instala o servidor
- Telas: console e registro do sistema (`journalctl -u iclass`)
- APIs: `bootRefusal(env)` de `backend/utils/serverMode.js` (o `server.js` imprime e sai com código diferente de zero depois da J0, no N1b)
- Testes: `modo-servidor-config.test.js`

### Dado
Uma variável errada no ambiente do processo.

### Quando
O IClass vai ligar.

### Então — interface
A mensagem começa com "O IClass não foi ligado: a configuração tem um problema.", lista cada problema numa linha "- ..." dizendo o que fazer e termina com onde corrigir (`/etc/iclass/iclass.env`) e o comando para ligar de novo (`sudo systemctl restart iclass`):
- `ICLASS_MODO` com outro valor ("nuvem", "server"): "ICLASS_MODO="nuvem" não é um modo do IClass. No servidor alugado use ICLASS_MODO=servidor; no computador da escola apague a linha (ou use ICLASS_MODO=local)." Só esse problema aparece (um erro de digitação no computador da escola não pede endereço público).
- Sem `ICLASS_URL_PUBLICA` (ou vazia): "Falta o endereço público do IClass. Ponha ICLASS_URL_PUBLICA com o endereço que os alunos vão abrir, ...".
- Endereço que não é endereço, que não começa com `https://`, com caminho, `?` ou `#` (também vazios), ou com usuário e senha: a mensagem diz qual é o caso e dá o exemplo `https://iclass.escola.com.br`. Usuário e senha nunca são repetidos na mensagem.
- `ICLASS_HOST` que não é `127.0.0.1` nem `::1` (`0.0.0.0`, `::`, IP público, `localhost`): "... deixaria o IClass aberto para a internet sem a conexão segura. No modo servidor use ICLASS_HOST=127.0.0.1 (ou apague a linha) ...".
- `TEST_MODE=1` no modo servidor: "TEST_MODE=1 (demonstração e testes, com contas de senha conhecida) não pode ser usado no modo servidor. Apague a linha TEST_MODE da configuração."

### Então — servidor e persistência
`bootRefusal` devolve `null` no modo local e no servidor bem configurado. Vários problemas juntos saem todos, um por linha.

### Segurança e bordas
Valor com caracteres de controle sai limpo, e valor comprido sai cortado. Com qualquer problema, a configuração continua escutando só no loopback.

## UC-SERVIDOR-003 — Atrás do proxy: conexão segura, IP do visitante e tempos

- Estado: automatizado
- Atores: visitante (aluno ou professor pela internet), o proxy (Caddy)
- Telas: todas, pelo endereço público
- APIs: `applyToApp`, `isSecureRequest` e `configureHttpServer` de `backend/utils/serverMode.js`; `GET /api/connection`; `POST /api/session/admin-login` (registro de login)
- Testes: `modo-servidor-config.test.js`, `modo-servidor-rede.test.js`

### Dado
O IClass no modo servidor com `applyToApp(app)` (trust proxy `'loopback'`).

### Quando
Chega um pedido pelo proxy (do loopback, `127.0.0.1` ou `::1`) ou direto de outro endereço.

### Então — interface
Nada muda na tela nesta etapa.

### Então — servidor e persistência
- `X-Forwarded-Proto: https` vindo do loopback vale como conexão segura (`req.secure`); `X-Forwarded-Proto: http`, ou nenhum cabeçalho, é http.
- O mesmo cabeçalho vindo de fora do loopback não vale: o pedido é http (e o professor é recusado).
- O IP do visitante (`getClientIp`, registro de login, limites por IP) é o do `X-Forwarded-For` do proxy de loopback: o valor que o visitante forjou fica à esquerda e não conta. De fora do loopback, vale o endereço de quem conectou.
- `configureHttpServer` aplica os tempos no servidor HTTP (e nos de dentro do servidor de porta dupla); a conexão parada continua aberta depois dos 5 s do padrão do Node. No modo local, nada muda.

### Segurança e bordas
No modo local, `applyToApp` não liga o trust proxy e `isSecureRequest` continua olhando só a conexão TLS do próprio IClass: ninguém na rede da escola consegue se passar por conexão segura com um cabeçalho.

## UC-SERVIDOR-004 — Painel e alunos só pela conexão segura no modo servidor

- Estado: automatizado
- Atores: administrador, professor, aluno
- Telas: todas as páginas (login, painel do professor, portal do aluno, `/certificado`)
- APIs: `createNetworkPolicy`, `connectionInfo`, `adminAccessDecision`, `httpsUrlFor`, `httpsAvailable`, `networkHttpsStatus`, `studentsHttpsEnabled`, `studentNameUrl` e `isThisComputerRequest` de `backend/utils/networkPolicy.js`; `GET /api/connection`; `GET /api/health`
- Testes: `modo-servidor-rede.test.js`

### Dado
O IClass no modo servidor, atrás do proxy; no banco, qualquer valor de Sistema → Rede (`adminAccess` 'local', 'rede-sem-https' ou 'rede'; `studentsHttps` ligado ou não).

### Quando
Um aparelho abre uma página, entra como professor ou aluno, ou usa a API, pela conexão segura (o proxy diz https) ou sem ela.

### Então — interface
- Pela conexão segura, tudo abre como na escola, sem aviso de conexão sem proteção.
- Página aberta sem a conexão segura (o proxy mandou `X-Forwarded-Proto: http`, ou alguém no próprio servidor sem o proxy) vai para o endereço público com o mesmo caminho e a mesma consulta (302, `Cache-Control: no-store`, sem HSTS): o painel, o login, o portal do aluno, a raiz e também o `/certificado` (o certificado do servidor é público).

### Então — servidor e persistência
- "Este computador" não existe: o pedido do loopback (o proxy) é um visitante qualquer (`thisComputer: false`).
- O painel segue sempre a regra "rede" (só pela conexão segura), seja qual for o `adminAccess` gravado: 'local' não tranca todos para fora e 'rede-sem-https' não deixa a senha passar em http (`adminAccessMode: 'rede'` no `/api/connection`).
- Professor sem a conexão segura (login, `/api/admin`, `x-admin-session`, sessão de professor em `?access=` ou `x-session-token`): 403 do contrato 9, `{ error: "O painel do professor só abre pela conexão segura (https). Abra o endereço seguro do IClass.", adminAccess: 'https-required', httpsUrl: <endereço público> }`, sem o guia do certificado.
- Entrada do aluno sem a conexão segura (login, cadastro e "esqueci a senha"): 403 `{ error: 'Abra o endereço seguro para entrar.', adminAccess: 'https-required', httpsUrl: <endereço público> }`, mesmo com `studentsHttps` gravado desligado.
- `httpsAvailable()` e `studentsHttpsEnabled()` são verdadeiros, `networkHttpsStatus()` é `{ usable: true, address: <host público>, reason: null }` e `studentNameUrl()` é nulo (sem mDNS).
- `/api/health` continua respondendo com e sem a conexão segura (monitoramento).
- `adminAccessDecision` também segue a regra do servidor para quem a chama de fora com o modo gravado e "este computador" (a apostila web, `routes/paginasWeb.js`).

### Segurança e bordas
- O endereço seguro e o destino do redirecionamento saem só de `ICLASS_URL_PUBLICA`: `Host` e `X-Forwarded-Host` forjados, pedido em forma absoluta (`GET http://evil.com/...`) e caminhos como `//evil.com/...` nunca levam a outro site.
- As trocas de regra dos testes (`createApp({ network })`) não valem no modo servidor.
- No modo local nada muda: o loopback continua sendo este computador e o `X-Forwarded-Proto` não conta.
