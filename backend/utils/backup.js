const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { pipeline } = require('stream');
const db = require('../database.js');
const runtimePaths = require('../runtimePaths.js');
const { resolveInside } = require('./safePath.js');
const { normalizeStoredStudentClasses } = require('./students.js');
const zipInspect = require('./zipInspect.js');
const { mergeAuditTrails } = require('./audit.js');
const { logError, crashLogPath } = require('./errorLog.js');
const archive = require('./backupArchive.js');
const schema = require('./backupSchema.js');
const dbFile = require('./dbFile.js');
const store = require('./backupStore.js');
const settingsUtil = require('./settings.js');
const { recordAudit } = require('./audit.js');
const { KEYSTROKE_TABLE, LEGACY_KEYSTROKE_TABLE } = require('./keystrokeStore.js');
const { isFullAdmin } = require('./adminRoles.js');

const { backupRefusal } = schema;
const CONTENT_DIR = runtimePaths.CONTENT_DIR;
const DATA_DIR = runtimePaths.DATA_DIR;
const BACKUPS_DIR = runtimePaths.BACKUPS_DIR;
const MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
// Pasta de trabalho do backup (cópia do banco antes de compactar) e da restauração
// (envios, prévias extraídas). Nenhuma das duas entra em backup; as duas são limpas no
// boot (cleanWorkDirs).
const WORK_DIR = path.join(DATA_DIR, '.backup-trabalho');
const RESTORE_DIR = path.join(DATA_DIR, '.restauracao');
const UPLOADS_INBOX_DIR = path.join(RESTORE_DIR, 'envios');
// Marcador da restauração em andamento (decisões §12): dentro de .restauracao, que o
// contrato "Arquivos fora do banco" já deixa fora do banco e do backup. O boot limpa o
// resto da pasta, nunca esta (ver cleanWorkDirs e recoverInterruptedRestore).
const UNDO_DIR = path.join(RESTORE_DIR, 'desfazer');
// Coleções do backup: derivadas do registro único de tabelas (database.js,
// COLLECTION_TABLES), as que têm backup e não são derivadas. A ordem é a do registro.
// Entre elas está examApplications: sem as aplicações, restaurar um backup (por exemplo o
// salvo antes de "Resetar sala") voltava as entregas e a turma, mas não o status das
// aplicações. Backup de versão anterior sem a coleção: as aplicações atuais são
// descartadas e refeitas a partir das turmas do backup (ver legacyApplications).
const BACKUP_TABLES = db.COLLECTION_TABLES.filter(entry => entry.backup !== false && entry.kind !== 'derived');
const COLLECTIONS = BACKUP_TABLES.map(entry => entry.collection);
// Tabelas próprias (kind 'store', fora da memória: o histórico de digitação). Entram no
// backup desde o H4a: no JSON pelo db.keystrokes.exportRows() (coleção examKeystrokes) e
// no ZIP formato 2 dentro do próprio data/database.db. Na restauração voltam pelo
// importRows (JSON) ou pelo copyFromAttached (formato 2), substituindo as atuais.
const STORE_COLLECTIONS = new Set(BACKUP_TABLES.filter(entry => entry.kind === 'store').map(entry => entry.collection));

// Nome de cada coleção na prévia da restauração ("no backup × hoje").
const COLLECTION_LABELS = {
    students: 'Alunos',
    classes: 'Turmas',
    courses: 'Cursos',
    branding: 'Identidade visual',
    submissions: 'Entregas e notas',
    notes: 'Anotações dos alunos',
    annotations: 'Marcações nas apostilas',
    forum: 'Fórum',
    config: 'Configurações',
    courseStructure: 'Estrutura antiga dos cursos',
    evaluations: 'Avaliações',
    progress: 'Progresso nas apostilas',
    uploads: 'Registro de arquivos enviados',
    admins: 'Contas de acesso',
    proctoringLogs: 'Registros de foco na prova',
    examKeystrokes: 'Histórico de digitação',
    studentExamState: 'Tentativas de prova',
    broadcastMessages: 'Mensagens da prova',
    questionBank: 'Banco de questões',
    auditLogs: 'Auditoria',
    loginLogs: 'Registros de login',
    pedagogicalObservations: 'Observações pedagógicas',
    attendance: 'Presenças',
    certificates: 'Certificados',
    moduleAccess: 'Acessos aos módulos',
    schools: 'Escolas',
    announcements: 'Avisos e calendário',
    library: 'Biblioteca',
    examApplications: 'Aplicações de prova',
    legalDocuments: 'Termos e Privacidade',
    // Fase 3 (fundação A0): as coleções novas do registro.
    schemaMeta: 'Versão dos dados',
    assignments: 'Tarefas',
    assignmentSubmissions: 'Trabalhos entregues (registros)',
    assignmentFileTombstones: 'Arquivos de entregas removidos',
    assignmentBundleRewrites: 'Pacotes de curso a regravar (anonimização)',
    academicTerms: 'Períodos letivos',
    nonSchoolDays: 'Dias não letivos',
    classDiary: 'Diário de classe',
    classGroups: 'Grupos de alunos',
    conversations: 'Conversas',
    conversationMessages: 'Mensagens das conversas',
    guardianContacts: 'Contatos com responsáveis',
};

// Nota da linha da prévia para a coleção de uma função que o backup ainda não tinha
// (missing 'keep'): a de hoje fica.
const KEPT_MISSING_NOTE = 'fica como está (o backup é de antes desta função)';

function collectionLabel(collection) {
    return COLLECTION_LABELS[collection] || collection;
}

// Backup gerado por versão anterior do IClass, que não guardava as aplicações de prova.
function hasLegacyApplications(snapshot) {
    return !!(snapshot && snapshot.data && typeof snapshot.data === 'object' && snapshot.data.examApplications === undefined);
}

// Diz o que volta e o que não volta: o backup antigo não guardava as aplicações, só as
// turmas, as tentativas e as entregas.
const LEGACY_BACKUP_WARNING = 'Este backup é de uma versão anterior do IClass e não traz as aplicações de prova. '
    + 'Ao restaurar, as aplicações de prova atuais serão descartadas (inclusive as criadas depois do backup) e refeitas '
    + 'a partir das turmas do backup. Volta a última aplicação de cada prova em cada turma, com as tentativas, as '
    + 'respostas e as entregas dos alunos, o token de acesso e a versão escolhida no Monitor para quem ainda não tinha '
    + 'começado. As aplicações anteriores de uma prova reaplicada e as canceladas não voltam como aplicação, mas as '
    + 'notas delas continuam. Prova que estava pausada continua pausada, mas a pausa passa a contar do momento do backup, porque '
    + 'esse backup não guardava a hora da pausa: o tempo entre a pausa e o backup é descontado do tempo dos alunos. '
    + 'Não voltam: as contestações de questão feitas pelos alunos (esse backup não as guardava) e o "+N min" dado '
    + 'a um aluno que ainda não tinha começado a tentativa. O horário de encerramento das provas já encerradas é '
    + 'aproximado pela última entrega. Um backup de segurança dos dados atuais é criado antes.';

const BACKUP_BUSY_MESSAGE = 'Já há um backup em andamento. Tente de novo em alguns minutos.';
const SAFETY_BACKUP_FAILED_MESSAGE = 'Não foi possível salvar o backup de segurança; nada foi alterado.';

// adm-zip só nos testes e no buildFullZipBuffer (o ZIP formato 1 de antes, para conferir
// a compatibilidade); a produção usa o archiver e o zipInspect.
function getZipLib() { try { return require('adm-zip'); } catch (e) { return null; } }

// ---------------------------------------------------------------------------
// Um backup por vez (H4a): gerar (automático, manual, segurança, download) e restaurar
// usam a mesma trava em memória. Pedido com outro em andamento recebe 409.
// ---------------------------------------------------------------------------
// O trabalho em andamento guarda também o AbortController (o desligamento interrompe a
// gravação de um ZIP) e os .parcial que ele está gravando, para o desligamento e a saída
// do processo apagarem o que ficaria pela metade (sobra da J3, decisões §12).
let activeJob = null;

function backupBusyError() {
    return Object.assign(new Error(BACKUP_BUSY_MESSAGE), { status: 409, code: 'ICLASS_BACKUP_BUSY' });
}

async function withBackupLock(kind, fn) {
    if (activeJob) throw backupBusyError();
    const job = { kind, startedAt: Date.now(), controller: new AbortController(), partials: new Set() };
    activeJob = job;
    job.done = (async () => {
        try {
            return await fn(job);
        } finally {
            if (activeJob === job) activeJob = null;
        }
    })();
    return job.done;
}

function backupInProgress() {
    return activeJob ? { kind: activeJob.kind, startedAt: activeJob.startedAt } : null;
}

// Grava um ZIP formato 2 dentro do trabalho atual: o .parcial fica anotado enquanto é
// gravado e o AbortController do trabalho pode interrompê-lo.
async function saveZipInJob(job, options) {
    const partial = path.join(options.dir, `${options.name}.parcial`);
    if (job) job.partials.add(partial);
    try {
        return await archive.saveBackupZip({ ...options, signal: job ? job.controller.signal : null });
    } finally {
        if (job) job.partials.delete(partial);
    }
}

// Apaga, sem esperar, os .parcial do trabalho em andamento (saída do processo).
function removeActivePartialsSync() {
    if (!activeJob) return [];
    const removed = [];
    activeJob.partials.forEach(file => {
        try { fs.rmSync(file, { force: true }); removed.push(file); } catch (e) { /* saindo */ }
    });
    return removed;
}

// O processo vai sair (desligamento, Reiniciar, erro fatal, process.exit em qualquer
// ponto): o ZIP pela metade não fica em data/backups nem no pendrive.
process.once('exit', removeActivePartialsSync);

// Desligamento do servidor (server.js performShutdown): espera o backup em andamento por
// até waitMs; se ainda não terminou, interrompe (o AbortController do trabalho) e espera
// mais abortWaitMs. A gravação de um ZIP para no meio. A restauração para no próximo passo
// (applyRestore confere o sinal antes de cada mudança) e se desfaz ainda neste processo,
// com o banco aberto; por isso a espera depois do aviso é maior para ela
// (restoreAbortWaitMs, dentro do teto de 10 s do desligamento). Se nem assim terminar, o
// marcador fica e o próximo boot desfaz o resto. Os .parcial que sobrarem saem na hora.
// Devolve { waited, aborted, finished }.
async function settleForShutdown({ waitMs = 4000, abortWaitMs = 1500, restoreAbortWaitMs = 4000 } = {}) {
    const job = activeJob;
    if (!job) return { waited: false, aborted: false, finished: true };
    const settled = job.done.then(() => true, () => true);
    const within = ms => Promise.race([settled, new Promise(resolve => setTimeout(() => resolve(false), ms).unref())]);
    if (await within(waitMs)) return { waited: true, aborted: false, finished: true };
    job.controller.abort();
    const finished = await within(job.kind === 'restore' ? Math.max(abortWaitMs, restoreAbortWaitMs) : abortWaitMs);
    removeActivePartialsSync();
    return { waited: true, aborted: true, finished };
}

const RESTORE_ABORTED_MESSAGE = 'A restauração foi interrompida porque o servidor está sendo desligado; nada foi alterado. Tente de novo quando o IClass voltar.';

function restoreAbortedError() {
    return Object.assign(new Error(RESTORE_ABORTED_MESSAGE), { code: 'ICLASS_BACKUP_ABORTED', status: 503, restoreAborted: true });
}

// A restauração em andamento recebeu o aviso de desligamento: para antes da próxima
// mudança (o catch do applyRestore desfaz o que já tinha sido feito).
function stopRestoreIfShuttingDown() {
    if (activeJob && activeJob.kind === 'restore' && activeJob.controller.signal.aborted) throw restoreAbortedError();
}

// ---------------------------------------------------------------------------
// Snapshot dos dados na memória (JSON)
// ---------------------------------------------------------------------------

// As coleções da memória como estão (sem cópia; quem guarda para desfazer não altera).
function memorySnapshot() {
    const data = {};
    COLLECTIONS.forEach(key => { if (!STORE_COLLECTIONS.has(key) && db.memory[key] !== undefined) data[key] = db.memory[key]; });
    return { type: 'iclass-backup-data', version: '3.0', exportedAt: new Date().toISOString(), data };
}

// JSON de dados (formato antigo, ainda usado pelo GET /api/admin/backup/data): as
// coleções da memória e os .md de content/. Sem as teclas (tabela própria): o JSON
// completo, com elas, é o buildFullDataSnapshot.
function buildDataSnapshot() {
    const snapshot = memorySnapshot();
    const content = {};
    if (fs.existsSync(CONTENT_DIR)) {
        fs.readdirSync(CONTENT_DIR).filter(filename => filename.endsWith('.md')).forEach(filename => {
            content[filename] = fs.readFileSync(path.join(CONTENT_DIR, filename), 'utf8');
        });
    }
    return { ...snapshot, content };
}

// JSON de dados com o histórico de digitação (examKeystrokes, pelo exportRows). Antes o
// "Baixar dados (JSON)" saía sem as teclas (CONF-07, OPS-04).
async function buildFullDataSnapshot() {
    const snapshot = buildDataSnapshot();
    snapshot.data.examKeystrokes = await db.keystrokes.exportRows();
    return snapshot;
}

// JSON do backup cortado ou corrompido (download pela metade, arquivo editado à mão):
// antes o SyntaxError chegava à tela em inglês ("Unterminated string in JSON at
// position 300"), sem código e sem registro.
function parseBackupJson(text) {
    try {
        return JSON.parse(text);
    } catch (error) {
        if (error instanceof SyntaxError) throw backupRefusal('O arquivo de backup está corrompido ou incompleto e não pôde ser lido.');
        throw error;
    }
}

// Tipo e versão do JSON de dados e as regras de estrutura de cada coleção
// (utils/backupSchema.js, CONF-08). Devolve o snapshot; os avisos (que não bloqueiam)
// ficam em snapshot.warnings só para a prévia.
function validateDataSnapshot(snapshot) {
    if (!snapshot || snapshot.type !== 'iclass-backup-data' || !snapshot.data || typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) throw backupRefusal('Arquivo de backup inválido.');
    if (!String(snapshot.version || '').startsWith('3.')) throw backupRefusal('Versão de backup incompatível.');
    schema.validateBackupData(snapshot.data, BACKUP_TABLES);
    if (snapshot.content !== undefined && (!snapshot.content || typeof snapshot.content !== 'object' || Array.isArray(snapshot.content))) throw backupRefusal('Conteúdo Markdown inválido.');
    Object.keys(snapshot.content || {}).forEach(filename => {
        if (!/^[\w.\-() ]+\.md$/.test(filename)) throw backupRefusal(`Nome de conteúdo inválido: ${filename}`);
    });
    return snapshot;
}

function backupWarnings(snapshot) {
    try { return schema.validateBackupData(snapshot.data, BACKUP_TABLES).warnings; } catch (e) { return []; }
}

