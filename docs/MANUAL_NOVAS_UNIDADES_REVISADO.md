# 📖 MANUAL REVISADO — Criação de Novas Unidades, Apostilas, Atividades e Avaliações do IClass

> **Uso deste documento:** este manual orienta qualquer pessoa, equipe de conteúdo, gerador de material ou IA que for criar conteúdo para o IClass. Ele define o padrão de qualidade do **material de estudo dos alunos** (apostilas, atividades, avaliações, gabaritos e rubricas) e o **formato técnico** que o IClass lê: a pasta da unidade, o Markdown da apostila, os blocos de código, as fórmulas e os avisos.
>
> - **Seções 1 a 15**: o padrão pedagógico (o que escrever).
> - **Seções 16 a 21**: o formato para o IClass (como entregar). Quem só entrega material pronto pode começar pela seção 16.
> - **Seções 22 a 29**: listas de conferência, pedidos prontos para uma IA e o resumo.
>
> Quem entrega a apostila como página HTML com visual próprio ou partes interativas (exercício que confere a resposta, simulador, animação) segue também o [guia do material web](./GUIA_MATERIAL_WEB.md) (veja a seção 19).
>
> Este manual e o guia do material web ficam na pasta `docs` do código do IClass (não vêm no pacote instalado na escola). Para passar a quem prepara o material, mande os dois arquivos juntos.

### Termos usados neste manual

- **Unidade** (ou **pasta da unidade**): o conjunto de material de uma disciplina, entregue numa pasta. No IClass ela vira uma **disciplina** do curso.
- **Módulo**: cada parte da unidade, numa pasta própria dentro da pasta da unidade. No IClass vira um **módulo** do curso.
- **Apostila**: o texto de estudo do aluno. No IClass, cada apostila vira uma **unidade de leitura** (o que as seções 5 a 15 chamam de "Unidade X").
- **Perfil de importação**: os nomes que uma escola usa para a ficha, para as pastas de módulo e para as capacidades. O perfil que vem com o IClass é o **"Unidade curricular com Situações de Aprendizagem"**, o modelo do SENAI, a primeira escola que usa o IClass: nele a unidade é a *Unidade curricular* (UC), a ficha é o arquivo `FICHA_UC_<SIGLA>.md` e cada módulo é uma *Situação de Aprendizagem* (`SA1`, `SA2`...). Os exemplos deste manual usam esse perfil, mas ele é só o primeiro: outra escola pode ter outro perfil, com outros nomes, sem mudar o IClass.

---

## 1. Objetivo do manual

Este manual existe para garantir que cada nova unidade criada no IClass tenha:

- conteúdo alinhado à referência curricular;
- apostila clara, completa e adequada ao nível dos alunos;
- atividades práticas conectadas ao mercado de trabalho;
- avaliação justa, corrigível e baseada apenas no que foi ensinado;
- gabarito seguro, sem exposição indevida ao aluno;
- arquivos organizados do jeito que o IClass lê (seções 16 a 21);
- integração correta com módulos, unidades, avaliações e índice do curso.

A regra principal é:

> **Se está na avaliação, deve ter sido ensinado na apostila. Se está na referência curricular, deve estar coberto em alguma unidade.**

---

## 2. Papel deste manual dentro do IClass

Este documento não é apenas um tutorial de arquivos. Ele é um **contrato de produção pedagógica**.

Sempre que uma nova unidade for criada, a IA ou pessoa responsável deve seguir este fluxo:

```txt
Referência curricular oficial
        ↓
Mapa de tópicos da unidade
        ↓
Objetivos de aprendizagem
        ↓
Apostila do aluno
        ↓
Atividades práticas
        ↓
Avaliação objetiva
        ↓
Gabarito e rubrica
        ↓
Integração no IClass
```

Nenhuma avaliação deve ser criada antes da apostila estar pronta.
Nenhuma pergunta deve ser criada se o conteúdo correspondente não estiver explicado no material do aluno.

---

## 3. Público-alvo do conteúdo

O conteúdo deve ser escrito para alunos de cursos técnicos e de formação profissional.

### Perfil esperado

- Idade aproximada: **16 a 22 anos**.
- Formação: ensino médio ou técnico em andamento.
- Contexto: preparação para indústria, escritórios, manutenção, tecnologia, infraestrutura, programação, produtividade e mundo do trabalho.
- Necessidade: aprender com exemplos claros, linguagem direta e aplicação prática.

### Linguagem obrigatória

A apostila deve usar linguagem:

- natural;
- didática;
- acessível;
- profissional, mas sem excesso de termos difíceis;
- com explicações antes de termos técnicos;
- com exemplos práticos do Brasil;
- com analogias quando o assunto for abstrato;
- com tom de professor explicando em sala.

Evitar:

- linguagem excessivamente acadêmica;
- frases genéricas de IA;
- conteúdo superficial;
- listas enormes sem explicação;
- avaliações com pegadinhas injustas;
- perguntas sobre temas não ensinados.

---

## 4. Referências curriculares

Cada curso tem arquivos de referência curricular que definem o que deve ser ensinado.

### Exemplo: as referências do curso de demonstração do IClass

```txt
FUTEC.pdf.txt  → Fundamentos de TI — 80h
FECOP.pdf.txt  → Colaboração e Produtividade — 120h
IRCOM.pdf.txt  → Instalação de Recursos Computacionais — 120h
```

Cada referência deve ser tratada como fonte principal de tópicos. Quando a escola tem uma ficha da unidade (seção 17), ela é a referência.

### Estrutura esperada de uma nova referência

```txt
UNIDADE: [Nome da unidade] - XX horas
MÓDULO: [Nome do Módulo]

Objetivo Geral:
[Descrição do objetivo]

1. Tópico Principal
1.1. Subtópico
1.2. Subtópico

2. Tópico Principal
2.1. Subtópico
2.2. Subtópico
```

---

## 5. Mapeamento curricular antes de escrever

Antes de criar uma apostila, é obrigatório montar o mapa da unidade.

### Modelo de mapa

```markdown
# Mapa da Unidade X

## Unidade
Unidade X — [Título]

## Módulo
[Sigla da unidade ou nome do módulo]

## Carga horária estimada
XX horas

## Tópicos oficiais cobertos
- Tópico 1: [nome]
- Tópico 1.1: [nome]
- Tópico 1.2: [nome]

## Objetivos de aprendizagem
Ao final desta unidade, o aluno deverá ser capaz de:
- explicar [conceito];
- identificar [elemento];
- aplicar [procedimento];
- resolver [situação prática];
- evitar [erro comum].

## Evidências de aprendizagem
O aluno demonstrará aprendizagem por meio de:
- atividade prática;
- checklist;
- quiz;
- avaliação objetiva;
- entrega ou resolução de problema.
```

---

## 6. Estrutura obrigatória da apostila

Cada apostila deve ser um material de estudo completo, não apenas um resumo.

### Tamanho mínimo

- Mínimo recomendado: **400 linhas reais de conteúdo**.
- O mínimo não deve ser atingido com repetição artificial.
- A qualidade vale mais que a quantidade, mas apostilas curtas demais não devem ser aceitas.

### Estrutura mínima

Toda apostila deve conter:

```markdown
# 📁 Unidade X: [Título da Unidade]

> **Módulo:** [Nome do módulo]
> **Carga Horária Estimada:** XX horas
> **Foco da Unidade:** [descrição curta]
> **Baseado nos Tópicos Oficiais:** [tópicos]

---

## 🎯 Objetivos de Aprendizagem

Ao final desta unidade, você será capaz de:
- ...
- ...
- ...

---

## 🧭 Por que este conteúdo importa?

[Explicação prática conectando o assunto com trabalho, escola, indústria ou tecnologia.]

---

## 📘 Capítulo 1: [Título] (Tópico X)

### 1.1 Explicação principal

### 1.2 Exemplo prático

### 1.3 Erros comuns

### 1.4 Checklist de entendimento

---

## 📘 Capítulo 2: [Título] (Tópico Y)

---

## 📘 Capítulo 3: [Título] (Tópico Z)

---

## 🛠️ Atividade prática guiada

---

## 🧪 Desafio de fixação

---

## 📌 Resumo da unidade

---

## 📚 Glossário

---

## ✅ Checklist final do aluno
```

O primeiro título `#` vira o nome da unidade de leitura no IClass, exatamente como está escrito (com o emoji, se houver). Prefira um título curto.

