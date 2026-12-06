// ---------------------------------------------------------------------------
// Certificados pelo painel (fase 3, B16 / P4-S11, FUN-07; D11 a D14 do P4).
//
// GET  /api/admin/certificates?courseId&studentClass   alunos da turma (matrícula atual ou
//                                                     no histórico) com os certificados, os
//                                                     requisitos de cada um e os padrões
// POST /api/admin/certificates/issue                  emite para um aluno (studentId ou
//                                                     email): 404 sem aluno, 400 sem
//                                                     matrícula, 409 already_issued, 422
//                                                     not_eligible (sem "emitir mesmo assim")
// POST /api/admin/certificates/issue-batch            lote da turma: modo 'simular' (quem
//                                                     recebe, quem não e por quê) ou
//                                                     'confirmar' (um por aluno elegível,
//                                                     mesmo loteId). Data ou carga horária
//                                                     erradas no pedido: 400 nos dois modos;
//                                                     o que só falha para um aluno entra em
//                                                     recusados já na simulação; ninguém
//                                                     para emitir: 409 nothing_to_issue
// POST /api/admin/certificates/revoke                 cancela com motivo (3 a 500)
// GET  /api/admin/certificates/:id/document           documento para imprimir (fotografia,
//                                                     modelo, validação e QR)
// POST /api/admin/certificates/:id/generate-document  certificado antigo (sem fotografia):
//                                                     cria a fotografia com os dados de hoje
//
// Regras:
// - Permissão 'students.certificates' no guarda (adminPermissions.js, regra
//   /certificates): o administrador e a Secretaria; o professor nunca (NEVER_FOR_PROFESSOR).
//   Escopo: a turma do pedido aqui e no guarda; nas rotas por id, a turma (ou o curso,
//   no certificado antigo sem turma) DO REGISTRO.
// - As regras e a memória ficam em utils/certificates.js; aqui a entrada, o escopo, a
//   auditoria e a gravação parcial db.save({ only: ['certificates', 'auditLogs'] }).
// - Auditoria (categoria 'academic'): certificate_issued (código, turma, lote e
//   elegibilidade, com a justificativa do "emitir mesmo assim"), certificate_batch_issued
//   (lote, emitidos e recusados), certificate_revoked (com o motivo) e
//   certificate_document_generated (certificado antigo que ganhou documento).
// - Variável do modelo que sai em branco (a escola sem cidade para {cidade}, por exemplo)
//   não para a emissão, mas vem em 'avisos' (issue, issue-batch e padroes.modelo.avisos
//   da lista), para a tela mostrar antes de imprimir.
// - As rotas antigas /api/admin/student/certificates/issue e /revoke (aqui, em
//   createAdminLegacyCertificatesRouter, montado no admin.js antes das turmas; antes
//   moravam no próprio admin.js) continuam para a tela em cache e chamam o mesmo emissor
//   (issueFromOldRoute, revokeFromOldRoute); cancelar de novo pela rota antiga continua
//   200, sem gravar.
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    adminCanAccessClass,
    adminCanAccessCourse,
    adminCanAccessStudent,
    findClassByNameAndCourse,
    validateAdmin,
} = require('../middlewares.js');
const { outOfScopeMessage } = require('../utils/adminRoles.js');
const { recordAudit } = require('../utils/audit.js');
const { isCourseDeleted } = require('../utils/contentAccess.js');
const certificates = require('../utils/certificates.js');
const { findStudentById, findStudentByEmail } = require('../utils/studentIdentity.js');
const { normalizeEmail, studentClassEntries } = require('../utils/students.js');
const settingsUtil = require('../utils/settings.js');
const { adminEmailField, adminIdField, adminTextField, body, bool, either, int, list, oneOf, str } = require('../utils/inputSchema.js');

const { LIMITS } = certificates;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const dateField = label => str({ max: 10, pattern: DATE_PATTERN, nullable: true, label });
const hoursField = () => int({ min: 0, max: LIMITS.cargaHorariaMax, coerce: true, nullable: true, emptyAsNull: true, label: 'carga horária' });

