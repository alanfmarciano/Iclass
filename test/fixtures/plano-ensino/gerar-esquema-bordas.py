"""Gera esperado/esquema-bordas.json: casos de borda do esquema conferidos pelo jsonschema.

Uso (Python 3.9 ou mais nova, com jsonschema 4.26), nesta pasta:

    python -I -X utf8 gerar-esquema-bordas.py

- "casos": cópias de entrada/minimo.json com operações ("trocar", "remover" e "numero", este
  com o texto do número escrito no arquivo, como 4.0). "esquema" é a resposta do
  Draft202012Validator com FormatChecker; "inteiros" são os caminhos de números escritos com
  ponto ou expoente onde o esquema pede "integer" (a segunda metade da V16).
- "avulsos": esquemas pequenos para as palavras-chave que o esquema do plano não exercita.
- "divergencia": o caso em que o "re" do Python e a RegExp do JavaScript (flag u) discordam.
  O esperado é o do jsonschema; o teste do JavaScript traz o seu e confere que difere.

O script não muda nada além do arquivo de saída. Duas execuções seguidas dão os mesmos bytes.
"""
import copy
import importlib.metadata
import json
import os
import re

from jsonschema import Draft202012Validator, FormatChecker, validators

AQUI = os.path.dirname(os.path.abspath(__file__))
LIMITE_MENSAGEM = 300

with open(os.path.join(AQUI, "plano_ensino.schema.json"), encoding="utf-8") as fh:
    ESQUEMA = json.load(fh)
with open(os.path.join(AQUI, "entrada", "minimo.json"), encoding="utf-8") as fh:
    MINIMO = json.load(fh)


# ----------------------------------------------------------------------------- casos no mínimo
def trocar(caminho, valor):
    return {"op": "trocar", "caminho": caminho, "valor": valor}


def remover(caminho):
    return {"op": "remover", "caminho": caminho}


def numero(caminho, texto):
    return {"op": "numero", "caminho": caminho, "texto": texto}


AULA0 = ["sas", 0, "aulas", 0]
APROV0 = ["aprovacao", 0]
APROVADO = [trocar(["meta", "status"], "Aprovado"), trocar(["meta", "versao"], "v1.0")] + [
    trocar(["aprovacao", i], {"etapa": "Etapa", "papel": "Papel", "nome": "Fulana", "data": "01/12/2026",
                              "decisao": "Aprovado", "ressalvas": "Sem ressalvas"}) for i in (0, 1)]
BLOCO = {"tempo": "0h00–0h30", "atividade": "Bloco."}

