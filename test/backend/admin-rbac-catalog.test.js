const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Pastas de dados temporárias para o arquivo inteiro, antes de qualquer require do
// servidor: os roteadores da F1b carregam o backend/database.js, que abre (e cria) o banco
// na pasta de dados ao ser carregado. Sem isso, o teste abriria o data/database.db do
// repositório, que no computador do professor é a instalação de verdade (decisão do
// coordenador de 01/12: todo teste usa pasta temporária).
const TEMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-rbac-catalog-'));
const ENV_BEFORE = ['ICLASS_DATA_DIR', 'ICLASS_CONTENT_DIR', 'ICLASS_ARCHIVE_DIR'].map(name => [name, process.env[name]]);
process.env.ICLASS_DATA_DIR = TEMP_ROOT;
process.env.ICLASS_CONTENT_DIR = path.join(TEMP_ROOT, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(TEMP_ROOT, 'archives');
const DATABASE_MODULE = require.resolve('../../backend/database.js');

test.after(async () => {
    ENV_BEFORE.forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; });
    // Fecha o banco que algum require abriu na pasta temporária antes de apagá-la (Windows).
    const database = require.cache[DATABASE_MODULE];
    if (database) await database.exports.close();
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
});

// O banco que este arquivo carregou está na pasta temporária, nunca na data/ do repositório.
function assertDatabaseInTempRoot() {
    const database = require.cache[DATABASE_MODULE];
    assert.ok(database, 'o require dos roteadores carrega o backend/database.js');
    const dbPath = path.resolve(database.exports.dbPath);
    assert.ok(dbPath.startsWith(`${path.resolve(TEMP_ROOT)}${path.sep}`), `banco aberto fora da pasta temporária: ${dbPath}`);
    assert.notEqual(path.dirname(dbPath), path.resolve(__dirname, '..', '..', 'data'), 'banco aberto na pasta data/ do repositório');
}

const { resolveAdminApiPermission } = require('../../backend/utils/adminPermissions.js');

test('toda rota /api/admin possui uma decisão RBAC explícita', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const missing = [];
    for (const filename of fs.readdirSync(routesDir).filter(name => name.endsWith('.js'))) {
        const source = fs.readFileSync(path.join(routesDir, filename), 'utf8');
        const routePattern = /router\.(get|post|put|delete)\(\s*['"](\/api\/admin[^'"]*)['"]/g;
        let match;
        while ((match = routePattern.exec(source))) {
            const method = match[1].toUpperCase();
            const route = match[2].replace('/api/admin', '') || '/';
            const example = route.replace(/:[^/]+/g, 'example');
            if (resolveAdminApiPermission(method, example) === undefined) missing.push(`${method} ${route} (${filename})`);
        }
    }
    assert.deepEqual(missing, [], `Rotas sem RBAC:\n${missing.join('\n')}`);
});

