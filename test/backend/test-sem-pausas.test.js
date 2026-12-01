'use strict';

// Guarda das pausas fixas nos testes (fase 3, A23 / P6-S11; ENG-14). Antes, 37 arquivos
// (e depois mais de cem) esperavam 300 a 1500 ms no fim, "para a fila de gravação
// terminar", antes do db.close(); o db.close() já grava o que falta e espera a fila
// (backend/utils/dbWriter.js close), e db.flush() espera as gravações pedidas até ali. Uma
// pausa fixa deixa a suíte lenta numa máquina rápida e quebra numa máquina lenta: espere o
// estado (db.flush(), a resposta do pedido, o relógio passado ao cálculo) e, na e2e, os
// pedidos (test/e2e/support/esperas.js).
//
// Reprova pausa fixa de 700 ms ou mais em test/ e nos testes de web/src, sem o comentário
// "// pausa necessária: <motivo>" na mesma linha ou logo acima. Conta como pausa:
//   - setTimeout(resolve, N) e setTimeout(() => resolve(), N);
//   - um ajudante do arquivo do tipo `const wait = ms => new Promise(r => setTimeout(r, ms))`
//     chamado com N (wait(1500));
//   - page.waitForTimeout(N) (Playwright);
//   - setTimeout(N) de node:timers/promises (também timers.setTimeout(N) e promisify(setTimeout));
//   - setTimeout(x, N) em que x é o resolvedor da new Promise logo acima, com qualquer nome.
// N pode ser literal (1500, 1_500, 1e3), conta simples ou constante do arquivo.
// Não conta: o limite de uma corrida (Promise.race([..., wait(10000)])), o temporizador
// que rejeita ou derruba (setTimeout(() => reject(...), 30000)) e test.setTimeout(N).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const LIMIT_MS = 700;
// A isenção precisa do motivo depois dos dois-pontos.
const EXEMPT = /pausa necessária:\s*\S/;
const SELF = path.resolve(__filename);
const RESOLVERS = '(?:resolve|res|r|done|ok|next)';
const EXPR = '([^(),;]+?)';

function lineOf(text, index) {
    let line = 1;
    for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) line += 1;
    return line;
}

// Constantes numéricas do arquivo (const PAUSA_MS = 1500, const LIMITE = 2 * 1000).
function numericConstants(text) {
    const constants = new Map();
    const re = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*((?:[\d_.\s*+-]|(?<=\d)[eE])+?)\s*[;\n]/g;
    let match;
    while ((match = re.exec(text))) {
        const value = evaluate(match[2], new Map());
        if (value !== null) constants.set(match[1], value);
    }
    return constants;
}

// Valor de uma expressão simples (1500, 1_500, 2 * 1000, PAUSA_MS + 100); null quando não
// dá para saber (parâmetro de função, expressão com chamada).
function evaluate(expression, constants) {
    let source = String(expression).trim().replace(/(\d)_(?=\d)/g, '$1');
    if (!source) return null;
    // Notação 1e3 (o "e" grudado no número não é nome de constante).
    source = source.replace(/(?<![\w$.])[A-Za-z_$][\w$]*/g, name => (constants.has(name) ? String(constants.get(name)) : '\u0000'));
    if (source.includes('\u0000')) return null;
    if (!/^(?:[\d.\s*+\-/]|(?<=\d)[eE](?=[+-]?\d))+$/.test(source)) return null;
    try {
        const value = Function(`"use strict"; return (${source});`)();
        return Number.isFinite(value) ? value : null;
    } catch (e) {
        return null;
    }
}