CASOS = [
    ("controle", "Mínimo sem mudança", []),
    ("tipo_texto_em_inteiro", "num_sas como texto \"2\"", [trocar(["identificacao", "num_sas"], "2")]),
    ("tipo_decimal_em_inteiro", "encontros 4.5", [trocar(["identificacao", "encontros"], 4.5)]),
    ("tipo_booleano_em_inteiro", "carga_horaria true (booleano não é número)", [trocar(["identificacao", "carga_horaria"], True)]),
    ("tipo_nulo_em_texto", "objetivo_uc null", [trocar(["objetivo_uc"], None)]),
    ("tipo_objeto_em_lista", "referencias_basicas como objeto", [trocar(["referencias_basicas"], {"a": "b"})]),
    ("tipo_nulo_em_lista_de_ids", "capacidades da SA com null", [trocar(["sas", 0, "capacidades"], [None, "CS01"])]),
    ("tipo_texto_no_lugar_da_sa", "sas[1] como texto", [trocar(["sas", 1], "SA02")]),
    ("raiz_lista", "Documento inteiro é uma lista", [trocar([], [])]),
    ("raiz_vazia", "Documento inteiro é {}", [trocar([], {})]),
    ("campo_a_mais_raiz", "Chave desconhecida na raiz", [trocar(["extra"], 1)]),
    ("campos_a_mais_no_encontro", "Duas chaves desconhecidas num encontro", [trocar(AULA0 + ["obs"], "x"), trocar(AULA0 + ["nota"], 10)]),
    ("falta_campo_raiz", "Sem historico_versoes", [remover(["historico_versoes"])]),
    ("faltam_dois_campos", "Sem turno e sem docente", [remover(["identificacao", "turno"]), remover(["identificacao", "docente"])]),
    ("falta_filhos_na_arvore", "Conhecimento sem filhos", [remover(["conhecimentos", 1, "filhos"])]),
    ("arvore_funda", "Neto da árvore com texto vazio e sem id",
     [trocar(["conhecimentos", 0, "filhos", 0, "filhos"], [{"texto": "", "filhos": [{"id": "K1.1.1.x", "texto": "t", "filhos": []}]}])]),
    ("pattern_id_sa", "SA1 no lugar de SA02", [trocar(["sas", 1, "id"], "SA1")]),
    ("pattern_id_criterio", "Critério SA1-C1", [trocar(["sas", 0, "criterios", 0, "id"], "SA1-C1")]),
    ("pattern_id_conhecimento", "K1. com ponto no fim", [trocar(["conhecimentos", 0, "filhos", 0, "id"], "K1.")]),
    ("pattern_sigla_minuscula", "Sigla exm", [trocar(["identificacao", "sigla"], "exm")]),
    ("pattern_cor", "Cor #00000G", [trocar(["meta", "marca", "cor_primaria"], "#00000G")]),
    ("pattern_versao", "Versão 1.0 sem v", [trocar(["meta", "versao"], "1.0")]),
    ("pattern_tempo_traco", "Tempo com travessão (U+2014)", [trocar(AULA0 + ["sequencia", 0, "tempo"], "0h00—0h30")]),
    ("pattern_data_iso", "Data 2026-11-30 no histórico", [trocar(["historico_versoes", 0, "data"], "2026-11-30")]),
    ("data_inexistente", "31/02/2026: o esquema não confere se a data existe", [trocar(["meta", "data_versao"], "31/02/2026")]),
    ("data_encontro_definida", "Data do encontro 'Definida no plano da turma'", [trocar(AULA0 + ["data"], "Definida no plano da turma")]),
    ("data_encontro_genero", "Data do encontro 'Definido no plano da turma'", [trocar(AULA0 + ["data"], "Definido no plano da turma")]),
    ("data_aprovacao_pendente", "Data da aprovação 'A preencher' (só vazio vale)", [trocar(APROV0 + ["data"], "A preencher")]),
    ("texto_vazio", "uc vazia", [trocar(["identificacao", "uc"], "")]),
    ("texto_so_espacos", "curso só com espaços", [trocar(["identificacao", "curso"], "   ")]),
    ("texto_tab_e_quebra", "Objetivo com \\t e \\n (aceitos)", [trocar(["objetivo_uc"], "Linha 1\tcom tab\nLinha 2")]),
    ("texto_controle", "Ressalva com U+0001", [trocar(APROV0 + ["ressalvas"], "ok\u0001")]),
    ("item_de_lista_com_quebra", "Referência com \\n no meio", [trocar(["referencias_basicas", 0], "a\nb")]),
    ("texto_emoji", "Foco só com um emoji", [trocar(AULA0 + ["foco"], "\U0001F600")]),
    ("lista_vazia", "ambientes []", [trocar(["identificacao", "ambientes"], [])]),
    ("lista_opcional_vazia", "personagens []", [trocar(["metodologia", "cenario", "personagens"], [])]),
    ("niveis_um_so", "Um nível de desempenho (mínimo 2)", [trocar(["avaliacao", "niveis_desempenho"], [{"nivel": "1", "descricao": "d"}])]),
    ("sequencia_9_blocos", "Nove blocos de tempo (máximo 8)", [trocar(AULA0 + ["sequencia"], [BLOCO] * 9)]),
    ("hpe_13", "horas_por_encontro 13 (máximo 12)", [trocar(["identificacao", "horas_por_encontro"], 13)]),
    ("carga_zero", "Carga da SA 0", [trocar(["sas", 0, "carga"], 0)]),
    ("carga_menos_zero", "Carga da SA escrita -0", [numero(["sas", 0, "carga"], "-0")]),
    ("encontro_zero", "Encontro 0 na lista da SA", [trocar(["sas", 0, "encontros"], [0, 2])]),
    ("encontros_repetidos", "Arquitetura com [1, 1]", [trocar(["arquitetura", 0, "encontros"], [1, 1])]),
    ("encontros_1_e_1.0", "Encontros [1, 1.0]: iguais no JSON", [trocar(["sas", 0, "encontros"], [1, "@"]), numero(["sas", 0, "encontros", 1], "1.0")]),
    ("enum_status", "Status em minúsculas", [trocar(["meta", "status"], "rascunho")]),
    ("enum_tipo_criterio", "Tipo do critério 'Crítico'", [trocar(["sas", 0, "criterios", 0, "tipo"], "Crítico")]),
    ("decisao_fora_da_lista", "Decisão 'Reprovado' liga o if/then da aprovação", [trocar(APROV0 + ["decisao"], "Reprovado")]),
    ("decisao_registrada_ok", "Aprovação completa e válida",
     [trocar(APROV0, {"etapa": "Validação", "papel": "Docente", "nome": "Fulana", "data": "01/12/2026",
                      "decisao": "Validado", "ressalvas": "Sem ressalvas"})]),
    ("decisao_ressalva_pendente", "Decisão registrada com ressalvas ' a preencher'",
     [trocar(APROV0, {"etapa": "Validação", "papel": "Docente", "nome": "Fulana", "data": "01/12/2026",
                      "decisao": "Validado", "ressalvas": " a preencher"})]),
    ("aprovado_em_v0", "Status Aprovado com v0.1 e decisões vazias", [trocar(["meta", "status"], "Aprovado")]),
    ("aprovado_ok", "Status Aprovado em v1.0 com as duas decisões", APROVADO),
    ("aprovado_com_ajustes_devolvido", "Aprovado com uma decisão 'Devolvido para ajustes'",
     APROVADO + [trocar(["aprovacao", 1, "decisao"], "Devolvido para ajustes")]),
    ("num_alunos_inteiro", "num_alunos 32", [trocar(["identificacao", "num_alunos"], 32)]),
    ("num_alunos_zero", "num_alunos 0 (nenhum ramo do oneOf)", [trocar(["identificacao", "num_alunos"], 0)]),
    ("num_alunos_genero", "num_alunos 'Definida no plano da turma'", [trocar(["identificacao", "num_alunos"], "Definida no plano da turma")]),
    ("num_alunos_32.0", "num_alunos escrito 32.0 (ramo inteiro do oneOf)", [numero(["identificacao", "num_alunos"], "32.0")]),
    ("logo_gif", "logo_path .gif", [trocar(["meta", "marca", "logo_path"], "logo.gif")]),
    ("logo_jpeg", "logo_path .JPEG", [trocar(["meta", "marca", "logo_path"], "C:\\logos\\marca.JPEG")]),
    ("marca_referencia_pendente", "referencia_estrutural '  a PREENCHER'", [trocar(["meta", "marca", "referencia_estrutural"], "  a PREENCHER")]),
    ("marca_fonte_acento", "Fonte com acento", [trocar(["meta", "marca", "fonte"], "Fonte Açaí")]),
    ("marca_sem_logo_path", "Marca sem logo_path", [remover(["meta", "marca", "logo_path"])]),
    ("carga_float", "Carga do encontro escrita 4.0", [numero(AULA0 + ["carga"], "4.0")]),
    ("carga_expoente", "carga_horaria escrita 1.6e1 e num_sas 2E0", [numero(["identificacao", "carga_horaria"], "1.6e1"), numero(["identificacao", "num_sas"], "2E0")]),
    ("carga_decimal_texto", "Carga da arquitetura 8.5 (tipo e inteiros)", [numero(["arquitetura", 0, "carga"], "8.5")]),
    ("carga_enorme", "carga_horaria 1e400 (infinito)", [numero(["identificacao", "carga_horaria"], "1e400")]),
    ("decimal_em_texto", "objetivo_uc 1.0 (não é campo inteiro)", [numero(["objetivo_uc"], "1.0")]),
    ("decimal_em_campo_a_mais", "Chave a mais com 1.5", [numero(["extra"], "1.5")]),
    ("inteiro_grande", "carga_horaria 10000000000000000000000", [numero(["identificacao", "carga_horaria"], "10000000000000000000000")]),
]

