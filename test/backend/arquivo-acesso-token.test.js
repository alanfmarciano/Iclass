// Links de arquivo sem a sessão na URL (trilha N, N4a): o token selado e os cookies.
// Antes, as imagens e os arquivos de /uploads e /imagens levavam ?access=<sessão crua> na
// URL; no modo servidor (internet), a URL vai para o histórico, o registro do proxy, o
// print e o link copiado. backend/utils/fileAccessToken.js (novo) sela a credencial num
// token 'fa1.' (AES-256-GCM, chave do processo, 30 min, escopo e tipo) que vai em cookie
// HttpOnly e SameSite=Strict só de /uploads e /imagens. Este arquivo confere o token, a
// montagem do Set-Cookie e a leitura do cabeçalho Cookie; o middleware e as credenciais
// ficam em arquivo-acesso-cookie.test.js e a política de rede em arquivo-acesso-rede.test.js.
//
// [UC-ARQUIVO-001] token selado: ida e volta, prazo, adulterado, vencido, de outro
//   processo, de outro escopo e de outro tipo recusados sem exceção.
// [UC-ARQUIVO-002] nomes dos cookies, Set-Cookie (dois caminhos, HttpOnly, SameSite=Strict,
//   Secure, Max-Age, apagar) e o cabeçalho Cookie malformado ou gigante.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

delete process.env.ICLASS_MODO;
delete process.env.ICLASS_URL_PUBLICA;

const MODULE = path.join(__dirname, '..', '..', 'backend', 'utils', 'fileAccessToken.js');
const serverMode = require('../../backend/utils/serverMode.js');
const {
    FILE_ACCESS_COOKIES,
    FILE_ACCESS_HEADERS,
    FILE_ACCESS_PATHS,
    FILE_ACCESS_SCOPE_ALL,
    FILE_ACCESS_TTL_MS,
    FILE_ACCESS_TYPES,
    fileAccessClearCookie,
    fileAccessCookieSecure,
    fileAccessSetCookie,
    isFileAccessPath,
    openFileAccess,
    parseCookies,
    sealFileAccess,
} = require(MODULE);
const { PREVIEW_HEADER } = require('../../backend/utils/previewAccess.js');

const T0 = Date.UTC(2026, 11, 6, 21, 0, 0);
const SESSAO = crypto.randomBytes(32).toString('base64url');

function withServerMode(fn) {
    const saved = { modo: process.env.ICLASS_MODO, url: process.env.ICLASS_URL_PUBLICA };
    process.env.ICLASS_MODO = 'servidor';
    process.env.ICLASS_URL_PUBLICA = 'https://iclass.escola.com.br';
    serverMode.resetForTests();
    try {
        return fn();
    } finally {
        if (saved.modo === undefined) delete process.env.ICLASS_MODO; else process.env.ICLASS_MODO = saved.modo;
        if (saved.url === undefined) delete process.env.ICLASS_URL_PUBLICA; else process.env.ICLASS_URL_PUBLICA = saved.url;
        serverMode.resetForTests();
    }
}

// Troca um caractere do corpo do token (depois de 'fa1.') por outro do base64url.
function tamper(token, index) {
    const body = token.slice(4);
    const position = index % body.length;
    const swap = body[position] === 'A' ? 'B' : 'A';
    return `fa1.${body.slice(0, position)}${swap}${body.slice(position + 1)}`;
}

