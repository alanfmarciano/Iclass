'use strict';

// Verificador de padrões do código (fase 4, AG22 = G5-S4a; ENG-12, ENG-09 e ENG-11; D4, D5 e
// K3 do G5): scripts/qualidade/verificar-padroes.js e a dívida
// test/qualidade/padroes-divida.json.
// [UC-PADROES-001] cada regra (R1 a R11) sobre trechos montados aqui, num repositório de
//   mentira numa pasta temporária.
// [UC-PADROES-002] a dívida só reprova quando sobe; o --atualizar recusa o que subiria; a R8
//   só lista até a integradora gravar os tetos (--gravar-tetos-r8, na J0) e depois reprova.
// [UC-PADROES-003] o repositório: R1 e R2 com tolerância zero, a dívida bem formada e
//   nenhum item acima da dívida.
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
const PROMISE_WR = ['Promise', 'withResolvers'].join('.');
const ARRAY_FA = ['Array', 'fromAsync'].join('.');
const BUILTIN = ['process', 'getBuiltinModule'].join('.');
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

    const pacote = JSON.stringify({ scripts: { 'test:coverage:backend': `node ${EXPERIMENTAL} --test x`, outro: `node ${EXPERIMENTAL} y.js`, ok: 'node --test' } }, null, 2);
    const doPacote = padroes.verificarR1('package.json', pacote);
    assert.equal(doPacote.length, 1, 'só a exceção combinada (test:coverage:backend) passa');
    assert.match(doPacote[0].trecho, /^outro:/);
    assert.equal(padroes.verificarR1('web/package.json', pacote).length, 2, 'a exceção vale só no package.json da raiz');

    const workflow = ['jobs:', '  x:', '    steps:', `      - run: node ${EXPERIMENTAL} --test`, `      # node ${EXPERIMENTAL} (comentário)`].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR1('.github/workflows/ci.yml', workflow)), [4]);
    assert.equal(padroes.verificarR1('docs/TESTES.md', PROMISE_WR).length, 0, 'documentação não é código');
});

test('[UC-PADROES-001] R2: marcador de conflito em qualquer arquivo de texto; sublinhado de título no .md não conta', () => {
    const conflito = ['a', `${MARCA_ABRE} HEAD`, 'b', MARCA_MEIO, 'c', `${MARCA_FECHA} fase4-x`, 'd'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR2('backend/x.js', conflito)), [2, 4, 6]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', conflito)), [2, 4, 6]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('docs/x.md', ['Título', MARCA_MEIO, 'texto'].join('\n'))), []);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('web/x.css', ['a {}', MARCA_MEIO].join('\n'))), [2]);
    assert.deepEqual(linhasDosItens(padroes.verificarR2('x.js', `const s = '${MARCA_ABRE} no meio';`)), []);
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

    const r5 = ["if (!window.confirm('Excluir?')) return", "window.alert('x'); const t = prompt('?')", 'dialog.confirm(); onConfirm()'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', r5)), [1, 2, 2]);
    assert.deepEqual(linhasDosItens(padroes.verificarR5('web/src/features/x/Tela.jsx', 'async function confirm() {}\n<Button onClick={() => confirm()} />')), []);

    const r6 = ['window.print()', 'setTimeout(() => win.print(), 300)', 'printDocument({ titulo })', '// window.print() no comentário'].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR6('web/src/features/x/Tela.jsx', r6)), [1, 2]);
    assert.deepEqual(padroes.verificarR6('web/src/lib/printDocument.js', r6), []);

    const r7 = ["<div style={{ color: '#fff', background: '#1e293b' }} />", '<a href="#conteudo">Ir</a> <span>&#123;</span>', '<p className="bg-[#AABBCCDD]">x</p>', "const corDoTema = 'var(--x)'"].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR7('web/src/features/x/Tela.jsx', r7)), [1, 1, 3]);
    assert.deepEqual(padroes.verificarR7('web/src/lib/colorContrast.js', r7), [], 'R7 olha só .jsx');

    const r11 = [
        '<p className="text-[11px] text-subtle">x</p>',
        '<p className="text-[0.6875rem]">ok</p>',
        "<text style={{ fontSize: 9 }} /> <b style={{ fontSize: '12px' }} /> <i style={{ fontSize: '0.75rem' }} />",
        '.titulo { font-size: 14px; }',
        '.ok { font-size: 0.875rem; padding: 12px; }',
    ].join('\n');
    assert.deepEqual(linhasDosItens(padroes.verificarR11('web/src/features/x/Tela.jsx', r11)), [1, 3, 3, 4]);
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
        'backend/utils/fora.js': linhas(limite + 200),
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
    // O --atualizar comum não liga a R8.
    assert.equal(rodar(raiz, '--atualizar').status, 0);
    assert.equal(JSON.parse(fs.readFileSync(arquivoDivida, 'utf8')).r8.ativa, false);

    // J0: a integradora grava os tetos.
    saida = rodarJson(raiz, '--gravar-tetos-r8');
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

test('[UC-PADROES-002] R10: arquivo gravado no git com CRLF conta; a cópia de trabalho com CRLF não', t => {
    const git = spawnSync('git', ['--version'], { encoding: 'utf8' });
    if (git.error || git.status !== 0) {
        t.skip('sem git nesta máquina');
        return;
    }
    const raiz = repoDeMentira(t, {
        'backend/crlf.js': 'const a = 1;\r\nmodule.exports = a;\r\n',
        'backend/lf.js': 'module.exports = 2;\n',
    });
    const comando = (...args) => {
        const r = spawnSync('git', ['-C', raiz, '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
    };
    comando('init', '-q');
    comando('add', '.');
    const resultado = padroes.verificar({ raiz });
    assert.equal(resultado.crlfConferido, true);
    assert.deepEqual(resultado.contagens.R10, { 'backend/crlf.js': 1 });

    // Sem git (pasta solta): a metade do CRLF não é conferida e o resumo diz isso.
    const solta = repoDeMentira(t, { 'backend/crlf.js': 'const a = 1;\r\nmodule.exports = a;\r\n' });
    const semGit = padroes.verificar({ raiz: solta });
    assert.deepEqual(semGit.contagens.R10, {});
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