const SCHEMAS = Object.freeze({
    issue: body({
        studentId: str({ max: 40, label: 'aluno' }),
        email: str({ max: 254, label: 'e-mail do aluno' }),
        courseId: str({ max: 100, required: true, label: 'curso' }),
        studentClass: str({ max: 100, required: true, label: 'turma' }),
        dataInicio: dateField('data de início'),
        dataConclusao: dateField('data de conclusão'),
        cargaHoraria: hoursField(),
        ignorarRequisitos: bool({ label: 'emitir mesmo assim' }),
        justificativa: str({ max: LIMITS.justificativaMax, label: 'justificativa' }),
    }),
    batch: body({
        modo: oneOf(['simular', 'confirmar'], { required: true, label: 'modo' }),
        courseId: str({ max: 100, required: true, label: 'curso' }),
        studentClass: str({ max: 100, required: true, label: 'turma' }),
        dataInicio: dateField('data de início'),
        dataConclusao: dateField('data de conclusão'),
        cargaHoraria: hoursField(),
        alunos: either([
            oneOf(['elegiveis'], { label: 'alunos' }),
            list(str({ max: 254, label: 'aluno' }), { max: LIMITS.batchMax, label: 'alunos' }),
        ], { label: 'alunos' }),
    }),
    revoke: body({
        id: str({ max: 100, required: true, label: 'certificado' }),
        reason: str({ max: LIMITS.reasonMax, required: true, label: 'motivo' }),
    }),
    generate: body({}),
});

function sendFailure(res, result) {
    const payload = { success: false, error: result.error };
    ['field', 'code', 'motivos', 'certificateId'].forEach(key => { if (result[key] !== undefined) payload[key] = result[key]; });
    return res.status(result.status || 400).json(payload);
}

function findCourse(courseId) {
    return (db.memory.courses || []).find(item => item && String(item.id) === String(courseId)) || null;
}

