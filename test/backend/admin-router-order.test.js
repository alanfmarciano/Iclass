// Ordem dos routers da fase 3 dentro de backend/routes/admin.js (shared_contracts
// ordem_no_createApp do plano): depois de createAdminCoursesRouter, nesta ordem, o
// calendário acadêmico, a correção, o banco de questões, as tarefas, o diário, os
// relatórios (fase3-b, J3 parte 2), os certificados, a importação de alunos e a de notas,
// o pacote de curso, os grupos, a pré-visualização, as conversas e o aviso ao responsável. "Nenhum caminho novo pode ser
// sombreado por rota genérica declarada antes em admin.js (/submissions/:id,
// /attendance/*): conferir com teste de rota por caminho." Junção J3: os certificados
// (B16) tinham entrado depois do pacote de curso e dos grupos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-ordem-routers-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const adminRouter = require('../../backend/routes/admin.js');

// Cada router novo, pelo módulo e pela função que o cria (o primeiro caminho dele serve de
// assinatura para achá-lo na pilha do admin.js).
const ROUTERS = [
    ['academic', '../../backend/routes/adminAcademic.js', 'createAdminAcademicRouter'],
    ['corrections', '../../backend/routes/adminCorrections.js', 'createAdminCorrectionsRouter'],
    ['questionBank', '../../backend/routes/adminQuestionBank.js', 'createAdminQuestionBankRouter'],
    ['assignments', '../../backend/routes/adminAssignments.js', 'createAdminAssignmentsRouter'],
    ['diary', '../../backend/routes/adminDiary.js', 'createAdminDiaryRouter'],
    ['reports', '../../backend/routes/adminReports.js', 'createAdminReportsRouter'],
    ['certificates', '../../backend/routes/adminCertificates.js', 'createAdminCertificatesRouter'],
    ['studentImport', '../../backend/routes/adminStudentImport.js', 'createAdminStudentImportRouter'],
    // Importar notas (C21 / P4-S15): faltava na lista (conferência J3, V2).
    ['gradeImport', '../../backend/routes/adminGradeImport.js', 'createAdminGradeImportRouter'],
    ['coursePackage', '../../backend/routes/adminCoursePackage.js', 'createAdminCoursePackageRouter'],
    ['groups', '../../backend/routes/adminGroups.js', 'createAdminGroupsRouter'],
    ['preview', '../../backend/routes/adminPreview.js', 'createAdminPreviewRouter'],
    ['messages', '../../backend/routes/adminMessages.js', 'createAdminMessagesRouter'],
    ['guardians', '../../backend/routes/adminGuardians.js', 'createAdminGuardiansRouter'],
];

function routeKeys(stack) {
    const keys = [];
    stack.forEach(layer => {
        if (!layer.route) return;
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        paths.forEach(routePath => Object.keys(layer.route.methods)
            .filter(method => layer.route.methods[method] && method !== '_all')
            .forEach(method => keys.push(`${method.toUpperCase()} ${routePath}`)));
    });
    return keys;
}

// Posição de cada router novo na pilha do admin.js, achado pelas rotas dele.
function positions() {
    const stack = adminRouter.stack;
    const out = {};
    ROUTERS.forEach(([name, modulePath, factory]) => {
        const mod = require(modulePath);
        const create = typeof mod[factory] === 'function' ? mod[factory] : null;
        assert.ok(create, `${factory} exportada por ${modulePath}`);
        // Dependências de mentira só para montar o router e ler os caminhos dele.
        const own = routeKeys(create({ gradeLaunch: {} }).stack);
        assert.ok(own.length > 0, `${name} tem rotas`);
        const index = stack.findIndex(layer => layer.handle && Array.isArray(layer.handle.stack)
            && routeKeys(layer.handle.stack).join('\n') === own.join('\n'));
        assert.ok(index >= 0, `${name} montado em admin.js`);
        out[name] = index;
    });
    return out;
}

