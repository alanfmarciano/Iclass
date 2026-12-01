// Mesclar cadastros do mesmo aluno (fase 3, C22 / P4-S4: CRIT-05; decisão D24 do P4).
// Prévia (contagens, notas que mudam, conflitos e bloqueios), confirmação com o backup
// 'antes-mesclagem' (sem ele nada muda), tudo do duplicado no que fica (com a regra de
// colisão dos handlers), o duplicado Inativo com mergedInto, a posse dos e-mails na
// anonimização e o backup feito depois da mesclagem passando no validateBackupData.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-merge-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const runtimePaths = require('../../backend/runtimePaths.js');
const backupUtil = require('../../backend/utils/backup.js');
const assignments = require('../../backend/utils/assignments.js');
const studentMerge = require('../../backend/utils/studentMerge.js');
const studentIdentity = require('../../backend/utils/studentIdentity.js');
const { studentEmailOwnership } = require('../../backend/utils/gradebook.js');

let app;
const adminToken = 'admin-token-merge';
const professorToken = 'professor-token-merge';
const COURSE = 'curso-mescla';
const CLASS = '1MES';
const CLASS2 = '2MES';
const CLOSED_CLASS = '9ENC';
const FICA = { id: 'alu_00000000000000a1', name: 'Ana Souza Lima', email: 'ana@mescla.local', matricula: 'MAT-500' };
const SAI = { id: 'alu_00000000000000a2', name: 'Ana Souza (cadastro repetido)', email: 'ana.dup@mescla.local', matricula: 'MAT-500' };
const OUTRO = { id: 'alu_00000000000000b1', name: 'Bruno Alves', email: 'bruno@mescla.local' };
const PASSWORD = 'Senha-forte-123';
const DAY = 24 * 60 * 60 * 1000;

function sub(id, email, name, extra = {}) {
    return {
        id,
        student: { name, email, studentClass: CLASS, courseId: COURSE },
        examKey: 'Prova_1',
        applicationId: 'app1',
        score: 60,
        timestamp: '2026-03-10T12:00:00.000Z',
        ...extra,
    };
}

function seed() {
    db.memory.admins = [
        { email: 'admin@mescla.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@mescla.local', name: 'Professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: CLASS }] },
    ];
    db.memory.adminSessions = {
        [adminToken]: { email: 'admin@mescla.local', createdAt: Date.now(), lastSeen: Date.now() },
        [professorToken]: { email: 'prof@mescla.local', createdAt: Date.now(), lastSeen: Date.now() },
    };
    db.memory.courses = [{ id: COURSE, name: 'Curso da mesclagem', structure: [{ id: 'm1', name: 'Módulo 1', units: [{ name: 'Prova bimestral', avaliacaoKey: 'Prova_1' }, { name: 'Prova final', avaliacaoKey: 'Prova_2' }] }] }];
    db.memory.classes = [
        { name: CLASS, courseId: COURSE, period: 'Manhã', studentReleasedItems: { [SAI.email]: { Apostila_3: true, Apostila_4: true }, [FICA.email]: { Apostila_3: false } } },
        { name: CLASS2, courseId: COURSE, period: 'Tarde' },
        { name: CLOSED_CLASS, courseId: COURSE, period: 'Noite' },
    ];
    db.memory.students = [
        { ...FICA, status: 'Ativo', password: db.hashPassword(PASSWORD), classes: [{ name: CLASS, courseId: COURSE, desde: '2026-02-01' }], studentClass: CLASS, createdAt: '2026-02-01T12:00:00.000Z' },
        {
            ...SAI,
            status: 'Ativo',
            phone: '(11) 98888-1234',
            password: db.hashPassword(PASSWORD),
            classes: [{ name: CLASS, courseId: COURSE, desde: '2026-02-03' }, { name: CLASS2, courseId: COURSE, desde: '2026-02-05' }],
            studentClass: CLASS,
            createdAt: '2026-02-03T12:00:00.000Z',
            historicoMatriculas: [{ schemaVersion: 1, courseId: COURSE, name: 'Turma antiga', ate: '2026-01-20', motivo: 'removido' }],
        },
        { ...OUTRO, status: 'Ativo', password: db.hashPassword(PASSWORD), classes: [{ name: CLASS, courseId: COURSE }], studentClass: CLASS },
    ];
    db.memory.submissions = [
        sub('sub-fica-1', FICA.email, FICA.name, { score: 60 }),
        sub('sub-sai-1', SAI.email, SAI.name, { score: 90, timestamp: '2026-03-11T12:00:00.000Z' }),
        sub('sub-sai-2', SAI.email, SAI.name, { examKey: 'Prova_2', applicationId: 'app2', score: 70 }),
        sub('sub-outro', OUTRO.email, OUTRO.name, { score: 50 }),
    ];
    db.memory.attendance = [
        { id: 'att-fica-1', studentEmail: FICA.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-02', status: 'presente', origin: 'login' },
        { id: 'att-sai-1', studentEmail: SAI.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-02', status: 'falta', origin: 'login' },
        { id: 'att-sai-2', studentEmail: SAI.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-03', status: 'presente', origin: 'chamada' },
    ];
    db.memory.certificates = [{ id: 'cert-sai', studentEmail: SAI.email, courseId: COURSE, issuedAt: '2026-04-01T12:00:00.000Z', code: 'CERT-1' }];
    db.memory.progress = { [FICA.email]: { Apostila_1: true }, [SAI.email]: { Apostila_1: false, Apostila_2: true } };
    db.memory.notes = { [FICA.email]: { geral: 'Texto da Ana' }, [SAI.email]: { geral: 'Texto do duplicado', Apostila_2: 'Só no outro' } };
    db.memory.annotations = {
        [FICA.email]: { Apostila_1: { p1: { highlightedText: 'trecho', note: 'minha nota', timestamp: '2026-03-01T10:00:00.000Z' } } },
        [SAI.email]: { Apostila_1: { p1: { highlightedText: 'trecho', note: 'nota do outro', timestamp: '2026-03-05T10:00:00.000Z' }, p2: { highlightedText: 'outro trecho', note: '', timestamp: null } } },
    };
    db.memory.pedagogicalObservations = [{ id: 'obs-sai', studentEmail: SAI.email, text: 'Precisa de apoio' }];
    db.memory.moduleAccess = [{ studentEmail: SAI.email, moduleId: 'm1', at: Date.now() - 1000 }];
    db.memory.proctoringLogs = [];
    db.memory.loginLogs = [{ email: SAI.email, role: 'student', status: 'success', ip: '10.0.0.9', timestamp: Date.now() - 1000 }];
    db.memory.forum = [{
        id: 'forum-sai', studentEmail: SAI.email, studentName: SAI.name, text: 'Dúvida do duplicado', timestamp: Date.now() - 5000,
        replies: [{ id: 'r1', authorEmail: SAI.email, authorName: SAI.name, authorRole: 'Aluno', text: 'Complemento' }, { id: 'r2', authorEmail: 'prof@mescla.local', authorRole: 'Professor', text: 'Resposta' }],
    }];
    db.memory.broadcastMessages = [{ id: 'msg-sai', targetEmail: SAI.email, messageText: 'Oi', acknowledgedBy: [SAI.email, FICA.email] }];
    db.memory.announcements = [{ id: 'av1', target: 'turma', targetValue: CLASS, readBy: [SAI.email, FICA.email] }];
    db.memory.studentExamState = {
        [`app1::${FICA.email}::1`]: { applicationId: 'app1', studentEmail: FICA.email, attemptNumber: 1, status: 'submitted' },
        [`app1::${SAI.email}::1`]: { applicationId: 'app1', studentEmail: SAI.email, attemptNumber: 1, status: 'submitted' },
        [`app2::${SAI.email}::1`]: { applicationId: 'app2', studentEmail: SAI.email, attemptNumber: 1, status: 'submitted' },
    };
    db.memory.examApplications = [
        { id: 'app1', examKey: 'Prova_1', courseId: COURSE, studentClass: CLASS, status: 'finished', studentAdjustments: { [SAI.email]: 10 }, studentVersions: { [SAI.email]: 'B', [FICA.email]: 'A' } },
        { id: 'app2', examKey: 'Prova_2', courseId: COURSE, studentClass: CLASS, status: 'finished' },
    ];
    db.memory.assignments = [];
    db.memory.assignmentSubmissions = [];
    const task1 = assignments.newAssignmentRecord({ courseId: COURSE, studentClass: CLASS, title: 'Relatório da prática', response: { text: true }, status: 'publicada', dueAt: Date.now() + DAY }, { actor: 'admin@mescla.local', now: Date.now() - DAY });
    const task2 = assignments.newAssignmentRecord({ courseId: COURSE, studentClass: CLASS, title: 'Só do duplicado', response: { text: true }, status: 'publicada', dueAt: Date.now() + DAY }, { actor: 'admin@mescla.local', now: Date.now() - DAY });
    db.memory.assignments.push(task1, task2);
    const delivery = (task, student, requestAt, extra = {}) => {
        const record = assignments.newSubmissionRecord(task, student, { now: Date.now() - DAY });
        record.versions = [{ n: 1, requestAt, receivedAt: requestAt + 100, late: false, lateMs: 0, text: `Texto de ${student.name}`, link: '', files: [] }];
        record.status = 'enviada';
        Object.assign(record, extra);
        db.memory.assignmentSubmissions.push(record);
        return record;
    };
    const base = Date.now() - 10 * 60 * 60 * 1000;
    delivery(task1, FICA, base + 5000, { status: 'corrigida', grade: { score: 80, penaltyPct: 0, finalScore: 80, comment: 'Bom', versionGraded: 1, gradedBy: 'admin@mescla.local', gradedAt: Date.now(), penaltyWaived: false } });
    delivery(task1, SAI, base + 1000);
    delivery(task2, SAI, base + 2000);
    db.memory.sessions = {
        [FICA.email]: { lastSeen: Date.now() },
        [SAI.email]: { lastSeen: Date.now() },
    };
    db.memory.auditLogs = [
        { id: 'audit-fone', action: 'update', category: 'student', actor: 'admin@mescla.local', studentEmail: SAI.email, field: 'Telefone', oldValue: '', newValue: '(11) 98888-1234', timestamp: Date.now() - 3 * DAY },
        { id: 'audit-lixeira', action: 'grade_deleted', category: 'grade', actor: 'admin@mescla.local', studentEmail: SAI.email, timestamp: Date.now() - 2 * DAY, details: { deletedSubmission: { id: 'sub-apagada', examKey: 'Prova_1', score: 40, student: { name: SAI.name, email: SAI.email, studentClass: CLASS, courseId: COURSE } } } },
    ];
    db.memory.classGroups = [];
    db.memory.conversations = [];
    db.memory.conversationMessages = [];
    db.memory.guardianContacts = [];
}

const admin = req => req.set('x-admin-session', adminToken);
const professor = req => req.set('x-admin-session', professorToken);
const preview = body => admin(request(app).post('/api/admin/students/merge/preview')).send(body);
const merge = body => admin(request(app).post('/api/admin/students/merge')).send(body);
const confirmBody = (extra = {}) => ({ keepId: FICA.id, mergeId: SAI.id, confirm: 'MESCLAR', reason: 'Cadastro feito duas vezes pela secretaria', ...extra });
const findStudent = email => db.memory.students.find(item => item.email === email);
// As coleções que a mesclagem mexe (a gravação e o backup normalizam outras, como o id
// das linhas do registro de logins, e o pedido renova a sessão do painel).
const MERGE_COLLECTIONS = ['students', 'submissions', 'attendance', 'certificates', 'progress', 'notes', 'annotations', 'pedagogicalObservations', 'forum', 'broadcastMessages', 'announcements', 'studentExamState', 'examApplications', 'classes', 'assignmentSubmissions', 'sessions', 'auditLogs'];
const dataState = () => JSON.stringify(MERGE_COLLECTIONS.map(name => db.memory[name]));
const backupFiles = () => (fs.existsSync(runtimePaths.BACKUPS_DIR) ? fs.readdirSync(runtimePaths.BACKUPS_DIR).filter(name => name.endsWith('.zip')) : []);

// Disco cheio só na pasta de backups (o mesmo de exam-application-guards.test.js).
async function withBackupDiskFull(fn) {
    const originalWrite = fs.writeFileSync;
    const originalStream = fs.createWriteStream;
    const backupsDir = path.resolve(runtimePaths.BACKUPS_DIR);
    const inBackups = file => typeof file === 'string' && path.resolve(file).startsWith(backupsDir + path.sep);
    const diskFull = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    fs.writeFileSync = function patchedWrite(file, ...args) {
        if (inBackups(file)) throw diskFull();
        return originalWrite.call(this, file, ...args);
    };
    fs.createWriteStream = function patchedStream(file, ...args) {
        if (inBackups(file)) {
            const { Writable } = require('node:stream');
            return new Writable({ write(chunk, encoding, callback) { callback(diskFull()); } });
        }
        return originalStream.call(this, file, ...args);
    };
    try { return await fn(); } finally { fs.writeFileSync = originalWrite; fs.createWriteStream = originalStream; }
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-IDENT-004] prévia: os dois lado a lado, contagens do que passa, a nota que muda e os avisos', async () => {
    const before = dataState();
    const res = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(dataState(), before, 'a prévia não grava nada');
    assert.equal(res.body.fica.id, FICA.id);
    assert.equal(res.body.sai.email, SAI.email);
    assert.deepEqual(res.body.sai.turmas.map(item => item.nome), [CLASS, CLASS2]);
    assert.deepEqual(res.body.contagens, { notas: 2, presencas: 2, progresso: 1, caderno: 2, anotacoes: 2, forum: 2, certificados: 1, matriculas: 3 });
    assert.deepEqual(res.body.outros.find(item => item.chave === 'assignmentSubmissions'), { chave: 'assignmentSubmissions', rotulo: 'Trabalhos entregues', quantidade: 2 });
    assert.deepEqual(res.body.turmasNovas, [{ nome: CLASS2, curso: 'Curso da mesclagem' }]);
    // A Prova 1 das duas: maior nota (a do duplicado) passa a valer.
    assert.deepEqual(res.body.notasQueMudam, [{ prova: 'Prova bimestral', turma: CLASS, curso: 'Curso da mesclagem', antes: 6, doOutro: 9, depois: 9, turmaEncerrada: false }]);
    const tipos = res.body.conflitos.map(item => item.tipo).sort();
    // O telefone do duplicado passa (o que fica não tem; J4): aviso, não bloqueia.
    assert.deepEqual(tipos, ['ajuste_de_prova_nos_dois', 'caderno_nos_dois', 'phone_passa', 'presenca_no_mesmo_dia', 'tarefa_nos_dois']);
    assert.equal(res.body.bloqueado, false);
    assert.ok(res.body.conflitos.every(item => item.bloqueia === false));
    assert.match(res.body.conflitos.find(item => item.tipo === 'tarefa_nos_dois').mensagem, /Relatório da prática/);
    assert.equal(res.body.internal, undefined, 'os contextos não saem na resposta');
});

test('[UC-IDENT-004] pedido inválido, cadastro não achado e sem permissão', async () => {
    assert.equal((await preview({ keepId: FICA.id, mergeId: FICA.id })).status, 400);
    assert.equal((await preview({ keepId: FICA.id })).status, 400);
    const missing = await preview({ keepId: FICA.id, mergeId: 'alu_ffffffffffffffff' });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'student_not_found');
    const wrongWord = await merge(confirmBody({ confirm: 'mesclar não' }));
    assert.equal(wrongWord.status, 400);
    assert.equal(wrongWord.body.code, 'confirm_required');
    const shortReason = await merge(confirmBody({ reason: 'ab' }));
    assert.equal(shortReason.status, 400);
    assert.equal(shortReason.body.code, 'reason_required');
    // Só o administrador (students.merge).
    assert.equal((await professor(request(app).post('/api/admin/students/merge/preview')).send({ keepId: FICA.id, mergeId: SAI.id })).status, 403);
    assert.equal((await professor(request(app).post('/api/admin/students/merge')).send(confirmBody())).status, 403);
    assert.equal(findStudent(SAI.email).mergedInto, undefined);
});

test('[UC-IDENT-004] duas tentativas abertas na mesma aplicação, ou uma prova em andamento, bloqueiam (sem backup e sem mudar nada)', async () => {
    db.memory.examApplications.push({ id: 'app3', examKey: 'Prova_2', courseId: COURSE, studentClass: CLASS, status: 'finished' });
    db.memory.studentExamState[`app3::${FICA.email}::1`] = { applicationId: 'app3', studentEmail: FICA.email, attemptNumber: 1, status: 'active' };
    db.memory.studentExamState[`app3::${SAI.email}::1`] = { applicationId: 'app3', studentEmail: SAI.email, attemptNumber: 1, status: 'active' };
    const res = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(res.status, 200);
    assert.equal(res.body.bloqueado, true);
    const blocking = res.body.conflitos.filter(item => item.bloqueia);
    assert.deepEqual(blocking.map(item => item.tipo), ['duas_tentativas_abertas']);
    assert.match(blocking[0].mensagem, /Prova final/);
    const backupsBefore = backupFiles().length;
    const before = JSON.stringify(db.memory.students);
    const refused = await merge(confirmBody());
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'merge_blocked');
    assert.ok(Array.isArray(refused.body.conflitos));
    assert.equal(backupFiles().length, backupsBefore, 'sem backup para mesclagem recusada');
    assert.equal(JSON.stringify(db.memory.students), before);

    // Uma só tentativa aberta, numa aplicação em andamento: também bloqueia.
    delete db.memory.studentExamState[`app3::${FICA.email}::1`];
    db.memory.examApplications.find(item => item.id === 'app3').status = 'running';
    const running = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.deepEqual(running.body.conflitos.filter(item => item.bloqueia).map(item => item.tipo), ['prova_em_andamento']);
    assert.equal((await merge(confirmBody())).status, 409);
});

