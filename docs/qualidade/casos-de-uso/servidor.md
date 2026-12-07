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

## UC-ARQUIVO-001 — Token selado do link de arquivo

- Estado: automatizado
- Atores: professor, aluno, professor na prévia como aluno (pelo navegador; ninguém vê o token)
- Telas: nenhuma nesta etapa (o N4b liga o cookie no `server.js` e muda o `withFileAccess` da tela, depois da J0)
- APIs: `sealFileAccess(credencial, { escopo, agora, prazoMs, tipo })` e `openFileAccess(token, { agora, caminho, escopo, tipo })` de `backend/utils/fileAccessToken.js`
- Testes: `arquivo-acesso-token.test.js`

### Dado
Uma credencial de hoje: a sessão de professor (`x-admin-session`), a sessão de aluno (`x-session-token`) ou o token da prévia (`x-preview-session`).

### Quando
O IClass sela a credencial para o cookie do arquivo e, depois, abre o token que o navegador manda.

### Então — interface
Nada muda na tela nesta etapa. Com o N4b, os links de `/uploads` e `/imagens` deixam de levar `?access=<sessão>`: a URL copiada, o print, o histórico e o registro do proxy ficam sem segredo nenhum.

### Então — servidor e persistência
- O token é `fa1.<base64url>`: a credencial, o tipo (`professor`, `aluno` ou `previa`), o escopo e as horas de emissão e de vencimento, cifrados com AES-256-GCM e uma chave aleatória que nasce a cada início do processo (como o `TOKEN_SECRET` do `utils/paginaWeb.js`). Nada vai para o banco.
- Prazo padrão de 30 min (`FILE_ACCESS_TTL_MS`); quem sela pode dar outro, até 24 h.
- Escopo `'*'` = qualquer arquivo de `/uploads` e `/imagens` (sem diferença de maiúsculas, como as rotas); um escopo de arquivo (`/uploads/a.pdf`) só abre nele, e um de pasta (`/imagens/fecop/`) só no que está dentro dela. Caminho com barra invertida, barra codificada (`%2f`, `%5c`) ou caractere de controle (cru ou codificado) nunca abre: o `..` entre eles não seria visto como segmento (a entrega de hoje também recusa esses nomes).
- Abrir devolve `{ credencial, tipo, escopo, emitidoEm, expiraEm }`; quem serve o arquivo aplica as mesmas conferências de hoje (`checkAdminSessionToken`, `checkStudentSessionToken`, `checkPreviewToken`).

### Segurança e bordas
- Token adulterado (qualquer caractere trocado, cortado, emendado, outro prefixo, o vetor de um com o corpo de outro, a escrita base64 não canônica), vencido (a partir do milissegundo do vencimento), de outro processo (o IClass reiniciado), de outro escopo (`/api/...`, `/pagina-web/...`, `..`, caminho fora dos arquivos) ou de outro tipo (o do aluno aberto como professor) dá `null`, sem exceção. Lixo de qualquer tipo e tamanho também.
- O token não mostra a credencial (nem em base64), e o mesmo pedido nunca dá o mesmo token (vetor novo a cada selo).
- Selar com credencial vazia ou comprida (mais de 512 caracteres), escopo inválido, tipo desconhecido, prazo fora de 1 ms a 24 h ou hora inválida é erro de quem chama (`TypeError`).

## UC-ARQUIVO-002 — Cookies de acesso a arquivo

- Estado: automatizado
- Atores: professor, aluno, professor na prévia como aluno (pelo navegador)
- Telas: nenhuma nesta etapa (cookies `HttpOnly`, que a tela não lê)
- APIs: `createFileAccessCookieMiddleware(deps)`, `fileAccessSetCookie`, `fileAccessClearCookie`, `fileAccessCookieSecure` e `parseCookies` de `backend/utils/fileAccessToken.js` (o N4b monta o middleware no `createApp`, logo depois da política de rede)
- Testes: `arquivo-acesso-token.test.js`, `arquivo-acesso-cookie.test.js`

### Dado
O navegador de um professor, de um aluno ou do professor na prévia, que faz pedidos da API com o cabeçalho de sessão de hoje.

### Quando
Chega um pedido com (ou sem) `x-admin-session`, `x-session-token` ou `x-preview-session`.

### Então — interface
Nada muda na tela.

