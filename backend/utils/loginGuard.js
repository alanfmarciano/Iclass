// ---------------------------------------------------------------------------
// Atraso progressivo por conta no login (H5b; SEG-06, decisão 6 do Alan): sem trava
// definitiva, e o professor libera na hora.
//
// Chave: '<student|admin>:<e-mail em minúsculas>' (accountKey). Cada senha errada da
// conta conta uma falha (também a senha atual errada na troca de senha e o e-mail que
// não existe, para a resposta não revelar quais contas existem). Da 5.ª falha seguida em
// diante, a conta espera antes de tentar de novo: 30 s, 1, 2, 4 e 8 min, e depois 15 min
// a cada falha (30 s × 2^(n−5), no máximo 15 min). Durante a espera o login responde 429
// sem conferir a senha e sem contar outra falha. A senha certa zera a conta, e o
// "Liberar login" do professor (clear) também.
//
// Só na memória (Map): reiniciar o servidor zera tudo, e nada vai para o banco nem para
// o backup. Uma conta some 24 h depois da última falha; acima de 10.000 contas, sai a
// que errou há mais tempo (o Map guarda a ordem da última falha). Todas as funções
// aceitam `now`, para os testes.
//
// Trilha N (modo servidor, utils/serverMode.js; revisão de segurança do N1b): no
// servidor alugado o IClass fica na internet, e com a espera valendo para a conta
// inteira qualquer pessoa deixaria a conta de outra esperando (5 senhas erradas, e 1
// pedido por espera para renovar), até a senha certa vinda de casa. Ali, check e
// recordFailure recebem também o endereço de quem tenta ({ address }: o IP do visitante,
// que o Caddy manda no X-Forwarded-For), e a espera vale para os endereços de onde a
// senha desta conta foi errada na sequência (failedAddresses; IPv6 pelo bloco /64, o de
// uma casa ou de um aparelho). De um endereço que não errou, a senha é conferida: a certa
// entra e zera a conta, a errada conta mais uma falha (a espera cresce) e põe o endereço
// na lista. A lista guarda até 20 endereços por sequência (MAX_FAILED_ADDRESSES): com ela
// cheia (muitos endereços tentando a mesma conta, cara de ataque espalhado), a espera
// volta a valer para todos, como antes; assim quem tenta adivinhar ganha no máximo 20
// conferências a mais por sequência. Endereço desconhecido espera como antes. No modo
// local nada muda (a rede é a da escola, e a lista nem é guardada).
// ---------------------------------------------------------------------------

const net = require('net');
const serverMode = require('./serverMode.js');

const FAILURES_BEFORE_DELAY = 5;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 15 * 60 * 1000;
const ENTRY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 10000;
const MAX_FAILED_ADDRESSES = 20;

const entries = new Map();

function accountKey(kind, email) {
    const prefix = kind === 'admin' ? 'admin' : 'student';
    return `${prefix}:${String(email || '').trim().toLowerCase()}`;
}

// Espera depois da n-ésima falha seguida (0 antes da 5.ª).
function delayAfterFailures(failures) {
    const n = Number(failures) || 0;
    if (n < FAILURES_BEFORE_DELAY) return 0;
    return Math.min(BASE_DELAY_MS * (2 ** (n - FAILURES_BEFORE_DELAY)), MAX_DELAY_MS);
}

// Entrada viva da chave (a vencida sai na hora).
function liveEntry(key, now) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (now - entry.lastFailureAt > ENTRY_TTL_MS) {
        entries.delete(key);
        return null;
    }
    return entry;
}

