// Motor do Plano de Ensino: o que o sistema calcula sozinho (origem CALCULADO, espec 3.1)
// e os blocos que o gerador do Word monta sem pedir nada ao docente (espec 5.13), para a
// prévia na tela. Funções puras: rodam no servidor (CommonJS com await import()) e na tela.
//
// Regras de cálculo (seção da espec):
//   identificacao.encontros = carga_horaria / horas_por_encontro, só com divisão exata (5.2, V18)
//   identificacao.num_sas   = quantidade de SAs (5.2)
//   sas[].id                = SA01, SA02... pela ordem de sas[] (5.7)
//   sas[].aulas[].n         = 1 a N, contínuo entre as SAs, na ordem do JSON (5.8)
//   sas[].encontros         = os n das aulas da SA (5.7)
//   sas[].aulas[].carga     = horas_por_encontro (5.8)
//   sas[].carga             = nº de encontros da SA × horas_por_encontro = soma das aulas (5.7)
//   resultados R1..., critérios SA01-C1..., instrumentos I1... (reiniciam em cada SA) (5.7)
//   sequencia[].tempo       = "0h00–0h50" a partir das durações, do 0h00 em diante (5.8)
//   arquitetura[]           = cópia do cabeçalho de cada SA, na ordem de sas[] (5.6)
// Renumerar um ID corrige as referências da mesma SA (critério -> resultado, encontro ->
// critérios e instrumentos). A conferência da importação (7.5) é conferirCalculados.
//
// Blocos do gerador (5.13), com a semântica do Python (ver texto.mjs): tabelaArquitetura
// e a linha TOTAL (gerador l.1269-1279), previaConhecimentos (compactar l.281 e
// resumo_por_raiz l.304, como em l.1273, l.1308 e l.1370), matrizesRastreabilidade
// (l.1401-1460), notaValidacao (l.1487-1494) e registroConsolidacao (l.1496-1508). As
// matrizes, a nota e o registro dependem do resultado do validar() (erros e cobertura),
// que entra por parâmetro no formato de test/fixtures/plano-ensino/esperado/*.json.
//
// Fora daqui: documentos_fonte (CALCULADO+DOCENTE) sai do cadastro, não do plano; as
// datas e o período saem do calendário da turma (7.4).

import { ArvoreK } from './arvoreK.mjs';
import {
    NumeroDecimal, TEXTO_PENDENTE, chavePython, erroPython, faixaIds, falsoPython, formatarPython,
    iniciaisMaiusculas, intervalo, iteravelPython, juntarPython, listaNum, nn, ordenarPython,
    parseTempo, pendente, reprPython, stripPython, tempoCanonico, tipoPython,
} from './texto.mjs';

// ---------------------------------------------------------------- utilitários

// Objeto simples do JSON (não lista, não null, não NumeroDecimal).
function ehObjeto(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

// Cópia profunda de listas e objetos; o resto (inclusive NumeroDecimal) vai como está.
// Object.fromEntries grava "__proto__" como chave comum, sem trocar o protótipo.
function copiar(v) {
    if (Array.isArray(v)) return v.map(copiar);
    if (ehObjeto(v)) return Object.fromEntries(Object.keys(v).map(k => [k, copiar(v[k])]));
    return v;
}

// O esquema pede inteiro sem parte decimal (5.0): "80", 80.0 (NumeroDecimal) e true não valem.
function ehInteiroPositivo(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 1;
}

// Igualdade de valores do JSON: tipo e ordem das listas contam; NumeroDecimal pelo valor.
function iguais(a, b) {
    if (a === b) return true;
    if (a instanceof NumeroDecimal && b instanceof NumeroDecimal) return a.valor === b.valor;
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => iguais(x, b[i]));
    }
    if (!ehObjeto(a) || !ehObjeto(b)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length
        && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && iguais(a[k], b[k]));
}

const lista = v => (Array.isArray(v) ? v : []);

// ---------------------------------------------------------------- contas da espec

