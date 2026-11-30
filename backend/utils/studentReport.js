// Boletim de um aluno (fase 3, B6 / P2-S3; contrato modulos_unicos do plano e C6 do P4):
// buildStudentReport monta o boletim que GET /api/admin/student/report devolve, para ser
// lido também pelo aviso ao responsável (P5-S8), pelo boletim em lote (P4-S10) e pelo
// autoatendimento do aluno (P4-S13), sem copiar a conta. Extraído de routes/admin.js sem
// mudar a saída (teste de igualdade em test/backend/notas-sem-criterios-igual.test.js); o
// B6 acrescenta as etapas, a média final, a situação e a menção da conta única
// (gradebook.js + gradingRules.js), e buildStudentGradesSummary dá o mesmo resultado ao
// portal do aluno (GET /api/student/grades-summary, só notas publicadas).
//
// Quem chama confere antes quem pode ver o aluno (escopo da conta, sessão do aluno) e se a
// conta lê nota (withGrades: Professor auxiliar não lê, canReadStudentGrades).
const { filterStudentsForAdmin, filterSubmissionsForAdmin, findClassByNameAndCourse } = require('../middlewares.js');
const { effectiveStructure } = require('./classContent.js');
const attendanceUtil = require('./attendance.js');
const settingsUtil = require('./settings.js');
const studentIdentity = require('./studentIdentity.js');
const { effectiveBrandingFor } = require('./branding.js');
const {
    attendanceAllowanceFor,
    buildClassGradebook,
    buildStudentReportModules,
    classAttendanceByEmail,
    classGradingContext,
    formatMinimumGrade,
    gradeCriterionFor,
    resultSummary,
    scopeSubmissionsToContext,
} = require('./gradebook.js');

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function gradeScope(memory, courseId, studentClass) {
    return { courseId, studentClass, students: memory.students || [], classes: memory.classes || [] };
}

// Matrículas do aluno como { name, courseId } (formato antigo: turma em texto e curso no
// cadastro).
function memberships(student) {
    return (Array.isArray(student.classes) && student.classes.length ? student.classes : (student.studentClass ? [student.studentClass] : []))
        .map(item => typeof item === 'string'
            ? { name: item, courseId: String(student.courseId || '') }
            : { name: item?.name || item?.className || '', courseId: String(item?.courseId || student.courseId || '') })
        .filter(item => item.name);
}

// A matrícula do boletim: a do curso (e turma) pedidos; sem pedido, a primeira. Devolve
// { ok: true, cls, course, courseId, className, structure } ou { ok: false, status, error }.
function resolveReportContext(memory, student, { courseId = '', studentClass = '' } = {}) {
    const requestedCourseId = text(courseId);
    const requestedClass = text(studentClass);
    const list = memberships(student);
    const inCourse = item => !requestedCourseId || !item.courseId || item.courseId === requestedCourseId;
    let membership;
    if (requestedCourseId || requestedClass) {
        membership = list.find(item => inCourse(item) && (!requestedClass || item.name === requestedClass))
            || list.find(inCourse);
        if (!membership) return { ok: false, status: 400, error: 'O aluno não tem matrícula no curso selecionado.' };
    } else {
        membership = list[0] || { name: student.studentClass || '', courseId: '' };
    }
    const classes = memory.classes || [];
    const cls = findClassByNameAndCourse(classes, membership.name, membership.courseId || requestedCourseId)
        || classes.find(c => c.name === membership.name) || null;
    const resolvedCourseId = String((cls && cls.courseId) || membership.courseId || requestedCourseId || '');
    const course = (memory.courses || []).find(c => String(c.id) === resolvedCourseId) || null;
    const className = cls?.name || membership.name || '';
    const structure = effectiveStructure(resolvedCourseId, cls?.name)?.structure || course?.structure || [];
    return { ok: true, cls, course, courseId: resolvedCourseId, className, structure };
}

