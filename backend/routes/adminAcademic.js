// Calendário acadêmico no painel (fase 3, grupo P2; B3 / P2-S5, FUN-15): dias não
// letivos (feriado, recesso, ponto facultativo, evento escolar) e a agenda da turma em
// .ics. As próximas subetapas da trilha B acrescentam aqui período letivo e encerrar turma
// (D20 do P2: rotas novas fora de admin.js). Critérios de avaliação, plano da turma e
// avaliações manuais (B6 / P2-S3) ficam em adminGrading.js, registrados neste router.
//
// Rotas (a guarda de /api/admin pede page.forum, a mesma do Calendário; o escopo do dia
// é decidido aqui):
// - GET  /api/admin/calendar/non-school-days?from=&to=&courseId=&studentClass=
//   { dias: [...com podeAlterar], tipos, escopos, podeAdicionarFeriadosNacionais,
//   contexto }. Com curso (e turma), os dias que valem para aquele contexto (instituição,
//   escola do curso, curso e turma) e contexto { courseId, studentClass, schoolId,
//   escolaNome } (a escola do curso, que o formulário do Calendário manda no dia de
//   escopo 'escola'; curso sem escola não oferece esse escopo, nem o pedido sem turma o
//   de turma); sem curso, os do escopo da conta e contexto null. A conta só de consulta
//   (Coordenação) recebe escopos vazios e podeAlterar false (B7 / P2-S6).
// - GET  /api/admin/calendar/non-school-days/national-holidays?ano=
//   os feriados nacionais do ano (academicCalendar.nationalHolidays) com jaCadastrado.
// - POST /api/admin/calendar/non-school-days/create, /update e /delete.
// - POST /api/admin/calendar/non-school-days/national-holidays { ano, incluir? }: cria os
//   que ainda não existem (idempotente pela data, pelo nome e pelo escopo instituição).
// - GET  /api/admin/calendar/ics?courseId=&studentClass=: a agenda da turma (eventos do
//   calendário e dias não letivos) em text/calendar.
// - Períodos letivos (B5 / P2-S7, FUN-05; permissão page.dashboard para ler e
//   classes.manage para gravar, pela guarda de /api/admin):
//   GET  /api/admin/academic/terms: { periodos, escolas, podeCriar }, do início mais novo
//   para o mais antigo, cada um com as turmas ligadas que a conta enxerga e podeAlterar;
//   POST /api/admin/academic/terms/create { nome, inicio, fim, schoolId?, etapas? },
//   /update { id, ...os mesmos (o que não vier fica como está) }, /close { id } e
//   /reopen { id, reason }. A turma liga ao período por classes[].periodoLetivoId em
//   class/create e class/update (routes/adminClasses.js, com resolveClassTermInput daqui).
//   Encerrar o período não encerra turma nem muda nota (o encerramento da turma é do
//   B10): o período encerrado não recebe turma nova nem muda de data até reabrir, e
//   reabrir pede motivo. Nada é apagado. Gravação parcial (academicTerms e auditLogs) e
//   auditoria academic_term_created/updated/closed/reopened.
//
// Quem cadastra cada escopo: 'instituicao' o administrador ou quem tem "Gerenciar
// turmas" (classes.manage); 'escola' o administrador, quem tem classes.manage e a
// Secretaria, para as escolas do escopo dela; 'curso' o administrador e quem tem o curso
// no escopo com classes.manage, course.manage ou escopo de escola; 'turma' quem tem a
// turma no escopo (o professor dela). Alterar e excluir pedem o mesmo do escopo de antes e
// do de depois.
//
// Presença do login nos dias cobertos (D13 do P2): cadastrar, alterar ou excluir o dia põe
// ou tira a marca naoLetivoId desses registros (academicCalendar.syncNonSchoolDayMarks,
// só nas datas do dia), e a frequência passa a ignorá-los ou a contá-los de novo. Nenhum
// registro é apagado; a chamada e a marcação individual nunca são marcadas; turma
// encerrada não muda. As quatro rotas que gravam chamam o portão da turma encerrada
// (assertClassOpen): o dia de uma turma passa com a turma dele; o de
// curso, escola ou instituição e os feriados nacionais passam sem turma (dayClass dá null:
// valem para muitas turmas, um feriado não é recusado por uma delas, e a encerrada só
// fica de fora da marca). A gravação é parcial: nonSchoolDays, auditLogs e, em attendance
// (coleção que só cresce), as linhas que mudaram (changed).
const express = require('express');
const crypto = require('crypto');
const db = require('../database.js');
const {
    validateAdmin,
    adminCanAccessClass,
    adminCanAccessCourse,
    adminCanAccessSchool,
    adminCanAccessStudent,
    adminAllowedCourseIds,
    adminAllowedSchoolIds,
    findClassByNameAndCourse,
} = require('../middlewares.js');
const { isFullAdmin, isReadOnlyAccount, accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { canAccessAdminPermission } = require('../utils/adminPermissions.js');
const { recordAudit } = require('../utils/audit.js');
const { body, str, int, list, oneOf, shape } = require('../utils/inputSchema.js');
const settingsUtil = require('../utils/settings.js');
const academicCalendar = require('../utils/academicCalendar.js');
const { nonSchoolDayCalendarItems } = require('../utils/calendarFeed.js');
const { buildIcs, icsFileName, calendarEventToIcs } = require('../utils/icsCalendar.js');
const { registerGradingRoutes, classGradebookFor, structureFor } = require('./adminGrading.js');
const gradingRules = require('../utils/gradingRules.js');
const { buildGradeGroups } = require('../utils/gradebook.js');
const { openReviewRequest } = require('../utils/examReviewRequests.js');
const { integrityDecision, isArchived, isAwaitingCorrection, normalizeScore } = require('../utils/submissionAttempts.js');
const { isAnonymizedStudent, normalizeEmail } = require('../utils/students.js');
const { ACTIVE_APPLICATION_STATUSES } = require('../utils/examApplications.js');
const { applicationAgenda, formatWhen } = require('../utils/examSchedule.js');
const { gradingQueueSummary } = require('../utils/assignments.js');

const {
    NON_SCHOOL_DAY_TYPES,
    NON_SCHOOL_DAY_TYPE_LABELS,
    NON_SCHOOL_DAY_SCOPES,
    NON_SCHOOL_DAY_SCOPE_LABELS,
    MAX_NON_SCHOOL_DAY_SPAN,
} = academicCalendar;

const NAME_MAX = 80;
const ID_FIELD = { max: 120, label: 'identificador' };

const DAY_FIELDS = {
    inicio: str({ max: 10, label: 'data de início' }),
    fim: str({ max: 10, nullable: true, label: 'data de fim' }),
    tipo: oneOf(NON_SCHOOL_DAY_TYPES, { label: 'tipo' }),
    nome: str({ max: NAME_MAX, label: 'nome' }),
    escopo: oneOf(NON_SCHOOL_DAY_SCOPES, { label: 'para quem vale' }),
    schoolId: str({ max: 120, nullable: true, label: 'escola' }),
    courseId: str({ max: 120, nullable: true, label: 'curso' }),
    studentClass: str({ max: 120, nullable: true, label: 'turma' }),
};

const SCHEMAS = {
    create: body(DAY_FIELDS),
    update: body({ id: str({ ...ID_FIELD, required: true }), ...DAY_FIELDS }),
    remove: body({ id: str({ ...ID_FIELD, required: true }) }),
    nationalHolidays: body({
        ano: int({ min: 2020, max: 2100, coerce: true, required: true, label: 'ano' }),
        incluir: list(str({ max: 40, label: 'feriado' }), { max: 20, nullable: true, label: 'feriados escolhidos' }),
    }),
};

const TERM_STAGE = shape({
    ordem: int({ min: 1, max: academicCalendar.MAX_TERM_STAGES, coerce: true, nullable: true, label: 'número da etapa' }),
    nome: str({ max: 40, nullable: true, label: 'nome da etapa' }),
    inicio: str({ max: 10, nullable: true, label: 'início da etapa' }),
    fim: str({ max: 10, nullable: true, label: 'fim da etapa' }),
}, { label: 'etapa' });

const TERM_FIELDS = {
    nome: str({ max: 80, label: 'nome do período letivo' }),
    inicio: str({ max: 10, label: 'data de início' }),
    fim: str({ max: 10, label: 'data de fim' }),
    schoolId: str({ max: 120, nullable: true, label: 'escola' }),
    etapas: list(TERM_STAGE, { max: academicCalendar.MAX_TERM_STAGES, nullable: true, label: 'etapas' }),
};

const TERM_SCHEMAS = {
    create: body(TERM_FIELDS),
    update: body({ id: str({ ...ID_FIELD, required: true }), ...TERM_FIELDS }),
    close: body({ id: str({ ...ID_FIELD, required: true }), reason: str({ max: 500, nullable: true, label: 'motivo' }) }),
    reopen: body({ id: str({ ...ID_FIELD, required: true }), reason: str({ max: 500, nullable: true, label: 'motivo' }) }),
};

// Encerrar e reabrir a turma (B10 / P2-S9): a turma é curso + nome; encerrar pede a palavra
// ENCERRAR digitada (confirm) e aceita um motivo; reabrir pede o motivo.
const CLASS_CLOSURE_SCHEMAS = {
    close: body({
        courseId: str({ ...ID_FIELD, required: true, label: 'curso' }),
        name: str({ max: 120, required: true, label: 'turma' }),
        confirm: str({ max: 20, nullable: true, label: 'confirmação' }),
        reason: str({ max: 500, nullable: true, label: 'motivo' }),
    }),
    reopen: body({
        courseId: str({ ...ID_FIELD, required: true, label: 'curso' }),
        name: str({ max: 120, required: true, label: 'turma' }),
        reason: str({ max: 500, nullable: true, label: 'motivo' }),
    }),
};
const CLOSE_CONFIRM_WORD = 'ENCERRAR';

const randomHex = () => crypto.randomBytes(3).toString('hex');
const newTermId = () => `per_${Date.now()}_${randomHex()}`;
const newDayId = () => `nl_${Date.now()}_${randomHex()}`;
const text = value => String(value === undefined || value === null ? '' : value).trim();
const lowerName = value => text(value).normalize('NFC').toLocaleLowerCase('pt-BR');

function actorEmail(account) {
    return String((account && account.email) || 'admin').trim().toLowerCase();
}

// --- quem pode o quê --------------------------------------------------------------------

function canManageInstitution(account) {
    return isFullAdmin(account) || canAccessAdminPermission(account, 'classes.manage');
}

// A conta pode cadastrar, alterar ou excluir um dia com este escopo e este alvo?
function canManageDay(account, day) {
    if (!day) return false;
    if (isFullAdmin(account)) return true;
    switch (day.escopo) {
        case 'instituicao':
            return canManageInstitution(account);
        case 'escola':
            return !!day.schoolId && adminCanAccessSchool(account, day.schoolId)
                && (canAccessAdminPermission(account, 'classes.manage') || accountScopeKind(account) === 'escolas');
        case 'curso':
            return !!day.courseId && adminCanAccessCourse(account, day.courseId)
                && (canAccessAdminPermission(account, 'classes.manage')
                    || canAccessAdminPermission(account, 'course.manage')
                    || accountScopeKind(account) === 'escolas');
        case 'turma':
            return !!day.studentClass && adminCanAccessClass(account, day.studentClass, day.courseId);
        default:
            return false;
    }
}

// A conta vê o dia (lista sem contexto)?
function canSeeDay(account, day) {
    if (!day) return false;
    if (accountScopeKind(account) === 'tudo' || day.escopo === 'instituicao') return true;
    if (day.escopo === 'escola') return adminAllowedSchoolIds(account).has(day.schoolId);
    if (day.escopo === 'curso') return adminAllowedCourseIds(account).has(day.courseId);
    if (day.escopo === 'turma') return adminCanAccessClass(account, day.studentClass, day.courseId);
    return false;
}

// O evento do calendário (announcements com kind 'calendar') está no escopo da conta? A
// mesma regra do calendário do painel (_annInScope em routes/adminAnnouncements.js): o evento de turma
// só para quem tem a turma; o de curso para quem tem o curso.
function calendarEventInScope(account, item) {
    if (!item) return false;
    if (accountScopeKind(account) === 'tudo') return true;
    if (item.target === 'todos') return true;
    if (item.target === 'turma') return adminCanAccessClass(account, item.targetValue, item.courseId);
    // Evento para um grupo (P5-S5): a turma do grupo.
    if (item.target === 'grupo') return !!item.studentClass && adminCanAccessClass(account, item.studentClass, item.courseId);
    if (item.target === 'curso') return adminAllowedCourseIds(account).has(String(item.courseId || item.targetValue));
    if (item.target === 'aluno') {
        const email = String(item.targetValue || '').toLowerCase();
        const student = (db.memory.students || []).find(entry => entry && String(entry.email || '').toLowerCase() === email);
        return !!student && adminCanAccessStudent(account, student);
    }
    return false;
}

// Os escopos que a conta pode usar no formulário, para a tela oferecer só esses.
function scopesFor(account, { courseId, studentClass, schoolId } = {}) {
    return NON_SCHOOL_DAY_SCOPES.filter(escopo => canManageDay(account, {
        escopo,
        schoolId: schoolId || '',
        courseId: courseId || '',
        studentClass: studentClass || '',
    }));
}

// --- validação do formulário -------------------------------------------------------------

function fieldError(res, error, field, status = 400) {
    return res.status(status).json({ success: false, error, field });
}

// Lê o dia do corpo (já conferido pelo schema). Devolve { day } ou { error, field }.
function readDayInput(input) {
    const inicio = text(input.inicio);
    if (!inicio) return { error: 'Informe a data do dia não letivo.', field: 'inicio' };
    if (!academicCalendar.isValidDate(inicio)) return { error: 'Data inválida. Informe uma data real no formato AAAA-MM-DD.', field: 'inicio' };
    const fim = text(input.fim) || inicio;
    if (!academicCalendar.isValidDate(fim)) return { error: 'Data de fim inválida. Informe uma data real no formato AAAA-MM-DD.', field: 'fim' };
    if (fim < inicio) return { error: 'A data de fim não pode ser antes da data de início.', field: 'fim' };
    if (academicCalendar.spanDays(inicio, fim) > MAX_NON_SCHOOL_DAY_SPAN) {
        return { error: `Um dia não letivo cobre no máximo ${MAX_NON_SCHOOL_DAY_SPAN} dias. Para um período maior, cadastre mais de um.`, field: 'fim' };
    }
    const nome = text(input.nome);
    if (!nome) return { error: 'Informe o nome (por exemplo: Proclamação da República).', field: 'nome' };
    const tipo = text(input.tipo) || 'feriado';
    const escopo = text(input.escopo);
    if (!escopo) return { error: 'Escolha para quem o dia vale (turma, curso, escola ou instituição).', field: 'escopo' };
    const day = { inicio, fim, tipo, nome, escopo };
    if (escopo === 'escola') {
        const schoolId = text(input.schoolId);
        if (!schoolId) return { error: 'Escolha a escola.', field: 'schoolId' };
        if (!(db.memory.schools || []).some(school => school && String(school.id) === schoolId)) return { error: 'Escola não encontrada.', field: 'schoolId' };
        day.schoolId = schoolId;
    }
    if (escopo === 'curso' || escopo === 'turma') {
        const courseId = text(input.courseId);
        if (!courseId) return { error: 'Escolha o curso.', field: 'courseId' };
        if (!(db.memory.courses || []).some(course => course && String(course.id) === courseId)) return { error: 'Curso não encontrado.', field: 'courseId' };
        day.courseId = courseId;
    }
    if (escopo === 'turma') {
        const studentClass = text(input.studentClass);
        if (!studentClass) return { error: 'Escolha a turma.', field: 'studentClass' };
        if (!findClassByNameAndCourse(db.memory.classes || [], studentClass, day.courseId)) return { error: 'Turma não encontrada neste curso.', field: 'studentClass' };
        day.studentClass = studentClass;
    }
    return { day };
}

function sameTarget(a, b) {
    return a.escopo === b.escopo
        && text(a.schoolId) === text(b.schoolId)
        && text(a.courseId) === text(b.courseId)
        && text(a.studentClass) === text(b.studentClass);
}

function findDuplicate(day, ignoreId) {
    return (db.memory.nonSchoolDays || []).find(item => item && item.id !== ignoreId
        && text(item.inicio) === day.inicio
        && (text(item.fim) || text(item.inicio)) === day.fim
        && lowerName(item.nome) === lowerName(day.nome)
        && sameTarget(item, day));
}

// Registro gravado: só os campos do escopo (nada de schoolId num dia de turma).
function storedDay(day, base) {
    const out = {
        id: base.id,
        schemaVersion: 1,
        inicio: day.inicio,
        fim: day.fim,
        tipo: day.tipo,
        nome: day.nome,
        escopo: day.escopo,
    };
    if (day.escopo === 'escola') out.schoolId = day.schoolId;
    if (day.escopo === 'curso' || day.escopo === 'turma') out.courseId = day.courseId;
    if (day.escopo === 'turma') out.studentClass = day.studentClass;
    out.origem = base.origem || 'manual';
    out.criadoEm = base.criadoEm;
    out.criadoPor = base.criadoPor;
    out.atualizadoEm = base.atualizadoEm;
    if (base.atualizadoPor) out.atualizadoPor = base.atualizadoPor;
    return out;
}

// Dia para a resposta: o normalizado (leitura tolerante), com os rótulos e podeAlterar.
function dayView(account, raw) {
    const day = academicCalendar.normalizeNonSchoolDay(raw);
    if (!day) return null;
    return {
        ...day,
        tipoRotulo: NON_SCHOOL_DAY_TYPE_LABELS[day.tipo] || NON_SCHOOL_DAY_TYPE_LABELS.outro,
        escopoRotulo: NON_SCHOOL_DAY_SCOPE_LABELS[day.escopo],
        origem: raw.origem === 'feriados_nacionais' ? 'feriados_nacionais' : 'manual',
        criadoEm: raw.criadoEm || null,
        criadoPor: raw.criadoPor || null,
        atualizadoEm: raw.atualizadoEm || null,
        // A conta só de consulta (Coordenação) nunca altera, mesmo com o dia no escopo dela.
        podeAlterar: !isReadOnlyAccount(account) && canManageDay(account, day),
    };
}

// Escopo e alvo do dia para a auditoria (curso e turma ficam na entrada, para a ficha da
// turma e o filtro da Auditoria acharem).
function auditTarget(day) {
    const out = {};
    if (day && day.courseId) out.courseId = day.courseId;
    if (day && day.studentClass) out.studentClass = day.studentClass;
    return out;
}

// Turma do dia de escopo 'turma', para o portão da turma encerrada (X4 do plano:
// assertClassOpen), ou null. O dia de curso, escola ou instituição
// vale para muitas turmas e não passa pelo portão (um feriado não pode ser recusado por
// uma turma encerrada): a turma encerrada só fica de fora da marca
// (syncNonSchoolDayMarks olha isClassClosed).
function dayClass(day) {
    if (!day || day.escopo !== 'turma') return null;
    return findClassByNameAndCourse(db.memory.classes || [], day.studentClass, day.courseId);
}

function saveWithMarks(marks) {
    const options = { only: ['nonSchoolDays', 'auditLogs'] };
    if (marks && marks.changedIds.length) options.changed = { attendance: marks.changedIds };
    return db.save(options);
}

// Os campos que definem o dia (sem datas de gravação nem autor).
function dayKey(day) {
    return JSON.stringify(['inicio', 'fim', 'tipo', 'nome', 'escopo', 'schoolId', 'courseId', 'studentClass'].map(field => text(day && day[field])));
}

// --- períodos letivos (B5 / P2-S7) -----------------------------------------------------

// Escola do curso (curso antigo sem escola é da escola padrão, como no duplicar curso).
function courseSchoolId(course) {
    return text(course && course.schoolId) || 'escola_default';
}

function termsList() {
    if (!Array.isArray(db.memory.academicTerms)) db.memory.academicTerms = [];
    return db.memory.academicTerms;
}

// As turmas ligadas ao período (todas, sem olhar o escopo de quem pede).
function termClasses(termId) {
    const id = text(termId);
    return (db.memory.classes || []).filter(cls => cls && text(cls.periodoLetivoId) === id);
}

// A conta enxerga o período? O da instituição, todos; o de uma escola, quem tem a escola.
function canSeeTerm(account, term) {
    if (!term) return false;
    if (accountScopeKind(account) === 'tudo' || !term.schoolId) return true;
    return adminCanAccessSchool(account, term.schoolId);
}

// A conta pode alterar, encerrar e reabrir o período? O administrador sempre; os outros,
// com classes.manage (a guarda já pede para gravar; aqui vale também para o podeAlterar
// da lista), quando a escola do período é do escopo deles e todas as turmas ligadas
// também (mudar a data muda a Chamada dessas turmas).
function canManageTerm(account, term) {
    if (!term) return false;
    if (isFullAdmin(account)) return true;
    if (isReadOnlyAccount(account) || !canAccessAdminPermission(account, 'classes.manage')) return false;
    if (accountScopeKind(account) === 'tudo') return true;
    if (term.schoolId && !adminCanAccessSchool(account, term.schoolId)) return false;
    return termClasses(term.id).every(cls => adminCanAccessClass(account, cls.name, cls.courseId));
}

// Escola escolhida no formulário: null (toda a instituição) ou uma escola que existe e é do
// escopo da conta. Devolve { schoolId } ou { error, field, status }.
function readTermSchool(account, value) {
    const schoolId = text(value);
    if (!schoolId) return { schoolId: null };
    if (!(db.memory.schools || []).some(school => school && String(school.id) === schoolId)) {
        return { error: 'Escola não encontrada.', field: 'schoolId', status: 400 };
    }
    if (!isFullAdmin(account) && !adminCanAccessSchool(account, schoolId)) {
        return { error: 'A escola escolhida não está no escopo da sua conta.', field: 'schoolId', status: 403 };
    }
    return { schoolId };
}

function schoolName(schoolId) {
    if (!schoolId) return null;
    const school = (db.memory.schools || []).find(item => item && String(item.id) === String(schoolId));
    return school ? (school.name || school.info?.tradeName || school.id) : schoolId;
}

function findTermDuplicate(nome, schoolId, ignoreId) {
    return termsList().find(item => {
        if (!item || item.id === ignoreId) return false;
        return lowerName(item.nome) === lowerName(nome) && (text(item.schoolId) || null) === (schoolId || null);
    });
}

// Registro gravado do período: só os campos do formato, na mesma ordem sempre.
function storedTerm(fields, base) {
    const out = {
        id: base.id,
        schemaVersion: 1,
        nome: fields.nome,
        inicio: fields.inicio,
        fim: fields.fim,
        schoolId: fields.schoolId || null,
        etapas: fields.etapas.map(stage => ({ ordem: stage.ordem, nome: stage.nome, inicio: stage.inicio, fim: stage.fim })),
        situacao: base.situacao === 'encerrado' ? 'encerrado' : 'aberto',
        criadoEm: base.criadoEm,
        criadoPor: base.criadoPor,
        atualizadoEm: base.atualizadoEm,
    };
    ['atualizadoPor', 'encerradoEm', 'encerradoPor', 'reabertoEm', 'reabertoPor'].forEach(field => {
        if (base[field]) out[field] = base[field];
    });
    return out;
}

// Os campos que definem o período (sem datas de gravação nem autor).
function termKey(term) {
    return JSON.stringify([text(term.nome), text(term.inicio), text(term.fim), text(term.schoolId) || null,
        (term.etapas || []).map(stage => [stage.ordem, text(stage.nome), text(stage.inicio), text(stage.fim)])]);
}

function classLabel(cls) {
    const course = (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId));
    return { courseId: String(cls.courseId || ''), courseName: (course && course.name) || String(cls.courseId || ''), name: cls.name };
}