test('rotas extraídas ficam nos módulos administrativos dedicados', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const adminSource = fs.readFileSync(path.join(routesDir, 'admin.js'), 'utf8');
    const recoverySource = fs.readFileSync(path.join(routesDir, 'adminRecovery.js'), 'utf8');
    const archiveSource = fs.readFileSync(path.join(routesDir, 'adminArchive.js'), 'utf8');
    const systemSource = fs.readFileSync(path.join(routesDir, 'adminSystem.js'), 'utf8');
    const accountsSource = fs.readFileSync(path.join(routesDir, 'adminAccounts.js'), 'utf8');
    const examConfigSource = fs.readFileSync(path.join(routesDir, 'adminExamConfig.js'), 'utf8');

    ['/api/admin/trash', '/api/admin/backup/data', '/api/admin/backup/full', '/api/admin/backup/restore'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(recoverySource.includes(`'${route}'`), true, `${route} não foi extraída para adminRecovery`);
    });
    ['/api/admin/courses/:id/purge', '/api/admin/archived-courses'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(archiveSource.includes(`'${route}'`), true, `${route} não foi extraída para adminArchive`);
    });
    // Endereço da sala (H6a): network-info saiu de common.js e room-address nasceu ali.
    const commonSource = fs.readFileSync(path.join(routesDir, 'common.js'), 'utf8');
    ['/api/admin/network-info', '/api/admin/room-address'].forEach(route => {
        assert.equal(commonSource.includes(`'${route}'`), false, `${route} ainda está em common.js`);
        assert.equal(systemSource.includes(`'${route}'`), true, `${route} não está em adminSystem`);
    });
    ['/api/admin/config', '/api/admin/flush-exam-state', '/api/admin/server/restart', '/api/admin/reset', '/api/admin/settings'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(systemSource.includes(`'${route}'`), true, `${route} não foi extraída para adminSystem`);
    });
    ['/api/admin/accounts', '/api/admin/whoami', '/api/admin/change-password', '/api/admin/preferences', '/api/session/logout'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(accountsSource.includes(`'${route}'`), true, `${route} não foi extraída para adminAccounts`);
    });
    ['/api/admin/exam-config', '/api/admin/online-exam-config', '/api/admin/release-item', '/api/admin/exam-history'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(examConfigSource.includes(`'${route}'`), true, `${route} não foi extraída para adminExamConfig`);
    });
    // Banco de questões (fase 3, P3-S9a): router próprio, montado depois do de cursos.
    const questionBankSource = fs.readFileSync(path.join(routesDir, 'adminQuestionBank.js'), 'utf8');
    ['/api/admin/question-bank', '/api/admin/question-bank/create', '/api/admin/question-bank/update', '/api/admin/question-bank/archive', '/api/admin/question-bank/import-evaluation', '/api/admin/question-bank/delete'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no router monolítico`);
        assert.equal(questionBankSource.includes(`'${route}'`), true, `${route} não foi extraída para adminQuestionBank`);
    });
    assert.ok(adminSource.indexOf('router.use(createAdminQuestionBankRouter())') > adminSource.indexOf('router.use(createAdminCoursesRouter())'), 'o banco vem depois do router de cursos (ordem_no_createApp)');
    // Tarefas (fase 3, C4 / P1-b): router próprio, nunca no admin.js.
    const assignmentsSource = fs.readFileSync(path.join(routesDir, 'adminAssignments.js'), 'utf8');
    ['/api/admin/assignments', '/api/admin/assignments/form-options', '/api/admin/assignments/:id', '/api/admin/assignments/:id/copy'].forEach(route => {
        assert.equal(adminSource.includes(`'${route}'`), false, `${route} está no router monolítico`);
        assert.equal(assignmentsSource.includes(`'${route}'`), true, `${route} não está em adminAssignments`);
    });
});

// ---------------------------------------------------------------- fase 3 (B0b)
// Permissões e regras das rotas novas da fase 3 (seção rbac do plano), que entram antes
// das rotas. Cada linha: método, um caminho de exemplo e a permissão que o guarda pede.
// As que já caem numa regra de antes (diário, importar notas, correção da entrega,
// agenda e participantes da prova, banco de questões, recuperar entregas) ficam na
// tabela para provar que a regra de antes decide o certo.
const {
    ADMIN_PERMISSION_VALUES,
    PROFESSOR_DEFAULT_PERMISSIONS,
    rolePermissionDefaults,
    roleGrantablePermissions,
    canAccessAdminPermission,
    parseAdditionalPermissions,
    resolveAdminApiExtraPermission,
} = require('../../backend/utils/adminPermissions.js');

const PHASE3_ROUTES = [
    // P1 Tarefas
    ['GET', '/assignments', 'page.assignments'],
    ['GET', '/assignments/form-options', 'page.assignments'],
    ['POST', '/assignments', 'page.assignments'],
    ['GET', '/assignments/asg_1_abcdef', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/update', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/publish', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/archive', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/unarchive', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/delete', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/copy', 'page.assignments'],
    ['GET', '/assignments/asg_1_abcdef/submissions/asub_1_abcdef', 'page.assignments'],
    ['GET', '/assignments/asg_1_abcdef/files/arq_1', 'page.assignments'],
    ['GET', '/assignments/asg_1_abcdef/export', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/grade', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/return-all', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/extension', 'page.assignments'],
    ['POST', '/assignments/asg_1_abcdef/manual-entry', 'page.assignments'],
    ['POST', '/backup/entregas/recuperar', 'system.manage'],
    // P2 Notas e calendário
    ['GET', '/grading/criteria', 'page.results'],
    ['POST', '/grading/criteria', 'course.manage'],
    ['POST', '/grading/preview', 'page.results'],
    ['GET', '/grading/plan', 'page.results'],
    ['POST', '/grading/plan', 'page.results'],
    ['POST', '/grading/manual-items/create', 'page.results'],
    ['POST', '/grading/manual-items/update', 'page.results'],
    ['POST', '/grading/manual-items/archive', 'page.results'],
    ['POST', '/grading/manual-items/restore', 'page.results'],
    ['GET', '/academic/terms', 'page.dashboard'],
    ['POST', '/academic/terms/create', 'classes.manage'],
    ['POST', '/academic/terms/update', 'classes.manage'],
    ['POST', '/academic/terms/close', 'classes.manage'],
    ['POST', '/academic/terms/reopen', 'classes.manage'],
    ['GET', '/class/close-summary', 'classes.manage'],
    ['POST', '/class/close', 'classes.manage'],
    ['POST', '/class/reopen', 'classes.manage'],
    ['GET', '/calendar/non-school-days', 'page.forum'],
    ['POST', '/calendar/non-school-days/create', 'page.forum'],
    ['POST', '/calendar/non-school-days/update', 'page.forum'],
    ['POST', '/calendar/non-school-days/delete', 'page.forum'],
    ['POST', '/calendar/non-school-days/national-holidays', 'page.forum'],
    ['GET', '/calendar/ics', 'page.forum'],
    // P3 Correção, Monitor e agenda
    ['GET', '/corrections', 'page.results'],
    ['GET', '/submissions/sub_1/correction', 'page.results'],
    ['POST', '/submissions/sub_1/correction', 'page.results'],
    ['POST', '/submissions/sub_1/review-requests/rev_1_abcdef/answer', 'page.results'],
    ['POST', '/exam-applications/app_1/attempt-action', 'page.monitor'],
    ['GET', '/exam-applications/app_1/access-token', 'page.monitor'],
    // Recorrige as notas: page.results (o professor auxiliar não muda nota).
    ['POST', '/exam-applications/app_1/answer-key-correction', 'page.results'],
    ['POST', '/exam-applications/app_1/schedule', 'page.exams'],
    ['POST', '/exam-applications/app_1/participants', 'page.exams'],
    ['GET', '/exam-applications/participant-candidates', 'page.exams'],
    ['GET', '/exam-applications/draw-pool', 'page.exams'],
    ['POST', '/question-bank/archive', 'page.exams'],
    ['POST', '/question-bank/import/preview', 'page.exams'],
    ['POST', '/question-bank/import', 'page.exams'],
    ['GET', '/question-bank/export', 'page.exams'],
    // P4 Secretaria
    ['GET', '/attendance/diary', 'page.students'],
    ['POST', '/attendance/diary', 'page.students'],
    ['GET', '/attendance/diary/month', 'page.students'],
    ['GET', '/reports', 'reports.view'],
    ['GET', '/reports/frequencia-turma', 'reports.view'],
    ['GET', '/reports/report-cards', 'reports.view'],
    ['GET', '/reports/filter-options', 'reports.view'],
    ['GET', '/reports/responsaveis-a-avisar', 'reports.view'],
    // Entregas pendentes (C23): reports.view na rota; page.assignments é a permissão
    // própria do relatório, conferida pelo motor (403 report_forbidden).
    ['GET', '/reports/entregas-pendentes', 'reports.view'],
    ['GET', '/students/import/template', 'students.import'],
    ['POST', '/students/import', 'students.import'],
    ['GET', '/submissions/import/template', 'page.results'],
    ['POST', '/submissions/import', 'page.results'],
    ['GET', '/certificates', 'students.certificates'],
    ['POST', '/certificates/issue', 'students.certificates'],
    ['POST', '/certificates/issue-batch', 'students.certificates'],
    ['POST', '/certificates/revoke', 'students.certificates'],
    ['GET', '/certificates/cert_1/document', 'students.certificates'],
    ['POST', '/account/profile', 'page.dashboard'],
    ['POST', '/account/end-other-sessions', 'page.dashboard'],
    ['POST', '/accounts/reset-password', 'accounts.manage'],
    ['GET', '/students/by-id/alu_0123456789abcdef', 'page.students'],
    ['POST', '/students/merge/preview', 'students.merge'],
    ['POST', '/students/merge', 'students.merge'],
    ['GET', '/courses/curso_a/package', 'course.manage'],
    ['POST', '/course-packages/preview', 'course.manage'],
    ['POST', '/course-packages/import', 'course.manage'],
    // P5 Alunos e comunicação
    ['GET', '/class-groups', 'page.students'],
    ['POST', '/class-groups', 'page.students'],
    ['POST', '/class-groups/grp_1_abcdef/update', 'page.students'],
    ['POST', '/class-groups/grp_1_abcdef/archive', 'page.students'],
    ['POST', '/class-groups/grp_1_abcdef/restore', 'page.students'],
    ['POST', '/class-groups/draw', 'page.students'],
    ['POST', '/preview-sessions', ['page.materials', 'page.classes']],
    ['POST', '/preview-sessions/end', ['page.materials', 'page.classes']],
    ['GET', '/conversations', 'page.messages'],
    ['POST', '/conversations', 'page.messages'],
    ['GET', '/conversations/conv_1_abcdef/messages', 'page.messages'],
    ['POST', '/conversations/conv_1_abcdef/messages', 'page.messages'],
    ['POST', '/conversations/conv_1_abcdef/read', 'page.messages'],
    ['POST', '/conversations/conv_1_abcdef/close', 'page.messages'],
    ['POST', '/conversations/conv_1_abcdef/reopen', 'page.messages'],
    ['POST', '/conversations/conv_1_abcdef/admin-open', 'messages.readAll'],
    ['GET', '/guardian-notices/student', 'page.students'],
    ['GET', '/guardian-notices/class', 'page.students'],
    ['GET', '/guardian-contacts', 'page.students'],
    ['POST', '/guardian-contacts', 'page.students'],
    ['POST', '/guardian-contacts/batch', 'page.students'],
    // P6 Instalação
    ['GET', '/system/about', 'page.system'],
    ['GET', '/setup/checklist', 'page.dashboard'],
    ['POST', '/setup/wizard', 'system.manage'],
    ['POST', '/setup/example-course', 'course.manage'],
];

test('fase 3: toda rota nova já desenhada tem a decisão RBAC do plano, também com outra caixa e barra no fim', () => {
    const wrong = [];
    for (const [method, route, expected] of PHASE3_ROUTES) {
        for (const variant of [route, `${route}/`, route.toUpperCase(), `${route}?courseId=curso_a`]) {
            const got = resolveAdminApiPermission(method, variant);
            try { assert.deepEqual(got, expected); } catch (e) { wrong.push(`${method} ${variant}: ${JSON.stringify(got)} (esperado ${JSON.stringify(expected)})`); }
        }
    }
    assert.deepEqual(wrong, [], wrong.join('\n'));
});

test('fase 3: regra específica vem antes da genérica (as regras de antes não mudaram)', () => {
    // Vizinhas das regras novas: continuam decidindo o mesmo que antes do B0b.
    const unchanged = [
        ['POST', '/exam-applications/app_1/access-token', ['page.monitor', 'page.exams']],
        ['GET', '/exam-applications/app_1/audit', 'page.results'],
        ['GET', '/exam-applications/app_1', 'page.exams'],
        ['POST', '/exam-applications/app_1/finish', 'page.exams'],
        ['POST', '/exam-applications', 'page.exams'],
        ['GET', '/students', 'page.students'],
        ['GET', '/students/closed', 'students.destroy'],
        ['POST', '/students/anonymize', 'students.destroy'],
        ['POST', '/student/update', 'students.edit'],
        ['POST', '/student/certificates/issue', 'students.certificates'],
        ['GET', '/accounts', 'page.accounts'],
        ['POST', '/accounts/create', 'accounts.manage'],
        ['POST', '/class/create', 'classes.manage'],
        ['POST', '/class/toggle-registration', 'classes.manage'],
        ['GET', '/courses/curso_a/structure', 'page.editor'],
        ['PUT', '/courses/curso_a', 'course.manage'],
        ['GET', '/announcements/calendar', 'page.forum'],
        ['GET', '/system/health', 'page.system'],
        ['GET', '/attendance/roster', 'page.students'],
        ['GET', '/submissions', 'page.results'],
    ];
    for (const [method, route, expected] of unchanged) assert.deepEqual(resolveAdminApiPermission(method, route), expected, `${method} ${route}`);
    // Sem regra continua sem regra (só o administrador pleno passa): caminhos parecidos
    // com os novos que nenhum desenho pediu.
    for (const [method, route] of [
        ['DELETE', '/assignments/asg_1'],
        ['GET', '/students/merge-extra'],
        ['POST', '/account/delete'],
        ['POST', '/course-packages/export'],
        ['GET', '/courses/curso_a/package/extra'],
        ['POST', '/setup/checklist'],
        ['POST', '/system/about'],
        ['GET', '/accounts/reset-password'],
        ['POST', '/class/archive'],
        ['POST', '/guardian-notices/student'],
    ]) assert.equal(resolveAdminApiPermission(method, route), undefined, `${method} ${route}`);
});

test('fase 3: valores novos de permissão e quem recebe cada um pelo papel', () => {
    const novos = ['page.assignments', 'page.messages', 'messages.readAll', 'reports.view', 'students.import', 'enrollments.approve', 'students.merge'];
    for (const value of novos) assert.ok(ADMIN_PERMISSION_VALUES.includes(value), value);
    assert.equal(new Set(ADMIN_PERMISSION_VALUES).size, ADMIN_PERMISSION_VALUES.length, 'sem valor repetido');
    // Os de antes continuam na mesma ordem, no começo da lista (a ordem da sessão não muda).
    assert.deepEqual(ADMIN_PERMISSION_VALUES.slice(0, 25), [
        'page.dashboard', 'page.exams', 'page.monitor', 'page.results', 'page.materials', 'page.editor', 'page.classes',
        'page.students', 'page.accounts', 'page.forum', 'page.branding', 'page.system', 'course.manage', 'classes.manage',
        'accounts.manage', 'branding.manage', 'system.manage', 'students.destroy', 'students.certificates',
        'students.security', 'schools.scope', 'course.purge', 'forum.purge', 'audit.view', 'students.edit',
    ]);
    const has = (role, permission) => rolePermissionDefaults(role).includes(permission);
    // Professor: ganha Tarefas, Mensagens, Relatórios e importar alunos sem migração.
    for (const permission of ['page.assignments', 'page.messages', 'reports.view', 'students.edit', 'students.import']) {
        assert.ok(PROFESSOR_DEFAULT_PERMISSIONS.includes(permission), `professor sem ${permission}`);
    }
    for (const permission of ['messages.readAll', 'students.merge', 'enrollments.approve', 'students.certificates']) {
        assert.equal(has('professor', permission), false, `professor com ${permission}`);
        assert.equal(roleGrantablePermissions('professor').includes(permission), false, `${permission} concedível ao professor`);
    }
    // Secretaria: importa, aprova matrícula, emite certificado e tira relatório; não lê
    // mensagens nem mescla.
    for (const permission of ['students.import', 'enrollments.approve', 'students.certificates', 'reports.view']) assert.ok(has('secretaria', permission), `secretaria sem ${permission}`);
    for (const permission of ['page.messages', 'messages.readAll', 'students.merge', 'page.assignments']) assert.equal(has('secretaria', permission), false, `secretaria com ${permission}`);
    // Coordenação: vê tarefas e relatórios; não tem mensagens.
    for (const permission of ['page.assignments', 'reports.view']) assert.ok(has('coordenacao', permission), `coordenação sem ${permission}`);
    for (const permission of ['page.messages', 'messages.readAll', 'students.import', 'enrollments.approve', 'students.merge']) assert.equal(has('coordenacao', permission), false, `coordenação com ${permission}`);
    // Professor auxiliar: nenhuma das novas.
    for (const permission of novos) assert.equal(has('monitor', permission), false, `professor auxiliar com ${permission}`);
    // Só o administrador pleno: ler todas as conversas e mesclar cadastros (nenhum papel
    // recebe nem pode receber).
    for (const role of ['professor', 'monitor', 'secretaria', 'coordenacao']) {
        for (const permission of ['messages.readAll', 'students.merge']) {
            assert.equal(has(role, permission), false, `${role} com ${permission}`);
            assert.equal(roleGrantablePermissions(role).includes(permission), false, `${permission} concedível a ${role}`);
        }
    }
    for (const permission of novos) assert.ok(has('admin', permission), `administrador sem ${permission}`);
    // Pedir uma exclusiva como extra continua recusado.
    assert.equal(parseAdditionalPermissions(['students.merge'], 'professor').ok, false);
    assert.equal(parseAdditionalPermissions(['messages.readAll'], 'secretaria').ok, false);
    assert.equal(parseAdditionalPermissions(['page.assignments'], 'professor').ok, true);
    // Conferência J3 (V2-8): certificados e aprovação de matrícula são também da Secretaria;
    // a recusa ao professor não diz mais "exclusiva de administrador".
    for (const permission of ['students.certificates', 'enrollments.approve']) {
        const refused = parseAdditionalPermissions([permission], 'professor');
        assert.equal(refused.ok, false);
        assert.doesNotMatch(refused.error, /exclusiva de administrador/);
        assert.match(refused.error, /não concedível a professores \(é do administrador e da Secretaria\)/);
    }
    assert.match(parseAdditionalPermissions(['students.merge'], 'professor').error, /exclusiva de administrador/);
});

// Só a permissão: o escopo da turma ou da escola e o somente leitura da coordenação (403
// read_only_account em POST) vêm depois, no mesmo guarda, e a matriz de papéis os confere.
test('fase 3: quem passa no guarda em cada rota nova, por papel (sem escopo)', () => {
    const accounts = {
        admin: { email: 'admin@rbac.local', role: 'admin' },
        legado: { email: 'legado@rbac.local' },
        professor: { email: 'prof@rbac.local', role: 'professor', additionalPermissions: [] },
        monitor: { email: 'monitor@rbac.local', role: 'monitor' },
        secretaria: { email: 'sec@rbac.local', role: 'secretaria' },
        coordenacao: { email: 'coord@rbac.local', role: 'coordenacao' },
    };
    const passes = (name, method, route) => canAccessAdminPermission(accounts[name], resolveAdminApiPermission(method, route));
    const expect = {
        'GET /assignments': { admin: true, legado: true, professor: true, monitor: false, secretaria: false, coordenacao: true },
        'POST /conversations/conv_1/messages': { admin: true, professor: true, monitor: false, secretaria: false, coordenacao: false },
        'POST /conversations/conv_1/admin-open': { admin: true, legado: true, professor: false, monitor: false, secretaria: false, coordenacao: false },
        'GET /reports/frequencia-turma': { admin: true, professor: true, monitor: false, secretaria: true, coordenacao: true },
        'POST /students/import': { admin: true, professor: true, monitor: false, secretaria: true, coordenacao: false },
        // A coordenação tem page.results (consulta) e passa no guarda de permissão; o POST
        // para no somente leitura (403 read_only_account), conferido em admin-roles-matrix.
        'POST /submissions/import': { admin: true, legado: true, professor: true, monitor: false, secretaria: false, coordenacao: true },
        'GET /submissions/import/template': { admin: true, legado: true, professor: true, monitor: false, secretaria: false, coordenacao: true },
        'POST /students/merge': { admin: true, professor: false, monitor: false, secretaria: false, coordenacao: false },
        'POST /certificates/issue': { admin: true, professor: false, monitor: false, secretaria: true, coordenacao: false },
        'POST /exam-applications/app_1/attempt-action': { admin: true, professor: true, monitor: true, secretaria: false, coordenacao: false },
        'GET /exam-applications/app_1/access-token': { admin: true, professor: true, monitor: true, secretaria: false, coordenacao: false },
        'POST /exam-applications/app_1/answer-key-correction': { admin: true, professor: true, monitor: false, secretaria: false, coordenacao: true },
        'POST /grading/criteria': { admin: true, professor: false, monitor: false, secretaria: false, coordenacao: false },
        'POST /academic/terms/create': { admin: true, professor: false, secretaria: false },
        'POST /accounts/reset-password': { admin: true, professor: false, secretaria: false, coordenacao: false },
        'POST /account/profile': { admin: true, professor: true, monitor: true, secretaria: true, coordenacao: true },
        'POST /setup/wizard': { admin: true, professor: false, secretaria: false },
        'POST /preview-sessions': { admin: true, professor: true, monitor: true, secretaria: true, coordenacao: true },
        'GET /class-groups': { admin: true, professor: true, monitor: true, secretaria: true, coordenacao: true },
    };
    const wrong = [];
    for (const [key, byRole] of Object.entries(expect)) {
        const [method, route] = key.split(' ');
        for (const [name, allowed] of Object.entries(byRole)) {
            if (passes(name, method, route) !== allowed) wrong.push(`${name} ${key}: ${!allowed ? 'passa' : 'não passa'}`);
        }
    }
    assert.deepEqual(wrong, [], wrong.join('\n'));
});

// attempt-action junta ações do Monitor (recolher, reabrir, tentativa extra) com anular
// e desfazer a anulação, que mudam nota. O papel do professor auxiliar é "sem notas"
// (shared_contracts.rbac.papeis): as duas pedem page.results além de page.monitor.
test('fase 3: anular e desfazer a anulação pelo Monitor pedem page.results; recolher, reabrir e tentativa extra, não', () => {
    const route = '/exam-applications/app_1/attempt-action';
    for (const action of ['recolher', 'reabrir', 'tentativa_extra', 'Recolher', ' reabrir ']) {
        assert.equal(resolveAdminApiExtraPermission('POST', route, { action }), null, action);
    }
    // Sem ação: a rota recusa (400); o guarda não pede nada a mais.
    for (const body of [{}, { action: '' }, { action: null }, undefined, null]) {
        assert.equal(resolveAdminApiExtraPermission('POST', route, body), null, JSON.stringify(body));
    }
    // Anular, desfazer, outra caixa, espaço, barra no fim, lista e ação desconhecida.
    for (const [variant, body] of [
        [route, { action: 'anular' }],
        [route, { action: 'desfazer_anulacao' }],
        [route, { action: 'ANULAR' }],
        [`${route}/`, { action: ' anular ' }],
        [route.toUpperCase(), { action: 'anular' }],
        [route, { action: ['anular'] }],
        [route, { action: 'zerar' }],
    ]) assert.equal(resolveAdminApiExtraPermission('POST', variant, body), 'page.results', `${variant} ${JSON.stringify(body)}`);
    // Outras rotas não têm parte do corpo na decisão.
    assert.equal(resolveAdminApiExtraPermission('POST', '/exam-applications/app_1/answer-key-correction', { action: 'anular' }), null);
    assert.equal(resolveAdminApiExtraPermission('POST', '/student/update', { action: 'anular' }), null);
    assert.equal(resolveAdminApiExtraPermission('GET', '/whoami', { action: 'anular' }), null);

    const accounts = {
        admin: { email: 'admin@rbac.local', role: 'admin' },
        professor: { email: 'prof@rbac.local', role: 'professor' },
        monitor: { email: 'monitor@rbac.local', role: 'monitor' },
        secretaria: { email: 'sec@rbac.local', role: 'secretaria' },
    };
    const passes = (name, action) => {
        const body = { action };
        if (!canAccessAdminPermission(accounts[name], resolveAdminApiPermission('POST', route))) return false;
        const extra = resolveAdminApiExtraPermission('POST', route, body);
        return !extra || canAccessAdminPermission(accounts[name], extra);
    };
    for (const action of ['recolher', 'reabrir', 'tentativa_extra']) {
        assert.deepEqual(['admin', 'professor', 'monitor', 'secretaria'].map(name => passes(name, action)), [true, true, true, false], action);
    }
    for (const action of ['anular', 'desfazer_anulacao']) {
        assert.deepEqual(['admin', 'professor', 'monitor', 'secretaria'].map(name => passes(name, action)), [true, true, false, false], action);
    }
});

// ---------------------------------------------------------------- fase 4 — F1b
// Divisão do admin.js por domínio (ENG-11, decisões D10 e D12 do G5; plano, F1b): cada
// rota que morava no corpo do admin.js está no roteador do domínio (e não mais no
// admin.js), o admin.js só monta roteadores, os 12 na ordem em que as rotas apareciam nele
// e antes dos que já existiam, e nenhum dos arquivos usa a fachada readJSON/writeJSON nem
// traz require que não usa. A ordem de quem atende cada pedido é do rotas-ordem.test.js.
const F1B_ROUTERS = [
    ['adminEnrollment.js', 'createAdminEnrollmentRouter', [
        '/api/admin/enrollment-requests', '/api/admin/enrollment-requests/:id/approve', '/api/admin/enrollment-requests/:id/reject',
    ]],
    ['adminStudents.js', 'createAdminStudentsRouter', [
        '/api/admin/reset-password', '/api/admin/student/unlock-login', '/api/admin/delete-student', '/api/admin/students',
        '/api/admin/students/by-id/:id', '/api/admin/student/create', '/api/admin/student/update', '/api/admin/student/bulk-enroll',
        '/api/admin/student/bulk-status', '/api/admin/student/audit', '/api/admin/student/login-logs', '/api/admin/student/observations',
        '/api/admin/student/observations/create', '/api/admin/student/observations/update', '/api/admin/student/observations/delete',
        '/api/admin/student/attendance', '/api/admin/student/academic', '/api/admin/student/report', '/api/admin/student/dashboard',
    ]],
    ['adminSubmissions.js', 'createAdminSubmissionsRouter', [
        '/api/admin/submissions', '/api/admin/submissions/result-control', '/api/admin/submissions/:id/review', '/api/admin/submissions/publish',
        '/api/admin/submissions/delete', '/api/admin/submissions/deleted', '/api/admin/submissions/restore', '/api/admin/submissions/manual-context',
        '/api/admin/submissions/create', '/api/admin/export-grades/:class/:examKey', '/api/admin/gradebook', '/api/admin/exam-analytics/:class/:examKey',
    ]],
    ['adminAttendance.js', 'createAdminAttendanceRouter', [
        '/api/admin/student/attendance/mark', '/api/admin/attendance/roster', '/api/admin/attendance/bulk', '/api/admin/attendance/export',
        '/api/admin/attendance/justification-upload', '/api/admin/attendance/justification-file',
    ]],
    ['adminAnnouncements.js', 'createAdminAnnouncementsRouter', [
        '/api/admin/announcements', '/api/admin/announcements/update', '/api/admin/announcements/delete', '/api/admin/announcements/calendar',
        '/api/admin/announcements/calendar/update', '/api/admin/announcements/calendar/delete',
    ]],
    ['adminCertificates.js', 'createAdminLegacyCertificatesRouter', [
        '/api/admin/student/certificates/issue', '/api/admin/student/certificates/revoke',
    ]],
    ['adminClasses.js', 'createAdminClassesRouter', [
        '/api/admin/classes', '/api/admin/course-summaries', '/api/admin/class/create', '/api/admin/class/update', '/api/admin/course/disciplinas',
        '/api/admin/course/grade-templates', '/api/admin/class/toggle-registration', '/api/admin/class/delete', '/api/admin/courses/:id/structure',
        '/api/admin/courses/:id/clone',
    ]],
    ['adminSchools.js', 'createAdminSchoolsRouter', [
        '/api/admin/schools', '/api/admin/schools/create', '/api/admin/schools/update', '/api/admin/schools/delete',
    ]],
    ['adminContent.js', 'createAdminContentRouter', [
        '/api/admin/material/:key', '/api/admin/material/create', '/api/admin/evaluation', '/api/admin/evaluation/:key', '/api/admin/evaluation/duplicate',
        '/api/admin/upload', '/api/admin/upload-image', '/api/admin/material/link', '/api/admin/material/delete-file',
    ]],
    ['adminLibrary.js', 'createAdminLibraryRouter', [
        '/api/admin/library', '/api/admin/library/upload', '/api/admin/library/link', '/api/admin/library/update', '/api/admin/library/delete',
    ]],
    ['adminLiveExam.js', 'createAdminLiveExamRouter', [
        '/api/admin/server-exam-control', '/api/admin/adjust-student-time', '/api/admin/assign-student-version', '/api/admin/unlock-student-focus',
        '/api/admin/send-broadcast-message', '/api/admin/message-history', '/api/admin/message-history/delete', '/api/admin/monitor-status/:class/:examKey',
        '/api/admin/monitor-review/:class/:examKey',
    ]],
    ['adminDashboard.js', 'createAdminDashboardRouter', [
        '/api/admin/dashboard/students-overview', '/api/admin/dashboard/now', '/api/admin/dashboard/queue', '/api/admin/dashboard/trends',
        '/api/admin/notifications', '/api/admin/notifications/seen',
    ]],
];

// Caminhos declarados num arquivo de rotas (router.<método>('<caminho>'), com ou sem recuo).
function declaredRoutePaths(source) {
    return [...source.matchAll(/^[ \t]*router\.(?:get|post|put|patch|delete|all)\(\s*['"]([^'"]+)['"]/gm)].map(match => match[1]);
}

test('[UC-DIVISAO-004] rotas extraídas do admin.js (F1b): cada rota no roteador do domínio e o admin.js só monta roteadores', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const adminSource = fs.readFileSync(path.join(routesDir, 'admin.js'), 'utf8');
    // O admin.js não declara rota nenhuma (contrato K5).
    assert.deepEqual(declaredRoutePaths(adminSource), [], 'o admin.js voltou a declarar rota');
    assert.doesNotMatch(adminSource, /\brouter\.(get|post|put|patch|delete|all)\(/, 'o admin.js voltou a declarar rota');
    const seen = new Set();
    for (const [file, factory, routes] of F1B_ROUTERS) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        const declared = new Set(declaredRoutePaths(source));
        routes.forEach(route => {
            assert.equal(adminSource.includes(`'${route}'`), false, `${route} ainda está no admin.js`);
            assert.ok(declared.has(route), `${route} não está em ${file}`);
            seen.add(route);
        });
        const mod = require(path.join(routesDir, file));
        assert.equal(typeof mod[factory], 'function', `${file} exporta ${factory}`);
    }
    assertDatabaseInTempRoot();
    // Nenhuma rota repetida em dois domínios.
    assert.equal(seen.size, F1B_ROUTERS.reduce((sum, [, , routes]) => sum + routes.length, 0));

    // Montagem: os 12, nesta ordem, antes de todos os roteadores que já existiam.
    const mounts = [...adminSource.matchAll(/^router\.use\((?:\w+\.)?(create\w+Router)\(/gm)].map(match => match[1]);
    const expected = F1B_ROUTERS.map(([, factory]) => factory);
    assert.deepEqual(mounts.slice(0, expected.length), expected, `ordem de montagem: ${mounts.join(', ')}`);
    assert.equal(mounts[expected.length], 'createAdminRecoveryRouter', 'os de antes vêm depois, a partir da recuperação');
    assert.equal(new Set(mounts).size, mounts.length, 'roteador montado duas vezes');
});

test('[UC-DIVISAO-004] cada rota dos 12 roteadores está na pilha do admin.js uma vez só', () => {
    const adminRouter = require('../../backend/routes/admin.js');
    assertDatabaseInTempRoot();
    const keys = [];
    const walk = stack => stack.forEach(layer => {
        if (layer.route) Object.keys(layer.route.methods).filter(method => layer.route.methods[method]).forEach(method => keys.push(`${method.toUpperCase()} ${layer.route.path}`));
        else if (layer.handle && Array.isArray(layer.handle.stack)) walk(layer.handle.stack);
    });
    walk(adminRouter.stack);
    const paths = keys.map(key => key.split(' ')[1]);
    for (const [file, , routes] of F1B_ROUTERS) {
        routes.forEach(route => assert.ok(paths.includes(route), `${route} (${file}) não está montada`));
    }
    const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
    assert.deepEqual(repeated, [], 'rota montada duas vezes');
});

// require que o arquivo não usa (test/support/requiresSemUso.js, também do helpers-unicos).
const { unusedRequires } = require('../support/requiresSemUso.js');

test('[UC-DIVISAO-005] admin.js e os roteadores do domínio: sem readJSON/writeJSON e sem require que não usam (F1b)', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const files = ['admin.js', ...new Set(F1B_ROUTERS.map(([file]) => file))];
    for (const file of files) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        const code = source.replace(/^\s*\/\/.*$/gm, '');
        assert.doesNotMatch(code, /\b(readJSON|writeJSON)\b/, `${file} ainda usa a fachada readJSON/writeJSON`);
        assert.doesNotMatch(code, /\bDB_[A-Z]+_FILE\b|\bCONFIG_FILE\b/, `${file} ainda usa os nomes de arquivo da fachada`);
        assert.deepEqual(unusedRequires(source), [], `${file} tem require que não usa`);
    }
    // Os três que o ENG-12 apontou no admin.js não voltam.
    const adminSource = fs.readFileSync(path.join(routesDir, 'admin.js'), 'utf8');
    ['getCourseItemKeys', 'attendanceAllowanceFor', 'CONFIG_FILE'].forEach(name => assert.equal(adminSource.includes(name), false, name));
    // Helpers da turma do aluno: uma definição só, em utils/classMembership.js (D12).
    for (const file of fs.readdirSync(routesDir).filter(name => /^admin.*\.js$/.test(name))) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        assert.doesNotMatch(source, /function\s+(studentClassNames|studentBelongsToClass)\s*\(/, `${file} define de novo um helper de utils/classMembership.js`);
    }
    // A conferência acha o require sem uso (não ficou cega).
    assert.deepEqual(unusedRequires("const { a, b: c } = require('x');\nconst d = require('y');\nc(); a();\n"), ['d']);
    assert.deepEqual(unusedRequires("const {\n    a,\n    b,\n} = require('x');\nb.c;\n"), ['a']);
    assert.deepEqual(unusedRequires("const { a, b } = require('x');\nconst o = { ...a, x: y.b };\n"), ['b']);
});

test('[UC-DIVISAO-005] helper que mais de um roteador do painel usa mora em utils, não num roteador do domínio (D10)', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const f1bFiles = new Set(F1B_ROUTERS.map(([file]) => file));
    for (const file of f1bFiles) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        // Um roteador da divisão não importa de outro roteador da divisão.
        const fromSibling = [...source.matchAll(/require\(\s*['"]\.\/(admin\w*\.js)['"]\s*\)/g)].map(match => match[1]).filter(name => f1bFiles.has(name));
        assert.deepEqual(fromSibling, [], `${file} importa helper de outro roteador do painel`);
        // Os campos opcionais das rotas vêm de utils/inputSchema.js, sem cópia em cada arquivo
        // nem o campo escrito à mão (str só com max, nullable e label é adminTextField,
        // adminIdField ou adminEmailField).
        assert.doesNotMatch(source, /\bconst\s+admin(Email|Id|Text)Field\s*=/, `${file} copia um campo de utils/inputSchema.js`);
        const handWritten = source.match(/\bstr\(\{\s*max:\s*\w+,\s*nullable:\s*true,\s*label:\s*'[^']*'\s*\}\)/);
        assert.equal(handWritten, null, `${file} escreve à mão um campo opcional de utils/inputSchema.js: ${handWritten && handWritten[0]}`);
        // O curso excluído é o isCourseDeleted de utils/contentAccess.js.
        assert.doesNotMatch(source, /function\s+isDeletedCourse\s*\(/, `${file} define de novo isCourseDeleted (utils/contentAccess.js)`);
    }
    // Onde cada helper mora agora, uma definição só.
    const utilsDir = path.join(__dirname, '..', '..', 'backend', 'utils');
    const homes = {
        'enrollmentRequests.js': ['enrollmentChange', 'withEnrollmentChange', 'enrollmentStatusChange', 'enrollmentRows', 'canApproveEnrollments'],
        'academicAudit.js': ['recordAcademicAudit'],
        'examReviewAnswers.js': ['reviewAnswerFields', 'alternativeIsCorrect'],
        'gradeLaunch.js': ['loadManualExamQuestions', 'launchExamForClass', 'previousLaunchAttempts', 'newLaunchedSubmission'],
        'adminUploads.js': ['uploadForRequest', 'uploadErrorMessage', 'isUploadRequestError', 'sendUploadError', 'rejectInvalidUpload'],
    };
    for (const [file, names] of Object.entries(homes)) {
        const mod = require(path.join(utilsDir, file));
        names.forEach(name => assert.equal(typeof mod[name], 'function', `utils/${file} exporta ${name}`));
    }
    const schema = require('../../backend/utils/inputSchema.js');
    ['adminEmailField', 'adminIdField', 'adminTextField'].forEach(name => assert.equal(typeof schema[name], 'function', `inputSchema exporta ${name}`));
    // (O adminStudentImport.js da fase 3 tem um enrollmentChange próprio desde antes da
    // divisão; não é helper que a F1b tirou do admin.js.)
    for (const file of ['admin.js', ...f1bFiles]) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        Object.values(homes).flat().forEach(name => {
            assert.doesNotMatch(source, new RegExp(`function\\s+${name}\\s*\\(`), `${file} define ${name}, que mora em utils`);
        });
    }
    // O admin.js só monta (K5): de um roteador ele importa só a fábrica (create...Router),
    // nunca um helper, e não define função nem estado próprio; o que ele repassa como
    // dependência vem de utils.
    const adminCode = fs.readFileSync(path.join(routesDir, 'admin.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const match of adminCode.matchAll(/const\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"]\.\/(admin\w*|systemHealth)\.js['"]\s*\)/g)) {
        const names = match[1].startsWith('{') ? match[1].slice(1, -1).split(',').map(part => part.trim()).filter(Boolean) : [];
        names.forEach(name => assert.match(name, /^create\w+Router$/, `admin.js importa ${name} de ${match[2]}.js (helper de roteador)`));
    }
    assert.doesNotMatch(adminCode, /\bfunction\b|=>/, 'o admin.js define função própria');
    const topLevel = [...adminCode.matchAll(/^(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*([^\n;]*)/gm)];
    topLevel.forEach(match => assert.match(match[2], /^(require\(|express\.Router\(\))/, `admin.js guarda estado próprio: ${match[0]}`));
    // Os helpers que o admin.js repassa vêm de utils/.
    ['uploadForRequest', 'sendUploadError', 'rejectInvalidUpload', 'uploadErrorMessage', 'isUploadRequestError', 'loadManualExamQuestions', 'launchExamForClass'].forEach(name => {
        assert.match(adminCode, new RegExp(`\\b${name}\\b[^;]*\\}\\s*=\\s*require\\('\\.\\./utils/`), `admin.js recebe ${name} de fora de utils/`);
    });
    assertDatabaseInTempRoot();
});

