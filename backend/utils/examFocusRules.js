// Regra de foco da prova: o que acontece quando o aluno sai da tela da prova e volta.
//
// Decidido pelo Alan (fase 4, contrato C4 do G1; lacunas UXA-04, ACS-03 e ACS-X2):
// - Saída da ABA ou da JANELA (tab_blur) e da TELA CHEIA (fullscreen_exit) travam a prova
//   como sempre (questões ocultas, rascunho com folga de 15 s), mas a MESMA sessão que
//   volta dentro do prazo da aplicação destrava sozinha: o navegador manda 'exam_return'
//   e o servidor grava 'focus_return' ("Saiu da tela da prova e voltou em N s"). O prazo é
//   application.focusReturnSeconds, um de FOCUS_RETURN_OPTIONS (0, 30, 60 ou 120 s);
//   aplicação sem o campo (inclusive as de antes desta versão e as de backup antigo) vale
//   60 s. Com 0, a saída trava até o professor liberar (o comportamento de antes).
// - Limite: cada saída que trava a tentativa conta em state.focusExits. A partir da
//   (MAX_AUTO_RETURNS + 1)ª saída na mesma tentativa não há volta automática: só o
//   professor libera. Vale também para a saída da página (recarregar).
// - Saída da PÁGINA (recarregar, fechar): a mesma sessão que volta à tentativa em até
//   PAGE_EXIT_RETURN_WINDOW_MS (60 s fixos, qualquer que seja a regra da aplicação)
//   destrava sozinha no sync seguinte ("Recarregou ou saiu da página e voltou em N s").
// - Sem volta automática: saída pelo botão Sair ou pela navegação (exam_left sem
//   pageExit) e a trava pelo outro aparelho (session_replaced).
// - Acomodação de acessibilidade: aluno com student.accessibility.programaApoio (programa
//   de apoio fora do navegador: lupa, leitor de tela, teclado virtual, ditado) não trava
//   na saída da aba, da janela ou da tela cheia; a saída fica só registrada. Sair pelo
//   botão continua travando. Ausente vale false.
// - Saída da tela cheia pela tecla Esc (viaEscape, a tela da prova decide): fica só
//   registrada, sem trava; as questões ficam ocultas na tela até voltar à tela cheia.
// O tempo em que o servidor esteve fora do ar (application.outages) não conta em nenhum
// dos prazos.
const crypto = require('crypto');

const PAGE_EXIT_RETURN_WINDOW_MS = 60 * 1000;
// Prazo de volta da aplicação (segundos), o padrão e o limite de voltas automáticas por
// tentativa (pergunta 6 do Alan).
const FOCUS_RETURN_OPTIONS = Object.freeze([0, 30, 60, 120]);
const DEFAULT_FOCUS_RETURN_SECONDS = 60;
const MAX_AUTO_RETURNS = 3;
// Saídas da tela que podem voltar sozinhas (a saída da página tem regra própria).
const RETURNABLE_EXIT_KINDS = new Set(['tab_blur', 'fullscreen_exit']);
// Registro gerado pelo servidor quando a volta destrava (fora dos eventos que o navegador
// pode mandar em log-activity).
const FOCUS_RETURN_EVENT = 'focus_return';
// Textos do registro (o Monitor reconhece pelo campo do registro e, sem ele, pelo texto).
const ACCOMMODATION_DETAILS_SUFFIX = ' (acomodação de acessibilidade: não pausa)';
const ESCAPE_EXIT_DETAILS = 'Saiu da tela cheia pela tecla Esc';
// Bloqueio que chega colado à saída da página (a aba fica oculta ou a tela cheia fecha
// enquanto a página descarrega) faz parte da mesma saída. No navegador esses eventos
// saem juntos (milissegundos); a folga cobre só a diferença de chegada pela rede. Uma
// troca de aba de verdade seguida de recarga leva mais que isso e continua travada (a
// tela da prova também já fica pausada na troca de aba e nem registra a saída da página).
const PAGE_EXIT_BURST_MS = 1000;
const PAGE_RETURN_EVENT = 'page_return';
// Trava pelo outro aparelho (P3-S13, D28: a conta entrou em outro aparelho com a prova em
// andamento). Só o professor libera: a volta à página não destrava, um evento de foco
// depois dela não troca o motivo, e o aparelho novo não recebe as questões nem grava
// respostas enquanto ela vale (o aparelho antigo já não tem sessão).
const SESSION_REPLACED_LOCK_REASON = 'session_replaced';

