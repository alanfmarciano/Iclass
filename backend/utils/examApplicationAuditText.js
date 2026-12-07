// Textos do registro da aplicação (GET /api/admin/exam-applications/:id/audit-trail) para
// os eventos de prova que utils/gradebook.js não descreve: o "Para quem" (o texto vem de
// examParticipants.js), as ações por aluno do Monitor, o token, o gabarito corrigido, o
// agendamento e a regra da saída da tela escolhida na preparação. Saiu de
// routes/adminExamConfig.js (fase 4, C3: o arquivo estava no teto de linhas da regra R8);
// a rota junta estes textos às linhas do registro (describeAudienceEntries).
const examSchedule = require('./examSchedule.js');
const { MAX_AUTO_RETURNS, focusReturnSecondsOf } = require('./examFocusRules.js');
const { normalizeEmail } = require('./students.js');
// Plural só por utils/plural.js (contrato C11 do G4; C3 ajuste 2: antes montado à mão aqui).
const { plural } = require('./plural.js');

// Regra da saída da tela da prova gravada na preparação (C3): details { focusReturnSeconds }.
const FOCUS_RULE_AUDIT_TYPE = 'exam_application_focus_rule_set';

// Linhas do "Para quem" e das ações por aluno do Monitor no registro da aplicação (o texto
// do "Para quem" vem de examParticipants.js; gradebook.js é da trilha B até a J2 e
// devolveria só 'Evento da prova').
const DESCRIBED_HERE = new Set([
    'exam_application_participants_set',
    'exam_attempt_extra_granted',
    'exam_attempt_collected',
    'exam_attempt_reopened_by_instructor',
    'exam_access_token_revealed',
    'exam_application_token_regenerated',
    'exam_answer_key_corrected',
    'exam_application_scheduled',
    'exam_application_schedule_changed',
    'exam_application_auto_opened',
    'exam_application_auto_finished',
    'exam_application_schedule_missed',
    // Só o encerramento feito pela agenda (reason 'agendamento', ator 'sistema'); o do
    // professor continua com o texto de utils/gradebook.js.
    'exam_application_finished',
    // Regra da saída da tela da prova escolhida na preparação (fase 4, C3).
    FOCUS_RULE_AUDIT_TYPE,
    // Preparação cancelada por uma nova (C3 ajuste 2): gradebook.js mostrava "Evento da
    // prova" com o identificador cru 'exam_application_replaced'.
    'exam_application_replaced',
]);

// A regra da saída da tela em palavras, para o registro da aplicação. Registro sem o campo
// (ou com valor fora da lista) vale o padrão (60 s), como na prova (focusReturnSecondsOf).
function focusRuleText(focusReturnSeconds) {
    const seconds = focusReturnSecondsOf({ focusReturnSeconds });
    if (seconds === 0) return 'se o aluno sair da tela da prova, ela trava até o professor liberar';
    const prazo = seconds > 60 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
    return `se o aluno sair da tela da prova e voltar em até ${prazo}, ela continua sozinha (até ${plural(MAX_AUTO_RETURNS, 'vez', 'vezes')} por tentativa); depois disso, só o professor libera`;
}

