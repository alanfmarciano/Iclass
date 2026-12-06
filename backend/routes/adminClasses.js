// ---------------------------------------------------------------------------
// Turmas e estrutura do curso no painel: lista, resumo dos cursos, criar, alterar,
// disciplinas, modelos de aula, inscrições, excluir, estrutura e duplicar curso. Saiu do
// admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) sem mudar
// comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os middlewares e
// as respostas são os de antes (test/backend/rotas-ordem.test.js confere a pilha).
// Montado em admin.js por createAdminClassesRouter().
//
// GET    /api/admin/classes
// GET    /api/admin/course-summaries
// POST   /api/admin/class/create
// POST   /api/admin/class/update
// POST   /api/admin/course/disciplinas
// POST   /api/admin/course/grade-templates
// POST   /api/admin/class/toggle-registration
// POST   /api/admin/class/delete
// GET    /api/admin/courses/:id/structure
// POST   /api/admin/courses/:id/structure
// POST   /api/admin/courses/:id/clone
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const {
    validateAdmin,
    isProfessorAccount,
    adminAllowedCourseIds,
    adminAssignedSchoolIds,
    adminCanAccessCourse,
    adminCanAccessClass,
    filterClassesForAdmin,
    filterStudentsForAdmin,
} = require('../middlewares.js');
const { canAccessAdminPermission } = require('../utils/adminPermissions.js');
const { canReadExamVersions, classWithoutAnswerKeys } = require('../utils/examAnswerKeyView.js');
const { accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { recordAudit } = require('../utils/audit.js');
const { newManualItemId, structureModuleIds } = require('../utils/gradebook.js');
const { assertClassOpen, termForClass, termSummary, normalizeTerm, isClassClosed, classClosureView } = require('../utils/academicCalendar.js');
const attendanceUtil = require('../utils/attendance.js');
const runtimePaths = require('../runtimePaths.js');
const { courseIdError, parseCourseName, schoolExists } = require('./adminCourses.js');
const { resolveClassTermInput, CLASS_TERM_SCHEMA } = require('./adminAcademic.js');
const { remapCourseKeys } = require('../utils/coursePackage.js');
const { markReleaseBaseline } = require('../utils/releaseBaseline.js');
const { body, int, list, shape, str } = require('../utils/inputSchema.js');
const {
    courseClasses: contentCourseClasses,
    effectiveStructure,
    ensureOverrides,
    findClass: findContentClass,
} = require('../utils/classContent.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');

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

const CLOSED_CLASS_SETTINGS_REFUSAL = 'Esta turma foi encerrada: a grade da semana, a tolerância, o limiar de risco e o período letivo ficam como estavam. Para mudar, reabra a turma em Turmas.';

const CLOSED_CLASS_DELETE_REFUSAL = 'Esta turma foi encerrada e não pode ser excluída. Para excluir, reabra a turma em Turmas (com o motivo).';

const CLASS_PERIODS = ['Manhã', 'Tarde', 'Noite'];

function normalizeClassPeriod(value) {
    const normalized = String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return CLASS_PERIODS.find(period => period.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === normalized) || null;
}

function isDeletedCourse(course) {
    return course && (course.deleted === true || course.status === 'deleted' || course.status === 'inactive' || !!course.deletedAt);
}

function courseUnitKeys(course) {
    return (course.structure || []).flatMap(mod => (mod.units || mod.items || []).map(unit => unit.apostilaKey || unit.key).filter(Boolean));
}

function moduleHours(mod) {
    const field = Number(mod.hours != null ? mod.hours : mod.carga);
    if (Number.isFinite(field) && field > 0) return field;
    const m = String(mod.name || mod.title || '').match(/(\d+)\s*h/i);
    return m ? Number(m[1]) : 0;
}

function estimateCourseHours(course) {
    return (course.structure || []).reduce((sum, mod) => sum + moduleHours(mod), 0);
}

// Disciplina (fase 3, B5 / P2-S7): os campos novos são opcionais; id, nome e cor seguem
// a normalização de sempre (sanitizeDisciplinas).
const DISCIPLINAS_SCHEMA = body({
    disciplinas: list(shape({
        cargaHoraria: int({ min: 0, max: attendanceUtil.DISCIPLINA_CARGA_MAX, coerce: true, nullable: true, emptyAsNull: true, label: 'carga horária' }),
        professor: str({ max: 80, nullable: true, label: 'professor responsável' }),
        modulos: list(str({ max: 200, label: 'módulo' }), { max: 60, nullable: true, label: 'módulos da disciplina' }),
    }, { nullable: true, label: 'disciplina' }), { max: 100, label: 'disciplinas' }),
});

function createAdminClassesRouter() {
    const router = express.Router();

    // Versões da prova (versionSnapshots, com o gabarito) só para quem prepara prova
    // (page.exams): classWithoutAnswerKeys em utils/examAnswerKeyView.js (B1, papel "sem
    // notas"). Também o histórico de montagens e as avaliações personalizadas da turma.

    // Obter lista completa de turmas cadastradas (administrador)
    router.get('/api/admin/classes', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const classes = db.memory.classes;
            const withAnswerKeys = canReadExamVersions(matchedAdmin);
            // Contagem dos professores da turma: papel professor mesmo (isProfessorAccount).
            const professors = (db.memory.admins || []).filter(account => isProfessorAccount(account));
            const students = db.memory.students || [];
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            res.json(filterClassesForAdmin(classes, matchedAdmin)
              .filter(cls => (!courseId || String(cls.courseId) === courseId) && (!studentClass || cls.name === studentClass))
              .map(cls => ({
                ...(withAnswerKeys ? cls : classWithoutAnswerKeys(cls)),
                // Encerramento (B10): a tela recebe a situação, sem a cópia dos critérios.
                encerramento: classClosureView(cls),
                encerrada: isClassClosed(cls),
                attendanceConfig: attendanceUtil.effectiveAttendanceConfig(cls),
                studentCount: students.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)).length,
                professorCount: professors.filter(account => adminCanAccessClass(account, cls.name, cls.courseId)).length,
              })));
        });
    });

    router.get('/api/admin/course-summaries', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const includeDeleted = req.query.includeDeleted === '1' || req.query.includeDeleted === 'true';
            const allowedCourseIds = adminAllowedCourseIds(matchedAdmin);
            const courses = (db.memory.courses || []).filter(course =>
                (includeDeleted || !isDeletedCourse(course)) &&
                (accountScopeKind(matchedAdmin) === 'tudo' || allowedCourseIds.has(course.id))
            );
            const classes = filterClassesForAdmin(db.memory.classes, matchedAdmin)
                .filter(cls => cls.status !== 'inactive' && cls.status !== 'deleted' && cls.active !== false && !cls.deletedAt);
            const students = filterStudentsForAdmin(db.memory.students || [], matchedAdmin);

            const summaries = courses.map(course => {
                const courseClasses = classes.filter(cls => cls.courseId === course.id);
                const studentCount = students.filter(student => courseClasses.some(cls =>
                    studentBelongsToClass(student, cls.name, cls.courseId)
                )).length;
                const periods = [...new Set(courseClasses.map(cls => cls.period).filter(Boolean))];
                const unitCount = courseUnitKeys(course).length;
                return {
                    ...course,
                    classes: courseClasses.map(cls => ({
                        name: cls.name,
                        period: cls.period || '',
                        registrationEnabled: cls.registrationEnabled !== false,
                        attendanceConfig: attendanceUtil.effectiveAttendanceConfig(cls),
                        // Período letivo da turma (B5 / P2-S7): o id gravado e o resumo do
                        // período (null quando não tem, ou quando o período não vale mais).
                        periodoLetivoId: cls.periodoLetivoId || null,
                        periodoLetivo: termSummary(termForClass(db.memory, cls)),
                        studentCount: students.filter(student => studentBelongsToClass(student, cls.name, cls.courseId)).length,
                        professorCount: (db.memory.admins || []).filter(account => isProfessorAccount(account) && adminCanAccessClass(account, cls.name, cls.courseId)).length,
                    })),
                    stats: {
                        periods,
                        periodLabel: periods.length ? periods.join(', ') : 'Sem turmas',
                        classCount: courseClasses.length,
                        studentCount,
                        unitCount,
                        estimatedHours: estimateCourseHours(course)
                    }
                };
            });

            res.json(summaries);
        });
    });

    // Cadastrar nova turma (administrador)
    router.post('/api/admin/class/create', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!CLASS_TERM_SCHEMA.check(req, res)) return;
            const { name, period, courseId } = req.body;
            const normalizedPeriod = normalizeClassPeriod(period);
            if (!name || !normalizedPeriod || name.trim() === '' || !courseId) {
                return res.status(400).json({ error: 'Nome, curso ou período inválido. Selecione Manhã, Tarde ou Noite.' });
            }
            const className = name.trim().toUpperCase();
            const classes = db.memory.classes;
            const exists = classes.find(c => c.name === className && c.courseId === courseId);
            if (exists) {
                return res.status(400).json({ error: 'Esta turma já está cadastrada neste curso.' });
            }

            const courses = db.memory.courses || [];
            const course = courses.find(c => c.id === courseId);
            if (!course) {
                return res.status(400).json({ error: 'Curso não encontrado.' });
            }

            const defaultReleasedItems = {};
            if (course.structure) {
                course.structure.forEach(m => {
                    (m.units || m.items || []).forEach(unit => {
                        if (unit.apostilaKey) defaultReleasedItems[unit.apostilaKey] = true;
                        if (unit.avaliacaoKey) {
                            defaultReleasedItems[unit.avaliacaoKey] = false;
                            defaultReleasedItems[`Gabarito_${unit.avaliacaoKey}`] = false;
                        }
                    });
                });
            }

            const disciplinaIds = new Set(((course && course.disciplinas) || []).map(d => d.id));
            const attendanceConfig = attendanceUtil.sanitizeAttendanceConfig(req.body.attendanceConfig, disciplinaIds)
                || attendanceUtil.configDefault();
            // Período letivo da turma (fase 3, B5 / P2-S7): opcional; sem ele a turma funciona
            // como sempre (todo dia de grade é letivo).
            const term = resolveClassTermInput(db.memory, matchedAdmin, course, req.body.periodoLetivoId);
            if (!term.ok) return res.status(term.status).json({ success: false, error: term.error, field: term.field, ...(term.code ? { code: term.code } : {}) });

            // Autocadastro: aberto como sempre; o assistente de primeiro uso (A21) cria a turma
            // já fechada (registrationEnabled false), sem a janela em que ela ficaria aberta.
            if (req.body.registrationEnabled !== undefined && typeof req.body.registrationEnabled !== 'boolean') {
                return res.status(400).json({ success: false, error: 'O campo "autocadastro" está em formato inválido.', field: 'registrationEnabled' });
            }
            const newClass = {
                name: className,
                period: normalizedPeriod,
                courseId: courseId,
                registrationEnabled: req.body.registrationEnabled !== false,
                examConfigs: {},
                releasedItems: defaultReleasedItems,
                attendanceConfig,
                contentOverrides: { materials: {}, evaluations: {}, unitNames: {}, extraUnits: [], structure: null }
            };
            // As apostilas liberadas aqui não passam pelo interruptor: a marca diz ao relatório
            // de liberações que vieram da criação da turma (utils/releaseBaseline.js).
            markReleaseBaseline(newClass, 'turma_nova');
            if (term.change && term.value) newClass.periodoLetivoId = term.value;
            classes.push(newClass);

            recordAcademicAudit(req, matchedAdmin, 'class_created', { courseId, className }, null, newClass);
            db.save({ only: ['classes', 'auditLogs'] });
            res.json({ success: true });
        });
    });

    router.post('/api/admin/class/update', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!CLASS_TERM_SCHEMA.check(req, res)) return;
            const name = String(req.body.name || '').trim().toUpperCase();
            const courseId = String(req.body.courseId || '').trim();
            if (!name || !courseId) return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
            const classes = db.memory.classes;
            const cls = classes.find(item => item.name === name && String(item.courseId) === courseId);
            if (!cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            const before = { ...cls };
            const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
            // Período letivo (fase 3, B5 / P2-S7), conferido antes de mudar qualquer coisa: sem
            // o campo, fica como está; null ou vazio tira a turma do período; o id liga (a um
            // período encerrado, só se já era o dela).
            const term = resolveClassTermInput(db.memory, matchedAdmin, course, req.body.periodoLetivoId, cls.periodoLetivoId);
            if (!term.ok) return res.status(term.status).json({ success: false, error: term.error, field: term.field, ...(term.code ? { code: term.code } : {}) });
            let nextAttendanceConfig = null;
            if (req.body.attendanceConfig !== undefined) {
                const disciplinaIds = new Set(((course && course.disciplinas) || []).map(d => d.id));
                nextAttendanceConfig = attendanceUtil.sanitizeAttendanceConfig(req.body.attendanceConfig, disciplinaIds);
                if (!nextAttendanceConfig) return res.status(400).json({ error: 'Configuração de presença inválida.' });
            }
            // Turma encerrada (B10): a grade da semana, a tolerância, o limiar de risco e o
            // período letivo mudam as aulas previstas, as faltas permitidas e a situação; ficam
            // como estavam até reabrir. Turno e cadastro aberto não mexem em nota nem presença.
            const changesAttendance = nextAttendanceConfig
                && JSON.stringify(nextAttendanceConfig) !== JSON.stringify(attendanceUtil.sanitizeAttendanceConfig(attendanceUtil.effectiveAttendanceConfig(cls), new Set(((course && course.disciplinas) || []).map(d => d.id))));
            const changesTerm = term.change && (term.value || null) !== (cls.periodoLetivoId || null);
            if ((changesAttendance || changesTerm) && !assertClassOpen(cls, { res, message: CLOSED_CLASS_SETTINGS_REFUSAL })) return;
            if (req.body.period !== undefined) {
                const period = normalizeClassPeriod(req.body.period);
                if (!period) return res.status(400).json({ error: 'Período inválido. Selecione Manhã, Tarde ou Noite.' });
                cls.period = period;
            }
            if (req.body.registrationEnabled !== undefined) cls.registrationEnabled = !!req.body.registrationEnabled;
            if (nextAttendanceConfig) cls.attendanceConfig = nextAttendanceConfig;
            if (term.change) {
                if (term.value) cls.periodoLetivoId = term.value;
                else delete cls.periodoLetivoId;
            }
            recordAcademicAudit(req, matchedAdmin, 'class_updated', { courseId, className: name }, before, { ...cls });
            db.save({ only: ['classes', 'auditLogs'] });
            res.json({ success: true, class: cls });
        });
    });

    // Define a lista de disciplinas de um curso (usada na grade de presença das turmas) e,
    // desde a fase 3 (B5 / P2-S7, FUN-05), a carga horária, o professor responsável e os
    // módulos de cada uma. Item sem um campo novo mantém o que estava gravado na disciplina
    // de mesmo id (a tela de antes manda só id, nome e cor); null ou vazio apaga. Módulo novo
    // na disciplina que não existe no curso, ou módulo em duas disciplinas, é recusado (400
    // com field); o que a disciplina já tinha e saiu da estrutura fica como estava.
    router.post('/api/admin/course/disciplinas', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = String(req.body.courseId || '').trim();
            if (!courseId) return res.status(400).json({ error: 'Curso não informado.' });
            const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
            if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
            if (!Array.isArray(req.body.disciplinas)) return res.status(400).json({ error: 'Lista de disciplinas inválida.' });
            if (!DISCIPLINAS_SCHEMA.check(req, res)) return;
            const disciplinas = attendanceUtil.sanitizeDisciplinas(req.body.disciplinas, course.disciplinas);
            if (!disciplinas) return res.status(400).json({ error: 'Lista de disciplinas inválida.' });
            const moduleIds = structureModuleIds(course.structure, ...(db.memory.classes || [])
                .filter(cls => cls && String(cls.courseId) === courseId)
                .map(cls => effectiveStructure(courseId, cls.name)?.structure));
            const problem = attendanceUtil.disciplinasModuleProblem(req.body.disciplinas, disciplinas, moduleIds, course.disciplinas);
            if (problem) return res.status(400).json({ success: false, error: problem.error, field: problem.field });
            const before = { disciplinas: course.disciplinas || [] };
            course.disciplinas = disciplinas;
            recordAcademicAudit(req, matchedAdmin, 'course_disciplinas_updated', { courseId }, before, { disciplinas });
            db.save({ only: ['courses', 'auditLogs'] });
            res.json({ success: true, disciplinas });
        });
    });

    // Define os modelos de grade reutilizáveis de um curso (usados pelo assistente de horários).
    router.post('/api/admin/course/grade-templates', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = String(req.body.courseId || '').trim();
            if (!courseId) return res.status(400).json({ error: 'Curso não informado.' });
            const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
            if (!course) return res.status(404).json({ error: 'Curso não encontrado.' });
            const templates = attendanceUtil.sanitizeGradeTemplates(req.body.templates);
            if (!templates) return res.status(400).json({ error: 'Lista de modelos inválida.' });
            const before = { gradeTemplates: course.gradeTemplates || [] };
            course.gradeTemplates = templates;
            recordAcademicAudit(req, matchedAdmin, 'course_grade_templates_updated', { courseId }, before, { gradeTemplates: templates });
            db.save();
            res.json({ success: true, gradeTemplates: templates });
        });
    });

    // Ativar/Desativar liberação de cadastro para turma (administrador)
    router.post('/api/admin/class/toggle-registration', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { name, courseId, registrationEnabled } = req.body;
            if (!name || !courseId) {
                return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
            }
            const classes = db.memory.classes;
            const cls = classes.find(c => c.name === name && c.courseId === courseId);
            if (!cls) {
                return res.status(404).json({ error: 'Turma não encontrada.' });
            }
            const before = { ...cls };
            cls.registrationEnabled = !!registrationEnabled;
            recordAcademicAudit(req, matchedAdmin, 'class_updated', { courseId, className: name }, before, { ...cls });
            db.save({ only: ['classes', 'auditLogs'] });
            res.json({ success: true, classes });
        });
    });

    // Excluir turma (administrador)
    router.post('/api/admin/class/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { name, courseId } = req.body;
            if (!name || !courseId) {
                return res.status(400).json({ error: 'Nome da turma ou curso não informado.' });
            }
            const classes = db.memory.classes;
            const removed = classes.find(c => c.name === name && c.courseId === courseId);
            if (!removed) return res.status(404).json({ error: 'Turma não encontrada.' });
            // Turma encerrada (B10) não é excluída: excluir e criar de novo com o mesmo nome
            // soltaria as notas dela do portão e perderia a cópia dos critérios sem o motivo
            // que a reabertura pede. Para excluir, reabra (com o motivo) antes.
            if (!assertClassOpen(removed, { res, message: CLOSED_CLASS_DELETE_REFUSAL })) return;
            const filtered = classes.filter(c => !(c.name === name && c.courseId === courseId));
            recordAcademicAudit(req, matchedAdmin, 'class_deleted', { courseId, className: name }, removed, null);
            db.memory.classes = filtered;
            db.save();
            res.json({ success: true });
        });
    });

    // ----------------------------------------------------
    // DYNAMIC COURSE STRUCTURE AND FILES
    // ----------------------------------------------------

    // Obter a estrutura dinâmica do curso (módulos e unidades)
    router.get('/api/admin/courses/:id/structure', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id } = req.params;
            const studentClass = String(req.query.studentClass || '').trim();
            if (!adminCanAccessCourse(matchedAdmin, id) || (studentClass && !adminCanAccessClass(matchedAdmin, studentClass, id))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            const resolved = effectiveStructure(id, studentClass);

            if (!resolved) {
                return res.status(404).json({ error: 'Curso não encontrado.' });
            }
            if (studentClass && !resolved.cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            res.json({ success: true, structure: resolved.structure, source: resolved.source, variants: resolved.variants });
        });
    });

    // Salvar a estrutura do curso (usado para CRUD e drag-and-drop de reordenamento)
    router.post('/api/admin/courses/:id/structure', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id } = req.params;
            const { structure } = req.body;
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            const studentClass = String(req.body.studentClass || '').trim();
            if (!adminCanAccessCourse(matchedAdmin, id) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, id))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });

            if (!Array.isArray(structure)) {
                return res.status(400).json({ error: 'Formato inválido. Esperado array de módulos.' });
            }

            const courses = db.memory.courses || [];
            const courseIndex = courses.findIndex(c => c.id === id);

            if (courseIndex === -1) {
                return res.status(404).json({ error: 'Curso não encontrado.' });
            }

            let affectedClasses = [];
            if (scope === 'class') {
                const cls = findContentClass(id, studentClass);
                if (!cls) return res.status(404).json({ error: 'Turma não encontrada.' });
                ensureOverrides(cls).structure = JSON.parse(JSON.stringify(structure));
                affectedClasses = [studentClass];
            } else {
                courses[courseIndex].structure = structure;
                affectedClasses = contentCourseClasses(id).map(cls => {
                    ensureOverrides(cls).structure = null;
                    return cls.name;
                });
            }
            db.memory.courses = courses;
            db.save();

            const resolved = effectiveStructure(id, studentClass);
            res.json({ success: true, structure: resolved?.structure || structure, scope, affectedClasses });
        });
    });

    // Duplicar (clonar) curso para outra escola: copia independente de estrutura e conteudo.
    // Professor (SEG-12): a origem precisa estar no escopo dele (o caminho também é conferido
    // em validateProfessorRequestScope) e a escola de destino precisa estar atribuída a ele,
    // como ao criar curso: a cópia (com as turmas copiadas) nasce fora do escopo de quem só
    // tem turma ou curso atribuído, e ele não veria nem cuidaria do que acabou de criar.
    router.post('/api/admin/courses/:id/clone', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!canAccessAdminPermission(matchedAdmin, 'course.manage')) {
                return res.status(403).json({ error: 'Sua conta não possui permissão para esta operação.' });
            }
            const src = (db.memory.courses || []).find(c => c && c.id === req.params.id);
            if (!src) return res.status(404).json({ error: 'Curso de origem não encontrado.' });
            if (!adminCanAccessCourse(matchedAdmin, src.id)) {
                return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O curso solicitado') });
            }
            const body = req.body || {};
            if (typeof body.newId !== 'string' || !body.newId.trim()) {
                return res.status(400).json({ success: false, error: 'Informe o código e o nome do novo curso.', field: 'newId' });
            }
            if (typeof body.newName !== 'string' || !body.newName.trim()) {
                return res.status(400).json({ success: false, error: 'Informe o código e o nome do novo curso.', field: 'newName' });
            }
            const newId = body.newId.trim().toUpperCase();
            // O código entra no nome dos arquivos copiados (<chave>_<código>.md): só letras,
            // números, '-' e '_' (antes, '../' no código gravava fora da pasta de conteúdo).
            const idError = courseIdError(newId);
            if (idError) return res.status(400).json({ success: false, error: idError, field: 'newId' });
            const parsedName = parseCourseName(body.newName);
            if (parsedName.error) return res.status(400).json({ success: false, error: parsedName.error, field: 'newName' });
            const newName = parsedName.value;
            if (body.schoolId !== undefined && body.schoolId !== null && typeof body.schoolId !== 'string') {
                return res.status(400).json({ success: false, error: 'Escola inválida.', field: 'schoolId' });
            }
            const requestedSchoolId = typeof body.schoolId === 'string' ? body.schoolId.trim() : '';
            const schoolId = requestedSchoolId || src.schoolId || 'escola_default';
            if (accountScopeKind(matchedAdmin) !== 'tudo' && !adminAssignedSchoolIds(matchedAdmin).includes(String(schoolId))) {
                return res.status(403).json({ success: false, error: 'Você só pode duplicar curso para uma escola atribuída à sua conta.', field: 'schoolId' });
            }
            if (requestedSchoolId && requestedSchoolId !== String(src.schoolId || '') && !schoolExists(requestedSchoolId)) {
                return res.status(400).json({ success: false, error: 'Escola não encontrada.', field: 'schoolId' });
            }
            if ((db.memory.courses || []).some(c => c && c.id === newId)) {
                return res.status(400).json({ success: false, error: 'Já existe um curso com esse código.', field: 'newId' });
            }

            function copyContentFile(oldKey, newKey) {
                const oldP = path.join(runtimePaths.CONTENT_DIR, `${oldKey}.md`);
                const newP = path.join(runtimePaths.CONTENT_DIR, `${newKey}.md`);
                if (fs.existsSync(oldP)) { try { fs.copyFileSync(oldP, newP); } catch (e) {} }
            }
            if (!db.memory.evaluations) db.memory.evaluations = {};

            // Chaves novas '<chave>_<código>' pelo mesmo remapeamento do pacote de curso
            // (remapCourseKeys, utils/coursePackage.js, P4-S14); aqui se copiam os arquivos e
            // as avaliações de cada chave remapeada.
            const remapped = remapCourseKeys({
                course: src,
                classes: (db.memory.classes || []).filter(cls => String(cls.courseId) === String(src.id)),
                newCourseId: newId,
                mapKey: oldKey => `${oldKey}_${newId}`,
                mapManualId: () => newManualItemId(),
            });
            remapped.materialKeys.forEach((newKey, oldKey) => copyContentFile(oldKey, newKey));
            remapped.evaluationKeys.forEach((newKey, oldKey) => {
                copyContentFile(oldKey, newKey);
                if (db.memory.evaluations[oldKey]) {
                    const evaluation = JSON.parse(JSON.stringify(db.memory.evaluations[oldKey]));
                    evaluation.key = newKey;
                    evaluation.sourceEvaluationKey = evaluation.sourceEvaluationKey ? `${evaluation.sourceEvaluationKey}_${newId}` : undefined;
                    db.memory.evaluations[newKey] = evaluation;
                }
            });

            const newCourse = {
                ...remapped.course,
                id: newId,
                name: newName,
                schoolId,
                status: 'active',
                deleted: false,
                deletedAt: null,
                clonedFrom: src.id,
            };
            db.memory.courses.push(newCourse);
            const clonedClasses = remapped.classes.map(cloned => {
                cloned.onlineExamConfigs = {};
                cloned.activeExamKey = null;
                cloned.activeApplicationId = null;
                // Período letivo (B5 / P2-S7): a cópia fica no mesmo período enquanto ele está
                // aberto e vale para a escola do curso novo; com o período encerrado, de outra
                // escola ou que não existe mais, a cópia nasce sem período (funciona como
                // sempre, e a tela Turmas mostra "Sem período letivo").
                if (cloned.periodoLetivoId) {
                    const term = normalizeTerm((db.memory.academicTerms || []).find(item => item && String(item.id) === String(cloned.periodoLetivoId)));
                    if (!term || term.situacao === 'encerrado' || (term.schoolId && term.schoolId !== String(schoolId))) delete cloned.periodoLetivoId;
                }
                // Encerramento da turma (B10) não passa para a cópia: ela nasce aberta.
                delete cloned.encerramento;
                // As liberações vêm da turma de origem, sem histórico aqui: a marca diz ao
                // relatório de liberações que a turma nasceu como cópia (utils/releaseBaseline.js).
                markReleaseBaseline(cloned, 'copia');
                // Plano de avaliação da turma (contrato C6 do P2): as chaves dos itens e o id
                // novo das avaliações manuais (man_*) vêm de remapCourseKeys (mapManualId); as
                // notas não vêm para a cópia. Tarefa (asg_*) fica com o mesmo id.
                return cloned;
            });
            db.memory.classes.push(...clonedClasses);
            recordAcademicAudit(req, matchedAdmin, 'course_cloned', { courseId: src.id }, null, { newCourseId: newId, schoolId, clonedClasses: clonedClasses.map(cls => cls.name) });
            db.save();
            res.json({ success: true, course: newCourse, classes: clonedClasses });
        });
    });

    return router;
}

module.exports = { createAdminClassesRouter, recordAcademicAudit, isDeletedCourse };
