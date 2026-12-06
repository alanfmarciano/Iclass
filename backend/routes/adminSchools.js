// ---------------------------------------------------------------------------
// Escolas no painel: lista, criar, alterar e excluir. Saiu do admin.js na divisão por
// domínio (fase 4, F1b; ENG-11, decisão D10 do G5) sem mudar comportamento: as rotas, a
// ordem entre as que atendem o mesmo pedido, os middlewares e as respostas são os de
// antes (test/backend/rotas-ordem.test.js confere a pilha). Montado em admin.js por
// createAdminSchoolsRouter().
//
// GET    /api/admin/schools
// POST   /api/admin/schools/create
// POST   /api/admin/schools/update
// POST   /api/admin/schools/delete
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { validateAdmin, filterSchoolsForAdmin } = require('../middlewares.js');
const { recordAudit } = require('../utils/audit.js');
const { extractBranding, extractInstitutional, validateBrandingPatch } = require('../utils/branding.js');
const setupChecklist = require('../utils/setupChecklist.js');
const { body, shape, str } = require('../utils/inputSchema.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes.
const adminIdField = (label) => str({ max: 100, nullable: true, label });
const adminTextField = (max, label) => str({ max, nullable: true, label });

// Dados institucionais e identidade visual da escola: objetos simples (cada campo é
// conferido por extractInstitutional e rejectInvalidBranding).
const schoolInfoField = () => shape({}, { nullable: true, label: 'dados da escola' });
const schoolBrandingField = () => shape({}, { nullable: true, label: 'identidade visual' });
const ADMIN_SCHEMAS = {
    schoolCreate: body({ name: adminTextField(200, 'nome da escola'), info: schoolInfoField(), branding: schoolBrandingField() }),
    schoolUpdate: body({ id: adminIdField('escola'), name: adminTextField(200, 'nome da escola'), info: schoolInfoField(), branding: schoolBrandingField() }),
    schoolDelete: body({ id: adminIdField('escola') }),
};

function rejectInvalidBranding(res, body) {
    const validationError = validateBrandingPatch(body);
    if (!validationError) return false;
    res.status(400).json({ error: validationError.message, code: validationError.code, field: validationError.field });
    return true;
}

// 8. Banco centralizado de questões reutilizáveis: routes/adminQuestionBank.js (fase 3,
// P3-S9a), montado logo depois de createAdminCoursesRouter.

// ---- Escolas / Instituições (Fase I.1) ----
// O que a auditoria guarda de uma escola: identificação e dados institucionais (a
// identidade visual fica de fora: a logo pode ser uma imagem inteira).
function schoolAuditView(school) {
    return { id: school.id, name: school.name || '', info: school.info || {} };
}

// O nome da escola salvo agora vira o "Licenciado para" da instalação nova quando ainda
// não há (A21b ajuste 2, CRIT-12: utils/setupChecklist.js fillLicensedToFromInstitution;
// a mesma regra de salvar o nome em Identidade). A gravação completa leva 'config' e
// 'schemaMeta'.
function recordSchoolLicensedToFill(req, matchedAdmin) {
    const licenciadoPara = setupChecklist.fillLicensedToFromInstitution(db.memory);
    if (!licenciadoPara) return;
    recordAudit(db.memory, {
        req,
        actor: matchedAdmin,
        action: 'license_holder_set',
        category: 'system',
        details: { licenciadoPara, origem: 'escola' },
    });
}

function createAdminSchoolsRouter() {
    const router = express.Router();

    router.get('/api/admin/schools', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => { res.json(filterSchoolsForAdmin(db.memory.schools || [], matchedAdmin)); });
    });

    router.post('/api/admin/schools/create', ADMIN_SCHEMAS.schoolCreate, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const name = (req.body.name || '').trim();
            if (!name) return res.status(400).json({ error: 'Nome da escola é obrigatório.' });
            if (rejectInvalidBranding(res, req.body.branding || {})) return;
            if (!Array.isArray(db.memory.schools)) db.memory.schools = [];
            const school = {
                id: 'escola_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                name,
                info: extractInstitutional(req.body.info || req.body),
                branding: extractBranding(req.body.branding || {}),
                createdAt: Date.now(),
            };
            db.memory.schools.push(school);
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'school_created',
                category: 'academic',
                after: schoolAuditView(school),
            });
            recordSchoolLicensedToFill(req, matchedAdmin);
            db.save();
            res.json({ success: true, school });
        });
    });

    router.post('/api/admin/schools/update', ADMIN_SCHEMAS.schoolUpdate, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const id = (req.body.id || '').trim();
            const school = (db.memory.schools || []).find(s => s.id === id);
            if (!school) return res.status(404).json({ error: 'Escola não encontrada.' });
            if (req.body.branding !== undefined && rejectInvalidBranding(res, req.body.branding)) return;
            const before = schoolAuditView(school);
            const previousBranding = { ...(school.branding || {}) };
            if (req.body.name !== undefined) school.name = String(req.body.name).trim();
            if (req.body.info !== undefined) school.info = { ...(school.info || {}), ...extractInstitutional(req.body.info) };
            if (req.body.branding !== undefined) school.branding = { ...(school.branding || {}), ...extractBranding(req.body.branding) };
            school.updatedAt = Date.now();
            const after = schoolAuditView(school);
            // Identidade visual: só os nomes do que mudou (a logo pode ser uma imagem inteira).
            const brandingKeys = Object.keys({ ...previousBranding, ...(school.branding || {}) })
                .filter(key => JSON.stringify(previousBranding[key]) !== JSON.stringify((school.branding || {})[key]));
            if (JSON.stringify(before) !== JSON.stringify(after) || brandingKeys.length) {
                recordAudit(db.memory, {
                    req,
                    actor: matchedAdmin,
                    action: 'school_updated',
                    category: 'academic',
                    before,
                    after,
                    details: brandingKeys.length ? { brandingKeys } : undefined,
                });
            }
            recordSchoolLicensedToFill(req, matchedAdmin);
            db.save();
            res.json({ success: true, school });
        });
    });

    router.post('/api/admin/schools/delete', ADMIN_SCHEMAS.schoolDelete, (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const id = (req.body.id || '').trim();
            const schools = db.memory.schools || [];
            if (schools.length <= 1) return res.status(400).json({ error: 'Não é possível excluir a única escola.' });
            const school = schools.find(s => s.id === id);
            if (!school) return res.status(404).json({ error: 'Escola não encontrada.' });
            const inUse = (db.memory.courses || []).some(c => c.schoolId === id && !c.deleted);
            if (inUse) return res.status(400).json({ error: 'Escola em uso por cursos. Mova os cursos antes de excluir.' });
            db.memory.schools = schools.filter(s => s.id !== id);
            recordAudit(db.memory, {
                req,
                actor: matchedAdmin,
                action: 'school_deleted',
                category: 'academic',
                before: schoolAuditView(school),
            });
            db.save();
            res.json({ success: true });
        });
    });

    return router;
}

module.exports = { createAdminSchoolsRouter };
