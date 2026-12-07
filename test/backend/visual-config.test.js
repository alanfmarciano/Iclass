// Referências visuais só do Linux (fase 4, AG29 = G5-S9a; ENG-13, decisão D8 e contratos K1 e
// K7 do G5). Antes as 16 referências do visual-layout eram -win32.png de outubro: falhavam em
// todo lugar (a tela mudou e a fonte do Windows não é a da nuvem) e só o Windows tinha
// referência. O que se confere aqui:
//  - playwright.config.js: snapshotPathTemplate sem a plataforma, terminando em -linux; a
//    imagem que falta reprova sem ser gravada (updateSnapshots 'none'); no Windows a
//    comparação de imagem não roda (ignoreSnapshots); o navegador é o Chromium completo
//    (use.channel 'chromium', com leitor de PDF), o mesmo que gera e compara as referências;
//  - nenhuma imagem de referência de outra plataforma em test/e2e;
//  - test/run-module.js: no Windows os casos do navegador (módulo layout e o completo) rodam
//    com --ignore-snapshots e avisam no terminal e no relatório, também quando reprovam; os
//    módulos cujos specs não comparam imagem não mostram o aviso. Conferido rodando o
//    executeSuite com um executor de mentira (nenhum processo é aberto);
//  - .github/workflows/visual.yml: versão do contêiner lida do package-lock.json; comparar é
//    informativo; atualizar só no disparo manual, numa branch que não é o main, com
//    contents: write só no job que faz o commit, que não roda código do repositório; os specs
//    com imagem são exatamente os que usam toHaveScreenshot. Cada regra é provada por uma
//    versão estragada do próprio arquivo;
//  - os dois scripts de shell do visual.yml (separar as imagens geradas e o commit do bot)
//    rodam de verdade sobre um repositório de mentira (só no Linux: usam bash e find do GNU).
// O leitor de YAML é o do ci-workflow.test.js (test/support/yamlDoWorkflow.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { lerYaml } = require('../support/yamlDoWorkflow.js');

const ROOT = path.resolve(__dirname, '..', '..');
const CONFIG_FILE = path.join(ROOT, 'playwright.config.js');
const VISUAL_FILE = path.join(ROOT, '.github', 'workflows', 'visual.yml');
const CI_FILE = path.join(ROOT, '.github', 'workflows', 'ci.yml');
const E2E_DIR = path.join(ROOT, 'test', 'e2e');
const TEMPLATE = '{testDir}/{testFilePath}-snapshots/{arg}-linux{ext}';
const IMAGEM_DO_CONTEINER = 'mcr.microsoft.com/playwright:v${{ needs.versao.outputs.playwright }}-noble';
const JOBS = ['commit', 'gerar', 'versao', 'visual'];

function lerTexto(arquivo) {
    return fs.readFileSync(arquivo, 'utf8').replace(/\r\n?/g, '\n');
}

// Carrega o playwright.config.js como se estivesse em outra plataforma.
function configNaPlataforma(plataforma) {
    const original = Object.getOwnPropertyDescriptor(process, 'platform');
    delete require.cache[require.resolve(CONFIG_FILE)];
    Object.defineProperty(process, 'platform', { ...original, value: plataforma });
    try {
        return require(CONFIG_FILE);
    } finally {
        Object.defineProperty(process, 'platform', original);
        delete require.cache[require.resolve(CONFIG_FILE)];
    }
}

function arquivosDe(pasta) {
    const lista = [];
    for (const item of fs.readdirSync(pasta, { withFileTypes: true })) {
        const caminho = path.join(pasta, item.name);
        if (item.isDirectory()) lista.push(...arquivosDe(caminho));
        else lista.push(caminho);
    }
    return lista;
}

// Specs que comparam imagem (toHaveScreenshot ou toMatchSnapshot), relativos à raiz.
function specsComImagem() {
    return arquivosDe(E2E_DIR)
        .filter(arquivo => arquivo.endsWith('.spec.js') && /\.(toHaveScreenshot|toMatchSnapshot)\(/.test(lerTexto(arquivo)))
        .map(arquivo => path.relative(ROOT, arquivo).split(path.sep).join('/'))
        .sort();
}

// ---------------------------------------------------------------------------------------
// Regras do visual.yml.

const textoDe = v => (v === null || v === undefined ? '' : String(v));
const passosDe = job => (Array.isArray(job && job.steps) ? job.steps : []);
const comandosDe = job => passosDe(job).filter(p => p && p.run !== undefined).map(p => textoDe(p.run));
const condicao = v => textoDe(v).replace(/^\$\{\{\s*|\s*\}\}$/g, '').replace(/\s+/g, ' ').trim();
const listaDe = v => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);
const usa = (passo, action) => String((passo && passo.uses) || '').startsWith(`actions/${action}@`);

