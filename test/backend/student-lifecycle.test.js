// Situação do aluno e cadastros encerrados (H7c; FUN-03, CONF-09, decisão 4 do Alan).
// O aluno é desligado (bulk-status com quando, quem e por quê), aparece em Cadastros
// encerrados e só ali, pelo administrador e caso a caso, é anonimizado ou apagado de vez.
// O antigo delete-student responde 410 e não mexe em nada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-lifecycle-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { scrubReason } = require('../../backend/utils/studentLifecycle.js');
const fileStore = require('../../backend/utils/storage.js');

let app;
const adminToken = 'admin-token-lifecycle';
const professorToken = 'professor-token-lifecycle';
const COURSE = 'curso-vida';
const CLASS = '1VID';
const ANA = {
    name: 'Ana Souza Lima',
    email: 'ana.souza@vida.local',
    matricula: 'MAT-77881',
    phone: '(11) 98888-1234',
    guardianPhone: '(11) 97777-4321',
};

function seed() {
    db.memory.admins = [
        { email: 'admin@vida.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@vida.local', name: 'Professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: CLASS }] },
    ];
    db.memory.adminSessions = {
        [adminToken]: { email: 'admin@vida.local', createdAt: Date.now(), lastSeen: Date.now() },
        [professorToken]: { email: 'prof@vida.local', createdAt: Date.now(), lastSeen: Date.now() },
    };
    db.memory.courses = [{ id: COURSE, name: 'Curso da vida', structure: [] }];
    db.memory.classes = [{ name: CLASS, courseId: COURSE, period: 'Manhã' }];
    db.memory.students = [
        {
            ...ANA,
            nomeSocial: 'Aninha',
            status: 'Ativo',
            password: db.hashPassword('Senha-forte-123'),
            classes: [{ name: CLASS, courseId: COURSE }],
            unidade: 'Unidade Centro',
            createdAt: '2025-02-01T12:00:00.000Z',
        },
        { name: 'Bruno Alves', email: 'bruno@vida.local', status: 'Ativo', password: db.hashPassword('Senha-forte-123'), classes: [{ name: CLASS, courseId: COURSE }] },
    ];
    db.memory.submissions = [
        { id: 'sub-ana', student: { name: ANA.name, email: ANA.email, studentClass: CLASS, courseId: COURSE, phone: ANA.phone, matricula: ANA.matricula }, studentName: ANA.name, studentMatricula: ANA.matricula, examKey: 'Prova_1', score: 80, timestamp: '2026-03-01T12:00:00.000Z' },
        { id: 'sub-bruno', student: { name: 'Bruno Alves', email: 'bruno@vida.local', studentClass: CLASS, courseId: COURSE }, examKey: 'Prova_1', score: 60, timestamp: '2026-03-01T12:00:00.000Z' },
    ];
    db.memory.attendance = [
        { id: 'att-ana-1', studentEmail: ANA.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-02', status: 'presente', ip: '10.0.0.5', userAgent: 'Navegador da Ana', observacao: `Ana Souza Lima chegou com o pai, tel ${ANA.phone}`, origin: 'login' },
        { id: 'att-ana-2', studentEmail: ANA.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-03', status: 'falta', justificativa: { tipo: 'atestado', texto: `Atestado da ${ANA.name}`, arquivo: 'alunos/x/atestado.pdf', abonado: true } },
        { id: 'att-bruno', studentEmail: 'bruno@vida.local', studentClass: CLASS, courseId: COURSE, date: '2026-03-02', status: 'presente' },
    ];
    db.memory.certificates = [
        { id: 'cert-ana', studentEmail: ANA.email, courseId: COURSE, issuedAt: '2026-04-01T12:00:00.000Z', code: 'CERT-1' },
    ];
    db.memory.progress = { [ANA.email]: { Apostila_1: { percent: 50 } } };
    db.memory.notes = { [ANA.email]: { Apostila_1: `Anotação da ${ANA.name}` } };
    db.memory.annotations = {};
    db.memory.pedagogicalObservations = [{ id: 'obs-1', studentEmail: ANA.email, text: `A ${ANA.name} precisa de apoio` }];
    db.memory.loginLogs = [{ email: ANA.email, role: 'student', status: 'success', ip: '10.0.0.5', timestamp: Date.now() - 1000 }];
    db.memory.moduleAccess = [{ studentEmail: ANA.email, moduleId: 'm1', at: Date.now() - 1000 }];
    db.memory.proctoringLogs = [];
    db.memory.forum = [];
    db.memory.broadcastMessages = [];
    db.memory.announcements = [];
    db.memory.studentExamState = {};
    db.memory.examApplications = [];
    db.memory.sessions = {};
    db.memory.auditLogs = [];
}

const admin = (req) => req.set('x-admin-session', adminToken);
const professor = (req) => req.set('x-admin-session', professorToken);
const findStudent = (email) => db.memory.students.find(item => item.email === email);
const desligar = (body) => admin(request(app).post('/api/admin/student/bulk-status')).send(body);
const anonymize = (body) => admin(request(app).post('/api/admin/students/anonymize')).send(body);
const purge = (body) => admin(request(app).post('/api/admin/students/purge')).send(body);
const closedList = () => admin(request(app).get('/api/admin/students/closed'));

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-ENCERRADOS-001] delete-student responde 410 e não apaga nada', async () => {
    const before = JSON.stringify(db.memory.students);
    const res = await admin(request(app).post('/api/admin/delete-student')).send({ email: ANA.email });
    assert.equal(res.status, 410);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'student_delete_replaced');
    assert.match(res.body.error, /Cadastros encerrados/);
    assert.equal(JSON.stringify(db.memory.students), before);
    assert.equal(db.memory.submissions.length, 2);
    assert.equal(db.memory.attendance.length, 3);
});

