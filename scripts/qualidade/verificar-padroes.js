#!/usr/bin/env node
// Verificador de padrões do código (fase 4, AG22 = G5-S4a; ENG-12, ENG-09 e ENG-11; decisões
// D4 e D5 e contrato K3 do G5). Faz o papel de um lint sem pacote nenhum: só Node.
// Uso:
//   node scripts/qualidade/verificar-padroes.js          confere o repositório contra a dívida
//        test/qualidade/padroes-divida.json e sai com 1 se algo piorou;
//   --atualizar          regrava a dívida com as contagens de hoje (só o G5 e a integração, nas
//                        junções; as trilhas não regravam). Recusa (saída 1, nada gravado) se
//                        alguma contagem SUBIR ou entrar arquivo novo, a menos que se passe
//                        --permitir-novas (só na criação da dívida ou quando a junção decide
//                        aceitar o que entrou). Com a R8 ligada, os tetos só descem;
//   --gravar-tetos-r8    (integradora, na J0) grava como teto o tamanho de hoje de cada arquivo
//                        da R8 acima de 800 linhas e liga a reprovação da R8. Com a R8 já
//                        ligada, recusa teto que subiria, a menos que se passe --permitir-novas.
//                        Na J0 o comando é um só: --atualizar --gravar-tetos-r8 (o --atualizar
//                        sozinho deixa a R8 só informativa e diz isso em voz alta);
//   --json               imprime no stdout só o resumo em JSON;
//   --raiz <dir>         outro repositório (os testes do verificador usam um de mentira).
//
// Arquivos olhados: com git, os versionados (git ls-files, inclusive content/ e test/fixtures/)
// mais os novos ainda não adicionados nas pastas do código (backend, web, test, scripts, docs,
// .github), fora os ignorados pelo .gitignore e as cópias soltas do Windows ou do Google Drive
// ("x (1).js", "x - Cópia.js"). Sem git (pasta copiada sem o .git), a árvore inteira menos
// as pastas de dados e material.
//
// Regras (tolerância zero nas duas primeiras; as outras contam contra a dívida, por arquivo):
//   R1  API ou opção que o Node 20.19 não tem (node:sqlite, glob do fs em qualquer forma,
//       withResolvers da Promise, fromAsync do Array, getBuiltinModule do process, opção
//       experimental do node, require de um módulo ESM) em código, package.json, workflow do
//       GitHub e .bat/.cmd/.ps1. Única exceção: o script test:coverage:backend do
//       package.json, que não está em suíte nenhuma (EXCECOES_R1).
//   R2  marcador de conflito do git (sete '<', '|' ou '>' no começo da linha; sete '=' sozinhos
//       na linha fora de .md, onde eles sublinham título) em qualquer arquivo de texto.
//   R3  require ou import que o arquivo não usa (o nome só aparece na declaração; require com
//       const, let ou var, com ou sem ';', também dentro de função).
//   R4  fetch cru em web/src fora de web/src/lib/api.js (use api.get/post/put/delete).
//   R5  caixa do navegador (window/globalThis.confirm, prompt, alert) em web/src: use o
//       ConfirmDialog.
//   R6  impressão direta (window.print ou janela.print) em web/src fora de
//       web/src/lib/printDocument.js: use printDocument.
//   R7  cor hexadecimal em .jsx de web/src (use os tokens). Âncora (href="#add", to="#x",
//       url(#id), querySelector('#id')) não é cor.
//   R8  arquivo de backend/routes ou web/src/features com mais de 800 linhas não cresce além do
//       teto gravado. Só informativa até a J0 (r8.ativa = false): lista os arquivos e não
//       reprova. Ligada, arquivo acima de 800 linhas sem teto reprova se passar de 800.
//   R9  .jsx de web/src com mais de 300 linhas precisa de .test.jsx (ou .test.js) ao lado.
//   R10 espaço ou tabulação no fim da linha em .js/.jsx/.mjs/.cjs, e arquivo gravado no git com
//       CRLF (só o que está no índice do git: a cópia de trabalho no Windows tem CRLF pelo
//       core.autocrlf e não conta; sem git, essa metade não é conferida).
//   R11 tamanho de fonte em px em web/src: text-[Npx], font-size: Npx, fontSize em px ou
//       número no style e o atributo fontSize="14" / fontSize={12} do SVG (contrato C-MODOS:
//       texto em rem, para a ampliação da fonte funcionar).
// R4 a R7 e R11 olham só o código do produto (sem *.test.* e sem test/), e linhas que são
// só comentário não contam. Exceção justificada (R3 a R7, R10 e R11): comentário
// 'padroes-permitido: <motivo>' na própria linha ou sozinho na linha de cima (K3).
// A dívida só reprova quando sobe (D5): arquivo novo na regra ou contagem acima da gravada.
// Quando a contagem cai, sai um aviso; quem corrigiu não edita a dívida.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const DIVIDA_RELATIVA = path.join('test', 'qualidade', 'padroes-divida.json');
const LIMITE_R8 = 800;
const LIMITE_R9 = 300;

const DESCRICOES = {
    R1: 'API ou opção fora do Node 20.19',
    R2: 'marcador de conflito do git',
    R3: 'require ou import sem uso',
    R4: 'fetch cru fora de web/src/lib/api.js',
    R5: 'caixa do navegador (confirm, prompt, alert) fora do ConfirmDialog',
    R6: 'impressão direta fora do printDocument',
    R7: 'cor hexadecimal em .jsx',
    R8: `arquivo acima de ${LIMITE_R8} linhas que passou do teto`,
    R9: `.jsx com mais de ${LIMITE_R9} linhas sem teste ao lado`,
    R10: 'espaço no fim da linha ou CRLF no git',
    R11: 'tamanho de fonte em px',
};
const REGRAS_ZERO = ['R1', 'R2'];
const REGRAS_DIVIDA = ['R3', 'R4', 'R5', 'R6', 'R7', 'R9', 'R10', 'R11'];
const COMO_CORRIGIR = {
    R1: 'o IClass precisa rodar no Node 20.19; use o que essa versão tem.',
    R2: 'resolva o conflito e tire os marcadores.',
    R3: 'tire o nome que o arquivo não usa.',
    R4: 'chame o servidor por web/src/lib/api.js (upload por FormData pelo helper de api.js).',
    R5: 'use o ConfirmDialog (web/src/components/ui/ConfirmDialog.jsx).',
    R6: 'use printDocument (web/src/lib/printDocument.js).',
    R7: 'use os tokens de cor (classes do Tailwind ligadas a web/src/styles/tokens.css).',
    R8: 'extraia antes um painel ou hook com teste próprio (contrato K5).',
    R9: 'escreva o teste da tela ao lado dela (Tela.test.jsx).',
    R10: 'tire o espaço do fim da linha e grave o arquivo com LF.',
    R11: 'use rem (text-xs, text-sm... ou text-[0.8125rem]).',
};

