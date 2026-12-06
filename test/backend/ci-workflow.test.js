// Testes automáticos no GitHub (fase 4, AG13 = G5-S1; ENG-06, decisões D1, D2 e D3 e
// contrato K1 do G5). Confere .github/workflows/ci.yml e .github/dependabot.yml lendo o texto,
// sem pacote de YAML: um leitor pequeno, só do pedaço de YAML que o workflow usa (mapas e
// listas por recuo, texto entre aspas, bloco '|' e lista entre colchetes), que recusa o resto
// com a linha do problema.
// O que se exige (problemasDoWorkflow):
//  - os jobs do D1 com os nomes que a proteção do main marca (D2): padroes-e-docs,
//    servidor (20.19.0), servidor (22), interface e e2e, que não rodam na agenda semanal e não
//    têm passo que falha sem reprovar; os informativos (acessibilidade, auditoria, windows e
//    carga) falham com um ::warning:: sem travar a junção; windows e carga só na agenda e no
//    disparo manual; pacote só no disparo manual com "pacote" marcado, guardando o ZIP;
//  - os comandos que rodam iguais na máquina (D3): todo `npm run X` existe no package.json e
//    todo `node <arquivo>` existe ou só roda quando hashFiles(<arquivo>) acha o arquivo;
//  - o e2e com todos os specs menos visual-layout e acessibilidade-telas (a linha de shell é
//    aplicada aqui à pasta test/e2e de verdade);
//  - o piso do Node (engines do package.json) e o Node do pacote (scripts/release/binarios.json)
//    na matriz do servidor; a pré-carga de rotas executadas (AG24) no servidor (22);
//  - permissions contents: read só no topo; actions oficiais fixadas pelo SHA de 40
//    caracteres com a versão no comentário, o mesmo SHA em todo lugar; checkout sem guardar a
//    credencial;
//  - o Dependabot com github-actions, além do npm da raiz e de web/.
// Cada regra também é provada por uma versão estragada do próprio ci.yml.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const CI_FILE = path.join(ROOT, '.github', 'workflows', 'ci.yml');
const DEPENDABOT_FILE = path.join(ROOT, '.github', 'dependabot.yml');

const OBRIGATORIOS = ['padroes-e-docs', 'servidor', 'interface', 'e2e'];
const INFORMATIVOS = ['acessibilidade', 'auditoria', 'windows', 'carga'];
const SOB_PEDIDO = ['pacote'];
const NOMES_NA_PROTECAO = ['padroes-e-docs', 'servidor (20.19.0)', 'servidor (22)', 'interface', 'e2e'];
const FORA_DO_E2E = ['visual-layout.spec.js', 'acessibilidade-telas.spec.js'];
const DONOS_DE_ACTION = ['actions'];

function lerTexto(arquivo) {
    return fs.readFileSync(arquivo, 'utf8').replace(/\r\n?/g, '\n');
}

// ---------------------------------------------------------------------------------------
// Leitor de YAML do pedaço que o workflow usa.

