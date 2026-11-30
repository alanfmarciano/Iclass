// ---------------------------------------------------------------------------
// Importar alunos por planilha pelo painel (fase 3, C20 / P4-S6: FUN-08, UXI-18; D9 e
// D10 do desenho P4). As regras de cada linha ficam em utils/studentImport.js; aqui ficam
// o envio do arquivo, o escopo, a gravação e a auditoria.
//
// GET  /api/admin/students/import/template?format=csv|xlsx&studentClass=
//      planilha modelo: Nome; Nome social; E-mail; Matrícula; Telefone; Telefone do
//      responsável; Data de nascimento; Turma, com uma linha de exemplo (que a importação
//      reconhece e nunca importa)
// POST /api/admin/students/import   (multipart: arquivo + campos)
//      modo 'simular': confere e devolve { sha256, conferencia, colunas, mapeamento,
//      linhas, resumo }
//      modo 'confirmar': com o sha256 e a conferencia da simulação, cria e matricula, e
//      devolve as senhas temporárias UMA vez ({ criados: [{ nome, login, senhaTemporaria,
//      ... }] })
//
// Regras:
// - Permissão students.import no guarda (adminPermissions.js) e de novo aqui. Professor
//   importa só para turma dele; secretaria, para as turmas das escolas dela; a coordenação
//   (só consulta) recebe 403 read_only_account no guarda.
// - O arquivo (campo "arquivo", CSV ou XLSX, até 2 MB e 500 linhas) fica só na memória do
//   pedido: nada dele é gravado. Simular e confirmar recebem o mesmo arquivo; o servidor
//   confere tudo de novo na confirmação e recusa com 409 import_changed se o sha256 não
//   bate (D9). A 'conferencia' (sha256 do arquivo + curso, turma de destino, mapeamento,
//   opções e o plano: que linha cria e que linha matricula qual cadastro) prende também as
//   escolhas e o que foi mostrado: confirmar com outro mapeamento ou outra opção, ou com o
//   cadastro ou as turmas mudados a ponto de uma linha passar a criar, a matricular ou a
//   matricular outra pessoa (ou a deixar de gravar), é o mesmo 409, para nunca gravar o
//   que não foi conferido. A conferência é refeita depois das senhas, antes de gravar.
// - Turma encerrada (B10, academicCalendar.isClassClosed) não recebe matrícula nova, como
//   no bulk-enroll: linha para ela vira erro na conferência, e a confirmação com a turma
//   de destino encerrada responde 409 class_closed.
// - A importação nunca altera um cadastro que já existe (D10): só matricula (com
//   matricularExistentes, padrão ligado) ou ignora.
// - Aluno novo nasce Ativo, com senha temporária gerada (scrypt assíncrono, de 4 em 4) e
//   troca no primeiro acesso. A senha só sai na resposta da confirmação; no banco fica o
//   hash e na auditoria nem isso.
// - Prova em andamento numa turma de destino: a simulação avisa e a confirmação recusa
//   com 409 exam_in_progress (500 senhas seguidas disputariam o servidor com a prova).
//   "Em andamento" é a aplicação aguardando, em andamento ou pausada dentro da janela da
//   troca de senha (classExamWindowEnd: fim do cronômetro com folga ou, sem cronômetro,
//   4 h depois do início): aplicação esquecida aberta há dias não trava a importação.
// - Auditoria na mesma gravação: student_imported (contagens e sha256, sem nomes) e, por
//   aluno, 'create' (criado pela importação) ou 'bulk_enroll' (matriculado), na ficha.
//   Gravação única db.save({ only: ['students', 'auditLogs'] }); se ela falhar, a memória
//   volta como estava (as senhas mostradas não valeriam).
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
const enrollmentHistory = require('../utils/enrollmentHistory.js');
const settingsUtil = require('../utils/settings.js');
const { recordAudit, withdrawUnsavedAuditEntries } = require('../utils/audit.js');
const { isCourseDeleted } = require('../utils/contentAccess.js');
const { body, oneOf, str } = require('../utils/inputSchema.js');
const { isBlockedUploadName } = require('../utils/uploadSecurity.js');
const { LIMITES, TabularFileError, XLSX_CONTENT_TYPE, buildXlsx, parseTabularFile } = require('../utils/tabularFile.js');
const { buildCsv } = require('../utils/gradebook.js');
const { ACTIVE_APPLICATION_STATUSES } = require('../utils/examApplications.js');
const { classExamWindowEnd, requirePasswordChange } = require('../utils/passwordChange.js');
const { generateTemporaryPassword } = require('../utils/passwordPolicy.js');
const studentIdentity = require('../utils/studentIdentity.js');
const {
    DEFAULT_STATUS,
    classEntryName,
    diffStudentForAudit,
    normalizeClassEntriesForStorage,
    recordStudentAudit,
} = require('../utils/students.js');
const importRules = require('../utils/studentImport.js');

