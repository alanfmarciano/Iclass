// Autoatendimento do aluno (fase 3, B18 / P4-S13; FUN-17, D20 do P4). Cada teste falha no
// código de antes: não havia GET /api/student/attendance nem POST /api/student/profile
// (404), Minha conta não trazia os telefones e o cartão Frequência do Início contava a
// presença de outro curso com o mesmo nome de turma.
// [UC-CONTA-003] frequência do aluno: só da turma dele (403 em outra turma e sem sessão),
//   por disciplina igual à do boletim do painel para o mesmo aluno, abonadas, limite da
//   turma ou dos critérios, dias com falta dos últimos 365 dias sem observação, texto da
//   justificativa, comprovante, IP nem quem marcou; o cartão do Início com o mesmo número;
//   telefone: só phone e guardianPhone (o resto do corpo é ignorado), telefone inválido
//   recusado, cadastro encerrado recusado, menor sem telefone do responsável recusado,
//   auditoria student_self_updated (ator o aluno) na mesma gravação, histórico de Meus
//   dados, e Minha conta lê os telefones em GET /api/student/account.
// Ajuste 1: a falta só da presença automática do acesso (origem 'login', sem a chamada do
//   professor) vem marcada (automatica, faltasAutomaticas) e some quando a chamada chega; a
//   resposta leva o fuso da escola (rodapé do boletim impresso); telefone com texto livre
//   ('liga pra mim 12345678') é recusado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-autoatendimento-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const settingsUtil = require('../../backend/utils/settings.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');
const { createStudentSession } = require('../../backend/utils/authSessions.js');
const { studentPhones } = require('../../backend/utils/studentProfile.js');

const COURSE = 'curso-auto';
const OTHER_COURSE = 'curso-auto-b';
const ADMIN = 'admin@auto.local';
const ANA = 'ana@auto.local';
const BRUNO = 'bruno@auto.local';
const CAIO = 'caio@auto.local';
const DORA = 'dora@auto.local';
const ADMIN_TOKEN = 'tok-admin-auto';
let app;

const asStudent = (email, req) => req.set('x-session-token', createStudentSession(db.memory, email));
const asAdmin = req => req.set('x-admin-session', ADMIN_TOKEN);
const student = email => db.memory.students.find(item => item.email === email);
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);

// 'AAAA-MM-DD' de n dias atrás, a partir de hoje no fuso da escola.
function daysAgo(n) {
    const [y, m, d] = settingsUtil.today().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d) - n * 86400000).toISOString().slice(0, 10);
}

function call(id, email, date, aulas, extra = {}) {
    return {
        id, studentEmail: email, studentClass: '1AUT', courseId: COURSE, date, origin: 'chamada', concluida: true,
        aulas, markedBy: 'prof@auto.local', timestamp: Date.parse(`${date}T12:00:00Z`), ...extra,
    };
}

