// Motor do Plano de Ensino: importar e exportar o JSON do plano sem perder nada (especificação,
// seções 7.5, 8 e 9; critério de aceite 11.1). Funções puras, sem disco, rede nem relógio: rodam
// no servidor (CommonJS com await import()) e na tela (Vite).
//
// exportarJson(plano, opcoes) monta o texto que vai para o gerador e para o arquivo da versão (8.1):
//   - só as chaves do esquema, na ordem dele. Duas exceções seguem a ordem dos dois exemplos da
//     especificação, que discordam do esquema: meta.marca (o esquema põe referencia_estrutural
//     logo depois de nome_empresa) e avaliacao (o esquema põe momentos antes de niveis_desempenho).
//     Assim o JSON exportado dos exemplos sai igual ao arquivo, byte a byte;
//   - recuo de 1 espaço e acentos sem escape, sem quebra de linha no fim: o formato dos exemplos,
//     que o JSON.stringify(v, null, 1) repete;
//   - o que fica fora do JSON (tipo modelo ou turma, modelo de origem, seção 3.3; datas fixadas à
//     mão, 7.4) nunca sai: toda chave fora do esquema é descartada e listada em `removidos`;
//   - limpeza de texto e regras de vazio e pendente da seção 5.0 (uma linha nos campos "texto" e
//     "seleção" do catálogo; os campos que saem "A preencher" também vêm do catálogo), prefixo
//     do perfil (5.4), acréscimos ao conteúdo da ementa (5.5), status na grafia da lista
//     fechada, inteiros sem parte decimal e logo_path null fora da cópia do gerador (5.1);
//   - com opcoes.tipo 'modelo' (3.3, proposta da especificação, ainda em aberto na seção 10,
//     item 7), os campos de OFERTA vazios ou "A preencher" (fora a modalidade) saem "Definido no
//     plano da turma", e as datas de encontro, "Definida no plano da turma". Sem tipo, ficam como
//     estão.
// importarJson(texto, contexto) segue a 7.5: lê o texto (BOM fora, erro de sintaxe com linha e
// coluna; textoJson.mjs), normaliza texto (5.0), perfil (5.4), tempo (5.8: regravado pelas
// durações, do 0h00 em diante), status e logo_path, confere inteiros e esquema (V16), recusa
// Capacidades Técnicas (V25), confere a UC e os campos calculados (fora o tempo, já regravado) e,
// aceito o arquivo, compara com o cadastro sem aplicar nada (3.2).
//
// O gerador lê o arquivo com open(..., encoding="utf-8") e json.load (l.1631-1632): recusa o BOM e
// aceita chave repetida (fica a última). Aqui o BOM sai com aviso e a chave repetida recusa o
// arquivo, porque um dos valores se perderia calado e a ida e volta não daria o mesmo JSON.
import esquemaPlano from './esquemaPlano.mjs';
import { validarEsquema, verificarInteiros } from './esquema.mjs';
import { calcularEncontros, conferirCalculados, normalizarTempo, temposEsperados } from './calculos.mjs';
import { CAMPOS, porCaminho, porOrigem } from './catalogo.mjs';
import {
    LIMITE_PROFUNDIDADE, copiarParaJson as copiar, ehObjeto, exigirProfundidade, lerData, lista, mensagemProfundidade,
    profundidade, temChave as tem,
} from './comum.mjs';
import { NumeroDecimal, TEXTO_PENDENTE, escreverEnfase, limparTexto, pendente, stripPython } from './texto.mjs';
import { erroDeSintaxe, examinarTextoJson, lerEntrada } from './textoJson.mjs';

const DEFS = esquemaPlano.$defs;

// Recuo dos dois exemplos da especificação (json.dumps com indent=1).
export const INDENTACAO = 1;

// 5.4: o gerador não põe rótulo no parágrafo do perfil; o iClass exporta com este prefixo.
export const PREFIXO_PERFIL = 'Perfil esperado: ';

// 5.1 e 7.2: lista fechada de meta.status, tirada do esquema.
export const STATUS = Object.freeze([...esquemaPlano.properties.meta.properties.status.enum]);

// 5.5: os acréscimos ao conteúdo da ementa (campo da tela) vão num item de estrategias_desafiadoras.
export const PREFIXO_ACRESCIMOS = 'Acréscimos ao conteúdo da ementa (decisão do docente): ';

// 3.3: valor dos campos de OFERTA e das datas de encontro no plano-modelo.
export const DEFINIDO_NA_TURMA = 'Definido no plano da turma';
export const DEFINIDA_NA_TURMA = 'Definida no plano da turma';

// 5.10: o valor pendente da regra institucional sem norma do cliente configurada.
export const REGRA_INSTITUCIONAL_PENDENTE = 'A preencher conforme norma do cliente (média, pesos, frequência mínima)';

// ---------------------------------------------------------------- utilitários