const HASH_BATCH = 4;
const BOOL_TEXT = ['sim', 'nao', 'não', 'true', 'false', '1', '0', 'on', 'off'];
const SCHEMA = body({
    modo: oneOf(['simular', 'confirmar'], { required: true, label: 'modo' }),
    courseId: str({ required: true, max: 100, label: 'curso' }),
    studentClass: str({ max: 100, label: 'turma de destino' }),
    mapeamento: str({ max: 8000, label: 'mapeamento das colunas' }),
    semEmailPermitido: oneOf(BOOL_TEXT, { label: 'alunos sem e-mail' }),
    matricularExistentes: oneOf(BOOL_TEXT, { label: 'matricular quem já existe' }),
    sha256: str({ pattern: /^[a-f0-9]{64}$/i, label: 'conferência do arquivo' }),
    conferencia: str({ pattern: /^[a-f0-9]{64}$/i, label: 'conferência da planilha' }),
});
const FILE_MISSING = 'Envie a planilha dos alunos (CSV ou XLSX).';
// Confirmação diferente do que a tela mostrou (escolhas ou o que cada linha faria): D9.
const PLAN_CHANGED_ERROR = 'As colunas, as opções, a turma ou o cadastro mudaram desde a conferência. Confira a planilha de novo antes de importar.';
// A frase do bulk-enroll (B10): a mesma constante de academicCalendar.js.
const CLOSED_CLASS_ENROLL_REFUSAL = academicCalendar.CLASS_CLOSED_ENROLL_MESSAGE;

// Turma encerrada? Pela propriedade do módulo (o B10 liga o efeito em academicCalendar).
function classIsClosed(cls) {
    return !!(cls && academicCalendar.isClassClosed(cls));
}

// Matrícula nova pela importação: a mesma função de todos os caminhos que mudam turmas
// (utils/enrollmentHistory.js, B10 / P2-S9), com a data de hoje no fuso da escola.
function enrollmentChange(student, nextEntries) {
    return enrollmentHistory.applyClassMembershipChange(db.memory, student, nextEntries, { today: settingsUtil.today(), isClosed: classIsClosed });
}

