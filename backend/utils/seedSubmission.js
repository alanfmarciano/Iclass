// Entregas de prova da demonstração (fase 4, D1 = G5-S6; ENG-X2, contrato K9 do G5).
//
// Toda entrega de prova que o seed do TEST_MODE grava (routes/testmode.js e
// utils/demoExamSeed.js) nasce aqui: seedSubmission monta as respostas e quem dá a nota, os
// acertos e os pontos é o corretor do servidor (createSubmissionFromAttempt, o mesmo da
// entrega do aluno). Antes o seed escrevia a nota à mão, separada dos acertos, e a ficha
// em Resultados mostrava "Acertos 2/4" com nota 60 (46 das 72 entregas).
//
// seedSubmission(exam, student, acertos, options):
// - exam: { examKey, evaluation, application?, onlineConfig? }, ou a própria avaliação
//   ({ key, questions }). Com a aplicação, valem as questões do snapshot dela, como na prova
//   de verdade;
// - student: { name, email, studentClass?, courseId? };
// - acertos: quantas questões o aluno acerta (número inteiro). As respostas certas e as
//   erradas são montadas por tipo e conferidas no corretor antes: a certa vale os pontos
//   todos e a errada vale zero sem ir para o professor (fica em branco quando não há
//   resposta errada que dê zero, como na dissertativa). Questão que não tem resposta certa
//   automática (dissertativa, resposta curta sem respostas aceitas) não conta como acerto;
//   pedir mais acertos do que a prova tem fica no máximo dela. Quais questões são as certas
//   é escolhido de forma fixa: as primeiras, a partir da posição options.inicio, dando a volta;
//   ou { respostas }: as respostas prontas, no formato que o servidor guarda (letra, lista
//   de letras, { numero }, { texto }), como a regular da prova dos seis tipos;
// - options: id (o id da entrega, 'seed_...'), now (a hora da entrega), versao (versão
//   atribuída, 'A'), attemptId, attemptNumber, source ('student'), inicio e campos (o que
//   mais a entrega leva: publicação, tipo...). Os campos da nota (score, correctCount,
//   totalCount, pontos, gradedAnswers, examSnapshot, correcao) nunca vêm de fora: lança erro.
// Devolve a entrega pronta para gravar, ou null quando a prova não tem questão.
const { createSubmissionFromAttempt, questionsForAttempt } = require('./examGrading.js');
const {
    alternativeLetters, correctLetterFor, correctLettersFor, hasAnswer, normalizeShortAnswer, questionType, scoreQuestion,
} = require('./examScoring.js');

// O que só o corretor escreve na entrega (e o que identifica de quem e de qual prova ela é).
const GRADE_FIELDS = Object.freeze([
    'id', 'student', 'examKey', 'applicationId', 'attemptId', 'score', 'correctCount', 'totalCount',
    'pointsEarned', 'pointsPossible', 'gradedAnswers', 'assignedVersion', 'examSnapshot', 'correcao', 'answeredCount',
]);

// Número no jeito que o aluno digita ('12,5').
function typedNumber(value) {
    return String(value).replace('.', ',');
}

// Respostas candidatas de uma questão, na ordem de preferência. certa: as que podem dar os
// pontos todos; errada: as que podem dar zero (null = em branco, a última saída).
function candidates(question, certa) {
    const type = questionType(question);
    const letters = alternativeLetters(question);
    if (type === 'multiple_choice' || type === 'true_false') {
        const correct = correctLetterFor(question);
        const pool = type === 'true_false' && !letters.length ? ['A', 'B'] : letters;
        return certa ? [correct] : [...pool.filter(letter => letter !== correct), null];
    }
    if (type === 'multiple_answer') {
        const correct = correctLettersFor(question);
        const wrong = letters.filter(letter => !correct.includes(letter));
        return certa ? [correct] : [wrong, wrong.slice(0, 1)].filter(list => list.length).concat([null]);
    }
    if (type === 'numeric') {
        const value = Number(question?.numeric?.value);
        if (!Number.isFinite(value)) return certa ? [] : [null];
        const far = value + Math.max(0, Number(question?.numeric?.tolerance) || 0) + Math.max(10, Math.abs(value));
        return certa ? [{ numero: typedNumber(value) }, { numero: String(value) }] : [{ numero: typedNumber(far) }, null];
    }
    if (type === 'short_answer') {
        const accepted = (Array.isArray(question?.acceptedAnswers) ? question.acceptedAnswers : [])
            .filter(text => typeof text === 'string' && text.trim());
        if (certa) return accepted.map(text => ({ texto: text.trim() }));
        const taken = new Set(accepted.map(normalizeShortAnswer));
        return [{ texto: 'Não sei' }, { texto: 'Não lembro a resposta' }].filter(item => !taken.has(normalizeShortAnswer(item.texto))).concat([null]);
    }
    // Dissertativa: não há acerto automático; em branco vale zero sem esperar o professor.
    return certa ? [] : [null];
}