// Período para a resposta: o normalizado, com rótulos, as turmas ligadas que a conta vê,
// o total ligado e podeAlterar.
function termView(account, raw) {
    const term = academicCalendar.normalizeTerm(raw);
    if (!term) return null;
    const linked = termClasses(term.id);
    return {
        ...term,
        situacaoRotulo: academicCalendar.TERM_SITUACAO_LABELS[term.situacao],
        escolaNome: schoolName(term.schoolId),
        turmas: linked.filter(cls => adminCanAccessClass(account, cls.name, cls.courseId)).map(classLabel)
            .sort((a, b) => a.courseName.localeCompare(b.courseName, 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR')),
        totalTurmas: linked.length,
        criadoEm: raw.criadoEm || null,
        criadoPor: raw.criadoPor || null,
        atualizadoEm: raw.atualizadoEm || null,
        // O registro guarda o último encerramento e a última reabertura (histórico); na
        // resposta, 'Encerrado em' só aparece no período encerrado e 'Reaberto em' só no
        // aberto que já foi reaberto, para a tela não mostrar "Encerrado em" num aberto.
        encerradoEm: term.situacao === 'encerrado' ? (raw.encerradoEm || null) : null,
        encerradoPor: term.situacao === 'encerrado' ? (raw.encerradoPor || null) : null,
        reabertoEm: term.situacao === 'aberto' ? (raw.reabertoEm || null) : null,
        reabertoPor: term.situacao === 'aberto' ? (raw.reabertoPor || null) : null,
        podeAlterar: canManageTerm(account, term),
    };
}

function saveTerms() {
    return db.save({ only: ['academicTerms', 'auditLogs'] });
}

// Período letivo pedido para a turma em class/create e class/update (routes/adminClasses.js).
// value: o periodoLetivoId do corpo (undefined = não mexe; null ou '' = tira o período;
// texto = o id). currentId: o período que a turma já tem (ligar de novo ao mesmo vale
// mesmo com ele encerrado). Devolve { ok: true, change: false } (não mexe),
// { ok: true, change: true, value: id | null } ou { ok: false, status, error, field }.
function resolveClassTermInput(memory, account, course, value, currentId = null) {
    if (value === undefined) return { ok: true, change: false };
    if (value !== null && typeof value !== 'string') return { ok: false, status: 400, error: 'Período letivo inválido.', field: 'periodoLetivoId' };
    const id = text(value);
    if (!id) return { ok: true, change: true, value: null };
    if (id.length > ID_FIELD.max) return { ok: false, status: 400, error: 'Período letivo inválido.', field: 'periodoLetivoId' };
    const raw = ((memory && memory.academicTerms) || []).find(item => item && String(item.id) === id);
    const term = academicCalendar.normalizeTerm(raw);
    if (!term || !canSeeTerm(account, term)) return { ok: false, status: 400, error: 'Período letivo não encontrado.', field: 'periodoLetivoId' };
    if (id === text(currentId)) return { ok: true, change: true, value: id };
    if (term.situacao === 'encerrado') {
        return { ok: false, status: 409, code: 'term_closed', error: `O período letivo ${term.nome} está encerrado: escolha outro ou reabra o período.`, field: 'periodoLetivoId' };
    }
    if (term.schoolId && term.schoolId !== courseSchoolId(course)) {
        return { ok: false, status: 400, error: `O período letivo ${term.nome} é de outra escola: escolha um período desta escola ou de toda a instituição.`, field: 'periodoLetivoId' };
    }
    return { ok: true, change: true, value: id };
}

// O periodoLetivoId de class/create e class/update (inputSchema): texto até 120 ou null.
// O resto (existe, a conta vê, mesma escola, aberto) é de resolveClassTermInput.
const CLASS_TERM_SCHEMA = body({ periodoLetivoId: str({ ...ID_FIELD, nullable: true, label: 'período letivo' }) });

// --- encerrar turma (B10 / P2-S9) --------------------------------------------------------

const clone = value => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)));