// Comentário ou documento que ainda manda procurar no admin.js uma função que a divisão
// levou para outro arquivo (a documentação velha que a revisão da F1b achou).
function staleAdminReferences(root, homes) {
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory()
        ? (entry.name === 'node_modules' ? [] : walk(path.join(dir, entry.name)))
        : [path.join(dir, entry.name)]));
    const targets = walk(path.join(root, 'backend')).filter(file => file.endsWith('.js')).concat([path.join(root, 'docs', 'ARQUITETURA.md')]);
    const stale = [];
    for (const file of targets) {
        fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
            if (!/\badmin\.js\b/.test(line)) return;
            homes.forEach((home, name) => {
                if (path.basename(file) === home || line.includes(home)) return;
                if (new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(line)) stale.push(`${path.relative(root, file)}:${index + 1} ${name} (mora em ${home})`);
            });
        });
    }
    return stale;
}

test('[UC-DIVISAO-007] documentação da divisão: nenhum comentário manda procurar no admin.js o que saiu dele, e a ARQUITETURA cita cada helper comum', () => {
    const root = path.join(__dirname, '..', '..');
    const routesDir = path.join(root, 'backend', 'routes');
    const utilsDir = path.join(root, 'backend', 'utils');
    const utilsFiles = ['classMembership.js', 'enrollmentRequests.js', 'academicAudit.js', 'examReviewAnswers.js', 'gradeLaunch.js', 'adminUploads.js'];
    // Onde cada função de topo dos 12 roteadores e dos helpers comuns mora (a fábrica
    // create...Router é citada no admin.js de propósito, na montagem).
    const homes = new Map();
    const sources = [...new Set(F1B_ROUTERS.map(([file]) => path.join(routesDir, file)))].concat(utilsFiles.map(file => path.join(utilsDir, file)));
    sources.forEach(file => {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
            if (!/^create\w+Router$/.test(match[1]) && !homes.has(match[1])) homes.set(match[1], path.basename(file));
        }
    });
    assert.ok(homes.get('makeBackup') === 'adminContent.js' && homes.get('uploadForRequest') === 'adminUploads.js', 'a lista das funções movidas ficou vazia');
    assert.deepEqual(staleAdminReferences(root, homes), []);

    const architecture = fs.readFileSync(path.join(root, 'docs', 'ARQUITETURA.md'), 'utf8');
    utilsFiles.forEach(file => assert.ok(architecture.includes(`utils/${file}`), `docs/ARQUITETURA.md não cita utils/${file}`));
    // A linha do adminEnrollment.js não diz que ele guarda o que mora em utils.
    const enrollmentRow = architecture.split(/\r?\n/).find(line => line.startsWith('| `adminEnrollment.js`'));
    assert.ok(enrollmentRow, 'docs/ARQUITETURA.md sem a linha do adminEnrollment.js');
    assert.ok(!enrollmentRow.includes('enrollmentChange') || enrollmentRow.includes('utils/enrollmentRequests.js'), enrollmentRow);

    // A conferência acha a referência velha (não ficou cega).
    const sample = fs.mkdtempSync(path.join(TEMP_ROOT, 'docs-velhos-'));
    fs.mkdirSync(path.join(sample, 'backend', 'utils'), { recursive: true });
    fs.mkdirSync(path.join(sample, 'docs'));
    fs.writeFileSync(path.join(sample, 'backend', 'utils', 'x.js'), '// grava o .bak (makeBackup do admin.js)\n// makeBackup de routes/adminContent.js, que era do admin.js\n');
    fs.writeFileSync(path.join(sample, 'docs', 'ARQUITETURA.md'), '| `adminAttendance.js` | uploadForRequest do `admin.js` |\n');
    assert.deepEqual(staleAdminReferences(sample, new Map([['makeBackup', 'adminContent.js'], ['uploadForRequest', 'adminUploads.js']])), [
        'backend/utils/x.js:1 makeBackup (mora em adminContent.js)',
        'docs/ARQUITETURA.md:1 uploadForRequest (mora em adminUploads.js)',
    ]);
});