function seed() {
    const now = Date.now();
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo' } };
    db.memory.admins = [{ email: ADMIN, name: 'Administração', role: 'admin', password: db.hashPassword('x') }];
    db.memory.adminSessions = { [ADMIN_TOKEN]: { email: ADMIN, createdAt: now, lastSeen: now } };
    db.memory.schools = [{ id: 'escola_a', name: 'Escola A', info: {}, branding: {} }];
    db.memory.courses = [
        { id: COURSE, name: 'Automação', schoolId: 'escola_a', structure: [], disciplinas: [
            { id: 'LOG', nome: 'Lógica', cargaHoraria: 40 },
            { id: 'RED', nome: 'Redes', cargaHoraria: 60 },
            { id: 'BDD', nome: 'Banco de dados', cargaHoraria: 30 },
        ] },
        { id: OTHER_COURSE, name: 'Outro curso', schoolId: 'escola_a', structure: [] },
    ];
    db.memory.classes = [
        { name: '1AUT', courseId: COURSE, period: 'Manhã', attendanceConfig: { limiarRiscoPct: 80 } },
        { name: '2AUT', courseId: COURSE, period: 'Tarde' },
        // Mesmo nome de turma em outro curso: a presença de lá não conta aqui.
        { name: '1AUT', courseId: OTHER_COURSE, period: 'Noite' },
    ];
    db.memory.students = [
        { id: 'alu_00000000000000a1', name: 'Ana Souza', email: ANA, status: 'Ativo', phone: '(81) 98888-0000', guardianPhone: '', password: db.hashPassword('x'), classes: [{ name: '1AUT', courseId: COURSE }, { name: '1AUT', courseId: OTHER_COURSE }] },
        { id: 'alu_00000000000000b2', name: 'Bruno Lima', email: BRUNO, status: 'Ativo', password: db.hashPassword('x'), classes: [{ name: '2AUT', courseId: COURSE }] },
        // Caio: cadastro encerrado (Concluído) ainda entra para ver o certificado.
        { id: 'alu_00000000000000c3', name: 'Caio Reis', email: CAIO, status: 'Concluído', phone: '81 3333-4444', password: db.hashPassword('x'), classes: [{ name: '1AUT', courseId: COURSE }] },
        // Dora: menor de idade, responsável completo só com o telefone.
        { id: 'alu_00000000000000d4', name: 'Dora Melo', email: DORA, status: 'Ativo', birthDate: `${Number(settingsUtil.today().slice(0, 4)) - 15}-03-10`, password: db.hashPassword('x'),
            guardian: { name: 'Marta Melo', phone: '(81) 97777-1111', email: '', parentesco: 'mãe', observacao: 'só à tarde' }, guardianPhone: '(81) 97777-1111',
            classes: [{ name: '1AUT', courseId: COURSE }] },
    ];
    db.memory.attendance = [
        // Dia 1: Lógica presente, Redes falta (com observação do professor e IP do login).
        call('a1', ANA, daysAgo(10), [{ ordem: 1, disciplinaId: 'LOG', status: 'presente' }, { ordem: 2, disciplinaId: 'RED', status: 'falta' }],
            { observacao: 'Saiu mais cedo sem avisar', loginAccess: { horaAcesso: '07:10', ip: '10.0.0.7', source: 'login' } }),
        // Dia 2: as duas aulas justificadas com atestado abonado (não contam).
        call('a2', ANA, daysAgo(8), [{ ordem: 1, disciplinaId: 'LOG', status: 'justificada' }, { ordem: 2, disciplinaId: 'RED', status: 'justificada' }],
            { justificativa: { tipo: 'atestado', de: daysAgo(8), ate: daysAgo(8), abonado: true, texto: 'Consulta no cardiologista', arquivo: '/uploads/atestado-ana.pdf', arquivoNome: 'atestado.pdf' } }),
        // Dia 3: Redes justificada pelo responsável, sem abono (conta como falta).
        call('a3', ANA, daysAgo(5), [{ ordem: 1, disciplinaId: 'RED', status: 'justificada' }],
            { justificativa: { tipo: 'responsavel', abonado: false, texto: 'Viagem da família' } }),
        // Dia 4: registro antigo, sem aulas (vale como uma aula sem disciplina).
        { id: 'a4', studentEmail: ANA, studentClass: '1AUT', courseId: COURSE, date: daysAgo(3), status: 'ausente', origin: 'manual', timestamp: now },
        // Mais de 365 dias: conta na frequência, mas não entra na lista de dias.
        call('a5', ANA, daysAgo(400), [{ ordem: 1, disciplinaId: 'LOG', status: 'falta' }]),
        // Outro curso, mesmo nome de turma: fora de tudo.
        { ...call('a6', ANA, daysAgo(2), [{ ordem: 1, disciplinaId: 'LOG', status: 'falta' }]), courseId: OTHER_COURSE },
        // Bruno, outra turma.
        { ...call('b1', BRUNO, daysAgo(2), [{ ordem: 1, disciplinaId: 'LOG', status: 'falta' }]), studentClass: '2AUT' },
    ];
    db.memory.submissions = [];
    db.memory.certificates = [];
    db.memory.auditLogs = [];
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const ATT = `/api/student/attendance?courseId=${COURSE}&studentClass=1AUT`;

test('[UC-CONTA-003] frequência do aluno: só a turma dele e a mesma conta do boletim do painel', async () => {
    assert.equal((await request(app).get(ATT)).status, 400, 'sem sessão: o mesmo 400 das outras rotas do aluno');
    const other = await asStudent(BRUNO, request(app).get(ATT));
    assert.equal(other.status, 403, 'aluno de outra turma não lê a frequência desta');
    const wrongCourse = await asStudent(BRUNO, request(app).get(`/api/student/attendance?courseId=${COURSE}&studentClass=1AUT`));
    assert.equal(wrongCourse.status, 403);

    const res = await asStudent(ANA, request(app).get(ATT));
    assert.equal(res.status, 200, res.text);
    const body = res.body;
    // Presenças: LOG 1; faltas que contam: RED (a1), RED justificada sem abono (a3), a4 (sem
    // disciplina) e LOG de 400 dias (a5). Abonadas (a2): LOG e RED, fora da conta.
    assert.equal(body.presencas, 1);
    assert.equal(body.faltasTotal, 4);
    assert.equal(body.aulas, 5);
    assert.equal(body.frequencia, 20);
    assert.equal(body.justificadas, 2);
    assert.equal(body.limite, 80, 'sem critérios: o limite de risco da turma');
    assert.equal(body.limiteOrigem, 'turma');
    assert.equal(body.abaixoDoLimite, true);

    const report = await asAdmin(request(app).get(`/api/admin/student/report?email=${encodeURIComponent(ANA)}&courseId=${COURSE}&studentClass=1AUT`));
    assert.equal(report.status, 200, report.text);
    assert.equal(report.body.attendance.frequency, body.frequencia, 'a frequência geral é a do boletim');
    const fromReport = report.body.attendance.disciplines.map(d => ({ id: d.id, nome: d.name, aulas: d.total, presencas: d.presentes, faltas: d.faltas, frequencia: d.frequencia, faltasPermitidasRestantes: d.faltasPermitidasRestantes }));
    const fromStudent = body.porDisciplina.map(d => ({ id: d.id, nome: d.nome, aulas: d.aulas, presencas: d.presencas, faltas: d.faltas, frequencia: d.frequencia, faltasPermitidasRestantes: d.faltasPermitidasRestantes }));
    assert.deepEqual(fromStudent, fromReport, 'por disciplina igual à do boletim do painel');
    const byId = Object.fromEntries(body.porDisciplina.map(d => [d.id, d]));
    assert.equal(byId.LOG.justificadas, 1);
    assert.equal(byId.RED.justificadas, 1);
    assert.equal(byId.RED.faltas, 2);
    assert.equal(byId.BDD.aulas, 0, 'disciplina com carga horária e sem chamada aparece, como no boletim');
    assert.equal(byId[''].nome, 'Sem disciplina');
});

test('[UC-CONTA-003] dias com falta: últimos 365 dias, sem observação, texto, comprovante, IP nem quem marcou', async () => {
    const res = await asStudent(ANA, request(app).get(ATT));
    assert.equal(res.status, 200);
    const dias = res.body.faltas;
    assert.deepEqual(dias.map(d => d.date), [daysAgo(3), daysAgo(5), daysAgo(8), daysAgo(10)], 'do mais recente para o mais antigo, sem o de 400 dias nem o do outro curso');
    const [legado, responsavel, abonado, falta] = dias;
    assert.deepEqual(legado.aulas, [{ ordem: 1, disciplinaId: null, disciplina: 'Sem disciplina', status: 'falta', contaComoFalta: true }]);
    assert.equal(legado.justificativa, null);
    assert.deepEqual(responsavel.justificativa, { tipo: 'responsavel', tipoRotulo: 'Justificativa do responsável', abonado: false });
    assert.equal(responsavel.aulas[0].contaComoFalta, true);
    assert.deepEqual(abonado.justificativa, { tipo: 'atestado', tipoRotulo: 'Atestado', abonado: true });
    assert.deepEqual(abonado.aulas.map(a => [a.disciplina, a.status, a.contaComoFalta]), [['Lógica', 'justificada', false], ['Redes', 'justificada', false]]);
    assert.deepEqual(falta.aulas.map(a => [a.ordem, a.disciplina, a.status]), [[2, 'Redes', 'falta']], 'só a aula da falta, não a presença do mesmo dia');
    const text = JSON.stringify(res.body);
    for (const secret of ['Saiu mais cedo', '10.0.0.7', 'cardiologista', 'atestado-ana.pdf', 'atestado.pdf', 'Viagem', 'prof@auto.local']) {
        assert.ok(!text.includes(secret), `a resposta não leva "${secret}"`);
    }
    assert.equal(res.headers['cache-control'], 'no-store');
});

test('[UC-CONTA-003] com critérios do curso, o limite é a frequência mínima; o Início mostra o mesmo número', async () => {
    db.memory.courses[0].avaliacao = { ativo: true, mediaMinima: 60, frequenciaMinima: 70 };
    const res = await asStudent(ANA, request(app).get(ATT));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.limite, 70);
    assert.equal(res.body.limiteOrigem, 'criterios');

    // O cartão Frequência do Início não conta a falta do outro curso com o mesmo nome de turma.
    const dashboard = await asStudent(ANA, request(app).get(`/api/student/dashboard?courseId=${COURSE}&studentClass=1AUT`));
    assert.equal(dashboard.status, 200, dashboard.text);
    assert.equal(dashboard.body.frequency, res.body.frequencia);
    const otherCourse = await asStudent(ANA, request(app).get(`/api/student/attendance?courseId=${OTHER_COURSE}&studentClass=1AUT`));
    assert.equal(otherCourse.status, 200);
    assert.equal(otherCourse.body.faltasTotal, 1);
    assert.deepEqual(otherCourse.body.faltas.map(d => d.date), [daysAgo(2)]);
});

