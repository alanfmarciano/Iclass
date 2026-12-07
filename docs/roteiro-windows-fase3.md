# Roteiro do Windows: fases 2 e 3 (IClass 3.1.0)

O roteiro único da sessão no computador do Alan, com o pacote **IClass-3.1.0-windows-x64.zip**. Junta o roteiro da fase 2 (seções 0 a 12, que nunca rodaram no Windows), as conferências da fase 3 (C-WIN-1 a 7 das tarefas, P5 da comunicação, os seis itens das provas, P2 e P4 das notas e da secretaria, as notas do instalador e do launcher) e a mudança da pasta do Alan para `C:\IClass` (pergunta P-F5). Cada item aparece uma vez só, na ordem em que se faz no dia. No fim, a lista do que só se confere no Windows aponta para os itens.

Cada item tem **Fazer** e **Deve acontecer**. Anote o resultado de cada um (ok, ou o que aconteceu de diferente, com print do console, o fim de `dados\logs\servidor.log` ou de `crash.log`, ou a resposta de `/api/health`). O que for diferente do esperado e não estiver marcado como "decidir na sessão" é defeito: anote e siga, a não ser que o item diga que bloqueia.

Regras do dia: um dia sem aula e sem prova aberta ou pausada; só um IClass ligado por vez (todos usam a porta 3000, menos a cópia de teste, que usa a 3210); nunca `taskkill /f` com prova em andamento; o `ligarIclassV3.bat` e o `.gitattributes` só mudam numa entrega própria, testada aqui (seção 12); nenhum arquivo dentro de `D:\Google Drive\AppsComIA\Iclass` é editado.

---

## 0. Antes do dia

0.1. **Fazer:** confirmar com o Alan a resposta da P-F5 ("Podemos mudar o seu IClass da pasta de hoje para C:\IClass na sessão do Windows?"). **Deve acontecer:** com "sim", a seção 4 instala o pacote em `C:\IClass` trazendo os dados da pasta de hoje; com "não", a seção 4 fica para outro dia e a sessão faz só as seções 1 a 3 e as partes da 5 a 11 que dão para fazer na cópia de teste.

0.2. **Fazer:** levar o pacote `IClass-3.1.0-windows-x64.zip` e o `IClass-3.1.0-windows-x64.zip.sha256` num pendrive (ou baixar no dia). Levar também: um pendrive formatado em exFAT e um HD externo, dois celulares (um Android com Chrome e um iPhone com Safari) e, se der, mais aparelhos de alunos; o arquivo da logo da escola e a imagem da assinatura do diretor (PNG ou JPG, nome sem espaço nem acento); a planilha de alunos exportada do sistema da rede, sem mexer nela; um arquivo GIFT exportado do Moodle da escola, se houver; os backups antigos do Alan (JSON, ZIP do formato 1 e os da fase 1). **Deve acontecer:** tudo à mão antes de começar; o Edge, o Excel (ou o LibreOffice, ou o Google Planilhas pelo navegador) e o Outlook ou o Google Agenda funcionando no computador.

---

## 1. Antes de mexer (com o IClass antigo, na pasta de hoje)

1.1. **Fazer:** conferir que não há prova aberta nem pausada e que nenhum aluno está usando o IClass. Anotar a versão (`node -v`) e o caminho real da pasta (`D:\Google Drive\AppsComIA\Iclass`). **Deve acontecer:** nenhuma prova em andamento; `node -v` dá 20.19 ou mais (é o Node da pasta antiga; o pacote traz o próprio Node 22).

1.2. **Fazer:** com a versão antiga ainda ligada, baixar as planilhas que servem de régua do "antes": em **Resultados** > **Quadro de notas** de uma turma com notas, **Exportar planilha (CSV)** e guardar como `quadro-antes.csv`; na **Chamada** da mesma turma, **Exportar CSV** e guardar como `presenca-antes.csv` (anotar a data da primeira e da última linha). Em **Sistema** > **Backup**, anotar se há **destino externo** (pendrive, HD ou pasta) e qual é. **Deve acontecer:** os dois arquivos salvos fora da pasta do IClass (por exemplo em `Documents`), o destino externo anotado.

1.3. **Fazer:** fazer o backup do jeito de hoje (opção **[7]** do `ligarIclassV3.bat`) e desligar o IClass antigo (opção **[2]**). **Deve acontecer:** o backup termina e nenhum `node.exe` do IClass fica rodando (`tasklist /FI "IMAGENAME eq node.exe"`).

