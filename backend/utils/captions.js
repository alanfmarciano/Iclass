// ---------------------------------------------------------------------------
// Legenda e transcrição dos vídeos da Biblioteca (fase 4, A11; CRIT-09, G2-S12 do desenho).
//
// O professor envia a legenda num arquivo .vtt ou .srt (o formato mais comum) de até
// 512 KB; ela fica dentro do item da biblioteca, já em WebVTT, o único formato que o
// <track> do navegador lê:
//   entry.legenda = { nomeArquivo, idioma: 'pt-BR', vtt, enviadaEm, trechos }
//   entry.transcricao = '<texto>'   (até 100.000 caracteres)
// Os dois campos são opcionais: o item antigo, sem eles, continua como antes (sem
// migração). A legenda vale só para o vídeo enviado ao IClass (o player é o <video> do
// IClass); o vídeo de outro site (YouTube, Vimeo) tem a legenda do próprio site e aqui
// recebe só a transcrição.
//
// Conversão (captionToVtt): o SRT e o VTT passam pelo mesmo leitor tolerante (vírgula ou
// ponto nos milésimos, hora opcional, linhas em branco a mais ou faltando entre as falas,
// fim de linha do Windows, BOM) e saem num VTT limpo, que só leva o que o <track> precisa:
// - cada fala com início e fim (fim depois do início; a fala com tempo inválido ou sem
//   texto é ignorada e contada); as falas em ordem de início;
// - no texto, só <i>, <b> e <u> ficam (sem atributo); <font> do SRT, <c>, <v>, <ruby>,
//   tempos de karaokê, os blocos {\an8} do SRT e qualquer outra tag saem; '<', '>' e '&'
//   soltos viram &lt;, &gt; e &amp; (o '-->' no meio do texto quebraria a leitura da fala);
// - só os ajustes de posição do VTT (align, line, position, size, vertical) ficam;
//   NOTE, STYLE e REGION saem.
// ---------------------------------------------------------------------------

const CAPTION_MAX_BYTES = 512 * 1024;
const TRANSCRIPT_MAX_CHARS = 100000;
const CAPTION_LANGUAGE = 'pt-BR';
const CAPTION_EXTENSIONS = Object.freeze(['.vtt', '.srt']);