# O "re" do Python e a RegExp do JavaScript (flag u) discordam nestes. O teste do JS traz a sua resposta.
DIVERGENCIAS = [
    ("div_id_com_quebra_no_fim", "Id 'SA01\\n'",
     "No Python o $ aceita um \\n no fim do texto; no ECMA-262, não.", [trocar(["sas", 0, "id"], "SA01\n")]),
    ("div_item_com_quebra_no_fim", "Referência terminando em \\n",
     "No Python o $ aceita um \\n no fim do texto; no ECMA-262, não.", [trocar(["referencias_basicas", 0], "Obra.\n")]),
    ("div_digito_arabe", "Id 'CB٠١' (dígitos árabe-índicos)",
     "O \\d do Python aceita qualquer dígito Unicode; o do ECMA-262, só 0-9.", [trocar(["capacidades_basicas", 0, "id"], "CB\u0660\u0661")]),
    ("div_texto_bom", "Curso só com U+FEFF",
     "O \\s do ECMA-262 inclui U+FEFF; o do Python, não.", [trocar(["identificacao", "curso"], "\ufeff")]),
    ("div_texto_nel", "Curso só com U+0085",
     "O \\s do Python inclui U+0085; o do ECMA-262, não.", [trocar(["identificacao", "curso"], "\u0085")]),
    ("div_ponto_cr", "Quantidade de alunos 'A preencher\\r'",
     "O . do Python casa \\r, U+2028 e U+2029; o do ECMA-262, não.", [trocar(["identificacao", "num_alunos"], "A preencher\r")]),
    ("div_ponto_2029", "Data do encontro 'A preencher' com U+2029 no fim",
     "O . do Python casa \\r, U+2028 e U+2029; o do ECMA-262, não.", [trocar(["sas", 0, "aulas", 0, "data"], "A preencher\u2029")]),
    ("div_espaco_x1c", "Nome da empresa com U+001C antes de 'A preencher'",
     "O \\s do Python inclui U+001C a U+001F; o do ECMA-262, não.", [trocar(["meta", "marca", "nome_empresa"], "\x1cA preencher")]),
]