1.4. **Fazer:** como a pasta de hoje está no Google Drive, conferir no Google Drive para computador que a pasta `Iclass` está **disponível off-line** (botão direito > Acesso off-line > Disponível off-line) e que não há sincronização pendente. **Deve acontecer:** todos os arquivos de `data\`, `content\` e `cursos_arquivados\` estão no disco (nenhum só "na nuvem"); sem isso, a cópia dos passos seguintes pode sair incompleta.

1.5. **Fazer (cópia guardada, uma vez, com o IClass antigo desligado):** no PowerShell:

```powershell
$antigo   = "D:\Google Drive\AppsComIA\Iclass"
$guardada = "$env:USERPROFILE\Documents\iclass-copia-antes"
New-Item -ItemType Directory -Force $guardada | Out-Null
foreach ($p in 'data', 'content', 'cursos_arquivados') { if (Test-Path "$antigo\$p") { Copy-Item -Recurse "$antigo\$p" "$guardada\$p" } }
(Get-ChildItem -Recurse "$antigo\data" | Measure-Object -Sum Length).Sum; (Get-ChildItem -Recurse "$guardada\data" | Measure-Object -Sum Length).Sum
```

**Deve acontecer:** os dois números iguais. Guardar também, fora do computador, uma cópia da pasta `data\` inteira. A `iclass-copia-antes` nunca é usada direto: cada rodada de teste trabalha numa cópia dela (3.1).

---

## 2. O pacote

2.1. **Fazer:** conferir o pacote antes de abrir:

```powershell
(Get-FileHash .\IClass-3.1.0-windows-x64.zip -Algorithm SHA256).Hash.ToLower()
Get-Content .\IClass-3.1.0-windows-x64.zip.sha256
```

**Deve acontecer:** o mesmo número nas duas linhas (o `.sha256` também traz o nome do arquivo). Número diferente: não usar o pacote.

2.2. **Fazer:** clicar com o botão direito no ZIP > **Extrair tudo** para `Downloads\IClass-3.1.0` (não rodar nada de dentro do ZIP). Conferir a marca da internet: `Get-Item .\IClass-3.1.0\node\node.exe -Stream Zone.Identifier` e o mesmo para `node_modules\sqlite3\build\Release\node_sqlite3.node`. **Deve acontecer:** a pasta tem `Instalar IClass.cmd`, `IClass.cmd`, `Guia de instalação.html`, `node\node.exe` e `backend\`; a marca pode existir (o instalador a tira com `Unblock-File`). Caminhos internos chegam a cerca de 101 caracteres: extrair numa pasta curta evita o limite de 260 do Windows.

2.3. **Fazer:** abrir o `Guia de instalação.html` no Edge. **Deve acontecer:** requisitos (Windows 10/11 64 bits, 4 GB de memória, 2 GB livres), firewall com TCP 3000 e UDP 5353 só nas redes Privada e de domínio, o passo a passo para marcar a rede como Privada e o menu [1] a [9], [V] e [0] com os mesmos nomes do menu do IClass; acentos certos e links funcionando.

---

## 3. Ensaio numa cópia dos dados (versão nova sem instalar, porta 3210)

O IClass lê as pastas de dados de `ICLASS_DATA_DIR`, `ICLASS_CONTENT_DIR` e `ICLASS_ARCHIVE_DIR` antes do `iclass-pastas.json` e da pasta padrão, e a porta de `PORT`. Assim a versão nova sobe numa cópia, sem tocar nos dados de verdade. Os itens desta seção conferem que os dados do Alan passam para a 3.1.0 sem mudar nada.

3.1. **Fazer (antes de cada rodada):** uma cópia de trabalho nova, e desligar o destino externo anotado em 1.2 (pendrive ou HD: desconectar; pasta: `Rename-Item "<pasta>" "<pasta>-pausa"`), para os backups da cópia não se misturarem com os de verdade:

```powershell
$teste = "$env:USERPROFILE\Documents\iclass-teste"
if (Test-Path $teste) { Remove-Item -Recurse -Force $teste }
Copy-Item -Recurse "$env:USERPROFILE\Documents\iclass-copia-antes" $teste
```

**Deve acontecer:** `iclass-teste` com `data`, `content` e `cursos_arquivados`; o destino externo fora do alcance.

3.2. **Fazer:** subir a versão nova na cópia, com o IClass antigo desligado:

```powershell
cd "$env:USERPROFILE\Downloads\IClass-3.1.0"
$env:ICLASS_DATA_DIR    = "$teste\data"
$env:ICLASS_CONTENT_DIR = "$teste\content"
$env:ICLASS_ARCHIVE_DIR = "$teste\cursos_arquivados"
$env:PORT = "3210"
.\node\node.exe backend\supervisor.js
```

**Deve acontecer**, no console (guardar o texto):
- `PRAGMA quick_check` antes de tudo (banco danificado sairia com código 3, sem tocar no arquivo);
- "💾 Backup antes de atualizar criado e conferido: pre-atualizacao_dados_....zip" e "🔄 Dados atualizados para a versão ...: N etapas (backup de antes: ...)", com o aviso de que a cópia no destino externo não foi feita (é o esperado, o destino está desligado);
- "Migrando histórico de digitação (N registros)..." e "... migrado em X s" (anotar o tempo; na nuvem, 2,7 s para 150 mil teclas) e "Protegendo N senha(s) no formato antigo..." uma vez só;
- "Sessões não retomadas: não há registro de quando o servidor parou" (todos entram de novo uma vez);
- o banner com "Para os alunos: http://IP:3210 (✅ Wi-Fi)", os outros adaptadores marcados ("⚠️ virtual, não use"), "Endereço seguro: https://IP:3210" (ou "⚠️ Conexão segura indisponível: <motivo>", só em português) e o lembrete do firewall;
- acentos e símbolos (🔑 ⚠️ ✅ 🔁 ⛔ 💾 🔄 🗓️) legíveis. Se o console mostrar lixo, anotar (decidir na sessão entre `chcp 65001` no `IClass.cmd` e trocar os símbolos);
- `http://localhost:3210/api/health` responde 200 em menos de 90 s (anotar o tempo total, com o backup e as migrações).

3.3. **Fazer:** abrir `http://localhost:3210` no Edge, entrar com a conta do Alan (a senha de sempre) e, em **Sistema** > **Sobre o IClass**, ler a linha **Pasta dos dados**. **Deve acontecer:** a pasta é `...\Documents\iclass-teste\data` (se aparecer a pasta de verdade, Ctrl+C e refazer 3.2); se a senha for fraca, a tela "Escolha uma senha nova"; as turmas, os alunos, as notas, as provas e as apostilas antigas aparecem com as mesmas quantidades de antes.

3.4. **Fazer:** Ctrl+C na janela e subir de novo **na mesma janela** só com a última linha de 3.2 (sem 3.1, que apagaria a cópia já atualizada). **Deve acontecer:** "Dados atualizados" não aparece de novo, nenhum backup "pre-atualizacao" novo, e **Sobre o IClass** mostra a mesma versão dos dados. Agora "🔑 Sessões retomadas: N alunos e M professores".

3.5. **Fazer:** sem ligar nenhum critério de avaliação, exportar de novo o mesmo quadro (`quadro-depois.csv`) e a presença: **Exportar CSV** abre **Exportar a presença**; trocar **De** para a data da primeira linha de `presenca-antes.csv` e **Até** para hoje, **Baixar CSV** (`presenca-depois.csv`). Comparar:

```powershell
$a = Get-Content -Encoding UTF8 .\quadro-antes.csv; $b = Get-Content -Encoding UTF8 .\quadro-depois.csv
"$($a.Count) linhas antes, $($b.Count) depois"; Compare-Object $a $b -CaseSensitive -SyncWindow 0
$a = Get-Content -Encoding UTF8 .\presenca-antes.csv
$b = Get-Content -Encoding UTF8 .\presenca-depois.csv | ForEach-Object { $_ -replace ';[^;]*$', '' }
"$($a.Count) linhas antes, $($b.Count) depois"; Compare-Object $a $b -CaseSensitive -SyncWindow 0
```

**Deve acontecer:** o mesmo número de linhas; no quadro, a única diferença é a célula de e-mail de um aluno anonimizado (antes `anonimizado-...@anonimizado.invalid`, agora vazia); na presença, nenhuma diferença depois de tirar a coluna nova **Fora da frequência**. Se a mesma turma (mesmo nome) existir em dois cursos, o arquivo novo traz só a do curso escolhido. **Qualquer nota, média ou presença diferente bloqueia a atualização** (a seção 4 não acontece).

3.6. **Fazer:** abrir a ficha de alguns alunos pelos dois caminhos: sem turma, **Gestão acadêmica** > **Alunos** (endereço `/diretorio/alu_...`); com a turma, **Gestão** > **Alunos** (endereço `/alunos/alu_...`). Abrir também um endereço antigo com o e-mail (`/diretorio/aluno@escola.com`). **Deve acontecer:** todos os alunos têm o id `alu_...`; o endereço com e-mail abre a ficha certa e troca sozinho para o id; **Boletim (PDF)** e a aba **Certificados** só existem na ficha da turma.

