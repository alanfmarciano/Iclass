// ---------------------------------------------------------------------------
// Avisos e calendário do painel. Saiu do admin.js na divisão por domínio (fase 4, F1b;
// ENG-11, decisão D10 do G5) sem mudar comportamento: as rotas, a ordem entre as que
// atendem o mesmo pedido, os middlewares e as respostas são os de antes
// (test/backend/rotas-ordem.test.js confere a pilha). Montado em admin.js por
// createAdminAnnouncementsRouter().
//
// GET    /api/admin/announcements
// POST   /api/admin/announcements
// POST   /api/admin/announcements/update
// POST   /api/admin/announcements/delete
// GET    /api/admin/announcements/calendar
// POST   /api/admin/announcements/calendar
// POST   /api/admin/announcements/calendar/update
// POST   /api/admin/announcements/calendar/delete
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    validateAdmin,
    adminAllowedCourseIds,
    adminCanAccessClass,
    adminCanAccessStudent,
} = require('../middlewares.js');
const { isFullAdmin, accountScopeKind } = require('../utils/adminRoles.js');
const { recordAudit } = require('../utils/audit.js');
// Grupos da turma (P5-S5): aviso e evento com destino 'grupo' e a chamada por grupo
// (contrato "classGroups": grupos só por utils/classGroups.js).
const groupRules = require('../utils/classGroups.js');
const { nonSchoolDayCalendarItems } = require('../utils/calendarFeed.js');
const { body, str } = require('../utils/inputSchema.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes.
const adminIdField = (label) => str({ max: 100, nullable: true, label });
const adminTextField = (max, label) => str({ max, nullable: true, label });

// ===================== AVISOS / COMUNICADOS =====================
// 'grupo' (P5-S5, D18): targetValue é o id de um grupo ativo da turma (courseId e
// studentClass obrigatórios); o aviso chega só aos membros atuais do grupo e deixa de
// valer quando ele é arquivado.
const ANN_TARGETS = ['todos', 'curso', 'turma', 'aluno', 'grupo'];

// Destino de aviso e de evento do calendário (inputSchema): texto, com o tamanho do maior
// valor que cabe (e-mail do aluno, 254; id do grupo, nome da turma). Antes o destino ia
// por String(): um objeto virava '[object Object]' e uma lista de um item passava como o id.
const announcementTargetFields = () => ({
    target: adminTextField(20, 'destino'),
    targetValue: adminTextField(254, 'destino'),
    courseId: adminIdField('curso'),
    studentClass: adminTextField(200, 'turma'),
});

const ANNOUNCEMENT_TARGET_SCHEMA = body(announcementTargetFields());

// Confere o destino 'grupo' de um aviso ou evento: o grupo precisa ser da turma
// informada e estar ativo; na edição, o mesmo grupo de antes passa mesmo arquivado (o
// professor corrige o texto de um aviso antigo). Devolve { groupId } ou { error }.
function _groupTarget(matchedAdmin, { groupId, courseId, studentClass, keepGroupId = null }) {
    const id = String(groupId || '').trim();
    const course = String(courseId || '').trim();
    const className = String(studentClass || '').trim();
    if (!id) return { status: 400, error: 'Escolha o grupo.' };
    if (!course || !className) return { status: 400, error: 'Escolha a turma do grupo.' };
    if (!adminCanAccessClass(matchedAdmin, className, course)) return { status: 403, error: 'Turma fora do seu escopo.' };
    const cls = { courseId: course, studentClass: className };
    const group = groupRules.activeGroupInClass(db.memory, cls, id);
    if (group) return { groupId: String(group.id) };
    const kept = keepGroupId && id === String(keepGroupId) ? groupRules.findGroup(db.memory, id) : null;
    if (kept && String(kept.courseId || '') === course && String(kept.studentClass || '') === className) return { groupId: id };
    return { status: 400, error: 'Grupo não encontrado nesta turma (ele pode ter sido arquivado).' };
}

// Aviso ou evento como o painel lê: com o grupo do destino (nome, conjunto, arquivado).
function _withGroupLabel(item) {
    if (!item || item.target !== 'grupo') return item;
    return { ...item, grupo: groupRules.groupLabel(db.memory, item.targetValue) };
}

function _annInScope(a, matchedAdmin) {
    if (accountScopeKind(matchedAdmin) === 'tudo') return true;
    if (a.target === 'todos') return true;
    if (a.target === 'turma') return adminCanAccessClass(matchedAdmin, a.targetValue, a.courseId);
    if (a.target === 'curso') return adminAllowedCourseIds(matchedAdmin).has(String(a.courseId || a.targetValue));
    if (a.target === 'aluno') {
        const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(a.targetValue || '').toLowerCase());
        return !!student && adminCanAccessStudent(matchedAdmin, student);
    }
    if (a.target === 'grupo') return !!a.studentClass && adminCanAccessClass(matchedAdmin, a.studentClass, a.courseId);
    return false;
}

