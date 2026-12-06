# Plano de Ensino: casos de teste e respostas do gerador

Fixtures dos testes do motor do Plano de Ensino (`backend/utils/planoEnsino/`). O motor
repete em JavaScript as contas e as conferências do gerador do Word
(`gerar_plano_ensino.py`, do cliente). As respostas em `esperado/` saíram do gerador
real. Quando um teste não bate com elas, quem manda é o gerador: corrija o JS, não o
esperado.

## De onde vem cada arquivo

| Arquivo | Origem |
| :- | :- |
| `entrada/minimo.json`, `entrada/lpv.json` | Cópias byte a byte de `exemplo_minimo_plano_ensino.json` e `plano_ensino_LPV_v0.1.json`, entregues com a especificação |
| `plano_ensino.schema.json` | Cópia byte a byte do esquema (JSON Schema draft 2020-12). `backend/utils/planoEnsino/esquemaPlano.mjs` traz o mesmo objeto |
| `casos/*.json` | 62 casos montados a partir dos dois exemplos (lista abaixo): 49 da primeira rodada e 13 da revisão (`mu_` e `pa_`) |
| `logo-teste.png` | PNG 1x1 de 72 bytes fixos, aceito pelo python-docx. Base64: `iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAD0lEQVR4AQEEAPv/AMgeHgK2AQUOEk8pAAAAAElFTkSuQmCC` |
| `logo-invalido.png` | O texto `nao sou png` com extensão `.png` (caso o2) |
| `gerar-esperado.py` | Script que gera `esperado/` rodando o gerador |
| `gerar-esquema-bordas.py` | Script que gera `esperado/esquema-bordas.json` rodando o jsonschema (não precisa do gerador) |
| `esperado/*.json` | Respostas do gerador: uma por arquivo de `entrada/` e `casos/`, mais `minimo__com-logo.json`, `lpv__com-logo.json` e `funcoes.json` |
| `esperado/esquema-bordas.json` | Casos de borda do esquema, respondidos pelo jsonschema (`Draft202012Validator` com `FormatChecker`), não pelo gerador: `casos` são cópias de `entrada/minimo.json` com `operacoes` (`trocar`, `remover`, `numero`, este com o texto do número, como `4.0`), cada um com `esquema` e `inteiros` (números escritos com ponto onde o esquema pede `integer`); `avulsos` são esquemas pequenos para as palavras-chave que o esquema do plano não usa; `divergencia` marca onde o `re` do Python e a RegExp do JavaScript discordam. Gerado por `python -I -X utf8 gerar-esquema-bordas.py` nesta pasta |

O `.gitattributes` desta pasta desliga a conversão de fim de linha: os arquivos ficam
com os mesmos bytes no Windows.

**Logotipo.** Um `logo_path` relativo é resolvido nesta pasta (o gerador roda com ela
como pasta atual). Os casos que tinham caminho absoluto da máquina onde foram montados
passaram a relativo: `o2` usa `logo-invalido.png`, `o3` usa `./logo-teste.png` e `o4`
usa `logo-teste.png` (antes `logo_teste.png`). `o_logo_inexistente` mantém
`/nao/existe/logo.png`, que não existe em nenhuma máquina.

## Os casos

