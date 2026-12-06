// Motor do Plano de Ensino: a fachada que a tela (Vite importa ESM) e o servidor (CommonJS carrega
// com await import()) usam. Reexporta o que os dois chamam e junta as duas conferências da seção 6
// da especificação numa só, conferirPlano:
//   - V01 a V15 como o gerador do Word faz (conferenciaGerador.mjs): mesmas mensagens, mesma
//     ordem e as 15 linhas da tabela de validação (critério de aceite 3);
//   - V16 a V28, as regras do iClass (regrasIclass.mjs), que o gerador não tem.
// Funções puras, como o resto do motor: o que depende de fora (se o arquivo do logo existe, o
// texto do arquivo, o tipo do plano, o período da turma, a ementa, o mapa de IDs) entra por
// `contexto`. Detalhes e exemplos de uso: LEIAME.md desta pasta.
import { LIMITE_PROFUNDIDADE, ehObjeto, mensagemProfundidade, profundidade } from './comum.mjs';
import { LINHAS_TABELA, codigoSaida, conferirComoGerador } from './conferenciaGerador.mjs';
import { bloqueiosDe, conferirRegrasIclass, linhasPendentes } from './regrasIclass.mjs';
import { comCacheDeEnfase, pendente } from './texto.mjs';

export { ArvoreK, criarArvoreK, numerarConhecimentos } from './arvoreK.mjs';
export {
    CABECALHO_ARQUITETURA, calcularEncontros, calcularPlano, calcularPlanoComMapa, conferirCalculados,
    linhaArquitetura, matrizesRastreabilidade, normalizarTempo, notaValidacao, periodoDasDatas, previaConhecimentos,
    registroConsolidacao, tabelaArquitetura,
} from './calculos.mjs';
export { LINHAS_TABELA, codigoSaida, conferirComoGerador } from './conferenciaGerador.mjs';
export { PALAVRAS_CONHECIDAS, prepararEsquema, validarEsquema, verificarInteiros } from './esquema.mjs';
export { default as esquemaPlano } from './esquemaPlano.mjs';
export {
    DEFINIDA_NA_TURMA, DEFINIDO_NA_TURMA, INDENTACAO, PREFIXO_ACRESCIMOS, PREFIXO_PERFIL, REGRA_INSTITUCIONAL_PENDENTE, STATUS,
    exportarJson, importarJson, juntarAcrescimos, normalizarStatus, prefixarPerfil, prepararExportacao, separarAcrescimos,
} from './importarExportar.mjs';
export { LIMITE_PROFUNDIDADE } from './comum.mjs';
export { BLOQUEIOS, NIVEIS, REGRAS, bloqueiosDe, conferirRegrasIclass, linhasPendentes } from './regrasIclass.mjs';
export {
    ASTERISCO_TEXTO, MARCA_OBRIGATORIAS, MARCA_PADRAO, NumeroDecimal, TEXTO_PENDENTE, escreverEnfase,
    lerEnfase, limparTexto, marcaEfetiva, normalizarSegmentos, partesEnfase, pendente, tempoCanonico,
} from './texto.mjs';
// Operações da 5.14 e catálogo de campos da seção 5: muitas funções, por isso em grupo
// (operacoes.reordenarSas(plano, args), catalogo.porCaminho('sas[0].titulo')).
export * as catalogo from './catalogo.mjs';
export * as operacoes from './operacoes.mjs';

// Todas as regras da seção 6, na ordem: porRegra sempre traz as 28 chaves.
export const REGRAS_DA_ESPEC = Object.freeze(Array.from({ length: 28 }, (_, i) => `V${String(i + 1).padStart(2, '0')}`));
const DO_GERADOR = new Set(REGRAS_DA_ESPEC.slice(0, 15));
// Gravidade "Pendência" da seção 6 (V13 logotipo, V14 campos a preencher, V15 aprovação): não
// bloqueiam nenhuma ação; a coordenação vê a lista antes de aprovar (seção 10).
const PENDENCIA = new Set(['V13', 'V14', 'V15']);
const NIVEIS_GRAVES = new Set(['erro', 'erro_enviar', 'erro_aprovar']);
// Classes do Python que conferirComoGerador lança onde o gerador pararia com Traceback (código 1,
// sem Word). Outra exceção é defeito do motor e sobe.
const EXCECOES_DO_GERADOR = new Set(['TypeError', 'KeyError', 'AttributeError', 'ValueError', 'IndexError', 'RecursionError',
    'OverflowError', 'MemoryError']);

// 5.1: o JSON guardado tem logo_path null e só a cópia que vai ao gerador recebe o caminho do
// cadastro do cliente. Com contexto.logoPath, a conferência V13 olha essa cópia, como o Word.
function copiaParaOGerador(plano, logoPath) {
    if (logoPath === undefined || !ehObjeto(plano) || !ehObjeto(plano.meta) || !ehObjeto(plano.meta.marca)) return plano;
    return { ...plano, meta: { ...plano.meta, marca: { ...plano.meta.marca, logo_path: logoPath } } };
}