// Ajudantes de pausa definidos no arquivo: nomes de `x => new Promise(r => setTimeout(r, x))`
// e de `function x(ms) { return new Promise(r => setTimeout(r, ms)); }`.
function pauseHelpers(text) {
    const names = new Set();
    const arrow = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*(?:(?:return|await)\s+)?new\s+Promise\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*setTimeout\(\s*(?:\3|\(\s*\)\s*=>\s*\3\(\s*\))\s*,\s*\2\s*\)/g;
    const declared = /\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*(?:return|await)\s+new\s+Promise\(\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*setTimeout\(\s*(?:\3|\(\s*\)\s*=>\s*\3\(\s*\))\s*,\s*\2\s*\)/g;
    // const sleep = promisify(setTimeout) / util.promisify(setTimeout).
    const promisified = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?promisify\(\s*setTimeout\s*\)/g;
    let match;
    while ((match = arrow.exec(text))) names.add(match[1]);
    while ((match = declared.exec(text))) names.add(match[1]);
    while ((match = promisified.exec(text))) names.add(match[1]);
    return names;
}

// Nome local do setTimeout de node:timers/promises, quando o arquivo o usa.
function timersPromisesNames(text) {
    const names = new Set();
    const required = /\{([^}]*)\}\s*=\s*require\(\s*['"](?:node:)?timers\/promises['"]\s*\)/g;
    const imported = /import\s*\{([^}]*)\}\s*from\s*['"](?:node:)?timers\/promises['"]/g;
    let match;
    for (const re of [required, imported]) {
        while ((match = re.exec(text))) {
            match[1].split(',').map(part => part.trim()).filter(Boolean).forEach(part => {
                const renamed = /^setTimeout\s*(?::|\bas\b)\s*([A-Za-z_$][\w$]*)$/.exec(part);
                if (renamed) names.add(renamed[1]);
                else if (part === 'setTimeout') names.add('setTimeout');
            });
        }
    }
    return names;
}

// Nome do módulo inteiro de node:timers/promises (const timers = require('timers/promises')),
// para contar timers.setTimeout(N).
function timersPromisesNamespaces(text) {
    const names = new Set();
    const required = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"](?:node:)?timers\/promises['"]\s*\)/g;
    const imported = /import\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from\s*['"](?:node:)?timers\/promises['"]/g;
    let match;
    for (const re of [required, imported]) {
        while ((match = re.exec(text))) names.add(match[1]);
    }
    return names;
}

// A chamada está dentro de um Promise.race(...) ainda aberto (é o limite de uma corrida):
// conta os parênteses desde o Promise.race( até a chamada, com ou sem lista.
function insideRace(text, index) {
    const start = text.lastIndexOf('Promise.race(', index);
    if (start === -1 || index - start > 400) return false;
    let depth = 0;
    for (const char of text.slice(start + 'Promise.race'.length, index)) {
        if (char === '(') depth += 1;
        else if (char === ')') depth -= 1;
        if (depth === 0) return false; // o Promise.race( fechou antes da chamada
    }
    return depth > 0;
}

// O comentário "// pausa necessária: <motivo>" na linha da pausa ou no bloco de
// comentários logo acima do comando.
function exempted(lines, lineNumber) {
    if (EXEMPT.test(lines[lineNumber - 1])) return true;
    let index = lineNumber - 2;
    // Linhas do mesmo comando (a pausa dentro de um bloco aberto mais acima não conta).
    while (index >= 0 && lines[index].trim().startsWith('//')) {
        if (EXEMPT.test(lines[index])) return true;
        index -= 1;
    }
    return false;
}

// Pausas fixas de LIMIT_MS ou mais em um texto: [{ line, ms, code }].
function findFixedPauses(text) {
    const constants = numericConstants(text);
    const lines = text.split('\n');
    const found = [];
    const seen = new Set();
    const add = (index, expression) => {
        const ms = evaluate(expression, constants);
        if (ms === null || ms < LIMIT_MS) return;
        if (insideRace(text, index)) return;
        const line = lineOf(text, index);
        if (exempted(lines, line)) return;
        const key = `${line}:${index}`;
        if (seen.has(key)) return;
        seen.add(key);
        found.push({ line, ms, code: lines[line - 1].trim() });
    };
    const patterns = [
        new RegExp(`(?<![\\w$.])setTimeout\\(\\s*${RESOLVERS}\\s*,\\s*${EXPR}\\s*\\)`, 'g'),
        new RegExp(`(?<![\\w$.])setTimeout\\(\\s*(?:async\\s*)?\\(\\s*\\)\\s*=>\\s*\\{?\\s*${RESOLVERS}\\(\\s*\\)\\s*;?\\s*\\}?\\s*,\\s*${EXPR}\\s*\\)`, 'g'),
        new RegExp(`\\.waitForTimeout\\(\\s*${EXPR}\\s*\\)`, 'g'),
    ];
    // Resolvedor com outro nome: new Promise(x => ... setTimeout(x, N)) ou
    // new Promise(function (x) { ... }), perto. A posição
    // (linha, corrida, isenção) é a do setTimeout.
    const namedResolver = new RegExp(`new\\s+Promise\\(\\s*(?:async\\s*)?(?:function\\s*)?\\(?\\s*([A-Za-z_$][\\w$]*)\\s*(?:,[^)]*)?\\)?\\s*(?:=>|\\{)[\\s\\S]{0,120}?(?<![\\w$.])setTimeout\\(\\s*\\1\\s*,\\s*${EXPR}\\s*\\)`, 'g');
    let named;
    while ((named = namedResolver.exec(text))) {
        add(named.index + named[0].lastIndexOf('setTimeout('), named[2]);
        namedResolver.lastIndex = named.index + 1;
    }
    pauseHelpers(text).forEach(name => {
        const escaped = name.replace(/\$/g, '\\$');
        patterns.push(new RegExp(`(?<![\\w$.])${escaped}\\(\\s*${EXPR}\\s*\\)`, 'g'));
    });
    timersPromisesNamespaces(text).forEach(name => {
        const escaped = name.replace(/\$/g, '\\$');
        patterns.push(new RegExp(`(?<![\\w$.])${escaped}\\.setTimeout\\(\\s*${EXPR}\\s*[,)]`, 'g'));
    });
    timersPromisesNames(text).forEach(name => {
        const escaped = name.replace(/\$/g, '\\$');
        patterns.push(new RegExp(`(?<![\\w$.])${escaped}\\(\\s*${EXPR}\\s*[,)]`, 'g'));
    });
    patterns.forEach(re => {
        let match;
        while ((match = re.exec(text))) add(match.index, match[1]);
    });
    return found.sort((a, b) => a.line - b.line);
}

function walk(directory, accept) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) return walk(fullPath, accept);
        return accept(fullPath) ? [fullPath] : [];
    });
}

