const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const crypto = require('crypto');
const os = require('os');
const { parseEvaluationMarkdownWithWarnings } = require('./utils/parser.js');
const { normalizeAdditionalPermissions } = require('./utils/adminPermissions.js');
const { ADMIN_ROLE_IDS, roleScopeKind } = require('./utils/adminRoles.js');
const { normalizeStoredStudentClasses } = require('./utils/students.js');
const {
    ACTIVE_APPLICATION_STATUSES,
    applicationToOnlineConfig,
    createExamApplication,
    findExamApplication,
    normalizeLegacyApplicationPause,
    normalizeLegacyStudentAdjustments,
    openApplicationPause,
} = require('./utils/examApplications.js');
const { hashExamToken } = require('./utils/examToken.js');
const { DATA_DIR, CONTENT_DIR } = require('./runtimePaths.js');
const { createDbWriter, DbWriteError, MEMORY_KINDS } = require('./utils/dbWriter.js');
const { createKeystrokeStore, KEYSTROKE_COLLECTION, KEYSTROKE_SCHEMA, KEYSTROKE_TABLE, LEGACY_KEYSTROKE_TABLE } = require('./utils/keystrokeStore.js');
const { currentRequestContext, isSoleApiRequest, trackRequestSave } = require('./utils/persistenceContext.js');
const { logError } = require('./utils/errorLog.js');
const { syncedFolderInfo } = require('./utils/syncedFolder.js');
const { clearRevokedSessionReasons, clearSessions, persistedRevocationRows, persistedSessionRows, revokeAdminSessions, revokeStudentSession, sessionRowBelongsTo } = require('./utils/authSessions.js');
const dbFile = require('./utils/dbFile.js');
const schemaMigrations = require('./utils/schemaMigrations.js');
const setupState = require('./utils/setupState.js');

function legacyHashPassword(password) {
    const salt = 'senai_salt_4.0_!@#';
    return crypto.createHash('sha256').update(password + salt).digest('hex');
}

// Senhas: formato `scrypt$<sal base64>$<hash base64>` (64 bytes, parâmetros padrão do
// Node). Os formatos antigos continuam conferindo: o hash SHA-256 legado (64 caracteres
// hexadecimais), o texto puro e `scrypt-sha256$` (scrypt sobre o hash legado, gravado
// pela proteção das senhas antigas do H5a). O login regrava em scrypt$ o que não está nele.
//
// As versões síncronas (hashPassword, verifyPassword) param a thread do servidor por
// cerca de 50 ms a cada senha: ficam só no boot (migração de senhas em texto), nos
// scripts e no modo de teste. As rotas usam hashPasswordAsync e verifyPasswordAsync, que
// rodam o scrypt no pool de threads da libuv e deixam o servidor atender os outros
// pedidos (DES-07: 40 logins juntos paravam o servidor por quase 2 s).
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_SHA256_PREFIX = 'scrypt-sha256$';

// Fila do scrypt assíncrono (DES-07). O pool de threads da libuv atende os pedidos na
// ordem em que chegam e é dividido com o sqlite3 (cada COMMIT), o fs (express.static,
// sendFile) e o zlib (compressão das respostas). Sem fila, 40 logins juntos punham 40
// scrypts na frente de tudo: o servidor não parava, mas qualquer pedido que precisasse
// do pool (até GET /api/session/status, pelo fs.stat do express.static) esperava a
// rajada inteira, cerca de 450 ms. Com no máximo SCRYPT_CONCURRENCY senhas ao mesmo
// tempo, sobram threads (e núcleos) livres para o resto, e a rajada só demora um pouco
// mais para o último aluno. O tamanho do pool vem de UV_THREADPOOL_SIZE (padrão 4); o
// launcher do Windows passa a definir a variável na etapa do Windows.
const THREADPOOL_SIZE = Math.min(1024, Math.max(1, Number.parseInt(process.env.UV_THREADPOOL_SIZE, 10) || 4));
const CPU_COUNT = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
const SCRYPT_CONCURRENCY = Math.max(1, Math.min(THREADPOOL_SIZE - 2, CPU_COUNT - 1));
let scryptRunning = 0;
const scryptWaiting = [];

function startNextScrypt() {
    const next = scryptWaiting.shift();
    if (next) next();
}

function scryptAsync(secret, salt, keyLength) {
    return new Promise((resolve, reject) => {
        const run = () => {
            scryptRunning += 1;
            let settled = false;
            const done = (err, derived) => {
                if (settled) return;
                settled = true;
                scryptRunning -= 1;
                startNextScrypt();
                if (err) reject(err); else resolve(derived);
            };
            try {
                crypto.scrypt(secret, salt, keyLength, done);
            } catch (err) {
                done(err);
            }
        };
        if (scryptRunning < SCRYPT_CONCURRENCY) run(); else scryptWaiting.push(run);
    });
}

// Estado da fila (testes e diagnóstico).
function passwordHashQueueStatus() {
    return { concurrency: SCRYPT_CONCURRENCY, running: scryptRunning, waiting: scryptWaiting.length };
}

function parseScryptValue(value, prefix) {
    const parts = value.slice(prefix.length).split('$');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const salt = Buffer.from(parts[0], 'base64');
    const expected = Buffer.from(parts[1], 'base64');
    if (!salt.length || !expected.length) return null;
    return { salt, expected };
}

// Como conferir o valor guardado: { scrypt: true, secret, salt, expected } nos formatos
// com scrypt (secret é o texto que entra no scrypt); { legacy: true } no hash SHA-256;
// {} no texto puro; null quando o valor com prefixo scrypt está ilegível (nunca confere).
function passwordCheckPlan(stored, password) {
    const value = String(stored);
    if (value.startsWith(SCRYPT_PREFIX)) {
        const parsed = parseScryptValue(value, SCRYPT_PREFIX);
        return parsed && { scrypt: true, secret: String(password), ...parsed };
    }
    if (value.startsWith(SCRYPT_SHA256_PREFIX)) {
        const parsed = parseScryptValue(value, SCRYPT_SHA256_PREFIX);
        return parsed && { scrypt: true, secret: legacyHashPassword(String(password)), ...parsed };
    }
    if (/^[0-9a-f]{64}$/i.test(value)) return { legacy: true };
    return {};
}

function uncryptedPasswordMatches(plan, stored, password) {
    if (plan.legacy) return String(stored) === legacyHashPassword(String(password));
    return String(stored) === String(password);
}

function scryptMatches(plan, actual) {
    return plan.expected.length === actual.length && crypto.timingSafeEqual(plan.expected, actual);
}

function encodeScrypt(salt, derived) {
    return `${SCRYPT_PREFIX}${salt.toString('base64')}$${derived.toString('base64')}`;
}

function hashPassword(password) {
    if (!password) return '';
    const salt = crypto.randomBytes(16);
    return encodeScrypt(salt, crypto.scryptSync(String(password), salt, SCRYPT_KEY_LENGTH));
}

function verifyPassword(stored, password) {
    if (!stored || password == null) return false;
    const plan = passwordCheckPlan(stored, password);
    if (!plan) return false;
    if (!plan.scrypt) return uncryptedPasswordMatches(plan, stored, password);
    try {
        return scryptMatches(plan, crypto.scryptSync(plan.secret, plan.salt, plan.expected.length));
    } catch (e) { return false; }
}

// Mesmo formato de hashPassword, sem parar a thread do servidor.
async function hashPasswordAsync(password) {
    if (!password) return '';
    const salt = crypto.randomBytes(16);
    return encodeScrypt(salt, await scryptAsync(String(password), salt, SCRYPT_KEY_LENGTH));
}

// Mesmo resultado de verifyPassword, sem parar a thread do servidor. Valor ilegível ou
// falha do scrypt contam como senha errada.
async function verifyPasswordAsync(stored, password) {
    if (!stored || password == null) return false;
    const plan = passwordCheckPlan(stored, password);
    if (!plan) return false;
    if (!plan.scrypt) return uncryptedPasswordMatches(plan, stored, password);
    try {
        return scryptMatches(plan, await scryptAsync(plan.secret, plan.salt, plan.expected.length));
    } catch (e) { return false; }
}

function isHashed(password) {
    return typeof password === 'string'
        && (password.startsWith(SCRYPT_PREFIX) || password.startsWith(SCRYPT_SHA256_PREFIX) || /^[0-9a-f]{64}$/i.test(password));
}

function needsPasswordRehash(password) { return typeof password === 'string' && !password.startsWith('scrypt$'); }

