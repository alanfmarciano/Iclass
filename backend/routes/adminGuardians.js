// ---------------------------------------------------------------------------
// Aviso ao responsável e registro do contato pelo painel (fase 3, B19 / P5-S8, FUN-11;
// D1 a D5 do P5).
//
// GET  /api/admin/guardian-notices/student?courseId&studentClass&email&motivo&de&ate
//      (&reuniaoData&reuniaoHora&reuniaoLocal)    aviso de um aluno, com o texto pronto,
//                                                  os links e os 3 últimos contatos
// GET  /api/admin/guardian-notices/class?courseId&studentClass&motivo&de&ate
//      &somente=faltosos|todos&maiores=0|1&minFaltas&groupId
//                                                  avisos da turma (até 200 alunos): a
//                                                  faixa da Chamada e o comunicado em lote
//                                                  impresso (B20), com o mínimo de faltas e
//                                                  o grupo do relatório 'Responsáveis a
//                                                  avisar'
// POST /api/admin/guardian-contacts               "Marcar como avisado" (um aluno)
// POST /api/admin/guardian-contacts/batch         comunicado entregue em lote (impresso
//                                                  ou pessoalmente; "Marcar como entregues"
//                                                  do comunicado aos responsáveis, B20)
// GET  /api/admin/guardian-contacts?courseId&studentClass&email&de&ate
//                                                  histórico (do mais antigo ao mais novo)
// GET  /api/admin/guardian-contacts?email          histórico do aluno em todas as turmas
//                                                  do escopo, com a lista das turmas
//                                                  (a ficha acha a turma de onde ele saiu)
//
// Regras:
// - Permissão 'page.students' no guarda (adminPermissions.js, regras /guardian-notices e
//   /guardian-contacts). A coordenação (só consulta) lê os avisos e o histórico; o POST
//   dela recebe 403 read_only_account no guarda. Escopo: a turma da query ou do corpo no
//   guarda e de novo aqui; o aluno (email) no guarda (findScopedStudentEmail) e aqui
//   precisa estar na turma. Exceções (D4, a prova de que a escola avisou não some): o
//   histórico e a correção ('corrige' de um contato dele nesta turma) valem também para
//   o aluno que saiu da turma. A exceção é da matrícula, não do escopo: a conta precisa
//   continuar enxergando o aluno (adminCanAccessStudent; o administrador e a secretaria e
//   a coordenação da escola dele). O professor enxerga só os alunos das turmas que dá
//   agora, então o aluno que saiu da turma dele fica fora, como na ficha e na Chamada (403
//   no guarda, e o histórico da turma inteira vem sem as linhas dele). Pelo mesmo motivo,
//   a secretaria e a coordenação só continuam vendo enquanto o aluno estiver em alguma
//   turma da escola delas: se ele ficou sem turma nenhuma ou foi para turma de outra
//   escola, sai do escopo delas (como em Alunos), e só o administrador vê o histórico e
//   corrige o contato da turma antiga.
// - O IClass não manda nada (D1): o servidor só monta o texto e os links; quem clica abre
//   o aplicativo do próprio aparelho. Links só com settings.comunicacao.linksExternos.
// - Notas só pelo boletim (buildStudentReport) e só para quem lê nota
//   (canReadStudentGrades): o Professor auxiliar vê o aviso de faltas e o acompanhamento
//   sem as notas (aviso 'notas_ocultas').
// - Registro do contato: append em guardianContacts, auditoria na mesma gravação
//   (db.save({ only: ['guardianContacts', 'auditLogs'] })), categoria 'student'.
//   Registrar contato não é lançamento de nota nem de frequência: vale também em turma
//   encerrada.
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { adminCanAccessClass, adminCanAccessStudent, filterStudentsForAdmin, findClassByNameAndCourse, validateAdmin } = require('../middlewares.js');
const { outOfScopeMessage } = require('../utils/adminRoles.js');
const { canReadStudentGrades } = require('../utils/adminPermissions.js');
const { recordAudit } = require('../utils/audit.js');
const { findGroup, groupMemberEmails, isGroupArchived } = require('../utils/classGroups.js');
const { isCourseDeleted } = require('../utils/contentAccess.js');
const notices = require('../utils/guardianNotice.js');
const settingsUtil = require('../utils/settings.js');
const { normalizeEmail, studentInClass, isAnonymizedStudent } = require('../utils/students.js');
const { body, bool, int, list, oneOf, query, str } = require('../utils/inputSchema.js');
const { REPORT_LIMITS } = require('../utils/reports.js');

