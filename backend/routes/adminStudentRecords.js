// Cadastros encerrados (H7c; FUN-03, decisão 4 do Alan): a tela /encerrados lista quem
// foi desligado (Inativo, Concluído, Transferido, Evadido) e os anonimizados, e é ali que
// o administrador decide, caso a caso, reativar, anonimizar ou apagar de vez.
//
// GET  /api/admin/students/closed      cadastros encerrados, do mais antigo para o mais novo
// POST /api/admin/students/anonymize   { email, confirm: 'ANONIMIZAR', reason }
// POST /api/admin/students/purge       { email, confirm: 'APAGAR', reason }
//
// Só o administrador: a regra de ADMIN_API_PERMISSION_RULES pede students.destroy, que é
// exclusiva dele, e cada rota confere de novo. Nada disso é automático: não existe tarefa
// que anonimize ou apague depois de um prazo. Reativar é o bulk-status com 'Ativo'.
//
// Antes de anonimizar ou apagar não roda backup de segurança (a resposta diz a data do
// último backup automático, para a tela lembrar que o backup antigo ainda tem os dados).
//
// Mesclar cadastros do mesmo aluno (C22 / P4-S4, D24; utils/studentMerge.js), na ficha do
// Diretório ("Mesclar com..."):
// POST /api/admin/students/merge/preview  { keepId, mergeId }
// POST /api/admin/students/merge          { keepId, mergeId, confirm: 'MESCLAR', reason }
// Só o administrador (students.merge, regra de ADMIN_API_PERMISSION_RULES, conferida de
// novo aqui). Antes de gravar, um backup de segurança 'antes-mesclagem' (o "desfazer");
// se ele falha, 503 e nada muda. Outro backup em andamento: 409, nada muda.
const express = require('express');
const db = require('../database.js');
const { validateAdminPermission, sendHandledFailure, sendRouteError } = require('../middlewares.js');
const { lastStatusChangeIndex, studentStatusSince } = require('../utils/students.js');
const { lastAutomaticBackupAt, createSafetyBackup } = require('../utils/backup.js');
const settingsUtil = require('../utils/settings.js');
const { logError } = require('../utils/errorLog.js');
const studentMerge = require('../utils/studentMerge.js');
const {
    ANONYMIZE_WORD,
    PURGE_WORD,
    StudentLifecycleError,
    closedStudentRows,
    lifecycleBody,
    runStudentLifecycle,
    validateLifecycleRequest,
} = require('../utils/studentLifecycle.js');
const { studentDataCountLabels } = require('../utils/studentDataHandlers.js');
const { body, str } = require('../utils/inputSchema.js');

const PERMISSION = 'students.destroy';
const MERGE_PERMISSION = 'students.merge';
const MERGE_BACKUP_ORIGIN = 'antes-mesclagem';

// Corpo da prévia e da mesclagem (inputSchema: tipo e tamanho; a presença dos campos, a
// palavra MESCLAR e o tamanho mínimo do motivo continuam em validateMergeRequest, com as
// mensagens e os códigos de sempre). O id do aluno é 'alu_' + 16 hex; 64 deixa folga.
const MERGE_ID_MAX = 64;
const MERGE_PREVIEW_BODY = body({
    keepId: str({ max: MERGE_ID_MAX, label: 'cadastro que fica' }),
    mergeId: str({ max: MERGE_ID_MAX, label: 'cadastro que sai' }),
});
const MERGE_CONFIRM_BODY = body({
    ...MERGE_PREVIEW_BODY.fields,
    confirm: str({ max: 20, label: 'confirmação' }),
    reason: str({ max: studentMerge.REASON_MAX, label: 'motivo' }),
});

// Data do último backup automático (ms) ou null, para a resposta e a tela.
function lastBackupAt() {
    try {
        const at = Number(lastAutomaticBackupAt());
        return Number.isFinite(at) && at > 0 ? Math.round(at) : null;
    } catch (e) { return null; }
}

function sendLifecycleError(res, err) {
    if (!(err instanceof StudentLifecycleError)) throw err;
    return res.status(err.status).json(lifecycleBody(err));
}

function sendMergeError(res, err) {
    if (!(err instanceof studentMerge.StudentMergeError)) throw err;
    return res.status(err.status).json(studentMerge.mergeErrorBody(err));
}