test('[UC-ARQUIVO-001] sela e abre: a credencial volta crua com tipo, escopo e prazo padrão de 30 min; a URL e o token não mostram a sessão', () => {
    assert.equal(FILE_ACCESS_TTL_MS, 30 * 60 * 1000);
    const token = sealFileAccess(SESSAO, { tipo: 'professor', agora: T0 });
    assert.match(token, /^fa1\.[A-Za-z0-9_-]+$/);
    assert.ok(token.length < 400, `token curto para caber no cookie (${token.length})`);
    assert.ok(!token.includes(SESSAO), 'a sessão não aparece no token');
    assert.ok(!token.includes(Buffer.from(SESSAO).toString('base64url').slice(0, 20)), 'nem em base64');
    assert.deepEqual(openFileAccess(token, { agora: T0, caminho: '/uploads/apostila.pdf' }), {
        credencial: SESSAO, tipo: 'professor', escopo: FILE_ACCESS_SCOPE_ALL, emitidoEm: T0, expiraEm: T0 + FILE_ACCESS_TTL_MS,
    });
    // Cada selo usa um vetor novo: o mesmo pedido nunca dá o mesmo token.
    assert.notEqual(sealFileAccess(SESSAO, { tipo: 'professor', agora: T0 }), token);
    // Sem tipo e com o padrão de agora (Date.now()); opções nulas valem o padrão.
    assert.equal(openFileAccess(sealFileAccess(SESSAO, null)).credencial, SESSAO);
    const semTipo = sealFileAccess(SESSAO);
    const aberto = openFileAccess(semTipo);
    assert.equal(aberto.credencial, SESSAO);
    assert.equal(aberto.tipo, null);
    assert.ok(Math.abs(aberto.expiraEm - (Date.now() + FILE_ACCESS_TTL_MS)) < 5000);
});

test('[UC-ARQUIVO-001] prazo: abre até o último milissegundo e é recusado a partir do vencimento; prazo dado é respeitado', () => {
    const token = sealFileAccess(SESSAO, { tipo: 'aluno', agora: T0 });
    assert.ok(openFileAccess(token, { agora: T0 + FILE_ACCESS_TTL_MS - 1 }));
    assert.equal(openFileAccess(token, { agora: T0 + FILE_ACCESS_TTL_MS }), null);
    assert.equal(openFileAccess(token, { agora: T0 + 24 * 3600000 }), null);
    const curto = sealFileAccess(SESSAO, { agora: T0, prazoMs: 5000 });
    assert.equal(openFileAccess(curto, { agora: T0 + 4999 }).expiraEm, T0 + 5000);
    assert.equal(openFileAccess(curto, { agora: T0 + 5000 }), null);
    // Hora que não é número: recusado, sem exceção.
    assert.equal(openFileAccess(token, { agora: Number.NaN }), null);
    assert.equal(openFileAccess(token, { agora: 'agora' }), null);
});

test('[UC-ARQUIVO-001] token adulterado é recusado sem exceção (cada posição do corpo, cortado, emendado, outro prefixo)', () => {
    // Credenciais de tamanhos diferentes: o último caractere do base64url às vezes tem bits
    // que sobram, e o token escrito de outro jeito também é recusado.
    for (const credencial of ['a', 'ab', 'abc', SESSAO]) {
        const sealed = sealFileAccess(credencial, { tipo: 'professor', agora: T0 });
        for (let index = 0; index < sealed.length - 4; index += 1) {
            assert.equal(openFileAccess(tamper(sealed, index), { agora: T0 }), null, `${credencial.length} caracteres, posição ${index}`);
        }
    }
    const token = sealFileAccess(SESSAO, { tipo: 'professor', agora: T0 });
    const body = token.slice(4);
    const outro = sealFileAccess(SESSAO, { tipo: 'professor', agora: T0 });
    const variants = [
        token.slice(0, -1),
        token.slice(0, 20),
        `${token}A`,
        `${token}${outro.slice(4)}`,
        `fa2.${body}`,
        `FA1.${body}`,
        body,
        `fa1.${body.slice(0, 16)}${outro.slice(20)}`, // vetor de um, corpo do outro
        `fa1.${body}=`,
        `fa1.${body.replace(/[A-Za-z]/, '+')}`,
    ];
    variants.forEach((value, index) => assert.equal(openFileAccess(value, { agora: T0 }), null, `variação ${index}`));
});

test('[UC-ARQUIVO-001] token de outro processo (outra chave) é recusado; o próprio processo abre o dele', () => {
    const script = [
        `const f = require(${JSON.stringify(MODULE)});`,
        `const t = f.sealFileAccess(${JSON.stringify(SESSAO)}, { tipo: 'professor', agora: ${T0} });`,
        `const aberto = f.openFileAccess(t, { agora: ${T0} });`,
        'process.stdout.write(JSON.stringify({ t, credencial: aberto && aberto.credencial }));',
    ].join('\n');
    const child = spawnSync(process.execPath, ['-e', script], {
        encoding: 'utf8',
        timeout: 30000,
        env: { ...process.env, ICLASS_MODO: '', ICLASS_URL_PUBLICA: '' },
    });
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout);
    assert.equal(result.credencial, SESSAO, 'no processo que selou, abre');
    assert.match(result.t, /^fa1\./);
    assert.equal(openFileAccess(result.t, { agora: T0 }), null, 'em outro processo (o IClass reiniciado), não abre');
});

