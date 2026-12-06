// ---------------------------------------------------------------------------
// Fórum de dúvidas: as rotas do aluno e do professor (/api/forum*, com a sessão de cada
// um conferida antes, no router.use), as dúvidas do aluno (/api/student/my-forum) e a
// moderação do painel (/api/admin/forum/*, que passam antes pelo adminRbacGuard do
// server.js). Saiu do student.js na divisão por domínio (fase 4, F1c; ENG-11, decisão D10
// do G5) sem mudar comportamento: as rotas, a ordem entre as que atendem o mesmo pedido,
// os middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js confere
// a pilha). Montado em student.js por createForumRouter().
//
// USE    /api/forum (sessão do aluno, ou do painel com page.forum e o escopo do tópico)
// GET    /api/forum
// GET    /api/student/my-forum
// POST   /api/forum/comment, /api/forum/reply
// POST   /api/forum/comment/edit, /api/forum/comment/delete
// POST   /api/forum/reply/edit, /api/forum/reply/delete
// POST   /api/admin/forum/all, resolve, faq, restore, purge
//
// A turma de uma dúvida antiga, sem turma gravada, vem de inferLegacyForumContext
// (utils/forumContext.js), que o sino do aluno (studentContent.js) também usa.
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const {
    validateStudentSession,
    findClassByNameAndCourse,
    getCourseItemKeys,
    validateAdmin,
    validateAdminPermission,
    adminCanAccessClass,
    adminCanAccessItem,
} = require('../middlewares.js');
const { isFullAdmin, accountScopeKind, outOfScopeMessage } = require('../utils/adminRoles.js');
const { effectiveStructure } = require('../utils/classContent.js');
const { recordAudit } = require('../utils/audit.js');
const { previewToken } = require('../utils/previewAccess.js');
const { studentBelongsToClass } = require('../utils/classMembership.js');
const { inferLegacyForumContext } = require('../utils/forumContext.js');
const { emailField, courseField, classField, idField, unitKeyField } = require('../utils/studentFields.js');
const { body, str } = require('../utils/inputSchema.js');

// Fórum: o aluno e o instrutor (painel) usam as mesmas rotas; a sessão de cada um é
// conferida antes (router.use('/api/forum')). Texto da dúvida e da resposta: de 1 a 5.000
// caracteres depois de aparar (defaults_without_alan, pergunta 1 do H9). Vazio continua
// com a mensagem da rota.
const FORUM_TEXT_MAX = 5000;
const forumContext = () => ({ courseId: courseField(), studentClass: classField(), email: emailField() });
const forumTextField = () => str({ max: FORUM_TEXT_MAX, nullable: true, label: 'texto' });
const FORUM_SCHEMAS = {
    comment: body({ ...forumContext(), key: unitKeyField('tópico'), text: forumTextField() }),
    reply: body({ ...forumContext(), commentId: idField('dúvida'), text: forumTextField() }),
    commentEdit: body({ ...forumContext(), commentId: idField('dúvida'), text: forumTextField() }),
    commentDelete: body({ ...forumContext(), commentId: idField('dúvida') }),
    replyEdit: body({ ...forumContext(), commentId: idField('dúvida'), replyId: idField('resposta'), text: forumTextField() }),
    replyDelete: body({ ...forumContext(), commentId: idField('dúvida'), replyId: idField('resposta') }),
};

function forumContextAllowed(req, comment) {
    const context = inferLegacyForumContext(comment);
    if (!context) return false;
    const requestedCourseId = String(req.body?.courseId || req.query?.courseId || '').trim();
    const requestedClass = String(req.body?.studentClass || req.query?.studentClass || '').trim();
    if (requestedCourseId && requestedCourseId !== context.courseId) return false;
    if (requestedClass && requestedClass !== context.studentClass) return false;
    if (req.auth.role === 'admin') return adminCanAccessClass(req.auth.admin, context.studentClass, context.courseId);
    const cls = findClassByNameAndCourse(db.memory.classes || [], context.studentClass, context.courseId);
    return !!cls && studentBelongsToClass(req.studentAccount, cls);
}