// --- Trilha N: espera pelo endereço no modo servidor (ver o começo do arquivo) ---------
// Os 4 primeiros grupos (o /64) de um IPv6 já validado, por extenso e sem zeros à esquerda.
function ipv6Prefix64(value) {
    let text = value;
    // IPv4 escrito no fim (64:ff9b::1.2.3.4) vira os dois últimos grupos.
    const tailV4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
    if (tailV4) {
        const [a, b, c, d] = tailV4.slice(1).map(Number);
        text = `${text.slice(0, tailV4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    }
    const [head, tail] = text.split('::');
    const first = head ? head.split(':') : [];
    const last = tail === undefined || tail === '' ? [] : tail.split(':');
    const groups = [...first, ...Array(Math.max(0, 8 - first.length - last.length)).fill('0'), ...last];
    return `${groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':')}::/64`;
}

// O endereço como a lista guarda: IPv4 inteiro (também o ::ffff:1.2.3.4), IPv6 pelo /64;
// '' quando não é um IP.
function addressBucket(address) {
    const value = String(address || '').trim().toLowerCase().replace(/%.*$/, '');
    if (value.startsWith('::ffff:') && net.isIP(value.slice(7)) === 4) return value.slice(7);
    if (net.isIP(value) === 4) return value;
    if (net.isIP(value) === 6) return ipv6Prefix64(value);
    return '';
}

// No modo servidor, a conta que espera ainda confere a senha deste endereço? Só se ele
// não errou a senha desta conta na sequência e a lista não está cheia.
function passesByAddress(entry, address) {
    if (!serverMode.isServerMode() || !entry || !Array.isArray(entry.failedAddresses)) return false;
    const bucket = addressBucket(address);
    return !!bucket && entry.failedAddresses.length < MAX_FAILED_ADDRESSES && !entry.failedAddresses.includes(bucket);
}

// A lista de endereços depois de mais uma falha (só no modo servidor; null no local).
function failedAddressesAfter(previous, address) {
    if (!serverMode.isServerMode()) return null;
    const list = previous && Array.isArray(previous.failedAddresses) ? previous.failedAddresses.slice() : [];
    const bucket = addressBucket(address);
    if (bucket && !list.includes(bucket) && list.length < MAX_FAILED_ADDRESSES) list.push(bucket);
    return list;
}

// { delayed, retryAfterSeconds, retryAt, failures }: a conta está esperando agora? No
// modo servidor, `address` é quem tenta (trilha N): de um endereço que não errou a senha
// desta conta, delayed é false (com otherAddress: true) mesmo durante a espera.
function check(key, now = Date.now(), { address } = {}) {
    const entry = liveEntry(key, now);
    if (!entry || !entry.retryAt || entry.retryAt <= now) {
        return { delayed: false, retryAfterSeconds: 0, retryAt: entry && entry.retryAt ? entry.retryAt : null, failures: entry ? entry.failures : 0 };
    }
    if (passesByAddress(entry, address)) {
        return { delayed: false, retryAfterSeconds: 0, retryAt: entry.retryAt, failures: entry.failures, otherAddress: true };
    }
    return {
        delayed: true,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.retryAt - now) / 1000)),
        retryAt: entry.retryAt,
        failures: entry.failures,
    };
}

function evictOldest() {
    while (entries.size > MAX_ENTRIES) {
        const oldest = entries.keys().next().value;
        entries.delete(oldest);
    }
}

// Mais uma senha errada. Devolve o estado depois dela (como check). No modo servidor,
// `address` entra na lista de endereços que erraram (trilha N).
function recordFailure(key, now = Date.now(), { address } = {}) {
    const previous = liveEntry(key, now);
    const failures = (previous ? previous.failures : 0) + 1;
    const delay = delayAfterFailures(failures);
    const entry = { failures, lastFailureAt: now, retryAt: delay ? now + delay : null };
    const failedAddresses = failedAddressesAfter(previous, address);
    if (failedAddresses) entry.failedAddresses = failedAddresses;
    // Apaga e grava de novo: a chave vai para o fim da ordem (a mais recente).
    entries.delete(key);
    entries.set(key, entry);
    evictOldest();
    return check(key, now, { address });
}

function recordSuccess(key) {
    entries.delete(key);
}

// "Liberar login" do professor: a conta volta a entrar na hora. Devolve se havia algo.
function clear(key) {
    return entries.delete(key);
}

// Situação da conta para as telas (selo em Alunos e Contas, fila "Precisa de você"):
// { failures, retryAt } quando ela já chegou ao atraso (5 falhas ou mais) e ainda está
// na memória, ou null. retryAt pode já ter passado (a conta não espera mais, mas a
// próxima senha errada volta a atrasar).
function protectionFor(key, now = Date.now()) {
    const entry = liveEntry(key, now);
    if (!entry || entry.failures < FAILURES_BEFORE_DELAY) return null;
    return { failures: entry.failures, retryAt: entry.retryAt };
}

// E-mails (em minúsculas) das contas do tipo com atraso ativo ou já atingido.
function protectedEmails(kind, now = Date.now()) {
    const prefix = `${kind === 'admin' ? 'admin' : 'student'}:`;
    const emails = [];
    for (const key of [...entries.keys()]) {
        if (!key.startsWith(prefix)) continue;
        if (protectionFor(key, now)) emails.push(key.slice(prefix.length));
    }
    return emails;
}

function size() {
    return entries.size;
}

function resetForTests() {
    entries.clear();
}

module.exports = {
    FAILURES_BEFORE_DELAY,
    BASE_DELAY_MS,
    MAX_DELAY_MS,
    ENTRY_TTL_MS,
    MAX_ENTRIES,
    MAX_FAILED_ADDRESSES,
    accountKey,
    addressBucket,
    delayAfterFailures,
    check,
    recordFailure,
    recordSuccess,
    clear,
    protectionFor,
    protectedEmails,
    size,
    resetForTests,
};
