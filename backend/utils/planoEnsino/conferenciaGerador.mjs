// Motor do Plano de Ensino: as conferências V01 a V15 exatamente como o gerador do Word faz
// (validar(), l.385-598 de gerar_plano_ensino.py), mais a nota final da tabela de validação
// (gerar(), l.1487-1494) e o código de saída da linha de comando (main(), l.1626-1669).
// Funções puras: rodam no servidor (CommonJS carrega com await import()) e na tela (Vite).
//
// A espec (seção 6, critério de aceite 3) pede que a tela dê o mesmo resultado do relatório do
// gerador. Por isso aqui vale o gerador, não o texto da espec: mesmas mensagens (listas como o
// Python escreve, "None", "80.0"), mesma ordem, mesma quantidade e as mesmas 15 linhas da
// tabela. As divergências entre a espec e o gerador ficam anotadas onde acontecem.
//
// O gerador lê cada valor com dict.get() e o usa como veio, sem conferir o tipo; um tipo
// inesperado faz o Python lançar exceção (Traceback, código 1). Aqui lança o mesmo erro, com o
// nome da classe do Python (e.name: TypeError, KeyError, AttributeError, ValueError). Quem chama
// trata: a V16 (esquema) pega esses planos antes.
//
// Nome no gerador -> nome aqui
//   validar(d) (l.385)                  -> conferirComoGerador(plano, { logoExiste })
//   os.path.isfile(logo) (l.579)        -> logoExiste(caminho), recebido de fora
//   nota final (gerar(), l.1487)        -> resultado.notaFinal
//   return 1 if erros else 0 (l.1669)   -> codigoSaida(resultado)
import { ArvoreK } from './arvoreK.mjs';
import {
    MARCA_OBRIGATORIAS, asteriscosSoltos, chavePython, contarPendentes, ehIntPython, erroPython,
    faixaIds, falsoPython, formatarPython, igualPython, iteravelPython, juntarPython, marcaEfetiva,
    ordenarPython, parseTempo, pendente, reprPython, stripPython, tipoPython,
} from './texto.mjs';

// As 15 linhas da tabela de validação, na ordem do gerador (espec, Apêndice A, "Validação"),
// com as regras da seção 6 que cada uma resume. A V04 não tem linha: um erro V04 deixa a tabela
// toda Conforme (caso s_CB07). A V09 e a V10 dividem "Critérios e instrumentos".
const linhaTabela = (item, ...regras) => Object.freeze({ item, regras: Object.freeze(regras) });
export const LINHAS_TABELA = Object.freeze([
    linhaTabela('Carga horária', 'V01'),
    linhaTabela('Encontros', 'V01'),
    linhaTabela('Situações de Aprendizagem', 'V02'),
    linhaTabela('Sequência dos encontros', 'V03'),
    linhaTabela('Capacidades básicas', 'V05'),
    linhaTabela('Capacidades socioemocionais', 'V05'),
    linhaTabela('Conhecimentos', 'V06'),
    linhaTabela('Aderência encontro x SA', 'V07'),
    linhaTabela('Blocos de tempo', 'V08'),
    linhaTabela('Critérios e instrumentos', 'V09', 'V10'),
    linhaTabela('Arquitetura x fichas das SAs', 'V11'),
    linhaTabela('Marca do cliente', 'V12'),
    linhaTabela('Logotipo do cliente', 'V13'),
    linhaTabela('Campos a preencher', 'V14'),
    linhaTabela('Aprovação', 'V15'),
]);

const AVISO_SEM_LOGO = 'Logotipo do cliente não informado (meta.marca.logo_path = null): o cabeçalho sai com o '
    + 'marcador [LOGO DO CLIENTE]. Não enviar ao cliente nesse estado.';
const AVISO_ASTERISCO = 'Asterisco que não vira ênfase (sairia visível no Word) em: %s. Use **negrito**, *itálico* '
    + 'ou ***negrito e itálico***, sem espaço logo depois do asterisco de abertura.';

// ---------------------------------------------------------------- o Python do validar()

function temChave(obj, chave) {
    return Object.prototype.hasOwnProperty.call(obj, chave) && obj[chave] !== undefined;
}

