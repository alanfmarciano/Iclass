// Espera do login no modo servidor (trilha N; revisão de segurança do N1b): as senhas
// erradas de um endereço não deixam a conta esperando para quem tenta de outro.
//
// Antes: o atraso progressivo por conta (utils/loginGuard.js, H5b, decisão 6 do Alan)
// valia para a conta inteira. Na rede da escola isso já era assim; no servidor alugado, na
// internet, qualquer pessoa trancava o login de qualquer conta (aluno ou professor) com 5
// senhas erradas e renovava a espera com 1 pedido por vez: até a senha certa, vinda de
// casa, recebia 429. Agora, no modo servidor, a espera vale para os endereços que erraram
// a senha da conta na sequência (IPv6 pelo bloco /64), até 20 endereços; com a lista
// cheia, vale para todos, como antes. No modo local nada muda.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-servidor-login-espera-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
delete process.env.TEST_MODE;
delete process.env.ICLASS_TEST_REMOTE_IPS;

const PUBLIC = 'https://iclass.escola.test';
const ENV_NAMES = ['ICLASS_MODO', 'ICLASS_URL_PUBLICA', 'ICLASS_HOST'];
const saved = Object.fromEntries(ENV_NAMES.map(name => [name, process.env[name]]));

const serverMode = require('../../backend/utils/serverMode.js');
const loginGuard = require('../../backend/utils/loginGuard.js');
const rateLimiter = require('../../backend/utils/rateLimit.js');
const passwordLogin = require('../../backend/utils/passwordLogin.js');
const security = require('../../backend/utils/security.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const PROF = { email: 'prof@espera.local', password: 'Lousa-Verde-2026' };
const ANA = { email: 'ana@espera.local', password: 'Caderno-Azul-2026' };
const ATTACKER = '198.51.100.66';
const HOME = '203.0.113.200';

function setMode(values) {
    for (const name of ENV_NAMES) {
        if (values[name] === undefined) delete process.env[name];
        else process.env[name] = values[name];
    }
    serverMode.resetForTests();
}

const serverModeOn = () => setMode({ ICLASS_MODO: 'servidor', ICLASS_URL_PUBLICA: PUBLIC });
const localMode = () => setMode({});

function seed() {
    db.memory.config = { ...(db.memory.config || {}), settings: {} };
    db.memory.admins = [{ email: PROF.email, name: 'Professora', role: 'admin', password: db.hashPassword(PROF.password) }];
    db.memory.students = [{ email: ANA.email, name: 'Ana', password: db.hashPassword(ANA.password), classes: ['1DES'], studentClass: '1DES', status: 'Ativo' }];
    db.memory.sessions = {};
    db.memory.adminSessions = {};
    db.memory.classes = [{ name: '1DES', courseId: 'DES' }];
    db.memory.courses = [{ id: 'DES', name: 'Desenvolvimento' }];
    db.memory.loginLogs = [];
    db.memory.auditLogs = [];
}

function resetGuards() {
    loginGuard.resetForTests();
    rateLimiter.resetForTests();
    passwordLogin.resetForTests();
    security.cancelLoginLogSave();
}

// Pedido como o Caddy repassa: do loopback, pela conexão segura, com o IP do visitante.
function viaProxy(app, pathName, body, visitor) {
    return request(app).post(pathName)
        .set('x-forwarded-proto', 'https')
        .set('x-forwarded-for', visitor)
        .send(body);
}

test.before(async () => { await db.init(); });
test.beforeEach(() => { seed(); resetGuards(); });
test.after(async () => {
    setMode(saved);
    security.cancelLoginLogSave();
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-SERVIDOR-011] endereço da lista: IPv4 inteiro, IPv4 dentro do IPv6 e IPv6 pelo bloco /64', () => {
    assert.equal(loginGuard.addressBucket('203.0.113.9'), '203.0.113.9');
    assert.equal(loginGuard.addressBucket('::ffff:203.0.113.9'), '203.0.113.9');
    assert.equal(loginGuard.addressBucket('::FFFF:203.0.113.9'), '203.0.113.9');
    // Mesmo /64, escrito de jeitos diferentes: mesma chave.
    const home = loginGuard.addressBucket('2001:db8:1:2::1');
    assert.equal(home, '2001:db8:1:2::/64');
    assert.equal(loginGuard.addressBucket('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), home);
    assert.equal(loginGuard.addressBucket('2001:DB8:1:2:0:0:0:99'), home);
    assert.equal(loginGuard.addressBucket('fe80::1%eth0'), 'fe80:0:0:0::/64');
    assert.equal(loginGuard.addressBucket('2001:db8::'), '2001:db8:0:0::/64');
    assert.equal(loginGuard.addressBucket('::'), '0:0:0:0::/64');
    assert.equal(loginGuard.addressBucket('64:ff9b::198.51.100.1'), '64:ff9b:0:0::/64');
    assert.equal(loginGuard.addressBucket('1:2:3:4:5:6:198.51.100.1'), '1:2:3:4::/64');
    // Outro /64: outra chave.
    assert.notEqual(loginGuard.addressBucket('2001:db8:1:3::1'), home);
    // O que não é IP não entra na lista (e espera como antes).
    for (const value of ['', null, undefined, 'abc', '1.2.3', '999.1.1.1', '::ffff:999.1.1.1', 'g::1']) {
        assert.equal(loginGuard.addressBucket(value), '', String(value));
    }
});

test('[UC-SERVIDOR-011] modo servidor: a conta espera só para os endereços que erraram, até 20; com a lista cheia, para todos', () => {
    serverModeOn();
    try {
        const key = loginGuard.accountKey('admin', PROF.email);
        const t0 = 5_000_000;
        for (let n = 1; n <= 5; n += 1) loginGuard.recordFailure(key, t0, { address: ATTACKER });
        assert.equal(loginGuard.check(key, t0 + 1000, { address: ATTACKER }).delayed, true, 'quem errou espera');
        assert.equal(loginGuard.check(key, t0 + 1000).delayed, true, 'sem endereço, espera como antes');
        assert.equal(loginGuard.check(key, t0 + 1000, { address: 'nao-e-ip' }).delayed, true, 'endereço desconhecido espera');
        const other = loginGuard.check(key, t0 + 1000, { address: HOME });
        assert.equal(other.delayed, false, 'de outro endereço, a senha é conferida');
        assert.equal(other.otherAddress, true);
        assert.equal(other.failures, 5);
        // O selo "Login em espera" continua (a conta está sob ataque).
        assert.deepEqual(loginGuard.protectionFor(key, t0 + 1000), { failures: 5, retryAt: t0 + 30e3 });

        // A senha errada de outro endereço conta, aumenta a espera e põe o endereço na lista.
        const wrong = loginGuard.recordFailure(key, t0 + 2000, { address: HOME });
        assert.equal(wrong.delayed, true);
        assert.equal(wrong.failures, 6);
        assert.equal(wrong.retryAfterSeconds, 60);
        assert.equal(loginGuard.check(key, t0 + 3000, { address: HOME }).delayed, true);
        assert.equal(loginGuard.check(key, t0 + 3000, { address: '::ffff:203.0.113.200' }).delayed, true, 'o mesmo IPv4 escrito como IPv6');

        // Até 20 endereços por sequência: o 21.º já espera, como no modo local.
        for (let i = 3; i <= loginGuard.MAX_FAILED_ADDRESSES; i += 1) {
            assert.equal(loginGuard.check(key, t0 + 4000, { address: `192.0.2.${i}` }).delayed, false, `endereço ${i}`);
            loginGuard.recordFailure(key, t0 + 4000, { address: `192.0.2.${i}` });
        }
        const full = loginGuard.check(key, t0 + 5000, { address: '192.0.2.250' });
        assert.equal(full.delayed, true, 'lista cheia: a espera vale para todos');
        assert.equal(full.otherAddress, undefined);
        // Depois da espera, todos voltam a tentar (como antes).
        assert.equal(loginGuard.check(key, t0 + 5000 + loginGuard.MAX_DELAY_MS, { address: '192.0.2.250' }).delayed, false);

        // A senha certa zera a conta (com a lista), e o "Liberar login" também.
        loginGuard.recordSuccess(key);
        assert.equal(loginGuard.check(key, t0 + 6000, { address: ATTACKER }).failures, 0);
        for (let n = 1; n <= 5; n += 1) loginGuard.recordFailure(key, t0 + 7000, { address: ATTACKER });
        assert.equal(loginGuard.clear(key), true);
        assert.equal(loginGuard.check(key, t0 + 7000, { address: ATTACKER }).delayed, false);

        // IPv6: o mesmo /64 espera junto; outro /64 não.
        for (let n = 1; n <= 5; n += 1) loginGuard.recordFailure(key, t0 + 8000, { address: '2001:db8:1:2::1' });
        assert.equal(loginGuard.check(key, t0 + 8000, { address: '2001:db8:1:2::abcd' }).delayed, true);
        assert.equal(loginGuard.check(key, t0 + 8000, { address: '2001:db8:1:3::1' }).delayed, false);
    } finally {
        localMode();
    }
});

test('[UC-SERVIDOR-011] modo local: a espera continua valendo para a conta inteira e a lista nem é guardada', () => {
    localMode();
    const key = loginGuard.accountKey('student', ANA.email);
    const t0 = 9_000_000;
    for (let n = 1; n <= 5; n += 1) loginGuard.recordFailure(key, t0, { address: ATTACKER });
    const other = loginGuard.check(key, t0 + 1000, { address: HOME });
    assert.equal(other.delayed, true, 'no modo local o endereço não muda nada');
    assert.equal(other.otherAddress, undefined);
    assert.deepEqual(Object.keys(other).sort(), ['delayed', 'failures', 'retryAfterSeconds', 'retryAt']);
});

test('[UC-SERVIDOR-011] modo servidor pela API: 5 senhas erradas de um visitante não trancam a professora nem a aluna em casa', async () => {
    serverModeOn();
    try {
        const app = createApp();
        assert.equal(app.get('trust proxy'), 'loopback');
        for (const [pathName, account] of [['/api/session/admin-login', PROF], ['/api/student/login', ANA]]) {
            const wrong = { email: account.email, password: 'senha-errada-123' };
            for (let n = 1; n <= 5; n += 1) {
                const res = await viaProxy(app, pathName, wrong, ATTACKER);
                assert.equal(res.status, 401, `${pathName} falha ${n}: ${res.text}`);
            }
            const sixth = await viaProxy(app, pathName, wrong, ATTACKER);
            assert.equal(sixth.status, 429, `${pathName}: quem errou espera`);
            assert.equal(sixth.body.loginDelayed, true);
            const attackerRight = await viaProxy(app, pathName, account, ATTACKER);
            assert.equal(attackerRight.status, 429, `${pathName}: do endereço que errou, nem a senha certa é conferida`);
            // Antes: 429 também aqui. Agora a senha certa de casa entra.
            const home = await viaProxy(app, pathName, account, HOME);
            assert.equal(home.status, 200, `${pathName}: ${home.text}`);
            assert.ok(home.body.sessionToken);
            // A senha certa zerou a conta: quem errou volta a tentar do zero (5 antes da espera).
            const again = await viaProxy(app, pathName, wrong, ATTACKER);
            assert.equal(again.status, 401, pathName);
        }
        // Os registros mostram de onde veio cada tentativa.
        const logs = db.memory.loginLogs;
        assert.ok(logs.some(entry => entry.email === PROF.email && entry.status === 'throttled' && entry.ip === ATTACKER), JSON.stringify(logs));
        assert.ok(logs.some(entry => entry.email === PROF.email && entry.status === 'success' && entry.ip === HOME), JSON.stringify(logs));
        assert.ok(logs.some(entry => entry.email === ANA.email && entry.status === 'success' && entry.ip === HOME), JSON.stringify(logs));
    } finally {
        localMode();
    }
});

test('[UC-SERVIDOR-011] modo servidor pela API: com 20 endereços errando a mesma conta, a espera vale para todos (ataque espalhado)', async () => {
    serverModeOn();
    try {
        const app = createApp();
        const wrong = { email: PROF.email, password: 'senha-errada-123' };
        for (let n = 1; n <= 5; n += 1) assert.equal((await viaProxy(app, '/api/session/admin-login', wrong, ATTACKER)).status, 401);
        for (let i = 2; i <= loginGuard.MAX_FAILED_ADDRESSES; i += 1) {
            const res = await viaProxy(app, '/api/session/admin-login', wrong, `192.0.2.${i}`);
            assert.equal(res.status, 401, `endereço ${i} ainda é conferido`);
        }
        const blocked = await viaProxy(app, '/api/session/admin-login', PROF, HOME);
        assert.equal(blocked.status, 429, 'lista cheia: até a senha certa espera, como antes');
        assert.equal(blocked.body.loginDelayed, true);
    } finally {
        localMode();
    }
});