test('[UC-IDENT-004] nota que muda numa turma encerrada bloqueia até reabrir a turma', async () => {
    db.memory.classes.find(item => item.name === CLASS).encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    // Só a colisão (a prova e a tarefa dos dois, o dia dos dois): o que só o duplicado tem
    // na turma encerrada tem o próprio teste (a união também bloqueia, rodada 3).
    db.memory.submissions = db.memory.submissions.filter(item => item.id !== 'sub-sai-2');
    db.memory.attendance = db.memory.attendance.filter(item => item.id !== 'att-sai-2');
    db.memory.assignmentSubmissions = db.memory.assignmentSubmissions.filter(item => !(item.studentEmail === SAI.email && item.assignmentId === db.memory.assignments[1].id));
    const res = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(res.body.bloqueado, true);
    const blocking = res.body.conflitos.filter(item => item.bloqueia);
    assert.deepEqual(blocking.map(item => item.tipo), ['nota_turma_encerrada']);
    assert.match(blocking[0].mensagem, /Reabra a turma/);
    assert.equal(res.body.notasQueMudam[0].turmaEncerrada, true);

    // Tarefa dos dois com nota diferente: vale a do que fica, então a nota do aluno na
    // tarefa muda; na turma encerrada também bloqueia (na aberta é só o aviso).
    const saiTask = db.memory.assignmentSubmissions.find(sub => sub.studentEmail === SAI.email && sub.assignmentId === db.memory.assignments[0].id);
    saiTask.status = 'corrigida';
    saiTask.grade = { score: 60, penaltyPct: 0, finalScore: 60, comment: '', versionGraded: 1, gradedBy: 'admin@mescla.local', gradedAt: Date.now(), penaltyWaived: false };
    const again = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const taskBlock = again.body.conflitos.filter(item => item.bloqueia && /Relatório da prática/.test(item.mensagem));
    assert.equal(taskBlock.length, 1);
    assert.equal(taskBlock[0].tipo, 'nota_turma_encerrada');
    const before = backupFiles().length;
    const refused = await merge({ keepId: FICA.id, mergeId: SAI.id, confirm: 'MESCLAR', reason: 'Duplicado' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'merge_blocked');
    assert.equal(backupFiles().length, before);
    assert.equal(db.memory.students.find(item => item.id === SAI.id).mergedInto, undefined);

    // Presença no mesmo dia em que a chamada do duplicado (falta) passaria a valer sobre o
    // login do que fica (presente): a presença do dia muda, e na turma encerrada bloqueia.
    Object.assign(db.memory.attendance.find(item => item.id === 'att-sai-1'), { origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] });
    const withDay = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const dayBlock = withDay.body.conflitos.filter(item => item.tipo === 'presenca_turma_encerrada');
    assert.equal(dayBlock.length, 1);
    assert.equal(dayBlock[0].bloqueia, true);
    assert.match(dayBlock[0].mensagem, /frequência na turma 1MES muda com a mesclagem \(em 1 dia passa a valer o registro do outro cadastro/);

    delete db.memory.classes.find(item => item.name === CLASS).encerramento;
    const open = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(open.body.bloqueado, false);
    assert.ok(open.body.conflitos.some(item => item.tipo === 'tarefa_nos_dois' && !item.bloqueia));
});

// Regressão (C22, rodada 3 de ajuste): só a colisão (mesmo dia, mesma prova, mesma tarefa)
// passava pelo portão da turma encerrada; a união passava sem bloqueio e mudava a
// frequência e a média do que fica na turma encerrada, e a mesclagem punha o que fica numa
// turma encerrada (que a matrícula em lote recusa com 409 class_closed).
test('[UC-IDENT-004] turma encerrada: a união também bloqueia (dia, prova e tarefa só do duplicado e a turma que o que fica ganharia)', async () => {
    const closed = db.memory.classes.find(item => item.name === CLOSED_CLASS);
    closed.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    const fica = findStudent(FICA.email);
    const sai = findStudent(SAI.email);
    fica.classes.push({ name: CLOSED_CLASS, courseId: COURSE, desde: '2026-02-01' });
    sai.classes.push({ name: CLOSED_CLASS, courseId: COURSE, desde: '2026-02-01' });
    const blockingOf = async () => (await preview({ keepId: FICA.id, mergeId: SAI.id })).body.conflitos.filter(item => item.bloqueia);
    const { classAttendanceByEmail } = require('../../backend/utils/gradebook.js');
    const ficaInClosed = () => classAttendanceByEmail(db.memory, { courseId: COURSE, studentClass: CLOSED_CLASS }).get(FICA.email) || null;

    // Presença em dias diferentes: o que fica presente no dia 1, o duplicado com falta no
    // dia 2 (V4: a frequência do que fica cairia de 100% para 50%).
    db.memory.attendance.push(
        { id: 'att-enc-fica', studentEmail: FICA.email, studentClass: CLOSED_CLASS, courseId: COURSE, date: '2026-05-04', status: 'presente', origin: 'chamada', aulas: [{ ordem: 1, status: 'presente' }] },
        { id: 'att-enc-sai', studentEmail: SAI.email, studentClass: CLOSED_CLASS, courseId: COURSE, date: '2026-05-05', status: 'falta', origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] },
    );
    const before = JSON.stringify(ficaInClosed());
    let blocking = await blockingOf();
    assert.deepEqual(blocking.map(item => item.tipo), ['presenca_turma_encerrada']);
    assert.match(blocking[0].mensagem, /frequência na turma 9ENC muda com a mesclagem \(1 dia que só o cadastro que sai tem entra na conta\)/);
    const backups = backupFiles().length;
    const refused = await merge(confirmBody());
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'merge_blocked');
    assert.equal(backupFiles().length, backups, 'sem backup para mesclagem recusada');
    assert.equal(JSON.stringify(ficaInClosed()), before, 'a frequência do que fica na turma encerrada não muda');
    assert.equal(db.memory.attendance.find(item => item.id === 'att-enc-sai').studentEmail, SAI.email);

    // Registro do duplicado que não conta (arquivado em outra mesclagem): não muda nada.
    db.memory.attendance.find(item => item.id === 'att-enc-sai').archived = true;
    assert.deepEqual(await blockingOf(), []);

    // Prova feita só pelo duplicado na turma encerrada (V12: entraria na média do que fica).
    db.memory.submissions.push(sub('sub-enc-sai', SAI.email, SAI.name, { examKey: 'Prova_2', applicationId: 'app-enc', score: 30, student: { name: SAI.name, email: SAI.email, studentClass: CLOSED_CLASS, courseId: COURSE } }));
    blocking = await blockingOf();
    assert.deepEqual(blocking.map(item => item.tipo), ['nota_turma_encerrada']);
    assert.match(blocking[0].mensagem, /A nota da prova "Prova final" do cadastro que sai, na turma 9ENC, passa a contar para o que fica/);
    db.memory.submissions = db.memory.submissions.filter(item => item.id !== 'sub-enc-sai');

    // Tarefa entregue só pelo duplicado na turma encerrada.
    const task = assignments.newAssignmentRecord({ courseId: COURSE, studentClass: CLOSED_CLASS, title: 'Projeto final', response: { text: true }, status: 'publicada', dueAt: Date.now() - DAY }, { actor: 'admin@mescla.local', now: Date.now() - 5 * DAY });
    db.memory.assignments.push(task);
    const record = assignments.newSubmissionRecord(task, SAI, { now: Date.now() - 2 * DAY });
    record.versions = [{ n: 1, requestAt: Date.now() - 2 * DAY, receivedAt: Date.now() - 2 * DAY, late: false, lateMs: 0, text: 'Projeto', link: '', files: [] }];
    record.status = 'enviada';
    db.memory.assignmentSubmissions.push(record);
    blocking = await blockingOf();
    assert.deepEqual(blocking.map(item => item.tipo), ['nota_turma_encerrada']);
    assert.match(blocking[0].mensagem, /A entrega da tarefa "Projeto final" do cadastro que sai, na turma 9ENC, passa para o que fica/);
    db.memory.assignmentSubmissions = db.memory.assignmentSubmissions.filter(item => item !== record);

    // Turma encerrada que o que fica ganharia (V13: a matrícula em lote recusa com 409).
    fica.classes = fica.classes.filter(entry => entry.name !== CLOSED_CLASS);
    blocking = await blockingOf();
    assert.deepEqual(blocking.map(item => item.tipo), ['turma_encerrada']);
    assert.match(blocking[0].mensagem, /A turma 9ENC, do cadastro que sai, está encerrada e não recebe matrícula nova/);
    const bulk = await admin(request(app).post('/api/admin/student/bulk-enroll')).send({ emails: [FICA.email], className: CLOSED_CLASS, courseId: COURSE });
    assert.equal(bulk.status, 409, 'a matrícula em lote recusa a mesma turma');
    assert.equal(bulk.body.code, 'class_closed');
    assert.equal((await merge(confirmBody())).status, 409);
    assert.equal(findStudent(FICA.email).classes.some(entry => entry.name === CLOSED_CLASS), false);

    // Duplicado desligado: as turmas dele vão só para o histórico (não é matrícula nova).
    sai.status = 'Inativo';
    assert.deepEqual(await blockingOf(), []);
    sai.status = 'Ativo';

    // Turma reaberta: nada bloqueia, e a mesclagem passa.
    closed.encerramento = { ...closed.encerramento, situacao: 'reaberta' };
    db.memory.attendance.find(item => item.id === 'att-enc-sai').archived = false;
    assert.deepEqual(await blockingOf(), []);
    assert.equal((await merge(confirmBody())).status, 200);
});