// Caracteres de controle (menos tabulação e quebra de linha) não entram na legenda nem na
// transcrição.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const TIMESTAMP = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/;
const TIMING_LINE = /^\s*(\S+)\s*-->\s*(\S+)(.*)$/;
// Ajustes de posição do WebVTT que ficam (region sai junto com o bloco REGION).
const CUE_SETTING = /^(?:vertical:(?:rl|lr)|line:-?\d+(?:\.\d+)?%?(?:,(?:start|center|end))?|position:\d+(?:\.\d+)?%(?:,(?:line-left|center|line-right|auto))?|size:\d+(?:\.\d+)?%|align:(?:start|center|end|left|right))$/;
// Tags do texto da fala: <i>, <b> e <u> ficam (<em> e <strong> viram <i> e <b>); as do
// WebVTT e do HTML que aparecem em legenda (<font> do SRT, <c>, <v>, <script>...) saem. Um
// '<' seguido de outra palavra ("x<y e z>w") não é tag: fica como texto, escapado.
const KEPT_TAGS = Object.freeze({ i: 'i', b: 'b', u: 'u', em: 'i', strong: 'b' });
const DROPPED_TAGS = new Set([
    'c', 'v', 'lang', 'ruby', 'rt', 'font', 'span', 'br', 'p', 'div', 's', 'sub', 'sup', 'small', 'big', 'mark',
    'script', 'style', 'a', 'img', 'iframe', 'object', 'embed', 'svg', 'math', 'link', 'meta', 'base',
    'html', 'head', 'body', 'title', 'button', 'form', 'input', 'textarea', 'select', 'option', 'video', 'audio',
    'source', 'track', 'table', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'center',
    'q', 'blockquote', 'code', 'pre', 'hr',
]);
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9]*)(?:[\s./][^<>]*)?>|<(?:\d{1,3}:)?\d{1,2}:\d{1,2}[.,]\d{1,3}>/g;
const KNOWN_ENTITY = /^&(?:amp|lt|gt|lrm|rlm|nbsp|#\d{1,7}|#x[0-9a-fA-F]{1,6});/;

// '00:01:02,5' -> 62500 ms; null se não for um tempo.
function parseTimestamp(text) {
    const match = TIMESTAMP.exec(String(text || '').trim());
    if (!match) return null;
    const [, hours, minutes, seconds, fraction] = match;
    if (Number(minutes) > 59 || Number(seconds) > 59) return null;
    const millis = fraction ? Number(fraction.padEnd(3, '0')) : 0;
    return ((Number(hours || 0) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + millis;
}

// 62500 -> '00:01:02.500' (o formato do WebVTT, sempre com a hora).
function formatTimestamp(ms) {
    const total = Math.max(0, Math.round(Number(ms) || 0));
    const pad = (value, size = 2) => String(value).padStart(size, '0');
    const hours = Math.floor(total / 3600000);
    const minutes = Math.floor((total % 3600000) / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(total % 1000, 3)}`;
}

function escapeCueText(text) {
    return text
        .replace(/&/g, (amp, index, whole) => (KNOWN_ENTITY.test(whole.slice(index)) ? amp : '&amp;'))
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// Uma linha de texto da fala, limpa: só <i>, <b> e <u> como marcação; o resto escapado.
function cleanCueLine(line) {
    const source = String(line || '').replace(CONTROL_CHARS, '').replace(/\{\\[^}]*\}/g, '');
    const tag = new RegExp(TAG.source, 'g');
    let out = '';
    let last = 0;
    let match;
    while ((match = tag.exec(source))) {
        const name = String(match[2] || '').toLowerCase();
        // Nem tag de legenda nem de HTML: é texto (fica, escapado, com o resto).
        if (match[2] && !KEPT_TAGS[name] && !DROPPED_TAGS.has(name)) continue;
        out += escapeCueText(source.slice(last, match.index));
        if (KEPT_TAGS[name]) out += `<${match[1] ? '/' : ''}${KEPT_TAGS[name]}>`;
        last = tag.lastIndex;
    }
    out += escapeCueText(source.slice(last));
    return out.replace(/\s+$/, '');
}

// Lê as falas de um texto VTT ou SRT (o mesmo leitor para os dois).
// { cues: [{ start, end, settings, lines }], ignored, webvtt }
function parseCaptionText(text) {
    const lines = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    const webvtt = /^WEBVTT(?:[ \t]|$)/.test(lines[0] || '');
    const cues = [];
    let ignored = 0;
    let current = null;
    // Fora de uma fala: 'livre' (espera o tempo de uma fala) ou 'pular' (cabeçalho do VTT,
    // NOTE, STYLE, REGION ou fala com tempo inválido, até a próxima linha em branco).
    let mode = webvtt ? 'pular' : 'livre';
    const close = () => {
        if (current) {
            // Linha que só tem marcação (<b></b>) não conta como texto.
            const textLines = current.lines.map(cleanCueLine).filter(text => text.replace(/<\/?[ibu]>/g, '').trim());
            if (textLines.length) cues.push({ ...current, lines: textLines });
            else ignored += 1;
        }
        current = null;
    };
    lines.forEach(rawLine => {
        const line = rawLine.replace(CONTROL_CHARS, '');
        if (!line.trim()) {
            close();
            mode = 'livre';
            return;
        }
        const timing = line.includes('-->') ? TIMING_LINE.exec(line) : null;
        const start = timing ? parseTimestamp(timing[1]) : null;
        const end = timing ? parseTimestamp(timing[2]) : null;
        const validTimes = start !== null && end !== null;
        // Linha de tempo: fora de uma fala, abre a próxima (também logo depois do cabeçalho,
        // sem a linha em branco); dentro de uma fala, só um tempo de verdade abre outra (o
        // texto "Segunda --> seta" continua sendo texto).
        if (timing && (current ? validTimes : (mode === 'livre' || validTimes))) {
            if (current) {
                // Fala sem linha em branco antes (SRT mal formado): o número da fala nova
                // ficou no fim do texto da anterior.
                if (current.lines.length > 1 && /^\d+$/.test(current.lines[current.lines.length - 1].trim())) current.lines.pop();
                close();
            }
            if (!validTimes || end <= start) {
                ignored += 1;
                mode = 'pular';
                return;
            }
            const settings = String(timing[3] || '').trim().split(/\s+/).filter(token => CUE_SETTING.test(token));
            current = { start, end, settings, lines: [] };
            return;
        }
        if (current) {
            current.lines.push(line.replace(/-->/g, '->'));
            return;
        }
        // Linha solta antes do tempo: o número da fala (SRT) ou o identificador (VTT), que
        // não precisam ir adiante; NOTE, STYLE e REGION do VTT pulam o bloco inteiro.
        if (mode === 'livre' && /^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/.test(line)) mode = 'pular';
    });
    close();
    cues.sort((a, b) => a.start - b.start);
    return { cues, ignored, webvtt };
}

function cuesToVtt(cues) {
    const body = cues.map(cue => {
        const settings = cue.settings.length ? ` ${cue.settings.join(' ')}` : '';
        return `${formatTimestamp(cue.start)} --> ${formatTimestamp(cue.end)}${settings}\n${cue.lines.join('\n')}`;
    });
    return `WEBVTT\n\n${body.join('\n\n')}\n`;
}

function captionExtension(fileName) {
    const match = /\.[^./\\]+$/.exec(String(fileName || '').trim().toLowerCase());
    return match ? match[0] : '';
}

// Nome do arquivo enviado, só o nome (sem pasta), para guardar e mostrar.
function cleanCaptionFileName(fileName) {
    const base = String(fileName || '').replace(/^.*[\\/]/, '').replace(CONTROL_CHARS, '').trim();
    return base.slice(0, 200) || 'legenda.vtt';
}

// Texto do arquivo de legenda -> { ok: true, vtt, trechos, ignoradas, formato } ou
// { ok: false, status, error } (mensagem em português para o professor).
function captionToVtt(text, { fileName } = {}) {
    if (typeof text !== 'string' || !text.trim()) {
        return { ok: false, status: 400, error: 'Escolha o arquivo da legenda (.vtt ou .srt).' };
    }
    if (Buffer.byteLength(text, 'utf8') > CAPTION_MAX_BYTES) {
        return { ok: false, status: 413, error: 'O arquivo de legenda passa de 512 KB. Envie uma legenda menor (por exemplo, a de um trecho do vídeo).' };
    }
    if (fileName && !CAPTION_EXTENSIONS.includes(captionExtension(fileName))) {
        return { ok: false, status: 400, error: 'A legenda precisa ser um arquivo .vtt ou .srt.' };
    }
    const parsed = parseCaptionText(text);
    if (!parsed.cues.length) {
        return {
            ok: false,
            status: 400,
            error: parsed.ignored
                ? 'Nenhuma fala da legenda tem tempo válido: o fim de cada fala precisa vir depois do início (como "00:00:01,000 --> 00:00:04,000").'
                : 'O arquivo não parece uma legenda: não há nenhuma fala com o tempo de início e de fim (como "00:00:01,000 --> 00:00:04,000"). Envie um arquivo .vtt ou .srt.',
        };
    }
    return {
        ok: true,
        vtt: cuesToVtt(parsed.cues),
        trechos: parsed.cues.length,
        ignoradas: parsed.ignored,
        formato: parsed.webvtt ? 'vtt' : 'srt',
    };
}

// Transcrição como fica guardada: fim de linha do Windows vira \n, sem caracteres de
// controle e sem espaço sobrando nas pontas ('' quando não sobra nada).
function normalizeTranscript(text) {
    return String(text || '').replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '').trim();
}

// ------------------------------------------------------------ o item da biblioteca
function isVideoEntry(entry) {
    return !!entry && entry.type === 'video';
}

// Vídeo enviado ao IClass (o player do IClass, que aceita a legenda).
function isCaptionableEntry(entry) {
    return isVideoEntry(entry) && entry.kind !== 'link';
}

function entryHasCaption(entry) {
    return isCaptionableEntry(entry) && !!entry.legenda && typeof entry.legenda === 'object'
        && typeof entry.legenda.vtt === 'string' && /^WEBVTT/.test(entry.legenda.vtt);
}

function entryHasTranscript(entry) {
    return isVideoEntry(entry) && typeof entry.transcricao === 'string' && entry.transcricao.trim() !== '';
}

// O que a tela do professor vê da legenda (o VTT fica fora da lista: pode ter 512 KB).
function captionSummary(entry) {
    if (!entryHasCaption(entry)) return null;
    const { nomeArquivo, idioma, enviadaEm, trechos } = entry.legenda;
    return {
        nomeArquivo: typeof nomeArquivo === 'string' ? nomeArquivo : 'legenda.vtt',
        idioma: typeof idioma === 'string' ? idioma : CAPTION_LANGUAGE,
        enviadaEm: Number(enviadaEm) || null,
        trechos: Number.isSafeInteger(trechos) ? trechos : null,
    };
}

module.exports = {
    CAPTION_EXTENSIONS,
    CAPTION_LANGUAGE,
    CAPTION_MAX_BYTES,
    TRANSCRIPT_MAX_CHARS,
    captionSummary,
    captionToVtt,
    cleanCaptionFileName,
    cleanCueLine,
    entryHasCaption,
    entryHasTranscript,
    formatTimestamp,
    isCaptionableEntry,
    isVideoEntry,
    normalizeTranscript,
    parseCaptionText,
    parseTimestamp,
};
