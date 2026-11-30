// Rotas públicas da fase 3 (backend/routes/public.js; ordem_no_createApp do plano, P4-S11
// e P6-S10): o teste de rotas públicas que o plano pede. Cada rota do router público tem
// uma linha aqui; rota nova sem linha falha o teste (decida se ela é mesmo pública, sem
// login, e acrescente a linha no mesmo commit).
// [UC-CERT-003] o router público fica fora de /api/admin (o adminRbacGuard não o vê),
//   montado em createApp depois de setupModeRoutes e antes de commonRoutes e privacy.js,
//   e responde sem sessão nenhuma.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-rotas-publicas-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const publicRoutes = require('../../backend/routes/public.js');
const commonRoutes = require('../../backend/routes/common.js');
const privacyRoutes = require('../../backend/routes/privacy.js');
const setupModeRoutes = require('../../backend/routes/setupMode.js');

// Rota pública -> pedido de exemplo sem login, o status esperado (nunca 401 nem 403) e o
// Cache-Control (a licença é texto fixo da pasta, no-cache; a validação do certificado
// muda com o cancelamento, no-store). Junção J3: as duas trilhas (A21b e B16) criaram
// o mesmo routes/public.js; o router tem as duas rotas.
const PUBLIC_ROUTES = {
    'GET /iclass-licencas.txt': { url: '/iclass-licencas.txt', status: 200, cache: 'no-cache' },
    'GET /api/public/certificates/:codigo': { url: '/api/public/certificates/IC-0000-0000-0000', status: 404, cache: 'no-store' },
};

function routesOf(router) {
    const out = [];
    (router.stack || []).forEach(layer => {
        if (!layer.route) return;
        Object.keys(layer.route.methods).filter(method => layer.route.methods[method]).forEach(method => {
            out.push(`${method.toUpperCase()} ${layer.route.path}`);
        });
    });
    return out;
}

let app;
test.before(async () => {
    await db.init();
    db.memory.certificates = [];
    app = createApp();
});
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-CERT-003] cada rota do router público tem linha no teste e fica fora de /api/admin', () => {
    const routes = routesOf(publicRoutes);
    assert.deepEqual([...routes].sort(), Object.keys(PUBLIC_ROUTES).sort(), 'rota pública nova precisa de linha em PUBLIC_ROUTES');
    routes.forEach(route => {
        const routePath = route.split(' ')[1];
        assert.ok(!routePath.startsWith('/api/admin'), `${route} não pode ficar sob /api/admin`);
        assert.ok(!routePath.startsWith('/api/student'), `${route} não pode ficar sob /api/student`);
    });
});

test('[UC-CERT-003] createApp monta o router público depois de setupModeRoutes e antes de commonRoutes e privacy.js', () => {
    const stack = app.router.stack;
    const at = router => stack.findIndex(layer => layer.handle === router);
    const order = { setupMode: at(setupModeRoutes), public: at(publicRoutes), common: at(commonRoutes), privacy: at(privacyRoutes) };
    Object.entries(order).forEach(([name, index]) => assert.ok(index >= 0, `${name} montado em createApp`));
    assert.ok(order.setupMode < order.public, 'public.js depois de setupModeRoutes');
    assert.ok(order.public < order.common, 'public.js antes de commonRoutes');
    assert.ok(order.public < order.privacy, 'public.js antes de privacy.js');
});

test('[UC-CERT-003] as rotas públicas respondem sem sessão nenhuma (nem do painel, nem do aluno)', async () => {
    for (const [route, sample] of Object.entries(PUBLIC_ROUTES)) {
        rateLimit.resetForTests();
        const res = await request(app).get(sample.url);
        assert.equal(res.status, sample.status, `${route}: ${JSON.stringify(res.body)}`);
        assert.equal(res.headers['cache-control'], sample.cache, `${route}: Cache-Control`);
    }
});
