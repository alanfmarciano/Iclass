// Mesclar dois cadastros do mesmo aluno (fase 3, C22 / P4-S4: CRIT-05; decisão D24 do P4).
//
// Quando o mesmo aluno tem dois cadastros (autocadastro e cadastro pela secretaria, e-mail
// digitado errado, planilha importada duas vezes), o administrador escolhe o que FICA e o
// que SAI. Tudo o que era do que sai passa para o que fica; o que sai continua na lista,
// Inativo, sem senha e sem turmas, com mergedInto (o id do que ficou), mergedAt e mergedBy.
// Nunca é apagado: o backup 'antes-mesclagem' (rota, antes de gravar) é o "desfazer".
//
// - planMerge(memory, { keepId, mergeId }) é a prévia: os dois cadastros lado a lado, as
//   contagens do que passa, as notas de prova que mudam de resultado (calculateAttemptResult
//   com as tentativas dos dois juntas), os conflitos e se algo bloqueia. Bloqueiam: prova
//   aberta agora por um dos dois numa aplicação em andamento (a mesclagem encerra as
//   sessões), duas tentativas abertas na mesma aplicação e o portão da turma encerrada
//   (reabra a turma antes): numa turma encerrada, nada que mude a nota ou a frequência do
//   que fica (prova ou tarefa só do que sai, prova dos dois com outro resultado, tarefa
//   dos dois com outra nota, dia de presença só do que sai ou em que passa a valer o
//   registro dele) nem que ponha o que fica na turma (turma encerrada não recebe
//   matrícula nova). Antes da rodada 3 do C22 só a colisão bloqueava, e a união passava.
//   O resto é aviso.
// - mergeStudentRecords(memory, { keepId, mergeId, actor, reason, req, at, today, backup })
//   grava na memória (a rota faz o backup antes e o db.save() depois). Primeiro os blocos
//   de hoje, os mesmos de renameStudentEmailEverywhere (adminStudents.js), trocando "renomear" por
//   "juntar" onde o mapa é por e-mail: progresso (união), caderno (os textos dos dois,
//   com separador), anotações (união; nota repetida junta), liberações individuais (vale a
//   do que fica), tempo extra e versão da prova (vale a do que fica). Depois os handlers
//   das coleções novas (studentDataHandlers.mergeStudentData, com a regra de colisão de
//   mergeOwnedRecords: entregas de tarefa, grupos, conversas, contatos com responsáveis,
//   histórico de matrícula, certificados, listas da aplicação de prova). Se qualquer passo
//   falha, a memória volta inteira ao que era (nada fica pela metade) e o pedido é recusado.
// - Quem é de quem: os contextos ('fica' e 'sai') são montados ANTES de mudar qualquer
//   coisa, com studentEmailOwnership (gradebook.js). Depois da mesclagem,
//   studentEmailOwnership do que ficou junta os e-mails dos cadastros mesclados nele
//   (mergedInto): anonimizar, apagar de vez e Meus dados do que ficou pegam também o que
//   ainda está com o e-mail do que saiu (a trilha de auditoria dele, os logins).
// - Presença no mesmo dia (curso, turma e data) nos dois (attendanceMergePlan): vale o
//   registro de maior peso (a chamada do professor vale mais que a marcação manual, que
//   vale mais que o registro do login) e, no empate, o do que fica. O do 'sai' que não
//   vale fica arquivado na coleção (archived, archivedAt e mergedFrom, a regra de colisão
//   de studentDataHandlers para coleção sem versões): nada é apagado, e a frequência, a
//   Chamada e o diário o ignoram (attendance.isArchivedAttendanceRecord). A escolha fica
//   gravada no registro, e não na ordem da lista, que muda ao reiniciar o servidor ou
//   restaurar um backup. O registro antigo sem curso é do mesmo dia que o do outro na
//   mesma turma e data (como na Chamada) e ganha o curso dele.
// - Pedidos de matrícula (enrollmentRequests) do 'sai' passam para o 'fica', com
//   mergedFrom; o pendente para um curso em que o 'fica' já está matriculado (ou já tem
//   pedido pendente) fica cancelado, com o motivo (mergeEnrollmentRequests).
// - Prova: a entrega do que sai passa a ser uma tentativa do que fica (o resultado da
//   prova segue a regra da aplicação: maior nota, última, média...). Na aplicação em que
//   os dois têm tentativa, as do que sai ganham número depois das do que fica (como na
//   nota restaurada da lixeira), na entrega e no estado da tentativa (studentExamState),
//   que muda de chave junto. Na prova antiga (chave sem aplicação), se o que fica já tem
//   a mesma chave, o estado do que sai fica onde está (é histórico; continua sendo do
//   aluno pela posse dos e-mails).
// - Não passam: os dados do cadastro (nome, e-mail, matrícula, aceites), a trilha de
//   auditoria (as entradas continuam com o e-mail do que saiu, na ficha dele; a cópia da
//   nota na lixeira passa, para restaurar no que ficou) e o registro de logins. Passam,
//   com aviso na prévia, a data de nascimento, o telefone, o telefone do responsável e o
//   responsável (cada um só quando o que fica não tem; o responsável vai inteiro, nome,
//   telefone, e-mail e parentesco juntos, nunca misturado com o do que fica) e as
//   adaptações de acessibilidade (somadas às do que fica; mergeProfile). Sem isso o
//   relatório "Responsáveis a avisar" ficava sem o contato (J4).
const studentData = require('./studentDataHandlers.js');
const { studentEmailOwnership, manualAssessmentTitle } = require('./gradebook.js');
const { calculateAttemptResult, roundGrade } = require('./submissionAttempts.js');
const {
    normalizeEmail,
    displayName,
    isAnonymizedStudent,
    isClosedStudentStatus,
    isMergedStudent,
    classEntryName,
    classEntryCourseId,
    studentClassEntries,
} = require('./students.js');
const { publicStudentEmail, isPlaceholderEmail } = require('./studentIdentity.js');
const { revokeStudentSession } = require('./authSessions.js');
const { recordAudit } = require('./audit.js');
const { logError } = require('./errorLog.js');
const { snapshotMemory, restoreMemory } = require('./studentLifecycle.js');
const studentNotes = require('./studentNotes.js');
const academicCalendar = require('./academicCalendar.js');
const assignments = require('./assignments.js');
const attendanceUtil = require('./attendance.js');
const enrollmentHistory = require('./enrollmentHistory.js');
const certificates = require('./certificates.js');
const { ACTIVE_APPLICATION_STATUSES, CLOSED_ATTEMPT_STATUSES, examStateKey } = require('./examApplications.js');

const MERGE_WORD = 'MESCLAR';
const REASON_MIN = 3;
const REASON_MAX = 500;
const MERGED_STATUS = 'Inativo';
// Motivo gravado no cadastro que saiu (Cadastros encerrados mostra): sem nome nem e-mail.
const MERGED_STATUS_REASON = 'Cadastro mesclado em outro cadastro do mesmo aluno.';
// Entre o texto do que fica e o do que sai, quando os dois escreveram na mesma unidade do
// caderno ou no mesmo trecho das anotações.
const TEXT_SEPARATOR = '\n\n---- Texto do outro cadastro (mesclagem) ----\n\n';
// Fim das recusas do portão da turma encerrada.
const REOPEN_HINT = 'Reabra a turma para mesclar; depois encerre de novo.';
// Pedido de matrícula pendente do 'sai' que não pode continuar pendente no 'fica'.
const MERGED_REQUEST_CANCEL_REASON = 'Cancelada na mesclagem de cadastros: o cadastro que ficou já está matriculado neste curso ou já tinha um pedido para ele.';

class StudentMergeError extends Error {
    constructor(status, message, { code, field, conflitos } = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.field = field;
        this.conflitos = conflitos;
    }
}

function mergeErrorBody(err) {
    const body = { success: false, error: err.message };
    if (err.code) body.code = err.code;
    if (err.field) body.field = err.field;
    if (Array.isArray(err.conflitos)) body.conflitos = err.conflitos;
    return body;
}

function list(value) {
    return Array.isArray(value) ? value : [];
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function own(map, key) {
    return isPlainObject(map) && Object.prototype.hasOwnProperty.call(map, key);
}

function text(value) {
    return String(value === undefined || value === null ? '' : value).trim();
}

function idText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

// "A", "B" e "C" (até 5; depois, reticências).
function quotedList(items) {
    const shown = items.slice(0, 5).map(item => `"${item}"`);
    const tail = items.length > shown.length ? ', ...' : '';
    if (shown.length <= 1) return `${shown.join('')}${tail}`;
    return `${shown.slice(0, -1).join(', ')} e ${shown[shown.length - 1]}${tail}`;
}

function dayCount(count) {
    return count === 1 ? '1 dia' : `${count} dias`;
}

// ------------------------------------------------------------ pedido
// Confere o corpo: os dois ids e, na confirmação, a palavra e o motivo. Devolve
// { keepId, mergeId, reason } ou lança StudentMergeError (400).
function validateMergeRequest(body, { confirm = false } = {}) {
    const input = isPlainObject(body) ? body : {};
    const keepId = idText(input.keepId);
    const mergeId = idText(input.mergeId);
    if (!keepId) throw new StudentMergeError(400, 'Escolha o cadastro que fica.', { field: 'keepId' });
    if (!mergeId) throw new StudentMergeError(400, 'Escolha o cadastro que vai ser mesclado.', { field: 'mergeId' });
    if (!confirm) return { keepId, mergeId };
    if (typeof input.confirm !== 'string' || input.confirm.trim().toUpperCase() !== MERGE_WORD) {
        throw new StudentMergeError(400, `Digite ${MERGE_WORD} para confirmar.`, { code: 'confirm_required', field: 'confirm' });
    }
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
        throw new StudentMergeError(400, `Informe o motivo (de ${REASON_MIN} a ${REASON_MAX} caracteres).`, { code: 'reason_required', field: 'reason' });
    }
    return { keepId, mergeId, reason };
}

