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
(LOGP) que segue a convenção e é usada nos testes.

## A pasta

```
<qualquer nome>/
  FICHA_UC_<SIGLA>.md        ficha da unidade (nome, sigla, carga horária, objetivo...)
  index.md                   página de entrada (opcional; não vira unidade)
  manifesto.json             sha256 de cada arquivo (opcional)
  SA1_<Título>/              uma pasta por Situação de Aprendizagem (SA)
    apostila.md              a apostila (Markdown); vira a unidade de leitura
    apostila.pdf             a mesma apostila em PDF (vai para a Biblioteca)
    apostila.html            versão HTML (ignorada quando há o .md)
    apostila_autocontido.html  outra versão da mesma apostila (ignorada)
    RUBRICA_SA1.md           material de apoio da equipe (escondido dos alunos)
    imagens/                 imagens citadas pela apostila
    anexos/                  PDFs, planilhas, documentos (vão para a Biblioteca do módulo)
    simuladores/<nome>/      páginas com programa (vão num ZIP, escondidas dos alunos)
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
   `| Campo | Valor |`, em linhas `Campo: valor` ou no cabeçalho `---` do topo. Campos
   lidos: Unidade curricular (nome), Sigla, Curso, Módulo, Carga horária, Nº de encontros,
   Período, Turma, Docente, Ambientes. A seção `## Objetivo` vira a descrição do curso.
   Capacidades e conhecimentos são linhas que começam pelo código (`CT1`, `CS2`, `K1.2`),
   em lista ou tabela. Só uma ficha por pasta: com outro arquivo cujo nome também começa
   por `FICHA` (`FICHA_AVALIACAO.md`), vale a `FICHA_UC_...`; um arquivo `FICHA...` sem
   nenhum desses campos não é usado como ficha.
3. **Apostila**: um `.md` por unidade de leitura. O título é o primeiro `# Título`.
   Várias apostilas na mesma SA viram várias unidades, na ordem do nome do arquivo.
   Versões da mesma apostila contam uma vez só: mesmo nome com outra extensão, o nome
   terminado em `_autocontido`, `_standalone`, `_offline`, `_aluno` ou `_principal`, ou um
   HTML com o mesmo título do `.md`. Vale o `.md`; entre dois HTML, o nome sem sufixo.
   Se só houver `.html`, ela vai como ZIP escondido na Biblioteca; só vira unidade quando
   o conversor de HTML existir e a pasta for importada de novo. Prefira sempre o `.md`.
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
   numa pasta comum como `assets/`), que só vão dentro do ZIP de uma apostila HTML. Tipos
   que o IClass não mostra direto (`.py`, `.ino`...) entram dentro de um ZIP.
7. **Manifesto** (opcional): `manifesto.json` com `{"arquivos": [{"caminho", "sha256"}]}`
   ou um `SHA256SUMS` no formato do `sha256sum`. Arquivo diferente ou faltando vira aviso.
8. **O que vai para a Biblioteca do curso**: arquivo solto na raiz (fora a ficha, o índice
   e o manifesto) vai escondido dos alunos; pasta sem papel e sem apostila vai visível.
   Exceções: sem nenhuma pasta de SA, as apostilas soltas na raiz viram um módulo só e os
   arquivos soltos vão, visíveis, para a Biblioteca desse módulo; sem apostila nenhuma, a
   pasta fora do padrão vira módulo só com os arquivos dela (e, sem nenhuma pasta, tudo
   vira um módulo só). Um `.md` dentro de `anexos/` vai como arquivo para baixar, não como
   apostila (com aviso no relatório).

A pasta da unidade pode vir dentro de outras (`Pacote/RDX/...` num ZIP) e pode ter
qualquer nome, até `Materiais` ou `Arquivos`: o IClass desce enquanto tudo estiver dentro
de uma pasta só e fica com a pasta mais funda que tem a ficha ou as SAs logo dentro.
As SAs também podem estar juntas numa pasta ao lado da ficha, até com nome de papel
(`FICHA_UC_<SIGLA>.md` e `Situacoes/SA1_...`, ou `Materiais/SA1_...`, `Materiais/SA2_...`):
cada uma vira um módulo. Numa pasta com nome de papel (`anexos`, `imagens`...), só a SA com
apostila; `Anexos/SA1/lista.pdf` ao lado de `SA1/apostila.md` fica como anexo do curso.
As pastas `_professor/` e de simuladores nunca viram módulo.

Nada disso recusa a pasta: nome fora do padrão, ficha faltando ou link quebrado viram
avisos no relatório da importação. Só é recusada a pasta sem nenhum arquivo que possa
entrar no curso (sem apostila, PDF, planilha ou documento).

## Refazer o manifesto

Na pasta da unidade (Linux ou Git Bash no Windows):

```
find . -type f ! -name SHA256SUMS ! -name manifesto.json -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
```

O `uc-exemplo/manifesto.json` está em JSON; depois de mudar um arquivo do exemplo,
refaça o sha256 dele (os testes conferem os 18 arquivos). Os arquivos de texto do exemplo
usam LF; os testes desfazem o CRLF de um checkout do Windows antes de conferir.
