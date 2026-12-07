// Registro de pedidos em arquivo (fase 4, D2 = G6-S2; ENG-19, OPS-11 e CONF-13; contrato
// C-G6-1). Único que escreve DATA_DIR/logs/pedidos-AAAA-MM-DD.log: uma linha por pedido,
// separada por tabulação, com
//   quando  pedido  método  caminho  situação  ms  IP  papel  conta
// - quando: data e hora ISO 8601 no fuso do computador, com o deslocamento (2026-12-07T
//   10:31:02.120-03:00), a mesma data do nome do arquivo (o professor abre no Bloco de Notas);
// - pedido: o código do X-Request-Id e do "Código do erro" (o mesmo do crash.log);
// - caminho: o mesmo que o Express usa para rotear (req.path), sem query string nem fragmento
//   ("#...") e, na forma absoluta do pedido ("GET http://host/api/x HTTP/1.1"), sem o
//   "http://host"; situação: o status HTTP ou "abortado" (a conexão caiu antes do fim da
//   resposta); ms: tempo do pedido; papel e conta: quem a sessão identificou
//   (errorLog.requestActor), "-" quando ninguém.
// Nunca grava query string, corpo, cabeçalho nem token. Linhas que começam com "#" são o
// cabeçalho do arquivo e os avisos do próprio registro (teto do dia, pedidos sem registro).
//
// O que entra: /api/*, /uploads/* e /imagens/*, do jeito que o roteador os enxerga (a forma
// absoluta também). Fica de fora o resto (/assets, a página, o /pagina-web/<token> da
// apostila web isolada, que leva o token no caminho), GET /api/health e /api/ping, que só
// dizem "estou aqui" a cada poucos segundos.
//
// Gravação sem travar o servidor: as linhas ficam numa fila na memória e vão para o arquivo
// num appendFile assíncrono a cada 1 s ou a cada 64 KB; o que sobrar na fila vai com
// appendFileSync no 'exit' do processo. A fila tem teto (4 MB): passado o teto, o pedido fica
// sem registro e o número aparece num aviso no arquivo. Falha de gravação (antivírus ou
// outro programa prendendo o arquivo no Windows, disco cheio) nunca chega ao pedido: as
// linhas voltam para a fila e vão no lote seguinte; depois de 3 falhas seguidas o registro
// fica desligado por 5 min (com um registro só no crash.log e um aviso no arquivo quando
// volta).
//
// Disco: teto de 50 MB por dia; passado o teto, só entram os pedidos com erro (situação 400
// ou mais, ou abortado) ou mais lentos que 1.000 ms, no máximo 20 linhas por minuto de cada
// endereço (o resto do minuto vira uma linha de contagem por endereço: um aparelho em laço de
// 404 na Wi-Fi não gasta sozinho o resto do dia), com uma linha de aviso; com 100 MB o dia
// para de ser registrado. O teto e a parada também vão uma vez para o crash.log ("Última
// falha" do cartão Saúde). Os arquivos pedidos-*.log com mais de 14 dias (pela data do nome)
// são apagados no primeiro pedido depois de ligar e na virada do dia: são registros técnicos
// gerados pelo próprio IClass, como o crash.log.1 (contradição X8 do plano). A pasta logs/
// fica fora do backup e da restauração (utils/backupArchive.js) e o "trazer-de" do launcher a
// pula. O db.close() espera o lote em voo e a limpeza (flush): depois dele o registro não
// grava mais nada na pasta de dados (desligamento ordenado; testes que apagam a pasta).
//
// O gancho é o assignRequestId (middlewares.js), o primeiro middleware do createApp e do app
// de boot: quem reorganizar os dois mantém a chamada requestLog.observe(req, res) ali.
const fs = require('fs');
const path = require('path');
const runtimePaths = require('../runtimePaths.js');
const { crashLogPath, logError, oneLine, requestActor } = require('./errorLog.js');
const { getClientIp } = require('./security.js');
const { plural, pluralWord } = require('./plural.js');