// Espec 5.2 e V18: nº de encontros da UC. Só há valor com carga e horas inteiras e
// divisão exata; senão encontros é null e erro diz por quê (a tela mostra na etapa 1).
export function calcularEncontros(cargaHoraria, horasPorEncontro) {
    if (!ehInteiroPositivo(cargaHoraria)) {
        return { encontros: null, erro: 'A carga horária da UC precisa ser um número inteiro de horas.' };
    }
    if (!ehInteiroPositivo(horasPorEncontro)) {
        return { encontros: null, erro: 'As horas por encontro precisam ser um número inteiro de 1 a 12.' };
    }
    const resto = cargaHoraria % horasPorEncontro;
    if (resto) {
        return {
            encontros: null,
            erro: `A carga horária (${cargaHoraria} h) não é divisível por ${horasPorEncontro} h por encontro: sobram ${resto} h.`,
        };
    }
    return { encontros: cargaHoraria / horasPorEncontro, erro: null };
}

// Formatos de ID da espec 5.7 e do esquema (seção 9). numero começa em 1.
export const idSa = numero => `SA${String(numero).padStart(2, '0')}`;
export const idResultado = numero => `R${numero}`;
export const idCriterio = (saId, numero) => `${saId}-C${numero}`;
export const idInstrumento = numero => `I${numero}`;

// Espec 5.8 e 7.5: duração de cada bloco = fim − início, lido pelo parseTempo (o mesmo
// do gerador, l.359). null quando o bloco não tem tempo legível ou termina antes de começar.
export function duracoesDosBlocos(sequencia) {
    return lista(sequencia).map(b => {
        const t = ehObjeto(b) && typeof b.tempo === 'string' ? parseTempo(b.tempo) : null;
        return t && t[1] > t[0] ? t[1] - t[0] : null;
    });
}

// Espec 5.8: tempo canônico de cada bloco a partir das durações em minutos, relativo ao
// início do encontro (o 1º bloco começa em 0h00; cada um começa onde o anterior terminou).
// O texto sai no formato que o esquema aceita e que o parseTempo lê de volta. A regra do
// editor (múltiplo de 5, mínimo 5) fica na tela: aqui vale qualquer minuto inteiro.
export function temposDosBlocos(duracoes) {
    let cursor = 0;
    return lista(duracoes).map(d => {
        if (!Number.isInteger(d) || d < 1) {
            throw new RangeError(`Duração de bloco inválida: ${String(d)} (minutos inteiros, 1 ou mais).`);
        }
        const tempo = tempoCanonico(cursor, cursor + d);
        cursor += d;
        return tempo;
    });
}

// Espec 7.5: tempo do arquivo importado regravado no formato canônico com o mesmo início
// e fim (hífen, travessão, zero à esquerda e espaços saem). Ilegível volta como está. Não
// fecha lacuna nem sobreposição: isso fica para conferirCalculados acusar.
export function normalizarTempo(tempo) {
    const t = typeof tempo === 'string' ? parseTempo(tempo) : null;
    return t ? tempoCanonico(t[0], t[1]) : tempo;
}

// Tempo esperado de cada bloco: texto canônico até o primeiro bloco ilegível, null nesse
// bloco (não dá para calcular) e undefined nos seguintes (o começo deles é desconhecido).
function temposEsperados(sequencia) {
    const duracoes = duracoesDosBlocos(sequencia);
    const ruim = duracoes.indexOf(null);
    const calculaveis = ruim < 0 ? duracoes : duracoes.slice(0, ruim);
    const tempos = temposDosBlocos(calculaveis);
    return duracoes.map((_, k) => (k < tempos.length ? tempos[k] : (k === ruim ? null : undefined)));
}

// 5.6: chave em arquitetura[] <- chave da SA, nesta ordem.
const CABECALHO_SA = [
    ['sa', 'id'], ['titulo', 'titulo'], ['estrategia', 'estrategia'], ['capacidades', 'capacidades'],
    ['conhecimentos', 'conhecimentos'], ['encontros', 'encontros'], ['carga', 'carga'], ['produto', 'produto_principal'],
];

