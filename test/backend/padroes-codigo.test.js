'use strict';

// Verificador de padrões do código (fase 4, AG22 = G5-S4a; ENG-12, ENG-09 e ENG-11; D4, D5 e
// K3 do G5): scripts/qualidade/verificar-padroes.js e a dívida
// test/qualidade/padroes-divida.json.
// [UC-PADROES-001] cada regra (R1 a R11) sobre trechos montados aqui, num repositório de
//   mentira numa pasta temporária.
// [UC-PADROES-002] a dívida só reprova quando sobe; o --atualizar recusa o que subiria; a R8
//   só lista até a integradora gravar os tetos (--atualizar --gravar-tetos-r8, na J0) e depois
//   reprova; o --atualizar sozinho avisa que a R8 continua desligada; a R8 olha todo o código
//   de backend/, web/ e scripts/ (desde o ajuste da J0), fora dos testes e das fixtures; com
//   git, a lista de arquivos é a dos versionados (content/ entra) mais os novos das pastas do
//   código.
// [UC-PADROES-003] o repositório: R1 e R2 com tolerância zero, a dívida bem formada, todo
//   arquivo de código acima de 800 linhas com teto na R8 e nenhum item acima da dívida.
// Os textos proibidos (APIs fora do Node 20.19, marcadores de conflito) são montados por
// partes, para este arquivo não ser ele mesmo um item do verificador.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(RAIZ, 'scripts', 'qualidade', 'verificar-padroes.js');
const padroes = require(SCRIPT);

const MARCA_ABRE = '<'.repeat(7);
const MARCA_MEIO = '='.repeat(7);
const MARCA_FECHA = '>'.repeat(7);
const MARCA_BASE = '|'.repeat(7);
const WR = 'with' + 'Resolvers';
const PROMISE_WR = ['Promise', WR].join('.');
const ARRAY_FA = ['Array', 'from' + 'Async'].join('.');
const BUILTIN = ['process', 'get' + 'BuiltinModule'].join('.');
const SQLITE = ['node', 'sqlite'].join(':');
const EXPERIMENTAL = `--${'experimental'}-test-coverage`;
const GLOB = ['', 'glob'].join('.');
const PERMITIDO = ['padroes', 'permitido'].join('-');

function repoDeMentira(t, arquivos = {}) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-padroes-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    escrever(raiz, arquivos);
    return raiz;
}

function escrever(raiz, arquivos) {
    for (const [rel, texto] of Object.entries(arquivos)) {
        const completo = path.join(raiz, ...rel.split('/'));
        if (texto === null) { fs.rmSync(completo, { force: true }); continue; }
        fs.mkdirSync(path.dirname(completo), { recursive: true });
        fs.writeFileSync(completo, texto);
    }
}

function rodar(raiz, ...args) {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const resultado = spawnSync(process.execPath, [SCRIPT, '--raiz', raiz, ...args], { encoding: 'utf8', env });
    if (resultado.error) throw resultado.error;
    return { status: resultado.status, stdout: resultado.stdout, stderr: resultado.stderr };
}

function rodarJson(raiz, ...args) {
    const saida = rodar(raiz, ...args, '--json');
    return { status: saida.status, resumo: JSON.parse(saida.stdout), stderr: saida.stderr };
}

function linhas(n, prefixo = 'const x') {
    return Array.from({ length: n }, (_, i) => `${prefixo}${i} = ${i};`).join('\n') + '\n';
}

function linhasDosItens(lista) {
    return lista.map(item => item.linha);
}

function temGit() {
    const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
    return !git.error && git.status === 0;
}

function git(raiz, ...args) {
    const r = spawnSync('git', ['-C', raiz, '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
}

test('[UC-PADROES-001] R1: API fora do Node 20.19 em código, package.json e workflow; comentário não conta', () => {
    const codigo = [
        "const { DatabaseSync } = require('" + SQLITE + "');",
        'const { promise, resolve } = ' + PROMISE_WR + '();',
        'const todos = await ' + ARRAY_FA + '(fila);',
        'const fsMod = ' + BUILTIN + "('fs');",
        "for await (const f of fs.promises" + GLOB + "('**/*.js')) {}",
        "const lista = fs" + GLOB + "Sync('*.md');",
        "const { " + GLOB.slice(1) + " } = require('node:fs/promises');",
        "spawn(process.execPath, ['" + EXPERIMENTAL + "', 'x.js']);",
        '// ' + PROMISE_WR + ' não existe no Node 20.19 (comentário não conta)',
        "const ok = Promise.all([]); const g = minimatch.glob('x'); const arr = Array.from([]);",
    ].join('\n');
    const itens = padroes.verificarR1('backend/x.js', codigo);
    assert.deepEqual(linhasDosItens(itens), [1, 2, 3, 4, 5, 6, 7, 8]);

    // Outras formas do glob do fs e das APIs novas (rodada de ajuste do AG22).
    const variantes = [
        "require('node:fs')" + GLOB + "Sync('*.js')",
        "const { promises } = require('fs'); promises" + GLOB + "('x')",
        "const { promises: { " + GLOB.slice(1) + " } } = require('fs');",
        "const g = require('fs')" + GLOB + ';',
        "const { " + GLOB.slice(1) + "Sync } = fs;",
        "const { " + GLOB.slice(1) + " } = fs.promises;",
        "import fsp from 'node:fs/promises'; await fsp" + GLOB + "('x')",
        'const { ' + WR + ' } = Promise;',
        "const p = Promise['" + WR + "']();",
        'const { lista } = await import(\'node:' + 'sq' + "lite');",
        "const naoConta = import.meta" + GLOB + "('./*.js'); const { " + GLOB.slice(1) + "o } = require('fs');",
    ].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR1('backend/x.js', variantes)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // require de ESM: só em arquivo CommonJS e só quando o alvo é ESM.
    const ehEsm = alvo => alvo === 'web/src/lib/x.js' || alvo === 'backend/m.mjs';
    const requires = ["const x = require('../web/src/lib/x.js');", "const m = require('./m.mjs')", "const c = require('./c');", "// require('./m.mjs') no comentário"].join('\n');
    assert.deepEqual(padroes.verificarR1('backend/a.js', requires, { ehEsm, commonjs: true }).map(item => `${item.linha} ${item.detalhe}`), ['1 require de ESM (../web/src/lib/x.js)', '2 require de ESM (./m.mjs)']);
    assert.deepEqual(padroes.verificarR1('backend/a.js', requires, { ehEsm, commonjs: false }), [], 'em ESM o require nem existe; o import é o certo');

    const pacote = JSON.stringify({ scripts: { 'test:coverage:backend': `node ${EXPERIMENTAL} --test x`, outro: `node ${EXPERIMENTAL} y.js`, ok: 'node --test' } }, null, 2);
    const doPacote = padroes.verificarR1('package.json', pacote);
    assert.equal(doPacote.length, 1, 'só a exceção combinada (test:coverage:backend) passa');
    assert.match(doPacote[0].trecho, /^outro:/);
    assert.equal(padroes.verificarR1('web/package.json', pacote).length, 2, 'a exceção vale só no package.json da raiz');

    const workflow = ['jobs:', '  x:', '    steps:', `      - run: node ${EXPERIMENTAL} --test`, `      # node ${EXPERIMENTAL} (comentário)`].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR1('.github/workflows/ci.yml', workflow)), [4]);
    assert.equal(padroes.verificarR1('docs/TESTES.md', PROMISE_WR).length, 0, 'documentação não é código');
});