// Proteção dos hashes antigos (H5a, SEG-X2). O hash legado é sha256(senha + sal fixo):
// num backup vazado ele se quebra rápido, e as contas de quem não entra mais (ex-alunos)
// nunca passavam pelo login, que é onde a senha era regravada. Sem precisar da senha,
// o valor legado vira 'scrypt-sha256$<sal>$<scrypt(hash legado)>', que verifyPassword
// confere pela senha digitada (scrypt do sha256 dela); no próximo login a conta passa
// para scrypt$ (needsPasswordRehash).
// Roda no boot, antes de o servidor atender, e depois de restaurar um backup. Só toca
// valores de 64 caracteres hexadecimais: rodar de novo não muda nada (idempotente). O
// texto puro continua com a migração do boot (hashPassword), como sempre.
function isLegacyPasswordHash(value) {
    return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

// Lugares que guardam senha: alunos, contas de instrutor e a senha antiga do config.
function legacyPasswordHolders(memory) {
    const holders = [];
    (Array.isArray(memory && memory.students) ? memory.students : []).forEach(student => {
        if (student && isLegacyPasswordHash(student.password)) holders.push({ target: student, key: 'password' });
    });
    (Array.isArray(memory && memory.admins) ? memory.admins : []).forEach(admin => {
        if (admin && isLegacyPasswordHash(admin.password)) holders.push({ target: admin, key: 'password' });
    });
    const config = memory && memory.config;
    if (config && typeof config === 'object' && isLegacyPasswordHash(config.adminPassword)) {
        holders.push({ target: config, key: 'adminPassword' });
    }
    return holders;
}

function countLegacyPasswordHashes(memory = memoryDB) {
    return legacyPasswordHolders(memory).length;
}

async function protectLegacyPasswordHash(legacyHex) {
    const salt = crypto.randomBytes(16);
    const derived = await scryptAsync(String(legacyHex).toLowerCase(), salt, SCRYPT_KEY_LENGTH);
    return `${SCRYPT_SHA256_PREFIX}${salt.toString('base64')}$${derived.toString('base64')}`;
}

// Converte os hashes legados da memória e devolve quantos converteu. Não grava: quem
// chama faz o db.save(). O scrypt roda no pool de threads, pela mesma fila das senhas
// (no máximo SCRYPT_CONCURRENCY ao mesmo tempo). Um valor que mudou durante a espera
// (login que já regravou em scrypt$, troca de senha) fica como está.
async function upgradeLegacyPasswordHashes(memory = memoryDB) {
    const holders = legacyPasswordHolders(memory);
    if (!holders.length) return 0;
    const results = await Promise.all(holders.map(async holder => {
        const legacy = holder.target[holder.key];
        const protectedValue = await protectLegacyPasswordHash(legacy);
        if (holder.target[holder.key] !== legacy) return false;
        holder.target[holder.key] = protectedValue;
        return true;
    }));
    return results.filter(Boolean).length;
}

// Turmas atribuídas sem repetição e numa ordem fixa (curso, depois turma). A ordem
// não depende mais da ordem em que as turmas foram lidas do banco: depois de restaurar
// um backup (turmas regravadas em outra ordem) cada boot reordenava a lista e regravava
// as contas, e o boot deixava de ser idempotente.
function compareCodeUnits(a, b) {
    return a < b ? -1 : (a > b ? 1 : 0);
}

function uniqueSortedAssignments(assignments) {
    return [...new Map(assignments.map(item => [`${item.courseId}::${item.className}`, item])).values()]
        .sort((a, b) => compareCodeUnits(a.courseId, b.courseId) || compareCodeUnits(a.className, b.className));
}

function allClassAssignments() {
    const assignments = (memoryDB.classes || [])
        .filter(cls => cls && cls.courseId && cls.name)
        .map(cls => ({ courseId: String(cls.courseId), className: String(cls.name) }));
    return uniqueSortedAssignments(assignments);
}

function syncAdminClassAssignments() {
    const allAssignments = allClassAssignments();
    let changed = false;
    (memoryDB.admins || []).forEach(admin => {
        // Só o administrador pleno (escopo 'tudo') recebe todas as turmas; os papéis da
        // fase 3 (professor auxiliar, secretaria, coordenação) seguem o escopo do papel.
        if (!admin || roleScopeKind(admin.role || 'admin') !== 'tudo') return;
        if (!Array.isArray(admin.assignedClasses) || JSON.stringify(admin.assignedClasses) !== JSON.stringify(allAssignments)) {
            admin.assignedClasses = allAssignments.map(item => ({ ...item }));
            changed = true;
        }
        if (Array.isArray(admin.unresolvedAssignedClasses) && admin.unresolvedAssignedClasses.length) {
            admin.unresolvedAssignedClasses = [];
            changed = true;
        }
    });
    return changed;
}

function syncProfessorAssignmentReferences() {
    const schoolIds = new Set((memoryDB.schools || []).map(school => String(school && school.id || '')).filter(Boolean));
    const activeCourses = (memoryDB.courses || []).filter(course => course && !course.deleted && course.status !== 'deleted' && course.status !== 'inactive');
    const courseIds = new Set(activeCourses.map(course => String(course.id)));
    const deletedCourseIds = new Set((memoryDB.courses || [])
        .filter(course => course && (course.deleted || course.status === 'deleted' || course.status === 'inactive'))
        .map(course => String(course.id)));
    const classKeys = new Set((memoryDB.classes || [])
        .filter(cls => cls && !deletedCourseIds.has(String(cls.courseId)))
        .map(cls => `${cls.courseId}::${cls.name}`));
    let changed = false;

    (memoryDB.admins || []).forEach(account => {
        const scope = account ? roleScopeKind(account.role || 'admin') : 'tudo';
        if (!account || scope === 'tudo') return;
        const nextSchools = [...new Set((account.assignedSchoolIds || []).map(value => String(value || '').trim()).filter(id => id && schoolIds.has(id)))];
        const nextCourses = scope !== 'turmas' ? [] : [...new Set((account.assignedCourseIds || []).map(value => String(value || '').trim()).filter(id => id && courseIds.has(id)))];
        const nextClasses = scope !== 'turmas' ? [] : uniqueSortedAssignments((account.assignedClasses || [])
            .filter(value => value && typeof value === 'object')
            .map(value => ({ courseId: String(value.courseId || '').trim(), className: String(value.className || value.name || '').trim() }))
            .filter(value => classKeys.has(`${value.courseId}::${value.className}`)));

        if (JSON.stringify(account.assignedSchoolIds || []) !== JSON.stringify(nextSchools)) { account.assignedSchoolIds = nextSchools; changed = true; }
        if (JSON.stringify(account.assignedCourseIds || []) !== JSON.stringify(nextCourses)) { account.assignedCourseIds = nextCourses; changed = true; }
        if (JSON.stringify(account.assignedClasses || []) !== JSON.stringify(nextClasses)) { account.assignedClasses = nextClasses; changed = true; }
    });
    return changed;
}

// Caminhos dos arquivos de banco de dados locais legados
const DB_STUDENTS_FILE = path.join(DATA_DIR, 'db_students.json');
const DB_CLASSES_FILE = path.join(DATA_DIR, 'db_classes.json');
const DB_SUBMISSIONS_FILE = path.join(DATA_DIR, 'db_submissions.json');
const DB_NOTES_FILE = path.join(DATA_DIR, 'db_notes.json');
const DB_ANNOTATIONS_FILE = path.join(DATA_DIR, 'db_annotations.json');
const DB_FORUM_FILE = path.join(DATA_DIR, 'db_forum.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const DB_COURSE_STRUCTURE_FILE = path.join(DATA_DIR, 'db_course_structure.json');
const DB_EVALUATIONS_FILE = path.join(DATA_DIR, 'db_evaluations.json');
const DB_PROGRESS_FILE = path.join(DATA_DIR, 'db_progress.json');
const DB_UPLOADS_FILE = path.join(DATA_DIR, 'db_uploads.json');
const DB_ADMINS_FILE = path.join(DATA_DIR, 'db_admins.json');

// Conexão com SQLite
fs.mkdirSync(DATA_DIR, { recursive: true });
const dbPath = path.join(DATA_DIR, 'database.db');
// Resultado da abertura do arquivo: sem ele, uma falha ao abrir (pasta no lugar do
// arquivo, sem permissão) só ia para o log e o init ficava esperando para sempre (os
// comandos enfileirados numa conexão que não abriu nunca respondem). Com ele, o init
// rejeita com o código do SQLite (SQLITE_CANTOPEN) e o boot sai com a causa certa (H3c).
let openConnection = null;
const connectionOpened = new Promise((resolve, reject) => { openConnection = { resolve, reject }; });
connectionOpened.catch(() => {});
const sqliteDb = new sqlite3.Database(dbPath, err => {
    if (err) {
        console.error(`⚠️ [BANCO] ${(err && err.message) || err}`);
        openConnection.reject(err);
    } else {
        openConnection.resolve();
    }
});
// Erro de statement sem callback (migração legada) vira evento 'error': sem este
// ouvinte ele derrubava o processo como uncaughtException (CONF-05).
sqliteDb.on('error', err => {
    console.error(`⚠️ [BANCO] ${(err && err.message) || err}`);
});

function classStorageKey(cls) {
    if (!cls || !cls.name) return '';
    return `${String(cls.courseId || '').trim()}::${String(cls.name).trim()}`;
}

// Registro único das tabelas (contrato da fase 2). Cada coleção da memória e cada tabela
// de data/database.db aparecem só aqui; dele derivam createTables, a carga do boot, a
// gravação (utils/dbWriter.js), a lista do backup (utils/backup.js: backup e kind
// diferente de 'derived') e a restauração. Tabela nova só entra por este registro, com
// CREATE TABLE IF NOT EXISTS.
// Campos:
// - collection: nome em db.memory e no backup; table: nome no SQLite;
// - kind: 'array' (lista, uma linha por item), 'object' (uma linha por chave),
//   'singleton' (uma linha de chave fixa), 'store' (tabela própria, fora da memória, com
//   as colunas e índices de schema e a fila de gravação no módulo dela) ou 'derived'
//   (linhas calculadas da memória por rows(memory), fora do backup);
// - key: campo ou função da chave da linha (nos singletons, a chave fixa; nos objetos, a
//   própria chave do objeto);
// - append: coleção que só cresce; na gravação parcial só as linhas novas viram texto
//   (quem altera uma linha antiga dela chama db.save() completo ou passa changed);
// - backup: vai no backup (padrão true);
// - restore: 'replace' (o backup substitui), 'merge' (junta com a atual), 'keep' (fica
//   a atual quando falta no backup) ou 'reset' (volta vazia); padrão 'replace';
// - missing (fase 3, A0): o que a restauração faz quando o backup NÃO traz a coleção.
//   'keep' fica a atual (coleção de uma função que o backup antigo ainda não tinha:
//   restaurar um backup de antes da atualização não apaga as tarefas, as conversas ou o
//   diário criados depois); 'empty' fica vazia. Sem o campo valem as regras de antes
//   (backupSchema.missingCollectionOutcome: 'replace' fica vazia, 'keep' e 'merge' ficam).
//   Vale nos dois caminhos: a tela Sistema (backup.js applySnapshot) e a backup-cli, que
//   copia do banco de antes (o que foi para a quarentena) as coleções 'keep' ausentes;
// - legacyTable (só 'store'): a tabela antiga que a migração do boot esvazia; continua
//   sendo criada (schema) e é desta entrada;
// - rows (só 'derived'): rows(memory) devolve as linhas [chave, texto JSON]. Com restore
//   'reset', quem esvazia na memória o que gera as linhas é o gancho da tabela em
//   AFTER_RESTORE_HOOKS (db.afterRestore), não o laço da restauração.
function tableEntry(collection, table, kind, key, extra = {}) {
    return Object.freeze({ collection, table, kind, key, append: false, backup: true, restore: 'replace', ...extra });
}

const COLLECTION_TABLES = Object.freeze([
    tableEntry('students', 'students', 'array', 'email'),
    // Turma é identificada por curso + nome: "TURMA A" pode existir em dois cursos. Com a
    // chave só pelo nome, uma delas era apagada a cada gravação.
    tableEntry('classes', 'classes', 'array', classStorageKey),
    tableEntry('courses', 'courses', 'array', 'id'), // multi-cursos
    tableEntry('branding', 'branding', 'singleton', 'default', { restore: 'keep', empty: () => ({}) }), // white-label
    tableEntry('submissions', 'submissions', 'array', 'id', { append: true }),
    tableEntry('notes', 'notes', 'object', null),
    tableEntry('annotations', 'annotations', 'object', null),
    tableEntry('forum', 'forum', 'array', 'id'),
    tableEntry('config', 'config', 'singleton', 'app_config', { restore: 'keep', empty: () => ({ releasedItems: {} }) }),
    // Em breve obsoleto, migrado para courses.
    tableEntry('courseStructure', 'course_structure', 'singleton', 'structure', { restore: 'keep', empty: () => [] }),
    tableEntry('evaluations', 'evaluations', 'object', null),
    tableEntry('progress', 'progress', 'object', null),
    tableEntry('uploads', 'uploads', 'object', null),
    // Contas de acesso: a restauração só as troca com replaceAccounts (utils/backup.js).
    tableEntry('admins', 'admins', 'array', 'email'),
    tableEntry('proctoringLogs', 'proctoring_logs', 'array', 'id', { append: true }),
    // Modo Prova Rigoroso: histórico de digitação por tentativa (telemetria de prova), em
    // tabela própria fora da memória (DES-02, CONF-06): todo acesso por db.keystrokes
    // (utils/keystrokeStore.js). A tabela antiga exam_keystrokes (JSON por tecla) é
    // migrada no boot. Vai no backup pelo exportRows/importRows do H4a; até lá o backup
    // continua sem as teclas, como sempre foi (utils/backup.js).
    tableEntry(KEYSTROKE_COLLECTION, KEYSTROKE_TABLE, 'store', 'id', { legacyTable: LEGACY_KEYSTROKE_TABLE, schema: KEYSTROKE_SCHEMA }),
    tableEntry('studentExamState', 'student_exam_state', 'object', null), // chave: studentEmail + '_' + examKey
    tableEntry('broadcastMessages', 'broadcast_messages', 'array', 'id'),
    tableEntry('questionBank', 'question_bank', 'array', 'key'),
    // Auditoria: a restauração junta a trilha do backup com a atual (mergeAuditTrails,
    // utils/audit.js, ligado no applySnapshot de utils/backup.js pelo H7a-2): o que foi
    // registrado depois do backup fica. O laço genérico por modo do registro ('merge',
    // 'keep', 'reset') para as outras coleções é do H4a.
    tableEntry('auditLogs', 'audit_logs', 'array', 'id', { append: true, restore: 'merge' }),
    tableEntry('loginLogs', 'login_logs', 'array', 'id', { append: true }), // segurança/LGPD
    tableEntry('pedagogicalObservations', 'pedagogical_observations', 'array', 'id'),
    tableEntry('attendance', 'attendance', 'array', 'id', { append: true }), // registros de presença
    tableEntry('certificates', 'certificates', 'array', 'id'),
    tableEntry('moduleAccess', 'module_access', 'array', 'id', { append: true }), // módulos acessados
    tableEntry('schools', 'schools', 'array', 'id'), // escolas/instituições (white-label)
    tableEntry('announcements', 'announcements', 'array', 'id'), // avisos (professor -> turma/curso/aluno)
    tableEntry('library', 'library', 'array', 'id'), // biblioteca de materiais reutilizáveis
    // Aplicações de prova: sem elas, restaurar um backup voltava as entregas e a turma,
    // mas não o status das aplicações.
    tableEntry('examApplications', 'exam_applications', 'array', 'id'),
    // Sessões de aluno e de instrutor (H3a-2: CONF-03, UXA-06, DES-08): uma linha por
    // sessão, chave = sha256 do token e valor { kind, email, createdAt, ip?, origin? }, mais
    // uma por sessão encerrada há pouco { kind: 'revoked', reason, at } (frente do H3),
    // calculadas de db.memory.sessions e adminSessions por persistedSessionRows
    // (utils/authSessions.js). Nunca o token cru, nem lastSeen (a tabela não muda a cada
    // ping). No boot as linhas lidas ficam como estão até a retomada (server.js
    // prepareServer: restoreSessions com db.takeBootAuthSessionRows()). Fora do backup; a
    // restauração de um backup zera todas (todos entram de novo) pelo gancho
    // 'authSessions' de db.afterRestore.
    tableEntry('authSessions', 'auth_sessions', 'derived', 'hash', {
        backup: false,
        restore: 'reset',
        rows: authSessionTableRows,
    }),
    // Termos de Uso e Política de Privacidade (H8a-1; utils/legalDocuments.js): rascunho
    // e versões publicadas, que não mudam mais. Fora de config e branding, que são
    // regravados a cada save. Na restauração, junta por id: restaurar um backup anterior
    // (ou de versão antiga, sem a coleção) não apaga o texto que os alunos aceitaram.
    tableEntry('legalDocuments', 'legal_documents', 'array', 'id', { restore: 'merge' }),
    // Fase 3 (fundação A0): as tabelas novas entram todas aqui de uma vez, vazias (CREATE
    // TABLE IF NOT EXISTS), para as trilhas só escreverem a lógica da sua coleção.
    // Versão dos dados (P6, utils/schemaMigrations.js): { aplicadas, atualizacoes,
    // versaoApp }. Vai no backup (o backup diz de que esquema é); na restauração fica a
    // desta instalação e o gancho 'schemaMigrations' completa as aplicadas e regrava.
    tableEntry('schemaMeta', 'schema_meta', 'singleton', 'default', { restore: 'keep', missing: 'keep', empty: () => schemaMigrations.emptySchemaMeta() }),
    // Tarefas e entregas de trabalho (P1). Os arquivos ficam em data/entregas, fora do ZIP.
    tableEntry('assignments', 'assignments', 'array', 'id', { missing: 'keep' }),
    tableEntry('assignmentSubmissions', 'assignment_submissions', 'array', 'id', { missing: 'keep' }),
    // Lápides dos arquivos de entrega removidos (P1): chave fileId, sem id próprio.
    tableEntry('assignmentFileTombstones', 'assignment_file_tombstones', 'array', 'fileId', { append: true, restore: 'merge' }),
    // Períodos letivos e dias não letivos (P2).
    tableEntry('academicTerms', 'academic_terms', 'array', 'id', { missing: 'keep' }),
    tableEntry('nonSchoolDays', 'non_school_days', 'array', 'id', { missing: 'keep' }),
    // Diário de classe (P4).
    tableEntry('classDiary', 'class_diary', 'array', 'id', { missing: 'keep' }),
    // Grupos, conversas e contatos com responsáveis (P5).
    tableEntry('classGroups', 'class_groups', 'array', 'id', { missing: 'keep' }),
    tableEntry('conversations', 'conversations', 'array', 'id', { missing: 'keep' }),
    tableEntry('conversationMessages', 'conversation_messages', 'array', 'id', { append: true, missing: 'keep' }),
    tableEntry('guardianContacts', 'guardian_contacts', 'array', 'id', { append: true, missing: 'keep' }),
]);

// Tabelas que o registro deixa fora do backup (backup: false): a cópia do banco para o
// ZIP formato 2 (snapshotTo e a backup-cli) sai com elas vazias. A backup-cli usa a cópia
// desta lista em utils/backupSchema.js (sem carregar este módulo, que abre o banco); um
// teste confere que as duas são iguais.
const TABLES_OUTSIDE_BACKUP = Object.freeze(COLLECTION_TABLES.filter(entry => entry.backup === false).map(entry => entry.table));

const TABLE_BY_COLLECTION = new Map(COLLECTION_TABLES.map(entry => [entry.collection, entry]));

// Linhas das tabelas derivadas lidas no boot (coleção -> Map(chave -> texto JSON)), até
// quem as calcula retomá-las: até lá elas são gravadas como estão, e uma gravação do
// próprio init (migração, provas resetadas) não apaga as sessões antes da retomada.
const pendingBootRows = new Map();

// Linhas de auth_sessions: as do boot ainda não retomadas, os motivos das sessões
// encerradas há pouco (kind 'revoked', para o token antigo ouvir o motivo também depois de
// um reinício) e as sessões da memória.
function authSessionTableRows(memory) {
    const rows = new Map(pendingBootRows.get('authSessions') || []);
    persistedRevocationRows().forEach(row => rows.set(row.key, JSON.stringify(row.value)));
    persistedSessionRows(memory).forEach(row => rows.set(row.key, JSON.stringify(row.value)));
    return rows;
}

// Restauração de backup: todos saem, inclusive as sessões do boot ainda não retomadas, e os
// motivos das sessões encerradas antes saem junto (a tabela fica vazia; o token antigo
// responde como sessão vencida, que é o que vale depois da restauração).
function resetAuthSessions(memory) {
    pendingBootRows.delete('authSessions');
    clearSessions(memory);
    clearRevokedSessionReasons();
}

// Ganchos depois da restauração de um backup (contrato H3 x H4 x H5: "os ganchos
// pós-restauração ficam em db.afterRestore"). A restauração (utils/backup.js
// applySnapshot) aplica as coleções pelo modo de cada uma no registro e, antes da
// gravação, roda estes ganchos na ordem, com a memória já restaurada (runAfterRestore).
// - 'authSessions' (H3): todos saem, e a gravação esvazia a tabela auth_sessions;
// - 'legacyPasswordHashes' (H5a, SEG-X2): hashes SHA-256 antigos do backup viram
//   scrypt-sha256$ antes da gravação, como no boot.
// Cada item: { name, run(memory) }; run pode devolver promessa. Uma lista só: as trilhas
// A e B tinham cada uma a sua declaração, juntadas aqui na J2.
// Restaurar backup não afrouxa o acesso do painel (decisões do coordenador §7, J2): a
// regra de rede que vale agora (settings.network: adminAccess e, depois do H6c,
// studentsHttps e o certificado) fica, em vez de voltar ao valor do backup ou ao padrão.
// Um backup antigo sem o bloco abriria o painel para a rede sem HTTPS em silêncio.
// context.previousNetwork é o bloco lido antes da restauração (undefined: não havia,
// vale o padrão); keepNetwork false (a volta exata ao estado de antes, quando a
// restauração falha no meio) deixa o bloco da cópia de antes como veio.
function keepCurrentNetworkSettings(memory, context = {}) {
    if (!context.keepNetwork) return;
    const config = memory.config && typeof memory.config === 'object' ? memory.config : (memory.config = {});
    const settings = config.settings && typeof config.settings === 'object' ? config.settings : (config.settings = {});
    if (context.previousNetwork === undefined) delete settings.network;
    else settings.network = structuredClone(context.previousNetwork);
}

function currentNetworkSettings(memory = memoryDB) {
    const settings = memory.config && memory.config.settings;
    if (!settings || typeof settings !== 'object' || settings.network === undefined) return undefined;
    return structuredClone(settings.network);
}

// Configuração protegida de agora (H4a): settings.backup (a rotina de backup deste
// computador, que um backup de outro computador não pode trocar), settings.install (a
// identidade desta instalação, fase 3, A1 / P6-S2, contrato C5) e o segredo que embaralha
// os identificadores das alternativas da prova (config.examAnswerSecret). Lida antes da
// restauração e posta de volta pelo gancho 'protectedConfig'.
function currentProtectedConfig(memory = memoryDB) {
    const config = memory.config && typeof memory.config === 'object' ? memory.config : {};
    const settings = config.settings && typeof config.settings === 'object' ? config.settings : {};
    return {
        backup: settings.backup === undefined ? undefined : structuredClone(settings.backup),
        install: settings.install && typeof settings.install === 'object' && !Array.isArray(settings.install) ? structuredClone(settings.install) : undefined,
        setup: settings.setup && typeof settings.setup === 'object' && !Array.isArray(settings.setup) ? structuredClone(settings.setup) : undefined,
        examAnswerSecret: typeof config.examAnswerSecret === 'string' ? config.examAnswerSecret : undefined,
    };
}

// settings.backup fica o de agora (como settings.network); o segredo das alternativas
// volta ao de agora quando o backup não traz um válido (backup antigo ou editado), para as
// provas em andamento não trocarem os identificadores no meio. keepProtectedConfig false: a
// volta exata ao estado de antes.
function keepProtectedConfig(memory, context = {}) {
    if (!context.keepProtectedConfig) return;
    const previous = context.previousProtectedConfig || {};
    const config = memory.config && typeof memory.config === 'object' ? memory.config : (memory.config = {});
    const settings = config.settings && typeof config.settings === 'object' ? config.settings : (config.settings = {});
    if (previous.backup === undefined) delete settings.backup;
    else settings.backup = structuredClone(previous.backup);
    // A identidade desta instalação fica a de agora. Sem uma de antes (banco de antes da
    // migração '2026-11-p6-instalacao'), fica a que a migração acabou de dar à memória
    // restaurada: identidade nunca é apagada.
    if (previous.install !== undefined) settings.install = structuredClone(previous.install);
    // A configuração inicial desta instalação (settings.setup, A20 / P6-S6) também fica a
    // de agora. Depois, a mesma conferência da migração '2026-11-p6-setup-migrado': um
    // backup em uso restaurado numa instalação nova antes do primeiro acesso deixa de pedir
    // o primeiro acesso e o assistente (o banco agora tem cursos e contas). Sem uma de antes,
    // fica a que a normalização deu à memória restaurada.
    if (previous.setup !== undefined) settings.setup = structuredClone(previous.setup);
    setupState.markSetupOfExistingData(memory, { now: Date.now() });
    if ((typeof config.examAnswerSecret !== 'string' || config.examAnswerSecret.length < 32)
        && typeof previous.examAnswerSecret === 'string' && previous.examAnswerSecret.length >= 32) {
        config.examAnswerSecret = previous.examAnswerSecret;
    }
}

// Alunos da memória com id (e-mail em minúsculas -> id), lidos antes da restauração: o
// gancho 'schemaMigrations' passa o mapa às migrações e às normalizações
// (context.previousStudentIds), para o aluno que o backup traz sem id reaproveitar o id do
// mesmo e-mail (ensureStudentIds, P4-S3). Na backup-cli vem do banco que foi para a
// quarentena.
function currentStudentIds(memory = memoryDB) {
    const ids = new Map();
    (Array.isArray(memory && memory.students) ? memory.students : []).forEach(student => {
        if (!student || typeof student.email !== 'string' || typeof student.id !== 'string' || !student.id) return;
        const email = student.email.trim().toLowerCase();
        if (email && !ids.has(email)) ids.set(email, student.id);
    });
    return ids;
}

// Versão dos dados de agora (lida antes do laço da restauração): o histórico de
// atualizações desta instalação fica (schemaMeta tem restore 'keep').
function currentSchemaMeta(memory = memoryDB) {
    return memory && memory.schemaMeta !== undefined ? structuredClone(memory.schemaMeta) : undefined;
}

// Gancho 'schemaMigrations' (A0, CONF-16): as migrações de memória que faltam ao backup
// (context.backupSchema; sem ele, a base 281029f) e as normalizações de todo boot rodam
// sobre a memória restaurada, com db.save bloqueado; schemaMeta fica com a lista completa
// e a auditoria com schema_migrated_on_restore. A volta exata (context.exact) não roda nada.
function runRestoreSchemaMigrations(memory, context = {}) {
    return schemaMigrations.afterRestore(memory, context, { guard: guardMigration });
}

// Ganchos pós-restauração, numa declaração só (trilhas A e B da J2): versão dos dados
// (fase 3, A0: sempre o primeiro, para os outros já verem os dados no formato de agora),
// sessões, senhas antigas, rede e configuração protegida (H4a). Cada gancho recebe a
// memória já restaurada e o contexto da restauração (utils/backup.js applySnapshot e a
// backup-cli). Valem para todos os formatos: JSON, ZIP formato 1 e ZIP formato 2.
const AFTER_RESTORE_HOOKS = [
    { name: 'schemaMigrations', run: runRestoreSchemaMigrations },
    { name: 'authSessions', run: resetAuthSessions },
    { name: 'legacyPasswordHashes', run: memory => upgradeLegacyPasswordHashes(memory) },
    { name: 'networkSettings', run: keepCurrentNetworkSettings },
    { name: 'protectedConfig', run: keepProtectedConfig },
];

async function runAfterRestore(memory = memoryDB, context = {}) {
    for (const hook of AFTER_RESTORE_HOOKS) await hook.run(memory, context);
}

// Encerra de vez as sessões de uma conta (kind 'admin' = instrutor, ou 'student'): as da
// memória e as linhas lidas no boot ainda não retomadas, para a gravação seguinte tirá-las
// da tabela auth_sessions. Usado na redefinição de senha pelo launcher
// (scripts/reset-admin-password.js), que roda com o servidor parado: o db.init() do script
// lê as sessões gravadas e a gravação dele as regravava como estavam; no boot seguinte (até
// 60 min fora do ar) a sessão de quem motivou a redefinição voltava e, com a troca
// obrigatória, trocava a senha sem conhecer a temporária. Devolve quantas saíram.
function revokeAccountSessions({ kind, email } = {}) {
    if (kind !== 'admin' && kind !== 'student') throw new TypeError('Tipo de sessão inválido.');
    let removed = kind === 'admin'
        ? revokeAdminSessions(memoryDB, email)
        : (revokeStudentSession(memoryDB, email) ? 1 : 0);
    const pending = pendingBootRows.get('authSessions');
    if (pending) {
        for (const [key, value] of [...pending]) {
            if (!sessionRowBelongsTo({ key, value }, { kind, email })) continue;
            pending.delete(key);
            removed += 1;
        }
    }
    return removed;
}

// As sessões gravadas lidas no boot ([{ key, value }], value em texto JSON), uma vez:
// devolve e esvazia. Depois disso a tabela segue só a memória (as que não voltaram saem
// na gravação seguinte).
function takeBootAuthSessionRows() {
    const rows = pendingBootRows.get('authSessions');
    pendingBootRows.delete('authSessions');
    return rows ? [...rows].map(([key, value]) => ({ key, value })) : [];
}

// Valor vazio de uma coleção da memória (boot, restauração 'reset').
function emptyCollectionValue(entry) {
    if (!entry) return undefined;
    if (entry.kind === 'array') return [];
    if (entry.kind === 'object') return {};
    if (entry.kind === 'singleton') return entry.empty();
    return undefined;
}

function createEmptyMemory() {
    const memory = {};
    COLLECTION_TABLES.forEach(entry => {
        if (MEMORY_KINDS.has(entry.kind)) memory[entry.collection] = emptyCollectionValue(entry);
    });
    // Sessões de aluno e de instrutor (utils/authSessions.js): na memória, gravadas na
    // tabela auth_sessions (entrada 'derived' acima) e retomadas no boot.
    clearSessions(memory);
    return memory;
}

let memoryDB = createEmptyMemory();

function runSql(sql, params = []) {
    return new Promise((resolve, reject) => sqliteDb.run(sql, params, err => (err ? reject(err) : resolve())));
}

// Leituras diretas na conexão, fora da fila de gravação (o SELECT 1 do db.ping, as
// consultas do store de teclas do Monitor, os PRAGMA do cartão Armazenamento). O VACUUM e
// o VACUUM INTO recusam rodar com outra instrução em andamento na mesma conexão ("cannot
// VACUUM - SQL statements in progress"): o backup automático do boot falhava quando o
// launcher ou o Reiniciar consultavam o /api/health na mesma hora (sobra do H4b na J3,
// decisões §12). Cada leitura direta conta aqui do pedido até a resposta do sqlite (não
// até o tempo-limite do ping); vacuumExclusive espera o contador zerar antes do VACUUM.
let directStatements = 0;
const directIdleWaiters = new Set();

function beginDirectStatement() {
    directStatements += 1;
}

function endDirectStatement() {
    directStatements = Math.max(0, directStatements - 1);
    if (directStatements === 0) {
        for (const resolve of [...directIdleWaiters]) resolve(true);
        directIdleWaiters.clear();
    }
}

// Enquanto um VACUUM espera ou roda (vacuumExclusive), leitura direta nova não começa:
// espera o fim dele (a fila de gravação já está parada pelo runExclusive). Sem isso, um
// Monitor consultando sem parar podia nunca deixar o contador zerar.
let vacuumGate = null;

function trackedStatement(run) {
    if (vacuumGate) {
        vacuumGate.promise.then(() => trackedStatement(run));
        return undefined;
    }
    beginDirectStatement();
    let ended = false;
    const end = () => { if (!ended) { ended = true; endDirectStatement(); } };
    try {
        return run(end);
    } catch (err) {
        end();
        throw err;
    }
}

// Espera as leituras diretas em andamento terminarem, com teto (timeoutMs); devolve true
// quando nenhuma ficou em andamento.
function waitDirectStatementsIdle(timeoutMs = 2000) {
    if (directStatements === 0) return Promise.resolve(true);
    return new Promise(resolve => {
        const done = value => { clearTimeout(timer); directIdleWaiters.delete(done); resolve(value); };
        const timer = setTimeout(() => done(directStatements === 0), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
        directIdleWaiters.add(done);
    });
}

function getSql(sql, params = []) {
    return new Promise((resolve, reject) => trackedStatement(end => sqliteDb.get(sql, params, (err, row) => {
        end();
        return err ? reject(err) : resolve(row);
    })));
}

function allSql(sql, params = []) {
    return new Promise((resolve, reject) => trackedStatement(end => sqliteDb.all(sql, params, (err, rows) => {
        end();
        return err ? reject(err) : resolve(rows);
    })));
}

// Espera por trava do banco (outro programa gravando): ICLASS_DB_BUSY_TIMEOUT_MS ou 5 s.
const DEFAULT_BUSY_TIMEOUT_MS = 5000;
function configuredBusyTimeoutMs() {
    const raw = String(process.env.ICLASS_DB_BUSY_TIMEOUT_MS || '').trim();
    const value = Number(raw);
    if (!raw || !Number.isFinite(value) || value < 0) return DEFAULT_BUSY_TIMEOUT_MS;
    return Math.min(Math.round(value), 120000);
}

const SYNCHRONOUS_NAMES = { 0: 'OFF', 1: 'NORMAL', 2: 'FULL', 3: 'EXTRA' };
const connectionInfo = { journalMode: null, synchronous: null, busyTimeoutMs: null };

// PRAGMAs da conexão (CONF-05, DES-01), antes de createTables:
// - busy_timeout: a gravação espera a trava de outro programa em vez de falhar na hora;
// - WAL: um leitor externo (visualizador do banco, cópia) não bloqueia mais a gravação.
//   Em pasta de rede ou sincronizada o modo pode não pegar: segue com aviso, e o modo
//   real fica em storageStatus().journalMode;
// - synchronous FULL: o "salvo" sobrevive também a queda de energia;
// - journal_size_limit: o -wal volta a 64 MB depois de um checkpoint.
async function configureConnection() {
    const busyTimeoutMs = configuredBusyTimeoutMs();
    await runSql(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    let journalMode = null;
    try {
        const row = await getSql('PRAGMA journal_mode = WAL');
        journalMode = String(row ? Object.values(row)[0] : '').toLowerCase();
    } catch (err) {
        console.warn(`⚠️ Não foi possível ligar o modo WAL do banco: ${(err && err.message) || err}`);
    }
    if (!journalMode) {
        const row = await getSql('PRAGMA journal_mode').catch(() => null);
        journalMode = String(row ? Object.values(row)[0] : '').toLowerCase() || null;
    }
    if (journalMode !== 'wal') {
        console.warn(`⚠️ O banco de dados está no modo "${journalMode || 'desconhecido'}" em vez de WAL. A pasta de dados pode estar numa pasta de rede ou sincronizada (OneDrive): mova a pasta do IClass para um disco local.`);
    }
    await runSql('PRAGMA synchronous = FULL');
    await runSql('PRAGMA journal_size_limit = 67108864');
    const busyRow = await getSql('PRAGMA busy_timeout').catch(() => null);
    const syncRow = await getSql('PRAGMA synchronous').catch(() => null);
    connectionInfo.journalMode = journalMode;
    connectionInfo.busyTimeoutMs = busyRow ? Number(Object.values(busyRow)[0]) : busyTimeoutMs;
    connectionInfo.synchronous = syncRow ? (SYNCHRONOUS_NAMES[Number(Object.values(syncRow)[0])] || String(Object.values(syncRow)[0])) : null;
}

// Criação de Tabelas se não existirem: todas pelo registro COLLECTION_TABLES.
async function createTables() {
    for (const entry of COLLECTION_TABLES) {
        const statements = entry.kind === 'store'
            ? (entry.schema || [])
            : [`CREATE TABLE IF NOT EXISTS ${entry.table} (key TEXT PRIMARY KEY, value TEXT)`];
        for (const sql of statements) await runSql(sql);
    }
}

// Integridade do arquivo antes de tudo (H4a, OPS-05): PRAGMA quick_check antes dos PRAGMAs
// e do createTables. Banco danificado (cabeçalho trocado, páginas estragadas: SQLITE_NOTADB,
// SQLITE_CORRUPT ou resultado diferente de exatamente uma linha 'ok') rejeita com code
// 'ICLASS_DB_CORRUPT': o boot sai com o código 3, a mensagem cita a backup-cli e o arquivo
// não é movido nem alterado (nada foi gravado nele ainda, nem o modo WAL). Antes o boot
// seguia com 28 uncaughtException SQLITE_NOTADB e saía com o código 1, sem orientação.
// SQLITE_BUSY e SQLITE_CANTOPEN continuam erro comum (o supervisor tenta de novo).
async function checkDatabaseIntegrity() {
    await dbFile.quickCheck(sqliteDb, { file: dbPath });
}

// Integridade, PRAGMAs e tabelas, uma vez: o init e o primeiro ciclo de gravação esperam.
// Se falhar (disco), a próxima tentativa recomeça.
// prepareConnection: só a integridade e as PRAGMAs (o init lê schema_meta e faz o backup
// 'pre-atualizacao' antes do createTables, que já criaria as tabelas novas no arquivo).
let connectionPrepared = null;
function prepareConnection() {
    if (!connectionPrepared) {
        connectionPrepared = connectionOpened.then(checkDatabaseIntegrity).then(configureConnection);
        connectionPrepared.catch(() => { connectionPrepared = null; });
    }
    return connectionPrepared;
}

let connectionReady = null;
function ensureConnection() {
    if (!connectionReady) {
        connectionReady = prepareConnection().then(createTables);
        connectionReady.catch(() => { connectionReady = null; });
    }
    return connectionReady;
}

// Helper para migrar arquivo JSON legado para tabela SQLite
function migrateJsonToTable(filePath, tableName, keyField, isArray = true) {
    return new Promise((resolve) => {
        if (!fs.existsSync(filePath)) {
            return resolve();
        }
        try {
            const raw = fs.readFileSync(filePath, 'utf8');
            const data = JSON.parse(raw);
            
            sqliteDb.serialize(() => {
                sqliteDb.run("BEGIN IMMEDIATE");
                
                if (isArray) {
                    const stmt = sqliteDb.prepare(`INSERT OR REPLACE INTO ${tableName} (key, value) VALUES (?, ?)`);
                    if (Array.isArray(data)) {
                        data.forEach(item => {
                            const keyVal = item[keyField];
                            if (keyVal) stmt.run(keyVal.toLowerCase ? keyVal.toLowerCase() : keyVal, JSON.stringify(item));
                        });
                    }
                    stmt.finalize();
                } else {
                    const stmt = sqliteDb.prepare(`INSERT OR REPLACE INTO ${tableName} (key, value) VALUES (?, ?)`);
                    for (const key in data) {
                        stmt.run(key.toLowerCase ? key.toLowerCase() : key, JSON.stringify(data[key]));
                    }
                    stmt.finalize();
                }
                
                sqliteDb.run("COMMIT", (err) => {
                    if (err) {
                        console.error(`Erro ao comitar migração de ${tableName}:`, err);
                    } else {
                        console.log(`Migrado ${path.basename(filePath)} para SQLite com sucesso.`);
                        try { fs.renameSync(filePath, filePath + '.migrated'); } catch(e){}
                    }
                    resolve();
                });
            });
        } catch (e) {
            console.error(`Erro ao migrar arquivo ${filePath}:`, e);
            resolve();
        }
    });
}

// Leitura das coleções do registro de um arquivo de banco (H4a): o mesmo caminho do
// boot e da restauração do backup formato 2 (data/database.db de dentro do ZIP, aberto só
// para leitura). Devolve:
// - memory: as coleções da memória ('array', 'object', 'singleton'), já com a migração de
//   studentClass para classes; singleton sem linha legível fica com o valor padrão;
// - rawRows: Map(tabela -> Map(chave -> texto JSON)) das linhas legíveis, como foram lidas
//   (semeadura do motor de gravação no boot);
// - unreadable: Map(tabela -> [chaves]) das linhas com JSON ilegível (ficam de fora);
// - absent: Set das coleções que o arquivo não tem (tabela que não existe num banco de
//   versão antiga, ou singleton sem linha legível). No boot não acontece: o createTables
//   já criou todas.
async function readStoredData(connection = sqliteDb) {
    const existing = new Set(await dbFile.tableNames(connection));
    const memory = {};
    const rawRows = new Map();
    const unreadable = new Map();
    const absent = new Set();
    for (const entry of COLLECTION_TABLES) {
        if (!MEMORY_KINDS.has(entry.kind)) continue;
        if (!existing.has(entry.table)) {
            absent.add(entry.collection);
            memory[entry.collection] = emptyCollectionValue(entry);
            continue;
        }
        const rows = await dbFile.allOn(connection, `SELECT key, value FROM ${entry.table}`);
        const seed = new Map();
        const parsed = [];
        const bad = [];
        rows.forEach(row => {
            try {
                parsed.push([row.key, JSON.parse(row.value)]);
                seed.set(String(row.key), row.value);
            } catch (e) {
                bad.push(String(row.key));
            }
        });
        rawRows.set(entry.table, seed);
        unreadable.set(entry.table, bad);
        if (entry.kind === 'array') {
            memory[entry.collection] = parsed.map(([, value]) => value);
        } else if (entry.kind === 'object') {
            const object = {};
            parsed.forEach(([key, value]) => { object[key] = value; });
            memory[entry.collection] = object;
        } else {
            const found = parsed.find(([key]) => key === entry.key);
            if (!found || !found[1]) absent.add(entry.collection);
            memory[entry.collection] = (found && found[1]) || emptyCollectionValue(entry);
        }
    }
    // Migração de studentClass para classes array (alunos de versões antigas).
    (Array.isArray(memory.students) ? memory.students : []).forEach(student => {
        if (student && !student.classes) {
            student.classes = [];
            if (student.studentClass) student.classes.push(student.studentClass);
        }
    });
    return { memory, rawRows, unreadable, absent };
}

// Carrega as coleções do registro para a memória e semeia o motor de gravação com o
// JSON de cada linha exatamente como foi lido (DES-01): a primeira gravação depois do
// boot escreve só o que mudou, em vez de apagar e reinserir todas as tabelas (26 s num
// banco de um ano). Linha com JSON ilegível fica no arquivo, fora da memória e do mapa:
// a gravação nunca a apaga (antes ela sumia no primeiro save). Quando a memória ganha um
// valor com a mesma chave, o texto original é copiado antes para '<chave>.ilegivel-<data>'
// (utils/dbWriter.js). É o caso do singleton ilegível (config, branding,
// courseStructure): o IClass segue com o valor padrão dele, e a primeira gravação guarda
// a linha original ao lado em vez de sobrescrevê-la (antes as configurações e o segredo
// das alternativas da prova sumiam sem aviso).
async function loadRegisteredCollections() {
    const stored = await readStoredData(sqliteDb);
    for (const entry of COLLECTION_TABLES) {
        if (!MEMORY_KINDS.has(entry.kind)) continue;
        const seed = stored.rawRows.get(entry.table) || new Map();
        const unreadable = stored.unreadable.get(entry.table) || [];
        writer.seed(entry.table, seed, unreadable);
        const singletonUnreadable = entry.kind === 'singleton' && unreadable.includes(String(entry.key));
        const otherUnreadable = unreadable.length - (singletonUnreadable ? 1 : 0);
        if (singletonUnreadable) {
            // logError já põe a linha-resumo no console; o registro fica no crash.log.
            const message = `A linha "${entry.key}" da tabela ${entry.table} está ilegível: o IClass seguiu com os valores padrão de "${entry.collection}". A linha original fica no arquivo, guardada como "${entry.key}.ilegivel-<data>" na primeira gravação. Para recuperar o que ela tinha, restaure um backup.`;
            logError('[BANCO] Registro ilegível', { message }, { details: { tabela: entry.table, chave: entry.key } });
        }
        if (otherUnreadable) {
            console.warn(`⚠️ ${otherUnreadable} registro(s) ilegível(is) na tabela ${entry.table} continuam no arquivo, fora da memória (a gravação não os apaga).`);
        }
        memoryDB[entry.collection] = stored.memory[entry.collection];
    }
}

// Tabelas derivadas (auth_sessions): as linhas como estão no disco semeiam o motor de
// gravação (a primeira gravação só escreve o que mudou) e ficam guardadas para a retomada
// (takeBootAuthSessionRows). Linha ilegível também: depois da retomada ela não volta e
// sai na gravação seguinte (não é dado do usuário).
async function loadDerivedTables() {
    for (const entry of COLLECTION_TABLES) {
        if (entry.kind !== 'derived') continue;
        const rows = await allSql(`SELECT key, value FROM ${entry.table}`);
        const seed = new Map(rows.map(row => [String(row.key), row.value]));
        writer.seed(entry.table, seed);
        if (seed.size) pendingBootRows.set(entry.collection, new Map(seed));
        else pendingBootRows.delete(entry.collection);
    }
}

// Arquivo da senha temporária da admin@local (bootstrap): só existe até o administrador de
// verdade ser criado (A20 / P6-S6, SEG-21).
function bootstrapCredentialFile() {
    return path.join(DATA_DIR, setupState.BOOTSTRAP_CREDENTIAL_FILE);
}

// Apaga o bootstrap-admin.txt (A20 / P6-S6: SEG-21, D16 do P6) e registra
// bootstrap_credential_removed na auditoria (sem gravar: quem chama grava). quando:
// 'primeiro-acesso' (POST /api/setup/first-admin), 'troca-de-senha' (a admin@local trocou a
// senha temporária) ou 'migracao' (boot com o arquivo sobrando de uma senha que já não
// vale). Sem o arquivo, nada muda. Falha ao apagar não derruba quem chamou: fica no
// crash.log e a auditoria não diz que apagou. Devolve true se apagou.
function removeBootstrapCredential(memory = memoryDB, { quando, req, actor } = {}) {
    const file = bootstrapCredentialFile();
    if (!fs.existsSync(file)) return false;
    try {
        fs.rmSync(file, { force: true });
    } catch (err) {
        logError('[BANCO] apagar a senha inicial (bootstrap-admin.txt)', err);
        return false;
    }
    if (fs.existsSync(file)) return false;
    require('./utils/audit.js').recordAudit(memory, {
        req,
        actor: actor || 'sistema',
        action: 'bootstrap_credential_removed',
        category: 'security',
        details: { quando },
    });
    return true;
}

// O arquivo sobrou de uma senha que já não vale? A admin@local não existe mais ou já não
// tem a troca obrigatória (trocou a senha temporária). Conferido em todo boot: o banco da
// versão 281029f, que nunca apagava o arquivo, e a 281029f aberta de novo depois da
// atualização.
function bootstrapCredentialIsStale(memory = memoryDB) {
    const account = setupState.findBootstrapAccount(memory);
    return !account || account.mustChangePassword !== true;
}

function bootstrapAdminPassword() {
    if (process.env.TEST_MODE === '1') return 'admin';
    const configured = String(process.env.ICLASS_BOOTSTRAP_ADMIN_PASSWORD || '').trim();
    if (configured) return configured;
    const file = bootstrapCredentialFile();
    if (fs.existsSync(file)) {
        const match = fs.readFileSync(file, 'utf8').match(/^Senha temporária:\s*(.+)$/m);
        if (match) return match[1].trim();
    }
    const generated = crypto.randomBytes(18).toString('base64url');
    fs.writeFileSync(file, `Usuário: admin@local\nSenha temporária: ${generated}\nTroque a senha no primeiro acesso.\n`, { mode: 0o600 });
    console.warn(`Credencial inicial criada em ${file}. Troque a senha no primeiro acesso.`);
    return generated;
}

// Itens liberados do curso legado (só no modo demonstração).
function legacyReleasedItems() {
    const items = {};
    ['FUTEC', 'FECOP', 'IRCOM'].forEach(m => {
        for (let i = 1; i <= 5; i++) {
            items[`Apostila_${m}_${i}`] = true;
            items[`Avaliacao_${m}_${i}`] = false;
        }
    });
    return items;
}

// Inicializa Defaults se o banco de dados estiver vazio.
// Instalação limpa (A20 / P6-S6: OPS-09, UXI-04; D15 do P6): fora do TEST_MODE, só nascem
// a conta admin@local (com a troca obrigatória e a senha temporária no
// bootstrap-admin.txt, até o primeiro acesso), a escola padrão "Minha instituição" e o
// config vazio (releasedItems {}). Sem o curso legado, sem as turmas 1DES/2DES (que
// nasciam com autocadastro aberto) e sem a identidade de demonstração (nome "IClass" e o
// vermelho): a marca nasce só com a cor neutra NEUTRAL_PRIMARY_COLOR (o nome segue o padrão
// de fábrica de utils/branding.js até a escola mudar). Todo banco que já existe tem a marca
// gravada pelo seed antigo, então a cor dele não muda. Também não recria o curso legado num
// banco em que os cursos foram apagados. Com TEST_MODE=1 tudo continua como antes: o seed e os testes de ponta a
// ponta dependem de curso_legacy_01 e 1DES.
const NEUTRAL_PRIMARY_COLOR = '#2563eb';
function populateDefaultsIfEmpty() {
    const demoSeed = process.env.TEST_MODE === '1';
    if (memoryDB.admins.length === 0) {
        const initialPassword = bootstrapAdminPassword();
        memoryDB.admins = [{
            name: 'Administrador Geral',
            email: 'admin@local',
            password: initialPassword,
            role: 'admin',
            mustChangePassword: true
        }];
    }

    const existingAlan = memoryDB.students.find(s => s.email && s.email.toLowerCase() === 'alan@alan.com');
    if (process.env.TEST_MODE === '1' && !existingAlan) {
        memoryDB.students.push({
            name: 'Alan Marciano',
            email: 'alan@alan.com',
            password: '123',
            classes: [{ name: '1DES', courseId: 'curso_legacy_01', period: 'Manhã' }],
            studentClass: '1DES',
            period: 'Manhã',
            loginTime: null,
            recoveryRequested: false
        });
    } else if (process.env.TEST_MODE === '1' && existingAlan && existingAlan.password === 'alan') {
        existingAlan.password = '123';
        saveToDisk();
    }
    
    if (demoSeed && memoryDB.classes.length === 0) {
        const defaultReleasedItems = legacyReleasedItems();
        memoryDB.classes = [
            { 
                name: '1DES', 
                period: 'Manhã',
                courseId: 'curso_legacy_01',
                registrationEnabled: true,
                activeExamKey: null,
                activeExamQuestionCount: 20,
                releasedItems: { ...defaultReleasedItems }
            },
            { 
                name: '2DES', 
                period: 'Tarde',
                courseId: 'curso_legacy_01',
                registrationEnabled: true,
                activeExamKey: null,
                activeExamQuestionCount: 20,
                releasedItems: { ...defaultReleasedItems }
            }
        ];
    }

    if (Object.keys(memoryDB.branding || {}).length === 0) {
        memoryDB.branding = demoSeed
            ? { id: 'default', institutionName: 'IClass', primaryColor: '#ef4444', logoUrl: '' }
            : { id: 'default', primaryColor: NEUTRAL_PRIMARY_COLOR };
    }

    // Fase I.1: garante uma escola padrão e vincula cursos sem schoolId a ela.
    if (!Array.isArray(memoryDB.schools) || memoryDB.schools.length === 0) {
        memoryDB.schools = [{
            id: 'escola_default',
            name: (memoryDB.branding && memoryDB.branding.institutionName) || (demoSeed ? 'Minha Instituição' : 'Minha instituição'),
            info: {},
            branding: {},
            createdAt: Date.now()
        }];
    }
    const defaultSchoolId = (memoryDB.schools[0] && memoryDB.schools[0].id) || 'escola_default';
    (memoryDB.courses || []).forEach(c => { if (c && !c.schoolId) c.schoolId = defaultSchoolId; });

    if (demoSeed && memoryDB.courses.length === 0) {
        // Migration will populate structure if it comes from legacy courseStructure
        memoryDB.courses = [
            {
                id: 'curso_legacy_01',
                name: 'Curso Técnico em TI (Legado)',
                description: 'Curso original contendo os módulos FUTEC, FECOP e IRCOM.',
                structure: memoryDB.courseStructure && memoryDB.courseStructure.length > 0 ? [...memoryDB.courseStructure] : [
                    {
                        id: 'FUTEC',
                        name: 'FUTEC — Fund. de TI (80h)',
                        units: [
                            { id: "1", name: "Sistemas Operacionais + Dispositivos", apostilaKey: "Apostila_FUTEC_1", avaliacaoKey: "Avaliacao_FUTEC_1", files: [] },
                            { id: "2", name: "Indústria 4.0 + Internet", apostilaKey: "Apostila_FUTEC_2", avaliacaoKey: "Avaliacao_FUTEC_2", files: [] },
                            { id: "3", name: "Hardware + BIOS/UEFI + Periféricos", apostilaKey: "Apostila_FUTEC_3", avaliacaoKey: "Avaliacao_FUTEC_3", files: [] },
                            { id: "4", name: "Instalação de Windows Server + KMS", apostilaKey: "Apostila_FUTEC_4", avaliacaoKey: "Avaliacao_FUTEC_4", files: [] },
                            { id: "5", name: "CLI de Linux + Permissões + FHS", apostilaKey: "Apostila_FUTEC_5", avaliacaoKey: "Avaliacao_FUTEC_5", files: [] }
                        ]
                    },
                    {
                        id: 'FECOP',
                        name: 'FECOP — Colab. e Prod. (120h)',
                        units: [
                            { id: "1", name: "Produtividade + Office 365", apostilaKey: "Apostila_FECOP_1", avaliacaoKey: "Avaliacao_FECOP_1", files: [] },
                            { id: "2", name: "Active Directory + LDAP + Grupos/GPO", apostilaKey: "Apostila_FECOP_2", avaliacaoKey: "Avaliacao_FECOP_2", files: [] },
                            { id: "3", name: "Serviços em Nuvem + AWS/Azure", apostilaKey: "Apostila_FECOP_3", avaliacaoKey: "Avaliacao_FECOP_3", files: [] },
                            { id: "4", name: "Políticas Corporativas + Auditoria/Logs", apostilaKey: "Apostila_FECOP_4", avaliacaoKey: "Avaliacao_FECOP_4", files: [] },
                            { id: "5", name: "Trabalho Remoto + VPN + Segurança", apostilaKey: "Apostila_FECOP_5", avaliacaoKey: "Avaliacao_FECOP_5", files: [] }
                        ]
                    },
                    {
                        id: 'IRCOM',
                        name: 'IRCOM — Inst. Rec. Comp. (120h)',
                        units: [
                            { id: "1", name: "Planejamento de Instalação + Requisitos", apostilaKey: "Apostila_IRCOM_1", avaliacaoKey: "Avaliacao_IRCOM_1", files: [] },
                            { id: "2", name: "CLP (PLC) + Redes Industriais", apostilaKey: "Apostila_IRCOM_2", avaliacaoKey: "Avaliacao_IRCOM_2", files: [] },
                            { id: "3", name: "Protocolos Industriais + Modbus/OPC-UA", apostilaKey: "Apostila_IRCOM_3", avaliacaoKey: "Avaliacao_IRCOM_3", files: [] },
                            { id: "4", name: "Comissionamento de Sistemas + Testes", apostilaKey: "Apostila_IRCOM_4", avaliacaoKey: "Avaliacao_IRCOM_4", files: [] },
                            { id: "5", name: "Manutenção Preventiva e Corretiva", apostilaKey: "Apostila_IRCOM_5", avaliacaoKey: "Avaliacao_IRCOM_5", files: [] }
                        ]
                    }
                ]
            }
        ];
    }

    const fallbackCourseId = memoryDB.courses[0] && memoryDB.courses[0].id ? memoryDB.courses[0].id : 'curso_legacy_01';
    // Turma sem a lista de liberados: as unidades do curso legado só no modo demonstração.
    const fallbackReleasedItems = demoSeed ? legacyReleasedItems() : {};

    memoryDB.classes.forEach(cls => {
        if (!cls.courseId) cls.courseId = fallbackCourseId;
        if (!cls.examConfigs) cls.examConfigs = {};
        if (!cls.onlineExamConfigs) cls.onlineExamConfigs = {};
        if (!cls.releasedItems) cls.releasedItems = { ...fallbackReleasedItems };
        if (typeof cls.registrationEnabled !== 'boolean') cls.registrationEnabled = true;
    });

    if (demoSeed && (!memoryDB.config || !memoryDB.config.releasedItems)) {
        memoryDB.config = {
            adminPassword: bootstrapAdminPassword(),
            activeExamKey: null,
            releasedItems: legacyReleasedItems()
        };
    } else if (!demoSeed) {
        // Fora do modo demonstração, o config vazio: sem o campo adminPassword (a senha
        // antiga do config, que ninguém lê, recriava o bootstrap-admin.txt) e sem trocar o
        // config que já existe (as configurações de Sistema ficam).
        if (!memoryDB.config || typeof memoryDB.config !== 'object' || Array.isArray(memoryDB.config)) memoryDB.config = { activeExamKey: null };
        if (!memoryDB.config.releasedItems || typeof memoryDB.config.releasedItems !== 'object') memoryDB.config.releasedItems = {};
    }
}

// Matrícula do aluno na turma (nome, e curso quando a matrícula o traz).
function studentRecordInClass(email, cls) {
    const student = (memoryDB.students || []).find(item => item && String(item.email || '').trim().toLowerCase() === email);
    if (!student || !cls) return false;
    const memberships = Array.isArray(student.classes) && student.classes.length
        ? student.classes
        : (student.studentClass ? [student.studentClass] : []);
    return memberships.some(item => (typeof item === 'string'
        ? item === cls.name
        : !!item && (item.name || item.className) === cls.name && (!item.courseId || !cls.courseId || String(item.courseId) === String(cls.courseId))));
}

// Versão escolhida no Monitor antes de o aluno começar: a versão anterior (5b69148)
// gravava a escolha na aplicação e num estado avulso "<email>_<prova>" com
// versionAssigned. O backup daquela versão não levava as aplicações; a escolha volta
// pelo estado avulso (só o desta preparação da prova e de aluno da turma). O estado
// avulso deixa de marcar a versão (ela fica na aplicação, que a tentativa nova lê);
// sem isso ele virava uma "tentativa em uso" que era reiniciada com outra versão e sem
// o "+N min" que o aluno tinha ganhado antes de começar. Devolve as versões escolhidas
// e quantos estados avulsos deixaram de marcar a versão.
function legacyMonitorVersions(cls, examKey, cfg) {
    const versions = new Set((Array.isArray(cfg.versionSnapshots) ? cfg.versionSnapshots : [])
        .map(snapshot => String((snapshot && snapshot.version) || '').trim().toUpperCase())
        .filter(Boolean));
    const configVersion = cfg.updatedAt || cfg.preparedAt || cfg.activeHistoryId || null;
    const chosen = {};
    let released = 0;
    Object.entries(memoryDB.studentExamState || {}).forEach(([key, state]) => {
        if (!state || typeof state !== 'object' || state.applicationId || state.versionAssigned !== true) return;
        const email = String(state.studentEmail || '').trim().toLowerCase();
        if (!email || String(state.examKey || '').trim() !== examKey || key !== `${email}_${examKey}`) return;
        if (state.examConfigVersion && configVersion && state.examConfigVersion !== configVersion) return;
        const version = String(state.assignedVersion || '').trim().toUpperCase();
        if (!versions.has(version) || !studentRecordInClass(email, cls)) return;
        chosen[email] = version;
        const onlyTheChoice = !(Number(state.startedAt) > 0)
            && typeof state.timerRemaining !== 'number'
            && !(state.answers && typeof state.answers === 'object' && Object.keys(state.answers).length)
            && state.tokenValidated !== true;
        if (onlyTheChoice) {
            state.versionAssigned = false;
            released += 1;
        }
    });
    return { chosen, released };
}

// Momento aproximado do encerramento de uma aplicação refeita de um backup antigo: a
// última entrega dela; sem entrega, o último salvamento de uma tentativa; sem nada, a
// preparação. Nunca antes do início.
function approximateFinishedAt(applicationId, cfg) {
    const times = [];
    (memoryDB.submissions || []).forEach(sub => {
        if (!sub || String(sub.applicationId || '') !== applicationId) return;
        const at = Date.parse(sub.timestamp || sub.submittedAt || '');
        if (Number.isFinite(at)) times.push(at);
    });
    if (!times.length) {
        Object.values(memoryDB.studentExamState || {}).forEach(state => {
            if (!state || String(state.applicationId || '') !== applicationId) return;
            const at = Date.parse(state.savedAt || state.updatedAt || '');
            if (Number.isFinite(at)) times.push(at);
        });
    }
    if (!times.length) {
        const prepared = Date.parse(cfg.updatedAt || cfg.preparedAt || '');
        if (Number.isFinite(prepared)) times.push(prepared);
    }
    const start = Number(cfg.startTime) || 0;
    return times.length ? Math.max(start, ...times) : (start || null);
}

// Inicialização Assíncrona do Banco
// options.pausedAt: na restauração de um backup de versão anterior, o momento do
// backup (a aplicação pausada nele fica pausada desde então: o cronômetro não anda
// durante a pausa e ninguém ganha o tempo de novo). No boot, sem esse dado, "agora".
function migrateLegacyExamApplications(options = {}) {
    if (!Array.isArray(memoryDB.examApplications)) memoryDB.examApplications = [];
    let changed = false;
    // Aplicações pausadas por versões antigas passam a registrar o início da pausa
    // (o cronômetro fica congelado a partir dele). "+N min" de aluno duplicado na
    // aplicação vale só para a tentativa em que foi dado. Idempotente.
    memoryDB.examApplications.forEach(application => {
        if (normalizeLegacyApplicationPause(application)) changed = true;
        if (normalizeLegacyStudentAdjustments(application, memoryDB.studentExamState)) changed = true;
    });
    (memoryDB.classes || []).forEach(cls => {
        if (!cls || !cls.onlineExamConfigs) return;
        // A turma reescrita a partir da aplicação (configuração, liberação, prova ativa)
        // só conta como mudança quando ficou diferente (DES-08): antes ela era reescrita
        // sem marcar, e a diferença real só ia para o disco na gravação seguinte.
        const classBefore = JSON.stringify(cls);
        Object.keys(cls.onlineExamConfigs).forEach(examKey => {
            const cfg = cls.onlineExamConfigs[examKey];
            if (!cfg) return;
            let application = findExamApplication(memoryDB.examApplications, cfg.applicationId);
            const existed = !!application;
            const hasPreparedContent = cfg.activeHistoryId
                && Array.isArray(cfg.versionSnapshots)
                && cfg.versionSnapshots.length > 0;
            if (!application && hasPreparedContent) {
                const legacyStatus = ['prepared', 'waiting', 'running', 'paused', 'finished'].includes(cfg.status)
                    ? cfg.status
                    : (cfg.onlineActive ? 'running' : 'prepared');
                application = createExamApplication({
                    examKey,
                    courseId: cls.courseId,
                    studentClass: cls.name,
                    historyId: cfg.activeHistoryId,
                    config: {
                        ...cfg,
                        // A versão anterior (5b69148) guardava só o hash do token, com
                        // accessToken null: o token continua exigido. Antes o hash era
                        // descartado e qualquer aluno começava sem token.
                        accessTokenHash: cfg.accessTokenHash || hashExamToken(cfg.accessToken),
                        tokenEnabled: cfg.tokenEnabled === true || !!cfg.accessTokenHash || !!cfg.accessToken,
                        studentVersions: { ...(cfg.studentVersions || {}), ...legacyMonitorVersions(cls, examKey, cfg).chosen },
                    },
                    actor: 'migração automática',
                    status: legacyStatus,
                    now: cfg.startTime || Date.now(),
                });
                if (cfg.startTime) application.startsAt = Number(cfg.startTime);
                // Preparada quando a configuração diz (o Monitor lista as aplicações por essa
                // data). Antes ficava a hora da restauração, ou a do início da prova.
                const preparedAt = Date.parse(cfg.preparedAt || '');
                if (Number.isFinite(preparedAt) && preparedAt > 0 && preparedAt <= Date.parse(application.createdAt)) {
                    application.createdAt = new Date(preparedAt).toISOString();
                    application.preparedAt = application.createdAt;
                }
                if (legacyStatus === 'paused') {
                    // Pausada desde o momento do backup (ou de agora): nunca desde o
                    // início da prova, que devolveria a todos o tempo já usado.
                    const hint = Number(options.pausedAt);
                    const pausedAt = Math.max(Number(application.startsAt) || 0, Number.isFinite(hint) && hint > 0 ? hint : Date.now());
                    openApplicationPause(application, pausedAt);
                    application.updatedAt = new Date(pausedAt).toISOString();
                }
                if (legacyStatus === 'finished') {
                    const previousId = String(cfg.applicationId || '').trim();
                    const finishedAt = approximateFinishedAt(previousId || application.id, cfg);
                    if (finishedAt) {
                        application.finishedAt = new Date(finishedAt).toISOString();
                        application.endsAt = application.endsAt || finishedAt;
                        application.updatedAt = application.finishedAt;
                    }
                }
                // A configuração ainda aponta para a aplicação que sumiu (backup de versão
                // anterior, que não trazia as aplicações): ela volta com o mesmo
                // identificador, e as tentativas e entregas gravadas com ele continuam dela.
                const previousId = String(cfg.applicationId || '').trim();
                if (previousId) application.id = previousId;
                memoryDB.examApplications.push(application);
                changed = true;
            }
            if (!application) return;
            // Banco da versão anterior atualizado (a aplicação existe): a versão escolhida
            // no Monitor para quem ainda não tinha começado fica na aplicação e o estado
            // avulso deixa de marcá-la, como na restauração do backup. Antes ele virava a
            // tentativa do aluno, que era reiniciada com outra versão sorteada e sem o
            // "+N min" dado antes de começar (que ficava parado na aplicação). Idempotente.
            if (existed && application.status !== 'finished' && application.status !== 'cancelled') {
                const legacy = legacyMonitorVersions(cls, examKey, {
                    ...cfg,
                    versionSnapshots: Array.isArray(application.versionSnapshots) && application.versionSnapshots.length
                        ? application.versionSnapshots
                        : cfg.versionSnapshots,
                });
                if (legacy.released) changed = true;
                Object.entries(legacy.chosen).forEach(([email, version]) => {
                    if (!application.studentVersions || typeof application.studentVersions !== 'object') application.studentVersions = {};
                    if (application.studentVersions[email]) return;
                    application.studentVersions[email] = version;
                    changed = true;
                });
            }
            cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, cfg);
            const active = ACTIVE_APPLICATION_STATUSES.has(application.status);
            if (!cls.releasedItems) cls.releasedItems = {};
            cls.releasedItems[examKey] = active;
            if (active) {
                cls.activeExamKey = examKey;
                cls.activeApplicationId = application.id;
            }
        });
        if (JSON.stringify(cls) !== classBefore) changed = true;
    });
    return changed;
}

// Configuração da prova em cada turma conforme a aplicação dela; configuração sem
// aplicação (versões antigas) volta bloqueada e parada. Usada no boot e ao restaurar um
// backup de versão anterior. Devolve true só quando alguma turma mudou de fato (DES-08):
// antes toda turma com prova em andamento contava como "resetada", o boot imprimia
// "Provas online resetadas" e gravava de novo a cada início, mesmo sem mudar nada.
// Campo que já está no valor de destino não é reescrito (nem ganha um null que não
// tinha): a linha da turma continua igual à do arquivo.
function syncOnlineExamConfigsWithApplications() {
    if (!Array.isArray(memoryDB.classes)) return false;
    let resetSomething = false;
    memoryDB.classes.forEach(cls => {
        if (!cls || typeof cls !== 'object') return;
        const before = JSON.stringify(cls);
        let activeExamKey = null;
        let activeApplicationId = null;
        if (cls.onlineExamConfigs) {
            Object.keys(cls.onlineExamConfigs).forEach(examKey => {
                const cfg = cls.onlineExamConfigs[examKey];
                if (!cfg) return;
                const application = findExamApplication(memoryDB.examApplications, cfg.applicationId);
                if (application) {
                    cls.onlineExamConfigs[examKey] = applicationToOnlineConfig(application, cfg);
                    if (ACTIVE_APPLICATION_STATUSES.has(application.status)) {
                        activeExamKey = examKey;
                        activeApplicationId = application.id;
                    }
                    return;
                }
                if (cfg.onlineActive !== false) cfg.onlineActive = false;
                if (cfg.status !== 'not_applied') cfg.status = 'not_applied';
                if (cfg.startTime != null) cfg.startTime = null;
                if (cfg.waitingRoomStartTimestamp != null) cfg.waitingRoomStartTimestamp = null;
            });
        }
        // Prova ativa da turma: a última aplicação em andamento; sem nenhuma, a turma fica
        // sem prova ativa. activeApplicationId continua como estava quando não há
        // aplicação ativa (como antes).
        if (activeExamKey) {
            if (cls.activeExamKey !== activeExamKey) cls.activeExamKey = activeExamKey;
            if (cls.activeApplicationId !== activeApplicationId) cls.activeApplicationId = activeApplicationId;
        } else if (cls.activeExamKey) {
            cls.activeExamKey = null;
        }
        if (cls.releasedItems) {
            Object.keys(cls.releasedItems).forEach(key => {
                if (key.startsWith('Avaliacao_') && cls.releasedItems[key] === true && !cls.onlineExamConfigs?.[key]?.applicationId) {
                    cls.releasedItems[key] = false;
                }
            });
        }
        if (JSON.stringify(cls) !== before) resetSomething = true;
    });
    return resetSomething;
}

// Restaurar um backup de versão anterior (sem a coleção examApplications) é voltar
// àquele momento: as aplicações atuais (inclusive as criadas depois do backup) saem e
// são refeitas a partir das turmas do backup pelo mesmo caminho do boot para dados
// antigos. Antes as atuais ficavam: aplicação "finalizada" com as tentativas "em
// andamento" que vieram do backup, e aplicações posteriores ao backup sobrando.
function rebuildExamApplicationsFromClasses({ backupAt = null } = {}) {
    const discarded = Array.isArray(memoryDB.examApplications) ? memoryDB.examApplications.length : 0;
    memoryDB.examApplications = [];
    migrateLegacyExamApplications({ pausedAt: backupAt });
    syncOnlineExamConfigsWithApplications();
    return { discarded, rebuilt: memoryDB.examApplications.length };
}

// Versão dos dados lida no boot (A0): o que faltava, o que foi aplicado e o backup
// 'pre-atualizacao' (server.js prepareServer escreve data/backups/atualizacoes.json e o
// console; o cartão Sobre do A1 lê daqui).
let bootSchemaInfo = null;

function schemaBootInfo() {
    return bootSchemaInfo ? structuredClone(bootSchemaInfo) : null;
}

// Leitura direta do arquivo antes de qualquer gravação do boot: as tabelas que existem
// (banco novo = nenhuma do registro), a versão dos dados (schema_meta) e o destino
// externo do backup (config), para o backup 'pre-atualizacao' (a memória ainda não foi
// carregada).
async function readBootSchema() {
    const existing = new Set(await dbFile.tableNames(sqliteDb));
    const bancoNovo = !COLLECTION_TABLES.some(entry => MEMORY_KINDS.has(entry.kind) && existing.has(entry.table));
    const stored = await schemaMigrations.readSchemaMetaOn(sqliteDb);
    let config = null;
    if (existing.has('config')) {
        try {
            const row = await dbFile.getOn(sqliteDb, "SELECT value FROM config WHERE key = 'app_config'");
            config = row && row.value ? JSON.parse(row.value) : null;
        } catch (e) { config = null; }
    }
    return { bancoNovo, stored, config, plan: schemaMigrations.planSchema(stored.value) };
}

function runOnConnection(connection, sql, params = []) {
    return new Promise((resolve, reject) => connection.run(sql, params, err => (err ? reject(err) : resolve())));
}

// Uma migração de tipo 'sql' (tabelas próprias, kind 'store'): numa transação, dentro da
// fila de gravação. sql.run/get/all na conexão do banco.
function runSqlMigration(row) {
    return writer.runExclusive(async connection => {
        await runOnConnection(connection, 'BEGIN IMMEDIATE');
        try {
            const changed = await guardMigration(row, () => row.run({
                run: (sql, params = []) => runOnConnection(connection, sql, params),
                get: (sql, params = []) => dbFile.getOn(connection, sql, params),
                all: (sql, params = []) => dbFile.allOn(connection, sql, params),
            }));
            await runOnConnection(connection, 'COMMIT');
            return changed;
        } catch (err) {
            await runOnConnection(connection, 'ROLLBACK').catch(() => {});
            throw err;
        }
    });
}

// PRAGMA user_version = quantidade de migrações aplicadas (só espelho; o VACUUM INTO do
// backup carrega o cabeçalho). Falha não impede nada.
async function syncSchemaUserVersion() {
    const meta = schemaMigrations.normalizeSchemaMeta(memoryDB.schemaMeta);
    const count = meta.aplicadas.length;
    try {
        const row = await getSql('PRAGMA user_version');
        if (row && Number(Object.values(row)[0]) === count) return count;
        await writer.runExclusive(connection => runOnConnection(connection, `PRAGMA user_version = ${Math.max(0, Math.floor(count))}`));
    } catch (e) {
        logError('[BANCO] espelho da versão dos dados (user_version)', e);
    }
    return count;
}

// options (A0, CONF-16):
// - beforeMigrate(info): o backup 'pre-atualizacao', chamado antes do createTables e de
//   qualquer gravação quando há migração pendente num banco que não é novo. Sem a opção,
//   o de utils/backup.js (createPreUpdateBackup); false: sem backup (só testes). A falha
//   rejeita o init sem gravar nada (saída 2 no boot);
// - schema: 'boot' (padrão) roda as migrações e as normalizações; 'restore' (backup-cli
//   depois de trocar o banco) deixa tudo para o gancho 'schemaMigrations';
// - onPhase(fase): 'backup-atualizacao' e 'migrando' (serverLifecycle.setBootPhase).
async function init(options = {}) {
    const schemaMode = options.schema === 'restore' ? 'restore' : 'boot';
    const onPhase = typeof options.onPhase === 'function' ? options.onPhase : () => {};
    const startedAt = Date.now();
    // Integridade e PRAGMAs (busy_timeout, WAL, synchronous).
    await prepareConnection();
    // 0. Versão dos dados, direto do arquivo, antes de qualquer gravação (A0).
    const boot = await readBootSchema();
    const plan = boot.plan;
    let preUpdate = null;
    if (schemaMode === 'boot') {
        if (plan.unknown.length) {
            const newer = schemaMigrations.newerDatabaseError(plan);
            // Bancos de teste de outros ramos: só o aviso.
            if (process.env.TEST_MODE !== '1') throw newer;
            console.warn(`⚠️ ${newer.message} (TEST_MODE: seguindo assim mesmo.)`);
        }
        if (plan.pending.length && boot.stored.unreadable) {
            console.warn('⚠️ A linha da versão dos dados (schema_meta) está ilegível: as migrações rodam de novo (são idempotentes).');
        }
        if (plan.pending.length && !boot.bancoNovo && options.beforeMigrate !== false) {
            onPhase('backup-atualizacao');
            const backupFn = typeof options.beforeMigrate === 'function'
                ? options.beforeMigrate
                : info => require('./utils/backup.js').createPreUpdateBackup(info);
            preUpdate = await backupFn({
                pendentes: plan.pending.map(row => row.id),
                de: plan.versaoApp,
                para: schemaMigrations.appVersion(),
                config: boot.config,
            });
        }
    }
    // Tabelas do registro (CREATE TABLE IF NOT EXISTS: as novas nascem vazias).
    await ensureConnection();

    // 1. Executa migrações de arquivos JSON legados se houverem
    await migrateJsonToTable(DB_STUDENTS_FILE, 'students', 'email', true);
    await migrateJsonToTable(DB_CLASSES_FILE, 'classes', 'name', true);
    await migrateJsonToTable(DB_SUBMISSIONS_FILE, 'submissions', 'id', true);
    await migrateJsonToTable(DB_ADMINS_FILE, 'admins', 'email', true);
    await migrateJsonToTable(DB_FORUM_FILE, 'forum', 'id', true);
    
    await migrateJsonToTable(DB_NOTES_FILE, 'notes', '', false);
    await migrateJsonToTable(DB_ANNOTATIONS_FILE, 'annotations', '', false);
    await migrateJsonToTable(DB_EVALUATIONS_FILE, 'evaluations', '', false);
    await migrateJsonToTable(DB_PROGRESS_FILE, 'progress', '', false);
    await migrateJsonToTable(DB_UPLOADS_FILE, 'uploads', '', false);

    // Migração de config e course structure legados (singletons)
    if (fs.existsSync(CONFIG_FILE)) {
        try {
            const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
            await runSql("INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)", ['app_config', raw]);
            fs.renameSync(CONFIG_FILE, CONFIG_FILE + '.migrated');
        } catch(e){}
    }
    if (fs.existsSync(DB_COURSE_STRUCTURE_FILE)) {
        try {
            const raw = fs.readFileSync(DB_COURSE_STRUCTURE_FILE, 'utf8');
            await runSql("INSERT OR REPLACE INTO course_structure (key, value) VALUES (?, ?)", ['structure', raw]);
            fs.renameSync(DB_COURSE_STRUCTURE_FILE, DB_COURSE_STRUCTURE_FILE + '.migrated');
        } catch(e){}
    }

    // Histórico de digitação: a tabela antiga (JSON por tecla) passa para a tabela própria
    // numa transação única (idempotente), e os contadores saem de um GROUP BY.
    await keystrokeStore.migrateLegacy();
    await keystrokeStore.loadCounters();

    // 2. Carrega todas as coleções do registro (e semeia o motor de gravação).
    await loadRegisteredCollections();
    await loadDerivedTables();

    // A migração de studentClass para classes já vem do readStoredData.

    // 3. Garante defaults se tabelas estruturais estiverem vazias
    populateDefaultsIfEmpty();

    // Migração de contas administrativas e senhas legadas.
    // Fase 5.1: contas sem papel (ou com papel desconhecido) continuam sendo
    // administradores. O shape normalizado também é persistido no SQLite.
    // Fase 3 (FUN-13): os papéis do catálogo (adminRoles.js) ficam como estão; o escopo
    // de cada um decide o que se normaliza: turmas, cursos e escolas para 'turmas'
    // (professor, monitor), só escolas para 'escolas' (secretaria, coordenação).
    let needsSave = migrateLegacyExamApplications();
    if (memoryDB.admins && Array.isArray(memoryDB.admins)) {
        memoryDB.admins.forEach(admin => {
            if (!admin) return;

            const storedRole = typeof admin.role === 'string' ? admin.role.trim().toLowerCase() : '';
            const normalizedRole = storedRole && ADMIN_ROLE_IDS.includes(storedRole) ? storedRole : 'admin';
            const roleScope = roleScopeKind(normalizedRole);
            if (admin.role !== normalizedRole) {
                admin.role = normalizedRole;
                needsSave = true;
            }

            const unresolved = [];
            const normalizedAssignedClasses = [];
            if (roleScope === 'turmas' && Array.isArray(admin.assignedClasses)) {
                admin.assignedClasses.forEach(value => {
                    if (value && typeof value === 'object') {
                        const courseId = String(value.courseId || '').trim();
                        const className = String(value.className || value.name || '').trim();
                        if ((memoryDB.classes || []).some(cls => cls.courseId === courseId && cls.name === className)) {
                            normalizedAssignedClasses.push({ courseId, className });
                        } else if (className) unresolved.push(className);
                        return;
                    }
                    const className = String(value || '').trim();
                    const matches = (memoryDB.classes || []).filter(cls => cls.name === className);
                    if (matches.length === 1) normalizedAssignedClasses.push({ courseId: matches[0].courseId, className });
                    else if (className) unresolved.push(className);
                });
            }
            const uniqueAssignments = roleScope === 'turmas'
                ? uniqueSortedAssignments(normalizedAssignedClasses)
                : (roleScope === 'tudo' ? allClassAssignments() : []);
            if (!Array.isArray(admin.assignedClasses) || JSON.stringify(admin.assignedClasses) !== JSON.stringify(uniqueAssignments)) {
                admin.assignedClasses = uniqueAssignments;
                needsSave = true;
            }

            const validSchoolIds = new Set((memoryDB.schools || []).map(school => String(school && school.id || '')).filter(Boolean));
            const validCourseIds = new Set((memoryDB.courses || [])
                .filter(course => course && !course.deleted && course.status !== 'deleted' && course.status !== 'inactive')
                .map(course => String(course.id)));
            const normalizedSchoolIds = roleScope !== 'tudo'
                ? [...new Set((admin.assignedSchoolIds || []).map(value => String(value || '').trim()).filter(id => id && validSchoolIds.has(id)))]
                : [];
            const normalizedCourseIds = roleScope === 'turmas'
                ? [...new Set((admin.assignedCourseIds || []).map(value => String(value || '').trim()).filter(id => id && validCourseIds.has(id)))]
                : [];
            if (!Array.isArray(admin.assignedSchoolIds) || JSON.stringify(admin.assignedSchoolIds) !== JSON.stringify(normalizedSchoolIds)) {
                admin.assignedSchoolIds = normalizedSchoolIds;
                needsSave = true;
            }
            if (!Array.isArray(admin.assignedCourseIds) || JSON.stringify(admin.assignedCourseIds) !== JSON.stringify(normalizedCourseIds)) {
                admin.assignedCourseIds = normalizedCourseIds;
                needsSave = true;
            }
            if (JSON.stringify(admin.unresolvedAssignedClasses || []) !== JSON.stringify(unresolved)) {
                admin.unresolvedAssignedClasses = unresolved;
                needsSave = true;
            }

            const normalizedAdditionalPermissions = roleScope !== 'tudo'
                ? normalizeAdditionalPermissions(admin.additionalPermissions, normalizedRole)
                : [];
            if (!Array.isArray(admin.additionalPermissions) || JSON.stringify(admin.additionalPermissions) !== JSON.stringify(normalizedAdditionalPermissions)) {
                admin.additionalPermissions = normalizedAdditionalPermissions;
                needsSave = true;
            }

            if (admin.password && !isHashed(admin.password)) {
                admin.password = hashPassword(admin.password);
                needsSave = true;
            }
        });
    }
    if (memoryDB.students && Array.isArray(memoryDB.students)) {
        memoryDB.students.forEach(student => {
            if (student.email && student.email.toLowerCase() === 'alan@alan.com'
                && student.name === 'Alan Marciano' && verifyPassword(student.password, '123')) {
                if (student.status !== 'Inativo' || student.mustChangePassword !== true) {
                    student.status = 'Inativo';
                    student.mustChangePassword = true;
                    needsSave = true;
                }
            }
            if (student.password && !isHashed(student.password)) {
                student.password = hashPassword(student.password);
                needsSave = true;
            }
            // Backfill: alunos antigos sem status recebem "Ativo" (idempotente).
            if (!student.status || String(student.status).trim() === "") {
                student.status = "Ativo";
                needsSave = true;
            }
            // DES-03: `studentClass` gravado como objeto (aprovação + matrícula em lote)
            // volta a ser o nome da turma; idempotente.
            if (normalizeStoredStudentClasses(student)) needsSave = true;
        });
    }
    if (memoryDB.config && memoryDB.config.adminPassword && !isHashed(memoryDB.config.adminPassword)) {
        memoryDB.config.adminPassword = hashPassword(memoryDB.config.adminPassword);
        needsSave = true;
    }
    // Hashes SHA-256 antigos viram scrypt-sha256$ antes de o servidor atender (SEG-X2).
    // O aviso aparece só quando há o que converter (no primeiro boot depois de atualizar).
    const legacyPasswordCount = countLegacyPasswordHashes(memoryDB);
    if (legacyPasswordCount > 0) {
        console.log(`Protegendo ${legacyPasswordCount} senha(s) no formato antigo...`);
        if (await upgradeLegacyPasswordHashes(memoryDB)) needsSave = true;
    }
    // Segredo dos identificadores opacos das alternativas da prova (AVA-05). Gerado uma
    // vez e gravado antes de servir: os identificadores não mudam ao reiniciar.
    if (memoryDB.config && typeof memoryDB.config === 'object'
        && (typeof memoryDB.config.examAnswerSecret !== 'string' || memoryDB.config.examAnswerSecret.length < 32)) {
        memoryDB.config.examAnswerSecret = crypto.randomBytes(32).toString('hex');
        needsSave = true;
    }
    // Migrações do registro (A0, backend/migrations/index.js) que faltam, na ordem, e as
    // normalizações de todo boot, com db.save bloqueado; tudo entra na mesma gravação das
    // normalizações acima. Erro numa delas: nada da memória é gravado (saída 2).
    if (schemaMode === 'boot') {
        if (plan.pending.length && !boot.bancoNovo) onPhase('migrando');
        const applied = await schemaMigrations.applyOnBoot(memoryDB, {
            plan,
            now: Date.now(),
            guard: guardMigration,
            runSql: runSqlMigration,
            bancoNovo: boot.bancoNovo,
            preUpdate,
            startedAt,
        });
        if (applied.changed) needsSave = true;
        bootSchemaInfo = {
            bancoNovo: boot.bancoNovo,
            pendentes: plan.pending.map(row => row.id),
            desconhecidas: plan.unknown.slice(),
            aplicadasAgora: applied.ran.map(item => item.id),
            atualizacao: applied.entry,
            backup: preUpdate,
        };
    } else {
        bootSchemaInfo = { bancoNovo: boot.bancoNovo, pendentes: plan.pending.map(row => row.id), desconhecidas: plan.unknown.slice(), aplicadasAgora: [], atualizacao: null, backup: null, restauracao: true };
    }
    // Senha inicial que sobrou no disco (A20 / P6-S6, SEG-21): a admin@local já trocou a
    // senha temporária, ou não existe mais (o banco do Alan, da versão 281029f, que nunca
    // apagava o arquivo). Conferido em todo boot, não só uma vez: a 281029f aberta de novo
    // depois da atualização também não apaga. Entra na mesma gravação (auditoria
    // bootstrap_credential_removed, quando 'migracao').
    if (schemaMode === 'boot' && bootstrapCredentialIsStale(memoryDB)
        && removeBootstrapCredential(memoryDB, { quando: 'migracao' })) {
        needsSave = true;
    }
    if (needsSave) {
        await saveToDisk();
    }
    if (schemaMode === 'boot') await syncSchemaUserVersion();

    // 4. Migração das avaliações do disco se não houver nenhuma cadastrada no DB
    if (Object.keys(memoryDB.evaluations).length === 0) {
        console.log("Migrando avaliações em Markdown da pasta para o SQLite...");
        const evaluations = {};
        const modulesList = ['FUTEC', 'FECOP', 'IRCOM'];
        modulesList.forEach(m => {
            for (let i = 1; i <= 5; i++) {
                const examKey = `Avaliacao_${m}_${i}`;
                const mdPath = path.join(CONTENT_DIR, `${examKey}.md`);
                if (fs.existsSync(mdPath)) {
                    try {
                        const mdContent = fs.readFileSync(mdPath, 'utf8');
                        const { evaluation: parsed, avisos } = parseEvaluationMarkdownWithWarnings(mdContent, examKey);
                        // Alternativa ou gabarito fora de a-e não some em silêncio (ENG-02).
                        avisos.forEach(aviso => console.warn(`[PROVA] ${examKey}: ${aviso}`));
                        if (parsed) {
                            evaluations[examKey] = parsed;
                        }
                    } catch (err) {
                        console.error(`Erro ao migrar ${examKey}:`, err);
                    }
                }
            }
        });
        memoryDB.evaluations = evaluations;
        
        await saveToDisk();
    }

    // 5. Ao LIGAR o servidor, nenhuma prova online deve voltar liberada ou rodando.
    // Zera o estado transitório das provas (liberação, status e cronômetro) para que o
    // professor libere/inicie manualmente quando a turma for fazer. Apostilas e gabaritos
    // mantêm sua liberação; só as avaliações são bloqueadas.
    if (syncOnlineExamConfigsWithApplications()) {
        console.log("🔒 Provas online resetadas para BLOQUEADAS/PARADAS no início do servidor.");
        await saveToDisk();
    }

    // Espaço livre do arquivo para o cartão Armazenamento e o "Precisa de você" (H1-c).
    await refreshStorageStats();

    console.log("💾 Banco de dados SQLite inicializado e carregado na memória.");
}

// Histórico de digitação da prova (utils/keystrokeStore.js): a fila dele entra no ciclo
// do motor de gravação, na mesma transação das coleções.
const keystrokeStore = createKeystrokeStore({
    connection: sqliteDb,
    trackStatement: trackedStatement,
    requestWrite: result => requestSave(writer.scopeFromOptions({ only: [KEYSTROKE_COLLECTION] }), { result }),
    runExclusive: fn => writer.runExclusive(fn),
    flush: () => writer.flush(),
});

// Motor de gravação (utils/dbWriter.js): fila, diff, transação e regravação.
const writer = createDbWriter({
    connection: sqliteDb,
    tables: COLLECTION_TABLES,
    getMemory: () => memoryDB,
    ready: ensureConnection,
    // Administradores pertencem sempre a todas as turmas, inclusive as criadas ou
    // removidas durante a execução; professores só às que ainda existem.
    beforeCycle: () => {
        const adminsChanged = syncAdminClassAssignments();
        const professorsChanged = syncProfessorAssignmentReferences();
        return adminsChanged || professorsChanged;
    },
    // A causa (erro do SQLite ou do plano) vai para o log: a pilha dela diz onde falhou,
    // e a mensagem já começa pelo código (SQLITE_BUSY: database is locked).
    logFailure: err => {
        logError('[GRAVAÇÃO] Não foi possível gravar no banco', (err && err.cause) || err);
    },
    busyTimeoutMs: () => connectionInfo.busyTimeoutMs,
    stores: new Map([[KEYSTROKE_COLLECTION, keystrokeStore]]),
});

// Verificador de gravação parcial (ICLASS_VERIFY_SAVES; ligado no node --test e no e2e):
// numa gravação parcial feita durante um pedido /api, o que mudou na memória desde o
// início do pedido (ou desde a gravação anterior dele) e ficou fora de only (ou linha
// antiga de coleção com append fora de changed) é acusado no console e em
// db.saveVerifyFailures e entra no ciclo assim mesmo, para o dado não se perder.
// A verificação é pulada quando outra coisa pode ter mudado a memória no meio: outro
// pedido /api (utils/persistenceContext.js) ou uma gravação de fora de pedido (timer,
// como a entrega automática do fim do tempo), que conta em backgroundSaveSeq.
const saveVerifyFailures = [];
let backgroundSaveSeq = 0;

function verifyPartialSave(context, scope) {
    const snapshot = context.snapshot;
    if (!snapshot || !isSoleApiRequest(context) || snapshot.backgroundSeq !== backgroundSaveSeq) return;
    writer.uncoveredChanges(snapshot.rows, scope).forEach(problem => {
        const entry = TABLE_BY_COLLECTION.get(problem.collection);
        scope.only.add(problem.collection);
        if (entry && entry.append && problem.existed) {
            const keys = scope.changed.get(problem.collection) || new Set();
            keys.add(problem.key);
            scope.changed.set(problem.collection, keys);
        }
        const signature = `${problem.collection}\u0000${problem.key}`;
        if (context.reported.has(signature)) return;
        context.reported.add(signature);
        const failure = {
            method: context.method,
            path: context.path,
            collection: problem.collection,
            key: problem.key,
            at: new Date().toISOString(),
        };
        saveVerifyFailures.push(failure);
        console.error(`[VERIFICAÇÃO DE GRAVAÇÃO] ${failure.method} ${failure.path} alterou "${failure.collection}" (chave ${failure.key}) sem incluir em only`);
    });
}

if (process.env.NODE_TEST_CONTEXT) {
    // node --test: uma gravação parcial esquecida reprova o arquivo de teste.
    process.on('exit', () => {
        if (!saveVerifyFailures.length) return;
        console.error(`[VERIFICAÇÃO DE GRAVAÇÃO] ${saveVerifyFailures.length} alteração(ões) fora da gravação parcial:`);
        saveVerifyFailures.forEach(item => console.error(`  ${item.method} ${item.path}: "${item.collection}" (chave ${item.key})`));
        process.exitCode = 1;
    });
}

// db.save(): gravação completa (compara todas as coleções). É o que todo código novo usa.
// db.save({ only, changed, detached }): parcial, só nas rotas anotadas (H1-c). Nome
// desconhecido lança TypeError na hora. Dentro de um pedido, a resposta espera o COMMIT
// (utils/persistenceContext.js), a não ser com detached: true (presença automática, timers).
// A promessa rejeita com DbWriteError (code 'ICLASS_DB_WRITE') quando não deu para gravar.
// Migração do registro rodando (A0): db.save lança erro na hora. A migração é pura; a
// gravação é uma só, no fim (init ou a restauração).
// A trava vale só enquanto fn roda: a de memória é síncrona (nenhum outro pedido grava no
// meio); a de tipo 'sql' (só no boot, sem pedidos) pode devolver promessa.
let migrationGuard = null;

function guardMigration(row, fn) {
    const previous = migrationGuard;
    migrationGuard = row;
    let result;
    try {
        result = fn();
    } catch (err) {
        migrationGuard = previous;
        throw err;
    }
    if (result && typeof result.then === 'function') {
        return Promise.resolve(result).finally(() => { migrationGuard = previous; });
    }
    migrationGuard = previous;
    return result;
}

function saveToDisk(options) {
    if (migrationGuard) {
        throw new Error(`A migração "${migrationGuard.nome}" (${migrationGuard.id}) tentou gravar no banco: migração não pode gravar (a gravação é uma só, no fim).`);
    }
    const scope = writer.scopeFromOptions(options);
    const detached = !!(options && typeof options === 'object' && options.detached === true);
    return requestSave(scope, { detached });
}

// Pede o ciclo com o escopo dado (db.save e as escritas de db.keystrokes). result(): o
// valor com que a promessa resolve depois do COMMIT (as teclas devolvem { inserted } etc.).
// As escritas de db.keystrokes não passam pelo verificador: não gravam nada da memória,
// e o que a rota mudou nela segue esperando o db.save() da própria rota (a troca de
// e-mail renomeia as teclas antes do db.save() completo do fim).
function requestSave(scope, { detached = false, result = null } = {}) {
    const adminsChanged = syncAdminClassAssignments();
    const professorsChanged = syncProfessorAssignmentReferences();
    if ((adminsChanged || professorsChanged) && !scope.full) scope.only.add('admins');
    const context = currentRequestContext();
    if (!context) backgroundSaveSeq += 1;
    const storeWrite = typeof result === 'function';
    if (context && !scope.full && !storeWrite) verifyPartialSave(context, scope);
    let completion = writer.request(scope);
    if (storeWrite) {
        completion = completion.then(() => result());
        // Sem quem espere, a falha não vira unhandledRejection (vai para o crash.log e,
        // dentro de um pedido, para o 503).
        completion.catch(() => {});
    }
    if (context) refreshSaveSnapshot(context, scope);
    // Dentro de um pedido a resposta espera esta gravação; a promessa devolvida sabe se a
    // rota tratou a falha (utils/persistenceContext.js).
    if (context && !detached) return trackRequestSave(context, completion);
    return completion;
}

// Foto da memória no início de um pedido /api, para o verificador.
function captureSaveSnapshot() {
    return { rows: writer.snapshotRows(), backgroundSeq: backgroundSaveSeq };
}

// Depois de uma gravação pedida no pedido, o que ela cobre passa a ser o ponto de
// partida da foto: uma gravação completa seguida de uma parcial no mesmo pedido não
// acusa o que a completa já levou.
function refreshSaveSnapshot(context, scope) {
    if (!context.snapshot) return;
    if (scope.full) {
        context.snapshot = captureSaveSnapshot();
        return;
    }
    const covered = new Set([...scope.only, ...scope.changed.keys()]);
    writer.snapshotRows(covered).forEach((rows, collection) => context.snapshot.rows.set(collection, rows));
}

// Espaço do arquivo (H1-c, DES-11, CONF-06): páginas livres (freelist_count × page_size),
// que ficam no arquivo depois de apagar dados e só voltam ao disco com o VACUUM (botão
// Compactar do cartão Armazenamento). As PRAGMAs são assíncronas: o valor fica guardado
// aqui e é renovado no boot, na tela (GET /api/admin/storage), depois da gravação
// completa da rede de segurança e da compactação. storageStatus() (síncrono) lê o último
// valor e, com ele mais velho que 1 min, pede uma renovação em segundo plano.
const STORAGE_STATS_MAX_AGE_MS = 60000;
// Sugestão de compactar no "Precisa de você" (decisões da fase 2, §3): espaço livre acima
// de 25% do arquivo. Abaixo de 1 MB livre não vale a pena (banco novo ou pequeno).
const COMPACT_SUGGEST_RATIO = 0.25;
const COMPACT_SUGGEST_MIN_FREE_BYTES = 1024 * 1024;
const fileStats = { pageSize: null, pageCount: null, freelistCount: null, at: null };
let fileStatsRefresh = null;

function refreshStorageStats() {
    if (fileStatsRefresh) return fileStatsRefresh;
    const pending = (async () => {
        try {
            await ensureConnection();
            const number = row => {
                const value = row ? Number(Object.values(row)[0]) : NaN;
                return Number.isFinite(value) ? value : null;
            };
            const pageSize = number(await getSql('PRAGMA page_size'));
            const pageCount = number(await getSql('PRAGMA page_count'));
            const freelistCount = number(await getSql('PRAGMA freelist_count'));
            Object.assign(fileStats, { pageSize, pageCount, freelistCount, at: new Date().toISOString() });
        } catch (e) {
            // Banco fechado ou ocupado: fica o último valor.
        }
    })();
    fileStatsRefresh = pending;
    pending.then(() => { if (fileStatsRefresh === pending) fileStatsRefresh = null; });
    return pending;
}

// Estado do armazenamento com o espaço livre renovado antes quando o último valor passou
// de maxAgeMs (padrão 1 min; as três PRAGMAs levam milissegundos). Para quem decide pelo
// freeBytes na hora (o item "Compactar o banco" do "Precisa de você"): storageStatus()
// sozinho devolve o valor guardado e só renova em segundo plano, e o item dependia de
// alguém abrir o cartão Armazenamento (H1-c, sobra da J2). O limite de idade é o limite
// de frequência: a fila consultada a cada 30 s renova no máximo uma vez por minuto.
async function freshStorageStatus({ maxAgeMs = STORAGE_STATS_MAX_AGE_MS } = {}) {
    const statsAge = fileStats.at ? Date.now() - Date.parse(fileStats.at) : Infinity;
    if (statsAge > maxAgeMs && !writer.isClosed()) await refreshStorageStats();
    return storageStatus();
}

// Pasta de dados dentro do OneDrive (CONF-05): conferida uma vez, no carregamento.
const SYNCED_FOLDER = syncedFolderInfo(DATA_DIR);

// Estado do armazenamento (fonte única: cartão Armazenamento do H1-c e /api/health do H3).
function storageStatus() {
    const fileSize = file => { try { return fs.statSync(file).size; } catch (e) { return 0; } };
    const rows = {};
    COLLECTION_TABLES.forEach(entry => {
        const value = memoryDB[entry.collection];
        if (entry.kind === 'array') rows[entry.collection] = Array.isArray(value) ? value.length : 0;
        else if (entry.kind === 'object') rows[entry.collection] = value && typeof value === 'object' ? Object.keys(value).length : 0;
        else if (entry.kind === 'singleton') rows[entry.collection] = value === undefined ? 0 : 1;
    });
    const status = writer.status();
    const statsAge = fileStats.at ? Date.now() - Date.parse(fileStats.at) : Infinity;
    if (statsAge > STORAGE_STATS_MAX_AGE_MS && !writer.isClosed()) refreshStorageStats();
    const databaseBytes = fileSize(dbPath);
    const walBytes = fileSize(`${dbPath}-wal`);
    const freeBytes = fileStats.pageSize !== null && fileStats.freelistCount !== null ? fileStats.pageSize * fileStats.freelistCount : null;
    // Tamanho do banco para a proporção: o maior entre o arquivo e as páginas que o
    // SQLite conta (em WAL, o arquivo só cresce depois do checkpoint).
    const logicalBytes = fileStats.pageSize !== null && fileStats.pageCount !== null ? fileStats.pageSize * fileStats.pageCount : 0;
    const baseBytes = Math.max(databaseBytes, logicalBytes);
    return {
        // Teclas da prova gravadas (tabela própria, pelos contadores).
        keystrokes: keystrokeStore.api.total(),
        journalMode: connectionInfo.journalMode,
        synchronous: connectionInfo.synchronous,
        busyTimeoutMs: connectionInfo.busyTimeoutMs,
        databaseBytes,
        walBytes,
        // Tamanho do banco que vale para a proporção do espaço recuperável (o maior entre o
        // arquivo e as páginas do SQLite): o cartão e a fila usam este, não databaseBytes,
        // que em WAL antes do checkpoint pode ser só a página inicial (4 KB).
        allocatedBytes: baseBytes,
        // Espaço recuperável pelo Compactar (null até a primeira leitura das PRAGMAs).
        freeBytes,
        freeBytesAt: fileStats.at,
        compactSuggested: freeBytes !== null && baseBytes > 0
            && freeBytes >= COMPACT_SUGGEST_MIN_FREE_BYTES
            && freeBytes > baseBytes * COMPACT_SUGGEST_RATIO,
        // Pasta de dados dentro do OneDrive: aviso no console e no cartão (CONF-05).
        inSyncedFolder: SYNCED_FOLDER.inSyncedFolder,
        syncedFolderProvider: SYNCED_FOLDER.provider,
        rows,
        lastFullSaveAt: status.lastFullSaveAt,
        lastFullSaveMs: status.lastFullSaveMs,
        commitP95Ms: status.commitP95Ms,
        lastWriteError: status.lastWriteError,
        pendingRetry: status.pendingRetry,
        nextRetryAt: status.nextRetryAt,
        lastCycle: status.lastCycle,
        // Falhas seguidas da gravação, tiradas de lastWriteError e da nova tentativa
        // pendente (H3b, sem contador próprio): 0 depois de um COMMIT; com a falha ainda
        // pendente, as rodadas de nova tentativa do motor (a primeira falha conta 1). Uma
        // rajada de pedidos que falha junto conta uma rodada só.
        consecutiveFailures: status.lastWriteError && status.pendingRetry ? Math.max(1, status.retryAttempt || 0) : 0,
        saving: status.running,
        savesSinceBoot: status.cycles,
        // Houve gravação parcial desde a última completa (a rede de segurança a cobre).
        partialSinceFullSave: status.partialSinceFullSave,
    };
}

// VACUUM / VACUUM INTO dentro do runExclusive (decisões §12, sobra do H4b): espera as
// leituras diretas em andamento (até 2 s; os pings que chegam agora respondem pelo
// último resultado, porque a fila está "running") e, se mesmo assim o sqlite responder
// "SQL statements in progress", tenta de novo até 5 vezes, com 200 ms entre elas.
// beforeRetry apaga o arquivo parcial do VACUUM INTO antes de cada nova tentativa.
const VACUUM_BUSY_RETRIES = 5;
const VACUUM_BUSY_RETRY_MS = 200;

function isStatementsInProgress(err) {
    return !!err && /SQL statements in progress/i.test(String(err.message || err));
}

async function vacuumExclusive(run, { beforeRetry = null } = {}) {
    let open;
    const gate = { promise: new Promise(resolve => { open = resolve; }) };
    vacuumGate = gate;
    try {
        await waitDirectStatementsIdle(2000);
        for (let attempt = 0; ; attempt += 1) {
            try {
                return await run();
            } catch (err) {
                if (!isStatementsInProgress(err) || attempt >= VACUUM_BUSY_RETRIES) throw err;
                await new Promise(resolve => setTimeout(resolve, VACUUM_BUSY_RETRY_MS));
                await waitDirectStatementsIdle(1000);
                if (typeof beforeRetry === 'function') beforeRetry();
            }
        }
    } finally {
        if (vacuumGate === gate) vacuumGate = null;
        open();
    }
}

// Compactar o banco (H1-c, DES-11): VACUUM pela fila (db.runExclusive, nenhuma gravação
// no meio) e, como o banco está em WAL, o checkpoint com TRUNCATE leva o resultado para o
// database.db e zera o -wal. As gravações pedidas antes passam primeiro; as pedidas
// durante esperam. Quem chama confere antes que não há prova em andamento e que há espaço
// em disco (rota POST /api/admin/storage/compact). Devolve o estado antes e depois.
// beforeVacuum (opcional): conferência feita dentro do runExclusive, logo antes do
// VACUUM, quando nenhuma gravação roda e a memória não muda no meio. Devolvendo um erro,
// a compactação não acontece e a promessa rejeita com ele: a rota confere de novo se uma
// prova começou enquanto esperava o disco e a fila (sobra do H1-c na J2).
async function compactDatabase({ beforeVacuum = null } = {}) {
    await refreshStorageStats();
    const before = storageStatus();
    const started = Date.now();
    await writer.runExclusive(async connection => {
        const refusal = typeof beforeVacuum === 'function' ? beforeVacuum() : null;
        if (refusal) throw refusal;
        // O checkpoint fica dentro da mesma espera: com leituras da conexão em andamento
        // ele esperava por elas (a consulta do Monitor sem parar o segurava).
        await vacuumExclusive(async () => {
            await new Promise((resolve, reject) => connection.exec('VACUUM', err => (err ? reject(err) : resolve())));
            await new Promise((resolve, reject) => connection.exec('PRAGMA wal_checkpoint(TRUNCATE)', err => (err ? reject(err) : resolve())));
        });
    });
    const ms = Date.now() - started;
    await refreshStorageStats();
    return { before, after: storageStatus(), ms };
}

// Cópia consistente do banco para o backup (H4a: CONF-07, OPS-03), sem o JSON do banco
// inteiro (que travava o servidor 3 a 6 s num banco de um ano e subia a memória em
// centenas de MB). Primeiro uma gravação completa (o que está na memória vai para o
// disco; se ela falhar, a cópia não é feita), depois VACUUM INTO pela fila
// (db.runExclusive: nenhuma gravação no meio, fora de transação, que o VACUUM recusa).
// Gravações pedidas durante a cópia esperam e entram logo depois. A cópia sai em modo
// journal normal (sem -wal), legível sozinha. O destino não pode existir. Na cópia, as
// tabelas fora do backup (TABLES_OUTSIDE_BACKUP: as sessões) ficam vazias, fora da fila
// (o arquivo é só da cópia). Depois, numa conexão só de leitura da cópia: quick_check
// exatamente 'ok', contagem de cada tabela e SHA-256 por stream. Devolve
// { file, bytes, sha256, tabelas, quickCheck, ms }. A cópia de antes de uma restauração
// (antes.db) também sai sem as sessões: a restauração, feita ou desfeita, pede que todos
// entrem de novo.
async function snapshotTo(file) {
    const target = path.resolve(String(file || ''));
    if (!file || fs.existsSync(target)) throw new Error(`O arquivo da cópia do banco já existe ou não foi informado: ${target}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const started = Date.now();
    await saveToDisk({ detached: true });
    await writer.runExclusive(connection => vacuumExclusive(() => new Promise((resolve, reject) => {
        connection.run('VACUUM INTO ?', [target], err => (err ? reject(err) : resolve()));
    }), { beforeRetry: () => fs.rmSync(target, { force: true }) }));
    await dbFile.clearTablesInCopy(target, TABLES_OUTSIDE_BACKUP);
    const ms = Date.now() - started;
    const info = await dbFile.inspectDatabaseFile(target);
    return { ...info, ms };
}

// Cópia do arquivo como está, para o backup 'pre-atualizacao' (A0): no boot, antes do
// createTables e antes de a memória ser carregada, sem passar pela fila de gravação (não
// há nada nela ainda, e o db.save do snapshotTo gravaria a memória vazia). Mesma saída do
// snapshotTo (sem as sessões, conferida pelo quick_check).
async function snapshotRawTo(file) {
    const target = path.resolve(String(file || ''));
    if (!file || fs.existsSync(target)) throw new Error(`O arquivo da cópia do banco já existe ou não foi informado: ${target}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const started = Date.now();
    await prepareConnection();
    await vacuumExclusive(() => new Promise((resolve, reject) => {
        sqliteDb.run('VACUUM INTO ?', [target], err => (err ? reject(err) : resolve()));
    }), { beforeRetry: () => fs.rmSync(target, { force: true }) });
    await dbFile.clearTablesInCopy(target, TABLES_OUTSIDE_BACKUP);
    const info = await dbFile.inspectDatabaseFile(target);
    return { ...info, ms: Date.now() - started };
}

// Rede de segurança da gravação parcial (H1-c, DES-01): de 10 em 10 min (timer registrado
// no server.js), se houve gravação parcial desde a última completa, uma gravação completa
// assim que a fila esvaziar (ou depois de 30 s, na fila mesmo assim). Ela leva ao disco o
// que uma rota anotada tenha esquecido no only; se encontrar alguma linha para gravar
// sozinha (sem outro pedido junto no mesmo ciclo), o crash.log diz quais coleções, para
// corrigir a anotação. Nunca rejeita (a falha de gravação já vai para o crash.log pelo
// motor, que regrava sozinho).
// Com prova em andamento (aplicação em ACTIVE_APPLICATION_STATUSES), a gravação completa
// espera (contrato de processo e timers do H3c): num banco de um ano ela segura a fila por
// algumas centenas de ms, o que atrasaria o rascunho de 40 alunos. O teto de espera é de
// 2 h desde o primeiro adiamento, para uma aplicação esquecida aberta não deixar a rede
// de segurança parada para sempre; ao fim da prova, a próxima rodada (em até 10 min) grava.
// O adiamento é contado por aplicação (id -> primeiro adiamento com ela aberta) e sai do
// mapa em toda rodada em que ela não está mais em andamento, inclusive quando não há
// gravação parcial pendente (a prova terminou com uma gravação completa): sem isso, um
// adiamento antigo de uma prova já encerrada fazia a gravação completa rodar logo no
// primeiro tick da prova seguinte, mesmo com as duas provas uma depois da outra.
const SAFETY_NET_INTERVAL_MS = 10 * 60 * 1000;
const SAFETY_NET_IDLE_WAIT_MS = 30000;
const SAFETY_NET_MAX_DEFER_MS = 2 * 60 * 60 * 1000;
let safetyNetRun = null;
const safetyNetDeferredSince = new Map();

function activeApplicationIds() {
    return (memoryDB.examApplications || [])
        .filter(item => item && ACTIVE_APPLICATION_STATUSES.has(item.status))
        .map((item, index) => String(item.id || `sem-id-${index}`));
}

function countActiveApplications() {
    return activeApplicationIds().length;
}

function runSafetyNetSave({ idleWaitMs = SAFETY_NET_IDLE_WAIT_MS, now = Date.now() } = {}) {
    if (safetyNetRun) return safetyNetRun;
    // Antes de qualquer saída cedo: aplicação que não está mais em andamento perde o
    // adiamento (ver o comentário acima).
    const activeIds = activeApplicationIds();
    const activeSet = new Set(activeIds);
    for (const id of [...safetyNetDeferredSince.keys()]) {
        if (!activeSet.has(id)) safetyNetDeferredSince.delete(id);
    }
    if (writer.isClosed() || !writer.status().partialSinceFullSave) return Promise.resolve({ ran: false, rows: 0, found: 0 });
    const activeApplications = activeIds.length;
    if (activeApplications > 0) {
        for (const id of activeSet) {
            if (!safetyNetDeferredSince.has(id)) safetyNetDeferredSince.set(id, now);
        }
        const oldest = Math.min(...safetyNetDeferredSince.values());
        if (now - oldest < SAFETY_NET_MAX_DEFER_MS) {
            return Promise.resolve({ ran: false, rows: 0, found: 0, deferred: true, activeApplications });
        }
    }
    // Rodou (sem prova, ou pelo teto): o teto recomeça a contar no próximo adiamento.
    safetyNetDeferredSince.clear();
    const pending = (async () => {
        try {
            await writer.waitIdle(idleWaitMs);
            if (writer.isClosed()) return { ran: false, rows: 0, found: 0 };
            const report = await saveToDisk({ detached: true });
            const rows = Number(report && report.rows) || 0;
            const found = report && report.requests === 1 ? rows : 0;
            if (found > 0) {
                const collections = Object.entries(report.collections || {})
                    .map(([collection, count]) => `${collection} (${count})`)
                    .join(', ');
                const message = `A gravação completa encontrou ${found} alteração(ões) sem gravação parcial: ${collections}`;
                // logError já põe a linha-resumo no console.
                logError('[GRAVAÇÃO] Rede de segurança', { message });
            }
            refreshStorageStats();
            return { ran: true, rows, found, collections: { ...(report && report.collections) } };
        } catch (err) {
            return { ran: true, rows: 0, found: 0, error: (err && (err.sqliteCode || err.code)) || 'ERRO' };
        }
    })();
    safetyNetRun = pending;
    pending.then(() => { if (safetyNetRun === pending) safetyNetRun = null; });
    return pending;
}

// Saúde da gravação (H3b, DES-08, CONF-12), para o /api/health e o cartão Saúde do H3c:
// um recorte de storageStatus(), que continua a fonte única (sem contadores próprios).
// - lastOkAt/lastDurationMs: o último ciclo que gravou (COMMIT ou nada a gravar);
// - lastErrorCode/consecutiveFailures: a falha mais recente e as falhas seguidas, de
//   lastWriteError e pendingRetry (zera no primeiro ciclo que grava);
// - saving: um ciclo ou tarefa exclusiva rodando agora.
function health() {
    const status = storageStatus();
    return {
        lastOkAt: status.lastCycle ? status.lastCycle.at : null,
        lastDurationMs: status.lastCycle ? status.lastCycle.ms : null,
        lastFullSaveAt: status.lastFullSaveAt,
        lastErrorCode: status.lastWriteError ? status.lastWriteError.code : null,
        lastErrorAt: status.lastWriteError ? status.lastWriteError.at : null,
        consecutiveFailures: status.consecutiveFailures,
        pendingRetry: status.pendingRetry,
        savesSinceBoot: status.savesSinceBoot,
        saving: status.saving,
        dbFileBytes: status.databaseBytes + status.walBytes,
    };
}

// Confere o banco de verdade com um SELECT 1 (H3b), com tempo-limite de 2 s e resultado
// guardado por 5 s (o /api/health pode ser consultado a cada segundo pelo launcher).
// Durante uma gravação não consulta: o sqlite3 poria o SELECT na fila atrás do ciclo (de
// até alguns segundos num banco grande) e o servidor pareceria travado; vale o último
// resultado (ok null quando ainda não houve nenhum). Nunca rejeita. consecutiveFailures:
// consultas seguidas que falharam fora de gravação (o H3c dá "com problemas" a partir de 2).
const PING_TIMEOUT_MS = 2000;
const PING_CACHE_MS = 5000;
let lastPing = null;
let pingFailures = 0;
let pingInFlight = null;

function pingResult(extra = {}) {
    const base = lastPing || { ok: null, at: null, ms: null, error: null };
    return { ...base, consecutiveFailures: pingFailures, ...extra };
}

function ping({ now = Date.now() } = {}) {
    if (lastPing && now - Date.parse(lastPing.at) < PING_CACHE_MS) return Promise.resolve(pingResult({ cached: true }));
    if (writer.status().running || vacuumGate) return Promise.resolve(pingResult({ cached: true, saving: true }));
    if (pingInFlight) return pingInFlight;
    const started = Date.now();
    const pending = new Promise(resolve => {
        let settled = false;
        const finish = (ok, error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            pingFailures = ok ? 0 : pingFailures + 1;
            lastPing = { ok, at: new Date().toISOString(), ms: Date.now() - started, error: error ? String(error) : null };
            resolve(pingResult({ cached: false }));
        };
        const timer = setTimeout(() => finish(false, `sem resposta do banco em ${PING_TIMEOUT_MS / 1000} s`), PING_TIMEOUT_MS);
        if (typeof timer.unref === 'function') timer.unref();
        try {
            // Contado como leitura direta até o sqlite responder (mesmo depois do
            // tempo-limite do ping): o VACUUM do backup espera por ele.
            trackedStatement(end => sqliteDb.get('SELECT 1 AS ok', [], (err, row) => {
                end();
                if (err) return finish(false, err.code || err.message || err);
                return finish(!!row && Number(row.ok) === 1, row ? null : 'resposta vazia');
            }));
        } catch (err) {
            finish(false, (err && (err.code || err.message)) || err);
        }
    });
    // A consulta em andamento é liberada depois de responder. Não dentro do finish: com o
    // banco fechado ou quebrado o sqlite3 pode responder na hora, antes desta atribuição,
    // e a primeira falha ficaria guardada para sempre (sem contar as seguintes).
    pingInFlight = pending;
    pending.then(() => { if (pingInFlight === pending) pingInFlight = null; });
    return pending;
}

function defaultAdminEmail() {
    const first = (memoryDB.admins || []).find(a => a && a.email);
    return first ? String(first.email).toLowerCase() : 'admin@local';
}

// Gravação completa, espera da fila e fechamento da conexão (o SQLite aplica e apaga o
// -wal). Usado no desligamento ordenado do H3c (requestShutdown no server.js: Ctrl+C,
// SIGTERM, fechar a janela do console, Ctrl+Break, rota de controle e Reiniciar).
// Depois dele, db.save() rejeita com DbWriteError.
function close() {
    return writer.close();
}

module.exports = {
    init,
    defaultAdminEmail,
    get memory() { return memoryDB; },
    // Histórico de digitação da prova (tabela própria; utils/keystrokeStore.js).
    keystrokes: keystrokeStore.api,
    // Sessões gravadas lidas no boot, para a retomada (server.js prepareServer).
    takeBootAuthSessionRows,
    // Encerra as sessões de uma conta, também as do boot ainda não retomadas.
    revokeAccountSessions,
    // Senha inicial da admin@local no disco (A20 / P6-S6, SEG-21): o arquivo e quem o apaga
    // (primeiro acesso e troca da senha temporária).
    bootstrapCredentialFile,
    removeBootstrapCredential,
    // Ganchos pós-restauração ({ name, run }) e quem os roda (utils/backup.js).
    afterRestore: AFTER_RESTORE_HOOKS,
    runAfterRestore,
    currentNetworkSettings,
    currentProtectedConfig,
    COLLECTION_TABLES,
    TABLES_OUTSIDE_BACKUP,
    emptyCollectionValue,
    // Leitura das coleções de um arquivo de banco (boot e backup formato 2) e cópia
    // consistente pelo VACUUM INTO (H4a).
    readStoredData,
    snapshotTo,
    snapshotRawTo,
    // Versão dos dados (A0): o que o boot leu e aplicou, o espelho em user_version e o
    // que a restauração guarda antes do laço (gancho 'schemaMigrations').
    schemaBootInfo,
    syncSchemaUserVersion,
    currentStudentIds,
    currentSchemaMeta,
    get dbPath() { return dbPath; },
    save: saveToDisk,
    // Resolve quando toda gravação pedida até agora terminou (com sucesso ou não).
    flush: () => writer.flush(),
    // fn roda uma vez depois do próximo COMMIT que der certo (efeitos em disco que esperam
    // uma gravação que falhou; utils/studentLifecycle.js). false com o banco fechado.
    afterNextCommit: fn => writer.afterNextCommit(fn),
    // VACUUM e VACUUM INTO só por aqui: fn(conexão) roda com a fila de gravação parada.
    runExclusive: fn => writer.runExclusive(fn),
    close,
    storageStatus,
    refreshStorageStats,
    freshStorageStatus,
    compactDatabase,
    runSafetyNetSave,
    SAFETY_NET_INTERVAL_MS,
    SAFETY_NET_MAX_DEFER_MS,
    health,
    ping,
    captureSaveSnapshot,
    get saveVerifyFailures() { return saveVerifyFailures; },
    clearSaveVerifyFailures() { saveVerifyFailures.length = 0; },
    DbWriteError,
    hashPassword,
    verifyPassword,
    hashPasswordAsync,
    verifyPasswordAsync,
    passwordHashQueueStatus,
    needsPasswordRehash,
    countLegacyPasswordHashes,
    upgradeLegacyPasswordHashes,
    allClassAssignments,
    syncAdminClassAssignments,
    rebuildExamApplicationsFromClasses,
    classStorageKey,
    isHashed
};