// Notas do aluno na turma pela conta única: as entregas dele no curso/turma (registro
// antigo completado) e, com publishedOnly, só as publicadas na conta (o boletim e o aluno
// veem só o publicado). Devolve { grading, contextSubmissions, report, attendanceRows,
// stats }.
function studentGradingData(memory, { email, course, cls, courseId, className, structure, withGrades = true, hoje = null }) {
    const attendanceIndex = classAttendanceByEmail(memory, { courseId, studentClass: cls ? cls.name : '' });
    const attendance = attendanceIndex.get(email) || { records: [], stats: attendanceUtil.computeAttendanceStats([]) };
    const grading = classGradingContext(memory, { course, cls, structure, hoje: hoje || settingsUtil.today(), attendance: attendanceIndex });
    const ownSubmissions = !withGrades ? [] : (memory.submissions || []).filter(s => s.student && String(s.student.email || '').toLowerCase() === email);
    const contextSubmissions = scopeSubmissionsToContext(ownSubmissions, gradeScope(memory, courseId, className));
    const report = !withGrades ? null : buildStudentReportModules({
        submissions: contextSubmissions.filter(s => s.gradePublished === true),
        allSubmissions: contextSubmissions,
        structure,
        evaluations: memory.evaluations || {},
        applications: memory.examApplications || [],
        grading,
        extraGroups: grading.providerGroups({ emails: [email], publishedOnly: true }),
        frequencia: attendance.stats,
    });
    return { grading, contextSubmissions, report, attendanceRows: attendance.records, stats: attendance.stats };
}

// Campos da conta única no boletim (B6): com critérios, as etapas, a média final, a
// situação e a menção; sem critérios (ou sem nota para quem não lê nota), vazios, e a média
// final é a média geral de sempre.
function gradingFields(report) {
    const resultado = report && report.resultado ? report.resultado : resultSummary(null);
    return {
        etapas: resultado.etapas,
        mediaFinal: report ? report.overallAverage : null,
        recuperacaoFinal: resultado.recuperacaoFinal,
        situacao: resultado.situacao,
        situacaoRotulo: resultado.situacaoRotulo,
        mencao: resultado.mencao,
        situacaoPorDisciplina: resultado.disciplinas,
        avisosNotas: resultado.avisos.map(entry => entry.texto),
    };
}

// Frequência por disciplina do boletim (e do autoatendimento do aluno, B18 / P4-S13): uma
// linha por disciplina com chamada lançada, com a carga horária, o professor, as aulas
// previstas e as faltas que ainda pode ter; a disciplina do curso ainda sem chamada
// lançada (começo do período) também entra, quando tem o que mostrar: carga horária ou
// aula prevista no período. Sem nenhum dos dois (curso antigo, sem período), o boletim
// fica como sempre foi. stats: computeAttendanceStats; allowance: attendanceAllowanceFor;
// extraIds (só o portal do aluno): disciplinas que entram com 0 de 0 mesmo sem nada disso
// (a que só tem falta abonada, que não conta).
function attendanceDisciplines(course, stats, allowance, extraIds = []) {
    const discById = {};
    ((course && course.disciplinas) || []).forEach(d => { if (d && d.id) discById[d.id] = d; });
    const disciplineRow = (id, value) => {
        const disciplina = discById[id] || null;
        return {
            id,
            name: (disciplina && disciplina.nome) || id || 'Sem disciplina',
            ...value,
            cargaHoraria: disciplina && Number.isInteger(disciplina.cargaHoraria) ? disciplina.cargaHoraria : null,
            professor: (disciplina && disciplina.professor) || '',
            ...allowance.disciplina(id, value.faltas),
        };
    };
    const disciplines = Object.entries(stats.porDisciplina).map(([id, value]) => disciplineRow(id, value));
    const listed = new Set(disciplines.map(item => item.id));
    const previstas = new Set(allowance.disciplinasPrevistas);
    ((course && course.disciplinas) || []).forEach(d => {
        if (!d || !d.id || listed.has(d.id)) return;
        if (!Number.isInteger(d.cargaHoraria) && !previstas.has(d.id)) return;
        listed.add(d.id);
        disciplines.push(disciplineRow(d.id, { presentes: 0, faltas: 0, total: 0, frequencia: null }));
    });
    extraIds.forEach(id => {
        const key = String(id === undefined || id === null ? '' : id);
        if (listed.has(key)) return;
        listed.add(key);
        disciplines.push(disciplineRow(key, { presentes: 0, faltas: 0, total: 0, frequencia: null }));
    });
    return disciplines;
}