function closureClass(account, courseId, name) {
    const id = text(courseId);
    const className = text(name);
    if (!id || !className) return { status: 400, error: 'Informe o curso e a turma.' };
    const course = (db.memory.courses || []).find(item => item && String(item.id) === id);
    if (!course) return { status: 404, error: 'Curso não encontrado.' };
    const cls = (db.memory.classes || []).find(item => item && item.name === className && String(item.courseId || '') === id);
    if (!cls) return { status: 404, error: 'Turma não encontrada.' };
    if (!adminCanAccessClass(account, cls.name, cls.courseId)) return { status: 403, error: outOfScopeMessage(account, 'A turma') };
    return { course, cls };
}

function sameClass(cls, studentClass, courseId) {
    if (!cls || text(studentClass) !== cls.name) return false;
    return !text(courseId) || !cls.courseId || String(cls.courseId) === text(courseId);
}

function examTitleOf(examKey) {
    const evaluation = db.memory.evaluations && db.memory.evaluations[examKey];
    const title = evaluation && (evaluation.title || evaluation.name);
    return title ? String(title) : String(examKey || 'Prova').replace(/^Avaliacao_/, '').replace(/_/g, ' ');
}

const plural = (count, one, many) => (count === 1 ? one : many);

// O que segura o encerramento: prova aberta no Monitor, prova agendada, prova que aguarda
// correção, pedido de revisão aberto, nota de prova não publicada, entrega de tarefa para
// corrigir e correção de tarefa não devolvida. Cada uma { code, texto }.
function closurePendencias(cls) {
    const out = [];
    const timezone = settingsUtil.getSettings().timezone;
    const apps = (db.memory.examApplications || []).filter(app => app && sameClass(cls, app.studentClass, app.courseId));
    apps.filter(app => ACTIVE_APPLICATION_STATUSES.has(app.status)).forEach(app => {
        out.push({ code: 'exam_in_progress', texto: `A prova "${examTitleOf(app.examKey)}" está aberta no Monitor. Encerre a aplicação antes de encerrar a turma.` });
    });
    // Prova aberta pelo controle antigo, sem aplicação (onlineExamConfigs de banco de antes
    // das aplicações): student/submit ainda aceita entrega nela. Mesma leitura do launcher
    // (launcherInstall.js, provas abertas): status ativo, ou onlineActive sem status.
    const knownApps = new Set((db.memory.examApplications || []).map(app => app && app.id).filter(Boolean));
    const configs = cls.onlineExamConfigs && typeof cls.onlineExamConfigs === 'object' ? cls.onlineExamConfigs : {};
    Object.entries(configs).forEach(([examKey, cfg]) => {
        if (!cfg || typeof cfg !== 'object' || (cfg.applicationId && knownApps.has(cfg.applicationId))) return;
        const active = ACTIVE_APPLICATION_STATUSES.has(cfg.status) || (cfg.onlineActive === true && !cfg.status);
        if (!active) return;
        out.push({ code: 'exam_in_progress', texto: `A prova "${examTitleOf(examKey)}" está aberta no Monitor. Encerre a prova antes de encerrar a turma.` });
    });
    apps.filter(app => app.status === 'prepared').forEach(app => {
        const agenda = applicationAgenda(app);
        if (!agenda || agenda.perdida === true || Number(agenda.abertaEm) > 0) return;
        out.push({ code: 'schedule_pending', texto: `A prova "${examTitleOf(app.examKey)}" está agendada para ${formatWhen(agenda.abreEm, timezone)}. Cancele o agendamento ou aplique a prova antes de encerrar a turma.` });
    });
    // Aluno anonimizado não segura o encerramento: a entrega dele não tem mais nada legível
    // e o pseudônimo não vê nota nem resposta (V2-7 da conferência J3).
    const anonymized = anonymizedEmails();
    const submissions = (db.memory.submissions || []).filter(sub => sub && academicCalendar.classOfSubmission(db.memory, sub) === cls
        && !anonymized.has(normalizeEmail(sub.student?.email || sub.studentEmail)));
    const awaiting = buildGradeGroups(submissions).filter(group => group.aguardandoCorrecao);
    if (awaiting.length) {
        out.push({ code: 'correction_pending', texto: `${awaiting.length} ${plural(awaiting.length, 'prova aguarda', 'provas aguardam')} correção em Correção. Corrija antes de encerrar: depois do encerramento a nota não muda.` });
    }
    // Pedido de revisão aberto: depois do encerramento a resposta dá 409 e o aluno fica
    // esperando até alguém reabrir a turma.
    const reviews = submissions.filter(sub => openReviewRequest(sub)).length;
    if (reviews) {
        out.push({ code: 'review_pending', texto: `${reviews} ${plural(reviews, 'pedido de revisão de nota espera', 'pedidos de revisão de nota esperam')} resposta em Resultados > Corrigir provas. Responda antes de encerrar: depois do encerramento não dá para responder.` });
    }
    // Nota de prova pronta e não publicada (a que espera correção já está acima; a
    // desconsiderada e a nota inválida não vão para o aluno): depois do encerramento
    // publicar dá 409 e o aluno nunca vê a nota.
    const unpublished = submissions.filter(sub => sub.gradePublished !== true && !isArchived(sub)
        && integrityDecision(sub) !== 'desconsiderar' && normalizeScore(sub.score) !== null
        && !(integrityDecision(sub) === null && isAwaitingCorrection(sub))).length;
    if (unpublished) {
        out.push({ code: 'grades_unpublished', texto: `${unpublished} ${plural(unpublished, 'nota de prova não foi publicada', 'notas de prova não foram publicadas')} para os alunos. Publique em Resultados (ou desconsidere a tentativa que não vale) antes de encerrar: depois do encerramento a nota não é mais publicada.` });
    }
    const tasks = gradingQueueSummary(db.memory, { courseId: cls.courseId, studentClass: cls.name, skipEmails: anonymized });
    if (tasks.count) {
        out.push({ code: 'assignment_grading_pending', texto: `${tasks.count} ${plural(tasks.count, 'entrega de tarefa aguarda', 'entregas de tarefa aguardam')} correção em Tarefas. Corrija antes de encerrar: depois do encerramento a nota não muda.` });
    }
    // Correção de tarefa salva e não devolvida: o aluno ainda não vê a nota, e depois do
    // encerramento devolver dá 409.
    const unreturned = gradingQueueSummary(db.memory, { courseId: cls.courseId, studentClass: cls.name, status: 'corrigida', skipEmails: anonymized });
    if (unreturned.count) {
        out.push({ code: 'assignment_not_returned', texto: `${unreturned.count} ${plural(unreturned.count, 'correção de tarefa foi salva e não foi devolvida', 'correções de tarefa foram salvas e não foram devolvidas')} ao aluno. Devolva em Tarefas antes de encerrar: depois do encerramento o aluno não vê a nota.` });
    }
    return out;
}