test('[UC-CONTA-003] telefone: só phone e guardianPhone, auditoria do aluno e Minha conta lê na hora', async () => {
    const account = await asStudent(ANA, request(app).get('/api/student/account'));
    assert.equal(account.status, 200);
    assert.equal(account.body.phone, '(81) 98888-0000');
    assert.equal(account.body.guardianPhone, '');
    assert.equal(account.body.podeAlterarTelefone, true);

    const saved = await asStudent(ANA, request(app).post('/api/student/profile'))
        .send({ phone: ' (81) 99999-1234 ', guardianPhone: '81 3222-1000', name: 'Outro Nome', nomeSocial: 'Outro', matricula: 'X-1', status: 'Inativo', classes: [] });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.body.saved, true);
    assert.equal(saved.body.phone, '(81) 99999-1234');
    const ana = student(ANA);
    assert.equal(ana.phone, '(81) 99999-1234');
    assert.equal(ana.guardianPhone, '81 3222-1000');
    assert.equal(ana.guardian.phone, '81 3222-1000', 'o bloco do responsável (o que a ficha do painel grava de volta) fica igual');
    assert.equal(ana.name, 'Ana Souza', 'nome, e-mail, situação e turmas continuam com a escola');
    assert.equal(ana.email, ANA);
    assert.equal(ana.status, 'Ativo');
    assert.equal(ana.classes.length, 2);
    assert.equal(ana.nomeSocial, undefined);
    assert.equal(ana.matricula, undefined);

    const entries = audits('student_self_updated');
    assert.deepEqual(entries.map(e => [e.field, e.oldValue, e.newValue]), [
        ['Telefone', '(81) 98888-0000', '(81) 99999-1234'],
        ['Telefone do responsável', '', '81 3222-1000'],
    ]);
    entries.forEach(entry => {
        assert.equal(entry.actor, ANA);
        assert.equal(entry.actorRole, 'aluno');
        assert.equal(entry.category, 'student');
        assert.equal(entry.studentEmail, ANA);
    });

    // Mesmo valor: nada muda, nada novo na auditoria.
    const same = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: '(81) 99999-1234' });
    assert.equal(same.status, 200);
    assert.equal(same.body.saved, false);
    assert.equal(audits('student_self_updated').length, 2);

    // O histórico do cadastro em Meus dados mostra a troca ao aluno.
    const myData = await asStudent(ANA, request(app).get('/api/student/my-data'));
    assert.equal(myData.status, 200, myData.text);
    const history = JSON.stringify(myData.body.data ? myData.body.data.profileHistory : myData.body.profileHistory);
    assert.ok(history.includes('(81) 99999-1234'), 'a troca aparece no histórico do cadastro');

    // Minha conta lê o valor novo.
    const after = await asStudent(ANA, request(app).get('/api/student/account'));
    assert.equal(after.body.phone, '(81) 99999-1234');
    assert.equal(after.body.guardianPhone, '81 3222-1000');
});

