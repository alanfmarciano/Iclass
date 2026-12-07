// Pacote de diagnóstico e resumo para o suporte (fase 4, D3 = G6-S3; OPS-11, OPS-22 e ENG-19;
// contrato C-G6-2). O IClass roda só na rede da escola, sem nuvem e com dados de menores: não
// existe envio automático nem "visão central". Quem precisa de ajuda manda ao suporte o texto
// do resumo (WhatsApp) ou o ZIP. Este módulo monta os dois:
// - buildSummary({ live, now, dataDir }): o resumo em objeto. live (a rota, servidor no ar)
//   traz o que só o servidor sabe: { about, health, provas, alunosConectados, porta } vindos
//   das rotas, mais o banco (storageStatus), o backup (backupStatus), as configurações da lista
//   permitida e o registro de pedidos. live null (o launcher com o servidor desligado, D6): só
//   o que está em arquivo (runtime/servidor.json, runtime/supervisor-saida.json,
//   backups/estado.json, iclass-instalacao.json e os registros). database.js, settings.js e
//   backup.js só são carregados no modo live: o require do database.js abre o banco;
// - summaryText(resumo, { completo }) (utils/diagnosticsText.js, reexportado aqui): o texto em
//   português (o curto para colar; o completo, com as rotas mais lentas e a lista dos
//   arquivos, vai no ZIP);
// - buildPackage({ live, now, dataDir }): o resumo, as 10 rotas mais lentas do dia (pelo
//   pedidos-<hoje>.log, lido em stream) e os fins dos registros: crash.log e crash.log.1 (256
//   KB cada), logs/servidor.log (256 KB) e os pedidos de hoje e de ontem (512 KB cada);
// - writeZip(saída, pacote) e zipBuffer(pacote): resumo.json, resumo.txt (UTF-8 com BOM, para
//   o Bloco de Notas) e um .txt por registro, sempre os mesmos nomes (o que não existe vira
//   uma linha dizendo isso).
// O que nunca vai: senha, hash, token, segredo (config.examAnswerSecret), texto de aluno, nota
// ou resposta. As configurações só pela DIAGNOSTIC_SETTINGS_ALLOWLIST (quem cria configuração
// útil ao suporte acrescenta a chave aqui; nunca segredo, texto livre de pessoa ou caminho de
// arquivo de aluno); as contagens só em número, de db.storageStatus().rows (coleção nova
// entra sozinha). Tudo o que sai, o resumo e os registros, passa por maskText: e-mail vira
// [e-mail], IP fica só com o começo (192.168.0.x), e o que parece segredo (scrypt$...,
// sequência hexadecimal longa como um hash de token, ?access=, o código de um certificado no
// caminho da validação pública) é trocado. Os caminhos das pastas (que podem ter o nome do
// usuário do Windows) vão: o suporte precisa deles, e a tela mostra o texto antes de copiar.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const runtimePaths = require('../runtimePaths.js');
const { crashLogPath, maskEmails, readLastCrash } = require('./errorLog.js');
const requestLog = require('./requestLog.js');
const { sizeText, summaryText } = require('./diagnosticsText.js');

const FORMAT = 1;
const KB = 1024;
const MB = 1024 * 1024;
const SLOWEST_ROUTES = 10;
// Grupos de rota guardados na conta das mais lentas (os que passam disso somam em "outras").
const MAX_ROUTE_GROUPS = 500;
// Amostras por rota para o p95 (exato até esse número de pedidos).
const ROUTE_SAMPLES = 256;
const OTHER_ROUTES = '(outras rotas)';

// Configurações que vão no pacote, pela chave achatada de settings.getSettings(). Fica de fora
// o resto: a mensagem de manutenção (texto livre), o destino do backup (vai no bloco backup),
// quem revisou a retenção (e-mail) e qualquer seção nova até alguém a pôr aqui.
const DIAGNOSTIC_SETTINGS_ALLOWLIST = Object.freeze([
    'timezone',
    'session.idleMinutes',
    'session.absoluteHours',
    'upload.maxSizeMb',
    'upload.allowedTypes',
    'attendance.autoOnLogin',
    'attendance.windowStart',
    'attendance.windowEnd',
    'trash.retentionDays',
    'maintenance.enabled',
    'network.adminAccess',
    'network.studentsHttps',
    'network.hostname',
    'network.mdns',
    'backup.guardarExterno',
    'retention.proctoringDays',
    'retention.loginLogsDays',
    'retention.reviewedAt',
    'entregas.maxMbPorArquivo',
    'entregas.maxMbPorEnvio',
    'entregas.discoLivreMinimoMb',
    'comunicacao.linksExternos',
]);

