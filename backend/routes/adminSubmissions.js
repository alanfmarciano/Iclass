// ---------------------------------------------------------------------------
// Notas das provas no painel: lista, resultado por política, revisão, publicação,
// exclusão, lixeira, lançamento manual, planilha de notas, quadro de notas e análise da
// prova. Saiu do admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5)
// sem mudar comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os
// middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js confere a
// pilha). Montado em admin.js por createAdminSubmissionsRouter().
//
// GET    /api/admin/submissions
// POST   /api/admin/submissions/result-control
// GET    /api/admin/submissions/:id/review
// POST   /api/admin/submissions/publish
// POST   /api/admin/submissions/delete
// GET    /api/admin/submissions/deleted
// POST   /api/admin/submissions/restore
// GET    /api/admin/submissions/manual-context
// POST   /api/admin/submissions/create
// GET    /api/admin/export-grades/:class/:examKey
// GET    /api/admin/gradebook
// GET    /api/admin/exam-analytics/:class/:examKey
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const {
    validateAdmin,
    findClassByNameAndCourse,
    getCourseForClass,
    adminCanAccessClass,
    filterSubmissionsForAdmin,
    adminCanAccessStudent,
    isCourseExamKey,
} = require('../middlewares.js');
const { parseEvaluationMarkdown } = require('../utils/parser.js');
const { gradeAttempt, newCorrection } = require('../utils/examGrading.js');
const { alternativeLabelsMode, seenAlternativeLetter, seenLetterFor } = require('../utils/examAnswerIds.js');
const { DEFAULT_POINTS, answerKeyText, describeAnswer, questionType } = require('../utils/examScoring.js');
const { auditTimestamp } = require('../utils/audit.js');
const { VALID_POLICIES, calculateAttemptResult, enrichSubmissionsWithAttemptResult, integrityDecision, isAwaitingCorrection, normalizeScore } = require('../utils/submissionAttempts.js');
const {
    MANUAL_TYPES,
    buildCsv,
    MANUAL_TYPE_LABELS,
    consolidatedStudentAverage,
    isManualItemId,
    manualAssessmentTitleForSubmission,
    manualItemOfClass,
    createResolvedGroupKey,
    describeSubmissionGrade,
    examTitle,
    formatDateTimeBR,
    formatGradeBR,
    gradeCountsMismatch,
    gradeCriterionFor,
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
} = require('../utils/gradebook.js');
const { XLSX_CONTENT_TYPE } = require('../utils/tabularFile.js');
const { buildScopedClassGradebook } = require('../utils/studentReport.js');
const { assertClassOpen, classOfSubmission, classesOfSubmissions, classClosureView } = require('../utils/academicCalendar.js');
const studentIdentity = require('../utils/studentIdentity.js');
const runtimePaths = require('../runtimePaths.js');
const { effectiveStructure } = require('../utils/classContent.js');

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

// Contexto curso/turma das notas (Resultados, quadro, planilhas e boletim), com os
// alunos e turmas para situar registros antigos sem curso (ver gradebook.js).
function gradeScope(courseId, studentClass) {
    return { courseId, studentClass, students: db.memory.students || [], classes: db.memory.classes || [] };
}

const RESULT_POLICY_LABELS = { highest: 'Melhor nota', latest: 'Última tentativa', average: 'Média das consideradas', selected: 'Tentativa escolhida' };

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

function createAdminSubmissionsRouter() {
    const router = express.Router();

    // Obter submissões de provas
    router.get('/api/admin/submissions', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const submissions = db.memory.submissions;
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

    // Controla quais tentativas entram no resultado e como a nota consolidada é calculada.
    // Cada mudança fica na auditoria do aluno com a nota antes e depois (AVA-08).
    router.post('/api/admin/submissions/result-control', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { submissionId, action, policy } = req.body || {};
            const submissions = db.memory.submissions;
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
            db.memory.submissions = submissions;
            db.save();
            res.json({ success: true, submissions: refreshed });
        });
    });

    // Visualização completa e corrigida de uma tentativa.
    router.get('/api/admin/submissions/:id/review', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const submissions = db.memory.submissions;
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
            const submissions = db.memory.submissions;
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
            db.memory.submissions = submissions;
            db.save();
            res.json({ success: true, updated, published, skippedInvalid, skippedPendingCorrection });
        });
    });

    // Excluir registro de submissão. A entrega sai das listas e vai para a lixeira de
    // notas: a auditoria do aluno guarda uma cópia completa do registro, de onde ele
    // pode ser restaurado (AVA-08).
    router.post('/api/admin/submissions/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id, studentEmail, examKey } = req.body || {};
            const submissions = db.memory.submissions;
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
            db.memory.submissions = submissions.filter(item => !removedSet.has(item));
            db.save();
            res.json({ success: true, removed: removed.length, message: 'Registro de prova excluído com sucesso!' });
        });
    });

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
            const submissions = db.memory.submissions;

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
            db.memory.submissions = submissions;
            db.save();
            res.json({
                success: true,
                submissionId: restored.id,
                attemptNumber: restored.attemptNumber || 1,
                message: `Nota de ${student.name || student.email} restaurada (${restored.gradePublished === true ? 'publicada' : 'em revisão'})${restored.restoredFromAttemptNumber ? `, como tentativa ${restored.attemptNumber}` : ''}.`,
            });
        });
    });

    // Totais da prova para a tela de lançamento (prévia "Nota que será gravada",
    // placeholder do total e validação dos acertos), calculados como no lançamento.
    router.get('/api/admin/submissions/manual-context', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const examKey = String(req.query.examKey || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            const courseId = String(req.query.courseId || '').trim();
            if (!examKey || !studentClass) return res.status(400).json({ error: 'Turma e prova são obrigatórias.' });
            if (!adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Turma não autorizada para esta conta.' });
            const classes = db.memory.classes;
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

            const students = db.memory.students;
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
            const classes = db.memory.classes;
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

            const submissions = db.memory.submissions;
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
            db.memory.submissions = submissions;
            db.save();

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

    return router;
}

module.exports = { createAdminSubmissionsRouter, reviewAnswerFields, alternativeIsCorrect, loadManualExamQuestions, launchExamForClass, previousLaunchAttempts, newLaunchedSubmission };