| Caso | O que muda |
| :- | :- |
| a1_encontro_a_menos_cru | Tira a aula 20 da SA05 sem recalcular nada |
| a2_encontro_a_menos_coerente | SA05 com 3 encontros e 12 h, arquitetura acompanhando |
| a3_encontros19_carga80 | a2 com `identificacao.encontros` 19 (carga continua 80) |
| b_CS03_sem_encontro | CS03 fora de todos os encontros |
| bom | Exemplo mínimo com BOM UTF-8 no início |
| c_bloco_3h40 | Encontro 3 sem o último bloco (soma 3h40) |
| c2_lacuna | Igual ao LPV: a troca pretendida não pegou. Fica como controle |
| c2b_lacuna_soma_ok | Encontro 3 com lacuna (0h15 → 0h20) e último bloco até 4h05: soma 4h00 |
| c3_tempo_hifen | Tempo `00h00-0h50` (hífen e zero à esquerda) |
| d_criterio_R8 | Critério SA01-C4 aponta para R8, que não existe |
| e_CT01 | CB01 trocado por CT01 no arquivo inteiro |
| f_carga_float | `carga_horaria` escrita `80.0` |
| f2_carga_string | `carga_horaria` `"80"` |
| f3_encontros_string | `encontros` `"20"` (o `validar()` lança TypeError) |
| f4_aula_carga_float | Carga da aula 1 escrita `4.0` |
| g_marca_apreencher, g2_marca_espacos | `nome_empresa` "A preencher" / só espaços |
| h_modelo_definido | Plano-modelo: "Definido/Definida no plano da turma" na oferta e nas datas |
| h2_genero_trocado | h com o gênero trocado em `num_alunos` e numa data |
| i_asterisco | Asterisco solto (`preco*qtd`) no desafio da SA01 |
| j_heranca_min | Mínimo com o encontro 2 citando só K1 (cobertura pelo item-pai) |
| k_ordem_trocada | Aulas 1 e 2 trocadas de lugar |
| l_sem_id_criterio | Critério sem `id` (o `validar()` lança KeyError) |
| lpv_status_piloto | `meta.status` "Rascunho para validação" |
| m_ctrl_char, m2_CR | Objetivo com `\u000b` (o Word falha, código 2) / com `\r\n` |
| mu_ordem_v03_v11 | Mínimo com os `n` dos encontros 4, 3, 4, 3 e a arquitetura com 2, 1: as listas da V03 saem ordenadas pelo `sorted()`, e a V11 não acusa (compara ordenado) |
| mu_referencias_fora_da_sa | Mínimo com K9 na SA01, CB02 no encontro 1 e no critério SA01-C1, o critério SA01-C9 no encontro 1 e a arquitetura só com a SA01: as mensagens da V04, V07, V09, V10 e V11 |
| mu_v08_zero_sem_carga | Mínimo com um bloco `0h00–0h00` (ilegível, V08) e o encontro 3 sem `carga` (V03 com `None`; a V08 mede pelas horas por encontro) |
| n_fonte_e_comercial | Fonte `A&B` (o Word falha, código 2) |
| o_logo_inexistente, o2_logo_invalido, o3_logo_valido, o4_logo_relativo | Logotipo inexistente, inválido (código 2), válido com `./` e válido sem `./` |
| p_aprov_ressalva_vazia | Aprovação preenchida, ressalvas vazias na 2ª linha |
| pa_carga_1e400 | Carga do encontro 1 escrita `1e400` (infinito: OverflowError no gerador) |
| pa_encontros_1e20 | `encontros` 100000000000000000000 (OverflowError no `range()` do gerador) |
| pa_int_x1c_carga_aula, pa_int_x1f_carga_arquitetura | Carga `"4\x1c"` no encontro 1 / `"8\x1f"` na arquitetura: o `str.strip()` do Python trata os separadores U+001C a U+001F como espaço, mas o `int()` os recusa (ValueError) |
| pa_legenda_n_bool_float | `n` `false` no encontro 1 e `4.0` no encontro 4 (legenda e contas com bool e float) |
| pa_logo_path_2_31 | `logo_path` 2147483648, número no lugar do caminho |
| pa_substituto_solto | `identificacao.uc` com metade de um par substituto (`\ud800`): o Word não grava |
| pa_unicode16_digito_carga, pa_unicode16_repr, pa_unicode16_tempo_titulo | Caracteres do Unicode 16, que o Python 3.13 (Unicode 15.1) não conhece: dígito Garay na carga, `E` + U+1CC00 em `encontros` (o `repr()` escapa), dígito no tempo e letra sem maiúscula no título da arquitetura |
| p2_aprovado_v01 | `meta.status` "Aprovado" em v0.1 |
| p3_data_inexistente | p com ressalvas e data 31/02/2026 |
| q_linhas_como_lista | `avaliacao.registro` como lista em vez de linhas |
| r_K_inexistente_aula | K9.9 no encontro 1 |
| s_CB07 | CB07 na SA01 e no encontro 1 |
| t_num_sas_4 | `num_sas` 4 |
| u_arq_titulo_caps_divergem | Arquitetura com título e capacidades diferentes da SA (o gerador não confere) |
| v_I9 | Instrumento I9 inexistente no encontro 2 |
| w_tipo_acento | Tipo "crítico" (com acento) |
| y_aprovacao_vazia | `aprovacao` vazia |
| z_lista_opcional_vazia | `recomendacoes_metodologicas_oficiais` vazia |
| z2_num_alunos_int | `num_alunos` 32 (inteiro) |
| z3_hpe3 | `horas_por_encontro` 3 |
| z4_bloco_ilegivel | Bloco `0h50 às 1h50` |
| z5_bloco_inicio_10_sobreposicao | Mínimo com o 1º bloco em 0h10 e blocos sobrepostos |
| z6_duplicada | CB01 repetida no encontro 1 |
| z7_controle_min | Igual ao mínimo (controle) |

