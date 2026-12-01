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
// - GET /api/student/attendance?courseId=&studentClass= (B18 / P4-S13, FUN-17): a
//   frequência do aluno na turma pela conta do boletim (studentReport.buildStudentAttendance):
//   geral, limite (frequência mínima dos critérios ou o limite de risco da turma), uma linha
//   por disciplina (aulas, presenças, faltas, abonadas, frequência e as faltas que ainda
//   pode ter) e os dias com falta dos últimos 365 dias, sem observação, comprovante, IP nem
//   quem marcou. Exige a sessão do aluno e a matrícula na turma; só lê (PREVIEW_READ_ROUTES).
// - POST /api/student/profile (B18 / P4-S13, FUN-17; padrão da pergunta P-B4): o aluno muda
//   só o telefone dele e o do responsável (phone, guardianPhone); o resto do corpo é
//   ignorado (nome, e-mail e turma continuam com a escola). Telefone conferido por
//   isValidPhone (8 a 13 dígitos) e só com dígitos e pontuação de telefone; cadastro encerrado ou anonimizado é recusado (403 profile_locked). Cada
//   campo que mudou vira uma entrada student_self_updated na auditoria (recordStudentAudit,
//   ator o aluno), que aparece no histórico de Meus dados. Gravação só de students e
//   auditLogs. Fora da prévia (grava).
const express = require('express');
const db = require('../database.js');
const { validateStudentSession, studentBelongsToClass, findClassByNameAndCourse } = require('../middlewares.js');
const settingsUtil = require('../utils/settings.js');
const { studentCalendarEvents } = require('../utils/calendarFeed.js');
const { buildIcs, icsFileName, calendarEventToIcs } = require('../utils/icsCalendar.js');
const { buildStudentGradesSummary } = require('../utils/studentReport.js');
const certificates = require('../utils/certificates.js');
const { buildStudentAttendance } = require('../utils/studentReport.js');
const { body, str } = require('../utils/inputSchema.js');
const {
    isAnonymizedStudent,
    isClosedStudentStatus,
    isValidPhone,
    recordStudentAudit,
} = require('../utils/students.js');
const { studentGuardianComplete } = require('../utils/legalAcceptance.js');
const { isMinorBirthDate } = require('../utils/birthDate.js');
const { currentGuardianPhone, currentPhone, studentPhones } = require('../utils/studentProfile.js');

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

// ------------------------------------------------------------ autoatendimento (B18)
router.get('/api/student/attendance', validateStudentSession, (req, res) => {
    const courseId = String(req.query.courseId || '').trim();
    const studentClass = String(req.query.studentClass || '').trim();
    // O aluno vem da sessão (req.studentAccount, contrato X2): o real ou o virtual da prévia.
    const student = req.studentAccount;
    const cls = studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
    if (!student || !cls || !studentBelongsToClass(student, cls)) {
        return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
    }
    const course = (db.memory.courses || []).find(item => item && String(item.id) === String(cls.courseId || courseId)) || null;
    res.set('Cache-Control', 'no-store');
    res.json(buildStudentAttendance(db.memory, { email: req.studentEmail, course, cls, hoje: settingsUtil.today() }));
});

// Telefone gravado: aceita o tamanho do cadastro (o autocadastro e o painel aceitam 40
// caracteres); isValidPhone confere de 8 a 13 dígitos.
const PHONE_MAX = 40;
const PROFILE_SCHEMA = body({
    phone: str({ max: PHONE_MAX, nullable: true, label: 'telefone' }),
    guardianPhone: str({ max: PHONE_MAX, nullable: true, label: 'telefone do responsável' }),
});

const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

// O aluno digita só o número: dígitos e a pontuação de telefone (espaço, parênteses, hífen,
// ponto, barra e o + do código do país). isValidPhone conta só os dígitos (é a regra do
// painel, que aceita o que já está gravado); aqui o texto livre ('liga pra mim 1234-5678')
// não entra no cadastro. Vazio continua valendo (apagar o telefone). O espaço é só o
// espaço comum: quebra de linha, tabulação e outros espaços (\s pegaria todos) não entram
// no cadastro nem na auditoria.
const PHONE_CHARS = /^[0-9 ()+\-./]*$/;
const isStudentPhone = value => PHONE_CHARS.test(String(value || '')) && isValidPhone(value);