// ---------------------------------------------------------------------------
// Gerar backup (ZIP formato 2)
// ---------------------------------------------------------------------------

async function newWorkDir(base = WORK_DIR) {
    await fs.promises.mkdir(base, { recursive: true });
    return fs.promises.mkdtemp(path.join(base, `${archive.backupStamp()}-`));
}

// Limpa as pastas de trabalho deixadas por uma execução interrompida (boot): a cópia do
// banco em .backup-trabalho e os envios e prévias em .restauracao (os tokens de prévia
// ficam na memória e não sobrevivem ao reinício). Também volta uma pasta que ficou só
// como "anterior" numa troca interrompida no meio (recoverInterruptedSwaps).
// Os .parcial de um backup interrompido (processo parado no meio, kill, falta de luz)
// saem também, em data/backups e na pasta deste computador no destino externo (sobra da
// J3, decisões §12): os parados há mais de 1 min (um .parcial que ainda cresce é de outra
// gravação, como a backup-cli). Os mais novos que isso (o processo caiu logo antes do
// boot) saem na segunda passada, BOOT_LEFTOVER_RECHECK_MS depois do boot (server.js),
// em vez de esperar a limpeza depois do próximo backup.
const BOOT_LEFTOVER_AGE_MS = 60 * 1000;
const BOOT_LEFTOVER_RECHECK_MS = BOOT_LEFTOVER_AGE_MS + 5000;

function cleanWorkDirs() {
    try { fs.rmSync(WORK_DIR, { recursive: true, force: true }); } catch (e) { logError('limpeza da pasta de trabalho do backup', e); }
    // .restauracao: os envios e as prévias saem; a pasta do marcador (desfazer) fica. O
    // boot já passou por recoverInterruptedRestore: se ela não conseguiu desfazer tudo, o
    // marcador espera o próximo boot.
    let names = [];
    try { names = fs.readdirSync(RESTORE_DIR); } catch (e) { if (e.code !== 'ENOENT') logError('limpeza da pasta de trabalho da restauração', e); }
    names.filter(name => name !== path.basename(UNDO_DIR)).forEach(name => {
        try { fs.rmSync(path.join(RESTORE_DIR, name), { recursive: true, force: true }); } catch (e) { logError('limpeza da pasta de trabalho da restauração', e); }
    });
    recoverInterruptedSwaps();
    cleanStaleLeftovers();
}

// .parcial/.tmp de backup parados há mais de 1 min, em data/backups e no destino externo.
// Os do backup em andamento neste processo nunca saem (gravação lenta num pendrive).
function cleanStaleLeftovers() {
    const active = new Set(activeJob ? [...activeJob.partials] : []);
    let total = 0;
    backupDirs().forEach(dir => {
        try {
            const removed = store.cleanLeftovers(dir, { olderThanMs: BOOT_LEFTOVER_AGE_MS, skip: active });
            total += removed.length;
            if (removed.length) console.warn(`⚠️ Backup interrompido: ${removed.length} arquivo(s) pela metade removido(s) de ${dir}.`);
        } catch (e) { logError('limpeza dos backups interrompidos', e); }
    });
    return total;
}