test('[UC-ARQUIVO-001] escopo: "*" só abre em arquivo de /uploads e /imagens; escopo de arquivo ou de pasta só abre nele', () => {
    const todos = sealFileAccess(SESSAO, { agora: T0 });
    for (const caminho of ['/uploads/a.png', '/imagens/fecop/cap1/x.svg', '/UPLOADS/A.PNG', '/uploads/a.pdf?preview=1', '/imagens/a%20b.png']) {
        assert.ok(openFileAccess(todos, { agora: T0, caminho }), caminho);
    }
    for (const caminho of ['/api/admin/students', '/api/uploads/a.png', '/pagina-web/tok/index.html', '/', '/uploads', '/uploads/',
        '/uploadsx/a.png', '/imagensx/a.png', '/uploads/../api/admin', '/imagens/%2e%2e/x', 'uploads/a.png',
        'http://evil.com/uploads/a.png', '', 42, null, `/uploads/${'a'.repeat(5000)}`]) {
        assert.equal(openFileAccess(todos, { agora: T0, caminho }), null, String(caminho).slice(0, 60));
    }
    const arquivo = sealFileAccess(SESSAO, { agora: T0, escopo: '/uploads/a.pdf' });
    assert.ok(openFileAccess(arquivo, { agora: T0, caminho: '/uploads/a.pdf' }));
    assert.equal(openFileAccess(arquivo, { agora: T0, caminho: '/uploads/b.pdf' }), null);
    assert.equal(openFileAccess(arquivo, { agora: T0, caminho: '/uploads/a.pdf.zip' }), null);
    const pasta = sealFileAccess(SESSAO, { agora: T0, escopo: '/imagens/fecop/' });
    assert.ok(openFileAccess(pasta, { agora: T0, caminho: '/imagens/fecop/cap1/x.png' }));
    assert.equal(openFileAccess(pasta, { agora: T0, caminho: '/imagens/fecop/' }), null);
    assert.equal(openFileAccess(pasta, { agora: T0, caminho: '/imagens/fecopx/a.png' }), null);
    assert.equal(openFileAccess(pasta, { agora: T0, caminho: '/uploads/fecop/a.png' }), null);
    // Barra invertida, barra codificada e caractere de controle: o '..' entre eles não sai da
    // pasta (nem com '*': a entrega de hoje recusa esses nomes).
    for (const caminho of ['/imagens/fecop/..%5c..%5cuploads%5cbackup.zip', '/imagens/fecop/..%5C..%5Cx', '/imagens/fecop/..\\..\\x',
        '/imagens/fecop/a%2f..%2f..%2fx', '/imagens/fecop/a%2F..%2F..%2Fx', '/imagens/fecop/a%00.png', '/imagens/fecop/a%0a.png',
        '/imagens/fecop/a%7f.png', '/imagens/fecop/a\u0001.png', '/imagens/fecop/a\u007f.png']) {
        assert.equal(openFileAccess(pasta, { agora: T0, caminho }), null, caminho);
        assert.equal(openFileAccess(todos, { agora: T0, caminho }), null, `* ${caminho}`);
    }
    // Nome com outro caractere codificado (espaço, acento, %25) continua abrindo.
    for (const caminho of ['/imagens/fecop/a%20b.png', '/imagens/fecop/fun%C3%A7%C3%A3o.png', '/imagens/fecop/100%25.png', '/imagens/fecop/a%252f..png']) {
        assert.ok(openFileAccess(pasta, { agora: T0, caminho }), caminho);
    }
    // Sem caminho, o escopo do token precisa ser o pedido ('*' por padrão).
    assert.ok(openFileAccess(todos, { agora: T0 }));
    assert.equal(openFileAccess(arquivo, { agora: T0 }), null);
    assert.ok(openFileAccess(arquivo, { agora: T0, escopo: '/uploads/a.pdf' }));
    assert.equal(openFileAccess(todos, { agora: T0, escopo: '/uploads/a.pdf' }), null);
});