// O gerador pararia com Traceback (f3_encontros_string, l_sem_id_criterio) ou não terminaria (IDs
// de conhecimento repetidos em ciclo). O item fica na V16 porque, como ela, impede gerar o Word e
// enviar, e porque nesses casos o esquema também recusa o plano.
const MOTIVO_DA_EXCECAO = {
    RecursionError: 'a árvore de conhecimentos tem IDs repetidos que formam um ciclo, e o gerador não terminaria',
    OverflowError: 'há um número grande demais para o gerador (encontros, carga infinita ou logo_path inteiro)',
    MemoryError: `o nº de encontros passa de qualquer UC real, e o gerador montaria uma lista desse tamanho`,
};
function itemDaExcecao(e) {
    const motivo = MOTIVO_DA_EXCECAO[e.name] ?? 'há um campo com tipo ou formato que o gerador não sabe ler';
    return {
        regra: 'V16',
        nivel: 'erro',
        mensagem: `O gerador do Word não consegue conferir este plano (${e.name}): ${motivo}. Corrija os erros do `
            + 'esquema primeiro; até lá, as conferências V01 a V15 e a tabela de validação ficam sem resultado.',
        caminho: '',
        conferencia: 'gerador',
        excecao: e.name,
    };
}

// V15 só tem linha na tabela do gerador ("Aguardando: Docente; Coordenação"); o item leva às
// decisões em branco. Roda depois de conferirComoGerador, que já recusou aprovacao malformada.
function itemV15(plano, linha) {
    const caminhos = [];
    (Array.isArray(plano.aprovacao) ? plano.aprovacao : []).forEach((a, i) => {
        if (ehObjeto(a) && pendente(a.decisao ?? null)) caminhos.push(`aprovacao[${i}].decisao`);
    });
    return { regra: 'V15', nivel: 'pendencia', mensagem: linha.resultado, caminho: caminhos[0] ?? 'aprovacao', caminhos, conferencia: 'gerador' };
}

function itemDoGerador(d) {
    const nivel = d.tipo === 'erro' ? 'erro' : (PENDENCIA.has(d.regra) ? 'pendencia' : 'aviso');
    const out = { regra: d.regra, nivel, mensagem: d.mensagem, caminho: d.caminho, conferencia: 'gerador' };
    if (d.caminhos) out.caminhos = [...d.caminhos];
    return out;
}

// 7.2: o docente envia só de "Rascunho" ou "Devolvido para ajustes", e a coordenação decide só
// um plano "Em validação"; plano aprovado é só consulta (critério de aceite 11.7). Estes itens não
// são regra da seção 6 (regra 'estado', fora de porRegra): só entram nos bloqueios.
const ENVIA_DE = Object.freeze(['Rascunho', 'Devolvido para ajustes']);
function itensDoEstado(plano) {
    const status = ehObjeto(plano) && ehObjeto(plano.meta) ? plano.meta.status : undefined;
    const qual = typeof status === 'string' ? `está "${status}"` : 'não tem status';
    const fim = status === 'Aprovado' ? ' Plano aprovado é só consulta: para mudar, abra uma nova versão.' : '';
    const item = mensagem => ({ regra: 'estado', nivel: 'erro', mensagem: mensagem + fim, caminho: 'meta.status', conferencia: 'iclass' });
    return {
        enviar: ENVIA_DE.includes(status) ? []
            : [item(`O plano ${qual}: só se envia para validação um plano "Rascunho" ou "Devolvido para ajustes" (7.2).`)],
        aprovar: status === 'Em validação' ? []
            : [item(`O plano ${qual}: a coordenação só decide sobre um plano "Em validação" (7.2).`)],
    };
}

// Plano fundo demais (ou com um objeto que contém a si mesmo): as conferências descem o plano por
// recursão e estourariam a pilha. Um item V16 só, tudo bloqueado, sem rodar o gerador.
function itemFundoDemais() {
    return { regra: 'V16', nivel: 'erro', mensagem: mensagemProfundidade(), caminho: '', conferencia: 'iclass' };
}