// Editar ou excluir: o aviso para toda a instituição ('todos') é do administrador. O
// professor vê esse aviso, mas só muda ou apaga avisos de turma, curso ou aluno dentro
// do escopo dele (antes o 'todos' contava como escopo de todo mundo e o professor
// apagava ou redirecionava o aviso da direção).
function _annCanChange(a, matchedAdmin) {
    if (isFullAdmin(matchedAdmin)) return true;
    if (!a || a.target === 'todos' || !ANN_TARGETS.includes(a.target)) return false;
    return _annInScope(a, matchedAdmin);
}

// Cópia do item excluído para a auditoria (details.deleted, SEG-07): com ela dá para
// refazer à mão um aviso, um evento do calendário ou uma questão excluídos (FUN-03),
// sem uma lixeira para cada tipo. A lista de quem leu o aviso vira só a contagem.
function deletedItemCopy(item) {
    const { readBy, ...rest } = item || {};
    return Array.isArray(readBy) ? { ...rest, readCount: readBy.length } : rest;
}

// ===================== CALENDARIO DO CURSO =====================
const CALENDAR_TYPES = ['aula', 'prova', 'entrega', 'aviso', 'reuniao', 'outro'];

function _calendarTargetAllowed(matchedAdmin, target, targetValue, courseId) {
    if (accountScopeKind(matchedAdmin) === 'tudo') return true;
    if (target === 'curso') return adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue));
    return adminCanAccessClass(matchedAdmin, targetValue, courseId);
}

// Destino do evento do calendário: 'curso', 'turma' ou 'grupo' (P5-S5; targetValue = id
// do grupo e studentClass a turma dele). Devolve { target, targetValue, studentClass } ou
// { status, error }. item: o evento que está sendo editado (o grupo dele passa mesmo
// arquivado).
function _calendarTarget(matchedAdmin, body, courseId, item = null) {
    const target = body.target === 'turma' ? 'turma' : body.target === 'grupo' ? 'grupo' : 'curso';
    if (target === 'grupo') {
        const studentClass = String(body.studentClass || (item && item.studentClass) || '').trim();
        const checked = _groupTarget(matchedAdmin, {
            groupId: body.targetValue,
            courseId,
            studentClass,
            keepGroupId: item && item.target === 'grupo' ? item.targetValue : null,
        });
        if (checked.error) return checked;
        return { target, targetValue: checked.groupId, studentClass };
    }
    const targetValue = target === 'curso' ? courseId : String(body.targetValue || '').trim();
    if (targetValue && !_calendarTargetAllowed(matchedAdmin, target, targetValue, courseId)) return { status: 403, error: 'Destino fora do seu escopo.' };
    return { target, targetValue, studentClass: target === 'turma' ? targetValue : '' };
}

