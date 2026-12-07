// Demonstração separada da produção (fase 4, D0b; achado da thread "Permitir cursos online
// fora da sala", 06/12). O modo demonstração (TEST_MODE=1: senhas "teste", /api/test/seed,
// login rápido) roda no mesmo computador que o IClass de verdade, e a opção [6] do
// ligarIclassV3.bat até usa a mesma porta. Duas travas:
// - em TEST_MODE, o servidor não liga sem uma pasta de dados própria (ICLASS_DATA_DIR) ou
//   com qualquer uma das três pastas (dados, conteúdo, cursos arquivados) igual, dentro ou
//   em volta de uma pasta de verdade: as do iclass-pastas.json do pacote ou, sem ele, as
//   padrão da instalação pelo git (data, content e cursos_arquivados na pasta do
//   programa). Sai com o código 2 antes de abrir a porta e de ler o banco, sem criar nem
//   escrever nada na pasta de verdade (nem o crash.log). Quem confere: a primeira linha do
//   server.js (guardDemoLoad, antes do database.js, que cria a pasta e abre o banco ao ser
//   carregado), o startServer (guardDemoBoot), o supervisor (antes do log, do pid e da
//   saída dele), a redefinição de senha (a primeira linha do reset-admin-password.js) e a
//   backup-cli, também nos modos internos (utils/backupCliFolders.js, que sai com o 1 dela);
// - com a demonstração ligada, o destino externo do backup fica preso a
//   <ICLASS_DATA_DIR>/destino-externo-demonstracao: um destino gravado no banco fora dessa
//   pasta (um banco de verdade copiado para a demonstração) é ignorado em todo lugar
//   (settings.backupSettings), a tela só aceita pasta dentro dela (backupStore.
//   checkDestination, antes de olhar a pasta pedida), um atalho dentro dela que leva para
//   fora (IClass-<computador> trocada por um atalho para o pendrive) faz o destino não
//   valer, e a sugestão é ela, nunca o backup_path.txt do launcher (backupStore.
//   launcherPathSuggestion). O backup local, as pastas de trabalho da restauração e a
//   limpeza já ficam nas pastas da demonstração (runtimePaths), então nada do que a
//   demonstração faz lê ou altera os dados, o pendrive ou os backups de verdade.
// A trava do destino liga junto com o boot (guardDemoBoot): vale para todo servidor de
// verdade em TEST_MODE (a demonstração do launcher e do .bat, a e2e, o start-demo das
// conferências e os testes que sobem o servidor) e para a backup-cli em TEST_MODE. Os
// testes que só montam o createApp em TEST_MODE continuam com a regra de produção do
// destino externo (pendrive de mentira numa pasta temporária), que é o que eles conferem;
// deles, só a pasta de dados é conferida ao carregar o server.js.
const fs = require('fs');
const path = require('path');
const runtimePaths = require('../runtimePaths.js');

// EXIT_CODES.CONFIG de utils/serverLifecycle.js (não carregado aqui: este módulo roda antes
// de o server.js carregar o banco).
const EXIT_CONFIG = 2;
const DEMO_DESTINATION_FOLDER = 'destino-externo-demonstracao';
const FOLDER_KEYS = Object.freeze(['DATA_DIR', 'CONTENT_DIR', 'ARCHIVE_DIR']);
const FOLDER_LABELS = Object.freeze({
    DATA_DIR: { nome: 'dados', variavel: 'ICLASS_DATA_DIR' },
    CONTENT_DIR: { nome: 'conteúdo', variavel: 'ICLASS_CONTENT_DIR' },
    ARCHIVE_DIR: { nome: 'cursos arquivados', variavel: 'ICLASS_ARCHIVE_DIR' },
});

function isDemoMode(env = process.env) {
    return !!env && env.TEST_MODE === '1';
}

// Caminho para comparar: o real (atalho, junção e link simbólico resolvidos) da parte que
// já existe, mais o resto do caminho; no Windows, sem diferença de maiúsculas.
function comparablePath(value, platform = process.platform) {
    let current = path.resolve(String(value || ''));
    const rest = [];
    for (;;) {
        try {
            current = fs.realpathSync.native(current);
            break;
        } catch (e) {
            const parent = path.dirname(current);
            if (parent === current) break;
            rest.unshift(path.basename(current));
            current = parent;
        }
    }
    const full = rest.length ? path.join(current, ...rest) : current;
    return platform === 'win32' ? full.toLowerCase() : full;
}

