# IClass num servidor alugado: a partida no modo servidor (N1b)

Fase 4, trilha N, subetapa N1b (depois da J0): o `backend/server.js` passa a ligar o modo servidor de `backend/utils/serverMode.js` (N1a). O que muda conforme o modo ao abrir a porta (recusa da configuração errada, host de escuta, http simples sem a CA local, tempos do servidor HTTP, nome na rede desligado, vigia de rede) mora em `backend/utils/serverStart.js`, extraído só de dentro do `startServer` (o que fica fora dele no `server.js`, como o `listenWithRetry`, o `startNameService` e o vigia de rede, não mudou); o `server.js` ficou com os pontos marcados "trilha N" (o `applyToApp` no `createApp`, logo depois da política de rede, e a partida no `startServer`) e com menos linhas que antes. Entram também os ajustes leves da revisão de segurança do N1a: o endereço público só de site de verdade, a mensagem da recusa sem a consulta nem o `#`, e por http todo GET/HEAD fora da API e dos arquivos indo para o endereço público. As rotas de configuração (`backend/routes/setupMode.js`) deixam de confiar no loopback no modo servidor.

Os casos 001 a 004 (configuração, recusa, proxy e política de rede) estão em `servidor.md`. No modo local nada disso muda: o UC-SERVIDOR-008 sobe o servidor de verdade e confere. Da revisão de segurança do N1b vieram o UC-SERVIDOR-011 (no modo servidor, as senhas erradas de um visitante não trancam a conta para quem entra de outro endereço; `backend/utils/loginGuard.js`) e o `instalar.sh` com as mesmas regras de nome do UC-SERVIDOR-005.

## UC-SERVIDOR-005 — Endereço público de verdade e recusa no boot do servidor de verdade

- Estado: automatizado
- Atores: quem instala o servidor (o Alan, pelo instalador ou editando `/etc/iclass/iclass.env`)
- Telas: console e registro do sistema (`journalctl -u iclass`)
- APIs: `bootRefusal(env)` e `serverConfig(env)` de `backend/utils/serverMode.js`; `refuseBadServerMode()` de `backend/utils/serverStart.js`, chamado no começo do `startServer`; `dominio_valido` e `dominio_interno` do `scripts/servidor/instalar.sh`
- Testes: `modo-servidor-partida.test.js`, `modo-servidor-ponta-a-ponta.test.js`, `servidor-dominio-alinhado.test.js`

### Dado
`ICLASS_MODO=servidor` e uma configuração errada: `ICLASS_URL_PUBLICA` faltando ou que não é um site de verdade, `ICLASS_HOST` fora do loopback, `TEST_MODE=1`, ou um `ICLASS_MODO` que não existe.

### Quando
O IClass liga (`node backend/server.js`, pelo supervisor e pela unidade `iclass.service`).

### Então — interface
- O console mostra "⛔ O IClass não foi ligado: a configuração tem um problema.", um problema por linha dizendo o que fazer, onde corrigir (`/etc/iclass/iclass.env`) e o comando para ligar de novo (`sudo systemctl restart iclass`).
- `ICLASS_URL_PUBLICA` que aponta para o próprio servidor (`localhost`, `*.localhost`, `127.x`, `0.0.0.0`, `0`, `::1`, também escrito como `2130706433` ou `0x7f.1`): "... aponta para o próprio servidor (localhost, 127.x ou 0.0.0.0), e os alunos não chegam por ele. Use o endereço do site que os alunos vão abrir, como https://iclass.escola.com.br".
- Nome que não é de site (`*`, `_`, `$`, IPv6, `..`, ponto no começo ou no fim, nome sem ponto como `https://iclass`, hífen na ponta do rótulo, rótulo com mais de 63 letras): "... não tem um nome de site válido. Use o nome completo do site, só com letras, números, pontos e hífens (sem "*", sem espaço, sem ponto no começo ou no fim e sem ".."), como https://iclass.escola.com.br".
- `localhost.localdomain` também aponta para o próprio servidor.
- Endereço só de dentro de uma rede (nome terminado em `.local`, `.localdomain`, `.lan`, `.internal`, `.intranet`, `.corp` ou `.home.arpa`, e o `.invalid`, que nunca existe; IP de rede interna `10.x`, `172.16.x` a `172.31.x`, `192.168.x`, a faixa das operadoras `100.64.x` a `100.127.x`, link local `169.254.x`, a dos protocolos `192.0.0.x`, a de medição `198.18.x` e `198.19.x`, multicast, reservado e `255.255.255.255`): "... é um endereço só de dentro de uma rede ou que não existe na internet (...), e os alunos de casa não chegam por ele. Use o endereço do site na internet, como https://iclass.escola.com.br"; entre os parênteses, a mensagem cita os finais de nome (com o `.invalid`), as redes internas e os IPs reservados (`192.0.0.x`, `198.18.x` e os de `224.x` em diante). Ninguém chega por eles pela internet, e o Let's Encrypt não dá certificado para eles.
- Porta 0: "... tem a porta 0, que não existe. Tire a porta (o https usa a 443) ou escreva a porta certa, como https://iclass.escola.com.br:8443". Porta 80 (também `:080`): "... tem a porta 80, que é a do http (o https usa a 443). ...".
- No Windows (o computador da escola, onde a recusa só vem de um `ICLASS_MODO` errado), o rodapé diz antes onde ficam as variáveis ali ("Editar as variáveis de ambiente do sistema", pelo menu Iniciar: apagar `ICLASS_MODO` ou usar `ICLASS_MODO=local`); o caminho do servidor alugado continua no fim.
- O valor do endereço aparece até o primeiro `?` ou `#` (também escritos como `%3F` e `%23`), com a marca `?...`, `#...` ou `%3F...` no lugar do resto (a consulta e o fragmento podem levar um código de acesso); com `@` (usuário e senha), o valor não aparece.

