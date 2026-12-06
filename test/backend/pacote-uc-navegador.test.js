// Importação de material de fora (fase 4, AG9a / G3-L1b; contrato C-G3-8: nenhum formato
// novo, o navegador gera iclass-curso v1 e o servidor confere tudo ou nada).
// [UC-PACOTE-005] o pacote que web/src/features/admin/importacao/ucPackagePlan.js monta
//   da pasta de unidade de exemplo (test/fixtures/l4u/uc-exemplo) passa pela prévia e pela
//   importação do servidor sem nenhuma recusa: a disciplina, os módulos das SA, a apostila
//   com as imagens, a Biblioteca de cada módulo com a versão do professor, o simulador e a
//   apostila só em HTML escondidos dos alunos.
// Fica aqui, e não em web/src, porque coursePackage.js carrega o banco (database.js); a
// tela é ESM e entra por import(), como em pacote-navegador.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-pacote-uc-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');

const db = require('../../backend/database.js');
const { importCoursePackage, previewCoursePackage, readCoursePackage } = require('../../backend/utils/coursePackage.js');

const IMPORTACAO = path.join(__dirname, '..', '..', 'web', 'src', 'features', 'admin', 'importacao');
const FIXTURE = path.join(__dirname, '..', 'fixtures', 'l4u', 'uc-exemplo');

let plan;
test.before(async () => {
    plan = await import(pathToFileURL(path.join(IMPORTACAO, 'ucPackagePlan.js')).href);
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const sha = data => crypto.createHash('sha256').update(data).digest('hex');

// A pasta de exemplo como { 'uc-exemplo/caminho': bytes }; o CRLF de um checkout do
// Windows (core.autocrlf) volta para LF nos arquivos sem byte 0 (os originais não têm CR).
function fixtureMap() {
    const map = {};
    (function walk(dir) {
        for (const name of fs.readdirSync(dir).sort()) {
            const full = path.join(dir, name);
            if (fs.statSync(full).isDirectory()) { walk(full); continue; }
            let data = fs.readFileSync(full);
            if (!data.subarray(0, 8000).includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
            map[`uc-exemplo/${path.relative(FIXTURE, full).split(path.sep).join('/')}`] = new Uint8Array(data);
        }
    })(FIXTURE);
    return map;
}

function emptyMemory() {
    return { courses: [], classes: [], evaluations: {}, library: [], questionBank: [], submissions: [], examApplications: [], schools: [] };
}

function installDirs(name) {
    const base = path.join(tempRoot, name);
    const dirs = { contentDir: path.join(base, 'content'), uploadsDir: path.join(base, 'uploads') };
    fs.mkdirSync(dirs.contentDir, { recursive: true });
    fs.mkdirSync(dirs.uploadsDir, { recursive: true });
    return dirs;
}

// Cada montagem ganha uma etiqueta nas chaves das apostilas (o 'now' em base 36).
const NOW = Date.UTC(2027, 0, 10);
const TAG = NOW.toString(36);

async function buildFixturePackage(options = {}) {
    const built = await plan.buildUnitPackage(plan.sourceFromMap(fixtureMap(), { name: 'uc-exemplo.zip' }), { now: NOW, ...options });
    return { ...built, buffer: Buffer.from(await built.blob.arrayBuffer()) };
}

// Os três primeiros casos montam o pacote só em texto ({ paginaWeb: false }, como no AG9b).
// Desde a AG9c o padrão também guarda a apostila HTML rica como página web: o último caso.
test('[UC-PACOTE-005] o pacote da pasta de unidade passa pela conferência, pela prévia e pela importação do servidor', async () => {
    const built = await buildFixturePackage({ paginaWeb: false });
    const pkg = await readCoursePackage(built.buffer, { verifyFiles: true });
    assert.equal(pkg.manifest.formato, 'iclass-curso');
    assert.equal(pkg.manifest.versao, 1);

    const memory = emptyMemory();
    const dirs = installDirs('instalacao-uc');
    const preview = await previewCoursePackage(built.buffer, { memory, ...dirs });
    assert.equal(preview.sugestao.newId, 'LOGP');
    assert.equal(preview.resumo.nome, 'Introdução à Lógica de Programação');
    assert.equal(preview.contagens.modulos, 2);
    assert.equal(preview.contagens.apostilas, 1);
    assert.equal(preview.contagens.imagens, 2);
    assert.equal(preview.contagens.arquivos, 8);
    assert.equal(preview.conflitos.chavesRenomeadas, 0);
    assert.equal(preview.conflitos.arquivosNaoCitados, 0, 'toda imagem do pacote é citada por uma apostila');
    assert.deepEqual(preview.avisos, [], 'nenhum aviso da prévia: o que ficou de fora da pasta está no relatório da importação, não no foraDoPacote do v1');

    await importCoursePackage(built.buffer, { memory, ...dirs, newId: 'LOGP', newName: 'Lógica', expectedSha256: preview.sha256, now: Date.UTC(2027, 0, 10) });
    const course = memory.courses[0];
    assert.equal(course.id, 'LOGP');
    assert.deepEqual(course.structure.map(module => module.name), ['SA1 · Algoritmos', 'SA2 · Variáveis e tipos']);
    assert.deepEqual(course.structure[0].units.map(unit => unit.apostilaKey), [`Apostila_LOGP_SA1_1_${TAG}`]);
    assert.equal(course.disciplinas[0].cargaHoraria, 40);
    assert.equal(course.disciplinas[0].professor, 'Professora Exemplo');

    const markdown = fs.readFileSync(path.join(dirs.contentDir, `Apostila_LOGP_SA1_1_${TAG}.md`), 'utf8');
    const prose = markdown.replace(/```[\s\S]*?```/g, ''); // o bloco de código tem um falso link de imagem
    const images = [...prose.matchAll(/(?:\]\(|src=")(imagens\/[^)"\s]+)/g)].map(match => match[1]);
    assert.equal(images.length, 2);
    images.forEach(rel => assert.ok(fs.existsSync(path.join(dirs.contentDir, ...rel.split('/'))), rel));
    const uploads = [...prose.matchAll(/\]\(\/uploads\/([^)\s]+)\)/g)].map(match => match[1]);
    assert.equal(uploads.length, 3);
    uploads.forEach(name => assert.ok(fs.existsSync(path.join(dirs.uploadsDir, name)), name));

    const library = memory.library;
    assert.equal(library.length, 8);
    library.forEach(entry => assert.equal(entry.courseId, 'LOGP'));
    const byModule = name => library.filter(entry => entry.moduleId === name).map(entry => entry.originalName).sort();
    assert.deepEqual(byModule('LOGP_SA1'), ['apostila.pdf', 'apostila_professor.md', 'lista-exercicios.pdf', 'notas.csv']);
    assert.deepEqual(byModule('LOGP_SA2'), ['apostila.html.zip', 'conversor.zip', 'exercicio.py.zip']);
    assert.deepEqual(byModule(''), ['plano-de-ensino.md'], 'a pasta _professor da raiz vai para a Biblioteca do curso');
    const hidden = library.filter(entry => entry.hidden === true).map(entry => entry.originalName).sort();
    assert.deepEqual(hidden, ['apostila.html.zip', 'apostila_professor.md', 'conversor.zip', 'plano-de-ensino.md']);
    library.forEach(entry => {
        const file = path.join(dirs.uploadsDir, path.basename(entry.url));
        assert.ok(fs.existsSync(file), entry.url);
        assert.equal(fs.statSync(file).size, entry.size, entry.url);
    });
    // O PDF da apostila chega igual ao da pasta.
    const pdf = library.find(entry => entry.originalName === 'apostila.pdf');
    assert.equal(sha(fs.readFileSync(path.join(dirs.uploadsDir, path.basename(pdf.url)))), sha(fs.readFileSync(path.join(FIXTURE, 'SA1_Algoritmos', 'apostila.pdf'))));
});

