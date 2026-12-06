// Motor do Plano de Ensino: operações estruturais da espec 5.14. Cada uma é pura:
// (plano, args) -> { plano, mapaIds }. A entrada não muda; o plano novo sai com os
// campos CALCULADO refeitos por calcularPlanoComMapa (calculos.mjs), que renumera SAs,
// encontros, resultados, critérios e instrumentos e corrige as referências da mesma SA.
//
// mapaIds { antigo: novo } lista o que mudou de número, para a V27 apontar os textos
// livres que citam IDs antigos: "SA02" (SA), "E5" (encontro), "SA02-C1" (critério) e
// "SA02/R3" ou "SA02/I1" (resultado e instrumento, que reiniciam em cada SA). O que foi
// excluído vai para null.
//
// SA pelo id ("SA02"), encontro pelo n (5), resultado, critério e instrumento pelo id
// dentro da SA. Posições começam em 0. Argumento inválido lança RangeError.
//
// Datas dos encontros (espec 5.14, "Reordenar SAs", e 7.4): as que não foram fixadas à
// mão seguem a posição. O encontro que fica na k-ésima posição livre recebe a k-ésima
// data livre de antes; as fixadas (datasFixas: os n de antes) acompanham o encontro.
// Encontro novo sem data livre recebe dataNova ("Definida no plano da turma" quando todo
// o plano usa isso, como no plano-modelo; senão "A preencher"). O recálculo pelo
// calendário da turma (7.4) fica fora do motor.

import { ArvoreK } from './arvoreK.mjs';
import { calcularEncontros, calcularPlanoComMapa } from './calculos.mjs';
import { TEXTO_PENDENTE } from './texto.mjs';

const DATA_MODELO = 'Definida no plano da turma';
const LISTAS_DA_SA = ['resultados_esperados', 'criterios', 'instrumentos'];