test('[UC-PADROES-001] R1: glob do fs em várias linhas, por colchete, por nome guardado e por import(); citação em mensagem não conta', () => {
    const G = GLOB.slice(1);
    const contam = [
        // Desestruturação em várias linhas, no estilo do repositório (rodada 2 do AG22).
        ['const {', '    existsSync,', `    ${G}Sync,`, "} = require('node:fs');"].join('\n'),
        ['const {', `    promises: { ${G} },`, "} = require('fs');"].join('\n'),
        ['import {', `    ${G},`, '    readFile,', "} from 'node:fs/promises';"].join('\n'),
        ["const arq = require('fs');", 'const {', `    ${G}Sync,`, '} = arq;'].join('\n'),
        `fs['${G}']('x')`,
        `fs.promises['${G}Sync']('x')`,
        `const arquivos = require('fs'); arquivos${GLOB}Sync('x')`,
        `(await import('node:fs/promises'))${GLOB}('x')`,
        ["const m = await import('node:fs/promises');", `m${GLOB}('x')`].join('\n'),
        `import('fs').then(({ ${G} }) => ${G}('x'))`,
        `import('fs').then(mod => mod${GLOB}Sync('x'))`,
        ["import * as arq from 'node:fs';", `arq${GLOB}Sync('x')`].join('\n'),
        ["import { promises as pr } from 'fs';", `pr${GLOB}('x')`].join('\n'),
        ["const { promises: pr } = require('fs');", `pr['${G}']('x')`].join('\n'),
        ["const arq = require('fs');", 'const p2 = arq.promises;', `p2${GLOB}('x')`].join('\n'),
    ];
    for (const trecho of contam) {
        const itens = padroes.verificarR1('backend/utils/listaArquivos.js', trecho);
        assert.equal(itens.length, 1, `devia contar: ${trecho}`);
        assert.equal(itens[0].detalhe, 'glob do fs');
    }
    // A linha do item é a do nome do glob, não a do '{'.
    assert.deepEqual(linhasDosItens(padroes.verificarR1('backend/x.js', contam[0])), [3]);
    assert.deepEqual(linhasDosItens(padroes.verificarR1('backend/x.js', contam[2])), [2]);

    const naoContam = [
        `const msg = 'sem ${WR} no Node 20'; // ok`,
        `x(); // ${PROMISE_WR} não existe no Node 20.19`,
        `const t = "${PROMISE_WR}" // string`,
        `throw new Error('não use fs${GLOB}');`,
        `const { ${G} } = pacote; minimatch${GLOB}('x');`,
        `const { ${G} } = fs.readJson('x');`,
        ['const {', '    existsSync,', `    ${G}o,`, "} = require('node:fs');"].join('\n'),
        ['/*', `  fs${GLOB}('x') no bloco de comentário`, '*/'].join('\n'),
        `const re = /fs${GLOB.replace('.', '\\.')}/;`,
    ];
    for (const trecho of naoContam) assert.deepEqual(padroes.verificarR1('backend/x.js', trecho), [], `não devia contar: ${trecho}`);
    // O que é o próprio uso continua contando entre aspas: o módulo, a chave e a opção.
    assert.equal(padroes.verificarR1('backend/x.js', `const p = Promise['${WR}']();`).length, 1);
    assert.equal(padroes.verificarR1('backend/x.js', `const MOD = '${SQLITE}'; // guardado num nome`).length, 1);
    assert.equal(padroes.verificarR1('backend/x.js', `spawn('node', ['${EXPERIMENTAL}']);`).length, 1);
    assert.equal(padroes.verificarR1('package.json', JSON.stringify({ scripts: { lista: `node -e "require('fs')${GLOB}Sync('*')"` } }, null, 2)).length, 1);
});

test('[UC-PADROES-001] R2: marcador de conflito em qualquer arquivo de texto; sublinhado de título no .md não conta', () => {
    const conflito = ['a', `${MARCA_ABRE} HEAD`, 'b', MARCA_MEIO, 'c', `${MARCA_FECHA} fase4-x`, 'd'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR2('backend/x.js', conflito)), [2, 4, 6]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', conflito)), [2, 4, 6]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', ['Título', MARCA_MEIO, 'texto'].join('\n'))), []);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('web/x.css', ['a {}', MARCA_MEIO].join('\n'))), [2]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('x.js', `const s = '${MARCA_ABRE} no meio';`)), []);
    // Estilo diff3/zdiff3: a base entre '|||||||' e '======='.
    const diff3 = [`${MARCA_ABRE} HEAD`, 'b', `${MARCA_BASE} merged common ancestors`, 'a', MARCA_MEIO, 'c', `${MARCA_FECHA} x`].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', diff3)), [1, 3, 5, 7]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('backend/x.js', `${MARCA_BASE}\n`)), [1]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', '| a | b |\n|||||||| nao é marcador\n')), []);
});

