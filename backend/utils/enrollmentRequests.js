// Pedidos de matrícula e mudança de turma do aluno, pelo painel (fase 4, F1b; ENG-11,
// decisão D10 do G5: helpers que mais de um roteador do painel usa ficam em utils). Saíram
// do admin.js sem mudar nada: os pedidos de matrícula (adminEnrollment.js), a ficha e o
// cadastro do aluno (adminStudents.js) e o painel inicial (adminDashboard.js) usam daqui.
const db = require('../database.js');
const { adminCanAccessCourse } = require('../middlewares.js');
const { hasAdminCapability } = require('./adminPermissions.js');
const settingsUtil = require('./settings.js');
const { isClassClosed } = require('./academicCalendar.js');
const enrollmentHistory = require('./enrollmentHistory.js');

// Datas da matrícula (B10 / P2-S9): o que muda as turmas do aluno passa por aqui, para a
// matrícula nova ganhar 'desde' e a que saiu ir para o histórico (utils/enrollmentHistory.js).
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

// Aprovar matrícula (D16 do P4): o administrador e quem tiver enrollments.approve
// (Secretaria); o professor continua sem. Quem não é o administrador só vê, aprova e
// recusa pedido de curso do próprio escopo (as escolas da Secretaria).
function canApproveEnrollments(account) {
    return hasAdminCapability(account, 'enrollments.approve');
}

module.exports = { enrollmentChange, withEnrollmentChange, enrollmentStatusChange, enrollmentRows, canApproveEnrollments };