function lockedByOtherDevice(state) {
    return !!state && typeof state === 'object' && state.focusLocked === true
        && state.focusLockReason === SESSION_REPLACED_LOCK_REASON;
}

// Identifica a sessão sem guardar o token no estado da tentativa.
function sessionFingerprint(sessionToken) {
    const token = String(sessionToken || '');
    if (!token) return null;
    return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
}

// Saída da página (pagehide com a prova em andamento): grava o que o retorno precisa
// conferir. Uma prova que já estava travada antes (troca de aba, tela cheia, saída
// pelo botão) continua travada: a saída da página não muda isso e o retorno não destrava.
// Saída nova (a prova não estava travada) conta em state.focusExits; ela e a que chega
// colada a uma trava da aba ou da tela cheia respeitam o limite de voltas automáticas
// (rule.maxAutoReturns, padrão MAX_AUTO_RETURNS). Ela tem a volta
// própria (pageExit): o marcador de volta de uma saída anterior (state.focusExit, que
// sobra depois da liberação do professor ou da volta pela recarga) é apagado, para não
// destravar esta saída por 'exam_return'.
function markPageExit(state, { sessionToken, now = Date.now(), rule = null } = {}) {
    if (!state || typeof state !== 'object') return false;
    // Travada pelo outro aparelho: a saída da página (mesmo colada à trava) não vira volta
    // que destrava. Antes, o aparelho novo mandava a saída da página logo depois do login e
    // o sync seguinte destravava a prova pela regra dos 60 s.
    if (lockedByOtherDevice(state)) return false;
    const lockedBefore = state.focusLocked === true && !state.pageExit
        && Number(state.focusLockedAt) > 0 && now - Number(state.focusLockedAt) > PAGE_EXIT_BURST_MS;
    if (lockedBefore) return false;
    const session = sessionFingerprint(sessionToken);
    if (!session) return false;
    // Saída nova conta; colada a uma trava da aba ou da tela cheia (até PAGE_EXIT_BURST_MS)
    // é a mesma saída e não conta de novo. Nos dois casos, passou do limite de voltas
    // automáticas, a recarga também não destrava: antes, a 4ª saída por troca de aba
    // seguida logo da recarga gravava o pageExit e o sync seguinte destravava sozinho.
    let exits;
    if (state.focusLocked !== true) {
        delete state.focusExit;
        exits = countFocusExit(state);
    } else {
        exits = Number(state.focusExits);
    }
    if (exits > maxAutoReturnsOf(rule)) {
        delete state.pageExit;
        return false;
    }
    state.pageExit = { at: now, session };
    return true;
}

// Outro bloqueio (troca de aba, tela cheia) depois da saída da página: colado a ela, é a
// própria página descarregando; depois disso é um bloqueio novo, que só o professor libera.
function keepPageExitOnLock(state, now = Date.now()) {
    if (!state?.pageExit) return;
    if (now - Number(state.pageExit.at) > PAGE_EXIT_BURST_MS) delete state.pageExit;
}

// Quanto do intervalo [from, to] o servidor passou fora do ar (application.outages,
// gravados pelo servidor: utils/serverLifecycle.js, H3b). Intervalos que se sobrepõem
// contam uma vez.
function outageOverlapMs(outages, from, to) {
    if (!Array.isArray(outages) || !(to > from)) return 0;
    const ranges = outages
        .map(outage => [Math.max(Number(outage && outage.from), from), Math.min(Number(outage && outage.to), to)])
        .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
        .sort((a, b) => a[0] - b[0]);
    let total = 0;
    let coveredUntil = -Infinity;
    ranges.forEach(([start, end]) => {
        const begin = Math.max(start, coveredUntil);
        if (end > begin) total += end - begin;
        coveredUntil = Math.max(coveredUntil, end);
    });
    return total;
}