test('[UC-ARQUIVO-001] tipo: o token de um tipo não abre como outro (cookie trocado de nome não vira professor)', () => {
    const aluno = sealFileAccess(SESSAO, { tipo: 'aluno', agora: T0 });
    assert.ok(openFileAccess(aluno, { agora: T0, tipo: 'aluno' }));
    assert.equal(openFileAccess(aluno, { agora: T0, tipo: 'professor' }), null);
    assert.equal(openFileAccess(aluno, { agora: T0, tipo: 'previa' }), null);
    const semTipo = sealFileAccess(SESSAO, { agora: T0 });
    assert.equal(openFileAccess(semTipo, { agora: T0, tipo: 'aluno' }), null);
    assert.ok(openFileAccess(semTipo, { agora: T0 }));
});

test('[UC-ARQUIVO-001] entradas estranhas nunca lançam exceção ao abrir; selar com entrada inválida é erro de quem chama', () => {
    const token = sealFileAccess(SESSAO, { agora: T0 });
    const garbage = [undefined, null, 0, 42, true, {}, [], [token], '', 'fa1.', 'fa1.!!!!', 'fa1.A', `fa1.${'A'.repeat(5000)}`,
        'x'.repeat(1_000_000), '__proto__', 'fa1.__proto__', '\u0000', 'fa1.\u0000'];
    garbage.forEach((value, index) => assert.equal(openFileAccess(value, { agora: T0 }), null, `entrada ${index}`));
    for (const options of [null, 'abc', 7, [], { caminho: {} }, { tipo: 'admin' }, { escopo: {} }]) {
        assert.doesNotThrow(() => openFileAccess(token, options));
    }
    assert.equal(openFileAccess(token, { tipo: 'admin', agora: T0 }), null);
    // Sorteio de lixo com o prefixo certo.
    for (let index = 0; index < 300; index += 1) {
        const value = `fa1.${crypto.randomBytes(20 + (index % 200)).toString('base64url')}`;
        assert.equal(openFileAccess(value, { agora: T0 }), null);
    }
    const invalid = [
        [() => sealFileAccess(''), 'credencial vazia'],
        [() => sealFileAccess(42), 'credencial que não é texto'],
        [() => sealFileAccess('a'.repeat(513)), 'credencial comprida demais'],
        [() => sealFileAccess(SESSAO, { escopo: '/api/admin' }), 'escopo fora dos arquivos'],
        [() => sealFileAccess(SESSAO, { escopo: '/uploads/../api' }), 'escopo com ..'],
        [() => sealFileAccess(SESSAO, { escopo: '/uploads/a b' }), 'escopo com espaço'],
        [() => sealFileAccess(SESSAO, { escopo: '/uploads/a?b' }), 'escopo com consulta'],
        [() => sealFileAccess(SESSAO, { escopo: '/imagens/a%2fb/' }), 'escopo com barra codificada'],
        [() => sealFileAccess(SESSAO, { escopo: '/imagens/a%5cb/' }), 'escopo com barra invertida codificada'],
        [() => sealFileAccess(SESSAO, { escopo: '/imagens/a\\b/' }), 'escopo com barra invertida'],
        [() => sealFileAccess(SESSAO, { escopo: '/imagens/a%00b/' }), 'escopo com caractere de controle codificado'],
        [() => sealFileAccess(SESSAO, { escopo: '' }), 'escopo vazio'],
        [() => sealFileAccess(SESSAO, { tipo: 'admin' }), 'tipo desconhecido'],
        [() => sealFileAccess(SESSAO, { prazoMs: 0 }), 'prazo zero'],
        [() => sealFileAccess(SESSAO, { prazoMs: -1 }), 'prazo negativo'],
        [() => sealFileAccess(SESSAO, { prazoMs: 1.5 }), 'prazo quebrado'],
        [() => sealFileAccess(SESSAO, { prazoMs: 25 * 3600000 }), 'prazo acima de 24 h'],
        [() => sealFileAccess(SESSAO, { agora: -1 }), 'hora negativa'],
        [() => sealFileAccess(SESSAO, { agora: 1.5 }), 'hora quebrada'],
    ];
    invalid.forEach(([fn, label]) => assert.throws(fn, TypeError, label));
});