// Boletim consolidado do aluno (provas por módulo + frequência por disciplina), pronto
// para a tela imprimir/salvar em PDF. Só notas publicadas entram na média. As notas usam
// a mesma consolidação da tela Resultados: cada aplicação da prova é um grupo com a regra
// escolhida pelo professor, e a média é a dos grupos (UXI-X1, FUN-X1); com os critérios
// do curso ligados, a média final ponderada por etapa (B6).
// options: { student (o cadastro), courseId, studentClass, withGrades, issuedBy, hoje }.
// Devolve { ok: true, report } ou { ok: false, status, error }.
function buildStudentReport(memory, { student, courseId = '', studentClass = '', withGrades = true, issuedBy = 'Instrutor', hoje = null } = {}) {
    if (!student) return { ok: false, status: 404, error: 'Aluno não encontrado.' };
    const email = String(student.email || '').trim().toLowerCase();
    const context = resolveReportContext(memory, student, { courseId, studentClass });
    if (!context.ok) return context;
    const { cls, course, className, structure } = context;
    const resolvedCourseId = context.courseId;

    // Conta que não lê nota (Professor auxiliar, canReadStudentGrades): o boletim vem sem
    // as provas (modules vazio, overallAverage null, gradesHidden: true); a frequência e o
    // progresso continuam.
    const data = studentGradingData(memory, { email, course, cls, courseId: resolvedCourseId, className, structure, withGrades, hoje });
    const { modules, overallAverage } = data.report || { modules: [], overallAverage: null };
    const { attendanceRows, stats } = data;
    // Aulas previstas no período letivo da turma e faltas que ainda pode ter (B5 / P2-S7,
    // C8 do P2): null sem período letivo; as faltas restantes, só com a frequência mínima
    // dos critérios do curso, e contando só as faltas de dentro das datas do período (a
    // frequência mostrada continua sendo a de todas as aulas lançadas).
    const allowance = attendanceAllowanceFor(memory, { course, cls, records: attendanceRows });
    const disciplines = attendanceDisciplines(course, stats, allowance);
    const progressMap = (memory.progress && memory.progress[email]) || {};
    const unitKeys = structure.flatMap(module => (module.units || module.items || []).map(unit => unit.apostilaKey).filter(Boolean));
    const completedUnits = unitKeys.filter(key => Array.isArray(progressMap[key]) ? progressMap[key].length > 0 : !!progressMap[key]).length;
    const school = (memory.schools || []).find(s => s.id === (course && course.schoolId)) || null;

    const report = {
        ...(withGrades ? {} : { gradesHidden: true }),
        generatedAt: Date.now(),
        institution: (school && (school.name || school.info?.tradeName)) || memory.branding?.displayName || memory.branding?.institutionName || 'IClass',
        // Boletim impresso: o aluno sem e-mail aparece com 'sem e-mail' (C1 / P4-S3).
        student: { name: student.name, nomeSocial: student.nomeSocial || '', email: studentIdentity.publicStudentEmail(student), matricula: student.matricula || '', status: student.status || '' },
        course: { id: resolvedCourseId, name: course?.name || resolvedCourseId || '' },
        className,
        period: cls?.period || student.period || '',
        modules,
        overallAverage,
        // Critério de nota da matrícula (C1 do P2): a nota em vermelho do boletim é a que
        // fica abaixo de criterio.mediaMinima (sem critérios, o padrão 6,0).
        criterio: gradeCriterionFor(memory, { courseId: resolvedCourseId, studentClass: className }),
        ...gradingFields(data.report),
        periodoLetivo: allowance.periodoLetivo,
        attendance: {
            frequency: stats.frequenciaGeral,
            presentes: stats.presentes,
            faltas: stats.faltasContam,
            totalAulas: stats.totalAulas,
            days: attendanceRows.length,
            disciplines,
            riskThreshold: attendanceUtil.effectiveAttendanceConfig(cls).limiarRiscoPct,
            aulasPrevistas: allowance.aulasPrevistas,
            frequenciaMinima: allowance.frequenciaMinima,
            faltasNoPeriodo: allowance.faltasNoPeriodo,
            faltasPermitidasRestantes: allowance.faltasPermitidasRestantes,
        },
        progress: { completedUnits, totalUnits: unitKeys.length },
        issuedBy,
        // Cabeçalho e rodapé do boletim impresso (printDocument, C5 do P4): a identidade da
        // escola do curso DESTE boletim (a mesma de GET /api/branding?courseId=) e o fuso
        // da escola (settings.timezone) para a data do rodapé. A tela não usa a identidade
        // do curso aberto no painel, que pode ser outro (ficha do aluno com outra matrícula).
        identidade: reportIdentity(memory, resolvedCourseId),
        fuso: settingsUtil.getSettings().timezone,
    };
    return { ok: true, report };
}

