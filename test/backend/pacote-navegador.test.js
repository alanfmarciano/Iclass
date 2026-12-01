// Pacote de curso montado no navegador (fase 4, AG1 / G3-L1a; contrato C-G3-8: nenhum
// formato novo, o navegador gera iclass-curso v1 e o servidor confere tudo ou nada).
// [UC-PACOTE-005] o .iclass-curso.zip que web/src/features/admin/importacao/zipWriter.js
//   monta passa pelo readCoursePackage do servidor, com o sha256 de cada arquivo conferido;
//   os limites e as listas de extensões são os mesmos dos dois lados; e cada caso da tabela
//   (pasta, nome, extensão aceita ou bloqueada, assinatura dos primeiros bytes) tem a
//   mesma resposta no navegador e no servidor. Sem isso, um simulador .html ou uma imagem
//   .bmp de uma SA passaria na montagem e derrubaria o pacote inteiro só na prévia.
// Fica aqui, e não em web/src, porque coursePackage.js carrega o banco (database.js e o
// sqlite3 do node_modules da raiz): o teste da tela roda só com o node_modules de web/ e
// não pode abrir o data/database.db da pasta do programa. A tela é ESM e entra por import().
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-pacote-navegador-'));
process.env.ICLASS_DATA_DIR = tempRoot;
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'archives');

const db = require('../../backend/database.js');
const { PACKAGE_LIMITS, readCoursePackage } = require('../../backend/utils/coursePackage.js');
const { BLOCKED_EXTENSIONS } = require('../../backend/utils/uploadSecurity.js');

const IMPORTACAO = path.join(__dirname, '..', '..', 'web', 'src', 'features', 'admin', 'importacao');
const loadWeb = name => import(pathToFileURL(path.join(IMPORTACAO, name)).href);

let writer;
let reader;
test.before(async () => {
    writer = await loadWeb('zipWriter.js');
    reader = await loadWeb('zipReader.js');
});

