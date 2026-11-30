// Portal do aluno: parte acadêmica da fase 3 (grupo P2 e, depois, P4-S13). Rotas novas do
// aluno não entram em student.js (order_notes do plano); este router entra no createApp
// antes de studentRoutes (ordem_no_createApp).
//
// - GET /api/student/calendar.ics?courseId=&studentClass= (B3 / P2-S5, FUN-15): a agenda
//   da turma em .ics, com o que o aluno vê no calendário (eventos do curso e da turma e os
//   dos provedores, como os dias não letivos), para importar no celular. Exige a sessão
//   do aluno e a matrícula na turma, como /api/student/calendar-events. Só lê: entra na
//   lista da pré-visualização (PREVIEW_READ_ROUTES).
// - GET /api/student/grades-summary?courseId=&studentClass= (B6 / P2-S3, FUN-02): o resumo
//   de notas do aluno na turma, só com o que já foi publicado, pela conta única do boletim
//   (studentReport.buildStudentGradesSummary): itens com etapa e nota, média final,
//   situação ("Cursando" enquanto falta nota de etapa), menção, frequência e as faltas que
//   ainda pode ter (faltasPermitidasRestantes, contrato C8). A tela não recalcula (D3).
//   Exige a sessão do aluno e a matrícula na turma; só lê (PREVIEW_READ_ROUTES).
// - GET /api/student/certificates (B16 / P4-S11, FUN-07 e FUN-17): os certificados do
//   próprio aluno (pelo id do cadastro ou pelo e-mail, com a regra de dono de
//   studentEmailOwnership): Emitido e Cancelado, este só com 'Cancelado pela escola.'
//   (o motivo é da secretaria). Só lê (PREVIEW_READ_ROUTES; na prévia, nenhum).
// - GET /api/student/certificates/:id/document (B16): o mesmo documento da rota do painel
//   (fotografia, modelo, validação e QR), só do próprio aluno, Emitido e com fotografia.
//   Fora da prévia (o aluno virtual não tem certificado).
// A próxima subetapa acrescenta aqui o autoatendimento (P4-S13).
const express = require('express');
const db = require('../database.js');
const { validateStudentSession, studentBelongsToClass, findClassByNameAndCourse } = require('../middlewares.js');
const settingsUtil = require('../utils/settings.js');
const { studentCalendarEvents } = require('../utils/calendarFeed.js');
const { buildIcs, icsFileName, calendarEventToIcs } = require('../utils/icsCalendar.js');
const { buildStudentGradesSummary } = require('../utils/studentReport.js');
const certificates = require('../utils/certificates.js');

const router = express.Router();

router.get('/api/student/calendar.ics', validateStudentSession, (req, res) => {
    const email = req.studentEmail;
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    // O aluno vem da sessão (req.studentAccount, contrato X2): é o aluno real ou o aluno
    // virtual da pré-visualização, que não está em students (junção J1, C2 + B3).
    const student = req.studentAccount;
    const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
    if (!student || !cls || !studentBelongsToClass(student, cls)) {
        return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    }
    const eventos = studentCalendarEvents(db.memory, { student, email, cls, courseId, studentClass })
        .map(calendarEventToIcs)
        .filter(Boolean);
    const course = (db.memory.courses || []).find(item => item && String(item.id) === courseId);
    const nome = [(course && course.name) || courseId, studentClass].filter(Boolean).join(' · ');
    const ics = buildIcs({ nome, eventos, timezone: settingsUtil.getSettings().timezone });
    res.set('Content-Type', 'text/calendar; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${icsFileName(courseId, studentClass)}"`);
    res.send(ics);
});

router.get('/api/student/grades-summary', validateStudentSession, (req, res) => {
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    const student = req.studentAccount;
    const cls = studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
    if (!student || !cls || !studentBelongsToClass(student, cls)) {
        return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    }
    const course = (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId || courseId)) || null;
    res.json(buildStudentGradesSummary(db.memory, { email: req.studentEmail, course, cls, hoje: settingsUtil.today() }));
});

// Certificados do aluno (B16 / P4-S11). O cadastro vem da sessão (req.studentAccount).
function ownCertificates(req) {
    const student = req.studentAccount;
    if (!student || req.preview) return [];
    return certificates.studentCertificates(db.memory, student);
}

function issuedAtMs(cert) {
    const value = cert && cert.issuedAt;
    const ms = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
}

router.get('/api/student/certificates', validateStudentSession, (req, res) => {
    const certificados = ownCertificates(req)
        .sort((a, b) => issuedAtMs(b) - issuedAtMs(a))
        .map(cert => certificates.studentCertificateView(db.memory, cert));
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, certificados });
});

router.get('/api/student/certificates/:id/document', validateStudentSession, (req, res) => {
    const id = String(req.params.id || '');
    const cert = ownCertificates(req).find(item => item.id === id);
    if (!cert) return res.status(404).json({ success: false, code: 'certificate_not_found', error: 'Certificado não encontrado.' });
    if (cert.status === certificates.STATUS_REVOKED) {
        return res.status(409).json({ success: false, code: 'certificate_revoked', error: 'Este certificado foi cancelado pela escola e não gera documento.' });
    }
    if (!certificates.isNewFormat(cert)) {
        return res.status(409).json({ success: false, code: 'old_format', error: 'Este certificado foi emitido no formato antigo, sem documento. Peça a 2ª via à secretaria.' });
    }
    let address = null;
    try { address = require('./adminSystem.js').roomAddress(req); } catch (error) { address = null; }
    const documento = certificates.certificateDocument(db.memory, cert, { address });
    if (!documento) return res.status(404).json({ success: false, code: 'certificate_not_found', error: 'Certificado não encontrado.' });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...documento });
});

module.exports = router;