// Os dois cadastros, ou a recusa: mesmo cadastro (400), não achado (404), anonimizado ou
// já mesclado (409).
function findPair(memory, keepId, mergeId) {
    if (keepId === mergeId) throw new StudentMergeError(400, 'Escolha dois cadastros diferentes.', { code: 'same_student' });
    const students = list(memory && memory.students);
    const fica = students.find(student => student && student.id === keepId) || null;
    const sai = students.find(student => student && student.id === mergeId) || null;
    if (!fica || !sai) throw new StudentMergeError(404, 'Aluno não encontrado. Atualize a página e escolha de novo.', { code: 'student_not_found' });
    [fica, sai].forEach(student => {
        if (isAnonymizedStudent(student)) {
            throw new StudentMergeError(409, `O cadastro de ${displayName(student) || 'aluno'} está anonimizado e não pode ser mesclado.`, { code: 'student_anonymized' });
        }
        if (isMergedStudent(student)) {
            throw new StudentMergeError(409, `O cadastro de ${displayName(student) || 'aluno'} já foi mesclado em outro. Escolha o cadastro que ficou.`, { code: 'student_merged' });
        }
    });
    if (!normalizeEmail(fica.email) || !normalizeEmail(sai.email)) {
        throw new StudentMergeError(409, 'Um dos cadastros está sem e-mail interno. Abra e salve a ficha antes de mesclar.', { code: 'student_without_key' });
    }
    return { fica, sai };
}

// ------------------------------------------------------------ quem é de quem
// Contextos dos dois (studentDataHandlers.studentContextFrom), montados antes de mudar
// qualquer coisa. isSai(valor, registro, tipo): o registro com esse e-mail é do que sai
// (e não também do que fica, que é quem ganha na dúvida).
function mergeContexts(memory, fica, sai) {
    const ficaOwnership = studentEmailOwnership(memory, fica.email);
    const saiOwnership = studentEmailOwnership(memory, sai.email);
    const ficaCtx = studentData.studentContextFrom(fica, ficaOwnership);
    const saiCtx = studentData.studentContextFrom(sai, saiOwnership);
    const isSai = (value, record = null, kind = 'renamed') => {
        if (!normalizeEmail(value)) return false;
        return saiCtx.owns(value, record, kind) && !ficaCtx.owns(value, record, kind);
    };
    const isFica = (value, record = null, kind = 'renamed') => !!normalizeEmail(value) && ficaCtx.owns(value, record, kind);
    return { ficaCtx, saiCtx, isSai, isFica };
}

// ------------------------------------------------------------ leitura para a prévia
function examTitle(memory, examKey) {
    const key = text(examKey);
    const evaluation = memory && memory.evaluations && memory.evaluations[key];
    if (evaluation && (evaluation.title || evaluation.name)) return text(evaluation.title || evaluation.name);
    for (const course of list(memory && memory.courses)) {
        for (const module of list(course && course.structure)) {
            const unit = list(module && (module.units || module.items)).find(item => item && item.avaliacaoKey === key);
            if (unit && (unit.name || unit.title)) return text(unit.name || unit.title);
        }
    }
    const manual = manualAssessmentTitle(list(memory && memory.classes), key);
    if (manual) return manual;
    return key.replace(/_/g, ' ') || 'Prova';
}

function courseName(memory, courseId) {
    const course = list(memory && memory.courses).find(item => item && String(item.id) === String(courseId));
    return course ? text(course.name) || text(course.id) : text(courseId);
}

function findClass(memory, name, courseId) {
    return list(memory && memory.classes).find(cls => cls && cls.name === name && (!courseId || !cls.courseId || String(cls.courseId) === String(courseId))) || null;
}

// Turmas em que um registro de presença conta: a do curso dele; registro antigo sem curso,
// toda turma com aquele nome, porque a frequência da turma (gradebook.classAttendanceByEmail)
// conta o registro sem curso em todas elas. Com nomes repetidos, só as turmas de que um dos
// dois cadastros é ou foi aluno (matrícula atual ou histórico); se nenhuma for, todas (na
// dúvida, o portão da turma encerrada bloqueia). Antes (C22) devolvia nenhuma com nomes
// repetidos e a mesclagem passava mudando a frequência da turma encerrada (J4).
function attendanceClasses(memory, record, students = []) {
    const name = text(record && record.studentClass);
    if (!name) return [];
    const courseId = text(record && record.courseId);
    const classes = list(memory && memory.classes).filter(cls => cls && cls.name === name);
    if (courseId) return classes.filter(cls => String(cls.courseId || '') === courseId).slice(0, 1);
    if (classes.length <= 1) return classes;
    const courses = new Set();
    students.forEach(student => {
        const entries = [...studentClassEntries(student), ...list(student && student[enrollmentHistory.HISTORY_FIELD])];
        entries.forEach(entry => {
            if (!entry || typeof entry !== 'object' || text(entry.name) !== name) return;
            if (text(entry.courseId)) courses.add(text(entry.courseId));
        });
    });
    const mine = classes.filter(cls => courses.has(String(cls.courseId || '')));
    return mine.length ? mine : classes;
}

function submissionCourse(sub) {
    return text((sub && sub.student && sub.student.courseId) || (sub && sub.courseId));
}

function submissionClass(sub) {
    return text((sub && sub.student && sub.student.studentClass) || (sub && sub.studentClass));
}

// Grupo da prova sem o e-mail (o attemptGroupKey de submissionAttempts.js sem o aluno).
function groupKeyWithoutEmail(sub) {
    const scope = sub && sub.applicationId ? `application:${sub.applicationId}` : `legacy-exam:${text(sub && sub.examKey)}`;
    return [submissionCourse(sub), submissionClass(sub), scope].join('::');
}

function studentSummary(memory, student) {
    const lastLogin = Number(student.lastLoginAt) || (student.loginTime ? Date.parse(student.loginTime) : NaN);
    return {
        id: student.id,
        nome: text(student.name),
        nomeSocial: text(student.nomeSocial),
        email: publicStudentEmail(student),
        semEmail: isPlaceholderEmail(student.email),
        matricula: text(student.matricula),
        situacao: text(student.status) || 'Ativo',
        turmas: studentClassEntries(student).map(entry => ({ nome: entry.name, curso: courseName(memory, entry.courseId), courseId: entry.courseId })),
        criadoEm: Number(student.createdAt) || (student.createdAt ? Date.parse(student.createdAt) || null : null),
        ultimoAcesso: Number.isFinite(lastLogin) && lastLogin > 0 ? lastLogin : null,
    };
}

function notesCount(root, emails) {
    return emails.reduce((sum, email) => {
        const { map } = studentNotes.studentMap(root, email);
        return sum + Object.keys(map).filter(key => text(studentNotes.noteForScreen(map[key]))).length;
    }, 0);
}

function annotationsCount(root, emails) {
    return emails.reduce((sum, email) => {
        const { map } = studentNotes.studentMap(root, email, { kind: 'annotations' });
        return sum + Object.values(map).reduce((inner, unit) => inner + (isPlainObject(unit) ? Object.keys(unit).length : 1), 0);
    }, 0);
}

// Unidades concluídas: '<chave>#itens' (seções e atividades de uma página web em estudo,
// fase 4, AG9c) não é unidade e não entra na conta "N unidades concluídas" da prévia; a
// mesclagem continua juntando a lista (mergeProgress).
function progressCount(root, emails) {
    return emails.reduce((sum, email) => {
        const map = own(root, email) && isPlainObject(root[email]) ? root[email] : {};
        return sum + Object.entries(map).filter(([key, value]) => !key.includes('#') && hasProgress(value)).length;
    }, 0);
}

// E-mails que são chave de um mapa (progresso, caderno, anotações, liberações) e são do
// que sai.
function saiKeys(map, isSai) {
    return isPlainObject(map) ? Object.keys(map).filter(key => isSai(key, null, 'renamed')) : [];
}

function attendanceDayKey(record) {
    return `${text(record.studentClass)}::${text(record.date) || text(record.id)}`;
}

