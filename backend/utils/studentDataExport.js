// Cópia dos dados pessoais de um aluno (H8c reduzido; SEG-14, art. 18 da LGPD: acesso e
// portabilidade).
//
// buildStudentDataExport(memory, email, { audience, keystrokes, now, generatedBy }) monta o
// arquivo JSON de uma pessoa só. Duas versões:
// - 'aluno' (GET /api/student/my-data, "Meus dados" no portal): o que é dele e o que ele
//   já pode ver no portal. Ficam de fora a senha e a sessão, a nota ainda não publicada
//   (a entrega aparece "em revisão"), o gabarito não liberado, o conteúdo da prova, as
//   observações que não são 'Compartilhada', o texto restrito de acessibilidade (laudo,
//   SEG-04), quem da equipe fez cada coisa (e-mail, IP e aparelho de quem alterou), as
//   respostas de outros alunos no fórum e qualquer dado de outro aluno.
// - 'admin' (GET /api/admin/lgpd/students/export, ficha do aluno): tudo o que o IClass
//   guarda da pessoa, inclusive as observações restritas, a acessibilidade inteira, as
//   provas em andamento e a auditoria. A rota grava lgpd_export na auditoria.
//
// Quem é dono de cada registro segue studentEmailOwnership (gradebook.js), como a
// anonimização (studentLifecycle.js): os e-mails que o aluno já usou, cada um no período
// em que foi dele. Assim o que a exportação mostra é o mesmo que a anonimização tira.
//
// Não grava nada e não lê o banco: recebe a memória (db.memory) e as teclas da prova já
// buscadas (db.keystrokes.findByEmails), porque elas moram em tabela própria.
const { stripSecrets, normalizeAuditEntry, auditEntryWithoutSecrets } = require('./audit.js');
const { studentEmailOwnership, manualAssessmentTitle } = require('./gradebook.js');
const { normalizeEmail, studentClassEntries, isAnonymizedStudent, AUDITABLE_FIELDS } = require('./students.js');
const legal = require('./legalDocuments.js');
const { studentCourseId } = require('./legalAcceptance.js');
const { keystrokeModeOf, keystrokeModeIsLegacy, KEYSTROKE_MODE_LABELS } = require('./keystrokePolicy.js');
const studentData = require('./studentDataHandlers.js');
const studentIdentity = require('./studentIdentity.js');

const EXPORT_TYPE = 'iclass-dados-pessoais';
const EXPORT_FORMAT_VERSION = 1;
const AUDIENCES = ['aluno', 'admin'];
const SHARED_OBSERVATION_VISIBILITY = 'Compartilhada';
const SENSITIVE_OBSERVATION_CATEGORIES = new Set(['Acessibilidade pedagógica']);

const STUDENT_NOTICE = 'Cópia dos seus dados pessoais guardados pelo IClass desta escola (art. 18 da LGPD: acesso e portabilidade). '
    + 'Não traz a sua senha nem dados de outros alunos. Nota ainda não publicada aparece como "em revisão", e o gabarito só aparece depois que o professor o libera. '
    + 'Para corrigir um dado ou pedir a cópia completa, fale com o professor ou com o encarregado de dados da escola.';
const ADMIN_NOTICE = 'Exportação completa dos dados pessoais do aluno, feita pela administração (art. 18 da LGPD). '
    + 'Inclui observações restritas, acessibilidade, provas em andamento e a auditoria. '
    + 'Este arquivo é dado pessoal: guarde em lugar seguro e não envie por canal aberto.';