test('[UC-CONTA-003] telefone recusado: formato, tamanho, vazio, cadastro encerrado e menor sem telefone do responsável', async () => {
    const bad = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: '1234' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.field, 'phone');
    const badGuardian = await asStudent(ANA, request(app).post('/api/student/profile')).send({ guardianPhone: 'abc' });
    assert.equal(badGuardian.status, 400);
    assert.equal(badGuardian.body.field, 'guardianPhone');
    const tooLong = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: '9'.repeat(41) });
    assert.equal(tooLong.status, 400);
    const wrongType = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: 81999990000 });
    assert.equal(wrongType.status, 400);
    const nothing = await asStudent(ANA, request(app).post('/api/student/profile')).send({ name: 'Só o nome' });
    assert.equal(nothing.status, 400);
    assert.equal(student(ANA).phone, '(81) 98888-0000');

    // E-mail de outra pessoa no corpo: a sessão recusa antes da rota.
    const otherEmail = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: '(81) 91111-2222', email: 'outro@auto.local' });
    assert.equal(otherEmail.status, 403);
    assert.equal(student(ANA).phone, '(81) 98888-0000');

    // Cadastro encerrado: a sessão do aluno já não vale (só "Ativo" entra); a rota também
    // recusa por conta própria, e Minha conta diz que não dá para mudar.
    const closed = await asStudent(CAIO, request(app).post('/api/student/profile')).send({ phone: '(81) 91111-2222' });
    assert.equal(closed.status, 403);
    assert.equal(student(CAIO).phone, '81 3333-4444');
    assert.equal(studentPhones(student(CAIO)).podeAlterarTelefone, false);
    assert.equal(studentPhones({ ...student(ANA), status: 'Anonimizado' }).podeAlterarTelefone, false);
    assert.equal(studentPhones(student(ANA)).podeAlterarTelefone, true);

    const minorClear = await asStudent(DORA, request(app).post('/api/student/profile')).send({ guardianPhone: '' });
    assert.equal(minorClear.status, 400);
    assert.equal(minorClear.body.field, 'guardianPhone');
    assert.equal(student(DORA).guardian.phone, '(81) 97777-1111');
    const minorChange = await asStudent(DORA, request(app).post('/api/student/profile')).send({ guardianPhone: '(81) 96666-2222' });
    assert.equal(minorChange.status, 200, minorChange.text);
    assert.deepEqual(student(DORA).guardian, { name: 'Marta Melo', phone: '(81) 96666-2222', email: '', parentesco: 'mãe', observacao: 'só à tarde' });
    assert.equal(student(DORA).guardianPhone, '(81) 96666-2222');

    assert.equal(audits('student_self_updated').length, 1, 'só a troca aceita vai para a auditoria');
});

