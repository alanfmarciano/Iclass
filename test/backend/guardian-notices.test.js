// Aviso ao responsável e registro do contato (fase 3, B19 / P5-S8, FUN-11; D1 a D5 do P5).
// [UC-RESPONSAVEL-001] aviso: faltas do dia pelo registro que vale (chamada > manual >
//   login), frequência de computeAttendanceStats, só nota publicada, escopo 403, período
//   até 400 dias, texto sem dado de outro aluno, links só com linksExternos.
// [UC-RESPONSAVEL-002] maior de idade: aviso 'maior_de_idade', marca "o aluno autorizou"
//   obrigatória, lote e aviso da turma deixam os maiores de fora por padrão.
// [UC-RESPONSAVEL-003] registro do contato: append, resumo do servidor, auditoria na mesma
//   gravação, 'corrige' do mesmo aluno, lote de 30 alunos, coordenação só lê.
// [UC-RESPONSAVEL-004] ciclo de vida: troca de e-mail, anonimizar, apagar de vez, mesclar,
//   religar e Meus dados (aluno e administração).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-responsaveis-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const attendanceUtil = require('../../backend/utils/attendance.js');
const notices = require('../../backend/utils/guardianNotice.js');
const settingsUtil = require('../../backend/utils/settings.js');
const studentData = require('../../backend/utils/studentDataHandlers.js');
const { missingCollectionOutcome } = require('../../backend/utils/backupSchema.js');
const { createAdminSession, createStudentSession } = require('../../backend/utils/authSessions.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso_resp';
const CLASS = '1A';
const OTHER = '1B';
const ANA = 'ana@resp.local';
const BRUNO = 'bruno@resp.local';
const CAIO = 'caio@resp.local';
const DAVI = 'davi@resp.local';
const tokens = {};
let app;
let saves = [];

const as = (who, req) => req.set('x-admin-session', tokens[who]);
const asStudent = (email, req) => req.set('x-session-token', tokens[email]);
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const Q = `courseId=${COURSE}&studentClass=${CLASS}`;

function day(email, date, origin, aulas, extra = {}) {
    return {
        id: `att_${email}_${date}_${origin}`,
        studentEmail: email,
        courseId: COURSE,
        studentClass: CLASS,
        date,
        origin,
        aulas: aulas.map(([disciplinaId, status], index) => ({ ordem: index + 1, disciplinaId, status, inicio: '', hora: '' })),
        ...extra,
    };
}

function submission(id, email, examKey, score, published) {
    return {
        id, examKey, score, maxScore: 100, gradePublished: published, timestamp: '2026-03-10T10:00:00.000Z',
        student: { email, studentClass: CLASS, courseId: COURSE }, studentClass: CLASS, courseId: COURSE,
    };
}

function seed() {
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo' } };
    db.memory.schools = [{ id: 'escola_r', name: 'Escola Modelo', info: { tradeName: 'Escola Modelo' }, branding: {} }];
    db.memory.courses = [{
        id: COURSE,
        name: 'Informática',
        schoolId: 'escola_r',
        disciplinas: [{ id: 'RED', nome: 'Redes' }, { id: 'PRG', nome: 'Programação' }],
        structure: [{ id: 'm1', name: 'Módulo 1', units: [
            { key: 'u1', name: 'Introdução', apostilaKey: 'Apostila_U1', avaliacaoKey: 'Avaliacao_U1' },
            { key: 'u2', name: 'Redes', apostilaKey: 'Apostila_U2', avaliacaoKey: 'Avaliacao_U2' },
        ] }],
    }];
    db.memory.classes = [{ name: CLASS, courseId: COURSE, period: 'Manhã' }, { name: OTHER, courseId: COURSE, period: 'Tarde' }];
    const pass = db.hashPassword('Senha-forte-123');
    db.memory.students = [
        { id: 'alu_00000000000000a1', name: 'Ana Souza', email: ANA, matricula: 'M-001', birthDate: '2012-05-10', status: 'Ativo', password: pass,
            classes: [{ name: CLASS, courseId: COURSE }], guardian: { name: 'Maria Souza', parentesco: 'Mãe', phone: '(11) 98888-1100', email: 'maria@familia.local' } },
        { id: 'alu_00000000000000b2', name: 'Bruno Lima', email: BRUNO, matricula: 'M-002', birthDate: '2000-01-01', status: 'Ativo', password: pass,
            classes: [{ name: CLASS, courseId: COURSE }], guardian: { name: 'José Lima', parentesco: 'Pai', phone: '(11) 97777-2200' } },
        { id: 'alu_00000000000000c3', name: 'Caio Prado', email: CAIO, matricula: 'M-003', status: 'Ativo', password: pass, classes: [{ name: CLASS, courseId: COURSE }] },
        { id: 'alu_00000000000000d4', name: 'Davi Reis', email: DAVI, matricula: 'M-004', birthDate: '2011-01-01', status: 'Ativo', password: pass,
            classes: [{ name: OTHER, courseId: COURSE }], guardian: { name: 'Rita Reis', phone: '(11) 96666-3300' } },
    ];
    db.memory.admins = [
        { email: 'adm@resp.local', name: 'Administração', role: 'admin', password: pass },
        { email: 'prof@resp.local', name: 'Prof. Ana Paula', role: 'professor', password: pass, assignedClasses: [{ courseId: COURSE, className: CLASS }] },
        { email: 'prof2@resp.local', name: 'Outro Professor', role: 'professor', password: pass, assignedClasses: [{ courseId: COURSE, className: OTHER }] },
        { email: 'monitor@resp.local', name: 'Auxiliar', role: 'monitor', password: pass, assignedClasses: [{ courseId: COURSE, className: CLASS }] },
        { email: 'coord@resp.local', name: 'Coordenação', role: 'coordenacao', password: pass, assignedSchoolIds: ['escola_r'] },
    ];
    db.memory.adminSessions = {};
    db.memory.sessions = {};
    db.memory.attendance = [
        // 02/03: a chamada (só Redes em falta) vale sobre a marca manual (tudo falta) e o
        // login (presente) do mesmo dia.
        day(ANA, '2026-03-02', 'login', [['', 'presente']]),
        day(ANA, '2026-03-02', 'manual', [['RED', 'falta'], ['PRG', 'falta']]),
        day(ANA, '2026-03-02', 'chamada', [['RED', 'falta'], ['PRG', 'presente']]),
        // 03/03: falta justificada e abonada não conta.
        day(ANA, '2026-03-03', 'chamada', [['RED', 'justificada'], ['PRG', 'justificada']], { justificativa: { abonado: true, motivo: 'Atestado' } }),
        // 04/03: registro antigo, sem aulas, ausente = 1 falta.
        { id: 'att_legado', studentEmail: ANA, courseId: COURSE, studentClass: CLASS, date: '2026-03-04', origin: 'manual', status: 'ausente' },
        day(ANA, '2026-03-05', 'chamada', [['RED', 'presente'], ['PRG', 'presente']]),
        day(BRUNO, '2026-03-02', 'chamada', [['RED', 'falta'], ['PRG', 'falta']]),
        day(CAIO, '2026-03-02', 'chamada', [['RED', 'presente'], ['PRG', 'presente']]),
    ];
    db.memory.evaluations = { Avaliacao_U1: { title: 'Prova de Introdução', questions: [] }, Avaliacao_U2: { title: 'Prova de Redes', questions: [] } };
    db.memory.submissions = [
        submission('s1', ANA, 'Avaliacao_U1', 75, true),
        submission('s2', ANA, 'Avaliacao_U2', 30, false),
        submission('s3', BRUNO, 'Avaliacao_U1', 40, true),
    ];
    db.memory.examApplications = [];
    db.memory.guardianContacts = [];
    db.memory.auditLogs = [];
    db.memory.certificates = [];
    ['admin', 'prof', 'prof2', 'monitor', 'coord'].forEach(who => {
        tokens[who] = createAdminSession(db.memory, `${who === 'admin' ? 'adm' : who}@resp.local`);
    });
    [ANA, BRUNO].forEach(email => { tokens[email] = createStudentSession(db.memory, email); });
    saves = [];
}

function notice(who, email, extra = '') {
    return as(who, request(app).get(`/api/admin/guardian-notices/student?${Q}&email=${encodeURIComponent(email)}${extra}`));
}

function record(body, who = 'prof') {
    return as(who, request(app).post('/api/admin/guardian-contacts')).send({ courseId: COURSE, studentClass: CLASS, ...body });
}

test.before(async () => {
    await db.init();
    app = createApp();
    const original = db.save.bind(db);
    db.save = (options) => { saves.push(options && options.only ? [...options.only].sort() : 'full'); return original(options); };
});
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// [UC-RESPONSAVEL-001] o aviso
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-001] faltas do dia pelo registro que vale (chamada sobre manual e login); frequência de computeAttendanceStats', async () => {
    const res = await notice('prof', ANA, '&motivo=faltas&de=2026-03-02&ate=2026-03-02');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const aviso = res.body.aviso;
    assert.deepEqual(aviso.faltas, [{ data: '2026-03-02', aulasNoDia: 2, aulas: [{ ordem: 1, disciplinaId: 'RED', disciplina: 'Redes', justificada: false }] }]);
    assert.equal(aviso.resumo.faltasNoPeriodo, 1);
    assert.equal(aviso.resumo.aulasNoPeriodo, 2);
    assert.deepEqual(aviso.resumo.disciplinasComFalta, ['Redes']);
    // A frequência geral é a do boletim até o fim do período: os registros que valem no
    // dia, contados por computeAttendanceStats (a justificada abonada fica fora da conta).
    const rows = attendanceUtil.dedupeByDate(db.memory.attendance.filter(item => item.studentEmail === ANA));
    const stats = attendanceUtil.computeAttendanceStats(rows.filter(item => item.date <= '2026-03-02'));
    assert.equal(aviso.frequencia.geralPct, stats.frequenciaGeral);
    assert.equal(aviso.frequencia.faltas, stats.faltasContam);
    assert.equal(aviso.frequencia.faltas, 1, 'só 02/03 (Redes): o resto é depois do período');
    const allStats = attendanceUtil.computeAttendanceStats(rows);
    assert.equal(aviso.responsavel.nome, 'Maria Souza');
    assert.equal(aviso.responsavel.temContato, true);
    assert.deepEqual(aviso.avisos, []);
    assert.match(aviso.texto, /^Olá, Maria Souza\.\nAqui é Prof\. Ana Paula, da Escola Modelo\./);
    assert.match(aviso.texto, /Ana Souza, da turma 1A, faltou no dia 02\/03\/2026: 1ª aula \(Redes\)\./);
    assert.match(aviso.texto, new RegExp(`frequência geral até 02/03/2026 era de ${stats.frequenciaGeral}%`));
    assert.deepEqual(aviso.ultimosContatos, []);
    assert.equal(aviso.ultimoContatoNoPeriodo, null);

    // Período de vários dias: a lista por dia; o abonado não entra; o registro antigo entra.
    const longer = await notice('prof', ANA, '&de=2026-03-01&ate=2026-03-31');
    assert.equal(longer.status, 200);
    assert.deepEqual(longer.body.aviso.faltas.map(item => item.data), ['2026-03-02', '2026-03-04']);
    assert.equal(longer.body.aviso.frequencia.geralPct, allStats.frequenciaGeral);
    assert.equal(longer.body.aviso.frequencia.faltas, 2, '02/03 (Redes) e 04/03 (registro antigo)');
    assert.match(longer.body.aviso.texto, /teve 2 faltas no período de 01\/03\/2026 a 31\/03\/2026:\n- 02\/03\/2026: 1ª aula \(Redes\)\n- 04\/03\/2026: 1ª aula/);

    // Faltou todas as aulas do dia: "as 2 aulas (Redes e Programação)".
    const bruno = await notice('prof', BRUNO, '&de=2026-03-02&ate=2026-03-02');
    assert.match(bruno.body.aviso.texto, /Bruno Lima, da turma 1A, faltou no dia 02\/03\/2026: as 2 aulas \(Redes e Programação\)\./);
});