test('[UC-ARQUIVO-002] nomes: três cookies (um por tipo, nenhum outro) e os cabeçalhos de sessão de hoje', () => {
    assert.deepEqual(FILE_ACCESS_TYPES, ['professor', 'aluno', 'previa']);
    assert.deepEqual({ ...FILE_ACCESS_COOKIES }, { professor: 'iclass_arq_prof', aluno: 'iclass_arq_aluno', previa: 'iclass_arq_previa' });
    const exported = require(MODULE);
    assert.equal(exported.FILE_ACCESS_MARK_COOKIES, undefined, 'sem a marca da rodada anterior: só os três cookies do contrato');
    assert.deepEqual({ ...FILE_ACCESS_HEADERS }, { professor: 'x-admin-session', aluno: 'x-session-token', previa: PREVIEW_HEADER });
    assert.deepEqual([...FILE_ACCESS_PATHS], ['/uploads', '/imagens']);
    assert.ok(Object.isFrozen(FILE_ACCESS_COOKIES) && Object.isFrozen(FILE_ACCESS_PATHS));
    assert.equal(isFileAccessPath('/uploads/a.png'), true);
    assert.equal(isFileAccessPath('/api/uploads/a.png'), false);
    assert.equal(isFileAccessPath('/uploads/a%5c..%5cb.png'), false);
    assert.equal(isFileAccessPath('/uploads/a%2fb.png'), false);
});

test('[UC-ARQUIVO-002] Set-Cookie: dois por credencial (Path=/uploads e Path=/imagens, nunca Path=/), HttpOnly, SameSite=Strict, Max-Age e Secure só quando pedido', () => {
    const token = sealFileAccess(SESSAO, { tipo: 'aluno', agora: T0 });
    const plain = fileAccessSetCookie('aluno', token);
    assert.deepEqual(plain, [
        `iclass_arq_aluno=${token}; Path=/uploads; Max-Age=1800; HttpOnly; SameSite=Strict`,
        `iclass_arq_aluno=${token}; Path=/imagens; Max-Age=1800; HttpOnly; SameSite=Strict`,
    ]);
    const secure = fileAccessSetCookie('professor', token, { secure: true, maxAgeSeconds: 600 });
    assert.deepEqual(secure, [
        `iclass_arq_prof=${token}; Path=/uploads; Max-Age=600; HttpOnly; SameSite=Strict; Secure`,
        `iclass_arq_prof=${token}; Path=/imagens; Max-Age=600; HttpOnly; SameSite=Strict; Secure`,
    ]);
    for (const line of [...plain, ...secure]) assert.doesNotMatch(line, /Path=\/(;|$)/, 'nunca Path=/');
    // Apagar: os dois cookies do tipo, com Max-Age=0.
    assert.deepEqual(fileAccessClearCookie('previa', { secure: true }), [
        'iclass_arq_previa=; Path=/uploads; Max-Age=0; HttpOnly; SameSite=Strict; Secure',
        'iclass_arq_previa=; Path=/imagens; Max-Age=0; HttpOnly; SameSite=Strict; Secure',
    ]);
    assert.deepEqual(fileAccessClearCookie('aluno'), [
        'iclass_arq_aluno=; Path=/uploads; Max-Age=0; HttpOnly; SameSite=Strict',
        'iclass_arq_aluno=; Path=/imagens; Max-Age=0; HttpOnly; SameSite=Strict',
    ]);
    // Nada de injetar atributo ou linha nova no cabeçalho.
    for (const value of [`${token}; Path=/`, `${token}\r\nSet-Cookie: x=1`, 'a b', 'a,b', 'a"b', 42, null]) {
        assert.throws(() => fileAccessSetCookie('aluno', value), TypeError, String(value).slice(0, 30));
    }
    assert.throws(() => fileAccessSetCookie('admin', token), TypeError);
    assert.throws(() => fileAccessSetCookie('aluno', token, { maxAgeSeconds: -1 }), TypeError);
    assert.throws(() => fileAccessClearCookie('admin'), TypeError);
});

