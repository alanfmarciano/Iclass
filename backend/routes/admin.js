const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const { logError } = require('../utils/errorLog.js');
const {
    DB_STUDENTS_FILE,
    DB_SUBMISSIONS_FILE,
    CONFIG_FILE,
    DB_CLASSES_FILE,
    readJSON,
    writeJSON,
    validateAdmin,
    findClassByNameAndCourse,
    getCourseForClass,
    getCourseItemKeys,
    isProfessorAccount,
    adminAllowedCourseIds,
    adminAssignedSchoolIds,
    adminCanAccessCourse,
    adminCanAccessClass,
    adminCanAccessItem,
    filterClassesForAdmin,
    filterStudentsForAdmin,
    filterSubmissionsForAdmin,
    filterSchoolsForAdmin,
    adminCanAccessStudent,
    isCourseExamKey,
    accessibilityExtraMinutes,
    guarded,
    sendInternalError,
    sendRouteError,
    validateAdminPermission
} = require('../middlewares.js');
const { importWarningsFor, parseEvaluationMarkdown, parseEvaluationMarkdownWithWarnings } = require('../utils/parser.js');
const { gradeAttempt, correctAnswerFor, newCorrection } = require('../utils/examGrading.js');
const { isPerStudentDraw } = require('../utils/examDraw.js');
const { alternativeLabelsMode, seenAlternativeLetter, seenLetterFor } = require('../utils/examAnswerIds.js');
const { DEFAULT_POINTS, answerKeyText, describeAnswer, isAnswered, questionType } = require('../utils/examScoring.js');

// Resposta de uma questão para a revisão do professor (contrato C3 do P3): tipo, texto da
// resposta pelas letras que o aluno viu, resposta digitada e pontos. labelsRecord diz que
// letras o aluno viu (a entrega ou a tentativa).
function reviewAnswerFields(labelsRecord, question, graded, rawAlternatives) {
    const type = graded?.type || questionType(question);
    const seen = letter => seenLetterFor(labelsRecord, { alternatives: rawAlternatives }, letter);
    const seenGraded = graded ? {
        ...graded,
        type,
        studentChoice: graded.studentChoice ? seen(String(graded.studentChoice).toUpperCase()) : null,
        studentChoices: Array.isArray(graded.studentChoices) ? graded.studentChoices.map(letter => seen(String(letter).toUpperCase())).sort() : [],
    } : null;
    const correctLetters = Array.isArray(graded?.correctAnswers) ? graded.correctAnswers : [];
    return {
        type,
        answerText: seenGraded ? describeAnswer(question, seenGraded) : '',
        // Gabarito das questões sem letra (A18): o professor vê o que valia na revisão e no
        // Monitor (estas rotas já exigem quem lê nota).
        answerKeyText: answerKeyText(question, type),
        studentChoices: seenGraded ? seenGraded.studentChoices : [],
        studentResponse: graded && graded.studentResponse != null ? String(graded.studentResponse) : null,
        correctAnswersSeen: correctLetters.map(letter => seen(String(letter).toUpperCase())).sort(),
        ...reviewPoints(graded),
        pending: graded?.pending === true,
    };
}

// Alternativa certa na revisão: a letra única (studentChoice/correctAnswer) ou, em várias
// corretas, uma das letras de correctAnswers (antes nenhuma aparecia como certa, A18).
function alternativeIsCorrect(canonicalLetter, correctAnswer, graded, alternative) {
    if (canonicalLetter === correctAnswer || alternative?.isCorrect === true) return true;
    return Array.isArray(graded?.correctAnswers) && graded.correctAnswers.map(letter => String(letter).toUpperCase()).includes(canonicalLetter);
}

// Pontos da questão na revisão. Entrega de antes do A2 não guardou pontos: vale como uma
// correta de 1 ponto (D1), pelo isCorrect e pela anulação gravados nela, como a nota dela
// foi calculada (mesmo que a questão valha outros pontos hoje).
function reviewPoints(graded) {
    if (!graded) return { pointsEarned: null, pointsPossible: null };
    const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    if (finite(graded.pointsEarned) && finite(graded.pointsPossible)) {
        return { pointsEarned: Number(graded.pointsEarned), pointsPossible: Number(graded.pointsPossible) };
    }
    if (graded.annulled && graded.annulmentMode === 'remover_do_total') return { pointsEarned: 0, pointsPossible: 0 };
    return { pointsEarned: graded.isCorrect === true ? DEFAULT_POINTS : 0, pointsPossible: DEFAULT_POINTS };
}
const { canAccessAdminPermission, canReadStudentGrades, hasAdminCapability } = require('../utils/adminPermissions.js');
const { canReadExamVersions, classWithoutAnswerKeys, onlineExamConfigWithoutAnswerKeys } = require('../utils/examAnswerKeyView.js');
const { isFullAdmin, isReadOnlyAccount, accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { stripFileAccessTokens } = require('../utils/contentMedia.js');
const {
    DEFAULT_STATUS,
    STUDENT_STATUSES,
    extractStudentFields,
    validateStudentFields,
    diffStudentForAudit,
    recordStudentAudit,
    OBSERVATION_CATEGORIES,
    OBSERVATION_VISIBILITY,
    classEntryName,
    studentInClass,
    normalizeClassEntriesForStorage,
    isClosedStudentStatus,
    isAnonymizedStudent,
    isMergedStudent,
    applyStudentStatus,
    cleanStatusReason,
    STATUS_REASON_MAX,
    lastStatusChangeIndex,
    studentStatusSince,
    NO_EMAIL_MATRICULA_REQUIRED,
    NO_EMAIL_MATRICULA_REPEATED,
} = require('../utils/students.js');

// Recusas do cadastro anonimizado (H7c).
const ANONYMIZED_EDIT_REFUSAL = 'Este cadastro foi anonimizado e não pode ser alterado.';
// Cadastro mesclado em outro (C22 / P4-S4): o duplicado que saiu da mesclagem não volta a
// ser editado, ter senha, ser matriculado nem reativado; tudo dele foi para o que ficou.
const MERGED_EDIT_REFUSAL = 'Este cadastro foi mesclado em outro e não pode ser alterado. Abra o cadastro que ficou.';
const MERGED_SKIP_REASON = 'Cadastro mesclado em outro.';
const ANONYMIZED_STATUS_REFUSAL = 'A situação Anonimizado só é aplicada em Cadastros encerrados.';
const { recordAudit, auditTimestamp, normalizeAuditEntry, auditEntryWithoutSecrets } = require('../utils/audit.js');
// Grupos da turma (P5-S5): aviso e evento com destino 'grupo' e a chamada por grupo
// (contrato "classGroups": grupos só por utils/classGroups.js).
const groupRules = require('../utils/classGroups.js');
const { generateTemporaryPassword, passwordPolicyRefusal, validateNewPassword } = require('../utils/passwordPolicy.js');
const { passwordChangeRuleActive, requirePasswordChange, studentHasExamInProgress, studentHasOpenAttempt } = require('../utils/passwordChange.js');
const { sessionEventsSummary, sharedIpSummary } = require('../utils/examSessionIntegrity.js');
const { extractBranding, extractInstitutional, validateBrandingPatch } = require('../utils/branding.js');
const setupChecklist = require('../utils/setupChecklist.js');
const { VALID_POLICIES, calculateAttemptResult, effectiveScore, enrichSubmissionsWithAttemptResult, integrityDecision, isAwaitingCorrection, normalizeScore } = require('../utils/submissionAttempts.js');
const {
    MANUAL_TYPES,
    buildCsv,
    MANUAL_TYPE_LABELS,
    consolidatedStudentAverage,
    isManualItemId,
    newManualItemId,
    manualAssessmentTitleForSubmission,
    manualItemOfClass,
    createResolvedGroupKey,
    describeSubmissionGrade,
    examTitle,
    formatDateTimeBR,
    formatGradeBR,
    gradeCountsMismatch,
    gradeCriterionFor,
    attendanceAllowanceFor,
    structureModuleIds,
    gradeFromScore,
    gradebookCsv,
    gradebookXlsx,
    isEmptyInput,
    parseCountInput,
    parseGradeInput,
    performanceBucket,
    recordGradeAudit,
    gradeChangeReason,
    safeFilePart,
    scopeLabel,
    scopeSubmissionsToContext,
    scoreFromCounts,
    scoreFromGrade,
    structureExamIndex,
    mergedStudentsOf,
} = require('../utils/gradebook.js');
const { XLSX_CONTENT_TYPE } = require('../utils/tabularFile.js');
const { buildScopedClassGradebook, buildStudentReport } = require('../utils/studentReport.js');
const { isStudentSessionOnline, sessionLastSeen } = require('../utils/studentSessions.js');
const { revokeStudentSession, studentSessionByEmail } = require('../utils/authSessions.js');
const loginGuard = require('../utils/loginGuard.js');
const { redactSensitiveStudentData } = require('../utils/studentPrivacy.js');
const {
    ACTIVE_APPLICATION_STATUSES,
    applicationParticipant,
    applicationToOnlineConfig,
    effectiveMaxAttempts,
    examStateKey,
    findExamApplication,
    findOpenAttemptState,
    openAttemptFromEntries,
    transitionExamApplication,
} = require('../utils/examApplications.js');
const { collectMonitorActivity, monitorKeystrokeEmail } = require('../utils/monitorActivity.js');
const { attemptOverdueMs, deliveredWithoutAttemptsLeft, dropReopenSnapshots, reopenDeadlineDeliveries, settleExpiredAttempts } = require('../utils/examDeadline.js');
const { normalizeMaxAttempts } = require('../utils/examAttempts.js');
const { controlActionCloses, planControlAction, resolveInProgressAttempts } = require('../utils/examFinish.js');
const { withoutSealedToken } = require('../utils/examToken.js');
const { activeStudent } = require('../utils/examParticipants.js');

function rejectInvalidBranding(res, body) {
    const validationError = validateBrandingPatch(body);
    if (!validationError) return false;
    res.status(400).json({ error: validationError.message, code: validationError.code, field: validationError.field });
    return true;
}

// Turmas, cursos e conteúdo: atalho para recordAudit (utils/audit.js). A categoria sai
// do nome da ação (class_* e course_* em 'academic', content_* em 'content', como na
// leitura das entradas antigas). Continua gravando type/actorEmail/target/at, que as
// entradas antigas já tinham, e before/after viram uma cópia (antes a turma ia por
// referência e a entrada mudava junto com a turma).
function recordAcademicAudit(req, actor, type, target, before, after) {
    const timestamp = Date.now();
    const scope = target && typeof target === 'object' ? target : {};
    recordAudit(db.memory, {
        req,
        actor,
        action: type,
        courseId: scope.courseId || undefined,
        studentClass: scope.className || undefined,
        before: before || null,
        after: after || null,
    }, { timestamp, legacy: { type, actorEmail: actor && actor.email, target, at: timestamp } });
}
const fileStore = require('../utils/storage.js');
const settingsUtil = require('../utils/settings.js');
const { computeStudentDashboard, studentOverview, buildOverviewIndex } = require('../utils/studentAnalytics.js');
const { computeNow, computeQueue, computeTrends } = require('../utils/dashboardAggregates.js');
const { assertClassOpen, classOfSubmission, classesOfSubmissions, dayStatus, weeklyLessons, termForClass, termSummary, normalizeTerm, submissionTerm, isClassClosed, classClosureView, CLASS_CLOSED_EXAM_MESSAGE } = require('../utils/academicCalendar.js');
const enrollmentHistory = require('../utils/enrollmentHistory.js');
// Datas da matrícula (B10 / P2-S9): o que muda as turmas do aluno passa por aqui, para a
// matrícula nova ganhar 'desde' e a que saiu ir para o histórico (utils/enrollmentHistory.js).
const CLOSED_CLASS_ENROLL_REFUSAL = require('../utils/academicCalendar.js').CLASS_CLOSED_ENROLL_MESSAGE;
const CLOSED_CLASS_SETTINGS_REFUSAL = 'Esta turma foi encerrada: a grade da semana, a tolerância, o limiar de risco e o período letivo ficam como estavam. Para mudar, reabra a turma em Turmas.';
const CLOSED_CLASS_DELETE_REFUSAL = 'Esta turma foi encerrada e não pode ser excluída. Para excluir, reabra a turma em Turmas (com o motivo).';
function enrollmentChange(student, nextEntries) {
    return enrollmentHistory.applyClassMembershipChange(db.memory, student, nextEntries, { today: settingsUtil.today(), isClosed: isClassClosed });
}
function withEnrollmentChange(record, change) {
    const out = { ...record, classes: change.classes };
    if (change.historicoMatriculas !== undefined) out.historicoMatriculas = change.historicoMatriculas;
    return out;
}
function enrollmentStatusChange(before, after) {
    return enrollmentHistory.applyEnrollmentStatusChange(db.memory, before, after, { today: settingsUtil.today() });
}
const { schoolDateOf } = require('../utils/schoolTime.js');
const { renameStudentData } = require('../utils/studentDataHandlers.js');
const studentIdentity = require('../utils/studentIdentity.js');
const attendanceUtil = require('../utils/attendance.js');
const runtimePaths = require('../runtimePaths.js');
const { isBlockedUploadName, validateUploadedFile } = require('../utils/uploadSecurity.js');
const { createAdminRecoveryRouter } = require('./adminRecovery.js');
const { createAdminArchiveRouter } = require('./adminArchive.js');
const { createAdminSystemRouter } = require('./adminSystem.js');
const { createAdminAccountsRouter } = require('./adminAccounts.js');
const { createAdminExamConfigRouter } = require('./adminExamConfig.js');
const { createSystemHealthRouter } = require('./systemHealth.js');
const { createAdminAuditRouter } = require('./adminAudit.js');
const { createAdminPrivacyRouter } = require('./adminPrivacy.js');
const { createAdminStudentRecordsRouter } = require('./adminStudentRecords.js');
const { createAdminCoursesRouter, courseIdError, parseCourseName, schoolExists } = require('./adminCourses.js');
const { createAdminAcademicRouter, resolveClassTermInput, CLASS_TERM_SCHEMA } = require('./adminAcademic.js');
const { createAdminCorrectionsRouter } = require('./adminCorrections.js');
const { nonSchoolDayCalendarItems } = require('../utils/calendarFeed.js');
const { createAdminQuestionBankRouter } = require('./adminQuestionBank.js');
const { createAdminGroupsRouter } = require('./adminGroups.js');
const { createAdminPreviewRouter } = require('./adminPreview.js');
const { createAdminMessagesRouter } = require('./adminMessages.js');
const { createAdminGuardiansRouter } = require('./adminGuardians.js');
const { createAdminAssignmentsRouter } = require('./adminAssignments.js');
const { createAdminCoursePackageRouter } = require('./adminCoursePackage.js');
const { createAdminDiaryRouter } = require('./adminDiary.js');
// Certificado no servidor (B16 / P4-S11): rotas novas e o emissor das rotas antigas.
const certificateRoutes = require('./adminCertificates.js');
const { certificateRecordWithoutInternalText } = require('../utils/certificates.js');
const { createAdminReportsRouter } = require('./adminReports.js');
const { createAdminStudentImportRouter } = require('./adminStudentImport.js');
const { createAdminGradeImportRouter } = require('./adminGradeImport.js');
const { remapCourseKeys } = require('../utils/coursePackage.js');
const { markReleaseBaseline } = require('../utils/releaseBaseline.js');
const { body, bool, either, int, list, num, query, shape, str } = require('../utils/inputSchema.js');
const { normalizeEvaluationQuestions, questionInputSchema } = require('../utils/questionModel.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes. As outras
// rotas do professor ficam para a fase 4 (scope_cuts do H9).
const adminEmailField = (label = 'e-mail') => str({ max: 254, nullable: true, label });
const adminIdField = (label) => str({ max: 100, nullable: true, label });
const adminTextField = (max, label) => str({ max, nullable: true, label });
// Dados institucionais e identidade visual da escola: objetos simples (cada campo é
// conferido por extractInstitutional e rejectInvalidBranding).
const schoolInfoField = () => shape({}, { nullable: true, label: 'dados da escola' });
const schoolBrandingField = () => shape({}, { nullable: true, label: 'identidade visual' });
// Tema da prova: vira a categoria da questão salva no banco, com o mesmo teto (500, com
// contador; decisões §12, sobra do H9b; routes/adminQuestionBank.js).
const { QUESTION_CATEGORY_MAX_CHARS } = require('./adminQuestionBank.js');
// Avaliação (POST e PUT /api/admin/evaluation, fase 3, P3-S1): tipo e tamanho de cada
// campo da questão pelo schema do modelo (questionInputSchema, utils/questionModel.js, o
// mesmo da correção ao vivo). Título, tema e rubrica geral não tinham limite na tela: os
// tetos são largos.
const evaluationQuestionField = () => questionInputSchema();
const evaluationFields = () => ({
    title: adminTextField(1000, 'título'),
    theme: adminTextField(QUESTION_CATEGORY_MAX_CHARS, 'tema'),
    rubric: str({ max: 200000, trim: false, nullable: true, label: 'rubrica' }),
    questions: list(evaluationQuestionField(), { max: 1000, nullable: true, label: 'questões' }),
    courseId: adminIdField('curso'),
    studentClass: adminTextField(200, 'turma'),
    moduleId: either([str({ max: 200, label: 'módulo' }), num({ label: 'módulo' })], { nullable: true, label: 'módulo' }),
    scope: adminTextField(20, 'escopo'),
});
const ADMIN_SCHEMAS = {
    evaluation: body(evaluationFields()),
    resetPassword: body({ email: adminEmailField(), newPassword: str({ max: 200, trim: false, nullable: true, label: 'nova senha' }) }),
    // Ajuste de tempo do Monitor: o motivo é opcional (diálogo do tempo, D20 do P3).
    adjustStudentTime: body({ reason: str({ max: 300, nullable: true, label: 'motivo' }) }),
    examStudent: body({
        studentEmail: adminEmailField('e-mail do aluno'),
        studentClass: adminTextField(200, 'turma'),
        courseId: adminIdField('curso'),
        examKey: adminTextField(200, 'prova'),
        applicationId: adminIdField('aplicação'),
        version: adminTextField(10, 'versão'),
    }),
    schoolCreate: body({ name: adminTextField(200, 'nome da escola'), info: schoolInfoField(), branding: schoolBrandingField() }),
    schoolUpdate: body({ id: adminIdField('escola'), name: adminTextField(200, 'nome da escola'), info: schoolInfoField(), branding: schoolBrandingField() }),
    schoolDelete: body({ id: adminIdField('escola') }),
    certificateIssue: body({
        email: adminEmailField(),
        courseName: adminTextField(200, 'curso'),
        courseId: adminIdField('curso'),
        ignorarRequisitos: bool({ label: 'emitir mesmo assim' }),
        justificativa: adminTextField(500, 'justificativa'),
    }),
    certificateRevoke: body({ id: adminIdField('certificado'), reason: adminTextField(500, 'motivo') }),
    observationCreate: body({
        email: adminEmailField(),
        category: adminTextField(100, 'categoria'),
        visibility: adminTextField(100, 'visibilidade'),
        text: adminTextField(5000, 'observação'),
    }),
    // A edição tem o mesmo teto da criação (sem ele, o texto de 5.000 do create passava
    // por aqui sem limite).
    observationUpdate: body({
        id: adminIdField('observação'),
        category: adminTextField(100, 'categoria'),
        visibility: adminTextField(100, 'visibilidade'),
        text: adminTextField(5000, 'observação'),
    }),
};
const {
    addExtraUnit,
    courseClasses: contentCourseClasses,
    effectiveStructure,
    ensureOverrides,
    findClass: findContentClass,
    forkEvaluation,
    forkMaterial,
    resetOverridesForCourseItem,
    resolveBaseKey,
    uniqueVariantKey,
} = require('../utils/classContent.js');

const VERSION_LABELS = ['A', 'B', 'C', 'D'];
const DEFAULT_ONLINE_DURATION_MINUTES = 60;
const DEFAULT_WAITING_ROOM_MINUTES = 10;
const CLASS_PERIODS = ['Manhã', 'Tarde', 'Noite'];
function normalizeClassPeriod(value) {
    const normalized = String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return CLASS_PERIODS.find(period => period.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === normalized) || null;
}
function isDeletedCourse(course) {
    return course && (course.deleted === true || course.status === 'deleted' || course.status === 'inactive' || !!course.deletedAt);
}

function courseUnitKeys(course) {
    return (course.structure || []).flatMap(mod => (mod.units || mod.items || []).map(unit => unit.apostilaKey || unit.key).filter(Boolean));
}

function moduleHours(mod) {
    const field = Number(mod.hours != null ? mod.hours : mod.carga);
    if (Number.isFinite(field) && field > 0) return field;
    const m = String(mod.name || mod.title || '').match(/(\d+)\s*h/i);
    return m ? Number(m[1]) : 0;
}

function estimateCourseHours(course) {
    return (course.structure || []).reduce((sum, mod) => sum + moduleHours(mod), 0);
}

function studentClassNames(student) {
    const raw = student.classes && student.classes.length ? student.classes : (student.studentClass ? [student.studentClass] : []);
    return raw.map(cls => typeof cls === 'string' ? cls : cls && cls.name).filter(Boolean);
}

function studentBelongsToClass(student, className, courseId) {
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

// Contexto curso/turma das notas (Resultados, quadro, planilhas e boletim), com os
// alunos e turmas para situar registros antigos sem curso (ver gradebook.js).
function gradeScope(courseId, studentClass) {
    return { courseId, studentClass, students: db.memory.students || [], classes: db.memory.classes || [] };
}

// ----------------------------------------------------
// ROTAS DE API DO INSTRUTOR (ADMINISTRADOR)
// ----------------------------------------------------

// `account`: só os pedidos de curso do escopo de quem vê (a Secretaria vê as escolas
// dela; o administrador, todos).
function enrollmentRows(courseId = '', studentClass = '', account = null) {
    const courses = db.memory.courses || [];
    const classes = db.memory.classes || [];
    return (db.memory.students || []).flatMap(student => (student.enrollmentRequests || []).map(request => {
        const course = courses.find(item => item.id === request.courseId);
        const requestedClass = classes.find(item => item.courseId === request.courseId && item.name === request.requestedClassName);
        return {
            ...request,
            studentName: student.nomeSocial || student.name || student.email,
            studentEmail: student.email,
            studentPhone: student.phone || '',
            guardian: student.guardian || null,
            courseName: course?.name || request.courseId,
            requestedPeriod: request.requestedPeriod || requestedClass?.period || '',
        };
    })).filter(request => (!account || adminCanAccessCourse(account, request.courseId))
        && (!courseId || request.courseId === courseId)
        && (!studentClass || request.requestedClassName === studentClass || request.assignedClassName === studentClass))
        .sort((a, b) => {
            if (a.status === 'pending' && b.status !== 'pending') return -1;
            if (a.status !== 'pending' && b.status === 'pending') return 1;
            return Number(b.createdAt || 0) - Number(a.createdAt || 0);
        });
}

function findEnrollmentRequest(requestId) {
    for (const student of (db.memory.students || [])) {
        const request = (student.enrollmentRequests || []).find(item => item.id === requestId);
        if (request) return { student, request };
    }
    return null;
}

// Aprovar matrícula (D16 do P4): o administrador e quem tiver enrollments.approve
// (Secretaria); o professor continua sem. Quem não é o administrador só vê, aprova e
// recusa pedido de curso do próprio escopo (as escolas da Secretaria).
function canApproveEnrollments(account) {
    return hasAdminCapability(account, 'enrollments.approve');
}

const ENROLLMENT_APPROVAL_DENIED = 'Sua conta não pode analisar pedidos de matrícula.';

// Pedido de curso fora do escopo: a mesma recusa do guarda (403, sem dizer o que há lá).
function enrollmentRequestOutOfScope(account, request) {
    return !adminCanAccessCourse(account, request && request.courseId);
}

router.get('/api/admin/enrollment-requests', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        if (studentClass && !findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)) {
            return res.status(404).json({ error: 'Turma não encontrada.' });
        }
        const rows = enrollmentRows(courseId, studentClass, matchedAdmin);
        res.json({ requests: rows, pendingCount: rows.filter(item => item.status === 'pending').length });
    });
});

router.post('/api/admin/enrollment-requests/:id/approve', (req, res) => {
    // validateAdmin entrega (config, conta): com um só parâmetro a conta era o config e o
    // bloqueio de professor nunca valia.
    validateAdmin(req, res, async (config, matchedAdmin) => {
        if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
        const found = findEnrollmentRequest(req.params.id);
        if (!found) return res.status(404).json({ error: 'Solicitação não encontrada.' });
        if (enrollmentRequestOutOfScope(matchedAdmin, found.request)) {
            return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
        }
        if (found.request.status !== 'pending') return res.status(409).json({ error: 'Esta solicitação já foi analisada.' });
        // Cadastro mesclado em outro (C22) não é matriculado: a mesclagem passa os pedidos
        // para o cadastro que ficou; este só aparece de dado antigo.
        if (isMergedStudent(found.student)) {
            return res.status(409).json({ success: false, code: 'student_merged', error: 'Este pedido é de um cadastro mesclado em outro: aprove o pedido no cadastro que ficou.' });
        }
        const className = String(req.body.className || found.request.requestedClassName || '').trim();
        const cls = (db.memory.classes || []).find(item => item.courseId === found.request.courseId && item.name === className);
        if (!cls) return res.status(400).json({ error: 'Escolha uma turma válida deste curso.' });
        // Turma encerrada (B10) não recebe matrícula nova.
        if (!assertClassOpen(cls, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
        if (!Array.isArray(found.student.classes)) found.student.classes = [];
        const alreadyMember = found.student.classes.some(item => {
            if (item && typeof item === 'object') return item.courseId === cls.courseId && item.name === cls.name;
            return item === cls.name;
        });
        if (!alreadyMember) {
            // Matrícula nova ganha 'desde' (B10); as que já estavam ficam como estão.
            const change = enrollmentChange(found.student, [...found.student.classes, { name: cls.name, courseId: cls.courseId, period: cls.period || '' }]);
            found.student.classes = change.classes;
        }
        if (!found.student.studentClass) {
            found.student.studentClass = cls.name;
            found.student.period = cls.period || '';
        }
        const now = Date.now();
        found.request.status = 'approved';
        found.request.assignedClassName = cls.name;
        found.request.assignedPeriod = cls.period || '';
        found.request.reviewedAt = now;
        found.request.updatedAt = now;
        found.request.reviewedBy = matchedAdmin?.email || 'admin';
        found.request.rejectionReason = '';
        found.student.updatedAt = now;
        recordStudentAudit(db.memory, {
            actor: matchedAdmin?.email || 'admin',
            studentEmail: found.student.email,
            action: 'enrollment_approved',
            changes: [{ field: 'Matrícula', oldValue: 'Pendente', newValue: `${found.request.courseId} · ${cls.name}` }],
            req,
        });
        await db.save();
        res.json({ success: true, request: found.request });
    });
});

router.post('/api/admin/enrollment-requests/:id/reject', (req, res) => {
    // validateAdmin entrega (config, conta): com um só parâmetro a conta era o config e o
    // bloqueio de professor nunca valia.
    validateAdmin(req, res, async (config, matchedAdmin) => {
        if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
        const found = findEnrollmentRequest(req.params.id);
        if (!found) return res.status(404).json({ error: 'Solicitação não encontrada.' });
        if (enrollmentRequestOutOfScope(matchedAdmin, found.request)) {
            return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
        }
        if (found.request.status !== 'pending') return res.status(409).json({ error: 'Esta solicitação já foi analisada.' });
        const reason = String(req.body.reason || '').trim();
        if (!reason) return res.status(400).json({ error: 'Informe o motivo da recusa.' });
        const now = Date.now();
        found.request.status = 'rejected';
        found.request.rejectionReason = reason.slice(0, 500);
        found.request.reviewedAt = now;
        found.request.updatedAt = now;
        found.request.reviewedBy = matchedAdmin?.email || 'admin';
        found.student.updatedAt = now;
        recordStudentAudit(db.memory, {
            actor: matchedAdmin?.email || 'admin',
            studentEmail: found.student.email,
            action: 'enrollment_rejected',
            changes: [{ field: 'Matrícula', oldValue: 'Pendente', newValue: `Recusada: ${found.request.rejectionReason}` }],
            req,
        });
        await db.save();
        res.json({ success: true, request: found.request });
    });
});



// Texto da resposta do "Redefinir senha" e da criação (a tela mostra o mesmo).
function resetPasswordMessage(changeRequired, deferred) {
    if (!changeRequired) return 'Senha redefinida.';
    if (deferred) return 'Senha redefinida. O aluno está fazendo uma prova agora: ele vai escolher uma senha nova no primeiro acesso depois da prova.';
    return 'Senha redefinida. No próximo acesso o aluno vai escolher uma senha nova.';
}

// Redefinir senha do aluno (H5a; UXA-13, SEG-06).
// - newPassword vazio ou ausente: o servidor gera uma senha temporária (xxxxx-xxxxx) e a
//   devolve só nesta resposta (temporaryPassword), para o professor entregar ao aluno;
// - newPassword digitado: passa pela política de senha (a senha "a" era aceita);
// - nos dois casos o aluno troca a senha no próximo acesso (mustChangePassword, decisão
//   P3 do Alan), o pedido de "Esqueci a senha" é atendido e o reset fica na auditoria
//   (student_password_reset, nunca com a senha). Antes não ficava registro nenhum;
// - a resposta diz o que vale de fato: com TEST_MODE a troca não é pedida
//   (mustChangePassword false) e, com o aluno em prova agora, ela fica para o primeiro
//   acesso depois da prova (passwordChangeDeferred), em vez de prometer a troca já.
// O escopo continua o de sempre: page.students e aluno visível ao professor (guarda).
router.post('/api/admin/reset-password', ADMIN_SCHEMAS.resetPassword, (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const typed = typeof req.body.newPassword === 'string' ? req.body.newPassword.trim() : '';
        if (!email) return res.status(400).json({ success: false, error: 'Informe o e-mail do aluno.', field: 'email' });
        if (req.body.newPassword !== undefined && req.body.newPassword !== null && typeof req.body.newPassword !== 'string') {
            return res.status(400).json({ success: false, error: 'Nova senha inválida.', field: 'newPassword' });
        }
        const findStudent = () => (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
        const target = findStudent();
        if (!target) return res.status(404).json({ error: 'Estudante não encontrado.' });
        // Cadastro anonimizado (H7c) não volta a ter acesso.
        if (isAnonymizedStudent(target)) return res.status(409).json({ success: false, code: 'student_anonymized', error: ANONYMIZED_EDIT_REFUSAL });
        if (isMergedStudent(target)) return res.status(409).json({ success: false, code: 'student_merged', error: MERGED_EDIT_REFUSAL });

        const mode = typed ? 'typed' : 'generated';
        let temporaryPassword = null;
        if (typed) {
            const policy = validateNewPassword(typed, {
                kind: 'student', email: target.email, name: target.name, nomeSocial: target.nomeSocial, matricula: target.matricula,
            });
            if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'newPassword'));
        } else {
            temporaryPassword = generateTemporaryPassword();
        }

        // Hash com o scrypt assíncrono (DES-07); a busca e a gravação acontecem depois da
        // espera, sem nada mudar no meio.
        const passwordHash = await db.hashPasswordAsync(typed || temporaryPassword);
        const student = findStudent();
        if (!student) return res.status(404).json({ error: 'Estudante não encontrado.' });

        const now = Date.now();
        student.password = passwordHash;
        student.recoveryRequested = false; // Limpa a solicitação de redefinição
        student.passwordChangedAt = new Date(now).toISOString();
        requirePasswordChange(student, 'reset');
        student.updatedAt = now;
        // Quem estava logado com a senha antiga sai (H5b, SEG-10): antes o aparelho onde o
        // aluno estava (ou quem tinha a senha antiga) continuava entrando até 8 h. Com uma
        // tentativa aberta agora, a sessão termina a prova e acaba no primeiro pedido
        // depois dela (sessionsInvalidBefore, conferido em validateStudentSession). Só a
        // tentativa aberta conta: a prova da turma que o aluno ainda não abriu não segura a
        // sessão antiga (ele entra de novo com a senha nova, e a troca dela fica para
        // depois da prova pela regra do H5a). O atraso de login por senhas erradas também
        // é liberado: o aluno entra na hora com a senha nova.
        student.sessionsInvalidBefore = now;
        const attemptOpen = studentHasOpenAttempt(db.memory, student.email, now);
        const inExamNow = studentHasExamInProgress(db.memory, student.email, student, now);
        // O aparelho de antes recebe 401 { reason: 'password_reset' } no pedido seguinte
        // (e não o "sessão expirada" genérico).
        const sessionEnded = !attemptOpen && revokeStudentSession(db.memory, student.email, { reason: 'password_reset', now });
        loginGuard.clear(loginGuard.accountKey('student', student.email));
        recordAudit(db.memory, {
            req,
            actor: matchedAdmin,
            action: 'student_password_reset',
            category: 'security',
            studentEmail: student.email,
            details: { mode, mustChangePassword: true },
        }, { timestamp: now });
        await db.save();

        // Com TEST_MODE (demonstração) a troca não é pedida, e com o aluno em prova ela
        // fica para depois: a resposta diz o que vale.
        const changeRequired = passwordChangeRuleActive();
        const deferred = changeRequired && inExamNow;
        res.json({
            success: true,
            message: resetPasswordMessage(changeRequired, deferred),
            mustChangePassword: changeRequired,
            passwordChangeDeferred: deferred,
            sessionEnded,
            ...(temporaryPassword ? { temporaryPassword } : {}),
        });
    });
});

// Liberar login do aluno (H5b; SEG-06, decisão 6 do Alan): depois de muitas senhas
// erradas a conta espera antes de tentar de novo (utils/loginGuard.js); o professor libera
// na hora, sem mexer na senha. Mesmo escopo do "Redefinir senha": page.students e aluno
// visível ao professor (validateProfessorRequestScope pelo e-mail do corpo). Fica na
// auditoria (student_login_unlocked).
router.post('/api/admin/student/unlock-login', (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!email) return res.status(400).json({ success: false, error: 'Informe o e-mail do aluno.', field: 'email' });
        const student = (db.memory.students || []).find(item => item && item.email && item.email.toLowerCase() === email);
        if (!student) return res.status(404).json({ error: 'Estudante não encontrado.' });
        const key = loginGuard.accountKey('student', email);
        // Só a conta que chegou ao atraso (5 senhas erradas ou mais) é liberada e vai para a
        // auditoria. Com 1 a 4 falhas não há bloqueio: a resposta diz isso e nada muda
        // (antes, o contador era apagado e a auditoria ganhava um desbloqueio vazio; sobra do
        // H5b, J2).
        const before = loginGuard.protectionFor(key);
        const released = before ? loginGuard.clear(key) : false;
        if (released) {
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'student_login_unlocked',
                category: 'account',
                studentEmail: student.email,
                details: { failures: before.failures, retryAt: before.retryAt },
            });
            await db.save();
        }
        res.json({
            success: true,
            unlocked: released,
            message: released ? 'Login liberado. O aluno já pode entrar.' : 'Este aluno não estava com o login em espera.',
        });
    });
});

// Excluir aluno direto saiu (H7c; FUN-03, decisão 4 do Alan): o aluno é desligado
// primeiro (bulk-status, "Desligar aluno") e o cadastro encerrado é anonimizado ou
// apagado de vez caso a caso em Cadastros encerrados (routes/adminStudentRecords.js,
// utils/studentLifecycle.js). A rota antiga responde 410 e não remove nada, para nenhuma
// tela ou script esquecido apagar o histórico escolar.
router.post('/api/admin/delete-student', (req, res) => {
    validateAdmin(req, res, () => {
        res.status(410).json({
            success: false,
            code: 'student_delete_replaced',
            error: 'A exclusão direta foi substituída. Desligue o aluno e use Cadastros encerrados.',
        });
    });
});

// Obter submissões de provas
router.get('/api/admin/submissions', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        // Mesmo recorte do boletim e da planilha: registro antigo sem curso entra
        // só no curso da matrícula do aluno naquela turma.
        const applicationId = String(req.query.applicationId || '').trim();
        const scoped = scopeSubmissionsToContext(filterSubmissionsForAdmin(submissions, matchedAdmin), gradeScope(courseId, studentClass));
        // O resultado consolidado (melhor nota, média...) é calculado sobre o grupo inteiro
        // do escopo; só depois a lista fica com as entregas da aplicação pedida ("Liberar
        // notas" do Monitor). Sem examSnapshot (DES-13): nenhuma tela lê as questões da
        // lista, e a revisão (/submissions/:id/review) lê o snapshot no servidor. Era o
        // grosso da resposta (13,2 MB por turma num ano de dados, 1,96 MB sem ele).
        const enriched = enrichSubmissionsWithAttemptResult(scoped)
            .filter(item => !applicationId || String(item.applicationId || '') === applicationId);
        // Avaliação manual da turma (man_*, B6 / P2-S3): o título vai junto (examTitle), para
        // Resultados não mostrar o id técnico, e a avaliação arquivada vem marcada
        // (assessmentArchived: a nota fica na lista e sai da média do aluno, como no quadro e
        // no boletim); as provas continuam como sempre.
        const archivedManual = (item) => {
            const cls = (db.memory.classes || []).find(entry => entry && String(entry.name || '') === String(item.studentClass || item.student?.studentClass || '')
                && String(entry.courseId || '') === String(item.courseId || item.student?.courseId || ''));
            return !!(manualItemOfClass(cls, item.examKey) || {}).arquivadoEm;
        };
        res.json(enriched.map(({ examSnapshot, ...rest }) => (isManualItemId(rest.examKey)
            ? {
                ...rest,
                examTitle: manualAssessmentTitleForSubmission(db.memory.classes || [], rest) || 'Avaliação da turma',
                ...(archivedManual(rest) ? { assessmentArchived: true } : {}),
            }
            : rest)));
    });
});

const RESULT_POLICY_LABELS = { highest: 'Melhor nota', latest: 'Última tentativa', average: 'Média das consideradas', selected: 'Tentativa escolhida' };

// Controla quais tentativas entram no resultado e como a nota consolidada é calculada.
// Cada mudança fica na auditoria do aluno com a nota antes e depois (AVA-08).
router.post('/api/admin/submissions/result-control', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { submissionId, action, policy } = req.body || {};
        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const allowedIds = new Set(filterSubmissionsForAdmin(submissions, matchedAdmin).map(item => String(item.id)));
        const target = submissions.find(item => String(item.id) === String(submissionId) && allowedIds.has(String(item.id)));
        if (!target) return res.status(404).json({ error: 'Tentativa não encontrada.' });

        // Mesmo grupo que Resultados, boletim e quadro mostram: registro antigo sem
        // curso entra no grupo do lançamento novo da mesma prova (curso/turma
        // completados pela matrícula). Antes a ação mexia só em parte do grupo e a
        // nota mostrada não mudava.
        const groups = createResolvedGroupKey(gradeScope('', ''));
        const groupKey = groups.key(target);
        const group = submissions.filter(item => allowedIds.has(String(item.id)) && groups.key(item) === groupKey);
        if (group.length === 0) return res.status(404).json({ error: 'Tentativas não encontradas.' });
        const groupResult = () => enrichSubmissionsWithAttemptResult(group.map(groups.resolved));
        const before = groupResult().find(item => String(item.id) === String(target.id));
        if (!['archive', 'restore', 'select', 'policy'].includes(action)) return res.status(400).json({ error: 'Ação de resultado inválida.' });
        if (action === 'policy' && !VALID_POLICIES.has(policy)) return res.status(400).json({ error: 'Regra de cálculo inválida.' });
        // Turma encerrada não muda a composição da nota.
        if (!assertClassOpen(classesOfSubmissions(db.memory, group.map(groups.resolved)), { res })) return;
        // Grupo com alguma tentativa já publicada: o aluno já viu a nota, então mudar a
        // composição pede o motivo (CONF-09). Conferido antes de mexer em qualquer coisa.
        const motive = gradeChangeReason(req.body, { required: group.some(item => item.gradePublished === true) });
        if (!motive.ok) return res.status(motive.status).json(motive.body);

        if (action === 'archive') {
            target.resultStatus = 'archived';
            target.selectedForResult = false;
            target.archivedAt = new Date().toISOString();
            target.archivedBy = matchedAdmin?.email || 'admin';
        } else if (action === 'restore') {
            target.resultStatus = 'considered';
            target.archivedAt = null;
            target.archivedBy = null;
        } else if (action === 'select') {
            group.forEach(item => {
                item.aggregationPolicy = 'selected';
                item.selectedForResult = String(item.id) === String(target.id);
            });
            target.resultStatus = 'considered';
            target.archivedAt = null;
            target.archivedBy = null;
        } else if (action === 'policy') {
            if (!VALID_POLICIES.has(policy)) return res.status(400).json({ error: 'Regra de cálculo inválida.' });
            group.forEach(item => { item.aggregationPolicy = policy; });
            if (policy === 'selected' && !group.some(item => item.selectedForResult && item.resultStatus !== 'archived')) {
                const fallback = [...group].filter(item => item.resultStatus !== 'archived').sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0];
                if (fallback) fallback.selectedForResult = true;
            }
        } else {
            return res.status(400).json({ error: 'Ação de resultado inválida.' });
        }

        const refreshed = groupResult();
        const after = refreshed.find(item => String(item.id) === String(target.id));
        const title = examTitle(target.examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes });
        const policyLabel = value => RESULT_POLICY_LABELS[value] || value || 'Melhor nota';
        const consolidated = item => (item && item.consolidatedScore != null ? formatGradeBR(item.consolidatedScore) : 'sem nota');
        const actionLabel = {
            archive: `tentativa ${target.attemptNumber || 1} desconsiderada`,
            restore: `tentativa ${target.attemptNumber || 1} reconsiderada`,
            select: `tentativa ${target.attemptNumber || 1} escolhida para a nota`,
            policy: `regra: ${policyLabel(policy)}`,
        }[action];
        recordGradeAudit(db.memory, {
            req,
            actor: matchedAdmin,
            submission: target,
            action: `grade_result_${action}`,
            field: 'Composição da nota',
            oldValue: `${title}: ${consolidated(before)} (regra: ${policyLabel(before?.aggregationPolicy)})`,
            newValue: `${title}: ${consolidated(after)} · ${actionLabel}`,
            reason: motive.reason,
        });
        writeJSON(DB_SUBMISSIONS_FILE, submissions);
        res.json({ success: true, submissions: refreshed });
    });
});

// Visualização completa e corrigida de uma tentativa.
router.get('/api/admin/submissions/:id/review', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const allowed = filterSubmissionsForAdmin(submissions, matchedAdmin);
        const submission = allowed.find(item => String(item.id) === String(req.params.id));
        if (!submission) return res.status(404).json({ error: 'Entrega não encontrada.' });

        const gradedAnswers = Array.isArray(submission.gradedAnswers) ? submission.gradedAnswers : [];
        const gradedByNumber = new Map(gradedAnswers.map(answer => [Number(answer.questionNumber), answer]));
        const submittedNumbers = gradedAnswers.map(answer => Number(answer.questionNumber)).filter(Number.isFinite);
        // Cartão-resposta (prova impressa): a revisão mostra a versão impressa do histórico,
        // como antes; as questões que a entrega guardou desde o P3-S4a (examSnapshot, para a
        // correção do professor) só entram quando o histórico não tem a versão.
        const ownSnapshot = submission.examSnapshot && Array.isArray(submission.examSnapshot.questions)
            ? submission.examSnapshot
            : null;
        const cardEntry = submission.entryMode === 'card' && !submission.applicationId;
        let snapshot = cardEntry ? null : ownSnapshot;
        let source = snapshot ? 'attempt' : null;

        if (!snapshot && submittedNumbers.length > 0) {
            const studentClass = submission.studentClass || submission.student?.studentClass;
            const courseId = submission.courseId || submission.student?.courseId;
            const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
            const history = cls?.examHistory && Array.isArray(cls.examHistory[submission.examKey])
                ? cls.examHistory[submission.examKey]
                : [];
            const historyEntries = submission.activeHistoryId
                ? [...history.filter(entry => entry.id === submission.activeHistoryId), ...history.filter(entry => entry.id !== submission.activeHistoryId).reverse()]
                : [...history].reverse();
            for (const entry of historyEntries) {
                const rawSnapshots = Array.isArray(entry.versionSnapshots) && entry.versionSnapshots.length
                    ? entry.versionSnapshots
                    : (Array.isArray(entry.printSnapshot) ? entry.printSnapshot : []);
                const candidates = rawSnapshots.filter(candidate => String(candidate?.version || 'A').toUpperCase() === String(submission.assignedVersion || 'A').toUpperCase());
                const matched = candidates.find(candidate => {
                    const numbers = new Set((candidate.questions || []).map(question => Number(question.originalNumber || question.number)));
                    return submittedNumbers.every(number => numbers.has(number));
                });
                if (matched) {
                    snapshot = matched;
                    source = 'history';
                    break;
                }
            }
        }
        if (!snapshot && ownSnapshot) {
            snapshot = ownSnapshot;
            source = 'attempt';
        }

        let questions = snapshot && Array.isArray(snapshot.questions) ? snapshot.questions : [];
        if (questions.length === 0 && submittedNumbers.length > 0) {
            const evaluation = db.memory.evaluations[submission.examKey];
            const available = Array.isArray(evaluation?.questions) ? evaluation.questions : [];
            questions = submittedNumbers.map(number => available.find((question, index) => Number(question.originalNumber || question.number || index + 1) === number)).filter(Boolean);
            source = 'evaluation';
        }

        const reviewQuestions = questions
            .map((question, index) => {
                const questionNumber = Number(question.originalNumber || question.number || index + 1);
                const graded = gradedByNumber.get(questionNumber);
                if (!graded) return null;
                const studentChoice = graded.studentChoice ? String(graded.studentChoice).toUpperCase() : null;
                const correctAnswer = graded.correctAnswer ? String(graded.correctAnswer).toUpperCase() : null;
                const rawAlternatives = Array.isArray(question.alternatives)
                    ? question.alternatives
                    : Object.entries(question.alternatives || {}).map(([letter, text]) => ({ letter, text }));
                return {
                    position: index + 1,
                    questionNumber,
                    text: question.questionText || question.text || `Questão ${questionNumber}`,
                    studentChoice,
                    correctAnswer,
                    // Letras como o aluno viu (AVA-05); studentChoice/correctAnswer são as originais.
                    studentChoiceSeen: seenLetterFor(submission, { alternatives: rawAlternatives }, studentChoice),
                    correctAnswerSeen: seenLetterFor(submission, { alternatives: rawAlternatives }, correctAnswer),
                    isCorrect: graded.isCorrect === true,
                    // Tipos da fase 3 (P3-S1): texto da resposta, pontos e "aguardando correção".
                    ...reviewAnswerFields(submission, question, graded, rawAlternatives),
                    alternatives: rawAlternatives.map((alternative, alternativeIndex) => {
                        const canonicalLetter = String(alternative.letter || String.fromCharCode(65 + alternativeIndex)).toUpperCase();
                        return {
                            // letter: a que o aluno viu na tela; canonicalLetter: a original (gabarito).
                            letter: seenAlternativeLetter(submission, alternative, alternativeIndex),
                            canonicalLetter,
                            text: alternative.text ?? alternative.label ?? String(alternative),
                            selectedByStudent: canonicalLetter === studentChoice
                                || (Array.isArray(graded.studentChoices) && graded.studentChoices.map(letter => String(letter).toUpperCase()).includes(canonicalLetter)),
                            correct: alternativeIsCorrect(canonicalLetter, correctAnswer, graded, alternative)
                        };
                    })
                };
            })
            .filter(Boolean);

        // Histórico da nota: auditoria desta entrega (lançamento, publicação,
        // composição) e recorreções por anulação/troca de questão (scoreHistory). O motivo
        // de mudar nota já publicada (H7a-2) vem junto: o professor não vê a tela
        // Auditoria, mas vê aqui o porquê de cada mudança.
        const history = [
            ...(db.memory.auditLogs || [])
                .filter(entry => entry && entry.submissionId != null && String(entry.submissionId) === String(submission.id))
                .map(entry => ({ id: entry.id, at: entry.timestamp, actor: entry.actor, field: entry.field, oldValue: entry.oldValue, newValue: entry.newValue, reason: entry.reason || '' })),
            ...(Array.isArray(submission.scoreHistory) ? submission.scoreHistory : [])
                .filter(entry => !entry.auditId)
                .map((entry, index) => ({ id: `score_${index}`, at: Date.parse(entry.at) || entry.at, actor: entry.by || 'sistema', field: 'Nota recalculada', oldValue: formatGradeBR(entry.from), newValue: `${formatGradeBR(entry.to)}${entry.reason ? ` · ${entry.reason}` : ''}` })),
        ].sort((a, b) => Number(b.at || 0) - Number(a.at || 0));

        res.json({
            success: true,
            source,
            submissionId: submission.id,
            alternativeLabels: alternativeLabelsMode(submission),
            assignedVersion: submission.assignedVersion || snapshot?.version || 'A',
            examCode: submission.examSnapshot?.examCode || snapshot?.examCode || null,
            questions: reviewQuestions,
            history
        });
    });
});

router.post('/api/admin/submissions/publish', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const rawIds = req.body?.ids;
        if (!Array.isArray(rawIds) || rawIds.some(id => !['string', 'number'].includes(typeof id))) {
            return res.status(400).json({ error: 'Selecione ao menos uma nota.' });
        }
        if (req.body?.published !== undefined && typeof req.body.published !== 'boolean') {
            return res.status(400).json({ error: 'Informe se a nota deve ser publicada ou ocultada.' });
        }
        const ids = new Set(rawIds.map(String));
        const published = req.body?.published !== false;
        if (ids.size === 0) return res.status(400).json({ error: 'Selecione ao menos uma nota.' });
        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const allowedIds = new Set(filterSubmissionsForAdmin(submissions, matchedAdmin).map(item => String(item.id)));
        // Turma encerrada não publica nem oculta nota.
        if (!assertClassOpen(classesOfSubmissions(db.memory, submissions.filter(item => ids.has(String(item.id)) && allowedIds.has(String(item.id)))), { res })) return;
        // Ocultar uma nota que o aluno já viu pede o motivo (CONF-09); publicar não. A
        // conferência vem antes de qualquer mudança: sem o motivo, nenhuma nota muda.
        const hidesPublished = !published && submissions.some(item => ids.has(String(item.id)) && allowedIds.has(String(item.id)) && item.gradePublished === true);
        const motive = gradeChangeReason(req.body, { required: hidesPublished });
        if (!motive.ok) return res.status(motive.status).json(motive.body);
        let updated = 0;
        let skippedInvalid = 0;
        let skippedPendingCorrection = 0;
        submissions.forEach(item => {
            if (!ids.has(String(item.id)) || !allowedIds.has(String(item.id))) return;
            // Nota inválida (vazia ou fora de 0 a 10, de registros antigos) nunca é publicada.
            if (published && normalizeScore(item.score) === null) { skippedInvalid++; return; }
            // Entrega esperando a correção do professor (P3-S4a, D7): a nota dela é só a das
            // objetivas e não vai para o aluno até a correção ser concluída. A anulada por
            // integridade não espera correção (vale a decisão do professor).
            if (published && integrityDecision(item) === null && isAwaitingCorrection(item)) { skippedPendingCorrection++; return; }
            const wasPublished = item.gradePublished === true;
            item.gradePublished = published;
            // Publicar de novo uma nota que já estava publicada mantém a hora da publicação:
            // é dela que contam o prazo do pedido de revisão (7 dias, P3-S5) e o aviso "Nota
            // alterada" das mudanças depois dela (antes, a hora andava e a nota antiga
            // voltava como novidade no sino do aluno).
            item.gradePublishedAt = published ? (wasPublished && Number(item.gradePublishedAt) > 0 ? item.gradePublishedAt : Date.now()) : null;
            item.gradePublishedBy = published ? (matchedAdmin?.email || 'admin') : null;
            updated++;
            if (wasPublished !== published) {
                recordGradeAudit(db.memory, {
                    req,
                    actor: matchedAdmin,
                    submission: item,
                    action: published ? 'grade_publish' : 'grade_unpublish',
                    field: 'Publicação da nota',
                    oldValue: `${describeSubmissionGrade(item, examTitle(item.examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes }))} · ${wasPublished ? 'publicada' : 'em revisão'}`,
                    newValue: published ? 'publicada para o aluno' : 'oculta do aluno',
                    reason: motive.reason,
                });
            }
        });
        writeJSON(DB_SUBMISSIONS_FILE, submissions);
        res.json({ success: true, updated, published, skippedInvalid, skippedPendingCorrection });
    });
});

// Excluir registro de submissão. A entrega sai das listas e vai para a lixeira de
// notas: a auditoria do aluno guarda uma cópia completa do registro, de onde ele
// pode ser restaurado (AVA-08).
router.post('/api/admin/submissions/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id, studentEmail, examKey } = req.body || {};
        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const allowedIds = new Set(filterSubmissionsForAdmin(submissions, matchedAdmin).map(item => String(item.id)));
        let removed;
        if (id !== undefined && id !== null && id !== '') {
            if (!['string', 'number'].includes(typeof id)) return res.status(400).json({ error: 'Identificador da tentativa inválido.' });
            if (!allowedIds.has(String(id))) return res.status(404).json({ error: 'Tentativa não encontrada.' });
            removed = submissions.filter(item => String(item.id) === String(id));
        } else {
            if (typeof studentEmail !== 'string' || !studentEmail.trim() || typeof examKey !== 'string' || !examKey.trim()) {
                return res.status(400).json({ error: 'Dados insuficientes para exclusão.' });
            }
            const normalizedEmail = studentEmail.trim().toLowerCase();
            removed = submissions.filter(item => (
                allowedIds.has(String(item.id)) &&
                item.student?.email?.toLowerCase() === normalizedEmail &&
                item.examKey === examKey.trim()
            ));
        }
        if (removed.length === 0) return res.status(404).json({ error: 'Tentativa não encontrada.' });
        // Turma encerrada não perde nota.
        if (!assertClassOpen(classesOfSubmissions(db.memory, removed), { res })) return;
        // Excluir uma nota que o aluno já viu pede o motivo (CONF-09), antes de excluir.
        const motive = gradeChangeReason(req.body, { required: removed.some(item => item.gradePublished === true) });
        if (!motive.ok) return res.status(motive.status).json(motive.body);

        const removedSet = new Set(removed);
        removed.forEach(item => {
            recordGradeAudit(db.memory, {
                req,
                actor: matchedAdmin,
                submission: item,
                action: 'grade_delete',
                field: 'Nota',
                oldValue: `${describeSubmissionGrade(item, examTitle(item.examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes }))} · tentativa ${item.attemptNumber || 1}${item.gradePublished === true ? ' · publicada' : ''}`,
                newValue: 'registro excluído',
                details: { deletedSubmission: item },
                reason: motive.reason,
            });
        });
        writeJSON(DB_SUBMISSIONS_FILE, submissions.filter(item => !removedSet.has(item)));
        res.json({ success: true, removed: removed.length, message: 'Registro de prova excluído com sucesso!' });
    });
});

// Lixeira de notas (AVA-08, FUN-03): uma nota está na lixeira quando a entrega não existe
// mais (nenhuma entrega atual com aquele id) e há pelo menos uma exclusão (grade_delete
// com a cópia do registro). De cada entrega aparece só a exclusão mais recente. A
// restauração de backup junta a trilha (mergeAuditTrails), e a entrega pode ter voltado
// com o backup (sai da lixeira sozinha), ter sido excluída de novo (uma linha só, a
// última) ou ter sumido de novo com o backup depois de restaurada da lixeira (volta
// para a lixeira).
// O grade_restore só conta quando nenhuma restauração de backup veio depois dele: a nota
// que voltou da lixeira e depois saiu das notas por outro caminho (curso arquivado, aluno
// excluído, tentativa reaberta) não reaparece na lixeira com a cópia velha, como antes do
// merge. Restaurar essa cópia sobrepunha a versão guardada no curso arquivado.
function gradeTrashIndex() {
    const current = new Set((db.memory.submissions || []).map(item => String(item && item.id)));
    const latest = new Map();
    const restoredAt = new Map();
    let lastBackupRestore = -Infinity;
    (db.memory.auditLogs || []).forEach(entry => {
        if (!entry || typeof entry !== 'object') return;
        const action = entry.action || entry.type;
        const time = auditTimestamp(entry.timestamp !== undefined && entry.timestamp !== null ? entry.timestamp : entry.at);
        if (action === 'backup_restored') {
            lastBackupRestore = Math.max(lastBackupRestore, time);
            return;
        }
        if (action === 'grade_restore' && entry.details && entry.details.fromAuditId) {
            const key = String(entry.details.fromAuditId);
            restoredAt.set(key, Math.max(restoredAt.has(key) ? restoredAt.get(key) : -Infinity, time));
            return;
        }
        if (action !== 'grade_delete' || !entry.details || !entry.details.deletedSubmission) return;
        const copyId = entry.details.deletedSubmission.id;
        if (copyId === undefined || copyId === null || current.has(String(copyId))) return;
        const previous = latest.get(String(copyId));
        // Mesma hora: vale a que veio depois na trilha.
        if (!previous || time >= previous.time) latest.set(String(copyId), { entry, time });
    });
    const visible = [];
    const leftByOtherPath = new Set();
    latest.forEach(({ entry }) => {
        const restoredTime = restoredAt.get(String(entry.id));
        if (restoredTime === undefined || lastBackupRestore >= restoredTime) visible.push(entry);
        else leftByOtherPath.add(String(entry.id));
    });
    return { visible, latest, leftByOtherPath };
}

function deletedGradeEntries() {
    return gradeTrashIndex().visible;
}

function registeredStudentByEmail(email) {
    const normalized = String(email || '').trim().toLowerCase();
    return normalized ? (db.memory.students || []).find(item => item.email && item.email.toLowerCase() === normalized) || null : null;
}

// Cópia da nota excluída com o e-mail atual do aluno. A troca de e-mail renomeia a
// cópia (renameStudentEmailEverywhere); trocas feitas antes disso só renomearam o
// studentEmail da auditoria, então ele vale quando o e-mail da cópia saiu do cadastro.
function deletedCopyWithCurrentEmail(entry) {
    const copy = entry.details.deletedSubmission;
    // Cópia anonimizada (aluno excluído) não ganha de volta o e-mail da auditoria,
    // nem se outra conta for criada com ele.
    if (copy.anonymized === true) return copy;
    const copyEmail = String(copy.student?.email || copy.studentEmail || '').trim().toLowerCase();
    const auditEmail = String(entry.studentEmail || '').trim().toLowerCase();
    if (!auditEmail || auditEmail === copyEmail || registeredStudentByEmail(copyEmail) || !registeredStudentByEmail(auditEmail)) return copy;
    return { ...copy, student: { ...(copy.student || {}), email: auditEmail } };
}

// Notas excluídas da turma (lixeira), com quem excluiu e quando.
router.get('/api/admin/submissions/deleted', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const entries = deletedGradeEntries();
        const entryBySubmission = new Map(entries.map(entry => [String(entry.details.deletedSubmission.id), entry]));
        const copies = entries.map(deletedCopyWithCurrentEmail);
        const visible = scopeSubmissionsToContext(filterSubmissionsForAdmin(copies, matchedAdmin), gradeScope(courseId, studentClass));
        const items = visible.map(copy => {
            const entry = entryBySubmission.get(String(copy.id));
            const email = String(copy.student?.email || copy.studentEmail || '').trim().toLowerCase();
            const student = registeredStudentByEmail(email);
            return {
                auditId: entry.id,
                deletedAt: entry.timestamp,
                deletedBy: entry.actor,
                submissionId: copy.id,
                studentEmail: email,
                studentName: (student && student.name) || copy.student?.name || copy.studentName || email,
                examKey: copy.examKey || '',
                examTitle: examTitle(copy.examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes }),
                applicationId: copy.applicationId || null,
                attemptNumber: copy.attemptNumber || 1,
                type: copy.type || '',
                score: normalizeScore(copy.score),
                grade: formatGradeBR(copy.score) || null,
                gradePublished: copy.gradePublished === true,
                timestamp: copy.timestamp || null,
                canRestore: !!student && copy.anonymized !== true,
            };
        }).sort((a, b) => Number(b.deletedAt || 0) - Number(a.deletedAt || 0));
        res.json({ success: true, items });
    });
});

// Restaura uma nota excluída exatamente como estava (inclusive publicada ou não).
router.post('/api/admin/submissions/restore', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const auditId = typeof req.body?.auditId === 'string' ? req.body.auditId.trim() : '';
        if (!auditId) return res.status(400).json({ error: 'Informe a nota excluída que deve voltar.' });
        const entry = (db.memory.auditLogs || []).find(item => item && String(item.id) === auditId
            && item.action === 'grade_delete' && item.details && item.details.deletedSubmission);
        const copy = entry ? deletedCopyWithCurrentEmail(entry) : null;
        if (!entry || filterSubmissionsForAdmin([copy], matchedAdmin).length === 0) {
            return res.status(404).json({ error: 'Nota excluída não encontrada.' });
        }
        const trash = gradeTrashIndex();
        if (!trash.visible.some(item => item.id === entry.id)) {
            const copyId = String(entry.details.deletedSubmission.id);
            if ((db.memory.submissions || []).some(item => String(item && item.id) === copyId)) {
                return res.status(409).json({ error: 'Esta nota já foi restaurada.' });
            }
            // Já voltou da lixeira e saiu das notas depois por outro caminho (curso arquivado,
            // aluno excluído): a cópia da exclusão é mais velha que a nota que saiu.
            if (trash.leftByOtherPath.has(String(entry.id))) {
                return res.status(409).json({ error: 'Esta nota já voltou da lixeira antes e depois saiu das notas por outro caminho (por exemplo, curso arquivado ou aluno excluído). Ela não está mais na lixeira.' });
            }
            // A mesma entrega foi excluída de novo depois: a lixeira mostra só a exclusão mais recente.
            return res.status(409).json({ error: 'Esta nota foi excluída de novo depois. Atualize a lista de notas excluídas e restaure de lá.' });
        }
        if (copy.anonymized === true) return res.status(409).json({ error: 'O aluno foi excluído e a nota ficou sem identificação; ela não pode voltar.' });
        const student = registeredStudentByEmail(copy.student?.email || copy.studentEmail);
        if (!student) return res.status(409).json({ error: 'O aluno não está mais no cadastro; a nota não pode voltar.' });

        const restored = {
            ...JSON.parse(JSON.stringify(copy)),
            restoredAt: new Date().toISOString(),
            restoredBy: matchedAdmin?.email || 'admin',
        };
        if (restored.student) restored.student.name = student.name || restored.student.name;
        // Turma encerrada não recebe a nota de volta.
        if (!assertClassOpen(classOfSubmission(db.memory, restored), { res })) return;
        const submissions = readJSON(DB_SUBMISSIONS_FILE);

        // A nota volta para o grupo de tentativas como ele está hoje: enquanto ela
        // estava na lixeira o professor pode ter lançado outra tentativa (que pegou o
        // mesmo número), escolhido outra nota ou mudado a regra.
        const groups = createResolvedGroupKey(gradeScope('', ''));
        const groupKey = groups.key(restored);
        const group = submissions.filter(item => groups.key(item) === groupKey);
        const notes = [];
        const originalAttempt = Number(restored.attemptNumber) || 1;
        if (group.some(item => (Number(item.attemptNumber) || 1) === originalAttempt)) {
            // Mesmo recorte do número de tentativa do lançamento manual (aluno + prova + curso).
            const restoredCourse = groups.resolved(restored).student?.courseId || null;
            const sameExam = submissions.filter(item => String(item.student?.email || '').toLowerCase() === String(restored.student?.email || '').toLowerCase()
                && item.examKey === restored.examKey
                && (!item.student?.courseId || !restoredCourse || String(item.student.courseId) === String(restoredCourse)));
            restored.attemptNumber = Math.max(...[...group, ...sameExam].map(item => Number(item.attemptNumber) || 1)) + 1;
            restored.restoredFromAttemptNumber = originalAttempt;
            notes.push(`volta como tentativa ${restored.attemptNumber} (o número ${originalAttempt} já estava em uso)`);
        }
        if (group.length > 0) {
            const current = calculateAttemptResult(group.map(groups.resolved));
            if (VALID_POLICIES.has(current.policy) && restored.aggregationPolicy !== current.policy) restored.aggregationPolicy = current.policy;
            if (restored.selectedForResult === true && group.some(item => item.selectedForResult === true && item.resultStatus !== 'archived')) {
                restored.selectedForResult = false;
                notes.push('outra tentativa continua escolhida para a nota');
            }
        }
        submissions.push(restored);
        recordGradeAudit(db.memory, {
            req,
            actor: matchedAdmin,
            submission: restored,
            action: 'grade_restore',
            field: 'Nota',
            oldValue: 'registro excluído',
            newValue: `${describeSubmissionGrade(restored, examTitle(restored.examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes }))} · restaurada da lixeira (${restored.gradePublished === true ? 'publicada' : 'em revisão'})${notes.length ? ` · ${notes.join(' · ')}` : ''}`,
            details: { fromAuditId: entry.id },
        });
        writeJSON(DB_SUBMISSIONS_FILE, submissions);
        res.json({
            success: true,
            submissionId: restored.id,
            attemptNumber: restored.attemptNumber || 1,
            message: `Nota de ${student.name || student.email} restaurada (${restored.gradePublished === true ? 'publicada' : 'em revisão'})${restored.restoredFromAttemptNumber ? `, como tentativa ${restored.attemptNumber}` : ''}.`,
        });
    });
});

// Questões da prova para o lançamento manual (banco do sistema ou .md legado),
// numeradas pelo número original. Lista vazia quando a prova não existe.
function loadManualExamQuestions(examKey) {
    let questions = [];
    const evaluation = db.memory.evaluations[examKey];
    if (evaluation) {
        questions = evaluation.questions;
    } else if (/^[A-Za-z0-9_-]+$/.test(examKey)) {
        const filePath = path.join(runtimePaths.CONTENT_DIR, `${examKey}.md`);
        if (fs.existsSync(filePath)) {
            const parsedObj = parseEvaluationMarkdown(fs.readFileSync(filePath, 'utf8'), examKey);
            questions = parsedObj ? parsedObj.questions : [];
        }
    }
    if (!Array.isArray(questions)) return [];
    return questions.map((question, index) => ({
        ...question,
        originalNumber: Number(question.originalNumber || question.number || index + 1)
    }));
}

// Total de questões que a turma usa nesta prova: a "Quantidade de questões" da
// configuração da prova na turma, sem as questões excluídas. É o total padrão do
// lançamento rápido e também o da prévia da tela (ENG-01), que o lê da rota
// manual-context para nunca divergir do que o servidor grava.
function manualExamTotals(cls, examKey, questions) {
    const examConfig = (cls && cls.examConfigs && cls.examConfigs[examKey]) || {};
    const excludedQuestions = new Set((examConfig.excludedQuestions || []).map(Number));
    const availableQuestions = questions.filter(q => !excludedQuestions.has(Number(q.originalNumber)));
    const configuredCount = parseInt(examConfig.questionCount, 10) || null;
    const defaultTotal = Math.min(configuredCount || availableQuestions.length, availableQuestions.length) || questions.length;
    return {
        availableQuestions,
        defaultTotal,
        questionCount: questions.length,
        configuredCount,
        excludedCount: questions.length - availableQuestions.length,
    };
}

// Totais da prova para a tela de lançamento (prévia "Nota que será gravada",
// placeholder do total e validação dos acertos), calculados como no lançamento.
router.get('/api/admin/submissions/manual-context', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const examKey = String(req.query.examKey || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const courseId = String(req.query.courseId || '').trim();
        if (!examKey || !studentClass) return res.status(400).json({ error: 'Turma e prova são obrigatórias.' });
        if (!adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Turma não autorizada para esta conta.' });
        const classes = readJSON(DB_CLASSES_FILE);
        const cls = findClassByNameAndCourse(classes, studentClass, courseId);
        if (!cls) return res.status(404).json({ error: 'Turma não encontrada neste curso.' });
        // Avaliação manual da turma (B6): sem questões, só a nota (a tela esconde acertos e total).
        if (isManualItemId(examKey)) {
            const manual = manualItemOfClass(cls, examKey);
            if (!manual || manual.arquivadoEm) return res.status(404).json({ error: 'Avaliação manual não encontrada nesta turma.' });
            return res.json({
                examKey, studentClass: cls.name, courseId: cls.courseId || courseId, manual: true, titulo: manual.titulo,
                tipo: manual.tipo, tipoRotulo: MANUAL_TYPE_LABELS[manual.tipo] || MANUAL_TYPE_LABELS.outro,
                questionCount: 0, defaultTotal: null, configuredCount: null, excludedCount: 0,
            });
        }
        const questions = loadManualExamQuestions(examKey);
        if (questions.length === 0) return res.status(404).json({ error: 'Avaliação não encontrada ou sem questões cadastradas.' });
        const { defaultTotal, questionCount, configuredCount, excludedCount } = manualExamTotals(cls, examKey, questions);
        res.json({ examKey, studentClass: cls.name, courseId: cls.courseId || courseId, questionCount, defaultTotal, configuredCount, excludedCount });
    });
});

// Avaliação de um lançamento de nota na turma, conferida igual no lançamento manual
// (submissions/create) e na importação de notas por planilha (routes/adminGradeImport.js,
// C21): a avaliação manual 'man_*' ativa da turma (B6) ou uma prova com questões que faz
// parte do curso da turma (quando o curso tem provas na estrutura). questions: as questões
// já carregadas (loadManualExamQuestions). Devolve { manualItem } (null para prova) ou
// { error } (400). place: onde a turma está, na frase do erro.
function launchExamForClass(cls, examKey, questions, { place = 'na turma do aluno' } = {}) {
    if (isManualItemId(examKey)) {
        const manualItem = manualItemOfClass(cls, examKey);
        if (!manualItem) return { error: `Avaliação manual não encontrada ${place}.` };
        if (manualItem.arquivadoEm) return { error: 'Esta avaliação manual está arquivada. Reative-a no plano de avaliação para lançar nota.' };
        return { manualItem };
    }
    if (!Array.isArray(questions) || questions.length === 0) return { error: 'Avaliação não encontrada ou sem questões cadastradas.' };
    if (cls) {
        const course = getCourseForClass(cls);
        const structure = effectiveStructure(course?.id || cls.courseId, cls.name)?.structure || course?.structure || [];
        const courseHasExams = structure.some(mod => (mod.units || mod.items || []).some(unit => unit.avaliacaoKey));
        if (courseHasExams && !isCourseExamKey(cls, examKey)) {
            return { error: `Esta prova não faz parte do curso da turma${place === 'na turma do aluno' ? ' do aluno' : ''}.` };
        }
    }
    return { manualItem: null };
}

// Entregas que o aluno já tem nesta avaliação, no curso (o grupo das tentativas do
// lançamento manual: registro antigo sem curso entra junto).
function previousLaunchAttempts(submissions, studentEmail, examKey, courseId) {
    const email = String(studentEmail || '').trim().toLowerCase();
    return (Array.isArray(submissions) ? submissions : []).filter(item =>
        item.student?.email?.toLowerCase() === email &&
        item.examKey === examKey &&
        (!item.student?.courseId || !courseId || String(item.student.courseId) === String(courseId))
    );
}

// Registro de uma nota lançada pelo professor (lançamento manual e importação de notas):
// tentativa seguinte do grupo, a regra de cálculo que o grupo já tem (Melhor nota por
// padrão), considerada e ainda não publicada. extra: campos do cartão-resposta e da
// importação.
function newLaunchedSubmission({ previousAttempts = [], student, examKey, score, correctCount = null, totalCount = null, gradedAnswers = [], extra = {}, type, entryMode, launchedBy }) {
    const previousPolicy = [...previousAttempts].reverse().find(item => item.aggregationPolicy)?.aggregationPolicy || 'highest';
    return {
        id: 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9),
        student,
        examKey,
        score,
        correctCount,
        totalCount,
        gradedAnswers,
        ...extra,
        type,
        entryMode,
        launchedBy,
        // Maior número + 1 (contar as tentativas repetia o número depois de uma exclusão).
        attemptNumber: Math.max(previousAttempts.length, ...previousAttempts.map(item => Number(item.attemptNumber) || 0)) + 1,
        resultStatus: 'considered',
        aggregationPolicy: previousPolicy,
        selectedForResult: false,
        gradePublished: false,
        timestamp: new Date().toISOString()
    };
}

// Criar/Lançar registro de submissão manualmente pelo administrador.
// Modo rápido: nota de 0 a 10 (aceita vírgula) e/ou acertos e total; sem nota,
// ela é calculada pelos acertos. Modo cartão-resposta: corrige as letras marcadas
// pelo gabarito da prova. Tudo validado no servidor (ENG-01, CONF-14, AVA-08).
router.post('/api/admin/submissions/create', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const body = req.body || {};
        const { answers, questionNumbers: reqQuestionNumbers } = body;
        const studentEmail = typeof body.studentEmail === 'string' ? body.studentEmail.trim().toLowerCase() : '';
        const examKey = typeof body.examKey === 'string' ? body.examKey.trim() : '';
        if (!studentEmail) return res.status(400).json({ error: 'Selecione o aluno.' });
        if (!examKey) return res.status(400).json({ error: 'Selecione a prova.' });
        const type = isEmptyInput(body.type) ? 'impressa' : body.type;
        if (!MANUAL_TYPES.includes(type)) return res.status(400).json({ error: 'Tipo de lançamento inválido. Use impressa, manual ou online.' });
        if (body.score !== undefined && body.grade === undefined) {
            return res.status(400).json({ error: 'A nota agora é informada de 0 a 10 no campo "grade". Atualize a página e lance de novo.' });
        }

        const students = readJSON(DB_STUDENTS_FILE);
        const registeredStudent = students.find(s => s.email && s.email.toLowerCase() === studentEmail);
        if (!registeredStudent) {
            return res.status(404).json({ error: 'Estudante não encontrado no cadastro.' });
        }
        if (!adminCanAccessStudent(matchedAdmin, registeredStudent)) {
            return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
        }

        // Turma/curso: os do workspace quando enviados (aluno em mais de uma turma),
        // senão a primeira matrícula do aluno.
        const requestedClass = typeof body.studentClass === 'string' ? body.studentClass.trim() : '';
        const requestedCourse = typeof body.courseId === 'string' ? body.courseId.trim() : '';
        const memberships = (Array.isArray(registeredStudent.classes) && registeredStudent.classes.length
            ? registeredStudent.classes
            : (registeredStudent.studentClass ? [registeredStudent.studentClass] : []))
            .map(item => typeof item === 'string'
                ? { name: item, courseId: String(registeredStudent.courseId || '') }
                : { name: String(item?.name || item?.className || ''), courseId: String(item?.courseId || registeredStudent.courseId || '') })
            .filter(item => item.name);
        let membership;
        if (requestedClass || requestedCourse) {
            membership = memberships.find(item => (!requestedClass || item.name === requestedClass)
                && (!requestedCourse || !item.courseId || item.courseId === requestedCourse));
            if (!membership) return res.status(400).json({ error: 'O aluno não está matriculado nesta turma.' });
        } else {
            membership = memberships[0] || { name: '', courseId: '' };
        }
        const studentClass = membership.name || '';
        const studentCourseId = membership.courseId || requestedCourse || registeredStudent.courseId || null;

        // Avaliação manual da turma (trabalho, prática, seminário; B6 / P2-S3, D6 do P2):
        // examKey 'man_*' do plano da turma do aluno. Não tem questões: só a nota.
        const isManualItem = isManualItemId(examKey);
        // Busca informações sobre a avaliação para correção ou contagem
        const questions = isManualItem ? [] : loadManualExamQuestions(examKey);
        if (!isManualItem && questions.length === 0) {
            return res.status(400).json({ error: 'Avaliação não encontrada ou sem questões cadastradas.' });
        }
        const questionByNumber = new Map(questions.map(question => [question.originalNumber, question]));

        // Verifica configurações da prova para a turma
        const classes = readJSON(DB_CLASSES_FILE);
        const cls = findClassByNameAndCourse(classes, studentClass, studentCourseId) || classes.find(c => c.name === studentClass);
        // Turma encerrada não recebe lançamento.
        if (!assertClassOpen(cls, { res })) return;
        // A mesma conferência da importação de notas (routes/adminGradeImport.js).
        const launchExam = launchExamForClass(cls, examKey, questions);
        if (launchExam.error) return res.status(400).json({ error: launchExam.error });
        const manualItem = launchExam.manualItem;
        if (manualItem) {
            const hasAnswers = answers && typeof answers === 'object' && !Array.isArray(answers) && Object.values(answers).some(letter => !isEmptyInput(letter));
            if (hasAnswers || body.mode === 'card' || !isEmptyInput(body.correctCount) || !isEmptyInput(body.totalCount)) {
                return res.status(400).json({ error: 'Avaliação manual recebe só a nota.' });
            }
        }
        const { availableQuestions, defaultTotal: totalCount } = manualExamTotals(cls, examKey, questions);

        let finalScore = 0;
        let ignoredQuestionNumbers = [];
        let finalCorrectCount = null;
        let finalTotalCount = null;
        let gradedAnswers = [];
        let entryMode = 'quick';
        // Cartão-resposta: pontos, questões da entrega e o que espera o professor.
        let printedDetails = null;

        if (answers !== undefined && answers !== null && (typeof answers !== 'object' || Array.isArray(answers))) {
            return res.status(400).json({ error: 'Respostas do cartão em formato inválido.' });
        }
        const answeredEntries = answers ? Object.entries(answers).filter(([, letter]) => !isEmptyInput(letter)) : [];
        if (body.mode === 'card' && answeredEntries.length === 0) {
            return res.status(400).json({ error: 'Marque ao menos uma resposta no cartão.' });
        }

        if (manualItem) {
            const gradeInput = parseGradeInput(body.grade);
            if (gradeInput.error) return res.status(400).json({ error: gradeInput.error });
            if (gradeInput.empty) return res.status(400).json({ error: 'Informe a nota (0 a 10).' });
            finalScore = scoreFromGrade(gradeInput.value);
            gradedAnswers = [];
        } else if (answeredEntries.length > 0) {
            // Correção baseada no cartão-resposta (respostas fornecidas)
            entryMode = 'card';
            if (reqQuestionNumbers !== undefined && reqQuestionNumbers !== null && !Array.isArray(reqQuestionNumbers)) {
                return res.status(400).json({ error: 'Lista de questões da versão em formato inválido.' });
            }
            const providedNumbers = Array.isArray(reqQuestionNumbers)
                ? [...new Set(reqQuestionNumbers.map(Number))]
                : [];
            if (providedNumbers.some(number => !Number.isInteger(number) || number < 1)) {
                return res.status(400).json({ error: 'Lista de questões da versão em formato inválido.' });
            }
            // Versão impressa (histórico) com questão que saiu do banco depois da
            // impressão: sem gabarito, ela fica fora da nota (como antes) e o
            // professor é avisado na resposta, em vez de o lançamento falhar.
            const missingFromBank = new Set(providedNumbers.filter(number => !questionByNumber.has(number)));
            ignoredQuestionNumbers = [...missingFromBank].sort((a, b) => a - b);
            const normalizedAnswers = {};
            for (const [rawNumber, letter] of answeredEntries) {
                const number = Number(rawNumber);
                if (missingFromBank.has(number)) continue;
                if (!Number.isInteger(number) || !questionByNumber.has(number)) {
                    return res.status(400).json({ error: `A questão ${rawNumber} não existe nesta prova.` });
                }
                if (typeof letter !== 'string' || !/^[A-Za-z]$/.test(letter.trim())) {
                    return res.status(400).json({ error: `Resposta inválida na questão ${number}. Use uma letra (A, B, C...).` });
                }
                normalizedAnswers[number] = letter.trim().toUpperCase();
            }
            if (Object.keys(normalizedAnswers).length === 0) {
                return res.status(400).json({ error: 'Marque ao menos uma resposta em questão que ainda existe nesta prova.' });
            }

            let selectedQuestions;
            if (providedNumbers.length > 0) {
                // O frontend informou exatamente quais questões compuseram a prova aplicada
                // (versão impressa do histórico) — a nota é calculada sobre esse conjunto,
                // mesmo que a configuração atual da turma tenha mudado desde a impressão.
                const outside = Object.keys(normalizedAnswers).map(Number).find(number => !providedNumbers.includes(number));
                if (outside !== undefined) {
                    return res.status(400).json({ error: `A questão ${outside} não faz parte da versão informada.` });
                }
                selectedQuestions = questions.filter(q => providedNumbers.includes(Number(q.originalNumber)));
            } else {
                const submittedNumbers = Object.keys(normalizedAnswers).map(Number);
                selectedQuestions = availableQuestions.filter(q => submittedNumbers.includes(q.originalNumber));

                // Preenche com o restante das questões disponíveis caso não chegue no total esperado
                availableQuestions.forEach(q => {
                    if (selectedQuestions.length >= totalCount) return;
                    if (!selectedQuestions.some(selected => selected.originalNumber === q.originalNumber)) {
                        selectedQuestions.push(q);
                    }
                });
            }
            // Correção pelo corretor por tipo (examScoring, como a prova online), com a
            // resposta no papel (P3-S4a): a letra marcada vale nas questões de escolha
            // única; a dissertativa, a numérica, a resposta curta e a de várias corretas
            // esperam o professor, e a entrega nasce com a correção pendente (fica fora
            // das médias e da publicação até ele concluir). Com todas valendo 1 ponto, a
            // nota é a de antes (acertos / total). As questões da entrega ficam guardadas
            // (examSnapshot) para a correção recalcular a nota pelas mesmas questões.
            const printedGrade = gradeAttempt({
                onlineConfig: { versionSnapshots: [{ version: 'A', questions: selectedQuestions }] },
                state: { assignedVersion: 'A', assignedQuestionNumbers: selectedQuestions.map(q => Number(q.originalNumber)) },
                evaluation: null,
                answers: normalizedAnswers,
                onPaper: true,
            });
            gradedAnswers = printedGrade.gradedAnswers;
            finalTotalCount = printedGrade.totalCount;
            finalCorrectCount = printedGrade.correctCount;
            finalScore = printedGrade.score;
            printedDetails = {
                pointsEarned: printedGrade.pointsEarned,
                pointsPossible: printedGrade.pointsPossible,
                examSnapshot: printedGrade.examSnapshot,
                pendingCount: printedGrade.pendingCount,
            };
        } else {
            // Lançamento rápido: nota (0 a 10) e/ou acertos e total.
            const gradeInput = parseGradeInput(body.grade);
            if (gradeInput.error) return res.status(400).json({ error: gradeInput.error });
            const correctInput = parseCountInput(body.correctCount);
            if (correctInput.error) return res.status(400).json({ error: 'Acertos deve ser um número inteiro, de 0 até o total de questões.' });
            const totalInput = parseCountInput(body.totalCount);
            if (totalInput.error || totalInput.value === 0) return res.status(400).json({ error: 'O total de questões deve ser um número inteiro maior que zero.' });
            if (!totalInput.empty && totalInput.value > questions.length) {
                return res.status(400).json({ error: `O total não pode passar de ${questions.length} questões, que é o tamanho desta prova.` });
            }
            if (gradeInput.empty && correctInput.empty) {
                return res.status(400).json({ error: 'Informe a nota (0 a 10) ou os acertos.' });
            }
            const effectiveTotal = totalInput.empty ? totalCount : totalInput.value;
            if (!correctInput.empty && correctInput.value > effectiveTotal) {
                return res.status(400).json({ error: `Os acertos (${correctInput.value}) não podem passar do total de questões (${effectiveTotal}).` });
            }
            // Nota e acertos juntos precisam conferir (ex.: 10 com 0 de 4 acertos é erro de digitação).
            const mismatch = gradeCountsMismatch(gradeInput.empty ? null : gradeInput.value, correctInput.empty ? null : correctInput.value, effectiveTotal);
            if (mismatch) return res.status(400).json({ error: mismatch });
            finalScore = gradeInput.empty
                ? scoreFromCounts(correctInput.value, effectiveTotal)
                : scoreFromGrade(gradeInput.value);
            // Sem acertos informados, não inventa acertos a partir da nota.
            finalCorrectCount = correctInput.empty ? null : correctInput.value;
            finalTotalCount = correctInput.empty && totalInput.empty ? null : effectiveTotal;
            gradedAnswers = [];
        }

        const normalizedStudent = {
            name: registeredStudent.name,
            email: studentEmail,
            studentClass: studentClass,
            courseId: studentCourseId
        };

        const submissions = readJSON(DB_SUBMISSIONS_FILE);
        const submissionObj = newLaunchedSubmission({
            previousAttempts: previousLaunchAttempts(submissions, studentEmail, examKey, studentCourseId),
            student: normalizedStudent,
            examKey,
            score: finalScore,
            correctCount: finalCorrectCount,
            totalCount: finalTotalCount,
            gradedAnswers,
            extra: {
                ...(printedDetails ? {
                    pointsEarned: printedDetails.pointsEarned,
                    pointsPossible: printedDetails.pointsPossible,
                    examSnapshot: printedDetails.examSnapshot,
                    answersOnPaper: true,
                    ...(printedDetails.pendingCount > 0 ? { correcao: newCorrection() } : {}),
                } : {}),
                ...(ignoredQuestionNumbers.length ? { ignoredQuestionNumbers } : {}),
            },
            type: manualItem ? 'manual' : type,
            entryMode,
            launchedBy: matchedAdmin?.email || 'admin',
        });

        submissions.push(submissionObj);
        const ignoredNote = ignoredQuestionNumbers.length
            ? `${ignoredQuestionNumbers.length === 1 ? 'a questão' : 'as questões'} ${ignoredQuestionNumbers.join(', ')} da versão impressa não ${ignoredQuestionNumbers.length === 1 ? 'existe' : 'existem'} mais na prova e ${ignoredQuestionNumbers.length === 1 ? 'ficou' : 'ficaram'} fora da nota`
            : '';
        recordGradeAudit(db.memory, {
            req,
            actor: matchedAdmin,
            submission: submissionObj,
            action: 'grade_create',
            field: 'Nota',
            oldValue: '',
            newValue: `${describeSubmissionGrade(submissionObj, manualItem ? manualItem.titulo : examTitle(examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes }))} · lançamento ${entryMode === 'card' ? 'pelo cartão-resposta' : 'manual'} (${submissionObj.type})${printedDetails && printedDetails.pendingCount > 0 ? ' · aguardando correção' : ''}${ignoredNote ? ` · ${ignoredNote}` : ''}`,
        });
        writeJSON(DB_SUBMISSIONS_FILE, submissions);

        const awaitingCorrection = !!(printedDetails && printedDetails.pendingCount > 0);
        res.json({
            success: true,
            message: awaitingCorrection
                ? `Respostas lançadas para ${registeredStudent.name || studentEmail}. ${printedDetails.pendingCount === 1 ? 'Uma questão aguarda' : `${printedDetails.pendingCount} questões aguardam`} a sua correção: a nota sai quando você concluir.${ignoredNote ? ` Atenção: ${ignoredNote}.` : ''}`
                : `Nota ${formatGradeBR(finalScore)} lançada para ${registeredStudent.name || studentEmail}.${ignoredNote ? ` Atenção: ${ignoredNote}.` : ''}`,
            awaitingCorrection,
            submissionId: submissionObj.id,
            score: finalScore,
            grade: gradeFromScore(finalScore),
            correctCount: finalCorrectCount,
            totalCount: finalTotalCount,
            ignoredQuestionNumbers,
        });
    });
});

// Obter alunos cadastrados e online
// Ficha do aluno como a lista do painel mostra (GET /api/admin/students e
// /api/admin/students/by-id/:id): sem senha, com presença, atraso de login e o aviso de
// matrícula repetida (C1 / P4-S3: o login por matrícula fica indisponível para esses
// cadastros; o Diretório avisa). repeated: studentIdentity.duplicateMatriculas, uma vez
// por pedido.
function adminStudentListEntry(s, matchedAdmin, { now = Date.now(), repeated = new Set() } = {}) {
    // Só a presença (lastSeen): a sessão é { tokenHash, createdAt, lastSeen,
    // lastActivityAt, ip } (utils/authSessions.js, sem o token cru), ou só
    // { lastSeen } na semente do TEST_MODE. Também valem os formatos legados
    // { token, lastSeen } e timestamp puro. Lida pelo authSessions (chave própria,
    // e-mail em minúsculas).
    const session = s.email ? studentSessionByEmail(db.memory, s.email) : null;
    const lastSeen = sessionLastSeen(session);
    const isOnline = isStudentSessionOnline(session, now);
    const { password, sessionsInvalidBefore, ...safeStudent } = s;
    const enriched = { ...redactSensitiveStudentData(safeStudent, matchedAdmin), isOnline, lastSeenAt: lastSeen || null };
    // Atraso de login por senhas erradas (H5b): o selo e o "Liberar login" em Alunos.
    const loginProtection = s.email ? loginGuard.protectionFor(loginGuard.accountKey('student', s.email), now) : null;
    if (loginProtection) enriched.loginProtection = loginProtection;
    const matricula = studentIdentity.normalizeMatricula(s.matricula);
    if (matricula && repeated.has(matricula) && !isAnonymizedStudent(s) && !isMergedStudent(s)) enriched.matriculaRepetida = true;
    return enriched;
}

router.get('/api/admin/students', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const students = readJSON(DB_STUDENTS_FILE);
        const now = Date.now();
        const repeated = studentIdentity.duplicateMatriculas(db.memory);
        const enrichedStudents = students.map(s => adminStudentListEntry(s, matchedAdmin, { now, repeated }));
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        res.json(filterStudentsForAdmin(enrichedStudents, matchedAdmin).filter(student => (
            (!courseId && !studentClass) || studentBelongsToClass(student, studentClass, courseId)
        )));
    });
});

// Ficha de um aluno pelo id estável (C1 / P4-S3): a tela abre /alunos/:id e
// /diretorio/:id sem o e-mail no endereço. Mesmo formato de um item de GET
// /api/admin/students; escopo do professor pelas turmas do aluno.
router.get('/api/admin/students/by-id/:id', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const student = studentIdentity.findStudentById(db.memory, String(req.params.id || ''));
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
        if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
        res.json(adminStudentListEntry(student, matchedAdmin, { repeated: studentIdentity.duplicateMatriculas(db.memory) }));
    });
});

// Criação manual de aluno pelo instrutor
router.post('/api/admin/student/create', (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const { studentPassword, studentClass, classes } = req.body;
        // Suporte retroativo ou novo array. Turmas em objeto viram { name, courseId, period }
        // e `studentClass` guarda só o nome (DES-03).
        let studentClasses = normalizeClassEntriesForStorage(Array.isArray(classes) ? classes : (studentClass ? [studentClass] : []));

        const fields = extractStudentFields(req.body);
        // Aluno sem e-mail (C1 / P4-S3, D23): o e-mail fica em branco, a matrícula é
        // obrigatória e o cadastro ganha o endereço interno aluno-<id>@sem-email.invalid.
        const semEmail = req.body.semEmail === true;
        if (semEmail) delete fields.email;

        if (!fields.name || (!semEmail && !fields.email) || studentClasses.length === 0) {
            const field = !fields.name ? 'name' : (!semEmail && !fields.email ? 'email' : 'classes');
            return res.status(400).json({ success: false, error: semEmail ? 'Dados incompletos. Informe nome e ao menos uma turma.' : 'Dados incompletos. Informe nome, e-mail e ao menos uma turma.', field });
        }
        if (semEmail && !fields.matricula) {
            return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
        }
        // Senha inicial (H5a; UXA-13, SEG-06): em branco, o servidor gera uma temporária e a
        // devolve só nesta resposta; digitada, passa pela política. A caixa "Pedir troca no
        // primeiro acesso" (requirePasswordChange) vem marcada; sem o campo (tela antiga),
        // vale marcada.
        if (studentPassword !== undefined && studentPassword !== null && typeof studentPassword !== 'string') {
            return res.status(400).json({ success: false, error: 'Senha inicial inválida.', field: 'studentPassword' });
        }
        const typedPassword = typeof studentPassword === 'string' ? studentPassword.trim() : '';
        if (typedPassword) {
            const policy = validateNewPassword(typedPassword, {
                kind: 'student', email: fields.email || '', name: fields.name, nomeSocial: fields.nomeSocial, matricula: fields.matricula,
            });
            if (!policy.ok) return res.status(400).json(passwordPolicyRefusal(policy, 'studentPassword'));
        }
        const temporaryPassword = typedPassword ? null : generateTemporaryPassword();
        const askPasswordChange = req.body.requirePasswordChange !== false;
        // Hash com o scrypt assíncrono (DES-07) antes da conferência de e-mail repetido e da
        // gravação, que rodam depois da espera, de uma vez.
        const passwordHash = await db.hashPasswordAsync(typedPassword || temporaryPassword);

        const allClasses = db.memory.classes;
        const requestedCourseId = String(req.body.courseId || '').trim();

        // Valida se as turmas existem (no curso informado, quando houver: o nome pode repetir entre cursos)
        for (let c of studentClasses) {
            const className = typeof c === 'string' ? c : (c && (c.name || c.className));
            const classCourse = (c && typeof c === 'object' && c.courseId) || requestedCourseId;
            const matchedClass = allClasses.find(cls => cls.name === className && (!classCourse || String(cls.courseId) === String(classCourse)));
            if (!matchedClass) {
                return res.status(400).json({ success: false, error: `A turma ${className} não está pré-cadastrada no sistema.`, field: 'classes' });
            }
            // Turma encerrada (B10) não recebe matrícula nova.
            if (!assertClassOpen(matchedClass, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
        }

        const students = db.memory.students;

        // Validações de campos (e-mail válido/único, matrícula única, telefones, status)
        const validation = validateStudentFields(fields, students, null);
        if (!validation.ok) {
            return res.status(400).json({ success: false, error: validation.error, field: validation.field });
        }

        const newStudent = {
            name: fields.name,
            nomeSocial: fields.nomeSocial || '',
            email: fields.email || '',
            matricula: fields.matricula || '',
            phone: fields.phone || '',
            guardianPhone: fields.guardianPhone || '',
            // Opcional pelo professor (H8a-2); o portão do primeiro acesso pede a quem não tem.
            birthDate: fields.birthDate || '',
            unidade: fields.unidade || '',
            status: fields.status || DEFAULT_STATUS, // Padrão: Ativo
            guardian: fields.guardian || null,
            // Dados de acessibilidade/saúde: só o administrador grava (SEG-04).
            accessibility: isFullAdmin(matchedAdmin) ? (fields.accessibility || null) : null,
            password: passwordHash,
            classes: enrollmentChange(null, studentClasses).classes,
            studentClass: classEntryName(studentClasses[0]), // Compatibilidade com submissões legadas (sempre o nome)
            period: fields.period || 'Tarde',
            loginTime: null,
            recoveryRequested: false,
            passwordChangedAt: new Date().toISOString(),
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        if (askPasswordChange) requirePasswordChange(newStudent, 'created');
        // Id estável desde o cadastro (C1 / P4-S3): as coleções novas gravam studentId.
        studentIdentity.assignStudentId(db.memory, newStudent);
        if (semEmail) {
            newStudent.email = studentIdentity.placeholderEmail(newStudent.id);
            newStudent.semEmail = true;
        }
        students.push(newStudent);

        recordStudentAudit(db.memory, {
            actor: (matchedAdmin && matchedAdmin.email) || 'admin',
            studentEmail: newStudent.email,
            action: 'create',
            changes: [{ field: 'Cadastro', oldValue: '', newValue: 'Aluno criado' }],
            req
        });

        await db.save();
        // O que vale no primeiro acesso: a caixa desmarcada ou TEST_MODE (demonstração)
        // não pedem a troca; a tela escolhe o texto do aviso por aqui.
        // Aluno novo numa turma com prova agora: a troca fica para o primeiro acesso depois
        // dela (passwordChangeDeferred), como no "Redefinir senha".
        const mustChange = askPasswordChange && passwordChangeRuleActive();
        res.json({
            success: true,
            id: newStudent.id,
            mustChangePassword: mustChange,
            passwordChangeDeferred: mustChange && studentHasExamInProgress(db.memory, newStudent.email, newStudent),
            ...(temporaryPassword ? { temporaryPassword } : {}),
        });
    });
});

// Atualização de cadastro de aluno pelo instrutor
router.post('/api/admin/student/update', (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const { originalEmail, password, studentClass, classes } = req.body;
        // A senha nunca muda por aqui (H5a, SEG-06): antes esta rota gravava a senha
        // digitada sem a política e até um hash vindo do navegador (isHashed). Trocar a
        // senha é pelo "Redefinir senha" (reset-password), com auditoria e troca no
        // próximo acesso. Campo vazio (telas antigas mandavam password: '') é ignorado.
        if (password !== undefined && password !== null && password !== '') {
            return res.status(400).json({ success: false, error: 'Para trocar a senha, use Redefinir senha.', field: 'password' });
        }

        let studentClasses = normalizeClassEntriesForStorage(Array.isArray(classes) ? classes : (studentClass ? [studentClass] : []));
        const fields = extractStudentFields(req.body);
        // Aluno sem e-mail (C1 / P4-S3, D23): semEmail true troca o e-mail pelo endereço
        // interno (a matrícula passa a ser obrigatória); false com um e-mail de verdade é a
        // troca de e-mail de sempre. Sem o campo (tela antiga), o cadastro sem e-mail
        // continua assim enquanto o e-mail enviado for o interno dele.
        const semEmailChoice = req.body.semEmail === true ? true : (req.body.semEmail === false ? false : undefined);
        // O cadastro continua achado pelo e-mail de antes (originalEmail; no aluno sem
        // e-mail, o endereço interno): é por ele que o guarda confere o escopo do professor.
        const students = db.memory.students;
        const originalEmailNorm = String(originalEmail || '').trim().toLowerCase();

        if (semEmailChoice === true) delete fields.email;
        if (!originalEmailNorm || !fields.name || (semEmailChoice !== true && !fields.email) || studentClasses.length === 0) {
            return res.status(400).json({ error: semEmailChoice === true ? 'Dados incompletos. Informe nome e ao menos uma turma.' : 'Dados incompletos. Informe nome, e-mail e ao menos uma turma.' });
        }

        const studentIndex = students.findIndex(s => s.email && s.email.toLowerCase() === originalEmailNorm);

        if (studentIndex === -1) {
            return res.status(404).json({ error: 'Estudante não encontrado.' });
        }
        // Cadastro anonimizado (H7c) não é editado: os dados pessoais não voltam por aqui.
        if (isAnonymizedStudent(students[studentIndex])) {
            return res.status(409).json({ success: false, code: 'student_anonymized', error: ANONYMIZED_EDIT_REFUSAL });
        }
        if (isMergedStudent(students[studentIndex])) {
            return res.status(409).json({ success: false, code: 'student_merged', error: MERGED_EDIT_REFUSAL });
        }
        const current = students[studentIndex];
        const currentPlaceholder = studentIdentity.hasPlaceholderEmail(current);
        if (semEmailChoice === true) {
            if (!(fields.matricula !== undefined ? fields.matricula : current.matricula)) {
                return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
            }
            if (!current.id) studentIdentity.assignStudentId(db.memory, current);
            fields.email = currentPlaceholder ? String(current.email).trim().toLowerCase() : studentIdentity.placeholderEmail(current.id);
        }
        const keepsPlaceholder = studentIdentity.isPlaceholderEmail(fields.email) && fields.email === String(current.email || '').trim().toLowerCase();
        if (keepsPlaceholder && fields.matricula !== undefined && !fields.matricula) {
            return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REQUIRED, field: 'matricula' });
        }
        // 'Anonimizado' não se aplica por edição: só em Cadastros encerrados.
        if (fields.status !== undefined && isAnonymizedStudent({ status: fields.status })) {
            return res.status(400).json({ success: false, error: ANONYMIZED_STATUS_REFUSAL, field: 'status' });
        }
        if (req.body.statusReason !== undefined && req.body.statusReason !== null && typeof req.body.statusReason !== 'string') {
            return res.status(400).json({ success: false, error: 'O motivo da mudança de situação deve ser um texto.', field: 'statusReason' });
        }

        // Validações (e-mail válido/único, matrícula única, telefones, status) ignorando o próprio.
        const validation = validateStudentFields({ ...fields, classes: studentClasses }, students, originalEmailNorm, { allowPlaceholder: keepsPlaceholder || semEmailChoice === true });
        if (!validation.ok) {
            return res.status(400).json({ success: false, error: validation.error, field: validation.field });
        }
        // Virar 'sem e-mail' com a matrícula repetida de dados antigos (que a validação deixa
        // passar quando não muda) deixaria o aluno sem nenhuma forma de entrar: o login por
        // matrícula não vale para matrícula repetida. Recusa e pede outra matrícula.
        if (semEmailChoice === true && !currentPlaceholder) {
            const wanted = studentIdentity.normalizeMatricula(fields.matricula !== undefined ? fields.matricula : current.matricula);
            const sharing = (studentIdentity.matriculaIndex(db.memory).get(wanted) || []).filter(other => other !== current);
            if (sharing.length > 0) {
                return res.status(400).json({ success: false, error: NO_EMAIL_MATRICULA_REPEATED, field: 'matricula' });
            }
        }

        const before = students[studentIndex];
        const newEmailNormalized = fields.email;
        // Datas da matrícula (B10): turma que entra ganha 'desde'; turma encerrada não recebe
        // matrícula nova (sair dela pode: a matrícula vai para o histórico).
        const membership = enrollmentChange(before, studentClasses);
        const closedAdded = membership.added.map(entry => findClassByNameAndCourse(db.memory.classes || [], entry.name, entry.courseId)).find(cls => cls && isClassClosed(cls));
        if (closedAdded && !assertClassOpen(closedAdded, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
        // Dados de acessibilidade/saúde: o professor recebe a observação ocultada e não
        // altera esse bloco; o que está gravado continua como está (SEG-04).
        if (!isFullAdmin(matchedAdmin)) delete fields.accessibility;

        // Auditoria: calcula o que mudou ANTES de aplicar.
        const changes = diffStudentForAudit(before, { ...fields, classes: studentClasses });
        // Mudança de situação guarda quando, quem e por quê (H7c).
        const withStatus = applyStudentStatus(before, fields.status || before.status || DEFAULT_STATUS, matchedAdmin, req.body.statusReason);

        students[studentIndex] = {
            ...withStatus,
            name: fields.name,
            nomeSocial: fields.nomeSocial !== undefined ? fields.nomeSocial : (before.nomeSocial || ''),
            email: newEmailNormalized,
            matricula: fields.matricula !== undefined ? fields.matricula : (before.matricula || ''),
            phone: fields.phone !== undefined ? fields.phone : (before.phone || ''),
            guardianPhone: fields.guardianPhone !== undefined ? fields.guardianPhone : (before.guardianPhone || ''),
            birthDate: fields.birthDate !== undefined ? fields.birthDate : (before.birthDate || ''),
            unidade: fields.unidade !== undefined ? fields.unidade : (before.unidade || ''),
            status: fields.status || before.status || DEFAULT_STATUS,
            guardian: fields.guardian !== undefined ? fields.guardian : (before.guardian || null),
            accessibility: fields.accessibility !== undefined ? fields.accessibility : (before.accessibility || null),
            password: before.password,
            classes: studentClasses,
            studentClass: classEntryName(studentClasses[0]), // Compatibilidade (sempre o nome)
            period: fields.period || before.period,
            updatedAt: Date.now()
        };
        // Datas da matrícula e histórico (B10): turma que entrou ganha 'desde', a que saiu vai
        // para o histórico; desligar guarda as matrículas, reativar começa outras.
        students[studentIndex] = enrollmentStatusChange(before, withEnrollmentChange(students[studentIndex], membership));
        if (studentIdentity.isPlaceholderEmail(newEmailNormalized)) students[studentIndex].semEmail = true;
        else delete students[studentIndex].semEmail;

        if (changes.length) {
            recordStudentAudit(db.memory, {
                actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                studentEmail: newEmailNormalized,
                action: 'update',
                changes,
                req,
                reason: withStatus !== before ? withStatus.statusReason : undefined,
            });
        }

        db.save();

        // Cascata nas submissões de notas antigas
        const submissions = db.memory.submissions;
        let submissionsUpdated = false;
        submissions.forEach(sub => {
            if (sub.student && sub.student.email && sub.student.email.toLowerCase() === originalEmailNorm) {
                sub.student.email = newEmailNormalized;
                sub.student.name = fields.name;
                sub.student.studentClass = classEntryName(studentClasses[0]); // Manter primeira turma na submissão antiga
                if (fields.period) sub.student.period = fields.period;
                submissionsUpdated = true;
            }
        });
        if (submissionsUpdated) {
            db.save();
        }
        // As demais coleções (progresso, caderno, presença, acessos, observações...) são
        // indexadas pelo e-mail; sem esta cascata o aluno "perdia" tudo ao trocar o login.
        if (newEmailNormalized !== originalEmailNorm) {
            renameStudentEmailEverywhere(originalEmailNorm, newEmailNormalized);
            db.save();
        }

        res.json({ success: true });
    });
});

// Propaga a troca de e-mail do aluno para todas as coleções indexadas por e-mail.
function renameStudentEmailEverywhere(oldEmail, newEmail) {
    const same = value => String(value || '').toLowerCase() === oldEmail;
    const memory = db.memory;
    ['progress', 'notes', 'annotations'].forEach(collection => {
        const map = memory[collection];
        if (map && Object.prototype.hasOwnProperty.call(map, oldEmail)) {
            map[newEmail] = map[oldEmail];
            delete map[oldEmail];
        }
    });
    revokeStudentSession(memory, oldEmail);
    // Histórico de digitação (tabela própria): renomeado no mesmo ciclo da gravação.
    db.keystrokes.renameEmail(oldEmail, newEmail);
    ['attendance', 'moduleAccess', 'pedagogicalObservations', 'certificates', 'proctoringLogs', 'forum', 'auditLogs']
        .forEach(collection => (memory[collection] || []).forEach(item => { if (item && same(item.studentEmail)) item.studentEmail = newEmail; }));
    // Notas na lixeira: a cópia guardada na auditoria acompanha o novo e-mail, senão a
    // nota excluída aparece como "aluno fora do cadastro" e não pode ser restaurada.
    (memory.auditLogs || []).forEach(item => {
        const copy = item && item.details && item.details.deletedSubmission;
        if (copy && copy.student && same(copy.student.email)) copy.student.email = newEmail;
    });
    (memory.broadcastMessages || []).forEach(message => {
        if (!message) return;
        if (same(message.targetEmail)) message.targetEmail = newEmail;
        ['acknowledgedBy', 'deletedFor'].forEach(field => {
            if (Array.isArray(message[field])) message[field] = message[field].map(value => same(value) ? newEmail : value);
        });
    });
    (memory.announcements || []).forEach(item => {
        if (!item) return;
        if (item.target === 'aluno' && same(item.targetValue)) item.targetValue = newEmail;
        if (Array.isArray(item.readBy)) item.readBy = item.readBy.map(value => same(value) ? newEmail : value);
    });
    (memory.classes || []).forEach(cls => {
        if (cls && cls.studentReleasedItems && cls.studentReleasedItems[oldEmail]) {
            cls.studentReleasedItems[newEmail] = cls.studentReleasedItems[oldEmail];
            delete cls.studentReleasedItems[oldEmail];
        }
    });
    const examState = memory.studentExamState || {};
    Object.keys(examState).forEach(key => {
        const state = examState[key];
        if (!state || !same(state.studentEmail)) return;
        state.studentEmail = newEmail;
        const renamedKey = key.includes('::') ? key.replace(`::${oldEmail}::`, `::${newEmail}::`) : key.replace(`${oldEmail}_`, `${newEmail}_`);
        if (renamedKey !== key) { examState[renamedKey] = state; delete examState[key]; }
    });
    (memory.examApplications || []).forEach(application => {
        ['studentAdjustments', 'studentVersions'].forEach(field => {
            const map = application && application[field];
            if (map && Object.prototype.hasOwnProperty.call(map, oldEmail)) { map[newEmail] = map[oldEmail]; delete map[oldEmail]; }
        });
    });
    // Coleções novas da fase 3 (entregas, grupos, conversas...): cada uma pelo handler
    // dela, depois dos blocos de cima (utils/studentDataHandlers.js).
    renameStudentData(memory, oldEmail, newEmail);
}

// ---- Ações em lote (tela de Alunos) ----
// A lista de e-mails vem do cliente, então o escopo do professor é reaplicado aqui:
// nunca confiar na seleção recebida. Alunos fora do escopo viram 'skipped', não erro.
function resolveBulkTargets(emails, matchedAdmin) {
    const wanted = [...new Set((Array.isArray(emails) ? emails : [])
        .map(e => String(e || '').trim().toLowerCase())
        .filter(Boolean))];
    const students = db.memory.students;
    const allowed = new Set(filterStudentsForAdmin(students, matchedAdmin)
        .map(s => (s.email || '').toLowerCase()));
    const targets = [];
    const skipped = [];
    wanted.forEach(email => {
        const index = students.findIndex(s => s.email && s.email.toLowerCase() === email);
        if (index === -1) skipped.push({ email, reason: 'Aluno não encontrado.' });
        else if (!allowed.has(email)) skipped.push({ email, reason: 'Fora do seu escopo.' });
        else targets.push(index);
    });
    return { targets, skipped };
}

// Matricula vários alunos de uma vez numa turma (adiciona, não substitui as demais).
router.post('/api/admin/student/bulk-enroll', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { emails, className } = req.body;
        const name = String(className || '').trim();
        const requestedCourseId = String(req.body.courseId || '').trim();
        if (!name) return res.status(400).json({ error: 'Informe a turma.' });

        // O nome da turma pode repetir entre cursos: com o curso informado, a busca é exata.
        const sameName = (db.memory.classes || []).filter(c => c.name === name && (!requestedCourseId || String(c.courseId) === requestedCourseId));
        if (!sameName.length) return res.status(404).json({ error: 'Turma não encontrada.' });
        if (sameName.length > 1) return res.status(400).json({ error: 'Há mais de uma turma com esse nome. Informe o curso.' });
        const cls = sameName[0];
        if (!adminCanAccessClass(matchedAdmin, cls.name, cls.courseId)) {
            return res.status(403).json({ error: 'Turma fora do seu escopo.' });
        }
        // Turma encerrada (B10) não recebe matrícula nova.
        if (!assertClassOpen(cls, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;

        const { targets, skipped } = resolveBulkTargets(emails, matchedAdmin);
        if (!targets.length && !skipped.length) {
            return res.status(400).json({ error: 'Selecione ao menos um aluno.' });
        }

        const students = db.memory.students;
        let updated = 0;
        targets.forEach(index => {
            const before = students[index];
            const current = Array.isArray(before.classes) && before.classes.length
                ? before.classes
                : (before.studentClass ? [before.studentClass] : []);
            if (isAnonymizedStudent(before)) {
                skipped.push({ email: before.email, reason: 'Cadastro anonimizado.' });
                return;
            }
            if (isMergedStudent(before)) {
                skipped.push({ email: before.email, reason: MERGED_SKIP_REASON });
                return;
            }
            if (studentInClass(before, cls.name, cls.courseId)) {
                skipped.push({ email: before.email, reason: 'Já matriculado nesta turma.' });
                return;
            }
            // Mesmo formato da aprovação de matrícula; `studentClass` continua sendo o nome
            // da turma principal (antes copiava o objeto e derrubava o Monitor — DES-03).
            const nextClasses = [...normalizeClassEntriesForStorage(current), { name: cls.name, courseId: cls.courseId, period: cls.period || '' }];
            const changes = diffStudentForAudit(before, { classes: nextClasses });
            const primaryName = classEntryName(before.studentClass) || classEntryName(nextClasses[0]);
            students[index] = withEnrollmentChange({
                ...before,
                studentClass: primaryName, // Compatibilidade (sempre o nome)
                period: before.period || (primaryName === cls.name ? cls.period || '' : ''),
                updatedAt: Date.now(),
            }, enrollmentChange(before, nextClasses));
            if (changes.length) {
                recordStudentAudit(db.memory, {
                    actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                    studentEmail: before.email,
                    action: 'bulk_enroll',
                    changes,
                    req,
                });
            }
            updated++;
        });

        if (updated) db.save();
        res.json({ success: true, updated, skipped });
    });
});

// Altera a situação (Ativo, Inativo, ...) de vários alunos de uma vez. É também o
// "Desligar aluno" e o "Reativar" de Cadastros encerrados (H7c): grava quando, quem e o
// motivo (opcional, até 500 caracteres) no cadastro e na auditoria. Cadastro anonimizado
// fica de fora ('Cadastro anonimizado'), e 'Anonimizado' não é situação que se aplique aqui.
router.post('/api/admin/student/bulk-status', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { emails, status } = req.body;
        const nextStatus = typeof status === 'string' ? status.trim() : '';
        if (isAnonymizedStudent({ status: nextStatus })) {
            return res.status(400).json({ success: false, error: ANONYMIZED_STATUS_REFUSAL, field: 'status' });
        }
        if (!STUDENT_STATUSES.includes(nextStatus)) {
            return res.status(400).json({ success: false, error: `Situação inválida. Use uma de: ${STUDENT_STATUSES.join(', ')}.`, field: 'status' });
        }
        const rawReason = req.body.reason;
        if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') {
            return res.status(400).json({ success: false, error: 'O motivo deve ser um texto.', field: 'reason' });
        }
        if (typeof rawReason === 'string' && rawReason.trim().length > STATUS_REASON_MAX) {
            return res.status(400).json({ success: false, error: `O motivo pode ter no máximo ${STATUS_REASON_MAX} caracteres.`, field: 'reason' });
        }
        const reason = cleanStatusReason(rawReason);

        const { targets, skipped } = resolveBulkTargets(emails, matchedAdmin);
        if (!targets.length && !skipped.length) {
            return res.status(400).json({ error: 'Selecione ao menos um aluno.' });
        }

        const students = db.memory.students;
        let updated = 0;
        const now = Date.now();
        targets.forEach(index => {
            const before = students[index];
            if (isAnonymizedStudent(before)) {
                skipped.push({ email: before.email, reason: 'Cadastro anonimizado.' });
                return;
            }
            if (isMergedStudent(before)) {
                skipped.push({ email: before.email, reason: MERGED_SKIP_REASON });
                return;
            }
            if ((before.status || DEFAULT_STATUS) === nextStatus) {
                skipped.push({ email: before.email, reason: 'Já está nesta situação.' });
                return;
            }
            const changes = diffStudentForAudit(before, { status: nextStatus });
            // Desligar guarda as matrículas no histórico; reativar começa outras (B10).
            students[index] = enrollmentStatusChange(before, applyStudentStatus(before, nextStatus, matchedAdmin, reason, { now }));
            if (changes.length) {
                recordStudentAudit(db.memory, {
                    actor: (matchedAdmin && matchedAdmin.email) || 'admin',
                    studentEmail: before.email,
                    action: 'bulk_status',
                    changes,
                    req,
                    reason,
                });
            }
            updated++;
        });

        if (updated) db.save();
        res.json({ success: true, updated, skipped });
    });
});

// Histórico de auditoria de um aluno (aba Auditoria da ficha) — somente admin
// (audit.view, decisão P5: o professor recebe 403 e a aba some para ele). As entradas
// saem lidas por normalizeAuditEntry, como na tela Auditoria, com o rótulo da ação
// (label): as antigas que guardavam o aluno só em details também aparecem, a hora em
// texto ordena certo, e a que não é campo do cadastro, como o "Redefinir senha" (H5a),
// aparece na ficha pelo rótulo. Como lá, os valores passam de novo pela limpeza de
// segredos (entrada antiga vinda de backup). O endereço interno do aluno sem e-mail
// (aluno-<id>@sem-email.invalid) sai como 'sem e-mail' em tudo, como em /api/admin/audit
// (C1 / P4-S3): o próprio aluno aparece como autor do envio de tarefa, por exemplo. O
// filtro continua pelo e-mail guardado, que a tela manda na consulta.
router.get('/api/admin/student/audit', (req, res) => {
    validateAdminPermission(req, res, 'audit.view', () => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const logs = (Array.isArray(db.memory.auditLogs) ? db.memory.auditLogs : [])
            .map(normalizeAuditEntry)
            .filter(entry => entry && entry.studentEmail === email)
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
            .map(auditEntryWithoutSecrets)
            .map(entry => studentIdentity.maskPlaceholderEmailsDeep(entry));
        res.json(logs);
    });
});

// Logs de login de um aluno (segurança) — somente admin.
router.get('/api/admin/student/login-logs', (req, res) => {
    validateAdmin(req, res, () => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const logs = (db.memory.loginLogs || [])
            .filter(l => l.email === email)
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
            .slice(0, 100)
            // Mesma máscara do endereço interno (C1): a tela não mostra o e-mail do registro,
            // mas a resposta também não o leva.
            .map(entry => studentIdentity.maskPlaceholderEmailsDeep(entry));
        res.json(logs);
    });
});

// ---- Observações pedagógicas controladas (Fase 3) ----
// SEG-04: "Restrita (coordenação)" e a categoria "Acessibilidade pedagógica" (dado de
// saúde) só aparecem para o administrador e para quem escreveu. Editar e excluir:
// administrador ou o próprio autor. O escopo de turma do professor vem do RBAC.
const RESTRICTED_OBSERVATION_VISIBILITY = 'Restrita (coordenação)';
const SENSITIVE_OBSERVATION_CATEGORIES = new Set(['Acessibilidade pedagógica']);

function isRestrictedObservation(obs) {
    return !!obs && (obs.visibility === RESTRICTED_OBSERVATION_VISIBILITY || SENSITIVE_OBSERVATION_CATEGORIES.has(obs.category));
}

function isObservationAuthor(account, obs) {
    const email = String((account && account.email) || '').trim().toLowerCase();
    return !!email && String((obs && obs.author) || '').trim().toLowerCase() === email;
}

function canSeeObservation(account, obs) {
    return isFullAdmin(account) || !isRestrictedObservation(obs) || isObservationAuthor(account, obs);
}

function canChangeObservation(account, obs) {
    return isFullAdmin(account) || isObservationAuthor(account, obs);
}

router.get('/api/admin/student/observations', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const list = (db.memory.pedagogicalObservations || [])
            .filter(o => o.studentEmail === email && canSeeObservation(matchedAdmin, o))
            .map(o => ({ ...o, restricted: isRestrictedObservation(o), canEdit: canChangeObservation(matchedAdmin, o) }))
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        res.json(list);
    });
});

router.post('/api/admin/student/observations/create', ADMIN_SCHEMAS.observationCreate, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = (req.body.email || '').trim().toLowerCase();
        const category = (req.body.category || '').trim();
        const text = (req.body.text || '').trim();
        const visibility = (req.body.visibility || '').trim();
        if (!email || !text) return res.status(400).json({ error: 'Aluno e texto da observação são obrigatórios.' });
        if (category && !OBSERVATION_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Categoria inválida.' });
        if (visibility && !OBSERVATION_VISIBILITY.includes(visibility)) return res.status(400).json({ error: 'Visibilidade inválida.' });
        if (!Array.isArray(db.memory.pedagogicalObservations)) db.memory.pedagogicalObservations = [];
        const finalCategory = category || 'Observação geral';
        const obs = {
            id: 'obs_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            studentEmail: email,
            author: (matchedAdmin && matchedAdmin.email) || 'admin',
            category: finalCategory,
            // Dado de saúde nasce restrito à coordenação.
            visibility: SENSITIVE_OBSERVATION_CATEGORIES.has(finalCategory) ? RESTRICTED_OBSERVATION_VISIBILITY : (visibility || 'Equipe pedagógica'),
            text,
            timestamp: Date.now(),
            updatedAt: Date.now(),
        };
        db.memory.pedagogicalObservations.push(obs);
        recordStudentAudit(db.memory, { actor: obs.author, studentEmail: email, action: 'observation_create', changes: [{ field: 'Observação pedagógica', oldValue: '', newValue: obs.category }], req });
        db.save();
        res.json({ success: true, observation: obs });
    });
});

router.post('/api/admin/student/observations/update', ADMIN_SCHEMAS.observationUpdate, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id } = req.body;
        const list = db.memory.pedagogicalObservations || [];
        const obs = list.find(o => o.id === id);
        if (!obs || !canSeeObservation(matchedAdmin, obs)) return res.status(404).json({ error: 'Observação não encontrada.' });
        if (!canChangeObservation(matchedAdmin, obs)) return res.status(403).json({ error: 'Só o autor ou o administrador pode editar esta observação.' });
        if (req.body.category !== undefined) {
            const category = String(req.body.category).trim();
            if (category && !OBSERVATION_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Categoria inválida.' });
            obs.category = category || obs.category;
        }
        if (req.body.visibility !== undefined) {
            const visibility = String(req.body.visibility).trim();
            if (visibility && !OBSERVATION_VISIBILITY.includes(visibility)) return res.status(400).json({ error: 'Visibilidade inválida.' });
            obs.visibility = visibility || obs.visibility;
        }
        if (SENSITIVE_OBSERVATION_CATEGORIES.has(obs.category)) obs.visibility = RESTRICTED_OBSERVATION_VISIBILITY;
        if (req.body.text !== undefined) obs.text = String(req.body.text).trim();
        obs.updatedAt = Date.now();
        recordStudentAudit(db.memory, { actor: (matchedAdmin && matchedAdmin.email) || 'admin', studentEmail: obs.studentEmail, action: 'observation_update', changes: [{ field: 'Observação pedagógica', oldValue: '', newValue: 'editada' }], req });
        db.save();
        res.json({ success: true, observation: obs });
    });
});

router.post('/api/admin/student/observations/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id } = req.body;
        const list = db.memory.pedagogicalObservations || [];
        const obs = list.find(o => o.id === id);
        if (!obs || !canSeeObservation(matchedAdmin, obs)) return res.status(404).json({ error: 'Observação não encontrada.' });
        if (!canChangeObservation(matchedAdmin, obs)) return res.status(403).json({ error: 'Só o autor ou o administrador pode excluir esta observação.' });
        db.memory.pedagogicalObservations = list.filter(o => o.id !== id);
        recordStudentAudit(db.memory, { actor: (matchedAdmin && matchedAdmin.email) || 'admin', studentEmail: obs.studentEmail, action: 'observation_delete', changes: [{ field: 'Observação pedagógica', oldValue: obs.category, newValue: 'excluída' }], req });
        db.save();
        res.json({ success: true });
    });
});

// Presença de um mês específico (para o calendário navegável). Somente admin.
router.get('/api/admin/student/attendance', (req, res) => {
    validateAdmin(req, res, () => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : null; // YYYY-MM
        let list = (db.memory.attendance || []).filter(a => a.studentEmail === email);
        if (month) list = list.filter(a => (a.date || '').slice(0, 7) === month);
        // Dia com a presença automática do login em dia não letivo, que não conta na
        // frequência (naoLetivoId): 'nao_letivo', a não ser que outro registro do dia valha.
        // O registro arquivado na mesclagem de cadastros (C22) não marca o dia: o do
        // cadastro que ficou é o que vale.
        const days = {};
        list.forEach(a => {
            if (!a.date || attendanceUtil.isArchivedAttendanceRecord(a)) return;
            if (attendanceUtil.isIgnoredNonSchoolRecord(a)) {
                if (!days[a.date]) days[a.date] = 'nao_letivo';
                return;
            }
            days[a.date] = a.origin || 'login';
        });
        res.json({ month, days });
    });
});

// Histórico acadêmico consolidado (Fase 4) — provas/notas + progresso. Somente admin.
// Conta que não lê nota (Professor auxiliar, canReadStudentGrades): a lista de provas vem
// vazia, com gradesHidden: true; o resto da ficha (presença, progresso) fica igual.
router.get('/api/admin/student/academic', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const withGrades = canReadStudentGrades(matchedAdmin);
        const submissions = !withGrades ? [] : (db.memory.submissions || [])
            .filter(s => s.student && s.student.email && s.student.email.toLowerCase() === email)
            // Nota inválida de registro antigo (vazia ou fora de 0 a 10) vai como null + aviso.
            // Fase 3 (P3-S4a): a nota de cada tentativa é a que ela leva para a conta
            // (effectiveScore): a anulada com 'zero' vem com 0, a anulada com
            // 'desconsiderar' e a que aguarda a correção vêm sem nota (a gravada seria só a
            // parcial das objetivas), com integrity e awaitingCorrection para a tela dizer.
            .map(s => {
                const integrity = integrityDecision(s);
                const awaitingCorrection = integrity === null && isAwaitingCorrection(s);
                return {
                    id: s.id,
                    examKey: s.examKey,
                    score: effectiveScore(s),
                    scoreInvalid: integrity === null && !awaitingCorrection && normalizeScore(s.score) === null,
                    integrity,
                    awaitingCorrection,
                    correctCount: s.correctCount,
                    totalCount: s.totalCount,
                    assignedVersion: s.assignedVersion,
                    gradePublished: s.gradePublished === true,
                    timestamp: s.timestamp,
                    // Avaliação manual da turma (man_*, B6): o título, para a ficha não mostrar o id.
                    ...(isManualItemId(s.examKey) ? { manual: true, examTitle: manualAssessmentTitleForSubmission(db.memory.classes || [], s) || 'Avaliação da turma' } : {}),
                    // Período letivo da turma da entrega, quando a data dela cai dentro dele (B8 /
                    // P2-S8): o filtro da ficha passa a ser por período; sem período, null e a
                    // tela usa o semestre do calendário, como antes.
                    periodoLetivo: submissionTerm(db.memory, s, schoolDateOf(s.timestamp)),
                    // Critério do curso da entrega (C1 do P2, B9): a cor da nota na ficha de
                    // Alunos segue a média mínima do curso dela (sem critérios, 6,0).
                    criterio: gradeCriterionFor(db.memory, { courseId: String(s.student.courseId || s.courseId || ''), studentClass: String(s.student.studentClass || s.studentClass || '') }),
                };
            })
            .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
        const progressMap = (db.memory.progress && db.memory.progress[email]) || {};
        // '<chave>#itens' é a lista de seções e atividades de uma página web em estudo (fase 4,
        // AG9c, paginaWebProgresso.js): não é unidade e não conta como concluída. As chaves
        // de unidade nunca têm '#' (o mesmo filtro de studentAnalytics.js).
        const completedUnits = Object.keys(progressMap).filter(k => !k.includes('#') && progressMap[k]);
        // Sem o registro arquivado na mesclagem de cadastros (C22), que não conta.
        const attendance = (db.memory.attendance || []).filter(a => a.studentEmail === email && !attendanceUtil.isArchivedAttendanceRecord(a)).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        // Certificados (B16): sem students.certificates (professor, Coordenação, Professor
        // auxiliar), o registro vem sem a justificativa, o motivo do cancelamento e o hash
        // do modelo (certificateRecordWithoutInternalText); a lista em si continua visível.
        const canManageCertificates = hasAdminCapability(matchedAdmin, 'students.certificates');
        const certificates = (db.memory.certificates || []).filter(c => c.studentEmail === email).sort((a, b) => (b.issuedAt || 0) - (a.issuedAt || 0))
            .map(c => (canManageCertificates ? c : certificateRecordWithoutInternalText(c)));
        const moduleAccess = (db.memory.moduleAccess || []).filter(m => m.studentEmail === email).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 50);
        res.json({
            ...(withGrades ? {} : { gradesHidden: true }),
            submissions,
            progress: { completedCount: completedUnits.length, completedUnits },
            attendance: { count: attendance.length, recent: attendance.slice(0, 30) },
            certificates,
            moduleAccess
        });
    });
});

// Boletim consolidado do aluno (provas por módulo + frequência por disciplina), pronto
// para o frontend imprimir/salvar em PDF. Só notas publicadas entram na média. A conta
// mora em utils/studentReport.js (buildStudentReport, B6 / P2-S3), lida também pelo
// boletim em lote, pelo aviso ao responsável e pelo autoatendimento do aluno; aqui ficam
// o escopo da conta e quem lê nota (canReadStudentGrades: o Professor auxiliar recebe o
// boletim sem as provas, gradesHidden: true).
router.get('/api/admin/student/report', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = String(req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const student = (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
        if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
        const built = buildStudentReport(db.memory, {
            student,
            courseId: String(req.query.courseId || '').trim(),
            studentClass: String(req.query.studentClass || '').trim(),
            withGrades: canReadStudentGrades(matchedAdmin),
            issuedBy: (matchedAdmin && (matchedAdmin.name || matchedAdmin.email)) || 'Instrutor',
        });
        if (!built.ok) return res.status(built.status).json({ error: built.error });
        res.json(built.report);
    });
});

// Painel do aluno — Etapa 1: indicadores consolidados. Somente admin (escopo aplicado pelo guard).
router.get('/api/admin/student/dashboard', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = (req.query.email || '').trim().toLowerCase();
        if (!email) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        // Curso/turma ativos da ficha: a média é a dessa matrícula, consolidada como em
        // Resultados e no boletim (inclui notas ainda não publicadas: visão do professor).
        res.json(computeStudentDashboard(db.memory, email, {
            courseId: String(req.query.courseId || '').trim(),
            studentClass: String(req.query.studentClass || '').trim(),
            // Módulos da estrutura da turma (com as variantes dela), como no boletim.
            structureFor: (courseId, className) => (courseId ? effectiveStructure(courseId, className)?.structure : null),
            // Sem nota para quem não lê nota (Professor auxiliar): gradesHidden: true.
            withGrades: canReadStudentGrades(matchedAdmin),
            // Fim do período letivo da turma, para a situação da conta única (B6).
            hoje: settingsUtil.today(),
        }));
    });
});

// Data real no formato AAAA-MM-DD (recusa 2026-02-31, 31/02/2026 etc.).
function isValidIsoDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Marcar presença manualmente (Fase 4). Valida e-mail, data e matrícula (CONF-14).
// Toda marcação fica na auditoria (attendance_marked, H7b) com os registros que o dia
// já tinha e o novo; a marcação não apaga nada (a chamada do dia, se houver, continua
// valendo na frequência por cima da manual, e a entrada diz isso). Cadastro encerrado
// só recebe marcação numa data em que a chamada ainda o mostra (com registro, ou antes
// do desligamento), a mesma regra da chamada (H7b).
router.post('/api/admin/student/attendance/mark', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const body = req.body || {};
        if (typeof body.email !== 'string' || !body.email.trim()) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
        const email = body.email.trim().toLowerCase();
        let date = settingsUtil.today();
        if (!isEmptyInput(body.date)) {
            if (!isValidIsoDate(body.date)) return res.status(400).json({ error: 'Data inválida. Informe uma data real no formato AAAA-MM-DD.' });
            date = body.date;
        }
        if (body.studentClass !== undefined && body.studentClass !== null && typeof body.studentClass !== 'string') {
            return res.status(400).json({ error: 'Turma inválida.' });
        }
        if (body.courseId !== undefined && body.courseId !== null && typeof body.courseId !== 'string') {
            return res.status(400).json({ error: 'Curso inválido.' });
        }
        if (!Array.isArray(db.memory.attendance)) db.memory.attendance = [];
        const student = (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
        if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
        const requestedClass = String(body.studentClass || '').trim();
        const requestedCourse = String(body.courseId || '').trim();
        const studentClass = requestedClass || studentClassNames(student)[0] || '';
        if (!studentClass) return res.status(400).json({ error: 'O aluno não está matriculado em nenhuma turma.' });
        if (!studentBelongsToClass(student, studentClass, requestedCourse)) return res.status(400).json({ error: 'O aluno não está matriculado nesta turma.' });
        const membershipCourse = (Array.isArray(student.classes) ? student.classes : [])
            .find(entry => entry && typeof entry === 'object' && (entry.name || entry.className) === studentClass && (!requestedCourse || !entry.courseId || entry.courseId === requestedCourse));
        const courseId = requestedCourse || String(membershipCourse?.courseId || student.courseId || '');
        // Marca presente em todas as aulas da grade do dia (fallback: 1 aula).
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
            || (db.memory.classes || []).find(c => c.name === studentClass);
        // Turma encerrada não recebe presença.
        if (!assertClassOpen(cls, { res })) return;
        // A grade da semana mesmo em dia não letivo: quem marca a presença num feriado
        // (reposição) marca de propósito, e a marcação conta na frequência (D13 do P2).
        const gradeAulas = weeklyLessons(cls, date);
        const aulas = (gradeAulas.length ? gradeAulas : [{ ordem: 1, inicio: '', disciplinaId: '' }])
            .map(a => ({ ordem: a.ordem, disciplinaId: a.disciplinaId || '', inicio: a.inicio || '', status: 'presente', hora: '' }));
        const now = Date.now();
        // Registros do aluno naquele dia que a chamada da turma mostra.
        const previous = _rosterDayRecords(email, date, studentClass, courseId);
        if (!_rosterListsStudent(student, { date, hasRecord: previous.length > 0, timezone: settingsUtil.getSettings().timezone })) {
            return res.status(409).json({
                code: 'student_closed',
                error: `O cadastro deste aluno está encerrado (${String(student.status || '').trim()}). A presença só pode ser marcada numa data em que ele ainda estava na turma.`,
            });
        }
        const record = {
            id: 'att_' + now + '_' + Math.random().toString(36).slice(2, 8),
            studentEmail: email,
            studentClass,
            courseId,
            date,
            origin: 'manual',
            aulas,
            justificativa: null,
            markedBy: (matchedAdmin && matchedAdmin.email) || 'admin',
            timestamp: now,
        };
        db.memory.attendance.push(record);
        attendanceUtil.recordAttendanceAudit(db.memory, {
            req, actor: matchedAdmin, action: 'attendance_marked',
            studentEmail: email, courseId, studentClass, date,
            before: previous, after: record, timestamp: now,
        });
        db.save();
        res.json({ success: true, date });
    });
});


// ===================== CHAMADA POR TURMA (presença em massa) =====================
// Status válidos. Ausência (ausente/justificado) NÃO conta como presença nas métricas.
const ATT_STATUS = ['presente', 'ausente', 'atrasado', 'justificado'];

// O registro é do aluno naquela turma e data, do jeito que a chamada mostra? Registro sem
// curso ou sem turma, de versões antigas (ou de turma sem curso), também conta. É o mesmo
// filtro para mostrar (roster), para substituir (bulk) e para a marcação individual:
// assim o registro antigo que a chamada mostra sai quando ela é regravada, em vez de
// ficar ao lado do novo e contar duas vezes na frequência. O registro arquivado na
// mesclagem de cadastros (C22, attendanceUtil.isArchivedAttendanceRecord) fica de fora:
// a chamada não o mostra e, ao regravar o dia, ele continua guardado (nunca apagar).
function _isRosterDayRecord(a, email, date, className, courseId) {
    return !!a && a.studentEmail === email && a.date === date && !attendanceUtil.isArchivedAttendanceRecord(a)
        && (!courseId || !a.courseId || String(a.courseId) === courseId)
        && (!a.studentClass || a.studentClass === className);
}

function _rosterDayRecords(email, date, className, courseId) {
    return (db.memory.attendance || []).filter(a => _isRosterDayRecord(a, email, date, className, courseId));
}

// O aluno entra na chamada desta data? Ativo (ou Bloqueado) sempre. Cadastro encerrado
// (Inativo, Concluído, Transferido, Evadido, Anonimizado) sai das datas novas (H7b): só
// com registro na data ou em data anterior à mudança de situação
// (attendanceUtil.closedStudentListedOn). A data da mudança é o statusChangedAt gravado
// pelo Desligar aluno (H7c) ou, para quem foi desligado antes da atualização, a última
// alteração de "Status" do cadastro na auditoria (studentStatusSince): a chamada
// atrasada de quando ele ainda estava na turma continua possível.
// sinceOf: _closedSinceResolver() do pedido (o índice da auditoria é montado uma vez só,
// e só se algum encerrado sem statusChangedAt precisar dele).
function _closedSinceResolver() {
    let index = null;
    return student => studentStatusSince(student, student && student.statusChangedAt ? null : (index || (index = lastStatusChangeIndex(db.memory.auditLogs))));
}

function _rosterListsStudent(student, { date, hasRecord, timezone, sinceOf }) {
    if (!isClosedStudentStatus(student && student.status)) return true;
    if (hasRecord) return true;
    const since = (sinceOf || _closedSinceResolver())(student);
    return attendanceUtil.closedStudentListedOn({ hasRecord, date, statusChangedAt: since, timezone });
}

// Presença automática (acesso do aluno) para o professor conferir: a do próprio registro
// do login, a guardada (loginAccess) na chamada que o substituiu ou a de um registro do
// login que continua ao lado de uma marcação individual.
function _rosterLoginAccess(rec, recs = []) {
    if (!rec) return null;
    const via = source => (source === 'heartbeat' ? 'sessão aberta' : 'login');
    if (rec.loginAccess && typeof rec.loginAccess === 'object') {
        return { hora: rec.loginAccess.horaAcesso || '', ip: rec.loginAccess.ip || '', via: via(rec.loginAccess.source) };
    }
    const login = rec.origin === 'login' ? rec : recs.find(a => a && a.origin === 'login');
    return login ? { hora: login.horaAcesso || '', ip: login.ip || '', via: via(login.source) } : null;
}

function _studentInClass(student, className, courseId) {
    const cn = String(className || '').trim();
    if (!cn) return false;
    const list = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    return list.some(c => {
        const name = typeof c === 'string' ? c : (c && (c.name || c.className));
        const assignedCourse = typeof c === 'object' && c ? c.courseId : (student.courseId || student.currentCourseId);
        return name === cn && (!courseId || !assignedCourse || String(assignedCourse) === String(courseId));
    });
}

// Grade da semana da turma na data (dayStatus(...).aulasGrade) enriquecida com nome e
// cor da disciplina.
function _gradeAulasForRoster(gradeAulas, course) {
    const discById = {};
    ((course && course.disciplinas) || []).forEach(d => { discById[d.id] = d; });
    return (gradeAulas || []).map(a => ({
        ordem: a.ordem,
        inicio: a.inicio || '',
        disciplinaId: a.disciplinaId || '',
        disciplinaNome: (discById[a.disciplinaId] && discById[a.disciplinaId].nome) || '',
        cor: (discById[a.disciplinaId] && discById[a.disciplinaId].cor) || '',
    }));
}

// Chamada por grupo (P5-S5, D18): groupId vazio é a turma inteira, como sempre. Com o id
// de um grupo ativo da turma, a chamada mostra, grava e exporta só os membros dele (os que
// ainda estão na turma, com o cadastro encerrado também, que a chamada mostra nas datas em
// que ele tem registro). Devolve { members: Set | null, group } ou { status, error, code }.
// Tipo e tamanho do groupId (inputSchema): um objeto ou uma lista (?groupId=a&groupId=b)
// recebe 400 com o campo, em vez de virar texto e cair num 404 enganoso.
const ATTENDANCE_GROUP_QUERY = query({ groupId: adminIdField('grupo') });
const ATTENDANCE_GROUP_BODY = body({ groupId: adminIdField('grupo') });

function _attendanceGroupFilter(groupId, courseId, className) {
    const id = String(groupId || '').trim();
    if (!id) return { members: null, group: null };
    const cls = { courseId: String(courseId || ''), studentClass: String(className || '') };
    const group = cls.courseId ? groupRules.activeGroupInClass(db.memory, cls, id) : null;
    if (!group) return { status: 404, error: 'Grupo não encontrado nesta turma (ele pode ter sido arquivado).', code: 'group_not_found' };
    return { group, members: new Set(groupRules.groupMemberEmails(db.memory, group, { cls, includeClosed: true })) };
}

// Roster da chamada: grade do dia + aulas já marcadas por aluno.
// Dia não letivo e fora do período letivo da turma (FUN-15): naoLetivo ({ id, nome,
// tipo, tipoRotulo, inicio, fim, escopo }) ou foraDoPeriodo vêm preenchidos, a grade da
// semana vem em aulasGrade e aulas vem [] (a tela mostra a faixa sem a grade), até o
// pedido com ?mesmoAssim=1 ("Fazer chamada mesmo assim": reposição), que traz a grade em
// aulas como num dia letivo; a chamada salva assim conta na frequência. Já há chamada ou
// marcação individual naquela data (de algum aluno da lista): o roster entra sozinho no
// "mesmo assim" (chamadaNoDia: true), para quem volta ao dia ver a chamada salva e não a
// tela de dia sem aula. Só a presença automática do login não conta (não é lançamento).
router.get('/api/admin/attendance/roster', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const checkedQuery = ATTENDANCE_GROUP_QUERY.check(req, res);
        if (!checkedQuery) return;
        const className = String(req.query.studentClass || '').trim();
        const courseId = String(req.query.courseId || '').trim();
        const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : settingsUtil.today();
        if (!className) return res.status(400).json({ error: 'Turma é obrigatória.' });
        const cls = findClassByNameAndCourse(db.memory.classes || [], className, courseId)
            || (db.memory.classes || []).find(c => c.name === className);
        const groupCourseId = courseId || (cls && cls.courseId) || '';
        const groupFilter = _attendanceGroupFilter(checkedQuery.groupId, groupCourseId, className);
        if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
        const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
        const cfg = attendanceUtil.effectiveAttendanceConfig(cls);
        const mesmoAssim = ['1', 'true', 'sim'].includes(String(req.query.mesmoAssim || '').trim().toLowerCase());
        const dia = dayStatus(db.memory, cls, date);
        const aulasGrade = _gradeAulasForRoster(dia.aulasGrade, course);
        const semAulaNoCalendario = !!(dia.naoLetivo || dia.foraDoPeriodo);
        const timezone = settingsUtil.getSettings().timezone;
        const sinceOf = _closedSinceResolver();
        const alunosDaTurma = filterStudentsForAdmin((db.memory.students || []).filter(s => _studentInClass(s, className, courseId)
            && (!groupFilter.members || groupFilter.members.has(String(s.email || '').toLowerCase()))), matchedAdmin)
            .map(s => ({ s, recs: _rosterDayRecords((s.email || '').toLowerCase(), date, className, courseId) }));
        const chamadaNoDia = semAulaNoCalendario && alunosDaTurma.some(({ recs }) => recs.some(rec => rec && rec.origin !== 'login'));
        const comGrade = !semAulaNoCalendario || mesmoAssim || chamadaNoDia;
        const gradeAulas = comGrade ? aulasGrade : [];

        const roster = alunosDaTurma
            .map(({ s, recs }) => {
                const email = (s.email || '').toLowerCase();
                // Cadastro encerrado fica fora das datas novas (H7b).
                if (!_rosterListsStudent(s, { date, hasRecord: recs.length > 0, timezone, sinceOf })) return null;
                // O registro que vale no dia (o mesmo da frequência): chamada, manual, login.
                const rec = attendanceUtil.effectiveDayRecord(recs);
                // Aulas salvas têm prioridade; senão, monta a partir da grade (padrão presente).
                let aulas;
                if (rec && Array.isArray(rec.aulas) && rec.aulas.length) {
                    aulas = rec.aulas;
                } else if (rec) {
                    aulas = attendanceUtil.recordAulas(rec); // registro legado (1 aula)
                } else {
                    aulas = gradeAulas.map(a => ({ ordem: a.ordem, disciplinaId: a.disciplinaId, inicio: a.inicio, status: 'presente', hora: '' }));
                }
                // Frequência acumulada do aluno (todas as datas), para o selo de risco
                // na chamada. Dedupe por data evita contar login + chamada no mesmo dia.
                const histRecs = attendanceUtil.dedupeByDate((db.memory.attendance || []).filter(a =>
                    a.studentEmail === email && (!courseId || !a.courseId || String(a.courseId) === courseId)));
                const stats = attendanceUtil.computeAttendanceStats(histRecs);
                const freq = stats.frequenciaGeral;
                return {
                    email: s.email,
                    name: s.name || '',
                    nomeSocial: s.nomeSocial || '',
                    matricula: s.matricula || '',
                    origin: rec ? (rec.origin || '') : '',
                    // Situação do cadastro: o encerrado só aparece aqui com registro na data
                    // (ou em data anterior ao desligamento), e a tela mostra a situação.
                    situacao: s.status || DEFAULT_STATUS,
                    encerrado: isClosedStudentStatus(s.status),
                    // Presença automática (acesso do aluno): hora, IP e origem para o
                    // professor conferir antes de concluir a chamada (CRIT-02). Depois que
                    // a chamada substitui o registro do login, vem do loginAccess guardado.
                    acessoAutomatico: _rosterLoginAccess(rec, recs),
                    salvo: !!rec,
                    concluida: !!(rec && rec.concluida),
                    aulas,
                    justificativa: (rec && rec.justificativa) || null,
                    observacao: (rec && rec.observacao) || '',
                    frequencia: freq,
                    faltasAcumuladas: stats.faltasContam,
                    emRisco: freq != null && freq < cfg.limiarRiscoPct,
                };
            })
            .filter(Boolean)
            .sort((a, b) => (a.nomeSocial || a.name).localeCompare(b.nomeSocial || b.name, 'pt-BR'));
        res.json({
            studentClass: className, courseId, date,
            weekday: attendanceUtil.weekdayOf(date),
            toleranciaMin: cfg.toleranciaMin, limiarRiscoPct: cfg.limiarRiscoPct,
            disciplinas: (course && course.disciplinas) || [],
            aulas: gradeAulas,
            aulasGrade,
            naoLetivo: dia.naoLetivo,
            foraDoPeriodo: dia.foraDoPeriodo,
            periodoLetivo: dia.periodo,
            mesmoAssim: semAulaNoCalendario && comGrade,
            chamadaNoDia,
            // Grupo da chamada (null = turma inteira) e os grupos ativos da turma para o
            // seletor "Toda a turma | grupo" (P5-S5).
            grupo: groupFilter.group ? groupRules.groupLabel(db.memory, groupFilter.group.id) : null,
            grupos: groupCourseId ? groupRules.groupOptionsForClass(db.memory, { courseId: groupCourseId, studentClass: className }).map(({ membros, ...group }) => group) : [],
            roster,
        });
    });
});

// Salva a chamada de uma turma numa data (upsert por aluno/data) — por aula.
// Cada gravação substitui o registro do dia de cada aluno por um novo (id novo), como
// sempre; a tela manda a turma inteira a cada autosave. O que se perdia vai para a
// auditoria (H7b): quando a situação muda depois da conclusão, sobre a presença
// automática ou a marcação individual, por outra pessoa ou mais de 15 min depois da
// versão de referência, fica uma entrada attendance_changed com antes e depois
// (attendanceUtil.shouldAuditAttendanceChange). O rascunho do mesmo professor (autosave
// a cada 2 s) não vira entrada. A hora da primeira conclusão (concludedAt), o acesso do
// login substituído (loginAccess) e a versão de referência (baseVersion: de onde, de
// quem e de quando é a situação) passam de versão em versão, para o autosave que
// regrava o aluno sem mudar nada não apagar a origem da situação.
router.post('/api/admin/attendance/bulk', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!ATTENDANCE_GROUP_BODY.check(req, res)) return;
        const className = String(req.body.studentClass || '').trim();
        const courseId = String(req.body.courseId || '').trim();
        const date = isValidIsoDate(req.body.date) ? req.body.date : null;
        const entries = Array.isArray(req.body.entries) ? req.body.entries : null;
        // Rascunho (autosave) x chamada concluída. Ambos contam na frequência —
        // `concluida` é só o marcador de workflow que a tela de chamada exibe.
        const concluida = req.body.concluida === true;
        if (!className || !courseId || !date || !entries) return res.status(400).json({ error: 'Curso, turma, data e lançamentos são obrigatórios.' });
        // Turma encerrada não recebe chamada.
        if (!assertClassOpen(findClassByNameAndCourse(db.memory.classes || [], className, courseId), { res })) return;
        // Chamada de um grupo (P5-S5): só os membros são gravados; quem não é do grupo
        // fica como estava (conta em skipped).
        const groupFilter = _attendanceGroupFilter(req.body.groupId, courseId, className);
        if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
        if (!Array.isArray(db.memory.attendance)) db.memory.attendance = [];
        const now = Date.now();
        const markedBy = (matchedAdmin && matchedAdmin.email) || 'admin';
        const timezone = settingsUtil.getSettings().timezone;
        const sinceOf = _closedSinceResolver();

        // Lançamentos válidos, um por aluno (repetido no mesmo pedido: vale o último).
        const studentsByEmail = new Map();
        (db.memory.students || []).forEach(s => { if (s && s.email) studentsByEmail.set(String(s.email).toLowerCase(), s); });
        const pending = new Map();
        const outsideGroup = new Set();
        entries.forEach(entry => {
            const email = String(entry && entry.email || '').trim().toLowerCase();
            if (!email) return;
            const student = studentsByEmail.get(email);
            if (!student || !_studentInClass(student, className, courseId)) return;
            if (groupFilter.members && !groupFilter.members.has(email)) { outsideGroup.add(email); return; }
            pending.delete(email);
            pending.set(email, { entry, student });
        });

        // Uma passada pela presença: sai o registro daquele dia que a chamada desta turma
        // mostra para cada aluno lançado (inclusive o do login automático e o antigo sem
        // curso ou sem turma), guardado para a auditoria.
        const removedByEmail = new Map();
        const kept = [];
        db.memory.attendance.forEach(a => {
            const email = a && a.studentEmail;
            if (email && pending.has(email) && _isRosterDayRecord(a, email, date, className, courseId)) {
                if (!removedByEmail.has(email)) removedByEmail.set(email, []);
                removedByEmail.get(email).push(a);
                return;
            }
            kept.push(a);
        });

        const added = [];
        let saved = 0;
        let skipped = outsideGroup.size;
        pending.forEach(({ entry, student }, email) => {
            // Cadastro encerrado que a chamada desta data não mostra (página aberta antes
            // do desligamento) não ganha registro novo. Sem registro na data, também não
            // havia nada para tirar.
            const previous = removedByEmail.get(email) || [];
            if (!_rosterListsStudent(student, { date, hasRecord: previous.length > 0, timezone, sinceOf })) { skipped++; return; }
            const aulas = attendanceUtil.sanitizeAulas(entry.aulas);
            const temJustificada = aulas.some(a => a.status === 'justificada');
            const justificativa = temJustificada ? attendanceUtil.sanitizeJustificativa(entry.justificativa) : null;
            const observacao = String((entry && entry.observacao) || '').slice(0, 500);
            const record = {
                id: 'att_' + now + '_' + Math.random().toString(36).slice(2, 8),
                studentEmail: email,
                studentClass: className,
                courseId: courseId || (student.classes && student.classes[0] && student.classes[0].courseId) || '',
                date,
                origin: 'chamada',
                concluida,
                aulas,
                justificativa,
                observacao,
                markedBy,
                timestamp: now,
                // Chamada de um grupo (P5-S5): marca o registro, para o "Precisa de você" só
                // dar a chamada do dia como concluída quando a turma toda foi coberta.
                ...(groupFilter.group ? { grupoId: String(groupFilter.group.id) } : {}),
                ...attendanceUtil.attendanceCarryOver(previous, { concluida, now }),
            };
            const prev = attendanceUtil.effectiveDayRecord(previous);
            const audited = attendanceUtil.shouldAuditAttendanceChange(prev, record, markedBy, now);
            Object.assign(record, attendanceUtil.attendanceBaseVersionFields(prev, record, { audited }));
            if (audited) {
                attendanceUtil.recordAttendanceAudit(db.memory, {
                    req, actor: matchedAdmin, action: 'attendance_changed',
                    studentEmail: email, courseId: record.courseId, studentClass: className, date,
                    before: previous, after: record, timestamp: now,
                });
            }
            added.push(record);
            saved++;
        });
        db.memory.attendance = kept.concat(added);
        db.save();
        res.json({ success: true, saved, skipped, concluida, ...(groupFilter.group ? { groupId: groupFilter.group.id, foraDoGrupo: outsideGroup.size } : {}) });
    });
});

// Origem do registro como o professor lê ("login" é a presença automática pelo acesso).
const ATT_ORIGIN_LABEL = { chamada: 'Chamada', manual: 'Manual', login: 'Automática (acesso do aluno)' };
// Coluna "Fora da frequência" do registro arquivado na mesclagem de cadastros (C22).
const MERGED_ATTENDANCE_EXPORT_NOTE = 'Sim: registro do cadastro mesclado (vale o do mesmo dia no cadastro que ficou)';

// Exporta presença da turma em CSV (uma linha por aula; respeita período opcional).
// Turma do curso (FUN-09, B11): com courseId, só os alunos da turma daquele curso e só as
// linhas daquele curso (registro antigo sem curso continua entrando, como na chamada);
// sem courseId (tela antiga), a turma precisa ser a única com esse nome, senão 400
// course_required: antes, a turma homônima de outro curso entrava na planilha. from e to
// ('AAAA-MM-DD', a tela manda o mês atual por padrão) limitam as datas; data que não
// existe (2026-11-31) responde 400 com o campo, em vez de exportar o histórico inteiro.
// Parâmetros conferidos por inputSchema (tipo e tamanho; repetido na URL vale o último,
// como diz a API.md).
const ATTENDANCE_EXPORT_QUERY = query({
    studentClass: str({ max: 100, label: 'turma' }),
    courseId: str({ max: 100, label: 'curso' }),
    from: str({ max: 10, label: 'início do período' }),
    to: str({ max: 10, label: 'fim do período' }),
    // Exportar só um grupo da turma (P5-S5, C19).
    groupId: adminIdField('grupo'),
});
router.get('/api/admin/attendance/export', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const params = ATTENDANCE_EXPORT_QUERY.check(req, res);
        if (!params) return undefined;
        const className = params.studentClass || '';
        if (!className) return res.status(400).json({ error: 'Turma é obrigatória.' });
        const from = params.from || null;
        const to = params.to || null;
        if (from && !isValidIsoDate(from)) return res.status(400).json({ success: false, error: 'O início do período não é uma data válida. Use uma data real no formato AAAA-MM-DD.', field: 'from' });
        if (to && !isValidIsoDate(to)) return res.status(400).json({ success: false, error: 'O fim do período não é uma data válida. Use uma data real no formato AAAA-MM-DD.', field: 'to' });
        if (from && to && from > to) return res.status(400).json({ error: 'O início do período é depois do fim.', field: 'from' });
        let courseId = params.courseId || '';
        const sameName = (db.memory.classes || []).filter(c => c && c.name === className);
        if (courseId) {
            if (!sameName.some(c => String(c.courseId || '') === courseId)) return res.status(404).json({ error: 'Turma não encontrada neste curso.', field: 'courseId' });
        } else if (sameName.length > 1) {
            return res.status(400).json({ error: 'Há turmas com este nome em mais de um curso: informe o curso.', field: 'courseId', code: 'course_required' });
        } else if (sameName.length === 1) {
            courseId = String(sameName[0].courseId || '');
        }
        // Exportar a chamada de um grupo (P5-S5): só as linhas dos membros. O grupo é da
        // turma do curso informado (ou da única turma com esse nome, resolvida acima).
        let groupFilter = { members: null, group: null };
        if (String(params.groupId || '').trim()) {
            groupFilter = _attendanceGroupFilter(params.groupId, courseId, className);
            if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
        }
        const emailsInScope = new Set(filterStudentsForAdmin((db.memory.students || []).filter(s => _studentInClass(s, className, courseId)), matchedAdmin).map(s => (s.email || '').toLowerCase())
            .filter(email => !groupFilter.members || groupFilter.members.has(email)));
        const nameByEmail = {};
        (db.memory.students || []).forEach(s => { if (s.email) nameByEmail[s.email.toLowerCase()] = (s.nomeSocial && s.nomeSocial.trim()) || s.name || ''; });
        // Nome de disciplina por curso.
        const discNome = {};
        (db.memory.courses || []).forEach(c => (c.disciplinas || []).forEach(d => { discNome[`${c.id}::${d.id}`] = d.nome; }));
        let rows = (db.memory.attendance || []).filter(a => a.studentClass === className && emailsInScope.has(a.studentEmail)
            && (!courseId || !a.courseId || String(a.courseId) === courseId));
        if (from) rows = rows.filter(a => (a.date || '') >= from);
        if (to) rows = rows.filter(a => (a.date || '') <= to);
        rows.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (nameByEmail[a.studentEmail] || '').localeCompare(nameByEmail[b.studentEmail] || '', 'pt-BR'));
        // Mesmo CSV da exportação de notas (buildCsv/csvSafe): ";", BOM para os acentos no
        // Excel e fórmula neutralizada (o nome vem do autocadastro do aluno; "=..." entre
        // aspas ainda era executado pelo Excel).
        const stLabel = { presente: 'Presente', falta: 'Falta', justificada: 'Justificada' };
        // Fora da frequência: a presença automática do login em dia não letivo (naoLetivoId)
        // fica no arquivo, com o dia que a tirou da conta; o registro arquivado na mesclagem
        // de cadastros (C22) também, com o motivo.
        const header = ['Data', 'Aluno', 'E-mail', 'Turma', 'Aula', 'Disciplina', 'Início', 'Status', 'Abonado', 'Justificativa', 'Origem', 'Fora da frequência'];
        const lines = [header];
        const nonSchoolName = new Map((Array.isArray(db.memory.nonSchoolDays) ? db.memory.nonSchoolDays : [])
            .filter(item => item && item.id).map(item => [String(item.id), String(item.nome || '').trim()]));
        rows.forEach(a => {
            const just = a.justificativa || null;
            const ignored = attendanceUtil.isIgnoredNonSchoolRecord(a);
            const foraDaFrequencia = attendanceUtil.isArchivedAttendanceRecord(a)
                ? MERGED_ATTENDANCE_EXPORT_NOTE
                : (ignored ? `Sim: dia não letivo${nonSchoolName.get(String(a.naoLetivoId)) ? ` (${nonSchoolName.get(String(a.naoLetivoId))})` : ''}` : '');
            const abonado = just && just.abonado ? 'Sim' : '';
            const justTxt = just ? (just.texto || just.tipo || '') : '';
            attendanceUtil.recordAulas(a).forEach(aula => {
                lines.push([
                    a.date, nameByEmail[a.studentEmail] || '', studentIdentity.publicStudentEmail(a.studentEmail), a.studentClass,
                    aula.ordem, discNome[`${a.courseId}::${aula.disciplinaId}`] || aula.disciplinaId || '', aula.inicio || '',
                    stLabel[aula.status] || aula.status || '', aula.status === 'justificada' ? abonado : '',
                    aula.status === 'justificada' ? justTxt : '', ATT_ORIGIN_LABEL[a.origin] || a.origin || '',
                    foraDaFrequencia,
                ]);
            });
        });
        const csv = buildCsv(lines);
        res.set('Content-Type', 'text/csv; charset=utf-8');
        const groupSuffix = groupFilter.group ? `_${String(groupFilter.group.nome || 'grupo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '_')}` : '';
        res.set('Content-Disposition', `attachment; filename="presenca_${className.replace(/[^a-z0-9]/gi, '_')}${groupSuffix}.csv"`);
        res.send(csv);
    });
});



// ===================== AVISOS / COMUNICADOS =====================
// 'grupo' (P5-S5, D18): targetValue é o id de um grupo ativo da turma (courseId e
// studentClass obrigatórios); o aviso chega só aos membros atuais do grupo e deixa de
// valer quando ele é arquivado.
const ANN_TARGETS = ['todos', 'curso', 'turma', 'aluno', 'grupo'];
// Destino de aviso e de evento do calendário (inputSchema): texto, com o tamanho do maior
// valor que cabe (e-mail do aluno, 254; id do grupo, nome da turma). Antes o destino ia
// por String(): um objeto virava '[object Object]' e uma lista de um item passava como o id.
const announcementTargetFields = () => ({
    target: adminTextField(20, 'destino'),
    targetValue: adminTextField(254, 'destino'),
    courseId: adminIdField('curso'),
    studentClass: adminTextField(200, 'turma'),
});
const ANNOUNCEMENT_TARGET_SCHEMA = body(announcementTargetFields());

// Confere o destino 'grupo' de um aviso ou evento: o grupo precisa ser da turma
// informada e estar ativo; na edição, o mesmo grupo de antes passa mesmo arquivado (o
// professor corrige o texto de um aviso antigo). Devolve { groupId } ou { error }.
function _groupTarget(matchedAdmin, { groupId, courseId, studentClass, keepGroupId = null }) {
    const id = String(groupId || '').trim();
    const course = String(courseId || '').trim();
    const className = String(studentClass || '').trim();
    if (!id) return { status: 400, error: 'Escolha o grupo.' };
    if (!course || !className) return { status: 400, error: 'Escolha a turma do grupo.' };
    if (!adminCanAccessClass(matchedAdmin, className, course)) return { status: 403, error: 'Turma fora do seu escopo.' };
    const cls = { courseId: course, studentClass: className };
    const group = groupRules.activeGroupInClass(db.memory, cls, id);
    if (group) return { groupId: String(group.id) };
    const kept = keepGroupId && id === String(keepGroupId) ? groupRules.findGroup(db.memory, id) : null;
    if (kept && String(kept.courseId || '') === course && String(kept.studentClass || '') === className) return { groupId: id };
    return { status: 400, error: 'Grupo não encontrado nesta turma (ele pode ter sido arquivado).' };
}

// Aviso ou evento como o painel lê: com o grupo do destino (nome, conjunto, arquivado).
function _withGroupLabel(item) {
    if (!item || item.target !== 'grupo') return item;
    return { ...item, grupo: groupRules.groupLabel(db.memory, item.targetValue) };
}

function _annProfessorScope(matchedAdmin) {
    const assignments = (matchedAdmin.assignedClasses || []).filter(item => item && typeof item === 'object');
    const assigned = new Set(assignments.map(item => `${item.courseId}::${item.className}`));
    const courseIds = new Set(assignments.map(item => item.courseId));
    return { assigned, courseIds };
}
function _annInScope(a, matchedAdmin) {
    if (accountScopeKind(matchedAdmin) === 'tudo') return true;
    if (a.target === 'todos') return true;
    if (a.target === 'turma') return adminCanAccessClass(matchedAdmin, a.targetValue, a.courseId);
    if (a.target === 'curso') return adminAllowedCourseIds(matchedAdmin).has(String(a.courseId || a.targetValue));
    if (a.target === 'aluno') {
        const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(a.targetValue || '').toLowerCase());
        return !!student && adminCanAccessStudent(matchedAdmin, student);
    }
    if (a.target === 'grupo') return !!a.studentClass && adminCanAccessClass(matchedAdmin, a.studentClass, a.courseId);
    return false;
}

// Editar ou excluir: o aviso para toda a instituição ('todos') é do administrador. O
// professor vê esse aviso, mas só muda ou apaga avisos de turma, curso ou aluno dentro
// do escopo dele (antes o 'todos' contava como escopo de todo mundo e o professor
// apagava ou redirecionava o aviso da direção).
function _annCanChange(a, matchedAdmin) {
    if (isFullAdmin(matchedAdmin)) return true;
    if (!a || a.target === 'todos' || !ANN_TARGETS.includes(a.target)) return false;
    return _annInScope(a, matchedAdmin);
}

router.get('/api/admin/announcements', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        let list = (db.memory.announcements || []).filter(a => a.kind !== 'calendar' && _annInScope(a, matchedAdmin));
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        if (courseId || studentClass) {
            list = list.filter(a => {
                if (a.target === 'todos') return true;
                if (a.target === 'curso') return String(a.courseId || a.targetValue) === courseId;
                if (a.target === 'turma') return String(a.courseId || '') === courseId && String(a.targetValue || '') === studentClass;
                if (a.target === 'grupo') return String(a.courseId || '') === courseId && String(a.studentClass || '') === studentClass;
                if (a.target === 'aluno') {
                    if (a.courseId || a.studentClass) return String(a.courseId || '') === courseId && String(a.studentClass || '') === studentClass;
                    const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(a.targetValue || '').toLowerCase());
                    return !!student && studentBelongsToClass(student, studentClass, courseId);
                }
                return false;
            });
        }
        list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
        res.json(list.map(a => ({ ..._withGroupLabel(a), readCount: (a.readBy || []).length, canEdit: _annCanChange(a, matchedAdmin) })));
    });
});

router.post('/api/admin/announcements', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
        const { title, message, target, targetValue, courseId, studentClass, priority, pinned, expiresAt } = req.body || {};
        if (!title || !message) return res.status(400).json({ error: 'Título e mensagem são obrigatórios.' });
        const tgt = ANN_TARGETS.includes(target) ? target : 'turma';
        if (!isFullAdmin(matchedAdmin)) {
            if (tgt === 'todos') return res.status(403).json({ error: 'Só o administrador envia aviso para toda a instituição.' });
            if (tgt === 'turma' && !adminCanAccessClass(matchedAdmin, targetValue, courseId)) return res.status(403).json({ error: 'Turma fora do seu escopo.' });
            if (tgt === 'curso' && !adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue))) return res.status(403).json({ error: 'Curso fora do seu escopo.' });
        }
        if ((tgt === 'turma' || tgt === 'curso' || tgt === 'aluno') && !String(targetValue || '').trim()) {
            return res.status(400).json({ error: 'Selecione o destino do aviso.' });
        }
        if (tgt === 'aluno') {
            const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === String(targetValue || '').trim().toLowerCase());
            if (!student) return res.status(400).json({ error: 'Nenhum aluno cadastrado com esse e-mail.' });
            if (!studentClass || !studentBelongsToClass(student, studentClass, courseId)) return res.status(403).json({ error: 'O aluno não pertence à turma ativa.' });
        }
        if (tgt === 'grupo') {
            const checked = _groupTarget(matchedAdmin, { groupId: targetValue, courseId, studentClass });
            if (checked.error) return res.status(checked.status).json({ error: checked.error, field: 'targetValue' });
        }
        if (!Array.isArray(db.memory.announcements)) db.memory.announcements = [];
        const ann = {
            id: 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            title: String(title).slice(0, 200),
            message: String(message).slice(0, 5000),
            target: tgt,
            targetValue: tgt === 'todos' ? '' : String(targetValue || '').trim(),
            courseId: tgt === 'todos' ? null : String(courseId || (tgt === 'curso' ? targetValue : '')).trim(),
            studentClass: tgt === 'turma' ? String(targetValue || '').trim() : (tgt === 'aluno' || tgt === 'grupo') ? String(studentClass || '').trim() : '',
            priority: priority === 'alta' ? 'alta' : 'normal',
            pinned: !!pinned,
            expiresAt: (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) ? expiresAt : null,
            author: (matchedAdmin && matchedAdmin.email) || 'admin',
            authorName: (matchedAdmin && matchedAdmin.name) || '',
            createdAt: Date.now(),
            readBy: [],
        };
        db.memory.announcements.push(ann);
        db.save();
        res.json({ success: true, announcement: _withGroupLabel(ann) });
    });
});

router.post('/api/admin/announcements/update', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
        const { id, title, message, target, targetValue, courseId, studentClass, priority, pinned, expiresAt } = req.body || {};
        const ann = (db.memory.announcements || []).find(a => a.id === id);
        if (!ann) return res.status(404).json({ error: 'Aviso não encontrado.' });
        if (!_annCanChange(ann, matchedAdmin)) {
            return res.status(403).json({ error: ann.target === 'todos' ? 'Só o administrador edita aviso para toda a instituição.' : 'Aviso fora do seu escopo.' });
        }
        const tgt = ANN_TARGETS.includes(target) ? target : ann.target;
        if (!isFullAdmin(matchedAdmin)) {
            if (tgt === 'todos') return res.status(403).json({ error: 'Só o administrador envia aviso para toda a instituição.' });
            if (tgt === 'turma' && !adminCanAccessClass(matchedAdmin, targetValue, courseId || ann.courseId)) return res.status(403).json({ error: 'Turma fora do seu escopo.' });
            if (tgt === 'curso' && !adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue))) return res.status(403).json({ error: 'Curso fora do seu escopo.' });
        }
        if (tgt === 'aluno') {
            const email = String(targetValue !== undefined ? targetValue : ann.targetValue || '').trim().toLowerCase();
            const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
            if (!student) return res.status(400).json({ error: 'Nenhum aluno cadastrado com esse e-mail.' });
            if (!studentClass || !studentBelongsToClass(student, studentClass, courseId || ann.courseId)) return res.status(403).json({ error: 'O aluno não pertence à turma ativa.' });
        }
        if (tgt === 'grupo') {
            const checked = _groupTarget(matchedAdmin, {
                groupId: targetValue !== undefined ? targetValue : ann.targetValue,
                courseId: courseId || ann.courseId,
                studentClass: studentClass || ann.studentClass,
                keepGroupId: ann.target === 'grupo' ? ann.targetValue : null,
            });
            if (checked.error) return res.status(checked.status).json({ error: checked.error, field: 'targetValue' });
        }
        if (title !== undefined) ann.title = String(title).slice(0, 200);
        if (message !== undefined) ann.message = String(message).slice(0, 5000);
        ann.target = tgt;
        ann.targetValue = tgt === 'todos' ? '' : String(targetValue !== undefined ? targetValue : ann.targetValue || '').trim();
        ann.courseId = tgt === 'todos' ? null : String(courseId || ann.courseId || (tgt === 'curso' ? ann.targetValue : '')).trim();
        ann.studentClass = tgt === 'turma' ? ann.targetValue : (tgt === 'aluno' || tgt === 'grupo') ? String(studentClass || ann.studentClass || '').trim() : '';
        if (priority !== undefined) ann.priority = priority === 'alta' ? 'alta' : 'normal';
        if (pinned !== undefined) ann.pinned = !!pinned;
        if (expiresAt !== undefined) ann.expiresAt = (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) ? expiresAt : null;
        ann.updatedAt = Date.now();
        db.save();
        res.json({ success: true, announcement: _withGroupLabel(ann) });
    });
});

router.post('/api/admin/announcements/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const id = String((req.body && req.body.id) || '');
        if (!id) return res.status(400).json({ error: 'ID do aviso é obrigatório.' });
        const ann = (db.memory.announcements || []).find(a => a.id === id);
        if (!ann) return res.status(404).json({ error: 'Aviso não encontrado.' });
        if (!_annCanChange(ann, matchedAdmin)) {
            return res.status(403).json({ error: ann.target === 'todos' ? 'Só o administrador exclui aviso para toda a instituição.' : 'Aviso fora do seu escopo.' });
        }
        const before = db.memory.announcements.length;
        db.memory.announcements = db.memory.announcements.filter(a => a.id !== id);
        recordAudit(db.memory, {
            req,
            actor: matchedAdmin,
            action: 'announcement_deleted',
            category: 'academic',
            courseId: ann.courseId || undefined,
            studentClass: ann.studentClass || undefined,
            studentEmail: ann.target === 'aluno' && ann.targetValue ? ann.targetValue : undefined,
            details: { deleted: deletedItemCopy(ann) },
        });
        db.save();
        res.json({ success: true, removed: before - db.memory.announcements.length });
    });
});

// Cópia do item excluído para a auditoria (details.deleted, SEG-07): com ela dá para
// refazer à mão um aviso, um evento do calendário ou uma questão excluídos (FUN-03),
// sem uma lixeira para cada tipo. A lista de quem leu o aviso vira só a contagem.
function deletedItemCopy(item) {
    const { readBy, ...rest } = item || {};
    return Array.isArray(readBy) ? { ...rest, readCount: readBy.length } : rest;
}

// ===================== CALENDARIO DO CURSO =====================
const CALENDAR_TYPES = ['aula', 'prova', 'entrega', 'aviso', 'reuniao', 'outro'];

function _calendarTargetAllowed(matchedAdmin, target, targetValue, courseId) {
    if (accountScopeKind(matchedAdmin) === 'tudo') return true;
    if (target === 'curso') return adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue));
    return adminCanAccessClass(matchedAdmin, targetValue, courseId);
}

// Destino do evento do calendário: 'curso', 'turma' ou 'grupo' (P5-S5; targetValue = id
// do grupo e studentClass a turma dele). Devolve { target, targetValue, studentClass } ou
// { status, error }. item: o evento que está sendo editado (o grupo dele passa mesmo
// arquivado).
function _calendarTarget(matchedAdmin, body, courseId, item = null) {
    const target = body.target === 'turma' ? 'turma' : body.target === 'grupo' ? 'grupo' : 'curso';
    if (target === 'grupo') {
        const studentClass = String(body.studentClass || (item && item.studentClass) || '').trim();
        const checked = _groupTarget(matchedAdmin, {
            groupId: body.targetValue,
            courseId,
            studentClass,
            keepGroupId: item && item.target === 'grupo' ? item.targetValue : null,
        });
        if (checked.error) return checked;
        return { target, targetValue: checked.groupId, studentClass };
    }
    const targetValue = target === 'curso' ? courseId : String(body.targetValue || '').trim();
    if (targetValue && !_calendarTargetAllowed(matchedAdmin, target, targetValue, courseId)) return { status: 403, error: 'Destino fora do seu escopo.' };
    return { target, targetValue, studentClass: target === 'turma' ? targetValue : '' };
}

router.get('/api/admin/announcements/calendar', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const list = (db.memory.announcements || [])
            .filter(item => item.kind === 'calendar'
                && _annInScope(item, matchedAdmin)
                && (!courseId || item.courseId === courseId)
                && (!studentClass || item.target === 'curso'
                    || (item.target === 'grupo' ? item.studentClass === studentClass : item.targetValue === studentClass)))
            .map(_withGroupLabel)
            // Dias não letivos que valem para o curso e a turma (FUN-15), como itens só de
            // leitura (kind 'nonSchoolDay', readOnly): mudam pela rota deles, não por aqui.
            .concat(courseId ? nonSchoolDayCalendarItems(db.memory, { courseId, studentClass }) : [])
            .sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
        res.json(list);
    });
});

router.post('/api/admin/announcements/calendar', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
        const body = req.body || {};
        const title = String(body.title || '').trim();
        const eventDate = String(body.eventDate || '');
        const courseId = String(body.courseId || '').trim();
        const isGroup = body.target === 'grupo';
        const plainTarget = body.target === 'turma' ? 'turma' : 'curso';
        const plainValue = plainTarget === 'curso' ? courseId : String(body.targetValue || '').trim();
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || !courseId || (!isGroup && !plainValue)) {
            return res.status(400).json({ error: 'Título, data, curso e destino são obrigatórios.' });
        }
        const destination = _calendarTarget(matchedAdmin, body, courseId);
        if (destination.error) return res.status(destination.status).json({ error: destination.error, field: 'targetValue' });
        const { target, targetValue } = destination;
        if (!Array.isArray(db.memory.announcements)) db.memory.announcements = [];
        const item = {
            id: 'cal_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
            kind: 'calendar',
            title: title.slice(0, 200),
            message: String(body.description || '').slice(0, 5000),
            eventDate,
            startTime: /^\d{2}:\d{2}$/.test(body.startTime || '') ? body.startTime : '',
            endTime: /^\d{2}:\d{2}$/.test(body.endTime || '') ? body.endTime : '',
            eventType: CALENDAR_TYPES.includes(body.eventType) ? body.eventType : 'outro',
            target,
            targetValue,
            courseId,
            ...(target === 'grupo' ? { studentClass: destination.studentClass } : {}),
            author: matchedAdmin?.email || 'admin',
            authorName: matchedAdmin?.name || '',
            createdAt: Date.now(),
            readBy: [],
        };
        db.memory.announcements.push(item);
        db.save();
        res.json({ success: true, event: _withGroupLabel(item) });
    });
});

router.post('/api/admin/announcements/calendar/update', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
        const body = req.body || {};
        const item = (db.memory.announcements || []).find(entry => entry.id === body.id && entry.kind === 'calendar');
        if (!item) return res.status(404).json({ error: 'Evento não encontrado.' });
        if (!_annInScope(item, matchedAdmin)) return res.status(403).json({ error: 'Evento fora do seu escopo.' });
        const courseId = String(body.courseId || item.courseId || '').trim();
        const isGroup = body.target === 'grupo';
        const plainValue = body.target === 'turma' ? String(body.targetValue || '').trim() : courseId;
        if (!String(body.title || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(body.eventDate || '') || !courseId || (!isGroup && !plainValue)) {
            return res.status(400).json({ error: 'Título, data, curso e destino são obrigatórios.' });
        }
        const destination = _calendarTarget(matchedAdmin, body, courseId, item);
        if (destination.error) return res.status(destination.status).json({ error: destination.error, field: 'targetValue' });
        const { target, targetValue } = destination;
        item.title = String(body.title).trim().slice(0, 200);
        item.message = String(body.description || '').slice(0, 5000);
        item.eventDate = body.eventDate;
        item.startTime = /^\d{2}:\d{2}$/.test(body.startTime || '') ? body.startTime : '';
        item.endTime = /^\d{2}:\d{2}$/.test(body.endTime || '') ? body.endTime : '';
        item.eventType = CALENDAR_TYPES.includes(body.eventType) ? body.eventType : 'outro';
        item.target = target;
        item.targetValue = targetValue;
        item.courseId = courseId;
        if (target === 'grupo') item.studentClass = destination.studentClass;
        else delete item.studentClass;
        item.updatedAt = Date.now();
        db.save();
        res.json({ success: true, event: _withGroupLabel(item) });
    });
});

router.post('/api/admin/announcements/calendar/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const id = String(req.body?.id || '');
        const item = (db.memory.announcements || []).find(entry => entry.id === id && entry.kind === 'calendar');
        if (!item) return res.status(404).json({ error: 'Evento não encontrado.' });
        if (!_annInScope(item, matchedAdmin)) return res.status(403).json({ error: 'Evento fora do seu escopo.' });
        db.memory.announcements = db.memory.announcements.filter(entry => entry.id !== id);
        recordAudit(db.memory, {
            req,
            actor: matchedAdmin,
            action: 'calendar_event_deleted',
            category: 'academic',
            courseId: item.courseId || undefined,
            studentClass: item.target === 'turma' && item.targetValue ? item.targetValue : (item.target === 'grupo' && item.studentClass ? item.studentClass : undefined),
            details: { deleted: deletedItemCopy(item) },
        });
        db.save();
        res.json({ success: true });
    });
});


// Emitir e cancelar certificado pela tela antiga (Fase 4; a tela em cache no navegador
// ainda chama). B16 / P4-S11 (FUN-07): as duas chamam o mesmo emissor da tela nova
// (routes/adminCertificates.js, utils/certificates.js): código de crypto, fotografia do
// que vai impresso, aluno conferido (antes não era), requisitos (422 not_eligible sem
// "emitir mesmo assim") e cancelamento com motivo ('Motivo não informado (tela antiga)'
// quando a tela não manda; cancelar o que já está cancelado continua 200, sem gravar).
// A resposta continua { success, certificate }.
router.post('/api/admin/student/certificates/issue', ADMIN_SCHEMAS.certificateIssue, (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const email = (req.body.email || '').trim().toLowerCase();
        const courseName = (req.body.courseName || '').trim();
        if (!email || (!courseName && !req.body.courseId)) return res.status(400).json({ error: 'Aluno e curso são obrigatórios.' });
        const result = certificateRoutes.issueFromOldRoute(req, matchedAdmin);
        if (!result.ok) {
            const payload = { success: false, error: result.error };
            ['field', 'code', 'motivos', 'certificateId'].forEach(key => { if (result[key] !== undefined) payload[key] = result[key]; });
            return res.status(result.status || 400).json(payload);
        }
        certificateRoutes.auditIssued(req, matchedAdmin, result.certificate);
        await db.save({ only: ['certificates', 'auditLogs'] });
        res.json({ success: true, certificate: result.certificate });
    });
});

router.post('/api/admin/student/certificates/revoke', ADMIN_SCHEMAS.certificateRevoke, (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const result = certificateRoutes.revokeFromOldRoute(req, matchedAdmin);
        if (!result.ok) {
            const payload = { error: result.error };
            if (result.code) payload.code = result.code;
            if (result.field) payload.field = result.field;
            return res.status(result.status || 400).json(payload);
        }
        if (result.unchanged) return res.json({ success: true });
        certificateRoutes.auditRevoked(req, matchedAdmin, result.certificate, result.previousStatus);
        await db.save({ only: ['certificates', 'auditLogs'] });
        res.json({ success: true });
    });
});

// Versões da prova (versionSnapshots, com o gabarito) só para quem prepara prova
// (page.exams): classWithoutAnswerKeys em utils/examAnswerKeyView.js (B1, papel "sem
// notas"). Também o histórico de montagens e as avaliações personalizadas da turma.

// Obter lista completa de turmas cadastradas (administrador)
router.get('/api/admin/classes', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const classes = readJSON(DB_CLASSES_FILE);
        const withAnswerKeys = canReadExamVersions(matchedAdmin);
        // Contagem dos professores da turma: papel professor mesmo (isProfessorAccount).
        const professors = (db.memory.admins || []).filter(account => isProfessorAccount(account));
        const students = db.memory.students || [];
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        res.json(filterClassesForAdmin(classes, matchedAdmin)
          .filter(cls => (!courseId || String(cls.courseId) === courseId) && (!studentClass || cls.name === studentClass))
          .map(cls => ({
            ...(withAnswerKeys ? cls : classWithoutAnswerKeys(cls)),
            // Encerramento (B10): a tela recebe a situação, sem a cópia dos critérios.
            encerramento: classClosureView(cls),
            encerrada: isClassClosed(cls),
            attendanceConfig: attendanceUtil.effectiveAttendanceConfig(cls),
            studentCount: students.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)).length,
            professorCount: professors.filter(account => adminCanAccessClass(account, cls.name, cls.courseId)).length,
          })));
    });
});

router.get('/api/admin/course-summaries', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const includeDeleted = req.query.includeDeleted === '1' || req.query.includeDeleted === 'true';
        const allowedCourseIds = adminAllowedCourseIds(matchedAdmin);
        const courses = (db.memory.courses || []).filter(course =>
            (includeDeleted || !isDeletedCourse(course)) &&
            (accountScopeKind(matchedAdmin) === 'tudo' || allowedCourseIds.has(course.id))
        );
        const classes = filterClassesForAdmin(readJSON(DB_CLASSES_FILE), matchedAdmin)
            .filter(cls => cls.status !== 'inactive' && cls.status !== 'deleted' && cls.active !== false && !cls.deletedAt);
        const students = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);

        const summaries = courses.map(course => {
            const courseClasses = classes.filter(cls => cls.courseId === course.id);
            const studentCount = students.filter(student => courseClasses.some(cls =>
                studentBelongsToClass(student, cls.name, cls.courseId)
            )).length;
            const periods = [...new Set(courseClasses.map(cls => cls.period).filter(Boolean))];
            const unitCount = courseUnitKeys(course).length;
            return {
                ...course,
                classes: courseClasses.map(cls => ({
                    name: cls.name,
                    period: cls.period || '',
                    registrationEnabled: cls.registrationEnabled !== false,
                    attendanceConfig: attendanceUtil.effectiveAttendanceConfig(cls),
                    // Período letivo da turma (B5 / P2-S7): o id gravado e o resumo do
                    // período (null quando não tem, ou quando o período não vale mais).
                    periodoLetivoId: cls.periodoLetivoId || null,
                    periodoLetivo: termSummary(termForClass(db.memory, cls)),
                    studentCount: students.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)).length,
                    professorCount: (db.memory.admins || []).filter(account => isProfessorAccount(account) && adminCanAccessClass(account, cls.name, cls.courseId)).length,
                })),
                stats: {
                    periods,
                    periodLabel: periods.length ? periods.join(', ') : 'Sem turmas',
                    classCount: courseClasses.length,
                    studentCount,
                    unitCount,
                    estimatedHours: estimateCourseHours(course)
                }
            };
        });

        res.json(summaries);
    });
});

// Cadastrar nova turma (administrador)
router.post('/api/admin/class/create', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!CLASS_TERM_SCHEMA.check(req, res)) return;
        const { name, period, courseId } = req.body;
        const normalizedPeriod = normalizeClassPeriod(period);
        if (!name || !normalizedPeriod || name.trim() === '' || !courseId) {
            return res.status(400).json({ error: 'Nome, curso ou período inválido. Selecione Manhã, Tarde ou Noite.' });
        }
        const className = name.trim().toUpperCase();
        const classes = readJSON(DB_CLASSES_FILE);
        const exists = classes.find(c => c.name === className && c.courseId === courseId);
        if (exists) {
            return res.status(400).json({ error: 'Esta turma já está cadastrada neste curso.' });
        }
        
        const courses = db.memory.courses || [];
        const course = courses.find(c => c.id === courseId);
        if (!course) {
            return res.status(400).json({ error: 'Curso não encontrado.' });
        }

        const defaultReleasedItems = {};
        if (course.structure) {
            course.structure.forEach(m => {
                (m.units || m.items || []).forEach(unit => {
                    if (unit.apostilaKey) defaultReleasedItems[unit.apostilaKey] = true;
                    if (unit.avaliacaoKey) {
                        defaultReleasedItems[unit.avaliacaoKey] = false;
                        defaultReleasedItems[`Gabarito_${unit.avaliacaoKey}`] = false;
                    }
                });
            });
        }

        const disciplinaIds = new Set(((course && course.disciplinas) || []).map(d => d.id));
        const attendanceConfig = attendanceUtil.sanitizeAttendanceConfig(req.body.attendanceConfig, disciplinaIds)
            || attendanceUtil.configDefault();
        // Período letivo da turma (fase 3, B5 / P2-S7): opcional; sem ele a turma funciona
        // como sempre (todo dia de grade é letivo).
        const term = resolveClassTermInput(db.memory, matchedAdmin, course, req.body.periodoLetivoId);
        if (!term.ok) return res.status(term.status).json({ success: false, error: term.error, field: term.field, ...(term.code ? { code: term.code } : {}) });

        // Autocadastro: aberto como sempre; o assistente de primeiro uso (A21) cria a turma
        // já fechada (registrationEnabled false), sem a janela em que ela ficaria aberta.
        if (req.body.registrationEnabled !== undefined && typeof req.body.registrationEnabled !== 'boolean') {
            return res.status(400).json({ success: false, error: 'O campo "autocadastro" está em formato inválido.', field: 'registrationEnabled' });
        }
        const newClass = {
            name: className,
            period: normalizedPeriod,
            courseId: courseId,
            registrationEnabled: req.body.registrationEnabled !== false,
            examConfigs: {},
            releasedItems: defaultReleasedItems,
            attendanceConfig,
            contentOverrides: { materials: {}, evaluations: {}, unitNames: {}, extraUnits: [], structure: null }
        };
        // As apostilas liberadas aqui não passam pelo interruptor: a marca diz ao relatório
        // de liberações que vieram da criação da turma (utils/releaseBaseline.js).
        markReleaseBaseline(newClass, 'turma_nova');
        if (term.change && term.value) newClass.periodoLetivoId = term.value;
        classes.push(newClass);

        recordAcademicAudit(req, matchedAdmin, 'class_created', { courseId, className }, null, newClass);
        db.save({ only: ['classes', 'auditLogs'] });
        res.json({ success: true });
    });
});

router.post('/api/admin/class/update', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!CLASS_TERM_SCHEMA.check(req, res)) return;
        const name = String(req.body.name || '').trim().toUpperCase();
        const courseId = String(req.body.courseId || '').trim();
        if (!name || !courseId) return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
        const classes = readJSON(DB_CLASSES_FILE);
        const cls = classes.find(item => item.name === name && String(item.courseId) === courseId);
        if (!cls) return res.status(404).json({ error: 'Turma não encontrada.' });
        const before = { ...cls };
        const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
        // Período letivo (fase 3, B5 / P2-S7), conferido antes de mudar qualquer coisa: sem
        // o campo, fica como está; null ou vazio tira a turma do período; o id liga (a um
        // período encerrado, só se já era o dela).
        const term = resolveClassTermInput(db.memory, matchedAdmin, course, req.body.periodoLetivoId, cls.periodoLetivoId);
        if (!term.ok) return res.status(term.status).json({ success: false, error: term.error, field: term.field, ...(term.code ? { code: term.code } : {}) });
        let nextAttendanceConfig = null;
        if (req.body.attendanceConfig !== undefined) {
            const disciplinaIds = new Set(((course && course.disciplinas) || []).map(d => d.id));
            nextAttendanceConfig = attendanceUtil.sanitizeAttendanceConfig(req.body.attendanceConfig, disciplinaIds);
            if (!nextAttendanceConfig) return res.status(400).json({ error: 'Configuração de presença inválida.' });
        }
        // Turma encerrada (B10): a grade da semana, a tolerância, o limiar de risco e o
        // período letivo mudam as aulas previstas, as faltas permitidas e a situação; ficam
        // como estavam até reabrir. Turno e cadastro aberto não mexem em nota nem presença.
        const changesAttendance = nextAttendanceConfig
            && JSON.stringify(nextAttendanceConfig) !== JSON.stringify(attendanceUtil.sanitizeAttendanceConfig(attendanceUtil.effectiveAttendanceConfig(cls), new Set(((course && course.disciplinas) || []).map(d => d.id))));
        const changesTerm = term.change && (term.value || null) !== (cls.periodoLetivoId || null);
        if ((changesAttendance || changesTerm) && !assertClassOpen(cls, { res, message: CLOSED_CLASS_SETTINGS_REFUSAL })) return;
        if (req.body.period !== undefined) {
            const period = normalizeClassPeriod(req.body.period);
            if (!period) return res.status(400).json({ error: 'Período inválido. Selecione Manhã, Tarde ou Noite.' });
            cls.period = period;
        }
        if (req.body.registrationEnabled !== undefined) cls.registrationEnabled = !!req.body.registrationEnabled;
        if (nextAttendanceConfig) cls.attendanceConfig = nextAttendanceConfig;
        if (term.change) {
            if (term.value) cls.periodoLetivoId = term.value;
            else delete cls.periodoLetivoId;
        }
        recordAcademicAudit(req, matchedAdmin, 'class_updated', { courseId, className: name }, before, { ...cls });
        db.save({ only: ['classes', 'auditLogs'] });
        res.json({ success: true, class: cls });
    });
});

// Disciplina (fase 3, B5 / P2-S7): os campos novos são opcionais; id, nome e cor seguem
// a normalização de sempre (sanitizeDisciplinas).
const DISCIPLINAS_SCHEMA = body({
    disciplinas: list(shape({
        cargaHoraria: int({ min: 0, max: attendanceUtil.DISCIPLINA_CARGA_MAX, coerce: true, nullable: true, emptyAsNull: true, label: 'carga horária' }),
        professor: str({ max: 80, nullable: true, label: 'professor responsável' }),
        modulos: list(str({ max: 200, label: 'módulo' }), { max: 60, nullable: true, label: 'módulos da disciplina' }),
    }, { nullable: true, label: 'disciplina' }), { max: 100, label: 'disciplinas' }),
});

// Define a lista de disciplinas de um curso (usada na grade de presença das turmas) e,
// desde a fase 3 (B5 / P2-S7, FUN-05), a carga horária, o professor responsável e os
// módulos de cada uma. Item sem um campo novo mantém o que estava gravado na disciplina
// de mesmo id (a tela de antes manda só id, nome e cor); null ou vazio apaga. Módulo novo
// na disciplina que não existe no curso, ou módulo em duas disciplinas, é recusado (400
// com field); o que a disciplina já tinha e saiu da estrutura fica como estava.
router.post('/api/admin/course/disciplinas', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.body.courseId || '').trim();
        if (!courseId) return res.status(400).json({ error: 'Curso não informado.' });
        const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
        if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
        if (!Array.isArray(req.body.disciplinas)) return res.status(400).json({ error: 'Lista de disciplinas inválida.' });
        if (!DISCIPLINAS_SCHEMA.check(req, res)) return;
        const disciplinas = attendanceUtil.sanitizeDisciplinas(req.body.disciplinas, course.disciplinas);
        if (!disciplinas) return res.status(400).json({ error: 'Lista de disciplinas inválida.' });
        const moduleIds = structureModuleIds(course.structure, ...(db.memory.classes || [])
            .filter(cls => cls && String(cls.courseId) === courseId)
            .map(cls => effectiveStructure(courseId, cls.name)?.structure));
        const problem = attendanceUtil.disciplinasModuleProblem(req.body.disciplinas, disciplinas, moduleIds, course.disciplinas);
        if (problem) return res.status(400).json({ success: false, error: problem.error, field: problem.field });
        const before = { disciplinas: course.disciplinas || [] };
        course.disciplinas = disciplinas;
        recordAcademicAudit(req, matchedAdmin, 'course_disciplinas_updated', { courseId }, before, { disciplinas });
        db.save({ only: ['courses', 'auditLogs'] });
        res.json({ success: true, disciplinas });
    });
});

// Define os modelos de grade reutilizáveis de um curso (usados pelo assistente de horários).
router.post('/api/admin/course/grade-templates', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.body.courseId || '').trim();
        if (!courseId) return res.status(400).json({ error: 'Curso não informado.' });
        const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
        if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
        const templates = attendanceUtil.sanitizeGradeTemplates(req.body.templates);
        if (!templates) return res.status(400).json({ error: 'Lista de modelos inválida.' });
        const before = { gradeTemplates: course.gradeTemplates || [] };
        course.gradeTemplates = templates;
        recordAcademicAudit(req, matchedAdmin, 'course_grade_templates_updated', { courseId }, before, { gradeTemplates: templates });
        db.save();
        res.json({ success: true, gradeTemplates: templates });
    });
});

// Ativar/Desativar liberação de cadastro para turma (administrador)
router.post('/api/admin/class/toggle-registration', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { name, courseId, registrationEnabled } = req.body;
        if (!name || !courseId) {
            return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
        }
        const classes = readJSON(DB_CLASSES_FILE);
        const cls = classes.find(c => c.name === name && c.courseId === courseId);
        if (!cls) {
            return res.status(404).json({ error: 'Turma não encontrada.' });
        }
        const before = { ...cls };
        cls.registrationEnabled = !!registrationEnabled;
        recordAcademicAudit(req, matchedAdmin, 'class_updated', { courseId, className: name }, before, { ...cls });
        db.save({ only: ['classes', 'auditLogs'] });
        res.json({ success: true, classes });
    });
});

// Excluir turma (administrador)
router.post('/api/admin/class/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { name, courseId } = req.body;
        if (!name || !courseId) {
            return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
        }
        const classes = readJSON(DB_CLASSES_FILE);
        const removed = classes.find(c => c.name === name && c.courseId === courseId);
        if (!removed) return res.status(404).json({ error: 'Turma não encontrada.' });
        // Turma encerrada (B10) não é excluída: excluir e criar de novo com o mesmo nome
        // soltaria as notas dela do portão e perderia a cópia dos critérios sem o motivo
        // que a reabertura pede. Para excluir, reabra (com o motivo) antes.
        if (!assertClassOpen(removed, { res, message: CLOSED_CLASS_DELETE_REFUSAL })) return;
        const filtered = classes.filter(c => !(c.name === name && c.courseId === courseId));
        recordAcademicAudit(req, matchedAdmin, 'class_deleted', { courseId, className: name }, removed, null);
        writeJSON(DB_CLASSES_FILE, filtered);
        res.json({ success: true });
    });
});

// ----------------------------------------------------
// DYNAMIC COURSE STRUCTURE AND FILES
// ----------------------------------------------------

// Obter a estrutura dinâmica do curso (módulos e unidades)
router.get('/api/admin/courses/:id/structure', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id } = req.params;
        const studentClass = String(req.query.studentClass || '').trim();
        if (!adminCanAccessCourse(matchedAdmin, id) || (studentClass && !adminCanAccessClass(matchedAdmin, studentClass, id))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const resolved = effectiveStructure(id, studentClass);
        
        if (!resolved) {
            return res.status(404).json({ error: 'Curso não encontrado.' });
        }
        if (studentClass && !resolved.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
        res.json({ success: true, structure: resolved.structure, source: resolved.source, variants: resolved.variants });
    });
});

// Salvar a estrutura do curso (usado para CRUD e drag-and-drop de reordenamento)
router.post('/api/admin/courses/:id/structure', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id } = req.params;
        const { structure } = req.body;
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        const studentClass = String(req.body.studentClass || '').trim();
        if (!adminCanAccessCourse(matchedAdmin, id) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, id))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        
        if (!Array.isArray(structure)) {
            return res.status(400).json({ error: 'Formato inválido. Esperado array de módulos.' });
        }

        const courses = db.memory.courses || [];
        const courseIndex = courses.findIndex(c => c.id === id);

        if (courseIndex === -1) {
            return res.status(404).json({ error: 'Curso não encontrado.' });
        }

        let affectedClasses = [];
        if (scope === 'class') {
            const cls = findContentClass(id, studentClass);
            if (!cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            ensureOverrides(cls).structure = JSON.parse(JSON.stringify(structure));
            affectedClasses = [studentClass];
        } else {
            courses[courseIndex].structure = structure;
            affectedClasses = contentCourseClasses(id).map(cls => {
                ensureOverrides(cls).structure = null;
                return cls.name;
            });
        }
        db.memory.courses = courses;
        db.save();
        
        const resolved = effectiveStructure(id, studentClass);
        res.json({ success: true, structure: resolved?.structure || structure, scope, affectedClasses });
    });
});

// ----------------------------------------------------
// EDITORES DE CONTEÚDO (APOSTILAS E AVALIAÇÕES)
// ----------------------------------------------------

// Salvar conteúdo da apostila (.md)
router.put('/api/admin/material/:key', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const requestedKey = req.params.key;
        const { markdownText } = req.body;
        const courseId = String(req.body.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        if ((courseId && !adminCanAccessCourse(matchedAdmin, courseId)) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) || !adminCanAccessItem(matchedAdmin, requestedKey)) return res.status(403).json({ error: 'Contexto ou recurso não autorizado.' });
        if (markdownText === undefined) {
            return res.status(400).json({ error: 'Conteúdo vazio.' });
        }

        let key = requestedKey;
        let affectedClasses = [];
        try {
            if (scope === 'class') {
                if (!courseId || !studentClass) return res.status(400).json({ error: 'Curso e turma são obrigatórios para uma edição específica.' });
                key = forkMaterial({ courseId, className: studentClass, key: requestedKey }).key;
                affectedClasses = [studentClass];
            } else if (courseId) {
                key = resolveBaseKey(courseId, studentClass, 'materials', requestedKey);
                affectedClasses = contentCourseClasses(courseId).map(cls => cls.name);
                resetOverridesForCourseItem(courseId, 'materials', key);
            }
        } catch (error) {
            return sendRouteError(error, req, res, 'Falha ao gravar arquivo no disco.');
        }

        // Valida se o nome do arquivo é seguro
        if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
            return res.status(400).json({ error: 'Chave de material inválida.' });
        }

        const filePath = path.join(runtimePaths.CONTENT_DIR, `${key}.md`);
        
        try {
            // Backup antes de salvar
            if (fs.existsSync(filePath)) {
                const oldContent = fs.readFileSync(filePath, 'utf8');
                makeBackup(key, oldContent, false);
            }
            
            // A sessão do instrutor nunca fica gravada nos links de imagem (UXA-X2).
            fs.writeFileSync(filePath, stripFileAccessTokens(markdownText, { ownHosts: [req.get('host')] }), 'utf8');
            recordAcademicAudit(req, matchedAdmin, 'content_material_updated', { courseId, className: studentClass, key, scope }, null, { affectedClasses });
            db.save();
            const resolved = courseId ? effectiveStructure(courseId, studentClass) : null;
            res.json({ success: true, key, scope, affectedClasses, structure: resolved?.structure });
        } catch (e) {
            // Disco cheio, arquivo preso por outro programa ou pasta no lugar do .md: o
            // professor recebe o código do erro e o stack fica no crash.log (ENG-04).
            return sendInternalError(e, req, res, 'Falha ao gravar arquivo no disco.');
        }
    });
});

// Criar nova apostila e unidade
router.post('/api/admin/material/create', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { courseId, moduleId, unitName } = req.body;
        const studentClass = String(req.body.studentClass || '').trim();
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        if (!courseId || !moduleId || !unitName) {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }

        const courses = db.memory.courses || [];
        const course = courses.find(c => c.id === courseId);
        if (!course) {
            return res.status(404).json({ error: 'Curso não encontrado.' });
        }

        const resolved = effectiveStructure(courseId, scope === 'class' ? studentClass : '');
        if (scope === 'class' && !resolved?.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
        const structure = resolved?.structure || course.structure || [];
        const targetModule = structure.find((m, index) => String(m.id || m.key || m.name || index) === String(moduleId));
        if (!targetModule) {
            return res.status(404).json({ error: 'Módulo não encontrado.' });
        }

        // Calcula o próximo index da unidade
        const nextId = ((targetModule.units || targetModule.items || []).length + 1).toString();
        const cleanModuleId = moduleId.replace(/[^a-zA-Z0-9]/g, '');
        const keyBase = `${cleanModuleId}_${nextId}`;
        const apostilaKey = scope === 'class' ? uniqueVariantKey(`Apostila_${keyBase}`, courseId, studentClass) : `Apostila_${keyBase}`;
        const avaliacaoKey = scope === 'class' ? uniqueVariantKey(`Avaliacao_${keyBase}`, courseId, studentClass) : `Avaliacao_${keyBase}`;

        // Cria arquivos em disco e no BD
        const mdPath = path.join(runtimePaths.CONTENT_DIR, `${apostilaKey}.md`);
        const defaultMd = `# 📘 ${unitName}\n\nEscreva o conteúdo da sua nova unidade aqui...\n`;
        
        try {
            fs.writeFileSync(mdPath, defaultMd, 'utf8');
            
            // Cria avaliação em branco na memória
            db.memory.evaluations[avaliacaoKey] = {
                key: avaliacaoKey,
                title: `Avaliação: ${unitName}`,
                theme: unitName,
                rubric: "## Parte 2: Boss Fight\n\nDescreva critérios de avaliação aqui...\n",
                questions: []
            };

            const unit = {
                id: nextId,
                name: unitName,
                apostilaKey,
                avaliacaoKey,
                files: []
            };

            if (scope === 'class') {
                addExtraUnit({ courseId, className: studentClass, moduleId, unit });
            } else {
                const baseModule = (course.structure || []).find((m, index) => String(m.id || m.key || m.name || index) === String(moduleId));
                if (!Array.isArray(baseModule.units)) baseModule.units = Array.isArray(baseModule.items) ? baseModule.items : [];
                baseModule.units.push(unit);
            }

            db.memory.courses = courses;
            const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_unit_created', { courseId, className: studentClass, moduleId, scope }, null, { unit, affectedClasses });
            db.save();
            res.json({ success: true, apostilaKey, avaliacaoKey, scope, affectedClasses, structure: effectiveStructure(courseId, studentClass)?.structure || structure });
        } catch(e) {
            return sendInternalError(e, req, res, 'Falha ao criar arquivos no servidor.');
        }
    });
});

// Avaliação estruturada: título, tema, rubrica e as questões pelo modelo único da
// questão (utils/questionModel.js, D3 do P3): tipos, pontos, explicação e rubrica.
function normalizeEvaluationPayload(payload) {
    const title = String(payload?.title || '').trim();
    if (!title) throw Object.assign(new Error('Título da avaliação é obrigatório.'), { status: 400 });
    const questions = normalizeEvaluationQuestions(payload.questions);
    return {
        title,
        theme: String(payload.theme || '').trim(),
        rubric: String(payload.rubric || '').trim(),
        questions,
    };
}

router.post('/api/admin/evaluation', ADMIN_SCHEMAS.evaluation, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.body.courseId || '').trim();
        const moduleId = String(req.body.moduleId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const course = (db.memory.courses || []).find(item => item.id === courseId);
        if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
        const resolved = effectiveStructure(courseId, scope === 'class' ? studentClass : '');
        if (scope === 'class' && !resolved?.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
        const module = (resolved?.structure || course.structure || []).find((item, index) => String(item.id || item.key || item.name || index) === moduleId);
        if (!module) return res.status(404).json({ error: 'Módulo não encontrado.' });
        let normalized;
        try { normalized = normalizeEvaluationPayload(req.body); }
        catch (error) { return sendRouteError(error, req, res); }
        const slug = normalized.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 48) || 'Nova';
        let key = `Avaliacao_${slug}_${Date.now().toString(36)}`;
        while (db.memory.evaluations[key]) key += '_2';
        const now = new Date().toISOString();
        const evaluation = { key, ...normalized, revision: 1, createdAt: now, updatedAt: now };
        db.memory.evaluations[key] = evaluation;
        const units = Array.isArray(module.units) ? module.units : (Array.isArray(module.items) ? module.items : []);
        const nextId = String(Math.max(0, ...units.map(item => Number(item.id) || 0)) + 1);
        const unit = { id: nextId, name: normalized.title, avaliacaoKey: key, files: [] };
        if (scope === 'class') {
            addExtraUnit({ courseId, className: studentClass, moduleId, unit });
        } else {
            const baseModule = (course.structure || []).find((item, index) => String(item.id || item.key || item.name || index) === moduleId);
            if (!baseModule) return res.status(404).json({ error: 'Módulo não encontrado no modelo do curso.' });
            if (!Array.isArray(baseModule.units)) baseModule.units = Array.isArray(baseModule.items) ? baseModule.items : [];
            baseModule.units.push(unit);
        }
        const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
        recordAcademicAudit(req, matchedAdmin, 'content_evaluation_created', { courseId, className: studentClass, moduleId, key, scope }, null, { affectedClasses });
        db.save();
        res.status(201).json({ success: true, key, evaluation, scope, affectedClasses, structure: effectiveStructure(courseId, studentClass)?.structure || course.structure });
    });
});

router.get('/api/admin/evaluation/:key', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { key } = req.params;
        if (!adminCanAccessItem(matchedAdmin, key)) return res.status(403).json({ error: 'Recurso não autorizado.' });
        let evaluation = db.memory.evaluations[key];
        // Avisos da leitura do .md (alternativa, gabarito ou questão fora de a-e): voltam a
        // cada abertura enquanto a prova é a que saiu do arquivo, inclusive quando outra
        // tela (lançamento de nota, prova do aluno) ou o boot a gravou primeiro. Ao salvar
        // no editor (revision), o professor já revisou e o aviso some. Não ficam gravados.
        // importWarningsFor só usa os avisos do arquivo quando a avaliação gravada é a
        // que o arquivo dá hoje; senão o aviso sai da própria avaliação gravada (e) colada
        // na d) por uma versão anterior), nunca de um .md que não é o dela.
        let avisos = [];
        const mdPath = path.join(runtimePaths.CONTENT_DIR, `${key}.md`);
        const fromMarkdownFile = /^[A-Za-z0-9_-]+$/.test(key) && fs.existsSync(mdPath);

        if (!evaluation && fromMarkdownFile) {
            // Tenta carregar e migrar se houver arquivo .md legando em disco
            try {
                const mdContent = fs.readFileSync(mdPath, 'utf8');
                const parsed = parseEvaluationMarkdownWithWarnings(mdContent, key);
                evaluation = parsed.evaluation;
                avisos = parsed.avisos;
                if (evaluation) {
                    db.memory.evaluations[key] = evaluation;
                    db.save({ only: ['evaluations'] });
                }
            } catch(e) {}
        } else if (evaluation && !evaluation.revision && !evaluation.updatedAt) {
            let mdContent = '';
            if (fromMarkdownFile) {
                try { mdContent = fs.readFileSync(mdPath, 'utf8'); } catch (e) {}
            }
            avisos = importWarningsFor(evaluation, mdContent, key);
        }

        if (!evaluation) {
            return res.status(404).json({ error: 'Avaliação não encontrada.' });
        }
        res.json(avisos.length ? { ...evaluation, avisosImportacao: avisos } : evaluation);
    });
});

// Salvar avaliação estruturada
router.put('/api/admin/evaluation/:key', ADMIN_SCHEMAS.evaluation, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const requestedKey = req.params.key;
        const evaluationData = req.body;
        const courseId = String(evaluationData.courseId || '').trim();
        const studentClass = String(evaluationData.studentClass || '').trim();
        const scope = evaluationData.scope === 'class' ? 'class' : 'course';
        if ((courseId && !adminCanAccessCourse(matchedAdmin, courseId)) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) || !adminCanAccessItem(matchedAdmin, requestedKey)) return res.status(403).json({ error: 'Contexto ou recurso não autorizado.' });
        let key = requestedKey;
        let baseKey = requestedKey;
        let affectedClasses = [];
        if (courseId) {
            if (scope === 'class') {
                try {
                    const forked = forkEvaluation({ courseId, className: studentClass, key: requestedKey });
                    key = forked.key;
                    baseKey = forked.baseKey || requestedKey;
                    affectedClasses = [studentClass];
                    ensureOverrides(findContentClass(courseId, studentClass)).unitNames[baseKey] = String(evaluationData.title || '').trim();
                } catch (error) {
                    return sendRouteError(error, req, res);
                }
            } else {
                baseKey = resolveBaseKey(courseId, studentClass, 'evaluations', requestedKey);
                key = baseKey;
                affectedClasses = contentCourseClasses(courseId).map(cls => cls.name);
                resetOverridesForCourseItem(courseId, 'evaluations', baseKey);
            }
        }
        let normalized;
        try { normalized = normalizeEvaluationPayload(evaluationData); }
        catch (error) { return sendRouteError(error, req, res); }

        // Backup
        if (db.memory.evaluations[key]) {
            makeBackup(key, JSON.stringify(db.memory.evaluations[key], null, 2), true);
        }

        const previous = db.memory.evaluations[key] || {};
        const now = new Date().toISOString();
        db.memory.evaluations[key] = {
            ...previous,
            key,
            ...normalized,
            revision: Number(previous.revision || 0) + 1,
            createdAt: previous.createdAt || now,
            updatedAt: now,
            revisionHistory: [...(previous.revisionHistory || []).slice(-19), {
                revision: Number(previous.revision || 0) || 1,
                savedAt: previous.updatedAt || previous.createdAt || now,
                title: previous.title || normalized.title,
                questionCount: Array.isArray(previous.questions) ? previous.questions.length : 0,
            }],
        };
        (db.memory.courses || []).forEach(course => {
            if (courseId && String(course.id) !== courseId) return;
            (course.structure || []).forEach(module => {
                const units = Array.isArray(module.units) ? module.units : (Array.isArray(module.items) ? module.items : []);
                units.forEach(unit => {
                    if (unit.avaliacaoKey === key || (scope === 'course' && unit.avaliacaoKey === baseKey)) unit.name = normalized.title;
                });
            });
        });
        if (courseId && scope === 'class') {
            const overrides = ensureOverrides(findContentClass(courseId, studentClass));
            overrides.extraUnits.forEach(extra => {
                if (extra.unit?.avaliacaoKey === key || extra.unit?.avaliacaoKey === requestedKey) extra.unit.name = normalized.title;
            });
        }
        recordAcademicAudit(req, matchedAdmin, 'content_evaluation_updated', { courseId, className: studentClass, key, sourceKey: requestedKey, scope }, null, { affectedClasses });
        db.save();
        res.json({ success: true, key, scope, affectedClasses, evaluation: db.memory.evaluations[key], structure: courseId ? effectiveStructure(courseId, studentClass)?.structure : undefined });
    });
});

// Duplicar avaliação (Prova 2 a partir da Prova 1)
router.post('/api/admin/evaluation/duplicate', (req, res) => {
    validateAdmin(req, res, () => {
        const { sourceKey, targetKey, targetTitle } = req.body;
        if (!sourceKey || !targetKey || !targetTitle) {
            return res.status(400).json({ error: 'Dados incompletos para duplicação.' });
        }

        const sourceEval = db.memory.evaluations[sourceKey];
        if (!sourceEval) {
            return res.status(404).json({ error: 'Avaliação de origem não encontrada.' });
        }

        // Deep copy questions
        const clonedQuestions = JSON.parse(JSON.stringify(sourceEval.questions));

        db.memory.evaluations[targetKey] = {
            key: targetKey,
            title: targetTitle,
            theme: sourceEval.theme,
            rubric: sourceEval.rubric,
            questions: clonedQuestions
        };

        db.save();
        res.json({ success: true, targetKey });
    });
});

// ----------------------------------------------------
// UPLOADS DE MATERIAIS
// ----------------------------------------------------

const multer = require('multer');
const uploadDir = runtimePaths.UPLOADS_DIR;
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});
function uploadForRequest() {
    const maxSizeMb = Number(settingsUtil.getSettings().upload.maxSizeMb || 50);
    return multer({
        storage,
        limits: { fileSize: maxSizeMb * 1024 * 1024, files: 1, fields: 30 },
        fileFilter: (req, file, cb) => {
            if (isBlockedUploadName(file.originalname)) return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname));
            cb(null, true);
        }
    });
}

// Mensagem do envio recusado em português (o multer responde em inglês: "Unexpected
// field", "File too large"). O tipo bloqueado (.exe, .bat...) chega como LIMIT_UNEXPECTED_FILE.
const UPLOAD_ERROR_MESSAGES = {
    LIMIT_UNEXPECTED_FILE: 'tipo de arquivo não permitido.',
    LIMIT_FILE_SIZE: 'arquivo maior que o limite de envio.',
    LIMIT_FILE_COUNT: 'envie um arquivo por vez.',
    LIMIT_PART_COUNT: 'envio com partes demais.',
    LIMIT_FIELD_COUNT: 'envio com campos demais.',
    LIMIT_FIELD_KEY: 'nome de campo grande demais.',
    LIMIT_FIELD_VALUE: 'campo grande demais.',
};
function uploadErrorMessage(err) {
    const detail = (err && UPLOAD_ERROR_MESSAGES[err.code]) || 'o arquivo não pôde ser recebido.';
    return `Erro no upload: ${detail}`;
}

// Erro do próprio envio: recusa do multer (tipo, tamanho, campos) ou formulário que o
// pedido estragou (cortado no meio, conexão caída, cabeçalho multipart inválido; as
// mensagens são as do busboy e do multer). O resto é falha do servidor ao gravar o
// arquivo recebido (disco cheio, pasta de envios sem permissão ou presa por outro
// programa no Windows).
const UPLOAD_REQUEST_ERROR = /^(Unexpected end of (form|file)|Malformed |Multipart: |Unsupported content type|Missing Content-Type|Request (aborted|closed|error)$|aborted$)/;
function isUploadRequestError(err) {
    if (!err) return false;
    if (err instanceof multer.MulterError || err.name === 'MulterError') return true;
    if (err.code === 'ECONNRESET' || err.code === 'ECONNABORTED') return true;
    return UPLOAD_REQUEST_ERROR.test(String(err.message || ''));
}

// Resposta ao erro do multer: o envio recusado responde 400 em português; a falha do
// disco responde o 500 com o código do erro e o stack no crash.log. Antes ela virava 400
// "Erro no upload: o arquivo não pôde ser recebido.", sem código e sem registro, e o
// professor e o suporte ficavam sem saber que o disco encheu (ENG-04).
function sendUploadError(err, req, res) {
    if (isUploadRequestError(err)) return res.status(400).json({ error: uploadErrorMessage(err) });
    return sendInternalError(err, req, res, 'Falha ao gravar no disco o arquivo enviado.');
}

// `discard`: apaga o arquivo recusado em vez de mandá-lo para a lixeira (arquivo de
// backup leva o banco inteiro e não pode reaparecer pela lixeira, SEG-X1).
function rejectInvalidUpload(req, res, { discard = false } = {}) {
    const result = validateUploadedFile(req.file);
    if (result.valid) return false;
    try {
        if (discard) fs.rmSync(req.file.path, { force: true });
        else fileStore.moveToTrash(req.file.path, { originalName: req.file.originalname });
    } catch (e) {}
    res.status(400).json({ error: result.reason });
    return true;
}

router.use(createAdminRecoveryRouter({ uploadForRequest, rejectInvalidUpload, uploadErrorMessage, isUploadRequestError, uploadDir }));
router.use(createAdminArchiveRouter({ studentClassNames }));
router.use(createAdminSystemRouter());
router.use(createAdminAccountsRouter());
router.use(createAdminExamConfigRouter());
// Saúde do servidor (/api/health, /api/admin/system/health) e a rota de controle do
// launcher (/api/system/control), H3c.
router.use(createSystemHealthRouter());
router.use(createAdminAuditRouter());
router.use(createAdminPrivacyRouter());
router.use(createAdminStudentRecordsRouter());
router.use(createAdminCoursesRouter());
// Rotas novas da fase 3 (ordem_no_createApp do plano), depois do router de cursos, nesta
// ordem: calendário acadêmico (P2), correção do professor (P3-S4a), banco de questões
// (P3-S9a), tarefas com envio de arquivo (P1-b e P1-d), diário de classe (P4-S7),
// relatórios (P4-S9), certificados (P4-S11), importar alunos (P4-S6) e notas (P4-S15),
// pacote de curso (P4-S14), grupos de alunos (P5-S4), pré-visualização como aluno
// (P5-S6a), conversas com os alunos (P5-S7a) e aviso ao responsável (P5-S8).
// test/backend/admin-router-order.test.js confere a ordem e que nenhum caminho dos
// routers novos é engolido por uma rota declarada antes.
router.use(createAdminAcademicRouter());
router.use(createAdminCorrectionsRouter());
router.use(createAdminQuestionBankRouter());
router.use(createAdminAssignmentsRouter());
// Diário de classe (P4-S7): conteúdo de cada aula do dia, na Chamada.
router.use(createAdminDiaryRouter());
// Central de relatórios (P4-S9): catálogo, tela, CSV, XLSX e impressão.
router.use(createAdminReportsRouter());
// Certificados (B16 / P4-S11): lista da turma, emitir, lote, cancelar e documento.
router.use(certificateRoutes.createAdminCertificatesRouter());
// Importar alunos por planilha (C20 / P4-S6): modelo, simular e confirmar.
router.use(createAdminStudentImportRouter({ uploadErrorMessage, isUploadRequestError }));
// Importar notas de uma avaliação por planilha (C21 / P4-S15): lista da turma, simular e
// confirmar, com a mesma conferência e o mesmo registro do lançamento manual.
router.use(createAdminGradeImportRouter({
    uploadErrorMessage,
    isUploadRequestError,
    gradeLaunch: { loadExamQuestions: loadManualExamQuestions, launchExamForClass, previousLaunchAttempts, newLaunchedSubmission },
}));
// Pacote de curso (P4-S14): exportar e importar entre instalações.
router.use(createAdminCoursePackageRouter({ uploadErrorMessage, isUploadRequestError }));
router.use(createAdminGroupsRouter());
router.use(createAdminPreviewRouter());
router.use(createAdminMessagesRouter());
// Aviso ao responsável e registro do contato (fase 3, B19 / P5-S8).
router.use(createAdminGuardiansRouter());


// Upload de comprovante/atestado de justificativa (PDF ou imagem)
router.post('/api/admin/attendance/justification-upload', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        uploadForRequest().single('file')(req, res, guarded(req, res, async (err) => {
            if (err) return sendUploadError(err, req, res);
            if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
            if (rejectInvalidUpload(req, res)) return;
            const requestedCourseId = String(req.body.courseId || '').trim();
            const requestedClass = String(req.body.studentClass || '').trim();
            const requestedScope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, requestedCourseId) || (requestedScope === 'class' && !adminCanAccessClass(matchedAdmin, requestedClass, requestedCourseId))) {
                try { fileStore.moveToTrash(path.join(uploadDir, req.file.filename)); } catch (error) {}
                return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            }
            const tempPath = path.join(uploadDir, req.file.filename);
            const ext = path.extname(req.file.originalname).toLowerCase();
            if (!['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Envie um PDF ou imagem (jpg, png, webp).' }); }
            const email = String(req.body.studentEmail || '').trim().toLowerCase();
            const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
            if (!student) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Aluno não informado.' }); }
            if (!adminCanAccessStudent(matchedAdmin, student)) { fileStore.moveToTrash(tempPath); return res.status(403).json({ error: 'Aluno fora do seu escopo.' }); }
            const _stA = settingsUtil.getSettings();
            if (req.file.size > _stA.upload.maxSizeMb * 1024 * 1024) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Arquivo excede o limite de ' + _stA.upload.maxSizeMb + ' MB.' }); }
            const rel = fileStore.storeStudentFile(student, 'atestados', req.file.originalname, tempPath);
            res.json({ success: true, file: rel, name: req.file.originalname });
        }));
    });
});

// Download autenticado de documento do aluno (só instrutor no escopo).
router.get('/api/admin/attendance/justification-file', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const email = String(req.query.studentEmail || '').trim().toLowerCase();
        const file = String(req.query.file || '');
        const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
        if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Fora do seu escopo.' });
        if (!fileStore.isInsideStudents(file)) return res.status(400).json({ error: 'Caminho inválido.' });
        const target = path.resolve(fileStore.absFromData(file));
        // Só dentro da pasta do aluno ou da pasta de um cadastro mesclado nele (C22: a
        // presença do que saiu passou para o que ficou com o comprovante na pasta do
        // outro). Citar o caminho num registro de presença não basta: justificativa.arquivo
        // vem de quem grava a chamada (POST /attendance/bulk) e abriria o atestado de um
        // aluno de outra turma (rodada 2 do C22).
        const owners = [student, ...mergedStudentsOf((db.memory.students || []).filter(Boolean), student)];
        const insideFolder = owners.some(owner => {
            const base = path.resolve(path.join(fileStore.ALUNOS_DIR, fileStore.studentFolderName(owner)));
            return target === base || target.startsWith(base + path.sep);
        });
        if (!insideFolder) return res.status(403).json({ error: 'Arquivo fora da pasta do aluno.' });
        if (!fs.existsSync(target)) return res.status(404).json({ error: 'Arquivo não encontrado.' });
        res.sendFile(target);
    });
});

// ===================== BIBLIOTECA DE MATERIAIS =====================
function _libFileType(ext) {
    ext = String(ext || '').toLowerCase();
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'].includes(ext)) return 'image';
    if (ext === '.pdf') return 'pdf';
    if (['.mp4', '.webm', '.mov', '.avi', '.mkv'].includes(ext)) return 'video';
    if (['.zip', '.rar', '.7z'].includes(ext)) return 'zip';
    if (['.doc', '.docx', '.odt'].includes(ext)) return 'doc';
    if (['.xls', '.xlsx', '.csv'].includes(ext)) return 'sheet';
    return 'other';
}
// Rastreabilidade: onde um material esta sendo usado (varre apostilas .md por filename/url).
function _libUsage(entry) {
    const used = [];
    try {
        const contentDir = runtimePaths.CONTENT_DIR;
        const n1 = entry.filename || '';
        const n2 = entry.url || '';
        fs.readdirSync(contentDir).filter(f => f.endsWith('.md')).forEach(f => {
            try {
                const txt = fs.readFileSync(path.join(contentDir, f), 'utf8');
                if ((n1 && txt.includes(n1)) || (n2 && txt.includes(n2))) used.push(f.replace(/\.md$/, ''));
            } catch (e) {}
        });
    } catch (e) {}
    return used;
}

function effectiveLibraryEntries(courseId, studentClass) {
    const entries = (db.memory.library || []).filter(entry => String(entry.courseId || '') === String(courseId || ''));
    if (!studentClass) return entries.filter(entry => !entry.hidden);
    const classEntries = entries.filter(entry => String(entry.studentClass || '') === String(studentClass));
    const replaced = new Set(classEntries.map(entry => entry.sourceLibraryId).filter(Boolean));
    return [
        ...entries.filter(entry => !entry.studentClass && !replaced.has(entry.id) && !entry.hidden),
        ...classEntries.filter(entry => !entry.hidden),
    ];
}

router.get('/api/admin/library', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const allowedCourses = adminAllowedCourseIds(matchedAdmin);
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        if (studentClass && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        const source = courseId ? effectiveLibraryEntries(courseId, studentClass) : (db.memory.library || []);
        const list = source
            .filter(entry => accountScopeKind(matchedAdmin) === 'tudo' || allowedCourses.has(entry.courseId))
            .slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const access = encodeURIComponent(String(req.get('x-admin-session') || ''));
        res.json(list.map(e => ({ ...e, url: e.kind === 'link' ? e.url : `${e.url}${e.url.includes('?') ? '&' : '?'}access=${access}`, usedIn: _libUsage(e) })));
    });
});

router.post('/api/admin/library/upload', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        uploadForRequest().single('file')(req, res, guarded(req, res, (err) => {
            if (err) return sendUploadError(err, req, res);
            if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
            if (rejectInvalidUpload(req, res)) return;
            const ext = path.extname(req.file.originalname).toLowerCase();
            const _st = settingsUtil.getSettings();
            // Envio recusado da biblioteca: na lixeira, fica visível para quem enviou.
            const refusedMeta = { deletedBy: matchedAdmin && matchedAdmin.email, originalName: req.file.originalname };
            if (req.file.size > _st.upload.maxSizeMb * 1024 * 1024) { fileStore.moveToTrash(path.join(uploadDir, req.file.filename), refusedMeta); return res.status(400).json({ error: 'Arquivo excede o limite de ' + _st.upload.maxSizeMb + ' MB.' }); }
            if (!_st.upload.allowedTypes.includes(settingsUtil.extCategory(ext))) { fileStore.moveToTrash(path.join(uploadDir, req.file.filename), refusedMeta); return res.status(400).json({ error: 'Tipo de arquivo não permitido nas configurações.' }); }
            let tags = [];
            try { tags = req.body.tags ? String(req.body.tags).split(',').map(t => t.trim()).filter(Boolean) : []; } catch (e) {}
            const entry = {
                id: 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                kind: 'file',
                courseId: String(req.body.courseId || ''),
                studentClass: req.body.scope === 'class' ? String(req.body.studentClass || '') : '',
                moduleId: String(req.body.moduleId || ''),
                name: req.body.name ? String(req.body.name).slice(0, 200) : req.file.originalname,
                originalName: req.file.originalname,
                filename: req.file.filename,
                url: '/uploads/' + req.file.filename,
                type: _libFileType(ext),
                ext,
                size: req.file.size || 0,
                description: req.body.description ? String(req.body.description).slice(0, 500) : '',
                tags,
                author: (matchedAdmin && matchedAdmin.email) || 'admin',
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            if (!Array.isArray(db.memory.library)) db.memory.library = [];
            db.memory.library.push(entry);
            const affectedClasses = entry.studentClass ? [entry.studentClass] : contentCourseClasses(entry.courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_library_created', { courseId: entry.courseId, className: entry.studentClass, id: entry.id, scope: entry.studentClass ? 'class' : 'course' }, null, { affectedClasses });
            db.save();
            res.json({ success: true, entry, affectedClasses });
        }));
    });
});

router.post('/api/admin/library/link', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { title, url, description, tags, courseId, moduleId } = req.body || {};
        const requestedClass = String(req.body.studentClass || '').trim();
        const requestedScope = req.body.scope === 'class' ? 'class' : 'course';
        if (!adminCanAccessCourse(matchedAdmin, courseId) || (requestedScope === 'class' && !adminCanAccessClass(matchedAdmin, requestedClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        if (!title || !url) return res.status(400).json({ error: 'Título e URL são obrigatórios.' });
        if (!/^https?:\/\//i.test(String(url))) return res.status(400).json({ error: 'A URL deve começar com http:// ou https://' });
        const isVideo = /youtube\.com|youtu\.be|vimeo\.com|\.mp4(\?|$)/i.test(url);
        let tg = [];
        try { tg = tags ? (Array.isArray(tags) ? tags : String(tags).split(',').map(t => t.trim()).filter(Boolean)) : []; } catch (e) {}
        const entry = {
            id: 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            kind: 'link',
            courseId: String(courseId || ''),
            studentClass: req.body.scope === 'class' ? String(req.body.studentClass || '') : '',
            moduleId: String(moduleId || ''),
            name: String(title).slice(0, 200),
            url: String(url).slice(0, 1000),
            type: isVideo ? 'video' : 'link',
            size: 0,
            description: description ? String(description).slice(0, 500) : '',
            tags: tg,
            author: (matchedAdmin && matchedAdmin.email) || 'admin',
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        if (!Array.isArray(db.memory.library)) db.memory.library = [];
        db.memory.library.push(entry);
        const affectedClasses = entry.studentClass ? [entry.studentClass] : contentCourseClasses(entry.courseId).map(cls => cls.name);
        recordAcademicAudit(req, matchedAdmin, 'content_library_created', { courseId: entry.courseId, className: entry.studentClass, id: entry.id, scope: entry.studentClass ? 'class' : 'course' }, null, { affectedClasses });
        db.save();
        res.json({ success: true, entry, affectedClasses });
    });
});

router.post('/api/admin/library/update', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id, name, description, tags } = req.body || {};
        const original = (db.memory.library || []).find(x => x.id === id);
        let e = original;
        if (!e) return res.status(404).json({ error: 'Material não encontrado.' });
        const courseId = String(req.body.courseId || original.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        if (!adminCanAccessCourse(matchedAdmin, courseId)) return res.status(403).json({ error: 'Curso não autorizado.' });
        if (scope === 'class') {
            if (!studentClass || !adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            if (String(original.studentClass || '') !== studentClass) {
                e = (db.memory.library || []).find(item => item.sourceLibraryId === original.id && String(item.studentClass || '') === studentClass);
                if (!e) {
                    e = { ...original, id: `lib_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, studentClass, sourceLibraryId: original.sourceLibraryId || original.id, createdAt: Date.now() };
                    db.memory.library.push(e);
                }
            }
        } else {
            const sourceId = original.sourceLibraryId || original.id;
            e = (db.memory.library || []).find(item => item.id === sourceId) || original;
            e.studentClass = '';
            e.hidden = false;
            db.memory.library = (db.memory.library || []).filter(item => item === e || item.sourceLibraryId !== sourceId);
        }
        if (req.body.moduleId !== undefined) e.moduleId = String(req.body.moduleId || '');
        if (req.body.url !== undefined && e.kind === 'link') {
            const u = String(req.body.url);
            if (/^https?:\/\//i.test(u)) { e.url = u.slice(0, 1000); e.type = /youtube\.com|youtu\.be|vimeo\.com|\.mp4(\?|$)/i.test(u) ? 'video' : 'link'; }
        }
        if (name !== undefined) e.name = String(name).slice(0, 200);
        if (description !== undefined) e.description = String(description).slice(0, 500);
        if (tags !== undefined) e.tags = Array.isArray(tags) ? tags : String(tags).split(',').map(t => t.trim()).filter(Boolean);
        e.updatedAt = Date.now();
        const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
        recordAcademicAudit(req, matchedAdmin, 'content_library_updated', { courseId, className: studentClass, id: e.id, sourceId: original.id, scope }, null, { affectedClasses });
        db.save();
        res.json({ success: true, entry: e, affectedClasses });
    });
});

router.post('/api/admin/library/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { id, force } = req.body || {};
        const e = (db.memory.library || []).find(x => x.id === id);
        if (!e) return res.status(404).json({ error: 'Material não encontrado.' });
        const usedIn = _libUsage(e);
        if (usedIn.length && !force) {
            return res.status(409).json({ error: 'Material em uso.', usedIn });
        }
        const courseId = String(req.body.courseId || e.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        const scope = req.body.scope === 'class' ? 'class' : 'course';
        if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
        if (scope === 'class' && String(e.studentClass || '') !== studentClass) {
            db.memory.library.push({
                id: `lib_hidden_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                courseId,
                studentClass,
                sourceLibraryId: e.sourceLibraryId || e.id,
                hidden: true,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            });
        } else if (scope === 'class') {
            db.memory.library = (db.memory.library || []).filter(x => x.id !== id);
            try { if (!e.sourceLibraryId && e.kind !== 'link' && e.filename) fileStore.moveToTrash(path.join(uploadDir, e.filename), { courseId, studentClass, deletedBy: matchedAdmin && matchedAdmin.email, originalName: e.name || e.originalName }); } catch (err) {}
        } else {
            const sourceId = e.sourceLibraryId || e.id;
            const base = (db.memory.library || []).find(item => item.id === sourceId) || e;
            db.memory.library = (db.memory.library || []).filter(item => item.id !== sourceId && item.sourceLibraryId !== sourceId);
            try { if (base.kind !== 'link' && base.filename) fileStore.moveToTrash(path.join(uploadDir, base.filename), { courseId: base.courseId || courseId, studentClass: base.studentClass || '', deletedBy: matchedAdmin && matchedAdmin.email, originalName: base.name || base.originalName }); } catch (err) {}
        }
        const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
        recordAcademicAudit(req, matchedAdmin, 'content_library_deleted', { courseId, className: studentClass, id, scope }, null, { affectedClasses });
        db.save();
        res.json({ success: true, removed: 1, affectedClasses });
    });
});



function forEachCourseUnit(callback) {
    const courses = db.memory.courses || [];
    courses.forEach(course => {
        (course.structure || []).forEach(mod => {
            (mod.units || []).forEach(unit => callback(unit, mod, course));
        });
    });

    // Compatibilidade com bases antigas que ainda usam courseStructure.
    (db.memory.courseStructure || []).forEach(mod => {
        (mod.units || []).forEach(unit => callback(unit, mod, null));
    });
}

function getFilesForApostila(key) {
    let files = [];
    forEachCourseUnit(unit => {
        if (unit.apostilaKey === key) {
            files = unit.files || [];
        }
    });
    return files;
}

router.post('/api/admin/upload', (req, res) => {
    validateAdmin(req, res, () => {
        uploadForRequest().single('file')(req, res, guarded(req, res, (err) => {
            if (err) return sendUploadError(err, req, res);
            if (!req.file) {
                return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
            }
            if (rejectInvalidUpload(req, res)) return;
            
            const { apostilaKey } = req.body;
            const originalname = req.file.originalname;
            const filename = req.file.filename;
            const relativePath = '/uploads/' + filename;
            const ext = path.extname(originalname).toLowerCase();
            let fileType = 'other';
            if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'].includes(ext)) {
                fileType = 'image';
            } else if (ext === '.pdf') {
                fileType = 'pdf';
            }
            
            let linked = false;
            forEachCourseUnit(u => {
                if (u.apostilaKey === apostilaKey) {
                    if (!u.files) u.files = [];
                    u.files.push({
                        id: 'f_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                        name: originalname,
                        path: relativePath,
                        type: fileType,
                        timestamp: new Date().toISOString()
                    });
                    linked = true;
                }
            });
            
            if (linked) {
                db.save();
                res.json({ success: true, files: getFilesForApostila(apostilaKey) });
            } else {
                res.status(404).json({ error: 'Apostila não encontrada.' });
            }
        }));
    });
});

router.post('/api/admin/upload-image', (req, res) => {
    validateAdmin(req, res, () => {
        uploadForRequest().single('image')(req, res, guarded(req, res, (err) => {
            if (err) return sendUploadError(err, req, res);
            if (!req.file) {
                return res.status(400).json({ error: 'Nenhuma imagem enviada.' });
            }
            if (rejectInvalidUpload(req, res)) return;
            if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(path.extname(req.file.originalname).toLowerCase())) {
                fileStore.moveToTrash(req.file.path);
                return res.status(400).json({ error: 'Envie uma imagem raster segura (JPG, PNG, GIF ou WebP).' });
            }
            const filename = req.file.filename;
            const relativePath = '/uploads/' + filename;
            
            res.json({ success: true, url: relativePath });
        }));
    });
});

router.post('/api/admin/material/link', (req, res) => {
    validateAdmin(req, res, () => {
        const { apostilaKey, name, url } = req.body;
        if (!apostilaKey || !name || !url) {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }
        
        let linked = false;
        forEachCourseUnit(u => {
            if (u.apostilaKey === apostilaKey) {
                if (!u.files) u.files = [];
                u.files.push({
                    id: 'l_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                    name,
                    path: url,
                    type: 'link',
                    timestamp: new Date().toISOString()
                });
                linked = true;
            }
        });
        
        if (linked) {
            db.save();
            res.json({ success: true, files: getFilesForApostila(apostilaKey) });
        } else {
            res.status(404).json({ error: 'Apostila não encontrada.' });
        }
    });
});

router.post('/api/admin/material/delete-file', (req, res) => {
    validateAdmin(req, res, () => {
        const { apostilaKey, fileId } = req.body;
        if (!apostilaKey || !fileId) {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }
        
        let removed = false;
        forEachCourseUnit(u => {
            if (u.apostilaKey === apostilaKey && u.files) {
                const beforeLength = u.files.length;
                u.files = u.files.filter(f => f.id !== fileId);
                if (u.files.length < beforeLength) {
                    removed = true;
                }
            }
        });
        
        if (removed) {
            db.save();
            res.json({ success: true, files: getFilesForApostila(apostilaKey) });
        } else {
            res.status(404).json({ error: 'Recurso não encontrado.' });
        }
    });
});

// Função de backup automático
function makeBackup(key, content, isJson = false) {
    const backupDir = runtimePaths.BACKUPS_DIR;
    if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const ext = isJson ? '.json' : '.md';
    const backupPath = path.join(backupDir, `${key}_${timestamp}${ext}.bak`);
    fs.writeFileSync(backupPath, content, 'utf8');
    // Ficam as 30 mais recentes de cada arquivo (H4b, CONF-11); antes eram ilimitadas.
    try { require('../utils/backupStore.js').pruneEditBackups(backupDir); } catch (e) { logError('retenção dos .bak', e); }
}


// ----------------------------------------------------
// ENDPOINTS DE CONTROLE E MONITORAMENTO DE PROVAS ONLINE
// ----------------------------------------------------

// 1. Inicia, pausa, retoma ou encerra um exame de uma turma
// Resposta do controle da prova para quem só acompanha (page.monitor sem page.exams, como
// o Professor auxiliar): a aplicação e a configuração sem as versões (gabarito). B1.
function _examControlView(matchedAdmin, payload) {
    if (canReadExamVersions(matchedAdmin)) return payload;
    const stripApplication = value => {
        if (!value || typeof value !== 'object') return value;
        const { versionSnapshots, questionReports, ...rest } = value;
        return rest;
    };
    return {
        ...payload,
        ...('application' in payload ? { application: stripApplication(payload.application) } : {}),
        ...('config' in payload ? { config: onlineExamConfigWithoutAnswerKeys(payload.config) } : {}),
    };
}

router.post('/api/admin/server-exam-control', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const { studentClass, courseId, examKey, applicationId } = req.body;
        const actionAliases = { start: 'running', pause: 'paused', resume: 'running', finish: 'finished', stop: 'finished' };
        const action = actionAliases[req.body.action] || req.body.action;
        if (!studentClass || !examKey || !action) {
            return res.status(400).json({ error: 'Parâmetros studentClass, examKey e action são obrigatórios.' });
        }

        const classes = db.memory.classes;
        const cls = findClassByNameAndCourse(classes, studentClass, courseId);
        if (!cls) {
            return res.status(404).json({ error: 'Turma não encontrada.' });
        }

        if (!cls.onlineExamConfigs) {
            cls.onlineExamConfigs = {};
        }

        if (!cls.onlineExamConfigs[examKey]) {
            cls.onlineExamConfigs[examKey] = {
                status: 'not_applied',
                startTime: null,
                durationMinutes: DEFAULT_ONLINE_DURATION_MINUTES,
                globalTimeAdjustment: 0,
                waitingRoomDuration: DEFAULT_WAITING_ROOM_MINUTES * 60,
                onlineActive: false
            };
        }

        const currentConfig = cls.onlineExamConfigs[examKey];
        const application = findExamApplication(db.memory.examApplications, applicationId || currentConfig.applicationId);
        if (applicationId && !application) {
            return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
        }
        // Turma encerrada (B10), como na rota control do Monitor: encerrar e cancelar passam;
        // abrir, retomar e pausar, não.
        const closesExam = application ? controlActionCloses(application, action) : (action === 'finished' || action === 'cancelled');
        if (!closesExam && !assertClassOpen(cls, { res, message: CLASS_CLOSED_EXAM_MESSAGE })) return;
        if (application) {
            // Encerrar ou cancelar uma aplicação em andamento pelo controle antigo segue a
            // mesma regra do Monitor: sem decisão sobre as respostas, nada é encerrado (AVA-04).
            // A transição é conferida antes; repetir o encerramento não muda nada.
            let plan;
            try {
                plan = planControlAction(db.memory, application, action);
            } catch (error) {
                return sendRouteError(error, req, res);
            }
            if (plan.unchanged) {
                if (plan.droppedLeftovers) db.save();
                return res.json(_examControlView(matchedAdmin, { success: true, unchanged: true, application: withoutSealedToken(application), config: currentConfig }));
            }
            if (plan.resolve) {
                try {
                    resolveInProgressAttempts(db.memory, {
                        application,
                        onlineConfig: currentConfig,
                        policy: req.body.inProgressPolicy,
                        actor: req.adminAccount?.email || 'Administrador',
                    });
                } catch (error) {
                    if (!error.requiresInProgressPolicy) throw error;
                    return res.status(409).json({ error: error.message, requiresInProgressPolicy: true, summary: error.summary });
                }
            }
            try {
                transitionExamApplication(application, action, {
                    actor: req.adminAccount?.email || 'Administrador',
                    waitingRoomDuration: req.body.waitingRoomDuration,
                    adjustmentSeconds: req.body.adjustmentSeconds,
                });
            } catch (error) {
                return sendRouteError(error, req, res);
            }
            cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, currentConfig);
            const active = ACTIVE_APPLICATION_STATUSES.has(application.status);
            if (!cls.releasedItems) cls.releasedItems = {};
            cls.releasedItems[examKey] = active;
            cls.activeExamKey = active ? examKey : (cls.activeExamKey === examKey ? null : cls.activeExamKey);
            cls.activeApplicationId = active ? application.id : (cls.activeApplicationId === application.id ? null : cls.activeApplicationId);
            // Encerrada, a aplicação não reabre mais entrega: as cópias das tentativas saem
            // (a gravação aqui já é completa).
            if (!active) dropReopenSnapshots(db.memory, application.id);
            db.save();
            return res.json(_examControlView(matchedAdmin, { success: true, application: withoutSealedToken(application), config: cls.onlineExamConfigs[examKey] }));
        }
        const actionStartsExam = action === 'running' || action === 'waiting';
        const hasPreparedSnapshot = currentConfig.activeHistoryId
            && Array.isArray(currentConfig.versionSnapshots)
            && currentConfig.versionSnapshots.length > 0;
        if (actionStartsExam && !hasPreparedSnapshot) {
            return res.status(400).json({
                error: 'Prepare a prova online a partir do histórico antes de iniciar pelo Monitor.'
            });
        }
        const previousStatus = currentConfig.status;
        const now = Date.now();
        if (action === 'adjust_waiting' && previousStatus !== 'waiting') {
            return res.status(409).json({ error: 'A prova não está em sala de espera.' });
        }
        currentConfig.status = action === 'adjust_waiting' ? 'waiting' : action;
        // NÃO altera updatedAt em ações de controle. updatedAt é a "versão de CONTEÚDO"
        // da prova; mudá-la ao pausar/iniciar/encerrar faz o aluno ver "O professor
        // atualizou a prova" e recarregar à toa (e pode até bloquear o envio). O status
        // já é propagado pelo próprio campo .status no polling do aluno.

        if (action === 'adjust_waiting') {
            const adjustmentSeconds = Number(req.body.adjustmentSeconds);
            if (!Number.isFinite(adjustmentSeconds)) {
                return res.status(400).json({ error: 'Ajuste de tempo inválido.' });
            }
            const currentStart = Number(currentConfig.startTime) || now;
            currentConfig.startTime = Math.max(now, currentStart + (adjustmentSeconds * 1000));
            const waitingStartedAt = Number(currentConfig.waitingRoomStartTimestamp) || now;
            currentConfig.waitingRoomStartTimestamp = waitingStartedAt;
            currentConfig.waitingRoomDuration = Math.max(0, Math.ceil((currentConfig.startTime - waitingStartedAt) / 1000));
        } else if (action === 'running') {
            currentConfig.onlineActive = true;
            if (!currentConfig.startTime || previousStatus === 'waiting' || currentConfig.startTime > now) {
                currentConfig.startTime = now;
            }
            currentConfig.waitingRoomStartTimestamp = null;
            cls.activeExamKey = examKey;
        } else if (action === 'waiting') {
            currentConfig.onlineActive = true;
            cls.activeExamKey = examKey;
            const waitSeconds = Number(req.body.waitingRoomDuration);
            currentConfig.waitingRoomDuration = Number.isFinite(waitSeconds) && waitSeconds >= 0
                ? waitSeconds
                : (Number.isFinite(Number(currentConfig.waitingRoomDuration))
                    ? Number(currentConfig.waitingRoomDuration)
                    : DEFAULT_WAITING_ROOM_MINUTES * 60);
            currentConfig.waitingRoomStartTimestamp = now;
            currentConfig.startTime = currentConfig.waitingRoomStartTimestamp + (currentConfig.waitingRoomDuration * 1000);
        } else if (action === 'paused') {
            currentConfig.onlineActive = true;
            cls.activeExamKey = examKey;
        } else if (action === 'finished') {
            currentConfig.onlineActive = false;
            cls.activeExamKey = null;
            currentConfig.waitingRoomStartTimestamp = null;
        } else if (action === 'not_applied' || action === 'prepared') {
            currentConfig.onlineActive = false;
            currentConfig.startTime = null;
            currentConfig.waitingRoomStartTimestamp = null;
            if (cls.activeExamKey === examKey) {
                cls.activeExamKey = null;
            }
        }

        db.save();
        res.json(_examControlView(matchedAdmin, { success: true, config: currentConfig }));
    });
});

// Retorno do "+N min" da turma: entregas do fim do tempo reabertas com o tempo extra
// (e quantas delas voltaram bloqueadas por perda de foco) e quem já tinha entregue e
// ficou sem ele (fim do tempo fora da janela ou nota publicada, e quem enviou por conta
// própria depois que o tempo dele tinha acabado).
// deliveredAtDeadlineTooShort: das entregas do fim do tempo que ficaram, quantas porque
// o tempo extra não cobre o tempo que já passou desde o fim; nextAttemptStarted: quem
// já tinha começado a tentativa seguinte (per_attempt com 2+ tentativas).
function classExtraTimeResult(reopened, deliveredAtDeadline = 0) {
    if (!reopened) return { success: true, reopenedAtDeadline: 0, reopenedLocked: 0, deliveredAtDeadline, deliveredAtDeadlineTooShort: 0, deliveredByStudent: 0, nextAttemptStarted: 0 };
    return {
        success: true,
        reopenedAtDeadline: reopened.reopened.length,
        reopenedLocked: reopened.reopenedLocked,
        deliveredAtDeadline: reopened.deadlineKept,
        deliveredAtDeadlineTooShort: reopened.extraTooShort,
        deliveredByStudent: reopened.manualKept,
        nextAttemptStarted: reopened.nextAttemptStarted,
    };
}

// Ajuste de tempo de um aluno no registro do monitoramento (P3-S8, D20), com o motivo
// opcional do diálogo. Sem tentativa aberta (attemptId null), o ajuste vale para a
// próxima tentativa dele e o texto diz isso.
function pushTimeAdjustedLog(application, email, attemptId, adjustmentMinutes, reason, { nextAttempt = false } = {}) {
    if (!Array.isArray(db.memory.proctoringLogs)) db.memory.proctoringLogs = [];
    db.memory.proctoringLogs.push({
        id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 9),
        studentEmail: email,
        studentClass: application.studentClass,
        courseId: application.courseId || null,
        examKey: application.examKey,
        applicationId: application.id,
        attemptId,
        timestamp: Date.now(),
        eventType: 'time_adjusted',
        details: `${adjustmentMinutes > 0 ? '+' : ''}${adjustmentMinutes} min pelo professor${nextAttempt ? ' (vale quando o aluno começar a prova)' : ''}${reason ? `: ${reason}` : ''}`,
    });
}

// 2. Adiciona ou subtrai minutos de um aluno específico ou de toda a turma
router.post('/api/admin/adjust-student-time', ADMIN_SCHEMAS.adjustStudentTime, (req, res) => {
    validateAdmin(req, res, (config, currentAdmin) => {
        const { studentClass, courseId, examKey, applicationId, targetEmail, adjustmentMinutes } = req.body;
        const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
        if (!studentClass || !examKey || typeof adjustmentMinutes !== 'number') {
            return res.status(400).json({ error: 'Campos obrigatórios ausentes ou inválidos.' });
        }

        const scopedClass = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        const application = findExamApplication(db.memory.examApplications, applicationId || scopedClass?.onlineExamConfigs?.[examKey]?.applicationId);
        if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
        // Turma encerrada (B10): o tempo a mais devolve entrega à prova (mexe em nota).
        if (!assertClassOpen(scopedClass, { res, message: CLASS_CLOSED_EXAM_MESSAGE })) return;
        // Tempo extra para um aluno nunca reabre tentativa vencida: ela é entregue (respostas
        // salvas) antes do ajuste. No ajuste da TURMA, quem foi entregue automaticamente no
        // fim do tempo há até 2 min volta para a prova com o tempo extra (reopenDeadlineDeliveries);
        // o professor fica sabendo quantos voltaram e quantos ficaram sem o extra.
        let deliveredAtDeadline = 0;
        let reopened = null;
        if (application) {
            const settled = settleExpiredAttempts(db.memory, {
                applicationId: application.id,
                studentEmail: targetEmail ? targetEmail.trim().toLowerCase() : null,
                graceMs: 0,
            });
            if (targetEmail && settled.finalized.length) {
                db.save();
                return res.status(409).json({
                    error: 'O tempo deste aluno já tinha terminado. A tentativa foi entregue automaticamente com as respostas salvas.',
                    attemptFinalized: true,
                });
            }
            deliveredAtDeadline = settled.finalized.length;
        }

        if (targetEmail) {
            const email = targetEmail.trim().toLowerCase();
            // Aluno que já entregou todas as tentativas: o ajuste não teria efeito nenhum.
            if (application && deliveredWithoutAttemptsLeft(db.memory, application, email)) {
                return res.status(409).json({
                    error: 'Este aluno já entregou a prova. O tempo extra não tem efeito.',
                    alreadyDelivered: true,
                });
            }
            const openAttempt = application
                ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
                : null;
            const key = openAttempt?.key || examStateKey({ studentEmail: email, examKey: examKey.trim() });
            if (application && !openAttempt) {
                // Ainda sem tentativa aberta: o ajuste fica na aplicação e entra na
                // tentativa quando ela for criada (sem estado avulso fora da aplicação).
                // Com tentativa aberta, ele vale só para ela: antes ia também para a
                // aplicação e a tentativa seguinte (2+ tentativas) já nascia com o extra.
                if (!application.studentAdjustments) application.studentAdjustments = {};
                application.studentAdjustments[email] = Number(application.studentAdjustments[email] || 0) + adjustmentMinutes;
                // O motivo não se perde: o registro diz que o ajuste vale quando ele começar
                // (A4, ajuste 1).
                pushTimeAdjustedLog(application, email, null, adjustmentMinutes, reason, { nextAttempt: true });
                db.save();
                return res.json({ success: true, appliesToNextAttempt: true });
            }
            if (!db.memory.studentExamState[key]) {
                db.memory.studentExamState[key] = {
                    studentEmail: email,
                    examKey: examKey.trim(),
                    answers: {},
                    timerRemaining: null,
                    assignedVersion: 'A',
                    individualTimeAdjustment: 0
                };
            }
            db.memory.studentExamState[key].individualTimeAdjustment += adjustmentMinutes;
            if (db.memory.studentExamState[key].timerRemaining !== null) {
                db.memory.studentExamState[key].timerRemaining += (adjustmentMinutes * 60);
            }
            // O ajuste de um aluno com a prova aberta fica no registro do monitoramento
            // (P3-S8, D20: o diálogo do tempo tem motivo opcional).
            if (application && openAttempt) {
                pushTimeAdjustedLog(application, email, openAttempt.state.attemptId || null, adjustmentMinutes, reason);
            }
        } else {
            const classes = db.memory.classes;
            const cls = findClassByNameAndCourse(classes, studentClass, courseId);
            if (!cls) {
                return res.status(404).json({ error: 'Turma não encontrada.' });
            }
            if (!cls.onlineExamConfigs) cls.onlineExamConfigs = {};
            if (!cls.onlineExamConfigs[examKey]) {
                cls.onlineExamConfigs[examKey] = {
                    status: 'not_applied',
                    startTime: null,
                    durationMinutes: DEFAULT_ONLINE_DURATION_MINUTES,
                    globalTimeAdjustment: 0,
                    waitingRoomDuration: DEFAULT_WAITING_ROOM_MINUTES * 60
                };
            }
            cls.onlineExamConfigs[examKey].globalTimeAdjustment += adjustmentMinutes;
            if (application) {
                application.globalTimeAdjustment = Number(application.globalTimeAdjustment || 0) + adjustmentMinutes;
                cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, cls.onlineExamConfigs[examKey]);
                if (adjustmentMinutes > 0) {
                    reopened = reopenDeadlineDeliveries(db.memory, application, { actor: req.adminAccount?.email || 'Administrador', extraMinutes: adjustmentMinutes });
                }
            }
        }

        db.save();
        res.json(targetEmail ? { success: true } : classExtraTimeResult(reopened, deliveredAtDeadline));
    });
});

// 3. Atribui uma versão específica de prova (A, B, C...) a um aluno em tempo real
router.post('/api/admin/assign-student-version', ADMIN_SCHEMAS.examStudent, (req, res) => {
    validateAdmin(req, res, () => {
        const { studentEmail, examKey, applicationId, version } = req.body;
        if (!studentEmail || !examKey || !version) {
            return res.status(400).json({ error: 'E-mail, exame e versão são obrigatórios.' });
        }

        const email = studentEmail.trim().toLowerCase();
        const application = findExamApplication(db.memory.examApplications, applicationId);
        if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
        const openAttempt = application
            ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
            : null;
        const key = openAttempt?.key || examStateKey({ studentEmail: email, examKey: examKey.trim() });
        if (application) {
            if (!application.studentVersions) application.studentVersions = {};
            application.studentVersions[email] = version.trim().toUpperCase();
            // Aluno que ainda não entrou: a tentativa nasce com esta versão
            // (createAttemptState lê studentVersions). Antes era gravado aqui um estado
            // avulso sem aplicação, que o sync adotava como tentativa antiga e zerava,
            // sorteando outra versão: a escolha do professor se perdia.
            if (!openAttempt) {
                db.save();
                return res.json({ success: true });
            }
            // Tentativa já aberta: a ordem das questões passa a ser a da versão nova
            // (recalculada no próximo sync), não a da versão sorteada antes. No sorteio por
            // aluno (P3-S11, D24) as questões sorteadas ficam: a versão nova só muda a ordem
            // das alternativas.
            if (!openAttempt.state.drawSeed) openAttempt.state.assignedQuestionNumbers = null;
        }
        if (!db.memory.studentExamState[key]) {
            db.memory.studentExamState[key] = {
                studentEmail: email,
                examKey: examKey.trim(),
                answers: {},
                timerRemaining: null,
                assignedVersion: 'A',
                individualTimeAdjustment: 0
            };
        }
        db.memory.studentExamState[key].assignedVersion = version.trim();
        db.memory.studentExamState[key].versionAssigned = true; // trava: o sorteio automático não sobrescreve a escolha manual
        db.save();
        res.json({ success: true });
    });
});

// 3.1. Desbloqueia a tela de um aluno travada por perda de foco
router.post('/api/admin/unlock-student-focus', ADMIN_SCHEMAS.examStudent, (req, res) => {
    validateAdmin(req, res, (config, currentAdmin) => {
        const { studentEmail, studentClass, courseId, examKey, applicationId } = req.body;
        if (!studentEmail || !examKey) {
            return res.status(400).json({ error: 'E-mail do aluno e prova são obrigatórios.' });
        }

        const email = studentEmail.trim().toLowerCase();
        const normalizedExamKey = examKey.trim();
        const scopedClass = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        const application = findExamApplication(db.memory.examApplications, applicationId || scopedClass?.onlineExamConfigs?.[normalizedExamKey]?.applicationId);
        if (applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
        const openAttempt = application
            ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail: email })
            : null;
        // Com aplicação, só a tentativa aberta do aluno é destravada. Sem tentativa (o
        // aluno já entregou, ou ainda não entrou) não há o que destravar: antes era
        // gravado um estado avulso, que o sync adotava como tentativa nova.
        const key = application
            ? openAttempt?.key || null
            : examStateKey({ studentEmail: email, examKey: normalizedExamKey });
        if (!key || !db.memory.studentExamState[key]) {
            return res.json({ success: true, unchanged: true, state: null });
        }

        db.memory.studentExamState[key].focusLocked = false;
        db.memory.studentExamState[key].focusUnlockedAt = Date.now();
        db.memory.studentExamState[key].focusUnlockedBy = currentAdmin ? currentAdmin.email : null;
        delete db.memory.studentExamState[key].pageExit;

        db.memory.proctoringLogs.push({
            id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 9),
            studentEmail: email,
            studentClass: studentClass ? studentClass.trim() : '',
            courseId: courseId || null,
            examKey: normalizedExamKey,
            applicationId: application?.id || null,
            attemptId: db.memory.studentExamState[key].attemptId || null,
            timestamp: Date.now(),
            eventType: 'focus_unlocked',
            details: `Tela desbloqueada pelo instrutor${currentAdmin && currentAdmin.email ? ` (${currentAdmin.email})` : ''}`
        });

        // Rota quente do Monitor (H1-c, DES-01): o estado destravado e o log novo.
        db.save({ only: ['studentExamState', 'proctoringLogs'] });
        const { localCopyKey, ...unlockedState } = db.memory.studentExamState[key];
        res.json({ success: true, state: unlockedState });
    });
});

// 4. Envia mensagem pop-up para a turma ou aluno individual
router.post('/api/admin/send-broadcast-message', (req, res) => {
    validateAdmin(req, res, () => {
        const { studentClass, courseId, examKey, applicationId, targetEmail, messageText } = req.body;
        if (!studentClass || !messageText) {
            return res.status(400).json({ error: 'Turma e texto da mensagem são obrigatórios.' });
        }

        const message = {
            id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 5),
            studentClass: studentClass.trim(),
            courseId: courseId || null,
            examKey: examKey || null,
            applicationId: applicationId || null,
            targetEmail: targetEmail ? targetEmail.trim().toLowerCase() : null,
            messageText: messageText.trim(),
            timestamp: Date.now(),
            createdAt: new Date().toISOString(),
            senderEmail: (req.adminAccount && req.adminAccount.email) || null,
            acknowledgedBy: [],
            deletedFor: [],
            adminDeleted: false,
            status: 'pending'
        };
        db.memory.broadcastMessages.push(message);

        // Rota quente do Monitor (H1-c, DES-01): só a mensagem nova.
        db.save({ only: ['broadcastMessages'] });
        res.json({ success: true, message });
    });
});

// Mensagem da turma (ou de um aluno dela) que a conta pode ver ou apagar (SEG-11): o
// professor só as das turmas dele; mensagem sem curso vale pela turma, quando o nome
// dela é único (adminCanAccessClass); com nome repetido em dois cursos, fica escondida.
function adminCanAccessMessage(account, message) {
    if (accountScopeKind(account) === 'tudo') return true;
    return !!message && adminCanAccessClass(account, message.studentClass, message.courseId);
}

router.get('/api/admin/message-history', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const studentClass = (req.query.studentClass || '').trim();
        const courseId = (req.query.courseId || '').trim();
        const examKey = (req.query.examKey || '').trim();
        const applicationId = (req.query.applicationId || '').trim();
        const targetEmail = (req.query.targetEmail || '').trim().toLowerCase();
        // Sem turma no pedido, o professor recebia as mensagens de todas as turmas,
        // inclusive as privadas para um aluno de outra turma.
        const messages = (db.memory.broadcastMessages || [])
            .filter(m => !m.adminDeleted)
            .filter(m => adminCanAccessMessage(matchedAdmin, m))
            .filter(m => !studentClass || String(m.studentClass || '').toLowerCase() === studentClass.toLowerCase())
            .filter(m => !courseId || !m.courseId || String(m.courseId) === courseId)
            .filter(m => !examKey || !m.examKey || String(m.examKey) === examKey)
            .filter(m => !applicationId || m.applicationId === applicationId)
            .filter(m => !targetEmail || !m.targetEmail || String(m.targetEmail).toLowerCase() === targetEmail)
            .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
            // Nome de quem recebeu a mensagem individual (C1 / P4-S3): o histórico do
            // Monitor mostra o aluno pelo nome, e o aluno sem e-mail aparece como 'sem
            // e-mail', nunca pelo endereço interno.
            .map(m => {
                if (!m.targetEmail) return m;
                const target = studentIdentity.findStudentByEmail(db.memory, m.targetEmail);
                const targetName = target ? ((target.nomeSocial && String(target.nomeSocial).trim()) || target.name || '') : '';
                return { ...m, targetName };
            });
        res.json({ success: true, messages });
    });
});

// Apagar do histórico do Monitor: uma mensagem (messageId) ou as de uma turma
// (studentClass, com curso, prova e aplicação opcionais). Sem nenhum dos dois, o corpo
// vazio apagava as mensagens de todas as turmas (SEG-11); agora é recusado para todos,
// inclusive o administrador. O professor nunca apaga mensagem fora das turmas dele.
router.post('/api/admin/message-history/delete', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const body = req.body || {};
        const text = value => (typeof value === 'string' ? value.trim() : '');
        const messageId = text(body.messageId);
        const studentClass = text(body.studentClass);
        const courseId = text(body.courseId);
        const examKey = text(body.examKey);
        const applicationId = text(body.applicationId);
        if (!messageId && !studentClass) {
            return res.status(400).json({ success: false, error: 'Informe a mensagem ou a turma.', field: 'studentClass' });
        }
        if (messageId) {
            const target = (db.memory.broadcastMessages || []).find(m => m && m.id === messageId);
            if (target && !adminCanAccessMessage(matchedAdmin, target)) {
                return res.status(403).json({ success: false, error: 'Você não tem acesso a esta mensagem.' });
            }
        }
        let count = 0;
        (db.memory.broadcastMessages || []).forEach(m => {
            if (!m) return;
            const match = messageId
                ? m.id === messageId
                : String(m.studentClass || '').toLowerCase() === studentClass.toLowerCase()
                    && (!courseId || !m.courseId || String(m.courseId) === courseId)
                    && (!examKey || !m.examKey || String(m.examKey) === examKey)
                    && (!applicationId || m.applicationId === applicationId)
                    && adminCanAccessMessage(matchedAdmin, m);
            if (match && !m.adminDeleted) {
                m.adminDeleted = true;
                m.adminDeletedAt = new Date().toISOString();
                count++;
            }
        });
        db.save();
        res.json({ success: true, deleted: count });
    });
});

// Alunos cuja tentativa em andamento foi desconsiderada no encerramento da aplicação:
// os listados na decisão (encerramentos desta versão) e as tentativas que versões
// antigas deixaram e o servidor registrou como desconsideradas (discardedAtFinish).
function discardedAttemptEmails(application) {
    const emails = new Set();
    [application.finishResolution, ...(Array.isArray(application.previousFinishResolutions) ? application.previousFinishResolutions : [])]
        .filter(resolution => resolution && resolution.policy === 'discard' && Array.isArray(resolution.discardedAttempts))
        .forEach(resolution => resolution.discardedAttempts.forEach(item => {
            if (item?.studentEmail) emails.add(String(item.studentEmail).trim().toLowerCase());
        }));
    Object.values(db.memory.studentExamState || {}).forEach(state => {
        if (state && state.applicationId === application.id && state.discardedAtFinish === true) {
            emails.add(String(state.studentEmail || '').trim().toLowerCase());
        }
    });
    return emails;
}

// 5. Retorna o status de monitoramento em tempo real de todos os estudantes
//    Cada linha leva só os MONITOR_ROW_LOG_LIMIT últimos eventos de foco (`logs`) e o total
//    (`logCount`): a resposta é consultada a cada 3 s e antes levava o histórico inteiro de
//    cada aluno (DES-04, DES-13).
const MONITOR_ROW_LOG_LIMIT = 10;
router.get('/api/admin/monitor-status/:class/:examKey', (req, res) => {
    validateAdmin(req, res, () => {
        const studentClass = req.params.class.trim();
        const examKey = req.params.examKey.trim();
        const courseId = req.query.courseId;
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
            || (db.memory.classes || []).find(c => c.name && c.name.toLowerCase() === studentClass.toLowerCase());
        const currentConfig = (cls && cls.onlineExamConfigs && cls.onlineExamConfigs[examKey]) || {};
        const application = findExamApplication(db.memory.examApplications, req.query.applicationId || currentConfig.applicationId);
        if (req.query.applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });
        // Mesma varredura do servidor: tentativa vencida há mais que o atraso normal vira entrega.
        if (application && settleExpiredAttempts(db.memory, { applicationId: application.id }).changed) db.save();
        const monitorNow = Date.now();
        // "Tempo esgotado: entrega automática em instantes" só existe com a aplicação em
        // andamento. Encerrada, quem teve a tentativa desconsiderada aparece assim, de
        // forma estável (inclusive as sobras de versões antigas).
        const applicationActive = !application || ACTIVE_APPLICATION_STATUSES.has(application.status);
        const discardedEmails = applicationActive ? new Set() : discardedAttemptEmails(application);

        // Um único aluno com a turma gravada em formato inesperado não pode derrubar o
        // Monitor de todas as turmas (DES-03): a leitura passa pelo helper normalizado.
        const monitorCourseId = String((cls && cls.courseId) || courseId || '').trim();
        const classStudents = (db.memory.students || []).filter(s => s && s.email && studentInClass(s, studentClass, monitorCourseId));

        const monitorMaxAttempts = normalizeMaxAttempts(application?.maxAttempts ?? currentConfig.maxAttempts);
        const perAttemptTimer = (application?.timerMode || currentConfig.timerMode) === 'per_attempt';

        // Entregas, logs de foco, tentativas e teclas lidos uma vez só e agrupados por
        // e-mail (DES-04), DEPOIS da varredura dos prazos acima. Antes cada aluno percorria
        // o histórico inteiro da escola.
        const activity = collectMonitorActivity(db.memory, { application, examKey, keystrokes: db.keystrokes });

        // Segunda chamada e lista escolhida (P3-S7): só quem está na lista aparece (quem
        // não está não é "ausente"); quem já tem tentativa ou entrega nela aparece sempre.
        const students = application && Array.isArray(application.participants)
            ? classStudents.filter(s => {
                const email = s.email.toLowerCase();
                return applicationParticipant(application, email)
                    || (activity.attemptsByEmail.get(email) || []).length > 0
                    || (activity.deliveriesByEmail.get(email) || []).length > 0;
            })
            : classStudents;

        const sharedIpEntries = [];
        const monitorList = students.map(s => {
            const email = s.email.toLowerCase();
            const openAttempt = application
                ? openAttemptFromEntries(activity.attemptsByEmail.get(email))
                : null;
            // Com aplicação, a linha lê só as tentativas dela: o estado avulso da interface
            // antiga (sem aplicação) vale apenas quando a prova não tem aplicação.
            const stateKey = openAttempt?.key || (application ? null : examStateKey({ studentEmail: email, examKey }));
            const state = openAttempt?.state || (stateKey ? db.memory.studentExamState[stateKey] : null) || {
                answers: {},
                timerRemaining: null,
                // Versão escolhida no Monitor para quem ainda não entrou (a tentativa nasce com ela).
                assignedVersion: application?.studentVersions?.[email] || 'A',
                individualTimeAdjustment: 0
            };

            const session = studentSessionByEmail(db.memory, email);
            const isOnline = isStudentSessionOnline(session);
            
            // Entregas do aluno nesta aplicação; a mais recente é a que o professor vê
            // quando ele não está fazendo outra tentativa.
            const deliveries = activity.deliveriesByEmail.get(email) || [];
            const latestDelivery = deliveries[0];
            // Tentativa ATUAL (maxAttempts > 1): quem entregou a tentativa 1 e já começou a
            // 2 aparece com a 2 (situação, progresso, tempo e trava), não como "Finalizou".
            const attemptInProgress = !!(openAttempt && Number(openAttempt.state.startedAt) > 0);
            // Começou uma tentativa nesta aplicação (a atual ou uma já entregue): é o que o
            // cartão "Iniciaram" conta (quem só está com o portal aberto não entra).
            const attemptStarted = attemptInProgress || deliveries.length > 0
                || (!application && Number(state.startedAt) > 0);
            const submission = attemptInProgress ? null : latestDelivery;
            const timing = application && state.startedAt && !submission
                ? attemptOverdueMs(state, application, monitorNow)
                : null;
            const deliveredAttempts = deliveries.filter(sub => sub.resultStatus !== 'invalidated').length;
            const attemptNumber = submission
                ? (Number(submission.attemptNumber) || deliveredAttempts || 1)
                : (Number(state.attemptNumber) || (openAttempt ? deliveredAttempts + 1 : null));

            const studentLogs = activity.logsByEmail.get(email) || [];
            // "Saiu da aba" e o histórico curto do foco são da tentativa atual quando o
            // aluno está em outra tentativa (os eventos das anteriores ficam na lista completa).
            const currentAttemptLogs = attemptInProgress && state.attemptId
                ? studentLogs.filter(l => !l.attemptId || l.attemptId === state.attemptId)
                : studentLogs;

            // Teclas pelos contadores do histórico de digitação (db.keystrokes.statsEntries),
            // sem percorrer as teclas: aluno e prova e, com aplicação, só as dela.
            const keystrokeStats = activity.keystrokesByEmail.get(monitorKeystrokeEmail(email));
            const keystrokeCount = keystrokeStats ? keystrokeStats.count : 0;
            const suspiciousCount = keystrokeStats ? keystrokeStats.suspicious : 0;
            const lastKeystrokeAt = keystrokeCount ? keystrokeStats.lastAt : null;

            let status = 'absent';
            if (submission) {
                status = 'finished';
            } else if (discardedEmails.has(email)) {
                status = 'discarded';
            } else if (applicationActive && timing && timing.overdueMs !== null && timing.overdueMs >= 0) {
                // Prazo esgotado: a entrega automática chega em instantes (navegador ou servidor).
                status = 'time_over';
            } else if (state.focusLocked === true) {
                status = 'focus_locked';
            } else if (isOnline) {
                const sortedLogs = [...currentAttemptLogs].sort((a, b) => b.timestamp - a.timestamp);
                const lastLog = sortedLogs[0];
                if (lastLog && ['tab_blur', 'exam_left'].includes(lastLog.eventType)) {
                    status = 'blur';
                } else {
                    status = 'online';
                }
            }
            let progress = '0/0';
            const evaluation = db.memory.evaluations[examKey];
            if (evaluation && evaluation.questions) {
                const snapshotCount = Array.isArray(currentConfig.versionSnapshots) && currentConfig.versionSnapshots[0] && Array.isArray(currentConfig.versionSnapshots[0].questions)
                    ? currentConfig.versionSnapshots[0].questions.length
                    : 0;
                // Sorteio por aluno (P3-S11): o total é o da tentativa dele.
                const drawnCount = state.drawSeed && Array.isArray(state.assignedQuestionNumbers) ? state.assignedQuestionNumbers.length : 0;
                const totalQuestions = drawnCount || Number(currentConfig.questionCount) || snapshotCount || evaluation.questions.length;
                // Entregue: quantas questões o aluno de fato respondeu (a entrega do fim do
                // tempo pode ter menos respostas que questões).
                const answeredQuestions = submission
                    ? (Number.isFinite(Number(submission.answeredCount)) && submission.answeredCount !== null
                        ? Number(submission.answeredCount)
                        : (Array.isArray(submission.gradedAnswers)
                            ? submission.gradedAnswers.filter(isAnswered).length
                            : 0))
                    : Object.keys(state.answers || {}).length;
                const questionsInAttempt = submission ? (Number(submission.totalCount) || totalQuestions) : totalQuestions;
                progress = `${answeredQuestions}/${questionsInAttempt}`;
            }

            let timerRemaining = state.timerRemaining;
            if (timing && timing.deadlineAt !== null) {
                // Prazo efetivo: durante a pausa da aplicação o tempo fica congelado.
                timerRemaining = Math.max(0, Math.ceil((timing.deadlineAt - monitorNow) / 1000));
            } else if (status !== 'finished' && Number(state.deadlineAt) > 0) {
                timerRemaining = Math.max(0, Math.ceil((Number(state.deadlineAt) - Date.now()) / 1000));
            } else if (
                timerRemaining === null
                && status !== 'finished'
                && currentConfig.onlineActive === true
                && currentConfig.startTime
                && Number(currentConfig.durationMinutes) > 0
            ) {
                if (application) {
                    // Cronômetro coletivo de quem ainda não começou: o tempo que a tentativa
                    // dele recebe ao começar agora (a mesma conta do servidor, com o "+N min"
                    // que espera por ele e o tempo de acessibilidade), congelado durante a
                    // pausa. Antes contava desde o início sem as pausas: com a aplicação
                    // pausada, só esse aluno aparecia com o tempo correndo.
                    const { deadlineAt } = attemptOverdueMs({
                        // Na sala de espera, a duração inteira (o início ainda não chegou).
                        startedAt: Math.min(Number(application.startsAt) || Number(currentConfig.startTime), monitorNow),
                        individualTimeAdjustment: openAttempt
                            ? Number(state.individualTimeAdjustment || 0)
                            : Number(application.studentAdjustments?.[email] || 0),
                        accessibilityExtraMinutes: accessibilityExtraMinutes(email, application.durationMinutes),
                    }, application, monitorNow);
                    timerRemaining = deadlineAt == null ? null : Math.max(0, Math.ceil((deadlineAt - monitorNow) / 1000));
                } else {
                    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - Number(currentConfig.startTime)) / 1000));
                    const totalSeconds = (Number(currentConfig.durationMinutes) * 60)
                        + (Number(currentConfig.globalTimeAdjustment || 0) * 60)
                        + (Number(state.individualTimeAdjustment || 0) * 60);
                    timerRemaining = Math.max(0, totalSeconds - elapsedSeconds);
                }
            }
            // Cronômetro por aluno: quem ainda não começou não tem tempo correndo. Antes
            // aparecia o tempo contado desde a abertura da aplicação, que entrava em "Menor
            // tempo restante" e chegava a 0:00 com alunos que ainda teriam o tempo inteiro.
            if (perAttemptTimer && status !== 'finished' && !(Number(state.startedAt) > 0)) timerRemaining = null;

            // Outro login e troca de IP na tentativa (P3-S13, D28): os selos da linha.
            const sessionEvents = sessionEventsSummary(currentAttemptLogs);
            // Quem entra na conta do IP repetido (D29): começou a prova e está nela agora.
            if (session && session.ip && attemptStarted && (attemptInProgress || isOnline)) {
                sharedIpEntries.push({ email: s.email, name: s.name || '', ip: session.ip });
            }

            return {
                email: s.email,
                name: s.name,
                ip: session ? session.ip : '',
                // "Entrou de outro aparelho às 10:42" e "Mudou de IP" (registros da tentativa).
                sessionReplacedAt: sessionEvents.sessionReplacedAt,
                sessionReplacedCount: sessionEvents.sessionReplacedCount,
                ipChangedAt: sessionEvents.ipChangedAt,
                ipChangeCount: sessionEvents.ipChangeCount,
                // IP e navegador de antes e de agora do mais recente de cada um (selo da linha).
                lastSessionReplaced: sessionEvents.lastSessionReplaced,
                lastIpChange: sessionEvents.lastIpChange,
                status,
                // Tentativa que a linha mostra ("tentativa N de M") e o limite do aluno (o da
                // aplicação mais as tentativas extras dele, D16).
                attemptNumber,
                maxAttempts: application ? effectiveMaxAttempts(application, email, currentConfig.maxAttempts) : monitorMaxAttempts,
                // Cadastro desligado (ou bloqueado): o Monitor não oferece tentativa extra.
                activeStudent: activeStudent(s),
                deliveredAttempts,
                attemptInProgress,
                attemptStarted,
                assignedVersion: (submission && submission.assignedVersion) || state.assignedVersion,
                timerRemaining,
                progress,
                focusLocked: state.focusLocked === true,
                focusLockedAt: state.focusLockedAt || null,
                focusLockReason: state.focusLockReason || '',
                applicationId: application?.id || null,
                attemptId: (submission ? submission.attemptId : state.attemptId) || state.attemptId || null,
                submissionSource: submission?.submissionSource || null,
                // Entregue pelo fechamento da agenda (P3-S12), não pelo professor.
                finishedBySchedule: submission?.finishedBySchedule === true,
                lateBySeconds: Number(submission?.lateBySeconds || 0),
                focusLockedAtDeadline: submission?.focusLockedAtDeadline === true,
                // Motivo da trava no fim do tempo ('session_replaced': outro aparelho, P3-S13).
                focusLockedAtDeadlineReason: submission?.focusLockedAtDeadline === true ? String(submission.focusLockReason || '') : '',
                recoveredAfterFinish: submission?.recoveredAfterFinish === true,
                // Reaberta pelo "+N min" da turma depois da entrega do fim do tempo (tentativa
                // em andamento ou a entrega que veio dela) e entrega do fim do tempo que voltou
                // porque o tempo extra foi desconsiderado no encerramento.
                reopenedAt: submission
                    ? (submission.reopenedAt || null)
                    : (Number(state.reopenedAt) > 0 ? new Date(Number(state.reopenedAt)).toISOString() : null),
                restoredAfterDiscard: !!submission?.restoredAfterDiscard,
                // Ações por aluno do Monitor (P3-S8): a reabertura foi do professor (e não do
                // "+N min" da turma), e a entrega mostrada pode voltar para a prova (a rota
                // attempt-action confere de novo, inclusive o tempo que faltava).
                reopenedByInstructor: submission
                    ? (Array.isArray(submission.reopenedFrom) && submission.reopenedFrom.length > 0 && submission.reopenedFrom[submission.reopenedFrom.length - 1]?.byInstructor === true)
                    : state.reopenedByInstructor === true,
                canReopen: !!(application && applicationActive && submission
                    && submission.gradePublished !== true
                    && !integrityDecision(submission)
                    && !['archived', 'invalidated'].includes(submission.resultStatus)
                    && submission.reopenableState && submission.reopenableState.startedAt),
                // Anulação por integridade (P3-S4a): a decisão da entrega mostrada ('zero',
                // 'desconsiderar' ou null) e o que o menu do aluno oferece (anular a prova em
                // andamento ou a última entrega; desfazer quando alguma entrega está anulada).
                integrity: submission ? integrityDecision(submission) : null,
                canInvalidate: !!(application && application.status !== 'cancelled'
                    && (attemptInProgress || (latestDelivery && !integrityDecision(latestDelivery)))),
                canUndoInvalidation: !!(application && deliveries.some(delivery => integrityDecision(delivery))),
                // Aparelho sem tela cheia (iPhone): a prova abriu sem exigi-la (UXA-02).
                fullscreenUnsupported: currentAttemptLogs.some(log => log.eventType === 'fullscreen_unsupported'),
                // Só os últimos eventos de foco (a linha mostra os 2 últimos); o histórico
                // completo vem com a digitação ao vivo (exam-keystrokes, `logs`). logCount
                // diz quantos há. O status 'blur' e o fullscreenUnsupported acima já foram
                // calculados sobre a lista completa.
                logs: studentLogs.slice(-MONITOR_ROW_LOG_LIMIT),
                logCount: studentLogs.length,
                keystrokeCount,
                suspiciousCount,
                lastKeystrokeAt
            };
        });

        // IP repetido (D29): "mesmo IP de Fulano" só com 2 ou 3 alunos no mesmo IP e pelo
        // menos 5 IPs diferentes; com quase todos num IP só (NAT, proxy), nada é destacado e
        // cada linha leva networkSharedIp para o Monitor avisar uma vez.
        const sharedIp = sharedIpSummary(sharedIpEntries);
        monitorList.forEach(row => {
            row.sameIpAs = sharedIp.sameIpAs.get(String(row.email || '').toLowerCase()) || [];
            row.networkSharedIp = sharedIp.networkSharedIp;
        });

        res.json(monitorList);
    });
});

// 5b. Retorna a prova corrente de UM aluno com respostas + gabarito (correção ao vivo).
// Funciona tanto para prova em andamento (state.answers) quanto finalizada (submission.gradedAnswers).
router.get('/api/admin/monitor-review/:class/:examKey', (req, res) => {
    validateAdmin(req, res, () => {
        const studentClass = req.params.class.trim();
        const examKey = req.params.examKey.trim();
        const courseId = req.query.courseId;
        const studentEmail = String(req.query.studentEmail || '').trim().toLowerCase();
        // A revisão mostra as respostas do aluno com o gabarito e o acerto de cada questão:
        // é nota. Quem acompanha a prova sem ler nota (Professor auxiliar, page.monitor sem
        // page.results nem reports.view) recebe 403 grades_hidden; a lista do Monitor
        // (monitor-status) continua com ele.
        if (!canReadStudentGrades(req.adminAccount)) {
            return res.status(403).json({ code: 'grades_hidden', error: 'Sua conta acompanha a prova, mas não vê as respostas corrigidas, o gabarito nem a nota do aluno.' });
        }
        if (!studentEmail) return res.status(400).json({ error: 'studentEmail é obrigatório.' });

        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
            || (db.memory.classes || []).find(c => c.name && c.name.toLowerCase() === studentClass.toLowerCase());
        const currentConfig = (cls && cls.onlineExamConfigs && cls.onlineExamConfigs[examKey]) || {};
        const application = findExamApplication(db.memory.examApplications, req.query.applicationId || currentConfig.applicationId);
        if (req.query.applicationId && !application) return res.status(404).json({ error: 'Aplicação de prova não encontrada.' });

        const student = db.memory.students.find(s => s.email && s.email.toLowerCase() === studentEmail);
        if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
        // Escopo do professor: além da turma da URL, o aluno pedido precisa estar nas turmas dele.
        if (!adminCanAccessStudent(req.adminAccount, student) || (cls && !adminCanAccessClass(req.adminAccount, cls.name, cls.courseId))) {
            return res.status(403).json({ error: outOfScopeMessage(req.adminAccount, 'O aluno solicitado') });
        }

        const openAttempt = application
            ? findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail })
            : null;
        const stateKey = openAttempt?.key || (application ? null : examStateKey({ studentEmail, examKey }));
        const state = openAttempt?.state || (stateKey ? db.memory.studentExamState[stateKey] : null) || { answers: {}, assignedVersion: 'A' };

        // Mesma tentativa da linha do Monitor: a que está em andamento (tentativa 2 depois
        // de entregar a 1) ou, sem ela, a entrega mais recente nesta aplicação.
        const submission = openAttempt && Number(openAttempt.state.startedAt) > 0
            ? null
            : db.memory.submissions.filter(sub =>
                (sub.studentEmail ? sub.studentEmail.toLowerCase() : ((sub.student && sub.student.email) ? sub.student.email.toLowerCase() : '')) === studentEmail &&
                sub.examKey && sub.examKey.toLowerCase() === examKey.toLowerCase() &&
                (application ? sub.applicationId === application.id : true)
            ).sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))[0];

        const assignedVersion = String((submission && submission.assignedVersion) || state.assignedVersion || 'A').toUpperCase();

        // Prova em andamento: usa o MESMO motor da nota final (questões atribuídas,
        // anulações e substituições), para que "certa/errada" aqui bata com a correção.
        const liveGrade = !submission
            ? gradeAttempt({ application, onlineConfig: currentConfig, state, evaluation: db.memory.evaluations?.[examKey], answers: state.answers || {} })
            : null;

        // Resolve o snapshot da versão do aluno (questões + alternativas).
        const versionSnapshots = Array.isArray(currentConfig.versionSnapshots) ? currentConfig.versionSnapshots : [];
        let snapshot = null;
        if (submission && submission.examSnapshot && Array.isArray(submission.examSnapshot.questions)) {
            snapshot = submission.examSnapshot;
        } else if (liveGrade && liveGrade.examSnapshot && Array.isArray(liveGrade.examSnapshot.questions) && liveGrade.examSnapshot.questions.length) {
            snapshot = liveGrade.examSnapshot;
        } else {
            snapshot = versionSnapshots.find(s => String(s.version || 'A').toUpperCase() === assignedVersion) || versionSnapshots[0] || null;
        }
        let questions = snapshot && Array.isArray(snapshot.questions) ? snapshot.questions : [];
        // Sorteio por aluno (P3-S11): quem ainda não abriu a prova não sorteou; a revisão não
        // mostra o pool inteiro como se fosse a prova dele.
        const drawPending = !submission && isPerStudentDraw(application) && !state.drawSeed;
        if (drawPending) questions = [];

        // Fallback: prova finalizada sem snapshot — sintetiza a partir das respostas corrigidas.
        if (questions.length === 0 && submission && Array.isArray(submission.gradedAnswers)) {
            questions = submission.gradedAnswers.map(a => ({
                originalNumber: a.questionNumber, number: a.questionNumber,
                text: `Questão ${a.questionNumber}`, alternatives: []
            }));
        }

        const gradedByNumber = new Map(
            (submission ? (submission.gradedAnswers || []) : (liveGrade ? liveGrade.gradedAnswers : []))
                .map(a => [Number(a.questionNumber), a])
        );
        const answers = state.answers || {};
        // Tentativa (ou entrega) que diz quais letras o aluno viu na tela (AVA-05). Quem
        // ainda não abriu a prova vai vê-la com as letras da posição.
        const labelsRecord = submission || (state.attemptId || state.startedAt
            ? { ...state, alternativeLabels: state.alternativeLabels || 'original' }
            : { alternativeLabels: application ? 'position' : 'original' });

        const reviewQuestions = questions.map((question, index) => {
            const questionNumber = Number(question.originalNumber || question.number || index + 1);
            let studentChoice = null;
            let correctAnswer = null;
            let isCorrect = false;

            const graded = gradedByNumber.get(questionNumber);
            if (graded) {
                studentChoice = graded.studentChoice ? String(graded.studentChoice).toUpperCase() : null;
                correctAnswer = graded.correctAnswer ? String(graded.correctAnswer).toUpperCase() : null;
                isCorrect = graded.isCorrect === true;
            } else if (submission) {
                // Gabarito pela mesma regra da correção (examGrading.correctAnswerFor).
                correctAnswer = correctAnswerFor(question) || null;
            } else {
                const rawChoice = answers[question.number] != null ? answers[question.number]
                    : (answers[questionNumber] != null ? answers[questionNumber] : null);
                studentChoice = typeof rawChoice === 'string' && rawChoice ? rawChoice.toUpperCase() : null;
                correctAnswer = correctAnswerFor(question) || null;
                isCorrect = !!studentChoice && studentChoice === correctAnswer;
            }

            const rawAlternatives = Array.isArray(question.alternatives)
                ? question.alternatives
                : Object.entries(question.alternatives || {}).map(([letter, text]) => ({ letter, text }));

            return {
                position: index + 1,
                questionNumber,
                text: question.questionText || question.text || `Questão ${questionNumber}`,
                studentChoice,
                correctAnswer,
                // Letras como o aluno viu (AVA-05); studentChoice/correctAnswer são as originais.
                studentChoiceSeen: seenLetterFor(labelsRecord, { alternatives: rawAlternatives }, studentChoice),
                correctAnswerSeen: seenLetterFor(labelsRecord, { alternatives: rawAlternatives }, correctAnswer),
                isCorrect,
                annulled: !!(graded && graded.annulled),
                annulmentMode: (graded && graded.annulmentMode) || null,
                // Tipos da fase 3 (P3-S1): várias corretas e resposta digitada contam como respondidas.
                answered: graded ? isAnswered(graded) : !!studentChoice,
                ...reviewAnswerFields(labelsRecord, question, graded || (studentChoice ? { studentChoice } : null), rawAlternatives),
                alternatives: rawAlternatives.map((alternative, alternativeIndex) => {
                    const canonicalLetter = String(alternative.letter || String.fromCharCode(65 + alternativeIndex)).toUpperCase();
                    return {
                        // letter: a que o aluno viu na tela; canonicalLetter: a original (gabarito).
                        letter: seenAlternativeLetter(labelsRecord, alternative, alternativeIndex),
                        canonicalLetter,
                        text: alternative.text ?? alternative.label ?? String(alternative),
                        selectedByStudent: canonicalLetter === studentChoice
                            || !!(graded && Array.isArray(graded.studentChoices) && graded.studentChoices.map(letter => String(letter).toUpperCase()).includes(canonicalLetter)),
                        correct: alternativeIsCorrect(canonicalLetter, correctAnswer, graded, alternative),
                    };
                }),
            };
        });

        const answeredCount = reviewQuestions.filter(q => q.answered).length;
        const correctCount = reviewQuestions.filter(q => q.isCorrect).length;
        // Sorteio por aluno (P3-S11): as questões da tentativa dele.
        const totalCount = drawPending
            ? (Number(application.sorteio.total) || 0)
            : ((state.drawSeed ? reviewQuestions.length : 0) || Number(currentConfig.questionCount) || reviewQuestions.length);
        // Quem já iniciou a tentativa (startedAt) está "em andamento" mesmo sem resposta.
        const status = submission ? 'finished' : ((answeredCount > 0 || state.startedAt) ? 'in_progress' : 'not_started');

        res.json({
            success: true,
            studentName: student.name,
            studentEmail: student.email,
            assignedVersion,
            alternativeLabels: alternativeLabelsMode(labelsRecord),
            examCode: (submission && submission.examSnapshot && submission.examSnapshot.examCode) || (snapshot && snapshot.examCode) || null,
            status,
            answeredCount,
            correctCount,
            totalCount,
            hasSnapshot: !!(snapshot && Array.isArray(snapshot.questions) && snapshot.questions.length > 0),
            ...(drawPending ? { drawPending: true } : {}),
            questions: reviewQuestions,
        });
    });
});

// "Nota da tentativa" e "Publicada" da planilha por prova, pela regra do calculador
// (C1 do P3, enrichSubmissionsWithAttemptResult): a anulada por cola e a que aguarda a
// correção do professor não mostram a nota gravada (a original ou a parcial das
// objetivas), e só sai "Sim" em Publicada quando o aluno vê a nota.
function csvAttemptGrade(sub) {
    if (sub.integrityDecision === 'zero') return 'anulada (zero)';
    if (sub.integrityDecision === 'desconsiderar') return 'anulada (não conta)';
    if (sub.awaitingCorrection) return 'aguardando correção';
    return sub.scoreInvalid ? 'nota inválida' : formatGradeBR(sub.score);
}

function csvAttemptPublished(sub) {
    if (sub.gradePublished !== true) return 'Não';
    if (sub.integrityDecision === 'desconsiderar') return 'Não (anulada, não conta)';
    if (sub.integrityDecision === 'zero') return 'Sim';
    // A que voltou a aguardar correção não aparece para o aluno até ser concluída.
    if (sub.awaitingCorrection) return 'Não (aguardando correção)';
    // Nota inválida não é mostrada ao aluno nem entra na média, mesmo marcada como publicada.
    return sub.scoreInvalid ? 'Não (nota inválida)' : 'Sim';
}

// 6. Exporta as notas de uma prova da turma em CSV (Excel pt-BR: ";", BOM e nota
// 0 a 10 com vírgula). Escopo por curso/turma e pelas turmas do professor (UXI-01).
router.get('/api/admin/export-grades/:class/:examKey', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const studentClass = String(req.params.class || '').trim();
        const examKey = String(req.params.examKey || '').trim();
        const courseId = String(req.query.courseId || '').trim();
        const applicationId = String(req.query.applicationId || '').trim();
        if (!studentClass || !examKey) return res.status(400).json({ error: 'Turma e prova são obrigatórias.' });
        // Sem o curso, registros antigos sem curso de uma turma homônima de outro curso
        // entravam na planilha: o curso é obrigatório, como no quadro de notas.
        if (!courseId) return res.status(400).json({ error: 'Curso é obrigatório para exportar as notas.' });
        if (!adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Turma não autorizada para esta conta.' });

        const scoped = scopeSubmissionsToContext(filterSubmissionsForAdmin(db.memory.submissions || [], matchedAdmin), gradeScope(courseId, studentClass))
            .filter(sub => String(sub.examKey || '') === examKey && (!applicationId || sub.applicationId === applicationId));
        const submissions = enrichSubmissionsWithAttemptResult(scoped).sort((a, b) =>
            String(a.student?.name || a.studentName || '').localeCompare(String(b.student?.name || b.studentName || ''), 'pt-BR')
            || new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
        const title = examTitle(examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes, examIndex: structureExamIndex(effectiveStructure(courseId, studentClass)?.structure || []) });
        const applicationsById = new Map((db.memory.examApplications || []).map(item => [String(item.id), item]));

        const header = ['Aluno', 'E-mail', 'Turma', 'Avaliação', 'Aplicação', 'Tentativa', 'Versão', 'Acertos', 'Questões', 'Nota da tentativa', 'Compõe a nota', 'Nota da aplicação', 'Publicada', 'Data de envio'];
        const rows = submissions.map(sub => [
            sub.studentName || sub.student?.name || '',
            studentIdentity.publicStudentEmail(sub.studentEmail || sub.student?.email || ''),
            sub.studentClass || sub.student?.studentClass || studentClass,
            title,
            scopeLabel({ attempts: [sub] }, applicationsById),
            sub.attemptNumber || 1,
            sub.assignedVersion || sub.version || '',
            Number.isInteger(sub.correctCount) ? sub.correctCount : '',
            Number.isInteger(sub.totalCount) ? sub.totalCount : '',
            csvAttemptGrade(sub),
            sub.resultStatus === 'archived' ? 'Desconsiderada' : (sub.countsTowardResult ? 'Sim' : 'Não'),
            formatGradeBR(sub.consolidatedScore),
            csvAttemptPublished(sub),
            formatDateTimeBR(sub.timestamp || sub.submittedAt),
        ]);

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="notas_${safeFilePart(studentClass)}_${safeFilePart(examKey)}.csv"`);
        res.status(200).send(buildCsv([header, ...rows]));
    });
});

// Planilha de notas da turma (UXI-01, FUN-06): uma linha por aluno, uma coluna por
// prova e a média, com a mesma consolidação da tela Resultados. JSON para a tela,
// CSV (?format=csv) no padrão do Excel brasileiro e XLSX (?format=xlsx, B3b).
router.get('/api/admin/gradebook', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        if (!courseId || !studentClass) return res.status(400).json({ error: 'Curso e turma são obrigatórios.' });
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls) return res.status(404).json({ error: 'Turma não encontrada neste curso.' });
        if (!adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Turma não autorizada para esta conta.' });

        const course = (db.memory.courses || []).find(item => String(item.id) === courseId) || null;
        // Contexto de notas da turma (B6 / P2-S3): avaliações manuais, itens dos provedores
        // e, com os critérios do curso ligados, etapas, média final, situação e menção. A
        // mesma conta do relatório "Notas da turma" (B13, studentReport.js).
        const gradebook = buildScopedClassGradebook(db.memory, { account: matchedAdmin, cls, course });

        const format = String(req.query.format || '').toLowerCase();
        if (format === 'csv' || format === 'xlsx') {
            const today = new Date();
            const stamp = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
            const baseName = `planilha_notas_${safeFilePart(course?.name || courseId)}_${safeFilePart(studentClass)}_${stamp}`;
            // O endereço interno do aluno sem e-mail sai como 'sem e-mail' (C1 / P4-S3), no
            // CSV e no XLSX (B3b); o do aluno anonimizado sai vazio (B14, sheetStudentEmail).
            const publicGradebook = { ...gradebook, rows: gradebook.rows.map(row => ({ ...row, email: studentIdentity.sheetStudentEmail(row.email) })) };
            if (format === 'xlsx') {
                // Mesmas células do CSV (gradebookSheet), com a nota como número.
                res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
                res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
                return res.status(200).send(gradebookXlsx(publicGradebook, { studentClass }));
            }
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
            return res.status(200).send(gradebookCsv(publicGradebook));
        }
        // criterio (C1 do P2): a tela pinta a nota pela média mínima que vem daqui.
        // encerramento (B10): a turma encerrada mostra a faixa e as notas ficam travadas.
        res.json({ courseId, courseName: course?.name || courseId, studentClass, generatedAt: Date.now(), ...gradebook, criterio: gradeCriterionFor(db.memory, { courseId, studentClass }), encerramento: classClosureView(cls) });
    });
});

// 7. Relatório analítico por questão para apoiar revisão pedagógica
router.get('/api/admin/exam-analytics/:class/:examKey', (req, res) => {
    validateAdmin(req, res, () => {
        const studentClass = req.params.class.trim();
        const examKey = req.params.examKey.trim();
        const applicationId = String(req.query.applicationId || '').trim();
        const submissions = db.memory.submissions.filter(sub => {
            const subClass = sub.studentClass || (sub.student && sub.student.studentClass) || '';
            return sub.examKey === examKey
                && subClass.toLowerCase() === studentClass.toLowerCase()
                && (!applicationId || sub.applicationId === applicationId);
        });
        const proctoringLogs = (db.memory.proctoringLogs || []).filter(log =>
            log.examKey === examKey &&
            log.studentClass &&
            log.studentClass.toLowerCase() === studentClass.toLowerCase() &&
            (!applicationId || log.applicationId === applicationId)
        );
        const focusLossLogs = proctoringLogs.filter(log => ['tab_blur', 'exam_left'].includes(log.eventType));
        const focusUnlockLogs = proctoringLogs.filter(log => log.eventType === 'focus_unlocked');

        const byQuestion = {};
        const gradeBuckets = { baixo: 0, medio: 0, alto: 0 };

        // Média e faixas: a nota consolidada de cada aluno, como em Resultados, no quadro
        // e no painel (backend/utils/gradebook.js: um grupo por aplicação, regra
        // maior/última/média/escolhida, nota inválida de registro antigo fora). Cada aluno
        // conta uma vez; antes cada entrega contava, e quem fez várias tentativas pesava
        // várias vezes. As estatísticas por questão continuam com todas as tentativas.
        const { resolved } = createResolvedGroupKey(gradeScope('', ''));
        const submissionsByStudent = new Map();
        submissions.forEach(sub => {
            const email = String(sub.student?.email || sub.studentEmail || '').trim().toLowerCase();
            if (!email) return;
            if (!submissionsByStudent.has(email)) submissionsByStudent.set(email, []);
            submissionsByStudent.get(email).push(resolved(sub));
        });
        const validScores = [...submissionsByStudent.values()]
            .map(list => consolidatedStudentAverage(list).average)
            .filter(score => score !== null);
        // Faixas pela média mínima do critério (gradebook.performanceBucket), na nota
        // como aparece na tela (5,96 é 6,0).
        const criterio = gradeCriterionFor(db.memory, { courseId: String(req.query.courseId || ''), studentClass });
        validScores.forEach(score => {
            gradeBuckets[performanceBucket(score / 10, criterio)]++;
        });

        submissions.forEach(sub => {
            // Questão como a entrega foi corrigida (tipo e unidade da numérica), para o texto
            // da resposta.
            const snapshotQuestions = new Map((Array.isArray(sub.examSnapshot?.questions) ? sub.examSnapshot.questions : [])
                .filter(question => question && typeof question === 'object')
                .map((question, index) => [Number(question.originalNumber || question.number || index + 1), question]));
            (sub.gradedAnswers || []).forEach(answer => {
                const qn = String(answer.questionNumber);
                if (!byQuestion[qn]) {
                    byQuestion[qn] = {
                        questionNumber: Number(answer.questionNumber),
                        attempts: 0,
                        correct: 0,
                        wrong: 0,
                        pending: 0,
                        choices: {}
                    };
                }
                byQuestion[qn].attempts++;
                // Aguardando o professor (dissertativa, resposta para revisar) não é erro.
                if (answer.isCorrect) byQuestion[qn].correct++;
                else if (answer.pending === true) byQuestion[qn].pending++;
                else byQuestion[qn].wrong++;
                // Texto da resposta só por describeAnswer (contrato C3 do P3): 'B', 'A e C',
                // '3,5 ms', a resposta curta digitada ou 'Resposta escrita'.
                const choice = describeAnswer(snapshotQuestions.get(Number(answer.questionNumber)) || null, answer, { blank: 'em branco' });
                byQuestion[qn].choices[choice] = (byQuestion[qn].choices[choice] || 0) + 1;
            });
        });

        const questions = Object.values(byQuestion)
            .sort((a, b) => a.questionNumber - b.questionNumber)
            .map(item => ({
                ...item,
                accuracyPercent: item.attempts > 0 ? Math.round((item.correct / item.attempts) * 100) : 0,
                difficulty: item.attempts === 0 ? 'sem dados' : (item.correct / item.attempts >= 0.75 ? 'baixa' : (item.correct / item.attempts >= 0.45 ? 'media' : 'alta'))
            }));

        res.json({
            success: true,
            studentClass,
            examKey,
            applicationId: applicationId || null,
            totalSubmissions: submissions.length,
            studentCount: submissionsByStudent.size,
            // Sem nota válida, a média fica vazia (o Monitor mostra "—", não 0,0).
            averageScore: validScores.length
                ? Math.round(validScores.reduce((sum, score) => sum + score, 0) / validScores.length)
                : null,
            validScoreCount: validScores.length,
            gradeBuckets,
            proctoringSummary: {
                totalFocusLosses: focusLossLogs.length,
                affectedStudents: [...new Set(focusLossLogs.map(log => log.studentEmail))].length,
                unlocks: focusUnlockLogs.length
            },
            questions
        });
    });
});

// 8. Banco centralizado de questões reutilizáveis: routes/adminQuestionBank.js (fase 3,
// P3-S9a), montado logo depois de createAdminCoursesRouter.

// ---- Escolas / Instituições (Fase I.1) ----
// O que a auditoria guarda de uma escola: identificação e dados institucionais (a
// identidade visual fica de fora: a logo pode ser uma imagem inteira).
function schoolAuditView(school) {
    return { id: school.id, name: school.name || '', info: school.info || {} };
}
// O nome da escola salvo agora vira o "Licenciado para" da instalação nova quando ainda
// não há (A21b ajuste 2, CRIT-12: utils/setupChecklist.js fillLicensedToFromInstitution;
// a mesma regra de salvar o nome em Identidade). A gravação completa leva 'config' e
// 'schemaMeta'.
function recordSchoolLicensedToFill(req, matchedAdmin) {
    const licenciadoPara = setupChecklist.fillLicensedToFromInstitution(db.memory);
    if (!licenciadoPara) return;
    recordAudit(db.memory, {
        req,
        actor: matchedAdmin,
        action: 'license_holder_set',
        category: 'system',
        details: { licenciadoPara, origem: 'escola' },
    });
}
router.get('/api/admin/schools', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => { res.json(filterSchoolsForAdmin(db.memory.schools || [], matchedAdmin)); });
});
router.post('/api/admin/schools/create', ADMIN_SCHEMAS.schoolCreate, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const name = (req.body.name || '').trim();
        if (!name) return res.status(400).json({ error: 'Nome da escola é obrigatório.' });
        if (rejectInvalidBranding(res, req.body.branding || {})) return;
        if (!Array.isArray(db.memory.schools)) db.memory.schools = [];
        const school = {
            id: 'escola_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            name,
            info: extractInstitutional(req.body.info || req.body),
            branding: extractBranding(req.body.branding || {}),
            createdAt: Date.now(),
        };
        db.memory.schools.push(school);
        recordAudit(db.memory, {
            req,
            actor: matchedAdmin,
            action: 'school_created',
            category: 'academic',
            after: schoolAuditView(school),
        });
        recordSchoolLicensedToFill(req, matchedAdmin);
        db.save();
        res.json({ success: true, school });
    });
});
router.post('/api/admin/schools/update', ADMIN_SCHEMAS.schoolUpdate, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const id = (req.body.id || '').trim();
        const school = (db.memory.schools || []).find(s => s.id === id);
        if (!school) return res.status(404).json({ error: 'Escola não encontrada.' });
        if (req.body.branding !== undefined && rejectInvalidBranding(res, req.body.branding)) return;
        const before = schoolAuditView(school);
        const previousBranding = { ...(school.branding || {}) };
        if (req.body.name !== undefined) school.name = String(req.body.name).trim();
        if (req.body.info !== undefined) school.info = { ...(school.info || {}), ...extractInstitutional(req.body.info) };
        if (req.body.branding !== undefined) school.branding = { ...(school.branding || {}), ...extractBranding(req.body.branding) };
        school.updatedAt = Date.now();
        const after = schoolAuditView(school);
        // Identidade visual: só os nomes do que mudou (a logo pode ser uma imagem inteira).
        const brandingKeys = Object.keys({ ...previousBranding, ...(school.branding || {}) })
            .filter(key => JSON.stringify(previousBranding[key]) !== JSON.stringify((school.branding || {})[key]));
        if (JSON.stringify(before) !== JSON.stringify(after) || brandingKeys.length) {
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'school_updated',
                category: 'academic',
                before,
                after,
                details: brandingKeys.length ? { brandingKeys } : undefined,
            });
        }
        recordSchoolLicensedToFill(req, matchedAdmin);
        db.save();
        res.json({ success: true, school });
    });
});
router.post('/api/admin/schools/delete', ADMIN_SCHEMAS.schoolDelete, (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const id = (req.body.id || '').trim();
        const schools = db.memory.schools || [];
        if (schools.length <= 1) return res.status(400).json({ error: 'Não é possível excluir a única escola.' });
        const school = schools.find(s => s.id === id);
        if (!school) return res.status(404).json({ error: 'Escola não encontrada.' });
        const inUse = (db.memory.courses || []).some(c => c.schoolId === id && !c.deleted);
        if (inUse) return res.status(400).json({ error: 'Escola em uso por cursos. Mova os cursos antes de excluir.' });
        db.memory.schools = schools.filter(s => s.id !== id);
        recordAudit(db.memory, {
            req,
            actor: matchedAdmin,
            action: 'school_deleted',
            category: 'academic',
            before: schoolAuditView(school),
        });
        db.save();
        res.json({ success: true });
    });
});

// Visão geral de alunos para o Dashboard: frequência, faltas, média e risco. Escopo do professor aplicado.
router.get('/api/admin/dashboard/students-overview', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const courseId = (req.query.courseId || '').trim();
        const studentClass = (req.query.studentClass || '').trim();
        const scn = (st) => (Array.isArray(st.classes) && st.classes.length ? st.classes : (st.studentClass ? [st.studentClass] : [])).map(c => typeof c === 'string' ? c : (c && c.name)).filter(Boolean);
        let list = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
        if (courseId) {
            const clsNames = new Set((db.memory.classes || []).filter(c => c.courseId === courseId).map(c => c.name));
            list = list.filter(st => scn(st).some(nm => clsNames.has(nm)));
        }
        if (studentClass) list = list.filter(st => studentBelongsToClass(st, studentClass, courseId));
        // Índice montado uma vez por requisição: a tela de Alunos chama esta rota sem
        // filtro de curso, então sem ele o custo seria alunos × (presenças + submissões).
        const index = buildOverviewIndex(db.memory);
        // Sem média para quem não lê nota (Professor auxiliar, canReadStudentGrades).
        const withGrades = canReadStudentGrades(matchedAdmin);
        const overview = list.map(st => ({
            // id estável (C1 / P4-S3): o Dashboard abre a ficha por /alunos/<id>.
            id: st.id || null,
            email: st.email,
            name: (st.nomeSocial && st.nomeSocial.trim()) || st.name || st.email,
            className: studentClass || scn(st)[0] || '',
            ...studentOverview(db.memory, st, {
                courseId,
                studentClass,
                index,
                withGrades,
                // Média final da turma pela conta única (B6), com a estrutura da turma.
                structureFor: (cid, className) => (cid ? effectiveStructure(cid, className)?.structure : null),
                hoje: settingsUtil.today(),
            }),
        }));
        res.json(overview);
    });
});

// ---------------------------------------------------------------------------
// Dashboard v3 — três endpoints especializados, não um agregado: /now muda em
// segundos (poll de ~30s), /queue em minutos e /trends em dias. Um payload só
// obrigaria a recarregar tudo a cada poll. Escopo de professor aplicado a todos.
// ---------------------------------------------------------------------------
function _dashboardScope(req, matchedAdmin) {
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const cls = studentClass
        ? (findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
            || (db.memory.classes || []).find(c => c.name === studentClass) || null)
        : null;
    const course = (db.memory.courses || []).find(c => String(c.id) === courseId) || null;
    const scn = (st) => (Array.isArray(st.classes) && st.classes.length ? st.classes : (st.studentClass ? [st.studentClass] : [])).map(c => typeof c === 'string' ? c : (c && c.name)).filter(Boolean);
    let students = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
    if (courseId) {
        const clsNames = new Set((db.memory.classes || []).filter(c => c.courseId === courseId).map(c => c.name));
        students = students.filter(st => scn(st).some(nm => clsNames.has(nm)));
    }
    if (studentClass) students = students.filter(st => studentBelongsToClass(st, studentClass, courseId));
    return { courseId, studentClass, cls, course, students };
}

// Faixa "Agora": aula corrente da grade, aplicação de prova ativa e presença online.
router.get('/api/admin/dashboard/now', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const scope = _dashboardScope(req, matchedAdmin);
        const tz = settingsUtil.getSettings().timezone;
        res.json(computeNow({
            memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
            today: settingsUtil.today(), nowMin: attendanceUtil.hhmmToMin(settingsUtil.nowHHMM(tz)), now: Date.now(),
        }));
    });
});

// "Compactar o banco" no "Precisa de você" (H1-c; decisões da fase 2, §3): só para
// administrador (compactar é só dele) e quando o espaço livre dentro do arquivo passa de
// 25% (db.storageStatus().compactSuggested). Vale para a escola toda, não para a turma.
// O espaço livre é renovado aqui quando tem mais de 1 min (db.freshStorageStatus, limite
// de frequência): antes a fila usava o valor guardado, e o item só aparecia depois de
// alguém abrir o cartão Armazenamento (sobra do H1-c na J2).
async function _storageQueueBlock(matchedAdmin) {
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    const status = await db.freshStorageStatus();
    if (!status.compactSuggested) return null;
    return { freeBytes: status.freeBytes, allocatedBytes: status.allocatedBytes };
}

// Bloco do backup na fila (H4b, OPS-03): só para administrador com "Executar
// manutenção" (o professor não vê alertas de backup; baixar e restaurar são do
// administrador). Desligado em TEST_MODE, onde o backup automático também não roda
// (demonstração e testes usam dados descartáveis).
function _backupQueueBlock(matchedAdmin, now = Date.now()) {
    if (process.env.TEST_MODE === '1') return null;
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    try {
        return require('../utils/backup.js').backupAlerts({ now });
    } catch (error) {
        logError('fila: situação do backup', error);
        return null;
    }
}

// Bloco das entregas de tarefa na fila (C11 / P1-i, D3 e D17 do P1): trabalhos dos alunos
// sem cópia fora deste computador, falha da cópia deles no destino externo e pouco espaço
// no disco para receber envios. Só para administrador e fora do TEST_MODE, como o do
// backup. backupAlerts: o bloco do backup (a falha da cópia externa já fala do destino;
// a do espelho não repete o mesmo aviso).
async function _assignmentStorageQueueBlock(matchedAdmin, backupAlerts) {
    if (process.env.TEST_MODE === '1') return null;
    if (!matchedAdmin || !isFullAdmin(matchedAdmin)) return null;
    try {
        const backupFailingExternal = !!(backupAlerts && backupAlerts.falha && backupAlerts.falha.alvo === 'externo');
        return await require('../utils/assignmentMirror.js').queueAlerts(db.memory, { backupFailingExternal });
    } catch (error) {
        logError('fila: arquivos das entregas', error);
        return null;
    }
}

// Bloco de segurança da fila (H5b; SEG-06, decisão 6 do Alan), já no escopo de quem vê:
// - alunos da lista (os do escopo) que pediram nova senha ou estão com o login em espera
//   por senhas erradas (utils/loginGuard.js, só na memória);
// - só para administrador (adminOnly): contas de instrutor em espera e os alertas de
//   muitas senhas erradas vindas do mesmo IP nas últimas 24 h (loginLogs, status 'alert').
const IP_ALERT_QUEUE_MS = 24 * 60 * 60 * 1000;

function _securityQueueBlock(matchedAdmin, students, { adminOnly = true, now = Date.now() } = {}) {
    const list = Array.isArray(students) ? students : [];
    // waiting*: as da lista que ainda esperam agora (retryAt no futuro). O item da fila
    // fala em espera só para elas, como o selo (sobra do H5b, J2).
    const waitingNow = (kind, email) => {
        const protection = loginGuard.protectionFor(loginGuard.accountKey(kind, email), now);
        return !!(protection && Number(protection.retryAt) > now);
    };
    const delayedEmails = list.filter(student => student && student.email && loginGuard.protectionFor(loginGuard.accountKey('student', student.email), now)).map(student => String(student.email).toLowerCase());
    const block = {
        recoveryEmails: list.filter(student => student && student.email && student.recoveryRequested === true).map(student => String(student.email).toLowerCase()),
        delayedEmails,
        waitingEmails: delayedEmails.filter(email => waitingNow('student', email)),
    };
    if (!adminOnly || !isFullAdmin(matchedAdmin)) return block;
    const instructorEmails = new Set((db.memory.admins || []).filter(item => item && item.email).map(item => String(item.email).toLowerCase()));
    block.delayedAccounts = loginGuard.protectedEmails('admin', now).filter(email => instructorEmails.has(email));
    block.waitingAccounts = block.delayedAccounts.filter(email => waitingNow('admin', email));
    const seen = new Set();
    block.ipAlerts = (Array.isArray(db.memory.loginLogs) ? db.memory.loginLogs : [])
        .filter(entry => entry && entry.status === 'alert' && entry.ip && now - (Number(entry.lastAt || entry.timestamp) || 0) <= IP_ALERT_QUEUE_MS)
        .sort((a, b) => (Number(b.lastAt || b.timestamp) || 0) - (Number(a.lastAt || a.timestamp) || 0))
        .filter(entry => (seen.has(entry.ip) ? false : (seen.add(entry.ip), true)))
        .map(entry => ({ ip: entry.ip, count: Number(entry.count) || 0, at: Number(entry.lastAt || entry.timestamp) || null }));
    return block;
}

// Fila "Precisa de você": pendências com destino clicável. Respeita o snooze de
// 24h persistido em preferences (dashboard.snoozed) e esconde matrículas de professor.
router.get('/api/admin/dashboard/queue', (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const scope = _dashboardScope(req, matchedAdmin);
        const now = Date.now();
        // Matrículas a aprovar: só quem aprova (o administrador e, com enrollments.approve,
        // a Secretaria); o professor não vê (antes o teste era page.accounts). Fora o
        // administrador, a contagem é a da tela Matrículas: só pedidos de curso do escopo.
        const canSeeMatriculas = canApproveEnrollments(matchedAdmin);
        const pendingEnrollments = canSeeMatriculas && !isFullAdmin(matchedAdmin)
            ? enrollmentRows(scope.courseId, scope.studentClass, matchedAdmin).filter(item => item.status === 'pending').length
            : undefined;
        const backupBlock = _backupQueueBlock(matchedAdmin, now);
        let items = computeQueue({
            memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
            today: settingsUtil.today(), now, canSeeMatriculas, pendingEnrollments, viewer: matchedAdmin,
        }, {
            storage: await _storageQueueBlock(matchedAdmin), security: _securityQueueBlock(matchedAdmin, scope.students, { now }), backup: backupBlock,
            entregas: await _assignmentStorageQueueBlock(matchedAdmin, backupBlock),
            // Pendências dos provedores da fase 3: só as que a permissão de quem vê alcança.
            // O item que pede uma ação (somenteQuemAltera) fica fora da conta só de consulta.
            canAccess: (permissao, item) => canAccessAdminPermission(matchedAdmin, permissao)
                && !(item && item.somenteQuemAltera && isReadOnlyAccount(matchedAdmin)),
        });
        const account = (db.memory.admins || []).find(a => a.email && matchedAdmin
            && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
        const snoozed = (account && account.preferences && account.preferences['dashboard.snoozed']) || {};
        // Como no sino: só o que a conta consegue abrir (B1). "Alunos sem nenhuma
        // avaliação" leva a Resultados (page.results) e "Dúvidas sem resposta" ao Fórum
        // (page.forum); o Professor auxiliar e a Secretaria não abrem essas telas. Para o
        // administrador e o professor nada muda (eles têm todas).
        items = items.filter(item => canAccessAdminPermission(matchedAdmin, item.permissao));
        items = items.filter(item => {
            // Item que não se adia (backup falhou ou atrasado, H4b): fica até resolver.
            if (item.adiavel === false) return true;
            const ts = Number(snoozed[item.id]);
            return !(Number.isFinite(ts) && now - ts < 86400000);
        });
        res.json(items);
    });
});

// Pulso: frequência, média e engajamento em janelas móveis de 30 dias com série.
// Sino do instrutor: reaproveita a fila "Precisa de você". Um item conta como
// novo até ser visto com o mesmo contador (id:count guardado nas preferências).
// Sino do instrutor (UXI-X2). Cada pendência é de um curso + turma: dentro de uma
// turma vêm só as dela; fora (modo instituição) vem uma linha por turma do escopo, com
// curso e turma para o painel abrir o workspace certo antes de navegar. "Lido" é
// guardado por curso + turma + item + contagem e é somado ao que já estava lido.
const NOTIFICATION_SEEN_LIMIT = 400;

function _notificationScopes(req, matchedAdmin) {
    const scope = _dashboardScope(req, matchedAdmin);
    if (scope.cls) return [scope];
    const courses = db.memory.courses || [];
    const allowedStudents = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);
    return (db.memory.classes || [])
        .filter(cls => cls && cls.name && (!scope.courseId || String(cls.courseId) === scope.courseId))
        .filter(cls => adminCanAccessClass(matchedAdmin, cls.name, cls.courseId))
        .map(cls => {
            const course = courses.find(item => String(item.id) === String(cls.courseId)) || null;
            if (!course || isDeletedCourse(course)) return null;
            return {
                courseId: String(cls.courseId || ''), studentClass: cls.name, cls, course,
                students: allowedStudents.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)),
            };
        })
        .filter(Boolean);
}

function _pendingEnrollmentsForClass(cls) {
    let count = 0;
    let at = 0;
    (db.memory.students || []).forEach(student => (student.enrollmentRequests || []).forEach(request => {
        if (request.status !== 'pending' || request.requestedClassName !== cls.name || String(request.courseId || '') !== String(cls.courseId || '')) return;
        count++;
        at = Math.max(at, Number(request.createdAt) || 0);
    }));
    return { count, at };
}

function _notificationSeenKey(courseId, studentClass, item) {
    return `${courseId}::${studentClass}::${item.id}:${item.count || 0}`;
}

router.get('/api/admin/notifications', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const scopes = _notificationScopes(req, matchedAdmin);
        const multiClass = !String(req.query.studentClass || '').trim();
        const canSeeMatriculas = canApproveEnrollments(matchedAdmin);
        const account = (db.memory.admins || []).find(a => a.email && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
        const seen = new Set((account && account.preferences && account.preferences['notifications.seen']) || []);
        const today = settingsUtil.today();
        const now = Date.now();
        const items = [];
        scopes.forEach(scope => {
            const courseId = String(scope.courseId || (scope.cls && scope.cls.courseId) || '');
            const studentClass = String(scope.studentClass || (scope.cls && scope.cls.name) || '');
            // Matrículas pendentes são contadas pela turma pedida (o aluno pendente ainda
            // não está em `students` da turma).
            // No sino, só o que é da turma (os alertas da escola ficam na fila do painel).
            const queue = computeQueue({
                memory: db.memory, cls: scope.cls, course: scope.course, students: scope.students,
                today, now, canSeeMatriculas: false, viewer: matchedAdmin,
            }, { security: _securityQueueBlock(matchedAdmin, scope.students, { adminOnly: false, now }) });
            if (canSeeMatriculas && scope.cls) {
                const pending = _pendingEnrollmentsForClass(scope.cls);
                if (pending.count) {
                    queue.push({
                        id: 'matriculas', tipo: 'matriculas', titulo: 'Solicitações de matrícula pendentes',
                        detalhe: 'aguardando aprovação · Matrículas', count: pending.count, tone: 'early',
                        href: '/matriculas', permissao: 'page.students', at: pending.at || null,
                    });
                }
            }
            queue.filter(item => canAccessAdminPermission(matchedAdmin, item.permissao)
                && !(item.somenteQuemAltera && isReadOnlyAccount(matchedAdmin))).forEach(item => {
                const key = _notificationSeenKey(courseId, studentClass, item);
                const courseName = (scope.course && scope.course.name) || courseId;
                items.push({
                    id: `${item.id}@${courseId}::${studentClass}`,
                    type: item.tipo,
                    title: item.titulo,
                    text: item.detalhe || item.descricao || '',
                    // Modo instituição: curso e turma em linha própria, sem tomar o lugar da descrição.
                    context: multiClass ? [courseName, studentClass].filter(Boolean).join(' · ') : '',
                    count: item.count || 0,
                    tone: item.tone,
                    href: item.href,
                    at: Number(item.at) || null,
                    courseId, courseName, studentClass,
                    schoolId: (scope.course && scope.course.schoolId) || '',
                    period: (scope.cls && scope.cls.period) || '',
                    key,
                    unread: !seen.has(key),
                });
            });
        });
        const limited = items.slice(0, 40);
        res.set('Cache-Control', 'no-store');
        // mensagensNovas: conversas com mensagem nova de aluno somadas em todas as turmas,
        // antes do corte de 40 itens (no modo instituição, com muitas turmas, o item
        // 'mensagens' de uma turma podia sair da lista e o menu mostrar menos; revisão do C14).
        const mensagensNovas = items.filter(item => item.type === 'mensagens')
            .reduce((sum, item) => sum + Math.max(0, Math.trunc(Number(item.count) || 0)), 0);
        res.json({ success: true, items: limited, unread: limited.filter(item => item.unread).length, mensagensNovas });
    });
});

router.post('/api/admin/notifications/seen', (req, res) => {
    validateAdmin(req, res, async (config, matchedAdmin) => {
        const account = (db.memory.admins || []).find(a => a.email && a.email.toLowerCase() === String(matchedAdmin.email || '').toLowerCase());
        if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });
        // Só chaves no formato curso::turma::item:contagem; as antigas (item:contagem,
        // sem turma) marcavam como lida a pendência de outra turma e são descartadas.
        const keys = Array.isArray(req.body.keys)
            ? req.body.keys.map(String).filter(key => key.split('::').length === 3 && key.length <= 300).slice(0, 100)
            : [];
        const previous = ((account.preferences && account.preferences['notifications.seen']) || [])
            .map(String).filter(key => key.split('::').length === 3 && !keys.includes(key));
        account.preferences = { ...(account.preferences || {}), 'notifications.seen': [...previous, ...keys].slice(-NOTIFICATION_SEEN_LIMIT) };
        await db.save();
        res.json({ success: true });
    });
});

router.get('/api/admin/dashboard/trends', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        const scope = _dashboardScope(req, matchedAdmin);
        // Sem a média das provas para quem não lê nota (Professor auxiliar).
        res.json(computeTrends({ memory: db.memory, students: scope.students, course: scope.course, cls: scope.cls, now: Date.now(), withGrades: canReadStudentGrades(matchedAdmin) }));
    });
});


// Duplicar (clonar) curso para outra escola: copia independente de estrutura e conteudo.
// Professor (SEG-12): a origem precisa estar no escopo dele (o caminho também é conferido
// em validateProfessorRequestScope) e a escola de destino precisa estar atribuída a ele,
// como ao criar curso: a cópia (com as turmas copiadas) nasce fora do escopo de quem só
// tem turma ou curso atribuído, e ele não veria nem cuidaria do que acabou de criar.
router.post('/api/admin/courses/:id/clone', (req, res) => {
    validateAdmin(req, res, (config, matchedAdmin) => {
        if (!canAccessAdminPermission(matchedAdmin, 'course.manage')) {
            return res.status(403).json({ error: 'Sua conta não possui permissão para esta operação.' });
        }
        const src = (db.memory.courses || []).find(c => c && c.id === req.params.id);
        if (!src) return res.status(404).json({ error: 'Curso de origem não encontrado.' });
        if (!adminCanAccessCourse(matchedAdmin, src.id)) {
            return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
        }
        const body = req.body || {};
        if (typeof body.newId !== 'string' || !body.newId.trim()) {
            return res.status(400).json({ success: false, error: 'Informe o código e o nome do novo curso.', field: 'newId' });
        }
        if (typeof body.newName !== 'string' || !body.newName.trim()) {
            return res.status(400).json({ success: false, error: 'Informe o código e o nome do novo curso.', field: 'newName' });
        }
        const newId = body.newId.trim().toUpperCase();
        // O código entra no nome dos arquivos copiados (<chave>_<código>.md): só letras,
        // números, '-' e '_' (antes, '../' no código gravava fora da pasta de conteúdo).
        const idError = courseIdError(newId);
        if (idError) return res.status(400).json({ success: false, error: idError, field: 'newId' });
        const parsedName = parseCourseName(body.newName);
        if (parsedName.error) return res.status(400).json({ success: false, error: parsedName.error, field: 'newName' });
        const newName = parsedName.value;
        if (body.schoolId !== undefined && body.schoolId !== null && typeof body.schoolId !== 'string') {
            return res.status(400).json({ success: false, error: 'Escola inválida.', field: 'schoolId' });
        }
        const requestedSchoolId = typeof body.schoolId === 'string' ? body.schoolId.trim() : '';
        const schoolId = requestedSchoolId || src.schoolId || 'escola_default';
        if (accountScopeKind(matchedAdmin) !== 'tudo' && !adminAssignedSchoolIds(matchedAdmin).includes(String(schoolId))) {
            return res.status(403).json({ success: false, error: 'Você só pode duplicar curso para uma escola atribuída à sua conta.', field: 'schoolId' });
        }
        if (requestedSchoolId && requestedSchoolId !== String(src.schoolId || '') && !schoolExists(requestedSchoolId)) {
            return res.status(400).json({ success: false, error: 'Escola não encontrada.', field: 'schoolId' });
        }
        if ((db.memory.courses || []).some(c => c && c.id === newId)) {
            return res.status(400).json({ success: false, error: 'Já existe um curso com esse código.', field: 'newId' });
        }

        function copyContentFile(oldKey, newKey) {
            const oldP = path.join(runtimePaths.CONTENT_DIR, `${oldKey}.md`);
            const newP = path.join(runtimePaths.CONTENT_DIR, `${newKey}.md`);
            if (fs.existsSync(oldP)) { try { fs.copyFileSync(oldP, newP); } catch (e) {} }
        }
        if (!db.memory.evaluations) db.memory.evaluations = {};

        // Chaves novas '<chave>_<código>' pelo mesmo remapeamento do pacote de curso
        // (remapCourseKeys, utils/coursePackage.js, P4-S14); aqui se copiam os arquivos e
        // as avaliações de cada chave remapeada.
        const remapped = remapCourseKeys({
            course: src,
            classes: (db.memory.classes || []).filter(cls => String(cls.courseId) === String(src.id)),
            newCourseId: newId,
            mapKey: oldKey => `${oldKey}_${newId}`,
            mapManualId: () => newManualItemId(),
        });
        remapped.materialKeys.forEach((newKey, oldKey) => copyContentFile(oldKey, newKey));
        remapped.evaluationKeys.forEach((newKey, oldKey) => {
            copyContentFile(oldKey, newKey);
            if (db.memory.evaluations[oldKey]) {
                const evaluation = JSON.parse(JSON.stringify(db.memory.evaluations[oldKey]));
                evaluation.key = newKey;
                evaluation.sourceEvaluationKey = evaluation.sourceEvaluationKey ? `${evaluation.sourceEvaluationKey}_${newId}` : undefined;
                db.memory.evaluations[newKey] = evaluation;
            }
        });

        const newCourse = {
            ...remapped.course,
            id: newId,
            name: newName,
            schoolId,
            status: 'active',
            deleted: false,
            deletedAt: null,
            clonedFrom: src.id,
        };
        db.memory.courses.push(newCourse);
        const clonedClasses = remapped.classes.map(cloned => {
            cloned.onlineExamConfigs = {};
            cloned.activeExamKey = null;
            cloned.activeApplicationId = null;
            // Período letivo (B5 / P2-S7): a cópia fica no mesmo período enquanto ele está
            // aberto e vale para a escola do curso novo; com o período encerrado, de outra
            // escola ou que não existe mais, a cópia nasce sem período (funciona como
            // sempre, e a tela Turmas mostra "Sem período letivo").
            if (cloned.periodoLetivoId) {
                const term = normalizeTerm((db.memory.academicTerms || []).find(item => item && String(item.id) === String(cloned.periodoLetivoId)));
                if (!term || term.situacao === 'encerrado' || (term.schoolId && term.schoolId !== String(schoolId))) delete cloned.periodoLetivoId;
            }
            // Encerramento da turma (B10) não passa para a cópia: ela nasce aberta.
            delete cloned.encerramento;
            // As liberações vêm da turma de origem, sem histórico aqui: a marca diz ao
            // relatório de liberações que a turma nasceu como cópia (utils/releaseBaseline.js).
            markReleaseBaseline(cloned, 'copia');
            // Plano de avaliação da turma (contrato C6 do P2): as chaves dos itens e o id
            // novo das avaliações manuais (man_*) vêm de remapCourseKeys (mapManualId); as
            // notas não vêm para a cópia. Tarefa (asg_*) fica com o mesmo id.
            return cloned;
        });
        db.memory.classes.push(...clonedClasses);
        recordAcademicAudit(req, matchedAdmin, 'course_cloned', { courseId: src.id }, null, { newCourseId: newId, schoolId, clonedClasses: clonedClasses.map(cls => cls.name) });
        db.save();
        res.json({ success: true, course: newCourse, classes: clonedClasses });
    });
});


module.exports = router;
