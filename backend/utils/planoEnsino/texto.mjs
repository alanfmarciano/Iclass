// Motor do Plano de Ensino: utilitários de texto do gerador do Word (gerar_plano_ensino.py)
// portados para JS, mais o que a tela precisa para limpar texto e montar a ênfase.
// Funções puras, sem dependência de fora: rodam no servidor (CommonJS carrega com
// await import()) e na tela (Vite). O gerador é a referência: quando a saída daqui
// difere da dele, quem está errado é o JS (test/fixtures/plano-ensino/esperado/).
//
// Nome no gerador (linha) -> nome aqui
//   TEXTO_PENDENTE (l.63)            -> TEXTO_PENDENTE
//   MARCA_PADRAO (l.69)              -> MARCA_PADRAO
//   MARCA_OBRIGATORIAS (l.87)        -> MARCA_OBRIGATORIAS
//   marca_efetiva (l.90)             -> marcaEfetiva
//   pendente (l.103)                 -> pendente
//   _RE_ENFASE, _RE_ITALICO (l.116)  -> RE_ENFASE, RE_ITALICO (internos)
//   partes_enfase (l.122)            -> partesEnfase
//   asteriscos_soltos (l.146)        -> asteriscosSoltos
//   txt (l.164)                      -> txt
//   itens (l.173)                    -> itens
//   faixa_ids (l.182)                -> faixaIds
//   lista_num (l.191)                -> listaNum
//   intervalo (l.195)                -> intervalo
//   nn (l.204)                       -> nn
//   ArvoreK (l.212)                  -> arvoreK.mjs
//   iniciais_maiusculas (l.330)      -> iniciaisMaiusculas
//   parse_tempo (l.359)              -> parseTempo
//   contar_pendentes (l.369)         -> contarPendentes
//
// Comportamento do Python que muda as mensagens do gerador (seção "Python" abaixo):
//   repr()/str()          -> reprPython, strPython ('[1, 2]', 'None', 'True', '80.0')
//   "%s %d" % (...)       -> formatarPython
//   sorted(), <, ==       -> ordenarPython, compararPython, igualPython
//   bool(), str.strip()   -> falsoPython, stripPython;  sep.join() -> juntarPython
//   float 80.0 do arquivo -> NumeroDecimal;  exceções -> erroPython(classe, mensagem)
//
// Diferenças conhecidas que não dá para copiar: o JSON.parse não separa 80.0 de 80 (use
// NumeroDecimal); objeto JS põe as chaves que parecem número inteiro antes das outras (o
// dict do Python guarda a ordem do arquivo); maiúsculas e minúsculas seguem o Unicode do
// navegador ou do Node, que só difere do Python 3.13 (Unicode 15.1) em letras criadas depois.

// ---------------------------------------------------------------- Python
// O gerador monta mensagens com str(), repr() e "%s" % (...), ordena com sorted() e testa
// valor com "if x:". Esta seção imita o Python nesses pontos para as mensagens saírem iguais.

// Espaços do \s e do str.strip() do Python 3 (str.isspace). Diferente do \s do JS: inclui
// \x1c a \x1f e \x85, não inclui \ufeff. Para usar dentro de [...] numa RegExp.
export const ESPACOS_PYTHON = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const RE_STRIP = new RegExp(`^[${ESPACOS_PYTHON}]+|[${ESPACOS_PYTHON}]+$`, 'g');

// float do Python com valor inteiro (80.0 no arquivo). O JSON.parse devolve 80; quem leu o
// texto do arquivo e sabe que era 80.0 embrulha o número para a mensagem sair "80.0".
export class NumeroDecimal {
    constructor(valor) {
        this.valor = Number(valor);
    }

    valueOf() {
        return this.valor;
    }
}

// Exceção com o nome da classe do Python ("TypeError", "KeyError"...). TypeError usa a
// classe nativa do JS; as outras, Error com name trocado.
export function erroPython(classe, mensagem = '') {
    if (classe === 'TypeError') return new TypeError(mensagem);
    const erro = new Error(mensagem);
    erro.name = classe;
    return erro;
}