// Pastas que nunca são olhadas, em qualquer lugar da árvore.
const PASTAS_IGNORADAS = new Set(['node_modules', '.git', 'dist', 'coverage', 'test-results', 'playwright-report', '.cache']);
// Sem git: pastas da raiz com dados, material do professor ou o que os scripts geram.
const RAIZ_IGNORADAS = new Set(['data', 'data-demo', 'content', 'content-demo', 'backups', 'cursos_arquivados', 'cursos_arquivados-demo', 'exemplos', 'pacotes']);
// Com git: pastas em que um arquivo novo, ainda não adicionado, já é olhado.
const PASTAS_FONTE = new Set(['backend', 'web', 'test', 'scripts', 'docs', '.github']);
// Cópia solta do Windows ou do Google Drive, que não é código do IClass.
const COPIA_SOLTA = /(?: \(\d+\)| - C[oó]pia(?: \(\d+\))?| - Copy(?: \(\d+\))?)\.[^./]+$/i;
// Arquivos de exemplo dos testes (pacotes de curso, páginas web de fora): só a R2 olha.
const FIXTURES = 'test/fixtures/';
const EXT_CODIGO = new Set(['.js', '.jsx', '.mjs', '.cjs']);
const EXT_TEXTO = new Set([...EXT_CODIGO, '.json', '.md', '.css', '.html', '.htm', '.yml', '.yaml', '.txt', '.bat', '.cmd', '.ps1', '.sh', '.py', '.svg', '.csv', '.gift', '.xml']);
const NOMES_TEXTO = new Set(['.gitignore', '.gitattributes', '.npmrc', '.editorconfig']);
const TAMANHO_MAXIMO_TEXTO = 4 * 1024 * 1024;