// Presença no mesmo dia nos dois (ver o começo do arquivo). Só os registros que contam
// (attendance.countsInAttendance) entram na conta. Para cada registro do 'sai' num dia em
// que o 'fica' tem registro: peso (originRank) igual ou menor que o maior do 'fica' no
// dia, ele fica arquivado (archive); maior, ele passa e vale (wins: o dia muda de
// situação quando o registro que vale muda de statusKey). A prévia e a mesclagem usam o
// mesmo plano, montado com o estado de agora. Devolve { sameDays, archive, fill,
// changedDays: [{ key, before, after, courseId }], newDays: [{ key, record }] } (newDays:
// os registros do 'sai' de um dia que o 'fica' não tem, que entram na frequência dele).
// O dia é curso, turma e data. Registro antigo sem curso (de versões antigas) é do mesmo
// dia que o registro do outro cadastro na mesma turma e data quando o outro tem um curso
// só ali (a Chamada já trata os dois como o mesmo dia, _isRosterDayRecord de adminAttendance.js):
// ele entra na conta com esse curso, e a mesclagem grava o curso nele (fill: registro ->
// curso). Assim a frequência, que separa o dia por curso (attendance.dedupeByDate), não
// conta o dia duas vezes depois da mesclagem (rodada 2 do C22).
function attendanceMergePlan(attendance, isFica, isSai) {
    const counted = list(attendance).filter(record => record && attendanceUtil.countsInAttendance(record));
    const ficaRecords = counted.filter(record => isFica(record.studentEmail, record));
    const saiRecords = counted.filter(record => isSai(record.studentEmail, record));
    const coursesByDay = records => {
        const byDay = new Map();
        records.forEach(record => {
            const courseId = text(record.courseId);
            if (!courseId) return;
            const day = attendanceDayKey(record);
            if (!byDay.has(day)) byDay.set(day, new Set());
            byDay.get(day).add(courseId);
        });
        return byDay;
    };
    const fill = new Map();
    const resolveCourse = (records, otherCourses) => records.forEach(record => {
        if (text(record.courseId)) return;
        const courses = otherCourses.get(attendanceDayKey(record));
        if (courses && courses.size === 1) fill.set(record, [...courses][0]);
    });
    resolveCourse(ficaRecords, coursesByDay(saiRecords));
    resolveCourse(saiRecords, coursesByDay(ficaRecords));
    const keyOf = record => `${fill.has(record) ? fill.get(record) : text(record.courseId)}::${attendanceDayKey(record)}`;

    const ficaByKey = new Map();
    ficaRecords.forEach(record => {
        const key = keyOf(record);
        if (!ficaByKey.has(key)) ficaByKey.set(key, []);
        ficaByKey.get(key).push(record);
    });
    const sameDays = new Set();
    const archive = new Set();
    const wins = new Map();
    const newDays = [];
    saiRecords.forEach(record => {
        const key = keyOf(record);
        const dayRecords = ficaByKey.get(key);
        if (!dayRecords) {
            // Dia que só o 'sai' tem: entra na frequência do 'fica'.
            newDays.push({ key, record });
            return;
        }
        sameDays.add(key);
        const best = Math.max(...dayRecords.map(attendanceUtil.originRank));
        if (attendanceUtil.originRank(record) <= best) {
            archive.add(record);
            return;
        }
        if (!wins.has(key)) wins.set(key, []);
        wins.get(key).push(record);
    });
    // Só ganha o curso o registro de um dia que os dois têm (o que não tem par fica como
    // estava).
    [...fill.keys()].forEach(record => { if (!sameDays.has(keyOf(record))) fill.delete(record); });
    const changedDays = [];
    wins.forEach((records, key) => {
        const before = attendanceUtil.effectiveDayRecord(ficaByKey.get(key));
        const after = attendanceUtil.effectiveDayRecord(records);
        if (!before || !after || attendanceUtil.statusKey(after) === attendanceUtil.statusKey(before)) return;
        changedDays.push({ key, before, after, courseId: fill.has(after) ? fill.get(after) : text(after.courseId) });
    });
    return { sameDays, archive, fill, changedDays, newDays };
}

// Tentativas abertas (studentExamState) de um contexto: [{ key, state, application }].
function openAttemptsOf(memory, owns) {
    const applications = new Map(list(memory && memory.examApplications).filter(Boolean).map(item => [item.id, item]));
    return Object.entries(isPlainObject(memory && memory.studentExamState) ? memory.studentExamState : {})
        .filter(([, state]) => state && typeof state === 'object' && !CLOSED_ATTEMPT_STATUSES.has(state.status) && owns(state.studentEmail))
        .map(([key, state]) => ({ key, state, application: state.applicationId ? applications.get(state.applicationId) || null : null }));
}