// Turma do pedido (corpo ou query), existente, de curso ativo e no escopo da conta.
function scopedClass(res, account, courseIdValue, studentClassValue) {
    const courseId = String(courseIdValue || '').trim();
    const studentClass = String(studentClassValue || '').trim();
    const cls = courseId && studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
    const course = cls ? findCourse(cls.courseId) : null;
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

// Certificado do caminho ou do corpo, no escopo da conta: a turma dele; sem turma
// (certificado antigo), o curso, ou o aluno quando o curso não existe mais.
function certificateInScope(account, cert) {
    if (cert.studentClass) return adminCanAccessClass(account, cert.studentClass, cert.courseId);
    if (findCourse(cert.courseId)) return adminCanAccessCourse(account, cert.courseId);
    const student = findStudentByEmail(db.memory, cert.studentEmail);
    return student ? adminCanAccessStudent(account, student) : adminCanAccessCourse(account, cert.courseId);
}

function scopedCertificate(res, account, id) {
    const cert = certificates.findCertificateById(db.memory, id);
    if (!cert) {
        sendFailure(res, { status: 404, error: 'Certificado não encontrado.', code: 'certificate_not_found' });
        return null;
    }
    if (!certificateInScope(account, cert)) {
        sendFailure(res, { status: 403, error: outOfScopeMessage(account, 'O certificado solicitado') });
        return null;
    }
    return cert;
}

function findStudentFor(input) {
    const id = String((input && input.studentId) || '').trim();
    if (id) return findStudentById(db.memory, id);
    const email = normalizeEmail(input && input.email);
    return email ? findStudentByEmail(db.memory, email) : null;
}

function issueInput(source) {
    const input = {};
    ['dataInicio', 'dataConclusao', 'cargaHoraria', 'ignorarRequisitos', 'justificativa'].forEach(key => {
        if (source[key] !== undefined) input[key] = source[key];
    });
    return input;
}

function auditIssued(req, account, cert, { loteId = null } = {}) {
    recordAudit(db.memory, {
        req,
        actor: account,
        action: 'certificate_issued',
        category: 'academic',
        studentEmail: cert.studentEmail || undefined,
        courseId: cert.courseId || undefined,
        studentClass: cert.studentClass || undefined,
        details: {
            certificateId: cert.id,
            code: cert.code,
            courseName: cert.courseName,
            studentClass: cert.studentClass || null,
            loteId: loteId || null,
            elegibilidade: cert.elegibilidade ? { ...cert.elegibilidade, motivos: [...cert.elegibilidade.motivos] } : null,
        },
    });
}

function auditRevoked(req, account, cert, previousStatus) {
    recordAudit(db.memory, {
        req,
        actor: account,
        action: 'certificate_revoked',
        category: 'academic',
        studentEmail: cert.studentEmail || undefined,
        courseId: cert.courseId || undefined,
        studentClass: cert.studentClass || undefined,
        reason: cert.revokeReason,
        before: { status: previousStatus },
        after: { status: cert.status },
        details: { certificateId: cert.id, code: cert.code, courseName: cert.courseName },
    });
}

function saveCertificates() {
    return db.save({ only: ['certificates', 'auditLogs'] });
}

// Linha de um aluno na tela da turma: o cadastro (o necessário), os certificados deste
// curso e turma e os requisitos de hoje.
function classRow(student, { course, cls, hoje }) {
    const own = certificates.studentCertificates(db.memory, student)
        .filter(cert => String(cert.courseId || '') === String(cls.courseId) && (!cert.studentClass || cert.studentClass === cls.name))
        .sort((a, b) => (Number(b.issuedAt) || Date.parse(b.issuedAt) || 0) - (Number(a.issuedAt) || Date.parse(a.issuedAt) || 0))
        .map(cert => certificates.adminCertificateView(db.memory, cert));
    const eligibility = certificates.certificateEligibility(db.memory, { student, course, cls, hoje });
    return {
        studentId: student.id || null,
        email: normalizeEmail(student.email),
        nome: String(student.name || ''),
        nomeSocial: String(student.nomeSocial || '') || null,
        situacaoCadastro: String(student.status || 'Ativo'),
        matricula: eligibility.matricula,
        certificado: own.find(item => item.situacao === certificates.STATUS_ISSUED) || null,
        certificados: own,
        elegibilidade: {
            elegivel: eligibility.elegivel,
            motivos: eligibility.motivos,
            situacao: eligibility.situacao,
            situacaoRotulo: eligibility.situacaoRotulo,
            regraAntiga: eligibility.regraAntiga,
            frequencia: eligibility.frequencia,
            frequenciaMinima: eligibility.frequenciaMinima,
        },
    };
}

// Endereço da sala para o QR e a validação (o mesmo do QR da sala, contrato C10).
function addressFor(req) {
    try {
        return require('./adminSystem.js').roomAddress(req);
    } catch (error) {
        return null;
    }
}

// Emissão pela rota antiga (tela em cache: { email, courseName } e, às vezes, courseId).
// Confere o aluno (antes não conferia), acha o curso pelo código ou pelo nome entre as
// matrículas dele e a turma dele nesse curso; requisitos como na tela nova.
function issueFromOldRoute(req, account) {
    const student = findStudentByEmail(db.memory, req.body.email);
    if (!student) return { ok: false, status: 404, error: 'Aluno não encontrado.', code: 'student_not_found' };
    const entries = studentClassEntries(student);
    const history = (Array.isArray(student.historicoMatriculas) ? student.historicoMatriculas : []).filter(Boolean)
        .map(item => ({ name: String(item.name || ''), courseId: String(item.courseId || '') }));
    const all = [...entries, ...history].filter(entry => entry.name);
    const fold = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
    let courseId = String(req.body.courseId || '').trim();
    if (!courseId) {
        const wanted = fold(req.body.courseName);
        const matches = [...new Set(all.map(entry => entry.courseId).filter(Boolean))]
            .filter(id => { const course = findCourse(id); return course && fold(course.name) === wanted; });
        if (matches.length !== 1) {
            return { ok: false, status: 400, error: 'Não foi possível saber o curso deste certificado. Atualize a página (F5) e emita de novo.', code: 'course_unknown' };
        }
        courseId = matches[0];
    }
    const course = findCourse(courseId);
    if (!course || isCourseDeleted(course)) return { ok: false, status: 404, error: 'Curso não encontrado.', code: 'course_not_found' };
    const classesOfCourse = (db.memory.classes || []).filter(cls => cls && String(cls.courseId) === String(course.id) && certificates.enrollmentIn(student, cls));
    // A matrícula atual primeiro; entre as do histórico, a que terminou por último.
    const ranked = classesOfCourse
        .map(cls => ({ cls, enrollment: certificates.enrollmentIn(student, cls) }))
        .sort((a, b) => (a.enrollment.atual === b.enrollment.atual ? String(b.enrollment.ate || '').localeCompare(String(a.enrollment.ate || '')) : (a.enrollment.atual ? -1 : 1)));
    const cls = ranked.length ? ranked[0].cls : null;
    if (!cls) return { ok: false, status: 400, error: 'O aluno não está matriculado em nenhuma turma deste curso.', code: 'not_enrolled' };
    if (!adminCanAccessClass(account, cls.name, cls.courseId)) {
        return { ok: false, status: 403, error: outOfScopeMessage(account, 'A turma solicitada') };
    }
    const result = certificates.issueCertificate(db.memory, {
        student, course, cls, input: issueInput(req.body), actor: account, hoje: settingsUtil.today(),
    });
    if (!result.ok && result.code === 'not_eligible') {
        return { ...result, error: `${result.error} Atualize a página (F5) para emitir mesmo assim, com justificativa.` };
    }
    return result;
}

function revokeFromOldRoute(req, account) {
    const cert = certificates.findCertificateById(db.memory, req.body.id);
    if (!cert) return { ok: false, status: 404, error: 'Certificado não encontrado.' };
    if (!certificateInScope(account, cert)) return { ok: false, status: 403, error: outOfScopeMessage(account, 'O certificado solicitado') };
    // A tela em cache recebia 200 ao cancelar de novo (UC-CERT-005): continua assim, sem
    // mexer no certificado nem gravar auditoria (nada mudou). A rota nova responde 409
    // already_revoked.
    if (cert.status === certificates.STATUS_REVOKED) return { ok: true, unchanged: true, certificate: cert };
    const reason = String(req.body.reason || '').trim() || certificates.OLD_ROUTE_REASON;
    const result = certificates.revokeCertificate(cert, { actor: account, reason });
    return result;
}

function createAdminCertificatesRouter() {
    const router = express.Router();

    router.get('/api/admin/certificates', (req, res) => validateAdmin(req, res, (config, account) => {
        const query = req.query || {};
        const scoped = scopedClass(res, account, query.courseId, query.studentClass);
        if (!scoped) return undefined;
        const { cls, course } = scoped;
        const hoje = settingsUtil.today();
        const alunos = certificates.classCertificateStudents(db.memory, cls)
            .map(student => classRow(student, { course, cls, hoje }))
            .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        res.set('Cache-Control', 'no-store');
        return res.json({
            success: true,
            turma: { courseId: cls.courseId, nome: cls.name, curso: course.name || cls.courseId },
            configuracao: certificates.courseCertificateConfig(course),
            padroes: certificates.issueDefaults(db.memory, { course, cls, hoje }),
            alunos,
            limites: { justificativaMin: LIMITS.justificativaMin, justificativaMax: LIMITS.justificativaMax, reasonMin: LIMITS.reasonMin, reasonMax: LIMITS.reasonMax, cargaHorariaMax: LIMITS.cargaHorariaMax, lote: LIMITS.batchMax },
        });
    }));

    router.post('/api/admin/certificates/issue', SCHEMAS.issue, (req, res) => validateAdmin(req, res, async (config, account) => {
        const scoped = scopedClass(res, account, req.body.courseId, req.body.studentClass);
        if (!scoped) return undefined;
        const student = findStudentFor(req.body);
        if (!student) return sendFailure(res, { status: 404, error: 'Aluno não encontrado.', code: 'student_not_found' });
        const result = certificates.issueCertificate(db.memory, {
            student, course: scoped.course, cls: scoped.cls, input: issueInput(req.body), actor: account, hoje: settingsUtil.today(),
        });
        if (!result.ok) return sendFailure(res, result);
        auditIssued(req, account, result.certificate);
        await saveCertificates();
        return res.status(201).json({ success: true, certificado: certificates.adminCertificateView(db.memory, result.certificate), avisos: result.avisos || [] });
    }));

    router.post('/api/admin/certificates/issue-batch', SCHEMAS.batch, (req, res) => validateAdmin(req, res, async (config, account) => {
        const scoped = scopedClass(res, account, req.body.courseId, req.body.studentClass);
        if (!scoped) return undefined;
        const { cls, course } = scoped;
        const hoje = settingsUtil.today();
        const roster = certificates.classCertificateStudents(db.memory, cls);
        const wanted = Array.isArray(req.body.alunos) ? req.body.alunos : null;
        const recusados = [];
        let candidates = roster;
        if (wanted) {
            const seen = new Set();
            candidates = [];
            wanted.forEach(value => {
                const key = String(value || '').trim();
                const student = key.startsWith('alu_') ? findStudentById(db.memory, key) : findStudentByEmail(db.memory, key);
                if (!student || !roster.includes(student)) {
                    recusados.push({ aluno: key, studentId: student ? student.id || null : null, nome: student ? student.name : null, code: student ? 'not_enrolled' : 'student_not_found', motivos: [student ? 'O aluno não está matriculado nesta turma.' : 'Aluno não encontrado.'] });
                    return;
                }
                if (seen.has(student)) return;
                seen.add(student);
                candidates.push(student);
            });
        }
        const input = issueInput({ ...req.body, ignorarRequisitos: undefined, justificativa: undefined });
        // Data ou carga horária erradas no pedido recusam o lote já na simulação (antes, a
        // simulação dizia quem recebia e o 'confirmar' não emitia ninguém).
        const inputCheck = certificates.checkBatchInput(db.memory, { course, cls, input, hoje });
        if (!inputCheck.ok) return sendFailure(res, inputCheck);
        const recebem = [];
        candidates.forEach(student => {
            const row = { studentId: student.id || null, email: normalizeEmail(student.email), nome: String(student.name || '') };
            const eligibility = certificates.certificateEligibility(db.memory, { student, course, cls, hoje });
            const duplicate = certificates.studentCertificates(db.memory, student)
                .find(cert => cert.status !== certificates.STATUS_REVOKED && String(cert.courseId) === String(cls.courseId) && (!cert.studentClass || cert.studentClass === cls.name));
            if (duplicate) recusados.push({ ...row, code: 'already_issued', motivos: [`Já tem certificado emitido (${duplicate.code}).`] });
            else if (!eligibility.habilitado) recusados.push({ ...row, code: 'certificates_disabled', motivos: ['Este curso está configurado para não emitir certificado.'] });
            else if (!eligibility.elegivel) recusados.push({ ...row, code: 'not_eligible', motivos: eligibility.motivos });
            else {
                // O que só se sabe aluno por aluno (conclusão padrão pela matrícula, modelo
                // que pede carga horária ou data de início): a simulação já mostra a recusa.
                const check = certificates.checkIssueData(db.memory, { student, course, cls, matricula: eligibility.matricula, input, hoje });
                if (!check.ok) recusados.push({ ...row, code: check.code || 'invalid_data', field: check.field || null, motivos: [check.error] });
                else recebem.push({ ...row, student });
            }
        });
        const strip = item => { const { student, ...rest } = item; return rest; };
        // Variável do modelo que sai em branco (escola sem cidade...): o mesmo aviso para a
        // turma inteira, já na simulação.
        const avisos = certificates.issueDefaults(db.memory, { course, cls, hoje }).modelo.avisos;
        if (req.body.modo !== 'confirmar') {
            return res.json({ success: true, modo: 'simular', recebem: recebem.map(strip), recusados, avisos });
        }
        if (!recebem.length) {
            return res.status(409).json({ success: false, code: 'nothing_to_issue', error: 'Nenhum aluno da lista pode receber o certificado agora.', recusados });
        }
        const loteId = certificates.newBatchId();
        const emitidos = [];
        for (const item of recebem) {
            const result = certificates.issueCertificate(db.memory, { student: item.student, course, cls, input, actor: account, loteId, hoje });
            if (!result.ok) {
                recusados.push({ ...strip(item), code: result.code || 'refused', motivos: result.motivos || [result.error] });
                continue;
            }
            auditIssued(req, account, result.certificate, { loteId });
            emitidos.push({ ...strip(item), certificado: certificates.adminCertificateView(db.memory, result.certificate) });
        }
        if (!emitidos.length) {
            return res.status(409).json({ success: false, code: 'nothing_to_issue', error: 'Nenhum aluno da lista pode receber o certificado agora.', recusados });
        }
        recordAudit(db.memory, {
            req,
            actor: account,
            action: 'certificate_batch_issued',
            category: 'academic',
            courseId: cls.courseId,
            studentClass: cls.name,
            details: { loteId, emitidos: emitidos.length, recusados: recusados.length },
        });
        await saveCertificates();
        return res.json({ success: true, modo: 'confirmar', loteId, emitidos, recusados, avisos });
    }));

    router.post('/api/admin/certificates/revoke', SCHEMAS.revoke, (req, res) => validateAdmin(req, res, async (config, account) => {
        const cert = scopedCertificate(res, account, req.body.id);
        if (!cert) return undefined;
        const result = certificates.revokeCertificate(cert, { actor: account, reason: req.body.reason });
        if (!result.ok) return sendFailure(res, result);
        auditRevoked(req, account, cert, result.previousStatus);
        await saveCertificates();
        return res.json({ success: true, certificado: certificates.adminCertificateView(db.memory, cert) });
    }));

    router.get('/api/admin/certificates/:id/document', (req, res) => validateAdmin(req, res, (config, account) => {
        const cert = scopedCertificate(res, account, req.params.id);
        if (!cert) return undefined;
        if (cert.status === certificates.STATUS_REVOKED) return sendFailure(res, { status: 409, error: 'Certificado cancelado não gera documento.', code: 'certificate_revoked' });
        if (!certificates.isNewFormat(cert)) {
            return sendFailure(res, { status: 409, error: 'Este certificado foi emitido no formato antigo, sem documento. Use "Gerar documento" (sai com os dados de hoje).', code: 'old_format' });
        }
        const documento = certificates.certificateDocument(db.memory, cert, { address: addressFor(req) });
        if (!documento) return sendFailure(res, { status: 409, error: 'O cadastro deste aluno foi apagado ou anonimizado: não há documento para imprimir.', code: 'holder_removed' });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, ...documento });
    }));

    router.post('/api/admin/certificates/:id/generate-document', SCHEMAS.generate, (req, res) => validateAdmin(req, res, async (config, account) => {
        const cert = scopedCertificate(res, account, req.params.id);
        if (!cert) return undefined;
        const result = certificates.generateDocumentForOldCertificate(db.memory, cert, { actor: account });
        if (!result.ok) return sendFailure(res, result);
        recordAudit(db.memory, {
            req,
            actor: account,
            action: 'certificate_document_generated',
            category: 'academic',
            studentEmail: cert.studentEmail || undefined,
            courseId: cert.courseId || undefined,
            studentClass: cert.studentClass || undefined,
            details: { certificateId: cert.id, code: cert.code, courseName: cert.courseName },
        });
        await saveCertificates();
        const documento = certificates.certificateDocument(db.memory, cert, { address: addressFor(req) });
        return res.json({ success: true, aviso: 'O documento foi gerado agora, com os dados de hoje do cadastro, do curso e da Identidade visual.', ...documento });
    }));

    return router;
}