// Campos do cadastro que viram seção própria (não se repetem no perfil).
const SECTION_FIELDS = ['classes', 'studentClass', 'enrollmentRequests', 'termsAcceptance', 'privacyAcceptance', 'legalAcceptances'];
// Quem da equipe fez: some na versão do aluno (risco anotado no desenho do H8: "os
// atores ficam de fora"). Também as listas de leitura das mensagens, que têm o e-mail de
// outros alunos.
const ACTOR_KEYS = new Set(['actor', 'actorEmail', 'actorRole', 'author', 'authorEmail', 'authorName', 'senderEmail', 'senderName', 'deletedFor', 'readBy']);
const ACTOR_SUFFIX = /By$/;
// Campos de sessão (o perfil nunca leva sessão nem o corte das sessões antigas).
const SESSION_KEY = /session/i;
// Conteúdo da prova (enunciados e alternativas): não é dado pessoal e incha o arquivo.
const EXAM_CONTENT_KEYS = ['examSnapshot', 'examQuestions'];
// Campos do histórico do cadastro que o aluno vê (profileHistory na versão 'aluno'): só
// os do próprio cadastro (AUDITABLE_FIELDS, turmas, acessibilidade, pedido de matrícula,
// criação e o responsável informado no primeiro acesso). Lista fechada: a categoria
// 'student' da auditoria também guarda as observações pedagógicas (observation_*, com a
// categoria da observação em newValue), e a observação que não é 'Compartilhada' não
// pode aparecer nem pela data nem pela categoria (SEG-04).
const STUDENT_HISTORY_FIELDS = new Set([
    ...AUDITABLE_FIELDS.map(({ label }) => label),
    'Turmas',
    'Preferências de acessibilidade',
    'Matrícula',
    'Cadastro',
    'Nome do responsável',
    'Telefone do responsável',
]);
const STAFF_ONLY_HISTORY_ACTION = /^observation_/;

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function list(value) {
    return Array.isArray(value) ? value.filter(Boolean) : [];
}