---

## 7. Padrão de capítulos

Cada capítulo deve ensinar de verdade. Não basta citar o tema.

### Cada capítulo deve conter

- explicação do conceito;
- motivo pelo qual o conceito é importante;
- exemplo prático;
- analogia simples, quando útil;
- aplicação no trabalho;
- erros comuns;
- miniatividade ou pergunta de reflexão;
- conexão com o próximo assunto.

### Modelo de capítulo

```markdown
## 📘 Capítulo 1: Sistemas Operacionais (Tópico 1)

### O que é?
[Explicação simples.]

### Por que isso importa?
[Aplicação prática.]

### Exemplo do dia a dia
[Analogia ou situação real.]

### Exemplo no ambiente profissional
[Indústria, escritório, laboratório, manutenção, suporte técnico etc.]

### Erros comuns
- Erro 1: ...
- Erro 2: ...

### Atividade rápida
[Questão ou prática curta.]
```

---

## 8. Padrão de atividades práticas

Toda unidade deve ter pelo menos uma atividade prática.

### Tipos permitidos

- checklist de configuração;
- análise de caso;
- simulação de atendimento técnico;
- pesquisa orientada;
- prática em computador;
- preenchimento de tabela;
- comparação de tecnologias;
- resolução de problema;
- mini projeto;
- atividade em dupla ou grupo.

### Modelo de atividade prática

```markdown
## 🛠️ Atividade Prática: [Nome da atividade]

### Objetivo
[O que o aluno vai praticar.]

### Situação-problema
[Contexto realista.]

### Materiais necessários
- Computador
- Internet, se necessário
- Software X, se necessário

### Passo a passo
1. ...
2. ...
3. ...

### Entrega esperada
O aluno deve entregar:
- ...

### Critérios de sucesso
- [ ] Conseguiu executar o procedimento.
- [ ] Explicou o resultado.
- [ ] Evitou os erros principais.
```

---

## 9. Padrão de avaliação

As avaliações são parte do material dos alunos, mas precisam ser controladas pelo IClass.

### Regra principal

A prova deve avaliar o que foi ensinado na apostila.

Não criar perguntas sobre:

- conteúdo não explicado;
- curiosidades externas;
- detalhes irrelevantes;
- informações desatualizadas;
- pegadinhas ambíguas;
- assuntos que exigem internet se a aula não trabalhou isso.

### Quantidade de perguntas

Cada avaliação deve ter:

- **exatamente 20 questões**;
- múltipla escolha;
- alternativas `a`, `b`, `c`, `d`;
- apenas uma alternativa correta por questão;
- gabarito no final;
- rubrica ou Boss Fight quando houver atividade prática.

### Distribuição recomendada

```txt
Questões 1 a 5    → conceitos básicos
Questões 6 a 10   → compreensão e aplicação
Questões 11 a 15  → situações práticas
Questões 16 a 20  → análise, erros comuns e tomada de decisão
```

### Níveis de dificuldade

A avaliação deve ter equilíbrio:

```txt
30% fácil      → verifica compreensão básica
50% média      → exige aplicação do conteúdo
20% desafiadora → exige análise de cenário
```

---

## 10. Formato obrigatório da avaliação

```markdown
# 📝 Avaliação: Unidade X — [Título da Unidade]

> **Módulo:** [Sigla da unidade ou nome do módulo]
> **Tema:** [Tema]
> **Conteúdo-base:** [Apostila correspondente]
> **Quantidade de questões:** 20

---

## Parte 1: Quiz Teórico

**1. [Pergunta clara e objetiva]**

a) [Alternativa plausível]
b) [Alternativa plausível]
c) [Alternativa correta]
d) [Alternativa plausível]

**2. [Pergunta]**

a) ...
b) ...
c) ...
d) ...

[continuar até a questão 20]

---

<details>
<summary><b>GABARITO</b></summary>

1. c
2. a
3. d
4. b
5. a
6. c
7. b
8. d
9. a
10. c
11. b
12. d
13. a
14. c
15. b
16. d
17. a
18. b
19. c
20. d

</details>
```

Este é o formato de escrita da avaliação. Para virar prova no IClass, as questões entram pelo Banco de questões (seção 21).

---

## 11. Regras de qualidade das questões

Cada questão deve ser:

- clara;
- objetiva;
- sem dupla interpretação;
- conectada a um conteúdo da apostila;
- adequada ao nível técnico;
- contextualizada quando possível;
- corrigível automaticamente.

### Alternativas

As alternativas devem:

- ter tamanho parecido;
- ser plausíveis;
- evitar opções absurdas;
- evitar “todas as anteriores”;
- evitar “nenhuma das anteriores”, salvo necessidade real;
- não denunciar a correta por ser muito mais longa;
- não repetir a mesma letra correta em sequência excessiva.

### Cada questão deve ter rastreabilidade

Ao criar uma avaliação, a IA deve montar uma tabela de rastreabilidade:

```markdown
## 🔎 Mapa da Avaliação

| Questão | Tópico da apostila | Capítulo | Habilidade avaliada | Nível |
|--------|--------------------|----------|---------------------|-------|
| 1 | Sistemas Operacionais | Cap. 1 | Identificar conceito | Fácil |
| 2 | Hardware | Cap. 2 | Aplicar conceito | Médio |
```

Essa tabela pode ficar no arquivo de avaliação ou em uma área interna para revisão do professor.

---

## 12. Segurança do gabarito

O gabarito pode existir no markdown para importação e revisão, mas o sistema não deve exibir respostas corretas ao aluno antes da prova ser encerrada ou liberada para revisão.

### Regras

- O gabarito deve ficar no final do arquivo.
- Usar `<details>` apenas como padrão de organização do markdown.
- Em apostila (material do aluno), o gabarito do professor fica sob o título `## Gabarito do professor` (forma recomendada) ou num `<details><summary>Gabarito do professor</summary>`. O sistema tira esse trecho da apostila do aluno: o título vai até o próximo título de nível igual ou menor, com os subtítulos de dentro (`### Questão 1`); o `<details>` sai inteiro.
- O rótulo em negrito no começo de um bloco (`**Gabarito do professor**`, `<strong>`, `<b>`, também dentro de itálico ou de `<span>`) protege até o fim da seção em que está (até o próximo título de nível igual ou menor que o da seção; sem título acima, até o próximo `#` ou `##`), sozinho ou com as respostas no mesmo parágrafo (`**Gabarito do professor:** 1-B, 2-C`): o que vem depois dele na seção (listas, `<p>`, blocos de código) sai junto. Rótulo em célula de tabela e negrito quebrado em duas linhas não são reconhecidos. Para deixar claro onde o gabarito acaba, use o título `## Gabarito do professor`.
- Marca do professor: professor(a), prof., profs., profa. (ou Prof&ordf;), instrutor(a), docente, exclusivo(a). "Gabarito" sem a marca ("Gabarito dos exercícios", "Ver Resposta") é tratado como autocorreção do aluno e aparece. Código (bloco cercado, código inline ou `<pre>`) nunca é mexido.
- Comentários HTML (`<!-- ... -->`) nunca chegam ao aluno: o sistema tira todos da apostila servida, antes de procurar títulos e rótulos (um comentário no meio do título não o esconde). Não use comentário para esconder gabarito; use o título acima.
- Na pasta da unidade, a avaliação com o gabarito nunca fica solta na pasta do módulo: ela vai em `_professor/` (seção 21).
- No sistema real, a correção deve acontecer no servidor.
- O frontend não deve ser fonte única de validação.
- A prova só deve aparecer para o aluno quando liberada para a turma.

---

## 13. Boss Fight e rubrica

Quando a unidade tiver prática mais complexa, criar uma seção chamada **Boss Fight**.

### Modelo

```markdown
## 🏆 Boss Fight: [Desafio Final]

### Situação
[Problema realista.]

### Missão do aluno
[O que precisa resolver.]

### Entrega
- Arquivo, resposta, print, tabela ou explicação.

### Rubrica de avaliação

| Critério | Excelente | Adequado | Precisa melhorar | Pontos |
|---------|-----------|----------|------------------|--------|
| Entendimento | Explica com clareza | Explica parcialmente | Não explica | 0-2 |
| Execução | Executa corretamente | Executa com pequenos erros | Não conclui | 0-4 |
| Organização | Entrega bem organizada | Entrega aceitável | Entrega confusa | 0-2 |
| Justificativa | Justifica decisões | Justifica parcialmente | Não justifica | 0-2 |
```