// Tipo do valor como o Python o veria depois do json.load: NoneType, bool, int, float,
// str, list ou dict. Número sem parte decimal é int, salvo NumeroDecimal.
export function tipoPython(v) {
    if (v === null || v === undefined) return 'NoneType';
    if (typeof v === 'boolean') return 'bool';
    if (v instanceof NumeroDecimal) return 'float';
    if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
    if (typeof v === 'string') return 'str';
    if (Array.isArray(v)) return 'list';
    return 'dict';
}

// isinstance(v, int): verdadeiro também para True e False (bool é subclasse de int).
export function ehIntPython(v) {
    const tipo = tipoPython(v);
    return tipo === 'int' || tipo === 'bool';
}

// "not v" do Python: None, False, 0, 0.0, "", [] e {} são falsos.
export function falsoPython(v) {
    switch (tipoPython(v)) {
        case 'NoneType': return true;
        case 'bool': case 'int': case 'float': return Number(v) === 0;
        case 'str': case 'list': return v.length === 0;
        default: return Object.keys(v).length === 0;
    }
}

// str.strip() sem argumento.
export function stripPython(s) {
    return s.replace(RE_STRIP, '');
}

// O que "for x in v" percorre: lista, caracteres do texto (por ponto de código) ou chaves
// do dict. Número, bool e None lançam TypeError.
export function iteravelPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'list') return v;
    if (tipo === 'str') return Array.from(v);
    if (tipo === 'dict') return Object.keys(v);
    throw erroPython('TypeError', `'${tipo}' object is not iterable`);
}

// sep.join(itens): todo item precisa ser texto.
export function juntarPython(sep, itens) {
    if (typeof sep !== 'string') throw erroPython('AttributeError', `'${tipoPython(sep)}' object has no attribute 'join'`);
    const lista = iteravelPython(itens);
    lista.forEach((x, i) => {
        if (typeof x !== 'string') throw erroPython('TypeError', `sequence item ${i}: expected str instance, ${tipoPython(x)} found`);
    });
    return lista.join(sep);
}

// Chave de dict ou item de set: True vale 1 e 1.0 vale 1 (mesmo hash); lista e dict não
// podem ser chave (TypeError, como "unhashable type").
export function chavePython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'list' || tipo === 'dict') throw erroPython('TypeError', `unhashable type: '${tipo}'`);
    if (tipo === 'NoneType') return null;
    if (tipo === 'bool' || tipo === 'float') return Number(v);
    return v;
}

const ehNumero = tipo => tipo === 'bool' || tipo === 'int' || tipo === 'float';

// a == b do Python: 1 == 1.0 == True; listas e dicts comparados item a item; tipos
// diferentes são só diferentes (não lança).
export function igualPython(a, b) {
    const ta = tipoPython(a);
    const tb = tipoPython(b);
    if (ehNumero(ta) && ehNumero(tb)) return Number(a) === Number(b);
    if (ta !== tb) return false;
    if (ta === 'NoneType') return true;
    if (ta === 'str') return a === b;
    if (ta === 'list') return a.length === b.length && a.every((x, i) => igualPython(x, b[i]));
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length
        && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && igualPython(a[k], b[k]));
}

// Peso de uma unidade UTF-16 para comparar texto por ponto de código, como o Python: as
// metades de par substituto (letras fora do BMP) ficam acima de U+E000..U+FFFF.
function pesoUnidade(u) {
    if (u >= 0xe000) return u - 0x800;
    if (u >= 0xd800) return u + 0x2000;
    return u;
}