// ------------------------------------------------------------------ máscaras
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\d.])(${OCTET}\\.${OCTET}\\.${OCTET})\\.${OCTET}(?!\\d|\\.\\d)`, 'g');
const IPV6_CANDIDATE = /(?<![0-9a-z:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-z:.])/gi;
const SECRET_PATTERNS = [
    [/scrypt\$[^\s"',;]+/g, '[hash]'],
    [/[^\s/?#&=%@"']+%40[^\s/?#&"']+/gi, '[e-mail]'],
    [/\b[0-9a-f]{40,}\b/gi, '[hex]'],
    [/([?&](?:access|token)=)[^\s&#"']+/gi, '$1[removido]'],
    [/(\/api\/public\/certificates\/)[^\s/?#"']+/gi, '$1[código]'],
    [/(\/pagina-web\/)[^\s/?#"']+/gi, '$1[token]'],
];

// Endereço IPv6 com só o começo (/64): fe80::1a2b:3c4d -> fe80:0:0:0::x. O ::1 fica.
function maskIpv6(candidate) {
    const text = String(candidate);
    const colons = (text.match(/:/g) || []).length;
    if (!text.includes('::') && colons !== 7) return text;
    if ((text.match(/::/g) || []).length > 1 || /:::/.test(text) || !/[0-9a-f]/i.test(text)) return text;
    const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const missing = 8 - left.length - right.length;
    if ((tail === null && missing !== 0) || missing < 0) return text;
    const groups = [...left, ...Array(tail === null ? 0 : missing).fill('0'), ...right];
    if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/i.test(group))) return text;
    if (groups.slice(0, 7).every(group => /^0+$/.test(group))) return text; // ::1 e ::
    return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::x`;
}

function maskText(value) {
    let text = String(value == null ? '' : value);
    SECRET_PATTERNS.forEach(([pattern, replacement]) => { text = text.replace(pattern, replacement); });
    text = maskEmails(text);
    text = text.replace(IPV4, '$1.x');
    return text.replace(IPV6_CANDIDATE, maskIpv6);
}

// Cópia do objeto com cada texto mascarado (as chaves são do próprio IClass).
function maskDeep(value, depth = 0) {
    if (depth > 20) return null;
    if (typeof value === 'string') return maskText(value);
    if (Array.isArray(value)) return value.map(item => maskDeep(item, depth + 1));
    if (value && typeof value === 'object') {
        const out = {};
        Object.keys(value).forEach(key => { out[key] = maskDeep(value[key], depth + 1); });
        return out;
    }
    return value;
}

// ------------------------------------------------------------------ utilidades
const pad2 = value => String(value).padStart(2, '0');
const megabytes = bytes => Math.round((Number(bytes) || 0) / MB * 10) / 10;

function isoOf(value) {
    const ms = value instanceof Date ? value.getTime() : (typeof value === 'number' ? value : Date.parse(String(value || '')));
    return Number.isFinite(ms) && ms > 0 ? requestLog.localIso(new Date(ms)) : null;
}

// Código curto da instalação, como o cartão Sobre mostra (o começo do UUID, em maiúsculas).
function shortInstallCode(id) {
    const text = String(id || '').trim();
    return text ? text.split('-')[0].toUpperCase() : null;
}

function readJson(file) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (error) {
        return null;
    }
}

// Só os campos pedidos, e só texto curto, número, booleano ou lista de textos curtos.
function pick(source, keys) {
    if (!source || typeof source !== 'object') return null;
    const out = {};
    keys.forEach(key => {
        const value = source[key];
        if (value === undefined) return;
        if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) out[key] = value;
        else if (typeof value === 'string') out[key] = value.slice(0, 300);
        else if (Array.isArray(value) && value.every(item => typeof item === 'string')) out[key] = value.slice(0, 20).map(item => item.slice(0, 100));
    });
    return out;
}

