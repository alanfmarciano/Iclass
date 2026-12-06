// Certificado no servidor (fase 3, B16 / P4-S11, FUN-07; D11 a D14 do P4). Cada teste
// falha no código de antes: o código saía de Math.random, a emissão não conferia o aluno
// nem requisito, não havia fotografia, documento, validação pública nem "Meus
// certificados", o cancelamento não tinha motivo e apagar o aluno levava o certificado.
// [UC-CERT-001] código IC-XXXX-XXXX-XXXX de crypto (10 000 sem repetir), leitura do que a
//   pessoa digita, emissão com fotografia e auditoria, 404 sem aluno, 400 sem matrícula,
//   409 already_issued, cancelamento com motivo (409 already_revoked) e as rotas antigas
//   da tela em cache.
// [UC-CERT-002] requisitos (D13): curso não concluído, frequência abaixo da mínima,
//   critérios do P2 sem "Aprovado", turma encerrada, "emitir mesmo assim" com
//   justificativa, curso que não emite, carga horária que o modelo pede, lote (simular e
//   confirmar com loteId), escopo da Secretaria e o professor fora.
// [UC-CERT-003] validação pública sem login: só o que está impresso e a situação, código
//   digitado de outro jeito, 400, 404, cancelado, formato antigo e 429 na 31ª consulta.
// [UC-CERT-004] ciclo de vida: anonimizar troca o nome impresso pelo pseudônimo; apagar de
//   vez mantém o certificado sem dado pessoal e a validação responde sem nome; o boot não
//   reescreve o certificado antigo.
// [UC-CERT-005] documento (fotografia, modelo, validação e QR), modelo da Identidade
//   visual, certificado antigo com "Gerar documento", Meus certificados do aluno e a
//   configuração do certificado no curso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-certificados-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const certificates = require('../../backend/utils/certificates.js');
const rateLimit = require('../../backend/utils/rateLimit.js');
const studentIdentity = require('../../backend/utils/studentIdentity.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createStudentSession } = require('../../backend/utils/authSessions.js');

const COURSE = 'curso-cert';
const OTHER_COURSE = 'curso-cert-b';
const ADMIN = 'admin@cert.local';
const PROF = 'prof@cert.local';
const SEC = 'sec@cert.local';
const SEC_OTHER = 'sec2@cert.local';
const ANA = 'ana@cert.local';
const BRUNO = 'bruno@cert.local';
const CARLA = 'carla@cert.local';
const DANI = 'dani@cert.local';
const tokens = { admin: 'tok-admin-cert', prof: 'tok-prof-cert', sec: 'tok-sec-cert', sec2: 'tok-sec2-cert' };
let app;

const as = (who, req) => req.set('x-admin-session', tokens[who]);
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const asStudent = (email, req) => req.set('x-session-token', createStudentSession(db.memory, email));
const student = email => db.memory.students.find(item => item.email === email);

function att(id, email, date, status) {
    return { id, studentEmail: email, studentClass: '1DES', courseId: COURSE, date, origin: 'chamada', concluida: true, aulas: [{ ordem: 1, status }], markedBy: PROF, timestamp: Date.parse(`${date}T12:00:00Z`) };
}

function seed() {
    const now = Date.now();
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo' } };
    db.memory.admins = [
        { email: ADMIN, name: 'Administração', role: 'admin', password: db.hashPassword('x') },
        { email: PROF, name: 'Professora', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1DES' }] },
        { email: SEC, name: 'Secretaria', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: ['escola_c'] },
        { email: SEC_OTHER, name: 'Secretaria B', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: ['escola_b'] },
    ];
    db.memory.adminSessions = Object.fromEntries(Object.entries({ admin: ADMIN, prof: PROF, sec: SEC, sec2: SEC_OTHER })
        .map(([who, email]) => [tokens[who], { email, createdAt: now, lastSeen: now }]));
    db.memory.schools = [
        { id: 'escola_c', name: 'Escola Técnica C', info: { tradeName: 'Escola Técnica Central', cityState: 'Recife/PE', directorName: 'Maria Diretora', directorRole: 'Diretora', signatureUrl: '/uploads/assinatura.png' }, branding: {} },
        { id: 'escola_b', name: 'Escola B', info: {}, branding: {} },
    ];
    db.memory.branding = {};
    db.memory.courses = [
        { id: COURSE, name: 'Desenvolvimento de Sistemas', schoolId: 'escola_c', structure: [], certificado: { cargaHoraria: 1200 } },
        { id: OTHER_COURSE, name: 'Redes', schoolId: 'escola_c', structure: [], disciplinas: [{ id: 'R1', nome: 'Redes I', cargaHoraria: 40 }, { id: 'R2', nome: 'Redes II', cargaHoraria: 60 }] },
    ];
    db.memory.classes = [
        { name: '1DES', courseId: COURSE, period: 'Manhã' },
        { name: '2DES', courseId: COURSE, period: 'Tarde' },
        { name: '1RED', courseId: OTHER_COURSE, period: 'Noite' },
    ];
    db.memory.students = [
        // Ana: concluiu (regra antiga), nome social no certificado.
        { id: 'alu_00000000000000a1', name: 'Ana Souza', nomeSocial: 'Aninha Souza', email: ANA, matricula: 'MAT-1', status: 'Concluído', password: db.hashPassword('x'), classes: [{ name: '1DES', courseId: COURSE, desde: '2026-02-01' }] },
        // Bruno: ainda cursando, turma aberta.
        { id: 'alu_00000000000000b2', name: 'Bruno Lima', email: BRUNO, status: 'Ativo', password: db.hashPassword('x'), classes: [{ name: '1DES', courseId: COURSE }] },
        // Carla: concluiu, mas com 25% de frequência.
        { id: 'alu_00000000000000c3', name: 'Carla Dias', email: CARLA, status: 'Concluído', password: db.hashPassword('x'), classes: [{ name: '1DES', courseId: COURSE }] },
        // Dani: de outra turma do mesmo curso.
        { id: 'alu_00000000000000d4', name: 'Dani Reis', email: DANI, status: 'Concluído', password: db.hashPassword('x'), classes: [{ name: '2DES', courseId: COURSE }] },
    ];
    db.memory.attendance = [
        att('a1', ANA, '2026-03-02', 'presente'),
        att('a2', ANA, '2026-03-03', 'presente'),
        att('c1', CARLA, '2026-03-02', 'presente'),
        att('c2', CARLA, '2026-03-03', 'falta'),
        att('c3', CARLA, '2026-03-04', 'falta'),
        att('c4', CARLA, '2026-03-05', 'falta'),
    ];
    db.memory.submissions = [];
    db.memory.certificates = [];
    db.memory.auditLogs = [];
    rateLimit.resetForTests();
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

const issue = (who, payload) => as(who, request(app).post('/api/admin/certificates/issue')).send({ courseId: COURSE, studentClass: '1DES', ...payload });
const validate = code => request(app).get(`/api/public/certificates/${encodeURIComponent(code)}`);

test('[UC-CERT-001] código: IC + 12 caracteres Crockford de crypto, 10 000 sem repetir, e a leitura do que a pessoa digita', () => {
    const seen = new Set();
    for (let i = 0; i < 10000; i++) {
        const code = certificates.newCertificateCode({ certificates: [] });
        assert.match(code, certificates.CODE_PATTERN);
        seen.add(code);
    }
    assert.equal(seen.size, 10000);
    // Sem I, L, O e U (não se confundem com 1 e 0 no papel).
    seen.forEach(code => assert.ok(!/[ILOU]/.test(code.slice(3)), code));
    assert.equal(certificates.normalizeCertificateCode('ic-7k3m q9xw-2hda'), 'IC-7K3M-Q9XW-2HDA');
    assert.equal(certificates.normalizeCertificateCode('IC7K3MQ9XW2HDA'), 'IC-7K3M-Q9XW-2HDA');
    assert.equal(certificates.normalizeCertificateCode('IC-OOOO-LLLL-IIII'), 'IC-0000-1111-1111');
    assert.equal(certificates.normalizeCertificateCode('cert-f3f9-mv9uk942'), 'CERT-F3F9-MV9UK942');
    ['', 'IC-UUUU-0000-0000', 'IC-123', 'XYZ-1234', '<script>', 'IC-7K3M-Q9XW-2HDA-0000'].forEach(value => assert.equal(certificates.normalizeCertificateCode(value), null, value));
    // A regressão do FUN-07: nada de Math.random no código do certificado (as rotas da tela
    // antiga saíram do admin.js para routes/adminCertificates.js na F1b).
    const adminSource = fs.readFileSync(path.join(__dirname, '../../backend/routes/adminCertificates.js'), 'utf8');
    assert.ok(!/CERT-'\s*\+\s*Math\.random/.test(adminSource));
    const moduleSource = fs.readFileSync(path.join(__dirname, '../../backend/utils/certificates.js'), 'utf8');
    assert.ok(!/Math\.random/.test(moduleSource));
});

test('[UC-CERT-001] emitir: fotografia do que vai impresso, auditoria, 404 sem aluno, 400 sem matrícula, 409 repetido', async () => {
    const res = await issue('admin', { email: ANA, dataConclusao: '2026-11-20' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const view = res.body.certificado;
    assert.match(view.codigo, certificates.CODE_PATTERN);
    assert.equal(view.situacao, 'Emitido');
    assert.equal(view.nome, 'Aninha Souza', 'o nome social vai impresso');
    const stored = db.memory.certificates[0];
    assert.equal(stored.schemaVersion, 2);
    assert.equal(stored.studentId, 'alu_00000000000000a1');
    assert.equal(stored.studentEmail, ANA);
    assert.equal(stored.studentClass, '1DES');
    assert.equal(stored.cargaHoraria, 1200, 'a carga horária da configuração do curso');
    assert.equal(stored.dataInicio, '2026-02-01', 'a data da matrícula');
    assert.equal(stored.dataConclusao, '2026-11-20');
    assert.equal(stored.escola, 'Escola Técnica Central');
    assert.equal(stored.textoImpresso, 'Certificamos que Aninha Souza concluiu o curso Desenvolvimento de Sistemas, com carga horária de 1.200 horas, em 20/11/2026.');
    assert.equal(stored.titulo, 'Certificado');
    assert.equal(stored.orientacao, 'paisagem');
    assert.equal(stored.responsavel, 'Maria Diretora');
    assert.match(stored.modeloHash, /^[0-9a-f]{64}$/);
    assert.deepEqual(stored.elegibilidade, { elegivel: true, motivos: [], ignorada: false, justificativa: '' });
    const [entry] = audits('certificate_issued');
    assert.equal(entry.category, 'academic');
    assert.equal(entry.studentEmail, ANA);
    assert.equal(entry.studentClass, '1DES');
    assert.equal(entry.details.code, stored.code);
    assert.deepEqual(entry.details.elegibilidade, stored.elegibilidade);

    const again = await issue('admin', { email: ANA });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'already_issued');
    const nobody = await issue('admin', { email: 'ninguem@cert.local' });
    assert.equal(nobody.status, 404);
    const byId = await issue('admin', { studentId: 'alu_00000000000000ff' });
    assert.equal(byId.status, 404);
    const otherClass = await issue('admin', { email: DANI });
    assert.equal(otherClass.status, 400);
    assert.equal(otherClass.body.code, 'not_enrolled');
    const future = await issue('admin', { email: CARLA, dataConclusao: '2099-01-01', ignorarRequisitos: true, justificativa: 'Teste' });
    assert.equal(future.status, 400);
    assert.equal(future.body.field, 'dataConclusao');
    assert.equal(db.memory.certificates.length, 1);
});

test('[UC-CERT-001] cancelar exige motivo, registra quem e por quê, e não cancela duas vezes', async () => {
    const issued = await issue('admin', { email: ANA });
    const id = issued.body.certificado.id;
    const without = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id });
    assert.equal(without.status, 400);
    assert.equal(without.body.field, 'reason');
    const short = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id, reason: 'x' });
    assert.equal(short.status, 400);
    const ok = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id, reason: 'Emitido com a data errada' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const cert = db.memory.certificates[0];
    assert.equal(cert.status, 'Cancelado');
    assert.equal(cert.revokedBy, ADMIN);
    assert.equal(cert.revokeReason, 'Emitido com a data errada');
    const [entry] = audits('certificate_revoked');
    assert.equal(entry.reason, 'Emitido com a data errada');
    assert.deepEqual([entry.before, entry.after], [{ status: 'Emitido' }, { status: 'Cancelado' }]);
    const twice = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id, reason: 'De novo' });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, 'already_revoked');
    // Cancelado não conta como repetido: dá para emitir de novo.
    const reissued = await issue('admin', { email: ANA });
    assert.equal(reissued.status, 201);
    const missing = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id: 'cert_nao_existe', reason: 'Motivo' });
    assert.equal(missing.status, 404);
});