---

## 14. Modelo completo de apostila

```markdown
# 📁 Unidade X: [Título da Unidade]

> **Módulo:** [Nome do módulo]
> **Carga Horária Estimada:** XX horas
> **Foco:** [Descrição breve]
> **Baseado nos Tópicos Oficiais:** [Tópico X, X.1, X.2]

---

## 🎯 Objetivos de Aprendizagem

Ao final desta unidade, você será capaz de:
- ...
- ...
- ...

---

## 🧭 Por que este conteúdo importa?

[Texto introdutório contextualizado.]

---

## 📘 Capítulo 1: [Título] (Tópico X)

### O que é?

### Por que isso importa?

### Exemplo prático

### Erros comuns

### Atividade rápida

---

## 📘 Capítulo 2: [Título] (Tópico Y)

---

## 📘 Capítulo 3: [Título] (Tópico Z)

---

## 🛠️ Atividade Prática Guiada

### Objetivo

### Situação-problema

### Passo a passo

### Entrega esperada

---

## 🧪 Desafio de Fixação

---

## 📌 Resumo da Unidade

---

## 📚 Glossário

| Termo | Significado |
|------|-------------|
| ... | ... |

---

## ✅ Checklist Final

- [ ] Entendi os conceitos principais.
- [ ] Consegui explicar com minhas palavras.
- [ ] Fiz a atividade prática.
- [ ] Sei evitar os erros comuns.
```

---

## 15. Modelo completo de avaliação

```markdown
# 📝 Avaliação: Unidade X — [Título da Unidade]

> **Módulo:** [Nome]
> **Tema:** [Tema]
> **Apostila-base:** [Nome do arquivo da apostila]
> **Quantidade de questões:** 20

---

## 🔎 Mapa da Avaliação

| Questão | Conteúdo avaliado | Capítulo da apostila | Dificuldade |
|--------|-------------------|----------------------|-------------|
| 1 | ... | Capítulo 1 | Fácil |
| 2 | ... | Capítulo 1 | Médio |

---

## Parte 1: Quiz Teórico

**1. [Pergunta]**

a) ...
b) ...
c) ...
d) ...

[Questões 2 a 20]

---

<details>
<summary><b>GABARITO</b></summary>

1. a
2. b
3. c
4. d
5. a
6. b
7. c
8. d
9. a
10. b
11. c
12. d
13. a
14. b
15. c
16. d
17. a
18. b
19. c
20. d

</details>
```

---

## 16. Como o material entra no IClass

Há dois caminhos. Nos dois, a apostila é escrita no Markdown da seção 18.

### Material feito fora do IClass (equipe de conteúdo, gerador de material, IA)

Entregue a **pasta da unidade** (seção 17), ou o ZIP dela. Quem importa é o administrador, ou o professor que tem a permissão **Gerenciar cursos**, no painel do IClass.

> **Situação nesta versão:** a tela que importa a pasta da unidade ainda está sendo feita e chega numa próxima atualização do IClass, em **Cursos e turmas**. O IClass já sabe ler a pasta do jeito das seções 17 a 21, e essa tela vai seguir essas regras: a pasta pode ser preparada desde já. Hoje o botão **Importar curso** de **Cursos e turmas** só aceita o pacote exportado de outro IClass (**Exportar curso**), não a pasta da unidade.

Na importação:

- cada pasta de módulo vira um módulo do curso e a ficha vira a disciplina (nome, sigla, carga horária);
- cada apostila vira uma unidade de leitura do aluno;
- PDFs, planilhas e anexos vão para a Biblioteca do módulo, onde o aluno baixa (o arquivo solto na raiz da pasta vai escondido dos alunos: seção 17, regra 12);
- a versão do professor e o material da equipe ficam guardados e escondidos dos alunos (por enquanto a Biblioteca não mostra os arquivos escondidos nem para a equipe: guarde a pasta original);
- a apostila HTML com programa, visual próprio (`<style>` ou folha de estilo) ou partes interativas abre como foi feita, numa área protegida, e é o que o aluno vê primeiro (seção 19).

A importação gera um relatório do que entrou e do que ficou de fora, com os avisos (nome fora do padrão, imagem que falta, link quebrado, arquivo grande demais). Ela é tudo ou nada: se algo der errado, nada é gravado. Depois de importar, o professor confere com **Ver como aluno** e libera as apostilas para a turma em **Materiais e liberação**.

Quem entrega a pasta **não** escolhe nomes internos: o IClass cria sozinho o nome de cada apostila (como `Apostila_LOGP_SA1_1_mxcmarg8`, em que o fim é uma etiqueta que muda a cada importação), o índice do curso e os dados do portal do aluno. Não existe comando para gerar dados nem índice HTML para atualizar.

### Material escrito no próprio IClass

O **Editor de Conteúdo** escreve e corrige as apostilas do curso. **Novo** cria uma unidade num módulo, com a apostila e a avaliação vazias, já ligadas ao módulo; depois de criar, libere a apostila em **Materiais e liberação**. O Editor mostra o texto como foi escrito: as cores do código, as fórmulas e os avisos aparecem no leitor do aluno (use **Ver como aluno** para conferir).

---

## 17. A pasta da unidade

O IClass transforma a pasta de **uma unidade** (ou o ZIP dessa pasta) em parte de um curso. Ele lê a pasta guiado pelo perfil de importação; os nomes abaixo são os do perfil padrão (Unidade curricular com Situações de Aprendizagem). Um caso que este manual não cobre não recusa a pasta: o relatório da importação diz o que o IClass fez com cada arquivo.

### A árvore da pasta

```txt
minha-unidade/                  a pasta (ou o ZIP dela) que vai para o IClass
  FICHA_UC_LOGP.md              ficha da unidade (opcional): nome, sigla, carga horária, objetivo
  index.md                      página de entrada (opcional): não vira unidade
  manifesto.json                sha256 de cada arquivo (opcional): o IClass confere
  cronograma.pdf                arquivo solto na raiz: vai para a Biblioteca do curso, escondido dos alunos
  anexos/
    regulamento.pdf             material do curso inteiro: vai para a Biblioteca do curso
  SA1_Algoritmos/               pasta do módulo 1: vira o módulo "SA1 · Algoritmos"
    apostila.md                 a apostila: vira uma unidade
    apostila.pdf                a mesma apostila em PDF: vai para a Biblioteca do módulo
    imagens/
      fluxograma.svg            imagem citada pela apostila: vai junto
      rascunho.png              imagem que nenhuma apostila cita: fica de fora
    anexos/
      lista-de-exercicios.pdf   material para baixar: vai para a Biblioteca do módulo
      notas.csv                 planilha: vai para a Biblioteca do módulo
      resumo.md                 Markdown em anexos/: vai para a Biblioteca do módulo, para baixar; não vira unidade
    _professor/
      apostila_professor.md     versão do professor: escondida dos alunos
      avaliacao-sa1.md          avaliação com o gabarito: escondida dos alunos
  SA2_Variaveis/                pasta do módulo 2: vira o módulo "SA2 · Variaveis"
    apostila.md                 a apostila: vira uma unidade
    simuladores/
      conversor/
        index.html              página com programa: vira uma unidade (página web)
        app.js                  programa da página: vai dentro da página web
  _professor/
    plano-de-ensino.md          material da equipe: escondido dos alunos
```

### Regras da pasta

