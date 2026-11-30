// ---------------------------------------------------------------------------
// Central de relatórios pelo painel (fase 3, B13 / P4-S9; D6 e D7 do P4; FUN-12 e FUN-06).
//
// GET /api/admin/reports       o catálogo: os relatórios que a conta pode tirar, com os
//      filtros que cada um aceita (e os obrigatórios) e os formatos.
// GET /api/admin/reports/:id?courseId&studentClass&groupId&studentId|studentEmail&from&to
//      &dias&disciplinaId&situacao&format=json|csv|xlsx&imprimir=1&offset&limit
//      o relatório: na tela (JSON, uma página), em CSV ou XLSX (tudo, até 5.000 linhas) ou
//      para imprimir (imprimir=1: JSON com todas as linhas, a identidade da escola do curso
//      e o fuso, para o documento do printDocument).
//
// Regras:
// - Permissão reports.view no guarda (regra /reports(/.*) de adminPermissions.js) e, no
//   motor, a permissão própria do relatório; o escopo (curso, turma, grupo, aluno) é
//   conferido no guarda (validateProfessorRequestScope) e de novo no motor
//   (utils/reports.js), com 403 fora dele. A Coordenação lê e baixa (só GET).
// - O que o motor recusa responde { success: false, error, field?, code? } em português:
//   400 filtro inválido, período ao contrário ou com mais de 400 dias, mais de 5.000
//   linhas para baixar ou imprimir (too_many_rows); 403 fora do escopo; 404 relatório,
//   curso, turma, grupo, aluno ou disciplina que não existe.
// - Baixar (csv, xlsx) grava report_exported e imprimir grava report_printed (categoria
//   'document'), com o relatório, o formato, os filtros (o id do aluno, nunca o e-mail) e o
//   número de linhas, nunca as linhas; db.save({ only: ['auditLogs'] }). Falha ao gravar
//   tira a entrada da memória e responde o erro de gravação (o arquivo não sai sem o
//   registro). A tela (JSON sem imprimir) não grava nada.
// GET /api/admin/reports/report-cards?courseId&studentClass&groupId&situacao (B14 / P4-S10)
//      os boletins da turma em lote, para imprimir: { boletins: [o mesmo JSON de
//      GET /api/admin/student/report, um por aluno], identidade, fuso, filtros }. Grava
//      report_printed (reportId 'report-cards', os filtros e quantos boletins, sem as notas).
// GET /api/admin/reports/filter-options?courseId&studentClass (B14)
//      as opções dos filtros da tela Relatórios no escopo da conta (cursos, turmas,
//      disciplinas, grupos, alunos e o período letivo da turma), para quem só tem
//      reports.view (Secretaria, Coordenação) montar os filtros. Não grava nada.
// As duas entram ANTES de '/api/admin/reports/:id' ('report-cards' e 'filter-options' são
// ids reservados no motor).
// ---------------------------------------------------------------------------
const express = require('express');
const db = require('../database.js');
const { validateAdmin } = require('../middlewares.js');
const { recordAudit } = require('../utils/audit.js');
const settingsUtil = require('../utils/settings.js');
const {
    FILTER_OPTIONS_QUERY_SCHEMA,
    REPORT_CARDS_CATALOG_ENTRY,
    REPORT_CARDS_QUERY_SCHEMA,
    buildReportCards,
    reportFilterOptions,
} = require('../utils/reportCards.js');
const { reportIdentity } = require('../utils/studentReport.js');
const { XLSX_CONTENT_TYPE } = require('../utils/tabularFile.js');
const {
    REPORT_LIMITS,
    REPORT_QUERY_SCHEMA,
    findReport,
    listReports,
    reportAuditFields,
    reportCsv,
    reportFileName,
    reportPayload,
    reportXlsx,
    runReport,
} = require('../utils/reports.js');

function sendFailure(res, result) {
    const payload = { success: false, error: result.error };
    if (result.field) payload.field = result.field;
    if (result.code) payload.code = result.code;
    if (Number.isInteger(result.total)) payload.total = result.total;
    return res.status(result.status || 400).json(payload);
}

// Grava a entrada da exportação ou da impressão; se o banco recusar, ela sai da memória e
// o erro sobe (o errorHandler responde a falha de gravação).
async function recordReportUse(req, account, run) {
    const entry = recordAudit(db.memory, { req, actor: account, ...reportAuditFields(run) });
    try {
        await db.save({ only: ['auditLogs'] });
    } catch (error) {
        const audits = Array.isArray(db.memory.auditLogs) ? db.memory.auditLogs : [];
        const at = audits.indexOf(entry);
        if (at >= 0) audits.splice(at, 1);
        throw error;
    }
}

