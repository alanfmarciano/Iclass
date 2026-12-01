// Diário de classe: o conteúdo de cada aula da turma (fase 3, B11 / P4-S7, FUN-09; D3, D4
// e D5 do P4) e o documento do mês com aulas previstas x dadas (B12 / P4-S8, no fim).
//
// Uma coleção só, memory.classDiary (tabela class_diary, missing 'keep' no registro), com
// um documento por curso + turma + data:
//   { id: 'dia_<ms>_<6 hex>', schemaVersion: 1, courseId, studentClass, date: 'AAAA-MM-DD',
//     aulas: [{ ordem: 1..12, disciplinaId, conteudo (até 2000), atividade (até 1000),
//               observacao (até 1000) }],
//     registradoPor, registradoEm (ms), atualizadoPor, atualizadoEm (ms),
//     versao (sobe a cada gravação que muda alguma coisa),
//     referenciaAuditoria: { por, em } (o começo da edição em curso, ver abaixo) }
//
// Regras:
// - O conteúdo é da aula da turma, não do aluno: não vai para o registro de presença
//   (attendance tem uma linha por aluno, regravada a cada autosave da chamada), nem para
//   Meus dados, e a anonimização não mexe. registradoPor e atualizadoPor são e-mails da
//   equipe, como a autoria dos avisos.
// - Gravar é sempre juntar (mergeDiaryLessons): as aulas que o pedido não traz ficam como
//   estão, e o campo que não vem numa aula (undefined) fica com o valor gravado. Assim uma
//   tela antiga, ou que mostra só parte das aulas, nunca apaga o que não mandou. Para
//   limpar, manda-se o texto vazio.
// - Aula sem conteúdo nenhum (conteúdo, atividade e observação vazios) não é guardada; o
//   documento do dia nunca é apagado pela tela (guarda legal): esvaziado, fica com
//   aulas [] e a versão sobe. Turma excluída mantém o diário.
// - A aula escrita precisa estar na grade do dia (diaryGrade: academicCalendar.lessonsForDate,
//   contrato C8 do P4) ou já ter conteúdo gravado (a grade mudou depois, ou o dia virou
//   feriado depois); a disciplina vem da grade, depois do que já estava gravado e só então
//   do pedido. Em dia não letivo ou fora do período letivo a grade do dia é vazia: o
//   conteúdo só entra na reposição, com a grade da semana, quando o pedido diz mesmoAssim
//   (a chamada feita "mesmo assim") ou a turma já tem chamada lançada na data, igual à
//   Chamada (chamadaNoDia do roster). Assim o conteúdo num feriado sem chamada não vira
//   "aula dada" (D5 do P4).
// - Pedido que não muda nada não grava nem sobe a versão (o autosave da tela regrava o
//   mesmo texto).
// - Auditoria (D4): a primeira gravação do dia vira diary_saved; depois, a mudança feita
//   por outra pessoa ou mais de 24 h depois do começo da edição em curso
//   (referenciaAuditoria) vira diary_changed, com antes e depois só das aulas que mudaram,
//   e passa a ser a referência nova. O autosave do mesmo autor dentro das 24 h não gera
//   entrada (a mesma ideia de attendanceUtil.shouldAuditAttendanceChange).
//
// Este arquivo não carrega database.js nem settings.js: memória, turma, curso e hora vêm
// de quem chama (a rota em backend/routes/adminDiary.js).
const crypto = require('crypto');
const academicCalendar = require('./academicCalendar.js');
const attendanceUtil = require('./attendance.js');

const DIARY_SCHEMA_VERSION = 1;
const DIARY_LIMITS = Object.freeze({
    maxOrdem: 12,
    maxAulas: 12,
    conteudoMax: 2000,
    atividadeMax: 1000,
    observacaoMax: 1000,
    disciplinaMax: 60,
});
// Mesmo autor dentro deste tempo, desde o começo da edição: autosave, sem entrada nova.
const DIARY_EDIT_SESSION_MS = 24 * 60 * 60 * 1000;
const DIARY_ID_PATTERN = /^dia_\d+_[0-9a-f]{6}$/;
const TEXT_FIELDS = Object.freeze(['conteudo', 'atividade', 'observacao']);
const FIELD_MAX = Object.freeze({
    conteudo: DIARY_LIMITS.conteudoMax,
    atividade: DIARY_LIMITS.atividadeMax,
    observacao: DIARY_LIMITS.observacaoMax,
});

const text = value => (value === undefined || value === null ? '' : String(value)).trim();
const lower = value => text(value).toLowerCase();

function newDiaryId(now = Date.now()) {
    return `dia_${now}_${crypto.randomBytes(3).toString('hex')}`;
}

function validOrdem(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 1 && number <= DIARY_LIMITS.maxOrdem ? number : null;
}

function validTime(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
}