test('[UC-PADROES-001] R3: require e import que o arquivo não usa', () => {
    const backend = [
        "const fs = require('node:fs');",
        "const { CONFIG_FILE, readJSON } = require('./config');",
        "const { a: apelido } = require('./a');",
        "const usado = require('./usado').campo;",
        '// CONFIG_FILE citado num comentário não conta como uso',
        'module.exports = () => [readJSON(), usado, ...apelido];',
    ].join('\n');
    const itensBackend = padroes.verificarR3('backend/utils/x.js', backend);
    assert.deepEqual(itensBackend.map(item => item.trecho), ['fs', 'CONFIG_FILE']);
    assert.deepEqual(linhasDosItens(itensBackend), [1, 2]);

    // Sem ';', com let ou var, recuado dentro de função, com valor padrão e com o caminho na
    // linha de baixo.
    const variados = [
        "const semPontoEVirgula = require('./a')",
        "let comLet = require('./b');",
        "var comVar = require('./c')",
        'function f() {',
        "    const dentro = require('./d');",
        "    const { usadoDentro, naoUsado = 1 } = require('./e');",
        '    return usadoDentro;',
        '}',
        'const quebrado = require(',
        "    './f');",
        "const usadaSemPonto = require('./g')",
        'module.exports = { f, usadaSemPonto };',
    ].join('\n');
    const itensVariados = padroes.verificarR3('test/backend/x.test.js', variados);
    assert.deepEqual(itensVariados.map(item => `${item.linha} ${item.trecho}`), ['1 semPontoEVirgula', '2 comLet', '3 comVar', '5 dentro', '6 naoUsado', '9 quebrado']);

    const tela = [
        "import React, { useState, useEffect as efeito } from 'react'",
        "import * as icones from 'lucide-react'",
        'import {',
        '  Eye,',
        '  BookOpen,',
        "} from 'lucide-react'",
        "import Badge from '../components/ui/Badge.jsx'",
        "import './estilo.css'",
        "import { fmtGrade } from './grades.js' // " + PERMITIDO + ': usado pelo teste de mentira',
        '',
        'export default function Tela() {',
        '  const [v] = useState(0)',
        '  return <Badge value={v}><Eye /></Badge>',
        '}',
        'const naoConta = obj.efeito + obj.BookOpen',
    ].join('\n');
    const itensTela = padroes.verificarR3('web/src/features/x/Tela.jsx', tela);
    assert.deepEqual(itensTela.map(item => item.trecho), ['React', 'efeito', 'icones', 'BookOpen']);
    assert.deepEqual(linhasDosItens(itensTela), [1, 1, 2, 3]);
});

test('[UC-PADROES-001] R4 a R7 e R11: fetch cru, caixa do navegador, impressão direta, cor fixa e px em fonte', () => {
    const r4 = [
        "const r = await fetch('/api/x')",
        "window.fetch('/api/y')",
        'refetch(); api.fetch(); prefetch()',
        '// fetch(\'/api/comentario\')',
        "const h = await fetch('/', { method: 'HEAD' }) // " + PERMITIDO + ': servidor de pé, sem a API',
        '// ' + PERMITIDO + ': a linha de baixo também pode',
        "await fetch('/z')",
        "await fetch('/sem-motivo') // " + PERMITIDO + ':',
    ].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR4('web/src/lib/x.js', r4)), [1, 2, 8]);
    assert.deepEqual(padroes.verificarR4('web/src/lib/api.js', r4), [], 'api.js é o lugar do fetch');
    const r4b = ['const r = await fetch', "  ('/api/x')", "globalThis['fetch']('/y')", 'const f = fetch; const ok = podeFetch', '  (x)'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR4('web/src/lib/x.js', r4b)), [1, 3]);

    const r5 = ["if (!window.confirm('Excluir?')) return", "window.alert('x'); const t = prompt('?')", 'dialog.confirm(); onConfirm()'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', r5)), [1, 2, 2]);
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', 'async function confirm() {}\n<Button onClick={() => confirm()} />')), []);
    const r5b = ["if (!globalThis.confirm('x')) return", "window['confirm']('y'); self.alert('z')", "globalThis.prompt ('?')", 'dialogo.confirm()'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', r5b)), [1, 2, 2, 3]);

    const r6 = ['window.print()', 'setTimeout(() => win.print(), 300)', 'printDocument({ titulo })', '// window.print() no comentário'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR6('web/src/features/x/Tela.jsx', r6)), [1, 2]);
    assert.deepEqual(padroes.verificarR6('web/src/lib/printDocument.js', r6), []);

    const r7 = ["<div style={{ color: '#fff', background: '#1e293b' }} />", '<a href="#conteudo">Ir</a> <span>&#123;</span>', '<p className="bg-[#AABBCCDD]">x</p>', "const corDoTema = 'var(--x)'"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR7('web/src/features/x/Tela.jsx', r7)), [1, 1, 3]);
    assert.deepEqual(padroes.verificarR7('web/src/lib/colorContrast.js', r7), [], 'R7 olha só .jsx');
    // Âncora e seletor não são cor, mesmo com nome que parece hexadecimal.
    const ancoras = ['<a href="#add">Adicionar</a> <Link to="#cabeca">Topo</Link>', '<rect fill="url(#face)" /> <use xlinkHref="#bead" />', "document.querySelector('#abc'); if (location.hash === '#fade') x()", '<rect fill="#abcdef" stroke="#face" />'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR7('web/src/features/x/Tela.jsx', ancoras)), [4, 4]);

    const r11 = [
        '<p className="text-[11px] text-subtle">x</p>',
        '<p className="text-[0.6875rem]">ok</p>',
        "<text style={{ fontSize: 9 }} /> <b style={{ fontSize: '12px' }} /> <i style={{ fontSize: '0.75rem' }} />",
        '.titulo { font-size: 14px; }',
        '.ok { font-size: 0.875rem; padding: 12px; }',
    ].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR11('web/src/features/x/Tela.jsx', r11)), [1, 3, 3, 4]);
    // Atributo do SVG: número sem unidade é px.
    const r11b = ['<text fontSize="14">a</text>', '<text fontSize={12} />', '<text fontSize="10px" />', '<text fontSize="0.875rem" />', '<text fontSize={tamanho} />', "<text fontSize={'11px'} />"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR11('web/src/features/x/Grafico.jsx', r11b)), [1, 2, 3, 6]);
});

test('[UC-PADROES-001] R4 a R7 e R11: texto de tela e mensagem não contam; colchete, quebra de linha e forma curta contam', () => {
    // Número com '#' no texto da tela não é cor; a cor entre aspas e no template de CSS é.
    const r7 = [
        '<td>Pedido #1234</td> <p>#123 item</p>',
        '<td>',
        '  Pedido #1234',
        '</td>',
        "<div style={{ border: '1px solid #ccc' }} />",
        'const css = `',
        '  color: #fff;',
        '`;',
        '<p>x</p> {/* #fff no comentário */}',
    ].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR7('web/src/features/x/Tela.jsx', r7)), [5, 7]);

    const r4 = ['const s = "use fetch(x)"', '<p>Faça o fetch (x)</p>', "  await fetch('/x')", "const f = () => fetch('/y')"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR4('web/src/features/x/Tela.jsx', r4)), [3, 4]);

    const r5 = ['<p>Um alert (importante)</p>', 'if (a > b) alert(1)', "const t = 'confirm(x)'", 'window.confirm', "('x')", "  alert('z')"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', r5)), [2, 4, 6]);

    const r6 = ["window['print']()", "const m = 'win.print()'", 'win.print', '()', '<p>Use o botão de print (Ctrl+P)</p>'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR6('web/src/features/x/Tela.jsx', r6)), [1, 3]);

    const r11 = ['.a { font: 12px/1.2 sans-serif; }', '.b { font-size:12PX; }', '.c { font: inherit; }', '.d { font: bold 0.8rem/12px x; }', '.e { font: italic bold 11px x; }'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR11('web/src/styles/x.css', r11)), [1, 2, 5]);
    const r11b = ['<p style={{ fontSize: `${n}px` }} />', '<text fontSize={`${n}px`} />', '<p style={{ fontSize: `${n}rem` }} />', 'x() // text-[11px] no comentário'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR11('web/src/features/x/Grafico.jsx', r11b)), [1, 2]);
});

