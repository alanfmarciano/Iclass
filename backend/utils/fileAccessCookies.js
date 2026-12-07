// ---------------------------------------------------------------------------
// Middleware dos cookies de arquivo (trilha N, N4a). Separado do utils/fileAccessToken.js
// pela R8 (teto de 800 linhas): o token selado, os nomes dos cookies, o Set-Cookie e a
// leitura das credenciais moram lá; aqui fica só a entrega e a renovação dos cookies a
// cada pedido da API com cabeçalho de sessão. A explicação completa está no começo do
// fileAccessToken.js, que também reexporta createFileAccessCookieMiddleware.
// ---------------------------------------------------------------------------
const {
    CHECK_NAMES,
    FILE_ACCESS_COOKIES,
    FILE_ACCESS_HEADERS,
    FILE_ACCESS_SCOPE_ALL,
    FILE_ACCESS_TTL_MS,
    FILE_ACCESS_TYPES,
    MAX_DELIVERIES,
    MAX_TTL_MS,
    cookieHeader,
    createDeliveryMemory,
    fileAccessClearCookie,
    fileAccessCookieSecure,
    fileAccessSetCookie,
    isFileAccessPath,
    isPlausibleCredential,
    openedCookies,
    parseCookies,
    requestPath,
    sealFileAccess,
    sessionHeader,
} = require('./fileAccessToken.js')._paraOMiddleware;

// ------------------------------------------------------------------ middleware

// Até quando vale o cookie desta sessão que o navegador tem, ou null. No download de
// /uploads ou /imagens com o cabeçalho, o navegador manda o cookie: ele vale mais que a
// memória e a acerta já (o navegador mostrou que o tem). Fora dos arquivos (a API, a
// apostila .md), o pedido não traz cookie nenhum do IClass, e vale a memória das entregas.
function deliveredExpiry(req, tipo, credencial, settings, state) {
    const caminho = requestPath(req);
    const secure = secureFor(req, settings, state);
    if (!isFileAccessPath(caminho)) return settings.memory.expiry(tipo, credencial, secure);
    const cookies = parseCookies(cookieHeader(req), { nomes: [FILE_ACCESS_COOKIES[tipo]] });
    for (const opened of openedCookies(cookies, tipo, { agora: state.agora, tipo, caminho })) {
        if (opened.credencial === credencial) {
            settings.memory.remember(tipo, credencial, secure, opened.expiraEm, state.agora);
            return opened.expiraEm;
        }
    }
    return null;
}

// As sessões dos cookies do tipo que o pedido mostra (só em /uploads e /imagens, onde o
// navegador manda o cookie) saem da memória: o Max-Age=0 vai tirá-los do navegador.
function forgetShownCookies(req, tipo, settings, state) {
    const caminho = requestPath(req);
    if (!isFileAccessPath(caminho)) return;
    const cookies = parseCookies(cookieHeader(req), { nomes: [FILE_ACCESS_COOKIES[tipo]] });
    for (const opened of openedCookies(cookies, tipo, { agora: state.agora, tipo, caminho })) {
        settings.memory.forget(tipo, opened.credencial);
    }
}

function secureFor(req, settings, state) {
    if (state.secure === null) state.secure = !!settings.isSecure(req);
    return state.secure;
}

// Os dois Set-Cookie que apagam o cookie do tipo neste navegador (e a memória acertada).
function clearLinesFor(req, tipo, settings, state) {
    forgetShownCookies(req, tipo, settings, state);
    return fileAccessClearCookie(tipo, { secure: secureFor(req, settings, state) });
}

function isThenable(value) {
    return !!value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function';
}

// A conferência de hoje do tipo, que precisa responder na hora ({ ok }). Uma Promise não é
// tratada como sessão inválida (o cookie seria apagado a cada pedido, em silêncio): é erro
// de quem montou o middleware, e vai para o onError.
function runCheck(settings, tipo, raw, agora) {
    const result = settings.checks[tipo](raw, agora);
    if (isThenable(result)) {
        try { result.then(undefined, () => {}); } catch (ignored) { /* só para não sobrar rejeição sem tratamento */ }
        throw new TypeError(`${CHECK_NAMES[tipo]} devolveu uma Promise: a conferência do cookie de arquivo precisa responder na hora (função síncrona).`);
    }
    return result;
}

