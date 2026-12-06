// Motor do Plano de Ensino: a fachada que a tela (Vite importa ESM) e o servidor (CommonJS carrega
// com await import()) usam. Reexporta o que os dois chamam e junta as duas conferências da seção 6
// da especificação numa só, conferirPlano:
//   - V01 a V15 como o gerador do Word faz (conferenciaGerador.mjs): mesmas mensagens, mesma
//     ordem e as 15 linhas da tabela de validação (critério de aceite 3);
//   - V16 a V28, as regras do iClass (regrasIclass.mjs), que o gerador não tem.
// Funções puras, como o resto do motor: o que depende de fora (se o arquivo do logo existe, o
// texto do arquivo, o tipo do plano, o período da turma, a ementa, o mapa de IDs) entra por
// `contexto`. Detalhes e exemplos de uso: LEIAME.md desta pasta.
import { LINHAS_TABELA, codigoSaida, conferirComoGerador } from './conferenciaGerador.mjs';
import { bloqueiosDe, conferirRegrasIclass } from './regrasIclass.mjs';
import { pendente } from './texto.mjs';

export { ArvoreK, criarArvoreK, numerarConhecimentos } from './arvoreK.mjs';
export {
    CABECALHO_ARQUITETURA, calcularEncontros, calcularPlano, calcularPlanoComMapa, conferirCalculados,
    linhaArquitetura, matrizesRastreabilidade, normalizarTempo, notaValidacao, previaConhecimentos,
    registroConsolidacao, tabelaArquitetura,
} from './calculos.mjs';
export { LINHAS_TABELA, codigoSaida, conferirComoGerador } from './conferenciaGerador.mjs';
export { PALAVRAS_CONHECIDAS, prepararEsquema, validarEsquema, verificarInteiros } from './esquema.mjs';
export { default as esquemaPlano } from './esquemaPlano.mjs';
export {
    INDENTACAO, PREFIXO_PERFIL, STATUS, exportarJson, importarJson, normalizarStatus, prefixarPerfil,
    prepararExportacao,
} from './importarExportar.mjs';
export { BLOQUEIOS, NIVEIS, REGRAS, bloqueiosDe, conferirRegrasIclass } from './regrasIclass.mjs';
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
const EXCECOES_DO_GERADOR = new Set(['TypeError', 'KeyError', 'AttributeError', 'ValueError', 'IndexError', 'RecursionError']);

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 5.1: o JSON guardado tem logo_path null e só a cópia que vai ao gerador recebe o caminho do
// cadastro do cliente. Com contexto.logoPath, a conferência V13 olha essa cópia, como o Word.
function copiaParaOGerador(plano, logoPath) {
    if (logoPath === undefined || !ehObjeto(plano) || !ehObjeto(plano.meta) || !ehObjeto(plano.meta.marca)) return plano;
    return { ...plano, meta: { ...plano.meta, marca: { ...plano.meta.marca, logo_path: logoPath } } };
}

// O gerador pararia com Traceback (f3_encontros_string, l_sem_id_criterio) ou não terminaria (IDs
// de conhecimento repetidos em ciclo). O item fica na V16 porque, como ela, impede gerar o Word e
// enviar, e porque nesses casos o esquema também recusa o plano.
function itemDaExcecao(e) {
    const motivo = e.name === 'RecursionError'
        ? 'a árvore de conhecimentos tem IDs repetidos que formam um ciclo, e o gerador não terminaria'
        : 'há um campo com tipo ou formato que o gerador não sabe ler';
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

/**
 * Conferência completa do plano (seção 6), para o painel da tela e para o servidor antes de
 * gerar o Word, enviar ou aprovar. contexto (tudo opcional):
 *   logoExiste(caminho)  se o arquivo do logo existe (V13; padrão: não existe)
 *   logoPath             caminho do logo do cadastro, posto na cópia do gerador (5.1; V13)
 *   textoJson            texto do arquivo, para achar inteiros escritos 80.0 (V16)
 *   tipo | tipoPlano     'modelo' | 'turma' (V17, V23, V24)
 *   periodo, limiteHorasPorDia, ementa, mapaIds, etapa   (regrasIclass.mjs: V18, V23, V25, V27, V28)
 *
 * Devolve {
 *   errosGraves  itens de nível 'erro', 'erro_enviar' (V17) e 'erro_aprovar' (V24);
 *   avisos       itens de nível 'aviso';
 *   pendencias   V13, V14 e V15 (gravidade "Pendência"), com os campos em `caminhos`;
 *   tabela       as 15 linhas do gerador { item, resultado, situacao, regras } ([] se ele parou);
 *   notaFinal    a nota embaixo da tabela no Word (null se o gerador parou);
 *   porRegra     { V01: [...], ..., V28: [...] }, todos os itens de cada regra;
 *   bloqueios    { gerarWord, enviar, aprovar }: os itens que impedem cada ação;
 *   podeGerarWord, podeEnviar, podeAprovar;
 *   gerador      { erros, avisos, cobertura, codigoSaida, excecao }: o relatório do gerador,
 *                literal (cobertura null e excecao com a classe do Python se ele parou).
 * }
 * Cada item: { regra, nivel, mensagem, caminho, conferencia: 'gerador' | 'iclass', caminhos? }.
 * O caminho tem o formato "sas[0].aulas[2].data", para a tela levar ao campo.
 */
export function conferirPlano(plano, contexto = {}) {
    const ctx = ehObjeto(contexto) ? contexto : {};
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
        resultado.tabela.forEach((linha, i) => {
            tabela.push({ ...linha, regras: [...(LINHAS_TABELA[i]?.regras ?? [])] });
            if (linha.item === 'Aprovação' && linha.situacao === 'Pendente') itens.push(itemV15(plano, linha));
        });
    }
    for (const r of conferirRegrasIclass(plano, ctx)) itens.push({ ...r, conferencia: 'iclass' });

    // A mesma mensagem no mesmo campo só uma vez.
    const vistos = new Set();
    const unicos = itens.filter((x) => {
        const chave = `${x.regra}\u0000${x.caminho}\u0000${x.mensagem}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
    });

    const porRegra = Object.fromEntries(REGRAS_DA_ESPEC.map((r) => [r, []]));
    for (const x of unicos) (porRegra[x.regra] ??= []).push(x);
    const bloqueios = {
        gerarWord: bloqueiosDe('gerarWord', unicos),
        enviar: bloqueiosDe('enviar', unicos),
        aprovar: bloqueiosDe('aprovar', unicos),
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
            codigoSaida: codigoSaida(resultado ?? excecao),
            excecao: excecao ? excecao.name : null,
        },
    };
}