// ---------------------------------------------------------------- fase 4 — F1c
// Divisão do student.js por domínio (ENG-11, decisões D10 e D12 do G5; plano, F1c): cada
// rota que morava no corpo do student.js está no roteador do domínio (sessão, prova,
// conteúdo do aluno e fórum), o student.js só monta os quatro, nesta ordem, e nenhum deles
// usa a fachada readJSON/writeJSON, traz require que não usa ou importa helper de outro.
// O server.js continua montando só o student.js. A ordem de quem atende cada pedido é do
// rotas-ordem.test.js; as definições únicas dos helpers, do helpers-unicos.test.js.
const F1C_ROUTERS = [
    ['studentSession.js', 'createStudentSessionRouter', [
        '/api/ping', '/api/student/logout', '/api/student/leave', '/api/classes', '/api/status', '/api/student/register',
        '/api/student/account', '/api/student/enrollments', '/api/student/enrollments/request', '/api/student/enrollments/cancel',
        '/api/student/login', '/api/student/recover', '/api/student/change-password',
    ]],
    ['studentExam.js', 'createStudentExamRouter', [
        '/api/student/exam-applications', '/api/student/sync', '/api/student/exam-applications/:applicationId/start-attempt',
        '/api/student/report-question', '/api/student/submissions/:id/review-request', '/api/student/submit', '/api/student/my-submissions',
    ]],
    ['studentContent.js', 'createStudentContentRouter', [
        '/api/student/library', '/api/student/announcements', '/api/student/announcements/read', '/api/student/calendar-events',
        '/api/student/progress', '/api/student/notifications', '/api/student/notifications/seen', '/api/student/dashboard',
        '/api/student/track-access', '/api/student/notes/save', '/api/student/notes/get', '/api/student/annotation', '/api/student/annotations',
    ]],
    ['forum.js', 'createForumRouter', [
        '/api/forum', '/api/student/my-forum', '/api/forum/comment', '/api/forum/reply', '/api/forum/comment/edit', '/api/forum/comment/delete',
        '/api/forum/reply/edit', '/api/forum/reply/delete', '/api/admin/forum/all', '/api/admin/forum/resolve', '/api/admin/forum/faq',
        '/api/admin/forum/restore', '/api/admin/forum/purge',
    ]],
];
// As 47 rotas do student.js de antes da divisão (13 + 7 + 14 + 13; GET e POST de
// /api/student/progress contam duas vezes).
const F1C_ROUTE_COUNT = 47;
// Rotas que as trilhas acrescentam depois da F1c no roteador do domínio (plano, order_notes:
// rota nova do aluno vai para o arquivo do domínio), cada trilha no seu bloco. Entram na
// lista do arquivo e na contagem da pilha.
const F1C_TRACK_ROUTES = {
    // ---------------------------------------------------------------- fase 4 — trilha A
    // A11: legenda e transcrição de vídeo da Biblioteca (CRIT-09).
    'studentContent.js': ['/api/student/library/:id/legenda', '/api/student/library/:id/transcricao'],
};
const F1C_TRACK_ROUTE_COUNT = Object.values(F1C_TRACK_ROUTES).flat().length;