// Prévia (ver o começo do arquivo). Lança StudentMergeError se os dois não podem ser
// mesclados; senão devolve a prévia com os contextos (que a mesclagem usa).
function planMerge(memory, { keepId, mergeId } = {}) {
    const { fica, sai } = findPair(memory, keepId, mergeId);
    const ctx = mergeContexts(memory, fica, sai);
    const { isSai, isFica, saiCtx } = ctx;
    const ficaName = displayName(fica) || 'o cadastro que fica';
    const saiName = displayName(sai) || 'o cadastro que sai';
    const conflitos = [];
    const add = (tipo, mensagem, bloqueia = false) => conflitos.push({ tipo, mensagem, bloqueia });

    // Notas de prova: o que passa e o resultado que muda.
    const submissions = list(memory.submissions).filter(sub => sub && sub.student && typeof sub.student === 'object');
    const saiSubs = submissions.filter(sub => isSai(sub.student.email, sub));
    const ficaSubs = submissions.filter(sub => isFica(sub.student.email, sub));
    const groups = new Map();
    const groupOf = key => {
        if (!groups.has(key)) groups.set(key, { fica: [], sai: [] });
        return groups.get(key);
    };
    ficaSubs.forEach(sub => groupOf(groupKeyWithoutEmail(sub)).fica.push(sub));
    saiSubs.forEach(sub => groupOf(groupKeyWithoutEmail(sub)).sai.push(sub));
    const notasQueMudam = [];
    // Prova feita só pelo que sai numa turma encerrada: o que fica ganha a nota (portão da
    // turma encerrada; ver closedClassGate). Turma -> títulos.
    const closedSaiExams = new Map();
    groups.forEach(group => {
        if (!group.sai.length) return;
        if (!group.fica.length) {
            const cls = academicCalendar.classOfSubmission(memory, group.sai[0]);
            if (cls && academicCalendar.isClassClosed(cls)) {
                if (!closedSaiExams.has(cls)) closedSaiExams.set(cls, []);
                closedSaiExams.get(cls).push(examTitle(memory, group.sai[0].examKey));
            }
            return;
        }
        const antes = calculateAttemptResult(group.fica);
        const outro = calculateAttemptResult(group.sai);
        const depois = calculateAttemptResult([...group.fica, ...group.sai]);
        const before = antes.score === null ? null : roundGrade(antes.score);
        const after = depois.score === null ? null : roundGrade(depois.score);
        if (before === after) return;
        const sample = group.fica[0];
        const turma = submissionClass(sample);
        const courseId = submissionCourse(sample);
        const cls = findClass(memory, turma, courseId);
        const turmaEncerrada = !!(cls && academicCalendar.isClassClosed(cls));
        notasQueMudam.push({
            prova: examTitle(memory, sample.examKey),
            turma,
            curso: courseName(memory, courseId || (cls && cls.courseId)),
            antes: before,
            doOutro: outro.score === null ? null : roundGrade(outro.score),
            depois: after,
            turmaEncerrada,
        });
        if (turmaEncerrada) {
            add('nota_turma_encerrada', `A nota de "${examTitle(memory, sample.examKey)}" na turma ${turma} muda com a mesclagem, e a turma está encerrada. ${REOPEN_HINT}`, true);
        }
    });
    notasQueMudam.sort((a, b) => a.turma.localeCompare(b.turma, 'pt-BR') || a.prova.localeCompare(b.prova, 'pt-BR'));
    closedSaiExams.forEach((titles, cls) => {
        const unique = [...new Set(titles)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
        const what = unique.length === 1 ? `A nota da prova "${unique[0]}"` : `As notas de ${unique.length} provas (${quotedList(unique)})`;
        add('nota_turma_encerrada', `${what} do cadastro que sai, na turma ${cls.name}, ${unique.length === 1 ? 'passa' : 'passam'} a contar para o que fica, e a turma está encerrada. ${REOPEN_HINT}`, true);
    });

    // Tentativas abertas: as duas na mesma aplicação bloqueiam; uma prova aberta agora
    // (aplicação em andamento) também, porque a mesclagem encerra as sessões dos dois.
    const ficaOpen = openAttemptsOf(memory, value => isFica(value));
    const saiOpen = openAttemptsOf(memory, value => isSai(value));
    const doubled = new Set();
    saiOpen.forEach(item => {
        const appId = item.state.applicationId;
        if (!appId || !ficaOpen.some(other => other.state.applicationId === appId)) return;
        if (doubled.has(appId)) return;
        doubled.add(appId);
        const title = examTitle(memory, (item.application && item.application.examKey) || item.state.examKey);
        add('duas_tentativas_abertas', `Os dois cadastros têm uma tentativa aberta na prova "${title}". Encerre a aplicação no Monitor (ou espere as entregas) antes de mesclar.`, true);
    });
    [[ficaOpen, ficaName], [saiOpen, saiName]].forEach(([items, name]) => {
        items.forEach(item => {
            if (!item.application || !ACTIVE_APPLICATION_STATUSES.has(item.application.status)) return;
            if (doubled.has(item.application.id)) return;
            const title = examTitle(memory, item.application.examKey || item.state.examKey);
            add('prova_em_andamento', `${name} está com a prova "${title}" aberta agora. Espere a entrega (ou encerre a aplicação no Monitor) antes de mesclar: a mesclagem encerra a sessão dos dois.`, true);
        });
    });

    // Presença no mesmo dia e turma (attendanceMergePlan).
    const attendance = list(memory.attendance).filter(Boolean);
    const saiAttendance = attendance.filter(record => isSai(record.studentEmail, record));
    const attendancePlan = attendanceMergePlan(attendance, isFica, isSai);
    const sameDays = attendancePlan.sameDays;
    if (sameDays.size) {
        add('presenca_no_mesmo_dia', `Em ${sameDays.size === 1 ? '1 dia' : `${sameDays.size} dias`} os dois têm presença na mesma turma. Vale o registro de maior peso (a chamada do professor vale mais que a marcação manual e o registro do login) e, no empate, o do cadastro que fica; o outro fica guardado, fora da frequência.`);
    }
    // A frequência do que fica numa turma encerrada muda: dia em que o registro do que sai,
    // de peso maior, passa a valer com outra marcação (changedDays) ou dia que só o que sai
    // tem e entra na conta (newDays). Bloqueia, como a nota (portão da turma encerrada).
    const closedDays = new Map();
    const closedDay = (cls, field) => {
        if (!cls || !academicCalendar.isClassClosed(cls)) return;
        if (!closedDays.has(cls)) closedDays.set(cls, { changed: 0, added: 0, moved: 0 });
        closedDays.get(cls)[field] += 1;
    };
    // Dia sem curso nos dois registros: como no newDays, toda turma com aquele nome em que a
    // frequência conta o registro (attendanceClasses), não só a primeira da lista (J4: com a
    // turma aberta antes da encerrada de mesmo nome, a mesclagem passava e mudava a
    // frequência da encerrada).
    attendancePlan.changedDays.forEach(({ after, courseId }) => {
        const classes = courseId ? [findClass(memory, text(after.studentClass), courseId)] : attendanceClasses(memory, after, [fica, sai]);
        classes.forEach(cls => closedDay(cls, 'changed'));
    });
    attendancePlan.newDays.forEach(({ record }) => attendanceClasses(memory, record, [fica, sai]).forEach(cls => closedDay(cls, 'added')));
    // Registro sem curso do que fica que ganha o curso do registro do outro no mesmo dia
    // (fill): hoje ele conta em toda turma com aquele nome (attendanceClasses); depois, só
    // na turma do curso preenchido. Turma encerrada de mesmo nome em outro curso perderia
    // o dia sem aviso (J4, rodada 2: 9ENC encerrada no curso C e 9ENC aberta em outro
    // curso, frequência da encerrada de 100% para nenhum registro). O registro sem curso
    // do que sai não entra aqui: antes ele não contava para o que fica, e o dia dele já é
    // conferido em changedDays.
    attendancePlan.fill.forEach((courseId, record) => {
        if (!isFica(record.studentEmail, record)) return;
        attendanceClasses(memory, record, [fica, sai])
            // Turma sem curso (cadastro antigo) conta o registro com qualquer curso.
            .filter(cls => text(cls.courseId) && String(cls.courseId) !== String(courseId))
            .forEach(cls => closedDay(cls, 'moved'));
    });
    closedDays.forEach(({ changed, added, moved }, cls) => {
        const parts = [];
        if (changed) parts.push(`em ${dayCount(changed)} passa a valer o registro do outro cadastro, de maior peso`);
        if (added) parts.push(`${dayCount(added)} que só o cadastro que sai tem ${added === 1 ? 'entra' : 'entram'} na conta`);
        if (moved) parts.push(`em ${dayCount(moved)} o registro sem curso do cadastro que fica passa a ser do outro curso e deixa de contar nesta turma`);
        add('presenca_turma_encerrada', `A frequência na turma ${cls.name} muda com a mesclagem (${parts.join('; ')}), e a turma está encerrada. ${REOPEN_HINT}`, true);
    });

    // Entregas de tarefa nos dois (a regra de colisão junta as versões).
    const tasks = new Map(list(memory.assignments).filter(Boolean).map(task => [String(task.id), task]));
    const saiTaskIds = new Set(list(memory.assignmentSubmissions).filter(sub => sub && isSai(sub.studentEmail, sub)).map(sub => String(sub.assignmentId || '')).filter(Boolean));
    const bothTasks = [...new Set(list(memory.assignmentSubmissions).filter(sub => sub && isFica(sub.studentEmail, sub) && saiTaskIds.has(String(sub.assignmentId || ''))).map(sub => String(sub.assignmentId)))];
    if (bothTasks.length) {
        const titles = bothTasks.map(id => text(tasks.get(id) && tasks.get(id).title) || 'Tarefa').slice(0, 5);
        add('tarefa_nos_dois', `Os dois entregaram ${bothTasks.length === 1 ? 'a tarefa' : `${bothTasks.length} tarefas`} (${titles.join(', ')}${bothTasks.length > titles.length ? '...' : ''}): as entregas viram versões de uma só, e vale a correção do cadastro que fica.`);
    }
    // Na tarefa dos dois vale a nota do que fica: se a do que sai era outra (e havia nota),
    // o resultado do aluno na tarefa muda. Na turma encerrada isso bloqueia, como a nota de
    // prova (o portão da turma encerrada: nota não muda sem reabrir).
    bothTasks.forEach(id => {
        const task = tasks.get(id);
        const cls = task ? findClass(memory, text(task.studentClass), text(task.courseId)) : null;
        if (!cls || !academicCalendar.isClassClosed(cls)) return;
        const scoreOf = predicate => {
            const sub = list(memory.assignmentSubmissions).find(item => item && String(item.assignmentId || '') === id && predicate(item.studentEmail, item));
            const grade = sub ? assignments.normalizeSubmission(sub).grade : null;
            return grade && typeof grade.finalScore === 'number' ? grade.finalScore : null;
        };
        const saiScore = scoreOf(isSai);
        if (saiScore === null || saiScore === scoreOf(isFica)) return;
        add('nota_turma_encerrada', `A nota da tarefa "${text(task.title) || 'Tarefa'}" na turma ${cls.name} muda com a mesclagem (vale a do cadastro que fica), e a turma está encerrada. ${REOPEN_HINT}`, true);
    });
    // Tarefa entregue só pelo que sai numa turma encerrada: a entrega (e a nota, se houver)
    // passa a ser do que fica, e a situação dele na tarefa muda. Turma -> títulos.
    const closedSaiTasks = new Map();
    [...saiTaskIds].filter(id => !bothTasks.includes(id)).forEach(id => {
        const task = tasks.get(id);
        const cls = task ? findClass(memory, text(task.studentClass), text(task.courseId)) : null;
        if (!cls || !academicCalendar.isClassClosed(cls)) return;
        if (!closedSaiTasks.has(cls)) closedSaiTasks.set(cls, []);
        closedSaiTasks.get(cls).push(text(task.title) || 'Tarefa');
    });
    closedSaiTasks.forEach((titles, cls) => {
        const unique = [...new Set(titles)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
        const what = unique.length === 1 ? `A entrega da tarefa "${unique[0]}"` : `As entregas de ${unique.length} tarefas (${quotedList(unique)})`;
        add('nota_turma_encerrada', `${what} do cadastro que sai, na turma ${cls.name}, ${unique.length === 1 ? 'passa' : 'passam'} para o que fica, e a turma está encerrada. ${REOPEN_HINT}`, true);
    });

    // Caderno: unidade escrita nos dois.
    const ficaEmail = normalizeEmail(fica.email);
    const ficaNotes = studentNotes.studentMap(memory.notes, ficaEmail).map;
    const bothNotes = saiKeys(memory.notes, isSai).reduce((sum, email) => {
        const { map } = studentNotes.studentMap(memory.notes, email);
        return sum + Object.keys(map).filter(key => text(studentNotes.noteForScreen(map[key])) && text(studentNotes.noteForScreen(ficaNotes[key])) && studentNotes.noteForScreen(map[key]) !== studentNotes.noteForScreen(ficaNotes[key])).length;
    }, 0);
    if (bothNotes) {
        add('caderno_nos_dois', `Em ${bothNotes === 1 ? '1 unidade' : `${bothNotes} unidades`} do caderno os dois escreveram: os textos ficam juntos, primeiro o do cadastro que fica.`);
    }

    // Tempo extra e versão da prova dados aos dois na mesma aplicação: vale o do que fica.
    let bothAdjustments = 0;
    list(memory.examApplications).forEach(application => {
        ['studentAdjustments', 'studentVersions'].forEach(field => {
            const map = application && application[field];
            if (!isPlainObject(map)) return;
            if (Object.keys(map).some(key => isSai(key)) && Object.keys(map).some(key => isFica(key))) bothAdjustments += 1;
        });
    });
    if (bothAdjustments) {
        add('ajuste_de_prova_nos_dois', 'Os dois têm tempo extra ou versão da prova marcados na mesma aplicação: vale o do cadastro que fica.');
    }

    // Situações e turmas.
    const ficaClosed = isClosedStudentStatus(fica.status || 'Ativo');
    const saiClosed = isClosedStudentStatus(sai.status || 'Ativo');
    if (ficaClosed && !saiClosed) {
        add('cadastro_que_fica_encerrado', `O cadastro que fica está ${text(fica.status) || 'encerrado'} e o que sai está ${text(sai.status) || 'Ativo'}. Confira se escolheu o certo para ficar (use "Trocar").`);
    }
    const ficaEntries = studentClassEntries(fica);
    const newEntries = studentClassEntries(sai).filter(entry => !ficaEntries.some(other => other.name === entry.name && (!other.courseId || !entry.courseId || other.courseId === entry.courseId)));
    if (newEntries.length && saiClosed) {
        add('turmas_no_historico', `O cadastro que sai está ${text(sai.status) || 'encerrado'}: as turmas dele (${newEntries.map(entry => entry.name).join(', ')}) entram só no histórico de matrículas do que fica.`);
    }
    // Turma encerrada não recebe matrícula nova (como a matrícula em lote e a ficha, 409
    // class_closed): o que fica não ganha a turma encerrada do que sai.
    if (!saiClosed) {
        const closedNew = [...new Set(newEntries.map(entry => findClass(memory, entry.name, entry.courseId)).filter(cls => cls && academicCalendar.isClassClosed(cls)))];
        closedNew.forEach(cls => {
            add('turma_encerrada', `A turma ${cls.name}, do cadastro que sai, está encerrada e não recebe matrícula nova: o cadastro que fica não pode entrar nela. ${REOPEN_HINT}`, true);
        });
    }
    profileWarnings(fica, sai, add);
    if (text(fica.matricula) && text(sai.matricula) && text(fica.matricula).toLowerCase() !== text(sai.matricula).toLowerCase()) {
        add('matricula_diferente', `O cadastro que fica continua com a matrícula ${text(fica.matricula)}; a matrícula ${text(sai.matricula)} do que sai deixa de valer para entrar no IClass.`);
    }
    // O que fica sem e-mail (D23, e-mail interno) e o que sai com e-mail de verdade: o
    // e-mail continua no cadastro mesclado, que não muda mais, e não pode ser posto no que
    // fica depois ("E-mail já cadastrado para outro aluno"). Só aviso: "Trocar" resolve.
    const saiPublicEmail = isPlaceholderEmail(sai.email) ? '' : text(sai.email).toLowerCase();
    if (isPlaceholderEmail(fica.email) && saiPublicEmail) {
        add('email_no_cadastro_que_sai', `O cadastro que fica não tem e-mail e o que sai usa ${saiPublicEmail}. Depois de mesclar, esse e-mail continua no cadastro mesclado e não pode ser posto no que fica. Para manter o e-mail, use "Trocar" e deixe como Fica o cadastro que tem o e-mail.`);
    }

    // Pedidos de matrícula aguardando aprovação no que sai (mergeEnrollmentRequests): com
    // os cursos do que fica depois da mesclagem (as turmas do que sai entram nele).
    const requestPlan = enrollmentRequestPlan(fica, sai, [...ficaEntries, ...(saiClosed ? [] : newEntries)]);
    if (requestPlan.keep.length) {
        const names = requestPlan.keep.map(item => courseName(memory, item.courseId)).join(', ');
        add('pedido_de_matricula', `${requestPlan.keep.length === 1 ? 'O pedido de matrícula' : `Os ${requestPlan.keep.length} pedidos de matrícula`} do cadastro que sai (${names}) ${requestPlan.keep.length === 1 ? 'passa' : 'passam'} para o que fica, aguardando aprovação em Matrículas.`);
    }
    if (requestPlan.cancel.length) {
        const names = requestPlan.cancel.map(item => courseName(memory, item.courseId)).join(', ');
        add('pedido_de_matricula_cancelado', `${requestPlan.cancel.length === 1 ? 'O pedido de matrícula' : `Os ${requestPlan.cancel.length} pedidos de matrícula`} do cadastro que sai (${names}) ${requestPlan.cancel.length === 1 ? 'fica cancelado' : 'ficam cancelados'}: o cadastro que fica já está matriculado nesse curso ou já tem um pedido para ele.`);
    }

    // Certificado emitido nos dois para o mesmo curso e turma: os dois continuam válidos
    // (o código impresso continua conferível) e o do 'sai' fica arquivado (handler de
    // certificates.js); a escola decide qual cancelar depois.
    const ficaCertificateKeys = new Set(list(memory.certificates).filter(item => item && isFica(item.studentEmail, item)).map(certificates.certificateMergeKey).filter(Boolean));
    const bothCertificates = list(memory.certificates).filter(item => item && isSai(item.studentEmail, item) && ficaCertificateKeys.has(certificates.certificateMergeKey(item)));
    if (bothCertificates.length) {
        const names = [...new Set(bothCertificates.map(item => courseName(memory, item.courseId)))].join(', ');
        add('certificado_nos_dois', `Os dois têm certificado emitido do mesmo curso e turma (${names}). Os dois continuam válidos, com o código impresso; o do cadastro que sai fica arquivado, marcado na ficha. Depois de mesclar, cancele na ficha do aluno o que não deve valer.`);
    }

    // Contagens do que passa para o que fica.
    const saiEmails = saiCtx.emails.filter(email => isSai(email));
    const forum = list(memory.forum).filter(Boolean);
    const forumCount = forum.filter(comment => isSai(comment.studentEmail, comment)).length
        + forum.reduce((sum, comment) => sum + list(comment.replies).filter(reply => reply && isSai(reply.authorEmail, reply, replyKind(reply))).length, 0);
    const handlerCounts = studentData.countStudentData(memory, saiCtx);
    const labels = studentData.studentDataCountLabels();
    const coreHandlerKeys = new Set(['certificates', enrollmentHistory.HISTORY_FIELD]);
    const outros = Object.keys(handlerCounts)
        .filter(key => !coreHandlerKeys.has(key) && handlerCounts[key] > 0 && labels[key])
        .map(key => ({ chave: key, rotulo: labels[key], quantidade: handlerCounts[key] }));
    const contagens = {
        notas: saiSubs.length,
        presencas: saiAttendance.length,
        progresso: progressCount(memory.progress, saiEmails),
        caderno: notesCount(memory.notes, saiEmails),
        anotacoes: annotationsCount(memory.annotations, saiEmails),
        forum: forumCount,
        certificados: list(memory.certificates).filter(item => item && isSai(item.studentEmail, item)).length,
        matriculas: studentClassEntries(sai).length + list(sai[enrollmentHistory.HISTORY_FIELD]).length,
    };

    return {
        fica: studentSummary(memory, fica),
        sai: studentSummary(memory, sai),
        contagens,
        outros,
        turmasNovas: saiClosed ? [] : newEntries.map(entry => ({ nome: entry.name, curso: courseName(memory, entry.courseId) })),
        notasQueMudam,
        conflitos,
        bloqueado: conflitos.some(item => item.bloqueia),
        // Só para mergeStudentRecords (a rota não devolve).
        internal: { fica, sai, ...ctx },
    };
}

// O que a rota devolve da prévia (sem os contextos).
function publicPlan(plan) {
    const { internal, ...rest } = plan;
    return rest;
}

// ------------------------------------------------------------ dados do cadastro
// Nome, e-mail, matrícula, telefone e responsável continuam os do 'fica'. Dois dados do
// 'sai' passam, para não se perderem sem aviso (C22, rodada 3): a data de nascimento,
// quando o 'fica' não tem; e as adaptações de acessibilidade, somadas às do 'fica' (cada
// adaptação ligada em qualquer um dos dois fica ligada; o tempo adicional fica o maior; a
// observação junta as duas). A prévia avisa nos dois casos.
const ACCESSIBILITY_FLAGS = Object.freeze([
    ['tempoAdicional', 'tempo adicional'],
    ['fonteAmpliada', 'fonte ampliada'],
    ['altoContraste', 'alto contraste'],
    ['reducaoAnimacoes', 'redução de animações'],
    ['leitorTela', 'leitor de tela'],
]);

function extraPercent(access) {
    if (!isPlainObject(access) || access.tempoAdicional !== true) return 0;
    const value = Number(access.tempoAdicionalPercent);
    return Number.isFinite(value) && value > 0 ? value : 0;
}

function hasAccessibility(access) {
    return isPlainObject(access) && (ACCESSIBILITY_FLAGS.some(([field]) => access[field] === true) || !!text(access.observacao));
}

// As adaptações do 'fica' depois da mesclagem, ou null quando nada muda.
function mergedAccessibility(mine, theirs) {
    if (!hasAccessibility(theirs)) return null;
    const base = isPlainObject(mine) ? mine : {};
    const out = { ...base };
    ACCESSIBILITY_FLAGS.forEach(([field]) => { out[field] = base[field] === true || theirs[field] === true; });
    out.tempoAdicionalPercent = out.tempoAdicional ? Math.max(extraPercent(base), extraPercent(theirs)) : (Number(base.tempoAdicionalPercent) || 0);
    const a = text(base.observacao);
    const b = text(theirs.observacao);
    out.observacao = !b || a === b ? a : (a ? `${a}\n\n${b}` : b);
    const same = ACCESSIBILITY_FLAGS.every(([field]) => (base[field] === true) === out[field])
        && (Number(base.tempoAdicionalPercent) || 0) === out.tempoAdicionalPercent
        && text(base.observacao) === out.observacao;
    return same ? null : out;
}

function accessibilityText(access) {
    const parts = ACCESSIBILITY_FLAGS.filter(([field]) => access[field] === true).map(([field, label]) => (field === 'tempoAdicional' && extraPercent(access) ? `${label} de ${extraPercent(access)}%` : label));
    if (text(access.observacao)) parts.push('observação');
    return parts.join(', ');
}

// Telefones do cadastro que passam quando o que fica não tem (J4). [campo, nome no aviso]
const CONTACT_FIELDS = Object.freeze([
    ['phone', 'telefone'],
    ['guardianPhone', 'telefone do responsável'],
]);

// Responsável preenchido: nome, telefone ou e-mail.
function hasGuardian(guardian) {
    return isPlainObject(guardian) && !!(text(guardian.name) || text(guardian.phone) || text(guardian.email));
}

function guardianKey(guardian) {
    return ['name', 'phone', 'email', 'parentesco'].map(field => text(guardian[field]).toLowerCase()).join('|');
}

function brDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(value));
    return match ? `${match[3]}/${match[2]}/${match[1]}` : text(value);
}