test('[UC-CONTA-003] falta só pela hora do acesso: marcada como automática até a chamada do professor, e o fuso da escola vai junto', async () => {
    // Ana entrou às 10:20 de ontem: o acesso marcou falta nas duas aulas que já tinham começado.
    db.memory.attendance.push({
        id: 'l1', studentEmail: ANA, studentClass: '1AUT', courseId: COURSE, date: daysAgo(1), origin: 'login', source: 'login',
        horaAcesso: '10:20', ip: '10.0.0.9', userAgent: 'Celular', justificativa: null, markedBy: null, timestamp: Date.now(),
        aulas: [{ ordem: 1, disciplinaId: 'LOG', inicio: '07:30', status: 'falta', hora: '10:20' }, { ordem: 2, disciplinaId: 'RED', inicio: '08:20', status: 'falta', hora: '10:20' }],
    });
    const res = await asStudent(ANA, request(app).get(ATT));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.fuso, 'America/Sao_Paulo', 'o fuso da escola, para o rodapé do boletim impresso');
    assert.equal(res.body.faltasTotal, 6, 'conta como no boletim do painel');
    assert.equal(res.body.faltasAutomaticas, 2);
    const [ontem, ...antes] = res.body.faltas;
    assert.equal(ontem.date, daysAgo(1));
    assert.equal(ontem.automatica, true, 'o dia diz que foi só pela hora do acesso');
    antes.forEach(dia => assert.equal(dia.automatica, false, `${dia.date} veio da chamada ou da marcação do professor`));
    assert.ok(!JSON.stringify(res.body).includes('10.0.0.9'), 'o IP do acesso não vai para o aluno');
    const report = await asAdmin(request(app).get(`/api/admin/student/report?email=${encodeURIComponent(ANA)}&courseId=${COURSE}&studentClass=1AUT`));
    assert.equal(report.body.attendance.frequency, res.body.frequencia, 'a mesma frequência do boletim');

    // O professor fez a chamada do dia (Ana estava na 2ª aula): a chamada toma o lugar do acesso.
    db.memory.attendance.push(call('c1', ANA, daysAgo(1), [{ ordem: 1, disciplinaId: 'LOG', status: 'falta' }, { ordem: 2, disciplinaId: 'RED', status: 'presente' }]));
    const after = await asStudent(ANA, request(app).get(ATT));
    assert.equal(after.body.faltasAutomaticas, 0);
    assert.equal(after.body.faltasTotal, 5);
    assert.equal(after.body.faltas[0].automatica, false);
    assert.deepEqual(after.body.faltas[0].aulas.map(a => a.disciplina), ['Lógica']);
});

