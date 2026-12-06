// Contrato de acessibilidade das telas (fase 4, F2a; contratos C-TOKENS e C-FOCO do G2:
// ACS-06, ACS-07 e, do G1, ACS-17). Regras estáticas sobre o código de web/src, no padrão
// do contrato-telas.test.js: o que a varredura do axe só pegaria tela a tela (e nem sempre
// pega: o foco não aparece na captura) fica proibido no código.
// 1. Texto branco sobre fundo semântico cheio (bg-success/warning/danger/info/early): no
//    tema escuro esses fundos são claros (branco sobre o vermelho dava 2,84:1). Use
//    text-<semântico>-fg. Também não vale a cor de um fundo neutro no lugar do -fg
//    (text-surface, text-bg, text-black sobre o fundo cheio): ela só passa por acaso e
//    não acompanha o -fg quando a paleta muda (a letra da alternativa na revisão da prova).
// 2. Tirar o contorno de foco (outline-none, outline-0, outline: none/0) sem pôr outro
//    indicador no lugar, na cor do foco: anel, borda ou contorno com a cor 'focus'
//    (ring-focus, border-focus, outline-focus) ou sublinhado no foco, ou :focus-within no
//    contêiner com --focus-ring. Só um fundo no foco não vale (o do menu da conta dava
//    1,1:1), nem a cor da escola (ring-primary: a escola amarela dava 1,6:1), nem cor com
//    opacidade (bg-surface-2/60 nem é gerada: o Tailwind 3 não aplica /NN a var()).
//    Alvo de foco por programa (tabIndex={-1}: títulos que recebem o foco depois de
//    navegar) e a impressão ficam de fora.
// 3. O anel global de foco usa o token --focus-ring e vem depois dos utilitários do
//    Tailwind (senão um outline-none de utilitário apagaria o anel).
// 4. Nos CSS, opacity abaixo de 1 só em controle desabilitado (isento do AA), em enfeite
//    (::before, ::after, orbes do fundo) e em animação: a linha "descartada" a 55% apagava
//    o texto e os botões (Resultados e Minhas provas) abaixo de 4,5:1.
// 5. Fonte só em rem (F2b; contrato C-MODOS, ACS-09): text-[Npx], style fontSize em número
//    ou em px e font-size em px nos CSS (fora da impressão) são proibidos, porque não
//    acompanham o zoom de texto do navegador nem a escala de fonte do aluno
//    (data-font-scale). Piso: nada abaixo de 0,6875rem (os 11 px de antes, text-2xs), nem
//    em em; os rótulos de 9 e 10 px passaram a 0,75rem (text-xs). Só as miniaturas (prévia
//    do certificado e do estilo da interface, lista MINIATURAS) desenham menor, na proporção
//    do que imitam. A busca da classe é por linha (vale também em className de várias linhas
//    e em comentário, que o Tailwind também lê e transforma em CSS).
// Mais regras (Card com onClick, Switch sem nome...) entram aqui.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_SRC = path.join(__dirname, '..', '..', 'web', 'src');

function listar(dir, extensoes) {
    const saida = [];
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
        const completo = path.join(dir, entrada.name);
        if (entrada.isDirectory()) saida.push(...listar(completo, extensoes));
        else if (extensoes.some((ext) => entrada.name.endsWith(ext)) && !/\.test\.[jt]sx?$/.test(entrada.name)) saida.push(completo);
    }
    return saida.sort();
}

const relativo = (arquivo) => path.relative(WEB_SRC, arquivo).split(path.sep).join('/');
const ARQUIVOS_JS = listar(WEB_SRC, ['.jsx', '.js']);
const ARQUIVOS_CSS = listar(WEB_SRC, ['.css']);

// Literais de texto ('...', "...", `...`) de um arquivo, com a linha de cada um. A
// expressão dentro de `${...}` fica no literal: basta para achar classes juntas.
function literais(fonte) {
    const saida = [];
    const re = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
    let m;
    while ((m = re.exec(fonte))) {
        const linha = fonte.slice(0, m.index).split('\n').length;
        saida.push({ texto: m[0].slice(1, -1), linha });
    }
    return saida;
}

