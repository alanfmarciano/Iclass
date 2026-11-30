// Processo filho de test/backend/clean-install.test.js (fase 3, A20 / P6-S6): um boot de
// verdade (database.js abre o arquivo de ICLASS_DATA_DIR no require) pelo prepareServer do
// server.js, sem o build e sem abrir a porta, com o TEST_MODE que o teste passar (a
// instalação limpa só vale fora do modo demonstração). Imprime '@@' seguido do que o
// teste confere: a configuração inicial, o primeiro acesso, o que nasceu no banco vazio,
// o arquivo da senha inicial e a auditoria de quando ele saiu.
const fs = require('node:fs');

const logs = [];
['log', 'warn', 'error'].forEach(level => {
    console[level] = (...args) => {
        logs.push(args.map(value => (typeof value === 'string' ? value : JSON.stringify(value))).join(' '));
    };
});

const db = require('../../../backend/database.js');
const { prepareServer, describeBootFailure } = require('../../../backend/server.js');
const setupState = require('../../../backend/utils/setupState.js');
const { effectiveBrandingFor } = require('../../../backend/utils/branding.js');

function finish(result, exitCode = 0) {
    process.stdout.write(`@@${JSON.stringify(result)}`);
    process.exit(exitCode);
}

(async () => {
    try {
        await prepareServer();
    } catch (err) {
        const failure = describeBootFailure('database', err);
        finish({ failed: true, exitCode: failure.exitCode, message: failure.message, logs }, failure.exitCode);
        return;
    }
    const memory = db.memory;
    const state = setupState.firstAccessState(memory);
    const result = {
        setup: (memory.config && memory.config.settings && memory.config.settings.setup) || null,
        firstAccess: { pending: state.pending, reason: state.reason },
        bootstrapFile: fs.existsSync(db.bootstrapCredentialFile()),
        bootstrapRemoved: (memory.auditLogs || [])
            .filter(entry => entry && entry.action === 'bootstrap_credential_removed')
            .map(entry => ({ actor: entry.actor, category: entry.category, details: entry.details })),
        admins: (memory.admins || []).map(account => ({ email: account.email, role: account.role, mustChangePassword: account.mustChangePassword === true })),
        courses: (memory.courses || []).map(course => course.id),
        classes: (memory.classes || []).map(cls => cls.name),
        schools: (memory.schools || []).map(school => school.name),
        branding: memory.branding || null,
        effectiveBranding: effectiveBrandingFor(memory).effective,
        releasedItems: memory.config ? memory.config.releasedItems : undefined,
        hasAdminPasswordInConfig: !!(memory.config && Object.prototype.hasOwnProperty.call(memory.config, 'adminPassword')),
        logs,
    };
    await db.close();
    finish(result);
})().catch(err => finish({ failed: true, crashed: true, message: String((err && err.stack) || err), logs }, 1));