test('[UC-DIVISAO-008] rotas extraídas do student.js (F1c): cada rota no roteador do domínio e o student.js só monta roteadores', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const studentSource = fs.readFileSync(path.join(routesDir, 'student.js'), 'utf8');
    const studentCode = studentSource.replace(/^\s*\/\/.*$/gm, '');
    assert.deepEqual(declaredRoutePaths(studentSource), [], 'o student.js voltou a declarar rota');
    assert.doesNotMatch(studentSource, /\brouter\.(get|post|put|patch|delete|all)\(/, 'o student.js voltou a declarar rota');
    let declaredCount = 0;
    for (const [file, factory, routes] of F1C_ROUTERS) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        const declared = declaredRoutePaths(source);
        declaredCount += declared.length;
        routes.forEach(route => {
            assert.equal(studentCode.includes(`'${route}'`), false, `${route} ainda está no student.js`);
            assert.ok(declared.includes(route), `${route} não está em ${file}`);
        });
        // Nenhuma rota a mais escondida no arquivo do domínio fora da lista (a da F1c e a
        // das trilhas, F1C_TRACK_ROUTES).
        const trackRoutes = F1C_TRACK_ROUTES[file] || [];
        trackRoutes.forEach(route => assert.ok(declared.includes(route), `${route} não está em ${file}`));
        assert.deepEqual([...new Set(declared)].filter(route => !routes.includes(route) && !trackRoutes.includes(route)), [], `${file} declara rota fora da lista`);
        const mod = require(path.join(routesDir, file));
        assert.equal(typeof mod[factory], 'function', `${file} exporta ${factory}`);
    }
    assertDatabaseInTempRoot();
    assert.equal(declaredCount, F1C_ROUTE_COUNT + F1C_TRACK_ROUTE_COUNT, 'as rotas do student.js de antes e as das trilhas, nem mais nem menos');
    // O middleware do fórum (sessão do aluno ou do painel) fica no forum.js, antes das rotas.
    const forumSource = fs.readFileSync(path.join(routesDir, 'forum.js'), 'utf8');
    const forumUse = forumSource.search(/router\.use\(\s*'\/api\/forum'/);
    const firstForumRoute = forumSource.search(/router\.(get|post)\(\s*'\/api\/forum/);
    assert.ok(forumUse > 0 && forumUse < firstForumRoute, 'o router.use do fórum vem antes das rotas do fórum');

    // Montagem: os 4, nesta ordem, e nada mais.
    const mounts = [...studentSource.matchAll(/^router\.use\((create\w+Router)\(\)\)/gm)].map(match => match[1]);
    assert.deepEqual(mounts, F1C_ROUTERS.map(([, factory]) => factory), `ordem de montagem: ${mounts.join(', ')}`);
    assert.doesNotMatch(studentCode, /\bfunction\b|=>/, 'o student.js define função própria');
    for (const match of studentCode.matchAll(/^(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*([^\n;]*)/gm)) {
        assert.match(match[2], /^(require\('(express|\.\/(student\w+|forum)\.js)'\)|express\.Router\(\))/, `student.js guarda estado próprio: ${match[0]}`);
    }
    // O server.js continua montando o student.js uma vez, no mesmo lugar (antes do admin.js).
    const serverSource = fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'server.js'), 'utf8');
    assert.match(serverSource, /require\('\.\/routes\/student\.js'\)/);
    F1C_ROUTERS.forEach(([file]) => assert.equal(serverSource.includes(`routes/${file}`), false, `o server.js monta ${file} direto`));
});

test('[UC-DIVISAO-008] cada rota dos 4 roteadores está na pilha do student.js uma vez só', () => {
    const studentRouter = require('../../backend/routes/student.js');
    assertDatabaseInTempRoot();
    const keys = [];
    const walk = stack => stack.forEach(layer => {
        if (layer.route) Object.keys(layer.route.methods).filter(method => layer.route.methods[method]).forEach(method => keys.push(`${method.toUpperCase()} ${layer.route.path}`));
        else if (layer.handle && Array.isArray(layer.handle.stack)) walk(layer.handle.stack);
    });
    walk(studentRouter.stack);
    assert.equal(keys.length, F1C_ROUTE_COUNT + F1C_TRACK_ROUTE_COUNT, `rotas na pilha: ${keys.length}`);
    const paths = keys.map(key => key.split(' ')[1]);
    for (const [file, , routes] of F1C_ROUTERS) {
        [...routes, ...(F1C_TRACK_ROUTES[file] || [])].forEach(route => assert.ok(paths.includes(route), `${route} (${file}) não está montada`));
    }
    assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), [], 'rota montada duas vezes');
});