// Uma aula gravada, lida com tolerância (linha editada à mão, versão futura): ordem
// inválida some; texto que não é texto vira vazio; texto acima do limite é cortado.
function normalizeLesson(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const ordem = validOrdem(raw.ordem);
    if (!ordem) return null;
    const lesson = { ordem, disciplinaId: text(raw.disciplinaId).slice(0, DIARY_LIMITS.disciplinaMax) };
    TEXT_FIELDS.forEach(field => {
        lesson[field] = typeof raw[field] === 'string' ? raw[field].trim().slice(0, FIELD_MAX[field]) : '';
    });
    return lesson;
}

const hasContent = lesson => !!lesson && TEXT_FIELDS.some(field => lesson[field]);

// As aulas gravadas de um documento: válidas, com conteúdo, uma por ordem (repetida: vale
// a primeira) e em ordem.
function storedLessons(record) {
    const seen = new Set();
    const out = [];
    (record && Array.isArray(record.aulas) ? record.aulas : []).forEach(raw => {
        const lesson = normalizeLesson(raw);
        if (!lesson || seen.has(lesson.ordem) || !hasContent(lesson)) return;
        seen.add(lesson.ordem);
        out.push(lesson);
    });
    return out.sort((a, b) => a.ordem - b.ordem);
}