// Configurações da lista permitida, achatadas por ponto ('session.idleMinutes').
function allowedSettings(settings) {
    const out = {};
    DIAGNOSTIC_SETTINGS_ALLOWLIST.forEach(key => {
        const value = key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), settings);
        if (value === undefined) return;
        const picked = pick({ value }, ['value']);
        if (picked && Object.prototype.hasOwnProperty.call(picked, 'value')) out[key] = picked.value;
    });
    return out;
}

// ------------------------------------------------------------------ registros
// Fim de um arquivo de texto: no máximo maxBytes, começando numa linha inteira.
async function readTail(file, maxBytes) {
    let handle = null;
    try {
        handle = await fs.promises.open(file, 'r');
        const { size } = await handle.stat();
        const length = Math.min(size, maxBytes);
        const buffer = Buffer.alloc(length);
        if (length > 0) await handle.read(buffer, 0, length, size - length);
        let text = buffer.toString('utf8');
        const cut = size > length;
        if (cut) {
            const lineEnd = text.indexOf('\n');
            text = lineEnd >= 0 ? text.slice(lineEnd + 1) : '';
        }
        return { exists: true, size, cut, text };
    } catch (error) {
        return { exists: false, size: 0, cut: false, text: '', error: error && error.code !== 'ENOENT' ? (error.code || 'erro') : null };
    } finally {
        if (handle) await handle.close().catch(() => {});
    }
}

// O registro de falhas (utils/errorLog.js é o dono do nome) na pasta de dados pedida.
const CRASH_LOG_NAME = path.basename(crashLogPath());
const crashLogIn = dataDir => path.join(dataDir, CRASH_LOG_NAME);

function logFiles(dataDir, now) {
    const logsDir = path.join(dataDir, 'logs');
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const crash = crashLogIn(dataDir);
    return [
        { entry: 'crash-log.txt', file: crash, max: 256 * KB, title: `${CRASH_LOG_NAME} (falhas do servidor)` },
        { entry: 'crash-log-anterior.txt', file: `${crash}.1`, max: 256 * KB, title: `${CRASH_LOG_NAME}.1 (falhas mais antigas)` },
        { entry: 'servidor-log.txt', file: path.join(logsDir, 'servidor.log'), max: 256 * KB, title: 'logs/servidor.log (saída do servidor com o supervisor)' },
        { entry: 'pedidos-hoje.txt', file: path.join(logsDir, requestLog.fileNameFor(requestLog.dayKey(now))), max: 512 * KB, title: `logs/${requestLog.fileNameFor(requestLog.dayKey(now))} (pedidos de hoje)` },
        { entry: 'pedidos-ontem.txt', file: path.join(logsDir, requestLog.fileNameFor(requestLog.dayKey(yesterday))), max: 512 * KB, title: `logs/${requestLog.fileNameFor(requestLog.dayKey(yesterday))} (pedidos de ontem)` },
    ];
}

// Caminho do pedido agrupado por rota: o que parece identificador vira :id (número, UUID,
// hexadecimal, e-mail, texto longo, letras e números com hífen), os arquivos de /uploads e
// /imagens viram :arquivo e o código do certificado vira :codigo.
function routeOf(pathName) {
    const raw = String(pathName || '/');
    const lower = raw.toLowerCase();
    if (lower.startsWith('/uploads/')) return '/uploads/:arquivo';
    if (lower.startsWith('/imagens/')) return '/imagens/:arquivo';
    if (lower.startsWith('/api/public/certificates/')) return '/api/public/certificates/:codigo';
    return raw.split('/').map(segment => {
        if (!segment) return segment;
        if (/^\d+$/.test(segment)) return ':n';
        if (/@|%40/i.test(segment) || segment.length > 24 || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment) || /^[0-9a-f]{12,}$/i.test(segment)) return ':id';
        if (/\d/.test(segment) && /[-_]/.test(segment)) return ':id';
        return segment;
    }).join('/');
}

