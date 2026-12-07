# Pasta de unidade: a convenção que o IClass importa

O IClass transforma a pasta de **uma unidade** (ou o ZIP dessa pasta) em um curso: a
unidade vira a disciplina, cada pasta de módulo vira um módulo e cada apostila vira uma
unidade de leitura do aluno. Quem lê a pasta é o planejador
`web/src/features/admin/importacao/ucPackagePlan.js`, guiado por um **perfil de
importação** (`web/src/features/admin/importacao/perfis/`). O perfil padrão é o
"Unidade curricular com Situações de Aprendizagem" (modelo SENAI), descrito abaixo.
Outra escola pode usar outros nomes: basta um perfil novo, só com dados.

Este arquivo serve para quem monta o material à mão, para a ferramenta de IA que gera o
material e para quem escreve um perfil novo. `uc-exemplo/` é uma unidade **inventada**
(LOGP) que segue a convenção e é usada nos testes; `fichas/` tem fichas avulsas, também
inventadas, para os testes da leitura da ficha. `pagina-web-exemplo/` é uma apostila
HTML interativa, também inventada (exercício que confere a resposta e aviso de progresso
ao IClass), no formato do [guia do material web](../../../docs/GUIA_MATERIAL_WEB.md).

## A pasta

```
<qualquer nome>/
  FICHA_UC_<SIGLA>.md        ficha da unidade (nome, sigla, carga horária, objetivo...)
  index.md                   página de entrada (opcional; não vira unidade)
  manifesto.json             sha256 de cada arquivo (opcional)
  SA1_<Título>/              uma pasta por Situação de Aprendizagem (SA)
    apostila.md              a apostila (Markdown); vira a unidade de leitura
    apostila.pdf             a mesma apostila em PDF (vai para a Biblioteca)
    apostila.html            versão HTML (com programa ou estilo próprio, vira a página web da
                             unidade; simples, é ignorada quando há o .md; sem o .md, é convertida)
    apostila_autocontido.html  outra versão da mesma apostila (ignorada)
    RUBRICA_SA1.md           material de apoio da equipe (escondido dos alunos)
    imagens/                 imagens citadas pela apostila
    anexos/                  PDFs, planilhas, documentos (vão para a Biblioteca do módulo)
    simuladores/<nome>/      páginas com programa (cada uma vira uma unidade com a página web)
    _professor/              versão do professor (escondida dos alunos)
  SA2_<Título>/ ...
  assets/                    estilo e programa comuns das páginas HTML (não vão sozinhos)
  _professor/                material do professor da unidade inteira
```

## Regras

1. **Pastas de módulo**: `SA` seguido do número, com ou sem zero e separador:
   `SA1`, `SA01`, `sa-1`, `SA1_Algoritmos`, `Situação de Aprendizagem 1`. O que vem
   depois do número é o título do módulo (`SA1 · Algoritmos`). Maiúsculas, acentos e
   `_ - .` ou espaço não fazem diferença.
