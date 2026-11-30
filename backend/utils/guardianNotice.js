// ---------------------------------------------------------------------------
// Aviso ao responsável e registro do contato (fase 3, B19 / P5-S8, FUN-11; D1 a D5 do P5).
//
// O IClass não manda nada sozinho e não usa a internet (D1): este módulo monta no servidor
// a mensagem pronta (faltas, acompanhamento com frequência e notas publicadas ou
// convocação para reunião) que o professor copia, imprime como bilhete ou, se a escola
// deixar (settings.comunicacao.linksExternos), abre no WhatsApp, no e-mail ou no telefone
// do próprio aparelho. Todo contato feito fica em guardianContacts (D4).
//
// Contas (contrato C5 do P5): faltas por dia pelo registro que vale no dia
// (gradebook.classAttendanceByEmail, que usa attendance.dedupeByDate, o mesmo do boletim e
// do relatório de frequência) e aulasCountsAsFalta (a justificada abonada não conta);
// frequência por computeAttendanceStats; notas, média e situação só pelo buildStudentReport
// (C6 do P4, studentReport.js), com withGrades da conta (o Professor auxiliar não lê nota).
// Nenhuma conta nova de nota ou de frequência aqui.
//
// Formato de guardianContacts (modelo_de_dados do P5; append, missing 'keep'):
// { id: 'gc_<ms>_<6 hex>', schemaVersion: 1, studentEmail (minúsculo), studentId | null,
//   courseId, studentClass, motivo: 'faltas' | 'boletim' | 'reuniao' | 'outro',
//   canal: 'whatsapp' | 'telefone' | 'email' | 'impresso' | 'pessoalmente' | 'outro',
//   periodo: { de, ate } ('AAAA-MM-DD'), resumo: { faltasNoPeriodo, aulasNoPeriodo,
//   frequenciaPct, disciplinasComFalta: [nome] } (calculado aqui, nunca o do cliente),
//   responsavel: { nome, parentesco } (cópia; sem telefone nem e-mail),
//   autorizadoPeloAluno?: true (aluno maior de idade, D5), corrige?: id de outro contato
//   do mesmo aluno, observacao (0 a 500), lote?: id do lote (comunicado em lote),
//   registradoPor, registradoEm (ms) }.
// O texto da mensagem não é guardado (D3/D4: números, não o texto). A linha nunca muda:
// engano se corrige com um contato novo que aponta o anterior em 'corrige'. Leitura
// tolerante (campo ausente vale o padrão, sem reescrever; nenhuma migração).
//
// Ciclo de vida do aluno: handler 'guardianContacts' em utils/studentDataHandlers.js
// (troca de e-mail, anonimizar, apagar de vez, mesclar, religar, contar e Meus dados).
//
// Comunicado em lote e relatório (B20 / P5-S9, D6 do P5): o comunicado impresso da turma
// usa o aviso da turma (buildClassGuardianNotices, com o mínimo de faltas) e o "Marcar
// como entregues" grava pelo lote (recordGuardianContactsBatch); o relatório
// 'responsaveis-a-avisar' entra no motor do P4 (registerReport, no fim deste arquivo).
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const attendanceUtil = require('./attendance.js');
const { ageOn, ADULT_AGE } = require('./birthDate.js');
const { classAttendanceByEmail } = require('./gradebook.js');
const settingsUtil = require('./settings.js');
const { normalizeEmail, displayName, isValidEmail, isValidPhone, studentInClass, isClosedStudentStatus, isAnonymizedStudent } = require('./students.js');
const { publicStudentEmail } = require('./studentIdentity.js');
const { registerStudentDataHandler, relinkRecordsByEmail, mergeOwnedRecords } = require('./studentDataHandlers.js');

const SCHEMA_VERSION = 1;
const NOTICE_REASONS = Object.freeze(['faltas', 'boletim', 'reuniao']);
const CONTACT_REASONS = Object.freeze(['faltas', 'boletim', 'reuniao', 'outro']);
const CHANNELS = Object.freeze(['whatsapp', 'telefone', 'email', 'impresso', 'pessoalmente', 'outro']);
const BATCH_CHANNELS = Object.freeze(['impresso', 'pessoalmente']);
const REASON_LABELS = Object.freeze({ faltas: 'Faltas', boletim: 'Acompanhamento (frequência e notas)', reuniao: 'Reunião de pais e responsáveis', outro: 'Outro assunto' });
const CHANNEL_LABELS = Object.freeze({ whatsapp: 'WhatsApp', telefone: 'Telefone', email: 'E-mail', impresso: 'Bilhete impresso', pessoalmente: 'Pessoalmente', outro: 'Outro' });
const LIMITS = Object.freeze({
    observacaoMax: 500,
    periodMaxDays: 400,
    batchMax: 200,
    classMax: 200,
    meetingPlaceMax: 120,
    lastContacts: 3,
});
const CONTACT_ID_PATTERN = /^gc_\d{1,16}_[0-9a-f]{6,12}$/;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CONSENT_REQUIRED = 'Marque que o aluno autorizou o contato.';

// ------------------------------------------------------------ pequenas ajudas
function list(value) {
    return Array.isArray(value) ? value : [];
}