# ----------------------------------------------------------------------------- esquemas avulsos
AVULSOS = [
    ("maxLength_pontos_de_codigo", "Conta pontos de código, não unidades UTF-16",
     {"type": "string", "maxLength": 2}, ["\U0001F600\U0001F600", "\U0001F600\U0001F600\U0001F600", "ab", "\ud800"]),
    ("minLength_pontos_de_codigo", "Dois emojis têm tamanho 2", {"minLength": 3}, ["\U0001F600\U0001F600", "abc", 5]),
    ("pattern_sem_ancora", "O pattern procura em qualquer lugar", {"pattern": "b"}, ["abc", "xyz", 3]),
    ("pattern_unicode", "O ponto casa um ponto de código inteiro", {"pattern": "^.$"}, ["\U0001F600", "ab"]),
    ("prefixItems_items_false", "prefixItems com items false",
     {"prefixItems": [{"type": "integer"}, {"type": "string"}], "items": False}, [[1, "a"], [1, "a", True, None], ["a"], []]),
    ("prefixItems_items", "items vale depois do prefixItems",
     {"prefixItems": [{"const": 1}], "items": {"type": "string"}}, [[1, "x", 2], [2], [1]]),
    ("patternProperties", "patternProperties com additionalProperties false",
     {"patternProperties": {"^x-": {"type": "integer"}}, "additionalProperties": False}, [{"x-a": 1, "x-b": "t", "y": 1, "z": 2}, {"x-a": 1}]),
    ("additionalProperties_esquema", "additionalProperties com esquema",
     {"properties": {"a": {}}, "additionalProperties": {"type": "string"}}, [{"a": 1, "b": 2, "c": "ok"}]),
    ("dependentRequired", "Com a, exige b e c",
     {"dependentRequired": {"a": ["b", "c"]}}, [{"a": 1, "c": 2}, {"c": 2}, {"a": 1, "b": 1, "c": 1}, []]),
    ("const_objeto", "const compara pelo JSON (1 == 1.0, true != 1)",
     {"const": {"a": [1, True]}}, [{"a": [1.0, True]}, {"a": [1, 1]}, {"a": [1, True], "b": 0}]),
    ("enum_booleano", "enum [1, null]: true não é 1", {"enum": [1, None]}, [True, 1.0, None, "1"]),
    ("anyOf", "anyOf", {"anyOf": [{"type": "string"}, {"minimum": 5}]}, [3, "x", 7]),
    ("oneOf_ambiguo", "oneOf com dois ramos válidos", {"oneOf": [{"type": "integer"}, {"minimum": 0}]}, [5, -1, 0.5, "x"]),
    ("if_then_else", "if/then/else", {"if": {"type": "string"}, "then": {"minLength": 2}, "else": {"minimum": 10}}, [3, "a", "ab", 12]),
    ("then_sem_if", "then sem if não vale", {"then": {"type": "string"}}, [1]),
    ("not", "not", {"not": {"type": "null"}}, [None, 0]),
    ("type_lista", "type com dois tipos", {"type": ["string", "null"]}, [1, None, "x", 1.5]),
    ("type_number", "number aceita inteiro, boolean não é número", {"type": "number"}, [1, 1.5, True, "1"]),
    ("uniqueItems", "uniqueItems compara pelo JSON",
     {"uniqueItems": True}, [[{"a": 1}, {"a": 1.0}], [{"a": 1}, {"a": True}], [[1], [True]], [1, True], [0, False], ["a", "b", "a"], [None, None]]),
    ("minimo_em_texto", "minimum não vale para texto", {"minimum": 1}, ["0", 0]),
    ("exclusivos", "exclusiveMinimum e exclusiveMaximum", {"exclusiveMinimum": 1, "exclusiveMaximum": 3}, [1, 1.5, 3, 2]),
    ("maximo_e_itens", "maximum, maxItems e minItems", {"maximum": 3, "maxItems": 1, "minItems": 1}, [3.5, [1, 2], [], 3]),
    ("ref_raiz_recursiva", "$ref para a raiz",
     {"type": "object", "properties": {"filho": {"$ref": "#"}}, "required": ["a"]}, [{"a": 1, "filho": {"filho": {}}}, {"a": 1}]),
    ("ref_escapado", "$ref com ~1 e %25",
     {"$defs": {"a/b": {"type": "integer"}, "c%d": {"type": "string"}}, "properties": {"x": {"$ref": "#/$defs/a~1b"}, "y": {"$ref": "#/$defs/c%25d"}}},
     [{"x": "t", "y": 1}, {"x": 1, "y": "t"}]),
    ("ref_absoluto", "$ref com o $id da raiz",
     {"$id": "https://exemplo.test/esquema", "$defs": {"i": {"type": "integer"}}, "properties": {"a": {"$ref": "https://exemplo.test/esquema#/$defs/i"}}},
     [{"a": "x"}, {"a": 1}]),
    ("esquema_false", "Esquema false numa propriedade", {"properties": {"a": False, "b": True}}, [{"a": 1}, {"b": 1}]),
    ("required_varios", "Três obrigatórios faltando", {"required": ["c", "a", "b"]}, [{}, {"a": 1, "b": 2, "c": 3}, "texto"]),
    ("format_date", "format date (aaaa-mm-dd que existe)", {"format": "date"},
     ["2026-02-29", "2024-02-29", "0000-01-01", "0001-01-01", "2026-1-01", "2026-01-01\n", "\u0662026-01-01", "2026-13-01", 5]),
    ("format_time", "format time do draft 3 (strptime %H:%M:%S)", {"format": "time"},
     ["00:00:59", "00:00:60", "1:2:3", " 1:00:00", "1:00:00 ", "24:00:00", "\u0661:\u0662:\u0663", "\uff12:00:00", "001:00:00", "1:00", "12:00:00Z"]),
    ("format_email", "format email (só procura o @)", {"format": "email"}, ["a", "@", "a@b"]),
    ("format_idn_email", "format idn-email", {"format": "idn-email"}, ["a", "ç@b"]),
    ("format_ipv4", "format ipv4", {"format": "ipv4"},
     ["1.2.3.4", "01.2.3.4", "256.1.1.1", "1.2.3", "0.0.0.0", " 1.2.3.4", "\u0661.2.3.4", "1..3.4", "255.255.255.255", "1.2.3.4/32"]),
    ("format_nao_conferido", "date-time, hostname e nome inventado: o FormatChecker não confere",
     {"properties": {"a": {"format": "date-time"}, "b": {"format": "hostname"}, "c": {"format": "inventado"}}},
     [{"a": "x", "b": "-", "c": "?"}]),
]


