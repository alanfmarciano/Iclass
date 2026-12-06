// ---------------------------------------------------------------------------
// Importar notas de uma avaliação por planilha pelo painel (fase 3, C21 / P4-S15: FUN-08;
// D27 do desenho P4). As regras de cada linha ficam em utils/gradeImport.js; aqui ficam o
// envio do arquivo, o escopo, a avaliação, a gravação e a auditoria. A avaliação e o
// registro da nota são os do lançamento manual (submissions/create, routes/adminSubmissions.js), que
// a fábrica recebe pronta (gradeLaunch), para os dois caminhos nunca divergirem.
//
// GET  /api/admin/submissions/import/template?format=csv|xlsx&courseId=&studentClass=
//      lista da turma para preencher: Nome; Matrícula; E-mail; Nota (vazia)
// POST /api/admin/submissions/import   (multipart: arquivo + campos)
//      modo 'simular': confere e devolve { sha256, conferencia, avaliacao, colunas,
//      mapeamento, linhas, resumo } sem gravar nada
//      modo 'confirmar': com o sha256 e a conferencia da simulação, lança uma nota por linha
//      'lancar' e devolve { lancadas, ignoradas, erros, publicadas, linhas }
//
// Regras:
// - page.results no guarda (a regra /submissions(/.*) de adminPermissions.js) e de novo
//   aqui; a turma precisa estar no escopo da conta (professor só na turma dele). A
//   coordenação (só consulta) recebe 403 read_only_account no guarda; o professor auxiliar
//   não tem page.results (sem notas).
// - Campos: courseId, studentClass, examKey (a avaliação manual 'man_*' ativa da turma ou
//   uma prova com questões do curso da turma, conferida como no lançamento manual),
//   escala '0-10' (padrão) ou '0-100', mapeamento (opcional; padrão pelo cabeçalho),
//   novaTentativa (lançar como nova tentativa para quem já tem nota; padrão não) e
//   publicar (a nota já sai publicada para o aluno; padrão não, como o lançamento manual).
// - O arquivo (campo "arquivo", CSV ou XLSX, até 2 MB e 500 linhas) fica só na memória do
//   pedido. A 'conferencia' (sha256 do arquivo + turma, avaliação, escala, mapeamento,
//   opções e o plano: que linha lança que nota para quem) prende o que a tela mostrou: a
//   confirmação com qualquer diferença responde 409 import_changed e não grava nada.
// - Turma encerrada (B10) não recebe nota: a simulação avisa (turmaEncerrada) e a
//   confirmação responde 409 class_closed (assertClassOpen, antes de gravar).
// - Cada nota lançada é uma entrega nova (type 'manual' na avaliação da turma, 'impressa'
//   na prova; entryMode 'quick'; importSha256), com a auditoria grade_create (a mesma do
//   lançamento manual, "importada por planilha") e, com publicar, grade_publish; no fim
//   grade_imported com as contagens e o sha256, sem nomes nem notas. Tudo numa gravação só
//   (db.save({ only: ['submissions', 'auditLogs'] })); se ela falhar, a memória volta como
//   estava e a resposta é 503.
// ---------------------------------------------------------------------------
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const db = require('../database.js');
const {
    adminCanAccessClass,
    adminCanAccessCourse,
    adminCanAccessStudent,
    guarded,
    sendInternalError,
    sendRouteError,
    validateAdmin,
} = require('../middlewares.js');
const { outOfScopeMessage } = require('../utils/adminRoles.js');
const { canAccessAdminPermission } = require('../utils/adminPermissions.js');
const academicCalendar = require('../utils/academicCalendar.js');
const { recordAudit, withdrawUnsavedAuditEntries } = require('../utils/audit.js');
const { isCourseDeleted } = require('../utils/contentAccess.js');
const { body, oneOf, query, str } = require('../utils/inputSchema.js');
const { isBlockedUploadName } = require('../utils/uploadSecurity.js');
const { LIMITES, TabularFileError, XLSX_CONTENT_TYPE, buildXlsx, parseTabularFile } = require('../utils/tabularFile.js');
const {
    MANUAL_TYPE_LABELS,
    buildCsv,
    createResolvedGroupKey,
    describeSubmissionGrade,
    examTitle,
    recordGradeAudit,
    safeFilePart,
} = require('../utils/gradebook.js');
const { isAnonymizedStudent } = require('../utils/students.js');
const { isPlaceholderEmail } = require('../utils/studentIdentity.js');
const { compareText } = require('../utils/textSearch.js');
const studentImport = require('../utils/studentImport.js');
const gradeRules = require('../utils/gradeImport.js');