test('[UC-ENCERRADOS-001] desligar grava quando, quem e o motivo; o aluno não entra e aparece em Cadastros encerrados', async () => {
    const t0 = Date.now();
    const res = await desligar({ emails: [ANA.email], status: 'Transferido', reason: '  Mudou de cidade  ' });
    assert.equal(res.status, 200, res.body.error);
    assert.equal(res.body.updated, 1);
    const ana = findStudent(ANA.email);
    assert.equal(ana.status, 'Transferido');
    assert.ok(ana.statusChangedAt >= t0 && ana.statusChangedAt <= Date.now());
    assert.equal(ana.statusChangedBy, 'admin@vida.local');
    assert.equal(ana.statusReason, 'Mudou de cidade');
    const entry = db.memory.auditLogs.find(item => item.studentEmail === ANA.email && item.field === 'Status');
    assert.ok(entry, 'mudança de situação na auditoria');
    assert.equal(entry.newValue, 'Transferido');
    assert.equal(entry.reason, 'Mudou de cidade');

    // Notas, presença e certificados ficam.
    assert.equal(db.memory.submissions.length, 2);
    assert.equal(db.memory.attendance.length, 3);
    assert.equal(db.memory.certificates.length, 1);

    const login = await request(app).post('/api/student/login').send({ email: ANA.email, password: 'Senha-forte-123' });
    assert.equal(login.status, 403);

    const list = await closedList();
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 1);
    const row = list.body.items[0];
    assert.equal(row.email, ANA.email);
    assert.equal(row.status, 'Transferido');
    assert.equal(row.since, ana.statusChangedAt);
    assert.equal(row.by, 'admin@vida.local');
    assert.equal(row.reason, 'Mudou de cidade');
    assert.equal(row.anonymized, false);
    assert.deepEqual(row.counts, { submissions: 1, attendance: 2, certificates: 1, classGroups: 0, conversations: 0, assignmentSubmissions: 0, guardianContacts: 0, historicoMatriculas: 1 } /* C10, C12, C13 e B19: Trabalhos entregues, Grupos de alunos, Conversas com professores e Contatos com responsáveis sempre contados; B10: o desligamento levou a matrícula para o histórico */);
    assert.deepEqual(row.classes, [{ name: CLASS, courseId: COURSE }]);
    assert.ok('lastBackupAt' in list.body);
});

test('[UC-ENCERRADOS-001] situação Anonimizado e motivo inválido são recusados no bulk-status e na edição', async () => {
    const bulk = await desligar({ emails: [ANA.email], status: 'Anonimizado' });
    assert.equal(bulk.status, 400);
    assert.equal(bulk.body.field, 'status');
    const unknown = await desligar({ emails: [ANA.email], status: 'Sumido' });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.field, 'status');
    const long = await desligar({ emails: [ANA.email], status: 'Inativo', reason: 'x'.repeat(501) });
    assert.equal(long.status, 400);
    assert.equal(long.body.field, 'reason');
    const notText = await desligar({ emails: [ANA.email], status: 'Inativo', reason: 42 });
    assert.equal(notText.status, 400);
    assert.equal(notText.body.field, 'reason');
    const update = await admin(request(app).post('/api/admin/student/update'))
        .send({ originalEmail: ANA.email, email: ANA.email, name: ANA.name, classes: [{ name: CLASS, courseId: COURSE }], status: 'Anonimizado' });
    assert.equal(update.status, 400);
    assert.equal(update.body.field, 'status');
    assert.equal(findStudent(ANA.email).status, 'Ativo');
});

