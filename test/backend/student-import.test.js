// Importar alunos por planilha (fase 3, C20 / P4-S6: FUN-08, UXI-18; D9 e D10 do desenho
// P4). Antes não havia importação: GET/POST /api/admin/students/import davam 404 e uma
// turma de 40 alunos pedia 40 "Novo aluno".
// [UC-IMPORT-001] simular 40 linhas válidas; cabeçalhos por sinônimo (RA, Email, Celular);
//   e-mail repetido no arquivo e no cadastro; matrícula repetida; telefone inválido; data
//   dd/mm/aaaa; linha vazia ignorada; confirmar cria com a troca de senha pedida e a senha
//   temporária só na resposta (nunca no banco nem na auditoria); XLSX igual ao CSV; aluno
//   sem e-mail entra pela matrícula; o modelo para baixar volta pela própria importação.
// [UC-IMPORT-002] sha256 diferente na confirmação dá 409 e não grava nada; mapeamento ou
//   opção diferentes do conferido também (conferencia); cadastro existente só é matriculado
//   (nome e telefone ficam); achado só pela matrícula, o nome da planilha tem de bater com
//   o do cadastro, e a conferência mostra o nome do cadastro; mapeamento escolhido na tela;
//   prova em andamento na turma recusa a confirmação; turma encerrada não recebe matrícula
//   (linha com erro, 409 class_closed); falha da gravação desfaz tudo.
// [UC-IMPORT-003] professor importa só para a turma dele (403 em outra); secretaria em
//   qualquer turma da escola dela; coordenação 403 read_only_account; aluno de fora das
//   turmas do professor é ignorado, não matriculado.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-student-import-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const { buildXlsx, parseTabularFile } = require('../../backend/utils/tabularFile.js');
const importRules = require('../../backend/utils/studentImport.js');
const { createApp } = require('../../backend/server.js');

let app;
const TOKENS = { admin: 'tok-admin-import', professor: 'tok-prof-import', secretaria: 'tok-sec-import', coordenacao: 'tok-coord-import', monitor: 'tok-mon-import' };
const COURSE = 'TEC';
const OTHER = 'ADM';
const as = (who, req) => req.set('x-admin-session', TOKENS[who]);
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const audits = action => (db.memory.auditLogs || []).filter(entry => entry.action === action);
const findStudent = email => db.memory.students.find(student => student.email === email);

