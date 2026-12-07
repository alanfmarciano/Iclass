// ---------------------------------------------------------------------------
// Biblioteca de materiais do painel: lista, envio, link, edição e exclusão. Saiu do
// admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5) sem mudar
// comportamento: as rotas, a ordem entre as que atendem o mesmo pedido, os middlewares e
// as respostas são os de antes (test/backend/rotas-ordem.test.js confere a pilha).
// Montado em admin.js por createAdminLibraryRouter(deps), com os ajudantes de envio de
// arquivo de utils/adminUploads.js (uploadForRequest, sendUploadError, rejectInvalidUpload,
// uploadDir).
//
// GET    /api/admin/library
// GET    /api/admin/library/upload-rules
// POST   /api/admin/library/upload
// POST   /api/admin/library/link
// POST   /api/admin/library/update
// POST   /api/admin/library/delete
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const {
    validateAdmin,
    adminAllowedCourseIds,
    adminCanAccessCourse,
    adminCanAccessClass,
    guarded,
} = require('../middlewares.js');
const { accountScopeKind } = require('../utils/adminRoles.js');
const fileStore = require('../utils/storage.js');
const settingsUtil = require('../utils/settings.js');
const runtimePaths = require('../runtimePaths.js');
const { courseClasses: contentCourseClasses } = require('../utils/classContent.js');
const { recordAcademicAudit } = require('../utils/academicAudit.js');