// A sessão voltou à tentativa (sincronização da página da prova): destrava sozinho se é
// a mesma sessão, dentro do prazo, e a prova está travada por essa saída da página.
// O tempo em que o servidor esteve fora do ar (outages da aplicação) não conta no
// prazo: o aluno que recarregou a página logo antes de uma queda não tinha como voltar
// antes de o servidor voltar (decisão do coordenador, §3; a regra de 60 s continua).
function pageExitReturnDecision(state, { sessionToken, now = Date.now(), outages = null } = {}) {
    const exit = state?.pageExit;
    if (!exit || state.focusLocked !== true) return { unlock: false };
    if (lockedByOtherDevice(state)) return { unlock: false };
    const exitAt = Number(exit.at);
    const elapsedMs = now - exitAt - outageOverlapMs(outages, exitAt, now);
    if (!(PAGE_EXIT_RETURN_WINDOW_MS > 0) || !(elapsedMs >= 0) || elapsedMs > PAGE_EXIT_RETURN_WINDOW_MS) {
        return { unlock: false, expired: elapsedMs > PAGE_EXIT_RETURN_WINDOW_MS };
    }
    if (!exit.session || exit.session !== sessionFingerprint(sessionToken)) return { unlock: false };
    return { unlock: true, seconds: Math.max(0, Math.round(elapsedMs / 1000)) };
}

function pageReturnDetails(seconds) {
    return `Recarregou ou saiu da página e voltou em ${seconds} s (prova destravada sozinha)`;
}

function maxAutoReturnsOf(rule) {
    const value = Number(rule && rule.maxAutoReturns);
    return Number.isInteger(value) && value >= 0 ? value : MAX_AUTO_RETURNS;
}

// Mais uma saída que trava a tentativa (state.focusExits; estado antigo sem o campo vale 0).
function countFocusExit(state) {
    const before = Number(state.focusExits);
    state.focusExits = (Number.isInteger(before) && before > 0 ? before : 0) + 1;
    return state.focusExits;
}

// Prazo de volta de uma aplicação, em segundos: um de FOCUS_RETURN_OPTIONS; ausente,
// vazio ou fora da lista vale o padrão (60 s).
function focusReturnSecondsOf(application) {
    const raw = application && typeof application === 'object' ? application.focusReturnSeconds : undefined;
    if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean') return DEFAULT_FOCUS_RETURN_SECONDS;
    const value = Number(raw);
    return FOCUS_RETURN_OPTIONS.includes(value) ? value : DEFAULT_FOCUS_RETURN_SECONDS;
}

// Acomodação do cadastro: programa de apoio fora do navegador (ausente vale false).
function hasFocusAccommodation(student) {
    const access = student && typeof student === 'object' ? student.accessibility : null;
    return !!access && typeof access === 'object' && access.programaApoio === true;
}

// Regra de foco de um aluno numa aplicação: { returnSeconds, maxAutoReturns, accommodation }.
// Sem aplicação (prova de antes das aplicações), o padrão.
function focusRuleFor(application, student) {
    return {
        returnSeconds: focusReturnSecondsOf(application),
        maxAutoReturns: MAX_AUTO_RETURNS,
        accommodation: hasFocusAccommodation(student),
    };
}

// Saída da tela que vai travar a tentativa (chamar ANTES de gravar a trava). Saída nova
// (a tentativa não estava travada) conta em state.focusExits; se ela pode voltar sozinha
// (aba, janela ou tela cheia, prazo maior que 0, dentro do limite e com sessão), grava
// state.focusExit = { at, session, kind, windowMs, exit }, em que exit é o número desta
// saída (state.focusExits): o marcador só vale para a saída que travou por último (veja
// currentFocusExit). Com a tentativa já travada é a mesma
// saída (a aba oculta e a tela cheia chegam juntas da troca de janela): nada muda.
// A saída pelo botão ou pela navegação (outro kind) conta e apaga a volta automática.
// Devolve o focusExit que vale (ou null).
function markFocusExit(state, { sessionToken, kind, now = Date.now(), rule = null } = {}) {
    if (!state || typeof state !== 'object') return null;
    if (lockedByOtherDevice(state)) return null;
    const returnable = RETURNABLE_EXIT_KINDS.has(kind);
    if (state.focusLocked === true) {
        if (!returnable) delete state.focusExit;
        return currentFocusExit(state);
    }
    const exits = countFocusExit(state);
    const returnSeconds = rule && Number.isFinite(Number(rule.returnSeconds))
        ? Number(rule.returnSeconds)
        : DEFAULT_FOCUS_RETURN_SECONDS;
    const session = sessionFingerprint(sessionToken);
    if (!returnable || !(returnSeconds > 0) || exits > maxAutoReturnsOf(rule) || !session) {
        delete state.focusExit;
        return null;
    }
    state.focusExit = { at: now, session, kind, windowMs: returnSeconds * 1000, exit: exits };
    return state.focusExit;
}