### Então — servidor e persistência
- Um cookie por tipo: `iclass_arq_prof`, `iclass_arq_aluno` e `iclass_arq_previa`, cada um em dois `Set-Cookie` com o mesmo token selado: `Path=/uploads` e `Path=/imagens` (nunca `Path=/`), `HttpOnly`, `SameSite=Strict`, `Max-Age` do prazo (1800) e `Secure` sempre no modo servidor (no modo local, só no pedido que chegou cifrado; o cabeçalho do proxy não conta no modo local). Nenhum outro cookie: a API, a apostila `.md` e as páginas não recebem cookie nenhum do IClass.
- Memória das entregas: como o cookie só vai para `/uploads` e `/imagens`, o pedido da API não mostra o que o navegador guarda. O middleware lembra, por sessão (chave = HMAC do tipo, da conexão cifrada ou não e da credencial, com outra chave aleatória do processo; a credencial não é guardada), até quando vale o último cookie que entregou. A entrega com `Secure` (pedido cifrado) e a sem ele (http, só no modo local) são lembradas em separado: o navegador não deixa uma resposta http trocar nem apagar um cookie `Secure` de mesmo nome, então a entrega por http não vale para o https, e o primeiro pedido cifrado da sessão recebe o cookie de novo. Cada middleware tem a sua memória; ela some ao reiniciar (junto com a chave dos tokens) e tem limite (`maxEntregas`, 10000 por padrão: cheia, sai o vencido e depois as entregas mais antigas, um décimo do limite de uma vez; essas sessões só recebem o cookie de novo no próximo pedido).
- A entrega só entra na memória quando a resposta com o `Set-Cookie` termina de sair (evento `finish`). Pedido cancelado antes de a resposta sair (o `usePolling` que desiste aos 10 s, F5, troca de tela, a rede do celular caindo, um de vários pedidos em paralelo cancelado) não conta: o próximo pedido com a mesma sessão entrega de novo. Também não conta a resposta em que a rota trocou o `Set-Cookie` inteiro (no `res.setHeader` ou no próprio `res.writeHead`).
- Pedido com a sessão válida: recebe o cookie do tipo quando a sessão mudou (sessão que o middleware ainda não entregou) ou quando falta menos da metade do prazo; com folga, nenhum `Set-Cookie` daquele tipo, seja na API, na apostila `.md` ou em qualquer outro caminho. No download de `/uploads` ou `/imagens` com o cabeçalho, o próprio cookie do pedido vale mais que a memória (e a acerta).
- Navegador compartilhado (computador da sala): o pedido com a sessão de aluno válida, sem `x-admin-session` e sem `x-preview-session`, apaga na mesma resposta os cookies `iclass_arq_prof` e `iclass_arq_previa` (os dois caminhos de cada); o pedido com a sessão de professor válida, sem `x-session-token`, apaga o `iclass_arq_aluno`. O pedido da prévia não apaga o do professor (a aba do painel continua aberta ao lado). Nessas regras, o cabeçalho de outro tipo com sessão inválida (lixo, vencida, encerrada) conta como ausente: o aluno que manda também um `x-preview-session` lixo apaga o cookie de professor do mesmo jeito; só a conferência que deu erro segura (não se sabe). Assim o professor que esqueceu de sair não empresta a credencial ao aluno que entra depois: desde o primeiro pedido do aluno, só a credencial dele vai nos arquivos. Com o N4b, o login e o Sair (`/api/session/logout`, `/api/student/logout`) também vão apagar os cookies dos outros tipos.
- Pedido com a sessão inválida (vencida, encerrada, desconhecida ou com mais de 512 caracteres): os dois cookies daquele tipo são apagados (`Max-Age=0`); os dos outros tipos ficam. A sessão do pedido sai da memória e, num download de `/uploads` ou `/imagens`, também as sessões dos cookies que o pedido mostra (o navegador vai apagá-los). Se a sessão do pedido era uma que este servidor entregou, o `Max-Age=0` pode ter tirado o cookie da conta que está em uso naquele navegador (a aba esquecida de outra conta do mesmo tipo, cuja sessão acabou), e o servidor não sabe qual navegador é: o middleware esquece as entregas daquele tipo, uma vez só por sessão (ela saiu da memória), e cada sessão válida do tipo recebe o cookie de novo no próximo pedido. Isso vale para o fim de qualquer sessão entregue cuja aba ainda faça um pedido (Sair em outro aparelho, prazo, senha redefinida), não só para a aba esquecida: custa dois `Set-Cookie` a mais por pessoa do tipo, sem efeito na segurança. Cabeçalho de sessão lixo, que ele nunca entregou, não esquece mais nada: ninguém recebe o cookie de novo por causa dele.
- Resposta que leva `Set-Cookie` (entregar ou apagar) sai com `Cache-Control: private, no-store`, a menos que já tenha `no-store`: um cache na frente do modo servidor nunca guarda o cookie de uma pessoa para servir a outra. A regra vale na hora em que os cabeçalhos saem (`res.writeHead`), então também quando a rota troca o `Cache-Control` depois do middleware ou o passa ao próprio `res.writeHead` (objeto ou lista). Sem `Set-Cookie`, o `Cache-Control` da rota fica como está.
- Pedido sem cabeçalho de sessão (ou com ele vazio): nada (nem conferência, nem `Set-Cookie`, nem `Cache-Control`).
- As conferências chegam por injeção (`checkAdminSessionToken`, `checkStudentSessionToken`, `checkPreviewToken`, obrigatórias e síncronas); `isSecure`, `relogio`, `prazoMs`, `maxEntregas` e `onError` são opcionais.

