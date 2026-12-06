// ---------------------------------------------------------------------------
// Chamada e presença no painel: marcar, lista do dia, lote, exportação e comprovantes de
// justificativa. Saiu do admin.js na divisão por domínio (fase 4, F1b; ENG-11, decisão
// D10 do G5) sem mudar comportamento: as rotas, a ordem entre as que atendem o mesmo
// pedido, os middlewares e as respostas são os de antes (test/backend/rotas-ordem.test.js
// confere a pilha). Montado em admin.js por createAdminAttendanceRouter(deps), com os
// ajudantes de envio de arquivo de utils/adminUploads.js (uploadForRequest, sendUploadError,
// rejectInvalidUpload, uploadDir).
//
// POST   /api/admin/student/attendance/mark
// GET    /api/admin/attendance/roster
// POST   /api/admin/attendance/bulk
// GET    /api/admin/attendance/export
// POST   /api/admin/attendance/justification-upload
// GET    /api/admin/attendance/justification-file
// ---------------------------------------------------------------------------
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../database.js');
const {
    validateAdmin,
    findClassByNameAndCourse,
    adminCanAccessCourse,
    adminCanAccessClass,
    filterStudentsForAdmin,
    adminCanAccessStudent,
    guarded,
} = require('../middlewares.js');
const {
    DEFAULT_STATUS,
    isClosedStudentStatus,
    lastStatusChangeIndex,
    studentStatusSince,
} = require('../utils/students.js');
// Grupos da turma (P5-S5): aviso e evento com destino 'grupo' e a chamada por grupo
// (contrato "classGroups": grupos só por utils/classGroups.js).
const groupRules = require('../utils/classGroups.js');
const { buildCsv, isEmptyInput, mergedStudentsOf } = require('../utils/gradebook.js');
const fileStore = require('../utils/storage.js');
const settingsUtil = require('../utils/settings.js');
const { assertClassOpen, dayStatus, weeklyLessons } = require('../utils/academicCalendar.js');
const studentIdentity = require('../utils/studentIdentity.js');
const attendanceUtil = require('../utils/attendance.js');
const { adminIdField, body, query, str } = require('../utils/inputSchema.js');
const { studentBelongsToClass, studentClassNames } = require('../utils/classMembership.js');

// Entrada das rotas do professor que respondiam 500 com um campo de tipo errado (fase 2,
// H9b: ENG-03, ENG-04): só tipo e tamanho (utils/inputSchema.js), escritos a partir do
// que as telas mandam. A sessão e a permissão já foram conferidas antes (adminRbacGuard);
// a presença de cada campo continua com a rota, com as mensagens de antes. Os campos
// opcionais (adminIdField, adminTextField, adminEmailField) vêm de utils/inputSchema.js.

// Data real no formato AAAA-MM-DD (recusa 2026-02-31, 31/02/2026 etc.).
function isValidIsoDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// O registro é do aluno naquela turma e data, do jeito que a chamada mostra? Registro sem
// curso ou sem turma, de versões antigas (ou de turma sem curso), também conta. É o mesmo
// filtro para mostrar (roster), para substituir (bulk) e para a marcação individual:
// assim o registro antigo que a chamada mostra sai quando ela é regravada, em vez de
// ficar ao lado do novo e contar duas vezes na frequência. O registro arquivado na
// mesclagem de cadastros (C22, attendanceUtil.isArchivedAttendanceRecord) fica de fora:
// a chamada não o mostra e, ao regravar o dia, ele continua guardado (nunca apagar).
function _isRosterDayRecord(a, email, date, className, courseId) {
    return !!a && a.studentEmail === email && a.date === date && !attendanceUtil.isArchivedAttendanceRecord(a)
        && (!courseId || !a.courseId || String(a.courseId) === courseId)
        && (!a.studentClass || a.studentClass === className);
}

function _rosterDayRecords(email, date, className, courseId) {
    return (db.memory.attendance || []).filter(a => _isRosterDayRecord(a, email, date, className, courseId));
}

// O aluno entra na chamada desta data? Ativo (ou Bloqueado) sempre. Cadastro encerrado
// (Inativo, Concluído, Transferido, Evadido, Anonimizado) sai das datas novas (H7b): só
// com registro na data ou em data anterior à mudança de situação
// (attendanceUtil.closedStudentListedOn). A data da mudança é o statusChangedAt gravado
// pelo Desligar aluno (H7c) ou, para quem foi desligado antes da atualização, a última
// alteração de "Status" do cadastro na auditoria (studentStatusSince): a chamada
// atrasada de quando ele ainda estava na turma continua possível.
// sinceOf: _closedSinceResolver() do pedido (o índice da auditoria é montado uma vez só,
// e só se algum encerrado sem statusChangedAt precisar dele).
function _closedSinceResolver() {
    let index = null;
    return student => studentStatusSince(student, student && student.statusChangedAt ? null : (index || (index = lastStatusChangeIndex(db.memory.auditLogs))));
}