const BOOL_TEXT = ['sim', 'nao', 'não', 'true', 'false', '1', '0', 'on', 'off'];
const SCHEMA = body({
    modo: oneOf(['simular', 'confirmar'], { required: true, label: 'modo' }),
    courseId: str({ required: true, max: 100, label: 'curso' }),
    studentClass: str({ required: true, max: 100, label: 'turma' }),
    examKey: str({ required: true, max: 200, label: 'avaliação' }),
    escala: oneOf(gradeRules.SCALES, { label: 'escala da nota' }),
    mapeamento: str({ max: 8000, label: 'mapeamento das colunas' }),
    novaTentativa: oneOf(BOOL_TEXT, { label: 'nova tentativa para quem já tem nota' }),
    publicar: oneOf(BOOL_TEXT, { label: 'publicar as notas' }),
    sha256: str({ pattern: /^[a-f0-9]{64}$/i, label: 'conferência do arquivo' }),
    conferencia: str({ pattern: /^[a-f0-9]{64}$/i, label: 'conferência da planilha' }),
});
// Parâmetros da lista para preencher (GET .../import/template).
const TEMPLATE_QUERY = query({
    format: oneOf(['csv', 'xlsx', 'CSV', 'XLSX'], { label: 'formato' }),
    courseId: str({ required: true, max: 100, label: 'curso' }),
    studentClass: str({ required: true, max: 100, label: 'turma' }),
});
const FILE_MISSING = 'Envie a planilha das notas (CSV ou XLSX).';
const PLAN_CHANGED_ERROR = 'As colunas, as opções, a avaliação ou as notas da turma mudaram desde a conferência. Confira a planilha de novo antes de importar.';

function truthy(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    return ['sim', 'true', '1', 'on'].includes(String(value).trim().toLowerCase());
}

function sizeText() {
    const megabytes = LIMITES.maxBytes / (1024 * 1024);
    return Number.isInteger(megabytes) ? String(megabytes) : megabytes.toFixed(1).replace('.', ',');
}

// Turma encerrada? Pela propriedade do módulo (o B10 liga o efeito em academicCalendar).
function classIsClosed(cls) {
    return !!(cls && academicCalendar.isClassClosed(cls));
}