// Espec 5.6: cópia fiel do cabeçalho da SA (chave ausente na SA fica ausente na cópia).
export function linhaArquitetura(sa) {
    const linha = {};
    if (!ehObjeto(sa)) return linha;
    for (const [destino, origem] of CABECALHO_SA) if (sa[origem] !== undefined) linha[destino] = copiar(sa[origem]);
    return linha;
}

// Renumera os itens de uma lista da SA e devolve o mapa id antigo -> novo (o primeiro
// item com aquele id antigo vale; id que não é texto não entra no mapa).
function renumerarItens(itens, novoId) {
    const mapa = new Map();
    lista(itens).forEach((item, k) => {
        if (!ehObjeto(item)) return;
        const novo = novoId(k + 1);
        if (typeof item.id === 'string' && !mapa.has(item.id)) mapa.set(item.id, novo);
        item.id = novo;
    });
    return mapa;
}

const trocar = (mapa, v) => (typeof v === 'string' && mapa.has(v) ? mapa.get(v) : v);

// Preenche os calculados em p (já copiado) e devolve o mapa de IDs antigos -> novos. O
// id antigo é o que o objeto traz: quem reordena ou exclui (operacoes.mjs) mexe na cópia
// sem tocar nos IDs, e este passo renumera tudo e corrige as referências de cada SA.
function preencherCalculados(p) {
    const mapaIds = {};
    const vistos = new Set();
    // O primeiro dono de um id antigo fica com ele (uma cópia vem depois do original).
    const registrar = (antigo, novo) => {
        if (vistos.has(antigo)) return;
        vistos.add(antigo);
        if (antigo !== novo) mapaIds[antigo] = novo;
    };
    if (!ehObjeto(p)) return mapaIds;
    const ide = ehObjeto(p.identificacao) ? p.identificacao : null;
    const hpe = ide ? ide.horas_por_encontro : undefined;
    const hpeOk = ehInteiroPositivo(hpe);
    if (ide) {
        const { encontros } = calcularEncontros(ide.carga_horaria, hpe);
        if (encontros !== null) ide.encontros = encontros;
        if (Array.isArray(p.sas)) ide.num_sas = p.sas.length;
    }
    if (!Array.isArray(p.sas)) return mapaIds;
    let n = 0;
    p.sas.forEach((s, i) => {
        if (!ehObjeto(s)) return;
        const aulas = lista(s.aulas);
        const saAntigo = typeof s.id === 'string' ? s.id : null;
        const saNovo = idSa(i + 1);
        if (saAntigo !== null) registrar(saAntigo, saNovo);
        s.id = saNovo;
        const mapaR = renumerarItens(s.resultados_esperados, idResultado);
        const mapaI = renumerarItens(s.instrumentos, idInstrumento);
        const mapaC = renumerarItens(s.criterios, k => idCriterio(saNovo, k));
        for (const [antigo, novo] of mapaC) registrar(antigo, novo);
        if (saAntigo !== null) {
            for (const [antigo, novo] of mapaR) registrar(`${saAntigo}/${antigo}`, `${saNovo}/${novo}`);
            for (const [antigo, novo] of mapaI) registrar(`${saAntigo}/${antigo}`, `${saNovo}/${novo}`);
        }
        for (const c of lista(s.criterios)) {
            if (ehObjeto(c) && typeof c.resultado === 'string' && mapaR.has(c.resultado)) c.resultado = mapaR.get(c.resultado);
        }
        const ns = [];
        for (const a of aulas) {
            n += 1;
            ns.push(n);
            if (!ehObjeto(a)) continue;
            if (Number.isInteger(a.n)) registrar(`E${a.n}`, `E${n}`);
            a.n = n;
            if (hpeOk) a.carga = hpe;
            if (Array.isArray(a.criterios)) a.criterios = a.criterios.map(x => trocar(mapaC, x));
            if (Array.isArray(a.instrumentos)) a.instrumentos = a.instrumentos.map(x => trocar(mapaI, x));
            if (Array.isArray(a.sequencia)) {
                temposEsperados(a.sequencia).forEach((tempo, k) => {
                    if (typeof tempo === 'string') a.sequencia[k].tempo = tempo;
                });
            }
        }
        s.encontros = ns;
        if (hpeOk) s.carga = aulas.length * hpe;
    });
    p.arquitetura = p.sas.map(linhaArquitetura);
    return mapaIds;
}

