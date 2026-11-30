// Boletins da turma em lote e opções dos filtros da tela Relatórios (fase 3, B14 / P4-S10;
// D7 do P4, contratos C3 e C6; FUN-12).
//
// buildReportCards: um boletim por aluno da turma, cada um exatamente o de
// GET /api/admin/student/report (buildStudentReport de utils/studentReport.js, a mesma
// conta; o lote só lê). Os filtros e o escopo são os dos relatórios (resolveReportFilters
// de utils/reports.js): curso e turma obrigatórios, grupo e situação opcionais; o grupo é
// resolvido por groupMemberEmails (só os matriculados). Até REPORT_CARDS_MAX boletins de
// uma vez (acima: too_many_rows, "Filtre por grupo"). O cadastro anonimizado nunca entra,
// nem com a situação "todos".
//
// reportFilterOptions: o que a tela precisa para montar os filtros sem depender de outras
// permissões (a Secretaria e a Coordenação abrem Relatórios só com reports.view): cursos e
// turmas no escopo da conta, disciplinas do curso, grupos ativos e alunos da turma, e o
// período letivo da turma com as etapas (atalhos "1º bimestre", "Período letivo").
const { adminCanAccessClass, adminCanAccessCourse, filterStudentsForAdmin } = require('../middlewares.js');
const { canReadStudentGrades } = require('./adminPermissions.js');
const { isClassClosed, normalizeTerm, termForClass } = require('./academicCalendar.js');
const { activeGroupsForClass } = require('./classGroups.js');
const { isCourseDeleted } = require('./contentAccess.js');
const { buildStudentReport } = require('./studentReport.js');
const { displayName, isAnonymizedStudent, isClosedStudentStatus, studentInClass } = require('./students.js');
const { compareOrdinal, compareText } = require('./textSearch.js');
const { formatCount, oneOf, query, str } = require('./inputSchema.js');
const { outOfScopeMessage } = require('./adminRoles.js');
const { reportFilterDefinition, resolveReportFilters } = require('./reports.js');

const REPORT_CARDS_ID = 'report-cards';
const REPORT_CARDS_MAX = 200;

// A consulta dos boletins com as regras de filtro dos relatórios.
const REPORT_CARDS_DEFINITION = reportFilterDefinition({
    id: REPORT_CARDS_ID,
    titulo: 'Boletins da turma',
    descricao: 'Um boletim por aluno, com as notas publicadas, a situação e a frequência, para imprimir ou salvar em PDF de uma vez.',
    filtros: { curso: 'obrigatorio', turma: 'obrigatorio', grupo: 'opcional', situacao: 'opcional' },
});

// Entrada do catálogo (GET /api/admin/reports): só para imprimir (os boletins não viram
// planilha: cada um é um documento).
const REPORT_CARDS_CATALOG_ENTRY = Object.freeze({
    id: REPORT_CARDS_ID,
    titulo: REPORT_CARDS_DEFINITION.titulo,
    descricao: REPORT_CARDS_DEFINITION.descricao,
    filtros: REPORT_CARDS_DEFINITION.filtros.map(filter => filter.id),
    obrigatorios: REPORT_CARDS_DEFINITION.filtros.filter(filter => filter.obrigatorio).map(filter => filter.id),
    formatos: ['imprimir'],
    tipo: 'boletins',
});

const REPORT_CARDS_QUERY_SCHEMA = query({
    courseId: str({ max: 100, label: 'curso' }),
    studentClass: str({ max: 100, label: 'turma' }),
    groupId: str({ max: 80, label: 'grupo' }),
    situacao: oneOf(['ativos', 'todos'], { label: 'situação' }),
});

const FILTER_OPTIONS_QUERY_SCHEMA = query({
    courseId: str({ max: 100, label: 'curso' }),
    studentClass: str({ max: 100, label: 'turma' }),
});

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function fail(status, error, field = null, code = null) {
    return { ok: false, status, error, ...(field ? { field } : {}), ...(code ? { code } : {}) };
}

// Boletins da turma. params é a query já conferida pelo REPORT_CARDS_QUERY_SCHEMA. Devolve
// { ok: true, definition, ctx, boletins, avisos, total } ou a falha { ok: false, status,
// error, field?, code?, total? }.
function buildReportCards(memory, { account, params = {}, hoje, now = Date.now(), fuso = '', issuedBy = 'Instrutor' } = {}) {
    const resolved = resolveReportFilters(memory, account, REPORT_CARDS_DEFINITION, params, { hoje, now, fuso });
    if (!resolved.ok) return resolved;
    const ctx = resolved.ctx;
    // O cadastro anonimizado não ganha boletim nem com "Todos (com os encerrados)": não há
    // mais a quem entregar, e a folha só mostraria 'Aluno anonimizado <ref>' e o e-mail
    // interno (a lista de alunos dos filtros também o deixa de fora). O aviso conta quantos.
    const daTurma = ctx.alunosDaTurma(ctx.turma);
    const alunos = daTurma.filter(student => !isAnonymizedStudent(student));
    const anonimizados = daTurma.length - alunos.length;
    const total = alunos.length;
    if (total > REPORT_CARDS_MAX) {
        return {
            ...fail(400, `A turma tem ${formatCount(total)} alunos e o máximo de boletins de uma vez é ${formatCount(REPORT_CARDS_MAX)}. Filtre por grupo.`, null, 'too_many_rows'),
            total,
        };
    }
    // Quem não lê nota (canReadStudentGrades) recebe o boletim sem as provas, como na
    // ficha; hoje o guarda (reports.view) já garante a leitura.
    const withGrades = canReadStudentGrades(account);
    const boletins = [];
    const avisos = [];
    alunos.forEach(student => {
        const built = buildStudentReport(memory, {
            student,
            courseId: String(ctx.turma.courseId || (ctx.course && ctx.course.id) || ''),
            studentClass: ctx.turma.name,
            withGrades,
            issuedBy,
            hoje,
        });
        if (built.ok) boletins.push(built.report);
        else avisos.push(`${displayName(student) || 'Um aluno'}: ${built.error}`);
    });
    // Sem nenhum aluno, o "Nenhum aluno..." vem primeiro: é o que explica por que nada sai
    // (a turma ou o grupo só com anonimizados dá os dois avisos, nessa ordem).
    if (!total) avisos.unshift(ctx.grupo ? 'Nenhum aluno neste grupo.' : 'Nenhum aluno nesta turma com os filtros escolhidos.');
    if (anonimizados) {
        avisos.push(anonimizados === 1
            ? '1 cadastro anonimizado ficou de fora (não há boletim de aluno anonimizado).'
            : `${formatCount(anonimizados)} cadastros anonimizados ficaram de fora (não há boletim de aluno anonimizado).`);
    }
    // report, ctx, output e total: o formato que reportAuditFields lê (report_printed).
    return { ok: true, report: REPORT_CARDS_DEFINITION, ctx, boletins, avisos, total: boletins.length, output: 'imprimir' };
}