// d.get(chave, padrao): só dict tem get. Chave ausente dá o padrão; null gravado fica null
// (por isso "sas": null lança no laço, como no gerador, e "sas" ausente vira lista vazia).
function obter(obj, chave, padrao = null) {
    const tipo = tipoPython(obj);
    if (tipo !== 'dict') throw erroPython('AttributeError', `'${tipo}' object has no attribute 'get'`);
    return temChave(obj, chave) ? obj[chave] : padrao;
}

// obj["chave"] (s["id"], c["id"]): chave ausente lança KeyError (caso l_sem_id_criterio).
function indexar(obj, chave) {
    const tipo = tipoPython(obj);
    if (tipo === 'dict') {
        if (!temChave(obj, chave)) throw erroPython('KeyError', reprPython(chave));
        return obj[chave];
    }
    if (tipo === 'list') throw erroPython('TypeError', 'list indices must be integers or slices, not str');
    if (tipo === 'str') throw erroPython('TypeError', "string indices must be integers, not 'str'");
    throw erroPython('TypeError', `'${tipo}' object is not subscriptable`);
}

// Valor de um dígito de qualquer escrita (\p{Nd}): os dígitos vêm em blocos de 0 a 9 seguidos.
const RE_DIGITO = /^\p{Nd}$/u;
function valorDigito(c) {
    const cp = c.codePointAt(0);
    if (cp >= 48 && cp <= 57) return cp - 48;
    let inicio = cp;
    while (RE_DIGITO.test(String.fromCodePoint(inicio - 1))) inicio -= 1;
    return (cp - inicio) % 10;
}