// Novo plano com todos os campos CALCULADO preenchidos; a entrada não muda. Nos dois
// exemplos da espec devolve o mesmo JSON (7.5: "Os dois exemplos não têm divergências").
export function calcularPlano(plano) {
    const p = copiar(plano);
    preencherCalculados(p);
    return p;
}

// Igual a calcularPlano, mais mapaIds { antigo: novo } com o que mudou de número: SA
// ("SA02"), encontro ("E5", como no padrão da V27), critério ("SA02-C1") e resultado ou
// instrumento qualificado pela SA ("SA02/R3", "SA02/I1"). As operações da 5.14 somam
// { antigo: null } para o que excluíram.
export function calcularPlanoComMapa(plano) {
    const p = copiar(plano);
    const mapaIds = preencherCalculados(p);
    return { plano: p, mapaIds };
}

// Espec 7.5: divergências entre os campos CALCULADO do plano e o cálculo, na ordem do
// documento: [{ caminho, esperado, encontrado }]. Valor ausente sai null. esperado null
// quer dizer "não há valor calculável": encontros sem divisão exata (V18) ou com carga e
// horas inválidas (calcularEncontros diz o motivo), bloco de tempo ilegível e item de
// arquitetura que não corresponde a nenhuma SA. As referências (critério -> resultado,
// encontro -> critério) são escolhas do docente e ficam para as regras V09 e V10.
export function conferirCalculados(plano) {
    const out = [];
    const anotar = (caminho, esperado, encontrado) => out.push({
        caminho,
        esperado: esperado === undefined ? null : copiar(esperado),
        encontrado: encontrado === undefined ? null : copiar(encontrado),
    });
    const comparar = (caminho, esperado, encontrado) => {
        if (!iguais(esperado, encontrado)) anotar(caminho, esperado, encontrado);
    };
    if (!ehObjeto(plano)) return out;
    const calc = calcularPlano(plano);
    const ide = plano.identificacao;
    if (ehObjeto(ide)) {
        const { encontros } = calcularEncontros(ide.carga_horaria, ide.horas_por_encontro);
        if (encontros === null) anotar('identificacao.encontros', null, ide.encontros);
        else comparar('identificacao.encontros', encontros, ide.encontros);
        if (Array.isArray(plano.sas)) comparar('identificacao.num_sas', plano.sas.length, ide.num_sas);
    }
    if (!Array.isArray(plano.sas)) return out;
    const arq = plano.arquitetura;
    if (!Array.isArray(arq)) {
        anotar('arquitetura', calc.arquitetura, arq);
    } else {
        for (let i = 0; i < Math.max(arq.length, calc.arquitetura.length); i += 1) {
            const caminho = `arquitetura[${i}]`;
            const esperado = calc.arquitetura[i];
            if (i >= calc.arquitetura.length || !ehObjeto(arq[i])) {
                anotar(caminho, esperado, arq[i]);
                continue;
            }
            const extras = Object.keys(arq[i]).filter(k => !Object.prototype.hasOwnProperty.call(esperado, k));
            const chaves = [...Object.keys(esperado), ...extras];
            for (const k of chaves) comparar(`${caminho}.${k}`, esperado[k], arq[i][k]);
        }
    }
    plano.sas.forEach((s, i) => {
        if (!ehObjeto(s)) return;
        const e = calc.sas[i];
        const base = `sas[${i}]`;
        for (const k of ['id', 'carga', 'encontros']) comparar(`${base}.${k}`, e[k], s[k]);
        for (const listaItens of ['resultados_esperados', 'criterios', 'instrumentos']) {
            lista(s[listaItens]).forEach((item, k) => {
                if (ehObjeto(item)) comparar(`${base}.${listaItens}[${k}].id`, e[listaItens][k].id, item.id);
            });
        }
        lista(s.aulas).forEach((a, j) => {
            if (!ehObjeto(a)) return;
            const ea = e.aulas[j];
            const caminho = `${base}.aulas[${j}]`;
            comparar(`${caminho}.n`, ea.n, a.n);
            comparar(`${caminho}.carga`, ea.carga, a.carga);
            if (!Array.isArray(a.sequencia)) return;
            temposEsperados(a.sequencia).forEach((tempo, k) => {
                const atual = a.sequencia[k]?.tempo;
                if (tempo !== undefined && tempo !== atual) anotar(`${caminho}.sequencia[${k}].tempo`, tempo, atual);
            });
        });
    });
    return out;
}

