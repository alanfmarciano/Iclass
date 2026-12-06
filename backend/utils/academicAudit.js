// Auditoria de turmas, cursos, conteúdo e biblioteca (fase 4, F1b; ENG-11, decisão D10 do
// G5: helper que mais de um roteador do painel usa fica em utils). Saiu do admin.js sem
// mudar nada; usam daqui adminClasses.js, adminContent.js e adminLibrary.js.
const db = require('../database.js');
const { recordAudit } = require('./audit.js');

// Turmas, cursos e conteúdo: atalho para recordAudit (utils/audit.js). A categoria sai
// do nome da ação (class_* e course_* em 'academic', content_* em 'content', como na
// leitura das entradas antigas). Continua gravando type/actorEmail/target/at, que as
// entradas antigas já tinham, e before/after viram uma cópia (antes a turma ia por
// referência e a entrada mudava junto com a turma).
function recordAcademicAudit(req, actor, type, target, before, after) {
    const timestamp = Date.now();
    const scope = target && typeof target === 'object' ? target : {};
    recordAudit(db.memory, {
        req,
        actor,
        action: type,
        courseId: scope.courseId || undefined,
        studentClass: scope.className || undefined,
        before: before || null,
        after: after || null,
    }, { timestamp, legacy: { type, actorEmail: actor && actor.email, target, at: timestamp } });
}

module.exports = { recordAcademicAudit };