// Resumo de notas do aluno no portal (GET /api/student/grades-summary, B6; contratos C1 e
// C8 do P2): só o que já foi publicado, pela mesma conta do boletim. O aluno vê a média
// final, a situação ('Cursando' enquanto falta nota de etapa), a menção, as notas por etapa
// (com critérios) ou por módulo (sem eles), a frequência e as faltas que ainda pode ter.
// A tela não recalcula nada (D3 do P2).
// options: { email (o da sessão), course, cls, hoje }.
// Só o que o documento impresso usa da identidade efetiva (schoolFromBranding na tela).
function reportIdentity(memory, courseId) {
    const { effective } = effectiveBrandingFor(memory, { courseId });
    return {
        displayName: effective.displayName || '',
        schoolName: effective.schoolName || '',
        institution: effective.institution || {},
        logoLightUrl: effective.logoLightUrl || '',
        logoUrl: effective.logoUrl || '',
    };
}

function buildStudentGradesSummary(memory, { email, course = null, cls = null, hoje = null } = {}) {
    const mail = String(email || '').trim().toLowerCase();
    const courseId = String((cls && cls.courseId) || (course && course.id) || '');
    const className = cls ? cls.name : '';
    const structure = effectiveStructure(courseId, className)?.structure || course?.structure || [];
    const data = studentGradingData(memory, { email: mail, course, cls, courseId, className, structure, withGrades: true, hoje });
    const report = data.report;
    const resultado = report.resultado || resultSummary(null);
    const allowance = attendanceAllowanceFor(memory, { course, cls, records: data.attendanceRows });
    const ativo = data.grading.ativo;
    const etapaNome = new Map((resultado.etapas || []).map(etapa => [etapa.ordem, etapa.nome]));

    const itens = [];
    report.modules.forEach(module => module.exams.forEach(exam => {
        if (exam.arquivada) return;
        const item = data.grading.itemById.get(exam.examKey) || null;
        itens.push({
            id: exam.examKey,
            titulo: exam.title,
            origem: exam.origem || 'prova',
            // Tipo da avaliação manual ou, para o item de provedor, o rótulo dele ('Tarefa').
            tipo: exam.tipo || (item && item.tipoRotulo) || null,
            moduloId: module.id === '__outras__' ? null : module.id,
            modulo: module.name,
            disciplinaId: item ? item.disciplinaId : null,
            disciplina: item ? item.disciplinaNome : null,
            etapa: ativo ? (exam.etapa === undefined ? null : exam.etapa) : null,
            etapaNome: ativo && exam.etapa ? (etapaNome.get(exam.etapa) || null) : null,
            peso: ativo ? exam.peso : null,
            recuperacao: ativo && !!exam.recuperacaoDe,
            // De qual etapa é a recuperação ('etapa:N' ou 'final'): Minhas notas mostra a
            // avaliação dentro da etapa que ela recupera.
            recuperacaoDe: ativo && exam.recuperacaoDe ? exam.recuperacaoDe : null,
            foraDaMedia: (ativo && exam.fora === true) || exam.foraDaMedia === true,
            nota: exam.grade,
            publicada: exam.grade !== null,
        });
    }));

    return {
        courseId,
        studentClass: className,
        criterio: data.grading.criterio,
        regraAntiga: !ativo,
        etapas: resultado.etapas.map(etapa => ({ ordem: etapa.ordem, nome: etapa.nome, peso: etapa.peso, media: etapa.media, recuperacao: etapa.recuperacao, final: etapa.final, semNota: etapa.semNota })),
        modulos: report.modules.map(module => ({ id: module.id, nome: module.name, media: module.average })),
        itens,
        mediaFinal: report.overallAverage,
        recuperacaoFinal: resultado.recuperacaoFinal,
        situacao: resultado.situacao,
        situacaoRotulo: resultado.situacaoRotulo,
        mencao: resultado.mencao,
        situacaoPorDisciplina: resultado.disciplinas.map(item => ({ id: item.id, nome: item.nome, mediaFinal: item.mediaFinal, situacao: item.situacao, situacaoRotulo: item.situacaoRotulo, mencao: item.mencao })),
        // Avaliação que espera a correção do professor (B10, pendência da J2): a nota dela
        // ainda não entra e a situação final só sai depois; Minhas notas mostra o aviso. Os
        // outros avisos do cálculo são para o professor (plano da turma) e não vão ao aluno.
        aguardandoCorrecao: resultado.aguardandoCorrecao || 0,
        avisos: (resultado.avisos || []).filter(entry => entry && entry.codigo === 'aguardando_correcao').map(entry => entry.texto),
        frequencia: data.stats.frequenciaGeral,
        frequenciaMinima: allowance.frequenciaMinima,
        aulasPrevistas: allowance.aulasPrevistas,
        faltasPermitidasRestantes: allowance.faltasPermitidasRestantes,
        periodoLetivo: allowance.periodoLetivo,
        notasPublicadas: report.gradedCount,
        // "Média mínima para aprovação: 6,0" (a tela não formata a regra).
        mediaMinimaTexto: formatMinimumGrade(data.grading.criterio),
    };
}