// Avisos da prévia sobre os dados do cadastro (ver acima).
function profileWarnings(fica, sai, add) {
    const access = mergedAccessibility(fica.accessibility, sai.accessibility);
    if (access) {
        const together = hasAccessibility(fica.accessibility);
        add('acessibilidade', `As adaptações de acessibilidade do cadastro que sai (${accessibilityText(sai.accessibility)}) passam para o que fica${together ? ', somadas às dele' : ''}. Confira na ficha depois de mesclar.`);
    }
    CONTACT_FIELDS.forEach(([field, label]) => {
        const own = text(fica[field]);
        const other = text(sai[field]);
        if (other && !own) {
            add(`${field}_passa`, `O ${label} do cadastro que sai passa para o que fica, que não tinha.`);
        } else if (other && own && other !== own) {
            add(`${field}_diferente`, `O ${label} é diferente nos dois cadastros: continua o do que fica. Se o certo é o outro, corrija na ficha depois de mesclar.`);
        }
    });
    if (hasGuardian(sai.guardian) && !hasGuardian(fica.guardian)) {
        add('responsavel_passa', `O responsável do cadastro que sai${text(sai.guardian.name) ? ` (${text(sai.guardian.name)})` : ''} passa para o que fica, que não tinha.`);
    } else if (hasGuardian(sai.guardian) && hasGuardian(fica.guardian) && guardianKey(sai.guardian) !== guardianKey(fica.guardian)) {
        add('responsavel_diferente', 'Os dois cadastros têm responsável, e são diferentes: continua o do cadastro que fica. Se o certo é o outro, corrija na ficha depois de mesclar.');
    }
    const mine = text(fica.birthDate);
    const theirs = text(sai.birthDate);
    if (theirs && !mine) {
        add('data_de_nascimento', 'A data de nascimento do cadastro que sai passa para o que fica, que não tinha.');
    } else if (theirs && mine && theirs !== mine) {
        add('data_de_nascimento_diferente', `As datas de nascimento são diferentes (${brDate(mine)} no que fica e ${brDate(theirs)} no que sai): continua a do cadastro que fica. Se a certa é a outra, use "Trocar" ou corrija na ficha depois de mesclar.`);
    }
}