// ---------------------------------------------------------------- blocos do gerador (5.13)
// Mesma semântica do Python do gerador (dict.get, d["k"], len, int, sorted, "%s" % ...),
// para a prévia dizer o mesmo que o Word: os valores vêm antes da formatação da célula.

// d.get(chave, padrao): chave ausente dá o padrão; None fica None.
function obter(d, chave, padrao = null) {
    if (tipoPython(d) !== 'dict') throw erroPython('AttributeError', `'${tipoPython(d)}' object has no attribute 'get'`);
    return d[chave] === undefined ? padrao : d[chave];
}

// d["chave"].
function indexar(d, chave) {
    const tipo = tipoPython(d);
    if (tipo === 'dict') {
        if (d[chave] === undefined) throw erroPython('KeyError', reprPython(chave));
        return d[chave];
    }
    if (tipo === 'list' || tipo === 'str') {
        throw erroPython('TypeError', `${tipo === 'str' ? 'string' : 'list'} indices must be integers or slices, not str`);
    }
    throw erroPython('TypeError', `'${tipo}' object is not subscriptable`);
}

// len(v): texto conta pontos de código.
function tamanhoPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'str') return Array.from(v).length;
    if (tipo === 'list') return v.length;
    if (tipo === 'dict') return Object.keys(v).length;
    throw erroPython('TypeError', `object of type '${tipo}' has no len()`);
}

// \d do Python (qualquer dígito decimal do Unicode) para o valor de 0 a 9.
const RE_DIGITO = /^\p{Nd}$/u;
function valorDigito(c) {
    let inicio = c.codePointAt(0);
    while (RE_DIGITO.test(String.fromCodePoint(inicio - 1))) inicio -= 1;
    return (c.codePointAt(0) - inicio) % 10;
}

// int(v): inteiro, bool, float (trunca) e texto com dígitos (espaços em volta, sinal e _).
function inteiroPython(v) {
    const tipo = tipoPython(v);
    if (tipo === 'int' || tipo === 'bool') return Number(v);
    if (tipo === 'float') return Math.trunc(Number(v)) || 0;
    if (tipo !== 'str') {
        throw erroPython('TypeError', `int() argument must be a string, a bytes-like object or a real number, not '${tipo}'`);
    }
    const m = /^([+-]?)(\p{Nd}+(?:_\p{Nd}+)*)$/u.exec(stripPython(v));
    if (!m) throw erroPython('ValueError', `invalid literal for int() with base 10: ${reprPython(v)}`);
    const n = Array.from(m[2].replace(/_/g, '')).reduce((t, c) => t * 10 + valorDigito(c), 0);
    return m[1] === '-' ? -n : n;
}

// sorted({...}) de uma lista: tira os repetidos (igualdade do dict do Python) e ordena.
function ordenarUnicos(valores) {
    const vistos = new Map();
    for (const v of valores) if (!vistos.has(chavePython(v))) vistos.set(chavePython(v), v);
    return ordenarPython([...vistos.values()]);
}

// cob["uso_cap"].get(k, padrao): aceita objeto (chave String(k), como no JSON) ou Map.
function lerDicionario(dic, chave, padrao) {
    const k = chavePython(chave);
    if (dic instanceof Map) return dic.has(k) ? dic.get(k) : padrao;
    return ehObjeto(dic) && Object.prototype.hasOwnProperty.call(dic, String(k)) ? dic[String(k)] : padrao;
}