### Então — servidor e persistência
- O processo sai com o código 2 (configuração): o supervisor não tenta de novo e a unidade do systemd também não (`RestartPreventExitStatus=2`).
- A porta não chega a abrir, a pasta `tls` (CA local) não é criada e o token da rota de controle (`runtime/control.token`) não é gravado.
- Continuam valendo os nomes de verdade: com acento (vira `xn--`), com hífen no meio, IP público (também `172.15.x`, `172.32.x`, `100.63.x`, `192.0.1.x`, `198.17.x` e `198.20.x`, fora das faixas internas), nome que só contém "local", "corp" ou "intranet" num pedaço (`local.escola.com.br`, `iclass.corporativo.com.br`, `intranet.escola.com.br`), porta escolhida (`:8080`, `:8443`, `:65535`). Os nomes de exemplo de documentação (`.test`, `.example`) passam: o Caddy não consegue o certificado para eles e o erro aparece na hora.

### Segurança e bordas
Modo local e servidor bem configurado não são recusados. Um `ICLASS_MODO` com erro de digitação dá só esse problema.

O instalador (`instalar.sh --dominio`, revisão 3 do N1b) segue as mesmas regras: o nome que ele aceita o IClass também aceita (o teste roda as funções do instalador e o `serverConfig` com a mesma lista). Nome terminado em `.local`, `.localdomain`, `.lan`, `.internal`, `.intranet`, `.corp`, `.home.arpa`, `.invalid` ou `.localhost` é recusado antes de instalar qualquer coisa, com o código 2: "... é um nome só de dentro de uma rede ou que não existe na internet (...): os alunos de casa não chegam por ele, e o certificado HTTPS não sai. Use o endereço do site na internet, como iclass.escola.com.br." (Antes, a instalação ia até o fim, o `iclass.service` saía com 2 e o instalador só dizia que o IClass não respondeu.) Exceção conhecida: um rótulo `xn--` inventado, que não é punycode de verdade, passa no instalador e o IClass recusa no boot.

## UC-SERVIDOR-006 — Partida conforme o modo (serverStart.js)

- Estado: automatizado
- Atores: o próprio IClass ao ligar
- Telas: nenhuma
- APIs: `refuseBadServerMode`, `listenHost`, `createListener`, `startNameService` e `watchesLocalNetwork` de `backend/utils/serverStart.js`; `serverMode.applyToApp(app)` no `createApp` do `server.js`
- Testes: `modo-servidor-partida.test.js`

### Dado
O modo do processo (`ICLASS_MODO`) e o que o `startServer` recebe.

### Quando
O `startServer` abre a porta e liga o nome na rede; o `createApp` monta o app.

### Então — interface
Nada muda na tela.