// Igualdade da importação (cadastro x arquivo): 4.0 e 4 são o mesmo número, chave com undefined
// não conta. Diferente da dos campos calculados (calculos.mjs) e da do esquema.
function iguais(a, b) {
    const x = a instanceof NumeroDecimal ? a.valor : a;
    const y = b instanceof NumeroDecimal ? b.valor : b;
    if (x === y) return true;
    if (Array.isArray(x) || Array.isArray(y)) {
        return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((item, i) => iguais(item, y[i]));
    }
    if (!ehObjeto(x) || !ehObjeto(y)) return false;
    const kx = Object.keys(x).filter(k => x[k] !== undefined);
    const ky = Object.keys(y).filter(k => y[k] !== undefined);
    return kx.length === ky.length && kx.every(k => tem(y, k) && iguais(x[k], y[k]));
}

// ['sas', 0, 'aulas', 1, 'n'] -> "sas[0].aulas[1].n", o formato de conferirCalculados.
function caminhoTexto(caminho) {
    return caminho.reduce((s, parte) => {
        if (typeof parte === 'number') return `${s}[${parte}]`;
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(parte)) return s ? `${s}.${parte}` : parte;
        return `${s}[${JSON.stringify(parte)}]`;
    }, '');
}

const rotulo = caminho => caminho || '(raiz)';
const mostrar = v => (v === undefined || v === null ? 'nada' : JSON.stringify(copiar(v)));
const vazio = v => v === null || v === undefined || (typeof v === 'string' && stripPython(v) === '') || (Array.isArray(v) && v.length === 0);

// ---------------------------------------------------------------- esquema