## Como regenerar

O gerador **não** fica no repositório. Com Python 3.9 ou mais nova, python-docx 1.2,
lxml, jsonschema e Pillow:

```
cd test/fixtures/plano-ensino
python -I -X utf8 gerar-esperado.py <caminho do gerar_plano_ensino.py>
python -I -X utf8 gerar-esquema-bordas.py
```

O script usa uma pasta temporária própria (dentro de `TMPDIR`, se definido) e a apaga
no fim. Duas execuções seguidas dão os mesmos bytes. Ele não refaz nenhuma conta: tudo
sai de chamadas às funções do gerador, do `gerar()` ou da linha de comando. Um gerador
novo que renomeie as funções, os métodos do construtor (`faixa`, `grade`, `ficha`,
`marcadores`, `p`) ou os títulos das faixas pede ajuste no script.

## Formato de `esperado/<nome>.json`

| Chave | Conteúdo |
| :- | :- |
| `arquivo` | `entrada/...` ou `casos/...` |
| `variante` | Só nos `__com-logo`: cópia do exemplo com `meta.marca.logo_path` = `logo-teste.png` |
| `bom` | O arquivo começa com BOM. O gerador recusa o arquivo (veja `saida_cli`); as demais chaves foram calculadas sem o BOM, como a importação da seção 7.5 faz |
| `logo` | `{logo_path, existe}`: `logo_path` efetivo (`marca_efetiva`) e se o arquivo existe nesta pasta. É o que o motor recebe de fora (`logoExiste`) |
| `esquema` | `{valido, erros}`; cada erro `{caminho, palavra, mensagem, caminho_esquema}`, do `Draft202012Validator` com `FormatChecker` (só os erros de topo, sem os de dentro de `oneOf`). Ordem: caminho (número antes de texto), depois `palavra` e `mensagem`. A `mensagem` é do jsonschema, em inglês e cortada em 300 caracteres: compare `caminho` e `palavra` |
| `validar` | `{erros, avisos, tabela, cobertura}` com os textos literais do `validar()`. `tabela`: `[[item, resultado, situacao]]`. `cobertura`: `uso_cap` e `uso_k` (`{id: [[sa, n], ...]}`), `cobertura_k` (`{folha: [modo, [[sa, n], ...], via]}`, modo `direta`, `heranca` ou `nenhuma`, `via` null quando nenhuma) e `pendentes` (caminhos) |
| `asteriscos_soltos`, `contar_pendentes` | Listas de caminhos, na ordem do gerador |
| `calculos` | Chamadas diretas à `ArvoreK`: `sas[] {id, compactar, resumo_por_raiz, aulas[] {n, compactar}}` e `arquitetura[] {sa, compactar}`. Separador `", "` na SA e na arquitetura (como na tabela da arquitetura) e `"; "` (o padrão) nos encontros (como na consolidação) |
| `word` | Blocos que o `gerar()` monta para o Word (abaixo) |
| `saida_cli` | `{codigo, docx_gerado, relatorio}` da execução real (abaixo) |

**`word`.** O script roda o `gerar()` e registra o que ele passa ao construtor do
Word, sem recalcular nada. Roda numa cópia com `logo_path` null (o logo só muda o
cabeçalho) e com a validação do arquivo original. São os valores **antes** da
formatação da célula: na célula, um valor que não é lista passa por `txt()` (null ou
vazio vira "A preencher"; na linha TOTAL o vazio fica vazio). Uma célula feita de
trechos `[(texto, estilo)]` vira texto, com `\n` no lugar da quebra de linha e sem a
marca de negrito.

- `arquitetura`: `{cabecalho, linhas, total}`; `total` é a linha TOTAL (seção 5.13).
- `sas[]`: `{faixa, ficha, capacidades_selecionadas, conhecimentos_relacionados,
  consolidacao}`. `ficha` é `[[rótulo, valor]]`; `conhecimentos_relacionados` é o
  `resumo_por_raiz`; `consolidacao[]` é `{aula, capacidades, conhecimentos, recursos,
  criterios, instrumentos}`. A coluna "Estratégias de ensino" fica de fora: ela só copia
  o foco e os blocos do JSON.
