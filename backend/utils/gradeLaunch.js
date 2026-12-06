// ---------------------------------------------------------------------------
// Lançamento de nota pelo professor: as regras que o lançamento manual
// (POST /api/admin/submissions/create, routes/adminSubmissions.js) e a importação de notas
// por planilha (routes/adminGradeImport.js, C21 / P4-S15) usam iguais. Moravam no admin.js;
// na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) vieram para cá, porque
// são de mais de um roteador do painel (o admin.js só monta roteadores, contrato K5).
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const runtimePaths = require('../runtimePaths.js');
const { getCourseForClass, isCourseExamKey } = require('../middlewares.js');
const { parseEvaluationMarkdown } = require('./parser.js');
const { isManualItemId, manualItemOfClass } = require('./gradebook.js');
const { effectiveStructure } = require('./classContent.js');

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

module.exports = { loadManualExamQuestions, launchExamForClass, previousLaunchAttempts, newLaunchedSubmission };