test('[UC-PADROES-001] R1, R4, R5 e R6: encadeamento opcional (?. e ?.[) conta como a chamada sem ele; uso legítimo não conta', t => {
    const G = GLOB.slice(1);
    // R1: o glob do fs com '?.' e '?.[' (médio da revisão do AG22, corrigido na J0).
    const r1 = [
        `fs?.${G}Sync('*.js')`,
        `fs.promises?.${G}('*.js')`,
        `fs?.['${G}']('x')`,
        `fs?.promises?.${G}('x')`,
        `fs.promises?.['${G}Sync']('x')`,
        `require('node:fs')?.${G}Sync('x')`,
        `(await import('fs'))?.${G}('x')`,
        ["const arq = require('fs');", 'const p2 = arq?.promises;', `p2?.${G}('x')`].join('\n'),
        `const { ${G} } = fs?.promises;`,
    ];
    for (const trecho of r1) {
        const itens = padroes.verificarR1('backend/utils/listaOpcional.js', trecho);
        assert.equal(itens.length, 1, `devia contar: ${trecho}`);
        assert.equal(itens[0].detalhe, 'glob do fs');
    }
    for (const trecho of [`fs${GLOB}Sync('*.js')`, `fs.promises${GLOB}('*.js')`, `fs['${G}']('x')`]) {
        assert.equal(padroes.verificarR1('backend/x.js', trecho).length, 1, `sem encadeamento continua contando: ${trecho}`);
    }
    for (const trecho of [`minimatch?.${G}('x')`, `const { ${G} } = fs?.readJson('x');`, `const { ${G} } = fs?.outra;`, `opcoes?.${G}`, "fs?.readFileSync('x')"]) {
        assert.deepEqual(padroes.verificarR1('backend/x.js', trecho), [], `não devia contar: ${trecho}`);
    }

    // R4: fetch cru com '?.' (também com o '(' na linha de baixo).
    const r4 = ["fetch?.('/api/x')", "window.fetch?.('/api/x')", "window?.fetch('/api/x')", "window?.['fetch']?.('/x')", "globalThis?.fetch?.('/x')", 'const r = await fetch?.', "  ('/api/y')", "await fetch('/z'); window.fetch('/w')"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR4('web/src/lib/x.js', r4)), [1, 2, 3, 4, 5, 6, 8, 8]);
    const r4ok = ["api?.get('/x')", 'obj.fetchData?.()', 'this.fetch?.()', 'refetch?.()', 'const f = cond ? fetch : null', "const s = 'fetch?.(x)'"].join('\n');
    assert.deepEqual(padroes.verificarR4('web/src/lib/x.js', r4ok), []);

    // R5: caixa do navegador com '?.'.
    const r5 = ["window.confirm?.('x')", "window?.confirm('x')", "if (window.confirm?.('Imprimir?')) x()", "window?.['alert']('x')", "globalThis.prompt?.('?')", "confirm?.('x')", "window.confirm('y')"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', r5)), [1, 2, 3, 4, 5, 6, 7]);
    const r5ok = ['onConfirm?.()', 'dialog?.confirm()', 'props.alert?.()', 'useConfirm?.()', '<p>Use o alert?.(x) só no texto</p>'].join('\n');
    assert.deepEqual(padroes.verificarR5('web/src/features/x/Tela.jsx', r5ok), []);
    assert.deepEqual(padroes.verificarR5('web/src/features/x/Tela.jsx', 'function confirm() {}\nconfirm?.()'), [], 'função própria com o nome não é a caixa');

    // R6: impressão direta com '?.'.
    const r6 = ['window.print?.()', 'win?.print()', 'iframe.contentWindow?.print()', "janela?.['print']()", 'window?.print?.()', 'window.print()'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR6('web/src/features/x/Tela.jsx', r6)), [1, 2, 3, 4, 5, 6]);
    const r6ok = ['printDocument?.({ titulo })', 'doc?.printable', 'console?.print?.()', 'opcoes?.printMode', 'printDocument({ titulo })'].join('\n');
    assert.deepEqual(padroes.verificarR6('web/src/features/x/Tela.jsx', r6ok), []);
    assert.deepEqual(padroes.verificarR6('web/src/lib/printDocument.js', r6), [], 'printDocument.js é o lugar da impressão');

    // O caso da revisão, pelo comando: com a dívida vazia, reprova (antes saía com 0).
    const raiz = repoDeMentira(t, {
        'backend/utils/listaOpcional.js': `const fs = require('node:fs');\nmodule.exports = async () => fs.promises?.${G}('*.js');\n`,
        'web/src/features/x/Imprimir.jsx': "export function imprimir(janela) {\n  if (window.confirm?.('Imprimir?')) janela?.print()\n  return window.fetch?.('/api/x')\n}\n",
    });
    const saida = rodarJson(raiz);
    assert.equal(saida.status, 1);
    assert.deepEqual(saida.resumo.falhas.map(falha => `${falha.regra} ${falha.arquivo}`).sort(), ['R1 backend/utils/listaOpcional.js', 'R4 web/src/features/x/Imprimir.jsx', 'R5 web/src/features/x/Imprimir.jsx', 'R6 web/src/features/x/Imprimir.jsx']);
});

