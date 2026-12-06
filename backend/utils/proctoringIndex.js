// Registros de foco da prova sem varrer a lista inteira (fase 4, AG21: DES-16 do G5,
// decisão D13; ENG-19 do G6, decisão D11).
//
// 1) Índice derivado de db.memory.proctoringLogs (createProctoringIndex).
//    Antes o POST /api/student/log-activity lia a lista inteira duas vezes a cada evento
//    (repetido em menos de 1 s e "uma vez por tentativa"): com um ano de dados, dezenas de
//    milhares de registros por saída de tela de cada aluno, na rota mais quente da prova.
//    Agora a consulta usa um índice em memória, derivado da própria lista (sem coleção
//    nova, sem migração e fora do backup):
//    - guardado num WeakMap pela identidade do array. Restauração de backup, retenção,
//      exclusão de aluno e a semente da demonstração gravam um array novo: o índice é
//      refeito na consulta seguinte. Também é refeito quando o array encolhe ou o último
//      registro que ele conhecia saiu do lugar (splice);
//    - o que qualquer rota acrescenta com push (log-activity, sync, Monitor, troca de IP)
//      entra na consulta seguinte, lendo só os registros novos;
//    - ele guarda referências aos registros, e a consulta confere os campos do registro
//      na hora (e-mail, tipo, aplicação ou prova, tentativa e horário). Um registro mudado
//      no lugar (troca de e-mail, mesclar cadastros) não gera repetido falso: a referência
//      que não confere mais faz o índice ser refeito e, se ainda assim não conferir, a
//      consulta faz a varredura de antes. Limite conhecido: o registro renomeado para o
//      e-mail novo só entra no índice quando ele for refeito (reinício do servidor ou
//      array trocado); o efeito é só na janela de 1 s e no "uma vez por tentativa" de
//      registros sem tentativa, nunca numa trava.
//
// 2) Memória dos eventId recentes (createRecentEventIds).
//    O navegador manda cada evento de antifraude com um eventId (web/src/lib/
//    examEventOutbox.js, contrato C-G6-5) e tenta de novo quando a resposta não chega.
//    Se o primeiro pedido chegou e só a resposta se perdeu, a nova tentativa traz o mesmo
//    eventId: o servidor responde sem gravar de novo (a saída não dobra no Monitor nem
//    conta duas vezes no limite de voltas). A memória guarda, por tentativa, os 200
//    eventId mais recentes por 2 h; fica só na memória do processo (um reinício do
//    servidor esquece, como a sessão da tela da prova esquece a fila ao fechar a aba).

const RECENT_EVENT_IDS_PER_SCOPE = 200;
const RECENT_EVENT_IDS_TTL_MS = 2 * 60 * 60 * 1000;
const RECENT_EVENT_IDS_SWEEP_MS = 10 * 60 * 1000;

function timestampOf(log) {
    return Number((log && log.timestamp) || 0);
}

function isRecord(log) {
    return !!log && typeof log === 'object';
}

// Chaves sem colisão entre texto e número ('5' e 5) nem entre campos.
function scopeKey(type, email, kind, value) {
    return JSON.stringify([type, email, kind, value]);
}

function attemptKey(type, attemptId, email) {
    return attemptId ? JSON.stringify([type, 't', attemptId]) : JSON.stringify([type, 'n', email]);
}

// O mesmo critério da rota: o aluno, um dos tipos e a aplicação (ou a prova, quando o
// evento não tem aplicação).
function inScope(log, { email, types, applicationId, examKey }) {
    return isRecord(log)
        && log.studentEmail === email
        && types.has(log.eventType)
        && (applicationId != null ? log.applicationId === applicationId : log.examKey === examKey);
}

function inAttempt(log, attemptId) {
    return attemptId ? log.attemptId === attemptId : !log.attemptId;
}

function typeSet(types) {
    if (types instanceof Set) return types;
    return new Set(Array.isArray(types) ? types : [types]);
}