function ehObjeto(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Cópia profunda de listas e objetos simples (o resto, como NumeroDecimal, vai como está).
function copiar(v) {
    if (Array.isArray(v)) return v.map(copiar);
    if (ehObjeto(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
        return Object.fromEntries(Object.keys(v).map(k => [k, copiar(v[k])]));
    }
    return v;
}

const lista = v => (Array.isArray(v) ? v : []);

// ---------------------------------------------------------------- itens novos

// Espec 5.0: texto sem conteúdo sai "A preencher", lista de textos ["A preencher"] e
// seleção de IDs vazia (o JSON não valida até o docente escolher: V16). n, carga e data
// são calculados.
export function novoEncontro(campos = {}) {
    const aula = {
        n: null, data: TEXTO_PENDENTE, foco: TEXTO_PENDENTE, carga: null, capacidades: [], conhecimentos: [],
        sequencia: [], recursos: [TEXTO_PENDENTE], criterios: [], instrumentos: [],
        evidencias: TEXTO_PENDENTE, recuperacao: TEXTO_PENDENTE, ...copiar(campos),
    };
    aula.n = null;
    aula.carga = null;
    return aula;
}

// SA vazia com o cabeçalho dado (título, estratégia, capacidades, conhecimentos, produto
// principal) e numEncontros encontros vazios. id, carga e encontros são calculados.
export function novaSa(cabecalho = {}, numEncontros = 1) {
    const sa = {
        id: null, titulo: TEXTO_PENDENTE, carga: null, encontros: [], estrategia: TEXTO_PENDENTE,
        capacidades: [], conhecimentos: [],
        contextualizacao: {
            cenario: TEXTO_PENDENTE, problema: TEXTO_PENDENTE, consequencias: TEXTO_PENDENTE,
            papel_estudante: TEXTO_PENDENTE, relacao_curricular: TEXTO_PENDENTE, finalidade: TEXTO_PENDENTE,
        },
        desafio: TEXTO_PENDENTE, produto_principal: TEXTO_PENDENTE, resultados_esperados: [], criterios: [],
        instrumentos: [], recuperacao: TEXTO_PENDENTE, aulas: [], ...copiar(cabecalho),
    };
    sa.id = null;
    sa.carga = null;
    sa.encontros = [];
    sa.aulas = Array.from({ length: numEncontros }, () => novoEncontro());
    return sa;
}

// Item novo de uma lista da SA; id calculado. O tipo do critério não tem valor pendente
// (espec 5.0): fica null até o docente escolher, como resultado e capacidade (V09).
function novoItem(nomeLista, campos) {
    const base = {
        resultados_esperados: { id: null, texto: TEXTO_PENDENTE },
        criterios: { id: null, resultado: null, capacidade: null, criterio: TEXTO_PENDENTE, tipo: null },
        instrumentos: { id: null, nome: TEXTO_PENDENTE, descricao: TEXTO_PENDENTE },
    }[nomeLista];
    const item = { ...base, ...copiar(campos) };
    item.id = null;
    return item;
}

// ---------------------------------------------------------------- apoio

function todasAulas(p) {
    return p.sas.flatMap(s => (ehObjeto(s) ? lista(s.aulas).filter(ehObjeto) : []));
}

function exigirInteiro(v, minimo, maximo, rotulo) {
    if (!Number.isInteger(v) || v < minimo || v > maximo) throw new RangeError(`${rotulo} inválido: ${String(v)}.`);
    return v;
}

function acharSa(p, saId) {
    const i = p.sas.findIndex(s => ehObjeto(s) && s.id === saId);
    if (i < 0) throw new RangeError(`SA não encontrada: ${String(saId)}.`);
    if (!Array.isArray(p.sas[i].aulas)) p.sas[i].aulas = [];
    return i;
}

function acharEncontro(p, n) {
    for (let i = 0; i < p.sas.length; i += 1) {
        const j = ehObjeto(p.sas[i]) ? lista(p.sas[i].aulas).findIndex(a => ehObjeto(a) && a.n === n) : -1;
        if (j >= 0) return { i, j };
    }
    throw new RangeError(`Encontro não encontrado: ${String(n)}.`);
}

function listaDaSa(s, nomeLista) {
    if (!LISTAS_DA_SA.includes(nomeLista)) throw new RangeError(`Lista desconhecida: ${String(nomeLista)}.`);
    if (!Array.isArray(s[nomeLista])) s[nomeLista] = [];
    return s[nomeLista];
}

function acharItem(s, nomeLista, id) {
    const k = listaDaSa(s, nomeLista).findIndex(item => ehObjeto(item) && item.id === id);
    if (k < 0) throw new RangeError(`${String(id)} não existe na ${s.id}.`);
    return k;
}

// Cópia de trabalho e o estado das datas antes da mudança.
function preparar(plano, args = {}) {
    const p = copiar(plano);
    if (!ehObjeto(p) || !Array.isArray(p.sas)) throw new RangeError('Plano sem a lista de SAs.');
    const antes = todasAulas(p);
    const fixasN = new Set(lista(args.datasFixas));
    const fixas = new Set(antes.filter(a => fixasN.has(a.n)));
    const dataNova = args.dataNova !== undefined ? args.dataNova
        : (antes.length && antes.every(a => a.data === DATA_MODELO) ? DATA_MODELO : TEXTO_PENDENTE);
    return { p, datas: { antes, fixas, dataNova } };
}

// Datas que não foram fixadas seguem a posição (ver o comentário do início).
function reatribuirDatas({ antes, fixas, dataNova }, depois) {
    const livres = antes.filter(a => !fixas.has(a)).map(a => a.data);
    let k = 0;
    for (const a of depois) {
        if (fixas.has(a)) continue;
        const data = k < livres.length ? livres[k] : dataNova;
        if (data === undefined) delete a.data;
        else a.data = data;
        k += 1;
    }
}

// Recalcula e junta ao mapa o que foi excluído ({ antigo: null }).
function concluir(p, excluidos = {}, datas = null) {
    if (datas) reatribuirDatas(datas, todasAulas(p));
    const { plano, mapaIds } = calcularPlanoComMapa(p);
    return { plano, mapaIds: { ...excluidos, ...mapaIds } };
}

// IDs de uma SA inteira que deixam de existir.
function idsDaSa(s, excluidos) {
    excluidos[s.id] = null;
    for (const r of lista(s.resultados_esperados)) if (ehObjeto(r)) excluidos[`${s.id}/${r.id}`] = null;
    for (const c of lista(s.criterios)) if (ehObjeto(c)) excluidos[c.id] = null;
    for (const i of lista(s.instrumentos)) if (ehObjeto(i)) excluidos[`${s.id}/${i.id}`] = null;
    for (const a of lista(s.aulas)) if (ehObjeto(a)) excluidos[`E${a.n}`] = null;
    return excluidos;
}

// Conhecimento k dentro do conjunto: ele mesmo ou um item superior dele (espec 5.8, V07).
function contidoEm(arv, k, conjunto) {
    return conjunto.has(k) || arv.ancestrais(k).some(x => conjunto.has(x));
}

// ---------------------------------------------------------------- SAs

// Espec 5.14 "Reordenar SAs": ordem é a lista dos ids atuais na ordem nova. Renumera
// SAs, encontros e critérios; as datas seguem a posição.
export function reordenarSas(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const ids = p.sas.map(s => s?.id);
    const ordem = lista(args.ordem);
    if (ordem.length !== ids.length || new Set(ordem).size !== ids.length || !ordem.every(id => ids.includes(id))) {
        throw new RangeError('A ordem precisa citar cada SA uma vez.');
    }
    p.sas = ordem.map(id => p.sas[ids.indexOf(id)]);
    return concluir(p, {}, datas);
}

// Move uma SA para a posição dada (0 = primeira).
export function moverSa(plano, args = {}) {
    const ids = lista(plano?.sas).map(s => s?.id);
    const de = ids.indexOf(args.sa);
    if (de < 0) throw new RangeError(`SA não encontrada: ${String(args.sa)}.`);
    exigirInteiro(args.posicao, 0, ids.length - 1, 'Posição');
    const ordem = ids.filter((_, i) => i !== de);
    ordem.splice(args.posicao, 0, args.sa);
    return reordenarSas(plano, { ...args, ordem });
}

// Etapa 5 (espec 7.1): SA nova com o cabeçalho dado e numEncontros encontros vazios.
export function inserirSa(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const posicao = args.posicao === undefined ? p.sas.length : exigirInteiro(args.posicao, 0, p.sas.length, 'Posição');
    const numEncontros = args.numEncontros === undefined ? 1 : exigirInteiro(args.numEncontros, 1, 999, 'Nº de encontros');
    p.sas.splice(posicao, 0, novaSa(args.cabecalho, numEncontros));
    return concluir(p, {}, datas);
}

// Cópia da SA logo depois dela, com detalhamento e encontros (IDs e datas novos).
export function duplicarSa(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    p.sas.splice(i + 1, 0, copiar(p.sas[i]));
    return concluir(p, {}, datas);
}

// Exclui a SA com tudo o que é dela; as seguintes sobem de número.
export function excluirSa(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const [removida] = p.sas.splice(acharSa(p, args.sa), 1);
    return concluir(p, idsDaSa(removida, {}), datas);
}

// Espec 5.14 "Mudar horas por encontro": recalcula o nº de encontros da UC e as cargas;
// mantém encontros e blocos de tempo (ficam com erro V08 até o ajuste, e a V02 pede a
// redistribuição). Sem divisão exata da carga, recusa com a mensagem da V18.
export function mudarHorasPorEncontro(plano, args = {}) {
    const { p } = preparar(plano, args);
    const horas = exigirInteiro(args.horas, 1, 12, 'Horas por encontro');
    if (!ehObjeto(p.identificacao)) throw new RangeError('Plano sem identificacao.');
    const { erro } = calcularEncontros(p.identificacao.carga_horaria, horas);
    if (erro) throw new RangeError(erro);
    p.identificacao.horas_por_encontro = horas;
    return concluir(p);
}

// ---------------------------------------------------------------- encontros

// Espec 5.14 "Aumentar/Reduzir o nº de encontros de uma SA": acrescenta encontros vazios
// no fim da SA ou remove os últimos; os seguintes mudam de número.
export function definirEncontrosDaSa(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const quantidade = exigirInteiro(args.quantidade, 1, 999, 'Nº de encontros');
    const excluidos = {};
    for (const a of s.aulas.splice(quantidade)) if (ehObjeto(a)) excluidos[`E${a.n}`] = null;
    while (s.aulas.length < quantidade) s.aulas.push(novoEncontro());
    return concluir(p, excluidos, datas);
}

// Encontro novo na SA, na posição dada (padrão: no fim). Com encontro.data, a data fica
// fixa; sem ela, segue a posição.
export function inserirEncontro(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const posicao = args.posicao === undefined ? s.aulas.length : exigirInteiro(args.posicao, 0, s.aulas.length, 'Posição');
    const aula = novoEncontro(args.encontro);
    if (ehObjeto(args.encontro) && args.encontro.data !== undefined) datas.fixas.add(aula);
    s.aulas.splice(posicao, 0, aula);
    return concluir(p, {}, datas);
}

// Cópia do encontro logo depois dele, na mesma SA (a data segue a posição).
export function duplicarEncontro(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    p.sas[i].aulas.splice(j + 1, 0, copiar(p.sas[i].aulas[j]));
    return concluir(p, {}, datas);
}

// Move o encontro para a posição dada da SA de destino (padrão: a mesma SA). Em outra SA,
// o encontro fica só com as capacidades e os conhecimentos que cabem nela, e sem critérios
// e instrumentos: os IDs deles são da SA de origem (I1 da SA01 não é o I1 da SA02).
export function moverEncontro(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    const destino = args.sa === undefined ? i : acharSa(p, args.sa);
    const [aula] = p.sas[i].aulas.splice(j, 1);
    const sd = p.sas[destino];
    const posicao = args.posicao === undefined ? sd.aulas.length : exigirInteiro(args.posicao, 0, sd.aulas.length, 'Posição');
    if (destino !== i) {
        const arv = new ArvoreK(lista(p.conhecimentos));
        const caps = new Set(lista(sd.capacidades));
        const ks = new Set(lista(sd.conhecimentos));
        if (Array.isArray(aula.capacidades)) aula.capacidades = aula.capacidades.filter(c => caps.has(c));
        if (Array.isArray(aula.conhecimentos)) aula.conhecimentos = aula.conhecimentos.filter(k => contidoEm(arv, k, ks));
        aula.criterios = [];
        aula.instrumentos = [];
    }
    sd.aulas.splice(posicao, 0, aula);
    return concluir(p, {}, datas);
}

// Exclui o encontro; os seguintes mudam de número.
export function excluirEncontro(plano, args = {}) {
    const { p, datas } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    const [aula] = p.sas[i].aulas.splice(j, 1);
    return concluir(p, { [`E${aula.n}`]: null }, datas);
}

// ---------------------------------------------------------------- resultados, critérios e instrumentos
// lista: "resultados_esperados", "criterios" ou "instrumentos".

// Item novo na posição dada (padrão: no fim); os seguintes mudam de número.
export function inserirItem(plano, args = {}) {
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const itens = listaDaSa(s, args.lista);
    const posicao = args.posicao === undefined ? itens.length : exigirInteiro(args.posicao, 0, itens.length, 'Posição');
    itens.splice(posicao, 0, novoItem(args.lista, args.item));
    return concluir(p);
}

// Move o item para a posição dada; IDs e referências acompanham.
export function moverItem(plano, args = {}) {
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const k = acharItem(s, args.lista, args.id);
    const [item] = s[args.lista].splice(k, 1);
    s[args.lista].splice(exigirInteiro(args.posicao, 0, s[args.lista].length, 'Posição'), 0, item);
    return concluir(p);
}

// Espec 5.14 "Excluir resultado, critério ou instrumento": compacta os IDs (R3 vira R2) e
// atualiza as referências. A referência ao excluído sai das listas dos encontros; o
// critério que apontava para o resultado excluído fica sem resultado (null, erro V09).
export function excluirItem(plano, args = {}) {
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const [item] = s[args.lista].splice(acharItem(s, args.lista, args.id), 1);
    const id = item.id;
    if (args.lista === 'resultados_esperados') {
        for (const c of lista(s.criterios)) if (ehObjeto(c) && c.resultado === id) c.resultado = null;
        return concluir(p, { [`${s.id}/${id}`]: null });
    }
    const chave = args.lista === 'criterios' ? 'criterios' : 'instrumentos';
    for (const a of s.aulas) if (ehObjeto(a) && Array.isArray(a[chave])) a[chave] = a[chave].filter(x => x !== id);
    return concluir(p, { [chave === 'criterios' ? id : `${s.id}/${id}`]: null });
}

export const excluirResultado = (plano, args = {}) => excluirItem(plano, { ...args, lista: 'resultados_esperados' });
export const excluirCriterio = (plano, args = {}) => excluirItem(plano, { ...args, lista: 'criterios' });
export const excluirInstrumento = (plano, args = {}) => excluirItem(plano, { ...args, lista: 'instrumentos' });

// ---------------------------------------------------------------- capacidades e conhecimentos da SA

// Espec 5.14 "Tirar capacidade da SA": sai da SA e dos encontros dela; o critério dessa
// capacidade fica sem capacidade (null, erro V09). Nenhum ID muda.
export function tirarCapacidadeDaSa(plano, args = {}) {
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    if (!lista(s.capacidades).includes(args.id)) throw new RangeError(`${String(args.id)} não está na ${s.id}.`);
    s.capacidades = s.capacidades.filter(c => c !== args.id);
    for (const a of s.aulas) if (ehObjeto(a) && Array.isArray(a.capacidades)) a.capacidades = a.capacidades.filter(c => c !== args.id);
    for (const c of lista(s.criterios)) if (ehObjeto(c) && c.capacidade === args.id) c.capacidade = null;
    return concluir(p);
}

// Espec 5.14 "Tirar conhecimento da SA": sai da SA e, dos encontros dela, sai todo item
// que só estava na SA por causa dele (ele e os descendentes não cobertos por outro item).
export function tirarConhecimentoDaSa(plano, args = {}) {
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    if (!lista(s.conhecimentos).includes(args.id)) throw new RangeError(`${String(args.id)} não está na ${s.id}.`);
    const arv = new ArvoreK(lista(p.conhecimentos));
    const antes = new Set(s.conhecimentos);
    s.conhecimentos = s.conhecimentos.filter(k => k !== args.id);
    const depois = new Set(s.conhecimentos);
    for (const a of s.aulas) {
        if (!ehObjeto(a) || !Array.isArray(a.conhecimentos)) continue;
        a.conhecimentos = a.conhecimentos.filter(k => !contidoEm(arv, k, antes) || contidoEm(arv, k, depois));
    }
    return concluir(p);
}