function testFiles() {
    const isScript = file => /\.(?:js|cjs|mjs|jsx)$/.test(file);
    const isWebTest = file => /\.test\.(?:js|jsx|mjs)$/.test(file) || /[\\/]test[\\/]/.test(file);
    return [
        ...walk(path.join(ROOT, 'test'), file => isScript(file) && !/[\\/]fixtures[\\/]/.test(file)),
        ...walk(path.join(ROOT, 'web', 'src'), file => isScript(file) && isWebTest(file)),
    ].filter(file => path.resolve(file) !== SELF);
}

test('[UC-ESQUEMA-006] nenhuma pausa fixa de 700 ms ou mais nos testes sem "// pausa necessária: <motivo>"', () => {
    const files = testFiles();
    assert.ok(files.some(file => file.endsWith(path.join('test', 'backend', 'audit-trail.test.js'))), 'a guarda lê test/backend');
    assert.ok(files.some(file => file.endsWith(path.join('test', 'e2e', 'exam-flow.spec.js'))), 'a guarda lê test/e2e');
    assert.ok(files.some(file => file.endsWith(path.join('features', 'student', 'exam', 'ExamRunner.test.jsx'))), 'a guarda lê os testes de web/src');
    const problems = files.flatMap(file => findFixedPauses(fs.readFileSync(file, 'utf8'))
        .map(item => `${path.relative(ROOT, file)}:${item.line} (${item.ms} ms): ${item.code}`));
    assert.deepEqual(problems, [], 'Troque a pausa fixa por uma espera de estado (await db.flush(), db.close(), '
        + 'a resposta do pedido, test/e2e/support/esperas.js) ou explique com "// pausa necessária: <motivo>".');
});