1. **Pastas de módulo**: o prefixo do perfil seguido do número. No perfil padrão: `SA1`, `SA01`, `sa-1`, `SA1_Algoritmos` ou `Situação de Aprendizagem 1`. O que vem depois do número é o título do módulo (`SA1 · Algoritmos`). Maiúsculas, acentos, `_`, `-`, `.` e espaço não fazem diferença.
2. **Ficha** (opcional): `FICHA_UC_<SIGLA>.md` na raiz, só uma por pasta (veja o exemplo abaixo). Sem ficha, a importação usa o nome da pasta e avisa.
3. **Apostila**: um `.md` por unidade de leitura, com o título no primeiro `# Título`. Várias apostilas na mesma pasta de módulo viram várias unidades, na ordem do nome do arquivo. A mesma apostila em outro formato conta uma vez só: mesmo nome com outra extensão, nome terminado em `_autocontido`, `_standalone`, `_offline`, `_aluno` ou `_principal`, ou um HTML com o mesmo título do `.md`. O texto da unidade é o do `.md` e o PDF vai para a Biblioteca do módulo. O HTML depende do que tem dentro (seção 19):
   - **com programa, estilo próprio ou partes interativas** (`<script>`, `<style>`, folha de estilo, campo, botão...), ele vira a **página web** da unidade, e **é ela que o aluno abre primeiro**; o texto do `.md` fica no botão **Versão em texto**. Com `apostila.md`, `apostila_autocontido.html` (com `<style>`, como quase todo HTML autocontido) e `apostila.pdf`, o aluno abre primeiro o `apostila_autocontido.html`, como foi feito. Entre dois HTML assim, vale o de nome sem sufixo (`apostila.html` antes de `apostila_autocontido.html`);
   - **sem nada disso** (só texto, tabelas e imagens), ele fica de fora, e vale o `.md`.

   Para o aluno abrir direto o texto do `.md` no leitor do IClass (com o tema, o tamanho da letra e as anotações dele), entregue o `.md` e o PDF sem a versão HTML com estilo. Só com `.html`, veja a seção 19.
4. **Imagens e links**: caminhos relativos à apostila (`imagens/fluxograma.svg`, `anexos/lista-de-exercicios.pdf`). Nome com espaço vai entre `< >` ou com `%20`. Imagens em PNG, JPG, GIF, WEBP ou SVG. Imagem que nenhuma apostila cita fica de fora. O link para outra apostila da pasta vira o endereço dela no leitor do aluno.
5. **Anexos**: PDF, planilha (`.xlsx`, `.csv`), documento (`.docx`, `.odt`), apresentação (`.pptx`) e vídeo (`.mp4`, `.webm`) vão para a Biblioteca do módulo, para o aluno baixar. Tipos que o IClass não mostra direto (`.py`, `.ino`, `.mp3`...) vão dentro de um ZIP. Um `.md` dentro de `anexos/` também vai para a Biblioteca como arquivo para baixar e **não vira apostila** (o relatório avisa): a apostila fica na pasta do módulo, fora de `anexos/`. A exceção é a unidade que não tem nenhuma apostila fora das pastas de anexos e de imagens (o `.md` solto na raiz, que vai escondido quando há pasta de módulo, não conta): aí o `.md` vira a unidade de leitura (com aviso), porque a única apostila nunca vai como arquivo para baixar.
6. **Professor e equipe**: tudo dentro de `_professor/` ou com nome terminado em `_professor` (`apostila_professor.md`) fica escondido dos alunos. Material de apoio pelo nome (`rubrica`, `gabarito`, `plano de aula`, `plano de ensino`, `critérios de avaliação`, no começo ou no fim do nome) também: nunca vira unidade e vai escondido para a Biblioteca do módulo. O relatório lista esses arquivos em "Só para a equipe".
7. **Página web**: a apostila HTML com programa, estilo próprio ou partes interativas e o simulador (`simuladores/<nome>/index.html`) abrem como foram feitos, numa área protegida (seção 19).
8. **Fica de fora**: programas (`.exe`, `.bat`, `.jar`...) e os arquivos `.md` ou `.html` chamados `README`, `LEIAME`, `LEIA-ME`, `CHANGELOG`, `checklist`, `LICENSE` ou `licença` (só o nome inteiro: `Checklist_SA1.md` vira apostila; ponha-o em `_professor/`). Com outra extensão, como `LEIAME.txt` ou `README.pdf`, o arquivo vai para a Biblioteca como qualquer anexo, e o aluno vê. Estilo, programa e fonte de uma página HTML (`.css`, `.js`, numa pasta comum como `assets/`) só vão dentro da página web que os usa.
9. **Manifesto** (opcional): `manifesto.json` com `{"arquivos": [{"caminho": "...", "sha256": "..."}]}` ou um `SHA256SUMS` no formato do `sha256sum`. Arquivo diferente ou faltando vira aviso.
10. **Nada recusa a pasta**: nome fora do padrão, ficha faltando ou link quebrado viram avisos no relatório. Só é recusada a pasta sem nada para os alunos (sem apostila, PDF, planilha ou documento).
11. **Tamanho**: o que a importação leva para o IClass tem no máximo 200 MB e 5.000 arquivos, e cada arquivo no máximo 200 MB (a página web conta com tudo o que ela usa). O que passa disso fica de fora, com aviso no relatório; a página web grande demais fica de fora, e a unidade dela fica só com o texto. Vídeo e som pesam: prefira vídeos curtos e comprimidos e deixe de fora o que não é material do aluno.
12. **Arquivo solto na raiz**: o arquivo direto na pasta da unidade (fora a ficha, o `index.md` e o manifesto), como um `cronograma.pdf` ou um `plano.md`, vai para a Biblioteca **do curso**, **escondido dos alunos** (costuma ser planejamento do professor), e o `.md` solto ali não vira apostila. O que é para o aluno vai na pasta do módulo (em `anexos/`) ou, se é do curso inteiro, numa pasta `anexos/` na raiz: aí vai visível, para a Biblioteca do curso. Sem nenhuma pasta de módulo é diferente: as apostilas soltas na raiz viram um módulo só, e os arquivos soltos vão, visíveis, para a Biblioteca desse módulo.

A pasta da unidade pode vir dentro de outras (`Pacote/LOGP/...` num ZIP): o IClass desce até a pasta que tem a ficha ou as pastas de módulo.

### Exemplo de ficha

```markdown
# Ficha da unidade: Introdução à Lógica de Programação

| Campo | Valor |
|---|---|
| Unidade curricular | Introdução à Lógica de Programação |
| Sigla | LOGP |
| Curso | Curso Técnico de Exemplo |
| Carga horária | 40 h |
| Nº de encontros | 10 |
| Período | 2027-1 |
| Turma | T1 |
| Docente | Professora Exemplo |

## Objetivo

Desenvolver o raciocínio lógico para descrever soluções em passos e escrever os primeiros programas.

## Capacidades técnicas

- CT1 — Descrever um problema como uma sequência de passos.
- CT2 — Representar um algoritmo em fluxograma.

## Capacidades socioemocionais

- CS1 — Trabalhar em equipe na resolução de problemas.

## Conhecimentos

- K1 — Algoritmos
  - K1.1 — Sequência, decisão e repetição
```

Com essa ficha, o IClass cria a disciplina **LOGP** (Introdução à Lógica de Programação, 40 h), usa o objetivo como descrição do curso e lista no relatório as capacidades CT1, CT2 e CS1 e os conhecimentos K1 e K1.1 (o K1.1 fica ligado ao K1). Os campos lidos são: Unidade curricular (nome), Sigla, Curso, Módulo, Carga horária (`40 h` ou `40 horas`), Nº de encontros, Período, Turma, Turno, Docente e Ambientes. Os encontros e o período ficam no relatório, para o professor cadastrar as aulas no calendário da turma.

- Os campos podem vir numa tabela `| Campo | Valor |`, em linhas `Campo: valor` ou no cabeçalho `---` do topo.
- A sigla vem do campo `Sigla`; sem ele, do nome do arquivo (`FICHA_UC_LOGP.md` dá LOGP). O fim de cópia ou de versão do nome não entra na sigla: `FICHA_UC_LOGP (1).md`, `FICHA_UC_LOGP_v2.md`, `FICHA_UC_LOGP-final.md` e `FICHA_UC_LOGP - Cópia.md` também dão LOGP.
- O objetivo pode vir numa linha só em negrito (`**Desenvolver o raciocínio lógico...**`) logo abaixo do título da seção, também curto e sem ponto quando fica sozinho na seção; depois do texto do objetivo, uma linha só em negrito fecha a seção. A seção do objetivo sem texto vira aviso no relatório.
- Capacidades e conhecimentos são linhas que começam pelo código, em lista ou tabela, com `—`, `–`, `-`, `:` ou `.` entre o código e o texto. Tipos do perfil padrão: `CB` (básicas), `CT` (técnicas), `CS` (socioemocionais) e `K` (conhecimentos).

---

## 18. Escrever a apostila em Markdown

