// Motor do Plano de Ensino: operações estruturais da espec 5.14. Cada uma é pura:
// (plano, args) -> { plano, mapaIds, afetados }. A entrada não muda; o plano novo sai com os
// campos CALCULADO refeitos por calcularPlanoComMapa (calculos.mjs), que renumera SAs,
// encontros, resultados, critérios e instrumentos e corrige as referências da mesma SA.
//
// afetados [{ caminho, efeito, valor }] é o que a tela mostra no pedido de confirmação (5.14:
// "mostra o que será perdido", "lista o que será afetado"), com o caminho no plano de ANTES:
//   removido              o item sai do plano (SA, encontro, resultado, critério, instrumento,
//                         capacidade ou conhecimento da SA); valor é o id ou o n
//   referencia_removida   o id sai de uma lista de um encontro (critérios, instrumentos,
//                         capacidades, conhecimentos); valor é o id
//   sem_resultado         o critério fica sem resultado (null; erro V09 até o docente escolher)
//   sem_capacidade        o critério fica sem capacidade (null; erro V09)
// Como a operação não muda a entrada, a tela pode chamá-la, mostrar afetados e só gravar o
// plano novo se o docente confirmar.
//
// mapaIds { antigo: novo } lista o que mudou de número, para a V27 apontar os textos
// livres que citam IDs antigos: "SA02" (SA), "E5" (encontro), "SA02-C1" (critério) e
// "SA02/R3" ou "SA02/I1" (resultado e instrumento, que reiniciam em cada SA). O que foi
// excluído vai para null.
//
// SA pelo id ("SA02"), encontro pelo n (5), resultado, critério e instrumento pelo id
// dentro da SA. Posições começam em 0. Argumento inválido, plano sem a lista de SAs, plano
// fundo demais (comum.mjs) ou árvore de conhecimentos malformada lançam RangeError, com a
// mensagem em pt-BR para a tela (a exceção original da árvore fica em cause).
//
// Datas dos encontros (espec 5.14, "Reordenar SAs", e 7.4): as que não foram fixadas à
// mão seguem a posição. O encontro que fica na k-ésima posição livre recebe a k-ésima
// data livre de antes; as fixadas (datasFixas: os n de antes) acompanham o encontro.
// Encontro novo sem data livre recebe dataNova; sem ela, pelo tipo do plano (args.tipo:
// 'modelo' dá "Definida no plano da turma", 'turma' dá "A preencher", 3.3) e, sem tipo,
// "Definida no plano da turma" quando todo o plano já usa isso. O recálculo pelo calendário
// da turma (7.4) fica fora do motor.

import { ArvoreK } from './arvoreK.mjs';
import { calcularEncontros, calcularPlanoComMapa } from './calculos.mjs';
import { copiar, ehObjeto, exigirProfundidade, lista } from './comum.mjs';
import { TEXTO_PENDENTE } from './texto.mjs';

const DATA_MODELO = 'Definida no plano da turma';
const LISTAS_DA_SA = ['resultados_esperados', 'criterios', 'instrumentos'];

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

// recusa: o começo da mensagem, já concordando com o nome ("Posição inválida").
function exigirInteiro(v, minimo, maximo, recusa) {
    if (!Number.isInteger(v) || v < minimo || v > maximo) throw new RangeError(`${recusa}: ${String(v)} (de ${minimo} a ${maximo}).`);
    return v;
}

// args de toda operação: objeto, ou nada (null e undefined valem {}). Confere também a
// profundidade do plano antes de copiar (comum.mjs).
function argumentos(plano, args) {
    exigirProfundidade(plano);
    if (args === undefined || args === null) return {};
    if (!ehObjeto(args)) throw new RangeError('Os argumentos da operação vão num objeto ({ sa, n, posicao... }).');
    return args;
}

