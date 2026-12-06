// Motor do Plano de Ensino: as regras do iClass, V16 a V28 (especificação, seção 6, tabela
// "Regras do iClass"). O gerador do Word não confere nada disto; as V01 a V15 estão em
// conferenciaGerador.mjs. Funções puras: rodam no servidor (CommonJS com await import()) e na
// tela (Vite). O que vem de fora do JSON entra por `contexto`:
//
//   textoJson           texto do arquivo (V16: inteiros escritos como 80.0, que o JSON.parse esconde)
//   tipoPlano           'modelo' | 'turma' (3.3; fica no banco, fora do JSON). V23 e V24 só na turma.
//                       Também aceita `tipo`, o nome que importarJson usa
//   periodo             { inicio, fim } da turma, 'dd/mm/aaaa' ou 'aaaa-mm-dd' (V23)
//   limiteHorasPorDia   horas de aula do dia: número, { data: horas } ou função(data) (V23, 7.4)
//   ementa              cadastro da UC: { tipoCapacidades: 'basicas' | 'tecnicas', capacidades:
//                       [{ id, conhecimentos_relacionados? }] } (V25, V28; 5.3). Também aceita a
//                       ementa no formato de pedaço de plano que importarJson recebe
//                       (capacidades_basicas, capacidades_tecnicas, tipo_capacidades)
//   mapaIds             { antigo: novo | null } da última renumeração (operacoes.mjs; V27)
//
// A etapa da tela (7.1) não muda nenhuma regra: a V18 aparece na etapa 1, ao lado do campo, e
// também na Revisão (etapa 9), que traz o relatório completo e de onde se envia.
//
// Cada regra devolve [{ regra, nivel, mensagem, caminho }]. nivel: 'erro' (erro grave),
// 'erro_enviar' (V17), 'erro_aprovar' (V24) ou 'aviso'; 'pendencia' só em linhasPendentes (V14). caminho no formato do gerador
// ("sas[0].aulas[2].data", o mesmo de contarPendentes), para a tela levar ao campo.
import { ArvoreK } from './arvoreK.mjs';
import { periodoDasDatas } from './calculos.mjs';
import { CAMPOS, exigeConteudo, localDoCampo, porCaminho, porOrigem, valoresDoCampo } from './catalogo.mjs';
import { LIMITE_PROFUNDIDADE, ehObjeto, lerData, lista, mensagemProfundidade, profundidade, temChave } from './comum.mjs';
import { validarEsquema, verificarInteiros } from './esquema.mjs';
import { asteriscosSoltos, contarPontos, itens, partesEnfase, pendente, stripPython } from './texto.mjs';

export const NIVEIS = Object.freeze(['erro', 'erro_enviar', 'erro_aprovar', 'aviso', 'pendencia']);

// Seção 6, "O que cada ação exige". A V13 no aprovar é só recomendação (a confirmar, seção 10).
const ENVIAR = ['V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V08', 'V09', 'V10', 'V11', 'V12',
    'V16', 'V17', 'V18', 'V25'];
export const BLOQUEIOS = Object.freeze({
    gerarWord: Object.freeze(['V16', 'V25']),
    enviar: Object.freeze(ENVIAR),
    aprovar: Object.freeze([...ENVIAR, 'V24']),
});

/** Itens que impedem a ação. Aceita os desta regra ({ nivel }) e os do gerador ({ tipo }). */
export function bloqueiosDe(acao, itens) {
    const regras = BLOQUEIOS[acao];
    if (!regras) throw new RangeError(`Ação desconhecida: ${String(acao)}.`);
    return (Array.isArray(itens) ? itens : []).filter((x) => regras.includes(x?.regra) && (x.nivel ?? x.tipo) !== 'aviso');
}

// ---------------------------------------------------------------- utilitários

const ehInteiro = (v) => Number.isInteger(v) && v >= 1;
const item = (regra, nivel, mensagem, caminho) => ({ regra, nivel, mensagem, caminho });

// 3.3: o valor do plano-modelo nos campos de OFERTA e nas datas.
const DEFINIDO = /^Definid[oa] no plano da turma$/;
const ehDefinido = (v) => typeof v === 'string' && DEFINIDO.test(stripPython(v));

// ['sas', 0, 'id'] (esquema.mjs) -> 'sas[0].id'.
function caminhoTexto(trechos) {
    return trechos.reduce((acc, t) => (typeof t === 'number' ? `${acc}[${t}]` : (acc ? `${acc}.${t}` : String(t))), '');
}

const nomeSa = (s, i) => (ehObjeto(s) && typeof s.id === 'string' ? s.id : `SA ${i + 1}`);

// O mesmo contexto serve à importação (importarJson) e às regras: o tipo do plano pode vir como
// `tipo` (nome da importação) ou `tipoPlano`, e a ementa no formato das regras ({ tipoCapacidades,
// capacidades }) ou no de pedaço de plano (capacidades_basicas, capacidades_tecnicas,
// tipo_capacidades), que é como importarJson recebe o cadastro (3.2).
const tipoDoPlano = (contexto) => contexto?.tipoPlano ?? contexto?.tipo;
function capacidadesDaEmenta(ementa) {
    if (!ehObjeto(ementa)) return null;
    if (Array.isArray(ementa.capacidades)) return ementa.capacidades;
    if (!Array.isArray(ementa.capacidades_basicas) && !Array.isArray(ementa.capacidades_tecnicas)) return null;
    return [...lista(ementa.capacidades_basicas), ...lista(ementa.capacidades_tecnicas)];
}
const tipoCapacidadesDaEmenta = (ementa) => (ehObjeto(ementa) ? ementa.tipoCapacidades ?? ementa.tipo_capacidades : undefined);

