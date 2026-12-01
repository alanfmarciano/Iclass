// Relatórios da primeira leva (fase 3, B13 / P4-S9; D7 do P4, FUN-12 e FUN-06), no motor
// de utils/reports.js. Cada um só monta colunas e linhas com valores crus, a partir das
// contas que já existem: presença por attendance.js (a mesma do boletim: registros da
// turma por classAttendanceByEmail, um por dia, e computeAttendanceStats), notas pelo
// quadro da turma (studentReport.buildScopedClassGradebook + gradebookSheet, o mesmo
// cabeçalho do CSV do quadro), progresso pelo mesmo cálculo do boletim, último acesso pela
// mesma conta do Dashboard (utils/studentLastAccess.js: login, apostila aberta e presença
// da sessão) e liberações pela auditoria (utils/materialReleases.js).
//
// - lista-alunos: alunos da turma com a coluna de assinatura (lista de presença em papel);
// - frequencia-turma: uma linha por aluno e disciplina no período (aulas, presenças,
//   faltas e frequência), igual ao boletim do aluno quando o período cobre todas as aulas;
// - abaixo-frequencia: alunos ativos com a frequência geral, ou a de alguma disciplina,
//   abaixo do mínimo (a frequência mínima dos critérios do curso, P2; sem critérios, o
//   limiar de risco da turma);
// - notas-turma: o quadro de notas da turma (com etapas, média final e situação quando o
//   curso tem critérios);
// - progresso-turma: unidades concluídas pelo aluno no curso e o último acesso;
// - sem-acesso: alunos ativos sem entrar há N dias ou mais (ou que nunca entraram);
// - liberacoes: o histórico de liberar e esconder apostila e gabarito no período e, sem
//   data, o que está liberado hoje sem histórico (de antes desta atualização, o padrão do
//   curso, ou o que a turma nascida depois recebeu ao nascer).
//
// "Entregas pendentes" é do fechamento das tarefas (C23, utils/assignmentReports.js) e
// "Responsáveis a avisar" do B20 (utils/guardianNotice.js): cada um registra o seu.
const { getReleasedItemsForClass } = require('../middlewares.js');
const attendanceUtil = require('./attendance.js');
const { effectiveStructure } = require('./classContent.js');
const { attendanceAllowanceFor, classAttendanceByEmail, gradebookSheet } = require('./gradebook.js');
const { RELEASE_AUDIT_ACTIONS, releasableItems, readReleaseBaseline } = require('./materialReleases.js');
const { registerReport } = require('./reports.js');
const schoolTime = require('./schoolTime.js');
const { buildScopedClassGradebook } = require('./studentReport.js');
const { daysWithoutAccess, moduleAccessIndex, studentLastAccessMs } = require('./studentLastAccess.js');
const { publicStudentEmail, sheetStudentEmail } = require('./studentIdentity.js');
const { displayName } = require('./students.js');
const { compareOrdinal, compareText } = require('./textSearch.js');

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function emailOf(student) {
    return text(student && student.email).toLowerCase();
}

function courseOfClass(memory, cls, ctx) {
    if (ctx.course && String(ctx.course.id) === String(cls.courseId)) return ctx.course;
    return (memory.courses || []).find(item => item && String(item.id) === String(cls.courseId)) || null;
}

function disciplineNames(course) {
    const names = new Map();
    ((course && course.disciplinas) || []).forEach(item => {
        if (item && item.id) names.set(String(item.id).toUpperCase(), text(item.nome) || String(item.id));
    });
    return names;
}

function disciplineLabel(names, id) {
    const key = text(id).toUpperCase();
    if (!key) return 'Sem disciplina';
    return names.get(key) || key;
}

function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
}

function average(values) {
    const list = values.filter(value => typeof value === 'number' && Number.isFinite(value));
    if (!list.length) return null;
    return Math.round((list.reduce((sum, value) => sum + value, 0) / list.length) * 10) / 10;
}

// Último acesso do aluno (ms), igual ao do Dashboard (utils/studentLastAccess.js): o mais
// recente entre o login, a abertura de apostila e a presença da sessão do portal; null se
// nunca entrou. index: o de moduleAccessIndex, montado uma vez por relatório.
function lastAccessMs(memory, student, index = null) {
    return studentLastAccessMs(memory, student, { index });
}