### Segurança e bordas
- Erro numa conferência não derruba o pedido nem tira o cookie dos outros tipos (vai para `onError`, se houver); dependência faltando ou prazo inválido é recusado ao criar o middleware.
- Conferência que não responde na hora: função `async` (ou geradora) é recusada ao criar o middleware, com o nome da conferência na mensagem; a função comum que devolver uma Promise vira erro claro no `onError` ("... devolveu uma Promise ...") e aquele tipo fica sem `Set-Cookie` no pedido (nem entrega, nem apaga: nada de apagar o cookie a cada pedido em silêncio); a Promise rejeitada não sobra sem tratamento.
- O cabeçalho `Cookie` é lido por um leitor próprio: pares na ordem em que vieram, repetidos guardados, aspas em volta tiradas, valor sem decodificar; par sem `=`, nome fora do formato e valor de mais de 4 KB ficam de fora; no máximo 32 KB e 500 pares (outros programas no mesmo endereço também mandam cookies: o cookie não separa portas); `__proto__` não polui nada.
- O valor do `Set-Cookie` só aceita os caracteres do token: nada de `;`, quebra de linha ou espaço.
- Limite conhecido: se o navegador perder o cookie sem o servidor ver (apagado à mão; outro IClass no mesmo endereço em outra porta gravou o seu, já que o cookie não separa portas; a rede caiu depois de a resposta sair do servidor; ou outra conta, aberta ao mesmo tempo em outra aba do mesmo navegador, apagou o cookie), o pedido da API não mostra isso; o cookie volta no próximo download com o cabeçalho ou na renovação da metade do prazo (até 15 min). O N4b fecha isso pela tela: quando uma imagem ou arquivo falhar, a tela pede um arquivo de `/uploads` com o cabeçalho (o download acerta a memória e entrega o cookie).
- Limite conhecido, só no modo local com o http e o https misturados no mesmo navegador: a conta que entra por http depois de outra que usou o https (sem Sair) não consegue trocar nem apagar o cookie `Secure` da outra (regra do navegador; o download com o cabeçalho do N4b também não resolve, porque a resposta é http). As imagens dela por http ficam sem abrir até esse cookie vencer (até 30 min) ou até ela usar o https. Nada de uma conta abre como a outra: o cookie `Secure` não vai no pedido http, e no primeiro pedido cifrado da conta nova ela recebe o seu (que troca o da outra). No modo servidor isso não acontece (tudo é https).

## UC-ARQUIVO-003 — Credenciais dos cookies na entrega do arquivo

- Estado: automatizado
- Atores: professor, aluno, professor na prévia como aluno; duas contas no mesmo navegador
- Telas: imagens e arquivos das apostilas, da biblioteca e da prévia como aluno (com o N4b)
- APIs: `fileAccessCredentials(req, { vista, agora })` de `backend/utils/fileAccessToken.js` (o N4b chama no `sendControlledFile` do `server.js`)
- Testes: `arquivo-acesso-cookie.test.js`

### Dado
O navegador com os cookies de arquivo de um ou mais tipos.

### Quando
Um `<img>` ou um link do próprio site pede um arquivo de `/uploads` ou `/imagens` (sem cabeçalho de sessão).

### Então — interface
A imagem e o arquivo abrem como hoje, sem segredo na URL. Na prévia como aluno, a tela acrescenta só `vista=previa`.