function _rosterListsStudent(student, { date, hasRecord, timezone, sinceOf }) {
    if (!isClosedStudentStatus(student && student.status)) return true;
    if (hasRecord) return true;
    const since = (sinceOf || _closedSinceResolver())(student);
    return attendanceUtil.closedStudentListedOn({ hasRecord, date, statusChangedAt: since, timezone });
}

// Presença automática (acesso do aluno) para o professor conferir: a do próprio registro
// do login, a guardada (loginAccess) na chamada que o substituiu ou a de um registro do
// login que continua ao lado de uma marcação individual.
function _rosterLoginAccess(rec, recs = []) {
    if (!rec) return null;
    const via = source => (source === 'heartbeat' ? 'sessão aberta' : 'login');
    if (rec.loginAccess && typeof rec.loginAccess === 'object') {
        return { hora: rec.loginAccess.horaAcesso || '', ip: rec.loginAccess.ip || '', via: via(rec.loginAccess.source) };
    }
    const login = rec.origin === 'login' ? rec : recs.find(a => a && a.origin === 'login');
    return login ? { hora: login.horaAcesso || '', ip: login.ip || '', via: via(login.source) } : null;
}

function _studentInClass(student, className, courseId) {
    const cn = String(className || '').trim();
    if (!cn) return false;
    const list = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    return list.some(c => {
        const name = typeof c === 'string' ? c : (c && (c.name || c.className));
        const assignedCourse = typeof c === 'object' && c ? c.courseId : (student.courseId || student.currentCourseId);
        return name === cn && (!courseId || !assignedCourse || String(assignedCourse) === String(courseId));
    });
}

// Grade da semana da turma na data (dayStatus(...).aulasGrade) enriquecida com nome e
// cor da disciplina.
function _gradeAulasForRoster(gradeAulas, course) {
    const discById = {};
    ((course && course.disciplinas) || []).forEach(d => { discById[d.id] = d; });
    return (gradeAulas || []).map(a => ({
        ordem: a.ordem,
        inicio: a.inicio || '',
        disciplinaId: a.disciplinaId || '',
        disciplinaNome: (discById[a.disciplinaId] && discById[a.disciplinaId].nome) || '',
        cor: (discById[a.disciplinaId] && discById[a.disciplinaId].cor) || '',
    }));
}

// Chamada por grupo (P5-S5, D18): groupId vazio é a turma inteira, como sempre. Com o id
// de um grupo ativo da turma, a chamada mostra, grava e exporta só os membros dele (os que
// ainda estão na turma, com o cadastro encerrado também, que a chamada mostra nas datas em
// que ele tem registro). Devolve { members: Set | null, group } ou { status, error, code }.
// Tipo e tamanho do groupId (inputSchema): um objeto ou uma lista (?groupId=a&groupId=b)
// recebe 400 com o campo, em vez de virar texto e cair num 404 enganoso.
const ATTENDANCE_GROUP_QUERY = query({ groupId: adminIdField('grupo') });

const ATTENDANCE_GROUP_BODY = body({ groupId: adminIdField('grupo') });

function _attendanceGroupFilter(groupId, courseId, className) {
    const id = String(groupId || '').trim();
    if (!id) return { members: null, group: null };
    const cls = { courseId: String(courseId || ''), studentClass: String(className || '') };
    const group = cls.courseId ? groupRules.activeGroupInClass(db.memory, cls, id) : null;
    if (!group) return { status: 404, error: 'Grupo não encontrado nesta turma (ele pode ter sido arquivado).', code: 'group_not_found' };
    return { group, members: new Set(groupRules.groupMemberEmails(db.memory, group, { cls, includeClosed: true })) };
}

// Origem do registro como o professor lê ("login" é a presença automática pelo acesso).
const ATT_ORIGIN_LABEL = { chamada: 'Chamada', manual: 'Manual', login: 'Automática (acesso do aluno)' };

// Coluna "Fora da frequência" do registro arquivado na mesclagem de cadastros (C22).
const MERGED_ATTENDANCE_EXPORT_NOTE = 'Sim: registro do cadastro mesclado (vale o do mesmo dia no cadastro que ficou)';