function adminForumContextAllowed(req, matchedAdmin, comment) {
    const context = inferLegacyForumContext(comment);
    if (!context) return false;
    const requestedCourseId = String(req.body?.courseId || '').trim();
    const requestedClass = String(req.body?.studentClass || '').trim();
    if (requestedCourseId && requestedCourseId !== context.courseId) return false;
    if (requestedClass && requestedClass !== context.studentClass) return false;
    return adminCanAccessClass(matchedAdmin, context.studentClass, context.courseId);
}

// Dúvida que o professor pode ver no painel (SEG-11): a turma da dúvida (gravada, ou
// inferida pelo aluno nas antigas) precisa estar no escopo dele. Dúvida antiga sem
// turma que se possa inferir fica escondida do professor; o administrador vê todas.
// Devolve também se a inferência gravou a turma numa dúvida antiga (quem chama grava).
function forumCommentVisibleToAdmin(account, comment) {
    if (accountScopeKind(account) === 'tudo') return { visible: true, migrated: false };
    const wasLegacy = !!comment && !comment.courseId && !comment.studentClass;
    const context = comment ? inferLegacyForumContext(comment) : null;
    return {
        visible: !!context && adminCanAccessClass(account, context.studentClass, context.courseId),
        migrated: wasLegacy && !!context,
    };
}

function adminActor(a) { return { name: (a && (a.name || a.email)) || 'Instrutor', email: (a && a.email) || db.defaultAdminEmail(), role: 'Instrutor' }; }
function logForumEvent(comment, type, actor, detail) {
    if (!Array.isArray(comment.events)) comment.events = [];
    comment.events.push({
        type,
        by: (actor && actor.email) || 'sistema',
        byName: (actor && actor.name) || (actor && actor.email) || 'Sistema',
        role: (actor && actor.role) || null,
        at: new Date().toISOString(),
        detail: detail || null,
    });
    if (comment.events.length > 100) comment.events = comment.events.slice(-100);
}