router.post('/api/student/profile', validateStudentSession, PROFILE_SCHEMA, async (req, res) => {
    const student = req.studentAccount;
    if (!student || req.preview) return res.status(403).json({ success: false, code: 'preview_read_only', error: 'Na pré-visualização nada é gravado.' });
    if (isAnonymizedStudent(student) || isClosedStudentStatus(student.status)) {
        return res.status(403).json({ success: false, code: 'profile_locked', error: 'Seu cadastro está encerrado. Para mudar o telefone, fale com a secretaria da escola.' });
    }
    const input = req.body || {};
    const wants = {};
    if (input.phone !== undefined) wants.phone = input.phone === null ? '' : String(input.phone).trim();
    if (input.guardianPhone !== undefined) wants.guardianPhone = input.guardianPhone === null ? '' : String(input.guardianPhone).trim();
    if (!Object.keys(wants).length) {
        return res.status(400).json({ success: false, error: 'Informe o telefone ou o telefone do responsável.' });
    }
    if (wants.phone !== undefined && !isStudentPhone(wants.phone)) {
        return res.status(400).json({ success: false, field: 'phone', error: 'Telefone em formato inválido. Use DDD e número, por exemplo (81) 99999-0000.' });
    }
    if (wants.guardianPhone !== undefined && !isStudentPhone(wants.guardianPhone)) {
        return res.status(400).json({ success: false, field: 'guardianPhone', error: 'Telefone do responsável em formato inválido. Use DDD e número, por exemplo (81) 99999-0000.' });
    }
    const changes = [];
    const beforePhone = currentPhone(student);
    const beforeGuardian = currentGuardianPhone(student);
    if (wants.phone !== undefined && wants.phone !== beforePhone) changes.push({ field: 'Telefone', oldValue: beforePhone, newValue: wants.phone });
    const guardianChanged = wants.guardianPhone !== undefined && wants.guardianPhone !== beforeGuardian;
    if (guardianChanged) {
        // Menor de idade com o responsável completo não fica sem como falar com ele: tirar
        // o telefone só vale se o responsável tiver e-mail (o mesmo teste do primeiro acesso).
        const after = { ...student, guardianPhone: wants.guardianPhone, guardian: { ...(isPlainObject(student.guardian) ? student.guardian : {}), phone: wants.guardianPhone } };
        if (isMinorBirthDate(student.birthDate, settingsUtil.today()) && studentGuardianComplete(student) && !studentGuardianComplete(after)) {
            return res.status(400).json({ success: false, field: 'guardianPhone', error: 'Você é menor de idade: a escola precisa de um telefone do responsável. Para trocar, digite o número novo.' });
        }
        changes.push({ field: 'Telefone do responsável', oldValue: beforeGuardian, newValue: wants.guardianPhone });
    }
    if (!changes.length) {
        return res.json({ success: true, saved: false, ...studentPhones(student) });
    }
    if (wants.phone !== undefined && wants.phone !== beforePhone) student.phone = wants.phone;
    if (guardianChanged) {
        student.guardianPhone = wants.guardianPhone;
        // O bloco do responsável é o que a ficha do painel mostra e grava de volta: os dois
        // ficam iguais (sem o bloco, ele nasce só com o telefone).
        const guardian = isPlainObject(student.guardian) ? student.guardian : { name: '', email: '', parentesco: '', observacao: '' };
        student.guardian = { ...guardian, phone: wants.guardianPhone };
    }
    student.updatedAt = Date.now();
    recordStudentAudit(db.memory, { actor: student.email, studentEmail: student.email, action: 'student_self_updated', changes, req });
    await db.save({ only: ['students', 'auditLogs'] });
    return res.json({ success: true, saved: true, ...studentPhones(student) });
});

module.exports = router;