// Segue o $ref local ("#/$defs/nome"). ref é o primeiro nome apontado ("textoLinha", "linhas",
// "dataEncontro"...), que diz o tipo do campo; x-origem e not ficam no nó de partida.
function abrir(bruto) {
    let no = bruto;
    let ref = null;
    for (let passos = 0; ehObjeto(no) && typeof no.$ref === 'string'; passos += 1) {
        const nome = no.$ref.replace(/^#\/\$defs\//, '');
        if (passos > 20 || !tem(DEFS, nome)) throw new Error(`Referência do esquema não encontrada: ${no.$ref}`);
        ref = ref ?? nome;
        no = DEFS[nome];
    }
    return { no: ehObjeto(no) ? no : {}, ref };
}

// Tipos aceitos no nó, inclusive nos ramos de oneOf (num_alunos: inteiro ou texto).
function tiposDe(no) {
    const tipos = new Set([].concat(no.type ?? []));
    for (const ramo of no.oneOf ?? []) for (const t of [].concat(abrir(ramo).no.type ?? [])) tipos.add(t);
    return tipos;
}

// Ordem dos dois exemplos onde ela difere da do esquema. Chave nova do esquema entra no fim.
const ORDEM_DOS_EXEMPLOS = {
    'meta.marca': ['nome_empresa', 'logo_path', 'cor_primaria', 'cor_secundaria', 'fonte', 'cor_texto_sobre_primaria',
        'cor_texto', 'cor_borda', 'cor_zebra', 'cor_linha_cabecalho', 'cor_linha_rodape', 'referencia_estrutural',
        'fonte_progressao', 'descricao_logo'],
    avaliacao: ['concepcao', 'regra_institucional', 'niveis_desempenho', 'recuperacao_continua', 'registro', 'momentos'],
};

function ordemDasChaves(no, molde) {
    const doEsquema = Object.keys(no.properties);
    const exemplo = (ORDEM_DOS_EXEMPLOS[molde] ?? []).filter(k => doEsquema.includes(k));
    return [...exemplo, ...doEsquema.filter(k => !exemplo.includes(k))];
}

// ---------------------------------------------------------------- campos (seção 5)
// "Molde" é o caminho com [] no lugar do índice: "sas[].aulas[].foco".

// Tipo "texto" ou "seleção" no catálogo (as tabelas da seção 5): uma linha só, e na limpeza (5.0)
// a quebra de linha vira espaço. Os campos de padrão fixo (IDs, datas, status, cores, sigla)
// também são de uma linha, e isso sai do próprio esquema (modoTexto).
const TIPOS_DE_UMA_LINHA = new Set(['texto', 'seleção']);
const umaLinha = molde => TIPOS_DE_UMA_LINHA.has(porCaminho(molde)?.tipo);

// Campos com valor pendente: sem conteúdo, saem "A preencher" (5.0). Vêm do catálogo (tabelas da
// seção 5): texto, texto longo, linhas, data, seleção e o inteiro que aceita texto (num_alunos), com
// Obrig. "Sim" ou "Pend." e sem semPendente. Ficam de fora o que o sistema grava (versão, status,
// datas, aprovação e histórico), a marca (5.1: nunca "A preencher"), as células das listas de
// objetos (capacidades, resultados, critérios, blocos de tempo, momentos...: só as fichas da SA,
// do encontro e da arquitetura entram) e SEM_PENDENTE_NA_EXPORTACAO.
const TIPOS_COM_PENDENTE = new Set(['texto', 'texto longo', 'linhas', 'data', 'seleção', 'inteiro']);
const FICHAS = new Set(['', 'sas[]', 'sas[].aulas[]', 'arquitetura[]']);
// "Sim" no catálogo, mas sem valor pendente: a sigla (padrão do esquema, chave da UC) e as seleções
// de lista fechada sem a opção "A preencher" (modalidade e estratégia, 5.0). Vazias, o esquema acusa (V16).
const SEM_PENDENTE_NA_EXPORTACAO = new Set(['identificacao.sigla', 'identificacao.modalidade', 'sas[].estrategia', 'arquitetura[].estrategia']);
const listaDoCampo = caminho => (caminho.includes('[]') ? caminho.slice(0, caminho.lastIndexOf('[]') + 2) : '');
const COM_PENDENTE = new Set(CAMPOS.filter(c => TIPOS_COM_PENDENTE.has(c.tipo) && /^(Sim|Pend\.)/.test(c.obrigatorio)
    && !c.semPendente && c.origem !== 'SISTEMA' && !c.caminho.startsWith('meta.marca.') && FICHAS.has(listaDoCampo(c.caminho))
    && !SEM_PENDENTE_NA_EXPORTACAO.has(c.caminho)).map(c => c.caminho));

// O valor pendente de cada campo de COM_PENDENTE: "A preencher", ou com o complemento da espec.
const PENDENTE_DO_CAMPO = { 'avaliacao.regra_institucional': REGRA_INSTITUCIONAL_PENDENTE };

// 5.12: nas linhas de aprovação, antes da decisão, o valor pendente é "".
const PENDENTE_VAZIO = new Set(['aprovacao[].nome', 'aprovacao[].data', 'aprovacao[].decisao', 'aprovacao[].ressalvas']);

// 3.3: no plano-modelo, os campos de OFERTA (fora a modalidade, que o docente escolhe) e as datas.
const OFERTA_NO_MODELO = new Set(porOrigem('OFERTA').map(c => c.caminho).filter(c => c !== 'identificacao.modalidade'));
const CAMPO_DATA_ENCONTRO = 'sas[].aulas[].data';
const CAMPO_ESTRATEGIAS = 'metodologia.estrategias_desafiadoras';

const CAMPO_PERFIL = 'diagnostico_turma.perfil_esperado';
const CAMPO_TEMPO = 'sas[].aulas[].sequencia[].tempo';
const DATAS = new Set(['data', 'dataOuPendente', 'dataEncontro']);

// Modo do limparTexto (texto.mjs): item de lista, texto de uma linha ou texto de várias linhas.
function modoTexto(molde, ref, no) {
    if (ref === 'textoLinha') return 'item';
    if (umaLinha(molde)) return 'texto';
    if (ref === 'texto' || ref === 'textoPreenchido' || ref === 'linhas') return 'textoLongo';
    return no.pattern || no.enum || no.oneOf ? 'texto' : 'textoLongo';
}

// "Rascunho para validação" é o status do piloto; os exemplos da especificação o trazem como
// "Rascunho" (introdução da especificação). Fora isso, só acento, maiúscula, espaço e "_".
const chaveStatus = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
const STATUS_POR_CHAVE = new Map([['rascunho para validacao', 'Rascunho'], ...STATUS.map(s => [chaveStatus(s), s])]);

// Status na grafia da lista fechada; valor desconhecido volta como está (o esquema acusa).
export function normalizarStatus(valor) {
    return typeof valor === 'string' ? (STATUS_POR_CHAVE.get(chaveStatus(valor)) ?? valor) : valor;
}

// 5.4: prefixo "Perfil esperado: " quando o texto ainda não começa por "Perfil esperado" (sem
// diferenciar maiúscula). Valor pendente fica como está: com o prefixo, o gerador deixaria de
// contá-lo como "A preencher" (pendente, l.103).
export function prefixarPerfil(texto) {
    if (typeof texto !== 'string' || pendente(texto)) return texto;
    const resto = texto.replace(/^\s+/, '');
    return resto.toLowerCase().startsWith('perfil esperado') ? texto : PREFIXO_PERFIL + resto;
}

// 5.5: estrategias_desafiadoras com o item dos acréscimos (um item só, com o prefixo fixo e os
// acréscimos separados por "; "). Lista vazia tira o item. Devolve uma lista nova.
export function juntarAcrescimos(estrategias, acrescimos) {
    const resto = separarAcrescimos(estrategias).estrategias;
    const itens = lista(acrescimos).filter(a => typeof a === 'string' && stripPython(a) !== '').map(a => stripPython(a));
    return itens.length ? [...resto, PREFIXO_ACRESCIMOS + itens.join('; ')] : resto;
}

// O contrário de juntarAcrescimos: { estrategias sem o item dos acréscimos, acrescimos }, para a
// tela mostrar o campo dela depois de importar.
export function separarAcrescimos(estrategias) {
    const fora = [];
    const acrescimos = [];
    for (const e of lista(estrategias)) {
        if (typeof e === 'string' && e.startsWith(PREFIXO_ACRESCIMOS)) {
            acrescimos.push(...e.slice(PREFIXO_ACRESCIMOS.length).split('; ').map(a => stripPython(a)).filter(Boolean));
        } else {
            fora.push(e);
        }
    }
    return { estrategias: fora, acrescimos };
}

// ---------------------------------------------------------------- exportação (seção 8)
const AUSENTE = Symbol('ausente');

// Trechos de ênfase da tela: [{texto, negrito, italico}] ou as tuplas de partesEnfase.
const ehTrechos = v => Array.isArray(v) && v.every(t => (ehObjeto(t) && typeof t.texto === 'string')
    || (Array.isArray(t) && typeof t[0] === 'string'));

function montar(valor, bruto, molde, caminho, ctx, obrigatorio) {
    const { no, ref } = abrir(bruto);
    if (no.properties) return montarObjeto(valor, no, molde, caminho, ctx);
    if (no.items && tiposDe(no).has('array')) return montarLista(valor, no, molde, caminho, ctx, obrigatorio);
    return montarValor(valor, no, ref, molde, ctx);
}

// Objeto na ordem do esquema. Chave opcional sem conteúdo some (5.0, "Não"); chave fora do
// esquema some e vai para removidos. O exportador não inventa objeto que o plano não tem.
function montarObjeto(valor, no, molde, caminho, ctx) {
    if (valor === undefined) return AUSENTE;
    if (!ehObjeto(valor)) return copiar(valor);
    const saida = {};
    const obrigatorias = no.required ?? [];
    for (const chave of ordemDasChaves(no, molde)) {
        // 5.1: logo_path é null no JSON guardado; o caminho só entra na cópia do gerador.
        if (molde === 'meta.marca' && chave === 'logo_path') {
            saida.logo_path = ctx.logoPath;
            continue;
        }
        const obrigatoria = obrigatorias.includes(chave);
        const v = montar(tem(valor, chave) ? valor[chave] : undefined, no.properties[chave],
            molde ? `${molde}.${chave}` : chave, [...caminho, chave], ctx, obrigatoria);
        if (v === AUSENTE || (!obrigatoria && vazio(v))) continue;
        saida[chave] = v;
    }
    for (const chave of Object.keys(valor)) {
        if (!tem(no.properties, chave) && valor[chave] !== undefined) ctx.removidos.push(caminhoTexto([...caminho, chave]));
    }
    return saida;
}

// Lista de textos: item vazio sai; obrigatória sem item sai ["A preencher"] (5.0). Lista de IDs
// ou de objetos vazia fica [] (não tem valor pendente: o esquema acusa, V16).
function montarLista(bruto, no, molde, caminho, ctx, obrigatorio) {
    const deTexto = abrir(no.items).ref === 'textoLinha';
    const valor = molde === CAMPO_ESTRATEGIAS && ctx.acrescimos ? juntarAcrescimos(bruto, ctx.acrescimos) : bruto;
    if (valor === undefined || valor === null) {
        if (!deTexto || !obrigatorio) return AUSENTE;
    } else if (!Array.isArray(valor)) {
        return copiar(valor);
    }
    const itens = (valor ?? [])
        .map((item, i) => montar(item, no.items, `${molde}[]`, [...caminho, i], ctx, true))
        .filter(item => item !== AUSENTE && !(deTexto && vazio(item)));
    return !itens.length && deTexto && obrigatorio ? [TEXTO_PENDENTE] : itens;
}

function montarValor(valor, no, ref, molde, ctx) {
    const tipos = tiposDe(no);
    let v = valor instanceof NumeroDecimal ? valor.valor : valor;
    // 5.0, tipo "inteiro": 80, nunca 80.0 nem "80".
    if (tipos.has('integer') && typeof v === 'string' && /^[0-9]+$/.test(v.trim())) v = Number(v.trim());
    if (tipos.has('string')) {
        // 5.0, ênfase: o asterisco digitado vira ∗ (U+2217) no escreverEnfase; texto que já
        // chega com asteriscos vai como está.
        if (ehTrechos(v)) v = escreverEnfase(v);
        if (typeof v === 'string') {
            v = limparTexto(v, modoTexto(molde, ref, no));
            if (molde === 'meta.status') v = normalizarStatus(v);
            if (molde === CAMPO_PERFIL) v = prefixarPerfil(v);
        }
        if (vazio(v) && PENDENTE_VAZIO.has(molde)) return '';
        if (ctx.tipo === 'modelo' && (vazio(v) || (typeof v === 'string' && pendente(v)))) {
            if (OFERTA_NO_MODELO.has(molde)) return DEFINIDO_NA_TURMA;
            if (molde === CAMPO_DATA_ENCONTRO) return DEFINIDA_NA_TURMA;
        }
        if (vazio(v) && COM_PENDENTE.has(molde)) return PENDENTE_DO_CAMPO[molde] ?? TEXTO_PENDENTE;
    }
    return v === undefined ? AUSENTE : copiar(v);
}

function montarExportacao(plano, opcoes) {
    if (!ehObjeto(plano)) throw new TypeError('A exportação recebe o plano como objeto.');
    exigirProfundidade(plano);
    const { logoPath = null, tipo, acrescimos } = ehObjeto(opcoes) ? opcoes : {};
    if (logoPath !== null && typeof logoPath !== 'string') {
        throw new TypeError('opcoes.logoPath precisa ser o caminho absoluto do logotipo (texto) ou null.');
    }
    if (tipo !== undefined && tipo !== 'modelo' && tipo !== 'turma') {
        throw new TypeError(`Tipo de plano desconhecido: ${String(tipo)} (use 'modelo' ou 'turma').`);
    }
    if (acrescimos !== undefined && !Array.isArray(acrescimos)) throw new TypeError('opcoes.acrescimos precisa ser uma lista de textos.');
    const ctx = { removidos: [], logoPath, tipo, acrescimos };
    const dados = montar(plano, esquemaPlano, '', [], ctx, true);
    return { dados, texto: JSON.stringify(dados, null, INDENTACAO), removidos: ctx.removidos };
}

/**
 * Texto JSON do plano no formato da especificação (seções 5.0, 8 e 9). opcoes (tudo opcional):
 *   logoPath    caminho absoluto do logotipo, só na cópia entregue ao gerador (5.1); sem ele,
 *               logo_path sai null;
 *   tipo        'modelo' | 'turma' (3.3): no modelo, OFERTA e datas vazias ou pendentes saem
 *               "Definido/Definida no plano da turma";
 *   acrescimos  a lista do campo da tela "Acréscimos ao conteúdo da ementa" (5.5), que entra
 *               como um item de estrategias_desafiadoras (juntarAcrescimos).
 * Plano com mais de LIMITE_PROFUNDIDADE níveis (ou circular) lança RangeError.
 */
export function exportarJson(plano, opcoes = {}) {
    return montarExportacao(plano, opcoes).texto;
}

/**
 * Igual a exportarJson, mais a conferência da V16 no que saiu: { texto, dados, removidos, valido,
 * erros }. removidos são as chaves fora do esquema que ficaram de fora; erros têm o formato dos
 * da importação (codigo "inteiro" ou "esquema", caminho, mensagem).
 */
export function prepararExportacao(plano, opcoes = {}) {
    const { dados, texto, removidos } = montarExportacao(plano, opcoes);
    const erros = [
        ...verificarInteiros(texto).map(c => erroInteiro(c, dados)),
        ...validarEsquema(dados).erros.map(erroEsquema),
    ];
    return { texto, dados, removidos, valido: erros.length === 0, erros };
}

// ---------------------------------------------------------------- importação (seção 7.5)

function erroEsquema(e) {
    const caminho = caminhoTexto(e.caminho);
    return { codigo: 'esquema', caminho, palavra: e.palavra, mensagem: `${rotulo(caminho)}: ${e.mensagem}` };
}

function erroInteiro(partes, dado) {
    const caminho = caminhoTexto(partes);
    const valor = partes.reduce((v, p) => (v === null || v === undefined ? v : v[p]), dado);
    const correcao = Number.isInteger(valor) ? `escreva ${valor}` : 'use um número inteiro';
    return {
        codigo: 'inteiro', caminho,
        mensagem: `${caminho}: número inteiro escrito com ponto decimal ou expoente; ${correcao} (seção 5.0: 80, nunca 80.0).`,
    };
}

function erroCalculado({ caminho, esperado, encontrado }, dado) {
    let mensagem = encontrado === null
        ? `${caminho}: falta no arquivo; o cálculo dá ${mostrar(esperado)}.`
        : `${caminho}: o arquivo traz ${mostrar(encontrado)}, e o cálculo dá ${mostrar(esperado)}.`;
    if (esperado === null) {
        const ide = dado.identificacao;
        const motivo = caminho === 'identificacao.encontros'
            ? calcularEncontros(ide.carga_horaria, ide.horas_por_encontro).erro
            : 'Não há valor calculável para este campo.';
        mensagem = `${caminho}: o arquivo traz ${mostrar(encontrado)}. ${motivo}`;
    }
    return { codigo: 'calculado', caminho, esperado, encontrado, mensagem };
}

const aviso = (codigo, caminho, mensagem) => ({ codigo, caminho, mensagem });

// Texto que não tem a forma "dd/mm/aaaa" fica com o esquema.
function dataExiste(texto) {
    const data = lerData(texto);
    return !data || data.existe;
}

// 7.5, "Normalização antes de validar": texto limpo como na 5.0, prefixo do perfil (5.4, como na
// exportação: a ida e volta dá o mesmo JSON) e tempo no formato canônico da 5.8. Mexe no próprio
// objeto lido (a ordem das chaves e as chaves fora do esquema ficam).
function normalizar(valor, bruto, molde, caminho, avisos) {
    const { no, ref } = abrir(bruto);
    if (no.properties) {
        if (!ehObjeto(valor)) return valor;
        for (const chave of Object.keys(no.properties)) {
            if (!tem(valor, chave)) continue;
            valor[chave] = normalizar(valor[chave], no.properties[chave], molde ? `${molde}.${chave}` : chave, [...caminho, chave], avisos);
        }
        return valor;
    }
    if (no.items) {
        if (Array.isArray(valor)) valor.forEach((item, i) => { valor[i] = normalizar(item, no.items, `${molde}[]`, [...caminho, i], avisos); });
        return valor;
    }
    if (typeof valor !== 'string') return valor;
    const onde = caminhoTexto(caminho);
    let novo = limparTexto(valor, modoTexto(molde, ref, no));
    if (novo !== valor) avisos.push(aviso('texto', onde, `${onde}: quebras de linha e caracteres de controle ajustados como na seção 5.0.`));
    if (molde === CAMPO_PERFIL && prefixarPerfil(novo) !== novo) {
        novo = prefixarPerfil(novo);
        avisos.push(aviso('perfil', onde, `${onde}: o perfil recebeu o prefixo "${PREFIXO_PERFIL}" (seção 5.4), como na exportação.`));
    }
    if (molde === CAMPO_TEMPO && normalizarTempo(novo) !== novo) {
        avisos.push(aviso('tempo', onde, `${onde}: tempo ${JSON.stringify(novo)} regravado como ${JSON.stringify(normalizarTempo(novo))} (seção 5.8).`));
        novo = normalizarTempo(novo);
    }
    if (DATAS.has(ref) && !dataExiste(novo)) avisos.push(aviso('data', onde, `${onde}: a data ${novo} não existe no calendário.`));
    return novo;
}

// 7.5, "Estado", e 5.1: status na lista fechada, "Em validação" entra como Rascunho (não há fluxo
// aberto) e logo_path é sempre null no JSON guardado (o logotipo vem da configuração do cliente).
function normalizarMeta(dado, avisos) {
    const meta = ehObjeto(dado) && ehObjeto(dado.meta) ? dado.meta : null;
    if (!meta) return;
    const status = normalizarStatus(meta.status);
    if (status !== meta.status) {
        avisos.push(aviso('status', 'meta.status', `meta.status ${JSON.stringify(meta.status)} lido como "${status}".`));
        meta.status = status;
    }
    if (status === 'Em validação') {
        meta.status = 'Rascunho';
        avisos.push(aviso('status', 'meta.status', 'O plano estava "Em validação" e entra como "Rascunho": não há fluxo de validação aberto (seção 7.5).'));
    }
    if (ehObjeto(meta.marca) && meta.marca.logo_path !== null && meta.marca.logo_path !== undefined) {
        meta.marca.logo_path = null;
        avisos.push(aviso('logo', 'meta.marca.logo_path', 'O caminho do logotipo foi descartado: o logotipo vem da configuração do cliente (seção 5.1).'));
    }
}

// 5.8 e 7.5: a duração de cada bloco é fim − início, e o tempo é regravado do 0h00 em diante, cada
// bloco começando onde o anterior terminou. Lacuna, sobreposição e começo fora de 0h00 (o gerador
// só avisa: V08) somem, com aviso. Do primeiro bloco ilegível em diante, nada muda (V08 e esquema).
function regravarTempos(dado, avisos) {
    if (!ehObjeto(dado)) return;
    lista(dado.sas).forEach((s, i) => ehObjeto(s) && lista(s.aulas).forEach((a, j) => {
        if (!ehObjeto(a) || !Array.isArray(a.sequencia)) return;
        temposEsperados(a.sequencia).forEach((tempo, k) => {
            const bloco = a.sequencia[k];
            if (typeof tempo !== 'string' || bloco.tempo === tempo) return;
            const onde = `sas[${i}].aulas[${j}].sequencia[${k}].tempo`;
            avisos.push(aviso('tempo', onde, `${onde}: tempo ${JSON.stringify(bloco.tempo)} regravado como ${JSON.stringify(tempo)} `
                + 'pelas durações, do 0h00 em diante (seção 5.8).'));
            bloco.tempo = tempo;
        });
    }));
}

// V25 (seções 6, 9 e 10.1): UC com Capacidades Técnicas ainda não é suportada. Detecta os IDs CT
// nos lugares onde o esquema põe ID de capacidade, e a chave capacidades_tecnicas.
function capacidadesTecnicas(dado) {
    const achados = [];
    if (!ehObjeto(dado)) return achados;
    const ver = (v, caminho) => {
        if (typeof v === 'string' && /^CT\d+$/.test(v)) achados.push({ id: v, caminho: caminhoTexto(caminho) });
    };
    if (tem(dado, 'capacidades_tecnicas')) achados.push({ id: null, caminho: 'capacidades_tecnicas' });
    for (const chave of ['capacidades_basicas', 'capacidades_socioemocionais', 'capacidades_tecnicas']) {
        lista(dado[chave]).forEach((c, i) => ehObjeto(c) && ver(c.id, [chave, i, 'id']));
    }
    lista(dado.arquitetura).forEach((a, i) => ehObjeto(a) && lista(a.capacidades).forEach((x, j) => ver(x, ['arquitetura', i, 'capacidades', j])));
    lista(dado.sas).forEach((s, i) => {
        if (!ehObjeto(s)) return;
        lista(s.capacidades).forEach((x, j) => ver(x, ['sas', i, 'capacidades', j]));
        lista(s.criterios).forEach((c, j) => ehObjeto(c) && ver(c.capacidade, ['sas', i, 'criterios', j, 'capacidade']));
        lista(s.aulas).forEach((a, j) => ehObjeto(a) && lista(a.capacidades).forEach((x, k) => ver(x, ['sas', i, 'aulas', j, 'capacidades', k])));
    });
    return achados;
}

// 3.2 e 7.5, "Diferenças com o cadastro": compara o arquivo com o pedaço do plano que o cadastro
// tem (só as chaves que o cadastro traz). Lista que mistura cadastro e docente (x-origem
// "...+DOCENTE", como observacoes_fonte) só precisa começar pelos itens do cadastro.
function compararCadastro(arquivo, cadastro, bruto, caminho, origem, grupo, saida) {
    if (cadastro === undefined) return;
    const { no } = abrir(bruto ?? {});
    const origemAqui = (ehObjeto(bruto) ? bruto['x-origem'] : undefined) ?? no['x-origem'] ?? origem;
    const anotar = () => saida.push({
        grupo, origem: origemAqui ?? null, caminho: caminhoTexto(caminho),
        arquivo: arquivo === undefined ? null : copiar(arquivo), cadastro: copiar(cadastro),
    });
    if (ehObjeto(cadastro)) {
        if (!ehObjeto(arquivo)) return anotar();
        for (const k of Object.keys(cadastro)) {
            // logo_path é null no JSON guardado e só ganha caminho na cópia do gerador (5.1).
            if (k === 'logo_path') continue;
            compararCadastro(tem(arquivo, k) ? arquivo[k] : undefined, cadastro[k], no.properties?.[k], [...caminho, k], origemAqui, grupo, saida);
        }
        return undefined;
    }
    if (Array.isArray(cadastro) && Array.isArray(arquivo)) {
        if (/\+DOCENTE$/.test(origemAqui ?? '')) return cadastro.every((x, i) => i < arquivo.length && iguais(x, arquivo[i])) ? undefined : anotar();
        if (cadastro.length === arquivo.length) {
            cadastro.forEach((x, i) => compararCadastro(arquivo[i], x, no.items, [...caminho, i], origemAqui, grupo, saida));
            return undefined;
        }
    }
    return iguais(arquivo, cadastro) ? undefined : anotar();
}

function divergenciasComCadastro(dado, contexto) {
    const saida = [];
    for (const grupo of ['ementa', 'planoDeCurso', 'cliente']) {
        if (ehObjeto(contexto[grupo])) compararCadastro(dado, contexto[grupo], esquemaPlano, [], undefined, grupo, saida);
    }
    // 7.5: importado como plano da turma, oferta e datas também são comparadas com a turma.
    if (contexto.tipo === 'turma' && ehObjeto(contexto.turma)) {
        const { datas, ...oferta } = contexto.turma;
        compararCadastro(dado, oferta, esquemaPlano, [], undefined, 'turma', saida);
        const origem = DEFS.aula.properties.data['x-origem'];
        let k = 0;
        dado.sas.forEach((s, i) => s.aulas.forEach((a, j) => {
            const data = Array.isArray(datas) ? datas[k] : undefined;
            k += 1;
            if (data !== undefined && data !== a.data) {
                saida.push({ grupo: 'turma', origem, caminho: `sas[${i}].aulas[${j}].data`, arquivo: a.data, cadastro: data });
            }
        }));
    }
    return saida;
}

/**
 * Importação de JSON (seção 7.5). entrada: texto do arquivo, ou os bytes em UTF-8. contexto
 * (tudo opcional): tipo ('modelo' | 'turma'); ementa, planoDeCurso, cliente e turma, cada um um
 * pedaço de plano com os dados do cadastro (turma pode trazer datas: [data do encontro 1, ...]);
 * ementa: null quer dizer "UC não cadastrada"; estrategias: lista do cliente.
 *
 * Sem a ementa no contexto (ou sem a sigla nela), a UC não é conferida: o arquivo pode ser aceito,
 * com o aviso 'uc'. A rota do servidor passa a ementa do cadastro (ou null, UC não cadastrada).
 *
 * Devolve { plano, erros, avisos, divergencias, atualizacao, bloqueado, acrescimos }. Com erro, a
 * importação é recusada: plano null. acrescimos é o campo da tela "Acréscimos ao conteúdo da
 * ementa" (5.5), separado do item de estrategias_desafiadoras (que fica no plano). Cada erro e aviso é { codigo, caminho, mensagem } (mais linha, coluna e
 * posicao no erro de sintaxe; palavra no de esquema; esperado e encontrado no de cálculo). Códigos
 * de erro: utf8, json (também o arquivo fundo demais), chave_repetida, inteiro, V25, esquema, uc,
 * calculado. divergencias: [{
 * grupo, origem, caminho, arquivo, cadastro }], nada aplicado; atualizacao diz o que a tela oferece
 * (3.2): 'aplicar' ("Aplicar atualização"), 'novaVersao' (plano aprovado) ou null.
 */
export function importarJson(entrada, opcoesContexto = {}) {
    const contexto = opcoesContexto ?? {};
    if (contexto.tipo !== undefined && contexto.tipo !== 'modelo' && contexto.tipo !== 'turma') {
        throw new TypeError(`Tipo de plano desconhecido: ${String(contexto.tipo)} (use 'modelo' ou 'turma').`);
    }
    const erros = [];
    const avisos = [];
    const resultado = plano => ({ plano, erros, avisos, divergencias: [], atualizacao: null, bloqueado: false, acrescimos: [] });
    const lido = lerEntrada(entrada);
    if (lido.erro) {
        erros.push(lido.erro);
        return resultado(null);
    }
    let texto = lido.texto;
    if (texto.charCodeAt(0) === 0xfeff) {
        texto = texto.slice(1);
        avisos.push(aviso('bom', '', 'O arquivo começava com a marca de UTF-8 (BOM), que foi retirada: o gerador recusa arquivo com BOM.'));
    }
    let dado;
    try {
        dado = JSON.parse(texto);
    } catch (e) {
        erros.push(erroDeSintaxe(texto, e));
        return resultado(null);
    }
    if (profundidade(dado) > LIMITE_PROFUNDIDADE) {
        erros.push({ codigo: 'json', caminho: '', mensagem: mensagemProfundidade() });
        return resultado(null);
    }
    for (const partes of examinarTextoJson(texto).repetidas) {
        const caminho = caminhoTexto(partes);
        erros.push({ codigo: 'chave_repetida', caminho, mensagem: `${caminho}: campo repetido no mesmo objeto; só um dos valores seria guardado.` });
    }
    for (const partes of verificarInteiros(texto)) erros.push(erroInteiro(partes, dado));
    dado = normalizar(dado, esquemaPlano, '', [], avisos);
    normalizarMeta(dado, avisos);
    regravarTempos(dado, avisos);

    const tecnicas = capacidadesTecnicas(dado);
    if (tecnicas.length) {
        const ids = [...new Set(tecnicas.map(t => t.id).filter(Boolean))];
        erros.push({
            codigo: 'V25', caminho: tecnicas[0].caminho, ids, caminhos: tecnicas.map(t => t.caminho),
            mensagem: `UC com Capacidades Técnicas${ids.length ? ` (${ids.join(', ')})` : ''}: ainda não suportada (V25, seção 10).`,
        });
    }
    // O erro de padrão do esquema num ID CT repete a V25.
    const lugaresCt = new Set(tecnicas.map(t => t.caminho));
    for (const e of validarEsquema(dado).erros.map(erroEsquema)) {
        if (!(e.palavra === 'pattern' && lugaresCt.has(e.caminho))) erros.push(e);
    }
    const sigla = ehObjeto(dado) && ehObjeto(dado.identificacao) ? dado.identificacao.sigla : undefined;
    const siglaDoCadastro = ehObjeto(contexto.ementa) && ehObjeto(contexto.ementa.identificacao) ? contexto.ementa.identificacao.sigla : undefined;
    if (tem(contexto, 'ementa') && !ehObjeto(contexto.ementa)) {
        erros.push({ codigo: 'uc', caminho: 'identificacao.sigla', mensagem: `A UC ${mostrar(sigla)} não está no cadastro: cadastre a UC com a mesma sigla antes de importar (seção 7.5).` });
    } else if (siglaDoCadastro !== undefined && siglaDoCadastro !== sigla) {
        erros.push({ codigo: 'uc', caminho: 'identificacao.sigla', mensagem: `O arquivo é da UC ${mostrar(sigla)}, e a ementa do cadastro é da UC ${mostrar(siglaDoCadastro)}.` });
    } else if (siglaDoCadastro === undefined) {
        avisos.push(aviso('uc', 'identificacao.sigla', `A UC ${mostrar(sigla)} não foi conferida com o cadastro: falta a ementa com a sigla `
            + 'no contexto da importação (seção 7.5).'));
    }
    // O tempo dos blocos já foi regravado pelas durações (regravarTempos): o que sobra é bloco
    // ilegível, que é da V08 e do esquema, não da conferência dos calculados (7.5).
    if (ehObjeto(dado)) {
        for (const d of conferirCalculados(dado)) if (!/\.tempo$/.test(d.caminho)) erros.push(erroCalculado(d, dado));
    }
    if (erros.length) return resultado(null);

    // Aceito: avisos do estado, da lista de estratégias e das diferenças com o cadastro.
    const saida = resultado(dado);
    saida.acrescimos = separarAcrescimos(dado.metodologia?.estrategias_desafiadoras).acrescimos;
    if (Array.isArray(contexto.estrategias)) {
        dado.sas.forEach((s, i) => {
            if (!contexto.estrategias.includes(s.estrategia)) {
                avisos.push(aviso('estrategia', `sas[${i}].estrategia`, `${s.id}: a estratégia ${JSON.stringify(s.estrategia)} não está na lista do cliente; o valor foi mantido.`));
            }
        });
    }
    saida.bloqueado = dado.meta.status === 'Aprovado';
    if (saida.bloqueado) avisos.push(aviso('aprovado', 'meta.status', 'Plano importado como Aprovado: fica bloqueado, e editar abre uma nova versão (seção 7.5).'));
    saida.divergencias = divergenciasComCadastro(dado, contexto);
    if (saida.divergencias.length) {
        saida.atualizacao = saida.bloqueado ? 'novaVersao' : 'aplicar';
        const n = saida.divergencias.length;
        avisos.push(aviso('cadastro', '', saida.bloqueado
            ? `O arquivo difere do cadastro em ${n} campo(s). Plano aprovado: abra uma nova versão para aplicar a atualização (seção 3.2).`
            : `O arquivo difere do cadastro em ${n} campo(s). A tela mostra as diferenças e oferece "Aplicar atualização" (seção 3.2).`));
    }
    return saida;
}