2. **Ficha**: `FICHA_UC_<SIGLA>.md` na raiz. Os campos podem estar numa tabela
   `| Campo | Valor |` (também com o primeiro campo no cabeçalho da tabela, como
   `| Curso | Técnico... |` seguido de `| :---- | :---- |`), em linhas `Campo: valor` ou no
   cabeçalho `---` do topo. Campos lidos: Unidade curricular (nome), Sigla, Curso, Módulo,
   Carga horária (`80 h` ou `80 horas`), Nº de encontros, Período, Turma, Turno, Docente,
   Ambientes. O rótulo composto `Turma / Turno` com o valor `T1 / Tarde` dá a turma e o
   turno (um perfil sem o campo turno guarda `T1 / Tarde` inteiro na turma).
   **Sigla**, nesta ordem: o campo `Sigla`; o nome do arquivo (`FICHA_UC_RDX.md` dá RDX;
   o fim de cópia ou de versão não conta: `FICHA_UC_RDX (1).md`, `FICHA_UC_RDX_v2.md`,
   `FICHA_UC_RDX-final.md` e `FICHA_UC_RDX - Cópia.md` também dão RDX); um título no topo
   no formato `**Nome - SIGLA**` (ou `# Nome - SIGLA`; a SIGLA tem ao menos duas letras, e
   versão ou estado do documento não é SIGLA: `V2`, `REV3`, `FINAL`, `RASCUNHO`, como em
   `**Versão 2 - FINAL**`; o nome pode falar de versão ou de cópia, `# Rev. 3 - ABC` e
   `**Cópia - RDX**` dão ABC e RDX). Nunca o cabeçalho de uma
   tabela (`| Código | Conhecimento |` é a lista de conhecimentos), nem quando ele cai no
   corpo da tabela (tabela sem `| :---- |` ou depois de uma linha de título): tabela com
   código de capacidade ou conhecimento na primeira coluna não tem campo. Uma palavra
   comum com minúsculas (`Conhecimento`, `Descrição`) no campo da sigla não vale como
   sigla (aviso). Sem nenhum dos três, o relatório avisa e a importação usa o nome da pasta.
   **Seções**: o título pode ser `## Título`, uma tabela de uma coluna só com o cabeçalho
   (`| OBJETIVO OFICIAL DA UC |` seguido de `| :---- |`, ou sozinho numa linha), uma
   célula de título mesclada (`| OBJETIVO | |` seguido de `| :--- | :--- |`) ou uma linha
   só em negrito (`**Objetivo**`); `**Objetivo:** texto` abre o objetivo com o texto da
   própria linha. A seção do objetivo (`Objetivo`, `Objetivos`, `Objetivo geral`,
   `Objetivo oficial da UC`...) vira a descrição do curso e vai até o próximo título; as
   outras seções (análise da turma, lacunas, estratégias, conferência) não entram. Logo no
   começo da seção, a linha só em negrito que se lê como frase (termina em ponto ou tem dez
   palavras ou mais) é texto do objetivo, não título; a linha curta só em negrito que fica
   sozinha na seção também é o objetivo (`**Configurar e manter redes de computadores**`),
   salvo rótulo: menos de três palavras, fim em `:` ou em contagem (`**Capacidades
   técnicas: 13**`), começo de um rótulo de capacidade do perfil ou logo acima das
   capacidades. Depois de algum texto do objetivo, a linha só em negrito fecha a seção. A
   seção sem texto vira aviso.
   **Capacidades e conhecimentos** são linhas que começam pelo código (`CB1`, `CT1`,
   `CS2`, `K1.2`), em lista ou tabela: marcadores `-`, `*`, `+`, `•`, `◦`, `▪`, `·`, `–`
   ou lista numerada (`1.`, `1)`), com `—`, `–`, `-`, `:` ou `.` entre o código e o
   texto (sem marcador, o separador é obrigatório: `CT1 e CT2 são avaliadas juntas.` é
   texto comum), com ou sem linha em branco entre os itens (`• CT1 — Identificar...`,
   `- **CT2:** Usar...`, `| K1.1 | Definição |`). O texto precisa ter letra (a linha
   `| K1 | 3 | 5 |` de uma tabela de contagem não conta) e vale a primeira vez que o
   código aparece. `K1.1` fica ligado ao `K1` (hierarquia). Tipos do perfil padrão:
   `CB` (básicas), `CT` (técnicas), `CS` (socioemocionais) e `K` (conhecimentos).
   `fichas/FICHA_UC_UCEX.md` é uma ficha inventada com a estrutura de uma ficha de
   verdade (tabelas de uma coluna, `•` e `—`, `Turma / Turno`, ⚠️ nas lacunas).
   Só uma ficha por pasta: com outro arquivo cujo nome também começa
   por `FICHA` (`FICHA_AVALIACAO.md`), vale a `FICHA_UC_...`; um arquivo `FICHA...` sem
   nenhum desses campos não é usado como ficha.