test('[UC-CERT-001] rotas antigas da tela em cache: o mesmo emissor, aluno conferido e cancelamento sem motivo', async () => {
    const res = await as('admin', request(app).post('/api/admin/student/certificates/issue')).send({ email: ANA, courseName: 'Desenvolvimento de Sistemas' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.success, true);
    assert.match(res.body.certificate.code, certificates.CODE_PATTERN);
    assert.equal(res.body.certificate.studentClass, '1DES');
    assert.equal(res.body.certificate.schemaVersion, 2);
    // O aluno passou a ser conferido (antes, qualquer e-mail recebia certificado).
    const ghost = await as('admin', request(app).post('/api/admin/student/certificates/issue')).send({ email: 'fantasma@cert.local', courseName: 'Desenvolvimento de Sistemas' });
    assert.equal(ghost.status, 404);
    // Quem não cumpre: 422, com o caminho para emitir mesmo assim.
    const notYet = await as('admin', request(app).post('/api/admin/student/certificates/issue')).send({ email: BRUNO, courseName: 'Desenvolvimento de Sistemas' });
    assert.equal(notYet.status, 422);
    assert.equal(notYet.body.code, 'not_eligible');
    assert.match(notYet.body.error, /Atualize a página/);
    const unknownCourse = await as('admin', request(app).post('/api/admin/student/certificates/issue')).send({ email: ANA, courseName: 'Curso que não existe' });
    assert.equal(unknownCourse.status, 400);
    const revoke = await as('admin', request(app).post('/api/admin/student/certificates/revoke')).send({ id: res.body.certificate.id });
    assert.equal(revoke.status, 200);
    assert.equal(db.memory.certificates[0].revokeReason, 'Motivo não informado (tela antiga)');
    assert.equal(audits('certificate_revoked')[0].reason, 'Motivo não informado (tela antiga)');
    // Cancelar de novo pela tela em cache continua 200, como antes (UC-CERT-005 do
    // desenho), sem mexer no certificado nem gravar outra auditoria.
    const revokedAt = db.memory.certificates[0].revokedAt;
    const again = await as('admin', request(app).post('/api/admin/student/certificates/revoke')).send({ id: res.body.certificate.id, reason: 'Outro motivo' });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(again.body.success, true);
    assert.equal(db.memory.certificates[0].revokedAt, revokedAt);
    assert.equal(db.memory.certificates[0].revokeReason, 'Motivo não informado (tela antiga)');
    assert.equal(audits('certificate_revoked').length, 1);
    const missing = await as('admin', request(app).post('/api/admin/student/certificates/revoke')).send({ id: 'cert_nao_existe' });
    assert.equal(missing.status, 404);
});

test('[UC-CERT-002] requisitos: curso não concluído, frequência baixa e "emitir mesmo assim" com justificativa', async () => {
    const bruno = await issue('admin', { email: BRUNO });
    assert.equal(bruno.status, 422);
    assert.equal(bruno.body.code, 'not_eligible');
    assert.deepEqual(bruno.body.motivos, ['O curso ainda não foi concluído: a turma não foi encerrada e o cadastro não está como "Concluído".']);
    const carla = await issue('admin', { email: CARLA });
    assert.equal(carla.status, 422);
    assert.deepEqual(carla.body.motivos, ['Frequência de 25%, abaixo da mínima de 75%.']);
    const noJustification = await issue('admin', { email: CARLA, ignorarRequisitos: true });
    assert.equal(noJustification.status, 400);
    assert.equal(noJustification.body.field, 'justificativa');
    const forced = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Faltas abonadas pela coordenação' });
    assert.equal(forced.status, 201, JSON.stringify(forced.body));
    const stored = db.memory.certificates[0];
    assert.deepEqual(stored.elegibilidade, { elegivel: false, motivos: ['Frequência de 25%, abaixo da mínima de 75%.'], ignorada: true, justificativa: 'Faltas abonadas pela coordenação' });
    assert.equal(audits('certificate_issued')[0].details.elegibilidade.justificativa, 'Faltas abonadas pela coordenação');
    assert.equal(db.memory.certificates.length, 1);
});

test('[UC-CERT-002] turma encerrada conclui o curso; critérios do P2 pedem "Aprovado"; curso sem certificado e frequência desligada', async () => {
    // Encerrar a turma conclui o curso de quem está nela (regra antiga).
    db.memory.classes[0].encerramento = { em: Date.parse('2026-11-10T15:00:00Z'), data: '2026-11-10', situacao: 'encerrada' };
    const closed = await issue('admin', { email: BRUNO });
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    assert.equal(db.memory.certificates[0].dataConclusao, '2026-11-10', 'a conclusão padrão é a data do encerramento');
    delete db.memory.classes[0].encerramento;
    db.memory.certificates = [];

    // Com critérios de avaliação no curso, vale a situação final do P2.
    db.memory.courses[0].avaliacao = { ativo: true, mediaMinima: 6, frequenciaMinima: 80 };
    const withCriteria = await issue('admin', { email: ANA });
    assert.equal(withCriteria.status, 422);
    assert.equal(withCriteria.body.motivos.length, 1);
    assert.match(withCriteria.body.motivos[0], /^A situação final na turma não é "Aprovado"/);
    delete db.memory.courses[0].avaliacao;

    // Exigir frequência desligado no curso: a Carla passa.
    db.memory.courses[0].certificado = { cargaHoraria: 1200, exigirFrequencia: false };
    assert.equal((await issue('admin', { email: CARLA })).status, 201);
    // Curso que não emite: 409, sem "emitir mesmo assim".
    db.memory.courses[0].certificado = { habilitado: false };
    const disabled = await issue('admin', { email: ANA, ignorarRequisitos: true, justificativa: 'Mesmo assim' });
    assert.equal(disabled.status, 409);
    assert.equal(disabled.body.code, 'certificates_disabled');
});

test('[UC-CERT-002] carga horária: soma das disciplinas, pedido da tela e o modelo que usa {cargaHoraria}', async () => {
    db.memory.students.push({ id: 'alu_00000000000000e5', name: 'Eva Melo', email: 'eva@cert.local', status: 'Concluído', classes: [{ name: '1RED', courseId: OTHER_COURSE }] });
    const res = await as('admin', request(app).post('/api/admin/certificates/issue')).send({ email: 'eva@cert.local', courseId: OTHER_COURSE, studentClass: '1RED' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(db.memory.certificates[0].cargaHoraria, 100, '40 + 60 horas das disciplinas');
    // Curso sem carga nenhuma: o texto padrão não fala de horas; o modelo que pede dá 400.
    db.memory.certificates = [];
    db.memory.courses[1].disciplinas = [];
    const plain = await as('admin', request(app).post('/api/admin/certificates/issue')).send({ email: 'eva@cert.local', courseId: OTHER_COURSE, studentClass: '1RED', dataConclusao: '2026-11-01' });
    assert.equal(plain.status, 201);
    assert.equal(db.memory.certificates[0].textoImpresso, 'Certificamos que Eva Melo concluiu o curso Redes em 01/11/2026.');
    db.memory.certificates = [];
    db.memory.schools[0].branding = { certText: 'Certificamos que {nome} cursou {curso} ({cargaHoraria} h) na turma {turma}, em {cidade}.' };
    const needsHours = await as('admin', request(app).post('/api/admin/certificates/issue')).send({ email: 'eva@cert.local', courseId: OTHER_COURSE, studentClass: '1RED' });
    assert.equal(needsHours.status, 400);
    assert.equal(needsHours.body.field, 'cargaHoraria');
    const withHours = await as('admin', request(app).post('/api/admin/certificates/issue')).send({ email: 'eva@cert.local', courseId: OTHER_COURSE, studentClass: '1RED', cargaHoraria: '80' });
    assert.equal(withHours.status, 201, JSON.stringify(withHours.body));
    assert.equal(db.memory.certificates[0].textoImpresso, 'Certificamos que Eva Melo cursou Redes (80 h) na turma 1RED, em Recife/PE.');
    const tooMany = await as('admin', request(app).post('/api/admin/certificates/issue')).send({ email: 'eva@cert.local', courseId: OTHER_COURSE, studentClass: '1RED', cargaHoraria: 10001 });
    assert.equal(tooMany.status, 400);
});

test('[UC-CERT-002] lote da turma: simular diz quem recebe e quem não; confirmar emite com o mesmo loteId', async () => {
    const simulate = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ modo: 'simular', courseId: COURSE, studentClass: '1DES' });
    assert.equal(simulate.status, 200, JSON.stringify(simulate.body));
    assert.deepEqual(simulate.body.recebem.map(item => item.email), [ANA]);
    assert.deepEqual(simulate.body.recusados.map(item => [item.email, item.code]).sort(), [[BRUNO, 'not_eligible'], [CARLA, 'not_eligible']]);
    assert.equal(db.memory.certificates.length, 0, 'simular não grava');
    assert.equal(audits('certificate_batch_issued').length, 0);

    const confirm = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ modo: 'confirmar', courseId: COURSE, studentClass: '1DES', alunos: [ANA, 'alu_00000000000000b2', DANI, 'ninguem@cert.local'] });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
    assert.match(confirm.body.loteId, /^lote_\d+_[0-9a-f]{6}$/);
    assert.deepEqual(confirm.body.emitidos.map(item => item.email), [ANA]);
    assert.deepEqual(confirm.body.recusados.map(item => item.code).sort(), ['not_eligible', 'not_enrolled', 'student_not_found']);
    assert.equal(db.memory.certificates.length, 1);
    assert.equal(db.memory.certificates[0].loteId, confirm.body.loteId);
    const [batch] = audits('certificate_batch_issued');
    assert.deepEqual(batch.details, { loteId: confirm.body.loteId, emitidos: 1, recusados: 3 });
    assert.equal(audits('certificate_issued')[0].details.loteId, confirm.body.loteId);
    // De novo: a Ana já tem; ninguém mais pode.
    const again = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ modo: 'confirmar', courseId: COURSE, studentClass: '1DES' });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'nothing_to_issue');
    const badMode = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ modo: 'tudo', courseId: COURSE, studentClass: '1DES' });
    assert.equal(badMode.status, 400);
    const tooMany = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ modo: 'simular', courseId: COURSE, studentClass: '1DES', alunos: Array.from({ length: 201 }, (_, i) => `a${i}@x.local`) });
    assert.equal(tooMany.status, 400);
});