### Então — servidor e persistência
- Modo servidor: escuta sempre no loopback da configuração (`127.0.0.1`, ou `::1` com `ICLASS_HOST=::1`), mesmo que quem chama peça `0.0.0.0`; servidor `http` simples (sem a porta dupla http e https e sem criar a CA local em `DATA_DIR/tls`; o `createListener` não avisa que o https não pôde ser preparado, porque nem tenta, e não passa material de TLS para o aviso de CA refeita), com `keepAliveTimeout` 130000, `headersTimeout` 135000 e `requestTimeout` 3600000; nome na rede desligado com o motivo `modo-servidor`, mesmo com `ICLASS_MDNS=1`: o `startNameService` do `server.js` nem é chamado, o responder mDNS não abre a porta UDP e trocar o nome em Sistema → Rede também não liga o anúncio (o nome configurado continua no estado); sem o vigia de rede de 30 s (que criaria a CA local).
- A faixa do console (`printBanner`) ainda é a do modo local: mostra "⚠️ Conexão segura indisponível.", o IP da rede com `https://` em "Para os alunos", "Painel do professor: ... também nos outros aparelhos da rede, sem conexão segura" e o lembrete de liberar a porta TCP no Firewall do Windows. No modo servidor nada disso vale (o painel só abre pelo https do endereço público, e quem abre as portas é o ufw do servidor). Trocar pela URL pública é do N3 (endereço público na faixa, no QR e no endereço da sala).
- O `createApp` liga sozinho o trust proxy do loopback (`app.get('trust proxy') === 'loopback'`): o `X-Forwarded-Proto: https` do proxy de loopback vale como conexão segura.
- Modo local: o mesmo de antes. Host pedido pelos testes, `ICLASS_HOST` ou `0.0.0.0`; porta dupla com a CA local (o material vai para o aviso de CA refeita, como antes); tempos padrão do Node; nome na rede pelo `startNameService` de sempre do `server.js`; trust proxy desligado.

## UC-SERVIDOR-007 — Servidor de verdade atrás de um proxy https

- Estado: automatizado
- Atores: professor, aluno, visitante da internet
- Telas: login do professor e do aluno, painel, `/sistema`
- APIs: `POST /api/session/admin-login`, `GET /api/admin/whoami`, `GET /api/connection`, `GET /api/admin/network-settings`, `POST /api/student/login`, `GET /api/health`
- Testes: `modo-servidor-ponta-a-ponta.test.js`

### Dado
O `server.js` de verdade num processo filho com `ICLASS_MODO=servidor`, `ICLASS_URL_PUBLICA=https://iclass.escola.test` e sem `ICLASS_HOST`, atrás de um proxy https de teste no papel do Caddy (`test/backend/fixtures/proxyHttpsTeste.js`: repassa para `127.0.0.1:<porta>` com `X-Forwarded-Proto`, `X-Forwarded-Host` e `X-Forwarded-For` com o IP do visitante, jogando fora o `X-Forwarded-For` forjado, ou acrescentando no fim dele).

### Quando
Professor e aluna entram pelo https do proxy; depois tentam pelo http do proxy e direto no IClass.

### Então — interface
- Pelo https: o professor entra e usa o painel (`whoami`), a conexão aparece segura (`secure: true`, `thisComputer: false`, `tlsAvailable: true`, `httpsUrl` = endereço público), o nome na rede aparece desligado com o motivo `modo-servidor`, e a aluna entra.
- Pelo http (o proxy mal configurado, ou alguém no próprio servidor que fala direto com a porta do IClass sem mandar `X-Forwarded-Proto: https`): o login do professor e o da aluna recebem 403 `https-required` com o endereço público; a sessão aberta pelo https não serve por http; `/sistema`, `/foo.bar` e `/aluno?x=1` vão para o endereço público com o mesmo caminho (302). O `/api/health` responde por http.

### Então — servidor e persistência
- Os registros de entrada (`loginLogs`) guardam o IP do visitante que o proxy mandou (`203.0.113.77`, e `198.51.100.23` com o proxy que acrescenta no fim), nunca o `127.0.0.1` do proxy nem o `6.6.6.6` forjado.
- A porta do IClass só fala http (aperto de mão TLS recusado), só no loopback (o IP da rede da máquina não abre) e a pasta `tls` não existe. A resposta leva `Keep-Alive: timeout=130`.
- O servidor sobe sem o vigia de rede de 30 s (o timer `network-watch` não é registrado; o filho do teste diz os timers da partida na linha `@@timers`): no modo servidor ele criaria a CA local em `DATA_DIR/tls` na primeira volta.

### Segurança e bordas
O trust proxy do loopback confia em todo processo do próprio servidor (é assim que o Caddy fala com o IClass). Quem já entrou no servidor (SSH) e fala direto com a porta do IClass pode mandar `X-Forwarded-Proto: https` e `X-Forwarded-For` à vontade: passa como conexão segura e escolhe o IP que vai para os registros e para o limite por IP (o atraso por conta continua). É o limite do desenho; para fechar, só um socket Unix ou um segredo combinado com o Caddy.
- O `SIGTERM` desliga com o código 0.

