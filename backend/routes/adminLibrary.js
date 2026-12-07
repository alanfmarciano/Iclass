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
// GET    /api/admin/library/:id/transcricao       (fase 4, A11: legenda e transcrição
// PUT    /api/admin/library/:id/transcricao        do vídeo; CRIT-09, G2-S12)
// PUT    /api/admin/library/:id/legenda
// DELETE /api/admin/library/:id/legenda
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
const { recordAudit } = require('../utils/audit.js');
const { adminTextField, body, str } = require('../utils/inputSchema.js');
const captions = require('../utils/captions.js');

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

// ===================== LEGENDA E TRANSCRIÇÃO DO VÍDEO =====================
// Fase 4, A11 (CRIT-09; G2-S12 do desenho). A legenda (.vtt ou .srt, convertida para WebVTT
// por utils/captions.js) e a transcrição ficam dentro do item (entry.legenda e
// entry.transcricao, campos opcionais: o item antigo segue como antes). A lista do painel
// leva só o resumo da legenda e os indicadores temLegenda e temTranscricao (o VTT pode ter
// 512 KB e a transcrição 100.000 caracteres); a transcrição vem pelo GET dela.
const CAPTION_SCHEMAS = {
    legenda: body({
        nomeArquivo: adminTextField(255, 'nome do arquivo'),
        // O tamanho (512 KB em bytes) é conferido na rota, com a mensagem da legenda.
        conteudo: str({ trim: false, nullable: true, label: 'legenda' }),
    }),
    transcricao: body({
        transcricao: str({ trim: false, max: captions.TRANSCRIPT_MAX_CHARS, nullable: true, label: 'transcrição' }),
    }),
};

function libraryEntryForScreen(entry) {
    const { legenda, transcricao, ...rest } = entry;
    const out = { ...rest, temLegenda: captions.entryHasCaption(entry), temTranscricao: captions.entryHasTranscript(entry) };
    const summary = captions.captionSummary(entry);
    if (summary) out.legenda = summary;
    return out;
}

// O vídeo do caminho, conferidos o curso e (no item só de uma turma) a turma do próprio
// item, e não os que o pedido diz. Devolve null depois de responder o erro.
function captionTarget(req, res, matchedAdmin) {
    const id = String(req.params.id || '');
    const entry = (db.memory.library || []).find(item => item && item.id === id && !item.hidden);
    if (!entry) { res.status(404).json({ error: 'Material não encontrado.' }); return null; }
    if (!adminCanAccessCourse(matchedAdmin, entry.courseId)
        || (entry.studentClass && !adminCanAccessClass(matchedAdmin, entry.studentClass, entry.courseId))) {
        res.status(403).json({ error: 'Este material é de um curso ou turma fora do seu acesso.' });
        return null;
    }
    if (!captions.isVideoEntry(entry)) { res.status(400).json({ error: 'Legenda e transcrição são só para vídeo.' }); return null; }
    return entry;
}

// A legenda e a transcrição são do vídeo: no item do curso inteiro valem também nas cópias
// dele nas turmas (criadas ao editar "Somente esta turma", com o mesmo arquivo). Na cópia
// de uma turma, ou no item só de uma turma, muda só ele. `same` escolhe as cópias que
// seguem o item do curso: as que não têm legenda (ou transcrição) própria ou têm a mesma
// do item do curso. A que a turma pôs só na cópia dela fica com a dela, ao pôr e ao tirar.
// Devolve também quantas cópias ficaram com a própria (`mantidas`).
function captionFamily(entry, same) {
    if (entry.studentClass) return { family: [entry], mantidas: 0 };
    const copies = (db.memory.library || []).filter(item => item && item !== entry && !item.hidden
        && item.sourceLibraryId === entry.id && item.kind === entry.kind && item.url === entry.url);
    const following = copies.filter(same);
    return { family: [entry, ...following], mantidas: copies.length - following.length };
}