// O que a simulação mostrou, num hash. A confirmação só grava com o mesmo valor.
function conferenceToken(fileSha256, target, mapping, options, analysis) {
    const columns = Object.keys(mapping || {}).map(Number).sort((a, b) => a - b).map(index => [index, mapping[String(index)] || '']);
    const payload = JSON.stringify({
        v: 1,
        gravar: gradeRules.writePlan(analysis && analysis.linhas),
        arquivo: String(fileSha256 || '').toLowerCase(),
        curso: String(target.cls.courseId || ''),
        turma: String(target.cls.name || ''),
        avaliacao: target.examKey,
        colunas: columns,
        escala: options.escala,
        novaTentativa: !!options.novaTentativa,
        publicar: !!options.publicar,
    });
    return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

// gradeLaunch (de routes/adminSubmissions.js, passados pelo admin.js; os mesmos do lançamento manual):
//   loadExamQuestions(examKey), launchExamForClass(cls, examKey, questions, { place }),
//   previousLaunchAttempts(submissions, email, examKey, courseId),
//   newLaunchedSubmission({ previousAttempts, student, examKey, score, ... }).
function createAdminGradeImportRouter({ uploadErrorMessage, isUploadRequestError, gradeLaunch } = {}) {
    const router = express.Router();
    if (!gradeLaunch) throw new Error('createAdminGradeImportRouter precisa das regras do lançamento manual (gradeLaunch).');

    function sheetUpload() {
        return multer({
            storage: multer.memoryStorage(),
            limits: { fileSize: LIMITES.maxBytes, files: 1, fields: 12, fieldSize: 16 * 1024 },
            fileFilter: (req, file, cb) => {
                if (isBlockedUploadName(String(file.originalname || ''))) {
                    return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname));
                }
                cb(null, true);
            },
        }).single('arquivo');
    }

    // Recebe a planilha na memória do pedido; devolve { buffer, nome } ou null quando já
    // respondeu.
    function receiveSheet(req, res) {
        return new Promise(resolve => {
            sheetUpload()(req, res, guarded(req, res, error => {
                if (error) {
                    if (error.code === 'LIMIT_FILE_SIZE') {
                        res.status(413).json({ success: false, error: `O arquivo passa de ${sizeText()} MB. Divida a planilha em arquivos menores.`, code: 'file_too_large' });
                    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
                        res.status(400).json({ success: false, error: 'Envie a planilha em CSV ou XLSX, no campo do arquivo.', code: 'unsupported_format' });
                    } else if (error instanceof multer.MulterError || error.name === 'MulterError' || (isUploadRequestError && isUploadRequestError(error))) {
                        res.status(400).json({ success: false, error: uploadErrorMessage ? uploadErrorMessage(error) : 'O envio da planilha veio incompleto. Tente de novo.' });
                    } else {
                        sendRouteError(error, req, res);
                    }
                    return resolve(null);
                }
                if (!req.file || !req.file.buffer || !req.file.buffer.length) {
                    res.status(400).json({ success: false, error: FILE_MISSING, code: 'file_missing' });
                    return resolve(null);
                }
                resolve({ buffer: req.file.buffer, nome: String(req.file.originalname || '').slice(0, 200) });
            }));
        });
    }

    function refuseWithoutPermission(res, account) {
        if (canAccessAdminPermission(account, 'page.results')) return false;
        res.status(403).json({ success: false, error: 'Sua conta não possui permissão para esta operação.' });
        return true;
    }

    // Curso e turma, com o escopo da conta. Devolve a turma ou null quando já respondeu.
    function resolveClass(source, res, account) {
        const courseId = String(source.courseId || '').trim();
        const className = String(source.studentClass || '').trim();
        if (!courseId || !className) {
            res.status(400).json({ success: false, error: 'Escolha o curso e a turma.', field: courseId ? 'studentClass' : 'courseId' });
            return null;
        }
        const course = (db.memory.courses || []).find(item => item && String(item.id) === courseId);
        if (!course || isCourseDeleted(course)) {
            res.status(404).json({ success: false, error: 'Curso não encontrado.', field: 'courseId' });
            return null;
        }
        if (!adminCanAccessCourse(account, course.id)) {
            res.status(403).json({ success: false, error: outOfScopeMessage(account, 'O curso solicitado') });
            return null;
        }
        const cls = (db.memory.classes || []).find(item => item && item.name === className && String(item.courseId || '') === String(course.id));
        if (!cls) {
            res.status(404).json({ success: false, error: 'Turma não encontrada neste curso.', field: 'studentClass' });
            return null;
        }
        if (!adminCanAccessClass(account, cls.name, cls.courseId)) {
            res.status(403).json({ success: false, error: outOfScopeMessage(account, 'A turma solicitada') });
            return null;
        }
        return cls;
    }

    // A avaliação da turma, conferida como no lançamento manual. Devolve { examKey,
    // manualItem, titulo } ou null quando já respondeu.
    function resolveExam(req, res, cls) {
        const examKey = String(req.body.examKey || '').trim();
        const manual = /^man_/.test(examKey);
        const questions = manual ? [] : gradeLaunch.loadExamQuestions(examKey);
        const launchExam = gradeLaunch.launchExamForClass(cls, examKey, questions, { place: 'nesta turma' });
        if (launchExam.error) {
            res.status(400).json({ success: false, error: launchExam.error, field: 'examKey' });
            return null;
        }
        const manualItem = launchExam.manualItem || null;
        const titulo = manualItem ? String(manualItem.titulo || 'Avaliação da turma') : examTitle(examKey, { evaluations: db.memory.evaluations, classes: db.memory.classes });
        return { examKey, manualItem, titulo };
    }

    function previousFor(target) {
        const submissions = Array.isArray(db.memory.submissions) ? db.memory.submissions : [];
        return student => gradeLaunch.previousLaunchAttempts(submissions, student.email, target.examKey, target.cls.courseId);
    }

    // Lê a planilha e confere as linhas contra o cadastro e as notas de agora.
    function readAndAnalyze(upload, req, account, target) {
        const table = parseTabularFile(upload.buffer, { nomeArquivo: upload.nome });
        const suggested = studentImport.suggestMapping(table.cabecalho, gradeRules.FIELDS);
        const parsedMapping = studentImport.parseMapping(req.body.mapeamento, table.totalColunas, gradeRules.FIELDS);
        if (!parsedMapping.ok) throw new TabularFileError(parsedMapping.error, 'mapping_invalid');
        const mapping = parsedMapping.mapping || suggested;
        const problems = gradeRules.mappingProblems(mapping);
        const options = {
            escala: gradeRules.SCALES.includes(req.body.escala) ? req.body.escala : '0-10',
            novaTentativa: truthy(req.body.novaTentativa, false),
            publicar: truthy(req.body.publicar, false),
        };
        const analysis = problems.length
            ? { linhas: [], resumo: { total: table.linhas.length, lancar: 0, ignorar: 0, erro: 0 } }
            : gradeRules.analyzeGradeImport({
                linhas: table.linhas,
                mapping,
                escala: options.escala,
                students: db.memory.students,
                cls: target.cls,
                novaTentativa: options.novaTentativa,
                previousAttempts: previousFor(target),
                // Registro antigo sem curso ou turma completado como no quadro da turma.
                resolveSubmission: createResolvedGroupKey({ students: db.memory.students || [], classes: db.memory.classes || [] }).resolved,
                canAccessStudent: student => adminCanAccessStudent(account, student),
            });
        return { table, mapping, suggested, problems, analysis, options };
    }

    function sendImportError(formatError, req, res) {
        if (formatError instanceof TabularFileError) {
            return res.status(formatError.status || 400).json({ success: false, error: formatError.message, code: formatError.code, ...(formatError.linha ? { linha: formatError.linha } : {}) });
        }
        return sendRouteError(formatError, req, res);
    }

    // Lista da turma para preencher as notas (os alunos matriculados, em ordem de nome; o
    // aluno sem e-mail sai com o e-mail vazio e é achado pela matrícula). Quem saiu da turma
    // (Inativo, Transferido, Evadido) fica de fora, como na importação.
    router.get('/api/admin/submissions/import/template', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (refuseWithoutPermission(res, matchedAdmin)) return;
            const params = TEMPLATE_QUERY.check(req, res);
            if (!params) return;
            const format = String(params.format || 'csv').toLowerCase();
            const cls = resolveClass(params, res, matchedAdmin);
            if (!cls) return;
            const rows = (db.memory.students || [])
                .filter(student => student && !isAnonymizedStudent(student) && !gradeRules.hasLeftClass(student)
                    && gradeRules.enrolledInClass(student, cls) && adminCanAccessStudent(matchedAdmin, student))
                .map(student => [
                    String(student.nomeSocial || student.name || '').trim(),
                    String(student.matricula || '').trim(),
                    isPlaceholderEmail(student.email) ? '' : String(student.email || '').trim().toLowerCase(),
                    '',
                ])
                .sort((a, b) => compareText(a[0], b[0]));
            const fileBase = `notas-${safeFilePart(cls.name)}`;
            res.setHeader('Cache-Control', 'no-store');
            if (format === 'xlsx') {
                const buffer = buildXlsx(rows, { nomePlanilha: 'Notas', cabecalho: [...gradeRules.TEMPLATE_HEADER], formatos: ['texto', 'texto', 'texto', 'nota'] });
                res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
                res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
                return res.send(buffer);
            }
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
            res.send(buildCsv([[...gradeRules.TEMPLATE_HEADER], ...rows]));
        });
    });

    router.post('/api/admin/submissions/import', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            if (refuseWithoutPermission(res, matchedAdmin)) return;
            const upload = await receiveSheet(req, res);
            if (!upload) return;
            if (!SCHEMA.check(req, res)) return;
            const cls = resolveClass(req.body, res, matchedAdmin);
            if (!cls) return;
            const exam = resolveExam(req, res, cls);
            if (!exam) return;
            const target = { cls, ...exam };
            const confirming = req.body.modo === 'confirmar';
            if (confirming && (!req.body.sha256 || !req.body.conferencia)) {
                return res.status(400).json({ success: false, error: 'Confira a planilha antes de importar.', field: req.body.sha256 ? 'conferencia' : 'sha256' });
            }

            let read;
            try {
                read = readAndAnalyze(upload, req, matchedAdmin, target);
            } catch (error) {
                return sendImportError(error, req, res);
            }
            const { table, mapping, suggested, problems, analysis, options } = read;

            if (!confirming) {
                return res.json({
                    success: true,
                    arquivo: upload.nome,
                    sha256: table.sha256,
                    conferencia: conferenceToken(table.sha256, target, mapping, options, analysis),
                    formato: table.formato,
                    separador: table.separador,
                    planilha: table.planilha,
                    avisos: table.avisos || [],
                    campos: gradeRules.FIELDS.map(field => ({ id: field.id, rotulo: field.rotulo, obrigatorio: !!field.obrigatorio })),
                    colunas: table.cabecalho.map((titulo, indice) => ({
                        indice,
                        titulo,
                        sugerido: suggested[String(indice)] || '',
                        exemplo: (table.linhas.find(linha => String(linha.valores[indice] || '').trim()) || { valores: [] }).valores[indice] || '',
                    })),
                    mapeamento: mapping,
                    problemasMapeamento: problems,
                    escala: options.escala,
                    novaTentativa: options.novaTentativa,
                    publicar: options.publicar,
                    turma: cls.name,
                    turmaEncerrada: classIsClosed(cls),
                    avaliacao: {
                        examKey: target.examKey,
                        titulo: target.titulo,
                        manual: !!target.manualItem,
                        ...(target.manualItem ? { tipoRotulo: MANUAL_TYPE_LABELS[target.manualItem.tipo] || MANUAL_TYPE_LABELS.outro } : {}),
                    },
                    linhas: analysis.linhas.map(gradeRules.publicRow),
                    resumo: analysis.resumo,
                });
            }

            if (table.sha256 !== String(req.body.sha256).toLowerCase()) {
                return res.status(409).json({ success: false, code: 'import_changed', error: 'O arquivo mudou desde a conferência. Confira a planilha de novo antes de importar.' });
            }
            if (conferenceToken(table.sha256, target, mapping, options, analysis) !== String(req.body.conferencia).toLowerCase()) {
                return res.status(409).json({ success: false, code: 'import_changed', error: PLAN_CHANGED_ERROR });
            }
            if (problems.length) {
                return res.status(400).json({ success: false, code: 'mapping_invalid', error: problems.join(' ') });
            }
            // Turma encerrada não recebe nota (B10): antes de mexer em qualquer coisa.
            if (classIsClosed(cls)) {
                return res.status(409).json(academicCalendar.classClosedBody(new academicCalendar.ClassClosedError(cls)));
            }
            if (!academicCalendar.assertClassOpen(cls, { res })) return;
            const toLaunch = analysis.linhas.filter(row => row.acao === 'lancar');
            if (!toLaunch.length) {
                return res.status(400).json({ success: false, code: 'nothing_to_import', error: 'Nenhuma linha da planilha tem nota para lançar. Confira os erros e tente de novo.' });
            }

            // Daqui até gravar não há espera: a conferência acima vale para a memória de agora.
            if (!Array.isArray(db.memory.submissions)) db.memory.submissions = [];
            if (!Array.isArray(db.memory.auditLogs)) db.memory.auditLogs = [];
            const submissions = db.memory.submissions;
            const auditStart = db.memory.auditLogs.length;
            const actor = (matchedAdmin && (matchedAdmin.email || matchedAdmin.name)) || 'admin';
            const now = Date.now();
            const added = [];
            const type = target.manualItem ? 'manual' : 'impressa';
            toLaunch.forEach(row => {
                const student = row.aluno;
                const email = String(student.email || '').trim().toLowerCase();
                const submission = gradeLaunch.newLaunchedSubmission({
                    // O grupo do lançamento manual no quadro da turma (sem as entregas de uma
                    // aplicação da prova no sistema, que têm coluna própria): número da
                    // tentativa e regra vêm dele.
                    previousAttempts: row.anteriores || [],
                    student: { name: student.name, email, studentClass: cls.name, courseId: cls.courseId || null },
                    examKey: target.examKey,
                    score: row.nota,
                    extra: { importSha256: table.sha256, importLine: row.n },
                    type,
                    entryMode: 'quick',
                    launchedBy: actor,
                });
                if (options.publicar) {
                    submission.gradePublished = true;
                    submission.gradePublishedAt = now;
                    submission.gradePublishedBy = actor;
                }
                submissions.push(submission);
                added.push(submission);
                recordGradeAudit(db.memory, {
                    req,
                    actor: matchedAdmin,
                    submission,
                    action: 'grade_create',
                    field: 'Nota',
                    oldValue: '',
                    newValue: `${describeSubmissionGrade(submission, target.titulo)} · importada por planilha (${type}, linha ${row.n})`,
                });
                if (options.publicar) {
                    recordGradeAudit(db.memory, {
                        req,
                        actor: matchedAdmin,
                        submission,
                        action: 'grade_publish',
                        field: 'Publicação da nota',
                        oldValue: `${describeSubmissionGrade(submission, target.titulo)} · em revisão`,
                        newValue: 'publicada para o aluno (importação de notas)',
                    });
                }
            });
            const counts = {
                lancadas: added.length,
                ignoradas: analysis.linhas.filter(row => row.acao === 'ignorar').length,
                erros: analysis.linhas.filter(row => row.acao === 'erro').length,
                publicadas: options.publicar ? added.length : 0,
            };
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'grade_imported',
                category: 'grade',
                courseId: cls.courseId,
                studentClass: cls.name,
                examKey: target.examKey,
                details: {
                    sha256: table.sha256,
                    formato: table.formato,
                    escala: options.escala,
                    linhas: analysis.linhas.length,
                    notas: counts.lancadas,
                    ignoradas: counts.ignoradas,
                    erros: counts.erros,
                    publicadas: counts.publicadas,
                    novaTentativa: options.novaTentativa,
                },
            });

            const ourAudit = db.memory.auditLogs.slice(auditStart);
            try {
                await db.save({ only: ['submissions', 'auditLogs'] });
            } catch (error) {
                // Nada pela metade: as notas lançadas e as entradas da auditoria saem da memória.
                added.forEach(submission => {
                    const at = submissions.indexOf(submission);
                    if (at >= 0) submissions.splice(at, 1);
                });
                withdrawUnsavedAuditEntries(db.memory, ourAudit);
                return sendInternalError(error, req, res, 'Falha ao gravar as notas importadas.');
            }

            res.json({
                success: true,
                sha256: table.sha256,
                ...counts,
                avaliacao: { examKey: target.examKey, titulo: target.titulo },
                linhas: analysis.linhas.map(gradeRules.publicRow),
            });
        });
    });

    return router;
}

module.exports = { createAdminGradeImportRouter };