// int(v) do Python, que o gerador usa nas cargas (l.409, l.426, l.533): aceita texto com
// espaços em volta, sinal, "_" entre dígitos e dígitos de outras escritas ("16 " vira 16);
// trunca o float; None, lista e dict lançam TypeError; texto que não é número, ValueError.
const RE_INT = /^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u;
function inteiroPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'bool' || tipo === 'int') return Number(v);
    if (tipo === 'float') return Math.trunc(Number(v)) || 0;
    if (tipo === 'str') {
        const s = stripPython(v);
        if (!RE_INT.test(s)) throw erroPython('ValueError', `invalid literal for int() with base 10: ${reprPython(v)}`);
        let n = 0;
        for (const c of s.replace(/^[+-]/, '').replace(/_/g, '')) n = n * 10 + valorDigito(c);
        return s[0] === '-' ? -n : n;
    }
    throw erroPython('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${tipo}'`);
}

function somar(numeros) {
    return numeros.reduce((total, n) => total + n, 0);
}

// (enc or 0) + 1, o fim do range() da l.432: só int serve. Texto lança TypeError (caso
// f3_encontros_string) e 20.0 também, porque range() não aceita float.
function fimDoRange(enc) {
    const v = falsoPython(enc) ? 0 : enc;
    const tipo = tipoPython(v);
    if (tipo === 'int' || tipo === 'bool') return Number(v) + 1;
    if (tipo === 'float') throw erroPython('TypeError', "'float' object cannot be interpreted as an integer");
    if (tipo === 'str' || tipo === 'list') throw erroPython('TypeError', `can only concatenate ${tipo} (not "int") to ${tipo}`);
    throw erroPython('TypeError', `unsupported operand type(s) for +: '${tipo}' and 'int'`);
}

// set do Python: item pelo hash (chavePython: 1, 1.0 e True são o mesmo; lista e dict lançam
// TypeError), guardando o primeiro valor inserido, como o Python guarda.
class ConjuntoPython {
    constructor() {
        this.mapa = new Map();
    }

    add(x) {
        const k = chavePython(x);
        if (!this.mapa.has(k)) this.mapa.set(k, x);
    }

    has(x) {
        return this.mapa.has(chavePython(x));
    }

    valores() {
        return [...this.mapa.values()];
    }
}

// set(...) e {f(x) for x in ...}: avalia e insere um item de cada vez, na ordem do Python.
function conjuntoDe(lista, fn = x => x) {
    const conj = new ConjuntoPython();
    for (const x of lista) conj.add(fn(x));
    return conj;
}

// Chave de dict que não é texto vira o texto que o json.dumps do gerador escreveria
// (None -> "null", True -> "true"; test/fixtures/plano-ensino/LEIAME.md).
function chaveTexto(k) {
    const tipo = tipoPython(k);
    if (tipo === 'NoneType') return 'null';
    if (tipo === 'bool') return k ? 'true' : 'false';
    if (tipo === 'float') return reprPython(k);
    return String(k);
}

// dict do Python: guarda a chave inserida primeiro e o valor mais recente, na ordem de inserção.
class DictPython {
    constructor() {
        this.mapa = new Map();
    }

    has(k) {
        return this.mapa.has(chavePython(k));
    }

    get(k) {
        const e = this.mapa.get(chavePython(k));
        return e ? e.valor : undefined;
    }

    set(k, valor) {
        const c = chavePython(k);
        const e = this.mapa.get(c);
        if (e) e.valor = valor;
        else this.mapa.set(c, { chave: k, valor });
    }

    // setdefault(k, []): a lista guardada na chave.
    lista(k) {
        if (!this.has(k)) this.set(k, []);
        return this.get(k);
    }

    chaves() {
        return [...this.mapa.values()].map(e => e.chave);
    }

    // Objeto comum para devolver: Object.fromEntries grava até a chave "__proto__" como dado.
    objeto() {
        return Object.fromEntries([...this.mapa.values()].map(e => [chaveTexto(e.chave), e.valor]));
    }
}

// ---------------------------------------------------------------- caminho do campo (detalhes)

function caminhoV01(carga, enc, hpe) {
    // O gerador junta os três campos numa mensagem. Aponta para o que não é inteiro; com os três
    // inteiros, para horas_por_encontro quando a carga não se divide por ela (V18) e, senão, para
    // encontros, que a espec 5.2 manda calcular (carga / horas por encontro).
    if (!ehIntPython(carga)) return 'identificacao.carga_horaria';
    if (!ehIntPython(enc)) return 'identificacao.encontros';
    if (!ehIntPython(hpe)) return 'identificacao.horas_por_encontro';
    if (Number(hpe) === 0 || Number(carga) % Number(hpe) !== 0) return 'identificacao.horas_por_encontro';
    return 'identificacao.encontros';
}

// ---------------------------------------------------------------- conferência

/**
 * validar() do gerador (l.385). Devolve
 * {
 *   erros: string[], avisos: string[]           textos literais do gerador, na mesma ordem;
 *   tabela: [{ item, resultado, situacao }]     as 15 linhas (Conforme, Não conforme, Pendente);
 *   cobertura: {
 *     usoCap, usoK: { id: [[sa, n], ...] }       encontros que citam cada capacidade/conhecimento;
 *     coberturaK: { folha: [modo, usos, via] }   modo 'direta' | 'heranca' | 'nenhuma';
 *     pendentes: string[]                        caminhos dos campos a preencher (V14);
 *   },
 *   detalhes: [{ regra, tipo, mensagem, caminho, caminhos? }]   cada erro e aviso na ordem em
 *     que o gerador os acrescenta, com a regra da seção 6 e o campo ("sas[0].aulas[2].sequencia",
 *     no formato de contarPendentes); caminhos lista todos os campos dos avisos V14 e V26;
 *   notaFinal: string                           a nota que o gerador põe embaixo da tabela.
 * }
 * logoExiste(caminho) faz o papel do os.path.isfile (padrão: não existe). Os pares [sa, n] e
 * [modo, usos, via] são as tuplas do gerador, como o esperado/ grava.
 */
export function conferirComoGerador(plano, { logoExiste = () => false } = {}) {
    const erros = [];
    const avisos = [];
    const tabela = [];
    const detalhes = [];
    const fmt = formatarPython;
    const registrar = (lista, tipo) => (regra, caminho, mensagem, extra = {}) => {
        lista.push(mensagem);
        detalhes.push({ regra, tipo, mensagem, caminho, ...extra });
    };
    const erro = registrar(erros, 'erro');
    const aviso = registrar(avisos, 'aviso');
    const linha = (item, resultado, ok, pend = false) => {
        tabela.push({ item, resultado, situacao: pend ? 'Pendente' : (ok ? 'Conforme' : 'Não conforme') });
    };

    const ide = obter(plano, 'identificacao', {});
    const carga = obter(ide, 'carga_horaria');
    const enc = obter(ide, 'encontros');
    const hpe = obter(ide, 'horas_por_encontro');
    const sas = obter(plano, 'sas', []);
    const arv = new ArvoreK(obter(plano, 'conhecimentos', []));
    const cbIds = iteravelPython(obter(plano, 'capacidades_basicas', [])).map(c => indexar(c, 'id'));
    const csIds = iteravelPython(obter(plano, 'capacidades_socioemocionais', [])).map(c => indexar(c, 'id'));
    const todasCap = conjuntoDe([...conjuntoDe(cbIds).valores(), ...conjuntoDe(csIds).valores()]);

    // V01 (l.401): isinstance(..., int), então 80.0 (NumeroDecimal) e "80" falham e saem na
    // mensagem como o Python escreve ("80.0"). A espec diz que 80.0 "quebra" o gerador: aqui,
    // como lá, só dá erro grave (a exceção é com encontros 20.0, no range() da V03).
    const ok1 = ehIntPython(carga) && ehIntPython(enc) && ehIntPython(hpe) && Number(enc) * Number(hpe) === Number(carga);
    if (!ok1) {
        erro('V01', caminhoV01(carga, enc, hpe),
            fmt('Encontros x horas por encontro (%s x %s) diferente da carga da UC (%s).', enc, hpe, carga));
    }
    linha('Carga horária', fmt('%s horas', carga), ok1);
    linha('Encontros', fmt('%s encontros de %s horas', enc, hpe), ok1);

    // V02 (l.409): soma com int() de cada carga, comparada com == do Python ("80" != 80).
    const itensSas = iteravelPython(sas);
    const soma = somar(itensSas.map(s => inteiroPython(obter(s, 'carga', 0))));
    let ok2 = igualPython(soma, carga);
    if (!ok2) erro('V02', 'sas', fmt('Soma das cargas das SAs (%d h) diferente da carga da UC (%s h).', soma, carga));
    const numSas = obter(ide, 'num_sas');
    if (!(tipoPython(numSas) === 'NoneType' || igualPython(numSas, itensSas.length))) {
        erro('V02', 'identificacao.num_sas',
            fmt('identificacao.num_sas (%s) diferente do número de SAs (%d).', numSas, itensSas.length));
        ok2 = false;
    }
    linha('Situações de Aprendizagem', fmt('%d SAs - soma %d h', itensSas.length, soma), ok2);

    // V03 (l.418). Divergência da espec: os erros por SA e por aula não mudam a linha
    // "Sequência dos encontros" (só a ordem lida conta) e a lista "encontros" da SA é comparada
    // já ordenada. Com horas_por_encontro diferente sai um erro por aula (caso z3_hpe3).
    const ns = [];
    itensSas.forEach((s, i) => {
        const aulas = iteravelPython(obter(s, 'aulas', []));
        const aulasN = aulas.map(a => obter(a, 'n'));
        ns.push(...aulasN);
        if (!igualPython(ordenarPython(aulasN), ordenarPython(obter(s, 'encontros', [])))) {
            erro('V03', `sas[${i}].encontros`, fmt("%s: lista 'encontros' %s difere dos números das aulas %s.",
                obter(s, 'id'), obter(s, 'encontros'), aulasN));
        }
        const chAulas = somar(aulas.map(a => inteiroPython(obter(a, 'carga', 0))));
        if (!igualPython(chAulas, obter(s, 'carga'))) {
            erro('V03', `sas[${i}].carga`, fmt('%s: soma das cargas das aulas (%d h) diferente da carga da SA (%s h).',
                obter(s, 'id'), chAulas, obter(s, 'carga')));
        }
        aulas.forEach((a, j) => {
            if (!falsoPython(hpe) && !igualPython(obter(a, 'carga'), hpe)) {
                erro('V03', `sas[${i}].aulas[${j}].carga`, fmt('Encontro %s: carga %s h diferente de %s h por encontro.',
                    obter(a, 'n'), obter(a, 'carga'), hpe));
            }
        });
    });
    const fim = fimDoRange(enc);
    const esperado = [];
    for (let n = 1; n < fim; n += 1) esperado.push(n);
    const ok3 = igualPython(ns, esperado);
    if (!ok3) {
        const dup = ordenarPython(conjuntoDe(ns.filter(n => ns.filter(x => igualPython(x, n)).length > 1)).valores());
        const vistos = conjuntoDe(ns);
        const falt = ordenarPython(esperado.filter(n => !vistos.has(n)));
        erro('V03', 'sas', fmt('Encontros não contínuos de 1 a %s (repetidos: %s; faltando: %s; ordem lida: %s).',
            enc, dup.length ? dup : '-', falt.length ? falt : '-', ns));
    }
    linha('Sequência dos encontros', ok3 ? fmt('1 a %s, contínuos entre as SAs', enc) : 'Sequência irregular', ok3);

    // V04 (l.439): IDs citados na SA existem. Divergência: nenhuma linha da tabela muda (s_CB07);
    // um CT01 no lugar de CB01 no arquivo inteiro passa (e_CT01): o gerador não olha o prefixo.
    itensSas.forEach((s, i) => {
        iteravelPython(obter(s, 'capacidades', [])).forEach((c, j) => {
            if (!todasCap.has(c)) erro('V04', `sas[${i}].capacidades[${j}]`, fmt('%s cita capacidade inexistente: %s.', obter(s, 'id'), c));
        });
        iteravelPython(obter(s, 'conhecimentos', [])).forEach((k, j) => {
            if (!arv.tem(k)) erro('V04', `sas[${i}].conhecimentos[${j}]`, fmt('%s cita conhecimento inexistente: %s.', obter(s, 'id'), k));
        });
    });

    // V05 (l.449): cobertura das capacidades pelas aulas.
    const usoCap = new DictPython();
    const usoK = new DictPython();
    itensSas.forEach(s => {
        iteravelPython(obter(s, 'aulas', [])).forEach(a => {
            for (const c of iteravelPython(obter(a, 'capacidades', []))) usoCap.lista(c).push([indexar(s, 'id'), obter(a, 'n')]);
            for (const k of iteravelPython(obter(a, 'conhecimentos', []))) usoK.lista(k).push([indexar(s, 'id'), obter(a, 'n')]);
        });
    });
    const faltamCb = cbIds.filter(c => !usoCap.has(c));
    const faltamCs = csIds.filter(c => !usoCap.has(c));
    if (faltamCb.length) erro('V05', 'capacidades_basicas', fmt('Capacidades básicas sem encontro: %s.', juntarPython(', ', faltamCb)));
    if (faltamCs.length) erro('V05', 'capacidades_socioemocionais', fmt('Capacidades socioemocionais sem encontro: %s.', juntarPython(', ', faltamCs)));
    linha('Capacidades básicas', faltamCb.length ? `Faltam: ${juntarPython(', ', faltamCb)}` : fmt('%s cobertas', faixaIds(cbIds)), !faltamCb.length);
    linha('Capacidades socioemocionais', faltamCs.length ? `Faltam: ${juntarPython(', ', faltamCs)}` : fmt('%s cobertas', faixaIds(csIds)), !faltamCs.length);

    // V06 (l.464): cada folha coberta direto, pelo primeiro ancestral citado (aviso) ou por nada.
    const folhas = arv.folhas();
    const coberturaK = new DictPython();
    const faltamK = [];
    const heranca = [];
    for (const f of folhas) {
        if (usoK.has(f)) {
            coberturaK.set(f, ['direta', usoK.get(f), f]);
            continue;
        }
        const via = arv.ancestrais(f).find(x => usoK.has(x)) ?? null;
        if (!falsoPython(via)) {
            coberturaK.set(f, ['heranca', usoK.get(via), via]);
            heranca.push(f);
        } else {
            coberturaK.set(f, ['nenhuma', [], null]);
            faltamK.push(f);
        }
    }
    if (faltamK.length) erro('V06', 'conhecimentos', fmt('Conhecimentos (folhas) sem encontro: %s.', juntarPython(', ', faltamK)));
    if (heranca.length) aviso('V06', 'conhecimentos', fmt('Folhas cobertas só pelo item-pai (cobertura implícita): %s.', juntarPython(', ', heranca)));
    linha('Conhecimentos', faltamK.length ? `Faltam: ${juntarPython(', ', faltamK)}`
        : fmt('%s - %d de %d itens-folha cobertos', faixaIds(arv.raizes()), folhas.length - faltamK.length, folhas.length), !faltamK.length);

    // V07 a V10 (l.487), num laço só por SA, como no gerador.
    let subOk = true;
    let tempoOk = true;
    let refOk = true;
    itensSas.forEach((s, i) => {
        const sid = obter(s, 'id');
        const capsSa = conjuntoDe(iteravelPython(obter(s, 'capacidades', [])));
        const ksSa = conjuntoDe(iteravelPython(obter(s, 'conhecimentos', [])));
        const resIds = conjuntoDe(iteravelPython(obter(s, 'resultados_esperados', [])), r => indexar(r, 'id'));
        const critIds = conjuntoDe(iteravelPython(obter(s, 'criterios', [])), c => indexar(c, 'id'));
        const instIds = conjuntoDe(iteravelPython(obter(s, 'instrumentos', [])), x => indexar(x, 'id'));

        // V09 (l.496): o tipo tem de ser exatamente "critico" ou "desejavel" ("crítico" falha).
        iteravelPython(obter(s, 'criterios', [])).forEach((c, j) => {
            const base = `sas[${i}].criterios[${j}]`;
            if (!resIds.has(obter(c, 'resultado'))) {
                erro('V09', `${base}.resultado`, fmt('%s: critério %s cita resultado inexistente (%s).', sid, obter(c, 'id'), obter(c, 'resultado')));
                refOk = false;
            }
            if (!capsSa.has(obter(c, 'capacidade'))) {
                erro('V09', `${base}.capacidade`, fmt('%s: critério %s cita capacidade fora da SA (%s).', sid, obter(c, 'id'), obter(c, 'capacidade')));
                refOk = false;
            }
            if (!['critico', 'desejavel'].some(t => igualPython(obter(c, 'tipo'), t))) {
                erro('V09', `${base}.tipo`, fmt('%s: critério %s com tipo inválido (%s).', sid, obter(c, 'id'), obter(c, 'tipo')));
                refOk = false;
            }
        });

        iteravelPython(obter(s, 'aulas', [])).forEach((a, j) => {
            const n = obter(a, 'n');
            const base = `sas[${i}].aulas[${j}]`;
            // V07 (l.507). Um K que não existe dá dois erros: "fora da SA" e "inexistentes".
            const fora = iteravelPython(obter(a, 'capacidades', [])).filter(c => !capsSa.has(c));
            if (fora.length) {
                erro('V07', `${base}.capacidades`, fmt('Encontro %s: capacidades fora da %s: %s.', n, sid, juntarPython(', ', fora)));
                subOk = false;
            }
            const ksAula = iteravelPython(obter(a, 'conhecimentos', []));
            const foraK = ksAula.filter(k => !(ksSa.has(k) || arv.ancestrais(k).some(x => ksSa.has(x))));
            if (foraK.length) {
                erro('V07', `${base}.conhecimentos`, fmt('Encontro %s: conhecimentos fora da %s: %s.', n, sid, juntarPython(', ', foraK)));
                subOk = false;
            }
            const inexist = ksAula.filter(k => !arv.tem(k));
            if (inexist.length) {
                erro('V07', `${base}.conhecimentos`, fmt('Encontro %s: conhecimentos inexistentes: %s.', n, juntarPython(', ', inexist)));
                subOk = false;
            }

            // V08 (l.521). Divergência da espec: o gerador só soma as durações. Lacuna,
            // sobreposição ou 1º bloco fora de 0h00 dão o mesmo aviso; uma lacuna compensada no
            // fim (último bloco depois da carga, caso c2b) passa como Conforme. O alvo usa a
            // carga da aula, não horas_por_encontro (z3_hpe3: "Cada encontro soma 3h00" Conforme
            // com blocos de 4h00).
            const blocos = iteravelPython(obter(a, 'sequencia', []));
            let total = 0;
            let cursor = 0;
            let problema = null;
            let blocoRuim = -1;
            for (let k = 0; k < blocos.length; k += 1) {
                const t = parseTempo(obter(blocos[k], 'tempo'));
                if (!t || t[1] <= t[0]) {
                    problema = fmt("bloco de tempo ilegível '%s'", obter(blocos[k], 'tempo'));
                    blocoRuim = k;
                    break;
                }
                if (t[0] !== cursor) {
                    aviso('V08', `${base}.sequencia[${k}].tempo`,
                        fmt("Encontro %s: bloco '%s' não começa onde o anterior terminou.", n, obter(blocos[k], 'tempo')));
                }
                total += t[1] - t[0];
                cursor = t[1];
            }
            const alvo = inteiroPython(obter(a, 'carga', falsoPython(hpe) ? 0 : hpe)) * 60;
            if (problema || total !== alvo) {
                erro('V08', problema ? `${base}.sequencia[${blocoRuim}].tempo` : `${base}.sequencia`,
                    fmt('Encontro %s: blocos de tempo somam %s (esperado %dh00)%s.', n,
                        fmt('%dh%02d', Math.floor(total / 60), total % 60), Math.floor(alvo / 60), problema ? `; ${problema}` : ''));
                tempoOk = false;
            }

            // V10 (l.538).
            iteravelPython(obter(a, 'criterios', [])).forEach((cid, k) => {
                if (!critIds.has(cid)) {
                    erro('V10', `${base}.criterios[${k}]`, fmt('Encontro %s: critério %s não existe na %s.', n, cid, sid));
                    refOk = false;
                }
            });
            iteravelPython(obter(a, 'instrumentos', [])).forEach((iid, k) => {
                if (!instIds.has(iid)) {
                    erro('V10', `${base}.instrumentos[${k}]`, fmt('Encontro %s: instrumento %s não existe na %s.', n, iid, sid));
                    refOk = false;
                }
            });
        });
    });
    linha('Aderência encontro x SA', subOk ? 'Capacidades e conhecimentos de cada encontro contidos na SA' : 'Há itens fora da SA', subOk);
    linha('Blocos de tempo', tempoOk ? fmt('Cada encontro soma %sh00', hpe) : 'Há encontros com soma diferente', tempoOk);
    linha('Critérios e instrumentos', refOk ? 'IDs citados nos encontros existem' : 'Há IDs inexistentes', refOk);

    // V11 (l.550). Divergência da espec: só carga e encontros; título, estratégia e
    // capacidades diferentes passam (caso u_arq_titulo_caps_divergem). Com "sa" repetida, vale
    // a última linha da arquitetura (dict do Python).
    const arq = new DictPython();
    iteravelPython(obter(plano, 'arquitetura', [])).forEach((x, idx) => arq.set(obter(x, 'sa'), { x, idx }));
    let arqOk = true;
    itensSas.forEach(s => {
        const ent = arq.get(indexar(s, 'id'));
        if (!ent || falsoPython(ent.x)) {
            erro('V11', 'arquitetura', fmt('Arquitetura sem a %s.', indexar(s, 'id')));
            arqOk = false;
            return;
        }
        if (!igualPython(obter(ent.x, 'carga'), obter(s, 'carga'))
            || !igualPython(ordenarPython(obter(ent.x, 'encontros', [])), ordenarPython(obter(s, 'encontros', [])))) {
            erro('V11', `arquitetura[${ent.idx}]`, fmt('Arquitetura e ficha da %s divergem em carga ou encontros.', indexar(s, 'id')));
            arqOk = false;
        }
    });
    let idsSas = null;
    for (const k of arq.chaves()) {
        idsSas = idsSas || conjuntoDe(itensSas, s => indexar(s, 'id'));
        if (!idsSas.has(k)) {
            erro('V11', `arquitetura[${arq.get(k).idx}]`, fmt('Arquitetura cita SA sem ficha: %s.', k));
            arqOk = false;
        }
    }
    linha('Arquitetura x fichas das SAs', arqOk ? 'Cargas e encontros coincidem' : 'Há divergências', arqOk);

    // V12 (l.567). Divergência da espec ("presentes e não vazios"): o teste é "not valor", então
    // só espaços e "A preencher" passam (g2, g); quem recusa é o esquema (V16).
    const marca = marcaEfetiva(obter(plano, 'meta'));
    const faltM = MARCA_OBRIGATORIAS.filter(k => falsoPython(marca[k] ?? null));
    if (faltM.length) erro('V12', `meta.marca.${faltM[0]}`, fmt('meta.marca sem campo obrigatório: %s.', faltM.join(', ')));
    linha('Marca do cliente', faltM.length ? `Faltam: ${faltM.join(', ')}` : 'Nome e referência estrutural informados', !faltM.length);

    // V13 (l.574): sai também como aviso. O gerador só confere se o arquivo existe; um arquivo
    // que não é imagem passa como Conforme e derruba o Word depois (caso o2, código 2).
    const logo = marca.logo_path ?? null;
    const tipoLogo = tipoPython(logo);
    if (!falsoPython(logo) && tipoLogo !== 'str' && tipoLogo !== 'int' && tipoLogo !== 'bool') {
        // os.path.isfile lança com lista, dict ou float; com inteiro, o Python o lê como
        // descritor de arquivo aberto (resposta que depende do processo): fica com logoExiste.
        throw erroPython('TypeError', `stat: path should be string, bytes, os.PathLike or integer, not ${tipoLogo}`);
    }
    if (falsoPython(logo)) {
        aviso('V13', 'meta.marca.logo_path', AVISO_SEM_LOGO);
        linha('Logotipo do cliente', 'Não informado: marcador no cabeçalho', false, true);
    } else if (!logoExiste(logo)) {
        aviso('V13', 'meta.marca.logo_path', fmt('logo_path não encontrado (%s); o cabeçalho sai com o marcador.', logo));
        linha('Logotipo do cliente', 'Arquivo não encontrado: marcador no cabeçalho', false, true);
    } else {
        linha('Logotipo do cliente', 'Arquivo informado', true);
    }

    // Asterisco solto (l.585): o gerador avisa; na espec é a V26.
    const soltos = asteriscosSoltos(plano);
    if (soltos.length) aviso('V26', soltos[0], fmt(AVISO_ASTERISCO, soltos.join(', ')), { caminhos: [...soltos] });

    // V14 (l.589): a contagem sai também como aviso.
    const pend = contarPendentes(plano);
    if (pend.length) aviso('V14', pend[0], fmt("%d campo(s) 'A preencher' ou vazios (destacados em amarelo no Word).", pend.length), { caminhos: [...pend] });
    linha('Campos a preencher', pend.length ? fmt('%d campo(s) destacado(s) no documento', pend.length) : 'Nenhum', !pend.length, pend.length > 0);

    // V15 (l.593). Divergência: "aprovacao": [] sai "Registrada", Conforme (caso y).
    const aprPend = iteravelPython(obter(plano, 'aprovacao', [])).filter(a => pendente(obter(a, 'decisao')));
    linha('Aprovação', aprPend.length ? `Aguardando: ${juntarPython('; ', aprPend.map(a => obter(a, 'papel', '')))}` : 'Registrada',
        !aprPend.length, aprPend.length > 0);

    // Nota embaixo da tabela de validação no Word (gerar(), l.1487; espec, Apêndice A).
    const notaFinal = erros.length
        ? fmt('Resultado da validação técnica: %d erro(s) grave(s) encontrado(s) na conferência técnica do plano; '
            + 'o plano não deve seguir para aprovação antes da correção.', erros.length)
        : fmt('Resultado da validação técnica: cargas, sequência de encontros, cobertura de capacidades e '
            + 'conhecimentos e referências internas verificados na conferência técnica do plano%s.',
        pend.length ? '; há campos a preencher destacados no documento' : '');

    return {
        erros,
        avisos,
        tabela,
        cobertura: { usoCap: usoCap.objeto(), usoK: usoK.objeto(), coberturaK: coberturaK.objeto(), pendentes: pend },
        detalhes,
        notaFinal,
    };
}

/**
 * Código de saída que o main() do gerador daria por causa da conferência (l.1669): 1 com
 * erro grave, 0 sem. Recebe também a exceção que conferirComoGerador lançou: o Python sai com
 * Traceback e código 1, sem Word. O código 2 (JSON ilegível, com BOM, ou falha ao montar o
 * Word: caractere de controle, fonte com "&", logo que não é imagem) não vem da conferência.
 */
export function codigoSaida(resultado) {
    if (resultado instanceof Error) return 1;
    return resultado.erros.length ? 1 : 0;
}