// O que a simulação mostrou, num hash: o arquivo, o destino, o mapeamento (com todas as
// colunas, na ordem), as opções e o plano de gravação (que linha cria e que linha
// matricula qual cadastro). A confirmação só grava com o mesmo valor (D9).
function conferenceToken(fileSha256, destination, mapping, options, analysis) {
    const columns = Object.keys(mapping || {}).map(Number).sort((a, b) => a - b).map(index => [index, mapping[String(index)] || '']);
    const payload = JSON.stringify({
        v: 2,
        // O que cada linha faria (criar ou matricular quem): erro que virou criar entre os
        // dois passos não passa sem ser mostrado.
        gravar: importRules.writePlan(analysis && analysis.linhas),
        arquivo: String(fileSha256 || '').toLowerCase(),
        curso: String(destination.course.id),
        turma: destination.defaultClass ? destination.defaultClass.name : '',
        colunas: columns,
        semEmailPermitido: !!options.semEmailPermitido,
        matricularExistentes: !!options.matricularExistentes,
    });
    return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function truthy(value, fallback) {
    if (value === undefined || value === null || value === '') return fallback;
    return ['sim', 'true', '1', 'on'].includes(String(value).trim().toLowerCase());
}

function actorEmail(account) {
    return (account && (account.email || account.name)) || 'admin';
}

function sizeText() {
    const megabytes = LIMITES.maxBytes / (1024 * 1024);
    return Number.isInteger(megabytes) ? String(megabytes) : megabytes.toFixed(1).replace('.', ',');
}

// Turmas do curso com prova agora (aplicação aguardando, em andamento ou pausada, dentro
// da janela dela): a mesma conta do "aluno em prova" da troca de senha.
function classesWithExamInProgress(courseId, now = Date.now()) {
    const names = new Set();
    (db.memory.examApplications || []).forEach(application => {
        if (!application || !ACTIVE_APPLICATION_STATUSES.has(application.status)) return;
        if (application.courseId && String(application.courseId) !== String(courseId)) return;
        if (now > classExamWindowEnd(application, now)) return;
        const name = String(application.studentClass || '').trim();
        if (name) names.add(name);
    });
    return names;
}

function createAdminStudentImportRouter({ uploadErrorMessage, isUploadRequestError } = {}) {
    const router = express.Router();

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
        if (canAccessAdminPermission(account, 'students.import')) return false;
        res.status(403).json({ success: false, error: 'Sua conta não possui permissão para esta operação.' });
        return true;
    }

    // Curso e turma de destino, com o escopo da conta. Devolve { course, defaultClass,
    // classes } ou null quando já respondeu.
    function resolveDestination(req, res, account) {
        const courseId = String(req.body.courseId || '').trim();
        const course = (db.memory.courses || []).find(item => item && String(item.id) === courseId);
        if (!course || isCourseDeleted(course)) {
            res.status(404).json({ success: false, error: 'Curso não encontrado.', field: 'courseId' });
            return null;
        }
        if (!adminCanAccessCourse(account, course.id)) {
            res.status(403).json({ success: false, error: outOfScopeMessage(account, 'O curso solicitado') });
            return null;
        }
        const classes = (db.memory.classes || []).filter(cls => cls && String(cls.courseId) === String(course.id) && cls.name);
        const className = String(req.body.studentClass || '').trim();
        let defaultClass = null;
        if (className) {
            defaultClass = classes.find(cls => cls.name === className) || null;
            if (!defaultClass) {
                res.status(404).json({ success: false, error: 'Turma não encontrada neste curso.', field: 'studentClass' });
                return null;
            }
            if (!adminCanAccessClass(account, defaultClass.name, defaultClass.courseId)) {
                res.status(403).json({ success: false, error: outOfScopeMessage(account, 'A turma solicitada') });
                return null;
            }
        }
        return { course, defaultClass, classes };
    }

    // Lê a planilha e confere as linhas contra o cadastro de agora.
    function readAndAnalyze(upload, req, account, destination) {
        const table = parseTabularFile(upload.buffer, { nomeArquivo: upload.nome });
        const suggested = importRules.suggestMapping(table.cabecalho);
        const parsedMapping = importRules.parseMapping(req.body.mapeamento, table.totalColunas);
        if (!parsedMapping.ok) {
            const error = new TabularFileError(parsedMapping.error, 'mapping_invalid');
            throw error;
        }
        const mapping = parsedMapping.mapping || suggested;
        const problems = importRules.mappingProblems(mapping);
        const options = {
            semEmailPermitido: truthy(req.body.semEmailPermitido, false),
            matricularExistentes: truthy(req.body.matricularExistentes, true),
        };
        const analysis = problems.length
            ? { linhas: [], resumo: { total: table.linhas.length, criar: 0, matricular: 0, ignorar: 0, erro: 0 } }
            : importRules.analyzeImport({
                linhas: table.linhas,
                mapping,
                students: db.memory.students,
                classes: destination.classes,
                courseId: destination.course.id,
                defaultClass: destination.defaultClass,
                ...options,
                canAccessClass: cls => adminCanAccessClass(account, cls.name, cls.courseId),
                canAccessStudent: student => adminCanAccessStudent(account, student),
                isClassClosed: classIsClosed,
            });
        return { table, mapping, suggested, problems, analysis, options };
    }

    function examBlockers(analysis, courseId) {
        const busy = classesWithExamInProgress(courseId);
        if (!busy.size) return [];
        const targets = new Set(analysis.linhas.filter(row => row.acao === 'criar' || row.acao === 'matricular').map(row => row.turma));
        return [...targets].filter(name => busy.has(name)).sort();
    }

    // Recusa prevista do arquivo (TabularFileError, com o código: file_too_large,
    // too_many_rows, mapping_invalid...) vai com a mensagem dela, como a importação do
    // banco de questões; o resto passa por sendRouteError (500 com o código do erro).
    function sendImportError(formatError, req, res) {
        if (formatError instanceof TabularFileError) {
            return res.status(formatError.status || 400).json({ success: false, error: formatError.message, code: formatError.code, ...(formatError.linha ? { linha: formatError.linha } : {}) });
        }
        return sendRouteError(formatError, req, res);
    }

    router.get('/api/admin/students/import/template', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (refuseWithoutPermission(res, matchedAdmin)) return;
            const format = String(req.query.format || 'csv').trim().toLowerCase();
            if (!['csv', 'xlsx'].includes(format)) return res.status(400).json({ success: false, error: 'Formato inválido. Use csv ou xlsx.', field: 'format' });
            const turma = String(req.query.studentClass || '').trim().slice(0, 100);
            const example = importRules.templateExampleRow(turma);
            res.setHeader('Cache-Control', 'no-store');
            if (format === 'xlsx') {
                const buffer = buildXlsx([example], {
                    nomePlanilha: 'Alunos',
                    cabecalho: [...importRules.TEMPLATE_HEADER],
                    formatos: ['texto', 'texto', 'texto', 'texto', 'texto', 'texto', 'data', 'texto'],
                });
                res.setHeader('Content-Type', XLSX_CONTENT_TYPE);
                res.setHeader('Content-Disposition', 'attachment; filename="modelo-importacao-alunos.xlsx"');
                return res.send(buffer);
            }
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', 'attachment; filename="modelo-importacao-alunos.csv"');
            res.send(buildCsv([[...importRules.TEMPLATE_HEADER], example]));
        });
    });

    router.post('/api/admin/students/import', (req, res) => {
        validateAdmin(req, res, async (config, matchedAdmin) => {
            if (refuseWithoutPermission(res, matchedAdmin)) return;
            const upload = await receiveSheet(req, res);
            if (!upload) return;
            if (!SCHEMA.check(req, res)) return;
            const destination = resolveDestination(req, res, matchedAdmin);
            if (!destination) return;
            const confirming = req.body.modo === 'confirmar';
            if (confirming && !req.body.sha256) {
                return res.status(400).json({ success: false, error: 'Confira a planilha antes de importar.', field: 'sha256' });
            }
            if (confirming && !req.body.conferencia) {
                return res.status(400).json({ success: false, error: 'Confira a planilha antes de importar.', field: 'conferencia' });
            }
            // Turma de destino encerrada: recusa como o bulk-enroll (a simulação só mostra as
            // linhas com o erro, para quem confere saber o motivo).
            if (confirming && classIsClosed(destination.defaultClass)) {
                return res.status(409).json({ success: false, code: 'class_closed', error: CLOSED_CLASS_ENROLL_REFUSAL });
            }

            let read;
            try {
                read = readAndAnalyze(upload, req, matchedAdmin, destination);
            } catch (error) {
                return sendImportError(error, req, res);
            }
            const { table, mapping, suggested, problems, analysis, options } = read;

            if (!confirming) {
                const blockers = examBlockers(analysis, destination.course.id);
                return res.json({
                    success: true,
                    arquivo: upload.nome,
                    sha256: table.sha256,
                    conferencia: conferenceToken(table.sha256, destination, mapping, options, analysis),
                    formato: table.formato,
                    separador: table.separador,
                    planilha: table.planilha,
                    avisos: table.avisos || [],
                    campos: importRules.FIELDS.map(field => ({ id: field.id, rotulo: field.rotulo, obrigatorio: !!field.obrigatorio })),
                    colunas: table.cabecalho.map((titulo, indice) => ({
                        indice,
                        titulo,
                        sugerido: suggested[String(indice)] || '',
                        exemplo: (table.linhas.find(linha => String(linha.valores[indice] || '').trim()) || { valores: [] }).valores[indice] || '',
                    })),
                    mapeamento: mapping,
                    problemasMapeamento: problems,
                    semEmailPermitido: options.semEmailPermitido,
                    matricularExistentes: options.matricularExistentes,
                    turmaDestino: destination.defaultClass ? destination.defaultClass.name : '',
                    turmaEncerrada: classIsClosed(destination.defaultClass),
                    provaEmAndamento: blockers,
                    linhas: analysis.linhas.map(importRules.publicRow),
                    resumo: analysis.resumo,
                });
            }

            if (table.sha256 !== String(req.body.sha256).toLowerCase()) {
                return res.status(409).json({ success: false, code: 'import_changed', error: 'O arquivo mudou desde a conferência. Confira a planilha de novo antes de importar.' });
            }
            if (conferenceToken(table.sha256, destination, mapping, options, analysis) !== String(req.body.conferencia).toLowerCase()) {
                return res.status(409).json({ success: false, code: 'import_changed', error: PLAN_CHANGED_ERROR });
            }
            if (problems.length) {
                return res.status(400).json({ success: false, code: 'mapping_invalid', error: problems.join(' ') });
            }
            const blockers = examBlockers(analysis, destination.course.id);
            if (blockers.length) {
                return res.status(409).json({
                    success: false,
                    code: 'exam_in_progress',
                    turmas: blockers,
                    error: `Há prova em andamento na turma ${blockers.join(', ')}. Importe os alunos depois que a prova terminar.`,
                });
            }
            const toCreate = analysis.linhas.filter(row => row.acao === 'criar');
            if (!toCreate.length && !analysis.linhas.some(row => row.acao === 'matricular')) {
                return res.status(400).json({ success: false, code: 'nothing_to_import', error: 'Nenhuma linha da planilha cria aluno nem faz matrícula na turma. Confira os erros e tente de novo.' });
            }

            // Senhas temporárias: o scrypt assíncrono de 4 em 4 (a fila do database.js
            // também limita), antes de mexer no cadastro.
            const passwords = new Map();
            try {
                for (let start = 0; start < toCreate.length; start += HASH_BATCH) {
                    const batch = toCreate.slice(start, start + HASH_BATCH);
                    // eslint-disable-next-line no-await-in-loop
                    const hashes = await Promise.all(batch.map(() => {
                        const plain = generateTemporaryPassword();
                        return db.hashPasswordAsync(plain).then(hash => ({ plain, hash }));
                    }));
                    batch.forEach((row, index) => passwords.set(row.n, hashes[index]));
                }
            } catch (error) {
                return sendInternalError(error, req, res, 'Falha ao gerar as senhas da importação.');
            }

            // Durante a espera outro pedido pode ter cadastrado alguém: confere de novo com o
            // cadastro de agora, de uma vez, até gravar (sem outra espera no meio).
            let final;
            try {
                final = readAndAnalyze(upload, req, matchedAdmin, destination).analysis;
            } catch (error) {
                return sendImportError(error, req, res);
            }
            // O plano tem de continuar o conferido: linha que passou a criar ou a matricular
            // (ou a matricular outro cadastro) durante a espera não é gravada sem ser mostrada.
            if (JSON.stringify(importRules.writePlan(final.linhas)) !== JSON.stringify(importRules.writePlan(analysis.linhas))) {
                return res.status(409).json({ success: false, code: 'import_changed', error: PLAN_CHANGED_ERROR });
            }

            const students = db.memory.students;
            const actor = actorEmail(matchedAdmin);
            const now = Date.now();
            const created = [];
            const enrolled = [];
            const undo = { added: [], replaced: [] };
            if (!Array.isArray(db.memory.auditLogs)) db.memory.auditLogs = [];
            const auditStart = db.memory.auditLogs.length;
            const outcome = [];
            final.linhas.forEach(row => {
                const cls = destination.classes.find(item => item.name === row.turma) || null;
                if (row.acao === 'criar') {
                    const secret = passwords.get(row.n);
                    if (!secret || !cls) {
                        row.acao = 'erro';
                        row.mensagens = ['O cadastro mudou durante a importação: importe esta linha de novo.'];
                        outcome.push(row);
                        return;
                    }
                    const fields = row.campos;
                    // Matrícula com 'desde' (histórico de matrícula, B10 / P2-S9), como o
                    // cadastro pela ficha (student/create).
                    const entry = enrollmentChange(null, [{ name: cls.name, courseId: cls.courseId, period: cls.period || '' }]).classes[0];
                    const student = {
                        name: fields.name,
                        nomeSocial: fields.nomeSocial || '',
                        email: fields.email || '',
                        matricula: fields.matricula || '',
                        phone: fields.phone || '',
                        guardianPhone: fields.guardianPhone || '',
                        birthDate: fields.birthDate || '',
                        unidade: '',
                        status: DEFAULT_STATUS,
                        guardian: null,
                        accessibility: null,
                        password: secret.hash,
                        classes: [entry],
                        studentClass: cls.name,
                        period: cls.period || 'Tarde',
                        loginTime: null,
                        recoveryRequested: false,
                        passwordChangedAt: new Date(now).toISOString(),
                        createdAt: now,
                        updatedAt: now,
                        // Só o hash do arquivo, nunca o conteúdo (D10).
                        createdVia: 'importacao',
                        importSha256: table.sha256,
                    };
                    requirePasswordChange(student, 'created');
                    studentIdentity.assignStudentId(db.memory, student);
                    if (!student.email) {
                        student.email = studentIdentity.placeholderEmail(student.id);
                        student.semEmail = true;
                    }
                    students.push(student);
                    undo.added.push(student);
                    recordStudentAudit(db.memory, {
                        actor,
                        studentEmail: student.email,
                        action: 'create',
                        changes: [{ field: 'Cadastro', oldValue: '', newValue: 'Aluno criado pela importação de planilha' }],
                        req,
                    });
                    created.push({
                        n: row.n,
                        nome: student.nomeSocial || student.name,
                        nomeCompleto: student.name,
                        login: student.semEmail ? student.matricula : student.email,
                        semEmail: !!student.semEmail,
                        matricula: student.matricula,
                        turma: cls.name,
                        senhaTemporaria: secret.plain,
                    });
                    outcome.push(row);
                    return;
                }
                if (row.acao === 'matricular' && cls) {
                    const index = students.indexOf(row.aluno);
                    if (index < 0) { row.acao = 'erro'; row.mensagens = ['O cadastro mudou durante a importação: importe esta linha de novo.']; outcome.push(row); return; }
                    const before = students[index];
                    const current = Array.isArray(before.classes) && before.classes.length ? before.classes : (before.studentClass ? [before.studentClass] : []);
                    const nextClasses = [...normalizeClassEntriesForStorage(current), { name: cls.name, courseId: cls.courseId, period: cls.period || '' }];
                    const changes = diffStudentForAudit(before, { classes: nextClasses });
                    const primaryName = classEntryName(before.studentClass) || classEntryName(nextClasses[0]);
                    // Histórico de matrícula (B10 / P2-S9), como o bulk-enroll: a matrícula
                    // nova ganha 'desde' e o histórico do cadastro segue junto. O desfazer
                    // da falha de gravação devolve o cadastro de antes inteiro (undo.replaced).
                    const membership = enrollmentChange(before, nextClasses);
                    const next = {
                        ...before,
                        classes: membership.classes,
                        studentClass: primaryName,
                        period: before.period || (primaryName === cls.name ? cls.period || '' : ''),
                        updatedAt: now,
                    };
                    if (membership.historicoMatriculas !== undefined) next.historicoMatriculas = membership.historicoMatriculas;
                    students[index] = next;
                    undo.replaced.push({ before, next });
                    if (changes.length) {
                        recordStudentAudit(db.memory, { actor, studentEmail: before.email, action: 'bulk_enroll', changes, req });
                    }
                    enrolled.push({ n: row.n, nome: before.nomeSocial || before.name || '', login: studentIdentity.hasPlaceholderEmail(before) ? (before.matricula || '') : String(before.email || '').toLowerCase(), turma: cls.name });
                    outcome.push(row);
                    return;
                }
                outcome.push(row);
            });

            const counts = { criados: created.length, matriculados: enrolled.length, ignorados: 0, erros: 0 };
            outcome.forEach(row => {
                if (row.acao === 'ignorar') counts.ignorados += 1;
                if (row.acao === 'erro') counts.erros += 1;
            });
            const turmas = [...new Set([...created, ...enrolled].map(item => item.turma))].sort();
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'student_imported',
                category: 'student',
                courseId: destination.course.id,
                studentClass: destination.defaultClass ? destination.defaultClass.name : (turmas[0] || ''),
                details: {
                    sha256: table.sha256,
                    formato: table.formato,
                    linhas: final.linhas.length,
                    ...counts,
                    turmas,
                    semEmailPermitido: options.semEmailPermitido,
                    matricularExistentes: options.matricularExistentes,
                },
            });

            // As entradas da auditoria deste pedido (entraram agora, sem espera no meio).
            const ourAudit = db.memory.auditLogs.slice(auditStart);
            try {
                await db.save({ only: ['students', 'auditLogs'] });
            } catch (error) {
                // Nada pela metade: os alunos criados saem, as matrículas voltam e as entradas
                // da auditoria saem da memória; as senhas que iam ser mostradas não valem.
                undo.added.forEach(student => {
                    const at = students.indexOf(student);
                    if (at >= 0) students.splice(at, 1);
                });
                undo.replaced.forEach(({ before, next }) => {
                    const at = students.indexOf(next);
                    if (at >= 0) students[at] = before;
                });
                withdrawUnsavedAuditEntries(db.memory, ourAudit);
                return sendInternalError(error, req, res, 'Falha ao gravar os alunos importados.');
            }

            res.setHeader('Cache-Control', 'no-store');
            res.json({
                success: true,
                sha256: table.sha256,
                ...counts,
                criados: created,
                matriculadosLista: enrolled,
                linhas: outcome.map(importRules.publicRow),
            });
        });
    });

    return router;
}

module.exports = { createAdminStudentImportRouter };