// Cópia sem os campos de quem fez (versão do aluno), em qualquer profundidade.
function withoutActors(value, depth = 0) {
    if (depth > 40 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(item => withoutActors(item, depth + 1));
    const out = {};
    Object.keys(value).forEach(key => {
        if (ACTOR_KEYS.has(key) || ACTOR_SUFFIX.test(key)) return;
        out[key] = withoutActors(value[key], depth + 1);
    });
    return out;
}

// Cópia limpa para o arquivo: sem senha, hash, sal nem token (stripSecrets) e, para o
// aluno, sem quem da equipe fez.
function clean(value, audience) {
    const copy = stripSecrets(value);
    return audience === 'aluno' ? withoutActors(copy) : copy;
}

function isoTime(value) {
    if (value === null || value === undefined || value === '') return null;
    const time = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function findStudent(memory, email) {
    return list(memory && memory.students).find(student => normalizeEmail(student.email) === email) || null;
}

// ------------------------------------------------------------ perfil e matrículas
// Perfil na cópia do aluno: lista permitida explícita (decisões §12, sobra do H8c). Antes
// ia o cadastro inteiro menos alguns campos, e saíam controles internos sem sentido para
// o titular (seedDemo, loginTime, recoveryRequested, updatedAt, lastSeenAt...); campo
// novo do cadastro só entra aqui de propósito. Turmas, matrículas e aceites são seções
// próprias (SECTION_FIELDS). A versão do administrador continua com o cadastro inteiro
// (menos senha e sessão). A mudança de situação vai com o motivo e a data
// (statusReason, statusChangedAt, gravados por students.applyStudentStatus), que saíam
// antes da lista; quem mudou (statusChangedBy) continua de fora, como todo campo de quem
// da equipe fez (withoutActors).
const STUDENT_PROFILE_FIELDS = Object.freeze([
    'name', 'nomeSocial', 'email', 'matricula', 'phone', 'birthDate', 'guardian', 'guardianPhone',
    'status', 'statusReason', 'statusChangedAt', 'unidade', 'period', 'accessibility', 'createdAt',
    'lastLoginAt', 'lastLoginIp', 'passwordChangedAt', 'anonymizedAt',
]);

function profileSection(student, audience) {
    let copy = { ...student };
    if (audience === 'aluno') {
        copy = {};
        STUDENT_PROFILE_FIELDS.forEach(field => {
            if (Object.prototype.hasOwnProperty.call(student, field)) copy[field] = student[field];
        });
    }
    SECTION_FIELDS.forEach(field => { delete copy[field]; });
    Object.keys(copy).forEach(key => { if (SESSION_KEY.test(key)) delete copy[key]; });
    const profile = clean(copy, audience);
    if (audience === 'aluno' && isPlainObject(profile.accessibility)) {
        // O texto de acessibilidade pode trazer laudo ou diagnóstico e só o administrador o
        // vê (SEG-04). Fica a acomodação e o aviso de que existe um texto restrito.
        const note = String(profile.accessibility.observacao || '').trim();
        const { observacao, ...accommodation } = profile.accessibility;
        profile.accessibility = accommodation;
        if (note) profile.accessibilityNoteRestricted = true;
    }
    return profile;
}

// Curso de uma turma guardada só pelo nome (cadastro antigo, classes como texto): o da
// turma cadastrada com esse nome, quando só um curso tem turma com ele. Com o nome em
// mais de um curso, fica sem curso (não dá para saber qual).
function courseIdByClassName(memory, className) {
    const wanted = String(className || '').trim().toLowerCase();
    if (!wanted) return '';
    const found = new Set(list(memory.classes)
        .filter(cls => String(cls.name || '').trim().toLowerCase() === wanted && cls.courseId)
        .map(cls => String(cls.courseId)));
    return found.size === 1 ? [...found][0] : '';
}

function enrollmentsSection(memory, student, audience) {
    const courses = new Map(list(memory.courses).map(course => [String(course.id), course]));
    const classes = studentClassEntries(student).map(entry => {
        const courseId = entry.courseId || courseIdByClassName(memory, entry.name);
        const course = courses.get(String(courseId || ''));
        return { className: entry.name, courseId: courseId || null, courseName: (course && course.name) || '' };
    });
    return {
        classes,
        period: typeof student.period === 'string' ? student.period : '',
        requests: list(student.enrollmentRequests).map(request => clean(request, audience)),
    };
}

function acceptancesSection(student, audience) {
    const acceptance = value => (isPlainObject(value) ? clean(value, audience) : null);
    return {
        terms: acceptance(student.termsAcceptance),
        privacy: acceptance(student.privacyAcceptance),
        previous: list(student.legalAcceptances).map(item => clean(item, audience)),
    };
}

// ------------------------------------------------------------ registros escolares
// Entrega como o aluno a vê no portal (my-submissions): nota só publicada, gabarito só
// liberado, sem o histórico de notas nem a decisão do professor. middlewares.js é lido só
// aqui (lê a turma no banco para saber se o gabarito saiu).
function submissionForStudent(submission, email) {
    const { sanitizeSubmissionForStudent, canStudentViewAnswerKey } = require('../middlewares.js');
    const answerKeyReleased = canStudentViewAnswerKey(submission, email);
    const view = sanitizeSubmissionForStudent(submission, answerKeyReleased);
    EXAM_CONTENT_KEYS.forEach(key => { delete view[key]; });
    view.answerKeyReleased = answerKeyReleased;
    if (view.gradePublished !== true) view.resultStatus = 'em_revisao';
    if (isPlainObject(view.student)) view.student = submissionStudentSnapshot(view.student);
    return withoutActors(stripSecrets(view));
}

// Cadastro copiado na entrega (submission.student): a entrega antiga feita pelo aluno
// guardava o cadastro inteiro da hora do envio, com os controles internos que a lista
// permitida do perfil tira (seedDemo, loginTime, updatedAt, lastSeenAt) e os aceites. Na
// cópia do aluno vai a mesma lista do perfil, mais a turma e o curso daquela entrega.
const SUBMISSION_SNAPSHOT_EXTRA_FIELDS = ['studentClass', 'courseId'];

function submissionStudentSnapshot(snapshot) {
    const copy = profileSection(snapshot, 'aluno');
    SUBMISSION_SNAPSHOT_EXTRA_FIELDS.forEach(field => {
        if (Object.prototype.hasOwnProperty.call(snapshot, field)) copy[field] = snapshot[field];
    });
    return copy;
}

function submissionsSection(memory, ownership, email, audience) {
    return list(memory.submissions)
        .filter(item => item.student && ownership.owns(item.student.email, item, 'renamed'))
        .map(item => {
            if (audience === 'aluno') return submissionForStudent(item, email);
            const copy = { ...item };
            EXAM_CONTENT_KEYS.forEach(key => { delete copy[key]; });
            return stripSecrets(copy);
        });
}

function ownedList(memory, collection, ownership, audience, field = 'studentEmail') {
    return list(memory[collection])
        .filter(item => ownership.owns(item[field], item, 'renamed'))
        .map(item => clean(item, audience));
}

function observationsSection(memory, ownership, audience) {
    return list(memory.pedagogicalObservations)
        .filter(item => ownership.owns(item.studentEmail, item, 'renamed'))
        .filter(item => audience === 'admin' || (item.visibility === SHARED_OBSERVATION_VISIBILITY && !SENSITIVE_OBSERVATION_CATEGORIES.has(item.category)))
        .map(item => clean(item, audience));
}

// Progresso, caderno e anotações: guardados por e-mail (todos os e-mails dele).
function byEmailSection(memory, collection, ownership, audience) {
    const map = isPlainObject(memory[collection]) ? memory[collection] : {};
    const out = {};
    ownership.emails.forEach(known => {
        if (!ownership.owns(known, null, 'renamed')) return;
        if (!Object.prototype.hasOwnProperty.call(map, known)) return;
        out[known] = clean(map[known], audience);
    });
    return out;
}

// Fórum: as dúvidas dele e as respostas que ele escreveu nas dúvidas dos outros (só a
// dele). Nas dúvidas dele, a resposta de outro aluno aparece só como "houve resposta de
// outro aluno", sem nome nem texto, nas duas versões: o arquivo pode ser entregue ao
// titular, e a resposta é dado do outro aluno. Na versão do aluno, a resposta da equipe
// fica com o texto, sem quem respondeu, e o histórico da dúvida (quem mexeu) fica de fora.
// Na versão do administrador o histórico vem, mas o que outro aluno fez nele vira "Outro
// aluno" (sem e-mail nem nome), e o trecho de resposta apagada (detail do delete_reply)
// só fica quando foi ele mesmo que apagou: pode ser o texto da resposta de outro aluno.
function forumSection(memory, ownership, audience) {
    // authorEmailInferred: resposta antiga sem e-mail que não era de instrutor, que a
    // migração do boot (server.js) preencheu com o e-mail do dono da dúvida. Não dá para
    // saber quem escreveu: conta como "de outro aluno" (sem texto), nunca como dele nem
    // como da equipe, seja qual for o authorRole guardado (decisões §12, sobra do H8c: a
    // resposta muito antiga sem papel, ou com outro texto no papel, aparecia como
    // "Equipe" com o texto de quem escreveu).
    const isStudentReply = reply => !!reply && (reply.authorRole === 'Aluno' || reply.role === 'Aluno' || reply.authorEmailInferred === true);
    const ownsReply = reply => isStudentReply(reply) && !reply.authorEmailInferred && ownership.owns(reply.authorEmail, reply, 'student');
    const eventView = event => {
        if (!isPlainObject(event)) return null;
        const byOwner = event.role === 'Aluno' && ownership.owns(event.by, { at: event.at }, 'student');
        const view = stripSecrets(event);
        if (byOwner) return view;
        if (event.role === 'Aluno') { view.by = null; view.byName = 'Outro aluno'; }
        if (event.type === 'delete_reply') view.detail = null;
        return view;
    };
    const questions = [];
    const replies = [];
    list(memory.forum).forEach(comment => {
        if (ownership.owns(comment.studentEmail, comment, 'renamed')) {
            const { replies: thread, events, ...question } = comment;
            const replyView = reply => {
                if (ownsReply(reply)) return audience === 'admin' ? { mine: true, ...stripSecrets(reply) } : { mine: true, text: reply.text || '', timestamp: reply.timestamp || null };
                if (isStudentReply(reply)) return { from: 'Outro aluno', text: '', timestamp: reply.timestamp || null };
                return audience === 'admin' ? { from: 'Equipe', ...stripSecrets(reply) } : { from: 'Equipe', text: reply.text || '', timestamp: reply.timestamp || null };
            };
            questions.push({
                ...clean(question, audience),
                replies: list(thread).map(replyView),
                ...(audience === 'admin' ? { events: list(events).map(eventView).filter(Boolean) } : {}),
            });
            return;
        }
        list(comment.replies).filter(ownsReply).forEach(reply => {
            replies.push({ questionId: comment.id || null, key: comment.key || null, text: reply.text || '', timestamp: reply.timestamp || null });
        });
    });
    return { questions, replies };
}

// Registros de acesso (login): só os da conta de aluno; o login de professor com o mesmo
// e-mail não é dele. O log de login não é renomeado na troca de e-mail: vale o dono do
// e-mail na data.
function loginLogsSection(memory, ownership, audience) {
    return list(memory.loginLogs)
        .filter(item => !item.role || item.role === 'student')
        .filter(item => ownership.owns(item.email, item, 'student'))
        .map(item => clean(item, audience));
}

// Registro do teclado de uma aplicação, como a cópia mostra. Aplicação gravada antes do
// H8b (sem keystrokeMode) vale 'eventos' daqui em diante, mas o código antigo da prova
// mandava toda a digitação: o que ela guardou é o registro completo (decisões §12, sobra
// do H8c). Dizer "Só atalhos suspeitos" ali seria falso para o titular.
const LEGACY_KEYSTROKE_MODE = 'tudo-legado';
const LEGACY_KEYSTROKE_LABEL = 'Registro completo do teclado (versão anterior)';

function keystrokeModeFields(application) {
    if (keystrokeModeIsLegacy(application)) return { keystrokeMode: LEGACY_KEYSTROKE_MODE, keystrokeModeLabel: LEGACY_KEYSTROKE_LABEL };
    const mode = keystrokeModeOf(application);
    return { keystrokeMode: mode, keystrokeModeLabel: KEYSTROKE_MODE_LABELS[mode] };
}

// Contestações de questão, tempo extra e versão da prova de cada aplicação.
function examRecordsSection(memory, ownership, audience) {
    const out = [];
    list(memory.examApplications).forEach(application => {
        const reports = list(application.questionReports)
            .filter(report => ownership.owns(report.studentEmail, report, 'student'))
            .map(report => clean(report, audience));
        const pick = field => {
            const map = isPlainObject(application[field]) ? application[field] : {};
            const key = Object.keys(map).find(email => ownership.owns(email, null, 'renamed'));
            return key === undefined ? null : clean(map[key], audience);
        };
        const adjustment = pick('studentAdjustments');
        const version = pick('studentVersions');
        if (!reports.length && adjustment === null && version === null) return;
        out.push({
            applicationId: application.id || null,
            examKey: application.examKey || null,
            studentClass: application.studentClass || null,
            courseId: application.courseId || null,
            ...keystrokeModeFields(application),
            questionReports: reports,
            adjustment,
            assignedVersion: version,
        });
    });
    return out;
}

// Mensagens da prova mandadas só para ele. As listas de leitura (acknowledgedBy,
// deletedFor) têm e-mail de outros alunos: viram só se ele leu ou apagou a mensagem.
function examMessagesSection(memory, ownership, audience) {
    const mine = values => list(values).some(value => ownership.owns(value, null, 'renamed'));
    return list(memory.broadcastMessages)
        .filter(message => ownership.owns(message.targetEmail, message, 'renamed'))
        .map(message => {
            const { acknowledgedBy, deletedFor, ...rest } = message;
            return { ...clean(rest, audience), acknowledged: mine(acknowledgedBy), deletedByStudent: mine(deletedFor) };
        });
}

// Saídas da tela da prova. O texto (details) do evento que o próprio servidor escreve
// pode trazer quem da equipe agiu: o focus_unlocked do Monitor guarda "Tela desbloqueada
// pelo instrutor (e-mail do professor)". Na versão do aluno esse evento fica com o texto
// fixo, e nos outros sai qualquer e-mail que não seja dele (o texto vem do navegador e
// não deveria ter e-mail, mas o arquivo não confia nisso). O administrador vê o texto
// inteiro.
const STAFF_UNLOCK_DETAILS = 'Tela desbloqueada pelo instrutor';
const EMAIL_IN_TEXT = /[^\s()<>@,;:"\[\]]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

function withoutForeignEmails(text, ownership) {
    if (typeof text !== 'string' || !text.includes('@')) return text;
    const foreign = found => !ownership.emails.includes(normalizeEmail(found));
    return text
        // " (fulano@escola)" inteiro some, para não sobrar "()" no texto.
        .replace(/\s*\(\s*([^\s()]+@[^\s()]+)\s*\)/g, (match, found) => (foreign(found) ? '' : match))
        .replace(EMAIL_IN_TEXT, found => (foreign(found) ? '[e-mail omitido]' : found))
        .trim();
}

function proctoringSection(memory, ownership, audience) {
    const events = ownedList(memory, 'proctoringLogs', ownership, audience);
    if (audience === 'admin') return events;
    return events.map(item => {
        if (!Object.prototype.hasOwnProperty.call(item, 'details')) return item;
        const details = item.eventType === 'focus_unlocked' ? STAFF_UNLOCK_DETAILS : withoutForeignEmails(item.details, ownership);
        return { ...item, details };
    });
}

function keystrokesSection(rows, ownership, audience) {
    return list(rows)
        .filter(row => ownership.owns(row.studentEmail, { timestamp: row.serverTs }, 'renamed'))
        .map(row => clean(row, audience));
}

// Provas em andamento (só o administrador): o estado da tentativa sem os segredos dela.
function openAttemptsSection(memory, ownership) {
    const states = isPlainObject(memory.studentExamState) ? memory.studentExamState : {};
    return Object.keys(states)
        .filter(key => states[key] && ownership.owns(states[key].studentEmail, null, 'renamed'))
        .map(key => {
            // A chave da cópia local da tentativa é segredo da tentativa, não dado da pessoa.
            const { localCopyKey, ...state } = states[key];
            return { key, ...stripSecrets(state) };
        });
}

// ------------------------------------------------------------ auditoria
function ownedAuditEntries(memory, ownership) {
    return list(memory.auditLogs)
        .map(normalizeAuditEntry)
        .filter(Boolean)
        .filter(entry => ownership.owns(entry.studentEmail, entry, 'renamed')
            || ownership.owns(entry.targetEmail, entry, 'renamed')
            || (entry.actorRole === 'aluno' && ownership.owns(entry.actor, entry, 'anyone'))
            || (!entry.studentEmail && !entry.targetEmail && ownership.owns(entry.actor, entry, 'anyone')))
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

// Histórico das alterações do cadastro: quando, o quê, antes e depois. Sem quem alterou,
// IP nem aparelho. Na versão do aluno, só os campos do próprio cadastro
// (STUDENT_HISTORY_FIELDS): o registro de observação pedagógica fica de fora, porque
// diria a data e a categoria de uma observação restrita. O administrador vê tudo (e a
// auditoria inteira na seção audit).
function profileHistory(entries, audience) {
    return entries
        .filter(entry => entry.category === 'student' && entry.field)
        .filter(entry => audience === 'admin'
            || (!STAFF_ONLY_HISTORY_ACTION.test(String(entry.action || '')) && STUDENT_HISTORY_FIELDS.has(entry.field)))
        .map(entry => ({
            timestamp: isoTime(entry.timestamp),
            label: entry.label,
            field: entry.field,
            oldValue: withoutActors(stripSecrets(entry.oldValue)),
            newValue: withoutActors(stripSecrets(entry.newValue)),
        }));
}

// Nome de cada prova citada no arquivo ({ examKey: título }), como o portal mostra
// (studentApplicationLabel, utils/studentExamView.js): o título da avaliação; senão o nome da unidade
// na estrutura da turma dele (com a troca de nome da turma) ou do curso; senão o código
// com espaços no lugar de "_". Assim a versão para imprimir mostra "Avaliação 2" e não
// "Avaliacao_FUTEC_2". Lê só a memória recebida.
function unitNameIn(structure, examKey) {
    for (const module of list(structure)) {
        const unit = list(module.units || module.items).find(item => item.avaliacaoKey === examKey);
        if (unit && (unit.name || unit.title)) return unit.name || unit.title;
    }
    return '';
}

function examTitleOf(memory, student, examKey) {
    const evaluations = isPlainObject(memory.evaluations) ? memory.evaluations : {};
    const evaluation = isPlainObject(evaluations[examKey]) ? evaluations[examKey] : null;
    if (evaluation && (evaluation.title || evaluation.name)) return String(evaluation.title || evaluation.name);
    const courses = new Map(list(memory.courses).map(course => [String(course.id), course]));
    for (const entry of studentClassEntries(student)) {
        const courseId = String(entry.courseId || courseIdByClassName(memory, entry.name) || '');
        const cls = list(memory.classes).find(item => String(item.courseId) === courseId && String(item.name) === String(entry.name));
        const overrides = cls && isPlainObject(cls.contentOverrides) ? cls.contentOverrides : {};
        const renamed = isPlainObject(overrides.unitNames) ? overrides.unitNames[examKey] : '';
        if (renamed) return String(renamed);
        const found = unitNameIn(overrides.structure, examKey)
            || unitNameIn(overrides.extraUnits ? [{ units: overrides.extraUnits }] : [], examKey)
            || unitNameIn(courses.get(courseId) && courses.get(courseId).structure, examKey);
        if (found) return String(found);
    }
    // Avaliação manual da turma (B6, classes[].avaliacao.manuais): o título dela.
    const manual = manualAssessmentTitle(list(memory.classes), examKey);
    if (manual) return manual;
    return String(examKey).replace(/_/g, ' ');
}

function examTitlesSection(memory, student, data) {
    const keys = new Set();
    const add = item => { if (item && typeof item.examKey === 'string' && item.examKey) keys.add(item.examKey); };
    list(data.submissions).forEach(add);
    list(data.proctoring.focusEvents).forEach(add);
    list(data.proctoring.keystrokes).forEach(add);
    list(data.examRecords).forEach(add);
    list(data.examMessages).forEach(add);
    list(data.openAttempts).forEach(add);
    const out = {};
    [...keys].sort().forEach(key => { out[key] = examTitleOf(memory, student, key); });
    return out;
}

// ------------------------------------------------------------ montagem
function institutionOf(memory, student) {
    const school = legal.resolveSchool(memory, { courseId: studentCourseId(student) });
    const summary = legal.schoolSummary(school);
    const dpo = school ? legal.dpoOf(school) : null;
    return {
        id: summary ? summary.id : null,
        name: summary ? summary.name : '',
        dpo: dpo && (dpo.dpoName || dpo.dpoEmail || dpo.dpoPhone) ? { name: dpo.dpoName || '', email: dpo.dpoEmail || '', phone: dpo.dpoPhone || '' } : null,
    };
}

function sectionCounts(data, extraKeys = []) {
    const size = value => (Array.isArray(value) ? value.length : isPlainObject(value) ? Object.keys(value).length : 0);
    const out = {
        submissions: size(data.submissions),
        attendance: size(data.attendance),
        certificates: size(data.certificates),
        observations: size(data.observations),
        forumQuestions: size(data.forum.questions),
        forumReplies: size(data.forum.replies),
        moduleAccess: size(data.moduleAccess),
        loginLogs: size(data.loginLogs),
        proctoringLogs: size(data.proctoring.focusEvents),
        keystrokes: size(data.proctoring.keystrokes),
        examMessages: size(data.examMessages),
        profileHistory: size(data.profileHistory),
    };
    if (data.audit) out.audit = size(data.audit);
    if (data.openAttempts) out.openAttempts = size(data.openAttempts);
    // Seções das coleções novas (handlers): itens da lista ou chaves do objeto.
    extraKeys.forEach(key => { out[key] = size(data[key]); });
    return out;
}

// O arquivo de uma pessoa. Devolve null quando o aluno não existe.
// - audience: 'aluno' ou 'admin' (padrão 'aluno', a versão com menos dados);
// - keystrokes: teclas já buscadas (db.keystrokes.findByEmails(ownership.emails));
// - generatedBy: e-mail de quem exportou (só na versão do administrador).
function buildStudentDataExport(memory, email, { audience = 'aluno', keystrokes = [], now = Date.now(), generatedBy } = {}) {
    if (!AUDIENCES.includes(audience)) throw new TypeError('buildStudentDataExport: audience deve ser aluno ou admin.');
    const wanted = normalizeEmail(email);
    const student = findStudent(memory || {}, wanted);
    if (!student) return null;
    const ownership = studentEmailOwnership(memory, wanted);
    const auditEntries = ownedAuditEntries(memory, ownership);
    const data = {
        type: EXPORT_TYPE,
        formatVersion: EXPORT_FORMAT_VERSION,
        audience,
        generatedAt: new Date(now).toISOString(),
        notice: audience === 'admin' ? ADMIN_NOTICE : STUDENT_NOTICE,
        institution: institutionOf(memory, student),
        ...(audience === 'admin' ? { generatedBy: normalizeEmail(generatedBy) || null, knownEmails: ownership.emails, anonymized: isAnonymizedStudent(student) } : {}),
        profile: profileSection(student, audience),
        enrollments: enrollmentsSection(memory, student, audience),
        acceptances: acceptancesSection(student, audience),
        submissions: submissionsSection(memory, ownership, wanted, audience),
        attendance: ownedList(memory, 'attendance', ownership, audience),
        // Na versão do aluno, o handler dos certificados (utils/certificates.js, B16) troca
        // esta seção pela dele, sem o que é só da escola; a do administrador fica esta.
        certificates: ownedList(memory, 'certificates', ownership, audience),
        observations: observationsSection(memory, ownership, audience),
        progress: byEmailSection(memory, 'progress', ownership, audience),
        notes: byEmailSection(memory, 'notes', ownership, audience),
        annotations: byEmailSection(memory, 'annotations', ownership, audience),
        forum: forumSection(memory, ownership, audience),
        moduleAccess: ownedList(memory, 'moduleAccess', ownership, audience),
        loginLogs: loginLogsSection(memory, ownership, audience),
        proctoring: {
            focusEvents: proctoringSection(memory, ownership, audience),
            keystrokes: keystrokesSection(keystrokes, ownership, audience),
        },
        examRecords: examRecordsSection(memory, ownership, audience),
        examMessages: examMessagesSection(memory, ownership, audience),
        profileHistory: profileHistory(auditEntries, audience),
    };
    if (audience === 'admin') {
        data.openAttempts = openAttemptsSection(memory, ownership);
        data.audit = auditEntries.map(auditEntryWithoutSecrets);
    }
    // Seções das coleções novas da fase 3 (tarefas, grupos, conversas...), cada uma pelo
    // handler dela, depois das de hoje (utils/studentDataHandlers.js). O handler recebe
    // a versão (audience) e devolve só o que ela pode ver.
    const extra = studentData.hasStudentDataHandlers('exportSection')
        ? studentData.exportStudentDataSections(memory, studentData.studentContextFrom(student, ownership), audience)
        : {};
    Object.keys(extra).forEach(key => { data[key] = extra[key]; });
    // Nome em português e colunas de cada seção nova, para a versão para imprimir (só
    // quando há seção nova: sem handler, o arquivo é o de antes).
    const extraSections = studentData.studentDataSectionsMeta(extra);
    if (extraSections.length) data.extraSections = extraSections;
    data.examTitles = examTitlesSection(memory, student, data);
    data.counts = sectionCounts(data, Object.keys(extra));
    // Aluno sem e-mail (C1 / P4-S3, D23): o endereço interno nunca sai no arquivo; onde ele
    // apareceria (perfil, registros, auditoria) fica 'sem e-mail'.
    return studentIdentity.maskPlaceholderEmailsDeep(data);
}

// Nome do arquivo: meus-dados-AAAA-MM-DD.json (aluno) ou dados-<e-mail>-AAAA-MM-DD.json.
function exportFileName(audience, email, today) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(today || '')) ? today : new Date().toISOString().slice(0, 10);
    if (audience !== 'admin') return `meus-dados-${day}.json`;
    // Aluno sem e-mail: o nome leva só o id (aluno-alu_...), nunca o endereço interno.
    const base = studentIdentity.isPlaceholderEmail(email) ? normalizeEmail(email).split('@')[0] : normalizeEmail(email);
    const safe = base.replace(/[^a-z0-9._-]+/g, '_').slice(0, 80) || 'aluno';
    return `dados-${safe}-${day}.json`;
}

module.exports = {
    EXPORT_TYPE,
    EXPORT_FORMAT_VERSION,
    STUDENT_NOTICE,
    ADMIN_NOTICE,
    buildStudentDataExport,
    cleanExportRecord: clean,
    exportFileName,
    withoutActors,
};
