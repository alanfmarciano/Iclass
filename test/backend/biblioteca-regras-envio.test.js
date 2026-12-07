// Fase 4, A10 (UXI-14, contratos C5 e C6 do G4): regras do envio da Biblioteca à vista e
// erro do link no campo.
// - GET /api/admin/library/upload-rules dá à tela o limite de tamanho e os tipos de
//   Sistema > Configurações (settings.upload), que o professor não lê (o GET
//   /api/admin/settings pede system.manage). Antes o professor só descobria o limite depois
//   de enviar o arquivo inteiro, e nem assim sabia qual era ("arquivo maior que o limite de
//   envio.").
// - POST /api/admin/library/link recusado diz o campo (field), como o inputSchema, para a
//   tela pôr o erro no Título ou na URL em vez de num aviso solto.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-biblioteca-regras-test-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');
process.env.TEST_MODE = '1';

const db = require('../../backend/database.js');
const settingsUtil = require('../../backend/utils/settings.js');
const { LIBRARY_TYPE_EXTENSIONS } = require('../../backend/routes/adminLibrary.js');
const { createApp } = require('../../backend/server.js');

let app;
const COURSE = 'curso-regras';
const tokens = { admin: 'token-admin-regras', prof: 'token-prof-regras', semEditor: 'token-sem-editor-regras' };
const MB = 1024 * 1024;

function seed() {
    db.memory.schools = [{ id: 'escola_default', name: 'Escola' }];
    db.memory.courses = [{ id: COURSE, name: 'Curso', schoolId: 'escola_default', structure: [] }];
    db.memory.classes = [{ name: '1DES', courseId: COURSE, period: 'Manhã', onlineExamConfigs: {} }];
    db.memory.admins = [
        { email: 'admin@regras.local', name: 'Admin', role: 'admin', password: db.hashPassword('x') },
        // Professor de hoje: sem system.manage (não lê as configurações), com o Editor e Biblioteca.
        { email: 'prof@regras.local', name: 'Professor', role: 'professor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1DES' }], additionalPermissions: [] },
        // Professor auxiliar (papel 'monitor'): sem o Editor e Biblioteca.
        { email: 'sem@regras.local', name: 'Auxiliar', role: 'monitor', password: db.hashPassword('x'), assignedClasses: [{ courseId: COURSE, className: '1DES' }] },
    ];
    db.memory.adminSessions = {
        [tokens.admin]: { email: 'admin@regras.local', createdAt: Date.now(), lastSeen: Date.now() },
        [tokens.prof]: { email: 'prof@regras.local', createdAt: Date.now(), lastSeen: Date.now() },
        [tokens.semEditor]: { email: 'sem@regras.local', createdAt: Date.now(), lastSeen: Date.now() },
    };
    db.memory.library = [];
    db.memory.auditLogs = [];
    db.memory.config = { ...(db.memory.config || {}), settings: {} };
}

const as = (who, req) => req.set('x-admin-session', tokens[who]);

test.before(async () => { await db.init(); app = createApp(); });
test.beforeEach(() => { seed(); });
test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-MATERIAL-204] o professor sem acesso às configurações lê o limite e os tipos do envio da Biblioteca', async () => {
    // Padrão (banco sem o bloco upload): 50 MB e todos os tipos, inclusive "outros", então o
    // seletor aceita qualquer arquivo (accept vazio) e o servidor barra o bloqueado no envio.
    let res = await as('prof', request(app).get('/api/admin/library/upload-rules'));
    assert.equal(res.status, 200, res.body.error);
    assert.deepEqual(res.body, {
        success: true,
        maxSizeMb: 50,
        maxBytes: 50 * MB,
        allowedTypes: ['pdf', 'image', 'video', 'doc', 'sheet', 'zip', 'other'],
        accept: '',
    });
    // O professor de hoje não lê as configurações: por isso a rota própria.
    const settings = await as('prof', request(app).get('/api/admin/settings'));
    assert.equal(settings.status, 403);

    // Sistema > Configurações com 5 MB e só PDF e imagem: o seletor só oferece essas
    // extensões, na ordem dos tipos; tipo que o servidor não conhece fica de fora.
    db.memory.config.settings = { upload: { maxSizeMb: 5, allowedTypes: ['pdf', 'image', 'executavel'] } };
    res = await as('admin', request(app).get('/api/admin/library/upload-rules'));
    assert.equal(res.status, 200, res.body.error);
    assert.equal(res.body.maxSizeMb, 5);
    assert.equal(res.body.maxBytes, 5 * MB);
    assert.deepEqual(res.body.allowedTypes, ['pdf', 'image']);
    assert.equal(res.body.accept, '.pdf,.jpg,.jpeg,.png,.gif,.webp,.svg');

    // O limite dito à tela é o mesmo que a rota de envio aplica (settings.upload.maxSizeMb).
    assert.equal(res.body.maxBytes, settingsUtil.getSettings().upload.maxSizeMb * MB);
});