### Então — servidor e persistência
- `fileAccessCredentials` devolve `[{ tipo, credencial, expiraEm }]` só num caminho de `/uploads` ou `/imagens` (em qualquer outro, `[]`), com os cookies abertos na ordem de uso: professor, aluno e, por último, a prévia (a ordem do `?access=` de hoje). Com `vista=previa` (do pedido ou dado por quem chama; repetido, vale o último), só a da prévia: sem ela, nada (nunca cai na sessão do painel).
- Por tipo, no máximo uma credencial: a do cookie que abre (o vencido, o de outro escopo, outro nome e o lixo não contam; o mesmo token repetido, ou dois tokens da mesma sessão, valem como um). O IClass grava um cookie por tipo em cada `Path`, sem `Domain`, e o navegador de verdade manda um só por nome num caminho de arquivo: mais de um valor que abre com sessões DIFERENTES do mesmo tipo, ou mais de 4 valores com cara de token, é cookie plantado, e nenhuma credencial daquele tipo vale (os outros tipos continuam). Por nome, só os 4 primeiros valores com cara de token são abertos: um cabeçalho com centenas de tokens falsos não faz cada pedido de arquivo decifrar todos (a política de rede e a entrega abrem os cookies em todo pedido de `/uploads` e `/imagens`); o lixo sem cara de token sai antes, sem decifrar e sem contar.
- Quem serve o arquivo confere cada credencial com a conferência do tipo e o acesso ao arquivo, como hoje.

### Segurança e bordas
- Presa à sessão viva: depois do Sair, de "Sair dos outros aparelhos" ou da troca de senha do professor, da conta apagada, do Sair do aluno, da conta de aluno desativada, da senha redefinida pelo professor e do fim da prévia, o cookie que o navegador ainda guarda não abre mais nada. Sem pedido da API, o cookie vence de 15 a 30 min depois do último pedido (ele só é renovado quando falta menos da metade do prazo), e daí o navegador nem o manda mais.
- Duas contas no mesmo navegador: um cookie por tipo. Sem marcador, o do professor vale antes do do aluno; o do aluno nunca passa na conferência do professor, nem posto no nome do cookie do professor. O professor que esqueceu de sair não empresta a credencial: o primeiro pedido do aluno que entra no mesmo navegador apaga os cookies de professor e da prévia (UC-ARQUIVO-002), e daí em diante o arquivo só do administrador (o backup) dá 403 e os outros abrem com a credencial do aluno (se a aba do painel ficou aberta e continua fazendo pedidos, veja o limite das abas abaixo); o pedido do professor apaga o de aluno. Dois alunos em seguida no computador da sala: o primeiro pedido da Bia troca o cookie, o navegador só manda o dela, e o cookie da Ana que saiu (copiado antes) não abre nada.
- Limite conhecido, duas contas abertas ao mesmo tempo em abas do mesmo navegador (o IClass guarda uma conta por navegador, mas a aba antiga continua com a dela na memória). O cookie é do navegador, não da aba: o `<img>` de qualquer aba leva o cookie que estiver no navegador naquela hora. Do mesmo tipo (dois alunos): fica o cookie da conta que o recebeu por último (a sessão nova); o pedido da aba antiga não o pega de volta (a memória das entregas acha que o navegador ainda tem o dela), e os arquivos das duas abas vão com o cookie da conta nova, que abre só o que essa conta abre. De tipos diferentes (professor e aluno): o pedido de cada aba apaga o cookie do outro tipo e a memória das entregas não vê isso; depois do segundo pedido de qualquer das duas, NENHUMA tem cookie, e as imagens das DUAS param até o próximo download com o cabeçalho ou a renovação da metade do prazo (até 15 min), em pingue-pongue. Quando um cookie volta (download com o cabeçalho ou renovação), as imagens das duas abas abrem com ele: a aba do aluno pode abrir com a conta do professor entrado no mesmo navegador (a ordem de hoje, professor antes do aluno), e a do professor com a do aluno (que abre menos). Nada passa para fora daquele navegador, e quem está nele já tem a aba do professor aberta; por isso o professor que deixa o painel aberto no computador da sala precisa Sair. O N4b fecha isso na tela: a aba vê que outra conta entrou neste navegador e sai, e a imagem que falhar pede um arquivo com o cabeçalho (o download entrega o cookie de novo).
- Limite conhecido, cookie plantado: quem consegue gravar cookie no navegador da vítima sem ser o IClass (um subdomínio irmão do endereço da escola, com `Domain=escola.com.br`, ou quem estava no meio de uma conexão http) pode pôr o token VÁLIDO da própria conta com um `Path` mais longo (`/uploads/c.png`), que o navegador manda antes do legítimo. Do mesmo tipo, as duas credenciais diferentes fazem o tipo não valer nada: aquele arquivo da vítima dá 401 (antes, abria com a conta plantada); os outros arquivos continuam abrindo com a dela. De outro tipo (o token de professor do próprio atacante no navegador de um aluno), vale antes do do aluno, como no navegador compartilhado, e a política de rede o conta como pedido de professor (pode dar `local-only`): o atacante só empresta o que ele mesmo já abre, e nada da vítima vaza. O prefixo `__Secure-` não fecha isso (o subdomínio irmão por https também grava `__Secure-...` com `Domain`); só o `__Host-` fecharia, e ele exige `Path=/`, que a exigência do Path só de arquivo não deixa usar. No modo servidor, o risco cai com um domínio para o IClass sem sites de terceiros nos subdomínios irmãos e com o HSTS `includeSubDomains` no domínio de cima (não só no do IClass), o que fica para o `docs/SERVIDOR.md` (N8/N9).
- Limite conhecido, link vindo de outro site: pelo `SameSite=Strict`, o link de `/uploads` ou `/imagens` clicado em outro site (Gmail na web, WhatsApp Web, Google Classroom, comuns nas aulas online do modo servidor) chega sem o cookie, mesmo com a pessoa entrada; o endereço digitado na barra e o link dentro do IClass levam. Com o N4b ligado, a navegação sem credencial deve receber uma página simples com o botão "Abrir o arquivo" (o clique já é do próprio site e leva o cookie), não o 401 em JSON.
- A API, a apostila `.md`, as páginas, a raiz e a apostila web isolada (`/pagina-web/...`, AG9c) não recebem cookie nenhum do IClass. Além do `Path`, o iframe da apostila web tem sandbox sem `allow-same-origin` (origem opaca), e o navegador não manda cookie `SameSite=Strict` no pedido de uma origem opaca. A conferência com o navegador de verdade fica no N4b.

