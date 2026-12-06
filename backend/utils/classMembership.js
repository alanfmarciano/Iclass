// Turmas de um aluno: a única definição de cada regra (fase 4, F1b e F1c; ENG-11, decisão
// D12 do G5). Antes havia cópias em middlewares.js, utils/studentAnalytics.js, admin.js e
// student.js. Sem banco e sem rede.
//
// O aluno guarda as turmas em `classes` (texto, no formato antigo, ou { name, courseId,
// desde... }); cadastro de versão antiga pode ter só `studentClass`.
//
// Perguntas diferentes, com regras diferentes de propósito (cada uma é a de antes da
// divisão, sem mudar comportamento):
// - studentBelongsToClass(aluno, turma): o portal do aluno e tudo que libera dado de turma
//   para ele (prova, conteúdo, fórum, arquivos). Vale só a matrícula aprovada em `classes`;
//   o autocadastro nasce com `classes` vazio e só ganha a turma quando o instrutor aprova.
// - studentInClassRoster(aluno, nomeDaTurma, curso): a lista da turma no painel do
//   professor (contagens, filtros, avisos, chamada). Aceita o cadastro antigo só com
//   `studentClass` e usa o curso do cadastro para a entrada sem curso.
// - studentInClass(aluno, nomeDaTurma, curso): a mesma lista da turma, sem diferenciar
//   maiúsculas, para as telas que vieram de utils/students.js (tarefas, diário,
//   responsáveis, Monitor, configuração da prova, alunos). Veio de lá na F1c com
//   studentClassEntries, classEntryName e classEntryCourseId, que o cadastro do aluno
//   continua reexportando.
// - studentInClassForExamMaintenance(aluno, turma): "Limpar estado de prova" e "Resetar
//   sala" (Sistema). Sem diferenciar maiúsculas, como o studentInClass, mas a entrada em
//   objeto vale só com o curso dela (sem curso, vale para qualquer curso); o curso do
//   cadastro só serve à entrada em texto. Era o studentInClass local do adminSystem.js,
//   trazido na F1c com a regra de antes (rodada de ajuste 2).
//
// Ninguém copia estas regras em outro arquivo: o helpers-unicos.test.js procura a
// leitura `classes`/`studentClass` fora daqui e só aceita a lista de exceções dele.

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

// ---- Matrículas normalizadas (vieram de utils/students.js, DES-03) ----
// `classes` guarda strings (legado) ou objetos { name, courseId, period };
// `studentClass` é sempre o NOME (string) da turma principal. Fluxos antigos
// (aprovação de matrícula seguida de matrícula em lote, cadastro com turmas em
// objeto) gravavam o objeto em `studentClass` e derrubavam quem chamava
// .toLowerCase() nele (o Monitor da prova devolvia 500 em todas as turmas).
function classEntryName(entry) {
    if (typeof entry === 'string') return entry.trim();
    if (entry && typeof entry === 'object') return String(entry.name || entry.className || '').trim();
    if (typeof entry === 'number') return String(entry);
    return '';
}

function classEntryCourseId(entry) {
    return entry && typeof entry === 'object' ? String(entry.courseId || '').trim() : '';
}

// Lista normalizada das matrículas do aluno: [{ name, courseId }]. Usa `classes`
// quando há turmas; senão cai em `studentClass` (registros muito antigos).
function studentClassEntries(student) {
    if (!student) return [];
    const raw = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    const fallbackCourseId = String(student.courseId || '').trim();
    return raw
        .map(entry => ({ name: classEntryName(entry), courseId: classEntryCourseId(entry) || fallbackCourseId }))
        .filter(entry => entry.name);
}

// O aluno está matriculado na turma `className` (do curso `courseId`, quando
// informado)? Compara sem diferenciar maiúsculas. Entradas sem curso valem
// para qualquer curso (dados legados).
function studentInClass(student, className, courseId) {
    const wanted = String(className || '').trim().toLowerCase();
    if (!wanted) return false;
    const wantedCourse = String(courseId || '').trim();
    return studentClassEntries(student).some(entry =>
        entry.name.toLowerCase() === wanted
        && (!wantedCourse || !entry.courseId || entry.courseId === wantedCourse));
}

// O aluno está na turma `cls` ({ name, courseId }) para "Limpar estado de prova" e
// "Resetar sala"? A regra do adminSystem.js antes da divisão, sem mudança: nome sem
// diferenciar maiúsculas nem espaços nas pontas; a entrada em objeto usa só o curso dela
// (sem curso, qualquer curso serve) e a entrada em texto usa o curso do cadastro.
function studentInClassForExamMaintenance(student, cls) {
    const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    const memberships = Array.isArray(student?.classes) && student.classes.length
        ? student.classes
        : (student?.studentClass ? [student.studentClass] : []);
    return memberships.some(item => {
        const name = typeof item === 'string' ? item : (item && (item.name || item.className));
        const courseId = item && typeof item === 'object' ? item.courseId : (student.courseId || null);
        return !!name && sameName(name, cls.name) && (!courseId || !cls.courseId || String(courseId) === String(cls.courseId));
    });
}

module.exports = {
    studentClassNames,
    studentBelongsToClass,
    studentInClassRoster,
    classEntryName,
    classEntryCourseId,
    studentClassEntries,
    studentInClass,
    studentInClassForExamMaintenance,
};
