// Motor de relatórios (fase 3, B13 / P4-S9; D6 e D7 do P4, contrato C3; FUN-12 e FUN-06).
//
// Um relatório é declarativo e entra por registerReport({ id, titulo, descricao,
// permissao, filtros, build }):
// - id: 'minusculas-com-hifen' (é o caminho GET /api/admin/reports/:id);
// - permissao: além de reports.view (guarda de /api/admin), a permissão própria do
//   relatório (texto ou lista, qualquer uma basta); null = só reports.view;
// - filtros: { curso, turma, aluno, grupo, periodo, dias, faltas, disciplina, situacao } com
//   'obrigatorio' ou 'opcional' (o que não está na lista é ignorado);
// - build(memory, conta, filtros) devolve { colunas: [{ id, rotulo, tipo }], linhas: [{ id
//   da coluna: valor cru }], resumo?, avisos? }. Valores crus: nota de 0 a 10 (número), pct
//   de 0 a 100 (número), data 'AAAA-MM-DD' e dataHora 'AAAA-MM-DDTHH:MM' no fuso da escola.
//   Nota, média e situação só saem de gradebook.js (contrato C1 do P2). A coluna pode
//   trazer cartao (inteiro de 1 a 99): no celular, cada linha vira um cartão com até 4
//   pares à vista, e as colunas com cartao vêm primeiro, nessa ordem; as outras seguem a
//   ordem das colunas (tabela, CSV, XLSX e papel não mudam).
//
// O motor faz o resto, igual para todos: confere os filtros (inputSchema na rota e as
// regras daqui, com mensagens em português e o campo), aplica o escopo da conta uma vez
// (curso, turma, aluno e grupo precisam estar no escopo: 403 fora dele; sem turma, só as
// turmas do curso que a conta vê), pagina a tela, monta o CSV (buildCsv, Excel pt-BR com
// fórmula neutralizada), o XLSX (tabularFile.buildXlsx) e o conjunto para a impressão. O
// endereço interno do aluno sem e-mail nunca sai (maskPlaceholderEmails em todo texto).
//
// O filtro de grupo (groupId) é resolvido por groupMemberEmails (contrato C3 do P5): só
// os matriculados e ativos do grupo, e a turma do grupo vira a turma do relatório.
//
// Limites: período de até 400 dias (padrão: o mês de hoje, no fuso da escola); 'dias' de
// 1 a 365 (padrão 7); 'faltas' (mínimo de faltas no período, minFaltas) de 1 a 999
// (padrão 1); página da tela de 1 a 500 linhas (padrão 100); CSV, XLSX e
// impressão até 5.000 linhas (acima: 400 too_many_rows, "Filtre por período ou turma").
//
// Os relatórios da primeira leva estão em utils/reportDefinitions.js. Outros grupos
// acrescentam os seus ('entregas-pendentes' do C23, em utils/assignmentReports.js;
// 'responsaveis-a-avisar' do B20, em utils/guardianNotice.js) com registerReport no fim
// do próprio módulo, e esse módulo
// entra na lista de require do fim de reportDefinitions.js (o catálogo não pode depender
// de alguém ter carregado o módulo antes).
const { adminCanAccessClass, adminCanAccessCourse, adminCanAccessStudent, filterStudentsForAdmin, findClassByNameAndCourse } = require('../middlewares.js');
const { canAccessAdminPermission } = require('./adminPermissions.js');
const { outOfScopeMessage } = require('./adminRoles.js');
const { isValidDate } = require('./academicCalendar.js');
const { findGroup, groupMemberEmails, isGroupArchived } = require('./classGroups.js');
const { isCourseDeleted } = require('./contentAccess.js');
const { buildCsv, safeFilePart } = require('./gradebook.js');
const { buildXlsx } = require('./tabularFile.js');
const { findStudentByEmail, findStudentById, maskPlaceholderEmails } = require('./studentIdentity.js');
const { displayName, isAnonymizedStudent, isClosedStudentStatus, studentInClass } = require('./students.js');
const { compareOrdinal, compareText } = require('./textSearch.js');
const { formatCount, int, oneOf, query, str } = require('./inputSchema.js');

const REPORT_LIMITS = Object.freeze({
    periodoMaxDias: 400,
    diasMin: 1,
    diasMax: 365,
    diasPadrao: 7,
    faltasMin: 1,
    faltasMax: 999,
    faltasPadrao: 1,
    paginaPadrao: 100,
    paginaMax: 500,
    exportMax: 5000,
});