// As rotas mais lentas do dia, pelo pedidos-<dia>.log inteiro, lido em stream (não trava o
// servidor): por rota, pedidos, média, p95 (das 256 amostras que ficam) e máximo, as mais
// lentas pelo p95. [] sem o arquivo.
async function slowestRoutes(file, { limit = SLOWEST_ROUTES } = {}) {
    const groups = new Map();
    let lineNumber = 0;
    try {
        await fs.promises.access(file);
    } catch (error) {
        return [];
    }
    const input = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 256 * KB });
    const lines = readline.createInterface({ input, crlfDelay: Infinity });
    try {
        for await (const line of lines) {
            lineNumber += 1;
            const entry = requestLog.parseLine(line);
            if (!entry || !entry.caminho) continue;
            let key = `${entry.metodo} ${routeOf(entry.caminho)}`;
            if (!groups.has(key) && groups.size >= MAX_ROUTE_GROUPS) key = OTHER_ROUTES;
            let group = groups.get(key);
            if (!group) {
                group = { key, count: 0, total: 0, max: 0, samples: [] };
                groups.set(key, group);
            }
            group.count += 1;
            group.total += entry.ms;
            if (entry.ms > group.max) group.max = entry.ms;
            // Amostragem uniforme (reservatório): o p95 é exato até 256 pedidos.
            if (group.samples.length < ROUTE_SAMPLES) group.samples.push(entry.ms);
            else {
                const slot = Math.floor(Math.random() * group.count);
                if (slot < ROUTE_SAMPLES) group.samples[slot] = entry.ms;
            }
            // Devolve a vez a cada 5.000 linhas (o resto do servidor continua atendendo).
            if (lineNumber % 5000 === 0) await new Promise(resolve => setImmediate(resolve));
        }
    } catch (error) {
        // Arquivo que sumiu no meio (virada do dia, limpeza): fica o que deu para ler.
    } finally {
        lines.close();
        input.destroy();
    }
    const rows = [...groups.values()].map(group => {
        const sorted = group.samples.slice().sort((a, b) => a - b);
        const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] : 0;
        const [metodo, ...rest] = group.key === OTHER_ROUTES ? ['', OTHER_ROUTES] : group.key.split(' ');
        return { metodo, rota: maskText(rest.join(' ')), pedidos: group.count, mediaMs: Math.round(group.total / group.count), p95Ms: p95, maxMs: group.max };
    });
    rows.sort((a, b) => (b.p95Ms - a.p95Ms) || (b.maxMs - a.maxMs) || (b.pedidos - a.pedidos));
    return rows.slice(0, limit);
}

// ------------------------------------------------------------------ resumo
async function diskOf(dir) {
    try {
        const stats = await fs.promises.statfs(dir);
        const free = Number(stats.bavail) * Number(stats.bsize);
        const total = Number(stats.blocks) * Number(stats.bsize);
        return Number.isFinite(free) && Number.isFinite(total) ? { livreMb: megabytes(free), totalMb: megabytes(total) } : null;
    } catch (error) {
        return null;
    }
}

function computerInfo() {
    let timeZone = null;
    try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (error) { timeZone = null; }
    const cpus = (() => { try { return os.cpus().length; } catch (error) { return null; } })();
    return {
        sistema: `${os.type()} ${os.release()}`,
        arquitetura: process.arch,
        processadores: cpus,
        memoriaTotalMb: megabytes(os.totalmem()),
        memoriaLivreMb: megabytes(os.freemem()),
        fuso: timeZone,
        ligadoHaHoras: Math.round(os.uptime() / 360) / 10,
    };
}

function folderInfo() {
    return {
        programa: runtimePaths.PROJECT_ROOT,
        dados: runtimePaths.DATA_DIR,
        conteudo: runtimePaths.CONTENT_DIR,
        cursosArquivados: runtimePaths.ARCHIVE_DIR,
        origem: { ...runtimePaths.FOLDERS_SOURCE },
        avisos: runtimePaths.FOLDERS_WARNINGS.slice(0, 10).map(item => String(item).slice(0, 300)),
    };
}

// O IClass instalado pelo pacote: <raiz>\programa\<versão> e o <raiz>\iclass-instalacao.json.
function packageInstall() {
    const programDir = path.resolve(runtimePaths.PROJECT_ROOT);
    if (path.basename(path.dirname(programDir)) !== 'programa') return null;
    const info = readJson(path.join(path.dirname(path.dirname(programDir)), 'iclass-instalacao.json'));
    if (!info) return null;
    return {
        ...pick(info, ['raiz', 'versaoAtual', 'versaoAnterior', 'versoes', 'instaladoEm', 'atualizadoEm', 'voltouEm', 'ligarComWindows']),
        firewall: pick(info.firewall, ['estado', 'porta', 'versao', 'em']),
    };
}