test('[UC-CERT-002] lote: a simulação já recusa data e carga horária erradas, e o confirmar não responde sucesso sem emitir', async () => {
    const batch = payload => as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ courseId: COURSE, studentClass: '1DES', ...payload });
    // Erro no próprio pedido: 400 nos dois modos (antes, simular dizia "recebem: Ana" e o
    // confirmar respondia success sem emitir ninguém).
    for (const modo of ['simular', 'confirmar']) {
        const future = await batch({ modo, dataConclusao: '2099-01-01' });
        assert.equal(future.status, 400, `${modo}: ${JSON.stringify(future.body)}`);
        assert.equal(future.body.field, 'dataConclusao');
        const backwards = await batch({ modo, dataInicio: '2026-10-01', dataConclusao: '2026-09-01' });
        assert.equal(backwards.status, 400, `${modo}: ${JSON.stringify(backwards.body)}`);
        assert.equal(backwards.body.field, 'dataInicio');
    }
    assert.equal(db.memory.certificates.length, 0);
    assert.equal(audits('certificate_batch_issued').length, 0);
    // O que só falha aluno por aluno (o modelo pede carga horária e o curso não tem): a
    // simulação já mostra a Ana em recusados, e o confirmar dá 409 nothing_to_issue.
    db.memory.courses[0].certificado = { cargaHoraria: null };
    db.memory.schools[0].branding = { certText: 'Certificamos que {nome} cursou {curso} ({cargaHoraria} h).' };
    const simulate = await batch({ modo: 'simular' });
    assert.equal(simulate.status, 200, JSON.stringify(simulate.body));
    assert.deepEqual(simulate.body.recebem, []);
    const ana = simulate.body.recusados.find(item => item.email === ANA);
    assert.equal(ana.field, 'cargaHoraria');
    assert.match(ana.motivos[0], /carga horária/);
    const confirm = await batch({ modo: 'confirmar' });
    assert.equal(confirm.status, 409, JSON.stringify(confirm.body));
    assert.equal(confirm.body.code, 'nothing_to_issue');
    // Com a carga horária no pedido, a simulação e o confirmar concordam.
    const withHours = await batch({ modo: 'simular', cargaHoraria: 800 });
    assert.deepEqual(withHours.body.recebem.map(item => item.email), [ANA]);
    const issued = await batch({ modo: 'confirmar', cargaHoraria: 800 });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.deepEqual(issued.body.emitidos.map(item => item.email), [ANA]);
    assert.equal(db.memory.certificates[0].cargaHoraria, 800);
});

