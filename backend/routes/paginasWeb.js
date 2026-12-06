// Página web isolada (fase 4, AG9c): as duas rotas da apostila web do material importado.
// A regra do token, do caminho e dos cabeçalhos mora em utils/paginaWeb.js; aqui, quem pode.
//
// GET /api/pagina-web/acesso?unidade=<chave>&courseId=<curso>&studentClass=<turma>
//   Rota autenticada normal (aluno, pré-visualização como aluno ou equipe). Confere o acesso
//   à unidade com as regras do leitor: o aluno com matrícula aprovada na turma, curso que
//   existe e a apostila liberada para ele (releasedApostilaKeysForClass, a mesma do data.js
//   e do /:key.md); a prévia, a turma dela; a equipe, permissão de conteúdo do painel e o
//   curso no escopo da conta. Devolve { url, expiraEm, secoes, atividades }: o endereço
//   isolado da página com um token curto e os ids que a página declarou (a ponte de
//   progresso do leitor só aceita esses). 404 { code: 'sem_pagina_web' } quando a unidade
//   não é página web; 403 sem acesso. A resposta nunca leva a sessão.
//
// GET /pagina-web/<token>/<caminho>
//   Os arquivos da página, de dentro do ZIP guardado em uploads/, só de leitura. Cada pedido
//   confere de novo o token (assinatura, prazo, concessão) e o acesso da pessoa (sessão
//   ainda válida, conta ativa, matrícula, liberação, a unidade ainda é página web); a equipe
//   passa também pela política de rede do painel (utils/networkPolicy.js), porque o iframe
//   não manda o cabeçalho de professor que o middleware geral reconhece. Qualquer recusa é
//   403 ou 404 sem detalhe. Toda resposta sai com a CSP 'sandbox allow-scripts' da página.
const express = require('express');
const path = require('path');
const db = require('../database.js');
const runtimePaths = require('../runtimePaths.js');
const settingsUtil = require('../utils/settings.js');
const { query, str } = require('../utils/inputSchema.js');
const { rateLimit } = require('../utils/rateLimit.js');
const { canAccessAdminPermission } = require('../utils/adminPermissions.js');
const { checkAdminSessionToken, checkStudentSessionToken } = require('../utils/authSessions.js');
const { adminAccessDecision } = require('../utils/networkPolicy.js');
const { effectiveStructure } = require('../utils/classContent.js');
const { classStructure, isCourseDeleted, releasedApostilaKeysForClass } = require('../utils/contentAccess.js');
const paginaWeb = require('../utils/paginaWeb.js');
const {
    adminCanAccessCourse,
    checkPreviewToken,
    findClassByNameAndCourse,
    getReleasedItemsForClass,
    studentBelongsToClass,
    validateAnySession,
} = require('../middlewares.js');

const router = express.Router();

// Mesma permissão de conteúdo do data.js e do /:key.md para o painel (routes/common.js).
const PANEL_CONTENT_PERMISSIONS = Object.freeze(['page.editor', 'page.materials', 'page.exams']);
const ACCESS_LIMIT = Object.freeze({ max: 120, windowMs: 60 * 1000 });
const ACCESS_QUERY = query({
    unidade: str({ max: 200, pattern: /^[A-Za-z0-9_-]{1,200}$/, required: true, label: 'unidade' }),
    courseId: str({ max: 200, label: 'curso' }),
    studentClass: str({ max: 200, label: 'turma' }),
});
const PAGE_UNAVAILABLE = 'Página indisponível.';

function maintenanceOn() {
    const st = settingsUtil.getSettings();
    return !!(st.maintenance && st.maintenance.enabled);
}

function courseOf(courseId) {
    const course = (db.memory.courses || []).find(item => item && String(item.id) === String(courseId || ''));
    return course && !isCourseDeleted(course) ? course : null;
}

// A página web da unidade para um aluno (de verdade ou o virtual da prévia) numa turma:
// a mesma regra do leitor. null sem acesso.
function studentPage(student, email, cls, unitKey) {
    if (!student || !cls || !studentBelongsToClass(student, cls)) return null;
    if (cls.courseId && !courseOf(cls.courseId)) return null;
    const released = releasedApostilaKeysForClass(cls, email, getReleasedItemsForClass);
    if (!released.includes(unitKey)) return null;
    const unit = paginaWeb.findUnit(classStructure(cls), unitKey);
    return unit ? { unit, page: paginaWeb.paginaWebOfUnit(unit) } : null;
}