function shasDasActions(texto) {
    const mapa = new Map();
    for (const linha of texto.split('\n')) {
        const m = /^\s*(?:-\s+)?uses:\s*(actions\/[\w.-]+)@([^\s#]+)/.exec(linha);
        if (m) mapa.set(m[1], m[2]);
    }
    return mapa;
}

function contextoDoRepositorio() {
    const pacote = JSON.parse(lerTexto(path.join(ROOT, 'package.json')));
    const lock = JSON.parse(lerTexto(path.join(ROOT, 'package-lock.json')));
    const binarios = JSON.parse(lerTexto(path.join(ROOT, 'scripts', 'release', 'binarios.json')));
    return {
        scripts: pacote.scripts || {},
        versaoNoLock: ((lock.packages || {})['node_modules/@playwright/test'] || {}).version,
        nucleoNoLock: ((lock.packages || {})['node_modules/playwright-core'] || {}).version,
        nodeDoPacote: textoDe(binarios.node && binarios.node.versao).split('.')[0],
        specsComImagem: specsComImagem(),
        shasDoCi: shasDasActions(lerTexto(CI_FILE)),
        existe: relativo => fs.existsSync(path.join(ROOT, relativo)),
    };
}

function problemasDoVisual(texto, ctx) {
    let doc;
    try {
        doc = lerYaml(texto, 'visual.yml');
    } catch (erro) {
        return [erro.message];
    }
    if (!doc || typeof doc !== 'object') return ['visual.yml vazio'];
    const problemas = [];
    const jobs = doc.jobs || {};

    // Gatilhos (D8): pull request para o main e disparo manual com "atualizar"; nada mais.
    const gatilhos = doc.on || {};
    if (JSON.stringify(Object.keys(gatilhos).sort()) !== JSON.stringify(['pull_request', 'workflow_dispatch'])) problemas.push(`gatilhos ${Object.keys(gatilhos).join(', ')}; esperava só pull_request e workflow_dispatch`);
    if (!listaDe((gatilhos.pull_request || {}).branches).includes('main')) problemas.push('pull_request sem o main');
    const atualizar = ((gatilhos.workflow_dispatch || {}).inputs || {}).atualizar;
    if (!atualizar || atualizar.type !== 'boolean' || atualizar.default !== false) problemas.push('workflow_dispatch sem a entrada "atualizar" (boolean, desmarcada)');

    // Permissões: só leitura no topo; escrita só no job do commit.
    if (JSON.stringify(doc.permissions) !== JSON.stringify({ contents: 'read' })) problemas.push(`permissions do topo precisa ser só contents: read (achei ${JSON.stringify(doc.permissions)})`);
    const achados = Object.keys(jobs).sort();
    if (JSON.stringify(achados) !== JSON.stringify(JOBS)) problemas.push(`jobs ${achados.join(', ')}; esperava ${JOBS.join(', ')}`);
    for (const [id, job] of Object.entries(jobs)) {
        if (!job || typeof job !== 'object') { problemas.push(`job ${id} vazio`); continue; }
        if (typeof job['timeout-minutes'] !== 'number' || job['timeout-minutes'] > 25) problemas.push(`job ${id} sem timeout-minutes de até 25`);
        if (id === 'commit') {
            if (JSON.stringify(job.permissions) !== JSON.stringify({ contents: 'write' })) problemas.push(`job commit precisa de permissions só contents: write (achei ${JSON.stringify(job.permissions)})`);
        } else if (job.permissions !== undefined) {
            problemas.push(`job ${id} muda as permissões (só o commit escreve)`);
        }
        for (const passo of passosDe(job)) {
            if (usa(passo, 'checkout') && (passo.with || {})['persist-credentials'] !== false) problemas.push(`job ${id}: checkout sem persist-credentials: false`);
            if (usa(passo, 'setup-node') && ![ctx.nodeDoPacote, '20.19.0'].includes(textoDe((passo.with || {})['node-version']))) problemas.push(`job ${id}: setup-node fora do Node do pacote (${ctx.nodeDoPacote})`);
        }
        // Todo `npm run X` existe no package.json.
        for (const run of comandosDe(job)) {
            for (const m of run.matchAll(/\bnpm run ([\w:.-]+)/g)) if (!Object.hasOwn(ctx.scripts, m[1])) problemas.push(`job ${id}: npm run ${m[1]} não existe no package.json`);
        }
    }

    // Versão do contêiner = @playwright/test do package-lock (e o playwright-core igual).
    const versao = jobs.versao || {};
    const saida = textoDe((versao.outputs || {}).playwright);
    const passoVersao = passosDe(versao).find(p => p && p.id && saida === `\${{ steps.${p.id}.outputs.versao }}`);
    const lerLock = textoDe(passoVersao && passoVersao.run);
    if (!passoVersao || !lerLock.includes("require('./package-lock.json').packages['node_modules/@playwright/test'].version") || !lerLock.includes('>> "$GITHUB_OUTPUT"')) {
        problemas.push('job versao precisa ler o @playwright/test do package-lock.json e devolver em outputs.playwright');
    } else if (!lerLock.includes("packages['node_modules/playwright-core'].version") || !/\^\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/.test(lerLock)) {
        problemas.push('job versao precisa conferir o formato X.Y.Z e o playwright-core igual');
    }
    if (!/^\d+\.\d+\.\d+$/.test(textoDe(ctx.versaoNoLock)) || ctx.versaoNoLock !== ctx.nucleoNoLock) problemas.push(`package-lock.json: @playwright/test ${ctx.versaoNoLock} e playwright-core ${ctx.nucleoNoLock} (precisam ser iguais, X.Y.Z)`);

    // Os specs com imagem são exatamente os que comparam imagem; existem.
    const specs = textoDe((doc.env || {}).SPECS_VISUAIS).split(/\s+/).filter(Boolean).sort();
    if (JSON.stringify(specs) !== JSON.stringify(ctx.specsComImagem)) problemas.push(`SPECS_VISUAIS ${specs.join(' ')}; os specs que comparam imagem são ${ctx.specsComImagem.join(' ')}`);
    for (const spec of specs) if (!ctx.existe(spec)) problemas.push(`SPECS_VISUAIS cita ${spec}, que não existe`);

    // Comparar e gerar: no contêiner do Playwright, na versão lida.
    for (const id of ['visual', 'gerar']) {
        const job = jobs[id];
        if (!job) continue;
        if (!listaDe(job.needs).includes('versao')) problemas.push(`job ${id} precisa de needs: versao`);
        if (textoDe((job.container || {}).image) !== IMAGEM_DO_CONTEINER) problemas.push(`job ${id} fora do contêiner ${IMAGEM_DO_CONTEINER}`);
        if (!/--ipc=host/.test(textoDe((job.container || {}).options))) problemas.push(`job ${id}: contêiner sem --ipc=host (o Chromium fica sem memória)`);
        if (job['continue-on-error'] !== undefined) problemas.push(`job ${id} com continue-on-error no job inteiro`);
        const ordem = ['npm ci', 'npm --prefix web ci', 'npm run build'].map(c => comandosDe(job).findIndex(r => r.trim() === c));
        if (ordem.some(i => i < 0) || ordem[0] > ordem[1] || ordem[1] > ordem[2]) problemas.push(`job ${id} sem npm ci, npm --prefix web ci e npm run build, nessa ordem`);
    }
    const dispararAtualizar = "github.event_name == 'workflow_dispatch' && inputs.atualizar";
    if (jobs.visual) {
        const se = condicao(jobs.visual.if);
        if (se !== "github.event_name == 'pull_request' || !inputs.atualizar") problemas.push(`job visual precisa rodar no pull request e no disparo sem atualizar (if: ${se})`);
        const passos = passosDe(jobs.visual);
        const comparar = passos.find(p => p && textoDe(p.run).trim() === 'npx playwright test $SPECS_VISUAIS --update-snapshots=none');
        if (!comparar) problemas.push('job visual sem "npx playwright test $SPECS_VISUAIS --update-snapshots=none"');
        else if (comparar['continue-on-error'] !== true || !comparar.id) problemas.push('job visual: a comparação é informativa até a J2 (continue-on-error: true, com id)');
        else {
            const falhou = `steps.${comparar.id}.outcome == 'failure'`;
            if (!passos.some(p => p && condicao(p.if) === falhou && /::warning\b/.test(textoDe(p.run)))) problemas.push('job visual: falta o ::warning:: quando a comparação falha');
            if (!passos.some(p => p && usa(p, 'upload-artifact') && condicao(p.if) === falhou && textoDe((p.with || {}).path).includes('playwright-report'))) problemas.push('job visual: falta guardar o relatório das diferenças');
        }
        if (comandosDe(jobs.visual).some(r => /--update-snapshots(?!=none)/.test(r))) problemas.push('job visual grava imagem (só o gerar grava)');
    }
    if (jobs.gerar) {
        if (condicao(jobs.gerar.if) !== dispararAtualizar) problemas.push(`job gerar só no disparo manual com atualizar (if: ${dispararAtualizar})`);
        const passos = passosDe(jobs.gerar);
        if (passos.some(p => p && p['continue-on-error'] !== undefined)) problemas.push('job gerar com continue-on-error (erro do teste não pode virar imagem gravada)');
        const guarda = textoDe(passos[0] && passos[0].run);
        if (!guarda.includes('GITHUB_REF_TYPE') || !/GITHUB_REF_NAME"? = '?main/.test(guarda) || !/exit 1/.test(guarda)) problemas.push('job gerar precisa recusar, no primeiro passo, tag e main');
        if (!comandosDe(jobs.gerar).some(r => r.trim() === 'npx playwright test $SPECS_VISUAIS --update-snapshots=all')) problemas.push('job gerar sem "npx playwright test $SPECS_VISUAIS --update-snapshots=all"');
        const artefato = passos.find(p => p && usa(p, 'upload-artifact') && (p.with || {}).name === 'referencias-linux');
        if (!artefato || textoDe((artefato.with || {}).path) !== 'test-results/referencias-linux/' || (artefato.with || {})['if-no-files-found'] !== 'error' || artefato.if !== undefined) problemas.push('job gerar precisa guardar test-results/referencias-linux/ no artefato referencias-linux (if-no-files-found: error)');
    }
    if (jobs.commit) {
        const job = jobs.commit;
        const se = condicao(job.if);
        if (!se.startsWith(dispararAtualizar) || !se.includes("github.ref_type == 'branch'") || !se.includes("github.ref_name != 'main'")) problemas.push(`job commit só no disparo manual com atualizar, numa branch que não é o main (if: ${se})`);
        if (!listaDe(job.needs).includes('gerar')) problemas.push('job commit precisa de needs: gerar');
        if (job.container !== undefined || !/^ubuntu-/.test(textoDe(job['runs-on']))) problemas.push('job commit roda no ubuntu do GitHub, fora do contêiner');
        if (comandosDe(job).some(r => /(^|[\s;&|(])(npm|npx|node|yarn)\s/m.test(r))) problemas.push('job commit roda código do repositório (npm, npx ou node) com permissão de escrita');
        const checkout = passosDe(job).find(p => usa(p, 'checkout'));
        if (!checkout || textoDe((checkout.with || {}).ref) !== '${{ github.sha }}') problemas.push('job commit precisa do checkout no mesmo commit que gerou as imagens (ref: ${{ github.sha }})');
        const baixar = passosDe(job).find(p => usa(p, 'download-artifact'));
        if (!baixar || (baixar.with || {}).name !== 'referencias-linux') problemas.push('job commit precisa baixar o artefato referencias-linux');
        const script = textoDe((passosDe(job).find(p => /\bgit\b[^\n]*\spush\s/.test(textoDe(p && p.run))) || {}).run);
        if (!script) problemas.push('job commit sem git push');
        else {
            if (!/^set -euo pipefail$/m.test(script)) problemas.push('script do commit sem set -euo pipefail');
            if (!script.includes('-linux\\.png')) problemas.push('script do commit sem a conferência de que só entram -linux.png');
            if (!script.includes("'89504e470d0a1a0a'")) problemas.push('script do commit sem a conferência de que cada arquivo é PNG');
            if (!/HEAD:refs\/heads\/\$GITHUB_REF_NAME/.test(script)) problemas.push('script do commit precisa empurrar para a própria branch (HEAD:refs/heads/$GITHUB_REF_NAME)');
            if (/--force|\s-f\s/.test(script)) problemas.push('script do commit com push forçado');
        }
    }

    // Actions oficiais pelo SHA de 40 caracteres, com a versão no comentário; o mesmo SHA do ci.yml.
    for (const [i, linha] of texto.replace(/\r\n?/g, '\n').split('\n').entries()) {
        const m = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(linha);
        if (!m) continue;
        const ref = /^([\w.-]+)\/([\w.-]+)@([^\s#]+)$/.exec(m[1]);
        if (!ref) { problemas.push(`linha ${i + 1}: uses fora do formato dono/action@sha: ${m[1]}`); continue; }
        const [, dono, action, sha] = ref;
        if (dono !== 'actions') problemas.push(`linha ${i + 1}: action de fora das oficiais: ${dono}/${action}`);
        if (!/^[0-9a-f]{40}$/.test(sha)) problemas.push(`linha ${i + 1}: ${dono}/${action} não está fixada por SHA de 40 caracteres (${sha})`);
        if (!/^\s+# v\d+(?:\.\d+){0,2}\s*$/.test(m[2])) problemas.push(`linha ${i + 1}: ${dono}/${action} sem a versão no comentário (# vX.Y.Z)`);
        const doCi = ctx.shasDoCi.get(`${dono}/${action}`);
        if (doCi && doCi !== sha) problemas.push(`linha ${i + 1}: ${dono}/${action} com SHA diferente do ci.yml`);
    }
    return problemas;
}

// ---------------------------------------------------------------------------------------

test('[UC-CI-002] playwright.config.js guarda as referências só do Linux e não grava imagem sozinho', () => {
    const config = configNaPlataforma('linux');
    assert.equal(config.snapshotPathTemplate, TEMPLATE);
    assert.doesNotMatch(config.snapshotPathTemplate, /platform|snapshotSuffix|projectName/);
    assert.equal(config.updateSnapshots, 'none', 'imagem que falta reprova sem ser gravada (só o visual.yml grava)');
    assert.equal(config.ignoreSnapshots, false, 'no Linux a imagem é comparada');
    assert.equal(configNaPlataforma('win32').ignoreSnapshots, true, 'no Windows a imagem não é comparada');
    assert.equal(configNaPlataforma('darwin').ignoreSnapshots, false);
    // Navegador (fase 4, J0): o Chromium completo no modo headless novo, com leitor de PDF, em
    // toda plataforma. Sem o canal o Playwright usaria o chromium-headless-shell, e as
    // referências do visual.yml e os casos do PDF mudariam de navegador sem ninguém ver.
    assert.equal(config.use.channel, 'chromium', "use.channel 'chromium': o Chromium completo, não o headless shell sem leitor de PDF");
    assert.equal(configNaPlataforma('win32').use.channel, 'chromium');

    // Onde o Playwright procura cada imagem do visual-layout: pasta de hoje, sufixo -linux.
    const spec = lerTexto(path.join(E2E_DIR, 'visual-layout.spec.js'));
    const nomes = [...spec.matchAll(/toHaveScreenshot\(`([^`]+)\.png`/g)].map(m => m[1]);
    assert.ok(nomes.length >= 2, 'o visual-layout compara as telas por nome');
    for (const nome of nomes) {
        const caminho = TEMPLATE.replace('{testDir}', 'test/e2e').replace('{testFilePath}', 'visual-layout.spec.js').replace('{arg}', nome).replace('{ext}', '.png');
        assert.equal(caminho, `test/e2e/visual-layout.spec.js-snapshots/${nome}-linux.png`);
    }
});

test('[UC-CI-002] nenhuma imagem de referência de outra plataforma em test/e2e', () => {
    const imagens = arquivosDe(E2E_DIR).map(a => path.relative(ROOT, a).split(path.sep).join('/')).filter(a => /-snapshots\//.test(a));
    const fora = imagens.filter(a => !/-linux\.png$/.test(a));
    assert.deepEqual(fora, [], 'referência visual só -linux.png, gerada pelo visual.yml (as -win32.png de outubro saíram no AG29)');
});

test('[UC-CI-002] run-module.js roda os casos do navegador sem comparar imagem no Windows e avisa', () => {
    const { SUITES, ALIASES, e2eArgs, imageComparisonNotice } = require('../run-module.js');
    assert.equal(ALIASES.visual, 'layout');
    const passoDoLayout = SUITES.layout.find(passo => passo.e2e);
    assert.deepEqual(passoDoLayout.files, ['test/e2e/visual-layout.spec.js']);

    const noWindows = e2eArgs(passoDoLayout, 'layout', 'win32');
    assert.ok(noWindows.includes('--ignore-snapshots'), JSON.stringify(noWindows));
    assert.equal(noWindows[0], 'test');
    assert.ok(noWindows.includes('test/e2e/visual-layout.spec.js'));
    assert.ok(noWindows.includes(`--output=${path.join('test-results', 'layout', 'playwright')}`));
    assert.ok(!e2eArgs(passoDoLayout, 'layout', 'linux').includes('--ignore-snapshots'), 'no Linux compara a imagem');
    // O completo roda todos os specs, inclusive o visual-layout.
    const passoDoCompleto = SUITES.full.find(passo => passo.e2e);
    assert.ok(e2eArgs(passoDoCompleto, 'full', 'win32').includes('--ignore-snapshots'));
    assert.ok(!e2eArgs(passoDoCompleto, 'full', 'linux').includes('--ignore-snapshots'));

    assert.match(imageComparisonNotice('win32'), /ignorada no Windows/);
    assert.match(imageComparisonNotice('win32'), /Linux/);
    assert.equal(imageComparisonNotice('linux'), '');
});

// Roda o módulo com um executor de mentira: nenhum processo é aberto; guarda o que cada passo
// mandaria rodar, o que foi escrito no terminal e o resumo que vai para o relatório.
function rodarModulo(modulo, plataforma, { falhaNoNavegador = false } = {}) {
    const { executeSuite } = require('../run-module.js');
    const chamadas = [];
    const terminal = [];
    const resumo = executeSuite(modulo, {
        platform: plataforma,
        browserOk: () => true,
        cli: () => 'cli-do-playwright',
        log: texto => terminal.push(String(texto)),
        logError: texto => terminal.push(String(texto)),
        run: (comando, args) => {
            chamadas.push({ comando, args });
            const doNavegador = args[0] === 'cli-do-playwright';
            return { status: doNavegador && falhaNoNavegador ? 1 : 0 };
        },
    });
    const doNavegador = chamadas.filter(c => c.args[0] === 'cli-do-playwright');
    const passoDoNavegador = resumo.steps.find(p => p.name === 'Casos de uso no navegador');
    return { resumo, doNavegador, terminal: terminal.join('\n'), passoDoNavegador };
}

test('[UC-CI-002] o módulo layout no Windows roda o Playwright sem comparar imagem e avisa no terminal e no relatório', () => {
    const { e2eArgs, SUITES } = require('../run-module.js');
    const aviso = /Comparacao de imagens ignorada no Windows/;

    const windows = rodarModulo('layout', 'win32');
    assert.equal(windows.resumo.status, 'aprovado');
    assert.equal(windows.doNavegador.length, 1);
    assert.deepEqual(windows.doNavegador[0].args, ['cli-do-playwright', ...e2eArgs(SUITES.layout.find(p => p.e2e), 'layout', 'win32')]);
    assert.ok(windows.doNavegador[0].args.includes('--ignore-snapshots'), 'o executeSuite passa os argumentos do e2eArgs');
    assert.match(windows.terminal, aviso);
    assert.match(windows.passoDoNavegador.detail, aviso);

    // O passo do navegador reprova: o relatório guarda o código de saída e o aviso.
    const falhou = rodarModulo('layout', 'win32', { falhaNoNavegador: true });
    assert.equal(falhou.resumo.status, 'reprovado');
    assert.equal(falhou.passoDoNavegador.status, 'reprovado');
    assert.match(falhou.passoDoNavegador.detail, /^Codigo de saida 1\. /);
    assert.match(falhou.passoDoNavegador.detail, aviso);

    // No Linux a imagem é comparada e não há aviso.
    const linux = rodarModulo('layout', 'linux');
    assert.ok(!linux.doNavegador[0].args.includes('--ignore-snapshots'));
    assert.doesNotMatch(linux.terminal, aviso);
    assert.equal(linux.passoDoNavegador.detail, '');

    // O completo roda todos os specs, inclusive o visual-layout: também avisa no Windows.
    const completo = rodarModulo('full', 'win32');
    assert.ok(completo.doNavegador[0].args.includes('--ignore-snapshots'));
    assert.match(completo.passoDoNavegador.detail, aviso);
});

test('[UC-CI-002] módulos cujos specs não comparam imagem não mostram o aviso no Windows', () => {
    const { SUITES, stepComparesImages } = require('../run-module.js');
    const aviso = /Comparacao de imagens ignorada no Windows/;
    const comImagem = specsComImagem();
    for (const [modulo, passos] of Object.entries(SUITES)) {
        const passo = passos.find(p => p.e2e);
        if (!passo) continue;
        const compara = passo.files.length === 0 || passo.files.some(f => comImagem.includes(f));
        assert.equal(stepComparesImages(passo), compara, `módulo ${modulo}`);
        const { passoDoNavegador, terminal } = rodarModulo(modulo, 'win32');
        if (compara) {
            assert.match(passoDoNavegador.detail, aviso, `módulo ${modulo}`);
        } else {
            assert.equal(passoDoNavegador.detail, '', `módulo ${modulo} não compara imagem`);
            assert.doesNotMatch(terminal, aviso, `módulo ${modulo} não compara imagem`);
            const falhou = rodarModulo(modulo, 'win32', { falhaNoNavegador: true });
            assert.equal(falhou.passoDoNavegador.detail, 'Codigo de saida 1');
        }
    }
    for (const modulo of ['provas', 'admins', 'alunos', 'cursos', 'presenca']) {
        assert.equal(stepComparesImages(SUITES[modulo].find(p => p.e2e)), false, modulo);
    }
    assert.equal(stepComparesImages({ files: ['test/e2e/visual-layout.spec.js'] }), true);
    assert.equal(stepComparesImages({ files: [] }), true, 'o completo roda o visual-layout');
});

test('[UC-CI-002] visual.yml compara no contêiner do Playwright e só o disparo manual grava', () => {
    assert.ok(fs.existsSync(VISUAL_FILE), '.github/workflows/visual.yml não existe');
    assert.deepEqual(problemasDoVisual(lerTexto(VISUAL_FILE), contextoDoRepositorio()), []);
});

test('[UC-CI-002] cada regra do visual.yml reprova uma versão estragada do próprio arquivo', () => {
    const original = lerTexto(VISUAL_FILE);
    const ctx = contextoDoRepositorio();
    const estragos = [
        ['push em toda branch', t => t.replace('on:\n', "on:\n  push:\n    branches:\n      - 'fase*'\n"), /gatilhos .*push/],
        ['atualizar marcado por padrão', t => t.replace(/(atualizar:\n[\s\S]*?default: )false/, '$1true'), /entrada "atualizar"/],
        ['escrita no topo', t => t.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'), /topo precisa ser só contents: read/],
        ['escrita no gerar', t => t.replace(/(  gerar:\n    name: gerar\n)/, '$1    permissions:\n      contents: write\n'), /job gerar muda as permissões/],
        ['commit sem escrita', t => t.replace('    permissions:\n      contents: write\n', ''), /job commit precisa de permissions/],
        ['versão fixa no contêiner', t => t.replace('image: mcr.microsoft.com/playwright:v${{ needs.versao.outputs.playwright }}-noble', 'image: mcr.microsoft.com/playwright:v1.0.0-noble'), /job visual fora do contêiner/],
        ['versão de outro lugar', t => t.replace("packages['node_modules/@playwright/test'].version\")\"", "packages['node_modules/playwright'].version\")\""), /ler o @playwright\/test do package-lock/],
        ['versão sem conferir o núcleo', t => t.replace(/\n *nucleo="[^\n]+/, '').replace(' || [ "$versao" != "$nucleo" ]', ''), /conferir o formato X\.Y\.Z e o playwright-core/],
        ['comparação que trava junção', t => t.replace(/(        id: comparar\n)        continue-on-error: true\n/, '$1'), /comparação é informativa/],
        ['comparação sem aviso', t => t.replace(/      - name: Aviso das referências visuais\n        if: [^\n]+\n        run: [^\n]+\n/, ''), /falta o ::warning::/],
        ['comparação que grava', t => t.replace('run: npx playwright test $SPECS_VISUAIS --update-snapshots=none', 'run: npx playwright test $SPECS_VISUAIS --update-snapshots=missing'), /job visual sem "npx playwright test \$SPECS_VISUAIS --update-snapshots=none"/],
        ['gerar em todo pull request', t => t.replace("if: ${{ github.event_name == 'workflow_dispatch' && inputs.atualizar }}", "if: ${{ github.event_name == 'pull_request' }}"), /job gerar só no disparo manual/],
        ['gerar no main', t => t.replace(" ] || [ \"$GITHUB_REF_NAME\" = 'main' ]", ' ]'), /recusar, no primeiro passo, tag e main/],
        ['gerar tolerante', t => t.replace('      - name: Regravar as referências -linux\n', '      - name: Regravar as referências -linux\n        continue-on-error: true\n'), /job gerar com continue-on-error/],
        ['commit no main', t => t.replace(" && github.ref_name != 'main' }}", ' }}'), /numa branch que não é o main/],
        ['commit roda npm', t => t.replace('          set -euo pipefail\n', '          set -euo pipefail\n          npm ci\n'), /roda código do repositório/],
        ['commit em outro commit', t => t.replace('          ref: ${{ github.sha }}\n', ''), /mesmo commit que gerou as imagens/],
        ['commit aceita qualquer arquivo', t => t.replace(/          if \[ -n "\$estranhos" \]; then\n[\s\S]*?          fi\n/, '').replace(/\n *estranhos="[^\n]+/, '').replace(/\n *fora="[^\n]+/, '').replace(/          if \[ -n "\$fora" \]; then\n[\s\S]*?          fi\n/, ''), /só entram -linux\.png/],
        ['commit forçado', t => t.replace('push origin "HEAD:refs/heads/$GITHUB_REF_NAME"', 'push --force origin "HEAD:refs/heads/$GITHUB_REF_NAME"'), /push forçado/],
        ['spec com imagem esquecido', t => t.replace('SPECS_VISUAIS: test/e2e/visual-layout.spec.js', 'SPECS_VISUAIS: test/e2e/login.spec.js'), /SPECS_VISUAIS .*os specs que comparam imagem/],
        ['checkout guardando a credencial', t => t.replace('persist-credentials: false', 'persist-credentials: true'), /checkout sem persist-credentials: false/],
        ['action por tag', t => t.replace(/actions\/download-artifact@[0-9a-f]{40}/, 'actions/download-artifact@v8'), /não está fixada por SHA/],
        ['SHA diferente do ci.yml', t => t.replace(/(actions\/setup-node@)[0-9a-f]{40}/, `$1${'b'.repeat(40)}`), /SHA diferente do ci\.yml/],
        ['action de fora', t => t.replace('actions/download-artifact@', 'alguem/download-artifact@'), /de fora das oficiais/],
        ['if com ! sem ${{ }}', t => t.replace("if: ${{ github.event_name == 'pull_request' || !inputs.atualizar }}", "if: !inputs.atualizar"), /não entende/],
    ];
    for (const [nome, estragar, esperado] of estragos) {
        const estragado = estragar(original);
        assert.notEqual(estragado, original, `o estrago "${nome}" não mudou o arquivo (o visual.yml mudou: ajuste o teste)`);
        const problemas = problemasDoVisual(estragado, ctx);
        assert.match(problemas.join('\n'), esperado, `o estrago "${nome}" passou: ${JSON.stringify(problemas)}`);
    }
    // Spec novo que compara imagem sem entrar no SPECS_VISUAIS reprova.
    const comSpecNovo = { ...ctx, specsComImagem: [...ctx.specsComImagem, 'test/e2e/monitor-visual.spec.js'].sort() };
    assert.match(problemasDoVisual(original, comSpecNovo).join('\n'), /os specs que comparam imagem são .*monitor-visual/);
});

// ---------------------------------------------------------------------------------------
// Os scripts de shell do visual.yml, rodando de verdade (bash, find e git do Linux).

const SEM_BASH = process.platform === 'win32' ? 'os scripts do visual.yml rodam no Linux do GitHub (bash e find do GNU)' : false;

function scriptDoPasso(job, nomeDoPasso) {
    const doc = lerYaml(lerTexto(VISUAL_FILE), 'visual.yml');
    const passo = passosDe(doc.jobs[job]).find(p => p && p.name === nomeDoPasso);
    assert.ok(passo && passo.run, `passo "${nomeDoPasso}" do job ${job} não achado`);
    return textoDe(passo.run);
}

function rodar(comando, args, opcoes) {
    const r = spawnSync(comando, args, { encoding: 'utf8', ...opcoes });
    if (r.error) throw r.error;
    return r;
}

function git(cwd, ...args) {
    const r = rodar('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, env: ambienteGit() });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
}

function ambienteGit(extra = {}) {
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...extra };
    for (const chave of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(chave)) delete env[chave];
    return env;
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const png = conteudo => Buffer.concat([PNG, Buffer.from(conteudo)]);

function escrever(arquivo, conteudo) {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, conteudo);
}

test('[UC-CI-002] o gerar separa só as imagens -linux, com a pasta do spec', { skip: SEM_BASH }, t => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-visual-gerar-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    escrever(path.join(raiz, 'test/e2e/visual-layout.spec.js-snapshots/tela-a-linux.png'), png('a'));
    escrever(path.join(raiz, 'test/e2e/visual-layout.spec.js-snapshots/tela-b-linux.png'), png('b'));
    escrever(path.join(raiz, 'test/e2e/visual-layout.spec.js-snapshots/tela-a-win32.png'), png('w'));
    escrever(path.join(raiz, 'test/e2e/visual-layout.spec.js'), 'spec');
    escrever(path.join(raiz, 'test-results/referencias-linux/sobra-linux.png'), png('velha'));

    const r = rodar('bash', ['-e', '-c', scriptDoPasso('gerar', 'Separar só as imagens -linux')], { cwd: raiz });
    assert.equal(r.status, 0, r.stderr);
    const separadas = arquivosDe(path.join(raiz, 'test-results/referencias-linux')).map(a => path.relative(path.join(raiz, 'test-results/referencias-linux'), a).split(path.sep).join('/')).sort();
    assert.deepEqual(separadas, ['visual-layout.spec.js-snapshots/tela-a-linux.png', 'visual-layout.spec.js-snapshots/tela-b-linux.png']);
});

test('[UC-CI-002] o commit do bot troca só as -linux.png, recusa artefato estranho e não força o push', { skip: SEM_BASH }, t => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'iclass-visual-commit-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const remoto = path.join(raiz, 'remoto.git');
    const trabalho = path.join(raiz, 'trabalho');
    const pastaSnap = 'test/e2e/visual-layout.spec.js-snapshots';
    git(raiz, 'init', '-q', '--bare', remoto);
    git(raiz, 'init', '-q', trabalho);
    escrever(path.join(trabalho, pastaSnap, 'velha-linux.png'), png('velha'));
    escrever(path.join(trabalho, pastaSnap, 'tela-a-linux.png'), png('a0'));
    escrever(path.join(trabalho, 'test/e2e/outro.spec.js-snapshots/fica-linux.png'), png('fica'));
    escrever(path.join(trabalho, 'README.md'), 'iclass\n');
    git(trabalho, 'add', '-A');
    git(trabalho, 'commit', '-q', '-m', 'base');
    git(trabalho, 'remote', 'add', 'origin', remoto);
    git(trabalho, 'push', '-q', 'origin', 'HEAD:refs/heads/fase4-teste');
    const base = git(trabalho, 'rev-parse', 'HEAD');
    git(trabalho, 'checkout', '-q', '--detach', base);

    const script = scriptDoPasso('commit', 'Trocar as imagens e fazer o commit na branch');
    const artefato = path.join(raiz, 'temp', 'referencias-linux');
    const prepararArtefato = arquivos => {
        fs.rmSync(artefato, { recursive: true, force: true });
        for (const [nome, conteudo] of Object.entries(arquivos)) escrever(path.join(artefato, nome), conteudo);
    };
    const rodarCommit = () => rodar('bash', ['-c', script], {
        cwd: trabalho,
        env: ambienteGit({
            RUNNER_TEMP: path.join(raiz, 'temp'),
            GITHUB_TOKEN: 'token-de-mentira',
            VERSAO_PLAYWRIGHT: '1.61.1',
            GITHUB_RUN_ID: '42',
            GITHUB_ACTOR: 'alguem',
            GITHUB_SHA: base,
            GITHUB_REF_NAME: 'fase4-teste',
        }),
    });
    const pontaDoRemoto = () => git(raiz, '--git-dir', remoto, 'rev-parse', 'refs/heads/fase4-teste');

    // Artefato com algo além de -linux.png, ou com um arquivo que não é PNG: nada muda.
    for (const [caso, arquivos, motivo] of [
        ['arquivo de outro tipo', { 'visual-layout.spec.js-snapshots/tela-a-linux.png': png('a1'), 'visual-layout.spec.js-snapshots/script.sh': 'echo oi' }, /algo além de imagens -linux\.png/],
        ['imagem de outra plataforma', { 'visual-layout.spec.js-snapshots/tela-a-win32.png': png('w') }, /algo além de imagens -linux\.png/],
        ['subpasta', { 'visual-layout.spec.js-snapshots/sub/tela-a-linux.png': png('a1') }, /algo além de imagens -linux\.png/],
        ['fora de pasta -snapshots', { 'tela-a-linux.png': png('a1') }, /algo além de imagens -linux\.png/],
        ['não é PNG', { 'visual-layout.spec.js-snapshots/tela-a-linux.png': 'texto' }, /não é uma imagem PNG/],
    ]) {
        prepararArtefato(arquivos);
        const r = rodarCommit();
        assert.notEqual(r.status, 0, `${caso}: o commit aceitou`);
        assert.match(r.stdout, motivo, `${caso}: ${r.stdout}${r.stderr}`);
        assert.equal(pontaDoRemoto(), base, `${caso}: a branch mudou`);
        git(trabalho, 'reset', '-q', '--hard', base);
        git(trabalho, 'clean', '-q', '-fd');
    }
    fs.rmSync(artefato, { recursive: true, force: true });
    fs.mkdirSync(artefato, { recursive: true });
    const vazio = rodarCommit();
    assert.notEqual(vazio.status, 0);
    assert.match(vazio.stdout, /veio sem imagens/);

    // Caso normal: troca as imagens só da pasta que veio, tira a que sumiu e empurra para a branch.
    prepararArtefato({
        'visual-layout.spec.js-snapshots/tela-a-linux.png': png('a1'),
        'visual-layout.spec.js-snapshots/tela-b-linux.png': png('b1'),
    });
    const ok = rodarCommit();
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /2 imagens -linux gravadas na branch fase4-teste/);
    const novo = pontaDoRemoto();
    assert.notEqual(novo, base);
    assert.equal(git(raiz, '--git-dir', remoto, 'rev-parse', `${novo}^`), base, 'o commit do bot fica em cima do commit que gerou as imagens');
    const mudou = git(raiz, '--git-dir', remoto, 'diff', '--name-status', base, novo).split('\n').sort();
    assert.deepEqual(mudou, [
        `A\t${pastaSnap}/tela-b-linux.png`,
        `D\t${pastaSnap}/velha-linux.png`,
        `M\t${pastaSnap}/tela-a-linux.png`,
    ]);
    assert.match(git(raiz, '--git-dir', remoto, 'log', '-1', '--format=%an %s', novo), /^github-actions\[bot\] Referências visuais -linux geradas no contêiner do Playwright v1\.61\.1$/);
    assert.doesNotMatch(ok.stdout + ok.stderr, /token-de-mentira/);

    // Mesmas imagens de novo: nada a gravar.
    git(trabalho, 'checkout', '-q', '--detach', novo);
    const igual = rodarCommit();
    assert.equal(igual.status, 0, igual.stdout + igual.stderr);
    assert.match(igual.stdout, /nada a gravar/);
    assert.equal(pontaDoRemoto(), novo);

    // A branch andou depois do disparo: o push é recusado (sem forçar) e a branch fica como está.
    git(trabalho, 'checkout', '-q', '--detach', base);
    prepararArtefato({ 'visual-layout.spec.js-snapshots/tela-a-linux.png': png('a2') });
    const atrasado = rodarCommit();
    assert.notEqual(atrasado.status, 0);
    assert.match(atrasado.stdout, /andou depois do disparo/);
    assert.equal(pontaDoRemoto(), novo);
});