// child é parent ou fica dentro dele (os dois já comparáveis).
function isInside(child, parent) {
    const relative = path.relative(parent, child);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

// As pastas de verdade desta instalação: o iclass-pastas.json da pasta do programa ou as
// padrão, sem as variáveis ICLASS_* (que são as da demonstração).
function productionFolders({ projectRoot = runtimePaths.PROJECT_ROOT } = {}) {
    return runtimePaths.resolveRuntimeFolders({ projectRoot, env: {} });
}

// As pastas que este processo usa (runtimePaths), com a origem de cada uma.
function currentFolders() {
    return {
        DATA_DIR: runtimePaths.DATA_DIR,
        CONTENT_DIR: runtimePaths.CONTENT_DIR,
        ARCHIVE_DIR: runtimePaths.ARCHIVE_DIR,
        origem: runtimePaths.FOLDERS_SOURCE,
    };
}

// Motivo (texto para o console) para não ligar a demonstração, ou null. Fora do TEST_MODE,
// sempre null. keys: quais pastas da demonstração conferir (todas, ou só a de dados no
// carregamento do server.js).
function demoBootRefusal({ env = process.env, projectRoot = runtimePaths.PROJECT_ROOT, folders = currentFolders(), platform = process.platform, keys = FOLDER_KEYS } = {}) {
    if (!isDemoMode(env)) return null;
    const real = productionFolders({ projectRoot });
    const origem = (folders && folders.origem) || {};
    if (origem.DATA_DIR !== 'variavel') {
        return `⛔ O modo demonstração (TEST_MODE=1) só liga com uma pasta de dados própria, informada em ICLASS_DATA_DIR. Sem ela, a demonstração abriria os dados de verdade da escola (${real.DATA_DIR}). Nada foi alterado. Ligue a demonstração pelo menu do IClass, que prepara as pastas dela.`;
    }
    for (const key of keys) {
        const demo = comparablePath(folders[key], platform);
        for (const realKey of FOLDER_KEYS) {
            const truth = comparablePath(real[realKey], platform);
            const inside = isInside(demo, truth);
            if (!inside && !isInside(truth, demo)) continue;
            const relation = demo === truth ? 'é a própria' : (inside ? 'fica dentro da' : 'contém a');
            return `⛔ O modo demonstração (TEST_MODE=1) não liga sobre os dados de verdade da escola: a pasta de ${FOLDER_LABELS[key].nome} da demonstração (${folders[key]}) ${relation} pasta de ${FOLDER_LABELS[realKey].nome} de verdade (${real[realKey]}). Nada foi alterado. Use pastas só da demonstração (${FOLDER_LABELS[key].variavel}).`;
        }
    }
    return null;
}

// Pasta de dados da demonstração ligada por este processo (guardDemoBoot), ou null.
let confinedDataDir = null;

// Conferência do boot. Fora do TEST_MODE não faz nada. Em TEST_MODE: com motivo, escreve no
// console e sai com o código 2 (exit); sem motivo, liga a trava do destino externo e diz
// no console onde ficam os dados da demonstração. Chamar de novo não repete nada.
function guardDemoBoot({ env = process.env, projectRoot = runtimePaths.PROJECT_ROOT, folders = currentFolders(), exit = code => process.exit(code), log = console } = {}) {
    if (!isDemoMode(env) || confinedDataDir) return true;
    const refusal = demoBootRefusal({ env, projectRoot, folders });
    if (refusal) {
        log.error(refusal);
        exit(EXIT_CONFIG);
        return false;
    }
    confinedDataDir = path.resolve(folders.DATA_DIR);
    log.log(`🧪 Modo demonstração: dados em ${folders.DATA_DIR}. Backup, destino externo e restauração ficam nas pastas da demonstração; os dados e os backups de verdade não são lidos nem alterados.`);
    return true;
}

// Conferência ao carregar o server.js (a primeira linha dele, antes do database.js, que cria
// a pasta de dados e abre o banco ao ser carregado). Como "node backend/server.js" (o .bat,
// o supervisor do launcher, o start-demo), é a conferência do boot inteira. Carregado por
// outro (a e2e e os testes que chamam o startServer ou montam o createApp), só a pasta de
// dados: em TEST_MODE, sem ICLASS_DATA_DIR ou com ela na pasta de verdade, sai com o código
// 2 antes de o banco de verdade ser criado ou aberto; a trava do destino não liga aqui (o
// startServer confere o resto e liga).
function guardDemoLoad({ main = false, env = process.env, projectRoot = runtimePaths.PROJECT_ROOT, folders = currentFolders(), exit = code => process.exit(code), log = console } = {}) {
    if (main) return guardDemoBoot({ env, projectRoot, folders, exit, log });
    const refusal = demoBootRefusal({ env, projectRoot, folders, keys: ['DATA_DIR'] });
    if (!refusal) return true;
    log.error(refusal);
    exit(EXIT_CONFIG);
    return false;
}

function demoConfined() {
    return confinedDataDir !== null;
}

// <pasta de dados da demonstração>/destino-externo-demonstracao, ou null fora dela.
function demoDestinationRoot() {
    return confinedDataDir ? path.join(confinedDataDir, DEMO_DESTINATION_FOLDER) : null;
}

// O caminho (absoluto) fica na pasta de destino da demonstração (ou é ela), pelo caminho
// real: um atalho que leva para fora dela (ou ela mesma trocada por um atalho para fora da
// pasta de dados da demonstração) não vale.
function insideDemoDestination(target) {
    const root = demoDestinationRoot();
    const value = typeof target === 'string' ? target.trim() : '';
    if (!root || !value || !path.isAbsolute(value)) return false;
    const realRoot = comparablePath(root);
    if (!isInside(realRoot, comparablePath(confinedDataDir))) return false;
    return isInside(comparablePath(value), realRoot);
}

// Atalho (link simbólico ou junção) dentro do destino escolhido que leva para fora dele: a
// gravação, a retenção, a limpeza e o espelho das entregas acontecem em
// <destino>/IClass-<computador>/..., e um atalho ali (IClass-<computador> ou uma pasta do
// espelho trocada por um atalho para o pendrive) levaria tudo isso para fora da pasta da
// demonstração. Confere a árvore toda a cada uso (na demonstração ela é pequena: os
// backups dela e o espelho das entregas de mentira); passou de LINK_SCAN_MAX_ENTRIES, não
// vale. Um atalho cujo caminho real fica dentro da pasta não leva para fora e vale (no
// Windows, a listagem de pastas também marca como atalho outros pontos de nova análise,
// como um arquivo do OneDrive guardado só na nuvem). Pasta que ainda não existe: nada
// dentro dela (o IClass a cria como pasta de verdade).
const LINK_SCAN_MAX_ENTRIES = 5000;

function linkFree(dir, platform = process.platform) {
    let stat;
    try { stat = fs.lstatSync(dir); } catch (e) { return true; }
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    const root = comparablePath(dir, platform);
    let seen = 0;
    const walk = current => {
        let entries;
        try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch (e) { return false; }
        for (const entry of entries) {
            seen += 1;
            if (seen > LINK_SCAN_MAX_ENTRIES) return false;
            const full = path.join(current, entry.name);
            if (entry.isSymbolicLink()) {
                let real;
                try { real = fs.realpathSync.native(full); } catch (e) { return false; }
                if (!isInside(comparablePath(real, platform), root)) return false;
            } else if (entry.isDirectory() && !walk(full)) {
                return false;
            }
        }
        return true;
    };
    return walk(dir);
}

// Destino que serve à demonstração: dentro da pasta de destino dela pelo caminho real e
// sem atalho dentro dele que leve para fora.
function usableDemoDestination(target) {
    return insideDemoDestination(target) && linkFree(path.resolve(target.trim()));
}

// Destino externo que vale: fora da demonstração, o que veio; na demonstração, só um
// dentro da pasta de destino dela e sem atalho para fora ('' no resto: o destino gravado é
// ignorado, nunca usado).
function confineDestination(destino) {
    const value = typeof destino === 'string' ? destino : '';
    if (!confinedDataDir || !value) return value;
    return usableDemoDestination(value) ? value : '';
}

// Sugestão de destino na demonstração: a pasta dela, criada aqui para o "Salvar" da tela
// passar no teste de gravação. '' fora da demonstração.
function demoDestinationSuggestion() {
    const root = demoDestinationRoot();
    if (!root) return '';
    try { fs.mkdirSync(root, { recursive: true }); } catch (e) { /* a conferência do destino diz o motivo */ }
    return root;
}

function demoDestinationMessage() {
    return `Na demonstração, o backup externo fica só na pasta da demonstração (${demoDestinationRoot()}), sem atalhos para outras pastas dentro dela: use a pasta sugerida. O pendrive e os backups de verdade da escola não são usados.`;
}

module.exports = {
    DEMO_DESTINATION_FOLDER,
    EXIT_CONFIG,
    comparablePath,
    confineDestination,
    demoBootRefusal,
    demoConfined,
    demoDestinationMessage,
    demoDestinationRoot,
    demoDestinationSuggestion,
    guardDemoBoot,
    guardDemoLoad,
    insideDemoDestination,
    isDemoMode,
    linkFree,
    productionFolders,
    usableDemoDestination,
};