function staffPage(account, courseId, className, unitKey) {
    if (!account || !canAccessAdminPermission(account, PANEL_CONTENT_PERMISSIONS)) return null;
    const course = courseOf(courseId);
    if (!course || !adminCanAccessCourse(account, course.id)) return null;
    const structure = (className && effectiveStructure(course.id, className)?.structure) || course.structure || [];
    const unit = paginaWeb.findUnit(structure, unitKey);
    return unit ? { unit, page: paginaWeb.paginaWebOfUnit(unit) } : null;
}

// Confere a concessão de novo, na hora de entregar cada arquivo. Devolve a página ou null.
function pageForGrant(grant, req, now) {
    if (grant.role === 'equipe') {
        const check = checkAdminSessionToken(grant.sessionToken, now);
        if (!check.ok || String(check.email).toLowerCase() !== grant.email) return null;
        const network = req.networkAccess;
        if (network && typeof network.thisComputer === 'function') {
            const decision = adminAccessDecision({
                mode: settingsUtil.networkSettings().adminAccess,
                thisComputer: network.thisComputer(),
                secure: network.secure,
                httpsUrl: network.httpsUrl,
            });
            if (!decision.allowed) return null;
        }
        const found = staffPage(check.account, grant.courseId, grant.className, grant.unitKey);
        return found && found.page;
    }
    // Manutenção barra o aluno; a pré-visualização é do instrutor e passa (como no server.js).
    if (grant.role !== 'previa' && maintenanceOn()) return null;
    let student;
    let email;
    if (grant.role === 'previa') {
        const check = checkPreviewToken(grant.sessionToken, now);
        if (!check.ok) return null;
        student = check.student;
        email = check.student.email;
        if (check.cls.name !== grant.className || String(check.cls.courseId || '') !== String(grant.courseId || '')) return null;
    } else {
        const check = checkStudentSessionToken(grant.sessionToken, now);
        if (!check.ok || check.email !== grant.email) return null;
        student = check.account;
        email = check.email;
    }
    const cls = findClassByNameAndCourse(db.memory.classes || [], grant.className, grant.courseId);
    const found = studentPage(student, email, cls, grant.unitKey);
    return found && found.page;
}

router.get('/api/pagina-web/acesso', validateAnySession, async (req, res) => {
    const params = ACCESS_QUERY.check(req, res);
    if (!params) return undefined;
    res.set('Cache-Control', 'no-store');
    const requester = req.requester || {};
    const email = String(requester.email || '').toLowerCase();
    const limit = rateLimit(`pagina-web:${email}`, ACCESS_LIMIT);
    if (!limit.allowed) {
        res.set('Retry-After', String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))));
        return res.status(429).json({ success: false, error: 'Muitos pedidos seguidos. Aguarde um instante.' });
    }
    const unitKey = params.unidade;
    const courseId = String(params.courseId || '').trim();
    let className = String(params.studentClass || '').trim();
    let grant;
    let found;
    if (requester.role === 'student') {
        if (maintenanceOn() && !req.preview) {
            // O mesmo aviso de manutenção do server.js (o texto que o professor escreveu).
            const avisoManutencao = settingsUtil.getSettings().maintenance.message;
            return res.status(503).json({ success: false, error: avisoManutencao || 'Sistema em manutenção.', maintenance: true });
        }
        let cls;
        if (req.preview) {
            // A prévia vale para a turma dela, qualquer que seja a do endereço.
            cls = findClassByNameAndCourse(db.memory.classes || [], req.previewSession.studentClass, req.previewSession.courseId);
            if (cls && ((courseId && String(cls.courseId || '') !== courseId) || (className && cls.name !== className))) cls = null;
        } else {
            cls = className
                ? findClassByNameAndCourse(db.memory.classes || [], className, courseId)
                : (db.memory.classes || []).find(item => item && String(item.courseId || '') === courseId && studentBelongsToClass(req.studentAccount, item));
        }
        found = studentPage(req.studentAccount, req.studentEmail, cls, unitKey);
        if (!found) return res.status(403).json({ success: false, error: 'Unidade não liberada para a sua turma.' });
        className = cls.name;
        grant = {
            role: req.preview ? 'previa' : 'aluno',
            email: String(req.studentEmail || '').toLowerCase(),
            sessionToken: req.preview ? String(req.get('x-preview-session') || '') : String(req.get('x-session-token') || ''),
            unitKey,
            courseId: String(cls.courseId || ''),
            className,
        };
    } else {
        const sessionToken = String(req.get('x-admin-session') || '');
        const check = checkAdminSessionToken(sessionToken);
        found = check.ok ? staffPage(check.account, courseId, className, unitKey) : null;
        if (!found) return res.status(403).json({ success: false, error: 'Sem acesso a esta unidade.' });
        grant = { role: 'equipe', email: String(check.email).toLowerCase(), sessionToken, unitKey, courseId, className };
    }
    if (!found.page) return res.status(404).json({ success: false, code: 'sem_pagina_web', error: 'Esta unidade não tem página web.' });
    // Ids da ponte: os que a importação gravou na unidade; sem eles (o ZIP enviado como
    // arquivo da unidade), os que o HTML do próprio ZIP guardado declara.
    let { secoes, atividades } = found.page;
    if (!secoes.length && !atividades.length) {
        const declared = await paginaWeb.declaredItemsOfZip(path.join(runtimePaths.UPLOADS_DIR, found.page.filename), found.page.entrada);
        secoes = declared.secoes;
        atividades = declared.atividades;
    }
    const issued = paginaWeb.issueToken(grant);
    return res.json({
        success: true,
        url: paginaWeb.pageUrl(issued.token, found.page.entrada),
        semEntrada: !found.page.entrada,
        expiraEm: issued.expiresAt,
        secoes,
        atividades,
    });
});