function createAdminStudentRecordsRouter() {
    const router = express.Router();

    router.get('/api/admin/students/closed', (req, res) => {
        validateAdminPermission(req, res, PERMISSION, () => {
            const index = lastStatusChangeIndex(db.memory.auditLogs);
            const items = closedStudentRows(db.memory, { sinceOf: student => studentStatusSince(student, index) });
            // Nome das contagens das coleções novas (handlers com count), para a tela.
            const countLabels = studentDataCountLabels();
            res.json({ success: true, items, total: items.length, lastBackupAt: lastBackupAt(), ...(Object.keys(countLabels).length ? { countLabels } : {}) });
        });
    });

    router.post('/api/admin/students/anonymize', (req, res) => {
        validateAdminPermission(req, res, PERMISSION, async (config, matchedAdmin) => {
            try {
                const { email, reason } = validateLifecycleRequest(req.body, ANONYMIZE_WORD);
                const result = await runStudentLifecycle(db, { mode: 'anonymize', email, actor: matchedAdmin, reason, req });
                res.json({
                    success: true,
                    message: 'Cadastro anonimizado. Notas, presença e certificados ficam guardados sem os dados pessoais.',
                    email: result.email,
                    name: result.name,
                    anonymizedAt: result.at,
                    kept: result.counts,
                    lastBackupAt: lastBackupAt(),
                });
            } catch (err) {
                return sendLifecycleError(res, err);
            }
        });
    });

    router.post('/api/admin/students/purge', (req, res) => {
        validateAdminPermission(req, res, PERMISSION, async (config, matchedAdmin) => {
            try {
                const { email, reason } = validateLifecycleRequest(req.body, PURGE_WORD);
                const result = await runStudentLifecycle(db, { mode: 'purge', email, actor: matchedAdmin, reason, req });
                // Os certificados ficam sem dado pessoal (B16): o código impresso continua
                // conferível na validação pública, sem o nome.
                const keptCertificates = (result.kept && result.kept.certificates) || 0;
                res.json({
                    success: true,
                    message: keptCertificates
                        ? 'Cadastro apagado de vez. Os certificados emitidos ficam guardados sem o nome, e o código continua conferível.'
                        : 'Cadastro apagado de vez.',
                    removed: result.counts,
                    kept: result.kept || {},
                    lastBackupAt: lastBackupAt(),
                });
            } catch (err) {
                return sendLifecycleError(res, err);
            }
        });
    });

    // Prévia da mesclagem: os dois cadastros, as contagens do que passa, as notas que mudam,
    // os conflitos e se algo bloqueia. Não grava nada.
    router.post('/api/admin/students/merge/preview', (req, res) => {
        validateAdminPermission(req, res, MERGE_PERMISSION, () => {
            if (!MERGE_PREVIEW_BODY.check(req, res)) return undefined;
            try {
                const { keepId, mergeId } = studentMerge.validateMergeRequest(req.body);
                const plan = studentMerge.planMerge(db.memory, { keepId, mergeId });
                res.json({ success: true, ...studentMerge.publicPlan(plan) });
            } catch (err) {
                return sendMergeError(res, err);
            }
        });
    });

    router.post('/api/admin/students/merge', (req, res) => {
        validateAdminPermission(req, res, MERGE_PERMISSION, async (config, matchedAdmin) => {
            if (!MERGE_CONFIRM_BODY.check(req, res)) return undefined;
            let request;
            try {
                request = studentMerge.validateMergeRequest(req.body, { confirm: true });
                // Recusa o que já se sabe antes de gastar um backup (par inválido, bloqueio).
                const plan = studentMerge.planMerge(db.memory, request);
                if (plan.bloqueado) {
                    const first = plan.conflitos.find(item => item.bloqueia);
                    return res.status(409).json({ success: false, code: 'merge_blocked', error: first.mensagem, conflitos: plan.conflitos });
                }
            } catch (err) {
                return sendMergeError(res, err);
            }
            // O "desfazer" da mesclagem: sem ele, nada muda.
            let backup;
            try {
                backup = await createSafetyBackup(MERGE_BACKUP_ORIGIN);
            } catch (error) {
                if (error && error.code === 'ICLASS_BACKUP_BUSY') return sendRouteError(error, req, res);
                return sendHandledFailure(error, req, res, 'Não foi possível salvar a cópia de segurança antes de mesclar; nada foi alterado.');
            }
            let result;
            try {
                // O backup roda sem travar o servidor: o par e os bloqueios são conferidos de
                // novo com o estado de agora (uma prova pode ter começado enquanto isso).
                result = studentMerge.mergeStudentRecords(db.memory, {
                    ...request,
                    actor: matchedAdmin,
                    req,
                    at: Date.now(),
                    today: settingsUtil.today(),
                    backup: backup && backup.name ? backup.name : null,
                });
            } catch (err) {
                return sendMergeError(res, err);
            }
            // Histórico de digitação da prova (tabela própria): acompanha as notas, no mesmo
            // ciclo da gravação, como na troca de e-mail.
            result.renameKeystrokes.forEach(({ from, to }) => {
                Promise.resolve(db.keystrokes.renameEmail(from, to)).catch(error => logError('mesclar: histórico de digitação não foi renomeado', error));
            });
            // Falha da gravação: o 503 de sempre (contrato de gravação da fase 2); a memória
            // já mudou e a regravação em segundo plano a leva ao disco.
            await db.save();
            res.json({
                success: true,
                message: 'Cadastros mesclados. O cadastro que saiu ficou Inativo, sem senha, ligado ao que ficou.',
                keepId: result.fica.id,
                mergedId: result.sai.id,
                contagens: result.contagens,
                turmasNovas: result.turmasNovas,
                backup: backup && backup.name ? backup.name : null,
            });
        });
    });

    return router;
}

module.exports = { createAdminStudentRecordsRouter };
