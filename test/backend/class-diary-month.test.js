// Diário de classe do mês: presença por aula e aulas previstas x dadas (fase 3, B12 /
// P4-S8, FUN-09; D5 do P4).
// [UC-DIARIO-002] GET /api/admin/attendance/diary/month: as marcas P/F/J/A de cada aluno por
//   aula batem com a presença (chamada, marcação individual e acesso no mesmo dia: vale o
//   registro do dia, effectiveDayRecord); aula dada = chamada ou conteúdo do diário (o dia
//   só com a presença do acesso não conta); previstas pelo calendário (grade, dias não
//   letivos e período letivo), com aviso sem período letivo; a turma homônima de outro
//   curso fica de fora; escopo, Coordenação lendo, mês e disciplina inválidos (o ano 0000
//   também); a justificada abonada sai 'A' e a que conta como falta, 'J'.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-diario-mes-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const diary = require('../../backend/utils/classDiary.js');
const db = require('../../backend/database.js');
const { createApp } = require('../../backend/server.js');

const COURSE = 'curso-mes';
const OTHER_COURSE = 'curso-outro';
const ADMIN = 'admin@mes.local';
const PROF = 'prof@mes.local';
const PROF2 = 'prof2@mes.local';
const COORD = 'coord@mes.local';
const tokens = { admin: 'tok-admin-mes', prof: 'tok-prof-mes', prof2: 'tok-prof2-mes', coord: 'tok-coord-mes' };
let app;

const as = (who, req) => req.set('x-admin-session', tokens[who]);
// Terça (2): Redes e Programação; quinta (4): duas de Redes.
const GRADE = {
    2: [{ ordem: 1, disciplinaId: 'RED', inicio: '07:30' }, { ordem: 2, disciplinaId: 'PROG', inicio: '08:20' }],
    4: [{ ordem: 1, disciplinaId: 'RED', inicio: '07:30' }, { ordem: 2, disciplinaId: 'RED', inicio: '08:20' }],
};
const TUE = ['RED', 'PROG'];
const THU = ['RED', 'RED'];
let seq = 0;

function rec(email, date, origin, statuses, discs, extra = {}) {
    seq += 1;
    return {
        id: `att_${seq}`,
        studentEmail: email,
        studentClass: '1DES',
        courseId: COURSE,
        date,
        origin,
        aulas: statuses.map((status, index) => ({ ordem: index + 1, disciplinaId: discs[index], inicio: '', status, hora: '' })),
        justificativa: null,
        markedBy: PROF,
        timestamp: seq,
        ...extra,
    };
}

function sessions() {
    const now = Date.now();
    return Object.fromEntries([[tokens.admin, ADMIN], [tokens.prof, PROF], [tokens.prof2, PROF2], [tokens.coord, COORD]]
        .map(([token, email]) => [token, { email, createdAt: now, lastSeen: now }]));
}