// Situação de um tipo neste pedido ('sem' cabeçalho, sessão 'valida' ou 'invalida') e os
// Set-Cookie dele: nenhum (sem cabeçalho, ou o navegador já tem o cookie desta sessão
// com folga), os dois que entregam o cookie ou os dois que o apagam. A entrega vai para
// state.pending e só entra na memória quando a resposta termina de sair.
function evaluateType(req, tipo, settings, state) {
    const raw = sessionHeader(req, FILE_ACCESS_HEADERS[tipo]);
    if (raw === null) return { status: 'sem', lines: [] };
    const { agora } = state;
    const plausible = isPlausibleCredential(raw);
    const check = plausible ? runCheck(settings, tipo, raw, agora) : null;
    if (!check || check.ok !== true) {
        // A sessão do pedido sai da memória. Se era uma que este servidor entregou (a aba
        // esquecida de outra conta do mesmo tipo, no mesmo navegador, cuja sessão acabou),
        // o Max-Age=0 pode tirar o cookie da conta em uso: esquece as entregas do tipo, e a
        // próxima sessão válida recebe de novo. Como a sessão sai da memória, isso acontece
        // uma vez só por sessão; cabeçalho lixo (nunca entregue) não esquece mais nada.
        if (plausible && settings.memory.forget(tipo, raw)) settings.memory.forgetType(tipo);
        return { status: 'invalida', lines: clearLinesFor(req, tipo, settings, state) };
    }
    const expiraEm = deliveredExpiry(req, tipo, raw, settings, state);
    if (expiraEm !== null && expiraEm - agora >= settings.prazoMs / 2) return { status: 'valida', lines: [] };
    const token = sealFileAccess(raw, { escopo: FILE_ACCESS_SCOPE_ALL, tipo, agora, prazoMs: settings.prazoMs });
    const lines = fileAccessSetCookie(tipo, token, { secure: secureFor(req, settings, state), maxAgeSeconds: Math.floor(settings.prazoMs / 1000) });
    state.pending.push({ tipo, credencial: raw, secure: secureFor(req, settings, state), expiraEm: agora + settings.prazoMs, geracao: settings.memory.generation(tipo) });
    return { status: 'valida', lines };
}

// Navegador compartilhado: o pedido mostra qual conta usa este navegador agora. Aluno
// (sessão de aluno válida, sem a do professor e sem a da prévia): saem os cookies de
// professor e da prévia (o professor esqueceu de sair e o aluno entrou). Professor (sessão
// de professor válida, sem a de aluno): sai o de aluno. O pedido da prévia não tira o do
// professor (a aba do painel continua aberta ao lado). Cabeçalho com sessão inválida (lixo,
// vencida, encerrada) conta como ausente: ele não prova que aquela conta usa o navegador, e
// não pode segurar o cookie de professor no navegador do aluno. Só a conferência com erro
// ('erro') segura, porque aí não se sabe.
function typesToClear(situation) {
    const out = [];
    const absent = status => status === 'sem' || status === 'invalida';
    if (situation.aluno === 'valida' && absent(situation.professor) && absent(situation.previa)) out.push('professor', 'previa');
    if (situation.professor === 'valida' && absent(situation.aluno)) out.push('aluno');
    return out;
}

function hasNoStore(value) {
    const text = Array.isArray(value) ? value.join(', ') : (value === undefined || value === null ? '' : String(value));
    return /(?:^|[\s,])no-store(?:$|[\s,;])/i.test(text);
}

// Resposta com o cookie: nenhum cache (um proxy ou CDN na frente do modo servidor) guarda
// para servir a outra pessoa. Quem já pôs no-store fica como está.
function ensureNoStore(res) {
    if (!hasNoStore(res.getHeader('Cache-Control'))) res.setHeader('Cache-Control', 'private, no-store');
}

// Põe as linhas na resposta; true quando pôs.
function appendSetCookie(res, lines) {
    if (!lines.length || !res || res.headersSent) return false;
    if (typeof res.append === 'function') {
        res.append('Set-Cookie', lines);
    } else {
        const current = res.getHeader('Set-Cookie');
        const previous = current === undefined ? [] : (Array.isArray(current) ? current : [String(current)]);
        res.setHeader('Set-Cookie', [...previous, ...lines]);
    }
    ensureNoStore(res);
    return true;
}

