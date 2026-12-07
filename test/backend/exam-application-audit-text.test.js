// Textos do registro da aplicação (fase 4, C3): o módulo backend/utils/examApplicationAuditText.js
// saiu de routes/adminExamConfig.js (teto de linhas da regra R8) com os mesmos textos e
// ganhou o da regra da saída da tela escolhida na preparação. A rota do registro
// (GET /api/admin/exam-applications/:id/audit) continua conferida em exam-focus-rule,
// exam-schedule e nos testes do Monitor; aqui, as funções sem servidor.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    DESCRIBED_HERE,
    FOCUS_RULE_AUDIT_TYPE,
    describeMonitorActionAudit,
    focusRuleText,
} = require('../../backend/utils/examApplicationAuditText.js');
const { actionLabel, inferAuditCategory } = require('../../backend/utils/audit.js');

const names = new Map([['ana@escola.local', 'Ana Souza']]);

test('[UC-FOCO-016] registro da aplicação: a regra da saída da tela em palavras e os textos que saíram da rota continuam iguais', () => {
    assert.equal(FOCUS_RULE_AUDIT_TYPE, 'exam_application_focus_rule_set');
    assert.ok(DESCRIBED_HERE.has(FOCUS_RULE_AUDIT_TYPE), 'a rota do registro descreve a regra');
    [
        'exam_application_participants_set', 'exam_attempt_extra_granted', 'exam_attempt_collected',
        'exam_attempt_reopened_by_instructor', 'exam_access_token_revealed', 'exam_application_token_regenerated',
        'exam_answer_key_corrected', 'exam_application_scheduled', 'exam_application_schedule_changed',
        'exam_application_auto_opened', 'exam_application_auto_finished', 'exam_application_schedule_missed',
        'exam_application_finished',
    ].forEach(type => assert.ok(DESCRIBED_HERE.has(type), type));
    // A Auditoria mostra o rótulo e põe a ação em Provas.
    assert.equal(actionLabel(FOCUS_RULE_AUDIT_TYPE), 'Regra da saída da tela da prova definida na preparação');
    assert.equal(inferAuditCategory(FOCUS_RULE_AUDIT_TYPE), 'exam');

    // Regra: 0 trava até o professor; os prazos em segundos ou minutos; o limite de voltas.
    assert.equal(focusRuleText(0), 'se o aluno sair da tela da prova, ela trava até o professor liberar');
    assert.equal(focusRuleText(30), 'se o aluno sair da tela da prova e voltar em até 30 s, ela continua sozinha (até 3 vezes por tentativa); depois disso, só o professor libera');
    assert.match(focusRuleText(60), /em até 60 s,/);
    assert.match(focusRuleText(120), /em até 2 min,/);
    // Registro sem o campo ou com valor estranho: o padrão da prova (60 s), nunca "NaN s".
    [undefined, null, '', 45, 'abc'].forEach(value => assert.match(focusRuleText(value), /em até 60 s,/, String(value)));
    assert.deepEqual(describeMonitorActionAudit({ type: FOCUS_RULE_AUDIT_TYPE, details: { focusReturnSeconds: 0 } }, names), {
        title: 'Regra da saída da tela da prova',
        detail: 'se o aluno sair da tela da prova, ela trava até o professor liberar',
    });

    // Textos que vieram da rota, sem mudança.
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_attempt_collected', studentEmail: 'ana@escola.local', details: { answeredCount: 1, motivo: 'passou mal' } }, names), {
        title: 'Prova de Ana Souza recolhida pelo professor',
        detail: '1 resposta salva · motivo: passou mal',
    });
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_attempt_reopened_by_instructor', details: { studentEmail: 'ANA@escola.local', minutosRestantes: 12 } }, names), {
        title: 'Prova de Ana Souza reaberta pelo professor',
        detail: '12 min para terminar',
    });
    assert.equal(describeMonitorActionAudit({ type: 'exam_attempt_collected', studentAnonymized: true, details: {} }, names).title, 'Prova de Aluno anonimizado recolhida pelo professor');
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_access_token_revealed', details: {} }, names), { title: 'Token da prova mostrado de novo', detail: '' });
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_answer_key_corrected', details: { questionNumber: 3, antes: 'A', depois: 'C', changed: 2, notifiedStudents: 1 } }, names), {
        title: 'Gabarito da questão 3 corrigido: A → C',
        detail: '2 notas mudaram · 1 aluno avisado',
    });
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_application_schedule_changed', details: { fechamentoCancelado: true } }, names), {
        title: 'Fechamento automático retirado',
        detail: 'a prova não encerra mais sozinha',
    });
    assert.equal(describeMonitorActionAudit({ type: 'exam_application_auto_finished', details: { entregues: 2 } }, names).detail, '2 provas em andamento entregues com o que estava salvo');
    // Plural por utils/plural.js (C3 ajuste 2, contrato C11): singular, zero e milhar.
    assert.equal(describeMonitorActionAudit({ type: 'exam_application_auto_finished', details: { entregues: 1 } }, names).detail, '1 prova em andamento entregue com o que estava salvo');
    assert.equal(describeMonitorActionAudit({ type: 'exam_answer_key_corrected', details: { questionNumber: 1, changed: 0 } }, names).detail, 'nenhuma nota mudou');
    assert.equal(describeMonitorActionAudit({ type: 'exam_answer_key_corrected', details: { questionNumber: 1, changed: 1, notifiedStudents: 1234 } }, names).detail, '1 nota mudou · 1.234 alunos avisados');
    assert.equal(describeMonitorActionAudit({ type: 'exam_attempt_collected', details: { answeredCount: 0 } }, names).detail, '0 respostas salvas');
    assert.equal(describeMonitorActionAudit({ type: 'exam_application_finished', details: { reason: 'agendamento', submitted: 1 } }, names).detail, '1 prova em andamento enviada pelo agendamento, com o que estava salvo');
    // O encerramento pelo professor continua com o texto de gradebook.js.
    assert.equal(describeMonitorActionAudit({ type: 'exam_application_finished', details: { reason: 'professor' } }, names), null);
    assert.equal(describeMonitorActionAudit({ type: 'exam_application_finished', details: { reason: 'agendamento', submitted: 0 } }, names).title, 'Aplicação encerrada no horário marcado');
    assert.equal(describeMonitorActionAudit({ type: 'outro_evento', details: {} }, names), null);
    // Preparação substituída (C3 ajuste 2): antes "Evento da prova" com o identificador cru.
    assert.ok(DESCRIBED_HERE.has('exam_application_replaced'));
    assert.deepEqual(describeMonitorActionAudit({ type: 'exam_application_replaced', details: { reason: 'nova_preparacao' } }, names), {
        title: 'Preparação substituída por uma nova',
        detail: 'a prova foi preparada de novo antes de começar; esta preparação ficou cancelada',
    });
});