function seed() {
    db.memory.config = { ...(db.memory.config || {}), settings: { timezone: 'America/Sao_Paulo' } };
    db.memory.admins = [
        { email: ADMIN, name: 'Administração', role: 'admin', password: db.hashPassword('x') },
        { email: PROF, name: 'Professora Marta', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1DES' }] },
        { email: PROF2, name: 'Outro professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '2DES' }] },
        { email: COORD, name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: ['escola_m'] },
    ];
    db.memory.adminSessions = sessions();
    db.memory.schools = [{ id: 'escola_m', name: 'Escola Modelo', info: { tradeName: 'Escola Técnica Modelo' }, branding: {} }];
    db.memory.courses = [
        { id: COURSE, name: 'Desenvolvimento', schoolId: 'escola_m', structure: [], disciplinas: [{ id: 'RED', nome: 'Redes', professor: 'Prof. Rui', cargaHoraria: 80 }, { id: 'PROG', nome: 'Programação' }, { id: 'BD', nome: 'Banco de Dados' }] },
        { id: OTHER_COURSE, name: 'Administração', schoolId: 'escola_m', structure: [], disciplinas: [{ id: 'RED', nome: 'Redação' }] },
    ];
    db.memory.classes = [
        { name: '1DES', courseId: COURSE, period: 'Manhã', attendanceConfig: { toleranciaMin: 10, limiarRiscoPct: 75, grade: GRADE } },
        { name: '2DES', courseId: COURSE, period: 'Tarde', attendanceConfig: { toleranciaMin: 10, limiarRiscoPct: 75, grade: GRADE } },
        { name: '1DES', courseId: OTHER_COURSE, period: 'Noite', attendanceConfig: { toleranciaMin: 10, limiarRiscoPct: 75, grade: GRADE } },
    ];
    const inClass = [{ name: '1DES', courseId: COURSE }];
    db.memory.students = [
        { id: 'alu_0000000000000001', name: 'Ana Souza', email: 'ana@mes.local', matricula: '2026001', status: 'Ativo', classes: inClass },
        { id: 'alu_0000000000000002', name: 'Bruno Lima', email: 'bruno@mes.local', status: 'Ativo', classes: [{ name: '1DES', courseId: OTHER_COURSE }] },
        { id: 'alu_0000000000000003', name: 'Carla Dias', email: 'carla@mes.local', status: 'Ativo', classes: inClass },
        // Saiu da turma depois do começo do mês: tem chamada no mês, entra na folha.
        { id: 'alu_0000000000000004', name: 'Diego Melo', email: 'diego@mes.local', status: 'Ativo', classes: [] },
        // Desligada antes do mês, sem registro: fora.
        { id: 'alu_0000000000000005', name: 'Elisa Prado', email: 'elisa@mes.local', status: 'Inativo', statusChangedAt: Date.parse('2026-10-01T12:00:00Z'), classes: inClass },
        // Matrícula que começa depois do mês: fora.
        { id: 'alu_0000000000000006', name: 'Fábio Nunes', email: 'fabio@mes.local', status: 'Ativo', classes: [{ name: '1DES', courseId: COURSE, desde: '2026-12-01' }] },
        // Transferida no meio do mês, sem registro: entra (estava na turma no começo do mês).
        { id: 'alu_0000000000000007', name: 'Gabriela Reis', email: 'gabi@mes.local', status: 'Transferido', statusChangedAt: Date.parse('2026-11-20T12:00:00Z'), classes: inClass },
    ];
    seq = 0;
    db.memory.attendance = [
        // 03/11 (terça): acesso e marcação individual da Ana antes da chamada; a chamada vale.
        rec('ana@mes.local', '2026-11-03', 'login', ['falta', 'falta'], TUE),
        rec('carla@mes.local', '2026-11-03', 'manual', ['falta', 'falta'], TUE),
        rec('ana@mes.local', '2026-11-03', 'chamada', ['presente', 'falta'], TUE),
        rec('carla@mes.local', '2026-11-03', 'chamada', ['presente', 'presente'], TUE),
        rec('diego@mes.local', '2026-11-03', 'chamada', ['presente', 'falta'], TUE),
        // A turma de mesmo nome do outro curso não entra (nem a aula, nem o aluno).
        rec('bruno@mes.local', '2026-11-03', 'chamada', ['falta', 'falta'], TUE, { courseId: OTHER_COURSE }),
        // 05/11 (quinta): a justificada abonada não conta como falta; a não abonada conta.
        rec('ana@mes.local', '2026-11-05', 'chamada', ['justificada', 'justificada'], THU, { justificativa: { tipo: 'atestado', abonado: true } }),
        rec('carla@mes.local', '2026-11-05', 'chamada', ['falta', 'justificada'], THU, { justificativa: { tipo: 'responsavel', abonado: false } }),
        // 10/11 (terça): só o acesso da Ana, sem chamada: não é aula dada.
        rec('ana@mes.local', '2026-11-10', 'login', ['presente', 'presente'], TUE),
        // 12/11 (quinta, dia não letivo): chamada de reposição.
        rec('ana@mes.local', '2026-11-12', 'chamada', ['presente', 'presente'], THU),
        // Fora do mês.
        rec('ana@mes.local', '2026-12-01', 'chamada', ['falta', 'falta'], TUE),
    ];
    db.memory.classDiary = [
        { id: 'dia_1_aaaaaa', schemaVersion: 1, courseId: COURSE, studentClass: '1DES', date: '2026-11-03', versao: 1, aulas: [{ ordem: 2, disciplinaId: 'PROG', conteudo: 'Laços de repetição', atividade: 'Lista 2', observacao: '' }] },
        // 17/11: conteúdo sem chamada: aula dada, presença em branco.
        { id: 'dia_2_bbbbbb', schemaVersion: 1, courseId: COURSE, studentClass: '1DES', date: '2026-11-17', versao: 1, aulas: [{ ordem: 1, disciplinaId: 'RED', conteudo: 'Revisão de sub-redes', atividade: '', observacao: '' }] },
        // Outro curso, mesma turma e data: fora.
        { id: 'dia_3_cccccc', schemaVersion: 1, courseId: OTHER_COURSE, studentClass: '1DES', date: '2026-11-17', versao: 1, aulas: [{ ordem: 2, disciplinaId: 'RED', conteudo: 'Outro curso', atividade: '', observacao: '' }] },
    ];
    db.memory.nonSchoolDays = [{ id: 'nl_1', inicio: '2026-11-12', fim: '2026-11-12', tipo: 'feriado', nome: 'Feriado municipal', escopo: 'instituicao' }];
    db.memory.academicTerms = [];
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

const month = (who, query = `courseId=${COURSE}&studentClass=1DES&month=2026-11`) => as(who, request(app).get(`/api/admin/attendance/diary/month?${query}`));
const byName = (disciplina, nome) => disciplina.alunos.find(aluno => aluno.nome === nome);
const marks = (disciplina, nome) => disciplina.aulas.map(aula => byName(disciplina, nome).marcas[`${aula.date}#${aula.ordem}`]);

test('[UC-DIARIO-002] o mês por disciplina: aulas dadas, previstas, marcas P/F/J e faltas batem com a presença', async () => {
    const res = await month('prof');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers['cache-control'], 'no-store');
    const view = res.body.diario;
    assert.equal(view.mes, '2026-11');
    assert.equal(view.de, '2026-11-01');
    assert.equal(view.ate, '2026-11-30');
    assert.deepEqual(view.curso, { id: COURSE, nome: 'Desenvolvimento' });
    assert.deepEqual(view.turma, { nome: '1DES', periodo: 'Manhã' });
    assert.deepEqual(view.professores, ['Professora Marta']);
    // Banco de Dados não tem aula prevista nem dada: fica de fora.
    assert.deepEqual(view.disciplinas.map(item => item.id), ['RED', 'PROG']);
    const [red, prog] = view.disciplinas;
    assert.equal(red.nome, 'Redes');
    assert.equal(red.professor, 'Prof. Rui');
    assert.equal(red.cargaHoraria, 80);

    // Previstas: terças 3, 10, 17 e 24 (1 de Redes e 1 de Programação) e quintas 5, 19 e
    // 26 (2 de Redes); a quinta 12 é dia não letivo.
    assert.equal(red.previstas, 10);
    assert.equal(prog.previstas, 4);
    // Dadas: chamada (03, 05 e a reposição do dia 12) e conteúdo sem chamada (17); o dia 10
    // só tem o acesso da Ana e não conta.
    assert.deepEqual(red.aulas.map(aula => [aula.date, aula.ordem, aula.chamada, aula.reposicao]), [
        ['2026-11-03', 1, true, false],
        ['2026-11-05', 1, true, false],
        ['2026-11-05', 2, true, false],
        ['2026-11-12', 1, true, true],
        ['2026-11-12', 2, true, true],
        ['2026-11-17', 1, false, false],
    ]);
    assert.equal(red.dadas, 6);
    assert.deepEqual(prog.aulas.map(aula => [aula.date, aula.ordem, aula.inicio]), [['2026-11-03', 2, '08:20']]);
    assert.equal(prog.dadas, 1);
    assert.deepEqual({ previstas: view.totais.previstas, dadas: view.totais.dadas, alunos: view.totais.alunos }, { previstas: 14, dadas: 7, alunos: 4 });

    // Alunos: os da turma no escopo e quem tem chamada no mês (Diego saiu da turma); a
    // desligada antes do mês, a matrícula de dezembro e o aluno do outro curso ficam fora.
    assert.deepEqual(red.alunos.map(aluno => aluno.nome), ['Ana Souza', 'Carla Dias', 'Diego Melo', 'Gabriela Reis']);
    assert.equal(byName(red, 'Ana Souza').matricula, '2026001');
    assert.equal(byName(red, 'Gabriela Reis').situacao, 'Transferido');

    // Marcas: a chamada vale sobre o acesso e a marcação individual do mesmo dia.
    // A justificada abonada sai 'A' (não conta); a não abonada, 'J' (conta como falta).
    assert.deepEqual(marks(red, 'Ana Souza'), ['P', 'A', 'A', 'P', 'P', '']);
    assert.deepEqual(marks(red, 'Carla Dias'), ['P', 'F', 'J', '', '', '']);
    assert.deepEqual(marks(red, 'Diego Melo'), ['P', '', '', '', '', '']);
    assert.deepEqual(marks(prog, 'Ana Souza'), ['F']);
    assert.deepEqual(marks(prog, 'Carla Dias'), ['P']);
    // Justificada abonada não conta como falta nem entra no total (Ana); a não abonada conta (Carla).
    assert.deepEqual(['presencas', 'faltas', 'justificadas', 'abonadas', 'frequencia'].map(key => byName(red, 'Ana Souza')[key]), [3, 0, 2, 2, 100]);
    assert.deepEqual(['presencas', 'faltas', 'justificadas', 'abonadas', 'frequencia'].map(key => byName(red, 'Carla Dias')[key]), [1, 2, 1, 0, 33]);
    assert.equal(byName(red, 'Gabriela Reis').frequencia, null);
    assert.equal(byName(prog, 'Ana Souza').frequencia, 0);

    // Conteúdo de cada aula dada (do diário deste curso; o do outro curso não entra).
    assert.deepEqual(prog.conteudos.map(item => [item.date, item.ordem, item.conteudo, item.atividade]), [['2026-11-03', 2, 'Laços de repetição', 'Lista 2']]);
    assert.deepEqual(red.conteudos.filter(item => item.conteudo).map(item => [item.date, item.conteudo]), [['2026-11-17', 'Revisão de sub-redes']]);

    // Avisos: sem período letivo, o dia só com o acesso, aulas sem conteúdo e sem chamada.
    assert.ok(view.avisos.some(text => /não tem período letivo: as aulas previstas são as da grade da semana/.test(text)), view.avisos.join(' | '));
    assert.ok(view.avisos.some(text => /^Em 1 dia do mês há presença sem a chamada da turma/.test(text)), view.avisos.join(' | '));
    assert.ok(view.avisos.includes('5 aulas dadas estão sem o conteúdo ministrado no diário.'), view.avisos.join(' | '));
    assert.ok(view.avisos.includes('1 aula tem conteúdo no diário e não tem chamada: faça a chamada dela.'), view.avisos.join(' | '));

    // Identidade da escola do curso e fuso, para o documento impresso.
    assert.equal(res.body.fuso, 'America/Sao_Paulo');
    assert.equal(typeof res.body.identidade, 'object');
    assert.ok('displayName' in res.body.identidade);
});

test('[UC-DIARIO-002] uma disciplina só, escopo, Coordenação, mês e disciplina inválidos', async () => {
    const prog = await month('prof', `courseId=${COURSE}&studentClass=1DES&month=2026-11&disciplinaId=prog`);
    assert.equal(prog.status, 200, JSON.stringify(prog.body));
    assert.deepEqual(prog.body.diario.disciplinas.map(item => item.id), ['PROG']);
    // Disciplina do curso sem aula no mês: a folha vem vazia, com as previstas.
    const bd = await month('admin', `courseId=${COURSE}&studentClass=1DES&month=2026-11&disciplinaId=BD`);
    assert.equal(bd.status, 200);
    assert.deepEqual(bd.body.diario.disciplinas.map(item => [item.id, item.previstas, item.dadas]), [['BD', 0, 0]]);

    const unknown = await month('prof', `courseId=${COURSE}&studentClass=1DES&month=2026-11&disciplinaId=XYZ`);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.field, 'disciplinaId');

    const badMonth = await month('prof', `courseId=${COURSE}&studentClass=1DES&month=2026-13`);
    assert.equal(badMonth.status, 400);
    assert.equal(badMonth.body.field, 'month');
    assert.match(badMonth.body.error, /Mês inválido/);
    const noMonth = await month('prof', `courseId=${COURSE}&studentClass=1DES`);
    assert.equal(noMonth.status, 400);
    // Ano 0000 (ou de dois dígitos com zeros) não é mês de aula: 400 como o mês 13.
    for (const invalid of ['0000-01', '0099-12', '1899-12', '2026-00']) {
        const res = await month('prof', `courseId=${COURSE}&studentClass=1DES&month=${invalid}`);
        assert.equal(res.status, 400, invalid);
        assert.equal(res.body.field, 'month', invalid);
    }
    assert.equal((await month('prof', `courseId=${COURSE}&studentClass=1DES&month=1900-01`)).status, 200);

    const other = await month('prof2');
    assert.equal(other.status, 403);
    const missing = await month('admin', `courseId=${COURSE}&studentClass=9ZZZ&month=2026-11`);
    assert.equal(missing.status, 404);

    // A Coordenação (só consulta, escola do curso) lê o mês.
    const coord = await month('coord');
    assert.equal(coord.status, 200, JSON.stringify(coord.body));
    assert.equal(coord.body.diario.totais.dadas, 7);

    // A turma de mesmo nome do outro curso tem o mês dela (só o aluno de lá).
    const outro = await month('admin', `courseId=${OTHER_COURSE}&studentClass=1DES&month=2026-11`);
    assert.equal(outro.status, 200);
    const outros = outro.body.diario.disciplinas;
    assert.deepEqual(outros.flatMap(item => item.alunos.map(aluno => aluno.nome)).filter((v, i, a) => a.indexOf(v) === i), ['Bruno Lima']);
    assert.ok(outros.every(item => item.conteudos.every(entry => entry.conteudo !== 'Laços de repetição')));
});

test('[UC-DIARIO-002] previstas dentro do período letivo, até hoje no mês de hoje e o mês fora do período', () => {
    seed();
    const memory = db.memory;
    const cls = memory.classes[0];
    const course = memory.courses[0];
    memory.academicTerms = [{ id: 'per_1', nome: '2026 · 2º semestre', inicio: '2026-11-10', fim: '2026-12-20', etapas: [] }];
    cls.periodoLetivoId = 'per_1';
    const result = diary.diaryMonthView(memory, { cls, course, month: '2026-11', students: memory.students.slice(0, 1), hoje: '2026-11-18' });
    assert.equal(result.ok, true);
    const [red, prog] = result.view.disciplinas;
    // De 10/11 a 30/11: terças 10, 17 e 24; quintas 19 e 26 (a 12 é dia não letivo).
    assert.equal(red.previstas, 7);
    assert.equal(prog.previstas, 3);
    // Até 18/11: terças 10 e 17.
    assert.equal(red.previstasAteHoje, 2);
    assert.equal(prog.previstasAteHoje, 2);
    assert.equal(result.view.hoje, '2026-11-18');
    assert.ok(result.view.avisos.some(text => /vai de 10\/11\/2026 a 20\/12\/2026: as aulas previstas contam só os dias dentro dele/.test(text)), result.view.avisos.join(' | '));

    // Mês passado: sem "até hoje".
    const past = diary.diaryMonthView(memory, { cls, course, month: '2026-11', students: [], hoje: '2027-01-10' });
    assert.equal(past.view.disciplinas[0].previstasAteHoje, null);
    // Mês fora do período letivo: nada previsto, com aviso.
    const out = diary.diaryMonthView(memory, { cls, course, month: '2026-09', students: [], hoje: '2026-11-18' });
    assert.deepEqual(out.view.disciplinas, []);
    assert.ok(out.view.avisos.some(text => /fora do período letivo 2026 · 2º semestre/.test(text)), out.view.avisos.join(' | '));
    assert.ok(out.view.avisos.includes('Nenhuma aula prevista nem dada neste mês.'));
    // Mês inválido.
    assert.equal(diary.diaryMonthView(memory, { cls, course, month: '2026-00' }).status, 400);
    assert.deepEqual(diary.monthRange('2028-02'), { de: '2028-02-01', ate: '2028-02-29' });
    assert.equal(diary.monthRange('0000-01'), null);
    assert.equal(diary.monthRange('0001-02'), null);
});

test('[UC-DIARIO-002] registro antigo (sem aulas por disciplina) usa a disciplina da grade; disciplina que saiu do curso aparece pelo código', () => {
    seed();
    const memory = db.memory;
    const cls = memory.classes[0];
    const course = { ...memory.courses[0], disciplinas: [{ id: 'PROG', nome: 'Programação' }] };
    memory.attendance = [
        // Chamada antiga, sem aulas[]: vira a 1ª aula sem disciplina, que vem da grade (RED).
        { id: 'att_old', studentEmail: 'ana@mes.local', studentClass: '1DES', courseId: COURSE, date: '2026-11-03', origin: 'chamada', status: 'ausente' },
    ];
    memory.classDiary = [];
    memory.nonSchoolDays = [];
    const result = diary.diaryMonthView(memory, { cls, course, month: '2026-11', students: memory.students.slice(0, 1), hoje: null });
    const ids = result.view.disciplinas.map(item => item.id);
    assert.deepEqual(ids, ['PROG', 'RED']);
    const red = result.view.disciplinas[1];
    assert.equal(red.nome, 'RED');
    assert.equal(red.noCurso, false);
    assert.deepEqual(red.aulas.map(aula => [aula.date, aula.ordem]), [['2026-11-03', 1]]);
    assert.equal(red.alunos[0].marcas['2026-11-03#1'], 'F');
    assert.ok(result.view.avisos.some(text => /A disciplina RED não existe mais no curso/.test(text)));
});