// "SA02, encontro 6: " ou "".
function prefixo(plano, caminho) {
    const lugar = localDoCampo(plano, caminho);
    return lugar ? `${lugar}: ` : '';
}

// Nome do campo na mensagem: "Rótulo"; num item de lista de textos, o item N de "Rótulo"; num
// item de lista de objetos, nada (o lugar já diz qual: "SA01, critério 2").
function nomeCampo(caminho) {
    const campo = porCaminho(caminho);
    if (campo) return /\]$/.test(caminho) && campo.caminho.endsWith('[]') ? '' : `"${campo.rotulo}"`;
    const m = /^(.*)\[(\d+)\]$/.exec(caminho);
    const pai = m && porCaminho(m[1]);
    if (pai) return `o item ${Number(m[2]) + 1} de "${pai.rotulo}"`;
    return caminho ? `"${caminho}"` : 'o plano';
}

// "SA02, encontro 6: " + o resto, com a primeira letra maiúscula.
function frase(plano, caminho, resto) {
    const texto = prefixo(plano, caminho) + resto;
    return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// [1, 2, 3, 5] -> "1 a 3, 5".
function faixas(ns) {
    const out = [];
    for (let i = 0; i < ns.length;) {
        let j = i;
        while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j += 1;
        out.push(j - i >= 2 ? `${ns[i]} a ${ns[j]}` : ns.slice(i, j + 1).join(', '));
        i = j + 1;
    }
    return out.join(', ');
}

// Todos os encontros, na ordem do JSON, com o caminho.
function encontros(plano) {
    const out = [];
    lista(plano?.sas).forEach((s, i) => {
        if (!ehObjeto(s)) return;
        lista(s.aulas).forEach((a, j) => {
            if (ehObjeto(a)) out.push({ aula: a, caminho: `sas[${i}].aulas[${j}]`, n: Number.isInteger(a.n) ? a.n : null });
        });
    });
    return out;
}

// ---------------------------------------------------------------- V16 esquema e inteiros

// 5.1: a marca vem da configuração do cliente; o docente não tem como corrigir os erros do
// esquema nesses campos. Viram um item só, com a mensagem da espec ("Configure a marca do cliente").
const CAMPOS_DA_MARCA = ['nome_empresa', 'referencia_estrutural'];
function erroDaMarca(e, caminho) {
    if (caminho === 'meta' && e.palavra === 'required') return /"marca"/.test(e.mensagem);
    if (caminho === 'meta.marca') return e.palavra !== 'required' || CAMPOS_DA_MARCA.some((k) => e.mensagem.includes(`"${k}"`));
    return CAMPOS_DA_MARCA.some((k) => caminho === `meta.marca.${k}`);
}

// Metade solta de par substituto ("\ud800" sem o par): o JSON.parse e o esquema aceitam, mas o
// Word não grava (o gerar() do gerador para com UnicodeEncodeError, código 2). limparTexto já tira
// ao importar e ao editar; aqui fica o plano que chega com ela (JSON salvo antes, chamada direta).
const SUBSTITUTO_SOLTO = /\p{Cs}/u;
function textosComSubstitutoSolto(v, caminho = '', acc = []) {
    if (typeof v === 'string') {
        if (SUBSTITUTO_SOLTO.test(v)) acc.push(caminho);
    } else if (Array.isArray(v)) {
        v.forEach((x, i) => textosComSubstitutoSolto(x, `${caminho}[${i}]`, acc));
    } else if (ehObjeto(v)) {
        for (const k of Object.keys(v)) textosComSubstitutoSolto(v[k], caminho ? `${caminho}.${k}` : k, acc);
    }
    return acc;
}

/**
 * V16: o JSON passa no esquema (draft 2020-12, esquema.mjs) e os inteiros não têm parte decimal
 * (5.0: 80, nunca 80.0; só o texto do arquivo mostra, por isso contexto.textoJson). Os erros do
 * esquema na marca do cliente saem num item só, "Configure a marca do cliente" (5.1). Também
 * acusa o texto com metade solta de par substituto, que o Word não grava. Erro grave: bloqueia
 * gerar o Word. A data que não existe (31/02) é aviso da V23, em qualquer tipo de plano.
 */
export function regraV16(plano, contexto = {}) {
    const out = [];
    let marca = false;
    for (const e of validarEsquema(plano).erros) {
        const caminho = caminhoTexto(e.caminho);
        if (erroDaMarca(e, caminho)) {
            if (!marca) {
                out.push(item('V16', 'erro', 'Configure a marca do cliente: o nome da empresa e a referência estrutural vêm da '
                    + 'configuração do cliente (peça ao administrador). Sem a marca, o iClass não gera o Word.', 'meta.marca'));
            }
            marca = true;
            continue;
        }
        const nome = nomeCampo(caminho);
        out.push(item('V16', 'erro', frase(plano, caminho, `${nome ? `${nome}: ` : ''}${e.mensagem}`), caminho));
    }
    if (typeof contexto.textoJson === 'string') {
        let caminhos = [];
        try {
            caminhos = verificarInteiros(contexto.textoJson);
        } catch (e) {
            if (!(e instanceof SyntaxError)) throw e;
            out.push(item('V16', 'erro', 'O arquivo não é um JSON válido.', ''));
        }
        for (const trechos of caminhos) {
            const caminho = caminhoTexto(trechos);
            out.push(item('V16', 'erro', frase(plano, caminho, `${nomeCampo(caminho)} foi escrito com parte decimal `
                + '(como 80.0); escreva o número inteiro (80).'), caminho));
        }
    }
    for (const caminho of textosComSubstitutoSolto(plano)) {
        out.push(item('V16', 'erro', frase(plano, caminho, `${nomeCampo(caminho)} tem um caractere quebrado (metade de um par `
            + 'substituto, como \\ud800) que o Word não grava. Apague esse caractere e digite de novo.'), caminho));
    }
    return out;
}

// ---------------------------------------------------------------- V17 campos "Sim"

// Quem completa um campo "Sim" sem conteúdo, pela origem (3.1).
const QUEM_PREENCHE = {
    EMENTA: 'Vem do cadastro da UC: peça ao administrador para completar.',
    PLANO_DE_CURSO: 'Vem do cadastro do curso: peça ao administrador para completar.',
    CLIENTE: 'Vem da configuração do cliente: peça ao administrador para completar.',
    OFERTA: 'Vem do cadastro da turma.',
    SISTEMA: 'É gravado pelo fluxo de versões e aprovação.',
};
const dica = (campo, tipoPlano) => QUEM_PREENCHE[(tipoPlano === 'modelo' && campo.origemNoModelo) || campo.origem]
    ?? 'Preencha antes de enviar para validação.';

// Por que um texto não é "conteúdo real" (5.0), ou null. "Definido no plano da turma" só vale
// nos campos de OFERTA do plano-modelo (3.3), que são todos "Pend." (só a modalidade é "Sim",
// e o docente escolhe no modelo): num campo "Sim", nunca é conteúdo.
function faltaConteudo(v) {
    if (v === undefined || v === null) return 'não foi preenchido';
    if (typeof v !== 'string') return null;
    if (pendente(v)) return stripPython(v) === '' ? 'está vazio' : 'está "A preencher"';
    if (ehDefinido(v)) return `está "${stripPython(v)}"`;
    return null;
}

/**
 * V17: campos "Sim" da seção 5 com conteúdo real: não vazio, não "A preencher". Olha os campos
 * que podem ficar pendentes (texto, texto longo, linhas, lista, data e seleção gravada como
 * texto). Inteiros, seleções de IDs e tabelas não têm valor pendente: vazios, o esquema recusa
 * (V16). Os campos CALCULADO o docente não preenche (a cópia da arquitetura repetiria o aviso
 * do campo da SA). Numa lista, cada item "A preencher" conta; numa lista só de pendentes, o
 * aviso é da lista. Uma linha pendente dentro de um campo "linhas" não conta (5.10, registro).
 * Erro grave para enviar.
 */
export function regraV17(plano, contexto = {}) {
    const out = [];
    for (const campo of CAMPOS) {
        if (!exigeConteudo(campo) || campo.semPendente || campo.origem === 'CALCULADO') continue;
        for (const { caminho, valor } of valoresDoCampo(plano, campo.caminho)) {
            const fim = dica(campo, tipoDoPlano(contexto));
            if (campo.tipo === 'lista' && Array.isArray(valor)) {
                const ruins = valor.map((v, k) => [k, faltaConteudo(v)]).filter(([, motivo]) => motivo);
                if (!valor.length || ruins.length === valor.length) {
                    const motivo = valor.length ? ruins[0][1] : 'está vazio';
                    out.push(item('V17', 'erro_enviar', frase(plano, caminho, `"${campo.rotulo}" ${motivo}. ${fim}`), caminho));
                    continue;
                }
                for (const [k, motivo] of ruins) {
                    out.push(item('V17', 'erro_enviar', frase(plano, caminho, `o item ${k + 1} de "${campo.rotulo}" ${motivo}. ${fim}`), `${caminho}[${k}]`));
                }
                continue;
            }
            const motivo = Array.isArray(valor) ? null : faltaConteudo(valor);
            if (motivo) out.push(item('V17', 'erro_enviar', frase(plano, caminho, `"${campo.rotulo}" ${motivo}. ${fim}`), caminho));
        }
    }
    return out;
}

// ---------------------------------------------------------------- V18 divisão da carga

/**
 * V18: carga_horaria divisível por horas_por_encontro. Erro grave: o docente escolhe as horas por
 * encontro na etapa 1 (7.1), e o envio fica bloqueado (seção 6), por isso roda em toda etapa,
 * inclusive na Revisão. Carga ou horas que não são inteiros positivos ficam com a V16.
 */
export function regraV18(plano) {
    const ide = ehObjeto(plano?.identificacao) ? plano.identificacao : {};
    const { carga_horaria: carga, horas_por_encontro: hpe } = ide;
    if (!ehInteiro(carga) || !ehInteiro(hpe) || carga % hpe === 0) return [];
    const divisores = [];
    for (let h = 1; h <= 12; h += 1) if (carga % h === 0) divisores.push(h);
    return [item('V18', 'erro', `A carga horária (${carga} h) não é divisível por ${hpe} h por encontro: sobram ${carga % hpe} h. `
        + `Horas por encontro que dividem a carga: ${divisores.join(', ')}.`, 'identificacao.horas_por_encontro')];
}

// ---------------------------------------------------------------- V19 a V21 uso dentro da SA

// Chama fn({ s, i, nome, usados }) para cada SA; usados(chave) junta a lista `chave` de todos
// os encontros da SA ("capacidades", "criterios", "instrumentos").
function porSa(plano, fn) {
    const out = [];
    lista(plano?.sas).forEach((s, i) => {
        if (!ehObjeto(s)) return;
        const aulas = lista(s.aulas).filter(ehObjeto);
        const usados = (chave) => new Set(aulas.flatMap((a) => lista(a[chave])));
        out.push(...fn({ s, i, nome: nomeSa(s, i), usados }));
    });
    return out;
}

/** V19: toda capacidade da SA aparece num encontro da SA e tem pelo menos 1 critério. Aviso. */
export function regraV19(plano) {
    return porSa(plano, ({ s, i, nome, usados }) => {
        const out = [];
        const nosEncontros = usados('capacidades');
        const comCriterio = new Set(lista(s.criterios).filter(ehObjeto).map((c) => c.capacidade));
        lista(s.capacidades).forEach((cap, k) => {
            if (typeof cap !== 'string') return;
            const caminho = `sas[${i}].capacidades[${k}]`;
            if (!nosEncontros.has(cap)) out.push(item('V19', 'aviso', `${nome}: ${cap} não aparece em nenhum encontro da SA.`, caminho));
            if (!comCriterio.has(cap)) out.push(item('V19', 'aviso', `${nome}: ${cap} não tem critério de avaliação.`, caminho));
        });
        return out;
    });
}

/** V20: todo resultado esperado tem pelo menos 1 critério crítico. Aviso. */
export function regraV20(plano) {
    return porSa(plano, ({ s, i, nome }) => {
        const criticos = new Set(lista(s.criterios).filter((c) => ehObjeto(c) && c.tipo === 'critico').map((c) => c.resultado));
        const out = [];
        lista(s.resultados_esperados).forEach((r, k) => {
            if (!ehObjeto(r) || typeof r.id !== 'string' || criticos.has(r.id)) return;
            out.push(item('V20', 'aviso', `${nome}: o resultado ${r.id} não tem critério crítico.`, `sas[${i}].resultados_esperados[${k}]`));
        });
        return out;
    });
}

/** V21: todo critério e todo instrumento da SA é usado em pelo menos um encontro. Aviso. */
export function regraV21(plano) {
    return porSa(plano, ({ s, i, nome, usados }) => {
        const out = [];
        for (const [chave, palavra] of [['criterios', 'o critério'], ['instrumentos', 'o instrumento']]) {
            const usadosNaSa = usados(chave);
            lista(s[chave]).forEach((x, k) => {
                if (!ehObjeto(x) || typeof x.id !== 'string' || usadosNaSa.has(x.id)) return;
                out.push(item('V21', 'aviso', `${nome}: ${palavra} ${x.id} não é usado em nenhum encontro.`, `sas[${i}].${chave}[${k}]`));
            });
        }
        return out;
    });
}

// ---------------------------------------------------------------- V22 tamanhos

// Frase de progressão "até 2 linhas" (5.0): a linha "Progressão: <frase>" sai em negrito de
// 8 pt na largura útil da página retrato (17,6 cm, gerador l.39 e l.672). Com a métrica da
// Arial negrito cabem cerca de 130 caracteres por linha; 120 deixa folga para a fonte da
// frase (Arial Unicode MS). Estimativa: a espec não dá o número.
export const CARACTERES_POR_LINHA_PROGRESSAO = 120;
const PREFIXO_PROGRESSAO = 'Progressão: ';

// O que o Word mostra: sem os asteriscos da ênfase. len() conta pontos de código (somados
// trecho a trecho, sem juntar o texto de novo).
const visiveis = (s) => (s.includes('*') ? partesEnfase(s).reduce((n, [t]) => n + contarPontos(t), 0) : contarPontos(s));
const palavras = (s) => s.split(/\s+/u).filter(Boolean).length;
const faixa = ({ minimo, maximo }) => (minimo !== undefined ? `de ${minimo} a ${maximo}` : `de até ${maximo}`);

function medir(plano, campo, caminho, n, limites = campo.tamanho) {
    const { minimo, maximo, unidade } = limites;
    if (n <= maximo && (minimo === undefined || n >= minimo)) return [];
    if (unidade === 'itens') {
        return [item('V22', 'aviso', frase(plano, caminho, `"${campo.rotulo}" tem ${n} itens; cabem até ${maximo} na página paisagem.`), caminho)];
    }
    const verbo = unidade === 'palavras' ? 'soma' : 'tem';
    return [item('V22', 'aviso', frase(plano, caminho, `"${campo.rotulo}" ${verbo} ${n} ${unidade}; a referência é ${faixa(limites)}.`), caminho)];
}

/**
 * V22: tamanhos de referência da 5.0 (e os de layout da 5.7, título, e da 5.8, recursos), para
 * cada SA de 4 encontros caber numa página paisagem. Conta o texto como sai no Word (sem os
 * asteriscos da ênfase). Campo pendente fica de fora (é da V17). Aviso: a espec diz "dica ao
 * lado do campo, sem bloquear". A atividade do bloco tem limite menor na abertura e no
 * fechamento (1º e último bloco).
 */
export function regraV22(plano) {
    const out = [];
    for (const campo of CAMPOS) {
        const t = campo.tamanho;
        if (!t) continue;
        if (campo.caminho === 'sas[].aulas[].sequencia[].atividade') {
            for (const { caminho, valor } of valoresDoCampo(plano, 'sas[].aulas[].sequencia[]')) {
                const blocos = lista(valor);
                blocos.forEach((b, k) => {
                    if (!ehObjeto(b) || typeof b.atividade !== 'string' || pendente(b.atividade)) return;
                    const ponta = k === 0 || k === blocos.length - 1;
                    const limites = { maximo: ponta ? t.maximoPontas : t.maximo, unidade: t.unidade };
                    out.push(...medir(plano, campo, `${caminho}[${k}].atividade`, visiveis(b.atividade), limites));
                });
            }
            continue;
        }
        for (const { caminho, valor } of valoresDoCampo(plano, campo.caminho)) {
            if (t.unidade === 'itens') {
                if (Array.isArray(valor)) out.push(...medir(plano, campo, caminho, valor.length));
            } else if (t.unidade === 'palavras') {
                if (!ehObjeto(valor)) continue;
                const textos = Object.values(valor).filter((v) => typeof v === 'string');
                const preenchidos = textos.filter((v) => !pendente(v));
                const n = preenchidos.reduce((soma, v) => soma + palavras(v), 0);
                // Com subcampo pendente, a soma ainda vai crescer: só o máximo vale.
                const limites = preenchidos.length === textos.length ? t : { ...t, minimo: undefined };
                out.push(...medir(plano, campo, caminho, n, limites));
            } else if (typeof valor === 'string' && !pendente(valor)) {
                if (t.unidade === 'linhas') {
                    const maximo = t.maximo * CARACTERES_POR_LINHA_PROGRESSAO - PREFIXO_PROGRESSAO.length;
                    const n = visiveis(valor);
                    if (n > maximo) {
                        out.push(item('V22', 'aviso', `"${campo.rotulo}" tem ${n} caracteres; cabem cerca de ${maximo} `
                            + `(${t.maximo} linhas no Word).`, caminho));
                    }
                } else {
                    out.push(...medir(plano, campo, caminho, visiveis(valor)));
                }
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------- V23 e V24 plano da turma

function limiteDoDia(limite, data) {
    if (typeof limite === 'number') return limite;
    if (typeof limite === 'function') return limite(data);
    if (ehObjeto(limite)) return limite[data] ?? limite[data.split('/').reverse().join('-')];
    return undefined;
}

// Campos de data do plano (catálogo: tipo 'data'): versão, encontros, aprovação e histórico.
const CAMPOS_DATA = CAMPOS.filter((c) => c.tipo === 'data');

/**
 * V23, em qualquer plano: data que não existe (31/02, 29/02 fora de ano bissexto), em todos os
 * campos de data. O esquema só confere a forma "dd/mm/aaaa"; o iClass confere o dia (seção 9).
 *
 * V23, só no plano da turma (7.4): datas dos encontros em ordem crescente (cada uma a partir da
 * anterior; a mesma data pode repetir), dentro do período da turma, a mesma data só até o limite
 * de horas do dia (um dia de H horas comporta floor(H / horas_por_encontro) encontros) e o
 * "Período" do plano igual ao do 1º ao último encontro (periodoDasDatas, calculado: 5.2). Data
 * "A preencher" ou "Definida no plano da turma" fica com a V24. Sem período ou sem limite no
 * contexto, essa parte não é conferida. Aviso.
 */
export function regraV23(plano, contexto = {}) {
    const out = [];
    for (const campo of CAMPOS_DATA) {
        for (const { caminho, valor } of valoresDoCampo(plano, campo.caminho)) {
            const data = lerData(valor);
            if (data && !data.existe) out.push(item('V23', 'aviso', frase(plano, caminho, `"${campo.rotulo}": a data ${valor} não existe.`), caminho));
        }
    }
    if (tipoDoPlano(contexto) !== 'turma') return out;
    const hpe = plano?.identificacao?.horas_por_encontro;
    const ini = lerData(contexto.periodo?.inicio, true);
    const fim = lerData(contexto.periodo?.fim, true);
    const periodo = ini?.existe && fim?.existe ? { ini, fim } : null;
    const horasNoDia = new Map();
    let anterior = null;
    for (const { aula, caminho: base, n } of encontros(plano)) {
        const data = lerData(aula.data);
        if (!data || !data.existe) continue;
        const caminho = `${base}.data`;
        const quem = n === null ? 'Encontro' : `Encontro ${n}`;
        if (anterior && data.chave < anterior.data.chave) {
            out.push(item('V23', 'aviso', `${quem}: a data ${data.texto} vem antes da data do encontro anterior `
                + `(${anterior.data.texto}); as datas seguem a ordem dos encontros.`, caminho));
        }
        anterior = { data };
        if (periodo && (data.chave < periodo.ini.chave || data.chave > periodo.fim.chave)) {
            out.push(item('V23', 'aviso', `${quem}: a data ${data.texto} está fora do período da turma `
                + `(${periodo.ini.texto} a ${periodo.fim.texto}).`, caminho));
        }
        const carga = ehInteiro(aula.carga) ? aula.carga : hpe;
        const limite = limiteDoDia(contexto.limiteHorasPorDia, data.texto);
        if (!ehInteiro(carga) || typeof limite !== 'number') continue;
        const antes = horasNoDia.get(data.chave) ?? 0;
        horasNoDia.set(data.chave, antes + carga);
        if (antes <= limite && antes + carga > limite) {
            out.push(item('V23', 'aviso', `${quem}: no dia ${data.texto} os encontros somam ${antes + carga} h; `
                + `o dia tem ${limite} h de aula.`, caminho));
        }
    }
    const calculado = periodoDasDatas(plano);
    const atual = plano?.identificacao?.periodo;
    if (calculado && typeof atual === 'string' && !pendente(atual) && !ehDefinido(atual) && stripPython(atual) !== calculado) {
        out.push(item('V23', 'aviso', `"Período" diz ${stripPython(atual)}, mas os encontros vão de ${calculado} (do 1º ao último `
            + 'encontro); recalcule o período.', 'identificacao.periodo'));
    }
    return out;
}

/**
 * V24 (só no plano da turma): campos de OFERTA (5.2) e datas dos encontros preenchidos, sem
 * "A preencher" e sem o "Definido no plano da turma" do modelo. As datas saem num item só,
 * com os encontros sem data. Erro grave para aprovar.
 */
export function regraV24(plano, contexto = {}) {
    if (tipoDoPlano(contexto) !== 'turma') return [];
    const out = [];
    for (const campo of porOrigem('OFERTA')) {
        for (const { caminho, valor } of valoresDoCampo(plano, campo.caminho)) {
            const motivo = faltaConteudo(valor);
            if (motivo) {
                out.push(item('V24', 'erro_aprovar', `Plano da turma: "${campo.rotulo}" ${motivo}. `
                    + 'Complete pelo cadastro da turma antes de aprovar.', caminho));
            }
        }
    }
    const semData = encontros(plano).filter(({ aula }) => !lerData(aula.data));
    if (semData.length) {
        const ns = semData.map((e) => e.n).filter((n) => n !== null);
        const quais = ns.length === semData.length ? `: ${faixas(ns)}` : ` (${semData.length})`;
        out.push(item('V24', 'erro_aprovar', `Plano da turma: encontros sem data${quais}. Preencha as datas pelo `
            + 'calendário da turma (ou à mão) antes de aprovar.', `${semData[0].caminho}.data`));
    }
    return out;
}

// ---------------------------------------------------------------- V25 capacidades técnicas

// Onde o plano grava IDs de capacidade (esquema: CB/CS; com CT a UC é do Módulo Específico).
const LUGARES_CAPACIDADE = [
    'capacidades_basicas[].id', 'capacidades_socioemocionais[].id', 'arquitetura[].capacidades',
    'sas[].capacidades', 'sas[].criterios[].capacidade', 'sas[].aulas[].capacidades',
];
const ID_TECNICA = /^CT\d/;
const semAcento = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// As Capacidades Técnicas são as do Módulo Específico (1.9 e 10.1).
const MODULO_ESPECIFICO = /\bespecifico\b/;

/**
 * V25: UC com Capacidades Técnicas (seção 10, item 1). O gerador escreve "Capacidades básicas"
 * e separa as capacidades da SA pelo prefixo CB: com CT, o Word sairia com rótulos errados e
 * sem erro. Detecta pelo tipo gravado no cadastro da ementa (5.3: contexto.ementa.tipoCapacidades
 * ou o futuro tipo_capacidades do plano), por qualquer ID CT no plano ou na ementa e pelo módulo
 * da UC ("Módulo Específico", sem olhar acento nem maiúscula), que vale sem a ementa. Um item só.
 * Erro grave: bloqueia gerar o Word e enviar, até o gerador suportar.
 */
export function regraV25(plano, contexto = {}) {
    const achados = [];
    for (const lugar of LUGARES_CAPACIDADE) {
        for (const { caminho, valor } of valoresDoCampo(plano, lugar)) {
            if (typeof valor === 'string' && ID_TECNICA.test(valor)) achados.push({ id: valor, caminho });
            lista(valor).forEach((v, k) => {
                if (typeof v === 'string' && ID_TECNICA.test(v)) achados.push({ id: v, caminho: `${caminho}[${k}]` });
            });
        }
    }
    for (const cap of lista(capacidadesDaEmenta(contexto.ementa))) {
        if (ehObjeto(cap) && typeof cap.id === 'string' && ID_TECNICA.test(cap.id)) achados.push({ id: cap.id, caminho: 'capacidades_basicas' });
    }
    const tipos = [tipoCapacidadesDaEmenta(contexto.ementa), plano?.tipo_capacidades].filter((v) => typeof v === 'string');
    const tecnicas = tipos.some((v) => semAcento(v).startsWith('tecnica'));
    const modulo = plano?.identificacao?.modulo;
    const especifico = typeof modulo === 'string' && MODULO_ESPECIFICO.test(semAcento(modulo));
    if (!achados.length && !tecnicas && !especifico) return [];
    const ids = [...new Set(achados.map((a) => a.id))];
    const quais = ids.length ? ` (${ids.join(', ')})` : (especifico && !tecnicas ? ' (Módulo Específico)' : '');
    return [item('V25', 'erro', `Esta UC tem Capacidades Técnicas${quais}, que o gerador do Word ainda não suporta: o documento `
        + 'sairia com rótulos errados. Não dá para gerar o Word nem enviar o plano até o gerador ser atualizado.',
    achados[0]?.caminho ?? (especifico && !tecnicas ? 'identificacao.modulo' : 'capacidades_basicas'))];
}

// ---------------------------------------------------------------- V26 asteriscos

/**
 * V26: asterisco que não vira ênfase sairia visível no Word (5.0; o gerador também avisa, l.584).
 * Os mesmos campos do gerador (asteriscosSoltos), um aviso por campo.
 */
export function regraV26(plano) {
    return asteriscosSoltos(plano).map((caminho) => item('V26', 'aviso', frase(plano, caminho, `${nomeCampo(caminho)} `
        + 'tem asterisco que não vira ênfase e sairia visível no Word. Use **negrito**, *itálico* ou ***negrito e itálico***, '
        + 'sem espaço logo depois do asterisco de abertura; para um asterisco como texto, use \u2217.'), caminho));
}

// ---------------------------------------------------------------- V27 IDs nos textos

// Padrões da 5.14 (o critério antes da SA, para "SA02-C1" não virar "SA02").
const ID_CITADO = /(^|[^\p{L}\p{N}_])(SA\d{2}-C\d+|SA\d{2}|E\d+|R\d+|I\d+)(?![\p{L}\p{N}_])/gu;
const TIPOS_TEXTO_LIVRE = new Set(['texto', 'texto longo', 'linhas', 'lista']);
// Textos que o docente escreve. O histórico de versões fica de fora: é registro do passado.
const TEXTOS_LIVRES = CAMPOS.filter((c) => TIPOS_TEXTO_LIVRE.has(c.tipo) && c.origem.split('+').includes('DOCENTE')
    && !c.caminho.startsWith('historico_versoes'));

/**
 * V27: depois de uma renumeração (5.14), textos livres que citam IDs que mudaram de número ou
 * foram excluídos. contexto.mapaIds é o de operacoes.mjs: "SA02", "E5", "SA02-C1" e, porque
 * resultados e instrumentos reiniciam em cada SA, "SA02/R3" e "SA02/I1" (o R3 citado dentro de
 * uma SA é o da própria SA; fora das SAs, vale qualquer SA). Um aviso por campo. Sem mapa, nada.
 */
export function regraV27(plano, contexto = {}) {
    const mapa = ehObjeto(contexto.mapaIds) ? contexto.mapaIds : {};
    const chaves = Object.keys(mapa);
    if (!chaves.length) return [];
    const tem = (k) => temChave(mapa, k);
    // Nome antigo da SA que hoje tem este id (a SA02 de agora pode ter sido a SA01).
    const nomeAntigo = new Map(chaves.filter((k) => /^SA\d{2}$/.test(k) && typeof mapa[k] === 'string').map((k) => [mapa[k], k]));
    // "SA02/R3" -> "R3"; o resultado ou instrumento só mudou se o número dentro da SA mudou.
    const curto = (k) => (typeof k === 'string' ? k.split('/').pop() : null);
    const mudouNaSa = (chave, id) => tem(chave) && curto(mapa[chave]) !== id;
    const mudou = (id, caminho) => {
        if (!/^[RI]\d+$/.test(id)) return tem(id) ? [id, mapa[id]] : null;
        const sa = /^sas\[(\d+)\]/.exec(caminho);
        if (sa) {
            const atual = plano.sas[Number(sa[1])]?.id;
            const chave = `${nomeAntigo.get(atual) ?? atual}/${id}`;
            return mudouNaSa(chave, id) ? [id, curto(mapa[chave])] : null;
        }
        const chave = chaves.find((k) => k.endsWith(`/${id}`) && mudouNaSa(k, id));
        const daSa = (k) => `${curto(k)} da ${k.split('/')[0]}`;
        return chave ? [daSa(chave), mapa[chave] && daSa(mapa[chave])] : null;
    };
    const out = [];
    for (const campo of TEXTOS_LIVRES) {
        for (const { caminho: base, valor } of valoresDoCampo(plano, campo.caminho)) {
            const textos = Array.isArray(valor) ? valor.map((v, k) => [`${base}[${k}]`, v]) : [[base, valor]];
            for (const [caminho, texto] of textos) {
                if (typeof texto !== 'string') continue;
                const citados = [];
                for (const m of texto.matchAll(ID_CITADO)) {
                    const achado = mudou(m[2], caminho);
                    if (!achado) continue;
                    const [antigo, novo] = achado;
                    const citacao = novo ? `${antigo} (agora ${novo})` : `${antigo} (excluído)`;
                    if (!citados.includes(citacao)) citados.push(citacao);
                }
                if (!citados.length) continue;
                out.push(item('V27', 'aviso', frase(plano, caminho, `${nomeCampo(caminho)} cita IDs que mudaram depois da `
                    + `renumeração: ${citados.join(', ')}. Revise o texto.`), caminho));
            }
        }
    }
    return out;
}

// ---------------------------------------------------------------- V28 conhecimentos relacionados

/**
 * V28: a SA tem uma capacidade básica, mas nenhum dos conhecimentos_relacionados dela na ementa
 * (5.3). Os relacionados vêm do cadastro (contexto.ementa.capacidades) ou, sem ele, da cópia no
 * plano (capacidades_basicas[].conhecimentos_relacionados). Conta como "tem" o próprio item, um
 * item acima dele (marcar K1 inclui K1.2) ou um abaixo (K4.1 é parte de K4). Capacidade sem
 * relacionados no cadastro não é conferida. Aviso.
 */
export function regraV28(plano, contexto = {}) {
    const fonte = capacidadesDaEmenta(contexto.ementa) ?? lista(plano?.capacidades_basicas);
    const relacionados = new Map();
    for (const cap of fonte) {
        if (ehObjeto(cap) && typeof cap.id === 'string') relacionados.set(cap.id, lista(cap.conhecimentos_relacionados).filter((k) => typeof k === 'string'));
    }
    let arv = null;
    try {
        arv = new ArvoreK(plano?.conhecimentos);
    } catch {
        arv = null; // árvore malformada: a V16 acusa; aqui vale a comparação pelos IDs
    }
    const acima = (k) => {
        try {
            if (arv?.tem(k)) return arv.ancestrais(k);
        } catch {
            // id repetido com ciclo de itens-pai: cai na comparação pelos IDs
        }
        return k.split('.').slice(1).map((_, i, partes) => k.split('.').slice(0, partes.length - i).join('.'));
    };
    const toca = (a, b) => a === b || acima(a).includes(b) || acima(b).includes(a);
    const out = [];
    lista(plano?.sas).forEach((s, i) => {
        if (!ehObjeto(s)) return;
        const daSa = lista(s.conhecimentos).filter((k) => typeof k === 'string');
        lista(s.capacidades).forEach((cap, k) => {
            const rel = relacionados.get(cap);
            if (!rel || !rel.length || rel.some((r) => daSa.some((x) => toca(r, x)))) return;
            out.push(item('V28', 'aviso', `${nomeSa(s, i)}: tem ${cap}, mas nenhum dos conhecimentos relacionados a ela na ementa `
                + `(${rel.join(', ')}).`, `sas[${i}].capacidades[${k}]`));
        });
    });
    return out;
}

// ---------------------------------------------------------------- linhas pendentes (V14)

// Campos "linhas" do catálogo (concepção, recuperação contínua, registro).
const CAMPOS_LINHAS = CAMPOS.filter((c) => c.tipo === 'linhas');

/**
 * 5.10 e seção 6: num campo "linhas", a linha que começa por "A preencher" sai em amarelo no
 * Word, mas a contagem do gerador (V14) só pega o campo inteiro pendente. A tela lista essas
 * linhas à parte: um item V14 'pendencia' por linha, com `linha` (1 = a primeira linha não
 * vazia, como os itens no Word). O campo inteiro pendente fica com a V14 do gerador.
 */
export function linhasPendentes(plano) {
    const out = [];
    for (const campo of CAMPOS_LINHAS) {
        for (const { caminho, valor } of valoresDoCampo(plano, campo.caminho)) {
            if (typeof valor !== 'string' || pendente(valor)) continue;
            itens(valor).forEach((linha, k) => {
                if (!pendente(linha)) return;
                out.push({ ...item('V14', 'pendencia', frase(plano, caminho, `"${campo.rotulo}", linha ${k + 1}: começa com `
                    + '"A preencher" e sai em amarelo no Word, mas fica fora da contagem do gerador. Complete antes de aprovar.'), caminho),
                linha: k + 1 });
            });
        }
    }
    return out;
}

// ---------------------------------------------------------------- todas

export const REGRAS = Object.freeze({
    V16: regraV16, V17: regraV17, V18: regraV18, V19: regraV19, V20: regraV20, V21: regraV21, V22: regraV22,
    V23: regraV23, V24: regraV24, V25: regraV25, V26: regraV26, V27: regraV27, V28: regraV28,
});

/**
 * As regras V16 a V28, nessa ordem, num só resultado [{ regra, nivel, mensagem, caminho }]. Plano
 * com mais de LIMITE_PROFUNDIDADE níveis (ou circular) sai com um item V16 só: as regras descem o
 * plano por recursão e estourariam a pilha (a mesma resposta de conferirPlano).
 */
export function conferirRegrasIclass(plano, contexto = {}) {
    if (profundidade(plano) > LIMITE_PROFUNDIDADE) return [item('V16', 'erro', mensagemProfundidade(), '')];
    const ctx = ehObjeto(contexto) ? contexto : {};
    return Object.values(REGRAS).flatMap((regra) => regra(plano, ctx));
}