test('[UC-ENCERRADOS-002] professor não lista, não anonimiza nem apaga', async () => {
    await desligar({ emails: [ANA.email], status: 'Inativo', reason: 'Saiu' }).expect(200);
    const list = await professor(request(app).get('/api/admin/students/closed'));
    assert.equal(list.status, 403);
    const anon = await professor(request(app).post('/api/admin/students/anonymize')).send({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(anon.status, 403);
    const del = await professor(request(app).post('/api/admin/students/purge')).send({ email: ANA.email, confirm: 'APAGAR', reason: 'Pedido da família' });
    assert.equal(del.status, 403);
    assert.equal(findStudent(ANA.email).status, 'Inativo');
});

test('[UC-ENCERRADOS-002] anonimizar pede cadastro encerrado, a palavra e o motivo', async () => {
    const active = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(active.status, 409);
    assert.equal(active.body.code, 'student_not_closed');
    const activePurge = await purge({ email: ANA.email, confirm: 'APAGAR', reason: 'Pedido da família' });
    assert.equal(activePurge.status, 409);
    assert.equal(activePurge.body.code, 'student_not_closed');

    await desligar({ emails: [ANA.email], status: 'Inativo' }).expect(200);
    const noWord = await anonymize({ email: ANA.email, confirm: 'APAGAR', reason: 'Pedido da família' });
    assert.equal(noWord.status, 400);
    assert.equal(noWord.body.code, 'confirm_required');
    assert.equal(noWord.body.field, 'confirm');
    const noReason = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: ' ' });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.code, 'reason_required');
    assert.equal(noReason.body.field, 'reason');
    const noEmail = await anonymize({ email: 123, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(noEmail.status, 400);
    assert.equal(noEmail.body.field, 'email');
    const missing = await anonymize({ email: 'ninguem@vida.local', confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(missing.status, 404);
    assert.equal(findStudent(ANA.email).status, 'Inativo');
    assert.equal(findStudent(ANA.email).name, ANA.name);
});

test('[UC-ENCERRADOS-002] anonimizar tira os dados pessoais de tudo e guarda notas, presença e certificados sob o pseudônimo', async () => {
    // Teclas da prova da Ana e do Bruno, na tabela própria.
    await db.keystrokes.append([
        { studentEmail: ANA.email, examKey: 'Prova_1', applicationId: 'app-1', seq: 1, key: 'a', timestamp: Date.now() },
        { studentEmail: ANA.email, examKey: 'Prova_1', applicationId: 'app-1', seq: 2, key: 'b', timestamp: Date.now() },
        { studentEmail: 'bruno@vida.local', examKey: 'Prova_1', applicationId: 'app-1', seq: 1, key: 'c', timestamp: Date.now() },
    ]);
    assert.equal((await db.keystrokes.findByEmails([ANA.email])).length, 2);

    await desligar({ emails: [ANA.email], status: 'Evadido', reason: `Ana Souza Lima (${ANA.matricula}) parou de vir` }).expect(200);
    const closedAt = findStudent(ANA.email).statusChangedAt;
    const cyclesBefore = db.storageStatus().savesSinceBoot;
    const res = await anonymize({ email: ANA.email, confirm: 'anonimizar', reason: `Pedido da Ana Souza Lima, ${ANA.email}` });
    assert.equal(res.status, 200, res.body.error);
    assert.match(res.body.email, /^anonimizado-[0-9a-f]{12}@anonimizado\.invalid$/);
    assert.match(res.body.name, /^Aluno anonimizado [0-9A-F]{6}$/);
    assert.deepEqual(res.body.kept, { submissions: 1, attendance: 2, certificates: 1, classGroups: 0, conversations: 0, assignmentSubmissions: 0, guardianContacts: 0, historicoMatriculas: 1 } /* C10, C12, C13 e B19: Trabalhos entregues, Grupos de alunos, Conversas com professores e Contatos com responsáveis sempre contados; B10: o desligamento levou a matrícula para o histórico */);
    assert.ok(res.body.anonymizedAt > 0);
    // Memória e teclas numa transação só (um ciclo de gravação).
    assert.equal(db.storageStatus().savesSinceBoot - cyclesBefore, 1);

    const pseudo = res.body.email;
    const record = findStudent(pseudo);
    assert.ok(record, 'cadastro fica no lugar, com o pseudônimo');
    assert.equal(record.status, 'Anonimizado');
    assert.equal(record.anonymizedAt, res.body.anonymizedAt, 'anonymizedAt gravado (o H4a lê)');
    assert.equal(record.anonymizedBy, 'admin@vida.local');
    assert.equal(record.statusChangedAt, closedAt, 'continua contando do desligamento');
    assert.equal(record.password, '');
    assert.equal(record.matricula, '');
    assert.deepEqual(record.classes, [{ name: CLASS, courseId: COURSE }]);

    // Nenhum dado pessoal da Ana sobra na memória.
    const dump = JSON.stringify(db.memory);
    [ANA.email, ANA.name, 'Ana Souza', ANA.matricula, ANA.phone, ANA.guardianPhone, 'Aninha', 'Unidade Centro', '10.0.0.5', 'Navegador da Ana']
        .forEach(value => assert.ok(!dump.includes(value), `sobrou "${value}" na memória`));

    // Ficam com o pseudônimo: nota, presença (sem texto, arquivo, IP), certificado.
    const sub = db.memory.submissions.find(item => item.id === 'sub-ana');
    assert.equal(sub.student.email, pseudo);
    assert.equal(sub.score, 80);
    assert.equal(sub.student.phone, undefined);
    const att = db.memory.attendance.filter(item => item.studentEmail === pseudo);
    assert.equal(att.length, 2);
    const justified = att.find(item => item.id === 'att-ana-2');
    assert.deepEqual(justified.justificativa, { tipo: 'atestado', abonado: true });
    assert.equal(att.find(item => item.id === 'att-ana-1').ip, undefined);
    assert.equal(db.memory.certificates[0].studentEmail, pseudo);
    // Bruno não muda.
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-bruno').student.email, 'bruno@vida.local');
    assert.equal(db.memory.attendance.find(item => item.id === 'att-bruno').studentEmail, 'bruno@vida.local');

    // Saem progresso, anotações, observações, logs.
    assert.equal(db.memory.progress[ANA.email], undefined);
    assert.equal(db.memory.pedagogicalObservations.length, 0);
    assert.equal(db.memory.loginLogs.filter(item => item.email === ANA.email).length, 0);

    // Teclas: as da Ana saíram, as do Bruno ficam.
    assert.deepEqual(await db.keystrokes.findByEmails([ANA.email]), []);
    assert.equal((await db.keystrokes.findByEmails(['bruno@vida.local'])).length, 1);

    // Auditoria: entrada student_anonymized só com o pseudônimo; o motivo sem o nome nem o e-mail.
    const entry = db.memory.auditLogs.find(item => item.action === 'student_anonymized');
    assert.ok(entry);
    assert.equal(entry.studentEmail, pseudo);
    assert.ok(!entry.reason.includes('Ana'));
    assert.ok(entry.reason.includes(res.body.name));
    // A trilha do desligamento continua, com o pseudônimo.
    assert.ok(db.memory.auditLogs.some(item => item.field === 'Status' && item.studentEmail === pseudo));

    // Cadastros encerrados mostra o anonimizado.
    const list = await closedList().expect(200);
    const row = list.body.items.find(item => item.email === pseudo);
    assert.equal(row.anonymized, true);
    assert.equal(row.status, 'Anonimizado');
    assert.equal(row.anonymizedAt, res.body.anonymizedAt);
    assert.equal(row.matricula, '');
    assert.deepEqual(row.counts, { submissions: 1, attendance: 2, certificates: 1, classGroups: 0, conversations: 0, assignmentSubmissions: 0, guardianContacts: 0, historicoMatriculas: 1 } /* C10, C12, C13 e B19: Trabalhos entregues, Grupos de alunos, Conversas com professores e Contatos com responsáveis sempre contados; B10: o desligamento levou a matrícula para o histórico */);

    // O e-mail antigo fica livre para um cadastro novo.
    const again = await admin(request(app).post('/api/admin/student/create'))
        .send({ name: 'Ana Nova', email: ANA.email, classes: [{ name: CLASS, courseId: COURSE }], studentPassword: '' });
    assert.equal(again.status, 200, again.body.error);
});

test('[UC-ENCERRADOS-002] cadastro anonimizado não é editado, reativado, nem anonimizado de novo; pode ser apagado de vez', async () => {
    await desligar({ emails: [ANA.email], status: 'Inativo' }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' }).expect(200);
    const pseudo = res.body.email;

    const update = await admin(request(app).post('/api/admin/student/update'))
        .send({ originalEmail: pseudo, email: pseudo, name: 'Ana de volta', classes: [{ name: CLASS, courseId: COURSE }], status: 'Ativo' });
    assert.equal(update.status, 409);
    assert.equal(update.body.code, 'student_anonymized');
    const reactivate = await desligar({ emails: [pseudo], status: 'Ativo', reason: 'Voltou' });
    assert.equal(reactivate.status, 200);
    assert.equal(reactivate.body.updated, 0);
    assert.equal(reactivate.body.skipped[0].reason, 'Cadastro anonimizado.');
    const reset = await admin(request(app).post('/api/admin/reset-password')).send({ email: pseudo });
    assert.equal(reset.status, 409);
    assert.equal(reset.body.code, 'student_anonymized');
    const twice = await anonymize({ email: pseudo, confirm: 'ANONIMIZAR', reason: 'De novo' });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, 'already_anonymized');
    assert.equal(findStudent(pseudo).status, 'Anonimizado');

    // Chamada de data nova: o anonimizado não aparece.
    const roster = await admin(request(app).get('/api/admin/attendance/roster')).query({ studentClass: CLASS, courseId: COURSE, date: '2099-01-05' }).expect(200);
    const emails = (roster.body.roster || roster.body.students || []).map(item => item.email);
    assert.ok(!emails.includes(pseudo));

    const gone = await purge({ email: pseudo, confirm: 'APAGAR', reason: 'Fim do prazo legal' });
    assert.equal(gone.status, 200, gone.body.error);
    // B16 (P4-S11, D12): o certificado fica sem dado pessoal e é contado em 'kept'.
    assert.deepEqual(gone.body.removed, { submissions: 1, attendance: 2, classGroups: 0, conversations: 0, assignmentSubmissions: 0, guardianContacts: 0, historicoMatriculas: 1 } /* C10, C12, C13 e B19: Trabalhos entregues, Grupos de alunos, Conversas com professores e Contatos com responsáveis sempre contados; B10: o desligamento levou a matrícula para o histórico */);
    assert.deepEqual(gone.body.kept, { certificates: 1 });
    assert.equal(db.memory.certificates.length, 1);
    assert.equal(db.memory.certificates[0].studentEmail, '');
    assert.equal(db.memory.certificates[0].code, 'CERT-1');
    assert.equal(findStudent(pseudo), undefined);
    assert.equal(db.memory.submissions.filter(item => item.student.email === pseudo).length, 0);
    const entry = db.memory.auditLogs.find(item => item.action === 'student_purged');
    assert.ok(entry);
    assert.equal(entry.details.wasAnonymized, true);
    assert.ok(!JSON.stringify(entry).includes(pseudo));
});

// Pasta de documentos do aluno (alunos/<matrícula> - <nome>), como o upload de atestado grava.
function plantStudentFolder(student, file = 'atestado-medico.pdf') {
    const dir = path.join(fileStore.ALUNOS_DIR, fileStore.studentFolderName(student), 'atestados');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `2026-03-03_${file}`), `PDF do atestado de ${student.name}`);
    return `alunos/${fileStore.studentFolderName(student)}/atestados/2026-03-03_${file}`;
}
function clearFiles() {
    fs.rmSync(fileStore.ALUNOS_DIR, { recursive: true, force: true });
    fs.rmSync(fileStore.LIXEIRA_DIR, { recursive: true, force: true });
}
function trashDiskText() {
    const index = fs.existsSync(path.join(fileStore.LIXEIRA_DIR, '_index.json')) ? fs.readFileSync(path.join(fileStore.LIXEIRA_DIR, '_index.json'), 'utf8') : '';
    const names = fs.existsSync(fileStore.LIXEIRA_DIR) ? fs.readdirSync(fileStore.LIXEIRA_DIR).join('\n') : '';
    return `${index}\n${names}`;
}

test('[UC-ENCERRADOS-002] anonimizar manda a pasta de documentos para a lixeira só com o pseudônimo', async () => {
    clearFiles();
    const rel = plantStudentFolder(findStudent(ANA.email));
    assert.match(rel, /MAT-77881 - Aninha/);
    db.memory.attendance.find(item => item.id === 'att-ana-2').justificativa.arquivo = rel;
    await desligar({ emails: [ANA.email], status: 'Transferido' }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' }).expect(200);

    // A pasta com a matrícula e o nome saiu de alunos/.
    assert.ok(!fs.existsSync(path.join(fileStore.ALUNOS_DIR, 'MAT-77881 - Aninha')));
    // A lixeira (tela, manifesto e nomes em disco) só tem o pseudônimo.
    const trash = await admin(request(app).get('/api/admin/trash')).expect(200);
    assert.equal(trash.body.length, 1);
    assert.equal(trash.body[0].name, res.body.name);
    assert.equal(trash.body[0].originalRel, `alunos/${res.body.name}`);
    const visible = `${JSON.stringify(trash.body)}\n${trashDiskText()}`;
    [ANA.matricula, 'Aninha', ANA.name, 'Ana Souza', ANA.email].forEach(value => assert.ok(!visible.includes(value), `sobrou "${value}" na lixeira`));

    // Restaurar devolve a pasta com o pseudônimo, sem ligação com a Ana.
    const restored = await admin(request(app).post('/api/admin/trash/restore')).send({ id: trash.body[0].id }).expect(200);
    assert.equal(restored.body.restoredTo, `alunos/${res.body.name}`);
    // Decisões §12 (sobra do H7c): o arquivo ganhou nome neutro (o nome original citava a
    // pessoa), na mesma subpasta e com a mesma extensão.
    assert.deepEqual(fs.readdirSync(path.join(fileStore.ALUNOS_DIR, res.body.name, 'atestados')), ['arquivo-1.pdf']);
    assert.ok(!fs.existsSync(path.join(fileStore.ALUNOS_DIR, 'MAT-77881 - Aninha')));
    clearFiles();
});

test('[UC-ENCERRADOS-002] anonimizar homônimo sem matrícula leva só os arquivos dele, com o pseudônimo', async () => {
    clearFiles();
    const ana = findStudent(ANA.email);
    delete ana.matricula;
    delete ana.nomeSocial;
    // Outra Ana, sem matrícula: as duas usam a pasta alunos/Ana Souza Lima.
    db.memory.students.push({ name: ANA.name, email: 'outra.ana@vida.local', status: 'Ativo', classes: [{ name: CLASS, courseId: COURSE }] });
    const mine = plantStudentFolder(ana, 'da-ana.pdf');
    const other = plantStudentFolder(ana, 'da-outra.pdf');
    db.memory.attendance.find(item => item.id === 'att-ana-2').justificativa.arquivo = mine;
    await desligar({ emails: [ANA.email], status: 'Inativo' }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' }).expect(200);

    assert.ok(fs.existsSync(fileStore.absFromData(other)), 'o arquivo da outra Ana fica');
    assert.ok(!fs.existsSync(fileStore.absFromData(mine)));
    const trash = await admin(request(app).get('/api/admin/trash')).expect(200);
    assert.equal(trash.body.length, 1);
    assert.equal(trash.body[0].name, res.body.name);
    assert.equal(trash.body[0].isDir, true);
    const visible = `${JSON.stringify(trash.body)}\n${trashDiskText()}`;
    assert.ok(!visible.includes(ANA.name), 'sem o nome na lixeira');
    // Decisões §12 (sobra do H7c): o arquivo ganha nome neutro, na mesma subpasta.
    assert.deepEqual(fs.readdirSync(path.join(fileStore.LIXEIRA_DIR, trash.body[0].id, 'atestados')), ['arquivo-1.pdf']);
    clearFiles();
});

test('[UC-ENCERRADOS-002] apagar de vez manda a pasta de documentos para a lixeira, como a tela avisa', async () => {
    clearFiles();
    plantStudentFolder(findStudent(ANA.email));
    await desligar({ emails: [ANA.email], status: 'Concluído' }).expect(200);
    await purge({ email: ANA.email, confirm: 'APAGAR', reason: 'Matrícula feita por engano' }).expect(200);
    const trash = await admin(request(app).get('/api/admin/trash')).expect(200);
    assert.equal(trash.body.length, 1);
    assert.equal(trash.body[0].originalRel, 'alunos/MAT-77881 - Aninha');
    clearFiles();
});

test('[UC-ENCERRADOS-002] apagar de vez remove o cadastro e deixa a auditoria sem dado pessoal', async () => {
    await desligar({ emails: [ANA.email], status: 'Concluído', reason: 'Formou' }).expect(200);
    const res = await purge({ email: ANA.email, confirm: 'APAGAR', reason: `Matrícula da ${ANA.name} feita por engano` });
    assert.equal(res.status, 200, res.body.error);
    // B16 (P4-S11, D12): o certificado não sai; fica sem e-mail, marcado como cadastro
    // apagado, e a contagem dele vai para 'kept' (resposta e auditoria).
    assert.deepEqual(res.body.removed, { submissions: 1, attendance: 2, classGroups: 0, conversations: 0, assignmentSubmissions: 0, guardianContacts: 0, historicoMatriculas: 1 } /* C10, C12, C13 e B19: Trabalhos entregues, Grupos de alunos, Conversas com professores e Contatos com responsáveis sempre contados; B10: o desligamento levou a matrícula para o histórico */);
    assert.deepEqual(res.body.kept, { certificates: 1 });
    assert.match(res.body.message, /certificados emitidos ficam guardados sem o nome/);
    assert.equal(findStudent(ANA.email), undefined);
    assert.equal(db.memory.attendance.length, 1);
    assert.equal(db.memory.certificates.length, 1);
    assert.equal(db.memory.certificates[0].code, 'CERT-1');
    assert.equal(db.memory.certificates[0].studentEmail, '');
    assert.equal(db.memory.certificates[0].cadastroApagado, true);
    const dump = JSON.stringify(db.memory);
    [ANA.email, ANA.name, ANA.matricula, ANA.phone].forEach(value => assert.ok(!dump.includes(value), `sobrou "${value}"`));
    const entry = db.memory.auditLogs.find(item => item.action === 'student_purged');
    assert.ok(entry);
    // Decisões §12 (sobra do H7c): "da <nome>" vira "de aluno" (antes "da aluno").
    assert.equal(entry.reason, 'Matrícula de aluno feita por engano');
    assert.ok(!entry.studentEmail);
    assert.deepEqual(entry.details.kept, { certificates: 1 });
    assert.equal('certificates' in entry.details.removed, false);
});

test('[UC-ENCERRADOS-003] aluno desligado antes da atualização: data pela auditoria na chamada e em Cadastros encerrados', async () => {
    // Banco antigo: status Inativo sem statusChangedAt, com a alteração de Status na auditoria.
    const changedAt = Date.parse('2026-03-10T15:00:00.000Z');
    Object.assign(findStudent(ANA.email), { status: 'Inativo' });
    db.memory.auditLogs = [
        { id: 'old-1', timestamp: changedAt, actor: 'admin@vida.local', studentEmail: ANA.email, field: 'Status', oldValue: 'Ativo', newValue: 'Inativo' },
    ];
    db.memory.students.push({ name: 'Caio Sem Data', email: 'caio@vida.local', status: 'Evadido', classes: [{ name: CLASS, courseId: COURSE }] });

    const list = await closedList().expect(200);
    const ana = list.body.items.find(item => item.email === ANA.email);
    assert.equal(ana.since, changedAt);
    const caio = list.body.items.find(item => item.email === 'caio@vida.local');
    assert.equal(caio.since, null, 'sem data registrada');
    // Ordem: o mais antigo primeiro; sem data no fim.
    assert.deepEqual(list.body.items.map(item => item.email), [ANA.email, 'caio@vida.local']);

    const rosterEmails = async (date) => {
        const roster = await admin(request(app).get('/api/admin/attendance/roster')).query({ studentClass: CLASS, courseId: COURSE, date }).expect(200);
        return (roster.body.roster || roster.body.students || []).map(item => item.email);
    };
    // Antes do desligamento (pela auditoria): a Ana entra na chamada atrasada.
    assert.ok((await rosterEmails('2026-03-09')).includes(ANA.email));
    // Depois: não entra.
    assert.ok(!(await rosterEmails('2026-03-11')).includes(ANA.email));
    // Sem data nenhuma: só com registro na data.
    assert.ok(!(await rosterEmails('2026-03-09')).includes('caio@vida.local'));
});

test('[UC-ENCERRADOS-003] anonimizar aluno desligado sem data conhecida não o põe na chamada de datas antigas', async () => {
    // Banco antigo: Inativo sem statusChangedAt e sem a mudança na auditoria.
    Object.assign(findStudent(ANA.email), { status: 'Inativo' });
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' }).expect(200);
    const record = findStudent(res.body.email);
    assert.equal(record.statusChangedAt, null, 'sem data inventada');
    assert.ok(record.anonymizedAt > 0);
    const list = await closedList().expect(200);
    assert.equal(list.body.items.find(item => item.email === res.body.email).since, null);
    assert.ok(list.body.lastBackupAt === null || Number.isInteger(list.body.lastBackupAt));
    const roster = await admin(request(app).get('/api/admin/attendance/roster')).query({ studentClass: CLASS, courseId: COURSE, date: '2026-01-05' }).expect(200);
    const emails = (roster.body.roster || roster.body.students || []).map(item => item.email);
    assert.ok(!emails.includes(res.body.email));
});

test('[UC-ENCERRADOS-003] reativar volta a Ativo com o motivo e tira de Cadastros encerrados', async () => {
    await desligar({ emails: [ANA.email], status: 'Inativo', reason: 'Trancou' }).expect(200);
    const back = await desligar({ emails: [ANA.email], status: 'Ativo', reason: 'Voltou a estudar' });
    assert.equal(back.status, 200);
    assert.equal(back.body.updated, 1);
    const ana = findStudent(ANA.email);
    assert.equal(ana.status, 'Ativo');
    assert.equal(ana.statusReason, 'Voltou a estudar');
    const list = await closedList().expect(200);
    assert.equal(list.body.total, 0);
    const login = await request(app).post('/api/student/login').send({ email: ANA.email, password: 'Senha-forte-123' });
    assert.notEqual(login.status, 403);
});

test('scrubReason tira e-mail, nome e matrícula sem pegar pedaço de palavra', () => {
    const out = scrubReason('Ana Souza (MAT-1) e ana@x.local; Anabela fica', {
        emails: ['ana@x.local'], names: ['Ana Souza', 'Ana'], matriculas: ['MAT-1'], replacement: 'aluno',
    });
    // Decisões §12 (sobra do H7c): sem o "()" que a matrícula deixava.
    assert.equal(out, 'aluno e aluno; Anabela fica');
});

// Rodada 2 do C13: sem nenhum termo, o texto volta como veio (antes a arrumação juntava
// espaços, tirava "( )" e a indentação de qualquer texto).
test('scrubReason sem nome, e-mail nem matrícula no texto devolve o texto sem mudar a forma', () => {
    const text = 'Lista:\n    1.  primeiro  item\n    2.  segundo ( ) ok ! ';
    assert.equal(scrubReason(text, { emails: ['ana@x.local'], names: ['Ana Souza'], matriculas: ['MAT-1'] }), text);
    // A arrumação vale só em volta da troca (J2, pendência do C13): o parêntese que a troca
    // esvaziou sai; o "( )" que o texto já tinha e os espaços duplos longe da troca ficam.
    assert.equal(scrubReason('Falei com Ana Souza (MAT-1)', { names: ['Ana Souza'], matriculas: ['MAT-1'] }), 'Falei com aluno');
    assert.equal(scrubReason('Falei com Ana Souza  ( )  ok', { names: ['Ana Souza'] }), 'Falei com aluno ( )  ok');
});

test('scrubReason tira o nome e a matrícula colados a pontuação ("-Bruno", "@Ana", "...Ana", "Nota_Ana_final", "mat.MAT-a1") e arruma só em volta (J2, pendência do C13)', () => {
    const opts = { emails: ['ana@x.local'], names: ['Ana Conceição Souza-Lima', 'Ana', 'Conceição', 'Souza-Lima', 'Souza', 'Lima', 'Bruno'], matriculas: ['MAT-a1'], replacement: 'aluno', foldAccents: true };
    const tabela = [
        ['Presentes:\n-Ana Conceição\n-Bruno', 'Presentes:\n-aluno aluno\n-aluno'],
        ['Bom dia...Ana, tudo bem?', 'Bom dia...aluno, tudo bem?'],
        ['Falei com @Ana hoje.', 'Falei com @aluno hoje.'],
        ['Nota_Ana_final', 'Nota_aluno_final'],
        ['Matrícula MAT-a1 e mat.MAT-a1', 'Matrícula e mat.'],
        ['Conceic\u0327a\u0303o decomposto.', 'aluno decomposto.'],
        ['Oi Ana!\n    1.  item  com  espaço', 'Oi aluno!\n    1.  item  com  espaço'],
        ['Falei da Ana hoje', 'Falei de aluno hoje'],
        ['ana@x.local e ANA@X.LOCAL', 'aluno e aluno'],
        // O e-mail só casa inteiro; outro nome com as mesmas letras dentro fica.
        ['Joana e Mariana vieram', 'Joana e Mariana vieram'],
    ];
    for (const [entrada, saida] of tabela) assert.equal(scrubReason(entrada, opts), saida, JSON.stringify(entrada));
});

// Decisões §12 (sobras do H7c). Antes: a anonimização apagava o antes/depois de toda
// alteração de cadastro (até Status e Turmas, que não identificam a pessoa); o motivo
// ficava "pediu para sair ()" e "da Aluno anonimizado"; e os arquivos na pasta mandada à
// lixeira mantinham o nome original (atestado-natalia.pdf).
test('[UC-ENCERRADOS-002] anonimizar mantém o antes/depois de Status, Turmas e matrícula em curso e apaga o dos dados pessoais', async () => {
    const { recordStudentAudit } = require('../../backend/utils/students.js');
    recordStudentAudit(db.memory, {
        actor: 'admin@vida.local',
        studentEmail: ANA.email,
        action: 'update',
        changes: [
            { field: 'Nome completo', oldValue: 'Ana Souza', newValue: ANA.name },
            { field: 'Telefone', oldValue: '(11) 90000-0000', newValue: ANA.phone },
            { field: 'Data de nascimento', oldValue: '', newValue: '2009-05-10' },
            { field: 'Matrícula', oldValue: '', newValue: ANA.matricula },
            { field: 'Turmas', oldValue: '', newValue: CLASS },
            { field: 'Unidade/instituição', oldValue: '', newValue: 'Unidade Norte' },
        ],
    });
    recordStudentAudit(db.memory, {
        actor: 'admin@vida.local', studentEmail: ANA.email, action: 'enrollment_approved',
        changes: [{ field: 'Matrícula', oldValue: 'Pendente', newValue: `${COURSE} · ${CLASS}` }],
    });
    await desligar({ emails: [ANA.email], status: 'Evadido', reason: `${ANA.name} pediu para sair (${ANA.matricula})` }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: `Pedido da ${ANA.name} (${ANA.matricula}) por e-mail` });
    assert.equal(res.status, 200, res.body.error);
    const pseudo = res.body.email;
    const byField = field => db.memory.auditLogs.filter(item => item.studentEmail === pseudo && item.field === field);

    const [status] = byField('Status');
    assert.deepEqual([status.oldValue, status.newValue], ['Ativo', 'Evadido'], 'a situação fica');
    assert.deepEqual([byField('Turmas')[0].oldValue, byField('Turmas')[0].newValue], ['', CLASS]);
    assert.equal(byField('Unidade/instituição')[0].newValue, 'Unidade Norte');
    const enrollment = byField('Matrícula').find(item => item.action === 'enrollment_approved');
    assert.deepEqual([enrollment.oldValue, enrollment.newValue], ['Pendente', `${COURSE} · ${CLASS}`], 'a matrícula em curso e turma fica');
    const number = byField('Matrícula').find(item => item.action === 'update');
    assert.deepEqual([number.oldValue, number.newValue], ['', ''], 'o número de matrícula sai');
    ['Nome completo', 'Telefone', 'Data de nascimento'].forEach(field => {
        const [entry] = byField(field);
        assert.deepEqual([entry.oldValue, entry.newValue], ['', ''], `${field} sai`);
    });

    // Motivos sem parênteses vazios e sem "da <pseudônimo>".
    assert.equal(status.reason, `${res.body.name} pediu para sair`);
    const anonymized = db.memory.auditLogs.find(item => item.action === 'student_anonymized');
    assert.equal(anonymized.reason, `Pedido de ${res.body.name} por e-mail`);
    const dump = JSON.stringify(db.memory.auditLogs);
    [ANA.name, ANA.matricula, ANA.phone, '2009-05-10', '()'].forEach(value => assert.ok(!dump.includes(value), `sobrou "${value}" na auditoria`));
});

test('[UC-ENCERRADOS-002] anonimizar dá nome neutro aos arquivos da pasta mandada à lixeira, com a extensão e a subpasta', async () => {
    clearFiles();
    const ana = findStudent(ANA.email);
    const folder = path.join(fileStore.ALUNOS_DIR, fileStore.studentFolderName(ana));
    fs.mkdirSync(path.join(folder, 'atestados'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'atestados', '2026-03-03_atestado-ana-souza.pdf'), 'pdf');
    fs.writeFileSync(path.join(folder, 'atestados', 'foto da Ana.JPG'), 'jpg');
    fs.writeFileSync(path.join(folder, 'ficha-ana.docx'), 'docx');
    fs.writeFileSync(path.join(folder, 'LEIA'), 'sem extensão');
    await desligar({ emails: [ANA.email], status: 'Inativo' }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'ANONIMIZAR', reason: 'Pedido da família' }).expect(200);

    const trash = await admin(request(app).get('/api/admin/trash')).expect(200);
    assert.equal(trash.body.length, 1);
    assert.equal(trash.body[0].name, res.body.name);
    const root = path.join(fileStore.LIXEIRA_DIR, trash.body[0].id);
    assert.deepEqual(fs.readdirSync(root).sort(), ['arquivo-1.docx', 'arquivo-2', 'atestados']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'atestados')).sort(), ['arquivo-1.pdf', 'arquivo-2.jpg']);
    assert.equal(fs.readFileSync(path.join(root, 'atestados', 'arquivo-1.pdf'), 'utf8'), 'pdf', 'o conteúdo é o mesmo');
    const visible = `${JSON.stringify(trash.body)}\n${trashDiskText()}\n${fs.readdirSync(root, { recursive: true }).join('\n')}`;
    ['ana', 'Ana', 'atestado-', 'foto', 'ficha', 'LEIA'].forEach(value => assert.ok(!visible.includes(value), `sobrou "${value}" nos nomes`));
    clearFiles();
});