test('[UC-CERT-005] variável do modelo sem valor (escola sem cidade) não para a emissão, mas avisa na lista, na emissão e no lote', async () => {
    // Antes: o texto impresso saía "... em , 20/11/2026." sem ninguém saber.
    db.memory.schools[0].info = { ...db.memory.schools[0].info, cityState: '' };
    db.memory.schools[0].branding = { certText: 'Certificamos que {nome} concluiu {curso} em {cidade}, {dataConclusao}.' };
    const list = await as('admin', request(app).get(`/api/admin/certificates?courseId=${COURSE}&studentClass=1DES`));
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.padroes.modelo.avisos.length, 1);
    assert.match(list.body.padroes.modelo.avisos[0], /\{cidade\}.*cidade cadastrada/);
    const simulate = await as('admin', request(app).post('/api/admin/certificates/issue-batch')).send({ courseId: COURSE, studentClass: '1DES', alunos: 'elegiveis', modo: 'simular' });
    assert.equal(simulate.status, 200, JSON.stringify(simulate.body));
    assert.deepEqual(simulate.body.avisos, list.body.padroes.modelo.avisos);
    const issued = await issue('admin', { email: ANA, dataConclusao: '2026-11-20' });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    assert.deepEqual(issued.body.avisos, list.body.padroes.modelo.avisos);
    // Com a cidade cadastrada, nenhum aviso.
    db.memory.schools[0].info.cityState = 'Recife/PE';
    const again = await as('admin', request(app).get(`/api/admin/certificates?courseId=${COURSE}&studentClass=1DES`));
    assert.deepEqual(again.body.padroes.modelo.avisos, []);
    const carla = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Abono' });
    assert.equal(carla.status, 201, JSON.stringify(carla.body));
    assert.deepEqual(carla.body.avisos, []);
    assert.match(db.memory.certificates[1].textoImpresso, /em Recife\/PE, /);
    // Variável que não está no texto não avisa, mesmo sem o dado.
    assert.deepEqual(certificates.templateWarnings('Certificamos que {nome} concluiu {curso}.', { cidade: '' }), []);
});