// Ajuste 2 do A10: sem nenhum tipo liberado, o accept vinha vazio, que no seletor quer dizer
// "qualquer arquivo"; o arquivo só era recusado depois de enviado inteiro.
test('[UC-MATERIAL-204] nenhum tipo liberado: accept null (nada a escolher) e o envio recusa', async () => {
    db.memory.config.settings = { upload: { maxSizeMb: 5, allowedTypes: [] } };
    let res = await as('prof', request(app).get('/api/admin/library/upload-rules'));
    assert.equal(res.status, 200, res.body.error);
    assert.deepEqual(res.body, { success: true, maxSizeMb: 5, maxBytes: 5 * MB, allowedTypes: [], accept: null });
    // O envio confere a mesma regra: nada passa.
    const upload = await as('prof', request(app).post('/api/admin/library/upload'))
        .field('courseId', COURSE).field('studentClass', '1DES').field('scope', 'class')
        .attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), { filename: 'aula.pdf', contentType: 'application/pdf' });
    assert.equal(upload.status, 400);
    assert.equal(upload.body.error, 'Tipo de arquivo não permitido nas configurações.');
    assert.deepEqual(db.memory.library, []);

    // Tipo que o servidor não conhece não conta como liberado.
    db.memory.config.settings = { upload: { allowedTypes: ['executavel'] } };
    res = await as('prof', request(app).get('/api/admin/library/upload-rules'));
    assert.deepEqual({ allowedTypes: res.body.allowedTypes, accept: res.body.accept }, { allowedTypes: [], accept: null });

    // Com "outros tipos" liberado, o vazio quer dizer qualquer arquivo.
    db.memory.config.settings = { upload: { allowedTypes: ['other'] } };
    res = await as('prof', request(app).get('/api/admin/library/upload-rules'));
    assert.deepEqual({ allowedTypes: res.body.allowedTypes, accept: res.body.accept }, { allowedTypes: ['other'], accept: '' });
});

test('[UC-MATERIAL-204] as extensões de cada tipo são as que o envio confere (settings.extCategory)', () => {
    for (const [type, extensions] of Object.entries(LIBRARY_TYPE_EXTENSIONS)) {
        assert.ok(extensions.length > 0, type);
        for (const ext of extensions) assert.equal(settingsUtil.extCategory(ext), type, `${ext} é ${type} no envio`);
    }
    assert.equal(settingsUtil.extCategory('.md'), 'other');
});

test('[UC-MATERIAL-204] sem sessão ou sem "Editor e Biblioteca", nada das regras', async () => {
    const anon = await request(app).get('/api/admin/library/upload-rules');
    assert.equal(anon.status, 401);
    assert.equal(anon.body.maxSizeMb, undefined);
    const semEditor = await as('semEditor', request(app).get('/api/admin/library/upload-rules'));
    assert.equal(semEditor.status, 403);
    assert.equal(semEditor.body.maxSizeMb, undefined);
});

test('[UC-MATERIAL-203] link recusado diz o campo: Título, URL que falta ou URL sem http(s)', async () => {
    const base = { courseId: COURSE, studentClass: '1DES', scope: 'class', description: '', tags: '', moduleId: '' };
    const post = body => as('prof', request(app).post('/api/admin/library/link')).send({ ...base, ...body });

    let res = await post({ title: '', url: 'https://video.local/1' });
    assert.equal(res.status, 400);
    assert.deepEqual({ error: res.body.error, field: res.body.field }, { error: 'Título e URL são obrigatórios.', field: 'title' });

    res = await post({ title: 'Vídeo da aula', url: '' });
    assert.equal(res.status, 400);
    assert.equal(res.body.field, 'url');

    res = await post({ title: 'Vídeo da aula', url: 'video.local/1' });
    assert.equal(res.status, 400);
    assert.deepEqual({ error: res.body.error, field: res.body.field }, { error: 'A URL deve começar com http:// ou https://', field: 'url' });
    assert.deepEqual(db.memory.library, []);

    res = await post({ title: 'Vídeo da aula', url: 'https://video.local/1' });
    assert.equal(res.status, 200, res.body.error);
    assert.equal(db.memory.library.length, 1);
    assert.equal(db.memory.library[0].name, 'Vídeo da aula');
});