// Passa os dados do 'sai' para o 'fica' (ver acima). Devolve os campos que mudaram.
function mergeProfile(fica, sai) {
    const changed = [];
    if (text(sai.birthDate) && !text(fica.birthDate)) {
        fica.birthDate = text(sai.birthDate);
        changed.push('birthDate');
    }
    CONTACT_FIELDS.forEach(([field]) => {
        if (text(sai[field]) && !text(fica[field])) {
            fica[field] = text(sai[field]);
            changed.push(field);
        }
    });
    if (hasGuardian(sai.guardian) && !hasGuardian(fica.guardian)) {
        fica.guardian = { ...sai.guardian };
        changed.push('guardian');
    }
    const access = mergedAccessibility(fica.accessibility, sai.accessibility);
    if (access) {
        fica.accessibility = access;
        changed.push('accessibility');
    }
    return changed;
}

// ------------------------------------------------------------ junções dos mapas
function replyKind(item) {
    return item && (item.authorRole === 'Aluno' || item.role === 'Aluno') ? 'student' : 'anyone';
}

function hasProgress(value) {
    return value === true || (Array.isArray(value) && value.length > 0);
}

// Progresso: união. Unidade concluída em qualquer um dos dois fica concluída; listas
// (registro antigo) juntam os itens sem repetir.
function mergeProgress(memory, target, isSai) {
    const root = isPlainObject(memory.progress) ? memory.progress : null;
    if (!root) return;
    saiKeys(root, isSai).forEach(key => {
        if (key === target) return;
        const from = root[key];
        delete root[key];
        if (!isPlainObject(from)) {
            if (!own(root, target) && from !== undefined && from !== null) root[target] = from;
            return;
        }
        // Nada no que fica (ou um valor antigo que não é mapa, que não era lido como
        // progresso): fica o mapa do que sai.
        if (!own(root, target) || !isPlainObject(root[target])) {
            root[target] = { ...from };
            return;
        }
        const into = root[target];
        Object.keys(from).forEach(unit => {
            const theirs = from[unit];
            if (!own(into, unit)) { into[unit] = theirs; return; }
            const mine = into[unit];
            if (Array.isArray(mine) && Array.isArray(theirs)) {
                into[unit] = [...new Set([...mine, ...theirs])];
                return;
            }
            if (!hasProgress(mine) && hasProgress(theirs)) into[unit] = theirs;
        });
    });
}

function joinTexts(mine, theirs) {
    const a = studentNotes.noteForScreen(mine);
    const b = studentNotes.noteForScreen(theirs);
    if (!text(b) || a === b) return mine;
    if (!text(a)) return theirs;
    return `${a}${TEXT_SEPARATOR}${b}`;
}

// Caderno: as unidades do que sai passam; a unidade escrita nos dois fica com os dois
// textos, o do que fica primeiro.
function mergeNotes(memory, target, isSai) {
    const root = isPlainObject(memory.notes) ? memory.notes : null;
    if (!root) return;
    saiKeys(root, isSai).forEach(key => {
        if (key === target) return;
        const from = studentNotes.studentMap(root, key).map;
        delete root[key];
        if (!Object.keys(from).length) return;
        const current = studentNotes.studentMap(root, target);
        const into = current.legacy || !own(root, target) ? { ...current.map } : current.map;
        Object.keys(from).forEach(unit => {
            if (!own(into, unit) || !text(studentNotes.noteForScreen(into[unit]))) { into[unit] = from[unit]; return; }
            into[unit] = joinTexts(into[unit], from[unit]);
        });
        root[target] = into;
    });
}

// Anotações: união por unidade e trecho; o mesmo trecho anotado nos dois junta as notas.
function mergeAnnotations(memory, target, isSai) {
    const root = isPlainObject(memory.annotations) ? memory.annotations : null;
    if (!root) return;
    saiKeys(root, isSai).forEach(key => {
        if (key === target) return;
        const from = studentNotes.studentMap(root, key, { kind: 'annotations' }).map;
        delete root[key];
        if (!Object.keys(from).length) return;
        const current = studentNotes.studentMap(root, target, { kind: 'annotations' });
        const into = current.legacy || !own(root, target) ? { ...current.map } : current.map;
        Object.keys(from).forEach(unitKey => {
            const theirs = from[unitKey];
            if (!own(into, unitKey)) { into[unitKey] = theirs; return; }
            const mine = into[unitKey];
            if (!isPlainObject(mine) || !isPlainObject(theirs)) return;
            Object.keys(theirs).forEach(paragraph => {
                const other = theirs[paragraph];
                if (!own(mine, paragraph)) { mine[paragraph] = other; return; }
                const base = mine[paragraph];
                if (!isPlainObject(base) || !isPlainObject(other)) return;
                const joined = { ...base, note: joinTexts(base.note, other.note) };
                if (!text(base.highlightedText) && text(other.highlightedText)) joined.highlightedText = other.highlightedText;
                const times = [base.timestamp, other.timestamp].map(value => (value ? Date.parse(value) : NaN)).filter(Number.isFinite);
                if (times.length) joined.timestamp = new Date(Math.max(...times)).toISOString();
                mine[paragraph] = joined;
            });
        });
        root[target] = into;
    });
}

// Mapa por e-mail em que vale o do que fica (liberação individual, tempo extra, versão).
function moveKeyed(map, target, isSai, kind = 'renamed') {
    if (!isPlainObject(map)) return 0;
    let changed = 0;
    Object.keys(map).forEach(key => {
        if (key === target || !isSai(key, null, kind)) return;
        if (!own(map, target)) map[target] = map[key];
        delete map[key];
        changed += 1;
    });
    return changed;
}

// Liberação individual por turma: o que só o que sai tinha passa; o item liberado ou
// bloqueado para os dois fica como estava no que fica.
function mergeReleasedItems(memory, target, isSai) {
    list(memory.classes).forEach(cls => {
        const map = cls && cls.studentReleasedItems;
        if (!isPlainObject(map)) return;
        Object.keys(map).forEach(key => {
            if (key === target || !isSai(key)) return;
            const from = map[key];
            delete map[key];
            if (!isPlainObject(from)) return;
            if (!isPlainObject(map[target])) { map[target] = { ...from }; return; }
            Object.keys(from).forEach(item => { if (!own(map[target], item)) map[target][item] = from[item]; });
        });
    });
}

function renameList(values, target, isSai) {
    const out = [];
    list(values).forEach(value => {
        const next = isSai(value) ? target : value;
        if (!out.some(item => normalizeEmail(item) === normalizeEmail(next))) out.push(next);
    });
    return out;
}