function createAdminAnnouncementsRouter() {
    const router = express.Router();

    router.get('/api/admin/announcements', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            let list = (db.memory.announcements || []).filter(a => a.kind !== 'calendar' && _annInScope(a, matchedAdmin));
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            if (courseId || studentClass) {
                list = list.filter(a => {
                    if (a.target === 'todos') return true;
                    if (a.target === 'curso') return String(a.courseId || a.targetValue) === courseId;
                    if (a.target === 'turma') return String(a.courseId || '') === courseId && String(a.targetValue || '') === studentClass;
                    if (a.target === 'grupo') return String(a.courseId || '') === courseId && String(a.studentClass || '') === studentClass;
                    if (a.target === 'aluno') {
                        if (a.courseId || a.studentClass) return String(a.courseId || '') === courseId && String(a.studentClass || '') === studentClass;
                        const student = (db.memory.students || []).find(item => String(item.email || '').toLowerCase() === String(a.targetValue || '').toLowerCase());
                        return !!student && studentBelongsToClass(student, studentClass, courseId);
                    }
                    return false;
                });
            }
            list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
            res.json(list.map(a => ({ ..._withGroupLabel(a), readCount: (a.readBy || []).length, canEdit: _annCanChange(a, matchedAdmin) })));
        });
    });

    router.post('/api/admin/announcements', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
            const { title, message, target, targetValue, courseId, studentClass, priority, pinned, expiresAt } = req.body || {};
            if (!title || !message) return res.status(400).json({ error: 'Título e mensagem são obrigatórios.' });
            const tgt = ANN_TARGETS.includes(target) ? target : 'turma';
            if (!isFullAdmin(matchedAdmin)) {
                if (tgt === 'todos') return res.status(403).json({ error: 'Só o administrador envia aviso para toda a instituição.' });
                if (tgt === 'turma' && !adminCanAccessClass(matchedAdmin, targetValue, courseId)) return res.status(403).json({ error: 'Turma fora do seu escopo.' });
                if (tgt === 'curso' && !adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue))) return res.status(403).json({ error: 'Curso fora do seu escopo.' });
            }
            if ((tgt === 'turma' || tgt === 'curso' || tgt === 'aluno') && !String(targetValue || '').trim()) {
                return res.status(400).json({ error: 'Selecione o destino do aviso.' });
            }
            if (tgt === 'aluno') {
                const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === String(targetValue || '').trim().toLowerCase());
                if (!student) return res.status(400).json({ error: 'Nenhum aluno cadastrado com esse e-mail.' });
                if (!studentClass || !studentBelongsToClass(student, studentClass, courseId)) return res.status(403).json({ error: 'O aluno não pertence à turma ativa.' });
            }
            if (tgt === 'grupo') {
                const checked = _groupTarget(matchedAdmin, { groupId: targetValue, courseId, studentClass });
                if (checked.error) return res.status(checked.status).json({ error: checked.error, field: 'targetValue' });
            }
            if (!Array.isArray(db.memory.announcements)) db.memory.announcements = [];
            const ann = {
                id: 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                title: String(title).slice(0, 200),
                message: String(message).slice(0, 5000),
                target: tgt,
                targetValue: tgt === 'todos' ? '' : String(targetValue || '').trim(),
                courseId: tgt === 'todos' ? null : String(courseId || (tgt === 'curso' ? targetValue : '')).trim(),
                studentClass: tgt === 'turma' ? String(targetValue || '').trim() : (tgt === 'aluno' || tgt === 'grupo') ? String(studentClass || '').trim() : '',
                priority: priority === 'alta' ? 'alta' : 'normal',
                pinned: !!pinned,
                expiresAt: (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) ? expiresAt : null,
                author: (matchedAdmin && matchedAdmin.email) || 'admin',
                authorName: (matchedAdmin && matchedAdmin.name) || '',
                createdAt: Date.now(),
                readBy: [],
            };
            db.memory.announcements.push(ann);
            db.save();
            res.json({ success: true, announcement: _withGroupLabel(ann) });
        });
    });

    router.post('/api/admin/announcements/update', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
            const { id, title, message, target, targetValue, courseId, studentClass, priority, pinned, expiresAt } = req.body || {};
            const ann = (db.memory.announcements || []).find(a => a.id === id);
            if (!ann) return res.status(404).json({ error: 'Aviso não encontrado.' });
            if (!_annCanChange(ann, matchedAdmin)) {
                return res.status(403).json({ error: ann.target === 'todos' ? 'Só o administrador edita aviso para toda a instituição.' : 'Aviso fora do seu escopo.' });
            }
            const tgt = ANN_TARGETS.includes(target) ? target : ann.target;
            if (!isFullAdmin(matchedAdmin)) {
                if (tgt === 'todos') return res.status(403).json({ error: 'Só o administrador envia aviso para toda a instituição.' });
                if (tgt === 'turma' && !adminCanAccessClass(matchedAdmin, targetValue, courseId || ann.courseId)) return res.status(403).json({ error: 'Turma fora do seu escopo.' });
                if (tgt === 'curso' && !adminAllowedCourseIds(matchedAdmin).has(String(courseId || targetValue))) return res.status(403).json({ error: 'Curso fora do seu escopo.' });
            }
            if (tgt === 'aluno') {
                const email = String(targetValue !== undefined ? targetValue : ann.targetValue || '').trim().toLowerCase();
                const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
                if (!student) return res.status(400).json({ error: 'Nenhum aluno cadastrado com esse e-mail.' });
                if (!studentClass || !studentBelongsToClass(student, studentClass, courseId || ann.courseId)) return res.status(403).json({ error: 'O aluno não pertence à turma ativa.' });
            }
            if (tgt === 'grupo') {
                const checked = _groupTarget(matchedAdmin, {
                    groupId: targetValue !== undefined ? targetValue : ann.targetValue,
                    courseId: courseId || ann.courseId,
                    studentClass: studentClass || ann.studentClass,
                    keepGroupId: ann.target === 'grupo' ? ann.targetValue : null,
                });
                if (checked.error) return res.status(checked.status).json({ error: checked.error, field: 'targetValue' });
            }
            if (title !== undefined) ann.title = String(title).slice(0, 200);
            if (message !== undefined) ann.message = String(message).slice(0, 5000);
            ann.target = tgt;
            ann.targetValue = tgt === 'todos' ? '' : String(targetValue !== undefined ? targetValue : ann.targetValue || '').trim();
            ann.courseId = tgt === 'todos' ? null : String(courseId || ann.courseId || (tgt === 'curso' ? ann.targetValue : '')).trim();
            ann.studentClass = tgt === 'turma' ? ann.targetValue : (tgt === 'aluno' || tgt === 'grupo') ? String(studentClass || ann.studentClass || '').trim() : '';
            if (priority !== undefined) ann.priority = priority === 'alta' ? 'alta' : 'normal';
            if (pinned !== undefined) ann.pinned = !!pinned;
            if (expiresAt !== undefined) ann.expiresAt = (expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) ? expiresAt : null;
            ann.updatedAt = Date.now();
            db.save();
            res.json({ success: true, announcement: _withGroupLabel(ann) });
        });
    });

    router.post('/api/admin/announcements/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const id = String((req.body && req.body.id) || '');
            if (!id) return res.status(400).json({ error: 'ID do aviso é obrigatório.' });
            const ann = (db.memory.announcements || []).find(a => a.id === id);
            if (!ann) return res.status(404).json({ error: 'Aviso não encontrado.' });
            if (!_annCanChange(ann, matchedAdmin)) {
                return res.status(403).json({ error: ann.target === 'todos' ? 'Só o administrador exclui aviso para toda a instituição.' : 'Aviso fora do seu escopo.' });
            }
            const before = db.memory.announcements.length;
            db.memory.announcements = db.memory.announcements.filter(a => a.id !== id);
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'announcement_deleted',
                category: 'academic',
                courseId: ann.courseId || undefined,
                studentClass: ann.studentClass || undefined,
                studentEmail: ann.target === 'aluno' && ann.targetValue ? ann.targetValue : undefined,
                details: { deleted: deletedItemCopy(ann) },
            });
            db.save();
            res.json({ success: true, removed: before - db.memory.announcements.length });
        });
    });

    router.get('/api/admin/announcements/calendar', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            const list = (db.memory.announcements || [])
                .filter(item => item.kind === 'calendar'
                    && _annInScope(item, matchedAdmin)
                    && (!courseId || item.courseId === courseId)
                    && (!studentClass || item.target === 'curso'
                        || (item.target === 'grupo' ? item.studentClass === studentClass : item.targetValue === studentClass)))
                .map(_withGroupLabel)
                // Dias não letivos que valem para o curso e a turma (FUN-15), como itens só de
                // leitura (kind 'nonSchoolDay', readOnly): mudam pela rota deles, não por aqui.
                .concat(courseId ? nonSchoolDayCalendarItems(db.memory, { courseId, studentClass }) : [])
                .sort((a, b) => String(a.eventDate).localeCompare(String(b.eventDate)) || String(a.startTime || '').localeCompare(String(b.startTime || '')));
            res.json(list);
        });
    });

    router.post('/api/admin/announcements/calendar', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
            const body = req.body || {};
            const title = String(body.title || '').trim();
            const eventDate = String(body.eventDate || '');
            const courseId = String(body.courseId || '').trim();
            const isGroup = body.target === 'grupo';
            const plainTarget = body.target === 'turma' ? 'turma' : 'curso';
            const plainValue = plainTarget === 'curso' ? courseId : String(body.targetValue || '').trim();
            if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || !courseId || (!isGroup && !plainValue)) {
                return res.status(400).json({ error: 'Título, data, curso e destino são obrigatórios.' });
            }
            const destination = _calendarTarget(matchedAdmin, body, courseId);
            if (destination.error) return res.status(destination.status).json({ error: destination.error, field: 'targetValue' });
            const { target, targetValue } = destination;
            if (!Array.isArray(db.memory.announcements)) db.memory.announcements = [];
            const item = {
                id: 'cal_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
                kind: 'calendar',
                title: title.slice(0, 200),
                message: String(body.description || '').slice(0, 5000),
                eventDate,
                startTime: /^\d{2}:\d{2}$/.test(body.startTime || '') ? body.startTime : '',
                endTime: /^\d{2}:\d{2}$/.test(body.endTime || '') ? body.endTime : '',
                eventType: CALENDAR_TYPES.includes(body.eventType) ? body.eventType : 'outro',
                target,
                targetValue,
                courseId,
                ...(target === 'grupo' ? { studentClass: destination.studentClass } : {}),
                author: matchedAdmin?.email || 'admin',
                authorName: matchedAdmin?.name || '',
                createdAt: Date.now(),
                readBy: [],
            };
            db.memory.announcements.push(item);
            db.save();
            res.json({ success: true, event: _withGroupLabel(item) });
        });
    });

    router.post('/api/admin/announcements/calendar/update', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!ANNOUNCEMENT_TARGET_SCHEMA.check(req, res)) return;
            const body = req.body || {};
            const item = (db.memory.announcements || []).find(entry => entry.id === body.id && entry.kind === 'calendar');
            if (!item) return res.status(404).json({ error: 'Evento não encontrado.' });
            if (!_annInScope(item, matchedAdmin)) return res.status(403).json({ error: 'Evento fora do seu escopo.' });
            const courseId = String(body.courseId || item.courseId || '').trim();
            const isGroup = body.target === 'grupo';
            const plainValue = body.target === 'turma' ? String(body.targetValue || '').trim() : courseId;
            if (!String(body.title || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(body.eventDate || '') || !courseId || (!isGroup && !plainValue)) {
                return res.status(400).json({ error: 'Título, data, curso e destino são obrigatórios.' });
            }
            const destination = _calendarTarget(matchedAdmin, body, courseId, item);
            if (destination.error) return res.status(destination.status).json({ error: destination.error, field: 'targetValue' });
            const { target, targetValue } = destination;
            item.title = String(body.title).trim().slice(0, 200);
            item.message = String(body.description || '').slice(0, 5000);
            item.eventDate = body.eventDate;
            item.startTime = /^\d{2}:\d{2}$/.test(body.startTime || '') ? body.startTime : '';
            item.endTime = /^\d{2}:\d{2}$/.test(body.endTime || '') ? body.endTime : '';
            item.eventType = CALENDAR_TYPES.includes(body.eventType) ? body.eventType : 'outro';
            item.target = target;
            item.targetValue = targetValue;
            item.courseId = courseId;
            if (target === 'grupo') item.studentClass = destination.studentClass;
            else delete item.studentClass;
            item.updatedAt = Date.now();
            db.save();
            res.json({ success: true, event: _withGroupLabel(item) });
        });
    });

    router.post('/api/admin/announcements/calendar/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const id = String(req.body?.id || '');
            const item = (db.memory.announcements || []).find(entry => entry.id === id && entry.kind === 'calendar');
            if (!item) return res.status(404).json({ error: 'Evento não encontrado.' });
            if (!_annInScope(item, matchedAdmin)) return res.status(403).json({ error: 'Evento fora do seu escopo.' });
            db.memory.announcements = db.memory.announcements.filter(entry => entry.id !== id);
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'calendar_event_deleted',
                category: 'academic',
                courseId: item.courseId || undefined,
                studentClass: item.target === 'turma' && item.targetValue ? item.targetValue : (item.target === 'grupo' && item.studentClass ? item.studentClass : undefined),
                details: { deleted: deletedItemCopy(item) },
            });
            db.save();
            res.json({ success: true });
        });
    });

    return router;
}

module.exports = { createAdminAnnouncementsRouter };