test('[UC-PADROES-001] R9 e R10: tela grande sem teste, espaço no fim da linha e CRLF gravado no git', () => {
    const grande = linhas(padroes.LIMITE_R9 + 1);
    assert.equal(padroes.verificarR9('web/src/features/x/Grande.jsx', grande, () => false).length, 1);
    assert.equal(padroes.verificarR9('web/src/features/x/Grande.jsx', grande, rel => rel === 'web/src/features/x/Grande.test.jsx').length, 0);
    assert.equal(padroes.verificarR9('web/src/features/x/Pequena.jsx', linhas(padroes.LIMITE_R9), () => false).length, 0);
    assert.equal(padroes.contarLinhas('a\nb\n'), 2);
    assert.equal(padroes.contarLinhas('a\r\nb'), 2);
    assert.equal(padroes.contarLinhas(''), 0);

    const r10 = ['const a = 1; ', 'const b = 2;', '\t', 'const c = 3;\t// ' + PERMITIDO + ': exemplo'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR10('backend/x.js', r10)), [1, 3]);
    // A cópia de trabalho com CRLF (Windows com core.autocrlf) não conta: só o índice do git.
    assert.deepEqual(padroes.verificarR10('backend/x.js', 'const a = 1;\r\nconst b = 2;\r\n'), []);
    const eol = ['i/lf    w/crlf  attr/                 \tbackend/a.js', 'i/crlf  w/crlf  attr/                 \tbackend/b.js', 'i/mixed w/mixed attr/                 \tweb/src/c d.jsx', ''].join('\0');
    assert.deepEqual([...padroes.lerSaidaEol(eol)], ['backend/b.js', 'web/src/c d.jsx']);
});

test('[UC-PADROES-001] o repositório de mentira: pastas de dados, node_modules e fixtures ficam de fora', t => {
    const raiz = repoDeMentira(t, {
        'web/src/features/x/Tela.jsx': "import Nada from './nada.js'\nexport default () => <p style={{ color: '#fff' }}>x</p>\n",
        'node_modules/pacote/index.js': "const a = require('a');\n",
        'web/dist/assets/x.js': "fetch('/x')\n",
        'data/uploads/x.md': `${MARCA_ABRE} HEAD\n`,
        'content/Apostila.md': `${MARCA_ABRE} HEAD\n`,
        'test/fixtures/l4u/app.js': "const nunca = require('x'); fetch('/y');  \n",
        'test/fixtures/l4u/LEIAME.md': `${MARCA_FECHA} x\n`,
        'servidor.log': `${MARCA_ABRE} HEAD\n`,
    });
    const resultado = padroes.verificar({ raiz });
    assert.deepEqual(resultado.contagens.R3, { 'web/src/features/x/Tela.jsx': 1 });
    assert.deepEqual(resultado.contagens.R7, { 'web/src/features/x/Tela.jsx': 1 });
    assert.deepEqual(resultado.contagens.R4, {});
    assert.deepEqual(resultado.contagens.R10, {});
    assert.deepEqual(resultado.itens.R2.map(item => item.arquivo), ['test/fixtures/l4u/LEIAME.md'], 'a R2 olha as fixtures (arquivos versionados), não os dados');
});

test('[UC-PADROES-002] a dívida só reprova quando sobe; o --atualizar recusa o que subiria', t => {
    const raiz = repoDeMentira(t, {
        'web/src/features/x/Tela.jsx': "export default () => <p style={{ color: '#fff' }}>x</p>\n",
        'backend/utils/x.js': "const fs = require('node:fs');\nmodule.exports = 1;\n",
    });
    // Sem a dívida: o arquivo falta e os itens reprovam.
    let saida = rodarJson(raiz);
    assert.equal(saida.status, 1);
    assert.ok(saida.resumo.problemas.some(problema => problema.endsWith('não existe.')));
    assert.deepEqual(saida.resumo.falhas.map(falha => `${falha.regra} ${falha.arquivo}`), ['R3 backend/utils/x.js', 'R7 web/src/features/x/Tela.jsx']);

    // --atualizar sem --permitir-novas: recusa e não grava.
    saida = rodarJson(raiz, '--atualizar');
    assert.equal(saida.status, 1);
    assert.equal(saida.resumo.atualizada, null);
    assert.equal(fs.existsSync(path.join(raiz, padroes.DIVIDA_RELATIVA)), false);
    assert.equal(rodar(raiz, '--permitir-novas').status, 2, '--permitir-novas sozinho é opção errada');

    // Criação da dívida.
    saida = rodarJson(raiz, '--atualizar', '--permitir-novas');
    assert.equal(saida.status, 0);
    assert.equal(saida.resumo.atualizada, 'test/qualidade/padroes-divida.json');
    const arquivoDivida = path.join(raiz, padroes.DIVIDA_RELATIVA);
    const texto = fs.readFileSync(arquivoDivida, 'utf8');
    const divida = JSON.parse(texto);
    assert.deepEqual(divida.regras.R3, { 'backend/utils/x.js': 1 });
    assert.deepEqual(divida.regras.R7, { 'web/src/features/x/Tela.jsx': 1 });
    assert.equal(divida.r8.ativa, false);
    assert.equal(padroes.textoDaDivida(padroes.lerDivida(arquivoDivida).divida), texto, 'a dívida sai no formato canônico');
    assert.equal(rodar(raiz).status, 0);

    // Item a mais no mesmo arquivo e arquivo novo: reprovam, com a linha.
    escrever(raiz, {
        'web/src/features/x/Tela.jsx': "export default () => <p style={{ color: '#fff', background: '#000' }}>x</p>\n",
        'web/src/features/y/Nova.jsx': "export default () => { window.print(); return null }\n",
    });
    let cli = rodar(raiz);
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /R7 web\/src\/features\/x\/Tela\.jsx: 2 \(cor hexadecimal em \.jsx\), o máximo é 1 \(linhas 1, 1\)/);
    assert.match(cli.stderr, /R6 web\/src\/features\/y\/Nova\.jsx: 1 .*o máximo é 0 \(linha 1\).*printDocument/);
    saida = rodarJson(raiz, '--atualizar');
    assert.equal(saida.status, 1, 'a dívida só diminui');
    assert.deepEqual(saida.resumo.subiram.map(item => `${item.regra} ${item.arquivo} ${item.permitidos}->${item.achados}`), ['R6 web/src/features/y/Nova.jsx 0->1', 'R7 web/src/features/x/Tela.jsx 1->2']);
    assert.equal(fs.readFileSync(arquivoDivida, 'utf8'), texto, 'nada foi gravado');

    // Exceção justificada na linha: não conta.
    escrever(raiz, {
        'web/src/features/x/Tela.jsx': "export default () => <p style={{ color: '#fff' }}>x</p>\n",
        'web/src/features/y/Nova.jsx': `export default () => { window.print(); return null } // ${PERMITIDO}: impressão do navegador de teste\n`,
    });
    assert.equal(rodar(raiz).status, 0);

    // Correção: só aviso, sem editar a dívida; o --atualizar aperta.
    escrever(raiz, { 'backend/utils/x.js': 'module.exports = 1;\n' });
    cli = rodar(raiz);
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /Aviso: R3 backend\/utils\/x\.js baixou de 1 para 0/);
    saida = rodarJson(raiz, '--atualizar');
    assert.equal(saida.status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(arquivoDivida, 'utf8')).regras.R3, {});

    // R1 e R2 reprovam sempre e não entram na dívida, nem com --permitir-novas.
    escrever(raiz, { 'backend/utils/y.js': `module.exports = ${PROMISE_WR};\n`, 'docs/x.md': `${MARCA_ABRE} HEAD\n` });
    cli = rodar(raiz);
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /R1 backend\/utils\/y\.js:1: API ou opção fora do Node 20\.19/);
    assert.match(cli.stderr, /R2 docs\/x\.md:1: marcador de conflito/);
    saida = rodarJson(raiz, '--atualizar', '--permitir-novas');
    assert.equal(saida.status, 1);
    assert.equal(saida.resumo.atualizada, null);
    const comR1 = JSON.parse(fs.readFileSync(arquivoDivida, 'utf8'));
    comR1.regras.R1 = { 'backend/utils/y.js': 1 };
    fs.writeFileSync(arquivoDivida, JSON.stringify(comR1));
    assert.ok(rodarJson(raiz).resumo.problemas.includes('R1 não tem dívida (tolerância zero).'));
});