// Versão gravada: a do documento (0 para o registro sem versão, de outra versão ou
// editado à mão); null quando o dia ainda não tem documento.
function diaryVersion(record) {
    if (!record) return null;
    const number = Number(record.versao);
    return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function sameClass(record, courseId, studentClass) {
    return !!record && typeof record === 'object'
        && text(record.courseId) === text(courseId)
        && text(record.studentClass) === text(studentClass);
}

// O documento do dia da turma. Mais de um (backup com chave composta repetida, que a
// restauração só avisa): vale o de versão mais alta e, empatado, o mais recente.
function findDiary(memory, { courseId, studentClass, date }) {
    const list = memory && Array.isArray(memory.classDiary) ? memory.classDiary : [];
    let found = null;
    list.forEach(record => {
        if (!sameClass(record, courseId, studentClass) || text(record.date) !== text(date)) return;
        if (!found) { found = record; return; }
        const a = diaryVersion(record);
        const b = diaryVersion(found);
        if (a > b || (a === b && (validTime(record.atualizadoEm) || 0) > (validTime(found.atualizadoEm) || 0))) found = record;
    });
    return found;
}

// A turma tem chamada lançada nesta data (a chamada ou a marcação individual; a presença
// automática do acesso do aluno não conta)? É a reposição que já aconteceu, como o
// chamadaNoDia do roster da Chamada.
function hasClassCallOnDate(memory, cls, date) {
    if (!cls) return false;
    const name = text(cls.name);
    const courseId = text(cls.courseId);
    return (memory && Array.isArray(memory.attendance) ? memory.attendance : []).some(record => record
        && typeof record === 'object'
        && text(record.date) === date
        && text(record.studentClass) === name
        && (!text(record.courseId) || text(record.courseId) === courseId)
        && record.origin !== 'login');
}

// A grade do dia para o diário (contrato C8 do P4): as aulas de
// academicCalendar.lessonsForDate (dayStatus(...).aulas), vazias em dia não letivo e fora
// do período letivo. Nesses dias a grade da semana só vale na reposição: o pedido com
// mesmoAssim ou a chamada já lançada na data. Devolve { day, semAula, mesmoAssim, aulas }
// (mesmoAssim: o dia sem aula está com a grade da reposição).
function diaryGrade(memory, cls, date, { mesmoAssim = false } = {}) {
    if (!cls) return { day: { naoLetivo: null, foraDoPeriodo: false }, semAula: false, mesmoAssim: false, aulas: [] };
    const day = academicCalendar.dayStatus(memory, cls, date);
    const semAula = !!(day.naoLetivo || day.foraDoPeriodo);
    const reposicao = semAula && (mesmoAssim === true || hasClassCallOnDate(memory, cls, date));
    return { day, semAula, mesmoAssim: reposicao, aulas: semAula ? (reposicao ? day.aulasGrade : []) : day.aulas };
}

// A grade do dia (diaryGrade), com o nome da disciplina do curso.
function gradeLessons(memory, cls, course, date, options = {}) {
    const names = new Map(((course && Array.isArray(course.disciplinas)) ? course.disciplinas : [])
        .filter(item => item && item.id !== undefined).map(item => [String(item.id), text(item.nome)]));
    const seen = new Set();
    const out = [];
    diaryGrade(memory, cls, date, options).aulas.forEach(raw => {
        const ordem = validOrdem(raw && raw.ordem);
        if (!ordem || seen.has(ordem)) return;
        seen.add(ordem);
        const disciplinaId = text(raw.disciplinaId);
        out.push({ ordem, inicio: text(raw.inicio), disciplinaId, disciplinaNome: names.get(disciplinaId) || '' });
    });
    return out.sort((a, b) => a.ordem - b.ordem);
}

// O diário do dia para a tela: uma aula por aula da grade do dia (vazia quando não há
// conteúdo) e as aulas gravadas que saíram da grade (naGrade: false), em ordem; com a
// versão (null sem documento), quem registrou e quem alterou por último, o porquê de
// não haver aula no calendário (naoLetivo, foraDoPeriodo) e se o dia sem aula está com a
// grade da reposição (mesmoAssim), como a chamada.
function diaryDayView(memory, { cls, course, date, mesmoAssim = false }) {
    const record = cls ? findDiary(memory, { courseId: cls.courseId, studentClass: cls.name, date }) : null;
    const stored = new Map(storedLessons(record).map(lesson => [lesson.ordem, lesson]));
    const dayGrade = diaryGrade(memory, cls, date, { mesmoAssim });
    const grade = cls ? gradeLessons(memory, cls, course, date, { mesmoAssim }) : [];
    const names = new Map(((course && Array.isArray(course.disciplinas)) ? course.disciplinas : [])
        .filter(item => item && item.id !== undefined).map(item => [String(item.id), text(item.nome)]));
    const aulas = grade.map(lesson => {
        const saved = stored.get(lesson.ordem);
        return {
            ...lesson,
            naGrade: true,
            conteudo: saved ? saved.conteudo : '',
            atividade: saved ? saved.atividade : '',
            observacao: saved ? saved.observacao : '',
        };
    });
    stored.forEach(saved => {
        if (grade.some(lesson => lesson.ordem === saved.ordem)) return;
        aulas.push({
            ordem: saved.ordem,
            inicio: '',
            disciplinaId: saved.disciplinaId,
            disciplinaNome: names.get(saved.disciplinaId) || '',
            naGrade: false,
            conteudo: saved.conteudo,
            atividade: saved.atividade,
            observacao: saved.observacao,
        });
    });
    aulas.sort((a, b) => a.ordem - b.ordem);
    const day = dayGrade.day;
    return {
        courseId: cls ? String(cls.courseId || '') : '',
        studentClass: cls ? String(cls.name || '') : '',
        date,
        versao: diaryVersion(record),
        registradoPor: record ? (text(record.registradoPor) || null) : null,
        registradoEm: record ? validTime(record.registradoEm) : null,
        atualizadoPor: record ? (text(record.atualizadoPor) || text(record.registradoPor) || null) : null,
        atualizadoEm: record ? (validTime(record.atualizadoEm) || validTime(record.registradoEm)) : null,
        encerrada: !!(cls && academicCalendar.isClassClosed(cls)),
        naoLetivo: day.naoLetivo || null,
        foraDoPeriodo: !!day.foraDoPeriodo,
        mesmoAssim: dayGrade.mesmoAssim,
        aulas,
    };
}

function fail(status, error, extra = {}) {
    return { ok: false, status, error, ...extra };
}

// Junta as aulas do pedido (já conferidas pelo schema da rota: ordem 1..12, textos dentro
// do limite) com as gravadas. Devolve { ok, aulas } (as que ficam, só com conteúdo, em
// ordem) ou { ok: false, status: 400, error, field }.
function mergeDiaryLessons(memory, { cls, course, date, record, input, mesmoAssim = false }) {
    const dayGrade = diaryGrade(memory, cls, date, { mesmoAssim });
    const grade = new Map(gradeLessons(memory, cls, course, date, { mesmoAssim }).map(lesson => [lesson.ordem, lesson]));
    const current = new Map(storedLessons(record).map(lesson => [lesson.ordem, lesson]));
    const seen = new Set();
    const list = Array.isArray(input) ? input : [];
    for (let index = 0; index < list.length; index++) {
        const raw = list[index] && typeof list[index] === 'object' ? list[index] : {};
        const ordem = validOrdem(raw.ordem);
        const field = `aulas[${index}].ordem`;
        if (!ordem) return fail(400, `A aula ${index + 1} da lista está sem número (de 1 a ${DIARY_LIMITS.maxOrdem}).`, { field });
        if (seen.has(ordem)) return fail(400, `A ${ordem}ª aula aparece duas vezes no pedido.`, { field });
        seen.add(ordem);
        const saved = current.get(ordem);
        const fromGrade = grade.get(ordem);
        if (!fromGrade && !saved) {
            // Aula fora da grade, sem nada gravado: só se o pedido não escreve nada nela.
            if (TEXT_FIELDS.some(name => typeof raw[name] === 'string' && raw[name].trim())) {
                if (dayGrade.semAula && !dayGrade.mesmoAssim) {
                    const motivo = dayGrade.day.naoLetivo ? `dia não letivo: ${dayGrade.day.naoLetivo.nome}` : 'fora do período letivo da turma';
                    return fail(400, `Não há aula neste dia no calendário da turma (${motivo}). Se houve aula (reposição), faça a chamada mesmo assim e escreva o conteúdo depois.`, { field: 'date', code: 'no_lesson_day' });
                }
                return fail(400, `A ${ordem}ª aula não está na grade da turma neste dia.`, { field, code: 'lesson_not_in_grade' });
            }
            continue;
        }
        const next = {
            ordem,
            disciplinaId: fromGrade ? fromGrade.disciplinaId : (saved ? saved.disciplinaId : text(raw.disciplinaId).slice(0, DIARY_LIMITS.disciplinaMax)),
        };
        TEXT_FIELDS.forEach(name => {
            next[name] = raw[name] === undefined || raw[name] === null
                ? (saved ? saved[name] : '')
                : String(raw[name]).trim().slice(0, FIELD_MAX[name]);
        });
        if (hasContent(next)) current.set(ordem, next);
        else current.delete(ordem);
    }
    return { ok: true, aulas: [...current.values()].sort((a, b) => a.ordem - b.ordem) };
}

const lessonKey = lesson => JSON.stringify([lesson.ordem, lesson.disciplinaId, lesson.conteudo, lesson.atividade, lesson.observacao]);

// As aulas que mudaram entre duas listas: { ordens, antes, depois } (antes e depois só
// delas; a aula que não existia, ou que saiu, aparece só de um lado).
function changedLessons(before, after) {
    const a = new Map(before.map(lesson => [lesson.ordem, lesson]));
    const b = new Map(after.map(lesson => [lesson.ordem, lesson]));
    const ordens = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y)
        .filter(ordem => !a.has(ordem) || !b.has(ordem) || lessonKey(a.get(ordem)) !== lessonKey(b.get(ordem)));
    return {
        ordens,
        antes: ordens.filter(ordem => a.has(ordem)).map(ordem => ({ ...a.get(ordem) })),
        depois: ordens.filter(ordem => b.has(ordem)).map(ordem => ({ ...b.get(ordem) })),
    };
}