function seed() {
    const now = Date.now();
    db.memory.admins = [
        { email: 'admin@import.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        { email: 'prof@import.local', name: 'Professora', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
        { email: 'sec@import.local', name: 'Secretaria', role: 'secretaria', password: db.hashPassword('x'), assignedSchoolIds: ['escola_a'] },
        { email: 'coord@import.local', name: 'Coordenação', role: 'coordenacao', password: db.hashPassword('x'), assignedSchoolIds: ['escola_a'] },
        { email: 'mon@import.local', name: 'Auxiliar', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1A' }] },
    ];
    db.memory.adminSessions = Object.fromEntries(Object.entries(TOKENS).map(([who, token]) => [token, {
        email: { admin: 'admin@import.local', professor: 'prof@import.local', secretaria: 'sec@import.local', coordenacao: 'coord@import.local', monitor: 'mon@import.local' }[who],
        createdAt: now, lastSeen: now,
    }]));
    db.memory.schools = [{ id: 'escola_a', name: 'Escola A' }, { id: 'escola_b', name: 'Escola B' }];
    db.memory.courses = [
        { id: COURSE, name: 'Técnico em Informática', schoolId: 'escola_a', structure: [] },
        { id: OTHER, name: 'Administração', schoolId: 'escola_b', structure: [] },
    ];
    db.memory.classes = [
        { name: '1A', courseId: COURSE, period: 'Manhã' },
        { name: '1B', courseId: COURSE, period: 'Tarde' },
        { name: '2A', courseId: OTHER, period: 'Noite' },
    ];
    db.memory.students = [
        { id: 'alu_00000000000000a1', name: 'Bruna Antiga', email: 'bruna@import.local', matricula: 'M-500', phone: '(81) 3333-4444', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' },
        { id: 'alu_00000000000000a2', name: 'Caio de Outro Curso', email: 'caio@import.local', matricula: 'M-600', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '2A', courseId: OTHER, period: 'Noite' }], studentClass: '2A' },
        { id: 'alu_00000000000000a3', name: 'Dora Já na Turma', email: 'dora@import.local', matricula: 'M-700', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1A', courseId: COURSE, period: 'Manhã' }], studentClass: '1A' },
    ];
    db.memory.examApplications = [];
    db.memory.auditLogs = [];
}

test.before(async () => {
    await db.init();
    app = createApp();
});
test.beforeEach(() => seed());
test.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

function csv(rows) {
    const cell = value => (/[;"\r\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
    return Buffer.from('﻿' + rows.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n', 'utf8');
}

function postImport(who, buffer, fields = {}, fileName = 'alunos.csv') {
    let req = as(who, request(app).post('/api/admin/students/import'));
    Object.entries(fields).forEach(([key, value]) => { req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value)); });
    return buffer ? req.attach('arquivo', buffer, fileName) : req;
}

const simulate = (who, buffer, fields = {}, fileName) => postImport(who, buffer, { modo: 'simular', courseId: COURSE, studentClass: '1A', ...fields }, fileName);
// Como a tela: simula com as mesmas escolhas e confirma com o sha256 e a conferencia que a
// simulação devolveu.
async function confirm(who, buffer, fields = {}, fileName) {
    const choices = { courseId: COURSE, studentClass: '1A', ...fields };
    const sim = await postImport(who, buffer, { ...choices, modo: 'simular' }, fileName);
    const conferencia = sim.body && sim.body.conferencia;
    return postImport(who, buffer, { ...choices, modo: 'confirmar', sha256: sha(buffer), ...(conferencia ? { conferencia } : {}) }, fileName);
}

function fortyRows() {
    const rows = [['Nome completo', 'Nome social', 'Email', 'RA', 'Celular', 'Telefone do responsável', 'Nascimento']];
    for (let i = 1; i <= 40; i += 1) {
        const n = String(i).padStart(2, '0');
        rows.push([`Aluno Importado ${n}`, i === 3 ? 'Alê' : '', `aluno${n}@import.local`, `2026${n}`, `(81) 9 9999-00${n}`, '', `0${(i % 9) + 1}/0${(i % 9) + 1}/2010`]);
    }
    return rows;
}

test('[UC-IMPORT-001] simular 40 linhas válidas pelos sinônimos do cabeçalho não grava nada; confirmar cria os 40 com a troca de senha pedida', async () => {
    const buffer = csv(fortyRows());
    const studentsBefore = db.memory.students.length;
    const sim = await simulate('admin', buffer);
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    assert.equal(sim.body.sha256, sha(buffer));
    assert.deepEqual(sim.body.mapeamento, { 0: 'name', 1: 'nomeSocial', 2: 'email', 3: 'matricula', 4: 'phone', 5: 'guardianPhone', 6: 'birthDate' });
    assert.deepEqual(sim.body.resumo, { total: 40, criar: 40, matricular: 0, ignorar: 0, erro: 0 });
    assert.deepEqual(sim.body.problemasMapeamento, []);
    assert.equal(sim.body.linhas[0].n, 2, 'a numeração é a da planilha (o cabeçalho é a linha 1)');
    assert.equal(sim.body.linhas[0].turma, '1A');
    assert.equal(db.memory.students.length, studentsBefore, 'simular não grava');
    assert.equal(audits('student_imported').length, 0);

    const done = await confirm('admin', buffer);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.criados.length, 40);
    assert.equal(done.body.matriculados, 0);
    assert.equal(db.memory.students.length, studentsBefore + 40);
    const third = findStudent('aluno03@import.local');
    assert.equal(third.name, 'Aluno Importado 03');
    assert.equal(third.nomeSocial, 'Alê');
    assert.equal(third.matricula, '202603');
    assert.equal(third.birthDate, '2010-04-04', 'dd/mm/aaaa vira AAAA-MM-DD');
    assert.equal(third.status, 'Ativo');
    assert.equal(third.mustChangePassword, true);
    assert.equal(third.passwordChangeReason, 'created');
    assert.match(third.id, /^alu_[0-9a-f]{16}$/);
    // A matrícula nova ganha a data de hoje (histórico de matrícula, B10; junção J3).
    assert.deepEqual(third.classes, [{ name: '1A', courseId: COURSE, period: 'Manhã', desde: require('../../backend/utils/settings.js').today() }]);
    assert.equal(third.createdVia, 'importacao');
    assert.equal(third.importSha256, sha(buffer));
    const slip = done.body.criados.find(item => item.login === 'aluno03@import.local');
    assert.match(slip.senhaTemporaria, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
    assert.equal(slip.turma, '1A');
    assert.ok(await db.verifyPasswordAsync(third.password, slip.senhaTemporaria), 'a senha da resposta é a do cadastro');
    // A senha nunca fica em texto: nem no banco (só o hash) nem na auditoria.
    const passwords = done.body.criados.map(item => item.senhaTemporaria);
    const memoryText = JSON.stringify(db.memory.students) + JSON.stringify(db.memory.auditLogs);
    assert.equal(passwords.filter(plain => memoryText.includes(plain)).length, 0);
    const imported = audits('student_imported');
    assert.equal(imported.length, 1);
    assert.equal(imported[0].courseId, COURSE);
    assert.equal(imported[0].studentClass, '1A');
    assert.equal(imported[0].details.criados, 40);
    assert.equal(imported[0].details.sha256, sha(buffer));
    assert.ok(!JSON.stringify(imported[0]).includes('Aluno Importado'), 'a entrada da importação não tem nomes');
    assert.equal(audits('create').filter(entry => entry.studentEmail.endsWith('@import.local') && entry.newValue === 'Aluno criado pela importação de planilha').length, 40, 'cada aluno ganha a linha na ficha');
    // Importar de novo o mesmo arquivo: todos já estão na turma.
    const again = await simulate('admin', buffer);
    assert.deepEqual(again.body.resumo, { total: 40, criar: 0, matricular: 0, ignorar: 40, erro: 0 });
});

test('[UC-IMPORT-001] cada linha com o motivo: repetidos no arquivo e no cadastro, telefone e data inválidos, linha vazia e a de exemplo', async () => {
    const rows = [
        ['Nome', 'E-mail', 'Matrícula', 'Telefone', 'Data de nascimento'],
        ['Ana Nova', 'ANA@import.local', 'N-1', '81999990000', '5/3/2010'], // 2: criar (e-mail em minúsculas)
        ['Ana Repetida', 'ana@import.local', 'N-2', '', ''], // 3: e-mail repetido no arquivo
        ['Beto', 'beto@import.local', 'n -1', '', ''], // 4: matrícula repetida no arquivo (sem espaço e caixa)
        ['Bruna Nova Versão', 'bruna@import.local', '', '(11) 1', ''], // 5: já cadastrada (o telefone ruim não importa)
        ['', '', '', '', ''], // 6: vazia, não conta
        ['Carla', 'carla@import.local', 'N-3', '123', ''], // 7: telefone inválido
        ['Davi', 'davi@import.local', 'N-4', '', '31/02/2010'], // 8: data que não existe
        ['Eva', 'eva@', 'N-5', '', ''], // 9: e-mail inválido
        ['', 'fabio@import.local', 'N-6', '', ''], // 10: sem nome
        ['Gil', 'gil@import.local', 'M-600', '', ''], // 11: matrícula de outro aluno cadastrado (Caio)
        ['Hugo', '', 'N-7', '', ''], // 12: sem e-mail e sem a opção
        ['Dora Já na Turma', '', 'M-700', '', ''], // 13: achada pela matrícula (nome inteiro), já na turma
        ['Maria Exemplo da Silva', importRules.TEMPLATE_EXAMPLE_EMAIL, '2026001', '', '15/03/2010'], // 14: exemplo do modelo
    ];
    const sim = await simulate('admin', csv(rows));
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    const byLine = Object.fromEntries(sim.body.linhas.map(row => [row.n, row]));
    assert.equal(byLine[6], undefined, 'linha vazia não entra');
    assert.equal(byLine[2].acao, 'criar');
    assert.equal(byLine[2].dados.email, 'ana@import.local');
    assert.equal(byLine[3].acao, 'erro');
    assert.match(byLine[3].mensagens[0], /E-mail repetido na planilha \(também na linha 2\)/);
    assert.equal(byLine[4].acao, 'erro');
    assert.match(byLine[4].mensagens[0], /Matrícula repetida na planilha \(também na linha 2\)/);
    assert.equal(byLine[5].acao, 'matricular');
    assert.match(byLine[5].mensagens[0], /Já cadastrado como Bruna Antiga: só matricular/);
    assert.equal(byLine[7].acao, 'erro');
    assert.match(byLine[7].mensagens.join(' '), /Telefone inválido/);
    assert.equal(byLine[8].acao, 'erro');
    assert.match(byLine[8].mensagens.join(' '), /Data de nascimento inválida/);
    assert.equal(byLine[9].acao, 'erro');
    assert.match(byLine[9].mensagens[0], /E-mail inválido/);
    assert.equal(byLine[10].acao, 'erro');
    assert.match(byLine[10].mensagens.join(' '), /Falta o nome/);
    assert.equal(byLine[11].acao, 'erro');
    assert.match(byLine[11].mensagens.join(' '), /matrícula/);
    assert.equal(byLine[12].acao, 'erro');
    assert.match(byLine[12].mensagens[0], /Falta o e-mail/);
    assert.equal(byLine[13].acao, 'ignorar');
    assert.match(byLine[13].mensagens[0], /já matriculado nesta turma/);
    assert.equal(byLine[14].acao, 'ignorar');
    assert.match(byLine[14].mensagens[0], /Linha de exemplo/);
    assert.deepEqual(sim.body.resumo, { total: 12, criar: 1, matricular: 1, ignorar: 2, erro: 8 });

    const done = await confirm('admin', csv(rows));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.criados.length, 1);
    assert.equal(done.body.matriculados, 1);
    assert.equal(done.body.erros, 8);
    assert.equal(findStudent('ana@import.local').birthDate, '2010-03-05');
    // Cadastro que já existe só ganha a turma (D10): nome e telefone ficam.
    const bruna = findStudent('bruna@import.local');
    assert.equal(bruna.name, 'Bruna Antiga');
    assert.equal(bruna.phone, '(81) 3333-4444');
    assert.deepEqual(bruna.classes.map(entry => entry.name), ['1B', '1A']);
    assert.equal(bruna.studentClass, '1B', 'a turma principal continua a de antes');
    assert.ok(audits('bulk_enroll').some(entry => entry.studentEmail === 'bruna@import.local'));
    assert.equal(findStudent('eva@'), undefined);
});

test('[UC-IMPORT-001] XLSX do LibreOffice e CSV do Excel dão a mesma conferência; o modelo baixado volta pela importação', async () => {
    const dir = path.join(__dirname, 'fixtures', 'planilhas');
    const fromXlsx = await simulate('admin', fs.readFileSync(path.join(dir, 'alunos-libreoffice.xlsx')), { semEmailPermitido: 'sim' }, 'alunos.xlsx');
    const fromCsv = await simulate('admin', fs.readFileSync(path.join(dir, 'alunos-excel-ansi.csv')), { semEmailPermitido: 'sim' }, 'alunos.csv');
    assert.equal(fromXlsx.status, 200, JSON.stringify(fromXlsx.body));
    assert.equal(fromCsv.status, 200, JSON.stringify(fromCsv.body));
    const strip = body => body.linhas.map(row => ({ dados: row.dados, acao: row.acao, mensagens: row.mensagens }));
    assert.deepEqual(strip(fromXlsx.body), strip(fromCsv.body));
    assert.equal(fromXlsx.body.formato, 'xlsx');
    assert.deepEqual(fromXlsx.body.resumo, { total: 3, criar: 3, matricular: 0, ignorar: 0, erro: 0 });
    assert.equal(fromXlsx.body.linhas[0].dados.matricula, '00123', 'a matrícula com zero na frente fica como texto');

    for (const format of ['csv', 'xlsx']) {
        const template = await as('professor', request(app).get(`/api/admin/students/import/template?format=${format}&studentClass=1A`)).buffer(true).parse((res, cb) => {
            const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
        assert.equal(template.status, 200);
        assert.match(template.headers['content-disposition'], new RegExp(`modelo-importacao-alunos\\.${format}`));
        const table = parseTabularFile(template.body, { nomeArquivo: `modelo.${format}` });
        assert.deepEqual(table.cabecalho, ['Nome', 'Nome social', 'E-mail', 'Matrícula', 'Telefone', 'Telefone do responsável', 'Data de nascimento', 'Turma']);
        assert.deepEqual(table.linhas[0].valores, ['Maria Exemplo da Silva', '', importRules.TEMPLATE_EXAMPLE_EMAIL, '2026001', '(11) 98765-4321', '(11) 91234-5678', '15/03/2010', '1A']);
        const sim = await simulate('professor', template.body, {}, `modelo.${format}`);
        assert.equal(sim.status, 200, JSON.stringify(sim.body));
        assert.deepEqual(sim.body.problemasMapeamento, []);
        assert.equal(sim.body.linhas[0].acao, 'ignorar', 'a linha de exemplo nunca é importada');
    }
    assert.equal((await as('monitor', request(app).get('/api/admin/students/import/template'))).status, 403);
});

test('[UC-IMPORT-001] aluno sem e-mail: só com a opção ligada e com matrícula; entra pela matrícula', async () => {
    const rows = [['Nome', 'Matrícula', 'Turma'], ['Iara Sem Email', '2026900', ''], ['Joel Sem Nada', '', '1B']];
    const off = await simulate('admin', csv(rows));
    assert.equal(off.body.linhas[0].acao, 'erro');
    const sim = await simulate('admin', csv(rows), { semEmailPermitido: 'sim' });
    assert.equal(sim.body.linhas[0].acao, 'criar');
    assert.equal(sim.body.linhas[1].acao, 'erro');
    assert.match(sim.body.linhas[1].mensagens[0], /Falta o e-mail|precisa da matrícula/);
    const done = await confirm('admin', csv(rows), { semEmailPermitido: 'sim' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const iara = db.memory.students.find(student => student.name === 'Iara Sem Email');
    assert.equal(iara.semEmail, true);
    assert.equal(iara.email, `aluno-${iara.id}@sem-email.invalid`);
    assert.equal(done.body.criados[0].login, '2026900', 'o login mostrado é a matrícula');
    assert.equal(done.body.criados[0].semEmail, true);
    const login = await request(app).post('/api/student/login').send({ email: '2026900', password: done.body.criados[0].senhaTemporaria });
    assert.equal(login.status, 200, JSON.stringify(login.body));
});

test('[UC-IMPORT-002] já cadastrados: sem "Matricular quem já está cadastrado" ficam de fora; aluno sem e-mail é achado pela matrícula; matrícula de outro aluno é erro', async () => {
    db.memory.students.push({ id: 'alu_00000000000000a4', name: 'Enzo Sem Email', email: 'aluno-alu_00000000000000a4@sem-email.invalid', semEmail: true, matricula: 'M-800', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' });
    const rows = [
        ['Nome', 'E-mail', 'Matrícula'],
        ['Bruna Nova Grafia', 'bruna@import.local', ''],
        ['Enzo Email', 'enzo.novo@import.local', 'M-800'],
        ['Fabi', 'fabi@import.local', 'M-500'],
    ];
    const off = await simulate('admin', csv(rows), { matricularExistentes: 'nao' });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.deepEqual(off.body.linhas.map(row => row.acao), ['ignorar', 'ignorar', 'erro']);
    assert.equal(off.body.matricularExistentes, false);
    const before = JSON.stringify(db.memory.students);
    const nothing = await confirm('admin', csv(rows), { matricularExistentes: 'nao' });
    assert.equal(nothing.status, 400);
    assert.equal(nothing.body.code, 'nothing_to_import');
    assert.equal(JSON.stringify(db.memory.students), before, 'nada muda');

    const on = await simulate('admin', csv(rows));
    assert.deepEqual(on.body.linhas.map(row => row.acao), ['matricular', 'matricular', 'erro']);
    assert.match(on.body.linhas[2].mensagens.join(' '), /matrícula é de outro aluno/i);
    const done = await confirm('admin', csv(rows));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.matriculados, 2);
    const enzo = findStudent('aluno-alu_00000000000000a4@sem-email.invalid');
    assert.ok(enzo, 'o aluno sem e-mail continua sem e-mail: a importação não muda o cadastro');
    assert.equal(enzo.name, 'Enzo Sem Email');
    assert.deepEqual(enzo.classes.map(cls => cls.name).sort(), ['1A', '1B']);
    assert.equal(findStudent('bruna@import.local').name, 'Bruna Antiga');
    assert.deepEqual([...new Set(audits('bulk_enroll').map(entry => entry.studentEmail))].sort(), ['aluno-alu_00000000000000a4@sem-email.invalid', 'bruna@import.local']);
    assert.equal(audits('student_imported').length, 1);
});

test('[UC-IMPORT-002] arquivo diferente do conferido dá 409 e não grava; sem a conferência, 400', async () => {
    const buffer = csv([['Nome', 'E-mail'], ['Lia', 'lia@import.local']]);
    const sim = await simulate('admin', buffer);
    assert.equal(sim.status, 200);
    const changed = csv([['Nome', 'E-mail'], ['Lia', 'lia@import.local'], ['Outro', 'outro@import.local']]);
    const res = await postImport('admin', changed, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'import_changed');
    assert.equal(findStudent('lia@import.local'), undefined);
    assert.equal(audits('student_imported').length, 0);
    const noSha = await postImport('admin', buffer, { modo: 'confirmar', courseId: COURSE, studentClass: '1A' });
    assert.equal(noSha.status, 400);
    const noConference = await postImport('admin', buffer, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256 });
    assert.equal(noConference.status, 400);
    assert.equal(noConference.body.field, 'conferencia');
    assert.equal(findStudent('lia@import.local'), undefined);
    assert.equal((await postImport('admin', null, { modo: 'simular', courseId: COURSE, studentClass: '1A' })).body.code, 'file_missing');
    const pdf = await simulate('admin', Buffer.from('%PDF-1.4 nada'), {}, 'alunos.pdf');
    assert.equal(pdf.status, 400);
    assert.equal(pdf.body.code, 'unsupported_format');
    const exe = await simulate('admin', Buffer.from('MZ'), {}, 'alunos.exe');
    assert.equal(exe.status, 400);
    const big = await simulate('admin', Buffer.alloc(2 * 1024 * 1024 + 10, 0x41), {}, 'alunos.csv');
    assert.equal(big.status, 413);
    const many = csv([['Nome', 'E-mail'], ...Array.from({ length: 501 }, (_, i) => [`A${i}`, `a${i}@x.local`])]);
    const tooMany = await simulate('admin', many);
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.body.code, 'too_many_rows');
});

test('[UC-IMPORT-002] mapeamento escolhido na tela; sem a coluna do nome não importa', async () => {
    const rows = [['Coluna A', 'Coluna B', 'Coluna C'], ['mel@import.local', 'Mel Escolhida', '2026777']];
    const sim = await simulate('admin', csv(rows));
    assert.deepEqual(sim.body.mapeamento, { 0: '', 1: '', 2: '' });
    assert.equal(sim.body.problemasMapeamento.length, 2);
    assert.deepEqual(sim.body.linhas, []);
    assert.equal((await confirm('admin', csv(rows))).status, 400);
    const twice = await simulate('admin', csv(rows), { mapeamento: { 0: 'name', 1: 'name' } });
    assert.equal(twice.status, 400);
    assert.match(twice.body.error, /duas colunas/);
    const outside = await simulate('admin', csv(rows), { mapeamento: { 7: 'name' } });
    assert.equal(outside.status, 400);
    const mapping = { 0: 'email', 1: 'name', 2: 'matricula' };
    const ok = await simulate('admin', csv(rows), { mapeamento: mapping });
    assert.equal(ok.body.linhas[0].acao, 'criar');
    assert.equal(ok.body.linhas[0].dados.nome, 'Mel Escolhida');
    const done = await confirm('admin', csv(rows), { mapeamento: mapping });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(findStudent('mel@import.local').matricula, '2026777');
});

test('[UC-IMPORT-002] prova em andamento na turma: a simulação avisa e a confirmação recusa', async () => {
    db.memory.examApplications = [{ id: 'app_1', courseId: COURSE, studentClass: '1A', status: 'running', startedAt: Date.now(), durationMinutes: 60, timerEnabled: true }];
    const buffer = csv([['Nome', 'E-mail'], ['Nina', 'nina@import.local']]);
    const sim = await simulate('admin', buffer);
    assert.deepEqual(sim.body.provaEmAndamento, ['1A']);
    const res = await confirm('admin', buffer);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'exam_in_progress');
    assert.match(res.body.error, /prova em andamento na turma 1A/);
    assert.equal(findStudent('nina@import.local'), undefined);
    // Outra turma do curso não é afetada.
    assert.equal((await confirm('admin', buffer, { studentClass: '1B' })).status, 200);
});

test('[UC-IMPORT-002] falha da gravação: alunos e matrículas voltam como estavam e a resposta é 503', async () => {
    const buffer = csv([['Nome', 'E-mail'], ['Olga', 'olga@import.local'], ['Bruna', 'bruna@import.local']]);
    const before = JSON.stringify(db.memory.students);
    const auditBefore = db.memory.auditLogs.length;
    const originalSave = db.save;
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('students')) {
            const error = new Error('Não foi possível gravar os dados agora.');
            error.code = 'ICLASS_DB_WRITE';
            return Promise.reject(error);
        }
        return originalSave.call(this, options);
    };
    let res;
    try {
        res = await confirm('admin', buffer);
    } finally {
        db.save = originalSave;
    }
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.retryable, true);
    assert.equal(res.body.criados, undefined, 'nenhuma senha sai na resposta');
    assert.equal(JSON.stringify(db.memory.students), before);
    assert.equal(db.memory.auditLogs.length, auditBefore);
});

test('[UC-IMPORT-003] professor só na turma dele; secretaria na escola dela; coordenação e professor auxiliar não importam', async () => {
    const buffer = csv([['Nome', 'E-mail', 'Turma'], ['Paulo', 'paulo@import.local', ''], ['Quel', 'quel@import.local', '1B'], ['Caio', 'caio@import.local', '']]);
    const own = await simulate('professor', buffer);
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const rows = own.body.linhas;
    assert.equal(rows[0].acao, 'criar');
    assert.equal(rows[1].acao, 'erro', 'a coluna Turma não leva a turma de outro professor');
    assert.match(rows[1].mensagens[0], /não está atribuída/);
    assert.equal(rows[2].acao, 'ignorar', 'aluno de fora das turmas do professor não é matriculado por ele');
    assert.match(rows[2].mensagens[0], /fora das suas turmas/);
    assert.equal(rows[2].cadastro, undefined, 'o nome do cadastro de fora do escopo não aparece');
    assert.doesNotMatch(JSON.stringify(own.body), /Caio de Outro Curso/);
    const other = await simulate('professor', buffer, { studentClass: '1B' });
    assert.equal(other.status, 403);
    const otherCourse = await simulate('professor', buffer, { courseId: OTHER, studentClass: '2A' });
    assert.equal(otherCourse.status, 403);
    const done = await confirm('professor', buffer);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.criados.length, 1);
    assert.deepEqual(findStudent('caio@import.local').classes.map(entry => entry.name), ['2A']);

    const sec = await simulate('secretaria', csv([['Nome', 'E-mail'], ['Rui', 'rui@import.local']]), { studentClass: '1B' });
    assert.equal(sec.status, 200, JSON.stringify(sec.body));
    assert.equal(sec.body.linhas[0].acao, 'criar');
    assert.equal((await simulate('secretaria', buffer, { courseId: OTHER, studentClass: '2A' })).status, 403, 'escola de fora');
    const coord = await simulate('coordenacao', buffer);
    assert.equal(coord.status, 403);
    assert.equal(coord.body.code, 'read_only_account');
    assert.equal((await simulate('monitor', buffer)).status, 403);
    assert.equal((await as('monitor', request(app).get('/api/admin/students/import/template?format=csv'))).status, 403, 'o professor auxiliar não baixa o modelo');
    assert.equal((await as('professor', request(app).get('/api/admin/students/import/template?format=xlsx'))).status, 200);
    assert.equal((await simulate('admin', buffer, { studentClass: 'ZZ' })).status, 404);
    assert.equal((await simulate('admin', buffer, { courseId: 'NAO' })).status, 404);
});

