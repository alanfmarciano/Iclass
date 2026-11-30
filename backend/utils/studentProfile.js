// Perfil do aluno que vai para o navegador no login (H5b; SEG-10, SEG-16).
//
// O login do aluno devolvia o cadastro inteiro (responsável, telefones, acessibilidade,
// unidade, datas de acesso...), e o portal guardava tudo em localStorage
// ('iclass-v3-auth'): num computador de laboratório compartilhado, ou com um script
// injetado, esses dados ficavam à vista. O portal só usa estes campos: nome e nome
// social, e-mail, situação, turmas, cursos, pedidos de matrícula e a troca de senha
// pedida. Os outros dados continuam no servidor e nas telas do professor; a matrícula
// (número do aluno na escola) aparece em Minha conta, lida na hora por
// GET /api/student/account, sem ficar guardada no navegador.
//
// A tela faz o mesmo com o que já estava guardado (web/src/lib/studentProfile.js): o
// perfil antigo do navegador é reduzido a estes campos ao abrir o portal.

const STUDENT_SESSION_PROFILE_FIELDS = Object.freeze([
    'email',
    'name',
    'nomeSocial',
    'status',
    'studentClass',
    'period',
    'classes',
    'courses',
    'courseId',
    'currentCourseId',
    'enrollmentRequests',
    'mustChangePassword',
    'passwordChangeReason',
]);

function studentSessionProfile(student) {
    const profile = {};
    if (!student || typeof student !== 'object') return profile;
    STUDENT_SESSION_PROFILE_FIELDS.forEach(field => {
        if (Object.prototype.hasOwnProperty.call(student, field) && student[field] !== undefined) profile[field] = student[field];
    });
    return profile;
}

// Telefones do aluno em Minha conta (B18 / P4-S13, FUN-17): fora do perfil guardado no
// navegador, lidos na hora por GET /api/student/account (como a matrícula). O do
// responsável é lido como no resto do sistema (legalAcceptance.guardianOf): o do bloco do
// responsável, senão o campo solto guardianPhone. podeAlterarTelefone: o aluno muda os dois
// por POST /api/student/profile, menos no cadastro encerrado ou anonimizado.
function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function currentPhone(student) {
    return student && typeof student.phone === 'string' ? student.phone.trim() : '';
}

function currentGuardianPhone(student) {
    if (!student) return '';
    const guardian = isPlainObject(student.guardian) ? student.guardian : {};
    if (typeof guardian.phone === 'string' && guardian.phone.trim()) return guardian.phone.trim();
    return typeof student.guardianPhone === 'string' ? student.guardianPhone.trim() : '';
}

function studentPhones(student) {
    // students.js lido aqui dentro: ele não depende deste módulo, mas assim o perfil do
    // login continua sem carregar o resto do cadastro.
    const { isAnonymizedStudent, isClosedStudentStatus } = require('./students.js');
    const locked = !student || isAnonymizedStudent(student) || isClosedStudentStatus(student.status);
    return {
        phone: currentPhone(student),
        guardianPhone: currentGuardianPhone(student),
        podeAlterarTelefone: !locked,
    };
}

module.exports = { STUDENT_SESSION_PROFILE_FIELDS, studentSessionProfile, currentPhone, currentGuardianPhone, studentPhones };