const { LIMITS } = notices;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const EMAIL_MAX = 254;
const FLAG_VALUES = ['', '0', '1', 'true', 'false', 'sim', 'nao'];

const CLASS_FIELDS = {
    courseId: str({ max: 100, required: true, label: 'curso' }),
    studentClass: str({ max: 100, required: true, label: 'turma' }),
};
const PERIOD_FIELDS = {
    de: str({ max: 10, pattern: DATE_PATTERN, label: 'data inicial' }),
    ate: str({ max: 10, pattern: DATE_PATTERN, label: 'data final' }),
};
const MEETING_FIELDS = {
    reuniaoData: str({ max: 10, pattern: DATE_PATTERN, label: 'data da reunião' }),
    reuniaoHora: str({ max: 5, pattern: TIME_PATTERN, label: 'hora da reunião' }),
    reuniaoLocal: str({ max: LIMITS.meetingPlaceMax, label: 'local da reunião' }),
};

const SCHEMAS = Object.freeze({
    student: query({
        ...CLASS_FIELDS,
        email: str({ max: EMAIL_MAX, required: true, label: 'aluno' }),
        motivo: oneOf(notices.NOTICE_REASONS, { label: 'motivo' }),
        ...PERIOD_FIELDS,
        ...MEETING_FIELDS,
    }),
    classNotices: query({
        ...CLASS_FIELDS,
        motivo: oneOf(notices.NOTICE_REASONS, { label: 'motivo' }),
        ...PERIOD_FIELDS,
        ...MEETING_FIELDS,
        somente: oneOf(['faltosos', 'todos'], { label: 'quem entra' }),
        maiores: oneOf(FLAG_VALUES, { label: 'maiores de idade' }),
        // O mesmo mínimo do relatório 'Responsáveis a avisar' (B20): só com somente=faltosos.
        minFaltas: int({ min: REPORT_LIMITS.faltasMin, max: REPORT_LIMITS.faltasMax, coerce: true, label: 'mínimo de faltas' }),
        groupId: str({ max: 80, label: 'grupo' }),
    }),
    // Turma ou só o aluno (as duas coisas juntas também): conferido na rota.
    history: query({
        courseId: str({ max: 100, label: 'curso' }),
        studentClass: str({ max: 100, label: 'turma' }),
        email: str({ max: EMAIL_MAX, label: 'aluno' }),
        ...PERIOD_FIELDS,
    }),
    record: body({
        ...CLASS_FIELDS,
        email: str({ max: EMAIL_MAX, required: true, label: 'aluno' }),
        motivo: oneOf(notices.CONTACT_REASONS, { required: true, label: 'motivo' }),
        canal: oneOf(notices.CHANNELS, { required: true, label: 'como avisou' }),
        ...PERIOD_FIELDS,
        observacao: str({ max: LIMITS.observacaoMax, label: 'observação' }),
        autorizadoPeloAluno: bool({ label: 'o aluno autorizou' }),
        corrige: str({ max: 64, nullable: true, label: 'contato corrigido' }),
    }),
    batch: body({
        ...CLASS_FIELDS,
        emails: list(str({ max: EMAIL_MAX, label: 'aluno' }), { max: LIMITS.batchMax, required: true, label: 'alunos' }),
        motivo: oneOf(notices.CONTACT_REASONS, { required: true, label: 'motivo' }),
        canal: oneOf(notices.BATCH_CHANNELS, { required: true, label: 'como entregou' }),
        ...PERIOD_FIELDS,
        autorizados: list(str({ max: EMAIL_MAX, label: 'aluno' }), { max: LIMITS.batchMax, label: 'maiores que autorizaram' }),
    }),
});

function sendFailure(res, result) {
    const payload = { success: false, error: result.error };
    if (result.field) payload.field = result.field;
    if (result.code) payload.code = result.code;
    return res.status(result.status || 400).json(payload);
}

function flag(value) {
    return ['1', 'true', 'sim'].includes(String(value || '').trim().toLowerCase());
}