A apostila é Markdown comum (o do GitHub). Tudo desta seção vale no **leitor do aluno**, na pré-visualização **Ver como aluno** e na apostila impressa ou salva em PDF pelo aluno. Nas instruções de tarefa, nas questões de prova e na Ajuda, o código não tem cores e fórmulas e avisos aparecem como foram escritos.

### O básico

- **Títulos**: `#` é o título da apostila (um só); `##` e `###` são as seções. Com 3 ou mais seções, o leitor mostra o sumário "Nesta unidade".
- **Listas** com `-` ou `1.`, e listas de conferência com `- [ ]` e `- [x]`.
- **Tabelas** no formato do GitHub (`| A | B |` e `|---|---|`). Tabela larga rola dentro da própria caixa no celular. Tabela com célula mesclada vai em HTML (`<table>` com `colspan` ou `rowspan`).
- **Imagens**: `![descrição da imagem](imagens/arquivo.svg)`. Escreva sempre a descrição: é o que o leitor de tela lê para o aluno que não enxerga a imagem. A imagem que é só enfeite leva a marca de decorativa (seção 20, "Acessibilidade da apostila").
- **Mostrar e esconder**: `<details><summary>Ver resposta</summary>`, uma linha em branco, o texto (com Markdown) e `</details>` depois de outra linha em branco.
- **Outros**: `~~riscado~~`, `<sub>`, `<sup>`, `<kbd>Ctrl</kbd>` e `<mark>destaque</mark>`.
- **O que não entra**: o HTML da apostila perde `style` e `class` (o visual é o do IClass), e `<script>`, `<iframe>`, `<style>` e `<svg>` escritos no meio do texto saem (o desenho SVG vai como arquivo de imagem). Diagrama escrito como código (Mermaid) não é desenhado: mande o diagrama como imagem (SVG ou PNG).
- **Nota de rodapé** (`[^1]`) não existe no IClass: não use. A nota com frase aparece como texto comum, com o `[^1]` à vista; a nota com uma palavra só ou com um endereço (`[^1]: https://...`), sozinha no parágrafo, é pior: o `[^1]` do texto vira um link e o texto da nota some. Marque a chamada com `(1)` e escreva as notas numa lista numerada no fim da apostila, numa seção `## Notas` ou `## Fontes` (o endereço escrito na lista vira link).

### Blocos de código

O código vai entre três crases, com a linguagem logo depois das crases de abertura:

````markdown
```python
def media(notas):
    return sum(notas) / len(notas)
```
````

O leitor pinta o bloco (palavras-chave, textos, comentários, números e nomes de função) e mostra em cima o nome da linguagem e o botão **Copiar**. Na impressão saem as cores, sem o botão. Código no meio da frase vai entre uma crase só: `` `print()` ``.

### Linguagens aceitas

Maiúsculas não fazem diferença (```` ```Python ```` vale o mesmo que ```` ```python ````).

| O aluno vê | Escreva depois das três crases | Cores |
|---|---|---|
| C | `c`, `h` | sim |
| C++ | `cpp`, `c++`, `cc`, `cxx`, `hpp` | sim |
| Arduino | `arduino`, `ino` | sim |
| C# | `csharp`, `cs`, `c#` | sim |
| Java | `java` | sim |
| Kotlin | `kotlin`, `kt` | sim |
| JavaScript | `javascript`, `js`, `jsx`, `mjs`, `node` | sim |
| TypeScript | `typescript`, `ts`, `tsx` | sim |
| PHP | `php` | sim |
| Go | `go`, `golang` | sim |
| Dart | `dart` | sim |
| Swift | `swift` | sim |
| Rust | `rust`, `rs` | sim |
| Python | `python`, `py`, `python3` | sim |
| SQL | `sql`, `mysql`, `postgresql`, `postgres`, `pgsql`, `sqlite`, `plsql`, `tsql` | sim |
| Shell | `shell`, `sh`, `zsh` | sim |
| Bash | `bash` | sim |
| Terminal | `console`, `terminal` | sim |
| PowerShell | `powershell`, `ps1`, `ps`, `pwsh` | sim |
| Prompt de comando | `cmd`, `bat`, `batch` | sim |
| HTML | `html`, `htm`, `xhtml` | sim |
| XML | `xml` | sim |
| SVG | `svg` | sim |
| CSS | `css` | sim |
| SCSS | `scss` | sim |
| Less | `less` | sim |
| JSON | `json`, `jsonc`, `json5` | sim |
| Excel | `excel`, `xls`, `xlsx` | sim |
| Fórmula | `formula`, `formulas` | sim |
| Planilha | `planilha` | sim |
| Texto | `text`, `txt`, `plain`, `plaintext`, `texto`, `none` | não |

- **Excel, Fórmula e Planilha** são para fórmulas de planilha (`=SOMA(B2:B5)`, `=SE(A1>7;"Aprovado";"Reprovado")`).
- **Outra linguagem** (por exemplo `mermaid` ou `yaml`): o bloco aparece sem cores, com o nome que você escreveu (em minúsculas, até 24 letras).
- **Sem linguagem**: o bloco aparece sem cores, com o nome "Código". Escreva sempre a linguagem.
- Bloco com mais de 20.000 caracteres aparece sem cores (para não pesar no celular).

### Fórmulas

Fórmula de matemática ou de física vai em LaTeX entre cifrões, e o aluno vê a fórmula desenhada (o leitor de tela também lê):

- **Na linha do texto**: `$V = R \cdot I$`. O primeiro `$` vem colado no começo da fórmula (sem espaço depois dele, e sem letra nem número logo antes) e o último colado no fim (sem espaço antes dele, e sem letra nem número logo depois).
- **Em destaque**, sozinha no parágrafo: `$$\frac{a}{b}$$`. Pode ocupar várias linhas, sem linha em branco no meio:

```markdown
$$
\sum_{i=1}^{n} x_i
$$
```

- A fórmula não atravessa parágrafo, não tem crase dentro e tem no máximo 2.000 caracteres.
- O IClass entende o LaTeX da tabela abaixo, e só ele. O que ele não entende (`\begin{...}`, `&`, `\\`, um comando que não está na tabela) aparece como o LaTeX escrito, em letra de código, para o professor ver e corrigir. Para uma fórmula mais complexa (matriz, sistema de equações, fórmula alinhada), use uma imagem.
- **Fórmula que termina numa letra maiúscula solta**, depois de espaço ou parêntese (`= F$`, `\cdot I$`), pode ser lida como preço em moeda (como em `de 5 para R$`) e ficar como texto, com os cifrões à vista e sem aviso nenhum. Isso acontece, por exemplo, quando ela tem uma palavra (duas letras minúsculas seguidas, também dentro de `\text{}` ou `\mathrm{}`), quando não tem sinal de conta (`=`, `+`, `-`, `\cdot`...) ou quando vem um número logo depois do último `$`. Para não depender disso, ponha a última letra entre chaves (`$\text{força} = {F}$`) ou escreva a fórmula de modo que ela não termine na letra solta (`$F = \text{força}$`). Os exemplos estão na tabela "Fórmula ou texto".

### Comandos aceitos nas fórmulas