3. **Apostila**: um `.md` por unidade de leitura. O título é o primeiro `# Título`.
   Várias apostilas na mesma SA viram várias unidades, na ordem do nome do arquivo.
   Versões da mesma apostila contam uma vez só: mesmo nome com outra extensão, o nome
   terminado em `_autocontido`, `_standalone`, `_offline`, `_aluno` ou `_principal`, ou um
   HTML com o mesmo título do `.md`. Vale o `.md`; entre dois HTML, o nome sem sufixo.
   Se só houver `.html`, o IClass converte a página em Markdown
   (`web/src/features/admin/importacao/materialConverter.js`) e ela vira unidade, mas
   sem nada que rode programa nem o visual próprio da página: saem script, estilo
   (`<style>`, `style=`, `class=`), formulário (fica o texto), botão, eventos (`on...`) e o
   menu de navegação (Índice, Anterior, Próxima); `<iframe>`, `<object>` e `<embed>` viram
   um link; link, imagem, vídeo ou áudio com programa no endereço (`javascript:`, mesmo
   escrito com tab ou quebra de linha) perdem o endereço; link com um arquivo escrito
   dentro da página (`data:`) vira só texto, com aviso (ponha o arquivo na pasta e faça o
   link pelo nome); imagem escrita dentro do HTML (`data:`) e desenho `<svg>` viram arquivos de
   imagem (o SVG sem script, eventos, animação que troca endereço nem estilo de fora);
   caixa de destaque com uma `class` inteira de nota, dica, importante, atenção ou
   cuidado (`dica`, `alerta`, `alert alert-warning`, `callout-tip`, `caixa-perigo`...) vira
   aviso do leitor (`key-points` ou `info` sozinho não viram); tabela com célula
   mesclada continua em HTML; link para um trecho da página (`#id`) vai para o título; e
   o texto com acentos trocados (UTF-8 lido como Latin-1) é corrigido antes de tudo, para
   o menu e o rótulo das caixas serem reconhecidos (o código só é corrigido quando a
   página toda estava trocada). Na apostila que no resto está certa, cada parágrafo é
   decidido sozinho: o parágrafo colado de um arquivo trocado é corrigido, e o que explica
   a troca (o exemplo entre aspas, no código ou num parágrafo que fala de UTF-8, Latin-1 ou
   codificação) fica como está, com um aviso para conferir; vale também para a apostila
   `.md`. Tudo isso fica no relatório ("Apostilas convertidas de HTML"). Página com partes
   interativas (botões, campos de resposta, trechos montados por programa) vira unidade
   só com o texto, e a página original também vai, num ZIP escondido dos alunos, para a
   equipe. Não contam: o botão que só mostrava uma resposta escondida (a resposta fica em
   "Mostrar conteúdo") e a interface da página, que o leitor do IClass já tem: os botões e
   campos do menu, do cabeçalho e do rodapé (`nav`, `header`, `footer`), a busca, o
   "Copiar" (ou o ícone sem texto) ao lado do código e os botões de tema, impressão, fonte,
   Anterior e Próxima (a cor do botão, como `btn-dark`, não conta; "Executar" ao lado do
   código é do exercício). Página montada por programa (sem texto no HTML) ou quase toda
   interativa (campos de resposta ou lugares que o script preenche, e menos de 80 palavras
   sem eles; o destino vazio de um link da página e o script de fórmulas ou de tema não
   contam) não se converte em texto.
   **Página web (fase 4, AG9c).** A apostila HTML com programa, estilo próprio, quadro
   (`iframe`), campo, botão ou evento (`on...`), a que o conversor não leu e o simulador
   (`simuladores/<nome>/index.html`) também são guardados **como a página é**: num ZIP
   `<...>.pagina-web.zip` ligado à unidade (`files` da unidade, `type: 'pagina-web'`), com
   a página de entrada e tudo o que ela cita (estilo, programa, imagens, fontes, inclusive
   de uma pasta comum como `assets/`). É o que o aluno abre por padrão, numa área protegida
   do leitor, sem internet e sem os dados do IClass; o texto convertido fica como "Versão
   em texto". A página sem texto convertido (montada por programa, o simulador) entra com
   uma versão em texto curta que diz o que ela é. A versão HTML rica de um `.md` também
   vira a página web da unidade do `.md`. As marcas `data-iclass-secao="..."` e
   `data-iclass-atividade="..."` declaram os ids que a página pode avisar no progresso
   (veja o guia); valem só os das páginas da própria apostila. **Cada ZIP leva só o que é
   da unidade**: a página, os arquivos da pasta dela (menos a subpasta de outra página web,
   como `simuladores/<nome>/`) e o que ela cita como estilo, programa, imagem ou fonte
   (de qualquer pasta, como `assets/`). Página de outra apostila, o índice e o PDF não
   entram, mesmo com link ("Índice", "Anterior", "Próximo", "PDF"): o token de uma unidade
   liberada nunca serve a página de outra, que pode estar bloqueada para o aluno. Esses
   links viram um aviso informativo (`pagina_web_links`), e o PDF da apostila continua na
   Biblioteca do módulo (o navegador não abre PDF na área protegida). Um `<iframe>` com
   outra página dentro da apostila não abre na área protegida (aviso `pagina_web_quadro`;
   ao servir, o IClass troca a tag por `<x-iframe>` e também desliga `<link>` com `rel`
   fora da lista do guia, como `prerender`). Ao servir, o IClass também reescreve o começo
   de cada HTML (só o `<!DOCTYPE>` fica antes do programa de proteção) e manda o charset no
   cabeçalho. Essa troca vale para `.html`, `.htm` e `.xhtml` (o `.xhtml` sai como HTML
   comum); `.svg` e `.xml` saem como anexo (`Content-Disposition: attachment`): como
   imagem funcionam, mas abertos como página o navegador não os mostra (um
   `<link rel="prerender">` escrito num documento XML pediria um endereço de fora sem
   programa nenhum). O que ainda escapa da área protegida está na seção 6 do guia.
   Página que, com tudo o que usa, passa do limite de um arquivo do pacote fica só com o
   texto (aviso `pagina_web_grande`); arquivo citado que falta vira aviso
   (`pagina_web_faltando`). A importação só em texto (sem página web) continua
   existindo como opção do planejador (`paginaWeb: false`): nela, a página não convertida
   vai como ZIP escondido, com o aviso, e o aviso do módulo diz que ele ficou sem
   unidade. Prefira sempre o `.md` para o texto.