// --------------------------------------------------------------- opções dos filtros
function courseName(course) {
    return text(course && course.name) || String((course && course.id) || '');
}

// Opções para os filtros da tela, no escopo da conta. Curso e turma pedidos que não
// existem ou estão fora do escopo respondem como nos relatórios (404 / 403).
function reportFilterOptions(memory, { account, params = {}, hoje = '' } = {}) {
    const courses = (Array.isArray(memory.courses) ? memory.courses : [])
        .filter(course => course && course.id && !isCourseDeleted(course) && adminCanAccessCourse(account, course.id));
    const classes = Array.isArray(memory.classes) ? memory.classes : [];
    const visibleClass = cls => cls && cls.name && adminCanAccessClass(account, cls.name, cls.courseId);
    const cursos = courses
        .filter(course => classes.some(cls => visibleClass(cls) && String(cls.courseId) === String(course.id)))
        .map(course => ({ id: String(course.id), nome: courseName(course) }))
        .sort((a, b) => compareText(a.nome, b.nome) || compareOrdinal(a.id, b.id));
    const out = { cursos, turmas: [], disciplinas: [], grupos: [], alunos: [], periodoLetivo: null, hoje };

    const courseId = text(params.courseId);
    if (!courseId) return { ok: true, opcoes: out };
    const course = courses.find(item => String(item.id) === courseId)
        || (Array.isArray(memory.courses) ? memory.courses : []).find(item => item && String(item.id) === courseId && !isCourseDeleted(item));
    if (!course) return fail(404, 'Curso não encontrado.', 'courseId');
    if (!adminCanAccessCourse(account, course.id)) return fail(403, outOfScopeMessage(account, 'O curso solicitado'), 'courseId');
    out.turmas = classes
        .filter(cls => visibleClass(cls) && String(cls.courseId) === courseId)
        .map(cls => ({ nome: cls.name, periodo: text(cls.period), encerrada: isClassClosed(cls) }))
        .sort((a, b) => compareText(a.nome, b.nome));
    out.disciplinas = (Array.isArray(course.disciplinas) ? course.disciplinas : [])
        .filter(item => item && text(item.id))
        .map(item => ({ id: text(item.id).toUpperCase(), nome: text(item.nome) || text(item.id) }));

    const studentClass = text(params.studentClass);
    if (!studentClass) return { ok: true, opcoes: out };
    const cls = classes.find(item => item && item.name === studentClass && String(item.courseId) === courseId);
    if (!cls) return fail(404, 'Turma não encontrada neste curso.', 'studentClass');
    if (!visibleClass(cls)) return fail(403, outOfScopeMessage(account, 'A turma solicitada'), 'studentClass');
    out.grupos = activeGroupsForClass(memory, cls)
        .map(group => ({ id: String(group.id), nome: text(group.nome) || 'Grupo sem nome' }))
        .sort((a, b) => compareText(a.nome, b.nome));
    out.alunos = filterStudentsForAdmin(Array.isArray(memory.students) ? memory.students : [], account)
        .filter(student => student && student.email && studentInClass(student, cls.name, cls.courseId) && !isAnonymizedStudent(student))
        .map(student => ({
            // O filtro de aluno vai pelo id; o cadastro sem id (de antes da migração, que
            // roda em todo boot) vai pelo e-mail.
            id: text(student.id) || null,
            ...(text(student.id) ? {} : { email: text(student.email).toLowerCase() }),
            nome: displayName(student) || 'Aluno sem nome',
            encerrado: isClosedStudentStatus(student.status),
        }))
        .sort((a, b) => compareText(a.nome, b.nome) || compareOrdinal(String(a.id || a.email), String(b.id || b.email)));
    const term = normalizeTerm(termForClass(memory, cls));
    out.periodoLetivo = term ? { nome: term.nome, inicio: term.inicio, fim: term.fim, etapas: term.etapas } : null;
    return { ok: true, opcoes: out };
}

module.exports = {
    FILTER_OPTIONS_QUERY_SCHEMA,
    REPORT_CARDS_CATALOG_ENTRY,
    REPORT_CARDS_DEFINITION,
    REPORT_CARDS_ID,
    REPORT_CARDS_MAX,
    REPORT_CARDS_QUERY_SCHEMA,
    buildReportCards,
    reportFilterOptions,
};