// Turma do pedido, existente, de curso ativo e no escopo da conta. { cls, course } ou null
// (já respondeu).
function scopedClass(res, account, courseIdValue, studentClassValue) {
    const courseId = String(courseIdValue || '').trim();
    const studentClass = String(studentClassValue || '').trim();
    const cls = courseId && studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
    const course = cls ? (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId)) : null;
    if (!cls || !course || isCourseDeleted(course)) {
        sendFailure(res, { status: 404, error: 'Turma não encontrada.', field: 'studentClass' });
        return null;
    }
    if (!adminCanAccessClass(account, cls.name, cls.courseId)) {
        sendFailure(res, { status: 403, error: outOfScopeMessage(account, 'A turma solicitada'), field: 'studentClass' });
        return null;
    }
    return { cls, course };
}

// Contatos (linhas cruas) do aluno numa turma.
function contactsOf(email, courseId, studentClass) {
    const mail = normalizeEmail(email);
    return (Array.isArray(db.memory.guardianContacts) ? db.memory.guardianContacts : [])
        .filter(row => row && typeof row === 'object'
            && normalizeEmail(row.studentEmail) === mail
            && String(row.courseId || '') === String(courseId)
            && String(row.studentClass || '') === String(studentClass));
}

// Aluno do pedido: cadastrado, matriculado na turma e no escopo da conta. formerOk(aluno)
// aceita também quem saiu da turma (histórico e correção).
function scopedStudent(res, account, cls, emailValue, formerOk = null) {
    const email = normalizeEmail(emailValue);
    const student = email ? (db.memory.students || []).find(item => item && normalizeEmail(item.email) === email) : null;
    if (student && !adminCanAccessStudent(account, student)) {
        sendFailure(res, { status: 403, error: outOfScopeMessage(account, 'O aluno solicitado'), field: 'email' });
        return null;
    }
    if (!student || (!studentInClass(student, cls.name, cls.courseId) && !(formerOk && formerOk(student)))) {
        sendFailure(res, { status: 404, error: 'Aluno não encontrado nesta turma.', field: 'email', code: 'student_not_found' });
        return null;
    }
    return student;
}

function noticeOptions(q, account, found, period, meeting) {
    return {
        cls: found.cls,
        course: found.course,
        motivo: q.motivo || 'faltas',
        de: period.de,
        ate: period.ate,
        autor: account && account.name,
        withGrades: canReadStudentGrades(account),
        reuniao: meeting,
    };
}

function limits() {
    return {
        periodoMaxDias: LIMITS.periodMaxDays,
        observacaoMax: LIMITS.observacaoMax,
        loteMax: LIMITS.batchMax,
        turmaMax: LIMITS.classMax,
    };
}