// Começo da edição em curso: a referência gravada ou, no documento sem ela, a última
// alteração (ou o registro).
function auditReference(record) {
    const ref = record && record.referenciaAuditoria && typeof record.referenciaAuditoria === 'object' ? record.referenciaAuditoria : null;
    if (ref && validTime(ref.em)) return { por: lower(ref.por), em: validTime(ref.em) };
    return {
        por: lower(record && (record.atualizadoPor || record.registradoPor)),
        em: validTime(record && record.atualizadoEm) || validTime(record && record.registradoEm),
    };
}

// A mudança vira diary_changed? Outra pessoa, ou mais de 24 h desde o começo da edição.
function shouldAuditDiaryChange(record, actorEmail, now = Date.now()) {
    const ref = auditReference(record);
    if (!ref.por || ref.por !== lower(actorEmail)) return true;
    if (!ref.em) return true;
    return Number(now) - ref.em > DIARY_EDIT_SESSION_MS;
}

// Grava o dia na memória (sem salvar no banco; a rota salva). Confere a versão antes:
// outra do que a gravada responde 409 { code: 'diary_changed' } (duas abas, duas
// pessoas). Devolve:
// - { ok: false, status, error, field?, code? } (nada mudou);
// - { ok: true, changed: false, record } (nada a gravar: mesmo conteúdo, ou dia sem
//   documento e sem conteúdo);
// - { ok: true, changed: true, record, created, audit: null | { action, ordens, antes,
//   depois } } (a rota grava a auditoria com isso, na mesma gravação).
function saveDiaryDay(memory, { cls, course, date, versao, aulas, mesmoAssim = false }, { actor, now = Date.now() } = {}) {
    if (!cls) return fail(404, 'Turma não encontrada.', { field: 'studentClass' });
    if (!academicCalendar.isValidDate(date)) return fail(400, 'Data inválida. Informe uma data real no formato AAAA-MM-DD.', { field: 'date' });
    const record = findDiary(memory, { courseId: cls.courseId, studentClass: cls.name, date });
    const current = diaryVersion(record);
    const sent = versao === undefined || versao === null ? null : Number(versao);
    if (sent !== current) {
        return fail(409, 'O diário deste dia foi alterado em outra aba ou por outra pessoa. Veja a versão salva antes de gravar de novo.', { code: 'diary_changed' });
    }
    const merged = mergeDiaryLessons(memory, { cls, course, date, record, input: aulas, mesmoAssim });
    if (!merged.ok) return merged;
    const before = storedLessons(record);
    const diff = changedLessons(before, merged.aulas);
    if (!diff.ordens.length) return { ok: true, changed: false, record: record || null };
    const actorEmail = lower(actor) || 'admin';
    if (!Array.isArray(memory.classDiary)) memory.classDiary = [];
    if (!record) {
        const created = {
            id: newDiaryId(now),
            schemaVersion: DIARY_SCHEMA_VERSION,
            courseId: String(cls.courseId || ''),
            studentClass: String(cls.name || ''),
            date,
            aulas: merged.aulas,
            registradoPor: actorEmail,
            registradoEm: now,
            atualizadoPor: actorEmail,
            atualizadoEm: now,
            versao: 1,
            referenciaAuditoria: { por: actorEmail, em: now },
        };
        memory.classDiary.push(created);
        return { ok: true, changed: true, created: true, record: created, audit: { action: 'diary_saved', ...diff } };
    }
    const reference = auditReference(record);
    const audited = shouldAuditDiaryChange(record, actorEmail, now);
    record.aulas = merged.aulas;
    record.atualizadoPor = actorEmail;
    record.atualizadoEm = now;
    record.versao = current + 1;
    if (record.schemaVersion === undefined) record.schemaVersion = DIARY_SCHEMA_VERSION;
    if (audited) record.referenciaAuditoria = { por: actorEmail, em: now };
    else if (!record.referenciaAuditoria) record.referenciaAuditoria = reference;
    return { ok: true, changed: true, created: false, record, audit: audited ? { action: 'diary_changed', ...diff } : null };
}