test('[UC-CERT-002] lista da turma, escopo da Secretaria e professor fora', async () => {
    await issue('admin', { email: ANA });
    const list = await as('sec', request(app).get(`/api/admin/certificates?courseId=${COURSE}&studentClass=1DES`));
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.headers['cache-control'], 'no-store');
    assert.deepEqual(list.body.alunos.map(item => item.nome), ['Ana Souza', 'Bruno Lima', 'Carla Dias']);
    const ana = list.body.alunos[0];
    assert.equal(ana.certificado.situacao, 'Emitido');
    assert.equal(ana.elegibilidade.elegivel, true);
    assert.equal(list.body.alunos[2].elegibilidade.frequencia, 25);
    assert.equal(list.body.configuracao.cargaHoraria, 1200);
    assert.equal(list.body.padroes.modelo.titulo, 'Certificado');
    // A Secretaria emite na escola dela.
    const sec = await issue('sec', { email: CARLA, ignorarRequisitos: true, justificativa: 'Abono' });
    assert.equal(sec.status, 201, JSON.stringify(sec.body));
    // A Secretaria de outra escola não vê nem emite.
    assert.equal((await as('sec2', request(app).get(`/api/admin/certificates?courseId=${COURSE}&studentClass=1DES`))).status, 403);
    assert.equal((await issue('sec2', { email: BRUNO, ignorarRequisitos: true, justificativa: 'X' })).status, 403);
    const id = db.memory.certificates[0].id;
    assert.equal((await as('sec2', request(app).post('/api/admin/certificates/revoke')).send({ id, reason: 'Fora do escopo' })).status, 403);
    assert.equal((await as('sec2', request(app).get(`/api/admin/certificates/${id}/document`))).status, 403);
    // O professor nunca (students.certificates não vai ao professor).
    assert.equal((await as('prof', request(app).get(`/api/admin/certificates?courseId=${COURSE}&studentClass=1DES`))).status, 403);
    assert.equal((await issue('prof', { email: BRUNO })).status, 403);
    assert.equal((await as('prof', request(app).post('/api/admin/student/certificates/issue')).send({ email: ANA, courseName: 'Desenvolvimento de Sistemas' })).status, 403);
    assert.equal(db.memory.certificates.length, 2);
});

test('[UC-CERT-003] validação pública: sem login, só o impresso e a situação; código digitado de outro jeito; 400 e 404', async () => {
    const issued = await issue('admin', { email: ANA, dataConclusao: '2026-11-20' });
    const code = issued.body.certificado.codigo;
    const res = await validate(code);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.deepEqual(Object.keys(res.body).sort(), ['cargaHoraria', 'codigo', 'curso', 'dataConclusao', 'emitidoEm', 'escola', 'formatoAntigo', 'nome', 'nomeDisponivel', 'situacao', 'valido']);
    assert.equal(res.body.valido, true);
    assert.equal(res.body.situacao, 'Emitido');
    assert.equal(res.body.nome, 'Aninha Souza');
    assert.equal(res.body.curso, 'Desenvolvimento de Sistemas');
    assert.equal(res.body.cargaHoraria, 1200);
    assert.equal(res.body.dataConclusao, '2026-11-20');
    assert.equal(res.body.escola, 'Escola Técnica Central');
    assert.equal(res.body.formatoAntigo, false);
    const raw = JSON.stringify(res.body);
    [ANA, ADMIN, 'alu_', 'Concluído'].forEach(value => assert.ok(!raw.includes(value), `não pode sair: ${value}`));
    // Como a pessoa digita.
    const typed = await validate(code.toLowerCase().replace(/-/g, ' '));
    assert.equal(typed.status, 200);
    assert.equal(typed.body.codigo, code);
    const bad = await validate('nao-e-codigo');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.valido, false);
    const unknown = await validate('IC-0000-0000-0000');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.valido, false);
    // Cancelado: a situação aparece, o motivo não.
    await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id: issued.body.certificado.id, reason: 'Motivo interno da secretaria' });
    const revoked = await validate(code);
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.valido, false);
    assert.equal(revoked.body.situacao, 'Cancelado');
    assert.ok(!JSON.stringify(revoked.body).includes('Motivo interno'));
});

test('[UC-CERT-003] certificado antigo (CERT-...) continua conferível; a 31ª consulta no minuto recebe 429', async () => {
    db.memory.certificates = [{ id: 'cert_antigo', studentEmail: ANA, courseId: COURSE, courseName: 'Desenvolvimento de Sistemas', code: 'CERT-A1B2-MV9UK942', status: 'Emitido', issuedAt: Date.parse('2025-06-30T15:00:00Z'), issuedBy: ADMIN }];
    const old = await validate('cert-a1b2-mv9uk942');
    assert.equal(old.status, 200, JSON.stringify(old.body));
    assert.equal(old.body.formatoAntigo, true);
    assert.equal(old.body.nome, 'Aninha Souza', 'sem fotografia: o nome de hoje do cadastro');
    assert.equal(old.body.emitidoEm, '2025-06-30');
    assert.equal(old.body.dataConclusao, null);
    rateLimit.resetForTests();
    for (let i = 0; i < 29; i++) assert.equal((await validate('IC-0000-0000-0000')).status, 404);
    assert.equal((await validate('CERT-A1B2-MV9UK942')).status, 200, '30ª consulta ainda responde');
    const limited = await validate('CERT-A1B2-MV9UK942');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers['retry-after']) >= 1);
    assert.equal(limited.body.code, 'rate_limited');
    rateLimit.resetForTests();
});