test('[UC-PADROES-002] R8: só lista até a J0; com os tetos gravados, arquivo grande não cresce', t => {
    const limite = padroes.LIMITE_R8;
    const raiz = repoDeMentira(t, {
        'backend/routes/grande.js': linhas(limite + 50),
        'backend/routes/medio.js': linhas(limite - 10),
        // Código de teste fica fora da R8 (o teste cresce com o código).
        'test/support/fora.js': linhas(limite + 200),
        'web/src/features/admin/Tela.jsx': linhas(limite + 5),
        'web/src/features/admin/Tela.test.jsx': linhas(limite + 400),
    });
    assert.equal(rodar(raiz, '--atualizar', '--permitir-novas').status, 0);
    const arquivoDivida = path.join(raiz, padroes.DIVIDA_RELATIVA);

    // Informativa: lista e não reprova, nem quando cresce.
    escrever(raiz, { 'backend/routes/grande.js': linhas(limite + 90) });
    let saida = rodarJson(raiz);
    assert.equal(saida.status, 0);
    assert.equal(saida.resumo.r8.ativa, false);
    assert.deepEqual(saida.resumo.r8.arquivos.map(item => `${item.arquivo} ${item.linhas}`), [`backend/routes/grande.js ${limite + 90}`, `web/src/features/admin/Tela.jsx ${limite + 5}`]);
    const cli = rodar(raiz);
    assert.match(cli.stdout, /R8 \(só informativa até a J0\): backend\/routes\/grande\.js 890, web\/src\/features\/admin\/Tela\.jsx 805\./);
    assert.match(cli.stdout, new RegExp(`Para gravar os tetos e ligar a R8 \\(integradora, na J0\\): ${padroes.COMO_LIGAR_R8.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.equal(saida.resumo.r8.comoLigar, padroes.COMO_LIGAR_R8);
    assert.match(padroes.COMO_LIGAR_R8, /--atualizar --gravar-tetos-r8$/);
    // O --atualizar sozinho não liga a R8 e diz isso em voz alta (o plano da J0 fala em
    // "--atualizar"; quem rodar só ele fica sabendo que falta o --gravar-tetos-r8).
    const sozinho = rodar(raiz, '--atualizar');
    assert.equal(sozinho.status, 0);
    assert.match(sozinho.stderr, /ATENÇÃO: a R8 continua só informativa .*--atualizar --gravar-tetos-r8/);
    assert.equal(JSON.parse(fs.readFileSync(arquivoDivida, 'utf8')).r8.ativa, false);
    assert.match(JSON.parse(fs.readFileSync(arquivoDivida, 'utf8')).r8._leiame, /--atualizar --gravar-tetos-r8/);
    assert.equal(rodarJson(raiz, '--atualizar').resumo.alertas.length, 1);

    // J0: a integradora grava os tetos e liga a R8, num comando só.
    saida = rodarJson(raiz, '--atualizar', '--gravar-tetos-r8');
    assert.deepEqual(saida.resumo.alertas, []);
    assert.equal(saida.resumo.r8.comoLigar, undefined);
    assert.equal(saida.status, 0);
    let divida = JSON.parse(fs.readFileSync(arquivoDivida, 'utf8'));
    assert.equal(divida.r8.ativa, true);
    assert.deepEqual(divida.r8.tetos, { 'backend/routes/grande.js': limite + 90, 'web/src/features/admin/Tela.jsx': limite + 5 });

    // Crescer reprova; arquivo que passa de 800 sem teto também.
    escrever(raiz, { 'backend/routes/grande.js': linhas(limite + 91), 'backend/routes/medio.js': linhas(limite + 1) });
    saida = rodarJson(raiz);
    assert.equal(saida.status, 1);
    assert.deepEqual(saida.resumo.falhas.map(falha => `${falha.regra} ${falha.arquivo} ${falha.achados}/${falha.permitidos}`), [`R8 backend/routes/grande.js ${limite + 91}/${limite + 90}`, `R8 backend/routes/medio.js ${limite + 1}/${limite}`]);
    assert.match(saida.resumo.falhas[0].texto, /extraia antes um painel ou hook/);
    assert.equal(rodar(raiz, '--atualizar').status, 1, 'o teto só desce');
    assert.equal(rodar(raiz, '--gravar-tetos-r8').status, 1, 'regravar os tetos também não sobe sem --permitir-novas');

    // Encolher: aviso; o --atualizar baixa o teto e tira quem ficou abaixo de 800.
    escrever(raiz, { 'backend/routes/grande.js': linhas(limite + 20), 'backend/routes/medio.js': linhas(limite - 10), 'web/src/features/admin/Tela.jsx': linhas(limite - 1) });
    saida = rodarJson(raiz);
    assert.equal(saida.status, 0);
    assert.ok(saida.resumo.avisos.some(aviso => aviso.regra === 'R8' && aviso.arquivo === 'backend/routes/grande.js' && aviso.achados === limite + 20));
    assert.equal(rodar(raiz, '--atualizar').status, 0);
    divida = JSON.parse(fs.readFileSync(arquivoDivida, 'utf8'));
    assert.equal(divida.r8.ativa, true);
    assert.deepEqual(divida.r8.tetos, { 'backend/routes/grande.js': limite + 20 });
});

// Ajuste da J0: a R8 olhava só backend/routes e web/src/features e deixava sem teto
// web/src/lib/markdownSerializer.js (1004 linhas), backend/database.js, backend/utils/* etc.
// Agora vale o contrato K5 inteiro: todo arquivo de código acima de 800 linhas não cresce.
test('[UC-PADROES-002] R8: olha todo o código de backend/, web/ e scripts/; testes, fixtures e material ficam de fora', t => {
    const limite = padroes.LIMITE_R8;
    const dentro = {
        'backend/routes/rota.js': limite + 1,
        'backend/database.js': limite + 2,
        'backend/utils/regra.js': limite + 3,
        'backend/scripts/cli.js': limite + 4,
        'web/src/lib/serializador.js': limite + 5,
        'web/src/components/ui/Grande.jsx': limite + 6,
        'web/src/features/admin/Tela.jsx': limite + 7,
        'web/scripts/medir.mjs': limite + 8,
        'scripts/qualidade/ferramenta.cjs': limite + 9,
    };
    const fora = {
        'web/src/lib/serializador.test.js': limite + 100,
        'web/src/features/admin/Tela.test.jsx': limite + 100,
        'web/src/components/ui/Grande.test.jsx': limite + 100,
        'test/e2e/support/ajuda.js': limite + 100,
        'test/fixtures/pacote/simulador.js': limite + 100,
        'docs/exemplo.js': limite + 100,
    };
    const arquivos = { 'web/src/lib/pequeno.js': linhas(limite) };
    for (const [rel, n] of Object.entries({ ...dentro, ...fora })) arquivos[rel] = linhas(n);
    const raiz = repoDeMentira(t, arquivos);
    for (const rel of Object.keys(dentro)) assert.equal(padroes.ehDaR8(rel), true, rel);
    for (const rel of [...Object.keys(fora), 'content/curso/simulador.js', 'web/src/styles/tema.css']) assert.equal(padroes.ehDaR8(rel), false, rel);
    assert.deepEqual(padroes.PASTAS_R8, ['backend/', 'web/', 'scripts/']);

    // A integradora grava os tetos (tamanho de hoje, nunca maior) e liga a R8.
    assert.equal(rodar(raiz, '--atualizar', '--gravar-tetos-r8', '--permitir-novas').status, 0);
    const arquivoDivida = path.join(raiz, padroes.DIVIDA_RELATIVA);
    const divida = JSON.parse(fs.readFileSync(arquivoDivida, 'utf8'));
    assert.equal(divida.r8.ativa, true);
    assert.deepEqual(divida.r8.tetos, Object.fromEntries(Object.entries(dentro).sort(([a], [b]) => (a < b ? -1 : 1))));
    assert.match(divida.r8._leiame, /backend\/, web\/ ou scripts\/ \(fora dos testes\)/);
    assert.equal(rodarJson(raiz).status, 0);

    // Uma linha a mais na biblioteca da tela, no registro de tabelas ou na ferramenta reprova;
    // no teste, na fixture ou no material, não.
    const cresce = { 'web/src/lib/serializador.js': limite + 6, 'backend/database.js': limite + 3, 'scripts/qualidade/ferramenta.cjs': limite + 10 };
    const testeCresce = { 'web/src/lib/serializador.test.js': limite + 300, 'test/e2e/support/ajuda.js': limite + 300, 'test/fixtures/pacote/simulador.js': limite + 300, 'docs/exemplo.js': limite + 300 };
    escrever(raiz, Object.fromEntries(Object.entries({ ...cresce, ...testeCresce }).map(([rel, n]) => [rel, linhas(n)])));
    let saida = rodarJson(raiz);
    assert.equal(saida.status, 1);
    assert.deepEqual(saida.resumo.falhas.map(falha => `${falha.regra} ${falha.arquivo} ${falha.achados}/${falha.permitidos}`), [
        `R8 backend/database.js ${limite + 3}/${limite + 2}`,
        `R8 scripts/qualidade/ferramenta.cjs ${limite + 10}/${limite + 9}`,
        `R8 web/src/lib/serializador.js ${limite + 6}/${limite + 5}`,
    ]);
    assert.match(saida.resumo.falhas[0].texto, /extraia antes um painel ou hook \(tela\) ou um módulo \(servidor\)/);

    // Arquivo de código novo (ou que estava abaixo de 800) sem teto reprova quando passa de 800.
    escrever(raiz, { ...Object.fromEntries(Object.entries(cresce).map(([rel]) => [rel, linhas(dentro[rel])])), 'web/src/lib/pequeno.js': linhas(limite + 1), 'backend/utils/novo.js': linhas(limite + 40) });
    saida = rodarJson(raiz);
    assert.equal(saida.status, 1);
    assert.deepEqual(saida.resumo.falhas.map(falha => `${falha.regra} ${falha.arquivo} ${falha.achados}/${falha.permitidos}`), [
        `R8 backend/utils/novo.js ${limite + 40}/${limite}`,
        `R8 web/src/lib/pequeno.js ${limite + 1}/${limite}`,
    ]);
});

test('[UC-PADROES-002] R10: arquivo gravado no git com CRLF conta; a cópia de trabalho com CRLF não', t => {
    if (!temGit()) {
        t.skip('sem git nesta máquina');
        return;
    }
    const raiz = repoDeMentira(t, {
        'backend/crlf.js': 'const a = 1;\r\nmodule.exports = a;\r\n',
        'backend/lf.js': 'module.exports = 2;\n',
    });
    git(raiz, 'init', '-q');
    git(raiz, 'add', '.');
    const resultado = padroes.verificar({ raiz });
    assert.equal(resultado.crlfConferido, true);
    assert.deepEqual(resultado.contagens.R10, { 'backend/crlf.js': 1 });

    // Sem git (pasta solta): a metade do CRLF não é conferida e o resumo diz isso.
    const solta = repoDeMentira(t, { 'backend/crlf.js': 'const a = 1;\r\nmodule.exports = a;\r\n' });
    const semGit = padroes.verificar({ raiz: solta });
    assert.deepEqual(semGit.contagens.R10, {});
});

test('[UC-PADROES-002] com git: versionados (content/ e data/ inclusive) e os novos das pastas do código; cópias soltas e pastas de fora não', t => {
    if (!temGit()) {
        t.skip('sem git nesta máquina');
        return;
    }
    const raiz = repoDeMentira(t, {
        '.gitignore': 'backend/segredo.js\n',
        'content/Apostila.md': `# Apostila\n${MARCA_ABRE} HEAD\n`,
        'data/notas.csv': `${MARCA_FECHA} x\n`,
        'web/package.json': '{ "type": "module" }\n',
        'web/src/lib/esm.js': 'export const a = 1;\n',
        'backend/esm-solto.js': "import x from 'y';\nexport default x;\n",
        'backend/cjs.js': 'module.exports = 1;\n',
        'backend/usa.js': [
            "const { a } = require('../web/src/lib/esm.js');",
            "const b = require('./esm-solto');",
            "const c = require('./cjs');",
            'module.exports = [a, b, c];',
        ].join('\n') + '\n',
    });
    git(raiz, 'init', '-q');
    git(raiz, 'add', '.');
    escrever(raiz, {
        'backend/novo.js': "const nunca = require('x');\nmodule.exports = 1;\n",
        'backend/segredo.js': "const nunca = require('x');\nmodule.exports = 1;\n",
        'backend/routes/admin (1).js': "const nunca = require('x');\nmodule.exports = 1;\n",
        'backend/routes/admin - Cópia.js': "const nunca = require('x');\nmodule.exports = 1;\n",
        'backup-antigo/backend/x.js': `const nunca = require('x');\n${MARCA_ABRE} HEAD\n`,
        'content/solta.md': `${MARCA_ABRE} HEAD\n`,
    });
    const lista = padroes.listarArquivosDoGit(raiz);
    assert.ok(lista.includes('content/Apostila.md') && lista.includes('backend/novo.js'));
    for (const fora of ['backend/segredo.js', 'backend/routes/admin (1).js', 'backend/routes/admin - Cópia.js', 'backup-antigo/backend/x.js', 'content/solta.md']) assert.ok(!lista.includes(fora), fora);

    const resultado = padroes.verificar({ raiz });
    assert.equal(resultado.listagem, 'git');
    assert.deepEqual(resultado.itens.R2.map(item => `${item.arquivo}:${item.linha}`), ['content/Apostila.md:2', 'data/notas.csv:1'], 'marcador em arquivo versionado, também em content/ e data/');
    assert.deepEqual(resultado.contagens.R3, { 'backend/novo.js': 1 }, 'arquivo novo da pasta do código conta antes do git add');
    assert.deepEqual(resultado.itens.R1.map(item => `${item.arquivo}:${item.linha} ${item.detalhe}`), [
        'backend/usa.js:1 require de ESM (../web/src/lib/esm.js)',
        'backend/usa.js:2 require de ESM (./esm-solto)',
    ]);

    // Pasta dentro de outro repositório não é a raiz dele: vale a lista da pasta.
    const dentro = path.join(raiz, 'backup-antigo');
    assert.equal(padroes.listarArquivosDoGit(dentro), null);
    assert.equal(padroes.verificar({ raiz: dentro }).listagem, 'pasta');
});

