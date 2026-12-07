// Pasta de dados dentro de uma pasta sincronizada com a internet: OneDrive (H1-c, CONF-05),
// Google Drive e Dropbox (fase 4, D0c).
//
// O programa de sincronização (e o antivírus) abre o database.db e os arquivos -wal/-shm
// enquanto o IClass grava: travas, gravações que falham e cópias do banco pela metade na
// nuvem. Quando a pasta de dados está dentro de um deles, o servidor avisa no console e o
// cartão Armazenamento da tela Sistema mostra o aviso. O teste com o programa de verdade
// fica para o Windows.
//
// Regras (sem diferenciar maiúsculas, com barra ou contrabarra), conferidas no caminho real
// da pasta de dados (atalho, link simbólico ou junção do Windows resolvidos), que é onde o
// banco fica de verdade: um atalho de C:\IClass para dentro do Google Drive avisa; um
// atalho dentro do Google Drive que leva para fora dele (C:\IClass\dados) não avisa, porque
// os dados estão fora. Vale o trecho mais perto da pasta de dados.
// - OneDrive: o caminho começa com a pasta informada pelo Windows (variáveis OneDrive,
//   OneDriveCommercial ou OneDriveConsumer), ou algum trecho começa com "OneDrive"
//   ("OneDrive", "OneDrive - Escola").
// - Google Drive: um trecho que começa com o nome inteiro (sem letra ou número logo depois)
//   "Google Drive" ou "GoogleDrive" ("Google Drive (Escola)"; "GoogleDrive-conta@gmail.com"
//   no Mac) ou com uma das pastas do Google Drive para computador: "My Drive", "Meu Drive",
//   "Shared drives" e "Drives compartilhados" (G:\Meu Drive\...).
// - Dropbox: um trecho que começa com o nome inteiro "Dropbox" ("Dropbox (Pessoal)").
// "Drive" sozinho (D:\Drive\IClass), "Meu-Drive", "My Drivers" ou "DropboxAntigo" não contam.
const fs = require('fs');
const path = require('path');

const ONEDRIVE_ENV_VARS = ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'];

// Nome inteiro no começo do trecho (já em minúsculas): sem letra ou número logo depois.
const wholeName = names => new RegExp(`^(?:${names.join('|')})(?![\\p{L}\\p{N}])`, 'u');

// Trecho do caminho de cada serviço, na ordem de conferência.
const PROVIDER_SEGMENTS = [
    { provider: 'OneDrive', pattern: /^onedrive/ },
    { provider: 'Google Drive', pattern: wholeName(['google ?drive', 'my drive', 'meu drive', 'shared drives', 'drives compartilhados']) },
    { provider: 'Dropbox', pattern: wholeName(['dropbox']) },
];

const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]/i;

// Aviso do console e do cartão, com o nome do serviço. Sem o nome, o texto geral. O cartão
// usa o mesmo texto (web/src/lib/syncedFolder.js; armazenamento.test.js confere os dois).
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
        const found = PROVIDER_SEGMENTS.find(rule => rule.pattern.test(parts[index]));
        if (found) return found.provider;
    }
    return null;
}

// Dentro da pasta do OneDrive informada pelo Windows (como veio ou pelo caminho real dela).
function underOneDriveRoot(comparable, env) {
    return ONEDRIVE_ENV_VARS
        .map(name => String((env && env[name]) || '').trim())
        .filter(Boolean)
        .flatMap(root => [comparablePath(root), comparablePath(realPath(absolutePath(root)))])
        .filter(Boolean)
        .some(root => comparable === root || comparable.startsWith(`${root}/`));
}

function syncedFolderInfo(dirPath, env = process.env) {
    const raw = String(dirPath || '');
    if (!raw) return { inSyncedFolder: false, provider: null };
    const real = comparablePath(realPath(absolutePath(raw)));
    const provider = providerFromSegments(real) || (underOneDriveRoot(real, env) ? 'OneDrive' : null);
    return provider ? { inSyncedFolder: true, provider } : { inSyncedFolder: false, provider: null };
}

module.exports = {
    syncedFolderInfo,
    syncedFolderWarning,
};