// Junta os itens (sem repetir a mesma mensagem no mesmo campo) no resultado de conferirPlano.
function montarResultado(plano, itens, tabela, resultado, excecao) {
    const vistos = new Set();
    const unicos = itens.filter((x) => {
        const chave = `${x.regra}\u0000${x.caminho}\u0000${x.mensagem}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
    });
    const porRegra = Object.fromEntries(REGRAS_DA_ESPEC.map((r) => [r, []]));
    for (const x of unicos) (porRegra[x.regra] ??= []).push(x);
    const estado = itensDoEstado(plano);
    const bloqueios = {
        gerarWord: bloqueiosDe('gerarWord', unicos),
        enviar: [...bloqueiosDe('enviar', unicos), ...estado.enviar],
        aprovar: [...bloqueiosDe('aprovar', unicos), ...estado.aprovar],
    };
    return {
        errosGraves: unicos.filter((x) => NIVEIS_GRAVES.has(x.nivel)),
        avisos: unicos.filter((x) => x.nivel === 'aviso'),
        pendencias: unicos.filter((x) => x.nivel === 'pendencia'),
        tabela,
        notaFinal: resultado ? resultado.notaFinal : null,
        porRegra,
        bloqueios,
        podeGerarWord: bloqueios.gerarWord.length === 0,
        podeEnviar: bloqueios.enviar.length === 0,
        podeAprovar: bloqueios.aprovar.length === 0,
        gerador: {
            erros: resultado ? [...resultado.erros] : [],
            avisos: resultado ? [...resultado.avisos] : [],
            cobertura: resultado ? resultado.cobertura : null,
            codigoSaida: resultado || excecao ? codigoSaida(resultado ?? excecao) : 1,
            excecao: excecao ? excecao.name : null,
        },
    };
}

/**
 * Conferência completa do plano (seção 6), para o painel da tela e para o servidor antes de
 * gerar o Word, enviar ou aprovar. contexto (tudo opcional):
 *   logoExiste(caminho)  se o arquivo do logo existe (V13; padrão: não existe)
 *   logoPath             caminho do logo do cadastro, posto na cópia do gerador (5.1; V13)
 *   textoJson            texto do arquivo, para achar inteiros escritos 80.0 (V16)
 *   tipo | tipoPlano     'modelo' | 'turma' (V17, V23, V24)
 *   periodo, limiteHorasPorDia, ementa, mapaIds   (regrasIclass.mjs: V23, V25, V27, V28)
 *
 * Devolve {
 *   errosGraves  itens de nível 'erro', 'erro_enviar' (V17) e 'erro_aprovar' (V24);
 *   avisos       itens de nível 'aviso';
 *   pendencias   V13, V14 e V15 (gravidade "Pendência"), com os campos em `caminhos`; a V14 do
 *                gerador e, à parte (conferencia 'iclass', com `linha`), cada linha "A preencher"
 *                de um campo "linhas" que a contagem do gerador não pega (5.10);
 *   tabela       as 15 linhas do gerador { item, resultado, situacao, regras } ([] se ele parou);
 *   notaFinal    a nota embaixo da tabela no Word (null se o gerador parou);
 *   porRegra     { V01: [...], ..., V28: [...] }, todos os itens de cada regra;
 *   bloqueios    { gerarWord, enviar, aprovar }: os itens que impedem cada ação. enviar e aprovar
 *                trazem também o item do estado (regra 'estado', 7.2): só se envia de "Rascunho"
 *                ou "Devolvido para ajustes" e só se aprova "Em validação";
 *   podeGerarWord, podeEnviar, podeAprovar;
 *   gerador      { erros, avisos, cobertura, codigoSaida, excecao }: o relatório do gerador,
 *                literal (cobertura null e excecao com a classe do Python se ele parou).
 * }
 * Cada item: { regra, nivel, mensagem, caminho, conferencia: 'gerador' | 'iclass', caminhos? }.
 * O caminho tem o formato "sas[0].aulas[2].data", para a tela levar ao campo. Plano com mais de
 * LIMITE_PROFUNDIDADE níveis (ou circular) sai com um item V16 só e tudo bloqueado, sem exceção.
 */
export function conferirPlano(plano, contexto = {}) {
    const ctx = ehObjeto(contexto) ? contexto : {};
    if (profundidade(plano) > LIMITE_PROFUNDIDADE) return montarResultado(plano, [itemFundoDemais()], [], null, null);
    return comCacheDeEnfase(() => conferir(plano, ctx));
}

function conferir(plano, ctx) {
    const itens = [];
    let resultado = null;
    let excecao = null;
    try {
        const logoExiste = typeof ctx.logoExiste === 'function' ? ctx.logoExiste : undefined;
        resultado = conferirComoGerador(copiaParaOGerador(plano, ctx.logoPath), { logoExiste });
    } catch (e) {
        if (!EXCECOES_DO_GERADOR.has(e?.name)) throw e;
        excecao = e;
        itens.push(itemDaExcecao(e));
    }
    const tabela = [];
    if (resultado) {
        // O aviso do asterisco do gerador (um texto com todos os campos) é a V26, que as regras do
        // iClass dão campo a campo com a mesma lista (asteriscosSoltos): fica só a delas.
        for (const d of resultado.detalhes) if (DO_GERADOR.has(d.regra)) itens.push(itemDoGerador(d));
    }
    itens.push(...linhasPendentes(plano).map(x => ({ ...x, conferencia: 'iclass' })));
    if (resultado) {
        resultado.tabela.forEach((linha, i) => {
            tabela.push({ ...linha, regras: [...(LINHAS_TABELA[i]?.regras ?? [])] });
            if (linha.item === 'Aprovação' && linha.situacao === 'Pendente') itens.push(itemV15(plano, linha));
        });
    }
    for (const r of conferirRegrasIclass(plano, ctx)) itens.push({ ...r, conferencia: 'iclass' });
    return montarResultado(plano, itens, tabela, resultado, excecao);
}
