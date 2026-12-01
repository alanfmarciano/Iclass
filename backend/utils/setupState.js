// Primeiro acesso e estado da configuração inicial (fase 3, A20 / P6-S6: OPS-09, UXI-04,
// SEG-21; D15 e D16 do desenho do P6).
//
// settings.setup (seção protegida, contrato C5): { origem: 'instalacao-nova' | 'migrada',
// administradorEm?, assistenteConcluidoEm?, assistentePulado?, primeirosPassosOcultosEm? }
// (instantes em ms). Esta subetapa grava origem e administradorEm (e, no banco que já
// estava em uso, assistenteConcluidoEm); o assistente e os Primeiros passos são do A21.
//
// Primeiro acesso pendente (D16): ninguém criou o administrador de verdade
// (setup.administradorEm não existe), a única conta do painel é a admin@local do
// bootstrap, com a troca obrigatória, e ela nunca foi usada (sem sessão aberta e sem
// registro na auditoria). Enquanto isso, quem está no próprio computador do IClass cria a
// conta pela página /primeiro-acesso, sem a senha temporária. A regra olha o dado de agora
// (não só a marca): o banco do Alan, com várias contas, nunca cai nela, nem se a seção
// sumir (a versão 281029f apaga settings.setup ao salvar Configurações).
//
// "Banco em uso" (migração '2026-11-p6-setup-migrado' e a conferência de todo boot): há um
// curso, outra conta do painel ou a admin@local já trocou a senha. Nesse caso o setup é
// marcado como 'migrada', com administradorEm e assistenteConcluidoEm, para o assistente
// do A21 nunca aparecer para quem já usa o IClass.
//
// Este módulo não depende de database.js: o registro de migrações (lido também pela
// backup-cli com o servidor parado) usa as funções daqui.

const { adminSessionCount } = require('./authSessions.js');

const BOOTSTRAP_ADMIN_EMAIL = 'admin@local';
const BOOTSTRAP_CREDENTIAL_FILE = 'bootstrap-admin.txt';
const SETUP_ORIGINS = Object.freeze(['instalacao-nova', 'migrada']);

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function validTime(value) {
    return Number.isFinite(value) && value > 0;
}

function storedSetup(memory) {
    const settings = memory && isPlainObject(memory.config) && isPlainObject(memory.config.settings) ? memory.config.settings : {};
    return isPlainObject(settings.setup) ? settings.setup : null;
}

// Leitura tolerante (banco de antes desta versão, ou valor estranho): campo que falta vale
// null/false.
function setupSettings(memory) {
    const setup = storedSetup(memory) || {};
    return {
        origem: SETUP_ORIGINS.includes(setup.origem) ? setup.origem : null,
        administradorEm: validTime(setup.administradorEm) ? setup.administradorEm : null,
        assistenteConcluidoEm: validTime(setup.assistenteConcluidoEm) ? setup.assistenteConcluidoEm : null,
        assistentePulado: setup.assistentePulado === true,
        primeirosPassosOcultosEm: validTime(setup.primeirosPassosOcultosEm) ? setup.primeirosPassosOcultosEm : null,
    };
}

function panelAccounts(memory) {
    return (Array.isArray(memory && memory.admins) ? memory.admins : []).filter(account => account && normalizeEmail(account.email));
}

function isBootstrapAccount(account) {
    return !!account && normalizeEmail(account.email) === BOOTSTRAP_ADMIN_EMAIL;
}

function findBootstrapAccount(memory) {
    return panelAccounts(memory).find(isBootstrapAccount) || null;
}

// A admin@local já foi usada? Sessão de instrutor dela (utils/authSessions.js) ou qualquer
// registro da auditoria em que ela aparece (quem fez ou com quem foi feito, inclusive a
// redefinição de senha pelo launcher). Conta usada não troca de e-mail pelo primeiro
// acesso: o registro ficaria apontando para um e-mail que não existe mais.
function bootstrapAccountUsed(memory) {
    if (adminSessionCount(memory, BOOTSTRAP_ADMIN_EMAIL) > 0) return true;
    const logs = Array.isArray(memory && memory.auditLogs) ? memory.auditLogs : [];
    return logs.some(entry => {
        if (!isPlainObject(entry)) return false;
        const actor = isPlainObject(entry.actor) ? entry.actor.email : entry.actor;
        return [actor, entry.actorEmail, entry.targetEmail].some(value => normalizeEmail(value) === BOOTSTRAP_ADMIN_EMAIL);
    });
}

// O primeiro acesso pode criar o administrador? { pending, reason }. reason (quando não):
// 'configurado' (setup.administradorEm existe), 'outras-contas' (há outra conta ou a
// admin@local não existe), 'senha-trocada' (a admin@local já não tem a troca
// obrigatória) ou 'conta-usada' (sessão ou auditoria da admin@local).
function firstAccessState(memory) {
    if (setupSettings(memory).administradorEm) return { pending: false, reason: 'configurado' };
    const accounts = panelAccounts(memory);
    if (accounts.length !== 1 || !isBootstrapAccount(accounts[0])) return { pending: false, reason: 'outras-contas' };
    if (accounts[0].mustChangePassword !== true) return { pending: false, reason: 'senha-trocada' };
    if (bootstrapAccountUsed(memory)) return { pending: false, reason: 'conta-usada' };
    return { pending: true, reason: null, account: accounts[0] };
}

function isFirstAccessPending(memory) {
    return firstAccessState(memory).pending;
}

function activeCourse(course) {
    return isPlainObject(course) && course.deleted !== true && course.status !== 'deleted' && !course.deletedAt;
}