function createAdminReportsRouter() {
    const router = express.Router();

    router.get('/api/admin/reports', (req, res) => validateAdmin(req, res, (config, account) => {
        res.set('Cache-Control', 'no-store');
        return res.json({
            success: true,
            // Os boletins da turma (B14) entram no catálogo depois dos relatórios do
            // registro, só para imprimir.
            relatorios: [...listReports(account), REPORT_CARDS_CATALOG_ENTRY],
            limites: {
                periodoMaxDias: REPORT_LIMITS.periodoMaxDias,
                diasPadrao: REPORT_LIMITS.diasPadrao,
                paginaPadrao: REPORT_LIMITS.paginaPadrao,
                paginaMax: REPORT_LIMITS.paginaMax,
                exportMax: REPORT_LIMITS.exportMax,
            },
        });
    }));

    router.get('/api/admin/reports/filter-options', (req, res) => validateAdmin(req, res, (config, account) => {
        const params = FILTER_OPTIONS_QUERY_SCHEMA.check(req, res);
        if (!params) return undefined;
        const result = reportFilterOptions(db.memory, { account, params, hoje: settingsUtil.today() });
        if (!result.ok) return sendFailure(res, result);
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, ...result.opcoes });
    }));

    router.get('/api/admin/reports/report-cards', (req, res) => validateAdmin(req, res, async (config, account) => {
        const params = REPORT_CARDS_QUERY_SCHEMA.check(req, res);
        if (!params) return undefined;
        const fuso = settingsUtil.getSettings().timezone;
        const now = Date.now();
        const run = buildReportCards(db.memory, {
            account,
            params,
            hoje: settingsUtil.today(),
            now,
            fuso,
            issuedBy: (account && (account.name || account.email)) || 'Instrutor',
        });
        if (!run.ok) return sendFailure(res, run);
        res.set('Cache-Control', 'no-store');
        // Turma (ou grupo) sem aluno: nada sai para imprimir, nada vai para a auditoria.
        if (run.total > 0) await recordReportUse(req, account, run);
        return res.json({
            success: true,
            id: run.report.id,
            titulo: run.report.titulo,
            filtros: run.ctx.filtros,
            filtrosAplicados: run.ctx.filtrosAplicados,
            geradoEm: now,
            total: run.total,
            boletins: run.boletins,
            avisos: run.avisos,
            identidade: reportIdentity(db.memory, run.ctx.course ? run.ctx.course.id : ''),
            fuso,
        });
    }));

    router.get('/api/admin/reports/:id', (req, res) => validateAdmin(req, res, async (config, account) => {
        const params = REPORT_QUERY_SCHEMA.check(req, res);
        if (!params) return undefined;
        const report = findReport(req.params.id);
        if (!report) return sendFailure(res, { status: 404, error: 'Relatório não encontrado.', code: 'report_not_found' });
        const fuso = settingsUtil.getSettings().timezone;
        const run = runReport(db.memory, { account, report, params, hoje: settingsUtil.today(), now: Date.now(), fuso });
        if (!run.ok) return sendFailure(res, run);
        res.set('Cache-Control', 'no-store');
        if (run.output === 'csv' || run.output === 'xlsx') {
            const file = run.output === 'xlsx' ? reportXlsx(run.result, { titulo: report.titulo }) : reportCsv(run.result);
            await recordReportUse(req, account, run);
            res.setHeader('Content-Type', run.output === 'xlsx' ? XLSX_CONTENT_TYPE : 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${reportFileName(report, run.ctx, run.output)}"`);
            return res.status(200).send(file);
        }
        const payload = reportPayload(run, { offset: params.offset, limit: params.limit });
        if (run.output === 'imprimir') {
            await recordReportUse(req, account, run);
            // Cabeçalho e rodapé do documento impresso: a escola do curso do relatório (sem
            // curso, a identidade da instituição) e o fuso da escola, como o boletim.
            return res.json({
                success: true,
                relatorio: payload,
                identidade: reportIdentity(db.memory, run.ctx.course ? run.ctx.course.id : ''),
                fuso,
            });
        }
        return res.json({ success: true, relatorio: payload });
    }));

    return router;
}

module.exports = { createAdminReportsRouter };
