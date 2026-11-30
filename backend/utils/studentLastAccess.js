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
// Com as sessões persistidas da fase 2, o aluno entra uma vez e usa o portal por dias sem
// fazer login de novo: olhar só o login o punha como "sem acesso" enquanto o Dashboard
// dizia que ele acessou.
const { studentSessionByEmail } = require('./authSessions.js');
const { sessionLastSeen } = require('./studentSessions.js');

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

module.exports = { moduleAccessIndex, studentLastAccessMs, toMs };