## UC-ARQUIVO-004 — Política de rede conta o cookie de professor

- Estado: automatizado
- Atores: professor em outro aparelho, visitante pela internet no modo servidor
- Telas: arquivos de `/uploads` e `/imagens`
- APIs: `isInstructorRequest` e `createNetworkPolicy` de `backend/utils/networkPolicy.js`
- Testes: `arquivo-acesso-rede.test.js`

### Dado
Um arquivo de `/uploads` ou `/imagens` pedido com o cookie `iclass_arq_prof`, sem cabeçalho de sessão (como o `<img>` faz).

### Quando
O pedido passa pela política de rede (antes dos arquivos).

### Então — interface
Na regra "só o computador do IClass", o arquivo pedido de outro aparelho com o cookie de professor não abre (como o `?access=` de professor hoje).

### Então — servidor e persistência
- O cookie de professor que abre (`fileAccessCredentials`) e cuja sessão passa no mesmo `checkAdminSessionToken` faz do pedido um pedido de professor: 403 `{ adminAccess: 'local-only' }` de outro aparelho na regra 'local'; no modo servidor, 403 `{ adminAccess: 'https-required', httpsUrl: <endereço público> }` por http (também com `X-Forwarded-Proto: http`), e pela conexão segura passa. Na regra padrão, passa como hoje.
- Até o N4b, a entrega do arquivo ainda não lê o cookie: depois da política, o arquivo sem cabeçalho nem `?access=` continua pedindo autenticação.

### Segurança e bordas
Não contam: o cookie do aluno (também posto no nome do professor), o da prévia (mesmo com a sessão do professor dentro), o vencido, o de outro processo, o adulterado, o de outro nome, o da sessão encerrada, dois cookies de professor que abrem com sessões diferentes (cookie plantado: a entrega também não usaria nenhum), o pedido com `?vista=previa` (a entrega usaria só a prévia, como o `?access=` da prévia hoje), qualquer caminho fora de `/uploads` e `/imagens` e o caminho com barra invertida, barra codificada ou caractere de controle (a entrega também não usaria o cookie ali). O Sair do professor continua passando sempre.