test('[UC-CONTA-003] telefone com texto livre é recusado; pontuação de telefone e código do país passam', async () => {
    // Quebra de linha, tabulação e espaços Unicode (não separável, ideográfico, de largura
    // zero) também são recusados: só o espaço comum separa os números.
    const controles = ['81 9999\n0000', '\t81\t9999\t0000\t', '81\r99999-0000', '81\u00a099999-0000', '81\u300099999-0000', '81\u200b99999-0000', '81\v99999\f0000'];
    for (const value of ['liga pra mim 12345678 <script>', '(81) 99999-0000 ramal 2', 'tel: 81999990000', ...controles]) {
        const res = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: value });
        assert.equal(res.status, 400, value);
        assert.equal(res.body.field, 'phone');
        const guardian = await asStudent(ANA, request(app).post('/api/student/profile')).send({ guardianPhone: value });
        assert.equal(guardian.status, 400, value);
        assert.equal(guardian.body.field, 'guardianPhone');
    }
    assert.equal(student(ANA).phone, '(81) 98888-0000');
    assert.equal(audits('student_self_updated').length, 0);
    for (const value of ['+55 (81) 99999-0000', '81.3222.1000', '81 99999 0000']) {
        const res = await asStudent(ANA, request(app).post('/api/student/profile')).send({ phone: value });
        assert.equal(res.status, 200, `${value}: ${res.text}`);
        assert.equal(student(ANA).phone, value);
    }
});
