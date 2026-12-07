// Máscaras do pacote de diagnóstico e do resumo para o suporte (fase 4, D3 = G6-S3; contrato
// C-G6-2). Tudo o que sai, o resumo e os fins dos registros, passa por aqui:
// - a pasta de cada aluno (data/alunos/<matrícula> - <nome>/<categoria>/<arquivo>) e o que
//   está na lixeira (data/lixeira/<id>__<nome>) viram alunos/[pasta do aluno] e
//   lixeira/[item da lixeira]: sai o caminho inteiro abaixo delas (nome, matrícula, categoria
//   e o nome do arquivo, que pode ser o de um atestado). Um erro de arquivo na pasta do aluno
//   (EPERM ou EBUSY do antivírus ou do OneDrive no Windows) traz esse caminho na mensagem, e a
//   mensagem vai para o crash.log, o servidor.log e a "Última falha" do resumo;
// - e-mail (também com %40, de um endereço) vira [e-mail];
// - IPv4 fica só com o começo (192.168.0.x) e IPv6 só com o /64 (fe80:0:0:0::x); ::1 fica;
// - scrypt$..., sequência hexadecimal longa (o hash de um token), ?access= e token=, o código
//   do certificado na validação pública e o token da página web isolada são trocados.
// Todas as buscas são lineares: nenhuma volta atrás numa palavra longa sem espaço (o
// registro pode ter uma linha de 32 KB de um token só, o teto do errorLog, ou um pedido com
// caminho enorme que alguém mandou de propósito), e o pacote é gerado com a prova em
// andamento. maskTextAsync ainda devolve a vez ao servidor entre blocos de 64 KB e corta a
// linha que passa de 4.000 caracteres (um base64 de imagem não ajuda o suporte e pode ser a
// foto de alguém).
const { plural } = require('./plural.js');

const MAX_LINE_CHARS = 4000;
const CHUNK_CHARS = 64 * 1024;