test('[UC-RESPONSAVEL-001] acompanhamento: só nota publicada entra, pelo boletim; o Professor auxiliar recebe sem notas', async () => {
    const res = await notice('prof', ANA, '&motivo=boletim&de=2026-03-01&ate=2026-03-31');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const aviso = res.body.aviso;
    assert.deepEqual(aviso.notas.map(item => [item.avaliacao, item.notaTexto]), [['Prova de Introdução', '7,5']]);
    assert.equal(aviso.notasVisiveis, true);
    assert.match(aviso.texto, /- Prova de Introdução \(Módulo 1\): 7,5/);
    assert.equal(aviso.texto.includes('Prova de Redes'), false, 'a nota não publicada não entra');
    assert.match(aviso.texto, /Por disciplina: Programação \d+%; Redes \d+%\./);

    const monitor = await notice('monitor', ANA, '&motivo=boletim&de=2026-03-01&ate=2026-03-31');
    assert.equal(monitor.status, 200, JSON.stringify(monitor.body));
    assert.deepEqual(monitor.body.aviso.notas, []);
    assert.equal(monitor.body.aviso.notasVisiveis, false);
    assert.ok(monitor.body.aviso.avisos.includes('notas_ocultas'));
    assert.equal(/7,5|Notas publicadas/.test(monitor.body.aviso.texto), false);
});

test('[UC-RESPONSAVEL-001] escopo: aluno e turma de fora do professor 403; aluno de outra turma 404; período acima de 400 dias 400', async () => {
    const outsideClass = await as('prof2', request(app).get(`/api/admin/guardian-notices/student?${Q}&email=${ANA}`));
    assert.equal(outsideClass.status, 403);
    const outsideStudent = await as('prof2', request(app).get(`/api/admin/guardian-notices/student?courseId=${COURSE}&studentClass=${OTHER}&email=${ANA}`));
    assert.equal(outsideStudent.status, 403, 'o aluno de fora do escopo no guarda');
    const notInClass = await notice('admin', DAVI);
    assert.equal(notInClass.status, 404);
    assert.equal(notInClass.body.code, 'student_not_found');
    const tooLong = await notice('prof', ANA, '&de=2025-01-01&ate=2026-03-02');
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.body.field, 'ate');
    const reversed = await notice('prof', ANA, '&de=2026-03-05&ate=2026-03-01');
    assert.equal(reversed.status, 400);
    assert.equal(reversed.body.field, 'de');
    const badDate = await notice('prof', ANA, '&de=2026-02-30');
    assert.equal(badDate.status, 400);
    const badReason = await notice('prof', ANA, '&motivo=cobranca');
    assert.equal(badReason.status, 400);
    assert.equal(badReason.body.field, 'motivo');
    const classOut = await as('prof2', request(app).get(`/api/admin/guardian-notices/class?${Q}`));
    assert.equal(classOut.status, 403);
    // Coordenação (só consulta) lê.
    const coord = await notice('coord', ANA, '&de=2026-03-02');
    assert.equal(coord.status, 200);
});

