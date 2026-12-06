// Versões das apostilas (fase 4, AG10 / G3-S8a, FUN-19; contrato C-G3-7).
//
// - A cada edição, o texto anterior da apostila (ou da avaliação, em JSON) vai para
//   data/backups/<chave>_<carimbo>.(md|json).bak (saveEditBackup, que substitui o
//   makeBackup de routes/adminContent.js na G3-S8b; até a divisão do admin.js, F1b, ele
//   morava no admin.js). O formato do nome não muda: o carimbo é o mesmo
//   de backupStore.js (ISO com ":" e "." trocados por "-") e a retenção continua a do
//   pruneEditBackups (as 30 mais recentes de cada chave).
// - Só as apostilas (.md.bak) têm lista, leitura e restauração (D12). Avaliações e
//   gabaritos ficam de fora em qualquer grafia (isRestrictedContentKey, a mesma regra do
//   GET /:key.md): o PUT do material grava .md.bak de 'Avaliacao_*', mas ler ou restaurar
//   esse texto mostraria o gabarito e mexeria em prova já aplicada. A lista pega só a chave
//   exata: 'Apostila_FUTEC_1' não pega os .bak de 'Apostila_FUTEC_1_JOYA' (a cópia de uma
//   turma), porque o resto do nome precisa ser exatamente "_<carimbo>.md.bak".
// - O .bak novo é sempre o mais novo da sua chave: o carimbo é o de agora ou, se já houver
//   .bak com carimbo à frente do relógio (relógio que estava adiantado e foi corrigido),
//   1 ms depois do mais novo. Sem isso a retenção das 30 apagaria na hora o .bak que acabou
//   de ser gravado, e a restauração não daria para desfazer.
// - Restaurar é uma edição normal: grava antes o .bak do texto atual (então dá para
//   desfazer a restauração) e depois escreve a versão escolhida sem tokens de sessão nos
//   links de arquivo (stripFileAccessTokens, como o PUT da apostila). Ler uma versão passa
//   pela mesma limpeza: um .bak de antes do UXA-X2 pode ter ?access=<sessão> nos links, e
//   quem abre a versão não pode ver a sessão de outro instrutor.
// - A versão só é achada pelo nome exato do arquivo (mesma grafia da lista): no Windows o
//   disco não diferencia maiúsculas, mas 'apostila_x' não abre as versões de 'Apostila_X'.
// - Recusas saem como Error com status (400 chave ou versão inválida, 404 versão ou
//   apostila que não existe), para a rota responder com sendRouteError.
//
// Pastas: as de runtimePaths, lidas a cada chamada; os testes passam backupsDir e
// contentDir. Este módulo só carrega database.js (por contentAccess.js e contentMedia.js)
// quando é chamado para listar, ler ou restaurar, nunca ao ser importado.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const runtimePaths = require('../runtimePaths.js');
const { assertInside } = require('./safePath.js');
const { EDIT_BACKUPS_KEPT, pruneEditBackups } = require('./backupStore.js');

// Mesmo carimbo de backupStore.js (copiado, sem editar aquele arquivo).
const STAMP_SOURCE = '\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z';
const STAMP = new RegExp(`^${STAMP_SOURCE}$`);
// Chave de apostila: a mesma regra do PUT /api/admin/material/:key e de SAFE_CONTENT_KEY.
const MATERIAL_KEY = /^[a-zA-Z0-9_-]+$/;
// Teto da chave pelo nome do .bak, não por um número arbitrário: '<chave>_<carimbo><ext>.bak'
// precisa caber nos 255 bytes de um nome de arquivo (24 do carimbo, 1 do '_', 7 de '.md.bak'
// ou 9 de '.json.bak'). Assim toda chave que o makeBackup antigo conseguia gravar continua
// valendo: até 223 bytes na apostila e 221 na avaliação (as cópias de turma,
// '<chave>__turma_<sufixo>', passam de 200).
function keyMaxBytes(ext) {
    return 255 - 1 - 24 - `${ext}.bak`.length;
}
const KEY_MAX_BYTES = keyMaxBytes('.md');
const JSON_KEY_MAX_BYTES = keyMaxBytes('.json');
// Nomes que nunca viram chave (defesa extra para quem usar a chave num objeto).
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Caracteres que não podem estar num nome de arquivo (Windows incluído).
const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\x00-\x1f]/;
// Quantas versões a lista mostra: as mesmas que a retenção guarda.
const MAX_VERSIONS = EDIT_BACKUPS_KEPT;
// Tentativas de carimbo livre quando duas gravações caem no mesmo milissegundo.
const STAMP_ATTEMPTS = 1000;

function refusal(message, status, code) {
    return Object.assign(new Error(message), { status, code });
}