function anonymizedEmails() {
    return new Set((db.memory.students || []).filter(isAnonymizedStudent).map(student => normalizeEmail(student.email)).filter(Boolean));
}

// Resumo para o diálogo de encerrar: quantos alunos em cada situação (com os critérios que
// vão ser copiados), o que segura o encerramento e o encerramento de antes.
function closureSummary(account, course, cls) {
    const structure = structureFor(course, cls);
    const gradebook = classGradebookFor(account, course, cls, structure);
    const rows = Array.isArray(gradebook.rows) ? gradebook.rows : [];
    const counts = {};
    rows.forEach(row => {
        const key = row.situacao || 'regra_antiga';
        counts[key] = (counts[key] || 0) + 1;
    });
    const order = [...gradingRules.SITUACOES, 'regra_antiga'];
    const situacoes = order.filter(key => counts[key]).map(key => ({
        situacao: key,
        rotulo: key === 'regra_antiga' ? 'Sem situação final (regra antiga)' : (gradingRules.SITUACAO_ROTULOS[key] || key),
        total: counts[key],
    }));
    const closed = academicCalendar.isClassClosed(cls);
    const pendencias = closed ? [] : closurePendencias(cls);
    const term = text(cls.periodoLetivoId) ? termsList().find(item => item && item.id === text(cls.periodoLetivoId)) : null;
    const avisos = [];
    if (counts.cursando) avisos.push(`${counts.cursando} ${plural(counts.cursando, 'aluno ainda está', 'alunos ainda estão')} "Cursando" (falta nota de alguma etapa). Depois do encerramento, a situação deles fica assim até reabrir a turma.`);
    if (counts.em_recuperacao) avisos.push(`${counts.em_recuperacao} ${plural(counts.em_recuperacao, 'aluno está', 'alunos estão')} em recuperação. Lance a recuperação antes de encerrar, se ela já aconteceu.`);
    if (counts.regra_antiga) avisos.push('O curso não tem critérios de avaliação ligados: a turma fica com a regra antiga (média 6,0, sem situação final).');
    return {
        turma: { courseId: String(cls.courseId || ''), courseName: course.name || String(course.id), name: cls.name, periodoLetivo: term ? text(term.nome) || null : null },
        encerramento: academicCalendar.classClosureView(cls),
        alunos: rows.length,
        situacoes,
        pendencias,
        avisos,
        podeEncerrar: !closed && !pendencias.length,
        podeReabrir: closed,
    };
}

