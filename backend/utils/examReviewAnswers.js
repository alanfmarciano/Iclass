// Resposta de cada questão na revisão do professor: a revisão da entrega (Resultados,
// adminSubmissions.js) e a do Monitor (adminLiveExam.js) mostram o mesmo (fase 4, F1b;
// ENG-11, decisão D10 do G5: helper que mais de um roteador do painel usa fica em utils).
// Saiu do admin.js sem mudar nada.
const { seenLetterFor } = require('./examAnswerIds.js');
const { DEFAULT_POINTS, answerKeyText, describeAnswer, questionType } = require('./examScoring.js');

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

module.exports = { reviewAnswerFields, alternativeIsCorrect };