function backupsDirOf(options) {
    return (options && options.backupsDir) || runtimePaths.BACKUPS_DIR;
}

function contentDirOf(options) {
    return (options && options.contentDir) || runtimePaths.CONTENT_DIR;
}

// --- carimbo ---------------------------------------------------------------------------

function stampOf(ms) {
    return new Date(ms).toISOString().replace(/[:.]/g, '-');
}

function stampToMs(stamp) {
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/.exec(String(stamp || ''));
    if (!match) return null;
    const ms = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`);
    return Number.isFinite(ms) ? ms : null;
}

// Carimbo de uma data que existe: o Date.parse aceita 2026-02-30 (vira 2 de março), então
// o carimbo precisa voltar igual quando refeito a partir dos milissegundos.
function isVersionId(id) {
    if (typeof id !== 'string' || !STAMP.test(id)) return false;
    const ms = stampToMs(id);
    return ms !== null && stampOf(ms) === id;
}

// --- chaves ----------------------------------------------------------------------------

// Avaliação ou gabarito (Avaliacao_*, Gabarito_*, em qualquer grafia): a regra é a de
// contentAccess.js, carregado só aqui porque ele carrega database.js.
function isRestrictedKey(key) {
    return require('./contentAccess.js').isRestrictedContentKey(key);
}

// Chave de apostila com versões (string). Recusa com status 400 a chave inválida e a de
// avaliação ou gabarito (D12: versões só das apostilas).
function assertMaterialKey(key) {
    const value = typeof key === 'string' ? key : '';
    if (!value || value.length > KEY_MAX_BYTES || !MATERIAL_KEY.test(value) || RESERVED_KEYS.has(value)) {
        throw refusal('Chave de material inválida.', 400, 'INVALID_KEY');
    }
    if (isRestrictedKey(value)) {
        throw refusal('Avaliações e gabaritos não têm versões por aqui: só as apostilas.', 400, 'RESTRICTED_KEY');
    }
    return value;
}

// Chave do .bak de uma edição (apostila ou avaliação): vira parte do nome do arquivo, então
// não pode ter separador de pasta, caractere proibido no Windows nem ser "." ou "..". O
// teto depende da extensão ('.md' ou '.json').
function assertBackupKey(key, ext) {
    const value = typeof key === 'string' ? key : '';
    if (!value || Buffer.byteLength(value, 'utf8') > keyMaxBytes(ext) || value === '.' || value === '..' || UNSAFE_FILE_CHARS.test(value) || RESERVED_KEYS.has(value)) {
        throw refusal('Chave de material inválida.', 400, 'INVALID_KEY');
    }
    return value;
}

function assertVersionId(id) {
    if (!isVersionId(id)) throw refusal('Versão inválida.', 400, 'INVALID_VERSION');
    return id;
}

function versionFileName(key, id) {
    return `${key}_${id}.md.bak`;
}

// Caminho de um nome dentro da pasta, sem mexer no nome (o resolveInside apara espaços do
// começo, e o makeBackup antigo gravava a chave como veio, por path.join).
function fileInside(dir, name) {
    return assertInside(dir, path.join(dir, name));
}

// --- gravar o .bak de uma edição --------------------------------------------------------

// Maior carimbo (em ms) entre os .bak da chave exata com esta extensão, ou null. Os nomes
// são os mesmos que a retenção agrupa ('<chave>_<carimbo><ext>.bak').
function newestStampMs(dir, key, ext) {
    const prefix = `${key}_`;
    const suffix = `${ext}.bak`;
    let newest = null;
    readNames(dir).forEach(name => {
        if (!name.startsWith(prefix) || !name.endsWith(suffix)) return;
        const id = name.slice(prefix.length, name.length - suffix.length);
        if (!isVersionId(id)) return;
        const ms = stampToMs(id);
        if (newest === null || ms > newest) newest = ms;
    });
    return newest;
}

// Cria o arquivo com um carimbo que ainda não existe ('wx': nunca sobrescreve outro .bak),
// nunca anterior ao mais novo da chave (ver o começo do arquivo). Duas gravações no mesmo
// milissegundo ganham carimbos seguidos (+1 ms), sem perder a primeira. Devolve
// { id, nome, arquivo }.
function writeUniqueBackup(dir, key, ext, content, nowMs) {
    let ms = Number.isFinite(nowMs) ? Math.floor(nowMs) : Date.now();
    const newest = newestStampMs(dir, key, ext);
    if (newest !== null && newest >= ms) ms = newest + 1;
    for (let attempt = 0; attempt < STAMP_ATTEMPTS; attempt += 1, ms += 1) {
        const id = stampOf(ms);
        const nome = `${key}_${id}${ext}.bak`;
        const arquivo = fileInside(dir, nome);
        let fd;
        try {
            fd = fs.openSync(arquivo, 'wx');
        } catch (error) {
            if (error && error.code === 'EEXIST') continue;
            throw error;
        }
        try {
            fs.writeFileSync(fd, content, 'utf8');
        } catch (error) {
            try { fs.closeSync(fd); } catch (closeError) { /* já fechado */ }
            fd = null;
            fs.rmSync(arquivo, { force: true });
            throw error;
        } finally {
            if (fd !== null && fd !== undefined) fs.closeSync(fd);
        }
        return { id, nome, arquivo };
    }
    throw refusal('Não foi possível gravar a cópia da versão anterior.', 500, 'BACKUP_STAMP_EXHAUSTED');
}

// Guarda o texto anterior de uma apostila (isJson false, .md.bak) ou avaliação (isJson
// true, .json.bak) e aplica a retenção das 30 mais recentes por chave. O terceiro
// parâmetro aceita o booleano do antigo makeBackup(key, content, isJson) ou
// { isJson, backupsDir, now }. Devolve { id, nome, arquivo, tamanho }. Se a retenção
// tirar o .bak recém-gravado (só com nomes fora do padrão na pasta), recusa com 500: quem
// chama não pode seguir achando que o texto anterior ficou guardado.
function saveEditBackup(key, content, options = {}) {
    const opts = typeof options === 'boolean' ? { isJson: options } : (options || {});
    const ext = opts.isJson ? '.json' : '.md';
    const safeKey = assertBackupKey(key, ext);
    const dir = backupsDirOf(opts);
    fs.mkdirSync(dir, { recursive: true });
    const text = typeof content === 'string' ? content : String(content === undefined || content === null ? '' : content);
    const saved = writeUniqueBackup(dir, safeKey, ext, text, opts.now);
    // Um erro da retenção não derruba a gravação: o .bak novo já está no disco.
    try { pruneEditBackups(dir); } catch (error) { /* fica para a próxima gravação */ }
    if (!fs.existsSync(saved.arquivo)) {
        throw refusal('Não foi possível guardar a cópia da versão anterior.', 500, 'BACKUP_NOT_KEPT');
    }
    return { ...saved, tamanho: Buffer.byteLength(text, 'utf8') };
}

// --- lista e leitura -------------------------------------------------------------------

function readNames(dir) {
    try { return fs.readdirSync(dir); } catch (error) { return []; }
}

// Arquivo comum (não pasta nem atalho) dentro da pasta de backups, ou null.
function regularFile(dir, name) {
    let file;
    try { file = fileInside(dir, name); } catch (error) { return null; }
    try {
        const stat = fs.lstatSync(file);
        return stat.isFile() ? { file, stat } : null;
    } catch (error) {
        return null;
    }
}

// Versões guardadas de uma apostila, a mais nova primeiro, no máximo `limit` (30):
// [{ id: '<carimbo>', criadoEm: ms, tamanho: bytes }]. Só a chave exata.
function listVersions(key, options = {}) {
    const safeKey = assertMaterialKey(key);
    const dir = backupsDirOf(options);
    const limit = Math.max(1, Math.min(MAX_VERSIONS, Math.floor(Number(options.limit)) || MAX_VERSIONS));
    const prefix = `${safeKey}_`;
    const suffix = '.md.bak';
    const versions = [];
    readNames(dir).forEach(name => {
        if (!name.startsWith(prefix) || !name.endsWith(suffix)) return;
        const id = name.slice(prefix.length, name.length - suffix.length);
        if (!isVersionId(id)) return;
        const found = regularFile(dir, name);
        if (!found) return;
        versions.push({ id, criadoEm: stampToMs(id), tamanho: found.stat.size });
    });
    versions.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return versions.slice(0, limit);
}

function findVersionFile(key, id, options) {
    const safeKey = assertMaterialKey(key);
    const safeId = assertVersionId(id);
    const dir = backupsDirOf(options);
    const name = versionFileName(safeKey, safeId);
    // Nome exato na pasta: num disco que não diferencia maiúsculas (Windows), o lstat acharia
    // o .bak de outra grafia da chave, que a lista não mostra.
    const found = readNames(dir).includes(name) ? regularFile(dir, name) : null;
    if (!found) throw refusal('Versão não encontrada.', 404, 'VERSION_NOT_FOUND');
    return { key: safeKey, id: safeId, ...found };
}

// --- limpeza dos links -----------------------------------------------------------------

function defaultSanitize(ownHosts) {
    // Carregado só aqui: contentMedia.js depende de database.js (sessões vivas do instrutor).
    const { stripFileAccessTokens } = require('./contentMedia.js');
    return text => stripFileAccessTokens(text, { ownHosts });
}

// Aplica o `sanitize` das opções (padrão stripFileAccessTokens com options.ownHosts). Um
// sanitize que não devolve texto é erro do programa: recusa antes de gravar qualquer coisa,
// em vez de escrever "undefined" na apostila.
function sanitizeText(text, options) {
    const sanitize = typeof options.sanitize === 'function' ? options.sanitize : defaultSanitize(options.ownHosts || []);
    const cleaned = sanitize(text);
    if (typeof cleaned !== 'string') throw refusal('Falha ao limpar os links da versão.', 500, 'SANITIZE_FAILED');
    return cleaned;
}

// Texto de uma versão: { id, criadoEm, tamanho, markdown }. O markdown vem sem o BOM do
// começo e sem a sessão do instrutor nos links de arquivo (mesma limpeza da restauração;
// opções ownHosts e sanitize como em restoreVersion). tamanho é o do arquivo guardado,
// igual ao da lista.
function readVersion(key, id, options = {}) {
    const found = findVersionFile(key, id, options);
    const raw = fs.readFileSync(found.file, 'utf8');
    return {
        id: found.id,
        criadoEm: stampToMs(found.id),
        tamanho: found.stat.size,
        markdown: sanitizeText(raw.replace(/^\uFEFF+/, ''), options),
    };
}

// --- restaurar -------------------------------------------------------------------------

// Grava o texto num .tmp ao lado e troca pelo nome final: uma queda no meio não deixa a
// apostila cortada. Se a troca for recusada (arquivo aberto por outro programa no
// Windows), grava direto, como o PUT da apostila sempre fez.
function writeContentFile(filePath, text) {
    const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
        fs.writeFileSync(temporary, text, 'utf8');
        fs.renameSync(temporary, filePath);
    } catch (error) {
        fs.rmSync(temporary, { force: true });
        if (error && ['EPERM', 'EACCES', 'EBUSY', 'EXDEV'].includes(error.code)) {
            fs.writeFileSync(filePath, text, 'utf8');
            return;
        }
        throw error;
    }
}

// Restaura a versão `id` da apostila `key`: lê a versão, grava o .bak do texto atual e
// escreve a versão no content/<chave>.md. Opções: ownHosts (Host do pedido, para os links
// com o nome do próprio servidor), sanitize (texto => texto; padrão stripFileAccessTokens),
// allowMissingCurrent (restaurar quando o .md atual sumiu; padrão false = 404),
// backupsDir, contentDir, now.
// Devolve { success, key, restaurada, backupDaAtual, antes: { carimbo, tamanho }, depois:
// { carimbo, tamanho } } (o que a auditoria content_material_restored registra, D12):
// antes.carimbo é o do .bak que guardou o texto atual (= backupDaAtual) e depois.carimbo o
// da versão restaurada. backupDaAtual e antes.carimbo são null só quando não havia texto
// atual.
function restoreVersion(key, id, options = {}) {
    const found = findVersionFile(key, id, options);
    const contentDir = contentDirOf(options);
    const filePath = fileInside(contentDir, `${found.key}.md`);
    // Lida antes do .bak da atual: a retenção desse .bak pode tirar justamente a versão
    // mais antiga, que é a que está sendo restaurada.
    const versionText = fs.readFileSync(found.file, 'utf8');

    let currentText = null;
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) throw refusal('A apostila não pode ser restaurada: o caminho não é um arquivo.', 400, 'NOT_A_FILE');
        currentText = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
        if (!options.allowMissingCurrent) throw refusal('Apostila não encontrada.', 404, 'MATERIAL_NOT_FOUND');
    }

    const restoredText = sanitizeText(versionText, options);

    let backupDaAtual = null;
    if (currentText !== null) {
        backupDaAtual = saveEditBackup(found.key, currentText, { backupsDir: backupsDirOf(options), now: options.now }).id;
    }
    fs.mkdirSync(contentDir, { recursive: true });
    writeContentFile(filePath, restoredText);

    return {
        success: true,
        key: found.key,
        restaurada: found.id,
        backupDaAtual,
        antes: { carimbo: backupDaAtual, tamanho: currentText === null ? 0 : Buffer.byteLength(currentText, 'utf8') },
        depois: { carimbo: found.id, tamanho: Buffer.byteLength(restoredText, 'utf8') },
    };
}

module.exports = {
    JSON_KEY_MAX_BYTES,
    KEY_MAX_BYTES,
    MAX_VERSIONS,
    assertMaterialKey,
    isVersionId,
    listVersions,
    readVersion,
    restoreVersion,
    saveEditBackup,
    stampToMs,
};