- `matriz`: `capacidades_basicas`, `capacidades_socioemocionais`, `conhecimentos` e
  `evidencias`, cada uma `{cabecalho, linhas}`.
- `nota_validacao` (texto) e `registro` (`[[rótulo, valor]]`). A tabela de validação do
  Word é a própria `validar.tabela`.
- Os testes do motor (parte 0) leem `arquitetura`, `matriz`, `nota_validacao` e `registro`.
  `sas` fica reservado para a parte 1 (o Word montado pelo iClass): é a ficha e a
  consolidação de cada SA que o gerador escreve.
- Se o `gerar()` lança exceção (m_ctrl_char, n_fonte_e_comercial), `word` é
  `{erro, mensagem}`; se o `validar()` lança, `word` é `{"erro": "validar", ...}`.

Nenhum bloco da seção 5.13 ficou de fora: os que só existem dentro do `gerar()`
(linha TOTAL, matrizes, nota final, registro) vêm desse registro.

**`saida_cli`.** `python -I -X utf8 <gerador> <json> <TMP>/plano.docx`, com esta pasta
como pasta atual e `TMPDIR`/`TEMP`/`TMP` numa pasta temporária. `relatorio` é a saída
padrão seguida da saída de erro. Normalizações: o caminho da pasta temporária vira
`<TMP>`; os quadros de um Traceback viram a linha `  <quadros omitidos>` (fica a linha
da exceção). `docx_gerado` diz se o .docx ficou no disco.

**Exceções.** Onde o gerador lança exceção, o valor é `{"erro": "<classe>", "mensagem":
str(e)}`. Compare só `erro`: a mensagem é a do Python.

## Formato de `esperado/funcoes.json`

- `"<função>": [{"entrada": x, "saida": y}]` para `parse_tempo`, `pendente`,
  `partes_enfase`, `asteriscos_soltos`, `contar_pendentes`, `txt`, `itens`, `faixa_ids`,
  `lista_num`, `intervalo`, `nn`, `iniciais_maiusculas` e `marca_efetiva`. `entrada` é o
  único argumento. Quando a função lança exceção, a entrada tem `"erro": "<classe>"` no
  lugar de `saida`.
- `"ArvoreK.<método>": [{"arvore", "args", "saida" | "erro"}]` para `construcao`
  (`saida` = `{ordem, nos}` do construtor), `folhas`, `ancestrais`, `descendentes`,
  `rotulo`, `folhas_de`, `compactar` e `resumo_por_raiz`. `arvore` é `lpv` ou `minimo`
  (os `conhecimentos` de `entrada/`) ou o nome de uma árvore em `"arvores"`. `args` são
  os argumentos do método. A árvore `ids_nao_texto` (ids `true` e `2.0`) só entra em
  `folhas` e `folhas_de`: no `JSON.parse` esses ids viram `true` e `2`, e o `construcao` não
  daria para comparar.
- `MARCA_PADRAO`, `MARCA_OBRIGATORIAS` e `TEXTO_PENDENTE`: as constantes do gerador.

## Conversões de tipos (Python → JSON)

- Tupla vira lista: `(sa, n)` vira `[sa, n]`; `(modo, usos, via)` vira `[modo, usos, via]`.
- Conjunto (`set`, como o de `folhas_de`) vira lista ordenada pelo `sorted()` do Python
  (ponto de código; para IDs ASCII é o mesmo que o `sort()` do JS sem comparador).
- Chave de dict que não é texto vira o texto que o `String()` do JS daria: `None` vira
  `"null"`, `1` vira `"1"`. A ordem das chaves é a de inserção do gerador, mas a
  comparação deve ignorá-la (`assert.deepStrictEqual` já ignora).
- `None` vira `null`; `True`/`False` viram `true`/`false`.
- Número com parte decimal fica como o Python escreve (`80.0`). Depois do
  `JSON.parse`, o JS vê `80`: os casos `f_carga_float` e `f4_aula_carga_float` só se
  distinguem do LPV pelo texto do arquivo.
- Os textos que o gerador monta com `str()` ou `%s` seguem o Python: listas como
  `[1, 2]`, texto em lista como `['a']`, `None`, `True`, `80.0`.