// a < b do Python, como comparador (negativo, 0, positivo). Número com número, texto com
// texto (ponto de código, não a ordem do sort() do JS) e lista com lista (item a item).
// None, dict e tipos misturados lançam TypeError, como no sorted() do gerador.
export function compararPython(a, b) {
    const ta = tipoPython(a);
    const tb = tipoPython(b);
    if (ehNumero(ta) && ehNumero(tb)) {
        const x = Number(a);
        const y = Number(b);
        return x < y ? -1 : (x > y ? 1 : 0);
    }
    if (ta === 'str' && tb === 'str') {
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i += 1) {
            const x = a.charCodeAt(i);
            const y = b.charCodeAt(i);
            if (x !== y) return pesoUnidade(x) - pesoUnidade(y);
        }
        return a.length - b.length;
    }
    if (ta === 'list' && tb === 'list') {
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i += 1) {
            if (!igualPython(a[i], b[i])) return compararPython(a[i], b[i]);
        }
        return a.length - b.length;
    }
    throw erroPython('TypeError', `'<' not supported between instances of '${ta}' and '${tb}'`);
}

// sorted(v) ou sorted(v, key=chave): cópia ordenada e estável. Ordena número como número
// (o sort() do JS sem comparador ordenaria [10, 9] como texto).
export function ordenarPython(v, chave = null) {
    const lista = [...iteravelPython(v)];
    if (!chave) return lista.sort(compararPython);
    return lista.map(x => [chave(x), x]).sort((p, q) => compararPython(p[0], q[0])).map(p => p[1]);
}

function reprInteiro(n) {
    return Math.abs(n) < 1e21 ? String(n) : BigInt(n).toString();
}

