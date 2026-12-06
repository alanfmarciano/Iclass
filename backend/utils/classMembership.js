// Turmas de um aluno: a única definição de cada regra (fase 4, F1b e F1c; ENG-11, decisão
// D12 do G5). Antes havia cópias em middlewares.js, utils/studentAnalytics.js, admin.js e
// student.js. Sem banco e sem rede.
//
// O aluno guarda as turmas em `classes` (texto, no formato antigo, ou { name, courseId,
// desde... }); cadastro de versão antiga pode ter só `studentClass`.
//
// Duas perguntas diferentes, com regras diferentes de propósito (cada uma é a de antes da
// divisão, sem mudar comportamento):
// - studentBelongsToClass(aluno, turma): o portal do aluno e tudo que libera dado de turma
//   para ele (prova, conteúdo, fórum, arquivos). Vale só a matrícula aprovada em `classes`;
//   o autocadastro nasce com `classes` vazio e só ganha a turma quando o instrutor aprova.
// - studentInClassRoster(aluno, nomeDaTurma, curso): a lista da turma no painel do
//   professor (contagens, filtros, avisos, chamada). Aceita o cadastro antigo só com
//   `studentClass` e usa o curso do cadastro para a entrada sem curso.

// Nomes das turmas do aluno (as entradas sem nome ficam de fora). Aceita aluno nulo e
// `classes` que não é lista (cadastro estragado): vale então o `studentClass`.
function studentClassNames(student) {
    const values = student && Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student && student.studentClass ? [student.studentClass] : []);
    return values.map(item => typeof item === 'string' ? item : item && item.name).filter(Boolean);
}

// Matrícula aprovada: a turma precisa estar em `classes` do aluno. O autocadastro
// nasce com `classes` vazio e só ganha a turma quando o instrutor aprova a matrícula.
// `cls` é a turma gravada ({ name, courseId }).
function studentBelongsToClass(studentRecord, cls) {
    if (!studentRecord || !cls || !cls.name) return false;

    const memberships = studentRecord.classes || (studentRecord.studentClass ? [studentRecord.studentClass] : []);
    return memberships.some(item => {
        if (typeof item === 'string') {
            return item === cls.name;
        }

        if (!item || typeof item !== 'object') {
            return false;
        }

        const sameClass = item.name === cls.name;
        const sameCourse = !cls.courseId || !item.courseId || item.courseId === cls.courseId;
        return sameClass && sameCourse;
    });
}

// O aluno está na lista da turma `className` do curso `courseId` (painel do professor)?
// Entrada sem curso (formato antigo) vale para qualquer curso, com o curso do cadastro
// como reserva; sem courseId no pedido, vale a turma de qualquer curso. Era o
// studentBelongsToClass do admin.js (F1b), com outro nome desde a F1c para não ser
// confundido com o do portal do aluno, acima.
function studentInClassRoster(student, className, courseId) {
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

module.exports = { studentClassNames, studentBelongsToClass, studentInClassRoster };