// A9, ajuste 2 (P3-S4a): o texto livre do professor que a entrega guarda (motivo da
// anulação por cola e do desfazer, comentários e motivos da correção, motivo da mudança
// de nota) pode citar o aluno. Anonimizar tira o nome, o e-mail e a matrícula dele e
// deixa o resto; pontos, decisão e nota ficam.
test('[UC-ENCERRADOS-002] anonimizar tira o nome do aluno do motivo da anulação e dos comentários da correção', async () => {
    const sub = db.memory.submissions.find(item => item.id === 'sub-ana');
    sub.integrity = {
        decisao: 'zero', motivo: `A ${ANA.name} colou pelo celular`, por: 'prof@vida.local', em: 1,
        anteriores: [{ decisao: 'desconsiderar', motivo: `Aninha trocou de prova (${ANA.matricula})`, por: 'prof@vida.local', em: 0, desfeitaEm: 1, desfeitaPor: 'prof@vida.local', motivoDesfeita: `Engano: não era a ${ANA.name}` }],
    };
    sub.correcao = {
        situacao: 'concluida', versao: 3, comentarioGeral: `Boa prova, ${ANA.name}!`, concluidaPor: 'prof@vida.local',
        itens: { 2: { pontos: 1.5, comentario: `Faltou exemplo, Aninha (${ANA.email})`, rubrica: { ideia: 1 }, motivo: 'Revisão pedida', por: 'prof@vida.local', em: 1 } },
    };
    sub.scoreHistory = [{ at: '2026-03-02T00:00:00.000Z', from: 50, to: 80, reason: `Pedido de revisão da ${ANA.name}`, by: 'prof@vida.local' }];
    await desligar({ emails: [ANA.email], status: 'Evadido', reason: 'Parou de vir' }).expect(200);
    const res = await anonymize({ email: ANA.email, confirm: 'anonimizar', reason: 'Pedido da família' }).expect(200);
    const kept = db.memory.submissions.find(item => item.id === 'sub-ana');
    const text = JSON.stringify(kept);
    for (const personal of [ANA.name, 'Aninha', ANA.email, ANA.matricula]) assert.equal(text.includes(personal), false, personal);
    assert.match(kept.integrity.motivo, /colou pelo celular/);
    assert.ok(kept.integrity.motivo.includes(res.body.name), 'o nome vira o pseudônimo');
    assert.equal(kept.integrity.decisao, 'zero');
    assert.match(kept.integrity.anteriores[0].motivo, /trocou de prova/);
    assert.match(kept.integrity.anteriores[0].motivoDesfeita, /^Engano: não era/);
    assert.match(kept.correcao.comentarioGeral, /^Boa prova/);
    assert.deepEqual([kept.correcao.itens[2].pontos, kept.correcao.itens[2].rubrica, kept.correcao.itens[2].motivo, kept.correcao.versao], [1.5, { ideia: 1 }, 'Revisão pedida', 3]);
    assert.match(kept.correcao.itens[2].comentario, /^Faltou exemplo/);
    assert.match(kept.scoreHistory[0].reason, /^Pedido de revisão/);
    assert.deepEqual([kept.scoreHistory[0].from, kept.scoreHistory[0].to, kept.score], [50, 80, 80]);
    // A entrega de outro aluno não muda.
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-bruno').student.name, 'Bruno Alves');
});