test('[UC-RESPONSAVEL-001] o texto da turma não leva e-mail nem matrícula de nenhum aluno; links só com a configuração ligada', async () => {
    const res = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}&de=2026-03-02&ate=2026-03-02&somente=todos&maiores=1`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.avisos.map(item => item.aluno.email), [ANA, BRUNO, CAIO]);
    res.body.avisos.forEach(item => {
        [ANA, BRUNO, CAIO, DAVI, 'M-001', 'M-002', 'M-003', 'M-004', 'maria@familia.local'].forEach(secret => {
            assert.equal(item.texto.includes(secret), false, `${item.aluno.email}: ${secret}`);
        });
    });
    const ana = res.body.avisos[0];
    assert.equal(ana.linksExternos, true, 'ligado por padrão (P-C1)');
    assert.ok(ana.links.whatsapp.startsWith('https://wa.me/5511988881100?text='));
    assert.equal(decodeURIComponent(ana.links.whatsapp.split('?text=')[1]), ana.texto);
    assert.ok(ana.links.email.startsWith('mailto:maria@familia.local?subject='));
    assert.equal(ana.links.telefone, 'tel:+5511988881100');
    const caio = res.body.avisos[2];
    assert.deepEqual(caio.links, {}, 'sem contato, sem link');
    assert.ok(caio.avisos.includes('sem_contato'));
    assert.ok(caio.avisos.includes('sem_data_nascimento'));
    assert.equal(res.body.resumo.semContato, 1);

    const off = await as('admin', request(app).post('/api/admin/settings')).send({ comunicacao: { linksExternos: false } });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.settings.comunicacao.linksExternos, false);
    assert.deepEqual(audits('settings_updated').at(-1).details.changes, [{ key: 'comunicacao.linksExternos', before: true, after: false }]);
    const again = await notice('prof', ANA, '&de=2026-03-02');
    assert.equal(again.body.aviso.linksExternos, false);
    assert.deepEqual(again.body.aviso.links, {});
    const invalid = await as('admin', request(app).post('/api/admin/settings')).send({ comunicacao: { linksExternos: 'sim' } });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.field, 'comunicacao.linksExternos');
    // Salvar o resto das configurações não mexe no bloco.
    await as('admin', request(app).post('/api/admin/settings')).send({ timezone: 'America/Sao_Paulo' });
    assert.equal(settingsUtil.getSettings().comunicacao.linksExternos, false);
});

test('[UC-RESPONSAVEL-001] banco antigo sem o bloco comunicacao: links ligados; número do WhatsApp com DDD e com 55', () => {
    db.memory.config.settings = { timezone: 'America/Sao_Paulo' };
    assert.deepEqual(settingsUtil.getSettings().comunicacao, { linksExternos: true });
    db.memory.config.settings = { comunicacao: 'estranho' };
    assert.deepEqual(settingsUtil.getSettings().comunicacao, { linksExternos: true });
    assert.equal(notices.whatsappNumber('(11) 98888-1100'), '5511988881100');
    assert.equal(notices.whatsappNumber('+55 11 3333-4444'), '551133334444');
    assert.equal(notices.whatsappNumber('98888-1100'), '', 'sem DDD não monta o link');
});

test('[UC-RESPONSAVEL-001] reunião: data, hora e local no texto; o que falta fica marcado', async () => {
    const res = await notice('prof', ANA, '&motivo=reuniao&reuniaoData=2026-04-10&reuniaoHora=19:00&reuniaoLocal=Auditório');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.aviso.texto, /no dia 10\/04\/2026 às 19:00, em Auditório\./);
    assert.equal(res.body.aviso.assunto, 'Reunião de pais e responsáveis - turma 1A');
    const partial = await notice('prof', ANA, '&motivo=reuniao');
    assert.match(partial.body.aviso.texto, /no dia \[data\] às \[hora\], em \[local\]\./);
    const bad = await notice('prof', ANA, '&motivo=reuniao&reuniaoHora=7h');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.field, 'reuniaoHora');
});

// ---------------------------------------------------------------------------
// [UC-RESPONSAVEL-002] maior de idade
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-002] maior de idade: aviso maior_de_idade; registrar pede a marca do aluno; com a marca grava', async () => {
    const res = await notice('prof', BRUNO, '&de=2026-03-02');
    assert.equal(res.status, 200);
    assert.ok(res.body.aviso.avisos.includes('maior_de_idade'));
    assert.equal(res.body.aviso.aluno.maiorDeIdade, true);

    const refused = await record({ email: BRUNO, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, 'Marque que o aluno autorizou o contato.');
    assert.equal(refused.body.field, 'autorizadoPeloAluno');
    assert.equal(db.memory.guardianContacts.length, 0);

    const ok = await record({ email: BRUNO, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02', autorizadoPeloAluno: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.contato.autorizadoPeloAluno, true);
    // Menor de idade: a marca não é pedida nem gravada.
    const minor = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', autorizadoPeloAluno: true });
    assert.equal(minor.status, 201);
    assert.equal('autorizadoPeloAluno' in db.memory.guardianContacts[1], false);
});

test('[UC-RESPONSAVEL-002] aviso da turma e lote deixam os maiores de fora por padrão e contam quem ficou de fora', async () => {
    const res = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}&de=2026-03-02&ate=2026-03-02`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.avisos.map(item => item.aluno.email), [ANA], 'só quem faltou, sem o maior');
    assert.equal(res.body.resumo.maioresForaDaLista, 1);
    assert.equal(res.body.resumo.maiores, 1);
    const withAdults = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}&de=2026-03-02&ate=2026-03-02&maiores=1`));
    assert.deepEqual(withAdults.body.avisos.map(item => item.aluno.email), [ANA, BRUNO]);

    const batch = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({
        courseId: COURSE, studentClass: CLASS, emails: [ANA, BRUNO, DAVI, 'ninguem@resp.local'], motivo: 'reuniao', canal: 'impresso', de: '2026-03-02',
    });
    assert.equal(batch.status, 201, JSON.stringify(batch.body));
    assert.equal(batch.body.registrados, 1);
    assert.deepEqual(batch.body.ignorados, [
        { email: BRUNO, motivo: 'maior_de_idade' },
        { email: DAVI, motivo: 'fora_da_turma' },
        { email: 'ninguem@resp.local', motivo: 'fora_da_turma' },
    ]);
    const authorized = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({
        courseId: COURSE, studentClass: CLASS, emails: [BRUNO], autorizados: [BRUNO], motivo: 'reuniao', canal: 'pessoalmente',
    });
    assert.equal(authorized.status, 201);
    assert.equal(authorized.body.contatos[0].autorizadoPeloAluno, true);
    const whatsapp = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({
        courseId: COURSE, studentClass: CLASS, emails: [ANA], motivo: 'reuniao', canal: 'whatsapp',
    });
    assert.equal(whatsapp.status, 400, 'lote só impresso ou pessoalmente');
});

// ---------------------------------------------------------------------------
// [UC-RESPONSAVEL-003] registro do contato
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-003] contato: append, resumo refeito no servidor, auditoria na mesma gravação; aparece no aviso e no histórico', async () => {
    const res = await record({
        email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-01', ate: '2026-03-31', observacao: '  Mãe respondeu\nque vai trazer o atestado ',
        resumo: { faltasNoPeriodo: 99, aulasNoPeriodo: 99 },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(db.memory.guardianContacts.length, 1);
    const row = db.memory.guardianContacts[0];
    assert.match(row.id, notices.CONTACT_ID_PATTERN);
    assert.deepEqual(Object.keys(row).sort(), ['canal', 'courseId', 'id', 'motivo', 'observacao', 'periodo', 'registradoEm', 'registradoPor', 'responsavel', 'resumo', 'schemaVersion', 'studentClass', 'studentEmail', 'studentId'].sort());
    assert.deepEqual(row.resumo.faltasNoPeriodo, 2, 'o resumo enviado pelo cliente é ignorado');
    assert.deepEqual(row.resumo.disciplinasComFalta, ['Redes']);
    assert.deepEqual(row.responsavel, { nome: 'Maria Souza', parentesco: 'Mãe' });
    assert.equal(row.observacao, 'Mãe respondeu que vai trazer o atestado');
    assert.equal(row.studentId, 'alu_00000000000000a1');
    assert.equal(row.registradoPor, 'prof@resp.local');
    assert.equal(JSON.stringify(row).includes('98888'), false, 'sem o telefone do responsável');
    const audit = audits('guardian_contact_recorded');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].category, 'student');
    assert.equal(audit[0].studentEmail, ANA);
    assert.equal(audit[0].details.contactId, row.id);
    assert.deepEqual(saves.at(-1), ['auditLogs', 'guardianContacts']);
    assert.equal(res.body.contato.canalTexto, 'WhatsApp');
    assert.equal(res.body.contato.registradoPorNome, 'Prof. Ana Paula');

    const after = await notice('prof', ANA, '&de=2026-03-02');
    assert.equal(after.body.aviso.ultimoContatoNoPeriodo.id, row.id);
    assert.equal(after.body.aviso.ultimosContatos[0].id, row.id);

    const second = await record({ email: ANA, motivo: 'outro', canal: 'pessoalmente', de: '2026-03-05' });
    assert.equal(second.status, 201);
    const history = await as('coord', request(app).get(`/api/admin/guardian-contacts?${Q}&email=${ANA}`));
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.contatos.map(item => item.motivo), ['faltas', 'outro'], 'do mais antigo ao mais novo');
    const filtered = await as('prof', request(app).get(`/api/admin/guardian-contacts?${Q}&de=2026-03-05&ate=2026-03-05`));
    assert.deepEqual(filtered.body.contatos.map(item => item.motivo), ['faltas', 'outro'], 'o período de março cruza o dia 05');
    const onlyEarly = await as('prof', request(app).get(`/api/admin/guardian-contacts?${Q}&de=2026-04-01&ate=2026-04-02`));
    assert.deepEqual(onlyEarly.body.contatos, []);
});

test('[UC-RESPONSAVEL-003] corrige aponta para contato do mesmo aluno; coordenação não grava; campos errados 400', async () => {
    const bruno = await record({ email: BRUNO, motivo: 'faltas', canal: 'whatsapp', autorizadoPeloAluno: true });
    const ana = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp' });
    assert.equal(ana.status, 201);
    const wrong = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', corrige: bruno.body.contato.id });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, 'contact_not_found');
    const fix = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', corrige: ana.body.contato.id, observacao: 'Foi por telefone, não WhatsApp.' });
    assert.equal(fix.status, 201);
    assert.equal(fix.body.contato.corrige, ana.body.contato.id);
    assert.equal(db.memory.guardianContacts.find(row => row.id === ana.body.contato.id).canal, 'whatsapp', 'a linha antiga nunca muda');

    const coord = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp' }, 'coord');
    assert.equal(coord.status, 403);
    assert.equal(coord.body.code, 'read_only_account');
    const prof2 = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp' }, 'prof2');
    assert.equal(prof2.status, 403);
    const badChannel = await record({ email: ANA, motivo: 'faltas', canal: 'sinal' });
    assert.equal(badChannel.status, 400);
    assert.equal(badChannel.body.field, 'canal');
    const longNote = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', observacao: 'x'.repeat(501) });
    assert.equal(longNote.status, 400);
    assert.equal(longNote.body.field, 'observacao');
    const tooLong = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2024-01-01', ate: '2026-01-01' });
    assert.equal(tooLong.status, 400);
    assert.equal(db.memory.guardianContacts.length, 3);
});

test('[UC-RESPONSAVEL-003] lote com 30 alunos grava 30 linhas e uma entrada guardian_contacts_batch', async () => {
    const emails = [];
    for (let i = 0; i < 30; i++) {
        const email = `lote${String(i).padStart(2, '0')}@resp.local`;
        emails.push(email);
        db.memory.students.push({ id: `alu_000000000000l${String(i).padStart(3, '0')}`, name: `Aluno ${i}`, email, birthDate: '2013-02-02', status: 'Ativo', classes: [{ name: CLASS, courseId: COURSE }] });
    }
    const res = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({ courseId: COURSE, studentClass: CLASS, emails, motivo: 'reuniao', canal: 'impresso', de: '2026-03-10' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.registrados, 30);
    assert.equal(db.memory.guardianContacts.length, 30);
    assert.equal(new Set(db.memory.guardianContacts.map(row => row.lote)).size, 1);
    assert.equal(new Set(db.memory.guardianContacts.map(row => row.id)).size, 30);
    const audit = audits('guardian_contacts_batch');
    assert.equal(audit.length, 1);
    assert.equal(audit[0].details.quantidade, 30);
    assert.equal(audit[0].details.lote, res.body.lote);
    assert.equal(audits('guardian_contact_recorded').length, 0);
    assert.deepEqual(saves.at(-1), ['auditLogs', 'guardianContacts']);
    const coord = await as('coord', request(app).post('/api/admin/guardian-contacts/batch')).send({ courseId: COURSE, studentClass: CLASS, emails, motivo: 'reuniao', canal: 'impresso' });
    assert.equal(coord.status, 403);
});

// ---------------------------------------------------------------------------
// [UC-RESPONSAVEL-004] ciclo de vida do aluno
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-004] troca de e-mail renomeia; Meus dados do aluno e da administração trazem a seção', async () => {
    await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', observacao: 'Avisado.' });
    const res = await as('admin', request(app).post('/api/admin/student/update')).send({ originalEmail: ANA, email: 'ana.nova@resp.local', name: 'Ana Souza', studentClass: CLASS, classes: [{ name: CLASS, courseId: COURSE }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(db.memory.guardianContacts[0].studentEmail, 'ana.nova@resp.local');
    tokens['ana.nova@resp.local'] = createStudentSession(db.memory, 'ana.nova@resp.local');

    const mine = await asStudent('ana.nova@resp.local', request(app).get('/api/student/my-data?finalidade=baixar'));
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.contatosResponsaveis.length, 1);
    assert.equal(mine.body.contatosResponsaveis[0].canal, 'WhatsApp');
    assert.equal(mine.body.contatosResponsaveis[0].observacao, 'Avisado.');
    assert.equal('registradoPor' in mine.body.contatosResponsaveis[0], false, 'o aluno não vê o e-mail de quem registrou');
    assert.equal(mine.body.extraSections.find(item => item.key === 'contatosResponsaveis').label, 'Contatos com responsáveis');
    const admin = await as('admin', request(app).get(`/api/admin/lgpd/students/export?email=${encodeURIComponent('ana.nova@resp.local')}&finalidade=baixar`));
    assert.equal(admin.status, 200);
    assert.equal(admin.body.contatosResponsaveis[0].registradoPor, 'prof@resp.local');
    assert.equal(admin.body.contatosResponsaveis[0].id, db.memory.guardianContacts[0].id);
});

test('[UC-RESPONSAVEL-004] anonimizar: pseudônimo, responsável vazio, observação removida; apagar de vez tira as linhas; Cadastros encerrados conta', async () => {
    await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', observacao: 'Maria Souza disse que Ana Souza (M-001, ana@resp.local) estava doente.' });
    await record({ email: BRUNO, motivo: 'faltas', canal: 'whatsapp', autorizadoPeloAluno: true });
    const batch = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({ courseId: COURSE, studentClass: CLASS, emails: [ANA, CAIO], motivo: 'reuniao', canal: 'impresso' });
    assert.equal(batch.status, 201, JSON.stringify(batch.body));
    db.memory.students.find(item => item.email === ANA).status = 'Transferido';
    db.memory.students.find(item => item.email === BRUNO).status = 'Concluído';
    const closed = await as('admin', request(app).get('/api/admin/students/closed'));
    assert.equal(closed.status, 200);
    assert.equal(closed.body.items.find(item => item.email === ANA).counts.guardianContacts, 2);
    assert.equal(closed.body.countLabels.guardianContacts, 'Contatos com responsáveis');

    const anonymized = await as('admin', request(app).post('/api/admin/students/anonymize')).send({ email: ANA, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(anonymized.status, 200, JSON.stringify(anonymized.body));
    assert.equal(anonymized.body.kept.guardianContacts, 2);
    const pseudonym = db.memory.students.find(item => item.status === 'Anonimizado').email;
    // A trilha do contato e a do lote (e-mails em details.alunos) ficam sem o e-mail dela.
    const trail = JSON.stringify(db.memory.auditLogs.filter(entry => String(entry.action).startsWith('guardian_')));
    assert.equal(trail.includes(ANA), false);
    assert.equal(trail.includes(CAIO), true, 'o do Caio fica');
    const row = db.memory.guardianContacts[0];
    assert.equal(row.studentEmail, pseudonym);
    assert.equal(row.studentId, null);
    assert.deepEqual(row.responsavel, { nome: '', parentesco: '' });
    ['Maria', 'Souza', 'M-001', ANA].forEach(secret => assert.equal(row.observacao.includes(secret), false, secret));
    assert.equal(row.observacao, notices.ANONYMIZED_OBSERVATION);
    assert.equal(row.resumo.faltasNoPeriodo >= 0, true, 'os números ficam');
    // Aluno anonimizado: nem aviso nem contato novo.
    const after = await record({ email: pseudonym, motivo: 'faltas', canal: 'whatsapp' }, 'admin');
    assert.ok([404, 409].includes(after.status), String(after.status));

    const purged = await as('admin', request(app).post('/api/admin/students/purge')).send({ email: BRUNO, confirm: 'APAGAR', reason: 'Pedido da família' });
    assert.equal(purged.status, 200, JSON.stringify(purged.body));
    assert.equal(purged.body.removed.guardianContacts, 1);
    assert.equal(JSON.stringify(db.memory.guardianContacts).includes(BRUNO), false);
    assert.equal(db.memory.guardianContacts.length, 3, 'os dois da Ana (pseudônimo) e o do Caio');
});

test('[UC-RESPONSAVEL-004] mesclar e religar o id; backup de antes mantém os contatos (missing keep); linha antiga lida com padrões', () => {
    const memory = {
        classes: [{ name: CLASS, courseId: COURSE }],
        students: [
            { id: 'alu_000000000000fica', email: ANA, name: 'Ana', status: 'Ativo', classes: [{ name: CLASS, courseId: COURSE }] },
            { id: 'alu_0000000000000sai', email: 'ana.dup@resp.local', name: 'Ana dup', status: 'Ativo', classes: [{ name: CLASS, courseId: COURSE }] },
        ],
        guardianContacts: [
            { id: 'gc_1_aaaaaa', studentEmail: 'ana.dup@resp.local', studentId: 'alu_0000000000000sai', courseId: COURSE, studentClass: CLASS, motivo: 'faltas', canal: 'whatsapp', registradoEm: 1 },
            { id: 'gc_2_bbbbbb', studentEmail: ANA, studentId: null, courseId: COURSE, studentClass: CLASS, motivo: 'faltas', canal: 'telefone', registradoEm: 2 },
        ],
    };
    const fica = studentData.studentDataContext(memory, ANA);
    const sai = studentData.studentDataContext(memory, 'ana.dup@resp.local');
    studentData.mergeStudentData(memory, fica, sai);
    assert.deepEqual(memory.guardianContacts.map(row => [row.studentEmail, row.studentId]), [[ANA, 'alu_000000000000fica'], [ANA, null]]);
    assert.equal(studentData.relinkStudentData(memory, { [ANA]: 'alu_000000000000fica' }), true);
    assert.equal(memory.guardianContacts[1].studentId, 'alu_000000000000fica');

    const entry = db.COLLECTION_TABLES.find(item => item.collection === 'guardianContacts');
    assert.ok(entry, 'a coleção guardianContacts está no registro');
    assert.equal(missingCollectionOutcome(entry), 'keep');
    const old = { id: 'gc_3_cccccc', studentEmail: 'X@Y.local', motivo: 'cobranca' };
    const before = JSON.stringify(old);
    const read = notices.readContact(old);
    assert.equal(read.motivo, 'outro');
    assert.equal(read.canal, 'outro');
    assert.equal(read.studentEmail, 'x@y.local');
    assert.deepEqual(read.resumo, { faltasNoPeriodo: 0, aulasNoPeriodo: 0, frequenciaPct: null, disciplinasComFalta: [] });
    assert.equal(JSON.stringify(old), before, 'leitura sem reescrever');
});

// ---------------------------------------------------------------------------
// B19 ajuste 1: regressões apontadas na conferência
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-004] anonimizar tira a observação inteira: nem telefone, nem e-mail, nem o nome de parente que não está no cadastro', async () => {
    db.memory.students.find(item => item.email === ANA).phone = '(11) 95555-4400';
    const obs = 'A Maria (mãe) atendeu; -Ana disse @Ana_Souza M-001 maria@familia.local (11) 98888-1100; a tia Joana (joana.tia@x.com.br, 11 3333-4444) busca a Ana; ligar também no +55 11 95555-4400 em 30/11/2026';
    const res = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', observacao: obs });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const empty = await record({ email: ANA, motivo: 'reuniao', canal: 'impresso' });
    assert.equal(empty.status, 201, JSON.stringify(empty.body));
    // Outro aluno: a observação dele não muda.
    const caio = await record({ email: CAIO, motivo: 'faltas', canal: 'telefone', observacao: 'A avó Joana atendeu.' });
    assert.equal(caio.status, 201, JSON.stringify(caio.body));
    db.memory.students.find(item => item.email === ANA).status = 'Transferido';
    const anonymized = await as('admin', request(app).post('/api/admin/students/anonymize')).send({ email: ANA, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(anonymized.status, 200, JSON.stringify(anonymized.body));
    const row = db.memory.guardianContacts.find(item => item.id === res.body.contato.id);
    assert.equal(row.observacao, '[observação removida na anonimização]');
    assert.equal(row.motivo, 'faltas');
    assert.equal(row.canal, 'telefone');
    // Só os textos: o id (gc_<ms>_<hex>), o id do aluno e os instantes em ms podem conter
    // '3333' por acaso e faziam o teste falhar de vez em quando sem defeito (J4).
    const textOnly = (key, value) => (typeof value === 'number' || ['id', 'studentId', 'lote', 'corrige'].includes(key) ? undefined : value);
    const stored = JSON.stringify(db.memory.guardianContacts.filter(item => item.id !== caio.body.contato.id), textOnly);
    ['Joana', 'joana', 'tia', 'Maria', 'familia.local', 'Ana', 'Souza', 'M-001', '98888', '3333', '95555'].forEach(secret => {
        assert.equal(stored.includes(secret), false, `${secret} nos contatos da aluna anonimizada`);
    });
    // Observação vazia continua vazia (não ganha o aviso de remoção).
    assert.equal(db.memory.guardianContacts.find(item => item.id === empty.body.contato.id).observacao, '');
    assert.equal(db.memory.guardianContacts.find(item => item.id === caio.body.contato.id).observacao, 'A avó Joana atendeu.');
    // O histórico do administrador mostra o contato com o aviso no lugar do texto.
    const pseudonym = db.memory.students.find(item => item.status === 'Anonimizado').email;
    const history = await as('admin', request(app).get(`/api/admin/guardian-contacts?email=${encodeURIComponent(pseudonym)}`));
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.deepEqual(history.body.contatos.map(item => item.observacao).sort(), ['', '[observação removida na anonimização]']);
});

test('[UC-RESPONSAVEL-003] "avisado" na Chamada só conta contato sobre faltas: boletim ou reunião no mesmo período não marca o aluno', async () => {
    const boletim = await record({ email: ANA, motivo: 'boletim', canal: 'whatsapp', de: '2026-02-01', ate: '2026-03-02' });
    assert.equal(boletim.status, 201, JSON.stringify(boletim.body));
    const reuniao = await record({ email: ANA, motivo: 'reuniao', canal: 'impresso', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(reuniao.status, 201, JSON.stringify(reuniao.body));
    const day = '&de=2026-03-02&ate=2026-03-02&somente=faltosos&maiores=1';
    let res = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}${day}`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.avisos.find(item => item.aluno.email === ANA).ultimoContatoNoPeriodo, null);
    // O aviso de acompanhamento do mesmo período vê o contato do boletim.
    const report = await notice('prof', ANA, '&motivo=boletim&de=2026-03-01&ate=2026-03-02');
    assert.equal(report.body.aviso.ultimoContatoNoPeriodo.id, boletim.body.contato.id);
    const faltas = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(faltas.status, 201);
    res = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}${day}`));
    const ana = res.body.avisos.find(item => item.aluno.email === ANA).ultimoContatoNoPeriodo;
    assert.equal(ana.id, faltas.body.contato.id);
    assert.equal(ana.motivo, 'faltas');
});

test('[UC-RESPONSAVEL-001] assinatura com o artigo do nome da escola; frequência geral só até o fim do período', async () => {
    assert.equal(notices.schoolWithArticle('Instituto Técnico'), 'do Instituto Técnico');
    assert.equal(notices.schoolWithArticle('Colégio Estadual'), 'do Colégio Estadual');
    assert.equal(notices.schoolWithArticle('SENAI Paulista'), 'do SENAI Paulista');
    assert.equal(notices.schoolWithArticle('Escola Modelo'), 'da Escola Modelo');
    assert.equal(notices.schoolWithArticle('Etec Centro'), 'da Etec Centro');
    assert.equal(notices.schoolWithArticle('Ateliê do Saber'), 'da escola Ateliê do Saber');
    db.memory.schools[0].name = 'Instituto Técnico';
    db.memory.schools[0].info = { tradeName: 'Instituto Técnico' };
    const res = await notice('prof', ANA, '&motivo=faltas&de=2026-03-02&ate=2026-03-02');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.aviso.texto, /\nAqui é Prof\. Ana Paula, do Instituto Técnico\.\n/);
    assert.equal(res.body.aviso.texto.includes('da Instituto'), false);

    // Até 02/03 só há o dia 02/03 (1 falta em 2 aulas): 50%. As aulas de 03 a 05/03 não
    // entram na frequência de um acompanhamento "até 02/03/2026".
    const until = await notice('prof', ANA, '&motivo=boletim&de=2026-03-01&ate=2026-03-02');
    assert.equal(until.status, 200);
    assert.equal(until.body.aviso.frequencia.totalAulas, 2);
    assert.equal(until.body.aviso.frequencia.geralPct, 50);
    assert.match(until.body.aviso.texto, /até 02\/03\/2026:\nFrequência geral: 50% \(1 falta em 2 aulas registradas\)\./);
    const all = await notice('prof', ANA, '&motivo=boletim&de=2026-03-01&ate=2026-03-31');
    assert.ok(all.body.aviso.frequencia.totalAulas > 2);
});

// ---------------------------------------------------------------------------
// B19 ajuste 2: correção tira o "avisado", anonimizar com responsável trocado e
// histórico da turma de onde o aluno saiu
// ---------------------------------------------------------------------------

test('[UC-RESPONSAVEL-003] contato corrigido deixa de contar: correção para "outro assunto" tira o "avisado"; a que troca o canal mantém (pela correção)', async () => {
    const day = '&de=2026-03-02&ate=2026-03-02&somente=faltosos&maiores=1';
    const classNotice = async () => {
        const res = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}${day}`));
        assert.equal(res.status, 200, JSON.stringify(res.body));
        return res.body.avisos.find(item => item.aluno.email === ANA).ultimoContatoNoPeriodo;
    };
    const first = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await classNotice()).id, first.body.contato.id);
    // Corrigir só o canal: continua avisado, agora pela correção (telefone).
    const channel = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', corrige: first.body.contato.id, observacao: 'Foi por telefone.' });
    assert.equal(channel.status, 201, JSON.stringify(channel.body));
    let last = await classNotice();
    assert.equal(last.id, channel.body.contato.id);
    assert.equal(last.canal, 'telefone');
    // Corrigir a correção para "outro assunto": ninguém avisou das faltas, o "avisado" sai.
    const other = await record({ email: ANA, motivo: 'outro', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', corrige: channel.body.contato.id, observacao: 'Marquei a aluna errada; não houve aviso de falta.' });
    assert.equal(other.status, 201, JSON.stringify(other.body));
    assert.equal(await classNotice(), null);
    const single = await notice('prof', ANA, '&motivo=faltas&de=2026-03-02&ate=2026-03-02');
    assert.equal(single.body.aviso.ultimoContatoNoPeriodo, null);
    assert.equal(db.memory.guardianContacts.length, 3, 'nenhuma linha apagada');
    assert.deepEqual([...notices.correctedContactIds(db.memory)].sort(), [first.body.contato.id, channel.body.contato.id].sort());
    // A correção é da mesma turma do contato corrigido.
    db.memory.students.find(item => item.email === ANA).classes.push({ name: OTHER, courseId: COURSE });
    const cross = await record({ email: ANA, studentClass: OTHER, motivo: 'outro', canal: 'telefone', corrige: first.body.contato.id }, 'admin');
    assert.equal(cross.status, 400, JSON.stringify(cross.body));
    assert.equal(cross.body.code, 'contact_not_found');
});