// Registros de presença do aluno na turma (um por dia, a chamada sobre a marcação e o
// acesso), só os do período.
function periodRecords(index, email, periodo) {
    const entry = index.get(email);
    const rows = entry ? entry.records : [];
    if (!periodo) return rows;
    return rows.filter(row => row && typeof row.date === 'string' && row.date >= periodo.de && row.date <= periodo.ate);
}

// Faltas justificadas e abonadas nos registros, uma por aluno e aula (as aulas que
// computeAttendanceStats deixa de fora das aulas e das faltas do aluno), na disciplina do
// filtro quando houver: o aviso da frequência só aparece quando alguma ficou de fora.
function countWaivedLessons(records, disciplina) {
    let total = 0;
    (records || []).forEach(rec => {
        if (!rec || attendanceUtil.isIgnoredNonSchoolRecord(rec)) return;
        const just = rec.justificativa || null;
        attendanceUtil.recordAulas(rec).forEach(aula => {
            if (disciplina && text(aula.disciplinaId).toUpperCase() !== disciplina.id) return;
            const status = text(aula.status).toLowerCase();
            if (status === 'justificada' && !attendanceUtil.aulaCountsAsFalta(aula, just)) total += 1;
        });
    });
    return total;
}

// Aviso dos encerrados que ficaram fora (filtro Situação: só os ativos).
function closedLeftOutNotice(ctx, turmas) {
    if (ctx.situacao !== 'ativos') return null;
    const fora = turmas.reduce((sum, cls) => sum + (ctx.alunosDaTurma(cls, { situacao: 'todos' }).length - ctx.alunosDaTurma(cls).length), 0);
    return fora > 0
        ? `${plural(fora, 'aluno com cadastro encerrado ficou', 'alunos com cadastro encerrado ficaram')} de fora. Para ver, escolha a situação "Todos".`
        : null;
}

