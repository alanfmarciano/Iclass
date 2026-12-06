// Aplicação de prova vista pelo aluno: o título que ele vê e se ele pode ver a aplicação.
// Saiu do student.js na divisão por domínio (fase 4, F1c; ENG-11, decisão D10 do G5),
// porque a prova do aluno (routes/studentExam.js) e o sino (routes/studentContent.js) usam
// as mesmas regras. Sem mudar comportamento.
const db = require('../database.js');
const { getCourseForClass } = require('../middlewares.js');
const { effectiveStructure } = require('./classContent.js');
const { manualAssessmentTitle } = require('./gradebook.js');
const { applicationParticipant, findOpenAttemptState } = require('./examApplications.js');
const { countStudentExamAttempts } = require('./examAttempts.js');

// Título da prova para o aluno: o da avaliação, o da unidade da estrutura da turma, o da
// avaliação manual (B6) ou a própria chave, sem os sublinhados.
function studentApplicationLabel(application, cls) {
    const evaluation = db.memory.evaluations?.[application.examKey];
    if (evaluation?.title || evaluation?.name) return evaluation.title || evaluation.name;

    const course = getCourseForClass(cls);
    const structure = effectiveStructure(course?.id, cls?.name)?.structure || course?.structure || db.memory.courseStructure || [];
    for (const module of structure) {
        const unit = (module?.units || []).find(item => item?.avaliacaoKey === application.examKey);
        if (unit?.name || unit?.title) return unit.name || unit.title;
    }
    // Avaliação manual da turma (B6): o título dela, primeiro na turma do aluno.
    const manual = manualAssessmentTitle(cls ? [cls] : [], application.examKey)
        || manualAssessmentTitle(db.memory.classes || [], application.examKey);
    if (manual) return manual;
    return String(application.examKey || 'Prova').replace(/_/g, ' ');
}

// O aluno tem tentativa (aberta ou entregue) nesta aplicação? Quem tem continua vendo a
// aplicação mesmo fora da lista de participantes (nunca some uma prova que ele fez).
function hasOwnAttemptIn(application, studentEmail, cls) {
    if (findOpenAttemptState(db.memory.studentExamState, { applicationId: application.id, studentEmail })) return true;
    return countStudentExamAttempts(db.memory.submissions, {
        studentEmail,
        examKey: application.examKey,
        courseId: application.courseId || cls?.courseId,
        applicationId: application.id,
    }) > 0;
}

// Aplicação que o aluno pode ver: está na lista dela (applicationParticipant; sem lista,
// a turma inteira) ou já tem tentativa nela (P3-S7, D15).
function applicationVisibleToStudent(application, studentEmail, cls) {
    return applicationParticipant(application, studentEmail) || hasOwnAttemptIn(application, studentEmail, cls);
}

module.exports = { studentApplicationLabel, hasOwnAttemptIn, applicationVisibleToStudent };
