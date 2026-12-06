// ---------------------------------------------------------------------------
// Pedidos de matrícula do painel: lista, aprovar e recusar. Saiu do admin.js na divisão
// por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) sem mudar comportamento: as rotas,
// a ordem entre as que atendem o mesmo pedido, os middlewares e as respostas são os de
// antes (test/backend/rotas-ordem.test.js confere a pilha). Montado em admin.js por
// createAdminEnrollmentRouter().
//
// GET    /api/admin/enrollment-requests
// POST   /api/admin/enrollment-requests/:id/approve
// POST   /api/admin/enrollment-requests/:id/reject
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { validateAdmin, findClassByNameAndCourse, adminCanAccessCourse } = require('../middlewares.js');
const { hasAdminCapability } = require('../utils/adminPermissions.js');
const { outOfScopeMessage } = require('../utils/adminRoles.js');
const { recordStudentAudit, isMergedStudent } = require('../utils/students.js');
const settingsUtil = require('../utils/settings.js');
const { assertClassOpen, isClassClosed } = require('../utils/academicCalendar.js');
const enrollmentHistory = require('../utils/enrollmentHistory.js');
const CLOSED_CLASS_ENROLL_REFUSAL = require('../utils/academicCalendar.js').CLASS_CLOSED_ENROLL_MESSAGE;

// Datas da matrícula (B10 / P2-S9): o que muda as turmas do aluno passa por aqui, para a
// matrícula nova ganhar 'desde' e a que saiu ir para o histórico (utils/enrollmentHistory.js).
// A ficha do aluno (adminStudents.js) usa as três.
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

function findEnrollmentRequest(requestId) {
    for (const student of (db.memory.students || [])) {
        const request = (student.enrollmentRequests || []).find(item => item.id === requestId);
        if (request) return { student, request };
    }
    return null;
}

// Aprovar matrícula (D16 do P4): o administrador e quem tiver enrollments.approve
// (Secretaria); o professor continua sem. Quem não é o administrador só vê, aprova e
// recusa pedido de curso do próprio escopo (as escolas da Secretaria).
function canApproveEnrollments(account) {
    return hasAdminCapability(account, 'enrollments.approve');
}

const ENROLLMENT_APPROVAL_DENIED = 'Sua conta não pode analisar pedidos de matrícula.';

// Pedido de curso fora do escopo: a mesma recusa do guarda (403, sem dizer o que há lá).
function enrollmentRequestOutOfScope(account, request) {
    return !adminCanAccessCourse(account, request && request.courseId);
}

function createAdminEnrollmentRouter() {
    const router = express.Router();

    router.get('/api/admin/enrollment-requests', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            if (studentClass && !findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)) {
                return res.status(404).json({ error: 'Turma não encontrada.' });
            }
            const rows = enrollmentRows(courseId, studentClass, matchedAdmin);
            res.json({ requests: rows, pendingCount: rows.filter(item => item.status === 'pending').length });
        });
    });

    router.post('/api/admin/enrollment-requests/:id/approve', (req, res) => {
        // validateAdmin entrega (config, conta): com um só parâmetro a conta era o config e o
        // bloqueio de professor nunca valia.
        validateAdmin(req, res, async (config, matchedAdmin) => {
            if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
            const found = findEnrollmentRequest(req.params.id);
            if (!found) return res.status(404).json({ error: 'Solicitação não encontrada.' });
            if (enrollmentRequestOutOfScope(matchedAdmin, found.request)) {
                return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
            }
            if (found.request.status !== 'pending') return res.status(409).json({ error: 'Esta solicitação já foi analisada.' });
            // Cadastro mesclado em outro (C22) não é matriculado: a mesclagem passa os pedidos
            // para o cadastro que ficou; este só aparece de dado antigo.
            if (isMergedStudent(found.student)) {
                return res.status(409).json({ success: false, code: 'student_merged', error: 'Este pedido é de um cadastro mesclado em outro: aprove o pedido no cadastro que ficou.' });
            }
            const className = String(req.body.className || found.request.requestedClassName || '').trim();
            const cls = (db.memory.classes || []).find(item => item.courseId === found.request.courseId && item.name === className);
            if (!cls) return res.status(400).json({ error: 'Escolha uma turma válida deste curso.' });
            // Turma encerrada (B10) não recebe matrícula nova.
            if (!assertClassOpen(cls, { res, message: CLOSED_CLASS_ENROLL_REFUSAL })) return;
            if (!Array.isArray(found.student.classes)) found.student.classes = [];
            const alreadyMember = found.student.classes.some(item => {
                if (item && typeof item === 'object') return item.courseId === cls.courseId && item.name === cls.name;
                return item === cls.name;
            });
            if (!alreadyMember) {
                // Matrícula nova ganha 'desde' (B10); as que já estavam ficam como estão.
                const change = enrollmentChange(found.student, [...found.student.classes, { name: cls.name, courseId: cls.courseId, period: cls.period || '' }]);
                found.student.classes = change.classes;
            }
            if (!found.student.studentClass) {
                found.student.studentClass = cls.name;
                found.student.period = cls.period || '';
            }
            const now = Date.now();
            found.request.status = 'approved';
            found.request.assignedClassName = cls.name;
            found.request.assignedPeriod = cls.period || '';
            found.request.reviewedAt = now;
            found.request.updatedAt = now;
            found.request.reviewedBy = matchedAdmin?.email || 'admin';
            found.request.rejectionReason = '';
            found.student.updatedAt = now;
            recordStudentAudit(db.memory, {
                actor: matchedAdmin?.email || 'admin',
                studentEmail: found.student.email,
                action: 'enrollment_approved',
                changes: [{ field: 'Matrícula', oldValue: 'Pendente', newValue: `${found.request.courseId} · ${cls.name}` }],
                req,
            });
            await db.save();
            res.json({ success: true, request: found.request });
        });
    });

    router.post('/api/admin/enrollment-requests/:id/reject', (req, res) => {
        // validateAdmin entrega (config, conta): com um só parâmetro a conta era o config e o
        // bloqueio de professor nunca valia.
        validateAdmin(req, res, async (config, matchedAdmin) => {
            if (!canApproveEnrollments(matchedAdmin)) return res.status(403).json({ error: ENROLLMENT_APPROVAL_DENIED });
            const found = findEnrollmentRequest(req.params.id);
            if (!found) return res.status(404).json({ error: 'Solicitação não encontrada.' });
            if (enrollmentRequestOutOfScope(matchedAdmin, found.request)) {
                return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
            }
            if (found.request.status !== 'pending') return res.status(409).json({ error: 'Esta solicitação já foi analisada.' });
            const reason = String(req.body.reason || '').trim();
            if (!reason) return res.status(400).json({ error: 'Informe o motivo da recusa.' });
            const now = Date.now();
            found.request.status = 'rejected';
            found.request.rejectionReason = reason.slice(0, 500);
            found.request.reviewedAt = now;
            found.request.updatedAt = now;
            found.request.reviewedBy = matchedAdmin?.email || 'admin';
            found.student.updatedAt = now;
            recordStudentAudit(db.memory, {
                actor: matchedAdmin?.email || 'admin',
                studentEmail: found.student.email,
                action: 'enrollment_rejected',
                changes: [{ field: 'Matrícula', oldValue: 'Pendente', newValue: `Recusada: ${found.request.rejectionReason}` }],
                req,
            });
            await db.save();
            res.json({ success: true, request: found.request });
        });
    });

    return router;
}

module.exports = { createAdminEnrollmentRouter, enrollmentChange, enrollmentStatusChange, withEnrollmentChange, canApproveEnrollments, enrollmentRows };