// ===================== BIBLIOTECA DE MATERIAIS =====================
// Extensões de cada tipo de arquivo da Biblioteca; o que não está aqui é 'other'. São as
// mesmas de settingsUtil.extCategory, que confere o tipo no envio (o teste
// biblioteca-regras-envio.test.js reprova se as duas listas se separarem).
const LIBRARY_TYPE_EXTENSIONS = Object.freeze({
    image: Object.freeze(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg']),
    pdf: Object.freeze(['.pdf']),
    video: Object.freeze(['.mp4', '.webm', '.mov', '.avi', '.mkv']),
    zip: Object.freeze(['.zip', '.rar', '.7z']),
    doc: Object.freeze(['.doc', '.docx', '.odt']),
    sheet: Object.freeze(['.xls', '.xlsx', '.csv']),
});

function _libFileType(ext) {
    ext = String(ext || '').toLowerCase();
    return Object.keys(LIBRARY_TYPE_EXTENSIONS).find(type => LIBRARY_TYPE_EXTENSIONS[type].includes(ext)) || 'other';
}

// Regras do envio de arquivo da Biblioteca (fase 4, A10; UXI-14), para a tela mostrar o
// limite e os tipos antes de o professor escolher o arquivo e conferi-los antes de enviar:
// são os de Sistema > Configurações (settings.upload), que o professor não lê (o GET
// /api/admin/settings pede system.manage). O envio continua conferido aqui no servidor.
// accept vai para o seletor de arquivo: vazio (qualquer tipo, como o input sem accept) só
// quando 'other' está liberado; null quando nenhum tipo está, porque aí o envio recusa
// tudo e a tela não deixa escolher arquivo (A10 ajuste 2: o vazio fazia o seletor aceitar
// qualquer arquivo, que só era recusado depois de enviado inteiro).
function libraryUploadRules() {
    const upload = settingsUtil.getSettings().upload || {};
    const maxSizeMb = Number(upload.maxSizeMb) || 50;
    const known = new Set([...Object.keys(LIBRARY_TYPE_EXTENSIONS), 'other']);
    const allowedTypes = (Array.isArray(upload.allowedTypes) ? upload.allowedTypes : []).filter(type => known.has(type));
    const accept = !allowedTypes.length ? null
        : allowedTypes.includes('other') ? '' : allowedTypes.flatMap(type => LIBRARY_TYPE_EXTENSIONS[type] || []).join(',');
    return { maxSizeMb, maxBytes: maxSizeMb * 1024 * 1024, allowedTypes, accept };
}

// Rastreabilidade: onde um material esta sendo usado (varre apostilas .md por filename/url).
function _libUsage(entry) {
    const used = [];
    try {
        const contentDir = runtimePaths.CONTENT_DIR;
        const n1 = entry.filename || '';
        const n2 = entry.url || '';
        fs.readdirSync(contentDir).filter(f => f.endsWith('.md')).forEach(f => {
            try {
                const txt = fs.readFileSync(path.join(contentDir, f), 'utf8');
                if ((n1 && txt.includes(n1)) || (n2 && txt.includes(n2))) used.push(f.replace(/\.md$/, ''));
            } catch (e) {}
        });
    } catch (e) {}
    return used;
}

function effectiveLibraryEntries(courseId, studentClass) {
    const entries = (db.memory.library || []).filter(entry => String(entry.courseId || '') === String(courseId || ''));
    if (!studentClass) return entries.filter(entry => !entry.hidden);
    const classEntries = entries.filter(entry => String(entry.studentClass || '') === String(studentClass));
    const replaced = new Set(classEntries.map(entry => entry.sourceLibraryId).filter(Boolean));
    return [
        ...entries.filter(entry => !entry.studentClass && !replaced.has(entry.id) && !entry.hidden),
        ...classEntries.filter(entry => !entry.hidden),
    ];
}

function createAdminLibraryRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload, uploadDir } = {}) {
    if (typeof uploadForRequest !== 'function' || typeof sendUploadError !== 'function' || typeof rejectInvalidUpload !== 'function' || !uploadDir) {
        throw new Error('Dependências de upload inválidas para adminLibrary.');
    }

    const router = express.Router();

    router.get('/api/admin/library', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const allowedCourses = adminAllowedCourseIds(matchedAdmin);
            const courseId = String(req.query.courseId || '').trim();
            const studentClass = String(req.query.studentClass || '').trim();
            if (studentClass && !adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            const source = courseId ? effectiveLibraryEntries(courseId, studentClass) : (db.memory.library || []);
            const list = source
                .filter(entry => accountScopeKind(matchedAdmin) === 'tudo' || allowedCourses.has(entry.courseId))
                .slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            const access = encodeURIComponent(String(req.get('x-admin-session') || ''));
            res.json(list.map(e => ({ ...e, url: e.kind === 'link' ? e.url : `${e.url}${e.url.includes('?') ? '&' : '?'}access=${access}`, usedIn: _libUsage(e) })));
        });
    });

    router.get('/api/admin/library/upload-rules', (req, res) => {
        validateAdmin(req, res, () => res.json({ success: true, ...libraryUploadRules() }));
    });

    router.post('/api/admin/library/upload', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            uploadForRequest().single('file')(req, res, guarded(req, res, (err) => {
                if (err) return sendUploadError(err, req, res);
                if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
                if (rejectInvalidUpload(req, res)) return;
                const ext = path.extname(req.file.originalname).toLowerCase();
                const _st = settingsUtil.getSettings();
                // Envio recusado da biblioteca: na lixeira, fica visível para quem enviou.
                const refusedMeta = { deletedBy: matchedAdmin && matchedAdmin.email, originalName: req.file.originalname };
                if (req.file.size > _st.upload.maxSizeMb * 1024 * 1024) { fileStore.moveToTrash(path.join(uploadDir, req.file.filename), refusedMeta); return res.status(400).json({ error: 'Arquivo excede o limite de ' + _st.upload.maxSizeMb + ' MB.' }); }
                if (!_st.upload.allowedTypes.includes(settingsUtil.extCategory(ext))) { fileStore.moveToTrash(path.join(uploadDir, req.file.filename), refusedMeta); return res.status(400).json({ error: 'Tipo de arquivo não permitido nas configurações.' }); }
                let tags = [];
                try { tags = req.body.tags ? String(req.body.tags).split(',').map(t => t.trim()).filter(Boolean) : []; } catch (e) {}
                const entry = {
                    id: 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                    kind: 'file',
                    courseId: String(req.body.courseId || ''),
                    studentClass: req.body.scope === 'class' ? String(req.body.studentClass || '') : '',
                    moduleId: String(req.body.moduleId || ''),
                    name: req.body.name ? String(req.body.name).slice(0, 200) : req.file.originalname,
                    originalName: req.file.originalname,
                    filename: req.file.filename,
                    url: '/uploads/' + req.file.filename,
                    type: _libFileType(ext),
                    ext,
                    size: req.file.size || 0,
                    description: req.body.description ? String(req.body.description).slice(0, 500) : '',
                    tags,
                    author: (matchedAdmin && matchedAdmin.email) || 'admin',
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                };
                if (!Array.isArray(db.memory.library)) db.memory.library = [];
                db.memory.library.push(entry);
                const affectedClasses = entry.studentClass ? [entry.studentClass] : contentCourseClasses(entry.courseId).map(cls => cls.name);
                recordAcademicAudit(req, matchedAdmin, 'content_library_created', { courseId: entry.courseId, className: entry.studentClass, id: entry.id, scope: entry.studentClass ? 'class' : 'course' }, null, { affectedClasses });
                db.save();
                res.json({ success: true, entry, affectedClasses });
            }));
        });
    });

    router.post('/api/admin/library/link', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { title, url, description, tags, courseId, moduleId } = req.body || {};
            const requestedClass = String(req.body.studentClass || '').trim();
            const requestedScope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, courseId) || (requestedScope === 'class' && !adminCanAccessClass(matchedAdmin, requestedClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            // field: o campo do erro, para a tela mostrá-lo no próprio campo (contrato C6 do G4).
            if (!title || !url) return res.status(400).json({ error: 'Título e URL são obrigatórios.', field: title ? 'url' : 'title' });
            if (!/^https?:\/\//i.test(String(url))) return res.status(400).json({ error: 'A URL deve começar com http:// ou https://', field: 'url' });
            const isVideo = /youtube\.com|youtu\.be|vimeo\.com|\.mp4(\?|$)/i.test(url);
            let tg = [];
            try { tg = tags ? (Array.isArray(tags) ? tags : String(tags).split(',').map(t => t.trim()).filter(Boolean)) : []; } catch (e) {}
            const entry = {
                id: 'lib_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                kind: 'link',
                courseId: String(courseId || ''),
                studentClass: req.body.scope === 'class' ? String(req.body.studentClass || '') : '',
                moduleId: String(moduleId || ''),
                name: String(title).slice(0, 200),
                url: String(url).slice(0, 1000),
                type: isVideo ? 'video' : 'link',
                size: 0,
                description: description ? String(description).slice(0, 500) : '',
                tags: tg,
                author: (matchedAdmin && matchedAdmin.email) || 'admin',
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            if (!Array.isArray(db.memory.library)) db.memory.library = [];
            db.memory.library.push(entry);
            const affectedClasses = entry.studentClass ? [entry.studentClass] : contentCourseClasses(entry.courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_library_created', { courseId: entry.courseId, className: entry.studentClass, id: entry.id, scope: entry.studentClass ? 'class' : 'course' }, null, { affectedClasses });
            db.save();
            res.json({ success: true, entry, affectedClasses });
        });
    });

    router.post('/api/admin/library/update', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id, name, description, tags } = req.body || {};
            const original = (db.memory.library || []).find(x => x.id === id);
            let e = original;
            if (!e) return res.status(404).json({ error: 'Material não encontrado.' });
            const courseId = String(req.body.courseId || original.courseId || '').trim();
            const studentClass = String(req.body.studentClass || '').trim();
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, courseId)) return res.status(403).json({ error: 'Curso não autorizado.' });
            if (scope === 'class') {
                if (!studentClass || !adminCanAccessClass(matchedAdmin, studentClass, courseId)) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
                if (String(original.studentClass || '') !== studentClass) {
                    e = (db.memory.library || []).find(item => item.sourceLibraryId === original.id && String(item.studentClass || '') === studentClass);
                    if (!e) {
                        e = { ...original, id: `lib_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, studentClass, sourceLibraryId: original.sourceLibraryId || original.id, createdAt: Date.now() };
                        db.memory.library.push(e);
                    }
                }
            } else {
                const sourceId = original.sourceLibraryId || original.id;
                e = (db.memory.library || []).find(item => item.id === sourceId) || original;
                e.studentClass = '';
                e.hidden = false;
                db.memory.library = (db.memory.library || []).filter(item => item === e || item.sourceLibraryId !== sourceId);
            }
            if (req.body.moduleId !== undefined) e.moduleId = String(req.body.moduleId || '');
            if (req.body.url !== undefined && e.kind === 'link') {
                const u = String(req.body.url);
                if (/^https?:\/\//i.test(u)) { e.url = u.slice(0, 1000); e.type = /youtube\.com|youtu\.be|vimeo\.com|\.mp4(\?|$)/i.test(u) ? 'video' : 'link'; }
            }
            if (name !== undefined) e.name = String(name).slice(0, 200);
            if (description !== undefined) e.description = String(description).slice(0, 500);
            if (tags !== undefined) e.tags = Array.isArray(tags) ? tags : String(tags).split(',').map(t => t.trim()).filter(Boolean);
            e.updatedAt = Date.now();
            const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_library_updated', { courseId, className: studentClass, id: e.id, sourceId: original.id, scope }, null, { affectedClasses });
            db.save();
            res.json({ success: true, entry: e, affectedClasses });
        });
    });

    router.post('/api/admin/library/delete', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const { id, force } = req.body || {};
            const e = (db.memory.library || []).find(x => x.id === id);
            if (!e) return res.status(404).json({ error: 'Material não encontrado.' });
            const usedIn = _libUsage(e);
            if (usedIn.length && !force) {
                return res.status(409).json({ error: 'Material em uso.', usedIn });
            }
            const courseId = String(req.body.courseId || e.courseId || '').trim();
            const studentClass = String(req.body.studentClass || '').trim();
            const scope = req.body.scope === 'class' ? 'class' : 'course';
            if (!adminCanAccessCourse(matchedAdmin, courseId) || (scope === 'class' && !adminCanAccessClass(matchedAdmin, studentClass, courseId))) return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
            if (scope === 'class' && String(e.studentClass || '') !== studentClass) {
                db.memory.library.push({
                    id: `lib_hidden_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    courseId,
                    studentClass,
                    sourceLibraryId: e.sourceLibraryId || e.id,
                    hidden: true,
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                });
            } else if (scope === 'class') {
                db.memory.library = (db.memory.library || []).filter(x => x.id !== id);
                try { if (!e.sourceLibraryId && e.kind !== 'link' && e.filename) fileStore.moveToTrash(path.join(uploadDir, e.filename), { courseId, studentClass, deletedBy: matchedAdmin && matchedAdmin.email, originalName: e.name || e.originalName }); } catch (err) {}
            } else {
                const sourceId = e.sourceLibraryId || e.id;
                const base = (db.memory.library || []).find(item => item.id === sourceId) || e;
                db.memory.library = (db.memory.library || []).filter(item => item.id !== sourceId && item.sourceLibraryId !== sourceId);
                try { if (base.kind !== 'link' && base.filename) fileStore.moveToTrash(path.join(uploadDir, base.filename), { courseId: base.courseId || courseId, studentClass: base.studentClass || '', deletedBy: matchedAdmin && matchedAdmin.email, originalName: base.name || base.originalName }); } catch (err) {}
            }
            const affectedClasses = scope === 'class' ? [studentClass] : contentCourseClasses(courseId).map(cls => cls.name);
            recordAcademicAudit(req, matchedAdmin, 'content_library_deleted', { courseId, className: studentClass, id, scope }, null, { affectedClasses });
            db.save();
            res.json({ success: true, removed: 1, affectedClasses });
        });
    });

    return router;
}

module.exports = { createAdminLibraryRouter, LIBRARY_TYPE_EXTENSIONS, libraryUploadRules };