// Exporta presença da turma em CSV (uma linha por aula; respeita período opcional).
// Turma do curso (FUN-09, B11): com courseId, só os alunos da turma daquele curso e só as
// linhas daquele curso (registro antigo sem curso continua entrando, como na chamada);
// sem courseId (tela antiga), a turma precisa ser a única com esse nome, senão 400
// course_required: antes, a turma homônima de outro curso entrava na planilha. from e to
// ('AAAA-MM-DD', a tela manda o mês atual por padrão) limitam as datas; data que não
// existe (2026-11-31) responde 400 com o campo, em vez de exportar o histórico inteiro.
// Parâmetros conferidos por inputSchema (tipo e tamanho; repetido na URL vale o último,
// como diz a API.md).
const ATTENDANCE_EXPORT_QUERY = query({
    studentClass: str({ max: 100, label: 'turma' }),
    courseId: str({ max: 100, label: 'curso' }),
    from: str({ max: 10, label: 'início do período' }),
    to: str({ max: 10, label: 'fim do período' }),
    // Exportar só um grupo da turma (P5-S5, C19).
    groupId: adminIdField('grupo'),
});

function createAdminAttendanceRouter({ uploadForRequest, sendUploadError, rejectInvalidUpload, uploadDir } = {}) {
    if (typeof uploadForRequest !== 'function' || typeof sendUploadError !== 'function' || typeof rejectInvalidUpload !== 'function' || !uploadDir) {
        throw new Error('Dependências de upload inválidas para adminAttendance.');
    }

    const router = express.Router();

    // Marcar presença manualmente (Fase 4). Valida e-mail, data e matrícula (CONF-14).
    // Toda marcação fica na auditoria (attendance_marked, H7b) com os registros que o dia
    // já tinha e o novo; a marcação não apaga nada (a chamada do dia, se houver, continua
    // valendo na frequência por cima da manual, e a entrada diz isso). Cadastro encerrado
    // só recebe marcação numa data em que a chamada ainda o mostra (com registro, ou antes
    // do desligamento), a mesma regra da chamada (H7b).
    router.post('/api/admin/student/attendance/mark', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const body = req.body || {};
            if (typeof body.email !== 'string' || !body.email.trim()) return res.status(400).json({ error: 'E-mail do aluno é obrigatório.' });
            const email = body.email.trim().toLowerCase();
            let date = settingsUtil.today();
            if (!isEmptyInput(body.date)) {
                if (!isValidIsoDate(body.date)) return res.status(400).json({ error: 'Data inválida. Informe uma data real no formato AAAA-MM-DD.' });
                date = body.date;
            }
            if (body.studentClass !== undefined && body.studentClass !== null && typeof body.studentClass !== 'string') {
                return res.status(400).json({ error: 'Turma inválida.' });
            }
            if (body.courseId !== undefined && body.courseId !== null && typeof body.courseId !== 'string') {
                return res.status(400).json({ error: 'Curso inválido.' });
            }
            if (!Array.isArray(db.memory.attendance)) db.memory.attendance = [];
            const student = (db.memory.students || []).find(s => s.email && s.email.toLowerCase() === email);
            if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
            if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Aluno fora do seu escopo.' });
            const requestedClass = String(body.studentClass || '').trim();
            const requestedCourse = String(body.courseId || '').trim();
            const studentClass = requestedClass || studentClassNames(student)[0] || '';
            if (!studentClass) return res.status(400).json({ error: 'O aluno não está matriculado em nenhuma turma.' });
            if (!studentBelongsToClass(student, studentClass, requestedCourse)) return res.status(400).json({ error: 'O aluno não está matriculado nesta turma.' });
            const membershipCourse = (Array.isArray(student.classes) ? student.classes : [])
                .find(entry => entry && typeof entry === 'object' && (entry.name || entry.className) === studentClass && (!requestedCourse || !entry.courseId || entry.courseId === requestedCourse));
            const courseId = requestedCourse || String(membershipCourse?.courseId || student.courseId || '');
            // Marca presente em todas as aulas da grade do dia (fallback: 1 aula).
            const cls = findClassByNameAndCourse(db.memory.classes || [], studentClass, courseId)
                || (db.memory.classes || []).find(c => c.name === studentClass);
            // Turma encerrada não recebe presença.
            if (!assertClassOpen(cls, { res })) return;
            // A grade da semana mesmo em dia não letivo: quem marca a presença num feriado
            // (reposição) marca de propósito, e a marcação conta na frequência (D13 do P2).
            const gradeAulas = weeklyLessons(cls, date);
            const aulas = (gradeAulas.length ? gradeAulas : [{ ordem: 1, inicio: '', disciplinaId: '' }])
                .map(a => ({ ordem: a.ordem, disciplinaId: a.disciplinaId || '', inicio: a.inicio || '', status: 'presente', hora: '' }));
            const now = Date.now();
            // Registros do aluno naquele dia que a chamada da turma mostra.
            const previous = _rosterDayRecords(email, date, studentClass, courseId);
            if (!_rosterListsStudent(student, { date, hasRecord: previous.length > 0, timezone: settingsUtil.getSettings().timezone })) {
                return res.status(409).json({
                    code: 'student_closed',
                    error: `O cadastro deste aluno está encerrado (${String(student.status || '').trim()}). A presença só pode ser marcada numa data em que ele ainda estava na turma.`,
                });
            }
            const record = {
                id: 'att_' + now + '_' + Math.random().toString(36).slice(2, 8),
                studentEmail: email,
                studentClass,
                courseId,
                date,
                origin: 'manual',
                aulas,
                justificativa: null,
                markedBy: (matchedAdmin && matchedAdmin.email) || 'admin',
                timestamp: now,
            };
            db.memory.attendance.push(record);
            attendanceUtil.recordAttendanceAudit(db.memory, {
                req, actor: matchedAdmin, action: 'attendance_marked',
                studentEmail: email, courseId, studentClass, date,
                before: previous, after: record, timestamp: now,
            });
            db.save();
            res.json({ success: true, date });
        });
    });

    // Roster da chamada: grade do dia + aulas já marcadas por aluno.
    // Dia não letivo e fora do período letivo da turma (FUN-15): naoLetivo ({ id, nome,
    // tipo, tipoRotulo, inicio, fim, escopo }) ou foraDoPeriodo vêm preenchidos, a grade da
    // semana vem em aulasGrade e aulas vem [] (a tela mostra a faixa sem a grade), até o
    // pedido com ?mesmoAssim=1 ("Fazer chamada mesmo assim": reposição), que traz a grade em
    // aulas como num dia letivo; a chamada salva assim conta na frequência. Já há chamada ou
    // marcação individual naquela data (de algum aluno da lista): o roster entra sozinho no
    // "mesmo assim" (chamadaNoDia: true), para quem volta ao dia ver a chamada salva e não a
    // tela de dia sem aula. Só a presença automática do login não conta (não é lançamento).
    router.get('/api/admin/attendance/roster', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const checkedQuery = ATTENDANCE_GROUP_QUERY.check(req, res);
            if (!checkedQuery) return;
            const className = String(req.query.studentClass || '').trim();
            const courseId = String(req.query.courseId || '').trim();
            const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : settingsUtil.today();
            if (!className) return res.status(400).json({ error: 'Turma é obrigatória.' });
            const cls = findClassByNameAndCourse(db.memory.classes || [], className, courseId)
                || (db.memory.classes || []).find(c => c.name === className);
            const groupCourseId = courseId || (cls && cls.courseId) || '';
            const groupFilter = _attendanceGroupFilter(checkedQuery.groupId, groupCourseId, className);
            if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
            const course = (db.memory.courses || []).find(c => String(c.id) === courseId);
            const cfg = attendanceUtil.effectiveAttendanceConfig(cls);
            const mesmoAssim = ['1', 'true', 'sim'].includes(String(req.query.mesmoAssim || '').trim().toLowerCase());
            const dia = dayStatus(db.memory, cls, date);
            const aulasGrade = _gradeAulasForRoster(dia.aulasGrade, course);
            const semAulaNoCalendario = !!(dia.naoLetivo || dia.foraDoPeriodo);
            const timezone = settingsUtil.getSettings().timezone;
            const sinceOf = _closedSinceResolver();
            const alunosDaTurma = filterStudentsForAdmin((db.memory.students || []).filter(s => _studentInClass(s, className, courseId)
                && (!groupFilter.members || groupFilter.members.has(String(s.email || '').toLowerCase()))), matchedAdmin)
                .map(s => ({ s, recs: _rosterDayRecords((s.email || '').toLowerCase(), date, className, courseId) }));
            const chamadaNoDia = semAulaNoCalendario && alunosDaTurma.some(({ recs }) => recs.some(rec => rec && rec.origin !== 'login'));
            const comGrade = !semAulaNoCalendario || mesmoAssim || chamadaNoDia;
            const gradeAulas = comGrade ? aulasGrade : [];

            const roster = alunosDaTurma
                .map(({ s, recs }) => {
                    const email = (s.email || '').toLowerCase();
                    // Cadastro encerrado fica fora das datas novas (H7b).
                    if (!_rosterListsStudent(s, { date, hasRecord: recs.length > 0, timezone, sinceOf })) return null;
                    // O registro que vale no dia (o mesmo da frequência): chamada, manual, login.
                    const rec = attendanceUtil.effectiveDayRecord(recs);
                    // Aulas salvas têm prioridade; senão, monta a partir da grade (padrão presente).
                    let aulas;
                    if (rec && Array.isArray(rec.aulas) && rec.aulas.length) {
                        aulas = rec.aulas;
                    } else if (rec) {
                        aulas = attendanceUtil.recordAulas(rec); // registro legado (1 aula)
                    } else {
                        aulas = gradeAulas.map(a => ({ ordem: a.ordem, disciplinaId: a.disciplinaId, inicio: a.inicio, status: 'presente', hora: '' }));
                    }
                    // Frequência acumulada do aluno (todas as datas), para o selo de risco
                    // na chamada. Dedupe por data evita contar login + chamada no mesmo dia.
                    const histRecs = attendanceUtil.dedupeByDate((db.memory.attendance || []).filter(a =>
                        a.studentEmail === email && (!courseId || !a.courseId || String(a.courseId) === courseId)));
                    const stats = attendanceUtil.computeAttendanceStats(histRecs);
                    const freq = stats.frequenciaGeral;
                    return {
                        email: s.email,
                        name: s.name || '',
                        nomeSocial: s.nomeSocial || '',
                        matricula: s.matricula || '',
                        origin: rec ? (rec.origin || '') : '',
                        // Situação do cadastro: o encerrado só aparece aqui com registro na data
                        // (ou em data anterior ao desligamento), e a tela mostra a situação.
                        situacao: s.status || DEFAULT_STATUS,
                        encerrado: isClosedStudentStatus(s.status),
                        // Presença automática (acesso do aluno): hora, IP e origem para o
                        // professor conferir antes de concluir a chamada (CRIT-02). Depois que
                        // a chamada substitui o registro do login, vem do loginAccess guardado.
                        acessoAutomatico: _rosterLoginAccess(rec, recs),
                        salvo: !!rec,
                        concluida: !!(rec && rec.concluida),
                        aulas,
                        justificativa: (rec && rec.justificativa) || null,
                        observacao: (rec && rec.observacao) || '',
                        frequencia: freq,
                        faltasAcumuladas: stats.faltasContam,
                        emRisco: freq != null && freq < cfg.limiarRiscoPct,
                    };
                })
                .filter(Boolean)
                .sort((a, b) => (a.nomeSocial || a.name).localeCompare(b.nomeSocial || b.name, 'pt-BR'));
            res.json({
                studentClass: className, courseId, date,
                weekday: attendanceUtil.weekdayOf(date),
                toleranciaMin: cfg.toleranciaMin, limiarRiscoPct: cfg.limiarRiscoPct,
                disciplinas: (course && course.disciplinas) || [],
                aulas: gradeAulas,
                aulasGrade,
                naoLetivo: dia.naoLetivo,
                foraDoPeriodo: dia.foraDoPeriodo,
                periodoLetivo: dia.periodo,
                mesmoAssim: semAulaNoCalendario && comGrade,
                chamadaNoDia,
                // Grupo da chamada (null = turma inteira) e os grupos ativos da turma para o
                // seletor "Toda a turma | grupo" (P5-S5).
                grupo: groupFilter.group ? groupRules.groupLabel(db.memory, groupFilter.group.id) : null,
                grupos: groupCourseId ? groupRules.groupOptionsForClass(db.memory, { courseId: groupCourseId, studentClass: className }).map(({ membros, ...group }) => group) : [],
                roster,
            });
        });
    });

    // Salva a chamada de uma turma numa data (upsert por aluno/data) — por aula.
    // Cada gravação substitui o registro do dia de cada aluno por um novo (id novo), como
    // sempre; a tela manda a turma inteira a cada autosave. O que se perdia vai para a
    // auditoria (H7b): quando a situação muda depois da conclusão, sobre a presença
    // automática ou a marcação individual, por outra pessoa ou mais de 15 min depois da
    // versão de referência, fica uma entrada attendance_changed com antes e depois
    // (attendanceUtil.shouldAuditAttendanceChange). O rascunho do mesmo professor (autosave
    // a cada 2 s) não vira entrada. A hora da primeira conclusão (concludedAt), o acesso do
    // login substituído (loginAccess) e a versão de referência (baseVersion: de onde, de
    // quem e de quando é a situação) passam de versão em versão, para o autosave que
    // regrava o aluno sem mudar nada não apagar a origem da situação.
    router.post('/api/admin/attendance/bulk', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            if (!ATTENDANCE_GROUP_BODY.check(req, res)) return;
            const className = String(req.body.studentClass || '').trim();
            const courseId = String(req.body.courseId || '').trim();
            const date = isValidIsoDate(req.body.date) ? req.body.date : null;
            const entries = Array.isArray(req.body.entries) ? req.body.entries : null;
            // Rascunho (autosave) x chamada concluída. Ambos contam na frequência —
            // `concluida` é só o marcador de workflow que a tela de chamada exibe.
            const concluida = req.body.concluida === true;
            if (!className || !courseId || !date || !entries) return res.status(400).json({ error: 'Curso, turma, data e lançamentos são obrigatórios.' });
            // Turma encerrada não recebe chamada.
            if (!assertClassOpen(findClassByNameAndCourse(db.memory.classes || [], className, courseId), { res })) return;
            // Chamada de um grupo (P5-S5): só os membros são gravados; quem não é do grupo
            // fica como estava (conta em skipped).
            const groupFilter = _attendanceGroupFilter(req.body.groupId, courseId, className);
            if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
            if (!Array.isArray(db.memory.attendance)) db.memory.attendance = [];
            const now = Date.now();
            const markedBy = (matchedAdmin && matchedAdmin.email) || 'admin';
            const timezone = settingsUtil.getSettings().timezone;
            const sinceOf = _closedSinceResolver();

            // Lançamentos válidos, um por aluno (repetido no mesmo pedido: vale o último).
            const studentsByEmail = new Map();
            (db.memory.students || []).forEach(s => { if (s && s.email) studentsByEmail.set(String(s.email).toLowerCase(), s); });
            const pending = new Map();
            const outsideGroup = new Set();
            entries.forEach(entry => {
                const email = String(entry && entry.email || '').trim().toLowerCase();
                if (!email) return;
                const student = studentsByEmail.get(email);
                if (!student || !_studentInClass(student, className, courseId)) return;
                if (groupFilter.members && !groupFilter.members.has(email)) { outsideGroup.add(email); return; }
                pending.delete(email);
                pending.set(email, { entry, student });
            });

            // Uma passada pela presença: sai o registro daquele dia que a chamada desta turma
            // mostra para cada aluno lançado (inclusive o do login automático e o antigo sem
            // curso ou sem turma), guardado para a auditoria.
            const removedByEmail = new Map();
            const kept = [];
            db.memory.attendance.forEach(a => {
                const email = a && a.studentEmail;
                if (email && pending.has(email) && _isRosterDayRecord(a, email, date, className, courseId)) {
                    if (!removedByEmail.has(email)) removedByEmail.set(email, []);
                    removedByEmail.get(email).push(a);
                    return;
                }
                kept.push(a);
            });

            const added = [];
            let saved = 0;
            let skipped = outsideGroup.size;
            pending.forEach(({ entry, student }, email) => {
                // Cadastro encerrado que a chamada desta data não mostra (página aberta antes
                // do desligamento) não ganha registro novo. Sem registro na data, também não
                // havia nada para tirar.
                const previous = removedByEmail.get(email) || [];
                if (!_rosterListsStudent(student, { date, hasRecord: previous.length > 0, timezone, sinceOf })) { skipped++; return; }
                const aulas = attendanceUtil.sanitizeAulas(entry.aulas);
                const temJustificada = aulas.some(a => a.status === 'justificada');
                const justificativa = temJustificada ? attendanceUtil.sanitizeJustificativa(entry.justificativa) : null;
                const observacao = String((entry && entry.observacao) || '').slice(0, 500);
                const record = {
                    id: 'att_' + now + '_' + Math.random().toString(36).slice(2, 8),
                    studentEmail: email,
                    studentClass: className,
                    courseId: courseId || (student.classes && student.classes[0] && student.classes[0].courseId) || '',
                    date,
                    origin: 'chamada',
                    concluida,
                    aulas,
                    justificativa,
                    observacao,
                    markedBy,
                    timestamp: now,
                    // Chamada de um grupo (P5-S5): marca o registro, para o "Precisa de você" só
                    // dar a chamada do dia como concluída quando a turma toda foi coberta.
                    ...(groupFilter.group ? { grupoId: String(groupFilter.group.id) } : {}),
                    ...attendanceUtil.attendanceCarryOver(previous, { concluida, now }),
                };
                const prev = attendanceUtil.effectiveDayRecord(previous);
                const audited = attendanceUtil.shouldAuditAttendanceChange(prev, record, markedBy, now);
                Object.assign(record, attendanceUtil.attendanceBaseVersionFields(prev, record, { audited }));
                if (audited) {
                    attendanceUtil.recordAttendanceAudit(db.memory, {
                        req, actor: matchedAdmin, action: 'attendance_changed',
                        studentEmail: email, courseId: record.courseId, studentClass: className, date,
                        before: previous, after: record, timestamp: now,
                    });
                }
                added.push(record);
                saved++;
            });
            db.memory.attendance = kept.concat(added);
            db.save();
            res.json({ success: true, saved, skipped, concluida, ...(groupFilter.group ? { groupId: groupFilter.group.id, foraDoGrupo: outsideGroup.size } : {}) });
        });
    });

    router.get('/api/admin/attendance/export', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const params = ATTENDANCE_EXPORT_QUERY.check(req, res);
            if (!params) return undefined;
            const className = params.studentClass || '';
            if (!className) return res.status(400).json({ error: 'Turma é obrigatória.' });
            const from = params.from || null;
            const to = params.to || null;
            if (from && !isValidIsoDate(from)) return res.status(400).json({ success: false, error: 'O início do período não é uma data válida. Use uma data real no formato AAAA-MM-DD.', field: 'from' });
            if (to && !isValidIsoDate(to)) return res.status(400).json({ success: false, error: 'O fim do período não é uma data válida. Use uma data real no formato AAAA-MM-DD.', field: 'to' });
            if (from && to && from > to) return res.status(400).json({ error: 'O início do período é depois do fim.', field: 'from' });
            let courseId = params.courseId || '';
            const sameName = (db.memory.classes || []).filter(c => c && c.name === className);
            if (courseId) {
                if (!sameName.some(c => String(c.courseId || '') === courseId)) return res.status(404).json({ error: 'Turma não encontrada neste curso.', field: 'courseId' });
            } else if (sameName.length > 1) {
                return res.status(400).json({ error: 'Há turmas com este nome em mais de um curso: informe o curso.', field: 'courseId', code: 'course_required' });
            } else if (sameName.length === 1) {
                courseId = String(sameName[0].courseId || '');
            }
            // Exportar a chamada de um grupo (P5-S5): só as linhas dos membros. O grupo é da
            // turma do curso informado (ou da única turma com esse nome, resolvida acima).
            let groupFilter = { members: null, group: null };
            if (String(params.groupId || '').trim()) {
                groupFilter = _attendanceGroupFilter(params.groupId, courseId, className);
                if (groupFilter.error) return res.status(groupFilter.status).json({ error: groupFilter.error, code: groupFilter.code });
            }
            const emailsInScope = new Set(filterStudentsForAdmin((db.memory.students || []).filter(s => _studentInClass(s, className, courseId)), matchedAdmin).map(s => (s.email || '').toLowerCase())
                .filter(email => !groupFilter.members || groupFilter.members.has(email)));
            const nameByEmail = {};
            (db.memory.students || []).forEach(s => { if (s.email) nameByEmail[s.email.toLowerCase()] = (s.nomeSocial && s.nomeSocial.trim()) || s.name || ''; });
            // Nome de disciplina por curso.
            const discNome = {};
            (db.memory.courses || []).forEach(c => (c.disciplinas || []).forEach(d => { discNome[`${c.id}::${d.id}`] = d.nome; }));
            let rows = (db.memory.attendance || []).filter(a => a.studentClass === className && emailsInScope.has(a.studentEmail)
                && (!courseId || !a.courseId || String(a.courseId) === courseId));
            if (from) rows = rows.filter(a => (a.date || '') >= from);
            if (to) rows = rows.filter(a => (a.date || '') <= to);
            rows.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (nameByEmail[a.studentEmail] || '').localeCompare(nameByEmail[b.studentEmail] || '', 'pt-BR'));
            // Mesmo CSV da exportação de notas (buildCsv/csvSafe): ";", BOM para os acentos no
            // Excel e fórmula neutralizada (o nome vem do autocadastro do aluno; "=..." entre
            // aspas ainda era executado pelo Excel).
            const stLabel = { presente: 'Presente', falta: 'Falta', justificada: 'Justificada' };
            // Fora da frequência: a presença automática do login em dia não letivo (naoLetivoId)
            // fica no arquivo, com o dia que a tirou da conta; o registro arquivado na mesclagem
            // de cadastros (C22) também, com o motivo.
            const header = ['Data', 'Aluno', 'E-mail', 'Turma', 'Aula', 'Disciplina', 'Início', 'Status', 'Abonado', 'Justificativa', 'Origem', 'Fora da frequência'];
            const lines = [header];
            const nonSchoolName = new Map((Array.isArray(db.memory.nonSchoolDays) ? db.memory.nonSchoolDays : [])
                .filter(item => item && item.id).map(item => [String(item.id), String(item.nome || '').trim()]));
            rows.forEach(a => {
                const just = a.justificativa || null;
                const ignored = attendanceUtil.isIgnoredNonSchoolRecord(a);
                const foraDaFrequencia = attendanceUtil.isArchivedAttendanceRecord(a)
                    ? MERGED_ATTENDANCE_EXPORT_NOTE
                    : (ignored ? `Sim: dia não letivo${nonSchoolName.get(String(a.naoLetivoId)) ? ` (${nonSchoolName.get(String(a.naoLetivoId))})` : ''}` : '');
                const abonado = just && just.abonado ? 'Sim' : '';
                const justTxt = just ? (just.texto || just.tipo || '') : '';
                attendanceUtil.recordAulas(a).forEach(aula => {
                    lines.push([
                        a.date, nameByEmail[a.studentEmail] || '', studentIdentity.publicStudentEmail(a.studentEmail), a.studentClass,
                        aula.ordem, discNome[`${a.courseId}::${aula.disciplinaId}`] || aula.disciplinaId || '', aula.inicio || '',
                        stLabel[aula.status] || aula.status || '', aula.status === 'justificada' ? abonado : '',
                        aula.status === 'justificada' ? justTxt : '', ATT_ORIGIN_LABEL[a.origin] || a.origin || '',
                        foraDaFrequencia,
                    ]);
                });
            });
            const csv = buildCsv(lines);
            res.set('Content-Type', 'text/csv; charset=utf-8');
            const groupSuffix = groupFilter.group ? `_${String(groupFilter.group.nome || 'grupo').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '_')}` : '';
            res.set('Content-Disposition', `attachment; filename="presenca_${className.replace(/[^a-z0-9]/gi, '_')}${groupSuffix}.csv"`);
            res.send(csv);
        });
    });

    // Upload de comprovante/atestado de justificativa (PDF ou imagem)
    router.post('/api/admin/attendance/justification-upload', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            uploadForRequest().single('file')(req, res, guarded(req, res, async (err) => {
                if (err) return sendUploadError(err, req, res);
                if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
                if (rejectInvalidUpload(req, res)) return;
                const requestedCourseId = String(req.body.courseId || '').trim();
                const requestedClass = String(req.body.studentClass || '').trim();
                const requestedScope = req.body.scope === 'class' ? 'class' : 'course';
                if (!adminCanAccessCourse(matchedAdmin, requestedCourseId) || (requestedScope === 'class' && !adminCanAccessClass(matchedAdmin, requestedClass, requestedCourseId))) {
                    try { fileStore.moveToTrash(path.join(uploadDir, req.file.filename)); } catch (error) {}
                    return res.status(403).json({ error: 'Contexto de turma não autorizado.' });
                }
                const tempPath = path.join(uploadDir, req.file.filename);
                const ext = path.extname(req.file.originalname).toLowerCase();
                if (!['.pdf', '.jpg', '.jpeg', '.png', '.webp'].includes(ext)) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Envie um PDF ou imagem (jpg, png, webp).' }); }
                const email = String(req.body.studentEmail || '').trim().toLowerCase();
                const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
                if (!student) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Aluno não informado.' }); }
                if (!adminCanAccessStudent(matchedAdmin, student)) { fileStore.moveToTrash(tempPath); return res.status(403).json({ error: 'Aluno fora do seu escopo.' }); }
                const _stA = settingsUtil.getSettings();
                if (req.file.size > _stA.upload.maxSizeMb * 1024 * 1024) { fileStore.moveToTrash(tempPath); return res.status(400).json({ error: 'Arquivo excede o limite de ' + _stA.upload.maxSizeMb + ' MB.' }); }
                const rel = fileStore.storeStudentFile(student, 'atestados', req.file.originalname, tempPath);
                res.json({ success: true, file: rel, name: req.file.originalname });
            }));
        });
    });

    // Download autenticado de documento do aluno (só instrutor no escopo).
    router.get('/api/admin/attendance/justification-file', (req, res) => {
        validateAdmin(req, res, (config, matchedAdmin) => {
            const email = String(req.query.studentEmail || '').trim().toLowerCase();
            const file = String(req.query.file || '');
            const student = (db.memory.students || []).find(st => st.email && st.email.toLowerCase() === email);
            if (!student) return res.status(404).json({ error: 'Aluno não encontrado.' });
            if (!adminCanAccessStudent(matchedAdmin, student)) return res.status(403).json({ error: 'Fora do seu escopo.' });
            if (!fileStore.isInsideStudents(file)) return res.status(400).json({ error: 'Caminho inválido.' });
            const target = path.resolve(fileStore.absFromData(file));
            // Só dentro da pasta do aluno ou da pasta de um cadastro mesclado nele (C22: a
            // presença do que saiu passou para o que ficou com o comprovante na pasta do
            // outro). Citar o caminho num registro de presença não basta: justificativa.arquivo
            // vem de quem grava a chamada (POST /attendance/bulk) e abriria o atestado de um
            // aluno de outra turma (rodada 2 do C22).
            const owners = [student, ...mergedStudentsOf((db.memory.students || []).filter(Boolean), student)];
            const insideFolder = owners.some(owner => {
                const base = path.resolve(path.join(fileStore.ALUNOS_DIR, fileStore.studentFolderName(owner)));
                return target === base || target.startsWith(base + path.sep);
            });
            if (!insideFolder) return res.status(403).json({ error: 'Arquivo fora da pasta do aluno.' });
            if (!fs.existsSync(target)) return res.status(404).json({ error: 'Arquivo não encontrado.' });
            res.sendFile(target);
        });
    });

    return router;
}

module.exports = { createAdminAttendanceRouter };
