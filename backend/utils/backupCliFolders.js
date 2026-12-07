// Pastas de backup da backup-cli (backend/scripts/backup-cli.js): o destino externo
// configurado na tela Sistema, lido do banco parado, e as pastas onde a CLI lista, grava e
// procura o backup mais recente. Saiu da backup-cli na fase 4 (D0b, regra R8 do teto de
// linhas) junto com a trava da demonstração:
// - em TEST_MODE=1, a CLI só roda com uma pasta de dados própria da demonstração
//   (ICLASS_DATA_DIR fora das pastas de verdade, utils/demoIsolation.js): sem ela, recusa
//   antes de abrir o banco ou gravar qualquer coisa (o banco e os backups seriam os de
//   verdade);
// - com ela, o destino externo vale só dentro de <ICLASS_DATA_DIR>/destino-externo-demonstracao
//   (o mesmo do servidor da demonstração): o pendrive gravado num banco de verdade copiado
//   para a demonstração é ignorado no listar, no criar e no restaurar --ultimo, e o
//   criar --destino recusa pasta fora dela.
const fs = require('fs');
const path = require('path');
const runtimePaths = require('../runtimePaths.js');
const dbFile = require('./dbFile.js');
const store = require('./backupStore.js');
const demoIsolation = require('./demoIsolation.js');

// Conferência da demonstração no começo da CLI. Fora do TEST_MODE, nada. Em TEST_MODE: sem
// pasta própria, escreve o motivo e devolve false (a CLI sai com 1, nada mudou); com ela,
// liga a trava do destino externo e devolve true.
function guardDemoCli({ env = process.env, log = console } = {}) {
    return demoIsolation.guardDemoBoot({ env, log, exit: () => {} });
}

// Destino externo configurado na tela Sistema (settings.backup.destino), lido do banco
// parado só para leitura; sem banco legível, o do estado.json (último externo gravado). Na
// demonstração, só o da pasta da demonstração ('' no resto).
async function configuredDestination({ dbPath = path.join(runtimePaths.DATA_DIR, 'database.db') } = {}) {
    if (fs.existsSync(dbPath)) {
        let connection = null;
        try {
            connection = await dbFile.openDatabaseFile(dbPath, { readOnly: true });
            const row = await dbFile.getOn(connection, "SELECT value FROM config WHERE key = 'app_config'");
            const config = row && row.value ? JSON.parse(row.value) : null;
            const destino = config && config.settings && config.settings.backup && typeof config.settings.backup.destino === 'string' ? config.settings.backup.destino.trim() : '';
            if (destino) return demoIsolation.confineDestination(destino);
        } catch (e) {
            // Banco ilegível: cai no estado.json.
        } finally {
            if (connection) await dbFile.closeDatabaseFile(connection).catch(() => {});
        }
    }
    const state = store.readState();
    return state.externo && typeof state.externo.destino === 'string' ? demoIsolation.confineDestination(state.externo.destino) : '';
}

// Pastas onde os backups ficam: data/backups e a pasta deste computador no destino
// externo (quando configurado e acessível agora).
async function backupFolders({ dbPath } = {}) {
    const folders = [{ label: 'neste computador', dir: runtimePaths.BACKUPS_DIR, local: 'servidor' }];
    const destino = await configuredDestination({ dbPath });
    if (destino) {
        const dir = store.externalDir(destino);
        let accessible = false;
        try { accessible = fs.statSync(destino).isDirectory(); } catch (e) { accessible = false; }
        folders.push({ label: 'no destino externo', dir, local: 'externo', destino, accessible });
    }
    return folders;
}

// criar --destino <pasta>: na demonstração, o motivo para recusar uma pasta fora da pasta de
// destino dela; '' quando pode (e sempre fora da demonstração).
function chosenFolderRefusal(folder) {
    if (!demoIsolation.demoConfined()) return '';
    const dir = path.resolve(String(folder || ''));
    return demoIsolation.usableDemoDestination(dir) ? '' : demoIsolation.demoDestinationMessage();
}

module.exports = {
    backupFolders,
    chosenFolderRefusal,
    configuredDestination,
    guardDemoCli,
};
