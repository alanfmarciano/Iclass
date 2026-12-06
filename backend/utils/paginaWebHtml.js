// HTML da página web isolada (fase 4, AG9c, rodada 3): o que o servidor faz em todo .html e
// .htm antes de entregar, para a guarda (paginaWebGuarda.js) ser de verdade o primeiro
// programa da página, sem depender de adivinhar como o navegador lê o começo do arquivo.
//
// 1. Codificação: o cabeçalho sempre leva o charset (o navegador nunca adivinha, e o <meta>
//    não vale mais que ele). Vale o BOM (UTF-8 ou UTF-16); sem BOM, o charset que o <meta>
//    declara, se for de CODIFICACOES_SEM_ESTADO (os bytes 0x00-0x7F são sempre ASCII nelas,
//    então a guarda, que é só ASCII, nunca vira outra coisa). O ISO-2022-JP (com estado: um
//    ESC$B transforma o ASCII seguinte em outro texto) é convertido para UTF-8 aqui; sem
//    conversor, a página sai sem programa. Sem declaração (ou com uma que o navegador não
//    conhece), UTF-8 quando os bytes são UTF-8 válidos e windows-1252 quando não são.
// 2. Começo do arquivo reescrito: só o <!doctype> fica antes da guarda. Espaço, comentário,
//    <?...?> e <!...> antes do primeiro elemento saem (o navegador nunca os vê), então um
//    comentário que o navegador fecharia mais cedo ('<!-->', '<!--->', '--!>') não esconde
//    a guarda nem põe um <script> da página antes dela. Um <!doctype> fora do ASCII vira
//    '<!DOCTYPE html>'.
// 3. Marcação estática que a guarda não alcança (o leitor de HTML cria esses elementos sem
//    passar por programa nenhum):
//    - '<iframe', '<frame', '<fencedframe' e '<portal' viram '<x-iframe'... em qualquer
//      lugar do arquivo (um quadro srcdoc roda programa sem a guarda; quadro com endereço
//      já não abre pela CSP);
//    - '<link' vira '<x-link' quando a tag não segue a forma estrita (atributos separados
//      por espaço, valores sem '<' nem '>') ou quando o rel tem palavra fora de
//      REL_PERMITIDOS ou qualquer coisa além de letras, '-' e espaço (sem '&#...;'). Assim
//      não sai <link rel="prerender"> nem "next", "prefetch", "preconnect"...
//    Isso vale também dentro de <script>, comentário e texto: em vez de adivinhar o contexto,
//    toda ocorrência é conferida (um texto que só menciona '<iframe' perde a tag, nada mais).
'use strict';

const { GUARD_TAG, REL_PERMITIDOS } = require('./paginaWebGuarda.js');

// Nomes canônicos (os do TextDecoder, os mesmos do navegador) das codificações em que um byte
// 0x00-0x7F é sempre o caractere ASCII, qualquer que seja o byte anterior.
const CODIFICACOES_SEM_ESTADO = new Set([
    'utf-8', 'ibm866', 'iso-8859-2', 'iso-8859-3', 'iso-8859-4', 'iso-8859-5', 'iso-8859-6',
    'iso-8859-7', 'iso-8859-8', 'iso-8859-8-i', 'iso-8859-10', 'iso-8859-13', 'iso-8859-14',
    'iso-8859-15', 'iso-8859-16', 'koi8-r', 'koi8-u', 'macintosh', 'windows-874',
    'windows-1250', 'windows-1251', 'windows-1252', 'windows-1253', 'windows-1254',
    'windows-1255', 'windows-1256', 'windows-1257', 'windows-1258', 'x-mac-cyrillic',
    'gbk', 'gb18030', 'big5', 'euc-jp', 'euc-kr', 'shift_jis',
]);
const META_CHARSET = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9._:-]{1,40})/i;
const META_SCAN_BYTES = 2048;

// O nome canônico de um rótulo de codificação, ou null (o navegador não conhece).
function canonicalEncoding(label) {
    try {
        return new TextDecoder(String(label)).encoding;
    } catch (error) {
        return null;
    }
}

function isUtf8(buffer) {
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return true;
    } catch (error) {
        return false;
    }
}

// Como ler e reescrever os bytes: { bom, mode: 'bytes'|'utf16le'|'utf16be'|'decode', charset,
// decodeAs }. 'bytes': o texto é lido byte a byte (latin1) e volta igual, só com as trocas
// em ASCII; 'utf16*': decodifica e codifica de novo em UTF-16; 'decode': decodifica com
// decodeAs e sai em UTF-8.
function encodingPlan(buffer) {
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return { bom: 3, mode: 'bytes', charset: 'utf-8' };
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return { bom: 2, mode: 'utf16le', charset: 'utf-16le' };
    if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return { bom: 2, mode: 'utf16be', charset: 'utf-16be' };
    const declared = META_CHARSET.exec(buffer.subarray(0, META_SCAN_BYTES).toString('latin1'));
    const canonical = declared ? canonicalEncoding(declared[1]) : null;
    // 'utf-16' num <meta> vale como UTF-8 para o navegador (os bytes já foram lidos como ASCII).
    if (canonical === 'utf-16le' || canonical === 'utf-16be') return { bom: 0, mode: 'bytes', charset: 'utf-8' };
    if (canonical && CODIFICACOES_SEM_ESTADO.has(canonical)) return { bom: 0, mode: 'bytes', charset: canonical };
    if (canonical) return { bom: 0, mode: 'decode', charset: 'utf-8', decodeAs: canonical };
    return { bom: 0, mode: 'bytes', charset: isUtf8(buffer) ? 'utf-8' : 'windows-1252' };
}