function lerYaml(texto, nome = 'yaml') {
    const linhas = texto.replace(/\r\n?/g, '\n').split('\n').map((bruta, i) => ({ bruta, numero: i + 1 }));
    let pos = 0;
    const erro = (linha, mensagem) => { throw new Error(`${nome} linha ${linha.numero}: ${mensagem}`); };
    const recuo = linha => linha.bruta.length - linha.bruta.trimStart().length;
    for (const linha of linhas) if (/^\s*\t/.test(linha.bruta)) erro(linha, 'tabulação no recuo');

    function proxima() {
        while (pos < linhas.length) {
            const t = linhas[pos].bruta.trim();
            if (t === '' || t.startsWith('#')) pos += 1;
            else break;
        }
        return pos < linhas.length ? linhas[pos] : null;
    }

    // Tira o comentário do fim (' #' fora de aspas).
    function semComentario(texto) {
        let aspa = null;
        for (let i = 0; i < texto.length; i += 1) {
            const c = texto[i];
            if (aspa) {
                if (c === aspa) aspa = null;
            } else if (c === '"' || c === "'") {
                if (i === 0 || /[\s[,]/.test(texto[i - 1])) aspa = c;
            } else if (c === '#' && (i === 0 || /\s/.test(texto[i - 1]))) {
                return texto.slice(0, i).trimEnd();
            }
        }
        return texto.trimEnd();
    }

    function escalar(texto, linha) {
        const t = texto.trim();
        if (t.startsWith("'")) {
            if (!/^'(?:[^']|'')*'$/.test(t)) erro(linha, `texto entre aspas simples mal fechado: ${t}`);
            return t.slice(1, -1).replace(/''/g, "'");
        }
        if (t.startsWith('"')) {
            try { return JSON.parse(t); } catch (_e) { erro(linha, `texto entre aspas duplas inválido: ${t}`); }
        }
        if (/^[{&*!%@`]/.test(t)) erro(linha, `valor que este leitor não entende: ${t}`);
        if (/:\s/.test(t)) erro(linha, `': ' dentro de um valor sem aspas: ${t}`);
        if (t === 'true') return true;
        if (t === 'false') return false;
        if (/^-?\d+$/.test(t)) return Number(t);
        return t;
    }

    function listaEntreColchetes(texto, linha) {
        const dentro = texto.trim();
        if (!dentro.endsWith(']')) erro(linha, `lista entre colchetes mal fechada: ${dentro}`);
        const corpo = dentro.slice(1, -1).trim();
        return corpo ? corpo.split(',').map(item => escalar(item, linha)) : [];
    }

    // Bloco literal '|' (ou '|-', sem a quebra de linha final): as linhas mais recuadas que a
    // chave, sem o recuo comum.
    function blocoLiteral(recuoDaChave, final) {
        const partes = [];
        while (pos < linhas.length) {
            const linha = linhas[pos];
            if (linha.bruta.trim() !== '' && recuo(linha) <= recuoDaChave) break;
            partes.push(linha.bruta);
            pos += 1;
        }
        while (partes.length && partes[partes.length - 1].trim() === '') partes.pop();
        const comum = Math.min(...partes.filter(p => p.trim()).map(p => p.length - p.trimStart().length));
        return partes.map(p => p.slice(comum)).join('\n') + (partes.length ? final : '');
    }

    function valor(resto, linha, recuoDaChave) {
        const limpo = semComentario(resto).trim();
        if (limpo === '') {
            const seguinte = proxima();
            if (!seguinte || recuo(seguinte) <= recuoDaChave) return null;
            return bloco(recuo(seguinte));
        }
        if (limpo === '|' || limpo === '|-') return blocoLiteral(recuoDaChave, limpo === '|' ? '\n' : '');
        if (limpo.startsWith('[')) return listaEntreColchetes(limpo, linha);
        return escalar(limpo, linha);
    }

    // "chave: resto" de uma linha (sem o recuo). Devolve [chave, resto] ou null.
    function chaveValor(conteudo) {
        const m = /^("[^"]*"|'[^']*'|[^\s'"#][^:]*?):(?:\s+(.*)|)$/.exec(conteudo);
        if (!m) return null;
        return [escalar(m[1], { numero: 0 }), m[2] || ''];
    }

    function entrada(objeto, conteudo, linha, recuoDaChave) {
        const par = chaveValor(conteudo);
        if (!par) erro(linha, `esperava "chave: valor": ${conteudo}`);
        const [chave, resto] = par;
        if (Object.hasOwn(objeto, chave)) erro(linha, `chave repetida: ${chave}`);
        objeto[chave] = valor(resto, linha, recuoDaChave);
    }

    function mapa(nivel, objeto = {}) {
        for (;;) {
            const linha = proxima();
            if (!linha) break;
            const r = recuo(linha);
            if (r < nivel) break;
            if (r > nivel) erro(linha, 'recuo inesperado');
            const conteudo = linha.bruta.slice(r);
            if (conteudo === '-' || conteudo.startsWith('- ')) erro(linha, 'item de lista no lugar de uma chave (recue a lista para dentro da chave)');
            pos += 1;
            entrada(objeto, conteudo, linha, r);
        }
        return objeto;
    }

    function sequencia(nivel) {
        const itens = [];
        for (;;) {
            const linha = proxima();
            if (!linha) break;
            const r = recuo(linha);
            if (r < nivel) break;
            if (r > nivel) erro(linha, 'recuo inesperado');
            const conteudo = linha.bruta.slice(r);
            if (!(conteudo === '-' || conteudo.startsWith('- '))) erro(linha, 'esperava um item de lista');
            pos += 1;
            const depois = conteudo.slice(1).trimStart();
            const recuoDoItem = r + (conteudo.length - depois.length);
            if (depois === '' || depois.startsWith('#')) {
                itens.push(valor('', linha, r));
            } else if (chaveValor(semComentario(depois))) {
                const objeto = {};
                entrada(objeto, depois, linha, recuoDoItem);
                itens.push(mapa(recuoDoItem, objeto));
            } else {
                itens.push(valor(depois, linha, r));
            }
        }
        return itens;
    }

    function bloco(nivel) {
        const linha = proxima();
        if (!linha) return null;
        const conteudo = linha.bruta.slice(recuo(linha));
        return conteudo === '-' || conteudo.startsWith('- ') ? sequencia(nivel) : mapa(nivel);
    }

    const primeira = proxima();
    if (!primeira) return {};
    if (recuo(primeira) !== 0) erro(primeira, 'o documento precisa começar sem recuo');
    const resultado = bloco(0);
    const sobra = proxima();
    if (sobra) erro(sobra, 'linha fora da estrutura');
    return resultado;
}

// ---------------------------------------------------------------------------------------
// Regras do workflow.

function contextoDoRepositorio() {
    const pacote = JSON.parse(lerTexto(path.join(ROOT, 'package.json')));
    const binarios = JSON.parse(lerTexto(path.join(ROOT, 'scripts', 'release', 'binarios.json')));
    const pastaE2e = path.join(ROOT, 'test', 'e2e');
    return {
        scripts: pacote.scripts || {},
        engineNode: (pacote.engines || {}).node || '',
        nodeDoPacote: binarios.node && binarios.node.versao,
        specsE2e: fs.readdirSync(pastaE2e).filter(nome => nome.endsWith('.spec.js')).sort(),
        existe: relativo => fs.existsSync(path.join(ROOT, relativo)),
    };
}

const textoDe = v => (v === null || v === undefined ? '' : String(v));
const passosDe = job => (Array.isArray(job && job.steps) ? job.steps : []);
const comandosDe = job => passosDe(job).filter(p => p && p.run !== undefined).map(p => textoDe(p.run));

// Condição de um passo que só roda quando hashFiles(<arquivo>) acha o arquivo.
function arquivoDaGuarda(condicao) {
    const m = /hashFiles\('([^']+)'\)\s*!=\s*''/.exec(textoDe(condicao));
    return m ? m[1] : null;
}

function problemasDoWorkflow(texto, ctx) {
    const problemas = [];
    let doc;
    try {
        doc = lerYaml(texto, 'ci.yml');
    } catch (erro) {
        return [erro.message];
    }
    if (!doc || typeof doc !== 'object') return ['ci.yml vazio'];
    const jobs = doc.jobs || {};

    // Gatilhos (D1).
    const gatilhos = doc.on || {};
    const push = gatilhos.push || {};
    for (const ramo of ['main', 'fase*']) if (!(push.branches || []).includes(ramo)) problemas.push(`push sem a branch '${ramo}'`);
    if (!((gatilhos.pull_request || {}).branches || []).includes('main')) problemas.push('pull_request sem o main');
    if (!Object.hasOwn(gatilhos, 'workflow_dispatch')) problemas.push('sem workflow_dispatch (disparo manual)');
    const entradaPacote = ((gatilhos.workflow_dispatch || {}).inputs || {}).pacote;
    if (!entradaPacote || entradaPacote.type !== 'boolean' || entradaPacote.default !== false) problemas.push('workflow_dispatch sem a entrada "pacote" (boolean, desmarcada)');
    const agendas = (gatilhos.schedule || []).map(item => item && item.cron);
    if (agendas.length !== 1 || agendas[0] !== '0 6 * * 1') problemas.push(`agenda semanal diferente de segunda 06:00 UTC: ${JSON.stringify(agendas)}`);

    // Permissões e concorrência.
    const permissoes = doc.permissions;
    if (!permissoes || JSON.stringify(permissoes) !== JSON.stringify({ contents: 'read' })) problemas.push(`permissions do topo precisa ser só contents: read (achei ${JSON.stringify(permissoes)})`);
    const concorrencia = doc.concurrency || {};
    if (concorrencia['cancel-in-progress'] !== true || !textoDe(concorrencia.group).includes('github.ref')) problemas.push('concurrency precisa cancelar o run anterior da mesma ref');

    // Conjunto de jobs.
    const esperados = [...OBRIGATORIOS, ...INFORMATIVOS, ...SOB_PEDIDO].sort();
    const achados = Object.keys(jobs).sort();
    if (JSON.stringify(achados) !== JSON.stringify(esperados)) problemas.push(`jobs ${achados.join(', ')}; esperava ${esperados.join(', ')}`);

    for (const [id, job] of Object.entries(jobs)) {
        if (!job || typeof job !== 'object') { problemas.push(`job ${id} vazio`); continue; }
        if (job['timeout-minutes'] !== 25) problemas.push(`job ${id} sem timeout-minutes: 25`);
        if (!job['runs-on']) problemas.push(`job ${id} sem runs-on`);
        if (job.permissions !== undefined) problemas.push(`job ${id} muda as permissões (só contents: read, no topo)`);
        for (const passo of passosDe(job)) {
            const usa = passo && passo.uses;
            if (usa && String(usa).startsWith('actions/checkout@') && (passo.with || {})['persist-credentials'] !== false) problemas.push(`job ${id}: checkout sem persist-credentials: false`);
        }
    }

    // Obrigatórios (D2): nome que a proteção do main marca, fora da agenda, nunca verdes na falha.
    const nomesDeCheck = [];
    for (const id of OBRIGATORIOS) {
        const job = jobs[id];
        if (!job) continue;
        if (textoDe(job.if).replace(/\s+/g, ' ') !== "github.event_name != 'schedule'") problemas.push(`job obrigatório ${id} precisa de if: github.event_name != 'schedule'`);
        if (job['continue-on-error'] !== undefined || passosDe(job).some(p => p && p['continue-on-error'] !== undefined)) problemas.push(`job obrigatório ${id} tem continue-on-error (a falha precisa reprovar)`);
        const nome = textoDe(job.name);
        const matriz = ((job.strategy || {}).matrix || {}).include;
        if (Array.isArray(matriz) && nome.includes('${{ matrix.node }}')) {
            for (const item of matriz) nomesDeCheck.push(nome.replace('${{ matrix.node }}', textoDe(item && item.node)));
        } else {
            nomesDeCheck.push(nome);
        }
    }
    for (const nome of NOMES_NA_PROTECAO) if (!nomesDeCheck.includes(nome)) problemas.push(`nenhum job obrigatório se chama "${nome}" (nome marcado na proteção do main)`);

    // Informativos: passo com continue-on-error e, depois dele, um ::warning:: só na falha.
    for (const id of INFORMATIVOS) {
        const passos = passosDe(jobs[id]);
        const tolerantes = passos.filter(p => p && p['continue-on-error'] === true);
        if (!tolerantes.length) problemas.push(`job informativo ${id} sem passo com continue-on-error: true`);
        for (const passo of tolerantes) {
            if (!passo.id) { problemas.push(`job ${id}: passo tolerante sem id`); continue; }
            const aviso = passos.find(p => p && textoDe(p.if).replace(/\s+/g, ' ') === `steps.${passo.id}.outcome == 'failure'` && /::warning\b/.test(textoDe(p.run)));
            if (!aviso) problemas.push(`job ${id}: falta o ::warning:: quando o passo ${passo.id} falha`);
        }
    }
    const soAgenda = "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'";
    for (const id of ['windows', 'carga']) {
        if (jobs[id] && textoDe(jobs[id].if).replace(/\s+/g, ' ') !== soAgenda) problemas.push(`job ${id} precisa rodar só na agenda e no disparo manual`);
    }
    if (jobs.windows && !/^windows-/.test(textoDe(jobs.windows['runs-on']))) problemas.push('job windows não roda no Windows');
    if (jobs.auditoria && jobs.auditoria.if !== undefined) problemas.push('job auditoria precisa rodar em todo evento (inclusive na agenda)');
    if (jobs.acessibilidade && textoDe(jobs.acessibilidade.if).replace(/\s+/g, ' ') !== "github.event_name != 'schedule'") problemas.push("job acessibilidade precisa de if: github.event_name != 'schedule'");
    if (jobs.pacote) {
        const condicao = textoDe(jobs.pacote.if);
        if (!condicao.includes("github.event_name == 'workflow_dispatch'") || !condicao.includes('inputs.pacote')) problemas.push('job pacote precisa rodar só no disparo manual com "pacote" marcado');
        const guarda = passosDe(jobs.pacote).find(p => p && String(p.uses || '').startsWith('actions/upload-artifact@'));
        const caminhos = textoDe(guarda && (guarda.with || {}).path);
        if (!guarda || !caminhos.includes('windows-x64.zip') || (guarda.with || {})['if-no-files-found'] !== 'error') problemas.push('job pacote precisa guardar o ZIP do Windows (if-no-files-found: error)');
    }

    // Comandos (D3): os mesmos da máquina, cada um onde o D1 diz.
    const exige = (id, comando) => {
        if (jobs[id] && !comandosDe(jobs[id]).some(run => run.split('\n').some(l => l.trim() === comando || l.trim().startsWith(`${comando} `)))) problemas.push(`job ${id} sem o comando "${comando}"`);
    };
    exige('padroes-e-docs', 'npm run test:docs');
    exige('padroes-e-docs', 'node scripts/qualidade/verificar-padroes.js');
    exige('servidor', 'npm ci');
    exige('servidor', 'npm run test:backend');
    exige('servidor', 'node scripts/qualidade/rotas-testadas.js');
    exige('interface', 'npm --prefix web ci');
    exige('interface', 'npm run test:web');
    exige('interface', 'npm run build');
    exige('interface', 'npm run check:bundle');
    exige('e2e', 'npm run build');
    exige('e2e', 'npx playwright install --with-deps chromium');
    exige('acessibilidade', 'npx playwright test test/e2e/acessibilidade-telas.spec.js');
    exige('auditoria', 'npm run test:audit');
    exige('windows', 'npm run test:backend');
    exige('carga', 'node test/load/sala-cheia.js --volume');
    exige('pacote', 'npm run release');
    if (jobs.interface) {
        const ordem = ['npm run test:web', 'npm run build', 'npm run check:bundle'].map(c => comandosDe(jobs.interface).findIndex(r => r.trim() === c));
        if (ordem.some(i => i < 0) || ordem[0] > ordem[1] || ordem[1] > ordem[2]) problemas.push('job interface fora da ordem test:web, build, check:bundle');
    }

    // Todo `npm run X` existe; todo `node <arquivo>` existe ou está guardado por hashFiles.
    for (const [id, job] of Object.entries(jobs)) {
        for (const passo of passosDe(job)) {
            if (!passo || passo.run === undefined) continue;
            for (const m of textoDe(passo.run).matchAll(/\bnpm run ([\w:.-]+)/g)) {
                if (!Object.hasOwn(ctx.scripts, m[1])) problemas.push(`job ${id}: npm run ${m[1]} não existe no package.json`);
            }
            for (const m of textoDe(passo.run).matchAll(/(?:^|[\s;&|(])node ((?:\.\/)?[\w./-]+\.(?:c|m)?js)\b/g)) {
                const arquivo = m[1].replace(/^\.\//, '');
                if (!ctx.existe(arquivo) && arquivoDaGuarda(passo.if) !== arquivo) problemas.push(`job ${id}: node ${arquivo} não existe e o passo não tem if: hashFiles('${arquivo}') != ''`);
            }
        }
    }
    // Passos da varredura e da carga só rodam com o arquivo (o resto do job vira aviso).
    for (const [id, arquivo] of [['acessibilidade', 'test/e2e/acessibilidade-telas.spec.js'], ['carga', 'test/load/sala-cheia.js']]) {
        const passos = passosDe(jobs[id]);
        const semGuarda = passos.slice(1).filter(p => p && arquivoDaGuarda(p.if) !== arquivo && !/^steps\.\w+\.outcome == 'failure'$/.test(textoDe(p.if).trim()) && !textoDe(p.if).includes(`hashFiles('${arquivo}') == ''`));
        if (semGuarda.length) problemas.push(`job ${id}: passo sem if: hashFiles('${arquivo}') != '' (${semGuarda.map(p => p.name || p.uses).join(', ')})`);
    }

    // Servidor: piso do engines e Node do pacote na matriz; pré-carga de rotas no 22.
    if (jobs.servidor) {
        const matriz = (((jobs.servidor.strategy || {}).matrix || {}).include) || [];
        const nodes = matriz.map(item => textoDe(item && item.node));
        const piso = (/^>=\s*(\d+\.\d+\.\d+)$/.exec(ctx.engineNode) || [])[1];
        if (!piso) problemas.push(`engines.node do package.json fora do formato ">=X.Y.Z": ${ctx.engineNode}`);
        else if (!nodes.includes(piso)) problemas.push(`matriz do servidor sem o piso do engines (${piso}): ${nodes.join(', ')}`);
        const majorDoPacote = textoDe(ctx.nodeDoPacote).split('.')[0];
        if (!nodes.includes(majorDoPacote)) problemas.push(`matriz do servidor sem o Node do pacote (${majorDoPacote}, de binarios.json): ${nodes.join(', ')}`);
        if (((jobs.servidor.strategy || {})['fail-fast']) !== false) problemas.push('matriz do servidor precisa de fail-fast: false (um Node não esconde o outro)');
        const comRotas = matriz.filter(item => item && item.rotas === true).map(item => textoDe(item.node));
        if (JSON.stringify(comRotas) !== JSON.stringify([majorDoPacote])) problemas.push(`a medida das rotas executadas roda só no Node ${majorDoPacote}: ${JSON.stringify(comRotas)}`);
        const medindo = passosDe(jobs.servidor).find(p => p && textoDe(p.run).trim() === 'npm run test:backend' && (p.env || {}).ICLASS_ROTAS_DIR);
        const env = (medindo && medindo.env) || {};
        if (!medindo || !/^--require \$\{\{ github\.workspace \}\}\/test\/support\/rotas-executadas\.js$/.test(textoDe(env.NODE_OPTIONS)) || !textoDe(env.ICLASS_ROTAS_DIR).includes('runner.temp')) {
            problemas.push('servidor (22) sem a pré-carga test/support/rotas-executadas.js por caminho absoluto (NODE_OPTIONS) e ICLASS_ROTAS_DIR');
        } else {
            const pasta = textoDe(env.ICLASS_ROTAS_DIR).replace('${{ runner.temp }}', '$RUNNER_TEMP');
            const confere = comandosDe(jobs.servidor).find(r => r.includes('scripts/qualidade/rotas-testadas.js'));
            if (!confere || !confere.includes(`--dir "${pasta}"`)) problemas.push(`rotas-testadas.js precisa ler a mesma pasta da pré-carga (--dir "${pasta}")`);
        }
        const semRotas = passosDe(jobs.servidor).filter(p => p && textoDe(p.run).trim() === 'npm run test:backend');
        if (semRotas.length !== 2 || !semRotas.some(p => textoDe(p.if).includes('!matrix.rotas'))) problemas.push('servidor (20.19.0) precisa rodar a suíte sem a pré-carga');
    }

    // Node de cada setup-node: o piso, o do pacote ou o da matriz.
    for (const [id, job] of Object.entries(jobs)) {
        for (const passo of passosDe(job)) {
            if (!passo || !String(passo.uses || '').startsWith('actions/setup-node@')) continue;
            const versao = textoDe((passo.with || {})['node-version']);
            const permitidas = ['20.19.0', textoDe(ctx.nodeDoPacote).split('.')[0], '${{ matrix.node }}'];
            if (!permitidas.includes(versao)) problemas.push(`job ${id}: setup-node com node-version "${versao}" (use ${permitidas.join(', ')})`);
            const comNpmCi = comandosDe(job).some(r => r.trim() === 'npm ci');
            const cacheLigado = (passo.with || {}).cache === 'npm';
            if (comNpmCi && (!cacheLigado || !textoDe((passo.with || {})['cache-dependency-path']).includes('web/package-lock.json'))) problemas.push(`job ${id}: setup-node sem cache npm dos dois package-lock`);
            if (!comNpmCi && (passo.with || {})['package-manager-cache'] !== false) problemas.push(`job ${id}: sem npm ci, o setup-node precisa de package-manager-cache: false`);
        }
    }

    // e2e: a lista por shell, aplicada aqui à pasta test/e2e.
    if (jobs.e2e) {
        const linha = comandosDe(jobs.e2e).find(r => r.includes('npx playwright test'));
        const m = /^npx playwright test \$\(ls (\S+) \| grep -v -E '([^']+)'\)$/.exec(textoDe(linha).trim());
        if (!m) {
            problemas.push(`job e2e sem a lista por shell "npx playwright test $(ls test/e2e/*.spec.js | grep -v -E '...')": ${linha}`);
        } else if (m[1] !== 'test/e2e/*.spec.js') {
            problemas.push(`job e2e lista ${m[1]} em vez de test/e2e/*.spec.js`);
        } else {
            let filtro;
            try { filtro = new RegExp(m[2]); } catch (erro) { problemas.push(`filtro do e2e inválido: ${erro.message}`); }
            if (filtro) {
                const ficam = nome => !filtro.test(`test/e2e/${nome}`);
                for (const nome of FORA_DO_E2E) if (ficam(nome)) problemas.push(`o e2e roda ${nome}`);
                const vizinhos = ['acessibilidade-helper.spec.js', 'layout.spec.js', 'visual-layout-extra.spec.js', 'outra-acessibilidade-telas.spec.js'];
                for (const nome of [...ctx.specsE2e.filter(n => !FORA_DO_E2E.includes(n)), ...vizinhos]) if (!ficam(nome)) problemas.push(`o e2e deixa de fora ${nome}`);
            }
        }
        const relatorio = passosDe(jobs.e2e).find(p => p && String(p.uses || '').startsWith('actions/upload-artifact@'));
        if (!relatorio || textoDe(relatorio.if) !== 'failure()' || !textoDe((relatorio.with || {}).path).includes('playwright-report')) problemas.push('job e2e precisa guardar o playwright-report na falha');
        const cache = passosDe(jobs.e2e).find(p => p && String(p.uses || '').startsWith('actions/cache@'));
        if (!cache || textoDe((cache.with || {}).path) !== '~/.cache/ms-playwright' || !textoDe((cache.with || {}).key).includes('steps.playwright.outputs.versao')) problemas.push('job e2e sem o cache do Chromium por versão do Playwright');
    }

    // Actions oficiais fixadas pelo SHA completo, com a versão no comentário, o mesmo SHA em todo lugar.
    const shaPorAction = new Map();
    for (const [i, linha] of texto.replace(/\r\n?/g, '\n').split('\n').entries()) {
        const usa = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(linha);
        if (!usa) continue;
        const ref = /^([\w.-]+)\/([\w.-]+)@([^\s#]+)$/.exec(usa[1]);
        if (!ref) { problemas.push(`linha ${i + 1}: uses fora do formato dono/action@sha: ${usa[1]}`); continue; }
        const [, dono, action, versao] = ref;
        if (!DONOS_DE_ACTION.includes(dono)) problemas.push(`linha ${i + 1}: action de fora das oficiais: ${dono}/${action}`);
        if (!/^[0-9a-f]{40}$/.test(versao)) problemas.push(`linha ${i + 1}: ${dono}/${action} não está fixada por SHA de 40 caracteres (${versao})`);
        if (!/^\s+# v\d+(?:\.\d+){0,2}\s*$/.test(usa[2])) problemas.push(`linha ${i + 1}: ${dono}/${action} sem a versão no comentário (# vX.Y.Z)`);
        const chave = `${dono}/${action}`;
        if (shaPorAction.has(chave) && shaPorAction.get(chave) !== versao) problemas.push(`${chave} com SHAs diferentes no mesmo workflow`);
        shaPorAction.set(chave, versao);
    }
    for (const necessaria of ['actions/checkout', 'actions/setup-node', 'actions/cache', 'actions/upload-artifact']) if (!shaPorAction.has(necessaria)) problemas.push(`ci.yml não usa ${necessaria}`);
    return problemas;
}

function problemasDoDependabot(texto) {
    let doc;
    try {
        doc = lerYaml(texto, 'dependabot.yml');
    } catch (erro) {
        return [erro.message];
    }
    const problemas = [];
    if (!doc || doc.version !== 2) problemas.push('dependabot.yml sem version: 2');
    const updates = (doc && doc.updates) || [];
    const tem = (ecossistema, pasta) => updates.find(u => u && u['package-ecosystem'] === ecossistema && u.directory === pasta);
    for (const [ecossistema, pasta] of [['npm', '/'], ['npm', '/web'], ['github-actions', '/']]) {
        const item = tem(ecossistema, pasta);
        if (!item) problemas.push(`dependabot.yml sem ${ecossistema} em ${pasta}`);
        else if (!item.schedule || item.schedule.interval !== 'weekly') problemas.push(`dependabot.yml: ${ecossistema} em ${pasta} sem agenda semanal`);
    }
    return problemas;
}

// ---------------------------------------------------------------------------------------

test('[UC-CI-001] o leitor de YAML entende o pedaço que o workflow usa e recusa o resto', () => {
    const doc = lerYaml([
        '# comentário',
        'name: Teste # comentário no fim',
        'on:',
        '  push:',
        '    branches:',
        "      - 'fase*'",
        '      - main',
        '  workflow_dispatch:',
        'jobs:',
        '  a:',
        '    timeout-minutes: 25',
        '    if: ${{ !matrix.rotas }}',
        '    steps:',
        '      - uses: actions/checkout@abc # v1',
        '        with:',
        '          persist-credentials: false',
        '      - name: "Dois # pontos: aqui"',
        '        run: |',
        '          linha 1',
        '',
        '          linha 3 # fica',
        '      - run: echo "::warning title=X::y"',
        '    lista: [a, \'b c\']',
    ].join('\n'));
    assert.equal(doc.name, 'Teste');
    assert.deepEqual(doc.on.push.branches, ['fase*', 'main']);
    assert.equal(doc.on.workflow_dispatch, null);
    assert.equal(doc.jobs.a['timeout-minutes'], 25);
    assert.equal(doc.jobs.a.if, '${{ !matrix.rotas }}');
    assert.deepEqual(doc.jobs.a.steps[0], { uses: 'actions/checkout@abc', with: { 'persist-credentials': false } });
    assert.equal(doc.jobs.a.steps[1].name, 'Dois # pontos: aqui');
    assert.equal(doc.jobs.a.steps[1].run, 'linha 1\n\nlinha 3 # fica\n');
    assert.equal(doc.jobs.a.steps[2].run, 'echo "::warning title=X::y"');
    assert.deepEqual(doc.jobs.a.lista, ['a', 'b c']);

    assert.throws(() => lerYaml('a:\n\tb: 1'), /linha 2: tabulação/);
    assert.throws(() => lerYaml('a: 1\na: 2'), /linha 2: chave repetida/);
    assert.throws(() => lerYaml('a:\n  b: 1\n    c: 2'), /linha 3: recuo inesperado/);
    assert.throws(() => lerYaml('a: x: y'), /': ' dentro de um valor/);
    assert.throws(() => lerYaml('a: {b: 1}'), /não entende/);
    assert.throws(() => lerYaml('a:\n- b'), /linha 2: item de lista no lugar de uma chave/);
});

test('[UC-CI-001] ci.yml tem os jobs do D1, obrigatórios do D2 e comandos que rodam iguais na máquina', () => {
    assert.ok(fs.existsSync(CI_FILE), '.github/workflows/ci.yml não existe');
    assert.deepEqual(problemasDoWorkflow(lerTexto(CI_FILE), contextoDoRepositorio()), []);
});

test('[UC-CI-001] dependabot.yml atualiza npm (raiz e web) e as actions do GitHub', () => {
    assert.deepEqual(problemasDoDependabot(lerTexto(DEPENDABOT_FILE)), []);
    assert.match(
        problemasDoDependabot(lerTexto(DEPENDABOT_FILE).replace('package-ecosystem: "github-actions"', 'package-ecosystem: "docker"')).join('\n'),
        /sem github-actions em \//,
    );
});

test('[UC-CI-001] cada regra do ci.yml reprova uma versão estragada do próprio arquivo', () => {
    const original = lerTexto(CI_FILE);
    const ctx = contextoDoRepositorio();
    const estragos = [
        ['action por tag', t => t.replace(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v7'), /não está fixada por SHA/],
        ['action sem versão no comentário', t => t.replace(/(actions\/cache@[0-9a-f]{40}) # v[\d.]+/, '$1'), /sem a versão no comentário/],
        ['action de fora', t => t.replace(/actions\/upload-artifact@/, 'alguem/upload-artifact@'), /de fora das oficiais/],
        ['SHA diferente', t => t.replace(/(actions\/setup-node@)[0-9a-f]{40}/, `$1${'a'.repeat(40)}`), /SHAs diferentes/],
        ['permissão de escrita', t => t.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'), /contents: read/],
        ['checkout guardando a credencial', t => t.replace('persist-credentials: false', 'persist-credentials: true'), /persist-credentials: false/],
        ['sem o Node 20.19.0', t => t.replace("- node: '20.19.0'", "- node: '20'"), /sem o piso do engines \(20\.19\.0\)/],
        ['obrigatório na agenda', t => t.replace(/(  interface:\n    name: interface\n)    if: github\.event_name != 'schedule'\n/, '$1'), /obrigatório interface precisa de if/],
        ['obrigatório que não reprova', t => t.replace('      - name: Testes da interface\n', '      - name: Testes da interface\n        continue-on-error: true\n'), /obrigatório interface tem continue-on-error/],
        ['informativo sem aviso', t => t.replace(/      - name: Aviso da auditoria\n        if: [^\n]+\n        run: [^\n]+\n/, ''), /falta o ::warning:: quando o passo auditoria falha/],
        ['e2e com o visual', t => t.split("'/(visual-layout|acessibilidade-telas)\\.spec\\.js$'").join("'/acessibilidade-telas\\.spec\\.js$'"), /o e2e roda visual-layout\.spec\.js/],
        ['e2e sem o helper de acessibilidade', t => t.split("'/(visual-layout|acessibilidade-telas)\\.spec\\.js$'").join("'/(visual-layout|acessibilidade-[a-z]+)\\.spec\\.js$'"), /deixa de fora acessibilidade-helper\.spec\.js/],
        ['script que não existe', t => t.replace('run: npm run check:bundle', 'run: npm run check:pacote'), /npm run check:pacote não existe/],
        ['carga sem guarda', t => t.replace(/(      - name: Sala cheia fazendo prova\n        id: carga\n)        if: [^\n]+\n/, '$1'), /node test\/load\/sala-cheia\.js não existe|passo sem if: hashFiles\('test\/load\/sala-cheia\.js'\)/],
        ['rotas sem a pré-carga', t => t.replace('NODE_OPTIONS: --require ${{ github.workspace }}/test/support/rotas-executadas.js', 'NODE_OPTIONS: --require ./test/support/rotas-executadas.js'), /pré-carga test\/support\/rotas-executadas\.js por caminho absoluto/],
        ['rotas lendo outra pasta', t => t.replace('--dir "$RUNNER_TEMP/rotas-executadas"', '--dir "$RUNNER_TEMP/outra"'), /mesma pasta da pré-carga/],
        ['windows em todo push', t => t.replace(/(  windows:\n    name: windows\n)    if: [^\n]+\n/, '$1'), /job windows precisa rodar só na agenda/],
        ['pacote em todo disparo', t => t.replace("if: github.event_name == 'workflow_dispatch' && inputs.pacote", "if: github.event_name == 'workflow_dispatch'"), /job pacote precisa rodar só no disparo manual/],
        ['job a mais', t => `${t}\n  extra:\n    runs-on: ubuntu-latest\n    timeout-minutes: 25\n    steps:\n      - run: echo oi\n`, /jobs .*extra/],
        ['YAML quebrado', t => t.replace('jobs:\n', 'jobs:\n\t'), /tabulação/],
    ];
    for (const [nome, estragar, esperado] of estragos) {
        const estragado = estragar(original);
        assert.notEqual(estragado, original, `o estrago "${nome}" não mudou o arquivo (o ci.yml mudou: ajuste o teste)`);
        const problemas = problemasDoWorkflow(estragado, ctx);
        assert.match(problemas.join('\n'), esperado, `o estrago "${nome}" passou: ${JSON.stringify(problemas)}`);
    }
});