test('[UC-IDENT-004] confirmar: backup antes-mesclagem, tudo do duplicado no que fica e o duplicado Inativo com mergedInto', async () => {
    const backupsBefore = backupFiles().filter(name => name.startsWith('antes-mesclagem_')).length;
    const res = await merge(confirmBody());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.keepId, FICA.id);
    assert.equal(res.body.mergedId, SAI.id);
    assert.match(res.body.backup, /^antes-mesclagem_dados_.*\.zip$/);
    assert.ok(fs.existsSync(path.join(runtimePaths.BACKUPS_DIR, res.body.backup)), 'o backup antes da mesclagem foi salvo');
    assert.equal(backupFiles().filter(name => name.startsWith('antes-mesclagem_')).length, backupsBefore + 1);
    assert.deepEqual(res.body.turmasNovas, [CLASS2]);

    // Notas de prova: as do duplicado passam, com o nome e o e-mail do que ficou.
    const notas = db.memory.submissions.filter(item => item.student.email === FICA.email).map(item => item.id).sort();
    assert.deepEqual(notas, ['sub-fica-1', 'sub-sai-1', 'sub-sai-2']);
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-sai-1').student.name, FICA.name);
    // Presença: passa; no mesmo dia (mesmo peso), o registro do duplicado fica arquivado
    // com mergedFrom (vale o do que fica), sem mudar a ordem da lista.
    assert.equal(db.memory.attendance.filter(item => item.studentEmail === SAI.email).length, 0);
    assert.deepEqual(db.memory.attendance.map(item => item.id), ['att-fica-1', 'att-sai-1', 'att-sai-2']);
    const archived = db.memory.attendance.find(item => item.id === 'att-sai-1');
    assert.equal(archived.archived, true);
    assert.ok(archived.archivedAt > 0);
    assert.deepEqual(archived.mergedFrom, [{ studentId: SAI.id, recordId: 'att-sai-1', at: archived.archivedAt }]);
    assert.equal(db.memory.attendance.find(item => item.id === 'att-sai-2').archived, undefined, 'o dia que só o duplicado tinha passa e conta');
    const attendance = require('../../backend/utils/attendance.js');
    const day = attendance.dedupeByDate(db.memory.attendance.filter(item => item.studentEmail === FICA.email && item.date === '2026-03-02'));
    assert.deepEqual(day.map(item => item.id), ['att-fica-1']);
    // Progresso (união), caderno (junta com separador), anotações (união; a mesma nota junta).
    assert.deepEqual(db.memory.progress[FICA.email], { Apostila_1: true, Apostila_2: true });
    assert.equal(db.memory.progress[SAI.email], undefined);
    assert.equal(db.memory.notes[FICA.email].geral, `Texto da Ana${studentMerge.TEXT_SEPARATOR}Texto do duplicado`);
    assert.equal(db.memory.notes[FICA.email].Apostila_2, 'Só no outro');
    assert.equal(db.memory.notes[SAI.email], undefined);
    const unit = db.memory.annotations[FICA.email].Apostila_1;
    assert.equal(unit.p1.note, `minha nota${studentMerge.TEXT_SEPARATOR}nota do outro`);
    assert.equal(unit.p1.timestamp, '2026-03-05T10:00:00.000Z');
    assert.equal(unit.p2.highlightedText, 'outro trecho');
    // Fórum, observações, acessos, certificados, mensagens, avisos.
    assert.equal(db.memory.forum[0].studentEmail, FICA.email);
    assert.equal(db.memory.forum[0].replies[0].authorEmail, FICA.email);
    assert.equal(db.memory.forum[0].replies[1].authorEmail, 'prof@mescla.local');
    assert.equal(db.memory.pedagogicalObservations[0].studentEmail, FICA.email);
    assert.equal(db.memory.moduleAccess[0].studentEmail, FICA.email);
    assert.equal(db.memory.certificates[0].studentEmail, FICA.email);
    assert.equal(db.memory.broadcastMessages[0].targetEmail, FICA.email);
    assert.deepEqual(db.memory.broadcastMessages[0].acknowledgedBy, [FICA.email]);
    assert.deepEqual(db.memory.announcements[0].readBy, [FICA.email]);
    // Liberação individual, tempo extra e versão da prova: vale a do que fica.
    assert.deepEqual(db.memory.classes[0].studentReleasedItems, { [FICA.email]: { Apostila_3: false, Apostila_4: true } });
    const app1 = db.memory.examApplications.find(item => item.id === 'app1');
    assert.deepEqual(app1.studentAdjustments, { [FICA.email]: 10 });
    assert.deepEqual(app1.studentVersions, { [FICA.email]: 'A' });
    // Estado das tentativas: muda de chave. Na aplicação em que os dois têm tentativa, a do
    // duplicado ganha o número seguinte ao do que fica (na entrega e no estado).
    assert.ok(db.memory.studentExamState[`app2::${FICA.email}::1`]);
    assert.equal(db.memory.studentExamState[`app1::${FICA.email}::1`].status, 'submitted');
    assert.equal(db.memory.studentExamState[`app1::${SAI.email}::1`], undefined);
    assert.equal(db.memory.studentExamState[`app1::${FICA.email}::2`].attemptNumber, 2);
    assert.equal(db.memory.studentExamState[`app1::${FICA.email}::2`].studentEmail, FICA.email);
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-sai-1').attemptNumber, 2);
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-fica-1').attemptNumber, undefined, 'a tentativa do que fica não muda');
    assert.equal(db.memory.submissions.find(item => item.id === 'sub-sai-2').attemptNumber, undefined, 'na aplicação só do duplicado, o número fica');
    // A cópia da nota na lixeira passa (restaurar devolve ao que ficou); a trilha fica.
    const lixeira = db.memory.auditLogs.find(item => item.id === 'audit-lixeira');
    assert.equal(lixeira.details.deletedSubmission.student.email, FICA.email);
    assert.equal(db.memory.auditLogs.find(item => item.id === 'audit-fone').studentEmail, SAI.email);
    // Entregas de tarefa: a do duplicado vira versão anterior da do que fica (sem linha repetida).
    const rows = db.memory.assignmentSubmissions;
    assert.equal(rows.length, 2);
    assert.ok(rows.every(item => item.studentEmail === FICA.email && item.studentId === FICA.id));
    const joined = rows.find(item => item.mergedFrom);
    assert.equal(joined.versions.length, 2);
    assert.equal(joined.grade.finalScore, 80);
    assert.equal(joined.grade.versionGraded, 2);
    // Matrículas: a turma nova entra com o 'desde' dela; o histórico passa.
    const fica = findStudent(FICA.email);
    assert.deepEqual(fica.classes, [{ name: CLASS, courseId: COURSE, desde: '2026-02-01' }, { name: CLASS2, courseId: COURSE, desde: '2026-02-05' }]);
    assert.deepEqual(fica.historicoMatriculas.map(item => item.name), ['Turma antiga']);
    // O duplicado: Inativo, sem senha e sem turmas, ligado ao que ficou; nunca apagado.
    const sai = findStudent(SAI.email);
    assert.ok(sai, 'o duplicado continua na lista');
    assert.equal(sai.status, 'Inativo');
    assert.equal(sai.password, '');
    assert.deepEqual(sai.classes, []);
    assert.equal(sai.mergedInto, FICA.id);
    assert.ok(sai.mergedAt > 0);
    assert.equal(sai.mergedBy, 'admin@mescla.local');
    assert.equal(sai.historicoMatriculas, undefined);
    assert.equal(sai.statusReason, studentMerge.MERGED_STATUS_REASON);
    // Sessões dos dois encerradas.
    assert.equal(db.memory.sessions[FICA.email], undefined);
    assert.equal(db.memory.sessions[SAI.email], undefined);
    // Auditoria student_merged.
    const entry = db.memory.auditLogs.find(item => item.action === 'student_merged');
    assert.equal(entry.studentEmail, FICA.email);
    assert.equal(entry.category, 'student');
    assert.equal(entry.reason, 'Cadastro feito duas vezes pela secretaria');
    assert.equal(entry.details.keepId, FICA.id);
    assert.equal(entry.details.mergedId, SAI.id);
    assert.equal(entry.details.mergedEmail, SAI.email);
    assert.equal(entry.details.backup, res.body.backup);
    assert.equal(entry.details.contagens.notas, 2);

    // O duplicado não entra mais; a matrícula que os dois tinham volta a servir para o login.
    const loginSai = await request(app).post('/api/student/login').send({ email: SAI.email, password: PASSWORD });
    assert.notEqual(loginSai.status, 200);
    assert.equal(studentIdentity.resolveStudentLogin(db.memory, 'MAT-500').login, FICA.email);
    const loginMatricula = await request(app).post('/api/student/login').send({ email: 'MAT-500', password: PASSWORD });
    assert.equal(loginMatricula.status, 200, JSON.stringify(loginMatricula.body));

    // Mesclar de novo o mesmo duplicado: recusado.
    const again = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'student_merged');
});

// Regressão (C22, rodada 3 de ajuste): a acessibilidade (tempo adicional) e a data de
// nascimento do duplicado sumiam na mesclagem quando o que fica não as tinha, sem aviso.
test('[UC-IDENT-004] acessibilidade e data de nascimento do duplicado passam para o que fica, com aviso na prévia', async () => {
    const { accessibilityExtraMinutes } = require('../../backend/middlewares.js');
    const sai = findStudent(SAI.email);
    sai.accessibility = { fonteAmpliada: false, altoContraste: false, reducaoAnimacoes: false, leitorTela: false, tempoAdicional: true, tempoAdicionalPercent: 50, observacao: '' };
    sai.birthDate = '2010-04-15';
    assert.equal(accessibilityExtraMinutes(FICA.email, 60), 0);
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const access = pv.body.conflitos.find(item => item.tipo === 'acessibilidade');
    assert.ok(access, JSON.stringify(pv.body.conflitos));
    assert.equal(access.bloqueia, false);
    assert.match(access.mensagem, /tempo adicional de 50%/);
    assert.ok(pv.body.conflitos.some(item => item.tipo === 'data_de_nascimento'));
    const res = await merge(confirmBody());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const fica = findStudent(FICA.email);
    assert.equal(fica.birthDate, '2010-04-15');
    assert.equal(fica.accessibility.tempoAdicional, true);
    assert.equal(fica.accessibility.tempoAdicionalPercent, 50);
    assert.equal(accessibilityExtraMinutes(FICA.email, 60), 30, 'a prova do que ficou tem o tempo adicional');
    const entry = db.memory.auditLogs.find(item => item.action === 'student_merged');
    // O telefone do duplicado também passa (o que fica não tinha; J4).
    assert.deepEqual(entry.details.camposDoCadastro, ['birthDate', 'phone', 'accessibility']);

    // Os dois com adaptações: somam (o tempo maior, as duas observações); a data diferente
    // continua a do que fica, com aviso.
    seed();
    Object.assign(findStudent(FICA.email), {
        birthDate: '2010-04-16',
        accessibility: { fonteAmpliada: true, altoContraste: false, reducaoAnimacoes: false, leitorTela: false, tempoAdicional: true, tempoAdicionalPercent: 25, observacao: 'Baixa visão' },
    });
    Object.assign(findStudent(SAI.email), {
        birthDate: '2010-04-15',
        accessibility: { fonteAmpliada: false, altoContraste: true, reducaoAnimacoes: false, leitorTela: false, tempoAdicional: true, tempoAdicionalPercent: 50, observacao: 'Laudo de 2025' },
    });
    const both = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.match(both.body.conflitos.find(item => item.tipo === 'acessibilidade').mensagem, /somadas às dele/);
    assert.match(both.body.conflitos.find(item => item.tipo === 'data_de_nascimento_diferente').mensagem, /16\/04\/2010 no que fica e 15\/04\/2010 no que sai/);
    assert.equal((await merge(confirmBody())).status, 200);
    const joined = findStudent(FICA.email);
    assert.equal(joined.birthDate, '2010-04-16');
    assert.deepEqual(joined.accessibility, { fonteAmpliada: true, altoContraste: true, reducaoAnimacoes: false, leitorTela: false, tempoAdicional: true, tempoAdicionalPercent: 50, observacao: 'Baixa visão\n\nLaudo de 2025' });

    // As mesmas adaptações nos dois: nada muda, sem aviso.
    seed();
    const same = { fonteAmpliada: true, altoContraste: false, reducaoAnimacoes: false, leitorTela: false, tempoAdicional: false, tempoAdicionalPercent: 0, observacao: '' };
    findStudent(FICA.email).accessibility = { ...same };
    findStudent(SAI.email).accessibility = { ...same };
    const quiet = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(quiet.body.conflitos.some(item => item.tipo === 'acessibilidade'), false);
});

