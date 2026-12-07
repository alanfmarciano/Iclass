// Pasta de dados dentro de uma pasta sincronizada com a internet: OneDrive (H1-c, CONF-05),
// Google Drive e Dropbox (fase 4, D0c).
//
// O programa de sincronização (e o antivírus) abre o database.db e os arquivos -wal/-shm
// enquanto o IClass grava: travas, gravações que falham e cópias do banco pela metade na
// nuvem. Quando a pasta de dados está dentro de um deles, o servidor avisa no console e o
// cartão Armazenamento da tela Sistema mostra o aviso. O teste com o programa de verdade
// fica para o Windows.
//
// Regras (sem diferenciar maiúsculas, com barra ou contrabarra), conferidas no caminho
// configurado e no caminho real dele (atalho, link simbólico ou junção do Windows
// resolvidos): um atalho de C:\IClass para dentro do Google Drive avisa; um atalho dentro
// do Google Drive para fora dele também avisa, porque o programa de sincronização pode
// seguir o atalho. Vale o trecho mais perto da pasta de dados.
// - OneDrive: o caminho começa com a pasta informada pelo Windows (variáveis OneDrive,
//   OneDriveCommercial ou OneDriveConsumer), ou algum trecho começa com "OneDrive"
//   ("OneDrive", "OneDrive - Escola").
// - Google Drive: um trecho que começa com "Google Drive" ou "GoogleDrive" sem letra ou
//   número logo depois ("Google Drive", "Google Drive (Escola)"; "GoogleDrive-conta@gmail.com"
//   no Mac), ou uma das pastas do Google Drive para computador: "My Drive", "Meu Drive",
//   "Shared drives" e "Drives compartilhados" (G:\Meu Drive\...).
// - Dropbox: um trecho que começa com "Dropbox" sem letra ou número logo depois ("Dropbox",
//   "Dropbox (Pessoal)").
// "Drive" sozinho (D:\Drive\IClass), "Meu-Drive" ou "DropboxAntigo" não contam.
const fs = require('fs');
const path = require('path');

const ONEDRIVE_ENV_VARS = ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'];

const GOOGLE_DRIVE_FOLDERS = new Set(['my drive', 'meu drive', 'shared drives', 'drives compartilhados']);

// Trecho do caminho (já em minúsculas) de cada serviço, na ordem de conferência.
const PROVIDER_SEGMENTS = [
    { provider: 'OneDrive', matches: part => part.startsWith('onedrive') },
    { provider: 'Google Drive', matches: part => /^google ?drive(?![\p{L}\p{N}])/u.test(part) || GOOGLE_DRIVE_FOLDERS.has(part) },
    { provider: 'Dropbox', matches: part => /^dropbox(?![\p{L}\p{N}])/u.test(part) },
];

const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]/i;

// Aviso do console e do cartão, com o nome do serviço. Sem o nome, o texto geral.
function syncedFolderWarning(provider) {
    const where = provider ? `do ${provider}` : 'de uma pasta sincronizada com a internet';
    const outside = provider ? `do ${provider}` : 'dela';
    return `A pasta de dados está dentro ${where}. Mova a pasta do IClass para fora ${outside} (ex.: C:\\IClass) para evitar travas e cópias inconsistentes do banco.`;
}

// Caminho comparável: barras normais, minúsculas e sem barra no fim.
function comparablePath(value) {
    return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

// Caminho absoluto. O do Windows fica como veio (os testes conferem caminhos do Windows
// também no Linux, onde path.resolve os trataria como relativos).
function absolutePath(raw) {
    return WINDOWS_ABSOLUTE.test(raw) || raw.startsWith('\\\\') ? raw : path.resolve(raw);
}

// Caminho real: segue atalho, link simbólico e junção do Windows. A parte que ainda não
// existe fica como veio, depois do caminho real da parte que existe. Sem como resolver
// (caminho do Windows conferido fora do Windows, disco que não existe): o próprio caminho.
function realPath(absolute) {
    if (!path.isAbsolute(absolute)) return absolute;
    const missing = [];
    let current = absolute;
    while (true) {
        try {
            return path.join(fs.realpathSync.native(current), ...missing);
        } catch (error) {
            const parent = path.dirname(current);
            if (parent === current) return absolute;
            missing.unshift(path.basename(current));
            current = parent;
        }
    }
}

// Serviço do trecho mais perto da pasta de dados (o último que casa), ou null.
function providerFromSegments(comparable) {
    const parts = comparable.split('/');
    for (let index = parts.length - 1; index >= 0; index -= 1) {
        const found = PROVIDER_SEGMENTS.find(rule => rule.matches(parts[index]));
        if (found) return found.provider;
    }
    return null;
}

function underOneDriveRoot(comparable, env) {
    return ONEDRIVE_ENV_VARS
        .map(name => (env && env[name] ? comparablePath(env[name]) : ''))
        .filter(Boolean)
        .some(root => comparable === root || comparable.startsWith(`${root}/`));
}

function syncedFolderInfo(dirPath, env = process.env) {
    const raw = String(dirPath || '');
    if (!raw) return { inSyncedFolder: false, provider: null };
    const configured = absolutePath(raw);
    const candidates = [...new Set([comparablePath(realPath(configured)), comparablePath(configured)])];
    for (const candidate of candidates) {
        const provider = providerFromSegments(candidate) || (underOneDriveRoot(candidate, env) ? 'OneDrive' : null);
        if (provider) return { inSyncedFolder: true, provider };
    }
    return { inSyncedFolder: false, provider: null };
}

module.exports = {
    syncedFolderInfo,
    syncedFolderWarning,
};