// O marcador de volta que vale para a trava atual, ou null. Ele é da saída que travou por
// último quando o número gravado nele é o da contagem de saídas da tentativa: um marcador
// de uma saída anterior (que o professor liberou ou que voltou pela recarga, seguida de
// outra saída por outro caminho) não destrava a saída nova nem anuncia prazo para ela.
function currentFocusExit(state) {
    const exit = state && typeof state === 'object' ? state.focusExit : null;
    if (!exit || typeof exit !== 'object' || state.focusLocked !== true) return null;
    if (lockedByOtherDevice(state)) return null;
    const exits = Number(state.focusExits);
    if (!Number.isInteger(exits) || exits < 1 || Number(exit.exit) !== exits) return null;
    return exit;
}

// A sessão voltou à tela da prova ('exam_return'): destrava sozinho se a tentativa está
// travada por uma saída que pode voltar, é a mesma sessão e está dentro do prazo (sem o
// tempo em que o servidor esteve fora do ar). A saída que o professor já liberou não vale
// mais (focusUnlockedAt depois dela), nem a de uma saída anterior (currentFocusExit).
// Devolve { unlock, seconds, expired }.
function focusReturnDecision(state, { sessionToken, now = Date.now(), outages = null } = {}) {
    const exit = currentFocusExit(state);
    if (!exit) return { unlock: false, seconds: null, expired: false };
    const exitAt = Number(exit.at);
    const windowMs = Number(exit.windowMs);
    if (!Number.isFinite(exitAt) || !(windowMs > 0)) return { unlock: false, seconds: null, expired: true };
    if (Number(state.focusUnlockedAt) > exitAt) return { unlock: false, seconds: null, expired: true };
    const elapsedMs = now - exitAt - outageOverlapMs(outages, exitAt, now);
    if (!(elapsedMs >= 0)) return { unlock: false, seconds: null, expired: false };
    if (elapsedMs > windowMs) return { unlock: false, seconds: null, expired: true };
    if (!exit.session || exit.session !== sessionFingerprint(sessionToken)) return { unlock: false, seconds: null, expired: false };
    return { unlock: true, seconds: Math.max(0, Math.round(elapsedMs / 1000)), expired: false };
}

// Segundos que ainda restam para voltar sozinho (null se a tentativa não pode voltar sozinha).
function focusReturnSecondsLeft(state, { now = Date.now(), outages = null } = {}) {
    const exit = currentFocusExit(state);
    if (!exit) return null;
    const exitAt = Number(exit.at);
    const windowMs = Number(exit.windowMs);
    if (!Number.isFinite(exitAt) || !(windowMs > 0) || Number(state.focusUnlockedAt) > exitAt) return null;
    const elapsedMs = Math.max(0, now - exitAt - outageOverlapMs(outages, exitAt, now));
    if (elapsedMs > windowMs) return null;
    return Math.ceil((windowMs - elapsedMs) / 1000);
}

function focusReturnDetails(seconds) {
    return `Saiu da tela da prova e voltou em ${seconds} s (prova destravada sozinha)`;
}

module.exports = {
    ACCOMMODATION_DETAILS_SUFFIX,
    DEFAULT_FOCUS_RETURN_SECONDS,
    ESCAPE_EXIT_DETAILS,
    FOCUS_RETURN_EVENT,
    FOCUS_RETURN_OPTIONS,
    MAX_AUTO_RETURNS,
    PAGE_EXIT_BURST_MS,
    PAGE_EXIT_RETURN_WINDOW_MS,
    PAGE_RETURN_EVENT,
    SESSION_REPLACED_LOCK_REASON,
    currentFocusExit,
    focusReturnDecision,
    focusReturnDetails,
    focusReturnSecondsLeft,
    focusReturnSecondsOf,
    focusRuleFor,
    hasFocusAccommodation,
    keepPageExitOnLock,
    lockedByOtherDevice,
    markFocusExit,
    markPageExit,
    outageOverlapMs,
    pageExitReturnDecision,
    pageReturnDetails,
    sessionFingerprint,
};
