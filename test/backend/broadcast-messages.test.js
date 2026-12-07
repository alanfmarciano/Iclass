// Mensagens do professor para o aluno durante a prova (backend/utils/broadcastMessages.js):
// saíram do middlewares.js na fase 4 (D2) para o registro de pedidos caber no teto de linhas
// do arquivo (R8), sem mudar a regra. O middlewares.js continua reexportando as duas.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-broadcast-messages-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');

const db = require('../../backend/database.js');
const broadcast = require('../../backend/utils/broadcastMessages.js');
const middlewares = require('../../backend/middlewares.js');

const { studentCanSeeBroadcastMessage, sanitizeBroadcastMessageForStudent } = broadcast;

const CLASSES = [
    { name: '1DES', courseId: 'DES' },
    { name: '1DES', courseId: 'ADM' },
    { name: '2ADM', courseId: 'ADM' },
];
const alice = { email: 'alice@escola.local', classes: [{ name: '1DES', courseId: 'DES' }] };

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('o middlewares.js reexporta as duas funções de utils/broadcastMessages.js (as rotas que importavam de lá continuam iguais)', () => {
    assert.equal(middlewares.studentCanSeeBroadcastMessage, studentCanSeeBroadcastMessage);
    assert.equal(middlewares.sanitizeBroadcastMessageForStudent, sanitizeBroadcastMessageForStudent);
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'backend', 'middlewares.js'), 'utf8');
    assert.equal(/function studentCanSeeBroadcastMessage|function sanitizeBroadcastMessageForStudent/.test(source), false, 'uma definição só');
});

test('mensagem da turma: só o aluno com matrícula aprovada naquela turma (e curso) a vê; a individual, só o destinatário', () => {
    const toClass = { studentClass: '1DES', courseId: 'DES', messageText: 'Faltam 10 min' };
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, toClass, CLASSES), true);
    assert.equal(studentCanSeeBroadcastMessage(alice, 'ALICE@escola.local', { ...toClass, studentClass: ' 1des ' }, CLASSES), true, 'sem diferenciar maiúsculas e espaços');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, courseId: 'ADM' }, CLASSES), false, 'mesma turma de outro curso');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, courseId: undefined }, CLASSES), true, 'mensagem sem curso vale para a turma');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, studentClass: '2ADM', courseId: 'ADM' }, CLASSES), false, 'outra turma');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, adminDeleted: true }, CLASSES), false, 'excluída pelo professor');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, studentClass: '' }, CLASSES), false, 'sem turma');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, targetEmail: 'bruno@escola.local' }, CLASSES), false, 'individual de outro aluno');
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { ...toClass, targetEmail: ' Alice@Escola.local ' }, CLASSES), true, 'individual para ela');
    assert.equal(studentCanSeeBroadcastMessage(alice, '', { ...toClass, targetEmail: 'alice@escola.local' }, CLASSES), true, 'sem e-mail no pedido, vale o do cadastro');
    const pending = { email: 'novo@escola.local', classes: [], studentClass: '1DES', courseId: 'DES' };
    assert.equal(studentCanSeeBroadcastMessage(pending, pending.email, toClass, CLASSES), false, 'autocadastro pendente não lê as mensagens da turma');
    assert.equal(studentCanSeeBroadcastMessage(null, alice.email, toClass, CLASSES), false);
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, null, CLASSES), false);
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, toClass, null), false, 'sem turmas');
});

test('sem a lista de turmas, vale a do banco', async () => {
    await db.init();
    db.memory.classes = [{ name: '1DES', courseId: 'DES' }];
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { studentClass: '1DES', courseId: 'DES' }), true);
    db.memory.classes = [];
    assert.equal(studentCanSeeBroadcastMessage(alice, alice.email, { studentClass: '1DES', courseId: 'DES' }), false);
});

test('o aluno recebe o texto e o contexto da prova, sem quem confirmou a leitura nem o histórico do professor', () => {
    const message = {
        id: 'm1',
        studentClass: '1DES',
        courseId: 'DES',
        examKey: 'Prova_1',
        applicationId: 'app-1',
        targetEmail: 'ALICE@escola.local',
        messageText: 'Confira a questão 3',
        timestamp: 1765000000000,
        createdAt: '2026-12-07T10:00:00.000Z',
        status: 'sent',
        acknowledgedBy: ['bruno@escola.local', 'alice@escola.local'],
        adminDeleted: false,
        deletedBy: ['professor@escola.local'],
    };
    assert.deepEqual(sanitizeBroadcastMessageForStudent(message, ' Alice@Escola.local '), {
        id: 'm1',
        studentClass: '1DES',
        courseId: 'DES',
        examKey: 'Prova_1',
        applicationId: 'app-1',
        targetEmail: 'alice@escola.local',
        messageText: 'Confira a questão 3',
        timestamp: 1765000000000,
        createdAt: '2026-12-07T10:00:00.000Z',
        status: 'sent',
        acknowledged: true,
    });
    assert.deepEqual(sanitizeBroadcastMessageForStudent({ id: 'm2' }, 'bruno@escola.local'), {
        id: 'm2',
        studentClass: null,
        courseId: null,
        examKey: null,
        applicationId: null,
        targetEmail: null,
        messageText: '',
        timestamp: null,
        createdAt: null,
        status: 'pending',
        acknowledged: false,
    });
});