function swapPairs(buffer) {
    const even = buffer.length - (buffer.length % 2);
    const out = Buffer.from(buffer);
    out.subarray(0, even).swap16();
    return out;
}

// ------------------------------------------------------------------ começo do arquivo

// Um pedaço do começo: espaço, comentário (até o primeiro '-->' ou o fim), <!doctype>, outro
// <!...> ou <?...?> (até o primeiro '>' ou o fim).
const PROLOG_PIECE = /[\t\n\f\r ]+|<!--[\s\S]*?(?:-->|$)|(<![Dd][Oo][Cc][Tt][Yy][Pp][Ee][^>]*(?:>|$))|<[!?][^>]*(?:>|$)/y;
const ASCII_DOCTYPE = /^<!doctype[\t\n\f\r\x20-\x3d\x3f-\x7e]*>$/i;

// { doctype, rest }: o <!doctype> que fica (ou '') e o texto do primeiro elemento em diante.
function splitProlog(text) {
    let at = 0;
    let doctype = null;
    for (;;) {
        PROLOG_PIECE.lastIndex = at;
        const match = PROLOG_PIECE.exec(text);
        if (!match || !match[0].length) break;
        if (match[1] && doctype === null) doctype = match[1];
        at += match[0].length;
    }
    let kept = '';
    if (doctype !== null) kept = ASCII_DOCTYPE.test(doctype) ? doctype : '<!DOCTYPE html>';
    return { doctype: kept, rest: text.slice(at) };
}

// ------------------------------------------------------------------ marcação estática

const FRAME_TAG = /<(\/?)(iframe|frame|fencedframe|portal)/gi;
const LINK_OPEN = /<link(?=[\t\n\f\r />]|$)/gi;
// A tag <link ...> na forma estrita, a partir do '<'.
const LINK_STRICT = /<link((?:[\t\n\f\r ]+[A-Za-z_:][-A-Za-z0-9_:.]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"<>]*"|'[^'<>]*'|[^\t\n\f\r "'<>=`]+))?)*)[\t\n\f\r ]*\/?>/iy;
const LINK_ATTRIBUTE = /([A-Za-z_:][-A-Za-z0-9_:.]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"<>]*)"|'([^'<>]*)'|([^\t\n\f\r "'<>=`]+)))?/g;
const REL_ALLOWED = new Set(REL_PERMITIDOS);

function relAllowed(value) {
    if (!/^[A-Za-z\t\n\f\r -]*$/.test(value)) return false;
    return value.split(/[\t\n\f\r ]+/).filter(Boolean).every(word => REL_ALLOWED.has(word.toLowerCase()));
}

// A tag <link> que começa em 'at' pode ficar?
function linkAllowed(text, at) {
    LINK_STRICT.lastIndex = at;
    const match = LINK_STRICT.exec(text);
    if (!match) return false;
    for (const attribute of match[1].matchAll(LINK_ATTRIBUTE)) {
        if (attribute[1].toLowerCase() !== 'rel') continue;
        if (!relAllowed(attribute[2] ?? attribute[3] ?? attribute[4] ?? '')) return false;
    }
    return true;
}

function neutralizeStaticMarkup(text) {
    let out = text.replace(FRAME_TAG, '<$1x-$2');
    const cuts = [];
    for (const match of out.matchAll(LINK_OPEN)) if (!linkAllowed(out, match.index)) cuts.push(match.index);
    for (let index = cuts.length - 1; index >= 0; index -= 1) out = `${out.slice(0, cuts[index] + 1)}x-${out.slice(cuts[index] + 1)}`;
    return out;
}

function transform(text) {
    const { doctype, rest } = splitProlog(text);
    return doctype + GUARD_TAG + neutralizeStaticMarkup(rest);
}

// O HTML pronto para servir: { buffer, charset } ou null (não deu para converter: sai sem
// programa).
function prepareHtml(buffer) {
    const plan = encodingPlan(buffer);
    const body = buffer.subarray(plan.bom);
    const bom = buffer.subarray(0, plan.bom);
    if (plan.mode === 'bytes') {
        return { buffer: Buffer.concat([bom, Buffer.from(transform(body.toString('latin1')), 'latin1')]), charset: plan.charset };
    }
    if (plan.mode === 'utf16le' || plan.mode === 'utf16be') {
        const le = plan.mode === 'utf16be' ? swapPairs(body) : body;
        let out = Buffer.from(transform(le.toString('utf16le')), 'utf16le');
        if (plan.mode === 'utf16be') out = swapPairs(out);
        return { buffer: Buffer.concat([bom, out]), charset: plan.charset };
    }
    let text;
    try {
        text = new TextDecoder(plan.decodeAs).decode(body);
    } catch (error) {
        return null;
    }
    return { buffer: Buffer.from(transform(text), 'utf8'), charset: 'utf-8' };
}

module.exports = {
    CODIFICACOES_SEM_ESTADO,
    encodingPlan,
    neutralizeStaticMarkup,
    prepareHtml,
    splitProlog,
};
