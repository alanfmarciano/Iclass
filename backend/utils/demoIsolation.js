// Demonstração separada da produção (fase 4, D0b; achado da thread "Permitir cursos online
// fora da sala", 06/12). O modo demonstração (TEST_MODE=1: senhas "teste", /api/test/seed,
// login rápido) roda no mesmo computador que o IClass de verdade, e a opção [6] do
// ligarIclassV3.bat até usa a mesma porta. Duas travas:
// - o boot do servidor (startServer) recusa ligar em TEST_MODE sem uma pasta de dados
//   própria (ICLASS_DATA_DIR) ou com qualquer uma das três pastas (dados, conteúdo, cursos
//   arquivados) igual, dentro ou em volta de uma pasta de verdade: as do iclass-pastas.json
//   do pacote ou, sem ele, as padrão da instalação pelo git (data, content e
//   cursos_arquivados na pasta do programa). Sai com o código 2 antes de abrir a porta e de
//   ler o banco, sem escrever nada (nem o crash.log, que ficaria na pasta de verdade);
// - com o servidor da demonstração ligado, o destino externo do backup fica preso a
//   <ICLASS_DATA_DIR>/destino-externo-demonstracao: um destino gravado no banco fora dessa
//   pasta (um banco de verdade copiado para a demonstração) é ignorado em todo lugar
//   (settings.backupSettings), a tela só aceita pasta dentro dela (backupStore.
//   checkDestination, sem nem olhar a pasta pedida) e a sugestão é ela, nunca o
//   backup_path.txt do launcher (backupStore.launcherPathSuggestion). O backup local, as
//   pastas de trabalho da restauração e a limpeza já ficam nas pastas da demonstração
//   (runtimePaths), então nada do que a demonstração faz lê ou altera os dados, o pendrive
//   ou os backups de verdade.
// A trava do destino liga junto com o boot (guardDemoBoot): vale para todo servidor de
// verdade em TEST_MODE (a demonstração do launcher e do .bat, a e2e, o start-demo das
// conferências e os testes que sobem o servidor). Os testes que só montam o createApp em
// TEST_MODE continuam com a regra de produção do destino externo (pendrive de mentira numa
// pasta temporária), que é o que eles conferem.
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
// sempre null.
function demoBootRefusal({ env = process.env, projectRoot = runtimePaths.PROJECT_ROOT, folders = currentFolders(), platform = process.platform } = {}) {
    if (!isDemoMode(env)) return null;
    const real = productionFolders({ projectRoot });
    const origem = (folders && folders.origem) || {};
    if (origem.DATA_DIR !== 'variavel') {
        return `⛔ O modo demonstração (TEST_MODE=1) só liga com uma pasta de dados própria, informada em ICLASS_DATA_DIR. Sem ela, a demonstração abriria os dados de verdade da escola (${real.DATA_DIR}). Nada foi alterado. Ligue a demonstração pelo menu do IClass, que prepara as pastas dela.`;
    }
    for (const key of FOLDER_KEYS) {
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

// Destino externo que vale: fora da demonstração, o que veio; na demonstração, só um
// dentro da pasta de destino dela ('' no resto: o destino gravado é ignorado, nunca usado).
function confineDestination(destino) {
    const value = typeof destino === 'string' ? destino : '';
    if (!confinedDataDir || !value) return value;
    return insideDemoDestination(value) ? value : '';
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
    return `Na demonstração, o backup externo fica só na pasta da demonstração (${demoDestinationRoot()}): use a pasta sugerida. O pendrive e os backups de verdade da escola não são usados.`;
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
    insideDemoDestination,
    isDemoMode,
    productionFolders,
};
