// ---------------------------------------------------------------------------
// Painel do instrutor (/api/admin/*): este arquivo só monta os roteadores, na ordem em
// que o Express os tenta (contrato K5 do G5). Rota nova vai para o arquivo do domínio
// (admin<Domínio>.js, com createAdmin<Domínio>Router) ou para um roteador novo montado
// numa linha do bloco da trilha, sem mover as linhas que já existem.
//
// Divisão por domínio (fase 4, F1b; ENG-11, decisão D10 do G5): as rotas que moravam no
// corpo deste arquivo foram para 12 roteadores, montados abaixo antes dos roteadores que
// já existiam, na ordem em que as rotas apareciam aqui (matrícula, alunos, notas,
// chamada, avisos, certificados pela tela antiga, turmas, escolas, conteúdo, biblioteca,
// prova ao vivo e painel inicial). As rotas que ficavam depois dos roteadores da fase 3
// (comprovantes de justificativa, biblioteca, envio de arquivos, prova ao vivo, planilha
// e quadro de notas, escolas, painel inicial e duplicar curso) não atendem nenhum pedido
// dos roteadores do meio: subir não muda quem responde (test/backend/rotas-ordem.test.js
// confere a pilha inteira contra a fixture da J4, e admin-router-order.test.js que
// nenhuma rota da fase 3 é engolida). readJSON e writeJSON saíram: a leitura é
// db.memory.<coleção> e a gravação, db.save() completo, como antes (D12).
// ---------------------------------------------------------------------------
const express = require('express');
const router = express.Router();
const { studentClassNames } = require('../utils/classMembership.js');
// Helpers comuns de mais de um roteador (D10): envio de arquivo e lançamento de nota.
const {
    uploadDir,
    uploadForRequest,
    uploadErrorMessage,
    isUploadRequestError,
    sendUploadError,
    rejectInvalidUpload,
} = require('../utils/adminUploads.js');
const {
    loadManualExamQuestions,
    launchExamForClass,
    previousLaunchAttempts,
    newLaunchedSubmission,
} = require('../utils/gradeLaunch.js');
const { createAdminEnrollmentRouter } = require('./adminEnrollment.js');
const { createAdminStudentsRouter } = require('./adminStudents.js');
const { createAdminSubmissionsRouter } = require('./adminSubmissions.js');
const { createAdminAttendanceRouter } = require('./adminAttendance.js');
const { createAdminAnnouncementsRouter } = require('./adminAnnouncements.js');
const { createAdminClassesRouter } = require('./adminClasses.js');
const { createAdminSchoolsRouter } = require('./adminSchools.js');
const { createAdminContentRouter } = require('./adminContent.js');
const { createAdminLibraryRouter } = require('./adminLibrary.js');
const { createAdminLiveExamRouter } = require('./adminLiveExam.js');
const { createAdminDashboardRouter } = require('./adminDashboard.js');
const { createAdminRecoveryRouter } = require('./adminRecovery.js');
const { createAdminArchiveRouter } = require('./adminArchive.js');
const { createAdminSystemRouter } = require('./adminSystem.js');
const { createAdminAccountsRouter } = require('./adminAccounts.js');
const { createAdminExamConfigRouter } = require('./adminExamConfig.js');
const { createSystemHealthRouter } = require('./systemHealth.js');
const { createAdminAuditRouter } = require('./adminAudit.js');
const { createAdminPrivacyRouter } = require('./adminPrivacy.js');
const { createAdminStudentRecordsRouter } = require('./adminStudentRecords.js');
const { createAdminCoursesRouter } = require('./adminCourses.js');
const { createAdminAcademicRouter } = require('./adminAcademic.js');
const { createAdminCorrectionsRouter } = require('./adminCorrections.js');
const { createAdminQuestionBankRouter } = require('./adminQuestionBank.js');
const { createAdminGroupsRouter } = require('./adminGroups.js');
const { createAdminPreviewRouter } = require('./adminPreview.js');
const { createAdminMessagesRouter } = require('./adminMessages.js');
const { createAdminGuardiansRouter } = require('./adminGuardians.js');
const { createAdminAssignmentsRouter } = require('./adminAssignments.js');
const { createAdminCoursePackageRouter } = require('./adminCoursePackage.js');
const { createAdminDiaryRouter } = require('./adminDiary.js');
// Certificado no servidor (B16 / P4-S11): rotas novas e as da tela antiga.
const certificateRoutes = require('./adminCertificates.js');
const { createAdminReportsRouter } = require('./adminReports.js');
const { createAdminStudentImportRouter } = require('./adminStudentImport.js');
const { createAdminGradeImportRouter } = require('./adminGradeImport.js');