function createForumRouter() {
    const router = express.Router();

    // Quando a chamada vem do painel administrativo (x-admin-session), aplica também o RBAC
    // e o escopo de conteúdo da conta. Chamadas do portal do aluno mantêm o fluxo atual. O
    // 'Authorization: email:senha' não identifica instrutor (SEG-03).
    router.use('/api/forum', (req, res, next) => {
        const hasAdminCredentials = !!req.headers['x-admin-session'];
        // Pré-visualização: o cabeçalho da prévia vale mais que a sessão do painel.
        if (!hasAdminCredentials || previewToken(req)) return validateStudentSession(req, res, next);
        return validateAdminPermission(req, res, 'page.forum', (config, matchedAdmin) => {
            let key = (req.body && req.body.key) || (req.query && req.query.key);
            if (!key && req.body && req.body.commentId) {
                const comment = (db.memory.forum || []).find(item => item.id === req.body.commentId);
                key = comment && comment.key;
            }
            if (key && !adminCanAccessItem(matchedAdmin, key)) {
                return res.status(403).json({ error: outOfScopeMessage(matchedAdmin, 'O tópico solicitado') });
            }
            req.auth = { role: 'admin', email: matchedAdmin.email, admin: matchedAdmin };
            next();
        });
    });

    router.get('/api/forum', (req, res) => {
        const { key } = req.query;
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        if (!key) return res.status(400).json({ error: 'Falta a chave do material' });
        // O aluno lê só as dúvidas da turma em que está (SEG-11): sem curso e turma, a lista
        // trazia nomes e dúvidas de todas as turmas, até para conta sem turma nenhuma.
        if (req.auth.role === 'student') {
            if (!courseId || !studentClass) return res.status(400).json({ success: false, error: 'Informe o curso e a turma.', field: courseId ? 'studentClass' : 'courseId' });
            const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
            if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ success: false, error: 'Contexto de turma não autorizado.' });
        }

        let migrated = false;
        const persist = req.preview !== true;
        const comments = db.memory.forum.filter(c => c.key === key && !c.deleted).filter(c => {
            if (req.auth.role === 'admin') {
                const scope = forumCommentVisibleToAdmin(req.auth.admin, c);
                if (scope.migrated) migrated = true;
                if (!scope.visible) return false;
            }
            if (!courseId && !studentClass) return true;
            const wasLegacy = !c.courseId && !c.studentClass;
            const context = inferLegacyForumContext(c, { persist });
            if (wasLegacy && context && persist) migrated = true;
            return !!context && context.courseId === courseId && context.studentClass === studentClass;
        }).map(c => {
            const own = req.auth.role === 'admin' || String(c.studentEmail || '').toLowerCase() === req.auth.email;
            return {
                ...c,
                studentEmail: own ? c.studentEmail : undefined,
                isOwner: own,
                replies: (c.replies || []).filter(r => !r.deleted).map(r => ({
                    ...r,
                    authorEmail: req.auth.role === 'admin' || String(r.authorEmail || '').toLowerCase() === req.auth.email ? r.authorEmail : undefined,
                })),
            };
        });
        if (migrated) db.save();
        res.json({ success: true, comments });
    });

    // Todas as dúvidas do aluno na turma ativa (gerais e por unidade), com o nome da
    // unidade e a lista de tópicos para abrir uma dúvida nova. A tela "Dúvidas" só
    // mostrava o tópico "geral", então as perguntas feitas dentro das apostilas sumiam.
    router.get('/api/student/my-forum', validateStudentSession, (req, res) => {
        const email = req.studentEmail;
        const courseId = String(req.query.courseId || '').trim();
        const studentClass = String(req.query.studentClass || '').trim();
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        if (!cls || !studentBelongsToClass(req.studentAccount, cls)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });

        const unitTitle = { geral: 'Dúvida geral' };
        const topics = [{ key: 'geral', title: 'Dúvida geral', module: '' }];
        (effectiveStructure(courseId, studentClass)?.structure || []).forEach(module => {
            (module.units || module.items || []).forEach(unit => {
                if (!unit.apostilaKey) return;
                unitTitle[unit.apostilaKey] = unit.name || unit.title || unit.apostilaKey;
                topics.push({ key: unit.apostilaKey, title: unitTitle[unit.apostilaKey], module: module.name || module.title || module.id || '' });
            });
        });

        const comments = (db.memory.forum || [])
            .filter(c => c && !c.deleted && String(c.studentEmail || '').toLowerCase() === email)
            .filter(c => {
                const context = inferLegacyForumContext(c);
                return !!context && context.courseId === courseId && context.studentClass === studentClass;
            })
            .map(c => ({
                id: c.id,
                key: c.key,
                unitTitle: unitTitle[c.key] || String(c.key || '').replace(/_/g, ' '),
                text: c.text,
                timestamp: c.timestamp,
                status: c.status || ((c.replies || []).some(r => !r.deleted && r.authorRole === 'Instrutor') ? 'respondida' : 'aberta'),
                isFaq: c.isFaq === true,
                replies: (c.replies || []).filter(r => !r.deleted).map(r => ({ id: r.id, authorName: r.authorName, authorRole: r.authorRole, text: r.text, timestamp: r.timestamp })),
            }))
            .sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
        res.json({ success: true, comments, topics });
    });

    router.post('/api/forum/comment', FORUM_SCHEMAS.comment, (req, res) => {
        const { key, text } = req.body;
        const courseId = String(req.body.courseId || '').trim();
        const studentClass = String(req.body.studentClass || '').trim();
        if (req.auth.role !== 'student') return res.status(403).json({ error: 'Apenas alunos podem criar dúvidas por esta rota.' });
        if (!key || !text || text.trim() === '') {
            return res.status(400).json({ error: 'Campos obrigatórios não preenchidos' });
        }
        const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId);
        const belongs = cls && studentBelongsToClass(req.studentAccount, cls);
        if (!belongs) return res.status(403).json({ error: 'A turma informada não pertence ao aluno autenticado.' });
        if (key !== 'geral' && !getCourseItemKeys(cls).has(key)) return res.status(403).json({ error: 'O tópico não pertence à turma ativa.' });
        
        const newComment = {
            id: 'comment_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            key,
            studentName: req.studentAccount.nomeSocial || req.studentAccount.name || req.studentEmail,
            studentEmail: req.studentEmail,
            courseId,
            studentClass,
            text: text.trim(),
            timestamp: new Date().toISOString(),
            replies: []
        };
        
        db.memory.forum.push(newComment);
        db.save();
        res.json({ success: true, comment: newComment });
    });

    router.post('/api/forum/reply', FORUM_SCHEMAS.reply, (req, res) => {
        const { commentId, text } = req.body;
        if (!commentId || !text || text.trim() === '') {
            return res.status(400).json({ error: 'Campos obrigatórios não preenchidos' });
        }
        
        const comment = db.memory.forum.find(c => c.id === commentId);
        if (!comment) {
            return res.status(404).json({ error: 'Comentário original não encontrado' });
        }
        if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });
        
        const isAdminActor = req.auth.role === 'admin';
        const authorRole = isAdminActor ? 'Instrutor' : 'Aluno';
        const resolvedEmail = req.auth.email;
        const authorName = isAdminActor
            ? (req.auth.admin.name || req.auth.email)
            : (req.studentAccount.nomeSocial || req.studentAccount.name || req.auth.email);
        
        const newReply = {
            id: 'reply_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            authorName,
            authorRole,
            authorEmail: resolvedEmail,
            text: text.trim(),
            timestamp: new Date().toISOString()
        };
        
        comment.replies.push(newReply);
        logForumEvent(comment, 'reply', { name: authorName, email: resolvedEmail, role: authorRole });
        if (authorRole === 'Instrutor' && comment.status !== 'resolvida') comment.status = 'respondida';
        db.save();
        res.json({ success: true, reply: newReply });
    });

    router.post('/api/forum/comment/edit', FORUM_SCHEMAS.commentEdit, (req, res) => {
        const { commentId, text } = req.body;
        if (!commentId || !text || text.trim() === '') {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }

        const isAdmin = req.auth.role === 'admin';

        const comment = db.memory.forum.find(c => c.id === commentId);
        if (!comment) {
            return res.status(404).json({ error: 'Comentário não encontrado.' });
        }
        if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

        if (!isAdmin && String(comment.studentEmail || '').toLowerCase() !== req.auth.email) {
            return res.status(403).json({ error: 'Não autorizado a editar este comentário.' });
        }

        comment.text = text.trim();
        logForumEvent(comment, 'edit_comment', isAdmin ? adminActor(req.auth.admin) : { name: comment.studentName, email: comment.studentEmail, role: 'Aluno' });
        db.save();
        res.json({ success: true, comment });
    });

    router.post('/api/forum/comment/delete', FORUM_SCHEMAS.commentDelete, (req, res) => {
        const { commentId } = req.body;
        if (!commentId) {
            return res.status(400).json({ error: 'Falta o ID do comentário.' });
        }

        const isAdmin = req.auth.role === 'admin';

        const commentIndex = db.memory.forum.findIndex(c => c.id === commentId);
        if (commentIndex === -1) {
            return res.status(404).json({ error: 'Comentário não encontrado.' });
        }

        const comment = db.memory.forum[commentIndex];
        if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

        if (!isAdmin && String(comment.studentEmail || '').toLowerCase() !== req.auth.email) {
            return res.status(403).json({ error: 'Não autorizado a excluir este comentário.' });
        }

        comment.deleted = true;
        comment.deletedAt = new Date().toISOString();
        comment.deletedBy = req.auth.email;
        logForumEvent(comment, 'delete_comment', isAdmin ? adminActor(req.auth.admin) : { name: comment.studentName, email: comment.studentEmail, role: 'Aluno' });
        db.save();
        res.json({ success: true });
    });

    router.post('/api/forum/reply/edit', FORUM_SCHEMAS.replyEdit, (req, res) => {
        const { commentId, replyId, text } = req.body;
        if (!commentId || !replyId || !text || text.trim() === '') {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }

        const isAdmin = req.auth.role === 'admin';

        const comment = db.memory.forum.find(c => c.id === commentId);
        if (!comment) {
            return res.status(404).json({ error: 'Comentário não encontrado.' });
        }
        if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

        const reply = comment.replies.find(r => r.id === replyId);
        if (!reply) {
            return res.status(404).json({ error: 'Resposta não encontrada.' });
        }

        const isCreator = reply.authorEmail && reply.authorEmail.toLowerCase() === req.auth.email;
        if (!isAdmin && !isCreator) {
            return res.status(403).json({ error: 'Não autorizado a editar esta resposta.' });
        }

        reply.text = text.trim();
        logForumEvent(comment, 'edit_reply', isAdmin ? adminActor(req.auth.admin) : { name: reply.authorName, email: reply.authorEmail, role: reply.authorRole });
        db.save();
        res.json({ success: true, reply });
    });

    router.post('/api/forum/reply/delete', FORUM_SCHEMAS.replyDelete, (req, res) => {
        const { commentId, replyId } = req.body;
        if (!commentId || !replyId) {
            return res.status(400).json({ error: 'Dados incompletos.' });
        }

        const isAdmin = req.auth.role === 'admin';

        const comment = db.memory.forum.find(c => c.id === commentId);
        if (!comment) {
            return res.status(404).json({ error: 'Comentário não encontrado.' });
        }
        if (!forumContextAllowed(req, comment)) return res.status(403).json({ error: 'A dúvida não pertence ao contexto ativo.' });

        const replyIndex = comment.replies.findIndex(r => r.id === replyId);
        if (replyIndex === -1) {
            return res.status(404).json({ error: 'Resposta não encontrada.' });
        }

        const reply = comment.replies[replyIndex];
        const isCreator = reply.authorEmail && reply.authorEmail.toLowerCase() === req.auth.email;

        if (!isAdmin && !isCreator) {
            return res.status(403).json({ error: 'Não autorizado a excluir esta resposta.' });
        }

        logForumEvent(comment, 'delete_reply', isAdmin ? adminActor(req.auth.admin) : { name: reply.authorName, email: reply.authorEmail, role: reply.authorRole }, reply.text ? reply.text.slice(0, 80) : null);
        reply.deleted = true;
        reply.deletedAt = new Date().toISOString();
        reply.deletedBy = req.auth.email;
        db.save();
        res.json({ success: true });
    });

    // ----------------------------------------------------
    // PAINEL DO INSTRUTOR — visão completa do fórum
    // (Reconstruído: endpoint perdido no truncamento do arquivo. O frontend
    //  espera { success, comments } com TODAS as dúvidas/respostas.)
    // ----------------------------------------------------
    router.post('/api/admin/forum/all', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const courseId = String(req.body?.courseId || '').trim();
            const studentClass = String(req.body?.studentClass || '').trim();
            const cls = studentClass ? findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId) : null;
            if (studentClass && !cls) return res.status(404).json({ error: 'Turma não encontrada.' });
            let migrated = false;
            // Professor: só as dúvidas das turmas dele, uma a uma (SEG-11). Antes o filtro era
            // pelo curso do tópico, e sem turma no pedido vinham as dúvidas (com e-mail) de
            // todas as turmas; o tópico 'geral' não pertence a curso nenhum e passava sempre.
            let comments = accountScopeKind(matchedAdmin) !== 'tudo'
                ? (db.memory.forum || []).filter(comment => {
                    if (!comment || !adminCanAccessItem(matchedAdmin, comment.key)) return false;
                    const scope = forumCommentVisibleToAdmin(matchedAdmin, comment);
                    if (scope.migrated) migrated = true;
                    return scope.visible;
                })
                : (db.memory.forum || []);
            if (courseId || studentClass) {
                const allowedKeys = cls ? getCourseItemKeys(cls) : new Set();
                allowedKeys.add('geral');
                comments = comments.filter(comment => {
                    const wasLegacy = !comment.courseId && !comment.studentClass;
                    const context = inferLegacyForumContext(comment);
                    if (wasLegacy && context) migrated = true;
                    return !!context && context.courseId === courseId && context.studentClass === studentClass && allowedKeys.has(comment.key);
                });
            }
            if (migrated) db.save();
            res.json({ success: true, comments });
        });
    });

    router.post('/api/admin/forum/resolve', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { commentId, resolved } = req.body;
            const comment = (db.memory.forum || []).find(c => c.id === commentId);
            if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
            if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
            if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
            if (resolved) {
                comment.status = 'resolvida';
                comment.resolvedBy = matchedAdmin.email;
                comment.resolvedAt = new Date().toISOString();
                logForumEvent(comment, 'resolved', adminActor(matchedAdmin));
            } else {
                comment.status = (comment.replies && comment.replies.some(r => r.authorRole === 'Instrutor')) ? 'respondida' : 'aberta';
                comment.resolvedBy = null;
                comment.resolvedAt = null;
                logForumEvent(comment, 'reopened', adminActor(matchedAdmin));
            }
            db.save();
            res.json({ success: true, comment });
        });
    });

    router.post('/api/admin/forum/faq', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { commentId, faq } = req.body;
            const comment = (db.memory.forum || []).find(c => c.id === commentId);
            if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
            if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
            if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
            comment.isFaq = !!faq;
            comment.faqBy = faq ? matchedAdmin.email : null;
            comment.faqAt = faq ? new Date().toISOString() : null;
            logForumEvent(comment, faq ? 'faq_added' : 'faq_removed', adminActor(matchedAdmin));
            db.save();
            res.json({ success: true, comment });
        });
    });

    router.post('/api/admin/forum/restore', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { commentId, replyId } = req.body;
            const comment = (db.memory.forum || []).find(c => c.id === commentId);
            if (!comment) return res.status(404).json({ error: 'Dúvida não encontrada.' });
            if (!adminForumContextAllowed(req, matchedAdmin, comment)) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
            if (!adminCanAccessItem(matchedAdmin, comment.key)) return res.status(403).json({ error: 'Sem acesso a esta dúvida.' });
            if (replyId) {
                const reply = (comment.replies || []).find(r => r.id === replyId);
                if (!reply) return res.status(404).json({ error: 'Resposta não encontrada.' });
                reply.deleted = false; reply.deletedAt = null; reply.deletedBy = null;
                logForumEvent(comment, 'restore_reply', adminActor(matchedAdmin));
            } else {
                comment.deleted = false; comment.deletedAt = null; comment.deletedBy = null;
                logForumEvent(comment, 'restore_comment', adminActor(matchedAdmin));
            }
            db.save();
            res.json({ success: true });
        });
    });

    router.post('/api/admin/forum/purge', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!isFullAdmin(matchedAdmin)) return res.status(403).json({ error: 'Apenas administradores podem apagar definitivamente.' });
            const { commentId, replyId } = req.body;
            const idx = (db.memory.forum || []).findIndex(c => c.id === commentId);
            if (idx === -1) return res.status(404).json({ error: 'Dúvida não encontrada.' });
            if (!adminForumContextAllowed(req, matchedAdmin, db.memory.forum[idx])) return res.status(403).json({ error: 'Dúvida fora do contexto ativo.' });
            const comment = db.memory.forum[idx];
            const context = inferLegacyForumContext(comment) || {};
            let purged = null;
            if (replyId) {
                const rIdx = (comment.replies || []).findIndex(r => r.id === replyId);
                if (rIdx !== -1) {
                    comment.replies.splice(rIdx, 1);
                    purged = { scope: 'resposta', commentId: comment.id, replyId, removedReplies: 1 };
                }
            } else {
                db.memory.forum.splice(idx, 1);
                purged = { scope: 'dúvida', commentId: comment.id, removedReplies: Array.isArray(comment.replies) ? comment.replies.length : 0 };
            }
            // Apagar de vez fica na auditoria (SEG-07): o escopo e a contagem, sem o texto.
            if (purged) {
                recordAudit(db.memory, {
                    req,
                    actor: matchedAdmin,
                    action: 'forum_purged',
                    category: 'system',
                    courseId: context.courseId || undefined,
                    studentClass: context.studentClass || undefined,
                    details: purged,
                });
            }
            db.save();
            res.json({ success: true });
        });
    });

    return router;
}

module.exports = { createForumRouter };