function refuse(res, status) {
    res.status(status).type('text/plain; charset=utf-8');
    return res.end(PAGE_UNAVAILABLE);
}

async function servePage(req, res) {
    // Caminho cru (com %XX): o Express não decodifica nada aqui, quem confere cada segmento
    // é requestedPath (um %XX malformado também sai 404 com a CSP da página).
    const rawPath = String(req.originalUrl || '').split('?')[0];
    const token = (/^\/pagina-web\/([^/]*)/.exec(rawPath) || [])[1] || '';
    paginaWeb.setPageHeaders(req, res, token);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return refuse(res, 405);
    }
    const now = Date.now();
    const grant = paginaWeb.readToken(token, now);
    if (!grant) return refuse(res, 403);
    const page = pageForGrant(grant, req, now);
    if (!page) return refuse(res, 403);
    const relative = paginaWeb.requestedPath(rawPath, token);
    if (relative === null) return refuse(res, 404);
    const filePath = path.join(runtimePaths.UPLOADS_DIR, page.filename);
    if (path.dirname(filePath) !== path.resolve(runtimePaths.UPLOADS_DIR)) return refuse(res, 404);
    const index = await paginaWeb.zipIndex(filePath);
    if (!index) return refuse(res, 404);
    if (relative === '') {
        const entry = page.entrada || index.defaultEntry;
        if (!entry) return refuse(res, 404);
        res.status(302);
        res.setHeader('Location', paginaWeb.pageUrl(token, entry));
        return res.end();
    }
    const entry = paginaWeb.findEntry(index, relative);
    if (!entry) return refuse(res, 404);
    const file = await paginaWeb.openPageFile(filePath, index, entry);
    if (!file) return refuse(res, 404);
    // Só o HTML com a guarda (paginaWebHtml.js) roda programa; o resto (SVG, XML, CSS...)
    // sai com a política sem programa, caso a página navegue o quadro até ele.
    if (!file.scripts) paginaWeb.setPageHeaders(req, res, token, { scripts: false });
    // SVG e XML: anexo. Como imagem vale; aberto como documento vira download, que o sandbox
    // recusa (o <link rel="prerender"> estático de um documento XML não chega a ser lido).
    if (file.attachment) res.setHeader('Content-Disposition', 'attachment');
    // A página tem origem opaca (sandbox sem allow-same-origin): fonte, módulo de script e
    // imagem lida por canvas são pedidos de outra origem e precisam do CORS. O token já é a
    // permissão; sem credencial nenhuma.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', file.type);
    res.status(200);
    if (file.buffer) {
        res.setHeader('Content-Length', String(file.buffer.length));
        return res.end(req.method === 'HEAD' ? undefined : file.buffer);
    }
    if (req.method === 'HEAD') {
        file.close();
        return res.end();
    }
    // Fluxo descomprimido: nunca mais que o tamanho gravado no ZIP.
    let sent = 0;
    const finish = () => file.close();
    res.on('close', finish);
    file.stream.on('data', chunk => {
        sent += chunk.length;
        if (sent > file.size) {
            file.stream.destroy();
            res.destroy();
        }
    });
    file.stream.on('error', () => res.destroy());
    file.stream.pipe(res);
    return undefined;
}

// router.use (e não router.get com :token): o Express não decodifica o caminho, e todo
// método chega aqui (o que não é GET nem HEAD sai 405, também com a CSP da página).
router.use('/pagina-web', (req, res, next) => {
    servePage(req, res).catch(next);
});

module.exports = router;
