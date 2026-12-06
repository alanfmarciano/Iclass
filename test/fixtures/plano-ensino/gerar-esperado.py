#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Respostas do gerador do Word para os testes do motor do Plano de Ensino.

Uso (Python 3.9 ou mais nova, com python-docx 1.2, lxml, jsonschema e Pillow):

    python -I -X utf8 gerar-esperado.py <caminho do gerar_plano_ensino.py>

O gerador não fica no repositório: ele é carregado por importlib a partir do caminho
dado. Este script não refaz nenhuma conta do gerador; todo valor gravado em esperado/
sai de uma chamada às funções dele (validar, ArvoreK, os utilitários e o próprio
gerar(), cujas chamadas ao construtor do Word são registradas) ou da execução real
do gerador pela linha de comando. O formato de cada arquivo está no LEIAME.md.
"""
import copy
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

from jsonschema import Draft202012Validator, FormatChecker

AQUI = os.path.dirname(os.path.abspath(__file__))
ESPERADO = os.path.join(AQUI, "esperado")
LOGO_TESTE = "logo-teste.png"          # relativo a esta pasta (o gerador roda com cwd aqui)
LIMITE_MENSAGEM = 300                   # mensagens do jsonschema podem repetir o objeto inteiro


# ----------------------------------------------------------------------------- serialização
def chave_texto(k):
    """Chave de dict como texto, igual a String(k) do JavaScript (null, true, 1)."""
    return k if isinstance(k, str) else json.dumps(k)


def chave_ordem(x):
    if isinstance(x, bool) or x is None:
        return (0, str(x))
    if isinstance(x, (int, float)):
        return (1, x)
    if isinstance(x, str):
        return (2, x)
    return (3, json.dumps(plano(x), ensure_ascii=False, sort_keys=True))


def plano(v):
    """Tuplas viram listas, conjuntos viram listas ordenadas, chaves de dict viram texto."""
    if isinstance(v, dict):
        return {chave_texto(k): plano(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [plano(x) for x in v]
    if isinstance(v, (set, frozenset)):
        return [plano(x) for x in sorted(v, key=chave_ordem)]
    return v


def excecao(e):
    return {"erro": type(e).__name__, "mensagem": str(e)}


def chamar(fn, *args):
    """Valor serializado ou {"erro": tipo, "mensagem": ...} quando o gerador lança exceção."""
    try:
        return plano(fn(*args))
    except Exception as e:  # noqa: BLE001 - a exceção do gerador é o resultado esperado
        return excecao(e)


def gravar(nome, obj):
    with open(os.path.join(ESPERADO, nome + ".json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def carregar_gerador(caminho):
    sys.dont_write_bytecode = True      # não deixa __pycache__ ao lado do gerador
    spec = importlib.util.spec_from_file_location("gerar_plano_ensino", caminho)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ----------------------------------------------------------------------------- esquema
def chave_caminho(caminho):
    return [(0, x, "") if isinstance(x, int) else (1, 0, str(x)) for x in caminho]


def conferir_esquema(validador, d):
    erros = []
    for e in validador.iter_errors(d):
        msg = e.message
        erros.append({"caminho": list(e.absolute_path), "palavra": e.validator,
                      "mensagem": msg if len(msg) <= LIMITE_MENSAGEM else msg[:LIMITE_MENSAGEM] + "...",
                      "caminho_esquema": list(e.absolute_schema_path)})
    erros.sort(key=lambda x: (chave_caminho(x["caminho"]), x["palavra"], x["mensagem"]))
    return {"valido": not erros, "erros": erros}


# ----------------------------------------------------------------------------- validar e contas
def rodar_validar(g, d):
    try:
        erros, avisos, tabela, cob = g.validar(d)
    except Exception as e:  # noqa: BLE001
        return excecao(e), None
    res = {"erros": erros, "avisos": avisos, "tabela": plano(tabela),
           "cobertura": {"uso_cap": plano(cob["uso_cap"]), "uso_k": plano(cob["uso_k"]),
                         "cobertura_k": plano(cob["cobertura_k"]), "pendentes": plano(cob["pendentes"])}}
    return res, (erros, avisos, tabela, cob)


def calculos_arvore(g, d):
    """compactar e resumo_por_raiz chamados direto na ArvoreK, com os separadores do Word."""
    try:
        arv = g.ArvoreK(d.get("conhecimentos", []))
        sas = []
        for s in d.get("sas", []):
            ks = s.get("conhecimentos", [])
            sas.append({"id": s.get("id"),
                        "compactar": chamar(arv.compactar, ks, ", "),
                        "resumo_por_raiz": chamar(arv.resumo_por_raiz, ks),
                        "aulas": [{"n": a.get("n"), "compactar": chamar(arv.compactar, a.get("conhecimentos", []))}
                                  for a in s.get("aulas", [])]})
        arq = [{"sa": a.get("sa"), "compactar": chamar(arv.compactar, a.get("conhecimentos", []), ", ")}
               for a in d.get("arquitetura", [])]
        return {"sas": sas, "arquitetura": arq}
    except Exception as e:  # noqa: BLE001
        return excecao(e)


def texto_celula(v):
    """Célula de runs [(texto, estilo)] vira texto; 'BR' (quebra de linha) vira '\\n'."""
    if isinstance(v, list) and all(isinstance(r, tuple) and len(r) == 2 for r in v):
        return "".join("\n" if est == "BR" else (t or "") for t, est in v)
    return plano(v)


def gerar_registrando(g, d, val, saida):
    """Roda gerar() e registra o que ele passa ao construtor do Word (faixas, tabelas, fichas,
    marcadores e a nota final da validação). Nada é recalculado aqui."""
    eventos = []
    C = g.Construtor
    orig = {n: getattr(C, n) for n in ("faixa", "grade", "ficha", "marcadores", "p")}

    def faixa(self, texto, nivel):
        eventos.append(("faixa", texto))
        return orig["faixa"](self, texto, nivel)

    def grade(self, cab, linhas, *a, **k):
        eventos.append(("grade", copy.deepcopy(list(cab)), copy.deepcopy(list(linhas)), copy.deepcopy(k.get("total"))))
        return orig["grade"](self, cab, linhas, *a, **k)

    def ficha(self, linhas, *a, **k):
        eventos.append(("ficha", copy.deepcopy(list(linhas))))
        return orig["ficha"](self, linhas, *a, **k)

    def marcadores(self, lista, *a, **k):
        eventos.append(("marcadores", copy.deepcopy(list(lista))))
        return orig["marcadores"](self, lista, *a, **k)

    def p(self, texto="", estilo="L4UEspacador", cont=None, runs=None):
        if estilo == "L4UNotaValidacao":
            eventos.append(("nota", texto))
        return orig["p"](self, texto, estilo, cont, runs)

    for n, f in (("faixa", faixa), ("grade", grade), ("ficha", ficha), ("marcadores", marcadores), ("p", p)):
        setattr(C, n, f)
    try:
        g.gerar(d, saida, val)
    finally:
        for n, f in orig.items():
            setattr(C, n, f)
    return eventos


def blocos_word(eventos):
    """Separa, na ordem do documento, os blocos calculados que a prévia da tela mostra."""
    out = {"arquitetura": None, "sas": [], "matriz": {}, "nota_validacao": None, "registro": None}
    matrizes = ("capacidades_basicas", "capacidades_socioemocionais", "conhecimentos", "evidencias")
    faixa, sa = None, None
    for ev in eventos:
        tipo = ev[0]
        if tipo == "faixa":
            faixa = ev[1]
            if faixa.startswith("SITUAÇÃO DE APRENDIZAGEM "):
                sa = {"faixa": faixa}
                out["sas"].append(sa)
            continue
        if tipo == "nota":
            out["nota_validacao"] = ev[1]
        elif faixa == "ARQUITETURA DAS SITUAÇÕES DE APRENDIZAGEM" and tipo == "grade":
            out["arquitetura"] = {"cabecalho": ev[1], "linhas": plano(ev[2]), "total": plano(ev[3])}
        elif faixa and faixa.startswith("SITUAÇÃO DE APRENDIZAGEM ") and tipo == "ficha":
            sa["ficha"] = plano(ev[1])
        elif faixa == "CAPACIDADES SELECIONADAS" and tipo == "marcadores":
            sa["capacidades_selecionadas"] = plano(ev[1])
        elif faixa == "CONHECIMENTOS RELACIONADOS" and tipo == "marcadores":
            sa["conhecimentos_relacionados"] = plano(ev[1])
        elif faixa and faixa.startswith("CONSOLIDAÇÃO DO PLANO DE AULA") and tipo == "grade":
            # a coluna 3 (foco e blocos "tempo: atividade") só copia o JSON e fica de fora
            sa["consolidacao"] = [{"aula": texto_celula(c[0]), "capacidades": texto_celula(c[1]),
                                   "conhecimentos": texto_celula(c[2]), "recursos": texto_celula(c[4]),
                                   "criterios": texto_celula(c[5]), "instrumentos": texto_celula(c[6])}
                                  for c in ev[2]]
        elif faixa == "MATRIZ DE RASTREABILIDADE" and tipo == "grade":
            nome = matrizes[len(out["matriz"])]
            out["matriz"][nome] = {"cabecalho": ev[1], "linhas": plano(ev[2])}
        elif faixa == "REGISTRO DE CONSOLIDAÇÃO" and tipo == "ficha":
            out["registro"] = plano(ev[1])
    return out


def rodar_word(g, d, val, tmp):
    """gerar() numa cópia com logo_path null (o logo só muda o cabeçalho, nenhum bloco) e com a
    validação do JSON original, para os blocos saírem mesmo quando o logo é inválido."""
    if val is None:
        return {"erro": "validar", "mensagem": "validar() lançou exceção; gerar() não roda"}
    d2 = copy.deepcopy(d)
    marca = d2["meta"].get("marca") if isinstance(d2.get("meta"), dict) else None
    if isinstance(marca, dict):
        marca["logo_path"] = None
    try:
        return blocos_word(gerar_registrando(g, d2, val, os.path.join(tmp, "blocos.docx")))
    except Exception as e:  # noqa: BLE001
        return excecao(e)
    finally:
        limpar_pasta(tmp)


# ----------------------------------------------------------------------------- linha de comando
def limpar_pasta(tmp):
    for nome in os.listdir(tmp):
        p = os.path.join(tmp, nome)
        shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)


def normalizar_relatorio(texto, tmp):
    """Caminhos temporários viram <TMP>; os quadros de um Traceback (caminhos e linhas que mudam
    com a máquina e a versão do Python) viram uma linha só; fica a linha da exceção."""
    for p in sorted({tmp, os.path.realpath(tmp)}, key=len, reverse=True):
        texto = texto.replace(p, "<TMP>")
    out, dentro = [], False
    for linha in texto.split("\n"):
        if linha == "Traceback (most recent call last):":
            out += [linha, "  <quadros omitidos>"]
            dentro = True
            continue
        if dentro and linha.startswith(" "):
            continue
        dentro = False
        out.append(linha)
    return "\n".join(out)


def rodar_cli(gerador, caminho_json, tmp):
    saida = os.path.join(tmp, "plano.docx")
    env = dict(os.environ, TMPDIR=tmp, TEMP=tmp, TMP=tmp)
    r = subprocess.run([sys.executable, "-I", "-X", "utf8", gerador, caminho_json, saida], cwd=AQUI,
                       env=env, capture_output=True, encoding="utf-8")
    res = {"codigo": r.returncode, "docx_gerado": os.path.isfile(saida),
           "relatorio": normalizar_relatorio(r.stdout + r.stderr, tmp)}
    limpar_pasta(tmp)
    return res


# ----------------------------------------------------------------------------- um arquivo
def info_logo(g, d):
    """logo_path efetivo e se o arquivo existe (relativo a esta pasta): o que o motor recebe de fora."""
    lp = g.marca_efetiva(d.get("meta")).get("logo_path")
    return {"logo_path": lp, "existe": isinstance(lp, str) and lp != "" and os.path.isfile(lp)}


def esperado_de(g, validador, gerador, origem, d, bom, caminho_cli, tmp, tmp_cli):
    val_json, val = rodar_validar(g, d)
    return {
        "arquivo": origem,
        "bom": bom,
        "logo": chamar(info_logo, g, d),
        "esquema": conferir_esquema(validador, d),
        "validar": val_json,
        "asteriscos_soltos": chamar(g.asteriscos_soltos, d),
        "contar_pendentes": chamar(g.contar_pendentes, d),
        "calculos": calculos_arvore(g, d),
        "word": rodar_word(g, d, val, tmp),
        "saida_cli": rodar_cli(gerador, caminho_cli, tmp_cli),
    }


def ler_json(caminho):
    with open(caminho, "rb") as fh:
        bruto = fh.read()
    bom = bruto.startswith(b"\xef\xbb\xbf")
    # o gerador lê com encoding utf-8 e recusa o BOM (saida_cli mostra); as demais contas são
    # feitas sem o BOM, como a importação da tela faz (seção 7.5 da especificação)
    return json.loads(bruto[3:].decode("utf-8") if bom else bruto.decode("utf-8")), bom


def main(argv):
    if len(argv) != 2 or not os.path.isfile(argv[1]):
        print(__doc__)
        return 2
    gerador = os.path.abspath(argv[1])
    os.chdir(AQUI)                       # logo_path relativo é resolvido nesta pasta
    base_tmp = tempfile.mkdtemp(prefix="plano-esperado-")
    tmp, tmp_cli = os.path.join(base_tmp, "blocos"), os.path.join(base_tmp, "cli")
    os.makedirs(tmp)
    os.makedirs(tmp_cli)
    tempfile.tempdir = tmp               # pasta l4u_* que o gerar() cria fica aqui
    try:
        g = carregar_gerador(gerador)
        with open(os.path.join(AQUI, "plano_ensino.schema.json"), encoding="utf-8") as fh:
            validador = Draft202012Validator(json.load(fh), format_checker=FormatChecker())
        os.makedirs(ESPERADO, exist_ok=True)
        entradas = [("entrada", n) for n in sorted(os.listdir(os.path.join(AQUI, "entrada")))]
        entradas += [("casos", n) for n in sorted(os.listdir(os.path.join(AQUI, "casos")))]
        entradas = [(p, n) for p, n in entradas if n.endswith(".json")]
        nomes = [n for _, n in entradas]
        if len(nomes) != len(set(nomes)):
            raise SystemExit("Nome repetido entre entrada/ e casos/.")
        for pasta, nome in entradas:
            caminho = os.path.join(AQUI, pasta, nome)
            d, bom = ler_json(caminho)
            base = nome[:-5]
            gravar(base, esperado_de(g, validador, gerador, pasta + "/" + nome, d, bom, caminho, tmp, tmp_cli))
            print("esperado/%s.json" % base)
            if pasta == "entrada":
                d2 = copy.deepcopy(d)
                d2["meta"]["marca"]["logo_path"] = LOGO_TESTE
                cam2 = os.path.join(base_tmp, "com-logo.json")
                with open(cam2, "w", encoding="utf-8") as fh:
                    json.dump(d2, fh, ensure_ascii=False, indent=1)
                obj = esperado_de(g, validador, gerador, pasta + "/" + nome, d2, bom, cam2, tmp, tmp_cli)
                obj["variante"] = "com-logo: meta.marca.logo_path = %s" % LOGO_TESTE
                gravar(base + "__com-logo", obj)
                print("esperado/%s__com-logo.json" % base)
        gravar("funcoes", tabelas_funcoes(g))
        print("esperado/funcoes.json")
    finally:
        shutil.rmtree(base_tmp, ignore_errors=True)
    return 0


# ----------------------------------------------------------------------------- funções soltas
def entradas_simples(fn, valores):
    out = []
    for v in valores:
        r = chamar(fn, v)
        e = {"entrada": v}
        if isinstance(r, dict) and set(r) == {"erro", "mensagem"}:
            e["erro"] = r["erro"]
        else:
            e["saida"] = r
        out.append(e)
    return out


TEMPOS = ["0h00–0h30", "0h00—0h30", "0h00-0h30", "00h00-0h50", "0h00 – 0h50", "  0h00–0h50  ", "0 h 00 – 0 h 50",
          "3h30–4h00", "10h00–12h30", "12h00–11h00", "0h00–0h00", "0h5–0h10", "0h60–1h00", "0h000–1h00",
          "0:00–0:30", "0h00 às 1h00", "0h00–", "", None, 0, 5, [], ["0h00–0h30"], "0H00–0H30", "0h00\u20120h30",
          "0h00\u22120h30", "0h00–0h30\n", "0h00\u00a0–\u00a00h30", "0h00\u2003–\u20030h30", "\ufeff0h00–0h30",
          "\x1c0h00–0h30", "\u0663h00–\u0664h00", "\uff11h00–\uff12h00", "100h00–101h30",
          # dígito Garay (Unicode 16): o \d do Python 3.13 (Unicode 15.1) não o conhece
          "\U00010d40h00–\U00010d40h30"]
PENDENTES = [None, "", "  ", "\t\n", "A preencher", "a preencher", "A PREENCHER conforme norma", "  A preencher",
             "Apreencher", "A  preencher", "x A preencher", "Texto", "linha\nA preencher", "A preencher\nlinha",
             [], [""], ["a", ""], ["", None], [[]], [None], ["A preencher", "  "], 0, 1, False, True, {}, {"a": ""},
             "\u00a0", "\u200b", "\ufeff", "\x1c", "\x85", "\u3000A preencher"]
ENFASES = ["", None, "texto simples", "*itálico*", "**negrito**", "***ambos***", "SILVA. ***Big Data*:** guia.",
           "**negrito com *itálico* dentro**", "preco*qtd", "a * b", "* item", "*", "**", "***", "****", "*a**b*",
           "**a*", "*a b*", "* a*", "*a *", "texto *um* e *dois*", "**a** e *b*", "\\*escapado\\*",
           "*multi\nlinha*", "**a**b**", "x **y** z ***w*** v", "*K3.3 *Array**", "2*3*4", "**ab", "ab**"]
OBJETOS_ASTERISCO = ["texto", "preco*qtd", "*ok*", {"a": "x*y"}, {"logo_path": "a*b"},
                     {"meta": {"marca": {"logo_path": "*", "fonte": "A*"}}}, ["*a*", "b*"], {"l": ["ok", "*"]},
                     "A preencher *", "", {"a": {"b": [{"c": "* x"}]}}, 5, None, {"a": "**ok**"}, {"a": "***"},
                     [["x*"]], {"a": ["", "a preencher*"]}, {"x": {"y": "2 * 3", "z": ["*a* *b"]}}]
TXTS = [None, "", "  ", "abc", " abc ", [], ["a", "b"], ["a", "", None, "A preencher", "b"], [1, 2], [True],
        0, 5, True, False, {"a": 1}, [None], [[]], ["  "], "A preencher", [["a", "b"], "c"], -3]
ITENS = [None, "", "  ", "a", "a\nb", "a\n\nb", " a \n b ", "\n", "\n\n", "a\r\nb", [], ["a", "b"], ["", None],
         "a\n  \n", "linha única", 5, {"a": 1}, "a\tb\nc", ["  x  "]]
FAIXAS = [[], None, ["CB01"], ["CB01", "CB02"], ["CB01", "CB02", "CB03"], ["K1", "K6"], ["b", "a"], [1, 2, 3],
          [None], ["", ""], "abc", "", ["x"] * 5, [["a"], ["b"]], [True, False], ["CS01", None]]
LISTAS = [[], [1], [1, 2, 3], [3, 1], ["a", "b"], [None], [True], ["1", 2], [[1]], "abc", [0], [-1, 10], ["x y"],
          [{"a": 1}], [None, None], [False, 0]]
INTERVALOS = [[], [1], [1, 2], [1, 2, 3, 4], [3, 1, 2], [1, 3], [1, 2, 4], [10, 9, 11], [2, 2, 3],
              list(range(5, 21)), ["1", "2"], [None], [1, "a"], [0], [-2, -1, 0], [True, 2], [1, 1], [20, 1]]
NNS = ["SA01", "SA1", "SA10", "SA100", "", None, "SA", "X7", "SA01b", "7", "SA-3", "SA 05", 5, "SA\u0663", "SA001",
       "sa2", "SA\uff10",
       "SA\U00010d41"]
INICIAIS = ["", None, "organizando os pedidos", "  dois  espaços", "já é", "élan", "a", "ABC def", "x-y z",
            "tab\taqui", "1a 2b", "ß rua", "\U00010428bc def", "\ufb01m de ano", "o (projeto) e o *Array*", " ",
            "Lógica De programação",
            # letras sem maiúscula no Unicode 15.1 (o Python 3.13 não muda), com maiúscula depois
            "\ua7cd x", "\u019b x", "\u0264 x"]
METAS = [{}, None, {"marca": None}, {"marca": {}}, {"marca": {"nome_empresa": "X"}}, {"marca": {"fonte": None}},
         {"marca": {"logo_path": None}}, {"marca": {"logo_path": "a.png"}}, {"marca": {"cor_primaria": ""}},
         {"marca": {"extra": 1}}, {"marca": {"nome_empresa": "   "}}, {"marca": {"nome_empresa": "A preencher"}},
         {"marca": {"fonte": 0}}, {"marca": {"descricao_logo": None, "referencia_estrutural": "R"}},
         {"cliente": "C", "marca": {"nome_empresa": "N", "referencia_estrutural": "R", "logo_path": "l.png"}},
         # "__proto__" é chave comum no dict do Python
         {"marca": {"__proto__": "X", "nome_empresa": "N"}}, {"marca": {"__proto__": {"nome_empresa": "P"}}}]
CONTAR = [{"a": ""}, {"logo_path": ""}, ["", "x"], {"a": {"b": ["A preencher", "ok"]}}, "", "x", None, [],
          {"a": None}, {"a": []}, {"a": 0}, {"a": "a preencher\nlinha"}, {"a": "linha\nA preencher"},
          {"meta": {"marca": {"logo_path": "", "fonte": " "}}}, [[" "]]]

ARVORES = {
    "vazia": [],
    "raiz_unica": [{"id": "K1", "texto": "A", "filhos": []}],
    "sem_chave_filhos": [{"id": "K1", "texto": "A"}, {"id": "K2", "texto": "B"}],
    "filhos_null": [{"id": "K1", "texto": "A", "filhos": None}],
    "sem_texto": [{"id": "K1", "filhos": [{"id": "K1.1"}]}],
    "id_repetido": [{"id": "K1", "texto": "A", "filhos": [{"id": "K1.1", "texto": "x"}]},
                    {"id": "K1", "texto": "B", "filhos": []}],
    "profunda": [{"id": "K1", "texto": "N1", "filhos": [
        {"id": "K1.1", "texto": "N2", "filhos": [
            {"id": "K1.1.1", "texto": "N3", "filhos": [{"id": "K1.1.1.1", "texto": "N4a"},
                                                       {"id": "K1.1.1.2", "texto": "N4b"}]},
            {"id": "K1.1.2", "texto": "N3b"}]},
        {"id": "K1.2", "texto": "N2b"}]}],
    "sem_id": [{"texto": "sem id", "filhos": [{"id": "K1.1", "texto": "x"}]}],
    "largura": [{"id": "K%d" % i, "texto": "Raiz %d" % i} for i in range(1, 9)],
    "irmaos_mistos": [{"id": "K1", "texto": "A", "filhos": [
        {"id": "K1.1", "texto": "folha"}, {"id": "K1.2", "texto": "ramo", "filhos": [
            {"id": "K1.2.1", "texto": "a"}, {"id": "K1.2.2", "texto": "b"}]},
        {"id": "K1.3", "texto": "folha"}, {"id": "K1.4", "texto": "folha"}]}],
    "folhas_irmas": [{"id": "K1", "texto": "A", "filhos": [{"id": "K1.%d" % i, "texto": "f%d" % i} for i in range(1, 5)]}],
    "filho_sem_id": [{"id": "K1", "texto": "A", "filhos": [{"texto": "x"}, {"id": "K1.2", "texto": "y"}]}],
    "id_numerico": [{"id": 1, "texto": "Um", "filhos": [{"id": 2, "texto": "Dois"}, {"id": 3, "texto": "Três"}]}],
    "texto_enfase": [{"id": "K3", "texto": "Estruturas", "filhos": [
        {"id": "K3.3", "texto": "*Array*", "filhos": [{"id": "K3.3.1", "texto": "Vetores"}]}]}],
    # ids True e 2.0: folhas_de devolve o id como veio (a chave do dict nos seria 1 e 2.0, que o
    # JSON não separa de "true" e 2; por isso esta árvore fica fora de "construcao")
    "ids_nao_texto": [{"id": "K1", "texto": "A", "filhos": [{"id": True, "texto": "b"}, {"id": 2.0, "texto": "c"}]}],
}
SO_FOLHAS = {"ids_nao_texto"}


def tabelas_arvore(g):
    with open(os.path.join(AQUI, "entrada", "lpv.json"), encoding="utf-8") as fh:
        lpv = json.load(fh)
    with open(os.path.join(AQUI, "entrada", "minimo.json"), encoding="utf-8") as fh:
        minimo = json.load(fh)
    todas = dict(ARVORES, lpv=lpv["conhecimentos"], minimo=minimo["conhecimentos"])
    arv = {n: g.ArvoreK(r) for n, r in todas.items()}
    sel_lpv = [s["conhecimentos"] for s in lpv["sas"]] + [a["conhecimentos"] for s in lpv["sas"] for a in s["aulas"]]
    casos = {
        "construcao": [(n, []) for n in todas if n not in SO_FOLHAS],
        "folhas": [(n, []) for n in todas],
        "ancestrais": [("lpv", [k]) for k in ("K1.2.1", "K1", "K3.3.2", "K6.5", "K9", "", None)]
        + [("minimo", ["K1.2.2"]), ("minimo", ["K2"]), ("profunda", ["K1.1.1.1"]), ("profunda", ["K1.2"]),
           ("id_repetido", ["K1.1"]), ("sem_id", ["K1.1"]), ("vazia", ["K1"]), ("irmaos_mistos", ["K1.2.2"])],
        "descendentes": [("lpv", [k]) for k in ("K1", "K2.4", "K6", "K1.1", "K9", None)]
        + [("minimo", ["K1"]), ("minimo", ["K1.2"]), ("profunda", ["K1"]), ("profunda", ["K1.1.1"]),
           ("id_repetido", ["K1"]), ("sem_id", [None]), ("vazia", ["K1"]), ("irmaos_mistos", ["K1"]),
           ("largura", ["K3"])],
        "rotulo": [("lpv", [k]) for k in ("K1.2.1", "K3.3.1", "K1", "K6.5", "K9", None, "")]
        + [("minimo", ["K1.2.2"]), ("minimo", ["K2"]), ("sem_texto", ["K1.1"]), ("profunda", ["K1.1.1.2"]),
           ("id_repetido", ["K1"]), ("id_repetido", ["K1.1"]), ("sem_id", ["K1.1"]), ("vazia", ["K1"])],
        "folhas_de": [("lpv", [k]) for k in ("K1", "K1.2", "K1.1", "K6", "K9", None)]
        + [("minimo", ["K1"]), ("minimo", ["K2"]), ("profunda", ["K1"]), ("profunda", ["K1.1"]),
           ("id_repetido", ["K1"]), ("sem_id", [None]), ("vazia", ["K1"]), ("irmaos_mistos", ["K1"]),
           ("filhos_null", ["K1"]), ("ids_nao_texto", ["K1"])],
        "compactar": [("lpv", [s]) for s in sel_lpv]
        + [("lpv", [s]) for s in (["K6.1", "K6.2", "K6.3", "K6.4"], ["K6.1", "K6.2"], ["K6.1", "K6.3", "K6.4", "K6.5"],
                                  ["K1", "K2", "K3"], ["K1", "K2", "K3", "K4", "K5", "K6"], ["K1.2"], [], None, ["K9"],
                                  ["K1.2.3", "K1.2.1"], ["K1.1", "K1.1"], ["K1", "K1.1"], ["K1.3", "K2.1", "K2.2", "K2.3"],
                                  ["K1.3.3", "K2.1", "K2.2"], ["K4", "K5", "K6"], ["K2.1", "K2.2", "K2.4.1"],
                                  ["K3.1", "K3.2", "K3.3"])]
        + [("lpv", [["K6.1", "K6.2", "K6.3", "K6.4"], ", "]), ("lpv", [["K1.1", "K2.1"], " | "])]
        + [("minimo", [s]) for s in (["K1"], ["K1.1", "K1.2.1", "K1.2.2"], ["K1.2.1", "K1.2.2"], ["K2", "K1.2"],
                                     ["K1", "K2"], ["K1.2.2", "K2"])]
        + [("profunda", [["K1.1.1.1"]]), ("profunda", [["K1.1.1.1", "K1.1.1.2", "K1.1.2"]]),
           ("largura", [["K1", "K2", "K3", "K5", "K6", "K7", "K8"]]), ("largura", [["K2", "K4", "K6"]]),
           ("irmaos_mistos", [["K1.1", "K1.2.1", "K1.3", "K1.4"]]), ("irmaos_mistos", [["K1.1", "K1.3", "K1.4"]]),
           ("id_repetido", [["K1"]]), ("vazia", [["K1"]]), ("folhas_irmas", [["K1.1", "K1.2", "K1.3"]]),
           ("folhas_irmas", [["K1.2", "K1.3", "K1.4"], ", "]), ("filho_sem_id", [["K1.2"]]), ("id_numerico", [[2, 3]]),
           ("id_numerico", [[2]]), ("texto_enfase", [["K3.3.1"]])],
        "resumo_por_raiz": [("lpv", [s["conhecimentos"]]) for s in lpv["sas"]]
        + [("lpv", [s]) for s in (["K1"], ["K1.2.1"], ["K2.4.1", "K2.4.2"], [], None, ["K9"],
                                  ["K3.3.1", "K3.3.2", "K3.1.1"], ["K1", "K2", "K3", "K4", "K5", "K6"], ["K2.4"])]
        + [("minimo", [s]) for s in (["K1"], ["K1.2.2", "K2"], ["K1.1"])]
        + [("profunda", [["K1.1.1.1"]]), ("profunda", [["K1.1.1.1", "K1.2"]]), ("irmaos_mistos", [["K1.2.1", "K1.4"]]),
           ("id_repetido", [["K1.1"]]), ("texto_enfase", [["K3.3.1"]]), ("id_numerico", [[2]]),
           ("filho_sem_id", [["K1.2"]])],
    }
    out = {}
    for metodo, lista in casos.items():
        tab = []
        for nome, args in lista:
            e = {"arvore": nome, "args": plano(args)}
            if metodo == "construcao":
                r = {"ordem": plano(arv[nome].ordem), "nos": plano(arv[nome].nos)}
            else:
                r = chamar(getattr(arv[nome], metodo), *args)
            if isinstance(r, dict) and set(r) == {"erro", "mensagem"}:
                e["erro"] = r["erro"]
            else:
                e["saida"] = r
            tab.append(e)
        out["ArvoreK." + metodo] = tab
    return out, ARVORES


def tabelas_funcoes(g):
    out = {
        "parse_tempo": entradas_simples(g.parse_tempo, TEMPOS),
        "pendente": entradas_simples(g.pendente, PENDENTES),
        "partes_enfase": entradas_simples(g.partes_enfase, ENFASES),
        "asteriscos_soltos": entradas_simples(g.asteriscos_soltos, OBJETOS_ASTERISCO),
        "contar_pendentes": entradas_simples(g.contar_pendentes, CONTAR),
        "txt": entradas_simples(g.txt, TXTS),
        "itens": entradas_simples(g.itens, ITENS),
        "faixa_ids": entradas_simples(g.faixa_ids, FAIXAS),
        "lista_num": entradas_simples(g.lista_num, LISTAS),
        "intervalo": entradas_simples(g.intervalo, INTERVALOS),
        "nn": entradas_simples(g.nn, NNS),
        "iniciais_maiusculas": entradas_simples(g.iniciais_maiusculas, INICIAIS),
        "marca_efetiva": entradas_simples(g.marca_efetiva, METAS),
        "MARCA_PADRAO": plano(g.MARCA_PADRAO),
        "MARCA_OBRIGATORIAS": plano(g.MARCA_OBRIGATORIAS),
        "TEXTO_PENDENTE": g.TEXTO_PENDENTE,
    }
    arv, arvores = tabelas_arvore(g)
    out["arvores"] = arvores
    out.update(arv)
    return out


if __name__ == "__main__":
    sys.exit(main(sys.argv))