test('[UC-IMPORT-002] achado só pela matrícula: nome diferente é erro (não matricula outra pessoa); nome parecido matricula e a conferência mostra o nome do cadastro', async () => {
    const rows = [
        ['Nome', 'E-mail', 'Matrícula'],
        ['Pessoa Diferente', '', 'm-500'],
        ['', '', 'M-700'],
        ['bruna antiga', '', 'M-500'],
    ];
    const sim = await simulate('admin', csv(rows), { semEmailPermitido: 'sim' });
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    const [wrong, noName, right] = sim.body.linhas;
    assert.equal(wrong.acao, 'erro', 'matrícula digitada errado não matricula a Bruna');
    assert.match(wrong.mensagens.join(' '), /M?-?500 é de Bruna Antiga no cadastro, e a planilha diz Pessoa Diferente/i);
    assert.equal(noName.acao, 'erro', 'sem nome não há como confirmar que é o mesmo aluno');
    assert.match(noName.mensagens.join(' '), /sem nome/);
    assert.equal(right.acao, 'erro', 'a mesma matrícula em duas linhas: a segunda é erro');
    assert.match(right.mensagens.join(' '), /repetida na planilha/);

    const once = await simulate('admin', csv([rows[0], rows[1]]), { semEmailPermitido: 'sim' });
    assert.equal(once.body.resumo.erro, 1);
    const blocked = await confirm('admin', csv([rows[0], rows[1]]), { semEmailPermitido: 'sim' });
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.code, 'nothing_to_import');
    assert.deepEqual(findStudent('bruna@import.local').classes.map(entry => entry.name), ['1B'], 'a Bruna não entrou na 1A');

    const good = await simulate('admin', csv([rows[0], ['Bruna da Silva Antiga', '', 'm-500']]), { semEmailPermitido: 'sim' });
    assert.equal(good.body.linhas[0].acao, 'matricular');
    assert.deepEqual(good.body.linhas[0].cadastro, { nome: 'Bruna Antiga' });
    assert.match(good.body.linhas[0].mensagens[0], /Já cadastrado como Bruna Antiga: só matricular/);
    // Pelo e-mail o nome não trava (o e-mail é do aluno), mas a conferência avisa.
    const byEmail = await simulate('admin', csv([['Nome', 'E-mail'], ['Bruna Nova Grafia', 'bruna@import.local']]));
    assert.equal(byEmail.body.linhas[0].acao, 'matricular');
    assert.deepEqual(byEmail.body.linhas[0].cadastro, { nome: 'Bruna Antiga' });
    assert.match(byEmail.body.linhas[0].mensagens.join(' '), /nome na planilha \(Bruna Nova Grafia\) é diferente do cadastro/);
    const done = await confirm('admin', csv([rows[0], ['Bruna da Silva Antiga', '', 'm-500']]), { semEmailPermitido: 'sim' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(findStudent('bruna@import.local').classes.map(entry => entry.name).sort(), ['1A', '1B']);
    assert.equal(findStudent('bruna@import.local').name, 'Bruna Antiga');
});

test('[UC-IMPORT-002] confirmar com outro mapeamento, outra opção ou outra turma do que foi conferido dá 409 e não grava', async () => {
    const rows = [['Coluna A', 'Coluna B', 'Coluna C'], ['sol@import.local', 'Sol Conferida', '2026888']];
    const buffer = csv(rows);
    const shown = { 0: 'email', 1: 'name', 2: 'matricula' };
    const sim = await simulate('admin', buffer, { mapeamento: shown });
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    assert.match(sim.body.conferencia, /^[a-f0-9]{64}$/);
    assert.notEqual(sim.body.conferencia, sim.body.sha256);
    const base = { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256, conferencia: sim.body.conferencia };
    const otherMapping = await postImport('admin', buffer, { ...base, mapeamento: { 0: 'email', 1: 'nomeSocial', 2: 'name' } });
    assert.equal(otherMapping.status, 409);
    assert.equal(otherMapping.body.code, 'import_changed');
    assert.match(otherMapping.body.error, /colunas, as opções, a turma ou o cadastro mudaram/);
    const otherOption = await postImport('admin', buffer, { ...base, mapeamento: shown, matricularExistentes: 'nao' });
    assert.equal(otherOption.status, 409);
    const otherClass = await postImport('admin', buffer, { ...base, mapeamento: shown, studentClass: '1B' });
    assert.equal(otherClass.status, 409);
    assert.equal(findStudent('sol@import.local'), undefined);
    assert.equal(audits('student_imported').length, 0);
    const same = await postImport('admin', buffer, { ...base, mapeamento: shown });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(findStudent('sol@import.local').name, 'Sol Conferida');
});

test('[UC-IMPORT-002] turma encerrada não recebe matrícula nova: a linha vira erro e a confirmação dá 409 class_closed', async () => {
    const academicCalendar = require('../../backend/utils/academicCalendar.js');
    const original = academicCalendar.isClassClosed;
    // O B10 (trilha B) liga o encerramento; aqui a 1B faz o papel de turma encerrada.
    academicCalendar.isClassClosed = cls => !!cls && cls.name === '1B' && cls.courseId === COURSE;
    try {
        const buffer = csv([['Nome', 'E-mail', 'Turma'], ['Tito', 'tito@import.local', ''], ['Ugo', 'ugo@import.local', '1B'], ['Bruna', 'bruna@import.local', '1B']]);
        const sim = await simulate('admin', buffer);
        assert.equal(sim.status, 200, JSON.stringify(sim.body));
        assert.equal(sim.body.turmaEncerrada, false);
        assert.deepEqual(sim.body.linhas.map(row => row.acao), ['criar', 'erro', 'erro']);
        assert.match(sim.body.linhas[1].mensagens[0], /A turma 1B foi encerrada e não recebe matrícula nova/);
        const done = await confirm('admin', buffer);
        assert.equal(done.status, 200, JSON.stringify(done.body));
        assert.equal(done.body.criados.length, 1);
        assert.equal(findStudent('ugo@import.local'), undefined);

        const closed = csv([['Nome', 'E-mail'], ['Vera', 'vera@import.local']]);
        const simClosed = await simulate('admin', closed, { studentClass: '1B' });
        assert.equal(simClosed.body.turmaEncerrada, true);
        assert.equal(simClosed.body.linhas[0].acao, 'erro');
        const refused = await confirm('admin', closed, { studentClass: '1B' });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, 'class_closed');
        assert.match(refused.body.error, /encerrada e não recebe matrícula nova/);
        assert.equal(findStudent('vera@import.local'), undefined);
    } finally {
        academicCalendar.isClassClosed = original;
    }
});