test('[UC-RESPONSAVEL-004] anonimizar depois de trocar o responsável: sai o nome guardado no contato e a observação inteira', async () => {
    const ana = db.memory.students.find(item => item.email === ANA);
    ana.guardian = { name: 'Maria Oliveira', parentesco: 'Mãe', phone: '(11) 98888-1100' };
    const res = await record({ email: ANA, motivo: 'faltas', canal: 'telefone', observacao: 'Maria Oliveira atendeu e pediu para escrever para tio.carlos@gmail.com. Dona MARIA confirmou.' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(db.memory.guardianContacts[0].responsavel.nome, 'Maria Oliveira');
    ana.guardian = { name: 'Pedro Lima', parentesco: 'Pai', phone: '(11) 97777-2200' };
    ana.status = 'Transferido';
    const anonymized = await as('admin', request(app).post('/api/admin/students/anonymize')).send({ email: ANA, confirm: 'ANONIMIZAR', reason: 'Pedido da família' });
    assert.equal(anonymized.status, 200, JSON.stringify(anonymized.body));
    const row = db.memory.guardianContacts.find(item => item.id === res.body.contato.id);
    assert.deepEqual(row.responsavel, { nome: '', parentesco: '' });
    assert.equal(row.observacao, notices.ANONYMIZED_OBSERVATION);
    ['Maria', 'MARIA', 'Oliveira', 'tio.carlos', 'gmail'].forEach(secret => {
        assert.equal(JSON.stringify(row).includes(secret), false, secret);
    });
});

test('[UC-RESPONSAVEL-003] aluno que saiu da turma: o histórico dela continua (pela turma e pela ficha) e a correção vale; contato novo não', async () => {
    const first = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    db.memory.students.find(item => item.email === ANA).classes = [{ name: OTHER, courseId: COURSE }];
    const email = encodeURIComponent(ANA);
    const history = await as('admin', request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.deepEqual(history.body.contatos.map(item => item.id), [first.body.contato.id]);
    // Pelo aluno só: a turma de onde saiu, marcada como não matriculado.
    const all = await as('admin', request(app).get(`/api/admin/guardian-contacts?email=${email}`));
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.deepEqual(all.body.turmas, [{ courseId: COURSE, studentClass: CLASS, curso: 'Informática', matriculado: false, contatos: 1 }]);
    assert.equal(all.body.contatos.length, 1);
    // Corrigir o contato da turma antiga vale; contato novo nela, não.
    const fix = await record({ email: ANA, motivo: 'outro', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02', corrige: first.body.contato.id, observacao: 'Era outra aluna.' }, 'admin');
    assert.equal(fix.status, 201, JSON.stringify(fix.body));
    const fresh = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp' }, 'admin');
    assert.equal(fresh.status, 404);
    assert.equal(fresh.body.code, 'student_not_found');
    // Escopo: o professor da turma nova não vê a turma antiga; o da antiga não vê mais a aluna.
    const prof2 = await as('prof2', request(app).get(`/api/admin/guardian-contacts?email=${email}`));
    assert.equal(prof2.status, 200, JSON.stringify(prof2.body));
    assert.deepEqual(prof2.body.turmas, []);
    assert.deepEqual(prof2.body.contatos, []);
    const prof = await as('prof', request(app).get(`/api/admin/guardian-contacts?email=${email}`));
    assert.equal(prof.status, 403);
    // Sem turma e sem aluno: 400; aluno que não existe: 404.
    const none = await as('admin', request(app).get('/api/admin/guardian-contacts'));
    assert.equal(none.status, 400);
    const ghost = await as('admin', request(app).get('/api/admin/guardian-contacts?email=ninguem%40resp.local'));
    assert.equal(ghost.status, 404);
    // Aluno da turma que nunca teve contato nela: continua 404.
    const caio = await as('admin', request(app).get(`/api/admin/guardian-contacts?courseId=${COURSE}&studentClass=${OTHER}&email=${encodeURIComponent(CAIO)}`));
    assert.equal(caio.status, 404);
});

test('[UC-RESPONSAVEL-003] aluno que saiu da turma: a exceção é da matrícula, não do escopo (o professor da turma antiga não enxerga mais o aluno; a coordenação da escola, sim)', async () => {
    const first = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const bruno = await record({ email: BRUNO, motivo: 'faltas', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', autorizadoPeloAluno: true });
    assert.equal(bruno.status, 201, JSON.stringify(bruno.body));
    db.memory.students.find(item => item.email === ANA).classes = [{ name: OTHER, courseId: COURSE }];
    const email = encodeURIComponent(ANA);
    // Professor da turma antiga: a aluna está fora do escopo dele, como na ficha.
    const ficha = await as('prof', request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
    assert.equal(ficha.status, 403, JSON.stringify(ficha.body));
    const fix = await record({ email: ANA, motivo: 'outro', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02', corrige: first.body.contato.id });
    assert.equal(fix.status, 403, JSON.stringify(fix.body));
    const whole = await as('prof', request(app).get(`/api/admin/guardian-contacts?${Q}`));
    assert.equal(whole.status, 200, JSON.stringify(whole.body));
    assert.deepEqual(whole.body.contatos.map(item => item.id), [bruno.body.contato.id], 'sem as linhas da aluna que saiu');
    // Quem ainda enxerga a aluna (administrador; coordenação da escola) vê o histórico da turma antiga.
    for (const who of ['admin', 'coord']) {
        const res = await as(who, request(app).get(`/api/admin/guardian-contacts?${Q}`));
        assert.equal(res.status, 200, `${who}: ${JSON.stringify(res.body)}`);
        assert.deepEqual(res.body.contatos.map(item => item.id).sort(), [first.body.contato.id, bruno.body.contato.id].sort(), who);
        const one = await as(who, request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
        assert.equal(one.status, 200, `${who}: ${JSON.stringify(one.body)}`);
        assert.deepEqual(one.body.contatos.map(item => item.id), [first.body.contato.id], who);
    }
    assert.equal(db.memory.guardianContacts.length, 2, 'as recusas não gravaram nada');
});

test('[UC-RESPONSAVEL-003] aluno que saiu da turma e ficou sem turma, ou foi para turma de outra escola: a secretaria e a coordenação da escola antiga deixam de enxergá-lo, só o administrador vê o histórico da turma antiga', async () => {
    db.memory.schools.push({ id: 'escola_x', name: 'Outra Escola', info: { tradeName: 'Outra Escola' }, branding: {} });
    db.memory.courses.push({ id: 'curso_x', name: 'Mecânica', schoolId: 'escola_x', disciplinas: [], structure: [] });
    db.memory.classes.push({ name: 'X1', courseId: 'curso_x', period: 'Noite' });
    const pass = db.hashPassword('Senha-forte-123');
    db.memory.admins.push(
        { email: 'sec@resp.local', name: 'Secretaria', role: 'secretaria', password: pass, assignedSchoolIds: ['escola_r'] },
        { email: 'secx@resp.local', name: 'Secretaria da outra escola', role: 'secretaria', password: pass, assignedSchoolIds: ['escola_x'] },
    );
    ['sec', 'secx'].forEach(who => { tokens[who] = createAdminSession(db.memory, `${who}@resp.local`); });
    const first = await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const bruno = await record({ email: BRUNO, motivo: 'faltas', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', autorizadoPeloAluno: true });
    assert.equal(bruno.status, 201, JSON.stringify(bruno.body));
    const email = encodeURIComponent(ANA);
    const ana = db.memory.students.find(item => item.email === ANA);
    // Enquanto a aluna está numa turma da escola, a secretaria e a coordenação dela veem.
    ana.classes = [{ name: OTHER, courseId: COURSE }];
    for (const who of ['sec', 'coord']) {
        const res = await as(who, request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
        assert.equal(res.status, 200, `${who}: ${JSON.stringify(res.body)}`);
    }
    for (const [caso, classes] of [['sem turma', []], ['turma de outra escola', [{ name: 'X1', courseId: 'curso_x' }]]]) {
        ana.classes = classes;
        // Administrador: histórico pela turma, pela turma + aluna e pela aluna.
        const whole = await as('admin', request(app).get(`/api/admin/guardian-contacts?${Q}`));
        assert.equal(whole.status, 200, `${caso}: ${JSON.stringify(whole.body)}`);
        assert.deepEqual(whole.body.contatos.map(item => item.id).sort(), [first.body.contato.id, bruno.body.contato.id].sort(), caso);
        const one = await as('admin', request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
        assert.equal(one.status, 200, `${caso}: ${JSON.stringify(one.body)}`);
        assert.deepEqual(one.body.contatos.map(item => item.id), [first.body.contato.id], caso);
        const byEmail = await as('admin', request(app).get(`/api/admin/guardian-contacts?email=${email}`));
        assert.equal(byEmail.status, 200, `${caso}: ${JSON.stringify(byEmail.body)}`);
        assert.deepEqual(byEmail.body.turmas.map(item => [item.studentClass, item.matriculado]), [[CLASS, false]], caso);
        // Secretaria e coordenação da escola antiga: a aluna saiu do escopo delas.
        for (const who of ['sec', 'coord']) {
            const res = await as(who, request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
            assert.equal(res.status, 403, `${caso} ${who}: ${JSON.stringify(res.body)}`);
            const mine = await as(who, request(app).get(`/api/admin/guardian-contacts?email=${email}`));
            assert.equal(mine.status, 403, `${caso} ${who}: ${JSON.stringify(mine.body)}`);
            const list = await as(who, request(app).get(`/api/admin/guardian-contacts?${Q}`));
            assert.equal(list.status, 200, `${caso} ${who}: ${JSON.stringify(list.body)}`);
            assert.deepEqual(list.body.contatos.map(item => item.id), [bruno.body.contato.id], `${caso} ${who}: sem as linhas da aluna`);
        }
        const fix = await record({ email: ANA, motivo: 'outro', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02', corrige: first.body.contato.id }, 'sec');
        assert.equal(fix.status, 403, `${caso}: ${JSON.stringify(fix.body)}`);
    }
    // A secretaria da escola nova enxerga a aluna, mas não a turma antiga (de outra escola).
    const secx = await as('secx', request(app).get(`/api/admin/guardian-contacts?email=${email}`));
    assert.equal(secx.status, 200, JSON.stringify(secx.body));
    assert.deepEqual(secx.body.turmas, []);
    assert.deepEqual(secx.body.contatos, []);
    const secxOld = await as('secx', request(app).get(`/api/admin/guardian-contacts?${Q}&email=${email}`));
    assert.equal(secxOld.status, 403, JSON.stringify(secxOld.body));
    assert.equal(db.memory.guardianContacts.length, 2, 'as recusas não gravaram nada');
    // A correção pelo administrador continua valendo.
    const adminFix = await record({ email: ANA, motivo: 'outro', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02', corrige: first.body.contato.id }, 'admin');
    assert.equal(adminFix.status, 201, JSON.stringify(adminFix.body));
});

// ---------------------------------------------------------------------------
// [UC-RESPONSAVEL-005] comunicado em lote e relatório 'Responsáveis a avisar' (B20 / P5-S9)
// ---------------------------------------------------------------------------

const MARCO = 'from=2026-03-01&to=2026-03-31';

function report(who, query) {
    return as(who, request(app).get(`/api/admin/reports/responsaveis-a-avisar?courseId=${COURSE}&${query}`));
}

function seedGroup() {
    db.memory.classGroups = [{
        id: 'grp_1_abcdef', schemaVersion: 1, courseId: COURSE, studentClass: CLASS, nome: 'Laboratório A', conjunto: 'Laboratório', tipo: 'subturma',
        membros: [{ email: BRUNO, studentId: null, adicionadoEm: 1, adicionadoPor: 'prof@resp.local' }],
        criadoEm: 1, criadoPor: 'prof@resp.local', atualizadoEm: 1, atualizadoPor: 'prof@resp.local', arquivadoEm: null,
    }, {
        id: 'grp_2_abcdef', schemaVersion: 1, courseId: COURSE, studentClass: OTHER, nome: 'Outra turma', conjunto: 'Grupos', tipo: 'equipe',
        membros: [{ email: DAVI, studentId: null, adicionadoEm: 1, adicionadoPor: 'prof2@resp.local' }],
        criadoEm: 1, criadoPor: 'prof2@resp.local', atualizadoEm: 1, atualizadoPor: 'prof2@resp.local', arquivadoEm: null,
    }];
}

test('[UC-RESPONSAVEL-005] o relatório está no catálogo qualquer que seja o primeiro módulo carregado (não depende de quem carregou guardianNotice.js)', () => {
    const { spawnSync } = require('node:child_process');
    const utils = path.join(__dirname, '..', '..', 'backend', 'utils');
    for (const first of ['reports.js', 'reportDefinitions.js', 'studentDataHandlers.js', 'classGroups.js', 'guardianNotice.js', 'gradebook.js', 'studentReport.js']) {
        const script = `require(${JSON.stringify(path.join(utils, first))});
const reports = require(${JSON.stringify(path.join(utils, 'reports.js'))});
const report = reports.findReport('responsaveis-a-avisar');
process.stdout.write(JSON.stringify({ ok: !!report && typeof report.build === 'function', ids: reports.listReports({ role: 'admin', accountRole: 'admin' }).map(item => item.id) }));`;
        const out = spawnSync(process.execPath, ['-e', script], { env: process.env, encoding: 'utf8', timeout: 30000 });
        assert.equal(out.status, 0, `${first}: ${out.stderr}`);
        const result = JSON.parse(out.stdout);
        assert.equal(result.ok, true, first);
        // Entra uma vez só, depois dos da primeira leva.
        assert.equal(result.ids.filter(id => id === 'responsaveis-a-avisar').length, 1, first);
        assert.equal(result.ids.at(-1), 'responsaveis-a-avisar', first);
    }
});

test('[UC-RESPONSAVEL-005] relatório: no catálogo de quem tem reports.view e page.students; colunas, faltas e frequência iguais às do aviso; quem não foi avisado vem primeiro', async () => {
    const reports = require('../../backend/utils/reports.js');
    assert.equal(reports.findReport('responsaveis-a-avisar').permissao, 'page.students');
    for (const who of ['admin', 'prof', 'coord']) {
        const catalog = await as(who, request(app).get('/api/admin/reports'));
        assert.equal(catalog.status, 200, who);
        const entry = catalog.body.relatorios.find(item => item.id === 'responsaveis-a-avisar');
        assert.ok(entry, `${who} vê o relatório`);
        assert.deepEqual(entry.filtros, ['curso', 'turma', 'grupo', 'periodo', 'faltas']);
        assert.deepEqual(entry.obrigatorios, ['curso']);
    }
    // O Professor auxiliar não tem reports.view.
    assert.equal((await report('monitor', `studentClass=${CLASS}&${MARCO}`)).status, 403);

    const res = await report('prof', `studentClass=${CLASS}&${MARCO}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rel = res.body.relatorio;
    assert.deepEqual(rel.colunas.map(column => column.id), ['turma', 'aluno', 'matricula', 'responsavel', 'telefone', 'faltas', 'aulas', 'frequencia', 'avisadoEm', 'canal', 'observacao']);
    assert.deepEqual(rel.colunas.find(column => column.id === 'avisadoEm').tipo, 'dataHora');
    // No celular, o cartão de cada aluno mostra primeiro as faltas, quando foi avisado, o
    // responsável e o telefone (a turma e a matrícula ficam em "Ver tudo").
    assert.deepEqual(rel.colunas.filter(column => column.cartao).sort((a, b) => a.cartao - b.cartao).map(column => column.id), ['faltas', 'avisadoEm', 'responsavel', 'telefone']);
    // Caio não faltou; Davi é de outra turma. Ana e Bruno têm 2 faltas cada: sem aviso
    // nenhum, a ordem é por turma e nome.
    assert.deepEqual(rel.linhas.map(row => row.aluno), ['Ana Souza', 'Bruno Lima']);
    for (const email of [ANA, BRUNO]) {
        const aviso = (await notice('prof', email, '&motivo=faltas&de=2026-03-01&ate=2026-03-31')).body.aviso;
        const row = rel.linhas.find(item => item.aluno === aviso.aluno.nomeExibido);
        assert.equal(row.faltas, aviso.resumo.faltasNoPeriodo, email);
        assert.equal(row.aulas, aviso.resumo.aulasNoPeriodo, email);
        assert.equal(row.frequencia, aviso.resumo.frequenciaPct, email);
    }
    const ana = rel.linhas[0];
    assert.equal(ana.responsavel, 'Maria Souza (Mãe)');
    assert.equal(ana.telefone, '(11) 98888-1100');
    assert.equal(ana.matricula, 'M-001');
    assert.equal(ana.avisadoEm, null);
    assert.equal(ana.observacao, '');
    assert.match(rel.linhas[1].observacao, /Maior de idade/);
    assert.deepEqual(rel.resumo, { alunos: 2, aAvisar: 2, avisados: 0, semContato: 0, maiores: 1 });
    assert.ok(rel.avisos.some(text => /maior de idade/.test(text)));
    assert.ok(rel.filtrosAplicados.some(item => item.id === 'faltas' && item.valor === '1 falta ou mais'));
    // Sem telefone nem e-mail: aparece na observação e no resumo.
    db.memory.students.find(item => item.email === ANA).guardian = { name: 'Maria Souza', parentesco: 'Mãe' };
    const noContact = (await report('prof', `studentClass=${CLASS}&${MARCO}`)).body.relatorio;
    assert.match(noContact.linhas.find(row => row.aluno === 'Ana Souza').observacao, /Sem telefone nem e-mail/);
    assert.equal(noContact.resumo.semContato, 1);

    // Ana avisada das faltas (contato sobre faltas que cruza o período): vai para o fim,
    // com a data e o canal; um contato de reunião não conta.
    seed();
    assert.equal((await record({ email: BRUNO, motivo: 'reuniao', canal: 'telefone', de: '2026-03-02', ate: '2026-03-02', autorizadoPeloAluno: true })).status, 201);
    assert.equal((await record({ email: ANA, motivo: 'faltas', canal: 'whatsapp', de: '2026-03-02', ate: '2026-03-02' })).status, 201);
    const after = (await report('prof', `studentClass=${CLASS}&${MARCO}`)).body.relatorio;
    assert.deepEqual(after.linhas.map(row => row.aluno), ['Bruno Lima', 'Ana Souza']);
    const avisada = after.linhas[1];
    assert.match(avisada.avisadoEm, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    assert.equal(avisada.canal, 'WhatsApp');
    assert.equal(after.linhas[0].avisadoEm, null, 'o contato de reunião não marca o Bruno');
    assert.deepEqual(after.resumo, { alunos: 2, aAvisar: 1, avisados: 1, semContato: 0, maiores: 1 });
});

test('[UC-RESPONSAVEL-005] relatório: mínimo de faltas, grupo, escopo e período; CSV com o cabeçalho da tela; cadastro encerrado fora', async () => {
    // Bruno tem 2 faltas num dia; Ana, 1 em 02/03 e 1 no registro antigo de 04/03.
    const min2 = (await report('prof', `studentClass=${CLASS}&${MARCO}&minFaltas=2`)).body.relatorio;
    assert.deepEqual(min2.linhas.map(row => row.aluno), ['Ana Souza', 'Bruno Lima']);
    const min3 = (await report('prof', `studentClass=${CLASS}&${MARCO}&minFaltas=3`)).body.relatorio;
    assert.deepEqual(min3.linhas, []);
    assert.deepEqual(min3.avisos, ['Nenhum aluno com 3 faltas ou mais no período.']);
    const onlyDay = (await report('prof', `studentClass=${CLASS}&from=2026-03-04&to=2026-03-04`)).body.relatorio;
    assert.deepEqual(onlyDay.linhas.map(row => row.aluno), ['Ana Souza']);
    // Fora da faixa: 400 do inputSchema com o campo.
    const bad = await report('prof', `studentClass=${CLASS}&${MARCO}&minFaltas=0`);
    assert.equal(bad.status, 400);
    assert.equal(bad.body.field, 'minFaltas');
    // Grupo: só os membros; grupo de outra turma 400.
    seedGroup();
    const group = (await report('prof', `studentClass=${CLASS}&groupId=grp_1_abcdef&${MARCO}`)).body.relatorio;
    assert.deepEqual(group.linhas.map(row => row.aluno), ['Bruno Lima']);
    const otherGroup = await report('admin', `studentClass=${CLASS}&groupId=grp_2_abcdef&${MARCO}`);
    assert.equal(otherGroup.status, 400);
    assert.equal(otherGroup.body.code, 'group_other_class');
    // Escopo: o professor da 1B não tira o relatório da 1A; sem turma, só as dele.
    assert.equal((await report('prof2', `studentClass=${CLASS}&${MARCO}`)).status, 403);
    db.memory.attendance.push(day(DAVI, '2026-03-02', 'chamada', [['RED', 'falta']], { studentClass: OTHER }));
    const prof2All = (await report('prof2', MARCO)).body.relatorio;
    assert.deepEqual(prof2All.linhas.map(row => `${row.turma}:${row.aluno}`), [`${OTHER}:Davi Reis`]);
    const adminAll = (await report('admin', MARCO)).body.relatorio;
    assert.deepEqual(adminAll.linhas.map(row => `${row.turma}:${row.aluno}`), [`${CLASS}:Ana Souza`, `${CLASS}:Bruno Lima`, `${OTHER}:Davi Reis`]);
    // Cadastro encerrado fica fora (o anonimizado também: alunosDaTurma 'ativos').
    db.memory.students.find(item => item.email === BRUNO).status = 'Inativo';
    const closed = (await report('prof', `studentClass=${CLASS}&${MARCO}`)).body.relatorio;
    assert.deepEqual(closed.linhas.map(row => row.aluno), ['Ana Souza']);
    // CSV e XLSX: o mesmo cabeçalho; baixar grava report_exported sem e-mail nem telefone.
    const csv = await report('prof', `studentClass=${CLASS}&${MARCO}&format=csv`);
    assert.equal(csv.status, 200);
    const lines = csv.text.replace(/^﻿/, '').trim().split('\r\n');
    assert.equal(lines[0], 'Turma;Aluno;Matrícula;Responsável;Telefone do responsável;Faltas no período;Aulas no período;Frequência geral (%);Avisado das faltas em;Como foi avisado;Observação');
    assert.match(lines[1], /^1A;Ana Souza;M-001;Maria Souza \(Mãe\);/);
    const exported = audits('report_exported').at(-1);
    assert.equal(exported.details.reportId, 'responsaveis-a-avisar');
    assert.equal(exported.details.filtros.minFaltas, 1);
    assert.equal(JSON.stringify(exported.details).includes('98888'), false);
    assert.equal(JSON.stringify(exported.details).includes(ANA), false);
});

test('[UC-RESPONSAVEL-005] comunicado da turma: mínimo de faltas e grupo no aviso da turma; sem eles, igual ao de antes', async () => {
    const base = `/api/admin/guardian-notices/class?${Q}&de=2026-03-01&ate=2026-03-31&maiores=1`;
    const all = await as('prof', request(app).get(base));
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.deepEqual(all.body.avisos.map(item => item.aluno.email), [ANA, BRUNO]);
    const min1 = await as('prof', request(app).get(`${base}&minFaltas=1`));
    assert.deepEqual(min1.body.avisos.map(item => item.aluno.email), [ANA, BRUNO], 'minFaltas=1 é o padrão');
    // Só 02/03: Ana 1 falta, Bruno 2.
    const day2 = `/api/admin/guardian-notices/class?${Q}&de=2026-03-02&ate=2026-03-02&maiores=1`;
    assert.deepEqual((await as('prof', request(app).get(`${day2}&minFaltas=2`))).body.avisos.map(item => item.aluno.email), [BRUNO]);
    // Com somente=todos o mínimo não vale (reunião ou acompanhamento da turma inteira).
    assert.deepEqual((await as('prof', request(app).get(`${day2}&minFaltas=2&somente=todos`))).body.avisos.map(item => item.aluno.email), [ANA, BRUNO, CAIO]);
    seedGroup();
    const group = await as('prof', request(app).get(`${base}&groupId=grp_1_abcdef`));
    assert.equal(group.status, 200);
    assert.deepEqual(group.body.avisos.map(item => item.aluno.email), [BRUNO]);
    assert.deepEqual(group.body.grupo, { id: 'grp_1_abcdef', nome: 'Laboratório A' });
    const other = await as('admin', request(app).get(`${base}&groupId=grp_2_abcdef`));
    assert.equal(other.status, 400);
    assert.equal(other.body.code, 'group_other_class');
    assert.equal((await as('prof', request(app).get(`${base}&groupId=grp_nao_existe`))).status, 404);
    db.memory.classGroups[0].arquivadoEm = Date.now();
    assert.equal((await as('prof', request(app).get(`${base}&groupId=grp_1_abcdef`))).status, 404, 'grupo arquivado');
    assert.equal((await as('prof', request(app).get(`${base}&minFaltas=abc`))).status, 400);
});

test('[UC-RESPONSAVEL-005] "Marcar como entregues": um contato impresso por aluno do comunicado, com o lote; o relatório passa a mostrar avisado', async () => {
    const res = await as('prof', request(app).post('/api/admin/guardian-contacts/batch')).send({
        courseId: COURSE, studentClass: CLASS, emails: [ANA, BRUNO], autorizados: [], motivo: 'faltas', canal: 'impresso', de: '2026-03-01', ate: '2026-03-31',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.registrados, 1);
    assert.deepEqual(res.body.ignorados, [{ email: BRUNO, motivo: 'maior_de_idade' }]);
    const row = db.memory.guardianContacts[0];
    assert.equal(row.canal, 'impresso');
    assert.equal(row.motivo, 'faltas');
    assert.deepEqual(row.periodo, { de: '2026-03-01', ate: '2026-03-31' });
    assert.equal(row.lote, res.body.lote);
    assert.equal(row.resumo.faltasNoPeriodo, 2);
    const rel = (await report('prof', `studentClass=${CLASS}&${MARCO}`)).body.relatorio;
    assert.equal(rel.linhas.find(item => item.aluno === 'Ana Souza').canal, 'Bilhete impresso');
    assert.equal(rel.linhas.find(item => item.aluno === 'Bruno Lima').avisadoEm, null);
    // O aviso da turma marca quem já recebeu o comunicado das faltas.
    const cls = await as('prof', request(app).get(`/api/admin/guardian-notices/class?${Q}&de=2026-03-01&ate=2026-03-31&maiores=1`));
    assert.equal(cls.body.avisos.find(item => item.aluno.email === ANA).ultimoContatoNoPeriodo.canal, 'impresso');
    assert.equal(cls.body.avisos.find(item => item.aluno.email === BRUNO).ultimoContatoNoPeriodo, null);
});
