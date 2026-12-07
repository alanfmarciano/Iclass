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
//       package.json, que não está em suíte nenhuma (EXCECOES_R1). O glob do fs é procurado no
//       arquivo inteiro: desestruturação em várias linhas, fs['glob'], import(), um nome que
//       guarda o módulo (const arquivos = require('fs')) e o encadeamento opcional
//       (fs?.globSync, fs.promises?.glob, fs?.['glob']) também contam. As APIs citadas numa
//       mensagem entre aspas ou num comentário no fim da linha não contam (não há
//       padroes-permitido na R1); o módulo e a opção experimental contam também entre aspas.
//   R2  marcador de conflito do git (sete '<', '|' ou '>' no começo da linha; sete '=' sozinhos
//       na linha fora de .md, onde eles sublinham título) em qualquer arquivo de texto.
//   R3  require ou import que o arquivo não usa (o nome só aparece na declaração; require com
//       const, let ou var, com ou sem ';', também dentro de função).
//   R4  fetch cru em web/src fora de web/src/lib/api.js (use api.get/post/put/delete).
//   R5  caixa do navegador (window/globalThis.confirm, prompt, alert) em web/src: use o
//       ConfirmDialog.
//   R6  impressão direta (window.print, janela.print, window['print']) em web/src fora de
//       web/src/lib/printDocument.js: use printDocument.
//   R7  cor hexadecimal em .jsx de web/src (use os tokens). Âncora (href="#add", to="#x",
//       url(#id), querySelector('#id')) e número no texto da tela ('Pedido #1234') não são cor.
//   R8  arquivo de código (.js, .jsx, .mjs, .cjs) de backend/, web/ ou scripts/ com mais de 800
//       linhas não cresce além do teto gravado (contrato K5: arquivo acima de 800 linhas não
//       cresce). Testes (*.test.*, *.spec.*, test/) e fixtures ficam de fora: teste cresce com
//       o código. Até a J0 olhava só backend/routes e web/src/features; na rodada de ajuste da
//       J0 passou a olhar todo o código (web/src/lib/markdownSerializer.js, backend/database.js,
//       backend/utils/*...). Só informativa até a J0 (r8.ativa = false): lista os arquivos e
//       não reprova. Ligada, arquivo acima de 800 linhas sem teto reprova se passar de 800.
//   R9  .jsx de web/src com mais de 300 linhas precisa de .test.jsx (ou .test.js) ao lado.
//   R10 espaço ou tabulação no fim da linha em .js/.jsx/.mjs/.cjs, e arquivo gravado no git com
//       CRLF (só o que está no índice do git: a cópia de trabalho no Windows tem CRLF pelo
//       core.autocrlf e não conta; sem git, essa metade não é conferida).
//   R11 tamanho de fonte em px em web/src: text-[Npx], font-size: Npx (PX também), a forma
//       curta font: 12px/1.2, fontSize em px, `${n}px` ou número no style e o atributo
//       fontSize="14" / fontSize={12} do SVG (contrato C-MODOS: texto em rem, para a
//       ampliação da fonte funcionar).
// R4 a R7 e R11 olham só o código do produto (sem *.test.* e sem test/), e linhas que são
// só comentário não contam. Na R4, R5 e R6 a chamada conta também com encadeamento opcional
// (fetch?.(, window?.confirm(, window.confirm?.(, win?.print(), janela?.['print']()), e só
// no código: o nome numa mensagem entre aspas, num comentário no fim da linha ou no texto de
// uma tag JSX ('<p>Um alert (importante)</p>') não conta; o '(' na linha de baixo conta.
// Exceção justificada (R3 a R7, R10 e R11): comentário 'padroes-permitido: <motivo>' na
// própria linha ou sozinho na linha de cima (K3).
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
    R8: 'extraia antes um painel ou hook (tela) ou um módulo (servidor) com teste próprio (contrato K5).',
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
// Elas são procuradas só no código da linha (lerLinha): o nome citado numa mensagem entre
// aspas ou num comentário no fim da linha não conta. O módulo e a opção experimental são o
// próprio texto entre aspas (require('...'), spawn(node, ['--...'])): contam também em aspas.
// O glob do fs tem regra própria (globsDoFs), sobre o arquivo inteiro.
const PADROES_R1 = [
    { nome: 'módulo node:sq' + 'lite', re: /['"`]node:sq[l]ite['"`]/, emAspas: true },
    { nome: 'with' + 'Resolvers da Promise', re: /\bwith[R]esolvers\b/ },
    { nome: 'from' + 'Async do Array', re: /\bfrom[A]sync\b/ },
    { nome: 'get' + 'BuiltinModule do process', re: /\bget[B]uiltinModule\b/ },
    { nome: 'opção experimental do node', re: /-{2}experimental[\w-]*/, emAspas: true },
];
const PADRAO_OPCAO_EXPERIMENTAL = PADROES_R1[PADROES_R1.length - 1];
const NOME_GLOB_DO_FS = 'glob do fs';

// Glob do fs em qualquer forma: fs.glob, fsp.globSync, fs.promises.glob, fs['glob'],
// require('node:fs').glob, (await import('fs/promises')).glob, um nome que guarda o módulo
// (const arquivos = require('fs'); arquivos.globSync), a desestruturação numa linha ou em
// várias (const {\n  globSync,\n} = require('node:fs'); const { promises: { glob } } = ...),
// import { glob } from 'fs' e import('fs').then(({ glob }) => ...).
const MODULO_FS = String.raw`['"\`](?:node:)?fs(?:\/promises)?['"\`]`;
const CARREGA_FS = String.raw`(?:require|import)\(\s*${MODULO_FS}\s*\)`;
const OBJETO_FS = String.raw`(?:\b[\w$]*(?:fs|Fs|FS)[\w$]*(?![\w$])|\bpromises(?![\w$])|\(\s*await\s+${CARREGA_FS}\s*\)|\brequire\(\s*${MODULO_FS}\s*\))`;
// Acesso a membro com '.', com encadeamento opcional ('?.') e por colchete ('[...]', '?.[...]'):
// fs?.globSync, fs.promises?.glob e fs?.['glob'] contam como fs.globSync (J0, médio do AG22).
const PONTO = String.raw`(?:\?\.|\.)`;
const COLCHETE = String.raw`(?:\?\.\s*)?\[`;
const ACESSO_PROMISES = String.raw`(?:${PONTO}\s*promises(?![\w$])|${COLCHETE}\s*['"\`]promises['"\`]\s*\])`;
const ACESSO_GLOB = String.raw`(?:${PONTO}\s*glob(?:Sync)?(?![\w$])|${COLCHETE}\s*['"\`]glob(?:Sync)?['"\`]\s*\])`;
// { ... } com um nível de chaves dentro ({ promises: { glob } }), sem atravessar um ';'.
const CHAVES = String.raw`\{((?:[^{};]|\{[^{};]*\})*)\}`;
const TEM_GLOB = /\bglob(?:Sync)?\b/;
const PROMISES_COM_NOME = /\bpromises\s*(?::|\bas\b)\s*([\w$]+)/g;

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

// --- Leitura de uma linha de código ----------------------------------------------------------
// Diz, para cada caractere da linha, se ele é código, texto entre aspas, comentário ou o miolo
// de uma expressão regular. A linha é lida sozinha: uma string ou um template que continua na
// linha de baixo não é seguido (a linha de baixo é lida como código, o que erra para o lado de
// contar). Aspas que só guardam um nome de propriedade (obj['glob'], window['print']) ou o
// módulo de require(...), import(...), import ... from e import '...' ficam como código, porque
// ali o texto é o próprio uso.
const CODIGO = 0;
const TEXTO = 1;
const COMENTARIO = 2;
const REGEX = 3;
// Um '/' começa expressão regular depois destes (e no começo da linha); senão é divisão.
// '<', '>' e '}' ficam de fora: no JSX eles abrem e fecham tags ('</p>', '<br />', '{x} />').
const ANTES_DE_REGEX = /(?:^|[(,=:[!&|?{;+\-*%~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await))\s*$/;
const ANTES_DE_MODULO = /(?:\b(?:require|import)\s*\(\s*|\b(?:from|import)\s*)$/;

function aspasGuardamUso(linha, abre, fecha) {
    const antes = linha.slice(0, abre);
    if (ANTES_DE_MODULO.test(antes)) return true;
    const conteudo = linha.slice(abre + 1, fecha);
    return /^[\w$]+$/.test(conteudo) && /\[\s*$/.test(antes) && /^\s*\]/.test(linha.slice(fecha + 1));
}

function lerLinha(linha) {
    const n = linha.length;
    const tipos = new Uint8Array(n);
    const marcar = (de, ate, tipo) => { for (let k = de; k < ate && k < n; k += 1) tipos[k] = tipo; };
    // Profundidade de chaves de cada ${ aberto num template.
    const chaves = [];
    let template = false;
    let i = 0;
    while (i < n) {
        const c = linha[i];
        if (template) {
            if (c === '\\') { marcar(i, i + 2, TEXTO); i += 2; continue; }
            if (c === '`') { template = false; i += 1; continue; }
            if (c === '$' && linha[i + 1] === '{') { chaves.push(0); template = false; i += 2; continue; }
            tipos[i] = TEXTO;
            i += 1;
            continue;
        }
        if (c === '/' && linha[i + 1] === '/') { marcar(i, n, COMENTARIO); break; }
        if (c === '/' && linha[i + 1] === '*') {
            const fim = linha.indexOf('*/', i + 2);
            const ate = fim < 0 ? n : fim + 2;
            marcar(i, ate, COMENTARIO);
            i = ate;
            continue;
        }
        if (c === '`') { template = true; i += 1; continue; }
        if (c === '"' || c === "'") {
            let j = i + 1;
            while (j < n && linha[j] !== c) j += linha[j] === '\\' ? 2 : 1;
            if (!aspasGuardamUso(linha, i, j)) marcar(i + 1, j, TEXTO);
            i = j + 1;
            continue;
        }
        if (c === '/' && ANTES_DE_REGEX.test(linha.slice(0, i))) {
            let j = i + 1;
            let classe = false;
            while (j < n) {
                const d = linha[j];
                if (d === '\\') { j += 2; continue; }
                if (classe) { if (d === ']') classe = false; } else if (d === '[') classe = true; else if (d === '/') break;
                j += 1;
            }
            marcar(i + 1, j, REGEX);
            i = j + 1;
            continue;
        }
        if (chaves.length) {
            const topo = chaves.length - 1;
            if (c === '{') chaves[topo] += 1;
            else if (c === '}') {
                if (chaves[topo] === 0) { chaves.pop(); template = true; i += 1; continue; }
                chaves[topo] -= 1;
            }
        }
        i += 1;
    }
    return tipos;
}

// A linha com espaço no lugar de tudo que não passa no filtro (mesmo tamanho: os índices valem).
function mascarar(linha, tipos, manter) {
    let saida = '';
    for (let k = 0; k < linha.length; k += 1) saida += manter(tipos[k]) ? linha[k] : ' ';
    return saida;
}

// Texto corrido de uma tag JSX: '<p>Pedido #1234</p>', '<p>Um alert (importante)</p>'. O que
// vem depois do último '>' de tag (não '=>' nem '>=') até o trecho só tem letras e pontuação
// de frase, e há um '<' antes. Com { linhaDeFrase: true } (só a R7), a linha que só tem frase
// antes do trecho (o texto da tag quebrado em várias linhas) também conta, quando a frase não
// tem ':' (o 'cor: #fff' de um template de CSS). Para a R4 e a R5 não: '  await fetch(' é código.
const CARACTERE_DE_CODIGO = /[{}()[\]=&|?;<>+*/%~^:]/;
function emTextoJsx(linha, tipos, indice, { linhaDeFrase = false } = {}) {
    const antes = mascarar(linha.slice(0, indice), tipos, tipo => tipo === CODIGO);
    for (let k = antes.length - 1; k >= 0; k -= 1) {
        if (antes[k] !== '>' || antes[k - 1] === '=' || antes[k + 1] === '=' || antes[k - 1] === '>') continue;
        if (!antes.slice(0, k).includes('<')) return false;
        return !CARACTERE_DE_CODIGO.test(antes.slice(k + 1).replace(/:/g, ''));
    }
    return linhaDeFrase && !CARACTERE_DE_CODIGO.test(antes);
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

// Índices (no texto dado, só com o código: aspas e comentários já trocados por espaço) de cada
// uso do glob do fs. Os nomes que guardam o módulo (const arquivos = require('fs'),
// import * as m from 'fs', const m = await import('fs/promises'), const { promises: p } = ...,
// import('fs').then(m => ...)) são seguidos, também de um para outro (const p = arquivos.promises).
function globsDoFs(codigo) {
    if (!/glob/.test(codigo)) return [];
    const nomes = new Set();
    const anotarPromises = grupo => { for (const m of grupo.matchAll(PROMISES_COM_NOME)) nomes.add(m[1]); };
    const objeto = () => {
        const lista = [...nomes].filter(nome => !/(?:fs|Fs|FS)/.test(nome) && nome !== 'promises').map(escaparRegex);
        return lista.length ? String.raw`(?:${OBJETO_FS}|(?<![\w$.])(?:${lista.join('|')})(?![\w$]))` : OBJETO_FS;
    };
    for (const m of codigo.matchAll(new RegExp(String.raw`\b(?:import|export)\s+(?:[\w$]+\s*,\s*)?\{([^{}]*)\}\s*from\s*${MODULO_FS}`, 'g'))) anotarPromises(m[1]);
    for (const m of codigo.matchAll(new RegExp(String.raw`\bimport\s+(?:\*\s*as\s+)?([\w$]+)\s*(?:,\s*(?:\{[^{}]*\}|\*\s*as\s+([\w$]+))\s*)?from\s*${MODULO_FS}`, 'g'))) {
        nomes.add(m[1]);
        if (m[2]) nomes.add(m[2]);
    }
    for (const m of codigo.matchAll(new RegExp(String.raw`(?<![\w$.])([\w$]+)\s*=\s*(?:await\s+)?${CARREGA_FS}`, 'g'))) nomes.add(m[1]);
    for (const m of codigo.matchAll(new RegExp(String.raw`${CARREGA_FS}\s*\.\s*then\(\s*(?:async\s*)?\(?\s*([\w$]+)\s*\)?\s*=>`, 'g'))) nomes.add(m[1]);
    // Um nome leva a outro (const p = arquivos.promises; const { promises: q } = arquivos).
    for (let volta = 0; volta < 3; volta += 1) {
        const antes = nomes.size;
        const obj = objeto();
        for (const m of codigo.matchAll(new RegExp(String.raw`(?<![\w$.])([\w$]+)\s*=\s*${obj}\s*${ACESSO_PROMISES}`, 'g'))) nomes.add(m[1]);
        for (const m of codigo.matchAll(new RegExp(String.raw`${CHAVES}\s*=\s*(?:await\s+)?(?:${CARREGA_FS}|${obj})`, 'g'))) anotarPromises(m[1]);
        if (nomes.size === antes) break;
    }
    const obj = objeto();
    const indices = [];
    const noGrupo = (m, grupo) => {
        const dentro = m[grupo] || '';
        const achado = dentro.search(TEM_GLOB);
        if (achado >= 0) indices.push(m.index + m[0].indexOf(dentro) + achado);
    };
    // Desestruturação (numa linha ou em várias) do módulo ou de um objeto do fs.
    for (const m of codigo.matchAll(new RegExp(String.raw`${CHAVES}\s*=\s*(?:await\s+)?(?:${CARREGA_FS}|${obj})(?:\s*${ACESSO_PROMISES})?(?![\w$(.[]|\s*\?\.)`, 'g'))) noGrupo(m, 1);
    // import { glob } from 'fs', export { globSync } from 'node:fs'.
    for (const m of codigo.matchAll(new RegExp(String.raw`\b(?:import|export)\s+(?:[\w$]+\s*,\s*)?\{([^{}]*)\}\s*from\s*${MODULO_FS}`, 'g'))) noGrupo(m, 1);
    // import('fs').then(({ glob }) => ...).
    for (const m of codigo.matchAll(new RegExp(String.raw`${CARREGA_FS}\s*\.\s*then\(\s*(?:async\s*)?\(?\s*${CHAVES}`, 'g'))) noGrupo(m, 1);
    // Acesso: fs.glob, fs.promises['glob'], arquivos.globSync, (await import('fs')).glob.
    for (const m of codigo.matchAll(new RegExp(String.raw`${obj}\s*(?:${ACESSO_PROMISES}\s*)?${ACESSO_GLOB}`, 'g'))) indices.push(m.index);
    return indices;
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
            const achados = PADROES_R1.filter(padrao => padrao.re.test(comando)).map(padrao => padrao.nome);
            if (globsDoFs(comando).length) achados.push(NOME_GLOB_DO_FS);
            const indice = linhas.findIndex(linha => linha.includes(JSON.stringify(nome)));
            for (const detalhe of achados) itens.push({ linha: indice + 1, trecho: `${nome}: ${comando}`.slice(0, 160), detalhe });
        }
        return itens;
    }
    const codigo = ehCodigo(rel);
    const script = ['.yml', '.yaml', '.bat', '.cmd', '.ps1', '.sh'].includes(ext);
    if (!codigo && !script) return itens;
    const originais = linhasDe(texto);
    const anotados = new Set();
    const anotar = (indice, detalhe) => {
        // Uma vez por linha para cada API (duas formas do glob na mesma linha contam uma).
        const chave = `${indice}\0${detalhe}`;
        if (anotados.has(chave)) return;
        anotados.add(chave);
        itens.push({ linha: indice + 1, trecho: originais[indice].trim().slice(0, 160), detalhe });
    };
    if (script) {
        originais.forEach((linha, indice) => {
            const t = linha.trim();
            if (t.startsWith('#') || /^(?:rem\b|::)/i.test(t)) return;
            if (PADRAO_OPCAO_EXPERIMENTAL.re.test(linha)) anotar(indice, PADRAO_OPCAO_EXPERIMENTAL.nome);
        });
        return itens;
    }
    const soCodigo = [];
    linhasDe(semComentarios(texto)).forEach((linha, indice) => {
        if (soComentario(linha)) { soCodigo.push(''); return; }
        const tipos = lerLinha(linha);
        const doCodigo = mascarar(linha, tipos, tipo => tipo === CODIGO);
        const semComentario = mascarar(linha, tipos, tipo => tipo !== COMENTARIO);
        soCodigo.push(doCodigo);
        for (const padrao of PADROES_R1) {
            if (padrao.re.test(padrao.emAspas ? semComentario : doCodigo)) anotar(indice, padrao.nome);
        }
        if (commonjs && ehEsm) {
            for (const alvo of requiresDeEsm(doCodigo, rel, ehEsm)) anotar(indice, `require de ESM (${alvo})`);
        }
    });
    const todoCodigo = soCodigo.join('\n');
    for (const indice of globsDoFs(todoCodigo)) anotar(linhaDoIndice(todoCodigo, indice) - 1, NOME_GLOB_DO_FS);
    return itens.sort((a, b) => a.linha - b.linha);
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
// O filtro recebe também os tipos de cada caractere da linha (lerLinha; null em .css, onde a
// linha não é lida como JavaScript).
function porLinha(rel, texto, padrao, { filtro } = {}) {
    const linhas = linhasDe(texto);
    const itens = [];
    const css = extensao(rel) === '.css';
    linhas.forEach((linha, indice) => {
        if (soComentario(linha) || permitida(linhas, indice)) return;
        const re = new RegExp(padrao.source, padrao.flags.includes('g') ? padrao.flags : `${padrao.flags}g`);
        let tipos;
        for (const match of linha.matchAll(re)) {
            if (tipos === undefined) tipos = css ? null : lerLinha(linha);
            if (filtro && !filtro(match, linha, indice, linhas, tipos)) continue;
            itens.push({ linha: indice + 1, trecho: linha.trim().slice(0, 160) });
        }
    });
    return itens;
}

// Chamada de verdade: o nome está no código (não numa mensagem entre aspas, num comentário no
// fim da linha nem no texto corrido de uma tag JSX).
function chamadaNoCodigo(linha, tipos, indice) {
    if (!tipos) return true;
    return tipos[indice] === CODIGO && !emTextoJsx(linha, tipos, indice);
}

// O '(' na mesma linha ou no começo da linha de baixo (window.confirm\n('x')).
function abreParenteses(match, linhas, indice) {
    return match[match.length - 1] === '(' || /^\s*\(/.test(linhas[indice + 1] || '');
}

// fetch(, window.fetch(, globalThis['fetch'](, e fetch no fim da linha com o '(' na de baixo;
// também com encadeamento opcional: fetch?.(, window.fetch?.(, window?.fetch(, window?.['fetch'](.
const PADRAO_R4 = /(?<![\w$.])(?:(?:window|globalThis|self)\s*(?:\??\.\s*|(?:\?\.\s*)?\[\s*['"`]))?fetch(?:['"`]\s*\])?\s*(?:\?\.\s*)?(\(|$)/;
function verificarR4(rel, texto) {
    if (rel === 'web/src/lib/api.js' || extensao(rel) === '.css') return [];
    return porLinha(rel, texto, PADRAO_R4, {
        filtro: (match, linha, indice, linhas, tipos) => {
            // 'function fetch(' é uma função da própria tela.
            if (/function\s*$/.test(linha.slice(0, match.index))) return false;
            return chamadaNoCodigo(linha, tipos, match.index) && abreParenteses(match, linhas, indice);
        },
    });
}

// Mesma regra do contrato-telas.test.js (UC-CONFIRMACAO-001): sem 'window.', a chamada é da
// caixa do navegador só se o arquivo não tem uma função com esse nome.
function verificarR5(rel, texto) {
    if (extensao(rel) === '.css') return [];
    // window.confirm(, globalThis.alert(, self.prompt(, window['confirm'](, também com o '('
    // na linha de baixo e com encadeamento opcional (window.confirm?.(, window?.confirm(,
    // window?.['alert'](, confirm?.(); sem objeto, veja abaixo.
    const padrao = /(?<![\w.$])((?:window|globalThis|self)\s*(?:\??\.\s*|(?:\?\.\s*)?\[\s*['"`]))?(confirm|prompt|alert)(?:['"`]\s*\])?\s*(?:\?\.\s*)?(\(|$)/;
    return porLinha(rel, texto, padrao, {
        filtro: (match, linha, indice, linhas, tipos) => {
            if (!chamadaNoCodigo(linha, tipos, match.index) || !abreParenteses(match, linhas, indice)) return false;
            if (match[1]) return true;
            const nome = match[2];
            if (/function\s*$/.test(linha.slice(0, match.index))) return false;
            return !new RegExp(`(?:function\\s+${nome}\\s*\\(|(?:const|let|var)\\s+${nome}\\s*=|\\b${nome}\\s*:\\s*(?:async\\s*)?(?:function|\\())`).test(texto);
        },
    });
}

// janela.print(), window['print'](), também com o '(' na linha de baixo e com encadeamento
// opcional (window.print?.(), win?.print(), iframe.contentWindow?.print(), janela?.['print']()).
const PADRAO_R6 = /(?<![\w$])[\w$]+\s*(?:\??\.\s*print|(?:\?\.\s*)?\[\s*['"`]print['"`]\s*\])\s*(?:\?\.\s*)?(\(|$)/;
function verificarR6(rel, texto) {
    if (rel === 'web/src/lib/printDocument.js' || extensao(rel) === '.css') return [];
    return porLinha(rel, texto, PADRAO_R6, {
        filtro: (match, linha, indice, linhas, tipos) => !/^console\b/.test(match[0])
            && chamadaNoCodigo(linha, tipos, match.index) && abreParenteses(match, linhas, indice),
    });
}

const PADRAO_R7 = /(?<![\w&#/$])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
// Âncora e seletor, não cor: href="#add", to="#cabeca", url(#face), querySelector('#abc').
const ANTES_DE_ANCORA = /(?:\b(?:href|to|xlinkHref|htmlFor)\s*=\s*\{?\s*['"`]|\burl\(\s*['"]?|\bquerySelector(?:All)?\(\s*['"`]|\bhash\s*[!=]==?\s*['"`])$/;
// A cor está entre aspas (style, className, fill) ou no código de um template de CSS; num
// comentário no fim da linha, numa expressão regular ou no texto corrido de uma tag JSX
// ('<td>Pedido #1234</td>') não é cor.
function verificarR7(rel, texto) {
    if (extensao(rel) !== '.jsx') return [];
    return porLinha(rel, texto, PADRAO_R7, {
        filtro: (match, linha, indice, linhas, tipos) => {
            if (ANTES_DE_ANCORA.test(linha.slice(0, match.index))) return false;
            const tipo = tipos[match.index];
            if (tipo === TEXTO) return true;
            return tipo === CODIGO && !emTextoJsx(linha, tipos, match.index, { linhaDeFrase: true });
        },
    });
}

// text-[12px], font-size: 12px, a forma curta (font: 12px/1.2 x, font: bold 12px x), fontSize:
// 12 / '12px' / `${n}px` no style e o atributo do SVG fontSize="14", fontSize="14px",
// fontSize={12} ou fontSize={`${n}px`} (número sem unidade é px). PX maiúsculo também conta.
const PADRAO_R11 = new RegExp([
    String.raw`\btext-\[\d*\.?\d+px\]`,
    String.raw`\bfont-size\s*:\s*\d*\.?\d+px\b`,
    String.raw`\bfont\s*:\s*['"\x60]?\s*(?:[a-z-]+\s+)*\d*\.?\d+px\b`,
    String.raw`\bfontSize\s*:\s*(?:['"\x60]\s*\d*\.?\d+px|\d|\x60[^\x60]*px\b)`,
    String.raw`\b(?:fontSize|font-size)\s*=\s*(?:\{\s*(?:\d|['"\x60]\s*\d*\.?\d+px\s*['"\x60]|\x60[^\x60]*px\b)|['"]\s*\d*\.?\d+(?:px)?\s*['"])`,
].join('|'), 'i');
function verificarR11(rel, texto) {
    return porLinha(rel, texto, PADRAO_R11, {
        filtro: (match, linha, indice, linhas, tipos) => !tipos || (tipos[match.index] !== COMENTARIO && tipos[match.index] !== REGEX),
    });
}

// --- R8 e R9 ---------------------------------------------------------------------------------
// Pastas do código que a R8 olha (o produto e as ferramentas). content/ é material do
// professor, test/ e as fixtures são testes.
const PASTAS_R8 = ['backend/', 'web/', 'scripts/'];

function ehDaR8(rel) {
    if (ehTeste(rel) || !ehCodigo(rel)) return false;
    return PASTAS_R8.some(pasta => rel.startsWith(pasta));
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
const LEIAME_R8 = `R8: arquivo de código de backend/, web/ ou scripts/ (fora dos testes) acima de ${LIMITE_R8} linhas não cresce além do teto. `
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
    PASTAS_R8,
    ehDaR8,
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
