// Motor do Plano de Ensino: utilitários que mais de um módulo usa, num lugar só para terem a
// mesma semântica em todos (objeto do JSON, cópia, data, profundidade). O Python do gerador
// (dict.get, int(), len...) fica em python.mjs. Funções puras, sem dependência de fora.
import { NumeroDecimal } from './python.mjs';

/** Objeto simples do JSON: não é null, lista, NumeroDecimal nem instância de outra classe. */
export function ehObjeto(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

/** Chave própria do objeto (o "in" do JS também acharia "constructor" e "toString"). */
export const temChave = (obj, chave) => Object.prototype.hasOwnProperty.call(obj, chave);

/** Lista como veio, ou [] se não for lista. */
export const lista = v => (Array.isArray(v) ? v : []);

/**
 * Cópia profunda de listas e objetos simples; o resto (inclusive NumeroDecimal) vai como está.
 * Object.fromEntries grava "__proto__" como chave comum, sem trocar o protótipo.
 */
export function copiar(v) {
    if (Array.isArray(v)) return v.map(copiar);
    if (ehObjeto(v)) return Object.fromEntries(Object.keys(v).map(k => [k, copiar(v[k])]));
    return v;
}

/**
 * Cópia para gravar em JSON: como copiar, mas NumeroDecimal vira número e chave com undefined
 * some (o JSON.stringify também a tiraria).
 */
export function copiarParaJson(v) {
    if (v instanceof NumeroDecimal) return v.valor;
    if (Array.isArray(v)) return v.map(copiarParaJson);
    if (ehObjeto(v)) return Object.fromEntries(Object.keys(v).filter(k => v[k] !== undefined).map(k => [k, copiarParaJson(v[k])]));
    return v;
}

/**
 * Data "dd/mm/aaaa" (com aceitaIso, também "aaaa-mm-dd", do calendário da turma) -> { existe,
 * chave, texto }, ou null se o texto não tem a forma. existe diz se o dia existe no calendário
 * (31/02 não; 29/02 só em ano bissexto; ano 0000 não). chave compara datas; texto é "dd/mm/aaaa".
 */
export function lerData(texto, aceitaIso = false) {
    if (typeof texto !== 'string') return null;
    let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
    let d;
    let mes;
    let a;
    if (m) [, d, mes, a] = m.map(Number);
    else if (aceitaIso && (m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto))) [, a, mes, d] = m.map(Number);
    else return null;
    const bissexto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    const dias = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
    const existe = a >= 1 && mes >= 1 && mes <= 12 && d >= 1 && d <= dias;
    const doisDigitos = n => String(n).padStart(2, '0');
    return { existe, chave: a * 10000 + mes * 100 + d, texto: `${doisDigitos(d)}/${doisDigitos(mes)}/${String(a).padStart(4, '0')}` };
}

/**
 * Teto de níveis de objetos e listas uns dentro dos outros. O plano mais fundo da espec tem uns
 * 11 (a árvore de conhecimentos vai até 4 níveis); acima de 100 o motor recusa o plano em vez de
 * estourar a pilha do JS nas funções recursivas (esquema, árvore, cópia). O gerador do Word
 * aguenta até perto de 1000 níveis de conhecimento (depois lança RecursionError).
 */
export const LIMITE_PROFUNDIDADE = 100;

/**
 * Profundidade do valor (número solto 0, objeto ou lista vazia 1, e assim por diante), medida sem
 * recursão. Para de contar acima de `limite` e devolve limite + 1: é o que acontece também com
 * uma referência circular (objeto que contém a si mesmo), que não tem fundo.
 */
export function profundidade(valor, limite = LIMITE_PROFUNDIDADE) {
    let maior = 0;
    const pilha = [[valor, 1]];
    // Nível mais fundo em que cada objeto já foi visto: o mesmo objeto em dois lugares (o
    // JSON.parse nunca faz isso, código pode fazer) só é percorrido de novo se estiver mais fundo.
    const vistos = new WeakMap();
    while (pilha.length) {
        const [v, nivel] = pilha.pop();
        if (v === null || typeof v !== 'object' || v instanceof NumeroDecimal) continue;
        if (nivel > limite) return limite + 1;
        if ((vistos.get(v) ?? 0) >= nivel) continue;
        vistos.set(v, nivel);
        if (nivel > maior) maior = nivel;
        for (const filho of Array.isArray(v) ? v : Object.values(v)) {
            if (filho !== null && typeof filho === 'object') pilha.push([filho, nivel + 1]);
        }
    }
    return maior;
}

/** Mensagem do plano fundo demais (ou circular), a mesma em todo o motor. */
export function mensagemProfundidade(limite = LIMITE_PROFUNDIDADE) {
    return `O plano tem mais de ${limite} níveis de objetos e listas uns dentro dos outros (ou um objeto que contém `
        + 'a si mesmo); o maior plano da especificação tem uns 11. Confira a árvore de conhecimentos (filhos dentro de filhos).';
}

/** Lança RangeError (o erro de entrada das operações e das contas) se o plano for fundo demais. */
export function exigirProfundidade(valor) {
    if (profundidade(valor) > LIMITE_PROFUNDIDADE) throw new RangeError(mensagemProfundidade());
}