const STUDENT_COLUMNS = [
    { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
    { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
    { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
];

function studentCells(cls, student) {
    return { turma: cls.name, aluno: displayName(student) || publicStudentEmail(student), matricula: text(student.matricula) };
}

// ------------------------------------------------------------------ lista de alunos
registerReport({
    id: 'lista-alunos',
    titulo: 'Lista de alunos da turma',
    descricao: 'Alunos da turma com matrícula, e-mail, situação e uma coluna para assinatura.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', situacao: 'opcional' },
    build(memory, account, ctx) {
        const linhas = [];
        ctx.turmas.forEach(cls => {
            ctx.alunosDaTurma(cls).forEach(student => {
                linhas.push({
                    ...studentCells(cls, student),
                    email: sheetStudentEmail(student),
                    situacao: text(student.status) || 'Ativo',
                    assinatura: '',
                });
            });
        });
        const avisos = [];
        const closed = closedLeftOutNotice(ctx, ctx.turmas);
        if (closed) avisos.push(closed);
        if (!linhas.length) avisos.push('Nenhum aluno encontrado com estes filtros.');
        return {
            colunas: [
                ...STUDENT_COLUMNS,
                { id: 'email', rotulo: 'E-mail', tipo: 'texto' },
                { id: 'situacao', rotulo: 'Situação', tipo: 'texto' },
                { id: 'assinatura', rotulo: 'Assinatura', tipo: 'texto' },
            ],
            linhas,
            resumo: { alunos: linhas.length, turmas: new Set(linhas.map(row => row.turma)).size },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ frequência
registerReport({
    id: 'frequencia-turma',
    titulo: 'Frequência por disciplina e período',
    descricao: 'Aulas, presenças, faltas e frequência de cada aluno em cada disciplina, no período escolhido.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', aluno: 'opcional', periodo: 'opcional', disciplina: 'opcional', situacao: 'opcional' },
    build(memory, account, ctx) {
        const linhas = [];
        let semDisciplina = 0;
        let semAula = 0;
        let aulas = 0;
        let abonadas = 0;
        ctx.turmas.forEach(cls => {
            const course = courseOfClass(memory, cls, ctx);
            const names = disciplineNames(course);
            const index = classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
            ctx.alunosDaTurma(cls).forEach(student => {
                const records = periodRecords(index, emailOf(student), ctx.periodo);
                abonadas += countWaivedLessons(records, ctx.disciplina);
                const stats = attendanceUtil.computeAttendanceStats(records);
                const entries = Object.entries(stats.porDisciplina)
                    .filter(([id, value]) => value.total > 0 && (!ctx.disciplina || text(id).toUpperCase() === ctx.disciplina.id))
                    .map(([id, value]) => ({ id, nome: disciplineLabel(names, id), ...value }))
                    .sort((a, b) => compareText(a.nome, b.nome));
                if (!entries.length) { semAula += 1; return; }
                entries.forEach(entry => {
                    if (!text(entry.id)) semDisciplina += entry.total;
                    aulas += entry.total;
                    linhas.push({
                        ...studentCells(cls, student),
                        disciplina: entry.nome,
                        aulas: entry.total,
                        presencas: entry.presentes,
                        faltas: entry.faltas,
                        frequencia: entry.frequencia,
                    });
                });
            });
        });
        const avisos = [];
        if (semDisciplina) avisos.push(`${plural(semDisciplina, 'aula lançada sem disciplina aparece', 'aulas lançadas sem disciplina aparecem')} como "Sem disciplina".`);
        if (semAula) avisos.push(`${plural(semAula, 'aluno não tem', 'alunos não têm')} aula lançada no período.`);
        const closed = closedLeftOutNotice(ctx, ctx.turmas);
        if (closed) avisos.push(closed);
        // Conta aluno por aula (a mesma aula abonada para dois alunos conta duas vezes).
        if (abonadas) avisos.push(`${plural(abonadas, 'falta justificada e abonada', 'faltas justificadas e abonadas')} (somando os alunos, uma por aula) ${abonadas === 1 ? 'não conta' : 'não contam'}: a aula abonada fica fora das aulas e das faltas do aluno, como no boletim.`);
        return {
            colunas: [
                ...STUDENT_COLUMNS,
                { id: 'disciplina', rotulo: 'Disciplina', tipo: 'texto' },
                { id: 'aulas', rotulo: 'Aulas', tipo: 'numero' },
                { id: 'presencas', rotulo: 'Presenças', tipo: 'numero' },
                { id: 'faltas', rotulo: 'Faltas', tipo: 'numero' },
                { id: 'frequencia', rotulo: 'Frequência (%)', tipo: 'pct' },
            ],
            linhas,
            resumo: {
                alunos: new Set(linhas.map(row => `${row.turma}\u0000${row.aluno}\u0000${row.matricula}`)).size,
                aulas,
                frequenciaMedia: average(linhas.map(row => row.frequencia)),
            },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ abaixo da frequência
// O mínimo da turma: a frequência mínima dos critérios do curso (P2; turma encerrada usa a
// copiada no encerramento); sem critérios, o limiar de risco da turma (padrão 75%).
function attendanceLimit(memory, cls, course) {
    const allowance = attendanceAllowanceFor(memory, { course, cls });
    if (typeof allowance.frequenciaMinima === 'number') return { limite: allowance.frequenciaMinima, origem: 'criterios' };
    return { limite: attendanceUtil.effectiveAttendanceConfig(cls).limiarRiscoPct, origem: 'limiar' };
}

registerReport({
    id: 'abaixo-frequencia',
    titulo: 'Alunos abaixo da frequência mínima',
    descricao: 'Alunos ativos com a frequência geral, ou a de alguma disciplina, abaixo do mínimo da turma no período.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', periodo: 'opcional', disciplina: 'opcional' },
    build(memory, account, ctx) {
        const linhas = [];
        const limites = new Map();
        let avaliados = 0;
        ctx.turmas.forEach(cls => {
            const course = courseOfClass(memory, cls, ctx);
            const names = disciplineNames(course);
            const { limite, origem } = attendanceLimit(memory, cls, course);
            limites.set(cls.name, { limite, origem });
            const index = classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
            ctx.alunosDaTurma(cls, { situacao: 'ativos' }).forEach(student => {
                const stats = attendanceUtil.computeAttendanceStats(periodRecords(index, emailOf(student), ctx.periodo));
                const porDisciplina = Object.entries(stats.porDisciplina)
                    .filter(([id, value]) => value.frequencia !== null && (!ctx.disciplina || text(id).toUpperCase() === ctx.disciplina.id));
                const base = ctx.disciplina
                    ? (porDisciplina[0] ? porDisciplina[0][1] : null)
                    : { frequencia: stats.frequenciaGeral, faltas: stats.faltasContam, total: stats.totalAulas };
                if (!base || base.frequencia === null || base.frequencia === undefined) return;
                avaliados += 1;
                const abaixo = porDisciplina
                    .filter(([, value]) => value.frequencia < limite)
                    .map(([id, value]) => ({ nome: disciplineLabel(names, id), frequencia: value.frequencia }))
                    .sort((a, b) => a.frequencia - b.frequencia || compareText(a.nome, b.nome));
                if (base.frequencia >= limite && !abaixo.length) return;
                linhas.push({
                    ...studentCells(cls, student),
                    frequencia: base.frequencia,
                    faltas: base.faltas,
                    aulas: base.total,
                    limite,
                    disciplinasAbaixo: ctx.disciplina ? '' : abaixo.map(item => `${item.nome}: ${item.frequencia}%`).join('; '),
                });
            });
        });
        linhas.sort((a, b) => a.frequencia - b.frequencia || compareText(a.turma, b.turma) || compareText(a.aluno, b.aluno));
        const avisos = [];
        limites.forEach(({ limite, origem }, turma) => {
            avisos.push(origem === 'criterios'
                ? `${turma}: mínimo de ${limite}% (frequência mínima dos critérios do curso).`
                : `${turma}: mínimo de ${limite}% (limiar de risco da turma; o curso não tem critérios de avaliação).`);
        });
        if (!avaliados) avisos.push('Nenhuma aula lançada no período para estes alunos.');
        const unique = [...new Set([...limites.values()].map(item => item.limite))];
        return {
            colunas: [
                ...STUDENT_COLUMNS,
                { id: 'frequencia', rotulo: ctx.disciplina ? `Frequência em ${ctx.disciplina.nome} (%)` : 'Frequência (%)', tipo: 'pct' },
                { id: 'faltas', rotulo: 'Faltas', tipo: 'numero' },
                { id: 'aulas', rotulo: 'Aulas', tipo: 'numero' },
                { id: 'limite', rotulo: 'Mínimo (%)', tipo: 'pct' },
                ...(ctx.disciplina ? [] : [{ id: 'disciplinasAbaixo', rotulo: 'Disciplinas abaixo do mínimo', tipo: 'texto' }]),
            ],
            linhas,
            resumo: { alunos: linhas.length, avaliados, limite: unique.length === 1 ? unique[0] : null },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ notas
const SHEET_TYPES = Object.freeze({ nota: 'nota', inteiro: 'numero', texto: 'texto' });

registerReport({
    id: 'notas-turma',
    titulo: 'Notas da turma',
    descricao: 'O quadro de notas da turma: as avaliações, a média e, com os critérios do curso, as etapas, a média final e a situação.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'obrigatorio', grupo: 'opcional', aluno: 'opcional' },
    build(memory, account, ctx) {
        const cls = ctx.turma;
        const course = courseOfClass(memory, cls, ctx);
        const gradebook = buildScopedClassGradebook(memory, { account, cls, course, hoje: ctx.hoje });
        const keep = row => (!ctx.aluno || row.email === emailOf(ctx.aluno)) && (!ctx.grupo || ctx.grupo.emails.has(row.email));
        const rows = gradebook.rows.filter(keep).map(row => ({ ...row, email: sheetStudentEmail(row.email) }));
        const { cabecalho, formatos, linhas } = gradebookSheet({ ...gradebook, rows });
        const ids = cabecalho.map((label, index) => (['aluno', 'email', 'matricula'][index]) || `c${index}`);
        const colunas = cabecalho.map((label, index) => ({ id: ids[index], rotulo: label, tipo: SHEET_TYPES[formatos[index]] || 'texto' }));
        const avisos = [];
        if (!gradebook.columns.length) avisos.push('Nenhuma avaliação com nota nesta turma ainda.');
        const pendentes = rows.reduce((sum, row) => sum + (Number(row.pendingCount) || 0), 0);
        if (pendentes) avisos.push(`${plural(pendentes, 'nota ainda não foi publicada', 'notas ainda não foram publicadas')} para os alunos (coluna "Notas não publicadas").`);
        // O quadro é o mesmo do GET /api/admin/gradebook e não tem o filtro de situação: o
        // cadastro encerrado (desligado, inativo, anonimizado) continua nele, com as notas que
        // teve. Os outros relatórios tiram esses alunos por padrão; aqui o aviso conta quantos são.
        const ativos = new Set(ctx.alunosDaTurma(cls, { situacao: 'ativos' }).map(emailOf));
        const encerrados = new Set(ctx.alunosDaTurma(cls, { situacao: 'todos' }).map(emailOf).filter(email => !ativos.has(email)));
        const encerradosNoQuadro = gradebook.rows.filter(keep).filter(row => encerrados.has(text(row.email).toLowerCase())).length;
        if (encerradosNoQuadro) avisos.push(`${plural(encerradosNoQuadro, 'aluno com cadastro encerrado continua no quadro, com as notas que teve', 'alunos com cadastro encerrado continuam no quadro, com as notas que tiveram')}, como no Quadro de notas.`);
        return {
            colunas,
            linhas: linhas.map(values => Object.fromEntries(values.map((value, index) => [ids[index], value]))),
            resumo: { alunos: rows.length, avaliacoes: gradebook.columns.length },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ progresso
function unitKeysOf(memory, cls, course) {
    const structure = effectiveStructure(cls.courseId, cls.name)?.structure || (course && course.structure) || [];
    return structure.flatMap(module => ((module && (module.units || module.items)) || []).map(unit => unit && unit.apostilaKey).filter(Boolean));
}

registerReport({
    id: 'progresso-turma',
    titulo: 'Progresso da turma',
    descricao: 'Unidades do curso que cada aluno concluiu e quando entrou pela última vez.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', aluno: 'opcional', situacao: 'opcional' },
    build(memory, account, ctx) {
        const linhas = [];
        const accessIndex = moduleAccessIndex(memory);
        ctx.turmas.forEach(cls => {
            const course = courseOfClass(memory, cls, ctx);
            const keys = unitKeysOf(memory, cls, course);
            ctx.alunosDaTurma(cls).forEach(student => {
                const progress = (memory.progress && memory.progress[emailOf(student)]) || {};
                const done = keys.filter(key => (Array.isArray(progress[key]) ? progress[key].length > 0 : !!progress[key])).length;
                const last = lastAccessMs(memory, student, accessIndex);
                linhas.push({
                    ...studentCells(cls, student),
                    concluidas: done,
                    unidades: keys.length,
                    progresso: keys.length ? Math.round((done / keys.length) * 100) : null,
                    ultimoAcesso: last ? schoolTime.schoolDateOf(last, ctx.fuso) : null,
                });
            });
        });
        const avisos = [];
        const closed = closedLeftOutNotice(ctx, ctx.turmas);
        if (closed) avisos.push(closed);
        if (linhas.length && linhas.every(row => !row.unidades)) avisos.push('O curso ainda não tem unidades com apostila.');
        return {
            colunas: [
                ...STUDENT_COLUMNS,
                { id: 'concluidas', rotulo: 'Unidades concluídas', tipo: 'numero' },
                { id: 'unidades', rotulo: 'Unidades do curso', tipo: 'numero' },
                { id: 'progresso', rotulo: 'Progresso (%)', tipo: 'pct' },
                { id: 'ultimoAcesso', rotulo: 'Último acesso', tipo: 'data' },
            ],
            linhas,
            resumo: { alunos: linhas.length, progressoMedio: average(linhas.map(row => row.progresso)) },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ sem acesso
registerReport({
    id: 'sem-acesso',
    titulo: 'Sem acesso há N dias',
    descricao: 'Alunos ativos que não entram no IClass há N dias ou mais, ou que nunca entraram.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', dias: 'opcional' },
    build(memory, account, ctx) {
        const linhas = [];
        let ativos = 0;
        const accessIndex = moduleAccessIndex(memory);
        ctx.turmas.forEach(cls => {
            ctx.alunosDaTurma(cls, { situacao: 'ativos' }).forEach(student => {
                ativos += 1;
                // A mesma conta de dias do Dashboard (utils/studentLastAccess.js).
                const { lastDate, days } = daysWithoutAccess(memory, student, { index: accessIndex, hoje: ctx.hoje, fuso: ctx.fuso });
                if (days !== null && days < ctx.dias) return;
                linhas.push({
                    ...studentCells(cls, student),
                    email: sheetStudentEmail(student),
                    ultimoAcesso: lastDate,
                    dias: days,
                    observacao: days === null ? 'Nunca entrou' : '',
                });
            });
        });
        linhas.sort((a, b) => {
            if ((a.dias === null) !== (b.dias === null)) return a.dias === null ? -1 : 1;
            return (b.dias || 0) - (a.dias || 0) || compareText(a.turma, b.turma) || compareText(a.aluno, b.aluno);
        });
        const nunca = linhas.filter(row => row.dias === null).length;
        const avisos = [];
        if (nunca) avisos.push(`${plural(nunca, 'aluno nunca entrou', 'alunos nunca entraram')} no IClass.`);
        if (!linhas.length && ativos) avisos.push(`Todos os ${ativos} alunos ativos entraram nos últimos ${ctx.dias} dias.`);
        return {
            colunas: [
                ...STUDENT_COLUMNS,
                { id: 'email', rotulo: 'E-mail', tipo: 'texto' },
                { id: 'ultimoAcesso', rotulo: 'Último acesso', tipo: 'data' },
                { id: 'dias', rotulo: 'Dias sem acesso', tipo: 'numero' },
                { id: 'observacao', rotulo: 'Observação', tipo: 'texto' },
            ],
            linhas,
            resumo: { alunos: linhas.length, ativos, dias: ctx.dias, nuncaEntraram: nunca },
            avisos,
        };
    },
});

// ------------------------------------------------------------------ liberações
const RELEASE_ACTION_LABELS = Object.freeze({
    content_released: 'Liberado',
    content_hidden: 'Escondido',
    content_release_auto: 'Liberado pelo agendamento',
});

// O gabarito que voltou a ficar bloqueado sozinho ao preparar uma nova aplicação da prova
// (content_hidden com details.motivo 'nova_aplicacao', routes/adminExamConfig.js).
const RELEASE_HIDDEN_NEW_APPLICATION = 'Escondido (nova aplicação da prova)';

// Linhas de estado (sem data): o que está liberado hoje e não tem entrada na auditoria.
const RELEASE_STATE_LABELS = Object.freeze({
    antes: 'Liberado antes do histórico',
    padrao: 'Liberado (padrão do curso)',
    criacao: 'Liberado ao criar a turma (padrão do curso)',
    copia: 'Liberado na turma de origem (curso duplicado)',
    semRegistro: 'Liberado sem registro',
});

function auditTime(entry) {
    const raw = entry.timestamp !== undefined && entry.timestamp !== null && entry.timestamp !== '' ? entry.timestamp : entry.at;
    const value = typeof raw === 'number' ? raw : Date.parse(raw);
    return Number.isFinite(value) ? value : null;
}

function releaseKeyOf(entry) {
    return text((entry.details && entry.details.itemKey) || entry.field);
}

registerReport({
    id: 'liberacoes',
    titulo: 'Liberações de material',
    descricao: 'Quando cada apostila e gabarito foi liberado ou escondido na turma, e por quem.',
    permissao: null,
    filtros: { curso: 'obrigatorio', turma: 'obrigatorio', periodo: 'opcional' },
    build(memory, account, ctx) {
        const cls = ctx.turma;
        const items = releasableItems(cls);
        const itemByKey = new Map(items.map(item => [item.key, item]));
        const adminNames = new Map((memory.admins || []).filter(Boolean).map(item => [text(item.email).toLowerCase(), text(item.name)]));
        const studentByEmail = new Map((memory.students || []).filter(Boolean).map(item => [emailOf(item), item]));
        const actorName = actor => {
            const key = text(actor).toLowerCase();
            if (!key || key === 'sistema') return 'Agendamento';
            return adminNames.get(key) || publicStudentEmail(key);
        };
        const targetName = email => {
            if (!email) return 'Turma';
            const student = studentByEmail.get(email);
            return student ? (displayName(student) || publicStudentEmail(student)) : publicStudentEmail(email);
        };
        // O nome de hoje do grupo (o da entrada, se o grupo não existe mais).
        const groupTargetName = (groupId, details) => {
            // Carga na hora (classGroups.js depende de database.js e do registro de handlers).
            const label = require('./classGroups.js').groupLabel(memory, groupId);
            const nome = (label && label.nome) || text(details && details.grupo);
            return nome ? `Grupo ${nome}` : 'Grupo';
        };
        const sameClass = entry => entry && RELEASE_AUDIT_ACTIONS.includes(entry.action)
            && text(entry.studentClass) === cls.name
            && (!entry.courseId || String(entry.courseId) === String(cls.courseId));
        // Com histórico (em qualquer data): o item da turma, ou do aluno, que já tem entrada.
        const withHistory = new Set();
        const linhas = [];
        (Array.isArray(memory.auditLogs) ? memory.auditLogs : []).forEach(entry => {
            if (!sameClass(entry)) return;
            const key = releaseKeyOf(entry);
            if (!key) return;
            const email = text(entry.studentEmail).toLowerCase();
            // Liberação de um grupo (P5-S5, details.groupId): "Para" é o grupo, e ela não
            // conta como histórico da turma inteira (o estado da turma continua no fim).
            const groupId = text(entry.details && entry.details.groupId);
            withHistory.add(groupId ? `${key}\u0000grupo:${groupId}` : `${key}\u0000${email}`);
            const at = auditTime(entry);
            if (at === null) return;
            const parts = schoolTime.localParts(at, ctx.fuso);
            if (!parts || (ctx.periodo && (parts.date < ctx.periodo.de || parts.date > ctx.periodo.ate))) return;
            const item = itemByKey.get(key);
            linhas.push({
                _at: at,
                _ordem: linhas.length,
                quando: `${parts.date}T${parts.time}`,
                item: item ? item.titulo : text(entry.details && entry.details.titulo) || key,
                tipo: item ? item.tipo : (key.startsWith('Gabarito_') ? 'Gabarito' : 'Apostila'),
                acao: entry.action === 'content_hidden' && text(entry.details && entry.details.motivo) === 'nova_aplicacao'
                    ? RELEASE_HIDDEN_NEW_APPLICATION
                    : RELEASE_ACTION_LABELS[entry.action],
                para: groupId ? groupTargetName(groupId, entry.details) : targetName(email),
                por: actorName(entry.actor),
            });
        });
        // Do mais novo para o mais antigo; no mesmo instante, a ordem da auditoria (a
        // gravada depois vem antes: liberar e a trava da nova aplicação no mesmo segundo).
        linhas.sort((a, b) => b._at - a._at || b._ordem - a._ordem);
        // Estado de hoje do que não tem histórico, só com o estado (D8 do P4: nenhuma data
        // para o que não tem registro). A turma de antes desta atualização mostra "Liberado
        // antes do histórico", ou "Liberado (padrão do curso)" para a apostila que nunca teve
        // registro. A turma que nasceu depois (releaseBaseline, utils/releaseBaseline.js)
        // não tem "antes": o que ela recebeu ao nascer aparece como tal.
        const released = getReleasedItemsForClass(cls, '');
        const recorded = cls.releasedItems && typeof cls.releasedItems === 'object' ? cls.releasedItems : {};
        const baseline = readReleaseBaseline(cls);
        const bornLabel = !baseline ? null
            : (baseline.origem === 'copia' ? RELEASE_STATE_LABELS.copia : RELEASE_STATE_LABELS.criacao);
        const before = [];
        const counts = { antes: 0, nascimento: 0 };
        const stateRow = (item, para, acao) => {
            if (acao === RELEASE_STATE_LABELS.antes) counts.antes += 1;
            else if (acao !== RELEASE_STATE_LABELS.padrao) counts.nascimento += 1;
            before.push({ quando: null, item: item.titulo, tipo: item.tipo, acao, para, por: '' });
        };
        items.forEach(item => {
            if (released[item.key] !== true || withHistory.has(`${item.key}\u0000`)) return;
            if (recorded[item.key] === undefined) stateRow(item, 'Turma', RELEASE_STATE_LABELS.padrao);
            else stateRow(item, 'Turma', bornLabel || RELEASE_STATE_LABELS.antes);
        });
        const perStudent = cls.studentReleasedItems && typeof cls.studentReleasedItems === 'object' ? cls.studentReleasedItems : {};
        Object.keys(perStudent).sort(compareOrdinal).forEach(email => {
            const map = perStudent[email];
            if (!map || typeof map !== 'object') return;
            items.forEach(item => {
                if (map[item.key] !== true || withHistory.has(`${item.key}\u0000${email}`)) return;
                if (released[item.key] === true) return;
                // A turma nova não nasce com liberação de aluno; a copiada traz a da origem.
                const acao = !baseline ? RELEASE_STATE_LABELS.antes
                    : (baseline.origem === 'copia' ? RELEASE_STATE_LABELS.copia : RELEASE_STATE_LABELS.semRegistro);
                stateRow(item, targetName(email), acao);
            });
        });
        const avisos = [];
        if (counts.antes) avisos.push('Liberações feitas antes desta atualização do IClass não têm data: aparecem no fim, com o estado de hoje.');
        if (baseline && (counts.nascimento || before.length)) {
            const born = schoolTime.localParts(baseline.at, ctx.fuso);
            const date = born ? born.date.split('-').reverse().join('/') : '';
            avisos.push(baseline.origem === 'copia'
                ? `A turma nasceu em ${date} ao duplicar o curso: o que veio liberado da turma de origem e não mudou desde então aparece no fim, com o estado de hoje.`
                : `A turma foi criada em ${date}: o que está liberado desde a criação (o padrão do curso) aparece no fim, com o estado de hoje.`);
        }
        if (!linhas.length) avisos.push('Nenhuma liberação ou bloqueio registrado no período.');
        const all = [...linhas.map(({ _at, _ordem, ...row }) => row), ...before];
        return {
            colunas: [
                { id: 'quando', rotulo: 'Quando', tipo: 'dataHora' },
                { id: 'item', rotulo: 'Item', tipo: 'texto' },
                { id: 'tipo', rotulo: 'Tipo', tipo: 'texto' },
                { id: 'acao', rotulo: 'O que aconteceu', tipo: 'texto' },
                { id: 'para', rotulo: 'Para', tipo: 'texto' },
                { id: 'por', rotulo: 'Por', tipo: 'texto' },
            ],
            linhas: all,
            resumo: {
                eventos: linhas.length,
                itens: items.length,
                liberadosAgora: items.filter(item => released[item.key] === true).length,
            },
            avisos,
        };
    },
});

module.exports = { lastAccessMs };

// Só para o teste do "nada esquecido": os ids desta leva.
module.exports.FIRST_WAVE_IDS = Object.freeze(['lista-alunos', 'frequencia-turma', 'abaixo-frequencia', 'notas-turma', 'progresso-turma', 'sem-acesso', 'liberacoes']);

// Relatórios que moram no módulo do assunto (o registerReport fica no fim de cada um):
// carregados daqui, depois da primeira leva, para o catálogo não depender de quem já
// carregou o módulo. Vale em qualquer ordem de carga: num ciclo, o require devolve o
// módulo já em carga e o relatório entra quando ele termina, uma vez só e depois desta
// leva (B20, pendência da trilha). 'Entregas pendentes' (C23, utils/assignmentReports.js)
// vem antes de 'Responsáveis a avisar' (B20, utils/guardianNotice.js): é a ordem do
// catálogo na tela.
require('./assignmentReports.js');
require('./guardianNotice.js');
