// Versões das apostilas (fase 4, AG10 / G3-S8a, FUN-19; contrato C-G3-7): o utilitário
// backend/utils/contentVersions.js grava o .bak de cada edição no formato de sempre
// (<chave>_<carimbo>.md.bak), lista só a chave exata, lê e restaura gravando antes o .bak
// do texto atual. Tudo em pasta temporária, sem pausa fixa (o carimbo vem de `now`).
// Os casos de uso entram na MATRIZ pela integradora (AG não mexe na MATRIZ).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-content-versions-test-'));
process.env.ICLASS_DATA_DIR = path.join(tempRoot, 'data');
process.env.ICLASS_CONTENT_DIR = path.join(tempRoot, 'content');
process.env.ICLASS_ARCHIVE_DIR = path.join(tempRoot, 'cursos_arquivados');
process.env.TEST_MODE = '1';

const runtimePaths = require('../../backend/runtimePaths.js');
const store = require('../../backend/utils/backupStore.js');
const versions = require('../../backend/utils/contentVersions.js');

const BASE = Date.UTC(2026, 10, 30, 12, 0, 0, 0);
const MINUTE = 60000;
let caseCount = 0;

function stamp(ms) {
    return new Date(ms).toISOString().replace(/[:.]/g, '-');
}

// Pastas novas por caso: nenhum caso depende do que o outro deixou.
function freshDirs() {
    caseCount += 1;
    const root = path.join(tempRoot, `caso-${caseCount}`);
    const dirs = { backupsDir: path.join(root, 'backups'), contentDir: path.join(root, 'content') };
    fs.mkdirSync(dirs.backupsDir, { recursive: true });
    fs.mkdirSync(dirs.contentDir, { recursive: true });
    return dirs;
}

// .bak como o makeBackup antigo do admin.js gravava (dados que já existem no disco do Alan).
function writeOldBak(dir, key, ms, content, ext = '.md') {
    const name = `${key}_${stamp(ms)}${ext}.bak`;
    fs.writeFileSync(path.join(dir, name), content, 'utf8');
    return name;
}

function bakNames(dir) {
    return fs.readdirSync(dir).filter(name => name.endsWith('.bak')).sort();
}

const noSanitize = text => text;

// Disco que não diferencia maiúsculas (NTFS do Windows), simulado no Linux: lstat e leitura
// de um caminho que não existe acham o arquivo de outra grafia na mesma pasta. A listagem
// da pasta (readdir) continua dando os nomes reais, como no Windows.
function withCaseInsensitiveDisk(fn) {
    const original = { lstatSync: fs.lstatSync, statSync: fs.statSync, readFileSync: fs.readFileSync };
    const real = target => {
        if (typeof target !== 'string' || fs.existsSync(target)) return target;
        const dir = path.dirname(target);
        let names = [];
        try { names = fs.readdirSync(dir); } catch (error) { return target; }
        const match = names.find(name => name.toLowerCase() === path.basename(target).toLowerCase());
        return match ? path.join(dir, match) : target;
    };
    fs.lstatSync = (target, ...rest) => original.lstatSync.call(fs, real(target), ...rest);
    fs.statSync = (target, ...rest) => original.statSync.call(fs, real(target), ...rest);
    fs.readFileSync = (target, ...rest) => original.readFileSync.call(fs, real(target), ...rest);
    try { return fn(); } finally { Object.assign(fs, original); }
}