// Campo da cobertura com o nome do gerador (uso_cap, cobertura_k, como em esperado/) ou o
// do validar() portado (usoCap, coberturaK, em conferenciaGerador.mjs).
function campoCobertura(cobertura, nome, nomeJs) {
    if (ehObjeto(cobertura) && cobertura[nome] === undefined && cobertura[nomeJs] !== undefined) return cobertura[nomeJs];
    return indexar(cobertura, nome);
}

const idsDe = itens => iteravelPython(itens).map(c => indexar(c, 'id'));
const arvoreDo = plano => new ArvoreK(obter(plano, 'conhecimentos', []));

export const CABECALHO_ARQUITETURA = Object.freeze(['SA', 'Título', 'Estratégia desafiadora', 'Capacidades principais',
    'Conhecimentos', 'Encontros', 'Carga']);

// Gerador l.1276-1279: TOTAL | "" | "" | 1ª–última CB e CS da ementa | 1ª–última raiz K |
// soma dos encontros de arquitetura[] | soma das horas de arquitetura[] (espec 5.13).
export function linhaTotalArquitetura(plano) {
    const cbs = idsDe(obter(plano, 'capacidades_basicas', []));
    const css = idsDe(obter(plano, 'capacidades_socioemocionais', []));
    const raizes = arvoreDo(plano).raizes();
    const arquitetura = iteravelPython(obter(plano, 'arquitetura', []));
    const capacidades = formatarPython('%s; %s', faixaIds(cbs), faixaIds(css));
    const encontros = arquitetura.reduce((t, a) => t + tamanhoPython(obter(a, 'encontros', [])), 0);
    const horas = arquitetura.reduce((t, a) => t + inteiroPython(obter(a, 'carga', 0)), 0);
    return ['TOTAL', '', '', capacidades, faixaIds(raizes), String(encontros), formatarPython('%d h', horas)];
}

// Gerador l.1268-1281: a tabela da arquitetura lida de arquitetura[] ("SA 01", título com
// iniciais maiúsculas, conhecimentos compactados com ", ", "4 (1 a 4)", "16 h") e o TOTAL.
export function tabelaArquitetura(plano) {
    const arv = arvoreDo(plano);
    const linhas = iteravelPython(obter(plano, 'arquitetura', [])).map(a => {
        const encontros = obter(a, 'encontros', []);
        return [
            formatarPython('SA %s', nn(obter(a, 'sa'))),
            iniciaisMaiusculas(obter(a, 'titulo')),
            obter(a, 'estrategia'),
            juntarPython(', ', obter(a, 'capacidades', [])),
            arv.compactar(obter(a, 'conhecimentos', []), ', '),
            formatarPython('%d (%s)', tamanhoPython(encontros), intervalo(encontros)),
            formatarPython('%s h', obter(a, 'carga')),
        ];
    });
    return { cabecalho: [...CABECALHO_ARQUITETURA], linhas, total: linhaTotalArquitetura(plano) };
}

// Conhecimentos compactados como o Word mostra: ", " na SA e na arquitetura, "; " (o
// padrão) em cada encontro da consolidação, e a lista por raiz da ficha da SA.
export function previaConhecimentos(plano) {
    const arv = arvoreDo(plano);
    const sas = iteravelPython(obter(plano, 'sas', [])).map(s => {
        const ks = obter(s, 'conhecimentos', []);
        return {
            id: obter(s, 'id'),
            compactar: arv.compactar(ks, ', '),
            resumo_por_raiz: arv.resumoPorRaiz(ks),
            aulas: iteravelPython(obter(s, 'aulas', []))
                .map(a => ({ n: obter(a, 'n'), compactar: arv.compactar(obter(a, 'conhecimentos', [])) })),
        };
    });
    const arquitetura = iteravelPython(obter(plano, 'arquitetura', []))
        .map(a => ({ sa: obter(a, 'sa'), compactar: arv.compactar(obter(a, 'conhecimentos', []), ', ') }));
    return { sas, arquitetura };
}