// Usa a árvore de conhecimentos do plano. Árvore malformada (item que não é objeto, IDs
// repetidos em ciclo) faz a ArvoreK lançar a exceção do Python; aqui vira RangeError.
function comArvore(p, acao, fn) {
    try {
        return fn(new ArvoreK(lista(p.conhecimentos)));
    } catch (e) {
        throw new RangeError(`A árvore de conhecimentos tem itens malformados ou IDs repetidos; corrija-a antes de ${acao}.`, { cause: e });
    }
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

const DATA_DO_TIPO = { modelo: DATA_MODELO, turma: TEXTO_PENDENTE };

// Cópia de trabalho, o estado das datas antes da mudança e a lista de afetados.
function preparar(plano, args) {
    const p = copiar(plano);
    if (!ehObjeto(p) || !Array.isArray(p.sas)) throw new RangeError('Plano sem a lista de SAs.');
    const antes = todasAulas(p);
    const fixasN = new Set(lista(args.datasFixas));
    const fixas = new Set(antes.filter(a => fixasN.has(a.n)));
    let dataNova = args.dataNova;
    if (dataNova === undefined) dataNova = DATA_DO_TIPO[args.tipo];
    if (dataNova === undefined) dataNova = antes.length && antes.every(a => a.data === DATA_MODELO) ? DATA_MODELO : TEXTO_PENDENTE;
    return { p, datas: { antes, fixas, dataNova }, afetados: [] };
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
function concluir(p, excluidos = {}, datas = null, afetados = []) {
    if (datas) reatribuirDatas(datas, todasAulas(p));
    const { plano, mapaIds } = calcularPlanoComMapa(p);
    return { plano, mapaIds: { ...excluidos, ...mapaIds }, afetados };
}

const afetado = (caminho, efeito, valor) => ({ caminho, efeito, valor: valor === undefined ? null : valor });

// Tira de lista[] o que não passa em fica, anotando cada id removido em afetados.
function filtrar(itens, fica, caminho, afetados) {
    return itens.filter((x, k) => {
        if (fica(x)) return true;
        afetados.push(afetado(`${caminho}[${k}]`, 'referencia_removida', x));
        return false;
    });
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
export function reordenarSas(plano, opcoes) {
    const args = argumentos(plano, opcoes);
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
export function moverSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const ids = lista(plano?.sas).map(s => s?.id);
    const de = ids.indexOf(args.sa);
    if (de < 0) throw new RangeError(`SA não encontrada: ${String(args.sa)}.`);
    exigirInteiro(args.posicao, 0, ids.length - 1, 'Posição inválida');
    const ordem = ids.filter((_, i) => i !== de);
    ordem.splice(args.posicao, 0, args.sa);
    return reordenarSas(plano, { ...args, ordem });
}

// Etapa 5 (espec 7.1): SA nova com o cabeçalho dado e numEncontros encontros vazios.
export function inserirSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas } = preparar(plano, args);
    const posicao = args.posicao === undefined ? p.sas.length : exigirInteiro(args.posicao, 0, p.sas.length, 'Posição inválida');
    const numEncontros = args.numEncontros === undefined ? 1 : exigirInteiro(args.numEncontros, 1, 999, 'Nº de encontros inválido');
    p.sas.splice(posicao, 0, novaSa(args.cabecalho, numEncontros));
    return concluir(p, {}, datas);
}

// Cópia da SA logo depois dela, com detalhamento e encontros (IDs e datas novos).
export function duplicarSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    p.sas.splice(i + 1, 0, copiar(p.sas[i]));
    return concluir(p, {}, datas);
}

// Exclui a SA com tudo o que é dela; as seguintes sobem de número.
export function excluirSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas, afetados } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    const [removida] = p.sas.splice(i, 1);
    afetados.push(afetado(`sas[${i}]`, 'removido', removida.id));
    lista(removida.aulas).forEach((a, j) => ehObjeto(a) && afetados.push(afetado(`sas[${i}].aulas[${j}]`, 'removido', a.n)));
    return concluir(p, idsDaSa(removida, {}), datas, afetados);
}

// Espec 5.14 "Mudar horas por encontro": recalcula o nº de encontros da UC e as cargas;
// mantém encontros e blocos de tempo (ficam com erro V08 até o ajuste, e a V02 pede a
// redistribuição). Sem divisão exata da carga, recusa com a mensagem da V18.
export function mudarHorasPorEncontro(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p } = preparar(plano, args);
    const horas = exigirInteiro(args.horas, 1, 12, 'Horas por encontro inválidas');
    if (!ehObjeto(p.identificacao)) throw new RangeError('Plano sem identificacao.');
    const { erro } = calcularEncontros(p.identificacao.carga_horaria, horas);
    if (erro) throw new RangeError(erro);
    p.identificacao.horas_por_encontro = horas;
    return concluir(p);
}

// ---------------------------------------------------------------- encontros