test('[UC-CERT-004] anonimizar troca o nome impresso pelo pseudônimo; apagar de vez mantém o certificado sem dado pessoal', async () => {
    const anaIssued = await issue('admin', { email: ANA });
    const carlaIssued = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Pedido da Carla Dias' });
    assert.equal(carlaIssued.status, 201);
    const anaCode = anaIssued.body.certificado.codigo;
    const carlaCode = carlaIssued.body.certificado.codigo;
    // Ana: anonimizar.
    const anonymized = await as('admin', request(app).post('/api/admin/students/anonymize')).send({ email: ANA, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(anonymized.status, 200, JSON.stringify(anonymized.body));
    const anaCert = db.memory.certificates.find(item => item.code === anaCode);
    assert.equal(anaCert.studentEmail, anonymized.body.email);
    assert.equal(anaCert.nomeImpresso, anonymized.body.name);
    assert.equal(anaCert.studentId, null);
    assert.ok(!anaCert.textoImpresso.includes('Aninha') && !anaCert.textoImpresso.includes('Ana Souza'), anaCert.textoImpresso);
    assert.ok(anaCert.textoImpresso.includes(anonymized.body.name));
    const anaPublic = await validate(anaCode);
    assert.equal(anaPublic.body.valido, true);
    assert.equal(anaPublic.body.nome, null);
    assert.equal(anaPublic.body.nomeDisponivel, false);
    // Carla: apagar de vez.
    const purged = await as('admin', request(app).post('/api/admin/students/purge')).send({ email: CARLA, confirm: 'APAGAR', reason: 'Fim do prazo' });
    assert.equal(purged.status, 200, JSON.stringify(purged.body));
    assert.deepEqual(purged.body.kept, { certificates: 1 });
    assert.equal('certificates' in purged.body.removed, false);
    const carlaCert = db.memory.certificates.find(item => item.code === carlaCode);
    assert.ok(carlaCert, 'o certificado nunca some');
    assert.equal(carlaCert.studentEmail, '');
    assert.equal(carlaCert.studentId, null);
    assert.equal(carlaCert.nomeImpresso, 'Cadastro apagado');
    assert.equal(carlaCert.textoImpresso, null);
    assert.equal(carlaCert.cadastroApagado, true);
    // Instante em ms, como toda data dos registros (nomes_e_formatos.datas do plano).
    assert.equal(typeof carlaCert.cadastroApagadoEm, 'number');
    assert.ok(Math.abs(carlaCert.cadastroApagadoEm - Date.now()) < 60 * 1000, String(carlaCert.cadastroApagadoEm));
    assert.ok(!JSON.stringify(carlaCert).includes('Carla'), JSON.stringify(carlaCert));
    const carlaPublic = await validate(carlaCode);
    assert.equal(carlaPublic.status, 200);
    assert.equal(carlaPublic.body.valido, true);
    assert.equal(carlaPublic.body.nome, null);
    assert.equal(carlaPublic.body.curso, 'Desenvolvimento de Sistemas');
    // Sem titular, não há documento.
    const doc = await as('admin', request(app).get(`/api/admin/certificates/${carlaCert.id}/document`));
    assert.equal(doc.status, 409);
    assert.equal(doc.body.code, 'holder_removed');
});

test('[UC-CERT-004] apagar de vez: a justificativa e o motivo do cancelamento saem inteiros do certificado e da auditoria', async () => {
    // A troca só do nome (scrubReason) deixava o primeiro nome, o sobrenome e o que a
    // equipe escreveu sobre o aluno (aqui, saúde) no registro que fica para sempre.
    const first = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Carla trouxe atestado médico (depressão); Dias teve aval. Contato carla@cert.local' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const revoked = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id: first.body.certificado.id, reason: 'Erro: Carla não concluiu' });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    const second = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Atestado da Carla aceito' });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    // Outro aluno: o certificado e a auditoria dele não mudam.
    const bruno = await issue('admin', { email: BRUNO, ignorarRequisitos: true, justificativa: 'Conselho aprovou o Bruno' });
    assert.equal(bruno.status, 201, JSON.stringify(bruno.body));
    const brunoBefore = structuredClone(db.memory.certificates.find(item => item.id === bruno.body.certificado.id));
    const brunoAuditBefore = structuredClone(audits('certificate_issued').find(entry => entry.details.certificateId === bruno.body.certificado.id));

    const purged = await as('admin', request(app).post('/api/admin/students/purge')).send({ email: CARLA, confirm: 'APAGAR', reason: 'Fim do prazo' });
    assert.equal(purged.status, 200, JSON.stringify(purged.body));
    assert.deepEqual(purged.body.kept, { certificates: 2 });

    const carlaIds = [first.body.certificado.id, second.body.certificado.id];
    const kept = db.memory.certificates.filter(item => carlaIds.includes(item.id));
    assert.equal(kept.length, 2, 'os dois certificados ficam');
    kept.forEach(cert => {
        assert.equal(cert.elegibilidade.justificativa, certificates.PURGED_TEXT);
        // Os motivos calculados pelo sistema (frequência) ficam.
        assert.deepEqual(cert.elegibilidade.motivos, ['Frequência de 25%, abaixo da mínima de 75%.']);
        assert.ok(!/carla|dias|atestado|depress/i.test(JSON.stringify(cert)), JSON.stringify(cert));
    });
    const revokedCert = kept.find(item => item.id === first.body.certificado.id);
    assert.equal(revokedCert.status, 'Cancelado');
    assert.equal(revokedCert.revokeReason, certificates.PURGED_TEXT);
    assert.equal(kept.find(item => item.id === second.body.certificado.id).revokeReason, undefined);

    // Auditoria: certificate_issued e certificate_revoked dos dois certificados sem o texto livre.
    const issuedEntries = audits('certificate_issued').filter(entry => carlaIds.includes(entry.details.certificateId));
    assert.equal(issuedEntries.length, 2);
    issuedEntries.forEach(entry => assert.equal(entry.details.elegibilidade.justificativa, certificates.PURGED_TEXT));
    const [revokedEntry] = audits('certificate_revoked').filter(entry => entry.details.certificateId === first.body.certificado.id);
    assert.equal(revokedEntry.reason, certificates.PURGED_TEXT);
    assert.deepEqual([revokedEntry.before, revokedEntry.after], [{ status: 'Emitido' }, { status: 'Cancelado' }]);
    assert.ok(!/carla|atestado|depress/i.test(JSON.stringify(db.memory.auditLogs)), JSON.stringify(db.memory.auditLogs));

    // O do Bruno fica como estava.
    assert.deepEqual(db.memory.certificates.find(item => item.id === bruno.body.certificado.id), brunoBefore);
    assert.deepEqual(audits('certificate_issued').find(entry => entry.details.certificateId === bruno.body.certificado.id), brunoAuditBefore);

    // A lista da turma mostra o texto fixo como motivo do cancelamento, e o código continua conferível.
    const list = await as('admin', request(app).get('/api/admin/certificates').query({ courseId: COURSE, studentClass: '1DES' }));
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(!/carla|atestado|depress/i.test(JSON.stringify(list.body)));
    const check = await validate(revokedCert.code);
    assert.equal(check.status, 200);
    assert.equal(check.body.situacao, 'Cancelado');
    assert.equal(check.body.nome, null);
});

test('[UC-CERT-004] o boot (ensureStudentIds) não reescreve o certificado antigo e religa só o novo', () => {
    const oldCert = { id: 'cert_antigo', studentEmail: BRUNO, courseId: COURSE, code: 'CERT-1', status: 'Emitido', issuedAt: 1 };
    const newCert = { id: 'cert_novo', schemaVersion: 2, studentEmail: BRUNO, studentId: 'alu_000000000000dead', courseId: COURSE, code: 'IC-0000-0000-0001', status: 'Emitido', issuedAt: 2 };
    db.memory.certificates = [oldCert, newCert];
    const before = JSON.stringify(oldCert);
    studentIdentity.ensureStudentIds(db.memory);
    assert.equal(JSON.stringify(db.memory.certificates[0]), before, 'o certificado antigo fica byte a byte');
    assert.equal(db.memory.certificates[1].studentId, 'alu_00000000000000b2', 'o id que não existe mais é religado pelo e-mail');
    assert.equal(studentIdentity.ensureStudentIds(db.memory), false, 'segunda passada não muda nada');
});