function describeMonitorActionAudit(entry, nameByEmail) {
    const details = (entry && entry.details) || {};
    const email = normalizeEmail(entry.studentEmail || details.studentEmail);
    const name = nameByEmail.get(email) || (entry.studentAnonymized ? 'Aluno anonimizado' : email || 'aluno');
    const join = (...parts) => parts.filter(Boolean).join(' · ');
    if (entry.type === 'exam_attempt_collected') {
        const answered = Number(details.answeredCount) || 0;
        return {
            title: `Prova de ${name} recolhida pelo professor`,
            detail: join(plural(answered, 'resposta salva', 'respostas salvas'), details.motivo ? `motivo: ${details.motivo}` : ''),
        };
    }
    if (entry.type === 'exam_attempt_reopened_by_instructor') {
        const minutes = details.minutosRestantes;
        return {
            title: `Prova de ${name} reaberta pelo professor`,
            detail: join(minutes === null || minutes === undefined ? '' : `${minutes} min para terminar`, details.motivo ? `motivo: ${details.motivo}` : ''),
        };
    }
    if (entry.type === 'exam_access_token_revealed') return { title: 'Token da prova mostrado de novo', detail: '' };
    if (entry.type === 'exam_answer_key_corrected') {
        const changed = Number(details.changed) || 0;
        return {
            title: `Gabarito da questão ${details.questionNumber} corrigido: ${details.antes || '—'} → ${details.depois || '—'}`,
            detail: join(
                plural(changed, 'nota mudou', 'notas mudaram', { zero: 'nenhuma nota mudou' }),
                details.notifiedStudents ? plural(details.notifiedStudents, 'aluno avisado', 'alunos avisados') : '',
                details.tirouAnulacao ? 'anulação retirada' : '',
                details.motivo ? `motivo: ${details.motivo}` : '',
            ),
        };
    }
    if (entry.type === 'exam_application_token_regenerated') return { title: 'Token da prova trocado', detail: '' };
    // Agendamento (P3-S12).
    const when = ms => examSchedule.formatWhen(ms) || '—';
    if (entry.type === 'exam_application_scheduled') {
        return { title: 'Prova agendada', detail: examSchedule.describeWindow(details.abreEm, details.fechaEm) };
    }
    if (entry.type === 'exam_application_schedule_changed') {
        if (details.fechamentoCancelado) return { title: 'Fechamento automático retirado', detail: 'a prova não encerra mais sozinha' };
        if (!details.depois) return { title: 'Agendamento cancelado', detail: details.antes ? `era: ${examSchedule.describeWindow(details.antes.abreEm, details.antes.fechaEm)}` : '' };
        return {
            title: 'Agendamento alterado',
            detail: join(details.antes ? `antes: ${examSchedule.describeWindow(details.antes.abreEm, details.antes.fechaEm)}` : '', `agora: ${examSchedule.describeWindow(details.depois.abreEm, details.depois.fechaEm)}`),
        };
    }
    if (entry.type === 'exam_application_auto_opened') {
        const late = Number(details.atrasoSegundos) || 0;
        return {
            title: 'Prova aberta pelo agendamento',
            // formatWhen já diz "20/11 às 08:00" (antes saía "às 20/11 às 08:00").
            detail: late > 60 ? `${Math.round(late / 60)} min depois de ${when(details.abreEm)} (o computador estava desligado)` : `em ${when(details.abreEm)}, no horário marcado`,
        };
    }
    if (entry.type === 'exam_application_auto_finished') {
        const delivered = Number(details.entregues) || 0;
        const deliveredText = `${plural(delivered, 'prova em andamento entregue', 'provas em andamento entregues')} com o que estava salvo`;
        // Encerrada depois do horário de fechar (o computador estava desligado): a hora real (A18).
        const late = Number(details.atrasoSegundos) || 0;
        if (late > 60) {
            return { title: 'Prova encerrada pelo agendamento', detail: `${Math.round(late / 60)} min depois de ${when(details.fechaEfetivaEm || details.fechaEm)} (o computador estava desligado) · ${deliveredText}` };
        }
        // Horário de fechar adiado (tempo a mais ou tempo devolvido de uma queda): a hora em
        // que fechou e a marcada, como o aluno e o log dizem (A18, ajuste 2). O registro
        // antigo, sem adiadoSegundos, calcula pelos dois horários.
        const postponed = Number(details.adiadoSegundos)
            || (Number(details.fechaEfetivaEm) && Number(details.fechaEm) ? Math.round((Number(details.fechaEfetivaEm) - Number(details.fechaEm)) / 1000) : 0);
        if (postponed > 60) {
            return { title: 'Prova encerrada pelo agendamento', detail: `em ${when(details.fechaEfetivaEm)}, ${Math.round(postponed / 60)} min depois de ${when(details.fechaEm)} pelo tempo extra ou pelo tempo em que a prova ficou parada · ${deliveredText}` };
        }
        return { title: 'Prova encerrada pelo agendamento', detail: deliveredText };
    }
    // O encerramento da agenda (finishApplication com o ator 'sistema'): antes o registro
    // dizia "provas em andamento enviadas pelo professor".
    if (entry.type === 'exam_application_finished') {
        if (details.reason !== 'agendamento') return null;
        const submitted = Number(details.submitted) || 0;
        return {
            title: 'Aplicação encerrada no horário marcado',
            detail: submitted > 0
                ? `${plural(submitted, 'prova em andamento enviada', 'provas em andamento enviadas')} pelo agendamento, com o que estava salvo`
                : '',
        };
    }
    if (entry.type === 'exam_application_schedule_missed') {
        return { title: 'Agendamento perdido: a prova não abriu', detail: `o computador estava desligado entre ${when(details.abreEm)} e ${when(details.fechaEm)}` };
    }
    if (entry.type === FOCUS_RULE_AUDIT_TYPE) return { title: 'Regra da saída da tela da prova', detail: focusRuleText(details.focusReturnSeconds) };
    if (entry.type === 'exam_application_replaced') {
        return { title: 'Preparação substituída por uma nova', detail: 'a prova foi preparada de novo antes de começar; esta preparação ficou cancelada' };
    }
    return null;
}

module.exports = {
    DESCRIBED_HERE,
    FOCUS_RULE_AUDIT_TYPE,
    describeMonitorActionAudit,
    focusRuleText,
};