// Gerador l.1401-1460: as quatro tabelas da matriz de rastreabilidade. cobertura é a do
// validar(): uso_cap ({id: [[sa, n], ...]}) e cobertura_k ({folha: [modo, usos, via]}), em
// objeto ou Map, com esses nomes ou usoCap e coberturaK.
export function matrizesRastreabilidade(plano, cobertura) {
    const arv = arvoreDo(plano);
    const cbs = obter(plano, 'capacidades_basicas', []);
    const css = obter(plano, 'capacidades_socioemocionais', []);
    const aulasIdx = new Map();
    const critPorCap = new Map();
    for (const s of iteravelPython(obter(plano, 'sas', []))) {
        for (const a of iteravelPython(obter(s, 'aulas', []))) aulasIdx.set(chavePython(obter(a, 'n')), [indexar(s, 'id'), a]);
        for (const c of iteravelPython(obter(s, 'criterios', []))) {
            const cap = chavePython(obter(c, 'capacidade'));
            if (!critPorCap.has(cap)) critPorCap.set(cap, []);
            critPorCap.get(cap).push([indexar(s, 'id'), indexar(c, 'id')]);
        }
    }
    const usoCap = campoCobertura(cobertura, 'uso_cap', 'usoCap');
    const sasDe = usos => juntarPython(', ', ordenarUnicos(usos.map(u => u[0])));
    const encsDe = usos => listaNum(ordenarUnicos(usos.map(u => u[1])));
    const ou = (texto, padrao) => texto || padrao;
    // "SA01: C1, C3; SA05: C2": critérios ligados à capacidade, sem o prefixo da própria SA.
    const critsDe = cap => {
        const porSa = new Map();
        for (const [saId, cid] of critPorCap.get(chavePython(cap)) || []) {
            if (typeof saId !== 'string') {
                throw erroPython('TypeError', `unsupported operand type(s) for +: '${tipoPython(saId)}' and 'str'`);
            }
            if (typeof cid !== 'string') {
                throw erroPython('AttributeError', `'${tipoPython(cid)}' object has no attribute 'startswith'`);
            }
            if (!porSa.has(saId)) porSa.set(saId, []);
            porSa.get(saId).push(cid.startsWith(`${saId}-`) ? Array.from(cid).slice(Array.from(saId).length + 1).join('') : cid);
        }
        const pares = ordenarPython([...porSa.keys()]).map(k => formatarPython('%s: %s', k, juntarPython(', ', porSa.get(k))));
        return pares.join('; ') || '-';
    };
    const mCb = iteravelPython(cbs).map(c => {
        const u = iteravelPython(lerDicionario(usoCap, indexar(c, 'id'), []));
        return [indexar(c, 'id'), indexar(c, 'texto'), ou(sasDe(u), '-'), ou(encsDe(u), '-'), critsDe(indexar(c, 'id'))];
    });
    const mCs = iteravelPython(css).map(c => {
        const u = iteravelPython(lerDicionario(usoCap, indexar(c, 'id'), []));
        const cont = new Map();
        for (const x of u) {
            const atual = cont.get(chavePython(x[0]));
            cont.set(chavePython(x[0]), atual ? [atual[0], atual[1] + 1] : [x[0], 1]);
        }
        const enf = ordenarPython([...cont.values()], ([k, qtd]) => [-qtd, k]).map(([k]) => k);
        return [formatarPython('%s - %s', indexar(c, 'id'), indexar(c, 'texto')), ou(encsDe(u), '-'), critsDe(indexar(c, 'id')),
            ou(juntarPython(', ', enf.slice(0, 2)), '-')];
    });
    const cobK = campoCobertura(cobertura, 'cobertura_k', 'coberturaK');
    const mK = arv.folhas().map(f => {
        const [modo, usosBrutos, via] = lerDicionario(cobK, f, ['nenhuma', [], null]);
        const usos = falsoPython(usosBrutos) ? [] : iteravelPython(usosBrutos);
        let encs = falsoPython(usosBrutos) ? '-' : encsDe(usos);
        if (modo === 'heranca') encs += formatarPython(' (via %s)', via);
        return [f, arv.rotulo(f), ou(sasDe(usos), '-'), encs];
    });
    const leg = ordenarPython([...aulasIdx.keys()]).map(n => {
        const [saId, a] = aulasIdx.get(n);
        const bruto = obter(a, 'evidencias');
        const texto = falsoPython(bruto) ? '' : bruto;
        if (typeof texto !== 'string') throw erroPython('AttributeError', `'${tipoPython(texto)}' object has no attribute 'strip'`);
        const e = stripPython(texto);
        const e1 = e && !pendente(e) ? stripPython(e.split(';')[0]).replace(/\.+$/, '') : TEXTO_PENDENTE;
        return [formatarPython('E%s', n), saId, e1];
    });
    return {
        capacidades_basicas: { cabecalho: ['Código', 'Capacidade', 'SA', 'Encontros', 'Critérios de avaliação'], linhas: mCb },
        capacidades_socioemocionais: {
            cabecalho: ['Capacidade', 'Encontros (situações de observação)', 'Critérios de avaliação', 'SAs com maior ênfase'],
            linhas: mCs,
        },
        conhecimentos: { cabecalho: ['Código', 'Conhecimento', 'SA', 'Encontros'], linhas: mK },
        evidencias: { cabecalho: ['Encontro', 'SA', 'Evidência principal'], linhas: leg },
    };
}