// O banco já estava em uso: um curso, outra conta do painel além da admin@local, ou a
// admin@local já com a senha trocada (alguém entrou e configurou).
function hasConfiguredData(memory) {
    if ((Array.isArray(memory && memory.courses) ? memory.courses : []).some(activeCourse)) return true;
    const accounts = panelAccounts(memory);
    if (accounts.some(account => !isBootstrapAccount(account))) return true;
    return accounts.some(account => isBootstrapAccount(account) && account.mustChangePassword !== true);
}

// A migração '2026-11-p6-setup-migrado' e a conferência de todo boot: função pura e
// idempotente sobre a memória; devolve true se mudou.
// - setup com administradorEm: nada muda (o primeiro acesso, ou a marca de antes);
// - banco em uso sem administradorEm: origem 'migrada' (se não tinha origem), e
//   administradorEm e assistenteConcluidoEm valem agora (o que já estava gravado fica);
// - banco sem nada configurado (instalação nova): só origem 'instalacao-nova', quando
//   ainda não há origem.
function markSetupOfExistingData(memory, ctx) {
    const now = Number.isFinite(ctx && ctx.now) ? ctx.now : Date.now();
    if (!isPlainObject(memory.config)) memory.config = {};
    if (!isPlainObject(memory.config.settings)) memory.config.settings = {};
    const settings = memory.config.settings;
    const current = isPlainObject(settings.setup) ? settings.setup : null;
    if (current && validTime(current.administradorEm)) return false;
    if (hasConfiguredData(memory)) {
        const next = { ...(current || {}) };
        if (!SETUP_ORIGINS.includes(next.origem)) next.origem = 'migrada';
        next.administradorEm = now;
        if (!validTime(next.assistenteConcluidoEm)) next.assistenteConcluidoEm = now;
        settings.setup = next;
        return true;
    }
    if (current && SETUP_ORIGINS.includes(current.origem)) return false;
    settings.setup = { ...(current || {}), origem: 'instalacao-nova' };
    return true;
}

// O administrador de verdade foi criado agora: pelo primeiro acesso, ou pela troca da senha
// temporária da admin@local (o caminho antigo, que continua valendo). Marca
// setup.administradorEm (o primeiro acesso deixa de valer e a conferência de todo boot não
// troca a instalação nova por 'migrada', então o assistente do A21 ainda aparece). Já
// marcado: nada muda. Devolve true se mudou.
function markAdministratorCreated(memory, now = Date.now()) {
    if (!isPlainObject(memory.config)) memory.config = {};
    if (!isPlainObject(memory.config.settings)) memory.config.settings = {};
    const settings = memory.config.settings;
    const current = isPlainObject(settings.setup) ? settings.setup : {};
    if (validTime(current.administradorEm)) return false;
    settings.setup = {
        ...current,
        origem: SETUP_ORIGINS.includes(current.origem) ? current.origem : 'instalacao-nova',
        administradorEm: now,
    };
    return true;
}

// Restaurar um backup (gancho 'protectedConfig' de database.js, A21 ajuste 1): a marca do
// primeiro acesso (administradorEm) continua a desta instalação, mas o andamento da
// configuração inicial vem junto com os dados. current: settings.setup desta instalação,
// lida antes da restauração; restored: a do backup, já conferida pela normalização de todo
// boot (o gancho 'schemaMigrations' roda antes), ou null. Só avança, nunca volta:
// - os dados do backup vinham de um IClass em uso (origem 'migrada', como todo backup da
//   versão 281029f com curso ou conta): a instalação passa a 'migrada', com o assistente
//   concluído (o administrador do backup não é levado ao /bem-vindo nem vê o cartão);
// - o backup já tinha o assistente concluído ou pulado, ou os Primeiros passos ocultados:
//   a marca vem para cá quando aqui ainda não há.
// Um backup da própria instalação nova ainda no meio do assistente não muda nada.
function mergeRestoredSetup(current, restored, now = Date.now()) {
    const next = isPlainObject(current) ? { ...current } : {};
    const backup = isPlainObject(restored) ? restored : {};
    if (backup.origem === 'migrada') {
        next.origem = 'migrada';
        if (!validTime(next.assistenteConcluidoEm)) next.assistenteConcluidoEm = validTime(backup.assistenteConcluidoEm) ? backup.assistenteConcluidoEm : now;
    }
    if (validTime(backup.assistenteConcluidoEm) && !validTime(next.assistenteConcluidoEm)) {
        next.assistenteConcluidoEm = backup.assistenteConcluidoEm;
        next.assistentePulado = backup.assistentePulado === true;
    }
    if (validTime(backup.primeirosPassosOcultosEm) && !validTime(next.primeirosPassosOcultosEm)) {
        next.primeirosPassosOcultosEm = backup.primeirosPassosOcultosEm;
    }
    return next;
}

// O código que a migração '2026-11-p6-setup-migrado' roda (entra no hash dela): mudar uma
// destas funções depois de publicada exige uma linha nova no registro.
const MARK_SETUP_DEPENDENCIES = Object.freeze([
    markSetupOfExistingData,
    hasConfiguredData,
    activeCourse,
    panelAccounts,
    isBootstrapAccount,
    normalizeEmail,
    validTime,
    isPlainObject,
    Object.freeze({ BOOTSTRAP_ADMIN_EMAIL, SETUP_ORIGINS: SETUP_ORIGINS.join(',') }),
]);

module.exports = {
    BOOTSTRAP_ADMIN_EMAIL,
    MARK_SETUP_DEPENDENCIES,
    BOOTSTRAP_CREDENTIAL_FILE,
    SETUP_ORIGINS,
    bootstrapAccountUsed,
    findBootstrapAccount,
    firstAccessState,
    hasConfiguredData,
    isBootstrapAccount,
    isFirstAccessPending,
    markAdministratorCreated,
    markSetupOfExistingData,
    mergeRestoredSetup,
    setupSettings,
};