// ------------------------------------------------------------------ pastas dos alunos
// Depois de alunos/ ou lixeira/ (barra, contrabarra, as duas dobradas ou %2F/%5C), o caminho
// vai até o fim da linha, uma tabulação, aspas ou um caractere que o Windows não aceita em
// nome de arquivo (o storage.js já os tira do nome da pasta). O apóstrofo só fecha o caminho
// quando vem antes de espaço, pontuação ou do fim (mkdir '<caminho>', rename '<a>' -> '<b>'):
// num nome como D'Ávila ele continua dentro.
const STUDENT_PATH = /\b(alunos|lixeira)((?:[\\/]|%2f|%5c)+)((?:[^'"\t\r\n<>|*?:]|'(?=[^\s'"<>|*?:,;)\]]))+)/gi;
// O índice da lixeira não é de aluno nenhum (e ajuda o suporte quando é ele que quebra).
const TRASH_INDEX = /^_?index\.json[\w.-]*$/i;

function maskStudentPaths(text) {
    return text.replace(STUDENT_PATH, (match, folder, separator, rest) => {
        const trash = folder.toLowerCase() === 'lixeira';
        if (trash && TRASH_INDEX.test(rest)) return match;
        return `${folder}${separator}[${trash ? 'item da lixeira' : 'pasta do aluno'}]`;
    });
}

// ------------------------------------------------------------------ e-mails
// Linear: acha cada '@' (ou '%40') e anda para os dois lados só até um separador, sem passar
// do marcador anterior. A parte da conta para em espaço, aspas, <>()[],;: e no que separa um
// endereço (/ \ ? # & =); o domínio para também no '%' e perde o ponto do fim da frase.
const EMAIL_MARK = /@|%40/gi;
const LOCAL_STOPS = new Set([...'@<>()[]"\',;:/\\?#&=']);
const isSpace = char => char === ' ' || char === '\t' || char === '\n' || char === '\r' || /\s/.test(char);
const localStop = char => LOCAL_STOPS.has(char) || isSpace(char);
const domainStop = char => char === '%' || localStop(char);

function maskEmailsLinear(text) {
    let out = '';
    let emitted = 0;
    let floor = 0;
    EMAIL_MARK.lastIndex = 0;
    let mark = EMAIL_MARK.exec(text);
    while (mark) {
        const at = mark.index;
        const after = at + mark[0].length;
        let start = at;
        while (start > floor && !localStop(text[start - 1])) start -= 1;
        let end = after;
        while (end < text.length && !domainStop(text[end])) end += 1;
        while (end > after && text[end - 1] === '.') end -= 1;
        floor = after;
        if (start < at && end > after) {
            out += `${text.slice(emitted, start)}[e-mail]`;
            emitted = end;
            floor = end;
            EMAIL_MARK.lastIndex = end;
        }
        mark = EMAIL_MARK.exec(text);
    }
    return emitted ? out + text.slice(emitted) : text;
}

// ------------------------------------------------------------------ IPs
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\d.])(${OCTET}\\.${OCTET}\\.${OCTET})\\.${OCTET}(?!\\d|\\.\\d)`, 'g');
// Candidato a IPv6: até 8 grupos, nunca no meio de uma palavra ou de um número; pode vir logo
// depois de ':' (IP:fe80::1). maskIpv6 decide se é endereço mesmo.
const IPV6_CANDIDATE = /(?<![0-9a-z.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-z:.])/gi;

// Endereço IPv6 com só o começo (/64): fe80::1a2b:3c4d -> fe80:0:0:0::x. O ::1 fica.
function maskIpv6(candidate) {
    const text = String(candidate);
    const colons = (text.match(/:/g) || []).length;
    if (!text.includes('::') && colons !== 7) return text;
    if ((text.match(/::/g) || []).length > 1 || /:::/.test(text) || !/[0-9a-f]/i.test(text)) return text;
    const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const missing = 8 - left.length - right.length;
    if ((tail === null && missing !== 0) || missing < 0) return text;
    const groups = [...left, ...Array(tail === null ? 0 : missing).fill('0'), ...right];
    if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/i.test(group))) return text;
    if (groups.slice(0, 7).every(group => /^0+$/.test(group))) return text; // ::1 e ::
    return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::x`;
}

// ------------------------------------------------------------------ segredos
// Cada uma começa num texto fixo (ou numa fronteira de palavra) e anda para a frente só.
const SECRET_PATTERNS = [
    [/scrypt\$[^\s"',;]+/g, '[hash]'],
    [/\b[0-9a-f]{40,}\b/gi, '[hex]'],
    [/([?&](?:access|token)=)[^\s&#"']+/gi, '$1[removido]'],
    [/(\/api\/public\/certificates\/)[^\s/?#"']+/gi, '$1[código]'],
    [/(\/pagina-web\/)[^\s/?#"']+/gi, '$1[token]'],
];

function maskText(value) {
    let text = String(value == null ? '' : value);
    SECRET_PATTERNS.forEach(([pattern, replacement]) => { text = text.replace(pattern, replacement); });
    text = maskStudentPaths(text);
    text = maskEmailsLinear(text);
    text = text.replace(IPV4, '$1.x');
    return text.replace(IPV6_CANDIDATE, maskIpv6);
}

// Cópia do objeto com cada texto mascarado (as chaves são do próprio IClass).
function maskDeep(value, depth = 0) {
    if (depth > 20) return null;
    if (typeof value === 'string') return maskText(value);
    if (Array.isArray(value)) return value.map(item => maskDeep(item, depth + 1));
    if (value && typeof value === 'object') {
        const out = {};
        Object.keys(value).forEach(key => { out[key] = maskDeep(value[key], depth + 1); });
        return out;
    }
    return value;
}

// Linha longa cortada (já mascarada), sem partir um caractere de dois códigos.
function cutLine(line, maxChars) {
    if (line.length <= maxChars) return { line, cut: false };
    let end = maxChars;
    const code = line.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    return { line: `${line.slice(0, end)} [… linha cortada: mais ${plural(line.length - end, 'caractere', 'caracteres')}]`, cut: true };
}

// O texto de um registro mascarado em blocos de linhas inteiras (as máscaras não passam de
// uma linha), devolvendo a vez ao servidor entre um bloco e outro. { text, linhasCortadas }.
async function maskTextAsync(value, { maxLineChars = MAX_LINE_CHARS, chunkChars = CHUNK_CHARS } = {}) {
    const text = String(value == null ? '' : value);
    const parts = [];
    let linhasCortadas = 0;
    let position = 0;
    while (position < text.length) {
        let end = Math.min(text.length, position + chunkChars);
        if (end < text.length) {
            const lineEnd = text.indexOf('\n', end - 1);
            end = lineEnd < 0 ? text.length : lineEnd + 1;
        }
        const lines = maskText(text.slice(position, end)).split('\n').map(line => {
            const result = cutLine(line, maxLineChars);
            if (result.cut) linhasCortadas += 1;
            return result.line;
        });
        parts.push(lines.join('\n'));
        position = end;
        if (position < text.length) await new Promise(resolve => setImmediate(resolve));
    }
    return { text: parts.join(''), linhasCortadas };
}

module.exports = {
    MAX_LINE_CHARS,
    maskDeep,
    maskEmailsLinear,
    maskStudentPaths,
    maskText,
    maskTextAsync,
};
