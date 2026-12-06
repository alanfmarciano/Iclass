// Turma de uma dúvida do fórum. Saiu do student.js na divisão por domínio (fase 4, F1c;
// ENG-11, decisão D10 do G5), porque o fórum (routes/forum.js) e o sino do aluno
// (routes/studentContent.js) usam a mesma regra. Sem mudar comportamento. O arquivo é da
// trilha D (contrato C10 do G4): o D12 acrescenta aqui resolveForumClassId, a regra única de
// turma da dúvida, e inferLegacyForumContext passa a ser o adaptador dele.
//
// A dúvida nova grava courseId e studentClass. A antiga, sem turma, tem a turma inferida
// pelo aluno: a única turma em que ele tem matrícula aprovada e que tem o tópico da dúvida
// ('geral' vale para qualquer turma). Sem turma única, null.
const db = require('../database.js');
const { getCourseItemKeys } = require('../middlewares.js');
const { studentBelongsToClass } = require('./classMembership.js');

// Dúvida antiga sem turma: a turma inferida pelo aluno fica gravada na dúvida (quem chama
// grava). persist: false (pré-visualização) só calcula, sem mudar a dúvida.
function inferLegacyForumContext(comment, { persist = true } = {}) {
    if (comment?.courseId || comment?.studentClass) return comment ? { courseId: String(comment.courseId || ''), studentClass: String(comment.studentClass || '') } : null;
    const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(comment?.studentEmail || '').toLowerCase());
    if (!student) return null;
    const matches = (db.memory.classes || []).filter(cls => studentBelongsToClass(student, cls))
        .filter(cls => comment.key === 'geral' || getCourseItemKeys(cls).has(comment.key));
    if (matches.length !== 1) return null;
    if (!persist) return { courseId: String(matches[0].courseId || ''), studentClass: String(matches[0].name || '') };
    comment.courseId = String(matches[0].courseId || '');
    comment.studentClass = String(matches[0].name || '');
    return { courseId: comment.courseId, studentClass: comment.studentClass };
}

module.exports = { inferLegacyForumContext };