// Build da interface (web/dist/build-meta.json) e o modo: 'pacote' ou 'desenvolvimento'.
function buildOf() {
    const meta = readJson(path.join(runtimePaths.WEB_DIST_DIR, 'build-meta.json')) || {};
    return {
        id: typeof meta.sourceHash === 'string' && /^[0-9a-f]{12,128}$/.test(meta.sourceHash) ? meta.sourceHash.slice(0, 12) : null,
        geradoEm: typeof meta.builtAt === 'string' ? meta.builtAt.slice(0, 40) : null,
    };
}

// Backup pelo estado.json (servidor desligado) ou pelo backupStatus (servidor no ar).
function backupFromStatus(status) {
    if (!status) return null;
    const failure = status.ultimaFalha;
    return {
        destinoConfigurado: status.configurado === true,
        destino: status.destino || null,
        guardarExterno: status.guardarExterno || null,
        local: pick(status.local, ['ultimoSucesso', 'arquivo', 'bytes', 'origem']),
        externo: status.externo ? pick(status.externo, ['ultimoSucesso', 'arquivo', 'bytes', 'acessivel', 'mesmoDisco']) : null,
        ultimaFalha: failure ? pick(failure, ['em', 'etapa', 'alvo', 'mensagem', 'origem']) : null,
        adiadoPorProva: status.adiadoPorProva ? true : false,
        emAndamento: status.emAndamento === true,
        proximoAutomatico: status.proximoAutomatico || null,
    };
}

function backupFromStateFile(dataDir) {
    const state = readJson(path.join(dataDir, 'backups', 'estado.json'));
    if (!state) return null;
    return {
        local: pick(state.local, ['ultimoSucesso', 'arquivo', 'bytes', 'origem']),
        externo: pick(state.externo, ['ultimoSucesso', 'arquivo', 'bytes', 'destino']),
        ultimaFalha: pick(state.ultimaFalha, ['em', 'etapa', 'alvo', 'mensagem', 'origem']),
    };
}

function liveServer(live) {
    const health = live.health || {};
    return {
        situacao: health.status === 'degraded' ? 'com problemas' : 'funcionando',
        ligado: true,
        porta: Number(live.porta) || null,
        iniciadoEm: isoOf(health.startedAt),
        ligadoHaSegundos: Number(health.uptimeSeconds) || 0,
        inicioMs: Number(health.bootDurationMs) || null,
        memoriaMb: health.rssMb ?? null,
        heapMb: health.heapUsedMb ?? null,
        supervisionado: health.supervised === true,
        reinicios: Number(health.restarts) || 0,
        ultimaSaida: typeof health.lastExit === 'string' && health.lastExit ? health.lastExit.slice(0, 200) : null,
        comProblemas: health.degraded ? pick(health.degraded, ['at', 'reason']) : null,
        ultimaFalha: health.lastCrash ? pick(health.lastCrash, ['at', 'kind', 'summary']) : null,
        ultimaQuedaEmProva: health.lastOutage ? pick(health.lastOutage, ['from', 'to', 'durationMs', 'reason', 'compensated']) : null,
        sessoesRetomadas: pick(health.sessionsRestored, ['students', 'admins', 'dropped']),
        consultaAoBanco: health.database || null,
    };
}

function liveDatabase() {
    const db = require('../database.js');
    const status = db.storageStatus();
    const error = status.lastWriteError;
    return {
        banco: {
            arquivoMb: megabytes(status.databaseBytes),
            walMb: megabytes(status.walBytes),
            livreParaCompactarMb: status.freeBytes === null ? null : megabytes(status.freeBytes),
            modoDiario: status.journalMode || null,
            sincronizacao: status.synchronous ?? null,
            gravacao: {
                ultimaCompleta: status.lastFullSaveAt || null,
                ultimoCiclo: status.lastCycle ? pick(status.lastCycle, ['at', 'ms']) : null,
                p95Ms: status.commitP95Ms ?? null,
                falhasSeguidas: Number(status.consecutiveFailures) || 0,
                ultimoErro: error ? pick(error, ['code', 'at']) : null,
                gravacoesDesdeOBoot: Number(status.savesSinceBoot) || 0,
            },
            pastaSincronizada: status.inSyncedFolder === true ? (status.syncedFolderProvider || 'sim') : null,
            teclasDaProva: Number(status.keystrokes) || 0,
        },
        // Só números, coleção por coleção (contrato C-G6-2: coleção nova entra sozinha).
        contagens: Object.fromEntries(Object.entries(status.rows || {}).map(([name, count]) => [name, Number(count) || 0])),
    };
}