test('[UC-CERT-005] documento: fotografia, modelo guardado, validação pelo endereço da sala e QR; modelo novo não muda a 2ª via', async () => {
    db.memory.schools[0].branding = { certTitle: 'Certificado de Conclusão', certOrientation: 'retrato', certFooter: 'Registro 123', certLogoUrl: '/uploads/logo-cert.png' };
    const issued = await issue('admin', { email: ANA, dataConclusao: '2026-11-20' });
    const id = issued.body.certificado.id;
    const res = await as('admin', request(app).get(`/api/admin/certificates/${id}/document`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.certificado.nome, 'Aninha Souza');
    assert.equal(res.body.certificado.dataConclusao, '2026-11-20');
    assert.equal(res.body.modelo.titulo, 'Certificado de Conclusão');
    assert.equal(res.body.modelo.orientacao, 'retrato');
    assert.equal(res.body.modelo.rodape, 'Registro 123');
    assert.equal(res.body.modelo.logoUrl, '/uploads/logo-cert.png');
    assert.equal(res.body.modelo.assinaturaUrl, '/uploads/assinatura.png');
    assert.equal(res.body.modelo.modeloAtualDiferente, false);
    // B18 ajuste 1: o fuso da escola vai com o documento, para o rodapé "Gerado por ... em"
    // não sair no fuso do navegador (printDocument, C5 do P4).
    assert.equal(res.body.fuso, 'America/Sao_Paulo');
    assert.equal(res.body.validacao.codigo, issued.body.certificado.codigo);
    assert.equal(res.body.validacao.texto, 'Confira na rede da escola ou com a secretaria.');
    assert.equal(res.body.validacao.nomeUrl, null, 'iclass.local só com o mDNS ativo');
    if (res.body.validacao.url) {
        assert.ok(res.body.validacao.url.endsWith(`/validar/${issued.body.certificado.codigo}`), res.body.validacao.url);
        assert.ok(Array.isArray(res.body.qr.rows) && res.body.qr.rows.length === res.body.qr.size);
        assert.match(res.body.qrSvg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
    } else {
        assert.equal(res.body.qr, null);
    }
    // Mudar o modelo depois: a 2ª via sai igual, com o aviso de que o modelo mudou.
    db.memory.schools[0].branding = { certTitle: 'Outro título' };
    db.memory.students[0].nomeSocial = 'Outro Nome';
    const second = await as('admin', request(app).get(`/api/admin/certificates/${id}/document`));
    assert.equal(second.body.modelo.titulo, 'Certificado de Conclusão');
    assert.equal(second.body.certificado.nome, 'Aninha Souza');
    assert.equal(second.body.modelo.texto, res.body.modelo.texto);
    assert.equal(second.body.modelo.modeloAtualDiferente, true);
    // Cancelado: sem documento.
    await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id, reason: 'Erro de digitação' });
    const revoked = await as('admin', request(app).get(`/api/admin/certificates/${id}/document`));
    assert.equal(revoked.status, 409);
    assert.equal(revoked.body.code, 'certificate_revoked');
    assert.equal((await as('admin', request(app).get('/api/admin/certificates/cert_nao_existe/document'))).status, 404);
});

test('[UC-CERT-005] certificado antigo: formato antigo sem documento até "Gerar documento", com os dados de hoje e o mesmo código', async () => {
    db.memory.certificates = [{ id: 'cert_antigo', studentEmail: ANA, courseId: COURSE, courseName: 'Desenvolvimento de Sistemas', code: 'CERT-A1B2-MV9UK942', status: 'Emitido', issuedAt: Date.parse('2025-06-30T15:00:00Z'), issuedBy: ADMIN }];
    const before = await as('admin', request(app).get('/api/admin/certificates/cert_antigo/document'));
    assert.equal(before.status, 409);
    assert.equal(before.body.code, 'old_format');
    const generated = await as('admin', request(app).post('/api/admin/certificates/cert_antigo/generate-document')).send({});
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    assert.match(generated.body.aviso, /dados de hoje/);
    assert.equal(generated.body.certificado.codigo, 'CERT-A1B2-MV9UK942');
    assert.equal(generated.body.certificado.dataConclusao, '2025-06-30');
    assert.equal(generated.body.certificado.documentoGeradoDepois, true);
    const cert = db.memory.certificates[0];
    assert.equal(cert.schemaVersion, 2);
    assert.equal(cert.studentId, 'alu_00000000000000a1');
    assert.equal(cert.issuedBy, ADMIN, 'a emissão continua a de antes');
    assert.equal(audits('certificate_document_generated').length, 1);
    const twice = await as('admin', request(app).post('/api/admin/certificates/cert_antigo/generate-document')).send({});
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, 'already_has_document');
    assert.equal((await as('admin', request(app).get('/api/admin/certificates/cert_antigo/document'))).status, 200);
});

test('[UC-CERT-005] Meus certificados: só os do aluno, cancelado com o texto genérico, documento só do próprio', async () => {
    const anaIssued = await issue('admin', { email: ANA });
    const carlaIssued = await issue('admin', { email: CARLA, ignorarRequisitos: true, justificativa: 'Abono' });
    // Cadastro "Concluído" não entra (regra de login de antes, fora desta subetapa): a Ana
    // volta a "Ativo" depois da emissão, como quem segue em outra turma.
    db.memory.students.find(s => s.email === ANA).status = 'Ativo';
    db.memory.certificates.push({ id: 'cert_velho', studentEmail: ANA, courseId: COURSE, courseName: 'Curso antigo', code: 'CERT-OLD1', status: 'Cancelado', issuedAt: Date.parse('2024-01-10T12:00:00Z'), revokedAt: 1, revokedBy: ADMIN, revokeReason: 'Motivo da secretaria' });
    const list = await asStudent(ANA, request(app).get('/api/student/certificates'));
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.certificados.map(item => item.codigo), [anaIssued.body.certificado.codigo, 'CERT-OLD1']);
    const [current, old] = list.body.certificados;
    assert.equal(current.temDocumento, true);
    assert.equal(old.situacao, 'Cancelado');
    assert.equal(old.motivoCancelamento, 'Cancelado pela escola.');
    assert.equal(old.formatoAntigo, true);
    assert.ok(!JSON.stringify(list.body).includes('Motivo da secretaria'));
    assert.ok(!JSON.stringify(list.body).includes(ADMIN), 'sem quem emitiu');
    const doc = await asStudent(ANA, request(app).get(`/api/student/certificates/${anaIssued.body.certificado.id}/document`));
    assert.equal(doc.status, 200, JSON.stringify(doc.body));
    assert.equal(doc.body.certificado.nome, 'Aninha Souza');
    const others = await asStudent(ANA, request(app).get(`/api/student/certificates/${carlaIssued.body.certificado.id}/document`));
    assert.equal(others.status, 404, 'o da Carla não é da Ana');
    const oldDoc = await asStudent(ANA, request(app).get('/api/student/certificates/cert_velho/document'));
    assert.equal(oldDoc.status, 409);
    assert.equal((await request(app).get('/api/student/certificates')).status, 400, 'sem sessão: o mesmo 400 das outras rotas do aluno');
    assert.equal((await request(app).get('/api/student/certificates').set('x-session-token', 'token-desconhecido')).status, 401);
});

