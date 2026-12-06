// Último acesso do aluno: uma conta só para o Dashboard (computeTrends, "sem acesso há +14
// dias", utils/dashboardAggregates.js) e para os relatórios "Sem acesso há N dias" e
// "Progresso da turma" (utils/reportDefinitions.js, B13 / P4-S9).
//
// Vale o mais recente entre:
// - o login (students[].lastLoginAt; lastSeenAt em cadastro antigo);
// - a abertura de apostila (moduleAccess[].timestamp);
// - a presença da sessão do portal (sessions[email].lastSeen, renovada a cada pedido do
//   aluno; fica só em memória, então depois de religar o servidor volta a valer só o
//   resto até o próximo pedido).
// A presença só acrescenta horas, nunca dias: toda sessão de aluno nasce de um login
// (studentSession.js e setupMode.js gravam lastLoginAt na mesma hora) e vale no máximo a
// "Sessão máxima" de Sistema (8 h por padrão, até 24 h; isSessionExpired), e a retomada
// depois de religar descarta a sessão vencida. Então, depois de religar, o último acesso
// de quem só usou o portal (prova, tarefa, mensagens) volta a ser o login daquela
// sessão, no máximo a Sessão máxima antes do uso real; nada grava a presença no
// cadastro a cada pedido (seria uma gravação do banco por aluno por pedido).
//
// Só contam alunos ativos (studentCountsForAccess): o cadastro desligado (Inativo,
// Transferido...) ou anonimizado não entra, e não pode entrar no portal. O Dashboard e
// o relatório "Sem acesso há N dias" usam também a mesma conta de dias
// (daysWithoutAccess): dias de calendário da escola entre a data do último acesso e
// hoje, no fuso da escola.
const { studentSessionByEmail } = require('./authSessions.js');
const { sessionLastSeen } = require('./studentSessions.js');
const schoolTime = require('./schoolTime.js');
const { isAnonymizedStudent, isClosedStudentStatus } = require('./students.js');

function lower(value) {
    return String(value === undefined || value === null ? '' : value).trim().toLowerCase();
}

// Instante em ms (número, texto só com dígitos ou data ISO); null se não der.
function toMs(value) {
    if (value === undefined || value === null || value === '') return null;
    if (value instanceof Date) return Number.isFinite(value.getTime()) && value.getTime() > 0 ? value.getTime() : null;
    const raw = typeof value === 'number' ? value : (/^\d+$/.test(String(value).trim()) ? Number(value) : Date.parse(value));
    return Number.isFinite(raw) && raw > 0 ? raw : null;
}

// Mapa e-mail (minúsculo) -> abertura de apostila mais recente (ms). emails (Set de
// e-mails minúsculos, opcional) limita aos alunos que interessam.
function moduleAccessIndex(memory, emails = null) {
    const index = new Map();
    (Array.isArray(memory && memory.moduleAccess) ? memory.moduleAccess : []).forEach(entry => {
        if (!entry) return;
        const email = lower(entry.studentEmail);
        if (!email || (emails && !emails.has(email))) return;
        const at = toMs(entry.timestamp);
        if (at !== null && at > (index.get(email) || 0)) index.set(email, at);
    });
    return index;
}

// Último acesso do aluno (ms) ou null se nunca entrou. index: o de moduleAccessIndex, para
// não percorrer moduleAccess a cada aluno.
function studentLastAccessMs(memory, student, { index = null } = {}) {
    if (!student) return null;
    const email = lower(student.email);
    const login = toMs(student.lastLoginAt) || toMs(student.lastSeenAt);
    const material = email ? ((index || moduleAccessIndex(memory, new Set([email]))).get(email) || null) : null;
    const presence = email ? sessionLastSeen(studentSessionByEmail(memory, email)) : null;
    const last = Math.max(login || 0, material || 0, presence || 0);
    return last > 0 ? last : null;
}

// O aluno entra na conta de "sem acesso"? Só o cadastro ativo (a mesma regra do filtro
// "ativos" dos relatórios, utils/reports.js): desligado ou anonimizado fica de fora.
function studentCountsForAccess(student) {
    return !!student && !isClosedStudentStatus(student.status) && !isAnonymizedStudent(student);
}

// Dias de calendário da escola entre duas datas 'AAAA-MM-DD' (to - from).
function dayDiff(from, to) {
    const toDay = value => {
        const [year, month, day] = String(value).split('-').map(Number);
        return Math.round(Date.UTC(year, month - 1, day) / 86400000);
    };
    return toDay(to) - toDay(from);
}

// { lastDate: 'AAAA-MM-DD' | null, days: número | null } do aluno: a data (no fuso da
// escola) do último acesso e quantos dias se passaram até hoje; null nos dois se nunca
// entrou. hoje: 'AAAA-MM-DD' (padrão: hoje no fuso da escola); fuso: o da escola.
function daysWithoutAccess(memory, student, { index = null, hoje = null, fuso = undefined, now = Date.now() } = {}) {
    const last = studentLastAccessMs(memory, student, { index });
    const lastDate = last ? schoolTime.schoolDateOf(last, fuso) : null;
    if (!lastDate) return { lastDate: null, days: null };
    const today = hoje || schoolTime.schoolDateOf(now, fuso);
    return { lastDate, days: Math.max(0, dayDiff(lastDate, today)) };
}

module.exports = { dayDiff, daysWithoutAccess, moduleAccessIndex, studentCountsForAccess, studentLastAccessMs, toMs };
