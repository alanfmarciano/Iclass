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
// Mais regras (text-[Npx] na F2b, Card com onClick, Switch sem nome...) entram aqui.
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