test.after(async () => {
    await db.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagem')]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const PDF = Buffer.from('%PDF-1.4\n% plano da SA1\n%%EOF\n');
const DOCX = Buffer.from('PK\u0003\u0004 documento');
const MP4 = Buffer.from('\u0000\u0000\u0000\u0018ftypmp42 video');

const KIND = [['conteudo/', 'conteudo'], ['midia/uploads/', 'upload'], ['midia/imagens/', 'imagem']];

// Pacote com um arquivo, montado sem as conferências do zipWriter (buildZip só escreve o
// ZIP), para ver o que o servidor diz de um arquivo que o navegador recusaria.
function rawPackage(caminho, data) {
    const bytes = Buffer.from(data);
    const tipo = (KIND.find(([prefix]) => caminho.startsWith(prefix)) || [])[1] || 'upload';
    const item = { caminho, tipo, bytes: bytes.length, sha256: sha(bytes) };
    const match = /^conteudo\/(.*)\.md$/.exec(caminho);
    if (tipo === 'conteudo' && match) item.chave = match[1];
    const manifest = { formato: 'iclass-curso', versao: 1, curso: { name: 'Curso de teste', structure: [] }, arquivos: [item] };
    return Buffer.from(writer.buildZip([{ path: caminho, data: bytes }, { path: 'manifest.json', data: JSON.stringify(manifest) }]));
}

async function serverAccepts(zipBytes) {
    try {
        await readCoursePackage(zipBytes, { verifyFiles: true });
        return { ok: true };
    } catch (error) {
        return { ok: false, message: error.message };
    }
}

async function browserAccepts(caminho, data) {
    try {
        await writer.buildCoursePackageZip({ manifest: { curso: { name: 'Curso de teste', structure: [] } }, files: [{ caminho, data }] });
        return { ok: true };
    } catch (error) {
        assert.ok(error instanceof writer.ZipError, `${caminho}: ${error}`);
        return { ok: false, code: error.code, message: error.message };
    }
}

test('[UC-PACOTE-005] limites e listas de extensões iguais no navegador e no servidor', () => {
    const { maxBytes, maxEntries, maxTotalBytes, maxEntryBytes } = PACKAGE_LIMITS;
    assert.deepEqual({ ...writer.COURSE_PACKAGE_LIMITS }, { maxBytes, maxEntries, maxTotalBytes, maxEntryBytes });
    assert.equal(reader.ZIP_READ_LIMITS.maxEntryBytes, PACKAGE_LIMITS.maxEntryBytes);
    assert.deepEqual([...writer.BLOCKED_UPLOAD_EXTENSIONS].sort(), [...BLOCKED_EXTENSIONS].sort());
    // UPLOAD_EXTENSIONS e IMAGE_EXTENSIONS são internos em coursePackage.js: conferidos
    // pelo comportamento, um arquivo de cada extensão listada aqui passa no servidor.
    for (const ext of writer.PACKAGE_UPLOAD_EXTENSIONS) assert.ok(!BLOCKED_EXTENSIONS.has(ext), ext);
});

test('[UC-PACOTE-005] o .iclass-curso.zip montado no navegador passa pela conferência do servidor (readCoursePackage)', async () => {
    const input = {
        manifest: { formato: 'outro', versao: 9, curso: { name: 'Redes de Computadores', structure: [] }, biblioteca: [] },
        files: [
            { caminho: 'conteudo/Apostila_SA1.md', data: '# Situação de aprendizagem 1\n\n![figura](/imagens/uc/Figura-ação.png)\n' },
            { caminho: 'midia/uploads/plano_sa1.pdf', data: PDF },
            { caminho: 'midia/uploads/roteiro.DOCX', data: DOCX },
            { caminho: 'midia/imagens/uc/Figura-ação.png', data: PNG },
            { caminho: 'midia/imagens/uc/sa1/foto.JPG', data: JPG },
        ],
    };
    const { blob, manifest, bytes } = await writer.buildCoursePackageZip(input, { date: new Date(2026, 10, 30) });
    const zipBytes = Buffer.from(await blob.arrayBuffer());
    assert.equal(zipBytes.length, bytes);
    const pkg = await readCoursePackage(zipBytes, { verifyFiles: true });
    assert.equal(pkg.sha256, sha(zipBytes));
    assert.equal(pkg.manifest.formato, 'iclass-curso');
    assert.equal(pkg.manifest.versao, 1);
    assert.deepEqual(pkg.files.map(file => [file.caminho, file.tipo, file.bytes, file.sha256]), manifest.arquivos.map(item => [item.caminho, item.tipo, item.bytes, item.sha256]));
    assert.deepEqual(manifest.arquivos.map(item => item.sha256), input.files.map(file => sha(Buffer.from(file.data))));
});

// [caminho, dados, aceito]: a resposta tem de ser a mesma nos dois lados.
const CASES = [
    ['conteudo/Apostila_SA1.md', '# Texto', true],
    ['conteudo/Apostila ação.md', '# Texto', false],
    ['conteudo/Apostila.txt', '# Texto', false],
    ['conteudo/Apostila.md', Buffer.from([0x23, 0x20, 0]), false],
    ['midia/uploads/plano.pdf', PDF, true],
    ['midia/uploads/plano.PDF', PDF, true],
    ['midia/uploads/roteiro.docx', DOCX, true],
    ['midia/uploads/aula.mp4', MP4, true],
    ['midia/uploads/dados.csv', 'a;b\n1;2\n', true],
    ['midia/uploads/vazio.txt', '', true],
    ['midia/uploads/notas.md', '# notas', true],
    ['midia/uploads/a..png', PNG, true],
    ['midia/uploads/dados.csv', Buffer.from([0x61, 0, 0x62]), false],
    ['midia/uploads/simulador.html', '<html></html>', false],
    ['midia/uploads/simulador.HTM', '<html></html>', false],
    ['midia/uploads/setup.exe', 'MZ', false],
    ['midia/uploads/script.js', 'alert(1)', false],
    ['midia/uploads/LEIAME', 'texto', false],
    ['midia/uploads/.txt', 'texto', false],
    ['midia/uploads/figura.svg', '<svg/>', false],
    ['midia/uploads/rede.pkt', 'binario', false],
    ['midia/uploads/a.', 'texto', false],
    ['midia/uploads/foto.png', 'não sou PNG', false],
    ['midia/uploads/plano.pdf', 'não sou PDF', false],
    ['midia/uploads/plano ação.pdf', PDF, false],
    ['midia/uploads/sa1/plano.pdf', PDF, false],
    ['midia/imagens/uc/a.png', PNG, true],
    ['midia/imagens/uc/sa1/Figura-ação.jpeg', JPG, true],
    ['midia/imagens/uc/desenho.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', true],
    ['midia/imagens/a.webp', Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '), true],
    ['midia/imagens/uc/a.bmp', 'BM', false],
    ['midia/imagens/uc/sem-extensao', PNG, false],
    ['midia/imagens/uc/a.jpg', PDF, false],
    ['midia/imagens/uc/vazia.svg', '', false],
    ['midia/imagens/uc/a:b.png', PNG, false],
    ['outra/x.md', '# x', false],
];

test('[UC-PACOTE-005] cada arquivo tem a mesma resposta no navegador (buildCoursePackageZip) e no servidor (readCoursePackage)', async () => {
    for (const [caminho, data, expected] of CASES) {
        const browser = await browserAccepts(caminho, data);
        const server = await serverAccepts(rawPackage(caminho, data));
        assert.equal(server.ok, expected, `servidor, ${caminho}: ${server.message || 'aceitou'}`);
        assert.equal(browser.ok, expected, `navegador, ${caminho}: ${browser.message || 'aceitou'}`);
        if (!expected) assert.ok(browser.code && browser.message.includes(caminho.split('/').pop()), `${caminho}: a mensagem diz qual arquivo (${browser.message})`);
    }
});