4. **Links e imagens**: caminhos relativos à apostila (`imagens/fluxograma.svg`,
   `anexos/lista.pdf`, `../SA2_Variaveis/apostila.md`). Nome com espaço vai entre
   `< >` ou com `%20`. Imagens em PNG, JPG, GIF, WEBP ou SVG. Imagem que nenhuma apostila
   cita fica de fora. O link para outra apostila vira o endereço dela no leitor do aluno e
   abre a apostila do começo: um `#trecho` no fim do link não é seguido (fica no relatório).
5. **Professor**: tudo dentro de `_professor/` ou com nome terminado em `_professor`
   (`apostila_professor.md`) fica escondido dos alunos. Material de apoio da equipe pelo
   nome (`rubrica`, `gabarito`, `plano de aula`, `plano de ensino`, `critérios de
   avaliação`, no começo ou no fim do nome) nunca vira unidade: vai para a Biblioteca do
   módulo, escondido dos alunos. Por enquanto a Biblioteca da turma não mostra o que está
   escondido, nem para a equipe: o relatório da importação lista esses arquivos em "Só para
   a equipe" e a pasta original continua valendo.
6. **Fica de fora**: programas (`.exe`, `.bat`, `.jar`...), `README`, `LEIAME`,
   `CHANGELOG`, `checklist`, e o estilo, programa e fonte das páginas HTML (`.css`, `.js`,
   numa pasta comum como `assets/`), que só vão dentro do ZIP de uma página web (ou, só em
   texto, do ZIP escondido de uma apostila HTML). Tipos
   que o IClass não mostra direto (`.py`, `.ino`...) entram dentro de um ZIP.
7. **Manifesto** (opcional): `manifesto.json` com `{"arquivos": [{"caminho", "sha256"}]}`
   ou um `SHA256SUMS` no formato do `sha256sum`. Arquivo diferente ou faltando vira aviso.