// As nossas linhas continuam no Set-Cookie da resposta? (a rota pode ter trocado o cabeçalho)
function hasLines(res, lines) {
    const current = res.getHeader('Set-Cookie');
    const list = current === undefined ? [] : (Array.isArray(current) ? current.map(String) : [String(current)]);
    return lines.every(line => list.includes(line));
}

// Cabeçalhos passados ao próprio res.writeHead(status[, motivo][, cabeçalhos]), como objeto
// ou lista plana [nome, valor, ...]: o Node os aplica por cima dos da resposta.
function writeHeadHeadersIndex(args) {
    if (typeof args[1] === 'string') return 2;
    return args[2] !== undefined && args[2] !== null ? 2 : 1;
}

function writeHeadHeaders(args, index) {
    const given = args[index];
    if (!given || typeof given !== 'object') return null;
    if (Array.isArray(given) && given.length % 2 !== 0) return null; // o Node recusa
    return given;
}

function headerNames(headers) {
    if (Array.isArray(headers)) return headers.filter((item, index) => index % 2 === 0).map(name => String(name).toLowerCase());
    return Object.keys(headers).map(name => name.toLowerCase());
}

function headerValue(headers, wanted) {
    if (Array.isArray(headers)) {
        const values = [];
        for (let index = 0; index < headers.length; index += 2) {
            if (String(headers[index]).toLowerCase() === wanted) values.push(headers[index + 1]);
        }
        return values.length ? values : undefined;
    }
    const key = Object.keys(headers).find(name => name.toLowerCase() === wanted);
    return key === undefined ? undefined : headers[key];
}

function withoutHeader(headers, wanted) {
    if (Array.isArray(headers)) {
        const out = [];
        for (let index = 0; index < headers.length; index += 2) {
            if (String(headers[index]).toLowerCase() !== wanted) out.push(headers[index], headers[index + 1]);
        }
        return out;
    }
    const out = {};
    for (const key of Object.keys(headers)) if (key.toLowerCase() !== wanted) out[key] = headers[key];
    return out;
}

// Logo antes de os cabeçalhos saírem (res.writeHead, também o implícito do primeiro write
// ou end): confere se o Set-Cookie do cookie de arquivo continua na resposta e, se
// continua, garante o no-store, mesmo que a rota tenha trocado o Cache-Control depois do
// middleware ou passe outro ao próprio writeHead. outcome.sent diz se os cabeçalhos
// saíram com as nossas linhas; outcome.guarded, se deu para conferir.
function guardHeaders(res, lines, report) {
    const outcome = { guarded: false, sent: false };
    const original = res.writeHead;
    if (typeof original !== 'function') return outcome;
    outcome.guarded = true;
    let done = false;
    res.writeHead = function writeHeadWithFileAccessCookie(...args) {
        if (done) return original.apply(this, args);
        done = true;
        try {
            const index = writeHeadHeadersIndex(args);
            const given = writeHeadHeaders(args, index);
            const names = given ? headerNames(given) : [];
            // Set-Cookie passado ao writeHead troca o da resposta: as nossas linhas não saem.
            outcome.sent = !names.includes('set-cookie') && hasLines(this, lines);
            if (outcome.sent) {
                const givenCache = names.includes('cache-control') ? headerValue(given, 'cache-control') : undefined;
                if (!hasNoStore(givenCache === undefined ? this.getHeader('Cache-Control') : givenCache)) {
                    this.setHeader('Cache-Control', 'private, no-store');
                    if (givenCache !== undefined) args[index] = withoutHeader(given, 'cache-control');
                }
            }
        } catch (error) {
            report(error);
        }
        return original.apply(this, args);
    };
    return outcome;
}

// As entregas deste pedido entram na memória só quando a resposta com o Set-Cookie termina
// de sair ('finish'). Pedido cancelado antes (o cliente fechou a conexão) só tem 'close':
// nada entra, e o próximo pedido entrega de novo.
function rememberWhenSent(res, outcome, settings, state, report) {
    if (!state.pending.length || typeof res.once !== 'function') return;
    res.once('finish', () => {
        if (outcome.guarded && !outcome.sent) return;
        try {
            for (const item of state.pending) {
                settings.memory.remember(item.tipo, item.credencial, item.secure, item.expiraEm, state.agora, item.geracao);
            }
        } catch (error) {
            report(error);
        }
    });
}