// R1: a única exceção combinada no plano (regras_gerais do plano da fase 4).
const EXCECOES_R1 = { 'package.json': new Set(['test:coverage:backend']) };
// Os padrões (e os nomes, que ficam em linhas de código) são escritos de um jeito que não casa
// com o próprio texto deste arquivo. As três APIs da Promise, do Array e do process contam em
// qualquer forma (Promise.x(), const { x } = Promise, Promise['x']): o nome não tem outro uso.
const MODULO_FS = String.raw`['"](?:node:)?fs(?:\/promises)?['"]`;
const OBJETO_FS = String.raw`(?:\b[\w$]*(?:fs|Fs|FS)[\w$]*|\bpromises|\brequire\(\s*${MODULO_FS}\s*\))`;
const PADROES_R1 = [
    { nome: 'módulo node:sq' + 'lite', re: /['"`]node:sq[l]ite['"`]/ },
    // fs.glob, fsp.glob, fs.promises.globSync, promises.glob, require('node:fs').glob...
    { nome: 'glob do fs', re: new RegExp(String.raw`${OBJETO_FS}\s*(?:\.\s*promises\s*)?\.\s*glob(?:Sync)?\b`) },
    // const { glob } = require('fs'), const { promises: { glob } } = require('fs'), import { glob } from 'fs'
    { nome: 'glob do fs', re: new RegExp(String.raw`\{[^;]*?\bglob(?:Sync)?\b[^;]*?\}\s*(?:=\s*require\(\s*|from\s*)${MODULO_FS}`) },
    // const { glob } = fs.promises, const { globSync } = fs
    { nome: 'glob do fs', re: new RegExp(String.raw`\{[^;]*?\bglob(?:Sync)?\b[^;]*?\}\s*=\s*${OBJETO_FS}(?![\w$])`) },
    { nome: 'with' + 'Resolvers da Promise', re: /\bwith[R]esolvers\b/ },
    { nome: 'from' + 'Async do Array', re: /\bfrom[A]sync\b/ },
    { nome: 'get' + 'BuiltinModule do process', re: /\bget[B]uiltinModule\b/ },
    { nome: 'opção experimental do node', re: /-{2}experimental[\w-]*/ },
];
const PADRAO_OPCAO_EXPERIMENTAL = PADROES_R1[PADROES_R1.length - 1];

const PERMITIDO = /padroes-permitido:\s*\S/;

function posix(caminho) {
    return caminho.split(path.sep).join('/');
}

function extensao(arquivo) {
    return path.extname(arquivo).toLowerCase();
}

// Arquivos da árvore (caminhos relativos, com '/'), em ordem.
function listarArquivos(raiz) {
    const lista = [];
    const andar = (dir, relativo) => {
        let entradas;
        try {
            entradas = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entrada of entradas) {
            const rel = relativo ? `${relativo}/${entrada.name}` : entrada.name;
            if (entrada.isDirectory()) {
                if (PASTAS_IGNORADAS.has(entrada.name)) continue;
                if (!relativo && RAIZ_IGNORADAS.has(entrada.name)) continue;
                andar(path.join(dir, entrada.name), rel);
            } else if (entrada.isFile()) {
                lista.push(rel);
            }
        }
    };
    andar(raiz, '');
    return lista.sort();
}

function rodarGit(raiz, args) {
    const resultado = spawnSync('git', ['-C', raiz, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (resultado.error || resultado.status !== 0) return null;
    return resultado.stdout;
}

function mesmaPasta(a, b) {
    try {
        const normal = caminho => {
            const real = fs.realpathSync.native(caminho);
            return process.platform === 'win32' ? real.toLowerCase() : real;
        };
        return normal(a) === normal(b);
    } catch {
        return false;
    }
}

// A pasta é a raiz de um repositório git? (Uma pasta solta dentro de outro repositório não é.)
function raizDoGit(raiz) {
    const topo = rodarGit(raiz, ['rev-parse', '--show-toplevel']);
    return topo !== null && mesmaPasta(topo.trim(), raiz);
}

// Com git: os arquivos versionados e os novos (não ignorados) das pastas do código. null sem git.
function listarArquivosDoGit(raiz) {
    if (!raizDoGit(raiz)) return null;
    const versionados = rodarGit(raiz, ['ls-files', '-z', '--cached']);
    const novos = rodarGit(raiz, ['ls-files', '-z', '--others', '--exclude-standard']);
    if (versionados === null || novos === null) return null;
    const lista = new Set(versionados.split('\0').filter(Boolean));
    for (const rel of novos.split('\0').filter(Boolean)) {
        const partes = rel.split('/');
        if (!PASTAS_FONTE.has(partes[0])) continue;
        if (partes.some(parte => PASTAS_IGNORADAS.has(parte))) continue;
        if (COPIA_SOLTA.test(partes[partes.length - 1])) continue;
        lista.add(rel);
    }
    return [...lista].sort();
}

function ehTexto(rel) {
    if (rel.endsWith('.log')) return false;
    return EXT_TEXTO.has(extensao(rel)) || NOMES_TEXTO.has(path.basename(rel));
}

function ehCodigo(rel) {
    return EXT_CODIGO.has(extensao(rel)) && !rel.startsWith(FIXTURES);
}

function ehTeste(rel) {
    return /\.test\.[cm]?jsx?$/.test(rel) || /\.spec\.[cm]?jsx?$/.test(rel) || rel.startsWith('test/');
}

// Código do produto que roda no navegador (R4 a R7 e R11).
function ehTela(rel) {
    return rel.startsWith('web/src/') && !ehTeste(rel) && (ehCodigo(rel) || extensao(rel) === '.css');
}

function linhasDe(texto) {
    return texto.split(/\r?\n/);
}

// Número de linhas como o editor conta (a quebra no fim não abre linha nova).
function contarLinhas(texto) {
    if (!texto) return 0;
    const linhas = linhasDe(texto);
    return linhas[linhas.length - 1] === '' ? linhas.length - 1 : linhas.length;
}

function soComentario(linha) {
    const t = linha.trim();
    return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('{/*');
}

// Exceção justificada na própria linha ou sozinha (comentário) na linha de cima.
function permitida(linhas, indice) {
    if (PERMITIDO.test(linhas[indice])) return true;
    const anterior = indice > 0 ? linhas[indice - 1] : '';
    return soComentario(anterior) && PERMITIDO.test(anterior);
}

// Tira os comentários que começam a linha (// ... e /* ... */), mantendo as quebras para as
// linhas continuarem certas. Comentário no meio da linha fica (um nome citado nele conta
// como uso: erra para o lado de não acusar).
function semComentarios(texto) {
    const linhas = linhasDe(texto);
    const saida = [];
    let emBloco = false;
    for (const linha of linhas) {
        const t = linha.trim();
        if (emBloco) {
            saida.push('');
            if (t.includes('*/')) emBloco = false;
            continue;
        }
        if (t.startsWith('//')) { saida.push(''); continue; }
        if (t.startsWith('/*')) {
            saida.push('');
            if (!t.slice(2).includes('*/')) emBloco = true;
            continue;
        }
        saida.push(linha);
    }
    return saida.join('\n');
}

function linhaDoIndice(texto, indice) {
    let linha = 1;
    for (let i = 0; i < indice; i += 1) if (texto.charCodeAt(i) === 10) linha += 1;
    return linha;
}

function escaparRegex(texto) {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// --- R1 --------------------------------------------------------------------------------------
// require de um arquivo do próprio repositório que é ESM (.mjs, .js sob package.json com
// "type": "module", como web/, ou .js com import/export de módulo). Só em arquivo CommonJS.
const PADRAO_REQUIRE_RELATIVO = /(?<![\w$.])require\(\s*(['"])(\.{1,2}\/[^'"\n]+)\1\s*\)/g;
function requiresDeEsm(linha, rel, ehEsm) {
    const achados = [];
    for (const match of linha.matchAll(PADRAO_REQUIRE_RELATIVO)) {
        const alvo = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[2]));
        if (ehEsm(alvo)) achados.push(match[2]);
    }
    return achados;
}

// opcoes.ehEsm(alvo) diz se o require de 'alvo' (caminho relativo à raiz, sem extensão
// resolvida) cai num módulo ESM; opcoes.commonjs diz se o arquivo é CommonJS.
function verificarR1(rel, texto, { ehEsm = null, commonjs = false } = {}) {
    const itens = [];
    const ext = extensao(rel);
    const base = path.basename(rel);
    if (base === 'package.json') {
        let dados = null;
        try { dados = JSON.parse(texto); } catch { dados = null; }
        const scripts = dados && dados.scripts && typeof dados.scripts === 'object' ? dados.scripts : {};
        const excecoes = EXCECOES_R1[rel] || new Set();
        const linhas = linhasDe(texto);
        for (const [nome, comando] of Object.entries(scripts)) {
            if (excecoes.has(nome) || typeof comando !== 'string') continue;
            for (const padrao of PADROES_R1) {
                if (!padrao.re.test(comando)) continue;
                const indice = linhas.findIndex(linha => linha.includes(JSON.stringify(nome)));
                itens.push({ linha: indice + 1, trecho: `${nome}: ${comando}`.slice(0, 160), detalhe: padrao.nome });
            }
        }
        return itens;
    }
    const codigo = ehCodigo(rel);
    const script = ['.yml', '.yaml', '.bat', '.cmd', '.ps1', '.sh'].includes(ext);
    if (!codigo && !script) return itens;
    const padroes = codigo ? PADROES_R1 : [PADRAO_OPCAO_EXPERIMENTAL];
    linhasDe(texto).forEach((linha, indice) => {
        if (codigo && soComentario(linha)) return;
        const t = linha.trim();
        if (script && (t.startsWith('#') || /^(?:rem\b|::)/i.test(t))) return;
        // Uma vez por linha para cada API (duas formas do glob na mesma linha contam uma).
        const nomes = new Set(padroes.filter(padrao => padrao.re.test(linha)).map(padrao => padrao.nome));
        for (const nome of nomes) itens.push({ linha: indice + 1, trecho: t.slice(0, 160), detalhe: nome });
        if (codigo && commonjs && ehEsm) {
            for (const alvo of requiresDeEsm(linha, rel, ehEsm)) itens.push({ linha: indice + 1, trecho: t.slice(0, 160), detalhe: `require de ESM (${alvo})` });
        }
    });
    return itens;
}

// --- R2 --------------------------------------------------------------------------------------
function verificarR2(rel, texto) {
    const itens = [];
    const markdown = extensao(rel) === '.md';
    const linhas = linhasDe(texto);
    // O '|' marca a base no estilo diff3 (merge.conflictStyle = diff3 ou zdiff3).
    const abre = /^(?:<{7}|\|{7})(?: |$)/;
    const fecha = /^>{7}(?: |$)/;
    const meio = /^={7}$/;
    const temMarcador = linhas.some(linha => abre.test(linha) || fecha.test(linha));
    linhas.forEach((linha, indice) => {
        if (abre.test(linha) || fecha.test(linha) || (meio.test(linha) && (!markdown || temMarcador))) {
            itens.push({ linha: indice + 1, trecho: linha.slice(0, 80) });
        }
    });
    return itens;
}

// --- R3 --------------------------------------------------------------------------------------
// Nomes de import (default, { a, b as c }, * as ns) que o resto do arquivo não usa.
function importsSemUso(texto) {
    const codigo = semComentarios(texto);
    const sem = [];
    const padrao = /^[ \t]*import\s+([\w$]+\s*(?:,\s*)?)?(\*\s*as\s+[\w$]+|\{[^}]*\})?\s*from\s*['"][^'"\n]+['"][ \t]*;?/gm;
    for (const match of codigo.matchAll(padrao)) {
        const nomes = [];
        const padraoDefault = match[1] ? match[1].replace(/[\s,]/g, '') : '';
        if (padraoDefault) nomes.push(padraoDefault);
        const resto = match[2] || '';
        if (resto.startsWith('*')) nomes.push(resto.replace(/^\*\s*as\s+/, '').trim());
        else if (resto.startsWith('{')) {
            resto.slice(1, -1).split(',').map(parte => parte.trim()).filter(Boolean).forEach(parte => {
                nomes.push(parte.split(/\s+as\s+/).pop().trim());
            });
        }
        if (!match[1] && !match[2]) continue;
        const fora = codigo.slice(0, match.index) + '\n'.repeat(match[0].split('\n').length - 1) + codigo.slice(match.index + match[0].length);
        for (const nome of nomes) {
            if (!/^[\w$]+$/.test(nome)) continue;
            const uso = new RegExp(`(?:(?<![\\w$.])|(?<=\\.\\.\\.))${escaparRegex(nome)}(?![\\w$])`);
            if (!uso.test(fora)) sem.push({ nome, linha: linhaDoIndice(codigo, match.index + match[0].search(/\S/)) });
        }
    }
    return sem;
}

// Nomes de require (const, let ou var; com ou sem ';'; em qualquer recuo, também dentro de
// função) que o resto do arquivo não usa. O uso é procurado no arquivo inteiro (erra para o
// lado de não acusar quando o mesmo nome aparece em outra função).
const PADRAO_REQUIRE = /^[ \t]*(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*require\(\s*(['"`])[^'"`\n]+\2\s*\)[^;\n]*;?/gm;
function requiresSemUso(texto) {
    const codigo = semComentarios(texto);
    const sem = [];
    for (const match of codigo.matchAll(PADRAO_REQUIRE)) {
        const nomes = match[1].startsWith('{')
            ? match[1].slice(1, -1).split(',').map(parte => parte.trim()).filter(Boolean)
                .map(parte => parte.replace(/^\.\.\./, '').split(':').pop().split('=')[0].trim())
            : [match[1]];
        const fora = codigo.slice(0, match.index) + codigo.slice(match.index + match[0].length);
        const linha = linhaDoIndice(codigo, match.index + match[0].search(/\S/));
        for (const nome of nomes) {
            if (!/^[A-Za-z_$][\w$]*$/.test(nome)) continue;
            const uso = new RegExp(`(?:(?<![\\w$.])|(?<=\\.\\.\\.))${escaparRegex(nome)}(?![\\w$])`);
            if (!uso.test(fora)) sem.push({ nome, linha });
        }
    }
    return sem;
}

function verificarR3(rel, texto) {
    const linhas = linhasDe(texto);
    const itens = [];
    for (const item of importsSemUso(texto)) {
        if (permitida(linhas, item.linha - 1)) continue;
        itens.push({ linha: item.linha, trecho: item.nome, detalhe: `import ${item.nome}` });
    }
    for (const item of requiresSemUso(texto)) {
        if (permitida(linhas, item.linha - 1)) continue;
        itens.push({ linha: item.linha, trecho: item.nome, detalhe: `require ${item.nome}` });
    }
    return itens.sort((a, b) => a.linha - b.linha);
}

// --- R4 a R7 e R11 (por linha) ---------------------------------------------------------------
function porLinha(texto, padrao, { filtro } = {}) {
    const linhas = linhasDe(texto);
    const itens = [];
    linhas.forEach((linha, indice) => {
        if (soComentario(linha) || permitida(linhas, indice)) return;
        const re = new RegExp(padrao.source, padrao.flags.includes('g') ? padrao.flags : `${padrao.flags}g`);
        for (const match of linha.matchAll(re)) {
            if (filtro && !filtro(match, linha, indice, linhas)) continue;
            itens.push({ linha: indice + 1, trecho: linha.trim().slice(0, 160) });
        }
    });
    return itens;
}

// fetch(, window.fetch(, globalThis['fetch'](, e fetch no fim da linha com o '(' na de baixo.
const PADRAO_R4 = /(?<![\w$.])(?:(?:window|globalThis|self)\s*(?:\.\s*|\[\s*['"`]))?fetch(?:['"`]\s*\])?\s*(\(|$)/;
function verificarR4(rel, texto) {
    if (rel === 'web/src/lib/api.js' || extensao(rel) === '.css') return [];
    return porLinha(texto, PADRAO_R4, {
        filtro: (match, linha, indice, linhas) => {
            // 'function fetch(' é uma função da própria tela.
            if (/function\s*$/.test(linha.slice(0, match.index))) return false;
            if (match[1] === '(') return true;
            return /^\s*\(/.test(linhas[indice + 1] || '');
        },
    });
}

// Mesma regra do contrato-telas.test.js (UC-CONFIRMACAO-001): sem 'window.', a chamada é da
// caixa do navegador só se o arquivo não tem uma função com esse nome.
function verificarR5(rel, texto) {
    if (extensao(rel) === '.css') return [];
    // window.confirm(, globalThis.alert(, self.prompt(, window['confirm'](; sem objeto, veja abaixo.
    const padrao = /(?<![\w.$])((?:window|globalThis|self)\s*(?:\.\s*|\[\s*['"`]))?(confirm|prompt|alert)(?:['"`]\s*\])?\s*\(/;
    return porLinha(texto, padrao, {
        filtro: (match, linha) => {
            if (match[1]) return true;
            const nome = match[2];
            if (/function\s*$/.test(linha.slice(0, match.index))) return false;
            return !new RegExp(`(?:function\\s+${nome}\\s*\\(|(?:const|let|var)\\s+${nome}\\s*=|\\b${nome}\\s*:\\s*(?:async\\s*)?(?:function|\\())`).test(texto);
        },
    });
}

function verificarR6(rel, texto) {
    if (rel === 'web/src/lib/printDocument.js' || extensao(rel) === '.css') return [];
    return porLinha(texto, /(?<![\w$])[\w$]+\s*\.\s*print\s*\(/, {
        filtro: match => !/^console\b/.test(match[0]),
    });
}

const PADRAO_R7 = /(?<![\w&#/$])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
// Âncora e seletor, não cor: href="#add", to="#cabeca", url(#face), querySelector('#abc').
const ANTES_DE_ANCORA = /(?:\b(?:href|to|xlinkHref|htmlFor)\s*=\s*\{?\s*['"`]|\burl\(\s*['"]?|\bquerySelector(?:All)?\(\s*['"`]|\bhash\s*[!=]==?\s*['"`])$/;
function verificarR7(rel, texto) {
    if (extensao(rel) !== '.jsx') return [];
    return porLinha(texto, PADRAO_R7, { filtro: (match, linha) => !ANTES_DE_ANCORA.test(linha.slice(0, match.index)) });
}

// text-[12px], font-size: 12px, fontSize: 12 / '12px' no style e o atributo do SVG
// fontSize="14", fontSize="14px" ou fontSize={12} (número sem unidade é px).
const PADRAO_R11 = /\btext-\[\d*\.?\d+px\]|\bfont-size\s*:\s*\d*\.?\d+px\b|\bfontSize\s*:\s*(?:['"`]\s*\d*\.?\d+px|\d)|\b(?:fontSize|font-size)\s*=\s*(?:\{\s*(?:\d|['"`]\s*\d*\.?\d+px\s*['"`])|['"]\s*\d*\.?\d+(?:px)?\s*['"])/;
function verificarR11(rel, texto) {
    return porLinha(texto, PADRAO_R11);
}

// --- R8 e R9 ---------------------------------------------------------------------------------
function ehDaR8(rel) {
    if (ehTeste(rel)) return false;
    return (rel.startsWith('backend/routes/') && extensao(rel) === '.js')
        || (rel.startsWith('web/src/features/') && ['.js', '.jsx'].includes(extensao(rel)));
}

function verificarR9(rel, texto, existe) {
    if (!rel.startsWith('web/src/') || extensao(rel) !== '.jsx' || ehTeste(rel)) return [];
    const linhas = contarLinhas(texto);
    if (linhas <= LIMITE_R9) return [];
    const base = rel.slice(0, -'.jsx'.length);
    if (existe(`${base}.test.jsx`) || existe(`${base}.test.js`)) return [];
    return [{ linha: 1, trecho: `${linhas} linhas`, detalhe: `sem ${path.basename(base)}.test.jsx ao lado` }];
}

// --- R10 -------------------------------------------------------------------------------------
function verificarR10(rel, texto) {
    const linhas = linhasDe(texto);
    const itens = [];
    linhas.forEach((linha, indice) => {
        if (/[ \t]+$/.test(linha) && !permitida(linhas, indice)) itens.push({ linha: indice + 1, trecho: JSON.stringify(linha.slice(-40)) });
    });
    return itens;
}

// Arquivos gravados no índice do git com CRLF (git ls-files --eol). null sem git.
function arquivosCrlfNoGit(raiz) {
    const resultado = spawnSync('git', ['-C', raiz, 'ls-files', '--eol', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (resultado.error || resultado.status !== 0) return null;
    return lerSaidaEol(resultado.stdout);
}

// Cada registro: "i/<eol> w/<eol> attr/<...>\t<caminho>".
function lerSaidaEol(saida) {
    const crlf = new Set();
    for (const registro of saida.split('\0')) {
        const tab = registro.indexOf('\t');
        if (tab < 0) continue;
        const info = registro.slice(0, tab);
        if (/(?:^|\s)i\/(?:crlf|mixed)(?:\s|$)/.test(info)) crlf.add(registro.slice(tab + 1));
    }
    return crlf;
}

// --- Tipo de módulo (R1: require de ESM) -----------------------------------------------------
// "type" do package.json mais perto do arquivo, dentro da raiz ('commonjs' sem campo).
function criarTipoDoModulo(raiz) {
    const cache = new Map();
    const tipoDaPasta = dir => {
        if (cache.has(dir)) return cache.get(dir);
        let tipo = 'commonjs';
        const pacote = path.join(raiz, ...(dir ? dir.split('/') : []), 'package.json');
        let achou = false;
        try {
            const dados = JSON.parse(fs.readFileSync(pacote, 'utf8'));
            achou = true;
            if (dados && dados.type === 'module') tipo = 'module';
        } catch {
            achou = false;
        }
        if (!achou && dir) tipo = tipoDaPasta(path.posix.dirname(dir) === '.' ? '' : path.posix.dirname(dir));
        cache.set(dir, tipo);
        return tipo;
    };
    return rel => {
        const ext = extensao(rel);
        if (ext === '.mjs') return 'module';
        if (ext === '.cjs') return 'commonjs';
        const dir = path.posix.dirname(rel);
        return tipoDaPasta(dir === '.' ? '' : dir);
    };
}

// O require de 'alvo' (relativo à raiz) cai num módulo ESM do repositório? Resolve como o Node:
// o próprio caminho, depois .js, .cjs, .mjs, .json e index.js. Arquivo que não existe não conta.
function criarEhEsm(raiz, tipoDoModulo) {
    const cache = new Map();
    const SINTAXE_ESM = /^[ \t]*(?:import\s+(?:[\w$*{]|['"])|export\s+(?:default\b|const\b|let\b|var\b|function\b|async\b|class\b|\{|\*))/m;
    const arquivo = rel => {
        try { return fs.statSync(path.join(raiz, ...rel.split('/'))).isFile(); } catch { return false; }
    };
    return alvo => {
        if (cache.has(alvo)) return cache.get(alvo);
        const candidatos = [alvo, `${alvo}.js`, `${alvo}.cjs`, `${alvo}.mjs`, `${alvo}.json`, `${alvo}/index.js`];
        const real = candidatos.find(arquivo);
        let esm = false;
        if (real && ['.js', '.mjs'].includes(extensao(real))) {
            if (tipoDoModulo(real) === 'module') esm = true;
            else {
                try { esm = SINTAXE_ESM.test(semComentarios(fs.readFileSync(path.join(raiz, ...real.split('/')), 'utf8'))); } catch { esm = false; }
            }
        }
        cache.set(alvo, esm);
        return esm;
    };
}

// --- Verificação do repositório --------------------------------------------------------------
// Devolve { itens: { R1: [...], ... }, contagens: { R3: { arquivo: n } ... }, r8: [...],
// arquivos, listagem ('git' ou 'pasta'), crlfConferido }.
function verificar({ raiz = RAIZ } = {}) {
    const doGit = listarArquivosDoGit(raiz);
    const arquivos = doGit || listarArquivos(raiz);
    const conjunto = new Set(arquivos);
    const existe = rel => conjunto.has(rel);
    const itens = Object.fromEntries(Object.keys(DESCRICOES).filter(regra => regra !== 'R8').map(regra => [regra, []]));
    const r8 = [];
    const crlf = doGit ? arquivosCrlfNoGit(raiz) : null;
    const tipoDoModulo = criarTipoDoModulo(raiz);
    const ehEsm = criarEhEsm(raiz, tipoDoModulo);
    const anotar = (regra, rel, lista) => lista.forEach(item => itens[regra].push({ arquivo: rel, ...item }));
    for (const rel of arquivos) {
        if (!ehTexto(rel)) continue;
        const completo = path.join(raiz, rel);
        let texto;
        try {
            // Versionado, mas apagado na cópia de trabalho (ou um link): não há o que ler.
            const info = fs.statSync(completo);
            if (!info.isFile() || info.size > TAMANHO_MAXIMO_TEXTO) continue;
            texto = fs.readFileSync(completo, 'utf8');
        } catch {
            continue;
        }
        anotar('R1', rel, verificarR1(rel, texto, { ehEsm, commonjs: tipoDoModulo(rel) === 'commonjs' }));
        anotar('R2', rel, verificarR2(rel, texto));
        if (ehCodigo(rel)) {
            anotar('R3', rel, verificarR3(rel, texto));
            anotar('R10', rel, verificarR10(rel, texto));
            if (crlf && crlf.has(rel)) itens.R10.push({ arquivo: rel, linha: 1, trecho: 'gravado no git com CRLF' });
        }
        if (ehTela(rel)) {
            anotar('R4', rel, verificarR4(rel, texto));
            anotar('R5', rel, verificarR5(rel, texto));
            anotar('R6', rel, verificarR6(rel, texto));
            anotar('R7', rel, verificarR7(rel, texto));
            anotar('R11', rel, verificarR11(rel, texto));
        }
        anotar('R9', rel, verificarR9(rel, texto, existe));
        if (ehDaR8(rel)) {
            const linhas = contarLinhas(texto);
            if (linhas > LIMITE_R8) r8.push({ arquivo: rel, linhas });
        }
    }
    const contagens = {};
    for (const regra of REGRAS_DIVIDA) {
        contagens[regra] = {};
        for (const item of itens[regra]) contagens[regra][item.arquivo] = (contagens[regra][item.arquivo] || 0) + 1;
    }
    return { itens, contagens, r8, arquivos: arquivos.length, listagem: doGit ? 'git' : 'pasta', crlfConferido: crlf !== null };
}

// --- Dívida ----------------------------------------------------------------------------------
const LEIAME = 'Dívida do verificador de padrões (scripts/qualidade/verificar-padroes.js; contratos K3 e D5 do G5). '
    + 'Para cada regra, quantos itens cada arquivo tem hoje. Só reprova quando sobe: arquivo novo numa regra ou contagem acima da gravada. '
    + 'Quem corrige um item não edita este arquivo; só o G5 e a integração o regravam, nas junções, com --atualizar. '
    + 'R1 e R2 não têm dívida (tolerância zero).';
const LEIAME_R8 = `R8: arquivo de backend/routes ou web/src/features acima de ${LIMITE_R8} linhas não cresce além do teto. `
    + 'Com "ativa": false a regra só lista (até a J0); na J0 a integradora grava os tetos e liga a regra com '
    + '"node scripts/qualidade/verificar-padroes.js --atualizar --gravar-tetos-r8" (o --atualizar sozinho não liga a R8).';
const COMO_LIGAR_R8 = 'node scripts/qualidade/verificar-padroes.js --atualizar --gravar-tetos-r8';

function dividaVazia() {
    return {
        _leiame: LEIAME,
        regras: Object.fromEntries(REGRAS_DIVIDA.map(regra => [regra, {}])),
        r8: { _leiame: LEIAME_R8, ativa: false, limite: LIMITE_R8, tetos: {} },
    };
}

function ordenarObjeto(objeto) {
    return Object.fromEntries(Object.keys(objeto).sort().map(chave => [chave, objeto[chave]]));
}

function textoDaDivida(divida) {
    const saida = {
        _leiame: LEIAME,
        regras: Object.fromEntries(REGRAS_DIVIDA.map(regra => [regra, ordenarObjeto(divida.regras[regra] || {})])),
        r8: { _leiame: LEIAME_R8, ativa: Boolean(divida.r8 && divida.r8.ativa), limite: LIMITE_R8, tetos: ordenarObjeto((divida.r8 && divida.r8.tetos) || {}) },
    };
    return `${JSON.stringify(saida, null, 2)}\n`;
}

// Lê a dívida e diz o que está fora do formato. Sem o arquivo, vale a dívida vazia (com o
// problema apontado, para não passar sem querer).
function lerDivida(arquivo) {
    const problemas = [];
    if (!fs.existsSync(arquivo)) return { divida: dividaVazia(), problemas: [`${posix(arquivo)} não existe.`] };
    let dados;
    try {
        dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    } catch (erro) {
        return { divida: dividaVazia(), problemas: [`${posix(arquivo)} não é JSON válido (${erro.message}).`] };
    }
    const divida = dividaVazia();
    const regras = dados && typeof dados.regras === 'object' && dados.regras ? dados.regras : null;
    if (!regras) problemas.push('a dívida precisa de { "regras": { "R3": {...}, ... } }.');
    for (const [regra, mapa] of Object.entries(regras || {})) {
        if (!REGRAS_DIVIDA.includes(regra)) {
            problemas.push(REGRAS_ZERO.includes(regra) ? `${regra} não tem dívida (tolerância zero).` : `regra desconhecida na dívida: ${regra}.`);
            continue;
        }
        if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) { problemas.push(`${regra} precisa ser { "arquivo": contagem }.`); continue; }
        for (const [rel, n] of Object.entries(mapa)) {
            if (!Number.isInteger(n) || n < 1) problemas.push(`${regra} ${rel}: contagem precisa ser um inteiro maior que zero (${JSON.stringify(n)}).`);
            else divida.regras[regra][rel] = n;
        }
    }
    const r8 = dados && dados.r8;
    if (r8 !== undefined) {
        if (!r8 || typeof r8 !== 'object') problemas.push('r8 precisa ser { "ativa": false, "tetos": {} }.');
        else {
            if (typeof r8.ativa !== 'boolean') problemas.push('r8.ativa precisa ser true ou false.');
            divida.r8.ativa = r8.ativa === true;
            for (const [rel, teto] of Object.entries(r8.tetos || {})) {
                if (!Number.isInteger(teto) || teto <= LIMITE_R8) problemas.push(`r8 ${rel}: teto precisa ser um inteiro acima de ${LIMITE_R8} (${JSON.stringify(teto)}).`);
                else divida.r8.tetos[rel] = teto;
            }
        }
    } else problemas.push('a dívida precisa do bloco "r8".');
    return { divida, problemas };
}

// Compara o que foi achado com a dívida.
//   falhas: R1 e R2 (sempre), contagem acima da dívida, e R8 acima do teto (com a R8 ligada);
//   avisos: contagem que caiu, arquivo da dívida que não existe mais, R8 abaixo do teto;
//   r8: lista informativa (arquivo, linhas, teto).
function compararComDivida(resultado, divida) {
    const falhas = [];
    const avisos = [];
    for (const regra of REGRAS_ZERO) {
        for (const item of resultado.itens[regra]) falhas.push({ regra, arquivo: item.arquivo, linhas: [item.linha], achados: 1, permitidos: 0, itens: [item] });
    }
    for (const regra of REGRAS_DIVIDA) {
        const atual = resultado.contagens[regra];
        const registrada = divida.regras[regra] || {};
        for (const [rel, n] of Object.entries(atual)) {
            const permitidos = registrada[rel] || 0;
            if (n > permitidos) {
                const itens = resultado.itens[regra].filter(item => item.arquivo === rel);
                falhas.push({ regra, arquivo: rel, achados: n, permitidos, linhas: itens.map(item => item.linha), itens });
            } else if (n < permitidos) avisos.push({ regra, arquivo: rel, achados: n, permitidos });
        }
        for (const [rel, permitidos] of Object.entries(registrada)) {
            if (!(rel in atual)) avisos.push({ regra, arquivo: rel, achados: 0, permitidos });
        }
    }
    const r8 = resultado.r8.map(item => ({ ...item, teto: divida.r8.tetos[item.arquivo] || null }));
    if (divida.r8.ativa) {
        for (const item of r8) {
            const teto = item.teto || LIMITE_R8;
            if (item.linhas > teto) falhas.push({ regra: 'R8', arquivo: item.arquivo, achados: item.linhas, permitidos: teto, linhas: [], itens: [] });
            else if (item.linhas < teto) avisos.push({ regra: 'R8', arquivo: item.arquivo, achados: item.linhas, permitidos: teto });
        }
        const grandes = new Set(r8.map(item => item.arquivo));
        for (const [rel, teto] of Object.entries(divida.r8.tetos)) {
            if (!grandes.has(rel)) avisos.push({ regra: 'R8', arquivo: rel, achados: null, permitidos: teto });
        }
    }
    const ordem = (a, b) => a.regra.localeCompare(b.regra, 'en', { numeric: true }) || a.arquivo.localeCompare(b.arquivo);
    return { falhas: falhas.sort(ordem), avisos: avisos.sort(ordem), r8 };
}

// Dívida nova a partir do que foi achado. Devolve { divida, subiram } (subiram: o que
// entraria ou aumentaria em relação à anterior).
function novaDivida(resultado, anterior, { gravarTetosR8 = false } = {}) {
    const divida = dividaVazia();
    const subiram = [];
    for (const regra of REGRAS_DIVIDA) {
        const antes = anterior.regras[regra] || {};
        for (const [rel, n] of Object.entries(resultado.contagens[regra])) {
            divida.regras[regra][rel] = n;
            if (n > (antes[rel] || 0)) subiram.push({ regra, arquivo: rel, achados: n, permitidos: antes[rel] || 0 });
        }
    }
    divida.r8.ativa = anterior.r8.ativa || gravarTetosR8;
    if (gravarTetosR8 || anterior.r8.ativa) {
        for (const item of resultado.r8) {
            const antes = anterior.r8.tetos[item.arquivo] || (anterior.r8.ativa ? LIMITE_R8 : null);
            // Com a R8 já ligada, o teto só desce; a gravação da J0 parte do tamanho de hoje.
            divida.r8.tetos[item.arquivo] = antes === null ? item.linhas : Math.min(antes, item.linhas);
            if (antes !== null && item.linhas > antes) {
                subiram.push({ regra: 'R8', arquivo: item.arquivo, achados: item.linhas, permitidos: antes });
                divida.r8.tetos[item.arquivo] = item.linhas;
            }
        }
    }
    return { divida, subiram };
}

// --- Linha de comando ------------------------------------------------------------------------
function lerArgumentos(argv) {
    const opcoes = { atualizar: false, gravarTetosR8: false, permitirNovas: false, json: false, raiz: RAIZ };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--atualizar') opcoes.atualizar = true;
        else if (arg === '--gravar-tetos-r8') opcoes.gravarTetosR8 = true;
        else if (arg === '--permitir-novas') opcoes.permitirNovas = true;
        else if (arg === '--json') opcoes.json = true;
        else if (arg === '--raiz') {
            const valor = argv[i + 1];
            if (!valor || valor.startsWith('--')) throw new Error('--raiz precisa de uma pasta.');
            opcoes.raiz = path.resolve(valor);
            i += 1;
        } else throw new Error(`Opção desconhecida: ${arg}. Use --atualizar, --gravar-tetos-r8, --permitir-novas, --json ou --raiz <dir>.`);
    }
    if (opcoes.permitirNovas && !opcoes.atualizar && !opcoes.gravarTetosR8) throw new Error('--permitir-novas só vale junto com --atualizar ou --gravar-tetos-r8.');
    return opcoes;
}

function textoDaFalha(falha) {
    const onde = falha.linhas.length ? ` (linha${falha.linhas.length > 1 ? 's' : ''} ${falha.linhas.slice(0, 12).join(', ')}${falha.linhas.length > 12 ? '...' : ''})` : '';
    if (falha.regra === 'R8') return `R8 ${falha.arquivo}: ${falha.achados} linhas, o teto é ${falha.permitidos}; ${COMO_CORRIGIR.R8}`;
    if (REGRAS_ZERO.includes(falha.regra)) {
        const item = falha.itens[0];
        return `${falha.regra} ${falha.arquivo}:${item.linha}: ${DESCRICOES[falha.regra]}${item.detalhe ? ` (${item.detalhe})` : ''}: ${item.trecho}. ${COMO_CORRIGIR[falha.regra]}`;
    }
    const detalhes = falha.itens.map(item => item.detalhe).filter(Boolean);
    return `${falha.regra} ${falha.arquivo}: ${falha.achados} (${DESCRICOES[falha.regra]}), o máximo é ${falha.permitidos}${onde}${detalhes.length ? ` [${[...new Set(detalhes)].slice(0, 8).join('; ')}]` : ''}. ${COMO_CORRIGIR[falha.regra]}`;
}

function principal(argv = process.argv.slice(2)) {
    let opcoes;
    try {
        opcoes = lerArgumentos(argv);
    } catch (erro) {
        console.error(erro.message);
        return 2;
    }
    const arquivoDivida = path.join(opcoes.raiz, DIVIDA_RELATIVA);
    const resultado = verificar({ raiz: opcoes.raiz });
    const lida = lerDivida(arquivoDivida);
    const regravar = opcoes.atualizar || opcoes.gravarTetosR8;
    const problemas = regravar ? lida.problemas.filter(problema => !problema.endsWith('não existe.')) : [...lida.problemas];
    let comparacao = compararComDivida(resultado, lida.divida);
    const alertas = [];
    let regravada = null;
    let subiram = [];
    if (regravar) {
        const zero = comparacao.falhas.filter(falha => REGRAS_ZERO.includes(falha.regra));
        const nova = novaDivida(resultado, lida.divida, { gravarTetosR8: opcoes.gravarTetosR8 });
        subiram = nova.subiram;
        // --atualizar sem --gravar-tetos-r8 não liga a R8 nem grava teto novo com ela desligada
        // (e diz isso, para a J0 não deixar a R8 desligada sem perceber).
        if (!opcoes.gravarTetosR8 && !lida.divida.r8.ativa) {
            nova.divida.r8 = lida.divida.r8;
            alertas.push(`ATENÇÃO: a R8 continua só informativa (r8.ativa = false): o --atualizar sozinho não grava os tetos nem liga a reprovação. Na J0, sobre a fundação juntada, rode: ${COMO_LIGAR_R8}`);
        }
        if (zero.length) problemas.push('R1 e R2 não entram na dívida: corrija antes de regravar.');
        if (subiram.length && !opcoes.permitirNovas) {
            problemas.push(`A dívida só diminui (D5): ${subiram.length === 1 ? '1 item subiria' : `${subiram.length} itens subiriam`} e ${posix(DIVIDA_RELATIVA)} não foi regravada. `
                + 'Corrija o código; só na criação da dívida ou quando a junção decide aceitar o que entrou, rode de novo com --permitir-novas.');
        }
        if (!problemas.length) {
            fs.mkdirSync(path.dirname(arquivoDivida), { recursive: true });
            fs.writeFileSync(arquivoDivida, textoDaDivida(nova.divida));
            regravada = posix(DIVIDA_RELATIVA);
            comparacao = compararComDivida(resultado, nova.divida);
        }
    }
    const divida = regravada ? lerDivida(arquivoDivida).divida : lida.divida;
    const totais = Object.fromEntries(Object.keys(resultado.itens).map(regra => [regra, resultado.itens[regra].length]));
    const resumo = {
        arquivos: resultado.arquivos,
        crlfConferido: resultado.crlfConferido,
        totais,
        r8: { ativa: divida.r8.ativa, limite: LIMITE_R8, arquivos: comparacao.r8, ...(divida.r8.ativa ? {} : { comoLigar: COMO_LIGAR_R8 }) },
        falhas: comparacao.falhas.map(falha => ({ regra: falha.regra, arquivo: falha.arquivo, achados: falha.achados, permitidos: falha.permitidos, linhas: falha.linhas, texto: textoDaFalha(falha) })),
        avisos: comparacao.avisos,
        subiram: regravar ? subiram : [],
        problemas,
        alertas,
        atualizada: regravada,
    };
    if (opcoes.json) {
        console.log(JSON.stringify(resumo, null, 2));
    } else {
        console.log(`Padrões do código: ${resumo.arquivos} arquivos olhados. Itens por regra: ${Object.entries(totais).map(([regra, n]) => `${regra} ${n}`).join(', ')}.`);
        if (!resumo.crlfConferido) console.log('Aviso: sem git nesta pasta, a parte do CRLF da R10 não foi conferida e a lista de arquivos é a da pasta (sem content/ e data/).');
        if (regravada) {
            console.log(`Dívida regravada: ${regravada}.`);
            subiram.forEach(item => console.log(`Entrou na dívida (--permitir-novas): ${item.regra} ${item.arquivo} ${item.permitidos} → ${item.achados}.`));
        }
        const estadoR8 = divida.r8.ativa ? 'ligada' : 'só informativa até a J0';
        console.log(`R8 (${estadoR8}): ${comparacao.r8.length ? comparacao.r8.map(item => `${item.arquivo} ${item.linhas}${item.teto ? `/${item.teto}` : ''}`).join(', ') : `nenhum arquivo acima de ${LIMITE_R8} linhas`}.`);
        if (!divida.r8.ativa && !alertas.length) console.log(`Para gravar os tetos e ligar a R8 (integradora, na J0): ${COMO_LIGAR_R8}`);
        comparacao.avisos.forEach(aviso => {
            if (aviso.achados === null) console.log(`Aviso: R8 ${aviso.arquivo} está nos tetos, mas não passa mais de ${LIMITE_R8} linhas (ou não existe).`);
            else console.log(`Aviso: ${aviso.regra} ${aviso.arquivo} baixou de ${aviso.permitidos} para ${aviso.achados}; a dívida é apertada na próxima junção (não edite o arquivo).`);
        });
        resumo.falhas.forEach(falha => console.error(falha.texto));
        problemas.forEach(problema => console.error(problema));
        alertas.forEach(alerta => console.error(alerta));
    }
    return resumo.falhas.length || problemas.length ? 1 : 0;
}

module.exports = {
    DESCRICOES,
    REGRAS_ZERO,
    REGRAS_DIVIDA,
    DIVIDA_RELATIVA,
    LIMITE_R8,
    LIMITE_R9,
    COMO_LIGAR_R8,
    listarArquivos,
    listarArquivosDoGit,
    contarLinhas,
    importsSemUso,
    requiresSemUso,
    verificarR1,
    verificarR2,
    verificarR3,
    verificarR4,
    verificarR5,
    verificarR6,
    verificarR7,
    verificarR9,
    verificarR10,
    verificarR11,
    lerSaidaEol,
    verificar,
    dividaVazia,
    lerDivida,
    textoDaDivida,
    compararComDivida,
    novaDivida,
    principal,
};

if (require.main === module) process.exitCode = principal();