test('[UC-ARQUIVO-002] Secure: no modo local só no pedido cifrado; no modo servidor, sempre', () => {
    serverMode.resetForTests();
    assert.equal(fileAccessCookieSecure({ socket: { encrypted: false } }), false);
    assert.equal(fileAccessCookieSecure({ socket: { encrypted: true } }), true);
    assert.equal(fileAccessCookieSecure({ socket: {}, secure: true }), false, 'no modo local, req.secure (cabeçalho do proxy) não conta');
    withServerMode(() => {
        assert.equal(fileAccessCookieSecure({ socket: { encrypted: false }, secure: false }), true);
        assert.equal(fileAccessCookieSecure({ socket: {}, secure: true }), true);
    });
});

test('[UC-ARQUIVO-002] cabeçalho Cookie: pares em ordem, repetidos, aspas, malformados e nomes estranhos sem quebrar', () => {
    const before = Object.getOwnPropertyNames(Object.prototype).sort();
    const parsed = parseCookies(' a=1 ;b="2"; a=3;=semnome; semigual; ;;; c=d=e; nome com espaço=x; d=%E0%A4%A; __proto__=x; constructor=y; e=');
    assert.equal(Object.getPrototypeOf(parsed), null);
    assert.deepEqual(parsed.a, ['1', '3']);
    assert.deepEqual(parsed.b, ['2']);
    assert.deepEqual(parsed.c, ['d=e']);
    assert.deepEqual(parsed.d, ['%E0%A4%A'], 'o valor não é decodificado (e o % quebrado não lança exceção)');
    assert.deepEqual(parsed.e, ['']);
    assert.deepEqual(parsed.__proto__, ['x']);
    assert.deepEqual(parsed.constructor, ['y']);
    assert.equal(parsed['nome com espaço'], undefined);
    assert.equal(parsed[''], undefined);
    assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), before, 'sem poluir o Object.prototype');
    assert.equal({}.a, undefined);
    // Filtro de nomes, lista de cabeçalhos e entradas que não são texto.
    assert.deepEqual({ ...parseCookies('a=1; iclass_arq_prof=x; b=2', { nomes: ['iclass_arq_prof'] }) }, { iclass_arq_prof: ['x'] });
    assert.deepEqual({ ...parseCookies(['a=1', 'b=2', 7]) }, { a: ['1'], b: ['2'] });
    for (const value of [undefined, null, '', 42, {}, [], ['']]) assert.deepEqual({ ...parseCookies(value) }, {});
    // Valor comprido demais (mais de 4 KB) fica de fora.
    assert.equal(parseCookies(`a=${'x'.repeat(5000)}; b=1`).a, undefined);
    assert.deepEqual(parseCookies(`a=${'x'.repeat(5000)}; b=1`).b, ['1']);
});

test('[UC-ARQUIVO-002] cabeçalho Cookie gigante: leitura limitada e rápida, sem exceção', () => {
    const token = sealFileAccess(SESSAO, { tipo: 'professor', agora: T0 });
    const huge = `${'lixo=1; '.repeat(20000)}iclass_arq_prof=${token}`;
    const started = process.hrtime.bigint();
    const parsed = parseCookies(huge, { nomes: ['iclass_arq_prof'] });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(elapsedMs < 1000, `rápido (${elapsedMs.toFixed(1)} ms)`);
    assert.equal(parsed.iclass_arq_prof, undefined, 'além dos 500 pares (ou dos 32 KB), nada é lido');
    // Até 500 pares, o nosso cookie é achado no meio dos de outros programas no mesmo endereço.
    const many = `${Array.from({ length: 150 }, (_, index) => `outro${index}=valor-${index}`).join('; ')}; iclass_arq_prof=${token}`;
    assert.deepEqual(parseCookies(many, { nomes: ['iclass_arq_prof'] }).iclass_arq_prof, [token]);
    const onlySeparators = ';'.repeat(200000);
    assert.deepEqual({ ...parseCookies(onlySeparators) }, {});
    assert.deepEqual({ ...parseCookies('='.repeat(200000)) }, {});
});
