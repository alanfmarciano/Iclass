// Turmas de um aluno (fase 4, F1b; ENG-11, decisão D12 do G5): as duas funções que o
// admin.js tinha e que agora os roteadores do painel dividem (matrícula, chamada, avisos,
// turmas, painel inicial e o arquivamento de curso). Sem banco e sem rede.
//
// O aluno guarda as turmas em `classes` (texto, no formato antigo, ou { name, courseId,
// desde... }); cadastro de versão antiga pode ter só `studentClass`. A F1c junta aqui as
// cópias que ainda moram em middlewares.js e utils/studentAnalytics.js.

// Nomes das turmas do aluno (as entradas sem nome ficam de fora).
function studentClassNames(student) {
    const raw = student.classes && student.classes.length ? student.classes : (student.studentClass ? [student.studentClass] : []);
    return raw.map(cls => typeof cls === 'string' ? cls : cls && cls.name).filter(Boolean);
}

// O aluno é da turma `className` do curso `courseId`? Entrada sem curso (formato antigo)
// vale para qualquer curso, com o curso do cadastro como reserva; sem courseId no pedido,
// vale a turma de qualquer curso.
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

module.exports = { studentClassNames, studentBelongsToClass };