## UC-SERVIDOR-008 — Modo local sobe como antes

- Estado: automatizado
- Atores: professor no computador da escola
- Telas: nenhuma (console)
- APIs: `GET /api/health`, `GET /api/connection`
- Testes: `modo-servidor-ponta-a-ponta.test.js`

### Dado
O `server.js` de verdade num processo filho sem `ICLASS_MODO`, com o nome na rede ligado para o teste (`ICLASS_MDNS=1`, pacotes para um socket do teste).

### Quando
O IClass liga.

### Então — interface
O banner mostra "Nome na rede: http://iclass.local:<porta> (ativo)".

### Então — servidor e persistência
- http e https na mesma porta, com a CA local gravada em `DATA_DIR/tls` (o https confere com essa CA); o vigia de rede de 30 s ligado (timer `network-watch`); o nome na rede é anunciado; escuta em todos os endereços (o IP da rede da máquina abre); tempos padrão do Node (`Keep-Alive: timeout=5`).
- O loopback continua sendo "este computador" e o `X-Forwarded-Proto` não vale; `/foo.bar` não é redirecionado.
- O `SIGTERM` desliga com o código 0.

## UC-SERVIDOR-009 — Rotas de configuração sem confiar no loopback no modo servidor

- Estado: automatizado
- Atores: visitante da internet (atrás do proxy, sempre do loopback)
- Telas: `/primeiro-acesso`, acesso rápido local do login
- APIs: `GET /api/setup/state`, `POST /api/setup/first-admin`, `POST /api/setup/quick-session`, `POST /api/setup/admin-session`; `isSetupComputer` e `isSetupLoopback` de `backend/routes/setupMode.js`
- Testes: `modo-servidor-partida.test.js`

### Dado
O modo servidor, uma instalação nova (só a `admin@local` do bootstrap) e, no caso do acesso rápido, o modo setup local ligado com o token certo.

### Quando
Um pedido chega do loopback (o que todo pedido faz atrás do Caddy), com o `Host` `localhost`.

### Então — interface
- `GET /api/setup/state` responde `{ primeiroAcesso: false, esteComputador: false }`.
- `POST /api/setup/first-admin` recebe 403 `setup_other_device`, e nada é criado. O texto não manda abrir o `http://localhost` "neste computador" (no servidor alugado ninguém abre o IClass no computador dele): "No servidor alugado, o primeiro acesso é pela tela de entrada: use a conta admin@local com a senha temporária do arquivo bootstrap-admin.txt, na pasta de dados do servidor (o docs/SERVIDOR.md mostra como ler), e escolha a senha nova." No modo local, o outro aparelho continua recebendo o texto de sempre, com o `http://localhost`.
- `POST /api/setup/quick-session` e `POST /api/setup/admin-session` com o token certo recebem 403 "Acesso permitido somente neste computador.", sem sessão nenhuma.

### Então — servidor e persistência
No modo local, o loopback continua sendo este computador (o primeiro acesso e o modo administrativo local funcionam como antes). O primeiro acesso próprio do modo servidor (código de uso único) é do N2; até lá vale a conta `admin@local` com a senha do `bootstrap-admin.txt` (passo 6 do `docs/SERVIDOR.md`).

## UC-SERVIDOR-010 — Por http, tudo o que não é API nem arquivo vai para o endereço público

- Estado: automatizado
- Atores: visitante que abre o IClass por http
- Telas: todas
- APIs: política de rede do modo servidor (`isServerModeRedirect` em `backend/utils/networkPolicy.js`)
- Testes: `modo-servidor-partida.test.js`

### Dado
O modo servidor e um pedido sem cifra (o proxy mandou `X-Forwarded-Proto: http`, ou o pedido veio direto ao IClass).

### Quando
O pedido é GET ou HEAD fora de `/api`, `/assets`, `/uploads` e `/imagens`.