test('[UC-PACOTE-005] com o conversor injetado, a apostila só em HTML vira unidade e o servidor aceita as imagens extraídas', async () => {
    const png = fs.readFileSync(path.join(FIXTURE, 'SA1_Algoritmos', 'imagens', 'tela.png'));
    const built = await buildFixturePackage({
        convertHtml: async () => ({
            markdown: '# Variáveis e tipos de dados\n\n![memória](imagens/memoria.png)\n\n![extraída](imagens/extraida-1.png)\n',
            arquivos: [{ caminho: 'imagens/extraida-1.png', data: new Uint8Array(png) }],
        }),
        paginaWeb: false,
    });
    const memory = emptyMemory();
    const dirs = installDirs('instalacao-uc-conversor');
    const preview = await previewCoursePackage(built.buffer, { memory, ...dirs });
    assert.equal(preview.contagens.apostilas, 2);
    assert.equal(preview.contagens.imagens, 4);
    assert.equal(preview.conflitos.arquivosNaoCitados, 0);
    await importCoursePackage(built.buffer, { memory, ...dirs, newId: 'LOGP', newName: 'Lógica', expectedSha256: preview.sha256 });
    assert.deepEqual(memory.courses[0].structure[1].units.map(unit => unit.apostilaKey), [`Apostila_LOGP_SA2_1_${TAG}`]);
    const markdown = fs.readFileSync(path.join(dirs.contentDir, `Apostila_LOGP_SA2_1_${TAG}.md`), 'utf8');
    [...markdown.matchAll(/\]\((imagens\/[^)\s]+)\)/g)].forEach(match => assert.ok(fs.existsSync(path.join(dirs.contentDir, ...match[1].split('/'))), match[1]));
});

