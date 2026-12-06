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
| `texto.mjs` | Ajudantes do gerador (`pendente`, `partesEnfase`, `asteriscosSoltos`, `contarPendentes`, `txt`, `itens`, `parseTempo`...) e o comportamento do Python de que as mensagens dependem (`reprPython`, `formatarPython`, `ordenarPython`, `NumeroDecimal` para o `80.0`). Para a tela: `limparTexto(valor, tipo)` (5.0), `lerEnfase`, `escreverEnfase`, `normalizarSegmentos`, `tempoCanonico` |
| `arvoreK.mjs` | `ArvoreK` (a árvore de conhecimentos do gerador: `folhas`, `ancestrais`, `compactar`, `resumoPorRaiz`...) e `numerarConhecimentos` (IDs K1, K1.1... pela posição, 5.3) |
| `conferenciaGerador.mjs` | `conferirComoGerador(plano, { logoExiste })`: V01 a V15 como o `validar()` do gerador, com `erros`, `avisos`, `tabela` (15 linhas), `cobertura`, `detalhes` (regra e campo de cada mensagem) e `notaFinal`. Também `codigoSaida` e `LINHAS_TABELA`. Onde o gerador pararia com Traceback, lança a mesma classe do Python (`e.name`) |
| `calculos.mjs` | `calcularPlano` (IDs, `n`, cargas, tempos dos blocos, arquitetura, `encontros`, `num_sas`), `calcularPlanoComMapa`, `conferirCalculados` (a recusa da 7.5), `calcularEncontros`, `normalizarTempo` e os blocos que o gerador monta (5.13): `tabelaArquitetura`, `previaConhecimentos`, `matrizesRastreabilidade`, `notaValidacao`, `registroConsolidacao` |
| `operacoes.mjs` | Operações da 5.14, todas `(plano, args) -> { plano, mapaIds }` sem mudar a entrada: reordenar, mover, inserir, duplicar e excluir SA; mudar as horas por encontro; definir, inserir, duplicar, mover e excluir encontro; inserir, mover e excluir resultado, critério e instrumento; tirar capacidade ou conhecimento da SA. `mapaIds` vai para a V27 |
| `esquema.mjs` + `esquemaPlano.mjs` | `validarEsquema(dado)` (JSON Schema draft 2020-12, mensagens em pt-BR, mesma lista de erros do `jsonschema` do Python) e `verificarInteiros(textoJson)` (o `80.0` que o `JSON.parse` esconde). `esquemaPlano.mjs` é a cópia do `plano_ensino.schema.json` |
| `catalogo.mjs` | Os campos das tabelas da seção 5 como dado: rótulo, tipo, Obrig., origem, tamanho de referência. Inclui `porCaminho`, `porOrigem`, `valoresDoCampo`, `localDoCampo` |
| `regrasIclass.mjs` | V16 a V28: `conferirRegrasIclass(plano, contexto)`, cada regra (`regraV16`...), `BLOQUEIOS` (o que cada ação exige) e `bloqueiosDe` |
| `importarExportar.mjs` | `importarJson(entrada, contexto)` (7.5: UTF-8 estrito, BOM fora com aviso, linha e coluna do erro de sintaxe, chave repetida, inteiros, normalização, esquema, V25, UC, campos calculados e diferenças com o cadastro) e `exportarJson(plano, { logoPath })` (8.1: ordem do esquema, recuo de 1 espaço; os dois exemplos saem byte a byte) |

### `conferirPlano(plano, contexto)`

Junta as duas conferências sem repetir mensagem. As V01 a V15 vêm do gerador, com o texto
dele. As V16 a V28 vêm das regras do iClass. O aviso de asterisco do gerador é a V26, e
fica só a versão das regras, campo a campo.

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
| `etapa` | Etapa da tela; a V18 só roda na etapa 1 ou sem etapa |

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

### Outras reexportações de `index.mjs`

- Contas: `calcularPlano`, `calcularPlanoComMapa`, `conferirCalculados`, `calcularEncontros`,
  `normalizarTempo` e os blocos da 5.13.
- Conferências: `conferirComoGerador`, `codigoSaida`, `LINHAS_TABELA`,
  `conferirRegrasIclass`, `BLOQUEIOS`, `bloqueiosDe`, `REGRAS_DA_ESPEC`.
- Esquema: `validarEsquema`, `verificarInteiros`, `esquemaPlano`.
- Importar e exportar: `importarJson`, `exportarJson`, `prepararExportacao`,
  `normalizarStatus`, `STATUS`.
- Texto: `lerEnfase`, `escreverEnfase`, `normalizarSegmentos`, `limparTexto`,
  `tempoCanonico`, `pendente`, `TEXTO_PENDENTE`, `ASTERISCO_TEXTO`, `NumeroDecimal`.
- Árvore: `ArvoreK`, `numerarConhecimentos`.
- Em grupo: `operacoes` (`operacoes.reordenarSas(plano, { ordem })`) e `catalogo`
  (`catalogo.porCaminho('sas[0].titulo')`).

## Testes

`node --test test/backend/plano-ensino-*.test.js` roda os testes do motor. Cada arquivo
tem os casos `[UC-PLANO-001]` a `[UC-PLANO-008]` da `docs/qualidade/MATRIZ_DE_RASTREABILIDADE.md`.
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
  pede confirmação e mostra o que será perdido (5.14). Depois de revisar os textos, ela
  limpa o `mapaIds`: com o mesmo mapa, a V27 avisa de novo.
- **Rotas e banco.** Salvar, versões (7.3), fluxo de envio e aprovação (7.2), importar (7.5)
  e exportar (8). O tipo do plano, o modelo de origem e as datas fixadas à mão ficam no
  banco, fora do JSON (3.3).
- **Cadastros.** A ementa da UC (capacidades, conhecimentos relacionados, tipo das
  capacidades, 5.3), o plano de curso, a configuração do cliente (marca, logotipo, listas,
  5.1) e a turma (oferta, período e calendário, 7.4). O motor não confere se a imagem do
  logo é válida: o gerador só olha se o arquivo existe, e uma imagem inválida derruba o
  Word (caso `o2_logo_invalido`). Quem confere é o cadastro.
- **Executor do gerador.** Gerar o Word no servidor (critério de aceite 2). A escola roda
  Windows sem Python: é preciso levar o Python junto ou portar o `gerar()` para JavaScript.
  Os casos `m_ctrl_char` e `n_fonte_e_comercial` mostram falhas do Word que a V16 já
  impede.
- **Vite e build.** Liberar a pasta e pôr o motor no hash do build (acima).
- **Pontos em aberto herdados.** Estes ficam para a fase 5:
  - o "até 2 linhas" da progressão (V22) é uma estimativa de 228 caracteres;
  - as tabelas de campos do `importarExportar.mjs` repetem parte do `catalogo.mjs` e podem
    ser unificadas quando o catálogo firmar;
  - seis módulos passam das 500 linhas preferidas, sem chegar a 800.