### Então — interface
302 para o endereço público com o mesmo caminho e consulta, `Cache-Control: no-store`: também caminho com `.` ou `..` depois de `/api`, `/uploads`, `/imagens` ou `/assets`, cru ou codificado (`/api/../index.html`, `/api/..%2findex.html`, `/API/%2E%2E/index.html`, `/api/..\index.html`, `/uploads/../index.html`, `/api/./health`), que o `express.static` desfaria e entregaria um arquivo do app por http; nome com ponto (`/foo.bar`, `/favicon.ico`, `/robots.txt`, `/.env`), `/data.js`, a apostila `.md`, `/iclass-ca.crt`, `/iclass-licencas.txt`, a apostila web (`/pagina-web/...`), barra codificada e caminho estranho (`/%2e%2e/x`, `//evil.com/x.js`, `/\evil.com/a.b`), sempre no endereço público. Nomes que só começam parecido (`/APIS`, `/apix`, `/assetsx`, `/uploadsx`, `/imagens.png`) também vão, e os prefixos com maiúsculas (`/API`, `/API/NAO`, `/Api/x`, `/UPLOADS`, `/Uploads/`, `/IMAGENS`, `/Imagens/`, `/ASSETS/x.js`): o fallback do SPA compara o caminho como chegou, e eles cairiam no `index.html` por http. Nenhum GET/HEAD por http chega ao `index.html` no modo servidor.

### Então — servidor e persistência
A API (`/api` e `/api/...`, em minúsculas, como o app chama), os pedaços do app em `/assets` e os arquivos de `/uploads` e `/imagens` seguem como antes (a API do professor e a entrada do aluno recebem o 403 do contrato 9). Pela conexão segura nada é redirecionado; outros métodos (POST) não viram redirecionamento; no modo local nada muda.

## UC-SERVIDOR-011 — Senhas erradas de um visitante não trancam a conta para quem entra de outro endereço

- Estado: automatizado
- Atores: professor e aluno que entram pela internet; quem tenta adivinhar ou trancar a conta de outro
- Telas: `/login` (professor e aluno), selo "Login em espera" em Alunos e Contas
- APIs: `POST /api/session/admin-login`, `POST /api/student/login` (e a senha atual da troca de senha); `check` e `recordFailure` de `backend/utils/loginGuard.js` com `{ address }`, chamados por `backend/utils/passwordLogin.js`
- Testes: `modo-servidor-login-espera.test.js`, `modo-servidor-ponta-a-ponta.test.js`

### Dado
O modo servidor (o IClass na internet, atrás do Caddy) e o atraso progressivo por conta do login (H5b, decisão 6 do Alan: da 5.ª senha errada seguida a conta espera 30 s, 1, 2, 4, 8 e 15 min, sem trava definitiva). Revisão de segurança do N1b: com a espera valendo para a conta inteira, qualquer pessoa na internet trancava o login de qualquer conta com 5 senhas erradas e renovava a espera com 1 pedido por vez; até a senha certa vinda de casa recebia 429.

### Quando
Alguém erra a senha de uma conta 5 vezes de um endereço (o IP do visitante, que o Caddy manda no `X-Forwarded-For`) e o dono da conta entra de outro.

### Então — interface
- Do endereço que errou: 429 `loginDelayed` com o tempo de espera, como antes (nem a senha certa é conferida).
- De um endereço que não errou a senha desta conta na sequência: a senha é conferida. A certa entra (200) e zera a conta; a errada recebe 401, conta mais uma falha (a espera cresce) e põe o endereço na lista.
- O selo "Login em espera" e o "Liberar login" do professor continuam como antes.

### Então — servidor e persistência
- A lista guarda o IPv4 inteiro (também escrito como `::ffff:1.2.3.4`) e o IPv6 pelo bloco /64 (o de uma casa ou de um aparelho: trocar o fim do endereço não escapa da espera). Fica só na memória, junto com a conta, e some com ela (senha certa, "Liberar login", 24 h sem falha).
- Até 20 endereços por sequência: com a lista cheia (muitos endereços tentando a mesma conta, cara de ataque espalhado), a espera volta a valer para todos, como no modo local. Quem tenta adivinhar ganha no máximo 20 conferências a mais por sequência.
- Endereço desconhecido espera como antes. Os registros (`loginLogs`) guardam o IP de cada tentativa (`throttled` do endereço que errou, `success` do outro).
- No modo local nada muda: a espera vale para a conta inteira e a lista nem é guardada.

### Segurança e bordas
- Na sala de aula, a turma inteira sai pelo mesmo IP da escola: quem errou a senha de um colega na sala deixa o colega esperando na sala (como no modo local), mas não em casa.
- Um ataque espalhado com mais de 20 endereços (ou um bloco IPv6 maior que /64 com mais de 20 blocos /64) ainda deixa a conta esperando para todos, como antes; o professor libera pelo "Liberar login". Quem tem acesso ao próprio servidor pode forjar o `X-Forwarded-For` direto na porta (limite do desenho, UC-SERVIDOR-007) e ganhar até as mesmas 20 conferências.
