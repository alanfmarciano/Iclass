// ---------------------------------------------------------------------------
// Conteúdo do curso no painel: apostilas, avaliações e envio de arquivos e imagens das
// unidades. Saiu do admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do
// G5) sem mudar comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os
// middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js confere a
// pilha). Montado em admin.js por createAdminContentRouter(deps), com os ajudantes de
// envio de arquivo de utils/adminUploads.js (uploadForRequest, sendUploadError, rejectInvalidUpload).
//
// PUT    /api/admin/material/:key
// POST   /api/admin/material/create
// POST   /api/admin/evaluation
// GET    /api/admin/evaluation/:key
// PUT    /api/admin/evaluation/:key
// POST   /api/admin/evaluation/duplicate
// POST   /api/admin/upload
// POST   /api/admin/upload-image
// POST   /api/admin/material/link
// POST   /api/admin/material/delete-file
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const { logError } = require('../utils/errorLog.js');
const {
    validateAdmin,
    adminCanAccessCourse,
    adminCanAccessClass,
    adminCanAccessItem,
    guarded,
    sendInternalError,
    sendRouteError,
} = require('../middlewares.js');
const { importWarningsFor, parseEvaluationMarkdownWithWarnings } = require('../utils/parser.js');
const { stripFileAccessTokens } = require('../utils/contentMedia.js');
const fileStore = require('../utils/storage.js');
const runtimePaths = require('../runtimePaths.js');
const { adminIdField, adminTextField, body, either, list, num, str } = require('../utils/inputSchema.js');
const { normalizeEvaluationQuestions, questionInputSchema } = require('../utils/questionModel.js');
// Tema da prova: vira a categoria da questão salva no banco, com o mesmo teto (500, com
// contador; decisões §12, sobra do H9b; routes/adminQuestionBank.js).
const { QUESTION_CATEGORY_MAX_CHARS } = require('./adminQuestionBank.js');
const {
    addExtraUnit,
    courseClasses: contentCourseClasses,
    effectiveStructure,
    ensureOverrides,
    findClass: findContentClass,
    forkEvaluation,
    forkMaterial,
    resetOverridesForCourseItem,
    resolveBaseKey,
    uniqueVariantKey,
} = require('../utils/classContent.js');
const { recordAcademicAudit } = require('../utils/academicAudit.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes. Os campos
// opcionais (adminIdField, adminTextField, adminEmailField) vêm de utils/inputSchema.js.

// Avaliação (POST e PUT /api/admin/evaluation, fase 3, P3-S1): tipo e tamanho de cada
// campo da questão pelo schema do modelo (questionInputSchema, utils/questionModel.js, o
// mesmo da correção ao vivo). Título, tema e rubrica geral não tinham limite na tela: os
// tetos são largos. O tema vira a categoria da questão salva no banco, com o mesmo teto
// (QUESTION_CATEGORY_MAX_CHARS, 500, com contador; decisões §12, sobra do H9b).
const evaluationQuestionField = () => questionInputSchema();
const evaluationFields = () => ({
    title: adminTextField(1000, 'título'),
    theme: adminTextField(QUESTION_CATEGORY_MAX_CHARS, 'tema'),
    rubric: str({ max: 200000, trim: false, nullable: true, label: 'rubrica' }),
    questions: list(evaluationQuestionField(), { max: 1000, nullable: true, label: 'questões' }),
    courseId: adminIdField('curso'),
    studentClass: adminTextField(200, 'turma'),
    moduleId: either([str({ max: 200, label: 'módulo' }), num({ label: 'módulo' })], { nullable: true, label: 'módulo' }),
    scope: adminTextField(20, 'escopo'),
});
const ADMIN_SCHEMAS = {
    evaluation: body(evaluationFields()),
};

// Avaliação estruturada: título, tema, rubrica e as questões pelo modelo único da
// questão (utils/questionModel.js, D3 do P3): tipos, pontos, explicação e rubrica.
function normalizeEvaluationPayload(payload) {
    const title = String(payload?.title || '').trim();
    if (!title) throw Object.assign(new Error('Título da avaliação é obrigatório.'), { status: 400 });
    const questions = normalizeEvaluationQuestions(payload.questions);
    return {
        title,
        theme: String(payload.theme || '').trim(),
        rubric: String(payload.rubric || '').trim(),
        questions,
    };
}

function forEachCourseUnit(callback) {
    const courses = db.memory.courses || [];
    courses.forEach(course => {
        (course.structure || []).forEach(mod => {
            (mod.units || []).forEach(unit => callback(unit, mod, course));
        });
    });

    // Compatibilidade com bases antigas que ainda usam courseStructure.
    (db.memory.courseStructure || []).forEach(mod => {
        (mod.units || []).forEach(unit => callback(unit, mod, null));
    });
}

function getFilesForApostila(key) {
    let files = [];
    forEachCourseUnit(unit => {
        if (unit.apostilaKey === key) {
            files = unit.files || [];
        }
    });
    return files;
}

// Função de backup automático
function makeBackup(key, content, isJson = false) {
    const backupDir = runtimePaths.BACKUPS_DIR;
    if (!fs.existsSync(backupDir)) {
        fs.mkdirSync(backupDir, { recursive: true });
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const ext = isJson ? '.json' : '.md';
    const backupPath = path.join(backupDir, `${key}_${timestamp}${ext}.bak`);
    fs.writeFileSync(backupPath, content, 'utf8');
    // Ficam as 30 mais recentes de cada arquivo (H4b, CONF-11); antes eram ilimitadas.
    try { require('../utils/backupStore.js').pruneEditBackups(backupDir); } catch (e) { logError('retenção dos .bak', e); }
}

function createAdminContentRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload } = {}) {
    if (typeof uploadForRequest !== 'function' || typeof sendUploadError !== 'function' || typeof rejectInvalidUpload !== 'function') {
        throw new Error('Dependências de upload inválidas para adminContent.');
    }

    const router = express.Router();

    // ----------------------------------------------------
    // EDITORES DE CONTEÚDO (APOSTILAS E AVALIAÇÕES)
    // ----------------------------------------------------

    // Salvar conteúdo da apostila (.md)
    router.put('/api/admin/material/:key', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const requestedKey = req.params.key;
            const { markdownText } = req.body;
            const courseId = String(req.body.courseId || '').trim();
            const studentClass = String(req.body.studentClass || '').trim();
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            if ((courseId && !adminCanAccessCourse(matchedAdmin, courseId)) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) || !adminCanAccessItem(matchedAdmin, requestedKey)) return res.status(403).json({ error: 'Contexto ou recurso não autorizado.' });
            if (markdownText === undefined) {
                return res.status(400).json({ error: 'Conteúdo vazio.' });
            }

            let key = requestedKey;
            let affectedClasses = [];
            try {
                if (scope === 'class') {
                    if (!courseId || !studentClass) return res.status(400).json({ error: 'Curso e turma são obrigatórios para uma edição específica.' });
                    key = forkMaterial({ courseId, className: studentClass, key: requestedKey }).key;
                    affectedClasses = [studentClass];
                } else if (courseId) {
                    key = resolveBaseKey(courseId, studentClass, 'materials', requestedKey);
                    affectedClasses = contentCourseClasses(courseId).map(cls => cls.name);
                    resetOverridesForCourseItem(courseId, 'materials', key);
                }
            } catch (error) {
                return sendRouteError(error, req, res, 'Falha ao gravar arquivo no disco.');
            }

            // Valida se o nome do arquivo é seguro
            if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
                return res.status(400).json({ error: 'Chave de material inválida.' });
            }

            const filePath = path.join(runtimePaths.CONTENT_DIR, `${key}.md`);

            try {
                // Backup antes de salvar
                if (fs.existsSync(filePath)) {
                    const oldContent = fs.readFileSync(filePath, 'utf8');
                    makeBackup(key, oldContent, false);
                }

                // A sessão do instrutor nunca fica gravada nos links de imagem (UXA-X2).
                fs.writeFileSync(filePath, stripFileAccessTokens(markdownText, { ownHosts: [req.get('host')] }), 'utf8');
                recordAcademicAudit(req, matchedAdmin, 'content_material_updated', { courseId, className: studentClass, key, scope }, null, { affectedClasses });
                db.save();
                const resolved = courseId ? effectiveStructure(courseId, studentClass) : null;
                res.json({ success: true, key, scope, affectedClasses, structure: resolved?.structure });
            } catch (e) {
                // Disco cheio, arquivo preso por outro programa ou pasta no lugar do .md: o
                // professor recebe o código do erro e o stack fica no crash.log (ENG-04).
                return sendInternalError(e, req, res, 'Falha ao gravar arquivo no disco.');
            }
        });
    });

    // Criar nova apostila e unidade
    router.post('/api/admin/material/create', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { courseId, moduleId, unitName } = req.body;
            const studentClass = String(req.body.studentClass || '').trim();
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            if (!courseId || !moduleId || !unitName) {
                return res.status(400).json({ error: 'Dados incompletos.' });
            }

            const courses = db.memory.courses || [];
            const course = courses.find(c => c.id === courseId);
            if (!course) {
                return res.status(404).json({ error: 'Curso não encontrado.' });
            }

            const resolved = effectiveStructure(courseId, scope === 'class' ? studentClass : '');
            if (scope === 'class' && !resolved?.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            const structure = resolved?.structure || course.structure || [];
            const targetModule = structure.find((m, index) => String(m.id || m.key || m.name || index) === String(moduleId));
            if (!targetModule) {
                return res.status(404).json({ error: 'Módulo não encontrado.' });
            }

            // Calcula o próximo index da unidade
            const nextId = ((targetModule.units || targetModule.items || []).length + 1).toString();
            const cleanModuleId = moduleId.replace(/[^a-zA-Z0-9]/g, '');
            const keyBase = `${cleanModuleId}_${nextId}`;
            const apostilaKey = scope === 'class' ? uniqueVariantKey(`Apostila_${keyBase}`, courseId, studentClass) : `Apostila_${keyBase}`;
            const avaliacaoKey = scope === 'class' ? uniqueVariantKey(`Avaliacao_${keyBase}`, courseId, studentClass) : `Avaliacao_${keyBase}`;

            // Cria arquivos em disco e no BD
            const mdPath = path.join(runtimePaths.CONTENT_DIR, `${apostilaKey}.md`);
            const defaultMd = `# 📘 ${unitName}\n\nEscreva o conteúdo da sua nova unidade aqui...\n`;

            try {
                fs.writeFileSync(mdPath, defaultMd, 'utf8');

                // Cria avaliação em branco na memória
                db.memory.evaluations[avaliacaoKey] = {
                    key: avaliacaoKey,
                    title: `Avaliação: ${unitName}`,
                    theme: unitName,
                    rubric: "## Parte 2: Boss Fight\n\nDescreva critérios de avaliação aqui...\n",
                    questions: []
                };

                const unit = {
                    id: nextId,
                    name: unitName,
                    apostilaKey,
                    avaliacaoKey,
                    files: []
                };

                if (scope === 'class') {
                    addExtraUnit({ courseId, className: studentClass, moduleId, unit });
                } else {
                    const baseModule = (course.structure || []).find((m, index) => String(m.id || m.key || m.name || index) === String(moduleId));
                    if (!Array.isArray(baseModule.units)) baseModule.units = Array.isArray(baseModule.items) ? baseModule.items : [];
                    baseModule.units.push(unit);
                }

                db.memory.courses = courses;
                const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
                recordAcademicAudit(req, matchedAdmin, 'content_unit_created', { courseId, className: studentClass, moduleId, scope }, null, { unit, affectedClasses });
                db.save();
                res.json({ success: true, apostilaKey, avaliacaoKey, scope, affectedClasses, structure: effectiveStructure(courseId, studentClass)?.structure || structure });
            } catch(e) {
                return sendInternalError(e, req, res, 'Falha ao criar arquivos no servidor.');
            }
        });
    });

    router.post('/api/admin/evaluation', ADMIN_SCHEMAS.evaluation, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = String(req.body.courseId || '').trim();
            const moduleId = String(req.body.moduleId || '').trim();
            const studentClass = String(req.body.studentClass || '').trim();
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            const course = (db.memory.courses || []).find(item => item.id === courseId);
            if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
            const resolved = effectiveStructure(courseId, scope === 'class' ? studentClass : '');
            if (scope === 'class' && !resolved?.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            const module = (resolved?.structure || course.structure || []).find((item, index) => String(item.id || item.key || item.name || index) === moduleId);
            if (!module) return res.status(404).json({ error: 'Módulo não encontrado.' });
            let normalized;
            try { normalized = normalizeEvaluationPayload(req.body); }
            catch (error) { return sendRouteError(error, req, res); }
            const slug = normalized.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 48) || 'Nova';
            let key = `Avaliacao_${slug}_${Date.now().toString(36)}`;
            while (db.memory.evaluations[key]) key += '_2';
            const now = new Date().toISOString();
            const evaluation = { key, ...normalized, revision: 1, createdAt: now, updatedAt: now };
            db.memory.evaluations[key] = evaluation;
            const units = Array.isArray(module.units) ? module.units : (Array.isArray(module.items) ? module.items : []);
            const nextId = String(Math.max(0, ...units.map(item => Number(item.id) || 0)) + 1);
            const unit = { id: nextId, name: normalized.title, avaliacaoKey: key, files: [] };
            if (scope === 'class') {
                addExtraUnit({ courseId, className: studentClass, moduleId, unit });
            } else {
                const baseModule = (course.structure || []).find((item, index) => String(item.id || item.key || item.name || index) === moduleId);
                if (!baseModule) return res.status(404).json({ error: 'Módulo não encontrado no modelo do curso.' });
                if (!Array.isArray(baseModule.units)) baseModule.units = Array.isArray(baseModule.items) ? baseModule.items : [];
                baseModule.units.push(unit);
            }
            const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_evaluation_created', { courseId, className: studentClass, moduleId, key, scope }, null, { affectedClasses });
            db.save();
            res.status(201).json({ success: true, key, evaluation, scope, affectedClasses, structure: effectiveStructure(courseId, studentClass)?.structure || course.structure });
        });
    });

    router.get('/api/admin/evaluation/:key', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { key } = req.params;
            if (!adminCanAccessItem(matchedAdmin, key)) return res.status(403).json({ error: 'Recurso não autorizado.' });
            let evaluation = db.memory.evaluations[key];
            // Avisos da leitura do .md (alternativa, gabarito ou questão fora de a-e): voltam a
            // cada abertura enquanto a prova é a que saiu do arquivo, inclusive quando outra
            // tela (lançamento de nota, prova do aluno) ou o boot a gravou primeiro. Ao salvar
            // no editor (revision), o professor já revisou e o aviso some. Não ficam gravados.
            // importWarningsFor só usa os avisos do arquivo quando a avaliação gravada é a
            // que o arquivo dá hoje; senão o aviso sai da própria avaliação gravada (e) colada
            // na d) por uma versão anterior), nunca de um .md que não é o dela.
            let avisos = [];
            const mdPath = path.join(runtimePaths.CONTENT_DIR, `${key}.md`);
            const fromMarkdownFile = /^[A-Za-z0-9_-]+$/.test(key) && fs.existsSync(mdPath);

            if (!evaluation && fromMarkdownFile) {
                // Tenta carregar e migrar se houver arquivo .md legando em disco
                try {
                    const mdContent = fs.readFileSync(mdPath, 'utf8');
                    const parsed = parseEvaluationMarkdownWithWarnings(mdContent, key);
                    evaluation = parsed.evaluation;
                    avisos = parsed.avisos;
                    if (evaluation) {
                        db.memory.evaluations[key] = evaluation;
                        db.save({ only: ['evaluations'] });
                    }
                } catch(e) {}
            } else if (evaluation && !evaluation.revision && !evaluation.updatedAt) {
                let mdContent = '';
                if (fromMarkdownFile) {
                    try { mdContent = fs.readFileSync(mdPath, 'utf8'); } catch (e) {}
                }
                avisos = importWarningsFor(evaluation, mdContent, key);
            }

            if (!evaluation) {
                return res.status(404).json({ error: 'Avaliação não encontrada.' });
            }
            res.json(avisos.length ? { ...evaluation, avisosImportacao: avisos } : evaluation);
        });
    });

    // Salvar avaliação estruturada
    router.put('/api/admin/evaluation/:key', ADMIN_SCHEMAS.evaluation, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const requestedKey = req.params.key;
            const evaluationData = req.body;
            const courseId = String(evaluationData.courseId || '').trim();
            const studentClass = String(evaluationData.studentClass || '').trim();
            const scope = evaluationData.scope === 'class' ? 'class' : 'course';
            if ((courseId && !adminCanAccessCourse(matchedAdmin, courseId)) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) || !adminCanAccessItem(matchedAdmin, requestedKey)) return res.status(403).json({ error: 'Contexto ou recurso não autorizado.' });
            let key = requestedKey;
            let baseKey = requestedKey;
            let affectedClasses = [];
            if (courseId) {
                if (scope === 'class') {
                    try {
                        const forked = forkEvaluation({ courseId, className: studentClass, key: requestedKey });
                        key = forked.key;
                        baseKey = forked.baseKey || requestedKey;
                        affectedClasses = [studentClass];
                        ensureOverrides(findContentClass(courseId, studentClass)).unitNames[baseKey] = String(evaluationData.title || '').trim();
                    } catch (error) {
                        return sendRouteError(error, req, res);
                    }
                } else {
                    baseKey = resolveBaseKey(courseId, studentClass, 'evaluations', requestedKey);
                    key = baseKey;
                    affectedClasses = contentCourseClasses(courseId).map(cls => cls.name);
                    resetOverridesForCourseItem(courseId, 'evaluations', baseKey);
                }
            }
            let normalized;
            try { normalized = normalizeEvaluationPayload(evaluationData); }
            catch (error) { return sendRouteError(error, req, res); }

            // Backup
            if (db.memory.evaluations[key]) {
                makeBackup(key, JSON.stringify(db.memory.evaluations[key], null, 2), true);
            }

            const previous = db.memory.evaluations[key] || {};
            const now = new Date().toISOString();
            db.memory.evaluations[key] = {
                ...previous,
                key,
                ...normalized,
                revision: Number(previous.revision || 0) + 1,
                createdAt: previous.createdAt || now,
                updatedAt: now,
                revisionHistory: [...(previous.revisionHistory || []).slice(-19), {
                    revision: Number(previous.revision || 0) || 1,
                    savedAt: previous.updatedAt || previous.createdAt || now,
                    title: previous.title || normalized.title,
                    questionCount: Array.isArray(previous.questions) ? previous.questions.length : 0,
                }],
            };
            (db.memory.courses || []).forEach(course => {
                if (courseId && String(course.id) !== courseId) return;
                (course.structure || []).forEach(module => {
                    const units = Array.isArray(module.units) ? module.units : (Array.isArray(module.items) ? module.items : []);
                    units.forEach(unit => {
                        if (unit.avaliacaoKey === key || (scope === 'course' && unit.avaliacaoKey === baseKey)) unit.name = normalized.title;
                    });
                });
            });
            if (courseId && scope === 'class') {
                const overrides = ensureOverrides(findContentClass(courseId, studentClass));
                overrides.extraUnits.forEach(extra => {
                    if (extra.unit?.avaliacaoKey === key || extra.unit?.avaliacaoKey === requestedKey) extra.unit.name = normalized.title;
                });
            }
            recordAcademicAudit(req, matchedAdmin, 'content_evaluation_updated', { courseId, className: studentClass, key, sourceKey: requestedKey, scope }, null, { affectedClasses });
            db.save();
            res.json({ success: true, key, scope, affectedClasses, evaluation: db.memory.evaluations[key], structure: courseId ? effectiveStructure(courseId, studentClass)?.structure : undefined });
        });
    });

    // Duplicar avaliação (Prova 2 a partir da Prova 1)
    router.post('/api/admin/evaluation/duplicate', (req, res) => {
        validateAdmin(req, res, () => {
            const { sourceKey, targetKey, targetTitle } = req.body;
            if (!sourceKey || !targetKey || !targetTitle) {
                return res.status(400).json({ error: 'Dados incompletos para duplicação.' });
            }

            const sourceEval = db.memory.evaluations[sourceKey];
            if (!sourceEval) {
                return res.status(404).json({ error: 'Avaliação de origem não encontrada.' });
            }

            // Deep copy questions
            const clonedQuestions = JSON.parse(JSON.stringify(sourceEval.questions));

            db.memory.evaluations[targetKey] = {
                key: targetKey,
                title: targetTitle,
                theme: sourceEval.theme,
                rubric: sourceEval.rubric,
                questions: clonedQuestions
            };

            db.save();
            res.json({ success: true, targetKey });
        });
    });

    router.post('/api/admin/upload', (req, res) => {
        validateAdmin(req, res, () => {
            uploadForRequest().single('file')(req, res, guarded(req, res, (err) => {
                if (err) return sendUploadError(err, req, res);
                if (!req.file) {
                    return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
                }
                if (rejectInvalidUpload(req, res)) return;

                const { apostilaKey } = req.body;
                const originalname = req.file.originalname;
                const filename = req.file.filename;
                const relativePath = '/uploads/' + filename;
                const ext = path.extname(originalname).toLowerCase();
                let fileType = 'other';
                if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'].includes(ext)) {
                    fileType = 'image';
                } else if (ext === '.pdf') {
                    fileType = 'pdf';
                }

                let linked = false;
                forEachCourseUnit(u => {
                    if (u.apostilaKey === apostilaKey) {
                        if (!u.files) u.files = [];
                        u.files.push({
                            id: 'f_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                            name: originalname,
                            path: relativePath,
                            type: fileType,
                            timestamp: new Date().toISOString()
                        });
                        linked = true;
                    }
                });

                if (linked) {
                    db.save();
                    res.json({ success: true, files: getFilesForApostila(apostilaKey) });
                } else {
                    res.status(404).json({ error: 'Apostila não encontrada.' });
                }
            }));
        });
    });

    router.post('/api/admin/upload-image', (req, res) => {
        validateAdmin(req, res, () => {
            uploadForRequest().single('image')(req, res, guarded(req, res, (err) => {
                if (err) return sendUploadError(err, req, res);
                if (!req.file) {
                    return res.status(400).json({ error: 'Nenhuma imagem enviada.' });
                }
                if (rejectInvalidUpload(req, res)) return;
                if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(path.extname(req.file.originalname).toLowerCase())) {
                    fileStore.moveToTrash(req.file.path);
                    return res.status(400).json({ error: 'Envie uma imagem raster segura (JPG, PNG, GIF ou WebP).' });
                }
                const filename = req.file.filename;
                const relativePath = '/uploads/' + filename;

                res.json({ success: true, url: relativePath });
            }));
        });
    });

    router.post('/api/admin/material/link', (req, res) => {
        validateAdmin(req, res, () => {
            const { apostilaKey, name, url } = req.body;
            if (!apostilaKey || !name || !url) {
                return res.status(400).json({ error: 'Dados incompletos.' });
            }

            let linked = false;
            forEachCourseUnit(u => {
                if (u.apostilaKey === apostilaKey) {
                    if (!u.files) u.files = [];
                    u.files.push({
                        id: 'l_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
                        name,
                        path: url,
                        type: 'link',
                        timestamp: new Date().toISOString()
                    });
                    linked = true;
                }
            });

            if (linked) {
                db.save();
                res.json({ success: true, files: getFilesForApostila(apostilaKey) });
            } else {
                res.status(404).json({ error: 'Apostila não encontrada.' });
            }
        });
    });

    router.post('/api/admin/material/delete-file', (req, res) => {
        validateAdmin(req, res, () => {
            const { apostilaKey, fileId } = req.body;
            if (!apostilaKey || !fileId) {
                return res.status(400).json({ error: 'Dados incompletos.' });
            }

            let removed = false;
            forEachCourseUnit(u => {
                if (u.apostilaKey === apostilaKey && u.files) {
                    const beforeLength = u.files.length;
                    u.files = u.files.filter(f => f.id !== fileId);
                    if (u.files.length < beforeLength) {
                        removed = true;
                    }
                }
            });

            if (removed) {
                db.save();
                res.json({ success: true, files: getFilesForApostila(apostilaKey) });
            } else {
                res.status(404).json({ error: 'Recurso não encontrado.' });
            }
        });
    });

    return router;
}

module.exports = { createAdminContentRouter };