test('[UC-DIVISAO-009] student.js e os roteadores do aluno: sem readJSON/writeJSON, sem require que não usam e sem helper de outro roteador (F1c)', () => {
    const routesDir = path.join(__dirname, '..', '..', 'backend', 'routes');
    const f1cFiles = new Set(F1C_ROUTERS.map(([file]) => file));
    for (const file of ['student.js', ...f1cFiles]) {
        const source = fs.readFileSync(path.join(routesDir, file), 'utf8');
        const code = source.replace(/^\s*\/\/.*$/gm, '');
        assert.doesNotMatch(code, /\b(readJSON|writeJSON)\b/, `${file} ainda usa a fachada readJSON/writeJSON`);
        assert.doesNotMatch(code, /\bDB_[A-Z]+_FILE\b|\bCONFIG_FILE\b/, `${file} ainda usa os nomes de arquivo da fachada`);
        assert.deepEqual(unusedRequires(source), [], `${file} tem require que não usa`);
        if (file === 'student.js') continue;
        // Um roteador do aluno não importa de outro roteador (nem dos do painel).
        const fromRouter = [...source.matchAll(/require\(\s*['"]\.\/(\w+\.js)['"]\s*\)/g)].map(match => match[1]);
        assert.deepEqual(fromRouter, [], `${file} importa helper de outro roteador`);
        // Os campos comuns da entrada vêm de utils/studentFields.js, sem cópia.
        assert.doesNotMatch(source, /\bconst\s+(emailField|passwordField|courseField|classField|idField|unitKeyField|examConfigVersionField)\s*=/, `${file} copia um campo de utils/studentFields.js`);
        // Os helpers que mais de um roteador usa moram em utils, uma definição só.
        ['studentApplicationLabel', 'hasOwnAttemptIn', 'applicationVisibleToStudent', 'inferLegacyForumContext', 'applicationForClass', 'studentBelongsToClass']
            .forEach(name => assert.doesNotMatch(source, new RegExp(`function\\s+${name}\\s*\\(`), `${file} define ${name}, que mora em utils`));
        // A turma do aluno vem de utils/classMembership.js, não da reexportação do middlewares.js.
        const fromMiddlewares = /const\s*\{([^}]*)\}\s*=\s*require\('\.\.\/middlewares\.js'\)/.exec(source);
        assert.ok(!fromMiddlewares || !/\bstudentBelongsToClass\b/.test(fromMiddlewares[1]), `${file} importa studentBelongsToClass do middlewares.js`);
    }
    const fields = require('../../backend/utils/studentFields.js');
    ['emailField', 'passwordField', 'courseField', 'classField', 'idField', 'unitKeyField', 'examConfigVersionField']
        .forEach(name => assert.equal(typeof fields[name], 'function', `utils/studentFields.js exporta ${name}`));
    assertDatabaseInTempRoot();
});
