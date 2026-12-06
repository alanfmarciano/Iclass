// Motor do Plano de Ensino: o comportamento do Python que o gerador do Word (gerar_plano_ensino.py)
// usa e que muda as suas mensagens e contas, portado para JS. Funções puras, sem dependência de
// fora. texto.mjs reexporta tudo daqui (quem já importava de lá continua igual).
//
//   repr()/str()          -> reprPython, strPython ('[1, 2]', 'None', 'True', '80.0')
//   "%s %d" % (...)       -> formatarPython
//   sorted(), <, ==       -> ordenarPython, compararPython, igualPython
//   bool(), str.strip()   -> falsoPython, stripPython;  sep.join() -> juntarPython
//   d.get(k, p), d[k]     -> obter, indexar;  len() -> tamanhoPython;  int() -> inteiroPython
//   float 80.0 do arquivo -> NumeroDecimal;  exceções -> erroPython(classe, mensagem)
//
// Os dígitos (\d e int()) e o que o repr() escapa seguem o Unicode do Python 3.13 (15.1), e não o
// do runtime: unicodePython.mjs.
import { naoImprimivelPython, valorDigitoPython } from './unicodePython.mjs';

// Espaços do \s e do str.strip() do Python 3 (str.isspace). Diferente do \s do JS: inclui
// \x1c a \x1f e \x85, não inclui \ufeff. Para usar dentro de [...] numa RegExp.
export const ESPACOS_PYTHON = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const CODIGOS_ESPACO = new Set([9, 10, 11, 12, 13, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680,
    0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029,
    0x202f, 0x205f, 0x3000]);
// Os espaços que o int() corta em volta do número: os ASCII do C (sem \x1c a \x1f) e os de fora
// do ASCII (o CPython os troca por espaço antes de ler o número).
const CODIGOS_ESPACO_INT = new Set([...CODIGOS_ESPACO].filter(c => c < 0x1c || c > 0x1f));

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

// Texto sem os espaços das pontas: dois laços, tempo linear mesmo com milhares de espaços.
function cortar(s, espacos) {
    let ini = 0;
    let fim = s.length;
    while (ini < fim && espacos.has(s.charCodeAt(ini))) ini += 1;
    while (fim > ini && espacos.has(s.charCodeAt(fim - 1))) fim -= 1;
    return ini === 0 && fim === s.length ? s : s.slice(ini, fim);
}

// str.strip() sem argumento.
export function stripPython(s) {
    return cortar(s, CODIGOS_ESPACO);
}

/** Se a unidade UTF-16 é um dos espaços do str.strip() do Python (ESPACOS_PYTHON). */
export function ehEspacoPython(codigo) {
    return CODIGOS_ESPACO.has(codigo);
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

const ESCAPES_REPR = { '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' };

function hexa(cp, digitos) {
    return cp.toString(16).padStart(digitos, '0');
}

// repr(str): aspas simples, ou duplas quando o texto tem ' e não tem "; caractere que o
// Python 3.13 não imprime (tabela do Unicode 15.1) vira \xhh, \uhhhh ou \Uhhhhhhhh.
function reprTexto(s) {
    const aspas = s.includes("'") && !s.includes('"') ? '"' : "'";
    let out = aspas;
    for (const c of s) {
        const cp = c.codePointAt(0);
        if (c === aspas) out += `\\${c}`;
        else if (ESCAPES_REPR[c]) out += ESCAPES_REPR[c];
        else if (cp < 0x20 || cp === 0x7f) out += `\\x${hexa(cp, 2)}`;
        else if (cp < 0x7f || !naoImprimivelPython(cp)) out += c;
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

// ---------------------------------------------------------------- dict, len e int()

function temChave(obj, chave) {
    return Object.prototype.hasOwnProperty.call(obj, chave) && obj[chave] !== undefined;
}

// d.get(chave, padrao): só dict tem get. Chave ausente dá o padrão; null gravado fica null
// (por isso "sas": null lança no laço, como no gerador, e "sas" ausente vira lista vazia). Só
// chave própria conta: "constructor" ou "toString" ausentes são ausentes.
export function obter(obj, chave, padrao = null) {
    const tipo = tipoPython(obj);
    if (tipo !== 'dict') throw erroPython('AttributeError', `'${tipo}' object has no attribute 'get'`);
    return temChave(obj, chave) ? obj[chave] : padrao;
}

// obj["chave"] (s["id"], c["id"]): chave ausente lança KeyError (caso l_sem_id_criterio).
export function indexar(obj, chave) {
    const tipo = tipoPython(obj);
    if (tipo === 'dict') {
        if (!temChave(obj, chave)) throw erroPython('KeyError', reprPython(chave));
        return obj[chave];
    }
    if (tipo === 'list') throw erroPython('TypeError', 'list indices must be integers or slices, not str');
    if (tipo === 'str') throw erroPython('TypeError', "string indices must be integers, not 'str'");
    throw erroPython('TypeError', `'${tipo}' object is not subscriptable`);
}

/** len() de um texto: pontos de código (um par substituto conta 1), sem montar a lista. */
export function contarPontos(s) {
    let n = s.length;
    for (let i = 0; i < s.length - 1; i += 1) {
        const c = s.charCodeAt(i);
        if (c >= 0xd800 && c <= 0xdbff) {
            const d = s.charCodeAt(i + 1);
            if (d >= 0xdc00 && d <= 0xdfff) {
                n -= 1;
                i += 1;
            }
        }
    }
    return n;
}

// len(v): texto conta pontos de código.
export function tamanhoPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'str') return contarPontos(v);
    if (tipo === 'list') return v.length;
    if (tipo === 'dict') return Object.keys(v).length;
    throw erroPython('TypeError', `object of type '${tipo}' has no len()`);
}

/** Valor (0 a 9) de um dígito decimal do Python 3.13 (\d, int()); -1 se não for dígito. */
export function valorDigito(c) {
    return valorDigitoPython(c.codePointAt(0));
}

// int(v) do Python, que o gerador usa nas cargas (l.409, l.426, l.533, l.1279): texto com
// espaços em volta (os do int(), sem \x1c a \x1f), sinal, "_" entre dígitos e dígitos de outras
// escritas ("16 " vira 16); trunca o float (infinito lança OverflowError, NaN ValueError); None,
// lista e dict lançam TypeError; texto que não é número, ValueError.
export function inteiroPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'bool' || tipo === 'int') return Number(v);
    if (tipo === 'float') {
        const x = Number(v);
        if (Number.isNaN(x)) throw erroPython('ValueError', 'cannot convert float NaN to integer');
        if (!Number.isFinite(x)) throw erroPython('OverflowError', 'cannot convert float infinity to integer');
        return Math.trunc(x) || 0;
    }
    if (tipo !== 'str') {
        throw erroPython('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${tipo}'`);
    }
    const s = cortar(v, CODIGOS_ESPACO_INT);
    const invalido = () => erroPython('ValueError', `invalid literal for int() with base 10: ${reprPython(v)}`);
    const negativo = s[0] === '-';
    let n = 0;
    let digitos = 0;
    let anterior = '_';
    for (const c of negativo || s[0] === '+' ? s.slice(1) : s) {
        if (c === '_') {
            if (anterior === '_') throw invalido();
        } else {
            const d = valorDigito(c);
            if (d < 0) throw invalido();
            n = n * 10 + d;
            digitos += 1;
        }
        anterior = c;
    }
    if (!digitos || anterior === '_') throw invalido();
    return negativo && n ? -n : n;
}