// Emitir e cancelar certificado pela tela antiga (Fase 4; a tela em cache no navegador
// ainda chama). B16 / P4-S11 (FUN-07): as duas chamam o mesmo emissor da tela nova
// (issueFromOldRoute e revokeFromOldRoute acima, utils/certificates.js): código de crypto,
// fotografia do que vai impresso, aluno conferido (antes não era), requisitos (422
// not_eligible sem "emitir mesmo assim") e cancelamento com motivo ('Motivo não informado
// (tela antiga)' quando a tela não manda; cancelar o que já está cancelado continua 200,
// sem gravar). A resposta continua { success, certificate }. Moravam no admin.js; saíram
// para cá na divisão por domínio (fase 4, F1b), montadas no admin.js no mesmo lugar de
// antes por createAdminLegacyCertificatesRouter, com a mesma entrada (H9b: só tipo e
// tamanho; a presença de cada campo continua com a rota), pelos mesmos campos opcionais
// dos outros roteadores do painel (adminEmailField, adminIdField e adminTextField de
// utils/inputSchema.js).
const LEGACY_SCHEMAS = Object.freeze({
    issue: body({
        email: adminEmailField(),
        courseName: adminTextField(200, 'curso'),
        courseId: adminIdField('curso'),
        ignorarRequisitos: bool({ label: 'emitir mesmo assim' }),
        justificativa: adminTextField(500, 'justificativa'),
    }),
    revoke: body({
        id: adminIdField('certificado'),
        reason: adminTextField(500, 'motivo'),
    }),
});