function liveSettings() {
    const settingsUtil = require('./settings.js');
    return {
        configuracoes: allowedSettings(settingsUtil.getSettings()),
        instalacao: settingsUtil.installSettings(),
    };
}

function liveRequestLog() {
    const status = requestLog.status();
    return {
        ligado: status.ligado,
        desligadoAte: status.desligadoAte,
        falhasSeguidas: status.falhasSeguidas,
        semRegistro: status.semRegistro,
        hoje: status.hoje ? { bytes: status.hoje.bytes, noTeto: status.hoje.noTeto, parado: status.hoje.parado } : null,
    };
}

function liveExams(provas) {
    const list = Array.isArray(provas) ? provas : [];
    const situacoes = {};
    list.forEach(item => { const key = String((item && item.situacao) || 'desconhecida'); situacoes[key] = (situacoes[key] || 0) + 1; });
    return { emAndamento: list.length, situacoes };
}

// Servidor desligado: o que os arquivos de runtime/ dizem da última vez que ele esteve no ar.
function serverFromFiles(dataDir) {
    const runtimeDir = path.join(dataDir, 'runtime');
    return {
        situacao: 'desligado',
        ligado: false,
        ultimoRegistro: pick(readJson(path.join(runtimeDir, 'servidor.json')), ['pid', 'porta', 'versao', 'iniciadoEm']),
        saidaDoSupervisor: pick(readJson(path.join(runtimeDir, 'supervisor-saida.json')), ['codigo', 'em']),
        ultimaFalha: readLastCrash({ file: crashLogIn(dataDir) }),
    };
}

// O resumo (objeto) já mascarado. live: { about, health, provas, alunosConectados, porta } das
// rotas (servidor no ar); null: só o que está em arquivo.
async function buildSummary({ live = null, now = new Date(), dataDir = runtimePaths.DATA_DIR } = {}) {
    const { version } = require('../../package.json');
    const about = (live && live.about) || {};
    const summary = {
        formato: FORMAT,
        tipo: 'iclass-diagnostico',
        geradoEm: isoOf(now),
        servidorLigado: Boolean(live),
        instalacao: { codigo: null, id: null, criadaEm: null, licencaAceita: null, modo: require('./buildIntegrity.js').buildMode(), pacote: packageInstall() },
        versao: {
            app: about.versao || version,
            build: buildOf(),
            node: process.version,
            esquema: about.esquema ? { ...pick(about.esquema, ['aplicadas', 'pendentes', 'desconhecidas']), ultima: pick(about.esquema.ultima, ['id', 'nome', 'em']) } : null,
            ultimaAtualizacao: about.ultimaAtualizacao ? pick(about.ultimaAtualizacao, ['de', 'para', 'em', 'semBackup', 'instalacaoNova', 'migracoes']) : null,
        },
        computador: computerInfo(),
        modoDeTeste: process.env.TEST_MODE === '1',
        pastas: folderInfo(),
        disco: await diskOf(dataDir),
    };
    if (live) {
        const settings = liveSettings();
        const install = settings.instalacao || {};
        Object.assign(summary.instalacao, {
            codigo: shortInstallCode(install.id),
            id: install.id || null,
            criadaEm: isoOf(install.criadaEm),
            licencaAceita: install.licencaAceita === true,
        });
        summary.servidor = liveServer(live);
        Object.assign(summary, liveDatabase());
        summary.backup = backupFromStatus((() => { try { return require('./backup.js').backupStatus(); } catch (error) { return null; } })());
        summary.provas = liveExams(live.provas);
        summary.alunosConectados = Number(live.alunosConectados) || 0;
        summary.configuracoes = settings.configuracoes;
        summary.registroDePedidos = liveRequestLog();
    } else {
        summary.servidor = serverFromFiles(dataDir);
        summary.backup = backupFromStateFile(dataDir);
    }
    return maskDeep(summary);
}