// Nomes das colunas (chaves do parseLine) e o texto do cabeçalho do arquivo, com acentos.
const COLUMNS = Object.freeze(['quando', 'pedido', 'metodo', 'caminho', 'situacao', 'ms', 'ip', 'papel', 'conta']);
const COLUMN_TITLES = 'quando, pedido, método, caminho, situação, ms, IP, papel, conta';
const FILE_PATTERN = /^pedidos-(\d{4})-(\d{2})-(\d{2})\.log$/;
const RETENTION_DAYS = 14;
const DAILY_CAP_BYTES = 50 * 1024 * 1024;
const DAILY_STOP_BYTES = 100 * 1024 * 1024;
const SLOW_MS = 1000;
const FLUSH_INTERVAL_MS = 1000;
const BATCH_BYTES = 64 * 1024;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;
const MAX_FAILURES = 3;
const DISABLE_MS = 5 * 60 * 1000;
const MAX_PATH_CHARS = 512;
// Depois do teto do dia: linhas por minuto de cada endereço. Os endereços contados num minuto
// têm teto (os além dele dividem uma contagem só, "outros endereços").
const CAPPED_LINES_PER_ADDRESS = 20;
const MAX_TRACKED_ADDRESSES = 1000;
const OTHER_ADDRESSES = '(outros)';
// Forma absoluta do pedido: "http://host:porta" antes do caminho.
const ABSOLUTE_FORM = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i;

const DEFAULTS = Object.freeze({
    capBytes: DAILY_CAP_BYTES,
    stopBytes: DAILY_STOP_BYTES,
    cappedLinesPerAddress: CAPPED_LINES_PER_ADDRESS,
    slowMs: SLOW_MS,
    flushIntervalMs: FLUSH_INTERVAL_MS,
    batchBytes: BATCH_BYTES,
    maxPendingBytes: MAX_PENDING_BYTES,
    maxFailures: MAX_FAILURES,
    disableMs: DISABLE_MS,
    retentionDays: RETENTION_DAYS,
});

function defaultLogDir() {
    return path.join(runtimePaths.DATA_DIR, 'logs');
}

function pad(value, width = 2) {
    return String(value).padStart(width, '0');
}