function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function msOrNull(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function cleanLine(value, max = 200) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// Observação do contato: quebras de linha viram espaço (cabe numa célula), sem caracteres
// de controle, até 500 caracteres.
function cleanObservation(value) {
    return cleanLine(value, LIMITS.observacaoMax);
}

function failure(status, error, extra = {}) {
    return { ok: false, status, error, ...extra };
}

function validYmd(value) {
    const match = YMD.exec(String(value || ''));
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}

function dayNumber(ymd) {
    const match = YMD.exec(ymd);
    return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

// '2026-11-12' -> '12/11/2026'.
function brDate(ymd) {
    const match = YMD.exec(String(ymd || ''));
    return match ? `${match[3]}/${match[2]}/${match[1]}` : String(ymd || '');
}

function plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
}

function joinWithE(parts) {
    if (parts.length <= 1) return parts.join('');
    return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
}

function gradeText(value) {
    const number = Number(value);
    if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return '';
    return (Math.round(number * 10) / 10).toFixed(1).replace('.', ',');
}

function newContactId(memory, now) {
    const taken = new Set(list(memory && memory.guardianContacts).map(item => isObject(item) ? String(item.id) : ''));
    for (let attempt = 0; attempt < 20; attempt++) {
        const id = `gc_${now}_${crypto.randomBytes(3).toString('hex')}`;
        if (!taken.has(id)) return id;
    }
    return `gc_${now}_${crypto.randomBytes(6).toString('hex')}`;
}

function newBatchId(now) {
    return `gcl_${now}_${crypto.randomBytes(3).toString('hex')}`;
}

// ------------------------------------------------------------ período
// { de, ate } do pedido: datas válidas 'AAAA-MM-DD', 'de' não depois de 'ate' e no máximo
// 400 dias. Sem as duas, hoje (no fuso da escola); só uma, a outra é igual a ela.
// Devolve { ok: true, de, ate } ou a recusa 400 com field.
function resolvePeriod({ de, ate } = {}, today = settingsUtil.today()) {
    const from = typeof de === 'string' ? de.trim() : '';
    const to = typeof ate === 'string' ? ate.trim() : '';
    if (from && !validYmd(from)) return failure(400, 'Data inicial inválida. Use dia, mês e ano.', { field: 'de' });
    if (to && !validYmd(to)) return failure(400, 'Data final inválida. Use dia, mês e ano.', { field: 'ate' });
    const start = from || to || today;
    const end = to || from || today;
    if (start > end) return failure(400, 'A data inicial é depois da data final.', { field: 'de' });
    if (dayNumber(end) - dayNumber(start) + 1 > LIMITS.periodMaxDays) {
        return failure(400, `O período pode ter no máximo ${LIMITS.periodMaxDays} dias.`, { field: 'ate' });
    }
    return { ok: true, de: start, ate: end };
}

// Dados da reunião (motivo 'reuniao'): data, hora e local digitados; o que faltar fica
// marcado no texto ('[data]') para o professor completar antes de mandar.
function resolveMeeting({ data, hora, local } = {}) {
    const day = typeof data === 'string' ? data.trim() : '';
    const time = typeof hora === 'string' ? hora.trim() : '';
    if (day && !validYmd(day)) return failure(400, 'Data da reunião inválida. Use dia, mês e ano.', { field: 'reuniaoData' });
    if (time && !HHMM.test(time)) return failure(400, 'Hora da reunião inválida. Use horas e minutos (19:00).', { field: 'reuniaoHora' });
    return { ok: true, data: day, hora: time, local: cleanLine(local, LIMITS.meetingPlaceMax) };
}

// ------------------------------------------------------------ responsável e idade
// Contato do responsável no cadastro (guardian; o telefone antigo em guardianPhone vale
// quando guardian.phone falta).
function guardianContactOf(student) {
    const guardian = isObject(student && student.guardian) ? student.guardian : {};
    const phone = (typeof guardian.phone === 'string' && guardian.phone.trim())
        || (typeof (student && student.guardianPhone) === 'string' ? student.guardianPhone.trim() : '');
    const email = typeof guardian.email === 'string' ? guardian.email.trim() : '';
    const phoneOk = !!phone && isValidPhone(phone);
    const emailOk = !!email && isValidEmail(email);
    return {
        nome: cleanLine(guardian.name, 120),
        parentesco: cleanLine(guardian.parentesco, 60),
        telefone: phoneOk ? phone : '',
        email: emailOk ? email.toLowerCase() : '',
        temContato: phoneOk || emailOk,
    };
}

// Idade em anos completos hoje (null sem data de nascimento válida). Maior de idade só
// com a data conhecida (D5: sem data, o aviso trata como menor).
function studentAge(student, today = settingsUtil.today()) {
    return ageOn(student && student.birthDate, today);
}

function isAdultStudent(student, today = settingsUtil.today()) {
    const age = studentAge(student, today);
    return age !== null && age >= ADULT_AGE;
}

// ------------------------------------------------------------ links (D1)
// Número para o wa.me: só dígitos, com o 55 do Brasil. Com DDD (10 ou 11 dígitos) ganha o
// 55; já com 55 (12 ou 13) fica; sem DDD (8 ou 9) não dá para montar o link.
function whatsappNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) return `55${digits}`;
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return digits;
    return '';
}

function phoneLink(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    const full = whatsappNumber(phone);
    return full ? `tel:+${full}` : `tel:${digits}`;
}

// Links que abrem o aplicativo do aparelho de quem clica (o servidor não acessa nada).
// Só com settings.comunicacao.linksExternos ligado; cada um só com o contato que serve.
function contactLinks(responsavel, { texto, assunto }, enabled) {
    if (!enabled || !responsavel) return {};
    const out = {};
    const number = whatsappNumber(responsavel.telefone);
    if (number) out.whatsapp = `https://wa.me/${number}?text=${encodeURIComponent(texto || '')}`;
    if (responsavel.email) out.email = `mailto:${encodeURIComponent(responsavel.email).replace(/%40/g, '@')}?subject=${encodeURIComponent(assunto || '')}&body=${encodeURIComponent(texto || '')}`;
    const tel = phoneLink(responsavel.telefone);
    if (tel) out.telefone = tel;
    return out;
}

function externalLinksEnabled() {
    return settingsUtil.getSettings().comunicacao.linksExternos === true;
}

// ------------------------------------------------------------ faltas e frequência
function disciplineNames(course) {
    const out = new Map();
    list(course && course.disciplinas).forEach(item => {
        if (item && item.id) out.set(String(item.id), cleanLine(item.nome, 120) || String(item.id));
    });
    return out;
}

function inPeriod(record, de, ate) {
    const date = String((record && record.date) || '');
    return YMD.test(date) && date >= de && date <= ate;
}