3.7. **Fazer:** em **Sistema** > **Backup** > **Restaurar de um arquivo**, restaurar na cópia cada backup antigo do Alan (JSON, ZIP do formato 1, os da fase 1, o ZIP feito em 1.3 pelo `ligarIclassV3.bat` e um backup automático da própria cópia), um de cada vez, digitando **RESTAURAR**. Antes de cada um, ler a prévia. **Deve acontecer:** a prévia mostra o que fica vazio, as provas em andamento, "N alunos anonimizados depois deste backup voltarão com dados pessoais" e, para o que o backup não tem (tarefas, entregas, mensagens, grupos, diário, períodos letivos, feriados, contatos com responsáveis), "fica como está (o backup é de antes desta função)"; a restauração termina, o IClass volta sozinho, a regra de onde o painel abre continua a de agora e a lista de backups ganha "Segurança (antes de restaurar)". Um backup que o IClass não aceita mostra o motivo em português, sem mudar nada.

3.8. **Fazer:** baixar o backup completo pelo navegador (**Baixar completo (ZIP)**, pede a senha de novo) e enviar um arquivo de restauração grande (alguns GB, se houver). **Deve acontecer:** o download começa (bilhete de uso único de 2 minutos); o envio grande chega inteiro (até 8 GB, em `dados\.restauracao\envios`).

3.9. **Fazer:** terminar o ensaio: Ctrl+C, fechar a janela do PowerShell (as variáveis valem só nela) e devolver o destino externo (nome da pasta ou pendrive). **Deve acontecer:** nenhum `node.exe` rodando; o destino externo como estava.

---

## 4. Instalar de verdade e mudar a pasta para C:\IClass (P-F5)

Só com 3.5 sem diferença nas notas e na presença. A pasta de hoje fica exatamente como está e é o plano B: para voltar, basta ligar pelo `ligarIclassV3.bat` dela (o que for feito na versão nova não vai junto).

4.1. **Fazer:** dois cliques em `Downloads\IClass-3.1.0\Instalar IClass.cmd`. **Deve acontecer:** o SmartScreen pode mostrar "O Windows protegeu o computador": **Mais informações** > **Executar assim mesmo** (só esta vez). Os textos da janela aparecem com acentos certos (os `.ps1` são UTF-8 com BOM, para o PowerShell 5.1).