function recordCaptionAudit(req, matchedAdmin, action, entry, details) {
    recordAudit(db.memory, {
        req,
        actor: matchedAdmin,
        action,
        category: 'content',
        courseId: entry.courseId || undefined,
        studentClass: entry.studentClass || undefined,
        details: { id: entry.id, nome: entry.name || '', ...details },
    });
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
            res.json(list.map(e => ({ ...libraryEntryForScreen(e), url: e.kind === 'link' ? e.url : `${e.url}${e.url.includes('?') ? '&' : '?'}access=${access}`, usedIn: _libUsage(e) })));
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
            res.json({ success: true, entry: libraryEntryForScreen(e), affectedClasses });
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

    // Legenda e transcrição do vídeo (fase 4, A11; CRIT-09). A legenda chega como texto
    // (a tela lê o arquivo .vtt ou .srt): { nomeArquivo, conteudo }.
    router.put('/api/admin/library/:id/legenda', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!CAPTION_SCHEMAS.legenda.check(req, res)) return;
            const entry = captionTarget(req, res, matchedAdmin);
            if (!entry) return;
            if (!captions.isCaptionableEntry(entry)) {
                return res.status(400).json({ error: 'A legenda vale só para o vídeo enviado ao IClass. No vídeo do YouTube ou do Vimeo, use a legenda do próprio site e escreva aqui a transcrição.' });
            }
            const nomeArquivo = captions.cleanCaptionFileName(req.body.nomeArquivo);
            const result = captions.captionToVtt(req.body.conteudo, { fileName: nomeArquivo });
            if (!result.ok) return res.status(result.status).json({ error: result.error, field: 'legenda' });
            const substituiu = captions.entryHasCaption(entry);
            const vttAntes = substituiu ? entry.legenda.vtt : null;
            const legenda = { nomeArquivo, idioma: captions.CAPTION_LANGUAGE, vtt: result.vtt, enviadaEm: Date.now(), trechos: result.trechos };
            // A cópia da turma sem legenda, ou com a mesma do item do curso, segue o curso.
            const { family, mantidas } = captionFamily(entry, item => !captions.entryHasCaption(item) || item.legenda.vtt === vttAntes);
            family.forEach(item => { item.legenda = { ...legenda }; item.updatedAt = legenda.enviadaEm; });
            recordCaptionAudit(req, matchedAdmin, 'library_caption_set', entry, {
                nomeArquivo, formato: result.formato, trechos: result.trechos, ignoradas: result.ignoradas, substituiu, itens: family.length, mantidas,
            });
            db.save({ only: ['library', 'auditLogs'] });
            res.json({ success: true, legenda: captions.captionSummary(entry), ignoradas: result.ignoradas, formato: result.formato, itens: family.length, mantidas });
        });
    });

    // Tira só a legenda: o vídeo continua na biblioteca.
    router.delete('/api/admin/library/:id/legenda', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const entry = captionTarget(req, res, matchedAdmin);
            if (!entry) return;
            if (!captions.entryHasCaption(entry)) return res.status(404).json({ error: 'Este vídeo não tem legenda.' });
            const { vtt, nomeArquivo } = entry.legenda;
            const { family, mantidas } = captionFamily(entry, item => captions.entryHasCaption(item) && item.legenda.vtt === vtt);
            const now = Date.now();
            family.forEach(item => { delete item.legenda; item.updatedAt = now; });
            recordCaptionAudit(req, matchedAdmin, 'library_caption_removed', entry, { nomeArquivo, itens: family.length, mantidas });
            db.save({ only: ['library', 'auditLogs'] });
            res.json({ success: true, itens: family.length, mantidas });
        });
    });

    router.get('/api/admin/library/:id/transcricao', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const entry = captionTarget(req, res, matchedAdmin);
            if (!entry) return;
            res.json({ success: true, transcricao: captions.entryHasTranscript(entry) ? entry.transcricao : '' });
        });
    });

    // Grava a transcrição (texto vazio tira). Gravar o mesmo texto não muda nada nem entra
    // na auditoria.
    router.put('/api/admin/library/:id/transcricao', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!CAPTION_SCHEMAS.transcricao.check(req, res)) return;
            const entry = captionTarget(req, res, matchedAdmin);
            if (!entry) return;
            const texto = captions.normalizeTranscript(req.body.transcricao);
            const antes = captions.entryHasTranscript(entry) ? entry.transcricao : '';
            if (texto === antes) return res.json({ success: true, temTranscricao: !!texto, itens: 0, mantidas: 0 });
            // A cópia da turma sem transcrição (ao pôr) ou com a mesma do item do curso segue o curso.
            const { family, mantidas } = captionFamily(entry, item => (texto && !captions.entryHasTranscript(item)) || item.transcricao === antes);
            const now = Date.now();
            family.forEach(item => {
                if (texto) item.transcricao = texto; else delete item.transcricao;
                item.updatedAt = now;
            });
            recordCaptionAudit(req, matchedAdmin, texto ? 'library_transcript_set' : 'library_transcript_removed', entry, {
                caracteres: texto.length, substituiu: !!antes, itens: family.length, mantidas,
            });
            db.save({ only: ['library', 'auditLogs'] });
            res.json({ success: true, temTranscricao: !!texto, itens: family.length, mantidas });
        });
    });

    return router;
}

module.exports = { createAdminLibraryRouter, LIBRARY_TYPE_EXTENSIONS, libraryUploadRules };