function createAdminLegacyCertificatesRouter() {
    const router = express.Router();

    router.post('/api/admin/student/certificates/issue', LEGACY_SCHEMAS.issue, (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const email = (req.body.email || '').trim().toLowerCase();
            const courseName = (req.body.courseName || '').trim();
            if (!email || (!courseName && !req.body.courseId)) return res.status(400).json({ error: 'Aluno e curso são obrigatórios.' });
            const result = issueFromOldRoute(req, matchedAdmin);
            if (!result.ok) {
                const payload = { success: false, error: result.error };
                ['field', 'code', 'motivos', 'certificateId'].forEach(key => { if (result[key] !== undefined) payload[key] = result[key]; });
                return res.status(result.status || 400).json(payload);
            }
            auditIssued(req, matchedAdmin, result.certificate);
            await db.save({ only: ['certificates', 'auditLogs'] });
            res.json({ success: true, certificate: result.certificate });
        });
    });

    router.post('/api/admin/student/certificates/revoke', LEGACY_SCHEMAS.revoke, (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            const result = revokeFromOldRoute(req, matchedAdmin);
            if (!result.ok) {
                const payload = { error: result.error };
                if (result.code) payload.code = result.code;
                if (result.field) payload.field = result.field;
                return res.status(result.status || 400).json(payload);
            }
            if (result.unchanged) return res.json({ success: true });
            auditRevoked(req, matchedAdmin, result.certificate, result.previousStatus);
            await db.save({ only: ['certificates', 'auditLogs'] });
            res.json({ success: true });
        });
    });

    return router;
}

module.exports = {
    createAdminCertificatesRouter,
    createAdminLegacyCertificatesRouter,
    issueFromOldRoute,
    revokeFromOldRoute,
    auditIssued,
    auditRevoked,
};