function createAdminGuardiansRouter() {
    const router = express.Router();

    router.get('/api/admin/guardian-notices/student', (req, res) => validateAdmin(req, res, (config, account) => {
        const q = SCHEMAS.student.check(req, res);
        if (!q) return undefined;
        const found = scopedClass(res, account, q.courseId, q.studentClass);
        if (!found) return undefined;
        const student = scopedStudent(res, account, found.cls, q.email);
        if (!student) return undefined;
        if (isAnonymizedStudent(student)) return sendFailure(res, { status: 409, error: 'O cadastro deste aluno foi anonimizado.', code: 'student_anonymized' });
        const period = notices.resolvePeriod({ de: q.de, ate: q.ate });
        if (!period.ok) return sendFailure(res, period);
        const meeting = notices.resolveMeeting({ data: q.reuniaoData, hora: q.reuniaoHora, local: q.reuniaoLocal });
        if (!meeting.ok) return sendFailure(res, meeting);
        const aviso = notices.buildGuardianNotice(db.memory, student, { ...noticeOptions(q, account, found, period, meeting), withHistory: true });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, aviso, limites: limits() });
    }));

    router.get('/api/admin/guardian-notices/class', (req, res) => validateAdmin(req, res, (config, account) => {
        const q = SCHEMAS.classNotices.check(req, res);
        if (!q) return undefined;
        const found = scopedClass(res, account, q.courseId, q.studentClass);
        if (!found) return undefined;
        const period = notices.resolvePeriod({ de: q.de, ate: q.ate });
        if (!period.ok) return sendFailure(res, period);
        const meeting = notices.resolveMeeting({ data: q.reuniaoData, hora: q.reuniaoHora, local: q.reuniaoLocal });
        if (!meeting.ok) return sendFailure(res, meeting);
        // Grupo (contrato C3 do P5): só os membros matriculados, por groupMemberEmails; o
        // grupo precisa ser desta turma e estar ativo.
        let students = filterStudentsForAdmin(db.memory.students || [], account);
        let grupo = null;
        if (q.groupId) {
            const group = findGroup(db.memory, q.groupId);
            if (!group || isGroupArchived(group)) return sendFailure(res, { status: 404, error: 'Grupo não encontrado.', field: 'groupId' });
            if (String(group.courseId || '') !== String(found.cls.courseId) || String(group.studentClass || '') !== found.cls.name) {
                return sendFailure(res, { status: 400, error: 'O grupo escolhido é de outra turma.', field: 'groupId', code: 'group_other_class' });
            }
            const members = new Set(groupMemberEmails(db.memory, group, { cls: found.cls }).map(normalizeEmail));
            students = students.filter(item => item && members.has(normalizeEmail(item.email)));
            grupo = { id: String(group.id), nome: String(group.nome || '') };
        }
        const result = notices.buildClassGuardianNotices(db.memory, {
            ...noticeOptions(q, account, found, period, meeting),
            students,
            somente: q.somente || 'faltosos',
            maiores: flag(q.maiores),
            minFaltas: Number.isInteger(q.minFaltas) ? q.minFaltas : 1,
        });
        if (!result.ok) return sendFailure(res, result);
        res.set('Cache-Control', 'no-store');
        return res.json({
            success: true,
            turma: { courseId: String(found.cls.courseId), studentClass: found.cls.name, curso: found.course.name || '' },
            periodo: { de: period.de, ate: period.ate },
            motivo: q.motivo || 'faltas',
            ...(grupo ? { grupo } : {}),
            linksExternos: settingsUtil.getSettings().comunicacao.linksExternos,
            avisos: result.avisos,
            resumo: result.resumo,
            limites: limits(),
        });
    }));

    router.get('/api/admin/guardian-contacts', (req, res) => validateAdmin(req, res, (config, account) => {
        const q = SCHEMAS.history.check(req, res);
        if (!q) return undefined;
        let period = null;
        if (q.de || q.ate) {
            period = notices.resolvePeriod({ de: q.de, ate: q.ate });
            if (!period.ok) return sendFailure(res, period);
        }
        const inPeriod = row => !period || (row.periodo.de && row.periodo.ate && row.periodo.de <= period.ate && row.periodo.ate >= period.de);
        // Só o aluno: o histórico dele em todas as turmas que a conta enxerga (as de agora
        // e as de onde ele saiu), com a lista das turmas para a ficha.
        if (!q.courseId && !q.studentClass) {
            if (!q.email) return sendFailure(res, { status: 400, error: 'Informe a turma ou o aluno.', field: 'studentClass' });
            const email = normalizeEmail(q.email);
            const student = (db.memory.students || []).find(item => item && normalizeEmail(item.email) === email);
            if (!student) return sendFailure(res, { status: 404, error: 'Aluno não encontrado.', field: 'email', code: 'student_not_found' });
            if (!adminCanAccessStudent(account, student)) return sendFailure(res, { status: 403, error: outOfScopeMessage(account, 'O aluno solicitado'), field: 'email' });
            const turmas = new Map();
            const rows = (Array.isArray(db.memory.guardianContacts) ? db.memory.guardianContacts : [])
                .filter(row => row && typeof row === 'object' && normalizeEmail(row.studentEmail) === email)
                .filter(row => {
                    const key = `${row.courseId || ''}::${row.studentClass || ''}`;
                    if (!turmas.has(key)) {
                        const cls = findClassByNameAndCourse(db.memory.classes || [], String(row.studentClass || ''), String(row.courseId || ''));
                        const course = cls ? (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId)) : null;
                        const open = !!cls && !!course && !isCourseDeleted(course) && adminCanAccessClass(account, cls.name, cls.courseId);
                        turmas.set(key, open ? {
                            courseId: String(cls.courseId),
                            studentClass: cls.name,
                            curso: course.name || '',
                            matriculado: studentInClass(student, cls.name, cls.courseId),
                            contatos: 0,
                        } : null);
                    }
                    const turma = turmas.get(key);
                    if (turma) turma.contatos += 1;
                    return !!turma;
                })
                .map(row => notices.contactView(db.memory, row))
                .filter(inPeriod)
                .sort((a, b) => a.registradoEm - b.registradoEm);
            res.set('Cache-Control', 'no-store');
            return res.json({ success: true, contatos: rows, turmas: [...turmas.values()].filter(Boolean) });
        }
        const found = scopedClass(res, account, q.courseId, q.studentClass);
        if (!found) return undefined;
        let email = '';
        if (q.email) {
            // Quem saiu da turma continua com o histórico dela (D4).
            const student = scopedStudent(res, account, found.cls, q.email,
                former => contactsOf(former.email, found.cls.courseId, found.cls.name).length > 0);
            if (!student) return undefined;
            email = normalizeEmail(student.email);
        }
        // Só os alunos que a conta enxerga (o histórico da turma inteira também): para o
        // professor, quem saiu da turma dele não entra (escopo de turmas, ver o cabeçalho).
        const visible = new Set(filterStudentsForAdmin(db.memory.students || [], account).map(item => normalizeEmail(item.email)));
        const rows = (Array.isArray(db.memory.guardianContacts) ? db.memory.guardianContacts : [])
            .filter(row => row && typeof row === 'object'
                && String(row.courseId || '') === String(found.cls.courseId)
                && String(row.studentClass || '') === found.cls.name
                && (!email || normalizeEmail(row.studentEmail) === email)
                && visible.has(normalizeEmail(row.studentEmail)))
            .map(row => notices.contactView(db.memory, row))
            .filter(inPeriod)
            .sort((a, b) => a.registradoEm - b.registradoEm);
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, contatos: rows });
    }));

    router.post('/api/admin/guardian-contacts', SCHEMAS.record, (req, res) => validateAdmin(req, res, async (config, account) => {
        const found = scopedClass(res, account, req.body.courseId, req.body.studentClass);
        if (!found) return undefined;
        // Corrigir um contato desta turma vale também depois que o aluno saiu dela (D4).
        const corrige = typeof req.body.corrige === 'string' ? req.body.corrige : '';
        const student = scopedStudent(res, account, found.cls, req.body.email,
            former => !!corrige && contactsOf(former.email, found.cls.courseId, found.cls.name).some(row => String(row.id) === corrige));
        if (!student) return undefined;
        const result = notices.recordGuardianContact(db.memory, student, {
            cls: found.cls,
            course: found.course,
            actor: account,
            input: req.body,
        });
        if (!result.ok) return sendFailure(res, result);
        const { contact } = result;
        recordAudit(db.memory, {
            req,
            actor: account,
            action: 'guardian_contact_recorded',
            category: 'student',
            studentEmail: contact.studentEmail,
            courseId: contact.courseId,
            studentClass: contact.studentClass,
            details: {
                contactId: contact.id,
                motivo: contact.motivo,
                canal: contact.canal,
                periodo: contact.periodo,
                autorizadoPeloAluno: contact.autorizadoPeloAluno === true,
                corrige: contact.corrige || null,
            },
        });
        await db.save({ only: ['guardianContacts', 'auditLogs'] });
        return res.status(201).json({ success: true, contato: notices.contactView(db.memory, contact) });
    }));

    router.post('/api/admin/guardian-contacts/batch', SCHEMAS.batch, (req, res) => validateAdmin(req, res, async (config, account) => {
        const found = scopedClass(res, account, req.body.courseId, req.body.studentClass);
        if (!found) return undefined;
        const result = notices.recordGuardianContactsBatch(db.memory, {
            cls: found.cls,
            course: found.course,
            students: filterStudentsForAdmin(db.memory.students || [], account),
            actor: account,
            input: req.body,
        });
        if (!result.ok) return sendFailure(res, result);
        if (!result.contacts.length) {
            return res.json({ success: true, registrados: 0, contatos: [], ignorados: result.ignorados, lote: null });
        }
        recordAudit(db.memory, {
            req,
            actor: account,
            action: 'guardian_contacts_batch',
            category: 'student',
            courseId: found.cls.courseId,
            studentClass: found.cls.name,
            details: {
                lote: result.lote,
                motivo: result.contacts[0].motivo,
                canal: result.contacts[0].canal,
                periodo: result.contacts[0].periodo,
                quantidade: result.contacts.length,
                alunos: result.contacts.map(item => item.studentEmail),
                ignorados: result.ignorados,
            },
        });
        await db.save({ only: ['guardianContacts', 'auditLogs'] });
        return res.status(201).json({
            success: true,
            registrados: result.contacts.length,
            contatos: result.contacts.map(item => notices.contactView(db.memory, item)),
            ignorados: result.ignorados,
            lote: result.lote,
        });
    }));

    return router;
}

module.exports = { createAdminGuardiansRouter };