// --- documento do mês: presença por aula e aulas previstas x dadas (B12 / P4-S8) --------
//
// diaryMonthView monta o diário de classe de um mês, uma parte por disciplina:
// - Aulas dadas (D5 do P4): a aula (data + ordem) com chamada gravada (algum registro de
//   origem 'chamada' da turma na data, na ordem da aula) ou com conteúdo no diário. A
//   presença automática do acesso e a marcação individual de um aluno não fazem a aula
//   dada sozinhas (a chamada é o registro da turma); o dia que só tem elas vira aviso.
//   A disciplina da aula é a das aulas da chamada (a mais frequente), depois a do diário e
//   só então a da grade da semana.
// - Aulas previstas: academicCalendar.plannedLessons no mês (dentro do período letivo da
//   turma, sem os dias não letivos); previstasAteHoje, só no mês de hoje. Turma sem período
//   letivo: a grade da semana no mês, sem os dias não letivos, com aviso.
// - Presença: para cada aluno e aula dada, a marca do registro que vale no dia (o mesmo da
//   frequência e da Chamada: attendanceUtil.effectiveDayRecord, sem a presença do acesso
//   em dia não letivo): 'P' presente, 'F' falta, 'J' justificada que conta como falta,
//   'A' justificada abonada, '' sem registro naquela aula. Faltas e frequência do mês
//   contam como computeAttendanceStats: a justificada abonada ('A') não conta como falta
//   nem entra no total.
// Quem entra na lista de alunos é decisão de quem chama (a rota: matriculados no escopo da
// conta e quem tem registro no mês); aqui só se calcula.

// Ano de 1900 em diante: o ano 0000 (ou 0099) não é mês de aula, e o Date.UTC leria os
// anos 0 a 99 como 1900 a 1999.
const MONTH_RE = /^((?:19|[2-9]\d)\d{2})-(0[1-9]|1[0-2])$/;
const SEM_DISCIPLINA = 'Sem disciplina';
// 'J' é a justificada que conta como falta; a justificada abonada (o dia está abonado,
// aulaCountsAsFalta) sai como 'A', para o diário mostrar por que a coluna Faltas soma
// algumas justificadas e outras não.
const MARK_BY_STATUS = Object.freeze({ presente: 'P', falta: 'F', justificada: 'J' });
const MARK_ABONADA = 'A';

// Primeiro e último dia do mês 'AAAA-MM', ou null.
function monthRange(month) {
    const match = MONTH_RE.exec(text(month));
    if (!match) return null;
    const last = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
    return { de: `${match[1]}-${match[2]}-01`, ate: `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}` };
}

const lessonId = (date, ordem) => `${date}#${ordem}`;
const upper = value => text(value).toUpperCase();

// Registro de presença desta turma no intervalo (curso igual, ou registro antigo sem
// curso), como o filtro da Chamada e da exportação.
function isClassRecordInRange(record, cls, de, ate) {
    if (!record || typeof record !== 'object') return false;
    const date = text(record.date);
    if (!date || date < de || date > ate) return false;
    if (text(record.studentClass) !== text(cls.name)) return false;
    return !text(record.courseId) || text(record.courseId) === text(cls.courseId);
}

function displayName(student) {
    return text(student && student.nomeSocial) || text(student && student.name) || text(student && student.email);
}