// Links entre as apostilas depois de importar a mesma unidade de novo (corrigida, ou em
// outro curso da mesma instalação): o servidor não reescreve '?unidade=' quando renomeia
// uma chave que colide, então cada montagem do pacote usa chaves novas e os links de cada
// curso apontam para as unidades do próprio curso.
test('[UC-PACOTE-005] importar a mesma unidade duas vezes: sem chave renomeada e cada link na unidade do próprio curso', async () => {
    const png = fs.readFileSync(path.join(FIXTURE, 'SA1_Algoritmos', 'imagens', 'tela.png'));
    const convertHtml = async () => ({
        markdown: '# Variáveis e tipos de dados\n\n[Voltar para a SA1](../SA1_Algoritmos/apostila.md#estruturas-basicas)\n\n![extraída](imagens/extraida-1.png)\n',
        arquivos: [{ caminho: 'imagens/extraida-1.png', data: new Uint8Array(png) }],
    });
    const memory = emptyMemory();
    const dirs = installDirs('instalacao-uc-duas-vezes');
    const courses = [];
    for (const [newId, now] of [['LOGPA', NOW], ['LOGPB', NOW + 60 * 1000]]) {
        const built = await buildFixturePackage({ convertHtml, now, paginaWeb: false });
        assert.equal(built.ligacoes.length, 2, 'SA1 -> SA2 e SA2 -> SA1');
        const preview = await previewCoursePackage(built.buffer, { memory, ...dirs });
        assert.equal(preview.conflitos.chavesRenomeadas, 0, `${newId}: nenhuma chave renomeada`);
        await importCoursePackage(built.buffer, { memory, ...dirs, newId, newName: newId, expectedSha256: preview.sha256, now });
        courses.push(memory.courses.find(course => course.id === newId));
    }
    const allKeys = memory.courses.flatMap(course => course.structure.flatMap(module => module.units.map(unit => unit.apostilaKey)));
    assert.equal(new Set(allKeys).size, 4, 'quatro unidades, cada uma com a sua chave');
    for (const course of courses) {
        const [sa1, sa2] = course.structure.map(module => module.units[0].apostilaKey);
        const first = fs.readFileSync(path.join(dirs.contentDir, `${sa1}.md`), 'utf8');
        const second = fs.readFileSync(path.join(dirs.contentDir, `${sa2}.md`), 'utf8');
        assert.ok(first.includes(`(/aluno/modulos?unidade=${sa2})`), `${course.id}: a SA1 leva à SA2 do mesmo curso`);
        // O '#trecho' do link original não vai junto (o endereço do leitor não tem trecho por nome).
        assert.ok(second.includes(`(/aluno/modulos?unidade=${sa1})`), `${course.id}: a SA2 volta para a SA1 do mesmo curso`);
        assert.ok(!second.includes('#estruturas-basicas'), `${course.id}: sem '#trecho' que o leitor não acha`);
        const linked = [...first.matchAll(/unidade=([A-Za-z0-9_-]+)/g), ...second.matchAll(/unidade=([A-Za-z0-9_-]+)/g)].map(match => match[1]);
        const ownKeys = course.structure.flatMap(module => module.units.map(unit => unit.apostilaKey));
        linked.forEach(key => assert.ok(ownKeys.includes(key), `${course.id}: ${key} é deste curso`));
    }
});

// Fase 4, AG9c: com a página web (o padrão), o ZIP '<...>.pagina-web.zip' de cada página vai
// em midia/uploads, citado em unit.files; o servidor aceita, grava o arquivo e a rota
// /pagina-web/ (backend/utils/paginaWeb.js) acha a entrada dentro dele.
test('[UC-MATERIAL-104] o pacote com a página web passa pela importação e a página fica legível pelo servidor', async () => {
    const paginaWeb = require('../../backend/utils/paginaWeb.js');
    const built = await buildFixturePackage();
    const memory = emptyMemory();
    const dirs = installDirs('instalacao-uc-pagina-web');
    const preview = await previewCoursePackage(built.buffer, { memory, ...dirs });
    assert.equal(preview.conflitos.chavesRenomeadas, 0);
    assert.equal(preview.conflitos.arquivosNaoCitados, 0, 'o ZIP da página é citado pela unidade');
    await importCoursePackage(built.buffer, { memory, ...dirs, newId: 'LOGPW', newName: 'Lógica web', expectedSha256: preview.sha256, now: NOW });
    const course = memory.courses.find(item => item.id === 'LOGPW');
    const units = course.structure[1].units;
    assert.deepEqual(units.map(unit => unit.name), ['Variáveis e tipos de dados', 'Conversor de tipos']);
    for (const unit of units) {
        const page = paginaWeb.paginaWebOfUnit(unit);
        assert.ok(page, `${unit.name}: unidade com página web`);
        const file = path.join(dirs.uploadsDir, page.filename);
        assert.ok(fs.existsSync(file), page.filename);
        const index = await paginaWeb.zipIndex(file);
        assert.ok(paginaWeb.findEntry(index, page.entrada), `${unit.name}: a entrada ${page.entrada} está no ZIP`);
        assert.ok(fs.existsSync(path.join(dirs.contentDir, `${unit.apostilaKey}.md`)), 'a versão em texto também');
    }
    // O ZIP da página não vai para a Biblioteca.
    assert.ok(!memory.library.some(entry => /pagina-web/.test(entry.url)));
});