// Turmas: as do que sai que o que fica não tem entram com o 'desde' que tinham. Do que
// sai encerrado (desligado), não: as matrículas dele já foram para o histórico, que o
// handler 'historicoMatriculas' junta no do que fica. Do que fica encerrado, entram e
// terminam hoje no histórico, como no desligamento.
function mergeClasses(memory, fica, sai, { today }) {
    if (isClosedStudentStatus(sai.status || 'Ativo')) return [];
    const ficaEntries = studentClassEntries(fica);
    const raw = Array.isArray(sai.classes) && sai.classes.length ? sai.classes : (sai.studentClass ? [sai.studentClass] : []);
    const fallback = text(sai.courseId);
    const added = raw.filter(entry => {
        const name = classEntryName(entry);
        const courseId = classEntryCourseId(entry) || fallback;
        return name && !ficaEntries.some(other => other.name === name && (!other.courseId || !courseId || other.courseId === courseId));
    }).map(entry => {
        if (entry && typeof entry === 'object') return { ...entry, courseId: classEntryCourseId(entry) || fallback };
        return fallback ? { name: classEntryName(entry), courseId: fallback } : classEntryName(entry);
    });
    if (!added.length) return [];
    const current = Array.isArray(fica.classes) && fica.classes.length ? fica.classes : (fica.studentClass ? [fica.studentClass] : []);
    fica.classes = [...current, ...added];
    if (!text(fica.studentClass)) fica.studentClass = classEntryName(fica.classes[0]);
    if (isClosedStudentStatus(fica.status || 'Ativo')) {
        // As matrículas que chegam a um cadastro encerrado terminam hoje (o desligamento
        // não tira ninguém da turma: elas ficam na lista e entram no histórico).
        const closedNow = enrollmentHistory.applyEnrollmentStatusChange(memory, { status: 'Ativo', classes: added }, { status: fica.status, classes: added }, { today });
        const fresh = list(closedNow && closedNow[enrollmentHistory.HISTORY_FIELD]);
        if (fresh.length) fica[enrollmentHistory.HISTORY_FIELD] = [...list(fica[enrollmentHistory.HISTORY_FIELD]), ...fresh];
    }
    return added.map(entry => classEntryName(entry));
}

// Pedidos de matrícula aguardando aprovação no 'sai' (status 'pending'), na ordem da lista:
// keep continua pendente no 'fica'; cancel fica cancelado, porque o 'fica' já está
// matriculado no curso (entries: as turmas dele depois da mesclagem) ou já tem pedido
// pendente para ele (um pedido pendente por curso, como no pedido do aluno).
function enrollmentRequestPlan(fica, sai, entries) {
    const enrolled = new Set(list(entries).map(entry => text(entry && entry.courseId)).filter(Boolean));
    const pending = new Set(list(fica.enrollmentRequests).filter(item => isPlainObject(item) && item.status === 'pending').map(item => text(item.courseId)));
    const keep = [];
    const cancel = [];
    list(sai.enrollmentRequests).forEach(request => {
        if (!isPlainObject(request) || request.status !== 'pending') return;
        const courseId = text(request.courseId);
        if (enrolled.has(courseId) || pending.has(courseId)) { cancel.push(request); return; }
        pending.add(courseId);
        keep.push(request);
    });
    return { keep, cancel };
}

// Os pedidos de matrícula do 'sai' (todos, com o histórico) passam para o 'fica', com
// mergedFrom ({ studentId, at }: sem o e-mail, que sairia junto com o cadastro); os de
// enrollmentRequestPlan.cancel ficam cancelados, com o motivo. O 'sai' fica sem pedidos
// (cadastro mesclado não é matriculado). Devolve { moved, cancelled }.
function mergeEnrollmentRequests(fica, sai, { at }) {
    const from = list(sai.enrollmentRequests).filter(isPlainObject);
    if (!from.length) {
        if (Array.isArray(sai.enrollmentRequests)) sai.enrollmentRequests = [];
        return { moved: 0, cancelled: 0 };
    }
    const { cancel } = enrollmentRequestPlan(fica, sai, studentClassEntries(fica));
    const into = Array.isArray(fica.enrollmentRequests) ? fica.enrollmentRequests : [];
    from.forEach(request => {
        const moved = { ...request, mergedFrom: [...list(request.mergedFrom), { studentId: sai.id || null, at }] };
        if (cancel.includes(request)) {
            moved.status = 'cancelled';
            moved.cancelReason = MERGED_REQUEST_CANCEL_REASON;
            moved.updatedAt = at;
        }
        into.push(moved);
    });
    fica.enrollmentRequests = into;
    sai.enrollmentRequests = [];
    return { moved: from.length, cancelled: cancel.length };
}

// ------------------------------------------------------------ os blocos de hoje
function coreMerge(memory, plan, { today, at }) {
    const { fica, sai, isSai, isFica } = plan.internal;
    const target = normalizeEmail(fica.email);
    const ficaName = text(fica.name);

    // Prova: na aplicação em que os dois têm tentativa, as do que sai ganham número depois
    // das do que fica (ver o começo do arquivo). Antes de trocar o e-mail das entregas.
    const attemptShift = attemptNumberShift(memory, isFica, isSai);

    // Notas de prova (como a cascata das notas na troca de e-mail): o e-mail e o nome do
    // aluno na entrega passam a ser os do que fica.
    list(memory.submissions).forEach(sub => {
        if (!sub || !sub.student || typeof sub.student !== 'object' || !isSai(sub.student.email, sub)) return;
        const shift = sub.applicationId ? attemptShift.get(String(sub.applicationId)) : 0;
        if (shift) sub.attemptNumber = (Number(sub.attemptNumber) || 1) + shift;
        sub.student = { ...sub.student, email: target, name: ficaName || sub.student.name };
        if (sub.student.nomeSocial !== undefined) sub.student.nomeSocial = text(fica.nomeSocial);
        if (sub.student.matricula !== undefined) sub.student.matricula = text(fica.matricula);
        if (sub.studentEmail !== undefined && isSai(sub.studentEmail, sub)) sub.studentEmail = target;
        if (sub.email !== undefined && isSai(sub.email, sub)) sub.email = target;
        if (sub.studentName !== undefined) sub.studentName = ficaName || sub.studentName;
        if (sub.name !== undefined) sub.name = ficaName || sub.name;
        ['studentMatricula', 'matricula'].forEach(field => { if (sub[field] !== undefined) sub[field] = text(fica.matricula); });
        if (sub.nomeSocial !== undefined) sub.nomeSocial = text(fica.nomeSocial);
    });

    // Presença: muda de dono. No mesmo dia e turma, o do que sai que não vale fica
    // arquivado (attendanceMergePlan; ver o começo do arquivo). A lista não muda de ordem.
    if (Array.isArray(memory.attendance)) {
        const { archive, fill } = attendanceMergePlan(memory.attendance, isFica, isSai);
        // Registro antigo sem curso no dia que os dois têm: ganha o curso do outro.
        fill.forEach((courseId, record) => { record.courseId = courseId; });
        memory.attendance.forEach(record => {
            if (!record || !isSai(record.studentEmail, record)) return;
            record.studentEmail = target;
            if (!archive.has(record)) return;
            record.archived = true;
            record.archivedAt = at;
            // Sem o e-mail do que saiu (sairia junto com o cadastro dele): o id basta.
            record.mergedFrom = [...list(record.mergedFrom), { studentId: sai.id || null, recordId: record.id === undefined ? null : record.id, at }];
        });
    }

    // Coleções por studentEmail (as da troca de e-mail, menos certificados, que têm handler,
    // e a auditoria, que fica com o e-mail do que saiu).
    ['moduleAccess', 'pedagogicalObservations', 'proctoringLogs'].forEach(collection => {
        list(memory[collection]).forEach(item => { if (item && isSai(item.studentEmail, item)) item.studentEmail = target; });
    });

    // Fórum: as dúvidas e as respostas dele (e o histórico da dúvida).
    list(memory.forum).forEach(comment => {
        if (!comment) return;
        if (isSai(comment.studentEmail, comment)) {
            comment.studentEmail = target;
            if (comment.studentName !== undefined) comment.studentName = displayName(fica) || comment.studentName;
        }
        list(comment.replies).forEach(reply => {
            if (!reply || !isSai(reply.authorEmail, reply, replyKind(reply))) return;
            reply.authorEmail = target;
            if (reply.authorName !== undefined) reply.authorName = displayName(fica) || reply.authorName;
        });
        list(comment.events).forEach(event => {
            if (event && isSai(event.by, { at: event.at }, replyKind(event))) event.by = target;
        });
    });

    // Cópia da nota na lixeira: restaurar devolve a nota ao que ficou.
    list(memory.auditLogs).forEach(entry => {
        const copy = entry && entry.details && entry.details.deletedSubmission;
        if (!copy || !copy.student || typeof copy.student !== 'object' || !isSai(copy.student.email, entry)) return;
        copy.student.email = target;
        if (ficaName) copy.student.name = ficaName;
    });

    // Mensagens da prova e avisos.
    list(memory.broadcastMessages).forEach(message => {
        if (!message) return;
        if (isSai(message.targetEmail, message)) message.targetEmail = target;
        ['acknowledgedBy', 'deletedFor'].forEach(field => {
            if (Array.isArray(message[field])) message[field] = renameList(message[field], target, isSai);
        });
    });
    list(memory.announcements).forEach(item => {
        if (!item) return;
        if (item.target === 'aluno' && isSai(item.targetValue, item)) item.targetValue = target;
        if (Array.isArray(item.readBy)) item.readBy = renameList(item.readBy, target, isSai);
    });

    // Mapas por e-mail: junção.
    mergeProgress(memory, target, isSai);
    mergeNotes(memory, target, isSai);
    mergeAnnotations(memory, target, isSai);
    mergeReleasedItems(memory, target, isSai);

    // Estado das tentativas de prova: muda de chave (com o número novo da tentativa, na
    // aplicação em que os dois têm tentativa).
    const examState = isPlainObject(memory.studentExamState) ? memory.studentExamState : null;
    if (examState) {
        Object.keys(examState).forEach(key => {
            const state = examState[key];
            if (!state || typeof state !== 'object' || !isSai(state.studentEmail)) return;
            const from = normalizeEmail(state.studentEmail);
            const shift = state.applicationId ? attemptShift.get(String(state.applicationId)) : 0;
            const number = (Number(state.attemptNumber) || 1) + (shift || 0);
            const renamedKey = state.applicationId && key.includes('::')
                ? examStateKey({ applicationId: state.applicationId, studentEmail: target, attemptNumber: number })
                : (key.includes('::') ? key.replace(`::${from}::`, `::${target}::`) : key.replace(`${from}_`, `${target}_`));
            if (renamedKey !== key && own(examState, renamedKey)) return;
            state.studentEmail = target;
            if (shift) state.attemptNumber = number;
            if (renamedKey !== key) { examState[renamedKey] = state; delete examState[key]; }
        });
    }

    // Aplicações de prova: tempo extra e versão (vale a do que fica), contestações e a
    // decisão do encerramento; a configuração antiga na turma também.
    const examHolder = (holder, kind) => {
        if (!holder || typeof holder !== 'object') return;
        moveKeyed(holder.studentAdjustments, target, isSai, kind);
        moveKeyed(holder.studentVersions, target, isSai, kind);
        list(holder.questionReports).forEach(report => {
            if (!report || !isSai(report.studentEmail, report, 'student')) return;
            report.studentEmail = target;
            if (report.studentName !== undefined && ficaName) report.studentName = displayName(fica) || ficaName;
        });
    };
    list(memory.examApplications).forEach(application => {
        if (!application) return;
        examHolder(application, 'renamed');
        [application.finishResolution, ...list(application.previousFinishResolutions)].forEach(resolution => {
            list(resolution && resolution.discardedAttempts).forEach(item => {
                if (item && isSai(item.studentEmail)) item.studentEmail = target;
            });
        });
    });
    list(memory.classes).forEach(cls => {
        Object.values((cls && isPlainObject(cls.onlineExamConfigs)) ? cls.onlineExamConfigs : {}).forEach(config => examHolder(config, 'student'));
    });

    const turmasNovas = mergeClasses(memory, fica, sai, { today });
    // Pedidos de matrícula: depois das turmas (o pedido para um curso em que o que fica
    // passou a estar matriculado fica cancelado).
    const pedidos = mergeEnrollmentRequests(fica, sai, { at });
    // Data de nascimento e acessibilidade do que sai (ver mergeProfile).
    const cadastro = mergeProfile(fica, sai);
    return { turmasNovas, pedidos, cadastro };
}