// ------------------------------------------------------------ frequência do aluno
// Frequência no portal do aluno (GET /api/student/attendance, B18 / P4-S13, FUN-17): a
// mesma conta do boletim (as presenças da turma por classAttendanceByEmail, a frequência
// de computeAttendanceStats e as faltas que ainda pode ter de attendanceAllowanceFor), sem
// recalcular nada. Cada disciplina ganha 'justificadas' (as aulas de falta justificada com
// abono, que não contam) e a lista de dias com falta vai até 365 dias para trás, só com a
// data, as aulas (ordem, disciplina, situação, se conta como falta) e o tipo da
// justificativa com o abono: nunca o texto da justificativa, o comprovante, a observação
// do professor, o IP ou quem marcou.
const ATTENDANCE_DAYS_BACK = 365;
const JUSTIFICATION_LABELS = { atestado: 'Atestado', responsavel: 'Justificativa do responsável', declaracao: 'Declaração', outro: 'Outro motivo' };

function ymdMinusDays(ymd, days) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    if (!match) return '';
    const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - days * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
}

// options: { email (o da sessão), course, cls, hoje ('AAAA-MM-DD' no fuso da escola) }.
function buildStudentAttendance(memory, { email, course = null, cls = null, hoje = null } = {}) {
    const mail = String(email || '').trim().toLowerCase();
    const courseId = String((cls && cls.courseId) || (course && course.id) || '');
    const className = cls ? String(cls.name || '') : '';
    const today = hoje || settingsUtil.today();
    const index = classAttendanceByEmail(memory, { courseId, studentClass: className });
    const entry = index.get(mail) || { records: [], stats: attendanceUtil.computeAttendanceStats([]) };
    const records = entry.records;
    const stats = entry.stats;
    const allowance = attendanceAllowanceFor(memory, { course, cls, records });
    const nomes = new Map();

    // Aulas justificadas com abono (fora da conta), por disciplina.
    const abonadas = {};
    let totalAbonadas = 0;
    records.forEach(rec => {
        const just = rec && rec.justificativa && typeof rec.justificativa === 'object' ? rec.justificativa : null;
        attendanceUtil.recordAulas(rec).forEach(aula => {
            if (String((aula && aula.status) || '').toLowerCase() !== 'justificada' || attendanceUtil.aulaCountsAsFalta(aula, just)) return;
            const id = String((aula && aula.disciplinaId) || '');
            abonadas[id] = (abonadas[id] || 0) + 1;
            totalAbonadas += 1;
        });
    });

    // Disciplina só com aula abonada (nada que conte) também aparece, com 0 de 0.
    const rows = attendanceDisciplines(course, stats, allowance, Object.keys(abonadas));
    rows.forEach(row => nomes.set(row.id, row.name));
    ((course && course.disciplinas) || []).forEach(d => { if (d && d.id && !nomes.has(d.id)) nomes.set(d.id, d.nome || d.id); });
    const disciplineName = id => nomes.get(id) || (id ? id : 'Sem disciplina');

    const porDisciplina = rows.map(row => ({
        id: row.id,
        nome: row.name,
        aulas: row.total,
        presencas: row.presentes,
        faltas: row.faltas,
        justificadas: abonadas[row.id] || 0,
        frequencia: row.frequencia,
        cargaHoraria: row.cargaHoraria,
        aulasPrevistas: row.aulasPrevistas,
        faltasPermitidasRestantes: row.faltasPermitidasRestantes,
    }));

    const desde = ymdMinusDays(today, ATTENDANCE_DAYS_BACK);
    const faltas = [];
    records.forEach(rec => {
        const date = rec && typeof rec.date === 'string' ? rec.date : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (desde && date < desde)) return;
        const just = rec.justificativa && typeof rec.justificativa === 'object' ? rec.justificativa : null;
        const aulas = attendanceUtil.recordAulas(rec)
            .map(aula => ({ aula, status: String((aula && aula.status) || '').toLowerCase() }))
            .filter(({ status }) => status === 'falta' || status === 'justificada')
            .map(({ aula, status }) => {
                const id = String((aula && aula.disciplinaId) || '');
                return {
                    ordem: Number(aula && aula.ordem) || 1,
                    disciplinaId: id || null,
                    disciplina: disciplineName(id),
                    status,
                    contaComoFalta: attendanceUtil.aulaCountsAsFalta(aula, just),
                };
            })
            .sort((a, b) => a.ordem - b.ordem);
        if (!aulas.length) return;
        const tipo = just && attendanceUtil.JUST_TIPOS.includes(String(just.tipo)) ? String(just.tipo) : (just ? 'outro' : null);
        faltas.push({
            date,
            // Falta da presença automática pelo acesso (origem 'login'): a hora do acesso
            // marcou as aulas que já tinham começado, e a chamada do professor ainda não
            // veio (quando vem, o registro 'chamada' toma o lugar dele no dedupeByDate). Ela
            // conta como no boletim, mas a tela diz que o professor ainda confere.
            automatica: rec.origin === 'login',
            aulas,
            justificativa: just && aulas.some(aula => aula.status === 'justificada')
                ? { tipo, tipoRotulo: JUSTIFICATION_LABELS[tipo] || JUSTIFICATION_LABELS.outro, abonado: just.abonado === true }
                : null,
        });
    });
    faltas.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    // Aulas que contam como falta só pela presença automática do acesso (sem a chamada do
    // professor), em todo o período: a tela avisa que podem mudar.
    let faltasAutomaticas = 0;
    records.forEach(rec => {
        if (!rec || rec.origin !== 'login' || attendanceUtil.isIgnoredNonSchoolRecord(rec)) return;
        const just = rec.justificativa && typeof rec.justificativa === 'object' ? rec.justificativa : null;
        attendanceUtil.recordAulas(rec).forEach(aula => {
            const status = String((aula && aula.status) || '').toLowerCase();
            if (status === 'falta' || (status === 'justificada' && attendanceUtil.aulaCountsAsFalta(aula, just))) faltasAutomaticas += 1;
        });
    });

    const config = attendanceUtil.effectiveAttendanceConfig(cls);
    const limite = allowance.frequenciaMinima !== null && allowance.frequenciaMinima !== undefined ? allowance.frequenciaMinima : config.limiarRiscoPct;
    return {
        courseId,
        studentClass: className,
        frequencia: stats.frequenciaGeral,
        // Frequência mínima dos critérios do curso; sem critérios, o limite de risco da turma.
        limite: Number.isFinite(Number(limite)) && limite !== null ? Number(limite) : null,
        limiteOrigem: allowance.frequenciaMinima !== null && allowance.frequenciaMinima !== undefined ? 'criterios' : 'turma',
        abaixoDoLimite: stats.frequenciaGeral !== null && limite !== null && Number.isFinite(Number(limite)) && stats.frequenciaGeral < Number(limite),
        aulas: stats.totalAulas,
        presencas: stats.presentes,
        faltasTotal: stats.faltasContam,
        justificadas: totalAbonadas,
        faltasAutomaticas,
        aulasPrevistas: allowance.aulasPrevistas,
        faltasPermitidasRestantes: allowance.faltasPermitidasRestantes,
        periodoLetivo: allowance.periodoLetivo,
        porDisciplina,
        faltas,
        faltasDesde: desde || null,
        // Fuso da escola para a data do rodapé do boletim impresso (printDocument, C5 do P4).
        fuso: settingsUtil.getSettings().timezone || null,
    };
}