// Espec 5.14 "Aumentar/Reduzir o nº de encontros de uma SA": acrescenta encontros vazios
// no fim da SA ou remove os últimos; os seguintes mudam de número.
export function definirEncontrosDaSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas, afetados } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    const s = p.sas[i];
    const quantidade = exigirInteiro(args.quantidade, 1, 999, 'Nº de encontros inválido');
    const excluidos = {};
    s.aulas.splice(quantidade).forEach((a, k) => {
        if (!ehObjeto(a)) return;
        excluidos[`E${a.n}`] = null;
        afetados.push(afetado(`sas[${i}].aulas[${quantidade + k}]`, 'removido', a.n));
    });
    while (s.aulas.length < quantidade) s.aulas.push(novoEncontro());
    return concluir(p, excluidos, datas, afetados);
}

// Encontro novo na SA, na posição dada (padrão: no fim). Com encontro.data, a data fica
// fixa; sem ela, segue a posição.
export function inserirEncontro(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const posicao = args.posicao === undefined ? s.aulas.length : exigirInteiro(args.posicao, 0, s.aulas.length, 'Posição inválida');
    const aula = novoEncontro(args.encontro);
    if (ehObjeto(args.encontro) && args.encontro.data !== undefined) datas.fixas.add(aula);
    s.aulas.splice(posicao, 0, aula);
    return concluir(p, {}, datas);
}

// Cópia do encontro logo depois dele, na mesma SA (a data segue a posição).
export function duplicarEncontro(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    p.sas[i].aulas.splice(j + 1, 0, copiar(p.sas[i].aulas[j]));
    return concluir(p, {}, datas);
}

// Move o encontro para a posição dada da SA de destino (padrão: a mesma SA). Em outra SA,
// o encontro fica só com as capacidades e os conhecimentos que cabem nela, e sem critérios
// e instrumentos: os IDs deles são da SA de origem (I1 da SA01 não é o I1 da SA02).
export function moverEncontro(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas, afetados } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    const destino = args.sa === undefined ? i : acharSa(p, args.sa);
    const [aula] = p.sas[i].aulas.splice(j, 1);
    const sd = p.sas[destino];
    const posicao = args.posicao === undefined ? sd.aulas.length : exigirInteiro(args.posicao, 0, sd.aulas.length, 'Posição inválida');
    if (destino !== i) {
        const base = `sas[${i}].aulas[${j}]`;
        comArvore(p, 'mover o encontro para outra SA', (arv) => {
            const caps = new Set(lista(sd.capacidades));
            const ks = new Set(lista(sd.conhecimentos));
            if (Array.isArray(aula.capacidades)) aula.capacidades = filtrar(aula.capacidades, c => caps.has(c), `${base}.capacidades`, afetados);
            if (Array.isArray(aula.conhecimentos)) aula.conhecimentos = filtrar(aula.conhecimentos, k => contidoEm(arv, k, ks), `${base}.conhecimentos`, afetados);
        });
        for (const chave of ['criterios', 'instrumentos']) filtrar(lista(aula[chave]), () => false, `${base}.${chave}`, afetados);
        aula.criterios = [];
        aula.instrumentos = [];
    }
    sd.aulas.splice(posicao, 0, aula);
    return concluir(p, {}, datas, afetados);
}

// Exclui o encontro; os seguintes mudam de número.
export function excluirEncontro(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, datas, afetados } = preparar(plano, args);
    const { i, j } = acharEncontro(p, args.n);
    const [aula] = p.sas[i].aulas.splice(j, 1);
    afetados.push(afetado(`sas[${i}].aulas[${j}]`, 'removido', aula.n));
    return concluir(p, { [`E${aula.n}`]: null }, datas, afetados);
}

// ---------------------------------------------------------------- resultados, critérios e instrumentos
// lista: "resultados_esperados", "criterios" ou "instrumentos".

// Item novo na posição dada (padrão: no fim); os seguintes mudam de número.
export function inserirItem(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const itens = listaDaSa(s, args.lista);
    const posicao = args.posicao === undefined ? itens.length : exigirInteiro(args.posicao, 0, itens.length, 'Posição inválida');
    itens.splice(posicao, 0, novoItem(args.lista, args.item));
    return concluir(p);
}

// Move o item para a posição dada; IDs e referências acompanham.
export function moverItem(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p } = preparar(plano, args);
    const s = p.sas[acharSa(p, args.sa)];
    const k = acharItem(s, args.lista, args.id);
    const [item] = s[args.lista].splice(k, 1);
    s[args.lista].splice(exigirInteiro(args.posicao, 0, s[args.lista].length, 'Posição inválida'), 0, item);
    return concluir(p);
}