// repr(float): menor número de dígitos que volta ao mesmo valor (como o JS), mas com a
// notação do Python: expoente fora de 1e-4 <= |x| < 1e16, "e-05", e ".0" no inteiro.
function reprDecimal(x) {
    if (Number.isNaN(x)) return 'nan';
    if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
    if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
    const sinal = x < 0 ? '-' : '';
    const [mantissa, exp] = Math.abs(x).toExponential().split('e');
    const digitos = mantissa.replace('.', '');
    const e = Number(exp);
    const ponto = e + 1;
    if (ponto <= -4 || ponto > 16) {
        const m = digitos.length > 1 ? `${digitos[0]}.${digitos.slice(1)}` : digitos;
        return `${sinal}${m}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
    }
    if (ponto <= 0) return `${sinal}0.${'0'.repeat(-ponto)}${digitos}`;
    if (ponto >= digitos.length) return `${sinal}${digitos}${'0'.repeat(ponto - digitos.length)}.0`;
    return `${sinal}${digitos.slice(0, ponto)}.${digitos.slice(ponto)}`;
}

const RE_NAO_IMPRIMIVEL = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;
const ESCAPES_REPR = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' };

function hexa(cp, digitos) {
    return cp.toString(16).padStart(digitos, '0');
}

// repr(str): aspas simples, ou duplas quando o texto tem ' e não tem "; caractere que o
// Python não imprime vira \xhh, \uhhhh ou \Uhhhhhhhh.
function reprTexto(s) {
    const aspas = s.includes("'") && !s.includes('"') ? '"' : "'";
    let out = aspas;
    for (const c of s) {
        const cp = c.codePointAt(0);
        if (c === aspas) out += `\\${c}`;
        else if (ESCAPES_REPR[c]) out += ESCAPES_REPR[c];
        else if (cp < 0x20 || cp === 0x7f) out += `\\x${hexa(cp, 2)}`;
        else if (cp < 0x7f || !RE_NAO_IMPRIMIVEL.test(c)) out += c;
        else if (cp <= 0xff) out += `\\x${hexa(cp, 2)}`;
        else if (cp <= 0xffff) out += `\\u${hexa(cp, 4)}`;
        else out += `\\U${hexa(cp, 8)}`;
    }
    return out + aspas;
}

// repr(v): [1, 2], ['a'], {'a': 1}, None, True, 80 e 80.0. Com { decimal: true }, todo
// número sai como float (80.0), para o campo que o arquivo trazia escrito com ponto.
export function reprPython(v, opcoes = {}) {
    const decimal = Boolean(opcoes.decimal);
    switch (tipoPython(v)) {
        case 'NoneType': return 'None';
        case 'bool': return v ? 'True' : 'False';
        case 'int': return decimal ? reprDecimal(v) : reprInteiro(v);
        case 'float': return reprDecimal(Number(v));
        case 'str': return reprTexto(v);
        case 'list': return `[${v.map(x => reprPython(x, opcoes)).join(', ')}]`;
        default: return `{${Object.keys(v).map(k => `${reprTexto(k)}: ${reprPython(v[k], opcoes)}`).join(', ')}}`;
    }
}

// str(v): o texto como está; o resto como repr (str de lista também mostra 'a' com aspas).
export function strPython(v, opcoes = {}) {
    return typeof v === 'string' ? v : reprPython(v, opcoes);
}

function inteiroDoD(v) {
    const tipo = tipoPython(v);
    if (tipo === 'bool' || tipo === 'int') return Number(v);
    if (tipo === 'float') {
        const x = Number(v);
        if (Number.isNaN(x)) throw erroPython('ValueError', 'cannot convert float NaN to integer');
        if (!Number.isFinite(x)) throw erroPython('OverflowError', 'cannot convert float infinity to integer');
        return Math.trunc(x) || 0;
    }
    throw erroPython('TypeError', `%d format: a real number is required, not ${tipo}`);
}

function preencher(texto, largura, esquerda, zeros) {
    const n = Array.from(texto).length;
    if (!largura || n >= largura) return texto;
    const falta = largura - n;
    if (esquerda) return texto + ' '.repeat(falta);
    if (zeros) {
        const sinal = /^[-+ ]/.test(texto) ? texto[0] : '';
        return sinal + '0'.repeat(falta) + texto.slice(sinal.length);
    }
    return ' '.repeat(falta) + texto;
}

// "fmt" % (args...) do Python, com %s, %r, %d, %i e %%, largura, precisão de texto e as
// marcas - + espaço e 0 ("%dh%02d" -> "3h05"). Argumento a mais ou a menos lança TypeError.
export function formatarPython(fmt, ...args) {
    let i = 0;
    const out = fmt.replace(/%([-+ #0]*)(\d*)(?:\.(\d+))?([\s\S]?)/g, (todo, marcas, largura, precisao, tipo) => {
        if (tipo === '%') return '%';
        if (!'srdi'.includes(tipo) || !tipo) throw erroPython('ValueError', `unsupported format character '${tipo}'`);
        if (i >= args.length) throw erroPython('TypeError', 'not enough arguments for format string');
        const v = args[i];
        i += 1;
        let texto;
        if (tipo === 's' || tipo === 'r') {
            texto = tipo === 's' ? strPython(v) : reprPython(v);
            if (precisao !== undefined) texto = Array.from(texto).slice(0, Number(precisao)).join('');
            return preencher(texto, Number(largura), marcas.includes('-'), false);
        }
        const n = inteiroDoD(v);
        texto = reprInteiro(n);
        if (n >= 0 && marcas.includes('+')) texto = `+${texto}`;
        else if (n >= 0 && marcas.includes(' ')) texto = ` ${texto}`;
        return preencher(texto, Number(largura), marcas.includes('-'), marcas.includes('0'));
    });
    if (i < args.length) throw erroPython('TypeError', 'not all arguments converted during string formatting');
    return out;
}
// l.63: valor que marca campo pendente no Word (fundo amarelo).
export const TEXTO_PENDENTE = 'A preencher';

// l.69-87: marca padrão; nome_empresa e referencia_estrutural não têm padrão (espec 5.1).
export const MARCA_PADRAO = Object.freeze({
    nome_empresa: null,
    referencia_estrutural: null,
    logo_path: null,
    cor_primaria: '#000000',
    cor_secundaria: '#F2F2F2',
    fonte: 'Arial',
    cor_texto_sobre_primaria: '#FFFFFF',
    cor_texto: '#000000',
    cor_borda: '#777777',
    cor_zebra: '#FAFAFA',
    cor_linha_cabecalho: '#000000',
    cor_linha_rodape: '#A0A0A0',
    fonte_progressao: 'Arial Unicode MS',
    descricao_logo: 'Logotipo do cliente',
});
export const MARCA_OBRIGATORIAS = Object.freeze(['nome_empresa', 'referencia_estrutural']);

// Caractere que substitui o asterisco digitado como texto (espec 5.0, "Ênfase"): o gerador
// não tem escape, e o ∗ (U+2217) tem a mesma aparência no Word.
export const ASTERISCO_TEXTO = '\u2217';

const E = ESPACOS_PYTHON;

// l.90: a marca do JSON por cima da padrão. Valor null não apaga o padrão, exceto logo_path.
// `(meta or {}).get("marca") or {}`: meta ou marca vazios contam como ausentes.
export function marcaEfetiva(meta) {
    const m = { ...MARCA_PADRAO };
    const dadosMeta = falsoPython(meta) ? {} : meta;
    if (tipoPython(dadosMeta) !== 'dict') throw erroPython('AttributeError', `'${tipoPython(dadosMeta)}' object has no attribute 'get'`);
    const marca = falsoPython(dadosMeta.marca) ? {} : dadosMeta.marca;
    if (tipoPython(marca) !== 'dict') throw erroPython('AttributeError', `'${tipoPython(marca)}' object has no attribute 'items'`);
    for (const [k, v] of Object.entries(marca)) {
        if ((v !== null && v !== undefined) || k === 'logo_path') m[k] = v === undefined ? null : v;
    }
    return m;
}

// l.103: vazio, só espaços ou começando por "a preencher" (sem diferenciar maiúscula).
// O strip() do Python tem outra lista de espaços que o trim() do JS: \x1c a \x1f e \x85
// contam como espaço, \ufeff não (ESPACOS_PYTHON). Lista vazia ou só de pendentes também é.
export function pendente(v) {
    const tipo = tipoPython(v);
    if (tipo === 'NoneType') return true;
    if (tipo === 'list') return v.length === 0 || v.every(pendente);
    if (tipo === 'str') {
        const s = stripPython(v);
        return s === '' || s.toLowerCase().startsWith('a preencher');
    }
    return false;
}

// l.116-119: as mesmas expressões do gerador, com o \s do Python no lugar do \s do JS.
const RE_ENFASE = new RegExp(`(\\*\\*\\*[^*]+?\\*\\*\\*|\\*\\*(?:[^*]|\\*[^*${E}][^*]*?\\*)+?\\*\\*|\\*[^*${E}][^*]*?\\*)`);
const RE_ITALICO = new RegExp(`(\\*[^*${E}][^*]*?\\*)`);

// len() do Python conta pontos de código; o .length do JS conta unidades UTF-16.
function tamanho(s) {
    return Array.from(s).length;
}

function textoOuVazio(t, funcao) {
    const s = falsoPython(t) ? '' : t;
    if (typeof s !== 'string') throw erroPython('TypeError', `${funcao}: expected string or bytes-like object, got '${tipoPython(s)}'`);
    return s;
}

// l.122: [[trecho, negrito, italico]] como o Word mostra. Sem escape: asterisco sem par
// fica no trecho. Mantém o que o gerador faz de estranho: "***" vira "*" em itálico e
// "* a*" vira " a" em itálico (o trecho que sobra entre asteriscos cai no último if).
export function partesEnfase(t) {
    const out = [];
    for (const parte of textoOuVazio(t, 'partesEnfase').split(RE_ENFASE)) {
        if (!parte) continue;
        if (parte.startsWith('***') && parte.endsWith('***') && tamanho(parte) > 6) {
            out.push([parte.slice(3, -3), true, true]);
        } else if (parte.startsWith('**') && parte.endsWith('**') && tamanho(parte) > 4) {
            for (const sub of parte.slice(2, -2).split(RE_ITALICO)) {
                if (!sub) continue;
                if (sub.startsWith('*') && sub.endsWith('*') && tamanho(sub) > 2) out.push([sub.slice(1, -1), true, true]);
                else out.push([sub, true, false]);
            }
        } else if (parte.startsWith('*') && parte.endsWith('*') && tamanho(parte) > 2) {
            out.push([parte.slice(1, -1), false, true]);
        } else {
            out.push([parte, false, false]);
        }
    }
    return out;
}

// l.146 e l.369: percorrem o plano como o gerador (dict na ordem das chaves, lista pelo
// índice) e montam o caminho "a.b[0].c". A chave logo_path é pulada em qualquer nível.
function percorrer(obj, caminho, acc, folha) {
    const tipo = tipoPython(obj);
    if (tipo === 'dict') {
        for (const [k, v] of Object.entries(obj)) {
            if (k === 'logo_path') continue;
            percorrer(v, caminho ? `${caminho}.${k}` : k, acc, folha);
        }
    } else if (tipo === 'list') {
        obj.forEach((v, i) => percorrer(v, `${caminho}[${i}]`, acc, folha));
    } else if (tipo === 'str' && folha(obj)) {
        acc.push(caminho);
    }
    return acc;
}

// l.146: textos com asterisco que não vira ênfase (sairia visível no Word; V26). Texto
// pendente fica de fora.
export function asteriscosSoltos(obj, caminho = '', acc = []) {
    return percorrer(obj, caminho, acc, s => s.includes('*') && !pendente(s)
        && partesEnfase(s).some(([trecho]) => trecho.includes('*')));
}

// l.369: textos pendentes, na ordem do gerador (V14 conta estes caminhos).
export function contarPendentes(obj, caminho = '', acc = []) {
    return percorrer(obj, caminho, acc, s => pendente(s));
}

// l.164: texto de exibição. Lista vira "a; b" sem os itens pendentes; vazio vira "A preencher".
export function txt(v) {
    let x = v;
    if (tipoPython(x) === 'list') x = x.filter(item => !pendente(item)).map(item => strPython(item)).join('; ');
    if (x === null || x === undefined || (typeof x === 'string' && stripPython(x) === '')) return TEXTO_PENDENTE;
    return strPython(x);
}

// l.173: campo "linhas" (texto com \n) ou lista -> lista de itens. Texto só de linhas
// vazias volta inteiro ([""] para "", ["\n"] para "\n"), como no gerador.
export function itens(v) {
    if (v === null || v === undefined) return [];
    if (typeof v === 'string') {
        const linhas = v.split('\n').map(stripPython).filter(Boolean);
        return linhas.length ? linhas : [v];
    }
    return [...iteravelPython(v)];
}

// l.182: ["CB01","CB02","CB03"] -> "CB01–CB03" (meia-risca). Não ordena: usa o primeiro e
// o último como vieram. Um item só volta como está (pode ser null ou número).
export function faixaIds(ids) {
    if (falsoPython(ids)) return '-';
    const tipo = tipoPython(ids);
    if (tipo === 'dict') throw erroPython('KeyError', '0');
    if (tipo !== 'list' && tipo !== 'str') throw erroPython('TypeError', `object of type '${tipo}' has no len()`);
    const lista = tipo === 'str' ? Array.from(ids) : ids;
    if (lista.length === 1) return lista[0];
    return `${strPython(lista[0])}–${strPython(lista[lista.length - 1])}`;
}

// l.191: "1, 2, 3", cada item pelo str() do Python (None, True, [1]).
export function listaNum(ns) {
    return iteravelPython(ns).map(n => strPython(n)).join(', ');
}

// l.195: encontros como "5 a 8" quando contínuos (2 ou mais), senão a lista ordenada como
// número. Texto ou None na lista lançam TypeError, como o range() do Python.
export function intervalo(ns) {
    const lista = ordenarPython(ns);
    if (!lista.length) return '-';
    const inteiro = x => tipoPython(x) === 'int' || tipoPython(x) === 'bool';
    const ini = lista[0];
    const fim = lista[lista.length - 1];
    const tipoFim = tipoPython(fim);
    if (!inteiro(fim) && tipoFim !== 'float') throw erroPython('TypeError', `can only concatenate ${tipoFim} (not "int") to ${tipoFim}`);
    if (!inteiro(ini) || !inteiro(fim)) throw erroPython('TypeError', `'${inteiro(ini) ? tipoFim : tipoPython(ini)}' object cannot be interpreted as an integer`);
    const a = Number(ini);
    const continuo = lista.length === Math.max(0, Number(fim) - a + 1) && lista.every((x, i) => igualPython(x, a + i));
    if (continuo && lista.length > 1) return formatarPython('%d a %d', ini, fim);
    return listaNum(lista);
}

// \d do Python é qualquer dígito decimal do Unicode (Nd), e o int() converte. Os dígitos
// vêm em blocos de 10 seguidos (0 a 9), então o valor é a distância até o início do bloco.
const RE_DIGITO = /^\p{Nd}$/u;
function valorDigitos(s) {
    let total = 0;
    for (const c of s) {
        const cp = c.codePointAt(0);
        let v = cp - 48;
        if (v < 0 || v > 9) {
            let inicio = cp;
            while (RE_DIGITO.test(String.fromCodePoint(inicio - 1))) inicio -= 1;
            v = (cp - inicio) % 10;
        }
        total = total * 10 + v;
    }
    return total;
}

// l.204: número da SA com 2 dígitos ("SA1" -> "01"). Sem número no fim, volta o valor.
// O $ do Python também casa antes de um \n final.
const RE_NN = /(\p{Nd}+)(?=\n?$)/u;
export function nn(saId) {
    const m = RE_NN.exec(textoOuVazio(saId, 'nn'));
    if (!m) return saId;
    const n = tamanho(m[1]);
    return n >= 2 ? m[1] : '0'.repeat(2 - n) + m[1];
}

// l.330: inicial maiúscula em cada palavra separada por espaço simples (título na
// arquitetura). Muda só o primeiro caractere inteiro (letra fora do BMP inclusive); "ß" vira "SS".
export function iniciaisMaiusculas(t) {
    const s = falsoPython(t) ? '' : t;
    if (typeof s !== 'string') throw erroPython('AttributeError', `'${tipoPython(s)}' object has no attribute 'split'`);
    return s.split(' ').map(w => {
        if (!w) return w;
        const primeiro = String.fromCodePoint(w.codePointAt(0));
        return primeiro.toUpperCase() + w.slice(primeiro.length);
    }).join(' ');
}

// l.359: "0h00–0h30" -> [0, 30] em minutos; null se ilegível. Aceita hífen, meia-risca e
// travessão, espaços em volta, minutos de 1 ou 2 dígitos (até 99) e dígitos de outras
// escritas, como o \d e o \s do Python.
const RE_TEMPO = new RegExp(`^[${E}]*(\\p{Nd}+)[${E}]*h[${E}]*(\\p{Nd}{1,2})[${E}]*[–—\\-][${E}]*(\\p{Nd}+)[${E}]*h[${E}]*(\\p{Nd}{1,2})[${E}]*$`, 'u');
export function parseTempo(s) {
    const m = RE_TEMPO.exec(textoOuVazio(s, 'parseTempo'));
    if (!m) return null;
    return [valorDigitos(m[1]) * 60 + valorDigitos(m[2]), valorDigitos(m[3]) * 60 + valorDigitos(m[4])];
}

// Espec 5.8: formato canônico do tempo, "0h00–0h50" (horas sem zero à esquerda, minutos
// com 2 dígitos, meia-risca). É o formato que o esquema aceita e o da importação (7.5).
export function tempoCanonico(inicio, fim) {
    const hm = min => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
    return `${hm(inicio)}–${hm(fim)}`;
}

// ---------------------------------------------------------------- limpeza (espec 5.0)
const MODO_LIMPEZA = {
    texto: 'linha', lista: 'linha', item: 'linha',
    textoLongo: 'paragrafo', 'texto longo': 'paragrafo', linhas: 'paragrafo',
};

// Espec 5.0, "Limpeza de texto antes de exportar". Em texto longo e linhas, \r\n, \r e a
// quebra manual do Word (U+000B) viram \n; em texto de uma linha e item de lista, viram
// espaço, e o \n também. Depois saem os outros caracteres de controle (U+0000 a U+001F,
// menos \t e o \n permitido): o esquema os recusa e o gerador falha.
// Além da 5.0: saem U+FEFF e U+0085, em que o Python e o JS discordam do que é espaço
// (pendência e esquema dariam resultados diferentes), e U+FFFE, U+FFFF e metades soltas de
// par substituto, que o gerador não consegue gravar no Word.
export function limparTexto(valor, tipo = 'texto') {
    if (typeof valor !== 'string') return valor;
    const modo = MODO_LIMPEZA[tipo];
    if (!modo) throw new TypeError(`Tipo de campo desconhecido para a limpeza: ${tipo}`);
    let s = valor.replace(/\r\n|[\r\u000b]/g, modo === 'paragrafo' ? '\n' : ' ');
    if (modo === 'linha') s = s.replace(/\n/g, ' ');
    // eslint-disable-next-line no-control-regex
    return s.replace(/[\u0000-\u0008\u000b-\u001f\u0085\ufeff\ufffe\uffff]/g, '').replace(/\p{Cs}/gu, '');
}

// ---------------------------------------------------------------- ênfase (espec 5.0)

// Texto com asteriscos -> [{texto, negrito, italico}], exatamente os trechos que o Word
// mostra (partesEnfase, l.122). O ∗ (U+2217) fica como está: não volta a ser asterisco.
export function lerEnfase(texto) {
    return partesEnfase(texto).map(([t, negrito, italico]) => ({ texto: t, negrito, italico }));
}

const RE_BORDAS = new RegExp(`^([${E}]*)([\\s\\S]*?)([${E}]*)$`);

// Forma canônica dos trechos: texto como string, asterisco digitado trocado por ∗, espaço
// da borda fora da ênfase (o gerador não aceita espaço logo depois do asterisco de
// abertura), trechos vazios fora e vizinhos com a mesma ênfase juntos. Aceita
// {texto, negrito, italico} ou [texto, negrito, italico] (saída de partesEnfase).
export function normalizarSegmentos(segmentos) {
    const pecas = [];
    const juntar = (texto, negrito, italico) => {
        if (!texto) return;
        const ultima = pecas[pecas.length - 1];
        if (ultima && ultima.negrito === negrito && ultima.italico === italico) ultima.texto += texto;
        else pecas.push({ texto, negrito, italico });
    };
    for (const seg of segmentos || []) {
        const [bruto, n, i] = Array.isArray(seg) ? seg : [seg?.texto, seg?.negrito, seg?.italico];
        const texto = (bruto === null || bruto === undefined ? '' : String(bruto)).replace(/\*/g, ASTERISCO_TEXTO);
        const negrito = Boolean(n);
        const italico = Boolean(i);
        if (!negrito && !italico) {
            juntar(texto, false, false);
            continue;
        }
        const [, antes, meio, depois] = RE_BORDAS.exec(texto);
        juntar(antes, false, false);
        juntar(meio, negrito, italico);
        juntar(depois, false, false);
    }
    return pecas;
}

// Trechos -> texto com *itálico*, **negrito** e ***negrito e itálico*** (espec 5.0).
// Como o texto não tem mais asterisco nem espaço na borda da ênfase, o gerador lê de volta
// os mesmos trechos: lerEnfase(escreverEnfase(s)) é igual a normalizarSegmentos(s).
export function escreverEnfase(segmentos) {
    return normalizarSegmentos(segmentos).map(({ texto, negrito, italico }) => {
        const marca = negrito && italico ? '***' : negrito ? '**' : italico ? '*' : '';
        return marca + texto + marca;
    }).join('');
}