// A primeira candidata que o corretor conta como o pedido (undefined quando nenhuma serve).
function answerThatScores(question, certa) {
    return candidates(question, certa).find(answer => {
        const scored = scoreQuestion(question, answer);
        if (scored.pending) return false;
        return certa
            ? scored.isCorrect === true && scored.pointsEarned === scored.pointsPossible && scored.pointsPossible > 0
            : scored.isCorrect !== true && scored.pointsEarned === 0;
    });
}

// Respostas com `acertos` questões certas e o resto errado (ou em branco), sobre as questões
// que o corretor vai usar. { answers, acertos } com o número de acertos que cabe na prova.
function seedAnswers(questions, acertos, { inicio = 0 } = {}) {
    if (!Number.isInteger(acertos)) throw new TypeError('seedSubmission: acertos é o número de questões certas (inteiro) ou { respostas }.');
    const list = Array.isArray(questions) ? questions : [];
    const plans = list.map(question => ({
        number: Number(question.originalNumber),
        right: answerThatScores(question, true),
        wrong: answerThatScores(question, false),
    }));
    const gradable = plans.filter(plan => plan.right !== undefined);
    const wanted = Math.max(0, Math.min(acertos, gradable.length));
    const offset = gradable.length ? ((Math.trunc(Number(inicio) || 0) % gradable.length) + gradable.length) % gradable.length : 0;
    const chosen = new Set(Array.from({ length: wanted }, (_, index) => gradable[(offset + index) % gradable.length].number));
    const answers = {};
    plans.forEach(plan => {
        const answer = chosen.has(plan.number) ? plan.right : plan.wrong;
        if (answer !== null && answer !== undefined) answers[plan.number] = answer;
    });
    return { answers, acertos: wanted };
}

function examParts(exam) {
    const source = exam && typeof exam === 'object' ? exam : {};
    const isEvaluation = Array.isArray(source.questions) && !source.evaluation;
    const evaluation = isEvaluation ? source : (source.evaluation || null);
    return {
        evaluation,
        application: isEvaluation ? null : (source.application || null),
        onlineConfig: isEvaluation ? null : (source.onlineConfig || null),
        examKey: String((isEvaluation ? source.key : (source.examKey || source.application?.examKey || evaluation?.key)) || ''),
    };
}

function seedSubmission(exam, student, acertos, options = {}) {
    const { evaluation, application, onlineConfig, examKey } = examParts(exam);
    const email = String(student?.email || '').trim().toLowerCase();
    if (!examKey || !email) throw new TypeError('seedSubmission: falta a prova (examKey) ou o e-mail do aluno.');
    const extra = options.campos && typeof options.campos === 'object' ? options.campos : {};
    const forbidden = Object.keys(extra).filter(key => GRADE_FIELDS.includes(key));
    if (forbidden.length) throw new Error(`seedSubmission: a nota sai do corretor; não mande ${forbidden.join(', ')} em campos.`);

    const state = {
        studentEmail: email,
        examKey,
        attemptId: options.attemptId || null,
        attemptNumber: Number(options.attemptNumber) || 1,
        assignedVersion: String(options.versao || 'A').toUpperCase(),
        studentClass: application?.studentClass || student.studentClass || '',
        courseId: application?.courseId || student.courseId || null,
    };
    const { questions } = questionsForAttempt({ application, onlineConfig, state, evaluation });
    if (!questions.length) return null;
    const answers = acertos && typeof acertos === 'object' && !Array.isArray(acertos)
        ? { ...(acertos.respostas || {}) }
        : seedAnswers(questions, acertos, { inicio: options.inicio }).answers;

    const submission = createSubmissionFromAttempt({
        application,
        onlineConfig,
        state,
        evaluation,
        student: { name: student.name, email, studentClass: state.studentClass, courseId: state.courseId },
        answers,
        source: options.source || 'student',
        now: Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now(),
    });
    if (options.id) submission.id = String(options.id);
    submission.answeredCount = Object.values(answers).filter(hasAnswer).length;
    return Object.assign(submission, extra);
}

module.exports = {
    GRADE_FIELDS,
    answerThatScores,
    seedAnswers,
    seedSubmission,
};