// Quanto somar ao número das tentativas do que sai, por aplicação: só nas aplicações em
// que o que fica também tem tentativa (entrega ou estado), o maior número dele. Map
// applicationId -> deslocamento.
function attemptNumberShift(memory, isFica, isSai) {
    const ficaMax = new Map();
    const saiApps = new Set();
    const note = (applicationId, number, owner) => {
        const id = text(applicationId);
        if (!id) return;
        if (owner === 'sai') { saiApps.add(id); return; }
        ficaMax.set(id, Math.max(ficaMax.get(id) || 0, Number(number) || 1));
    };
    const ownerOf = email => (isFica(email) ? 'fica' : (isSai(email) ? 'sai' : null));
    list(memory.submissions).forEach(sub => {
        if (!sub || !sub.applicationId || !sub.student || typeof sub.student !== 'object') return;
        const owner = isFica(sub.student.email, sub) ? 'fica' : (isSai(sub.student.email, sub) ? 'sai' : null);
        if (owner) note(sub.applicationId, sub.attemptNumber, owner);
    });
    Object.values(isPlainObject(memory.studentExamState) ? memory.studentExamState : {}).forEach(state => {
        if (!state || typeof state !== 'object' || !state.applicationId) return;
        const owner = ownerOf(state.studentEmail);
        if (owner) note(state.applicationId, state.attemptNumber, owner);
    });
    const shift = new Map();
    saiApps.forEach(id => { if (ficaMax.has(id)) shift.set(id, ficaMax.get(id)); });
    return shift;
}

// O cadastro que saiu (ver o começo do arquivo): o mesmo objeto, mudado no lugar.
function retireMergedStudent(sai, fica, { actor, at }) {
    sai.status = MERGED_STATUS;
    sai.statusChangedAt = at;
    sai.statusChangedBy = actor;
    sai.statusReason = MERGED_STATUS_REASON;
    sai.password = '';
    sai.classes = [];
    sai.studentClass = '';
    delete sai[enrollmentHistory.HISTORY_FIELD];
    delete sai.mustChangePassword;
    delete sai.passwordChangeReason;
    sai.mergedInto = fica.id;
    sai.mergedAt = at;
    sai.mergedBy = actor;
    sai.updatedAt = at;
}

function actorEmail(actor) {
    return normalizeEmail(actor && typeof actor === 'object' ? actor.email : actor) || 'admin';
}

// Mescla (ver o começo do arquivo). Recusa com StudentMergeError: o par (400/404/409),
// algo que bloqueia (409, com os conflitos) ou uma parte que falhou (500; a memória
// volta ao que era). Devolve { plan, contagens, turmasNovas, renameKeystrokes: [{ from, to }] }.
function mergeStudentRecords(memory, { keepId, mergeId, actor, reason, req, at = Date.now(), today, backup = null } = {}) {
    const plan = planMerge(memory, { keepId, mergeId });
    if (plan.bloqueado) {
        const first = plan.conflitos.find(item => item.bloqueia);
        throw new StudentMergeError(409, first ? first.mensagem : 'A mesclagem está bloqueada.', { code: 'merge_blocked', conflitos: plan.conflitos });
    }
    const { fica, sai, ficaCtx, saiCtx } = plan.internal;
    const by = actorEmail(actor);
    const contagens = { ...plan.contagens, ...Object.fromEntries(plan.outros.map(item => [item.chave, item.quantidade])) };
    const before = snapshotMemory(memory);
    let turmasNovas = [];
    let pedidos = { moved: 0, cancelled: 0 };
    let cadastro = [];
    try {
        const core = coreMerge(memory, plan, { today, at });
        turmasNovas = core.turmasNovas;
        pedidos = core.pedidos;
        cadastro = core.cadastro;
        // Coleções novas da fase 3: cada uma pelo handler dela, com a regra de colisão.
        studentData.mergeStudentData(memory, ficaCtx, saiCtx);
        retireMergedStudent(sai, fica, { actor: by, at });
        fica.updatedAt = at;
        // As sessões dos dois acabam (o que saiu não entra mais; o que ficou entra de novo
        // e vê tudo junto).
        [normalizeEmail(fica.email), ...saiCtx.emails].forEach(email => revokeStudentSession(memory, email));
        recordAudit(memory, {
            req,
            actor,
            action: 'student_merged',
            category: 'student',
            studentEmail: normalizeEmail(fica.email),
            reason,
            details: {
                keepId: fica.id,
                mergedId: sai.id,
                mergedEmail: normalizeEmail(sai.email),
                contagens,
                ...(turmasNovas.length ? { turmasNovas } : {}),
                ...(pedidos.moved ? { pedidosDeMatricula: pedidos.moved, pedidosCancelados: pedidos.cancelled } : {}),
                ...(plan.notasQueMudam.length ? { notasQueMudam: plan.notasQueMudam.length } : {}),
                // Os campos do cadastro que vieram do que saiu (nomes dos campos, sem os valores).
                ...(cadastro.length ? { camposDoCadastro: cadastro } : {}),
                backup: backup || null,
            },
        }, { timestamp: at });
    } catch (error) {
        restoreMemory(memory, before);
        logError('studentMerge: a mesclagem falhou e a memória voltou ao que era', error);
        throw new StudentMergeError(500, 'Não foi possível mesclar os cadastros: uma parte dos dados não pôde ser tratada. Nada foi alterado.', { code: 'merge_failed' });
    }
    return {
        plan: publicPlan(plan),
        contagens,
        turmasNovas,
        fica,
        sai,
        renameKeystrokes: [{ from: normalizeEmail(sai.email), to: normalizeEmail(fica.email) }],
    };
}

module.exports = {
    MERGE_WORD,
    REASON_MIN,
    REASON_MAX,
    MERGED_STATUS,
    MERGED_STATUS_REASON,
    TEXT_SEPARATOR,
    MERGED_REQUEST_CANCEL_REASON,
    StudentMergeError,
    mergeErrorBody,
    validateMergeRequest,
    planMerge,
    publicPlan,
    mergeStudentRecords,
};
