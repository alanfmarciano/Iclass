// Processo filho de test/backend/servidor-restaurar-tela.test.js: o "Restaurar backup" da
// tela Sistema (backup.restoreFromFile, o mesmo da rota) com as pastas de dados do servidor
// alugado, rodando com as pastas montadas como a unidade do systemd monta (só as de
// ReadWritePaths graváveis). As pastas vêm do ambiente (ICLASS_DATA_DIR,
// ICLASS_CONTENT_DIR, ICLASS_ARCHIVE_DIR), como no servidor.
//   node servidor-restaurar-tela-child.js <arquivo.zip> <nome original>
// Escreve o resultado em JSON depois de @@: { ok, erro, codigo, alunos, conteudo, sobras }.
const fs = require('node:fs');
const path = require('node:path');
const db = require('../../../backend/database.js');
const runtimePaths = require('../../../backend/runtimePaths.js');
const backup = require('../../../backend/utils/backup.js');

const [zip, nomeOriginal] = process.argv.slice(2);

function listar(pasta) {
    try { return fs.readdirSync(pasta).sort(); } catch (e) { return []; }
}

// Pastas de preparo da troca (.iclass-restauracao-*) que sobraram ao lado das pastas de dados.
function sobras() {
    const maes = new Set([runtimePaths.DATA_DIR, runtimePaths.CONTENT_DIR, runtimePaths.ARCHIVE_DIR, runtimePaths.UPLOADS_DIR, runtimePaths.STUDENTS_DIR].map(pasta => path.dirname(pasta)));
    return [...maes].flatMap(mae => listar(mae).filter(nome => nome.startsWith('.iclass-restauracao-')).map(nome => path.join(mae, nome)));
}

(async () => {
    await db.init();
    const resultado = { ok: false, erro: null, codigo: null, alunos: null, conteudo: [], sobras: [] };
    try {
        await backup.restoreFromFile(zip, nomeOriginal, { acceptLegacy: true });
        resultado.ok = true;
    } catch (err) {
        resultado.erro = String(err && err.message).slice(0, 400);
        resultado.codigo = (err && err.code) || null;
    }
    resultado.alunos = (db.memory.students || []).length;
    resultado.conteudo = listar(runtimePaths.CONTENT_DIR);
    resultado.sobras = sobras();
    await db.close();
    process.stdout.write(`@@${JSON.stringify(resultado)}\n`);
})().catch(err => {
    process.stdout.write(`@@${JSON.stringify({ ok: false, erro: String(err && err.stack), codigo: err && err.code })}\n`);
    process.exit(1);
});