test('[UC-IDENT-004] depois da mesclagem, um backup criado passa no validateBackupData (sem entrega de tarefa repetida)', async () => {
    const res = await merge(confirmBody());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // Tanto o backup de antes (com as duas entregas na mesma tarefa, de dois alunos) quanto
    // um backup novo, de depois.
    const saved = await backupUtil.createBackup({ origem: 'manual', variante: 'dados' });
    for (const name of [res.body.backup, saved.name]) {
        const file = path.join(runtimePaths.BACKUPS_DIR, name);
        const { prepared, preview: restorePreview } = await backupUtil.prepareRestore(file, { keepSource: true, originalName: name });
        try {
            assert.equal(prepared.warnings.some(text => /entregas? de tarefa repetidas?/.test(text)), false, prepared.warnings.join(' | '));
            assert.ok(restorePreview);
        } finally {
            await backupUtil.discardPrepared(prepared);
        }
        assert.ok(fs.existsSync(file), 'o backup guardado fica onde está');
    }
    // A mesma conferência direto na memória de agora.
    const schema = require('../../backend/utils/backupSchema.js');
    const tables = db.COLLECTION_TABLES.filter(entry => entry.backup !== false && entry.kind !== 'derived');
    const data = Object.fromEntries(tables.map(entry => [entry.collection, db.memory[entry.collection]]).filter(([, value]) => value !== undefined));
    const { warnings } = schema.validateBackupData(JSON.parse(JSON.stringify(data)), tables);
    assert.equal(warnings.some(text => /entregas? de tarefa repetidas?/.test(text)), false);
});

test('[UC-IDENT-004] backup que não pôde ser salvo: 503 e nada muda', async () => {
    const before = dataState();
    const backupsBefore = backupFiles().length;
    const res = await withBackupDiskFull(() => merge(confirmBody()));
    assert.equal(res.status, 503);
    assert.equal(res.body.success, false);
    assert.match(res.body.error, /^Não foi possível salvar a cópia de segurança antes de mesclar; nada foi alterado\./);
    assert.equal(dataState(), before);
    assert.equal(backupFiles().length, backupsBefore);
});

test('[UC-IDENT-004] uma parte que falha volta tudo ao que era (500, nada alterado)', async () => {
    const studentData = require('../../backend/utils/studentDataHandlers.js');
    const remove = studentData.registerStudentDataHandler({ collection: 'mesclaQueFalha', label: 'Teste', merge() { throw new Error('falha de teste'); } });
    try {
        const before = JSON.stringify(db.memory);
        assert.throws(() => studentMerge.mergeStudentRecords(db.memory, { keepId: FICA.id, mergeId: SAI.id, actor: 'admin@mescla.local', reason: 'teste', today: '2026-11-30' }), err => err.status === 500 && /Nada foi alterado/.test(err.message));
        assert.equal(JSON.stringify(db.memory), before);
    } finally {
        remove();
    }
});

test('[UC-IDENT-004] o cadastro mesclado não é editado, não tem senha redefinida, não é reativado nem matriculado', async () => {
    assert.equal((await merge(confirmBody())).status, 200);
    const update = await admin(request(app).post('/api/admin/student/update')).send({ originalEmail: SAI.email, email: SAI.email, name: 'Outro nome', status: 'Ativo', classes: [{ name: CLASS2, courseId: COURSE }] });
    assert.equal(update.status, 409);
    assert.equal(update.body.code, 'student_merged');
    const reset = await admin(request(app).post('/api/admin/reset-password')).send({ email: SAI.email });
    assert.equal(reset.status, 409, JSON.stringify(reset.body));
    assert.equal(reset.body.code, 'student_merged');
    assert.equal(findStudent(SAI.email).password, '');
    const status = await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [SAI.email], status: 'Ativo' });
    assert.equal(status.status, 200, JSON.stringify(status.body));
    assert.equal(status.body.updated, 0);
    assert.deepEqual(status.body.skipped.map(item => item.reason), ['Cadastro mesclado em outro.']);
    const enroll = await admin(request(app).post('/api/admin/student/bulk-enroll')).send({ emails: [SAI.email], className: CLASS2, courseId: COURSE });
    assert.equal(enroll.status, 200, JSON.stringify(enroll.body));
    assert.equal(enroll.body.updated, 0);
    assert.equal(findStudent(SAI.email).status, 'Inativo');
    assert.deepEqual(findStudent(SAI.email).classes, []);
    // Cadastros encerrados mostra em quem foi mesclado.
    const closed = await admin(request(app).get('/api/admin/students/closed'));
    const row = closed.body.items.find(item => item.email === SAI.email);
    assert.equal(row.mergedInto, FICA.id);
    assert.equal(row.mergedIntoName, FICA.name);
    // A matrícula do mesclado não conta como repetida para o que ficou.
    const { validateStudentFields } = require('../../backend/utils/students.js');
    findStudent(FICA.email).matricula = 'MAT-NOVA';
    assert.equal(validateStudentFields({ matricula: 'MAT-500' }, db.memory.students, FICA.email).ok, true);
});

test('[UC-IDENT-004] a posse dos e-mails: o que ficou leva o e-mail do mesclado (também em cadeia)', async () => {
    assert.equal((await merge(confirmBody())).status, 200);
    const ownership = studentEmailOwnership(db.memory, FICA.email);
    assert.deepEqual([...ownership.emails].sort(), [FICA.email, SAI.email].sort());
    assert.equal(ownership.owns(SAI.email, { timestamp: Date.now() }, 'renamed'), true);
    assert.equal(ownership.owns(SAI.email, null, 'student'), true);
    // O mesclado sozinho continua dono só do e-mail dele.
    assert.deepEqual(studentEmailOwnership(db.memory, SAI.email).emails, [SAI.email]);
    // Em cadeia: o que ficou é mesclado num terceiro.
    db.memory.students.push({ id: 'alu_00000000000000c1', name: 'Ana Souza Lima', email: 'ana.nova@mescla.local', status: 'Ativo', classes: [] });
    findStudent(FICA.email).mergedInto = 'alu_00000000000000c1';
    assert.deepEqual([...studentEmailOwnership(db.memory, 'ana.nova@mescla.local').emails].sort(), ['ana.nova@mescla.local', FICA.email, SAI.email].sort());
});