// Gerador l.1487-1494: nota abaixo da tabela de validação. validacao = { erros, cobertura }
// (o resultado do validar(); conferenciaGerador.mjs já traz a mesma nota em notaFinal).
export function notaValidacao(validacao) {
    const erros = indexar(validacao, 'erros');
    if (!falsoPython(erros)) {
        return formatarPython('Resultado da validação técnica: %d erro(s) grave(s) encontrado(s) na conferência técnica do '
            + 'plano; o plano não deve seguir para aprovação antes da correção.', tamanhoPython(erros));
    }
    const pendentes = indexar(indexar(validacao, 'cobertura'), 'pendentes');
    return formatarPython('Resultado da validação técnica: cargas, sequência de encontros, cobertura de capacidades e '
        + 'conhecimentos e referências internas verificados na conferência técnica do plano%s.',
    falsoPython(pendentes) ? '' : '; há campos a preencher destacados no documento');
}

// Gerador l.1496-1508: registro de consolidação, [[rótulo, valor]].
export function registroConsolidacao(plano, validacao) {
    const meta = obter(plano, 'meta', {});
    const ide = obter(plano, 'identificacao', {});
    const cobertura = indexar(validacao, 'cobertura');
    const cobK = campoCobertura(cobertura, 'cobertura_k', 'coberturaK');
    const arv = arvoreDo(plano);
    const folhas = arv.folhas();
    const cobertas = folhas.filter(f => lerDicionario(cobK, f, ['nenhuma'])[0] !== 'nenhuma').length;
    return [
        ['Unidade Curricular', formatarPython('%s - %s', obter(ide, 'uc'), obter(ide, 'sigla', 'SIGLA'))],
        ['Carga consolidada', formatarPython('%s horas - %s encontros de %s horas', obter(ide, 'carga_horaria'),
            obter(ide, 'encontros'), obter(ide, 'horas_por_encontro'))],
        ['Situações de Aprendizagem', formatarPython('%d SAs', tamanhoPython(obter(plano, 'sas', [])))],
        ['Cobertura curricular', formatarPython('%s; %s; %s (%d de %d itens-folha)',
            faixaIds(idsDe(obter(plano, 'capacidades_basicas', []))), faixaIds(idsDe(obter(plano, 'capacidades_socioemocionais', []))),
            faixaIds(arv.raizes()), cobertas, folhas.length)],
        ['Versão', formatarPython('%s - %s', obter(meta, 'versao', 'v0.1'), obter(meta, 'status', ''))],
        ['Campos a preencher', String(tamanhoPython(indexar(cobertura, 'pendentes')))],
    ];
}
