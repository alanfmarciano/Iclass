// Arquivo de dados: cópia do esquema JSON do Plano de Ensino (plano_ensino.schema.json, draft 2020-12),
// para a tela e o servidor conferirem o plano com o mesmo esquema sem ler arquivo do disco. Não edite
// à mão: troque junto com test/fixtures/plano-ensino/plano_ensino.schema.json; um teste confere que
// este objeto é igual ao do .json. Sai congelado até o fundo: a validação guarda a versão preparada
// pelo objeto (esquema.mjs), e uma mudança por engano (um sort() num enum) a deixaria diferente da
// que a importação e a exportação usam.
const esquema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://learn4us.test/schemas/plano_ensino/v1.0",
  "title": "Plano de Ensino - padrão Learn4Us v1.0",
  "description": "Formato do JSON que a tela do iClass exporta e que o gerador Learn4Us (gerar_plano_ensino.py, versão de 30/11/2026) transforma em .docx. Validar com implementação draft 2020-12 (ex.: Ajv2020, jsonschema.Draft202012Validator). Regras entre campos (somas, cobertura, referências cruzadas) estão na seção 6 da especificação. ESCOPO v1.0: UCs com Capacidades Básicas (Módulos Comum e Introdutório da ementa 2026); Capacidades Técnicas (CT) ainda não são suportadas pelo gerador. ORIGEM: a anotação x-origem vale para o nó e todos os descendentes, até um descendente declarar outra. Valores: EMENTA (cadastro da UC: ementa literal e sigla; só o administrador edita), PLANO_DE_CURSO, OFERTA (turma, docente, calendário), CLIENTE (configuração do cliente), CLIENTE+DOCENTE (texto-padrão do cliente que o docente edita), DOCENTE, CALCULADO, SISTEMA (fluxo de versões e aprovação); EMENTA+DOCENTE e CALCULADO+DOCENTE indicam itens do cadastro ou do sistema, bloqueados, mais acréscimos do docente; OFERTA+DOCENTE (datas dos encontros) indica valor calculado pelo calendário que o docente pode ajustar. TEXTO: nunca exportar string vazia nem lista vazia (exceções: aprovacao[] antes da decisão, com \"\", e conhecimentos[].filhos dos itens-folha, com []); campo opcional sem conteúdo = omitir a chave; campo de texto pendente = 'A preencher' (pode ter complemento); lista de textos pendente = ['A preencher']. Campos de seleção, IDs, inteiros e tabelas não têm valor pendente: vazios, o JSON não valida. meta.marca.nome_empresa e referencia_estrutural nunca são 'A preencher'. Sem caracteres de controle (exceto \\n e \\t; \\r é recusado). Quebra de linha só nos campos 'linhas' e de texto longo. Ênfase: *itálico*, **negrito**, ***negrito e itálico***; o asterisco não tem escape. INTEIROS: serializar sem parte decimal (80, nunca 80.0 nem \"80\"); o JSON Schema aceita 80.0, mas o gerador quebra.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "meta", "identificacao", "objetivo_uc", "capacidades_basicas", "capacidades_socioemocionais",
    "conhecimentos", "referencias_basicas", "referencias_complementares",
    "diagnostico_turma", "metodologia", "arquitetura", "sas", "avaliacao", "recursos_acessibilidade",
    "orientacoes_execucao", "documentos_fonte", "aprovacao", "historico_versoes"
  ],
  "allOf": [
    {
      "if": {"properties": {"meta": {"properties": {"status": {"const": "Aprovado"}}, "required": ["status"]}}, "required": ["meta"]},
      "then": {
        "properties": {
          "meta": {"properties": {"versao": {"pattern": "^v[1-9]\\d*\\.\\d+$"}}},
          "aprovacao": {"items": {"properties": {"decisao": {"enum": ["Validado", "Aprovado", "Aprovado com ajustes"]}}}}
        }
      }
    }
  ],
  "properties": {
    "meta": {
      "title": "Metadados do documento",
      "type": "object", "additionalProperties": false, "x-origem": "SISTEMA",
      "required": ["cliente", "documento", "versao", "status", "data_versao", "marca"],
      "properties": {
        "cliente": {"$ref": "#/$defs/textoPreenchido", "x-origem": "CLIENTE", "description": "Nome do cliente (ex.: SENAI-SP). Vai para as propriedades do arquivo Word."},
        "documento": {"$ref": "#/$defs/textoPreenchido", "default": "Plano de Ensino", "x-origem": "CLIENTE", "description": "Nome do documento no título e no cabeçalho (sai em maiúsculas)."},
        "versao": {"type": "string", "pattern": "^v\\d+\\.\\d+$", "description": "v0.x antes da 1ª aprovação; v1.0 na 1ª aprovação; v1.1, v1.2... nas revisões (seção 7.3)."},
        "status": {"type": "string", "enum": ["Rascunho", "Em validação", "Devolvido para ajustes", "Aprovado"], "description": "Sai em maiúsculas na linha de versão da página 1 e na caixa original no registro de consolidação."},
        "data_versao": {"$ref": "#/$defs/data", "description": "Data do último evento de versão ou status."},
        "marca": {"$ref": "#/$defs/marca"}
      }
    },
    "identificacao": {
      "title": "Sobre a Unidade Curricular",
      "type": "object", "additionalProperties": false,
      "required": [
        "instituicao_unidade", "curso", "eixo", "modulo", "uc", "sigla", "carga_horaria", "encontros",
        "horas_por_encontro", "periodicidade", "num_sas", "modalidade", "periodo", "turma", "turno",
        "num_alunos", "docente", "ambientes", "softwares_recursos", "plano_de_curso_ref"
      ],
      "properties": {
        "instituicao_unidade": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA"},
        "curso": {"$ref": "#/$defs/textoPreenchido", "x-origem": "PLANO_DE_CURSO"},
        "eixo": {"$ref": "#/$defs/textoPreenchido", "x-origem": "PLANO_DE_CURSO", "description": "Eixo tecnológico."},
        "modulo": {"$ref": "#/$defs/textoPreenchido", "x-origem": "EMENTA", "description": "Como no cabeçalho da ementa da UC."},
        "uc": {"$ref": "#/$defs/textoPreenchido", "x-origem": "EMENTA", "description": "Nome da UC, sem a carga."},
        "sigla": {"type": "string", "pattern": "^[A-Z0-9]{2,8}$", "x-origem": "EMENTA", "description": "Cadastrada com a UC pelo administrador e confirmada pelo cliente (não consta do texto da ementa)."},
        "carga_horaria": {"type": "integer", "minimum": 1, "x-origem": "EMENTA"},
        "encontros": {"type": "integer", "minimum": 1, "x-origem": "CALCULADO", "description": "carga_horaria / horas_por_encontro (divisão exata)."},
        "horas_por_encontro": {"type": "integer", "minimum": 1, "maximum": 12, "x-origem": "DOCENTE", "description": "Decisão do docente no plano-modelo e no plano da turma sem modelo (sugerida pelo padrão da unidade). No plano da turma criado a partir do modelo, igual à do modelo e bloqueada."},
        "periodicidade": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA"},
        "num_sas": {"type": "integer", "minimum": 1, "x-origem": "CALCULADO", "description": "= quantidade de itens em sas."},
        "modalidade": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA", "description": "Lista do cliente (ex.: Presencial)."},
        "periodo": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA", "description": "Plano da turma: 'dd/mm/aaaa a dd/mm/aaaa' (1º e último encontro)."},
        "turma": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA"},
        "turno": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA"},
        "num_alunos": {
          "x-origem": "OFERTA",
          "oneOf": [
            {"type": "integer", "minimum": 1},
            {"type": "string", "pattern": "^(A preencher.*|Definido no plano da turma)$"}
          ]
        },
        "docente": {"$ref": "#/$defs/textoPreenchido", "x-origem": "OFERTA"},
        "ambientes": {"$ref": "#/$defs/listaTexto1", "x-origem": "EMENTA", "description": "Ambiente Pedagógico da ementa, literal."},
        "softwares_recursos": {"$ref": "#/$defs/listaTexto1", "x-origem": "DOCENTE"},
        "plano_de_curso_ref": {"$ref": "#/$defs/textoPreenchido", "x-origem": "PLANO_DE_CURSO"}
      }
    },
    "objetivo_uc": {"$ref": "#/$defs/textoPreenchido", "x-origem": "EMENTA", "description": "Literal."},
    "capacidades_basicas": {
      "title": "Capacidades básicas da ementa",
      "type": "array", "minItems": 1, "x-origem": "EMENTA",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "texto"],
        "properties": {
          "id": {"type": "string", "pattern": "^CB\\d{2}$", "description": "CB01, CB02... na ordem da ementa."},
          "texto": {"$ref": "#/$defs/textoPreenchido"},
          "conhecimentos_relacionados": {"$ref": "#/$defs/listaIdConhecimento", "description": "Opcional. Conhecimentos que a ementa 2026 põe na mesma linha da capacidade. O gerador v0.1 ignora; o iClass usa para sugerir e avisar."}
        }
      }
    },
    "capacidades_socioemocionais": {
      "type": "array", "minItems": 1, "x-origem": "EMENTA",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "grupo", "texto"],
        "properties": {
          "id": {"type": "string", "pattern": "^CS\\d{2}$", "description": "CS01, CS02... contínuos entre os grupos."},
          "grupo": {"$ref": "#/$defs/textoPreenchido", "description": "Categoria da ementa (ex.: Autogestão)."},
          "texto": {"$ref": "#/$defs/textoPreenchido"}
        }
      }
    },
    "conhecimentos": {
      "title": "Árvore de conhecimentos da ementa",
      "type": "array", "minItems": 1, "x-origem": "EMENTA",
      "items": {"$ref": "#/$defs/noConhecimento"}
    },
    "recomendacoes_metodologicas_oficiais": {"$ref": "#/$defs/listaTexto1", "x-origem": "EMENTA", "description": "Opcional; omitir quando a ementa não tiver."},
    "referencias_basicas": {"$ref": "#/$defs/listaTexto1", "x-origem": "EMENTA"},
    "referencias_complementares": {"$ref": "#/$defs/listaTexto1", "x-origem": "EMENTA"},
    "observacoes_fonte": {"$ref": "#/$defs/listaTexto1", "x-origem": "EMENTA+DOCENTE", "description": "Opcional. Notas de transcrição do cadastro da UC, seguidas das notas do docente."},
    "diagnostico_turma": {
      "type": "object", "additionalProperties": false, "x-origem": "DOCENTE",
      "required": ["perfil_esperado", "conhecimentos_previos", "atividade_diagnostica", "ajustes_previstos"],
      "properties": {
        "perfil_esperado": {"$ref": "#/$defs/textoPreenchido", "description": "O gerador não põe rótulo: o iClass exporta com o prefixo 'Perfil esperado: '."},
        "conhecimentos_previos": {"$ref": "#/$defs/listaTexto1"},
        "atividade_diagnostica": {"$ref": "#/$defs/textoPreenchido"},
        "ajustes_previstos": {"$ref": "#/$defs/textoPreenchido"}
      }
    },
    "metodologia": {
      "type": "object", "additionalProperties": false, "x-origem": "DOCENTE",
      "required": ["principios", "estrategias_desafiadoras", "cenario", "progressao"],
      "properties": {
        "principios": {"$ref": "#/$defs/listaTexto1", "x-origem": "CLIENTE+DOCENTE"},
        "estrategias_desafiadoras": {"$ref": "#/$defs/listaTexto1"},
        "cenario": {
          "type": "object", "additionalProperties": false,
          "required": ["empresa", "descricao"],
          "properties": {
            "empresa": {"$ref": "#/$defs/textoPreenchido"},
            "descricao": {"$ref": "#/$defs/textoPreenchido"},
            "setores": {"$ref": "#/$defs/textoPreenchido"},
            "situacao": {"$ref": "#/$defs/textoPreenchido"},
            "percurso": {"$ref": "#/$defs/textoPreenchido"},
            "personagens": {
              "type": "array", "minItems": 1,
              "items": {
                "type": "object", "additionalProperties": false, "required": ["nome", "papel"],
                "properties": {"nome": {"$ref": "#/$defs/textoPreenchido"}, "papel": {"$ref": "#/$defs/textoPreenchido"}}
              }
            },
            "restricoes": {"$ref": "#/$defs/textoPreenchido"}
          }
        },
        "progressao": {"$ref": "#/$defs/textoPreenchido"}
      }
    },
    "arquitetura": {
      "title": "Arquitetura das SAs (cópia do cabeçalho de cada SA, na mesma ordem)",
      "type": "array", "minItems": 1, "x-origem": "CALCULADO",
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["sa", "titulo", "estrategia", "capacidades", "conhecimentos", "encontros", "carga", "produto"],
        "properties": {
          "sa": {"$ref": "#/$defs/idSA"},
          "titulo": {"$ref": "#/$defs/textoPreenchido"},
          "estrategia": {"$ref": "#/$defs/textoPreenchido"},
          "capacidades": {"$ref": "#/$defs/listaIdCapacidade"},
          "conhecimentos": {"$ref": "#/$defs/listaIdConhecimento"},
          "encontros": {"$ref": "#/$defs/listaNumEncontro"},
          "carga": {"type": "integer", "minimum": 1},
          "produto": {"$ref": "#/$defs/textoPreenchido", "description": "= sas[].produto_principal. Não aparece na tabela do Word."}
        }
      }
    },
    "sas": {"type": "array", "minItems": 1, "items": {"$ref": "#/$defs/sa"}},
    "avaliacao": {
      "type": "object", "additionalProperties": false, "x-origem": "CLIENTE+DOCENTE",
      "required": ["concepcao", "regra_institucional", "niveis_desempenho", "recuperacao_continua", "registro"],
      "properties": {
        "concepcao": {"$ref": "#/$defs/linhas"},
        "regra_institucional": {"$ref": "#/$defs/textoPreenchido", "x-origem": "CLIENTE", "description": "Sem norma configurada: 'A preencher conforme norma do cliente (média, pesos, frequência mínima)'."},
        "momentos": {
          "type": "array", "minItems": 1,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["momento", "finalidade", "instrumentos", "uso"],
            "properties": {
              "momento": {"$ref": "#/$defs/textoPreenchido"}, "finalidade": {"$ref": "#/$defs/textoPreenchido"},
              "instrumentos": {"$ref": "#/$defs/textoPreenchido"}, "uso": {"$ref": "#/$defs/textoPreenchido"}
            }
          }
        },
        "niveis_desempenho": {
          "type": "array", "minItems": 2,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["nivel", "descricao"],
            "properties": {
              "nivel": {"$ref": "#/$defs/textoPreenchido", "x-origem": "CLIENTE"},
              "descricao": {"$ref": "#/$defs/textoPreenchido"}
            }
          }
        },
        "recuperacao_continua": {"$ref": "#/$defs/linhas"},
        "registro": {"$ref": "#/$defs/linhas"}
      }
    },
    "recursos_acessibilidade": {
      "type": "object", "additionalProperties": false,
      "required": ["recursos", "acessibilidade"],
      "properties": {
        "recursos": {"$ref": "#/$defs/listaTexto1", "x-origem": "DOCENTE"},
        "acessibilidade": {"$ref": "#/$defs/listaTexto1", "x-origem": "CLIENTE+DOCENTE"}
      }
    },
    "orientacoes_execucao": {"$ref": "#/$defs/listaTexto1", "x-origem": "CLIENTE+DOCENTE", "description": "Unidos num só parágrafo no Word: cada item é uma frase terminada em ponto."},
    "documentos_fonte": {"$ref": "#/$defs/listaTexto1", "x-origem": "CALCULADO+DOCENTE"},
    "aprovacao": {
      "title": "Aprovação do plano (uma linha por etapa do fluxo do cliente)",
      "type": "array", "minItems": 1, "x-origem": "SISTEMA",
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["etapa", "papel", "nome", "data", "decisao", "ressalvas"],
        "properties": {
          "etapa": {"$ref": "#/$defs/textoPreenchido", "x-origem": "CLIENTE"},
          "papel": {"$ref": "#/$defs/textoPreenchido", "x-origem": "CLIENTE"},
          "nome": {"$ref": "#/$defs/texto"},
          "data": {"$ref": "#/$defs/dataOuPendente"},
          "decisao": {"type": "string", "enum": ["", "Validado", "Aprovado", "Aprovado com ajustes", "Devolvido para ajustes"]},
          "ressalvas": {"$ref": "#/$defs/texto"}
        },
        "if": {"properties": {"decisao": {"minLength": 1}}, "required": ["decisao"]},
        "then": {
          "properties": {
            "nome": {"$ref": "#/$defs/textoPreenchido"},
            "data": {"$ref": "#/$defs/data"},
            "ressalvas": {"allOf": [{"$ref": "#/$defs/textoPreenchido"}, {"not": {"pattern": "^\\s*[Aa] preencher"}}]}
          }
        }
      }
    },
    "historico_versoes": {
      "type": "array", "minItems": 1, "x-origem": "SISTEMA",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["versao", "data", "descricao", "responsavel"],
        "properties": {
          "versao": {"type": "string", "pattern": "^v\\d+\\.\\d+$"},
          "data": {"$ref": "#/$defs/data"},
          "descricao": {"$ref": "#/$defs/textoPreenchido", "x-origem": "DOCENTE"},
          "responsavel": {"$ref": "#/$defs/textoPreenchido"}
        }
      }
    }
  },
  "$defs": {
    "texto": {"type": "string", "pattern": "^[^\\u0000-\\u0008\\u000B-\\u001F]*$", "description": "Sem caracteres de controle, exceto \\t e \\n (\\r também é recusado: trocar \\r\\n por \\n antes de exportar)."},
    "textoPreenchido": {"type": "string", "minLength": 1, "pattern": "^(?=[\\s\\S]*\\S)[^\\u0000-\\u0008\\u000B-\\u001F]*$", "description": "Pelo menos um caractere visível; sem caracteres de controle, exceto \\t e \\n."},
    "textoLinha": {"type": "string", "minLength": 1, "pattern": "^(?=[\\s\\S]*\\S)[^\\u0000-\\u0008\\u000A-\\u001F]*$", "description": "Item de lista: uma linha, sem \\n."},
    "listaTexto1": {"type": "array", "minItems": 1, "items": {"$ref": "#/$defs/textoLinha"}, "description": "Lista com pelo menos 1 item, um item por linha. Lista opcional sem conteúdo: omitir a chave, nunca []."},
    "linhas": {"description": "Um item por linha, separados por \\n. Exportar sempre como string (o gerador também aceita lista, mas a contagem de pendências muda).", "$ref": "#/$defs/textoPreenchido"},
    "data": {"type": "string", "pattern": "^(0[1-9]|[12]\\d|3[01])/(0[1-9]|1[0-2])/\\d{4}$", "description": "dd/mm/aaaa; o iClass confere se a data existe."},
    "dataOuPendente": {"type": "string", "pattern": "^((0[1-9]|[12]\\d|3[01])/(0[1-9]|1[0-2])/\\d{4}|)$", "description": "Só em aprovacao[].data: data, ou vazio antes da decisão."},
    "dataEncontro": {"type": "string", "pattern": "^((0[1-9]|[12]\\d|3[01])/(0[1-9]|1[0-2])/\\d{4}|A preencher.*|Definida no plano da turma)$", "description": "Data do encontro: data, 'A preencher' (plano da turma sem dia letivo) ou 'Definida no plano da turma' (plano-modelo). Nunca vazia."},
    "comecaAPreencher": {"type": "string", "pattern": "^\\s*[Aa] [Pp][Rr][Ee][Ee][Nn][Cc][Hh][Ee][Rr]"},
    "corHex": {"type": "string", "pattern": "^#[0-9A-Fa-f]{6}$"},
    "nomeFonte": {"type": "string", "pattern": "^[A-Za-z0-9 ._-]+$"},
    "idSA": {"type": "string", "pattern": "^SA\\d{2}$"},
    "idCapacidade": {"type": "string", "pattern": "^C[BS]\\d{2}$"},
    "idConhecimento": {"type": "string", "pattern": "^K\\d+(\\.\\d+)*$"},
    "listaIdCapacidade": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"$ref": "#/$defs/idCapacidade"}},
    "listaIdConhecimento": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"$ref": "#/$defs/idConhecimento"}},
    "listaNumEncontro": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"type": "integer", "minimum": 1}},
    "marca": {
      "title": "Marca do cliente (white label)",
      "type": "object", "additionalProperties": false, "x-origem": "CLIENTE",
      "required": ["nome_empresa", "referencia_estrutural", "logo_path"],
      "properties": {
        "nome_empresa": {"$ref": "#/$defs/textoPreenchido", "not": {"$ref": "#/$defs/comecaAPreencher"}, "description": "Trava de cliente exigida pelo gerador; não aparece no documento. Nunca 'A preencher': sem marca configurada, o iClass não gera o Word."},
        "referencia_estrutural": {"$ref": "#/$defs/textoPreenchido", "not": {"$ref": "#/$defs/comecaAPreencher"}, "description": "Nunca 'A preencher'. Só o trecho do meio do rodapé (ex.: 'MSEP - SENAI-SP'); o gerador monta 'Referência estrutural: <isto> | SIGLA'."},
        "logo_path": {
          "x-origem": "CLIENTE",
          "description": "Arquivo da configuração do cliente. null no JSON armazenado. Na cópia entregue ao gerador, o sistema grava: caminho absoluto de PNG ou JPG válido, gravado na hora (sai com 2,08 x 0,87 cm).",
          "oneOf": [{"type": "null"}, {"type": "string", "pattern": "\\.([Pp][Nn][Gg]|[Jj][Pp][Ee]?[Gg])$"}]
        },
        "descricao_logo": {"$ref": "#/$defs/textoPreenchido"},
        "cor_primaria": {"$ref": "#/$defs/corHex", "default": "#000000"},
        "cor_secundaria": {"$ref": "#/$defs/corHex", "default": "#F2F2F2"},
        "fonte": {"$ref": "#/$defs/nomeFonte", "default": "Arial"},
        "cor_texto_sobre_primaria": {"$ref": "#/$defs/corHex", "default": "#FFFFFF"},
        "cor_texto": {"$ref": "#/$defs/corHex", "default": "#000000"},
        "cor_borda": {"$ref": "#/$defs/corHex", "default": "#777777"},
        "cor_zebra": {"$ref": "#/$defs/corHex", "default": "#FAFAFA"},
        "cor_linha_cabecalho": {"$ref": "#/$defs/corHex", "default": "#000000"},
        "cor_linha_rodape": {"$ref": "#/$defs/corHex", "default": "#A0A0A0"},
        "fonte_progressao": {"$ref": "#/$defs/nomeFonte", "default": "Arial Unicode MS"}
      }
    },
    "noConhecimento": {
      "type": "object", "additionalProperties": false, "required": ["id", "texto", "filhos"],
      "properties": {
        "id": {"$ref": "#/$defs/idConhecimento"},
        "texto": {"$ref": "#/$defs/textoPreenchido"},
        "filhos": {"type": "array", "items": {"$ref": "#/$defs/noConhecimento"}}
      }
    },
    "sa": {
      "title": "Situação de Aprendizagem",
      "type": "object", "additionalProperties": false, "x-origem": "DOCENTE",
      "required": [
        "id", "titulo", "carga", "encontros", "estrategia", "capacidades", "conhecimentos", "contextualizacao",
        "desafio", "produto_principal", "resultados_esperados", "criterios", "instrumentos", "recuperacao", "aulas"
      ],
      "properties": {
        "id": {"$ref": "#/$defs/idSA", "x-origem": "CALCULADO"},
        "titulo": {"$ref": "#/$defs/textoPreenchido"},
        "carga": {"type": "integer", "minimum": 1, "x-origem": "CALCULADO"},
        "encontros": {"$ref": "#/$defs/listaNumEncontro", "x-origem": "CALCULADO"},
        "estrategia": {"$ref": "#/$defs/textoPreenchido", "description": "Lista do cliente (MSEP: Situação-problema, Estudo de caso, Projeto, Pesquisa aplicada)."},
        "capacidades": {"$ref": "#/$defs/listaIdCapacidade"},
        "conhecimentos": {"$ref": "#/$defs/listaIdConhecimento"},
        "contextualizacao": {
          "type": "object", "additionalProperties": false,
          "required": ["cenario", "problema", "consequencias", "papel_estudante", "relacao_curricular", "finalidade"],
          "properties": {
            "cenario": {"$ref": "#/$defs/textoPreenchido"},
            "problema": {"$ref": "#/$defs/textoPreenchido"},
            "consequencias": {"$ref": "#/$defs/textoPreenchido"},
            "papel_estudante": {"$ref": "#/$defs/textoPreenchido"},
            "relacao_curricular": {"$ref": "#/$defs/textoPreenchido"},
            "finalidade": {"$ref": "#/$defs/textoPreenchido"}
          }
        },
        "desafio": {"$ref": "#/$defs/textoPreenchido"},
        "produto_principal": {"$ref": "#/$defs/textoPreenchido"},
        "resultados_esperados": {
          "type": "array", "minItems": 1,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["id", "texto"],
            "properties": {
              "id": {"type": "string", "pattern": "^R\\d+$", "x-origem": "CALCULADO"},
              "texto": {"$ref": "#/$defs/textoPreenchido"}
            }
          }
        },
        "criterios": {
          "type": "array", "minItems": 1,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["id", "resultado", "capacidade", "criterio", "tipo"],
            "properties": {
              "id": {"type": "string", "pattern": "^SA\\d{2}-C\\d+$", "x-origem": "CALCULADO"},
              "resultado": {"type": "string", "pattern": "^R\\d+$"},
              "capacidade": {"$ref": "#/$defs/idCapacidade"},
              "criterio": {"$ref": "#/$defs/textoPreenchido"},
              "tipo": {"type": "string", "enum": ["critico", "desejavel"]}
            }
          }
        },
        "instrumentos": {
          "type": "array", "minItems": 1,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["id", "nome", "descricao"],
            "properties": {
              "id": {"type": "string", "pattern": "^I\\d+$", "x-origem": "CALCULADO"},
              "nome": {"$ref": "#/$defs/textoPreenchido"},
              "descricao": {"$ref": "#/$defs/textoPreenchido"}
            }
          }
        },
        "recuperacao": {"$ref": "#/$defs/textoPreenchido"},
        "aulas": {"type": "array", "minItems": 1, "items": {"$ref": "#/$defs/aula"}}
      }
    },
    "aula": {
      "title": "Encontro",
      "type": "object", "additionalProperties": false, "x-origem": "DOCENTE",
      "required": ["n", "data", "foco", "carga", "capacidades", "conhecimentos", "sequencia", "recursos", "criterios", "instrumentos", "evidencias", "recuperacao"],
      "properties": {
        "n": {"type": "integer", "minimum": 1, "x-origem": "CALCULADO"},
        "data": {"$ref": "#/$defs/dataEncontro", "x-origem": "OFERTA+DOCENTE", "description": "Calculada pelo calendário da turma; o docente pode ajustar à mão (data fixa)."},
        "foco": {"$ref": "#/$defs/textoPreenchido"},
        "carga": {"type": "integer", "minimum": 1, "x-origem": "CALCULADO"},
        "capacidades": {"$ref": "#/$defs/listaIdCapacidade"},
        "conhecimentos": {"$ref": "#/$defs/listaIdConhecimento"},
        "sequencia": {
          "type": "array", "minItems": 1, "maxItems": 8,
          "items": {
            "type": "object", "additionalProperties": false, "required": ["tempo", "atividade"],
            "properties": {
              "tempo": {"type": "string", "pattern": "^(0|[1-9]\\d?)h[0-5]\\d–(0|[1-9]\\d?)h[0-5]\\d$", "x-origem": "CALCULADO", "description": "Formato canônico '0h00–0h50' (meia-risca U+2013), relativo ao início do encontro."},
              "atividade": {"$ref": "#/$defs/textoPreenchido"}
            }
          }
        },
        "recursos": {"$ref": "#/$defs/listaTexto1"},
        "criterios": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"type": "string", "pattern": "^SA\\d{2}-C\\d+$"}},
        "instrumentos": {"type": "array", "minItems": 1, "uniqueItems": true, "items": {"type": "string", "pattern": "^I\\d+$"}},
        "evidencias": {"$ref": "#/$defs/textoPreenchido"},
        "recuperacao": {"$ref": "#/$defs/textoPreenchido"}
      }
    }
  }
};

function congelar(v) {
    if (v !== null && typeof v === 'object') {
        Object.values(v).forEach(congelar);
        Object.freeze(v);
    }
    return v;
}

export default congelar(esquema);