test('[UC-IMPORT-001] sinônimos e datas: regras puras', () => {
    assert.equal(importRules.suggestField('E-mail'), 'email');
    assert.equal(importRules.suggestField('RA'), 'matricula');
    assert.equal(importRules.suggestField('Nº Matrícula'), 'matricula');
    assert.equal(importRules.suggestField('Código'), 'matricula');
    assert.equal(importRules.suggestField('Celular do responsável'), 'guardianPhone');
    assert.equal(importRules.suggestField('Dt. Nascimento'), 'birthDate');
    assert.equal(importRules.suggestField('Observação'), '');
    assert.deepEqual(importRules.parseBirthDateCell('5/3/2010'), { ok: true, value: '2010-03-05' });
    assert.deepEqual(importRules.parseBirthDateCell('2010-03-05'), { ok: true, value: '2010-03-05' });
    assert.deepEqual(importRules.parseBirthDateCell('05/03/2010 00:00'), { ok: true, value: '2010-03-05' });
    assert.deepEqual(importRules.parseBirthDateCell(''), { ok: true, value: '' });
    assert.equal(importRules.parseBirthDateCell('05/03/10').ok, false);
    assert.equal(importRules.parseBirthDateCell('01/01/2099').ok, false);
    // XLSX feito pelo próprio IClass com data de verdade (número serial) vira dd/mm/aaaa.
    const table = parseTabularFile(buildXlsx([['Sol', '2009-12-31']], { cabecalho: ['Nome', 'Nascimento'], formatos: ['texto', 'data'] }), { nomeArquivo: 'x.xlsx' });
    assert.deepEqual(table.linhas[0].valores, ['Sol', '31/12/2009']);
    // Mesmo aluno pelo nome (cadastro achado só pela matrícula).
    assert.equal(importRules.sameStudentName('Pessoa Diferente', { name: 'Bruna Antiga' }), false);
    assert.equal(importRules.sameStudentName('BRUNA antiga', { name: 'Bruna Antiga' }), true);
    assert.equal(importRules.sameStudentName('Ana Souza', { name: 'Ana Paula de Souza' }), true);
    // Uma palavra só não confirma (D10, rodada 2): sobrenome comum ou nome curto.
    assert.equal(importRules.sameStudentName('João', { name: 'Joao Pedro' }), false);
    assert.equal(importRules.sameStudentName('Silva', { name: 'João Pedro Silva' }), false);
    assert.equal(importRules.sameStudentName('Lima', { name: 'Carlos Lima' }), false);
    assert.equal(importRules.sameStudentName('Ana Beatriz Costa', { name: 'Ana' }), false);
    assert.equal(importRules.sameStudentName('Ana', { name: 'Ana' }), true, 'o mesmo nome, inteiro');
    assert.equal(importRules.sameStudentName('Pedro Silva', { name: 'João Pedro Silva' }), false, 'primeiro nome diferente');
    assert.equal(importRules.sameStudentName('Joao Pedro', { name: 'João Pedro Silva' }), true);
    assert.equal(importRules.sameStudentName('Silva Antiga', { name: 'Bruna Antiga' }), false);
    assert.equal(importRules.suggestField('Correio'), 'email');
    assert.equal(importRules.sameStudentName('Alê', { name: 'Alessandra Lima', nomeSocial: 'Alê' }), true);
    assert.equal(importRules.sameStudentName('Bruna Lima', { name: 'Bruna Antiga' }), false);
    assert.equal(importRules.sameStudentName('', { name: 'Bruna Antiga' }), false);
});