4.2. **Fazer:** aceitar `C:\IClass` com Enter. Como a pasta de hoje não está nos lugares que o instalador procura (Área de Trabalho, Documentos, Downloads, a pasta do usuário e `C:\` um nível abaixo), ele pergunta o caminho: digitar `D:\Google Drive\AppsComIA\Iclass`. **Deve acontecer:** o instalador confere que o IClass antigo está desligado (se estivesse ligado com prova em andamento, recusaria dizendo quais provas, sem desligar), copia `data\` (sem `runtime\`, `logs\` e as pastas de trabalho, mas com `tls\` e `backups\`), `content\` e `cursos_arquivados\` para uma pasta provisória, confere quantidade e tamanho, abre o banco copiado (`quick_check`) e só então põe tudo em `C:\IClass\dados`, `conteudo` e `cursos-arquivados`. A pasta antiga não muda (tamanho igual ao de 1.5).

4.3. **Fazer:** aceitar o pedido de administrador do Windows (UAC). **Deve acontecer:** as regras "IClass 3.1.0 (TCP 3000)" e "IClass 3.1.0 (mDNS UDP 5353)" aparecem em `Get-NetFirewallRule -DisplayName 'IClass*' | Format-Table DisplayName, Profile, Enabled`, com perfil Private e Domain e o programa `C:\IClass\programa\3.1.0\node\node.exe`; ao ligar, o Windows não pergunta de novo sobre o firewall. Se a rede da sala estiver marcada como **Pública**, o instalador avisa. (Para ver a recusa: numa reinstalação de teste, recusar o UAC deixa `firewall` = `recusado` em `iclass-instalacao.json` e o IClass instala assim mesmo.)

4.4. **Fazer:** responder **s** a "ligar junto com o Windows" e deixar o instalador abrir o IClass; ler a janela até o fim (ela espera Enter). **Deve acontecer:** o endereço para os alunos aparece na janela; o navegador abre em `http://localhost:3000/` (com dados trazidos, nunca em `/primeiro-acesso`).

4.5. **Fazer:** conferir a instalação: a pasta `C:\IClass\programa\3.1.0` com o `iclass-pastas.json` apontando para `C:\IClass\dados`, `conteudo` e `cursos-arquivados`; `C:\IClass\programa\versao-atual.txt` com `3.1.0`; os atalhos **IClass** na Área de Trabalho e, no menu Iniciar, a pasta **IClass** com **IClass** e **Desinstalar o IClass**; o atalho **IClass** em `shell:startup`; o IClass em **Configurações** > **Aplicativos**. **Deve acontecer:** tudo presente; em **Sistema** > **Sobre o IClass**, versão 3.1.0 e **Pasta dos dados** `C:\IClass\dados`; o cartão **Armazenamento** sem aviso de pasta sincronizada.

4.6. **Fazer:** em **Sistema** > **Rede**, comparar a impressão digital (SHA-256) do certificado com a de um aparelho que já tinha o certificado instalado. **Deve acontecer:** a mesma impressão digital, sem o aviso "certificado criado de novo": os celulares e tablets não instalam nada de novo (a pasta `tls` veio junto).

4.7. **Fazer:** em **Sistema** > **Backup**, escolher de novo o destino externo (pendrive ou HD) e **Fazer backup agora**. Depois, abrir o ZIP do backup. **Deve acontecer:** teste de gravação na hora, o backup no destino; o ZIP não traz `tls`, `runtime` nem `logs`.

4.8. **Fazer (se P-F5 = não):** não rodar 4.1 a 4.7. A versão nova pode ser mostrada pela cópia de teste (seção 3) e pelo modo demonstração do pacote (`Downloads\IClass-3.1.0\IClass.cmd`, opção **[8]**). **Deve acontecer:** a pasta de hoje continua sendo o IClass do Alan; a mudança fica para outro dia sem prova.

---

## 5. O menu do IClass e o servidor

5.1. **Fazer:** abrir o atalho **IClass** e usar **[1] Ligar o IClass**. **Deve acontecer:** abre a janela **Servidor do IClass (não feche esta janela)**; o menu mostra as fases ("carregando dados…", "retomando sessões…", "conferindo provas…") e abre o navegador só quando o IClass responde; o menu mostra o endereço para os alunos e, com o nome na rede funcionando, "Ou digite: http://iclass.local:3000".

5.2. **Fazer:** **[2] Desligar** e **[1]** de novo; depois **[3] Reiniciar**. **Deve acontecer:** desliga sem `taskkill /f` ("Dados gravados"), a porta 3000 fica livre e, ao religar, ninguém precisa entrar de novo (sessões retomadas). Com prova em andamento, [2] e [3] recusam e dizem para esperar a prova terminar.

5.3. **Fazer:** com um aluno em prova (celular ou outra aba), **Reiniciar** pela tela **Sistema**. **Deve acontecer:** ninguém vai para a tela de entrada; a faixa "O servidor está reiniciando…" aparece e some; o modal diz "Ninguém precisa entrar de novo."; o tempo parado é devolvido.

5.4. **Fazer:** **[4] Fazer backup agora** com o IClass ligado e desligado; **[5] Restaurar um backup** (escolher o último). **Deve acontecer:** o backup aparece em **Sistema** > **Backup**; a restauração pede confirmação, guarda o banco de antes em `dados\quarentena` e, ao ligar, as entregas das tarefas aparecem para os alunos sem precisar religar de novo.

5.5. **Fazer:** **[6] Endereço para os alunos**. **Deve acontecer:** mostra o endereço e abre a página **Endereço da sala** com o QR code, boa para projetar.

5.6. **Fazer:** com um professor e um aluno logados, **[7] Redefinir a senha do administrador** para a conta do professor (ou digitar o e-mail dele) e religar em menos de 60 minutos. **Deve acontecer:** a mensagem "As sessões abertas desta conta foram encerradas: será preciso entrar de novo." com acentos certos; o navegador do professor vai para a entrada, a senha antiga não entra, a temporária entra e pede a troca sem o campo "Senha atual"; o aluno continua onde estava.

5.7. **Fazer:** **[8] Modo demonstração (porta 3100)**, entrar pelos botões de acesso rápido e olhar Tarefas e Relatórios (C-WIN-7). **Deve acontecer:** em Atividades, a Alice tem duas tarefas a fazer e uma devolvida; em Tarefas, entregas para corrigir com o PDF e a foto; o relatório **Entregas pendentes** com linhas; a turma 1DES com a prova dos seis tipos, oito provas esperando correção, a segunda chamada e a prova agendada. Atenção: os botões de acesso rápido da tela de entrada rodam o seed de novo, mas só completam o que falta (nada do que você fez na demonstração é apagado). O nome na rede fica desligado na demonstração.

5.8. **Fazer:** **[9] Ligar junto com o Windows**: deixar em **Sim**, reiniciar o Windows e entrar. **Deve acontecer:** o IClass liga sozinho, minimizado e sem abrir o navegador. Mudar para **Não** tira o atalho do Inicializar.

5.9. **Fazer:** **[0] Sair** com o IClass ligado; abrir o menu de novo. **Deve acontecer:** o IClass continua ligado; o menu reconhece o servidor ligado. Ctrl+C no menu também não derruba o servidor (ele está em outra janela).

5.10. **Fazer:** testar os jeitos de o servidor parar: (a) fechar a janela do servidor no X; (b) Ctrl+C nela; (c) Ctrl+Break; (d) "Finalizar tarefa" no `node.exe` do supervisor no Gerenciador de Tarefas; (e) `taskkill /f` no servidor e depois **[1]**. Religar entre um e outro. **Deve acontecer:** (a) a (d): "Dados gravados", `dados\runtime\heartbeat.json` com `clean: true`, nenhum processo órfão, porta livre em poucos segundos; (e) conta como "queda do servidor" no Monitor e na Auditoria (pelo menu ou Ctrl+C, conta como "reinício"); o aluno bloqueado antes não volta ("(N descartadas)").

5.11. **Fazer:** com o IClass ligado, abrir o menu numa segunda janela e escolher **[1]**; depois, com o IClass desligado, ligar outro programa na porta 3000 (por exemplo a demonstração do `ligarIclassV3.bat` antigo, opção [6]) e usar **[1]** no menu novo. **Deve acontecer:** na primeira, "Outro servidor do IClass ... está no ar usando esta mesma pasta de dados" e nada de queda no Monitor; na segunda, "porta ocupada", sem abrir o navegador. Com o `ligarIclassV3.bat` antigo ligado (pasta de hoje), o menu novo mostra "versão anterior" no status e o **Desligar** avisa das provas.

5.12. **Fazer:** criar uma prova curta de teste, abrir com um aluno e, no PowerShell como administrador, `powercfg /requests`. Encerrar a prova e repetir. **Deve acontecer:** durante a prova, aparece `SYSTEM: [PROCESS] ...\powershell.exe` e a janela do servidor mostra a linha "☕"; depois que a prova termina (ou o servidor para, mesmo com `taskkill /f`), o pedido some. Se a política da escola bloquear o PowerShell, aparece um aviso só no console e a prova segue.

5.13. **Fazer:** com uma prova correndo, suspender o notebook (fechar a tampa) por alguns minutos e voltar; repetir com hibernar. Com o painel aberto em outro aparelho, olhar o cartão **Saúde** durante a suspensão. **Deve acontecer:** na volta, o tempo é devolvido (até 15 minutos) e a volta não conta como saída de foco; o cartão Saúde vai para "Com problemas" em até 30 s.

5.14. **Fazer:** agendar uma prova (Para quem: a turma de teste) para começar daqui a alguns minutos e fechar a tampa antes da hora; abrir de novo dentro da janela da prova. Repetir abrindo só depois do fim. **Deve acontecer:** dentro da janela, a prova abre sozinha em até 10 s e "Precisa de você" avisa do atraso; depois do fim, ela fica "perdida", não abre sozinha e aparece em "Precisa de você". O console mostra linhas "🗓️  Agendamento:".

5.15. **Fazer:** perto da meia-noite (23:50 a 00:10), com um feriado cadastrado para o dia seguinte, abrir o Dashboard e a Chamada antes e depois da virada. Se não der para esperar, mudar o fuso do Windows para um a leste (UTC-02:00). **Deve acontecer:** até 23:59 a Chamada abre o dia normal e o Dashboard cobra a chamada; a partir de 00:00, "Não há aula neste dia" com o nome do feriado e "Hoje não tem aula". A data do IClass é sempre a de Brasília.

---

## 6. Rede, nome na rede e conexão segura

6.1. **Fazer:** em **Configurações** > **Rede e Internet**, conferir que a Wi-Fi da sala está como **Rede privada**. Do celular na mesma Wi-Fi, abrir o endereço da sala. **Deve acontecer:** a página de entrada abre. Se não abrir, conferir o isolamento de clientes no roteador ("isolamento de AP", "rede de convidados"): com ele ligado, nenhum celular alcança o computador.

6.2. **Fazer:** em **Sistema** > **Rede**, ver o endereço recomendado e a lista de adaptadores (anotar os do computador: Wi-Fi, "Ethernet N", VirtualBox, Hyper-V/vEthernet, WSL, Docker, VPN). Ligar e desligar a VPN ou o WSL, se houver. **Deve acontecer:** o recomendado é o adaptador físico com IP privado (192.168.x antes de 10.x e 172.x); os virtuais aparecem como "virtual, não use"; ligar e desligar a VPN não gera "Endereço da rede mudou" a cada 30 s.

6.3. **Fazer:** no próprio computador, abrir `http://iclass.local:3000`; nos celulares (Android e iPhone), digitar o mesmo endereço. Em **Sistema** > **Rede**, ler **Nome na rede**. **Deve acontecer:** **Ativo**; o computador e os celulares que reconhecem o nome abrem o IClass (alguns Android antigos não reconhecem: o QR com o IP funciona sempre). Se aparecer **Indisponível neste computador** (o Bonjour do iTunes ou de impressora, ou o dnscache, ocupando a UDP 5353), anotar; parando o Bonjour, o nome deve aparecer em até 30 s sem reiniciar.

6.4. **Fazer:** com um celular aberto em `iclass.local`, desligar e religar a Wi-Fi do computador em menos de 30 s. Se o computador se chamar `ICLASS`, conferir o nome. Com a VPN da secretaria ligada, abrir pelo nome num aparelho da sala. **Deve acontecer:** o celular volta a abrir `iclass.local` em até 30 s; com o computador chamado ICLASS, o IClass continua `iclass.local` (não vai para `iclass-2`); os aparelhos da sala continuam achando o nome com a VPN ligada; o `crash.log` não ganha linhas a cada 30 s.

6.5. **Fazer:** ler o QR de **Endereço da sala** e da página `/endereco` com um Android antigo e um iPhone; tocar **Copiar endereço** pelo celular. **Deve acontecer:** o QR abre o endereço com o IP; em `http`, o **Copiar** usa o plano B (o texto fica selecionado para copiar).

6.6. **Fazer:** em cada tipo de aparelho que vai abrir o painel (o computador do projetor, o celular e o tablet do professor), abrir o endereço da sala seguido de `/certificado`, conferir a impressão digital com a de **Sistema** > **Rede** e instalar pelo passo a passo da página (Windows: **Instalar Certificado** > **Máquina Local** > "Autoridades de Certificação Raiz Confiáveis"; Firefox, Android, iPhone com os Ajustes de Confiança, Mac, Chromebook). **Deve acontecer:** depois de instalado, `https://IP:3000` e `https://iclass.local:3000` abrem sem aviso; o `/iclass-ca.crt` baixa.

6.7. **Fazer:** em **Sistema** > **Rede** > **Painel do professor**, testar as três opções com o painel aberto em outro aparelho: **Todos os aparelhos da rede**, **Outros aparelhos só com conexão segura** e **Só o computador do IClass**; voltar para a que o Alan escolher. **Deve acontecer:** na primeira, o painel abre por `http` com o aviso fixo "Conexão sem proteção" e o link "Usar conexão segura"; na segunda, o painel e a entrada do instrutor vão para o `https` (o login mostra "Abrir endereço seguro"); na terceira, o outro aparelho vê a recusa e, ao voltar a primeira opção, entra ao tocar "Verificar de novo". Abrir o painel pelo IP da rede no próprio computador conta como "este computador". Os alunos entram igual nas três.

6.8. **Fazer:** **Alunos entram pela conexão segura**: ligar (com prova em andamento, recusa) e abrir pelo celular sem o certificado; desligar no fim. **Deve acontecer:** as páginas do aluno por `http` vão para o `https`; o QR e o console passam a `https` e o menu mostra "Ou digite: https://iclass.local:3000"; o celular sem o certificado vê o aviso do navegador. Desligado, nada muda para os alunos.

6.9. **Fazer:** trocar o computador de rede (outra Wi-Fi ou cabo) com o IClass ligado. **Deve acontecer:** em até 30 s o certificado do servidor é refeito sem reinstalar nada nos aparelhos; IP fora das faixas locais: **Sistema** > **Rede** diz que a conexão segura só funciona neste computador agora.

6.10. **Fazer:** no Explorador, botão direito em `C:\IClass\dados\tls` > **Propriedades** > **Segurança** > **Avançadas** (ou, no Prompt de Comando, `icacls C:\IClass\dados\tls` e `icacls C:\IClass\dados\tls\ca.key.pem`). **Deve acontecer:** só o usuário que liga o IClass, os **Administradores** e o **SISTEMA** têm acesso à pasta e às chaves (`ca.key.pem`, `servidor.key.pem`); não aparecem **Usuários**, **Usuários autenticados** nem **Todos**. No Windows a proteção das chaves (a permissão 0600 que o IClass pede ao gravar) não vale: quem protege é a permissão da pasta. Pasta criada direto em `C:\` costuma herdar leitura para **Usuários** e **Usuários autenticados**; se aparecer outro grupo, anotar o que o `icacls` mostrou: é a decisão do `icacls` do Fechamento (nesta versão o IClass não muda as permissões sozinho).

---

## 7. Celulares de verdade na Wi-Fi da sala

Numa turma de teste ("Teste Windows", num curso de teste que se arquiva no fim), com alunos de teste.

7.1. **Fazer:** como aluno, entrar pelo celular digitando a **matrícula** no campo "E-mail ou matrícula"; na primeira entrada, trocar a senha. **Deve acontecer:** entra pela matrícula; a troca de senha aparece uma vez, nunca no meio de uma prova; a tela "Antes de continuar" pede a data de nascimento (e o responsável, se menor) sem bloquear.

7.2. **Fazer (C-WIN-1):** criar uma tarefa que aceita foto e PDF. No Android (Chrome) e no iPhone (Safari), em **Escolher arquivo ou tirar foto**: tirar foto pela câmera, escolher da galeria e mandar um PDF pelo app de arquivos; num iPhone, mandar uma foto HEIC; desligar a Wi-Fi no meio de um envio e usar **Tentar de novo**; **Imprimir comprovante** no celular. **Deve acontecer:** o formulário oferece câmera, galeria e arquivos; a foto do iPhone chega como JPEG (o Safari converte) ou, se chegar `.heic` e a tarefa não aceitar, aparece a frase de tipo não aceito; a foto reduzida fica de pé e legível; a barra de progresso anda; o envio cortado não deixa nada pela metade e **Tentar de novo** manda; nomes com acento chegam certos. No painel, a foto HEIC mostra "sem prévia" e baixa.

7.3. **Fazer (C-WIN-2):** com 10 a 20 alunos, enviar ao mesmo tempo no fim do prazo, com uma prova de outra turma aberta no Monitor. **Deve acontecer:** os envios terminam em poucos segundos, sem falha; o Monitor da prova continua atualizando.

7.4. **Fazer (prova, itens 1 e 3):** criar uma prova com uma foto do celular (JPG grande) e uma tabela colada do Word; abrir no celular do aluno. Durante a prova, trocar o celular da Wi-Fi para o 4G (se o 4G chegar ao computador) ou para outra Wi-Fi; depois entrar com a mesma conta num computador do laboratório. **Deve acontecer:** a foto aparece e abre grande ao tocar; a tabela rola dentro dela, sem a tela andar para o lado; "Mudou de IP" no Monitor, sem trava; no segundo aparelho, a prova trava e o professor libera pelo Monitor.

7.5. **Fazer:** numa prova com "Só atalhos suspeitos", digitar com teclado ABNT2 (AltGr para `/`, `?`, `°`), usar Ctrl+C/V, botão direito e Alt+Tab; num celular, desligar a Wi-Fi durante a digitação e religar. **Deve acontecer:** AltGr conta como digitação e não é guardado; os atalhos aparecem no Monitor; as teclas guardadas chegam quando a rede volta, em lotes.

7.6. **Fazer (prova, item 6, e fase 2 §8.5):** com a turma inteira (30 a 40 celulares, mesmo Wi-Fi) entrando junta, trocando a senha obrigatória e fazendo uma prova com 2 dissertativas. Medir também com `set UV_THREADPOOL_SIZE=8` antes de ligar (decidir na sessão se vale pôr no `IClass.cmd`). **Deve acontecer:** nenhum "Muitas tentativas"; o último aluno entra em 1 a 2 s; o "Salvo às" de cada aluno continua andando; `/api/health` responde rápido; o painel segue respondendo.

7.7. **Fazer:** com o celular na Wi-Fi da sala, ler o QR de um certificado impresso (8.2), abrir **/validar** e digitar o código à mão (com e sem hífens); cancelar o certificado no painel (com motivo) e ler de novo. **Deve acontecer:** "Certificado válido" com o nome, o curso, a carga horária e a escola, sem login; depois de cancelado, "Certificado cancelado", sem o nome nem o motivo.

7.8. **Fazer (P5):** "Abrir no WhatsApp" do aviso ao responsável no computador (WhatsApp Desktop ou Web) e no celular do Alan pela Wi-Fi da sala, sem internet no computador; "Copiar mensagem" pelo celular em `http` e em `https`. **Deve acontecer:** o WhatsApp abre com a mensagem pronta (ou, sem internet, o IClass não trava nem mostra erro); o copiar funciona nos dois (em `http`, pelo plano B).

7.9. **Fazer (P5):** **Ver como aluno** no Edge do computador e no tablet (painel em outro aparelho), com a prova da turma aberta ao mesmo tempo; a busca do portal com ç e ã no Edge e no celular; imprimir ou salvar a apostila em PDF num Android, num iPhone e no Edge do laboratório. **Deve acontecer:** a pré-visualização diz que nada é gravado e a prova não começa; a busca acha com e sem acento; a apostila sai inteira, com acentos.

7.10. **Fazer:** `/privacidade` no celular de um aluno, com o e-mail do encarregado contendo `_`; na Chamada, com 2 ou 3 alunos logados pelo celular, marcar outro aluno e dar falta a um que entrou. **Deve acontecer:** o link de e-mail abre o endereço certo; a falta dada a quem entrou aparece como "Presença alterada" na Auditoria.

---

## 8. Impressão no Edge, Excel, agenda e arquivos

8.1. **Fazer:** ligar os critérios de avaliação com 2 etapas no curso de teste; abrir a ficha de um aluno com notas pela turma (**Gestão** > **Alunos** > nome) e **Boletim (PDF)** > **Salvar como PDF**; repetir com um boletim de mais de uma página. **Deve acontecer:** cabeçalho da escola, as etapas com a média de cada uma, a média final, a situação e a menção; nenhuma linha cortada ao meio na quebra de página; rodapé "Gerado por <nome de exibição> em <data> às <hora>" (o nome de **Identidade Visual** > **Nome de exibição**); acentos certos.

8.2. **Fazer:** acertar a logo e a assinatura **antes de emitir**: copiar a logo para `C:\IClass\dados\uploads\logo-escola.png` e, em **Identidade Visual** com **Sistema** escolhido no alto, escrever `/uploads/logo-escola.png` em **Logo (tema claro) — URL** (deixar **Logo do certificado — URL** em branco). Para a assinatura, no PowerShell, `"data:image/png;base64," + [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\caminho\assinatura.png")) | Set-Clipboard` e colar em **Escolas** > editar > **Assinatura (URL da imagem)**; preencher **Responsável**, **Cargo do responsável** e **Cidade / UF**. Emitir um certificado (paisagem) e **Imprimir** > **Salvar como PDF**; trocar a **Orientação da folha** para retrato e emitir para outro aluno. **Deve acontecer:** cada certificado numa folha só, na orientação escolhida, com a logo e a assinatura nítidas, o QR legível e o código por extenso. Se o Edge puser cabeçalho e rodapé próprios, desligar **Cabeçalhos e rodapés** na impressão. Se o Edge bloquear a janela de impressão, a tela diz para permitir pop-ups. (A assinatura como `/uploads/...` sai quebrada: defeito conhecido, para a fase 4.)

8.3. **Fazer:** imprimir em PDF: **Diário do mês** na Chamada (**Abrir para imprimir**); **Relatórios** > **Boletins da turma**; **Resultados** > **Quadro de notas** > **Imprimir quadro** numa turma com muitas avaliações; o comunicado aos responsáveis em lote (**Relatórios** > **Responsáveis a avisar** > **Comunicado aos responsáveis**), numa impressora de verdade e em PDF; o comprovante de entrega de uma tarefa. **Deve acontecer:** margens sem cortar texto; uma folha por disciplina no diário, com as linhas de assinatura; um boletim por folha; o quadro deitado; o canhoto do comunicado no pé da folha; rodapé com o nome da escola; acentos certos.

8.4. **Fazer (prova, item 5):** imprimir uma prova com dissertativa na impressora da escola e lançar a prova impressa: as objetivas pela letra, a dissertativa por **Corrigir provas**. **Deve acontecer:** espaço para a resposta na folha; as notas entram certas.

8.5. **Fazer:** abrir no Excel: o **Baixar modelo Excel** de **Alunos** > **Importar planilha**; "Lista de alunos da turma", "Notas da turma" e "Entregas pendentes" em **Relatórios** > **Baixar Excel (XLSX)**, e o CSV do mesmo relatório com dois cliques; o CSV do banco de questões. Sem Excel, no LibreOffice ou no Google Planilhas. **Deve acontecer:** abrem sem aviso de arquivo danificado; acentos e cedilha certos; datas como data (dd/mm/aaaa); notas como número com vírgula (7,5), somáveis; matrícula com zero na frente mantida; colunas separadas; nome que começa com "=" aparece como texto, nunca como fórmula.

8.6. **Fazer:** em **Alunos** (turma de teste) > **Importar planilha**, enviar a planilha real da secretaria e ver a página **Colunas**; acertar à mão o que não foi reconhecido e ir até **Conferir**. Importar no banco de questões o arquivo GIFT do Moodle, se houver, e ler a prévia. **Deve acontecer:** Nome, E-mail, Matrícula, Telefone e Nascimento reconhecidos pelo título; datas e telefones lidos certo; os erros dizem o número da linha. Anotar cada título não reconhecido (volta para a equipe como sinônimo a acrescentar; não bloqueia). A prévia do GIFT mostra as questões antes de gravar.

8.7. **Fazer (C-WIN-5):** **Baixar entregas (ZIP)** de uma tarefa com alunos e arquivos com acento ("João", "Relatório final.pdf") e abrir no Explorador do Windows; baixar um arquivo de entrega com acento pelo Edge e pelo Chrome; **Abrir** um PDF de entrega. **Deve acontecer:** os nomes acentuados aparecem certos no Explorador e nos downloads; o PDF abre em outra aba sem o bloqueador de pop-ups engolir.

8.8. **Fazer:** no **Calendário**, cadastrar um **Dia não letivo** de um dia e outro de 5 dias (com **Até**); **Baixar agenda (.ics)** e importar no Outlook ou no Google Agenda, duas vezes; como aluno, baixar a agenda do portal e importar também. **Deve acontecer:** o feriado de dia inteiro só no dia certo; o recesso do primeiro ao último dia, sem invadir o seguinte; acentos certos; importar de novo atualiza em vez de duplicar; os eventos do painel e do aluno não se repetem.

---

## 9. Disco, antivírus, OneDrive e pendrive

9.1. **Fazer:** no cartão **Armazenamento**, anotar o tempo de gravação (p95) e a linha **Livre no disco**; pôr a pasta `C:\IClass\dados` nas exclusões do Windows Defender e medir de novo. **Deve acontecer:** a linha "Livre no disco" aparece (se não aparecer, o Compactar não confere o disco: anotar); o p95 cai com a exclusão (recomendar a exclusão ao Alan).

9.2. **Fazer (C-WIN-3):** com o Defender ligado (sem a exclusão), enviar numa tarefa um ZIP com o arquivo de teste EICAR. **Deve acontecer:** o servidor não trava; se o antivírus apagar o arquivo, o aluno lê a mensagem em português; as outras entregas seguem normais.

9.3. **Fazer:** abrir o `database.db` num visualizador de SQLite (ou deixar o antivírus examinando) e tentar salvar uma nota. **Deve acontecer:** em cerca de 5 s, "Não foi possível gravar os dados agora. Tente de novo em alguns segundos."; ninguém perde a sessão; o `crash.log` ganha no máximo uma linha por minuto; ao fechar o visualizador, a gravação volta sozinha.

9.4. **Fazer (C-WIN-6):** com o disco quase cheio (NTFS; um arquivo grande de enchimento com `fsutil file createnew`), enviar uma entrega; depois, numa cópia de teste com a pasta de dados dentro do OneDrive (`ICLASS_DATA_DIR` como em 3.2, apontando para uma pasta do OneDrive), ligar e olhar o console e o cartão Armazenamento. **Deve acontecer:** a entrega é recusada com a frase para o aluno (507) e nada fica pela metade; com OneDrive, o console e o cartão avisam para mover a pasta (também com "OneDrive - Nome da Escola").

9.5. **Fazer (C-WIN-4):** escolher como destino externo o pendrive exFAT e, depois, o HD externo; fazer o backup duas vezes seguidas; no meio de uma cópia, tirar o pendrive; trocar a letra da unidade (E: vira F:); apagar um arquivo de `C:\IClass\dados\entregas` e usar **Trazer arquivos do destino externo**. **Deve acontecer:** teste de gravação na hora e aviso se for o mesmo disco; o segundo backup copia 0 arquivos novos (a data dos arquivos no exFAT não faz recopiar tudo; anotar o tempo da releitura de rodízio, cerca de 10 s em USB 2.0); pendrive tirado: o cartão e a fila "Precisa de você" mostram a cópia externa atrasada e sobra no máximo um `.iclass-parcial`, apagado na próxima vez; letra trocada: "não está acessível"; o arquivo apagado volta. Sem espaço no destino, o backup falha com alerta e nada é apagado.

9.6. **Fazer:** desligar o computador (botão) no meio de um **Fazer backup agora** e, em outra rodada, no meio de uma restauração. **Deve acontecer:** ao ligar, o `.parcial` é limpo e a restauração pela metade é desfeita, com aviso no console e no `crash.log`; com o Defender ligado, o `antes.db` preso pelo antivírus não desfaz uma restauração que deu certo.

9.7. **Fazer:** **Sistema** > **Armazenamento** > **Compactar banco** (digitar COMPACTAR, sem prova aberta) no banco real. **Deve acontecer:** anotar o tempo e o espaço que sobra; logo depois de ligar, o cartão mostra o total do banco e uma porcentagem recuperável coerente; com prova aberta, o Compactar fica desligado; se o antivírus segurar o arquivo, aparece "o banco estava ocupado por outro programa".

9.8. **Fazer:** arquivar o curso de teste com entregas e restaurá-lo com um arquivo de entrega aberto em outro programa. **Deve acontecer:** o curso volta; o que não deu para trazer vai para a **Lixeira** de **Sistema**, sem sobra perdida em `cursos-arquivados`.

---

## 10. Contas da secretaria e da coordenação

10.1. **Fazer:** em **Administradores** > **Nova conta**, criar uma conta **Secretaria** (com a escola em **Escolas atribuídas**, **Pedir troca no primeiro acesso** marcado) e outra **Coordenação**; entrar com cada uma numa janela InPrivate do Edge, pela aba **Instrutor**. **Deve acontecer:** a primeira entrada pede a troca de senha. Menu da Secretaria: sem turma, Acesso Cursos, Cursos e turmas, Alunos, Relatórios e Ajuda; dentro de uma turma, Dashboard, Endereço da sala, Matrículas, Alunos, Chamada, Relatórios e Ajuda. Menu da Coordenação: sem turma, o mesmo; dentro de uma turma, Dashboard, Endereço da sala, Tarefas, Resultados, Alunos, Chamada, Avisos, Calendário, Fórum & Dúvidas, Relatórios e Ajuda, sem nenhum botão de gravar ("Sua conta é só de consulta."). Nenhuma das duas vê Sistema, Identidade Visual, Escolas, Administradores, Auditoria, Provas, Monitor nem Editor de Conteúdo, nem turma de outra escola.

---

## 11. Atualizar, voltar de versão e desinstalar

Para conferir a atualização e a volta é preciso uma segunda versão do pacote (a próxima, ou um pacote de ensaio que a equipe monta com outro número de versão). Fazer numa instalação de ensaio em outra pasta (por exemplo `C:\IClass-ensaio`, instalada sem trazer dados e desligada no fim), nunca na de verdade num dia com aula.

11.1. **Fazer:** rodar o `Instalar IClass.cmd` da mesma versão já instalada. **Deve acontecer:** "a mesma versão" e nada muda.

11.2. **Fazer:** com uma prova em andamento, rodar o `Instalar IClass.cmd` da versão nova; depois, sem prova, de novo. **Deve acontecer:** com prova, recusa e não desliga; sem prova, desliga pela rota de controle, copia a versão ao lado, troca `versao-atual.txt` e liga na nova; na primeira vez que liga, o backup "pre-atualizacao" (se ele falhar, por exemplo por falta de espaço, a versão nova não abre os dados e a janela oferece atualizar sem backup só com **SIM** digitado). Ficam guardadas só as duas últimas versões.

11.3. **Fazer:** **[V] Voltar para a versão anterior**; depois rodar de novo o instalador da versão nova sem ligar e usar **[V]** outra vez. **Deve acontecer:** o IClass faz um backup de agora, restaura o "pre-atualizacao" se a atualização mudou o formato dos dados (mostrando o nome e a data dele antes) e liga a anterior; com prova em andamento, nada é feito. Na segunda vez (a nova nunca abriu os dados), só troca a versão. Anotar se as regras do firewall da versão apagada ficam até a desinstalação e se a versão em **Configurações** > **Aplicativos** muda depois do [V] (decidir na sessão se vale corrigir).

11.4. **Fazer:** nas contas, depois de voltar: um professor que não entrou desde a atualização e outro que entrou. **Deve acontecer:** a versão anterior à fase 2 não lê as senhas convertidas no boot (quem não entrou depois da atualização não entra nela); voltar e atualizar de novo em menos de 60 min traz as sessões de antes (limitação aceita); scripts antigos com `Authorization: email:senha` recebem 401.

11.5. **Fazer:** na instalação de ensaio, **Desinstalar o IClass** (menu Iniciar), primeiro sem digitar APAGAR; depois instalar de novo na mesma pasta. **Deve acontecer:** desliga o servidor, tira o programa, os atalhos, o atalho do Inicializar, as regras do firewall e o registro em Aplicativos; os dados ficam; a reinstalação continua com eles. Se o `node.exe` estiver preso, o desinstalador diz.

---

## 12. Para a equipe, na pasta do código (opcional, com internet)

Numa pasta nova do código (`git clone https://github.com/alanfmarciano/Iclass C:\IClass-dev` e `git -C C:\IClass-dev checkout main`), nunca na pasta do Alan, com o Node 20.19 ou mais instalado e o IClass de verdade desligado só quando o item pedir.

12.1. **Fazer:** `npm ci`, `npm --prefix web ci`, `npm --prefix web run build` e `node -e "require('sqlite3')"`. **Deve acontecer:** instala sem compilar nada (o sqlite3 vem pré-compilado); o build grava `.gz` e `.br` ao lado dos arquivos de `web\dist\assets` sem o Defender travar; ligar antes do build sai com código 2 e a mensagem de site desatualizado.

12.2. **Fazer:** `node --test test/backend/*.test.js` com o Node 20.19 (a nuvem roda no 22). **Deve acontecer:** tudo passa.

12.3. **Fazer:** `npx playwright install chromium --no-shell` (o Chromium completo, com leitor de PDF, que o `playwright.config.js` usa desde a J0 da fase 4) e `npx playwright test test/e2e/visual-layout.spec.js test/e2e/leitor-materiais.spec.js test/e2e/acessibilidade-helper.spec.js` (sobe um servidor de teste na porta 3132, sem os dados do Alan). **Deve acontecer:** os specs passam; os casos do PDF abrem no leitor de PDF do navegador (se aparecer "Este caso precisa do leitor de PDF do navegador", só o headless shell está instalado: rode o install de novo). Desde a fase 4 a comparação de imagem não vale no Windows: as imagens de referência são só as `-linux.png`, geradas pelo `visual.yml` do GitHub (disparo manual com "atualizar") na junção J2, porque as fontes do Windows mudam a medida; aqui o Playwright ignora a comparação (`ignoreSnapshots` do `playwright.config.js`) e o spec confere o resto das telas. Não rode `--update-snapshots` nem mande imagens `-win32`.

12.4. **Fazer:** `npm run test:perf` (gera cerca de 160 MB numa pasta temporária e apaga no fim). **Deve acontecer:** anotar o boot e as gravações no disco do Alan; a gravação de conferência (a cada 10 min, nunca durante prova) não deve ser perceptível.

12.5. **Fazer:** a mudança combinada do `ligarIclassV3.bat` (as opções [1], [2], [3], [7] e [S] chamando `node backend\scripts\launcher.js iniciar/parar/reiniciar/backup/senha`) e do `INSTALAR_E_COMPILAR.bat` (com `npm ci`), testada aqui, numa entrega própria. **Deve acontecer:** o `.bat` deixa de usar `taskkill /f`, espera `/api/health` e mostra o código de saída (2 porta ocupada ou site desatualizado, 3 banco danificado); a central de testes ([8]) acha o Chromium do Playwright e o `test:audit` roda (sem rede, avisa e passa).

---

## Fechamento

- Anotar os tempos (primeiro boot, migração, VACUUM, p95 com e sem a exclusão do Defender, 40 logins, releitura do pendrive) e as decisões (`chcp`, `UV_THREADPOOL_SIZE`, `icacls` em `dados\tls`, firewall da versão apagada, versão em Aplicativos).
- Conferir com o Alan: o IClass liga pelo atalho, o destino externo de backup está escolhido, a pasta antiga continua guardada (não apagar por pelo menos um mês), o curso de teste está arquivado.
- Mandar as anotações, os prints e o fim de `C:\IClass\dados\logs\servidor.log` para a thread de análise.

---

## O que só se confere no Windows

A nuvem não roda Windows, PowerShell, Edge, Excel nem celulares de verdade. Estes pontos só se confirmam na sessão:

| O que | Itens |
|---|---|
| Instalar o pacote (SHA-256, extração, `Instalar IClass.cmd`) e atualizar | 2.1, 2.2, 4.1 a 4.5, 11.1 a 11.3 |
| Atalhos (Área de Trabalho, menu Iniciar, Inicializar) e registro em Aplicativos | 4.5, 5.8, 11.5 |
| Firewall do Windows (regras da versão, perfil Privado, UAC) | 4.3, 6.1 |
| Ligar junto com o Windows e não deixar dormir durante a prova | 5.8, 5.12, 5.13, 5.14 |
| SmartScreen e a marca da internet | 2.2, 4.1 |
| Nome na rede (`iclass.local`) nos aparelhos | 6.3, 6.4 |
| Permissões NTFS da pasta das chaves da conexão segura (`dados\tls`) | 6.10 |
| Celulares de verdade (Android, iPhone, foto HEIC, troca de rede, turma cheia) | 7.1 a 7.10 |
| Windows Defender (EICAR, exclusão da pasta, arquivo preso) | 9.1, 9.2, 9.3, 9.6 |
| Pendrive exFAT e HD externo como destino | 9.5 |
| Impressão no Edge (boletim, certificado, diário, comunicado, prova) | 8.1 a 8.4 |
| Excel (modelo, relatórios, banco de questões, planilha real) | 8.5, 8.6 |
| ZIP com acentos no Explorador | 8.7 |
| Mudança da pasta do Alan para `C:\IClass` (P-F5) | 1.4, 1.5, 4.2, 4.6, 4.8 |
| Console do Windows (acentos, sinais de parada, porta ocupada) | 3.2, 5.10, 5.11 |
| Dados reais do Alan na versão nova (notas e presença iguais, backups antigos) | 3.2 a 3.8 |