// Faltas e frequência do aluno: records são os do aluno na turma, um por dia (o registro
// que vale no dia, classAttendanceByEmail). Devolve as faltas do período por dia e aula,
// as contas do período e a frequência geral até o fim do período (as aulas lançadas até
// 'ate', a mesma conta do boletim; a mensagem diz "até <ate>", e aula lançada depois não
// entra).
function attendanceSummary(records, { de, ate, course }) {
    const names = disciplineNames(course);
    const nameOf = id => (id ? (names.get(String(id)) || String(id)) : '');
    const rows = list(records).filter(record => !attendanceUtil.isIgnoredNonSchoolRecord(record)
        && !(YMD.test(String((record && record.date) || '')) && String(record.date) > ate));
    const period = rows.filter(record => inPeriod(record, de, ate))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const faltas = [];
    period.forEach(record => {
        const just = isObject(record.justificativa) ? record.justificativa : null;
        const all = attendanceUtil.recordAulas(record)
        const aulas = all
            .filter(aula => attendanceUtil.aulaCountsAsFalta(aula, just))
            .map(aula => ({
                ordem: Number(aula.ordem) || 1,
                disciplinaId: String(aula.disciplinaId || ''),
                disciplina: nameOf(aula.disciplinaId),
                justificada: String(aula.status || '').toLowerCase() === 'justificada',
            }))
            .sort((a, b) => a.ordem - b.ordem);
        if (aulas.length) faltas.push({ data: record.date, aulas, aulasNoDia: all.length });
    });
    const periodStats = attendanceUtil.computeAttendanceStats(period);
    const allStats = attendanceUtil.computeAttendanceStats(rows);
    const disciplinasComFalta = [...new Set(faltas.flatMap(dia => dia.aulas.map(aula => aula.disciplina).filter(Boolean)))];
    const porDisciplina = Object.entries(allStats.porDisciplina)
        .map(([id, value]) => ({ id, nome: nameOf(id) || 'Sem disciplina', frequencia: value.frequencia, faltas: value.faltas, total: value.total }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return {
        faltas,
        resumo: {
            faltasNoPeriodo: periodStats.faltasContam,
            aulasNoPeriodo: periodStats.totalAulas,
            frequenciaPct: allStats.frequenciaGeral,
            disciplinasComFalta,
        },
        frequencia: {
            geralPct: allStats.frequenciaGeral,
            presentes: allStats.presentes,
            faltas: allStats.faltasContam,
            totalAulas: allStats.totalAulas,
            noPeriodoPct: periodStats.frequenciaGeral,
            porDisciplina,
        },
    };
}

// ------------------------------------------------------------ notas (só pelo boletim)
function reportGrades(memory, student, { cls, withGrades }) {
    const { buildStudentReport } = require('./studentReport.js');
    const built = buildStudentReport(memory, { student, courseId: cls.courseId, studentClass: cls.name, withGrades });
    if (!built.ok || !built.report) return { notas: [], mediaFinal: null, situacao: null, situacaoRotulo: '', mencao: null };
    const report = built.report;
    const notas = [];
    list(report.modules).forEach(module => list(module && module.exams).forEach(exam => {
        if (!exam || exam.arquivada || exam.grade === null || exam.grade === undefined) return;
        notas.push({
            modulo: module.id === '__outras__' ? '' : cleanLine(module.name, 160),
            avaliacao: cleanLine(exam.title, 200) || 'Avaliação',
            nota: exam.grade,
            notaTexto: gradeText(exam.grade),
            foraDaMedia: exam.fora === true || exam.foraDaMedia === true,
        });
    }));
    return {
        notas,
        mediaFinal: report.mediaFinal === undefined ? report.overallAverage : report.mediaFinal,
        situacao: report.situacao || null,
        situacaoRotulo: report.situacaoRotulo || '',
        mencao: report.mencao || null,
    };
}

// ------------------------------------------------------------ texto pronto (D3)
function greeting(responsavel) {
    return responsavel && responsavel.nome ? `Olá, ${responsavel.nome}.` : 'Olá.';
}

// "da Escola Modelo", "do Instituto Técnico": o artigo vem da primeira palavra do nome;
// nome que não começa por uma palavra conhecida vira "da escola <nome>" (nunca "da
// Instituto").
const FEMININE_SCHOOL_HEADS = new Set(['escola', 'faculdade', 'universidade', 'etec', 'fatec', 'fundacao', 'academia', 'unidade', 'associacao', 'cooperativa', 'creche', 'organizacao', 'secretaria']);
const MASCULINE_SCHOOL_HEADS = new Set(['instituto', 'colegio', 'centro', 'senai', 'senac', 'sesi', 'sesc', 'liceu', 'ginasio', 'educandario', 'nucleo', 'campus', 'polo', 'curso', 'cefet', 'if', 'externato', 'internato', 'conservatorio', 'seminario', 'grupo', 'complexo', 'espaco', 'sistema', 'projeto', 'programa']);
function schoolWithArticle(escola) {
    const head = String(escola || '').trim().split(/[\s,.;:()-]+/)[0] || '';
    const key = head.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (FEMININE_SCHOOL_HEADS.has(key)) return `da ${escola}`;
    if (MASCULINE_SCHOOL_HEADS.has(key)) return `do ${escola}`;
    return `da escola ${escola}`;
}

function signature({ autor, escola }) {
    if (autor && escola) return `Aqui é ${autor}, ${schoolWithArticle(escola)}.`;
    if (autor) return `Aqui é ${autor}.`;
    if (escola) return `Aqui é ${schoolWithArticle(escola)}.`;
    return '';
}

function lessonText(aula) {
    const base = `${aula.ordem}ª aula`;
    return aula.disciplina ? `${base} (${aula.disciplina})` : base;
}

// As faltas de um dia: todas as aulas do dia viram "as 4 aulas (Redes e Programação)";
// algumas, a lista "1ª aula (Redes) e 3ª aula (Programação)".
function dayLessonsText(dia) {
    const aulas = list(dia.aulas);
    if (aulas.length > 1 && aulas.length === dia.aulasNoDia) {
        const subjects = [...new Set(aulas.map(aula => aula.disciplina).filter(Boolean))];
        return `as ${aulas.length} aulas${subjects.length ? ` (${joinWithE(subjects)})` : ''}`;
    }
    return joinWithE(aulas.map(lessonText));
}

function whenText(de, ate) {
    return de === ate ? `no dia ${brDate(de)}` : `no período de ${brDate(de)} a ${brDate(ate)}`;
}

function absenceText(ctx) {
    const { aluno, turma, de, ate, faltas, resumo } = ctx;
    const lines = [greeting(ctx.responsavel), signature(ctx)].filter(Boolean);
    if (!faltas.length) {
        lines.push(`Informamos que ${aluno}, da turma ${turma}, não teve faltas registradas ${whenText(de, ate)}.`);
    } else if (de === ate) {
        const aulas = faltas[0].aulas;
        const allDay = aulas.length === 1 && !aulas[0].disciplina && aulas[0].ordem === 1;
        lines.push(allDay
            ? `Informamos que ${aluno}, da turma ${turma}, faltou à aula ${whenText(de, ate)}.`
            : `Informamos que ${aluno}, da turma ${turma}, faltou ${whenText(de, ate)}: ${dayLessonsText(faltas[0])}.`);
    } else {
        lines.push(`Informamos que ${aluno}, da turma ${turma}, teve ${plural(resumo.faltasNoPeriodo, 'falta', 'faltas')} ${whenText(de, ate)}:`);
        faltas.forEach(dia => lines.push(`- ${brDate(dia.data)}: ${dayLessonsText(dia)}`));
    }
    if (resumo.frequenciaPct !== null && resumo.frequenciaPct !== undefined) {
        // A frequência é contada até o fim do período: de um período que já passou, o texto
        // diz até quando.
        lines.push(ctx.today && ate < ctx.today
            ? `A frequência geral até ${brDate(ate)} era de ${resumo.frequenciaPct}%.`
            : `A frequência geral está em ${resumo.frequenciaPct}%.`);
    }
    if (faltas.length) lines.push('Se houver justificativa (atestado ou declaração), por favor envie à escola.');
    return lines.join('\n');
}

function reportText(ctx) {
    const { aluno, turma, curso, ate, frequencia, grades, withGrades } = ctx;
    const lines = [greeting(ctx.responsavel), signature(ctx)].filter(Boolean);
    lines.push(`Segue o acompanhamento de ${aluno}, da turma ${turma}${curso ? ` (${curso})` : ''}, até ${brDate(ate)}:`);
    if (frequencia.geralPct === null || frequencia.geralPct === undefined) lines.push('Frequência: ainda não há aulas lançadas.');
    else lines.push(`Frequência geral: ${frequencia.geralPct}% (${plural(frequencia.faltas, 'falta', 'faltas')} em ${plural(frequencia.totalAulas, 'aula registrada', 'aulas registradas')}).`);
    const disciplinas = frequencia.porDisciplina.filter(item => item.id && item.frequencia !== null && item.frequencia !== undefined);
    if (disciplinas.length > 1 || (disciplinas.length === 1 && frequencia.porDisciplina.length > 1)) {
        lines.push(`Por disciplina: ${disciplinas.map(item => `${item.nome} ${item.frequencia}%`).join('; ')}.`);
    }
    if (withGrades) {
        if (!grades.notas.length) {
            lines.push('Ainda não há notas publicadas.');
        } else {
            lines.push('Notas publicadas:');
            grades.notas.forEach(nota => lines.push(`- ${nota.avaliacao}${nota.modulo ? ` (${nota.modulo})` : ''}: ${nota.notaTexto}${nota.foraDaMedia ? ' (não conta na média)' : ''}`));
            const media = gradeText(grades.mediaFinal);
            const parts = [];
            if (media) parts.push(`Média: ${media}.`);
            if (grades.situacaoRotulo) parts.push(`Situação: ${grades.situacaoRotulo}.`);
            if (parts.length) lines.push(parts.join(' '));
        }
    }
    lines.push('Estamos à disposição para conversar.');
    return lines.join('\n');
}

function meetingText(ctx) {
    const { aluno, turma, curso, reuniao } = ctx;
    const lines = [greeting(ctx.responsavel), signature(ctx)].filter(Boolean);
    const data = reuniao.data ? brDate(reuniao.data) : '[data]';
    const hora = reuniao.hora || '[hora]';
    const local = reuniao.local || '[local]';
    lines.push(`Convidamos você para a reunião de pais e responsáveis da turma ${turma}${curso ? ` (${curso})` : ''}, no dia ${data} às ${hora}, em ${local}.`);
    lines.push(`Sua presença é importante para acompanharmos ${aluno}.`);
    return lines.join('\n');
}

function subjectFor(motivo, { aluno, turma }) {
    if (motivo === 'boletim') return `Acompanhamento de ${aluno}`;
    if (motivo === 'reuniao') return `Reunião de pais e responsáveis - turma ${turma}`;
    return `Faltas de ${aluno}`;
}

// ------------------------------------------------------------ contatos (leitura)
function readContact(row) {
    const periodo = isObject(row.periodo) ? row.periodo : {};
    const resumo = isObject(row.resumo) ? row.resumo : {};
    const responsavel = isObject(row.responsavel) ? row.responsavel : {};
    const number = value => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null);
    return {
        id: String(row.id || ''),
        studentEmail: normalizeEmail(row.studentEmail),
        studentId: typeof row.studentId === 'string' && row.studentId ? row.studentId : null,
        courseId: String(row.courseId || ''),
        studentClass: String(row.studentClass || ''),
        motivo: CONTACT_REASONS.includes(row.motivo) ? row.motivo : 'outro',
        canal: CHANNELS.includes(row.canal) ? row.canal : 'outro',
        periodo: { de: YMD.test(String(periodo.de || '')) ? periodo.de : '', ate: YMD.test(String(periodo.ate || '')) ? periodo.ate : '' },
        resumo: {
            faltasNoPeriodo: number(resumo.faltasNoPeriodo) ?? 0,
            aulasNoPeriodo: number(resumo.aulasNoPeriodo) ?? 0,
            frequenciaPct: number(resumo.frequenciaPct),
            disciplinasComFalta: list(resumo.disciplinasComFalta).filter(item => typeof item === 'string'),
        },
        responsavel: { nome: cleanLine(responsavel.nome, 120), parentesco: cleanLine(responsavel.parentesco, 60) },
        autorizadoPeloAluno: row.autorizadoPeloAluno === true,
        corrige: typeof row.corrige === 'string' && row.corrige ? row.corrige : null,
        observacao: typeof row.observacao === 'string' ? row.observacao : '',
        lote: typeof row.lote === 'string' && row.lote ? row.lote : null,
        registradoPor: normalizeEmail(row.registradoPor),
        registradoEm: msOrNull(row.registradoEm) ?? 0,
    };
}

function contactList(memory) {
    return list(memory && memory.guardianContacts).filter(isObject);
}

function adminName(memory, email) {
    const mail = normalizeEmail(email);
    const account = list(memory && memory.admins).find(item => item && normalizeEmail(item.email) === mail);
    return (account && cleanLine(account.name, 120)) || '';
}

// O contato como a tela mostra (com os rótulos em português e o nome de quem registrou).
function contactView(memory, row) {
    const read = readContact(row);
    const student = list(memory && memory.students).find(item => item && normalizeEmail(item.email) === read.studentEmail);
    return {
        ...read,
        aluno: student ? displayName(student) : '',
        motivoTexto: REASON_LABELS[read.motivo],
        canalTexto: CHANNEL_LABELS[read.canal],
        registradoPorNome: adminName(memory, read.registradoPor) || read.registradoPor,
    };
}

// Contatos do aluno (pelo e-mail de agora) numa turma, do mais novo para o mais antigo.
function studentContacts(memory, email, { courseId, studentClass } = {}) {
    const mail = normalizeEmail(email);
    return contactList(memory)
        .filter(row => normalizeEmail(row.studentEmail) === mail
            && (!courseId || String(row.courseId || '') === String(courseId))
            && (!studentClass || String(row.studentClass || '') === String(studentClass)))
        .sort((a, b) => (msOrNull(b.registradoEm) ?? 0) - (msOrNull(a.registradoEm) ?? 0));
}

// Ids dos contatos que um registro mais novo corrigiu (D4: o engano não se apaga, mas
// deixa de valer; vale a correção, com o canal e o motivo dela).
function correctedContactIds(memory) {
    const ids = new Set();
    contactList(memory).forEach(row => {
        if (typeof row.corrige === 'string' && row.corrige) ids.add(row.corrige);
    });
    return ids;
}

// O contato mais recente do mesmo motivo cujo período cruza o pedido (a Chamada mostra
// "avisado" ao lado de quem faltou). Só conta o contato sobre o mesmo assunto: um
// boletim ou uma convocação para reunião não diz ao responsável que o aluno faltou.
// Contato corrigido por outro não conta: a correção para "outro assunto" tira o
// "avisado"; a que só troca o canal continua marcando (pela própria correção).
function lastContactInPeriod(memory, email, { courseId, studentClass, de, ate, motivo = null }) {
    const corrected = correctedContactIds(memory);
    const found = studentContacts(memory, email, { courseId, studentClass }).find(row => {
        if (corrected.has(String(row.id || ''))) return false;
        const read = readContact(row);
        if (motivo && read.motivo !== motivo) return false;
        if (!read.periodo.de || !read.periodo.ate) return false;
        return read.periodo.de <= ate && read.periodo.ate >= de;
    });
    if (!found) return null;
    const read = readContact(found);
    return { id: read.id, registradoEm: read.registradoEm, canal: read.canal, canalTexto: CHANNEL_LABELS[read.canal], motivo: read.motivo };
}

// ------------------------------------------------------------ o aviso
function schoolName(memory, courseId) {
    try {
        const { reportIdentity } = require('./studentReport.js');
        const identity = reportIdentity(memory, courseId);
        return { identidade: identity, escola: cleanLine(identity.schoolName || identity.displayName, 160) };
    } catch (error) {
        return { identidade: null, escola: '' };
    }
}

// Aviso de um aluno numa turma. options: { cls, course, motivo, de, ate, autor (nome de
// quem vai mandar), withGrades, linksExternos, reuniao, attendanceIndex (o de
// classAttendanceByEmail da turma, para o aviso da turma não refazer a conta), today,
// withHistory (os 3 últimos contatos) }.
function buildGuardianNotice(memory, student, options = {}) {
    const { cls, course = null, motivo = 'faltas', de, ate, autor = '', withGrades = true, reuniao = {}, today = settingsUtil.today() } = options;
    const linksExternos = options.linksExternos === undefined ? externalLinksEnabled() : options.linksExternos === true;
    const email = normalizeEmail(student && student.email);
    const index = options.attendanceIndex || classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
    const own = index.get(email) || { records: [] };
    const attendance = attendanceSummary(own.records, { de, ate, course });
    const responsavel = guardianContactOf(student);
    const age = studentAge(student, today);
    const maiorDeIdade = age !== null && age >= ADULT_AGE;
    const aluno = displayName(student) || 'o aluno';
    const curso = cleanLine((course && course.name) || '', 160);
    const { identidade, escola } = schoolName(memory, cls.courseId);
    const grades = motivo === 'boletim' && withGrades
        ? reportGrades(memory, student, { cls, withGrades })
        : { notas: [], mediaFinal: null, situacao: null, situacaoRotulo: '', mencao: null };
    const ctx = {
        aluno,
        turma: cls.name,
        curso,
        de,
        ate,
        autor: cleanLine(autor, 120),
        escola,
        responsavel,
        faltas: attendance.faltas,
        resumo: attendance.resumo,
        frequencia: attendance.frequencia,
        grades,
        withGrades,
        reuniao,
        today,
    };
    const texto = motivo === 'boletim' ? reportText(ctx) : motivo === 'reuniao' ? meetingText(ctx) : absenceText(ctx);
    const assunto = subjectFor(motivo, ctx);
    const avisos = [];
    if (maiorDeIdade) avisos.push('maior_de_idade');
    if (!responsavel.temContato) avisos.push('sem_contato');
    if (age === null) avisos.push('sem_data_nascimento');
    if (isClosedStudentStatus(student && student.status)) avisos.push('cadastro_encerrado');
    if (motivo === 'boletim' && !withGrades) avisos.push('notas_ocultas');
    const notice = {
        aluno: {
            email,
            emailExibido: publicStudentEmail(student),
            studentId: typeof student.id === 'string' && student.id ? student.id : null,
            nomeExibido: aluno,
            matricula: cleanLine(student.matricula, 60),
            maiorDeIdade,
            idade: age,
            situacao: cleanLine(student.status, 60) || 'Ativo',
        },
        turma: { courseId: String(cls.courseId || ''), studentClass: cls.name, curso },
        responsavel,
        motivo,
        motivoTexto: REASON_LABELS[motivo],
        periodo: { de, ate },
        faltas: attendance.faltas,
        resumo: attendance.resumo,
        frequencia: attendance.frequencia,
        notas: grades.notas,
        mediaFinal: grades.mediaFinal,
        situacaoRotulo: grades.situacaoRotulo,
        notasVisiveis: withGrades,
        texto,
        assunto,
        linksExternos,
        links: contactLinks(responsavel, { texto, assunto }, linksExternos),
        avisos,
        ultimoContatoNoPeriodo: lastContactInPeriod(memory, email, { courseId: cls.courseId, studentClass: cls.name, de, ate, motivo }),
        identidade,
        fuso: settingsUtil.getSettings().timezone,
    };
    if (motivo === 'reuniao') notice.reuniao = { data: reuniao.data || '', hora: reuniao.hora || '', local: reuniao.local || '' };
    if (options.withHistory) {
        notice.ultimosContatos = studentContacts(memory, email, { courseId: cls.courseId, studentClass: cls.name })
            .slice(0, LIMITS.lastContacts)
            .map(row => contactView(memory, row));
    }
    return notice;
}

// Alunos da turma que entram no aviso da turma: matriculados, ativos e não anonimizados,
// já filtrados pelo escopo da conta (quem chama passa a lista).
function classNoticeStudents(students, cls) {
    return list(students).filter(student => student && student.email
        && studentInClass(student, cls.name, cls.courseId)
        && !isClosedStudentStatus(student.status)
        && !isAnonymizedStudent(student));
}

// O aluno entra na lista de quem faltou: alguma falta no período e, com o mínimo
// (minFaltas, o filtro 'Faltas no período' do relatório e do comunicado), pelo menos
// esse número de faltas (aulas). A conta é a do aviso (o registro que vale no dia).
function meetsAbsenceMinimum(summary, minFaltas = 1) {
    const min = Number.isInteger(minFaltas) && minFaltas > 1 ? minFaltas : 1;
    if (!summary || !list(summary.faltas).length) return false;
    return min === 1 || (Number(summary.resumo && summary.resumo.faltasNoPeriodo) || 0) >= min;
}

// Aviso da turma: options como buildGuardianNotice e { students (no escopo; com o grupo,
// só os membros), somente: 'faltosos' | 'todos', minFaltas (com 'faltosos'; padrão 1),
// maiores (incluir os maiores de idade) }. Devolve { ok, avisos, resumo } ou a recusa 400
// too_many_students acima de 200 alunos.
function buildClassGuardianNotices(memory, options = {}) {
    const { cls, students, somente = 'faltosos', maiores = false, minFaltas = 1 } = options;
    const today = options.today || settingsUtil.today();
    const attendanceIndex = classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
    const linksExternos = externalLinksEnabled();
    const candidates = classNoticeStudents(students, cls)
        .sort((a, b) => (displayName(a) || '').localeCompare(displayName(b) || '', 'pt-BR', { sensitivity: 'base' }));
    const notices = [];
    let adultsLeftOut = 0;
    let adults = 0;
    for (const student of candidates) {
        const adult = isAdultStudent(student, today);
        // Só quem faltou: a conta da falta é a mesma do aviso (o registro que vale no dia).
        const own = attendanceIndex.get(normalizeEmail(student.email)) || { records: [] };
        if (somente === 'faltosos') {
            const summary = attendanceSummary(own.records, { de: options.de, ate: options.ate, course: options.course });
            if (!meetsAbsenceMinimum(summary, minFaltas)) continue;
        }
        if (adult) adults += 1;
        if (adult && !maiores) { adultsLeftOut += 1; continue; }
        if (notices.length >= LIMITS.classMax) {
            return failure(400, `O aviso da turma vai até ${LIMITS.classMax} alunos de uma vez. Escolha um período menor ou só quem faltou.`, { code: 'too_many_students' });
        }
        notices.push(buildGuardianNotice(memory, student, { ...options, today, attendanceIndex, linksExternos, withHistory: false }));
    }
    return {
        ok: true,
        avisos: notices,
        resumo: {
            alunos: notices.length,
            comFalta: notices.filter(item => item.faltas.length > 0).length,
            semContato: notices.filter(item => !item.responsavel.temContato).length,
            maiores: adults,
            maioresForaDaLista: adultsLeftOut,
        },
    };
}

// ------------------------------------------------------------ registrar contato (D4)
// Grava na memória um contato (quem chama já conferiu a turma, o escopo e o aluno, e
// grava com db.save({ only: ['guardianContacts', 'auditLogs'] }) junto com a auditoria).
// input: { motivo, canal, de, ate, observacao, autorizadoPeloAluno, corrige, lote }.
// O resumo é refeito aqui pelo período (o que o cliente mandar é ignorado).
function recordGuardianContact(memory, student, { cls, course = null, actor, input = {}, today = settingsUtil.today(), attendanceIndex = null, now = Date.now() } = {}) {
    const period = resolvePeriod({ de: input.de, ate: input.ate }, today);
    if (!period.ok) return period;
    const motivo = CONTACT_REASONS.includes(input.motivo) ? input.motivo : null;
    if (!motivo) return failure(400, 'Escolha o motivo do contato.', { field: 'motivo' });
    const canal = CHANNELS.includes(input.canal) ? input.canal : null;
    if (!canal) return failure(400, 'Escolha como o responsável foi avisado.', { field: 'canal' });
    if (isAnonymizedStudent(student)) return failure(409, 'O cadastro deste aluno foi anonimizado.', { code: 'student_anonymized' });
    const email = normalizeEmail(student.email);
    const adult = isAdultStudent(student, today);
    if (adult && input.autorizadoPeloAluno !== true) {
        return failure(400, CONSENT_REQUIRED, { field: 'autorizadoPeloAluno', code: 'consent_required' });
    }
    let corrige = null;
    if (input.corrige !== undefined && input.corrige !== null && input.corrige !== '') {
        const target = contactList(memory).find(row => String(row.id) === String(input.corrige));
        // A correção é do mesmo aluno e da mesma turma do contato corrigido.
        if (!target || normalizeEmail(target.studentEmail) !== email
            || String(target.courseId || '') !== String(cls.courseId || '') || String(target.studentClass || '') !== String(cls.name || '')) {
            return failure(400, 'O contato a corrigir não é deste aluno.', { field: 'corrige', code: 'contact_not_found' });
        }
        corrige = String(target.id);
    }
    const index = attendanceIndex || classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
    const own = index.get(email) || { records: [] };
    const summary = attendanceSummary(own.records, { de: period.de, ate: period.ate, course });
    const guardian = guardianContactOf(student);
    const row = {
        id: newContactId(memory, now),
        schemaVersion: SCHEMA_VERSION,
        studentEmail: email,
        studentId: typeof student.id === 'string' && student.id ? student.id : null,
        courseId: String(cls.courseId || ''),
        studentClass: cls.name,
        motivo,
        canal,
        periodo: { de: period.de, ate: period.ate },
        resumo: summary.resumo,
        responsavel: { nome: guardian.nome, parentesco: guardian.parentesco },
        observacao: cleanObservation(input.observacao),
        registradoPor: normalizeEmail(actor && actor.email) || 'admin',
        registradoEm: now,
    };
    if (adult) row.autorizadoPeloAluno = true;
    if (corrige) row.corrige = corrige;
    if (typeof input.lote === 'string' && input.lote) row.lote = input.lote;
    if (!Array.isArray(memory.guardianContacts)) memory.guardianContacts = [];
    memory.guardianContacts.push(row);
    return { ok: true, contact: row };
}

// Comunicado entregue em lote (D6): um contato por aluno, canal 'impresso' ou
// 'pessoalmente', todos com o mesmo id de lote. Quem não é da turma (ou não está no
// escopo: students já vem filtrado), o anonimizado e o maior de idade sem autorização
// (autorizados: os e-mails que o professor marcou) ficam em ignorados.
// Devolve { ok, contacts, ignorados, lote } (nada gravado se nenhum entrou).
function recordGuardianContactsBatch(memory, { cls, course = null, students, actor, input = {}, today = settingsUtil.today(), now = Date.now() } = {}) {
    const period = resolvePeriod({ de: input.de, ate: input.ate }, today);
    if (!period.ok) return period;
    const motivo = CONTACT_REASONS.includes(input.motivo) ? input.motivo : null;
    if (!motivo) return failure(400, 'Escolha o motivo do comunicado.', { field: 'motivo' });
    const canal = BATCH_CHANNELS.includes(input.canal) ? input.canal : null;
    if (!canal) return failure(400, 'No comunicado em lote, o canal é "impresso" ou "pessoalmente".', { field: 'canal' });
    const authorized = new Set(list(input.autorizados).map(normalizeEmail).filter(Boolean));
    const byEmail = new Map(list(students).filter(item => item && item.email).map(item => [normalizeEmail(item.email), item]));
    const seen = new Set();
    const ignorados = [];
    const accepted = [];
    list(input.emails).forEach(value => {
        const email = normalizeEmail(value);
        if (!email || seen.has(email)) return;
        seen.add(email);
        const student = byEmail.get(email);
        if (!student || !studentInClass(student, cls.name, cls.courseId)) { ignorados.push({ email, motivo: 'fora_da_turma' }); return; }
        if (isAnonymizedStudent(student)) { ignorados.push({ email, motivo: 'anonimizado' }); return; }
        if (isAdultStudent(student, today) && !authorized.has(email)) { ignorados.push({ email, motivo: 'maior_de_idade' }); return; }
        accepted.push(student);
    });
    if (!accepted.length) return { ok: true, contacts: [], ignorados, lote: null };
    const lote = newBatchId(now);
    const attendanceIndex = classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
    const contacts = [];
    for (const student of accepted) {
        const result = recordGuardianContact(memory, student, {
            cls,
            course,
            actor,
            today,
            now,
            attendanceIndex,
            input: { motivo, canal, de: period.de, ate: period.ate, autorizadoPeloAluno: isAdultStudent(student, today), lote },
        });
        if (!result.ok) {
            // Não deve acontecer (tudo conferido acima): desfaz o que este lote pôs.
            memory.guardianContacts = contactList(memory).filter(row => row.lote !== lote);
            return result;
        }
        contacts.push(result.contact);
    }
    return { ok: true, contacts, ignorados, lote };
}

// ------------------------------------------------------------ ciclo de vida do aluno
function ownedBy(aluno) {
    return row => isObject(row) && !!row.studentEmail
        && aluno.owns(row.studentEmail, { timestamp: msOrNull(row.registradoEm) ?? undefined }, 'renamed');
}

// Telefone escrito na observação: com ou sem +55, com ou sem DDD (entre parênteses ou
// não), 8 ou 9 dígitos com hífen, ponto ou espaço no meio. Ao anonimizar sai qualquer
// telefone, não só os do cadastro (a observação pode trazer o de outro parente).
const PHONE_IN_TEXT = /(?<![\p{L}\p{N}/])(?:\+?55[\s.-]*)?(?:\(\s*\d{2}\s*\)|\d{2})?[\s.-]*\d{4,5}[\s.-]?\d{4}(?!\p{N})/gu;
function scrubPhones(text) {
    return String(text || '').replace(PHONE_IN_TEXT, (match) => {
        const lead = /^[\s.-]*/.exec(match)[0];
        return `${lead}[telefone]`;
    });
}

function textEmail(value) {
    const mail = typeof value === 'string' ? value.trim().toLowerCase() : '';
    return mail.includes('@') ? mail : '';
}

// E-mail escrito na observação (qualquer um, não só os do cadastro): ao anonimizar sai
// como sai todo telefone (o texto pode trazer o e-mail de outro parente).
const EMAIL_IN_TEXT = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
function scrubEmails(text) {
    return String(text || '').replace(EMAIL_IN_TEXT, '[e-mail]');
}

// Limpa a observação ao anonimizar (LGPD): sai o que identifica o aluno (nome, nome social,
// e-mails, matrícula) e o responsável (nome, e-mail), todo telefone e todo e-mail.
// guardianNames: os nomes do responsável que os contatos guardaram (o cadastro pode ter
// trocado de responsável depois do contato; o nome de antes também sai). Ordem:
// telefones; nome completo, e-mails e matrícula do aluno ('aluno'); nomes completos e
// e-mails do responsável ('responsável'); qualquer outro e-mail ('[e-mail]'); partes do
// nome do aluno ('aluno': o sobrenome que os dois têm vira 'aluno'); partes dos nomes do
// responsável ('responsável').
function scrubberFor(aluno, { guardianNames = [] } = {}) {
    const { scrubReason } = require('./studentLifecycle.js');
    const student = isObject(aluno && aluno.student) ? aluno.student : {};
    const names = [student.name, student.nomeSocial].map(value => cleanLine(value, 200)).filter(Boolean);
    const parts = names.flatMap(name => name.split(/\s+/)).filter(word => word.length >= 3);
    const matriculas = [student.matricula].filter(Boolean);
    const emails = [...new Set([...(aluno.emails || []), aluno.email, textEmail(student.email)].filter(Boolean))];
    // O responsável é dado pessoal de outra pessoa: nome e e-mail saem também.
    const guardianInfo = isObject(student.guardian) ? student.guardian : {};
    const guardians = [...new Set([guardianInfo.name, ...list(guardianNames)].map(value => cleanLine(value, 200)).filter(Boolean))];
    const guardianParts = [...new Set(guardians.flatMap(name => name.split(/\s+/)).filter(word => word.length >= 3))];
    const guardianEmails = [textEmail(guardianInfo.email), textEmail(student.guardianEmail)].filter(Boolean);
    return text => {
        let out = scrubPhones(text);
        out = scrubReason(out, { emails, names, matriculas, replacement: 'aluno', foldAccents: true });
        out = scrubReason(out, { emails: guardianEmails, names: guardians, replacement: 'responsável', foldAccents: true });
        out = scrubEmails(out);
        out = scrubReason(out, { names: parts, replacement: 'aluno', foldAccents: true });
        out = scrubReason(out, { names: guardianParts, replacement: 'responsável', foldAccents: true });
        return out;
    };
}

function exportRows(memory, aluno, audience) {
    return contactList(memory)
        .filter(ownedBy(aluno))
        .sort((a, b) => (msOrNull(a.registradoEm) ?? 0) - (msOrNull(b.registradoEm) ?? 0))
        .map(row => {
            const read = readContact(row);
            const course = list(memory.courses).find(item => item && String(item.id) === read.courseId);
            const out = {
                registradoEm: read.registradoEm,
                curso: (course && course.name) || read.courseId,
                turma: read.studentClass,
                motivo: REASON_LABELS[read.motivo],
                canal: CHANNEL_LABELS[read.canal],
                periodo: read.periodo.de === read.periodo.ate ? brDate(read.periodo.de) : `${brDate(read.periodo.de)} a ${brDate(read.periodo.ate)}`,
                faltasNoPeriodo: read.resumo.faltasNoPeriodo,
                aulasNoPeriodo: read.resumo.aulasNoPeriodo,
                frequenciaPct: read.resumo.frequenciaPct,
                responsavel: [read.responsavel.nome, read.responsavel.parentesco ? `(${read.responsavel.parentesco})` : ''].filter(Boolean).join(' '),
                autorizadoPeloAluno: read.autorizadoPeloAluno,
                observacao: read.observacao,
            };
            if (audience === 'admin') {
                out.id = read.id;
                out.registradoPor = read.registradoPor;
                if (read.corrige) out.corrige = read.corrige;
                if (read.lote) out.lote = read.lote;
            }
            return out;
        });
}

registerStudentDataHandler({
    collection: 'guardianContacts',
    label: 'Contatos com responsáveis',
    exportKey: 'contatosResponsaveis',
    rename(memory, de, para) {
        contactList(memory).forEach(row => {
            if (normalizeEmail(row.studentEmail) === de) row.studentEmail = para;
        });
    },
    // Anonimizar: o contato fica (a escola provou que avisou), com o pseudônimo no lugar
    // do aluno, sem o nome do responsável e com a observação sem o nome, os e-mails e a
    // matrícula do aluno, sem o nome (o do cadastro e os que os contatos guardaram) e o
    // e-mail do responsável e sem telefone nem e-mail nenhum (scrubberFor). O resumo
    // (números) fica.
    anonymize(memory, aluno, pseudonimo) {
        const email = normalizeEmail(pseudonimo && pseudonimo.email);
        const mine = contactList(memory).filter(ownedBy(aluno));
        if (!mine.length) return;
        // Os nomes do responsável guardados nos contatos entram na limpeza antes de sair.
        const scrub = scrubberFor(aluno, { guardianNames: mine.map(row => readContact(row).responsavel.nome) });
        mine.forEach(row => {
            row.studentEmail = email || normalizeEmail(row.studentEmail);
            row.studentId = null;
            row.responsavel = { nome: '', parentesco: '' };
            if (typeof row.observacao === 'string' && row.observacao) row.observacao = scrub(row.observacao);
        });
    },
    // Apagar de vez: os contatos do aluno saem.
    purge(memory, aluno) {
        const isMine = ownedBy(aluno);
        if (!contactList(memory).some(isMine)) return;
        memory.guardianContacts = list(memory.guardianContacts).filter(row => !(isObject(row) && isMine(row)));
    },
    merge(memory, fica, sai) {
        const target = normalizeEmail(fica && fica.email);
        if (!target) return;
        mergeOwnedRecords(contactList(memory), {
            isFica: ownedBy(fica),
            isSai: ownedBy(sai),
            reassign: row => {
                row.studentEmail = target;
                row.studentId = (fica && fica.id) || null;
            },
            origin: { studentEmail: sai && sai.email, studentId: sai && sai.id },
        });
    },
    relink(memory, idsPorEmail) {
        return relinkRecordsByEmail(memory, contactList(memory), idsPorEmail);
    },
    count(memory, aluno) {
        return contactList(memory).filter(ownedBy(aluno)).length;
    },
    exportSection(memory, aluno, audience) {
        const rows = exportRows(memory, aluno, audience);
        return rows.length ? rows : undefined;
    },
    printColumns: [
        { field: 'registradoEm', label: 'Quando', format: 'datetime' },
        { field: 'turma', label: 'Turma', format: 'text' },
        { field: 'motivo', label: 'Motivo', format: 'text' },
        { field: 'canal', label: 'Como', format: 'text' },
        { field: 'periodo', label: 'Período', format: 'text' },
        { field: 'faltasNoPeriodo', label: 'Faltas no período', format: 'count' },
        { field: 'observacao', label: 'Observação', format: 'text' },
    ],
});

// ------------------------------------------------------------ relatório (B20 / P5-S9)
// 'Responsáveis a avisar' na central de relatórios (motor do P4, contrato C3 do P5): os
// alunos ativos com faltas no período (no mínimo 'minFaltas' aulas), com o responsável, o
// telefone dele, as faltas e a frequência pela mesma conta do aviso (attendanceSummary) e o
// último aviso das faltas cujo período cruza o do relatório (lastContactInPeriod, o mesmo
// "avisado" da Chamada). Quem ainda não foi avisado vem primeiro. O telefone do responsável
// é dado pessoal: além de reports.view, o relatório pede page.students (a permissão do
// aviso e da ficha do aluno).
const GUARDIAN_REPORT_ID = 'responsaveis-a-avisar';

function guardianReportLine(guardian) {
    if (!guardian.nome) return '';
    return guardian.parentesco ? `${guardian.nome} (${guardian.parentesco})` : guardian.nome;
}

function contactWhen(ms, fuso) {
    const { localParts } = require('./schoolTime.js');
    const parts = localParts(ms, fuso);
    return parts ? `${parts.date}T${parts.time}` : null;
}

function buildGuardiansToNotifyReport(memory, account, ctx) {
    const { de, ate } = ctx.periodo;
    const minFaltas = Number.isInteger(ctx.minFaltas) ? ctx.minFaltas : 1;
    const today = ctx.hoje || settingsUtil.today();
    const linhas = [];
    let maiores = 0;
    let semContato = 0;
    let avisados = 0;
    ctx.turmas.forEach(cls => {
        const course = list(memory.courses).find(item => item && String(item.id) === String(cls.courseId)) || null;
        const index = classAttendanceByEmail(memory, { courseId: cls.courseId, studentClass: cls.name });
        ctx.alunosDaTurma(cls, { situacao: 'ativos' }).forEach(student => {
            const email = normalizeEmail(student.email);
            const own = index.get(email) || { records: [] };
            const summary = attendanceSummary(own.records, { de, ate, course });
            if (!meetsAbsenceMinimum(summary, minFaltas)) return;
            const guardian = guardianContactOf(student);
            const adult = isAdultStudent(student, today);
            const last = lastContactInPeriod(memory, email, { courseId: cls.courseId, studentClass: cls.name, de, ate, motivo: 'faltas' });
            const notes = [];
            if (adult) { maiores += 1; notes.push('Maior de idade: só com a autorização do aluno'); }
            if (!guardian.temContato) { semContato += 1; notes.push('Sem telefone nem e-mail do responsável'); }
            if (last) avisados += 1;
            linhas.push({
                turma: cls.name,
                aluno: displayName(student) || publicStudentEmail(student),
                matricula: cleanLine(student.matricula, 60),
                responsavel: guardianReportLine(guardian),
                telefone: guardian.telefone,
                faltas: summary.resumo.faltasNoPeriodo,
                aulas: summary.resumo.aulasNoPeriodo,
                frequencia: summary.resumo.frequenciaPct,
                avisadoEm: last && last.registradoEm ? contactWhen(last.registradoEm, ctx.fuso) : null,
                canal: last ? CHANNEL_LABELS[last.canal] || '' : '',
                observacao: notes.join('; '),
                _avisado: !!last,
            });
        });
    });
    const { compareText } = require('./textSearch.js');
    linhas.sort((a, b) => (a._avisado === b._avisado ? 0 : (a._avisado ? 1 : -1))
        || b.faltas - a.faltas || compareText(a.turma, b.turma) || compareText(a.aluno, b.aluno));
    const avisos = [];
    if (!linhas.length) {
        avisos.push(`Nenhum aluno com ${plural(minFaltas, 'falta', 'faltas')} ou mais no período.`);
    } else {
        if (maiores) avisos.push(`${plural(maiores, 'aluno é maior de idade', 'alunos são maiores de idade')}: fale com o responsável só se o aluno autorizar. O comunicado impresso da turma deixa os maiores de fora, a não ser que você os inclua.`);
        if (semContato) avisos.push(`${plural(semContato, 'aluno não tem', 'alunos não têm')} telefone nem e-mail do responsável no cadastro: use o comunicado impresso ou complete o cadastro.`);
    }
    return {
        colunas: [
            { id: 'turma', rotulo: 'Turma', tipo: 'texto' },
            { id: 'aluno', rotulo: 'Aluno', tipo: 'texto' },
            { id: 'matricula', rotulo: 'Matrícula', tipo: 'texto' },
            { id: 'responsavel', rotulo: 'Responsável', tipo: 'texto' },
            { id: 'telefone', rotulo: 'Telefone do responsável', tipo: 'texto' },
            { id: 'faltas', rotulo: 'Faltas no período', tipo: 'numero' },
            { id: 'aulas', rotulo: 'Aulas no período', tipo: 'numero' },
            { id: 'frequencia', rotulo: 'Frequência geral (%)', tipo: 'pct' },
            { id: 'avisadoEm', rotulo: 'Avisado das faltas em', tipo: 'dataHora' },
            { id: 'canal', rotulo: 'Como foi avisado', tipo: 'texto' },
            { id: 'observacao', rotulo: 'Observação', tipo: 'texto' },
        ],
        linhas: linhas.map(({ _avisado, ...row }) => row),
        resumo: { alunos: linhas.length, aAvisar: linhas.length - avisados, avisados, semContato, maiores },
        avisos,
    };
}


module.exports = {
    SCHEMA_VERSION,
    GUARDIAN_REPORT_ID,
    NOTICE_REASONS,
    CONTACT_REASONS,
    CHANNELS,
    BATCH_CHANNELS,
    REASON_LABELS,
    CHANNEL_LABELS,
    LIMITS,
    CONTACT_ID_PATTERN,
    CONSENT_REQUIRED,
    resolvePeriod,
    resolveMeeting,
    guardianContactOf,
    studentAge,
    isAdultStudent,
    whatsappNumber,
    contactLinks,
    attendanceSummary,
    buildGuardianNotice,
    buildClassGuardianNotices,
    buildGuardiansToNotifyReport,
    meetsAbsenceMinimum,
    classNoticeStudents,
    recordGuardianContact,
    recordGuardianContactsBatch,
    readContact,
    contactView,
    studentContacts,
    lastContactInPeriod,
    correctedContactIds,
    scrubPhones,
    scrubEmails,
    schoolWithArticle,
};

// O relatório entra no motor depois do module.exports (como os da primeira leva em
// reports.js): quem carregar este módulo no meio de um ciclo já recebe as exportações.
require('./reports.js').registerReport({
    id: GUARDIAN_REPORT_ID,
    titulo: 'Responsáveis a avisar',
    descricao: 'Alunos com faltas no período, com o contato do responsável, a frequência e quando o responsável foi avisado das faltas.',
    permissao: 'page.students',
    filtros: { curso: 'obrigatorio', turma: 'opcional', grupo: 'opcional', periodo: 'opcional', faltas: 'opcional' },
    build: buildGuardiansToNotifyReport,
});