// Dia do arquivo (AAAA-MM-DD, no fuso do computador).
function dayKey(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function fileNameFor(day) {
    return `pedidos-${day}.log`;
}

function localIso(date) {
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const abs = Math.abs(offset);
    return `${dayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
        + `.${pad(date.getMilliseconds(), 3)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function clockTime(date) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// Primeiro dia que fica: os arquivos de antes dele saem (com 14, o de 15 dias atrás sai e o
// de 14 dias atrás fica).
function firstKeptDay(day, retentionDays) {
    const [year, month, date] = day.split('-').map(Number);
    return dayKey(new Date(year, month - 1, date - retentionDays));
}

// Caminho do pedido como o Express o roteia. No Express, req.path é o pathname do parseurl,
// o mesmo cálculo do roteador: sem query nem fragmento e, na forma absoluta ("GET
// http://host/api/x HTTP/1.1", que um cliente feito à mão pode mandar), sem o "http://host"
// (que nunca vai para o registro). Fora do Express (os testes daqui, um servidor http cru),
// o mesmo cálculo à mão sobre originalUrl.
function routedPath(req) {
    let routed;
    try { routed = req.path; } catch (error) { routed = undefined; }
    if (typeof routed === 'string') return routed;
    const raw = String(req.originalUrl || req.url || '');
    return raw.replace(ABSOLUTE_FORM, '').split(/[?#]/)[0] || '/';
}

// /api/*, /uploads/* e /imagens/*, menos GET /api/health e /api/ping. Sem diferenciar
// maiúsculas, como o roteamento do Express.
function shouldRecord(method, pathName) {
    const lower = String(pathName || '').toLowerCase();
    const inScope = lower === '/api' || lower.startsWith('/api/') || lower.startsWith('/uploads/') || lower.startsWith('/imagens/');
    if (!inScope) return false;
    if (lower === '/api/ping' || lower === '/api/ping/') return false;
    if ((method === 'GET' || method === 'HEAD') && (lower === '/api/health' || lower === '/api/health/')) return false;
    return true;
}

// Um campo da linha: uma linha só, sem tabulação nem caractere de controle; vazio vira "-".
function field(value, max = 200) {
    const text = oneLine(value).replace(/\t/g, ' ');
    if (!text) return '-';
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function formatLine(entry) {
    const actor = entry.actor || {};
    return [
        localIso(entry.at),
        field(entry.id, 32),
        field(entry.method, 16),
        field(entry.path, MAX_PATH_CHARS),
        field(entry.status, 16),
        String(Math.max(0, Math.round(entry.ms))),
        field(entry.ip, 64),
        field(actor.role, 40),
        field(actor.email, 200),
    ].join('\t') + '\n';
}

// Linha do arquivo de volta em objeto (o pacote de diagnóstico do D3 lê assim). Cabeçalho,
// aviso e linha vazia dão null.
function parseLine(line) {
    const text = String(line == null ? '' : line).replace(/\r?\n$/, '');
    if (!text || text.startsWith('#')) return null;
    const parts = text.split('\t');
    if (parts.length !== COLUMNS.length) return null;
    const entry = {};
    COLUMNS.forEach((name, index) => { entry[name] = parts[index] === '-' ? '' : parts[index]; });
    entry.ms = Number(entry.ms) || 0;
    if (/^\d{3}$/.test(entry.situacao)) entry.situacao = Number(entry.situacao);
    return entry;
}

function headerLine(day) {
    return `# IClass: registro de pedidos de ${day}. Colunas separadas por tabulação: ${COLUMN_TITLES}.\n`;
}

// O que continua entrando depois do teto do dia: erro, conexão caída ou pedido lento.
function isImportant(entry, slowMs) {
    return entry.status === 'abortado' || Number(entry.status) >= 400 || entry.ms > slowMs;
}

function sizeText(bytes) {
    const mb = 1024 * 1024;
    return bytes >= mb ? `${Math.round(bytes / mb)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function groupByDay(entries) {
    const groups = [];
    entries.forEach(entry => {
        const last = groups[groups.length - 1];
        if (last && last.day === entry.day) last.entries.push(entry);
        else groups.push({ day: entry.day, entries: [entry] });
    });
    return groups;
}

// O crash.log só recebe o aviso se a pasta dele (a pasta de dados) ainda existe: o registro
// de pedidos nunca recria a pasta de dados (o logError criaria; um teste que já a apagou,
// por exemplo).
function crashLogFolderExists() {
    try { return fs.existsSync(path.dirname(crashLogPath())); } catch (error) { return false; }
}

// O desligamento vai para o crash.log (uma vez por desligamento, nunca por linha perdida).
function defaultReportFailure(error, { file, until, failures }) {
    if (!crashLogFolderExists()) return;
    logError('registro de pedidos: gravação', error, {
        details: { arquivo: file, falhas: failures, desligadoAte: localIso(until) },
    });
}

// Teto e parada do dia, uma vez cada por dia (ao religar no mesmo dia o estado vem do
// tamanho do arquivo, sem aviso repetido).
function defaultReportLimit(kind, { file, message }) {
    if (!crashLogFolderExists()) return;
    logError(`registro de pedidos: ${kind === 'parada' ? 'parada do dia' : 'teto do dia'}`, message, { details: { arquivo: file } });
}

// Um registro de pedidos. O do servidor é o do fim deste arquivo; os testes criam outros
// com pasta, relógio, tetos e fs próprios. options: { dir (texto ou função), now (a hora
// das linhas), hrtime (o cronômetro do pedido, em ns), fs, onFailure, onLimit, exitHook,
// capBytes, stopBytes, cappedLinesPerAddress, slowMs, flushIntervalMs, batchBytes,
// maxPendingBytes, maxFailures, disableMs, retentionDays }.
function createRequestLog(options = {}) {
    const settings = { ...DEFAULTS };
    Object.keys(DEFAULTS).forEach(key => {
        if (Number.isFinite(options[key]) && options[key] >= 0) settings[key] = options[key];
    });
    const fsImpl = options.fs || fs;
    const clock = typeof options.now === 'function' ? options.now : () => new Date();
    const hrtime = typeof options.hrtime === 'function' ? options.hrtime : () => process.hrtime.bigint();
    const reportFailure = typeof options.onFailure === 'function' ? options.onFailure : defaultReportFailure;
    const reportLimit = typeof options.onLimit === 'function' ? options.onLimit : defaultReportLimit;
    const dirOf = () => (typeof options.dir === 'function' ? options.dir() : (options.dir || defaultLogDir()));
    const exitHook = options.exitHook !== false;

    let queue = [];
    let queuedBytes = 0;
    const days = new Map();
    let dropped = 0;
    let disabledUntil = 0;
    let disabledNotice = null;
    let failures = 0;
    let failedWrites = 0;
    let timer = null;
    let writing = null;
    let cleaning = null;
    let cleanedDay = '';
    let started = false;
    let exiting = false;
    // Cota por endereço do minuto corrente, depois do teto: { minute, day, label, addresses:
    // Map(ip => { lines, omitted }) }; summaryTimer grava a contagem no fim do minuto.
    let quota = { minute: '', day: '', label: '', addresses: new Map() };
    let summaryTimer = null;

    function clearTimer() {
        if (timer) clearTimeout(timer);
        timer = null;
    }

    // Textos do teto e da parada (a linha "#" do arquivo e o crash.log dizem o mesmo).
    function capMessage() {
        return `o registro de hoje passou de ${sizeText(settings.capBytes)}; daqui em diante só entram os pedidos com erro`
            + ` (situação 400 ou mais, ou abortado) ou mais lentos que ${settings.slowMs} ms,`
            + ` até ${settings.cappedLinesPerAddress} por minuto de cada endereço`;
    }

    function stopMessage() {
        return `o registro de hoje chegou a ${sizeText(settings.stopBytes)} e parou até a virada do dia`;
    }

    // Teto e parada que este lote atingiu (estado antes e depois): uma vez cada no crash.log.
    function reportLimits(file, before, after) {
        try {
            if (!before.capped && after.capped) reportLimit('teto', { file, message: capMessage() });
            if (!before.stopped && after.stopped) reportLimit('parada', { file, message: stopMessage() });
        } catch (error) { /* o registro nunca derruba nada */ }
    }

    function enqueue(item) {
        if (queuedBytes + item.bytes > settings.maxPendingBytes) {
            if (!item.notice) dropped += 1;
            schedule();
            return;
        }
        queue.push(item);
        queuedBytes += item.bytes;
        schedule();
    }

    // A contagem dos pedidos que passaram da cota do endereço vira uma linha "#" por endereço
    // (no fim do minuto, na virada para o minuto seguinte ou num flush).
    function releaseSummaries(now) {
        if (summaryTimer) clearTimeout(summaryTimer);
        summaryTimer = null;
        quota.addresses.forEach((counts, address) => {
            if (!counts.omitted) return;
            const from = address === OTHER_ADDRESSES ? 'de outros endereços' : `de ${address}`;
            const text = `# ${localIso(now)} aviso: ${plural(counts.omitted, 'pedido', 'pedidos')} ${from} no minuto das ${quota.label}`
                + ` ${pluralWord(counts.omitted, 'ficou', 'ficaram')} só nesta contagem (depois do teto do dia, cada endereço grava`
                + ` até ${settings.cappedLinesPerAddress} por minuto).\n`;
            counts.omitted = 0;
            enqueue({ day: quota.day, text, bytes: Buffer.byteLength(text), important: true, notice: true });
        });
    }

    // Depois do teto: o pedido entra se o endereço ainda tem cota no minuto (pela hora em que
    // terminou, não a de chegada: um pedido lento não volta um minuto). Sem cota, só conta.
    function withinQuota(ip, now) {
        const minute = `${dayKey(now)} ${clockTime(now)}`;
        if (quota.minute !== minute) {
            releaseSummaries(now);
            quota = { minute, day: dayKey(now), label: clockTime(now), addresses: new Map() };
        }
        let address = ip;
        if (!quota.addresses.has(address) && quota.addresses.size >= MAX_TRACKED_ADDRESSES) address = OTHER_ADDRESSES;
        let counts = quota.addresses.get(address);
        if (!counts) {
            counts = { lines: 0, omitted: 0 };
            quota.addresses.set(address, counts);
        }
        if (counts.lines < settings.cappedLinesPerAddress) {
            counts.lines += 1;
            return true;
        }
        counts.omitted += 1;
        if (!summaryTimer) {
            summaryTimer = setTimeout(() => {
                summaryTimer = null;
                try { releaseSummaries(clock()); } catch (error) { /* o registro nunca derruba nada */ }
            }, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
            if (typeof summaryTimer.unref === 'function') summaryTimer.unref();
        }
        return false;
    }

    // Próximo lote: na hora com 64 KB na fila, senão em 1 s. Depois de uma falha, sempre em
    // 1 s, para um arquivo preso por um instante (antivírus) não somar as 3 falhas de uma vez.
    function schedule() {
        if (exiting || writing || !queue.length) return;
        if (queuedBytes >= settings.batchBytes && failures === 0) {
            clearTimer();
            flushNow();
            return;
        }
        if (timer) return;
        timer = setTimeout(() => {
            timer = null;
            flushNow();
        }, settings.flushIntervalMs);
        if (typeof timer.unref === 'function') timer.unref();
    }

    // Apaga os pedidos-*.log de antes do primeiro dia que fica. Erro (pasta que ainda não
    // existe, arquivo preso) não impede nada: tenta de novo no dia seguinte.
    function cleanup(day) {
        cleanedDay = day;
        const limit = firstKeptDay(day, settings.retentionDays);
        days.forEach((_, key) => { if (key < limit) days.delete(key); });
        const run = async () => {
            const dir = dirOf();
            let names = [];
            try { names = await fsImpl.promises.readdir(dir); } catch (error) { return; }
            for (const name of names) {
                const match = FILE_PATTERN.exec(name);
                if (!match || `${match[1]}-${match[2]}-${match[3]}` >= limit) continue;
                try { await fsImpl.promises.unlink(path.join(dir, name)); } catch (error) { /* tenta de novo amanhã */ }
            }
        };
        const previous = cleaning || Promise.resolve();
        const current = previous.then(run).catch(() => {});
        cleaning = current;
        current.then(() => { if (cleaning === current) cleaning = null; });
    }

    // Aviso dos pedidos que ficaram sem registro (fila cheia ou registro desligado). Sai no
    // próximo lote gravado; se a gravação falhar, volta (restoreNotices).
    function takeNotices(now) {
        if (!dropped && !disabledNotice) return { lines: [], dropped: 0, disabledNotice: null };
        const count = plural(dropped, 'pedido ficou', 'pedidos ficaram');
        const line = disabledNotice
            ? `# ${localIso(now)} aviso: o registro ficou desligado das ${clockTime(disabledNotice.from)} às ${clockTime(disabledNotice.until)}`
                + ` depois de ${disabledNotice.failures} falhas seguidas de gravação (${disabledNotice.code}); ${count} sem registro.\n`
            : `# ${localIso(now)} aviso: ${count} sem registro (gravação atrasada).\n`;
        const taken = { lines: [line], dropped, disabledNotice };
        dropped = 0;
        disabledNotice = null;
        return taken;
    }

    function restoreNotices(taken) {
        dropped += taken.dropped;
        if (taken.disabledNotice && !disabledNotice) disabledNotice = taken.disabledNotice;
    }

    function initialDayState(size) {
        return { bytes: size, capped: size >= settings.capBytes, stopped: size >= settings.stopBytes };
    }

    // Os pedidos que entraram na fila antes de o registro saber que o dia passou do teto (o
    // lote que cruza o teto, o primeiro lote depois de ligar) passam aqui pela cota do
    // endereço, como os que chegam depois: um laço de 404 não escapa da cota por ter chegado
    // junto com o teto. Só conta e tira da lista (o render continua sem efeito colateral).
    function applyQuota(day, entries, state, now) {
        let { bytes, capped } = state;
        if (state.stopped) return entries;
        if (bytes === 0) bytes = Buffer.byteLength(headerLine(day));
        return entries.filter(entry => {
            if (!capped && bytes + entry.bytes > settings.capBytes) capped = true;
            if (!capped) {
                bytes += entry.bytes;
                return true;
            }
            if (!entry.important || entry.notice || entry.checked) return true;
            entry.checked = true;
            return withinQuota(entry.ip, now);
        });
    }

    // Texto do lote de um dia, com o teto aplicado. Não muda nada: o estado novo só vale
    // depois que a gravação deu certo.
    function render(day, entries, state, notices, now) {
        let { bytes, capped, stopped } = state;
        let text = '';
        const add = line => {
            text += line;
            bytes += Buffer.byteLength(line);
        };
        if (stopped) return { text, next: state };
        if (bytes === 0) add(headerLine(day));
        notices.forEach(add);
        for (const entry of entries) {
            if (!capped && bytes + entry.bytes > settings.capBytes) {
                capped = true;
                add(`# ${localIso(now)} aviso: ${capMessage()}.\n`);
            }
            if (capped && !entry.important) continue;
            if (bytes + entry.bytes > settings.stopBytes) {
                stopped = true;
                add(`# ${localIso(now)} aviso: ${stopMessage()}.\n`);
                break;
            }
            add(entry.text);
        }
        return { text, next: { bytes, capped, stopped } };
    }

    function disable(error, file) {
        const now = clock();
        const until = new Date(now.getTime() + settings.disableMs);
        disabledUntil = until.getTime();
        dropped += queue.filter(entry => !entry.notice).length;
        queue = [];
        queuedBytes = 0;
        disabledNotice = {
            from: now,
            until,
            failures,
            code: (error && error.code) || oneLine(error && error.message ? error.message : error).slice(0, 60) || 'erro',
        };
        try { reportFailure(error, { file, until, failures }); } catch (reportError) { /* o registro nunca derruba nada */ }
        failures = 0;
    }

    async function appendInDir(dir, file, text) {
        try {
            await fsImpl.promises.appendFile(file, text);
        } catch (error) {
            if (!error || error.code !== 'ENOENT') throw error;
            // Só a pasta logs/: a pasta de dados existe sempre que o servidor está de pé, e
            // não é o registro que vai recriá-la (o teste que apagou a dele, por exemplo).
            try { await fsImpl.promises.mkdir(dir); } catch (mkdirError) { if (!mkdirError || mkdirError.code !== 'EEXIST') throw mkdirError; }
            await fsImpl.promises.appendFile(file, text);
        }
    }

    async function writeBatch(batch) {
        const dir = dirOf();
        const groups = groupByDay(batch);
        for (let index = 0; index < groups.length; index += 1) {
            const { day, entries } = groups[index];
            const file = path.join(dir, fileNameFor(day));
            let state = days.get(day);
            if (!state) {
                let size = 0;
                try { size = (await fsImpl.promises.stat(file)).size; } catch (error) { size = 0; }
                state = days.get(day) || initialDayState(size);
            }
            const now = clock();
            const kept = applyQuota(day, entries, state, now);
            const notices = takeNotices(now);
            const plan = render(day, kept, state, notices.lines, now);
            if (!plan.text) {
                // Dia que parou no teto: o aviso dos pedidos sem registro fica para o próximo arquivo.
                restoreNotices(notices);
                days.set(day, plan.next);
                continue;
            }
            try {
                await appendInDir(dir, file, plan.text);
                days.set(day, plan.next);
                failures = 0;
                reportLimits(file, state, plan.next);
            } catch (error) {
                restoreNotices(notices);
                failures += 1;
                failedWrites += 1;
                const unwritten = kept.concat(groups.slice(index + 1).flatMap(group => group.entries));
                queue = unwritten.concat(queue);
                queuedBytes = queue.reduce((total, entry) => total + entry.bytes, 0);
                while (queuedBytes > settings.maxPendingBytes && queue.length) {
                    const lost = queue.shift();
                    queuedBytes -= lost.bytes;
                    if (!lost.notice) dropped += 1;
                }
                if (failures >= settings.maxFailures) disable(error, file);
                return;
            }
        }
    }

    function flushNow() {
        if (writing) return writing;
        if (!queue.length) return Promise.resolve();
        const batch = queue;
        queue = [];
        queuedBytes = 0;
        // O lote começa depois de 'writing' marcado: o que entrar na fila durante ele (a
        // contagem de uma cota, por exemplo) espera o lote seguinte.
        const current = Promise.resolve().then(() => writeBatch(batch)).catch(() => {}).then(() => {
            writing = null;
            schedule();
        });
        writing = current;
        return current;
    }

    function record(entry) {
        const now = clock();
        if (disabledUntil) {
            if (now.getTime() < disabledUntil) {
                dropped += 1;
                return;
            }
            disabledUntil = 0;
        }
        const day = dayKey(entry.at);
        if (!started) {
            started = true;
            if (exitHook) process.once('exit', flushSync);
        }
        if (day > cleanedDay) cleanup(day);
        const important = isImportant(entry, settings.slowMs);
        // Dia que já passou do teto (estado do último lote gravado): o que não é importante nem
        // entra na fila e cada endereço tem a sua cota por minuto; dia parado: nada entra. O
        // render confere de novo o que entrou antes de o lote saber do teto.
        const state = days.get(day);
        const ip = field(entry.ip, 64);
        if (state && (state.stopped || (state.capped && (!important || !withinQuota(ip, now))))) return;
        const text = formatLine(entry);
        enqueue({ day, text, bytes: Buffer.byteLength(text), important, ip, checked: Boolean(state && state.capped) });
    }

    // Gancho do pedido: anota a hora de chegada e grava a linha no fim da resposta ('finish')
    // ou quando a conexão cai antes ('close' sem 'finish': "abortado"). Nunca lança.
    function observe(req, res) {
        try {
            if (!req || !res || typeof res.once !== 'function') return;
            const method = String(req.method || '').toUpperCase();
            const pathName = routedPath(req);
            if (!shouldRecord(method, pathName)) return;
            const at = clock();
            const startedAt = hrtime();
            const ip = getClientIp(req);
            let done = false;
            const finish = aborted => {
                if (done) return;
                done = true;
                try {
                    record({
                        at,
                        id: req.id,
                        method,
                        path: pathName,
                        status: aborted ? 'abortado' : res.statusCode,
                        ms: Number(hrtime() - startedAt) / 1e6,
                        ip,
                        actor: requestActor(req),
                    });
                } catch (error) { /* o registro nunca atrapalha a resposta */ }
            };
            res.once('finish', () => finish(false));
            res.once('close', () => finish(!res.writableFinished));
        } catch (error) { /* idem */ }
    }

    // Grava agora tudo que já terminou (com a contagem das cotas do minuto) e espera o lote em
    // voo e a limpeza dos arquivos antigos. Para o db.close() (depois dele nada grava na pasta
    // de dados), os testes e quem vai ler o arquivo em seguida (pacote de diagnóstico).
    // Gravação que falha não é repetida aqui: as linhas voltam para a fila e o lote seguinte
    // tenta de novo (assim um arquivo preso por um instante não desliga o registro de uma
    // vez). Nunca lança.
    async function flush() {
        const failedBefore = failedWrites;
        for (let round = 0; round < 50 && failedWrites === failedBefore; round += 1) {
            // A contagem das cotas (também a que o lote anterior acabou de fechar) vai junto.
            try { releaseSummaries(clock()); } catch (error) { /* segue com a fila */ }
            if (!writing && !queue.length) break;
            await (writing || flushNow());
        }
        while (cleaning) await cleaning;
    }

    // Saída do processo: o que está na fila vai com appendFileSync (o lote que já estava sendo
    // gravado termina sozinho ou se perde, no máximo 1 s de pedidos). Duas voltas: a segunda
    // grava a contagem das cotas que a primeira fechou.
    function flushSync() {
        exiting = true; // nada de lote assíncrono daqui em diante
        clearTimer();
        for (let round = 0; round < 2; round += 1) {
            try { releaseSummaries(clock()); } catch (error) { /* segue com a fila */ }
            if (!queue.length) return;
            const batch = queue;
            queue = [];
            queuedBytes = 0;
            writeSync(batch);
        }
    }

    function writeSync(batch) {
        try {
            const dir = dirOf();
            groupByDay(batch).forEach(({ day, entries }) => {
                const file = path.join(dir, fileNameFor(day));
                let state = days.get(day);
                if (!state) {
                    let size = 0;
                    try { size = fsImpl.statSync(file).size; } catch (error) { size = 0; }
                    state = initialDayState(size);
                }
                const now = clock();
                const plan = render(day, applyQuota(day, entries, state, now), state, takeNotices(now).lines, now);
                if (!plan.text) return;
                try {
                    fsImpl.appendFileSync(file, plan.text);
                } catch (error) {
                    if (!error || error.code !== 'ENOENT') return;
                    try { fsImpl.mkdirSync(dir); } catch (mkdirError) { if (!mkdirError || mkdirError.code !== 'EEXIST') return; }
                    try { fsImpl.appendFileSync(file, plan.text); } catch (retryError) { return; }
                }
                days.set(day, plan.next);
                reportLimits(file, state, plan.next);
            });
        } catch (error) { /* saída do processo: nada mais a fazer */ }
    }

    // Situação do registro (para o diagnóstico e os testes). gravando: lote ou limpeza em voo;
    // hoje: o arquivo do dia como o último lote o deixou (null antes do primeiro lote do dia).
    function status() {
        const date = clock();
        const now = date.getTime();
        const today = days.get(dayKey(date));
        return {
            ligado: !disabledUntil || now >= disabledUntil,
            desligadoAte: disabledUntil && now < disabledUntil ? localIso(new Date(disabledUntil)) : null,
            falhasSeguidas: failures,
            pendentes: queue.length,
            gravando: Boolean(writing || cleaning),
            semRegistro: dropped,
            hoje: today ? { bytes: today.bytes, noTeto: today.capped, parado: today.stopped } : null,
            pasta: dirOf(),
        };
    }

    return { observe, flush, flushSync, status };
}

// O registro do servidor (DATA_DIR/logs).
const serverLog = createRequestLog();

module.exports = {
    COLUMNS,
    RETENTION_DAYS,
    DAILY_CAP_BYTES,
    DAILY_STOP_BYTES,
    SLOW_MS,
    CAPPED_LINES_PER_ADDRESS,
    createRequestLog,
    dayKey,
    defaultLogDir,
    fileNameFor,
    localIso,
    parseLine,
    routedPath,
    shouldRecord,
    observe: serverLog.observe,
    flush: serverLog.flush,
    status: serverLog.status,
};