test('[UC-PADROES-003] o repositório: R1 e R2 zerados, dívida bem formada e nada acima dela', t => {
    const resultado = padroes.verificar({ raiz: RAIZ });
    // Tolerância zero (APIs fora do Node 20.19 e marcadores de conflito).
    assert.deepEqual(resultado.itens.R1.map(item => `${item.arquivo}:${item.linha} ${item.trecho}`), []);
    assert.deepEqual(resultado.itens.R2.map(item => `${item.arquivo}:${item.linha}`), []);
    // A exceção do R1 é só o script de cobertura, que não está em suíte nenhuma.
    const pacote = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8'));
    for (const [nome, comando] of Object.entries(pacote.scripts)) {
        if (comando.includes(`--${'experimental'}`)) assert.equal(nome, 'test:coverage:backend', nome);
    }
    assert.ok(resultado.arquivos > 500, `poucos arquivos olhados (${resultado.arquivos}): a varredura perdeu pastas?`);

    const arquivoDivida = path.join(RAIZ, padroes.DIVIDA_RELATIVA);
    const { divida, problemas } = padroes.lerDivida(arquivoDivida);
    assert.deepEqual(problemas, []);
    assert.equal(fs.readFileSync(arquivoDivida, 'utf8').replace(/\r\n/g, '\n'), padroes.textoDaDivida(divida), 'a dívida fica no formato do --atualizar (em ordem, sem chave a mais)');
    // Desde a J0 a R8 reprova: os tetos foram gravados sobre a fundação juntada.
    assert.equal(divida.r8.ativa, true, 'a R8 foi ligada na J0 e não volta a ser só informativa');
    // E vale para todo o código (contrato K5), não só para backend/routes e web/src/features:
    // contado aqui por conta própria, todo arquivo de código de backend/, web/ e scripts/ fora
    // dos testes com mais de 800 linhas tem teto (web/src/lib/markdownSerializer.js,
    // backend/database.js, backend/utils/gradebook.js...).
    const codigo = /\.(?:[cm]?js|jsx)$/;
    const deTeste = rel => /\.(?:test|spec)\.[cm]?jsx?$/.test(rel) || rel.startsWith('test/');
    const grandesSemTeto = (padroes.listarArquivosDoGit(RAIZ) || padroes.listarArquivos(RAIZ))
        .filter(rel => codigo.test(rel) && !deTeste(rel) && ['backend/', 'web/', 'scripts/'].some(pasta => rel.startsWith(pasta)))
        .filter(rel => fs.existsSync(path.join(RAIZ, rel)))
        .map(rel => ({ rel, n: padroes.contarLinhas(fs.readFileSync(path.join(RAIZ, rel), 'utf8')) }))
        .filter(({ rel, n }) => n > padroes.LIMITE_R8 && !(divida.r8.tetos[rel] >= padroes.LIMITE_R8))
        .map(({ rel, n }) => `${rel} ${n}`);
    assert.deepEqual(grandesSemTeto, [], 'arquivo de código acima de 800 linhas sem teto na R8');

    const { falhas, avisos, r8 } = padroes.compararComDivida(resultado, divida);
    for (const aviso of avisos) {
        if (aviso.regra === 'R8' && aviso.achados === null) t.diagnostic(`R8 ${aviso.arquivo}: está nos tetos e não passa mais de ${padroes.LIMITE_R8} linhas.`);
        else t.diagnostic(`${aviso.regra} ${aviso.arquivo} baixou de ${aviso.permitidos} para ${aviso.achados}: a dívida é apertada na próxima junção.`);
    }
    t.diagnostic(`R8 ${divida.r8.ativa ? 'ligada' : 'só informativa até a J0'}: ${r8.map(item => `${item.arquivo} ${item.linhas}${item.teto ? `/${item.teto}` : ''}`).join(', ')}`);
    const textos = falhas.map(falha => {
        const linhasFalha = falha.linhas.length ? ` (linhas ${falha.linhas.join(', ')})` : '';
        return `${falha.regra} ${falha.arquivo}: ${falha.achados}, máximo ${falha.permitidos}${linhasFalha} — ${padroes.DESCRICOES[falha.regra]}`;
    });
    assert.deepEqual(textos, [], 'código novo não cria item novo (contrato K3). Corrija, ou justifique na linha com o comentário "padroes-permitido: <motivo>". Detalhes: node scripts/qualidade/verificar-padroes.js');
});