| O que | Escreva | Exemplo |
|---|---|---|
| Potência, índice e linha | `x^2`, `x_1`, `a_{n+1}`, `f'(x)` | `$x^2 + y^2$`, `$H_2O$`, `$f'(x) = 2x$` |
| Fração | `\frac{a}{b}`, `\dfrac{a}{b}`, `\tfrac{a}{b}`, `\cfrac{a}{b}` | `$\frac{1}{2}$` |
| Raiz | `\sqrt{x}`, `\sqrt[3]{x}` | `$\sqrt{2}$`, `$\sqrt[3]{8} = 2$` |
| Letras gregas minúsculas | `\alpha`, `\beta`, `\gamma`, `\delta`, `\epsilon`, `\varepsilon`, `\zeta`, `\eta`, `\theta`, `\vartheta`, `\iota`, `\kappa`, `\lambda`, `\mu`, `\nu`, `\xi`, `\pi`, `\varpi`, `\rho`, `\varrho`, `\sigma`, `\varsigma`, `\tau`, `\upsilon`, `\phi`, `\varphi`, `\chi`, `\psi`, `\omega` | `$2\pi r$`, `$\lambda = \frac{v}{f}$`, `$\sigma^2$` |
| Letras gregas maiúsculas | `\Gamma`, `\Delta`, `\Theta`, `\Lambda`, `\Xi`, `\Pi`, `\Sigma`, `\Upsilon`, `\Phi`, `\Psi`, `\Omega` | `$\Delta t$`, `$R = 10\,\Omega$` |
| Contas | `\cdot`, `\times`, `\div`, `\pm`, `\mp`, `\ast`, `\star`, `\circ`, `\bullet`, `\oplus`, `\otimes` | `$a \cdot b$`, `$x = 2 \pm 1$` |
| Comparação | `\le`, `\leq`, `\ge`, `\geq`, `\neq`, `\ne`, `\approx`, `\equiv`, `\sim`, `\simeq`, `\cong`, `\propto`, `\ll`, `\gg`, `\lt`, `\gt` | `$x \le 10$`, `$\pi \approx 3,14$` |
| Setas | `\to`, `\rightarrow`, `\leftarrow`, `\leftrightarrow`, `\Rightarrow`, `\Leftarrow`, `\Leftrightarrow`, `\implies`, `\iff`, `\mapsto`, `\uparrow`, `\downarrow` | `$x \to \infty$`, `$a > b \Rightarrow b < a$` |
| Conjuntos e lógica | `\in`, `\notin`, `\ni`, `\subset`, `\subseteq`, `\supset`, `\supseteq`, `\cup`, `\cap`, `\setminus`, `\emptyset`, `\varnothing`, `\forall`, `\exists`, `\neg`, `\lnot`, `\land`, `\wedge`, `\lor`, `\vee` | `$x \in A \cup B$`, `$\forall x \in \mathbb{N}$` |
| Conjuntos de números | `\mathbb{N}`, `\mathbb{Z}`, `\mathbb{Q}`, `\mathbb{R}`, `\mathbb{C}`, `\mathbb{P}`, `\mathbb{H}` | `$x \in \mathbb{R}$` |
| Outros símbolos | `\infty`, `\partial`, `\nabla`, `\ell`, `\hbar`, `\degree`, `\prime`, `\angle`, `\triangle`, `\perp`, `\parallel`, `\therefore`, `\because` | `$90^\circ$`, `$\frac{\partial f}{\partial x}$` |
| Reticências e barras | `\ldots`, `\dots`, `\cdots`, `\vdots`, `\ddots`, `\colon`, `\mid`, `\vert`, `\Vert` | `$1, 2, \ldots, n$`, `$a_1 + \cdots + a_n$` |
| Delimitadores | `\langle`, `\rangle`, `\lfloor`, `\rfloor`, `\lceil`, `\rceil`, `\lbrace`, `\rbrace` | `$\lfloor x \rfloor$` |
| Parênteses que crescem | `\left( x \right)`, `\left[ x \right]`, `\left\{ x \right\}`, `\left\langle x \right\rangle`, `\left. x \right)` | `$\left( \frac{a}{b} \right)$` |
| Somatório e afins (limites embaixo e em cima) | `\sum_{i=1}^{n}`, `\prod_{i=1}^{n}`, `\coprod`, `\bigcup`, `\bigcap` | `$\sum_{i=1}^{n} x_i$` |
| Integrais (limites ao lado) | `\int_0^1`, `\iint`, `\iiint`, `\oint` | `$\int_0^1 x\,dx$` |
| Limite, máximo e afins | `\lim_{x \to 0}`, `\max`, `\min`, `\sup`, `\inf`, `\det`, `\gcd` | `$\lim_{x \to 0} f(x)$`, `$\max(a, b)$` |
| Funções | `\sin`, `\cos`, `\tan`, `\cot`, `\sec`, `\csc`, `\arcsin`, `\arccos`, `\arctan`, `\sinh`, `\cosh`, `\tanh`, `\coth`, `\log`, `\ln`, `\lg`, `\exp`, `\arg`, `\deg`, `\dim`, `\ker`, `\hom`, `\mod`, `\Pr` | `$\sin(x)$`, `$\log_2 8 = 3$` |
| Texto dentro da fórmula | `\text{tempo}`, `\textrm{tempo}`, `\textnormal{tempo}`, `\mbox{tempo}`, `\textit{tempo}`, `\textbf{tempo}`, `\mathrm{kg}`, `\mathit{x}`, `\operatorname{mdc}` | `$v = \frac{\text{distância}}{\text{tempo}}$` |
| Acentos | `\bar{x}`, `\overline{x}`, `\vec{v}`, `\hat{y}`, `\widehat{xy}`, `\tilde{x}`, `\widetilde{xy}`, `\dot{x}`, `\ddot{x}` | `$\vec{v}$`, `$\bar{x}$` |
| Espaços | `a \, b`, `a \: b`, `a \> b`, `a \; b`, `a\ b`, `a~b`, `a \quad b`, `a \qquad b`, `a \enspace b`, `a \thinspace b`; para tirar espaço, `a \! b` e `a \negthinspace b` | `$a \quad b$` |

- **Símbolos escritos com barra**: `\{`, `\}`, `\%`, `\$`, `\#`, `\&`, `\_` e `\|` (barra dupla).
- `\textit` e `\textbf` mostram o texto sem itálico e sem negrito. `\mathbb` só vale com as letras N, Z, Q, R, C, P e H.
- `\displaystyle`, `\textstyle`, `\limits` e `\nolimits` podem ficar na fórmula, mas não mudam nada.
- Os parênteses que crescem aceitam `(`, `)`, `[`, `]`, `|`, `/`, `<`, `>`, `.` (nada), `\{`, `\}`, `\|`, `\langle`, `\rangle`, `\lfloor`, `\rfloor`, `\lceil`, `\rceil`, `\lbrace`, `\rbrace`, `\vert`, `\Vert`, `\uparrow` e `\downarrow` (`\left| x \right|`).

### Cifrão de dinheiro

O cifrão do dinheiro não vira fórmula quando escrito do jeito de sempre:

- **Sigla da moeda colada no cifrão e espaço antes do valor**: `R$ 10,00`, `US$ 5`. O `$` logo depois de uma letra nunca abre fórmula (`R$10` também fica texto).
- **`\$`** escreve um cifrão sozinho, sempre como texto (a barra some): use quando o cifrão vem sem a sigla, como em `\$5`.
- **Entre crases**, o cifrão é código e fica como está: a fórmula de planilha (`` `=$A$1*2` ``) e a variável do terminal (`` `$HOME` ``).

Na dúvida, escreva `\$`.

### Fórmula ou texto: exemplos

| Você escreve | O aluno vê |
|---|---|
| `A área é $A = \pi r^2$.` | fórmula, na linha do texto |
| `$$\frac{a}{b}$$` | fórmula em destaque, sozinha no parágrafo |
| `Lei de Ohm: $V = R \cdot I$.` | fórmula, na linha do texto |
| `$\begin{matrix} a & b \end{matrix}$` | o LaTeX como código, porque o IClass não entende `\begin` |
| `Custa R$ 10,00.` | texto, com o cifrão |
| `De R$ 10 para R$ 20.` | texto, com os dois cifrões |
| `Custa R$10 e o frete R$5.` | texto, com os dois cifrões |
| `O dólar ($) subiu.` | texto, com o cifrão |
| `Custa de $5 a $10.` | texto, com os dois cifrões |
| `Paguei \$5 e depois \$10.` | texto: "Paguei $5 e depois $10." |
| `` Na planilha: `=$A$1*2`. `` | código: o cifrão fica dentro do código |
| `Força: $\text{força} = F$.` | texto, com os cifrões: a fórmula termina na letra solta e tem palavra |
| `Tensão: $\text{tensão} = R \cdot I$.` | texto, com os cifrões: a fórmula termina na letra solta e tem palavra |
| `Força: $\text{força} = {F}$.` | fórmula, na linha do texto (a última letra entre chaves) |
| `Tensão: $\text{tensão} = R \cdot {I}$.` | fórmula, na linha do texto (a última letra entre chaves) |
| `Força: $F = \text{força}$.` | fórmula, na linha do texto |
| `Peso: $\text{peso} = m \cdot g$.` | fórmula, na linha do texto (termina em letra minúscula) |

### Avisos

Uma citação (`>`) que começa com o tipo do aviso entre `[!` e `]`, sozinho na primeira linha, vira uma caixa de aviso com o título em português:

```markdown
> [!DICA]
> Salve o arquivo antes de rodar o programa.
```