test('[UC-IMPORT-002] D9: linha que era erro na conferência e virou criar (turma reaberta) ou que passou a matricular (cadastro novo) pede conferência nova e não grava', async () => {
    const academicCalendar = require('../../backend/utils/academicCalendar.js');
    const original = academicCalendar.isClassClosed;
    const buffer = csv([['Nome', 'E-mail', 'Turma'], ['Abel Bento', 'ab@import.local', ''], ['Fábio Esteves', 'fe@import.local', '1B']]);
    try {
        academicCalendar.isClassClosed = cls => !!cls && cls.name === '1B' && cls.courseId === COURSE;
        const sim = await simulate('admin', buffer);
        assert.deepEqual(sim.body.linhas.map(row => row.acao), ['criar', 'erro']);
        assert.equal(sim.body.resumo.criar, 1, 'a tela mostra "Importar 1 aluno"');
        // A 1B é reaberta entre os dois passos: a linha do Fábio passaria a criar.
        academicCalendar.isClassClosed = original;
        const res = await postImport('admin', buffer, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body.code, 'import_changed');
        assert.match(res.body.error, /cadastro mudaram desde a conferência/);
        assert.equal(findStudent('ab@import.local'), undefined);
        assert.equal(findStudent('fe@import.local'), undefined);
        assert.equal(audits('student_imported').length, 0);
    } finally {
        academicCalendar.isClassClosed = original;
    }

    // Alguém cadastra o Abel na secretaria entre os dois passos: 'criar' viraria 'matricular'.
    const sim2 = await simulate('admin', buffer);
    assert.deepEqual(sim2.body.linhas.map(row => row.acao), ['criar', 'criar']);
    db.memory.students.push({ id: 'alu_00000000000000b1', name: 'Abel Bento', email: 'ab@import.local', matricula: '', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' });
    const res2 = await postImport('admin', buffer, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim2.body.sha256, conferencia: sim2.body.conferencia });
    assert.equal(res2.status, 409);
    assert.equal(res2.body.code, 'import_changed');
    assert.deepEqual(findStudent('ab@import.local').classes.map(entry => entry.name), ['1B'], 'o Abel não foi matriculado sem a tela mostrar');
    assert.equal(findStudent('fe@import.local'), undefined);
    // Conferindo de novo, a tela mostra o plano novo e a confirmação grava.
    const done = await confirm('admin', buffer);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.criados.length, 1);
    assert.equal(done.body.matriculados, 1);
});

