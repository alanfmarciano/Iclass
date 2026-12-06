# Motor do Plano de Ensino

As contas e as conferências do Plano de Ensino, sem tela, rota nem banco (parte 0 do plano
aprovado). Fazem parte do motor:

- as contas que o sistema faz sozinho;
- as conferências V01 a V28;
- o conferidor do esquema JSON;
- a limpeza de texto e da ênfase (negrito e itálico);
- importar e exportar o JSON sem perder nada.

A referência é a especificação do Plano de Ensino e o gerador do Word do cliente
(`gerar_plano_ensino.py`, que não fica no repositório). Quando o motor e o gerador
discordam, quem manda é o gerador: o motor repete até as mensagens dele, com listas
escritas como o Python (`[1, 2]`, `None`, `80.0`).

Todo arquivo daqui é **função pura**. Nenhum deles usa:

- disco, rede ou `process`;
- `require` ou `import` de `node:`;
- relógio sem argumento ou sorteio.

O que depende de fora entra por parâmetro (`logoExiste`, `textoJson`, o tipo do plano, o
período da turma, a ementa). Por isso o mesmo código roda no servidor e na tela.

Plano com mais de 100 níveis de objetos e listas uns dentro dos outros, ou com um objeto
que contém a si mesmo (`LIMITE_PROFUNDIDADE`, `comum.mjs`), não derruba o motor:

- `conferirPlano` devolve um item V16 só, com tudo bloqueado (`conferirRegrasIclass`, o mesmo
  item);
- `importarJson` recusa o arquivo com o erro `json`;
- as contas, as operações e a exportação lançam `RangeError`.

O maior plano da especificação tem uns 11 níveis.
`test/backend/plano-ensino-motor.test.js` confere essas regras e também que:

- o nome do cliente não aparece (o esquema, que é dado do cliente, é a exceção);
- nenhum arquivo passa de 800 linhas;
- não se usa API que o Node 20 não tenha.

## Por que `.mjs` dentro de `backend/`

O `docs/PADROES_CODIGO.md` pede CommonJS no backend. Este motor é a exceção, e por um
motivo: a tela (fase 5) e o servidor precisam do **mesmo** código. A tela mostra o painel
de conferência em tempo real (seção 6 da especificação), e o servidor confere de novo
antes de gerar o Word, enviar e aprovar.

- O Vite importa ESM.
- O CommonJS carrega ESM com `await import()`.

Duplicar o motor, como a busca sem acento fez (`backend/utils/textSearch.js` e
`web/src/lib/textSearch.js`), não é viável aqui. São milhares de linhas que precisam bater
com o gerador caso a caso.

## Como o servidor carrega

Num arquivo CommonJS de `backend/utils/`:

```js
let motor = null;
async function motorDoPlano() {
    motor = motor || await import('./planoEnsino/index.mjs');
    return motor;
}

// numa rota (fase 5):
const { conferirPlano } = await motorDoPlano();
const r = conferirPlano(plano, { tipo: 'turma', logoPath, logoExiste: caminho => fs.existsSync(caminho) });
if (!r.podeEnviar) return res.status(400).json({ error: 'O plano tem erros graves.', erros: r.bloqueios.enviar });
```