// Espec 5.14 "Excluir resultado, critério ou instrumento": compacta os IDs (R3 vira R2) e
// atualiza as referências. A referência ao excluído sai das listas dos encontros; o
// critério que apontava para o resultado excluído fica sem resultado (null, erro V09).
export function excluirItem(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, afetados } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    const s = p.sas[i];
    const k = acharItem(s, args.lista, args.id);
    const [item] = s[args.lista].splice(k, 1);
    const id = item.id;
    afetados.push(afetado(`sas[${i}].${args.lista}[${k}]`, 'removido', id));
    if (args.lista === 'resultados_esperados') {
        lista(s.criterios).forEach((c, kc) => {
            if (!ehObjeto(c) || c.resultado !== id) return;
            c.resultado = null;
            afetados.push(afetado(`sas[${i}].criterios[${kc}].resultado`, 'sem_resultado', c.id));
        });
        return concluir(p, { [`${s.id}/${id}`]: null }, null, afetados);
    }
    const chave = args.lista === 'criterios' ? 'criterios' : 'instrumentos';
    s.aulas.forEach((a, j) => {
        if (ehObjeto(a) && Array.isArray(a[chave])) a[chave] = filtrar(a[chave], x => x !== id, `sas[${i}].aulas[${j}].${chave}`, afetados);
    });
    return concluir(p, { [chave === 'criterios' ? id : `${s.id}/${id}`]: null }, null, afetados);
}

export const excluirResultado = (plano, args) => excluirItem(plano, { ...args, lista: 'resultados_esperados' });
export const excluirCriterio = (plano, args) => excluirItem(plano, { ...args, lista: 'criterios' });
export const excluirInstrumento = (plano, args) => excluirItem(plano, { ...args, lista: 'instrumentos' });

// ---------------------------------------------------------------- capacidades e conhecimentos da SA

// Espec 5.14 "Tirar capacidade da SA": sai da SA e dos encontros dela; o critério dessa
// capacidade fica sem capacidade (null, erro V09). Nenhum ID muda.
export function tirarCapacidadeDaSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, afetados } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    const s = p.sas[i];
    if (!lista(s.capacidades).includes(args.id)) throw new RangeError(`${String(args.id)} não está na ${s.id}.`);
    const fica = c => c !== args.id;
    s.capacidades = s.capacidades.filter((c, k) => fica(c) || !afetados.push(afetado(`sas[${i}].capacidades[${k}]`, 'removido', c)));
    s.aulas.forEach((a, j) => {
        if (ehObjeto(a) && Array.isArray(a.capacidades)) a.capacidades = filtrar(a.capacidades, fica, `sas[${i}].aulas[${j}].capacidades`, afetados);
    });
    lista(s.criterios).forEach((c, k) => {
        if (!ehObjeto(c) || c.capacidade !== args.id) return;
        c.capacidade = null;
        afetados.push(afetado(`sas[${i}].criterios[${k}].capacidade`, 'sem_capacidade', c.id));
    });
    return concluir(p, {}, null, afetados);
}

// Espec 5.14 "Tirar conhecimento da SA": sai da SA e, dos encontros dela, sai todo item
// que só estava na SA por causa dele (ele e os descendentes não cobertos por outro item).
export function tirarConhecimentoDaSa(plano, opcoes) {
    const args = argumentos(plano, opcoes);
    const { p, afetados } = preparar(plano, args);
    const i = acharSa(p, args.sa);
    const s = p.sas[i];
    if (!lista(s.conhecimentos).includes(args.id)) throw new RangeError(`${String(args.id)} não está na ${s.id}.`);
    const antes = new Set(s.conhecimentos);
    s.conhecimentos = s.conhecimentos.filter((k, kk) => k !== args.id || !afetados.push(afetado(`sas[${i}].conhecimentos[${kk}]`, 'removido', k)));
    const depois = new Set(s.conhecimentos);
    comArvore(p, 'tirar o conhecimento da SA', (arv) => {
        s.aulas.forEach((a, j) => {
            if (!ehObjeto(a) || !Array.isArray(a.conhecimentos)) return;
            a.conhecimentos = filtrar(a.conhecimentos, k => !contidoEm(arv, k, antes) || contidoEm(arv, k, depois),
                `sas[${i}].aulas[${j}].conhecimentos`, afetados);
        });
    });
    return concluir(p, {}, null, afetados);
}
