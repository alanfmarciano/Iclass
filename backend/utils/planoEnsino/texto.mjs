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
// O comportamento do Python que muda as mensagens do gerador (repr, "%", sorted, strip, int,
// dict.get...) fica em python.mjs, reexportado daqui; dígitos, repr e maiúsculas seguem o
// Unicode do Python 3.13 (15.1) em unicodePython.mjs, qualquer que seja o do runtime.
//
// Diferenças conhecidas que não dá para copiar: o JSON.parse não separa 80.0 de 80 (use
// NumeroDecimal); objeto JS põe as chaves que parecem número inteiro antes das outras (o
// dict do Python guarda a ordem do arquivo); uma letra que ganhe maiúscula num Unicode
// futuro (além das do 16 e 17, já tratadas) pode diferir do Python 3.13.
import {
    ESPACOS_PYTHON, ehEspacoPython, erroPython, falsoPython, formatarPython, igualPython,
    iteravelPython, ordenarPython, strPython, stripPython, tipoPython, valorDigito,
} from './python.mjs';
import { CLASSE_DIGITO_PYTHON, ehDigitoPython, maiusculaPython } from './unicodePython.mjs';

export * from './python.mjs';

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
// `(meta or {}).get("marca") or {}`: meta ou marca vazios contam como ausentes. Toda chave é
// dado, como no dict do Python: "__proto__" vira campo comum e não troca o protótipo.
export function marcaEfetiva(meta) {
    const m = new Map(Object.entries(MARCA_PADRAO));
    const dadosMeta = falsoPython(meta) ? {} : meta;
    if (tipoPython(dadosMeta) !== 'dict') throw erroPython('AttributeError', `'${tipoPython(dadosMeta)}' object has no attribute 'get'`);
    const marca = falsoPython(dadosMeta.marca) ? {} : dadosMeta.marca;
    if (tipoPython(marca) !== 'dict') throw erroPython('AttributeError', `'${tipoPython(marca)}' object has no attribute 'items'`);
    for (const [k, v] of Object.entries(marca)) {
        if ((v !== null && v !== undefined) || k === 'logo_path') m.set(k, v === undefined ? null : v);
    }
    return Object.fromEntries(m);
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
        // Só o começo vai para minúsculas: o texto longo não é convertido inteiro. Dá o mesmo que
        // s.lower().startswith(...): nenhum caractere fora do ASCII vira letra de "a preencher".
        return s === '' || s.slice(0, INICIO_PENDENTE.length).toLowerCase() === INICIO_PENDENTE;
    }
    return false;
}
const INICIO_PENDENTE = 'a preencher';

// l.116-119: as mesmas expressões do gerador, com o \s do Python no lugar do \s do JS.
const RE_ENFASE = new RegExp(`(\\*\\*\\*[^*]+?\\*\\*\\*|\\*\\*(?:[^*]|\\*[^*${E}][^*]*?\\*)+?\\*\\*|\\*[^*${E}][^*]*?\\*)`);
const RE_ITALICO = new RegExp(`(\\*[^*${E}][^*]*?\\*)`);

// len(s) > k do Python, que conta pontos de código (o .length do JS conta unidades UTF-16).
// Só conta quando o .length não decide sozinho: o texto longo não é percorrido.
function maisDe(s, k) {
    if (s.length <= k) return false;
    if (s.length > 2 * k) return true;
    let n = 0;
    for (const _c of s) {
        n += 1;
        if (n > k) return true;
    }
    return false;
}

function textoOuVazio(t, funcao) {
    const s = falsoPython(t) ? '' : t;
    if (typeof s !== 'string') throw erroPython('TypeError', `${funcao}: expected string or bytes-like object, got '${tipoPython(s)}'`);
    return s;
}

// Dentro de comCacheDeEnfase(fn), partesEnfase guarda o resultado por texto: numa conferência,
// o mesmo texto passa pelo validar() do gerador (asteriscos soltos), pela V22 (tamanho visível) e
// pela V26. Fora dela nada fica guardado. Quem recebe a lista não pode mudá-la.
let cacheEnfase = null;
export function comCacheDeEnfase(fn) {
    if (cacheEnfase) return fn();
    cacheEnfase = new Map();
    try {
        return fn();
    } finally {
        cacheEnfase = null;
    }
}

// l.122: [[trecho, negrito, italico]] como o Word mostra. Sem escape: asterisco sem par
// fica no trecho. Mantém o que o gerador faz de estranho: "***" vira "*" em itálico e
// "* a*" vira " a" em itálico (o trecho que sobra entre asteriscos cai no último if).
export function partesEnfase(t) {
    if (cacheEnfase && typeof t === 'string') {
        let partes = cacheEnfase.get(t);
        if (!partes) {
            partes = separarEnfase(t);
            cacheEnfase.set(t, partes);
        }
        return partes;
    }
    return separarEnfase(t);
}