O `import()` com caminho relativo resolve a partir do arquivo que chama, também no Windows.
Com caminho absoluto, use `pathToFileURL(caminho).href`, como os testes fazem: um `C:\` cru
seria lido como endereço. O `require()` de ESM do Node 20.19 não é usado. O `await import()`
funciona em qualquer Node 20 e é o que os testes exercitam.

## Como a tela vai importar (fase 5)

O arquivo está fora de `web/`. O Vite recusa servir arquivo de fora da pasta do projeto
no servidor de desenvolvimento e nos testes (`server.fs`; veja o comentário do CHANGELOG
em `web/vite.config.js`). Na fase 5:

- **Libere a pasta no Vite.** Use `server.fs.allow` com `../backend/utils/planoEnsino`, ou um
  alias como `'@plano': fileURLToPath(new URL('../backend/utils/planoEnsino', import.meta.url))`.
  Depois, importe `import { conferirPlano } from '@plano/index.mjs'`. Nada disso foi feito
  agora: o `vite.config.js` não mudou.
- **Ponha a pasta no hash do build.** Acrescente a pasta em `BACKEND_BUILD_FILES` de
  `backend/utils/buildIntegrity.js` (a lista hoje é de arquivos: acrescente cada `.mjs` ou
  passe a aceitar pasta). Sem isso, mudar o motor sem refazer o build deixaria a tela com
  a conferência antiga.
- **Confira o tamanho.** O motor completo é grande para a primeira abertura (o orçamento do
  `check:bundle` é de 130 KB em gzip). Carregue a tela do plano sob demanda, como as outras
  telas.

## Módulos e API

| Arquivo | O que faz |
| :- | :- |
| `index.mjs` | Fachada: `conferirPlano` e as reexportações abaixo. É o que a tela e o servidor importam |
| `texto.mjs` | Ajudantes do gerador (`pendente`, `partesEnfase`, `asteriscosSoltos`, `contarPendentes`, `txt`, `itens`, `parseTempo`...). Para a tela: `limparTexto(valor, tipo)` (5.0), `lerEnfase`, `escreverEnfase`, `normalizarSegmentos`, `tempoCanonico`. Reexporta o `python.mjs` |
| `python.mjs` | O comportamento do Python de que as mensagens e as contas dependem: `reprPython`, `formatarPython`, `ordenarPython`, `stripPython`, `inteiroPython` (o `int()`), `tamanhoPython` (o `len()`, em pontos de código), `NumeroDecimal` (o `80.0`) e `erroPython` (exceção com a classe do Python em `e.name`) |
| `unicodePython.mjs` | Tabelas do Unicode 15.1 do Python 3.13 (dígitos do `\d` e do `int()`, o que o `repr()` escapa). O Node 22 já usa o Unicode 17: sem as tabelas, um dígito novo mudaria a resposta |
| `comum.mjs` | Utilitários com a mesma semântica em todo o motor: `ehObjeto`, `copiar`, `lerData` (dd/mm/aaaa e aaaa-mm-dd; diz se o dia existe), `profundidade` e `LIMITE_PROFUNDIDADE` |
| `textoJson.mjs` | Leitura do texto do arquivo na importação: UTF-8 estrito, linha e coluna do erro de sintaxe, chaves repetidas |
| `arvoreK.mjs` | `ArvoreK` (a árvore de conhecimentos do gerador: `folhas`, `ancestrais`, `compactar`, `resumoPorRaiz`...) e `numerarConhecimentos` (IDs K1, K1.1... pela posição, 5.3) |
| `conferenciaGerador.mjs` | `conferirComoGerador(plano, { logoExiste })`: V01 a V15 como o `validar()` do gerador, com `erros`, `avisos`, `tabela` (15 linhas), `cobertura`, `detalhes` (regra e campo de cada mensagem) e `notaFinal`. Também `codigoSaida` e `LINHAS_TABELA`. Onde o gerador pararia com Traceback, lança a mesma classe do Python (`e.name`) |
| `calculos.mjs` | `calcularPlano` (IDs, `n`, cargas, tempos dos blocos, arquitetura, `encontros`, `num_sas`), `calcularPlanoComMapa`, `conferirCalculados` (a recusa da 7.5), `calcularEncontros`, `normalizarTempo` e os blocos que o gerador monta (5.13): `tabelaArquitetura`, `previaConhecimentos`, `matrizesRastreabilidade`, `notaValidacao`, `registroConsolidacao` |
| `operacoes.mjs` | Operações da 5.14, todas `(plano, args) -> { plano, mapaIds, afetados }` sem mudar a entrada: reordenar, mover, inserir, duplicar e excluir SA; mudar as horas por encontro; definir, inserir, duplicar, mover e excluir encontro; inserir, mover e excluir resultado, critério e instrumento; tirar capacidade ou conhecimento da SA. `mapaIds` vai para a V27. `afetados` (`{ caminho, efeito, valor }`, caminho no plano de antes) é o que a tela mostra no pedido de confirmação. `args.tipo` (`'modelo'` ou `'turma'`) dá a data do encontro novo. Argumento inválido, árvore malformada (a exceção do Python fica em `cause`) ou plano fundo demais lançam `RangeError` com a mensagem para a tela |
| `esquema.mjs` + `esquemaPlano.mjs` | `validarEsquema(dado)` (JSON Schema draft 2020-12, mensagens em pt-BR, mesma lista de erros do `jsonschema` do Python) e `verificarInteiros(textoJson)` (o `80.0` que o `JSON.parse` esconde). `esquemaPlano.mjs` é a cópia do `plano_ensino.schema.json` |
| `catalogo.mjs` | Os campos das tabelas da seção 5 como dado: rótulo, tipo, Obrig., origem, tamanho de referência. Inclui `porCaminho`, `porOrigem`, `valoresDoCampo`, `localDoCampo`. A exportação tira daqui os campos de uma linha e os que saem "A preencher" |
| `regrasIclass.mjs` | V16 a V28: `conferirRegrasIclass(plano, contexto)`, cada regra (`regraV16`...), `BLOQUEIOS` (o que cada ação exige) e `bloqueiosDe` |
| `importarExportar.mjs` | `importarJson(entrada, contexto)` e `exportarJson(plano, opcoes)`, mais `prepararExportacao` (o mesmo, com a conferência do esquema). Veja abaixo |

### `conferirPlano(plano, contexto)`

Junta as duas conferências sem repetir mensagem. As V01 a V15 vêm do gerador, com o texto
dele. As V16 a V28 vêm das regras do iClass. O aviso de asterisco do gerador é a V26, e
fica só a versão das regras, campo a campo.

Além do gerador, a conferência traz:

- **Linhas pendentes.** Cada linha "A preencher" dentro de um campo "linhas" (registro,
  concepção...) sai como pendência V14, com `linha`. O gerador não as conta (5.10).
- **Estado do plano (7.2).** `bloqueios.enviar` e `bloqueios.aprovar` trazem também um item
  `regra: 'estado'`. Só se envia um plano "Rascunho" ou "Devolvido para ajustes", e a
  coordenação só decide sobre um plano "Em validação". Esse item não é regra da seção 6 e fica
  fora de `porRegra`. `podeGerarWord` não olha o estado: o Word de conferência depende só do
  conteúdo (V16 e V25, seção 6); quem pode gerá-lo em cada estado (7.2) é permissão da rota.

No plano grande (30 SAs, 200 encontros, textos de 2 mil caracteres) a conferência leva uns
30 ms no Node 22. Na tela, chame com um intervalo depois da digitação.

`contexto` aceita estas chaves, todas opcionais. O mesmo objeto serve ao `importarJson`:

| Chave | Para quê |
| :- | :- |
| `tipo` (ou `tipoPlano`) | `'modelo'` ou `'turma'` (3.3) |
| `logoExiste(caminho)` | Diz se o arquivo do logotipo existe |
| `logoPath` | Caminho do logotipo no cadastro, posto só na cópia que o gerador confere (5.1, V13) |
| `textoJson` | Texto do arquivo, para a V16 achar `80.0` |
| `periodo`, `limiteHorasPorDia` | Período da turma e horas por dia (V23) |
| `ementa` | `{ tipoCapacidades, capacidades }` ou o pedaço de plano da importação, com `capacidades_basicas` (V25, V28) |
| `mapaIds` | Mapa de IDs da última operação (V27) |

A V18 roda em qualquer etapa: carga que não divide pelas horas por encontro bloqueia o Word
e o envio onde quer que o docente esteja.

O resultado traz estas chaves:

| Chave | Conteúdo |
| :- | :- |
| `errosGraves` | Itens de nível `erro`, `erro_enviar` (V17) e `erro_aprovar` (V24) |
| `avisos` | Itens de nível `aviso` |
| `pendencias` | V13, V14 e V15, com todos os campos em `caminhos` |
| `tabela` | As 15 linhas do gerador, `{ item, resultado, situacao, regras }` |
| `notaFinal` | A nota que o gerador põe embaixo da tabela no Word |
| `porRegra` | `{ V01: [...], ..., V28: [...] }`, sempre com as 28 chaves |
| `bloqueios` | `{ gerarWord, enviar, aprovar }`, os itens que impedem cada ação |
| `podeGerarWord`, `podeEnviar`, `podeAprovar` | Se cada ação está liberada |
| `gerador` | O relatório literal do gerador: `{ erros, avisos, cobertura, codigoSaida, excecao }` |

Cada item tem a forma
`{ regra, nivel, mensagem, caminho, conferencia: 'gerador' | 'iclass', caminhos? }`. O
`caminho` tem o formato `sas[0].aulas[2].data`, para a tela levar ao campo.

Quando o gerador pararia com erro, `conferirPlano` não lança exceção. Isso acontece com
tipo errado num campo, ou com IDs de conhecimento repetidos em ciclo. Nesses casos:

- sai um item V16 que explica o problema;
- a `tabela` vem vazia e `notaFinal` vem `null`;
- `podeGerarWord` vem `false`.

### `importarJson(entrada, contexto)` e `exportarJson(plano, opcoes)`

**`importarJson`** segue a 7.5. `entrada` é o texto do arquivo ou os bytes em UTF-8. Nesta
ordem, ele:

1. lê o texto: UTF-8 estrito, BOM fora com aviso, linha e coluna do erro de sintaxe,
   chave repetida e plano fundo demais (erro `json`);
2. confere os inteiros (`80.0` recusado);
3. normaliza o texto (5.0: os campos "texto" e "seleção" do catálogo ficam numa linha), o
   perfil (5.4: o prefixo "Perfil esperado: ", com aviso), o status e o `logo_path`;
4. regrava o tempo dos blocos pelas durações, do 0h00 em diante (5.8), com aviso. Lacuna,
   sobreposição e começo fora de 0h00 somem, e a soma das durações não muda;
5. confere o esquema (V16), as Capacidades Técnicas (V25), a UC e os campos calculados (o
   tempo já foi regravado e fica de fora);
6. aceito o arquivo, compara com o cadastro sem aplicar nada (3.2).

O `contexto` traz `tipo`, `ementa`, `planoDeCurso`, `cliente`, `turma` e `estrategias`.
Sem a ementa com a sigla, a UC não é conferida, e o arquivo aceito sai com o aviso `uc`. A
rota do servidor passa a ementa do cadastro, ou `null` para UC não cadastrada.

O resultado é `{ plano, erros, avisos, divergencias, atualizacao, bloqueado, acrescimos }`.
`acrescimos` é o campo da tela "Acréscimos ao conteúdo da ementa" (5.5). O item dele com o
prefixo fixo continua em `estrategias_desafiadoras`.

**`exportarJson`** segue a 8.1: ordem do esquema, recuo de 1 espaço, e os dois exemplos
saem byte a byte. Aplica a limpeza e o vazio e pendente da 5.0. Os campos que saem "A
preencher" vêm do catálogo, e a regra institucional sai com o texto da 5.10. `opcoes`
aceita:

| Opção | Para quê |
| :- | :- |
| `logoPath` | Caminho do logotipo, só na cópia entregue ao gerador (5.1) |
| `tipo` | `'modelo'`: campos de OFERTA vazios ou pendentes (fora a modalidade) saem "Definido no plano da turma", e as datas dos encontros, "Definida no plano da turma" (3.3, proposta; a seção 10, item 7, deixa em aberto). Sem tipo, ficam como estão |
| `acrescimos` | A lista do campo da tela, que entra como um item de `estrategias_desafiadoras` (`juntarAcrescimos`) |

### Onde o motor difere do gerador de propósito

Em todos esses casos o gerador quebraria ou travaria, e o motor dá uma resposta para a tela:

- **Encontros acima de 100 mil.** O gerador monta a lista inteira e pode levar minutos ou
  acabar a memória. O motor para com `MemoryError` (`MAXIMO_ENCONTROS`). A partir de 2**63, os
  dois lançam `OverflowError`.
- **Plano com mais de 100 níveis.** O gerador vai até perto de mil níveis de conhecimento. O
  motor recusa antes, para não estourar a pilha do JS.
- **Unicode.** As regras seguem o Unicode 15.1 do Python 3.13 (`unicodePython.mjs`), não o do
  navegador. O `.` e o `\s` das expressões do esquema têm diferenças conhecidas com o `re` do
  Python, testadas em `esperado/esquema-bordas.json` (`DIVERGENCIAS` em
  `gerar-esquema-bordas.py`).

### Outras reexportações de `index.mjs`

- Contas: `calcularPlano`, `calcularPlanoComMapa`, `conferirCalculados`, `calcularEncontros`,
  `normalizarTempo` e os blocos da 5.13.
- Conferências: `conferirComoGerador`, `codigoSaida`, `LINHAS_TABELA`,
  `conferirRegrasIclass`, `BLOQUEIOS`, `bloqueiosDe`, `REGRAS_DA_ESPEC`.
- Esquema: `validarEsquema`, `verificarInteiros`, `esquemaPlano`.
- Importar e exportar: `importarJson`, `exportarJson`, `prepararExportacao`,
  `normalizarStatus`, `prefixarPerfil`, `juntarAcrescimos`, `separarAcrescimos` e as
  constantes `STATUS`, `PREFIXO_PERFIL`, `PREFIXO_ACRESCIMOS`, `DEFINIDO_NA_TURMA`,
  `DEFINIDA_NA_TURMA`, `REGRA_INSTITUCIONAL_PENDENTE`, `INDENTACAO`.
- Conferências: também `linhasPendentes` e `periodoDasDatas` (o período do 1º ao último
  encontro, V23). Limite: `LIMITE_PROFUNDIDADE`.
- Texto: `lerEnfase`, `escreverEnfase`, `normalizarSegmentos`, `limparTexto`,
  `tempoCanonico`, `pendente`, `TEXTO_PENDENTE`, `ASTERISCO_TEXTO`, `NumeroDecimal`.
- Árvore: `ArvoreK`, `numerarConhecimentos`.
- Em grupo: `operacoes` (`operacoes.reordenarSas(plano, { ordem })`) e `catalogo`
  (`catalogo.porCaminho('sas[0].titulo')`).

## Testes

`node --test test/backend/plano-ensino-*.test.js` roda os testes do motor. Os casos
`[UC-PLANO-001]` a `[UC-PLANO-008]` estão distribuídos entre os arquivos (veja a
`docs/qualidade/MATRIZ_DE_RASTREABILIDADE.md`).
As respostas do gerador real ficam gravadas em `test/fixtures/plano-ensino/esperado/` (veja o
`LEIAME.md` de lá). Os testes nunca chamam o Python.

O `plano-ensino-paridade-viva.test.js` é opcional e roda o gerador de verdade nos dois
exemplos e nos casos do critério de aceite 3. Sem a variável, ele pula e diz por quê. Para
rodar:

```
ICLASS_GERADOR_PLANO=/caminho/gerar_plano_ensino.py node --test test/backend/plano-ensino-paridade-viva.test.js
```

Ele precisa de um Python com python-docx (`ICLASS_PYTHON`, `python3` ou `python`).

## Como regenerar os esperados

Com Python 3.9 ou mais nova, python-docx 1.2, lxml, jsonschema e Pillow:

```
cd test/fixtures/plano-ensino
python -I -X utf8 gerar-esperado.py <caminho do gerar_plano_ensino.py>
python -I -X utf8 gerar-esquema-bordas.py
```

Duas execuções seguidas dão os mesmos bytes. Se um teste deixar de bater com um esperado
novo, corrija o JavaScript, nunca o esperado.

## O que fica para a fase 5

- **Telas.** O editor em etapas (7.1), o painel lateral com erros, avisos e pendências
  (seção 6) e a prévia dos blocos da 5.13. Antes de reduzir encontros ou excluir, a tela
  pede confirmação e mostra o que será perdido (5.14: os `afetados` da operação). Depois de
  revisar os textos, ela limpa o `mapaIds`: com o mesmo mapa, a V27 avisa de novo. O painel
  chama `conferirPlano` com um intervalo depois da digitação.
- **Rotas e banco.** Salvar, versões (7.3), fluxo de envio e aprovação (7.2), importar (7.5)
  e exportar (8). O tipo do plano, o modelo de origem e as datas fixadas à mão ficam no
  banco, fora do JSON (3.3).
- **Cadastros.** A ementa da UC (capacidades, conhecimentos relacionados, tipo das
  capacidades, 5.3), o plano de curso, a configuração do cliente (marca, logotipo, listas,
  5.1) e a turma (oferta, período e calendário, 7.4). Distribuir as datas pelo calendário
  da turma (dias de aula, feriados) fica com a turma; o motor calcula o período a partir das
  datas dos encontros (`periodoDasDatas`) e avisa quando ele não bate (V23). O motor não confere se a imagem do
  logo é válida: o gerador só olha se o arquivo existe, e uma imagem inválida derruba o
  Word (caso `o2_logo_invalido`). Quem confere é o cadastro.
- **Executor do gerador.** Gerar o Word no servidor (critério de aceite 2). A escola roda
  Windows sem Python: é preciso levar o Python junto ou portar o `gerar()` para JavaScript.
  Os casos `m_ctrl_char` e `n_fonte_e_comercial` mostram falhas do Word que a V16 já
  impede.
- **Vite e build.** Liberar a pasta e pôr o motor no hash do build (acima).
- **Pontos em aberto herdados.** Estes ficam para a fase 5:
  - o "até 2 linhas" da progressão (V22) é uma estimativa de 228 caracteres;
  - OFERTA e datas no plano-modelo: "Definido no plano da turma" (proposta da espec, que a
    exportação aplica com `tipo: 'modelo'`) ou "A preencher", como no piloto (seção 10, item 7);
  - um teto para `identificacao.encontros` no esquema do cliente (hoje o motor para em
    `MAXIMO_ENCONTROS`); os dois dependem de decisão do produto;
  - cinco módulos passam das 500 linhas preferidas, sem chegar a 800.