// Gera um backup formato 2 em `dir` (padrão data/backups) com o nome
// <origem>_<variante>_<carimbo>.zip e o .sha256 ao lado. keepDbCopy: devolve também a
// cópia do banco (dbCopy, em workDir), que quem chama apaga depois (a restauração a usa
// para desfazer as teclas). lock false: quem chama já tem a trava.
async function createBackup({ origem = 'manual', variante = 'dados', dir = BACKUPS_DIR, keepDbCopy = false, lock = true } = {}) {
    const run = async () => {
        const workDir = await newWorkDir();
        let keep = false;
        try {
            const now = new Date();
            const dbInfo = await db.snapshotTo(path.join(workDir, 'database.db'));
            const saved = await saveZipInJob(activeJob, { dir, name: archive.backupFileName(origem, variante, now), dbInfo, variante, origem, now });
            if (keepDbCopy) {
                keep = true;
                return { ...saved, dbCopy: dbInfo.file, workDir };
            }
            return saved;
        } finally {
            if (!keep) await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
    };
    return lock ? withBackupLock(origem, run) : run();
}

// Download do backup formato 2 direto para a resposta (GET /api/admin/backup/full), sem
// gravar o ZIP no servidor. variante 'completo' (com data/uploads) ou 'dados'. O nome da
// função continua o de antes (o teste de erro troca esta função).
async function streamFullZip(output, { variante = 'completo', origem = 'download' } = {}) {
    return withBackupLock('download', async () => {
        const workDir = await newWorkDir();
        try {
            const dbInfo = await db.snapshotTo(path.join(workDir, 'database.db'));
            return await archive.writeBackupZip(output, { dbInfo, variante, origem, signal: activeJob ? activeJob.controller.signal : null });
        } finally {
            await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
    });
}

// Nome dos arquivos de backup no servidor: <grupo>[_<variante>]_<carimbo>.(zip|json).
// Os .json antigos e os .zip novos do mesmo grupo contam juntos na retenção.
function groupPattern(prefix) {
    const escaped = String(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped}(?:_(dados|completo))?_(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)\\.(zip|json)$`);
}

function groupFiles(prefix, dir = BACKUPS_DIR) {
    if (!fs.existsSync(dir)) return [];
    const pattern = groupPattern(prefix);
    return fs.readdirSync(dir)
        .map(name => ({ name, match: pattern.exec(name) }))
        .filter(item => item.match)
        .sort((a, b) => (a.match[2] < b.match[2] ? 1 : a.match[2] > b.match[2] ? -1 : 0));
}

// Guarda os `keep` mais recentes do grupo (pelo carimbo do nome) e apaga os mais antigos
// com o .sha256 deles. O mais recente nunca sai; arquivo fora do padrão nunca é tocado.
function pruneBackups(prefix, keep, dir = BACKUPS_DIR) {
    const limit = Math.max(1, Math.floor(Number(keep)) || 1);
    const removed = [];
    groupFiles(prefix, dir).slice(limit).forEach(item => {
        try {
            fs.rmSync(path.join(dir, item.name), { force: true });
            fs.rmSync(path.join(dir, `${item.name}.sha256`), { force: true });
            removed.push(item.name);
        } catch (e) {}
    });
    return removed;
}

// Backup automático dos dados (ZIP formato 2, variante dados) em data/backups com
// retenção: guarda os `keep` mais recentes do prefixo (contando os JSON antigos). Antes
// era o JSON do banco inteiro, sem as teclas, gravado de forma síncrona (o servidor parava
// segundos num banco de um ano). Devolve o caminho do arquivo.
async function runAutomaticBackup({ prefix = 'automatico', keep = 14 } = {}) {
    const saved = await createBackup({ origem: prefix, variante: 'dados' });
    pruneBackups(prefix, keep);
    return saved.file;
}

function lastAutomaticBackupAt(prefix = 'automatico') {
    const times = groupFiles(prefix).map(item => {
        try { return fs.statSync(path.join(BACKUPS_DIR, item.name)).mtimeMs; } catch (e) { return 0; }
    });
    return times.length ? Math.max(...times) : null;
}

// ---------------------------------------------------------------------------
// Backup diário: local e destino externo (H4b: OPS-03, CONF-11)
// ---------------------------------------------------------------------------
// Uma execução tira UMA cópia do banco (VACUUM INTO) e grava dois ZIPs com ela:
// - local: variante dados em data/backups (<origem>_dados_<carimbo>.zip);
// - externo, se configurado (settings.backup.destino): variante completo, com a biblioteca
//   (data/uploads), em <destino>/IClass-<computador>/<origem>_completo_<carimbo>.zip.
//   Antes de gravar, o espaço livre do destino precisa caber o banco e as pastas mais
//   uma folga; sem espaço, a etapa falha com alerta e nada além da retenção normal é
//   apagado.
// A falha de uma etapa fica em data/backups/estado.json (ultimaFalha, com a etapa:
// 'local', 'externo' ou 'verificacao'), aparece no cartão Backup e no "Precisa de você"
// do administrador. A falha do externo não desfaz o local.
const AUTO_DUE_MS = 20 * 3600000;
const AUTO_DEFER_MAX_MS = 48 * 3600000;
const EXTERNAL_FREE_MARGIN_BYTES = 64 * 1024 * 1024;
const ALERT_LATE_MS = 26 * 3600000;
const ALERT_GRACE_UPTIME_MS = 15 * 60000;

function backupDirs() {
    const dirs = [BACKUPS_DIR];
    const { destino } = settingsUtil.backupSettings();
    if (destino) dirs.push(store.externalDir(destino));
    return dirs;
}

function stageError(etapa, cause) {
    const err = cause instanceof Error ? cause : new Error(String(cause));
    if (!err.backupEtapa) err.backupEtapa = err.backupStage === 'verificacao' ? 'verificacao' : etapa;
    return err;
}

function megabytes(bytes) {
    return Math.max(1, Math.ceil((Number(bytes) || 0) / (1024 * 1024)));
}

function savedInfo(saved, extra = {}) {
    return { arquivo: saved.name, bytes: saved.bytes, sha256: saved.sha256, ...extra };
}

// Mensagem da falha para a tela, para o estado (estado.json, GET /backup/status, item
// "O backup falhou" da fila, externoErro) e para a auditoria: sem caminho interno, sem
// pilha e sem o texto cru do erro (contrato H9a: falha inesperada não expõe
// error.message). As recusas previstas (status < 500) têm texto próprio, já sem caminho;
// os erros de disco conhecidos viram frase em pt-BR com o código; o resto é genérico, com
// o código quando houver, e o detalhe fica no crash.log (logError de quem chama).
const SAFE_ERROR_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

function failureMessage(err) {
    if (!err) return 'Falha desconhecida.';
    if (err.status && err.status < 500) return String(err.message || '').slice(0, 300);
    const code = err.code && SAFE_ERROR_CODE.test(String(err.code)) ? ` (${err.code})` : '';
    if (err.code === 'ENOSPC') return 'O disco ficou sem espaço durante a gravação do backup.';
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) return `Sem permissão para gravar o backup${code}.`;
    if (['ENOENT', 'ENOTDIR', 'ENODEV', 'EIO', 'ENXIO'].includes(err.code)) return `A pasta do backup não está acessível${code}.`;
    if (err.backupEtapa === 'verificacao' || err.backupStage === 'verificacao') {
        return 'A conferência do backup recém-gravado falhou, e o arquivo foi descartado. Os detalhes ficam no registro de erros do servidor.';
    }
    return `Falha inesperada ao gravar o backup${code}. Os detalhes ficam no registro de erros do servidor.`;
}

const EXTERNAL_ABORTED_MESSAGE = 'A cópia no destino externo foi interrompida porque o servidor está sendo desligado; ela sai no próximo backup.';

async function recordFailure(etapa, err, { origem, destino = '', now = new Date() } = {}) {
    const alvo = etapa === 'externo' || (etapa === 'verificacao' && err && err.backupAlvo === 'externo') ? 'externo' : 'local';
    await store.updateState(state => ({
        ...state,
        ultimaFalha: { em: now.toISOString(), etapa, alvo, mensagem: failureMessage(err), origem, destino: alvo === 'externo' ? destino : '' },
    })).catch(e => logError('backup: gravação do estado', e));
}

// Cópia externa (variante completo) com a cópia do banco já tirada. Devolve o item salvo.
async function writeExternalCopy(job, { dbInfo, origem, now, settings }) {
    const destino = settings.destino;
    try {
        const stat = await fs.promises.stat(destino);
        if (!stat.isDirectory()) throw new Error('não é pasta');
    } catch (e) {
        // Sem o caminho na mensagem: ela vai para o estado e para o professor com
        // "Executar manutenção", que vê que há um destino, não onde (o administrador vê o
        // caminho no próprio cartão).
        throw Object.assign(new Error('O destino externo não está acessível (pendrive ou HD desconectado, ou pasta removida).'), { status: 400 });
    }
    const dir = store.externalDir(destino);
    await fs.promises.mkdir(dir, { recursive: true });
    const needed = await archive.estimateBackupBytes('completo', dbInfo.bytes) + EXTERNAL_FREE_MARGIN_BYTES;
    const free = await store.freeBytesAt(dir);
    if (free !== null && free < needed) {
        throw Object.assign(new Error(`Espaço insuficiente no destino externo: são necessários cerca de ${megabytes(needed)} MB e há ${Math.floor(free / 1048576)} MB livres. Nenhum backup antigo foi apagado por isso; libere espaço ou diminua "Guardar no destino".`), { status: 400, code: 'ENOSPC_DESTINO' });
    }
    try {
        const saved = await saveZipInJob(job, { dir, name: archive.backupFileName(origem, 'completo', now), dbInfo, variante: 'completo', origem, now, checkDbCrc: false });
        return { saved, dir };
    } catch (err) {
        if (err && err.backupStage === 'verificacao') err.backupAlvo = 'externo';
        throw err;
    }
}

// Execução do backup (automático ou "Fazer backup agora"). Devolve { local, externo,
// externoErro } (externoErro: a mensagem quando só a cópia externa falhou). Rejeita
// quando a parte local falha (ou com 409 se outro backup está em andamento).
async function runBackupJob({ origem = 'automatico', now = new Date(), req = null, actor = 'sistema' } = {}) {
    return withBackupLock(origem, async job => {
        const settings = settingsUtil.backupSettings();
        const workDir = await newWorkDir();
        try {
            let dbInfo;
            let local;
            try {
                dbInfo = await db.snapshotTo(path.join(workDir, 'database.db'));
                local = await saveZipInJob(job, { dir: BACKUPS_DIR, name: archive.backupFileName(origem, 'dados', now), dbInfo, variante: 'dados', origem, now });
            } catch (err) {
                const failed = stageError('local', err);
                if (failed.code !== 'ICLASS_BACKUP_ABORTED') await recordFailure(failed.backupEtapa, failed, { origem, now });
                throw failed;
            }
            await store.updateState(state => ({
                ...state,
                local: { ultimoSucesso: now.toISOString(), origem, ...savedInfo(local) },
                adiadoPorProva: null,
            })).catch(e => logError('backup: gravação do estado', e));
            store.applyRetention(BACKUPS_DIR, { scope: 'local', protect: [local.name] });
            store.pruneEditBackups(BACKUPS_DIR);
            store.cleanLeftovers(BACKUPS_DIR);
            const result = { local: { file: local.file, name: local.name, bytes: local.bytes, sha256: local.sha256 }, externo: null, externoErro: null };
            if (settings.destino) {
                try {
                    const { saved, dir } = await writeExternalCopy(job, { dbInfo, origem, now, settings });
                    await store.updateState(state => ({
                        ...state,
                        externo: { ...(state.externo || {}), destino: settings.destino, pasta: dir, ultimoSucesso: now.toISOString(), origem, ...savedInfo(saved) },
                    })).catch(e => logError('backup: gravação do estado', e));
                    store.applyRetention(dir, { scope: 'externo', guardarExterno: settings.guardarExterno, protect: [saved.name] });
                    store.cleanLeftovers(dir);
                    result.externo = { file: saved.file, name: saved.name, bytes: saved.bytes, sha256: saved.sha256, pasta: dir };
                } catch (err) {
                    // Desligamento no meio da cópia externa: o backup deste computador já
                    // está gravado e conferido, e vale. A resposta é a de sucesso (com a
                    // auditoria), e a cópia externa fica para o próximo backup. Não é falha
                    // do destino: o estado não muda.
                    if (err && err.code === 'ICLASS_BACKUP_ABORTED') {
                        result.externoErro = EXTERNAL_ABORTED_MESSAGE;
                        result.externoEtapa = 'externo';
                        result.externoInterrompido = true;
                        return result;
                    }
                    const failed = stageError('externo', err);
                    await recordFailure(failed.backupEtapa, failed, { origem, destino: settings.destino, now });
                    if (!(failed.status && failed.status < 500)) logError('backup: cópia no destino externo', failed);
                    result.externoErro = failureMessage(failed);
                    result.externoEtapa = failed.backupEtapa;
                }
                // Espelho dos arquivos das entregas (C11 / P1-i, D3 do P1): depois da cópia
                // externa (deu certo ou não: o espaço que faltou ao ZIP completo pode sobrar
                // para os arquivos novos), com a mesma trava. A falha dele nunca derruba o
                // backup: vai para o estado próprio ('espelho') e para a fila.
                result.espelho = await mirrorAssignmentsStep(job, { destino: settings.destino, now, req, actor });
            }
            return result;
        } finally {
            await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
    });
}

// Etapa do espelho das entregas no runBackupJob: copia, marca as lápides que já valem no
// destino (mirroredRemovalAt) e, quando algo mudou lá, grava 'assignment_files_mirrored'
// (categoria backup; ator 'sistema' no automático, quem pediu no "Fazer backup agora").
// Devolve { ok, copiados, bytes, removidosPorLapide } ou { ok: false, mensagem }.
async function mirrorAssignmentsStep(job, { destino, now, req = null, actor = 'sistema' }) {
    const mirror = require('./assignmentMirror.js');
    const outcome = await mirror.runMirrorStep({ job, destino, memory: db.memory, now, failureMessage: mirrorFailureMessage });
    if (!outcome.ok) return { ok: false, mensagem: outcome.mensagem, ...(outcome.interrompido ? { interrompido: true } : {}), ...(outcome.destinoFora ? { destinoFora: true } : {}) };
    const { resumo } = outcome;
    const marked = mirror.markTombstonesMirrored(db.memory, outcome.lapidesFeitas, now.getTime());
    const copiados = resumo.copiados + resumo.corrigidos;
    const changed = copiados > 0 || resumo.removidosPorLapide > 0;
    if (changed) {
        recordAudit(db.memory, {
            req,
            actor,
            action: 'assignment_files_mirrored',
            category: 'backup',
            details: { copiados, bytes: resumo.bytes, removidosPorLapide: resumo.removidosPorLapide },
        });
    }
    if (changed || marked.length) {
        await db.save({ only: ['auditLogs'], changed: { assignmentFileTombstones: marked }, detached: true })
            .catch(e => logError('espelho das entregas: gravação das lápides e da auditoria', e));
    }
    return { ok: true, copiados, bytes: resumo.bytes, removidosPorLapide: resumo.removidosPorLapide, arquivos: resumo.arquivos, diferentesDoRegistro: resumo.diferentesDoRegistro || 0 };
}

// Mensagem da falha do espelho: as recusas previstas (destino fora, sem espaço) com o
// texto próprio; o resto como as do backup (sem caminho nem texto cru, contrato H9a).
function mirrorFailureMessage(err) {
    if (err && err.code === 'EMIRROR_VERIFY') return 'Uma cópia de trabalho gravada no destino externo não conferiu (SHA-256 diferente) e foi descartada; ela é refeita no próximo backup. Confira o pendrive ou HD.';
    if (err && err.code === 'ENOSPC') return 'O destino externo ficou sem espaço durante a cópia dos trabalhos dos alunos.';
    const message = failureMessage(err);
    return message.replace('Falha inesperada ao gravar o backup', 'Falha inesperada ao copiar os trabalhos dos alunos').replace('Sem permissão para gravar o backup', 'Sem permissão para gravar a cópia dos trabalhos').replace('A pasta do backup não está acessível', 'A pasta da cópia dos trabalhos não está acessível');
}

// "Trazer arquivos do destino externo" (Sistema > Armazenamento, só administrador): com a
// trava do backup (um backup ou restauração em andamento responde 409).
// actor: quem pediu (deletedBy do arquivo daqui diferente do registro que vai para a lixeira).
async function recoverAssignmentFilesFromDestination({ actor = '' } = {}) {
    const { destino } = settingsUtil.backupSettings();
    if (!destino) throw Object.assign(new Error('Configure o destino externo no cartão Backup antes de trazer arquivos de lá.'), { status: 409, code: 'no_destination' });
    return withBackupLock('recuperar-entregas', job => require('./assignmentMirror.js').recoverAssignmentFiles({ destino, memory: db.memory, signal: job.controller.signal, actor }));
}

// Backup automático, conferido no boot e de hora em hora (server.js). Está devido quando
// o último backup local bem-sucedido tem 20 h ou mais (o servidor ligado de manhã faz o
// backup no boot, antes da aula). Com prova em andamento (aplicação aguardando, em
// andamento ou pausada) fica para depois, a menos que o último tenha mais de 48 h: o
// VACUUM INTO segura a fila de gravação por até 1 a 2 s num banco grande. O resultado vai
// para a auditoria (backup_auto_created / backup_auto_failed, ator 'sistema').
// Devolve { ran, reason, result?, error? }.
async function runAutomaticIfDue({ now = Date.now() } = {}) {
    if (activeJob) return { ran: false, reason: 'busy' };
    const last = store.lastLocalSuccessMs(undefined, undefined, now);
    const age = last ? now - last : Infinity;
    if (age < AUTO_DUE_MS) return { ran: false, reason: 'recent' };
    const active = activeApplicationsNow();
    if (active.length && age <= AUTO_DEFER_MAX_MS) {
        await store.updateState(state => ({
            ...state,
            adiadoPorProva: {
                desde: (state.adiadoPorProva && state.adiadoPorProva.desde) || new Date(now).toISOString(),
                ultimaConferencia: new Date(now).toISOString(),
                aplicacoes: active.length,
            },
        })).catch(e => logError('backup: gravação do estado', e));
        return { ran: false, reason: 'exam' };
    }
    let result;
    try {
        result = await runBackupJob({ origem: 'automatico', now: new Date(now) });
    } catch (err) {
        if (err && (err.code === 'ICLASS_BACKUP_BUSY' || err.code === 'ICLASS_BACKUP_ABORTED')) return { ran: false, reason: err.code === 'ICLASS_BACKUP_BUSY' ? 'busy' : 'aborted' };
        logError('backup automático', err);
        recordAudit(db.memory, { actor: 'sistema', action: 'backup_auto_failed', category: 'backup', details: { etapa: err.backupEtapa || 'local', error: failureMessage(err) } });
        await db.save({ detached: true }).catch(() => {});
        return { ran: false, reason: 'failed', error: err };
    }
    recordAudit(db.memory, {
        actor: 'sistema',
        action: 'backup_auto_created',
        category: 'backup',
        details: { file: result.local.name, bytes: result.local.bytes, ...(result.externo ? { externo: result.externo.name } : {}) },
    });
    if (result.externoErro) {
        recordAudit(db.memory, { actor: 'sistema', action: 'backup_auto_failed', category: 'backup', details: { etapa: result.externoEtapa || 'externo', error: result.externoErro } });
    }
    // Destino desligado: a falha da cópia externa já registrou o motivo; o espelho, que
    // falhou pela mesma causa, não repete a entrada (fica no estado e no cartão).
    const sameCause = Boolean(result.externoErro && result.espelho && result.espelho.destinoFora);
    if (result.espelho && !result.espelho.ok && !result.espelho.interrompido && !sameCause) {
        recordAudit(db.memory, { actor: 'sistema', action: 'backup_auto_failed', category: 'backup', details: { etapa: 'espelho', error: result.espelho.mensagem } });
    }
    await db.save({ detached: true }).catch(() => {});
    return { ran: true, reason: 'due', result };
}

// ---------------------------------------------------------------------------
// Backup antes de atualizar os dados (fase 3, A0 / P6-S1: OPS-02, CONF-16)
// ---------------------------------------------------------------------------
// O boot (database.js init) chama createPreUpdateBackup quando há migração pendente num
// banco que não é novo, ANTES do createTables e de qualquer gravação: a cópia é do arquivo
// como a versão anterior deixou (db.snapshotRawTo), num ZIP formato 2 'pre-atualizacao'
// (variante dados) em data/backups, conferido como a backup-cli confere (manifesto, CRC e
// SHA-256 do banco, quick_check e contagens) e, com o destino externo da tela Sistema
// conectado, uma cópia lá também (a falha dela só avisa). Sem espaço ou com falha: rejeita
// com code 'ICLASS_PREUPDATE_BACKUP' e o boot sai com o código 2 sem gravar nada.
// ICLASS_ATUALIZAR_SEM_BACKUP=1 (só o launcher oferece, depois de perguntar): migra sem o
// backup e a auditoria registra backup_preupdate_skipped.
// Retenção própria ('pre-atualizacao': 3 aqui e 3 no destino externo); a do automático
// nunca apaga estes.
const PREUPDATE_FREE_MARGIN_BYTES = 64 * 1024 * 1024;
const UPDATES_FILE = 'atualizacoes.json';

function preUpdateError(cause) {
    const reason = cause && cause.preUpdateReason ? cause.preUpdateReason : failureMessage(cause);
    const err = new Error(`Não foi possível fazer o backup antes de atualizar os dados: ${String(reason).replace(/\.$/, '')}. Nada foi alterado.`);
    return Object.assign(err, { code: 'ICLASS_PREUPDATE_BACKUP', cause });
}

function configuredDestination(config) {
    const settings = config && typeof config === 'object' && config.settings && typeof config.settings === 'object' ? config.settings : {};
    const backup = settings.backup && typeof settings.backup === 'object' ? settings.backup : {};
    return typeof backup.destino === 'string' ? backup.destino.trim() : '';
}

async function createPreUpdateBackup({ pendentes = [], de = null, para = '', config = null, now = new Date() } = {}) {
    if (process.env.ICLASS_ATUALIZAR_SEM_BACKUP === '1') {
        console.warn('⚠️ Atualizando os dados SEM o backup de antes (ICLASS_ATUALIZAR_SEM_BACKUP=1, pedido no launcher).');
        return { skipped: true, motivo: 'pedido no launcher (ICLASS_ATUALIZAR_SEM_BACKUP=1)', pendentes, de, para };
    }
    console.log(`💾 Fazendo o backup antes de atualizar os dados (${pendentes.length} etapa${pendentes.length === 1 ? '' : 's'})...`);
    try {
        return await withBackupLock('pre-atualizacao', async job => {
            const workDir = await newWorkDir();
            try {
                const dbInfo = await db.snapshotRawTo(path.join(workDir, 'database.db'));
                await fs.promises.mkdir(BACKUPS_DIR, { recursive: true });
                const needed = await archive.estimateBackupBytes('dados', dbInfo.bytes) + PREUPDATE_FREE_MARGIN_BYTES;
                const free = await store.freeBytesAt(BACKUPS_DIR);
                if (free !== null && free < needed) {
                    throw Object.assign(new Error('sem espaço no disco'), {
                        code: 'ENOSPC',
                        preUpdateReason: `sem espaço no disco (são necessários cerca de ${megabytes(needed)} MB livres em ${BACKUPS_DIR} e há ${Math.floor(free / 1048576)} MB)`,
                    });
                }
                const name = archive.backupFileName('pre-atualizacao', 'dados', now);
                const saved = await saveZipInJob(job, { dir: BACKUPS_DIR, name, dbInfo, variante: 'dados', origem: 'pre-atualizacao', now });
                // A mesma conferência da backup-cli (verificar): manifesto, CRC, e o banco
                // de dentro do ZIP relido (quick_check, SHA-256 e contagens do manifesto).
                try {
                    await archive.verifyBackupZip(saved.file, { checkDbCrc: true, deep: true });
                } catch (err) {
                    await fs.promises.rm(saved.file, { force: true }).catch(() => {});
                    await fs.promises.rm(`${saved.file}.sha256`, { force: true }).catch(() => {});
                    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { backupStage: 'verificacao' });
                }
                store.applyRetention(BACKUPS_DIR, { scope: 'local', protect: [saved.name] });
                let externo = null;
                const destino = configuredDestination(config);
                if (destino) {
                    try {
                        const stat = await fs.promises.stat(destino);
                        if (!stat.isDirectory()) throw new Error('não é pasta');
                        const dir = store.externalDir(destino);
                        await fs.promises.mkdir(dir, { recursive: true });
                        const copy = await saveZipInJob(job, { dir, name, dbInfo, variante: 'dados', origem: 'pre-atualizacao', now, checkDbCrc: false });
                        store.applyRetention(dir, { scope: 'externo', protect: [copy.name] });
                        externo = { name: copy.name, pasta: dir };
                    } catch (err) {
                        console.warn(`⚠️ Backup antes de atualizar: a cópia no destino externo não foi feita (${failureMessage(err)}). O backup deste computador vale.`);
                    }
                }
                console.log(`💾 Backup antes de atualizar criado e conferido: ${saved.name}${externo ? ` (cópia externa: ${externo.name})` : ''}`);
                return { arquivo: saved.name, file: saved.file, bytes: saved.bytes, sha256: saved.sha256, destinoExterno: !!externo, pendentes, de, para };
            } finally {
                await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
            }
        });
    } catch (err) {
        logError('backup antes de atualizar os dados', err);
        throw preUpdateError(err);
    }
}

// data/backups/atualizacoes.json: cópia de schemaMeta.atualizacoes para o launcher ler
// sem abrir o banco (voltar de versão, D11 do P6). Gravado em .tmp e renomeado.
async function writeUpdatesFile(atualizacoes, dir = BACKUPS_DIR) {
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, UPDATES_FILE);
    const temporary = `${file}.tmp`;
    await fs.promises.writeFile(temporary, JSON.stringify({ atualizacoes: Array.isArray(atualizacoes) ? atualizacoes : [] }, null, 2));
    await archive.renameWithRetry(temporary, file);
    return file;
}

function isoOrNull(ms) {
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

// Falha que ainda vale (sem sucesso do mesmo alvo depois dela). A do externo só conta
// enquanto o destino for o mesmo da falha.
function openFailure(state, settings, lastLocalMs) {
    const failure = state.ultimaFalha;
    const at = failure ? Date.parse(String(failure.em || '')) : NaN;
    if (!failure || !Number.isFinite(at)) return null;
    if (failure.alvo === 'externo') {
        if (!settings.destino || failure.destino !== settings.destino) return null;
        const okAt = Date.parse(String((state.externo && state.externo.destino === settings.destino && state.externo.ultimoSucesso) || ''));
        return Number.isFinite(okAt) && okAt >= at ? null : failure;
    }
    return lastLocalMs && lastLocalMs >= at ? null : failure;
}

// Status do backup para o cartão (GET /api/admin/backup/status) e para a fila.
function backupStatus({ now = Date.now() } = {}) {
    const state = store.readState();
    const settings = settingsUtil.backupSettings();
    const lastLocalMs = store.lastLocalSuccessMs(state);
    const localState = state.local && state.local.ultimoSucesso ? state.local : null;
    const externalState = settings.destino && state.externo && state.externo.destino === settings.destino ? state.externo : null;
    let accessible = false;
    try { accessible = !!settings.destino && fs.statSync(settings.destino).isDirectory(); } catch (e) { accessible = false; }
    const active = activeApplicationsNow();
    const deferred = active.length > 0 && !!state.adiadoPorProva;
    return {
        configurado: !!settings.destino,
        destino: settings.destino,
        pasta: settings.destino ? store.externalDir(settings.destino) : '',
        guardarExterno: settings.guardarExterno,
        local: {
            ultimoSucesso: isoOrNull(lastLocalMs),
            arquivo: localState ? localState.arquivo || null : null,
            bytes: localState ? Number(localState.bytes) || null : null,
            origem: localState ? localState.origem || null : null,
        },
        externo: settings.destino ? {
            ultimoSucesso: externalState && externalState.ultimoSucesso ? externalState.ultimoSucesso : null,
            arquivo: externalState ? externalState.arquivo || null : null,
            bytes: externalState ? Number(externalState.bytes) || null : null,
            acessivel: accessible,
            mesmoDisco: accessible ? store.sameDevice(settings.destino, DATA_DIR) : false,
            configuradoEm: externalState && externalState.configuradoEm ? externalState.configuradoEm : ((state.externo && state.externo.destino === settings.destino && state.externo.configuradoEm) || null),
        } : null,
        ultimaFalha: openFailure(state, settings, lastLocalMs),
        adiadoPorProva: deferred ? { ...state.adiadoPorProva, aplicacoes: active.length } : null,
        emAndamento: backupInProgress(),
        proximoAutomatico: lastLocalMs ? new Date(lastLocalMs + AUTO_DUE_MS).toISOString() : null,
        agora: new Date(now).toISOString(),
    };
}

function daysSince(ms, now) {
    if (!ms) return 1;
    return Math.max(1, Math.floor((now - ms) / 86400000));
}

// Alertas do "Precisa de você" (só administrador; quem chama filtra):
// - falha: a última falha sem sucesso do mesmo alvo depois dela;
// - atrasado: último backup local há mais de 26 h, servidor no ar há mais de 15 min e sem
//   prova adiando (ou com o último há mais de 48 h);
// - externoAtrasado: destino configurado e último externo (ou a configuração do destino)
//   há mais de 26 h, com as mesmas carências;
// - semDestino: nenhum destino externo configurado.
// count de cada um: dias desde o último sucesso (mínimo 1).
function backupAlerts({ now = Date.now(), uptimeMs = process.uptime() * 1000 } = {}) {
    const status = backupStatus({ now });
    const lastLocalMs = Date.parse(String(status.local.ultimoSucesso || '')) || null;
    const examRunning = activeApplicationsNow().length > 0;
    const settled = uptimeMs > ALERT_GRACE_UPTIME_MS;
    const alerts = { falha: null, atrasado: null, externoAtrasado: null, semDestino: null };
    if (status.ultimaFalha) {
        const okMs = status.ultimaFalha.alvo === 'externo' ? Date.parse(String((status.externo && status.externo.ultimoSucesso) || '')) || null : lastLocalMs;
        alerts.falha = { ...status.ultimaFalha, dias: daysSince(okMs, now) };
    }
    const localAge = lastLocalMs ? now - lastLocalMs : Infinity;
    const localFailing = alerts.falha && alerts.falha.alvo !== 'externo';
    if (!localFailing && settled && localAge > ALERT_LATE_MS && (!examRunning || localAge > AUTO_DEFER_MAX_MS)) {
        alerts.atrasado = { ultimoSucesso: status.local.ultimoSucesso, dias: daysSince(lastLocalMs, now) };
    }
    if (status.configurado) {
        const extMs = Date.parse(String(status.externo.ultimoSucesso || '')) || null;
        const since = extMs || Date.parse(String(status.externo.configuradoEm || '')) || null;
        const externalFailing = alerts.falha && alerts.falha.alvo === 'externo';
        if (!externalFailing && settled && since && now - since > ALERT_LATE_MS && (!examRunning || now - since > AUTO_DEFER_MAX_MS)) {
            alerts.externoAtrasado = { ultimoSucesso: status.externo.ultimoSucesso, dias: daysSince(extMs || since, now) };
        }
    } else {
        alerts.semDestino = { dias: daysSince(lastLocalMs, now) };
    }
    return alerts;
}

// Destino externo novo (POST /api/admin/backup/config): o estado guarda quando ele foi
// configurado, para o alerta "cópia externa atrasada" contar a partir daí.
async function noteDestinationConfigured(destino, { now = Date.now() } = {}) {
    await store.updateState(state => {
        const previous = state.externo && state.externo.destino === destino ? state.externo : {};
        return { ...state, externo: destino ? { ...previous, destino, pasta: store.externalDir(destino), configuradoEm: previous.configuradoEm || new Date(now).toISOString() } : (state.externo || null) };
    });
}

// Backups guardados: os de data/backups ('servidor') e os da pasta deste computador no
// destino externo ('externo'), o mais novo primeiro.
function listStoredBackups() {
    const settings = settingsUtil.backupSettings();
    const servidor = store.listBackupDir(BACKUPS_DIR, 'servidor');
    const pasta = settings.destino ? store.externalDir(settings.destino) : '';
    const externo = pasta ? store.listBackupDir(pasta, 'externo') : [];
    const itens = [...servidor, ...externo].sort((a, b) => (a.criadoEm < b.criadoEm ? 1 : a.criadoEm > b.criadoEm ? -1 : 0));
    return { itens, destino: settings.destino, pasta };
}

// Caminho do backup pedido pela lista ({ local: 'servidor'|'externo', nome }), ou null.
function resolveStoredBackup(local, nome) {
    if (local === 'servidor') return store.resolveBackupFile(BACKUPS_DIR, nome);
    if (local === 'externo') {
        const { destino } = settingsUtil.backupSettings();
        return destino ? store.resolveBackupFile(store.externalDir(destino), nome) : null;
    }
    return null;
}

// Backup de segurança antes de uma ação destrutiva (limpar estado de prova, resetar sala):
// ZIP formato 2 dos dados, gerado sem travar o servidor. Rejeita se não deu para gravar;
// a rota responde 503 e não apaga nada.
async function createSafetyBackup(prefix) {
    const saved = await createBackup({ origem: prefix, variante: 'dados' });
    // Retenção do grupo (antes-limpeza-prova e antes-resetar-sala: 10), H4b (CONF-11).
    store.applyRetention(BACKUPS_DIR, { scope: 'local', protect: [saved.name] });
    return saved;
}

// ZIP formato 1 (backup-data.json + pastas) pelo adm-zip, como o IClass gerava antes do
// H4a: só para os testes de compatibilidade e de detecção em /uploads.
function buildFullZipBuffer() {
    const AdmZip = getZipLib();
    if (!AdmZip) return null;
    const zip = new AdmZip();
    zip.addFile('backup-data.json', Buffer.from(JSON.stringify(buildDataSnapshot()), 'utf8'));
    if (fs.existsSync(CONTENT_DIR)) zip.addLocalFolder(CONTENT_DIR, 'content');
    if (fs.existsSync(runtimePaths.UPLOADS_DIR)) zip.addLocalFolder(runtimePaths.UPLOADS_DIR, 'data/uploads');
    if (fs.existsSync(runtimePaths.STUDENTS_DIR)) zip.addLocalFolder(runtimePaths.STUDENTS_DIR, 'data/alunos');
    return zip.toBuffer();
}

// ---------------------------------------------------------------------------
// Restaurar
// ---------------------------------------------------------------------------

// SEG-X1: contas de acesso (administradores e professores) só são trocadas pela
// restauração quando um administrador pede isso explicitamente. Nesse caso o backup
// precisa ter ao menos um administrador e nenhuma senha em texto puro (um JSON editado
// à mão não pode criar ou promover conta).
function validateRestoredAccounts(snapshot) {
    const admins = snapshot && snapshot.data ? snapshot.data.admins : undefined;
    if (admins === undefined) return;
    if (!Array.isArray(admins)) throw backupRefusal('Contas de acesso inválidas no backup.');
    const plain = admins.find(account => !account || !account.email || !db.isHashed(account.password));
    if (plain) throw backupRefusal(`O backup traz a conta ${(plain && plain.email) || 'sem e-mail'} sem senha protegida (texto puro). Restaure sem substituir as contas.`);
    if (!admins.some(account => isFullAdmin(account))) throw backupRefusal('O backup não tem nenhuma conta de administrador. Restaure sem substituir as contas.');
}

// O que foi restaurado, para o registro de auditoria e para a tela avisar das contas
// do backup que ficaram de fora (instalação nova, troca de computador).
function snapshotSummary(snapshot, format) {
    const data = (snapshot && snapshot.data) || {};
    return {
        format,
        exportedAt: String((snapshot && snapshot.exportedAt) || ''),
        version: String((snapshot && snapshot.version) || ''),
        collections: COLLECTIONS.filter(key => data[key] !== undefined),
        legacyApplications: hasLegacyApplications(snapshot),
        accountEmails: Array.isArray(data.admins)
            ? data.admins.map(account => String((account && account.email) || '').trim().toLowerCase()).filter(Boolean)
            : [],
    };
}

// Junta uma lista do backup com a atual pela chave do registro (key): a linha do backup
// vence quando a chave é a mesma, e as atuais que o backup não tem continuam (na ordem
// de antes, depois das do backup). Linha sem chave fica como veio.
function mergeRowsByKey(entry, restored, current) {
    if (!Array.isArray(restored)) return Array.isArray(current) ? current.slice() : current;
    const keyOf = typeof entry.key === 'function' ? entry.key : row => (row && typeof row === 'object' ? row[entry.key] : undefined);
    const known = new Set(restored.map(row => keyOf(row)).filter(key => key !== undefined && key !== null && key !== '').map(String));
    const extra = (Array.isArray(current) ? current : []).filter(row => {
        const key = keyOf(row);
        return key === undefined || key === null || key === '' || !known.has(String(key));
    });
    return [...restored, ...extra];
}

// Valor restaurado de uma coleção que veio no backup, conforme o modo dela no registro:
// - 'replace' e 'keep': o backup substitui a atual;
// - 'merge': o backup junta com a atual. A auditoria passa por mergeAuditTrails
//   (utils/audit.js): todas as entradas do backup (a do backup vence no mesmo id) mais as
//   atuais que o backup não tem, em ordem de hora. Restaurar dados não apaga o registro de
//   quem fez o quê depois do backup (FUN-03, CONF-09), e por isso o grade_restore deixa
//   de valer na lixeira de notas quando há restauração de backup depois dele
//   (gradeTrashIndex em routes/adminSubmissions.js). Outra coleção em 'merge' (Termos e Privacidade)
//   junta pela chave do registro;
// - 'reset': volta vazia.
// exact: a volta ao estado de antes quando a restauração falha no meio. Aí tudo é
// substituído pela cópia tirada antes, inclusive a auditoria (juntar traria de volta as
// entradas do backup que acabou de ser recusado).
function restoredCollectionValue(entry, restored, { exact = false } = {}) {
    if (entry.restore === 'reset') return db.emptyCollectionValue(entry);
    if (entry.restore === 'merge' && !exact) {
        const current = db.memory[entry.collection];
        const value = entry.collection === 'auditLogs'
            ? mergeAuditTrails(restored, current)
            : mergeRowsByKey(entry, restored, current);
        return structuredClone(value);
    }
    return structuredClone(restored);
}

// O que acontece com a coleção que FALTA no backup (laço genérico por modo do registro,
// H4a, CONF-07; a opção missing da fase 3 vale primeiro): ver
// backupSchema.missingCollectionOutcome.
// A regra fica em utils/backupSchema.js (a backup-cli usa a mesma, sem o database.js).
const { missingCollectionOutcome } = schema;

// Aplica as coleções da memória do snapshot pelo modo de cada uma, roda os ganchos
// pós-restauração (db.afterRestore: sessões zeradas, senhas antigas protegidas, regra de
// rede e configuração protegida de agora) e grava. As teclas (kind 'store') não passam
// por aqui: quem chama as troca antes (importRows ou copyFromAttached).
async function applySnapshot(snapshot, { replaceAccounts = false, exact = false } = {}) {
    validateDataSnapshot(snapshot);
    // A regra de rede e a configuração protegida de agora, lidas antes do laço: os ganchos
    // 'networkSettings' e 'protectedConfig' as põem de volta depois (decisões §7). Na volta
    // exata (exact) a cópia de antes já as traz.
    // A0: a versão dos dados desta instalação e o id de cada aluno (e-mail -> id), também
    // lidos antes do laço, para o gancho 'schemaMigrations' (o primeiro).
    const restoreContext = {
        keepNetwork: !exact,
        previousNetwork: db.currentNetworkSettings(db.memory),
        keepProtectedConfig: !exact,
        previousProtectedConfig: db.currentProtectedConfig(db.memory),
        exact,
        backupSchema: snapshot.data.schemaMeta,
        previousSchemaMeta: db.currentSchemaMeta(db.memory),
        previousStudentIds: db.currentStudentIds(db.memory),
    };
    db.COLLECTION_TABLES.forEach(entry => {
        // Tabela derivada (auth_sessions) não tem valor próprio na memória nem no backup:
        // ela sai do que outras coleções guardam, e quem zera esse conteúdo é o gancho dela
        // em db.afterRestore, depois do laço. As teclas (store) ficam fora da memória.
        if (entry.kind === 'derived' || STORE_COLLECTIONS.has(entry.collection)) return;
        if (entry.restore === 'reset') {
            db.memory[entry.collection] = restoredCollectionValue(entry);
            return;
        }
        if (!COLLECTIONS.includes(entry.collection)) return;
        // Contas de acesso só com o pedido explícito do administrador (SEG-X1).
        if (entry.collection === 'admins' && !replaceAccounts) return;
        const value = snapshot.data[entry.collection];
        if (value === undefined) {
            if (exact || missingCollectionOutcome(entry) === 'keep') return;
            db.memory[entry.collection] = db.emptyCollectionValue(entry);
            return;
        }
        db.memory[entry.collection] = restoredCollectionValue(entry, value, { exact });
    });
    // Backups antigos podem trazer `studentClass` em objeto (DES-03).
    (db.memory.students || []).forEach(student => normalizeStoredStudentClasses(student));
    // Backup de versão anterior: aplicações refeitas a partir das turmas restauradas,
    // pelo mesmo caminho do boot para dados antigos (database.js).
    // A prova pausada no backup fica pausada desde o momento dele (exportedAt).
    const backupAt = Date.parse(String(snapshot.exportedAt || '')) || null;
    const applications = hasLegacyApplications(snapshot) ? db.rebuildExamApplicationsFromClasses({ backupAt }) : null;
    // Ganchos pós-restauração (database.js AFTER_RESTORE_HOOKS), com a memória já
    // restaurada, em todos os formatos (JSON, ZIP formato 1 e formato 2). Restaurar
    // desconecta todos (sessões não vão no backup): o gancho 'authSessions' zera as
    // sessões, e a gravação esvazia a tabela auth_sessions; o 'legacyPasswordHashes' troca
    // os hashes SHA-256 antigos do backup por scrypt-sha256$ antes da gravação (H5a,
    // SEG-X2), como no boot; o 'networkSettings' mantém a regra de rede de agora
    // (settings.network, decisões §7); o 'protectedConfig' mantém settings.backup e o
    // segredo das alternativas da prova quando o do backup falta.
    await db.runAfterRestore(db.memory, restoreContext);
    await db.save();
    await db.syncSchemaUserVersion();
    return applications;
}

function withApplications(summary, applications) {
    if (!applications) return summary;
    return { ...summary, applicationsDiscarded: applications.discarded, applicationsRebuilt: applications.rebuilt };
}

// Backup de versão anterior só é restaurado depois de o administrador ver o aviso do
// que acontece com as aplicações de prova (acceptLegacy). Sem isso, nada muda: a tela
// mostra o aviso e manda de novo com a confirmação.
function legacyBackupError(snapshot) {
    return Object.assign(new Error(LEGACY_BACKUP_WARNING), {
        legacyBackup: true,
        exportedAt: String((snapshot && snapshot.exportedAt) || ''),
    });
}

// --- troca das pastas -------------------------------------------------------

function folderTarget(prefix) {
    if (prefix === 'content') return CONTENT_DIR;
    if (prefix === 'data/uploads') return runtimePaths.UPLOADS_DIR;
    if (prefix === 'data/alunos') return runtimePaths.STUDENTS_DIR;
    if (prefix === 'cursos_arquivados') return runtimePaths.ARCHIVE_DIR;
    throw new Error(`Pasta de backup desconhecida: ${prefix}`);
}

const SWAP_PREFIX = '.iclass-restauracao-';

// Cópia recursiva (quando o rename não serve: pasta em outro disco, EXDEV).
async function copyDirRecursive(from, to) {
    await fs.promises.mkdir(to, { recursive: true });
    for (const item of await fs.promises.readdir(from, { withFileTypes: true })) {
        const source = path.join(from, item.name);
        const target = path.join(to, item.name);
        if (item.isDirectory()) await copyDirRecursive(source, target);
        else if (item.isFile()) await fs.promises.copyFile(source, target);
    }
}

async function moveDir(from, to) {
    try {
        await archive.renameWithRetry(from, to);
    } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        await copyDirRecursive(from, to);
        await fs.promises.rm(from, { recursive: true, force: true });
    }
}

// Troca a pasta de destino pela do backup sem nunca ficar sem nenhuma das duas: a do
// backup vai primeiro para <pasta-mãe>/.iclass-restauracao-<id>/novo (mesmo disco do
// destino: o rename não dá EXDEV), a atual para .../anterior e a nova para o lugar.
// A anterior só é apagada depois de a restauração inteira dar certo (finishSwaps).
// Uma pasta de preparo por pasta trocada: data/uploads e data/alunos têm a mesma
// pasta-mãe (data/), e com um nome só por restauração a segunda troca apagava a "anterior"
// da primeira (a biblioteca de antes sumia se a restauração precisasse voltar depois).
function swapPrepDir(target, id) {
    return path.join(path.dirname(target), `${SWAP_PREFIX}${id}-${path.basename(target)}`);
}

// Preparo desta pasta (nome com o sufixo da pasta) ou do formato sem sufixo.
function isPrepDirOf(name, target) {
    if (!name.startsWith(SWAP_PREFIX)) return false;
    const rest = name.slice(SWAP_PREFIX.length);
    return rest.endsWith(`-${path.basename(target)}`) || /^[0-9a-f]+$/.test(rest);
}

async function swapFolder(staged, target, id) {
    const prep = swapPrepDir(target, id);
    await fs.promises.rm(prep, { recursive: true, force: true });
    await fs.promises.mkdir(prep, { recursive: true });
    const fresh = path.join(prep, 'novo');
    const previous = path.join(prep, 'anterior');
    if (fs.existsSync(staged)) await moveDir(staged, fresh);
    else await fs.promises.mkdir(fresh, { recursive: true });
    const swap = { target, prep, previous, hadPrevious: fs.existsSync(target) };
    if (swap.hadPrevious) await archive.renameWithRetry(target, previous);
    try {
        await archive.renameWithRetry(fresh, target);
    } catch (err) {
        if (swap.hadPrevious) await archive.renameWithRetry(previous, target).catch(() => {});
        throw err;
    }
    return swap;
}

// Devolve false quando a volta falhou (fica registrada no crash.log e o marcador da
// restauração continua, para o boot tentar de novo).
async function undoSwap(swap) {
    try {
        await fs.promises.rm(swap.target, { recursive: true, force: true });
        if (swap.hadPrevious && fs.existsSync(swap.previous)) await archive.renameWithRetry(swap.previous, swap.target);
        await fs.promises.rm(swap.prep, { recursive: true, force: true });
        return true;
    } catch (err) {
        logError('restauração: volta de uma pasta trocada', err, { details: { pasta: swap.target } });
        return false;
    }
}

async function finishSwap(swap) {
    await fs.promises.rm(swap.prep, { recursive: true, force: true }).catch(() => {});
}

// Troca interrompida no meio (o processo caiu entre mover a pasta atual e pôr a nova no
// lugar): no boot, a pasta que ficou só como "anterior" volta para o lugar. Uma troca
// completa do formato antigo (pasta de preparo sem o sufixo da pasta, de antes do
// marcador) deixa a pasta anterior guardada ao lado (nunca é apagada aqui).
// Pasta de preparo do formato com sufixo e nenhuma restauração a desfazer (o marcador já
// saiu): a restauração terminou e o processo caiu antes de apagar a "anterior"
// (finishSwap). Ela sai agora, como teria saído; o backup de segurança da restauração
// guarda esses dados. Roda depois do recoverInterruptedRestore (boot).
function recoverInterruptedSwaps() {
    const pending = undoPending();
    ['content', 'data/uploads', 'data/alunos', 'cursos_arquivados'].forEach(prefix => {
        const target = folderTarget(prefix);
        const parent = path.dirname(target);
        let names = [];
        try { names = fs.readdirSync(parent).filter(name => isPrepDirOf(name, target)); } catch (e) { return; }
        names.forEach(name => {
            const previous = path.join(parent, name, 'anterior');
            try {
                if (!fs.existsSync(target) && fs.existsSync(previous)) {
                    fs.renameSync(previous, target);
                    console.warn(`⚠️ Restauração interrompida: a pasta ${target} voltou ao que era antes.`);
                }
                const finished = !pending && name.endsWith(`-${path.basename(target)}`) && fs.existsSync(target);
                if (!fs.existsSync(previous) || finished) fs.rmSync(path.join(parent, name), { recursive: true, force: true });
            } catch (e) {
                logError('restauração interrompida: volta da pasta', e, { details: { pasta: target } });
            }
        });
    });
}

// Cursos arquivados (histórico só de acréscimo): as pastas do backup que não existem são
// acrescentadas; nenhuma é apagada nem trocada. Devolve as pastas acrescentadas.
// beforeAdd(destino): chamado antes de cada pasta entrar (o marcador da restauração a
// anota, para o boot tirá-la se o processo cair no meio).
async function mergeArchiveFolders(staged, { beforeAdd = null } = {}) {
    const added = [];
    if (!fs.existsSync(staged)) return added;
    const target = runtimePaths.ARCHIVE_DIR;
    await fs.promises.mkdir(target, { recursive: true });
    for (const item of await fs.promises.readdir(staged, { withFileTypes: true })) {
        if (!item.isDirectory()) continue;
        const destination = path.join(target, item.name);
        if (fs.existsSync(destination)) continue;
        if (beforeAdd) beforeAdd(destination);
        await moveDir(path.join(staged, item.name), destination);
        added.push(destination);
    }
    return added;
}

// --- marcador de restauração em andamento ---------------------------------
// Decisões §12 (sobra do H4a): o processo que cai no meio do applyRestore (falta de luz,
// kill, Ctrl+C duas vezes) não pode deixar as teclas ou as pastas do backup junto com o
// banco de antes. Antes da primeira mudança, a restauração grava
// DATA_DIR/.restauracao/desfazer/marcador.json com a cópia do banco de antes
// (antes.db, ligada ou copiada da cópia tirada para o backup de segurança) e, antes de
// cada passo, o que ele vai mudar: cada pasta trocada (com a pasta de preparo, onde fica a
// "anterior"), cada .md de content/ (com a cópia do de antes) e cada curso arquivado
// acrescentado. Terminou bem: o marcador sai antes de apagar as pastas anteriores. No
// boot, marcador presente = restauração interrompida: recoverInterruptedRestore desfaz
// tudo (pastas, .md, cursos, banco e teclas), registra na auditoria
// (backup_restore_interrupted, ator 'sistema') e no crash.log, e apaga o marcador.
const UNDO_MARKER = path.join(UNDO_DIR, 'marcador.json');
// "Nada mais a desfazer", gravado só quando o marcador.json não pôde ser apagado (arquivo
// preso por antivírus ou indexador no Windows): com ele, o boot não desfaz a restauração.
const UNDO_DONE = path.join(UNDO_DIR, 'concluida');

// Marcador lido do disco: null sem marcador ou ilegível.
function readUndoMarker() {
    try { return JSON.parse(fs.readFileSync(UNDO_MARKER, 'utf8')); } catch (e) { return null; }
}

// Há uma restauração a desfazer: marcador presente, sem o "concluida" ao lado e sem o
// estado 'concluida' dentro (a restauração terminou e só falta tirar o marcador).
function undoPending() {
    if (!fs.existsSync(UNDO_MARKER) || fs.existsSync(UNDO_DONE)) return false;
    const marker = readUndoMarker();
    return !(marker && marker.estado === 'concluida');
}

// Decisões §12 (sobra do H4b): uma restauração nova com outra ainda a desfazer apagaria o
// marcador e o antes.db da anterior (beginUndoMarker começa limpando a pasta), e o boot
// não teria mais como desfazê-la. A prévia, a restauração e a backup-cli recusam.
const RESTORE_UNDO_PENDING_MESSAGE = 'Uma restauração anterior foi interrompida e ainda não foi desfeita. Feche e abra o IClass de novo para terminar de desfazer antes de restaurar outro backup.';

function restoreUndoPendingError() {
    return Object.assign(new Error(RESTORE_UNDO_PENDING_MESSAGE), { status: 409, code: 'restore_undo_pending' });
}

function refuseIfUndoPending() {
    if (undoPending()) throw restoreUndoPendingError();
}

function writeUndoMarker(marker) {
    const temporary = `${UNDO_MARKER}.tmp`;
    const descriptor = fs.openSync(temporary, 'w');
    try {
        fs.writeSync(descriptor, JSON.stringify(marker, null, 2));
        fs.fsyncSync(descriptor);
    } finally {
        fs.closeSync(descriptor);
    }
    fs.renameSync(temporary, UNDO_MARKER);
}

async function beginUndoMarker({ id, rollbackDb }) {
    await fs.promises.rm(UNDO_DIR, { recursive: true, force: true });
    await fs.promises.mkdir(UNDO_DIR, { recursive: true });
    let banco = null;
    if (rollbackDb && fs.existsSync(rollbackDb)) {
        const copy = path.join(UNDO_DIR, 'antes.db');
        try { await fs.promises.link(rollbackDb, copy); } catch (e) { await fs.promises.copyFile(rollbackDb, copy); }
        banco = 'antes.db';
    }
    const marker = { id, iniciadoEm: new Date().toISOString(), banco, pastas: [], conteudo: [], cursos: [], teclas: false };
    writeUndoMarker(marker);
    return {
        dir: UNDO_DIR,
        note(mutate) {
            mutate(marker);
            writeUndoMarker(marker);
        },
    };
}

// Fim do marcador: a restauração terminou (ou foi desfeita) e o boot não deve mexer em
// nada. Primeiro sai o marcador.json, que é o que o boot procura; só depois o resto da
// pasta (antes.db, conteudo/). Apagar a pasta inteira de uma vez podia falhar no meio (o
// antes.db preso pelo antivírus no Windows) e deixar o marcador.json: o boot "desfazia"
// uma restauração que deu certo e perdia o que foi gravado depois dela. Marcador que não
// sai nem com as novas tentativas: grava "concluida" ao lado (arquivo novo, que o
// antivírus não está segurando) e deixa a pasta como está. Devolve false quando nem isso
// deu certo (o boot vai desfazer; quem chama não apaga as pastas anteriores, para a volta
// ficar inteira).
function clearUndoMarker() {
    let definitive = false;
    try {
        fs.rmSync(UNDO_MARKER, { force: true, maxRetries: 5, retryDelay: 100 });
        fs.rmSync(`${UNDO_MARKER}.tmp`, { force: true, maxRetries: 2, retryDelay: 50 });
        definitive = true;
    } catch (err) {
        logError('restauração: remoção do marcador', err);
        try {
            fs.writeFileSync(UNDO_DONE, new Date().toISOString());
            return true;
        } catch (e) {
            logError('restauração: gravação de "concluída" no marcador', e);
            return false;
        }
    }
    try { fs.rmSync(UNDO_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch (err) {
        // Sem o marcador.json, o que sobrou sai no próximo boot.
        logError('restauração: limpeza da pasta do marcador', err);
    }
    return definitive;
}

// Queda simulada nos testes (só com TEST_MODE=1): o processo morre na hora, sem catch nem
// finally, como numa falta de luz.
function crashPointForTests(name) {
    if (process.env.TEST_MODE !== '1' || process.env.ICLASS_TEST_RESTORE_CRASH_AT !== name) return;
    process.kill(process.pid, 'SIGKILL');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
}

// Boot (server.js, logo depois do db.init): desfaz a restauração interrompida. Devolve
// null (nada a desfazer) ou { desfeita, pastas, conteudo, cursos, banco }. Nunca lança:
// o que não pôde ser desfeito vai para o crash.log e o marcador fica para o próximo boot.
async function recoverInterruptedRestore() {
    if (fs.existsSync(UNDO_DONE)) {
        // A restauração terminou (ou já foi desfeita), mas o marcador.json não saiu na hora.
        clearUndoMarker();
        return null;
    }
    let marker = null;
    try {
        marker = JSON.parse(fs.readFileSync(UNDO_MARKER, 'utf8'));
    } catch (err) {
        if (err && err.code === 'ENOENT') {
            // Sem marcador (ou só o .tmp da primeira gravação: nada foi mudado ainda).
            if (fs.existsSync(UNDO_DIR)) clearUndoMarker();
            return null;
        }
        logError('restauração interrompida: marcador ilegível', err);
        return null;
    }
    if (marker && marker.estado === 'concluida') return finishConcludedRestore(marker);
    const failures = [];
    const step = (what, fn) => {
        try { fn(); } catch (err) { failures.push(what); logError(`restauração interrompida: ${what}`, err); }
    };
    // Pastas, da última para a primeira: a "anterior" volta para o lugar; sem ela, a pasta
    // nova sai só se antes não havia nenhuma (senão a troca nem tinha começado).
    (Array.isArray(marker.pastas) ? marker.pastas : []).slice().reverse().forEach(item => step(`volta da pasta ${item.target}`, () => {
        const previous = path.join(item.prep, 'anterior');
        if (fs.existsSync(previous)) {
            fs.rmSync(item.target, { recursive: true, force: true });
            fs.renameSync(previous, item.target);
        } else if (!item.hadPrevious) {
            fs.rmSync(item.target, { recursive: true, force: true });
        }
        fs.rmSync(item.prep, { recursive: true, force: true });
    }));
    (Array.isArray(marker.conteudo) ? marker.conteudo : []).forEach(item => step(`volta do arquivo ${item.target}`, () => {
        if (item.temporary) fs.rmSync(item.temporary, { force: true });
        if (item.saved) fs.copyFileSync(item.saved, item.target);
        else fs.rmSync(item.target, { force: true });
    }));
    (Array.isArray(marker.cursos) ? marker.cursos : []).forEach(destination => step(`curso arquivado ${destination}`, () => {
        fs.rmSync(destination, { recursive: true, force: true });
    }));
    let banco = false;
    const dbCopy = marker.banco ? path.join(UNDO_DIR, marker.banco) : null;
    if (dbCopy && fs.existsSync(dbCopy)) {
        try {
            const { data } = await readBackupDatabase(dbCopy);
            await applySnapshot({ type: 'iclass-backup-data', version: '3.0', exportedAt: marker.iniciadoEm, data }, { replaceAccounts: true, exact: true });
            await db.keystrokes.copyFromAttached(dbCopy, { replace: true });
            banco = true;
        } catch (err) {
            failures.push('banco');
            logError('restauração interrompida: volta do banco', err);
        }
    } else if (marker.banco) {
        failures.push('banco');
    }
    const summary = {
        desfeita: failures.length === 0,
        iniciadoEm: marker.iniciadoEm || null,
        pastas: (marker.pastas || []).length,
        conteudo: (marker.conteudo || []).length,
        cursos: (marker.cursos || []).length,
        banco,
    };
    recordAudit(db.memory, {
        actor: 'sistema',
        action: 'backup_restore_interrupted',
        category: 'backup',
        details: { iniciadoEm: summary.iniciadoEm, desfeita: summary.desfeita, pastas: summary.pastas, cursos: summary.cursos, ...(failures.length ? { error: `Não foi possível desfazer: ${failures.length} passo(s); veja o registro de erros do servidor.` } : {}) },
    });
    await db.save().catch(err => logError('restauração interrompida: gravação da auditoria', err));
    logError('restauração interrompida', new Error(summary.desfeita
        ? 'A restauração de backup foi interrompida no meio (o servidor parou) e foi desfeita no boot: banco, teclas e pastas voltaram ao que eram antes dela.'
        : 'A restauração de backup foi interrompida no meio e não pôde ser desfeita por inteiro; o marcador fica para o próximo boot.'), { details: { iniciadoEm: summary.iniciadoEm || '' } });
    if (summary.desfeita) {
        console.warn('⚠️ A restauração de backup foi interrompida no meio (o servidor parou). Tudo voltou ao que era antes dela; faça a restauração de novo pela tela Sistema.');
        clearUndoMarker();
    } else {
        console.error(`⛔ A restauração de backup foi interrompida no meio e não pôde ser desfeita por inteiro. Veja ${crashLogPath()}; o IClass tenta de novo no próximo início.`);
    }
    return summary;
}

// Marcador com estado 'concluida' (decisões §12): a restauração terminou, e o processo caiu
// antes de o marcador sair. Nada é desfeito. Se o backup_restored não chegou à auditoria
// (a queda foi antes do db.save do registro), ele entra agora com o que o marcador
// guardou (quem restaurou, o arquivo, o backup de segurança) e a observação "registrado
// ao reiniciar". As pastas "anteriores" saem depois, no recoverInterruptedSwaps.
async function finishConcludedRestore(marker) {
    const registro = marker.registro && typeof marker.registro === 'object' ? marker.registro : null;
    const already = (db.memory.auditLogs || []).some(entry => entry && entry.action === 'backup_restored'
        && entry.details && entry.details.restoreId === marker.id);
    let registrado = false;
    if (registro && !already) {
        recordAudit(db.memory, {
            req: { ip: String(registro.ip || ''), headers: { 'user-agent': String(registro.device || '') } },
            actor: registro.actor && registro.actor.email ? registro.actor : 'sistema',
            action: 'backup_restored',
            category: 'backup',
            details: { ...(registro.details || {}), restoreId: marker.id, observacao: 'registrado ao reiniciar' },
        }, { timestamp: Date.parse(marker.concluidaEm || '') || Date.now() });
        try {
            await db.save();
            registrado = true;
        } catch (err) {
            // Fica o marcador: o próximo boot tenta registrar de novo.
            logError('restauração concluída: gravação do registro na auditoria', err);
            return { concluida: true, registrado: false };
        }
        console.warn('⚠️ A última restauração de backup terminou, mas o servidor parou antes de anotá-la na Auditoria; o registro entrou agora.');
    }
    clearUndoMarker();
    return { concluida: true, registrado };
}

// --- aplicação --------------------------------------------------------------

// Restauração em si, com o que já foi conferido: as pastas do backup (troca e cursos
// arquivados), os .md do JSON, as teclas e as coleções da memória. Falha no meio desfaz
// tudo: as pastas voltam, a memória volta à cópia de antes (exact) e as teclas voltam da
// cópia do banco tirada antes (rollbackDb).
// - stagingRoot + inclui: pastas extraídas que substituem as atuais;
// - contentMd: os .md do JSON (só acrescentam ou trocam arquivos);
// - keystrokes: { mode: 'copy', file } (formato 2) ou { mode: 'import', rows } (JSON).
// - registro + onApplied (decisões §12): com tudo gravado, o marcador passa ao estado
//   'concluida' guardando o registro (quem restaurou e o arquivo) e onApplied(resumo,
//   { restoreId }) grava o backup_restored na auditoria; só depois o marcador sai. Uma
//   queda entre os dois não desfaz a restauração, e o boot completa o registro.
async function applyRestore({ snapshot, format, stagingRoot = null, inclui = [], mergeArchives = false, contentMd = null, keystrokes, replaceAccounts = false, rollbackDb = null, registro = null, onApplied = null }) {
    const previous = memorySnapshot();
    const id = crypto.randomBytes(6).toString('hex');
    const swaps = [];
    const writtenMd = [];
    const addedArchives = [];
    // Marcador antes da primeira mudança (decisões §12): se o processo cair daqui em
    // diante, o boot desfaz tudo. Falha ao gravá-lo: nada foi mudado ainda.
    stopRestoreIfShuttingDown();
    const undo = await beginUndoMarker({ id, rollbackDb });
    crashPointForTests('marcador');
    try {
        if (contentMd) {
            await fs.promises.mkdir(CONTENT_DIR, { recursive: true });
            await fs.promises.mkdir(path.join(undo.dir, 'conteudo'), { recursive: true });
            for (const [filename, value] of Object.entries(contentMd)) {
                const target = resolveInside(CONTENT_DIR, filename);
                const temporary = `${target}.restore-${process.pid}-${Date.now()}`;
                const existed = fs.existsSync(target);
                const saved = existed ? path.join(undo.dir, 'conteudo', `${writtenMd.length}.md`) : null;
                if (saved) await fs.promises.copyFile(target, saved);
                undo.note(marker => marker.conteudo.push({ target, temporary, saved }));
                await fs.promises.writeFile(temporary, String(value), 'utf8');
                writtenMd.push({ target, temporary, previous: existed ? await fs.promises.readFile(target) : null });
            }
            for (const file of writtenMd) await fs.promises.rename(file.temporary, file.target);
            crashPointForTests('conteudo');
        }
        for (const prefix of inclui) {
            if (prefix === 'cursos_arquivados') continue;
            stopRestoreIfShuttingDown();
            const target = folderTarget(prefix);
            undo.note(marker => marker.pastas.push({ target, prep: swapPrepDir(target, id), hadPrevious: fs.existsSync(target) }));
            swaps.push(await swapFolder(path.join(stagingRoot, ...prefix.split('/')), target, id));
            crashPointForTests('pasta');
        }
        if (mergeArchives && stagingRoot) {
            stopRestoreIfShuttingDown();
            addedArchives.push(...await mergeArchiveFolders(path.join(stagingRoot, 'cursos_arquivados'), {
                beforeAdd: destination => undo.note(marker => marker.cursos.push(destination)),
            }));
            crashPointForTests('cursos');
        }
        let imported = Promise.resolve();
        stopRestoreIfShuttingDown();
        undo.note(marker => { marker.teclas = true; });
        if (keystrokes && keystrokes.mode === 'copy') {
            await db.keystrokes.copyFromAttached(keystrokes.file, { replace: true });
            crashPointForTests('teclas');
        } else if (keystrokes && keystrokes.mode === 'import') {
            // Entra na mesma transação da gravação das coleções (db.save do applySnapshot).
            imported = db.keystrokes.importRows(keystrokes.rows || [], { replace: true });
        }
        stopRestoreIfShuttingDown();
        const applications = await applySnapshot(snapshot, { replaceAccounts });
        await imported;
        crashPointForTests('banco');
        const summary = withApplications(snapshotSummary(snapshot, format), applications);
        // Restauração gravada: daqui em diante o boot não desfaz mais nada. O registro da
        // auditoria entra antes de o marcador sair (decisões §12).
        undo.note(marker => {
            marker.estado = 'concluida';
            marker.concluidaEm = new Date().toISOString();
            marker.registro = registro ? {
                ...registro,
                details: { ...(registro.details || {}), format: summary.format, exportedAt: summary.exportedAt, collections: summary.collections },
            } : null;
        });
        crashPointForTests('concluida');
        if (onApplied) {
            try {
                await onApplied(summary, { restoreId: id });
            } catch (err) {
                logError('restauração: registro na auditoria', err);
            }
        }
        crashPointForTests('registro');
        // Tudo gravado: o marcador sai antes de as pastas anteriores serem apagadas (uma
        // queda depois daqui deixa só a "anterior" guardada ao lado, sem desfazer nada, e o
        // boot seguinte a apaga: recoverInterruptedSwaps). Se o marcador não saiu, as
        // anteriores ficam para o boot: o marcador já diz 'concluida', e o boot só termina
        // a limpeza (não desfaz).
        const definitive = clearUndoMarker();
        crashPointForTests('fim');
        if (definitive) for (const swap of swaps) await finishSwap(swap);
        else console.error('⛔ A restauração terminou, mas o marcador em data/.restauracao/desfazer não pôde ser apagado; o próximo início do IClass termina a limpeza. Veja o registro de erros do servidor.');
        return summary;
    } catch (error) {
        let undone = true;
        for (const file of writtenMd) {
            try {
                if (fs.existsSync(file.temporary)) fs.rmSync(file.temporary, { force: true });
                if (file.previous === null) fs.rmSync(file.target, { force: true });
                else fs.writeFileSync(file.target, file.previous);
            } catch (e) { undone = false; }
        }
        for (const swap of swaps.reverse()) undone = (await undoSwap(swap)) && undone;
        for (const added of addedArchives) await fs.promises.rm(added, { recursive: true, force: true }).catch(() => { undone = false; });
        await applySnapshot(previous, { replaceAccounts: true, exact: true }).catch(err => { undone = false; logError('restauração: volta da memória', err); });
        if (rollbackDb) {
            await db.keystrokes.copyFromAttached(rollbackDb, { replace: true }).catch(err => { undone = false; logError('restauração: volta do histórico de digitação', err); });
        }
        // Volta completa: o marcador sai. Senão fica, e o boot tenta desfazer de novo.
        if (undone) clearUndoMarker();
        throw error;
    }
}

// Restauração de um snapshot JSON já na memória (programática; a tela passa pela prévia).
async function restoreDataSnapshot(snapshot, { replaceAccounts = false } = {}) {
    validateDataSnapshot(snapshot);
    if (replaceAccounts) validateRestoredAccounts(snapshot);
    refuseIfUndoPending();
    return withBackupLock('restore', async () => {
        const workDir = await newWorkDir();
        try {
            const before = await db.snapshotTo(path.join(workDir, 'antes.db'));
            return await applyRestore({
                snapshot,
                format: 'json',
                contentMd: snapshot.content || null,
                keystrokes: { mode: 'import', rows: Array.isArray(snapshot.data.examKeystrokes) ? snapshot.data.examKeystrokes : [] },
                replaceAccounts,
                rollbackDb: before.file,
            });
        } finally {
            await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
    });
}

// --- prévia -----------------------------------------------------------------

function countValue(entry, value) {
    if (value === undefined || value === null) return null;
    if (entry.kind === 'array' || entry.kind === 'store') return Array.isArray(value) ? value.length : 0;
    if (entry.kind === 'object') return typeof value === 'object' ? Object.keys(value).length : 0;
    if (entry.kind === 'singleton') return 1;
    return null;
}

function currentCount(entry) {
    if (entry.kind === 'store') return db.keystrokes.total();
    return countValue(entry, db.memory[entry.collection]) || 0;
}

// Alunos anonimizados agora (anonymizedAt, H7c) que o backup traz ainda com os dados
// pessoais (decisões do coordenador §3): o aluno anonimizado não está no backup com o
// mesmo pseudônimo (anonymizedRef ou e-mail anonimizado). Backup sem a coleção de alunos
// não traz ninguém de volta.
// currentStudents: os alunos de agora (a backup-cli passa os do banco atual, lidos à parte).
function anonymizedReturning(backupStudents, currentStudents = db.memory.students) {
    if (!Array.isArray(backupStudents)) return 0;
    const backupRefs = new Set();
    const backupEmails = new Set();
    backupStudents.forEach(student => {
        if (!student || !student.anonymizedAt) return;
        if (student.anonymizedRef) backupRefs.add(String(student.anonymizedRef));
        if (student.email) backupEmails.add(String(student.email).trim().toLowerCase());
    });
    return (Array.isArray(currentStudents) ? currentStudents : []).filter(student => student && student.anonymizedAt
        && !(student.anonymizedRef && backupRefs.has(String(student.anonymizedRef)))
        && !backupEmails.has(String(student.email || '').trim().toLowerCase())).length;
}

function anonymizedNotice(count) {
    if (!count) return '';
    return count === 1
        ? '1 aluno anonimizado depois deste backup voltará com dados pessoais.'
        : `${count} alunos anonimizados depois deste backup voltarão com dados pessoais.`;
}

function activeApplicationsNow() {
    const { ACTIVE_APPLICATION_STATUSES } = require('./examApplications.js');
    return (db.memory.examApplications || [])
        .filter(item => item && ACTIVE_APPLICATION_STATUSES.has(item.status))
        .map(item => ({ id: item.id, examKey: item.examKey, studentClass: item.studentClass, courseId: item.courseId, status: item.status }));
}

// O que a prévia mostra antes de qualquer mudança (CONF-08, CONF-11): o backup ao lado de
// hoje por coleção, o que ficará vazio, as pastas trocadas, as contas, as provas em
// andamento, os avisos e a conferência de integridade.
function buildPreview(prepared, snapshot) {
    const data = snapshot.data || {};
    const contagens = BACKUP_TABLES.map(entry => {
        const backup = entry.kind === 'store'
            ? (prepared.keystrokesInBackup === undefined ? countValue(entry, data[entry.collection]) : prepared.keystrokesInBackup)
            : countValue(entry, data[entry.collection]);
        // Coleção juntada na restauração (auditoria, documentos legais): a de hoje não sai
        // (decisões §12, sobra do H4a: a linha dizia só os números).
        const kept = backup === null && entry.missing === 'keep';
        const nota = entry.collection === 'schemaMeta'
            ? 'a desta instalação fica, e os dados do backup são atualizados para esta versão'
            : (entry.restore === 'merge' ? 'mantida e somada à do backup' : (kept ? KEPT_MISSING_NOTE : null));
        return { colecao: entry.collection, rotulo: collectionLabel(entry.collection), backup, atual: currentCount(entry), ...(nota ? { nota } : {}) };
    });
    // Coleções das funções novas que o backup não traz (missing 'keep', A0): ficam como
    // estão hoje. A backup-cli mostra a mesma lista antes de confirmar.
    const ficamComoEstao = contagens.filter(item => {
        const entry = BACKUP_TABLES.find(table => table.collection === item.colecao);
        return item.backup === null && entry.missing === 'keep' && entry.collection !== 'schemaMeta' && item.atual > 0;
    }).map(item => ({ colecao: item.colecao, rotulo: item.rotulo, atual: item.atual }));
    const ficaraoVazias = contagens.filter(item => {
        const entry = BACKUP_TABLES.find(table => table.collection === item.colecao);
        return item.backup === null && item.atual > 0 && missingCollectionOutcome(entry) === 'empty';
    }).map(item => ({ colecao: item.colecao, rotulo: item.rotulo, atual: item.atual }));
    const here = new Set((db.memory.admins || []).map(account => String((account && account.email) || '').toLowerCase()));
    const backupAccounts = Array.isArray(data.admins) ? data.admins : [];
    const anonymized = anonymizedReturning(data.students);
    const legacy = hasLegacyApplications(snapshot);
    // Tarefas e entregas de hoje que o backup não tem (C11 / P1-i): os registros saem; os
    // arquivos ficam em data/entregas, que a restauração nunca toca (contrato C7 do P1).
    const entregas = require('./assignmentMirror.js').restorePreviewNotice(data, db.memory);
    return {
        formato: prepared.formato,
        variante: prepared.variante || null,
        geradoEm: prepared.geradoEm || String(snapshot.exportedAt || ''),
        versaoApp: prepared.versaoApp || null,
        computador: prepared.computador || null,
        contagens,
        arquivos: prepared.arquivos,
        ficaraoVazias,
        ficamComoEstao,
        legado: legacy ? { aviso: LEGACY_BACKUP_WARNING } : null,
        contas: {
            noBackup: backupAccounts.length,
            foraDaqui: backupAccounts.filter(account => account && account.email && !here.has(String(account.email).toLowerCase())).length,
        },
        provasEmAndamento: activeApplicationsNow(),
        anonimizados: { quantidade: anonymized, aviso: anonymizedNotice(anonymized) },
        entregas,
        avisos: [...prepared.warnings, ...(anonymized ? [anonymizedNotice(anonymized)] : []), ...(entregas ? [entregas.aviso] : [])],
        integridade: prepared.formato === 'zip-2'
            ? { verificada: true, texto: 'Soma de verificação (SHA-256), integridade do banco e contagens conferidas.' }
            : { verificada: false, texto: 'sem soma de verificação (formato antigo)' },
        redeMantida: true,
    };
}

// Lê o banco que veio no backup formato 2 (só leitura) pelo mesmo caminho do boot.
async function readBackupDatabase(file) {
    const connection = await dbFile.openDatabaseFile(file, { readOnly: true });
    try {
        const stored = await db.readStoredData(connection);
        const data = {};
        Object.entries(stored.memory).forEach(([collection, value]) => {
            if (!stored.absent.has(collection)) data[collection] = value;
        });
        let unreadable = 0;
        stored.unreadable.forEach(keys => { unreadable += keys.length; });
        return { data, unreadable };
    } finally {
        await dbFile.closeDatabaseFile(connection);
    }
}

function keystrokeCountFromTables(tables) {
    return (Number(tables[KEYSTROKE_TABLE]) || 0) + (Number(tables[LEGACY_KEYSTROKE_TABLE]) || 0);
}

// Snapshot (formato da memória) do backup preparado: o JSON relido ou o banco do ZIP.
async function loadPreparedSnapshot(prepared) {
    if (prepared.formato === 'zip-2') {
        const { data, unreadable } = await readBackupDatabase(prepared.dbFile);
        return { snapshot: { type: 'iclass-backup-data', version: '3.0', exportedAt: prepared.geradoEm, data }, unreadable };
    }
    const snapshot = await archive.readJsonFile(prepared.jsonFile, parseBackupJson);
    return { snapshot, unreadable: 0 };
}

async function fileHead(file, length = 8) {
    const handle = await fs.promises.open(file, 'r');
    try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        return buffer.subarray(0, bytesRead);
    } finally {
        await handle.close();
    }
}

function countStagedFiles(stagingRoot, prefixes) {
    let quantidade = 0;
    let bytes = 0;
    const walk = dir => {
        let items = [];
        try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        items.forEach(item => {
            const abs = path.join(dir, item.name);
            if (item.isDirectory()) walk(abs);
            else if (item.isFile()) { quantidade += 1; try { bytes += fs.statSync(abs).size; } catch (e) {} }
        });
    };
    prefixes.forEach(prefix => walk(path.join(stagingRoot, ...prefix.split('/'))));
    return { quantidade, bytes };
}

// Extrai e confere o arquivo enviado (JSON, ZIP formato 1 ou formato 2) numa pasta só
// dele em DATA_DIR/.restauracao, sem mudar nada nos dados. O arquivo enviado sai daqui
// (apagado ou movido para a pasta da prévia). Devolve { prepared, preview }; quem chama
// guarda prepared (token) e apaga a pasta quando terminar (discardPrepared).
// keepSource: o arquivo é um backup guardado (lista do servidor ou do destino externo) e
// fica onde está; só a cópia extraída vai para a pasta da prévia.
async function prepareRestore(uploadedFile, { originalName = '', keepSource = false } = {}) {
    if (undoPending()) {
        if (!keepSource) await fs.promises.rm(uploadedFile, { force: true }).catch(() => {});
        throw restoreUndoPendingError();
    }
    const id = crypto.randomBytes(12).toString('hex');
    const stagingDir = path.join(RESTORE_DIR, id);
    const prepared = { id, stagingDir, originalName: String(originalName || '').slice(0, 200), warnings: [] };
    const discardSource = () => (keepSource ? Promise.resolve() : fs.promises.rm(uploadedFile, { force: true }));
    try {
        await fs.promises.mkdir(stagingDir, { recursive: true });
        const head = await fileHead(uploadedFile, 4);
        const isZip = head.subarray(0, 2).toString('latin1') === 'PK' || /\.zip$/i.test(originalName || '');
        let snapshot;
        if (isZip) {
            const extracted = await archive.extractBackupZip(uploadedFile, path.join(stagingDir, 'arquivo'));
            await discardSource();
            prepared.stagingRoot = path.join(stagingDir, 'arquivo');
            prepared.formato = extracted.layout;
            if (extracted.layout === 'zip-2') {
                const manifest = schema.validateManifest(await archive.readJsonFile(path.join(prepared.stagingRoot, archive.MANIFEST_ENTRY), text => {
                    try { return JSON.parse(text); } catch (e) { throw backupRefusal('Backup inválido: o manifesto iclass-backup.json está ilegível.'); }
                }));
                prepared.dbFile = path.join(prepared.stagingRoot, ...archive.DB_ENTRY.split('/'));
                let info;
                try {
                    info = await dbFile.inspectDatabaseFile(prepared.dbFile);
                } catch (err) {
                    if (err && err.code === 'ICLASS_DB_CORRUPT') throw backupRefusal('Backup inválido: o banco de dados dentro do ZIP está danificado.');
                    throw err;
                }
                schema.compareManifestWithDatabase(manifest, info);
                prepared.manifest = manifest;
                prepared.variante = manifest.variante || null;
                prepared.geradoEm = String(manifest.geradoEm || '');
                prepared.versaoApp = manifest.versaoApp || null;
                prepared.computador = manifest.computador || null;
                prepared.inclui = (Array.isArray(manifest.inclui) ? manifest.inclui : []).filter(prefix => archive.FOLDER_PREFIXES.includes(prefix));
                prepared.keystrokesInBackup = keystrokeCountFromTables(info.tabelas);
            } else {
                prepared.jsonFile = path.join(prepared.stagingRoot, archive.LEGACY_DATA_ENTRY);
                // O formato 1 sempre trocava as três pastas, mesmo as que vinham vazias.
                prepared.inclui = ['content', 'data/uploads', 'data/alunos'];
                prepared.variante = 'completo';
            }
        } else {
            prepared.formato = 'json';
            prepared.jsonFile = path.join(stagingDir, archive.LEGACY_DATA_ENTRY);
            if (keepSource) await fs.promises.copyFile(uploadedFile, prepared.jsonFile);
            else await fs.promises.rename(uploadedFile, prepared.jsonFile);
            prepared.inclui = [];
            prepared.variante = 'dados';
        }
        const loaded = await loadPreparedSnapshot(prepared);
        snapshot = validateDataSnapshot(loaded.snapshot);
        if (prepared.formato !== 'zip-2') prepared.geradoEm = String(snapshot.exportedAt || '');
        prepared.warnings = backupWarnings(snapshot);
        if (loaded.unreadable) prepared.warnings.push(`${loaded.unreadable} registro(s) ilegível(is) no banco do backup ficam de fora.`);
        prepared.legacy = hasLegacyApplications(snapshot);
        prepared.arquivos = {
            inclui: prepared.inclui,
            ...(prepared.formato === 'json' ? { quantidade: Object.keys(snapshot.content || {}).length, bytes: 0 } : countStagedFiles(prepared.stagingRoot, prepared.inclui)),
        };
        return { prepared, preview: buildPreview(prepared, snapshot) };
    } catch (error) {
        await discardSource().catch(() => {});
        await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
        throw error;
    }
}

async function discardPrepared(prepared) {
    if (!prepared || !prepared.stagingDir) return;
    await fs.promises.rm(prepared.stagingDir, { recursive: true, force: true }).catch(() => {});
}

function safetyBackupError(cause) {
    return Object.assign(new Error(SAFETY_BACKUP_FAILED_MESSAGE), { code: 'ICLASS_SAFETY_BACKUP', cause });
}

// Restaura o backup já conferido pela prévia: confere de novo, faz o backup de segurança
// (seguranca-restauracao_<variante>_*.zip, com data/uploads quando o backup traz a
// biblioteca; se ele falhar, nada muda) e aplica. A pasta da prévia sai no fim, com ou
// sem sucesso.
// registro: { actor, ip, device, details } de quem pediu, para o backup_restored;
// onApplied(resultado, { restoreId }): grava o backup_restored antes de o marcador sair
// (applyRestore). Restauração anterior ainda a desfazer: 409 restore_undo_pending.
async function applyPreparedRestore(prepared, { replaceAccounts = false, acceptLegacy = false, registro = null, onApplied = null } = {}) {
    try {
        refuseIfUndoPending();
        return await withBackupLock('restore', async () => {
            const { snapshot } = await loadPreparedSnapshot(prepared);
            validateDataSnapshot(snapshot);
            if (replaceAccounts) validateRestoredAccounts(snapshot);
            if (hasLegacyApplications(snapshot) && !acceptLegacy) throw legacyBackupError(snapshot);
            let safety;
            try {
                safety = await createBackup({
                    origem: 'seguranca-restauracao',
                    variante: (prepared.inclui || []).includes('data/uploads') ? 'completo' : 'dados',
                    keepDbCopy: true,
                    lock: false,
                });
            } catch (err) {
                // Desligamento durante o backup de segurança: nada mudou ainda.
                if (err && err.code === 'ICLASS_BACKUP_ABORTED') throw restoreAbortedError();
                throw safetyBackupError(err);
            }
            // Retenção do grupo de segurança (5, contando os seguranca-completa antigos); o
            // backup que está sendo restaurado (da lista) não sai agora.
            store.applyRetention(BACKUPS_DIR, { scope: 'local', protect: [safety.name, prepared.sourceName] });
            try {
                const isDb = prepared.formato === 'zip-2';
                const summary = await applyRestore({
                    snapshot,
                    format: prepared.formato === 'json' ? 'json' : 'zip',
                    stagingRoot: prepared.stagingRoot || null,
                    inclui: prepared.inclui || [],
                    mergeArchives: isDb && (prepared.inclui || []).includes('cursos_arquivados'),
                    contentMd: prepared.formato === 'json' ? (snapshot.content || null) : null,
                    keystrokes: isDb
                        ? { mode: 'copy', file: prepared.dbFile }
                        : { mode: 'import', rows: Array.isArray(snapshot.data.examKeystrokes) ? snapshot.data.examKeystrokes : [] },
                    replaceAccounts,
                    rollbackDb: safety.dbCopy,
                    registro: registro ? { ...registro, details: { ...(registro.details || {}), replaceAccounts, formato: prepared.formato, safetyBackup: safety.name } } : null,
                    onApplied: onApplied
                        ? (applied, extra) => onApplied({ ok: true, replaceAccounts, safetyBackup: safety.name, formato: prepared.formato, ...applied }, extra)
                        : null,
                });
                return { ok: true, replaceAccounts, safetyBackup: safety.name, formato: prepared.formato, ...summary };
            } finally {
                await fs.promises.rm(safety.workDir, { recursive: true, force: true }).catch(() => {});
            }
        });
    } finally {
        await discardPrepared(prepared);
    }
}

// Envio único (o contrato de antes: arquivo, confirm e acceptLegacy no mesmo pedido).
async function restoreFromFile(absPath, originalName, { replaceAccounts = false, acceptLegacy = false, registro = null, onApplied = null } = {}) {
    if (activeJob) throw backupBusyError();
    const { prepared } = await prepareRestore(absPath, { originalName });
    return applyPreparedRestore(prepared, { replaceAccounts, acceptLegacy, registro, onApplied });
}

// --- tokens da prévia -------------------------------------------------------
// De uso único, valem 1 h, presos ao e-mail do administrador que fez a prévia e guardados
// só na memória. A pasta da prévia é apagada ao expirar (varredura de hora em hora) e no
// boot (cleanWorkDirs).
const RESTORE_TOKEN_TTL_MS = 60 * 60 * 1000;
const restoreTokens = new Map();

function normalizedEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function createRestoreToken(prepared, email, { now = Date.now() } = {}) {
    sweepRestoreTokens({ now });
    const token = crypto.randomBytes(24).toString('base64url');
    restoreTokens.set(token, { prepared, email: normalizedEmail(email), expiresAt: now + RESTORE_TOKEN_TTL_MS });
    return { token, expiraEm: new Date(now + RESTORE_TOKEN_TTL_MS).toISOString() };
}

// Devolve { prepared } e tira o token da lista; { error, status } quando não vale:
// 400 inexistente, já usado ou vencido; 403 de outro administrador (o token continua
// valendo para quem fez a prévia).
function takeRestoreToken(token, email, { now = Date.now() } = {}) {
    sweepRestoreTokens({ now });
    const key = String(token || '');
    const entry = key ? restoreTokens.get(key) : null;
    if (!entry) return { status: 400, error: 'A prévia desta restauração não vale mais (já usada ou vencida). Envie o arquivo de novo para conferir.' };
    if (entry.email !== normalizedEmail(email)) return { status: 403, error: 'Esta prévia foi feita por outro administrador. Envie o arquivo de novo para conferir.' };
    restoreTokens.delete(key);
    return { prepared: entry.prepared };
}

function sweepRestoreTokens({ now = Date.now() } = {}) {
    let removed = 0;
    for (const [token, entry] of [...restoreTokens]) {
        if (entry.expiresAt > now) continue;
        restoreTokens.delete(token);
        discardPrepared(entry.prepared);
        removed += 1;
    }
    return removed;
}

// SEG-X1: um .json/.zip em /uploads pode ser o banco inteiro (backup com os hashes
// das senhas), venha ele da lixeira, de um envio ou de um vínculo que o próprio
// professor criou na estrutura da turma. Por isso a decisão é pelo CONTEÚDO, não
// pelo vínculo nem pela extensão: marca do backup ("type": "iclass-backup-data"),
// hash de senha (scrypt$...) ou a tabela de contas do banco do iClass; um ZIP (pela
// assinatura, mesmo gravado como .json) com backup-data.json ou com um .json, um
// banco SQLite ou outro ZIP dentro que tenha essas marcas. Um banco .db/.sqlite de
// exemplo (material de aula) não é backup. O ZIP é lido aos pedaços, sem travar o
// servidor. Resultado em cache por caminho + data + tamanho.
const BACKUP_TEXT_MARKERS = [
    /"type"\s*:\s*"iclass-backup-data"/,
    // Manifesto do ZIP formato 2 (H4a): o banco vai dentro como data/database.db.
    /"type"\s*:\s*"iclass-backup-manifest"/,
    /scrypt\$[A-Za-z0-9+/=]{8,}\$/,
    // Esquema chave-valor do banco do iClass (database.js), como o SQLite o grava.
    /CREATE TABLE "?admins"? \(key TEXT PRIMARY KEY, value TEXT\)/,
];
const BACKUP_DATA_ENTRY = /(^|\/)(backup-data|iclass-backup)\.json$/i;
const ZIP_ENTRY_KIND_BY_NAME = [
    [/\.zip$/i, 'zip'],
    [/\.json$/i, 'text'],
    [/\.(?:db|db3|sqlite|sqlite3)$/i, 'text'],
];
// Arquivos de mídia comuns em material de aula: não são conferidos por dentro.
const MEDIA_ENTRY = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|tiff?|mp4|m4v|webm|mov|avi|mkv|mp3|wav|ogg|m4a|flac|pdf|ttf|otf|woff2?)$/i;
const BACKUP_SCAN_CHUNK = 1024 * 1024;
const BACKUP_SCAN_OVERLAP = 256;
// Total descomprimido conferido por arquivo (mídia não entra na conta).
const MAX_ZIP_SCAN_BYTES = MAX_UNCOMPRESSED_BYTES;
const MAX_NESTED_ZIP_BYTES = 32 * 1024 * 1024;
const MAX_NESTED_ZIP_DEPTH = 2;
const MAX_SNIFFED_ZIP_ENTRIES = 1000;
const backupContentCache = new Map();

function textHasBackupMarker(text) {
    return BACKUP_TEXT_MARKERS.some(marker => marker.test(text));
}

// Procura as marcas em pedaços sucessivos (com sobreposição entre eles). Texto em
// UTF-16 (backup salvo pelo Bloco de Notas como "Unicode") tem um byte zero entre os
// caracteres ASCII: as marcas são procuradas também sem eles.
function backupMarkerScanner(extraLiterals = []) {
    let carry = '';
    const hasMarker = text => textHasBackupMarker(text) || extraLiterals.some(literal => text.includes(literal));
    return chunk => {
        // latin1 mantém um caractere por byte: as marcas são ASCII.
        const text = carry + (typeof chunk === 'string' ? chunk : chunk.toString('latin1'));
        if (hasMarker(text) || (text.includes('\0') && hasMarker(text.replace(/\0/g, '')))) return true;
        carry = text.slice(-BACKUP_SCAN_OVERLAP * 2);
        return false;
    };
}

const GZIP_MAGIC = head => !!head && head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;

async function fileHasBackupMarker(filePath, extraLiterals = []) {
    const handle = await fs.promises.open(filePath, 'r');
    try {
        const buffer = Buffer.alloc(BACKUP_SCAN_CHUNK);
        const scan = backupMarkerScanner(extraLiterals);
        let position = 0;
        for (;;) {
            const { bytesRead } = await handle.read(buffer, 0, BACKUP_SCAN_CHUNK, position);
            if (!bytesRead) return false;
            position += bytesRead;
            if (scan(buffer.subarray(0, bytesRead))) return true;
        }
    } finally {
        await handle.close();
    }
}

// Tipo da entrada pelo conteúdo (para nomes que não dizem nada): ZIP, banco SQLite ou JSON.
function entryKindFromHead(head) {
    if (!head || !head.length) return null;
    if (zipInspect.hasZipMagic(head)) return 'zip';
    // Compactado com gzip (dados.json.gz, ou .bin/.json que é gzip por dentro).
    if (GZIP_MAGIC(head)) return 'gzip';
    if (head.toString('latin1', 0, 15) === 'SQLite format 3') return 'text';
    const first = head.toString('latin1').replace(/\0/g, '').replace(/^\uFEFF|^\xEF\xBB\xBF|^\xFF\xFE|^\xFE\xFF/, '').trimStart()[0];
    return first === '{' || first === '[' ? 'text' : null;
}

// true: backup (ou não dá para conferir uma entrada que poderia ser); false: não é;
// null: a fonte não é um ZIP legível. As entradas são lidas aos pedaços (sem limite
// de memória); `budget.left` limita o total descomprimido conferido (ZIP-bomba: na
// dúvida, só o administrador). ZIP dentro de ZIP (inclusive .docx/.pptx, que também
// são ZIP) é aberto na memória até MAX_NESTED_ZIP_BYTES e MAX_NESTED_ZIP_DEPTH níveis;
// além disso, os nomes das entradas internas são procurados nos bytes.
async function zipLooksLikeBackup(source, depth, budget) {
    const directory = await zipInspect.readZipDirectory(source);
    if (!directory) return null;
    let sniffed = 0;
    const scanEntry = async (entry, extraLiterals = [], { gunzip = false } = {}) => {
        const result = await zipInspect.scanZipEntry(source, directory, entry, backupMarkerScanner(extraLiterals), { maxBytes: budget.left, gunzip });
        if (result === 'done') budget.left -= entry.size;
        return result;
    };
    for (const entry of directory.entries) {
        if (BACKUP_DATA_ENTRY.test(entry.name)) return true;
        if (entry.isDirectory) continue;
        const byName = (ZIP_ENTRY_KIND_BY_NAME.find(([pattern]) => pattern.test(entry.name)) || [])[1] || null;
        let kind = byName;
        if (!kind) {
            if (MEDIA_ENTRY.test(entry.name) || sniffed >= MAX_SNIFFED_ZIP_ENTRIES) continue;
            sniffed += 1;
            kind = entryKindFromHead(await zipInspect.readZipEntryHead(source, directory, entry, 16));
            if (!kind) continue;
        } else if (kind === 'text' && GZIP_MAGIC(await zipInspect.readZipEntryHead(source, directory, entry, 2))) {
            kind = 'gzip'; // .json/.db que na verdade é gzip
        }
        if (kind === 'gzip') {
            // Descompacta aos pedaços (com o mesmo limite total) e procura as marcas e o
            // nome do backup (um .tar.gz guarda os nomes sem compressão por dentro).
            // gzip que não abre: na dúvida, só o administrador.
            const result = await scanEntry(entry, ['backup-data.json'], { gunzip: true });
            if (result !== 'done') return true;
            continue;
        }
        if (kind === 'zip') {
            const fitsInMemory = depth < MAX_NESTED_ZIP_DEPTH && entry.size <= MAX_NESTED_ZIP_BYTES && entry.size <= budget.left;
            const buffer = fitsInMemory ? await zipInspect.readZipEntryBuffer(source, directory, entry, Math.min(MAX_NESTED_ZIP_BYTES, budget.left)) : null;
            if (buffer) {
                budget.left -= buffer.length;
                const nested = await zipLooksLikeBackup(zipInspect.bufferSource(buffer), depth + 1, budget);
                if (nested === true) return true;
                if (nested === null && backupMarkerScanner(['backup-data.json'])(buffer)) return true;
                continue;
            }
            // ZIP interno grande ou fundo demais: os nomes das entradas dele ficam sem
            // compressão nos bytes descomprimidos desta entrada.
            const result = await scanEntry(entry, ['backup-data.json']);
            if (result === 'found' || result === 'limit') return true;
            if (result === null && byName) return true; // .zip que não dá para ler
            continue;
        }
        // JSON ou banco SQLite: confere o conteúdo inteiro. Cifrado ou ilegível: na
        // dúvida, só o administrador.
        const result = await scanEntry(entry);
        if (result !== 'done') return true;
    }
    return false;
}

async function inspectBackupFile(filePath, stat) {
    const handle = await fs.promises.open(filePath, 'r');
    try {
        const source = zipInspect.fileSource(filePath, handle, stat.size);
        const head = await source.read(0, 4);
        const zipByName = path.extname(filePath).toLowerCase() === '.zip';
        // Backup compactado com gzip e gravado como .json: confere descompactado, aos
        // pedaços e com o mesmo limite do ZIP. gzip que não abre: na dúvida, só o administrador.
        if (GZIP_MAGIC(head)) {
            const stream = zlib.createGunzip();
            pipeline(fs.createReadStream(filePath), stream, () => {});
            const result = await zipInspect.scanStream(stream, backupMarkerScanner(['backup-data.json']), { maxBytes: MAX_ZIP_SCAN_BYTES });
            return result !== 'done';
        }
        // Um ZIP gravado como .json também é aberto como ZIP (assinatura PK, ou o
        // diretório central no fim quando há bytes antes do ZIP).
        if (zipByName || zipInspect.hasZipMagic(head) || !/^[\s{[\uFEFF\xEF]/.test(head.toString('latin1', 0, 1))) {
            const result = await zipLooksLikeBackup(source, 0, { left: MAX_ZIP_SCAN_BYTES });
            if (result !== null) return result;
            // ZIP que não abre: procura os nomes e as marcas nos bytes.
            if (zipByName || zipInspect.hasZipMagic(head)) return fileHasBackupMarker(filePath, ['backup-data.json']);
        }
    } finally {
        await handle.close();
    }
    return fileHasBackupMarker(filePath);
}

async function fileLooksLikeBackup(filePath) {
    let stat;
    try { stat = await fs.promises.stat(filePath); } catch (error) { return false; }
    if (!stat.isFile()) return false;
    const key = `${filePath}|${stat.mtimeMs}|${stat.size}`;
    if (backupContentCache.has(key)) return backupContentCache.get(key);
    // Pedidos simultâneos do mesmo arquivo esperam a mesma conferência.
    const pending = inspectBackupFile(filePath, stat);
    if (backupContentCache.size > 500) backupContentCache.clear();
    backupContentCache.set(key, pending);
    pending.catch(() => backupContentCache.delete(key));
    return pending;
}


module.exports = {
    createPreUpdateBackup,
    writeUpdatesFile,
    UPDATES_FILE,
    COLLECTIONS, LEGACY_BACKUP_WARNING, SAFETY_BACKUP_FAILED_MESSAGE, BACKUP_BUSY_MESSAGE, UPLOADS_INBOX_DIR,
    RESTORE_DIR, WORK_DIR, RESTORE_TOKEN_TTL_MS, hasLegacyApplications,
    buildDataSnapshot, buildFullDataSnapshot, validateDataSnapshot, restoreDataSnapshot,
    runAutomaticBackup, lastAutomaticBackupAt, createBackup, createSafetyBackup, pruneBackups, backupInProgress,
    runBackupJob, runAutomaticIfDue, backupStatus, backupAlerts, listStoredBackups, resolveStoredBackup, recoverAssignmentFilesFromDestination,
    noteDestinationConfigured, settleForShutdown, removeActivePartialsSync, failureMessage, recoverInterruptedRestore, UNDO_DIR, UNDO_MARKER,
    clearUndoMarker, undoPending, RESTORE_UNDO_PENDING_MESSAGE, cleanStaleLeftovers, BOOT_LEFTOVER_RECHECK_MS, RESTORE_ABORTED_MESSAGE, EXTERNAL_ABORTED_MESSAGE,
    AUTO_DUE_MS, AUTO_DEFER_MAX_MS, ALERT_LATE_MS, ALERT_GRACE_UPTIME_MS,
    buildFullZipBuffer, streamFullZip, restoreFromFile, prepareRestore, applyPreparedRestore, discardPrepared,
    createRestoreToken, takeRestoreToken, sweepRestoreTokens, cleanWorkDirs, getZipLib,
    fileLooksLikeBackup, mergeRowsByKey, COLLECTION_LABELS, collectionLabel, missingCollectionOutcome,
    anonymizedReturning, anonymizedNotice,
};