// Rotas por domínio (F1b). Os ajudantes de envio de arquivo (utils/adminUploads.js) vão
// como dependência para quem recebe arquivo (comprovante de justificativa, Biblioteca e
// conteúdo).
router.use(createAdminEnrollmentRouter());
router.use(createAdminStudentsRouter());
router.use(createAdminSubmissionsRouter());
router.use(createAdminAttendanceRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload, uploadDir }));
router.use(createAdminAnnouncementsRouter());
router.use(certificateRoutes.createAdminLegacyCertificatesRouter());
router.use(createAdminClassesRouter());
router.use(createAdminSchoolsRouter());
router.use(createAdminContentRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload }));
router.use(createAdminLibraryRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload, uploadDir }));
router.use(createAdminLiveExamRouter());
router.use(createAdminDashboardRouter());


router.use(createAdminRecoveryRouter({ uploadForRequest, rejectInvalidUpload, uploadErrorMessage, isUploadRequestError, uploadDir }));
router.use(createAdminArchiveRouter({ studentClassNames }));
router.use(createAdminSystemRouter());
router.use(createAdminAccountsRouter());
router.use(createAdminExamConfigRouter());
// Saúde do servidor (/api/health, /api/admin/system/health) e a rota de controle do
// launcher (/api/system/control), H3c.
router.use(createSystemHealthRouter());
router.use(createAdminAuditRouter());
router.use(createAdminPrivacyRouter());
router.use(createAdminStudentRecordsRouter());
router.use(createAdminCoursesRouter());
// Rotas novas da fase 3 (ordem_no_createApp do plano), depois do router de cursos, nesta
// ordem: calendário acadêmico (P2), correção do professor (P3-S4a), banco de questões
// (P3-S9a), tarefas com envio de arquivo (P1-b e P1-d), diário de classe (P4-S7),
// relatórios (P4-S9), certificados (P4-S11), importar alunos (P4-S6) e notas (P4-S15),
// pacote de curso (P4-S14), grupos de alunos (P5-S4), pré-visualização como aluno
// (P5-S6a), conversas com os alunos (P5-S7a) e aviso ao responsável (P5-S8).
// test/backend/admin-router-order.test.js confere a ordem e que nenhum caminho dos
// routers novos é engolido por uma rota declarada antes.
router.use(createAdminAcademicRouter());
router.use(createAdminCorrectionsRouter());
router.use(createAdminQuestionBankRouter());
router.use(createAdminAssignmentsRouter());
// Diário de classe (P4-S7): conteúdo de cada aula do dia, na Chamada.
router.use(createAdminDiaryRouter());
// Central de relatórios (P4-S9): catálogo, tela, CSV, XLSX e impressão.
router.use(createAdminReportsRouter());
// Certificados (B16 / P4-S11): lista da turma, emitir, lote, cancelar e documento.
router.use(certificateRoutes.createAdminCertificatesRouter());
// Importar alunos por planilha (C20 / P4-S6): modelo, simular e confirmar.
router.use(createAdminStudentImportRouter({ uploadErrorMessage, isUploadRequestError }));
// Importar notas de uma avaliação por planilha (C21 / P4-S15): lista da turma, simular e
// confirmar, com a mesma conferência e o mesmo registro do lançamento manual.
router.use(createAdminGradeImportRouter({
    uploadErrorMessage,
    isUploadRequestError,
    gradeLaunch: { loadExamQuestions: loadManualExamQuestions, launchExamForClass, previousLaunchAttempts, newLaunchedSubmission },
}));
// Pacote de curso (P4-S14): exportar e importar entre instalações.
router.use(createAdminCoursePackageRouter({ uploadErrorMessage, isUploadRequestError }));
router.use(createAdminGroupsRouter());
router.use(createAdminPreviewRouter());
router.use(createAdminMessagesRouter());
// Aviso ao responsável e registro do contato (fase 3, B19 / P5-S8).
router.use(createAdminGuardiansRouter());

module.exports = router;