// O aluno está matriculado na turma (formato antigo: turma em texto e curso no cadastro);
// matrícula sem curso vale para o curso pedido. A mesma regra do quadro de sempre.
function classMember(student, className, courseId) {
    const raw = student && Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student && student.studentClass ? [student.studentClass] : []);
    const fallbackCourseId = String(student && (student.courseId || student.currentCourseId) || '').trim();
    const expectedCourseId = String(courseId || '').trim();
    return raw.some(entry => {
        const entryName = String(typeof entry === 'string' ? entry : entry && (entry.name || entry.className) || '').trim();
        if (entryName !== className) return false;
        const entryCourseId = String(typeof entry === 'object' && entry ? entry.courseId || fallbackCourseId : fallbackCourseId).trim();
        return !expectedCourseId || !entryCourseId || entryCourseId === expectedCourseId;
    });
}

// Quadro de notas da turma (UXI-01, FUN-06) como a conta o vê: os alunos e as entregas do
// escopo dela, com a mesma consolidação da tela Resultados e o contexto de notas da turma
// (avaliações manuais, provedores e, com os critérios do curso, etapas, média final,
// situação e menção). Uma conta só para GET /api/admin/gradebook e para o relatório
// "Notas da turma" (B13 / P4-S9, utils/reportDefinitions.js). Quem chama confere antes a
// turma e o escopo. options: { account, cls, course, hoje }.
function buildScopedClassGradebook(memory, { account, cls, course = null, hoje = null } = {}) {
    const courseId = String((cls && cls.courseId) || (course && course.id) || '');
    const studentClass = String((cls && cls.name) || '');
    const structure = effectiveStructure(courseId, studentClass)?.structure || course?.structure || [];
    const submissions = scopeSubmissionsToContext(filterSubmissionsForAdmin(memory.submissions || [], account), gradeScope(memory, courseId, studentClass));
    const students = filterStudentsForAdmin(memory.students || [], account)
        .filter(student => classMember(student, studentClass, courseId));
    const grading = classGradingContext(memory, { course, cls, structure, hoje: hoje || settingsUtil.today() });
    return buildClassGradebook({
        students,
        submissions,
        structure,
        evaluations: memory.evaluations || {},
        applications: memory.examApplications || [],
        grading,
    });
}

module.exports = {
    attendanceDisciplines,
    buildStudentAttendance,
    buildScopedClassGradebook,
    buildStudentGradesSummary,
    buildStudentReport,
    reportIdentity,
    resolveReportContext,
};