// ------------------------------------------------------------------ pacote
function zipFileName(summary, now = new Date()) {
    const code = (summary && summary.instalacao && summary.instalacao.codigo) || 'sem-codigo';
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}`;
    return `diagnostico-iclass-${String(code).replace(/[^A-Za-z0-9-]/g, '')}-${stamp}.zip`;
}

function tailState(item, tail) {
    if (tail.error) return `${item.title}: o arquivo não pôde ser lido (${tail.error})`;
    if (!tail.exists) return `${item.title}: o arquivo não existe nesta pasta de dados`;
    return tail.cut ? `fim de ${item.title} (os últimos ${sizeText(Buffer.byteLength(tail.text))} de ${sizeText(tail.size)})` : `${item.title}, inteiro`;
}

function tailEntry(item, tail) {
    const header = `# IClass: ${tailState(item, tail)}.`
        + ' E-mails trocados por [e-mail] e endereços IP só com o começo (192.168.0.x).\n';
    return header + maskText(tail.text);
}

// O pacote inteiro (sem gravar nada): { resumo, rotasMaisLentas, arquivos, entradas, nome }.
async function buildPackage({ live = null, now = new Date(), dataDir = runtimePaths.DATA_DIR } = {}) {
    // O que está na fila do registro de pedidos vai para o arquivo antes da leitura.
    if (live) await requestLog.flush().catch(() => {});
    const summary = await buildSummary({ live, now, dataDir });
    const files = logFiles(dataDir, now);
    const today = files.find(item => item.entry === 'pedidos-hoje.txt');
    const rotasMaisLentas = await slowestRoutes(today.file);
    const entries = [];
    const arquivos = [];
    for (const item of files) {
        const tail = await readTail(item.file, item.max);
        const content = tailEntry(item, tail);
        entries.push({ name: item.entry, content });
        arquivos.push({ nome: item.entry, titulo: item.title, existe: tail.exists, bytes: tail.size, bytesIncluidos: Buffer.byteLength(tail.text), cortado: tail.cut, erro: tail.error });
    }
    const resumo = { ...summary, rotasMaisLentas, arquivos };
    const text = summaryText(summary, { completo: true, rotasMaisLentas, arquivos });
    entries.unshift(
        { name: 'resumo.json', content: `${JSON.stringify(resumo, null, 2)}\n` },
        { name: 'resumo.txt', content: `﻿${text}` },
    );
    return { resumo, rotasMaisLentas, arquivos, entradas: entries, nome: zipFileName(summary, now) };
}

// Grava o ZIP do pacote em output (arquivo ou outro Writable). Resolve quando o último byte
// saiu (no arquivo, depois de fechado: no Windows o launcher pode mover ou abrir em seguida);
// rejeita se o archiver falhar ou a saída fechar antes do fim.
function writeZip(output, pacote) {
    const archiver = require('archiver');
    const waitClose = output instanceof fs.WriteStream;
    return new Promise((resolve, reject) => {
        const archive = archiver('zip', { zlib: { level: 6 } });
        let settled = false;
        const fail = error => {
            if (settled) return;
            settled = true;
            archive.abort();
            reject(error);
        };
        const done = () => { if (!settled) { settled = true; resolve(); } };
        archive.on('warning', fail);
        archive.on('error', fail);
        output.once('error', fail);
        output.once('finish', () => { if (!waitClose) done(); });
        output.once('close', () => {
            if (output.writableFinished) return done();
            return fail(Object.assign(new Error('A saída do pacote de diagnóstico foi fechada antes do fim.'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }));
        });
        archive.pipe(output);
        const date = new Date();
        pacote.entradas.forEach(entry => archive.append(entry.content, { name: entry.name, date }));
        archive.finalize().catch(fail);
    });
}

// O ZIP na memória (a rota manda o arquivo direto, sem guardar; tem no máximo uns 2 MB).
async function zipBuffer(pacote) {
    const { Writable } = require('stream');
    const chunks = [];
    const sink = new Writable({ write(chunk, encoding, callback) { chunks.push(chunk); callback(); } });
    await writeZip(sink, pacote);
    return Buffer.concat(chunks);
}

module.exports = {
    DIAGNOSTIC_SETTINGS_ALLOWLIST,
    allowedSettings,
    buildPackage,
    buildSummary,
    maskText,
    readTail,
    routeOf,
    shortInstallCode,
    slowestRoutes,
    summaryText,
    writeZip,
    zipBuffer,
    zipFileName,
};