test('[UC-IMPORT-002] D9: cadastro que muda durante as senhas (depois da conferência) também pede conferência nova, sem gravar nada', async () => {
    const buffer = csv([['Nome', 'E-mail'], ['Gil Horta', 'gh@import.local'], ['Iris Jota', 'ij@import.local']]);
    const sim = await simulate('admin', buffer);
    assert.deepEqual(sim.body.linhas.map(row => row.acao), ['criar', 'criar']);
    const originalHash = db.hashPasswordAsync;
    let injected = false;
    db.hashPasswordAsync = async (plain) => {
        if (!injected) {
            injected = true;
            db.memory.students.push({ id: 'alu_00000000000000b2', name: 'Iris Jota', email: 'ij@import.local', matricula: '', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' });
        }
        return originalHash.call(db, plain);
    };
    try {
        const res = await postImport('admin', buffer, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body.code, 'import_changed');
        assert.equal(findStudent('gh@import.local'), undefined, 'nada pela metade');
        assert.deepEqual(findStudent('ij@import.local').classes.map(entry => entry.name), ['1B']);
        assert.equal(audits('student_imported').length, 0);
    } finally {
        db.hashPasswordAsync = originalHash;
    }
});

test('[UC-IMPORT-002] D10: matrícula com nome de uma palavra só não matricula outra pessoa; e-mail com outra matrícula avisa', async () => {
    db.memory.students.push(
        { id: 'alu_00000000000000c1', name: 'João Pedro Silva', email: 'jps@import.local', matricula: 'X-1', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' },
        { id: 'alu_00000000000000c2', name: 'Ana', email: 'ana@import.local', matricula: 'X-2', status: 'Ativo', password: db.hashPassword('senha-antiga-123'), classes: [{ name: '1B', courseId: COURSE, period: 'Tarde' }], studentClass: '1B' },
    );
    const sim = await simulate('admin', csv([
        ['Nome', 'E-mail', 'Matrícula'],
        ['Silva', '', 'X-1'],
        ['Ana Beatriz Costa', '', 'X-2'],
    ]), { semEmailPermitido: 'sim' });
    assert.equal(sim.status, 200, JSON.stringify(sim.body));
    assert.deepEqual(sim.body.linhas.map(row => row.acao), ['erro', 'erro']);
    assert.match(sim.body.linhas[0].mensagens.join(' '), /X-1 é de João Pedro Silva no cadastro, e a planilha diz Silva/);
    assert.match(sim.body.linhas[1].mensagens.join(' '), /X-2 é de Ana no cadastro, e a planilha diz Ana Beatriz Costa/);

    const byEmail = await simulate('admin', csv([['Nome', 'E-mail', 'Matrícula'], ['Bruna Antiga', 'bruna@import.local', 'M-999']]));
    assert.equal(byEmail.body.linhas[0].acao, 'matricular');
    assert.match(byEmail.body.linhas[0].mensagens.join(' '), /matrícula na planilha \(M-999\) é diferente da do cadastro \(M-500\), que fica como está/);
    const done = await confirm('admin', csv([['Nome', 'E-mail', 'Matrícula'], ['Bruna Antiga', 'bruna@import.local', 'M-999']]));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(findStudent('bruna@import.local').matricula, 'M-500', 'a matrícula do cadastro não muda');
});

// Junção J3 (C20 x B10): a turma de cada linha entra na conferência (D9), a matrícula pela
// importação passa pelo histórico de matrícula e a turma encerrada é a de verdade
// (classes[].encerramento do B10), com a frase de academicCalendar.CLASS_CLOSED_ENROLL_MESSAGE.
test('[UC-IMPORT-002] D9: coluna Turma que passa a apontar para outra turma entre os dois passos pede conferência nova e não grava', async () => {
    // Casamento aproximado ('1b' acha a 1B) que vira exato quando alguém cria a turma '1b'.
    const loose = csv([['Nome', 'E-mail', 'Turma'], ['Lia Nova', 'lia@import.local', '1b'], ['Dora', 'dora@import.local', '1b']]);
    const sim = await simulate('admin', loose);
    assert.deepEqual(sim.body.linhas.map(row => [row.acao, row.turma]), [['criar', '1B'], ['matricular', '1B']]);
    db.memory.classes.push({ name: '1b', courseId: COURSE, period: 'Noite' });
    const res = await postImport('admin', loose, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim.body.sha256, conferencia: sim.body.conferencia });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, 'import_changed');
    assert.equal(findStudent('lia@import.local'), undefined);
    assert.deepEqual(findStudent('dora@import.local').classes.map(entry => entry.name), ['1A']);
    assert.equal(audits('student_imported').length, 0);

    // Turma apagada e criada de novo com o mesmo nome e outro turno: outra turma.
    seed();
    const exact = csv([['Nome', 'E-mail', 'Turma'], ['Mel Turno', 'mel@import.local', '1B']]);
    const sim2 = await simulate('admin', exact);
    assert.deepEqual(sim2.body.linhas.map(row => row.acao), ['criar']);
    db.memory.classes = db.memory.classes.filter(cls => cls.name !== '1B').concat([{ name: '1B', courseId: COURSE, period: 'Noite' }]);
    const res2 = await postImport('admin', exact, { modo: 'confirmar', courseId: COURSE, studentClass: '1A', sha256: sim2.body.sha256, conferencia: sim2.body.conferencia });
    assert.equal(res2.status, 409, JSON.stringify(res2.body));
    assert.equal(res2.body.code, 'import_changed');
    assert.equal(findStudent('mel@import.local'), undefined);
    // A turma de cada linha não vai para a tela.
    assert.equal(sim2.body.linhas[0].classe, undefined);
});

test('[UC-IMPORT-002] matrícula pela importação ganha a data de hoje (desde) e o histórico de matrícula do cadastro segue junto', async () => {
    const today = require('../../backend/utils/settings.js').today();
    const bruna = findStudent('bruna@import.local');
    bruna.classes = [{ name: '1B', courseId: COURSE, period: 'Tarde', desde: '2026-02-01' }];
    const oldHistory = [{ schemaVersion: 1, courseId: COURSE, name: '9Z', desde: '2025-02-01', ate: '2025-12-10', motivo: 'concluido' }];
    bruna.historicoMatriculas = oldHistory;
    const buffer = csv([['Nome', 'E-mail'], ['Nina Nova', 'nina@import.local'], ['Bruna', 'bruna@import.local']]);
    const done = await confirm('admin', buffer);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const nina = findStudent('nina@import.local');
    assert.deepEqual(nina.classes, [{ name: '1A', courseId: COURSE, period: 'Manhã', desde: today }]);
    const after = findStudent('bruna@import.local');
    assert.deepEqual(after.classes, [
        { name: '1B', courseId: COURSE, period: 'Tarde', desde: '2026-02-01' },
        { name: '1A', courseId: COURSE, period: 'Manhã', desde: today },
    ]);
    assert.deepEqual(after.historicoMatriculas, oldHistory, 'matricular não tira ninguém da turma: o histórico fica como estava');
});

test('[UC-IMPORT-002] falha da gravação desfaz também o desde e o histórico de matrícula', async () => {
    const bruna = findStudent('bruna@import.local');
    bruna.classes = [{ name: '1B', courseId: COURSE, period: 'Tarde', desde: '2026-02-01' }];
    bruna.historicoMatriculas = [{ schemaVersion: 1, courseId: COURSE, name: '9Z', desde: '2025-02-01', ate: '2025-12-10', motivo: 'concluido' }];
    const before = JSON.stringify(db.memory.students);
    const buffer = csv([['Nome', 'E-mail'], ['Otto', 'otto@import.local'], ['Bruna', 'bruna@import.local']]);
    const originalSave = db.save;
    db.save = function failingSave(options) {
        if (options && Array.isArray(options.only) && options.only.includes('students')) {
            const error = new Error('Não foi possível gravar os dados agora.');
            error.code = 'ICLASS_DB_WRITE';
            return Promise.reject(error);
        }
        return originalSave.call(this, options);
    };
    let res;
    try {
        res = await confirm('admin', buffer);
    } finally {
        db.save = originalSave;
    }
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(JSON.stringify(db.memory.students), before);
});

test('[UC-IMPORT-002] turma encerrada de verdade (encerramento do B10): linha com erro e 409 class_closed com a frase de academicCalendar', async () => {
    const academicCalendar = require('../../backend/utils/academicCalendar.js');
    const turma1B = db.memory.classes.find(cls => cls.name === '1B');
    turma1B.encerramento = { schemaVersion: 1, situacao: 'encerrada', em: '2026-11-20T12:00:00.000Z', por: 'admin@import.local', criterios: {} };
    const buffer = csv([['Nome', 'E-mail', 'Turma'], ['Pia', 'pia@import.local', ''], ['Rui', 'rui@import.local', '1B']]);
    const sim = await simulate('admin', buffer);
    assert.deepEqual(sim.body.linhas.map(row => row.acao), ['criar', 'erro']);
    assert.ok(sim.body.linhas[1].mensagens[0].includes('encerrada e não recebe matrícula nova'), sim.body.linhas[1].mensagens[0]);
    const closed = csv([['Nome', 'E-mail'], ['Sol', 'sol@import.local']]);
    const refused = await confirm('admin', closed, { studentClass: '1B' });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'class_closed');
    assert.equal(refused.body.error, academicCalendar.CLASS_CLOSED_ENROLL_MESSAGE);
    assert.equal(findStudent('sol@import.local'), undefined);
    // Reaberta: a importação volta a matricular.
    turma1B.encerramento = { ...turma1B.encerramento, situacao: 'reaberta' };
    const done = await confirm('admin', closed, { studentClass: '1B' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(findStudent('sol@import.local').classes[0].name, '1B');
});