function separarEnfase(t) {
    const out = [];
    for (const parte of textoOuVazio(t, 'partesEnfase').split(RE_ENFASE)) {
        if (!parte) continue;
        if (parte.startsWith('***') && parte.endsWith('***') && maisDe(parte, 6)) {
            out.push([parte.slice(3, -3), true, true]);
        } else if (parte.startsWith('**') && parte.endsWith('**') && maisDe(parte, 4)) {
            for (const sub of parte.slice(2, -2).split(RE_ITALICO)) {
                if (!sub) continue;
                if (sub.startsWith('*') && sub.endsWith('*') && maisDe(sub, 2)) out.push([sub.slice(1, -1), true, true]);
                else out.push([sub, true, false]);
            }
        } else if (parte.startsWith('*') && parte.endsWith('*') && maisDe(parte, 2)) {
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

// \d do Python é qualquer dígito decimal do Unicode 15.1, e o int() converte (valorDigito).
function valorDigitos(s) {
    let total = 0;
    for (const c of s) total = total * 10 + valorDigito(c);
    return total;
}

// l.204: número da SA com 2 dígitos ("SA1" -> "01"). Sem número no fim, volta o valor. O $
// do Python também casa antes de um \n final. Os dígitos do fim são lidos de trás para a
// frente (tempo linear, mesmo com milhares de dígitos no meio do texto).
export function nn(saId) {
    const s = textoOuVazio(saId, 'nn');
    const fim = s.endsWith('\n') ? s.length - 1 : s.length;
    let ini = fim;
    let pontos = 0;
    while (ini > 0) {
        // Ponto de código que termina em ini (par substituto inteiro, se for o caso).
        const baixo = s.charCodeAt(ini - 1);
        const alto = ini > 1 ? s.charCodeAt(ini - 2) : 0;
        const par = baixo >= 0xdc00 && baixo <= 0xdfff && alto >= 0xd800 && alto <= 0xdbff;
        if (!ehDigitoPython(par ? (alto - 0xd800) * 0x400 + (baixo - 0xdc00) + 0x10000 : baixo)) break;
        ini -= par ? 2 : 1;
        pontos += 1;
    }
    if (!pontos) return saId;
    const digitos = s.slice(ini, fim);
    return pontos >= 2 ? digitos : '0'.repeat(2 - pontos) + digitos;
}

// l.330: inicial maiúscula em cada palavra separada por espaço simples (título na
// arquitetura). Muda só o primeiro caractere inteiro (letra fora do BMP inclusive); "ß" vira
// "SS". A maiúscula é a do Python 3.13 (maiusculaPython): letra criada depois fica como está.
export function iniciaisMaiusculas(t) {
    const s = falsoPython(t) ? '' : t;
    if (typeof s !== 'string') throw erroPython('AttributeError', `'${tipoPython(s)}' object has no attribute 'split'`);
    return s.split(' ').map(w => {
        if (!w) return w;
        const primeiro = String.fromCodePoint(w.codePointAt(0));
        return maiusculaPython(primeiro) + w.slice(primeiro.length);
    }).join(' ');
}

// l.359: "0h00–0h30" -> [0, 30] em minutos; null se ilegível. Aceita hífen, meia-risca e
// travessão, espaços em volta, minutos de 1 ou 2 dígitos (até 99) e dígitos de outras
// escritas, como o \d e o \s do Python (os dígitos do Unicode 15.1, unicodePython.mjs).
const D = `[${CLASSE_DIGITO_PYTHON}]`;
const RE_TEMPO = new RegExp(`^[${E}]*(${D}+)[${E}]*h[${E}]*(${D}{1,2})[${E}]*[–—\\-][${E}]*(${D}+)[${E}]*h[${E}]*(${D}{1,2})[${E}]*$`, 'u');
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
// espaço, e o \n também. Os separadores de linha e de parágrafo do Unicode (U+2028, U+2029)
// seguem o \r: o "." do esquema não os aceita, e o do Python sim. Depois saem os outros caracteres de controle (U+0000 a U+001F,
// menos \t e o \n permitido): o esquema os recusa e o gerador falha.
// Além da 5.0: saem U+FEFF e U+0085, em que o Python e o JS discordam do que é espaço
// (pendência e esquema dariam resultados diferentes), e U+FFFE, U+FFFF e metades soltas de
// par substituto, que o gerador não consegue gravar no Word.
export function limparTexto(valor, tipo = 'texto') {
    if (typeof valor !== 'string') return valor;
    const modo = MODO_LIMPEZA[tipo];
    if (!modo) throw new TypeError(`Tipo de campo desconhecido para a limpeza: ${tipo}`);
    let s = valor.replace(/\r\n|[\r\u000b\u2028\u2029]/g, modo === 'paragrafo' ? '\n' : ' ');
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

// [espaços do começo, miolo, espaços do fim], em tempo linear.
function bordas(s) {
    let ini = 0;
    let fim = s.length;
    while (ini < fim && ehEspacoPython(s.charCodeAt(ini))) ini += 1;
    while (fim > ini && ehEspacoPython(s.charCodeAt(fim - 1))) fim -= 1;
    return [s.slice(0, ini), s.slice(ini, fim), s.slice(fim)];
}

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
        const [antes, meio, depois] = bordas(texto);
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