// Rotas na ordem em que o Express as tenta: as do admin.js e as de dentro de cada router,
// com o router de origem.
function flatRoutes() {
    const out = [];
    const known = positions();
    const routerAt = Object.fromEntries(Object.entries(known).map(([name, index]) => [index, name]));
    adminRouter.stack.forEach((layer, index) => {
        if (layer.route) {
            out.push({ layer, owner: 'admin.js', methods: layer.route.methods, path: layer.route.path });
        } else if (layer.handle && Array.isArray(layer.handle.stack)) {
            layer.handle.stack.forEach(inner => {
                if (inner.route) out.push({ layer: inner, owner: routerAt[index] || `router#${index}`, methods: inner.route.methods, path: inner.route.path });
            });
        }
    });
    return out;
}

// Um caminho concreto para a rota: cada parâmetro vira um valor que não é palavra fixa de
// nenhuma rota (as rotas genéricas como /submissions/:id casam com ele).
function sampleOf(routePath) {
    return String(routePath).replace(/:([A-Za-z_]+)\??/g, 'x_amostra_1');
}

function sameMethod(a, b) {
    return Object.keys(a).some(method => a[method] && method !== '_all' && b[method]);
}

test('os routers da fase 3 ficam na ordem do plano (certificados antes da importação, do pacote de curso e dos grupos)', () => {
    const at = positions();
    const order = ROUTERS.map(([name]) => name);
    for (let i = 1; i < order.length; i += 1) {
        assert.ok(at[order[i - 1]] < at[order[i]], `${order[i - 1]} antes de ${order[i]} (${at[order[i - 1]]} x ${at[order[i]]})`);
    }
    // Os certificados vêm antes do pacote de curso e dos grupos (o B16 tinha montado depois).
    assert.ok(at.certificates < at.coursePackage);
    assert.ok(at.certificates < at.groups);
    // Os relatórios (J3 parte 2) entram entre o diário e os certificados.
    assert.ok(at.diary < at.reports && at.reports < at.certificates);
    // Todo router montado em admin.js depois do de cursos está na lista acima.
    const coursesKeys = routeKeys(require('../../backend/routes/adminCourses.js').createAdminCoursesRouter().stack).join('\n');
    const coursesAt = adminRouter.stack.findIndex(layer => layer.handle && Array.isArray(layer.handle.stack)
        && routeKeys(layer.handle.stack).join('\n') === coursesKeys);
    assert.ok(coursesAt >= 0, 'router de cursos montado em admin.js');
    const known = new Set(Object.values(at));
    const unlisted = adminRouter.stack
        .map((layer, index) => ({ layer, index }))
        .filter(({ layer, index }) => index > coursesAt && layer.handle && Array.isArray(layer.handle.stack) && !known.has(index))
        .map(({ layer }) => routeKeys(layer.handle.stack)[0] || '(router sem rota)');
    assert.deepEqual(unlisted, [], 'router da fase 3 fora da lista ROUTERS');
});

test('nenhum caminho dos routers da fase 3 é engolido por rota declarada antes (nem engole uma de depois)', () => {
    const routes = flatRoutes();
    const fresh = new Set(ROUTERS.map(([name]) => name));
    // A conferência enxerga: cada rota casa com a própria amostra (com e sem parâmetro).
    routes.filter(route => fresh.has(route.owner)).forEach(route => {
        assert.ok(route.layer.match(sampleOf(route.path)), `${route.path} casa com ${sampleOf(route.path)}`);
    });
    assert.ok(routes.some(route => fresh.has(route.owner) && String(route.path).includes(':')), 'há rota com parâmetro para conferir');
    const problems = [];
    routes.forEach((route, index) => {
        const isNew = fresh.has(route.owner);
        const sample = sampleOf(route.path);
        // Quem vem antes e casa com o caminho desta rota (mesmo método) a engole.
        for (let j = 0; j < index; j += 1) {
            const earlier = routes[j];
            if (!isNew && !fresh.has(earlier.owner)) continue;
            if (!sameMethod(earlier.methods, route.methods)) continue;
            if (earlier.path === route.path) continue;
            if (earlier.layer.match(sample)) problems.push(`${earlier.owner} ${earlier.path} engole ${route.owner} ${route.path}`);
        }
    });
    assert.deepEqual(problems, []);
});

test.after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
});