test('[UC-ESQUEMA-006] a guarda acha cada forma de pausa fixa e deixa passar limite, temporizador de erro e pausa curta', () => {
    const lines = text => findFixedPauses(text).map(item => item.line);
    // Formas que reprovam.
    assert.deepEqual(lines('await new Promise(resolve => setTimeout(resolve, 1500));'), [1]);
    assert.deepEqual(lines('await new Promise(r => setTimeout(r, 1_000));'), [1]);
    assert.deepEqual(lines('await new Promise(resolve => setTimeout(() => resolve(), 2 * 1000));'), [1]);
    assert.deepEqual(lines('const PAUSA = 900;\nawait new Promise(resolve => setTimeout(resolve, PAUSA));'), [2]);
    assert.deepEqual(lines('const wait = ms => new Promise(resolve => setTimeout(resolve, ms));\nawait wait(100);\nawait wait(1500);'), [3]);
    assert.deepEqual(lines('function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }\nawait sleep(750);'), [2]);
    assert.deepEqual(lines('const release = wait(2000).then(done);\nconst wait = ms => new Promise(r => setTimeout(r, ms));'), [1]);
    assert.deepEqual(lines('await page.waitForTimeout(900);'), [1]);
    assert.deepEqual(lines("const { setTimeout: delay } = require('node:timers/promises');\nawait delay(5000);"), [2]);
    assert.deepEqual(lines("import { setTimeout } from 'timers/promises'\nawait setTimeout(800)"), [2]);
    // Formas que a 1ª versão da guarda deixava passar (conferência da A23, J4).
    assert.deepEqual(lines('await new Promise(resolvePromise => setTimeout(resolvePromise, 1500));'), [1]);
    assert.deepEqual(lines('await new Promise(function (fim) {\n    setTimeout(fim, 900);\n});'), [2]);
    assert.deepEqual(lines('const wait = ms => new Promise(r => { setTimeout(r, ms); });\nawait wait(1500);'), [2]);
    assert.deepEqual(lines('async function sleep(ms) { await new Promise(r => setTimeout(r, ms)); }\nawait sleep(800);'), [2]);
    assert.deepEqual(lines("const { promisify } = require('node:util');\nconst sleep = promisify(setTimeout);\nawait sleep(1000);"), [3]);
    assert.deepEqual(lines("const timers = require('node:timers/promises');\nawait timers.setTimeout(1500);"), [2]);
    assert.deepEqual(lines('await new Promise(resolve => setTimeout(resolve, 1e3));'), [1]);
    assert.deepEqual(lines('const PAUSA = 2e3;\nawait new Promise(resolve => setTimeout(resolve, PAUSA));'), [2]);
    assert.deepEqual(lines('const vencedor = await Promise.race(lista);\nawait new Promise(resolve => setTimeout(resolve, 1500));'), [2]);
    assert.deepEqual(lines('// pausa necessária:\nawait new Promise(resolve => setTimeout(resolve, 1000));'), [2]);
    // Formas que passam: pausa curta, limite de corrida, temporizador que rejeita ou
    // derruba, test.setTimeout, valor que não dá para saber e pausa explicada.
    assert.deepEqual(lines('await new Promise(resolve => setTimeout(resolve, 300));'), []);
    assert.deepEqual(lines('const wait = ms => new Promise(r => setTimeout(r, ms));\nconst result = await Promise.race([server.exited, wait(10000).then(() => null)]);'), []);
    assert.deepEqual(lines("const second = await Promise.race([\n    io.ask('x'),\n    new Promise(resolve => setTimeout(resolve, 2000)),\n]);"), []);
    assert.deepEqual(lines('const timer = setTimeout(() => reject(new Error(\'não subiu\')), 30000);'), []);
    assert.deepEqual(lines('test.setTimeout(90000);\nreq.setTimeout(5000, () => req.destroy());'), []);
    assert.deepEqual(lines('const wait = ms => new Promise(r => setTimeout(r, ms));\nawait wait(limit);'), []);
    assert.deepEqual(lines('// pausa necessária: o aluno precisa ficar 1 s sem mexer\nawait new Promise(resolve => setTimeout(resolve, 1000));'), []);
    assert.deepEqual(lines('await page.waitForTimeout(1500); // pausa necessária: confere que nada chega'), []);
    // O comentário só vale para o comando logo abaixo.
    assert.deepEqual(lines('// pausa necessária: só a primeira\nawait new Promise(resolve => setTimeout(resolve, 1000));\nawait new Promise(resolve => setTimeout(resolve, 1000));'), [3]);
});