// Classe com variantes (hover:, md:, dark:...) na frente.
const classe = (nome) => new RegExp(`(?:^|[\\s'"\`{}])(?:[\\w-]+:)*${nome}(?=$|[\\s'"\`{}])`);
const FUNDO_SEMANTICO = classe('bg-(?:success|warning|danger|info|early)(?:/\\d+)?');
const TEXTO_BRANCO = classe('text-white(?:/\\d+)?');
// Fundo semântico sem opacidade (o tingido bg-danger/10 fica sobre a tela, com texto comum).
const FUNDO_SEMANTICO_CHEIO = classe('bg-(?:success|warning|danger|info|early)');
const TEXTO_DE_FUNDO_NEUTRO = classe('text-(?:surface|surface-2|bg|black)(?:/\\d+)?');

// Regra 1, aplicada a um texto (exportada para o teste da própria regra abaixo).
function brancoSobreSemantico(texto) {
    if (FUNDO_SEMANTICO.test(texto) && TEXTO_BRANCO.test(texto)) return true;
    return FUNDO_SEMANTICO_CHEIO.test(texto) && TEXTO_DE_FUNDO_NEUTRO.test(texto);
}

const SEM_CONTORNO = classe('outline-(?:none|0)');
const SUBSTITUTO = /(?:^|\s)(?:[\w-]+:)*(?:focus|focus-visible|focus-within):(?:(?:ring|border|outline)-focus(?=$|\s)|underline(?=$|\s))/;
const FOCO_POR_PROGRAMA = /tabIndex=\{?\s*["']?-1["']?\s*\}?/;

function contornoSemSubstituto(texto, linhaDoArquivo) {
    if (!SEM_CONTORNO.test(texto)) return false;
    if (SUBSTITUTO.test(texto)) return false;
    return !FOCO_POR_PROGRAMA.test(linhaDoArquivo || '');
}

test('[UC-CONTRASTE-004] texto branco (ou na cor de um fundo neutro) sobre fundo semântico cheio é proibido nas telas (C-TOKENS, ACS-07)', () => {
    // A regra pega o que reprovava antes da F2a e deixa passar o certo.
    assert.equal(brancoSobreSemantico("destructive: 'bg-danger text-white shadow-[0_8px_22px_var(--danger-soft)]'"), true);
    assert.equal(brancoSobreSemantico('bg-warning text-white'), true);
    assert.equal(brancoSobreSemantico('hover:bg-danger hover:text-white'), true);
    assert.equal(brancoSobreSemantico('bg-success/90 text-white/80'), true);
    // A letra da alternativa na revisão da prova (ProvasPage do aluno) antes do ajuste 2.
    assert.equal(brancoSobreSemantico('bg-success text-surface border-success'), true);
    assert.equal(brancoSobreSemantico('bg-danger text-surface border-danger'), true);
    assert.equal(brancoSobreSemantico('bg-warning text-black'), true);
    assert.equal(brancoSobreSemantico('border-warning/50 bg-warning/10 text-text'), false);
    assert.equal(brancoSobreSemantico('bg-success text-success-fg border-success'), false);
    assert.equal(brancoSobreSemantico('bg-danger text-danger-fg'), false);
    assert.equal(brancoSobreSemantico('bg-danger-soft text-danger'), false);
    assert.equal(brancoSobreSemantico('bg-primary text-white'), false);
    assert.equal(brancoSobreSemantico('bg-black/55 text-white'), false);

    const achados = [];
    for (const arquivo of ARQUIVOS_JS) {
        for (const { texto, linha } of literais(fs.readFileSync(arquivo, 'utf8'))) {
            if (brancoSobreSemantico(texto)) achados.push(`${relativo(arquivo)}:${linha}`);
        }
    }
    assert.deepEqual(achados, [], 'troque text-white (ou text-surface, text-bg, text-black) por text-<semântico>-fg (text-danger-fg, text-warning-fg...)');
});

test('[UC-CONTRASTE-005] contorno de foco tirado sem outro indicador é proibido nas telas (C-FOCO)', () => {
    assert.equal(contornoSemSubstituto('focus:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus'), false);
    assert.equal(contornoSemSubstituto('focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'), false);
    assert.equal(contornoSemSubstituto('focus:border-focus focus:outline-none focus:ring-1 focus:ring-focus'), false);
    // O que passava antes da rodada de ajuste e não mostra o foco de verdade.
    assert.equal(contornoSemSubstituto('focus:bg-surface-2 focus:outline-none'), true);
    assert.equal(contornoSemSubstituto('hover:bg-surface-2/50 focus:outline-none focus-visible:bg-surface-2/60'), true);
    assert.equal(contornoSemSubstituto('focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'), true);
    assert.equal(contornoSemSubstituto('focus:border-primary focus:outline-none'), true);
    assert.equal(contornoSemSubstituto('focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40'), true);
    assert.equal(contornoSemSubstituto('text-2xl font-bold focus:outline-none', '<h1 ref={headingRef} tabIndex={-1} className="text-2xl font-bold focus:outline-none">'), false);
    assert.equal(contornoSemSubstituto('bg-transparent text-sm w-full outline-none'), true);
    assert.equal(contornoSemSubstituto('rounded focus:outline-none'), true);
    assert.equal(contornoSemSubstituto('focus-visible:outline-0 focus-visible:outline-none'), true);
    assert.equal(contornoSemSubstituto('outline-offset-2 outline-primary'), false);

    const achados = [];
    for (const arquivo of ARQUIVOS_JS) {
        const fonte = fs.readFileSync(arquivo, 'utf8');
        const linhas = fonte.split('\n');
        for (const { texto, linha } of literais(fonte)) {
            if (contornoSemSubstituto(texto, linhas[linha - 1])) achados.push(`${relativo(arquivo)}:${linha} (${texto.trim().slice(0, 60)})`);
        }
        // style={{ outline: 'none' }} / outline: 0
        linhas.forEach((texto, i) => {
            if (/\boutline\s*:\s*(?:'none'|"none"|0\b|'0')/.test(texto)) achados.push(`${relativo(arquivo)}:${i + 1} (style)`);
        });
    }
    assert.deepEqual(achados, [], 'ponha um indicador de foco no lugar (focus-visible:ring-2, :focus-within no contêiner) ou deixe o anel global');
});

// Blocos de um CSS: { seletor, corpo, impressao } (dentro de @media print ou não).
function blocosCss(css) {
    const limpo = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const saida = [];
    const pilha = [];
    let inicio = 0;
    for (let i = 0; i < limpo.length; i += 1) {
        if (limpo[i] === '{') {
            pilha.push(limpo.slice(inicio, i).trim());
            inicio = i + 1;
        } else if (limpo[i] === '}') {
            const cabecalho = pilha.pop();
            const corpo = limpo.slice(inicio, i);
            if (cabecalho !== undefined && !cabecalho.startsWith('@')) {
                saida.push({
                    seletor: cabecalho,
                    corpo,
                    impressao: pilha.some((c) => /^@media\b[^{]*\bprint\b/.test(c)),
                    animacao: pilha.some((c) => /^@(?:-webkit-)?keyframes\b/.test(c)),
                });
            }
            inicio = i + 1;
        }
    }
    return saida;
}

const CSS_SEM_CONTORNO = /(?:^|;)\s*outline(?:-style)?\s*:\s*(?:none|0)\s*(?:!important)?\s*(?:;|$)|(?:^|;)\s*outline-width\s*:\s*0/;

function cssSemSubstituto(css) {
    const blocos = blocosCss(css);
    const focoNoContainer = new Set();
    for (const { seletor, corpo } of blocos) {
        if (!/\b(?:outline|box-shadow)\s*:[^;]*var\(--focus-ring\)/.test(corpo) || CSS_SEM_CONTORNO.test(corpo)) continue;
        for (const parte of seletor.split(',')) {
            const m = /^(.*?):focus-within\s*$/.exec(parte.trim());
            if (m) focoNoContainer.add(m[1].trim());
        }
    }
    const achados = [];
    for (const { seletor, corpo, impressao } of blocos) {
        if (impressao || !CSS_SEM_CONTORNO.test(corpo)) continue;
        // No próprio foco, com sombra ou borda na cor do foco no lugar do contorno (só o fundo
        // não basta: raramente dá 3:1 contra o vizinho).
        if (/:focus/.test(seletor) && /\b(?:box-shadow|border(?:-color)?)\s*:[^;]*var\(--focus-ring\)/.test(corpo)) continue;
        const semIndicador = seletor.split(',').map((parte) => parte.trim()).filter((parte) => {
            const contexto = parte.split(/\s+/);
            // Algum ancestral do seletor (".pvb-search" de ".pvb-search input") mostra o foco.
            for (let n = contexto.length - 1; n >= 1; n -= 1) {
                if (focoNoContainer.has(contexto.slice(0, n).join(' '))) return false;
            }
            return true;
        });
        if (semIndicador.length) achados.push(semIndicador.join(', '));
    }
    return achados;
}

test('[UC-CONTRASTE-006] CSS não tira o contorno de foco sem outro indicador; o anel global usa --focus-ring (C-FOCO, ACS-17)', () => {
    assert.deepEqual(cssSemSubstituto('.busca input { outline: 0; }'), ['.busca input']);
    assert.deepEqual(cssSemSubstituto('.busca input { outline: 0; } .busca:focus-within { outline: 2px solid var(--focus-ring); }'), []);
    assert.deepEqual(cssSemSubstituto('.campo:focus { outline: none; box-shadow: 0 0 0 2px var(--focus-ring); }'), []);
    assert.deepEqual(cssSemSubstituto('@media print { .tabela:focus-visible { outline: none; } }'), []);
    assert.deepEqual(cssSemSubstituto('.item:focus { outline: none; background: var(--surface-2); }'), ['.item:focus']);
    assert.deepEqual(cssSemSubstituto('.campo:focus { outline: none; box-shadow: 0 0 0 2px var(--primary); }'), ['.campo:focus']);
    assert.deepEqual(cssSemSubstituto('.busca input { outline: 0; } .busca:focus-within { outline: 2px solid var(--primary); }'), ['.busca input']);

    const achados = [];
    for (const arquivo of ARQUIVOS_CSS) {
        for (const seletor of cssSemSubstituto(fs.readFileSync(arquivo, 'utf8'))) achados.push(`${relativo(arquivo)}: ${seletor}`);
    }
    assert.deepEqual(achados, [], 'mostre o foco de outro jeito (:focus-within no contêiner, box-shadow no :focus)');

    // O anel global: token --focus-ring, depois dos utilitários do Tailwind.
    const indexCss = fs.readFileSync(path.join(WEB_SRC, 'index.css'), 'utf8');
    const global = /:where\(([^)]*)\):focus-visible\s*\{([^}]*)\}/.exec(indexCss);
    assert.ok(global, 'index.css tem o anel de foco global');
    for (const alvo of ['a', 'button', 'input', 'select', 'textarea', '[tabindex]']) {
        assert.ok(global[1].split(',').map((s) => s.trim()).includes(alvo), `o anel global vale para ${alvo}`);
    }
    assert.match(global[2], /outline:\s*2px solid var\(--focus-ring\)/);
    assert.ok(indexCss.indexOf('@tailwind utilities') < global.index, 'o anel global vem depois de @tailwind utilities');
    const lumen = fs.readFileSync(path.join(WEB_SRC, 'styles', 'lumen.css'), 'utf8');
    assert.match(lumen, /\[data-interface='lumen'\] :where\([^)]*\):focus-visible\s*\{\s*outline:\s*3px solid var\(--focus-ring\)/);
    // A busca do quadro de provas (o campo tira o contorno): o foco aparece na caixa.
    const provas = fs.readFileSync(path.join(WEB_SRC, 'styles', 'provas-board.css'), 'utf8');
    assert.match(provas, /\.pvb-search:focus-within\s*\{[^}]*outline:\s*2px solid var\(--focus-ring\)/);
    // Foco coberto pela faixa "Prova disponível" (G1, ACS-17): a rolagem deixa a altura livre.
    assert.match(indexCss, /html, main \{ scroll-padding-bottom: var\(--exam-banner-space, 0px\); \}/);
});

// Regra 4: opacity < 1 em bloco com texto.
const OPACIDADE_PERMITIDA = /:disabled\b|\[disabled\]|\[aria-disabled=['"]?true['"]?\]|::?(?:before|after)\b|\bambient-orb\b/;

function opacidadeQueApagaTexto(css) {
    const achados = [];
    for (const { seletor, corpo, impressao, animacao } of blocosCss(css)) {
        if (impressao || animacao) continue;
        const m = /(?:^|;)\s*opacity\s*:\s*([\d.]+)/.exec(corpo);
        if (!m || Number(m[1]) >= 1 || Number(m[1]) === 0) continue;
        const partes = seletor.split(',').map((parte) => parte.trim()).filter((parte) => !OPACIDADE_PERMITIDA.test(parte));
        if (partes.length) achados.push(`${partes.join(', ')} (opacity: ${m[1]})`);
    }
    return achados;
}

test('[UC-CONTRASTE-008] CSS não apaga texto com opacity (só desabilitado, enfeite e animação)', () => {
    assert.deepEqual(opacidadeQueApagaTexto('.rb-att.off { opacity: .55; }'), ['.rb-att.off (opacity: .55)']);
    assert.deepEqual(opacidadeQueApagaTexto('.ag-att.discard { opacity: .5; }'), ['.ag-att.discard (opacity: .5)']);
    assert.deepEqual(opacidadeQueApagaTexto('.rb-btn:disabled { opacity: .5; cursor: default; }'), []);
    assert.deepEqual(opacidadeQueApagaTexto('.app-canvas::before { content: ""; opacity: .16; }'), []);
    assert.deepEqual(opacidadeQueApagaTexto('@keyframes pulso { 0%,100% { opacity: 1; } 50% { opacity: .35; } }'), []);
    assert.deepEqual(opacidadeQueApagaTexto('.toast-saindo { opacity: 0; }'), []);

    const achados = [];
    for (const arquivo of ARQUIVOS_CSS) {
        for (const item of opacidadeQueApagaTexto(fs.readFileSync(arquivo, 'utf8'))) achados.push(`${relativo(arquivo)}: ${item}`);
    }
    assert.deepEqual(achados, [], 'mostre o estado de outro jeito (borda tracejada, selo, texto riscado) e deixe o texto com a cor inteira');
});

// Regra 5: fonte em px e abaixo do piso.
const PISO_REM = 0.6875;
// Miniaturas: desenham o documento ou a tela em escala, então a letra acompanha a escala.
const MINIATURAS = [
    { arquivo: 'features/admin/CertificadoModeloSection.jsx', funcao: 'CertificatePreview' },
    { arquivo: 'features/admin/IdentidadePage.jsx', funcao: 'InterfaceMiniPreview' },
    { arquivo: 'features/admin/IdentidadePage.jsx', funcao: 'LumenLivePreview' },
];

// Linhas (1..n) do corpo de uma função de nível de topo: da declaração até a '}' na coluna 0.
function linhasDaFuncao(fonte, nome) {
    const linhas = fonte.split('\n');
    const inicio = linhas.findIndex((linha) => new RegExp(`^(?:export\\s+)?(?:default\\s+)?function\\s+${nome}\\b`).test(linha));
    if (inicio < 0) return null;
    let fim = inicio;
    while (fim < linhas.length && !/^}/.test(linhas[fim])) fim += 1;
    return { de: inicio + 1, ate: fim + 1 };
}

// Antes da classe: começo, espaço, aspas, chaves, ':' de variante (md:, hover:, [&_p]:) ou o
// '!' do important. Depois: nada é exigido, para pegar também text-[11px]/5 (altura de linha)
// e o text-[11px]! do Tailwind 4.
const ANTES_DA_CLASSE = `(?:^|[\\s'"\`{}:!])`;
// text-[11px], md:!text-[11px], [&_p]:text-[11px], text-[length:13px], text-[clamp(10px,2vw,14px)], text-[9pt].
// Sem diferença de maiúsculas (11PX também é px). Também usada no @apply dos CSS.
const TEXTO_PX = new RegExp(`${ANTES_DA_CLASSE}!?text-\\[[^\\]\\s]*?\\d(?:px|pt)\\b[^\\]\\s]*\\]`, 'i');
// text-[0.5rem] e text-[0.5em] (o em, relativo ao pai, também não desce do piso).
const TEXTO_REM = new RegExp(`${ANTES_DA_CLASSE}!?text-\\[(?:length:)?(\\d*\\.?\\d+)r?em\\]`, 'gi');
// style={{ fontSize: 11 }}, fontSize: '11px' ou '9pt' (também em template string) e o atributo
// do SVG ou do HTML: fontSize="14", fontSize={14}, font-size="14px". O número sem unidade no
// atributo do SVG é px (unidade do usuário) e não acompanha a fonte.
// Também o atalho font no objeto de estilo (font: '700 11px Inter') e
// el.style.setProperty('font-size', '11px'). Sem diferença de maiúsculas.
const ESTILO_PX = /\bfontSize\s*:\s*(?:\d|['"`][^'"`]*?[\d}](?:px|pt)\b)|\bfont-?[sS]ize\s*=\s*(?:\{\s*\d|\{?\s*['"`]\s*\d*\.?\d+\s*(?:px|pt)?\s*['"`])|\bfont\s*:\s*['"`][^'"`]*?\d(?:px|pt)\b|\bsetProperty\(\s*['"`]font(?:-size)?['"`]\s*,\s*['"`][^'"`]*?\d(?:px|pt)\b/i;
const ESTILO_REM = /\bfont-?[sS]ize\s*[:=]\s*\{?\s*['"`]\s*(\d*\.?\d+)r?em/gi;

// Achados de um arquivo .js/.jsx: [{ linha, motivo }].
function fonteForaDoContrato(fonte, rotuloArquivo = '') {
    const achados = [];
    const faixas = MINIATURAS.filter((m) => m.arquivo === rotuloArquivo).map((m) => linhasDaFuncao(fonte, m.funcao)).filter(Boolean);
    const naMiniatura = (linha) => faixas.some((f) => linha >= f.de && linha <= f.ate);
    // Por linha, e não por literal: um className="..." de várias linhas não é literal para o
    // literais() (que não aceita quebra de linha entre aspas simples ou duplas).
    fonte.split('\n').forEach((texto, i) => {
        if (TEXTO_PX.test(texto)) achados.push({ linha: i + 1, motivo: `px (${texto.trim().slice(0, 60)})` });
        for (const m of texto.matchAll(TEXTO_REM)) {
            if (Number(m[1]) < PISO_REM && !naMiniatura(i + 1)) achados.push({ linha: i + 1, motivo: `abaixo do piso (${m[0].trim()})` });
        }
        if (ESTILO_PX.test(texto)) achados.push({ linha: i + 1, motivo: 'style fontSize em px' });
        for (const m of texto.matchAll(ESTILO_REM)) {
            if (Number(m[1]) < PISO_REM && !naMiniatura(i + 1)) achados.push({ linha: i + 1, motivo: `style fontSize abaixo do piso (${m[1]}rem)` });
        }
    });
    return achados;
}

// Achados de um CSS: seletores com font-size (ou font) em px/pt, ou em rem abaixo do piso.
// A impressão (@media print) fica de fora: o papel não tem zoom de texto.
function cssFonteForaDoContrato(css) {
    const achados = [];
    for (const { seletor, corpo, impressao } of blocosCss(css)) {
        if (impressao) continue;
        for (const declaracao of corpo.split(';')) {
            // @apply text-[11px] (classe do Tailwind dentro do CSS).
            if (/^\s*@apply\b/.test(declaracao)) {
                if (TEXTO_PX.test(declaracao)) achados.push(`${seletor} (${declaracao.trim()})`);
                for (const r of declaracao.matchAll(TEXTO_REM)) if (Number(r[1]) < PISO_REM) achados.push(`${seletor} (${r[0].trim()}: abaixo do piso)`);
                continue;
            }
            const m = /^\s*font(?:-size)?\s*:\s*(.*)$/i.exec(declaracao);
            if (!m) continue;
            if (/(?:^|[\s/(])\d*\.?\d+(?:px|pt)\b/i.test(m[1])) achados.push(`${seletor} (${m[1].trim()})`);
            // rem e em: o em é relativo ao pai, mas abaixo do piso já fica menor que o piso.
            const rem = /(?:^|[\s/(])(\d*\.?\d+)r?em\b/i.exec(m[1]);
            if (rem && Number(rem[1]) < PISO_REM) achados.push(`${seletor} (${m[1].trim()}: abaixo do piso)`);
        }
    }
    return achados;
}

test('[UC-CONTRASTE-011] text-[Npx] e fontSize em px são proibidos nas telas; texto abaixo de 0,6875rem só nas miniaturas (C-MODOS, ACS-09)', () => {
    const linhasDe = (fonte, rotulo) => fonteForaDoContrato(fonte, rotulo).map((a) => a.linha);
    // O que havia antes da F2b.
    assert.deepEqual(linhasDe('<p className="mb-2 px-3 text-[10px] font-semibold uppercase">'), [1]);
    assert.deepEqual(linhasDe("cn('rounded px-2 text-[11px]', ativo && 'x')"), [1]);
    assert.deepEqual(linhasDe('<p className="text-[9px] font-bold sm:text-[11px]">'), [1]);
    assert.deepEqual(linhasDe('<span className="md:text-[12.5px]">'), [1]);
    assert.deepEqual(linhasDe('<span className="text-[length:13px]">'), [1]);
    assert.deepEqual(linhasDe('<text style={{ fontSize: 9 }}>'), [1]);
    assert.deepEqual(linhasDe("<p style={{ fontSize: '11px' }}>"), [1]);
    // Formas que a primeira versão da regra deixava passar (revisão da F2b).
    assert.deepEqual(linhasDe('<div className="[&_p]:text-[11px] text-sm">'), [1]);
    assert.deepEqual(linhasDe('<p className="!text-[11px]">'), [1]);
    assert.deepEqual(linhasDe('<p className="text-sm md:!text-[11px]">'), [1]);
    assert.deepEqual(linhasDe('<p className="text-[11px]/5">'), [1]);
    assert.deepEqual(linhasDe('<p className="text-[11px]!">'), [1]);
    assert.deepEqual(linhasDe('<p className="text-[9pt]">'), [1]);
    assert.deepEqual(linhasDe('<p className="text-[clamp(10px,2vw,14px)]">'), [1]);
    assert.deepEqual(linhasDe('<text x="30" y="34" textAnchor="middle" fontSize="14">'), [1]);
    assert.deepEqual(linhasDe('<text fontSize={14}>'), [1]);
    assert.deepEqual(linhasDe('<text fontSize="14px">'), [1]);
    assert.deepEqual(linhasDe('<text font-size="9">'), [1]);
    assert.deepEqual(linhasDe("<p style={{ fontSize: '11pt' }}>"), [1]);
    assert.deepEqual(linhasDe('<p style={{ fontSize: `${tamanho}px` }}>'), [1]);
    assert.deepEqual(linhasDe('<p className="[&_p]:text-[0.5rem] !text-[0.5rem]">'), [1, 1]);
    assert.deepEqual(linhasDe('<text fontSize="0.5rem">'), [1]);
    // Brechas que a 2ª revisão achou: className em várias linhas, atalho font no estilo,
    // setProperty, em abaixo do piso e unidade em maiúsculas.
    assert.deepEqual(linhasDe('<p\n  className="mb-2 px-3\n    text-[11px] uppercase"\n>'), [3]);
    assert.deepEqual(linhasDe("<p style={{ font: '700 11px Inter' }}>"), [1]);
    assert.deepEqual(linhasDe("el.style.setProperty('font-size', '11px')"), [1]);
    assert.deepEqual(linhasDe('<p className="text-[0.5em]">'), [1]);
    assert.deepEqual(linhasDe("<p style={{ fontSize: '0.5em' }}>"), [1]);
    assert.deepEqual(linhasDe('<p className="text-[11PX]">'), [1]);
    assert.deepEqual(linhasDe("<p style={{ fontSize: '11PX' }}>"), [1]);
    assert.deepEqual(linhasDe('// troque text-[11px] por text-2xs'), [1]); // o Tailwind gera CSS até de comentário
    // Abaixo do piso, fora de uma miniatura.
    assert.deepEqual(linhasDe('<p className="text-[0.625rem] uppercase">'), [1]);
    assert.deepEqual(linhasDe("<text style={{ fontSize: '0.5625rem' }}>"), [1]);
    // O certo.
    assert.deepEqual(linhasDe('<p className="text-xs uppercase text-subtle">'), []);
    assert.deepEqual(linhasDe('<p className="text-2xs text-muted">'), []);
    assert.deepEqual(linhasDe('<p className="text-[0.8125rem] sm:text-[2.125rem]">'), []);
    assert.deepEqual(linhasDe("<p style={{ fontSize: '0.75rem' }}>"), []);
    assert.deepEqual(linhasDe('<div className="w-[30px] h-[76px] min-w-[18px] tracking-[.16em]">'), []);
    assert.deepEqual(linhasDe('<div className="context-[11px] max-w-[11px] [&_p]:text-xs md:!text-sm text-2xs/5">'), []);
    assert.deepEqual(linhasDe('<text fontSize="0.875rem">'), []);
    assert.deepEqual(linhasDe("<text fontSize={'0.75rem'}>"), []);
    assert.deepEqual(linhasDe("const css = 'font-size: 11pt'"), []); // CSS de impressão em string (printDocument)
    assert.deepEqual(linhasDe("<p style={{ font: 'inherit', fontSize: '0.9em' }}>"), []);
    assert.deepEqual(linhasDe('<p className="text-[0.9em] text-[1.2em]">'), []);
    // Dentro de uma miniatura vale a escala dela; fora, não.
    const miniatura = [
        'export function CertificatePreview() {',
        '  return <p className="text-[0.4375rem]">x</p>',
        '}',
        'export function Outra() {',
        '  return <p className="text-[0.4375rem]">x</p>',
        '}',
    ].join('\n');
    assert.deepEqual(linhasDe(miniatura, 'features/admin/CertificadoModeloSection.jsx'), [5]);
    assert.deepEqual(linhasDe(miniatura, 'features/admin/Outra.jsx'), [2, 5]);

    const achados = [];
    for (const arquivo of ARQUIVOS_JS) {
        for (const { linha, motivo } of fonteForaDoContrato(fs.readFileSync(arquivo, 'utf8'), relativo(arquivo))) achados.push(`${relativo(arquivo)}:${linha} ${motivo}`);
    }
    assert.deepEqual(achados, [], 'use rem: text-2xs (11 px), text-xs (12 px, o piso para rótulos), text-sm ou text-[0.8125rem]');
    // As miniaturas da lista existem (senão a exceção vira brecha sem dono).
    for (const { arquivo, funcao } of MINIATURAS) {
        assert.ok(linhasDaFuncao(fs.readFileSync(path.join(WEB_SRC, arquivo), 'utf8'), funcao), `${arquivo} tem a função ${funcao}`);
    }
});

test('[UC-CONTRASTE-012] CSS sem font-size em px (só na impressão) e text-2xs no Tailwind (C-MODOS, ACS-09)', () => {
    assert.deepEqual(cssFonteForaDoContrato('.pvb-stat .pvb-stat-label { font-size: 11px; color: red; }'), ['.pvb-stat .pvb-stat-label (11px)']);
    assert.deepEqual(cssFonteForaDoContrato('.x { font: 700 10px/1.2 Inter, sans-serif; }'), ['.x (700 10px/1.2 Inter, sans-serif)']);
    assert.deepEqual(cssFonteForaDoContrato('.x { font-size: 9pt; }'), ['.x (9pt)']);
    assert.deepEqual(cssFonteForaDoContrato('.rb-pollab { font-size: 0.5625rem; }'), ['.rb-pollab (0.5625rem: abaixo do piso)']);
    assert.deepEqual(cssFonteForaDoContrato('@media print { .folha { font-size: 9pt; } }'), []);
    // Brechas que a 2ª revisão achou: @apply com a classe em px, em abaixo do piso e PX.
    assert.deepEqual(cssFonteForaDoContrato('.x { @apply font-bold text-[11px]; }'), ['.x (@apply font-bold text-[11px])']);
    assert.deepEqual(cssFonteForaDoContrato('.x { @apply text-[0.5rem]; }'), ['.x (text-[0.5rem]: abaixo do piso)']);
    assert.deepEqual(cssFonteForaDoContrato('.x { font-size: .5em; }'), ['.x (.5em: abaixo do piso)']);
    assert.deepEqual(cssFonteForaDoContrato('.x { FONT-SIZE: 11PX; }'), ['.x (11PX)']);
    assert.deepEqual(cssFonteForaDoContrato('.x { @apply text-xs font-bold; }'), []);
    assert.deepEqual(cssFonteForaDoContrato('.x { font-size: 0.75rem; letter-spacing: .6px; line-height: 18px; }'), []);
    assert.deepEqual(cssFonteForaDoContrato('.x { font-size: .9em; } .y { font-size: 1.05em; }'), []);
    assert.deepEqual(cssFonteForaDoContrato('.x { font-weight: 700; font-family: ui-monospace, monospace; }'), []);

    const achados = [];
    for (const arquivo of ARQUIVOS_CSS) {
        for (const item of cssFonteForaDoContrato(fs.readFileSync(arquivo, 'utf8'))) achados.push(`${relativo(arquivo)}: ${item}`);
    }
    assert.deepEqual(achados, [], 'troque px por rem (11px = 0.6875rem; rótulo menor que 11px vai para 0.75rem)');

    // text-2xs: só o tamanho (sem line-height), como o text-[11px] que ele substituiu.
    const tailwind = fs.readFileSync(path.join(WEB_SRC, '..', 'tailwind.config.js'), 'utf8');
    assert.match(tailwind, /fontSize:\s*\{\s*'2xs':\s*'0\.6875rem'\s*\}/);
});