# ----------------------------------------------------------------------------- execução
class Flutuante(float):
    """Número escrito com ponto ou expoente (o json.loads chama parse_float só para esses)."""


def inteiro_estrito(checker, x):
    return isinstance(x, int) and not isinstance(x, bool)


Estrito = validators.extend(Draft202012Validator,
                            type_checker=Draft202012Validator.TYPE_CHECKER.redefine("integer", inteiro_estrito))


def chave_caminho(caminho):
    return [(0, x, "") if isinstance(x, int) else (1, 0, str(x)) for x in caminho]


def conferir(validador, dado):
    erros = []
    for e in validador.iter_errors(dado):
        msg = e.message if len(e.message) <= LIMITE_MENSAGEM else e.message[:LIMITE_MENSAGEM] + "..."
        erros.append({"caminho": list(e.absolute_path), "palavra": e.validator, "mensagem": msg})
    erros.sort(key=lambda x: (chave_caminho(x["caminho"]), x["palavra"] or "", x["mensagem"]))
    return {"valido": not erros, "erros": erros}


def inteiros(texto):
    """Caminhos onde um número escrito com ponto cai num "integer" (também dentro de oneOf)."""
    achados = set()

    def visitar(erros):
        for e in erros:
            tipos = e.validator_value if isinstance(e.validator_value, list) else [e.validator_value]
            if e.validator == "type" and "integer" in tipos and isinstance(e.instance, Flutuante):
                achados.add(json.dumps(list(e.absolute_path), ensure_ascii=False))
            visitar(e.context)

    visitar(Estrito(ESQUEMA).iter_errors(json.loads(texto, parse_float=Flutuante)))
    return [json.loads(c) for c in sorted(achados, key=lambda c: chave_caminho(json.loads(c)))]