test('[UC-CERT-004] Meus dados: o aluno não vê a justificativa, o hash do modelo nem o motivo do cancelamento; o administrador vê tudo', async () => {
    const issued = await issue('admin', { email: BRUNO, ignorarRequisitos: true, justificativa: 'Conselho de classe aprovou por exceção' });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    const revoked = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id: issued.body.certificado.id, reason: 'Fraude no histórico descoberta pela coordenação' });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    // Um antigo (formato de antes do B16): sai na cópia do aluno exatamente como antes.
    const old = { id: 'cert_antigo_b', studentEmail: BRUNO, courseId: COURSE, courseName: 'Curso antigo', code: 'CERT-0B0B-ANTIGO', status: 'Emitido', issuedAt: Date.parse('2024-05-10T12:00:00Z'), issuedBy: ADMIN };
    db.memory.certificates.push(old);

    const mine = await asStudent(BRUNO, request(app).get('/api/student/my-data'));
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.audience, 'aluno');
    const [current, oldCopy] = mine.body.certificates;
    const raw = JSON.stringify(mine.body.certificates);
    assert.ok(!raw.includes('Conselho de classe'), 'sem a justificativa do "emitir mesmo assim"');
    assert.ok(!raw.includes('Fraude'), 'sem o motivo verdadeiro do cancelamento');
    assert.ok(!raw.includes(ADMIN), 'sem quem emitiu ou cancelou');
    assert.equal('modeloHash' in current, false);
    assert.equal('justificativa' in current.elegibilidade, false);
    assert.equal(current.elegibilidade.ignorada, true);
    assert.equal(current.revokeReason, certificates.STUDENT_REVOKED_TEXT);
    assert.equal(current.status, 'Cancelado');
    assert.equal(current.code, issued.body.certificado.codigo);
    assert.equal(mine.body.counts.certificates, 2);
    const { issuedBy, ...oldWithoutActor } = old;
    assert.deepEqual(oldCopy, oldWithoutActor);

    // A versão do administrador continua com o registro inteiro (menos senha, sessão e o
    // que stripSecrets tira por nome, como modeloHash, desde antes do B16).
    const full = await as('admin', request(app).get('/api/admin/lgpd/students/export').query({ email: BRUNO }));
    assert.equal(full.status, 200, JSON.stringify(full.body));
    const adminCopy = full.body.certificates.find(item => item.id === issued.body.certificado.id);
    assert.equal(adminCopy.elegibilidade.justificativa, 'Conselho de classe aprovou por exceção');
    assert.equal(adminCopy.revokeReason, 'Fraude no histórico descoberta pela coordenação');
    assert.equal(adminCopy.issuedBy, ADMIN);
    // Mesmo depois de "Gerar documento" num antigo, quem gerou não vai para o aluno.
    const generated = await as('admin', request(app).post('/api/admin/certificates/cert_antigo_b/generate-document')).send({});
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    const again = await asStudent(BRUNO, request(app).get('/api/student/my-data'));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const regenerated = again.body.certificates.find(item => item.id === 'cert_antigo_b');
    assert.equal(regenerated.documentoGeradoDepois, true);
    assert.equal('documentoGeradoPor' in regenerated, false);
    assert.equal('modeloHash' in regenerated, false);
});

test('[UC-CERT-005] Identidade visual e curso: modelo do certificado validado e configuração no curso', async () => {
    const orientation = await as('admin', request(app).post('/api/branding')).send({ certOrientation: 'diagonal' });
    assert.equal(orientation.status, 400);
    assert.equal(orientation.body.field, 'certOrientation');
    const title = await as('admin', request(app).post('/api/branding')).send({ certTitle: 'x'.repeat(81) });
    assert.equal(title.status, 400);
    const textTooLong = await as('admin', request(app).post('/api/branding')).send({ certText: 'x'.repeat(2001) });
    assert.equal(textTooLong.status, 400);
    const ok = await as('admin', request(app).post('/api/branding')).send({ certTitle: 'Certificado', certText: 'Certificamos que {nome} concluiu {curso}.', certOrientation: 'retrato' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(db.memory.branding.certOrientation, 'retrato');
    const effective = await request(app).get(`/api/branding?courseId=${COURSE}`);
    assert.equal(effective.body.certText, 'Certificamos que {nome} concluiu {curso}.');

    const bad = await as('admin', request(app).put(`/api/admin/courses/${COURSE}`)).send({ certificado: { cargaHoraria: 20000 } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.field, 'certificado.cargaHoraria');
    const wrongType = await as('admin', request(app).put(`/api/admin/courses/${COURSE}`)).send({ certificado: { exigirFrequencia: 'não' } });
    assert.equal(wrongType.status, 400);
    const saved = await as('admin', request(app).put(`/api/admin/courses/${COURSE}`)).send({ certificado: { exigirFrequencia: false } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(db.memory.courses[0].certificado, { cargaHoraria: 1200, exigirFrequencia: false }, 'junta com o que já estava');
    const updated = audits('course_updated').pop();
    assert.deepEqual(updated.after.certificado, { cargaHoraria: 1200, exigirFrequencia: false });
    const reset = await as('admin', request(app).put(`/api/admin/courses/${COURSE}`)).send({ certificado: null });
    assert.equal(reset.status, 200);
    assert.equal('certificado' in db.memory.courses[0], false, 'null volta ao padrão');
    assert.deepEqual(certificates.courseCertificateConfig(db.memory.courses[0]), { habilitado: true, cargaHoraria: null, exigirAprovacao: true, exigirFrequencia: true });
    const created = await as('admin', request(app).post('/api/admin/courses')).send({ id: 'curso-novo', name: 'Curso novo', schoolId: 'escola_c', certificado: { cargaHoraria: '160' } });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.deepEqual(db.memory.courses.find(item => item.id === 'curso-novo').certificado, { cargaHoraria: 160 });
});

test('[UC-CERT-004] ficha do aluno: sem students.certificates (professor), o certificado vem sem a justificativa, o motivo do cancelamento e o hash do modelo', async () => {
    const issued = await issue('admin', { email: BRUNO, ignorarRequisitos: true, justificativa: 'Bruno trouxe laudo médico; aceitar' });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    const revoked = await as('admin', request(app).post('/api/admin/certificates/revoke')).send({ id: issued.body.certificado.id, reason: 'Erro: Bruno não concluiu o estágio' });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
    const academic = who => as(who, request(app).get('/api/admin/student/academic').query({ email: BRUNO }));

    const prof = await academic('prof');
    assert.equal(prof.status, 200, JSON.stringify(prof.body));
    const profCopy = prof.body.certificates.find(item => item.id === issued.body.certificado.id);
    assert.ok(profCopy, 'o professor continua vendo a lista');
    const raw = JSON.stringify(prof.body.certificates);
    assert.ok(!raw.includes('laudo'), 'sem a justificativa do "emitir mesmo assim"');
    assert.ok(!raw.includes('estágio'), 'sem o motivo do cancelamento');
    assert.equal('modeloHash' in profCopy, false);
    assert.equal('revokeReason' in profCopy, false);
    assert.equal('justificativa' in profCopy.elegibilidade, false);
    assert.equal(profCopy.elegibilidade.ignorada, true);
    assert.equal(profCopy.status, 'Cancelado');
    assert.equal(profCopy.code, issued.body.certificado.codigo);

    // Administrador e Secretaria (students.certificates) recebem o registro inteiro.
    for (const who of ['admin', 'sec']) {
        const full = await academic(who);
        assert.equal(full.status, 200, `${who}: ${JSON.stringify(full.body)}`);
        const copy = full.body.certificates.find(item => item.id === issued.body.certificado.id);
        assert.equal(copy.elegibilidade.justificativa, 'Bruno trouxe laudo médico; aceitar', who);
        assert.equal(copy.revokeReason, 'Erro: Bruno não concluiu o estágio', who);
    }
    // O registro gravado não muda.
    const stored = db.memory.certificates.find(item => item.id === issued.body.certificado.id);
    assert.equal(stored.elegibilidade.justificativa, 'Bruno trouxe laudo médico; aceitar');
    assert.ok(stored.modeloHash);
});