// options: { cls, course, month: 'AAAA-MM', disciplinaId ('' = todas), students: [cadastro],
// hoje: 'AAAA-MM-DD' | null, professores: [nome] }. Devolve { ok: false, status, error,
// field } ou { ok: true, view }.
function diaryMonthView(memory, { cls, course, month, disciplinaId = '', students = [], hoje = null, professores = [] } = {}) {
    if (!cls) return fail(404, 'Turma não encontrada.', { field: 'studentClass' });
    const range = monthRange(month);
    if (!range) return fail(400, 'Mês inválido. Informe o mês no formato AAAA-MM.', { field: 'month' });
    const { de, ate } = range;
    const disciplinas = (course && Array.isArray(course.disciplinas) ? course.disciplinas : [])
        .filter(item => item && text(item.id));
    const courseIdByUpper = new Map(disciplinas.map(item => [upper(item.id), text(item.id)]));
    const canonical = id => (text(id) ? (courseIdByUpper.get(upper(id)) || text(id)) : '');
    const wanted = text(disciplinaId);
    if (wanted && !courseIdByUpper.has(upper(wanted))) {
        return fail(404, 'Disciplina não encontrada neste curso.', { field: 'disciplinaId' });
    }
    const wantedId = wanted ? canonical(wanted) : '';

    // Registros de presença da turma no mês, por aluno e data (sem o arquivado na
    // mesclagem de cadastros, que não conta: attendanceUtil.isArchivedAttendanceRecord).
    const records = (memory && Array.isArray(memory.attendance) ? memory.attendance : [])
        .filter(record => isClassRecordInRange(record, cls, de, ate) && !attendanceUtil.isArchivedAttendanceRecord(record));
    const byStudentDay = new Map();
    records.forEach(record => {
        if (attendanceUtil.isIgnoredNonSchoolRecord(record)) return;
        const key = `${lower(record.studentEmail)}|${text(record.date)}`;
        if (!byStudentDay.has(key)) byStudentDay.set(key, []);
        byStudentDay.get(key).push(record);
    });

    // Aulas dadas: pela chamada (votos de disciplina) e pelo conteúdo do diário.
    const given = new Map(); // id -> { date, ordem, inicio, votos: Map, diarioDisciplina, chamada, conteudo, atividade, temConteudo }
    const lessonOf = (date, ordem) => {
        const id = lessonId(date, ordem);
        if (!given.has(id)) given.set(id, { date, ordem, inicio: '', votos: new Map(), diarioDisciplina: null, chamada: false, conteudo: '', atividade: '', temConteudo: false });
        return given.get(id);
    };
    const callDates = new Set();
    records.forEach(record => {
        if (record.origin !== 'chamada') return;
        const date = text(record.date);
        callDates.add(date);
        attendanceUtil.recordAulas(record).forEach(aula => {
            const ordem = validOrdem(aula && aula.ordem);
            if (!ordem) return;
            const lesson = lessonOf(date, ordem);
            lesson.chamada = true;
            if (!lesson.inicio && text(aula.inicio)) lesson.inicio = text(aula.inicio);
            const id = canonical(aula.disciplinaId);
            lesson.votos.set(id, (lesson.votos.get(id) || 0) + 1);
        });
    });
    const diaryDates = new Set((memory && Array.isArray(memory.classDiary) ? memory.classDiary : [])
        .filter(record => sameClass(record, cls.courseId, cls.name) && text(record.date) >= de && text(record.date) <= ate)
        .map(record => text(record.date)));
    diaryDates.forEach(date => {
        storedLessons(findDiary(memory, { courseId: cls.courseId, studentClass: cls.name, date })).forEach(saved => {
            const lesson = lessonOf(date, saved.ordem);
            lesson.diarioDisciplina = canonical(saved.disciplinaId);
            lesson.conteudo = saved.conteudo;
            lesson.atividade = saved.atividade;
            lesson.temConteudo = !!(saved.conteudo || saved.atividade);
        });
    });

    // Disciplina, horário e reposição de cada aula dada (a grade da semana e a do
    // calendário da data, lidas uma vez por data).
    const dayCache = new Map();
    const dayOf = date => {
        if (!dayCache.has(date)) dayCache.set(date, academicCalendar.dayStatus(memory, cls, date));
        return dayCache.get(date);
    };
    const lessons = [...given.values()].map(lesson => {
        const day = dayOf(lesson.date);
        const weekly = (day.aulasGrade || []).find(aula => validOrdem(aula && aula.ordem) === lesson.ordem) || null;
        const planned = (day.aulas || []).some(aula => validOrdem(aula && aula.ordem) === lesson.ordem);
        // A disciplina mais frequente nas aulas da chamada (o registro antigo, sem
        // disciplina, não vota), depois a do diário e por fim a da grade da semana.
        const votos = [...lesson.votos.entries()].filter(([id]) => id);
        let disciplina = votos.length ? votos.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] : '';
        if (!disciplina && lesson.diarioDisciplina) disciplina = lesson.diarioDisciplina;
        if (!disciplina && weekly) disciplina = canonical(weekly.disciplinaId);
        return {
            date: lesson.date,
            ordem: lesson.ordem,
            inicio: lesson.inicio || (weekly ? text(weekly.inicio) : ''),
            disciplinaId: disciplina || '',
            chamada: lesson.chamada,
            reposicao: !planned,
            conteudo: lesson.conteudo,
            atividade: lesson.atividade,
            temConteudo: lesson.temConteudo,
        };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.ordem - b.ordem);

    // Previstas (no mês e até hoje, no mês de hoje), por disciplina.
    const term = academicCalendar.termForClass(memory, cls);
    const planned = academicCalendar.plannedLessons(memory, cls, { from: de, to: ate });
    const plannedToday = hoje && hoje >= de && hoje <= ate ? academicCalendar.plannedLessons(memory, cls, { from: de, to: hoje }) : null;
    const plannedBy = source => {
        const out = new Map();
        Object.entries((source && source.porDisciplina) || {}).forEach(([id, count]) => {
            const key = canonical(id);
            out.set(key, (out.get(key) || 0) + Number(count || 0));
        });
        return out;
    };
    const previstas = plannedBy(planned);
    const previstasHoje = plannedBy(plannedToday);
    const mesDeHoje = !!(hoje && hoje >= de && hoje <= ate);

    // Disciplinas do documento: as do curso com aula prevista ou dada no mês (na ordem do
    // curso), as que não existem mais no curso e, por último, as aulas sem disciplina.
    const ids = [];
    disciplinas.forEach(item => {
        const id = text(item.id);
        if ((previstas.get(id) || 0) > 0 || lessons.some(lesson => lesson.disciplinaId === id)) ids.push(id);
    });
    [...new Set([...lessons.map(lesson => lesson.disciplinaId), ...previstas.keys()])]
        .filter(id => id && !courseIdByUpper.has(upper(id)) && ((previstas.get(id) || 0) > 0 || lessons.some(lesson => lesson.disciplinaId === id)))
        .sort((a, b) => a.localeCompare(b))
        .forEach(id => ids.push(id));
    if (lessons.some(lesson => !lesson.disciplinaId) || (previstas.get('') || 0) > 0) ids.push('');
    const chosen = wantedId ? [wantedId] : ids;
    const nameOf = id => {
        if (!id) return SEM_DISCIPLINA;
        const found = disciplinas.find(item => text(item.id) === id);
        return found ? (text(found.nome) || id) : id;
    };

    // Alunos (em ordem de nome) e a marca de cada um numa aula.
    const roster = (Array.isArray(students) ? students : [])
        .filter(student => student && text(student.email))
        .map(student => ({ student, email: lower(student.email), nome: displayName(student) }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }) || a.email.localeCompare(b.email));
    const markOf = (email, lesson) => {
        const rec = attendanceUtil.effectiveDayRecord(byStudentDay.get(`${email}|${lesson.date}`) || []);
        if (!rec) return { mark: '', conta: null };
        const aula = attendanceUtil.recordAulas(rec).find(item => validOrdem(item && item.ordem) === lesson.ordem);
        if (!aula) return { mark: '', conta: null };
        const status = text(aula.status).toLowerCase();
        const mark = MARK_BY_STATUS[status] || '';
        if (mark === 'P') return { mark, conta: 'presente' };
        if (!mark) return { mark, conta: null };
        if (attendanceUtil.aulaCountsAsFalta(aula, rec.justificativa || null)) return { mark, conta: 'falta' };
        return { mark: mark === 'J' ? MARK_ABONADA : mark, conta: null };
    };

    const out = chosen.map(id => {
        const own = lessons.filter(lesson => lesson.disciplinaId === id);
        const found = disciplinas.find(item => text(item.id) === id) || null;
        const alunos = roster.map(({ student, email, nome }) => {
            const marcas = {};
            let presencas = 0;
            let faltas = 0;
            let justificadas = 0;
            let abonadas = 0;
            own.forEach(lesson => {
                const { mark, conta } = markOf(email, lesson);
                marcas[lessonId(lesson.date, lesson.ordem)] = mark;
                // justificadas: todas (as que contam e as abonadas); abonadas: só as que não contam.
                if (mark === 'J' || mark === MARK_ABONADA) justificadas += 1;
                if (mark === MARK_ABONADA) abonadas += 1;
                if (conta === 'presente') presencas += 1;
                else if (conta === 'falta') faltas += 1;
            });
            return {
                nome,
                matricula: text(student.matricula),
                situacao: text(student.status) || 'Ativo',
                marcas,
                presencas,
                faltas,
                justificadas,
                abonadas,
                frequencia: presencas + faltas ? Math.round((presencas / (presencas + faltas)) * 100) : null,
            };
        });
        return {
            id,
            nome: nameOf(id),
            professor: found ? text(found.professor) : '',
            cargaHoraria: found && Number.isInteger(found.cargaHoraria) ? found.cargaHoraria : null,
            noCurso: !id || !!found,
            previstas: planned ? (previstas.get(id) || 0) : 0,
            previstasAteHoje: mesDeHoje ? (plannedToday ? (previstasHoje.get(id) || 0) : 0) : null,
            dadas: own.length,
            aulas: own.map(lesson => ({ date: lesson.date, ordem: lesson.ordem, inicio: lesson.inicio, chamada: lesson.chamada, reposicao: lesson.reposicao })),
            alunos,
            conteudos: own.map(lesson => ({ date: lesson.date, ordem: lesson.ordem, conteudo: lesson.conteudo, atividade: lesson.atividade, chamada: lesson.chamada, reposicao: lesson.reposicao })),
        };
    });

    // Avisos do documento.
    const avisos = [];
    const brDate = date => date.split('-').reverse().join('/');
    if (!term) {
        avisos.push('A turma não tem período letivo: as aulas previstas são as da grade da semana no mês, sem os dias não letivos cadastrados.');
    } else if (!planned) {
        avisos.push(`O mês está fora do período letivo ${text(term.nome) || 'da turma'} (${brDate(term.inicio)} a ${brDate(term.fim)}): nenhuma aula prevista.`);
    } else if (term.inicio > de || term.fim < ate) {
        avisos.push(`O período letivo ${text(term.nome) || 'da turma'} vai de ${brDate(term.inicio)} a ${brDate(term.fim)}: as aulas previstas contam só os dias dentro dele.`);
    }
    const onlyPresenceDays = new Set(records
        .filter(record => record.origin !== 'chamada' && !attendanceUtil.isIgnoredNonSchoolRecord(record))
        .map(record => text(record.date))
        .filter(date => !callDates.has(date) && !lessons.some(lesson => lesson.date === date)));
    if (onlyPresenceDays.size) {
        avisos.push(`${onlyPresenceDays.size === 1 ? 'Em 1 dia' : `Em ${onlyPresenceDays.size} dias`} do mês há presença sem a chamada da turma (acesso do aluno ou marcação individual): ${onlyPresenceDays.size === 1 ? 'esse dia não entra' : 'esses dias não entram'} no diário. Faça a chamada para que conte como aula dada.`);
    }
    const shown = out.flatMap(item => item.aulas);
    const semConteudo = out.reduce((sum, item) => sum + item.conteudos.filter(entry => !entry.conteudo && !entry.atividade).length, 0);
    if (semConteudo) avisos.push(`${semConteudo === 1 ? '1 aula dada está' : `${semConteudo} aulas dadas estão`} sem o conteúdo ministrado no diário.`);
    const semChamada = shown.filter(lesson => !lesson.chamada).length;
    if (semChamada) avisos.push(semChamada === 1 ? '1 aula tem conteúdo no diário e não tem chamada: faça a chamada dela.' : `${semChamada} aulas têm conteúdo no diário e não têm chamada: faça a chamada delas.`);
    out.filter(item => item.id && !item.noCurso).forEach(item => {
        avisos.push(`A disciplina ${item.id} não existe mais no curso: as aulas dela aparecem com o código.`);
    });
    if (!out.length) avisos.push('Nenhuma aula prevista nem dada neste mês.');

    const termView = academicCalendar.termSummary(term);
    return {
        ok: true,
        view: {
            courseId: text(cls.courseId),
            studentClass: text(cls.name),
            curso: { id: text(course && course.id) || text(cls.courseId), nome: text(course && course.name) },
            turma: { nome: text(cls.name), periodo: text(cls.period) },
            mes: `${de.slice(0, 7)}`,
            de,
            ate,
            hoje: mesDeHoje ? hoje : null,
            periodoLetivo: termView,
            professores: (Array.isArray(professores) ? professores : []).map(text).filter(Boolean),
            encerrada: academicCalendar.isClassClosed(cls),
            totais: {
                previstas: out.reduce((sum, item) => sum + item.previstas, 0),
                previstasAteHoje: mesDeHoje ? out.reduce((sum, item) => sum + (item.previstasAteHoje || 0), 0) : null,
                dadas: out.reduce((sum, item) => sum + item.dadas, 0),
                alunos: roster.length,
            },
            disciplinas: out,
            avisos,
        },
    };
}

module.exports = {
    DIARY_SCHEMA_VERSION,
    DIARY_LIMITS,
    DIARY_EDIT_SESSION_MS,
    DIARY_ID_PATTERN,
    newDiaryId,
    normalizeLesson,
    storedLessons,
    diaryVersion,
    findDiary,
    hasClassCallOnDate,
    diaryGrade,
    gradeLessons,
    diaryDayView,
    mergeDiaryLessons,
    changedLessons,
    shouldAuditDiaryChange,
    saveDiaryDay,
    monthRange,
    diaryMonthView,
};