def aplicar(ops):
    doc = copy.deepcopy(MINIMO)
    numeros = []
    for op in ops:
        caminho = op["caminho"]
        if op["op"] == "numero":
            valor = "@@NUMERO_%d@@" % len(numeros)
            numeros.append(op["texto"])
        else:
            valor = copy.deepcopy(op.get("valor"))
        if not caminho:
            doc = valor
            continue
        pai = doc
        for parte in caminho[:-1]:
            pai = pai[parte]
        if op["op"] == "remover":
            del pai[caminho[-1]]
        elif isinstance(pai, list) and caminho[-1] == len(pai):
            pai.append(valor)
        else:
            pai[caminho[-1]] = valor
    texto = json.dumps(doc, ensure_ascii=False, indent=1)
    for i, bruto in enumerate(numeros):
        marca = '"@@NUMERO_%d@@"' % i
        assert texto.count(marca) == 1, marca
        texto = texto.replace(marca, bruto)
    return texto


def main():
    plano = Draft202012Validator(ESQUEMA, format_checker=FormatChecker())
    casos = []
    for nome, descricao, *resto in CASOS + DIVERGENCIAS:
        divergencia, ops = (None, resto[0]) if len(resto) == 1 else resto
        texto = aplicar(ops)
        caso = {"nome": nome, "descricao": descricao, "operacoes": ops}
        if divergencia:
            caso["divergencia"] = divergencia
        caso["esquema"] = conferir(plano, json.loads(texto))
        caso["inteiros"] = inteiros(texto)
        casos.append(caso)
    avulsos = []
    for nome, descricao, esquema, dados in AVULSOS:
        Draft202012Validator.check_schema(esquema)
        v = Draft202012Validator(esquema, format_checker=FormatChecker())
        avulsos.append({"nome": nome, "descricao": descricao, "esquema": esquema,
                        "dados": [dict(dado=d, **conferir(v, d)) for d in dados]})
    saida = {
        "gerado_por": "gerar-esquema-bordas.py",
        "validador": "jsonschema %s, Draft202012Validator com FormatChecker" % importlib.metadata.version("jsonschema"),
        "base": "entrada/minimo.json",
        "casos": casos,
        "avulsos": avulsos,
    }
    # Um caso por linha: o arquivo fica curto e a diferença de uma regeneração aparece por caso.
    partes = []
    for chave, valor in saida.items():
        if isinstance(valor, list):
            itens = ",\n".join("  " + json.dumps(x, ensure_ascii=False) for x in valor)
            partes.append(" %s: [\n%s\n ]" % (json.dumps(chave), itens))
        else:
            partes.append(" %s: %s" % (json.dumps(chave), json.dumps(valor, ensure_ascii=False)))
    texto = "{\n" + ",\n".join(partes) + "\n}"
    # Surrogate sozinho não pode ir cru para UTF-8: vira o escape \uXXXX, que o JSON.parse entende.
    texto = re.sub("[\ud800-\udfff]", lambda m: "\\u%04x" % ord(m.group()), texto)
    with open(os.path.join(AQUI, "esperado", "esquema-bordas.json"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(texto + "\n")
    print("%d casos, %d esquemas avulsos" % (len(casos), len(avulsos)))


if __name__ == "__main__":
    main()