| Escreva sozinho na primeira linha da citação | Título que o aluno vê |
|---|---|
| `> [!NOTA]` ou `> [!NOTE]` | Nota |
| `> [!DICA]` ou `> [!TIP]` | Dica |
| `> [!IMPORTANTE]` ou `> [!IMPORTANT]` | Importante |
| `> [!ATENÇÃO]`, `> [!ATENCAO]` ou `> [!WARNING]` | Atenção |
| `> [!CUIDADO]` ou `> [!CAUTION]` | Cuidado |

- Maiúsculas não fazem diferença (`[!dica]` vale o mesmo).
- O texto do aviso vem nas linhas seguintes da citação. `> [!DICA] texto` na mesma linha e um tipo fora da tabela (`> [!EXEMPLO]`) ficam como citação comum.
- Na apostila HTML convertida, a caixa com uma classe de nota, dica, importante, atenção ou cuidado também vira aviso (seção 19).

---

## 19. Apostila em HTML e páginas interativas

Prefira a apostila em `.md`. O que acontece com um `.html` de apostila depende do que ele tem dentro:

- **Página web**: o HTML que tem qualquer um destes: `<script>`, `<style>`, `<link rel="stylesheet">`, `<input>`, `<select>`, `<textarea>`, `<button>`, `<canvas>`, `<iframe>`, `<audio>`, `<video>`, um evento como `onclick=` ou as marcas `data-iclass-secao=` e `data-iclass-atividade=`. Basta um deles: até o HTML que só tem o `<style>` do visual vira página web. A página é guardada **como foi feita** e **é ela que o aluno abre primeiro**, numa área protegida do leitor, sem internet e sem acesso aos dados do IClass. O texto (o do `.md`, quando há, ou o do HTML convertido) fica no botão **Versão em texto**, e é ele que serve à busca, à impressão e às anotações. As regras dessa página (tudo offline, caminhos relativos, o que não funciona na área protegida, como avisar o progresso do aluno e a lista de conferência) estão no [guia do material web](./GUIA_MATERIAL_WEB.md).
- **HTML sem nada disso** (só texto, tabelas e imagens, mesmo com `style=` e `class=` nos elementos): sozinho na pasta, ele é convertido para Markdown na importação e o aluno o lê no leitor do IClass, com o visual do IClass. Saem `style=`, `class=` e o menu de navegação da página (Índice, Anterior, Próxima); a caixa com uma classe de nota, dica, importante, atenção ou cuidado vira aviso; o relatório lista o que mudou. Ao lado do `.md` da mesma apostila, ele fica de fora e vale o `.md`.
- **Leitor do IClass ou página web**: o aluno abre a apostila direto no leitor do IClass (com o tema, o tamanho da letra e as anotações dele) quando ela não tem página web; com página web, o texto fica um clique adiante, em **Versão em texto**. Para o aluno abrir direto o texto, entregue o `.md` e o PDF sem um HTML com estilo ou programa ao lado (o `apostila_autocontido.html` costuma ter `<style>`).
- **Simulador**: uma pasta `simuladores/<nome>/` com um `index.html`, dentro da pasta do módulo. Ele vira uma unidade própria do módulo, como página web, com uma versão em texto curta que diz o que ele é.

---

## 20. Imagens e mídia

### Na pasta da unidade

- As imagens ficam numa pasta `imagens/` ao lado da apostila e são citadas pelo caminho relativo: `![Fluxograma de uma decisão](imagens/fluxograma.svg)`.
- Formatos: `.svg` (preferido para diagramas), `.png`, `.jpg`, `.gif` e `.webp`. Prefira imagens leves (até uns 500 KB cada): a apostila abre pela rede da sala, em todos os celulares ao mesmo tempo.
- Nome do arquivo em minúsculas, sem acento e sem espaço (use hífen): `modelo-osi.svg`. Escreva o nome no Markdown exatamente como está no disco.
- Imagem da internet (`https://...`) não aparece numa sala sem internet: ponha o arquivo na pasta.
- Toda imagem tem descrição (`![descrição](...)`), ou a marca de decorativa quando é só enfeite (abaixo).
- Vídeo (`.mp4` ou `.webm`) vai em `anexos/` e aparece na Biblioteca do módulo. Ele conta no tamanho máximo da importação (seção 17, regra 11): prefira vídeos curtos e comprimidos.

### Acessibilidade da apostila

O aluno que não enxerga lê a apostila com um leitor de tela (o programa que lê a tela em voz alta), e o que não ouve depende da legenda dos vídeos. Para os dois, a apostila precisa de:

- **Descrição em toda imagem que passa informação**, dizendo o que a imagem mostra: `![Gráfico das vendas de 2024, subindo de janeiro a junho](imagens/vendas.svg)`. O nome do arquivo não é descrição (`IMG_2031.jpg`, `foto da aula.jpg` e `Captura de Tela 2024-01-01 às 10.22.33.png` não são descrição). No leitor do aluno, a imagem que veio sem descrição é lida como "Imagem sem descrição": o aluno fica sabendo que há uma imagem, mas não o que ela mostra.
- **Marca de decorativa na imagem que é só enfeite** (borda, fundo, ícone repetido ao lado do texto). Escreva essa imagem em HTML, com a descrição vazia (`alt=""`) e `role="presentation"`; `role="none"` e `aria-hidden="true"` valem o mesmo. O leitor de tela pula a imagem marcada. A descrição vazia sozinha não basta: `![](imagens/foto.png)` e `<img src="imagens/foto.png" alt="">` são tratadas como imagem sem descrição, porque o IClass não tem como saber se a descrição foi esquecida (muitos programas escrevem `alt=""` em toda imagem que ficou sem descrição). A marca vale igual na apostila em HTML (seção 19): ela continua na **Versão em texto** e no HTML convertido para o leitor; lá também o `alt=""` sozinho é imagem sem descrição.

```markdown
<img src="imagens/borda.svg" alt="" role="presentation">
```

- **Títulos sem pular nível**: depois de um `##` vem outro `##` ou um `###`, nunca um `####` direto. Quem usa leitor de tela anda pela apostila de título em título, e o nível que falta parece uma parte perdida.
- **Tabela com cabeçalho**: a primeira linha tem os nomes das colunas. Na tabela do Markdown ela já é o cabeçalho (não a deixe vazia); na tabela em HTML, os nomes vão em `<th>`. Só a tabela usada para arrumar a página, sem dados, leva `role="presentation"` e fica sem cabeçalho.
- **Legenda no vídeo com fala** que vai dentro do texto da apostila (`<video>`): um arquivo de legenda `.vtt` (WebVTT, o único formato de legenda que o navegador mostra no vídeo; converta o `.srt` antes) num `<track src="..." kind="captions" srclang="pt" label="Português">` dentro do `<video>`. **Atenção:** a importação da pasta ainda não leva a legenda até o vídeo da apostila. O `.vtt` que vem na pasta vai para a Biblioteca dentro de um ZIP (seção 17, regra 5) e o vídeo fica sem legenda no leitor do aluno. Até isso mudar, escreva a transcrição da fala no texto da apostila, logo abaixo do vídeo (por exemplo, dentro de `<details><summary>Transcrição do vídeo</summary>`, seção 18), para quem não ouve não perder o conteúdo.

O IClass confere esses pontos em cada apostila: o relatório da importação vai mostrar o que faltou, com a linha do texto, quando a tela de importação chegar (seção 16).

### Apostila guardada na pasta `content/` do IClass (curso de demonstração)

Para quem mantém o IClass: as apostilas do curso de demonstração ficam em `content/` e as imagens delas em `content/imagens/<curso>/cap<N>/<arquivo>` (`<curso>` em minúsculas, como `futec`; `cap<N>` é o capítulo). No Markdown, o caminho começa em `imagens/`, sem barra no começo e sem `content/`:

```markdown
![Modelo OSI em camadas](imagens/futec/cap2/modelo-osi.svg)
```

O IClass serve esse arquivo em `/imagens/futec/cap2/modelo-osi.svg`. As imagens enviadas pelo Editor vão para `data/uploads/` e são servidas em `/uploads/`.

---

## 21. Avaliações e questões