// Função async ou geradora não responde { ok } na hora.
function isAsyncLike(fn) {
    const tag = Object.prototype.toString.call(fn);
    return tag === '[object AsyncFunction]' || tag === '[object AsyncGeneratorFunction]' || tag === '[object GeneratorFunction]';
}

// deps: as conferências de hoje (checkAdminSessionToken, checkStudentSessionToken e
// checkPreviewToken, síncronas, com a assinatura (token, agora) => { ok }), obrigatórias;
// e, só para os testes ou para quem liga: isSecure(req) (padrão: fileAccessCookieSecure),
// relogio() (padrão: Date.now), prazoMs (padrão: 30 min; de 1 s a 24 h), maxEntregas
// (sessões lembradas; padrão 10000) e onError(error, req) (um erro aqui nunca derruba o
// pedido: o cookie é só para os arquivos). Cada middleware tem a sua memória das entregas.
function createFileAccessCookieMiddleware(deps = {}) {
    const source = deps && typeof deps === 'object' ? deps : {};
    const checks = {};
    for (const tipo of FILE_ACCESS_TYPES) {
        const fn = source[CHECK_NAMES[tipo]];
        if (typeof fn !== 'function') throw new TypeError(`createFileAccessCookieMiddleware precisa de ${CHECK_NAMES[tipo]}.`);
        if (isAsyncLike(fn)) {
            throw new TypeError(`createFileAccessCookieMiddleware: ${CHECK_NAMES[tipo]} precisa responder { ok } na hora (função comum); função async ou geradora não serve.`);
        }
        checks[tipo] = fn;
    }
    const prazoMs = source.prazoMs === undefined ? FILE_ACCESS_TTL_MS : source.prazoMs;
    if (!Number.isSafeInteger(prazoMs) || prazoMs < 1000 || prazoMs > MAX_TTL_MS) throw new TypeError('Prazo inválido para o cookie de arquivo.');
    const maxEntregas = source.maxEntregas === undefined ? MAX_DELIVERIES : source.maxEntregas;
    if (!Number.isSafeInteger(maxEntregas) || maxEntregas < 1 || maxEntregas > 1000000) throw new TypeError('Limite inválido para a memória do cookie de arquivo.');
    const settings = {
        checks,
        prazoMs,
        memory: createDeliveryMemory(maxEntregas),
        isSecure: typeof source.isSecure === 'function' ? source.isSecure : fileAccessCookieSecure,
        relogio: typeof source.relogio === 'function' ? source.relogio : Date.now,
    };
    const onError = typeof source.onError === 'function' ? source.onError : null;
    const report = (error, req) => {
        if (!onError) return;
        try { onError(error, req); } catch (ignored) { /* o registro do erro também não derruba o pedido */ }
    };
    const handle = (req, res) => {
        let state;
        try {
            state = { agora: Math.floor(Number(settings.relogio())), secure: null, pending: [] };
        } catch (error) {
            report(error, req);
            return;
        }
        const situation = Object.create(null);
        const linesByType = Object.create(null);
        for (const tipo of FILE_ACCESS_TYPES) {
            try {
                const result = evaluateType(req, tipo, settings, state);
                situation[tipo] = result.status;
                linesByType[tipo] = result.lines;
            } catch (error) {
                situation[tipo] = 'erro'; // um tipo com defeito não tira o cookie dos outros
                linesByType[tipo] = [];
                report(error, req);
            }
        }
        for (const tipo of typesToClear(situation)) {
            try {
                linesByType[tipo] = clearLinesFor(req, tipo, settings, state);
            } catch (error) {
                report(error, req);
            }
        }
        try {
            const lines = FILE_ACCESS_TYPES.flatMap(tipo => linesByType[tipo]);
            // Sem as linhas na resposta, nada entra na memória: o próximo pedido entrega.
            if (!appendSetCookie(res, lines)) return;
            const outcome = guardHeaders(res, lines, error => report(error, req));
            rememberWhenSent(res, outcome, settings, state, error => report(error, req));
        } catch (error) {
            report(error, req);
        }
    };
    return function fileAccessCookies(req, res, next) {
        handle(req, res);
        return next();
    };
}

module.exports = { createFileAccessCookieMiddleware };