test('[UC-IDENT-004] anonimizar o que ficou leva junto o duplicado e limpa o e-mail dele na auditoria', async () => {
    assert.equal((await merge(confirmBody())).status, 200);
    const off = await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo', reason: 'Saiu da escola' });
    assert.equal(off.body.updated, 1);
    const res = await admin(request(app).post('/api/admin/students/anonymize')).send({ email: FICA.email, confirm: 'ANONIMIZAR', reason: 'Pedido do responsável' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const text = JSON.stringify(db.memory.auditLogs);
    for (const piece of [SAI.email, FICA.email, SAI.name, FICA.name, '98888-1234']) assert.equal(text.includes(piece), false, `auditoria ainda cita ${piece}`);
    const entry = db.memory.auditLogs.find(item => item.action === 'student_merged');
    assert.equal(entry.details.mergedEmail, res.body.email, 'o e-mail do duplicado virou o pseudônimo');
    // O duplicado também foi anonimizado (pseudônimo próprio) e continua marcado como mesclado.
    assert.equal(findStudent(SAI.email), undefined);
    // Ligado ao anonimizado pelo id novo dele (rodada 3: o de antes não existe mais).
    const tombstones = db.memory.students.filter(item => item.mergedInto === findStudent(res.body.email).id);
    assert.equal(tombstones.length, 1);
    assert.equal(tombstones[0].status, 'Anonimizado');
    assert.match(tombstones[0].email, /@anonimizado\.invalid$/);
    assert.notEqual(tombstones[0].email, res.body.email);
    assert.equal(tombstones[0].phone, '');
    // O registro de login do duplicado e o estado de prova que ficou com o e-mail dele saem.
    assert.equal(db.memory.loginLogs.some(item => item.email === SAI.email), false);
    assert.equal(Object.values(db.memory.studentExamState).some(state => state.studentEmail === SAI.email), false);
    const anonymizedEntry = db.memory.auditLogs.find(item => item.action === 'student_anonymized');
    assert.equal(anonymizedEntry.details.mesclados, 1);
});

// Regressão (C22, rodada 3 de ajuste): o cadastro anonimizado perde o id de antes, e o
// mergedInto dos mesclados anonimizados junto ficava apontando para um id que não existia;
// apagar de vez o anonimizado depois deixava os mesclados para trás.
test('[UC-IDENT-004] anonimizar o que ficou mantém o elo com os mesclados (também em cadeia), e apagar de vez depois leva todos', async () => {
    // Um cadastro mais antigo já mesclado no duplicado (cadeia: velho -> duplicado -> fica).
    db.memory.students.push({ id: 'alu_00000000000000d1', name: 'Ana velha', email: 'ana.velha@mescla.local', status: 'Inativo', classes: [], mergedInto: SAI.id, mergedAt: Date.now() - DAY });
    assert.equal((await merge(confirmBody())).status, 200);
    await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo', reason: 'Saiu da escola' });
    const res = await admin(request(app).post('/api/admin/students/anonymize')).send({ email: FICA.email, confirm: 'ANONIMIZAR', reason: 'Pedido do responsável' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const self = findStudent(res.body.email);
    assert.ok(studentIdentity.isStudentId(self.id), 'o anonimizado tem id');
    assert.notEqual(self.id, FICA.id, 'id novo, sem ligação com o de antes');
    const ids = new Set(db.memory.students.map(item => item.id));
    const merged = db.memory.students.filter(item => item.mergedInto);
    assert.equal(merged.length, 2);
    merged.forEach(item => assert.ok(ids.has(item.mergedInto), `mergedInto ${item.mergedInto} existe`));
    assert.deepEqual(merged.map(item => item.status), ['Anonimizado', 'Anonimizado']);
    for (const oldId of [FICA.id, SAI.id, 'alu_00000000000000d1']) assert.equal(ids.has(oldId), false, `o id ${oldId} saiu`);
    const { mergedStudentsOf } = require('../../backend/utils/gradebook.js');
    assert.equal(mergedStudentsOf(db.memory.students, self).length, 2, 'a cadeia continua ligada ao anonimizado');

    // Apagar de vez o anonimizado leva os mesclados nele.
    const total = db.memory.students.length;
    const purge = await admin(request(app).post('/api/admin/students/purge')).send({ email: self.email, confirm: 'APAGAR', reason: 'Fim do prazo de guarda' });
    assert.equal(purge.status, 200, JSON.stringify(purge.body));
    assert.equal(db.memory.students.length, total - 3);
    assert.equal(db.memory.students.some(item => item.mergedInto), false, 'nenhum mesclado ficou para trás');
});

test('[UC-IDENT-004] apagar de vez o duplicado sozinho tira o e-mail dele da entrada student_merged; apagar o que ficou leva os dois', async () => {
    assert.equal((await merge(confirmBody())).status, 200);
    const purgeSai = await admin(request(app).post('/api/admin/students/purge')).send({ email: SAI.email, confirm: 'APAGAR', reason: 'Duplicado sem uso' });
    assert.equal(purgeSai.status, 200, JSON.stringify(purgeSai.body));
    const entry = db.memory.auditLogs.find(item => item.action === 'student_merged');
    assert.equal(entry.studentEmail, FICA.email, 'a entrada continua do que ficou');
    assert.equal(entry.details.mergedEmail, '');
    assert.equal(JSON.stringify(db.memory.auditLogs).includes(SAI.email), false);
    assert.ok(findStudent(FICA.email));

    // Outra mesclagem e o apagar de vez do que ficou: o duplicado sai junto.
    seed();
    assert.equal((await merge(confirmBody())).status, 200);
    await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo' });
    const purgeFica = await admin(request(app).post('/api/admin/students/purge')).send({ email: FICA.email, confirm: 'APAGAR', reason: 'Pedido do responsável' });
    assert.equal(purgeFica.status, 200, JSON.stringify(purgeFica.body));
    assert.equal(findStudent(FICA.email), undefined);
    assert.equal(findStudent(SAI.email), undefined);
    assert.ok(findStudent(OUTRO.email));
    assert.equal(JSON.stringify(db.memory.auditLogs).includes(SAI.email), false);
});

// Regressão (C22, rodada 2 de ajuste): o e-mail do duplicado ficava no mergedFrom da
// conversa dele que a mesclagem encerrou e do grupo de que ele saiu (os dois ficam com o
// que ficou, ou com a turma), e nenhum anonimizar ou apagar o tirava. Agora a mesclagem
// não grava o e-mail ali, e o anonimizar e o apagar limpam o que tiver sobrado.
function seedConversationsAndGroups() {
    const prof = { email: 'prof@mescla.local', nome: 'Professor' };
    const now = Date.now();
    db.memory.conversations = [
        { id: 'conv_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, aluno: { email: FICA.email, studentId: FICA.id }, instrutor: prof, status: 'aberta', criadaEm: now - 3000, iniciadaPor: 'instrutor', assunto: 'Recado' },
        { id: 'conv_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, aluno: { email: SAI.email, studentId: SAI.id }, instrutor: prof, status: 'aberta', criadaEm: now - 2000, iniciadaPor: 'instrutor', assunto: 'Outro recado' },
    ];
    db.memory.conversationMessages = [
        { id: 'msg_1_aaaaaa', schemaVersion: 1, conversationId: 'conv_2_bbbbbb', autor: 'aluno', autorEmail: SAI.email, texto: 'Oi, professor', criadaEm: now - 1500 },
    ];
    db.memory.classGroups = [
        { id: 'grp_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, nome: 'Grupo A', conjunto: 'Projeto', membros: [{ email: FICA.email, studentId: FICA.id }] },
        { id: 'grp_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, nome: 'Grupo B', conjunto: 'Projeto', membros: [{ email: SAI.email, studentId: SAI.id }] },
    ];
}
const memoryDump = () => JSON.stringify(db.memory, (key, value) => (typeof value === 'function' ? undefined : value));
const leaksOf = pieces => pieces.filter(piece => memoryDump().includes(piece));

test('[UC-IDENT-004] mesclar não grava o e-mail do duplicado no mergedFrom; anonimizar o que ficou não deixa o e-mail de nenhum dos dois na base', async () => {
    seedConversationsAndGroups();
    assert.equal((await merge(confirmBody())).status, 200);
    const closed = db.memory.conversations.find(item => item.id === 'conv_2_bbbbbb');
    assert.equal(closed.status, 'encerrada');
    assert.deepEqual(closed.mergedFrom.map(entry => entry.studentId), [SAI.id]);
    const group = db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb');
    assert.deepEqual(group.mergedFrom.map(entry => entry.studentId), [SAI.id]);
    const joined = db.memory.assignmentSubmissions.find(item => Array.isArray(item.mergedFrom));
    assert.ok(joined, 'a entrega dos dois na mesma tarefa virou uma só');
    for (const record of [closed, group, joined]) {
        assert.equal(JSON.stringify(record.mergedFrom).includes(SAI.email), false, `mergedFrom de ${record.id} sem o e-mail do duplicado`);
    }

    // Um mergedFrom gravado antes desta correção (com o e-mail) também sai no anonimizar.
    group.mergedFrom.push({ studentEmail: SAI.email, studentId: SAI.id, at: 1 });
    await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo', reason: 'Saiu da escola' });
    const res = await admin(request(app).post('/api/admin/students/anonymize')).send({ email: FICA.email, confirm: 'ANONIMIZAR', reason: 'Pedido do responsável' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(leaksOf([SAI.email, FICA.email]), [], 'nenhum e-mail dos dois na base inteira');
    assert.equal(db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb').mergedFrom[1].studentEmail, null);
});

test('[UC-IDENT-004] apagar de vez o que ficou (ou o duplicado sozinho) não deixa o e-mail do duplicado na base', async () => {
    seedConversationsAndGroups();
    assert.equal((await merge(confirmBody())).status, 200);
    db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb').mergedFrom.push({ studentEmail: SAI.email, studentId: SAI.id, at: 1 });
    const purgeSai = await admin(request(app).post('/api/admin/students/purge')).send({ email: SAI.email, confirm: 'APAGAR', reason: 'Duplicado sem uso' });
    assert.equal(purgeSai.status, 200, JSON.stringify(purgeSai.body));
    assert.deepEqual(leaksOf([SAI.email]), [], 'o e-mail do duplicado apagado sozinho não fica');
    assert.ok(findStudent(FICA.email), 'o que ficou continua');

    seed();
    seedConversationsAndGroups();
    assert.equal((await merge(confirmBody())).status, 200);
    db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb').mergedFrom.push({ studentEmail: SAI.email, studentId: SAI.id, at: 1 });
    await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo' });
    const purgeFica = await admin(request(app).post('/api/admin/students/purge')).send({ email: FICA.email, confirm: 'APAGAR', reason: 'Pedido do responsável' });
    assert.equal(purgeFica.status, 200, JSON.stringify(purgeFica.body));
    assert.deepEqual(leaksOf([SAI.email, FICA.email]), [], 'nenhum e-mail dos dois na base inteira');
    assert.ok(db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb'), 'o grupo da turma continua');
});

// Regressão (C22, rodada 3 de ajuste): os handlers do ciclo de vida recebiam o contexto
// só com o cadastro que ficou; a conversa e o certificado que vieram do duplicado (ou que
// o citam) guardavam o nome e a matrícula dele depois de anonimizar o que ficou.
function seedNamedDuplicate() {
    const sai = findStudent(SAI.email);
    sai.name = 'João Martins';
    sai.nomeSocial = 'Joãozinho Martins';
    sai.matricula = '2026-TI-010';
    const prof = { email: 'prof@mescla.local', nome: 'Professor' };
    const now = Date.now();
    db.memory.conversations = [
        { id: 'conv_3_cccccc', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, aluno: { email: SAI.email, studentId: SAI.id }, instrutor: prof, status: 'encerrada', criadaEm: now - 4000, iniciadaPor: 'instrutor', assunto: 'Recado para João Martins', motivoEncerramento: 'Respondido ao Joãozinho' },
    ];
    db.memory.conversationMessages = [
        { id: 'msg_3_cccccc', schemaVersion: 1, conversationId: 'conv_3_cccccc', autor: 'instrutor', autorEmail: prof.email, texto: 'João Martins, sua matrícula 2026-TI-010 está certa?', criadaEm: now - 3500 },
        { id: 'msg_4_cccccc', schemaVersion: 1, conversationId: 'conv_3_cccccc', autor: 'aluno', autorEmail: SAI.email, texto: 'Está sim', criadaEm: now - 3000 },
    ];
    db.memory.certificates = [
        {
            id: 'cert-novo-sai', schemaVersion: 2, studentId: SAI.id, studentEmail: SAI.email, courseId: COURSE, studentClass: CLASS2, status: 'Emitido', code: 'IC-AAAA-BBBB-CCCC',
            nomeImpresso: 'João Martins', textoImpresso: 'Certificamos que João Martins (matrícula 2026-TI-010) concluiu o curso.',
            elegibilidade: { elegivel: false, motivos: ['frequencia'], ignorada: true, justificativa: 'Joãozinho Martins apresentou atestado' },
        },
        {
            id: 'cert-novo-fica', schemaVersion: 2, studentId: FICA.id, studentEmail: FICA.email, courseId: COURSE, studentClass: CLASS, status: 'Emitido', code: 'IC-DDDD-EEEE-FFFF',
            nomeImpresso: FICA.name, textoImpresso: `Certificamos que ${FICA.name} concluiu o curso.`,
            elegibilidade: { elegivel: false, motivos: ['frequencia'], ignorada: true, justificativa: 'Faltas do outro cadastro (João Martins, 2026-TI-010) já abonadas' },
        },
    ];
}

test('[UC-IDENT-004] anonimizar o que ficou tira das conversas e dos certificados o nome, o nome social e a matrícula do duplicado', async () => {
    seedNamedDuplicate();
    assert.equal((await merge(confirmBody())).status, 200);
    assert.ok(leaksOf(['João Martins', '2026-TI-010']).length > 0, 'antes de anonimizar, o texto cita o duplicado');
    await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo', reason: 'Saiu da escola' });
    const res = await admin(request(app).post('/api/admin/students/anonymize')).send({ email: FICA.email, confirm: 'ANONIMIZAR', reason: 'Pedido do responsável' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const conversation = JSON.stringify([db.memory.conversations, db.memory.conversationMessages]);
    for (const piece of ['João', 'Joao', 'Martins', 'Joãozinho', '2026-TI-010']) {
        assert.equal(conversation.includes(piece), false, `a conversa ainda cita ${piece}`);
    }
    assert.match(db.memory.conversationMessages.find(item => item.id === 'msg_3_cccccc').texto, /está certa\?/, 'o resto do texto do professor fica');
    // No certificado sai o nome inteiro (como para o próprio cadastro: nome, nome social e
    // nome impresso) e a matrícula.
    const certs = JSON.stringify(db.memory.certificates);
    for (const piece of ['João Martins', 'Joãozinho Martins', '2026-TI-010', FICA.name]) {
        assert.equal(certs.includes(piece), false, `o certificado ainda cita ${piece}`);
    }
    assert.deepEqual(leaksOf(['João Martins', 'Joãozinho', '2026-TI-010', SAI.email, FICA.email]), [], 'nada do duplicado na base inteira');
});

test('[UC-IDENT-004] o contexto dos handlers leva o nome, o nome social e a matrícula dos cadastros mesclados', async () => {
    const studentData = require('../../backend/utils/studentDataHandlers.js');
    seedNamedDuplicate();
    assert.equal((await merge(confirmBody())).status, 200);
    const aluno = studentData.studentDataContext(db.memory, FICA.email);
    assert.deepEqual(aluno.merged.map(item => item.id), [SAI.id]);
    assert.deepEqual([...aluno.names], [FICA.name, 'João Martins', 'Joãozinho Martins']);
    assert.deepEqual([...aluno.matriculas], ['MAT-500', '2026-TI-010']);
    // Sem mesclado: só os do próprio cadastro.
    const outro = studentData.studentDataContext(db.memory, OUTRO.email);
    assert.deepEqual([...outro.names], [OUTRO.name]);
    assert.deepEqual([...outro.matriculas], []);
});

// Regressão (C22, rodada 1 de ajuste): o empate no mesmo dia dependia da ordem da lista
// (o do duplicado ia para antes); a gravação mantém a linha no lugar e o boot lê pela
// ordem do banco, então depois de reiniciar valia o do duplicado e a frequência mudava.
test('[UC-IDENT-004] presença do mesmo dia: o registro do duplicado fica arquivado, e o dia continua o do que fica depois de reiniciar ou com a lista em outra ordem', async () => {
    const attendance = require('../../backend/utils/attendance.js');
    const { classAttendanceByEmail } = require('../../backend/utils/gradebook.js');
    // Chamada do professor no mesmo dia para os dois (mesma origem): o que fica presente,
    // o duplicado com falta. Mais um dia em que o que fica teve falta.
    Object.assign(db.memory.attendance.find(item => item.id === 'att-fica-1'), { origin: 'chamada', aulas: [{ ordem: 1, status: 'presente' }, { ordem: 2, status: 'presente' }] });
    Object.assign(db.memory.attendance.find(item => item.id === 'att-sai-1'), { origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }, { ordem: 2, status: 'falta' }], justificativa: null });
    db.memory.attendance.push({ id: 'att-fica-2', studentEmail: FICA.email, studentClass: CLASS, courseId: COURSE, date: '2026-03-04', origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] });
    await db.save();
    const freqOfFica = memory => classAttendanceByEmail(memory, { courseId: COURSE, studentClass: CLASS }).get(FICA.email).stats;
    const before = freqOfFica(db.memory);
    assert.deepEqual([before.presentes, before.faltasContam], [2, 1]);

    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.match(pv.body.conflitos.find(item => item.tipo === 'presenca_no_mesmo_dia').mensagem, /no empate, o do cadastro que fica; o outro fica guardado, fora da frequência/);
    assert.equal((await merge(confirmBody())).status, 200);
    const sai1 = db.memory.attendance.find(item => item.id === 'att-sai-1');
    assert.equal(sai1.archived, true);
    assert.equal(sai1.studentEmail, FICA.email);
    assert.equal(JSON.stringify(sai1.mergedFrom).includes(SAI.email), false, 'mergedFrom sem o e-mail do duplicado');
    // Na memória: o dia do duplicado (03/03) passa a contar; o do mesmo dia não.
    const after = freqOfFica(db.memory);
    assert.deepEqual([after.presentes, after.faltasContam], [3, 1]);
    // Com a lista em outra ordem (o duplicado por último), o resultado é o mesmo.
    const reversed = { ...db.memory, attendance: [...db.memory.attendance].reverse() };
    assert.deepEqual(freqOfFica(reversed), after);
    const day = db.memory.attendance.filter(item => item.studentEmail === FICA.email && item.date === '2026-03-02');
    assert.equal(attendance.effectiveDayRecord(day).id, 'att-fica-1');
    assert.equal(attendance.effectiveDayRecord([...day].reverse()).id, 'att-fica-1');
    // Depois de reiniciar: o que o banco devolve (na ordem das linhas gravadas) dá a mesma
    // frequência, e o registro do duplicado continua arquivado.
    const stored = await db.readStoredData();
    assert.equal(stored.memory.attendance.find(item => item.id === 'att-sai-1').archived, true);
    assert.deepEqual(freqOfFica(stored.memory), after);

    // A Chamada do dia não mostra o arquivado e, ao ser regravada, não o apaga.
    const roster = await admin(request(app).get(`/api/admin/attendance/roster?studentClass=${CLASS}&courseId=${COURSE}&date=2026-03-02`));
    assert.equal(roster.status, 200, JSON.stringify(roster.body));
    const row = roster.body.roster.find(item => item.email === FICA.email);
    assert.deepEqual(row.aulas.map(item => item.status), ['presente', 'presente']);
    const saved = await admin(request(app).post('/api/admin/attendance/bulk')).send({ studentClass: CLASS, courseId: COURSE, date: '2026-03-02', concluida: true, entries: [{ email: FICA.email, aulas: [{ ordem: 1, status: 'presente' }, { ordem: 2, status: 'falta' }] }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.ok(db.memory.attendance.find(item => item.id === 'att-sai-1' && item.archived === true), 'o arquivado continua guardado');
    assert.equal(db.memory.attendance.some(item => item.id === 'att-fica-1'), false, 'o do dia foi regravado pela chamada');
    const regravado = freqOfFica(db.memory);
    assert.deepEqual([regravado.presentes, regravado.faltasContam], [2, 2]);
    // A exportação traz o arquivado marcado como fora da frequência.
    const csv = await admin(request(app).get(`/api/admin/attendance/export?studentClass=${CLASS}&courseId=${COURSE}`));
    assert.equal(csv.status, 200);
    assert.match(csv.text, /Sim: registro do cadastro mesclado/);
    // A ficha (calendário do mês) não marca o dia pelo arquivado.
    const month = await admin(request(app).get(`/api/admin/student/attendance?email=${encodeURIComponent(FICA.email)}&month=2026-03`));
    assert.equal(month.body.days['2026-03-02'], 'chamada');
});

// Regressão (C22, rodada 2 de ajuste, leve): o registro antigo sem curso de um e o
// registro com curso do outro, na mesma turma e data, não eram o mesmo dia para a
// mesclagem (a chave tem o curso), e os dois contavam na frequência depois dela.
test('[UC-IDENT-004] presença antiga sem curso no mesmo dia e turma de um registro do outro: é o mesmo dia e conta uma vez só', async () => {
    const attendance = require('../../backend/utils/attendance.js');
    const day = (id, email, date, origin, status, extra = {}) => ({ id, studentEmail: email, studentClass: CLASS, date, status, origin, aulas: [{ ordem: 1, status }], ...extra });
    db.memory.attendance = [
        // Empate de peso: o do duplicado, antigo e sem curso, fica arquivado.
        day('f-1', FICA.email, '2026-03-05', 'chamada', 'presente', { courseId: COURSE }),
        day('s-1', SAI.email, '2026-03-05', 'chamada', 'falta'),
        // O do duplicado, antigo e sem curso, vale (chamada > login) e ganha o curso.
        day('f-2', FICA.email, '2026-03-06', 'login', 'presente', { courseId: COURSE }),
        day('s-2', SAI.email, '2026-03-06', 'chamada', 'falta'),
        // O antigo sem curso é o do que fica, e o do duplicado vale: o do que fica ganha o curso.
        day('f-3', FICA.email, '2026-03-09', 'login', 'presente'),
        day('s-3', SAI.email, '2026-03-09', 'chamada', 'presente', { courseId: COURSE }),
        // Sem par no outro cadastro: fica como estava.
        day('s-4', SAI.email, '2026-03-10', 'chamada', 'presente'),
    ];
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    assert.match(pv.body.conflitos.find(item => item.tipo === 'presenca_no_mesmo_dia').mensagem, /Em 3 dias/);
    assert.equal((await merge(confirmBody())).status, 200);
    const byId = Object.fromEntries(db.memory.attendance.map(record => [record.id, record]));
    assert.equal(byId['s-1'].archived, true);
    assert.equal(byId['s-1'].courseId, COURSE);
    assert.equal(byId['s-2'].archived, undefined);
    assert.equal(byId['s-2'].courseId, COURSE);
    assert.equal(byId['f-3'].courseId, COURSE);
    assert.equal(byId['s-4'].courseId, undefined, 'registro sem par não ganha curso');
    const mine = db.memory.attendance.filter(record => record.studentEmail === FICA.email);
    const counted = attendance.dedupeByDate(mine).map(record => record.id).sort();
    assert.deepEqual(counted, ['f-1', 's-2', 's-3', 's-4'], 'um registro por dia');
    assert.deepEqual(attendance.dedupeByDate([...mine].reverse()).map(record => record.id).sort(), counted, 'em qualquer ordem');
    assert.equal(attendance.computeAttendanceStats(attendance.dedupeByDate(mine)).totalAulas, 4);
});

// Regressão (C22, rodada 2 de ajuste, leve): com o que fica sem e-mail e o que sai com
// e-mail de verdade, o e-mail ficava preso no cadastro mesclado sem aviso na prévia.
test('[UC-IDENT-004] o que fica sem e-mail e o que sai com e-mail: a prévia avisa para usar "Trocar"', async () => {
    const studentIdentity = require('../../backend/utils/studentIdentity.js');
    const ficaRecord = db.memory.students.find(item => item.id === FICA.id);
    ficaRecord.email = studentIdentity.placeholderEmail(FICA.id);
    ficaRecord.semEmail = true;
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    const warning = pv.body.conflitos.find(item => item.tipo === 'email_no_cadastro_que_sai');
    assert.ok(warning, JSON.stringify(pv.body.conflitos));
    assert.equal(warning.bloqueia, false);
    assert.match(warning.mensagem, new RegExp(SAI.email.replace(/\./g, '\\.')));
    assert.match(warning.mensagem, /Trocar/);
    assert.equal(warning.mensagem.includes('sem-email.invalid'), false, 'nunca o e-mail interno');
    const swapped = await preview({ keepId: SAI.id, mergeId: FICA.id });
    assert.equal(swapped.body.conflitos.some(item => item.tipo === 'email_no_cadastro_que_sai'), false, 'com o e-mail no que fica, sem aviso');
    seed();
    const both = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(both.body.conflitos.some(item => item.tipo === 'email_no_cadastro_que_sai'), false, 'os dois com e-mail, sem aviso');
});

test('[UC-IDENT-004] presença do mesmo dia na turma encerrada: o empate não bloqueia; o registro do duplicado de peso maior, com outra marcação, bloqueia', async () => {
    db.memory.classes.find(item => item.name === CLASS).encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    // Sem as notas, as tarefas e o dia só do duplicado, que mudariam (o portão deles tem o
    // próprio teste).
    db.memory.submissions = db.memory.submissions.filter(item => item.id !== 'sub-sai-1' && item.id !== 'sub-sai-2');
    db.memory.assignmentSubmissions = db.memory.assignmentSubmissions.filter(item => item.studentEmail !== SAI.email);
    db.memory.attendance = db.memory.attendance.filter(item => item.id !== 'att-sai-2');
    Object.assign(db.memory.attendance.find(item => item.id === 'att-fica-1'), { origin: 'chamada', aulas: [{ ordem: 1, status: 'presente' }] });
    Object.assign(db.memory.attendance.find(item => item.id === 'att-sai-1'), { origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] });
    // A ordem da lista não muda a decisão.
    for (const order of ['fica-primeiro', 'sai-primeiro']) {
        if (order === 'sai-primeiro') db.memory.attendance.reverse();
        const res = await preview({ keepId: FICA.id, mergeId: SAI.id });
        assert.equal(res.status, 200);
        assert.equal(res.body.conflitos.some(item => item.tipo === 'presenca_turma_encerrada'), false, order);
        assert.equal(res.body.bloqueado, false, JSON.stringify(res.body.conflitos));
    }
    // Do que fica, só a presença do login (peso menor): a chamada do duplicado passa a valer.
    Object.assign(db.memory.attendance.find(item => item.id === 'att-fica-1'), { origin: 'login' });
    const blocked = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.deepEqual(blocked.body.conflitos.filter(item => item.bloqueia).map(item => item.tipo), ['presenca_turma_encerrada']);
    // Mesma marcação: nada muda, não bloqueia.
    db.memory.attendance.find(item => item.id === 'att-sai-1').aulas = [{ ordem: 1, status: 'presente' }];
    db.memory.attendance.find(item => item.id === 'att-fica-1').aulas = [{ ordem: 1, status: 'presente' }];
    assert.equal((await preview({ keepId: FICA.id, mergeId: SAI.id })).body.bloqueado, false);
});

test('[UC-IDENT-004] pedidos de matrícula do duplicado: o pendente passa para o que fica; o de curso que ele já tem fica cancelado; o mesclado não é aprovado', async () => {
    db.memory.courses.push({ id: 'curso-dois', name: 'Curso dois', structure: [] });
    db.memory.classes.push({ name: 'D1', courseId: 'curso-dois', period: 'Noite', registrationEnabled: true });
    findStudent(SAI.email).enrollmentRequests = [
        { id: 'enr-novo', courseId: 'curso-dois', requestedClassName: 'D1', status: 'pending', createdAt: Date.now() - DAY },
        { id: 'enr-repetido', courseId: COURSE, requestedClassName: CLASS, status: 'pending', createdAt: Date.now() - DAY },
        { id: 'enr-antigo', courseId: COURSE, requestedClassName: CLASS, status: 'rejected', rejectionReason: 'Turma cheia', createdAt: Date.now() - 9 * DAY },
    ];
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.match(pv.body.conflitos.find(item => item.tipo === 'pedido_de_matricula').mensagem, /Curso dois/);
    assert.match(pv.body.conflitos.find(item => item.tipo === 'pedido_de_matricula_cancelado').mensagem, /Curso da mesclagem/);
    assert.equal(pv.body.bloqueado, false);
    const res = await merge(confirmBody());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const fica = findStudent(FICA.email);
    const byId = Object.fromEntries(fica.enrollmentRequests.map(item => [item.id, item]));
    assert.equal(byId['enr-novo'].status, 'pending');
    assert.equal(byId['enr-repetido'].status, 'cancelled');
    assert.equal(byId['enr-repetido'].cancelReason, studentMerge.MERGED_REQUEST_CANCEL_REASON);
    assert.equal(byId['enr-antigo'].status, 'rejected', 'o histórico passa como estava');
    assert.ok(Object.values(byId).every(item => item.mergedFrom[0].studentId === SAI.id && !JSON.stringify(item.mergedFrom).includes(SAI.email)));
    assert.deepEqual(findStudent(SAI.email).enrollmentRequests, []);
    // A lista da Secretaria mostra o pedido no que ficou, e aprovar matricula o que ficou.
    const listed = await admin(request(app).get('/api/admin/enrollment-requests'));
    const pending = listed.body.requests.filter(item => item.status === 'pending');
    assert.deepEqual(pending.map(item => [item.id, item.studentEmail]), [['enr-novo', FICA.email]]);
    const approved = await admin(request(app).post('/api/admin/enrollment-requests/enr-novo/approve')).send({ className: 'D1' });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.ok(findStudent(FICA.email).classes.some(item => item.name === 'D1' && item.courseId === 'curso-dois'));
    assert.deepEqual(findStudent(SAI.email).classes, []);
    // Pedido que ficou num cadastro mesclado (dado antigo): aprovar recusa.
    findStudent(SAI.email).enrollmentRequests = [{ id: 'enr-sobra', courseId: 'curso-dois', requestedClassName: 'D1', status: 'pending', createdAt: Date.now() }];
    const refused = await admin(request(app).post('/api/admin/enrollment-requests/enr-sobra/approve')).send({ className: 'D1' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'student_merged');
    assert.deepEqual(findStudent(SAI.email).classes, []);
});

test('[UC-IDENT-004] "Esqueci a senha" com o e-mail do cadastro mesclado vai para o que ficou', async () => {
    assert.equal((await merge(confirmBody())).status, 200);
    const res = await request(app).post('/api/student/recover').send({ email: SAI.email });
    assert.equal(res.status, 200);
    assert.equal(findStudent(SAI.email).recoveryRequested, undefined, 'o mesclado não vira pendência');
    assert.equal(findStudent(FICA.email).recoveryRequested, true);
});

test('[UC-IDENT-004] certificado emitido nos dois no mesmo curso e turma: os dois continuam válidos, o do duplicado arquivado, com aviso na prévia', async () => {
    db.memory.certificates = [
        { id: 'cert-fica', studentEmail: FICA.email, courseId: COURSE, studentClass: CLASS, status: 'Emitido', code: 'CERT-F' },
        { id: 'cert-sai', studentEmail: SAI.email, courseId: COURSE, studentClass: CLASS, status: 'Emitido', code: 'CERT-S' },
        { id: 'cert-sai-cancelado', studentEmail: SAI.email, courseId: COURSE, studentClass: CLASS2, status: 'Cancelado', code: 'CERT-C' },
    ];
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const aviso = pv.body.conflitos.find(item => item.tipo === 'certificado_nos_dois');
    assert.ok(aviso);
    assert.equal(aviso.bloqueia, false);
    assert.match(aviso.mensagem, /cancele na ficha do aluno o que não deve valer/);
    assert.equal((await merge(confirmBody())).status, 200);
    const sai = db.memory.certificates.find(item => item.id === 'cert-sai');
    assert.equal(sai.studentEmail, FICA.email);
    assert.equal(sai.status, 'Emitido', 'o papel impresso continua válido');
    // Regra de colisão do registro (coleção sem versões): o do duplicado fica arquivado,
    // com mergedFrom (rodada 3; antes o arquivamento era desligado), e a ficha mostra.
    assert.equal(sai.archived, true);
    assert.equal(typeof sai.archivedAt, 'number');
    assert.equal(db.memory.certificates.find(item => item.id === 'cert-fica').archived, undefined, 'o do que fica não muda');
    const certificates = require('../../backend/utils/certificates.js');
    assert.equal(certificates.adminCertificateView(db.memory, sai).arquivadoNaMesclagem, true);
    assert.equal(certificates.publicCertificateView(db.memory, sai).valido, true, 'a validação pública continua respondendo válido');
    assert.equal(sai.mergedFrom[0].studentId, SAI.id);
    assert.equal('studentEmail' in sai.mergedFrom[0], false, 'sem o e-mail do duplicado');
    assert.equal(db.memory.certificates.find(item => item.id === 'cert-sai-cancelado').mergedFrom, undefined);
});

test('[UC-IDENT-004] o comprovante de falta que veio do duplicado abre na ficha do que ficou', async () => {
    const fileStore = require('../../backend/utils/storage.js');
    const saiStudent = findStudent(SAI.email);
    const atestados = path.join(fileStore.studentDir(saiStudent), 'atestados');
    fs.mkdirSync(atestados, { recursive: true });
    fs.writeFileSync(path.join(atestados, 'atestado.pdf'), '%PDF-1.4 teste');
    const rel = fileStore.relFromData(path.join(atestados, 'atestado.pdf'));
    Object.assign(db.memory.attendance.find(item => item.id === 'att-sai-2'), { aulas: [{ ordem: 1, status: 'justificada' }], justificativa: { tipo: 'atestado', abonado: true, arquivo: rel } });
    const url = file => `/api/admin/attendance/justification-file?studentEmail=${encodeURIComponent(FICA.email)}&file=${encodeURIComponent(file)}`;
    assert.equal((await admin(request(app).get(url(rel)))).status, 403, 'antes da mesclagem a pasta do outro cadastro não é da Ana');
    assert.equal((await merge(confirmBody())).status, 200);
    const ok = await admin(request(app).get(url(rel)));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await professor(request(app).get(url(rel)))).status, 200, 'o professor da turma também abre');
    // Arquivo da pasta de outro aluno: continua recusado.
    const other = fileStore.relFromData(path.join(fileStore.studentDir(findStudent(OUTRO.email)), 'x.pdf'));
    assert.equal((await admin(request(app).get(url(other)))).status, 403);
});

// Regressão (C22, rodada 2 de ajuste): a rodada 1 liberava o arquivo citado em qualquer
// presença do aluno, mas o caminho (justificativa.arquivo) vem de quem grava a chamada.
// O professor de uma turma citava o atestado de um aluno de outra turma numa presença do
// aluno dele e abria o arquivo (dado de saúde). Agora vale só a pasta do aluno e a dos
// cadastros mesclados nele.
test('[UC-IDENT-004] o professor não abre o atestado de aluno de outra turma citando o caminho na chamada da turma dele', async () => {
    const fileStore = require('../../backend/utils/storage.js');
    const outsider = { id: 'alu_00000000000000c3', name: 'Carla de Outra Turma', email: 'carla@mescla.local', matricula: 'MAT-777', status: 'Ativo', classes: [{ name: CLASS2, courseId: COURSE }], studentClass: CLASS2 };
    db.memory.students.push(outsider);
    const atestados = path.join(fileStore.studentDir(outsider), 'atestados');
    fs.mkdirSync(atestados, { recursive: true });
    fs.writeFileSync(path.join(atestados, '2026-10-01_atestado.pdf'), '%PDF-1.4 atestado da Carla');
    const rel = fileStore.relFromData(path.join(atestados, '2026-10-01_atestado.pdf'));
    const get = (email, file) => professor(request(app).get('/api/admin/attendance/justification-file')).query({ studentEmail: email, file });
    assert.equal((await get(outsider.email, rel)).status, 403, 'aluna fora do escopo do professor');
    assert.equal((await get(FICA.email, rel)).status, 403);
    const save = await professor(request(app).post('/api/admin/attendance/bulk')).send({
        studentClass: CLASS, courseId: COURSE, date: '2026-03-20',
        entries: [{ email: FICA.email, aulas: [{ ordem: 1, status: 'justificada' }], justificativa: { tipo: 'atestado', arquivo: rel, arquivoNome: 'atestado.pdf' } }],
    });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.ok(db.memory.attendance.some(item => item.studentEmail === FICA.email && item.justificativa && item.justificativa.arquivo === rel), 'o caminho ficou citado na presença da Ana');
    const after = await get(FICA.email, rel);
    assert.equal(after.status, 403, 'citar o caminho não libera o arquivo');
    assert.equal((await admin(request(app).get('/api/admin/attendance/justification-file')).query({ studentEmail: FICA.email, file: rel })).status, 403);
});

test('[UC-IDENT-004] corpo da prévia e da mesclagem conferido por schema (tipo e tamanho)', async () => {
    const wrongType = await preview({ keepId: { id: FICA.id }, mergeId: SAI.id });
    assert.equal(wrongType.status, 400);
    assert.equal(wrongType.body.field, 'keepId');
    const tooLong = await merge(confirmBody({ reason: 'x'.repeat(501) }));
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.body.field, 'reason');
    const list = await admin(request(app).post('/api/admin/students/merge')).send([FICA.id, SAI.id]);
    assert.equal(list.status, 400);
    assert.equal(findStudent(SAI.email).mergedInto, undefined);
});

// Regressão (J4, leve do C22): telefone, telefone do responsável e responsável do duplicado
// não passavam (só a data de nascimento), a prévia não avisava e o relatório "Responsáveis
// a avisar" ficava sem o contato. Agora passam quando o que fica não tem, com aviso; quando
// os dois têm e são diferentes, continua o do que fica, com aviso. O responsável vai
// inteiro, nunca misturado com o do que fica.
test('[UC-IDENT-004] telefone e responsável do duplicado passam quando o que fica não tem, com aviso; diferentes, fica o do que fica', async () => {
    const guardianNotice = require('../../backend/utils/guardianNotice.js');
    const guardian = { name: 'Marta Souza', phone: '(11) 97777-2222', email: 'marta@familia.local', parentesco: 'Mãe', observacao: '' };
    Object.assign(findStudent(SAI.email), { guardianPhone: '(11) 96666-3333', guardian: { ...guardian } });
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    const tipos = pv.body.conflitos.map(item => item.tipo);
    for (const tipo of ['phone_passa', 'guardianPhone_passa', 'responsavel_passa']) assert.ok(tipos.includes(tipo), `${tipo}: ${tipos.join(', ')}`);
    assert.equal(pv.body.conflitos.filter(item => /passa/.test(item.tipo)).some(item => item.bloqueia), false);
    assert.match(pv.body.conflitos.find(item => item.tipo === 'responsavel_passa').mensagem, /Marta Souza/);
    assert.equal((await merge(confirmBody())).status, 200);
    const fica = findStudent(FICA.email);
    assert.equal(fica.phone, '(11) 98888-1234');
    assert.equal(fica.guardianPhone, '(11) 96666-3333');
    assert.deepEqual(fica.guardian, guardian);
    assert.equal(guardianNotice.guardianContactOf(fica).telefone, '(11) 97777-2222', 'o aviso ao responsável acha o contato');
    const entry = db.memory.auditLogs.find(item => item.action === 'student_merged');
    assert.deepEqual(entry.details.camposDoCadastro, ['phone', 'guardianPhone', 'guardian']);

    // Os dois com contato, diferentes: continua o do que fica, com aviso; o responsável
    // não se mistura (o que fica tem só o nome; o telefone do outro não vem).
    seed();
    Object.assign(findStudent(FICA.email), { phone: '(11) 91111-0000', guardian: { name: 'Pedro Lima', phone: '', email: '', parentesco: 'Pai', observacao: '' } });
    Object.assign(findStudent(SAI.email), { guardian: { ...guardian } });
    const both = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const bothTipos = both.body.conflitos.map(item => item.tipo);
    assert.ok(bothTipos.includes('phone_diferente'), bothTipos.join(', '));
    assert.ok(bothTipos.includes('responsavel_diferente'), bothTipos.join(', '));
    assert.equal(bothTipos.includes('responsavel_passa'), false);
    assert.equal((await merge(confirmBody())).status, 200);
    const kept = findStudent(FICA.email);
    assert.equal(kept.phone, '(11) 91111-0000');
    assert.deepEqual(kept.guardian, { name: 'Pedro Lima', phone: '', email: '', parentesco: 'Pai', observacao: '' });

    // Iguais: nada muda, sem aviso.
    seed();
    findStudent(FICA.email).phone = '(11) 98888-1234';
    const quiet = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(quiet.body.conflitos.some(item => /^phone_/.test(item.tipo)), false);
});

// Regressão (J4, leve do C22): presença antiga sem curso numa turma encerrada cujo nome se
// repete em outro curso. attendanceClass devolvia nenhuma turma ("na dúvida, não bloqueia"),
// mas a frequência da turma (classAttendanceByEmail) conta o registro sem curso em todas as
// turmas com aquele nome: a mesclagem passava e mudava a frequência da turma encerrada.
test('[UC-IDENT-004] presença sem curso numa turma encerrada de nome repetido bloqueia a mesclagem', async () => {
    const { classAttendanceByEmail } = require('../../backend/utils/gradebook.js');
    db.memory.courses.push({ id: 'curso-outro', name: 'Outro curso', structure: [] });
    db.memory.classes.push({ name: CLOSED_CLASS, courseId: 'curso-outro', period: 'Noite' });
    const closed = db.memory.classes.find(item => item.name === CLOSED_CLASS && item.courseId === COURSE);
    closed.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    // O que fica estudou na 9ENC do curso da mesclagem (já saiu: está no histórico).
    findStudent(FICA.email).historicoMatriculas = [{ schemaVersion: 1, courseId: COURSE, name: CLOSED_CLASS, ate: '2026-06-30', motivo: 'turma_encerrada' }];
    db.memory.attendance.push(
        { id: 'att-9enc-fica', studentEmail: FICA.email, studentClass: CLOSED_CLASS, courseId: COURSE, date: '2026-05-04', status: 'presente', origin: 'chamada', aulas: [{ ordem: 1, status: 'presente' }] },
        // Registro antigo, sem curso, só do duplicado.
        { id: 'att-9enc-sai', studentEmail: SAI.email, studentClass: CLOSED_CLASS, date: '2026-05-05', status: 'falta', origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] },
    );
    const before = JSON.stringify(classAttendanceByEmail(db.memory, { courseId: COURSE, studentClass: CLOSED_CLASS }).get(FICA.email));
    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    const blocking = pv.body.conflitos.filter(item => item.bloqueia);
    assert.deepEqual(blocking.map(item => item.tipo), ['presenca_turma_encerrada'], JSON.stringify(pv.body.conflitos));
    assert.match(blocking[0].mensagem, /turma 9ENC/);
    const refused = await merge(confirmBody());
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'merge_blocked');
    assert.equal(JSON.stringify(classAttendanceByEmail(db.memory, { courseId: COURSE, studentClass: CLOSED_CLASS }).get(FICA.email)), before);

    // A 9ENC encerrada é só a do outro curso, de que nenhum dos dois é aluno: a do curso
    // deles está aberta e conta o registro; a outra não muda para nenhum dos dois.
    delete closed.encerramento;
    db.memory.classes.find(item => item.name === CLOSED_CLASS && item.courseId === 'curso-outro').encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    const open = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(open.body.conflitos.some(item => item.bloqueia), false, JSON.stringify(open.body.conflitos));
});

// Regressão (J4, rodada de ajuste 1): o mesmo defeito no dia que os dois têm. Os dois
// registros sem curso, no mesmo dia; o do duplicado (chamada, falta) pesa mais que o do que
// fica (login, presente). findClass pegava a primeira 9ENC da lista: com a aberta do outro
// curso antes da encerrada, a mesclagem passava e a frequência da encerrada ia de 100 a 0.
test('[UC-IDENT-004] presença sem curso no mesmo dia, turma encerrada de nome repetido: bloqueia seja qual for a ordem das turmas', async () => {
    const { classAttendanceByEmail } = require('../../backend/utils/gradebook.js');
    db.memory.courses.push({ id: 'curso-outro', name: 'Outro curso', structure: [] });
    const closed = db.memory.classes.find(item => item.name === CLOSED_CLASS && item.courseId === COURSE);
    closed.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    const other = { name: CLOSED_CLASS, courseId: 'curso-outro', period: 'Noite' };
    const history = [{ schemaVersion: 1, courseId: COURSE, name: CLOSED_CLASS, ate: '2026-06-30', motivo: 'turma_encerrada' }];
    findStudent(FICA.email).historicoMatriculas = history.map(item => ({ ...item }));
    findStudent(SAI.email).historicoMatriculas = [...(findStudent(SAI.email).historicoMatriculas || []), ...history.map(item => ({ ...item }))];
    db.memory.attendance.push(
        { id: 'att-9enc-dia-fica', studentEmail: FICA.email, studentClass: CLOSED_CLASS, date: '2026-05-04', status: 'presente', origin: 'login' },
        { id: 'att-9enc-dia-sai', studentEmail: SAI.email, studentClass: CLOSED_CLASS, date: '2026-05-04', status: 'falta', origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] },
    );
    const freq = () => JSON.stringify(classAttendanceByEmail(db.memory, { courseId: COURSE, studentClass: CLOSED_CLASS }).get(FICA.email));
    const before = freq();
    const withoutOther = db.memory.classes.filter(item => item !== closed);
    for (const order of ['encerrada primeiro', 'aberta primeiro']) {
        db.memory.classes = order === 'aberta primeiro' ? [...withoutOther, other, closed] : [...withoutOther, closed, other];
        const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
        const blocking = pv.body.conflitos.filter(item => item.bloqueia);
        assert.deepEqual(blocking.map(item => item.tipo), ['presenca_turma_encerrada'], `${order}: ${JSON.stringify(pv.body.conflitos)}`);
        assert.match(blocking[0].mensagem, /turma 9ENC .*passa a valer o registro do outro cadastro/, order);
        const refused = await merge(confirmBody());
        assert.equal(refused.status, 409, order);
        assert.equal(refused.body.code, 'merge_blocked', order);
        assert.equal(freq(), before, `${order}: a frequência da turma encerrada não muda`);
    }

    // Só a 9ENC do outro curso (de que nenhum dos dois é aluno) encerrada: não bloqueia.
    delete closed.encerramento;
    other.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    const open = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(open.body.conflitos.some(item => item.tipo === 'presenca_turma_encerrada'), false, JSON.stringify(open.body.conflitos));
});

// Regressão (J4, rodada de ajuste 2): o registro sem curso do que fica ganha o curso do
// registro do duplicado no mesmo dia (fill do attendanceMergePlan) e sai da turma encerrada
// de mesmo nome em que contava. 9ENC encerrada no curso deles (o que fica foi aluno dela) e
// 9ENC aberta em outro curso (o duplicado é aluno dela). Duas variantes: o registro do
// duplicado fica arquivado (o do que fica pesa mais) ou passa a valer (pesa mais). Antes a
// mesclagem passava e a frequência da encerrada ia de 100% para nenhum registro.
test('[UC-IDENT-004] presença sem curso que ganharia o curso do outro cadastro sai da turma encerrada de nome repetido: bloqueia', async () => {
    const { classAttendanceByEmail } = require('../../backend/utils/gradebook.js');
    db.memory.courses.push({ id: 'curso-outro', name: 'Outro curso', structure: [] });
    const closed = db.memory.classes.find(item => item.name === CLOSED_CLASS && item.courseId === COURSE);
    closed.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    const other = { name: CLOSED_CLASS, courseId: 'curso-outro', period: 'Noite' };
    db.memory.classes.push(other);
    findStudent(FICA.email).historicoMatriculas = [{ schemaVersion: 1, courseId: COURSE, name: CLOSED_CLASS, ate: '2026-06-30', motivo: 'turma_encerrada' }];
    findStudent(SAI.email).classes.push({ name: CLOSED_CLASS, courseId: 'curso-outro', desde: '2026-02-05' });
    const ficaRecord = { id: 'att-9enc-fill-fica', studentEmail: FICA.email, studentClass: CLOSED_CLASS, date: '2026-05-04', status: 'presente' };
    const saiRecord = { id: 'att-9enc-fill-sai', studentEmail: SAI.email, studentClass: CLOSED_CLASS, courseId: 'curso-outro', date: '2026-05-04', status: 'falta' };
    db.memory.attendance.push(ficaRecord, saiRecord);
    const freq = () => JSON.stringify(classAttendanceByEmail(db.memory, { courseId: COURSE, studentClass: CLOSED_CLASS }).get(FICA.email));
    const variants = {
        'registro do duplicado arquivado': [{ origin: 'chamada', aulas: [{ ordem: 1, status: 'presente' }] }, { origin: 'login', aulas: undefined }],
        'registro do duplicado valendo': [{ origin: 'login', aulas: undefined }, { origin: 'chamada', aulas: [{ ordem: 1, status: 'falta' }] }],
    };
    for (const [label, [ficaExtra, saiExtra]] of Object.entries(variants)) {
        Object.assign(ficaRecord, ficaExtra);
        Object.assign(saiRecord, saiExtra);
        const before = freq();
        assert.match(before, /"frequenciaGeral":100/, label);
        const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
        const blocking = pv.body.conflitos.filter(item => item.bloqueia);
        assert.deepEqual(blocking.map(item => item.tipo), ['presenca_turma_encerrada'], `${label}: ${JSON.stringify(pv.body.conflitos)}`);
        assert.match(blocking[0].mensagem, /turma 9ENC .*registro sem curso do cadastro que fica passa a ser do outro curso/, label);
        const refused = await merge(confirmBody());
        assert.equal(refused.status, 409, label);
        assert.equal(refused.body.code, 'merge_blocked', label);
        assert.equal(freq(), before, `${label}: a frequência da turma encerrada não muda`);
        assert.equal(ficaRecord.courseId, undefined, `${label}: o registro do que fica continua sem curso`);
    }

    // Só a 9ENC do outro curso encerrada, com o registro do duplicado arquivado: o registro
    // do que fica passa a contar nela (não sai de nenhuma encerrada) e o dia dela não muda.
    delete closed.encerramento;
    other.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    Object.assign(ficaRecord, variants['registro do duplicado arquivado'][0]);
    Object.assign(saiRecord, variants['registro do duplicado arquivado'][1]);
    const open = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(open.body.conflitos.some(item => item.tipo === 'presenca_turma_encerrada'), false, JSON.stringify(open.body.conflitos));
});

// Obrigatório da J4 (plano: "no C22, backup criado depois de uma mesclagem passa"), com as
// partes da fase 3 juntas: grupos da turma, conversa, contato com o responsável, histórico
// de matrícula de turma encerrada e anonimização depois. O backup feito em cada momento
// passa no validateBackupData e na prévia da restauração, sem chave repetida.
test('[UC-IDENT-004] mesclar com grupos, conversas, turma encerrada e anonimização: os backups de cada passo passam no validateBackupData', async () => {
    const schema = require('../../backend/utils/backupSchema.js');
    const tables = db.COLLECTION_TABLES.filter(entry => entry.backup !== false && entry.kind !== 'derived');
    const checkNow = label => {
        const data = Object.fromEntries(tables.map(entry => [entry.collection, db.memory[entry.collection]]).filter(([, value]) => value !== undefined));
        const result = schema.validateBackupData(JSON.parse(JSON.stringify(data)), tables);
        assert.ok(result && result.ok !== false, `${label}: ${JSON.stringify(result && (result.errors || result.error))}`);
        assert.equal((result.warnings || []).some(text => /repetid/.test(text)), false, `${label}: ${(result.warnings || []).join(' | ')}`);
    };
    const checkZip = async label => {
        const saved = await backupUtil.createBackup({ origem: 'manual', variante: 'dados' });
        const file = path.join(runtimePaths.BACKUPS_DIR, saved.name);
        const { prepared, preview: restorePreview } = await backupUtil.prepareRestore(file, { keepSource: true, originalName: saved.name });
        try {
            assert.ok(restorePreview, label);
            assert.equal(prepared.warnings.some(text => /repetid/.test(text)), false, `${label}: ${prepared.warnings.join(' | ')}`);
        } finally {
            await backupUtil.discardPrepared(prepared);
        }
    };
    // Turma encerrada no histórico dos dois (não muda nota nem frequência: só aviso).
    const closed = db.memory.classes.find(item => item.name === CLOSED_CLASS);
    closed.encerramento = { em: Date.now() - DAY, data: '2026-06-30' };
    findStudent(FICA.email).historicoMatriculas = [{ schemaVersion: 1, courseId: COURSE, name: CLOSED_CLASS, ate: '2026-06-30', motivo: 'turma_encerrada' }];
    findStudent(SAI.email).historicoMatriculas.push({ schemaVersion: 1, courseId: COURSE, name: CLOSED_CLASS, ate: '2026-06-30', motivo: 'turma_encerrada' });
    // Os dois no mesmo grupo e cada um num grupo; conversa e contato com o responsável do duplicado.
    db.memory.classGroups = [
        { id: 'grp_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, nome: 'Grupo A', conjunto: 'Projeto', membros: [{ email: FICA.email, studentId: FICA.id }, { email: SAI.email, studentId: SAI.id }] },
        { id: 'grp_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, nome: 'Grupo B', conjunto: 'Laboratório', membros: [{ email: SAI.email, studentId: SAI.id }] },
    ];
    db.memory.conversations = [{ id: 'conv_1_cccccc', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, aluno: { email: SAI.email, studentId: SAI.id }, instrutor: { email: 'prof@mescla.local', nome: 'Professor' }, status: 'aberta', criadaEm: Date.now() - DAY, iniciadaPor: 'aluno', assunto: 'Dúvida' }];
    db.memory.conversationMessages = [{ id: 'msg_1_dddddd', schemaVersion: 1, conversationId: 'conv_1_cccccc', autor: 'aluno', autorEmail: SAI.email, texto: 'Professor, tenho uma dúvida.', criadaEm: Date.now() - DAY }];
    db.memory.guardianContacts = [{ id: 'gc_1_eeeeee', schemaVersion: 1, studentEmail: SAI.email, studentId: SAI.id, courseId: COURSE, studentClass: CLASS, motivo: 'faltas', canal: 'telefone', registradoPor: 'prof@mescla.local', registradoEm: Date.now() - DAY }];
    checkNow('antes');

    const pv = await preview({ keepId: FICA.id, mergeId: SAI.id });
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    assert.equal(pv.body.bloqueado, false, JSON.stringify(pv.body.conflitos));
    const res = await merge(confirmBody());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // Grupos: no grupo dos dois, o que fica uma vez só; no grupo do duplicado, o que fica entra.
    const groupA = db.memory.classGroups.find(item => item.id === 'grp_1_aaaaaa');
    const emailsA = groupA.membros.filter(item => !item.archived).map(item => item.email);
    assert.equal(emailsA.filter(email => email === FICA.email).length, 1, JSON.stringify(groupA.membros));
    assert.equal(emailsA.includes(SAI.email), false);
    assert.ok(db.memory.classGroups.find(item => item.id === 'grp_2_bbbbbb').membros.some(item => item.email === FICA.email));
    assert.equal(db.memory.conversations[0].aluno.email, FICA.email);
    assert.equal(db.memory.guardianContacts[0].studentEmail, FICA.email);
    // A turma encerrada do histórico não virou matrícula atual.
    assert.equal(findStudent(FICA.email).classes.some(entry => (entry.name || entry) === CLOSED_CLASS), false);
    checkNow('depois de mesclar');
    await checkZip('backup depois de mesclar');

    // Anonimizar o que ficou (leva junto o mesclado): o backup continua bom.
    assert.equal((await admin(request(app).post('/api/admin/student/bulk-status')).send({ emails: [FICA.email], status: 'Inativo', reason: 'Saiu da escola' })).body.updated, 1);
    const anon = await admin(request(app).post('/api/admin/students/anonymize')).send({ email: FICA.email, confirm: 'ANONIMIZAR', reason: 'Pedido do responsável' });
    assert.equal(anon.status, 200, JSON.stringify(anon.body));
    const dump = JSON.stringify([db.memory.classGroups, db.memory.conversations, db.memory.conversationMessages, db.memory.guardianContacts]);
    for (const piece of [FICA.email, SAI.email, FICA.name, SAI.name]) assert.equal(dump.includes(piece), false, `ainda cita ${piece}`);
    checkNow('depois de anonimizar');
    await checkZip('backup depois de anonimizar');
});