test.after(async () => {
    // A limpeza padrão dos links carrega database.js (sessões do instrutor): fecha para o
    // processo terminar.
    const dbPath = require.resolve('../../backend/database.js');
    if (require.cache[dbPath]) await require(dbPath).close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('[UC-CONTEUDO-006] saveEditBackup grava no formato de sempre, nunca sobrescreve outro .bak e mantém as 30 mais recentes', () => {
    const dirs = freshDirs();
    const first = versions.saveEditBackup('Apostila_FUTEC_1', '# Versão 1\n', { backupsDir: dirs.backupsDir, now: BASE });
    assert.equal(first.id, stamp(BASE));
    assert.equal(first.nome, `Apostila_FUTEC_1_${stamp(BASE)}.md.bak`);
    assert.equal(first.tamanho, Buffer.byteLength('# Versão 1\n', 'utf8'));
    assert.equal(fs.readFileSync(path.join(dirs.backupsDir, first.nome), 'utf8'), '# Versão 1\n');
    // O nome continua no padrão que a retenção do backupStore conhece.
    assert.match(first.nome, /^(.+)_(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.(md|json)\.bak$/);

    // Duas gravações no mesmo milissegundo: a segunda ganha +1 ms e a primeira não se perde.
    const second = versions.saveEditBackup('Apostila_FUTEC_1', '# Versão 2\n', { backupsDir: dirs.backupsDir, now: BASE });
    assert.equal(second.id, stamp(BASE + 1));
    assert.equal(fs.readFileSync(path.join(dirs.backupsDir, first.nome), 'utf8'), '# Versão 1\n');
    assert.equal(fs.readFileSync(path.join(dirs.backupsDir, second.nome), 'utf8'), '# Versão 2\n');

    // Assinatura do antigo makeBackup(key, content, isJson): avaliação vira .json.bak.
    const evaluation = versions.saveEditBackup('Avaliacao_FUTEC_1', '{"title":"Prova"}', true);
    assert.equal(path.dirname(evaluation.arquivo), runtimePaths.BACKUPS_DIR, 'sem pasta, usa data/backups');
    assert.ok(evaluation.nome.endsWith('.json.bak'));
    assert.equal(fs.readFileSync(evaluation.arquivo, 'utf8'), '{"title":"Prova"}');

    // Retenção: 35 gravações deixam as 30 mais recentes; a outra chave não perde nada.
    for (let i = 0; i < 35; i += 1) versions.saveEditBackup('Apostila_Longa', `v${i}`, { backupsDir: dirs.backupsDir, now: BASE + i * MINUTE });
    const longa = bakNames(dirs.backupsDir).filter(name => name.startsWith('Apostila_Longa_'));
    assert.equal(longa.length, store.EDIT_BACKUPS_KEPT);
    assert.ok(longa.includes(`Apostila_Longa_${stamp(BASE + 34 * MINUTE)}.md.bak`));
    assert.ok(!longa.includes(`Apostila_Longa_${stamp(BASE)}.md.bak`));
    assert.equal(bakNames(dirs.backupsDir).filter(name => name.startsWith('Apostila_FUTEC_1_')).length, 2);
});

test('[UC-CONTEUDO-006] saveEditBackup recusa chave que vira caminho e não grava nada fora da pasta', () => {
    const dirs = freshDirs();
    for (const key of ['', '.', '..', '../fora', 'a/b', 'a\\b', 'c:x', 'nome*', '__proto__', 42, null]) {
        assert.throws(() => versions.saveEditBackup(key, 'x', { backupsDir: dirs.backupsDir }), error => error.status === 400 && /inválida/.test(error.message), `chave ${String(key)}`);
    }
    // Chave que não caberia no nome do arquivo (255 bytes): recusa clara, não ENAMETOOLONG.
    assert.throws(() => versions.saveEditBackup('x'.repeat(versions.KEY_MAX_BYTES + 1), 'x', { backupsDir: dirs.backupsDir }), error => error.status === 400);
    assert.throws(() => versions.saveEditBackup('ç'.repeat(versions.KEY_MAX_BYTES), 'x', { backupsDir: dirs.backupsDir }), error => error.status === 400, 'o teto é em bytes');
    assert.deepEqual(fs.readdirSync(dirs.backupsDir), []);
    assert.equal(fs.existsSync(path.join(path.dirname(dirs.backupsDir), 'fora')), false);

    // Chave com espaço no começo (uma avaliação antiga): grava com o nome que o makeBackup
    // antigo gravava (path.join não apara) e o nome devolvido é o do arquivo no disco.
    const spaced = versions.saveEditBackup(' Avaliacao_X', '{}', { backupsDir: dirs.backupsDir, isJson: true, now: BASE });
    assert.equal(spaced.nome, ` Avaliacao_X_${stamp(BASE)}.json.bak`);
    assert.equal(path.basename(spaced.arquivo), spaced.nome);
    assert.deepEqual(fs.readdirSync(dirs.backupsDir), [spaced.nome]);
    fs.rmSync(spaced.arquivo);

    // Cópia de turma de uma chave longa ('<chave de 200>__turma_<sufixo>'): o makeBackup antigo
    // gravava, então continua gravando, listando e restaurando. O teto é o do nome do .bak:
    // 221 bytes na avaliação (.json.bak) e 223 na apostila (.md.bak).
    assert.equal(versions.JSON_KEY_MAX_BYTES, 221);
    assert.equal(versions.KEY_MAX_BYTES, 223);
    const jsonKey = `${'A'.repeat(200)}__turma_${'b'.repeat(versions.JSON_KEY_MAX_BYTES - 208)}`;
    const saved = versions.saveEditBackup(jsonKey, '{}', { backupsDir: dirs.backupsDir, isJson: true, now: BASE });
    assert.equal(Buffer.byteLength(saved.nome), 255);
    assert.throws(() => versions.saveEditBackup(`${jsonKey}c`, '{}', { backupsDir: dirs.backupsDir, isJson: true, now: BASE }), error => error.status === 400);
    const longKey = `${'A'.repeat(200)}__turma_${'b'.repeat(versions.KEY_MAX_BYTES - 208)}`;
    assert.equal(longKey.length, 223);
    const savedMd = versions.saveEditBackup(longKey, '# longa', { backupsDir: dirs.backupsDir, now: BASE });
    assert.equal(Buffer.byteLength(savedMd.nome), 255);
    assert.deepEqual(versions.listVersions(longKey, dirs).map(item => item.id), [stamp(BASE)]);
    fs.writeFileSync(path.join(dirs.contentDir, `${longKey}.md`), 'atual', 'utf8');
    versions.restoreVersion(longKey, stamp(BASE), { ...dirs, now: BASE + MINUTE, sanitize: noSanitize });
    assert.equal(fs.readFileSync(path.join(dirs.contentDir, `${longKey}.md`), 'utf8'), '# longa');
    assert.equal(versions.readVersion(longKey, stamp(BASE + MINUTE), { ...dirs, sanitize: noSanitize }).markdown, 'atual');
    // .md.bak de 223 bytes que o makeBackup antigo deixou no disco: aparece na lista.
    const oldKey = 'L'.repeat(223);
    writeOldBak(dirs.backupsDir, oldKey, BASE, '# antiga longa');
    assert.deepEqual(versions.listVersions(oldKey, dirs).map(item => item.id), [stamp(BASE)]);
});

test('[UC-CONTEUDO-006] listVersions lista só a chave exata, a mais nova primeiro, no máximo 30', () => {
    const dirs = freshDirs();
    const dir = dirs.backupsDir;
    writeOldBak(dir, 'Apostila_FUTEC_1', BASE, 'antiga');
    writeOldBak(dir, 'Apostila_FUTEC_1', BASE + 2 * MINUTE, 'mais nova, com acento: ção');
    writeOldBak(dir, 'Apostila_FUTEC_1', BASE + MINUTE, 'do meio');
    // Outras chaves e arquivos parecidos que não são versões desta apostila.
    writeOldBak(dir, 'Apostila_FUTEC_1_JOYA', BASE + 3 * MINUTE, 'cópia da turma');
    writeOldBak(dir, 'Apostila_FUTEC_10', BASE + 3 * MINUTE, 'outra apostila');
    writeOldBak(dir, 'Apostila_FUTEC_1', BASE + 4 * MINUTE, '{}', '.json');
    fs.writeFileSync(path.join(dir, 'Apostila_FUTEC_1_copia.md.bak'), 'fora do padrão');
    fs.writeFileSync(path.join(dir, `Apostila_FUTEC_1_${stamp(BASE + 5 * MINUTE)}.md.bak.tmp`), 'sobra');
    fs.writeFileSync(path.join(dir, `apostila_futec_1_${stamp(BASE + 5 * MINUTE)}.md.bak`), 'outra grafia');
    fs.mkdirSync(path.join(dir, `Apostila_FUTEC_1_${stamp(BASE + 6 * MINUTE)}.md.bak`));
    try {
        fs.symlinkSync(path.join(dir, 'Apostila_FUTEC_1_copia.md.bak'), path.join(dir, `Apostila_FUTEC_1_${stamp(BASE + 7 * MINUTE)}.md.bak`));
    } catch (error) { /* sem permissão para atalho: o caso da pasta já cobre "não é arquivo" */ }

    const list = versions.listVersions('Apostila_FUTEC_1', { backupsDir: dir });
    assert.deepEqual(list.map(item => item.id), [stamp(BASE + 2 * MINUTE), stamp(BASE + MINUTE), stamp(BASE)]);
    assert.deepEqual(list[0], { id: stamp(BASE + 2 * MINUTE), criadoEm: BASE + 2 * MINUTE, tamanho: Buffer.byteLength('mais nova, com acento: ção', 'utf8') });
    assert.deepEqual(versions.listVersions('Apostila_FUTEC_1_JOYA', { backupsDir: dir }).map(item => item.id), [stamp(BASE + 3 * MINUTE)]);

    // Mais de 30 no disco (gravados à mão, sem retenção): a lista mostra as 30 mais novas.
    for (let i = 0; i < 34; i += 1) writeOldBak(dir, 'Apostila_Cheia', BASE + i * MINUTE, `v${i}`);
    const full = versions.listVersions('Apostila_Cheia', { backupsDir: dir });
    assert.equal(full.length, 30);
    assert.equal(versions.MAX_VERSIONS, 30);
    assert.equal(full[0].id, stamp(BASE + 33 * MINUTE));
    assert.equal(full[29].id, stamp(BASE + 4 * MINUTE));
    assert.equal(versions.listVersions('Apostila_Cheia', { backupsDir: dir, limit: 5 }).length, 5);

    // Sem nenhum .bak, ou sem a pasta: lista vazia.
    assert.deepEqual(versions.listVersions('Apostila_Sem_Versoes', { backupsDir: dir }), []);
    assert.deepEqual(versions.listVersions('Apostila_FUTEC_1', { backupsDir: path.join(dir, 'nao-existe') }), []);
});

test('[UC-CONTEUDO-006] chave e versão inválidas dão 400; versão que não existe dá 404', () => {
    const dirs = freshDirs();
    writeOldBak(dirs.backupsDir, 'Apostila_A', BASE, 'texto da A');
    writeOldBak(dirs.backupsDir, 'Apostila_B', BASE + MINUTE, 'texto da B');
    for (const key of ['..', '../Apostila_A', '__proto__', 'constructor', 'Apostila A', 'Apostila.A', '', undefined, 'x'.repeat(versions.KEY_MAX_BYTES + 1)]) {
        assert.throws(() => versions.listVersions(key, dirs), error => error.status === 400, `lista ${String(key)}`);
        assert.throws(() => versions.readVersion(key, stamp(BASE), dirs), error => error.status === 400, `lê ${String(key)}`);
        assert.throws(() => versions.restoreVersion(key, stamp(BASE), { ...dirs, sanitize: noSanitize }), error => error.status === 400, `restaura ${String(key)}`);
    }
    // Inclui datas que não existem e que o Date.parse aceitaria (30/02 viraria 2 de março).
    writeOldBak(dirs.backupsDir, 'Apostila_A', Date.UTC(2026, 2, 2), 'texto de 2 de março');
    for (const id of ['', '2026-11-30', '../Apostila_B_2026', `${stamp(BASE)}.md.bak`, '2026-13-45T99-99-99-999Z', '2026-02-30T00-00-00-000Z', '2026-04-31T12-00-00-000Z', '2025-02-29T00-00-00-000Z', 123]) {
        assert.equal(versions.isVersionId(id), false, `isVersionId ${String(id)}`);
        assert.throws(() => versions.readVersion('Apostila_A', id, { ...dirs, sanitize: noSanitize }), error => error.status === 400 && /Versão inválida/.test(error.message), `versão ${String(id)}`);
    }
    assert.equal(versions.isVersionId('2028-02-29T00-00-00-000Z'), true, 'ano bissexto');
    // Arquivo com carimbo de data impossível no disco: fora da lista.
    fs.writeFileSync(path.join(dirs.backupsDir, 'Apostila_A_2026-02-30T00-00-00-000Z.md.bak'), 'x');
    assert.deepEqual(versions.listVersions('Apostila_A', dirs).map(item => item.id), [stamp(BASE), stamp(Date.UTC(2026, 2, 2))]);
    // Carimbo válido que não existe, ou que existe só em outra chave.
    assert.throws(() => versions.readVersion('Apostila_A', stamp(BASE + 9 * MINUTE), dirs), error => error.status === 404 && /não encontrada/.test(error.message));
    assert.throws(() => versions.readVersion('Apostila_A', stamp(BASE + MINUTE), dirs), error => error.status === 404);
    assert.throws(() => versions.restoreVersion('Apostila_A', stamp(BASE + MINUTE), { ...dirs, sanitize: noSanitize }), error => error.status === 404);
});

test('[UC-CONTEUDO-006] readVersion devolve o texto da versão (sem o BOM do começo)', () => {
    const dirs = freshDirs();
    writeOldBak(dirs.backupsDir, 'Apostila_FECOP_5', BASE, '﻿# Tabela\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
    const version = versions.readVersion('Apostila_FECOP_5', stamp(BASE), { ...dirs, sanitize: noSanitize });
    assert.equal(version.id, stamp(BASE));
    assert.equal(version.criadoEm, BASE);
    assert.equal(version.markdown, '# Tabela\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
    assert.equal(version.tamanho, fs.statSync(path.join(dirs.backupsDir, `Apostila_FECOP_5_${stamp(BASE)}.md.bak`)).size);
});

test('[UC-CONTEUDO-006] readVersion tira a sessão do instrutor dos links de arquivo de um .bak antigo', () => {
    const dirs = freshDirs();
    // .bak de antes do UXA-X2: o editor gravava ?access=<sessão> no link da imagem.
    const old = '# Diagrama\n\n![a](/uploads/a.png?access=token-antigo&v=2)\n![b](http://192.168.0.10:3000/imagens/b.png?access=tok)\n![c](uploads/c.png?access=tok)\n[externo](https://drive.example.com/uploads/doc.pdf?access=publico)\n';
    const name = writeOldBak(dirs.backupsDir, 'Apostila_Links', BASE, old);
    const version = versions.readVersion('Apostila_Links', stamp(BASE), { ...dirs, ownHosts: ['iclass.local:3000'] });
    assert.equal(version.markdown, '# Diagrama\n\n![a](/uploads/a.png?v=2)\n![b](http://192.168.0.10:3000/imagens/b.png)\n![c](uploads/c.png)\n[externo](https://drive.example.com/uploads/doc.pdf?access=publico)\n');
    assert.doesNotMatch(version.markdown, /token-antigo|access=tok/);
    // O arquivo guardado não muda (só a cópia mostrada sai limpa); o tamanho é o do arquivo.
    assert.equal(fs.readFileSync(path.join(dirs.backupsDir, name), 'utf8'), old);
    assert.equal(version.tamanho, Buffer.byteLength(old, 'utf8'));
    // Um sanitize próprio substitui o padrão; um que não devolve texto é recusado.
    assert.equal(versions.readVersion('Apostila_Links', stamp(BASE), { ...dirs, sanitize: text => text.toUpperCase() }).markdown, old.toUpperCase());
    assert.throws(() => versions.readVersion('Apostila_Links', stamp(BASE), { ...dirs, sanitize: () => undefined }), error => error.status === 500);
});

test('[UC-CONTEUDO-006] versão só pela grafia exata da chave, também em disco que não diferencia maiúsculas', () => {
    const dirs = freshDirs();
    writeOldBak(dirs.backupsDir, 'Apostila_FUTEC_2', BASE, '# Versão guardada\n');
    fs.writeFileSync(path.join(dirs.contentDir, 'Apostila_FUTEC_2.md'), 'atual', 'utf8');
    withCaseInsensitiveDisk(() => {
        // A simulação funciona: o lstat acha o arquivo por outra grafia.
        assert.ok(fs.lstatSync(path.join(dirs.backupsDir, `apostila_futec_2_${stamp(BASE)}.md.bak`)).isFile());
        assert.deepEqual(versions.listVersions('apostila_futec_2', dirs), []);
        assert.throws(() => versions.readVersion('apostila_futec_2', stamp(BASE), { ...dirs, sanitize: noSanitize }), error => error.status === 404);
        assert.throws(() => versions.restoreVersion('APOSTILA_FUTEC_2', stamp(BASE), { ...dirs, sanitize: noSanitize, now: BASE + MINUTE }), error => error.status === 404);
        // A grafia da lista continua abrindo.
        assert.equal(versions.readVersion('Apostila_FUTEC_2', stamp(BASE), { ...dirs, sanitize: noSanitize }).markdown, '# Versão guardada\n');
    });
    assert.equal(fs.readFileSync(path.join(dirs.contentDir, 'Apostila_FUTEC_2.md'), 'utf8'), 'atual');
    assert.deepEqual(bakNames(dirs.backupsDir), [`Apostila_FUTEC_2_${stamp(BASE)}.md.bak`]);
});

test('[UC-CONTEUDO-006] restoreVersion grava antes o .bak da atual, escreve a versão e pode ser desfeita', () => {
    const dirs = freshDirs();
    const current = path.join(dirs.contentDir, 'Apostila_FUTEC_4.md');
    fs.writeFileSync(current, '# Texto atual, sobrescrito por engano\n', 'utf8');
    writeOldBak(dirs.backupsDir, 'Apostila_FUTEC_4', BASE, '# Texto bom de ontem\n\n```python\nprint(1)\n```\n');
    writeOldBak(dirs.backupsDir, 'Apostila_FUTEC_4_JOYA', BASE, '# Cópia da turma\n');

    const seen = [];
    const result = versions.restoreVersion('Apostila_FUTEC_4', stamp(BASE), {
        ...dirs,
        now: BASE + 10 * MINUTE,
        sanitize: text => { seen.push(text); return text.replace('ontem', 'ontem (limpo)'); },
    });
    assert.deepEqual(result, {
        success: true,
        key: 'Apostila_FUTEC_4',
        restaurada: stamp(BASE),
        backupDaAtual: stamp(BASE + 10 * MINUTE),
        antes: { carimbo: stamp(BASE + 10 * MINUTE), tamanho: Buffer.byteLength('# Texto atual, sobrescrito por engano\n', 'utf8') },
        depois: { carimbo: stamp(BASE), tamanho: Buffer.byteLength('# Texto bom de ontem (limpo)\n\n```python\nprint(1)\n```\n', 'utf8') },
    });
    assert.deepEqual(seen, ['# Texto bom de ontem\n\n```python\nprint(1)\n```\n'], 'o texto gravado passa pela limpeza dos links');
    assert.equal(fs.readFileSync(current, 'utf8'), '# Texto bom de ontem (limpo)\n\n```python\nprint(1)\n```\n');
    // O texto que estava antes virou a versão mais nova da lista; a versão restaurada continua lá.
    const list = versions.listVersions('Apostila_FUTEC_4', dirs);
    assert.deepEqual(list.map(item => item.id), [stamp(BASE + 10 * MINUTE), stamp(BASE)]);
    assert.equal(versions.readVersion('Apostila_FUTEC_4', result.antes.carimbo, { ...dirs, sanitize: noSanitize }).markdown, '# Texto atual, sobrescrito por engano\n');
    // A cópia da turma não foi tocada nem entrou na lista; não sobrou .tmp na pasta de conteúdo.
    assert.equal(fs.readFileSync(path.join(dirs.backupsDir, `Apostila_FUTEC_4_JOYA_${stamp(BASE)}.md.bak`), 'utf8'), '# Cópia da turma\n');
    assert.deepEqual(fs.readdirSync(dirs.contentDir), ['Apostila_FUTEC_4.md']);

    // Desfazer: restaurar a cópia que a restauração gravou devolve o texto de antes.
    const undo = versions.restoreVersion('Apostila_FUTEC_4', result.backupDaAtual, { ...dirs, now: BASE + 11 * MINUTE, sanitize: noSanitize });
    assert.equal(fs.readFileSync(current, 'utf8'), '# Texto atual, sobrescrito por engano\n');
    assert.equal(undo.backupDaAtual, stamp(BASE + 11 * MINUTE));
    assert.equal(versions.readVersion('Apostila_FUTEC_4', undo.backupDaAtual, { ...dirs, sanitize: noSanitize }).markdown, '# Texto bom de ontem (limpo)\n\n```python\nprint(1)\n```\n');
    assert.deepEqual(undo.antes, { carimbo: undo.backupDaAtual, tamanho: Buffer.byteLength('# Texto bom de ontem (limpo)\n\n```python\nprint(1)\n```\n', 'utf8') });
    assert.deepEqual(undo.depois, { carimbo: result.antes.carimbo, tamanho: Buffer.byteLength('# Texto atual, sobrescrito por engano\n', 'utf8') });
});

test('[UC-CONTEUDO-006] restaurar com sanitize que não devolve texto: recusa sem gravar nada', () => {
    const dirs = freshDirs();
    const current = path.join(dirs.contentDir, 'Apostila_Nit.md');
    fs.writeFileSync(current, '# Atual\n', 'utf8');
    writeOldBak(dirs.backupsDir, 'Apostila_Nit', BASE, '# Antiga\n');
    for (const sanitize of [() => undefined, () => null, () => 42]) {
        assert.throws(() => versions.restoreVersion('Apostila_Nit', stamp(BASE), { ...dirs, now: BASE + MINUTE, sanitize }), error => error.status === 500);
    }
    assert.equal(fs.readFileSync(current, 'utf8'), '# Atual\n');
    assert.deepEqual(bakNames(dirs.backupsDir), [`Apostila_Nit_${stamp(BASE)}.md.bak`]);
    assert.deepEqual(fs.readdirSync(dirs.contentDir), ['Apostila_Nit.md']);
});

test('[UC-CONTEUDO-006] restaurar a versão mais antiga com 30 guardadas: a versão é lida antes da retenção', () => {
    const dirs = freshDirs();
    fs.writeFileSync(path.join(dirs.contentDir, 'Apostila_Cheia.md'), 'atual', 'utf8');
    for (let i = 0; i < 30; i += 1) writeOldBak(dirs.backupsDir, 'Apostila_Cheia', BASE + i * MINUTE, `versão ${i}`);
    const oldest = stamp(BASE);
    const result = versions.restoreVersion('Apostila_Cheia', oldest, { ...dirs, now: BASE + 40 * MINUTE, sanitize: noSanitize });
    assert.equal(fs.readFileSync(path.join(dirs.contentDir, 'Apostila_Cheia.md'), 'utf8'), 'versão 0');
    const list = versions.listVersions('Apostila_Cheia', dirs);
    assert.equal(list.length, 30, 'a retenção continua em 30');
    assert.equal(list[0].id, result.backupDaAtual);
    assert.equal(versions.readVersion('Apostila_Cheia', result.backupDaAtual, { ...dirs, sanitize: noSanitize }).markdown, 'atual');
});

test('[UC-CONTEUDO-006] restaurar sem a apostila atual: 404 sem gravar nada, ou cria com allowMissingCurrent', () => {
    const dirs = freshDirs();
    writeOldBak(dirs.backupsDir, 'Apostila_Sumiu', BASE, '# Recuperada\n');
    assert.throws(() => versions.restoreVersion('Apostila_Sumiu', stamp(BASE), { ...dirs, sanitize: noSanitize }), error => error.status === 404 && /Apostila não encontrada/.test(error.message));
    assert.deepEqual(fs.readdirSync(dirs.contentDir), []);
    assert.deepEqual(bakNames(dirs.backupsDir), [`Apostila_Sumiu_${stamp(BASE)}.md.bak`]);

    const result = versions.restoreVersion('Apostila_Sumiu', stamp(BASE), { ...dirs, sanitize: noSanitize, allowMissingCurrent: true });
    assert.equal(result.backupDaAtual, null);
    assert.deepEqual(result.antes, { carimbo: null, tamanho: 0 });
    assert.equal(fs.readFileSync(path.join(dirs.contentDir, 'Apostila_Sumiu.md'), 'utf8'), '# Recuperada\n');

    // Pasta no lugar do .md: recusa clara, nada sobrescrito.
    fs.mkdirSync(path.join(dirs.contentDir, 'Apostila_Pasta.md'));
    writeOldBak(dirs.backupsDir, 'Apostila_Pasta', BASE, 'x');
    assert.throws(() => versions.restoreVersion('Apostila_Pasta', stamp(BASE), { ...dirs, sanitize: noSanitize }), error => error.status === 400);
    assert.ok(fs.statSync(path.join(dirs.contentDir, 'Apostila_Pasta.md')).isDirectory());
});

test('[UC-CONTEUDO-006] sem sanitize próprio, a restauração tira o token de sessão dos links de arquivo', () => {
    const dirs = freshDirs();
    fs.writeFileSync(path.join(dirs.contentDir, 'Apostila_Imagem.md'), 'atual', 'utf8');
    // .bak de antes do UXA-X2: o link da imagem saiu do editor com ?access=<token>.
    writeOldBak(dirs.backupsDir, 'Apostila_Imagem', BASE, '![diagrama](/uploads/diagrama.png?access=token-do-professor&v=2)\n');
    versions.restoreVersion('Apostila_Imagem', stamp(BASE), { ...dirs, now: BASE + MINUTE, ownHosts: ['127.0.0.1:3000'] });
    assert.equal(fs.readFileSync(path.join(dirs.contentDir, 'Apostila_Imagem.md'), 'utf8'), '![diagrama](/uploads/diagrama.png?v=2)\n');
});

test('[UC-CONTEUDO-006] avaliações e gabaritos não têm versões: lista, leitura e restauração recusam em qualquer grafia', () => {
    const dirs = freshDirs();
    // O PUT do material grava .md.bak de uma avaliação (o makeBackup não distingue): o .bak
    // continua sendo gravado, mas não sai nem volta por aqui (D12; o GET /:key.md dá 403).
    const evaluationKeys = ['Avaliacao_FECOP_1', 'AVALIACAO_FECOP_1', 'avaliacao_fecop_1', 'Gabarito_FUTEC_2', 'GABARITO_x', 'Avaliacao_FECOP_1_JOYA'];
    for (const key of evaluationKeys) {
        const content = `# 📝 Avaliação ${key}\n\nGabarito: B`;
        const saved = versions.saveEditBackup(key, content, { backupsDir: dirs.backupsDir, now: BASE });
        assert.equal(fs.readFileSync(saved.arquivo, 'utf8'), content, 'o .bak da edição continua sendo gravado');
        fs.writeFileSync(path.join(dirs.contentDir, `${key}.md`), 'atual da avaliação', 'utf8');
        assert.throws(() => versions.listVersions(key, dirs), error => error.status === 400 && error.code === 'RESTRICTED_KEY', `lista ${key}`);
        assert.throws(() => versions.readVersion(key, saved.id, { ...dirs, sanitize: noSanitize }), error => error.status === 400 && error.code === 'RESTRICTED_KEY', `lê ${key}`);
        assert.throws(() => versions.restoreVersion(key, saved.id, { ...dirs, now: BASE + MINUTE, sanitize: noSanitize }), error => error.status === 400 && error.code === 'RESTRICTED_KEY', `restaura ${key}`);
        assert.equal(fs.readFileSync(path.join(dirs.contentDir, `${key}.md`), 'utf8'), 'atual da avaliação', 'nada sobrescrito');
    }
    // Só o .bak de cada gravação acima: a recusa da restauração não gravou o .bak da atual.
    assert.equal(bakNames(dirs.backupsDir).length, evaluationKeys.length);
    // Uma apostila com 'avaliacao' no meio do nome continua com versões.
    writeOldBak(dirs.backupsDir, 'Apostila_avaliacao_diagnostica', BASE, '# Apostila');
    assert.deepEqual(versions.listVersions('Apostila_avaliacao_diagnostica', dirs).map(item => item.id), [stamp(BASE)]);
});

test('[UC-CONTEUDO-006] relógio atrasado em relação aos .bak guardados: o .bak da atual fica e a restauração pode ser desfeita', () => {
    const dirs = freshDirs();
    const current = path.join(dirs.contentDir, 'Apostila_Relogio.md');
    fs.writeFileSync(current, 'TEXTO ATUAL IMPORTANTE', 'utf8');
    // 30 .bak de quando o relógio estava adiantado (2027); agora o relógio voltou para 2026.
    const FUTURE = Date.UTC(2027, 0, 1, 0, 0, 0, 0);
    for (let i = 0; i < 30; i += 1) writeOldBak(dirs.backupsDir, 'Apostila_Relogio', FUTURE + i * MINUTE, `futura ${i}`);
    const now = Date.UTC(2026, 10, 30, 0, 0, 0, 0);

    const result = versions.restoreVersion('Apostila_Relogio', stamp(FUTURE + 5 * MINUTE), { ...dirs, now, sanitize: noSanitize });
    assert.equal(fs.readFileSync(current, 'utf8'), 'futura 5');
    // O .bak da atual ganha carimbo depois do mais novo e sobrevive à retenção.
    assert.equal(result.backupDaAtual, stamp(FUTURE + 29 * MINUTE + 1));
    assert.equal(result.antes.carimbo, result.backupDaAtual);
    const list = versions.listVersions('Apostila_Relogio', dirs);
    assert.equal(list.length, 30, 'a retenção continua em 30');
    assert.equal(list[0].id, result.backupDaAtual);
    assert.equal(versions.readVersion('Apostila_Relogio', result.backupDaAtual, { ...dirs, sanitize: noSanitize }).markdown, 'TEXTO ATUAL IMPORTANTE');
    // Desfazer devolve o texto atual.
    versions.restoreVersion('Apostila_Relogio', result.backupDaAtual, { ...dirs, now: now + MINUTE, sanitize: noSanitize });
    assert.equal(fs.readFileSync(current, 'utf8'), 'TEXTO ATUAL IMPORTANTE');

    // O mesmo vale para o .bak de uma edição comum (o PUT, depois da G3-S8b) e para a outra
    // extensão, que tem a sua própria contagem: o .json.bak usa o relógio.
    const edit = versions.saveEditBackup('Apostila_Relogio', 'texto antes do PUT', { backupsDir: dirs.backupsDir, now });
    assert.ok(edit.id > result.backupDaAtual);
    assert.ok(fs.existsSync(edit.arquivo));
    const json = versions.saveEditBackup('Apostila_Relogio', '{}', { backupsDir: dirs.backupsDir, isJson: true, now });
    assert.equal(json.id, stamp(now));
});

test('[UC-CONTEUDO-006] se a retenção tirar o .bak recém-gravado, a restauração recusa sem sobrescrever a apostila', () => {
    const dirs = freshDirs();
    const current = path.join(dirs.contentDir, 'Apostila_Estranha.md');
    fs.writeFileSync(current, 'texto atual', 'utf8');
    writeOldBak(dirs.backupsDir, 'Apostila_Estranha', BASE, 'versão boa');
    // 30 nomes no padrão da retenção, mas com data que não existe (fora da lista e do
    // cálculo do carimbo) e que ficam à frente de qualquer carimbo real na ordenação.
    for (let i = 0; i < 30; i += 1) {
        fs.writeFileSync(path.join(dirs.backupsDir, `Apostila_Estranha_9999-99-${String(i).padStart(2, '0')}T00-00-00-000Z.md.bak`), 'lixo');
    }
    assert.throws(() => versions.restoreVersion('Apostila_Estranha', stamp(BASE), { ...dirs, now: BASE + MINUTE, sanitize: noSanitize }), error => error.status === 500 && error.code === 'BACKUP_NOT_KEPT');
    assert.equal(fs.readFileSync(current, 'utf8'), 'texto atual', 'a apostila não foi sobrescrita');
});