// attemptEvents: os tipos consultados por tentativa (hasAttemptEvent); só eles entram no
// índice por tentativa, para ele não guardar uma referência por registro à toa.
function createProctoringIndex({ attemptEvents = [] } = {}) {
    const attemptTypes = new Set(attemptEvents);
    const cache = new WeakMap();
    let builds = 0;

    function add(index, log) {
        if (!isRecord(log)) return;
        const type = log.eventType;
        const email = log.studentEmail;
        const ts = timestampOf(log);
        const keep = key => {
            const current = index.latest.get(key);
            const currentTs = current ? timestampOf(current) : NaN;
            // NaN nunca vence (a rota também não conta registro sem horário válido).
            if (!current || Number.isNaN(currentTs) || ts >= currentTs) index.latest.set(key, log);
        };
        if (log.applicationId != null) keep(scopeKey(type, email, 'a', log.applicationId));
        if (log.examKey != null) keep(scopeKey(type, email, 'p', log.examKey));
        if (attemptTypes.has(type)) {
            const key = attemptKey(type, log.attemptId, email);
            const list = index.attempts.get(key);
            if (list) list.push(log);
            else index.attempts.set(key, [log]);
        }
    }

    function build(logs) {
        builds += 1;
        const index = { length: logs.length, last: logs.length ? logs[logs.length - 1] : undefined, latest: new Map(), attempts: new Map() };
        for (let position = 0; position < logs.length; position += 1) add(index, logs[position]);
        return index;
    }

    // O índice em dia com o array: o mesmo, só com registros novos no fim, recebe os novos;
    // trocado, encolhido ou mexido no meio, é refeito.
    function current(logs, { rebuild = false } = {}) {
        let index = rebuild ? null : cache.get(logs);
        const length = logs.length;
        const intact = index && length >= index.length
            && (index.length === 0 || logs[index.length - 1] === index.last);
        if (!intact) {
            index = build(logs);
            cache.set(logs, index);
            return index;
        }
        if (length > index.length) {
            for (let position = index.length; position < length; position += 1) add(index, logs[position]);
            index.length = length;
            index.last = logs[length - 1];
        }
        return index;
    }

    // Maior horário (timestamp) entre os registros do aluno com um destes tipos, na
    // aplicação (applicationId) ou, sem ela, na prova (examKey); null quando não há.
    // Equivale a procurar na lista um registro "de menos de 1 s": se algum serve, o mais
    // recente também serve.
    function latestTimestamp(logs, scope) {
        if (!Array.isArray(logs) || !logs.length) return null;
        const query = { ...scope, types: typeSet(scope.types) };
        const kind = query.applicationId != null ? 'a' : 'p';
        const value = query.applicationId != null ? query.applicationId : query.examKey;
        const lookup = index => {
            let best = null;
            for (const type of query.types) {
                const log = index.latest.get(scopeKey(type, query.email, kind, value));
                if (!log) continue;
                // Mudado no lugar depois de entrar no índice: o índice não vale mais.
                if (!inScope(log, query)) return undefined;
                const ts = timestampOf(log);
                if (!Number.isNaN(ts) && (best === null || ts > best)) best = ts;
            }
            return best;
        };
        let found = lookup(current(logs));
        if (found === undefined) found = lookup(current(logs, { rebuild: true }));
        if (found !== undefined) return found;
        // Reserva: a varredura de antes (o índice refeito ainda não confere).
        let best = null;
        for (const log of logs) {
            if (!inScope(log, query)) continue;
            const ts = timestampOf(log);
            if (!Number.isNaN(ts) && (best === null || ts > best)) best = ts;
        }
        return best;
    }

    // Há registro do aluno com um destes tipos, na aplicação (ou na prova) e na tentativa
    // (attemptId; sem ela, entre os registros sem tentativa)?
    function hasAttemptEvent(logs, scope) {
        if (!Array.isArray(logs) || !logs.length) return false;
        const query = { ...scope, types: typeSet(scope.types) };
        const attemptId = query.attemptId || null;
        const matches = log => inScope(log, query) && inAttempt(log, attemptId);
        // Tipo fora do índice por tentativa: a varredura de antes.
        if ([...query.types].some(type => !attemptTypes.has(type))) return logs.some(matches);
        const index = current(logs);
        for (const type of query.types) {
            const list = index.attempts.get(attemptKey(type, attemptId, query.email));
            if (list && list.some(matches)) return true;
        }
        return false;
    }

    return {
        latestTimestamp,
        hasAttemptEvent,
        // Quantas vezes o índice foi montado do zero (para os testes).
        buildCount: () => builds,
    };
}

// Últimos eventId vistos por escopo (a tentativa do aluno): até `perScope` por escopo,
// cada um lembrado por `ttlMs`. seen() não muda nada; remember() guarda (o mesmo eventId
// lembrado de novo vai para o fim da fila).
function createRecentEventIds({ perScope = RECENT_EVENT_IDS_PER_SCOPE, ttlMs = RECENT_EVENT_IDS_TTL_MS, sweepEveryMs = RECENT_EVENT_IDS_SWEEP_MS } = {}) {
    const scopes = new Map();
    let lastSweep = 0;

    // Tira os vencidos de todos os escopos de tempos em tempos (a ordem de cada escopo é a
    // ordem de chegada, então para no primeiro que ainda vale).
    function sweep(now) {
        if (now - lastSweep < sweepEveryMs) return;
        lastSweep = now;
        for (const [scope, ids] of scopes) {
            for (const [eventId, at] of ids) {
                if (now - at < ttlMs) break;
                ids.delete(eventId);
            }
            if (!ids.size) scopes.delete(scope);
        }
    }

    function seen(scope, eventId, now = Date.now()) {
        if (!scope || !eventId) return false;
        const ids = scopes.get(scope);
        if (!ids) return false;
        const at = ids.get(eventId);
        return at !== undefined && now - at < ttlMs;
    }

    function remember(scope, eventId, now = Date.now()) {
        if (!scope || !eventId) return;
        sweep(now);
        let ids = scopes.get(scope);
        if (!ids) {
            ids = new Map();
            scopes.set(scope, ids);
        }
        ids.delete(eventId);
        ids.set(eventId, now);
        while (ids.size > perScope) ids.delete(ids.keys().next().value);
    }

    return {
        seen,
        remember,
        size: () => [...scopes.values()].reduce((total, ids) => total + ids.size, 0),
        clear: () => { scopes.clear(); lastSweep = 0; },
    };
}

module.exports = {
    RECENT_EVENT_IDS_PER_SCOPE,
    RECENT_EVENT_IDS_TTL_MS,
    createProctoringIndex,
    createRecentEventIds,
};