- A pasta da unidade **não** traz a prova: o IClass não lê avaliação de dentro da pasta. Uma avaliação em `.md` solta na pasta do módulo viraria uma unidade de leitura para os alunos, com o gabarito à vista se ele não tiver a marca do professor (seção 12). Ponha a avaliação escrita no formato da seção 10 em `_professor/` (ou com o nome começando por `gabarito`): ela fica guardada, escondida dos alunos.
- A prova online é montada no IClass, em **Provas**, com as questões do **Banco de questões**. O banco importa questões em **GIFT** (o formato de texto do Moodle) ou numa **planilha CSV** (do Excel, com "Salvar como" > CSV), com prévia antes de gravar. Entregue as questões num desses formatos, com a mesma qualidade das seções 9 a 11.

---

## 22. Checklist para criar uma nova unidade

```markdown
# Checklist — Nova Unidade

## Planejamento
- [ ] Identifiquei o módulo correto.
- [ ] Consultei a referência curricular (ou a ficha da unidade).
- [ ] Mapeei os tópicos oficiais.
- [ ] Defini objetivos de aprendizagem.
- [ ] Defini evidências de aprendizagem.

## Apostila
- [ ] A apostila está em Markdown (.md), com o título no primeiro `#`.
- [ ] A apostila tem no mínimo 3 capítulos.
- [ ] A apostila tem conteúdo suficiente e não superficial.
- [ ] Cada capítulo cita o tópico oficial correspondente.
- [ ] Incluí exemplos práticos.
- [ ] Incluí erros comuns.
- [ ] Incluí atividade prática.
- [ ] Incluí resumo.
- [ ] Incluí glossário.
- [ ] Cada bloco de código tem a linguagem depois das crases (seção 18).
- [ ] Fórmulas entre `$`; dinheiro como `R$ 10,00` ou com `\$` (seção 18).
- [ ] Cada imagem tem descrição (ou a marca de decorativa, seção 20) e está na pasta `imagens/`.

## Avaliação
- [ ] Criei o arquivo da avaliação e guardei em `_professor/`.
- [ ] A avaliação tem exatamente 20 questões.
- [ ] Cada questão possui alternativas a, b, c, d.
- [ ] Cada questão possui apenas uma alternativa correta.
- [ ] O gabarito está no final.
- [ ] Conferi se todas as respostas estão corretas.
- [ ] Nenhuma questão cobra conteúdo não ensinado.
- [ ] Existe mapa da avaliação.
- [ ] As questões estão em GIFT ou na planilha CSV do Banco de questões.

## Integração
- [ ] A pasta da unidade segue a seção 17 (uma pasta por módulo, apostila, imagens, anexos, `_professor/`; nada para o aluno solto na raiz).
- [ ] Importei a pasta e li o relatório da importação.
- [ ] Conferi com **Ver como aluno** se a unidade aparece no portal do aluno.
- [ ] Conferi se a liberação por turma funciona.
- [ ] Conferi se a prova só aparece quando liberada.
- [ ] Conferi se a correção ocorre pelo servidor.
```

---

## 23. Checklist de revisão pedagógica

Antes de aprovar o conteúdo, responder:

```txt
1. O aluno consegue entender o assunto sem depender do professor?
2. A linguagem está adequada para 16 a 22 anos?
3. Existem exemplos próximos da realidade brasileira?
4. A apostila explica o porquê, não só o quê?
5. A atividade prática ajuda a fixar o conteúdo?
6. A avaliação cobra somente o que foi ensinado?
7. O gabarito está correto?
8. Existe equilíbrio de dificuldade?
9. A unidade tem começo, meio e fim?
10. O conteúdo está pronto para ser usado em sala?
```

---

## 24. Checklist de revisão técnica no IClass

```txt
1. A pasta da unidade está no formato da seção 17?
2. O título da apostila está no primeiro "#"?
3. O markdown renderiza sem quebrar (tabelas, código com cores, fórmulas, avisos)?
4. O relatório da importação não tem aviso sem explicação?
5. O portal do aluno carrega a unidade (Ver como aluno)?
6. O professor consegue liberar/bloquear a unidade?
7. O professor consegue liberar/bloquear a avaliação?
8. O aluno não vê conteúdo bloqueado?
9. O aluno não vê gabarito antes da hora?
10. A submissão da prova é registrada corretamente?
```

---

## 25. Prompt padrão para pedir uma nova apostila à IA

```markdown
Você deve criar uma nova apostila para o IClass seguindo rigorosamente o MANUAL REVISADO — Criação de Novas Unidades, Apostilas, Atividades e Avaliações.

Dados da unidade:
- Unidade: [sigla e nome da unidade]
- Módulo: [número e título do módulo]
- Título: [título]
- Carga horária: [horas]
- Tópicos oficiais: [listar tópicos]
- Público: alunos de cursos técnicos, 16 a 22 anos

Requisitos:
- mínimo 3 capítulos;
- linguagem clara e didática;
- exemplos do Brasil;
- aplicação prática no mercado de trabalho;
- erros comuns;
- atividade prática guiada;
- desafio de fixação;
- resumo;
- glossário;
- checklist final;
- cada capítulo deve indicar qual tópico oficial está cobrindo;
- Markdown da seção 18: blocos de código com a linguagem depois das crases, fórmulas entre $, dinheiro como R$ 10,00 (ou \$), avisos com > [!DICA], > [!ATENÇÃO] e afins;
- imagens citadas por caminho relativo (imagens/arquivo.svg), sempre com descrição.

Não crie avaliação ainda. Primeiro gere apenas a apostila completa.
```

---

## 26. Prompt padrão para pedir uma avaliação à IA

```markdown
Você deve criar a avaliação da Unidade [X] para o IClass seguindo rigorosamente o MANUAL REVISADO — Criação de Novas Unidades, Apostilas, Atividades e Avaliações.

Use como base somente a apostila abaixo:
[colar a apostila ou indicar arquivo]

Requisitos:
- exatamente 20 questões;
- múltipla escolha com alternativas a, b, c, d;
- apenas uma alternativa correta;
- gabarito no final dentro de `<details>`;
- mapa da avaliação mostrando questão, capítulo, tópico e dificuldade;
- perguntas claras, sem pegadinhas;
- não cobrar nada que não esteja na apostila;
- distribuir dificuldade em fácil, média e desafiadora.

Antes de finalizar, verifique se cada pergunta tem resposta ensinada na apostila.
```

---

## 27. Prompt padrão para revisar apostila + prova

```markdown
Revise a apostila e a avaliação abaixo como auditor pedagógico do IClass.

Verifique:
- se todos os tópicos oficiais aparecem na apostila;
- se a apostila tem conteúdo suficiente;
- se a linguagem está adequada para alunos técnicos;
- se há exemplos práticos;
- se a avaliação cobra apenas o que foi ensinado;
- se o gabarito está correto;
- se existe questão ambígua;
- se há equilíbrio de dificuldade;
- se o Markdown segue a seção 18 (linguagem nos blocos de código, fórmulas, cifrão e avisos);
- se algum conteúdo precisa ser melhorado antes de liberar para alunos.

Entregue:
1. diagnóstico geral;
2. problemas encontrados;
3. correções obrigatórias;
4. sugestões de melhoria;
5. aprovação ou reprovação do material.
```

---

## 28. Regras finais obrigatórias

- Não criar prova antes de criar apostila.
- Não criar pergunta fora do conteúdo ensinado.
- Não usar gabarito como conteúdo visível para aluno antes da liberação correta.
- Não deixar avaliação nem gabarito fora de `_professor/` na pasta da unidade.
- Não gerar conteúdo raso apenas para cumprir arquivo.
- Não usar endereço da internet para imagem, fonte ou programa: tudo vai dentro da pasta.
- Não confiar no frontend para esconder prova, gabarito ou conteúdo bloqueado.
- Sempre validar a liberação por turma no backend.

---

## 29. Resumo executivo

Para criar uma nova unidade com qualidade:

```txt
1. Leia a referência curricular (ou a ficha da unidade).
2. Escolha os tópicos da unidade.
3. Defina objetivos de aprendizagem.
4. Crie apostila completa, em Markdown.
5. Crie atividade prática.
6. Crie avaliação com 20 questões.
7. Crie gabarito e mapa da avaliação.
8. Revise se tudo que cai na prova foi ensinado.
9. Monte a pasta da unidade (seção 17) e importe no IClass.
10. Teste no portal do aluno (Ver como aluno) e no painel do professor.
```

Este manual deve ser usado como fonte de verdade para produção de conteúdo educacional do IClass.