8. **O que vai para a Biblioteca do curso**: arquivo solto na raiz (fora a ficha, o índice
   e o manifesto) vai escondido dos alunos; pasta sem papel e sem apostila vai visível. O
   relatório lista pelo nome o que foi, visível, para a Biblioteca do curso.
   Exceções: sem nenhuma pasta de SA, as apostilas soltas na raiz viram um módulo só e os
   arquivos soltos vão, visíveis, para a Biblioteca desse módulo; sem apostila nenhuma, a
   pasta fora do padrão com algo para os alunos (PDF, planilha, documento; só imagem não
   basta) vira módulo só com os arquivos dela (e, sem nenhuma pasta, tudo vira um módulo
   só). Um `.md` dentro de `anexos/` vai como arquivo para baixar, não como apostila (com
   aviso no relatório), salvo quando a unidade não tem nenhuma apostila fora das pastas de
   anexos e de imagens (o `.md` solto na raiz não conta: com pasta de SA, ele vai escondido
   dos alunos): na pasta do topo (`Materiais/apostila.md`, ou `imagens/apostila.md`,
   também ao lado de uma `SA1` só com PDF) a pasta vira o módulo e o `.md`, a unidade; numa
   pasta de SA (`SA1/anexos/apostila.md`) o `.md` vira a unidade dessa SA. O módulo da pasta
   do topo leva o nome da apostila; com várias, o nome da unidade, como as apostilas soltas
   na raiz.

A pasta da unidade pode vir dentro de outras (`Pacote/RDX/...` num ZIP) e pode ter
qualquer nome, até `Materiais` ou `Arquivos`: o IClass desce enquanto tudo estiver dentro
de uma pasta só e fica com a pasta mais funda que tem a ficha ou as SAs logo dentro.
As SAs também podem estar juntas numa pasta ao lado da ficha, até com nome de papel
(`FICHA_UC_<SIGLA>.md` e `Situacoes/SA1_...`, ou `Materiais/SA1_...`, `Materiais/SA2_...`):
cada uma vira um módulo. Numa pasta com nome de papel (`anexos`, `imagens`...), as SAs
viram módulo quando ao menos uma delas tem apostila (`Materiais/SA1/apostila.md` e
`Materiais/SA2/aula.pdf` dão dois módulos; a SA só com imagem não vira módulo, com aviso, e
a imagem vai para a Biblioteca do curso, como anexo; numa pasta `imagens`, a imagem que
nenhuma apostila cita fica de fora);
quando nenhuma tem, continuam anexos: `Anexos/SA1/lista.pdf` ao lado de `SA1/apostila.md`
fica como anexo do curso, com um aviso que cita a pasta. As pastas `_professor/` e de
simuladores nunca viram módulo.

Nada disso recusa a pasta: nome fora do padrão, ficha faltando ou link quebrado viram
avisos no relatório da importação. Só é recusada a pasta sem nada para os alunos (sem
apostila, PDF, planilha ou documento): imagens que nenhuma apostila cita e o material do
professor, sozinhos, não formam um curso. Na importação só em texto (`paginaWeb: false`), a
apostila HTML que não virou unidade (montada por programa, quase toda interativa ou
importada sem o conversor) também não conta: vai escondida, e a pasta que só tinha ela é
recusada, com o motivo. Com a página web (o padrão), ela vira unidade pela página.

## Refazer o manifesto

Na pasta da unidade (Linux ou Git Bash no Windows):

```
find . -type f ! -name SHA256SUMS ! -name manifesto.json -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
```

O `uc-exemplo/manifesto.json` está em JSON; depois de mudar um arquivo do exemplo,
refaça o sha256 dele (os testes conferem os 18 arquivos). O `pagina-web-exemplo/` não tem
manifesto: os testes da página web (`unitPaginasWeb.test.js` e o e2e
`test/e2e/pagina-web.spec.js`) leem os quatro arquivos dele direto. Os arquivos de texto do exemplo
usam LF; os testes desfazem o CRLF de um checkout do Windows antes de conferir.