function createAdminAcademicRouter() {
    const router = express.Router();

    router.get('/api/admin/academic/terms', (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const periodos = termsList()
                .map(raw => (canSeeTerm(account, academicCalendar.normalizeTerm(raw)) ? termView(account, raw) : null))
                .filter(Boolean)
                .sort((a, b) => b.inicio.localeCompare(a.inicio) || a.nome.localeCompare(b.nome, 'pt-BR'));
            const podeCriar = canAccessAdminPermission(account, 'classes.manage') && !isReadOnlyAccount(account);
            res.json({
                periodos,
                escolas: (db.memory.schools || []).filter(school => school && (isFullAdmin(account) || adminCanAccessSchool(account, school.id)))
                    .map(school => ({ id: school.id, nome: school.name || school.info?.tradeName || school.id })),
                situacoes: academicCalendar.TERM_SITUACOES.map(value => ({ value, label: academicCalendar.TERM_SITUACAO_LABELS[value] })),
                podeCriar,
            });
        });
    });

    router.post('/api/admin/academic/terms/create', TERM_SCHEMAS.create, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const parsed = academicCalendar.readTermInput(req.body);
            if (parsed.error) return fieldError(res, parsed.error, parsed.field);
            const school = readTermSchool(account, req.body.schoolId);
            if (school.error) return fieldError(res, school.error, school.field, school.status);
            if (findTermDuplicate(parsed.term.nome, school.schoolId)) {
                return res.status(409).json({ success: false, code: 'duplicate', error: 'Já existe um período letivo com este nome.', field: 'nome' });
            }
            const now = Date.now();
            const record = storedTerm({ ...parsed.term, schoolId: school.schoolId }, {
                id: newTermId(), situacao: 'aberto', criadoEm: now, criadoPor: actorEmail(account), atualizadoEm: now,
            });
            termsList().push(record);
            recordAudit(db.memory, { req, actor: account, action: 'academic_term_created', category: 'academic', after: record });
            saveTerms();
            res.json({ success: true, periodo: termView(account, record) });
        });
    });

    router.post('/api/admin/academic/terms/update', TERM_SCHEMAS.update, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const list = termsList();
            const index = list.findIndex(item => item && item.id === req.body.id);
            if (index === -1) return res.status(404).json({ error: 'Período letivo não encontrado.' });
            const current = list[index];
            const currentTerm = academicCalendar.normalizeTerm(current);
            if (currentTerm ? !canManageTerm(account, currentTerm) : !isFullAdmin(account)) {
                return res.status(403).json({ error: outOfScopeMessage(account, 'O período letivo') });
            }
            if (currentTerm && currentTerm.situacao === 'encerrado') {
                return res.status(409).json({ success: false, code: 'term_closed', error: 'Este período letivo está encerrado. Reabra o período para mudar as datas.' });
            }
            const parsed = academicCalendar.readTermInput(req.body, currentTerm || current);
            if (parsed.error) return fieldError(res, parsed.error, parsed.field);
            const school = req.body.schoolId === undefined
                ? { schoolId: currentTerm ? currentTerm.schoolId : (text(current.schoolId) || null) }
                : readTermSchool(account, req.body.schoolId);
            if (school.error) return fieldError(res, school.error, school.field, school.status);
            if (findTermDuplicate(parsed.term.nome, school.schoolId, current.id)) {
                return res.status(409).json({ success: false, code: 'duplicate', error: 'Já existe um período letivo com este nome.', field: 'nome' });
            }
            // Período de uma escola não fica com turma de curso de outra escola.
            if (school.schoolId) {
                const outside = termClasses(current.id).filter(cls => {
                    const course = (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId));
                    return courseSchoolId(course) !== school.schoolId;
                });
                if (outside.length) {
                    return fieldError(res, `${outside.length === 1 ? 'A turma' : `${outside.length} turmas`} ligada${outside.length === 1 ? '' : 's'} a este período ${outside.length === 1 ? 'é' : 'são'} de outra escola (${outside.map(cls => cls.name).join(', ')}). Tire a turma do período ou deixe o período para toda a instituição.`, 'schoolId');
                }
            }
            const next = { ...parsed.term, schoolId: school.schoolId };
            if (currentTerm && termKey(next) === termKey(currentTerm)) {
                return res.json({ success: true, periodo: termView(account, current), semMudanca: true });
            }
            const now = Date.now();
            const record = storedTerm(next, {
                ...current,
                criadoEm: current.criadoEm || now,
                criadoPor: current.criadoPor || actorEmail(account),
                atualizadoEm: now,
                atualizadoPor: actorEmail(account),
            });
            list[index] = record;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'academic_term_updated',
                category: 'academic',
                before: current,
                after: record,
                details: { turmas: termClasses(record.id).length },
            });
            saveTerms();
            res.json({ success: true, periodo: termView(account, record) });
        });
    });

    router.post('/api/admin/academic/terms/close', TERM_SCHEMAS.close, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const list = termsList();
            const index = list.findIndex(item => item && item.id === req.body.id);
            if (index === -1) return res.status(404).json({ error: 'Período letivo não encontrado.' });
            const current = list[index];
            const currentTerm = academicCalendar.normalizeTerm(current);
            if (currentTerm ? !canManageTerm(account, currentTerm) : !isFullAdmin(account)) {
                return res.status(403).json({ error: outOfScopeMessage(account, 'O período letivo') });
            }
            if (!currentTerm) return res.status(409).json({ success: false, code: 'invalid_term', error: 'Este período letivo está com as datas inválidas. Corrija as datas antes de encerrar.' });
            const turmas = termClasses(current.id).map(classLabel);
            if (currentTerm.situacao === 'encerrado') return res.json({ success: true, periodo: termView(account, current), turmas, semMudanca: true });
            const now = Date.now();
            const record = { ...current, situacao: 'encerrado', encerradoEm: now, encerradoPor: actorEmail(account), atualizadoEm: now, atualizadoPor: actorEmail(account) };
            list[index] = record;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'academic_term_closed',
                category: 'academic',
                reason: text(req.body.reason) || undefined,
                details: { id: record.id, nome: record.nome, turmas: turmas.map(item => `${item.courseId} · ${item.name}`) },
            });
            saveTerms();
            // As turmas ligadas continuam abertas: a tela oferece encerrá-las (B10).
            res.json({ success: true, periodo: termView(account, record), turmas });
        });
    });

    router.post('/api/admin/academic/terms/reopen', TERM_SCHEMAS.reopen, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const list = termsList();
            const index = list.findIndex(item => item && item.id === req.body.id);
            if (index === -1) return res.status(404).json({ error: 'Período letivo não encontrado.' });
            const current = list[index];
            const currentTerm = academicCalendar.normalizeTerm(current);
            if (currentTerm ? !canManageTerm(account, currentTerm) : !isFullAdmin(account)) {
                return res.status(403).json({ error: outOfScopeMessage(account, 'O período letivo') });
            }
            if (!currentTerm || currentTerm.situacao !== 'encerrado') return res.json({ success: true, periodo: termView(account, current), semMudanca: true });
            const reason = text(req.body.reason);
            if (reason.length < 3) {
                return res.status(400).json({ success: false, code: 'reason_required', error: 'Informe o motivo para reabrir o período letivo (de 3 a 500 caracteres).', field: 'reason' });
            }
            const now = Date.now();
            const record = { ...current, situacao: 'aberto', reabertoEm: now, reabertoPor: actorEmail(account), atualizadoEm: now, atualizadoPor: actorEmail(account) };
            list[index] = record;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'academic_term_reopened',
                category: 'academic',
                reason,
                details: { id: record.id, nome: record.nome },
            });
            saveTerms();
            res.json({ success: true, periodo: termView(account, record) });
        });
    });

    // --- encerrar e reabrir a turma (B10 / P2-S9) ----------------------------------------

    router.get('/api/admin/class/close-summary', (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const found = closureClass(account, req.query.courseId, req.query.name);
            if (found.error) return res.status(found.status).json({ error: found.error });
            res.json(closureSummary(account, found.course, found.cls));
        });
    });

    router.post('/api/admin/class/close', CLASS_CLOSURE_SCHEMAS.close, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            if (isReadOnlyAccount(account)) return res.status(403).json({ error: 'Sua conta é só de consulta.' });
            const found = closureClass(account, req.body.courseId, req.body.name);
            if (found.error) return res.status(found.status).json({ error: found.error });
            const { course, cls } = found;
            if (academicCalendar.isClassClosed(cls)) {
                return res.json({ success: true, semMudanca: true, encerramento: academicCalendar.classClosureView(cls) });
            }
            // A palavra digitada como está, em maiúsculas (o desenho pede ENCERRAR): a
            // confirmação é de propósito, e a tela mostra o mesmo campo.
            if (text(req.body.confirm) !== CLOSE_CONFIRM_WORD) {
                return fieldError(res, `Para encerrar, digite ${CLOSE_CONFIRM_WORD} (em letras maiúsculas).`, 'confirm');
            }
            const reason = text(req.body.reason);
            if (reason && reason.length < 3) return fieldError(res, 'O motivo precisa ter de 3 a 500 caracteres (ou fique em branco).', 'reason');
            const pendencias = closurePendencias(cls);
            if (pendencias.length) {
                return res.status(409).json({ success: false, code: pendencias[0].code, error: pendencias[0].texto, pendencias });
            }
            const summary = closureSummary(account, course, cls);
            const now = Date.now();
            const por = actorEmail(account);
            const previous = cls.encerramento && typeof cls.encerramento === 'object' && !Array.isArray(cls.encerramento) ? cls.encerramento : null;
            const historico = [...(previous && Array.isArray(previous.historico) ? previous.historico : []), { acao: 'encerrada', em: now, por, ...(reason ? { motivo: reason } : {}) }];
            const record = {
                schemaVersion: 1,
                situacao: 'encerrada',
                em: now,
                // Data civil do encerramento (fuso da escola): o 'até' da matrícula dos
                // alunos da turma no histórico de matrícula (enrollmentHistory.js).
                data: settingsUtil.today(),
                por,
                ...(reason ? { motivo: reason } : {}),
                criterios: {
                    curso: clone(course.avaliacao),
                    turma: clone(cls.avaliacao),
                    disciplinas: clone(Array.isArray(course.disciplinas) ? course.disciplinas : []),
                },
                historico,
            };
            cls.encerramento = record;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'class_closed',
                category: 'academic',
                reason: reason || undefined,
                details: {
                    courseId: String(cls.courseId || ''),
                    studentClass: cls.name,
                    periodoLetivoId: text(cls.periodoLetivoId) || null,
                    alunos: summary.alunos,
                    situacoes: Object.fromEntries(summary.situacoes.map(item => [item.situacao, item.total])),
                    criteriosLigados: !!(course.avaliacao && course.avaliacao.ativo !== false),
                },
            });
            db.save({ only: ['classes', 'auditLogs'] });
            res.json({ success: true, encerramento: academicCalendar.classClosureView(cls), resumo: { ...summary, encerramento: academicCalendar.classClosureView(cls), pendencias: [], podeEncerrar: false, podeReabrir: true } });
        });
    });

    router.post('/api/admin/class/reopen', CLASS_CLOSURE_SCHEMAS.reopen, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            if (isReadOnlyAccount(account)) return res.status(403).json({ error: 'Sua conta é só de consulta.' });
            const found = closureClass(account, req.body.courseId, req.body.name);
            if (found.error) return res.status(found.status).json({ error: found.error });
            const { cls } = found;
            if (!academicCalendar.isClassClosed(cls)) {
                return res.json({ success: true, semMudanca: true, encerramento: academicCalendar.classClosureView(cls) });
            }
            const reason = text(req.body.reason);
            if (reason.length < 3) {
                return res.status(400).json({ success: false, code: 'reason_required', error: 'Informe o motivo para reabrir a turma (de 3 a 500 caracteres).', field: 'reason' });
            }
            const now = Date.now();
            const por = actorEmail(account);
            const current = cls.encerramento;
            cls.encerramento = {
                ...current,
                schemaVersion: 1,
                situacao: 'reaberta',
                reabertaEm: now,
                reabertaPor: por,
                motivoReabertura: reason,
                historico: [...(Array.isArray(current.historico) ? current.historico : []), { acao: 'reaberta', em: now, por, motivo: reason }],
            };
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'class_reopened',
                category: 'academic',
                reason,
                details: { courseId: String(cls.courseId || ''), studentClass: cls.name, encerradaEm: current.em ?? null },
            });
            db.save({ only: ['classes', 'auditLogs'] });
            res.json({ success: true, encerramento: academicCalendar.classClosureView(cls) });
        });
    });

    router.get('/api/admin/calendar/non-school-days', (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const from = academicCalendar.isValidDate(req.query.from) ? req.query.from : undefined;
            const to = academicCalendar.isValidDate(req.query.to) ? req.query.to : undefined;
            const courseId = text(req.query.courseId);
            const studentClass = text(req.query.studentClass);
            const course = courseId ? (db.memory.courses || []).find(item => item && String(item.id) === courseId) : null;
            if (courseId && !course) return res.status(404).json({ error: 'Curso não encontrado.' });
            const source = db.memory.nonSchoolDays || [];
            let raws;
            if (courseId) {
                const ids = new Set(academicCalendar.nonSchoolDaysFor(db.memory, { courseId, studentClass }, { from, to }).map(day => day.id));
                raws = source.filter(item => item && ids.has(item.id));
            } else {
                raws = source.filter(item => {
                    const day = academicCalendar.normalizeNonSchoolDay(item);
                    return day && canSeeDay(account, day) && (!from || day.fim >= from) && (!to || day.inicio <= to);
                });
            }
            const dias = raws.map(raw => dayView(account, raw)).filter(Boolean)
                .sort((a, b) => a.inicio.localeCompare(b.inicio) || a.id.localeCompare(b.id));
            // Escola do curso pedido (B7 / P2-S6): o formulário do Calendário manda esta
            // escola no dia de escopo 'escola'. Curso sem escola não oferece 'Toda a escola'
            // (o dia de uma escola só vale para os cursos dela, academicCalendar).
            const contextSchoolId = course ? text(course.schoolId) : '';
            const escopos = (isReadOnlyAccount(account) ? [] : scopesFor(account, { courseId, studentClass, schoolId: contextSchoolId }))
                .filter(escopo => escopo !== 'escola' || !course || !!contextSchoolId)
                .filter(escopo => escopo !== 'turma' || !course || !!studentClass);
            res.json({
                dias,
                tipos: NON_SCHOOL_DAY_TYPES.map(value => ({ value, label: NON_SCHOOL_DAY_TYPE_LABELS[value] })),
                escopos: escopos.map(value => ({ value, label: NON_SCHOOL_DAY_SCOPE_LABELS[value] })),
                podeAdicionarFeriadosNacionais: !isReadOnlyAccount(account) && canManageInstitution(account),
                contexto: course
                    ? { courseId, studentClass: studentClass || null, schoolId: contextSchoolId || null, escolaNome: contextSchoolId ? schoolName(contextSchoolId) : null }
                    : null,
            });
        });
    });

    router.get('/api/admin/calendar/non-school-days/national-holidays', (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const ano = Number(req.query.ano);
            if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) return fieldError(res, 'Informe um ano entre 2020 e 2100.', 'ano');
            const existing = db.memory.nonSchoolDays || [];
            res.json({
                ano,
                feriados: academicCalendar.nationalHolidays(ano).map(holiday => ({
                    ...holiday,
                    tipoRotulo: NON_SCHOOL_DAY_TYPE_LABELS[holiday.tipo],
                    jaCadastrado: existing.some(item => item && item.escopo === 'instituicao'
                        && text(item.inicio) === holiday.inicio && lowerName(item.nome) === lowerName(holiday.nome)),
                })),
                podeAdicionar: canManageInstitution(account),
            });
        });
    });

    router.post('/api/admin/calendar/non-school-days/create', SCHEMAS.create, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const parsed = readDayInput(req.body);
            if (parsed.error) return fieldError(res, parsed.error, parsed.field);
            const { day } = parsed;
            if (!canManageDay(account, day)) {
                return fieldError(res, day.escopo === 'turma'
                    ? 'A turma escolhida não está atribuída a esta conta.'
                    : 'Sua conta não pode cadastrar dia não letivo com este alcance. Escolha a sua turma ou peça ao administrador.', 'escopo', 403);
            }
            if (findDuplicate(day)) return res.status(409).json({ success: false, code: 'duplicate', error: 'Este dia não letivo já está cadastrado.' });
            // Turma encerrada não ganha dia não letivo (muda a presença dela).
            if (!academicCalendar.assertClassOpen(dayClass(day), { res })) return;
            const now = Date.now();
            const record = storedDay(day, { id: newDayId(), criadoEm: now, criadoPor: actorEmail(account), atualizadoEm: now });
            if (!Array.isArray(db.memory.nonSchoolDays)) db.memory.nonSchoolDays = [];
            db.memory.nonSchoolDays.push(record);
            const marks = academicCalendar.syncNonSchoolDayMarks(db.memory, { ranges: [{ inicio: record.inicio, fim: record.fim }] });
            const presencasIgnoradas = marks.marcados.length + marks.trocados.length;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'non_school_day_created',
                category: 'academic',
                ...auditTarget(record),
                after: record,
                details: { presencasIgnoradas },
            });
            saveWithMarks(marks);
            res.json({ success: true, dia: dayView(account, record), presencasIgnoradas });
        });
    });

    router.post('/api/admin/calendar/non-school-days/update', SCHEMAS.update, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const list = Array.isArray(db.memory.nonSchoolDays) ? db.memory.nonSchoolDays : [];
            const index = list.findIndex(item => item && item.id === req.body.id);
            if (index === -1) return res.status(404).json({ error: 'Dia não letivo não encontrado.' });
            const current = list[index];
            const currentDay = academicCalendar.normalizeNonSchoolDay(current);
            // Registro que não se lê (escopo desconhecido, sem data) só o administrador muda.
            if (currentDay ? !canManageDay(account, currentDay) : !isFullAdmin(account)) {
                return res.status(403).json({ error: outOfScopeMessage(account, 'O dia não letivo') });
            }
            const parsed = readDayInput(req.body);
            if (parsed.error) return fieldError(res, parsed.error, parsed.field);
            const { day } = parsed;
            if (!canManageDay(account, day)) return fieldError(res, 'Sua conta não pode dar este alcance ao dia não letivo.', 'escopo', 403);
            if (findDuplicate(day, current.id)) return res.status(409).json({ success: false, code: 'duplicate', error: 'Já existe um dia não letivo igual a este.' });
            // A turma de antes e a de depois (dia de turma) precisam estar abertas.
            if (!academicCalendar.assertClassOpen([dayClass(currentDay), dayClass(day)].filter(Boolean), { res })) return;
            // Salvar sem mudar nada não grava nem registra.
            if (dayKey(day) === dayKey(currentDay)) {
                return res.json({ success: true, dia: dayView(account, current), semMudanca: true, marcadas: 0, desmarcadas: 0 });
            }
            const now = Date.now();
            const record = storedDay(day, {
                id: current.id,
                origem: current.origem,
                criadoEm: current.criadoEm || now,
                criadoPor: current.criadoPor || actorEmail(account),
                atualizadoEm: now,
                atualizadoPor: actorEmail(account),
            });
            list[index] = record;
            const ranges = [{ inicio: record.inicio, fim: record.fim }];
            if (currentDay) ranges.push({ inicio: currentDay.inicio, fim: currentDay.fim });
            const marks = academicCalendar.syncNonSchoolDayMarks(db.memory, { ranges });
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'non_school_day_updated',
                category: 'academic',
                ...auditTarget(record),
                before: current,
                after: record,
                details: { marcadas: marks.marcados.length, desmarcadas: marks.desmarcados.length, trocadas: marks.trocados.length },
            });
            saveWithMarks(marks);
            res.json({ success: true, dia: dayView(account, record), marcadas: marks.marcados.length, desmarcadas: marks.desmarcados.length });
        });
    });

    router.post('/api/admin/calendar/non-school-days/delete', SCHEMAS.remove, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const list = Array.isArray(db.memory.nonSchoolDays) ? db.memory.nonSchoolDays : [];
            const current = list.find(item => item && item.id === req.body.id);
            if (!current) return res.status(404).json({ error: 'Dia não letivo não encontrado.' });
            const currentDay = academicCalendar.normalizeNonSchoolDay(current);
            if (currentDay ? !canManageDay(account, currentDay) : !isFullAdmin(account)) {
                return res.status(403).json({ error: outOfScopeMessage(account, 'O dia não letivo') });
            }
            if (!academicCalendar.assertClassOpen(dayClass(currentDay), { res })) return;
            db.memory.nonSchoolDays = list.filter(item => item !== current);
            // As presenças do login nessas datas voltam a contar (a marca sai).
            const marks = academicCalendar.syncNonSchoolDayMarks(db.memory, {
                ranges: currentDay ? [{ inicio: currentDay.inicio, fim: currentDay.fim }] : [],
            });
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'non_school_day_deleted',
                category: 'academic',
                ...auditTarget(currentDay || current),
                details: { deleted: { ...current }, presencasDevolvidas: marks.desmarcados.length },
            });
            saveWithMarks(marks);
            res.json({ success: true, presencasDevolvidas: marks.desmarcados.length });
        });
    });

    router.post('/api/admin/calendar/non-school-days/national-holidays', SCHEMAS.nationalHolidays, (req, res) => {
        validateAdmin(req, res, (config, account) => {
            if (!canManageInstitution(account)) {
                return res.status(403).json({ error: 'Os feriados nacionais valem para toda a instituição: só o administrador ou quem gerencia as turmas os adiciona.' });
            }
            // Portão da turma encerrada (X4), como no dia de instituição cadastrado à mão: o
            // feriado nacional não tem turma (dayClass dá null), nunca é recusado, e a turma
            // encerrada só fica de fora da marca.
            if (!academicCalendar.assertClassOpen(dayClass({ escopo: 'instituicao' }), { res })) return;
            const ano = req.body.ano;
            const holidays = academicCalendar.nationalHolidays(ano);
            const chosen = Array.isArray(req.body.incluir) ? new Set(req.body.incluir.map(text)) : null;
            if (chosen) {
                const unknown = [...chosen].find(chave => !holidays.some(holiday => holiday.chave === chave));
                if (unknown) return fieldError(res, `Feriado desconhecido: ${unknown}.`, 'incluir');
            }
            if (!Array.isArray(db.memory.nonSchoolDays)) db.memory.nonSchoolDays = [];
            const existing = db.memory.nonSchoolDays;
            const now = Date.now();
            const criados = [];
            const jaExistiam = [];
            holidays.filter(holiday => !chosen || chosen.has(holiday.chave)).forEach(holiday => {
                const exists = existing.some(item => item && item.escopo === 'instituicao'
                    && text(item.inicio) === holiday.inicio && lowerName(item.nome) === lowerName(holiday.nome));
                if (exists) { jaExistiam.push(holiday.inicio); return; }
                const record = storedDay({ ...holiday, escopo: 'instituicao' }, {
                    id: newDayId(), origem: 'feriados_nacionais', criadoEm: now, criadoPor: actorEmail(account), atualizadoEm: now,
                });
                existing.push(record);
                criados.push(record);
            });
            // Segunda chamada no mesmo ano: nada novo, nada gravado nem registrado.
            if (!criados.length) return res.json({ success: true, ano, criados: [], jaExistiam, presencasIgnoradas: 0 });
            const marks = academicCalendar.syncNonSchoolDayMarks(db.memory, { ranges: criados.map(item => ({ inicio: item.inicio, fim: item.fim })) });
            const presencasIgnoradas = marks.marcados.length + marks.trocados.length;
            recordAudit(db.memory, {
                req,
                actor: account,
                action: 'national_holidays_added',
                category: 'academic',
                details: { ano, criados: criados.map(item => item.inicio), presencasIgnoradas },
            });
            saveWithMarks(marks);
            res.json({ success: true, ano, criados: criados.map(item => dayView(account, item)), jaExistiam, presencasIgnoradas });
        });
    });

    // Agenda da turma em .ics: os eventos do calendário do curso e da turma e os dias não
    // letivos que valem para ela. A rota confere o curso (ou a turma) pedido e, evento a
    // evento, o escopo da conta (calendarEventInScope): sem turma, o professor recebe os
    // eventos do curso e os das turmas dele, nunca os das outras turmas do mesmo curso.
    router.get('/api/admin/calendar/ics', (req, res) => {
        validateAdmin(req, res, (config, account) => {
            const courseId = text(req.query.courseId);
            const studentClass = text(req.query.studentClass);
            if (!courseId) return res.status(400).json({ error: 'Curso é obrigatório.' });
            const course = (db.memory.courses || []).find(item => item && String(item.id) === courseId);
            if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
            if (studentClass ? !adminCanAccessClass(account, studentClass, courseId) : !adminCanAccessCourse(account, courseId)) {
                return res.status(403).json({ error: outOfScopeMessage(account, studentClass ? 'A turma solicitada' : 'O curso solicitado') });
            }
            const eventos = (db.memory.announcements || [])
                .filter(item => item && item.kind === 'calendar' && item.courseId === courseId
                    && calendarEventInScope(account, item)
                    && (item.target === 'curso' || !studentClass
                        || (item.target === 'grupo' ? item.studentClass === studentClass : item.targetValue === studentClass)))
                .map(item => ({ ...item, description: item.message || '' }))
                // Mesmo UID da agenda do aluno (nao-letivo:<id>): importar as duas não duplica.
                .concat(nonSchoolDayCalendarItems(db.memory, { courseId, studentClass })
                    .map(item => ({ ...item, id: `nao-letivo:${item.id}` })))
                .sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
                .map(calendarEventToIcs)
                .filter(Boolean);
            const nome = [course.name || courseId, studentClass].filter(Boolean).join(' · ');
            const ics = buildIcs({ nome, eventos, timezone: settingsUtil.getSettings().timezone });
            res.set('Content-Type', 'text/calendar; charset=utf-8');
            res.set('Content-Disposition', `attachment; filename="${icsFileName(courseId, studentClass)}"`);
            res.send(ics);
        });
    });

    // Critérios de avaliação, plano da turma e avaliações manuais (B6 / P2-S3): adminGrading.js.
    registerGradingRoutes(router);

    return router;
}

module.exports = {
    createAdminAcademicRouter,
    resolveClassTermInput,
    CLASS_TERM_SCHEMA,
    courseSchoolId,
    canManageDay,
    canSeeDay,
    calendarEventInScope,
};