const COLUMN_TYPES = Object.freeze(['texto', 'numero', 'nota', 'pct', 'data', 'dataHora']);
const FORMATS = Object.freeze(['tela', 'csv', 'xlsx', 'imprimir']);
const SITUACOES = Object.freeze({ ativos: 'Só os ativos', todos: 'Todos (com os encerrados)' });

// Filtros que um relatório pode aceitar, na ordem em que a tela os mostra, com os campos
// da query de cada um.
const FILTER_DEFS = Object.freeze({
    curso: { rotulo: 'Curso', params: ['courseId'] },
    turma: { rotulo: 'Turma', params: ['studentClass'] },
    grupo: { rotulo: 'Grupo', params: ['groupId'] },
    aluno: { rotulo: 'Aluno', params: ['studentId', 'studentEmail'] },
    periodo: { rotulo: 'Período', params: ['from', 'to'] },
    dias: { rotulo: 'Dias sem acesso', params: ['dias'] },
    // Mínimo de faltas (aulas) no período: 'Responsáveis a avisar' (B20 / P5-S9).
    faltas: { rotulo: 'Faltas no período', params: ['minFaltas'] },
    disciplina: { rotulo: 'Disciplina', params: ['disciplinaId'] },
    situacao: { rotulo: 'Situação', params: ['situacao'] },
});
const FILTER_ORDER = Object.keys(FILTER_DEFS);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Caminhos de /api/admin/reports que não são um relatório do registro (boletins em lote e
// opções dos filtros da tela, B14 / P4-S10) e o atalho "Registros administrativos" da tela
// Relatórios (abre a Auditoria com os filtros, só para o administrador; D7 do P4, endereço
// /relatorios?r=registros-administrativos): nenhum relatório pode ter esse id.
const RESERVED_IDS = new Set(['report-cards', 'filter-options', 'registros-administrativos']);

// Query de GET /api/admin/reports/:id (tipo e tamanho; as regras ficam em runReport).
const REPORT_QUERY_SCHEMA = query({
    courseId: str({ max: 100, label: 'curso' }),
    studentClass: str({ max: 100, label: 'turma' }),
    studentId: str({ max: 40, label: 'aluno' }),
    studentEmail: str({ max: 254, label: 'aluno' }),
    groupId: str({ max: 80, label: 'grupo' }),
    from: str({ max: 10, pattern: DATE_PATTERN, label: 'data inicial' }),
    to: str({ max: 10, pattern: DATE_PATTERN, label: 'data final' }),
    dias: int({ min: REPORT_LIMITS.diasMin, max: REPORT_LIMITS.diasMax, coerce: true, label: 'dias sem acesso' }),
    minFaltas: int({ min: REPORT_LIMITS.faltasMin, max: REPORT_LIMITS.faltasMax, coerce: true, label: 'mínimo de faltas' }),
    disciplinaId: str({ max: 60, label: 'disciplina' }),
    situacao: oneOf(Object.keys(SITUACOES), { label: 'situação' }),
    format: oneOf(['json', 'csv', 'xlsx'], { label: 'formato' }),
    imprimir: oneOf(['', '0', '1'], { label: 'imprimir' }),
    offset: int({ min: 0, max: 1000000, coerce: true, label: 'início da página' }),
    limit: int({ min: 1, max: REPORT_LIMITS.paginaMax, coerce: true, label: 'linhas por página' }),
});

const registry = new Map();

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function fail(status, error, field = null, code = null) {
    return { ok: false, status, error, ...(field ? { field } : {}), ...(code ? { code } : {}) };
}

// --------------------------------------------------------------- registro
function normalizeFilters(filtros) {
    const source = filtros && typeof filtros === 'object' && !Array.isArray(filtros) ? filtros : {};
    const unknown = Object.keys(source).find(key => !FILTER_DEFS[key]);
    if (unknown) throw new TypeError(`registerReport: filtro desconhecido '${unknown}'.`);
    return FILTER_ORDER.filter(key => Object.prototype.hasOwnProperty.call(source, key)).map(key => {
        const value = source[key];
        if (value !== 'obrigatorio' && value !== 'opcional') throw new TypeError(`registerReport: valor inválido no filtro '${key}'.`);
        return { id: key, obrigatorio: value === 'obrigatorio' };
    });
}

// Definição de uma consulta que não está no registro mas usa os mesmos filtros e o mesmo
// escopo (boletins em lote, B14): { id, titulo, filtros } no formato do registro.
function reportFilterDefinition({ id, titulo, descricao = '', filtros }) {
    return Object.freeze({ id: text(id), titulo: text(titulo), descricao: text(descricao), permissao: null, filtros: Object.freeze(normalizeFilters(filtros)) });
}

function registerReport(definition) {
    const def = definition && typeof definition === 'object' ? definition : {};
    const id = text(def.id);
    if (!REPORT_ID_PATTERN.test(id) || id.length > 60) throw new TypeError(`registerReport: id inválido '${id}'.`);
    if (RESERVED_IDS.has(id)) throw new TypeError(`registerReport: o id '${id}' é reservado.`);
    if (registry.has(id)) throw new TypeError(`registerReport: o relatório '${id}' já existe.`);
    if (!text(def.titulo)) throw new TypeError(`registerReport: '${id}' sem título.`);
    if (typeof def.build !== 'function') throw new TypeError(`registerReport: '${id}' sem build.`);
    const permissao = def.permissao === undefined || def.permissao === null
        ? null
        : (Array.isArray(def.permissao) ? def.permissao.map(text).filter(Boolean) : text(def.permissao));
    const entry = Object.freeze({
        id,
        titulo: text(def.titulo),
        descricao: text(def.descricao),
        permissao: Array.isArray(permissao) && !permissao.length ? null : (permissao || null),
        filtros: Object.freeze(normalizeFilters(def.filtros)),
        build: def.build,
    });
    registry.set(id, entry);
    return entry;
}

function findReport(id) {
    return registry.get(text(id).toLowerCase()) || null;
}

function canRunReport(account, report) {
    return !!report && (!report.permissao || canAccessAdminPermission(account, report.permissao));
}

// Catálogo para a tela: só o que a conta pode tirar, na ordem do registro.
function listReports(account) {
    return [...registry.values()].filter(report => canRunReport(account, report)).map(report => ({
        id: report.id,
        titulo: report.titulo,
        descricao: report.descricao,
        filtros: report.filtros.map(filter => filter.id),
        obrigatorios: report.filtros.filter(filter => filter.obrigatorio).map(filter => filter.id),
        formatos: [...FORMATS],
    }));
}

// --------------------------------------------------------------- datas
function dayNumber(date) {
    const [year, month, day] = date.split('-').map(Number);
    return Math.round(Date.UTC(year, month - 1, day) / 86400000);
}

function daysBetween(from, to) {
    return dayNumber(to) - dayNumber(from);
}

function monthBounds(date) {
    const [year, month] = date.split('-').map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const prefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    return { de: `${prefix}-01`, ate: `${prefix}-${String(last).padStart(2, '0')}` };
}

function formatDateBR(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
    return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function formatDateTimeBR(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(value || ''));
    return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}` : formatDateBR(value);
}

// Período pedido: as duas datas inclusive. Sem nenhuma, o mês de hoje; só com a inicial,
// até hoje (ou até o fim do mês dela, se ela é depois de hoje); só com a final, desde o
// começo do mês dela.
function resolvePeriod(params, hoje) {
    const fromText = text(params.from);
    const toText = text(params.to);
    if (fromText && !isValidDate(fromText)) return fail(400, 'Data inicial inválida. Informe uma data real no formato AAAA-MM-DD.', 'from');
    if (toText && !isValidDate(toText)) return fail(400, 'Data final inválida. Informe uma data real no formato AAAA-MM-DD.', 'to');
    let de = fromText;
    let ate = toText;
    if (!de && !ate) ({ de, ate } = monthBounds(hoje));
    else if (!de) de = monthBounds(ate).de;
    else if (!ate) ate = de <= hoje ? hoje : monthBounds(de).ate;
    if (ate < de) return fail(400, 'A data final é antes da data inicial.', 'to', 'invalid_period');
    if (daysBetween(de, ate) + 1 > REPORT_LIMITS.periodoMaxDias) {
        return fail(400, `O período pode ter no máximo ${REPORT_LIMITS.periodoMaxDias} dias. Filtre por um período menor.`, 'to', 'period_too_long');
    }
    return { ok: true, de, ate };
}

// --------------------------------------------------------------- escopo
function emailOf(student) {
    return text(student && student.email).toLowerCase();
}

function studentSort(a, b) {
    return compareText(displayName(a) || emailOf(a), displayName(b) || emailOf(b)) || compareOrdinal(emailOf(a), emailOf(b));
}

// Filtros já conferidos, com o escopo da conta, para o build. Devolve { ok: true, ctx } ou
// a falha { ok: false, status, error, field, code }.
function resolveContext(memory, account, report, params, { hoje, now, fuso }) {
    const accepted = new Map(report.filtros.map(filter => [filter.id, filter]));
    const accepts = id => accepted.has(id);
    const required = id => !!(accepted.get(id) && accepted.get(id).obrigatorio);
    const classes = Array.isArray(memory.classes) ? memory.classes : [];
    const applied = {};

    let course = null;
    if (accepts('curso')) {
        const courseId = text(params.courseId);
        if (!courseId) {
            if (required('curso')) return fail(400, 'Escolha o curso.', 'courseId', 'filter_required');
        } else {
            course = (memory.courses || []).find(item => item && String(item.id) === courseId) || null;
            if (!course || isCourseDeleted(course)) return fail(404, 'Curso não encontrado.', 'courseId');
            if (!adminCanAccessCourse(account, course.id)) return fail(403, outOfScopeMessage(account, 'O curso solicitado'), 'courseId');
            applied.courseId = String(course.id);
        }
    }

    let turma = null;
    if (accepts('turma')) {
        const studentClass = text(params.studentClass);
        if (studentClass) {
            turma = findClassByNameAndCourse(classes, studentClass, course ? course.id : '');
            if (!turma) return fail(404, course ? 'Turma não encontrada neste curso.' : 'Turma não encontrada.', 'studentClass');
            if (!adminCanAccessClass(account, turma.name, turma.courseId)) return fail(403, outOfScopeMessage(account, 'A turma solicitada'), 'studentClass');
        }
    }

    let grupo = null;
    if (accepts('grupo') && text(params.groupId)) {
        const group = findGroup(memory, text(params.groupId));
        if (!group || isGroupArchived(group)) return fail(404, 'Grupo não encontrado.', 'groupId');
        const groupClass = findClassByNameAndCourse(classes, group.studentClass, group.courseId);
        if (!groupClass) return fail(404, 'Grupo não encontrado.', 'groupId');
        if (!adminCanAccessClass(account, groupClass.name, groupClass.courseId)) return fail(403, outOfScopeMessage(account, 'O grupo solicitado'), 'groupId');
        if ((course && String(groupClass.courseId) !== String(course.id)) || (turma && turma !== groupClass)) {
            return fail(400, 'O grupo escolhido é de outra turma.', 'groupId', 'group_other_class');
        }
        turma = groupClass;
        grupo = {
            id: String(group.id),
            nome: text(group.nome) || 'Grupo sem nome',
            emails: new Set(groupMemberEmails(memory, group, { cls: groupClass })),
        };
        applied.groupId = grupo.id;
    }
    if (accepts('turma') && required('turma') && !turma) return fail(400, 'Escolha a turma.', 'studentClass', 'filter_required');
    if (turma) applied.studentClass = turma.name;

    let aluno = null;
    if (accepts('aluno') && (text(params.studentId) || text(params.studentEmail))) {
        aluno = text(params.studentId) ? findStudentById(memory, text(params.studentId)) : findStudentByEmail(memory, text(params.studentEmail));
        if (!aluno) return fail(404, 'Aluno não encontrado.', text(params.studentId) ? 'studentId' : 'studentEmail');
        if (!adminCanAccessStudent(account, aluno)) return fail(403, outOfScopeMessage(account, 'O aluno solicitado'), text(params.studentId) ? 'studentId' : 'studentEmail');
        // Na auditoria vai o id do aluno, nunca o e-mail (details não passa pela anonimização).
        applied.studentId = aluno.id || null;
    }
    if (accepts('aluno') && required('aluno') && !aluno) return fail(400, 'Escolha o aluno.', 'studentId', 'filter_required');

    let periodo = null;
    if (accepts('periodo')) {
        const period = resolvePeriod(params, hoje);
        if (!period.ok) return period;
        periodo = { de: period.de, ate: period.ate };
        applied.from = periodo.de;
        applied.to = periodo.ate;
    }

    let dias = null;
    if (accepts('dias')) {
        dias = Number.isInteger(params.dias) ? params.dias : REPORT_LIMITS.diasPadrao;
        applied.dias = dias;
    }

    let minFaltas = null;
    if (accepts('faltas')) {
        minFaltas = Number.isInteger(params.minFaltas) ? params.minFaltas : REPORT_LIMITS.faltasPadrao;
        applied.minFaltas = minFaltas;
    }

    // Turmas do relatório: a escolhida (ou a do grupo); sem turma, as do curso que a conta
    // vê; sem curso nem turma, todas as que ela vê.
    const turmas = turma
        ? [turma]
        : classes.filter(cls => cls && (!course || String(cls.courseId) === String(course.id)) && adminCanAccessClass(account, cls.name, cls.courseId))
            .sort((a, b) => compareText(a.name, b.name) || compareOrdinal(String(a.courseId || ''), String(b.courseId || '')));

    let disciplina = null;
    if (accepts('disciplina') && text(params.disciplinaId)) {
        const wanted = text(params.disciplinaId).toUpperCase();
        const ofCourse = (cls) => ((memory.courses || []).find(item => item && String(item.id) === String(cls.courseId)) || {}).disciplinas || [];
        const found = [...(course ? [course.disciplinas || []] : turmas.map(ofCourse))].flat()
            .find(item => item && String(item.id || '').toUpperCase() === wanted);
        // A disciplina que saiu do curso continua nos registros antigos de presença.
        const inRecords = !found && (memory.attendance || []).some(record => record && turmas.some(cls => record.studentClass === cls.name)
            && Array.isArray(record.aulas) && record.aulas.some(aula => aula && String(aula.disciplinaId || '').toUpperCase() === wanted));
        if (!found && !inRecords) return fail(404, 'Disciplina não encontrada neste curso.', 'disciplinaId');
        disciplina = { id: wanted, nome: (found && text(found.nome)) || wanted };
        applied.disciplinaId = wanted;
    }

    let situacao = null;
    if (accepts('situacao')) {
        situacao = Object.prototype.hasOwnProperty.call(SITUACOES, params.situacao) ? params.situacao : 'ativos';
        applied.situacao = situacao;
    }

    // Alunos de uma turma, no escopo da conta, pelos filtros de aluno, grupo e situação
    // (options.situacao muda a do pedido; padrão 'ativos': sem desligados nem anonimizados).
    const visibleStudents = filterStudentsForAdmin(Array.isArray(memory.students) ? memory.students : [], account);
    function alunosDaTurma(cls, options = {}) {
        if (!cls) return [];
        const which = options.situacao || situacao || 'ativos';
        return visibleStudents
            .filter(student => student && emailOf(student) && studentInClass(student, cls.name, cls.courseId))
            .filter(student => which === 'todos' || (!isClosedStudentStatus(student.status) && !isAnonymizedStudent(student)))
            .filter(student => !aluno || emailOf(student) === emailOf(aluno))
            .filter(student => !grupo || grupo.emails.has(emailOf(student)))
            .sort(studentSort);
    }

    const filtrosAplicados = [];
    if (course) filtrosAplicados.push({ id: 'curso', rotulo: FILTER_DEFS.curso.rotulo, valor: text(course.name) || String(course.id) });
    if (turma) filtrosAplicados.push({ id: 'turma', rotulo: FILTER_DEFS.turma.rotulo, valor: turma.name });
    if (grupo) filtrosAplicados.push({ id: 'grupo', rotulo: FILTER_DEFS.grupo.rotulo, valor: grupo.nome });
    if (aluno) filtrosAplicados.push({ id: 'aluno', rotulo: FILTER_DEFS.aluno.rotulo, valor: displayName(aluno) || maskPlaceholderEmails(emailOf(aluno)) });
    if (periodo) filtrosAplicados.push({ id: 'periodo', rotulo: FILTER_DEFS.periodo.rotulo, valor: `${formatDateBR(periodo.de)} a ${formatDateBR(periodo.ate)}` });
    if (dias !== null) filtrosAplicados.push({ id: 'dias', rotulo: FILTER_DEFS.dias.rotulo, valor: `${dias} ${dias === 1 ? 'dia' : 'dias'} ou mais` });
    if (minFaltas !== null) filtrosAplicados.push({ id: 'faltas', rotulo: FILTER_DEFS.faltas.rotulo, valor: `${minFaltas} ${minFaltas === 1 ? 'falta' : 'faltas'} ou mais` });
    if (disciplina) filtrosAplicados.push({ id: 'disciplina', rotulo: FILTER_DEFS.disciplina.rotulo, valor: disciplina.nome });
    if (situacao) filtrosAplicados.push({ id: 'situacao', rotulo: FILTER_DEFS.situacao.rotulo, valor: SITUACOES[situacao] });

    return {
        ok: true,
        ctx: Object.freeze({
            course,
            turma,
            turmas,
            grupo,
            aluno,
            periodo,
            dias,
            minFaltas,
            disciplina,
            situacao,
            hoje,
            now,
            fuso,
            alunosDaTurma,
            filtros: applied,
            filtrosAplicados,
        }),
    };
}

// Os filtros de uma definição (registro ou reportFilterDefinition) conferidos com o escopo
// da conta, sem rodar o build: { ok: true, ctx } ou a falha. Os boletins em lote usam isto
// para ter exatamente as mesmas regras de curso, turma, grupo e situação dos relatórios.
function resolveReportFilters(memory, account, definition, params = {}, { hoje, now = Date.now(), fuso = '' } = {}) {
    return resolveContext(memory || {}, account, definition, params || {}, { hoje, now, fuso });
}

// --------------------------------------------------------------- saída
function cleanCell(value, type) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'boolean') return value;
    const textValue = maskPlaceholderEmails(String(value));
    if (type === 'data' && !DATE_PATTERN.test(textValue)) return textValue || null;
    return textValue;
}

function normalizeBuilt(report, built) {
    const result = built && typeof built === 'object' ? built : {};
    const colunas = (Array.isArray(result.colunas) ? result.colunas : []).map((column, index) => {
        const id = text(column && column.id) || `c${index}`;
        const tipo = COLUMN_TYPES.includes(column && column.tipo) ? column.tipo : 'texto';
        const out = { id, rotulo: text(column && column.rotulo) || id, tipo };
        // cartao: ordem da coluna no cartão do celular (1 = logo abaixo do título); só
        // quando o relatório declara.
        const cartao = column && column.cartao;
        if (Number.isInteger(cartao) && cartao >= 1 && cartao <= 99) out.cartao = cartao;
        return out;
    });
    const linhas = (Array.isArray(result.linhas) ? result.linhas : []).map(row => {
        const source = row && typeof row === 'object' ? row : {};
        const out = {};
        colunas.forEach(column => { out[column.id] = cleanCell(source[column.id], column.tipo); });
        return out;
    });
    const avisos = (Array.isArray(result.avisos) ? result.avisos : [])
        .map(item => maskPlaceholderEmails(text(item && typeof item === 'object' ? item.texto : item)))
        .filter(Boolean);
    const resumo = result.resumo && typeof result.resumo === 'object' && !Array.isArray(result.resumo) ? result.resumo : {};
    return { colunas, linhas, avisos, resumo };
}

function numberBR(value, decimals = null) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '';
    const fixed = decimals === null
        ? (Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2))))
        : value.toFixed(decimals);
    return fixed.replace('.', ',');
}

// Célula como o CSV a escreve (Excel pt-BR): nota com uma casa e vírgula, número e pct
// com vírgula, data DD/MM/AAAA. Texto que não é número (ex.: 'anulada' numa coluna de
// nota) vai como veio.
function csvCellText(value, type) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
    if (typeof value === 'number') {
        if (type === 'nota') return numberBR(value, 1);
        return numberBR(value);
    }
    if (type === 'data') return formatDateBR(value) || value;
    if (type === 'dataHora') return formatDateTimeBR(value) || value;
    return value;
}

const XLSX_FORMATS = Object.freeze({ texto: 'texto', numero: 'numero', nota: 'nota', pct: 'numero', data: 'data', dataHora: 'dataHora' });

function reportCsv(result) {
    const header = result.colunas.map(column => column.rotulo);
    const rows = result.linhas.map(row => result.colunas.map(column => csvCellText(row[column.id], column.tipo)));
    return buildCsv([header, ...rows]);
}

function reportXlsx(result, { titulo = 'Relatório' } = {}) {
    const cabecalho = result.colunas.map(column => column.rotulo);
    const formatos = result.colunas.map(column => XLSX_FORMATS[column.tipo] || 'texto');
    const linhas = result.linhas.map(row => result.colunas.map(column => {
        const value = row[column.id];
        return typeof value === 'boolean' ? (value ? 'Sim' : 'Não') : value;
    }));
    return buildXlsx(linhas, { nomePlanilha: titulo, cabecalho, formatos });
}

function reportFileName(report, ctx, extension) {
    const parts = ['relatorio', safeFilePart(report.id)];
    if (ctx.course) parts.push(safeFilePart(ctx.course.name || ctx.course.id));
    if (ctx.turma) parts.push(safeFilePart(ctx.turma.name));
    parts.push(ctx.hoje);
    return `${parts.join('_')}.${extension}`;
}

// Roda o relatório: filtros, escopo, build e página. params é a query já conferida pelo
// REPORT_QUERY_SCHEMA. Devolve { ok: true, report, ctx, result, output } (output: 'tela',
// 'csv', 'xlsx' ou 'imprimir') ou a falha { ok: false, status, error, field?, code? }.
function runReport(memory, { account, report, params = {}, hoje, now = Date.now(), fuso = '' } = {}) {
    if (!report) return fail(404, 'Relatório não encontrado.', null, 'report_not_found');
    if (!canRunReport(account, report)) return fail(403, 'Sua conta não possui permissão para este relatório.', null, 'report_forbidden');
    const resolved = resolveContext(memory || {}, account, report, params, { hoje, now, fuso });
    if (!resolved.ok) return resolved;
    const ctx = resolved.ctx;
    const result = normalizeBuilt(report, report.build(memory, account, ctx));
    const format = text(params.format) || 'json';
    const output = format === 'csv' || format === 'xlsx' ? format : (text(params.imprimir) === '1' ? 'imprimir' : 'tela');
    const total = result.linhas.length;
    if (output !== 'tela' && total > REPORT_LIMITS.exportMax) {
        return {
            ...fail(400, `O relatório tem ${formatCount(total)} linhas e o máximo para baixar ou imprimir é ${formatCount(REPORT_LIMITS.exportMax)}. Filtre por período ou turma.`, null, 'too_many_rows'),
            total,
        };
    }
    return { ok: true, report, ctx, result, output, total };
}

// Corpo JSON da tela (página) e da impressão (tudo).
function reportPayload(run, { offset = 0, limit = REPORT_LIMITS.paginaPadrao } = {}) {
    const { report, ctx, result, output, total } = run;
    const all = output === 'imprimir';
    const start = all ? 0 : Math.max(0, Number(offset) || 0);
    const size = all ? total : Math.min(REPORT_LIMITS.paginaMax, Math.max(1, Number(limit) || REPORT_LIMITS.paginaPadrao));
    return {
        id: report.id,
        titulo: report.titulo,
        descricao: report.descricao,
        filtros: ctx.filtros,
        filtrosAplicados: ctx.filtrosAplicados,
        geradoEm: ctx.now,
        colunas: result.colunas,
        linhas: result.linhas.slice(start, start + size),
        total,
        offset: start,
        limit: size,
        resumo: result.resumo,
        avisos: result.avisos,
    };
}

// O que a auditoria guarda de uma exportação ou impressão: o relatório, o formato, os
// filtros (com o id do aluno, nunca o e-mail) e o número de linhas; nunca as linhas.
function reportAuditFields(run) {
    const { report, ctx, output, total } = run;
    return {
        action: output === 'imprimir' ? 'report_printed' : 'report_exported',
        category: 'document',
        ...(ctx.course ? { courseId: String(ctx.course.id) } : {}),
        ...(ctx.turma ? { studentClass: ctx.turma.name } : {}),
        ...(ctx.aluno ? { studentEmail: emailOf(ctx.aluno) } : {}),
        details: {
            reportId: report.id,
            titulo: report.titulo,
            ...(output === 'imprimir' ? {} : { format: output }),
            filtros: { ...ctx.filtros },
            linhas: total,
        },
    };
}

module.exports = {
    COLUMN_TYPES,
    FILTER_DEFS,
    REPORT_LIMITS,
    REPORT_QUERY_SCHEMA,
    canRunReport,
    csvCellText,
    daysBetween,
    findReport,
    listReports,
    registerReport,
    reportAuditFields,
    reportFilterDefinition,
    resolveReportFilters,
    reportCsv,
    reportFileName,
    reportPayload,
    reportXlsx,
    resolvePeriod,
    runReport,
};

// Relatórios da primeira leva (D7 do P4). Depois do module.exports: o arquivo deles chama
// registerReport deste módulo.
// reportDefinitions.js carrega, no fim, os módulos com relatório próprio (como
// guardianNotice.js): quem pede reports.js recebe o catálogo inteiro.
require('./reportDefinitions.js');
